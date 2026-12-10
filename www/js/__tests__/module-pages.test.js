/**
 * @fileoverview Everyday pages (#96): Rates (items list), Stock, Today (day.js),
 * Admin/Users, Settings and Diagnostics — a happy path plus edge cases each,
 * using the shared SAMPLE_ITEMS fixture, including Hindi/English search.
 *
 * Tests marked `test.skip` pin a known bug (see the referenced issue).
 */
import { ItemsManager } from '../modules/items.js';
import { StockManager } from '../modules/stock.js';
import { DayManager } from '../modules/day.js';
import { AdminManager } from '../modules/admin.js';
import { SettingsManager } from '../modules/settings.js';
import { DiagnosticsManager } from '../modules/diagnostics.js';
import { RolesAccessManager } from '../modules/roles-access.js';
import { AuditService } from '../services/audit.js';
import { ROLE_ACCESS_DEFAULTS } from '../utils/role-access.js';
import { FirebaseService } from '../firebase/firestore-service.js';
import { TelemetryService } from '../services/telemetry.js';
import { UIManager } from '../ui/ui-manager.js';
import { Helpers } from '../utils/helpers.js';
import { AppState } from '../utils/state.js';
import { createFakeFirestore } from './__mocks__/fake-firestore.js';
import { SAMPLE_ITEMS, sampleItems } from '../../../tests/fixtures/sample-items.js';
import { PAGES } from '../utils/page-registry.js';
import { t } from '../i18n/index.js';
import { formatRupees } from '../utils/money.js';

let toast;
beforeEach(() => {
    toast = jest.spyOn(UIManager, 'showToast').mockImplementation(() => {});
    jest.spyOn(UIManager, 'hapticFeedback').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    AppState.items = sampleItems();
    AppState.stock = {};
    AppState.settings = { showHindi: false, laborRate: 6, heavyWeightThreshold: 30, autoLaborEnabled: true };
    AppState.userRole = 'owner';
    AppState.currentUser = { uid: 'owner1', email: 'o@x' };
    AppState.userName = 'Owner';
});
afterEach(() => jest.restoreAllMocks());

