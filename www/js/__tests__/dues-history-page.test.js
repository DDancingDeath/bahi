/**
 * @fileoverview Dues › a person's History and Dues › Activity (D-125) on the page, and Today's Dues today rows that
 * open Activity: the Bills | History tabs, the lines and their bill links, Load older and Show bill edits (reads only
 * on the tap), Activity's period / filter chips and total, the person button, and Today's four figures equal to what
 * Activity adds up for the same filter. Timezone is pinned to Asia/Kolkata in jest.config.js.
 */
import fs from 'fs';
import path from 'path';
import { jest } from '@jest/globals';
import { OutstandingManager } from '../modules/outstanding.js';
import { DayManager } from '../modules/day.js';
import { CashManagementManager } from '../modules/cash-management.js';
import { AnomaliesManager } from '../modules/anomalies.js';
import { FirebaseService } from '../firebase/firestore-service.js';
import { AppState } from '../utils/state.js';
import { setLang } from '../i18n/index.js';

const DUE_TEMPLATE = fs.readFileSync(path.join(__dirname, '../../templates/due.html'), 'utf8');
const DAY_TEMPLATE = fs.readFileSync(path.join(__dirname, '../../templates/day.html'), 'utf8');
const NOW = new Date(2026, 11, 22, 18, 0, 0);
const at = (h, m = 0, d = 0) => new Date(2026, 11, 22 + d, h, m).getTime();

function seed() {
    AppState.retailSalesHistory = [
        { id: 'r1', billNumber: 'R-12', customerName: 'Ramesh', timestamp: at(9, 0, -3), total: 5000, createdByName: 'Asha',
            payment: { cash: 2000, online: 1000, due: 2000 },
            payments: [{ id: 'p1', amount: 1000, cash: 0, online: 1000, at: at(10), recordedBy: 'Ravi' }] },
        { id: 'r2', billNumber: 'R-13', customerName: 'ramesh ', timestamp: at(9, 0, -2), total: 900, editCount: 1, payment: { cash: 900, online: 0, due: 0 },
            cleared: true, payments: [{ id: 'p2', amount: 900, at: at(11), recordedBy: 'Gita', settlesDue: true }] },
        { id: 'r3', billNumber: 'R-14', customerName: 'Sita', timestamp: at(12), total: 700, payment: { cash: 100, online: 0, due: 600 } }
    ];
    AppState.salesHistory = [];
    AppState.purchaseHistory = [
        { id: 'pu1', billNumber: 'P-7', customerName: 'Mohan', timestamp: at(8), total: 4000, payment: { cash: 1500, online: 0, due: 2500 },
            payments: [{ id: 'pp1', amount: 1500, cash: 1500, at: at(13), recordedBy: 'Ravi' }] }
    ];
    AppState.expensesHistory = [];
}

beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
    jest.setSystemTime(NOW);
    localStorage.clear();
    setLang('en');
    AppState.userRole = 'owner';
    AppState.settings = {};
    AppState.currentDueFilter = 'sale';
    AppState.historyLoadedFrom = 0;
    Object.assign(OutstandingManager, { partyFilter: null, partyView: 'bills', activity: null, agingBucket: null, billsOpen: false, dueGroup: 'all', historyBusy: '' });
    OutstandingManager.historyEdits = new Map();
    seed();
});
afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    ['purchaseHistory', 'salesHistory', 'retailSalesHistory', 'expensesHistory'].forEach(k => { AppState[k] = []; });
    AppState.historyLoadedFrom = 0;
    OutstandingManager.activity = null;
    OutstandingManager.partyFilter = null;
    setLang('en');
});

const lineTexts = () => [...document.querySelectorAll('#dueList .dues-hist-line .dues-hist-text')].map(el => el.textContent);
const lineMeta = () => [...document.querySelectorAll('#dueList .dues-hist-line .row-meta')].map(el => el.textContent);

