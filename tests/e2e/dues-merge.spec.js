/**
 * Dues › Merge into… and "Same person?" (D-119): two names for one person ("vishnu bhaiya" / "Vishun bhaiya")
 * become one row with both dues added up and one statement with both bills, each bill renamed with its edit
 * record; "Not the same" hides the card for a pair ("Anil bhaiya" / "Anil Bhaiya Aadhat") on every phone; a member
 * is never offered either. DUES_SHOTS=<dir> keeps phone-width screenshots of the steps.
 */
const path = require('path');
const { test, expect, login, showTab, expectToast } = require('./support/app');
const { commit, getDoc, listDocs } = require('./support/emulator');

const DAY = 86400000;

const shot = async (page, name, el = null) => {
    if (!process.env.DUES_SHOTS) return;
    await page.waitForTimeout(1500);
    if (el) await el.scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(process.env.DUES_SHOTS, `${name}.png`) });
};

test('Merge into… makes one row with the summed due and one statement; Not the same hides the card', async ({ page, problems }, testInfo) => {
    test.skip(testInfo.project.name !== 'phone', 'one flow, on a phone');
    const tag = Date.now().toString(36);
    const sale = (id, name, days, total, due) => {
        const t = Date.now() - days * DAY;
        return ['dev_retailSales', id, {
            id, billNumber: `RM-${id}`, timestamp: t, date: new Date(t).toISOString(), customerName: name,
            items: [{ itemId: 'itm_wheat', name: 'Wheat', qty: 1, rate: total, total }],
            total, billTotal: total, grandTotal: total, cashPayment: total - due, onlinePayment: 0,
            payment: { cash: total - due, online: 0, due, total: total - due }, userName: 'Owner', clientVersion: 3, openDue: due > 0
        }];
    };
    const names = {
        anil: `Anil bhaiya ${tag}`, anilA: `Anil Bhaiya Aadhat ${tag}`,
        vishnu: `vishnu bhaiya ${tag}`, vishun: `Vishun bhaiya ${tag}`, raju: `Raju bhaiya ${tag}`, nirdos: `Nirdos bhaiya ${tag}`
    };
    await commit([
        sale(`a1_${tag}`, names.anilA, 20, 90000, 90000),
        sale(`a2_${tag}`, names.anil, 40, 80000, 80000),
        sale(`v1_${tag}`, names.vishun, 0, 700, 700),
        sale(`v2_${tag}`, names.vishnu, 0, 300, 300),
        sale(`v3_${tag}`, names.vishnu, 0, 500, 0),
        sale(`r1_${tag}`, names.raju, 5, 200, 200),
        sale(`n1_${tag}`, names.nirdos, 5, 150, 150)
    ]);

    await login(page, 'owner');
    await showTab(page, 'due');
    await page.waitForFunction((n) => [...document.querySelectorAll('#dueAgingParties .aging-party')].filter(r => r.textContent.includes(n)).length === 6, tag);
    const card = page.locator('#dueAging [data-same-person]');
    // The seed shop may have its own look-alike names: told "Not the same", they make way for ours
    for (let i = 0; i < 5 && !((await card.textContent()) || '').includes(tag); i++) {
        await card.locator('[data-not-same]').click();
    }
    // The closest pair first, the larger due named first; Raju / Nirdos never
    await expect(card).toContainText(`Same person? ${names.anilA} / ${names.anil}`);
    await shot(page, 'dues-same-person-card', card);

    // ⋯ › Merge into…: the closest name first, marked Looks alike, each with its due
    const row = (name) => page.locator('#dueAgingParties .aging-party').filter({ has: page.locator('.aging-party-name', { hasText: new RegExp(`^${name}`) }) });
    await row(names.vishnu).locator('.aging-more > summary').click();
    await shot(page, 'dues-merge-menu', row(names.vishnu));
    await row(names.vishnu).locator('[data-merge-party]').click();
    const sheet = page.locator('.party-merge-sheet');
    await expect(sheet.locator('#partyMergeTitle')).toHaveText(`Merge ${names.vishnu} into…`);
    const first = sheet.locator('[data-merge-target]').first();
    await expect(first).toContainText(names.vishun);
    await expect(first).toContainText('Looks alike');
    await expect(first).toContainText('₹700');
    await shot(page, 'dues-merge-picker');
    await sheet.locator('#partyMergeSearch').fill('vish');
    await expect(sheet.locator('[data-merge-target]')).toHaveCount(1);
    await first.click();

    // "Move 2 bills (₹300) from A to B?": the settled bill moves too
    const modal = page.locator('#modalOverlay');
    await expect(modal.locator('#modalMessage')).toContainText(`Move 2 bills (₹300) from ${names.vishnu} to ${names.vishun}?`);
    await shot(page, 'dues-merge-confirm');
    await modal.locator('#modalConfirm').click();
    await expectToast(page, new RegExp(`2 bills moved from ${names.vishnu} to ${names.vishun}`));

    const moved = (await listDocs('dev_retailSales')).filter(d => [`v2_${tag}`, `v3_${tag}`].includes(d.id));
    expect(moved.map(d => [d.customerName, d.editCount, d.payment.due])).toEqual(expect.arrayContaining([[names.vishun, 1, 300], [names.vishun, 1, 0]]));
    const edit = await getDoc(`dev_retailSales/v2_${tag}/edits`, '1');
    expect(edit).toMatchObject({ reason: `Merged into ${names.vishun}`, fields: { customerName: { before: names.vishnu, after: names.vishun } } });
    expect((await listDocs('dev_auditLogs')).some(a => a.action === 'PARTY_MERGE' && a.details?.to === names.vishun)).toBe(true);

    // One row with both dues added up
    await expect(row(names.vishnu)).toHaveCount(0);
    await expect(row(names.vishun).locator('.aging-party-total')).toHaveText('₹1,000');
    await shot(page, 'dues-merged-row', row(names.vishun));

    // The statement shows both bills
    await page.evaluate((name) => window.app.statements.selectParty(name.trim().toLowerCase(), 'customer', 'due', null), names.vishun);
    await showTab(page, 'statements-party');
    const ledger = page.locator('.st-ledger');
    await expect(ledger).toContainText(`RM-v1_${tag}`);
    await expect(ledger).toContainText(`RM-v2_${tag}`);
    await expect(ledger).toContainText(`RM-v3_${tag}`);
    await expect(ledger).toContainText('Closing balance₹1,000');
    await shot(page, 'dues-merged-statement', ledger);

    // Not the same: the card goes and the pair is kept for every phone
    await showTab(page, 'due');
    await expect(card).toContainText(names.anil);
    await card.locator('[data-not-same]').click();
    await expect(page.locator('#dueAging [data-same-person]', { hasText: tag })).toHaveCount(0);
    await expect.poll(async () => (await getDoc('dev_settings', 'app'))?.notSameParties || [])
        .toContain([names.anil, names.anilA].map(n => n.toLowerCase()).sort().join('|'));
    expect(problems.pageErrors).toEqual([]);
});

test('a member sees neither Merge into… nor the Same person? card', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'phone', 'one flow, on a phone');
    const tag = Date.now().toString(36);
    const t = Date.now() - DAY;
    const bill = (id, name) => ['dev_retailSales', id, {
        id, billNumber: `RM-${id}`, timestamp: t, date: new Date(t).toISOString(), customerName: name,
        items: [{ itemId: 'itm_wheat', name: 'Wheat', qty: 1, rate: 100, total: 100 }], total: 100, cashPayment: 0, onlinePayment: 0,
        payment: { cash: 0, online: 0, due: 100, total: 0 }, userName: 'Owner', clientVersion: 3, openDue: true
    }];
    await commit([bill(`m1_${tag}`, `Mukesh ${tag}`), bill(`m2_${tag}`, `Mukesh Ji ${tag}`)]);
    await login(page, 'staff');
    await showTab(page, 'due');
    await page.waitForFunction((n) => [...document.querySelectorAll('#dueAgingParties .aging-party')].filter(r => r.textContent.includes(n)).length === 2, tag);
    await expect(page.locator('[data-same-person]')).toHaveCount(0);
    await expect(page.locator('[data-merge-party]')).toHaveCount(0);
});
