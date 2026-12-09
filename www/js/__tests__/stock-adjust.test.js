/**
 * @fileoverview Stock adjustment rules (#72): remove capped at stock, reason
 * required, "set to 0" allowed, replay never goes negative, list refreshes.
 */

jest.mock('../firebase/firestore-service.js', () => ({
    FirebaseService: {
        startSaveStockAdjustment: jest.fn(() => ({ record: {}, committed: Promise.resolve() })),
        calculateStock: jest.fn(async () => ({})),
        getStock: jest.fn(async () => ({})),
        setItemLowStock: jest.fn(async () => {})
    }
}));
jest.mock('../ui/ui-manager.js', () => ({
    UIManager: {
        showToast: jest.fn(),
        showModal: jest.fn(async () => true),
        withLoading: jest.fn(async (fn) => fn())
    },
    openSheet: jest.fn((el) => el.classList.add('active')),
    closeSheet: jest.fn((el) => el.classList.remove('active'))
}));
jest.mock('../ui/infinite-scroll.js', () => ({ attachOlderHistoryScroll: jest.fn() }));

import { FirebaseService } from '../firebase/firestore-service.js';
import { UIManager } from '../ui/ui-manager.js';
import { AppState } from '../utils/state.js';
import { StockManager } from '../modules/stock.js';
import { planStockAdjustment, adjustReasonText, reversalPlan, canReverseAdjustment, stockCountPlan, restockCost, lastPurchaseRate } from '../utils/stock-adjust.js';
import { lowStockItems, lowStockLevel, lowStockCommonLevel, attentionStockRows } from '../utils/stock-check.js';
import { computeStock } from '../utils/stock-replay.js';
import { startFreshness, resetFreshness } from '../utils/data-freshness.js';

describe('planStockAdjustment', () => {
    const base = { currentStock: 10, reasonCode: 'damage' };

    test('remove more than stock is capped at the stock on hand', () => {
        const p = planStockAdjustment({ ...base, adjustType: 'remove', quantity: 25 });
        expect(p).toMatchObject({ ok: true, quantity: 10, rawQuantity: 25, newStock: 0, capped: true });
    });

    test('remove with no stock is refused', () => {
        expect(planStockAdjustment({ ...base, currentStock: 0, adjustType: 'remove', quantity: 1 }).ok).toBe(false);
    });

    test('set to 0 is allowed; add/remove of 0 and negatives are not', () => {
        expect(planStockAdjustment({ ...base, adjustType: 'set', quantity: 0 })).toMatchObject({ ok: true, newStock: 0 });
        expect(planStockAdjustment({ ...base, adjustType: 'add', quantity: 0 }).ok).toBe(false);
        expect(planStockAdjustment({ ...base, adjustType: 'set', quantity: -1 }).ok).toBe(false);
        expect(planStockAdjustment({ ...base, adjustType: 'set', quantity: NaN }).ok).toBe(false);
    });

    test('reason is required and "other" needs a note', () => {
        expect(planStockAdjustment({ ...base, reasonCode: '', adjustType: 'add', quantity: 1 }).ok).toBe(false);
        expect(planStockAdjustment({ ...base, reasonCode: 'other', reasonNote: ' ', adjustType: 'add', quantity: 1 }).ok).toBe(false);
        const p = planStockAdjustment({ ...base, reasonCode: 'other', reasonNote: 'gift', adjustType: 'add', quantity: 1 });
        expect(p).toMatchObject({ ok: true, newStock: 11 });
        expect(p.reason).toMatch(/Other.*: gift$/);
    });

    test('a saved reason shows in the app language, also for old "English / Hindi" records', () => {
        const old = { reasonCode: 'other', reason: 'Other / अन्य: recount' };
        expect(adjustReasonText(old, 'en')).toBe('Other: recount');
        expect(adjustReasonText(old, 'hi')).toBe('अन्य: recount');
        expect(adjustReasonText({ reasonCode: 'damage', reason: 'Damaged' }, 'hi')).toBe('खराब');
        expect(adjustReasonText({ reason: 'Physical count / गिनती' }, 'en')).toBe('Physical count');
        expect(adjustReasonText({ reason: 'typed by hand' }, 'hi')).toBe('typed by hand');
    });
});

