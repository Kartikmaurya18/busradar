// Cloudflare Pages Function: POST /api/report
// Receives the small error reports sent by report.js, checks and trims them, writes one log line per report
// (Cloudflare dashboard > Workers & Pages > busradar > Functions > Real-time logs), and, if a SENTRY_DSN secret is set,
// forwards each one to Sentry. Nothing is stored here and no IP address is kept.

const KINDS = new Set(['error', 'promise', 'resource', 'csp', 'handled']);
const MAX_BODY = 8192;
const clip = (s, n) => String(s ?? '').slice(0, n);
const clean = s => clip(s, 6000).replace(/(https?:\/\/[^\s)'"]+?)[?#][^\s)'"]*/g, '$1');
const int = (v, max) => Number.isFinite(+v) ? Math.max(0, Math.min(max, Math.trunc(+v))) : 0;

/** Trusts nothing in the body: every field is checked, trimmed and given a type. Returns { event } or { error }. */
export function sanitize(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { error: 'not an object' };
  if (raw.v !== 1) return { error: 'unknown version' };
  if (!KINDS.has(raw.kind)) return { error: 'unknown kind' };
  const message = clean(clip(raw.message, 300)), name = clip(raw.name || 'Error', 60);
  if (!message && !raw.name) return { error: 'empty report' };
  const extra = {};
  if (raw.extra && typeof raw.extra === 'object' && !Array.isArray(raw.extra)) for (const [k, v] of Object.entries(raw.extra).slice(0, 6)) if (['string', 'number', 'boolean'].includes(typeof v)) extra[clip(k, 30)] = typeof v === 'string' ? clip(v, 100) : v;
  return { event: {
    kind: raw.kind, name, message, stack: clean(clip(raw.stack, 3000)), file: clean(clip(raw.file, 200)), line: int(raw.line, 1e7), col: int(raw.col, 1e5),
    release: /^[\w.-]{1,16}$/.test(raw.release) ? raw.release : 'unknown', path: String(raw.path || '/').startsWith('/') ? clip(String(raw.path).split(/[?#]/)[0], 100) : '/',
    vw: int(raw.vw, 20000), vh: int(raw.vh, 20000), dpr: Math.min(8, Math.max(0, +raw.dpr || 1)), online: raw.online !== false, sw: !!raw.sw, standalone: !!raw.standalone,
    ua: clip(raw.ua, 200), extra,
  } };
}

/** Browser stack text -> Sentry frames (oldest first). Understands Chrome/Edge ("at f (url:1:2)") and Firefox/Safari ("f@url:1:2"). */
export function parseStack(stack) {
  const frames = [];
  for (const line of String(stack || '').split('\n').slice(1)) {
    const m = /^\s*at (?:(.*?) \()?(.*?):(\d+):(\d+)\)?\s*$/.exec(line) || /^\s*(.*?)@(.*?):(\d+):(\d+)\s*$/.exec(line);
    if (m) frames.push({ function: m[1] || '?', filename: m[2], lineno: +m[3], colno: +m[4], in_app: true });
  }
  return frames.reverse();
}

export function parseDsn(dsn) {
  const m = /^https:\/\/([a-f0-9]+)@([^/\s]+)\/(\d+)$/.exec(String(dsn || '').trim());
  return m ? { key: m[1], host: m[2], project: m[3] } : null;
}

/** Builds the HTTP request that sends one event to Sentry (envelope format). */
export function sentryRequest(event, dsn, origin, id, now) {
  const d = parseDsn(dsn); if (!d) return null;
  const frames = parseStack(event.stack);
  const body = {
    event_id: id, timestamp: now / 1000, platform: 'javascript', level: event.kind === 'csp' || event.kind === 'resource' ? 'warning' : 'error', logger: event.kind,
    release: 'busradar@' + event.release, environment: 'production',
    exception: { values: [{ type: event.name, value: event.message, ...(frames.length ? { stacktrace: { frames } } : {}), mechanism: { type: event.kind === 'promise' ? 'onunhandledrejection' : event.kind === 'error' ? 'onerror' : event.kind, handled: event.kind === 'handled' } }] },
    tags: { kind: event.kind, online: event.online, service_worker: event.sw, installed_app: event.standalone, viewport: `${event.vw}x${event.vh}` },
    request: { url: origin + event.path, headers: { 'User-Agent': event.ua } }, extra: { ...event.extra, file: event.file, line: event.line, col: event.col, dpr: event.dpr },
  };
  const envelope = [JSON.stringify({ event_id: id, sent_at: new Date(now).toISOString() }), JSON.stringify({ type: 'event' }), JSON.stringify(body)].join('\n');
  return { url: `https://${d.host}/api/${d.project}/envelope/`, init: { method: 'POST', body: envelope, headers: { 'Content-Type': 'application/x-sentry-envelope', 'X-Sentry-Auth': `Sentry sentry_version=7, sentry_key=${d.key}, sentry_client=busradar/1` } } };
}

export const reply = (status, extra = {}) => new Response(null, { status, headers: { 'Cache-Control': 'no-store', ...extra } });

/** Shared by every endpoint here: only our own pages may post, and bodies are small JSON. Returns { json } or { res } (the answer to send back). */
export async function readJson(request, max = MAX_BODY) {
  const site = request.headers.get('Sec-Fetch-Site'), origin = request.headers.get('Origin'), url = new URL(request.url);
  if (site && site !== 'same-origin' && site !== 'none') return { res: reply(403) };
  try { if (origin && new URL(origin).host !== url.host) return { res: reply(403) }; } catch { return { res: reply(403) }; }
  if (+request.headers.get('Content-Length') > max) return { res: reply(413) };
  let text; try { text = await request.text(); } catch { return { res: reply(400) }; }
  if (text.length > max) return { res: reply(413) };
  try { return { json: JSON.parse(text), url }; } catch { return { res: reply(400) }; }
}

export async function onRequestPost({ request, env = {}, waitUntil = () => { } }) {
  const { json, url, res } = await readJson(request); if (res) return res;
  const { event, error } = sanitize(json); if (error) return reply(422);

  console.log(JSON.stringify({ busradar_error: event }));                 // one line per report in Cloudflare's real-time logs
  const fwd = env.SENTRY_DSN && sentryRequest(event, env.SENTRY_DSN, url.origin, crypto.randomUUID().replace(/-/g, ''), Date.now());
  if (fwd) waitUntil(fetch(fwd.url, fwd.init).catch(() => { }));
  return reply(204);
}
export const onRequest = () => reply(405, { Allow: 'POST' });   // anything that is not POST