describe('Rates page (items list)', () => {
    beforeEach(() => {
        document.body.innerHTML = `
          <table><thead><tr><th class="wholesale-column"></th></tr></thead><tbody id="itemsViewTableBody"></tbody></table>
          <div id="itemsActionButtons"></div><button id="itemsAddBtn"></button>
          <div id="itemEditOverlay" style="display:none"></div>
          <input id="itemModalName"><input id="itemModalHindiName"><input id="itemModalContactPerson">
          <button id="itemModalArchiveBtn"></button><button id="itemModalDetailsLink" hidden></button>
          <div id="itemModalPurchaseRates"></div><div id="itemModalWholesaleRates"></div><div id="itemModalSaleRates"></div>`;
    });
    const rowNames = () => [...document.querySelectorAll('#itemsViewTableBody tr')].map(r => r.cells[0].textContent.trim());

    test('lists every item alphabetically with its rates', () => {
        ItemsManager.renderItemsTable();
        expect(rowNames()).toEqual(['Maize', 'Mustard', 'Rice', 'Wheat']);
        const rice = [...document.querySelectorAll('#itemsViewTableBody tr')][2];
        expect([...rice.cells].map(c => c.textContent.trim())).toEqual(['Rice', '30', '36', '34']);
    });

    test('every preset rate, one per line in saved order (owner, 10 Dec); numbers only (₹/kg is in the header); no rate is "—"', () => {
        AppState.items = [{ id: 'x', name: 'Makai', rates: [25, 25.5, 2400], saleRates: [27, 28], wholesaleRates: [] }];
        ItemsManager.renderItemsTable();
        const cells = [...document.querySelector('#itemsViewTableBody tr').cells];
        const lines = (c) => [...c.querySelectorAll('.rate-line')].map(l => l.textContent);
        expect(cells[0].textContent.trim()).toBe('Makai');
        expect(lines(cells[1])).toEqual(['25', '25.50', '2,400']);
        expect(lines(cells[2])).toEqual(['27', '28']);
        expect(cells[3].textContent.trim()).toBe('—');
        expect(document.querySelector('.rates-plus')).toBeNull();
        expect(cells.map(c => c.textContent).join('')).not.toContain('₹');
    });

    test('the table is Insights\' table: no column fills; rates stack one per line, the row grows only as needed', () => {
        const css = require('fs').readFileSync(require('path').join(__dirname, '..', '..', 'css', 'items.css'), 'utf8');
        const tpl = require('fs').readFileSync(require('path').join(__dirname, '..', '..', 'templates', 'items.html'), 'utf8');
        expect(tpl).toMatch(/class="table ins-tbl rates-table"/);
        expect(css).not.toMatch(/rates-col-(buy|retail|wholesale)[^{]*\{[^}]*background/);
        expect(css).not.toMatch(/-soft\)/);
        expect(css).toMatch(/\.rates-table \.rate-line\s*\{[^}]*display:\s*block/);
        expect(css).toMatch(/td\.rates-figs,\s*\.rates-page \.rates-table td\.rates-name\s*\{[^}]*vertical-align:\s*top/);
    });
    test.each([
        ['whe', ['Wheat']],
        ['RICE', ['Rice']],
        ['गेहूं', ['Wheat']],
        ['सरसों', ['Mustard']],
        ['xyz', ['Nothing matches “xyz”Clear search']]
    ])('search %s (English or Hindi)', (q, expected) => {
        ItemsManager.renderItemsTable(q);
        expect(rowNames()).toEqual(expected);
    });

    test('shows Hindi names when the setting is on', () => {
        AppState.settings.showHindi = true;
        ItemsManager.renderItemsTable();
        expect(rowNames()).toContain('चावल');
    });

    test('staff: wholesale column and edit actions hidden, rows not editable', () => {
        AppState.userRole = 'staff';
        ItemsManager.renderItemsTable();
        expect(document.querySelector('th.wholesale-column').style.display).toBe('none');
        expect(document.getElementById('itemsActionButtons').style.display).toBe('none');
        expect(document.getElementById('itemsAddBtn').hidden).toBe(true);
        expect(document.querySelector('#itemsViewTableBody tr').cells).toHaveLength(3);
        document.querySelector('#itemsViewTableBody tr').click();
        expect(document.getElementById('itemEditOverlay').classList.contains('active')).toBe(false);
    });

    test('rates one tap away (owner, 10 Dec): a tap opens the edit sheet; "Item details ›" closes it and opens the item page', () => {
        const openItem = jest.fn();
        window.app = { insights: { openItem } };
        try {
            ItemsManager.renderItemsTable();
            [...document.querySelectorAll('#itemsViewTableBody tr')].find(r => r.cells[0].textContent.trim() === 'Rice').click();
            expect(openItem).not.toHaveBeenCalled();
            expect(document.getElementById('itemModalName').value).toBe('Rice');
            expect(document.getElementById('itemModalDetailsLink').hidden).toBe(false);
            ItemsManager.openDetails();
            expect(openItem).toHaveBeenCalledWith('item-rice', 'rates');
            expect(ItemsManager.currentEditingItemId).toBeNull();
            // The item page's own Edit rate opens the same sheet, without the link back
            ItemsManager.openEditModal('item-rice');
            expect(document.getElementById('itemModalDetailsLink').hidden).toBe(true);
        } finally { delete window.app; }
    });

    test('staff (no rate editing) never get the edit sheet from a tap', () => {
        AppState.userRole = 'staff';
        const openItem = jest.fn();
        window.app = { insights: { openItem } };
        try {
            ItemsManager.openItem('item-rice');
            expect(document.getElementById('itemModalName').value).not.toBe('Rice');
        } finally { delete window.app; }
    });

    test('clicking a sorted row edits that item (by id, not list position)', async () => {
        const save = jest.spyOn(FirebaseService, 'saveItem').mockResolvedValue(undefined);
        jest.spyOn(UIManager, 'showLoading').mockImplementation(() => {});
        ItemsManager.renderItemsTable();
        const wheatRow = [...document.querySelectorAll('#itemsViewTableBody tr')].find(r => r.cells[0].textContent.trim() === 'Wheat');
        wheatRow.click();
        expect(document.getElementById('itemModalName').value).toBe('Wheat');
        document.getElementById('itemModalHindiName').value = 'गेहूँ';
        ItemsManager.updateModalRate('sale', 0, '29');
        await ItemsManager.saveItemFromModal();
        expect(save).toHaveBeenCalledWith(expect.objectContaining({ id: 'item-wheat', name: 'Wheat', hindiName: 'गेहूँ', saleRates: [29] }), { expectedRev: 0 });
        expect(AppState.items.find(i => i.id === 'item-wheat').saleRates).toEqual([29]);
        expect(AppState.items.find(i => i.id === 'item-rice').saleRates).toEqual([36]);
    });

    test('a new item needs a name; empty rates are dropped', async () => {
        const save = jest.spyOn(FirebaseService, 'saveItem').mockImplementation(async (d) => ({ ...d, id: 'new1' }));
        ItemsManager.openAddModal();
        await ItemsManager.saveItemFromModal();
        expect(save).not.toHaveBeenCalled();
        expect(toast).toHaveBeenCalledWith('Please enter item name');

        document.getElementById('itemModalName').value = ' Barley ';
        ItemsManager.addModalRate('purchase');
        ItemsManager.addModalRate('purchase');
        ItemsManager.updateModalRate('purchase', 1, '18');
        await ItemsManager.saveItemFromModal();
        expect(save).toHaveBeenCalledWith(expect.objectContaining({ name: 'Barley', rates: [18] }));
        expect(AppState.items).toHaveLength(SAMPLE_ITEMS.length + 1);
    });

    test('an item saved over a newer version from another phone is refused; offline is refused (#113)', async () => {
        const fake = createFakeFirestore();
        window.firebase = fake.firebase;
        global.firebase = fake.firebase;
        try {
            fake.seed('items', [{ id: 'x', name: 'X', rates: [1], rev: 2 }]);
            await expect(FirebaseService.saveItem({ id: 'x', name: 'X', rates: [5] }, { expectedRev: 1 })).rejects.toMatchObject({ code: 'changed-elsewhere' });
            expect(fake.raw('items').get('x')).toMatchObject({ rates: [1], rev: 2 });
            const saved = await FirebaseService.saveItem({ id: 'x', name: 'X', rates: [6] }, { expectedRev: 2 });
            expect(saved.rev).toBe(3);
            expect(fake.raw('items').get('x')).toMatchObject({ rates: [6], rev: 3 });
            const offline = jest.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
            await expect(FirebaseService.saveItem({ id: 'x', name: 'X', rates: [7] }, { expectedRev: 3 })).rejects.toMatchObject({ code: 'needs-internet' });
            await expect(FirebaseService.updateUser('u1', { role: 'manager' })).rejects.toMatchObject({ code: 'needs-internet' });
            offline.mockRestore();
        } finally {
            delete window.firebase;
            delete global.firebase;
        }
    });

    test('a refused bill-check save puts this phone back on the values stored now (#113)', async () => {
        AppState.userRole = 'owner';
        AppState.settings.checkThresholds = { ...AppState.settings.checkThresholds, rateMultiple: 2 };
        document.body.insertAdjacentHTML('beforeend', '<div id="settingsShop"><div id="settingsChecks"></div><input id="settingBusinessName"></div>');
        SettingsManager.renderCheckThresholds(true);
        document.getElementById('settingCheck_rateMultiple').value = '9';
        jest.spyOn(FirebaseService, 'saveSharedCheckThresholds').mockRejectedValue(Object.assign(new Error('x'), { code: 'changed-elsewhere' }));
        jest.spyOn(FirebaseService, 'loadAppSettings').mockResolvedValue({ checkThresholds: { rateMultiple: 3 }, businessName: 'Other phone', laborRate: 6, heavyWeightThreshold: 30 });
        jest.spyOn(FirebaseService, 'saveSharedLabourSettings').mockResolvedValue(undefined);
        expect(await SettingsManager.saveCheckThresholds()).toBe(false);
        expect(AppState.settings.checkThresholds.rateMultiple).toBe(3);
        // the forms show the stored values now
        expect(document.getElementById('settingCheck_rateMultiple').value).toBe('3');
        expect(document.getElementById('settingBusinessName').value).toBe('Other phone');
        expect(toast.mock.calls.at(-1)[0]).toMatch(/another phone/);
        document.getElementById('settingsShop').remove();
    });

    test('a settings section saved over another phone\'s newer save is refused, then works once read again (#113)', async () => {
        const fake = createFakeFirestore();
        window.firebase = fake.firebase;
        global.firebase = fake.firebase;
        try {
            fake.seed('settings', [{ id: 'app', roleAccessUpdatedAt: 1, laborRate: 6 }]);
            await FirebaseService.loadAppSettings({ refresh: true });
            fake.raw('settings').get('app').roleAccessUpdatedAt = 2;
            await expect(FirebaseService.saveRoleAccess(ROLE_ACCESS_DEFAULTS)).rejects.toMatchObject({ code: 'changed-elsewhere' });
            expect(fake.raw('settings').get('app').roleAccessUpdatedAt).toBe(2);
            // another section saved meanwhile is no conflict for this one
            await expect(FirebaseService.saveSharedLabourSettings({ laborRate: 7, heavyWeightThreshold: 30 })).resolves.toBeUndefined();
            await FirebaseService.loadAppSettings({ refresh: true });
            await FirebaseService.saveRoleAccess(ROLE_ACCESS_DEFAULTS);
            expect(fake.raw('settings').get('app').roleAccessUpdatedAt).not.toBe(2);
            expect(fake.raw('settings').get('app').laborRate).toBe(7);
            // two quick saves of one section on this phone are no conflict
            await Promise.all([
                FirebaseService.saveSharedLabourSettings({ laborRate: 8, heavyWeightThreshold: 30 }),
                FirebaseService.saveSharedLabourSettings({ laborRate: 9, heavyWeightThreshold: 30 })
            ]);
            expect(fake.raw('settings').get('app').laborRate).toBe(9);
            // a save queued behind a refused one is refused too (its form is as stale)
            fake.raw('settings').get('app').labourUpdatedAt = 1;
            const queued = [
                FirebaseService.saveSharedLabourSettings({ laborRate: 10, heavyWeightThreshold: 30 }),
                FirebaseService.saveSharedLabourSettings({ laborRate: 11, heavyWeightThreshold: 30 })
            ];
            await expect(queued[0]).rejects.toMatchObject({ code: 'changed-elsewhere' });
            await expect(queued[1]).rejects.toMatchObject({ code: 'changed-elsewhere' });
            expect(fake.raw('settings').get('app').laborRate).toBe(9);
            // settings never read on this phone: refused (and read), then saved
            FirebaseService.cleanup();
            await expect(FirebaseService.saveSharedLabourSettings({ laborRate: 12, heavyWeightThreshold: 30 })).rejects.toMatchObject({ code: 'changed-elsewhere' });
            expect(fake.raw('settings').get('app').laborRate).toBe(9);
            await FirebaseService.loadAppSettings();
            await FirebaseService.saveSharedLabourSettings({ laborRate: 12, heavyWeightThreshold: 30 });
            expect(fake.raw('settings').get('app').laborRate).toBe(12);
        } finally {
            delete window.firebase;
            delete global.firebase;
        }
    });

    test('item saves never write the archive fields: only Archive / Unarchive change them (#123)', async () => {
        const fake = createFakeFirestore();
        window.firebase = fake.firebase;
        global.firebase = fake.firebase;
        try {
            fake.seed('items', [{ id: 'x', name: 'X', rates: [1], archived: true, archivedBy: 'Owner', lowStockKg: 50 }]);
            // A stale phone that still sees the item as not archived saves a rate
            await FirebaseService.saveItem({ id: 'x', name: 'X', rates: [2], archived: false, unarchivedBy: 'Old', lowStockKg: 10 });
            expect(fake.raw('items').get('x')).toMatchObject({ rates: [2], archived: true, archivedBy: 'Owner', lowStockKg: 50 });
            expect(fake.raw('items').get('x').unarchivedBy).toBeUndefined();
            await FirebaseService.setItemArchived('x', false);
            expect(fake.raw('items').get('x')).toMatchObject({ rates: [2], archived: false });
        } finally {
            delete window.firebase;
            delete global.firebase;
        }
    });

    // #75: usage is counted from the real purchase/sale histories.
    test('most-used items sort first', () => {
        AppState.purchaseHistory = [{ items: [{ itemId: 'item-wheat', name: 'Wheat' }] }];
        ItemsManager.renderItemsTable();
        expect(rowNames()[0]).toMatch(/^Wheat/);
    });
});

