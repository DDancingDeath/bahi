/**
 * @fileoverview Labour on a retail sale (D-130; BF-SALE-LAB, BF-RECEIVABLE, SALE-LAB): typed only, 0 by
 * default, added to what the customer pays. The form on the real billing.html: totals, ticks, Rest → due,
 * checks, save, edit, draft, auto-save, Clear with Undo; then the slip, the WhatsApp text and History.
 */
import fs from 'fs';
import path from 'path';
import { BillingManager } from '../modules/billing.js';
import { PurchaseManager } from '../modules/purchase.js';
import { RetailSaleManager } from '../modules/retail-sale.js';
import { HistoryManager } from '../modules/history.js';
import * as BillDrafts from '../firebase/repos/bill-drafts.js';
import { FirebaseService } from '../firebase/firestore-service.js';
import { PrinterService, loadReceiptDrawing } from '../services/printer.js';
import { AuditService } from '../services/audit.js';
import { UIManager } from '../ui/ui-manager.js';
import { AppState } from '../utils/state.js';
import { Helpers } from '../utils/helpers.js';
import { setLang } from '../i18n/index.js';
import { computeRetailTotals, readSaleLabour } from '../utils/calc/billing.js';
import { billLineTotal, billTotal, saleLabour } from '../utils/money.js';
import { billEditChanges, describeEdit } from '../utils/bill-edits.js';
import { buildBillShareCaption, buildBillShareText, buildDraftShareText } from '../utils/bill-share.js';
import { shareBill, shareBillImage } from '../services/bill-image-share.js';
import { afterBillSaved } from '../ui/bill-send-ticks.js';

jest.mock('../firebase/repos/bill-drafts.js', () => ({
    getAutoSave: jest.fn(),
    saveAutoSave: jest.fn().mockResolvedValue(undefined),
    deleteAutoSave: jest.fn().mockResolvedValue(undefined),
    saveDraft: jest.fn().mockResolvedValue(undefined),
    getDraft: jest.fn(),
    deleteDraft: jest.fn().mockResolvedValue(undefined),
    countDrafts: jest.fn().mockResolvedValue(0),
    loadItemFrequency: jest.fn().mockResolvedValue(null),
    addItemFrequency: jest.fn().mockResolvedValue(undefined)
}));
jest.mock('../services/bill-image-share.js', () => ({ shareBill: jest.fn().mockResolvedValue(true), shareBillImage: jest.fn().mockResolvedValue('web') }));

const BILLING = fs.readFileSync(path.join(__dirname, '..', '..', 'templates', 'billing.html'), 'utf8');
const $ = (id) => document.getElementById(id);
const text = (id) => $(id).textContent;
const rice = (kg = 10, rate = 30) => ({ itemId: 'rice', name: 'Rice', qty: kg, rate, total: kg * rate, packets: 1, weights: [kg] });

/** 10 kg × ₹30 + ₹20 labour, ₹200 cash and ₹120 due. */
const BILL = {
    id: 's1', billNumber: 'S20261224-001', type: 'retail', isPurchase: false, userId: 'u1', customerName: 'Sita',
    date: '2026-12-24T10:00:00', timestamp: new Date('2026-12-24T10:00:00').getTime(), items: [rice()],
    total: 320, laborCharges: 20, totalPackets: 1, cashPayment: 200, onlinePayment: 0,
    payment: { online: 0, cash: 200, due: 120, total: 320 }
};
/** The same sale as every bill before D-130: no labour field. */
const OLD = (() => { const { laborCharges, ...b } = BILL; return { ...b, total: 300, payment: { online: 0, cash: 200, due: 100, total: 300 } }; })();

let saveRetailSale;
let updateRetailSale;

function typeIn(id, value) {
    $(id).value = String(value);
    if (id === 'saleLabour') RetailSaleManager.updateSaleTotals();
    else RetailSaleManager.updateSalePaymentTotal();
}

function newSale(labour, { cash = '', due = '', name = 'Sita' } = {}) {
    BillingManager.currentMode = 'sale';
    RetailSaleManager.setSaleItems([rice()]);
    RetailSaleManager.renderSalesBill();
    if (labour !== undefined) typeIn('saleLabour', labour);
    typeIn('saleCashPayment', cash);
    typeIn('saleDueAmount', due);
    $('saleCustomerName').value = name;
}

