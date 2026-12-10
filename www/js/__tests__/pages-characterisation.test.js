/**
 * @fileoverview Characterisation of the Stock, Insights, Money, Outstanding
 * (aging) and Statements screens (docs/calculations.md S1–S4, I*, M*, O*, ST*),
 * pinned before their maths moved into utils/calc/stock.js,
 * utils/business-metrics.js and utils/dates.js. Each "today" is an edge of the
 * calendar (the 1st, 31 Jan, 29 Feb, 31 Mar, 1 Jan) with a generated two-year
 * shop ending that day; a hand-made stock case covers merged / unmatched
 * buckets, staff and legacy adjustments. A change here is a change on screen.
 * `PAGES_RECORD=1 npx jest pages-characterisation` rewrites
 * tests/fixtures/calculations/pages-pinned.expected.json (only for an intended
 * change; say why in the PR).
 */
import fs from 'fs';
import path from 'path';
import { generateShop } from '../../../tests/fixtures/generator.js';
import { StockManager } from '../modules/stock.js';
import { InsightsManager } from '../modules/insights.js';
import { MoneyManager } from '../modules/money.js';
import { OutstandingManager } from '../modules/outstanding.js';
import { StatementsManager } from '../modules/statements.js';
import { FirebaseService } from '../firebase/firestore-service.js';
import { UIManager } from '../ui/ui-manager.js';
import { AppState } from '../utils/state.js';
import { computeStock } from '../utils/stock-replay.js';
import { setInsightsContext, resetInsightsContextForTests, getInsightsContext } from '../utils/insights-context.js';
import { moneySummary } from '../utils/business-metrics.js';
import { setLang } from '../i18n/index.js';
import { buildSnapshot, lastMonthKeys, monthBounds } from '../utils/month-snapshots.js';

const ROOT = path.resolve(__dirname, '../../..');
const EXPECTED_FILE = path.join(ROOT, 'tests/fixtures/calculations/pages-pinned.expected.json');
const RECORD = !!process.env.PAGES_RECORD;
const EXPECTED = RECORD ? {} : JSON.parse(fs.readFileSync(EXPECTED_FILE, 'utf8'));
const template = (name) => fs.readFileSync(path.join(ROOT, `www/templates/${name}.html`), 'utf8');
const TEMPLATES = {
    stock: template('stock'), insights: template('insights'), money: template('money'),
    due: template('due'), statements: template('statements')
};
const copy = (v) => JSON.parse(JSON.stringify(v));
const squash = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

/** Edge "today"s (local IST). */
const NOWS = {
    first: '2026-11-01T10:00:00',
    jan31: '2027-01-31T15:30:00',
    leapDay: '2028-02-29T12:00:00',
    mar31: '2027-03-31T18:00:00',
    jan1: '2027-01-01T09:00:00'
};
const HISTORY_DAYS = 730;

const pad = (n) => String(n).padStart(2, '0');
const isoDay = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

const shops = {};
/** Two years of generated shop ending the day after `now` (so "today" has bills). */
function shopFor(name) {
    if (shops[name]) return shops[name];
    const now = new Date(NOWS[name]);
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (HISTORY_DAYS - 1));
    const shop = generateShop({ seed: 7, years: HISTORY_DAYS / 365, start: isoDay(start), activity: 0.3, openingRate: 1 });
    shops[name] = shop;
    return shop;
}

/** rateStats-like year docs (RT4 months) with a fixed season shape per item. */
function seasonDocs(items, now) {
    const docs = [];
    const y = now.getFullYear();
    items.forEach((item, n) => {
        [y - 2, y - 1, y].forEach(year => {
            const months = {};
            for (let m = 0; m < 12; m++) {
                const kg = Math.round(40 + 30 * (n + 1) * (1 + Math.sin((m + n * 2) / 1.9)));
                months[`m${year}-${pad(m + 1)}`] = { retail: { kg: kg / 4 }, wholesale: { kg: (kg * 3) / 4 } };
            }
            docs.push({ itemId: item.id, year: String(year), months });
        });
    });
    return docs;
}

