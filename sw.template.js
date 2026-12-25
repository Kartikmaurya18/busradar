/* BusRadar service worker. The build fills in VERSION and PRECACHE.
   - Everything the app needs is saved on first visit, so the map opens with no signal.
   - Pages: try the network for 4 seconds, then fall back to the saved copy.
   - Hashed files in /assets/: saved copy first, they never change under the same name. */
const VERSION = '__VERSION__', PRECACHE = __PRECACHE__, CACHE = 'busradar-' + VERSION;

self.addEventListener('install', e => e.waitUntil(
  caches.open(CACHE).then(c => c.addAll(PRECACHE)).then(() => self.skipWaiting())
));

self.addEventListener('activate', e => e.waitUntil(
  caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith('busradar-') && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim())
));

const timeout = (p, ms) => new Promise((ok, no) => { const t = setTimeout(() => no(new Error('timeout')), ms); p.then(v => { clearTimeout(t); ok(v); }, e => { clearTimeout(t); no(e); }); });

self.addEventListener('fetch', e => {
  const r = e.request; if (r.method !== 'GET') return;
  const u = new URL(r.url); if (u.origin !== location.origin) return;
  if (r.mode === 'navigate') {
    e.respondWith(timeout(fetch(r), 4000).then(res => {
      if (res.ok && u.pathname === '/') { const copy = res.clone(); caches.open(CACHE).then(c => c.put('/', copy)); }
      return res;
    }).catch(() => caches.match('/', { ignoreSearch: true })));
    return;
  }
  if (u.pathname.startsWith('/assets/') || PRECACHE.includes(u.pathname)) {
    e.respondWith(caches.match(r).then(hit => hit || fetch(r).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(r, copy)); }
      return res;
    })));
  }
});
