/* Local only (not committed): Money screenshots for the 5.7 PR. */
const fs = require('fs');
const path = require('path');
const { test, expect, login, showTab, settle } = require('./support/app');
const { seed } = require('./support/seed');
const { commit } = require('./support/emulator');

const OUT = process.env.SHOTS_DIR || path.join(__dirname, '../../../p5-7-shots/x');
const DAY = 86400000;
const line = (itemId, name, qty, rate) => ({ itemId, name, qty, rate, total: qty * rate, weights: [qty] });
const at = (daysAgo) => {
    const d = new Date(Date.now() - daysAgo * DAY);
    d.setHours(10, 0, 0, 0);
    return d.getTime();
};
const purchase = (id, no, t, name, lines, labour, cash, online) => {
    const value = lines.reduce((a, l) => a + l.total, 0);
    const total = value - labour;
    const due = total - cash - online;
    return {
        id, billNumber: no, timestamp: t, date: new Date(t).toISOString(), items: lines,
        billTotal: value, laborCharges: labour, grandTotal: total, amountPayable: total, totalPackets: lines.length,
        cashPayment: cash, onlinePayment: online, dueAmount: due, payment: { cash, online, due, total },
        customerName: name, type: 'purchase', isPurchase: true, userName: 'Owner', clientVersion: 3, openDue: due > 0
    };
};
const sale = (id, no, t, name, lines, cash, online) => {
    const total = lines.reduce((a, l) => a + l.total, 0);
    const due = total - cash - online;
    return {
        id, billNumber: no, timestamp: t, date: new Date(t).toISOString(), items: lines, customerName: name,
        billTotal: total, grandTotal: total, cashPayment: cash, onlinePayment: online, dueAmount: due,
        payment: { cash, online, due, total }, userName: 'Owner', clientVersion: 3, openDue: due > 0
    };
};
const expense = (id, t, amount, category, description) => ({ id, amount, date: new Date(t).toISOString().slice(0, 10), timestamp: t, category, description, userName: 'Owner' });
const DATA = [];
const today = new Date().getDate();
for (let i = 0; i < Math.min(today, 10); i++) {
    DATA.push(['dev_purchases', `sh_p${i}`, purchase(`sh_p${i}`, `P-10${i}`, at(i), i % 2 ? 'Ramesh Kumar' : 'Mahesh Farms', [line('itm_wheat', 'Wheat', 200 + i * 20, 24)], 40, 3000, 1500)]);
    DATA.push(['dev_retailSales', `sh_r${i}`, sale(`sh_r${i}`, `S-20${i}`, at(i), i % 3 ? 'Walk-in' : 'Gopal Singh', [line('itm_wheat', 'Wheat', 150 + i * 10, 31)], 2500, 1200)]);
}
DATA.push(['dev_expenses', 'sh_e1', expense('sh_e1', at(1), 1200, 'business', 'Rent')]);
DATA.push(['dev_expenses', 'sh_e2', expense('sh_e2', at(2), 450, 'business', 'Electricity')]);

const SHOTS = [
    ['modern', 'light', 'en'], ['modern', 'dark', 'en'], ['modern', 'light', 'hi'],
    ['vintage', 'light', 'en'], ['vintage', 'dark', 'hi'], ['midnight', 'system', 'en'], ['classic', 'light', 'en'],
];
const SECTIONS = (process.env.SHOT_SECTIONS || 'profit,cash,spending,worth').split(',');

for (const [theme, appearance, lang] of SHOTS) {
    test(`money ${theme} ${appearance} ${lang}`, async ({ page }, testInfo) => {
        const phone = testInfo.project.name === 'phone';
        test.skip(!phone && !(theme === 'modern' && lang === 'en'), 'desktop: modern en only');
        test.setTimeout(240000);
        await seed();
        await commit(DATA);
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.addInitScript(([th, ap, kind, lg]) => {
            if (sessionStorage.getItem('e2e.themeSet')) return;
            sessionStorage.setItem('e2e.themeSet', '1');
            localStorage.setItem('happa.theme', th);
            localStorage.setItem('happa.appearance', ap);
            localStorage.setItem('happa.themeKind', kind);
            localStorage.setItem('aadhat.lang', lg);
        }, [theme, appearance, theme === 'midnight' ? 'dark' : 'both', lang]);
        await login(page, 'owner');
        await showTab(page, 'money');
        expect(await settle(page)).toBe(true);
        fs.mkdirSync(OUT, { recursive: true });
        const main = theme === 'modern' && appearance === 'light' && lang === 'en';
        const vp = page.viewportSize();
        for (const s of (main ? SECTIONS : ['profit'])) {
            await page.setViewportSize(vp);
            await page.evaluate((x) => window.app.money.setSection(x), s);
            await page.waitForTimeout(1200);
            await page.evaluate(() => window.scrollTo(0, 0));
            const name = `${phone ? 'phone' : 'desktop'}-${theme}-${appearance}-${lang}-${s}`;
            await page.screenshot({ path: path.join(OUT, `${name}-top.png`) });
            const h = await page.evaluate(() => document.getElementById('money').scrollHeight + 300);
            await page.setViewportSize({ width: vp.width, height: Math.min(h, 7000) });
            await page.waitForTimeout(400);
            await page.screenshot({ path: path.join(OUT, `${name}-full.png`) });
        }
    });
}
