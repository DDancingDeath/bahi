/**
 * Money › In & out (D-096): a fourth Money tab for Money in − out (its breakdown behind a tap), the day chart and the
 * sales & purchases chart; Profit shows only profit (the working behind a tap on its headline); the Stock check moved to
 * Settings › Number checks and Money has no check line.
 */
const { test, expect, login, showTab } = require('./support/app');

test.describe('Money: In & out tab', () => {
    test('owner: Worth · Profit · Spending · In & out; Profit keeps only profit; In & out has the cash flow and both charts', async ({ page }) => {
        await login(page, 'owner');
        await showTab(page, 'money-profit');
        await expect(page.locator('#money [data-money-section]')).toHaveText(['Worth', 'Profit', 'Spending', 'In & out']);
        const profit = page.locator('#moneyProfit');
        await expect(profit).toBeVisible();
        await expect(profit.locator('#moneyProfitRows [data-cmp-row]')).toHaveCount(3);
        await expect(profit.locator('#moneyProfitChart')).toBeVisible();
        await expect(page.locator('#moneySalesChart, #moneyOutChart, #moneyNetCash')).toHaveCount(3);
        await expect(profit.locator('#moneySalesChart, #moneyOutChart, #moneyNetCash, #moneyCash')).toHaveCount(0);
        await expect(page.locator('#moneyChecks, #moneyStockCheck')).toHaveCount(0);
        // The headline opens how profit is worked out, under it
        await expect(page.locator('#moneyLadder')).toBeHidden();
        await profit.locator('[data-toggle="moneyLadder"]').click();
        await expect(page.locator('#moneyLadder')).toBeVisible();
        await expect(page.locator('#moneyLadder #moneyProfitTerm')).toHaveText(await page.locator('#moneyProfitValue').textContent());

        await page.locator('#money [data-money-section="inout"]').click();
        const inout = page.locator('#moneyInOut');
        await expect(inout).toBeVisible();
        await expect(page.locator('#moneyPeriodBar')).toBeVisible();
        await expect(inout.locator('#moneyNetCash')).toHaveText(/₹/);
        await expect(inout.locator('#moneyOutChart')).toBeVisible();
        await expect(inout.locator('#moneySalesChart')).toBeVisible();
        await expect(page.locator('#moneyCash')).toBeHidden();
        await inout.locator('[data-toggle="moneyCash"]').click();
        await expect(page.locator('#moneyCash [data-go="day-cash"]')).toBeVisible();
    });

    test('money-cash opens In & out with Money in and out open; Number checks has the Stock check', async ({ page }) => {
        await login(page, 'owner');
        await showTab(page, 'money-cash');
        await expect(page.locator('#moneyInOut')).toBeVisible();
        await expect(page.locator('#moneyCash')).toBeVisible();
        await showTab(page, 'diagnostics');
        await page.evaluate(() => window.app.diagnostics.showTab('numbers'));
        await expect(page.locator('#diagStockCheck')).toBeVisible();
        // Its rows, or why the cost is not known for the period; Purchases under it either way
        await expect(page.locator('#diagStockMovement .ins-line, #diagStockMovement .empty').first()).toBeVisible();
        await expect(page.locator('#diagStockMovement')).toContainText('Purchases');
    });

    test('manager: the In & out tab opens from its route', async ({ page }) => {
        await login(page, 'manager');
        await showTab(page, 'money-inout');
        await expect(page.locator('#moneyInOut')).toBeVisible();
        await expect(page.locator('#moneyNetCash')).toHaveText(/₹/);
    });
});
