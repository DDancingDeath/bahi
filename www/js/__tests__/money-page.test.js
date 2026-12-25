/**
 * @fileoverview Money page (redesign phase 2): every figure on screen equals the
 * independent oracle, comparisons use month snapshots, takeaways explain the
 * number, taps open the breakdown, and snapshots round-trip.
 */
import fs from 'fs';
import path from 'path';
import * as O from '../../../tests/oracle/oracle.js';
import { MoneyManager, compareHtml, vsItem, barsSvg, takeawayHtml } from '../modules/money.js';
import { FirebaseService } from '../firebase/firestore-service.js';
import { FinanceBreakdownSheet } from '../ui/finance-breakdown-sheet.js';
import { AppState } from '../utils/state.js';
import { moneySummary, change, compareDelta, comparisonRanges, periodRange, netMoneyByDay, accountsTotal, accountEntry, accountsList, accountsFromPhone, accountId, netWorth, bankBook } from '../utils/business-metrics.js';
import {
    buildSnapshot, figuresFromSnapshot, partialFigures, sumFigures, rangeFigures, monthsToRoll, monthKeysBetween, lastMonthKeys, monthBounds, SNAPSHOT_VERSION, outdatedOlderMonths, ADDED_DUES_SINCE, isOutdated,
    snapshotCustomers
} from '../utils/month-snapshots.js';
import { profitTakeaways, noSalesTakeaway, cashTakeaways, spendingTakeaways, worthTakeaways, caveatKey } from '../utils/takeaways.js';
import { setInsightsContext, resetInsightsContextForTests, getInsightsContext, contextMonth } from '../utils/insights-context.js';
import { t, tn, setLang } from '../i18n/index.js';
import { billsOfLines, buildBreakdown, categoryBreakdown } from '../utils/finance-breakdown.js';
import { formatAmount, formatRupees, moneyText } from '../utils/money.js';
import { runNumberChecks } from '../utils/number-checks.js';
import { numberCheckFlags } from '../utils/number-check-flags.js';
import { createFakeFirestore } from './__mocks__/fake-firestore.js';
import { resetSeriesForTests, visibleSeries, toggleSeries } from '../ui/chart-series.js';
import { toLocalISODate, formatDay } from '../utils/dates.js';
import { CashManagementManager } from '../modules/cash-management.js';

const ROOT = path.resolve(__dirname, '../../..');
const FIX = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/fixtures/calculations/shop-month.json'), 'utf8'));
const NOW = O.timeOf(FIX.now);
const TODAY = toLocalISODate(new Date(NOW));
const copy = (v) => JSON.parse(JSON.stringify(v));
const data = {
    items: FIX.items, purchases: FIX.purchases, wholesaleSales: FIX.wholesaleSales, retailSales: FIX.retailSales,
    stockAdjustments: FIX.stockAdjustments, expenses: FIX.expenses, withdrawals: FIX.withdrawals
};
const TEMPLATE = fs.readFileSync(path.join(ROOT, 'www/templates/money.html'), 'utf8');
const FIRST_SECTION = MoneyManager.section;

/** Number in an element's text: "₹1,274" / "-₹90.96" / "₹6,712 · 2 bills" → number. */
function shown(id) {
    const text = document.getElementById(id).textContent.replace(/[,\s₹]/g, '');
    const m = text.match(/^([+\-−]?)(\d+(?:\.\d+)?)/);
    if (!m) return NaN;
    return (m[1] === '-' || m[1] === '−' ? -1 : 1) * Number(m[2]);
}
const rupee = (v) => Math.round(v);

function load() {
    AppState.items = copy(FIX.items);
    AppState.purchaseHistory = copy(FIX.purchases);
    AppState.salesHistory = copy(FIX.wholesaleSales);
    AppState.retailSalesHistory = copy(FIX.retailSales);
    AppState.stockAdjustments = copy(FIX.stockAdjustments);
    AppState.expensesHistory = copy(FIX.expenses);
    AppState.withdrawalsHistory = copy(FIX.withdrawals);
    AppState.historyLoadedFrom = 0;
    AppState.userRole = 'owner';
    AppState.settings = {};
}

beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
    jest.setSystemTime(new Date(NOW));
    jest.spyOn(console, 'error').mockImplementation(() => {});
    // an owner phone whose personal expense listener delivered its rows (#98)
    jest.spyOn(FirebaseService, 'personalRowsLoaded').mockReturnValue(true);
    load();
    resetInsightsContextForTests();
    document.body.innerHTML = TEMPLATE;
    document.getElementById('money').classList.add('active');
    MoneyManager.snapshots = {};
    MoneyManager.snapshotsLoaded = true;
    MoneyManager.sessionCache = new Map();
    MoneyManager.section = 'profit';
    MoneyManager.summaryCache = { sig: null, map: new Map(), computed: 0 };
    MoneyManager.sharedAccounts = { state: 'idle', list: null, map: null };
    MoneyManager.accountEdits = 0;
    MoneyManager.editingAccount = null;
    CashManagementManager.todaySession = null;
    jest.spyOn(FirebaseService, 'loadWorthAccounts').mockResolvedValue({});
});
afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
});

const OCT = [new Date(2026, 9, 1).getTime(), new Date(2026, 9, 22).getTime()];

