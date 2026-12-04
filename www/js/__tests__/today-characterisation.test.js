/**
 * @fileoverview Characterisation of the Today page (docs/calculations.md T1–T16,
 * T-LAB-1..3 and the item cards): the exact screen text, item card HTML and
 * day-report figures for the days in tests/fixtures/calculations/today-days.json,
 * pinned before the figures moved out of modules/day.js. A change here is a
 * change on screen. `TODAY_RECORD=1 npx jest today-characterisation` rewrites
 * today-days.expected.json (only for an intended change; say why in the PR).
 */
import fs from 'fs';
import path from 'path';
import { DayManager } from '../modules/day.js';
import { AnomaliesManager } from '../modules/anomalies.js';
import { HealthManager } from '../modules/health.js';
import { CashManagementManager } from '../modules/cash-management.js';
import { UIManager } from '../ui/ui-manager.js';
import { AppState } from '../utils/state.js';
import { TODAY_SPEC, todaySummary, itemRows } from '../utils/calc/today.js';

const FIXTURES = path.resolve(__dirname, '../../../tests/fixtures/calculations');
const FIX = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'today-days.json'), 'utf8'));
const EXPECTED_FILE = path.join(FIXTURES, 'today-days.expected.json');
const TEMPLATE = fs.readFileSync(path.resolve(__dirname, '../../templates/day.html'), 'utf8');
const RECORD = !!process.env.TODAY_RECORD;
const EXPECTED = RECORD ? {} : JSON.parse(fs.readFileSync(EXPECTED_FILE, 'utf8'));

const TEXT_IDS = [
    'todayTotalPurchases', 'todayPurchaseCount', 'todayTotalSales', 'todaySaleCount',
    'todayLaborCost', 'todayLabourPaid', 'todayLabourToPay', 'todayBillsCount',
    'todayBusinessExpenses', 'todayBusinessExpenseCount', 'todayPersonalExpenses', 'todayPersonalExpenseCount',
    'todayCashReceived', 'todayOnlineReceived', 'todayCashPaid', 'todayOnlinePaid',
    'todayTotalIn', 'todayTotalOut', 'todayNetCashFlow', 'todayTotalCashFlow',
    'todayDueReceived', 'todayDuePaid', 'todayDueToReceive', 'todayDueToPay'
];
const copy = (v) => JSON.parse(JSON.stringify(v));

async function renderToday(c) {
    // todayTotalCashFlow is not in the template; the page still fills it when present.
    document.body.innerHTML = `${TEMPLATE}<div id="todayTotalCashFlow"></div>`;
    jest.setSystemTime(new Date(c.now));
    AppState.purchaseHistory = copy(c.purchases);
    AppState.salesHistory = copy(c.wholesaleSales);
    AppState.retailSalesHistory = copy(c.retailSales);
    AppState.expensesHistory = copy(c.expenses);
    AppState.settings = copy(c.settings);
    CashManagementManager.todaySession = copy(c.liveSession);
    DayManager.daySessions = { date: c.now.slice(0, 10), list: copy(c.daySessions) };
    const report = jest.spyOn(AnomaliesManager, 'renderDayReport').mockImplementation(() => {});
    DayManager.loadTodayData();
    // The Day report's code is imported when Today first draws (#59)
    for (let i = 0; i < 10; i++) await Promise.resolve();
    const [totals, session] = report.mock.calls[0];
    const modal = jest.spyOn(UIManager, 'showModalWithHtml').mockResolvedValue(true);
    DayManager.showLabourBreakdown();
    return {
        text: Object.fromEntries(TEXT_IDS.map(id => [id, document.getElementById(id).textContent])),
        netColor: document.getElementById('todayNetCashFlow').style.color,
        netLabel: document.getElementById('todayHero').getAttribute('aria-label'),
        purchaseItems: document.getElementById('todayPurchaseItems')?.innerHTML ?? '',
        retailItems: document.getElementById('todayRetailItems')?.innerHTML ?? '',
        wholesaleItems: document.getElementById('todayWholesaleItems')?.innerHTML ?? '',
        dayReport: copy(totals),
        dayReportSession: session ? session.id : null,
        labourBreakdown: modal.mock.calls[0][0]
    };
}

beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.spyOn(HealthManager, 'todayAlerts').mockResolvedValue([]);
});
afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    CashManagementManager.todaySession = null;
    DayManager.daySessions = { date: null, list: [] };
    ['purchaseHistory', 'salesHistory', 'retailSalesHistory', 'expensesHistory'].forEach(k => { AppState[k] = []; });
});
afterAll(() => {
    if (RECORD) fs.writeFileSync(EXPECTED_FILE, `${JSON.stringify(EXPECTED, null, 2)}\n`);
});

describe('Today screen, pinned (today-days.json)', () => {
    test.each(Object.keys(FIX.cases))('%s day', async (name) => {
        const got = await renderToday(FIX.cases[name]);
        if (RECORD) EXPECTED[name] = got;
        else expect(got).toEqual(EXPECTED[name]);
    });
});

describe('todaySummary() alone (utils/calc/today.js)', () => {
    const summaryOf = (c) => todaySummary({
        bills: { purchase: copy(c.purchases), wholesale: copy(c.wholesaleSales), retail: copy(c.retailSales) },
        expenses: copy(c.expenses),
        sessions: [c.liveSession, ...c.daySessions].filter(Boolean).map(copy),
        settings: copy(c.settings),
        today: new Date(c.now)
    });

    test.each(Object.keys(FIX.cases))('%s day: the pinned day-report figures', (name) => {
        if (RECORD) return;
        const s = summaryOf(FIX.cases[name]);
        expect({
            sales: s.sales, saleCount: s.saleCount, purchases: s.purchases, purchaseCount: s.purchaseCount,
            expenses: s.expenses, totalIn: s.totalIn, totalOut: s.totalOut, dueReceived: s.dueReceived, duePaid: s.duePaid,
            labourDeducted: s.labour.deducted.amount, labourDeductedBills: s.labour.deducted.bills, labourToPay: s.labour.toPay
        }).toEqual(EXPECTED[name].dayReport);
    });

    test('every figure has a spec ID that docs/calculations.md defines', () => {
        const s = summaryOf(FIX.cases.rich);
        expect(Object.keys(s).filter(k => k !== 'from' && k !== 'to').sort()).toEqual(Object.keys(TODAY_SPEC).sort());
        const doc = fs.readFileSync(path.resolve(__dirname, '../../../docs/calculations.md'), 'utf8');
        const ids = new Set(Object.values(TODAY_SPEC).flatMap(v => v.split(', ')));
        ids.forEach(id => expect(doc).toMatch(new RegExp(`^\\| ${id} \\|`, 'm')));
    });
});

describe('T17 item rows by itemId in the shown language (2026-12-04)', () => {
    const items = [{ id: 'ch', name: 'Chaval', hindiName: 'चावल' }];
    const bills = [
        { items: [{ itemId: 'ch', name: 'Chaval', qty: 10, total: 400 }] },
        { items: [{ name: 'चावल', qty: 5, total: 200 }, { name: 'Loose', qty: 1, total: 10 }] }
    ];

    test('Hindi and English lines of one item merge; named in Hindi when showHindi', () => {
        const rows = itemRows(bills, items, true);
        expect(rows.map(r => [r.name, r.bills, r.quantity, r.totalValue])).toEqual([['चावल', 2, 15, 600], ['Loose', 1, 1, 10]]);
        expect(itemRows(bills, items, false)[0].name).toBe('Chaval');
    });

    test('todaySummary passes the catalogue and settings.showHindi', () => {
        const now = new Date(2026, 10, 25, 12);
        const s = todaySummary({ bills: { purchase: bills.map(b => ({ ...b, timestamp: now.getTime() })) }, items, settings: { showHindi: true }, today: now });
        expect(s.purchaseItems[0]).toMatchObject({ name: 'चावल', bills: 2 });
    });
});
