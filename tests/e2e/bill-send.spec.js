/**
 * The party card lines up with the line card (owner, 24 Dec): the name field's left and right edges are the
 * Item field's and the line card's inner edges, on every form; from 600 px Customer and Phone share one row.
 *
 * Bills' after-save sends (D-126, D-129, D-131, D-133) in the browser: the customer's WhatsApp toggle at the end
 * of the Phone row, under the 🎤 on a phone (same x and size) and in the row after Phone on a wide screen;
 * always shown, enabled only for a valid 10-digit mobile number (not a UPI ID or other text), one tap ON /
 * OFF; ON, the saved bill's picture is shared after Save. The tick row under Customer | Phone holds
 * "WhatsApp to group (name)" only with a group name set in Settings (Save to contacts never shows on the
 * web); with none of them it takes no room. The action bar is the total, WhatsApp (Share draft), Save and Print.
 */
const { test, expect, login, showTab, confirmModalIfOpen, clickAfterTyping } = require('./support/app');
const { listDocs, deleteAll } = require('./support/emulator');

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
    const wa = document.getElementById('customerPhoneSendWa');
    const box = (el) => { const b = r(el); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, width: b.width, height: b.height }; };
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
        mic: mic && !mic.hidden ? box(mic) : null,
        wa: { ...box(wa), shown: !!wa.offsetParent, enabled: wa.getAttribute('aria-disabled') !== 'true', on: wa.getAttribute('aria-pressed') === 'true' },
        phone: { left: phone.left, right: phone.right, top: phone.top, bottom: phone.bottom },
        nameInput: { height: nameInput.height, top: nameInput.top },
        bar: controls.map(c => ({ cls: c.className, height: r(c).height, label: c.getAttribute('aria-label') || c.title || c.textContent.trim() }))
    };
});

/** The toggle sits under the 🎤 on a phone (same x, same size) and after Phone in the fields' row on a wide screen. */
const expectWaPlace = (l, width) => {
    expect(l.wa.shown, 'the toggle is always shown').toBe(true);
    expect(l.wa.height).toBeGreaterThanOrEqual(44);
    expect(l.wa.width).toBeGreaterThanOrEqual(44);
    expect(Math.abs(l.wa.width - l.mic.width), 'as wide as the mic').toBeLessThanOrEqual(1);
    expect(Math.abs(l.wa.height - l.mic.height), 'as tall as the mic').toBeLessThanOrEqual(1);
    expect(Math.abs(l.wa.top - l.phone.top), 'level with Phone').toBeLessThanOrEqual(1);
    if (width < 600) {
        expect(Math.abs(l.wa.left - l.mic.left), 'under the mic: same x').toBeLessThanOrEqual(1);
        expect(l.wa.top, 'under the mic').toBeGreaterThanOrEqual(l.mic.bottom);
    } else {
        expect(Math.abs(l.wa.top - l.mic.top), 'in the fields\' row').toBeLessThanOrEqual(1);
        expect(l.wa.left, 'after Phone').toBeGreaterThanOrEqual(l.phone.right);
        expect(l.mic.left, 'before the mic').toBeGreaterThanOrEqual(l.wa.right);
    }
};

