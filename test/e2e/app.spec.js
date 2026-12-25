const { test, expect } = require('@playwright/test');

// Every test collects page errors and security-policy violations, and fails if any appear.
test.beforeEach(async ({ page }) => {
  page.problems = [];
  page.on('pageerror', e => page.problems.push('error: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !/favicon/.test(m.text())) page.problems.push('console: ' + m.text()); });
  await page.addInitScript(() => document.addEventListener('securitypolicyviolation', e => console.error('CSP ' + e.violatedDirective + ' ' + e.blockedURI)));
});
test.afterEach(async ({ page }) => { expect(page.problems, 'no errors or CSP violations').toEqual([]); });

const ready = async page => { await page.goto('/'); await expect(page.locator('#panel .big')).toHaveText(/^[\d,]+$/, { timeout: 30000 }); };
const timeOpen = async (page, isMobile) => { if (isMobile && !(await page.locator('#day').isVisible())) await page.locator('#tbtn').click(); await expect(page.locator('#day')).toBeVisible(); };   // phones: the time controls open from the band
const speed = (page, s) => page.locator('#spd button', { hasText: new RegExp(`^${s}$`) });
const count = async page => +(await page.locator('#panel .big').innerText()).replace(/,/g, '');

test('opens on the whole city with a scheduled bus count', async ({ page }) => {
  await ready(page);
  expect(await count(page)).toBeGreaterThan(0);
  await expect(page.locator('#panel .row').first()).toBeVisible();
  await expect(page.locator('.band .tm')).toHaveText(/^\d\d:\d\d$/); await expect(page.locator('.tm')).toHaveCount(1);
  await expect(page.locator('#panel .count strong')).toContainText('on the road now'); await expect(page.locator('#band')).toContainText('Timetable, not GPS');
  await expect(page.locator('#top')).toBeVisible();
});

test('searching a route number opens that route', async ({ page }) => {
  await ready(page);
  await page.fill('#q', '203');
  await expect(page.locator('#hits .row').first()).toContainText('203');
  await page.locator('#hits .row').first().click();
  await expect(page.locator('#panel .vh .no')).toContainText('203');
  await expect(page.locator('#panel .stops li').first()).toBeVisible();
  await expect(page.locator('#panel .facts')).toContainText(/bus(es)? out now/);
  expect(page.url()).toContain('#route-203');
});

test('phone: the search field fills the header, and results use the full width', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'phone layout');
  await ready(page); expect((await page.locator('#q').boundingBox()).width).toBeGreaterThanOrEqual(280); await page.fill('#q', 'kurla');
  await expect(page.locator('#hits .row').first()).toBeVisible();
  const vw = page.viewportSize().width, box = await page.locator('#hits').boundingBox(); expect(box.width).toBeGreaterThanOrEqual(.9 * vw);
  for (const h of await page.locator('#hits .row').evaluateAll(l => l.map(e => e.getBoundingClientRect().height))) expect(h).toBeLessThan(100);
  await expect(page.locator('#info')).toBeVisible(); await page.locator('#hits .row').first().click(); await expect(page.locator('#hits .row')).toHaveCount(0);
});