function loadShop(shop, { loadedFrom = 0 } = {}) {
    AppState.items = copy(shop.items);
    AppState.purchaseHistory = copy(shop.purchases);
    AppState.salesHistory = copy(shop.wholesaleSales);
    AppState.retailSalesHistory = copy(shop.retailSales);
    AppState.stockAdjustments = copy(shop.stockAdjustments);
    AppState.expensesHistory = copy(shop.expenses);
    AppState.withdrawalsHistory = copy(shop.withdrawals);
    AppState.historyLoadedFrom = loadedFrom;
    AppState.userRole = 'owner';
    AppState.settings = {};
    AppState.stockReady = true;
    AppState.stockApprox = null;
    AppState.stock = computeStock({
        purchases: AppState.purchaseHistory, wholesaleSales: AppState.salesHistory,
        retailSales: AppState.retailSalesHistory, stockAdjustments: AppState.stockAdjustments
    }, AppState.items);
}

/** id → squashed text of every element with an id that holds no other element with an id. */
function leafTexts(root) {
    const out = {};
    root.querySelectorAll('[id]').forEach(el => {
        if (el.querySelector('[id]')) return;
        const text = squash(el.textContent);
        if (text) out[el.id] = text;
    });
    return out;
}

function pin(key, got) {
    if (RECORD) EXPECTED[key] = got;
    else expect(got).toEqual(EXPECTED[key]);
}

beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
    jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.spyOn(UIManager, 'withLoading').mockImplementation(async (fn) => fn());
    // an owner phone whose personal expense listener delivered its rows (#98)
    jest.spyOn(FirebaseService, 'personalRowsLoaded').mockReturnValue(true);
    localStorage.clear();
    resetInsightsContextForTests();
    MoneyManager.snapshots = {};
    MoneyManager.snapshotsLoaded = true;
    MoneyManager.sessionCache = new Map();
    MoneyManager.drawerCache = null;
    MoneyManager.summaryCache = { sig: null, map: new Map(), computed: 0 };
    MoneyManager.section = 'profit';
    MoneyManager.sharedAccounts = { state: 'idle', list: null, map: null };
    jest.spyOn(FirebaseService, 'loadWorthAccounts').mockResolvedValue({});
});
afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    delete window.FirebaseService;
});
afterAll(() => {
    if (RECORD) fs.writeFileSync(EXPECTED_FILE, `${JSON.stringify(EXPECTED, null, 2)}\n`);
});

// ---------------------------------------------------------------- Stock (S1–S4)

const STOCK_ITEMS = [
    { id: 'i-rice', name: 'Rice', hindiName: 'चावल' },
    { id: 'i-wheat', name: 'Wheat', hindiName: 'गेहूं' },
    { id: 'i-dal', name: 'Dal', hindiName: '' },
    { id: 'i-zero', name: 'Zero', hindiName: '' },
    { id: 'i-salt', name: 'Salt', hindiName: '' }
];
const STOCK = {
    'i-rice': { quantity: 120.5, rate: 31.333333 },
    'rice ': { quantity: 12.4, rate: 33.5 },
    'गेहूं': { quantity: 40, rate: 26 },
    'i-dal': { quantity: 0.04, rate: 0 },
    'i-zero': { quantity: 0, rate: 50 },
    'i-salt': { quantity: 3.333, rate: 7.777 },
    'ghost item': { quantity: -3.5, rate: 0 },
    'old name': { quantity: 7.25, rate: 12.75 }
};
const T0 = new Date('2027-01-31T15:30:00').getTime();
const ADJUSTMENTS = [
    { id: 'a1', itemId: 'i-rice', itemName: 'Rice', adjustType: 'add', quantity: 10, rate: 30, previousStock: 110.5, newStock: 120.5, reason: 'found', date: '31/01/2027, 10:00:00 am', timestamp: T0 - 1000, createdByName: 'Owner' },
    { id: 'a2', itemId: 'i-wheat', itemName: 'Wheat', adjustType: 'remove', quantity: 2, rate: 0, previousStock: 42, newStock: 40, reason: 'spoiled', date: '30/01/2027', timestamp: T0 - 2000 },
    { id: 'a3', itemName: 'Dal', date: '2026-12-01', timestamp: T0 - 3000 },
    { id: 'a4', itemId: 'i-rice', itemName: 'Rice', adjustType: 'set', quantity: 0.01, rate: 30, previousStock: 0, newStock: 0.01, reason: 'count', date: '2026-11-30', timestamp: T0 - 4000 },
    { id: 'a5', itemId: 'i-dal', itemName: 'Dal', adjustType: 'remove', quantity: 5, rawQuantity: 8, rate: 0, previousStock: 5, newStock: 0, date: '2026-11-29', timestamp: T0 - 5000 },
    { id: 'a6', itemName: 'old name', adjustType: 'add', quantity: '3', rate: 0, previousStock: 4.25, newStock: 7.25, date: '2026-11-28', timestamp: T0 - 6000 },
    { id: 'a7', itemId: 'i-salt', itemName: 'Salt', adjustType: 'add', quantity: 1.111, rate: 7.777, previousStock: 2.222, newStock: 3.333, date: '2026-11-27', timestamp: T0 - 7000 }
];

