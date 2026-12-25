const { test, expect } = require('@playwright/test');

// These tests cause errors on purpose, so they do not use the "no errors allowed" check of app.spec.js.
// Reports go through the real /api/report function (scripts/serve.js runs it), so we also check the server's answer.
const ready = async (page, url = '/') => { await page.goto(url); await expect(page.locator('#panel .row, #panel .vh').first()).toBeVisible({ timeout: 30000 }); await page.waitForFunction(() => window.BusReport); };
// Playwright cannot read the body of a sendBeacon request, so the page records what it sends (then really sends it).
const watch = async page => {
  await page.addInitScript(() => { window.__sent = []; const orig = navigator.sendBeacon.bind(navigator); navigator.sendBeacon = (u, b) => { if (String(u).endsWith('/api/report')) b.text().then(t => window.__sent.push(JSON.parse(t))); return orig(u, b); }; });
  return () => page.evaluate(() => window.__sent || []);
};
const settle = page => page.waitForTimeout(600);

test('an uncaught error is reported once, with version and screen size', async ({ page }) => {
  const sent = await watch(page); await ready(page);
  const reply = page.waitForResponse(r => r.url().endsWith('/api/report'));
  await page.evaluate(() => setTimeout(() => { throw new TypeError('boom from the e2e test'); }, 0));
  expect((await reply).status()).toBe(204);
  const posts = await sent(); expect(posts).toHaveLength(1); const p = posts[0];
  expect(p).toMatchObject({ v: 1, kind: 'error', name: 'TypeError', message: 'boom from the e2e test', path: '/', online: true });
  expect(p.release).toMatch(/^[0-9a-f]{8}$/); expect(p.vw).toBeGreaterThan(300); expect(p.stack).toContain('boom from the e2e test'); expect(p.ua).toContain('Mozilla');
});

test('the same error 40 times is still one report', async ({ page }) => {
  const sent = await watch(page); await ready(page);
  await page.evaluate(() => { for (let i = 0; i < 40; i++) setTimeout(() => { throw new Error('repeating bug'); }, i); });
  await settle(page); expect((await sent()).filter(p => p.message === 'repeating bug')).toHaveLength(1);
});

test('an unhandled promise rejection is reported', async ({ page }) => {
  const sent = await watch(page); await ready(page);
  await page.evaluate(() => { Promise.reject(new RangeError('rejected promise')); }); await settle(page);
  expect((await sent()).find(p => p.kind === 'promise')).toMatchObject({ name: 'RangeError', message: 'rejected promise' });
});

test('errors the app handles itself can be reported with context', async ({ page }) => {
  const sent = await watch(page); await ready(page);
  await page.evaluate(() => window.BusReport.capture(new Error('caught and reported'), { phase: 'test', attempt: 2 })); await settle(page);
  expect((await sent())[0]).toMatchObject({ kind: 'handled', message: 'caught and reported', extra: { phase: 'test', attempt: 2 } });
});

test('browser noise and extension errors are not reported', async ({ page }) => {
  const sent = await watch(page); await ready(page);
  await page.evaluate(() => {
    window.dispatchEvent(new ErrorEvent('error', { message: 'ResizeObserver loop completed with undelivered notifications.' }));
    window.dispatchEvent(new ErrorEvent('error', { message: 'Script error.' }));
    window.dispatchEvent(new ErrorEvent('error', { message: 'from an extension', filename: 'chrome-extension://abc/x.js', error: new Error('x') }));
    window.dispatchEvent(new ErrorEvent('error', { message: 'other site', filename: 'https://ads.example/a.js' }));
  });
  await settle(page); expect(await sent()).toHaveLength(0);
});

test('a blocked script is reported as a security-policy problem', async ({ page }) => {
  const sent = await watch(page); await ready(page);
  await page.evaluate(() => { const s = document.createElement('script'); s.textContent = 'window.x = 1'; document.body.append(s); }); await settle(page);
  const p = (await sent()).find(p => p.kind === 'csp'); expect(p).toBeTruthy(); expect(p.message).toContain('script-src');
});

test('reports never contain the address fragment, search text or location', async ({ page, context }) => {
  await context.grantPermissions(['geolocation']); await context.setGeolocation({ latitude: 19.0760, longitude: 72.8777 });
  const sent = await watch(page); await ready(page, '/#route-203');
  await page.fill('#q', 'secretsearchterm'); await page.locator('#loc').click();
  await page.evaluate(() => setTimeout(() => { throw new Error('check what is sent'); }, 0)); await settle(page);
  const posts = await sent(), body = JSON.stringify(posts); expect(posts.length).toBeGreaterThan(0);
  for (const secret of ['route-203', 'secretsearchterm', '72.8777', '19.076', 'latitude']) expect(body).not.toContain(secret);
});

test('when the timetable cannot be loaded the visitor can retry, and we hear about it', async ({ page }) => {
  const sent = await watch(page);
  await page.route('**/assets/trips.*.json', r => r.abort());
  await page.goto('/'); await expect(page.locator('#load')).toHaveText('Could not load', { timeout: 30000 });
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
  await expect.poll(async () => (await sent()).some(p => p.kind === 'handled' && p.extra?.phase === 'load')).toBe(true);
});

test('going offline does not produce a flood of reports', async ({ page, context }) => {
  const sent = await watch(page); await ready(page);
  await page.evaluate(() => navigator.serviceWorker.ready); await context.setOffline(true);
  await page.reload(); await expect(page.locator('#panel .big')).toHaveText(/^[\d,]+$/, { timeout: 30000 }); await settle(page);
  expect(await sent()).toHaveLength(0);
});

test('the endpoint refuses what is not a report', async ({ request }) => {
  const url = '/api/report';
  expect((await request.post(url, { data: 'not json', headers: { 'Content-Type': 'text/plain' } })).status()).toBe(400);
  expect((await request.post(url, { data: { hello: 'world' } })).status()).toBe(422);
  expect((await request.post(url, { data: { v: 1, kind: 'error', message: 'x'.repeat(9000) } })).status()).toBe(413);
});
