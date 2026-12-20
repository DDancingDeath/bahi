/**
 * Today layout (owner review, Nov 2026): Money now (hero, Cash in drawer, compact tiles) → Needs attention (Day report,
 * Reminders) → Settle today (Labour, Dues today) → Details (Items, Today's bills). Below the tiles every row is one
 * 52 px line, closed by default and remembered on the phone; at ≥ 1280 px two columns with open panels.
 */
const { test, expect, login, showTab, openDisclosure } = require('./support/app');
const { commit, deleteDocs } = require('./support/emulator');
const { seed } = require('./support/seed');
const { SHOP_TZ, shopNow, pinShopClock } = require('./support/clock');

const line = (itemId, name, qty, rate) => ({ itemId, name, qty, rate, total: qty * rate, weights: [qty] });
const bill = (now, id, billNumber, minutesAgo, customerName, lines, extra = {}) => {
    const t = now - minutesAgo * 60000;
    const total = lines.reduce((a, l) => a + l.total, 0);
    return {
        id, billNumber, timestamp: t, date: new Date(t).toISOString(), items: lines, customerName,
        billTotal: total, grandTotal: total, amountPayable: total, cashPayment: total, onlinePayment: 0, dueAmount: 0,
        payment: { cash: total, online: 0, due: 0, total }, userName: 'Owner', clientVersion: 3, openDue: false, ...extra
    };
};
const docs = (p, now) => ({
    purchases: [bill(now, `tl_p1_${p}`, `PTL1-${p}`, 30, 'Layout Farmer', [line('itm_wheat', 'Wheat', 70, 22), line('itm_rice', 'Rice', 40, 30)],
        { type: 'purchase', isPurchase: true, laborCharges: 12, totalPackets: 2 })],
    retail: [bill(now, `tl_r1_${p}`, `RTL1-${p}`, 20, 'Layout Ramesh', [line('itm_wheat', 'Wheat', 10, 26)]),
        bill(now, `tl_r2_${p}`, `RTL2-${p}`, 10, 'Layout Suresh', [line('itm_wheat', 'Wheat', 5, 26), line('itm_rice', 'A very long item name for one line', 2, 40)])],
    wholesale: [bill(now, `tl_w1_${p}`, `WTL1-${p}`, 15, 'Layout Traders', [line('itm_rice', 'Rice', 100, 33)])]
});