function stockPage({ role = 'owner' } = {}) {
    document.body.innerHTML = TEMPLATES.stock;
    jest.setSystemTime(new Date(T0));
    AppState.items = copy(STOCK_ITEMS);
    AppState.userRole = role;
    AppState.settings = {};
    AppState.stockReady = true;
    AppState.stockApprox = null;
    AppState.stockAdjustments = copy(ADJUSTMENTS);
    AppState.purchaseHistory = [];
    AppState.salesHistory = [];
    AppState.retailSalesHistory = [];
    AppState.historyLoadedFrom = 0;
    jest.spyOn(FirebaseService, 'getStock').mockImplementation(async () => copy(STOCK));
}

async function stockScreen() {
    await StockManager.renderStock();
    const list = [...document.querySelectorAll('#stockList [data-stock-item]')].map(el => squash(el.textContent));
    await StockManager.renderAdjustmentHistory();
    const adjustments = [...document.querySelectorAll('#adjustmentHistory [data-history-item]')].map(el => squash(el.textContent));
    await StockManager.renderDeadStock();
    const dead = { summary: squash(document.getElementById('deadStockSummary').textContent), rows: [...document.querySelectorAll('#deadStockList [data-stock-item]')].map(el => squash(el.textContent)) };
    const current = {};
    StockManager.loadAdjustItemsDropdown();
    for (const item of [...STOCK_ITEMS, { id: '' }]) {
        document.getElementById('adjustItem').value = item.id;
        StockManager.loadAdjustItemStock();
        const shown = document.getElementById('avgRateDisplay').style.display;
        current[item.id || '(none)'] = { stock: document.getElementById('currentStockDisplay').textContent, avgRate: shown === 'none' ? null : document.getElementById('avgRateValue').textContent };
    }
    return { list, adjustments, dead, current };
}

describe('Stock screen, pinned (S1–S4, adjustment value)', () => {
    test('owner: rows, value, average rate, adjustment values', async () => {
        stockPage();
        pin('stock.owner', await stockScreen());
    });

    test('staff: real kg (U-09), value and rate per Roles & access', async () => {
        stockPage({ role: 'staff' });
        await StockManager.renderStock();
        pin('stock.staff', [...document.querySelectorAll('#stockList [data-stock-item]')].map(el => squash(el.textContent)));
    });

    test('Not selling in Hindi: the average rate is Hindi too, no English "avg" (#92)', async () => {
        stockPage();
        setLang('hi');
        try {
            await StockManager.renderDeadStock();
            const rows = [...document.querySelectorAll('#deadStockList [data-stock-item]')].map(el => squash(el.textContent)).join(' | ');
            expect(rows).toContain('औसत ₹31.3/kg');
            expect(rows).not.toMatch(/avg/i);
        } finally {
            setLang('en');
        }
    });

    test.each(Object.keys(NOWS))('generated shop, %s: stock rows and dead stock', async (name) => {
        document.body.innerHTML = TEMPLATES.stock;
        jest.setSystemTime(new Date(NOWS[name]));
        loadShop(shopFor(name));
        const stock = copy(AppState.stock);
        jest.spyOn(FirebaseService, 'getStock').mockImplementation(async () => copy(stock));
        await StockManager.renderStock();
        const list = [...document.querySelectorAll('#stockList [data-stock-item]')].map(el => squash(el.textContent));
        await StockManager.renderDeadStock();
        const dead = { summary: squash(document.getElementById('deadStockSummary').textContent), rows: [...document.querySelectorAll('#deadStockList [data-stock-item]')].map(el => squash(el.textContent)) };
        AppState.stockAdjustments = AppState.stockAdjustments.slice(-8);
        await StockManager.renderAdjustmentHistory();
        const adjustments = [...document.querySelectorAll('#adjustmentHistory [data-history-item]')].map(el => squash(el.textContent));
        pin(`stock.${name}`, { list, dead, adjustments });
    });
});

// ---------------------------------------------------------------- Insights (I*)

