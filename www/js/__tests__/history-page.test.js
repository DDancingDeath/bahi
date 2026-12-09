/**
 * @fileoverview History page review fixes: Purchase | Sale tabs, Sale's Type filter All / Retail / Wholesale
 * (2026-12-04; Type = Wholesale replaces the old Wholesale tab, F14), old-app
 * carried dues hidden behind a per-tab toggle, one aligned row layout shared
 * with Wholesale's recent bills, and the plain "not updated live" notice.
 */

jest.mock('../firebase/firestore-service.js', () => ({ FirebaseService: { db: null } }));
jest.mock('../services/printer.js', () => ({ PrinterService: {} }));
jest.mock('../services/audit.js', () => ({ AuditService: { log: jest.fn(), ACTIONS: {} } }));
jest.mock('../ui/infinite-scroll.js', () => ({ attachOlderHistoryScroll: jest.fn() }));

import fs from 'fs';
import path from 'path';
import { AppState } from '../utils/state.js';
import { HistoryManager } from '../modules/history.js';
import { WholesaleSalesManager } from '../modules/wholesale-sales.js';
import { HISTORY_TAB_KEY, HISTORY_KIND_KEY, HISTORY_FILTER_KEY } from '../utils/history-filters.js';
import { BILL_ROW_SLOTS, byNameHtml, paymentChipsHtml } from '../ui/bill-row.js';
import { setLang } from '../i18n/index.js';
import { resolveRoute } from '../ui/navigation.js';
import en from '../i18n/en.js';
import hi from '../i18n/hi.js';

const WWW = path.join(__dirname, '..', '..');
const read = (rel) => fs.readFileSync(path.join(WWW, rel), 'utf8');

const day = (offset, h = 10) => {
    const n = new Date();
    return new Date(n.getFullYear(), n.getMonth(), n.getDate() + offset, h).getTime();
};
const bill = (id, timestamp, extra = {}) => ({
    id, billNumber: id, customerName: `Party ${id}`, timestamp, totalPackets: 2,
    items: [{ name: 'Wheat', qty: 1, rate: 1 }], total: 100, payment: { cash: 100, online: 0, due: 0 }, ...extra
});
const opening = (id, timestamp, amount = 2500) => bill(id, timestamp, {
    items: [], total: 0, totalPackets: undefined, payment: { cash: 0, online: 0, due: amount },
    dueAmount: amount, openingBalance: { migrated: true, amount, billTotal: amount, paidBefore: 0 }
});

const html = `
    <div id="history">
      <div class="history-type-filter">
        <button data-type="purchase"></button><button data-type="sale"></button>
      </div>
      <button id="historyFilterBtn"><span id="historyFilterCount" hidden></span></button>
      <div id="historyKindField" hidden><div class="history-kind-filter">
        <button data-kind="all"></button><button data-kind="retail"></button><button data-kind="wholesale"></button></div></div>
      <select id="historyDatePreset"><option value="all"></option><option value="today"></option>
        <option value="yesterday"></option><option value="week"></option><option value="month"></option>
        <option value="lastMonth"></option><option value="custom"></option></select>
      <div id="historyCustomRange" hidden><input id="historyFromDate"><input id="historyToDate"></div>
      <div id="historyRangeLabel" hidden></div>
      <input id="historySearch" value="">
      <div id="wrap"><div id="historyList"></div></div>
    </div>
    <div id="wholesale-sales">
      <div id="salesRecentList"></div>
    </div>`;

const historyNos = () => [...document.querySelectorAll('#historyList .bill-row__link')].map(s => s.textContent.replace('#', ''));
const recentNos = () => [...document.querySelectorAll('#salesRecentList .bill-row__no [data-onclick]')].map(s => s.textContent.replace('#', ''));

