// Builds a tiny GTFS feed in memory for the converter tests.
const { encodeLine } = require('../core.js');
const stop = (n, la, lo) => ({ n, la, lo });
const stops = new Map([['A', stop('Alpha', 19.0, 72.84)], ['B', stop('Beta', 19.01, 72.85)], ['C', stop('Gamma', 19.02, 72.86)], ['D', stop('Delta', 19.03, 72.87)]]);
const cal = (id, days, s = '20261120', e = '20270519') => ({ service_id: id, monday: days[0], tuesday: days[1], wednesday: days[2], thursday: days[3], friday: days[4], saturday: days[5], sunday: days[6], start_date: s, end_date: e });
const trip = (route_id, service_id, trip_id, trip_headsign = 'Gamma', direction_id = '0') => ({ route_id, service_id, trip_id, trip_headsign, direction_id });
const hms = s => `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
const secs = require('../scripts/lib/convert.js').secs;
// stop times for a trip: [[stop_id, secondsFromStart], ...] starting at `start`
const times = (start, list) => list.map(([id, off], i) => [i + 1, start + off, start + off, id]);
const base = () => ({
  routes: [{ route_id: 'R1', agency_id: 'BEST', route_short_name: '10' }, { route_id: 'R2', agency_id: 'BEST', route_short_name: '9' }],
  trips: [trip('R1', 'wk', 't1'), trip('R1', 'wk', 't2'), trip('R1', 'we', 't3'), trip('R2', 'wk', 't4', 'Delta', '1')],
  calendar: [cal('wk', '1111100'), cal('we', '0000011')],
  stops,
  times: new Map([
    ['t1', times(8 * 3600, [['A', 0], ['B', 300], ['C', 700]])],
    ['t2', times(8 * 3600 + 1800, [['A', 0], ['B', 300], ['C', 700]])],
    ['t3', times(9 * 3600, [['A', 0], ['B', 300], ['C', 700]])],
    ['t4', times(25 * 3600 + 600, [['D', 0], ['C', 240]])],
  ]),
});
module.exports = { base, stops, cal, trip, times, hms, encodeLine };