describe('Stock', () => {
    beforeEach(() => {
        document.body.innerHTML = `
          <div id="stock"><button></button><button></button></div>
          <input id="stockSearchInput"><div id="stockList"></div>
          <select id="adjustItem"></select><select id="adjustType"><option>add</option><option>remove</option><option>set</option></select>
          <input id="adjustQuantity"><input id="adjustRate" value="0"><input id="adjustReason">
          <select id="adjustReasonCode"><option value=""></option><option value="count">count</option><option value="other">other</option></select>
          <span id="currentStockDisplay"></span><div id="avgRateDisplay"></div><span id="avgRateValue"></span>`;
        jest.spyOn(UIManager, 'withLoading').mockImplementation(async (fn) => fn());
    });

    const STOCK = {
        'item-rice': { quantity: 100, rate: 30 },
        Rice: { quantity: 50, rate: 36 },             // legacy name bucket, same item
        'item-wheat': { quantity: 40, rate: 24 },
        'item-maize': { quantity: 0, rate: 20 },      // empty: hidden
        'Old Bajra': { quantity: -5, rate: 0 }        // no catalogue item
    };
    const cloneStock = () => JSON.parse(JSON.stringify(STOCK));
    const rows = () => [...document.querySelectorAll('#stockList [data-stock-item]')];

    test('merges id + legacy name buckets with a weighted rate; hides empty items; flags unmatched', async () => {
        jest.spyOn(FirebaseService, 'getStock').mockResolvedValue(cloneStock());
        await StockManager.renderStock();
        const text = rows().map(r => r.textContent.replace(/\s+/g, ' ').trim());
        expect(text).toHaveLength(3);
        expect(text[0]).toContain('Rice');
        expect(text[0]).toContain('₹32/kg');   // (100×30 + 50×36) / 150
        expect(text[0]).toContain('150.0 kg');
        expect(text[0]).toContain('≈₹4,800');
        expect(text[1]).toContain('Wheat');
        expect(text[1]).toContain('40.0 kg');
        expect(text[2]).toContain('Old Bajra');
        expect(text[2]).toContain('Unmatched');
    });

    test('members see the real kg; the value only with Stock value on (U-09)', async () => {
        AppState.userRole = 'staff';
        jest.spyOn(FirebaseService, 'getStock').mockResolvedValue(cloneStock());
        await StockManager.renderStock();
        expect(rows()[0].textContent).toContain('150.0 kg');
        expect(rows()[0].textContent).not.toContain('Available');
        expect(rows()[0].querySelector('[data-perm="stockValue"]')).not.toBeNull();
        expect(rows()[1].textContent).toContain('40.0 kg');
    });

    test('search filters rendered rows and shows "No items found"', async () => {
        jest.spyOn(FirebaseService, 'getStock').mockResolvedValue(cloneStock());
        await StockManager.renderStock();
        document.getElementById('stockSearchInput').value = 'WHE';
        StockManager.searchStock();
        expect(rows().filter(r => r.style.display !== 'none').map(r => r.textContent)).toEqual([expect.stringContaining('Wheat')]);
        document.getElementById('stockSearchInput').value = 'zzz';
        StockManager.searchStock();
        expect(document.querySelector('.no-results-message').textContent).toBe('No items found');
    });

    test('search by Hindi name when Hindi names are shown', async () => {
        AppState.settings.showHindi = true;
        jest.spyOn(FirebaseService, 'getStock').mockResolvedValue(cloneStock());
        await StockManager.renderStock();
        document.getElementById('stockSearchInput').value = 'गेहूं';
        StockManager.searchStock();
        expect(rows().filter(r => r.style.display !== 'none')).toHaveLength(1);
    });

    // BUG: see #96 — stock search only matches the displayed name, so a Hindi query finds nothing in English mode.
    test.skip('search by Hindi name while English names are shown', async () => {
        jest.spyOn(FirebaseService, 'getStock').mockResolvedValue(cloneStock());
        await StockManager.renderStock();
        document.getElementById('stockSearchInput').value = 'गेहूं';
        StockManager.searchStock();
        expect(rows().filter(r => r.style.display !== 'none')).toHaveLength(1);
    });

    test('add adjustment records previous stock from the id bucket (#29: replay folds legacy names into the id)', async () => {
        AppState.stock = cloneStock();
        const save = jest.spyOn(FirebaseService, 'startSaveStockAdjustment').mockReturnValue({ record: {}, committed: Promise.resolve() });
        jest.spyOn(FirebaseService, 'calculateStock').mockResolvedValue({});
        jest.spyOn(StockManager, 'renderAdjustmentHistory').mockImplementation(() => {});
        StockManager.loadAdjustItemsDropdown();
        document.getElementById('adjustItem').value = 'item-rice';
        document.getElementById('adjustType').value = 'add';
        document.getElementById('adjustReasonCode').value = 'other';
        document.getElementById('adjustQuantity').value = '25';
        document.getElementById('adjustReason').value = 'recount';
        await StockManager.applyStockAdjustment();
        expect(save).toHaveBeenCalledWith(expect.objectContaining({
            itemId: 'item-rice', itemName: 'Rice', adjustType: 'add', quantity: 25,
            previousStock: 100, newStock: 125, reason: 'Other: recount', createdBy: 'owner1'
        }));
    });

    test('rejects a missing item or non-positive quantity', async () => {
        const save = jest.spyOn(FirebaseService, 'startSaveStockAdjustment').mockReturnValue({ record: {}, committed: Promise.resolve() });
        StockManager.loadAdjustItemsDropdown();
        await StockManager.applyStockAdjustment();
        expect(toast).toHaveBeenLastCalledWith('Please select an item');
        document.getElementById('adjustItem').value = 'item-rice';
        document.getElementById('adjustQuantity').value = '-3';
        await StockManager.applyStockAdjustment();
        expect(toast).toHaveBeenLastCalledWith(expect.stringMatching(/^Please enter a valid quantity/));
        expect(save).not.toHaveBeenCalled();
    });

    // #72: "Set" to 0 is allowed, but only with a reason.
    test('can set stock to 0 (with a reason)', async () => {
        AppState.stock = cloneStock();
        const save = jest.spyOn(FirebaseService, 'startSaveStockAdjustment').mockReturnValue({ record: {}, committed: Promise.resolve() });
        jest.spyOn(FirebaseService, 'calculateStock').mockResolvedValue({});
        jest.spyOn(StockManager, 'renderAdjustmentHistory').mockImplementation(() => {});
        StockManager.loadAdjustItemsDropdown();
        const select = document.getElementById('adjustItem');
        select.value = [...select.options].find(o => /Wheat/.test(o.textContent)).value;
        document.getElementById('adjustType').value = 'set';
        document.getElementById('adjustQuantity').value = '0';
        await StockManager.applyStockAdjustment();
        expect(save).not.toHaveBeenCalled();

        document.getElementById('adjustReasonCode').value = 'other';
        document.getElementById('adjustReason').value = 'spoiled';
        await StockManager.applyStockAdjustment();
        expect(save).toHaveBeenCalledWith(expect.objectContaining({
            itemId: 'item-wheat', adjustType: 'set', previousStock: 40, newStock: 0,
            reasonCode: 'other', reason: expect.stringContaining('spoiled')
        }));
    });
});

