/**
 * @fileoverview Insights page (D-052): Items and Parties tables equal the oracle and add up to Money's sales
 * (AC10, AC11); the chips (Retail, Wholesale, Losing, Not selling) and the Parties toggle; the item page (headline,
 * the Rate trends view embedded, profit by month, busy months, buyers and suppliers, links) and the party page.
 * Today's Needs attention lines (the old To do) are tested at the end.
 */
import fs from 'fs';
import path from 'path';
import * as O from '../../../tests/oracle/oracle.js';
import { InsightsManager } from '../modules/insights.js';
import { MoneyManager } from '../modules/money.js';
import { RateTrendsManager } from '../modules/rate-trends.js';
import { NeedsAttention } from '../modules/needs-attention.js';
import { DayManager } from '../modules/day.js';
import { AppState } from '../utils/state.js';
import { getInsightsContext, setInsightsContext, resetInsightsContextForTests } from '../utils/insights-context.js';
import { costDoubtAnomalies } from '../utils/anomalies.js';

const ROOT = path.resolve(__dirname, '../../..');
const FIX = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/fixtures/calculations/shop-month.json'), 'utf8'));
const NOW = O.timeOf(FIX.now);
const copy = (v) => JSON.parse(JSON.stringify(v));
const data = {
    items: FIX.items, purchases: FIX.purchases, wholesaleSales: FIX.wholesaleSales, retailSales: FIX.retailSales,
    stockAdjustments: FIX.stockAdjustments, expenses: FIX.expenses, withdrawals: FIX.withdrawals
};
const TEMPLATE = fs.readFileSync(path.join(ROOT, 'www/templates/insights.html'), 'utf8');
const RT_TEMPLATE = fs.readFileSync(path.join(ROOT, 'www/templates/rate-trends.html'), 'utf8');
const DAY_TEMPLATE = fs.readFileSync(path.join(ROOT, 'www/templates/day.html'), 'utf8');
const OCT = [new Date(2026, 9, 1).getTime(), new Date(2026, 9, 22).getTime()];
const num = (s) => Number(String(s).replace(/[^\d.-]/g, ''));
const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
const rice = FIX.items[0];
/** A purchase at ₹50/kg and a sale at ₹20/kg of Rice in October: sold below cost. */
const belowCost = () => {
    AppState.purchaseHistory.push({ id: 'pz', date: '2026-10-02', timestamp: new Date(2026, 9, 2).getTime(), grandTotal: 1000, items: [{ itemId: rice.id, name: rice.name, qty: 20, rate: 50, total: 1000 }] });
    AppState.retailSalesHistory.push({ id: 'rz', date: '2026-10-03', timestamp: new Date(2026, 9, 3).getTime(), total: 20, payment: { cash: 20 }, items: [{ itemId: rice.id, name: rice.name, qty: 1, rate: 20, total: 20 }] });
};
const rows = (id) => [...document.querySelectorAll(`#${id} tbody tr`)];

beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
    jest.setSystemTime(new Date(NOW));
    jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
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
    AppState.stock = {};
    AppState.stockReady = true;
    resetInsightsContextForTests();
    document.body.innerHTML = TEMPLATE + RT_TEMPLATE;
    document.getElementById('insights').classList.add('active');
    MoneyManager.snapshots = {};
    jest.spyOn(MoneyManager, 'loadSnapshots').mockResolvedValue();
    jest.spyOn(RateTrendsManager, 'init').mockResolvedValue();
    Object.assign(InsightsManager, { section: 'items', chip: '', search: '', sort: 'profit', partyKind: 'customers', partySearch: '', partySort: 'amount', party: null, trail: [], rateTrends: RateTrendsManager });
});
afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    RateTrendsManager.statsByItem = new Map();
    RateTrendsManager.chartData = null;
});