beforeEach(() => {
    setLang('en');
    document.body.innerHTML = `<main><div id="billing" class="tab active">${BILLING}</div></main><div id="modalOverlay"></div>
        <div id="billDetailsOverlay"><div id="billDetailsContent"></div></div><div id="billDetailsActions"></div><div id="draftsOverlay"></div>`;
    global.firebase = { auth: () => ({ currentUser: { uid: 'u1', email: 'o@x' } }) };
    window.app = { nav: { showTab: jest.fn() }, billing: BillingManager };
    window.matchMedia = jest.fn(() => ({ matches: false }));
    ['showToast', 'hapticFeedback', 'showLoading', 'hideLoading'].forEach(m => jest.spyOn(UIManager, m).mockImplementation(() => {}));
    jest.spyOn(UIManager, 'withLoading').mockImplementation(async (fn) => fn());
    jest.spyOn(UIManager, 'showModal').mockResolvedValue(true);
    jest.spyOn(UIManager, 'showModalWithHtml').mockImplementation(async (html) => {
        const box = document.createElement('div');
        box.innerHTML = html;
        document.body.appendChild(box);
        return true;
    });
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(true);
    jest.spyOn(AuditService, 'log').mockResolvedValue(undefined);
    jest.spyOn(Helpers, 'generateBillNumber').mockImplementation(async (p) => `${p}20261224-001`);
    jest.spyOn(BillingManager, '_refreshAfterEdit').mockImplementation(() => {});
    saveRetailSale = jest.spyOn(FirebaseService, 'saveRetailSale').mockImplementation(async () => {});
    updateRetailSale = jest.spyOn(FirebaseService, 'updateRetailSale').mockImplementation(async (b) => b);
    jest.spyOn(FirebaseService, 'latestBill').mockImplementation(async (_coll, bill) => ({ bill, changed: false }));
    Object.assign(AppState, {
        currentUser: { uid: 'u1' }, userName: 'Owner', userRole: 'owner', settings: {}, stock: { rice: { quantity: 500, rate: 20 } }, stockReady: true,
        items: [{ id: 'rice', name: 'Rice', hindiName: 'चावल', saleRates: [30] }], purchaseHistory: [], salesHistory: [], retailSalesHistory: []
    });
    BillingManager.init();
    BillingManager.clearEditState();
    BillingManager.pendingRecovery = null;
    BillDrafts.saveDraft.mockClear();
    BillDrafts.saveAutoSave.mockClear();
    shareBill.mockClear();
    shareBillImage.mockClear();
});

afterEach(() => {
    BillingManager.clearEditState();
    RetailSaleManager.setSaleItems([]);
    RetailSaleManager.setSaleWeights([]);
    RetailSaleManager.setPendingBill(null);
    PurchaseManager.setBillItems([]);
    AppState.retailSalesHistory = [];
    AppState.items = [];
    jest.restoreAllMocks();
    delete window.app;
    delete global.firebase;
});

describe('calculation', () => {
    test('labour is added to the lines; 0 (or none) gives the lines alone', () => {
        expect(computeRetailTotals([rice()], 20)).toMatchObject({ total: 320, screenTotal: 320, kg: 10, lines: 1 });
        expect(computeRetailTotals([rice()], 0)).toEqual(computeRetailTotals([rice()]));
    });

    test.each([
        ['', true, 0], ['  ', true, 0], ['0', true, 0], ['20', true, 20], ['1,250', true, 1250], ['२०', true, 20], ['12.5', true, 13], ['020', true, 20],
        ['-20', false, 0], ['abc', false, 0], ['20x', false, 0], ['-', false, 0], ['1e3', false, 0]
    ])('the box "%s": ok %s, ₹%s', (typed, ok, amount) => {
        expect(readSaleLabour(typed)).toEqual({ ok, amount });
    });

    test('SALE-LAB of a stored bill: part of its total, or 0', () => {
        expect([saleLabour(BILL), billLineTotal(BILL, false), billTotal(BILL)]).toEqual([20, 300, 320]);
        expect([saleLabour(OLD), billLineTotal(OLD, false), billTotal(OLD)]).toEqual([0, 300, 300]);
        // Edited by an app version that doesn't know the field: the total is the lines alone again
        expect(saleLabour({ ...BILL, total: 300, saleTotal: 300 })).toBe(0);
    });
});