describe('stock replay', () => {
    const items = [{ id: 'a', name: 'Chana' }];
    const purchase = (t, qty) => ({ timestamp: t, items: [{ itemId: 'a', name: 'Chana', qty, rate: 50 }] });
    const adj = (t, adjustType, quantity) => ({ timestamp: t, itemId: 'a', itemName: 'Chana', adjustType, quantity });

    test('a remove larger than stock stops at 0 (legacy raw quantities too)', () => {
        const stock = computeStock({ purchases: [purchase(1, 10), purchase(3, 5)], stockAdjustments: [adj(2, 'remove', 25)] }, items);
        expect(stock.a.quantity).toBe(5);
    });

    test('a normal remove keeps the average rate', () => {
        const stock = computeStock({ purchases: [purchase(1, 10)], stockAdjustments: [adj(2, 'remove', 4)] }, items);
        expect(stock.a.quantity).toBe(6);
        expect(stock.a.rate).toBe(50);
    });
});

describe('StockManager.applyStockAdjustment', () => {
    beforeEach(() => {
        document.body.innerHTML = `
            <div id="currentStockSection"><div id="stockList"></div></div>
            <select id="adjustItem"><option value="a">Chana</option></select>
            <span id="currentStockDisplay"></span>
            <select id="adjustType"><option value="add">add</option><option value="remove">remove</option><option value="set">set</option></select>
            <input id="adjustQuantity"><input id="adjustRate" value="0">
            <select id="adjustReasonCode"><option value=""></option><option value="count">count</option><option value="damage">damage</option><option value="other">other</option></select>
            <input id="adjustReason">
            <div id="adjustmentHistory"></div>`;
        AppState.items = [{ id: 'a', name: 'Chana' }];
        AppState.stock = { a: { quantity: 10, rate: 50 } };
        AppState.stockAdjustments = [];
        AppState.settings = { showHindi: false };
        AppState.userRole = 'owner';
        FirebaseService.startSaveStockAdjustment.mockReset().mockImplementation(() => ({ record: {}, committed: Promise.resolve() }));
        FirebaseService.getStock.mockImplementation(async () => AppState.stock);
        FirebaseService.calculateStock.mockImplementation(async () => ({ a: { quantity: 0, rate: 0 } }));
        UIManager.showModal.mockImplementation(async () => true);
    });
    const fill = (type, qty, reason = 'damage') => {
        document.getElementById('adjustType').value = type;
        document.getElementById('adjustQuantity').value = qty;
        document.getElementById('adjustReasonCode').value = reason;
    };

    test('U-77: the item list is A–Z without archived items (unless they still hold stock); current stock shows once one is chosen', () => {
        document.body.insertAdjacentHTML('beforeend', '<div id="adjustStockNow" hidden></div>');
        AppState.items = [{ id: 'w', name: 'Wheat' }, { id: 'old', name: 'Test item', archived: true }, { id: 'a', name: 'Chana' }, { id: 'r', name: 'Rice', archived: true }];
        AppState.stock = { a: { quantity: 10, rate: 50 }, r: { quantity: 4, rate: 30 } };
        StockManager.loadAdjustItemsDropdown();
        expect([...document.querySelectorAll('#adjustItem option')].map(o => o.value)).toEqual(['', 'a', 'r', 'w']);
        StockManager.loadAdjustItemStock();
        expect(document.getElementById('adjustStockNow').hidden).toBe(true);
        document.getElementById('adjustItem').value = 'a';
        StockManager.loadAdjustItemStock();
        expect(document.getElementById('adjustStockNow').hidden).toBe(false);
    });

    test('remove beyond stock saves the effective quantity and the raw one', async () => {
        fill('remove', '25');
        await StockManager.applyStockAdjustment();
        expect(UIManager.showModal).toHaveBeenCalled();
        const saved = FirebaseService.startSaveStockAdjustment.mock.calls[0][0];
        expect(saved).toMatchObject({ itemId: 'a', adjustType: 'remove', quantity: 10, rawQuantity: 25, previousStock: 10, newStock: 0, reasonCode: 'damage' });
        expect(saved.reason).toMatch(/Damaged/);
    });

    test('H4 (D-073): "Add" with the cost box empty saves the average cost now, as Reverse and Stock count do', async () => {
        fill('add', '5', 'count');
        await StockManager.applyStockAdjustment();
        expect(FirebaseService.startSaveStockAdjustment.mock.calls[0][0]).toMatchObject({ adjustType: 'add', quantity: 5, rate: 50 });
        // a typed cost is kept
        FirebaseService.startSaveStockAdjustment.mockClear();
        document.getElementById('adjustRate').value = '42';
        fill('add', '5', 'count');
        await StockManager.applyStockAdjustment();
        expect(FirebaseService.startSaveStockAdjustment.mock.calls[0][0].rate).toBe(42);
    });

    test('H4 (stock-A STK-A1): 100 kg bought at ₹20, then 50 kg added with no cost: 150 kg worth ₹3,000, not ₹2,000', () => {
        const items = [{ id: 'w', name: 'Wheat' }];
        const purchases = [{ id: 'p', timestamp: 1, grandTotal: 2000, items: [{ itemId: 'w', name: 'Wheat', qty: 100, rate: 20, total: 2000 }] }];
        // what the form now saves: the average cost (₹20) in the rate
        const stockAdjustments = [{ id: 's', itemId: 'w', itemName: 'Wheat', adjustType: 'add', quantity: 50, rate: 20, previousStock: 100, newStock: 150, timestamp: 2 }];
        const s = computeStock({ purchases, wholesaleSales: [], retailSales: [], stockAdjustments }, items);
        expect(s.w.quantity).toBe(150);
        expect(Math.round(s.w.quantity * s.w.rate)).toBe(3000);
    });

    test('no reason → nothing saved', async () => {
        fill('add', '5', '');
        await StockManager.applyStockAdjustment();
        expect(FirebaseService.startSaveStockAdjustment).not.toHaveBeenCalled();
    });

    test('the refusal points at the reason select, then at the note for "Other"; choosing a reason clears the mark', async () => {
        const select = document.getElementById('adjustReasonCode');
        const note = document.getElementById('adjustReason');
        fill('add', '5', '');
        await StockManager.applyStockAdjustment();
        expect(select.getAttribute('aria-invalid')).toBe('true');
        expect(document.activeElement).toBe(select);
        fill('add', '5', 'other');
        await StockManager.applyStockAdjustment();
        expect(select.hasAttribute('aria-invalid')).toBe(false);
        expect(note.getAttribute('aria-invalid')).toBe('true');
        expect(document.activeElement).toBe(note);
        expect(FirebaseService.startSaveStockAdjustment).not.toHaveBeenCalled();
        // Typing the note (noteChanged) or picking another reason clears the mark at once
        StockManager.markReasonError('');
        expect(note.hasAttribute('aria-invalid')).toBe(false);
        note.setAttribute('aria-invalid', 'true');
        StockManager.setReason('damage');
        expect(note.hasAttribute('aria-invalid')).toBe(false);
        StockManager.setReason('other');
        note.value = 'spoiled';
        const close = jest.spyOn(StockManager, 'closeAdjustForm');
        await StockManager.applyStockAdjustment();
        expect(note.hasAttribute('aria-invalid')).toBe(false);
        expect(FirebaseService.startSaveStockAdjustment).toHaveBeenCalledWith(expect.objectContaining({ reasonCode: 'other' }));
        // D-078: a saved adjustment closes its sheet
        expect(close).toHaveBeenCalledTimes(1);
        close.mockRestore();
        StockManager.setReason('');
        select.setAttribute('aria-invalid', 'true');
        StockManager.setReason('count');
        expect(select.value).toBe('count');
        expect(select.hasAttribute('aria-invalid')).toBe(false);
    });

    test('the Adjust form: one visible reason select (placeholder "Reason", 5 reasons) and the note on the same row; no chips', () => {
        const html = require('fs').readFileSync(require('path').resolve(__dirname, '../../templates/stock.html'), 'utf8');
        document.body.innerHTML = html;
        const select = document.getElementById('adjustReasonCode');
        expect(select.hidden).toBe(false);
        expect(select.closest('.adjust-note-line')).toBe(document.getElementById('adjustReason').closest('.adjust-note-line'));
        expect([...select.options].map(o => o.value)).toEqual(['', 'count', 'damage', 'theft', 'opening', 'other']);
        expect(select.options[0].textContent).toBe('Reason');
        expect(document.querySelector('[data-reason]')).toBeNull();
        StockManager.startOpeningStock();
        expect(select.value).toBe('opening');
        // D-078: the form is a sheet; Adjust shows its history under one control row (⋯ Count stock, compact +)
        const sheet = document.getElementById('stockAdjustSheet');
        expect(sheet.contains(select)).toBe(true);
        expect(sheet.classList.contains('active')).toBe(true);
        expect(sheet.querySelector('[data-dismiss][data-onclick="stock.closeAdjustForm()"]')).not.toBeNull();
        const row = document.querySelector('#stockAdjustmentSection > .page-tools');
        expect(row.querySelector('.menu-list [data-onclick="stock.openStockCount()"]')).not.toBeNull();
        expect(row.lastElementChild.matches('button.btn-icon[data-onclick="stock.openAdjustForm()"]')).toBe(true);
        StockManager.closeAdjustForm();
        expect(sheet.classList.contains('active')).toBe(false);
    });

    test('stock the server has not confirmed yet (#59): "set to" and a capped remove wait; add and remove do not', async () => {
        startFreshness();
        try {
            fill('set', '4', 'count');
            await StockManager.applyStockAdjustment();
            fill('remove', '25');
            await StockManager.applyStockAdjustment();
            expect(FirebaseService.startSaveStockAdjustment).not.toHaveBeenCalled();
            expect(UIManager.showToast).toHaveBeenLastCalledWith(expect.stringMatching(/still updating/i));
            fill('remove', '3');
            await StockManager.applyStockAdjustment();
            fill('add', '5');
            await StockManager.applyStockAdjustment();
            expect(FirebaseService.startSaveStockAdjustment.mock.calls.map(c => c[0].adjustType)).toEqual(['remove', 'add']);
        } finally {
            resetFreshness();
        }
    });

    test('a stock count and a reversal also wait while stock is unconfirmed (#59)', async () => {
        startFreshness();
        try {
            UIManager.showToast.mockClear();
            UIManager.showModal.mockClear();
            await StockManager.openStockCount();
            await StockManager.reverseAdjustment('x');
            expect(UIManager.showToast).toHaveBeenCalledTimes(2);
            expect(UIManager.showToast.mock.calls.every(c => /still updating/i.test(c[0]))).toBe(true);
            expect(UIManager.showModal).not.toHaveBeenCalled();
        } finally {
            resetFreshness();
        }
    });

    test('set to 0 works; a blank quantity does not mean 0', async () => {
        fill('set', '');
        await StockManager.applyStockAdjustment();
        expect(FirebaseService.startSaveStockAdjustment).not.toHaveBeenCalled();
        fill('set', '0', 'count');
        await StockManager.applyStockAdjustment();
        expect(FirebaseService.startSaveStockAdjustment.mock.calls[0][0]).toMatchObject({ adjustType: 'set', quantity: 0, newStock: 0 });
    });

    test('the Current Stock list refreshes after saving', async () => {
        const spy = jest.spyOn(StockManager, 'renderStock').mockImplementation(async () => {});
        fill('add', '5');
        await StockManager.applyStockAdjustment();
        expect(spy).toHaveBeenCalled();
    });

    test('a double tap on Apply (also Set opening stock) saves one adjustment (#95)', async () => {
        // Remove more than in stock: both taps read the filled form, then wait for the confirm
        fill('remove', '25');
        await Promise.all([StockManager.applyStockAdjustment(), StockManager.applyStockAdjustment()]);
        expect(UIManager.showModal).toHaveBeenCalledTimes(2);
        expect(FirebaseService.startSaveStockAdjustment).toHaveBeenCalledTimes(1);
    });

    test('offline: each adjustment is saved on the phone at once, so opening stock for several items can be entered (#95)', async () => {
        const online = jest.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);
        AppState.items = [{ id: 'a', name: 'Chana' }, { id: 'b', name: 'Gehu' }];
        document.getElementById('adjustItem').innerHTML = '<option value="a">Chana</option><option value="b">Gehu</option>';
        document.body.insertAdjacentHTML('beforeend', '<button id="applyBtn" data-stock-adjust></button>');
        const never = new Promise(() => {});
        FirebaseService.startSaveStockAdjustment.mockImplementation(() => ({ record: {}, committed: never }));
        FirebaseService.calculateStock.mockImplementation(() => never);
        for (const [id, qty] of [['a', '40'], ['b', '25']]) {
            document.getElementById('adjustItem').value = id;
            fill('set', qty, 'count');
            StockManager.applyStockAdjustment();
            await Promise.resolve();
            await Promise.resolve();
            expect(document.getElementById('adjustQuantity').value).toBe('');
            expect(document.getElementById('applyBtn').disabled).toBe(false);
        }
        expect(FirebaseService.startSaveStockAdjustment.mock.calls.map(c => [c[0].itemId, c[0].quantity])).toEqual([['a', 40], ['b', 25]]);
        expect(UIManager.showToast).toHaveBeenLastCalledWith('Saved on this phone, will sync');
        online.mockRestore();
    });

    test('a refused adjustment says so and redraws the stock', async () => {
        let refuse;
        FirebaseService.startSaveStockAdjustment.mockImplementationOnce(() => ({ record: {}, committed: new Promise((_, r) => { refuse = r; }) }));
        const redraw = jest.spyOn(StockManager, 'refreshAfterAdjustment').mockResolvedValue(undefined);
        const err = jest.spyOn(console, 'error').mockImplementation(() => {});
        fill('add', '5');
        await StockManager.applyStockAdjustment();
        redraw.mockClear();
        refuse(new Error('denied'));
        await new Promise(r => setTimeout(r));
        expect(UIManager.showToast).toHaveBeenLastCalledWith('Failed to apply adjustment');
        expect(redraw).toHaveBeenCalled();
        redraw.mockRestore();
        err.mockRestore();
    });
});