describe('a person: Bills | History', () => {
    beforeEach(() => { document.body.innerHTML = DUE_TEMPLATE; });

    test('the tabs show with a person; History lists their changes newest first with the bill, time and who', () => {
        OutstandingManager.showParty('sale', 'Ramesh');
        const tabs = document.querySelectorAll('.due-party-view [role="tab"]');
        expect([...tabs].map(b => b.textContent)).toEqual(['Bills (1)', 'History']);
        expect(tabs[0].getAttribute('aria-selected')).toBe('true');
        OutstandingManager.setPartyView('history');
        expect(document.querySelector('[data-due-party-view="history"]').getAttribute('aria-selected')).toBe('true');
        expect(lineTexts()).toEqual([
            "Cleared Ramesh's due ₹900 (cash)",
            'Received ₹1,000 from Ramesh (online) · ₹2,000 still due'
        ]);
        expect(lineMeta()).toEqual(['Today, 11:00 am · #R-13 · By Gita', 'Today, 10:00 am · #R-12 · By Ravi']);
        // A tap opens the bill
        expect(document.querySelector('#dueList .dues-hist-open').dataset.onclick).toBe("outstanding.showDetails('r2', 'retail')");
        // Nothing older to load with all history on the phone; one edited bill to read on a tap
        expect(document.getElementById('duesHistOlder')).toBeNull();
        expect(document.getElementById('duesHistEdits').textContent).toBe('Show bill edits (1 bill)');
    });

    test('Load older shows while the loaded bills start after their oldest open due, and loads from it', async () => {
        AppState.historyLoadedFrom = at(0, 0, -1);
        window.FirebaseService = { ensureHistoryFrom: jest.fn(async (from) => { AppState.historyLoadedFrom = from; }) };
        OutstandingManager.showParty('sale', 'Ramesh', { view: 'history' });
        expect(document.querySelector('.dues-hist-since').textContent).toMatch(/^Showing from /);
        const btn = document.getElementById('duesHistOlder');
        expect(btn.textContent).toBe('Load older');
        await OutstandingManager.loadHistoryOlder();
        expect(window.FirebaseService.ensureHistoryFrom).toHaveBeenCalledWith(at(9, 0, -3));
        expect(document.getElementById('duesHistOlder')).toBeNull();
        delete window.FirebaseService;
    });

    test('Show bill edits reads the edit records once (the bill details\' loader); a due edit becomes a line', async () => {
        const load = jest.spyOn(FirebaseService, 'loadBillEdits').mockResolvedValue([
            { n: 1, at: at(14), byName: 'Owner', reason: 'Wrong rate', fields: { payment: { before: { due: 1200 }, after: { due: 900 } } } }
        ]);
        OutstandingManager.showParty('sale', 'Ramesh', { view: 'history' });
        await OutstandingManager.loadHistoryEdits();
        expect(load).toHaveBeenCalledTimes(1);
        expect(load.mock.calls[0][0]).toBe('retailSales');
        expect(lineTexts()[0]).toBe("Edited Ramesh's bill R-13: due ₹1,200 → ₹900");
        expect(lineMeta()[0]).toContain('Reason: Wrong rate');
        expect(document.getElementById('duesHistEdits')).toBeNull();
        await OutstandingManager.loadHistoryEdits();
        expect(load).toHaveBeenCalledTimes(1);
    });

    test('a person shows just the Bills | History tabs (no second "Bills (N)" header); without a person the header stays', () => {
        OutstandingManager.renderDue();
        expect(document.getElementById('dueBillsToggle')).not.toBeNull();
        OutstandingManager.showParty('sale', 'Ramesh');
        expect(document.getElementById('dueBillsToggle')).toBeNull();
        expect(document.querySelectorAll('.due-party-view [role="tab"]')).toHaveLength(2);
        expect(document.getElementById('dueList').hidden).toBe(false);
        OutstandingManager.clearPartyFilter();
        expect(document.getElementById('dueBillsToggle')).not.toBeNull();
    });

    test('lines name the person as their row does, whatever spelling a bill has', () => {
        // Two spellings on the bills: the row (pickPartyName) and every line read "whaid Miya jamel"
        AppState.retailSalesHistory = [
            { id: 'w1', billNumber: 'S-5', customerName: 'whaid miya jamel', timestamp: at(9, 0, -9), total: 500, payment: { cash: 0, online: 0, due: 499 },
                payments: [{ id: 'q1', amount: 1, cash: 1, at: at(10), recordedBy: 'Ravi' }] },
            { id: 'w2', billNumber: 'S-6', customerName: 'whaid Miya jamel', timestamp: at(9, 0, -5), total: 900, payment: { cash: 0, online: 0, due: 900 } },
            { id: 'w3', billNumber: 'S-7', customerName: 'whaid Miya jamel', timestamp: at(9, 0, -4), total: 100, payment: { cash: 0, online: 0, due: 100 } }
        ];
        OutstandingManager.renderDue();
        const row = [...document.querySelectorAll('#dueAgingParties .aging-party-name')].map(el => el.textContent.trim());
        expect(row).toContain('whaid Miya jamel');
        OutstandingManager.showParty('sale', 'whaid miya jamel', { view: 'history' });
        expect(lineTexts()).toEqual(['Received ₹1 from whaid Miya jamel (cash) · ₹499 still due']);
        OutstandingManager.openActivity({ list: 'sale', range: 'today', filter: 'all' });
        expect(lineTexts()).toEqual(['Received ₹1 from whaid Miya jamel (cash) · ₹499 still due']);
        expect(document.querySelector('.dues-hist-person').getAttribute('aria-label')).toBe("Show whaid Miya jamel's dues");
    });

    test('Hindi: the tab and the sentence in Hindi', () => {
        setLang('hi');
        OutstandingManager.showParty('sale', 'Ramesh', { view: 'history' });
        expect(document.querySelector('[data-due-party-view="history"]').textContent).toBe('इतिहास');
        expect(lineTexts()[1]).toBe('Ramesh से ₹1,000 लिए (ऑनलाइन) · ₹2,000 बाकी');
    });
});