test('searching a stop shows its next departures', async ({ page }) => {
  await ready(page);
  await page.fill('#q', 'Kurla Depot');
  await page.locator('#hits .row', { hasText: 'Kurla Depot' }).first().click();
  await expect(page.locator('#panel .vh h2')).toContainText('Kurla Depot');
  await expect(page.locator('#panel h3.sec').first()).toContainText('Next buses');
  await expect(page.locator('#panel .rg, #panel .empty').first()).toBeVisible();
  expect(page.url()).toContain('#stop-');
});
const at = (page, min) => page.locator('#time').evaluate((el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }, min);
test('a busy stop lists each route once, at most two directions, no trip twice', async ({ page }) => {
  for (const [stop, name] of [['rani-laxmibai-chowk', 'Rani Laxmibai Chowk'], ['chhatrapati-shivaji-maharaj-terminus', 'Chhatrapati Shivaji Maharaj Terminus'], ['andheri-station-west', 'Andheri Station West']]) {
    await page.goto('/#stop-' + stop); await expect(page.locator('#panel .vh h2')).toContainText(name, { timeout: 30000 }); await at(page, 660);   // 11:00
    await expect(page.locator('#panel .rg').first()).toBeVisible();
    const plates = await page.locator('#panel .rg > .no').allInnerTexts(), labels = await page.locator('#panel .dr').evaluateAll(l => l.map(b => b.getAttribute('aria-label')));
    expect(new Set(plates).size, stop + ': one group per route').toBe(plates.length);
    expect(new Set(labels).size, stop + ': no trip twice').toBe(labels.length);
    expect(await page.locator('#panel .rg').evaluateAll(l => Math.max(...l.map(g => g.querySelectorAll('.dr').length)))).toBeLessThanOrEqual(2);
    expect(labels.filter(l => l.toLowerCase().includes(' to ' + name.toLowerCase() + ',')), stop + ': no rows to the stop itself').toEqual([]);
    expect(labels.every(l => /^\S+ (to|circular via) .+, \d\d:\d\d$/.test(l)), 'labels read "627 to Mora Village, 10:30" away from now: ' + labels[0]).toBe(true);
  }
});
test('a stop with nothing due names the first bus', async ({ page }) => {
  await page.goto('/#stop-kurla-depot'); await expect(page.locator('#panel .vh h2')).toContainText('Kurla Depot', { timeout: 30000 }); await at(page, 1590);   // 02:30
  await expect(page.locator('#panel .empty')).toContainText(/The first bus (today|tomorrow) is \S+ at \d\d:\d\d/);
});
test('the AC filter shows as a chip on a stop, and the chip clears it', async ({ page }) => {
  await ready(page); await page.locator('#panel button[data-go="f:a"]').click();
  await page.fill('#q', 'Kurla Depot'); await page.locator('#hits .row', { hasText: 'Kurla Depot' }).first().click();
  await expect(page.locator('#panel .chip')).toContainText('AC only');
  await page.locator('#panel .chip').click(); await expect(page.locator('#panel .chip')).toBeHidden();
  await expect(page.locator('#panel .vh .sub')).toContainText('routes stop here');
});
test('phone 360 x 640: fit, zoom and locate at peek; only locate at half; none at full', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'map controls follow the sheet on phones');
  await page.setViewportSize({ width: 360, height: 640 }); await ready(page);
  for (const id of ['#zh', '#zi', '#zo', '#loc']) await expect(page.locator(id)).toBeVisible();
  await page.locator('#grab').click(); await expect(page.locator('#loc')).toBeVisible();
  for (const id of ['#zh', '#zi', '#zo']) await expect(page.locator(id)).toBeHidden();
  await page.locator('#grab').click(); await expect(page.locator('.ctl')).toBeHidden();
});
test('from now, one step forward on the slider sticks', async ({ page, isMobile }) => {
  await ready(page); await timeOpen(page, isMobile); const v = +(await page.locator('#time').inputValue());
  await page.locator('#time').focus(); await page.keyboard.press('ArrowRight'); await page.waitForTimeout(400);
  expect(+(await page.locator('#time').inputValue())).toBe(v + 1); await expect(page.locator('body')).toHaveClass(/past/);
});
test('desktop: the timeline keeps its width when the map leaves now, also 820 wide', async ({ page, isMobile }) => {
  test.skip(isMobile, 'desktop bar');
  for (const width of [820, 1280]) { await page.setViewportSize({ width, height: 1000 }); await ready(page);
    const w0 = (await page.locator('#tl').boundingBox()).width; expect(w0).toBeGreaterThanOrEqual(140);
    await page.locator('#play').click(); await expect(page.locator('body')).toHaveClass(/past/); await expect(page.locator('#now')).toBeVisible();
    expect((await page.locator('#tl').boundingBox()).width).toBe(w0); }
});
test('phone: a switch to the wide layout closes the time panel (short landscape keeps it)', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'phone time panel');
  await ready(page); await page.locator('#tbtn').click(); await expect(page.locator('body')).toHaveClass(/tpo/);
  await page.setViewportSize({ width: 915, height: 412 }); await expect(page.locator('body')).toHaveClass(/tpo/); await expect(page.locator('#day')).toBeVisible();
  await page.setViewportSize({ width: 1024, height: 768 }); await expect(page.locator('body')).not.toHaveClass(/tpo/); await expect(page.locator('#play')).toBeInViewport();
});

test('a route link in the address bar opens straight to it', async ({ page }) => {
  await page.goto('/#route-203'); await expect(page.locator('#panel .vh .no')).toContainText('203', { timeout: 30000 });
});