describe('StockManager.renderStock while stock is not ready (#194)', () => {
    beforeEach(() => {
        document.body.innerHTML = '<div id="currentStockSection"><div id="stockList"></div></div>';
        AppState.items = [{ id: 'a', name: 'Chana' }];
        AppState.userRole = 'owner';
    });
    afterEach(() => { AppState.stockReady = true; });

    test.each([
        ['empty', {}],
        ['stale quantities', { a: { quantity: 7, rate: 50 } }]
    ])('keeps the "Stock updating" placeholder when getStock returns %s and stock is still pending', async (_, pending) => {
        AppState.stockReady = true;
        FirebaseService.getStock.mockImplementation(async () => { AppState.stockReady = false; return pending; });
        await StockManager.renderStock();
        const html = document.getElementById('stockList').innerHTML;
        expect(html).toContain('Stock updating…');
        expect(html).not.toContain('No stock data available');
        expect(html).not.toContain('Chana');
    });

    test('draws the stock once it is ready', async () => {
        AppState.stockReady = false;
        FirebaseService.getStock.mockImplementation(async () => { AppState.stockReady = true; return { a: { quantity: 7, rate: 50 } }; });
        await StockManager.renderStock();
        expect(document.getElementById('stockList').innerHTML).not.toContain('Stock updating');
        expect(document.getElementById('stockList').textContent).toContain('Chana');
    });
});

