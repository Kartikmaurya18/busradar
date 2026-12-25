const test = require('node:test'), assert = require('node:assert/strict');
const { makeCls, makeInp, makeFrames } = require('../vitals.js');
const V = require('../scripts/lib/vitals.js');

/* ---- measuring (browser side) ---- */
test('CLS is the worst burst of layout shifts, not the sum of the whole visit', () => {
  const c = makeCls(); [[100, .05], [600, .06], [3000, .02], [9000, .03]].forEach(([t, v]) => c.add({ startTime: t, value: v }));
  assert.equal(+c.value.toFixed(3), 0.11, '0.05 + 0.06 happened within a second; the later shifts are separate bursts');
});
test('CLS ignores shifts that follow a tap or key press', () => {
  const c = makeCls(); c.add({ startTime: 100, value: .3, hadRecentInput: true }); c.add({ startTime: 200, value: .02 }); assert.equal(c.value, .02);
});
test('CLS: a burst longer than 5 seconds is split', () => {
  const c = makeCls(); for (let t = 0; t <= 6000; t += 500) c.add({ startTime: t, value: .01 }); assert.ok(Math.abs(c.value - 0.10) < 1e-9, 'the first 5 seconds count (0.10), not the whole 6 seconds (0.13): ' + c.value);
});
test('INP is the slowest interaction when there are few', () => {
  const i = makeInp(); [[1, 80], [2, 240], [3, 120]].forEach(([id, d]) => i.add({ interactionId: id, duration: d })); assert.equal(i.value, 240);
});
test('INP keeps the longest event of one interaction, and ignores events with no interaction', () => {
  const i = makeInp(); i.add({ interactionId: 5, duration: 60 }); i.add({ interactionId: 5, duration: 200 }); i.add({ interactionId: 5, duration: 90 }); i.add({ interactionId: 0, duration: 9999 });
  assert.equal(i.value, 200);
});
test('INP with 100 interactions skips the 2 slowest outliers', () => {
  const i = makeInp(); for (let id = 1; id <= 100; id++) i.add({ interactionId: id, duration: id === 1 ? 5000 : id === 2 ? 4000 : 100 }); assert.equal(i.value, 100);
});
test('INP is -1 when nothing was tapped', () => assert.equal(makeInp().value, -1));
test('frame pacing: steady 60 fps', () => {
  const f = makeFrames(); for (let i = 0; i < 300; i++) f.add(16.67); const s = f.summary(); assert.ok(Math.abs(s.fps - 60) < .2); assert.equal(s.jank, 0); assert.ok(s.fp95 < 17);
});
test('frame pacing: a struggling phone shows low fps, many slow frames and a high p95', () => {
  const f = makeFrames(); for (let i = 0; i < 300; i++) f.add(i % 4 === 0 ? 120 : 33); const s = f.summary(); assert.ok(s.fps < 20); assert.equal(s.jank, 25); assert.equal(s.fp95, 120);
});
test('frame pacing ignores gaps from a hidden tab, and waits for enough time before it says anything', () => {
  const f = makeFrames(); for (let i = 0; i < 7; i++) f.add(300); assert.equal(f.summary(), null, 'only 7 frames');
  const g = makeFrames(); for (let i = 0; i < 20; i++) g.add(16.7); assert.equal(g.summary(), null, 'frames are fine but only a third of a second was watched');
  const h = makeFrames(); for (let i = 0; i < 100; i++) h.add(16.7); h.add(30000); h.add(-5); h.add(0); assert.equal(h.count, 100, 'a hidden-tab gap, negative and zero intervals are not frames'); assert.ok(h.summary());
});
test('a very slow phone still reports: 10 frames in 2.5 seconds is 4 fps, not "unknown"', () => {
  const f = makeFrames(); for (let i = 0; i < 10; i++) f.add(250); const s = f.summary(); assert.equal(s.fps, 4); assert.equal(s.jank, 100); assert.equal(s.fp95, 250);
});

