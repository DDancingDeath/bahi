/**
 * The party card lines up with the line card (owner, 24 Dec): the name field's left and right edges are the
 * Item field's and the line card's inner edges, on every form; from 600 px Customer and Phone share one row.
 *
 * Bills' after-save ticks (D-126, D-129, D-131) in the browser: one row under Customer | Phone, from the
 * fields' left edge: "WhatsApp to customer" only for a valid 10-digit mobile number (not a UPI ID or other
 * text), "WhatsApp to group (name)" only with a group name set in Settings; Save to contacts never shows
 * on the web. With none of them the row takes no room. The action bar is the total, WhatsApp (Share
 * draft), Save and Print.
 */
const { test, expect, login, showTab } = require('./support/app');

/** The party card's layout at the width set: what it measures, for one assertion each. */
const partyLayout = (page) => page.evaluate(() => {
    const r = (el) => el.getBoundingClientRect();
    const head = document.querySelector('#purchaseSection .bill-head');
    const cs = getComputedStyle(head);
    const inner = r(head).bottom - parseFloat(cs.paddingBottom) - parseFloat(cs.borderBottomWidth);
    const shown = [...head.children].filter(c => c.offsetParent && r(c).height > 0);
    const name = r(document.getElementById('customerName').closest('.field-float'));
    const phone = r(document.getElementById('customerPhone').closest('.field-float'));
    const nameInput = r(document.getElementById('customerName'));
    const mic = document.getElementById('voiceMicPurchase');
    const row = document.getElementById('customerPhoneSendTicks');
    const ticks = [...row.querySelectorAll('label')].filter(l => !l.hidden).map(l => ({ left: r(l).left, top: r(l).top, height: r(l).height, text: l.textContent.replace(/\s+/g, ' ').trim() }));
    const bar = document.querySelector('#purchaseSection .bill-actions');
    const controls = [...bar.children].filter(c => c.offsetParent);
    return {
        band: inner - Math.max(...shown.map(c => r(c).bottom)),
        rowHidden: row.hidden || row.offsetParent === null,
        rowHeight: r(row).height,
        rowTop: r(row).top,
        fieldsLeft: name.left,
        fieldsBottom: Math.max(name.bottom, phone.bottom),
        ticks,
        mic: mic && !mic.hidden ? { height: r(mic).height, top: r(mic).top } : null,
        nameInput: { height: nameInput.height, top: nameInput.top },
        bar: controls.map(c => ({ cls: c.className, height: r(c).height, label: c.getAttribute('aria-label') || c.title || c.textContent.trim() }))
    };
});