describe('the form', () => {
    test('starts at 0, fills nothing by itself, and Sale total stays hidden', () => {
        RetailSaleManager.setSaleItems([rice(80)]);
        RetailSaleManager.renderSalesBill();
        expect($('saleLabour').value).toBe('0');
        expect($('saleTotal').closest('.total-line').hidden).toBe(true);
        expect([text('amountReceivable'), text('barReceivable')]).toEqual(['2,400', '2,400']);
    });

    test('every figure follows the labour: receivable, bar, not split yet, ticks, Rest → due, whole bill', () => {
        newSale(20, { cash: 200 });
        expect([text('saleTotal'), text('amountReceivable'), text('barReceivable'), text('saleSplitRemaining')]).toEqual(['300', '320', '320', '₹120 left']);
        expect($('saleTotal').closest('.total-line').hidden).toBe(false);
        RetailSaleManager.putRestInDue();
        expect($('saleDueAmount').value).toBe('120');
        typeIn('saleDueAmount', '');
        $('saleOnlineCheckbox').checked = true;
        RetailSaleManager.fillReceivableAmount('online');
        expect($('saleOnlinePayment').value).toBe('120');
        RetailSaleManager.fillWholeBill('cash');
        expect([$('saleCashPayment').value, $('saleOnlinePayment').value]).toEqual(['320', '0']);
        typeIn('saleLabour', 0);
        expect([text('amountReceivable'), text('saleSplitRemaining')]).toEqual(['300', '₹20 extra']);
        expect($('saleTotal').closest('.total-line').hidden).toBe(true);
    });

    test('saved with its labour in the total; the next bill starts at 0', async () => {
        newSale(20, { cash: 200, due: 120 });
        const saved = await RetailSaleManager.completeSale();
        expect(saved).toMatchObject({ total: 320, laborCharges: 20, cashPayment: 200, payment: { cash: 200, online: 0, due: 120, total: 320 } });
        expect(saved.payment).not.toHaveProperty('ignoredDiff');
        expect([$('saleLabour').value, text('amountReceivable')]).toEqual(['0', '0']);
    });

    test.each([['0'], ['']])('labour "%s" saves the same record as before D-130', async (labour) => {
        newSale(labour, { cash: 300 });
        const saved = await RetailSaleManager.completeSale();
        expect(saved).toMatchObject({ total: 300, payment: { cash: 300, online: 0, due: 0, total: 300 } });
        expect(saved).not.toHaveProperty('laborCharges');
    });

    test('small differences count from the total with labour (BF-IGNORE)', async () => {
        newSale(3, { cash: 300 });
        expect((await RetailSaleManager.completeSale()).payment).toEqual({ online: 0, cash: 300, due: 0, total: 300, ignoredDiff: 3 });
        newSale(20, { cash: 300 });
        expect(await RetailSaleManager.completeSale()).toBeUndefined();
    });

    test.each([['-20'], ['abc']])('"%s" is refused at Save and Share, shown at the box', async (bad) => {
        newSale(bad, { cash: 300 });
        expect(await RetailSaleManager.completeSale()).toBeUndefined();
        expect(saveRetailSale).not.toHaveBeenCalled();
        expect($('saleLabour').getAttribute('aria-invalid')).toBe('true');
        expect(document.querySelector('#saleSection').textContent).toContain('Labour must be 0 or more');
        await RetailSaleManager.shareSaleWhatsApp();
        expect(shareBill).not.toHaveBeenCalled();
    });

    test('labour alone is not a bill: at least one line is needed', async () => {
        BillingManager.currentMode = 'sale';
        typeIn('saleLabour', 20);
        typeIn('saleCashPayment', 20);
        expect(await RetailSaleManager.completeSale()).toBeUndefined();
        expect(saveRetailSale).not.toHaveBeenCalled();
    });
});

