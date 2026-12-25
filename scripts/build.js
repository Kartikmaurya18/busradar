// Builds ./dist for Cloudflare Pages: hashed filenames, inlined font CSS, service worker, headers.
// Usage: node scripts/build.js
const fs = require('fs'), path = require('path'), crypto = require('crypto'), zlib = require('zlib');
const root = path.join(__dirname, '..'), dist = path.join(root, 'dist'), assets = path.join(dist, 'assets');
const hash = b => crypto.createHash('sha256').update(b).digest('hex').slice(0, 10);
const read = f => fs.readFileSync(path.join(root, f));
const sub = (s, a, b) => { if (!s.includes(a)) throw new Error('build: anchor missing: ' + a.slice(0, 60)); return s.replace(a, () => b); };

fs.rmSync(dist, { recursive: true, force: true }); fs.mkdirSync(assets, { recursive: true }); fs.mkdirSync(path.join(dist, 'icons'));
const emit = (name, buf) => { const [stem, ...ext] = name.split('.'), out = `${stem}.${hash(buf)}.${ext.join('.')}`; fs.writeFileSync(path.join(assets, out), buf); return 'assets/' + out; };

// Fonts: copy with hashed names, rewrite the CSS to match.
let fontCss = read('fonts/fonts.css').toString();
for (const f of fs.readdirSync(path.join(root, 'fonts')).filter(f => f.endsWith('.woff2'))) fontCss = sub(fontCss, `fonts/${f}`, '/' + emit(f, read('fonts/' + f)));

// Data: strip whitespace, hash, and remember the new URLs and total size for the loading percentage.
const data = {}; let size = 0;
for (const n of ['stops', 'roads', 'trips', 'land']) { const buf = Buffer.from(JSON.stringify(JSON.parse(read(`data/${n}.json`)))); size += buf.length; data[n] = '/' + emit(n + '.json', buf); }
const preloadUrls = Object.values(data); data.meta = '/' + emit('meta.json', Buffer.from(JSON.stringify(JSON.parse(read('data/meta.json')))));   // small, read after start