describe('reverse an adjustment and stock count (#146)', () => {
    const adj = (id, previousStock, newStock, extra = {}) => ({ id, itemId: 'a', itemName: 'Chana', previousStock, newStock, ...extra });

    test('reversal takes back the change from the stock now; a remove stops at the stock on hand', () => {
        expect(reversalPlan(adj('x', 10, 25), 30)).toEqual({ adjustType: 'remove', quantity: 15, previousStock: 30, newStock: 15, capped: false });
        expect(reversalPlan(adj('x', 40, 32, { adjustType: 'set' }), 20)).toEqual({ adjustType: 'add', quantity: 8, previousStock: 20, newStock: 28, capped: false });
        expect(reversalPlan(adj('x', 10, 25), 6)).toMatchObject({ adjustType: 'remove', quantity: 6, newStock: 0, capped: true });
        expect(reversalPlan(adj('x', 10, 10), 6)).toBeNull();
        expect(reversalPlan({ id: 'old', quantity: 5 }, 6)).toBeNull();
    });

    test('cost of kg put back: own rate, else average cost, else latest purchase, else Rates page; voided bills ignored', () => {
        expect(restockCost({ ownRate: 0, stockRate: 0, lastPurchaseRate: 42, catalogueRate: 40 })).toBe(42);
        expect(restockCost({ ownRate: 45, stockRate: 30 })).toBe(45);
        expect(restockCost({ catalogueRate: '38' })).toBe(38);
        expect(restockCost({})).toBe(0);
        const item = { id: 'a', name: 'Chana' };
        expect(lastPurchaseRate(item, [
            { timestamp: 1, items: [{ itemId: 'a', rate: 40 }] },
            { timestamp: 3, items: [{ itemId: 'a', rate: 44 }], voided: true },
            { timestamp: 2, items: [{ name: 'Chana', rate: 41 }, { itemId: 'b', rate: 99 }] }
        ])).toBe(41);
    });

    test('Reverse is offered once, never on a reversal or an adjustment that changed nothing', () => {
        const a1 = adj('a1', 0, 5);
        const r1 = adj('r1', 5, 0, { reversesId: 'a1' });
        expect(canReverseAdjustment(a1, [a1])).toBe(true);
        expect(canReverseAdjustment(a1, [a1, r1])).toBe(false);
        expect(canReverseAdjustment(r1, [a1, r1])).toBe(false);
        expect(canReverseAdjustment(adj('a2', 5, 5), [])).toBe(false);
    });

    test('count: blank boxes skipped, same kg skipped, negative refused', () => {
        expect(stockCountPlan([
            { itemId: 'a', counted: '12.5', current: 10 },
            { itemId: 'b', counted: '', current: 4 },
            { itemId: 'c', counted: '4', current: 4 },
            { itemId: 'd', counted: '0', current: -3 }
        ])).toEqual({ changes: [{ itemId: 'a', previousStock: 10, newStock: 12.5 }, { itemId: 'd', previousStock: -3, newStock: 0 }], invalid: [] });
        expect(stockCountPlan([{ itemId: 'a', counted: '-1', current: 1 }]).invalid).toEqual(['a']);
    });

    test('low stock uses each item\'s own level (0 = never), else 10 kg', () => {
        const items = [{ id: 'a', name: 'Chana' }, { id: 'b', name: 'Gehu', lowStockKg: 50 }, { id: 'c', name: 'Moong', lowStockKg: 0 }];
        const stock = { a: { quantity: 8 }, b: { quantity: 40 }, c: { quantity: -3 } };
        expect(lowStockLevel(items[0])).toBe(10);
        expect(lowStockItems(stock, items, new Set(['a', 'b', 'c']))).toEqual([
            { key: 'a', name: 'Chana', quantity: 8, level: 10 }, { key: 'b', name: 'Gehu', quantity: 40, level: 50 }
        ]);
    });

    test('Needs attention: low rows plus items below zero without a level, most negative first; the common level', () => {
        const low = [{ key: 'a', name: 'Chana', quantity: -5, level: 10 }, { key: 'b', name: 'Gehu', quantity: 40, level: 50 }, { key: 'd', name: 'Dal', quantity: 3, level: 10 }];
        expect(attentionStockRows(low, [{ key: 'c', name: 'Moong', quantity: -20 }, { key: 'a', name: 'Chana', quantity: -5 }]).map(r => [r.key, r.level]))
            .toEqual([['c', null], ['a', 10], ['d', 10], ['b', 50]]);
        expect(lowStockCommonLevel(low)).toBe(10);
        expect(lowStockCommonLevel([{ level: 50 }, { level: 20 }])).toBe(20);
        expect(lowStockCommonLevel([{ level: 50 }, { level: 10 }])).toBe(10);
        expect(lowStockCommonLevel([])).toBe(10);
    });

    test('low stock counts an item\'s id and legacy-name buckets together, as the list merges them', () => {
        const items = [{ id: 'r1', name: 'Rice' }];
        const stocked = new Set(['r1']);
        expect(lowStockItems({ r1: { quantity: 500 }, rice: { quantity: 2 } }, items, stocked)).toEqual([]);
        expect(lowStockItems({ r1: { quantity: 5 }, rice: { quantity: -20 } }, items, stocked)).toEqual([{ key: 'r1', name: 'Rice', quantity: -15, level: 10 }]);
    });

    test('Reverse on a row saves the opposite adjustment linked by reversesId; Count saves "set" adjustments', async () => {
        document.body.innerHTML = '<div id="adjustmentHistory"></div><input id="adjustQuantity"><input id="adjustRate"><input id="adjustReason"><select id="adjustReasonCode"></select>';
        AppState.userRole = 'manager';
        AppState.items = [{ id: 'a', name: 'Chana' }, { id: 'b', name: 'Gehu' }];
        AppState.stock = { a: { quantity: 30, rate: 50 }, b: { quantity: 4, rate: 20 } };
        AppState.stockAdjustments = [adj('a1', 10, 25, { adjustType: 'add', quantity: 15, date: '1/10/2026', timestamp: 1 })];
        FirebaseService.startSaveStockAdjustment.mockClear();
        await StockManager.renderAdjustmentHistory();
        expect(document.querySelector('#adjustmentHistory button').textContent).toBe('Reverse');
        await StockManager.reverseAdjustment('a1');
        expect(FirebaseService.startSaveStockAdjustment).toHaveBeenCalledWith(expect.objectContaining({
            itemId: 'a', adjustType: 'remove', quantity: 15, previousStock: 30, newStock: 15, reasonCode: 'reverse', reversesId: 'a1'
        }), { id: 'rev_a1' });

        // Reversing a removal puts the kg back at the average cost now, so the cost per kg holds
        AppState.stock = { a: { quantity: 20, rate: 50 }, b: { quantity: 4, rate: 20 } };
        AppState.stockAdjustments = [adj('d1', 30, 20, { adjustType: 'remove', quantity: 10, reasonCode: 'damage', date: '2/10/2026', timestamp: 2 })];
        FirebaseService.startSaveStockAdjustment.mockClear();
        await StockManager.reverseAdjustment('d1');
        const reversal = FirebaseService.startSaveStockAdjustment.mock.calls[0][0];
        expect(reversal).toMatchObject({ adjustType: 'add', quantity: 10, rate: 50, newStock: 30, reversesId: 'd1' });
        const stock = computeStock({
            purchases: [{ timestamp: 1, items: [{ itemId: 'a', name: 'Chana', qty: 30, rate: 50 }] }],
            stockAdjustments: [{ ...AppState.stockAdjustments[0], itemId: 'a', timestamp: 2 }, { ...reversal, timestamp: 3 }]
        }, AppState.items);
        expect(stock.a).toMatchObject({ quantity: 30, rate: 50 });

        // A mistaken "remove everything" (stock 0, average cost 0): the kg come back at the last purchase rate
        AppState.purchaseHistory = [{ timestamp: 1, items: [{ itemId: 'a', name: 'Chana', qty: 50, rate: 40 }] }];
        AppState.stock = { a: { quantity: 0, rate: 0 }, b: { quantity: 4, rate: 20 } };
        AppState.stockAdjustments = [adj('z1', 50, 0, { adjustType: 'remove', quantity: 50, rate: 0, date: '3/10/2026', timestamp: 3 })];
        FirebaseService.startSaveStockAdjustment.mockClear();
        await StockManager.reverseAdjustment('z1');
        expect(FirebaseService.startSaveStockAdjustment.mock.calls[0][0]).toMatchObject({ adjustType: 'add', quantity: 50, rate: 40 });
        AppState.purchaseHistory = [];

        UIManager.showModalWithHtml = jest.fn(async (html) => {
            document.body.insertAdjacentHTML('beforeend', html);
            document.querySelector('[data-count-item="a"]').value = '28';
            document.querySelector('[data-count-item="b"]').value = '4';
            return true;
        });
        AppState.stock = { a: { quantity: 30, rate: 50 }, b: { quantity: 4, rate: 20 } };
        FirebaseService.startSaveStockAdjustment.mockClear();
        await StockManager.openStockCount();
        expect(FirebaseService.startSaveStockAdjustment).toHaveBeenCalledTimes(1);
        expect(FirebaseService.startSaveStockAdjustment).toHaveBeenCalledWith(expect.objectContaining({
            itemId: 'a', adjustType: 'set', quantity: 28, newStock: 28, reasonCode: 'count'
        }));
    });
});