describe('editing a saved sale', () => {
    async function edit(bill, change) {
        AppState.retailSalesHistory = [bill];
        BillingManager.openEditor(bill, 'retail', 0);
        change();
        return BillingManager.saveEditedBill();
    }

    test('opens with its labour; a comment-only edit keeps the money', async () => {
        const saved = await edit(BILL, () => {
            expect([$('saleLabour').value, text('amountReceivable'), $('saleDueAmount').value]).toEqual(['20', '320', '120']);
            $('saleComments').value = 'note';
        });
        expect(saved).toMatchObject({ total: 320, laborCharges: 20, payment: BILL.payment, comments: 'note' });
        expect(Object.keys(billEditChanges(BILL, saved).fields)).toEqual([]);
    });

    test.each([
        [50, 350, 150, ['Total: ₹320 → ₹350', 'Labour: ₹20 → ₹50', 'Due: ₹120 → ₹150']],
        [0, 300, 100, ['Total: ₹320 → ₹300', 'Labour: ₹20 → ₹0', 'Due: ₹120 → ₹100']]
    ])('labour changed to ₹%s: total, due and the edit record', async (labour, total, due, lines) => {
        const saved = await edit(BILL, () => {
            typeIn('saleLabour', labour);
            typeIn('saleDueAmount', '');
            RetailSaleManager.putRestInDue();
        });
        expect(saved).toMatchObject({ total, saleTotal: total, laborCharges: labour, payment: { cash: 200, due, total } });
        expect(describeEdit({ fields: billEditChanges(BILL, saved).fields }, 'en')).toEqual(lines);
        expect($('saleLabour').value).toBe('0');
    });

    test('only the labour changed: the old split no longer adds up, so nothing is saved', async () => {
        expect(await edit(BILL, () => typeIn('saleLabour', 50))).toBeUndefined();
        expect(updateRetailSale).not.toHaveBeenCalled();
    });

    test('an old bill without the field opens at 0 and never gains it', async () => {
        const saved = await edit(OLD, () => {
            expect([$('saleLabour').value, text('amountReceivable')]).toEqual(['0', '300']);
            RetailSaleManager.setSaleItems([rice(11)]);
            RetailSaleManager.renderSalesBill();
            typeIn('saleDueAmount', '');
            RetailSaleManager.putRestInDue();
        });
        expect(saved).toMatchObject({ total: 330, payment: { cash: 200, due: 130 } });
        expect(saved).not.toHaveProperty('laborCharges');
    });

    test('Cancel edit, then Undo, brings a labour typed in the edit back', () => {
        AppState.retailSalesHistory = [BILL];
        BillingManager.openEditor(BILL, 'retail', 0);
        typeIn('saleLabour', 45);
        BillingManager.cancelEdit();
        expect($('saleLabour').value).toBe('0');
        document.querySelector('#undoBar .undo-bar-btn').click();
        expect([$('saleLabour').value, text('amountReceivable')]).toEqual(['45', '345']);
    });
});

describe('kept while a bill is unfinished', () => {
    test('Clear puts 0 back; Undo brings the labour back', async () => {
        newSale(20);
        expect(BillingManager.clearSummary()).toContain('₹320');
        const asked = BillingManager.confirmClear();
        await Promise.resolve();
        document.querySelector('.clear-bill-sheet [data-choice="clear"]').click();
        await asked;
        expect($('saleLabour').value).toBe('0');
        document.querySelector('#undoBar .undo-bar-btn').click();
        expect([$('saleLabour').value, text('amountReceivable')]).toEqual(['20', '320']);
    });

    test('a draft keeps it; a draft without labour never leaves one in the box', async () => {
        newSale(20);
        await BillingManager.saveDraft();
        const draft = BillDrafts.saveDraft.mock.calls[0][0];
        expect(draft).toMatchObject({ mode: 'sale', laborCharges: 20, saleTotal: 300 });
        expect($('saleLabour').value).toBe('0');
        BillingManager.applyDraft(draft);
        expect([$('saleLabour').value, text('amountReceivable')]).toEqual(['20', '320']);
        const { laborCharges, ...older } = draft;
        BillingManager.applyDraft(older);
        expect([$('saleLabour').value, text('amountReceivable')]).toEqual(['0', '300']);
    });

    test('the auto-save keeps and restores it', async () => {
        newSale(20);
        await BillingManager.autoSaveToCloud();
        const auto = BillDrafts.saveAutoSave.mock.calls[0][1];
        expect(auto.sale).toMatchObject({ laborCharges: 20, saleTotal: 300 });
        RetailSaleManager.clearSale();
        expect($('saleLabour').value).toBe('0');
        await BillingManager.recoverAutoSave(auto);
        expect([$('saleLabour').value, text('amountReceivable')]).toEqual(['20', '320']);
    });

    test('an unsaved bill moved to Drafts from the banner keeps it', () => {
        BillingManager.pendingRecovery = { userId: 'u1', mode: 'sale', sale: { items: [rice()], laborCharges: 20, saleTotal: 300 } };
        BillingManager.keepRecoveryAsDrafts();
        expect(BillDrafts.saveDraft.mock.calls[0][0]).toMatchObject({ mode: 'sale', laborCharges: 20 });
    });
});

