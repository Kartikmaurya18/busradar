#!/usr/bin/env node
// Performance budget: fails if the built site (dist/) gets heavier than agreed. Sizes are Brotli-compressed, like Cloudflare serves them.
// node scripts/check-budget.js          (run after: npm run build)
const fs = require('fs'), path = require('path'), zlib = require('zlib');

// KB, Brotli. Set about 20% above the size when written (December 2026), so real growth is noticed but small changes are not.
const BUDGETS_KB = {
  'first screen (page + scripts + data + main font)': 400,   // what must arrive before buses appear
  'scripts': 30,
  'timetable data': 360,
  'fonts': 130,
  'everything saved for offline use': 520,
};

const kb = b => b / 1024;
const brotli = b => zlib.brotliCompressSync(b, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 6 } }).length;
const size = (f, raw) => { const b = fs.readFileSync(f); return raw ? b.length : brotli(b); };

/** files: [{ name, kind: 'html'|'js'|'data'|'font'|'other', critical: bool, bytes }] -> [{ label, kb, budget, ok }] */
function check(files, budgets = BUDGETS_KB) {
  const sum = f => kb(files.filter(f).reduce((a, x) => a + x.bytes, 0));
  const used = {
    'first screen (page + scripts + data + main font)': sum(x => x.critical),
    'scripts': sum(x => x.kind === 'js'), 'timetable data': sum(x => x.kind === 'data'), 'fonts': sum(x => x.kind === 'font'), 'everything saved for offline use': sum(() => true),
  };
  return Object.entries(budgets).map(([label, budget]) => ({ label, kb: used[label], budget, ok: used[label] <= budget }));
}

function scan(dist) {
  const files = [], walk = d => fs.readdirSync(d, { withFileTypes: true }).forEach(e => {
    const p = path.join(d, e.name); if (e.isDirectory()) return walk(p);
    const rel = '/' + path.relative(dist, p).replace(/\\/g, '/'), ext = path.extname(p);
    if (['/_headers', '/sw.js'].includes(rel)) return;                                // not downloaded by visitors as part of the page
    const kind = ext === '.html' ? 'html' : ext === '.js' ? 'js' : ext === '.json' ? 'data' : ext === '.woff2' ? 'font' : 'other';
    const critical = kind === 'html' || kind === 'js' || (kind === 'data' && !/meta\./.test(rel)) || /mukta-500-latin/.test(rel);
    files.push({ name: rel, kind, critical, bytes: ext === '.woff2' || ext === '.png' ? size(p, true) : size(p) });
  });
  walk(dist); return files;
}

module.exports = { check, scan, BUDGETS_KB };
if (require.main === module) {
  const dist = path.resolve(process.argv[2] || path.join(__dirname, '..', 'dist'));
  if (!fs.existsSync(dist)) { console.error('No dist/ folder. Run: npm run build'); process.exit(2); }
  const rows = check(scan(dist)); let bad = 0;
  for (const r of rows) { console.log(`${r.ok ? 'ok  ' : 'OVER'}  ${r.label.padEnd(50)} ${r.kb.toFixed(1).padStart(7)} KB  (budget ${r.budget} KB)`); if (!r.ok) bad++; }
  if (bad) { console.error(`\n${bad} budget(s) exceeded. Find what grew, or raise the budget in scripts/check-budget.js with a reason.`); process.exit(1); }
}
