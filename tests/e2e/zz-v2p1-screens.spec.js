// One-off (not committed): before/after screens for V2 Phase 1 PRs.
const path = require('path');
const { test, login, showTab } = require('./support/app');
const { USERS, commit } = require('./support/emulator');

const OUT = process.env.SHOTS_DIR;
const TAG = process.env.SHOTS_TAG || 'after';
const LANG = process.env.SHOTS_LANG || 'en';

async function seedBills() {
    const now = Date.now();
    const t = now - 60 * 60 * 1000;
    const iso = new Date(t).toISOString();
    const by = { userId: USERS.owner.uid, userName: 'Owner', clientVersion: 3 };
    await commit([
        ['dev_purchases', 'shot_p1', {
            id: 'shot_p1', billNumber: 'P-901', timestamp: t, date: iso,
            items: [{ itemId: 'itm_wheat', name: 'Wheat', qty: 1590, rate: 22, total: 34980, weights: [1590] },
                { itemId: 'itm_rice', name: 'Rice', qty: 400, rate: 30, total: 12000, weights: [400] }],
            billTotal: 46980, laborCharges: 0, grandTotal: 46980, amountPayable: 46980, totalPackets: 40,
            cashPayment: 0, onlinePayment: 0, dueAmount: 46980, payment: { cash: 0, online: 0, due: 46980, total: 46980 },
            customerName: 'Ram 1', type: 'purchase', isPurchase: true, openDue: true, ...by
        }],
        ['dev_wholesaleSales', 'shot_w1', {
            id: 'shot_w1', billNumber: 'W-901', timestamp: t + 1000, date: iso, customerName: 'Gali 4',
            items: [{ itemId: 'itm_wheat', name: 'Wheat', qty: 600, rate: 26, total: 15600 }, { itemId: 'itm_rice', name: 'Rice', qty: 100, rate: 36, total: 3600 }],
            total: 19200, billTotal: 19200, grandTotal: 19200, cashPayment: 1200, onlinePayment: 0, dueAmount: 18000,
            payment: { cash: 1200, online: 0, due: 18000, total: 19200 }, type: 'wholesale', openDue: true, ...by
        }],
        ['dev_retailSales', 'shot_r1', {
            id: 'shot_r1', billNumber: 'R-901', timestamp: t + 2000, date: iso, customerName: '',
            items: [{ itemId: 'itm_rice', name: 'Rice', qty: 10, rate: 40, total: 400 }],
            total: 400, billTotal: 400, cashPayment: 400, onlinePayment: 0, dueAmount: 0,
            payment: { cash: 400, online: 0, due: 0, total: 400 }, type: 'retail', ...by
        }]
    ]);
}

async function clean(page) {
    await page.evaluate(() => {
        document.getElementById('env-indicator')?.remove();
        document.querySelectorAll('.dev-banner').forEach(e => e.remove());
        const toast = document.getElementById('toast');
        if (toast) toast.style.display = 'none';
    });
    await page.waitForTimeout(400);
}

const shot = (page, name) => page.screenshot({ path: path.join(OUT, `${name}-${TAG}-${LANG}.png`) });

test('v2 p1.1 screens', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'phone' || (process.env.SHOTS_STEP || 'p1-1') !== 'p1-1');
    test.setTimeout(150000);
    await seedBills();
    await login(page, 'owner');
    await page.evaluate((l) => window.app.i18n.setLang(l), LANG);
    await showTab(page, 'money-cash');
    await page.waitForTimeout(1500);
    await page.evaluate(() => document.getElementById('moneyCashTakeaway')?.scrollIntoView({ block: 'center' }));
    await clean(page);
    await shot(page, 'money-cash-takeaway');

    await showTab(page, 'insights-items');
    await page.waitForTimeout(1500);
    await page.evaluate(() => document.getElementById('insightsBoughtTable')?.scrollIntoView({ block: 'center' }));
    await clean(page);
    await shot(page, 'insights-bought');

    await showTab(page, 'money-profit');
    await page.waitForTimeout(1000);
    await page.evaluate(() => document.querySelector('#moneyProfit [data-breakdown="sales"]').click());
    await page.waitForTimeout(800);
    await page.evaluate(() => {
        const sel = document.querySelector('#financeBreakdownSheet [data-action="group"]');
        if (sel) { sel.size = sel.options.length; sel.style.height = 'auto'; }
    });
    await clean(page);
    await shot(page, 'breakdown-sheet');
});

