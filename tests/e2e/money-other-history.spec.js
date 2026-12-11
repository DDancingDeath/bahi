/**
 * Money › Worth, other money with a history (D-103, D-104): the card is open, a person's entry opens its history,
 * Took / Gave add dated, signed lines with who recorded them, a line is deleted after a confirm, and Merge into… (under ⋯)
 * moves one entry's history into another without changing net worth.
 */
const { test, expect, login, showTab, clickAfterTyping } = require('./support/app');

const SHOTS = process.env.E2E_SHOTS || '';

async function addAmount(page, name, amount, type) {
    await page.locator('#moneyAccAdd').click();
    await page.fill('#moneyAccName', name);
    await page.fill('#moneyAccBalance', String(amount));
    await page.selectOption('#moneyAccType', type);
    await clickAfterTyping(page, '#moneyAccForm [data-onclick="money.saveAccount()"]');
    await expect(page.locator('#moneyAccForm')).toBeHidden();
}

const row = (page, name) => page.locator('#moneyAccounts .row', { hasText: name });
const worth = async (page) => (await page.locator('#moneyWorthValue').textContent()).trim();

test.describe('Money: other money with a history (D-103)', () => {
    test('owner: lines, delete with a confirm, Merge into… keeps net worth', async ({ page }, testInfo) => {
        // Phone and desktop share the emulator: each run its own names
        const H = `Hitesh ${testInfo.project.name}`;
        const OLD = `Hitesh- old ${testInfo.project.name}`;
        await login(page, 'owner');
        await showTab(page, 'money-worth');
        const box = page.locator('#moneyAccountsBox');
        await expect(box).toHaveAttribute('open', '');
        await addAmount(page, H, 650000, 'liability');
        await addAmount(page, OLD, 2000000, 'asset');
        await expect(row(page, OLD)).toBeVisible();
        await expect(row(page, H).locator('[data-acc-dir="lent"]')).toHaveText('lent to business ₹6,50,000');
        const before = await worth(page);
        if (SHOTS) await box.screenshot({ path: `${SHOTS}/other-money-section-${testInfo.project.name}.png` });

        // The history: the two buttons that fit first; a line with a date, a note and who recorded it
        await row(page, H).click();
        const sheet = page.locator('#modalMessage');
        await expect(sheet.locator('[data-acc-direction="lent"]')).toBeVisible();
        await expect(sheet.locator('[data-acc-actions] > button')).toHaveText(['Took', 'Gave']);
        await sheet.locator('[data-acc-actions] > [data-line-kind="took"]').click();
        await page.fill('#moneyLineAmount', '150000');
        await page.fill('#moneyLineNote', 'cash at shop');
        await clickAfterTyping(page, '#moneyLineForm .btn-primary');
        await expect(sheet.locator('[data-acc-direction]')).toHaveText('lent to business ₹5,00,000');
        await expect(sheet.locator('tbody tr')).toHaveCount(2);
        await expect(sheet.locator('tbody tr').first()).toContainText('Took');
        await expect(sheet.locator('tbody tr').first().locator('td.num').first()).toHaveText('+₹1,50,000');
        await expect(sheet.locator('tbody tr').first()).toContainText('cash at shop');
        await expect(sheet.locator('tbody tr').last()).toContainText('Opening');
        if (SHOTS) await page.locator('#modalBox').screenshot({ path: `${SHOTS}/other-money-history-${testInfo.project.name}.png` });

        // Delete it: asked first, then the balance is back
        await sheet.locator('tbody tr').first().locator('[data-line-delete]').click();
        await expect(page.locator('#modalMessage')).toContainText('The balance changes by it.');
        await page.click('#modalConfirm');
        await expect(page.locator('#modalMessage [data-acc-direction]')).toHaveText('lent to business ₹6,50,000');
        await page.keyboard.press('Escape');
        await expect.poll(() => worth(page)).toBe(before);

        // Merge "Hitesh- old" into "Hitesh": one entry, its history "from Hitesh- old", net worth the same
        await row(page, OLD).click();
        await page.locator('#modalMessage [data-acc-more] summary').click();
        await page.locator('#modalMessage [data-acc-merge]').click();
        await page.locator('#modalFooter button', { hasText: H }).filter({ hasNotText: 'old' }).click();
        await expect(page.locator('#modalMessage')).toContainText('Net worth stays the same.');
        await page.click('#modalConfirm');
        await expect(page.locator('#modalMessage [data-acc-direction="owes"]')).toHaveText('owes business ₹13,50,000');
        await expect(page.locator('#modalMessage')).toContainText(`From ${OLD}`);
        await page.keyboard.press('Escape');
        await expect(row(page, OLD)).toHaveCount(0);
        await expect.poll(() => worth(page)).toBe(before);
    });
});
