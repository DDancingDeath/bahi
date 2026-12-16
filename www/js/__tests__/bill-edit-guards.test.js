/**
 * @fileoverview Guards on an open edit (parity review, 16 Dec 2026): an adjusted bill (D-107) is not opened or saved
 * as an edit even when only the server's copy has the adjustment (History › Edit after the latest copy is read, the
 * save, and an unsaved edit restored); and an edit belongs to its own form: with a purchase open for editing, the
 * Retail form's Save never saves that edit (and the other way round). Runs on the real billing.html.
 */
import fs from 'fs';
import path from 'path';
import { BillingManager } from '../modules/billing.js';
import { PurchaseManager } from '../modules/purchase.js';
import { RetailSaleManager } from '../modules/retail-sale.js';
import { FirebaseService } from '../firebase/firestore-service.js';
import { UIManager } from '../ui/ui-manager.js';
import { BillChecksUI } from '../ui/bill-highlight.js';
import { AppState } from '../utils/state.js';
import { setLang, t } from '../i18n/index.js';

jest.mock('../firebase/repos/bill-drafts.js', () => ({
    getAutoSave: jest.fn(),
    saveAutoSave: jest.fn().mockResolvedValue(undefined),
    deleteAutoSave: jest.fn().mockResolvedValue(undefined),
    saveDraft: jest.fn().mockResolvedValue(undefined),
    countDrafts: jest.fn().mockResolvedValue(0)
}));

const BILLING = fs.readFileSync(path.join(__dirname, '..', '..', 'templates', 'billing.html'), 'utf8');
const rice = (kg, rate) => ({ name: 'Rice', itemId: 'rice', qty: kg, rate, total: kg * rate, weights: [kg] });
const DAY = 24 * 60 * 60 * 1000;
const PURCHASE = {
    id: 'p1', billNumber: 'P20261214-004', items: [rice(10, 25)], customerName: 'Ramesh', total: 250, billTotal: 250, grandTotal: 250,
    payment: { cash: 50, online: 0, due: 200 }, timestamp: Date.now() - DAY, userId: 'u1', type: 'purchase', isPurchase: true
};
const ADJUSTED = {
    ...PURCHASE, payment: { cash: 50, online: 0, due: 0, adjusted: 200 },
    payments: [{ id: 'adj_p1', kind: 'adjust', amount: 200, cash: 0, online: 0, at: Date.now() }]
};
const SALE = {
    id: 's1', billNumber: 'S20261214-002', items: [rice(4, 30)], customerName: 'Sita', total: 120, saleTotal: 120,
    payment: { cash: 0, online: 120, due: 0 }, timestamp: Date.now() - DAY, userId: 'u1'
};
const toasts = () => UIManager.showToast.mock.calls.map(c => c[0]);
const ADJUSTED_MSG = () => t('msg.dues_add.adjusted_no_edit');

beforeEach(() => {
    setLang('en');
    document.body.innerHTML = `<main><div id="billing" class="tab active">${BILLING}</div></main><div id="modalOverlay"></div>`;
    global.firebase = { auth: () => ({ currentUser: { uid: 'u1' } }) };
    window.app = { nav: { showTab: jest.fn() } };
    jest.spyOn(UIManager, 'showToast').mockImplementation(() => {});
    jest.spyOn(UIManager, 'hapticFeedback').mockImplementation(() => {});
    jest.spyOn(UIManager, 'showModal').mockResolvedValue(true);
    jest.spyOn(UIManager, 'withLoading').mockImplementation((fn) => fn());
    jest.spyOn(BillChecksUI, 'confirmSave').mockResolvedValue({ ok: true, flags: [], overrides: [] });
    jest.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(true);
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
    window.currentBillId = 'p1';
});

afterEach(() => {
    jest.restoreAllMocks();
    BillingManager.clearEditState();
    PurchaseManager.setBillItems([]);
    PurchaseManager.setPendingBill(null);
    RetailSaleManager.setSaleItems([]);
    RetailSaleManager.setPendingBill(null);
    delete window.app;
    delete global.firebase;
    delete window.currentBillId;
});

