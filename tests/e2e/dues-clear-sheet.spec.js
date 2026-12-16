/**
 * Dues: one "Receive or clear" sheet for a person or a bill (D-109) with two tabs (D-110): Record payment (part or all,
 * oldest first) and Clear due (the whole due: received in cash, received online or, on sales, not received: written
 * off as a loss — a person's dues to receive all at once, the reason filled in; they leave Dues and Money's "Dues written
 * off" goes up by the total). A person's Clear due is for the owner and managers. From a bill card: the same sheet for
 * that bill. Purchases: Paid in cash / Paid online only. Nothing covers the sheet's buttons. Screenshots of the steps
 * are attached to the report (phone).
 */
const { test, expect, login, showTab, expectToast } = require('./support/app');
const { listDocs } = require('./support/emulator');
const { creditSale, openBillSheet } = require('./support/due');

const attach = async (page, testInfo, name, el = null) => {
    if (testInfo.project.name !== 'phone') return;
    // Out of the toast's way
    await expect(page.locator('#toast.show')).toHaveCount(0, { timeout: 10000 }).catch(() => {});
    if (el) await el.scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' });
};
const rupees = (text) => Number(String(text).replace(/[^\d.-]/g, '')) || 0;
const partyRow = (page, name) => page.locator('#dueAgingParties .aging-party').filter({ hasText: name });
const docsOf = async (name) => (await listDocs('dev_retailSales')).filter(d => d.customerName === name);

async function openPartySheet(page, name) {
    await showTab(page, 'due');
    await page.click('#due .filter-sale');
    const row = partyRow(page, name);
    await expect(row).toHaveCount(1, { timeout: 30000 });
    await row.locator('[data-party-pay]').click();
    await expect(page.locator('#modalMessage .due-clear')).toBeVisible();
    await expect(page.locator('#modalTitle')).toHaveText('Receive or clear');
}

/** The sheet's buttons are what a tap there reaches (no floating button over them). */
async function expectFooterClear(page) {
    const covered = await page.evaluate(() => ['#modalConfirm', '#modalCancel'].filter(sel => {
        const el = document.querySelector(sel);
        if (!el || el.hidden || !el.offsetParent) return false;
        const r = el.getBoundingClientRect();
        const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return !(top && (top === el || el.contains(top)));
    }));
    expect(covered).toEqual([]);
}

test('a person\'s Receive or clear: receive oldest first, then write off the rest as a loss; they leave Dues and Dues written off goes up', async ({ page, problems }, testInfo) => {
    test.setTimeout(240000);
    const name = `E2E Writeoff ${testInfo.project.name} ${Date.now()}`;
    await login(page, 'owner');
    await creditSale(page, name);
    await creditSale(page, name);

    await showTab(page, 'money-profit');
    const before = rupees(await page.locator('#moneyBadDebts').textContent());

    // Record payment: ₹400 in cash fills the oldest bill (₹360) and ₹40 of the next
    if (testInfo.project.name === 'phone') {
        await showTab(page, 'due');
        await page.click('#due .filter-sale');
        await expect(partyRow(page, name)).toHaveCount(1, { timeout: 30000 });
        await expect(partyRow(page, name).locator('[data-party-pay]')).toHaveText('Receive or clear');
        await attach(page, testInfo, 'party-row', partyRow(page, name));
    }
    await openPartySheet(page, name);
    await attach(page, testInfo, 'party-sheet-receive');
    await expect(page.locator('#modalMessage [data-clear-choice]')).toHaveText(['Record payment', 'Clear due']);
    await expectFooterClear(page);
    await page.fill('#ppAmount', '400');
    await page.check('#modalMessage input[name="partyPayMethod"][value="cash"]');
    await page.click('#modalConfirm');
    await expectToast(page, /₹400 recorded on 2 bills/, 30000);
    expect((await docsOf(name)).map(d => d.payment.due).sort((a, b) => a - b)).toEqual([0, 320]);

    // Clear due › Not received: write off as loss: the confirm is a red "Write off ₹320", the reason is filled in
    await openPartySheet(page, name);
    await page.click('#modalMessage [data-clear-choice="clear"]');
    await expect(page.locator('#modalConfirm')).toHaveText('Clear ₹320');
    await expect(page.locator('#writeOffReason')).toBeHidden();
    await page.check('#modalMessage input[name="clearMethod"][value="writeOff"]');
    await expect(page.locator('#modalConfirm')).toHaveText('Write off ₹320');
    await expect(page.locator('#modalConfirm')).toHaveClass(/btn-danger/);
    await expect(page.locator('#writeOffReason')).toHaveValue('Not paid for a long time');
    await page.click('#modalMessage .due-wo-more > summary');
    await expect(page.locator('#modalMessage .due-wo-more tbody tr')).toHaveCount(1);
    await expectFooterClear(page);
    await attach(page, testInfo, 'party-sheet-write-off');
    await page.click('#modalConfirm');
    await expectToast(page, /1 due written off: ₹320/, 30000);
    await expect(partyRow(page, name)).toHaveCount(0);

    const docs = await docsOf(name);
    expect(docs.every(d => d.payment.due === 0)).toBe(true);
    const off = docs.flatMap(d => (d.payments || []).filter(p => p.kind === 'writeOff'));
    expect(off.map(p => [p.amount, p.reason])).toEqual([[320, 'Not paid for a long time']]);
    const audits = (await listDocs('dev_auditLogs')).filter(a => a.action === 'CLEAR_DUE' && a.details?.customer === name);
    expect(audits).toHaveLength(1);

    // Money › Profit: Dues written off (M5) up by ₹320
    await showTab(page, 'money-profit');
    await expect.poll(async () => rupees(await page.locator('#moneyBadDebts').textContent()), { timeout: 30000 }).toBe(before + 320);
    expect(problems.pageErrors).toEqual([]);
});