const sample = Math.min(1, Math.max(0, +(process.env.VITALS_SAMPLE ?? 1)));   // share of visits that send speed numbers: VITALS_SAMPLE=0.2 npm run build
// Scripts ship without comments. A small scanner finds them, so text inside strings and templates is never touched; comment lines become empty lines,
// so line numbers in error reports still match the source. The result must parse and keep every string exactly.
const scan = src => {
  const lits = [], cuts = [], stack = []; let i = 0, prev = '(', cur = null;
  while (i < src.length) {
    const c = src[i];
    if (cur) {
      if (c === '\\') { cur.t += src.slice(i, i + 2); i += 2; continue; }
      if (cur.q === '`' && c === '$' && src[i + 1] === '{') { lits.push(cur.t); cur.t = ''; stack.push(cur); cur = null; stack.push('{'); i += 2; prev = '('; continue; }
      if (c === cur.q) { lits.push(cur.t); cur = null; i++; prev = 'a'; continue; }
      cur.t += c; i++; continue;
    }
    if (c === '/' && src[i + 1] === '/') { let e = src.indexOf('\n', i); if (e < 0) e = src.length; cuts.push([i, src[e - 1] === '\r' ? e - 1 : e]); i = e; continue; }
    if (c === '/' && src[i + 1] === '*') { const e = src.indexOf('*/', i) + 2; if (e < 2) throw new Error('unclosed comment'); cuts.push([i, e]); i = e; continue; }
    if (c === "'" || c === '"' || c === '`') { cur = { q: c, t: '' }; i++; continue; }
    if (c === '/' && /[(,=:[!&|?{};+\-*%~^<>]/.test(prev)) { let j = i + 1, cls = false; while (j < src.length && (src[j] !== '/' || cls)) { if (src[j] === '\\') j++; else if (src[j] === '[') cls = true; else if (src[j] === ']') cls = false; j++; } i = j + 1; prev = 'a'; continue; }
    if (c === '{') stack.push('{'); else if (c === '}') { stack.pop(); if (typeof stack.at(-1) === 'object') { cur = stack.pop(); i++; continue; } }
    if (!/\s/.test(c)) prev = c; i++;
  }
  if (cur) throw new Error('the comment scanner ended inside a string'); return { lits, cuts };
};
const lean = f => {
  const src = read(f).toString(), { lits, cuts } = scan(src); let s = '', at = 0;
  for (const [a, b] of cuts) {
    const ls = src.lastIndexOf('\n', a - 1) + 1, own = /^[ \t]*$/.test(src.slice(ls, a)), le = src.indexOf('\n', b), end = le < 0 ? src.length : le;
    if (src[a + 1] === '*' && !(own && /^[ \t\r]*$/.test(src.slice(b, end)))) continue;   // a block comment inside a line stays
    s += src.slice(at, own ? ls : a - src.slice(ls, a).match(/[ \t]*$/)[0].length) + src.slice(a, b).replace(/[^\n]/g, ''); at = b;
  }
  s += src.slice(at); new (require('vm').Script)(s, { filename: f });
  if (JSON.stringify(scan(s).lits) !== JSON.stringify(lits)) throw new Error(f + ': stripping comments changed a string');
  return Buffer.from(s);
};
const report = '/' + emit('report.js', lean('report.js')), vitals = '/' + emit('vitals.js', lean('vitals.js')), core = '/' + emit('core.js', lean('core.js')), js = '/' + emit('app.js', lean('app.js'));

// Everything the service worker saves on first visit.
const icons = fs.readdirSync(path.join(root, 'icons')).filter(f => /\.(png|svg)$/.test(f)); icons.forEach(f => fs.copyFileSync(path.join(root, 'icons', f), path.join(dist, 'icons', f)));
fs.copyFileSync(path.join(root, 'manifest.webmanifest'), path.join(dist, 'manifest.webmanifest'));
const files = fs.readdirSync(assets).map(f => '/assets/' + f);
const version = hash(Buffer.from(files.sort().join())).slice(0, 8);
const pre = ['/', '/manifest.webmanifest', '/icons/icon.svg', '/icons/icon-192.png', ...files];

// index.html
let html = read('index.html').toString();
html = sub(html, '<link rel="stylesheet" href="fonts/fonts.css">', `<style>${fontCss}</style>`);
html = sub(html, '<script src="report.js"></script>\n<script src="vitals.js"></script>\n<script src="core.js"></script>\n<script src="app.js"></script>', `<script src="${report}" defer></script>\n<script src="${vitals}" defer></script>\n<script src="${core}" defer></script>\n<script src="${js}" defer></script>`);
const preload = preloadUrls.map(u => `<link rel="preload" as="fetch" href="${u}" crossorigin>`).join('') + `<link rel="preload" as="font" type="font/woff2" href="${fontCss.match(/url\(([^)]*mukta-500-latin[^)]*)\)/)[1]}" crossorigin>`;
html = sub(html, '</head>', `${preload}\n<script type="application/json" id="build">${JSON.stringify({ v: version, size, data, sample })}</script>\n</head>`);
fs.writeFileSync(path.join(dist, 'index.html'), html);

fs.writeFileSync(path.join(dist, 'sw.js'), sub(sub(read('sw.template.js').toString(), '__VERSION__', version), '__PRECACHE__', JSON.stringify(pre)));
fs.copyFileSync(path.join(root, '_headers'), path.join(dist, '_headers'));

// Report: what a first-time visitor downloads (Cloudflare serves Brotli automatically).
let raw = 0, br = 0; const walk = d => fs.readdirSync(d, { withFileTypes: true }).forEach(e => { const p = path.join(d, e.name); if (e.isDirectory()) return walk(p); const b = fs.readFileSync(p); raw += b.length; br += /\.(woff2|png)$/.test(p) ? b.length : zlib.brotliCompressSync(b).length; }); walk(dist);
console.log(`built dist/  version ${version}  ${files.length} hashed files\nall files: ${(raw / 1024).toFixed(0)} KB raw, about ${(br / 1024).toFixed(0)} KB over the wire with Brotli`);
