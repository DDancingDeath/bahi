// D-107 (DUE-ADJUST): the purchase save adjusts the supplier's advance after the bill is saved, and says so when it can't.
import { PurchaseManager } from '../modules/purchase.js';
import { FirebaseService } from '../firebase/firestore-service.js';
import { AppState } from '../utils/state.js';
import { addedDueRecord, adjustUpdate } from '../utils/added-dues.js';
import { PrinterService } from '../services/printer.js';
import { AuditService } from '../services/audit.js';
import { BillChecksUI } from '../ui/bill-highlight.js';
import { UIManager } from '../ui/ui-manager.js';
import { Helpers } from '../utils/helpers.js';
import { buildBillShareText, receiptPaymentLines } from '../utils/bill-share.js';

const advance = addedDueRecord({ id: 'a1', party: 'Ramesh', dir: 'theyOwe', amount: 200, mode: 'cash', note: '', at: new Date(), userId: 'u', userName: 'O' });
const bill = { id: 'p1', billNumber: 'P-1', customerName: 'Ramesh', grandTotal: 300, payment: { cash: 100, online: 0, due: 200 } };
const online = Object.getOwnPropertyDescriptor(window.navigator, 'onLine') || Object.getOwnPropertyDescriptor(Object.getPrototypeOf(window.navigator), 'onLine');

describe('purchase.adjustAfterSave (DUE-ADJUST)', () => {
    beforeEach(() => {
        AppState.retailSalesHistory = [advance];
        AppState.salesHistory = [];
        FirebaseService.adjustAdvance = jest.fn().mockResolvedValue({});
    });
    afterEach(() => {
        if (online) Object.defineProperty(Object.getPrototypeOf(window.navigator), 'onLine', online);
    });

    test('settles min(advance, the bill\'s due) in one call; nothing when there is no advance', async () => {
        await expect(PurchaseManager.adjustAfterSave(bill)).resolves.toEqual({ amount: 200, missed: null });
        expect(FirebaseService.adjustAdvance).toHaveBeenCalledWith({ id: 'p1' }, [{ id: 'a1', part: 200 }], expect.objectContaining({ id: 'adj_p1' }), expect.objectContaining({ id: 'adj_p1' }));
        AppState.retailSalesHistory = [];
        await expect(PurchaseManager.adjustAfterSave(bill)).resolves.toEqual({ amount: 0, missed: null });
    });

    test('offline or refused: nothing adjusted, and the message for the save\'s one toast says so', async () => {
        FirebaseService.adjustAdvance = jest.fn().mockRejectedValue(Object.assign(new Error('x'), { code: 'exceeds-due' }));
        const failed = await PurchaseManager.adjustAfterSave(bill);
        expect(failed.amount).toBe(0);
        expect(failed.missed).toMatch(/advance \(₹200\) was not adjusted/);
        Object.defineProperty(Object.getPrototypeOf(window.navigator), 'onLine', { configurable: true, get: () => false });
        const offline = await PurchaseManager.adjustAfterSave(bill);
        expect(offline.missed).toMatch(/No internet/);
    });
});