describe('Dues › Activity', () => {
    beforeEach(() => { document.body.innerHTML = DUE_TEMPLATE; });

    test('the Activity button opens Today on the list shown; the chips change the period and the filter', () => {
        OutstandingManager.filterDue('sale');
        OutstandingManager.toggleActivity();
        expect(document.getElementById('dueActivityBtn').getAttribute('aria-pressed')).toBe('true');
        expect(document.getElementById('duesActivityTitle').textContent).toBe('Dues activity · Sales');
        expect([...document.querySelectorAll('[data-dues-filter]')].map(b => b.textContent))
            .toEqual(['All', 'Received', 'Cleared', 'Written off', 'Added', 'Edited', 'New due']);
        expect(document.querySelector('[data-dues-range="today"]').getAttribute('aria-pressed')).toBe('true');
        expect(lineTexts()).toEqual(["Cleared Ramesh's due ₹900 (cash)", 'Received ₹1,000 from Ramesh (online) · ₹2,000 still due']);
        // Each line has a second button: that person on Dues (their History)
        const person = document.querySelector('.dues-hist-person');
        expect(person.getAttribute('aria-label')).toBe("Show Ramesh's dues");
        OutstandingManager.setActivityFilter('received');
        expect(document.getElementById('duesActivityTotal').textContent).toBe('2 entries · ₹1,900');
        OutstandingManager.setActivityFilter('new');
        expect(lineTexts()).toEqual(['New bill R-14 for Sita: ₹600 due']);
        // Purchases: Paid in place of Received
        OutstandingManager.filterDue('purchase');
        expect(OutstandingManager.activity.filter).toBe('new');
        OutstandingManager.setActivityFilter('paid');
        expect(lineTexts()).toEqual(['Paid Mohan ₹1,500 (cash) · ₹2,500 still due']);
        expect(document.getElementById('duesActivityTitle').textContent).toBe('Dues activity · Purchases');
        OutstandingManager.closeActivity();
        expect(document.getElementById('dueActivityBtn').getAttribute('aria-pressed')).toBe('false');
        expect(document.querySelector('.dues-activity-head')).toBeNull();
    });

    test('the person button opens their History on Dues; an empty period says so', () => {
        OutstandingManager.openActivity({ list: 'sale', range: 'week', filter: 'written_off' });
        expect(document.querySelector('#dueList .empty').textContent).toContain('Nothing in this period');
        OutstandingManager.openActivity({ list: 'sale', range: 'today', filter: 'all' });
        OutstandingManager.openPersonFromActivity('sale', 'Ramesh');
        expect(OutstandingManager.activity).toBeNull();
        expect(OutstandingManager.partyFilter.key).toBe('ramesh');
        expect(document.querySelector('[data-due-party-view="history"]').getAttribute('aria-selected')).toBe('true');
    });

    test('the search filters Activity\'s lines and hides its total; clearing it shows every line again', () => {
        OutstandingManager.openActivity({ list: 'sale', range: 'today', filter: 'received' });
        const input = document.getElementById('outstandingSearchInput');
        input.value = 'sita';
        OutstandingManager.searchOutstanding();
        expect(document.getElementById('duesActivityTotal').hidden).toBe(true);
        input.value = '';
        OutstandingManager.searchOutstanding();
        expect(document.getElementById('dueList').hidden).toBe(false);
        expect(document.getElementById('duesActivityTotal').hidden).toBe(false);
        expect([...document.querySelectorAll('#dueList .dues-hist-line')].filter(el => el.style.display !== 'none')).toHaveLength(2);
    });

    test('Today\'s link opens Activity on its list, period and filter; a plain visit to Dues leaves it', () => {
        OutstandingManager.homeFilter = 'sale';
        OutstandingManager.openActivity({ list: 'purchase', range: 'today', filter: 'paid' });
        expect(OutstandingManager.dueFilter()).toBe('purchase');
        expect(OutstandingManager.activity).toEqual({ range: 'today', filter: 'paid' });
        expect(document.querySelector('[data-dues-filter="paid"]').getAttribute('aria-pressed')).toBe('true');
        OutstandingManager.open();
        expect(OutstandingManager.activity).toBeNull();
        expect(OutstandingManager.dueFilter()).toBe('sale');
    });
});