test('v2 p1.2 screens', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'phone' || process.env.SHOTS_STEP !== 'p1-2');
    test.setTimeout(150000);
    await seedBills();
    await login(page, 'owner');
    await page.evaluate((l) => window.app.i18n.setLang(l), LANG);
    await showTab(page, 'cash-management');
    await page.fill('#cashSignInAmount', '2000');
    await page.evaluate(() => window.app.cashManagement.signIn());
    await page.waitForTimeout(1500);
    await page.selectOption('#cashTransactionType', 'deposit');
    await page.fill('#transactionAmount', '500');
    await page.evaluate(() => window.app.cashManagement.recordTransaction());
    await page.waitForTimeout(1500);
    await page.evaluate(() => document.getElementById('cashStatusCard')?.scrollIntoView({ block: 'start' }));
    await clean(page);
    await shot(page, 'cash-status');
    await showTab(page, 'day');
    await page.waitForTimeout(1500);
    await page.evaluate(() => document.getElementById('todayCashReceived')?.scrollIntoView({ block: 'center' }));
    await clean(page);
    await shot(page, 'today-cash-in');
    await page.evaluate(() => document.getElementById('todayDueToReceive')?.scrollIntoView({ block: 'center' }));
    await clean(page);
    await shot(page, 'today-due-summary');
});
test('v2 p1.3 screens', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'phone' || process.env.SHOTS_STEP !== 'p1-3');
    test.setTimeout(150000);
    await seedBills();
    await login(page, 'owner');
    await page.evaluate((l) => window.app.i18n.setLang(l), LANG);
    await showTab(page, 'history');
    await page.evaluate(() => { window.app.history.filterHistory('sale'); window.app.history.setDatePreset('month'); });
    await page.waitForTimeout(1200);
    await clean(page);
    await shot(page, 'history-sale-month');
    await page.fill('#historySearch', 'Gali');
    await page.evaluate(() => window.app.history.searchHistory('Gali'));
    await page.waitForTimeout(800);
    await clean(page);
    await shot(page, 'history-sale-search');
});test('v2 p1.4 screens', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'phone' || process.env.SHOTS_STEP !== 'p1-4');
    test.setTimeout(180000);
    await seedBills();
    const DAY = 86400000;
    const by = { userId: USERS.owner.uid, userName: 'Owner', clientVersion: 3, openDue: true };
    const at = (days) => { const t = Date.now() - days * DAY; return { timestamp: t, date: new Date(t).toISOString() }; };
    const retail = (id, name, days, due) => ['dev_retailSales', id, { id, billNumber: id, ...at(days), customerName: name, items: [{ itemId: 'itm_rice', name: 'Rice', qty: due / 40, rate: 40, total: due }],
        total: due, billTotal: due, cashPayment: 0, onlinePayment: 0, dueAmount: due, payment: { cash: 0, online: 0, due, total: due }, type: 'retail', ...by }];
    await commit([
        retail('R-OLD1', 'Asha', 45, 1500),
        retail('R-NEW1', 'Asha', 5, 500),
        ['dev_wholesaleSales', 'W-OLD1', { id: 'W-OLD1', billNumber: 'W-OLD1', ...at(40), customerName: 'Gali 4', source: 'sales-tab',
            items: [{ itemId: 'itm_wheat', name: 'Wheat', qty: 250, rate: 24, total: 6000 }], total: 6000, billTotal: 6000, grandTotal: 6000,
            cashPayment: 0, onlinePayment: 0, dueAmount: 6000, payment: { cash: 0, online: 0, due: 6000, total: 6000 }, type: 'wholesale', ...by }],
        ['dev_purchases', 'P-OLD1', { id: 'P-OLD1', billNumber: 'P-OLD1', ...at(70), customerName: 'Ram 1',
            items: [{ itemId: 'itm_wheat', name: 'Wheat', qty: 450, rate: 20, total: 9000, weights: [450] }], billTotal: 9000, laborCharges: 0, grandTotal: 9000,
            amountPayable: 9000, totalPackets: 9, cashPayment: 0, onlinePayment: 0, dueAmount: 9000, payment: { cash: 0, online: 0, due: 9000, total: 9000 },
            type: 'purchase', isPurchase: true, ...by }]
    ]);
    await login(page, 'owner');
    await page.evaluate((l) => window.app.i18n.setLang(l), LANG);
    await showTab(page, 'day');
    await page.waitForTimeout(2000);
    await page.evaluate(() => document.getElementById('todayReminders')?.scrollIntoView({ block: 'start' }));
    await clean(page);
    await shot(page, 'today-reminders');
    await showTab(page, 'insights-actions');
    await page.waitForTimeout(2000);
    await page.evaluate(() => document.getElementById('insightsActionsTitle')?.scrollIntoView({ block: 'center' }));
    await clean(page);
    await shot(page, 'insights-todo');
    for (const kind of ['sale', 'purchase']) {
        await showTab(page, 'due');
        await page.waitForTimeout(1200);
        await page.evaluate((k) => window.app.outstanding.filterDue(k), kind);
        await page.waitForTimeout(1200);
        await page.evaluate(() => document.querySelector('#dueAging .aging-head')?.scrollIntoView({ block: 'center' }));
        await clean(page);
        await shot(page, `outstanding-${kind}`);
    }
});

