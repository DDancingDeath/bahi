/** Edit an existing purchase from History (#127; ported from the e2e-edit session suite), void it (#75, #121), then delete it (OD-14). */
const { test, expect, login, showTab, expectToast, confirmModalIfOpen } = require('./support/app');
const { getDoc, listDocs } = require('./support/emulator');
const { seed } = require('./support/seed');

// The test edits and then voids its bill: start from the seed so a retry finds it as it was.
test.beforeEach(async () => {
    await seed();
});

test('edit a purchase from History keeps its money fields and records why; then delete it (void, D-082) and delete it permanently (OD-14)', async ({ page, problems }, testInfo) => {
    const id = `edit_${testInfo.project.name}`;
    const billNumber = `PEDIT-${testInfo.project.name.toUpperCase()}`;
    const newName = `After Edit ${testInfo.project.name}`;
    await login(page, 'owner');

    await showTab(page, 'history');
    await page.click('#history .filter-purchase');
    await page.fill('#historySearch', billNumber);
    await page.dispatchEvent('#historySearch', 'input');
    const header = page.locator('#historyList .bill-row__link').first();
    await expect(header).toBeVisible();
    await header.click();
    await page.click('#billEditBtn');
    await expect(page.locator('#customerName')).toHaveValue('Before Edit');

    await page.fill('#customerName', newName);
    await page.click('#saveBillBtn');
    // F53: one "Save changes" sheet: any bill-check warnings listed once above the reason (#121)
    const reason = page.locator('#reasonInput');
    await expect(reason).toBeVisible();
    await expect(page.locator('#modalTitle')).toHaveText('Save changes');
    await expect(page.locator('#modalConfirm')).toHaveText('Save changes');
    // D-102: the reason is optional; saved with none
    await expect(page.locator('label[for="reasonInput"]')).toHaveText('Reason (optional)');
    expect(await page.locator('#modalMessage .notice.warn').count()).toBeLessThanOrEqual(1);
    await page.click('#modalConfirm');
    await page.waitForTimeout(300);
    await confirmModalIfOpen(page);
    await expectToast(page, /updated successfully/i, 25000);

    const doc = await getDoc('dev_purchases', id);
    expect(doc.customerName).toBe(newName);
    expect(doc.items).toHaveLength(1);
    expect(doc.items[0]).toMatchObject({ itemId: 'itm_wheat', qty: 50, total: 1100 });
    expect(doc.payment).toMatchObject({ cash: 600, due: 500 });
    // The seeded bill's legacy dueAmount copy is dropped by the edit (#126)
    expect(doc).not.toHaveProperty('dueAmount');
    // The before/after are kept next to the bill (#121), the reason '' when none (D-102)
    expect(doc.editCount).toBe(1);
    const edit = await getDoc(`dev_purchases/${id}/edits`, '1');
    expect(edit).toMatchObject({ n: 1, reason: '', fields: { customerName: { before: 'Before Edit', after: newName } } });

    // #75: void it from History with a reason; it leaves the list and comes back greyed behind the toggle
    await showTab(page, 'history');
    await page.fill('#historySearch', billNumber);
    await page.dispatchEvent('#historySearch', 'input');
    await expect(header).toBeVisible();
    await header.click();
    await expect(page.locator('.bill-edits__count')).toHaveText(/Edited 1×/);
    await page.click('#billEditsToggle');
    await expect(page.locator('#billEditsList .bill-edit')).toHaveCount(1);
    await expect(page.locator('#billEditsList .bill-edit__reason')).toHaveCount(0);
    // D-082: Delete, with an optional reason chip and note
    await page.click('#billVoidBtn');
    await expect(page.locator('#modalTitle')).toHaveText('Delete this bill?');
    await page.click('#modalMessage [data-void-reason="Duplicate"]');
    await page.fill('#voidNoteInput', 'Entered twice');
    await page.click('#modalConfirm');
    await expectToast(page, /Bill deleted/i, 25000);
    expect(await getDoc('dev_purchases', id)).toMatchObject({ voided: true, voidReason: 'Duplicate · Entered twice', openDue: false, editCount: 1 });
    await expect(page.locator('#historyList [data-history-item]:not(.is-voided)')).toHaveCount(0);
    await page.click('#historyFilterBtn');
    await page.click('#historyVoidedToggle');
    await expect(page.locator('#historyList [data-history-item].is-voided .voided-reason')).toHaveText('Duplicate · Entered twice');

    // OD-14: only now (voided) can the owner delete it for good, with its edit records
    await page.locator('#historyList [data-history-item].is-voided .bill-row__link').first().click();
    await page.click('#billDeleteBtn');
    await page.click('#modalConfirm');
    await expectToast(page, /deleted permanently/i, 25000);
    expect(await getDoc('dev_purchases', id)).toBeNull();
    expect(await listDocs(`dev_purchases/${id}/edits`)).toEqual([]);
    // each step's audit entry landed with it (D-3)
    const audits = (await listDocs('dev_auditLogs')).filter(a => a.details?.billNumber === billNumber).map(a => a.action);
    expect(audits.sort()).toEqual(['DELETE_BILL', 'EDIT_BILL', 'VOID_BILL']);
    expect(problems.pageErrors).toEqual([]);
});
