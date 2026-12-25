// The "Street signage" design system: tokens, fonts, icons. Checks that are cheap to make in node, so a regression fails `npm test`.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const root = path.join(__dirname, '..'), read = f => fs.readFileSync(path.join(root, f), 'utf8');
const html = read('index.html'), app = read('app.js');
const names = css => new Set([...css.matchAll(/(--[\w-]+)\s*:/g)].map(m => m[1]));

test('colours are plain values: no light-dark(), so older browsers get them too', () => assert.ok(!html.includes('light-dark(')));
test('every colour token of the light theme is also set by both dark blocks', () => {
  const light = html.match(/:root\{color-scheme:light dark;([^}]*)\}/)?.[1], media = html.match(/@media \(prefers-color-scheme:dark\)\{:root:not\(\[data-theme=light\]\)\{([^}]*)\}\}/)?.[1], forced = html.match(/:root\[data-theme=dark\]\{([^}]*)\}/)?.[1];
  assert.ok(light && media && forced, 'the light :root block, the dark media block and :root[data-theme=dark] are all found');
  const want = names(light); assert.ok(want.size >= 30, `only ${want.size} tokens found`);
  for (const [label, block] of [['dark media block', media], [':root[data-theme=dark]', forced]]) { const got = names(block); assert.deepEqual([...want].filter(n => !got.has(n)), [], `missing from the ${label}`); assert.deepEqual([...got].filter(n => !want.has(n)), [], `only in the ${label}`); }
});
test('the two dark blocks hold identical values', () => {
  const media = html.match(/:root:not\(\[data-theme=light\]\)\{([^}]*)\}\}/)[1], forced = html.match(/:root\[data-theme=dark\]\{color-scheme:dark;([^}]*)\}/)[1];
  assert.equal(media.trim(), forced.trim());
});
test('icons come from the sprite, not from text glyphs', () => {
  for (const [f, s] of [['index.html', html], ['app.js', app]]) for (const g of ['▶', '❚❚']) assert.ok(!s.includes(g), `${g} in ${f}`);
  assert.ok(!/<button[^>]*>\s*[+−i]\s*<\/button>/.test(html), 'a button whose label is a bare "+", "−" or "i"');
  const ids = [...html.matchAll(/<symbol id="(i-[\w-]+)"/g)].map(m => m[1]); assert.equal(ids.length, 21);
  for (const m of (html + app).matchAll(/href="#(i-[\w-]+)"/g)) assert.ok(ids.includes(m[1]), `unknown icon ${m[1]}`);
  for (const m of app.matchAll(/ic\('([\w-]+)'/g)) assert.ok(ids.includes('i-' + m[1]), `unknown icon i-${m[1]}`);
});
test('weight 400 is gone: no files, no @font-face, and the build preloads a face that exists', () => {
  const files = fs.readdirSync(path.join(root, 'fonts')).filter(f => f.endsWith('.woff2'));
  assert.deepEqual(files.filter(f => f.includes('-400-')), []); assert.equal(files.length, 6);
  const css = read('fonts/fonts.css'); assert.ok(!/font-weight:400/.test(css));
  for (const f of files) assert.ok(css.includes(f), `${f} is not referenced by fonts.css`);
  const face = read('scripts/build.js').match(/(mukta-\d00-latin)/)[1]; assert.ok(files.includes(face + '.woff2'), `the preload names ${face}`);
});
test('canvas text uses no letterSpacing (Mukta is drawn as designed)', () => assert.ok(!app.includes('letterSpacing')));
test('no hard-coded colours in app.js: the canvas reads every colour from the tokens', () => assert.deepEqual(app.match(/['"`]#[0-9a-f]{3,8}\b/gi) || [], []));

// The string literals of a script, template text included (the ${…} parts are code). A small scanner: comments are skipped and a
// "/" after an operator or bracket starts a regex literal. It must end outside any string, which guards against a misread.
const literals = src => {
  const out = [], stack = []; let i = 0, prev = '(', cur = null;
  while (i < src.length) {
    const c = src[i];
    if (cur) {   // inside a string or template text
      if (c === '\\') { cur.t += src.slice(i, i + 2); i += 2; continue; }
      if (cur.q === '`' && c === '$' && src[i + 1] === '{') { out.push(cur.t); cur.t = ''; stack.push(cur); cur = null; stack.push('{'); i += 2; prev = '('; continue; }
      if (c === cur.q) { out.push(cur.t); cur = null; i++; prev = 'a'; continue; }
      cur.t += c; i++; continue;
    }
    if (c === '/' && src[i + 1] === '/') { i = src.indexOf('\n', i); if (i < 0) break; continue; }
    if (c === '/' && src[i + 1] === '*') { i = src.indexOf('*/', i) + 2; continue; }
    if (c === "'" || c === '"' || c === '`') { cur = { q: c, t: '' }; i++; continue; }
    if (c === '/' && /[(,=:[!&|?{};+\-*%~^<>]/.test(prev)) { let j = i + 1, cls = false; while (j < src.length && (src[j] !== '/' || cls)) { if (src[j] === '\\') j++; else if (src[j] === '[') cls = true; else if (src[j] === ']') cls = false; j++; } i = j + 1; prev = 'a'; continue; }
    if (c === '{') stack.push('{'); else if (c === '}') { stack.pop(); if (typeof stack.at(-1) === 'object') { cur = stack.pop(); i++; continue; } }
    if (!/\s/.test(c)) prev = c; i++;
  }
  assert.equal(cur, null, 'the scanner ended inside a string: it misread the script'); return out;
};
test('no user-visible "live": the map shows the timetable, not GPS', () => {
  const text = html.replace(/<style>[\s\S]*?<\/style>/, '').replace(/<p class="dim">Timetable and stops:[\s\S]*?<\/p>/, '').replace(/aria-live="[^"]*"/g, '').replace(/<[^>]+>/g, ' ');
  assert.ok(!/\blive\b/i.test(text), 'index.html text says "live"');
  const lit = literals(app); assert.ok(lit.some(s => s.includes('Timetable, not GPS') || s.includes('Back to now')), 'the scanner finds the app\'s copy');
  assert.deepEqual(lit.filter(s => /\blive\b/i.test(s)), [], 'app.js strings say "live"');
});

test('the side-panel and compact queries in app.js are the ones index.html styles', () => {
  for (const k of ['SIDE', 'COMPACT']) { const q = app.match(new RegExp(k + " = matchMedia\\('([^']+)'\\)"))[1]; assert.ok(html.includes('@media ' + q + '{'), k + ' query missing from the CSS: ' + q); }
});