describe('Items and Parties == oracle (I1, I3, I4) and add up', () => {
    test('Items: sales per item equal the oracle and add up to M1 (AC10); the headline shows the same sales', () => {
        InsightsManager.init('items');
        const w = O.metrics(data, OCT);
        const list = rows('insightsItemsTable');
        expect(list.length).toBeGreaterThan(0);
        list.forEach(tr => expect(num(tr.children[2].textContent)).toBe(Math.round(w.I1_itemSales[tr.dataset.item || ''] || 0)));
        const sum = list.reduce((a, tr) => a + num(tr.children[2].textContent), 0);
        expect(Math.abs(sum - w.M1_sales)).toBeLessThanOrEqual(list.length);
        expect(num(document.querySelector('#insightsHeadline .metric-value').textContent)).toBe(Math.round(w.M1_sales));
        expect([...document.querySelectorAll('#insightsItemsTable thead th')].map(th => th.textContent).slice(0, 5)).toEqual(['Item', 'kg', 'Sales', 'Profit', '₹/kg']);
    });

    test('Sales | Purchases toggle shows one table; each equals the oracle (AC11)', () => {
        InsightsManager.init('parties');
        const w = O.metrics(data, OCT);
        rows('insightsCustomersTable').forEach(tr => expect(num(tr.children[3].textContent)).toBe(Math.round(w.I3_customers[tr.dataset.party])));
        expect(document.getElementById('insightsSuppliersTable').hidden).toBe(true);
        InsightsManager.setPartyKind('suppliers');
        expect(document.getElementById('insightsSuppliersTable').hidden).toBe(false);
        expect(document.getElementById('insightsCustomersTable').hidden).toBe(true);
        expect(document.querySelector('#insights [data-party-kind="suppliers"]').getAttribute('aria-pressed')).toBe('true');
        const sup = rows('insightsSuppliersTable');
        expect(sup.length).toBeGreaterThan(0);
        sup.forEach(tr => expect(num(tr.children[3].textContent)).toBe(Math.round(w.I4_suppliers[tr.dataset.party])));
        // Profit is a customers' column only
        expect(document.querySelector('#insightsSuppliersTable thead').textContent).not.toMatch(/Profit/);
    });

    test('the "add up" line shows only when they do not, as a closed warning', () => {
        InsightsManager.init('items');
        expect(document.getElementById('insightsChecks').textContent).toBe('');
        AppState.retailSalesHistory.push({ id: 'x', date: '2026-10-05', timestamp: new Date(2026, 9, 5).getTime(), total: 'not a number', items: [] });
        InsightsManager.render();
        expect(document.getElementById('insightsChecks').textContent).toBe('');
    });

    test('single home: every ₹ on Items, Parties, an item page and a party page is tagged', async () => {
        const { unexplainedValues } = await import('../utils/metric-registry.js');
        const page = () => unexplainedValues(document.getElementById('insights'));
        InsightsManager.init('items');
        expect(page()).toEqual([]);
        InsightsManager.setSection('parties');
        expect(page()).toEqual([]);
        InsightsManager.openItem(rice.id);
        expect(page()).toEqual([]);
        InsightsManager.openParty(rows('insightsItemParties')[0]?.dataset.party || '', 'customers');
        expect(page()).toEqual([]);
    });
});

describe('Items: search, sort, chips', () => {
    test('Losing keeps the items with a loss or a sale below cost, marked ⚠', () => {
        belowCost();
        InsightsManager.init('items');
        const all = rows('insightsItemsTable').length;
        InsightsManager.setChip('losing');
        const list = rows('insightsItemsTable');
        expect(list.length).toBeLessThan(all);
        expect(list.map(tr => tr.dataset.item)).toContain(rice.id);
        expect(list.find(tr => tr.dataset.item === rice.id).querySelector('.ins-flag').textContent).toBe('⚠');
        InsightsManager.setChip('losing');
        expect(InsightsManager.chip).toBe('');
        expect(rows('insightsItemsTable').length).toBe(all);
    });

    test('Not selling lists items in stock with no sale for 30 days, with the days', () => {
        const idle = FIX.items[FIX.items.length - 1];
        AppState.items.push({ id: 'itm_idle', name: 'Idle dal', hindiName: '', rates: [50] });
        AppState.stock = { itm_idle: { quantity: 40, rate: 50 }, [idle.id]: { quantity: 0, rate: 1 } };
        InsightsManager.init('items');
        InsightsManager.setChip('dead');
        const list = rows('insightsItemsTable');
        expect(list.map(tr => tr.dataset.item)).toEqual(['itm_idle']);
        expect(list[0].textContent).toMatch(/Idle dal/);
        expect(list[0].lastElementChild.textContent).toMatch(/d$/);
    });

    test('Retail / Wholesale chips: the table and the headline\'s sales are that type (I2)', () => {
        InsightsManager.init('items');
        const w = O.metrics(data, OCT);
        InsightsManager.setChip('retail');
        expect(num(document.querySelector('#insightsHeadline .metric-value').textContent)).toBe(Math.round(w.M1_retail));
        rows('insightsItemsTable').forEach(tr => expect(num(tr.children[2].textContent)).toBe(Math.round(w.I2_itemRetail[tr.dataset.item || ''] || 0)));
    });

    test('search filters by name; sort by kg orders the kg column', () => {
        InsightsManager.init('items');
        InsightsManager.setSearch(rice.name.slice(0, 3).toUpperCase());
        expect(rows('insightsItemsTable').map(tr => tr.dataset.item)).toEqual([rice.id]);
        InsightsManager.setSearch('');
        InsightsManager.setSort('kg');
        const kg = rows('insightsItemsTable').map(tr => num(tr.children[1].textContent));
        expect(kg).toEqual([...kg].sort((a, b) => b - a));
    });

    test('▲▼ shows only when the period before has data (its bills on the phone)', () => {
        InsightsManager.init('items');
        expect(document.querySelector('#insightsItemsTable thead').textContent).toMatch(/▲▼/);
        AppState.historyLoadedFrom = new Date(2026, 9, 1).getTime();
        InsightsManager.render();
        expect(document.querySelector('#insightsItemsTable thead').textContent).not.toMatch(/▲▼/);
        expect(document.querySelector('#insightsHeadline').textContent).not.toMatch(/[▲▼]/);
    });

    test('a role without profit sees no Profit column or tile', () => {
        AppState.userRole = 'manager';
        AppState.settings = { roleAccess: { manager: { profit: false } } };
        InsightsManager.init('items');
        expect(document.querySelector('#insightsItemsTable thead').textContent).not.toMatch(/Profit/);
        expect(document.querySelector('#insightsHeadline [data-perm="profit"]')).toBeNull();
    });
});