test('v2 p1.5 screens', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'phone' || process.env.SHOTS_STEP !== 'p1-5');
    test.setTimeout(180000);
    const now = new Date();
    const mk = (back) => { const d = new Date(now.getFullYear(), now.getMonth() - back, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
    const M = mk(0);
    const today = `${M}-${String(now.getDate()).padStart(2, '0')}`;
    const t = Date.now();
    const meta = { archived: false, createdAt: t, createdBy: USERS.owner.uid, updatedAt: t, updatedBy: USERS.owner.uid };
    const lease = (id, unitId, tenantId, rent) => ['dev_rent_leases', id, { unitId, propertyId: 'PS1', tenantId, rent, dueDay: 10, increasePct: 5, deposit: 0, endMonth: null,
        status: 'active', startMonth: mk(3), startDate: `${mk(3)}-01`, chargedThrough: M, elecMode: 'included', ...meta }];
    const names = { TS1: 'Ram', TS2: 'Sita', TS3: 'Om' };
    const charge = (leaseId, unitId, tenantId, month, amount, paid, mode) => ['dev_rent_charges', `${leaseId}_${month}`, {
        leaseId, unitId, propertyId: 'PS1', tenantId, tenantName: names[tenantId], unitLabel: '', month, dueDay: 10, rent: amount, electricity: null, amount, paid,
        open: paid < amount, payments: paid ? [{ amount: paid, mode, ref: '', date: today, at: t, by: USERS.owner.uid, byName: 'Owner' }] : [], createdAt: t, updatedAt: t }];
    await commit([
        ['dev_rent_properties', 'PS1', { name: 'Gupta Bhawan', kind: 'house', ...meta }],
        ['dev_rent_units', 'US1', { propertyId: 'PS1', label: '1A', type: 'flat', rent: 4000, leaseId: 'LS1', ...meta }],
        ['dev_rent_units', 'US2', { propertyId: 'PS1', label: '2B', type: 'flat', rent: 6000, leaseId: 'LS2', ...meta }],
        ['dev_rent_units', 'US3', { propertyId: 'PS1', label: 'Shop 3', type: 'commercial', rent: 5000, leaseId: 'LS3', ...meta }],
        ['dev_rent_tenants', 'TS1', { name: 'Ram', phone: '9876543210', ...meta }],
        ['dev_rent_tenants', 'TS2', { name: 'Sita', phone: '9876543211', ...meta }],
        ['dev_rent_tenants', 'TS3', { name: 'Om', phone: '9876543212', ...meta }],
        lease('LS1', 'US1', 'TS1', 4000), lease('LS2', 'US2', 'TS2', 6000), lease('LS3', 'US3', 'TS3', 5000),
        charge('LS1', 'US1', 'TS1', mk(2), 4000, 4000, 'cash'),
        charge('LS1', 'US1', 'TS1', mk(1), 4000, 4000, 'cash'),
        charge('LS1', 'US1', 'TS1', M, 4000, 0, 'cash'),
        charge('LS2', 'US2', 'TS2', M, 6000, 2000, 'upi'),
        charge('LS3', 'US3', 'TS3', M, 5000, 5000, 'cash')
    ]);
    await login(page, 'owner');
    await page.evaluate((l) => window.app.i18n.setLang(l), LANG);
    await page.evaluate(() => window.app.rentals.open('rent').then(() => window.app.rentals.setMode('simple')));
    await page.waitForTimeout(2500);
    await page.evaluate(() => { const b = document.querySelector('#paidMonthMore, details.rent-more'); if (b) b.open = true; document.querySelector('.rent-summary')?.scrollIntoView({ block: 'center' }); });
    await clean(page);
    await shot(page, 'rent-simple');
    await page.evaluate(() => document.querySelector('#rentalsBody .rent-list')?.scrollIntoView({ block: 'start' }));
    await clean(page);
    await shot(page, 'rent-simple-tenants');
    await page.evaluate(() => { window.app.rentals.setMode('advanced'); window.app.rentals.setView('properties'); });
    await page.waitForTimeout(2000);
    await page.evaluate(() => document.querySelector('.rent-cards')?.scrollIntoView({ block: 'center' }));
    await clean(page);
    await shot(page, 'rent-advanced');
});