// History: Back steps through what was opened, a deep link has home under it, bad links say so
const T1030 = new Date('2026-12-24T05:00:45Z');   // Thursday 10:30 India time: every view has buses and departures
const base = page => page.evaluate(() => document.getElementById('base').toDataURL());   // land and roads only: changes only when the camera moves
test('Back steps back through bus, stop, route and home, then leaves', async ({ page }) => {
  await page.clock.setFixedTime(T1030); await ready(page); await page.fill('#q', '203'); await page.locator('#hits .row').first().click();
  await expect(page.locator('#panel .vh .no')).toContainText('203'); await expect(page).toHaveTitle(/^203 to .+ · BusRadar$/);
  await page.locator('#panel .stops li button').nth(3).click(); await expect(page.locator('#panel .vh h2.l')).toBeVisible(); await expect(page).toHaveTitle(/ stop · BusRadar$/);
  await page.locator('#panel .dr').first().click(); await expect(page.locator('#panel [data-go="follow"]')).toBeVisible();
  await page.goBack(); await expect(page.locator('#panel .vh h2.l')).toBeVisible();
  await page.goBack(); await expect(page.locator('#panel .vh .no')).toContainText('203');
  await page.goBack(); await expect(page.locator('#panel .big')).toHaveText(/^[\d,]+$/); expect(new URL(page.url()).hash).toBe(''); await expect(page).toHaveTitle('BusRadar Mumbai');
  await page.goBack(); expect(page.url()).toBe('about:blank');
});
test('a deep link has the whole city under it', async ({ page }) => {
  await page.goto('/#route-203'); await expect(page.locator('#panel .vh .no')).toContainText('203', { timeout: 30000 });
  await page.goBack(); await expect(page.locator('#panel .big')).toHaveText(/^[\d,]+$/);
});
test('every view has Back and Close; Close goes home and leaves the map where it is', async ({ page }) => {
  await page.clock.setFixedTime(T1030); await page.goto('/#route-203'); await expect(page.locator('#panel .vh .no')).toContainText('203', { timeout: 30000 });
  await page.locator('#panel .stops li button').nth(2).click(); await expect(page.locator('#panel .vh h2.l')).toBeVisible();
  await page.locator('#panel .dr').first().click(); await expect(page.locator('#panel [data-go="follow"]')).toBeVisible();
  for (const [g, l] of [['back', 'Back'], ['home', 'Close, back to the whole city']]) { const b = page.locator(`#panel .vh [data-go="${g}"]`); await expect(b).toHaveAttribute('aria-label', l); const r = await b.boundingBox(); expect(r.width).toBeGreaterThanOrEqual(44); expect(r.height).toBeGreaterThanOrEqual(44); }
  await expect(page.getByText('Whole city', { exact: true })).toHaveCount(0);
  await page.waitForTimeout(300); const before = await base(page);
  await page.locator('#panel [data-go="home"]').click(); await expect(page.locator('#panel .big')).toHaveText(/^[\d,]+$/); expect(new URL(page.url()).hash).toBe('');
  await page.waitForTimeout(300); expect(await base(page)).toBe(before);
});
test('a direction switch replaces, so Back skips it', async ({ page }) => {
  await ready(page); await page.fill('#q', '203'); await page.locator('#hits .row').first().click();
  await page.locator('#panel .bar .btn[aria-pressed="false"]').first().click(); await expect(page).toHaveURL(/#route-203\.to-/);
  await page.goBack(); await expect(page.locator('#panel .big')).toHaveText(/^[\d,]+$/);
});
test('links ignore case, and unknown ones say so', async ({ page }) => {
  await page.goto('/#ROUTE-203'); await expect(page.locator('#panel .vh .no')).toContainText('203', { timeout: 30000 });
  await page.goto('/#route-999'); await expect(page.locator('#toast')).toContainText('not in this timetable', { timeout: 30000 }); await expect(page.locator('#panel .big')).toHaveText(/^[\d,]+$/); expect(new URL(page.url()).hash).toBe('');
});
test('a bus link opens that bus, Whole route keeps its direction, an ended trip opens its route', async ({ page }) => {
  await page.clock.setFixedTime(T1030);
  await page.goto('/#stop-kurla-depot'); await page.locator('#panel .dr').first().click(); await expect(page).toHaveURL(/#route-[^.]+\.to-[^.]+\.at-\d{4}\.stop-kurla-depot$/);
  const link = page.url(), title = await page.locator('#panel .vh h2').innerText(); await expect(page).toHaveTitle(/^\S+ to .+ · BusRadar$/);
  await page.goto('about:blank'); await page.goto(link); await expect(page.locator('#panel .vh h2')).toHaveText(title, { timeout: 30000 }); await expect(page.locator('#panel [data-go="follow"]')).toBeVisible();
  await page.locator('#panel .bar [data-go^="r:"]').click(); await expect(page.locator('#panel .vh h2')).toHaveText(title);
  await page.goto(link.replace(/at-\d{4}/, 'at-0500')); await expect(page.locator('#toast')).toContainText('not running today', { timeout: 30000 }); await expect(page.locator('#panel .facts')).toBeVisible();
});
test('Enter on a search result puts focus on the view title, and Tab stays in the panel', async ({ page }) => {
  await ready(page); await page.fill('#q', '203'); await page.locator('#hits .row').first().focus(); await page.keyboard.press('Enter');
  await expect(page.locator('#panel .vh h2')).toBeFocused();
  await page.keyboard.press('Tab'); expect(await page.evaluate(() => document.getElementById('panel').contains(document.activeElement))).toBe(true);
  expect(await page.locator('h1').count()).toBe(1); await expect(page.locator('#panel .big small')).toHaveAttribute('aria-hidden', 'true');
});
test('desktop: an empty-map click keeps the route; double-click and keys zoom; / searches; Esc steps back', async ({ page, isMobile }) => {
  test.skip(isMobile, 'mouse and keyboard');
  await page.clock.setFixedTime(T1030); await page.goto('/#route-203'); await expect(page.locator('#panel .vh .no')).toContainText('203', { timeout: 30000 });
  await page.mouse.click(460, 700); await page.waitForTimeout(400); expect(page.url()).toContain('#route-203');
  let b = await base(page); await page.mouse.dblclick(460, 700); await expect.poll(() => base(page)).not.toBe(b); expect(page.url()).toContain('#route-203');
  await page.locator('#panel .vh h2').focus(); b = await base(page); await page.keyboard.press('+'); await expect.poll(() => base(page)).not.toBe(b);
  b = await base(page); await page.keyboard.press('-'); await expect.poll(() => base(page)).not.toBe(b);
  await page.keyboard.press('/'); await expect(page.locator('#q')).toBeFocused(); await page.locator('#q').blur();
  await page.keyboard.press('Escape'); await expect(page.locator('#panel .big')).toHaveText(/^[\d,]+$/);
});
test('phone: an empty-map tap lowers the sheet, a second closes; a double tap zooms; open results only close', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'touch');
  await page.clock.setFixedTime(T1030); await ready(page); await page.fill('#q', '203'); await page.locator('#hits .row').first().click();
  const snap = () => page.evaluate(() => document.body.dataset.snap), spot = await page.evaluate(() => [document.getElementById('top').getBoundingClientRect().width - 70, 150]);
  await expect.poll(snap).toBe('1');
  await page.fill('#q', 'sion'); await expect(page.locator('#hits .row').first()).toBeVisible();
  const below = await page.evaluate(() => { const r = document.getElementById('hits').getBoundingClientRect(), x = innerWidth / 2, y = r.bottom + 16; return document.elementFromPoint(x, y)?.id === 'top' && [x, y]; });   // empty map under the list
  expect(below).toBeTruthy(); await page.touchscreen.tap(...below);
  await expect(page.locator('#hits .row')).toHaveCount(0); expect(await snap()).toBe('1'); expect(page.url()).toContain('#route-203');
  let b = await base(page); await page.touchscreen.tap(...spot); await page.touchscreen.tap(...spot);   // the first tap lowers the sheet, the second zooms
  await expect.poll(() => base(page)).not.toBe(b); await page.waitForTimeout(400); expect(page.url()).toContain('#route-203'); expect(await snap()).toBe('0');
  await page.touchscreen.tap(...spot); await page.waitForTimeout(400); await expect(page.locator('#panel .big')).toHaveText(/^[\d,]+$/);
});
test('the AC and non-AC filter narrows the bus count, and route 203 keeps all its buses', async ({ page }) => {
  await ready(page); const all = await count(page);
  await page.locator('#panel button[data-go="f:a"]').click(); await expect(page.locator('#panel button[data-go="f:a"]')).toHaveAttribute('aria-pressed', 'true');
  const ac = await count(page); expect(ac).toBeGreaterThan(0); expect(ac).toBeLessThan(all);
  await page.locator('#panel button[data-go="f:n"]').click(); const non = await count(page);
  expect(Math.abs(ac + non - all)).toBeLessThan(Math.max(30, all * 0.05));   // buses keep moving between reads
  await page.locator('#panel button[data-go="f:a"]').click(); await page.fill('#q', '203'); await page.locator('#hits .row').first().click();
  await expect(page.locator('#panel .vh .no')).toContainText('203');
  await expect.poll(() => page.evaluate(() => { const c = document.getElementById('top'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] > 140 && d[i + 1] < 80 && d[i + 2] < 80) n++; return n; }), { message: 'route 203 (non-AC) draws its red buses while AC is selected' }).toBeGreaterThan(40);
  await page.locator('#panel [data-go="back"]').click(); await expect(page.locator('#panel button[data-go="f:a"]')).toHaveAttribute('aria-pressed', 'true');
});

