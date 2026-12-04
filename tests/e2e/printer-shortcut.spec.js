/**
 * Billing's printer button next to the bell (Android app only: a fake Bluetooth Serial plugin stands in
 * for it here). At 390 and 360 px it sits right before the bell, is at least 44 px, and the app bar fits;
 * its dot follows the printer; a tap opens the Settings printer panel in a sheet where a saved printer
 * connects with one tap, and closing the sheet leaves the bill as it was. Without the plugin it is not shown.
 */
const { test, expect, login, showTab, settle } = require('./support/app');

function fakePlugin(page) {
    return page.addInitScript(() => {
        localStorage.setItem('printerSettings', JSON.stringify({
            enabled: true, deviceId: 'AA:BB', deviceName: 'Counter',
            printers: [{ deviceId: 'AA:BB', deviceName: 'Counter', widthMm: 58 }]
        }));
        let up = false;
        window.bluetoothSerial = {
            connect: (id, ok) => setTimeout(() => { up = true; ok(); }, 400),
            disconnect: (ok) => { up = false; ok(); },
            isConnected: (ok, fail) => (up ? ok() : fail()),
            isEnabled: (ok) => ok(),
            list: (ok) => ok([{ name: 'Counter', address: 'AA:BB' }]),
            write: (bytes, ok) => ok()
        };
    });
}

const bar = (page) => page.evaluate(() => {
    const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; };
    const shown = [...document.getElementById('appBar').children].filter(el => el.offsetParent && getComputedStyle(el).display !== 'none');
    return {
        printer: box(document.getElementById('printerShortcut')),
        ask: document.getElementById('askShortcut')?.hidden === false ? box(document.getElementById('askShortcut')) : null,
        bell: document.getElementById('notifBell').hidden ? null : box(document.getElementById('notifBell')),
        parts: shown.map(el => ({ id: el.id || el.className, ...box(el) })),
        vw: innerWidth,
        scrollWidth: document.documentElement.scrollWidth
    };
});

for (const width of [390, 360]) {
    test(`printer button next to the Ask button and the bell, and its sheet, at ${width} px`, async ({ page, problems }, testInfo) => {
        test.skip(testInfo.project.name !== 'phone', 'phone app bar');
        await fakePlugin(page);
        await page.setViewportSize({ width, height: 800 });
        await login(page, 'owner');
        await showTab(page, 'billing');
        expect(await settle(page)).toBe(true);

        await page.fill('#customerName', 'Ramesh Kumar');
        await page.fill('#billRate', '2200');
        await page.fill('#newWeight', '52.5');

        const btn = page.locator('#printerShortcut');
        await expect(btn).toBeVisible();
        await expect(btn).toHaveAttribute('data-state', 'saved');
        const got = await bar(page);
        const where = JSON.stringify(got);
        expect(got.printer.width, where).toBeGreaterThanOrEqual(44);
        expect(got.printer.height, where).toBeGreaterThanOrEqual(44);
        // Printer, then the Ask button, then the bell, each next to the other (#558 phase 3)
        const next = got.ask || got.bell;
        if (next) {
            expect(got.printer.right, where).toBeLessThanOrEqual(next.left + 1);
            expect(next.left - got.printer.right, where).toBeLessThanOrEqual(16);
        }
        if (got.ask && got.bell) {
            expect(got.ask.right, where).toBeLessThanOrEqual(got.bell.left + 1);
            expect(got.bell.left - got.ask.right, where).toBeLessThanOrEqual(16);
            expect(got.ask.width, where).toBeGreaterThanOrEqual(44);
        }
        for (const p of got.parts) expect(p.right, `${p.id} inside the bar (${where})`).toBeLessThanOrEqual(got.vw + 0.5);
        const sorted = [...got.parts].sort((a, b) => a.left - b.left);
        for (let i = 1; i < sorted.length; i++) expect(sorted[i].left, `no overlap (${where})`).toBeGreaterThanOrEqual(sorted[i - 1].right - 0.5);
        expect(got.scrollWidth, where).toBeLessThanOrEqual(got.vw);

        await btn.click();
        const sheet = page.locator('#printerSheet');
        await expect(sheet).toHaveClass(/active/);
        await expect(page.locator('#printerSheetBody #printerPanel')).toBeVisible();
        // Status on one row (dot, "Not connected · name", Connect); a saved printer's name on one line, its controls in one row
        const layout = await page.evaluate(() => {
            const box = (el) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, height: r.height, mid: r.top + r.height / 2 }; };
            const q = (s) => document.querySelector(`#printerSheetBody ${s}`);
            return {
                head: box(q('.printer-status-head')), headText: q('.printer-status-head').textContent, connect: box(q('.printer-status-connect')),
                name: box(q('.saved-printer .row-title')), lineHeight: parseFloat(getComputedStyle(q('.saved-printer .row-title')).lineHeight) || 24,
                tools: [...document.querySelectorAll('#printerSheetBody .saved-printer .set-device-tools > *')].map(box)
            };
        });
        const at = JSON.stringify(layout);
        expect(layout.headText, at).toMatch(/^Not connected · /);
        expect(Math.abs(layout.head.mid - layout.connect.mid), at).toBeLessThanOrEqual(4);
        expect(layout.name.height, at).toBeLessThanOrEqual(layout.lineHeight + 1);
        for (const t of layout.tools) {
            expect(Math.abs(t.top - layout.tools[0].top), at).toBeLessThanOrEqual(1);
            expect(Math.abs(t.height - layout.tools[0].height), at).toBeLessThanOrEqual(1);
        }
        const connect = page.locator('#printerSheetBody .saved-printer-use');
        await expect(connect).toHaveText('Connect');
        await connect.click();
        await expect(btn).toHaveAttribute('data-state', 'connecting');
        await expect(btn).toHaveAttribute('data-state', 'connected');
        await expect(page.locator('#printerSheetBody #testPrintBtn')).toBeVisible();
        await expect(page.locator('#printerSheetBody #disconnectBtn')).toBeVisible();

        await page.click('#printerSheet [data-dismiss]');
        await expect(sheet).not.toHaveClass(/active/);
        await expect(page.locator('#billing')).toHaveClass(/active/);
        await expect(page.locator('#customerName')).toHaveValue('Ramesh Kumar');
        await expect(page.locator('#billRate')).toHaveValue('2200');
        await expect(page.locator('#newWeight')).toHaveValue('52.5');
        expect(await page.locator('#printerPanel').count()).toBe(1);

        await showTab(page, 'wholesale-sales');
        await expect(btn).toBeVisible();
        await showTab(page, 'day');
        await expect(btn).toBeHidden();

        expect(problems.pageErrors).toEqual([]);
        expect(problems.consoleErrors).toEqual([]);
    });
}

test('no printer button on the website (no Bluetooth plugin)', async ({ page, problems }) => {
    await login(page, 'owner');
    await showTab(page, 'billing');
    await expect(page.locator('#printerShortcut')).toBeHidden();
    expect(problems.pageErrors).toEqual([]);
});
