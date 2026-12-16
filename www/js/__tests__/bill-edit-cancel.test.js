/**
 * @fileoverview Leaving an edit without saving (owner, 16 Dec 2026): Cancel edit on the "Editing #…" notice,
 * Clear and Keep as draft end the edit, so the form is an empty new bill again (no notice, today's date,
 * nothing saved over the edited bill). Undo opens the edit again as it was; the edited bill's saved weights
 * photos stay (D-113). Runs on the real billing.html.
 */
import fs from 'fs';
import path from 'path';
import { BillingManager } from '../modules/billing.js';
import { PurchaseManager } from '../modules/purchase.js';
import { RetailSaleManager } from '../modules/retail-sale.js';
import * as BillDrafts from '../firebase/repos/bill-drafts.js';
import { UIManager } from '../ui/ui-manager.js';
import { AppState } from '../utils/state.js';
import { Helpers } from '../utils/helpers.js';
import { setLang } from '../i18n/index.js';
import { WeightPhotoDrafts } from '../ui/photo-weights.js';
import { WeightPhotos } from '../services/weight-photos.js';

jest.mock('../firebase/repos/bill-drafts.js', () => ({
    getAutoSave: jest.fn(),
    saveAutoSave: jest.fn().mockResolvedValue(undefined),
    deleteAutoSave: jest.fn().mockResolvedValue(undefined),
    saveDraft: jest.fn().mockResolvedValue(undefined),
    countDrafts: jest.fn().mockResolvedValue(0)
}));

const BILLING = fs.readFileSync(path.join(__dirname, '..', '..', 'templates', 'billing.html'), 'utf8');
const $ = (id) => document.getElementById(id);
const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); await new Promise(r => setTimeout(r, 0)); };
const rice = (kg, rate) => ({ name: 'Rice', itemId: 'rice', qty: kg, rate, total: kg * rate, weights: [kg] });
const DAY = 24 * 60 * 60 * 1000;
const PURCHASE = {
    id: 'p1', billNumber: 'P20261214-004', items: [rice(10, 25)], customerName: 'Ramesh', total: 250, billTotal: 250,
    payment: { cash: 100, online: 0, due: 150 }, timestamp: Date.now() - 2 * DAY, userId: 'u1'
};
const SALE = {
    id: 's1', billNumber: 'S20261214-002', items: [rice(4, 30)], customerName: 'Sita', total: 120, saleTotal: 120,
    payment: { cash: 0, online: 120, due: 0 }, timestamp: Date.now() - 2 * DAY, userId: 'u1'
};
const noticeShown = () => !$('billEditNotice').hidden;
const undo = () => document.querySelector('#undoBar .undo-bar-btn').click();

beforeEach(() => {
    setLang('en');
    document.body.innerHTML = `<main><div id="billing" class="tab active">${BILLING}</div></main><div id="modalOverlay"></div>`;
    global.firebase = { auth: () => ({ currentUser: { uid: 'u1' } }) };
    window.app = { nav: { showTab: jest.fn() } };
    jest.spyOn(UIManager, 'showToast').mockImplementation(() => {});
    jest.spyOn(UIManager, 'hapticFeedback').mockImplementation(() => {});
    window.matchMedia = jest.fn(() => ({ matches: false }));
    AppState.currentUser = { uid: 'u1' };
    AppState.userName = 'Owner';
    AppState.userRole = 'owner';
    AppState.settings = { laborRate: 6, heavyWeightThreshold: 30 };
    AppState.items = [];
    AppState.purchaseHistory = [{ ...PURCHASE }];
    AppState.retailSalesHistory = [{ ...SALE }];
    BillingManager.init();
    BillingManager.currentMode = 'purchase';
    BillingManager.clearEditState();
    BillDrafts.saveDraft.mockClear();
    BillDrafts.deleteAutoSave.mockClear();
});

afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    BillingManager.clearEditState();
    PurchaseManager.setBillItems([]);
    PurchaseManager.setPendingBill(null);
    RetailSaleManager.setSaleItems([]);
    RetailSaleManager.setPendingBill(null);
    delete window.app;
    delete global.firebase;
});

/** History › bill › Edit, as far as the form: the bill open with its notice. */
function openEdit(bill, type) {
    BillingManager.openEditor({ ...bill }, type, 0);
    BillingManager.renderBillNumber();
    expect(noticeShown()).toBe(true);
}

/** Clear in the ⋯ menu, answering its sheet. */
async function clearAnswering(choice) {
    const asked = BillingManager.confirmClear();
    await Promise.resolve();
    const sheet = document.querySelector('.clear-bill-sheet');
    const text = sheet.textContent;
    sheet.querySelector(`[data-choice="${choice}"]`).click();
    await asked;
    return text;
}