test('time controls: speed, play, the slider, and back to now', async ({ page, isMobile }) => {
  await ready(page); await timeOpen(page, isMobile); const on = page.locator('#spd button[aria-pressed="true"]');
  await expect(page.locator('#spd')).toHaveAttribute('aria-label', 'Speed'); await expect(on).toHaveText('1×');
  for (const s of ['10×', '60×', '1×']) { await speed(page, s).click(); await expect(on).toHaveText(s); }
  await page.locator('#play').click(); await expect(page.locator('#play')).toHaveAttribute('aria-label', 'Play');
  await page.locator('#time').evaluate(el => { el.value = 480; el.dispatchEvent(new Event('input', { bubbles: true })); });   // 08:00
  await expect(page.locator('.band .tm')).toHaveText('08:00'); await expect(page.locator('.tm')).toHaveCount(1);
  await page.locator(isMobile ? '#bnow' : '#now').click();
  await expect(page.locator('body')).not.toHaveClass(/\bpast\b/); await expect(page.locator('#play')).toHaveAttribute('aria-label', 'Pause'); await expect(on).toHaveText('1×');
  await expect(page.locator('#toast')).toContainText(/^Back to now, \d\d:\d\d$/); await expect(page.locator('#say')).toContainText('Back to now');
});
test('pausing turns the band violet, shows Now, and says so once', async ({ page, isMobile }) => {
  await page.clock.setFixedTime(new Date('2026-12-24T05:00:45Z')); await ready(page); await timeOpen(page, isMobile);
  await expect(page.locator(isMobile ? '#bnow' : '#now')).toBeHidden(); await page.locator('#play').click();
  await expect(page.locator('body')).toHaveClass(/\bpast\b/); await expect(page.locator('#band')).toHaveClass(/\bpast\b/);
  await expect(page.locator(isMobile ? '#bnow' : '#now')).toBeVisible(); await expect(page.locator('#band .nt2 b')).toHaveText('Paused · not now');
  await expect(page.locator('#say')).toHaveText(/^Showing 10:30 Thursday, not now$/); await expect(page.locator('#nowt')).toBeVisible();
  if (isMobile) await expect(page.locator('#tbtn')).toHaveAttribute('aria-label', 'Time controls. Showing 10:30 Thursday, not now');
});
test('PageUp and PageDown move the time an hour', async ({ page, isMobile }) => {
  await page.clock.setFixedTime(new Date('2026-12-24T05:00:45Z')); await ready(page); await timeOpen(page, isMobile);
  await page.locator('#time').focus(); await page.keyboard.press('PageUp'); await expect(page.locator('.band .tm')).toHaveText('11:30');
  await page.keyboard.press('PageDown'); await page.keyboard.press('PageDown'); await expect(page.locator('.band .tm')).toHaveText('09:30');
  await expect(page.locator('#time')).toHaveAttribute('aria-valuetext', '09:30');
});
test('phone: the time panel is a history step, and opening a route closes it', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'phone time panel');
  await ready(page); await expect(page.locator('#day')).toBeHidden(); await expect(page.locator('#tbtn')).toHaveAttribute('aria-expanded', 'false');
  await page.locator('#tbtn').click(); await expect(page.locator('#day')).toBeVisible(); await expect(page.locator('#tbtn')).toHaveAttribute('aria-expanded', 'true');
  const url = page.url(); await page.goBack(); await expect(page.locator('#day')).toBeHidden(); expect(page.url()).toBe(url);
  await page.locator('#tbtn').click(); await page.locator('#tpx').click(); await expect(page.locator('#day')).toBeHidden();
  await page.locator('#tbtn').click(); await page.fill('#q', '203'); await page.locator('#hits .row').first().click(); await expect(page.locator('#panel .vh .no')).toBeVisible(); await expect(page.locator('#day')).toBeHidden();
  await page.goBack(); await expect(page.locator('#panel .big')).toHaveText(/^[\d,]+$/); await expect(page.locator('#day')).toBeVisible();
});
test('phone: a tap or a vertical swipe on the timeline leaves the time at now; a sideways drag scrubs', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'touch');
  await ready(page); await timeOpen(page, isMobile); const b = await page.locator('#tl').boundingBox(), y = b.y + b.height / 2, cdp = await page.context().newCDPSession(page);
  const touch = async pts => { await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pts[0]] }); for (const p of pts.slice(1)) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [p] }); await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await page.waitForTimeout(200); };
  await page.touchscreen.tap(b.x + b.width * .8, y); await expect(page.locator('body')).not.toHaveClass(/\bpast\b/);
  await touch([0, 8, 16, 24, 32, 40].map(d => ({ x: b.x + b.width * .3, y: y + d }))); await expect(page.locator('body')).not.toHaveClass(/\bpast\b/);
  await touch([0, 6, 14, 30, 60, 90].map(d => ({ x: b.x + b.width * .3 + d, y }))); await expect(page.locator('body')).toHaveClass(/\bpast\b/);
});
test('phone: sheet heights follow the screen', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'bottom sheet');
  await ready(page); const H = page.viewportSize().height, h = () => page.evaluate(() => document.getElementById('sheetbox').getBoundingClientRect().height);
  await expect(page.locator('#sheetbox')).toHaveAttribute('data-h', 'peek'); await expect.poll(h).toBe(172);
  await page.locator('#grab').click(); await expect(page.locator('#sheetbox')).toHaveAttribute('data-h', 'half'); await expect.poll(h).toBe(Math.round(Math.max(H / 2, Math.min(320, H - 220))));
  await expect(page.locator('#grab')).toHaveAttribute('aria-label', 'Expand details to full screen');
  await page.locator('#grab').click(); await expect.poll(h).toBe(H - 64); await expect(page.locator('#grab')).toHaveAttribute('aria-label', 'Collapse details');
  for (const u of ['/#route-203', '/#stop-kurla-depot']) {   // peek is 172 in every view at 100 % text
    await page.goto(u); await expect(page.locator('#panel .vh')).toBeVisible({ timeout: 30000 }); await expect(page.locator('#sheetbox')).toHaveAttribute('data-h', 'half');
    await page.locator('#grab').click(); await page.locator('#grab').click(); await expect(page.locator('#sheetbox')).toHaveAttribute('data-h', 'peek'); await expect.poll(h).toBe(172);
  }
});
test('desktop and tablet: clicking an hour label sets that time', async ({ page, isMobile }) => {
  test.skip(isMobile, 'mouse');
  for (const s of [{ width: 1280, height: 800 }, { width: 820, height: 1180 }]) {
    await page.setViewportSize(s); await ready(page); const l = page.locator('#tl .hrs span', { hasText: '06:00' }), r = await l.boundingBox();
    await page.mouse.click(r.x + r.width / 2, r.y + r.height / 2);
    const v = +(await page.locator('#time').inputValue()); expect(Math.abs(v - 360)).toBeLessThanOrEqual(2); await expect(page.locator('#time')).toBeFocused();
    await page.locator('#now').click();
  }
});
test('not now, lists show clock times only', async ({ page, isMobile }) => {
  await page.clock.setFixedTime(new Date('2026-12-24T05:00:45Z')); await page.goto('/#stop-kurla-depot'); await expect(page.locator('#panel .dr .w b').first()).toHaveText(/due|min/, { timeout: 30000 });
  await timeOpen(page, isMobile); await page.locator('#play').click(); await expect(page.locator('#panel .dr .w b').first()).toHaveText(/^\d\d:\d\d$/);
  expect((await page.locator('#panel .dr .w, #panel .strip').allInnerTexts()).join()).not.toMatch(/due|min/);
  if (isMobile) await page.locator('#tpx').click();
  await page.locator('#panel .dr').first().click(); await expect(page.locator('#panel .nx')).toContainText(/ at \d\d:\d\d/); expect((await page.locator('#panel .stops em').allInnerTexts()).join()).not.toMatch(/due|min/);
});