describe('item page (D-052)', () => {
    test('a tap opens it: headline, the embedded rate chart, profit by month bars, busy months, buyers, links', async () => {
        const mount = jest.spyOn(RateTrendsManager, 'mount');
        // 24 whole months of kg with April busy: "Busy: Apr"
        const months = {};
        for (let y = 2024; y <= 2026; y++) for (let m = 1; m <= 12; m++) months[`m${y}-${String(m).padStart(2, '0')}`] = { retail: { kg: m === 4 ? 500 : 100 }, wholesale: { kg: 0 } };
        RateTrendsManager.statsByItem = new Map([[rice.id, [{ itemId: rice.id, months }]]]);
        InsightsManager.init('items');
        rows('insightsItemsTable').find(tr => tr.dataset.item === rice.id).click();
        await flush();
        expect(InsightsManager.section).toBe('item');
        expect(getInsightsContext().itemId).toBe(rice.id);
        expect(document.querySelector('[data-insights-pane="item"]').hidden).toBe(false);
        expect(document.getElementById('insightsTabs').hidden).toBe(true);
        expect(document.getElementById('insightsBackTitle').textContent).toBe(rice.name);
        expect(document.getElementById('insightsItemHead').textContent).toMatch(/Profit.*Margin\/kg.*Kg sold/);
        expect(mount).toHaveBeenCalledWith(document.getElementById('insightsTrendsHost'), expect.objectContaining({ itemId: rice.id, embed: true }));
        expect(document.getElementById('insightsTrendsHost').classList.contains('rt-embed')).toBe(true);
        expect(document.querySelectorAll('#insightsItemProfit svg rect.ins-bar').length).toBeGreaterThan(0);
        expect(document.getElementById('insightsItemBusy').textContent).toMatch(/Busy: Apr/);
        expect(document.getElementById('insightsItemParties').textContent).toMatch(/Sold to/);
        expect([...document.querySelectorAll('#insightsItemLinks button')].map(b => b.textContent)).toEqual(['Stock history ›', 'Bills ›']);
        InsightsManager.back();
        expect(InsightsManager.section).toBe('items');
    });

    test('Rates: every preset rate per kind from Items & rates; Edit rate opens the item sheet over the page', async () => {
        Object.assign(AppState.items.find(i => i.id === rice.id), { rates: [20, 21.5], saleRates: [30], wholesaleRates: [] });
        InsightsManager.openItem(rice.id);
        await flush();
        expect(document.getElementById('insightsItemRatesCard').hidden).toBe(false);
        expect([...document.querySelectorAll('#insightsItemRates tr')].map(r => r.textContent)).toEqual(['Buy2021.50', 'Retail30', 'Wholesale—']);
        window.app = { items: { openEditModal: jest.fn() } };
        await InsightsManager.editRates();
        expect(window.app.items.openEditModal).toHaveBeenCalledWith(rice.id);
        delete window.app;
    });

    test('no busy line under 12 whole months of data', async () => {
        RateTrendsManager.statsByItem = new Map([[rice.id, [{ itemId: rice.id, months: { 'm2026-09': { retail: { kg: 100 }, wholesale: { kg: 0 } } } }]]]);
        InsightsManager.openItem(rice.id);
        await flush();
        expect(document.getElementById('insightsItemBusy').hidden).toBe(true);
    });

    test('old sections: To do and Seasons open Items; Rate trends opens the item page when an item is chosen', () => {
        InsightsManager.init('actions');
        expect(InsightsManager.section).toBe('items');
        InsightsManager.init('trends');
        expect(InsightsManager.section).toBe('items');
        setInsightsContext({ itemId: rice.id });
        InsightsManager.init('traffic');
        expect(InsightsManager.section).toBe('item');
    });
});