/* ---- analysing (the report) ---- */
test('rate follows Google\'s thresholds', () => {
  assert.equal(V.rate('lcp', 2500), 'good'); assert.equal(V.rate('lcp', 2501), 'needs'); assert.equal(V.rate('lcp', 4001), 'poor');
  assert.equal(V.rate('cls', .1), 'good'); assert.equal(V.rate('cls', .26), 'poor'); assert.equal(V.rate('inp', 200), 'good'); assert.equal(V.rate('inp', 501), 'poor'); assert.equal(V.rate('fps', 30), null);
});
test('percentile: nearest rank, and weights count', () => {
  const p = [[10, 1], [20, 1], [30, 1], [40, 1]]; assert.equal(V.percentile(p, .5), 20); assert.equal(V.percentile(p, .75), 30); assert.equal(V.percentile(p, 1), 40); assert.equal(V.percentile([], .5), null);
  assert.equal(V.percentile([[10, 1], [100, 9]], .5), 100, 'one visit of weight 9 outweighs a single visit of weight 1');
});
const rec = (o = {}) => ({ release: 'r1', nav: 'navigate', conn: '4g', device: 'phone', sw: 'sw', cache: 'network', mode: 'web', lcp: 2000, fcp: 1000, ttfb: 300, cls: .01, inp: 100, ready: 2500, data: 500, fps: 58, jank: 2, fp95: 20, mem: 4, cpu: 8, dpr: 2, vw: 390, sample: 1, w: 1, ...o });
test('summarize gives p50/p75/p95 and the share of good, needs-work and poor visits', () => {
  const rs = [1000, 2000, 3000, 5000].map(lcp => rec({ lcp })); const g = V.summarize(rs)[0], m = g.metrics.lcp;
  assert.equal(g.views, 4); assert.equal(m.p50, 2000); assert.equal(m.p75, 3000); assert.equal(m.good, 50); assert.equal(m.needs, 25); assert.equal(m.poor, 25); assert.equal(m.verdict, 'needs');
});
test('summarize skips metrics that were not measured (-1)', () => {
  const g = V.summarize([rec({ inp: -1 }), rec({ inp: -1 }), rec({ inp: 300 })])[0]; assert.equal(g.metrics.inp.n, 1); assert.equal(g.metrics.inp.p50, 300);
  assert.equal(V.summarize([rec({ inp: -1 })])[0].metrics.inp, undefined);
});
test('summarize can split by device, memory and release, biggest group first', () => {
  const rs = [rec({ device: 'phone' }), rec({ device: 'phone' }), rec({ device: 'desktop', mem: 16, release: 'r2' })];
  assert.deepEqual(V.summarize(rs, 'device').map(g => [g.name, g.views]), [['phone', 2], ['desktop', 1]]);
  assert.deepEqual(V.summarize([rec({ mem: 1 }), rec({ mem: 4 }), rec({ mem: 8 }), rec({ mem: -1 })], 'memory').map(g => g.name).sort(), ['high memory (8 GB+)', 'low memory (2 GB or less)', 'memory unknown', 'mid memory (4 GB)']);
  assert.ok(V.summarize(rs, 'release').some(g => g.name === 'release r2')); assert.throws(() => V.summarize(rs, 'nonsense'), /unknown grouping/);
});
test('sampled data is scaled back up: 1 in 4 measured means 4 visits each', () => {
  const g = V.summarize([rec({ w: 4, sample: .25 }), rec({ w: 4, sample: .25 })])[0]; assert.equal(g.views, 8); assert.equal(g.samples, 2);
  const slow = V.summarize([rec({ lcp: 1000, w: 1 }), rec({ lcp: 9000, w: 9 })])[0].metrics.lcp; assert.equal(slow.p50, 9000, 'the weighted majority decides');
});
test('fromLogs finds report lines inside noisy log output and weighs them by sample rate', () => {
  const line = o => `2026-12-24T10:00:00Z  POST /api/vitals  Ok  (log) ${JSON.stringify({ busradar_vitals: o })}`;
  const text = ['unrelated line', line({ release: 'a', lcp: 1500, sample: .5 }), '{"busradar_error":{"kind":"error"}}', 'garbage {"busradar_vitals": not json}}', line({ release: 'a', lcp: 2500, sample: 1 })].join('\n');
  const r = V.fromLogs(text); assert.equal(r.length, 2); assert.deepEqual(r.map(x => x.w), [2, 1]); assert.equal(r[0].lcp, 1500);
});
test('column names match the endpoint that writes them', async () => {
  const f = await import('../functions/api/vitals.js'); assert.deepEqual(f.VITALS_BLOBS, V.BLOBS); assert.deepEqual(f.VITALS_DOUBLES, V.DOUBLES);
});
test('sql asks for every column, a bounded time window and a row limit', () => {
  const q = V.sql(7); assert.match(q, /FROM busradar_vitals/); assert.match(q, /INTERVAL '7' DAY/); assert.match(q, /LIMIT 100000/); assert.match(q, /blob7/); assert.match(q, /double15/); assert.match(q, /_sample_interval/);
  assert.match(V.sql(99999), /INTERVAL '90' DAY/); assert.match(V.sql(-4), /INTERVAL '1' DAY/); assert.ok(!/;|--/.test(V.sql('1; DROP')), 'a hostile value cannot add SQL');
});
test('fromRows maps Analytics Engine columns back to named fields and weights by both sampling rates', () => {
  const row = { _sample_interval: 10, sample: undefined }; V.BLOBS.forEach((k, i) => row['blob' + (i + 1)] = k === 'release' ? 'abc' : k + '-x'); V.DOUBLES.forEach((k, i) => row['double' + (i + 1)] = k === 'sample' ? .5 : i);
  const r = V.fromRows([row])[0]; assert.equal(r.release, 'abc'); assert.equal(r.device, 'device-x'); assert.equal(r.lcp, 0); assert.equal(r.ttfb, 2); assert.equal(r.w, 20);
});
test('queryAnalyticsEngine calls Cloudflare with the token and parses rows', async () => {
  let seen; const fetchImpl = async (url, init) => { seen = [url, init]; return new Response(JSON.stringify({ data: [{ blob1: 'r', double1: 1500, double15: 1, _sample_interval: 1 }] }), { status: 200 }); };
  const r = await V.queryAnalyticsEngine({ account: 'acc1', token: 'tok1', days: 3, fetchImpl });
  assert.equal(seen[0], 'https://api.cloudflare.com/client/v4/accounts/acc1/analytics_engine/sql'); assert.equal(seen[1].headers.Authorization, 'Bearer tok1'); assert.match(seen[1].body, /INTERVAL '3' DAY/);
  assert.equal(r.length, 1); assert.equal(r[0].lcp, 1500);
});
test('queryAnalyticsEngine explains a refusal', async () => {
  await assert.rejects(() => V.queryAnalyticsEngine({ account: 'a', token: 'bad', fetchImpl: async () => new Response('forbidden', { status: 403 }) }), /Cloudflare answered 403/);
});
test('format prints a readable table', () => {
  const out = V.format(V.summarize([rec(), rec({ lcp: 3000 })])); assert.match(out, /All visits: 2 visits/); assert.match(out, /LCP \(ms\)/); assert.match(out, /Map fps/); assert.match(out, /good|needs|poor/);
});