for (const width of [360, 460, 1300]) {
    test(`web at ${width} px: the tick row under Customer | Phone, each tick only when it applies, no empty band; the action bar (D-131)`, async ({ page, problems }) => {
        await page.setViewportSize({ width, height: 900 });
        await page.addInitScript(() => { if (!sessionStorage.getItem('e2e.voice')) { sessionStorage.setItem('e2e.voice', '1'); localStorage.setItem('aadhat.voiceBilling', '1'); } });
        await login(page, 'owner');
        await showTab(page, 'billing');
        await page.click('#purchaseModeBtn');
        await page.fill('#customerPhone', '');
        await page.press('#customerPhone', 'Tab');

        // Nothing applies: the row takes no room and the card ends with its fields
        await expect.poll(async () => (await partyLayout(page)).rowHidden).toBe(true);
        let l = await partyLayout(page);
        expect(l.rowHeight).toBe(0);
        expect(Math.abs(l.band), 'no empty band under the fields').toBeLessThanOrEqual(1);
        // The 🎙 is as tall as the name box and level with it
        if (l.mic) {
            expect(Math.abs(l.mic.height - l.nameInput.height)).toBeLessThanOrEqual(1);
            expect(Math.abs(l.mic.top - l.nameInput.top)).toBeLessThanOrEqual(1);
        }
        // Total | WhatsApp | Save | Print, each at least 44 px tall
        expect(l.bar.map(c => c.cls.split(' ').find(k => ['bill-bar-total', 'bill-share', 'bill-save', 'bill-print'].includes(k)))).toEqual(['bill-bar-total', 'bill-share', 'bill-save', 'bill-print']);
        l.bar.slice(1).forEach(c => expect(c.height, c.label).toBeGreaterThanOrEqual(44));
        await expect(page.locator('#purchaseSection .bill-actions .bill-share')).toHaveAccessibleName('Share draft (not saved)');

        // A short number or a UPI ID: still nothing
        for (const value of ['98765', 'ramesh@okaxis']) {
            await page.fill('#customerPhone', value);
            await expect(page.locator('#customerPhoneSendTicks')).toBeHidden();
        }

        // A mobile number: "WhatsApp to customer", from the fields' left edge, under them
        await page.fill('#customerPhone', '+91 98765-43210');
        await expect(page.locator('#customerPhoneSendWa')).toBeVisible();
        await expect(page.locator('#customerPhoneSaveContact')).toBeHidden();
        l = await partyLayout(page);
        expect(l.ticks.map(t => t.text)).toEqual(['WhatsApp to customer']);
        expect(Math.abs(l.ticks[0].left - l.fieldsLeft), 'aligned with the fields').toBeLessThanOrEqual(1);
        expect(l.rowTop).toBeGreaterThanOrEqual(l.fieldsBottom);
        expect(l.ticks[0].height).toBeGreaterThanOrEqual(44);
        expect(Math.abs(l.band)).toBeLessThanOrEqual(1);
        expect(problems.pageErrors).toEqual([]);
    });
}

test('web: the group tick needs a name in Settings; both choices are remembered (D-126, D-129, D-131)', async ({ page, problems }) => {
    await login(page, 'owner');
    await showTab(page, 'billing');
    await page.click('#purchaseModeBtn');
    const wa = page.locator('#customerPhoneSendWa');
    const group = page.locator('#customerPhoneSendGroup');
    await page.fill('#customerPhone', '9876543210');
    await expect(wa).toBeVisible();
    await expect(wa).not.toBeChecked();
    await expect(group).toBeHidden();

    // Typed again if the card was still drawing its saved name over it (opening Settings draws it once)
    const setGroup = async (from, to) => {
        await showTab(page, 'settings-billing');
        await expect(page.locator('#settingWaGroup')).toHaveValue(from);
        await expect(async () => {
            await page.fill('#settingWaGroup', to);
            await page.press('#settingWaGroup', 'Tab');
            expect(await page.evaluate(() => localStorage.getItem('bahi.waGroupName'))).toBe(to);
        }).toPass({ timeout: 10000 });
        await showTab(page, 'billing');
    };
    await setGroup('', 'Ghar');
    await expect(group).toBeVisible();
    await expect(group).not.toBeChecked();
    await expect(page.locator('#customerPhoneSendTicks')).toContainText('WhatsApp to group (Ghar)');
    const tops = await page.$$eval('#customerPhoneSendTicks > label:not([hidden])', (ls) => ls.map(l => Math.round(l.getBoundingClientRect().top)));
    expect(tops).toHaveLength(2);

    // Ticked once, both are remembered on this phone for the next bill
    await wa.check();
    await group.check();
    expect(await page.evaluate(() => [localStorage.getItem('bahi.sendWhatsApp'), localStorage.getItem('bahi.sendWaGroup')])).toEqual(['1', '1']);

    // No name: no group tick, also with no number
    await page.fill('#customerPhone', '');
    await expect(page.locator('#customerPhoneSendTicks')).toContainText('WhatsApp to group (Ghar)');
    await setGroup('Ghar', '');
    await expect(group).toBeHidden();
    await expect(page.locator('#customerPhoneSendTicks')).toBeHidden();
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