test('v2 od03 labour screens', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'phone' || process.env.SHOTS_STEP !== 'od03');
    test.setTimeout(180000);
    await seedBills();
    const now = new Date();
    const t = now.getTime() - 30 * 60 * 1000;
    const iso = new Date(t).toISOString();
    const by = { userId: USERS.owner.uid, userName: 'Owner', clientVersion: 3 };
    const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const exp = (id, type, amount) => ['dev_expenses', id, { type, personName: '', amount, remarks: '', category: 'business', paymentMode: 'cash', day,
        date: new Date(t).toLocaleString('en-IN'), timestamp: t, createdBy: USERS.owner.uid, createdByName: 'Owner' }];
    await commit([
        ['dev_purchases', 'shot_p2', {
            id: 'shot_p2', billNumber: 'P-902', timestamp: t, date: iso,
            items: [{ itemId: 'itm_wheat', name: 'Wheat', qty: 2000, rate: 22, total: 44000, weights: [50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50] }],
            billTotal: 44000, laborCharges: 240, grandTotal: 43760, amountPayable: 43760, totalPackets: 40,
            cashPayment: 43760, onlinePayment: 0, dueAmount: 0, payment: { cash: 43760, online: 0, due: 0, total: 43760 },
            customerName: 'Mohan', type: 'purchase', isPurchase: true, ...by
        }],
        exp('shot_e1', 'Labor', 300),
        exp('shot_e2', 'labour charges', 50),
        exp('shot_e3', 'Tea', 40)
    ]);
    await login(page, 'owner');
    await page.evaluate((l) => window.app.i18n.setLang(l), LANG);
    await showTab(page, 'day');
    await page.waitForTimeout(2000);
    await page.evaluate(() => document.getElementById('todayLabourCard')?.scrollIntoView({ block: 'center' }));
    await clean(page);
    await shot(page, 'today-labour');
    await showTab(page, 'money-spending');
    await page.waitForTimeout(2000);
    await page.evaluate(() => document.querySelector('#moneyLabourCard .ins-card-title')?.scrollIntoView({ block: 'center' }));
    await clean(page);
    await shot(page, 'money-labour');
});