// The panel refreshes in place, so the row under keyboard focus stays the same element and is not announced again.
// (The tag is a property, not a data attribute: a refresh rewrites attributes to match the rendered HTML.)
test('panel keeps the focused row across updates', async ({ page }) => {
  await ready(page);
  for (let i = 0; i < 40 && !(await page.evaluate(() => document.activeElement.matches('#panel .row'))); i++) await page.keyboard.press('Tab');
  await page.evaluate(() => { const el = document.activeElement; el.t = 'x'; window.focusEvents = 0; addEventListener('focusin', () => window.focusEvents++, true); addEventListener('focusout', () => window.focusEvents++, true); });
  await page.waitForTimeout(3000);
  expect(await page.evaluate(() => document.activeElement.t)).toBe('x');
  expect(await page.evaluate(() => window.focusEvents), 'no focus churn').toBe(0);
});
test('desktop: clicks at 60× are not lost', async ({ page, isMobile }) => {
  test.skip(isMobile, 'mouse only');
  await ready(page);
  await speed(page, '60×').click(); await expect(page.locator('#spd button[aria-pressed="true"]')).toHaveText('60×');
  const r = await page.locator('#panel .row').first().boundingBox();
  await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2); await page.mouse.down(); await page.waitForTimeout(300); await page.mouse.up();
  await expect(page.locator('#panel .vh .no')).toBeVisible();
});
test('clock and caption agree', async ({ page, isMobile }) => {
  await page.clock.setFixedTime(new Date('2026-12-24T05:00:45Z'));   // 10:30:45 India time: the half minute where rounding used to disagree
  await ready(page);
  await expect(page.locator('.band .tm')).toHaveText('10:30'); await expect(page.locator('#time')).toHaveAttribute('aria-valuetext', /^10:30/);
  await timeOpen(page, isMobile); await page.locator('#play').click(); await expect(page.locator('#panel .count strong')).toContainText('at 10:30');
  const [clock, caption] = await page.evaluate(() => [document.querySelector('.band .tm').textContent, document.querySelector('#panel .count strong').textContent.match(/\d\d:\d\d/)?.[0]]);
  expect(caption).toBe(clock);
});

