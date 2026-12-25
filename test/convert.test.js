const test = require('node:test'), assert = require('node:assert/strict');
const { convert, masks, secs, natural } = require('../scripts/lib/convert.js');
const { base, encodeLine, trip, times, stops } = require('./helpers.js');

test('secs reads GTFS times, including after midnight', () => {
  assert.equal(secs('08:30:00'), 30600); assert.equal(secs('25:10:05'), 90605); assert.equal(secs(''), null); assert.equal(secs('x'), null);
});
test('natural sorts route numbers the way people read them', () => {
  assert.deepEqual(['10', '9', 'A-2', '100', 'A-10'].sort(natural), ['9', '10', '100', 'A-2', 'A-10']);
});
test('weekday masks: bit 0 is Monday, bit 6 is Sunday', () => {
  const m = masks(base().calendar); assert.equal(m.get('wk'), 31); assert.equal(m.get('we'), 96);
  assert.equal(masks([{ service_id: 'x', monday: '0', tuesday: '0', wednesday: '0', thursday: '0', friday: '0', saturday: '0', sunday: '0' }]).size, 0, 'a service that never runs is ignored');
});

test('builds one pattern per route and stop sequence, with start times grouped by weekday', () => {
  const r = convert(base(), null);
  assert.equal(r.trips.length, 2);
  const nine = r.trips[0], ten = r.trips[1];                  // route 9 sorts before route 10
  assert.equal(nine.r, '9'); assert.equal(ten.r, '10');
  assert.deepEqual(ten.o, [0, 300, 400]);                      // running times as gaps between stops
  assert.deepEqual(ten.t, { 31: [28800, 1800], 96: [32400] }); // 08:00 then +30 min on weekdays; 09:00 at weekends
  assert.equal(ten.h, 'Gamma'); assert.equal(ten.d, 0); assert.equal(nine.d, 1);
  assert.deepEqual(ten.s.map(i => r.stops[i][0]), ['Alpha', 'Beta', 'Gamma']);
  assert.equal(ten.e.length, 2); assert.equal(r.stops.length, 4);
});
test('trips after midnight keep their 25:10 style start time', () => {
  const r = convert(base(), null); assert.deepEqual(r.trips[0].t, { 31: [90600] });
});
test('stops are numbered in order of first use, positions rounded to 5 places', () => {
  const b = base(); b.stops.set('A', { n: 'Alpha', la: 19.000004999, lo: 72.8400049 });
  const r = convert(b, null); assert.deepEqual(r.stops[2], ['Alpha', 19, 72.84]);   // route 9 (D,C) comes first, so A is third
});
test('different stop sequences on one route become separate patterns', () => {
  const b = base(); b.trips.push(trip('R1', 'wk', 't5', 'Delta', '1')); b.times.set('t5', times(10 * 3600, [['C', 0], ['B', 200], ['A', 500]]));
  const r = convert(b, null); const ten = r.trips.filter(p => p.r === '10');
  assert.equal(ten.length, 2); assert.deepEqual(ten.map(p => p.d), [0, 1]); assert.equal(ten[1].h, 'Delta');
});
test('trips with missing times or an unknown calendar are dropped and counted', () => {
  const b = base(); b.trips.push(trip('R1', 'gone', 't6')); b.times.set('t6', times(11 * 3600, [['A', 0], ['B', 60]]));
  b.trips.push(trip('R1', 'wk', 't7')); b.times.set('t7', [[1, null, null, 'A'], [2, 100, 100, 'B']]);
  const r = convert(b, null); assert.equal(r.stats.tripsDropped, 2); assert.equal(r.stats.tripsUsed, 4);
});
test('a route with no usable trips is skipped with a warning', () => {
  const b = base(); b.times.delete('t4'); const r = convert(b, null);
  assert.equal(r.trips.length, 1); assert.ok(r.warnings.some(w => w.includes('no usable trips')));
});
test('trips on one sequence with different running times: the most common wins, with a warning', () => {
  const b = base(); b.trips.push(trip('R1', 'wk', 't8')); b.times.set('t8', times(12 * 3600, [['A', 0], ['B', 999], ['C', 1999]]));
  const r = convert(b, null); assert.deepEqual(r.trips[1].o, [0, 300, 400]); assert.ok(r.warnings.some(w => w.includes('different running times')));
});
test('a stop that is not in stops.txt is an error, not silent bad data', () => {
  const b = base(); b.times.set('t1', times(8 * 3600, [['A', 0], ['ZZ', 100]])); assert.throws(() => convert(b, null), /unknown stop ZZ/);
});
test('output does not depend on the order of the input rows', () => {
  const a = convert(base(), null), b0 = base(); b0.trips.reverse(); b0.routes.reverse();
  assert.deepEqual(a.trips, convert(b0, null).trips);
});
test('feed dates and counts go into meta', () => {
  const m = convert(base(), null).meta; assert.equal(m.feedStart, '20261120'); assert.equal(m.feedEnd, '20270519'); assert.equal(m.patterns, 2); assert.equal(m.stops, 4); assert.equal(m.trips, 4);
});

/* Map lines: new timetables keep the geometry we already drew. */
const prevData = () => {
  const roads = [encodeLine([[19.0, 72.84], [19.005, 72.845], [19.01, 72.85]]), encodeLine([[19.01, 72.85], [19.02, 72.86]])];
  return { stops: [['Alpha', 19, 72.84], ['Beta', 19.01, 72.85], ['Gamma', 19.02, 72.86]], roads, trips: [{ r: '10', h: 'Gamma', d: 0, s: [0, 1, 2], e: [0, 1], o: [0, 1, 1], t: { 1: [0] } }] };
};
test('reuses the map line for a stop pair it already knows', () => {
  const r = convert(base(), prevData()); assert.equal(r.stats.exact, 2); assert.ok(r.roads.includes(prevData().roads[0]));
});
test('uses a known line backwards for the opposite direction', () => {
  const b = base(); b.times.set('t4', times(8 * 3600, [['C', 0], ['D', 120]])); b.trips = b.trips.filter(t => t.trip_id !== 't1' && t.trip_id !== 't2' && t.trip_id !== 't3'); b.trips.push(trip('R1', 'wk', 't9', 'Alpha', '1')); b.times.set('t9', times(9 * 3600, [['C', 0], ['B', 100], ['A', 200]]));
  const r = convert(b, prevData()); assert.equal(r.stats.reversed, 2, 'C>B and B>A are known as B>C and A>B'); assert.equal(r.stats.straight, 1, 'C>D is new');
});
test('finds a known line when a stop has moved a few metres', () => {
  const b = base(); b.stops.set('B', { n: 'Beta', la: 19.01021, lo: 72.85022 });   // about 30 m away
  const r = convert(b, prevData()); assert.equal(r.stats.nearby, 2);
});
test('draws a straight line when nothing is known, and says so', () => {
  const r = convert(base(), null); assert.equal(r.stats.straight, r.stats.edges); assert.equal(r.stats.exact, 0);
  assert.equal(r.roads.length, new Set(r.roads).size, 'identical lines are stored once');
});
