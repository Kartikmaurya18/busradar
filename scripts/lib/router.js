// Street-path lookup for one pair of stops, using any OSRM-compatible routing service.
// Used by the timetable updater when a stop pair has no map line yet, so the bus follows the street instead of cutting across buildings.
//
// Privacy: only two public stop coordinates are sent per request, with a generic User-Agent. Nothing about the app or its users.
const { encodeLine } = require('../../core.js');

/** Decode a precision-5 polyline into [[lat, lon], ...] */
function decode(str) {
  const out = []; let i = 0, la = 0, lo = 0;
  const next = () => { let s = 0, r = 0, b; do { b = str.charCodeAt(i++) - 63; r |= (b & 31) << s; s += 5; } while (b >= 32 && i <= str.length); return r & 1 ? ~(r >> 1) : r >> 1; };
  while (i < str.length) { la += next(); lo += next(); out.push([la / 1e5, lo / 1e5]); }
  return out;
}

/** Straight-line distance in metres */
function metres(a, b) {
  const R = 6371008.8, rad = Math.PI / 180, dLa = (b[0] - a[0]) * rad, dLo = (b[1] - a[1]) * rad;
  const h = Math.sin(dLa / 2) ** 2 + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(dLo / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

const pathLength = pts => pts.reduce((s, p, i) => i ? s + metres(pts[i - 1], p) : 0, 0);

/** A failure that is the network's fault (timeout, rate limit, server down), as opposed to "there is no route". Never cached. */
class RouterUnavailable extends Error { constructor(msg) { super(msg); this.name = 'RouterUnavailable'; } }

/**
 * @param {object} o
 * @param {string} [o.baseUrl]   OSRM server. The public demo server is for light use only: be gentle (see delayMs).
 * @param {number} [o.delayMs]   pause between requests (the demo server asks for at most about 1 per second)
 * @param {number} [o.retries]   extra attempts for rate limits and server errors
 * @param {number} [o.maxSnap]   a stop further than this many metres from any road is not trusted
 * @param {Function} [o.fetchImpl] / [o.sleep]  injectable for tests
 */
function createOsrmRouter({ baseUrl = 'https://router.project-osrm.org', delayMs = 1100, retries = 3, maxSnap = 150, fetchImpl = globalThis.fetch, sleep = ms => new Promise(r => setTimeout(r, ms)), userAgent = 'transit-geometry-tool/1.0', profile = 'driving' } = {}) {
  let first = true;

  async function get(url) {
    for (let attempt = 0; ; attempt++) {
      if (!first) await sleep(attempt ? delayMs * 2 ** attempt : delayMs); first = false;
      let res;
      try { res = await fetchImpl(url, { headers: { 'User-Agent': userAgent, Accept: 'application/json' }, signal: AbortSignal.timeout(15000) }); }
      catch (e) { if (attempt >= retries) throw new RouterUnavailable('network error: ' + (e.cause?.code || e.message)); continue; }
      if (res.status === 429 || res.status >= 500) { if (attempt >= retries) throw new RouterUnavailable('router answered HTTP ' + res.status); continue; }
      let body = null; try { body = await res.json(); } catch { /* not JSON */ }
      if (body && typeof body.code === 'string') return body;           // Ok, NoRoute, NoSegment, ... (OSRM sends 400 for the last two)
      throw new RouterUnavailable('router answered HTTP ' + res.status + ' without a result');
    }
  }

  /**
   * @param {[number, number]} A  [lat, lon] of the first stop
   * @param {[number, number]} B  [lat, lon] of the second stop
   * @returns {Promise<{poly: string|null, why?: string}>} poly is an encoded polyline running exactly from A to B, or null when no trustworthy street path exists
   */
  async function route(A, B) {
    const url = `${baseUrl.replace(/\/$/, '')}/route/v1/${profile}/${A[1]},${A[0]};${B[1]},${B[0]}?overview=full&geometries=polyline&radiuses=${maxSnap};${maxSnap}`;
    const j = await get(url);
    if (j.code !== 'Ok' || !j.routes?.length) return { poly: null, why: j.code === 'Ok' ? 'no route' : j.code };
    const r = j.routes[0];
    if ((j.waypoints || []).some(w => !(w.distance <= maxSnap))) return { poly: null, why: 'stop too far from a road' };
    const pts = decode(r.geometry || '');
    if (pts.length < 2) return { poly: null, why: 'empty geometry' };
    const straight = metres(A, B), len = pathLength(pts);
    if (len > Math.max(3 * straight, straight + 1000)) return { poly: null, why: `detour too long (${Math.round(len)} m for ${Math.round(straight)} m apart)` };
    // The road ends where OSRM snapped the stop to the street, a few metres off. Pin the ends to the real stops so lines join up.
    pts[0] = [A[0], A[1]]; pts[pts.length - 1] = [B[0], B[1]];
    return { poly: encodeLine(pts) };
  }

  return { route };
}

module.exports = { createOsrmRouter, RouterUnavailable, decode, metres };