describe('Today (day.js)', () => {
    const IDS = ['todayTotalPurchases', 'todayPurchaseCount', 'todayTotalSales', 'todaySaleCount', 'todayLaborCost',
        'todayBusinessExpenses', 'todayPersonalExpenses', 'todayTotalIn', 'todayTotalOut', 'todayNetCashFlow',
        'todayHero', 'todayCashReceived', 'todayOnlineReceived', 'todayCashPaid', 'todayOnlinePaid',
        'todayDueReceived', 'todayDuePaid', 'todayDueToReceive', 'todayDueToPay', 'todayMeter', 'todayDetails', 'todayDetailsTitle', 'todayDetailsBody'];
    const val = (id) => document.getElementById(id).textContent;
    const money = (n) => formatRupees(n);

    beforeEach(() => {
        jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
        jest.setSystemTime(new Date(2026, 9, 21, 15, 0, 0)); // 21 Oct 2026, 3 pm IST
        document.body.innerHTML = IDS.map(id => `<div id="${id}"></div>`).join('');
        AppState.purchaseHistory = [
            { id: 'p1', date: '2026-10-21T09:00:00', grandTotal: 2568, billTotal: 2580, laborCharges: 12,
              items: [{ name: 'Rice', qty: 60, rate: 25.5, total: 1530 }, { name: 'Wheat', qty: 35, rate: 30, total: 1050 }],
              payment: { cash: 1000, online: 500, due: 1068 } },
            { id: 'p0', date: '20/10/2026', grandTotal: 999, payment: { cash: 999 } } // yesterday (DD/MM)
        ];
        AppState.salesHistory = [
            { id: 'w1', date: '2026-10-21T12:00:00', total: 5000, items: [{ name: 'Rice', qty: 140, rate: 35.71, total: 5000 }],
              payment: { cash: 3000, online: 0, due: 2000 } }
        ];
        AppState.retailSalesHistory = [
            { id: 'r1', date: '21/10/2026', total: 795, items: [{ name: 'Rice', qty: 12.5, rate: 36, total: 450 }, { name: 'Wheat', qty: 12, rate: 28.75, total: 345 }],
              cashPayment: 300, dueAmount: 495, payment: { cash: 300, online: 0, due: 495 } },
            { id: 'r2', date: '2026-10-22T00:30:00', total: 100, payment: { cash: 100 } } // tomorrow
        ];
        AppState.expensesHistory = [
            { id: 'e1', date: '2026-10-21', amount: 150, category: 'business' },
            { id: 'e2', date: '21/10/2026', amount: 80, category: 'personal' }
        ];
    });
    afterEach(() => {
        jest.useRealTimers();
        ['purchaseHistory', 'salesHistory', 'retailSalesHistory', 'expensesHistory'].forEach(k => { AppState[k] = []; });
    });

    test('headline numbers for the local day (ISO and DD/MM dates)', () => {
        DayManager.loadTodayData();
        expect(val('todayTotalPurchases')).toBe(money(2568));
        expect(val('todayPurchaseCount')).toBe('1');
        expect(val('todayTotalSales')).toBe(money(5795));
        expect(val('todaySaleCount')).toBe('2');
        expect(val('todayLaborCost')).toBe(money(12));
        expect(val('todayBusinessExpenses')).toBe(money(150));
        expect(val('todayPersonalExpenses')).toBe(money(80));
        expect(val('todayCashReceived')).toBe(money(3300));
        expect(val('todayOnlinePaid')).toBe(money(500));
        expect(val('todayCashPaid')).toBe(money(1000 + 230));
        expect(val('todayTotalIn')).toBe(money(3300));
        expect(val('todayTotalOut')).toBe(money(1730));
        expect(document.getElementById('todayHero').getAttribute('aria-label')).toBe(`Net today ${money(1570)}`);
        expect(val('todayNetCashFlow')).toBe(money(1570));
        expect(val('todayDueToReceive')).toBe(money(2495));
        expect(val('todayDueToPay')).toBe(money(1068));
    });

    test('the hero meter: total in and total out as the two shares of one bar, hidden at ₹0 / ₹0', () => {
        DayManager.loadTodayData();
        const meter = document.getElementById('todayMeter');
        expect(meter.hidden).toBe(false);
        expect([...meter.children].map(s => [s.className, s.style.getPropertyValue('--w').trim()])).toEqual([['today-meter-in', '3300'], ['today-meter-out', '1730']]);
        DayManager.renderMeter(0, 0);
        expect(meter.hidden).toBe(true);
        expect(meter.children).toHaveLength(0);
        // .meter sets display, so [hidden] needs its own rule to hide it
        expect(require('fs').readFileSync(require('path').join(__dirname, '../../css/surfaces.css'), 'utf8')).toMatch(/\.meter\[hidden\] \{\s*display: none;\s*\}/);
    });

    test('items: two-line rows like Stock per bill type (D-094): name | Total, then kg | ₹/kg; highest total first, no header, no total row', () => {
        DayManager.loadTodayData();
        const q = (row, s) => row.querySelector(s)?.textContent ?? null;
        const rows = (id) => [...document.querySelectorAll(`#${id} > .row`)].map(r => [q(r, '.row-main .row-title'), q(r, '.row-main .row-meta'), q(r, '.row-trail .row-amt'), q(r, '.row-trail .row-meta')]);
        expect(document.querySelector('.today-items table, .today-items th')).toBeNull();
        expect(rows('todayPurchaseItems')).toEqual([['Rice', '60 kg', money(1530), '₹25.50/kg'], ['Wheat', '35 kg', money(1050), '₹30/kg']]);
        expect(rows('todayRetailItems')).toEqual([['Rice', '12.5 kg', money(450), '₹36/kg'], ['Wheat', '12 kg', money(345), '₹28.75/kg']]);
        expect(rows('todayWholesaleItems')).toEqual([['Rice', '140 kg', money(5000), '₹35.71/kg']]);
        // Total and ₹/kg hide with that bill type's rates permission; the kg stays
        expect(['todayPurchaseItems', 'todayRetailItems', 'todayWholesaleItems'].map(id => [...document.querySelectorAll(`#${id} [data-perm]`)].map(el => [el.className, el.dataset.perm])[0]))
            .toEqual([['row-trail', 'purchaseRates'], ['row-trail', 'retailRates'], ['row-trail', 'wholesaleRates']]);
        expect(document.querySelector('.today-items .row-main [data-perm]')).toBeNull();
        expect(document.querySelector('.today-items-n')).toBeNull(); // ×N only when an item is on more than one bill
        expect(document.querySelector('#todayItemsToggle .disclosure-summary').textContent).toBe('2 bought · 2 sold');
    });

    test('items: ×N when the item is on N > 1 bills of that type', () => {
        AppState.retailSalesHistory.push({ id: 'r3', date: '2026-10-21T13:00:00', total: 60, items: [{ name: 'Wheat', qty: 2, rate: 30, total: 60 }], payment: { cash: 60 } });
        DayManager.loadTodayData();
        const badges = [...document.querySelectorAll('#todayRetailItems .today-items-n')].map(b => [b.closest('.row').querySelector('.today-items-name').textContent, b.textContent]);
        expect(badges).toEqual([['Wheat', '×2']]);
    });

    test('empty day', () => {
        ['purchaseHistory', 'salesHistory', 'retailSalesHistory', 'expensesHistory'].forEach(k => { AppState[k] = []; });
        DayManager.loadTodayData();
        expect(val('todayTotalSales')).toBe(money(0));
        expect(document.getElementById('todayDetails').hidden).toBe(true);
        expect(document.getElementById('todayPurchaseItems')).toBeNull();
    });

    // #95: due payments recorded on bills today show as "due received".
    test('a due collected today shows as "due received"', () => {
        AppState.retailSalesHistory[0].payments = [{ amount: 200, date: '2026-10-21T14:00:00' }];
        DayManager.loadTodayData();
        expect(val('todayDueReceived')).toBe(money(200));
    });
});