/** Rate trends as the item page sees it, without its reads (the chart itself is pinned by its own tests). */
const fakeRateTrends = (shop, now) => ({
    meta: undefined, chartData: null, statsByItem: new Map(shop.items.map(i => [i.id, seasonDocs([i], now)])),
    itemFlag: () => '', home: () => {}, mount: async () => {}
});

function insightsPage(name, { loadedFrom = 0 } = {}) {
    document.body.innerHTML = TEMPLATES.insights;
    document.getElementById('insights').classList.add('active');
    const now = new Date(NOWS[name]);
    jest.setSystemTime(now);
    const shop = shopFor(name);
    loadShop(shop, { loadedFrom });
    jest.spyOn(MoneyManager, 'loadSnapshots').mockResolvedValue();
    Object.assign(InsightsManager, {
        section: 'items', chip: '', search: '', sort: 'profit', partyKind: 'customers', partySearch: '', partySort: 'amount',
        party: null, trail: [], rateTrends: fakeRateTrends(shop, now)
    });
    return now;
}

const insightsTexts = () => leafTexts(document.getElementById('insights'));

describe('Insights screen, pinned (I1–I5, I13, I14; D-052)', () => {
    test.each(Object.keys(NOWS))('%s: every section', async (name) => {
        insightsPage(name);
        const got = {};
        InsightsManager.init('items');
        got.items = insightsTexts();
        InsightsManager.setChip('retail');
        got.itemsRetail = squash(document.getElementById('insightsItemsTable').textContent);
        InsightsManager.setChip('losing');
        got.itemsLosing = squash(document.getElementById('insightsItemsTable').textContent);
        InsightsManager.setChip('dead');
        got.itemsDead = squash(document.getElementById('insightsItemsTable').textContent);
        InsightsManager.setChip('dead');
        InsightsManager.setSection('parties');
        got.customers = insightsTexts();
        InsightsManager.setPartyKind('suppliers');
        got.suppliers = squash(document.getElementById('insightsSuppliersTable').textContent);
        InsightsManager.setPartyKind('customers');
        const item = document.querySelector('#insightsItemsTable [data-item]')?.dataset.item || AppState.items[0].id;
        InsightsManager.openItem(item);
        await flush();
        got.item = insightsTexts();
        const party = document.querySelector('#insightsItemParties [data-party]');
        if (party) {
            InsightsManager.openParty(party.dataset.party, party.dataset.partyKind);
            got.party = insightsTexts();
        }
        InsightsManager.setSection('items');
        ['last-30', 'this-year', 'last-year'].forEach(preset => {
            InsightsManager.setPreset(preset);
            got[`items.${preset}`] = { label: document.getElementById('insightsPeriodLabel').textContent, headline: squash(document.getElementById('insightsHeadline').textContent), checks: squash(document.getElementById('insightsChecks').textContent) };
        });
        pin(`insights.${name}`, got);
    });

    test.each(Object.keys(NOWS))('%s: month steps', (name) => {
        insightsPage(name, { loadedFrom: 1 });
        InsightsManager.init('items');
        const got = { steps: [] };
        setInsightsContext({ preset: 'this-month' });
        for (const dir of [-1, -1, -1, 1, 1, 1, 1]) {
            InsightsManager.step(dir);
            got.steps.push(getInsightsContext().preset);
        }
        setInsightsContext({ preset: 'this-year' });
        InsightsManager.step(-1);
        got.steps.push(getInsightsContext().preset);
        pin(`insights.${name}.dates`, got);
    });

    test.each(Object.keys(NOWS))('%s: a phone\'s window, older months from month snapshots', (name) => {
        const now = insightsPage(name);
        const src = { purchases: AppState.purchaseHistory, wholesaleSales: AppState.salesHistory, retailSales: AppState.retailSalesHistory };
        lastMonthKeys(now.getTime(), 16).slice(0, 14).forEach(k => {
            const r = monthBounds(k);
            MoneyManager.snapshots[k] = buildSnapshot(k, moneySummary(InsightsManager.input(r.from), r, { detail: true }), src, now.getTime());
        });
        AppState.historyLoadedFrom = new Date(now.getFullYear(), now.getMonth() - 1, 1).getTime();
        Object.values(AppState.stock).forEach((s, i) => { s.quantity = 3 + i * 7.5; });
        const got = {};
        setInsightsContext({ preset: 'last-month' });
        InsightsManager.init('items');
        got.items = squash(document.getElementById('insightsItemsTable').textContent);
        InsightsManager.openItem(AppState.items[0].id);
        got.itemProfit = document.getElementById('insightsItemProfit').innerHTML;
        InsightsManager.setSection('parties');
        got.parties = squash(document.getElementById('insightsCustomersTable').textContent);
        pin(`insights.${name}.window`, got);
    });
});

