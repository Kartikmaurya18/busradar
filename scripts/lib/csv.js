// Small CSV reader for GTFS files: quoted fields, "" escapes, BOM, CRLF. Streams, so 180 MB files are fine.
const fs = require('fs'), readline = require('readline');
const parseLine = l => {
  const out = []; let cur = '', q = false;
  for (let i = 0; i < l.length; i++) {
    const c = l[i];
    if (q) { if (c === '"') { if (l[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true; else if (c === ',') { out.push(cur); cur = ''; } else cur += c;
  }
  out.push(cur); return out;
};
/** Async generator of row objects keyed by header name. */
async function* rows(file) {
  let head = null;
  for await (let l of readline.createInterface({ input: fs.createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity })) {
    if (!head) { head = parseLine(l.replace(/^\uFEFF/, '')); continue; }
    if (!l) continue;
    const a = parseLine(l), o = {}; for (let i = 0; i < head.length; i++) o[head[i]] = a[i] ?? ''; yield o;
  }
}
const all = async file => { const o = []; for await (const r of rows(file)) o.push(r); return o; };
module.exports = { parseLine, rows, all };