test('controls tapped while the timetable loads do nothing and throw nothing', async ({ page, isMobile }) => {
  await page.route('**/assets/*.json', async r => { await new Promise(x => setTimeout(x, 6000)); await r.continue(); });
  await page.goto('/'); await expect(page.locator('#load')).toBeVisible();   // 6 s: the taps below must land before the data, also on a busy machine
  await page.locator('#loc').click(); await page.locator(isMobile ? '#tbtn' : '#play').click();
  await page.locator('#time').evaluate(el => { el.value = 600; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); });
  await expect(page.locator('#panel')).toContainText('Loading');   // the loading text is not replaced by an empty list
  await expect(page.locator('#panel .big')).toHaveText(/^[\d,]+$/, { timeout: 30000 });
});
test('the slider speaks the time under the finger, also while paused', async ({ page, isMobile }) => {
  await ready(page); await timeOpen(page, isMobile); await page.locator('#play').click(); await expect(page.locator('#play')).toHaveAttribute('aria-label', 'Play');
  const b = await page.locator('#tl').boundingBox(), y = b.y + b.height / 2;   // a real pointer drag: frames skip the slider while the pointer is down
  await page.mouse.move(b.x + b.width * .5, y); await page.mouse.down(); await page.mouse.move(b.x + b.width * .62, y, { steps: 6 }); await page.mouse.up();
  const want = await page.locator('#time').evaluate(el => BusCore.hm(el.value * 60));
  await expect(page.locator('#time')).toHaveAttribute('aria-valuetext', want); await expect(page.locator('.band .tm')).toHaveText(want);
});

