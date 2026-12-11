/**
 * @fileoverview History screen for voided bills (#75) and edit records (#121):
 * voided bills hidden behind a toggle, greyed with a "Voided" chip and the
 * reason; the bill details banner and buttons; "Edited N× · View changes"
 * reading the records only when tapped; the Void flow (who, payments block it,
 * a reason) and the owner's delete for good.
 */
jest.mock('../firebase/firestore-service.js', () => ({
    FirebaseService: {
        db: null,
        voidedBills: jest.fn(() => []),
        voidBill: jest.fn(async () => ({})),
        deleteVoidedBill: jest.fn(async () => {}),
        loadBillEdits: jest.fn(async () => []),
        calculateStock: jest.fn(async () => ({}))
    }
}));
jest.mock('../services/printer.js', () => ({ PrinterService: {} }));
jest.mock('../services/audit.js', () => ({ AuditService: { log: jest.fn(async () => {}), entry: jest.fn((action, details) => ({ action, details })), ACTIONS: { VOID_BILL: 'VOID_BILL', DELETE_BILL: 'DELETE_BILL', DELETE_SALE: 'DELETE_SALE' } } }));
jest.mock('../ui/infinite-scroll.js', () => ({ attachOlderHistoryScroll: jest.fn() }));

import fs from 'fs';
import path from 'path';
import { AppState } from '../utils/state.js';
import { HistoryManager } from '../modules/history.js';
import { FirebaseService } from '../firebase/firestore-service.js';
import { AuditService } from '../services/audit.js';
import { UIManager } from '../ui/ui-manager.js';
import { setLang } from '../i18n/index.js';

const MODALS = fs.readFileSync(path.resolve(__dirname, '../../templates/modals.html'), 'utf8');
const NOW = Date.now();
const HOUR = 60 * 60 * 1000;
const bill = (id, extra = {}) => ({
    id, billNumber: id, userId: 'u1', createdAt: NOW - HOUR, timestamp: NOW - HOUR, customerName: 'Ramesh',
    items: [{ name: 'Wheat', qty: 10, rate: 50, total: 500 }], grandTotal: 500, billTotal: 500,
    payment: { cash: 500, online: 0, due: 0 }, ...extra
});
const VOIDED = bill('P-void', { voided: true, voidReason: 'Entered twice', voidedByName: 'Ravi', voidedAt: NOW - 1000 });

const rows = () => [...document.querySelectorAll('#historyList [data-history-item]')].map(r => [r.querySelector('.bill-row__link').textContent.replace('#', ''), r.classList.contains('is-voided')]);
const shown = (id) => document.getElementById(id).style.display !== 'none';
const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };

function answerReason(text, chip = '') {
    return jest.spyOn(UIManager, 'showModalWithHtml').mockImplementation((html) => {
        document.getElementById('modalMessage').innerHTML = html;
        if (text === null) return Promise.resolve(false);
        // the chips are bound once the dialog shows, so the tap lands after this returns
        return Promise.resolve().then(() => {
            if (chip) document.querySelector(`[data-void-reason="${chip}"]`).click();
            document.getElementById('voidNoteInput').value = text;
            return true;
        });
    });
}

beforeEach(() => {
    setLang('en');
    document.body.innerHTML = `<div id="history"><input id="historySearch" value=""><button id="historyFilterBtn"><span id="historyFilterCount" hidden></span></button>
        <label id="historyVoidedField" hidden><span id="historyVoidedText"></span><input type="checkbox" id="historyVoidedToggle"></label><div id="historyList"></div></div>${MODALS}`;
    sessionStorage.clear();
    localStorage.clear();
    HistoryManager.filter = null;
    HistoryManager.pageKey = '';
    HistoryManager.viewMode = 'card';
    HistoryManager.showVoided = { purchase: false, sale: false };
    AppState.historyLoadedFrom = 0;
    AppState.currentUser = { uid: 'u1' };
    AppState.userRole = 'owner';
    AppState.settings = {};
    AppState.purchaseHistory = [bill('P-1'), bill('P-2', { editCount: 2 })];
    AppState.retailSalesHistory = [];
    FirebaseService.voidedBills.mockImplementation((coll) => (coll === 'purchases' ? [VOIDED] : []));
    jest.spyOn(UIManager, 'showToast').mockImplementation(() => {});
    jest.spyOn(UIManager, 'showLoading').mockImplementation(() => {});
    jest.spyOn(UIManager, 'hideLoading').mockImplementation(() => {});
    window.app = {};
});