describe('Admin → Users', () => {
    let fake;
    beforeEach(() => {
        fake = createFakeFirestore();
        window.firebase = { ...fake.firebase, auth: () => ({ sendPasswordResetEmail: jest.fn(async () => {}) }) };
        global.firebase = window.firebase;
        jest.spyOn(UIManager, 'showLoading').mockImplementation(() => {});
        fake.seed('users', [
            { id: 'owner1', name: 'Owner', email: 'o@x', role: 'owner', status: 'active', createdAt: 1 },
            { id: 'new1', name: 'Newbie', email: 'n@x', role: 'staff', status: 'pending', createdAt: 3 },
            { id: 'legacy1', name: 'Legacy', email: 'l@x', role: 'manager' },           // no status, no createdAt
            { id: 'norole', name: 'NoRole', email: 'r@x', createdAt: 2 }               // no role → pending
        ]);
        document.body.innerHTML = '<div id="adminTabsContainer"></div><div id="adminContainer"></div><div id="teamPeopleCard" hidden><div id="teamPeople"></div></div>';
    });
    afterEach(() => { delete window.firebase; delete global.firebase; });

    test('Admin › Users points to Settings › Team, where people are managed (U-54)', async () => {
        AdminManager.activeTab = 'users';
        await AdminManager.init();
        await new Promise((r) => setTimeout(r));
        expect(document.querySelector('#adminTeamLink button').getAttribute('data-onclick')).toContain("settings-team");
        expect(document.querySelector('#adminContainer #adminPendingUsers')).toBeNull();
    });

    test('Settings › Team splits pending (status pending or no role) from active users', async () => {
        await AdminManager.renderTeam();
        expect(document.getElementById('teamPeopleCard').hidden).toBe(false);
        const pending = document.getElementById('adminPendingUsers').textContent;
        const active = document.getElementById('adminActiveUsers').textContent;
        expect(pending).toContain('Newbie');
        expect(pending).toContain('NoRole');
        expect(active).toContain('Legacy');
        expect(active).toContain('Owner');
        expect(active).toContain('(You)');
    });

    test('approve writes role from the picker, active status and approver', async () => {
        await AdminManager.renderTeam();
        document.getElementById('role-new1').value = 'manager';
        await AdminManager.approveUser('new1');
        expect(fake.raw('users').get('new1')).toMatchObject({ role: 'manager', status: 'active', approvedBy: 'owner1' });
        expect(document.getElementById('adminActiveUsers').textContent).toContain('Newbie');
    });

    test('approve (D-086): Aadhat and Rentals beside the role, filled from the role defaults; one must stay on', async () => {
        AppState.settings = { ...(AppState.settings || {}), roleAccess: { manager: { rentals: true } } };
        try {
            await AdminManager.renderTeam();
            const sw = (k) => document.getElementById(`area-${k}-new1`);
            expect([sw('aadhat').checked, sw('rentals').checked]).toEqual([true, false]);
            document.getElementById('role-new1').value = 'manager';
            AdminManager.pendingRoleChanged('new1');
            expect([sw('aadhat').checked, sw('rentals').checked]).toEqual([true, true]);
            sw('aadhat').checked = false;
            sw('rentals').checked = false;
            await AdminManager.approveUser('new1');
            expect(fake.raw('users').get('new1').status).not.toBe('active');
            sw('rentals').checked = true;
            await AdminManager.approveUser('new1');
            expect(fake.raw('users').get('new1')).toMatchObject({ role: 'manager', status: 'active', aadhat: false, rentRole: 'manager' });
        } finally {
            delete AppState.settings.roleAccess;
        }
    });

    test('reject keeps the profile as rejected (#84), only after confirmation', async () => {
        const modal = jest.spyOn(UIManager, 'showModal').mockResolvedValueOnce(false).mockResolvedValueOnce(true);
        await AdminManager.rejectUser('new1');
        expect(fake.raw('users').get('new1').status).not.toBe('rejected');
        await AdminManager.rejectUser('new1');
        expect(fake.raw('users').get('new1').status).toBe('rejected');
        expect(modal).toHaveBeenCalledTimes(2);
    });

    test('non-owners cannot open the admin panel', async () => {
        AppState.userRole = 'manager';
        AdminManager.activeTab = 'users';
        await AdminManager.init();
        await new Promise((r) => setTimeout(r)); // init() starts loadUsers without awaiting it
        expect(document.getElementById('adminTabsContainer').innerHTML).toBe('');
        expect(fake.stats.gets).toBe(0);
    });

    test('user names are escaped in the lists', async () => {
        fake.seed('users', [{ id: 'x1', name: '<img src=x onerror=alert(1)>', email: 'x@x', status: 'pending' }]);
        await AdminManager.loadUsers();
        expect(document.querySelector('#adminPendingUsers img')).toBeNull();
    });

    test('Admin no longer duplicates Settings › Aadhat: no Configure tab, old tab opens Settings', () => {
        window.app = { nav: { showTab: jest.fn() } };
        AdminManager.activeTab = 'users';
        AdminManager.renderTabs();
        const tabs = document.getElementById('adminTabsContainer');
        expect(tabs.innerHTML).not.toContain("showTab('configure')");
        expect(tabs.textContent).not.toMatch(/Configure/);
        expect(tabs.querySelector('.admin-open-settings').getAttribute('data-onclick')).toContain("showTab('settings-shop'");
        AdminManager.showTab('configure');
        expect(window.app.nav.showTab).toHaveBeenCalledWith('settings-shop');
        expect(AdminManager.activeTab).toBe('users');
        expect(document.querySelector('[id^="adminCheck_"]')).toBeNull();
        expect(AdminManager.renderConfigure).toBeUndefined();
        expect(AdminManager.saveCheckThresholds).toBeUndefined();
        delete window.app;
    });
});

