/**
 * Today › Needs attention, a sale below cost (D-127): only today's bill shows (an older one this month does not), the
 * line is the Day report's own record (same text), a tap opens that bill, and Looks right takes it away.
 */
const { test, expect, login, showTab, openDisclosure } = require('./support/app');
const { commit, deleteDocs } = require('./support/emulator');
const { seed } = require('./support/seed');
const { SHOP_TZ, shopNow, pinShopClock } = require('./support/clock');

const sale = (id, billNumber, t) => ({
    id, billNumber, timestamp: t, date: new Date(t).toISOString(), customerName: 'Attention Ramesh',
    items: [{ itemId: 'itm_wheat', name: 'Wheat', qty: 2, rate: 5, total: 10, weights: [2] }],
    billTotal: 10, grandTotal: 10, amountPayable: 10, cashPayment: 10, onlinePayment: 0,
    payment: { cash: 10, online: 0, due: 0, total: 10 }, userName: 'Owner', clientVersion: 3, openDue: false
});
const DAY = 86400000;
const purchase = (id, t) => ({
    id, billNumber: id.toUpperCase(), timestamp: t, date: new Date(t).toISOString(), customerName: 'Attention Farmer', type: 'purchase', isPurchase: true,
    items: [{ itemId: 'itm_wheat', name: 'Wheat', qty: 10, rate: 22, total: 220, weights: [10] }],
    billTotal: 220, grandTotal: 220, amountPayable: 220, cashPayment: 220, onlinePayment: 0,
    payment: { cash: 220, online: 0, due: 0, total: 220 }, userName: 'Owner', clientVersion: 3, openDue: false
});

test.describe('Needs attention: a sale below cost', () => {
    test.use({ timezoneId: SHOP_TZ });
    let ids, buyId, now, p;
    test.beforeEach(async () => {
        await seed();
        now = shopNow();
        p = test.info().project.name;
        // Wheat bought at ₹22/kg five days ago, so neither sale is beyond stock; both sales are at ₹5/kg: one today, one three days ago
        const buy = purchase(`na_buy_${p}`, now - 5 * DAY);
        buyId = buy.id;
        const today = sale(`na_today_${p}`, `RNA1-${p}`, now - 10 * 60000);
        const older = sale(`na_older_${p}`, `RNA0-${p}`, now - 3 * DAY);
        ids = [today.id, older.id];
        await commit([['dev_purchases', buy.id, buy], ['dev_retailSales', today.id, today], ['dev_retailSales', older.id, older]]);
    });
    test.afterEach(async () => {
        await deleteDocs('dev_retailSales', ids);
        await deleteDocs('dev_purchases', [buyId]);
    });

    test('today\'s bill only, the Day report\'s record, opens the bill, Looks right takes it away', async ({ page, problems }, testInfo) => {
        test.skip(testInfo.project.name !== 'phone', 'phone layout');
        await pinShopClock(page, now);
        await login(page, 'owner');
        await showTab(page, 'day');
        const line = page.locator('#todayNaBelow .today-na-sale');
        await expect(line).toHaveCount(1, { timeout: 30000 });
        const text = (await line.locator('.today-na-tap').innerText()).trim();
        expect(text).toMatch(/^Wheat: sold below cost, −₹\d+$/);
        await expect(line.locator('.today-na-ok')).toHaveText(/Looks right/);
        await page.locator('#todayInsightAttention').screenshot({ path: testInfo.outputPath('needs-attention-row.png') });

        await openDisclosure(page, 'dayReport');
        await expect(page.locator('#dayReportCard .anom-why', { hasText: text })).toHaveCount(1);

        await line.locator('.today-na-tap').click();
        await expect(page.locator('#billDetailsContent .bill-view')).toBeVisible();
        await expect(page.locator('#billDetailsContent')).toContainText(`RNA1-${p}`);
        await page.screenshot({ path: testInfo.outputPath('needs-attention-bill.png') });
        await page.keyboard.press('Escape');

        await showTab(page, 'day');
        await line.locator('.today-na-ok').click();
        await page.click('#modalConfirm');
        await expect(page.locator('#todayNaBelow .today-na-sale')).toHaveCount(0, { timeout: 20000 });
    });
});
