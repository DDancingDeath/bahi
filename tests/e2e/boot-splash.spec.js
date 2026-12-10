/**
 * The start-up screen (U-25, D-097): on a normal connection it goes as soon as the sign-in card or the
 * app is drawn and never says "Slow internet"; a start whose app code does not load reloads the page
 * once by itself, then offers Try again, which opens the app.
 */
const { test, expect, isReady, login } = require('./support/app');

/** Records every state the start-up screen shows (slow, offline, reloading, failed) on this page. */
const watchBootStates = (page) => page.addInitScript(() => {
    window.__bootStates = [];
    new MutationObserver((list) => list.forEach((m) => {
        const v = m.target.getAttribute && m.target.getAttribute('data-boot-state');
        if (v) window.__bootStates.push(v);
    })).observe(document, { subtree: true, attributes: true, attributeFilter: ['data-boot-state'] });
});

test('normal connection: the screen goes with the sign-in card and with the app, no slow note', async ({ page, problems }, testInfo) => {
    test.skip(testInfo.project.name !== 'phone', 'start-up, once');
    await watchBootStates(page);
    await login(page, 'owner');
    await expect(page.locator('#bootSplash')).toHaveCount(0);
    // Reopened while signed in: the screen stays until the app is drawn
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(isReady, null, { timeout: 60000 });
    await expect(page.locator('#bootSplash')).toHaveCount(0);
    expect(await page.evaluate(() => window.__bootStates)).toEqual([]);
    expect(problems.pageErrors).toEqual([]);
});

test('the app code does not load: one automatic reload, then Try again opens the app', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'phone', 'start-up, once');
    let blocked = true;
    let loads = 0;
    page.on('request', (r) => { if (r.isNavigationRequest() && r.frame() === page.mainFrame()) loads++; });
    await page.route(/\/js\/main\.js(\?.*)?$/, (route) => (blocked ? route.abort() : route.continue()));
    await page.goto('/?emulator=1');
    await expect(page.locator('[data-boot-retry]')).toBeVisible({ timeout: 70000 });
    await expect(page.locator('[data-boot-slow]')).toHaveText('The app did not open.');
    expect(loads).toBe(2);
    blocked = false;
    await page.click('[data-boot-retry]');
    await page.waitForSelector('#loginEmail', { state: 'visible', timeout: 60000 });
    await expect(page.locator('#bootSplash')).toHaveCount(0);
    expect(loads).toBe(3);
});