describe('party page (D-052)', () => {
    test('a party row opens it: amount, profit, due, items they buy, Ledger and Share statement', () => {
        InsightsManager.init('parties');
        const row = rows('insightsCustomersTable').find(tr => tr.dataset.party);
        row.click();
        expect(InsightsManager.section).toBe('party');
        expect(InsightsManager.party.key).toBe(row.dataset.party);
        const head = document.getElementById('insightsPartyHead').textContent;
        expect(head).toMatch(/Amount.*Bills.*Profit.*Due/);
        expect(num(head.split('Bills')[0])).toBe(num(row.children[3].textContent));
        expect(rows('insightsPartyItems').length).toBeGreaterThan(0);
        expect(document.getElementById('insightsPartyLinks').textContent).toMatch(/Ledger ›.*Share statement ›/);
        InsightsManager.back();
        expect(InsightsManager.section).toBe('parties');
    });

    test('D-060: a party with a due has Dues ›, which opens Dues on that party (Dues left the tab bar)', async () => {
        InsightsManager.init('parties');
        const withDue = rows('insightsCustomersTable').find(tr => tr.dataset.party && tr.children[5].textContent.trim() !== '—');
        withDue.click();
        expect(document.getElementById('insightsPartyLinks').textContent).toMatch(/Dues ›/);
        const calls = [];
        window.app = {
            nav: { showTab: jest.fn(async (t) => { calls.push(['showTab', t]); }) },
            outstanding: { filterDue: (f, o) => calls.push(['filterDue', f, o]), openParty: (k) => calls.push(['openParty', k]) }
        };
        try {
            const done = InsightsManager.partyLink('dues', withDue.dataset.party);
            await flush();
            jest.advanceTimersByTime(200);
            await done;
            expect(calls).toEqual([['showTab', 'due'], ['filterDue', 'sale', { once: true }], ['openParty', withDue.dataset.party]]);
        } finally { delete window.app; }
    });
});

describe('item and party links (D-052)', () => {
    afterEach(() => { delete window.app; });

    test('Share statement draws this party\'s ledger before sharing it; Stock history opens the item\'s dialog', async () => {
        const calls = [];
        const rec = (name) => jest.fn(async (...a) => { calls.push([name, ...a]); });
        window.app = {
            nav: { showTab: rec('showTab') },
            statements: { selectParty: rec('selectParty'), open: rec('open'), shareWhatsApp: rec('share') },
            items: { openEditModal: rec('openEditModal'), showStockHistory: rec('showStockHistory') }
        };
        InsightsManager.party = { key: 'hotel k', kind: 'customers' };
        await InsightsManager.partyLink('share', 'hotel k');
        expect(calls.map(c => c[0])).toEqual(['selectParty', 'showTab', 'open', 'share']);
        expect(calls[0]).toEqual(['selectParty', 'hotel k', 'customer', 'insights-party']);
        calls.length = 0;
        await InsightsManager.itemLink('stock', rice.id);
        expect(calls).toEqual([['openEditModal', rice.id], ['showStockHistory']]);
    });

    test('a role that may not see Rate trends does not open an item page from a row', () => {
        AppState.userRole = 'staff';
        AppState.settings = { roleAccess: { staff: { analytics: true } } };
        InsightsManager.init('items');
        rows('insightsItemsTable').find(tr => tr.dataset.item)?.click();
        expect(InsightsManager.section).toBe('items');
        expect(InsightsManager.openItem(rice.id)).toBeUndefined();
        expect(InsightsManager.section).toBe('items');
    });
});

