/**
 * The party card lines up with the line card (owner, 24 Dec): the name field's left and right edges are the
 * Item field's and the line card's inner edges, on every form; from 600 px Customer and Phone share one row.
 *
 * Bills' WhatsApp ticks (D-126, D-129) in the browser: the customer's is always beside Phone, dim until the
 * field holds a valid 10-digit mobile number (not a UPI ID or other text), on a phone under the 🎙; the
 * group's is beside Save with the name from Settings. Save to contacts never shows on the web.
 */
const { test, expect, login, showTab } = require('./support/app');

test('web: the customer tick waits for a mobile number; the group tick carries its name (D-126, D-129)', async ({ page, problems }) => {
    await login(page, 'owner');
    await showTab(page, 'billing');
    await page.click('#purchaseModeBtn');
    const wa = page.locator('#customerPhoneSendWa');
    const tick = page.locator('#purchaseSection .bill-wa-tick');
    const group = page.locator('#customerPhoneSendGroup');
    await expect(tick).toBeVisible();
    await expect(tick).toHaveClass(/is-idle/);
    await expect(wa).not.toBeChecked();
    await expect(group).not.toBeChecked();
    if (page.viewportSize().width < 600) {
        const box = (sel) => page.$eval(sel, (el) => { const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, bottom: r.bottom, width: r.width }; });
        const [t, phone] = [await box('#purchaseSection .bill-wa-tick'), await box('#customerPhone')];
        expect(Math.abs(t.top - phone.top), 'beside Phone').toBeLessThanOrEqual(1);
        const mic = page.locator('#voiceMicPurchase');
        if (await mic.isVisible()) {
            const m = await box('#voiceMicPurchase');
            expect(Math.abs(t.left - m.left), 'under the mic').toBeLessThanOrEqual(1);
            expect(t.top).toBeGreaterThanOrEqual(m.bottom);
        }
    }

    await page.fill('#customerPhone', '+91 98765-43210');
    await expect(tick).not.toHaveClass(/is-idle/);
    await expect(page.locator('#customerPhoneSendTicks')).toBeHidden();
    await expect(page.locator('#customerPhoneSaveContact')).toBeHidden();
    await page.fill('#customerPhone', 'ramesh@okaxis');
    await expect(tick).toHaveClass(/is-idle/);
    await page.fill('#customerPhone', '9876543210');

    // Ticked once, both are remembered on this phone for the next bill
    await wa.check();
    await group.check();
    expect(await page.evaluate(() => [localStorage.getItem('bahi.sendWhatsApp'), localStorage.getItem('bahi.sendWaGroup')])).toEqual(['1', '1']);

    await showTab(page, 'settings-billing');
    await page.fill('#settingWaGroup', 'Ghar');
    await page.press('#settingWaGroup', 'Tab');
    await showTab(page, 'billing');
    await expect(page.locator('#purchaseSection [data-wa-group-name]')).toHaveText('Ghar');
    expect(problems.pageErrors).toEqual([]);
});

test('the party card lines up with the line card; Customer and Phone on one row from 600 px', async ({ page, problems }) => {
    await login(page, 'owner');
    const edges = (sel) => page.$eval(sel, (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top }; });
    const check = async (name, phone, item) => {
        await expect(page.locator(name)).toBeVisible();
        const [n, p, i] = [await edges(name), await edges(phone), await edges(item)];
        const card = await page.$eval(item, (el) => { const r = el.closest('.bill-line-form').getBoundingClientRect(); const cs = getComputedStyle(el.closest('.bill-line-form')); return r.right - parseFloat(cs.paddingRight) - parseFloat(cs.borderRightWidth); });
        expect(Math.abs(n.left - i.left), `${name} left edge = ${item}`).toBeLessThanOrEqual(1);
        // The row ends at the card's inner edge: Phone, or the 🎙 after it when Voice billing shows it
        const right = await page.$eval(phone, (el) => Math.max(...[...el.closest('.bill-head').children].filter(c => c.offsetParent && !c.matches('.bill-phone-hint, .bill-phone-match, .bill-send-ticks')).map(c => c.getBoundingClientRect().right)));
        expect(Math.abs(right - card), `${phone} row's right edge = the line card's inner edge`).toBeLessThanOrEqual(1);
        const wide = page.viewportSize().width >= 600;
        if (wide) expect(Math.abs(n.top - p.top), 'one row').toBeLessThanOrEqual(1);
        else expect(p.top, 'stacked').toBeGreaterThan(n.top + 20);
    };
    await showTab(page, 'billing');
    await page.click('#purchaseModeBtn');
    // Laid out once the page has settled (a page put in on first visit, fonts)
    await expect(() => check('#customerName', '#customerPhone', '#billItem')).toPass({ timeout: 10000 });
    // The name suggestions open across the whole card from 600 px, not only the narrower name field
    await page.locator('#customerName').pressSequentially('Befor');
    const list = page.locator('#purchaseSection .party-suggest');
    await expect(list).toBeVisible();
    const [lb, head, nameLeft] = await page.evaluate(() => {
        const l = document.querySelector('#purchaseSection .party-suggest').getBoundingClientRect();
        const h = document.querySelector('#purchaseSection .bill-head');
        const cs = getComputedStyle(h);
        const inner = h.getBoundingClientRect().width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - parseFloat(cs.borderLeftWidth) - parseFloat(cs.borderRightWidth);
        const field = document.querySelector('#purchaseSection .bill-party').getBoundingClientRect();
        // From 600 px the card's whole width; on a phone the name field's, as before
        return [{ left: l.left, width: l.width }, window.innerWidth >= 600 ? inner : field.width, field.left];
    });
    expect(Math.abs(lb.left - nameLeft)).toBeLessThanOrEqual(1);
    expect(Math.abs(lb.width - head)).toBeLessThanOrEqual(1);
    await page.keyboard.press('Escape');
    await page.fill('#customerName', '');
    await page.click('#saleModeBtn');
    await expect(() => check('#saleCustomerName', '#saleCustomerPhone', '#saleItem')).toPass({ timeout: 10000 });
    await showTab(page, 'wholesale-sales');
    await expect(() => check('#wholesaleCustomerName', '#wholesaleCustomerPhone', '#sellItem')).toPass({ timeout: 10000 });
    expect(problems.pageErrors).toEqual([]);
});
