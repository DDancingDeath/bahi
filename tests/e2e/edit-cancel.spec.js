/**
 * Leaving an edit without saving (owner, 16 Dec 2026): History › bill › Edit, then Cancel edit or Clear,
 * ends the edit and leaves an empty new bill of the same kind (no "Editing" notice, nothing saved over the
 * bill, no unsaved edit offered after a reload). Purchase, retail sale and wholesale. An edit belongs to its own form:
 * the other form's Save never saves it (parity review).
 */
const { test, expect, isReady, login, showTab, expectToast } = require('./support/app');
const { USERS, commit, getDoc, deleteDocs } = require('./support/emulator');

const DAY = 86400000;
const wheat = { itemId: 'itm_wheat', name: 'Wheat', qty: 10, rate: 22, total: 220, weights: [10] };
const bill = (id, billNumber, customerName, extra = {}) => {
    const t = Date.now() - DAY;
    return {
        id, billNumber, timestamp: t, date: new Date(t).toISOString(), items: [wheat], customerName,
        billTotal: 220, grandTotal: 220, amountPayable: 220, totalPackets: 1, laborCharges: 0,
        cashPayment: 220, onlinePayment: 0, dueAmount: 0, payment: { cash: 220, online: 0, due: 0, total: 220 },
        userId: USERS.owner.uid, userName: 'Owner', clientVersion: 3, openDue: false, ...extra
    };
};

/** History › the bill (searched by number) › Edit. */
async function openEdit(page, filter, billNumber) {
    await showTab(page, 'history');
    await page.click(`#history .filter-${filter}`);
    await page.fill('#historySearch', billNumber);
    await page.dispatchEvent('#historySearch', 'input');
    const row = page.locator('#historyList .bill-row__link').first();
    await expect(row).toBeVisible();
    await row.click();
    await page.click('#billEditBtn');
}

for (const kind of ['purchase', 'retail']) {
    const sale = kind === 'retail';
    const ids = sale
        ? { form: '#saleSection', name: '#saleCustomerName', lines: '#saleTable tbody tr:not(:has(td.empty))', no: '#saleBillNo', date: '#saleDate', collection: 'dev_retailSales' }
        : { form: '#purchaseSection', name: '#customerName', lines: '#billTable tbody tr:not(:has(td.empty))', no: '#purchaseBillNo', date: '#billDate', collection: 'dev_purchases' };

    test(`${kind}: Cancel edit and Clear leave the edit; the form is a new bill again`, async ({ page, problems }, testInfo) => {
        const id = `cancel_${kind}_${testInfo.project.name}`;
        const number = `${sale ? 'S' : 'P'}CANCEL-${testInfo.project.name.toUpperCase()}`;
        const doc = bill(id, number, 'Edit Me', sale ? { saleTotal: 220 } : { type: 'purchase', isPurchase: true });
        await commit([[ids.collection, id, doc]]);
        try {
            await login(page, 'owner');
            await openEdit(page, sale ? 'sale' : 'purchase', number);
            const notice = page.locator('#billEditNotice');
            await expect(notice).toBeVisible();
            await expect(page.locator('#billEditNoticeText')).toContainText(number);
            await expect(page.locator(ids.name)).toHaveValue('Edit Me');
            await page.fill(ids.name, 'Changed but not saved');

            // Cancel edit on the notice
            await page.click('#billCancelEditBtn');
            await expect(notice).toBeHidden();
            await expect(page.locator(ids.form)).toBeVisible();
            await expect(page.locator(ids.name)).toHaveValue('');
            await expect(page.locator(ids.lines)).toHaveCount(0);
            await expect(page.locator(ids.no)).toHaveAttribute('data-kind', 'next');
            await expect(page.locator(ids.date)).toBeEnabled();
            await expect(page.locator('#undoBar')).toContainText('Edit cancelled');
            // Leaving Billing and coming back keeps the new bill
            await showTab(page, 'day');
            await showTab(page, 'billing');
            await expect(notice).toBeHidden();
            expect((await getDoc(ids.collection, id)).customerName).toBe('Edit Me');

            // Clear on an edit: ⋯ › Clear › Clear
            await openEdit(page, sale ? 'sale' : 'purchase', number);
            await expect(notice).toBeVisible();
            await page.click('#billMenu summary');
            await page.click('#clearBillBtn');
            await expect(page.locator('.clear-bill-sheet')).toContainText('The saved bill stays as it was.');
            await page.click('.clear-bill-sheet [data-choice="clear"]');
            await expect(notice).toBeHidden();
            await expect(page.locator(ids.lines)).toHaveCount(0);

            // A reload brings back no unsaved edit, and Billing opens as a new bill
            await page.waitForTimeout(2500);
            await page.reload();
            await page.waitForFunction(isReady, null, { timeout: 60000 });
            await showTab(page, 'billing');
            await page.waitForTimeout(1000);
            await expect(page.locator('#autoSaveBanner')).toBeHidden();
            await expect(notice).toBeHidden();
            expect(await getDoc(ids.collection, id)).toMatchObject({ customerName: 'Edit Me', payment: { cash: 220, due: 0 } });
            expect(problems.pageErrors).toEqual([]);
        } finally {
            await deleteDocs(ids.collection, [id]);
        }
    });
}

