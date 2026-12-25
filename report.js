/* BusRadar error reporter. Loaded first, so it also sees errors while the other scripts load.
   Sends a short report to /api/report when something breaks: the error, app version, browser and screen size.
   It never sends your location, what you searched for, or the part of the address after "#".
   In a development copy (no build marker) it only prints to the console. */
(function (root, factory) {
  const api = factory(); if (typeof module === 'object' && module.exports) module.exports = api; else { root.BusReport = api; api.install?.(root); }
})(typeof self !== 'undefined' ? self : globalThis, function () {
  const clip = (s, n) => String(s ?? '').slice(0, n);
  const clean = s => clip(s, 6000).replace(/(https?:\/\/[^\s)'"]+?)[?#][^\s)'"]*/g, '$1');   // drop ?query and #hash from any address in the text
  const EXT = /(?:chrome|moz|safari|safari-web)-extension:\/\/|webkit-masked-url|\/extensions?\//i;

  /** Things that are not our bugs: browser quirks, extensions, other people's scripts. e = { kind, name, message, stack, file } */
  const ignore = (e, origin) => {
    const m = e.message || '', s = e.stack || '', f = e.file || '';
    if (/ResizeObserver loop/.test(m)) return true;
    if (e.name === 'AbortError') return true;
    if (EXT.test(s) || EXT.test(f) || (e.kind === 'csp' && EXT.test(m))) return true;
    if (e.kind === 'error' && !s && !f && /^Script error\.?$/.test(m)) return true;                 // cross-origin script, no details
    if (e.kind === 'error' && f) { try { if (origin && new URL(f).origin !== origin) return true; } catch { } }   // injected by an app wrapper or extension
    return false;
  };
  const topFrame = s => { const m = /(?:\()?([^\s()]+:\d+:\d+)\)?\s*$/m.exec(String(s || '').split('\n').slice(1).join('\n')); return m ? m[1].replace(/^https?:\/\/[^/]+/, '') : ''; };
  const fingerprint = e => [e.kind, e.name, clip(e.message, 120), topFrame(e.stack)].join('|');

  /** Counts so that one bug in a 60-frames-a-second loop cannot flood the server. */
  const budget = (limits = { distinct: 8, total: 25, session: 60 }) => {
    const seen = new Set(); let total = 0;
    return fp => {
      if (seen.has(fp)) return false; if (seen.size >= limits.distinct || total >= limits.total) return false;
      let used = 0; try { used = +sessionStorage.getItem('br') || 0; if (used >= limits.session) return false; sessionStorage.setItem('br', used + 1); } catch { }
      seen.add(fp); total++; return true;
    };
  };

  const install = w => {
    if (!w.document) return;
    let build = null; try { build = JSON.parse(w.document.getElementById('build')?.textContent || 'null'); } catch { }
    const live = !!build, ok = budget(), origin = w.location.origin;
    const send = p => {
      const body = JSON.stringify(p);
      try { if (w.navigator.sendBeacon?.('/api/report', new Blob([body], { type: 'application/json' }))) return; } catch { }
      try { w.fetch('/api/report', { method: 'POST', body, keepalive: true, headers: { 'Content-Type': 'application/json' } }).catch(() => { }); } catch { }
    };
    const capture = (e, extra) => {
      try {
        e.message = clean(clip(e.message, 300)); e.stack = clean(e.stack || ''); e.file = clean(clip(e.file, 200));
        if (ignore(e, origin) || !ok(fingerprint(e))) return;
        const n = w.navigator, p = { v: 1, kind: e.kind, name: clip(e.name || 'Error', 60), message: e.message, stack: clip(e.stack, 3000), file: e.file, line: e.line | 0, col: e.col | 0,
          release: build?.v || 'dev', path: w.location.pathname, vw: w.innerWidth | 0, vh: w.innerHeight | 0, dpr: Math.round((w.devicePixelRatio || 1) * 10) / 10,
          online: n.onLine !== false, sw: !!n.serviceWorker?.controller, standalone: !!w.matchMedia?.('(display-mode: standalone)').matches, ua: clip(n.userAgent, 200), extra: extra || undefined };
        if (live) send(p); else console.warn('[busradar report, not sent in development]', p.kind, p.name, p.message);
      } catch { /* reporting must never break the app */ }
    };
    w.addEventListener('error', ev => {
      const t = ev.target;
      if (t && t !== w) { if (w.navigator.onLine !== false && /^(SCRIPT|LINK|IMG)$/.test(t.tagName)) capture({ kind: 'resource', name: 'LoadError', message: `Failed to load ${t.tagName.toLowerCase()} ${clean(t.src || t.href || '')}` }); return; }
      capture({ kind: 'error', name: ev.error?.name, message: ev.error?.message ?? ev.message, stack: ev.error?.stack, file: ev.filename, line: ev.lineno, col: ev.colno });
    }, true);
    w.addEventListener('unhandledrejection', ev => { const r = ev.reason; capture({ kind: 'promise', name: r?.name, message: r?.message ?? String(r), stack: r?.stack }); });
    w.document.addEventListener('securitypolicyviolation', ev => capture({ kind: 'csp', name: 'CSPViolation', message: `${ev.violatedDirective} blocked ${clean(ev.blockedURI || 'inline')}`, file: ev.sourceFile, line: ev.lineNumber }));
    w.BusReport = { /** For errors the app catches itself: BusReport.capture(err, { phase: 'load' }) */ capture: (err, extra) => capture({ kind: 'handled', name: err?.name, message: err?.message ?? String(err), stack: err?.stack }, extra) };
  };
  return { clip, clean, ignore, fingerprint, topFrame, budget, install };
});