describe('what the customer and History see', () => {
    const drawn = [];
    let getContext;
    beforeAll(() => loadReceiptDrawing());
    beforeEach(() => {
        drawn.length = 0;
        getContext = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function () {
            return {
                canvas: this, scale: () => {}, fillRect: () => {}, drawImage: () => {}, putImageData: () => {},
                fillText: (s) => drawn.push(String(s)), measureText: (s) => ({ width: String(s).length * 9 }),
                createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
                getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4).fill(255) })
            };
        };
    });
    afterEach(() => { HTMLCanvasElement.prototype.getContext = getContext; });

    const slip = (bill) => {
        drawn.length = 0;
        PrinterService.manager._renderBillCanvas(bill, 384, {});
        return drawn.slice(drawn.findIndex(s => s === 'Total:'));
    };

    test('the slip: lines, Labour, Total, then the payment; no Labour line without labour', () => {
        expect(slip(BILL).slice(0, 10)).toEqual(['Total:', '₹300', 'Labour:', '₹20', 'Total:', '₹320', 'Cash:', '₹200', 'Due:', '₹120']);
        expect(slip(OLD).slice(0, 6)).toEqual(['Total:', '₹300', 'Cash:', '₹200', 'Due:', '₹100']);
    });

    test('the WhatsApp text of a saved bill and its caption', () => {
        const lines = buildBillShareText(BILL, 'retail').split('\n');
        const from = lines.indexOf('*Total: ₹300*');
        expect(lines.slice(from, from + 5)).toEqual(['*Total: ₹300*', 'Labour: ₹20', '*Payable: ₹320*', 'Cash: ₹200', 'Due: ₹120']);
        expect(buildBillShareCaption(BILL, 'retail')).toContain('₹320 · Due ₹120');
        expect(buildBillShareText(OLD, 'retail')).not.toContain('Labour');
    });

    test('Share draft (the WhatsApp button of the action bar): the picture and the text hold the labour', async () => {
        newSale(20, { cash: 200, due: 120 });
        await RetailSaleManager.shareSaleWhatsApp();
        const [draft, { text: message }] = shareBill.mock.calls[0];
        expect(draft).toMatchObject({ total: 320, laborCharges: 20 });
        expect(slip(draft).slice(0, 6)).toEqual(['Total:', '₹300', 'Labour:', '₹20', 'Total:', '₹320']);
        expect(message).toContain('*Total: ₹300*\nLabour: ₹20\n*Payable: ₹320*');
        expect(buildDraftShareText({ kind: 'retail', items: [rice()], total: 300, labour: 0 })).not.toContain('Labour');
    });

    test.each([['the customer', 'wa'], ['the group', 'group']])('the picture sent to %s after a save (D-129) holds the labour and the total', async (_who, tick) => {
        newSale(20, { cash: 200, due: 120 });
        const saved = await RetailSaleManager.completeSale();
        await afterBillSaved({ mobile: '9876543210', wa: false, group: false, contact: false, [tick]: true }, { ...saved, customerPhone: '9876543210' }, 'retail');
        expect(shareBillImage).toHaveBeenCalledTimes(1);
        expect(slip(shareBillImage.mock.calls[0][0]).slice(0, 10)).toEqual(['Total:', '₹300', 'Labour:', '₹20', 'Total:', '₹320', 'Cash:', '₹200', 'Due:', '₹120']);
    });

    test('History › bill: Sale total, Labour, Total receivable; without labour only Sale total', async () => {
        const totals = async (bill) => {
            AppState.retailSalesHistory = [bill];
            await HistoryManager.viewBill(`id:${bill.id}`, 'retail');
            return [...document.querySelectorAll('.bill-view-total')].map(r => r.textContent.replace(/\s+/g, ' ').trim());
        };
        expect(await totals(BILL)).toEqual(['Sale total ₹300', 'Labour ₹20', 'Total receivable ₹320']);
        expect(await totals(OLD)).toEqual(['Sale total ₹300']);
    });
});
