const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const { validate } = require('../scripts/lib/validate.js'), { encodeLine } = require('../core.js');

const good = () => ({
  stops: [['Alpha', 19.0, 72.84], ['Beta', 19.01, 72.85], ['Gamma', 19.02, 72.86]],
  roads: [encodeLine([[19.0, 72.84], [19.01, 72.85]]), encodeLine([[19.01, 72.85], [19.02, 72.86]])],
  trips: [{ r: '10', h: 'Gamma', d: 0, s: [0, 1, 2], e: [0, 1], o: [0, 300, 400], t: { 31: [28800, 1800] } }],
  land: [['sea', 'x'], ['city', 'x']], meta: { feedEnd: '20991231' },
});
const bad = (mut, expect) => { const d = good(); mut(d); const r = validate(d); assert.ok(r.errors.some(e => expect.test(e)), `expected /${expect.source}/ in ${JSON.stringify(r.errors)}`); };

test('a correct data set has no errors', () => { const r = validate(good()); assert.deepEqual(r.errors, []); assert.equal(r.info.patterns, 1); });
test('rejects a stop outside the Mumbai region', () => bad(d => d.stops[1] = ['Far', 28.6, 77.2], /outside the Mumbai region/));
test('rejects a stop with no name', () => bad(d => d.stops[0][0] = '', /missing name/));
test('rejects a broken polyline', () => bad(d => d.roads[0] = 42, /not a valid polyline/));
test('rejects a stop index that does not exist', () => bad(d => d.trips[0].s = [0, 1, 9], /stop index out of range/));
test('rejects a pattern whose roads do not match its stops', () => bad(d => d.trips[0].e = [0], /one valid road between each pair/));
test('rejects running times that go backwards or do not start at 0', () => { bad(d => d.trips[0].o = [0, -5, 400], /never go backwards/); bad(d => d.trips[0].o = [5, 300, 400], /start at 0/); });
test('rejects a trip lasting more than 6 hours', () => bad(d => d.trips[0].o = [0, 20000, 4000], /hours/));
test('rejects a bad weekday mask', () => { bad(d => d.trips[0].t = { 0: [100] }, /bad weekday mask/); bad(d => d.trips[0].t = { 200: [100] }, /bad weekday mask/); });
test('rejects negative or fractional start times', () => { bad(d => d.trips[0].t = { 31: [-5] }, /increasing whole seconds/); bad(d => d.trips[0].t = { 31: [10.5] }, /increasing whole seconds/); });
test('rejects a pattern with no trips', () => bad(d => d.trips[0].t = {}, /no trips/));
test('rejects direction other than 0 or 1', () => bad(d => d.trips[0].d = 2, /direction/));
test('rejects roads that are nowhere near their stops', () => bad(d => d.roads = [encodeLine([[19.5, 72.9], [19.51, 72.91]]), encodeLine([[19.5, 72.9], [19.51, 72.91]])], /do not start and end near their stops/));
test('rejects land data without a sea and a city', () => bad(d => d.land = [], /sea and city/));
test('rejects an empty feed', () => bad(d => d.trips = [], /no patterns at all/));
test('rejects meta without a valid end date, and warns when the timetable has expired', () => {
  bad(d => d.meta = {}, /feedEnd/); const d = good(); d.meta.feedEnd = '20200101'; assert.ok(validate(d).warnings.some(w => /expired/.test(w)));
});
test('compared with the live data, a big drop in routes or stops is an error', () => {
  const prev = good(); prev.trips = Array.from({ length: 10 }, () => prev.trips[0]);
  const r = validate(good(), prev); assert.ok(r.errors.some(e => /route patterns fell from 10 to 1/.test(e)));
});

test('the data shipped in data/ passes every check', () => {
  const j = n => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', n + '.json'), 'utf8'));
  const r = validate({ stops: j('stops'), roads: j('roads'), trips: j('trips'), land: j('land'), meta: j('meta') });
  assert.deepEqual(r.errors, []);
  assert.ok(r.info.routes >= 300 && r.info.stops >= 3000 && r.info.patterns >= 500, 'looks like a real city timetable: ' + JSON.stringify(r.info));
  assert.equal(r.info.segmentsFarFromStops, 0);
});