describe('an adjusted bill is never edited, also when only the server copy has the adjustment (D-107)', () => {
    test('History › Edit: the latest copy read before the editor opens has an adjustment → not opened', async () => {
        jest.spyOn(FirebaseService, 'latestBill').mockResolvedValue({ bill: { ...ADJUSTED }, changed: true });
        const open = jest.spyOn(BillingManager, 'openEditor');
        await BillingManager.editBill(0, 'purchase');
        expect(open).not.toHaveBeenCalled();
        expect(BillingManager.editingBillIndex).toBeUndefined();
        expect(toasts()).toContain(ADJUSTED_MSG());
    });

    test('Save of an open edit: the server copy got an adjustment meanwhile → nothing saved', async () => {
        BillingManager.openEditor({ ...PURCHASE }, 'purchase', 0);
        jest.spyOn(FirebaseService, 'latestBill').mockResolvedValue({ bill: { ...ADJUSTED }, changed: true });
        const update = jest.spyOn(FirebaseService, 'updatePurchase').mockResolvedValue({});
        expect(await BillingManager.saveEditedBill()).toBeUndefined();
        expect(update).not.toHaveBeenCalled();
        expect(toasts()).toContain(ADJUSTED_MSG());
        expect(BillingManager.editingBillId).toBe('p1');
    });

    test('an unsaved edit restored on its bill: adjusted since → left out', async () => {
        jest.spyOn(FirebaseService, 'latestBill').mockResolvedValue({ bill: { ...ADJUSTED }, changed: true });
        const edit = await BillingManager.editToRestore({ id: 'p1', billType: 'purchase', mode: 'purchase', base: null }, { items: [rice(10, 25)] });
        expect(edit).toBeNull();
        expect(toasts()).toContain(ADJUSTED_MSG());
    });

    test('the save transaction\'s refusal ("adjusted") keeps the editor open and says why', async () => {
        BillingManager.openEditor({ ...PURCHASE }, 'purchase', 0);
        jest.spyOn(FirebaseService, 'latestBill').mockResolvedValue({ bill: { ...PURCHASE }, changed: false });
        jest.spyOn(FirebaseService, 'updatePurchase').mockRejectedValue(Object.assign(new Error('x'), { code: 'adjusted' }));
        PurchaseManager.setBillItems([rice(10, 25), rice(1, 25)]);
        expect(await BillingManager.saveEditedBill()).toBeUndefined();
        expect(toasts()).toContain(ADJUSTED_MSG());
        expect(BillingManager.editingBillId).toBe('p1');
    });
});

describe('an edit belongs to its own form', () => {
    test('a purchase open for editing: the Retail form\'s Save says to finish it, and saves nothing', async () => {
        BillingManager.openEditor({ ...PURCHASE }, 'purchase', 0);
        BillingManager.currentMode = 'sale';
        RetailSaleManager.setSaleItems([rice(2, 30)]);
        const updateP = jest.spyOn(FirebaseService, 'updatePurchase').mockResolvedValue({});
        const updateR = jest.spyOn(FirebaseService, 'updateRetailSale').mockResolvedValue({});
        const saveR = jest.spyOn(FirebaseService, 'saveRetailSale').mockResolvedValue({});
        expect(await RetailSaleManager.completeSale()).toBeUndefined();
        expect(updateP).not.toHaveBeenCalled();
        expect(updateR).not.toHaveBeenCalled();
        expect(saveR).not.toHaveBeenCalled();
        expect(toasts()).toContain(t('msg.billing.finish_purchase_edit_first', { number: PURCHASE.billNumber }));
        // The edit stays open on its own form, the sale stays on screen
        expect(BillingManager.editingBillId).toBe('p1');
        expect(RetailSaleManager.getSaleItems()).toHaveLength(1);
    });

    test('a sale open for editing: the Purchase form\'s Save and Save & print say to finish it', async () => {
        BillingManager.openEditor({ ...SALE }, 'retail', 0);
        BillingManager.currentMode = 'purchase';
        PurchaseManager.setBillItems([rice(3, 20)]);
        const save = jest.spyOn(FirebaseService, 'savePurchase').mockResolvedValue({});
        const updateR = jest.spyOn(FirebaseService, 'updateRetailSale').mockResolvedValue({});
        expect(await PurchaseManager.saveBillToHistory()).toBeUndefined();
        await PurchaseManager.printBill();
        expect(save).not.toHaveBeenCalled();
        expect(updateR).not.toHaveBeenCalled();
        expect(toasts().filter(m => m === t('msg.billing.finish_sale_edit_first', { number: SALE.billNumber }))).toHaveLength(2);
    });

    test('its own form still saves the edit', async () => {
        BillingManager.openEditor({ ...PURCHASE }, 'purchase', 0);
        jest.spyOn(FirebaseService, 'latestBill').mockResolvedValue({ bill: { ...PURCHASE }, changed: false });
        const update = jest.spyOn(FirebaseService, 'updatePurchase').mockResolvedValue({});
        PurchaseManager.setBillItems([rice(10, 25), rice(1, 25)]);
        await PurchaseManager.saveBillToHistory();
        expect(update).toHaveBeenCalledWith(expect.objectContaining({ id: 'p1' }), expect.any(Object));
    });
});