describe('Today › Dues today rows', () => {
    beforeEach(() => {
        document.body.innerHTML = DAY_TEMPLATE;
        jest.spyOn(AnomaliesManager, 'renderDayReport').mockImplementation(() => {});
        jest.spyOn(console, 'warn').mockImplementation(() => {});
        CashManagementManager.todaySession = null;
        DayManager.daySessions = { date: null, list: [] };
        DayManager.wideToday = null;
    });

    test('each row is a button with a › that opens Activity on Today with its filter (also at ₹0)', () => {
        AppState.purchaseHistory = [];
        DayManager.loadTodayData();
        const rows = [...document.querySelectorAll('.today-due-link')];
        expect(rows.map(r => [r.tagName, r.dataset.todayDue, r.dataset.onclick, !!r.querySelector('use[href="#i-chevR"]')])).toEqual([
            ['BUTTON', 'received-sale', "outstanding.openActivity('sale', 'today', 'received')", true],
            ['BUTTON', 'paid-purchase', "outstanding.openActivity('purchase', 'today', 'paid')", true],
            ['BUTTON', 'new-sale', "outstanding.openActivity('sale', 'today', 'new')", true],
            ['BUTTON', 'new-purchase', "outstanding.openActivity('purchase', 'today', 'new')", true]
        ]);
        expect(document.getElementById('todayDuePaid').textContent).toBe('₹0');
    });

    test('a role that may not open Dues keeps plain rows', () => {
        AppState.userRole = 'staff';
        AppState.settings = { roleAccess: { staff: { dues: false } } };
        DayManager.loadTodayData();
        expect(document.querySelector('.today-due-link')).toBeNull();
        expect(document.getElementById('todayDueReceived')).not.toBeNull();
    });

    test('parity: each figure equals what Activity adds up for the same filter (with a session leg of a bill not loaded)', () => {
        DayManager.daySessions = { date: '2026-12-22', list: [{ id: 's1', date: '2026-12-22', duePayments: [
            { id: 'leg9', billType: 'retail', billId: 'gone', customer: 'Bhola', cash: 250, online: 0, timestamp: new Date(at(16)).toISOString() }
        ] }] };
        window.app = { ...(window.app || {}), day: { sessionsOn: (d) => DayManager.sessionsOn(d) } };
        DayManager.loadTodayData();
        const shown = (id) => document.getElementById(id).textContent;
        const activity = (list, filter) => {
            OutstandingManager.activity = { range: 'today', filter };
            return OutstandingManager.activityLines(list, NOW).total;
        };
        const rupees = (v) => `₹${v.toLocaleString('en-IN')}`;
        expect(shown('todayDueReceived')).toBe(rupees(activity('sale', 'received')));
        expect(shown('todayDuePaid')).toBe(rupees(activity('purchase', 'paid')));
        expect(shown('todayDueToReceive')).toBe(rupees(activity('sale', 'new')));
        expect(shown('todayDueToPay')).toBe(rupees(activity('purchase', 'new')));
        expect(activity('sale', 'received')).toBe(2150);
        delete window.app.day;
    });
});