afterEach(() => {
    jest.restoreAllMocks();
    jest.clearAllMocks();
    delete window.app;
});

describe('voided bills in History (#75)', () => {
    test('hidden by default behind the "Show deleted bills (N)" switch in Filters; shown greyed with the chip and the reason', () => {
        HistoryManager.refreshHistory();
        expect(rows()).toEqual([['P-1', false], ['P-2', false]]);
        const toggle = document.getElementById('historyVoidedToggle');
        expect(document.getElementById('historyVoidedField').hidden).toBe(false);
        expect(document.getElementById('historyVoidedText').textContent).toBe('Show deleted bills (1)');
        expect(toggle.checked).toBe(false);
        expect(document.getElementById('historyFilterCount').hidden).toBe(true);
        HistoryManager.toggleVoided(); // the switch's data-onchange
        expect(rows()).toEqual([['P-void', true], ['P-1', false], ['P-2', false]]);
        expect(document.querySelector('.bill-group--voided .bill-group__title').textContent).toBe('Deleted bills (not counted anywhere)');
        const row = document.querySelector('[data-history-item].is-voided');
        expect(row.querySelector('.voided-chip').textContent).toBe('Deleted');
        expect(row.querySelector('.voided-reason').textContent).toBe('Entered twice');
        expect(toggle.checked).toBe(true);
        // Voided bills shown count as one filter on the Filters button
        expect(document.getElementById('historyFilterCount').textContent).toBe('1');
        expect(document.getElementById('historyFilterBtn').getAttribute('aria-label')).toBe('Filters (1 on)');

        // No voided bills on a tab: no switch
        AppState.retailSalesHistory = [bill('S-1')];
        HistoryManager.filterHistory('sale');
        expect(document.getElementById('historyVoidedField').hidden).toBe(true);
        expect(document.getElementById('historyFilterCount').hidden).toBe(true);
    });

    test('Table View lists them in their own group too', () => {
        HistoryManager.showVoided = { purchase: true, sale: false };
        HistoryManager.viewMode = 'table';
        HistoryManager.refreshHistory();
        expect([...document.querySelectorAll('.bill-table__row')].map(r => r.classList.contains('is-voided'))).toEqual([true, false, false]);
    });

    test('the details of a voided bill: banner with reason, who and when; no Edit, Void, Reprint or Share; the owner may delete it for good', async () => {
        await HistoryManager.viewBill('id:P-void', 'purchase');
        const banner = document.querySelector('.bill-voided-notice');
        expect(banner.textContent).toContain('Reason: Entered twice');
        expect(banner.textContent).toContain('Deleted by Ravi');
        expect(['billEditBtn', 'billVoidBtn', 'billReprintBtn', 'billShareBtn', 'billDeleteBtn'].map(shown)).toEqual([false, false, false, false, true]);
        AppState.userRole = 'manager';
        await HistoryManager.viewBill('id:P-void', 'purchase');
        expect(shown('billDeleteBtn')).toBe(false);
    });

    test('Delete permanently (owner, voided bill) asks first, then deletes it with its records', async () => {
        await HistoryManager.viewBill('id:P-void', 'purchase');
        jest.spyOn(UIManager, 'showModal').mockResolvedValue(true);
        await HistoryManager.confirmDeleteBill();
        // its audit entry goes in the delete's own batch (D-3)
        expect(FirebaseService.deleteVoidedBill).toHaveBeenCalledWith('purchases', VOIDED,
            { audit: { action: 'DELETE_BILL', details: expect.objectContaining({ billNumber: 'P-void', voided: true }) } });
        expect(AuditService.log).not.toHaveBeenCalled();
    });

    test('a delete the rules refuse says to void instead; other failures stay generic', async () => {
        await HistoryManager.viewBill('id:P-void', 'purchase');
        FirebaseService.deleteVoidedBill.mockRejectedValueOnce(Object.assign(new Error('denied'), { code: 'permission-denied' }));
        await HistoryManager.deleteBill();
        expect(UIManager.showToast).toHaveBeenLastCalledWith("Bills can't be deleted permanently; use Delete instead");
        await HistoryManager.viewBill('id:P-void', 'purchase');
        FirebaseService.deleteVoidedBill.mockRejectedValueOnce(new Error('offline'));
        await HistoryManager.deleteBill();
        expect(UIManager.showToast).toHaveBeenLastCalledWith('Failed to delete bill');
    });
});