describe('Settings', () => {
    let shared;
    beforeEach(() => {
        document.body.innerHTML = `
          <input id="settingHeavyWeight"><input id="settingLaborRate">
          <input type="checkbox" id="settingAutoLabor"><input type="checkbox" id="settingShowHindi">
          <span id="userEmail"></span><div id="diagnosticsContainer"></div>`;
        window.app = { items: { render: jest.fn() }, billing: { loadItemsDropdown: jest.fn() } };
        AppState.printerSettings = { enabled: false };
        jest.spyOn(SettingsManager, 'updatePrinterStatus').mockImplementation(() => {});
        shared = jest.spyOn(FirebaseService, 'saveSharedLabourSettings').mockResolvedValue(undefined);
        localStorage.clear();
    });
    afterEach(() => { delete window.app; localStorage.clear(); });

    test('loads settings into the form and saves edits to AppState, localStorage and the shared setting', async () => {
        AppState.settings = { heavyWeightThreshold: 35, laborRate: 7, autoLaborEnabled: false, showHindi: true };
        SettingsManager.loadSettings();
        expect(document.getElementById('settingHeavyWeight').value).toBe('35');
        expect(document.getElementById('settingShowHindi').checked).toBe(true);
        expect(document.getElementById('userEmail').textContent).toBe('o@x');

        document.getElementById('settingLaborRate').value = '8';
        document.getElementById('settingAutoLabor').checked = true;
        expect(await SettingsManager.saveSettings()).toBe(true);
        expect(AppState.settings).toMatchObject({ heavyWeightThreshold: 35, laborRate: 8, autoLaborEnabled: true, showHindi: true });
        expect(JSON.parse(localStorage.getItem('settings')).laborRate).toBe(8);
        expect(shared).toHaveBeenCalledWith({ laborRate: 8, heavyWeightThreshold: 35, labourPackageKg: 35 });
        expect(window.app.items.render).toHaveBeenCalled();
    });

    test('a blank or invalid labour rate is saved as ₹6 for everyone (#20)', async () => {
        AppState.settings.laborRate = 8;
        document.getElementById('settingHeavyWeight').value = '30';
        document.getElementById('settingLaborRate').value = '';
        await SettingsManager.saveSettings();
        expect(AppState.settings.laborRate).toBe(6);
        expect(shared).toHaveBeenCalledWith({ laborRate: 6, heavyWeightThreshold: 30, labourPackageKg: 35 });
    });

    test('only the owner can change the shared labour rate (#20)', async () => {
        AppState.userRole = 'manager';
        SettingsManager.loadSettings();
        expect(document.getElementById('settingLaborRate').disabled).toBe(true);
        document.getElementById('settingLaborRate').value = '9';
        expect(await SettingsManager.saveSettings()).toBe(false);
        expect(shared).not.toHaveBeenCalled();
        expect(AppState.settings.laborRate).toBe(6);
        expect(document.getElementById('settingLaborRate').value).toBe('6');
    });

    test('startup: the shared value wins on every device; the owner seeds it once from this phone (#20)', async () => {
        AppState.userRole = 'staff';
        await SettingsManager.applySharedSettings({ minClientVersion: 3, laborRate: 7.5, heavyWeightThreshold: 'x' });
        expect(AppState.settings).toMatchObject({ laborRate: 7.5, heavyWeightThreshold: 30 });
        expect(JSON.parse(localStorage.getItem('settings')).laborRate).toBe(7.5);

        await SettingsManager.applySharedSettings(null);
        expect(shared).not.toHaveBeenCalled();

        AppState.userRole = 'owner';
        AppState.settings.laborRate = 5;
        await SettingsManager.applySharedSettings({ minClientVersion: 3 });
        expect(shared).toHaveBeenCalledWith({ laborRate: 5, heavyWeightThreshold: 30, labourPackageKg: 35 }, { checked: false });
    });

    test('audit log (Diagnostics): owner-only, filter by action, user text escaped', async () => {
        AppState.userRole = 'staff';
        await DiagnosticsManager.loadAuditLogs();
        expect(toast).toHaveBeenCalledWith('Only owners can view audit logs');

        DiagnosticsManager.auditPeople = new Map();
        DiagnosticsManager.auditLogs = [
            { action: 'DELETE_BILL', timestamp: Date.now(), userName: '<b>x</b>', userRole: 'staff', details: { billNumber: 'P1', amount: 50 } },
            { action: 'CREATE_SALE', timestamp: Date.now(), userName: 'Asha', userRole: 'owner', details: {} }
        ];
        DiagnosticsManager.filterAuditLogs('DELETE_BILL');
        const list = document.getElementById('diagnosticsContainer');
        expect(list.textContent).toContain('Delete bill');
        expect(list.textContent).toContain('Bill: P1 • Amount: ₹50');
        expect(list.textContent).not.toContain('Asha');
        expect(list.querySelector('b')).toBeNull();
    });

    test('audit log (#85): the writer is named from their profile; the name the phone stored is marked unchecked', async () => {
        AppState.userRole = 'owner';
        jest.spyOn(AuditService, 'getRecentLogs').mockResolvedValue([
            { action: 'DELETE_BILL', timestamp: Date.now(), userId: 'm1', userName: 'Owner Ji', userRole: 'owner', details: {} },
            { action: 'VOID_BILL', timestamp: Date.now(), userId: 's1', userName: 'Sita', userRole: 'staff', details: {} },
            { action: 'CREATE_SALE', timestamp: Date.now(), userId: 'gone', userName: 'Who', userRole: 'owner', details: {} },
            { action: 'CREATE_SALE', timestamp: Date.now(), userId: 'r1', userName: 'Ravi', userRole: 'manager', details: {} }
        ]);
        jest.spyOn(FirebaseService, 'loadUsers').mockResolvedValue([
            { id: 'm1', name: 'Manoj', role: 'manager', email: 'manoj@x.in' }, { id: 's1', name: 'Sita', role: 'staff' }, { id: 'gone', role: 'owner' }, { id: 'r1', name: 'Ravi', status: 'disabled' }
        ]);
        DiagnosticsManager.auditFilter = '';
        await DiagnosticsManager.loadAuditLogs();
        const rows = [...document.querySelectorAll('#diagnosticsContainer .diag-audit-card')].map(r => r.textContent.replace(/\s+/g, ' '));
        // a forged name and role: the profile's are shown, the stored name marked
        // (names can be changed by their owner; the email can't, so it is shown too)
        expect(rows[0]).toContain('Manoj (Manager) manoj@x.in · Owner Ji (name as sent by the phone, not checked)');
        expect(rows[1]).toContain('Sita (Member)');
        expect(rows[1]).not.toContain('not checked');
        // a profile without a name: only the stored name and role, marked
        expect(rows[2]).toContain('Who (Owner) (name as sent by the phone, not checked)');
        // removed since: the role (deleted on removal) reads "removed"
        expect(rows[3]).toContain('Ravi (removed)');
    });

    test('Roles & access (#84): owner-only grid; saving writes settings/app and applies at once', async () => {
        document.body.innerHTML += `<div id="roleAccessCard" style="display:none"><div id="roleAccessGrid"></div><p id="roleAccessStatus"></p></div>`;
        const save = jest.spyOn(FirebaseService, 'saveRoleAccess').mockResolvedValue(undefined);
        jest.spyOn(AuditService, 'log').mockResolvedValue(undefined);

        AppState.userRole = 'manager';
        RolesAccessManager.render();
        expect(document.getElementById('roleAccessCard').style.display).toBe('none');
        expect(document.getElementById('roleAccessGrid').innerHTML).toBe('');
        expect(await RolesAccessManager.saveForm()).toBe(false);
        expect(save).not.toHaveBeenCalled();

        AppState.userRole = 'owner';
        RolesAccessManager.render();
        expect(document.getElementById('roleAccessCard').style.display).toBe('');
        expect(document.getElementById('ra-staff-finance').checked).toBe(false);
        expect(document.getElementById('ra-manager-finance').checked).toBe(true);
        expect(document.getElementById('ra-staff-editDays').value).toBe('2');
        expect(document.getElementById('roleAccessGrid').textContent).toContain('Member');
        expect(document.getElementById('roleAccessGrid').textContent).not.toMatch(/staff/i);
        // One table of every page (D-079), grouped as More: Crew owner only, Rentals per person, switches for the rest
        const rows = [...document.querySelectorAll('#roleAccessGrid tbody tr:not(.role-sect)')];
        const rowOf = (label) => rows.find(r => r.querySelector('th')?.textContent === label);
        PAGES.filter(p => p.group !== 'rentals').forEach(p => expect(rowOf(t(p.label))).toBeTruthy());
        const groups = [...document.querySelectorAll('#roleAccessGrid .role-sect')].map(r => r.textContent.trim());
        expect(groups.slice(0, 4)).toEqual(['Daily', 'Money', 'Manage', 'Setup']);
        // Crew is a switch, off for both roles by default (D-086)
        expect([document.getElementById('ra-manager-crew').checked, document.getElementById('ra-staff-crew').checked]).toEqual([false, false]);
        // Aadhat and Rentals head the card (D-086): on / off per role
        expect([document.getElementById('ra-staff-aadhat').checked, document.getElementById('ra-staff-rentals').checked]).toEqual([true, false]);
        expect(document.getElementById('roleAccessGrid').firstElementChild.id).toBe('roleAreas');
        expect(document.getElementById('ra-staff-dues').checked).toBe(true);
        // Rates they can see: folded; today's defaults (members: retail only; managers: all three)
        const rates = document.getElementById('roleRates');
        expect(rates.tagName).toBe('DETAILS');
        expect(rates.open).toBe(false);
        // First in the card, its summary names each role's kinds (found without scrolling past the pages)
        expect(document.getElementById('roleAreas').nextElementSibling.nextElementSibling).toBe(rates);
        expect(document.getElementById('roleRatesNow').textContent).toBe('Manager: Purchase · Retail · Wholesale; Member: Retail');
        expect(['purchaseRates', 'retailRates', 'wholesaleRates'].map(p => document.getElementById(`ra-staff-${p}`).checked)).toEqual([false, true, false]);
        expect(['purchaseRates', 'retailRates', 'wholesaleRates'].map(p => document.getElementById(`ra-manager-${p}`).checked)).toEqual([true, true, true]);
        // Without purchase rates, profit and stock value go too (they reveal the cost)
        expect(document.getElementById('ra-staff-profit').disabled).toBe(true);
        document.getElementById('ra-manager-purchaseRates').checked = false;
        RolesAccessManager.syncCost('manager');
        expect(['profit', 'stockValue'].map(p => document.getElementById(`ra-manager-${p}`)).map(el => [el.checked, el.disabled])).toEqual([[false, true], [false, true]]);
        document.getElementById('ra-manager-purchaseRates').checked = true;
        RolesAccessManager.syncCost('manager');
        expect(document.getElementById('ra-manager-profit').disabled).toBe(false);
        document.getElementById('ra-manager-profit').checked = true;
        document.getElementById('ra-manager-stockValue').checked = true;

        // Personal expenses start off (#98); what the owner saves here is a choice (marked)
        expect(document.getElementById('ra-manager-personalExpenses').checked).toBe(false);
        document.getElementById('ra-staff-reports').checked = true;
        document.getElementById('ra-manager-personalExpenses').checked = true;
        document.getElementById('ra-staff-editDays').value = '45';
        expect(await RolesAccessManager.saveForm()).toBe(true);
        const saved = save.mock.calls[0][0];
        expect(saved.staff).toMatchObject({ reports: true, personalExpenses: false, personalExpensesChosen: true, editDays: 30, finance: false });
        expect(saved.manager).toEqual({ ...ROLE_ACCESS_DEFAULTS.manager, personalExpenses: true, personalExpensesChosen: true });
        expect(AppState.settings.roleAccess).toEqual(saved);
        expect(JSON.parse(localStorage.getItem('settings')).roleAccess.staff.reports).toBe(true);
        expect(AuditService.log).toHaveBeenCalledWith('CHANGE_ROLE_ACCESS', { changes: expect.stringContaining('staff.reports=true') });
        expect(AuditService.log.mock.calls[0][1].changes).toContain('manager.personalExpenses=true');
        delete AppState.settings.roleAccess;
    });

    test('Roles & access: startup read uses settings/app.roleAccess, defaults when missing', () => {
        RolesAccessManager.applyShared({ roleAccess: { staff: { finance: true } } });
        expect(AppState.settings.roleAccess.staff.finance).toBe(true);
        RolesAccessManager.applyShared(null);
        expect(AppState.settings.roleAccess).toEqual({
            manager: { ...ROLE_ACCESS_DEFAULTS.manager, personalExpensesChosen: true },
            staff: { ...ROLE_ACCESS_DEFAULTS.staff, personalExpensesChosen: true }
        });
        delete AppState.settings.roleAccess;
    });
});