beforeEach(() => {
    document.body.innerHTML = html;
    sessionStorage.clear();
    localStorage.clear();
    Object.assign(HistoryManager, { filter: null, homeTab: null, homeDates: null, pageKey: '', viewMode: 'card', showOpening: { purchase: false, sale: false } });
    delete window.FirebaseService;
    window.app = { nav: { showTab: jest.fn() } };
    AppState.historyLoadedFrom = 0;
    AppState.userRole = 'staff';
    AppState.settings = {};
    AppState.purchaseHistory = [bill('P1', day(0)), opening('P-OLD-1', day(-2)), opening('P-OLD-2', day(-3))];
    AppState.retailSalesHistory = [bill('S20261022-005', day(-1)), opening('S-OLD-1', day(-4))];
    AppState.salesHistory = [bill('W1', day(0, 12), { source: 'sales-tab' }), bill('W2', day(-5)), opening('W-OLD-1', day(-6))];
});

const pressed = (sel) => document.querySelector(`${sel}[aria-pressed="true"]`)?.dataset;
const shownTab = () => pressed('.history-type-filter [data-type]')?.type;
const shownKind = () => pressed('.history-kind-filter [data-kind]')?.kind;

describe('History tabs: Purchase | Sale (retail + wholesale, Type filter in Filters)', () => {
    test('Sale lists retail and wholesale bills with a type tag for a role that may open Wholesale; the tab is remembered', () => {
        AppState.userRole = 'owner';
        HistoryManager.refreshHistory();
        expect(historyNos()).toEqual(['P1']);
        HistoryManager.filterHistory('sale');
        expect(historyNos()).toEqual(['W1', 'S20261022-005', 'W2']);
        const tags = [...document.querySelectorAll('#historyList .bill-type-tag')].map(s => s.textContent);
        expect(tags).toEqual(['Wholesale', 'Retail', 'Wholesale']);
        // D-062: a plain tag with the kind's dot, no coloured fill
        expect([...document.querySelectorAll('#historyList .bill-type-tag')].map(s => [s.className, s.querySelector('.mode-dot')?.className]))
            .toEqual([['tag bill-type-tag', 'mode-dot wholesale'], ['tag bill-type-tag', 'mode-dot sale'], ['tag bill-type-tag', 'mode-dot wholesale']]);
        expect(localStorage.getItem(HISTORY_TAB_KEY)).toBe('sale');

        HistoryManager.filter = null; // app reopened
        sessionStorage.clear();
        HistoryManager.refreshHistory();
        expect(historyNos()).toEqual(['W1', 'S20261022-005', 'W2']);
        expect(document.querySelector('[data-type="sale"]').classList.contains('active')).toBe(true);
    });

    test('a member without Wholesale sees retail bills only in Sale', () => {
        AppState.userRole = 'staff';
        AppState.settings = { roleAccess: { staff: { wholesale: false } } };
        HistoryManager.filterHistory('sale');
        expect(historyNos()).toEqual(['S20261022-005']);
        expect(document.getElementById('historyList').textContent).not.toMatch(/W1|W2/);
        AppState.settings = {};
    });

    test('the whole row opens the bill (one call, not one per nested element)', () => {
        AppState.userRole = 'owner';
        HistoryManager.filterHistory('sale');
        const row = document.querySelector('#historyList [data-bill-row]');
        expect(row.getAttribute('role')).toBe('button');
        expect(row.getAttribute('data-onclick')).toMatch(/^history\.viewBill\('id:W1', 'wholesale'\)$/);
        expect(row.querySelectorAll('[data-onclick]')).toHaveLength(0);
        HistoryManager.toggleView();
        expect([...document.querySelectorAll('#historyList .bill-table__row .bill-type-tag')].map(s => s.textContent))
            .toEqual(['Wholesale', 'Retail', 'Wholesale']);
        HistoryManager.toggleView();
    });

    test('Type = Wholesale lists only wholesale bills (no type tag) and is remembered; Retail only retail; the summary follows', () => {
        AppState.userRole = 'owner';
        HistoryManager.filterHistory('sale');
        expect(document.getElementById('historyKindField').hidden).toBe(false);
        expect(shownKind()).toBe('all');
        expect(document.getElementById('historyFilterCount').hidden).toBe(true);

        HistoryManager.setSaleKind('wholesale');
        expect(historyNos()).toEqual(['W1', 'W2']);
        expect(shownTab()).toBe('sale');
        expect(shownKind()).toBe('wholesale');
        expect(document.querySelectorAll('#historyList .bill-type-tag')).toHaveLength(0);
        expect(document.getElementById('historyRangeLabel').textContent).toBe('2 bills · ₹200');
        expect(document.getElementById('historyFilterCount').textContent).toBe('1');
        expect([localStorage.getItem(HISTORY_TAB_KEY), localStorage.getItem(HISTORY_KIND_KEY)]).toEqual(['sale', 'wholesale']);
        expect(window.app.nav.showTab).not.toHaveBeenCalled();

        const row = document.querySelector('#historyList [data-bill-row]');
        expect(row.getAttribute('data-onclick')).toBe("history.viewBill('id:W1', 'wholesale')");
        HistoryManager.toggleView();
        expect([...document.querySelectorAll('#historyList tbody tr.bill-table__row')].map(r => r.querySelector('.bill-table__no').textContent)).toEqual(['#W1', '#W2']);
        expect(document.querySelectorAll('#historyList .bill-table__row .bill-type-tag')).toHaveLength(0);
        HistoryManager.toggleView();

        HistoryManager.setSaleKind('retail');
        expect(historyNos()).toEqual(['S20261022-005']);
        expect(document.getElementById('historyRangeLabel').textContent).toBe('1 bill · ₹100');

        // Purchase has no Type filter and does not count it
        HistoryManager.filterHistory('purchase');
        expect(document.getElementById('historyKindField').hidden).toBe(true);
        expect(document.getElementById('historyFilterCount').hidden).toBe(true);
        HistoryManager.filterHistory('sale');
        expect(shownKind()).toBe('retail');
    });

    test('back-compat: an old "wholesale" tab (saved filter, remembered tab, button value) opens Sale with Type = Wholesale', () => {
        AppState.userRole = 'owner';
        sessionStorage.setItem(HISTORY_FILTER_KEY, JSON.stringify({ type: 'wholesale', preset: 'all' }));
        HistoryManager.refreshHistory();
        expect([shownTab(), shownKind()]).toEqual(['sale', 'wholesale']);
        expect(historyNos()).toEqual(['W1', 'W2']);

        HistoryManager.filter = null;
        sessionStorage.clear();
        localStorage.setItem(HISTORY_TAB_KEY, 'wholesale'); // remembered by the app before 2026-12-04
        HistoryManager.refreshHistory();
        expect([shownTab(), shownKind()]).toEqual(['sale', 'wholesale']);

        HistoryManager.setSaleKind('all');
        HistoryManager.filterHistory('wholesale');
        expect([shownTab(), shownKind()]).toEqual(['sale', 'wholesale']);
        HistoryManager.renderHistory('purchase');
        HistoryManager.renderHistory('wholesale');
        expect([shownTab(), shownKind()]).toEqual(['sale', 'wholesale']);
        expect(resolveRoute('wholesale-history')).toEqual({ id: 'wholesale-history', tab: 'history', section: 'wholesale', needs: 'wholesale-sales', nav: 'history' });
    });

    test('NEW-01: Wholesale bills shows Sale with Type = Wholesale for that visit only; a plain visit is back on the remembered tab and Type', () => {
        AppState.userRole = 'owner';
        HistoryManager.open('wholesale');
        expect([shownTab(), shownKind()]).toEqual(['sale', 'wholesale']);
        expect(historyNos()).toEqual(['W1', 'W2']);
        expect(localStorage.getItem(HISTORY_TAB_KEY)).toBeNull();
        HistoryManager.setDatePreset('all');
        expect(JSON.parse(sessionStorage.getItem(HISTORY_FILTER_KEY))).toMatchObject({ type: 'purchase', kind: 'all' });
        HistoryManager.open(null);
        expect(shownTab()).toBe('purchase');
        expect(historyNos()).toEqual(['P1']);

        HistoryManager.filterHistory('sale');
        HistoryManager.open('wholesale');
        HistoryManager.filter = null; // app reopened during the link's visit
        HistoryManager.homeTab = null;
        HistoryManager.open(null);
        expect([shownTab(), shownKind()]).toEqual(['sale', 'all']);

        // The Sale tab tapped during the visit is the user's own Type (All), as the Sale tab was before
        HistoryManager.open('wholesale');
        HistoryManager.filterHistory('sale');
        expect([shownTab(), shownKind()]).toEqual(['sale', 'all']);

        // Type = Wholesale picked on History itself is remembered
        HistoryManager.open('wholesale');
        HistoryManager.setSaleKind('wholesale');
        HistoryManager.open(null);
        expect([shownTab(), shownKind()]).toEqual(['sale', 'wholesale']);
        expect(localStorage.getItem(HISTORY_KIND_KEY)).toBe('wholesale');
    });

    test('Today\'s bills row: History on Today for that visit only; a plain visit is back on the picked dates', () => {
        AppState.userRole = 'owner';
        const preset = () => document.getElementById('historyDatePreset')?.value ?? HistoryManager.getFilter().preset;
        HistoryManager.setDatePreset('month');
        HistoryManager.open('today');
        expect(HistoryManager.getFilter().preset).toBe('today');
        expect(preset()).toBe('today');
        HistoryManager.filterHistory('sale');
        expect(JSON.parse(sessionStorage.getItem(HISTORY_FILTER_KEY)).preset).toBe('month');
        HistoryManager.open(null);
        expect(HistoryManager.getFilter().preset).toBe('month');
        // Dates picked during the visit are the user's own and stay
        HistoryManager.open('today');
        HistoryManager.setDatePreset('week');
        HistoryManager.open(null);
        expect(HistoryManager.getFilter().preset).toBe('week');
        expect(resolveRoute('history-today')).toEqual({ id: 'history-today', tab: 'history', section: 'today', needs: null, nav: 'history' });
    });

    test('a member without Wholesale gets Sale (retail only) for a remembered Wholesale tab, and no Type filter', () => {
        AppState.userRole = 'staff';
        AppState.settings = { roleAccess: { staff: { wholesale: false } } };
        localStorage.setItem(HISTORY_TAB_KEY, 'wholesale');
        HistoryManager.refreshHistory();
        expect(historyNos()).toEqual(['S20261022-005']);
        expect(document.getElementById('historyKindField').hidden).toBe(true);
        expect(document.getElementById('historyFilterCount').hidden).toBe(true);
        expect(document.querySelector('[data-type="sale"]').getAttribute('aria-pressed')).toBe('true');
        AppState.settings = {};
    });

    test('tab labels: Purchase | Sale in English, खरीद | बिक्री in Hindi; Type: All | Retail | Wholesale', () => {
        const tpl = read('templates/history.html');
        const keys = [...tpl.matchAll(/data-type="(?:purchase|sale|wholesale)"[^>]*>.*?data-i18n="([^"]+)"/g)].map(m => m[1]);
        expect(keys).toEqual(['ui.history.tab_purchase', 'ui.history.tab_sale']);
        expect(keys.map(k => en[k])).toEqual(['Purchase', 'Sale']);
        expect(keys.map(k => hi[k])).toEqual(['खरीद', 'बिक्री']);
        expect(tpl).not.toMatch(/data-type="(all|retail|wholesale)"/);
        const kinds = [...tpl.matchAll(/data-kind="(\w+)"[^>]*data-i18n="([^"]+)"/g)].map(m => [m[1], en[m[2]], hi[m[2]]]);
        expect(kinds).toEqual([['all', 'All', 'सभी'], ['retail', 'Retail', 'खुदरा'], ['wholesale', 'Wholesale', 'थोक']]);
    });
});

