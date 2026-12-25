// GTFS tables -> BusRadar data files (stops, trips, roads). Pure functions, no file or network access, so they are easy to test.
const { KX, KY, line, encodeLine } = require('../../core.js');

const secs = s => { const m = /^\s*(\d+):(\d\d):(\d\d)\s*$/.exec(s || ''); return m ? +m[1] * 3600 + +m[2] * 60 + +m[3] : null; };   // GTFS allows 25:10:00 for after-midnight trips
const natural = (a, b) => a.localeCompare(b, 'en', { numeric: true });
const r5 = v => Number(Number(v).toFixed(5));   // same rounding as the original data (toFixed, not Math.round)
const ck = (la, lo) => r5(la).toFixed(5) + ',' + r5(lo).toFixed(5);

/** service_id -> weekday bitmask (bit 0 = Monday ... bit 6 = Sunday) */
function masks(calendar) {
  const m = new Map();
  for (const c of calendar) {
    const v = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].reduce((a, d, i) => a | (c[d] === '1' ? 1 << i : 0), 0);
    if (v) m.set(c.service_id, v);
  }
  return m;
}

/** One direction of travel between two stops (stop rows are [name, lat, lon]), e.g. "19.07600,72.87700>19.08000,72.88000" */
const pairKey = (A, B) => ck(A[1], A[2]) + '>' + ck(B[1], B[2]);

/** Index of road geometry we already have, keyed by the two stops it joins, so a new timetable keeps its map lines. */
function geometryIndex(prev) {
  const exact = new Map(), starts = new Map(), CELL = 100;
  const roadsDecoded = prev.roads.map(line);
  const cell = (x, y) => Math.floor(x / CELL) + ',' + Math.floor(y / CELL);
  prev.trips.forEach(p => p.e.forEach((ri, k) => {
    const a = prev.stops[p.s[k]], b = prev.stops[p.s[k + 1]]; exact.set(pairKey(a, b), ri);
  }));
  roadsDecoded.forEach((r, i) => { const key = cell(r.x[0], r.y[0]); (starts.get(key) || starts.set(key, []).get(key)).push(i); });
  const near = (A, B, tol = 60) => {          // a road that starts near stop A and ends near stop B
    const ax = A[2] * KX, ay = -A[1] * KY, bx = B[2] * KX, by = -B[1] * KY; let best = null, bd = Infinity;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const ri of starts.get(Math.floor(ax / CELL) + i + ',' + (Math.floor(ay / CELL) + j)) || []) {
      const r = roadsDecoded[ri], d1 = Math.hypot(r.x[0] - ax, r.y[0] - ay), d2 = Math.hypot(r.x.at(-1) - bx, r.y.at(-1) - by);
      if (d1 < tol && d2 < tol && d1 + d2 < bd) { bd = d1 + d2; best = ri; }
    }
    return best;
  };
  const provisional = i => roadsDecoded[i].x.length === 2 && roadsDecoded[i].L >= 100;   // a long road with no bend in it is almost always a placeholder
  return { exact, near, provisional, polyline: i => prev.roads[i], reversed: i => encodeLine(roadsDecoded[i].x.map((x, k) => [-roadsDecoded[i].y[k] / KY, x / KX]).reverse()) };
}

/**
 * input: { routes, trips, calendar, stops: Map(stop_id -> {n, la, lo}), times: Map(trip_id -> [[seq, arrivalSecs, departureSecs, stop_id], ...]) }
 * prev:  { stops, roads, trips } (the current data files) or null
 * opts:  { lines: Map(pairKey -> polyline)   street paths from a routing service, used before anything else
 *          checked: Set(pairKey)              pairs a router already looked at and found nothing better than a straight line
 *          reroute: boolean                   treat existing straight 2-point roads (>= 100 m) as provisional and ask for a real path }
 * pairKey is pairKey(stopA, stopB), i.e. one direction of travel.
 */