for (const width of [360, 460, 1300]) {
    test(`web at ${width} px: the WhatsApp toggle at the end of the Phone row, greyed until a mobile number, one tap ON / OFF; no empty band; the action bar (D-131, D-133)`, async ({ page, problems }) => {
        await page.setViewportSize({ width, height: 900 });
        await page.addInitScript(() => { if (!sessionStorage.getItem('e2e.voice')) { sessionStorage.setItem('e2e.voice', '1'); localStorage.setItem('aadhat.voiceBilling', '1'); } });
        await login(page, 'owner');
        await showTab(page, 'billing');
        await page.click('#purchaseModeBtn');
        await page.fill('#customerPhone', '');
        await page.press('#customerPhone', 'Tab');
        const wa = page.locator('#customerPhoneSendWa');

        // No number: the toggle is there, greyed and off; the tick row takes no room and the card ends with its fields
        await expect.poll(async () => (await partyLayout(page)).rowHidden).toBe(true);
        let l = await partyLayout(page);
        expect(l.rowHeight).toBe(0);
        expect(Math.abs(l.band), 'no empty band under the fields').toBeLessThanOrEqual(1);
        expect([l.wa.enabled, l.wa.on]).toEqual([false, false]);
        expectWaPlace(l, width);
        await expect(wa).toHaveAccessibleName('Send bill to customer on WhatsApp');
        // A tap says why and changes nothing (aria-disabled: still tappable, so force past Playwright's enabled check)
        await wa.click({ force: true });
        await expect(page.locator('#toast')).toContainText('Enter a mobile number first');
        await expect(wa).toHaveAttribute('aria-pressed', 'false');
        // The 🎙 is as tall as the name box and level with it
        expect(Math.abs(l.mic.height - l.nameInput.height)).toBeLessThanOrEqual(1);
        expect(Math.abs(l.mic.top - l.nameInput.top)).toBeLessThanOrEqual(1);
        // Total | WhatsApp | Save | Print, each at least 44 px tall
        expect(l.bar.map(c => c.cls.split(' ').find(k => ['bill-bar-total', 'bill-share', 'bill-save', 'bill-print'].includes(k)))).toEqual(['bill-bar-total', 'bill-share', 'bill-save', 'bill-print']);
        l.bar.slice(1).forEach(c => expect(c.height, c.label).toBeGreaterThanOrEqual(44));
        await expect(page.locator('#purchaseSection .bill-actions .bill-share')).toHaveAccessibleName('Share draft (not saved)');

        // A short number or a UPI ID: still greyed, nothing in the tick row
        for (const value of ['98765', 'ramesh@okaxis']) {
            await page.fill('#customerPhone', value);
            await expect(wa).toHaveAttribute('aria-disabled', 'true');
            await expect(page.locator('#customerPhoneSendTicks')).toBeHidden();
        }

        // A mobile number: enabled where it was (nothing moves), one tap ON, one tap OFF
        await page.fill('#customerPhone', '+91 98765-43210');
        await expect(wa).toHaveAttribute('aria-disabled', 'false');
        await expect(page.locator('#customerPhoneSaveContact')).toBeHidden();
        const before = l;
        l = await partyLayout(page);
        expect(Math.abs(l.wa.left - before.wa.left) + Math.abs(l.wa.top - before.wa.top), 'the toggle did not move').toBeLessThanOrEqual(1);
        expect(l.rowHidden).toBe(true);
        expect(Math.abs(l.band)).toBeLessThanOrEqual(1);
        await wa.click();
        await expect(wa).toHaveAttribute('aria-pressed', 'true');
        await expect(page.locator('#toast')).toContainText('Will send on WhatsApp after save');
        await expect(page.locator('#customerPhoneSendWa .bill-wa-check')).toBeVisible();
        await wa.click();
        await expect(wa).toHaveAttribute('aria-pressed', 'false');
        await expect(page.locator('#toast')).toContainText("Won't send on WhatsApp");
        await expect(page.locator('#customerPhoneSendWa .bill-wa-check')).toBeHidden();
        expectWaPlace(await partyLayout(page), width);
        expect(problems.pageErrors).toEqual([]);
    });
}