test('wholesale: Cancel edit leaves the edit; the form is empty', async ({ page, problems }, testInfo) => {
    const id = `cancel_wholesale_${testInfo.project.name}`;
    const number = `WCANCEL-${testInfo.project.name.toUpperCase()}`;
    await commit([['dev_wholesaleSales', id, bill(id, number, 'Edit Me Wholesale', { total: 220, expenses: 0 })]]);
    try {
        await login(page, 'owner');
        await openEdit(page, 'sale', number);
        const notice = page.locator('#wholesaleEditNotice');
        await expect(notice).toBeVisible();
        await expect(page.locator('#wholesaleCustomerName')).toHaveValue('Edit Me Wholesale');
        await notice.locator('button').click();
        await expect(notice).toBeHidden();
        await expect(page.locator('#wholesaleCustomerName')).toHaveValue('');
        await expect(page.locator('#wholesaleDate')).toBeEnabled();
        expect(problems.pageErrors).toEqual([]);
    } finally {
        await deleteDocs('dev_wholesaleSales', [id]);
    }
});

test('a purchase open for editing: the Retail sale form\'s Save says to finish it and saves nothing', async ({ page, problems }, testInfo) => {
    const id = `own_form_${testInfo.project.name}`;
    const number = `POWN-${testInfo.project.name.toUpperCase()}`;
    await commit([['dev_purchases', id, bill(id, number, 'Edit Me', { type: 'purchase', isPurchase: true })]]);
    try {
        await login(page, 'owner');
        await openEdit(page, 'purchase', number);
        await expect(page.locator('#billEditNotice')).toBeVisible();
        await page.fill('#customerName', 'Changed in the edit');
        // Over to the Retail sale form, and its Save
        await page.click('#saleModeBtn');
        await expect(page.locator('#saleSection')).toBeVisible();
        await page.fill('#saleCustomerName', 'A new sale');
        await page.click('#saveSaleBtn');
        await expectToast(page, new RegExp(`Purchase bill #${number} is open for editing`));
        await page.waitForTimeout(1000);
        // Nothing saved over the purchase, and no sale written under its id
        expect(await getDoc('dev_purchases', id)).toMatchObject({ customerName: 'Edit Me', payment: { cash: 220, due: 0 }, items: [expect.objectContaining({ name: 'Wheat' })] });
        expect(await getDoc('dev_retailSales', id)).toBeFalsy();
        // The edit is still open on the Purchase form, as it was
        await page.click('#purchaseModeBtn');
        await expect(page.locator('#billEditNotice')).toBeVisible();
        await expect(page.locator('#customerName')).toHaveValue('Changed in the edit');
        expect(problems.pageErrors).toEqual([]);
    } finally {
        await deleteDocs('dev_purchases', [id]);
        await deleteDocs('dev_retailSales', [id]);
    }
});