describe('Today › Needs attention (the old To do, D-052)', () => {
    beforeEach(() => {
        document.body.innerHTML = DAY_TEMPLATE;
        Object.assign(NeedsAttention, { seasonDocs: null, seasonLoading: null, seasonFailedAt: 0 });
        DayManager.attentionOpen = false;
    });

    test('lines for below cost, low profit and not selling, the top 3 then "+N more"; a line opens the item page', async () => {
        belowCost();
        AppState.items.push({ id: 'itm_idle', name: 'Idle dal', hindiName: '', rates: [50] });
        AppState.stock = { itm_idle: { quantity: 40, rate: 50 } };
        // A low-profit item: ₹6,000 sold at ₹1 per ₹100
        AppState.items.push({ id: 'itm_thin', name: 'Thin margin', hindiName: '', rates: [99] });
        AppState.purchaseHistory.push({ id: 'pt', date: '2026-10-04', timestamp: new Date(2026, 9, 4).getTime(), grandTotal: 5940, items: [{ itemId: 'itm_thin', name: 'Thin margin', qty: 60, rate: 99, total: 5940 }] });
        AppState.salesHistory.push({ id: 'wt', date: '2026-10-05', timestamp: new Date(2026, 9, 5).getTime(), total: 6000, payment: { cash: 6000 }, items: [{ itemId: 'itm_thin', name: 'Thin margin', quantity: 60, rate: 100, total: 6000 }] });
        const { rows: lines } = NeedsAttention.compute(new Date(NOW));
        expect(lines.map(r => r.kind)).toEqual(expect.arrayContaining(['below', 'low', 'dead']));
        expect(lines.find(r => r.kind === 'below').text).toMatch(new RegExp(`^${rice.name}: sold below cost, −₹`));
        expect(lines.find(r => r.kind === 'low').text).toBe('Thin margin: only ₹1 profit per ₹100');
        expect(lines.find(r => r.kind === 'dead').text).toBe('1 item not selling for 30 days');

        DayManager.renderAttention(NeedsAttention);
        const host = document.getElementById('todayInsightAttention');
        expect(host.hidden).toBe(false);
        const shown = [...host.querySelectorAll('.today-na-tap')].filter(b => !b.hidden);
        expect(shown.length).toBe(Math.min(3, lines.length));
        if (lines.length > 3) expect(document.getElementById('todayNaMore').textContent).toBe(`+${lines.length - 3} more`);
        window.app = { insights: { openItem: jest.fn() }, nav: { showTab: jest.fn() } };
        await DayManager.openAttention(0);
        expect(window.app.insights.openItem).toHaveBeenCalledWith(lines[0].itemKey, 'items');
        delete window.app;
    });

    test('stock up before the season: "Mahua season in N weeks: stock up"', () => {
        const busy = new Date(2026, 10, 1).getMonth();
        const months = {};
        for (let y = 2024; y <= 2026; y++) for (let m = 1; m <= 12; m++) months[`m${y}-${String(m).padStart(2, '0')}`] = { retail: { kg: m === busy + 1 ? 900 : 100 }, wholesale: { kg: 0 } };
        AppState.items = AppState.items.map(i => (i.id === rice.id ? { ...i, name: 'Mahua' } : i));
        AppState.stock = { [rice.id]: { quantity: 1, rate: 30 } };
        NeedsAttention.seasonDocs = [{ itemId: rice.id, months }];
        const line = NeedsAttention.compute(new Date(NOW)).rows.find(r => r.kind === 'stock');
        expect(line.text).toMatch(/^Mahua season in \d+ weeks: stock up$/);
    });

    test('a cost in doubt is not a line: it goes to the Anomalies list as "Sold with cost not known"', () => {
        AppState.items = AppState.items.map(i => (i.id === rice.id ? { ...i, rates: [40] } : i));
        AppState.purchaseHistory.push({ id: 'pbad', billNumber: 'P-BAD', date: '2026-10-02', timestamp: new Date(2026, 9, 2).getTime(), grandTotal: 4000000, items: [{ itemId: rice.id, name: rice.name, qty: 1000, rate: 4000, total: 4000000 }] });
        const res = NeedsAttention.compute(new Date(NOW));
        expect(res.rows.some(r => r.kind === 'below' && r.itemKey === rice.id)).toBe(false);
        expect(res.problems).toEqual([expect.objectContaining({ type: 'cost-unknown', refKind: 'bill', refId: 'pbad', billType: 'purchase', billNumber: 'P-BAD', item: rice.name })]);
        expect(costDoubtAnomalies([{ itemKey: 'k', item: 'X', itemHi: '', qty: 2, billId: null, billNo: '' }], NOW)[0]).toMatchObject({ refKind: 'stock', refId: 'k' });
    });

    test('a role without Insights gets no lines; without profit no ₹ lines', () => {
        belowCost();
        AppState.userRole = 'manager';
        AppState.settings = { roleAccess: { manager: { profit: false } } };
        expect(NeedsAttention.compute(new Date(NOW)).rows.some(r => r.kind === 'below' || r.kind === 'low')).toBe(false);
        AppState.userRole = 'staff';
        AppState.settings = {};
        DayManager.scheduleAttention();
        expect(document.getElementById('todayInsightAttention').hidden).toBe(true);
    });
});
