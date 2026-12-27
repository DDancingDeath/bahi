/**
 * The billing phone keeps sending without a restart (D-134). On the shop's Android app bills sometimes
 * stayed "N not sent" for hours while the phone was online, and other phones never saw them until the
 * app was closed and opened again. Phone A saves bills; phone B (the owner) watches History.
 */
const { devices } = require('@playwright/test');
const { test, expect, login, showTab, expectToast, confirmModalIfOpen, clickAfterTyping } = require('./support/app');

/** Firestore's requests and streams (reads, writes, listeners). */
const FIRESTORE = /documents:(batchGet|runQuery|commit)|Firestore\/(Listen|Write)\/channel/;

async function saveSale(page, customer) {
    await showTab(page, 'billing');
    await page.click('#saleModeBtn');
    const rice = await page.evaluate(() => [...document.querySelectorAll('#saleItem option')].find(o => /Rice/.test(o.textContent))?.value);
    await page.selectOption('#saleItem', rice);
    await page.fill('#saleRate', '36');
    await page.fill('#saleWeight', '10');
    await page.click('#saleSection [data-add-weight]');
    await page.click('#saleSection [data-add-line]');
    await page.fill('#saleCustomerName', customer);
    await page.check('#saleCashCheckbox');
    await page.evaluate(() => { document.getElementById('toast').textContent = ''; });
    await clickAfterTyping(page, '#saveSaleBtn');
    await page.waitForTimeout(300);
    await confirmModalIfOpen(page);
    await expectToast(page, /Sale completed successfully|Saved on this phone/, 30000);
}

/** Android hides and shows the app: visibilitychange (the WebView's own lifecycle events). */
async function setHidden(page, hidden) {
    await page.evaluate((h) => {
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (h ? 'hidden' : 'visible') });
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => h });
        document.dispatchEvent(new Event('visibilitychange'));
    }, hidden);
}

const pill = (page) => page.evaluate(() => document.getElementById('syncStatus')?.textContent || '');

async function openViewer(browser, baseURL) {
    const ctx = await browser.newContext({ ...devices['Pixel 5'], baseURL, serviceWorkers: 'block' });
    const page = await ctx.newPage();
    await login(page, 'owner');
    await showTab(page, 'history');
    await page.click('#history .filter-sale');
    return { ctx, page };
}

/** B shows the bill on History within `ms`, without a reload. */
const seenBy = (page, customer, ms = 10000) => page.waitForFunction(
    (name) => (document.getElementById('history')?.innerText || '').includes(name), customer, { timeout: ms });

test('offline then online with the app open: the bills go out by themselves and the other phone sees them (D-134)', async ({ page, context, browser, baseURL }, testInfo) => {
    test.skip(testInfo.project.name !== 'phone', 'two phones, once');
    await login(page, 'staff');
    const viewer = await openViewer(browser, baseURL);
    try {
        await context.setOffline(true);
        const a = `E2E heal off A ${Date.now()}`;
        const b = `E2E heal off B ${Date.now()}`;
        await saveSale(page, a);
        await saveSale(page, b);
        expect(await pill(page)).toMatch(/2 not sent · Offline/);
        await context.setOffline(false);
        await seenBy(viewer.page, a);
        await seenBy(viewer.page, b);
        await expect.poll(() => pill(page), { timeout: 10000 }).not.toMatch(/not sent/);
    } finally {
        await viewer.ctx.close();
    }
});

test('a dead connection while the app was in the background: on return it reconnects and the other phone sees the bill within 10 s (D-134)', async ({ page, browser, baseURL }, testInfo) => {
    test.skip(testInfo.project.name !== 'phone', 'two phones, once');
    test.setTimeout(240000);
    await login(page, 'staff');
    const viewer = await openViewer(browser, baseURL);
    try {
        // Every request on the phone's connection hangs, though the phone says it is online
        let dead = true;
        await page.route(FIRESTORE, (route) => (dead ? undefined : route.continue()));
        const name = `E2E heal dead ${Date.now()}`;
        await saveSale(page, name);
        await setHidden(page, true);
        await page.waitForTimeout(50000);
        // The network is good again; the app comes back to the front
        dead = false;
        await setHidden(page, false);
        await seenBy(viewer.page, name, 10000);
        await expect.poll(() => pill(page), { timeout: 10000 }).not.toMatch(/not sent/);
        const counts = await page.evaluate(() => JSON.parse(localStorage.getItem('happa.syncHeal') || '{}').counts || {});
        expect(counts.repairs).toBeGreaterThanOrEqual(1);
    } finally {
        await viewer.ctx.close();
    }
});

test('the sign-in token expired and could not be refreshed: no SDK assertion, the bill waits on the phone and goes once it can (D-134)', async ({ page, browser, baseURL }, testInfo) => {
    test.skip(testInfo.project.name !== 'phone', 'two phones, once');
    test.setTimeout(180000);
    const sdkErrors = [];
    page.on('console', m => { if (/INTERNAL ASSERTION FAILED/.test(m.text())) sdkErrors.push(m.text()); });
    page.on('pageerror', e => { if (/INTERNAL ASSERTION FAILED/.test(String(e.message))) sdkErrors.push(String(e.message)); });
    await login(page, 'staff');
    const viewer = await openViewer(browser, baseURL);
    try {
        let authDown = true;
        await page.route(/securetoken\.googleapis\.com/, (route) => (authDown ? route.abort('internetdisconnected') : route.continue()));
        // Tokens last an hour: the phone's clock is two hours on
        await page.clock.setSystemTime(Date.now() + 2 * 3600e3);
        const name = `E2E heal token ${Date.now()}`;
        await saveSale(page, name);
        await page.waitForTimeout(5000);
        expect(sdkErrors).toEqual([]);
        authDown = false;
        await setHidden(page, true);
        await setHidden(page, false);
        await seenBy(viewer.page, name, 60000);
        expect(sdkErrors).toEqual([]);
    } finally {
        await viewer.ctx.close();
    }
});