test('about box opens, shows the timetable dates and closes', async ({ page }) => {
  await ready(page); await page.locator('#info').click();
  await expect(page.locator('#about')).toBeVisible(); await expect(page.locator('#about')).toContainText('not from GPS');
  await expect(page.locator('#valid')).toContainText(/Timetable valid|ended on/);
  await page.locator('#close').click(); await expect(page.locator('#about')).toBeHidden();
});

test('phone: the bottom sheet steps peek, half, full when its handle is tapped', async ({ page, isMobile }) => {
  test.skip(!isMobile || page.viewportSize().width > page.viewportSize().height, 'bottom sheet is phone only');
  await ready(page); const snap = () => page.evaluate(() => document.body.dataset.snap), n = await count(page);
  expect(await snap()).toBe('0');
  await page.locator('#grab').tap(); expect(await snap()).toBe('1');
  await page.locator('#grab').tap(); expect(await snap()).toBe('2');
  await expect(page.locator('.ctl')).toBeHidden();   // map controls step aside when the sheet is full
  await page.locator('#grab').tap(); expect(await snap()).toBe('0');
  await expect(page.locator('#panel button[data-go="f:a"]')).toHaveAttribute('aria-pressed', 'false');   // nothing under the finger was pressed
  expect(Math.abs(await count(page) - n)).toBeLessThan(30);
  await page.locator('#grab').focus(); await page.keyboard.press('Enter'); expect(await snap()).toBe('1'); await page.keyboard.press(' '); expect(await snap()).toBe('2');
});
test('phone, reduced motion: tapping the band at half opens nothing under it', async ({ page, isMobile }) => {
  test.skip(!isMobile || page.viewportSize().width > page.viewportSize().height, 'bottom sheet is phone only');
  await page.emulateMedia({ reducedMotion: 'reduce' }); await ready(page); await page.locator('#grab').tap(); await page.waitForTimeout(100);
  await page.locator('#grab').tap(); await page.waitForTimeout(400); expect(new URL(page.url()).hash).toBe(''); expect(await page.evaluate(() => document.body.dataset.snap)).toBe('2');
});
test('phone: a touch drag up on the count lifts the sheet', async ({ page, isMobile }) => {
  test.skip(!isMobile || page.viewportSize().width > page.viewportSize().height, 'bottom sheet is phone only');
  await ready(page); const b = await page.locator('#panel .big').boundingBox(), x = b.x + 20, y = b.y + 20, s = await page.context().newCDPSession(page);
  const t = (type, yy) => s.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y: yy }] });
  await t('touchStart', y); for (let i = 1; i <= 8; i++) await t('touchMove', y - i * 20); await t('touchEnd');
  await expect.poll(() => page.evaluate(() => document.body.dataset.snap)).toBe('1'); expect(new URL(page.url()).hash).toBe('');
});
test('phone: choosing a route lifts the sheet, the close button drops it', async ({ page, isMobile }) => {
  test.skip(!isMobile || page.viewportSize().width > page.viewportSize().height, 'bottom sheet is phone only');
  await ready(page); await page.fill('#q', '203'); await page.locator('#hits .row').first().click();
  await expect.poll(() => page.evaluate(() => document.body.dataset.snap)).toBe('1');
  await page.locator('#panel button[data-go="home"]').first().click();
  await expect.poll(() => page.evaluate(() => document.body.dataset.snap)).toBe('0');
});
test('desktop: the side panel is always open', async ({ page, isMobile }) => {
  test.skip(isMobile, 'desktop only');
  await ready(page); await expect(page.locator('#grab')).toBeHidden();
  const box = await page.locator('#sheetbox').boundingBox(); expect(box.width).toBeGreaterThan(300); expect(box.height).toBeGreaterThan(500);
});