test.describe('Today layout', () => {
    // The bills are seeded minutes before now: the page's today must be the seed's, also at midnight (support/clock.js)
    test.use({ timezoneId: SHOP_TZ });
    let d, now;
    test.beforeEach(async () => {
        // A spec run before this one in the shard may leave a cash session open, which changes the drawer row
        await seed();
        now = shopNow();
        d = docs(test.info().project.name, now);
        await commit([...d.purchases.map(b => ['dev_purchases', b.id, b]), ...d.retail.map(b => ['dev_retailSales', b.id, b]),
            ...d.wholesale.map(b => ['dev_wholesaleSales', b.id, b])]);
    });
    test.afterEach(async () => {
        await deleteDocs('dev_purchases', d.purchases.map(b => b.id));
        await deleteDocs('dev_retailSales', d.retail.map(b => b.id));
        await deleteDocs('dev_wholesaleSales', d.wholesale.map(b => b.id));
    });

    test('phone at 360 px: the groups in order, one-line 52 px rows closed by default, items tables one line per item', async ({ page, problems }, testInfo) => {
        test.skip(testInfo.project.name !== 'phone', 'phone layout');
        await page.setViewportSize({ width: 360, height: 780 });
        await pinShopClock(page, now);
        await login(page, 'owner');
        await showTab(page, 'day');
        await expect(page.locator('#todayBillsCount')).toHaveText('4', { timeout: 30000 });
        await expect(page.locator('#appBarDate')).toBeVisible();
        await expect(page.locator('#appBarRefresh')).toBeHidden();
        await expect(page.locator('#todayDrawer')).toBeVisible({ timeout: 30000 });
        await expect(page.locator('#todayReminders')).toBeVisible({ timeout: 30000 });

        const ys = await page.evaluate(() => ['#dayTodayContent .hero', '#todayDrawer', '#dayTodayContent .today-metrics', '#todayAttentionTitle',
            '#todayReminders', '#todaySettleTitle', '#todayLabourToggle', '#todayDuesToggle', '#todayDetailsTitle', '#todayItemsToggle', '#todayBillsLink']
            .map(s => [s, document.querySelector(s)?.getBoundingClientRect().top ?? null]));
        ys.forEach(([s, y]) => expect([s, y === null]).toEqual([s, false]));
        expect(ys.map(([, y]) => y)).toEqual([...ys.map(([, y]) => y)].sort((a, b) => a - b));
        await expect(page.locator('[data-i18n="ui.today.transactions"], #todayMore, [data-i18n="ui.today.payment_breakdown"]')).toHaveCount(0);
        await expect(page.locator('#todayCashOnline')).toBeHidden();

        for (const id of ['todayReminders', 'todayLabour', 'todayDues', 'todayItems']) {
            await expect(page.locator(`#${id}Toggle`)).toHaveAttribute('aria-expanded', 'false');
        }
        // One line each: 48–60 px, the title and the key figure on the same line, nothing wraps or spills out
        const rows = await page.evaluate(() => [...document.querySelectorAll('#dayTodayContent .disclosure-line .disclosure-toggle, #todayBillsLink, #todayDrawer > .row')]
            .filter(el => el.offsetParent).map(el => {
                const r = el.getBoundingClientRect();
                const title = el.querySelector('.disclosure-title, .row-title')?.getBoundingClientRect();
                const sum = el.querySelector('.disclosure-summary, .row-trail')?.getBoundingClientRect();
                // A trail holding a button (Open cash) is as tall as the button; its text line is what must not wrap
                const text = el.querySelector('.disclosure-summary, .row-trail .row-amt, .row-trail:not(:has(.btn))')?.getBoundingClientRect();
                return { id: el.id || el.parentElement.id, h: Math.round(r.height), right: Math.round(r.right),
                    same: !!title && !!sum && Math.abs((title.top + title.bottom) / 2 - (sum.top + sum.bottom) / 2) < 6, sumH: text ? Math.round(text.height) : 0 };
            }));
        expect(rows.length).toBeGreaterThanOrEqual(6);
        rows.forEach(r => {
            expect([r.id, r.h >= 48 && r.h <= 60]).toEqual([r.id, true]);
            expect([r.id, r.same, r.sumH <= 26, r.right <= 360]).toEqual([r.id, true, true, true]);
        });
        const tools = await page.evaluate(() => [...document.querySelectorAll('#dayTodayContent .disclosure-line .disclosure-head > .btn-icon, #dayTodayContent .disclosure-line .disclosure-head > .menu > summary')]
            .filter(el => el.offsetParent).map(el => Math.round(el.getBoundingClientRect().width)));
        tools.forEach(w => expect(w).toBeGreaterThanOrEqual(44));

        // Items: a list per type of two-line rows like Stock (D-094): name ×N | Total, then kg | ₹/kg; no header, no
        // total row, ×2 on the item that is on two retail bills
        await openDisclosure(page, 'todayItems');
        await expect(page.locator('#todayItemsBody .today-items')).toHaveCount(3);
        await expect(page.locator('#todayItemsBody table')).toHaveCount(0);
        await expect(page.locator('#todayRetailItems .today-items-n')).toHaveText(['×2']);
        const items = await page.evaluate(() => [...document.querySelectorAll('#todayItemsBody .today-items > .row')].map(r => {
            const box = (s) => r.querySelector(s)?.getBoundingClientRect();
            const row = r.getBoundingClientRect(), title = box('.row-title'), kg = box('.row-main .row-meta'), amt = box('.row-amt'), rate = box('.row-trail .row-meta');
            return { fits: r.scrollWidth <= r.clientWidth + 1, h: Math.round(row.height), titleLine: Math.round(title.height) <= 26,
                twoLines: kg.top >= title.bottom - 1 && (!rate || rate.top >= amt.bottom - 1),
                apart: title.right <= amt.left && kg.right <= (rate ? rate.left : amt.left), right: Math.abs(amt.right - (rate || amt).right) < 1 };
        }));
        expect(items.length).toBeGreaterThan(0);
        items.forEach(r => expect(r).toEqual({ fits: true, h: r.h, titleLine: true, twoLines: true, apart: true, right: true }));
        items.forEach(r => expect(r.h).toBeLessThanOrEqual(72));
        // Remembered through a redraw
        await showTab(page, 'billing');
        await showTab(page, 'day');
        await expect(page.locator('#todayItemsToggle')).toHaveAttribute('aria-expanded', 'true');
        await expect(page.locator('#todayLabourToggle')).toHaveAttribute('aria-expanded', 'false');

        // Total in / out open the cash and online sheet
        await page.locator('.today-inout > .today-in').click();
        await expect(page.locator('.today-inout-split .row')).toHaveCount(4);
        expect(problems.pageErrors).toEqual([]);
    });

    test('desktop ≥ 1280 px: left tiles in one row, Items open, bills; right drawer, Needs attention, Labour and Dues open, Cash and online', async ({ page, problems }, testInfo) => {
        test.skip(testInfo.project.name !== 'desktop', 'desktop layout');
        await pinShopClock(page, now);
        await login(page, 'owner');
        await showTab(page, 'day');
        await expect(page.locator('#todayBillsCount')).toHaveText('4', { timeout: 30000 });
        await expect(page.locator('#appBarRefresh')).toBeVisible();
        await expect(page.locator('#appBarDate')).toBeVisible();
        await expect(page.locator('#todayDrawer')).toBeVisible({ timeout: 30000 });
        const bar = await page.evaluate(() => ['#appBarRefresh', '#notifBell'].map(s => document.querySelector(s).getBoundingClientRect().left));
        expect(bar[0]).toBeLessThan(bar[1]);

        const box = (s) => page.locator(s).first().boundingBox();
        const main = await box('#dayTodayContent .today-main-top');
        const side = await box('#dayTodayContent .today-side');
        expect(side.x).toBeGreaterThan(main.x + main.width - 1);
        const sideKids = await page.evaluate(() => [...document.querySelector('#dayTodayContent .today-side').children].filter(e => e.offsetParent).map(e => e.id || e.className));
        expect(sideKids).toEqual(['todayDrawer', 'today-group today-attention', 'today-group', 'todayCashOnline']);
        const tiles = await page.evaluate(() => [...document.querySelectorAll('#dayTodayContent .today-metrics > .metric')].map(m => Math.round(m.getBoundingClientRect().top)));
        expect(new Set(tiles).size).toBe(1);
        // At 1280 (the narrowest two-column width) each tile's label and count keep one line
        await page.setViewportSize({ width: 1280, height: 900 });
        const labelHeights = await page.evaluate(() => [...document.querySelectorAll('#dayTodayContent .today-metrics .metric-label')].map(l => Math.round(l.getBoundingClientRect().height)));
        expect(Math.max(...labelHeights)).toBeLessThan(30);
        await expect(page.locator('#todayLabourCard.panel-float .panel-legend')).toHaveText('Labour');
        await expect(page.locator('#todayDuesCard.panel-float .panel-legend')).toHaveText('Dues today');
        await expect(page.locator('#todayCashOnlineCard .row')).toHaveCount(4);
        await expect(page.locator('#todayLabourToggle, #todayDuesToggle, #todayItemsToggle')).toHaveCount(0);
        await expect(page.locator('#todayDetailsTitle')).toHaveText('Items');
        await expect(page.locator('.today-items-grid .panel-float')).toHaveCount(3);
        await expect(page.locator('#todayPurchaseItems')).toBeVisible();
        const bills = await box('#todayBillsLink');
        expect(bills.x).toBeLessThan(side.x);

        await page.locator('#appBarRefresh').click();
        await expect(page.locator('#toast')).toContainText('Updated');
        expect(problems.pageErrors).toEqual([]);
    });
});

