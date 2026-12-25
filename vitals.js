/* BusRadar speed measurements (Core Web Vitals plus two map-specific ones), sent anonymously once per page view.
   Measured: how fast the page and the buses appear (LCP, FCP, TTFB, "ready"), how stable it is (CLS), how quickly it reacts to taps (INP),
   and how smoothly the map animates in its first seconds (frames per second, share of slow frames).
   Not sent: location, search text, address fragment, any ID. Skipped completely if the browser says Do Not Track / Global Privacy Control.
   Development copies (no build marker) measure nothing. */
(function (root, factory) {
  const api = factory(); if (typeof module === 'object' && module.exports) module.exports = api; else { root.BusVitals = api; api.install?.(root); }
})(typeof self !== 'undefined' ? self : globalThis, function () {
  /** CLS: the worst "session window" of layout shifts (shifts less than 1 s apart, a window lasts at most 5 s). Shifts right after a tap do not count. */
  const makeCls = () => { let value = 0, win = 0, first = 0, last = 0; return { add(e) { if (e.hadRecentInput) return; if (win && e.startTime - last < 1000 && e.startTime - first < 5000) win += e.value; else { win = e.value; first = e.startTime; } last = e.startTime; value = Math.max(value, win); }, get value() { return value; } }; };
  /** INP: how long the slowest interactions took. With 50 or more interactions the 2% slowest are ignored (one in 50 may be a fluke). */
  const makeInp = () => { const by = new Map(); return { add(e) { if (!e.interactionId || (by.size > 2000 && !by.has(e.interactionId))) return; if (!(by.get(e.interactionId) >= e.duration)) by.set(e.interactionId, e.duration); }, get value() { const d = [...by.values()].sort((a, b) => b - a); return d.length ? Math.round(d[Math.min(d.length - 1, Math.floor(d.length / 50))]) : -1; } }; };
  /** Frame pacing: feed it the time between frames in ms. */
  const makeFrames = () => { const dts = []; return { add(dt) { if (dt > 0 && dt < 1000) dts.push(dt); }, get count() { return dts.length; },
    summary() { const sum = dts.reduce((a, b) => a + b, 0); if (dts.length < 8 || sum < 1000) return null;   // judged by time watched, not frame count, so a slow phone (few frames) still reports
      const s = [...dts].sort((a, b) => a - b); return { fps: Math.round(10000 * dts.length / sum) / 10, jank: Math.round(1000 * dts.filter(d => d > 50).length / dts.length) / 10, fp95: Math.round(10 * s[Math.min(s.length - 1, Math.floor(s.length * .95))]) / 10 }; } }; };

  const install = w => {
    const d = w.document, n = w.navigator; let build = null; try { build = JSON.parse(d.getElementById('build')?.textContent || 'null'); } catch { }
    if (!build || !w.PerformanceObserver) return;                                                       // development copy, or a very old browser
    if (n.doNotTrack === '1' || w.doNotTrack === '1' || n.globalPrivacyControl === true) return;       // the visitor said no
    if (Math.random() >= (typeof build.sample === 'number' ? build.sample : 1)) return;                // sampling for very large audiences
    const m = { lcp: -1, fcp: -1, ttfb: -1, cls: 0, inp: -1, ready: -1, data: -1 }, cls = makeCls(), inp = makeInp(), frames = makeFrames();
    const watch = (type, fn, opt) => { try { new w.PerformanceObserver(l => l.getEntries().forEach(fn)).observe({ type, buffered: true, ...opt }); } catch { } };
    const nav = w.performance.getEntriesByType('navigation')[0]; if (nav) m.ttfb = Math.round(nav.responseStart);
    watch('paint', e => { if (e.name === 'first-contentful-paint') m.fcp = Math.round(e.startTime); });
    let inputSeen = false; watch('largest-contentful-paint', e => { if (!inputSeen) m.lcp = Math.round(e.startTime); });
    ['keydown', 'pointerdown'].forEach(t => w.addEventListener(t, () => { inputSeen = true; }, { once: true, capture: true }));        // LCP is only counted until the first tap or key
    watch('layout-shift', e => cls.add(e));
    watch('event', e => inp.add(e), { durationThreshold: 40 });

    const mark = name => { const e = w.performance.getEntriesByName(name)[0]; return e ? Math.round(e.startTime) : -1; };
    // Smoothness: time the first 8 seconds of frames once the buses are on screen (skipped when the visitor asked for reduced motion: the app then draws slowly on purpose).
    const still = w.matchMedia?.('(prefers-reduced-motion: reduce)').matches; let t0 = 0, prev = 0, started = false;
    const tick = t => {
      if (d.hidden) { prev = 0; return w.requestAnimationFrame(tick); }
      if (!started) { if (mark('br:ready') < 0) return w.requestAnimationFrame(tick); started = true; t0 = t; }
      if (prev) frames.add(t - prev); prev = t; if (t - t0 < 8000) w.requestAnimationFrame(tick);
    };
    if (!still) w.requestAnimationFrame(tick);

    let sent = false;
    const flush = () => {
      if (sent) return; sent = true;
      const f = frames.summary(), c = n.connection?.effectiveType || '', dt = mark('br:data-end') - mark('br:data-start');
      m.ready = mark('br:ready'); m.data = mark('br:data-start') >= 0 && mark('br:data-end') >= 0 ? dt : -1;
      const p = { v: 1, release: build.v, sample: typeof build.sample === 'number' ? build.sample : 1, nav: nav?.type || '', cached: !!nav && nav.transferSize === 0 && nav.decodedBodySize > 0, conn: c,
        phone: !!w.matchMedia?.('(max-width: 819px)').matches, sw: !!n.serviceWorker?.controller, standalone: !!w.matchMedia?.('(display-mode: standalone)').matches,
        mem: n.deviceMemory ?? -1, cpu: n.hardwareConcurrency ?? -1, dpr: w.devicePixelRatio || 1, vw: w.innerWidth,
        lcp: m.lcp, fcp: m.fcp, ttfb: m.ttfb, cls: Math.round(cls.value * 1000) / 1000, inp: inp.value, ready: m.ready, data: m.data, fps: f ? f.fps : -1, jank: f ? f.jank : -1, fp95: f ? f.fp95 : -1 };
      const body = JSON.stringify(p);
      try { if (n.sendBeacon?.('/api/vitals', new Blob([body], { type: 'application/json' }))) return; } catch { }
      try { w.fetch('/api/vitals', { method: 'POST', body, keepalive: true, headers: { 'Content-Type': 'application/json' } }).catch(() => { }); } catch { }
    };
    d.addEventListener('visibilitychange', () => { if (d.visibilityState === 'hidden') flush(); });
    w.addEventListener('pagehide', flush);
  };
  return { makeCls, makeInp, makeFrames, install };
});