test('a person\'s Clear due settles all their dues in one go; a bill\'s sheet clears that bill', async ({ page, problems }, testInfo) => {
    test.setTimeout(240000);
    const name = `E2E Clear ${testInfo.project.name} ${Date.now()}`;
    const other = `E2E Bill ${testInfo.project.name} ${Date.now()}`;
    await login(page, 'owner');
    await creditSale(page, name);
    await creditSale(page, name);
    const single = await creditSale(page, other);

    await openPartySheet(page, name);
    await page.click('#modalMessage [data-clear-choice="clear"]');
    await page.check('#modalMessage input[name="clearMethod"][value="online"]');
    await expect(page.locator('#modalConfirm')).toHaveText('Clear ₹720');
    await attach(page, testInfo, 'party-sheet-clear-due');
    await page.click('#modalConfirm');
    await expectToast(page, /2 dues cleared: ₹720/, 30000);
    const cleared = await docsOf(name);
    expect(cleared.map(d => [d.payment.due, d.payment.online, d.cleared])).toEqual([[0, 360, true], [0, 360, true]]);
    await expect(partyRow(page, name)).toHaveCount(0);

    // The bill card: the same sheet for that bill
    await page.evaluate((n) => window.app.outstanding.showParty('sale', n), other);
    const card = page.locator('#dueList [data-history-item]').filter({ hasText: other });
    await expect(card.locator('[data-clear-open]')).toHaveText('Receive or clear');
    await attach(page, testInfo, 'bill-card', card);
    await openBillSheet(page, single.id);
    await expect(page.locator('#modalMessage .due-clear-head')).toContainText('Total to receive ₹360');
    await page.click('#modalMessage [data-clear-choice="clear"]');
    await page.check('#modalMessage input[name="clearMethod"][value="cash"]');
    await expectFooterClear(page);
    await attach(page, testInfo, 'bill-sheet-clear-due');
    await page.click('#modalConfirm');
    await expectToast(page, /Due cleared: ₹360 in cash/, 30000);
    const [bill] = await docsOf(other);
    expect(bill).toMatchObject({ cleared: true, payment: { due: 0, cash: 360 } });

    // Purchases (seeded supplier dues)
    await showTab(page, 'due');
    await page.click('#due .filter-purchase');
    const row = page.locator('#dueAgingParties .aging-party').first();
    await expect(row.locator('[data-party-pay]')).toHaveText('Pay or clear', { timeout: 30000 });
    await page.evaluate(() => document.querySelector('#dueList [data-clear-open]').click());
    await expect(page.locator('#modalTitle')).toHaveText('Pay or clear');
    await page.click('#modalMessage [data-clear-choice="clear"]');
    await expect(page.locator('#modalMessage #clearMethodSet label')).toHaveText([/^\s*Paid in cash/, /^\s*Paid online/]);
    await expect(page.locator('#modalMessage input[name="clearMethod"][value="writeOff"]')).toHaveCount(0);
    await attach(page, testInfo, 'purchase-bill-clear-due');
    await page.click('#modalCancel');
    expect(problems.pageErrors).toEqual([]);
});

test('a member clears a whole person (D-115: everyone may) and each owner gets one "Dues changes" notification', async ({ page, problems }, testInfo) => {
    test.setTimeout(180000);
    const name = `E2E Member ${testInfo.project.name} ${Date.now()}`;
    await login(page, 'staff');
    await creditSale(page, name);
    await creditSale(page, name);
    await openPartySheet(page, name);
    await expect(page.locator('#modalMessage [data-clear-choice]')).toHaveText(['Record payment', 'Clear due']);
    await page.click('#modalMessage [data-clear-choice="clear"]');
    await page.check('#modalMessage input[name="clearMethod"][value="cash"]');
    await expect(page.locator('#modalConfirm')).toHaveText('Clear ₹720');
    await attach(page, testInfo, 'member-party-clear-due');
    await page.click('#modalConfirm');
    await expectToast(page, /2 dues cleared: ₹720/, 30000);
    const users = await listDocs('dev_users');
    const me = users.find(u => u.email === 'staff@e2e.local');
    const owners = users.filter(u => u.role === 'owner').map(u => u._id);
    await expect.poll(async () => (await listDocs('dev_notifications'))
        .filter(n => n.type === 'due_change' && n.party === name).map(n => [n.userId, n.action, n.amount, n.count, n.method]).sort(),
    { timeout: 30000 }).toEqual(owners.map(o => [o, 'cleared', 720, 2, 'cash']).sort());
    const notes = (await listDocs('dev_notifications')).filter(n => n.type === 'due_change' && n.party === name);
    expect(new Set(notes.map(n => n.eventKey)).size).toBe(1);
    if (me) expect(notes.every(n => n.userId !== me._id && n.changedByUserId === me._id)).toBe(true);
    expect(problems.pageErrors).toEqual([]);
});
