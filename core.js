/* BusRadar core: the pure maths behind the map (no DOM). Loaded by the page as window.BusCore and by the tests via require(). */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api; else root.BusCore = api;
})(typeof self !== 'undefined' ? self : globalThis, function () {
  const KX = 111320 * Math.cos(19.07 * Math.PI / 180), KY = 110574, IST = 198e5;   // metres per degree at Mumbai, and the India time offset in ms
  const pad = n => String(n).padStart(2, '0');
  const hm = s => { s = Math.round(s / 60); return `${pad(Math.floor(s / 60) % 24)}:${pad(s % 60)}`; };

  /* Encoded polyline (Google format) to metres, with distance along it. */
  const line = s => {
    const x = [], y = []; let i = 0, a = 0, o = 0;
    while (i < s.length) for (let k = 0; k < 2; k++) {
      let b, h = 0, v = 0; do { b = s.charCodeAt(i++) - 63; v |= (b & 31) << h; h += 5; } while (b > 31);
      v = v & 1 ? ~(v >> 1) : v >> 1; if (k) { o += v; x.push(o / 1e5 * KX); y.push(-a / 1e5 * KY); } else a += v;
    }
    const d = [0]; for (let j = 1; j < x.length; j++) d.push(d[j - 1] + Math.hypot(x[j] - x[j - 1], y[j] - y[j - 1]));
    return { x, y, d, L: d.at(-1) };
  };
  /* The inverse, used by the timetable updater. Takes [[lat, lon], ...]. */
  const encodeLine = pts => {
    let la = 0, lo = 0, out = '';
    const put = v => { v = v < 0 ? ~(v << 1) : v << 1; while (v >= 32) { out += String.fromCharCode((32 | (v & 31)) + 63); v >>= 5; } out += String.fromCharCode(v + 63); };
    for (const [a, b] of pts) { const A = Math.round(a * 1e5), B = Math.round(b * 1e5); put(A - la); put(B - lo); la = A; lo = B; }
    return out;
  };

  /* Clock. t is "India time as milliseconds" (UTC getters read IST). The service day runs 04:00 to 04:00, Monday = 0. */
  const service = t => { const d = Math.floor((t - 144e5) / 864e5); return { d, s: (t - d * 864e5) / 1000, w: (d + 3) % 7 }; };

  /* Timetable. A pattern is one route's stop sequence with its trips; starts(p, w) = sorted start seconds on weekday w. */
  const buildPattern = (p, i) => {
    let c = 0;
    const q = { i, r: p.r, h: p.h, dir: p.d, s: p.s, e: p.e, c: p.o.map(v => c += v), all: Object.entries(p.t).map(([m, v]) => { let a = 0; return [+m, v.map(x => a += x)]; }) };
    q.D = q.c.at(-1); q.n = q.all.reduce((s, a) => s + a[1].length, 0);
    return q;
  };
  const starts = (p, w) => ((p._st ??= [])[w] ??= Float64Array.from(p.all.filter(a => a[0] >> w & 1).flatMap(a => a[1])).sort());
  const after = (a, v) => { let l = 0, h = a.length; while (l < h) { const m = l + h >> 1; a[m] > v ? h = m : l = m + 1; } return l; };
  /* Calls f(start, day, secondsIntoTrip) for each trip of p running at time t: today's, and the days either side whose trips cross midnight. */
  const each = (p, t, f) => {
    const { d, s } = service(t);
    for (let k = 0; k < 3; k++) { const day = d + 1 - k, sec = s - (1 - k) * 86400; if (sec < 0) continue; const a = starts(p, (day % 7 + 10) % 7); for (let i = after(a, sec) - 1; i >= 0 && a[i] > sec - p.D; i--) f(a[i], day, sec - a[i]); }
  };
  /* Buses on the road in each of the 96 quarter hours of service day d (04:00 to 03:45), for the time bar: { a: AC, n: non-AC, '': all }.
     One pass: each trip of days d-1, d and d+1 adds 1 to the slots it covers. Gives the same counts as each() at every slot time (+1 ms). */
  const histogram = (pats, d, ac) => {
    const h = { a: new Int32Array(97), n: new Int32Array(97) }, at = x => Math.min(96, Math.max(0, Math.ceil((x - .001) / 900 - 16)));
    for (const p of pats) { const o = h[ac(p.r) ? 'a' : 'n']; for (let q = -1; q < 2; q++) for (const a of starts(p, ((d + q) % 7 + 10) % 7)) { const s0 = a + q * 86400; o[at(s0)]++; o[at(s0 + p.D)]--; } }
    const r = { a: [], n: [], '': [] }; let x = 0, y = 0; for (let j = 0; j < 96; j++) { r.a.push(x += h.a[j]); r.n.push(y += h.n[j]); r[''].push(x + y); } return r;
  };
  /* Where a bus is, el seconds into its trip. */
  const spot = (p, el, roads) => {
    let k = Math.min(Math.max(after(p.c, el) - 1, 0), p.e.length - 1);
    const r = roads[p.e[k]], w = p.c[k + 1] - p.c[k], f = w ? Math.min(1, Math.max(0, (el - p.c[k]) / w)) : 1, m = f * r.L;
    let j = 1; while (j < r.d.length - 1 && r.d[j] < m) j++;
    const g = r.d[j] - r.d[j - 1], q = g ? (m - r.d[j - 1]) / g : 0, dx = r.x[j] - r.x[j - 1], dy = r.y[j] - r.y[j - 1];
    return { k, x: r.x[j - 1] + dx * q, y: r.y[j - 1] + dy * q, a: Math.atan2(dy, dx) };
  };
  /* Stop rules shared by the views. kp[k]: stop k is not a second bay of stop k-1's group. fin: the first index of the final
     same-group run, so k >= fin means the trip ends here (comparing with the last stop's group would hide k = 0 of a loop).
     loop: the trip ends where it began. */
  const runs = (p, groupOf) => { const g = p.s.map(i => groupOf[i]), kp = g.map((x, k) => !k || x !== g[k - 1]); let fin = g.length - 1; while (fin > 0 && g[fin - 1] === g[g.length - 1]) fin--; return { kp, fin, loop: g[0] === g[g.length - 1] }; };
  /* The one time rule (spec 6.8) for a departure sec seconds away at service time t: { main, sub }. sec null: none left today.
     past (the map is not at now): the clock alone, never "due" or minutes. */
  const when = (sec, t, past) => sec == null ? { main: 'No more today', sub: '' } : past || sec >= 3600 ? { main: hm(t), sub: '' } : sec < 0 ? { main: hm(t), sub: 'passed' } : { main: sec < 45 ? 'due' : Math.round(sec / 60) + ' min', sub: hm(t) };
  return { KX, KY, IST, hm, line, encodeLine, service, buildPattern, starts, after, each, histogram, spot, runs, when };
});
