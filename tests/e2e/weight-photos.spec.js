/**
 * Weights photo kept on the phone that took it (D-113): a real IndexedDB in the browser keeps the small copy,
 * History's bill shows "Weights photo" and the full-screen viewer only on that phone, another phone (a fresh
 * browser context) shows nothing, and Settings › Billing tools counts and deletes them.
 */
const { test, expect, login, showTab, expectToast } = require('./support/app');
const { seed } = require('./support/seed');

test.beforeEach(async () => {
    await seed();
});

/** A photographed weight sheet: a tall canvas with written weights, kept as Add N weights would. */
async function keepPhoto(page, billId, billNumber) {
    return page.evaluate(async ({ billId, billNumber }) => {
        const canvas = document.createElement('canvas');
        canvas.width = 1800;
        canvas.height = 2400;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#f4f1e8';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = '#1a237e';
        ctx.font = 'italic 150px serif';
        ['50-0', '48-5', '51-2', '49-8'].forEach((w, i) => ctx.fillText(w, 300, 450 + i * 450));
        const { keepWeightsPhoto, WeightPhotos } = await import('/js/services/weight-photos.js');
        const { WeightPhotoDrafts } = await import('/js/ui/photo-weights.js');
        WeightPhotoDrafts.hold(billId);
        await keepWeightsPhoto(canvas, { billId, form: 'purchase', weights: [50, 48.5, 51.2, 49.8], read: [50, 48.5, 51.2, 49.3] });
        await WeightPhotoDrafts.saved({ id: billId, billNumber });
        const [row] = await WeightPhotos.ofBill(billId);
        return row ? { width: row.width, height: row.height, size: row.size, saved: row.saved } : null;
    }, { billId, billNumber });
}

async function openBill(page, billNumber) {
    await showTab(page, 'history');
    await page.click('#history .filter-purchase');
    await page.fill('#historySearch', billNumber);
    await page.dispatchEvent('#historySearch', 'input');
    const header = page.locator('#historyList .bill-row__link').first();
    await expect(header).toBeVisible();
    await header.click();
    await expect(page.locator('#billDetailsContent .bill-view')).toBeVisible();
}

test('the photo stays on the phone that took it: History shows it there, another phone shows nothing; Settings deletes it', async ({ page, browser, problems }, testInfo) => {
    const billId = `edit_${testInfo.project.name}`;
    const billNumber = `PEDIT-${testInfo.project.name.toUpperCase()}`;
    await login(page, 'owner');

    const kept = await keepPhoto(page, billId, billNumber);
    expect(kept).toMatchObject({ saved: true, height: 1280, width: 960 });
    expect(kept.size).toBeLessThanOrEqual(200 * 1024);

    await openBill(page, billNumber);
    const row = page.locator('#billWeightsPhoto .bill-photo-row');
    await expect(row).toBeVisible();
    await expect(row).toContainText('Weights photo');
    await expect(row).toContainText('Only on this phone · 4 bags · 199.5 kg');

    await row.click();
    const viewer = page.locator('#weightPhotoViewer');
    await expect(viewer).toBeVisible();
    await expect.poll(() => viewer.locator('.wp-img').evaluate(img => img.naturalWidth)).toBe(960);
    await expect(viewer.locator('.wp-weights')).toContainText('51.2');
    await expect(viewer.locator('.wp-weights')).toContainText('Read from the photo (changed before adding):');
    await page.keyboard.press('Escape');
    await expect(viewer).toHaveCount(0);

    // Another phone (its own storage): the same bill, no row and no broken link
    const other = await browser.newContext({ ...testInfo.project.use });
    const otherPage = await other.newPage();
    await login(otherPage, 'owner');
    await openBill(otherPage, billNumber);
    await otherPage.waitForTimeout(500);
    await expect(otherPage.locator('#billWeightsPhoto')).toBeHidden();
    await expect(otherPage.locator('.bill-photo-row')).toHaveCount(0);
    await other.close();

    await page.keyboard.press('Escape');
    await showTab(page, 'settings-billing');
    const line = page.locator('#weightPhotosKept');
    await expect(line).toContainText(/Weights photos kept on this phone: 1 \(0\.\d MB\)/);
    await line.scrollIntoViewIfNeeded();
    await line.locator('[data-kept-delete]').click();
    await expect(page.locator('#modalMessage')).toContainText('Delete the 1 weights photo kept on this phone?');
    await page.click('#modalConfirm');
    await expectToast(page, /Weights photos deleted from this phone/);
    await expect(line).toContainText('Weights photos kept on this phone: 0 (0 MB)');
    await expect(line.locator('[data-kept-delete]')).toBeHidden();
    expect(problems.pageErrors).toEqual([]);
});
