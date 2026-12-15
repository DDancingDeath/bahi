/**
 * Dues › ＋ Add due (D-107): an advance given to someone the shop buys from (They owe us, Cash) is saved as a
 * due on Dues, counted out of the cash drawer and listed on Today, never in History; on their next purchase
 * bill "Adjust ₹X advance" (unticked at first) settles the bill's due against it, with no money moving.
 * DUES_SHOTS=<dir> keeps phone-width screenshots of the steps.
 */
const path = require('path');
const { test, expect, login, showTab, expectToast, confirmModalIfOpen, clickAfterTyping } = require('./support/app');
const { listDocs } = require('./support/emulator');

const shot = async (page, name, el = null) => {
    if (!process.env.DUES_SHOTS) return;
    // Out of the toast's way, and the checks' redraw done
    await page.waitForTimeout(4000);
    if (el) await el.scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(process.env.DUES_SHOTS, `${name}.png`) });
};

test('an advance added on Dues counts out of the drawer, shows on Today, and adjusts on the next purchase bill', async ({ page, problems }, testInfo) => {
    test.skip(testInfo.project.name !== 'phone', 'one flow, on a phone');
    const party = `E2E Kisan ${Date.now()}`;
    await login(page, 'owner');

    // ＋ Add due: They owe us is chosen at first; the money has to be chosen
    await showTab(page, 'due');
    await page.click('#dueAddBtn');
    const sheet = page.locator('#addDueSheet');
    await expect(sheet).toBeVisible();
    await expect(sheet.locator('[data-due-dir="theyOwe"]')).toHaveAttribute('aria-pressed', 'true');
    await sheet.locator('#addDueParty').fill(party);
    await sheet.locator('#addDueAmount').fill('200');
    await sheet.locator('#addDueNote').fill('advance for wheat');
    await sheet.locator('#addDueSave').click();
    await expectToast(page, /Choose how the money moved/);
    await sheet.locator('[data-due-mode="cash"]').click();
    // Nothing of the app's sits on Save (no hint box, no floating button over the sheet's footer)
    await expect(sheet.locator('#addDueEffect')).toHaveCount(0);
    const onSave = await page.evaluate(() => {
        const btn = document.getElementById('addDueSave');
        const r = btn.getBoundingClientRect();
        return [[0.5, 0.5], [0.9, 0.5], [0.1, 0.5]].every(([x, y]) => btn.contains(document.elementFromPoint(r.left + r.width * x, r.top + r.height * y)));
    });
    expect(onSave).toBe(true);
    await shot(page, 'dues-add-form');
    await sheet.locator('#addDueSave').click();
    await expectToast(page, /Due added: ₹200/);

    const advance = (await listDocs('dev_retailSales')).find(d => d.customerName === party);
    expect(advance).toMatchObject({ items: [], total: 200, payment: { cash: 0, online: 0, due: 200 }, addedDue: { mode: 'cash', note: 'advance for wheat' }, openDue: true });
    expect((await listDocs('dev_auditLogs')).some(a => a.action === 'ADD_DUE' && a.details?.party === party)).toBe(true);

    // Name is Billing's Customer field: the same suggestions (with their dues) and the 📇 contacts button
    await page.click('#dueAddBtn');
    await expect(sheet.locator('.bill-party #addDueContact[data-perm="contacts"]')).toBeVisible();
    await sheet.locator('#addDueParty').pressSequentially(party.slice(0, 12));
    const suggestion = sheet.locator('#partySuggest-dues [role="option"]').filter({ hasText: party });
    await expect(suggestion).toContainText('owes ₹200');
    await shot(page, 'dues-add-name-suggest');
    // Esc closes the list as on Billing; the sheet stays
    await page.keyboard.press('Escape');
    await expect(sheet.locator('#partySuggest-dues')).toBeHidden();
    await expect(sheet).toBeVisible();
    await page.keyboard.press('ArrowDown');
    await suggestion.click();
    await expect(sheet.locator('#addDueParty')).toHaveValue(party);
    await sheet.locator('[data-dismiss]').click();
    await expect(sheet).toHaveCount(0);

    // On Dues › Sales with its tag and note
    await page.waitForFunction((name) => [...document.querySelectorAll('#dueAgingParties .aging-party')].some(r => r.textContent.includes(name)), party);
    await page.evaluate((name) => window.app.outstanding.showParty('sale', name), party);
    const row = page.locator('#dueList [data-history-item]').filter({ hasText: party });
    await expect(row.locator('.added-due-chip')).toHaveText('Due added');
    await expect(row.locator('.added-due-note')).toHaveText('advance for wheat · Cash');
    await shot(page, 'dues-page-added', row);

    // Today: under Dues today, Added today; never in History
    await showTab(page, 'day');
    await expect(page.locator('#todayAddedDues')).toContainText(party);
    if (process.env.DUES_SHOTS) {
        if (await page.locator('#todayDuesToggle').getAttribute('aria-expanded') !== 'true') await page.click('#todayDuesToggle');
        await shot(page, 'today-added-dues', page.locator('#todayAddedDues'));
    }
    await showTab(page, 'history');
    await page.waitForTimeout(500);
    expect(await page.locator('#history').innerText()).not.toContain(party);

    // The next purchase from them: ₹300 of goods, ₹100 in cash, the rest adjusted from the advance
    await showTab(page, 'billing');
    await page.click('#purchaseModeBtn');
    const rice = await page.evaluate(() => [...document.querySelectorAll('#billItem option')].find(o => /Rice/.test(o.textContent))?.value);
    await page.selectOption('#billItem', rice);
    await page.fill('#billRate', '30');
    await page.fill('#newWeight', '10');
    await page.click('#purchaseSection [data-add-line]');
    await expect(page.locator('#amountPayable')).toHaveText('300');
    await page.fill('#customerName', party);
    await page.fill('#cashPayment', '100');
    await page.locator('#cashPayment').dispatchEvent('input');
    const adjust = page.locator('#purchaseAdvanceAdjust');
    await expect(adjust).toBeVisible({ timeout: 15000 });
    await expect(adjust).toContainText('Adjust ₹200 advance');
    await expect(page.locator('#advanceAdjust')).not.toBeChecked();
    await page.check('#advanceAdjust');
    await expect(page.locator('#dueAmount')).toHaveValue('200');
    await expect(page.locator('#advanceAdjustHint')).toHaveText('₹200 of this bill\'s due is settled from the advance when saved.');
    await shot(page, 'purchase-adjust-advance', page.locator('#purchaseAdvanceAdjust'));
    await clickAfterTyping(page, '#saveBillBtn');
    await page.waitForTimeout(300);
    await confirmModalIfOpen(page);
    await expectToast(page, /₹200 adjusted from the advance/);

    const bill = (await listDocs('dev_purchases')).find(d => d.customerName === party);
    expect(bill.payment).toMatchObject({ cash: 100, online: 0, due: 0, adjusted: 200 });
    expect(bill.payments.map(p => [p.kind, p.amount, p.cash, p.online])).toEqual([['adjust', 200, 0, 0]]);
    const after = (await listDocs('dev_retailSales')).find(d => d.customerName === party);
    expect(after.payment).toMatchObject({ due: 0, adjusted: 200, cash: 0, online: 0 });

    // The party's ledger nets the advance against the bill: closing ₹0
    await page.evaluate((name) => window.app.statements.selectParty(name.trim().toLowerCase(), 'supplier', 'due', null), party);
    await showTab(page, 'statements-party');
    const ledger = page.locator('.st-ledger');
    await expect(ledger).toContainText('Due added');
    await expect(ledger).toContainText('Adjusted from advance');
    await expect(ledger).toContainText('advance for wheat');
    await shot(page, 'party-ledger-advance', ledger);
    expect(problems.pageErrors).toEqual([]);
});