describe('old-app carried dues in History', () => {
    test('hidden by default; the toggle shows N for the tab and reveals them as a separate group', () => {
        HistoryManager.refreshHistory();
        expect(historyNos()).toEqual(['P1']);
        const chip = document.getElementById('historyOpeningToggle');
        expect(chip.textContent).toBe('Show dues carried from old app (2)');
        expect(chip.getAttribute('aria-pressed')).toBe('false');

        chip.click();
        const group = document.querySelector('#historyList .bill-group--opening');
        expect([...group.querySelectorAll('.bill-row__link')].map(s => s.textContent)).toEqual(['#P-OLD-1', '#P-OLD-2']);
        expect(group.querySelectorAll('.old-app-chip')).toHaveLength(2);
        expect(document.getElementById('historyOpeningToggle').textContent).toBe('Hide dues carried from old app (2)');

        // Per tab: Sale still hides its one opening record
        HistoryManager.filterHistory('sale');
        expect(document.querySelector('#historyList .bill-group--opening')).toBeNull();
        expect(document.getElementById('historyOpeningToggle').textContent).toBe('Show dues carried from old app (1)');
    });

    test('search finds them only when the toggle is on', () => {
        document.getElementById('historySearch').value = 'P-OLD-2';
        HistoryManager.refreshHistory();
        expect(historyNos()).toEqual([]);
        expect(document.getElementById('historyOpeningToggle').textContent).toContain('(1)');
        HistoryManager.toggleOpenings();
        expect(historyNos()).toEqual(['P-OLD-2']);
    });

    test('Table View groups them the same way', () => {
        HistoryManager.viewMode = 'table';
        HistoryManager.refreshHistory();
        expect(document.querySelectorAll('#historyList tr.is-opening')).toHaveLength(0);
        HistoryManager.toggleOpenings();
        expect(document.querySelectorAll('#historyList tr.is-opening')).toHaveLength(2);
        expect(document.querySelector('#historyList .bill-table__group').textContent).toBe('Dues carried from the old app');
    });
});