/** Current stock: the search row with the Needs attention chip, its panel below, the list. */
const ATTN_DOM = '<div id="currentStockSection"></div><div id="stockApprox"></div><div class="stock-find"><input id="stockSearchInput"><button type="button" id="stockAttnToggle" hidden aria-expanded="false" aria-controls="stockAttention"></button></div><div id="stockAttention" hidden></div><div id="stockList"></div>';

describe('low-stock card and alert level on Current stock (#146)', () => {
    beforeEach(() => localStorage.clear());
    test('items below their level are listed; owner/manager set a level per item', async () => {
        document.body.innerHTML = ATTN_DOM;
        AppState.userRole = 'owner';
        AppState.settings = { showHindi: false };
        AppState.stockReady = true;
        AppState.purchaseHistory = [];
        AppState.stockAdjustments = [{ id: 'o1', itemId: 'a', adjustType: 'set', quantity: 8, timestamp: 1 }];
        AppState.items = [{ id: 'a', name: 'Chana' }, { id: 'b', name: 'Gehu', lowStockKg: 0 }];
        FirebaseService.getStock.mockResolvedValue({ a: { quantity: 8, rate: 50 }, b: { quantity: 2, rate: 20 } });
        await StockManager.renderStock();
        const card = document.querySelector('[data-stock-low]');
        // One row: search and the chip "⚠ 1 ▾" (amber: low, nothing below zero), the panel closed below it
        const chip = document.getElementById('stockAttnToggle');
        const box = document.getElementById('stockAttention');
        expect(chip.hidden).toBe(false);
        expect(chip.textContent).toBe('1');
        expect(chip.getAttribute('aria-label')).toBe('Needs attention, 1 item');
        expect(chip.classList.contains('tone-warn')).toBe(true);
        expect(chip.getAttribute('aria-expanded')).toBe('false');
        expect(box.hidden).toBe(true);
        expect(box.contains(card)).toBe(true);
        StockManager.toggleAttention();
        expect(chip.getAttribute('aria-expanded')).toBe('true');
        expect(box.hidden).toBe(false);
        await StockManager.renderStock();
        expect(document.getElementById('stockAttention').hidden).toBe(false);
        StockManager.toggleAttention();
        expect(box.hidden).toBe(true);
        const low = [...card.querySelectorAll('[data-stock-low-item]')];
        expect(low.map(r => r.querySelector('.stock-attn-name').textContent)).toEqual(['Chana']);
        expect(low[0].querySelector('.stock-attn-qty').textContent).toContain('8.0 kg');
        expect(low[0].querySelector('.stock-attn-qty').classList.contains('tone-warn')).toBe(true);
        expect(card.querySelector('.info-pop').textContent).toContain('Alert below 10 kg');
        // The row's kg: one decimal, amber when low
        const row = document.querySelector('[data-stock-item] .row-amt');
        expect(row.textContent).toContain('8.0 kg');
        expect(row.classList.contains('tone-warn')).toBe(true);
        expect([...document.querySelectorAll('.stock-alert-link')].map(b => b.getAttribute('aria-label'))).toEqual(['Alert below 10 kg', 'No low-stock alert']);

        UIManager.showModalWithHtml = jest.fn(async (html) => {
            document.body.insertAdjacentHTML('beforeend', html);
            document.getElementById('lowStockInput').value = '5';
            return true;
        });
        await StockManager.editLowStock('a');
        expect(FirebaseService.setItemLowStock).toHaveBeenCalledWith('a', 5);
        expect(AppState.items[0].lowStockKg).toBe(5);
    });

    test('Needs attention holds the doubtful-rate line (details behind ⓘ, Open ›) and items below zero; hidden when nothing', async () => {
        document.body.innerHTML = ATTN_DOM;
        AppState.userRole = 'owner';
        AppState.settings = { showHindi: false };
        AppState.stockReady = true;
        AppState.stockAdjustments = [];
        AppState.items = [{ id: 'w', name: 'Wheat', rates: [24], lowStockKg: 0 }, { id: 'r', name: 'Rice', lowStockKg: 0 }];
        AppState.purchaseHistory = [{ id: 'p1', billNumber: 'P20261114-001', items: [{ itemId: 'w', name: 'Wheat', rate: 2400, qty: 1 }] }];
        FirebaseService.getStock.mockResolvedValue({ w: { quantity: 177340.733, rate: 30 }, r: { quantity: -13529.75, rate: 20 } });
        await StockManager.renderStock();
        const box = document.getElementById('stockAttention');
        const chip = document.getElementById('stockAttnToggle');
        expect(box.hidden).toBe(true);
        expect(chip.textContent).toBe('2');
        expect(chip.getAttribute('aria-label')).toBe('Needs attention, 2 items');
        expect(chip.classList.contains('tone-neg')).toBe(true);
        const bill = box.querySelector('[data-stock-doubtful]');
        expect(bill.textContent).toContain('1 bill: doubtful rate');
        expect(bill.querySelector('.info-pop').textContent).toContain('Wheat: ₹2,400/kg');
        expect(bill.querySelector('button').getAttribute('data-onclick')).toContain("history.viewBill('id:p1', 'purchase')");
        const below = box.querySelector('[data-stock-low-item] .stock-attn-qty');
        expect(below.textContent).toContain('−13,529.8 kg');
        expect(below.classList.contains('tone-neg')).toBe(true);

        AppState.purchaseHistory = [];
        FirebaseService.getStock.mockResolvedValue({ w: { quantity: 50, rate: 30 } });
        await StockManager.renderStock();
        expect(box.hidden).toBe(true);
        expect(box.innerHTML).toBe('');
        expect(chip.hidden).toBe(true);
    });
});