// ---------------------------------------------------------------- Money (M*)

function moneyPage(name, { loadedFrom = 0 } = {}) {
    document.body.innerHTML = TEMPLATES.money;
    document.getElementById('money').classList.add('active');
    const now = new Date(NOWS[name]);
    jest.setSystemTime(now);
    const shop = shopFor(name);
    loadShop(shop, { loadedFrom });
    const asked = [];
    jest.spyOn(FirebaseService, 'loadCashSessionsBetween').mockImplementation(async (a, b) => {
        asked.push(`${a}|${b}`);
        return copy(shop.sessions.filter(s => s.date >= a && s.date <= b));
    });
    return { now, asked, shop };
}

describe('Money screen, pinned (M1–M18, net worth, day chart)', () => {
    test.each(Object.keys(NOWS))('%s: every section, full history', async (name) => {
        const { asked } = moneyPage(name);
        // the shared accounts (#74, settings/accounts)
        FirebaseService.loadWorthAccounts.mockResolvedValue({
            a1: { name: 'Bank', balance: 12345.678, type: 'asset' }, a2: { name: 'Loan', balance: 5000.5, type: 'liability' }, a3: { name: 'Odd', balance: 'x', type: 'asset' }
        });
        const got = {};
        MoneyManager.init('profit');
        for (const section of ['labour', 'profit', 'cash', 'inout', 'spending', 'worth']) {
            MoneyManager.setSection(section);
            await flush();
            MoneyManager.render();
        }
        got.texts = leafTexts(document.getElementById('money'));
        // The charts (D-050) are canvas: their bars, as each one's tooltip says them
        const tips = (name) => (MoneyManager.chart(name).data?.points || []).map(p => squash([MoneyManager.chart(name).tipModel(p).date, ...MoneyManager.chart(name).tipModel(p).lines].join(' ')));
        got.inChart = tips('in');
        got.outChart = tips('out');
        got.salesChart = tips('sales');
        got.profitChart = tips('profit');
        got.worthChart = tips('worth');
        got.accountsTotal = MoneyManager.accountsTotal();
        got.sessionsAsked = asked;
        pin(`money.${name}`, got);
    });

    test.each(Object.keys(NOWS))('%s: other periods, steps and the loaded window', async (name) => {
        const { now, asked } = moneyPage(name);
        const got = { presets: {}, steps: [] };
        MoneyManager.init('cash');
        for (const preset of ['last-30', 'this-year', 'last-year', 'last-month']) {
            MoneyManager.setPreset(preset);
            await flush();
            got.presets[preset] = {
                label: document.getElementById('moneyPeriodLabel').textContent,
                net: document.getElementById('moneyNetCash').textContent,
                chart: ['in', 'out'].map(c => (MoneyManager.chart(c).data?.points || []).map(p => `${p.key} ${p.values.cash} ${p.values.online}`).join(' ')).join(' | ')
            };
        }
        setInsightsContext({ preset: 'this-month' });
        for (const dir of [-1, -1, -1, 1, 1, 1, 1]) {
            MoneyManager.step(dir);
            got.steps.push(getInsightsContext().preset);
        }
        // A phone's window: from the 1st of the previous month; sessions are read for the period.
        AppState.historyLoadedFrom = new Date(now.getFullYear(), now.getMonth() - 1, 1).getTime();
        MoneyManager.sessionCache = new Map();
        MoneyManager.summaryCache = { sig: null, map: new Map(), computed: 0 };
        setInsightsContext({ preset: 'this-month' });
        MoneyManager.render();
        await flush();
        got.windowed = { net: document.getElementById('moneyNetCash').textContent, in: document.getElementById('moneyIn').textContent };
        got.sessionsAsked = asked;
        pin(`money.${name}.periods`, got);
    });
});

// ---------------------------------------------------------------- Outstanding aging (O1–O4)