describe('aligned bill row', () => {
    const slots = (row) => [...row.querySelectorAll('[class^="bill-row__"]')]
        .map(el => el.className.split(' ')[0].replace('bill-row__', ''))
        .filter(s => BILL_ROW_SLOTS.includes(s));

    test('every row has the same slots in column order; chips have their own slot', () => {
        HistoryManager.toggleOpenings();
        const rows = [...document.querySelectorAll('#historyList [data-history-item]')];
        expect(rows.length).toBe(3);
        rows.forEach(row => {
            expect(row.hasAttribute('data-bill-row')).toBe(true);
            expect(slots(row)).toEqual(['no', 'party', 'amount', 'date', 'items', 'chips']);
        });
        const old = rows.find(r => r.classList.contains('is-opening'));
        // The "Old app" chip sits in the chips slot, never next to the amount.
        expect(old.querySelector('.bill-row__chips .old-app-chip')).not.toBeNull();
        expect(old.querySelector('.bill-row__amount').textContent).toBe('₹2,500');
    });

    test('the Due tag is amber (never plain like Cash, U-73), orange-amber after 30 days and red after 90', () => {
        const DAY = 86400000;
        const tone = (days) => {
            const el = document.createElement('div');
            el.innerHTML = paymentChipsHtml({ id: 'x', timestamp: Date.now() - days * DAY, payment: { total: 100, cash: 40, online: 0, due: 60 } });
            const due = el.querySelector('.payment-due');
            return ['warn', 'neg'].find(c => due.classList.contains(c)) || 'ink';
        };
        expect([tone(2), tone(45), tone(120)]).toEqual(['warn', 'warn', 'neg']);
    });

    test('NEW-14: the chips read "Online ₹…", "Cash ₹…", "Due ₹…" (no colon), in Hindi too', () => {
        const chips = () => {
            const el = document.createElement('div');
            el.innerHTML = paymentChipsHtml({ id: 'x', timestamp: Date.now(), payment: { total: 300, cash: 100, online: 11521, due: 50 } });
            return [...el.querySelectorAll('.payment-badge')].map(c => c.textContent);
        };
        expect(chips()).toEqual(['Online ₹11,521', 'Cash ₹100', 'Due ₹50']);
        setLang('hi');
        expect(chips()).toEqual(['ऑनलाइन ₹11,521', 'नकद ₹100', 'बकाया ₹50']);
        setLang('en');
    });

    test('the Wholesale page\'s recent bills use the same row component', () => {
        WholesaleSalesManager.renderSalesHistory();
        expect(recentNos()).toEqual(['W1', 'W2']);
        const row = document.querySelector('#salesRecentList [data-history-item]');
        expect(row.hasAttribute('data-bill-row')).toBe(true);
        expect(slots(row)).toEqual(['no', 'party', 'amount', 'date', 'items', 'chips']);
        expect(row.getAttribute('data-type')).toBe('wholesale');
        for (const mod of ['js/modules/history.js', 'js/modules/wholesale-sales.js']) {
            expect(read(mod)).toMatch(/import \{[^}]*buildBillRow[^}]*\} from '\.\.\/ui\/bill-row\.js'/);
        }
    });

    test('History › Wholesale: old-app dues behind the toggle, search and Table View work', () => {
        AppState.userRole = 'owner';
        HistoryManager.filterHistory('wholesale');
        expect(document.getElementById('historyOpeningToggle').textContent).toBe('Show dues carried from old app (1)');
        document.getElementById('historyOpeningToggle').click();
        expect(historyNos()).toEqual(['W-OLD-1', 'W1', 'W2']);
        document.getElementById('historySearch').value = 'W2';
        HistoryManager.refreshHistory();
        expect(historyNos()).toEqual(['W2']);
        HistoryManager.toggleView();
        expect([...document.querySelectorAll('#historyList tbody tr.bill-table__row')].map(r => r.querySelector('.bill-table__no').textContent)).toEqual(['#W2']);
    });

    test('CSS: the bill number never wraps; amounts are right-aligned; desktop uses six fixed columns', () => {
        const css = read('css/history.css');
        const rule = (src, sel) => {
            const m = src.match(new RegExp(`(^|\\n)\\s*([^{}]*\\${sel}[^{}]*)\\{([^}]*)\\}`, 'g')) || [];
            return m.join('\n');
        };
        const noRule = rule(css, '.bill-row__no');
        expect(noRule).toMatch(/white-space:\s*nowrap/);
        expect(noRule).toMatch(/text-overflow:\s*ellipsis/);
        expect(rule(css, '.bill-row__amount')).toMatch(/text-align:\s*right/);
        expect(rule(css, '.bill-table__no')).toMatch(/white-space:\s*nowrap/);

        const desktop = read('css/desktop.css');
        const grid = desktop.match(/\[data-history-item]\[data-bill-row]\s*\{([^}]*)\}/)[1];
        const cols = grid.match(/grid-template-columns:\s*([^;]+);/)[1].trim().split(/\s+(?![^(]*\))/);
        expect(cols).toHaveLength(6);
        expect(desktop).not.toMatch(/bill-row__no[^{]*\{[^}]*white-space:\s*(normal|pre-wrap)/);
    });
});