describe('Cancel edit on the notice', () => {
    test('purchase: the edit ends, the form is an empty new purchase bill on today; Undo opens the edit again as it was', () => {
        openEdit(PURCHASE, 'purchase');
        expect($('billCancelEditBtn').textContent).toBe('Cancel edit');
        expect($('billDate').disabled).toBe(true);
        // A change made in the edit, then Cancel edit
        PurchaseManager.setBillItems([rice(10, 25), rice(5, 20)]);
        $('cashPayment').value = '200';
        $('customerName').value = 'Ramesh K';

        BillingManager.cancelEdit();

        expect(BillingManager.editingBillIndex).toBeUndefined();
        expect(BillingManager.editingBillId).toBeUndefined();
        expect(BillingManager.getEditingBill()).toBeNull();
        expect(noticeShown()).toBe(false);
        expect(PurchaseManager.getBillItems()).toEqual([]);
        expect([$('customerName').value, $('cashPayment').value, $('dueAmount').value]).toEqual(['', '', '']);
        expect([$('cashCheckbox').checked, $('dueCheckbox').checked, $('autoLaborCharge').checked]).toEqual([false, false, true]);
        expect($('billDate').disabled).toBe(false);
        expect(BillingManager.currentMode).toBe('purchase');
        expect(BillDrafts.deleteAutoSave).toHaveBeenCalled();
        expect(BillingManager.formsFreeForRestore()).toBe(true);
        expect(UIManager.showToast).not.toHaveBeenCalled();
        expect($('undoBar').textContent).toContain('Edit cancelled. The saved bill is unchanged.');

        undo();
        expect(BillingManager.editingBillId).toBe('p1');
        expect(noticeShown()).toBe(true);
        expect(PurchaseManager.getBillItems()).toHaveLength(2);
        expect([$('customerName').value, $('cashPayment').value, $('cashCheckbox').checked]).toEqual(['Ramesh K', '200', true]);
        expect($('billDate').disabled).toBe(true);
    });

    test('retail sale (from the purchase form too): the sale edit ends on its own form', () => {
        openEdit(SALE, 'retail');
        expect(BillingManager.currentMode).toBe('sale');
        BillingManager.switchMode('purchase');
        BillingManager.cancelEdit();
        expect(BillingManager.currentMode).toBe('sale');
        expect(BillingManager.editingBillIndex).toBeUndefined();
        expect(noticeShown()).toBe(false);
        expect(RetailSaleManager.getSaleItems()).toEqual([]);
        expect([$('saleCustomerName').value, $('saleOnlinePayment').value, $('saleOnlineCheckbox').checked]).toEqual(['', '', false]);
        expect($('saleDate').disabled).toBe(false);
    });

    test('Undo keeps labour typed by hand in the edit', () => {
        const heavy = { ...PURCHASE, items: [{ ...rice(40, 25), weights: [40] }], laborCharges: 6, laborCalc: '6 × 1' };
        AppState.purchaseHistory = [heavy];
        openEdit(heavy, 'purchase');
        $('autoLaborCharge').checked = true;
        $('manualLaborCharges').value = '50';
        $('manualLaborCharges').dataset.manuallySet = 'true';
        BillingManager.cancelEdit();
        expect($('manualLaborCharges').dataset.manuallySet).toBeUndefined();
        undo();
        expect($('manualLaborCharges').value).toBe('50');
        expect($('manualLaborCharges').dataset.manuallySet).toBe('true');
        expect($('autoLaborCharge').checked).toBe(true);
    });

    test('Cancel edit does nothing while the edit is being saved', async () => {
        openEdit(PURCHASE, 'purchase');
        let finish;
        const saving = Helpers.runExclusive('purchase', '#saveBillBtn', () => new Promise(r => { finish = r; }));
        BillingManager.cancelEdit();
        expect(BillingManager.editingBillId).toBe('p1');
        expect(PurchaseManager.getBillItems()).toHaveLength(1);
        finish();
        await saving;
    });

    test('Undo does nothing once a new bill is in the form', () => {
        openEdit(PURCHASE, 'purchase');
        BillingManager.cancelEdit();
        PurchaseManager.setBillItems([rice(3, 40)]);
        undo();
        expect(BillingManager.editingBillIndex).toBeUndefined();
        expect(PurchaseManager.getBillItems()).toEqual([rice(3, 40)]);
    });

    test('a new bill typed after Cancel edit is a new bill, not a change to the edited one', async () => {
        openEdit(PURCHASE, 'purchase');
        BillingManager.cancelEdit();
        const saveEdit = jest.spyOn(BillingManager, 'saveEditedBill');
        PurchaseManager.setBillItems([rice(3, 40)]);
        BillingManager.triggerAutoSave();
        await BillingManager.autoSaveToCloud();
        const saved = BillDrafts.saveAutoSave.mock.calls.at(-1)[1];
        expect(saved.editingBillId).toBeUndefined();
        expect(saved.purchase.pendingBill.id).not.toBe('p1');
        expect(saveEdit).not.toHaveBeenCalled();
    });
});

