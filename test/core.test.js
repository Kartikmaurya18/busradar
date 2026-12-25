const test = require('node:test'), assert = require('node:assert/strict');
const BusCore = require('../core.js'), { KX, KY, line, encodeLine, service, hm, buildPattern, starts, after, each, histogram, spot } = BusCore;

const ist = (y, mo, d, h = 0, mi = 0) => Date.UTC(y, mo - 1, d, h, mi);   // "India time as milliseconds"
const pat = (o, t, extra = {}) => buildPattern({ r: '1', h: 'X', d: 0, s: o.map((_, i) => i), e: o.slice(1).map((_, i) => i), o, t, ...extra }, 0);

test('polyline encode then decode returns the same points (to 1 metre)', () => {
  const pts = [[19.07, 72.85], [19.0712, 72.8534], [19.0699, 72.86]];
  const d = line(encodeLine(pts));
  pts.forEach(([la, lo], i) => { assert.ok(Math.abs(d.x[i] - lo * KX) < 1); assert.ok(Math.abs(d.y[i] + la * KY) < 1); });
  assert.equal(d.d.length, 3); assert.ok(d.L > 1000);
});
test('decoding a polyline from Google\'s documentation', () => {
  const d = line('_p~iF~ps|U_ulLnnqC_mqNvxq`@');   // (38.5,-120.2) (40.7,-120.95) (43.252,-126.453)
  assert.equal(d.x.length, 3);
  assert.ok(Math.abs(d.y[0] + 38.5 * KY) < 1 && Math.abs(d.x[0] - -120.2 * KX) < 1);
});

test('hm formats seconds as HH:MM, wrapping past midnight', () => {
  assert.equal(hm(0), '00:00'); assert.equal(hm(8 * 3600 + 30 * 60), '08:30'); assert.equal(hm(25 * 3600 + 10 * 60), '01:10'); assert.equal(hm(59.6 * 60), '01:00');
});

test('service day: runs 04:00 to 04:00, Monday = 0', () => {
  const noon = service(ist(2026, 12, 23, 12));           // Wednesday
  assert.equal(noon.w, 2); assert.equal(noon.s, 12 * 3600);
  const small = service(ist(2026, 12, 24, 3));            // 03:00 Thursday still belongs to Wednesday's service day
  assert.equal(small.w, 2); assert.equal(small.s, 27 * 3600); assert.equal(small.d, noon.d);
  const four = service(ist(2026, 12, 24, 4));
  assert.equal(four.w, 3); assert.equal(four.s, 4 * 3600);
  assert.equal(service(ist(2026, 12, 21, 9)).w, 0);       // a Monday
  assert.equal(service(ist(2026, 12, 27, 9)).w, 6);       // a Sunday
});

test('buildPattern turns offsets and start deltas into absolute seconds', () => {
  const p = pat([0, 60, 120], { 63: [30600, 600, 600] });
  assert.deepEqual(p.c, [0, 60, 180]); assert.equal(p.D, 180);
  assert.deepEqual(p.all, [[63, [30600, 31200, 31800]]]); assert.equal(p.n, 3);
});
test('starts picks only trips that run on that weekday', () => {
  const p = pat([0, 60], { 31: [3600], 96: [7200, 3600] });   // Mon-Fri = 31, Sat+Sun = 96
  assert.deepEqual([...starts(p, 0)], [3600]); assert.deepEqual([...starts(p, 5)], [7200, 10800]);
});
test('after is a binary search for the first value greater than v', () => {
  const a = [10, 20, 20, 30]; assert.equal(after(a, 5), 0); assert.equal(after(a, 20), 3); assert.equal(after(a, 30), 4);
});