describe('Void (#75)', () => {
    test('who sees Void: the owner; a member on their own bill inside the window, not on another\'s', async () => {
        await HistoryManager.viewBill('id:P-1', 'purchase');
        expect(['billEditBtn', 'billVoidBtn', 'billDeleteBtn'].map(shown)).toEqual([true, true, false]);
        AppState.userRole = 'staff';
        await HistoryManager.viewBill('id:P-1', 'purchase');
        expect(shown('billVoidBtn')).toBe(true);
        AppState.currentUser = { uid: 'u2' };
        await HistoryManager.viewBill('id:P-1', 'purchase');
        expect(shown('billVoidBtn')).toBe(false);
    });

    test('Delete asks once (reason optional), voids, logs it and closes the details', async () => {
        AppState.userRole = 'staff';
        await HistoryManager.viewBill('id:P-1', 'purchase');
        const ask = answerReason('  Entered twice ');
        await HistoryManager.confirmVoidBill();
        await flush();
        expect(ask).toHaveBeenCalledWith(expect.stringContaining('voidNoteInput'), 'Delete this bill?', true, { confirmLabel: 'Delete bill', danger: true });
        // its audit entry goes in the void's own transaction (D-3)
        expect(FirebaseService.voidBill).toHaveBeenCalledWith('purchases', AppState.purchaseHistory[0], 'Entered twice',
            { audit: { action: 'VOID_BILL', details: expect.objectContaining({ billNumber: 'P-1', billType: 'purchase', amount: 500, reason: 'Entered twice' }) } });
        expect(AuditService.log).not.toHaveBeenCalled();
        expect(UIManager.showToast).toHaveBeenCalledWith('Bill deleted');
        expect(document.getElementById('billDetailsOverlay').classList.contains('active')).toBe(false);
    });

    test('no reason is needed: Delete goes ahead with none; a chip and a note are saved together; a cancel deletes nothing', async () => {
        await HistoryManager.viewBill('id:P-1', 'purchase');
        answerReason(null);
        await HistoryManager.confirmVoidBill();
        expect(FirebaseService.voidBill).not.toHaveBeenCalled();
        answerReason('');
        await HistoryManager.confirmVoidBill();
        await flush();
        expect(FirebaseService.voidBill).toHaveBeenLastCalledWith('purchases', AppState.purchaseHistory[0], '',
            { audit: { action: 'VOID_BILL', details: expect.objectContaining({ billNumber: 'P-1', reason: null }) } });
        await HistoryManager.viewBill('id:P-2', 'purchase');
        answerReason(' typed twice ', 'Duplicate');
        await HistoryManager.confirmVoidBill();
        await flush();
        expect(FirebaseService.voidBill).toHaveBeenLastCalledWith('purchases', AppState.purchaseHistory[1], 'Duplicate · typed twice', expect.anything());
    });

    test('a deleted bill without a reason shows "—"', async () => {
        FirebaseService.voidedBills.mockImplementation((coll) => (coll === 'purchases' ? [{ ...VOIDED, voidReason: '' }] : []));
        await HistoryManager.viewBill('id:P-void', 'purchase');
        expect(document.querySelector('.bill-voided-notice').textContent).toContain('Reason: —');
    });

    test('a bill with payments recorded after it was saved is not voided, and the user is told why', async () => {
        AppState.purchaseHistory = [bill('P-1', { payments: [{ amount: 100, cash: 100 }] })];
        await HistoryManager.viewBill('id:P-1', 'purchase');
        const modal = jest.spyOn(UIManager, 'showModal').mockResolvedValue(true);
        const ask = answerReason('Entered twice');
        await HistoryManager.confirmVoidBill();
        expect(modal.mock.calls[0][0]).toMatch(/payments recorded after it was saved/);
        expect(ask).not.toHaveBeenCalled();
        expect(FirebaseService.voidBill).not.toHaveBeenCalled();
    });

    test('offline: needs the internet', async () => {
        jest.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);
        await HistoryManager.viewBill('id:P-1', 'purchase');
        await HistoryManager.confirmVoidBill();
        expect(UIManager.showToast).toHaveBeenCalledWith('Deleting a bill needs the internet.');
        expect(FirebaseService.voidBill).not.toHaveBeenCalled();
    });
});

