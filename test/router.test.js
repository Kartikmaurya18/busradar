const test = require('node:test'), assert = require('node:assert/strict');
const { createOsrmRouter, RouterUnavailable, decode, metres } = require('../scripts/lib/router.js');
const { convert, pairKey } = require('../scripts/lib/convert.js');
const { base, encodeLine } = require('./helpers.js');

const A = [19.0, 72.84], B = [19.01, 72.85];                 // about 1.5 km apart
const bendy = encodeLine([[19.0, 72.84], [19.0, 72.85], [19.01, 72.85]]);   // an L-shaped street path, ~2.1 km
const ok = (geometry, snap = [3, 4]) => ({ code: 'Ok', routes: [{ geometry, distance: 0 }], waypoints: snap.map(distance => ({ distance })) });
const reply = (body, status = 200) => ({ status, json: async () => body });
const make = (handler, extra = {}) => { const calls = [], sleeps = []; const r = createOsrmRouter({ fetchImpl: async (u, o) => { calls.push({ u, o }); return handler(u, calls.length); }, sleep: async ms => { sleeps.push(ms); }, ...extra }); return { ...r, calls, sleeps }; };

test('decode reads a precision-5 polyline back into lat/lon pairs', () => {
  const d = decode(bendy); assert.equal(d.length, 3); assert.deepEqual(d[0], [19, 72.84]); assert.deepEqual(d[2], [19.01, 72.85]);
});

test('route returns a polyline that starts and ends exactly on the two stops', async () => {
  const r = make(() => reply(ok(encodeLine([[19.00003, 72.84002], [19.0, 72.85], [19.00998, 72.85001]]))));
  const { poly } = await r.route(A, B); const p = decode(poly);
  assert.deepEqual(p[0], [19, 72.84]); assert.deepEqual(p.at(-1), [19.01, 72.85]); assert.equal(p.length, 3);
});

test('the request sends only coordinates and a generic user agent, in OSRM lon,lat order', async () => {
  const r = make(() => reply(ok(bendy))); await r.route(A, B);
  const { u, o } = r.calls[0];
  assert.match(u, /\/route\/v1\/driving\/72\.84,19;72\.85,19\.01\?/); assert.match(u, /radiuses=150;150/);
  assert.equal(o.headers['User-Agent'], 'transit-geometry-tool/1.0'); assert.doesNotMatch(JSON.stringify(o) + u, /busradar/i);
});

test('requests are spaced out: no pause before the first, a pause before each next one', async () => {
  const r = make(() => reply(ok(bendy)), { delayMs: 1100 }); await r.route(A, B); await r.route(A, B); await r.route(A, B);
  assert.deepEqual(r.sleeps, [1100, 1100]);
});

test('"no route" answers (HTTP 400 with an OSRM code) are a result, not an outage', async () => {
  const r = make(() => reply({ code: 'NoRoute', message: 'x' }, 400)); assert.deepEqual(await r.route(A, B), { poly: null, why: 'NoRoute' });
  assert.equal(r.calls.length, 1, 'not retried');
});

test('a stop that is far from any road is not trusted', async () => {
  const r = make(() => reply(ok(bendy, [3, 180]))); const x = await r.route(A, B); assert.equal(x.poly, null); assert.match(x.why, /too far/);
  const missing = make(() => reply(ok(bendy, [3, undefined]))); assert.equal((await missing.route(A, B)).poly, null, 'a missing distance counts as untrusted');
});

test('an absurd detour is rejected, a normal bend is kept', async () => {
  const far = encodeLine([[19.0, 72.84], [19.0, 72.99], [19.01, 72.85]]);        // ~15 km for stops 1.5 km apart
  const bad = make(() => reply(ok(far))); const x = await bad.route(A, B); assert.equal(x.poly, null); assert.match(x.why, /detour/);
  assert.ok((await make(() => reply(ok(bendy))).route(A, B)).poly);
  assert.ok(metres(A, B) > 1400 && metres(A, B) < 1600);
});

test('a geometry with fewer than two points is rejected', async () => {
  assert.equal((await make(() => reply(ok(''))).route(A, B)).poly, null);
  assert.equal((await make(() => reply({ code: 'Ok', routes: [], waypoints: [] })).route(A, B)).poly, null);
});