test('web: the toggle ON sends the saved bill\'s picture after Save; OFF sends nothing (D-133)', async ({ page, problems }, testInfo) => {
    await deleteAll('dev_autoSaves');
    const optionValue = (sel, name) => page.$eval(sel, (el, n) => [...el.options].find(o => o.textContent.includes(n))?.value, name);
    await login(page, 'owner');
    await showTab(page, 'billing');
    await page.click('#purchaseModeBtn');
    await page.evaluate(() => {
        window.__shared = [];
        navigator.canShare = () => true;
        navigator.share = async (data) => { window.__shared.push({ files: (data.files || []).map(f => f.type), text: data.text || '' }); };
    });
    const saveOne = async (customer, on) => {
        await page.selectOption('#billItem', await optionValue('#billItem', 'Wheat'));
        await page.fill('#billRate', '26');
        await page.fill('#newWeight', '20');
        await page.click('#purchaseSection [data-add-line]');
        await page.fill('#customerName', customer);
        await page.fill('#customerPhone', '9876543210');
        await page.press('#customerPhone', 'Tab');
        const wa = page.locator('#customerPhoneSendWa');
        await expect(wa).toHaveAttribute('aria-disabled', 'false');
        if ((await wa.getAttribute('aria-pressed') === 'true') !== on) await wa.click();
        await expect(wa).toHaveAttribute('aria-pressed', String(on));
        await page.fill('#onlinePayment', '520');
        await clickAfterTyping(page, '#saveBillBtn');
        await page.waitForTimeout(300);
        await confirmModalIfOpen(page);
        await expect.poll(async () => (await listDocs('dev_purchases')).some(d => d.customerName === customer), { timeout: 15000 }).toBe(true);
    };
    await saveOne(`WA off ${testInfo.project.name} ${Date.now()}`, false);
    await page.waitForTimeout(1500);
    expect(await page.evaluate(() => window.__shared.length), 'OFF: nothing shared').toBe(0);
    await saveOne(`WA on ${testInfo.project.name} ${Date.now()}`, true);
    await expect.poll(() => page.evaluate(() => window.__shared.length), { timeout: 15000 }).toBe(1);
    // The picture only, no text (D-129)
    expect(await page.evaluate(() => window.__shared[0])).toEqual({ files: ['image/png'], text: '' });
    await deleteAll('dev_autoSaves');
    expect(problems.pageErrors).toEqual([]);
});

test('web: the group tick needs a name in Settings; both choices are remembered (D-126, D-129, D-131, D-133)', async ({ page, problems }) => {
    await login(page, 'owner');
    await showTab(page, 'billing');
    await page.click('#purchaseModeBtn');
    const wa = page.locator('#customerPhoneSendWa');
    const group = page.locator('#customerPhoneSendGroup');
    await page.fill('#customerPhone', '9876543210');
    await expect(wa).toHaveAttribute('aria-disabled', 'false');
    await expect(wa).toHaveAttribute('aria-pressed', 'false');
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
    expect(tops).toHaveLength(1);

    // Switched on once, both are remembered on this phone for the next bill
    await wa.click();
    await expect(wa).toHaveAttribute('aria-pressed', 'true');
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
        // The row ends at the card's inner edge: the WhatsApp toggle (D-133), or the 🎙 after it when Voice billing shows it
        const right = await page.$eval(phone, (el) => Math.max(...[...el.closest('.bill-head').children].filter(c => c.offsetParent && !c.matches('.bill-phone-hint, .bill-phone-match, .bill-send-ticks')).map(c => c.getBoundingClientRect().right)));
        expect(Math.abs(right - card), `${phone} row's right edge = the line card's inner edge`).toBeLessThanOrEqual(1);
        // Every form: the toggle right after Phone, level with it
        const wa = await edges(`${phone}SendWa`);
        expect(Math.abs(wa.top - p.top), `${phone}SendWa level with Phone`).toBeLessThanOrEqual(1);
        expect(wa.left, `${phone}SendWa after Phone`).toBeGreaterThan(p.left);
        const wide = page.viewportSize().width >= 600;
        if (wide) expect(Math.abs(n.top - p.top), 'one row').toBeLessThanOrEqual(1);
        else {
            expect(p.top, 'stacked').toBeGreaterThan(n.top + 20);
            expect(Math.abs(wa.right - card), 'the toggle ends the Phone row').toBeLessThanOrEqual(1);
        }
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
