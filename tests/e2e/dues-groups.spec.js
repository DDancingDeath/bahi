/**
 * Dues groups (D-114): Type and Age sit behind the Filters button (closed at first, as on History); the chips under the control row count the parties of each group (by their oldest due:
 * Recent, 1–3 months, Long pending; Small = under ₹500 in all), a chip filters the parties and bills and the
 * hero shows that group's total under its name, and Settings › Aadhat › Dues by age moves the boundaries.
 * DUES_SHOTS=<dir> keeps phone-width screenshots (light and dark, and the settings boxes).
 */
const path = require('path');
const { test, expect, login, showTab, expectToast } = require('./support/app');
const { commit, deleteDocs, getDoc } = require('./support/emulator');

const DAY = 86400000;

const shot = async (page, name, el = null) => {
    if (!process.env.DUES_SHOTS) return;
    await page.waitForTimeout(1500);
    if (el) await el.scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(process.env.DUES_SHOTS, `${name}.png`) });
};

const rupees = (text) => Number(String(text).replace(/[^\d.]/g, ''));

test('dues groups: chips count, filter and total the parties by their oldest due; the settings move the boundaries', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'phone', 'one flow, on a phone');
    const tag = Date.now().toString(36);
    const sale = (id, name, days, due) => {
        const t = Date.now() - days * DAY;
        return ['dev_retailSales', id, {
            id, billNumber: `RG-${id}`, timestamp: t, date: new Date(t).toISOString(), customerName: name,
            items: [{ itemId: 'itm_wheat', name: 'Wheat', qty: 1, rate: due, total: due }],
            total: due, billTotal: due, grandTotal: due, cashPayment: 0, onlinePayment: 0,
            payment: { cash: 0, online: 0, due, total: due }, userName: 'Owner', clientVersion: 3, openDue: true
        }];
    };
    const names = { long: `Grp Long ${tag}`, months: `Grp Months ${tag}`, recent: `Grp Recent ${tag}`, small: `Grp Small ${tag}` };
    const bills = [
        sale(`g1_${tag}`, names.long, 120, 6000),
        sale(`g2_${tag}`, names.months, 30, 2500),
        sale(`g3_${tag}`, names.recent, 0, 1800),
        sale(`g4_${tag}`, names.small, 60, 300)
    ];
    const appSettings = await getDoc('dev_settings', 'app');
    await commit(bills);
    try {
        await login(page, 'owner');
        await showTab(page, 'due');
        await page.waitForFunction((n) => [...document.querySelectorAll('#dueAgingParties .aging-party')].filter(r => r.textContent.includes(n)).length === 4, tag);

        const row = (name) => page.locator('#dueAgingParties .aging-party').filter({ hasText: name });
        await expect(row(names.long)).toHaveAttribute('data-due-group', 'long');
        // 30 days is still Recent (0–30), 31–90 is 1–3 months
        await expect(row(names.months)).toHaveAttribute('data-due-group', 'recent');
        await expect(row(names.recent)).toHaveAttribute('data-due-group', 'recent');
        await expect(row(names.small)).toHaveAttribute('data-due-group', 'months');
        await expect(row(names.small).locator('.due-small-tag')).toHaveText('Small');
        await expect(row(names.long).locator('.aging-oldest')).toHaveClass(/tone-neg/);

        // Type and Age are behind the Filters button, closed at first (as History and Expenses)
        const filterBtn = page.locator('#dueFilterBtn');
        await expect(page.locator('#dueFilters')).toBeHidden();
        await expect(filterBtn).toHaveAttribute('aria-expanded', 'false');
        await expect(page.locator('#dueFilterCount')).toBeHidden();
        await shot(page, 'dues-filters-collapsed');
        await filterBtn.click();
        await expect(filterBtn).toHaveAttribute('aria-expanded', 'true');
        await expect(page.locator('#dueFilters')).toBeVisible();
        await expect(page.locator('#dueKindField')).toBeVisible();

        // Each chip's count is the parties of its group in the whole list
        const chips = page.locator('#dueGroups .chip');
        await expect(chips).toHaveText([/^All \d+$/, /^Long pending \d+$/, /^1–3 months \d+$/, /^Recent \d+$/, /^Small \d+$/]);
        const counted = await page.evaluate(() => {
            const rows = [...document.querySelectorAll('#dueAgingParties .aging-party')];
            const chip = (g) => Number(document.querySelector(`#dueGroups [data-due-group="${g}"] .due-group-count`).textContent);
            return {
                chips: ['all', 'long', 'months', 'recent', 'small'].map(chip),
                rows: [rows.length, ...['long', 'months', 'recent'].map(g => rows.filter(r => r.dataset.dueGroup === g).length), rows.filter(r => r.hasAttribute('data-due-small')).length]
            };
        });
        expect(counted.chips).toEqual(counted.rows);
        await shot(page, 'dues-groups-light', page.locator('#dueGroups'));
        await shot(page, 'dues-groups-rows-light', row(names.small));

        // Long pending: only its parties, the hero says so and totals them
        await page.locator('#dueGroups [data-due-group="long"]').click();
        await expect(page.locator('#dueGroups [data-due-group="long"]')).toHaveAttribute('aria-pressed', 'true');
        await expect(page.locator('#dueAgingTitle')).toHaveText('Long pending');
        // The Filters button shows that one filter is on, as History's does
        await expect(page.locator('#dueFilterCount')).toHaveText('1');
        await expect(filterBtn).toHaveAttribute('aria-label', 'Filters (1 on)');
        await expect(page.locator('#dueFiltersClear')).toBeVisible();
        await shot(page, 'dues-filters-open', page.locator('#dueFilters'));
        await expect(row(names.long)).toHaveCount(1);
        await expect(row(names.recent)).toHaveCount(0);
        const sums = await page.evaluate(() => ({
            hero: document.querySelector('#dueAging .aging-total').textContent,
            rows: [...document.querySelectorAll('#dueAgingParties .aging-party')].map(r => r.dataset.dueGroup),
            amounts: [...document.querySelectorAll('#dueAgingParties .aging-party-total')].map(el => el.textContent)
        }));
        expect(new Set(sums.rows)).toEqual(new Set(['long']));
        expect(rupees(sums.hero)).toBe(sums.amounts.reduce((a, s) => a + rupees(s), 0));

        // Small, at any age; search still works inside it
        await page.locator('#dueGroups [data-due-group="small"]').click();
        await expect(page.locator('#dueAgingTitle')).toHaveText('Small');
        await expect(row(names.small)).toHaveCount(1);
        await expect(row(names.long)).toHaveCount(0);
        await page.fill('#outstandingSearchInput', names.small);
        await expect(row(names.small)).toBeVisible();
        await page.click('#outstandingSearchClear');
        // Clear filters: Age back to All, the badge goes
        await page.locator('#dueFiltersClear').click();
        await expect(page.locator('#dueGroups [data-due-group="all"]')).toHaveAttribute('aria-pressed', 'true');
        await expect(page.locator('#dueAgingTitle')).toHaveText(/to receive, by age/i);
        await expect(page.locator('#dueFilterCount')).toBeHidden();
        await expect(page.locator('#dueFiltersClear')).toBeHidden();
        await expect(row(names.recent)).toHaveCount(1);

        await page.emulateMedia({ colorScheme: 'dark' });
        await shot(page, 'dues-groups-dark', page.locator('#dueGroups'));
        await shot(page, 'dues-groups-rows-dark', row(names.small));
        await page.emulateMedia({ colorScheme: 'light' });

        // Settings › Aadhat › Dues by age: Recent up to 7 days moves the 30-day party to 1–3 months
        await showTab(page, 'settings-shop');
        const recent = page.locator('#settingDueRecentDays');
        await expect(recent).toHaveValue('30');
        await expect(page.locator('#settingDueLongDays')).toHaveValue('90');
        await expect(page.locator('#settingDueSmallBelow')).toHaveValue('500');
        await shot(page, 'dues-groups-settings', page.locator('#dueGroupsCard'));
        await recent.fill('400');
        await recent.blur();
        await expectToast(page, /Recent: 1 to 365 days/);
        await expect(recent).toHaveValue('30');
        await recent.fill('7');
        await recent.blur();
        // A phone that could not read settings/app at start refuses the first save of a section and reads it again (#113)
        const toast = page.locator('#toast');
        await expect(toast).toHaveText(/saved for everyone|changed on another phone/i, { timeout: 20000 });
        if (/changed on another phone/i.test(await toast.textContent())) {
            await page.waitForTimeout(1500);
            await recent.fill('7');
            await recent.blur();
        }
        await expectToast(page, /saved for everyone/i);
        await showTab(page, 'due');
        await expect(row(names.months)).toHaveAttribute('data-due-group', 'months');
    } finally {
        // Other specs in the shard keep settings/app as it was
        if (appSettings) await commit([['dev_settings', 'app', appSettings]]).catch(() => {});
        else await deleteDocs('dev_settings', ['app']).catch(() => {});
        await deleteDocs('dev_retailSales', bills.map(([, id]) => id)).catch(() => {});
    }
});