test('works with no network after the first visit', async ({ page, context }) => {
  await ready(page);
  await page.evaluate(() => navigator.serviceWorker.ready); await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await expect.poll(async () => page.evaluate(async () => { const k = await caches.keys(); return k.length ? (await (await caches.open(k[0])).keys()).length : 0; })).toBeGreaterThan(10);
  await context.setOffline(true);
  await page.reload(); await expect(page.locator('#panel .big')).toHaveText(/^[\d,]+$/, { timeout: 30000 });
  await page.fill('#q', '203'); await page.locator('#hits .row').first().click(); await expect(page.locator('#panel .vh .no')).toContainText('203');
  page.problems.length = 0;   // going offline is expected to log a failed request or two
});

test('serves the security and caching headers', async ({ request }) => {
  const page = await request.get('/'); const h = page.headers();
  expect(h['content-security-policy']).toContain("script-src 'self'"); expect(h['x-content-type-options']).toBe('nosniff'); expect(h['cache-control']).toContain('no-cache');
  const html = await page.text(); const asset = html.match(/\/assets\/app\.[0-9a-f]+\.js/)[0];
  expect((await request.get(asset)).headers()['cache-control']).toContain('immutable');
  expect((await request.get('/sw.js')).headers()['cache-control']).toContain('no-cache');
});

// Screen shapes (D6): landscape phones and short screens get the side panel; compact screens open the time from the band.
const shape = (name, use, fn) => test.describe(name, () => { test.use(use); test(name, async ({ page }, info) => { test.skip(info.project.name !== 'phone', 'one run is enough'); await ready(page); await fn(page); }); });
const box = async (page, s) => page.locator(s).boundingBox();
shape('740 x 360 landscape phone: side panel, controls on screen, time from the band', { viewport: { width: 740, height: 360 } }, async page => {
  await expect(page.locator('#grab')).toBeHidden(); const w = (await box(page, '#sheetbox')).width; expect(w).toBeGreaterThanOrEqual(300); expect(w).toBeLessThanOrEqual(340);
  for (const b of await page.locator('.ctl button:visible').all()) { const r = await b.boundingBox(); expect(r.x).toBeGreaterThanOrEqual(0); expect(r.y).toBeGreaterThanOrEqual(0); expect(r.x + r.width).toBeLessThanOrEqual(740); expect(r.y + r.height).toBeLessThanOrEqual(360); }
  await expect(page.locator('#tbtn')).toBeVisible(); await expect(page.locator('#day')).toBeHidden(); await page.locator('#tbtn').click(); await expect(page.locator('#day')).toBeVisible();
});
shape('844 x 390: 368 panel, no brand row, search and info on one row', { viewport: { width: 844, height: 390 } }, async page => {
  expect(Math.abs((await box(page, '#sheetbox')).width - 368)).toBeLessThanOrEqual(1); expect((await box(page, 'h1')).height).toBeLessThanOrEqual(1);
  const q = await box(page, '#q'), i = await box(page, '#info'); expect(Math.abs(q.y + q.height / 2 - i.y - i.height / 2)).toBeLessThanOrEqual(4);
});
shape('1280 x 800: brand row, search in the panel, time bar', { viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false }, async page => {
  await expect(page.locator('h1 .wm')).toBeVisible(); await expect(page.locator('#tbtn')).toBeHidden(); await expect(page.locator('#day')).toBeVisible();
  const q = await box(page, '#q'), s = await box(page, '#sheetbox'); expect(q.x).toBeGreaterThan(s.x); expect(q.x + q.width).toBeLessThan(s.x + s.width); expect(q.width).toBeGreaterThanOrEqual(300);
});
shape('900 x 1200 tablet: 368 side panel, no grip', { viewport: { width: 900, height: 1200 }, isMobile: false, hasTouch: false }, async page => {
  expect(Math.abs((await box(page, '#sheetbox')).width - 368)).toBeLessThanOrEqual(1); await expect(page.locator('#grab')).toBeHidden();
});