describe('History › Wholesale respects the role\'s History "days back" limit', () => {
    const DAY = 24 * 60 * 60 * 1000;
    afterEach(() => {
        AppState.userRole = undefined;
        AppState.settings = {};
    });

    test.each([['manager'], ['staff']])('%s with historyDays: older bills hidden, no older months loaded', async (role) => {
        AppState.userRole = role;
        AppState.settings = { roleAccess: { [role]: { historyDays: 3, wholesale: true } } };
        const windowStart = Date.now() - DAY; // loaded window is newer than the cutoff
        window.FirebaseService = {
            getHistoryWindowStart: () => windowStart,
            isFullHistoryLoaded: () => false,
            ensureHistoryFrom: jest.fn(() => new Promise(() => {}))
        };

        HistoryManager.filterHistory('wholesale');
        expect(historyNos()).toEqual(['W1']);
        expect(document.getElementById('historyOpeningToggle')).toBeNull(); // W-OLD-1 is 6 days old
        WholesaleSalesManager.renderSalesHistory();
        expect(recentNos()).toEqual(['W1']);

        // A custom range back to 2020 only loads from the cutoff, never older months.
        await HistoryManager.applyCustomRange('2020-01-01', '');
        await new Promise(r => setTimeout(r, 0));
        const calls = window.FirebaseService.ensureHistoryFrom.mock.calls;
        expect(calls.length).toBeGreaterThan(0);
        calls.forEach(([from]) => {
            expect(from).toBeGreaterThanOrEqual(Date.now() - 3 * DAY - 60000);
            expect(from).toBeLessThan(windowStart);
        });
    });

    test('no limit for the owner: every wholesale bill shows', () => {
        AppState.userRole = 'owner';
        HistoryManager.filterHistory('wholesale');
        expect(historyNos()).toEqual(['W1', 'W2']);
    });
});

