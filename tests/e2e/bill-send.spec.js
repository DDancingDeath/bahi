/**
 * Bills' Send on WhatsApp / Save to contacts ticks (D-126) in the browser: the WhatsApp tick shows only
 * while the Phone field holds a valid 10-digit mobile number (not a UPI ID or other text), and Save to
 * contacts never shows on the web (no contacts API there).
 */
const { test, expect, login, showTab } = require('./support/app');

test('web: the WhatsApp tick follows the Phone field; Save to contacts stays hidden (D-126)', async ({ page, problems }) => {
    await login(page, 'owner');
    await showTab(page, 'billing');
    await page.click('#purchaseModeBtn');
    const row = page.locator('#customerPhoneSendTicks');
    const wa = page.locator('#customerPhoneSendWa');
    const contact = page.locator('#customerPhoneSaveContact');
    await expect(row).toBeHidden();

    await page.fill('#customerPhone', '+91 98765-43210');
    await expect(wa).toBeVisible();
    await expect(wa).not.toBeChecked();
    await expect(contact).toBeHidden();

    await page.fill('#customerPhone', 'ramesh@okaxis');
    await expect(row).toBeHidden();
    await page.fill('#customerPhone', '98765');
    await page.press('#customerPhone', 'Tab');
    await expect(row).toBeHidden();

    // Ticked once, it is remembered on this phone for the next bill
    await page.fill('#customerPhone', '9876543210');
    await wa.check();
    expect(await page.evaluate(() => localStorage.getItem('bahi.sendWhatsApp'))).toBe('1');
    await expect(contact).toBeHidden();
    expect(problems.pageErrors).toEqual([]);
});
