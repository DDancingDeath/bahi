/**
 * Bills' Phone field (D-123), on a phone and a desktop: a number typed with +91 and dashes is saved
 * as 10 digits on the bill (`customerPhone`, the name stays the plain name), the WhatsApp caption of
 * the saved bill ends with Pay online, the party and that number alone on its own line, and the next
 * bill for the same name gets the number filled from it.
 */
const { test, expect, login, showTab, confirmModalIfOpen, clickAfterTyping } = require('./support/app');
const { listDocs, deleteAll } = require('./support/emulator');

const optionValue = (page, select, name) => page.$eval(select, (el, n) => [...el.options].find(o => o.textContent.includes(n))?.value, name);
test.beforeEach(() => deleteAll('dev_autoSaves'));
test.afterEach(() => deleteAll('dev_autoSaves'));

test('a typed number is saved apart from the name and is the caption\'s last line; the next bill gets it (D-123)', async ({ page, problems }, testInfo) => {
    const customer = `Phone party ${testInfo.project.name} ${Date.now()}`;
    await login(page, 'owner');
    await showTab(page, 'billing');
    await page.click('#purchaseModeBtn');
    await page.selectOption('#billItem', await optionValue(page, '#billItem', 'Wheat'));
    await page.fill('#billRate', '26');
    await page.fill('#newWeight', '20');
    await page.click('#purchaseSection [data-add-line]');
    await page.fill('#customerName', customer);
    // Not a number yet: the hint when the box is left, never a block
    await page.fill('#customerPhone', '98765');
    await page.press('#customerPhone', 'Tab');
    await expect(page.locator('#customerPhoneHint')).toBeVisible();
    await page.fill('#customerPhone', '+91 98765-43210');
    await expect(page.locator('#customerPhoneHint')).toBeHidden();
    await page.fill('#onlinePayment', '300');
    await page.fill('#dueAmount', '220');
    await clickAfterTyping(page, '#saveBillBtn');
    await page.waitForTimeout(300);
    await confirmModalIfOpen(page);
    await expect.poll(async () => (await listDocs('dev_purchases')).find(d => d.customerName === customer), { timeout: 15000 })
        .toMatchObject({ customerName: customer, customerPhone: '9876543210' });

    // WhatsApp from the "Last saved" strip: the caption goes with the picture (Web Share)
    await page.evaluate(() => {
        window.__shared = [];
        navigator.canShare = () => true;
        navigator.share = async (data) => { window.__shared.push(data.text); };
    });
    await page.locator('#purchaseLastSaved').getByRole('button', { name: 'WhatsApp' }).click();
    await expect.poll(() => page.evaluate(() => window.__shared.length), { timeout: 15000 }).toBeGreaterThan(0);
    const [caption] = await page.evaluate(() => window.__shared);
    const lines = caption.split('\n');
    expect(lines).toHaveLength(4);
    expect(lines[0]).toMatch(/^Bill #P\S+ · ₹520 · Due ₹220$/);
    expect(lines.slice(1)).toEqual(['Pay online: ₹300', `Customer: ${customer}`, '9876543210']);

    // The next bill for the same name: the Phone box fills from this one (once the saved bill is in the list)
    await expect(page.locator('#customerPhone')).toHaveValue('');
    await expect(async () => {
        await page.fill('#customerName', '');
        await page.press('#customerName', 'Tab');
        await page.fill('#customerName', customer);
        await page.press('#customerName', 'Tab');
        await expect(page.locator('#customerPhone')).toHaveValue('9876543210', { timeout: 1000 });
    }).toPass({ timeout: 15000 });
    expect(problems.pageErrors).toEqual([]);
});
