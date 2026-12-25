const test = require('node:test'), assert = require('node:assert/strict');
const R = require('../report.js');

test('clean removes query strings and fragments from addresses in text', () => {
  assert.equal(R.clean('failed https://a.example/x.js?token=abc#frag now'), 'failed https://a.example/x.js now');
  assert.equal(R.clean('no address here?x=1'), 'no address here?x=1');
});
test('known noise is ignored', () => {
  const o = 'https://busradar.pages.dev';
  assert.ok(R.ignore({ kind: 'error', message: 'ResizeObserver loop completed with undelivered notifications.' }, o));
  assert.ok(R.ignore({ kind: 'promise', name: 'AbortError', message: 'aborted' }, o));
  assert.ok(R.ignore({ kind: 'error', message: 'Script error.' }, o), 'cross-origin errors carry no detail');
  assert.ok(R.ignore({ kind: 'error', message: 'x', stack: 'Error: x\n at f (chrome-extension://abc/inject.js:1:1)' }, o));
  assert.ok(R.ignore({ kind: 'error', message: 'x', file: 'https://other.example/ads.js' }, o), 'a script from another site');
  assert.ok(R.ignore({ kind: 'csp', message: "script-src blocked moz-extension://abc/x.js" }, o));
});
test('our own errors are kept', () => {
  const o = 'https://busradar.pages.dev';
  assert.ok(!R.ignore({ kind: 'error', name: 'TypeError', message: 'x is undefined', file: o + '/assets/app.js', stack: 'TypeError\n at f (' + o + '/assets/app.js:1:1)' }, o));
  assert.ok(!R.ignore({ kind: 'resource', message: 'Failed to load script /assets/app.js' }, o));
  assert.ok(!R.ignore({ kind: 'handled', name: 'Error', message: 'data did not load' }, o));
});
test('fingerprint is the same for the same bug and differs for another', () => {
  const e = (m, l) => ({ kind: 'error', name: 'TypeError', message: m, stack: `TypeError: ${m}\n    at f (https://h.example/assets/app.js:${l}:5)` });
  assert.equal(R.fingerprint(e('x is undefined', 10)), R.fingerprint(e('x is undefined', 10)));
  assert.notEqual(R.fingerprint(e('x is undefined', 10)), R.fingerprint(e('x is undefined', 11)));
  assert.notEqual(R.fingerprint(e('x is undefined', 10)), R.fingerprint(e('y is undefined', 10)));
  assert.match(R.fingerprint(e('boom', 7)), /\/assets\/app\.js:7:5$/, 'host is dropped so it does not vary');
});
test('budget lets each distinct error through once, and caps the total', () => {
  const ok = R.budget({ distinct: 3, total: 10, session: 1000 });
  assert.equal(ok('a'), true); assert.equal(ok('a'), false, 'repeat of the same bug'); assert.equal(ok('b'), true); assert.equal(ok('c'), true);
  assert.equal(ok('d'), false, 'only 3 different bugs per page load');
});
test('a bug in a 60-per-second loop produces one report, not thousands', () => {
  const ok = R.budget(); let sent = 0; for (let i = 0; i < 5000; i++) if (ok('same bug every frame')) sent++;
  assert.equal(sent, 1);
});
test('topFrame finds the first code location', () => {
  assert.equal(R.topFrame('Error: x\n    at g (https://h.example/assets/core.js:5:9)\n    at f (https://h.example/assets/app.js:1:1)'), '/assets/core.js:5:9');
  assert.equal(R.topFrame('no frames'), '');
});