describe('Save & print with "Adjust advance" ticked (DUE-ADJUST)', () => {
    const DOM = `
      <select id="billItem"><option value=""></option></select>
      <input id="billRate"><input id="newWeight"><div id="weightsDisplay"></div>
      <span id="totalWeights">0</span><span id="totalPackets">0</span>
      <table id="billTable"><tbody></tbody></table><div id="weightBreakdownSection"></div>
      <span id="billTotal">0</span><span id="totalPacketsInBill">0</span>
      <input type="checkbox" id="autoLaborCharge"><input id="manualLaborCharges" value="0"><span id="laborCalculation"></span>
      <span id="amountPayable">0</span><span id="totalPayment">0</span>
      <input id="onlinePayment"><input id="cashPayment" value="100"><input id="dueAmount" value="200"><strong id="purchaseSplitRemaining"></strong>
      <input type="checkbox" id="onlineCheckbox"><input type="checkbox" id="cashCheckbox" checked><input type="checkbox" id="dueCheckbox" checked>
      <input id="customerName" value="Ramesh"><input id="billComments"><input type="checkbox" id="billPrintComments">
      <div id="purchaseAdvanceAdjust"><input type="checkbox" id="advanceAdjust" checked></div>
      <button id="saveBillBtn"></button><button id="printBillBtn"></button>`;
    const order = [];
    let printed = null;

    beforeEach(() => {
        document.body.innerHTML = DOM;
        order.length = 0;
        printed = null;
        AppState.retailSalesHistory = [advance];
        AppState.salesHistory = [];
        AppState.settings = {};
        AppState.currentUser = { uid: 'u1' };
        AppState.userRole = 'owner';
        PurchaseManager.setBillItems([{ name: 'Rice', qty: 10, rate: 30, total: 300 }]);
        PurchaseManager.setPendingBill(null);
        jest.spyOn(UIManager, 'showToast').mockImplementation(() => {});
        jest.spyOn(UIManager, 'showLoading').mockImplementation(() => {});
        jest.spyOn(UIManager, 'hideLoading').mockImplementation(() => {});
        jest.spyOn(UIManager, 'hapticFeedback').mockImplementation(() => {});
        jest.spyOn(Helpers, 'generateBillNumber').mockResolvedValue('P-9');
        jest.spyOn(AuditService, 'log').mockResolvedValue(undefined);
        jest.spyOn(BillChecksUI, 'confirmSave').mockResolvedValue({ ok: true, flags: [], overrides: [] });
        jest.spyOn(PrinterService, 'beforeSavePrint').mockResolvedValue('print');
        FirebaseService.savePurchase = jest.fn(async (b) => { order.push('save'); return b; });
        FirebaseService.saveUnconfirmed = jest.fn(() => false);
        FirebaseService.savedOnPhoneOnly = jest.fn(() => false);
        FirebaseService.adjustAdvance = jest.fn(async (p, parts, entry) => {
            order.push('adjust');
            const purchase = { payment: { cash: 100, online: 0, due: 200 }, payments: [] };
            return { purchase: adjustUpdate(purchase, 200, { ...entry, kind: 'adjust', amount: 200, cash: 0, online: 0 }).update, advances: [] };
        });
        jest.spyOn(PrinterService, 'printBill').mockImplementation(async (bill) => {
            order.push('print');
            printed = JSON.parse(JSON.stringify(bill));
            return true;
        });
    });
    afterEach(() => {
        jest.restoreAllMocks();
        PurchaseManager.setBillItems([]);
        PurchaseManager.setPendingBill(null);
    });

    test('prints only after the advance is adjusted, with From advance on the slip, the picture and the text', async () => {
        await PurchaseManager.printBill();
        expect(order).toEqual(['save', 'adjust', 'print']);
        expect(printed.payment).toMatchObject({ cash: 100, due: 0, adjusted: 200 });
        expect(receiptPaymentLines(printed, true).map(l => [l.key, l.amount])).toEqual([['ui.history.cash', 100], ['ui.print.from_advance', 200]]);
        expect(buildBillShareText(printed, 'purchase', { copy: false })).toMatch(/From advance: ₹200/);
        expect(buildBillShareText(printed, 'purchase', { copy: false })).not.toMatch(/Due: /);
    });

    test('unticked: nothing adjusted, the slip shows the due', async () => {
        document.getElementById('advanceAdjust').checked = false;
        await PurchaseManager.printBill();
        expect(FirebaseService.adjustAdvance).not.toHaveBeenCalled();
        expect(printed.payment).toMatchObject({ cash: 100, due: 200 });
        expect(receiptPaymentLines(printed, true).map(l => l.key)).toEqual(['ui.history.cash', 'ui.bill.due']);
    });
});