test('each finds the trips on the road at a given moment', () => {
  const p = pat([0, 1800, 1800], { 127: [8 * 3600] });        // 08:00, lasts one hour, every day
  const hits = t => { const o = []; each(p, t, (st, day, el) => o.push([st, el])); return o; };
  assert.deepEqual(hits(ist(2026, 12, 23, 8, 30)), [[28800, 1800]]);
  assert.deepEqual(hits(ist(2026, 12, 23, 7, 59)), []);
  assert.deepEqual(hits(ist(2026, 12, 23, 9, 1)), []);
});
test('each finds trips that started yesterday and run past midnight', () => {
  const p = pat([0, 3600, 3600], { 1: [23 * 3600 + 30 * 60] });      // Mondays only, 23:30, lasts 2 hours
  const mon = service(ist(2026, 12, 21, 12)).d;
  const hits = t => { const o = []; each(p, t, (st, day, el) => o.push([day, el])); return o; };
  assert.deepEqual(hits(ist(2026, 12, 22, 0, 30)), [[mon, 3600]], 'Tuesday 00:30 is still Monday\'s trip');
  assert.deepEqual(hits(ist(2026, 12, 22, 12, 0)), [], 'Tuesday noon has none');
  assert.deepEqual(hits(ist(2026, 12, 29, 0, 30)).length, 1, 'and so is the next Monday\'s');
});
test('each handles GTFS-style start times after 24:00', () => {
  const p = pat([0, 600], { 1: [25 * 3600 + 10 * 60] });      // Monday service day, starts 01:10 Tuesday
  let n = 0; each(p, ist(2026, 12, 22, 1, 15), () => n++); assert.equal(n, 1);
});

test('spot places a bus along the road between two stops', () => {
  const road = line(encodeLine([[19.07, 72.85], [19.07, 72.86]]));    // due east
  const p = pat([0, 100], { 1: [0] }); const at = el => spot(p, el, [road]);
  assert.ok(Math.abs(at(0).x - road.x[0]) < 1e-6); assert.ok(Math.abs(at(50).x - (road.x[0] + road.x[1]) / 2) < 1e-6);
  assert.ok(Math.abs(at(100).x - road.x[1]) < 1e-6); assert.ok(Math.abs(at(50).a) < 1e-9, 'heading east');
  assert.equal(at(-30).x, road.x[0], 'before the trip it waits at the first stop'); assert.equal(at(999).x, road.x[1], 'after it, at the last');
});
test('spot moves to the right road on a multi-stop trip', () => {
  const r0 = line(encodeLine([[19.07, 72.85], [19.07, 72.86]])), r1 = line(encodeLine([[19.07, 72.86], [19.08, 72.86]]));   // east, then north
  const p = buildPattern({ r: '1', h: '', d: 0, s: [0, 1, 2], e: [0, 1], o: [0, 100, 100], t: { 1: [0] } }, 0);
  const s = spot(p, 150, [r0, r1]); assert.equal(s.k, 1); assert.ok(Math.abs(s.x - r1.x[0]) < 1e-6); assert.ok(s.a < -1.5, 'heading north (screen y goes up)');
});

test('each finds a trip scheduled for 00:30 on the new calendar day while the service day is still the old one', () => {
  const p = pat([0, 3600], { 2: [30 * 60] });                  // Tuesdays only, starts 00:30
  const tue = service(ist(2026, 12, 22, 12)).d;
  const hits = []; each(p, ist(2026, 12, 22, 0, 45), (st, day, el) => hits.push([day, el]));   // Tuesday 00:45 is still Monday's service day
  assert.deepEqual(hits, [[tue, 900]]);
  const none = []; each(p, ist(2026, 12, 21, 0, 45), (st, day, el) => none.push(el)); assert.deepEqual(none, [], 'Monday 00:45 is Sunday\'s service day, and that trip runs on Tuesdays only');
});
test('each finds a trip from yesterday\'s timetable that is still running at 05:00 (a 27:00 start)', () => {
  const p = pat([0, 5400, 5400], { 1: [27 * 3600] });          // Monday timetable, starts 27:00 = 03:00 Tuesday, lasts 3 hours
  const hits = []; each(p, ist(2026, 12, 22, 5, 0), (st, day, el) => hits.push(el));
  assert.deepEqual(hits, [7200]);
});