function convert(input, prev, opts = {}) {
  const lines = opts.lines || new Map(), checked = opts.checked || new Set();
  const warn = []; const mask = masks(input.calendar);
  const geo = prev ? geometryIndex(prev) : null;
  const stats = { patterns: 0, tripsUsed: 0, tripsDropped: 0, edges: 0, exact: 0, reversed: 0, nearby: 0, straight: 0, routed: 0, provisional: 0 };
  const missing = new Map();   // pairKey -> { a, b, weight }: pairs that still want a street path, weight = trips that use them
  const want = (key, A, B, w) => { const m = missing.get(key); if (m) m.weight += w; else missing.set(key, { a: [A[1], A[2]], b: [B[1], B[2]], weight: w }); };
  const byRoute = new Map(); input.trips.forEach(t => (byRoute.get(t.route_id) || byRoute.set(t.route_id, []).get(t.route_id)).push(t));

  const stopsOut = [], stopIdx = new Map();
  const stopOf = id => {
    let i = stopIdx.get(id); if (i !== undefined) return i;
    const s = input.stops.get(id); if (!s) throw new Error('stop_times refers to unknown stop ' + id);
    stopsOut.push([s.n, r5(s.la), r5(s.lo)]); stopIdx.set(id, stopsOut.length - 1); return stopsOut.length - 1;
  };
  const roadsOut = [], roadIdx = new Map();
  const roadFor = (a, b, w = 1) => {
    stats.edges++; const A = stopsOut[a], B = stopsOut[b], key = pairKey(A, B); let poly = lines.get(key) || null, ri;
    if (poly) stats.routed++;
    else {
      if (geo) {
        if ((ri = geo.exact.get(key)) !== undefined) { poly = geo.polyline(ri); stats.exact++; }
        else if ((ri = geo.exact.get(pairKey(B, A))) !== undefined) { poly = geo.reversed(ri); stats.reversed++; }
        else if ((ri = geo.near(A, B)) != null) { poly = geo.polyline(ri); stats.nearby++; }
        // An old straight line is only a placeholder, unless a router already looked at this pair and found nothing better.
        if (poly && opts.reroute && ri !== undefined && geo.provisional(ri) && !checked.has(key)) { stats.provisional++; want(key, A, B, w); }
      }
      if (!poly) { poly = encodeLine([[A[1], A[2]], [B[1], B[2]]]); stats.straight++; if (!checked.has(key)) want(key, A, B, w); }
    }
    let i = roadIdx.get(poly); if (i === undefined) { roadsOut.push(poly); i = roadsOut.length - 1; roadIdx.set(poly, i); } return i;
  };

  const routes = [...input.routes].sort((a, b) => natural(a.route_short_name, b.route_short_name) || natural(a.route_id, b.route_id));
  const patterns = [];
  for (const route of routes) {
    const ts = byRoute.get(route.route_id) || []; const good = [];
    for (const t of ts) {
      const st = (input.times.get(t.trip_id) || []).slice().sort((a, b) => a[0] - b[0]);
      const m = mask.get(t.service_id);
      if (st.length < 2 || !m || st.some(x => x[1] == null || x[2] == null)) { stats.tripsDropped++; continue; }
      good.push({ t, st, m, seq: st.map(x => x[3]).join('>') });
    }
    if (!good.length) { warn.push(`route ${route.route_short_name} (${route.route_id}) has no usable trips`); continue; }
    // A route can run several stop sequences (each direction, short workings). Each distinct sequence is one pattern.
    const groups = new Map(); good.forEach(g => (groups.get(g.seq) || groups.set(g.seq, []).get(g.seq)).push(g));
    const mostCommon = list => { const c = new Map(); list.forEach(v => c.set(v, (c.get(v) || 0) + 1)); return [...c.entries()].sort((a, b) => b[1] - a[1])[0][0]; };
    const made = [...groups.values()].map(use => {
      const offs = g => g.st.map(x => x[1] - g.st[0][2]).join(','), sig = new Map(); use.forEach(g => { const k = offs(g); sig.set(k, (sig.get(k) || 0) + 1); });
      const best = [...sig.entries()].sort((a, b) => b[1] - a[1])[0][0].split(',').map(Number);
      if (sig.size > 1) warn.push(`route ${route.route_short_name} (${route.route_id}): trips on one stop sequence have ${sig.size} different running times, using the most common`);
      const d = +mostCommon(use.map(g => g.t.direction_id)) || 0;
      return { use, best, d, h: mostCommon(use.map(g => g.t.trip_headsign)) };
    }).sort((a, b) => a.d - b.d || b.use.length - a.use.length);
    for (const { use, best, d, h } of made) {
      const s = use[0].st.map(x => stopOf(x[3])), e = []; for (let k = 0; k + 1 < s.length; k++) e.push(roadFor(s[k], s[k + 1], use.length));
      const o = best.map((v, k) => k ? v - best[k - 1] : 0), t = {};
      const by = new Map(); use.forEach(g => { const v = g.st[0][2]; (by.get(g.m) || by.set(g.m, []).get(g.m)).push(v); });
      for (const m of [...by.keys()].sort((a, b) => a - b)) { const v = by.get(m).sort((a, b) => a - b); t[m] = v.map((x, i) => i ? x - v[i - 1] : x); }
      patterns.push({ r: route.route_short_name, h, d, s, e, o, t });
      stats.patterns++; stats.tripsUsed += use.length;
    }
  }

  const dates = input.calendar.flatMap(c => [c.start_date, c.end_date]).filter(Boolean).sort();
  const meta = { feedStart: dates[0] || null, feedEnd: dates.at(-1) || null, patterns: stats.patterns, routes: new Set(patterns.map(p => p.r)).size, stops: stopsOut.length, trips: stats.tripsUsed };
  return { stops: stopsOut, roads: roadsOut, trips: patterns, meta, stats, warnings: warn, missing };
}

module.exports = { convert, masks, secs, ck, natural, pairKey };