describe('Outstanding aging, pinned (O1–O4, ages)', () => {
    test.each(Object.keys(NOWS))('%s: payables and receivables (all, retail, wholesale; #125) with their ages', (name) => {
        document.body.innerHTML = TEMPLATES.due;
        jest.setSystemTime(new Date(NOWS[name]));
        loadShop(shopFor(name));
        const got = {};
        ['purchase', 'sale', 'retail', 'wholesale'].forEach(kind => {
            OutstandingManager.filterDue(kind);
            got[kind] = {
                aging: squash(document.getElementById('dueAging').textContent),
                ages: [...document.querySelectorAll('#dueList [data-history-item]')].map(el => `${squash(el.querySelector('.history-header').textContent)} | ${squash(el.querySelector('.aging-age').textContent)}`)
            };
        });
        pin(`outstanding.${name}`, got);
    });
});

// ---------------------------------------------------------------- Statements periods (ST1, ST2, ST5)

describe('Statements periods, pinned (day book, month, CSV)', () => {
    const docOf = () => {
        const c = StatementsManager.current;
        return { title: c.title, share: c.share, text: squash(document.getElementById('statementsDoc').textContent).slice(0, 4000), rows: c.csvRows.length, first: c.csvRows.slice(0, 3), last: c.csvRows.slice(-3) };
    };
    const dayDocOf = (c) => {
        const box = document.createElement('div');
        box.innerHTML = c.html;
        return { title: c.title, share: c.share, text: squash(box.textContent).slice(0, 4000), rows: c.csvRows.length, first: c.csvRows.slice(0, 3), last: c.csvRows.slice(-3) };
    };
    test.each(Object.keys(NOWS))('%s: default periods, a month end and the month list', (name) => {
        document.body.innerHTML = TEMPLATES.statements;
        jest.setSystemTime(new Date(NOWS[name]));
        loadShop(shopFor(name));
        jest.spyOn(FirebaseService, 'loadCashSessionsBetween').mockResolvedValue([]);
        Object.assign(StatementsManager, { kind: null, month: null, partyKind: 'customer', partyKey: null, itemKey: null, csvFrom: null, csvTo: null, current: null });
        const got = {};
        // History's day book (D-044): today, or yesterday when today has nothing yet (the old default)
        const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        const now = new Date(NOWS[name]);
        const today = StatementsManager.dayBookDoc(iso(now));
        got.day = dayDocOf(today.csvRows.length ? today : StatementsManager.dayBookDoc(iso(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1))));
        got.dayFeb28 = dayDocOf(StatementsManager.dayBookDoc('2027-02-28'));
        StatementsManager.open('month');
        got.month = docOf();
        got.monthOptions = [...document.querySelectorAll('#statementsControls option')].map(o => `${o.value}=${o.textContent}`);
        StatementsManager.open('csv');
        got.csv = docOf();
        got.csvRange = [StatementsManager.csvFrom, StatementsManager.csvTo];
        StatementsManager.set('csvFrom', '2027-01-31');
        StatementsManager.set('csvTo', '2027-03-01');
        got.csvJanToMar = docOf();
        pin(`statements.${name}`, got);
    });

    test('item statement: the closing average cost shows at most one decimal on screen; the shared text keeps paise (MONEY-TEXT)', () => {
        document.body.innerHTML = TEMPLATES.statements;
        jest.setSystemTime(new Date(NOWS[Object.keys(NOWS)[0]]));
        loadShop(shopFor(Object.keys(NOWS)[0]));
        const bill = (id, itemId, rate) => ({ ...AppState.purchaseHistory[0], id, items: [{ itemId, name: itemId, qty: 10, rate, total: 10 * rate }] });
        AppState.items = [{ id: 'lah', name: 'Lah' }, { id: 'seed', name: 'Seed' }];
        AppState.purchaseHistory = [bill('p-lah', 'lah', 2400), bill('p-seed', 'seed', 24.5)];
        Object.assign(AppState, { salesHistory: [], retailSalesHistory: [], stockAdjustments: [] });
        Object.assign(StatementsManager, { kind: null, partyKind: 'customer', partyKey: null, itemKey: null, current: null });
        const closing = (id) => {
            StatementsManager.itemKey = id;
            const c = StatementsManager.renderItem();
            const box = document.createElement('div');
            box.innerHTML = c.html;
            return { share: c.share.split('\n')[1], screen: squash(box.textContent) };
        };
        const lah = closing('lah');
        expect(lah.share).toBe('10 kg at ₹2,400.00/kg = ₹24,000');
        expect(lah.screen).toContain('10 kg at ₹2,400/kg = ₹24,000');
        const seed = closing('seed');
        expect(seed.share).toBe('10 kg at ₹24.50/kg = ₹245');
        expect(seed.screen).toContain('10 kg at ₹24.5/kg = ₹245');
    });
});