describe('"By {name}" on bill rows', () => {
    afterEach(() => setLang('en'));

    test('the name is escaped, wrapped in <strong> unless asked not to, and placed where the language puts it', () => {
        expect(byNameHtml('<b>Ram</b> $&')).toBe('By <strong>&lt;b&gt;Ram&lt;/b&gt; $&amp;</strong>');
        expect(byNameHtml('Ram', false)).toBe('By Ram');
        setLang('hi');
        expect(byNameHtml('Ram')).toBe('<strong>Ram</strong> द्वारा');
    });
});

describe('History date groups and Cards ⇄ Table (2026-12-04)', () => {
    const lastYear = new Date().getFullYear() - 1;
    const old = new Date(lastYear, 5, 1, 10).getTime();
    const heads = () => [...document.querySelectorAll('#historyList .history-group')].map(h => [h.firstChild.textContent, h.lastChild.textContent]);
    const tableHeads = () => [...document.querySelectorAll('#historyList tr.bill-table__group--date')].map(r => r.textContent);
    const addViewButton = () => document.getElementById('historyFilterBtn').insertAdjacentHTML('beforebegin', '<button id="historyViewToggle" aria-pressed="false"></button>');

    beforeEach(() => {
        AppState.purchaseHistory = [
            bill('P1', day(0, 11)), bill('P2', day(0, 9), { total: 300, payment: { cash: 200, online: 0, due: 100 } }),
            bill('P3', day(-1)), bill('P4', old)
        ];
        HistoryManager.viewModeRead = false;
    });

    test('cards: one header per group, newest first, with the group count, ₹ total and Due only when > 0', () => {
        HistoryManager.refreshHistory();
        expect(heads()).toEqual([
            ['Today', '2 bills · ₹400 · Due ₹100'],
            ['Yesterday', '1 bill · ₹100'],
            [String(lastYear), '1 bill · ₹100']
        ]);
        expect(historyNos()).toEqual(['P1', 'P2', 'P3', 'P4']);
        HistoryManager.renderHistory('purchase', 'P4');
        expect(heads()).toEqual([[String(lastYear), '1 bill · ₹100']]);
    });

    test('Show more continues a group without a second header; totals cover the whole group', () => {
        const size = HistoryManager.PAGE_SIZE;
        HistoryManager.PAGE_SIZE = 1;
        try {
            HistoryManager.refreshHistory();
            expect(heads()).toEqual([['Today', '2 bills · ₹400 · Due ₹100']]);
            HistoryManager.showMoreHistory();
            expect(heads()).toHaveLength(1);
            expect(historyNos()).toEqual(['P1', 'P2']);
            HistoryManager.showMoreHistory();
            expect(heads().map(h => h[0])).toEqual(['Today', 'Yesterday']);
        } finally {
            HistoryManager.PAGE_SIZE = size;
        }
    });

    test('the table has the same groups as header rows over every column; the view is remembered on the device', () => {
        addViewButton();
        HistoryManager.refreshHistory();
        expect(document.getElementById('historyViewToggle').getAttribute('aria-pressed')).toBe('false');
        HistoryManager.toggleView();
        expect(localStorage.getItem('aadhat.historyView')).toBe('table');
        expect(document.getElementById('historyViewToggle').getAttribute('aria-pressed')).toBe('true');
        expect(tableHeads()).toEqual(['Today2 bills · ₹400 · Due ₹100', 'Yesterday1 bill · ₹100', `${lastYear}1 bill · ₹100`]);
        expect(document.querySelector('#historyList tr.bill-table__group--date th').getAttribute('colspan')).toBe('6');

        HistoryManager.viewMode = 'card'; // app reopened
        HistoryManager.viewModeRead = false;
        HistoryManager.refreshHistory();
        expect(document.querySelectorAll('#historyList tr.bill-table__row')).toHaveLength(4);
        HistoryManager.toggleView();
        expect(localStorage.getItem('aadhat.historyView')).toBe('card');
        expect(historyNos()).toEqual(['P1', 'P2', 'P3', 'P4']);
    });

    test('Sale table: a Type column only with Type All', () => {
        AppState.userRole = 'owner';
        localStorage.setItem('aadhat.historyView', 'table');
        HistoryManager.filterHistory('sale');
        const cols = () => [...document.querySelectorAll('#historyList thead th')].map(th => th.className);
        expect(cols()).toContain('bill-table__type');
        expect([...document.querySelectorAll('#historyList td.bill-table__type')].map(td => td.textContent)).toEqual(['Wholesale', 'Retail', 'Wholesale']);
        expect(document.querySelector('#historyList tr.bill-table__group--date th').getAttribute('colspan')).toBe('7');
        HistoryManager.setSaleKind('retail');
        expect(cols()).not.toContain('bill-table__type');
        expect(document.querySelectorAll('#historyList .bill-type-tag')).toHaveLength(0);
        HistoryManager.toggleView();
    });

    test('the view button is in the search row and no CSS hides it or the table columns on a phone', () => {
        const tpl = read('templates/history.html');
        const row = tpl.match(/<div class="history-search">([\s\S]*?)<\/div>\s*<\/div>/)[1];
        expect(row).toMatch(/id="historyViewToggle"[^>]*aria-pressed="false"[^>]*data-i18n-aria-label="ui.history.table_view"/);
        expect(row.indexOf('historyViewToggle')).toBeLessThan(row.indexOf('historyFilterBtn'));
        const css = read('css/history.css') + read('css/billing.css') + read('css/surfaces.css');
        expect(css).not.toMatch(/historyViewToggle|\.history-search\s*>\s*\.btn-sm/);
        expect(read('css/history.css')).not.toMatch(/bill-table__(date|items|chips)\)?\s*\{\s*display:\s*none/);
        expect(hi['ui.history.table_view']).toBeTruthy();
    });
});

describe('History item names in the app language (by itemId)', () => {
    afterEach(() => {
        setLang('en');
        AppState.items = [];
    });

    test('Hindi shows the catalogue Hindi name for an English-stored line, in the row and the table', () => {
        AppState.items = [{ id: 'mahua', name: 'Mahua', hindiName: 'महुआ' }];
        AppState.purchaseHistory = [bill('P1', day(0), { items: [{ itemId: 'mahua', name: 'Mahua', qty: 6, rate: 40 }], totalPackets: 6 })];
        setLang('hi');
        HistoryManager.refreshHistory();
        const meta = document.querySelector('#historyList [data-bill-row] .bill-row__items').textContent;
        expect(meta).toContain('महुआ');
        expect(meta).not.toContain('Mahua');
        HistoryManager.toggleView();
        const cell = document.querySelector('#historyList td.bill-table__items').textContent;
        expect(cell).toContain('महुआ');
        expect(cell).not.toContain('Mahua');
        HistoryManager.toggleView();

        setLang('en');
        HistoryManager.refreshHistory();
        expect(document.querySelector('#historyList [data-bill-row] .bill-row__items').textContent).toContain('Mahua');
    });
});
