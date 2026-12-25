const test = require('node:test'), assert = require('node:assert/strict');
const load = () => import('../functions/api/report.js');
const good = (o = {}) => ({ v: 1, kind: 'error', name: 'TypeError', message: 'x is undefined', stack: 'TypeError: x is undefined\n    at f (https://h.example/assets/app.js:10:5)', release: 'abc12345', path: '/', vw: 390, vh: 780, dpr: 2, online: true, sw: true, standalone: false, ua: 'UA', ...o });
const post = (body, headers = {}) => new Request('https://busradar.example/api/report', { method: 'POST', headers: { 'Sec-Fetch-Site': 'same-origin', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
const quiet = async fn => { const log = console.log; console.log = () => { }; try { return await fn(); } finally { console.log = log; } };

test('sanitize accepts a normal report and types every field', async () => {
  const { sanitize } = await load(); const { event, error } = sanitize(good());
  assert.equal(error, undefined); assert.equal(event.kind, 'error'); assert.equal(event.vw, 390); assert.equal(event.release, 'abc12345'); assert.equal(event.online, true);
});
test('sanitize rejects what is not a report', async () => {
  const { sanitize } = await load();
  for (const bad of [null, 5, [], {}, good({ v: 2 }), good({ kind: 'hack' }), good({ message: '', name: '' })]) assert.ok(sanitize(bad).error, JSON.stringify(bad)?.slice(0, 40));
});
test('sanitize trims long text, strips query strings, and drops unknown fields', async () => {
  const { sanitize } = await load();
  const { event } = sanitize(good({ message: 'm'.repeat(5000) + ' https://a.b/c?secret=1', stack: 's'.repeat(99999), ua: 'u'.repeat(999), path: '/x?token=1#h', password: 'hunter2', release: '../../etc', vw: 1e12, extra: { a: 'x'.repeat(500), b: { nested: 1 }, c: 3, d: true, e1: 1, e2: 1, e3: 1, e4: 1, e5: 1 } }));
  assert.equal(event.message.length, 300); assert.equal(event.stack.length, 3000); assert.equal(event.ua.length, 200); assert.equal(event.path, '/x'); assert.equal(event.release, 'unknown'); assert.equal(event.vw, 20000);
  assert.equal('password' in event, false); assert.ok(Object.keys(event.extra).length <= 6 && !('e5' in event.extra), 'at most 6 extra fields are looked at'); assert.equal(event.extra.a.length, 100); assert.equal('b' in event.extra, false);
  assert.ok(!JSON.stringify(event).includes('secret=1'));
});

test('parseStack reads Chrome and Firefox stacks, oldest call first', async () => {
  const { parseStack } = await load();
  const chrome = parseStack('TypeError: x\n    at inner (https://h.example/assets/app.js:10:5)\n    at https://h.example/assets/app.js:20:7');
  assert.deepEqual(chrome.map(f => [f.function, f.lineno, f.colno]), [['?', 20, 7], ['inner', 10, 5]]);
  const ff = parseStack('inner@https://h.example/assets/app.js:10:5\nouter@https://h.example/assets/app.js:20:7');   // no header line in Firefox, first line is dropped by design
  assert.equal(ff.length, 1); assert.equal(parseStack('').length, 0);
});
test('parseDsn accepts a Sentry address and rejects junk', async () => {
  const { parseDsn } = await load();
  assert.deepEqual(parseDsn('https://abc123@o99.ingest.sentry.io/4501'), { key: 'abc123', host: 'o99.ingest.sentry.io', project: '4501' });
  for (const bad of ['', undefined, 'http://abc@h/1', 'https://h/1', 'not a url', 'https://abc@evil.com/../x']) assert.equal(parseDsn(bad), null, String(bad));
});
test('sentryRequest builds a valid envelope', async () => {
  const { sentryRequest, sanitize } = await load(); const { event } = sanitize(good());
  const r = sentryRequest(event, 'https://abc123@o99.ingest.sentry.io/4501', 'https://busradar.example', 'f'.repeat(32), 1767225600000);
  assert.equal(r.url, 'https://o99.ingest.sentry.io/api/4501/envelope/'); assert.match(r.init.headers['X-Sentry-Auth'], /sentry_key=abc123/);
  const [head, item, body] = r.init.body.split('\n').map(JSON.parse);
  assert.equal(head.event_id, 'f'.repeat(32)); assert.equal(item.type, 'event'); assert.equal(body.release, 'busradar@abc12345'); assert.equal(body.platform, 'javascript');
  assert.equal(body.exception.values[0].type, 'TypeError'); assert.equal(body.exception.values[0].stacktrace.frames[0].lineno, 10);
  assert.equal(body.request.url, 'https://busradar.example/'); assert.equal(body.timestamp, 1767225600);
  assert.equal(sentryRequest(event, 'nonsense', 'x', 'y', 0), null);
});

test('POST with a valid report returns 204 and logs one line', async () => {
  const { onRequestPost } = await load(); const lines = []; const log = console.log; console.log = l => lines.push(l);
  try { const res = await onRequestPost({ request: post(good()), env: {} }); assert.equal(res.status, 204); assert.equal(res.headers.get('Cache-Control'), 'no-store'); } finally { console.log = log; }
  assert.equal(lines.length, 1); assert.equal(JSON.parse(lines[0]).busradar_error.name, 'TypeError');
});
test('POST rejects other sites, bad JSON, wrong shape and oversize bodies', async () => {
  const { onRequestPost } = await load(); const st = async (req) => (await quiet(() => onRequestPost({ request: req, env: {} }))).status;
  assert.equal(await st(post(good(), { 'Sec-Fetch-Site': 'cross-site' })), 403);
  assert.equal(await st(post(good(), { Origin: 'https://evil.example' })), 403);
  assert.equal(await st(post('{not json')), 400);
  assert.equal(await st(post({ hello: 'world' })), 422);
  assert.equal(await st(post(good({ stack: 'x'.repeat(20000) }))), 413);
});
test('other methods get 405', async () => {
  const { onRequest } = await load(); const res = onRequest(); assert.equal(res.status, 405); assert.equal(res.headers.get('Allow'), 'POST');
});
test('forwards to Sentry only when a DSN is set, and never forwards a rejected report', async () => {
  const { onRequestPost } = await load(); const calls = []; const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => { calls.push([url, init]); return new Response('{}'); };
  try {
    const waits = []; const wu = p => waits.push(p);
    await quiet(() => onRequestPost({ request: post(good()), env: {}, waitUntil: wu })); assert.equal(calls.length, 0, 'no DSN, no forwarding');
    await quiet(() => onRequestPost({ request: post(good()), env: { SENTRY_DSN: 'https://abc123@o99.ingest.sentry.io/4501' }, waitUntil: wu })); await Promise.all(waits);
    assert.equal(calls.length, 1); assert.equal(calls[0][0], 'https://o99.ingest.sentry.io/api/4501/envelope/');
    await quiet(() => onRequestPost({ request: post({ junk: 1 }), env: { SENTRY_DSN: 'https://abc123@o99.ingest.sentry.io/4501' }, waitUntil: wu })); assert.equal(calls.length, 1, 'invalid report is not forwarded');
  } finally { globalThis.fetch = realFetch; }
});
test('a Sentry outage does not turn a report into an error for the visitor', async () => {
  const { onRequestPost } = await load(); const realFetch = globalThis.fetch; globalThis.fetch = async () => { throw new Error('network down'); };
  try { const waits = []; const res = await quiet(() => onRequestPost({ request: post(good()), env: { SENTRY_DSN: 'https://abc123@o99.ingest.sentry.io/4501' }, waitUntil: p => waits.push(p) })); await Promise.all(waits); assert.equal(res.status, 204); } finally { globalThis.fetch = realFetch; }
});