describe('Diagnostics', () => {
    const ERRORS = [
        { id: 'e1', type: 'uncaught', message: '<script>x</script>', count: 3, lastSeen: Date.UTC(2026, 9, 21, 6, 0) },
        { id: 'e2', type: 'console.error', message: 'boom', count: 1 },
        { id: 'e3', type: 'uncaught', message: 'again', count: 2 }
    ];
    beforeEach(() => {
        document.body.innerHTML = '<div id="diagnosticsTabsContainer"></div><div id="diagnosticsContainer"></div>';
        jest.spyOn(UIManager, 'showLoading').mockImplementation(() => {});
        DiagnosticsManager.filter = 'all';
        DiagnosticsManager.activeTab = 'errors';
    });

    test('owner sees error stats; messages are escaped', async () => {
        jest.spyOn(TelemetryService, 'getTelemetryData').mockResolvedValue(ERRORS);
        await DiagnosticsManager.init();
        const stats = [...document.querySelectorAll('.diag-stat-value')].map(e => e.textContent);
        expect(stats).toEqual(['3', '6', '2', '1']);
        expect(document.querySelectorAll('.diag-error-card')).toHaveLength(3);
        expect(document.querySelector('#diagnosticsContainer script')).toBeNull();
    });

    test('filter by type', async () => {
        jest.spyOn(TelemetryService, 'getTelemetryData').mockResolvedValue(ERRORS);
        await DiagnosticsManager.init();
        DiagnosticsManager.filterByType('console.error');
        expect([...document.querySelectorAll('.diag-error-message')].map(e => e.textContent)).toEqual(['boom']);
        DiagnosticsManager.filterByType('all');
    });

    test('non-owners are refused before any telemetry read', async () => {
        AppState.userRole = 'member';
        const read = jest.spyOn(TelemetryService, 'getTelemetryData').mockResolvedValue([]);
        await DiagnosticsManager.init();
        expect(read).not.toHaveBeenCalled();
        expect(document.getElementById('diagnosticsContainer').innerHTML).toBe('');
    });

    // #216: managers get Number checks only — still no telemetry read.
    test('managers see only Number checks and never read telemetry', async () => {
        AppState.userRole = 'manager';
        DiagnosticsManager.activeTab = 'errors';
        const read = jest.spyOn(TelemetryService, 'getTelemetryData').mockResolvedValue([]);
        await DiagnosticsManager.init();
        await DiagnosticsManager.showTab('errors');
        expect(read).not.toHaveBeenCalled();
        expect(DiagnosticsManager.activeTab).toBe('numbers');
    });

    test('subtitle matches the role; owner timings sit behind Technical details (F24)', async () => {
        document.body.insertAdjacentHTML('afterbegin', '<p id="diagnosticsSubtitle"></p>');
        AppState.userRole = 'manager';
        jest.spyOn(TelemetryService, 'getTelemetryData').mockResolvedValue([]);
        await DiagnosticsManager.init();
        expect(document.getElementById('diagnosticsSubtitle').textContent).toBe('Number checks on the data loaded on this phone');
        expect(document.querySelector('.diagnostics-technical')).toBeNull();

        AppState.userRole = 'owner';
        DiagnosticsManager.activeTab = 'errors';
        await DiagnosticsManager.init();
        expect(document.getElementById('diagnosticsSubtitle').textContent).toBe('App errors, audit logs and number checks');
        const technical = document.querySelector('details.diagnostics-technical');
        expect(technical.querySelector('summary').textContent).toContain('Technical details');
        expect(technical.open).toBe(false);
        expect(technical.querySelector('.diagnostics-reads')).not.toBeNull();
    });

    // #114: Firestore Timestamps render as a real date.
    test('Firestore Timestamp "last seen" renders as a date', () => {
        const ts = { seconds: 1792560000, nanoseconds: 0, toDate: () => new Date(1792560000000), toMillis: () => 1792560000000 };
        const html = DiagnosticsManager.renderErrorCard({ id: 'e9', type: 'manual', message: 'm', lastSeen: ts });
        expect(html).not.toContain('Invalid Date');
    });
});
