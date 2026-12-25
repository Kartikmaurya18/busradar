const test = require('node:test'), assert = require('node:assert/strict');
const load = () => import('../functions/api/vitals.js');
const good = (o = {}) => ({ v: 1, release: 'abc12345', sample: 1, nav: 'navigate', cached: false, conn: '4g', phone: true, sw: true, standalone: false, mem: 4, cpu: 8, dpr: 2, vw: 390, lcp: 1800, fcp: 900, ttfb: 250, cls: .012, inp: 120, ready: 2100, data: 640, fps: 58.3, jank: 3.1, fp95: 24, ...o });
const post = (body, headers = {}) => new Request('https://busradar.example/api/vitals', { method: 'POST', headers: { 'Sec-Fetch-Site': 'same-origin', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
const quiet = async fn => { const l = console.log; console.log = () => { }; try { return await fn(); } finally { console.log = l; } };

test('sanitize accepts a normal report and turns flags into labels', async () => {
  const { sanitize } = await load(); const { v, error } = sanitize(good());
  assert.equal(error, undefined); assert.equal(v.device, 'phone'); assert.equal(v.sw, 'sw'); assert.equal(v.cache, 'network'); assert.equal(v.mode, 'web'); assert.equal(v.lcp, 1800); assert.equal(v.cls, .012);
});
test('sanitize marks missing or invalid numbers as -1 and clamps silly ones', async () => {
  const { sanitize } = await load(); const { v } = sanitize(good({ inp: undefined, lcp: 'fast', fcp: -50, ttfb: 1e12, fps: 9999, jank: 500, cls: NaN }));
  assert.equal(v.inp, -1); assert.equal(v.lcp, -1); assert.equal(v.fcp, -1); assert.equal(v.ttfb, 120000); assert.equal(v.fps, 240); assert.equal(v.jank, 100); assert.equal(v.cls, -1);
});
test('sanitize only lets known words through', async () => {
  const { sanitize } = await load(); const { v } = sanitize(good({ nav: '<script>', conn: 'warp', release: '../../etc/passwd', extra: 'x', cookie: 'abc' }));
  assert.equal(v.nav, ''); assert.equal(v.conn, ''); assert.equal(v.release, 'unknown'); assert.equal('extra' in v, false); assert.equal('cookie' in v, false);
});
test('sanitize rejects what is not a report, or has nothing measured', async () => {
  const { sanitize } = await load();
  for (const bad of [null, 'x', [], {}, good({ v: 2 })]) assert.ok(sanitize(bad).error);
  assert.ok(sanitize(good({ lcp: -1, fcp: -1, ttfb: -1, cls: -1, inp: -1, ready: -1, fps: -1 })).error, 'an empty measurement is not stored');
});
test('sampling rate is kept between 0.001 and 1', async () => {
  const { sanitize } = await load(); assert.equal(sanitize(good({ sample: 0.25 })).v.sample, .25); assert.equal(sanitize(good({ sample: 0 })).v.sample, 1, 'missing means every visit'); assert.equal(sanitize(good({ sample: 5 })).v.sample, 1);
});
test('dataPoint has one index, 7 blobs and 15 doubles, in the documented order', async () => {
  const { sanitize, dataPoint } = await load(); const d = dataPoint(sanitize(good()).v);
  assert.deepEqual(d.indexes, ['abc12345']); assert.equal(d.blobs.length, 7); assert.equal(d.doubles.length, 15); assert.equal(d.blobs[0], 'abc12345'); assert.equal(d.doubles[0], 1800); assert.equal(d.doubles[14], 1);
  assert.ok(d.blobs.every(b => typeof b === 'string') && d.doubles.every(x => typeof x === 'number'), 'Analytics Engine needs strings and numbers only');
});
test('POST returns 204, logs one line and writes one data point when the binding exists', async () => {
  const { onRequestPost } = await load(); const lines = [], points = []; const l = console.log; console.log = x => lines.push(x);
  try { const res = await onRequestPost({ request: post(good()), env: { VITALS: { writeDataPoint: p => points.push(p) } } }); assert.equal(res.status, 204); assert.equal(res.headers.get('Cache-Control'), 'no-store'); } finally { console.log = l; }
  assert.equal(lines.length, 1); assert.equal(JSON.parse(lines[0]).busradar_vitals.lcp, 1800); assert.equal(points.length, 1);
});
test('POST works with no Analytics Engine binding, and a storage failure never reaches the visitor', async () => {
  const { onRequestPost } = await load();
  assert.equal((await quiet(() => onRequestPost({ request: post(good()), env: {} }))).status, 204);
  assert.equal((await quiet(() => onRequestPost({ request: post(good()), env: { VITALS: { writeDataPoint() { throw new Error('quota'); } } } }))).status, 204);
});
test('POST refuses other sites, junk, oversize bodies, and invalid reports', async () => {
  const { onRequestPost } = await load(); const st = async r => (await quiet(() => onRequestPost({ request: r, env: {} }))).status;
  assert.equal(await st(post(good(), { 'Sec-Fetch-Site': 'cross-site' })), 403); assert.equal(await st(post(good(), { Origin: 'https://evil.example' })), 403);
  assert.equal(await st(post('nope')), 400); assert.equal(await st(post({ hello: 1 })), 422); assert.equal(await st(post(good({ junk: 'x'.repeat(5000) }))), 413);
});
test('other methods get 405', async () => { const { onRequest } = await load(); const r = onRequest(); assert.equal(r.status, 405); assert.equal(r.headers.get('Allow'), 'POST'); });