test('v2 p1.9 profit screens', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'phone' || process.env.SHOTS_STEP !== 'p1-9');
    test.setTimeout(180000);
    await seedBills();
    const now = Date.now();
    const by = { userId: USERS.owner.uid, userName: 'Owner', clientVersion: 3 };
    const at = (ms) => ({ timestamp: ms, date: new Date(ms).toISOString() });
    await commit([
        ['dev_retailSales', 'shot_r9', {
            id: 'shot_r9', billNumber: 'R-909', ...at(now - 3 * 60 * 60 * 1000), customerName: '',
            items: [{ itemId: 'itm_dal', name: 'Dal', qty: 12, rate: 90, total: 1080 }],
            total: 1080, billTotal: 1080, cashPayment: 1080, onlinePayment: 0, dueAmount: 0,
            payment: { cash: 1080, online: 0, due: 0, total: 1080 }, type: 'retail', ...by
        }],
        ['dev_retailSales', 'shot_r10', {
            id: 'shot_r10', billNumber: 'R-910', ...at(now - 20 * 60 * 1000), customerName: '',
            items: [{ itemId: 'itm_wheat', name: 'Wheat', qty: 5, rate: 20, total: 100 }],
            total: 100, billTotal: 100, cashPayment: 100, onlinePayment: 0, dueAmount: 0,
            payment: { cash: 100, online: 0, due: 0, total: 100 }, type: 'retail', ...by
        }],
        ['dev_retailSales', 'shot_r11', {
            id: 'shot_r11', billNumber: 'R-911', ...at(now - 31 * 24 * 60 * 60 * 1000), customerName: '',
            items: [{ itemId: 'itm_rice', name: 'Rice', qty: 50, rate: 40, total: 2000 }],
            total: 2000, billTotal: 2000, cashPayment: 2000, onlinePayment: 0, dueAmount: 0,
            payment: { cash: 2000, online: 0, due: 0, total: 2000 }, type: 'retail', ...by
        }],
        ['dev_purchases', 'shot_p9', {
            id: 'shot_p9', billNumber: 'P-909', ...at(now - 30 * 60 * 1000),
            items: [{ itemId: 'itm_dal', name: 'Dal', qty: 20, rate: 70, total: 1400, weights: [20] }],
            billTotal: 1400, laborCharges: 0, grandTotal: 1400, amountPayable: 1400, totalPackets: 1,
            cashPayment: 1400, onlinePayment: 0, dueAmount: 0, payment: { cash: 1400, online: 0, due: 0, total: 1400 },
            customerName: 'Mohan', type: 'purchase', isPurchase: true, ...by
        }]
    ]);
    await login(page, 'owner');
    await page.evaluate((l) => window.app.i18n.setLang(l), LANG);
    await showTab(page, 'money-profit');
    await page.waitForTimeout(2500);
    await clean(page);
    await shot(page, 'money-profit');
    await page.evaluate(() => document.getElementById('moneyProfitEqLabel')?.closest('.ins-card')?.scrollIntoView({ block: 'center' }));
    await clean(page);
    await shot(page, 'money-ladder');
    await showTab(page, 'insights-actions');
    await page.waitForTimeout(2500);
    await page.evaluate(() => document.getElementById('insightsActionsBelow')?.scrollIntoView({ block: 'center' }));
    await clean(page);
    await shot(page, 'insights-below-cost');
});