describe('figures on screen == oracle (this month)', () => {
    test('Profit section: M1, M2, M3, M5, M6, M16', () => {
        MoneyManager.init('profit');
        const w = O.metrics(data, OCT);
        expect(shown('moneyProfitValue')).toBe(rupee(w.M6_profit));
        expect(shown('moneySales')).toBe(rupee(w.M1_sales));
        expect(shown('moneyCogs')).toBe(rupee(w.M2_cogs));
        expect(shown('moneyGross')).toBe(rupee(w.M3_gross));
        expect(shown('moneyBadDebts')).toBe(rupee(w.M5_badDebts));
        expect(shown('moneyPurchases')).toBe(rupee(w.M16_purchases));
        expect(document.getElementById('moneyPeriodLabel').textContent).toBe('1–21 Oct 2026');
    });

    test('Money in and out (money-cash): M12, M13, M14', () => {
        MoneyManager.init('cash');
        const w = O.metrics(data, OCT);
        expect(shown('moneyIn')).toBe(rupee(w.M12_inCash + w.M12_inOnline));
        expect(shown('moneyOut')).toBe(rupee(w.M13_outCash + w.M13_outOnline));
        expect(shown('moneyNetCash')).toBe(rupee(w.M14_net));
        // Money in and out by day (D-050): a bar a day, cash and online stacked; their totals are M12 / M13 split, in − out is M14
        const m = MoneyManager.summary(MoneyManager.range(), { detail: true });
        const sum = (chart, id) => Math.round(MoneyManager.chart(chart).data.points.reduce((a, p) => a + p.values[id], 0) * 100) / 100;
        expect(MoneyManager.chart('in').data.points).toHaveLength(21);
        expect(MoneyManager.chart('in').data.points.every(p => p.gran === 'day')).toBe(true);
        expect(sum('in', 'cash')).toBe(m.M12.cash);
        expect(sum('in', 'online')).toBe(m.M12.online);
        expect(sum('out', 'cash')).toBe(m.M13.cash);
        expect(sum('out', 'online')).toBe(m.M13.online);
        expect(Math.round(sum('in', 'cash') + sum('in', 'online') - sum('out', 'cash') - sum('out', 'online'))).toBe(rupee(w.M14_net));
        // A stacked bar's tooltip: each series shown and the total
        const day = MoneyManager.chart('in').data.points.find(p => p.values.cash && p.values.online);
        const tip = MoneyManager.chart('in').tipModel(day);
        expect(tip.lines).toEqual([`Cash ${moneyText(day.values.cash, 'signed')}`, `Online / UPI ${moneyText(day.values.online, 'signed')}`,
            `Total ${moneyText(Math.round((day.values.cash + day.values.online) * 100) / 100, 'signed')}`]);
        // money-cash opens In & out with Money in and out open under its headline
        expect(MoneyManager.section).toBe('inout');
        expect(document.getElementById('moneyCash').hidden).toBe(false);
        expect(document.querySelector('[data-toggle="moneyCash"]').getAttribute('aria-expanded')).toBe('true');
    });

    test('one Cash home (F62): no Cash tab; In & out shows money in and out with a link to Today › Cash; money-cash opens it there', () => {
        expect(document.querySelector('#money [data-money-section="cash"]')).toBeNull();
        expect(document.querySelector('#money [data-money-pane="cash"]')).toBeNull();
        MoneyManager.init('inout');
        const w = O.metrics(data, OCT);
        const block = document.getElementById('moneyCash');
        expect(block.closest('[data-money-pane]').dataset.moneyPane).toBe('inout');
        expect(shown('moneyNetCash')).toBe(rupee(w.M14_net));
        expect(shown('moneyIn')).toBe(rupee(w.M12_inCash + w.M12_inOnline));
        expect(block.querySelector('[data-go="day-cash"]')).not.toBeNull();
        // The drawer form is only in Today › Cash
        expect(document.querySelector('#money #cashSignInAmount, #money #cashSignOutAmount')).toBeNull();
        const scroll = jest.fn();
        block.scrollIntoView = scroll;
        MoneyManager.setSection('spending');
        MoneyManager.setSection('cash');
        expect(MoneyManager.section).toBe('inout');
        expect(document.getElementById('moneyInOut').hidden).toBe(false);
        expect(block.hidden).toBe(false);
        expect(scroll).toHaveBeenCalled();
    });

    test('In & out (D-096): Money in − out is the headline; a tap on it, or its ⓘ link, opens Money in and out; Profit keeps only profit', () => {
        MoneyManager.init('inout');
        const w = O.metrics(data, OCT);
        const pane = document.getElementById('moneyInOut');
        expect(pane.querySelector('.hero #moneyNetCash')).not.toBeNull();
        expect(shown('moneyNetCash')).toBe(rupee(w.M14_net));
        expect(shown('moneyNetCashTerm')).toBe(rupee(w.M14_net));
        expect(pane.querySelector('.hero').textContent).toContain('cash + bank');
        // Order: headline, Money in and out (closed), the day chart, then Sales & purchases with Build month history
        const order = ['moneyNetCash', 'moneyCash', 'moneyOutChart', 'moneySalesChart', 'moneyBuildHistory'].map(id => document.getElementById(id));
        order.slice(1).forEach((el, i) => expect(order[i].compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy());
        const block = document.getElementById('moneyCash');
        expect(block.hidden).toBe(true);
        const head = pane.querySelector('[data-toggle="moneyCash"]');
        head.click();
        expect(block.hidden).toBe(false);
        expect(head.getAttribute('aria-expanded')).toBe('true');
        head.click();
        expect(block.hidden).toBe(true);
        const tip = document.getElementById('moneyNetCashTip');
        expect(tip.textContent).toContain(t('ui.money.cash_change_tip'));
        tip.querySelector('details').open = true;
        tip.querySelector('[data-reveal="moneyCash"]').click();
        expect(block.hidden).toBe(false);
        expect(tip.querySelector('details').open).toBe(false);
        // Profit: no Money in − out row, no Money in and out, no in/out or sales charts
        const profit = document.getElementById('moneyProfit');
        MoneyManager.setSection('profit');
        expect(profit.querySelector('[data-cmp-row="M14"], #moneyNetCash, #moneyCash, #moneyOutChart, #moneySalesChart')).toBeNull();
        expect([...profit.querySelectorAll('[data-cmp-row]')].map(r => r.dataset.cmpRow)).toEqual(['M1', 'M16', 'M4']);
        expect(profit.querySelector('#moneyProfitChart')).not.toBeNull();
    });

    test('Profit (D-096): a tap on the headline, or "How profit is worked out ›" in its ⓘ, opens the working; no How we got here, Stock check or check line', () => {
        MoneyManager.init('profit');
        const profit = document.getElementById('moneyProfit');
        expect(profit.querySelector('details#moneyLadder, #moneyStockCheck, #moneyStockMovement')).toBeNull();
        expect(document.getElementById('moneyChecks')).toBeNull();
        expect(profit.textContent).not.toContain('How we got here');
        const ladder = document.getElementById('moneyLadder');
        expect(ladder.hidden).toBe(true);
        // The working comes right under the headline, before the rows
        expect(profit.querySelector('.hero').nextElementSibling).toBe(ladder);
        profit.querySelector('[data-toggle="moneyLadder"]').click();
        expect(ladder.hidden).toBe(false);
        expect(shown('moneyProfitTerm')).toBe(shown('moneyProfitValue'));
        profit.querySelector('[data-toggle="moneyLadder"]').click();
        expect(ladder.hidden).toBe(true);
        const link = document.querySelector('#moneyProfitTakeaway [data-reveal="moneyLadder"]');
        expect(link.textContent).toContain('How profit is worked out');
        link.click();
        expect(ladder.hidden).toBe(false);
    });

    test('tabs are Worth · Profit · Spending · In & out; Worth opens first, a route opens its tab, the last tab is kept', () => {
        const tabs = () => [...document.querySelectorAll('#money [data-money-section]')];
        expect(tabs().map(b => b.dataset.moneySection)).toEqual(['worth', 'profit', 'spending', 'inout']);
        setLang('hi');
        try {
            expect(tabs().map(b => t(b.dataset.i18n))).toEqual(['कुल पूंजी', 'मुनाफ़ा', 'खर्च', 'आया-गया']);
        } finally { setLang('en'); }
        expect(FIRST_SECTION).toBe('worth');
        MoneyManager.section = FIRST_SECTION;
        // A data refresh before the first open draws nothing (the route's tab is not known yet; Worth would read accounts)
        MoneyManager.opened = false;
        MoneyManager.render();
        expect(FirebaseService.loadWorthAccounts).not.toHaveBeenCalled();
        MoneyManager.init();
        expect(FirebaseService.loadWorthAccounts).toHaveBeenCalled();
        expect(document.getElementById('moneyWorth').hidden).toBe(false);
        expect(document.getElementById('moneyProfit').hidden).toBe(true);
        expect(tabs().filter(b => b.getAttribute('aria-selected') === 'true').map(b => b.dataset.moneySection)).toEqual(['worth']);
        MoneyManager.init('profit');
        expect(document.getElementById('moneyProfit').hidden).toBe(false);
        MoneyManager.init();
        expect(MoneyManager.section).toBe('profit');
        MoneyManager.init('spending');
        expect(document.getElementById('moneySpending').hidden).toBe(false);
        MoneyManager.init('inout');
        expect(document.getElementById('moneyInOut').hidden).toBe(false);
        expect(document.getElementById('moneyProfit').hidden).toBe(true);
        expect(document.getElementById('moneyPeriodBar').hidden).toBe(false);
        MoneyManager.init();
        expect(MoneyManager.section).toBe('inout');
    });

    test('Spending section: M4, M8, M9, M10 and categories adding up to M4', () => {
        MoneyManager.init('spending');
        const w = O.metrics(data, OCT);
        expect(shown('moneyBusiness')).toBe(rupee(w.M4_businessExpenses));
        expect(shown('moneyPersonal')).toBe(rupee(w.M8_personalExpenses));
        expect(shown('moneyWithdrawn')).toBe(rupee(w.M9_withdrawals));
        expect(shown('moneyKept')).toBe(rupee(w.M10_kept));
        const cats = [...document.querySelectorAll('#moneyCategories .ins-cat-amt')].map(el => Number(el.textContent.replace(/[^\d.-]/g, '')));
        expect(cats.reduce((a, b) => a + b, 0)).toBe(rupee(w.M4_businessExpenses));
    });

    test('Worth section: M15 = stock + to receive + accounts + drawer − to pay; dues equal Outstanding\'s rule (AC12)', async () => {
        FirebaseService.loadWorthAccounts.mockResolvedValue({ a1: { name: 'Bank', balance: 1000, type: 'asset' }, a2: { name: 'Loan', balance: 300, type: 'liability' } });
        // Full history is loaded (historyLoadedFrom 0): the drawer still comes from its own session load.
        const load = jest.spyOn(FirebaseService, 'loadCashSessionsBetween').mockResolvedValue([
            { date: '2026-10-20', signedOut: true, closingBalance: 250 },
            { date: '2026-10-19', signedOut: true, closingBalance: 999 }
        ]);
        MoneyManager.drawerCache = null;
        MoneyManager.init('worth');
        await Promise.resolve();
        await Promise.resolve();
        expect(load).toHaveBeenCalled();
        const dues = O.dueTotals(data);
        const stock = O.stockReplay(data).closing;
        expect(shown('moneyWorthValue')).toBe(rupee(stock + dues.receivable + 700 + 250 - dues.payable));
        const refs = [...document.querySelectorAll('#moneyWorthTerms [data-metric-ref]')].map(el => el.dataset.metricRef);
        // The rows under the headline (D-050): stock, to receive, the drawer, bank / UPI, to pay; no second net worth
        expect(refs).toEqual(['S4', 'O4', 'C9', 'O3']);
        expect(document.querySelector('#moneyWorthTerms [data-input]').closest('.row').querySelector('[data-open-accounts]')).not.toBeNull();
        expect(FirebaseService.loadWorthAccounts).toHaveBeenCalledTimes(1);
    });

    test('a past month and the period stepper', () => {
        MoneyManager.init('profit');
        MoneyManager.step(-1);
        expect(getInsightsContext().preset).toBe('month:2026-09');
        const w = O.metrics(data, [new Date(2026, 8, 1).getTime(), new Date(2026, 9, 1).getTime()]);
        expect(shown('moneySales')).toBe(rupee(w.M1_sales));
        expect(document.getElementById('moneyPeriodLabel').textContent).toBe('Sep 2026');
        MoneyManager.step(1);
        expect(getInsightsContext().preset).toBe('this-month');
        MoneyManager.step(1);
        expect(getInsightsContext().preset).toBe('this-month');
    });
});

describe('comparisons and takeaways', () => {
    test('vs last year from the month snapshot (same days) when last year is not loaded', () => {
        const sepStart = new Date(2026, 8, 1).getTime();
        AppState.historyLoadedFrom = sepStart;
        jest.spyOn(FirebaseService, 'getStockCheckpointState').mockReturnValue({ state: {}, asOf: sepStart });
        const lastYear = buildSnapshot('2025-10', moneySummary({ ...data, base: { state: {}, from: -Infinity } },
            { from: sepStart, to: new Date(2026, 9, 1).getTime() }, { detail: true }), data, NOW);
        lastYear.days = { 3: { s: 500, p: 200 }, 25: { s: 9999, p: 9999 } };
        MoneyManager.snapshots = { '2025-10': { ...lastYear, month: '2025-10' } };
        MoneyManager.init('profit');
        const text = document.getElementById('moneyProfitCompare').textContent;
        // 1–21 Oct last year: only day 3 counts → profit 200; a year of figures, so Profit compares with last year (D-050)
        const m = moneySummary({ ...data, base: { state: {}, from: -Infinity } }, { from: OCT[0], to: OCT[1] });
        const d = compareDelta(m.M6.total, 200);
        expect(text).toBe(`${d.dir === 'up' ? '▲' : '▼'} ${moneyText(Math.abs(d.diff))}${d.pct === null ? '' : ` (${d.pct > 0 ? '+' : '−'}${Math.abs(d.pct)}%)`} vs 1–21 Oct 2025`);
    });

    test('a loss is said in words; an unknown cost is left to the caveat, said once (V2 O-18)', () => {
        const list = profitTakeaways({ profit: -110.96, vsLastYear: null, vsPrevious: null });
        expect(list.map(x => x.key)).toEqual(['ui.tk.loss']);
        expect(t(list[0].key, list[0].params)).toBe('Loss of ₹111 in this period.');
        expect(profitTakeaways({ profit: null })).toEqual([]);
    });

    test('no sales (#92): the empty state is said first; the other sentences stay', () => {
        const none = noSalesTakeaway({ count: 0, month: 'Oct 2026', ongoing: true });
        const say = (list) => list.map(x => t(x.key, x.params));
        expect(say(profitTakeaways({ profit: -90, noSales: none }))).toEqual(['No sales in Oct 2026 yet.', 'Loss of ₹90 in this period.']);
        expect(say(profitTakeaways({ profit: null, noSales: none }))).toEqual(['No sales in Oct 2026 yet.']);
        expect(noSalesTakeaway({ count: 3, month: 'Oct 2026', ongoing: true })).toBeNull();
        expect(say([noSalesTakeaway({ count: 0 }), noSalesTakeaway({ count: 0, ongoing: true }), noSalesTakeaway({ count: 0, week: true })]))
            .toEqual(['No sales in this period.', 'No sales in this period yet.', 'No sales yet this week.']);
    });

    test('this month so far compares with the same days: "vs 1–21 Sep" (O-19)', () => {
        const sepStart = new Date(2026, 8, 1).getTime();
        AppState.historyLoadedFrom = sepStart;
        jest.spyOn(FirebaseService, 'getStockCheckpointState').mockReturnValue({ state: {}, asOf: sepStart });
        AppState.expensesHistory.push({ id: 'eSep', date: '2026-09-10', amount: 100, category: 'business', type: 'rent' });
        MoneyManager.init('profit');
        // Last year not loaded, no snapshot: Profit compares with the previous period, the same days of last month (D-050)
        const line = () => document.getElementById('moneyProfitCompare').textContent;
        expect(line()).toMatch(/^[▲▼＝] ₹[\d,]+( \([+−]\d+%\))? vs 1–21 Sep$/);
        expect(document.querySelectorAll('#moneyProfitRows [data-cmp-delta]').length).toBe(3);
        setLang('hi');
        try {
            MoneyManager.render();
            expect(line()).toContain('1–21 सितंबर से');
        } finally {
            setLang('en');
        }
        MoneyManager.step(-1);
        // Aug is not loaded and has no snapshot (no baseline): no ▲▼ anywhere
        expect(line()).toBe('');
        expect(document.querySelectorAll('#money [data-cmp-delta]')).toHaveLength(0);
    });

    test('profit takeaways prefer last year, name the biggest item change and flag sales up / profit down', () => {
        const list = profitTakeaways({
            profit: 48200, vsLastYear: { pct: -3, dir: 'down' }, vsPrevious: { pct: 12, dir: 'up' }, lastYearLabel: 'Oct 2025', previousLabel: 'Sep',
            driver: { name: 'Rice', diff: -6100 }, salesVsLastYear: { pct: 8, dir: 'up' }
        });
        expect(list.map(x => t(x.key, x.params))).toEqual([
            'Profit ₹48200, 3% less than Oct 2025.',
            'Biggest drop: Rice (−₹6100).',
            'Sales went up but profit went down: goods cost more. Check item margins.'
        ]);
    });

    test('cash, spending and worth takeaways', () => {
        // O-3: no "money in is below profit because … is still owed" sentence, whatever the dues
        expect(cashTakeaways({ net: -1574, out: { atPurchase: 1274, duePaid: 400, expenses: 250 }, profit: 100, salesDue: 250 }).map(x => x.key))
            .toEqual(['ui.tk.cash_out', 'ui.tk.biggest_out_purchases']);
        expect(spendingTakeaways({ business: 670, vsLastYear: { pct: 8, dir: 'up' }, topCategory: 'rent', withdrawn: 2000, kept: -3170, personal: 1080, show: { profit: true, personal: true } }).map(x => x.key))
            .toEqual(['ui.tk.expenses_up', 'ui.tk.loss_taken']);
        // U-75: a loss with nothing taken out never says "₹0 went to personal use"; a profit smaller than what was taken keeps kept_negative
        expect(spendingTakeaways({ business: 670, withdrawn: 0, kept: -500, personal: 0, show: { profit: true, personal: true } }).slice(-1))
            .toEqual([{ key: 'ui.tk.loss_nothing_taken', params: { loss: 500 } }]);
        expect([caveatKey({ key: 'uncosted', estimate: 0 }), caveatKey({ key: 'uncosted', estimate: 0.3 }), caveatKey({ key: 'uncosted', estimate: 40 }), caveatKey({ key: 'gap' })])
            .toEqual(['uncosted_unknown', 'uncosted_unknown', 'uncosted', 'gap']);
        expect(spendingTakeaways({ business: 670, withdrawn: 800, kept: -300, personal: 0, show: { profit: true, personal: true } }).slice(-1)[0].key).toBe('ui.tk.kept_negative');
        expect(worthTakeaways({ worth: null }).map(x => x.key)).toEqual(['ui.tk.worth_unknown']);
        expect(worthTakeaways({ worth: 5000, change: { dir: 'up', diff: 1000 }, receivable: 200, sinceLabel: 'Oct 2025' }).map(x => x.key))
            .toEqual(['ui.tk.worth_up', 'ui.tk.worth_receivable']);
    });

    test('compareHtml uses arrows and words', () => {
        expect(compareHtml([{ c: { pct: 12, dir: 'up' }, label: 'Sep' }])).toContain('▲ 12% vs Sep');
        expect(compareHtml([{ c: { pct: 1, dir: 'same' }, label: 'Sep' }])).toContain('about the same as Sep');
    });

    test('only the comparisons that are known are shown; none known, no line (2026-12-04)', () => {
        expect(compareHtml([vsItem(120, 100, 'Sep'), vsItem(120, null, 'Oct 2025')])).toBe('<span class="ins-cmp ins-cmp-up">▲ 20% vs Sep</span>');
        expect(compareHtml([vsItem(120, undefined, 'Sep'), vsItem(120, null, 'Oct 2025')])).toBe('');
        // Last year known but 0: no % is possible
        expect(compareHtml([vsItem(120, 0, 'Oct 2025')])).toBe('');
    });

    test('on screen: last year not loaded and no snapshot leaves that comparison out (Profit, Cash, Spending, Worth)', () => {
        const sepStart = new Date(2026, 8, 1).getTime();
        AppState.historyLoadedFrom = sepStart;
        jest.spyOn(FirebaseService, 'getStockCheckpointState').mockReturnValue({ state: {}, asOf: sepStart });
        jest.spyOn(FirebaseService, 'loadCashSessionsBetween').mockResolvedValue([]);
        AppState.expensesHistory.push({ id: 'eSep', date: '2026-09-10', amount: 100, category: 'business', type: 'rent' });
        MoneyManager.init('profit');
        const text = (id) => document.getElementById(id).textContent;
        expect(text('moneyProfitCompare')).toMatch(/vs 1–21 Sep$/);
        expect(text('moneyProfitCompare')).not.toMatch(/2025|not known/);
        // Comparisons are Profit's (D-050)
        MoneyManager.setSection('spending');
        expect(text('moneySpendCompare')).toBe('');
        MoneyManager.setSection('worth');
        expect(text('moneyWorthCompare')).toBe('');
    });

    test('CMP-EMPTY: a period B with no bill or expense gives no ▲▼ at all (not ₹0 and a % change)', () => {
        expect(compareDelta(120, null)).toBeNull();
        expect(compareDelta(null, 100)).toBeNull();
        expect(compareDelta(115, 100)).toEqual({ diff: 15, dir: 'up', pct: 15 });
        // Across a sign change or from below ₹0, a % means nothing: the ₹ change only
        expect(compareDelta(-50, 100)).toEqual({ diff: -150, dir: 'down', pct: null });
        expect(compareDelta(50, -100)).toEqual({ diff: 150, dir: 'up', pct: null });
        expect(compareDelta(100, 100).dir).toBe('same');
        setInsightsContext({ preset: 'this-month', compare: 'month:2026-06' });
        MoneyManager.init('profit');
        expect(MoneyManager.figuresFor(periodRange('month:2026-06', new Date(NOW)))).toBeNull();
        expect(document.getElementById('moneyProfitCompare').textContent).toBe('');
        expect(document.querySelectorAll('#money [data-cmp-delta]')).toHaveLength(0);
        expect(document.getElementById('moneyProfitRows').textContent).toContain('Sales');
    });

    test('no comparison table (D-050): ▲▼ only on Profit, against a period B when one is chosen; Spending and Worth show none', () => {
        setInsightsContext({ preset: 'this-month', compare: 'month:2026-09' });
        MoneyManager.init('profit');
        expect(document.getElementById('moneyCmpCard').hidden).toBe(true);
        expect(document.querySelector('#money table.ins-cmp-table, #moneyProfit table')).toBeNull();
        expect(document.getElementById('moneyProfitCompare').textContent).toMatch(/ vs Sep 2026$/);
        expect([...document.querySelectorAll('#moneyProfitRows [data-cmp-row]')].map(r => r.dataset.cmpRow)).toEqual(['M1', 'M16', 'M4']);
        // In & out's headline compares with the same baseline (D-096)
        MoneyManager.setSection('inout');
        expect(document.getElementById('moneyNetCashCompare').textContent).toMatch(/ vs Sep 2026$/);
        for (const section of ['spending', 'worth']) {
            MoneyManager.setSection(section);
            expect(document.getElementById('moneyCmpCard').hidden).toBe(true);
            expect(document.querySelectorAll(`#money [data-money-pane="${section}"] [data-cmp-delta]`)).toHaveLength(0);
            expect(document.getElementById('moneyProfitRows').closest('[hidden]')).not.toBeNull();
        }
        MoneyManager.setSection('spending');
        const pane = document.getElementById('moneySpending');
        const first = [...pane.querySelectorAll('[data-metric], #moneyCategories')].map(el => el.id);
        expect(first.slice(0, 2)).toEqual(['moneyBusiness', 'moneyCategories']);
        expect(pane.querySelector('table').closest('#moneyCategories')).not.toBeNull();
        // The period row is shared by Profit and Spending; Worth has its "as of today" line instead
        expect(document.getElementById('moneyPeriodBar').hidden).toBe(false);
        MoneyManager.setSection('worth');
        expect(document.getElementById('moneyPeriodBar').hidden).toBe(true);
    });

    test('Profit has no sentence about the biggest item change, not even behind the ⓘ (D-050)', () => {
        MoneyManager.init('profit');
        const tip = document.getElementById('moneyProfitTakeaway');
        expect(tip.querySelectorAll('p')).toHaveLength(0);
        expect(tip.closest('.hero-head')).not.toBeNull();
        expect(document.getElementById('moneyProfit').textContent).not.toMatch(/Biggest (gain|drop)/);
    });

    test('the baseline: the previous period by default; last year once it has figures (Today: yesterday, then the same day last year)', () => {
        setInsightsContext({ preset: 'today' });
        MoneyManager.init('profit');
        const r = MoneyManager.range();
        expect(r.day).toBeTruthy();
        const ly = comparisonRanges(r).lastYear;
        const figs = { M1: 1, M4: 1, M6: 1, M14: 1, M16: 1 };
        const spy = jest.spyOn(MoneyManager, 'figuresFor').mockImplementation((x) => (x && x.from === ly.from ? null : figs));
        MoneyManager.render();
        expect(document.getElementById('moneyProfitCompare').textContent).toMatch(/vs yesterday$/);
        spy.mockReturnValue(figs);
        MoneyManager.render();
        expect(document.getElementById('moneyProfitCompare').textContent).toMatch(/vs same day last year$/);
    });
});

describe('taps, caveats and checks', () => {
    test('single home: every ₹ on the rendered page is a tagged figure, link, takeaway or typed amount', async () => {
        const { unexplainedValues } = await import('../utils/metric-registry.js');
        FirebaseService.loadWorthAccounts.mockResolvedValue({ a1: { name: 'Bank', balance: 1000, type: 'asset' } });
        jest.spyOn(FirebaseService, 'loadCashSessionsBetween').mockResolvedValue([{ date: '2026-10-20', signedOut: true, closingBalance: 250 }]);
        ['profit', 'cash', 'spending', 'worth'].forEach(s => MoneyManager.init(s));
        await Promise.resolve();
        MoneyManager.render();
        expect(document.getElementById('moneyAccounts').textContent).toMatch(/Bank/);
        expect(unexplainedValues(document.getElementById('money'))).toEqual([]);
    });

    test('retail/wholesale split lives on Insights › Items: Money only links to it, and hides the link until that page exists', () => {
        MoneyManager.init('profit');
        expect(document.getElementById('moneySalesSplit').textContent).not.toMatch(/₹/);
        expect(document.querySelector('#moneySalesSplit [data-go="insights-items"]')).toBeNull();
        document.body.insertAdjacentHTML('beforeend', '<div id="insights"></div>');
        MoneyManager.render();
        expect(document.querySelector('#moneySalesSplit [data-go="insights-items"]').dataset.metricRef).toBe('I2');
    });

    test('takeaway amounts are grouped like the cards (₹4,927, not ₹4927)', () => {
        expect(takeawayHtml(profitTakeaways({ profit: -4927.4 }))).toContain('Loss of ₹4,927 in this period.');
        expect(takeawayHtml(spendingTakeaways({ business: 0, withdrawn: 120000, personal: 500, kept: 2500, show: { profit: true, personal: true } })))
            .toContain('₹1,20,500 went to personal use; ₹2,500 of the profit stays in the business.');
    });

    test('takeaway links to a page that is not in the app are hidden', () => {
        expect(takeawayHtml([{ key: 'ui.tk.gut_sales_up_profit_down', link: 'insights-items' }])).not.toMatch(/data-go/);
        expect(takeawayHtml([{ key: 'ui.tk.gut_sales_up_profit_down', link: 'money-cash' }])).toMatch(/data-go="money-cash"/);
    });
    test('every number opens its breakdown with the same figures', () => {
        const open = jest.spyOn(FinanceBreakdownSheet, 'open').mockImplementation(() => {});
        MoneyManager.init('profit');
        document.querySelector('#moneyProfit [data-breakdown="sales"]').click();
        expect(open).toHaveBeenCalledWith('sales', expect.any(Object));
        const summary = open.mock.calls[0][1].getSummary();
        expect(rupee(summary.sales.total)).toBe(shown('moneySales'));
    });

    test('the sales breakdown counts its lines in the period\'s bills (FB-COUNT = M1 bill count) and names every grouping', () => {
        const open = jest.spyOn(FinanceBreakdownSheet, 'open');
        MoneyManager.init('profit');
        document.querySelector('#moneyProfit [data-breakdown="sales"]').click();
        expect(open).toHaveBeenCalled();
        const w = O.metrics(data, OCT);
        const total = document.querySelector('#financeBreakdownSheet .fin-total span').textContent;
        const m = total.match(/^Total of (\d+) lines in (\d+) bills$/);
        expect(m).not.toBeNull();
        expect(Number(m[2])).toBe(w.M1_saleCount);
        expect(Number(m[1])).toBeGreaterThanOrEqual(w.M1_saleCount);
        const options = [...document.querySelectorAll('#financeBreakdownSheet [data-action="group"] option')].map(o => o.textContent);
        expect(options.length).toBeGreaterThan(1);
        options.forEach(text => expect(text).not.toMatch(/ui\.finance\./));
        const sheet = document.getElementById('financeBreakdownSheet');
        expect(sheet.matches('.app-scrim.page-sheet.active')).toBe(true);
        expect(document.activeElement.dataset.action).toBe('close');
        document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        expect(sheet.classList.contains('active')).toBe(false);
        // Gross profit = sales lines and their COGS rows: never "lines in bills" (each line would count twice)
        document.querySelector('#moneyProfit [data-breakdown="gross"]').click();
        expect(document.querySelector('#financeBreakdownSheet .fin-total span').textContent).toMatch(/^Total of \d+ entries$/);
        FinanceBreakdownSheet.close();
    });

    test('FB-COUNT: lines of one bill, of two bills, and rows that are not bill lines', () => {
        const line = (billId, extra = {}) => ({ billId, billType: 'retail', itemKey: 'rice', amount: 10, ...extra });
        expect(billsOfLines([line('a'), line('a', { itemKey: '', rest: true })])).toBe(1);
        expect(billsOfLines([line('a'), line('b'), line('b')])).toBe(2);
        // same id, different bill types = two bills
        expect(billsOfLines([line('a'), line('a', { billType: 'wholesale' })])).toBe(2);
        // a due payment or labour row is not a line: counted as entries
        expect(billsOfLines([line('a'), { billId: 'a', billType: 'purchase', labour: true, amount: -5 }])).toBeNull();
        // sale lines and their COGS (Gross profit) would count each line twice: entries
        expect(billsOfLines([line('a', { term: 'sales' }), line('a', { term: 'cogs', amount: -8 })])).toBeNull();
        expect(billsOfLines([])).toBeNull();
        expect(tn('ui.finance.total_lines_one_bill', 1)).toBe('Total of 1 line in 1 bill');
        expect(tn('ui.finance.total_lines_one_bill', 3)).toBe('Total of 3 lines in 1 bill');
    });

    test('profit shows "—" and says why when the cost is not known', () => {
        AppState.historyLoadedFrom = new Date(2026, 9, 1).getTime();
        jest.spyOn(FirebaseService, 'getStockCheckpointState').mockReturnValue(null);
        MoneyManager.init('profit');
        expect(document.getElementById('moneyProfitValue').textContent).toBe('—');
        // No takeaway: the ⓘ says how profit is counted, then links to the working
        expect(document.querySelector('#moneyProfitTakeaway .info-pop-text').textContent).toBe(t('ui.money.profit_caption_tip'));
        expect(document.querySelector('#moneyProfitTakeaway [data-reveal]').textContent).toBe('How profit is worked out ›');
        expect(document.getElementById('moneyProfitCaveats').textContent).toMatch(/Cost not known: .*Build month history/);
        expect(document.getElementById('moneyProfitLabel').textContent).toBe('Profit (earned)');
    });

    test('profit is "(estimate)" while some kg sold has no cost yet, and the reason is said once (O-18)', async () => {
        AppState.items.push({ id: 'i-dal', name: 'Dal', hindiName: 'दाल' });
        AppState.retailSalesHistory.push({ id: 'rDal', date: '2026-10-05T10:00:00', customerName: 'Ram', items: [{ itemId: 'i-dal', name: 'Dal', qty: 12, rate: 50, total: 600 }],
            total: 600, cashPayment: 600, onlinePayment: 0, dueAmount: 0, payment: { cash: 600, online: 0, due: 0, total: 600 } });
        AppState.purchaseHistory.push({ id: 'pDal', date: '2026-10-10T10:00:00', customerName: 'Mohan', items: [{ itemId: 'i-dal', name: 'Dal', qty: 20, rate: 30, total: 600 }],
            billTotal: 600, laborCharges: 0, grandTotal: 600, cashPayment: 600, onlinePayment: 0, dueAmount: 0, payment: { cash: 600, online: 0, due: 0, total: 600 } });
        MoneyManager.init('profit');
        const text = (id) => document.getElementById(id).textContent;
        expect(text('moneyProfitLabel')).toBe('Profit (earned, estimate)');
        expect(text('moneyProfitEqLabel')).toBe('= Profit (estimate)');
        // No banner (D-099): the Profit ⓘ starts with the sold-beyond-stock note, the kg, the Stock check's other ₹ and Fix on Stock
        expect(document.querySelector('#moneyProfitCaveats .page-warning')).toBeNull();
        expect(document.getElementById('moneyCostWarnBody')).toBeNull();
        const tip = document.querySelector('#moneyProfitTakeaway .info-tip [data-uncosted-tip]');
        expect(tip.textContent).toMatch(/^1 item was sold beyond stock \(Dal\), so profit may be about ₹\d+ too high\.12 kg were sold before their purchase was written, so their cost is not known\.The Stock check is off by ₹\d+ for the same reason/);
        expect(tip.querySelector('[data-fix-stock]')).toBeNull(); // no Stock page in this test's DOM
        // The Stock check is in Number checks (D-096): its note points to this ⓘ, and the note links to it
        const stock = document.createElement('div');
        stock.innerHTML = MoneyManager.stockCheckHtml(MoneyManager.lastSummary);
        expect(stock.querySelector('.ins-stock-note').classList.contains('warn')).toBe(false);
        expect(stock.textContent).toMatch(/see ⓘ by Profit/);
        expect(tip.querySelector('[data-open-stock-check]').textContent).toBe('Stock check ›');
        const open = jest.spyOn(MoneyManager, 'openStockCheck').mockResolvedValue();
        tip.querySelector('[data-open-stock-check]').click();
        expect(open).toHaveBeenCalled();
        open.mockRestore();
        // After the note: the takeaways and how profit is counted, then the link to the working (D-096)
        expect(document.querySelector('#moneyProfitTakeaway .info-pop > [data-reveal="moneyLadder"]')).not.toBeNull();
        // The takeaways after the note do not say the reason again (O-18)
        const rest = [...document.querySelectorAll('#moneyProfitTakeaway .info-pop > p')].map(p => p.textContent).join(' ');
        expect(rest).not.toMatch(/kg|cost/i);
        const stockPage = document.body.appendChild(document.createElement('div'));
        stockPage.id = 'stock';
        const showTab = jest.fn(() => Promise.resolve());
        const openAttention = jest.fn();
        const prevApp = window.app;
        window.app = { ...prevApp, nav: { ...prevApp?.nav, showTab }, stock: { openAttention } };
        try {
            MoneyManager.render();
            const fix = document.querySelector('#moneyProfitTakeaway [data-uncosted-tip] [data-fix-stock]');
            expect(fix.textContent).toBe('Fix on Stock ›');
            expect(fix.getAttribute('data-onclick')).toBe('money.fixOnStock()');
            await MoneyManager.fixOnStock();
            expect(showTab).toHaveBeenCalledWith('stock');
            expect(openAttention).toHaveBeenCalled();
        } finally {
            window.app = prevApp;
            stockPage.remove();
        }
        setLang('hi');
        try {
            MoneyManager.render();
            expect(text('moneyProfitLabel')).toBe('मुनाफ़ा (कमाया, अनुमान)');
            expect(text('moneyProfitEqLabel')).toBe('= मुनाफ़ा (अनुमान)');
            expect(document.querySelector('#moneyProfitTakeaway [data-uncosted-tip]').textContent).toMatch(/^1 आइटम स्टॉक से ज़्यादा बिका \(दाल\), इसलिए मुनाफ़ा लगभग ₹\d+ ज़्यादा दिख सकता है।/);
            const stockHi = document.createElement('div');
            stockHi.innerHTML = MoneyManager.stockCheckHtml(MoneyManager.lastSummary);
            expect(stockHi.textContent).toMatch(/मुनाफ़े के पास ⓘ देखें/);
        } finally {
            setLang('en');
        }
        AppState.retailSalesHistory = AppState.retailSalesHistory.filter(b => b.id !== 'rDal');
        MoneyManager.render();
        expect(text('moneyProfitLabel')).toBe('Profit (earned)');
        expect(text('moneyProfitEqLabel')).toBe('= Profit');
    });

    test('a period before the loaded bills offers to load them instead of showing ₹0', () => {
        AppState.historyLoadedFrom = new Date(2026, 9, 1).getTime();
        setInsightsContext({ preset: 'month:2026-01' });
        MoneyManager.init('profit');
        expect(document.getElementById('moneyBody').hidden).toBe(true);
        expect(document.getElementById('moneyNotLoaded').textContent).toMatch(/not loaded/);
    });

    test('stepping to an unloaded month leaves no figure of the month before on screen', () => {
        AppState.historyLoadedFrom = new Date(2026, 8, 1).getTime();
        const visibleRupees = () => {
            const out = [];
            const walk = (el) => {
                if (el.hidden) return;
                if (el.children.length === 0 && /₹|\d/.test(el.textContent)) out.push(el.textContent);
                [...el.children].forEach(walk);
            };
            walk(document.getElementById('money'));
            return out.filter(s => /₹/.test(s));
        };
        for (const section of ['profit', 'cash', 'spending']) {
            resetInsightsContextForTests();
            MoneyManager.init(section);
            MoneyManager.step(-1);
            expect(shown('moneySales')).not.toBeNaN();
            expect(visibleRupees().length).toBeGreaterThan(0);
            MoneyManager.step(-1);
            expect(document.getElementById('moneyPeriodLabel').textContent).toBe('Aug 2026');
            expect(document.getElementById('moneyBody').hidden).toBe(true);
            expect(document.getElementById('moneyNotLoaded').hidden).toBe(false);
            expect(document.getElementById('moneyNotLoaded').textContent).toMatch(/not loaded/);
            expect(visibleRupees()).toEqual([]);
            MoneyManager.step(1);
            expect(document.getElementById('moneyBody').hidden).toBe(false);
            expect(document.getElementById('moneyNotLoaded').hidden).toBe(true);
        }
    });

    test('no check line on Money (D-096): when Number checks fails, Money shows no banner; Number checks keeps its own status', () => {
        const run = () => runNumberChecks({
            items: AppState.items, purchases: AppState.purchaseHistory, wholesaleSales: AppState.salesHistory,
            retailSales: AppState.retailSalesHistory, stockAdjustments: AppState.stockAdjustments
        });
        const line = () => document.getElementById('money').textContent;
        const setDue = (due) => {
            AppState.retailSalesHistory = AppState.retailSalesHistory.map(b => (b.id === 'r1' ? { ...b, payment: { ...b.payment, due } } : b));
        };
        setDue(250.5);
        MoneyManager.init('profit');
        expect(numberCheckFlags(run(), NOW)).toEqual([]);
        expect(line()).not.toMatch(/Numbers match/);
        // ₹5 off the bill total: Number checks fails AC2 and files a flag for Today's Day report; the line agrees
        setDue(255);
        MoneyManager.render();
        expect(numberCheckFlags(run(), NOW).map(f => f.type)).toEqual(['numcheck-ac2']);
        expect(line()).not.toMatch(/don't add up|Number checks/);
        expect(document.querySelector('#money [data-go="diagnostics"]')).toBeNull();
    });

    test('Number checks › Stock check (D-096): Money\'s Stock check for Money\'s period, for the owner and managers who see stock value', async () => {
        const { DiagnosticsManager } = await import('../modules/diagnostics.js');
        document.body.insertAdjacentHTML('beforeend', fs.readFileSync(path.join(ROOT, 'www/templates/diagnostics.html'), 'utf8'));
        MoneyManager.init('profit');
        const card = document.getElementById('diagStockCheck');
        const show = async () => { DiagnosticsManager.activeTab = 'numbers'; DiagnosticsManager.renderNumberChecks(); await DiagnosticsManager.renderStockCheck(); };
        await show();
        expect(card.hidden).toBe(false);
        const m = MoneyManager.summary(MoneyManager.range());
        const rows = [...card.querySelectorAll('#diagStockMovement .ins-line')];
        expect(rows.map(r => r.dataset.breakdown)).toEqual(['stockOpening', 'stockPurchases', 'cogs', 'stockAdjustments', 'stockClosing']);
        expect(rows[0].querySelector('.row-amt').textContent).toBe(moneyText(m.M17.opening, 'signed'));
        expect(rows[4].querySelector('.row-amt').textContent).toBe(moneyText(m.M17.closing, 'signed'));
        expect(card.querySelector('.ins-stock-note')).not.toBeNull();
        expect(card.textContent).toContain('Purchases');
        expect(document.getElementById('diagStockPeriod').textContent).toContain('1–21 Oct 2026');
        const open = jest.spyOn(FinanceBreakdownSheet, 'open').mockImplementation(() => {});
        rows[0].click();
        expect(open.mock.calls[0][0]).toBe('stockOpening');
        // Another Diagnostics tab hides it; a manager sees it; a manager without stock value does not
        await DiagnosticsManager.showTab('status').catch(() => {});
        expect(card.hidden).toBe(true);
        AppState.userRole = 'manager';
        await show();
        expect(card.hidden).toBe(false);
        AppState.settings = { roleAccess: { manager: { stockValue: false } } };
        await show();
        expect(card.hidden).toBe(true);
    });

    test('charts (D-050): a day bar and a month bar say their figures and "Open ›" opens that day or month', () => {
        MoneyManager.init('inout');
        const inChart = MoneyManager.chart('in');
        const day = inChart.data.points.find(p => p.key === '2026-10-05');
        expect(inChart.tipModel(day).date).toBe(formatDay('2026-10-05'));
        inChart.spec.onOpen(day);
        expect(getInsightsContext().preset).toBe('range:2026-10-05:2026-10-05');
        expect(document.getElementById('moneyPeriodLabel').textContent).toMatch(/5 Oct/);
        setInsightsContext({ preset: 'this-month' });
        // Profit has one chart, Profit by month; In & out has Money in and out by day, then Sales & purchases (D-096)
        expect([...document.querySelectorAll('#moneyProfit .tc')].map(el => el.id)).toEqual(['moneyProfitChart']);
        expect([...document.querySelectorAll('#moneyInOut .tc')].map(el => el.id)).toEqual(['moneyOutChart', 'moneyInChart', 'moneySalesChart']);
        expect(document.getElementById('moneySalesChart').hidden).toBe(false);
        expect(document.querySelector('#money [data-view^="trend:"]')).toBeNull();
        // Build month history under each tab's month chart
        expect(document.querySelector('#moneyInOut #moneyBuildHistory')).not.toBeNull();
        expect(document.querySelector('#moneyProfit #moneyProfitBuild')).not.toBeNull();
        // Out | In, Out first and shown (D-065)
        expect([...document.querySelectorAll('#money [data-view^="flow:"]')].map(b => [b.dataset.view, b.getAttribute('aria-pressed')]))
            .toEqual([['flow:out', 'true'], ['flow:in', 'false']]);
        expect(document.getElementById('moneyOutChart').hidden).toBe(false);
        expect(document.getElementById('moneyInChart').hidden).toBe(true);
        MoneyManager.setSection('profit');
        expect(document.getElementById('moneyProfitChart').hidden).toBe(false);
        const profit = MoneyManager.chart('profit');
        const sep = profit.data.points.find(p => p.key === '2026-09');
        expect(profit.tipModel(sep).date).toBe('Sep 2026');
        expect(profit.tipModel(sep).lines[0]).toBe(`Profit ${moneyText(sep.values.profit, 'signed')}`);
        profit.spec.onOpen(sep);
        expect(getInsightsContext().preset).toBe('month:2026-09');
        expect(document.getElementById('moneyPeriodLabel').textContent).toBe('Sep 2026');
    });

    test('Sales & purchases: a month a pair of bars (M1, M16); zoomed into the period, a day each, adding up to M1 and M16', () => {
        MoneyManager.init('inout');
        const chart = MoneyManager.chart('sales');
        const m = MoneyManager.summary(MoneyManager.range(), { detail: true });
        const oct = chart.data.points.find(p => p.key === '2026-10');
        expect(oct.values).toEqual({ sales: m.M1.total, purchases: m.M16.total });
        const sum = (id) => Math.round(chart.data.fine.reduce((a, p) => a + p.values[id], 0) * 100) / 100;
        expect(chart.data.fine).toHaveLength(21);
        expect(sum('sales')).toBe(m.M1.total);
        expect(sum('purchases')).toBe(m.M16.total);
        // Zoomed inside the period's days: day bars; the year view: months
        expect(chart.points({ from: chart.data.fine[0].start, to: chart.data.fine[20].end }).every(p => p.gran === 'day')).toBe(true);
        expect(chart.points(chart.chipWin('1y')).every(p => p.gran === 'month')).toBe(true);
        // The title names the bars drawn (D-096): "by month" over month bars, "by day" zoomed into the period
        const title = () => document.getElementById('moneySalesTitle').textContent;
        expect(title()).toBe('Sales & purchases by month');
        chart.win = { from: chart.data.fine[0].start, to: chart.data.fine[20].end };
        chart.draw();
        expect(title()).toBe('Sales & purchases by day');
        expect(document.getElementById('moneySalesTitle').dataset.i18n).toBe('ui.money.sales_by_day');
        chart.applyChip('1y');
        expect(title()).toBe('Sales & purchases by month');
    });

    test('series chips (D-050): a tap hides a series, the axis rescales to what is shown and the tooltip names only it; one always stays', () => {
        MoneyManager.init('inout');
        const chart = MoneyManager.chart('sales');
        try {
            const legend = [...document.querySelectorAll('#moneySalesChart .tc-legend [data-series]')];
            expect(legend.map(b => [b.dataset.series, b.getAttribute('aria-pressed')])).toEqual([['sales', 'true'], ['purchases', 'true']]);
            const pts = chart.data.points;
            const both = chart.scaleValues(pts, chart.visible());
            legend[0].dispatchEvent(new MouseEvent('click', { bubbles: true }));
            expect([...chart.visible()]).toEqual(['purchases']);
            expect(document.querySelector('#moneySalesChart [data-series="sales"]').getAttribute('aria-pressed')).toBe('false');
            const only = chart.scaleValues(pts, chart.visible());
            expect(only).toEqual(pts.map(p => p.values.purchases).filter(Number.isFinite));
            expect(only.length).toBeLessThan(both.length);
            const oct = pts.find(p => p.key === '2026-10');
            expect(chart.tipModel(oct).lines).toEqual([`Purchases ${moneyText(oct.values.purchases, 'signed')}`]);
            // The last series shown stays on
            chart.toggle('purchases');
            expect([...chart.visible()]).toEqual(['purchases']);
            // Kept for the visit: the chart made again shows the same
            MoneyManager.charts = {};
            MoneyManager.render();
            expect([...MoneyManager.chart('sales').visible()]).toEqual(['purchases']);
        } finally {
            resetSeriesForTests();
        }
    });

    test('a category row opens only that category\'s expenses (FB-CAT)', () => {
        MoneyManager.init('spending');
        const open = jest.spyOn(FinanceBreakdownSheet, 'open').mockImplementation(() => {});
        const row = document.querySelector('#moneyCategories [data-category]');
        row.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        expect(open).toHaveBeenCalledWith('business', expect.objectContaining({ category: { type: row.dataset.category, label: row.querySelector('th').textContent } }));
        const fin = MoneyManager.summary(MoneyManager.range(), { detail: true }).finance;
        const b = categoryBreakdown(buildBreakdown(fin, 'business'), row.dataset.category);
        expect(b.rows.length).toBeGreaterThan(0);
        expect(b.rows.every(r => r.type === row.dataset.category)).toBe(true);
        expect(b.value).toBe(Number(row.querySelector('.ins-cat-amt').textContent.replace(/[^\d.-]/g, '')));
    });

    test('Spending by month (SP-CHART): the month\'s stacked business series add up to the By category table; top 5 + Other, Labour, Crew pay; Withdrawals apart', () => {
        ['rent', 'power', 'tea', 'repairs', 'fuel', 'phone', 'rope'].forEach((type, i) => AppState.expensesHistory.push({ id: `eSp${i}`, date: '2026-10-08', amount: 700 - i * 50, category: 'business', type }));
        AppState.expensesHistory.push({ id: 'eSpL', date: '2026-10-09', amount: 300, category: 'business', type: 'Labour' });
        AppState.expensesHistory.push({ id: 'eSpS', date: '2026-10-09', amount: 900, category: 'business', type: 'Salaries' });
        MoneyManager.init('spending');
        const chart = MoneyManager.chart('spend');
        try {
            const m = MoneyManager.summary(MoneyManager.range(), { detail: true });
            const oct = chart.data.points.find(p => p.key === '2026-10');
            const ids = chart.spec.series.map(s => s.id);
            expect(ids.filter(id => id.startsWith('cat:'))).toHaveLength(5);
            expect(ids).toEqual(expect.arrayContaining(['other', 'labour', 'crew', 'personal', 'withdrawn']));
            const business = chart.spec.series.filter(s => !['personal', 'withdrawn'].includes(s.id));
            const sum = (vals) => Math.round(vals.reduce((a, v) => a + v, 0) * 100) / 100;
            expect(sum(business.map(s => oct.values[s.id]))).toBe(m.M4.total);
            // Each category of the table: its own series, Labour, Crew pay or Other, never twice
            const table = Object.fromEntries(m.M4.byCategory.map(c => [c.category, c.total]));
            ids.filter(id => id.startsWith('cat:')).forEach(id => expect(oct.values[id]).toBe(table[id.slice(4)]));
            expect(oct.values.labour).toBe(table.Labour);
            expect(oct.values.crew).toBe(table.Salaries);
            expect(oct.values.personal ?? 0).toBe(m.M8.total);
            expect(oct.values.withdrawn ?? 0).toBe(m.M9);
            // The tooltip: the split, the total of the spending, then Withdrawals (not in the total)
            const tip = chart.tipModel(oct).lines;
            expect(tip[tip.length - 2]).toBe(`Total ${moneyText(sum(business.map(s => oct.values[s.id])) + m.M8.total, 'signed')}`);
            expect(tip[tip.length - 1]).toBe(`Withdrawals ${moneyText(m.M9, 'signed')}`);
            expect(chart.spec.series.find(s => s.id === 'withdrawn')).toEqual(expect.objectContaining({ apart: true, outline: true }));
            // Zoomed into the month: a day each, adding up to the month
            expect(sum(chart.data.fine.map(p => p.values.crew))).toBe(table.Salaries);
            expect(sum(chart.data.fine.map(p => p.values.other))).toBe(oct.values.other);
            // Chips: a tap hides a series and the axis rescales; one always stays on
            const legend = [...document.querySelectorAll('#moneySpendChart .tc-legend [data-series]')];
            expect(legend.map(b => b.dataset.series)).toEqual(ids);
            const before = chart.scaleValues(chart.data.points, chart.visible());
            document.querySelector('#moneySpendChart [data-series="crew"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
            expect(chart.visible().has('crew')).toBe(false);
            expect(chart.tipModel(oct).lines.some(l => l.startsWith('Crew pay'))).toBe(false);
            expect(Math.max(...chart.scaleValues(chart.data.points, chart.visible()))).toBeLessThan(Math.max(...before));
            ids.forEach(id => chart.toggle(id));
            expect(chart.visible().size).toBeGreaterThanOrEqual(1);
            // "Open ›" on a month opens that month here, with its By category table
            chart.spec.onOpen(oct);
            expect(MoneyManager.section).toBe('spending');
            expect(getInsightsContext().preset).toBe('this-month');
        } finally {
            resetSeriesForTests();
        }
    });

    test('series chips: a series that appears after a tap (a new top category) starts shown; a hidden one stays hidden', () => {
        try {
            const a = [{ id: 'cat:rent' }, { id: 'other' }];
            toggleSeries('tcTest', a, 'other');
            expect([...visibleSeries('tcTest', a)]).toEqual(['cat:rent']);
            const b = [{ id: 'cat:rent' }, { id: 'cat:tea' }, { id: 'other' }];
            expect([...visibleSeries('tcTest', b)]).toEqual(['cat:rent', 'cat:tea']);
            expect([...visibleSeries('tcTest', [{ id: 'x', off: true }, { id: 'y' }])]).toEqual(['y']);
        } finally {
            resetSeriesForTests();
        }
    });
    test('Spending by month without Personal expenses: no Personal or Withdrawals series', () => {
        AppState.userRole = 'staff';
        AppState.settings = { roleAccess: { staff: { finance: true, profit: true, personalExpenses: false, personalExpensesChosen: true, stockValue: true } } };
        MoneyManager.init('spending');
        const ids = MoneyManager.chart('spend').spec.series.map(s => s.id);
        expect(ids).not.toContain('personal');
        expect(ids).not.toContain('withdrawn');
    });

    test('a withdrawal saved without a purpose stores a code, shown in the app language; old "Personal Use" too', () => {
        const save = jest.spyOn(FirebaseService, 'startSaveWithdrawal').mockReturnValue({ committed: new Promise(() => {}) });
        jest.spyOn(MoneyManager, 'render').mockImplementation(() => {});
        document.getElementById('moneyWdAmount').value = '500';
        document.getElementById('moneyWdPerson').value = 'Owner';
        document.getElementById('moneyWdDate').value = '2026-10-20';
        MoneyManager._saveWithdrawal();
        expect(save.mock.calls[0][0].purpose).toBe('personal');
        setLang('hi');
        try {
            MoneyManager.renderWithdrawals({ detail: { withdrawn: [
                { id: 'w1', t: NOW, party: 'Owner', note: 'personal', amount: 500 },
                { id: 'w2', t: NOW, party: 'Owner', note: 'Personal Use · Diwali', amount: 300 },
                { id: 'w3', t: NOW, party: 'Owner', note: 'Shaadi', amount: 200 }
            ] } });
            const titles = [...document.querySelectorAll('#moneyWithdrawalList .row-title')].map(e => e.textContent);
            expect(titles).toEqual(['Owner · निजी काम', 'Owner · निजी काम · Diwali', 'Owner · Shaadi']);
        } finally {
            setLang('en');
        }
    });


});

describe('#92 sign-off fixes', () => {
    const DAYS = (a, b) => [new Date(2026, 9, a).getTime(), new Date(2026, 9, b).getTime()];
    const accountsMap = { a1: { name: 'Bank', balance: 1000, type: 'asset' }, a2: { name: 'Loan', balance: 300, type: 'liability' } };
    const flush = async () => { for (let i = 0; i < 4; i++) await Promise.resolve(); };
    const drawerRow = () => document.querySelector('#moneyWorthTerms [data-drawer]');

    test('Worth is a now-snapshot: no period or compare bar, and it shows for a period whose bills are not loaded', async () => {
        const sepStart = new Date(2026, 8, 1).getTime();
        AppState.historyLoadedFrom = sepStart;
        jest.spyOn(FirebaseService, 'getStockCheckpointState').mockReturnValue({ state: {}, asOf: sepStart });
        jest.spyOn(FirebaseService, 'loadCashSessionsBetween').mockResolvedValue([{ date: '2026-10-20', signedOut: true, closingBalance: 250 }]);
        MoneyManager.init('worth');
        await flush();
        const thisMonth = document.getElementById('moneyWorthValue').textContent;
        expect(thisMonth).toMatch(/₹/);
        expect(document.getElementById('moneyPeriodBar').hidden).toBe(true);
        expect(document.getElementById('moneyCmpToggle').hidden).toBe(true);
        expect(document.getElementById('moneyCmpBar').hidden).toBe(true);
        expect(document.getElementById('moneyNow').hidden).toBe(false);
        expect(document.getElementById('moneyNowLabel').textContent).toBe('As of today, 21 Oct 2026');
        setInsightsContext({ preset: 'month:2026-01' });
        MoneyManager.render();
        expect(document.getElementById('moneyBody').hidden).toBe(false);
        expect(document.getElementById('moneyNotLoaded').hidden).toBe(true);
        expect(document.getElementById('moneyWorthValue').textContent).toBe(thisMonth);
        MoneyManager.setSection('profit');
        expect(document.getElementById('moneyPeriodBar').hidden).toBe(false);
        expect(document.getElementById('moneyNow').hidden).toBe(true);
        expect(document.getElementById('moneyNotLoaded').textContent).toMatch(/not loaded/);
    });

    test.each([
        ['loading', () => new Promise(() => {}), /still loading/],
        ['error', () => Promise.reject(new Error('offline')), /couldn't load/],
        ['old', () => Promise.resolve([{ date: '2026-09-10', signedOut: true, closingBalance: 700 }]), /not counted in the last 30 days/]
    ])('drawer cash %s: "—" with why, left out of net worth (== oracle without the drawer)', async (state, load, why) => {
        FirebaseService.loadWorthAccounts.mockResolvedValue(accountsMap);
        jest.spyOn(FirebaseService, 'loadCashSessionsBetween').mockImplementation(load);
        MoneyManager.drawerCache = null;
        MoneyManager.init('worth');
        await flush();
        MoneyManager.render();
        expect(drawerRow().dataset.drawer).toBe(state);
        expect(document.querySelector('#moneyWorthTerms [data-metric-ref="C9"]').textContent).toBe('—');
        expect(drawerRow().textContent).toMatch(why);
        expect(document.getElementById('moneyWorthCaveats').textContent).toMatch(/leaves out the drawer cash/);
        expect(shown('moneyWorthValue')).toBe(rupee(O.netWorth(data, { accounts: 700, drawer: 0 })));
    });

    test('drawer cash counted in the last 30 days: shown and counted in net worth, no caveat', async () => {
        FirebaseService.loadWorthAccounts.mockResolvedValue(accountsMap);
        const sessions = [{ date: '2026-10-20', signedOut: true, closingBalance: 250 }];
        jest.spyOn(FirebaseService, 'loadCashSessionsBetween').mockResolvedValue(sessions);
        MoneyManager.drawerCache = null;
        MoneyManager.init('worth');
        await flush();
        MoneyManager.render();
        expect(drawerRow().dataset.drawer).toBe('counted');
        expect(shown('moneyWorthValue')).toBe(rupee(O.netWorth(data, { accounts: 700, drawer: O.drawerCash(sessions, new Date(NOW)) })));
        expect(document.getElementById('moneyWorthCaveats').textContent).toBe('');
    });

    test('Today and This week: figures == oracle, labels, yesterday / last week, ‹ › by day and week', () => {
        MoneyManager.init('profit');
        MoneyManager.setPreset('today');
        expect(document.getElementById('moneyPeriodLabel').textContent).toBe('Today, 21 Oct');
        expect(shown('moneySales')).toBe(rupee(O.metrics(data, DAYS(21, 22)).M1_sales));
        expect(shown('moneyProfitValue')).toBe(rupee(O.metrics(data, DAYS(21, 22)).M6_profit));
        MoneyManager.setPreset('this-week');
        // 21 Oct 2026 is a Wednesday: Monday 19 Oct to today
        expect(document.getElementById('moneyPeriodLabel').textContent).toBe('This week, 19 Oct – 21 Oct');
        expect(shown('moneySales')).toBe(rupee(O.metrics(data, DAYS(19, 22)).M1_sales));
        MoneyManager.step(-1);
        expect(getInsightsContext().preset).toBe('range:2026-10-12:2026-10-18');
        expect(shown('moneySales')).toBe(rupee(O.metrics(data, DAYS(12, 19)).M1_sales));
        MoneyManager.step(1);
        expect(getInsightsContext().preset).toBe('this-week');
        MoneyManager.setPreset('today');
        MoneyManager.step(-1);
        expect(getInsightsContext().preset).toBe('range:2026-10-20:2026-10-20');
        MoneyManager.step(1);
        expect(getInsightsContext().preset).toBe('today');
        // Today / This week are not kept as saved ranges (the rules list the saved presets)
        expect(document.querySelector('#moneyCmpBar [data-onclick="money.saveRange()"]')).toBeNull();
        setLang('hi');
        try {
            MoneyManager.render();
            expect(document.getElementById('moneyPeriodLabel').textContent).toMatch(/^आज, 21 \S+$/);
        } finally {
            setLang('en');
        }
    });

    test('"Compare & share" opens and closes the compare controls (aria-expanded), closed at first', () => {
        MoneyManager.init('profit');
        const btn = document.getElementById('moneyCmpToggle');
        const head = btn.closest('.ins-head');
        expect(btn.getAttribute('aria-expanded')).toBe('false');
        expect(head.classList.contains('ins-cmp-open')).toBe(false);
        expect(document.querySelector('#moneyCmpBar .ins-cmp-more [data-onclick="money.openStatement()"]')).not.toBeNull();
        MoneyManager.toggleCompare();
        expect(btn.getAttribute('aria-expanded')).toBe('true');
        expect(head.classList.contains('ins-cmp-open')).toBe(true);
        MoneyManager.render();
        expect(head.classList.contains('ins-cmp-open')).toBe(true);
        MoneyManager.toggleCompare();
        expect(btn.getAttribute('aria-expanded')).toBe('false');
        expect(head.classList.contains('ins-cmp-open')).toBe(false);
    });

    test('a month links to its Month statement (owner 8 Dec), an FY to its Year statement; other periods share nothing', async () => {
        const selectMonth = jest.fn();
        const showTab = jest.fn();
        window.app = { statements: { selectMonth, selectFy: jest.fn() }, nav: { showTab } };
        try {
            MoneyManager.init('profit');
            const link = () => document.querySelector('#moneyCmpBar .ins-ab-actions .ins-doc-link');
            expect(link().textContent).toBe('Month statement ›');
            expect(document.querySelector('#moneyCmpBar [data-onclick="money.shareSummary()"]')).toBeNull();
            expect(await MoneyManager.shareSummary()).toBe(true);
            expect(selectMonth).toHaveBeenCalledWith('2026-10');
            expect(showTab).toHaveBeenCalledWith('statements-month');
            MoneyManager.setPreset('this-fy');
            expect(link().textContent).toBe('Year statement (FY) ›');
            MoneyManager.setPreset('last-30');
            expect(link()).toBeNull();
            expect(document.querySelector('#moneyCmpBar [data-onclick="money.shareSummary()"]')).toBeNull();
            // The Today period is gone from the menu; a remembered one is this month again
            expect([...document.querySelectorAll('#moneyPreset option')].map(o => o.value)).not.toContain('today');
        } finally {
            delete window.app;
            MoneyManager.setPreset('this-month');
        }
    });

    test('Save range, WhatsApp and Print are icon buttons in one row, named in the app language (a comparison)', () => {
        MoneyManager.init('profit');
        MoneyManager.setCompare('last-month');
        const row = document.querySelector('#moneyCmpBar .ins-ab-actions');
        const names = () => [...row.children].map(b => [b.className, b.getAttribute('aria-label'), b.title, b.textContent.trim(), b.querySelector('use').getAttribute('href')]);
        expect(names()).toEqual([
            ['btn btn-icon', 'Save range', 'Save range', '', '#i-plus'],
            ['btn btn-icon', 'WhatsApp summary', 'WhatsApp summary', '', '#i-wa'],
            ['btn btn-icon', 'Print summary', 'Print summary', '', '#i-printer']
        ]);
        expect(row.children[0].dataset.onclick).toBe('money.saveRange()');
        setLang('hi');
        try {
            MoneyManager.render();
            const hi = document.querySelector('#moneyCmpBar .ins-ab-actions');
            expect([...hi.children].map(b => b.getAttribute('aria-label'))).toEqual(['अवधि सेव करें', 'WhatsApp पर सार', 'सार प्रिंट करें']);
        } finally {
            setLang('en');
            MoneyManager.setCompare('');
        }
    });

    test('no sale bill in the period: "No sales in Oct 2026 yet", a past month without "yet", today, Hindi; the figures stay', () => {
        AppState.salesHistory = [];
        AppState.retailSalesHistory = [];
        const noSales = { ...data, wholesaleSales: [], retailSales: [] };
        MoneyManager.init('profit');
        const tk = () => document.getElementById('moneyProfitTakeaway').textContent;
        expect(tk()).toMatch(/^No sales in Oct 2026 yet\./);
        expect(shown('moneySales')).toBe(0);
        expect(shown('moneyProfitValue')).toBe(rupee(O.metrics(noSales, OCT).M6_profit));
        MoneyManager.step(-1);
        expect(tk()).toMatch(/^No sales in Sep 2026\./);
        MoneyManager.setPreset('today');
        expect(tk()).toMatch(/^No sales yet today\./);
        MoneyManager.setPreset('this-month');
        setLang('hi');
        try {
            MoneyManager.render();
            expect(tk()).toMatch(/^\S+ 2026 में अभी तक कोई बिक्री नहीं।/);
        } finally {
            setLang('en');
        }
        load();
        MoneyManager.render();
        expect(tk()).not.toMatch(/No sales/);
    });
});

describe('month snapshots', () => {
    const input = { ...data, base: { state: {}, from: -Infinity } };
    const sep = { from: new Date(2026, 8, 1).getTime(), to: new Date(2026, 9, 1).getTime() };

    test('a snapshot reads back the same figures; items add up to sales; days add up to sales and profit', () => {
        const m = moneySummary(input, sep, { detail: true });
        const doc = buildSnapshot('2026-09', m, data, NOW);
        const f = figuresFromSnapshot(doc);
        expect(doc.v).toBe(SNAPSHOT_VERSION);
        expect([f.M1, f.M2, f.M6, f.M14, f.M16]).toEqual([m.M1.total, m.M2, m.M6.total, m.M14, m.M16.total]);
        expect(f.items.reduce((a, x) => a + x.sales, 0)).toBeCloseTo(m.M1.total, 2);
        const all = partialFigures(doc, 31);
        expect(all.M1).toBeCloseTo(m.M1.total, 2);
        expect(all.M6).toBeCloseTo(m.M6.total, 2);
        expect(JSON.stringify(doc)).not.toMatch(/undefined/);
    });

    test('sum of months, missing months make the sum unknown', () => {
        expect(sumFigures([{ M1: 1, M6: 2 }, { M1: 3, M6: 4 }]).M1).toBe(4);
        expect(sumFigures([{ M1: 1 }, null])).toBeNull();
    });

    // A doc where every day of the month sold 10 and made 1 profit; whole-month M1 = 10 × days.
    const dailyDoc = (key) => {
        const b = monthBounds(key);
        const n = Math.round((b.to - b.from) / 86400000);
        const days = {};
        for (let d = 1; d <= n; d++) days[d] = { s: 10, p: 1 };
        return { month: key, v: SNAPSHOT_VERSION, m: { M1: 10 * n, M6: n, M4: 5 }, days };
    };

    test('a range starting mid-month adds only its days, not the whole first month (last 30 days)', () => {
        const docs = { '2026-08': dailyDoc('2026-08'), '2026-09': dailyDoc('2026-09'), '2026-10': dailyDoc('2026-10') };
        // "Last 30 days" on 21 Oct → previous = 22 Aug … 21 Sep (30 days).
        const r = comparisonRanges(periodRange('last-30', new Date(2026, 9, 21, 15))).previous;
        const f = rangeFigures(docs, r.from, r.to);
        expect(f.M1).toBe(300);
        expect(f.M6).toBe(30);
    });

    test('"This year" previous (same length before 1 Jan) is not padded with whole months', () => {
        const docs = {};
        ['2025-03', '2025-04', '2025-05', '2025-06', '2025-07', '2025-08', '2025-09', '2025-10', '2025-11', '2025-12'].forEach(k => { docs[k] = dailyDoc(k); });
        const cur = periodRange('this-year', new Date(2026, 9, 21, 15));
        const r = comparisonRanges(cur).previous;
        const days = Math.round((cur.to - cur.from) / 86400000);
        const f = rangeFigures(docs, r.from, r.to);
        expect(f.M1).toBe(10 * days);
        expect(f.M6).toBe(days);
        // Whole months only: all figures, summed.
        expect(rangeFigures(docs, monthBounds('2025-11').from, monthBounds('2025-12').to).M4).toBe(10);
        // A missing month → no comparison.
        expect(rangeFigures({ '2025-12': docs['2025-12'] }, r.from, r.to)).toBeNull();
    });

    test('only the current and previous month roll, every 6 hours, inside the loaded bills', () => {
        const now = new Date(2026, 9, 21, 15).getTime();
        expect(monthsToRoll({}, { now, loadedFrom: 0 })).toEqual(['2026-09', '2026-10']);
        expect(monthsToRoll({ '2026-09': { v: SNAPSHOT_VERSION, builtAt: now - 1000 } }, { now, loadedFrom: 0 })).toEqual(['2026-10']);
        expect(monthsToRoll({}, { now, loadedFrom: new Date(2026, 9, 1).getTime() })).toEqual(['2026-10']);
        expect(monthsToRoll({ '2026-10': { v: SNAPSHOT_VERSION, builtAt: now, stale: true } }, { now, loadedFrom: 0 })).toEqual(['2026-09', '2026-10']);
    });

    test('#129: older months built by another version are rebuilt once (stale ones go the stale way)', () => {
        const now = new Date(2026, 9, 21, 15).getTime();
        const docs = {
            '2026-06': { v: SNAPSHOT_VERSION - 1 }, '2026-07': { v: SNAPSHOT_VERSION }, '2026-08': { v: SNAPSHOT_VERSION - 1, stale: true },
            '2026-09': { v: SNAPSHOT_VERSION - 1 }, '2026-10': { v: SNAPSHOT_VERSION - 1 }
        };
        expect(outdatedOlderMonths(docs, now)).toEqual(['2026-06']);
    });

    test('D-107: a snapshot an app without added dues (clientVersion 5) stored since they exist is rebuilt; older ones and this phone\'s stay', () => {
        const now = new Date(2027, 1, 10, 15).getTime();
        const before = ADDED_DUES_SINCE - 1000;
        const docs = {
            '2026-10': { v: SNAPSHOT_VERSION, m: { M1: 1 }, clientVersion: 5, builtAt: before },
            '2026-11': { v: SNAPSHOT_VERSION, m: { M1: 1 }, clientVersion: 5, builtAt: before, writtenAt: { toMillis: () => ADDED_DUES_SINCE + 1 } },
            '2026-12': { v: SNAPSHOT_VERSION, m: { M1: 1 }, clientVersion: 5, builtAt: ADDED_DUES_SINCE + 1 },
            '2027-01': { v: SNAPSHOT_VERSION, m: { M1: 1 }, clientVersion: 6, builtAt: now - 1000 },
            '2027-02': { v: SNAPSHOT_VERSION, m: { M1: 1 }, builtAt: now - 1000 }
        };
        expect(outdatedOlderMonths(docs, now)).toEqual(['2026-11', '2026-12']);
        expect(isOutdated(docs['2026-12'])).toBe(true);
        expect(figuresFromSnapshot(docs['2026-12'])).toBeNull();
        expect(isOutdated(docs['2026-10'])).toBe(false);
        expect(monthsToRoll(docs, { now, loadedFrom: 0 })).toEqual([]);
        expect(monthsToRoll({ ...docs, '2027-01': { ...docs['2027-01'], clientVersion: 5 } }, { now, loadedFrom: 0 })).toEqual(['2027-01']);
    });
    test('month keys', () => {
        expect(monthKeysBetween(new Date(2025, 10, 15).getTime(), new Date(2026, 1, 2).getTime())).toEqual(['2025-11', '2025-12', '2026-01', '2026-02']);
        expect(lastMonthKeys(new Date(2026, 0, 5).getTime(), 3)).toEqual(['2025-11', '2025-12', '2026-01']);
        expect(monthBounds('2026-02')).toEqual({ from: new Date(2026, 1, 1).getTime(), to: new Date(2026, 2, 1).getTime() });
    });

    test('opening the page rolls the current and previous month and saves them (≤ 2 writes)', async () => {
        const load = jest.spyOn(FirebaseService, 'loadMonthStats').mockResolvedValue({});
        const save = jest.spyOn(FirebaseService, 'saveMonthStats').mockResolvedValue();
        MoneyManager.snapshotsLoaded = false;
        MoneyManager.init('profit');
        await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
        expect(load).toHaveBeenCalledWith('2024-10', 40);
        expect(save).toHaveBeenCalledTimes(1);
        expect(save.mock.calls[0][0].map(d => d.month)).toEqual(['2026-09', '2026-10']);
    });

    test('bills from the cache only (#59): the shared month snapshots are rolled once the server confirmed them', async () => {
        const save = jest.spyOn(FirebaseService, 'saveMonthStats').mockResolvedValue();
        let confirm;
        jest.spyOn(FirebaseService, 'dataFreshness').mockReturnValue('cache');
        jest.spyOn(FirebaseService, 'whenServerConfirmed').mockReturnValue(new Promise(r => { confirm = r; }));
        await MoneyManager.rollSnapshots();
        await MoneyManager.rollSnapshots();
        expect(save).not.toHaveBeenCalled();
        expect(FirebaseService.whenServerConfirmed).toHaveBeenCalledTimes(1);
        FirebaseService.dataFreshness.mockReturnValue('server');
        confirm(true);
        for (let i = 0; i < 8; i++) await Promise.resolve();
        expect(save).toHaveBeenCalledTimes(1);
        expect(save.mock.calls[0][0].map(d => d.month)).toEqual(['2026-09', '2026-10']);
    });
});

describe('stale month snapshots (a bill of an older month changed after the snapshot was built)', () => {
    const input = { ...data, base: { state: {}, from: -Infinity } };
    const sep = { from: new Date(2026, 8, 1).getTime(), to: new Date(2026, 9, 1).getTime() };
    const built = (month) => ({ ...buildSnapshot(month, moneySummary(input, sep, { detail: true }), data, NOW), month });
    const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };

    test('a stale snapshot gives no figures, days or customers: every comparison from it is not known', () => {
        const doc = { ...built('2025-10'), stale: true, staleAt: 5 };
        expect(figuresFromSnapshot(built('2025-10'))).not.toBeNull();
        expect(figuresFromSnapshot(doc)).toBeNull();
        expect(partialFigures(doc, 31)).toBeNull();
        expect(snapshotCustomers(doc)).toBeNull();
        const b = monthBounds('2025-10');
        expect(rangeFigures({ '2025-10': doc }, b.from, b.to)).toBeNull();
        expect(rangeFigures({ '2025-10': doc }, b.from, b.from + 10 * 86400000)).toBeNull();
    });

    test('on screen: vs last year from a stale snapshot is left out with the rebuild hint; rebuilt it is a %', () => {
        const sepStart = new Date(2026, 8, 1).getTime();
        AppState.historyLoadedFrom = sepStart;
        jest.spyOn(FirebaseService, 'getStockCheckpointState').mockReturnValue({ state: {}, asOf: sepStart });
        const doc = built('2025-10');
        doc.days = { 3: { s: 500, p: 200 } };
        MoneyManager.snapshots = { '2025-10': { ...doc, stale: true, staleAt: 5 } };
        MoneyManager.init('profit');
        const text = (id) => document.getElementById(id).textContent;
        expect(text('moneyProfitCompare')).not.toContain('Oct 2025');
        expect(text('moneyBuildHistory')).toContain(t('ui.money.stale_hint'));
        expect(document.querySelector('#moneyBuildHistory button')).not.toBeNull();
        MoneyManager.snapshots = { '2025-10': doc };
        MoneyManager.render();
        expect(text('moneyProfitCompare')).toMatch(/ vs 1–21 Oct 2025$/);
        expect(text('moneyBuildHistory')).not.toContain(t('ui.money.stale_hint'));
    });

    test('M2: a snapshot built by an older version gives no figures; the owner gets one "Rebuild history ›" (a manager does not)', () => {
        const doc = { ...built('2025-10'), v: 3 };
        expect(figuresFromSnapshot(doc)).toBeNull();
        expect(partialFigures(doc, 31)).toBeNull();
        expect(snapshotCustomers(doc)).toBeNull();
        const sepStart = new Date(2026, 8, 1).getTime();
        AppState.historyLoadedFrom = sepStart;
        jest.spyOn(FirebaseService, 'getStockCheckpointState').mockReturnValue({ state: {}, asOf: sepStart });
        jest.spyOn(MoneyManager, 'writesSnapshots').mockReturnValue(true);
        doc.days = { 3: { s: 500, p: 200 } };
        MoneyManager.snapshots = { '2025-10': doc };
        MoneyManager.init('profit');
        expect(document.getElementById('moneyProfitCompare').textContent).not.toContain('Oct 2025');
        const button = document.querySelector('#moneyBuildHistory [data-rebuild-history]');
        expect(button.textContent).toBe(t('ui.money.rebuild_history'));
        expect(button.dataset.onclick).toBe('money.buildHistory()');
        AppState.userRole = 'manager';
        MoneyManager.render();
        expect(document.querySelector('#moneyBuildHistory [data-rebuild-history]')).toBeNull();
        AppState.userRole = 'owner';
    });

    test('a stale mark written on this phone shows at once ("aadhat:monthstale")', () => {
        const sepStart = new Date(2026, 8, 1).getTime();
        AppState.historyLoadedFrom = sepStart;
        jest.spyOn(FirebaseService, 'getStockCheckpointState').mockReturnValue({ state: {}, asOf: sepStart });
        const doc = built('2025-10');
        doc.days = { 3: { s: 500, p: 200 } };
        MoneyManager.snapshots = { '2025-10': doc };
        MoneyManager.staleSeen = {};
        MoneyManager.listenSnapshots();
        MoneyManager.init('profit');
        expect(document.getElementById('moneyProfitCompare').textContent).toMatch(/ vs 1–21 Oct 2025$/);
        window.dispatchEvent(new CustomEvent('aadhat:monthstale', { detail: { months: ['2025-10'], at: 77 } }));
        expect(MoneyManager.snapshots['2025-10']).toMatchObject({ stale: true, staleAt: 77, m: doc.m });
        expect(MoneyManager.staleSeen['2025-10']).toBe(NOW);
        expect(document.getElementById('moneyProfitCompare').textContent).not.toContain('Oct 2025');
    });

    test('rebuild: an older stale month is rebuilt from full history read after the mark was seen, clearing the flag', async () => {
        jest.spyOn(FirebaseService, 'saveMonthStats').mockResolvedValue();
        const rebuild = jest.spyOn(FirebaseService, 'rebuildMonthStat').mockImplementation(async (d) => ({ status: 'written', doc: d }));
        const fetchedAt = jest.spyOn(FirebaseService, 'getFullHistoryFetchedAt');
        const fresh = { v: SNAPSHOT_VERSION, builtAt: NOW };
        const setup = () => {
            MoneyManager.snapshots = { '2026-09': { ...fresh, month: '2026-09' }, '2026-10': { ...fresh, month: '2026-10' }, '2026-05': { month: '2026-05', stale: true, staleAt: 42 } };
            MoneyManager.staleSeen = { '2026-05': NOW - 1000 };
        };
        // History read before the mark was seen here: it may not hold the change, so no rebuild.
        setup();
        fetchedAt.mockReturnValue(NOW - 5000);
        await MoneyManager.rollSnapshots();
        expect(rebuild).not.toHaveBeenCalled();
        expect(MoneyManager.snapshots['2026-05'].stale).toBe(true);
        // Read after: rebuilt from the loaded bills (no bill reads), flag gone.
        fetchedAt.mockReturnValue(NOW - 500);
        await MoneyManager.rollSnapshots();
        expect(rebuild).toHaveBeenCalledTimes(1);
        const [doc, staleAt] = rebuild.mock.calls[0];
        expect(staleAt).toBe(42);
        expect(doc.month).toBe('2026-05');
        expect(doc.stale).toBeUndefined();
        const may = { from: new Date(2026, 4, 1).getTime(), to: new Date(2026, 5, 1).getTime() };
        expect(doc.m.M1).toBe(moneySummary(input, may).M1.total);
        expect(MoneyManager.snapshots['2026-05'].stale).toBeUndefined();
        expect(MoneyManager.staleSeen['2026-05']).toBeUndefined();
        // Marked again meanwhile on another phone: kept stale, seen again now.
        setup();
        rebuild.mockImplementation(async () => ({ status: 'newer', doc: { month: '2026-05', stale: true, staleAt: 43 } }));
        await MoneyManager.rollSnapshots();
        expect(MoneyManager.snapshots['2026-05']).toMatchObject({ stale: true, staleAt: 43 });
        expect(MoneyManager.staleSeen['2026-05']).toBe(NOW);
    });

    test('rebuild waits for full history: with only the recent window loaded the stale month stays', async () => {
        AppState.historyLoadedFrom = new Date(2026, 8, 1).getTime();
        const rebuild = jest.spyOn(FirebaseService, 'rebuildMonthStat');
        jest.spyOn(FirebaseService, 'getFullHistoryFetchedAt').mockReturnValue(NOW);
        MoneyManager.snapshots = { '2026-05': { month: '2026-05', stale: true, staleAt: 42 } };
        MoneyManager.staleSeen = { '2026-05': NOW - 1000 };
        expect(await MoneyManager.rebuildStale(NOW)).toBe(0);
        expect(rebuild).not.toHaveBeenCalled();
    });

    /** A March and a May sale, so Build month history has older months to write (on the in-memory Firestore). */
    const withOlderMonths = () => {
        AppState.salesHistory.push({ ...copy(FIX.wholesaleSales[0]), id: 'wMar', date: '2026-03-10T12:00:00' },
            { ...copy(FIX.wholesaleSales[0]), id: 'wMay', date: '2026-05-10T12:00:00' });
        const fake = createFakeFirestore();
        const before = global.firebase;
        global.firebase = fake.firebase;
        return { fake, restore: () => { global.firebase = before; } };
    };
    const build = async () => {
        MoneyManager.building = false;
        window.FirebaseService = FirebaseService;
        try {
            await MoneyManager.buildHistory();
        } finally {
            delete window.FirebaseService;
        }
        await flush();
    };

    test('Build month history never overwrites a stale mark another phone set after this one loaded the snapshots', async () => {
        const { fake, restore } = withOlderMonths();
        try {
            let fetched = NOW - 5000;
            jest.spyOn(FirebaseService, 'getFullHistoryFetchedAt').mockImplementation(() => fetched);
            const refresh = jest.spyOn(FirebaseService, 'refreshOnDemandHistory').mockImplementation(async () => { fetched = Date.now(); return true; });
            // This phone loaded a good March; another phone then edits a March bill and marks it.
            const march = { ...built('2026-03'), month: '2026-03' };
            MoneyManager.snapshots = { '2026-03': march };
            MoneyManager.staleSeen = {};
            fake.seed('monthStats', [{ id: '2026-03', ...march, stale: true, staleAt: 99 }]);
            await build();
            expect(refresh).not.toHaveBeenCalled();
            expect(fake.raw('monthStats').get('2026-03')).toEqual({ ...march, stale: true, staleAt: 99 });
            expect(fake.raw('monthStats').get('2026-05').stale).toBeUndefined();
            expect(fake.raw('monthStats').get('2026-10').month).toBe('2026-10');
            expect(MoneyManager.snapshots['2026-03']).toMatchObject({ stale: true, staleAt: 99 });
            expect(MoneyManager.staleSeen['2026-03']).toBe(NOW);
            // Seen now: the next build reads the bills again, then rebuilds March over that mark.
            jest.setSystemTime(new Date(NOW + 60000));
            await build();
            expect(refresh).toHaveBeenCalledTimes(1);
            expect(fake.raw('monthStats').get('2026-03').stale).toBeUndefined();
            expect(fake.raw('monthStats').get('2026-03').builtAt).toBe(NOW + 60000);
            expect(MoneyManager.snapshots['2026-03'].stale).toBeUndefined();
            expect(MoneyManager.staleSeen['2026-03']).toBeUndefined();
        } finally {
            restore();
        }
    });

    test('Build month history: a mark this phone saw and re-read the bills for is replaced; one set meanwhile is kept', async () => {
        const { fake, restore } = withOlderMonths();
        try {
            jest.spyOn(FirebaseService, 'getFullHistoryFetchedAt').mockReturnValue(NOW - 500);
            MoneyManager.snapshots = { '2026-05': { month: '2026-05', stale: true, staleAt: 42 }, '2026-03': { month: '2026-03', stale: true, staleAt: 7 } };
            MoneyManager.staleSeen = { '2026-05': NOW - 1000, '2026-03': NOW - 1000 };
            fake.seed('monthStats', [{ id: '2026-05', month: '2026-05', stale: true, staleAt: 42 }, { id: '2026-03', month: '2026-03', stale: true, staleAt: 8 }]);
            await build();
            expect(fake.raw('monthStats').get('2026-05').stale).toBeUndefined();
            expect(fake.raw('monthStats').get('2026-03')).toEqual({ month: '2026-03', stale: true, staleAt: 8 });
            expect(MoneyManager.snapshots['2026-03'].staleAt).toBe(8);
            expect(MoneyManager.staleSeen['2026-03']).toBe(NOW);
        } finally {
            restore();
        }
    });
});
describe('shared period', () => {
    test('contextMonth', () => {
        const now = new Date(2026, 9, 21);
        expect(contextMonth('this-month', now)).toBe('2026-10');
        expect(contextMonth('last-month', now)).toBe('2025-09'.replace('2025', '2026'));
        expect(contextMonth('month:2025-03', now)).toBe('2025-03');
    });

    test('barsSvg draws one bar per value and a faint last-year line', () => {
        const svg = barsSvg([1, -2, NaN, 4], { faint: [1, 1, 1, 1] });
        expect((svg.match(/<rect/g) || []).length).toBe(3);
        expect(svg).toContain('polyline');
    });

    test('barsSvg stretches only the last-year line, so the month labels keep their shape', () => {
        const box = document.createElement('div');
        box.innerHTML = barsSvg([1, 2], { faint: [1, 2], labels: [{ key: '2026-09', tick: 'Sep' }, { key: '2026-10', tick: 'Oct' }] });
        const outer = box.firstElementChild;
        expect(outer.getAttribute('viewBox')).toBeNull();
        expect(outer.getAttribute('preserveAspectRatio')).toBeNull();
        const stretched = outer.querySelector('svg');
        expect(stretched.getAttribute('preserveAspectRatio')).toBe('none');
        expect(stretched.querySelector('polyline')).not.toBeNull();
        expect([...outer.querySelectorAll('text')].map(el => el.parentNode)).toEqual([outer, outer]);
        expect([...outer.querySelectorAll('rect')].map(el => el.parentNode)).toEqual([outer, outer]);
    });
});

describe('what each role sees (Roles & access)', () => {
    const asMember = (perms) => {
        AppState.userRole = 'staff';
        AppState.settings = { roleAccess: { staff: { finance: true, profit: true, personalExpenses: true, personalExpensesChosen: true, stockValue: true, ...perms } } };
    };
    const spendText = () => document.getElementById('moneySpendTakeaway').textContent;
    const w = () => O.metrics(data, OCT);
    const amount = (v) => `₹${formatAmount(Math.abs(v))}`;

    test('owner: the spending takeaway says what went to personal use and what stays of the profit', () => {
        MoneyManager.init('spending');
        const taken = w().M9_withdrawals + w().M8_personalExpenses;
        expect(spendText()).toContain(t('ui.tk.loss_taken', { taken: formatAmount(taken), loss: formatAmount(Math.abs(Math.round(w().M10_kept + taken))) }));
    });
    test('without profit: personal use only, nothing about the profit', () => {
        asMember({ profit: false });
        MoneyManager.init('spending');
        expect(spendText()).toContain(t('ui.tk.taken', { taken: formatAmount(w().M9_withdrawals + w().M8_personalExpenses) }));
        expect(spendText()).not.toMatch(/profit/i);
        expect(spendText()).not.toContain(amount(w().M10_kept));
    });
    test('without personal expenses: no personal use and no profit in the sentence', () => {
        asMember({ personalExpenses: false });
        MoneyManager.init('spending');
        expect(spendText()).not.toMatch(/personal|profit/i);
        expect(spendText()).not.toContain(amount(w().M9_withdrawals + w().M8_personalExpenses));
        expect(spendText()).not.toContain(amount(w().M10_kept));
    });
    test('without either: only the business expenses sentences', () => {
        asMember({ profit: false, personalExpenses: false });
        MoneyManager.init('spending');
        // M19 above the nudge (Q7, #111) and the category sentence
        // Behind the ⓘ of By category (owner 8 Dec: no sentences above the categories)
        expect(document.querySelector('#moneySpendTakeaway .info-tip')).not.toBeNull();
        expect(document.querySelectorAll('#moneySpendTakeaway p').length).toBe(0);
        expect(spendText()).toMatch(/for every ₹100 of sales/);
        expect(spendText()).not.toMatch(/personal|profit/i);
    });
    test('no sentences about money in and out on the page (D-050); without profit, no profit row in the table', () => {
        MoneyManager.init('cash');
        expect(document.getElementById('moneyCashTakeaway')).toBeNull();
        expect(document.getElementById('moneyCash').textContent).not.toMatch(/Biggest|Tap a day/);
        asMember({ profit: false });
        MoneyManager.render();
        // Without profit: the Profit by month card is hidden by its data-perm; In & out (its tab, headline and charts) has none
        expect(document.getElementById('moneyProfitChart').closest('[data-perm="profit"]')).not.toBeNull();
        for (const id of ['moneySalesChart', 'moneyNetCash', 'moneyOutChart', 'moneyCash']) expect(document.getElementById(id).closest('[data-perm]')).toBeNull();
        expect(document.querySelector('[data-money-section="inout"]').closest('[data-perm]')).toBeNull();
        expect(document.getElementById('moneySalesChart').hidden).toBe(false);
        expect(shown('moneyNetCash')).not.toBeNaN();
        // The profit headline (and its tap) is hidden: the working's rows without the profit switch stay shown
        MoneyManager.setSection('profit');
        expect(document.getElementById('moneyLadder').hidden).toBe(false);
        expect(document.getElementById('moneyLabourCut').closest('[data-perm]')).toBeNull();
    });
    test('Out | In keeps the last choice for the visit (D-065)', () => {
        MoneyManager.init('inout');
        MoneyManager.setView('flow', 'in');
        MoneyManager.render();
        expect(document.getElementById('moneyInChart').hidden).toBe(false);
        expect(document.getElementById('moneyOutChart').hidden).toBe(true);
        MoneyManager.views = { flow: 'out' };
    });
    test('Worth without stock value: no stock row (S4), no net worth (M15)', async () => {
        jest.spyOn(FirebaseService, 'loadCashSessionsBetween').mockResolvedValue([]);
        asMember({ stockValue: false });
        MoneyManager.drawerCache = null;
        MoneyManager.init('worth');
        await Promise.resolve();
        const refs = [...document.querySelectorAll('#moneyWorthTerms [data-metric-ref]')].map(el => el.dataset.metricRef);
        expect(refs).not.toContain('S4');
        expect(refs).not.toContain('M15');
        expect(refs).toEqual(expect.arrayContaining(['O4', 'O3']));
        expect(document.getElementById('moneyWorthValue').textContent).toBe('—');
        expect(document.getElementById('moneyWorthTakeaway').textContent).toBe('');
        AppState.settings = { roleAccess: { staff: { finance: true, stockValue: true, purchaseRates: true } } };
        MoneyManager.render();
        const again = [...document.querySelectorAll('#moneyWorthTerms [data-metric-ref]')].map(el => el.dataset.metricRef);
        expect(again).toEqual(expect.arrayContaining(['S4']));
        expect(document.getElementById('moneyWorthValue').textContent).not.toBe('—');
    });
});

describe('recurring bills (RB-12) and worker pay (WP-12) count in M4 through their expenses; no add-on lines', () => {
    test('a payment counts once in M4 and its "Bills" / "Salaries" rows (en + hi), through its expense only', () => {
        MoneyManager.init('spending');
        const before = MoneyManager.lastSummary.M4.total;
        AppState.expensesHistory.push(
            { id: 'RB1', date: '2026-10-21', day: '2026-10-21', amount: 1240, category: 'business', type: 'Bills', paymentMode: 'cash', recurringBillId: 'b1', recurringPayId: 'p1' },
            { id: 'WP1', date: '2026-10-21', day: '2026-10-21', amount: 6000, category: 'business', type: 'Salaries', personName: 'Ramu', paymentMode: 'online', workerId: 'w1', workerPayId: 'e1' });
        MoneyManager.summaryCache = { sig: null, map: new Map(), computed: 0 };
        MoneyManager.init('spending');
        const m = MoneyManager.lastSummary;
        expect(m.M4.total).toBe(before + 7240);
        expect(m.M4.byCategory.find(c => c.category === 'Bills').total).toBe(1240);
        expect(m.M4.byCategory.find(c => c.category === 'Salaries').total).toBe(6000);
        expect(document.getElementById('moneyCategories').textContent).toContain('Bills');
        expect(document.getElementById('moneyCategories').textContent).toContain('Salaries');
        expect(document.getElementById('money').innerHTML).not.toMatch(/moneyLinked/);
        setLang('hi');
        MoneyManager.init('spending');
        expect(document.getElementById('moneyCategories').textContent).toContain('बिल');
        expect(document.getElementById('moneyCategories').textContent).toContain('वेतन');
        setLang('en');
    });
});

describe('labour on Money › Labour, one line in the profit ladder (T-LAB-1, T-LAB-2 for the period)', () => {
    let unexplainedValuesOf;
    beforeAll(async () => {
        const { unexplainedValues } = await import('../utils/metric-registry.js');
        unexplainedValuesOf = (id) => unexplainedValues(document.getElementById(id));
    });
    test('deducted = M7 and to pay = each day\'s deducted + light packages × rate, with the more / less line', () => {
        AppState.settings = { laborRate: 6, labourPackageKg: 35 };
        MoneyManager.init('spending');
        const w = O.metrics(data, OCT);
        // M7 once, in the profit ladder (D-038); Spending has no labour row (owner review F5)
        expect(shown('moneyLabourCut')).toBe(rupee(w.M7_labour));
        expect(document.querySelector('#moneySpending [data-metric-ref="M7"]')).toBeNull();
        expect(document.querySelectorAll('#moneySpending [data-metric="M18"], #moneySpending [data-metric="M20"]')).toHaveLength(0);
        MoneyManager.setSection('labour');
        expect(shown('lhDeducted')).toBe(rupee(w.M7_labour));
        // each day's T-LAB-2 (D-108: deducted + light packets of the ticked bills ÷ package weight), summed
        const dayAt = new Map();
        FIX.purchases.filter(b => !O.isOpening(b)).forEach(b => {
            const t = O.timeOf(b.timestamp ?? b.date);
            if (t >= OCT[0] && t < OCT[1]) dayAt.set(new Date(t).toDateString(), t);
        });
        const toPay = [...dayAt.values()].reduce((a, t) => a + O.labourDay({ purchases: FIX.purchases }, t, AppState.settings).T_LAB_2_toPay, 0);
        expect(shown('lhEst')).toBe(toPay);
        expect(document.getElementById('moneyLabourCalc').textContent).toMatch(/35 kg/);
        expect(document.getElementById('moneyLabourDiff').textContent).toMatch(toPay > w.M7_labour ? /more than deducted/ : /less than deducted|matches/);
        expect(document.querySelector('#moneyProfit [data-metric="M7"]')).toBeNull();
        expect(unexplainedValuesOf('money')).toEqual([]);
    });

    test('paid to labourers (M20) and paid − deducted (M21): the period\'s business Labour expenses only; en + hi; Sep after stepping back', () => {
        AppState.settings = { laborRate: 6, labourPackageKg: 35 };
        AppState.expensesHistory.push(
            { id: 'L1', date: '2026-10-21', amount: 300, category: 'business', type: 'Labor' },
            { id: 'L2', date: '2026-10-02', amount: 50, category: 'business', type: 'labour charges' },
            { id: 'L3', date: '2026-10-21', amount: 70, category: 'personal', type: 'Labour' },
            { id: 'L4', date: '2026-10-21', amount: 90, category: 'business', type: 'Labour', voided: true },
            { id: 'L5', date: '2026-09-10', amount: 40, category: 'business', type: 'मजदूरी' });
        MoneyManager.init('labour');
        const text = (id) => document.getElementById(id).textContent;
        const M7 = O.metrics(data, OCT).M7_labour;
        expect(shown('lhPaid')).toBe(350);
        expect(text('moneyLabourPaidCount')).toBe('(2 expenses)');
        expect(text('moneyLabourPaidDiff')).toBe(`₹${350 - M7} more paid than labour in (deducted + collected)`);
        setLang('hi');
        try {
            MoneyManager.render();
            expect(text('moneyLabourPaidDiff')).toBe(`आई मज़दूरी (काटी गई + ग्राहक से) से ₹${350 - M7} ज़्यादा दिया`);
        } finally {
            setLang('en');
        }
        MoneyManager.step(-1);
        expect(shown('lhPaid')).toBe(40);
        expect(text('moneyLabourPaidCount')).toBe('(1 expense)');
    });

    test('an old bill with only `labour` gives the same M7 in the profit ladder, its breakdown, the snapshot, items and parties', async () => {
        const { purchaseItems, partySummary } = await import('../utils/business-metrics.js');
        AppState.purchaseHistory = AppState.purchaseHistory.map(b => {
            if (b.id !== 'p3') return b;
            const { laborCharges, ...old } = b;
            return { ...old, labour: laborCharges };
        });
        const open = jest.spyOn(FinanceBreakdownSheet, 'open').mockImplementation(() => {});
        MoneyManager.init('spending');
        expect(shown('moneyLabourCut')).toBe(6);
        MoneyManager.setSection('labour');
        document.querySelector('#moneyLabourHistory [data-breakdown="labour"]').click();
        const fin = open.mock.calls[0][1].getSummary();
        expect(fin.purchases.labour).toBe(6);
        expect(fin.detail.labour.reduce((a, r) => a + r.amount, 0)).toBe(6);
        const src = { ...data, purchases: AppState.purchaseHistory };
        const m = moneySummary({ ...src, base: { state: {}, from: -Infinity } }, { from: OCT[0], to: OCT[1] });
        expect(m.M7).toBe(6);
        expect(figuresFromSnapshot(buildSnapshot('2026-10', m, src, NOW)).M7).toBe(6);
        const range = { from: OCT[0], to: OCT[1] };
        expect(purchaseItems(src.purchases, src.items, range).reduce((a, r) => a + r.labour, 0)).toBe(6);
        expect(partySummary(src, 'purchases', range).reduce((a, r) => a + r.labour, 0)).toBe(6);
    });
});

describe('render cost', () => {
    test('a tab switch reuses the summaries; Profit\'s and Spending\'s month charts share the month summaries (D-065)', () => {
        MoneyManager.init('worth');
        const onWorth = MoneyManager.summaryCache.computed;
        MoneyManager.setSection('spending');
        const onSpending = MoneyManager.summaryCache.computed;
        expect(onSpending).toBeGreaterThan(onWorth);
        MoneyManager.setSection('profit');
        const afterProfit = MoneyManager.summaryCache.computed;
        expect(afterProfit).toBe(onSpending);
        ['cash', 'spending', 'worth', 'profit', 'cash', 'profit'].forEach(s => MoneyManager.setSection(s));
        expect(MoneyManager.summaryCache.computed).toBe(afterProfit);
        AppState.dataVersion = (AppState.dataVersion || 0) + 1;
        MoneyManager.setSection('spending');
        expect(MoneyManager.summaryCache.computed).toBeGreaterThan(afterProfit);
    });
});
describe('Money calc helpers (M14 per day, M15 accounts)', () => {
    test('netMoneyByDay: in − out of each local day, to the paise, in key order', () => {
        const t = (d, h) => new Date(2028, 1, d, h).getTime();
        const detail = {
            receivedAtSale: [{ t: t(28, 10), amount: 100.25 }, { t: t(29, 23), amount: 50 }],
            dueReceived: [{ t: t(29, 0), amount: '20' }, { t: NaN, amount: 999 }],
            paidAtPurchase: [{ t: t(28, 11), amount: 30 }],
            duePaid: [{ t: t(29, 9), amount: 5 }],
            business: [{ t: t(1, 9), amount: 7 }],
            personal: [{ t: t(29, 9), amount: 'x' }]
        };
        expect(netMoneyByDay(detail, ['2028-02-01', '2028-02-28', '2028-02-29', '2028-03-01'])).toEqual([-7, 70.25, 65, 0]);
        expect(netMoneyByDay(undefined, ['2028-02-01'])).toEqual([0]);
    });

    test('accountsTotal: assets − liabilities, unreadable balances count 0', () => {
        expect(accountsTotal([{ balance: 12345.678, type: 'asset' }, { balance: 5000.5, type: 'liability' }, { balance: 'x' }])).toBe(7345.18);
        expect(accountsTotal(null)).toBe(0);
    });
});

describe('Money › Worth shared accounts (#74, settings/accounts)', () => {
    const flush = async () => { for (let i = 0; i < 6; i += 1) await Promise.resolve(); };
    const openWorth = async () => {
        jest.spyOn(FirebaseService, 'loadCashSessionsBetween').mockResolvedValue([]);
        MoneyManager.drawerCache = null;
        MoneyManager.init('worth');
        await flush();
    };
    const accountsRow = () => [...document.querySelectorAll('#moneyWorthTerms .ins-line')].find(el => el.querySelector('[data-input]'));
    afterEach(() => localStorage.removeItem('financeCustomAccounts'));

    test('until the shared accounts load, their term and net worth say "—"; then the shared values count', async () => {
        let resolve;
        FirebaseService.loadWorthAccounts.mockReturnValue(new Promise(r => { resolve = r; }));
        jest.spyOn(FirebaseService, 'loadCashSessionsBetween').mockResolvedValue([]);
        MoneyManager.init('worth');
        expect(accountsRow().querySelector('[data-input]').textContent).toBe('—');
        expect(document.getElementById('moneyWorthValue').textContent).toBe('—');
        expect(document.getElementById('moneyAccounts').textContent).toBe(t('ui.money.accounts_loading'));
        resolve({ x: { name: 'Bank', balance: 2500, type: 'asset' } });
        await flush();
        const dues = O.dueTotals(data);
        expect(shown('moneyWorthValue')).toBe(rupee(O.stockReplay(data).closing + dues.receivable + 2500 - dues.payable));
    });

    test('a load that fails says so, and net worth stays "—" (never a total without the accounts)', async () => {
        FirebaseService.loadWorthAccounts.mockRejectedValue(new Error('offline'));
        await openWorth();
        expect(document.getElementById('moneyAccounts').textContent).toBe(t('ui.money.accounts_not_loaded'));
        expect(document.getElementById('moneyWorthValue').textContent).toBe('—');
        expect(document.getElementById('moneyAccForm').hidden).toBe(true);
    });

    test('this phone\'s old accounts are not counted; each Money open reads the shared doc again', async () => {
        localStorage.setItem('financeCustomAccounts', JSON.stringify([{ name: 'Phone bank', balance: 9999, type: 'asset' }]));
        FirebaseService.loadWorthAccounts.mockResolvedValue({ a1: { name: 'Bank', balance: 100, type: 'asset' } });
        await openWorth();
        expect(MoneyManager.accountsTotal()).toBe(100);
        FirebaseService.loadWorthAccounts.mockResolvedValue({ a1: { name: 'Bank', balance: 300, type: 'asset' } });
        await openWorth();
        expect(FirebaseService.loadWorthAccounts).toHaveBeenCalledTimes(2);
        expect(MoneyManager.accountsTotal()).toBe(300);
    });

    test('the owner saves an account in whole rupees for all phones; a name saved again opens its history (D-103), never writes over it', async () => {
        const save = jest.spyOn(FirebaseService, 'saveWorthAccount').mockResolvedValue();
        await openWorth();
        // F16: the form is behind "＋ Add account"
        expect(document.getElementById('moneyAccForm').hidden).toBe(true);
        expect(document.getElementById('moneyAccAdd').hidden).toBe(false);
        MoneyManager.toggleAccountForm();
        expect(document.getElementById('moneyAccForm').hidden).toBe(false);
        expect(document.getElementById('moneyAccDate').value).toBe(TODAY);
        document.getElementById('moneyAccName').value = ' Bank ';
        document.getElementById('moneyAccBalance').value = '1234.6';
        MoneyManager.saveAccount();
        expect(save).toHaveBeenCalledWith(accountId('Bank'), { name: 'Bank', balance: 1235, type: 'asset', asOf: TODAY });
        expect(document.getElementById('moneyAccForm').hidden).toBe(true);
        expect(MoneyManager.accountsTotal()).toBe(1235);
        const open = jest.spyOn(MoneyManager, 'openAccount').mockImplementation(() => Promise.resolve(true));
        document.getElementById('moneyAccName').value = 'bank';
        document.getElementById('moneyAccBalance').value = '500';
        document.getElementById('moneyAccType').value = 'liability';
        MoneyManager.saveAccount();
        expect(save).toHaveBeenCalledTimes(1);
        expect(open).toHaveBeenCalledWith(accountId('Bank'));
        expect(MoneyManager.accountsTotal()).toBe(1235);
        document.getElementById('moneyAccName').value = 'Cash box';
        document.getElementById('moneyAccBalance').value = '-5';
        MoneyManager.saveAccount();
        expect(save).toHaveBeenCalledTimes(1);
    });

    test('a refused save shows a failure (never "Saved") and reloads the shared list', async () => {
        const toast = jest.spyOn(require('../ui/ui-manager.js').UIManager, 'showToast').mockImplementation(() => {});
        jest.spyOn(FirebaseService, 'saveWorthAccount').mockRejectedValue(new Error('permission-denied'));
        await openWorth();
        document.getElementById('moneyAccName').value = 'Bank';
        document.getElementById('moneyAccBalance').value = '10';
        MoneyManager.saveAccount();
        await flush();
        expect(toast).toHaveBeenCalledWith(t('msg.money.accounts_not_saved'), 'error');
        expect(FirebaseService.loadWorthAccounts).toHaveBeenCalledTimes(2);
        expect(MoneyManager.accountsTotal()).toBe(0);
    });

    test('remove: by the account\'s id', async () => {
        const remove = jest.spyOn(FirebaseService, 'removeWorthAccount').mockResolvedValue();
        FirebaseService.loadWorthAccounts.mockResolvedValue({ a1: { name: 'Bank', balance: 100, type: 'asset' }, a2: { name: 'Loan', balance: 40, type: 'liability' } });
        await openWorth();
        expect(MoneyManager.accountsTotal()).toBe(60);
        expect(document.querySelector('#moneyAccounts [data-onclick*="openAccount(\'a2\')"]')).not.toBeNull();
        MoneyManager.editAccount('a2');
        expect(document.getElementById('moneyAccRemove').hidden).toBe(false);
        expect(document.getElementById('moneyAccName').value).toBe('Loan');
        MoneyManager.removeAccount();
        expect(remove).toHaveBeenCalledWith('a2');
        expect(MoneyManager.accountsTotal()).toBe(100);
    });

    test('a member with Money on: no read of bank balances, M15 without them and a note saying so; a manager with Money sees them', async () => {
        FirebaseService.loadWorthAccounts.mockResolvedValue({ a1: { name: 'Bank', balance: 100, type: 'asset' } });
        AppState.userRole = 'staff';
        AppState.settings = { roleAccess: { staff: { finance: true, stockValue: true, purchaseRates: true } } };
        await openWorth();
        expect(FirebaseService.loadWorthAccounts).not.toHaveBeenCalled();
        const note = t('ui.money.accounts_owner_manager');
        expect(document.getElementById('moneyAccounts').textContent).toBe(note);
        expect(document.getElementById('moneyWorthTerms').textContent).toContain(note);
        expect(document.querySelector('#moneyWorthTerms [data-input]')).toBeNull();
        const dues = O.dueTotals(data);
        expect(shown('moneyWorthValue')).toBe(rupee(O.stockReplay(data).closing + dues.receivable - dues.payable));
        expect(document.getElementById('moneyWorthTakeaway').textContent).not.toBe(t('ui.tk.worth_accounts_unknown'));
        expect(document.getElementById('moneyAccForm').hidden).toBe(true);
        const save = jest.spyOn(FirebaseService, 'saveWorthAccount').mockResolvedValue();
        MoneyManager.saveAccount();
        expect(save).not.toHaveBeenCalled();
        AppState.userRole = 'manager';
        AppState.settings = {};
        MoneyManager.render();
        await flush();
        expect(FirebaseService.loadWorthAccounts).toHaveBeenCalledTimes(1);
        expect(document.getElementById('moneyAccounts').textContent).toMatch(/Bank/);
        expect(document.getElementById('moneyAccAdd').hidden).toBe(false);
        AppState.settings = { roleAccess: { manager: { finance: false } } };
        MoneyManager.render();
        expect(document.getElementById('moneyAccForm').hidden).toBe(true);
    });

    test('migration: the owner gets one tap to use this phone\'s accounts for all phones while the shared list is empty', async () => {
        localStorage.setItem('financeCustomAccounts', JSON.stringify([
            { name: 'Bank', balance: 2500.4, type: 'asset' }, { name: 'Loan', balance: 1000, type: 'liability' }, { name: '', balance: 5 }
        ]));
        const move = jest.spyOn(FirebaseService, 'useAccountsForAllPhones').mockResolvedValue(true);
        await openWorth();
        expect(document.getElementById('moneyAccountsMove').hidden).toBe(false);
        expect(document.getElementById('moneyAccountsMoveText').textContent).toBe(t('ui.money.accounts_on_phone', { n: 2 }));
        FirebaseService.loadWorthAccounts.mockResolvedValue({ [accountId('Bank')]: { name: 'Bank', balance: 2500, type: 'asset' } });
        await MoneyManager.useThisPhonesAccounts();
        expect(move).toHaveBeenCalledWith({
            [accountId('Bank')]: { name: 'Bank', balance: 2500, type: 'asset' },
            [accountId('Loan')]: { name: 'Loan', balance: 1000, type: 'liability' }
        });
        // the nameless one can't be moved and stays on the phone
        expect(JSON.parse(localStorage.getItem('financeCustomAccounts'))).toEqual([{ name: '', balance: 5 }]);
        expect(document.getElementById('moneyAccountsMove').hidden).toBe(true);
    });

    test('migration is not offered once the shared list has accounts, nor to managers', async () => {
        localStorage.setItem('financeCustomAccounts', JSON.stringify([{ name: 'Bank', balance: 1, type: 'asset' }]));
        FirebaseService.loadWorthAccounts.mockResolvedValue({ a1: { name: 'Other', balance: 5, type: 'asset' } });
        await openWorth();
        expect(document.getElementById('moneyAccountsMove').hidden).toBe(true);
        FirebaseService.loadWorthAccounts.mockResolvedValue({});
        AppState.userRole = 'manager';
        await openWorth();
        expect(document.getElementById('moneyAccountsMove').hidden).toBe(true);
    });

    test('migration keeps the accounts it could not move on the phone and says how many', async () => {
        const toast = jest.spyOn(require('../ui/ui-manager.js').UIManager, 'showToast').mockImplementation(() => {});
        localStorage.setItem('financeCustomAccounts', JSON.stringify([{ name: 'Bank', balance: 1, type: 'asset' }, { name: 'Odd', balance: 'x' }]));
        jest.spyOn(FirebaseService, 'useAccountsForAllPhones').mockResolvedValue(true);
        await openWorth();
        await MoneyManager.useThisPhonesAccounts();
        expect(JSON.parse(localStorage.getItem('financeCustomAccounts'))).toEqual([{ name: 'Odd', balance: 'x' }]);
        expect(toast).toHaveBeenCalledWith(t('msg.money.accounts_moved_some_one', { n: 1 }), 'warning');
    });

    test('Money opened again after a failed load reads again; a refresh never undoes a save made meanwhile', async () => {
        FirebaseService.loadWorthAccounts.mockRejectedValueOnce(new Error('offline'));
        await openWorth();
        expect(MoneyManager.sharedAccounts.state).toBe('error');
        FirebaseService.loadWorthAccounts.mockResolvedValue({ a1: { name: 'Bank', balance: 5, type: 'asset' } });
        await openWorth();
        expect(MoneyManager.accountsTotal()).toBe(5);
        let resolve;
        FirebaseService.loadWorthAccounts.mockReturnValue(new Promise(r => { resolve = r; }));
        jest.spyOn(FirebaseService, 'saveWorthAccount').mockResolvedValue();
        jest.spyOn(FirebaseService, 'loadCashSessionsBetween').mockResolvedValue([]);
        MoneyManager.init('worth');
        expect(document.getElementById('moneyAccAdd').hidden).toBe(false);
        document.getElementById('moneyAccName').value = 'Cash box';
        document.getElementById('moneyAccBalance').value = '20';
        MoneyManager.saveAccount();
        resolve({ a1: { name: 'Bank', balance: 5, type: 'asset' } });
        await flush();
        expect(MoneyManager.accountsTotal()).toBe(25);
    });

    test('saving an account unchanged writes nothing', async () => {
        FirebaseService.loadWorthAccounts.mockResolvedValue({ [accountId('Bank')]: { name: 'Bank', balance: 5, type: 'asset', asOf: TODAY } });
        const save = jest.spyOn(FirebaseService, 'saveWorthAccount').mockResolvedValue();
        await openWorth();
        document.getElementById('moneyAccName').value = 'Bank';
        document.getElementById('moneyAccBalance').value = '5';
        MoneyManager.saveAccount();
        expect(save).not.toHaveBeenCalled();
    });

    test('F1: each balance shows its "as of" day; one over 7 days old (or undated) gets a closed nudge', async () => {
        const daysAgo = (n) => toLocalISODate(new Date(new Date(NOW).getFullYear(), new Date(NOW).getMonth(), new Date(NOW).getDate() - n));
        FirebaseService.loadWorthAccounts.mockResolvedValue({ a1: { name: 'Bank', balance: 100, type: 'asset', asOf: daysAgo(7), have: true } });
        await openWorth();
        const meta = () => document.querySelector('#moneyAccounts [data-acc-asof]');
        expect(meta().textContent).toBe(t('ui.money.acc_as_of', { day: formatDay(new Date(daysAgo(7) + 'T00:00:00'), { year: false }) }));
        expect(document.getElementById('moneyAccountsNudge').innerHTML).toBe('');
        FirebaseService.loadWorthAccounts.mockResolvedValue({ a1: { name: 'Bank', balance: 100, type: 'asset', asOf: daysAgo(8), have: true } });
        await openWorth();
        const nudge = document.querySelector('#moneyAccountsNudge [data-warning="money-accounts-old"]');
        expect(nudge.textContent).toContain(tn('ui.money.acc_old', 1, { days: 8 }));
        expect(nudge.querySelector('.disclosure-body').hidden).toBe(true);
        FirebaseService.loadWorthAccounts.mockResolvedValue({ a1: { name: 'Bank', balance: 100, type: 'asset', have: true } });
        await openWorth();
        expect(meta().textContent).toBe(t('ui.money.acc_no_date'));
        expect(document.getElementById('moneyAccountsNudge').textContent).toContain(tn('ui.money.acc_old_undated', 1));
    });

    test('F1: tapping an account opens the form with today\'s date; saving the same balance today renews its "as of"', async () => {
        const save = jest.spyOn(FirebaseService, 'saveWorthAccount').mockResolvedValue();
        FirebaseService.loadWorthAccounts.mockResolvedValue({ [accountId('Bank')]: { name: 'Bank', balance: 100, type: 'asset', asOf: '2026-01-01' } });
        await openWorth();
        MoneyManager.editAccount(accountId('Bank'));
        expect(document.getElementById('moneyAccForm').hidden).toBe(false);
        expect(document.getElementById('moneyAccBalance').value).toBe('100');
        MoneyManager.saveAccount();
        expect(save).toHaveBeenCalledWith(accountId('Bank'), { name: 'Bank', balance: 100, type: 'asset', asOf: TODAY });
        expect(document.getElementById('moneyAccountsNudge').innerHTML).toBe('');
    });

    test('F1: renaming an account in its form replaces it in one write (the old name goes in it, nothing counts twice)', async () => {
        const move = jest.spyOn(FirebaseService, 'moveWorthAccount').mockResolvedValue();
        const save = jest.spyOn(FirebaseService, 'saveWorthAccount').mockResolvedValue();
        FirebaseService.loadWorthAccounts.mockResolvedValue({ [accountId('Bank')]: { name: 'Bank', balance: 100, type: 'asset', asOf: TODAY } });
        await openWorth();
        MoneyManager.editAccount(accountId('Bank'));
        document.getElementById('moneyAccName').value = 'SBI';
        MoneyManager.saveAccount();
        expect(move).toHaveBeenCalledWith({ from: accountId('Bank'), to: accountId('SBI'), entry: { name: 'SBI', balance: 100, type: 'asset', asOf: TODAY } });
        expect(save).not.toHaveBeenCalled();
        expect(MoneyManager.accountsTotal()).toBe(100);
    });

    test('F1: renaming an account to another account\'s name is refused (neither is lost)', async () => {
        const toast = jest.spyOn(require('../ui/ui-manager.js').UIManager, 'showToast').mockImplementation(() => {});
        const save = jest.spyOn(FirebaseService, 'saveWorthAccount').mockResolvedValue();
        FirebaseService.loadWorthAccounts.mockResolvedValue({
            [accountId('Bank')]: { name: 'Bank', balance: 100, type: 'asset', asOf: TODAY }, [accountId('SBI')]: { name: 'SBI', balance: 7, type: 'asset', asOf: TODAY }
        });
        await openWorth();
        MoneyManager.editAccount(accountId('Bank'));
        document.getElementById('moneyAccName').value = 'sbi';
        MoneyManager.saveAccount();
        expect(save).not.toHaveBeenCalled();
        expect(toast).toHaveBeenCalledWith(t('msg.money.account_exists'), 'error');
        expect(MoneyManager.accountsTotal()).toBe(107);
    });

    test('F1: the open drawer counts as closed when the loaded list says it was closed (another phone)', async () => {
        const closed = { id: 'c2', date: TODAY, signedOut: true, counted: true, closingBalance: 700 };
        jest.spyOn(FirebaseService, 'loadCashSessionsBetween').mockResolvedValue([closed]);
        CashManagementManager.todaySession = { id: 'c2', date: TODAY, openingBalance: 800 };
        MoneyManager.drawerCache = null;
        MoneyManager.init('worth');
        await flush();
        const row = document.querySelector('#moneyWorthTerms [data-drawer]');
        expect(row.dataset.drawer).toBe('counted');
        expect(row.querySelector('[data-metric-ref="C9"]').textContent.replace(/[^\d]/g, '')).toBe('700');
    });

    test('F1/F3: while today\'s drawer is open, Worth counts the expected cash now (as Today › Cash), the last count under it', async () => {
        const counted = { id: 'c1', date: toLocalISODate(new Date(new Date(NOW).getTime() - 86400000)), signedOut: true, counted: true, closingBalance: 500 };
        jest.spyOn(FirebaseService, 'loadCashSessionsBetween').mockResolvedValue([counted]);
        CashManagementManager.todaySession = { id: 'c2', date: TODAY, openingBalance: 800 };
        jest.spyOn(CashManagementManager, 'calculateTransactionsForDate').mockReturnValue({ cashSales: 300, cashPurchases: 100, businessExpenses: 0, personalExpenses: 0, dueReceived: 0, duePaid: 0, cashDeposits: 0 });
        MoneyManager.drawerCache = null;
        MoneyManager.init('worth');
        await flush();
        const row = document.querySelector('#moneyWorthTerms [data-drawer]');
        expect(row.dataset.drawer).toBe('open');
        expect(row.querySelector('[data-metric-ref="C7"]').textContent.replace(/[^\d]/g, '')).toBe('1000');
        expect(row.textContent).toContain(t('ui.money.drawer_cash'));
        expect(row.querySelector('.row-meta').textContent).toBe(t('ui.money.drawer_counted_on', { day: formatDay(new Date(counted.date + 'T00:00:00'), { year: false }) }));
        CashManagementManager.todaySession = { ...CashManagementManager.todaySession, signedOut: true };
        MoneyManager.render();
        expect(document.querySelector('#moneyWorthTerms [data-drawer]').dataset.drawer).toBe('counted');
    });

    test('while the accounts are not loaded the takeaway says so (not "stock value")', async () => {
        FirebaseService.loadWorthAccounts.mockRejectedValue(new Error('offline'));
        await openWorth();
        expect(document.getElementById('moneyWorthTakeaway').textContent).toBe(t('ui.tk.worth_accounts_unknown'));
    });

    test('migration that lost the race (another phone saved first) keeps this phone\'s list and changes nothing', async () => {
        localStorage.setItem('financeCustomAccounts', JSON.stringify([{ name: 'Bank', balance: 1, type: 'asset' }]));
        jest.spyOn(FirebaseService, 'useAccountsForAllPhones').mockResolvedValue(false);
        await openWorth();
        await MoneyManager.useThisPhonesAccounts();
        expect(localStorage.getItem('financeCustomAccounts')).not.toBeNull();
    });
});

describe('Money › Worth bank book (BANK-1…BANK-4) and net worth since last month (F10)', () => {
    const flush = async () => { for (let i = 0; i < 6; i += 1) await Promise.resolve(); };
    const DAY_BEFORE = () => toLocalISODate(new Date(new Date(NOW).getFullYear(), new Date(NOW).getMonth(), new Date(NOW).getDate() - 3));
    const openWorth = async (accounts) => {
        FirebaseService.loadWorthAccounts.mockResolvedValue(accounts);
        jest.spyOn(FirebaseService, 'loadCashSessionsBetween').mockResolvedValue([]);
        MoneyManager.drawerCache = null;
        MoneyManager.init('worth');
        await flush();
    };
    const src = () => ({ wholesaleSales: AppState.salesHistory, retailSales: AppState.retailSalesHistory, purchases: AppState.purchaseHistory, expenses: AppState.expensesHistory, withdrawals: AppState.withdrawalsHistory, sessions: [] });
    const bookRow = () => document.querySelector('#moneyAccounts [data-book-row] [data-metric-ref="BANK-4"]');
    const num = (el) => Number(el.textContent.replace(/[^\d−-]/g, '').replace('−', '-'));

    test('a "Bank, with UPI" account shows its running balance, counts it in net worth, and a withdrawal lowers it', async () => {
        const acc = { name: 'SBI', balance: 50000, type: 'asset', asOf: DAY_BEFORE(), book: true };
        await openWorth({ b1: acc });
        const want = bankBook(acc, src(), NOW).balance;
        expect(num(bookRow())).toBe(Math.round(want));
        expect(MoneyManager.accountsTotal(new Date(NOW))).toBe(want);
        AppState.withdrawalsHistory = [...AppState.withdrawalsHistory, { id: 'wdx', date: TODAY, timestamp: NOW - 60000, amount: 1500, person: 'Owner' }];
        AppState.dataVersion = (AppState.dataVersion || 0) + 1;
        MoneyManager.render();
        expect(num(bookRow())).toBe(Math.round(want - 1500));
    });

    test('D-095: the Worth row reads "Bank / UPI" only with bank books; money lent or owed makes it "Other money"', async () => {
        const label = () => document.querySelector('#moneyWorthTerms [data-open-accounts]').closest('.row').querySelector('.row-main').textContent;
        await openWorth({ b1: { name: 'SBI', balance: 50000, type: 'asset', asOf: DAY_BEFORE(), book: true } });
        expect(label()).toBe(t('ui.money.bank_upi'));
        await openWorth({ b1: { name: 'SBI', balance: 50000, type: 'asset', asOf: DAY_BEFORE(), book: true }, l1: { name: 'Ramesh (lent)', balance: 5000, type: 'asset', asOf: DAY_BEFORE() } });
        expect(label()).toBe(t('ui.money.bank_accounts'));
    });

    test('tap: the movements since the opening, newest first, with the opening row last', async () => {
        const acc = { name: 'SBI', balance: 50000, type: 'asset', asOf: DAY_BEFORE(), book: true };
        await openWorth({ b1: acc });
        const modal = jest.spyOn(require('../ui/ui-manager.js').UIManager, 'showModalWithHtml').mockResolvedValue(true);
        MoneyManager.openBook('b1', new Date(NOW));
        const box = document.createElement('div');
        box.innerHTML = modal.mock.calls[0][0];
        const rows = box.querySelectorAll('tbody tr');
        expect(rows.length).toBe(bankBook(acc, src(), NOW).rows.length + 1);
        expect(rows[rows.length - 1].textContent).toContain(t('ui.money.book_opening'));
    });

    test('"Adjust balance" adds a dated entry (not an overwrite); the balance is that figure from then on', async () => {
        const add = jest.spyOn(FirebaseService, 'addWorthAdjustment').mockResolvedValue();
        const save = jest.spyOn(FirebaseService, 'saveWorthAccount').mockResolvedValue();
        await openWorth({ b1: { name: 'SBI', balance: 50000, type: 'asset', asOf: DAY_BEFORE(), book: true } });
        jest.spyOn(require('../ui/ui-manager.js').UIManager, 'closeModal').mockImplementation(() => {});
        MoneyManager.adjustBook('b1', new Date(NOW));
        expect(document.getElementById('moneyAccForm').hidden).toBe(false);
        expect(document.getElementById('moneyAccName').hidden).toBe(true);
        document.getElementById('moneyAccBalance').value = '42000';
        MoneyManager.saveAccount();
        expect(add).toHaveBeenCalledWith('b1', { d: TODAY, b: 42000, t: NOW });
        expect(save).not.toHaveBeenCalled();
        expect(MoneyManager.sharedAccounts.map.b1.balance).toBe(50000);
        expect(num(bookRow())).toBe(42000);
    });

    test('Edit on a bank book keeps its opening day: saved unchanged it writes nothing (the running balance stays)', async () => {
        const save = jest.spyOn(FirebaseService, 'saveWorthAccount').mockResolvedValue();
        await openWorth({ [accountId('SBI')]: { name: 'SBI', balance: 50000, type: 'asset', asOf: DAY_BEFORE(), book: true } });
        jest.spyOn(require('../ui/ui-manager.js').UIManager, 'closeModal').mockImplementation(() => {});
        MoneyManager.editBook(accountId('SBI'));
        expect(document.getElementById('moneyAccDate').value).toBe(DAY_BEFORE());
        expect(document.getElementById('moneyAccType').value).toBe('book');
        MoneyManager.saveAccount();
        expect(save).not.toHaveBeenCalled();
    });

    test('Edit of a book opened on an earlier day keeps its save time (BANK-1) when the opening is unchanged', async () => {
        const save = jest.spyOn(FirebaseService, 'moveWorthAccount').mockResolvedValue();
        const at = new Date(DAY_BEFORE() + 'T10:00:00').getTime();
        await openWorth({ [accountId('SBI')]: { name: 'SBI', balance: 50000, type: 'asset', asOf: DAY_BEFORE(), book: true, at } });
        jest.spyOn(require('../ui/ui-manager.js').UIManager, 'closeModal').mockImplementation(() => {});
        MoneyManager.editBook(accountId('SBI'));
        document.getElementById('moneyAccName').value = 'SBI main';
        MoneyManager.saveAccount();
        expect(save).toHaveBeenCalledWith(expect.objectContaining({ from: accountId('SBI'), to: accountId('SBI main'), entry: expect.objectContaining({ asOf: DAY_BEFORE(), at, book: true }) }));
    });

    test('F10: net worth now vs the one kept with last month\'s snapshot: "▲ ₹x since 1 <month>"', async () => {
        await openWorth({ a1: { name: 'Bank', balance: 100, type: 'asset', asOf: TODAY } });
        const prev = new Date(new Date(NOW).getFullYear(), new Date(NOW).getMonth(), 0, 20);
        const key = toLocalISODate(prev).slice(0, 7);
        const worth = shown('moneyWorthValue');
        MoneyManager.snapshots = { [key]: { month: key, m: { W: worth - 2500, Wt: prev.getTime() } } };
        MoneyManager.render();
        const line = document.querySelector('#moneyWorthCompare [data-metric="M15-SINCE"]');
        expect(line.textContent).toBe('▲ ' + t('ui.money.worth_since', { amount: formatRupees(2500), day: formatDay(new Date(new Date(NOW).getFullYear(), new Date(NOW).getMonth(), 1), { year: false }) }));
    });

    test('M15-TREND: net worth over time, a line from the snapshots\' net worth to now; not for those who don\'t see the accounts', async () => {
        await openWorth({ a1: { name: 'Bank', balance: 100, type: 'asset', asOf: TODAY } });
        const at = (m) => new Date(new Date(NOW).getFullYear(), new Date(NOW).getMonth() - m, 0, 20).getTime();
        const key = (ms) => toLocalISODate(new Date(ms)).slice(0, 7);
        MoneyManager.snapshots = { [key(at(2))]: { m: { W: 1000, Wt: at(2) } }, [key(at(1))]: { m: { W: 1500, Wt: at(1) } } };
        MoneyManager.render();
        const worth = shown('moneyWorthValue');
        expect(document.getElementById('moneyWorthTrend').hidden).toBe(false);
        const chart = MoneyManager.chart('worth');
        // The real points (D-121: estimated months before them are their own dashed series)
        expect(chart.data.points.filter(p => !p.est).map(p => p.values.worth)).toEqual([1000, 1500, worth]);
        expect(chart.tipModel(chart.data.points.find(p => p.key === 'now'))).toEqual({ date: 'Now', lines: [`Net worth ${moneyText(worth, 'signed')}`] });
        // ← → step through the points of a line (new objects on each call) by key
        chart.win = chart.chipWin('all');
        chart.hover = null;
        chart.onKey({ key: 'ArrowLeft', preventDefault() {} });
        expect(chart.hoverPoint().key).toBe('now');
        chart.onKey({ key: 'ArrowLeft', preventDefault() {} });
        expect(chart.hoverPoint().key).toBe(key(at(1)));
        // A role with stock value but not the accounts: the snapshots' net worth counts the accounts, so no line
        AppState.userRole = 'staff';
        AppState.settings = { roleAccess: { staff: { finance: true, stockValue: true, purchaseRates: true } } };
        MoneyManager.render();
        expect(document.getElementById('moneyWorthTrend').hidden).toBe(true);
    });

    describe('D-121: weekly points, estimated months and what changed it', () => {
        const prevEnd = () => new Date(new Date(NOW).getFullYear(), new Date(NOW).getMonth(), 0, 20).getTime();
        const keyOf = (ms) => toLocalISODate(new Date(ms)).slice(0, 7);
        const curKey = () => keyOf(NOW);
        const amt = (el) => {
            const s = el.textContent.replace(/[,\s₹]/g, '');
            return (/^[−-]/.test(s) ? -1 : 1) * Number(s.replace(/^[−-]/, ''));
        };
        const setup = async () => {
            jest.spyOn(MoneyManager, 'drawerNow').mockReturnValue({ state: 'counted', amount: 1000, date: TODAY });
            await openWorth({
                a1: { name: 'Bank', balance: 100, type: 'asset', asOf: TODAY, have: true },
                p1: { name: 'Ramesh', balance: 0, type: 'asset', asOf: '2025-01-01', lines: [{ id: 'l1', d: TODAY, a: 4000, k: 'took', by: 'u', t: NOW }] }
            });
            MoneyManager.snapshots = { [keyOf(prevEnd())]: { month: keyOf(prevEnd()), m: { W: 1000000, Wt: prevEnd() } } };
            MoneyManager.render();
        };

        test('owner: each month adds up exactly (start + parts = end), this month "so far", estimated ones say so', async () => {
            await setup();
            const box = document.getElementById('moneyWorthWhyBox');
            expect(box.hidden).toBe(false);
            const months = [...document.querySelectorAll('#moneyWorthWhyList [data-why-month]')];
            expect(months.length).toBeGreaterThan(1);
            expect(months[0].dataset.whyMonth).toBe(curKey());
            expect(months[0].querySelector('summary').textContent).toContain('so far');
            months.forEach(d => {
                const v = [...d.querySelectorAll('[data-metric="M15-WHY"] .row-amt')].map(amt);
                expect(v.length).toBe(7);
                const [start, profit, personal, withdrawals, flows, other, end] = v;
                expect(start + profit - personal - withdrawals + flows + other).toBe(end);
            });
            // This month: from last month's real point; Took ₹4,000 is Ramesh owing the business ₹4,000 more (as net worth counts it)
            const cur = [...months[0].querySelectorAll('[data-metric="M15-WHY"] .row-amt')].map(amt);
            expect(cur[0]).toBe(1000000);
            expect(cur[4]).toBe(4000);
            expect(months[0].querySelector('[data-why-est]')).toBeNull();
            // Months before last month's point are estimated (worked back), and say so
            expect(months[months.length - 1].querySelector('[data-why-est]')).not.toBeNull();
            // The line: Net worth and Net worth (estimated), dashed, with the same legend chips
            const chart = MoneyManager.chart('worth');
            expect(chart.spec.series.map(s => s.id)).toEqual(['worth', 'est']);
            expect(document.querySelector('#moneyWorthChart .tc-legend .tc-sw-dash')).not.toBeNull();
            const est = chart.data.points.find(p => p.est);
            expect(chart.tipModel(est).lines[0]).toBe(`${t('ui.money.series_worth_est')} ${moneyText(est.values.est, 'signed')}`);
        });

        test('a line opens its existing list for that month; a bar\'s and a point\'s Open › open that month here', async () => {
            await setup();
            const sheet = jest.spyOn(FinanceBreakdownSheet, 'open').mockImplementation(() => {});
            document.querySelector(`#moneyWorthWhyList [data-worth-open="personal:${curKey()}"]`).click();
            expect(sheet).toHaveBeenCalledWith('personal', expect.anything());
            MoneyManager.setSection('worth');
            MoneyManager.chart('worthWhy').spec.onOpen({ key: curKey() });
            expect(document.getElementById('moneyWorthWhyBox').open).toBe(true);
            expect(document.querySelector(`#moneyWorthWhyList [data-why-month="${curKey()}"]`).open).toBe(true);
            MoneyManager.chart('worth').spec.onOpen({ key: 'now', start: NOW });
            expect(MoneyManager.worthOpenMonth).toBe(curKey());
        });

        test('Compare: the span between two months adds up, and says estimated', async () => {
            await setup();
            const span = document.querySelector('#moneyWorthSpan [data-metric="M15-SPAN"]');
            const v = [...span.querySelectorAll('.row-amt')].map(amt);
            const [start, profit, personal, withdrawals, flows, other, end] = v;
            expect(start + profit - personal - withdrawals + flows + other).toBe(end);
            expect(span.querySelector('[data-why-est]')).not.toBeNull();
            document.getElementById('moneyWorthFrom').value = curKey();
            MoneyManager.setWorthSpan();
            expect(document.querySelector('#moneyWorthSpan [data-why-est]')).toBeNull();
        });

        test('roles: a manager with Money but not profit sees the line (no estimates, no What changed it); without Money, none', async () => {
            await setup();
            AppState.userRole = 'manager';
            AppState.settings = { roleAccess: { manager: { finance: true, stockValue: true, profit: false, personalExpenses: true, personalExpensesChosen: true } } };
            MoneyManager.render();
            expect(document.getElementById('moneyWorthTrend').hidden).toBe(false);
            expect(document.getElementById('moneyWorthWhyBox').hidden).toBe(true);
            expect(MoneyManager.chart('worth').spec.series.map(s => s.id)).toEqual(['worth']);
            expect(MoneyManager.chart('worth').data.points.some(p => p.est)).toBe(false);
            AppState.settings = { roleAccess: { manager: { finance: true, stockValue: true, profit: true, personalExpenses: false } } };
            MoneyManager.render();
            expect(document.getElementById('moneyWorthWhyBox').hidden).toBe(true);
            AppState.settings = { roleAccess: { manager: { finance: false, stockValue: true, profit: true, personalExpenses: true } } };
            MoneyManager.render();
            expect(document.getElementById('moneyWorthTrend').hidden).toBe(true);
            expect(document.getElementById('moneyWorthWhyBox').hidden).toBe(true);
        });

        test('M15-WEEK: the 6-hourly save keeps this week\'s net worth in the month snapshot with the weeks before (no read)', async () => {
            jest.spyOn(MoneyManager, 'drawerNow').mockReturnValue({ state: 'counted', amount: 1000, date: TODAY });
            await openWorth({ a1: { name: 'Bank', balance: 100, type: 'asset', asOf: TODAY } });
            const key = curKey();
            const { weekEndKey } = require('../utils/month-snapshots.js');
            const before = new Date(new Date(NOW).getFullYear(), new Date(NOW).getMonth(), 1, 9).getTime();
            MoneyManager.snapshots = { [key]: { month: key, m: { W: 5, Wt: before, Ww: { [weekEndKey(before)]: { W: 5, Wt: before } } } } };
            const doc = MoneyManager.snapshotFor(key, NOW);
            expect(doc.m.Ww[weekEndKey(NOW)]).toEqual({ W: doc.m.W, Wt: NOW });
            if (weekEndKey(before) !== weekEndKey(NOW)) expect(doc.m.Ww[weekEndKey(before)]).toEqual({ W: 5, Wt: before });
            // A month over keeps its weeks as they were
            const prevKey = keyOf(prevEnd());
            MoneyManager.snapshots = { [prevKey]: { month: prevKey, m: { W: 7, Wt: prevEnd(), Ww: { [weekEndKey(prevEnd())]: { W: 7, Wt: prevEnd() } } } } };
            expect(MoneyManager.snapshotFor(prevKey, NOW).m.Ww).toEqual({ [weekEndKey(prevEnd())]: { W: 7, Wt: prevEnd() } });
        });

        test('parity: the worth charts are the same chart component, chips, legend, zoom and tooltip as Money\'s other charts', async () => {
            await setup();
            const names = ['worth', 'worthWhy', 'profit', 'sales'];
            const charts = Object.fromEntries(names.map(n => [n, MoneyManager.chart(n)]));
            const methods = (c) => Object.keys(c).filter(k => typeof c[k] === 'function').sort();
            const { chipsWithin } = require('../utils/chart-window.js');
            names.forEach(n => {
                const c = charts[n];
                expect(methods(c)).toEqual(methods(charts.profit));
                expect(c.spec.chips).toEqual(charts.profit.spec.chips);
                expect(c.spec.defaultChip).toBe(charts.profit.spec.defaultChip);
                expect(typeof c.spec.onOpen).toBe('function');
                expect(typeof c.spec.date).toBe('function');
            });
            ['worth', 'worthWhy'].forEach(n => {
                const c = charts[n];
                const host = c.host();
                for (const sel of ['.tc-bar .tc-range', '.tc-bar .tc-reset', '.tc-legend', '.tc-zoom canvas.tc-canvas', '.tc-zoom .tc-tip']) expect(host.querySelector(sel)).not.toBeNull();
                // Range chips: only those shorter than the data, then All
                const b = c.bounds();
                expect(c.chips()).toEqual(chipsWithin(c.spec.chips, b.max - b.min));
                // A legend chip hides a series; the last one stays on
                const ids = c.spec.series.map(s => s.id);
                ids.forEach(id => c.toggle(id));
                expect(c.visible().size).toBe(1);
                ids.forEach(id => { if (!c.visible().has(id)) c.toggle(id); });
                expect(c.visible().size).toBe(ids.length);
            });
            // Bars of What changed it: stacked parts in the shared colours, a month each, Open › on each
            const why = charts.worthWhy;
            expect(why.spec.kind).toBe('stack');
            expect(why.spec.series.map(s => s.color)).toEqual(['sign', 'personal', 'withdrawal', 'crew', 'other']);
            // The same colour for the same part as the other Money charts: profit as Profit by month; personal and withdrawals as Spending
            expect(why.spec.series[0].color).toBe(charts.profit.spec.series.find(s => s.id === 'profit').color);
            MoneyManager.setSection('spending');
            const spend = MoneyManager.chart('spend').spec.series;
            const spendOf = (id) => spend.find(s => s.id === id);
            expect(spendOf('personal')).toBeDefined();
            expect(why.spec.series[1].color).toBe(spendOf('personal').color);
            expect(spendOf('withdrawn')).toBeDefined();
            expect(why.spec.series[2]).toMatchObject({ color: spendOf('withdrawn').color, outline: true });
            // No theme re-colours them (themes only set c1–c5, bought, sold), so all five stay apart in every theme
            const themeCss = require('fs').readdirSync(require('path').join(ROOT, 'www/css/themes')).map(f => require('fs').readFileSync(require('path').join(ROOT, 'www/css/themes', f), 'utf8')).join('\n');
            ['personal', 'withdrawal', 'crew', 'other'].forEach(c => expect(themeCss).not.toMatch(new RegExp(`--chart-${c}\\s*:`)));
            // Month ticks drawn as on Profit by month (one shared axis: the year on the first tick and on each January)
            expect(why.barGran(why.points())).toBe('month');
            const bar = why.data.points[why.data.points.length - 1];
            expect(bar.gran).toBe('month');
            const tip = why.tipModel(bar);
            expect(tip.lines[tip.lines.length - 1]).toMatch(new RegExp(`^${t('ui.money.tip_total', { amount: '' }).trim()}`));
        });
    });

    test('F10: the current month\'s snapshot keeps net worth as of its save; an older month keeps the one it had', async () => {
        jest.spyOn(MoneyManager, 'drawerNow').mockReturnValue({ state: 'counted', amount: 1000, date: TODAY });
        await openWorth({ a1: { name: 'Bank', balance: 100, type: 'asset', asOf: TODAY } });
        const key = toLocalISODate(new Date(NOW)).slice(0, 7);
        const doc = MoneyManager.snapshotFor(key, NOW);
        expect(doc.m.W).toBe(shown('moneyWorthValue'));
        expect(doc.m.Wt).toBe(NOW);
        expect(doc.m.Wd).toBe(1000);
        const prevKey = toLocalISODate(new Date(new Date(NOW).getFullYear(), new Date(NOW).getMonth() - 1, 5)).slice(0, 7);
        MoneyManager.snapshots = { [prevKey]: { month: prevKey, m: { W: 7, Wt: 8 } } };
        expect(MoneyManager.snapshotFor(prevKey, NOW).m).toMatchObject({ W: 7, Wt: 8 });
    });

    test('M2: without a drawer count no W is kept; "since" leaves the drawer out on both sides when it is not known now', async () => {
        const drawer = jest.spyOn(MoneyManager, 'drawerNow').mockReturnValue({ state: 'old', amount: null, date: null });
        await openWorth({ a1: { name: 'Bank', balance: 100, type: 'asset', asOf: TODAY } });
        const key = toLocalISODate(new Date(NOW)).slice(0, 7);
        expect(MoneyManager.snapshotFor(key, NOW).m.W).toBeUndefined();
        // Last month kept W with ₹40,000 in the drawer; the count is old now: compared without it, no ▲ ₹40,000
        const prev = new Date(new Date(NOW).getFullYear(), new Date(NOW).getMonth(), 0, 20);
        const prevKey = toLocalISODate(prev).slice(0, 7);
        const worth = shown('moneyWorthValue');
        MoneyManager.snapshots = { [prevKey]: { month: prevKey, m: { W: worth + 40000, Wt: prev.getTime(), Wd: 40000 } } };
        MoneyManager.render();
        expect(document.querySelector('#moneyWorthCompare [data-metric="M15-SINCE"]').textContent.startsWith('＝')).toBe(true);
        drawer.mockRestore();
    });

    test('F10: a snapshot save never reads (accounts or drawer not loaded yet: no W); Worth then tops this month up, once', async () => {
        const key = toLocalISODate(new Date(NOW)).slice(0, 7);
        MoneyManager.sharedAccounts = { state: 'idle', stale: true, list: null };
        MoneyManager.drawerCache = null;
        const accountsRead = FirebaseService.loadWorthAccounts;
        accountsRead.mockClear();
        const sessionsRead = jest.spyOn(FirebaseService, 'loadCashSessionsBetween').mockResolvedValue([]);
        expect(MoneyManager.snapshotFor(key, NOW).m.W).toBeUndefined();
        expect(accountsRead).not.toHaveBeenCalled();
        expect(sessionsRead).not.toHaveBeenCalled();
        const save = jest.spyOn(FirebaseService, 'saveMonthStats').mockResolvedValue();
        jest.spyOn(MoneyManager, 'writesSnapshots').mockReturnValue(true);
        jest.spyOn(MoneyManager, 'drawerNow').mockReturnValue({ state: 'counted', amount: 1000, date: TODAY });
        MoneyManager.snapshotsLoaded = true;
        MoneyManager.snapshots = { [key]: { month: key, m: {} } };
        await openWorth({ a1: { name: 'Bank', balance: 100, type: 'asset', asOf: TODAY } });
        MoneyManager.render();
        await flush();
        expect(save).toHaveBeenCalledTimes(1);
        expect(save.mock.calls[0][0][0].m.W).toBe(shown('moneyWorthValue'));
        // From cached bills (offline) never: they may miss other phones' bills
        save.mockClear();
        MoneyManager.snapshots = { [key]: { month: key, m: {} } };
        FirebaseService.dataFreshness = jest.fn(() => 'cache');
        MoneyManager.keepWorth(NOW);
        expect(save).not.toHaveBeenCalled();
        delete FirebaseService.dataFreshness;
    });

    test('a bank book whose bill load failed asks again after a minute (not "—" for good)', async () => {
        const hw = require('../utils/history-window.js');
        const ask = jest.spyOn(hw, 'ensureHistoryFrom').mockRejectedValue(new Error('offline'));
        jest.spyOn(console, 'error').mockImplementation(() => {});
        jest.spyOn(MoneyManager, 'covered').mockReturnValue(false);
        MoneyManager.bookHistoryAsked = {};
        const acc = { name: 'SBI', balance: 50000, type: 'asset', asOf: DAY_BEFORE(), book: true };
        expect(MoneyManager.bookOf(acc, new Date(NOW)).state).toBe('loading');
        await flush();
        MoneyManager.bookOf(acc, new Date(NOW));
        expect(ask).toHaveBeenCalledTimes(1);
        Object.values(MoneyManager.bookHistoryAsked).forEach(a => { a.at -= 61 * 1000; });
        MoneyManager.bookOf(acc, new Date(NOW));
        expect(ask).toHaveBeenCalledTimes(2);
    });
});

describe('shared accounts helpers (#74)', () => {
    test('accountEntry: trimmed name (1–40), balance 0 or more in whole rupees, asset unless "liability"', () => {
        expect(accountEntry({ name: '  SBI  savings ', balance: '1999.5', type: 'x' })).toEqual({ id: accountId('sbi savings'), entry: { name: 'SBI savings', balance: 2000, type: 'asset' } });
        expect(accountEntry({ name: 'Loan', balance: 0, type: 'liability' }).entry).toEqual({ name: 'Loan', balance: 0, type: 'liability' });
        expect(Object.is(accountEntry({ name: 'A', balance: '-0.3' }).entry.balance, 0)).toBe(true);
        ['', ' ', 'x'.repeat(41)].forEach(name => expect(accountEntry({ name, balance: 1 })).toBeNull());
        ['', null, 'abc', -1, 1e11].forEach(balance => expect(accountEntry({ name: 'A', balance })).toBeNull());
    });
    test('accountId: same for the same name in any case or spacing; a safe field name', () => {
        expect(accountId('Bank  A')).toBe(accountId(' bank a'));
        expect(accountId('बैंक')).toMatch(/^a[0-9a-f]{8}$/);
        expect(accountId('Bank')).not.toBe(accountId('Bank 2'));
    });
    test('accountsList: whole rupees, sorted by name, unreadable entries dropped', () => {
        expect(accountsList({ b: { name: 'Zed', balance: 10.6, type: 'liability' }, a: { name: 'Abc', balance: 'x' }, c: null, d: { name: ' ' } }))
            .toEqual([{ id: 'a', name: 'Abc', balance: 0, type: 'asset', asOf: null, total: 0, opening: 0, openingDay: null, lineCount: 0, person: true },
                { id: 'b', name: 'Zed', balance: 11, type: 'liability', asOf: null, total: -11, opening: -11, openingDay: null, lineCount: 0, person: true }]);
        expect(accountsList(null)).toEqual([]);
    });
    test('accountsFromPhone: old phone list → shared map; nothing is lost without being returned', () => {
        const long = 'स्टेट बैंक ऑफ़ इंडिया बचत खाता रमेश कुमार शर्मा';
        const b = { name: 'B', balance: 'x' };
        const huge = { name: 'Huge', balance: 2e10 };
        const { map, skipped } = accountsFromPhone([
            { name: 'A', balance: -50, type: 'asset' }, b, { name: 'C', balance: 7.4, type: 'liability' },
            { name: 'SBI', balance: 100 }, { name: ' sbi ', balance: 30, type: 'liability' }, { name: long, balance: 5 }, huge, { name: '', balance: 1 }
        ]);
        // negative = the other side; same name in another case = one account with the total; long names cut to 40
        expect(map).toEqual({
            [accountId('A')]: { name: 'A', balance: 50, type: 'liability' }, [accountId('C')]: { name: 'C', balance: 7, type: 'liability' },
            [accountId('SBI')]: { name: 'SBI', balance: 70, type: 'asset' }, [accountId(long.slice(0, 40))]: { name: long.slice(0, 40).trim(), balance: 5, type: 'asset' }
        });
        expect(skipped).toEqual([b, { name: '', balance: 1 }, huge]);
        const many = Array.from({ length: 32 }, (_, i) => ({ name: `N${i}`, balance: i }));
        const r = accountsFromPhone(many);
        expect(Object.keys(r.map)).toHaveLength(30);
        expect(r.skipped).toEqual(many.slice(30));
        expect(accountsFromPhone('x')).toEqual({ map: {}, skipped: [] });
    });
    test('netWorth (M15): unknown while the accounts are not loaded', () => {
        expect(netWorth({ stock: 100, receivable: 0, payable: 0, accounts: null, drawer: 0 })).toBeNull();
        expect(netWorth({ stock: 100, receivable: 0, payable: 0, accounts: 5, drawer: 0 })).toBe(105);
    });
});
describe('settings/accounts repository (#74, in-memory Firestore)', () => {
    test('load / save one / remove one / first move only while empty', async () => {
        jest.restoreAllMocks();
        const fake = createFakeFirestore();
        const before = global.firebase;
        global.firebase = fake.firebase;
        AppState.currentUser = { uid: 'owner1' };
        try {
            expect(await FirebaseService.loadWorthAccounts()).toEqual({});
            expect(await FirebaseService.useAccountsForAllPhones({ a1: { name: 'Bank', balance: 10, type: 'asset' } })).toBe(true);
            await FirebaseService.saveWorthAccount('a2', { name: 'Loan', balance: 5, type: 'liability' });
            const doc = fake.raw('settings').get('accounts');
            expect(doc.changedId).toBe('a2');
            expect(doc.updatedBy).toBe('owner1');
            expect(await FirebaseService.loadWorthAccounts()).toEqual({ a1: { name: 'Bank', balance: 10, type: 'asset' }, a2: { name: 'Loan', balance: 5, type: 'liability' } });
            await FirebaseService.removeWorthAccount('a1');
            expect(await FirebaseService.loadWorthAccounts()).toEqual({ a2: { name: 'Loan', balance: 5, type: 'liability' } });
            expect(await FirebaseService.useAccountsForAllPhones({ a9: { name: 'X', balance: 1, type: 'asset' } })).toBe(false);
            expect(Object.keys(await FirebaseService.loadWorthAccounts())).toEqual(['a2']);
        } finally {
            global.firebase = before;
            AppState.currentUser = null;
        }
    });
});
describe('Money › Worth other money with a history (D-103: lines, delete, merge, the card open)', () => {
    const flush = async () => { for (let i = 0; i < 6; i += 1) await Promise.resolve(); };
    const OLD = {
        [accountId('Hitesh')]: { name: 'Hitesh', balance: 650000, type: 'liability', asOf: '2026-11-20' },
        [accountId('Hitesh- old')]: { name: 'Hitesh- old', balance: 2000000, type: 'asset', asOf: '2026-10-02' },
        [accountId('Gold')]: { name: 'Gold', balance: 90000, type: 'asset', asOf: TODAY, have: true }
    };
    const H = accountId('Hitesh');
    const OLDH = accountId('Hitesh- old');
    let UI;
    const sheet = () => document.getElementById('testSheet');
    const openWorth = async (map = copy(OLD)) => {
        FirebaseService.loadWorthAccounts.mockResolvedValue(map);
        jest.spyOn(FirebaseService, 'loadCashSessionsBetween').mockResolvedValue([]);
        MoneyManager.drawerCache = null;
        MoneyManager.init('worth');
        await flush();
    };
    beforeEach(() => {
        UI = require('../ui/ui-manager.js').UIManager;
        document.body.insertAdjacentHTML('beforeend', '<div id="testSheet"></div>');
        jest.spyOn(UI, 'showModalWithHtml').mockImplementation((html) => { sheet().innerHTML = html; return Promise.resolve(true); });
        jest.spyOn(UI, 'showToast').mockImplementation(() => {});
        jest.spyOn(UI, 'closeModal').mockImplementation(() => {});
        AppState.currentUser = { uid: 'owner1' };
        AppState.userName = 'Hitesh';
        localStorage.removeItem('happa.open.money-accounts');
    });
    afterEach(() => { AppState.currentUser = null; });

    test('entries saved before D-103 show as they were: same net worth; people say owes / lent to business, a plain amount "as of"', async () => {
        await openWorth();
        expect(MoneyManager.accountsTotal()).toBe(2000000 + 90000 - 650000);
        expect(MoneyManager.accountsTotal()).toBe(O.otherAccounts(OLD));
        const meta = (id) => document.querySelector(`#moneyAccounts [data-acc-id="${id}"] [data-acc-asof]`);
        expect(meta(H).dataset.accDir).toBe('lent');
        expect(meta(H).textContent).toBe('lent to business ₹6,50,000');
        expect(meta(OLDH).textContent).toBe('owes business ₹20,00,000');
        expect(meta(accountId('Gold')).dataset.accDir).toBeUndefined();
        expect(document.querySelector(`#moneyAccounts [data-acc-id="${H}"]`).dataset.onclick).toBe(`money.openAccount('${H}')`);
    });

    test('the sheet: a person has Took, Gave and Edit, whatever the balance; Merge and Remove under ⋯; a plain amount has Update amount and Edit', async () => {
        await openWorth();
        const shown = () => [...sheet().querySelectorAll('[data-acc-actions] > [data-line-kind]')].map(b => b.dataset.lineKind);
        const more = () => [...sheet().querySelectorAll('[data-acc-more] button')].map(b => Object.keys(b.dataset).find(k => k.startsWith('acc')));
        MoneyManager.openAccount(H);
        expect(shown()).toEqual(['took', 'gave']);
        expect(more()).toEqual(['accMerge', 'accRemove']);
        expect([...sheet().querySelectorAll('[data-acc-actions] > button')].map(b => b.textContent)).toEqual(['Took', 'Gave', 'Edit']);
        expect(sheet().querySelector('[data-acc-direction]').dataset.accDirection).toBe('lent');
        expect([...sheet().querySelectorAll('tbody tr')].map(r => r.dataset.line)).toEqual(['opening']);
        expect(sheet().querySelector('tbody tr td.num').textContent).toBe('−₹6,50,000');
        MoneyManager.openAccount(OLDH);
        expect(shown()).toEqual(['took', 'gave']);
        expect(sheet().querySelector('tbody tr td.num').textContent).toBe('+₹20,00,000');
        MoneyManager.openAccount(accountId('Gold'));
        expect(shown()).toEqual(['set']);
        expect(sheet().querySelector('[data-acc-edit]')).not.toBeNull();
        expect(more()).toEqual(['accMerge', 'accRemove']);
        expect(sheet().querySelector('[data-acc-direction]')).toBeNull();
        await openWorth({ [H]: { name: 'Hitesh', balance: 0, type: 'asset' } });
        MoneyManager.openAccount(H);
        expect(shown()).toEqual(['took', 'gave']);
        expect(sheet().querySelector('[data-acc-direction]').textContent).toBe(t('ui.money.acc_dir_settled'));
    });

    test('Gave ₹1,50,000 adds −1,50,000 with who recorded it (the business owes Hitesh more); Took adds +; net worth follows', async () => {
        const add = jest.spyOn(FirebaseService, 'addWorthLine').mockResolvedValue();
        await openWorth();
        MoneyManager.openAccount(H);
        MoneyManager.startLine(H, 'gave');
        expect(document.getElementById('moneyLineForm').hidden).toBe(false);
        expect(document.getElementById('moneyLineDate').value).toBe(TODAY);
        document.getElementById('moneyLineAmount').value = '150000';
        document.getElementById('moneyLineNote').value = ' cash ';
        MoneyManager.saveLine();
        expect(add).toHaveBeenCalledWith(H, expect.objectContaining({ d: TODAY, a: -150000, k: 'gave', n: 'cash', by: 'owner1', bn: 'Hitesh' }));
        expect(MoneyManager.accountsTotal()).toBe(2000000 + 90000 - 800000);
        expect(sheet().querySelector('[data-acc-direction]').textContent).toBe('lent to business ₹8,00,000');
        const first = sheet().querySelector('tbody tr');
        expect(first.textContent).toContain('Gave');
        expect(first.querySelector('td.num').textContent).toBe('−₹1,50,000');
        MoneyManager.startLine(H, 'took');
        document.getElementById('moneyLineAmount').value = '1000000';
        MoneyManager.saveLine();
        expect(add).toHaveBeenLastCalledWith(H, expect.objectContaining({ a: 1000000, k: 'took' }));
        expect(sheet().querySelector('[data-acc-direction]').textContent).toBe('owes business ₹2,00,000');
        expect(sheet().querySelector('tbody tr td.num').textContent).toBe('+₹10,00,000');
    });

    test('Edit (D-104): "Business account" typed as a person becomes Bank, savings, gold; its opening and lines stay', async () => {
        const save = jest.spyOn(FirebaseService, 'saveWorthAccount').mockResolvedValue();
        const BA = accountId('Business account');
        const lines = [{ id: 's1', d: '2026-10-05', a: -500, k: 'set', by: 'u', t: 1 }];
        await openWorth({ [BA]: { name: 'Business account', balance: 216000, type: 'asset', asOf: '2026-10-01', lines } });
        MoneyManager.openAccount(BA);
        expect(sheet().querySelector('[data-acc-direction]').textContent).toBe('owes business ₹2,15,500');
        MoneyManager.renameAccount(BA);
        const sel = document.getElementById('moneyAccType');
        expect(document.getElementById('moneyAccForm').hidden).toBe(false);
        expect(document.getElementById('moneyAccTypeHint').hidden).toBe(false);
        expect(document.getElementById('moneyAccDateLabel').hidden).toBe(false);
        // the opening, not the balance after the lines; its own day
        expect(document.getElementById('moneyAccBalance').value).toBe('216000');
        expect(document.getElementById('moneyAccDate').value).toBe('2026-10-01');
        expect([...sel.options].filter(o => !o.disabled).map(o => o.value)).toEqual(['asset', 'liability', 'have']);
        sel.value = 'have';
        MoneyManager.saveAccount();
        expect(save).toHaveBeenCalledWith(BA, { name: 'Business account', balance: 216000, type: 'asset', asOf: '2026-10-01', have: true });
        expect(MoneyManager.sharedAccounts.map[BA].lines).toEqual(lines);
        expect(MoneyManager.accountsTotal()).toBe(215500);
        MoneyManager.openAccount(BA);
        expect([...sheet().querySelectorAll('[data-acc-actions] > [data-line-kind]')].map(b => b.dataset.lineKind)).toEqual(['set']);
        // a plain amount gets no type hint; the add form opens with every choice
        MoneyManager.renameAccount(BA);
        expect(document.getElementById('moneyAccTypeHint').hidden).toBe(true);
        MoneyManager.toggleAccountForm();
        expect([...sel.options].every(o => !o.disabled)).toBe(true);
    });

    test('Edit: an opening of +₹5,000 with lines below zero opens as Owes business ₹5,000; saved unchanged it writes nothing', async () => {
        const save = jest.spyOn(FirebaseService, 'saveWorthAccount').mockResolvedValue();
        const R = accountId('Ramesh');
        await openWorth({ [R]: { name: 'Ramesh', balance: 5000, type: 'asset', asOf: '2026-10-01', lines: [{ id: 'g', d: '2026-10-05', a: -8000, k: 'gave', by: 'u', t: 1 }] } });
        MoneyManager.renameAccount(R);
        expect(document.getElementById('moneyAccType').value).toBe('asset');
        expect(document.getElementById('moneyAccBalance').value).toBe('5000');
        MoneyManager.saveAccount();
        expect(save).not.toHaveBeenCalled();
        expect(MoneyManager.accountsTotal()).toBe(-3000);
    });

    test('D-104: tap a line to change its amount, date or note; the balance follows, the line keeps its sign, the audit log has it', async () => {
        const edit = jest.spyOn(FirebaseService, 'editWorthLine').mockResolvedValue();
        const l1 = { id: 'l1', d: '2026-10-01', a: -100000, k: 'gave', by: 'u2', bn: 'Raushan', t: 1 };
        await openWorth({ ...copy(OLD), [H]: { ...OLD[H], lines: [l1] } });
        MoneyManager.openAccount(H);
        const row = sheet().querySelector('tbody tr[data-line="l1"]');
        expect(row.getAttribute('role')).toBe('button');
        expect(row.dataset.onclick).toBe(`money.startLineEdit('${H}', 'l1')`);
        expect(sheet().querySelector('[data-line="l1"] [data-line-delete]').dataset.onclick).toContain('event.stopPropagation()');
        MoneyManager.startLineEdit(H, 'l1');
        expect(document.getElementById('moneyLineAmount').value).toBe('100000');
        expect(document.getElementById('moneyLineDate').value).toBe('2026-10-01');
        document.getElementById('moneyLineAmount').value = '120000';
        document.getElementById('moneyLineNote').value = 'cash';
        await MoneyManager.saveLine();
        expect(edit).toHaveBeenCalledWith(H, l1, { ...l1, a: -120000, n: 'cash', by: 'owner1', bn: 'Hitesh' },
            expect.objectContaining({ action: 'OTHER_MONEY_LINE_EDIT', details: expect.objectContaining({ account: 'Hitesh', amountBefore: -100000, amountAfter: -120000, recordedBy: 'Raushan' }) }));
        expect(MoneyManager.accountsTotal()).toBe(2000000 + 90000 - 770000);
        expect(sheet().querySelector('[data-acc-direction]').textContent).toBe('lent to business ₹7,70,000');
        // nothing changed: nothing written
        MoneyManager.startLineEdit(H, 'l1');
        await MoneyManager.saveLine();
        expect(edit).toHaveBeenCalledTimes(1);
        expect(UI.showToast).toHaveBeenCalledWith(t('msg.money.line_same'), 'error');
    });

    test('D-104: the Opening line edits the opening amount and day (its sign stays with the Type), with an audit entry', async () => {
        const edit = jest.spyOn(FirebaseService, 'editWorthOpening').mockResolvedValue();
        await openWorth();
        MoneyManager.openAccount(H);
        MoneyManager.startLineEdit(H, '');
        expect(document.getElementById('moneyLineAmount').value).toBe('650000');
        expect(document.getElementById('moneyLineNote').hidden).toBe(true);
        document.getElementById('moneyLineAmount').value = '600000';
        document.getElementById('moneyLineDate').value = '2026-10-15';
        MoneyManager.saveLine();
        expect(edit).toHaveBeenCalledWith(H, { balance: 600000, asOf: '2026-10-15' },
            expect.objectContaining({ action: 'OTHER_MONEY_LINE_EDIT', details: expect.objectContaining({ kind: 'opening', amountBefore: -650000, amountAfter: -600000 }) }));
        expect(MoneyManager.accountsTotal()).toBe(2000000 + 90000 - 600000);
        expect(sheet().querySelector('tbody tr td.num').textContent).toBe('−₹6,00,000');
    });

    test('D-104: a line changed on another phone meanwhile is not written over', async () => {
        const err = Object.assign(new Error('changed-elsewhere'), { code: 'changed-elsewhere' });
        jest.spyOn(FirebaseService, 'editWorthLine').mockRejectedValue(err);
        const l1 = { id: 'l1', d: '2026-10-01', a: 500, k: 'took', by: 'u2', t: 1 };
        await openWorth({ [H]: { name: 'Hitesh', balance: 0, type: 'asset', lines: [l1] } });
        MoneyManager.openAccount(H);
        MoneyManager.startLineEdit(H, 'l1');
        document.getElementById('moneyLineAmount').value = '700';
        await MoneyManager.saveLine();
        await flush();
        expect(UI.showToast).toHaveBeenCalledWith(t('msg.sync.changed_elsewhere'), 'error');
        expect(MoneyManager.sharedAccounts.map[H].lines).toEqual([l1]);
    });

    test('lines saved before D-104 read as Took / Gave by their sign', async () => {
        const old = [
            { id: 'o1', d: '2026-12-01', a: 500, k: 'lent', by: 'u', t: 1 }, { id: 'o2', d: '2026-12-02', a: -200, k: 'got', by: 'u', t: 1 },
            { id: 'o3', d: '2026-12-03', a: -300, k: 'borrowed', by: 'u', t: 1 }, { id: 'o4', d: '2026-12-04', a: 100, k: 'paid', by: 'u', t: 1 }
        ];
        await openWorth({ [H]: { name: 'Hitesh', balance: 0, type: 'asset', lines: old } });
        MoneyManager.openAccount(H);
        expect([...sheet().querySelectorAll('tbody tr')].map(r => [r.dataset.line, r.querySelector('.lh-cust').textContent, r.querySelector('td.num').textContent]))
            .toEqual([['o4', 'Took', '+₹100'], ['o3', 'Gave', '−₹300'], ['o2', 'Gave', '−₹200'], ['o1', 'Took', '+₹500']]);
    });

    test('a line in the future or of 0 is refused; nothing is written', async () => {
        const add = jest.spyOn(FirebaseService, 'addWorthLine').mockResolvedValue();
        await openWorth();
        MoneyManager.openAccount(H);
        MoneyManager.startLine(H, 'took');
        document.getElementById('moneyLineAmount').value = '0';
        MoneyManager.saveLine();
        document.getElementById('moneyLineAmount').value = '5';
        document.getElementById('moneyLineDate').value = '2999-01-01';
        MoneyManager.saveLine();
        expect(add).not.toHaveBeenCalled();
        expect(UI.showToast).toHaveBeenCalledWith(t('msg.money.line_bad_day'), 'error');
    });

    test('deleting a line asks first, removes that stored line and logs it in the audit log', async () => {
        const del = jest.spyOn(FirebaseService, 'deleteWorthLine').mockResolvedValue();
        const ask = jest.spyOn(UI, 'showModal').mockResolvedValueOnce(false).mockResolvedValueOnce(true);
        const l1 = { id: 'l1', d: '2026-12-01', a: -100000, k: 'borrowed', by: 'u2', bn: 'Raushan', t: 1 };
        await openWorth({ ...copy(OLD), [H]: { ...OLD[H], lines: [l1] } });
        expect(MoneyManager.accountsTotal()).toBe(2000000 + 90000 - 750000);
        await MoneyManager.deleteLine(H, 'l1');
        expect(del).not.toHaveBeenCalled();
        await MoneyManager.deleteLine(H, 'l1');
        expect(ask).toHaveBeenCalledTimes(2);
        expect(del).toHaveBeenCalledWith(H, l1, expect.objectContaining({ action: 'OTHER_MONEY_LINE_DELETE', details: expect.objectContaining({ account: 'Hitesh', amount: -100000, recordedBy: 'Raushan' }) }));
        expect(MoneyManager.accountsTotal()).toBe(2000000 + 90000 - 650000);
    });

    test('Merge into…: pick, confirm, one write; the source goes and net worth stays the same', async () => {
        const map = copy(OLD);
        const move = jest.spyOn(FirebaseService, 'moveWorthAccount').mockImplementation(async ({ from, to, build }) => {
            const r = build(map);
            map[to] = { ...map[to], lines: r.lines };
            delete map[from];
        });
        jest.spyOn(UI, 'showCustomModal').mockResolvedValue(H);
        jest.spyOn(UI, 'showModal').mockResolvedValue(true);
        await openWorth(map);
        const before = MoneyManager.accountsTotal();
        MoneyManager.openAccount(OLDH);
        expect(sheet().querySelector('[data-acc-merge]')).not.toBeNull();
        await MoneyManager.mergeAccount(OLDH);
        await flush();
        expect(move).toHaveBeenCalledWith(expect.objectContaining({ from: OLDH, to: H, audit: expect.objectContaining({ action: 'OTHER_MONEY_MERGE' }) }));
        expect(MoneyManager.sharedAccounts.map[OLDH]).toBeUndefined();
        expect(MoneyManager.accountsTotal()).toBe(before);
        expect(sheet().querySelector('[data-acc-history]').dataset.accHistory).toBe(H);
        expect(sheet().querySelector('[data-acc-direction]').textContent).toBe('owes business ₹13,50,000');
        expect(sheet().textContent).toContain('From Hitesh- old');
    });

    test('no merge without a confirm; nothing is written', async () => {
        const move = jest.spyOn(FirebaseService, 'moveWorthAccount').mockResolvedValue();
        jest.spyOn(UI, 'showCustomModal').mockResolvedValue(H);
        jest.spyOn(UI, 'showModal').mockResolvedValue(false);
        await openWorth();
        await MoneyManager.mergeAccount(OLDH);
        expect(move).not.toHaveBeenCalled();
    });

    test('the "Bank, lent, owed and other money" card is open by default and remembers being closed on this phone', async () => {
        await openWorth();
        const box = document.getElementById('moneyAccountsBox');
        expect(box.open).toBe(true);
        MoneyManager.accountsBoxToggled(false);
        document.body.innerHTML = TEMPLATE;
        document.getElementById('money').classList.add('active');
        await openWorth();
        expect(document.getElementById('moneyAccountsBox').open).toBe(false);
    });
});
