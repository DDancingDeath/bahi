/** Due-screen steps shared by the payment specs: a credit sale, its Due row, a payment typed and recorded in its Receive or clear sheet (D-109). */
const { expect, showTab, expectToast, confirmModalIfOpen, clickAfterTyping } = require('./app');
const { listDocs } = require('./emulator');

async function creditSale(page, customer) {
    await showTab(page, 'billing');
    await page.click('#saleModeBtn');
    const rice = await page.evaluate(() => [...document.querySelectorAll('#saleItem option')].find(o => /Rice/.test(o.textContent))?.value);
    await page.selectOption('#saleItem', rice);
    await page.fill('#saleRate', '36');
    await page.fill('#saleWeight', '10');
    await page.click('#saleSection [data-add-weight]');
    await page.click('#saleSection [data-add-line]');
    await expect(page.locator('#saleTotal')).toHaveText('360');
    await page.fill('#saleCustomerName', customer);
    await page.check('#saleDueCheckbox');
    await clickAfterTyping(page, '#saveSaleBtn');
    await page.waitForTimeout(300);
    await confirmModalIfOpen(page);
    await expectToast(page, /Sale completed successfully/);
    return (await listDocs('dev_retailSales')).find(d => d.customerName === customer);
}

/** The bill card's "Receive or clear" button on Dues (D-109). */
const billButton = (id) => `#dueList [data-clear-open][data-onclick*="'${id}'"]`;

async function openDueRow(page, id) {
    await showTab(page, 'due');
    await page.click('#due .filter-sale');
    await page.waitForFunction((sel) => !!document.querySelector(sel), billButton(id), { timeout: 30000 });
}

/**
 * Opens a bill's Receive or clear sheet from its card (folded under the party rows, U-19, so pressed from script;
 * rows redraw whenever the bill lists change, the sheet does not).
 */
async function openBillSheet(page, id) {
    await page.waitForFunction((sel) => !!document.querySelector(sel), billButton(id), { timeout: 30000 });
    await page.evaluate((sel) => document.querySelector(sel).click(), billButton(id));
    await expect(page.locator('#modalMessage .due-clear')).toBeVisible();
}

/** Receive payment on one bill: the amount in cash, recorded. */
async function record(page, id, amount) {
    await page.evaluate(() => { document.getElementById('toast').textContent = ''; });
    await openBillSheet(page, id);
    await page.fill('#ppAmount', String(amount));
    await page.check('#modalMessage input[name="partyPayMethod"][value="cash"]');
    await page.click('#modalConfirm');
}

module.exports = { creditSale, openDueRow, openBillSheet, record, billButton };
