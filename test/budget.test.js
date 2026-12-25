const test = require('node:test'), assert = require('node:assert/strict');
const { check, BUDGETS_KB } = require('../scripts/check-budget.js');
const f = (name, kind, kb, critical = false) => ({ name, kind, critical, bytes: kb * 1024 });

test('a light site passes every budget', () => {
  const r = check([f('/index.html', 'html', 6, true), f('/a.js', 'js', 20, true), f('/d.json', 'data', 280, true), f('/f.woff2', 'font', 20, true), f('/i.png', 'other', 20)]);
  assert.ok(r.every(x => x.ok), JSON.stringify(r));
});
test('each budget is checked separately and names the one that is over', () => {
  const r = check([f('/a.js', 'js', 45, true), f('/d.json', 'data', 100, true)]);
  assert.deepEqual(r.filter(x => !x.ok).map(x => x.label), ['scripts']);
});
test('a heavy font or data file pushes the offline total over', () => {
  const r = check([f('/d.json', 'data', 300, true), f('/f.woff2', 'font', 400)]); const over = r.filter(x => !x.ok).map(x => x.label);
  assert.ok(over.includes('fonts') && over.includes('everything saved for offline use'), over.join());
});
test('only critical files count toward the first screen', () => {
  const r = check([f('/big-but-lazy.woff2', 'font', 380)]); assert.equal(r.find(x => x.label.startsWith('first screen')).kb, 0);
});
test('budgets exist for the things that matter', () => assert.ok(Object.keys(BUDGETS_KB).length >= 5));