test('Reminders and the Day report: one line each in Needs attention, start closed and remember a tap', async ({ page, problems }) => {
    await login(page, 'owner');
    await showTab(page, 'day');
    const reminders = page.locator('#todayRemindersToggle');
    const report = page.locator('#dayReportToggle');
    await expect(reminders).toBeVisible({ timeout: 30000 });
    await expect(report).toBeVisible({ timeout: 30000 });
    await expect(reminders).toHaveAttribute('aria-expanded', 'false');
    await expect(report).toHaveAttribute('aria-expanded', 'false');
    await expect(reminders).toContainText('Backup');
    const order = await page.evaluate(() => [...document.querySelectorAll('#dayReportCard, #todayReminders')].map(e => e.id));
    expect(order).toEqual(['dayReportCard', 'todayReminders']);
    await expect(page.locator('#dayReportCard [data-onclick="anomalies.refreshNow()"]')).toHaveCount(0);
    await expect(page.locator('#dayReportCard .disclosure-head > .day-report-share > summary')).toBeVisible();

    await reminders.focus();
    await page.keyboard.press('Enter');
    await expect(reminders).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('#todayRemindersBody [data-reminder="backup"] button')).toBeVisible();
    await openDisclosure(page, 'dayReport');
    await expect(page.locator('#dayReportBody [data-onclick="anomalies.openPage()"]')).toBeVisible();

    await showTab(page, 'billing');
    await showTab(page, 'day');
    await expect(page.locator('#todayRemindersToggle')).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('#dayReportToggle')).toHaveAttribute('aria-expanded', 'true');
    await page.locator('#todayRemindersToggle').click();
    await expect(page.locator('#todayRemindersBody')).toBeHidden();
    expect(await page.evaluate(() => localStorage.getItem('happa.open.today-reminders'))).toBe('0');
    expect(problems.pageErrors).toEqual([]);
});
