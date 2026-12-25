const { test, expect } = require('@playwright/test');

// Playwright cannot read sendBeacon bodies, so the page records what it sends (then really sends it, to the real function).
const watch = async page => {
  await page.addInitScript(() => { window.__sent = []; const orig = navigator.sendBeacon.bind(navigator); navigator.sendBeacon = (u, b) => { if (String(u).includes('/api/vitals')) b.text().then(t => window.__sent.push(JSON.parse(t))); return orig(u, b); }; });
  return () => page.evaluate(() => window.__sent || []);
};
const ready = async page => { await page.goto('/'); await expect(page.locator('#panel .row').first()).toBeVisible({ timeout: 30000 }); await page.waitForFunction(() => performance.getEntriesByName('br:ready').length); };
const leave = page => page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }); document.dispatchEvent(new Event('visibilitychange')); });

test('sends one anonymous speed report when the visitor leaves, and the server accepts it', async ({ page }) => {
  const sent = await watch(page); await ready(page); await page.waitForTimeout(2500);   // let the map run so frame speed can be measured
  const reply = page.waitForResponse(r => r.url().endsWith('/api/vitals'));
  await leave(page); expect((await reply).status()).toBe(204);
  const all = await sent(); expect(all).toHaveLength(1); const v = all[0];
  expect(v).toMatchObject({ v: 1, sample: 1 }); expect(v.release).toMatch(/^[0-9a-f]{8}$/);
  expect(v.fcp).toBeGreaterThan(0); expect(v.lcp).toBeGreaterThan(0); expect(v.ttfb).toBeGreaterThanOrEqual(0);
  expect(v.ready).toBeGreaterThan(0); expect(v.data).toBeGreaterThan(0); expect(v.ready).toBeGreaterThanOrEqual(v.data);
  expect(v.fps).toBeGreaterThan(5); expect(v.fps).toBeLessThanOrEqual(240); expect(v.cls).toBeGreaterThanOrEqual(0); expect(v.vw).toBeGreaterThan(300);
});

test('sends only the whitelisted numbers: no address, no search text, no location, no IDs', async ({ page, context }) => {
  await context.grantPermissions(['geolocation']); await context.setGeolocation({ latitude: 19.076, longitude: 72.8777 });
  const sent = await watch(page); await page.goto('/#route-203'); await expect(page.locator('#panel .vh')).toBeVisible({ timeout: 30000 });
  await page.fill('#q', 'secretsearchterm'); await page.locator('#loc').click(); await page.waitForTimeout(800); await leave(page);
  await expect.poll(async () => (await sent()).length).toBe(1);
  const v = (await sent())[0], text = JSON.stringify(v);
  const allowed = ['v', 'release', 'sample', 'nav', 'cached', 'conn', 'phone', 'sw', 'standalone', 'mem', 'cpu', 'dpr', 'vw', 'lcp', 'fcp', 'ttfb', 'cls', 'inp', 'ready', 'data', 'fps', 'jank', 'fp95'];
  expect(Object.keys(v).filter(k => !allowed.includes(k))).toEqual([]);
  for (const secret of ['route-203', 'secretsearchterm', '72.87', '19.07', 'latitude', 'longitude']) expect(text).not.toContain(secret);
  expect((await page.context().cookies()).length, 'no cookies are set').toBe(0);
});

test('sends once per visit even if the page is hidden several times', async ({ page }) => {
  const sent = await watch(page); await ready(page);
  await leave(page); await leave(page); await page.evaluate(() => window.dispatchEvent(new Event('pagehide'))); await page.waitForTimeout(500);
  expect(await sent()).toHaveLength(1);
});

test('sends nothing when the browser says Do Not Track', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'doNotTrack', { get: () => '1' }));
  const sent = await watch(page); await ready(page); await leave(page); await page.waitForTimeout(500); expect(await sent()).toHaveLength(0);
});
test('sends nothing when Global Privacy Control is on', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'globalPrivacyControl', { get: () => true }));
  const sent = await watch(page); await ready(page); await leave(page); await page.waitForTimeout(500); expect(await sent()).toHaveLength(0);
});
test('sends nothing for visits outside the sample (sample rate 0)', async ({ page }) => {
  await page.route('**/', async route => { const res = await route.fetch(); await route.fulfill({ response: res, body: (await res.text()).replace('"sample":1', '"sample":0') }); });
  const sent = await watch(page); await ready(page); await leave(page); await page.waitForTimeout(500); expect(await sent()).toHaveLength(0);
});

test('a repeat visit loads from the saved copy and the report says so', async ({ page }) => {
  await ready(page); await page.evaluate(() => navigator.serviceWorker.ready);
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  const sent = await watch(page); await page.reload(); await expect(page.locator('#panel .row').first()).toBeVisible({ timeout: 30000 }); await page.waitForFunction(() => performance.getEntriesByName('br:ready').length);
  await leave(page); await expect.poll(async () => (await sent()).length).toBe(1);
  const v = (await sent())[0]; expect(v.sw).toBe(true); expect(v.nav).toBe('reload');
});

test('the endpoint refuses junk', async ({ request }) => {
  expect((await request.post('/api/vitals', { data: 'nope', headers: { 'Content-Type': 'text/plain' } })).status()).toBe(400);
  expect((await request.post('/api/vitals', { data: { hello: 'world' } })).status()).toBe(422);
  expect((await request.post('/api/vitals', { data: { v: 1, junk: 'x'.repeat(3000) } })).status()).toBe(413);
  expect((await request.get('/api/vitals')).status()).toBe(404);   // the preview server only serves POST to /api; production answers 405
});