test('rate limits and server errors are retried with growing pauses, then reported as an outage', async () => {
  let n = 0; const r = make(() => ++n < 3 ? reply({}, 429) : reply(ok(bendy)), { delayMs: 100 });
  assert.ok((await r.route(A, B)).poly); assert.equal(r.calls.length, 3); assert.deepEqual(r.sleeps, [200, 400]);
  const down = make(() => reply({}, 503), { retries: 2 });
  await assert.rejects(down.route(A, B), e => e instanceof RouterUnavailable && /503/.test(e.message)); assert.equal(down.calls.length, 3);
});

test('network failures and non-JSON answers are an outage too, never "no route"', async () => {
  const dead = make(() => { throw new Error('boom'); }, { retries: 1 }); await assert.rejects(dead.route(A, B), RouterUnavailable); assert.equal(dead.calls.length, 2);
  const html = make(() => ({ status: 200, json: async () => { throw new Error('not json'); } })); await assert.rejects(html.route(A, B), RouterUnavailable);
});

/* convert(): where street paths slot into the map lines */
const roadsOf = (res, p) => p.e.map(i => decode(res.roads[i]));
const straight = (a, b) => encodeLine([a, b]);

test('convert asks for pairs with no map line, most used first, and keeps them straight meanwhile', () => {
  const r = convert(base(), null);
  assert.equal(r.stats.straight, r.stats.edges); assert.equal(r.missing.size, 3, 'A>B, B>C, D>C');
  const ab = r.missing.get(pairKey(['', 19.0, 72.84], ['', 19.01, 72.85]));
  assert.equal(ab.weight, 3, 'three trips run A>B'); assert.deepEqual(ab.a, [19, 72.84]);
  const dc = r.missing.get(pairKey(['', 19.03, 72.87], ['', 19.02, 72.86])); assert.equal(dc.weight, 1);
});

test('a street path is used for its pair and counted as routed', () => {
  const key = pairKey(['', 19.0, 72.84], ['', 19.01, 72.85]), lines = new Map([[key, bendy]]);
  const r = convert(base(), null, { lines }); const ten = r.trips.find(p => p.r === '10');
  assert.equal(r.stats.routed, 1); assert.equal(r.stats.straight, 2, 'the other two segments are still straight');
  assert.equal(r.roads[ten.e[0]], bendy); assert.equal(r.missing.has(key), false, 'no longer wanted');
});

test('pairs a router already checked are not asked for again', () => {
  const first = convert(base(), null); const checked = new Set(first.missing.keys());
  const r = convert(base(), null, { checked }); assert.equal(r.missing.size, 0); assert.equal(r.stats.straight, r.stats.edges, 'still drawn straight');
});

test('old straight roads stay as they are unless reroute is on', () => {
  const first = convert(base(), null), prev = { stops: first.stops, roads: first.roads, trips: first.trips };
  assert.equal(convert(base(), prev).missing.size, 0, 'reused, nothing to ask');
  const r = convert(base(), prev, { reroute: true }); assert.equal(r.missing.size, 3); assert.equal(r.stats.provisional, 3);
});

test('reroute replaces a long straight placeholder with a street path, but keeps real curves and short roads', () => {
  const first = convert(base(), null, { lines: new Map([[pairKey(['', 19.0, 72.84], ['', 19.01, 72.85]), bendy]]) });
  const prev = { stops: first.stops, roads: first.roads, trips: first.trips };
  const r = convert(base(), prev, { reroute: true });
  assert.equal(r.missing.has(pairKey(['', 19.0, 72.84], ['', 19.01, 72.85])), false, 'the bendy road is real geometry, left alone');
  assert.equal(r.missing.size, 2, 'the two straight ones are asked for');
  const short = { ...base(), stops: new Map([...base().stops, ['B', { n: 'Beta', la: 19.0003, lo: 72.8403 }]]) };    // ~45 m from A
  const s1 = convert(short, null), s2 = convert(short, { stops: s1.stops, roads: s1.roads, trips: s1.trips }, { reroute: true });
  assert.ok(![...s2.missing.values()].some(m => metres(m.a, m.b) < 100), 'a 45 m straight road is genuine');
});

test('with a street path supplied, the second pass keeps the stop sequence and trips unchanged', () => {
  const plain = convert(base(), null), lines = new Map([...plain.missing.keys()].map(k => [k, bendy]));
  const routed = convert(base(), null, { lines });
  assert.deepEqual(routed.trips.map(p => ({ ...p, e: 0 })), plain.trips.map(p => ({ ...p, e: 0 })));
  assert.deepEqual(routed.stops, plain.stops); assert.equal(routed.stats.routed, 3); assert.equal(routed.stats.straight, 0);
});
