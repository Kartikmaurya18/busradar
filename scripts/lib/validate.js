// Checks that a set of data files is safe to ship. Used by the tests, the CI pipeline and the timetable updater.
// Returns { errors: [...], warnings: [...], info: {...} }. Errors must block a release.
const { line, KX, KY } = require('../../core.js');
const BBOX = { la: [18.5, 19.7], lo: [72.6, 73.3] };   // greater Mumbai, Thane, Navi Mumbai, Mira-Bhayandar with margin

function validate({ stops, roads, trips, land, meta }, prev) {
  const errors = [], warnings = [], info = {};
  const err = m => errors.length < 40 && errors.push(m), warn = m => warnings.length < 40 && warnings.push(m);
  if (!Array.isArray(stops) || !Array.isArray(roads) || !Array.isArray(trips)) return { errors: ['stops, roads and trips must all be arrays'], warnings, info };

  stops.forEach((s, i) => {
    if (!Array.isArray(s) || typeof s[0] !== 'string' || !s[0].trim()) return err(`stop ${i}: missing name`);
    if (!(s[1] >= BBOX.la[0] && s[1] <= BBOX.la[1] && s[2] >= BBOX.lo[0] && s[2] <= BBOX.lo[1])) err(`stop ${i} "${s[0]}": position ${s[1]},${s[2]} is outside the Mumbai region`);
  });

  const dec = roads.map((r, i) => { try { if (typeof r !== 'string') throw 0; const d = line(r); if (d.x.length < 2) throw 0; return d; } catch { err(`road ${i}: not a valid polyline`); return null; } });
  let zero = 0; dec.forEach((d, i) => { if (!d) return; if (d.L > 60000) warn(`road ${i}: unusually long (${Math.round(d.L / 1000)} km)`); if (d.L === 0) zero++; });
  if (zero) warn(`${zero} roads have zero length (two stops at the same spot), which is harmless`);

  const usedStops = new Uint8Array(stops.length), usedRoads = new Uint8Array(roads.length); let nTrips = 0, far = 0, edges = 0, maxD = 0;
  const seen = new Set();
  trips.forEach((p, i) => {
    const w = `pattern ${i} (route ${p?.r})`;
    if (!p || typeof p.r !== 'string' || !p.r) return err(`pattern ${i}: missing route number`);
    if (typeof p.h !== 'string') err(`${w}: missing headsign`);
    if (p.d !== 0 && p.d !== 1) err(`${w}: direction must be 0 or 1`);
    if (!Array.isArray(p.s) || p.s.length < 2) return err(`${w}: needs at least 2 stops`);
    if (!p.s.every(v => Number.isInteger(v) && v >= 0 && v < stops.length)) return err(`${w}: stop index out of range`);
    if (!Array.isArray(p.e) || p.e.length !== p.s.length - 1 || !p.e.every(v => Number.isInteger(v) && v >= 0 && v < roads.length)) return err(`${w}: needs one valid road between each pair of stops`);
    if (!Array.isArray(p.o) || p.o.length !== p.s.length || p.o[0] !== 0 || !p.o.every(v => Number.isInteger(v) && v >= 0)) return err(`${w}: running times must start at 0 and never go backwards`);
    const D = p.o.reduce((a, b) => a + b, 0); maxD = Math.max(maxD, D);
    if (D > 6 * 3600) err(`${w}: trip lasts ${Math.round(D / 3600)} hours`); if (D === 0) warn(`${w}: trip takes 0 seconds`);
    if (!p.t || typeof p.t !== 'object' || !Object.keys(p.t).length) return err(`${w}: no trips`);
    for (const [m, v] of Object.entries(p.t)) {
      if (!(+m >= 1 && +m <= 127 && Number.isInteger(+m))) err(`${w}: bad weekday mask ${m}`);
      if (!Array.isArray(v) || !v.length || !v.every(x => Number.isInteger(x) && x >= 0)) { err(`${w}: start times for mask ${m} must be increasing whole seconds`); continue; }
      const first = v[0]; if (first > 36 * 3600) err(`${w}: first start ${first}s is beyond 36 hours`);
      nTrips += v.length;
    }
    p.s.forEach(v => usedStops[v] = 1); p.e.forEach(v => usedRoads[v] = 1);
    p.e.forEach((ri, k) => {          // does each road really join its two stops?
      const d = dec[ri], a = stops[p.s[k]], b = stops[p.s[k + 1]]; if (!d) return; edges++;
      const da = Math.hypot(d.x[0] - a[2] * KX, d.y[0] + a[1] * KY), db = Math.hypot(d.x.at(-1) - b[2] * KX, d.y.at(-1) + b[1] * KY);
      if (da > 300 || db > 300) far++;
    });
    const key = `${p.r}|${p.h}|${p.d}|${p.s.join()}`; if (seen.has(key)) warn(`${w}: duplicate of an earlier pattern`); seen.add(key);
  });
  if (edges && far / edges > 0.05) err(`${far} of ${edges} road segments (${(100 * far / edges).toFixed(1)}%) do not start and end near their stops`); else if (far) warn(`${far} of ${edges} road segments do not start and end near their stops`);
  const unusedS = usedStops.reduce((a, v) => a + (v ? 0 : 1), 0), unusedR = usedRoads.reduce((a, v) => a + (v ? 0 : 1), 0);
  if (unusedS) warn(`${unusedS} stops are not used by any route`); if (unusedR) warn(`${unusedR} roads are not used by any route`);
  if (land !== undefined && (!Array.isArray(land) || !land.some(l => l[0] === 'sea') || !land.some(l => l[0] === 'city'))) err('land.json must contain sea and city outlines');
  if (!trips.length) err('no patterns at all');

  if (meta) {
    if (!/^\d{8}$/.test(meta.feedEnd || '')) err('meta.feedEnd missing or not YYYYMMDD');
    else { const end = new Date(meta.feedEnd.replace(/(\d{4})(\d\d)(\d\d)/, '$1-$2-$3')); if (end < new Date()) warn(`timetable expired on ${meta.feedEnd}`); }
  }
  if (prev) {   // compared with what is live now: a big drop means the new feed is probably broken
    const drop = (what, a, b, f) => { if (a && b < a * f) err(`${what} fell from ${a} to ${b}`); };
    drop('route patterns', prev.trips.length, trips.length, .8); drop('stops', prev.stops.length, stops.length, .8);
  }
  Object.assign(info, { stops: stops.length, roads: roads.length, patterns: trips.length, routes: new Set(trips.map(p => p?.r)).size, tripsPerWeekMask: nTrips, longestTripMin: Math.round(maxD / 60), segments: edges, segmentsFarFromStops: far });
  return { errors, warnings, info };
}
module.exports = { validate };