describe('Clear and Keep as draft on an edit', () => {
    test('Clear says the saved bill stays, ends the edit; Undo opens the edit again (retail)', async () => {
        openEdit(SALE, 'retail');
        const text = await clearAnswering('clear');
        expect(text).toContain('The saved bill stays as it was.');
        expect(BillingManager.editingBillIndex).toBeUndefined();
        expect(noticeShown()).toBe(false);
        expect(RetailSaleManager.getSaleItems()).toEqual([]);
        undo();
        expect(BillingManager.editingBillId).toBe('s1');
        expect(RetailSaleManager.getSaleItems()).toHaveLength(1);
        expect($('saleOnlinePayment').value).toBe('120');
    });

    test('Clear on an edit with no lines left ends it at once', async () => {
        openEdit(PURCHASE, 'purchase');
        PurchaseManager.setBillItems([]);
        await BillingManager.confirmClear();
        expect(document.querySelector('.clear-bill-sheet')).toBeNull();
        expect(BillingManager.editingBillIndex).toBeUndefined();
        expect(noticeShown()).toBe(false);
    });

    test('Clear on the other form leaves the edit open', async () => {
        openEdit(PURCHASE, 'purchase');
        BillingManager.switchMode('sale');
        RetailSaleManager.setSaleItems([rice(2, 30)]);
        const text = await clearAnswering('clear');
        expect(text).not.toContain('The saved bill stays as it was.');
        expect(BillingManager.editingBillId).toBe('p1');
        expect(PurchaseManager.getBillItems()).toHaveLength(1);
    });

    test('Keep as draft: the draft holds the edit, the form is a new bill again', async () => {
        openEdit(PURCHASE, 'purchase');
        await clearAnswering('draft');
        expect(BillDrafts.saveDraft).toHaveBeenCalledTimes(1);
        expect(BillDrafts.saveDraft.mock.calls[0][0]).toMatchObject({ mode: 'purchase', editingBillId: 'p1', editingBillType: 'purchase', pendingBill: null });
        expect(BillingManager.editingBillIndex).toBeUndefined();
        expect(noticeShown()).toBe(false);
        expect(PurchaseManager.getBillItems()).toEqual([]);
    });

    test('a draft of an edit refused by the server comes back as that edit, not as a new bill', async () => {
        openEdit(PURCHASE, 'purchase');
        jest.spyOn(console, 'error').mockImplementation(() => {});
        BillDrafts.saveDraft.mockRejectedValueOnce(Object.assign(new Error('denied'), { code: 'permission-denied' }));
        await BillingManager.saveDraft();
        await flush();
        expect(BillingManager.editingBillId).toBe('p1');
        expect(PurchaseManager.getBillItems()).toHaveLength(1);
    });

    test('a new bill\'s Clear is unchanged: no edit note, Undo puts it back', async () => {
        PurchaseManager.setBillItems([rice(3, 40)]);
        const text = await clearAnswering('clear');
        expect(text).not.toContain('The saved bill stays as it was.');
        undo();
        expect(PurchaseManager.getBillItems()).toHaveLength(1);
        expect(BillingManager.editingBillIndex).toBeUndefined();
    });
});

describe('weights photos of an edited bill (D-113)', () => {
    const jpeg = () => new Blob([new Uint8Array(64)], { type: 'image/jpeg' });

    beforeEach(async () => {
        localStorage.clear();
        await WeightPhotos.deleteAll();
    });

    test('Cancel edit keeps the bill\'s saved photo and drops one taken in the edit once Undo has passed', async () => {
        await WeightPhotos.keep({ billId: 'p1', blob: jpeg(), weights: [10] });
        await WeightPhotos.attach('p1', 'P20261214-004');
        openEdit(PURCHASE, 'purchase');
        await WeightPhotos.keep({ billId: 'p1', blob: jpeg(), weights: [12] });
        WeightPhotoDrafts.hold('p1');

        jest.useFakeTimers();
        BillingManager.cancelEdit();
        jest.advanceTimersByTime(9000);
        jest.useRealTimers();
        await flush();
        expect((await WeightPhotos.ofBill('p1')).map(r => r.weights)).toEqual([[10]]);
        expect((await WeightPhotos.summary()).count).toBe(1);
    });

    test('Undo of Cancel edit keeps the photo taken in the edit', async () => {
        openEdit(PURCHASE, 'purchase');
        await WeightPhotos.keep({ billId: 'p1', blob: jpeg(), weights: [12] });
        WeightPhotoDrafts.hold('p1');
        jest.useFakeTimers();
        BillingManager.cancelEdit();
        undo();
        jest.advanceTimersByTime(9000);
        jest.useRealTimers();
        await flush();
        expect(WeightPhotoDrafts.has('p1')).toBe(true);
        expect((await WeightPhotos.summary()).count).toBe(1);
    });
});
