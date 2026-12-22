/**
 * Dues history (D-125, DUE-HIST): a part payment and then Clear due on a bill on Dues; the person's History shows both
 * lines, newest first, with the amounts, cash and who recorded them, and Dues › Activity (Today, Received) shows them
 * with the same words and a total. Screenshots are attached to the report (phone).
 */
const { test, expect, login, showTab, expectToast } = require('./support/app');
const { listDocs } = require('./support/emulator');
const { creditSale, openDueRow, openBillSheet, record } = require('./support/due');

const attach = async (page, testInfo, name) => {
    if (testInfo.project.name !== 'phone') return;
    await expect(page.locator('#toast.show')).toHaveCount(0, { timeout: 10000 }).catch(() => {});
    await page.waitForTimeout(300);
    await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' });
};

test('a part payment and a clear on Dues show in the person\'s History and in Activity, with the amounts and names', async ({ page, problems }, testInfo) => {
    test.setTimeout(180000);
    const name = `E2E Hist ${testInfo.project.name} ${Date.now()}`;
    await login(page, 'owner');
    const bill = await creditSale(page, name);

    await openDueRow(page, bill.id);
    await record(page, bill.id, 100);
    await expectToast(page, /₹100/, 30000);

    await openBillSheet(page, bill.id);
    await page.click('#modalMessage [data-clear-choice="clear"]');
    await page.check('#modalMessage input[name="clearMethod"][value="cash"]');
    await page.click('#modalConfirm');
    await expectToast(page, /Due cleared: ₹260 in cash/, 30000);

    const [doc] = (await listDocs('dev_retailSales')).filter(d => d.customerName === name);
    expect(doc.payments.map(p => [p.amount, !!p.settlesDue])).toEqual([[100, false], [260, true]]);
    const by = doc.payments[0].recordedBy;
    expect(by).toBeTruthy();

    // Dues › Activity, Today: both lines, newest first; Received adds them up
    await showTab(page, 'due');
    await page.click('#due .filter-sale');
    await page.click('#dueActivityBtn');
    await expect(page.locator('#dueActivityBtn')).toHaveAttribute('aria-pressed', 'true');
    const lines = page.locator('#dueList .dues-hist-line').filter({ hasText: name });
    await expect(lines.locator('.dues-hist-text')).toHaveText([
        `Cleared ${name}'s due ₹260 (cash)`,
        `Received ₹100 from ${name} (cash) · ₹260 still due`
    ], { timeout: 30000 });
    await expect(lines.first().locator('.row-meta')).toContainText(`By ${by}`);
    await page.click('[data-dues-filter="received"]');
    await expect(page.locator('#duesActivityTotal')).toBeVisible();
    await attach(page, testInfo, 'dues-activity-received');

    // The person button: their History on Dues
    await page.click('[data-dues-filter="all"]');
    await lines.first().locator('.dues-hist-person').click();
    await expect(page.locator('[data-due-party-view="history"]')).toHaveAttribute('aria-selected', 'true');
    const history = page.locator('#dueList .dues-hist-line');
    await expect(history.locator('.dues-hist-text')).toHaveText([
        `Cleared ${name}'s due ₹260 (cash)`,
        `Received ₹100 from ${name} (cash) · ₹260 still due`
    ]);
    await expect(history.nth(0).locator('.row-meta')).toContainText(`#${doc.billNumber}`);
    await expect(history.nth(1).locator('.row-meta')).toContainText(`By ${by}`);
    await attach(page, testInfo, 'person-history');

    // Today › Dues today › Collected opens Activity on Today with Received; its total is Collected's figure
    await showTab(page, 'day');
    const collected = (await page.locator('#todayDueReceived').textContent()).trim();
    await page.evaluate(() => document.querySelector('[data-today-due="received-sale"]').click());
    await expect(page.locator('[data-dues-filter="received"]')).toHaveAttribute('aria-pressed', 'true', { timeout: 15000 });
    await expect(page.locator('[data-dues-range="today"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#duesActivityTotal .row-amt')).toHaveText(collected);

    // A line opens its bill
    await page.locator('#dueList .dues-hist-line').filter({ hasText: name }).first().locator('.dues-hist-open').click();
    await expect(page.locator('#billDetailsContent .bill-view')).toBeVisible({ timeout: 15000 });
    expect(problems.pageErrors).toEqual([]);
});