// The time bar's histogram used to count buses with each() at every quarter hour (04:00 + 15 min x slot, plus 1 ms). The one-pass version must match it exactly.
const isAC = r => r.startsWith('A-');
const sampled = (pats, d, f) => { const o = []; for (let m = 240; m < 1680; m += 15) { let n = 0; for (const p of pats) if (!f || (f === 'a') === isAC(p.r)) each(p, d * 864e5 + m * 6e4 + 1, () => n++); o.push(n); } return o; };
const sameAsSampled = (pats, d) => { const h = histogram(pats, d, isAC); for (const f of ['', 'a', 'n']) assert.deepEqual(h[f], sampled(pats, d, f), `filter "${f}"`); return h; };
test('histogram counts trips that cross midnight, start after 24:00, or start and end exactly on a slot', () => {
  const mon = service(ist(2026, 12, 21, 12)).d;
  const pats = [
    pat([0, 1800, 1800], { 127: [8 * 3600, 450, 450] }),                    // every day 08:00, 08:07:30, 08:15, one hour each
    pat([0, 3600, 3600], { 1: [23 * 3600 + 1800] }, { r: 'A-2' }),           // Mondays 23:30 for 2 hours: into Tuesday's small hours
    pat([0, 10800], { 1: [27 * 3600] }),                                     // Monday timetable, 27:00 start
    pat([0, 3600], { 2: [1800] }, { r: 'A-4' }),                             // Tuesdays 00:30: still Monday's service day
    pat([0, 900], { 127: [4 * 3600] }),                                      // exactly 04:00 to 04:15: slot 0 only
    pat([0, 899], { 127: [4 * 3600 + 1] }),                                  // 04:00:01 to 04:15:00: no slot
    pat([0, 1200], { 127: [3 * 3600 + 50 * 60] }),                           // 03:50 to 04:10 on the day's own timetable
    pat([0, 20 * 3600], { 64: [5 * 3600] }, { r: 'A-8' }),                   // Sundays only, a 20-hour trip
  ];
  for (const d of [mon - 1, mon, mon + 1, mon + 5]) sameAsSampled(pats, d);
  const h = sameAsSampled(pats, mon); assert.equal(h.n[0], 2, '04:00: the 03:50 trip and the 04:00-04:15 one'); assert.equal(h.n[1], 0);
});
test('histogram matches the sampled counts for many random trips, split AC / non-AC', () => {
  let seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;   // Park-Miller, repeatable
  const pats = Array.from({ length: 60 }, (_, i) => {
    const st = Array.from({ length: 1 + Math.floor(rnd() * 12) }, () => Math.floor(rnd() * 100800)).sort((a, b) => a - b), D = 300 + Math.floor(rnd() * 10800);
    return pat([0, D], { [1 + Math.floor(rnd() * 127)]: st.map((s, k) => k ? s - st[k - 1] : s) }, { r: (rnd() < .3 ? 'A-' : '') + i });
  });
  const mon = service(ist(2026, 12, 21, 12)).d; for (let d = mon - 1; d <= mon + 7; d++) sameAsSampled(pats, d);
});

test('runs: repeated bays, the final same-group run, and loops', () => {
  const groupOf = [0, 0, 1, 2, 3, 3, 4, 5, 5];   // stop index -> stop group
  const r = BusCore.runs({ s: [0, 1, 2, 3, 4, 5] }, groupOf);   // groups 0 0 1 2 3 3: a second bay at k=1, ends with a two-bay run
  assert.deepEqual(r.kp, [true, false, true, true, true, false]); assert.equal(r.fin, 4); assert.equal(r.loop, false);
  const l = BusCore.runs({ s: [0, 2, 3, 6, 1] }, groupOf);   // groups 0 1 2 4 0: a loop back to its first stop
  assert.equal(l.loop, true); assert.equal(l.fin, 4, 'only the last stop ends the loop, so k = 0 still departs'); assert.deepEqual(l.kp, [true, true, true, true, true]);
  assert.equal(BusCore.runs({ s: [7, 8] }, groupOf).fin, 0, 'a trip inside one group ends at once');
});
test('when: the one time rule', () => {
  const t = 10 * 3600 + 30 * 60;
  assert.deepEqual(BusCore.when(30, t), { main: 'due', sub: '10:30' });
  assert.deepEqual(BusCore.when(600, t), { main: '10 min', sub: '10:30' });
  assert.deepEqual(BusCore.when(75 * 60, t), { main: '10:30', sub: '' });
  assert.deepEqual(BusCore.when(-120, t), { main: '10:30', sub: 'passed' });
  assert.deepEqual(BusCore.when(600, t, true), { main: '10:30', sub: '' }, 'not now: the clock alone');
  assert.deepEqual(BusCore.when(null), { main: 'No more today', sub: '' });
});
