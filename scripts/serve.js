#!/usr/bin/env node
// Serves dist/ the way Cloudflare Pages will, applying the rules in _headers (cache and security headers).
// node scripts/serve.js [dir] [port]
const http = require('http'), fs = require('fs'), path = require('path');
const dist = path.resolve(process.argv[2] || path.join(__dirname, '..', 'dist')), port = +(process.argv[3] || process.env.PORT || 8765);
const rules = []; let cur = null;
for (const line of fs.readFileSync(path.join(dist, '_headers'), 'utf8').split(/\r?\n/)) {
  if (!line.trim() || line.startsWith('#')) continue;
  if (!/^\s/.test(line)) { cur = { pat: line.trim(), h: {} }; rules.push(cur); } else { const i = line.indexOf(':'); cur.h[line.slice(0, i).trim()] = line.slice(i + 1).trim(); }
}
const match = (pat, u) => pat === u || (pat.endsWith('*') && u.startsWith(pat.slice(0, -1)));
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.woff2': 'font/woff2', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
http.createServer(async (q, s) => {
  const api = /^\/api\/([a-z]+)$/.exec(q.url.split('?')[0]);
  if (q.method === 'POST' && api && fs.existsSync(path.join(__dirname, '..', 'functions', 'api', api[1] + '.js'))) {      // run the real Pages Function so preview and tests behave like production
    const chunks = []; for await (const c of q) chunks.push(c);
    const { onRequestPost } = await import(require('url').pathToFileURL(path.join(__dirname, '..', 'functions', 'api', api[1] + '.js')).href);
    const res = await onRequestPost({ request: new Request('http://' + q.headers.host + q.url, { method: 'POST', headers: q.headers, body: Buffer.concat(chunks) }), env: {} });
    s.writeHead(res.status, Object.fromEntries(res.headers)); return s.end();
  }
  const u = decodeURIComponent(q.url.split('?')[0]), f = path.join(dist, u === '/' ? 'index.html' : u);
  if (!f.startsWith(dist) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { s.writeHead(404, { 'Content-Type': 'text/plain' }); return s.end('Not found'); }
  const h = { 'Content-Type': mime[path.extname(f)] || 'application/octet-stream' };
  for (const r of rules) if (match(r.pat, u)) Object.assign(h, r.h);
  s.writeHead(200, h); fs.createReadStream(f).pipe(s);
}).listen(port, () => console.log(`serving ${dist} at http://localhost:${port}`));
