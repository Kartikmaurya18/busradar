// Cloudflare Pages Function: POST /api/vitals
// One anonymous speed measurement per page view, sent by vitals.js when the visitor leaves or switches away.
// Writes one log line, and (if an Analytics Engine binding named VITALS is set up) one data point you can query with SQL.
// No cookies, no visitor ID, no IP address, no location.
import { readJson, reply } from './report.js';

const NAV = new Set(['navigate', 'reload', 'back_forward', 'prerender', '']);
const CONN = new Set(['slow-2g', '2g', '3g', '4g', '']);
const num = (v, max, dp = 0) => { v = +v; if (!Number.isFinite(v) || v < 0) return -1; v = Math.min(max, v); const k = 10 ** dp; return Math.round(v * k) / k; };   // -1 means "not measured"

// The column order in Analytics Engine. scripts/vitals-report.js reads the same lists, so change both together.
export const VITALS_BLOBS = ['release', 'nav', 'conn', 'device', 'sw', 'cache', 'mode'];
export const VITALS_DOUBLES = ['lcp', 'fcp', 'ttfb', 'cls', 'inp', 'ready', 'data', 'fps', 'jank', 'fp95', 'mem', 'cpu', 'dpr', 'vw', 'sample'];

/** Trusts nothing: every field is checked, clamped and typed. Returns { v } or { error }. */
export function sanitize(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || raw.v !== 1) return { error: 'not a vitals report' };
  const ms = x => num(x, 120000);
  const v = {
    release: /^[\w.-]{1,16}$/.test(raw.release) ? raw.release : 'unknown',
    nav: NAV.has(raw.nav) ? raw.nav : '', conn: CONN.has(raw.conn) ? raw.conn : '',
    device: raw.phone ? 'phone' : 'desktop', sw: raw.sw ? 'sw' : 'nosw', cache: raw.cached ? 'cache' : 'network', mode: raw.standalone ? 'app' : 'web',
    lcp: ms(raw.lcp), fcp: ms(raw.fcp), ttfb: ms(raw.ttfb), cls: num(raw.cls, 50, 3), inp: ms(raw.inp), ready: ms(raw.ready), data: ms(raw.data),
    fps: num(raw.fps, 240, 1), jank: num(raw.jank, 100, 1), fp95: num(raw.fp95, 1000, 1), mem: num(raw.mem, 512, 2), cpu: num(raw.cpu, 256), dpr: num(raw.dpr, 8, 1), vw: num(raw.vw, 20000),
    sample: Math.min(1, Math.max(0.001, +raw.sample || 1)),
  };
  if ([v.lcp, v.fcp, v.ttfb, v.cls, v.inp, v.ready, v.fps].every(x => x === -1)) return { error: 'nothing measured' };
  return { v };
}

export const dataPoint = v => ({ indexes: [v.release], blobs: VITALS_BLOBS.map(k => v[k]), doubles: VITALS_DOUBLES.map(k => v[k]) });

export async function onRequestPost({ request, env = {} }) {
  const { json, res } = await readJson(request, 2048); if (res) return res;
  const { v, error } = sanitize(json); if (error) return reply(422);
  console.log(JSON.stringify({ busradar_vitals: v }));
  try { env.VITALS?.writeDataPoint(dataPoint(v)); } catch { /* a storage problem must never become an error for the visitor */ }
  return reply(204);
}
export const onRequest = () => reply(405, { Allow: 'POST' });