describe('edit history in the bill details (#121)', () => {
    const EDITS = [
        { n: 1, at: NOW - 3 * HOUR, byName: 'Ravi', reason: 'Wrong rate', fields: { grandTotal: { before: 450, after: 500 } }, lines: [] },
        { n: 2, at: NOW - 2 * HOUR, byName: 'Amit', reason: '', fields: { customerName: { before: 'Ramsh', after: 'Ramesh' } }, lines: [] }
    ];

    test('"Edited 2× · View changes" reads the records only when tapped, once', async () => {
        FirebaseService.loadBillEdits.mockResolvedValue(EDITS);
        await HistoryManager.viewBill('id:P-2', 'purchase');
        expect(document.querySelector('.bill-edits__count').textContent).toBe('Edited 2×');
        expect(FirebaseService.loadBillEdits).not.toHaveBeenCalled();
        await HistoryManager.showEdits();
        expect(FirebaseService.loadBillEdits).toHaveBeenCalledWith('purchases', AppState.purchaseHistory[1]);
        const list = document.getElementById('billEditsList');
        // D-102: an edit saved without a reason shows no Reason line
        expect([...list.querySelectorAll('.bill-edit__reason')].map(e => e.textContent)).toEqual(['Reason: Wrong rate']);
        expect(list.querySelectorAll('.bill-edit')).toHaveLength(2);
        expect(list.querySelectorAll('.bill-edit')[1].textContent).not.toContain('Reason');
        expect([...list.querySelectorAll('li')].map(e => e.textContent)).toEqual(['Total: ₹450 → ₹500', 'Party: Ramsh → Ramesh']);
        expect(document.getElementById('billEditsToggle').textContent).toBe('Hide changes');
        await HistoryManager.showEdits();
        expect(list.hidden).toBe(true);
        await HistoryManager.showEdits();
        expect(list.hidden).toBe(false);
        expect(FirebaseService.loadBillEdits).toHaveBeenCalledTimes(1);
    });

    test('never-edited bills show nothing; a failed read says so', async () => {
        await HistoryManager.viewBill('id:P-1', 'purchase');
        expect(document.getElementById('billEditsBox')).toBeNull();
        FirebaseService.loadBillEdits.mockRejectedValue(new Error('offline'));
        jest.spyOn(console, 'error').mockImplementation(() => {});
        await HistoryManager.viewBill('id:P-2', 'purchase');
        await HistoryManager.showEdits();
        expect(document.getElementById('billEditsList').textContent).toBe("Couldn't load the changes. Check the internet and try again.");
    });

    test('in Hindi', async () => {
        setLang('hi');
        FirebaseService.loadBillEdits.mockResolvedValue(EDITS.slice(0, 1));
        await HistoryManager.viewBill('id:P-2', 'purchase');
        expect(document.querySelector('.bill-edits__count').textContent).toBe('2 बार बदला गया');
        await HistoryManager.showEdits();
        expect(document.querySelector('.bill-edit__reason').textContent).toBe('कारण: Wrong rate');
        expect(document.querySelector('#billEditsList li').textContent).toBe('कुल: ₹450 → ₹500');
        setLang('en');
    });
});
