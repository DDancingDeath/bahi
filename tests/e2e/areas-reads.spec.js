/**
 * D-086: a person with Aadhat off (Rentals only) reads no shop data at all, from start-up through Settings,
 * the bell and a refused shop page; a person with Rentals off reads no rent_* data. Every Firestore read the
 * page makes (get / onSnapshot of the compat SDK) is recorded by collection.
 */
const { test, expect } = require('./support/app');
const { PASSWORD, signUp, commit } = require('./support/emulator');

const SHOP = /^(dev_)?(purchases|retailSales|wholesaleSales|items|expenses|stockAdjustments|withdrawals|cashManagement|cashSessions|itemFrequency|notifications|autoSaves|drafts|counters|personalExpenses|personalExpenseDays|stockCheckpoints|workers|recurringBills|reminders|anomalies|rateStats|monthStats|rateHistory)$/;
const RENT = /^(dev_)?rent_/;

async function person(profile) {
    const email = `areas-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@e2e.local`;
    const uid = await signUp(email);
    await commit([['dev_users', uid, { name: 'Area Person', email, status: 'approved', createdAt: Date.now(), ...profile }]]);
    return email;
}

async function readsOf(page, email) {
    await page.addInitScript(() => {
        localStorage.setItem('aadhat.updateDismissedVersion', '999.0.0');
        window.__reads = [];
        const patch = () => {
            const fs = window.firebase?.firestore;
            if (!fs?.Query) return false;
            const wrap = (proto, name) => {
                const o = proto[name];
                if (!o || o.__w) return;
                proto[name] = function (...a) {
                    try { window.__reads.push(String(this.path || this._delegate?._query?.path?.toString?.() || '').split('/')[0]); } catch (_) { /* ignore */ }
                    return o.apply(this, a);
                };
                proto[name].__w = true;
            };
            [fs.Query.prototype, fs.CollectionReference.prototype, fs.DocumentReference.prototype].forEach(pr => { wrap(pr, 'get'); wrap(pr, 'onSnapshot'); });
            return true;
        };
        const t = setInterval(() => { if (patch()) clearInterval(t); }, 5);
    });
    await page.goto('/?emulator=1', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#loginEmail', { state: 'visible' });
    await page.fill('#loginEmail', email);
    await page.fill('#loginPassword', PASSWORD);
    await page.click('#loginForm button[type=submit]');
    await page.waitForFunction(() => document.getElementById('authScreen')?.style.display === 'none', null, { timeout: 60000 });
    await page.waitForTimeout(5000);
    for (const r of ['settings', 'settings-printing', 'settings-billing', 'settings-rentals', 'billing', 'day']) {
        await page.evaluate((x) => window.app?.nav?.showTab?.(x), r).catch(() => {});
        await page.waitForTimeout(1500);
    }
    await page.evaluate(() => document.getElementById('notifBell')?.click());
    await page.waitForTimeout(2000);
    return page.evaluate(() => [...new Set(window.__reads)]);
}

test('Aadhat off: a Rentals-only manager reads no shop data and lands in Rentals', async ({ page, problems }) => {
    const email = await person({ role: 'manager', aadhat: false, rentRole: 'manager' });
    const reads = await readsOf(page, email);
    expect(reads.filter(c => SHOP.test(c)), `shop reads: ${reads.join(', ')}`).toEqual([]);
    expect(reads.some(c => RENT.test(c))).toBe(true);
    await expect(page.locator('body')).toHaveClass(/biz-rentals/);
    expect(problems.pageErrors).toEqual([]);
    expect(problems.consoleErrors.filter(e => /permission|insufficient/i.test(e))).toEqual([]);
});

test('Rentals off: an Aadhat-only manager reads no rent_* data', async ({ page, problems }) => {
    const email = await person({ role: 'manager', aadhat: true, rentRole: null });
    const reads = await readsOf(page, email);
    expect(reads.filter(c => RENT.test(c)), `rent reads: ${reads.join(', ')}`).toEqual([]);
    expect(reads.some(c => SHOP.test(c))).toBe(true);
    expect(problems.pageErrors).toEqual([]);
});
