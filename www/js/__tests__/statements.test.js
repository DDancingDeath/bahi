/**
 * @fileoverview Statements (redesign phase 4): each statement closes on the
 * figure of its home page (day book = Today, month statement = Money, party
 * ledger = Outstanding, item ledger = Stock, CSV = Money's sales/purchases),
 * and the page shares, prints and downloads them.
 */
import fs from 'fs';
import path from 'path';
import fc from 'fast-check';
import * as O from '../../../tests/oracle/oracle.js';
import { generateShop } from '../../../tests/fixtures/generator.js';
import { StatementsManager } from '../modules/statements.js';
import { MoneyManager } from '../modules/money.js';
import { FirebaseService } from '../firebase/firestore-service.js';
import { AppState } from '../utils/state.js';
import { dayBook, partyLedger, partyChoices, ledgerRange, itemLedger, exportLines, accountantLines, toCsv, csvCell, plainLabel, isoMinute, csvDay, csvTime, CSV_ENGLISH_KEY, fyStartYear, fyRange, duesAt, yearStatement } from '../utils/statements.js';
import { t } from '../i18n/index.js';
import { moneySummary, outstandingTotals } from '../utils/business-metrics.js';
import { normalizePartyName } from '../utils/aging.js';
import { computeStock } from '../utils/stock-replay.js';
import * as openExternalMod from '../utils/open-external.js';
import { UIManager } from '../ui/ui-manager.js';
import { AuditService } from '../services/audit.js';
import { Exporter } from '../services/exporter.js';
import * as statementShare from '../services/statement-share.js';
import { pageSlices } from '../services/statement-share.js';

const ROOT = path.resolve(__dirname, '../../..');
const FIX = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/fixtures/calculations/shop-month.json'), 'utf8'));
const NOW = O.timeOf(FIX.now);
const copy = (v) => JSON.parse(JSON.stringify(v));
const data = {
    items: FIX.items, purchases: FIX.purchases, wholesaleSales: FIX.wholesaleSales, retailSales: FIX.retailSales,
    stockAdjustments: FIX.stockAdjustments, expenses: FIX.expenses, withdrawals: FIX.withdrawals
};
const TEMPLATE = fs.readFileSync(path.join(ROOT, 'www/templates/statements.html'), 'utf8');
const DAY = [new Date(2026, 9, 21).getTime(), new Date(2026, 9, 22).getTime()];
const isoDay = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
/** History's day book (D-044) as a screen: its HTML in a box. */
const shown = (doc) => { const box = document.createElement('div'); box.innerHTML = doc.html; return box; };

beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
    jest.setSystemTime(new Date(NOW));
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
    document.body.innerHTML = TEMPLATE;
    MoneyManager.sessionCache = new Map();
    jest.spyOn(FirebaseService, 'loadCashSessionsBetween').mockResolvedValue([]);
    Object.assign(StatementsManager, { kind: null, returnTab: null, month: null, partyKind: 'customer', partyKey: null, partyPreset: 'this-month', partyFrom: null, partyTo: null, itemKey: null, csvFrom: null, csvTo: null, current: null });
});
afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
});

describe('statements close on their home figures', () => {
    test('day book (ST1) totals = Today (T1, T2, T13, T14) for 21 Oct', () => {
        const { totals, rows } = dayBook(data, { from: DAY[0], to: DAY[1] });
        const w = O.today(data, NOW);
        expect(totals.sales).toBe(w.T2_sales);
        expect(totals.salesCount).toBe(w.T2_saleCount);
        expect(totals.purchases).toBe(w.T1_purchases);
        expect(totals.dueReceived).toBe(w.T13_dueReceived);
        expect(totals.duePaid).toBe(w.T14_duePaid);
        // M12: business expenses only, as Money's M4; personal ones on their own line
        expect(totals.expenses).toBe(w.T4_businessExpenses);
        expect(totals.personal).toBe(w.T5_personalExpenses);
        expect(rows.map(r => r.t)).toEqual([...rows.map(r => r.t)].sort((a, b) => a - b));
    });

    test('D-048: the day book totals and the accountant rows carry the differences ignored at the save', () => {
        const at = DAY[0] + 3600000;
        const src = {
            purchases: [{ id: 'p', timestamp: at, grandTotal: 3019, payment: { cash: 3015, online: 0, due: 0, ignoredDiff: 4 } }],
            retailSales: [{ id: 'r', timestamp: at, total: 1000, payment: { cash: 1003, online: 0, due: 0, ignoredDiff: -3 } }],
            wholesaleSales: [], expenses: [], withdrawals: []
        };
        const { totals, rows } = dayBook(src, { from: DAY[0], to: DAY[1] });
        expect([totals.purchaseDiffs, totals.saleDiffs]).toEqual([4, -3]);
        rows.forEach(r => expect(r.cash + r.online + r.due + r.diff).toBe(r.amount));
        const acc = accountantLines(src, { from: DAY[0], to: DAY[1] });
        expect(acc.map(r => r.difference).sort()).toEqual([-3, 4]);
    });

    test('H3 (D-042, statements-A SA-1, cross F1): a withdrawal is online (bank) in the day book and the accountant CSV, never cash', () => {
        const at = DAY[0] + 3600000;
        const src = { purchases: [], retailSales: [], wholesaleSales: [], expenses: [], withdrawals: [{ id: 'w', date: new Date(at).toISOString(), amount: 5000, purpose: 'Home' }] };
        expect(dayBook(src, { from: DAY[0], to: DAY[1] }).rows[0]).toMatchObject({ kind: 'withdrawal', amount: 5000, cash: 0, online: 5000 });
        expect(accountantLines(src, { from: DAY[0], to: DAY[1] })[0]).toMatchObject({ entry: 'withdrawal', cash: 0, online: 5000, payment: 5000 });
    });

    test('party ledger (ST3) closes on Outstanding for every party (customers and suppliers)', () => {
        ['customer', 'supplier'].forEach(kind => {
            partyChoices(data, kind).forEach(p => {
                const l = partyLedger(data, p.key, kind);
                expect(l.closing).toBeCloseTo(l.due, 0);
                const bills = kind === 'supplier' ? data.purchases : [...data.retailSales, ...data.wholesaleSales];
                const want = bills.filter(b => normalizePartyName(b.customerName) === p.key).reduce((a, b) => a + O.openDue(b), 0);
                expect(l.due).toBeCloseTo(want, 2);
            });
        });
    });

    test('party ledger with a start date carries the earlier balance as the opening line', () => {
        const p = partyChoices(data, 'customer')[0];
        const all = partyLedger(data, p.key, 'customer');
        const later = partyLedger(data, p.key, 'customer', { from: new Date(2026, 9, 15).getTime() });
        expect(later.closing).toBe(all.closing);
        const before = all.rows.filter(r => r.t < new Date(2026, 9, 15).getTime());
        expect(later.opening).toBe(before.length ? before[before.length - 1].balance : 0);
    });

    test('item ledger (ST4) closes on Stock (S1, S3) and flags a sale before the stock was bought', () => {
        const stock = computeStock(data, data.items);
        data.items.forEach(it => {
            const l = itemLedger(data, data.items, it.id);
            const s = stock[it.id] || { quantity: 0, rate: 0 };
            expect(l.closing.qty).toBeCloseTo(s.quantity, 2);
            if (s.quantity > 0) expect(l.closing.value).toBeCloseTo(s.quantity * s.rate, 1);
        });
        const shop = {
            items: [{ id: 'i', name: 'Rice' }],
            retailSales: [{ id: 'r', date: '2026-10-01', timestamp: 1, total: 50, items: [{ itemId: 'i', qty: 2, rate: 25, total: 50 }] }],
            purchases: [{ id: 'p', date: '2026-10-02', timestamp: 2, grandTotal: 300, items: [{ itemId: 'i', qty: 10, rate: 30, total: 300 }] }],
            wholesaleSales: [], stockAdjustments: []
        };
        expect(itemLedger(shop, shop.items, 'i').rows[0].beforeBought).toBe(true);
    });

    test('CSV lines (ST5): amounts after labour add up to Money\'s sales and purchases (#47)', () => {
        const r = { from: new Date(2026, 9, 1).getTime(), to: NOW + 1 };
        const lines = exportLines(data, data.items, r);
        const m = moneySummary({ ...data, base: { state: {}, from: -Infinity } }, r);
        const sum = (type) => lines.filter(x => type.includes(x.type)).reduce((a, x) => a + Number(x.amount), 0);
        expect(sum(['retail', 'wholesale'])).toBeCloseTo(m.M1.total, 2);
        expect(sum(['purchase'])).toBeCloseTo(m.M16.total, 2);
        expect(lines.filter(x => x.type === 'purchase').reduce((a, x) => a + Number(x.labour || 0), 0)).toBeCloseTo(m.M7, 2);
    });

    test('accountant CSV (ST6): bill rows add up to Money\'s sales and purchases, payment rows to the dues paid on old bills (#103)', () => {
        const r = { from: new Date(2026, 9, 1).getTime(), to: NOW + 1 };
        const session = {
            id: 's-acc', date: '2026-10-20', signedOut: true,
            duePayments: [
                { id: 'leg-in', billId: 'w-old', billType: 'wholesale', billNumber: 'W-OLD', type: 'received', customer: 'Old Buyer', cash: 300, online: 200, timestamp: '2026-10-20T11:00:00' },
                { id: 'leg-out', billId: 'p-old', billType: 'purchase', billNumber: 'P-OLD', type: 'paid', customer: 'Old Seller', cash: 0, online: 150, timestamp: '2026-10-20T12:00:00' }
            ]
        };
        const lines = accountantLines(data, r, { sessions: [session] });
        const m = moneySummary({ ...data, base: { state: {}, from: -Infinity }, sessions: [session] }, r);
        const sum = (rows, f) => rows.reduce((a, x) => a + f(x), 0);
        const bills = (types) => lines.filter(x => x.entry === 'bill' && types.includes(x.billType));
        expect(sum(bills(['retail', 'wholesale']), x => x.total)).toBeCloseTo(m.M1.total, 2);
        expect(sum(bills(['purchase']), x => x.total)).toBeCloseTo(m.M16.total, 2);
        const received = lines.filter(x => x.entry === 'payment_received');
        expect(sum(bills(['retail', 'wholesale']), x => x.cash + x.online) + sum(received, x => x.payment)).toBeCloseTo(m.M12.total, 2);
        expect(received.find(x => x.billNo === 'W-OLD')).toMatchObject({ party: 'Old Buyer', cash: 300, online: 200, payment: 500, total: null, due: null });
        expect(lines.find(x => x.billNo === 'P-OLD')).toMatchObject({ entry: 'payment_made', payment: 150 });
        lines.filter(x => x.entry === 'bill').forEach(x => expect(x.total).toBeCloseTo(x.cash + x.online + x.due, 2));
        expect(lines.map(x => x.t)).toEqual([...lines.map(x => x.t)].sort((a, b) => a - b));
    });

    test('generated histories: every party ledger closes on Outstanding; CSV adds up (property)', () => {
        fc.assert(fc.property(fc.integer({ min: 1, max: 1e6 }), (seed) => {
            const s = generateShop({ seed, years: 1, openingRate: 0.5 });
            const okParties = ['customer', 'supplier'].every(kind => partyChoices(s, kind).every(p => {
                const l = partyLedger(s, p.key, kind);
                const bills = kind === 'supplier' ? s.purchases : [...s.retailSales, ...s.wholesaleSales];
                return Math.abs(l.closing - l.due) <= 1 || bills.some(b => normalizePartyName(b.customerName) === p.key
                    && Math.abs(O.billValue(b) - O.payState(b).cash - O.payState(b).online - O.payState(b).due) > 1);
            }));
            const r = { from: -Infinity, to: Infinity };
            const lines = exportLines(s, s.items, r);
            const m = moneySummary({ ...s, base: { state: {}, from: -Infinity } }, r);
            const sales = lines.filter(x => x.type !== 'purchase').reduce((a, x) => a + Number(x.amount), 0);
            return okParties && Math.abs(sales - m.M1.total) <= 0.05;
        }), { seed: 404, numRuns: 3 });
    });

    test('toCsv quotes commas, quotes and new lines', () => {
        expect(toCsv(['a', 'b'], [['x,y', 'say "hi"'], ['line\nbreak', 3]])).toBe('\uFEFFa,b\r\n"x,y","say ""hi"""\r\n"line\nbreak",3\r\n');
    });

    test('CSV injection: text starting with = + - @ is shown, not run; numbers stay numbers', () => {
        const csv = toCsv(['h'], [['=HYPERLINK("x")'], ['+1'], ['-2+3'], ['@SUM(A1)'], [-50], ['Ram']]);
        expect(csv.split('\r\n').slice(1, 7)).toEqual(['"\'=HYPERLINK(""x"")"', "'+1", "'-2+3", "'@SUM(A1)", '-50', 'Ram']);
        expect(csvCell('− Cost')).toBe('− Cost');
        expect(plainLabel('= Gross profit')).toBe('Gross profit');
        expect(plainLabel('− Business expenses')).toBe('Business expenses');
        expect(isoMinute(new Date(2026, 9, 21, 9, 5).getTime())).toBe('2026-10-21 09:05');
    });
});

describe('Statements: CSV language, dates and permissions', () => {
    const csvOf = () => {
        let text = '';
        global.URL.createObjectURL = jest.fn((blob) => { text = blob; return 'blob:x'; });
        global.URL.revokeObjectURL = jest.fn();
        jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
        StatementsManager.downloadCsv();
        return toCsv(StatementsManager.current.csvHeader, StatementsManager.current.csvRows) && text && StatementsManager.current;
    };

    test('U-61: the month statement steps a month with ‹ ›, within the 24 months listed', () => {
        StatementsManager.open('month');
        const months = [...document.querySelectorAll('#statementsControls option')].map(o => o.value);
        StatementsManager.set('month', months[0]);
        StatementsManager.stepMonth(-1);
        expect(StatementsManager.month).toBe(months[1]);
        StatementsManager.stepMonth(1);
        StatementsManager.stepMonth(1);
        expect(StatementsManager.month).toBe(months[0]);
        expect(document.querySelector('#statementsControls .ins-period [data-onclick="statements.stepMonth(1)"]').disabled).toBe(true);
    });

    test('day-book CSV writes the day (DD-Mon-YYYY) and the time (HH:mm) apart; month CSV labels have no = or − signs', () => {
        const cur = StatementsManager.dayBookDoc(isoDay(NOW));
        cur.csvRows.filter(r => r[0]).forEach(r => { expect(r[0]).toMatch(/^\d{2}-[A-Z][a-z]{2}-\d{4}$/); expect(r[1]).toMatch(/^\d{2}:\d{2}$/); });
        StatementsManager.open('month');
        StatementsManager.current.csvRows.forEach(r => expect(r[0]).not.toMatch(/^[=−+-]/));
    });

    test('Hindi app: CSV headers in Hindi, or English when "CSV in English" is on (shared device setting)', async () => {
        const i18n = await import('../i18n/index.js');
        const getLang = jest.spyOn(i18n, 'getLang').mockReturnValue('hi');
        localStorage.setItem(CSV_ENGLISH_KEY, '0');
        StatementsManager.open('month');
        expect(document.getElementById('statementsCsvOption').hidden).toBe(false);
        const hiHeader = StatementsManager.dayBookDoc(isoDay(NOW)).csvHeader.join(',');
        expect(hiHeader).not.toMatch(/[A-Za-z]{3,}/);
        StatementsManager.setCsvEnglish(true);
        expect(localStorage.getItem(CSV_ENGLISH_KEY)).toBe('1');
        expect(StatementsManager.dayBookDoc(isoDay(NOW)).csvHeader.slice(0, 2)).toEqual(['Date', 'Time']);
        StatementsManager.open('csv');
        expect(StatementsManager.current.csvHeader[0]).toBe(t('ui.statements.csv_date', null, 'en'));
        getLang.mockRestore();
        localStorage.removeItem(CSV_ENGLISH_KEY);
    });

    test('a role without profit / personal expenses / stock value / purchase rates gets none of those lines on screen, WhatsApp or CSV', () => {
        AppState.userRole = 'staff';
        AppState.settings = { roleAccess: { staff: { reports: true, profit: false, personalExpenses: false, stockValue: false, purchaseRates: false } } };
        StatementsManager.open('month');
        const ids = [...document.querySelectorAll('#statementsDoc [data-metric-export]')].map(el => el.dataset.metricExport);
        ['M2', 'M3', 'M6', 'M8', 'M10'].forEach(id => expect(ids).not.toContain(id));
        const words = [t('ui.money.cogs_minus'), t('ui.money.profit_eq'), t('ui.money.personal_expenses'), t('ui.money.closing_stock')].map(plainLabel);
        const share = StatementsManager.current.share;
        const csv = StatementsManager.current.csvRows.map(r => r[0]).join('|');
        words.forEach(w => { expect(share).not.toContain(w); expect(csv).not.toContain(w); });
        expect(StatementsManager.dayBookDoc(isoDay(NOW)).csvRows.some(r => r[1] === t('ui.statements.k_personal'))).toBe(false);
        StatementsManager.itemKey = AppState.items[0].id;
        const item = StatementsManager.renderItem();
        expect(item.csvHeader).not.toContain(t('ui.statements.avg_cost'));
        expect(item.share).not.toMatch(/₹/);
    });

    test('purchase lines of the CSV export have no rate without purchaseRates', () => {
        AppState.settings = { roleAccess: { staff: { reports: true, purchaseRates: false } } };
        const perms = jest.spyOn(StatementsManager, 'perms').mockReturnValue({ profit: true, personalExpenses: true, stockValue: true, purchaseRates: false });
        StatementsManager.open('csv');
        expect(StatementsManager.current.csvRows.filter(r => r[2] === t('ui.statements.k_purchase')).length).toBeGreaterThan(0);
        StatementsManager.current.csvRows.filter(r => r[2] === t('ui.statements.k_purchase')).forEach(r => expect(r[7]).toBe(''));
        perms.mockRestore();
    });

    test('owner sees every line', () => {
        StatementsManager.open('month');
        const ids = [...document.querySelectorAll('#statementsDoc [data-metric-export]')].map(el => el.dataset.metricExport);
        ['M2', 'M3', 'M6', 'M8', 'M10'].forEach(id => expect(ids).toContain(id));
    });
});

describe('Statements page', () => {
    const num = (s) => Number(String(s).replace(/−/g, '-').replace(/[^\d.-]/g, ''));

    test('D-044: the list is Month statement, Year statement and Export; Export switches Bill lines / For the CA on one period', () => {
        StatementsManager.init();
        expect(document.getElementById('statementsList').hidden).toBe(false);
        const tiles = [...document.querySelectorAll('#statementsList .row')].map(b => b.getAttribute('data-onclick'));
        expect(tiles).toEqual(["statements.open('month')", "statements.open('fy')", "statements.open('csv')"]);
        StatementsManager.init('export');
        expect(StatementsManager.kind).toBe('csv');
        expect(document.getElementById('statementsHeading').textContent).toBe(t('ui.statements.export'));
        expect(document.getElementById('statementsWhatsApp').hidden).toBe(true);
        StatementsManager.set('csvFrom', '2026-10-01');
        StatementsManager.setExport('accountant');
        expect(StatementsManager.kind).toBe('accountant');
        expect(StatementsManager.csvFrom).toBe('2026-10-01');
        expect(document.querySelector('#statementsControls .st-export-kind [aria-pressed="true"]').textContent).toBe(t('ui.statements.export_ca'));
        ['day', 'item'].forEach(k => { StatementsManager.init(k); expect(StatementsManager.kind).toBe(null); });
        StatementsManager.open('month');
        expect(document.getElementById('statementsList').hidden).toBe(true);
        expect(document.getElementById('statementsWhatsApp').hidden).toBe(false);
        StatementsManager.back();
        expect(document.getElementById('statementsView').hidden).toBe(true);
    });

    test('D-044: the party ledger opens from the party and Back returns there (Dues by default)', () => {
        const showTab = jest.fn();
        window.app = { nav: { showTab } };
        StatementsManager.openParty(partyChoices(data, 'customer')[0].key, 'customer', 'insights-parties');
        expect(StatementsManager.kind).toBe('party');
        StatementsManager.back();
        expect(showTab).toHaveBeenLastCalledWith('insights-parties');
        StatementsManager.selectParty(partyChoices(data, 'customer')[0].key);
        StatementsManager.open('party');
        StatementsManager.back();
        expect(showTab).toHaveBeenLastCalledWith('due');
        expect(StatementsManager.kind).toBe(null);
        // Leaving the ledger by the menu: Statements opens on its tiles next time, without sending you back
        StatementsManager.openParty(partyChoices(data, 'customer')[0].key, 'customer', 'due');
        showTab.mockClear();
        StatementsManager.init();
        expect(showTab).not.toHaveBeenCalled();
        expect(document.getElementById('statementsList').hidden).toBe(false);
        expect(StatementsManager.returnTab).toBe(null);
        delete window.app;
    });

    test('a ledger row opens its bill (owner 8 Dec); opened from a party, only the party and the period show', () => {
        const viewBill = jest.fn();
        window.app = { history: { viewBill }, nav: { showTab: jest.fn() } };
        const key = partyChoices(data, 'customer')[0].key;
        StatementsManager.openParty(key, 'customer', 'due');
        expect(document.querySelector('#statementsControls .seg')).toBeNull();
        expect(document.querySelector('#statementsControls .st-party-pick')).not.toBeNull();
        const row = document.querySelector('#statementsDoc tbody tr.st-tap');
        expect(row.getAttribute('role')).toBe('button');
        const no = /openBill\('([^']+)'/.exec(row.dataset.onclick)[1];
        StatementsManager.openBill(no, 'customer');
        const bill = [...data.retailSales, ...data.wholesaleSales].find(b => b.billNumber === no);
        expect(viewBill).toHaveBeenCalledWith(`id:${bill.id}`, data.retailSales.includes(bill) ? 'retail' : 'wholesale');
        expect(document.querySelector('#statementsDoc tbody tr.st-sum').getAttribute('role')).toBeNull();
        jest.spyOn(UIManager, 'showToast').mockImplementation(() => {});
        expect(StatementsManager.openBill('NOPE', 'supplier')).toBe(false);
        StatementsManager.init();
        StatementsManager.init('party');
        expect(document.querySelector('#statementsControls .seg')).not.toBeNull();
        delete window.app;
    });

    test('D-044: History\'s day book of one day lists today\'s bills without Today\'s totals; a past day or a period has them', () => {
        const today = StatementsManager.dayBookDoc(isoDay(NOW));
        const box = shown(today);
        expect(box.querySelector('.st-totals')).toBeNull();
        expect(box.querySelectorAll('tbody tr').length).toBeGreaterThan(0);
        expect(today.share).not.toMatch(new RegExp(t('ui.statements.t_sales')));
        expect(today.share.split('\n').length).toBe(1 + box.querySelectorAll('tbody tr').length);
        expect(today.csvRows.length).toBe(box.querySelectorAll('tbody tr').length);
        expect(box.textContent).not.toMatch(/see Today/);
        const past = StatementsManager.dayBookDoc('2026-10-20');
        expect(shown(past).querySelector('.st-totals')).not.toBeNull();
        expect(past.share).toMatch(new RegExp(t('ui.statements.t_sales')));
        const span = StatementsManager.dayBookDoc('2026-10-20', isoDay(NOW));
        expect(span.title).toBe('Day book · 20 Oct 2026 – 21 Oct 2026');
        expect(span.period).toEqual({ from: '2026-10-20', to: isoDay(NOW) });
        expect(span.csvRows.length).toBe(past.csvRows.length + today.csvRows.length);
        // a period's rows carry their day
        expect(shown(span).querySelector('tbody .st-when').textContent).toMatch(/Oct/);
    });

    test('D-044: History › Print or share prints, shares and downloads the day book, stamped and audited as kind "day"', async () => {
        const note = jest.spyOn(AuditService, 'note').mockImplementation(() => {});
        jest.spyOn(UIManager, 'showModal').mockResolvedValue(true);
        const printed = [];
        jest.spyOn(Exporter, 'printPage').mockImplementation((page) => { printed.push(page); return true; });
        expect(await StatementsManager.exportDayBook('print', '2026-10-20', isoDay(NOW))).toBe(true);
        expect(printed[0].stampText).toMatch(/Day book · 20 Oct 2026 – 21 Oct 2026$/);
        expect(shown({ html: printed[0].html }).querySelectorAll('tbody tr').length).toBeGreaterThan(1);
        const open = jest.spyOn(openExternalMod, 'openExternal').mockImplementation(() => 'tab');
        expect(await StatementsManager.exportDayBook('whatsapp', '2026-10-20')).toBe(true);
        expect(decodeURIComponent(open.mock.calls[0][0])).toMatch(/Day book · 20 Oct 2026/);
        jest.spyOn(Exporter, 'saveBlob').mockResolvedValue(true);
        expect(await StatementsManager.exportDayBook('csv', '2026-10-20')).toBe(true);
        expect(note.mock.calls.filter(c => c[1].exportStatus === 'done').map(c => `${c[1].exportKind}:${c[1].format}:${c[1].from}`))
            .toEqual(['day:print:2026-10-20', 'day:whatsapp:2026-10-20', 'day:csv:2026-10-20']);
        expect(StatementsManager.kind).toBe(null);
    });

    test('D-044: an item\'s Stock history (the item ledger) shows on its sheet with Print; the print is its ledger', async () => {
        document.body.insertAdjacentHTML('beforeend', '<div id="itemModalStockHistory"></div>');
        const id = AppState.items[0].id;
        await StatementsManager.itemHistory(id);
        const el = document.getElementById('itemModalStockHistory');
        expect(el.querySelector('.st-title')).toBeNull();
        expect(el.querySelector('[data-metric-export="S4"]')).not.toBeNull();
        expect(el.querySelectorAll('tbody tr').length).toBe(itemLedger(data, data.items, id).rows.length || 1);
        expect(el.querySelector('.st-item-print').getAttribute('data-onclick')).toBe(`statements.printItem('${id}')`);
        jest.spyOn(AuditService, 'note').mockImplementation(() => {});
        jest.spyOn(UIManager, 'showModal').mockResolvedValue(true);
        const printed = [];
        jest.spyOn(Exporter, 'printPage').mockImplementation((page) => { printed.push(page); return true; });
        expect(await StatementsManager.printItem(id)).toBe(true);
        expect(printed[0].html).toContain(t('ui.statements.avg_cost'));
        AppState.userRole = 'manager';
        AppState.settings = { roleAccess: { manager: { reports: true } } };
        await StatementsManager.itemHistory(id);
        expect(el.querySelector('.st-item-print')).toBeNull();
        // Bills still loading when the sheet moves to another item: the old item is not drawn there
        AppState.historyLoadedFrom = new Date(2026, 9, 1).getTime();
        let done;
        const had = window.FirebaseService;
        window.FirebaseService = { ensureHistoryFrom: () => new Promise(r => { done = r; }) };
        el.innerHTML = '';
        const pending = StatementsManager.itemHistory(id);
        delete el.dataset.item;
        AppState.historyLoadedFrom = 0;
        for (let i = 0; i < 5 && !done; i++) await Promise.resolve();
        done(true);
        await pending;
        window.FirebaseService = had;
        expect(el.querySelector('tbody')).toBeNull();
    });

    test('month statement shows Money\'s figures (export totals)', () => {
        StatementsManager.open('month');
        const m = moneySummary({ ...data, base: { state: {}, from: -Infinity } }, { from: new Date(2026, 9, 1).getTime(), to: NOW + 1 });
        const val = (id) => num(document.querySelector(`#statementsDoc [data-metric-export="${id}"]`).textContent);
        expect(val('M1')).toBe(Math.round(m.M1.total));
        expect(val('M6')).toBe(Math.round(m.M6.total));
        expect(val('M14')).toBe(Math.round(m.M14));
    });

    test('party ledger: balance in words and the Outstanding check', () => {
        StatementsManager.open('party');
        const text = document.getElementById('statementsDoc').textContent;
        expect(text).toMatch(/to receive/);
        expect(text).toMatch(/Matches Dues/);
    });

    test('WhatsApp shares a short text; CSV downloads; Print opens a printable page', async () => {
        jest.spyOn(AuditService, 'note').mockImplementation(() => {});
        const open = jest.spyOn(openExternalMod, 'openExternal').mockImplementation(() => 'tab');
        StatementsManager.open('month');
        await StatementsManager.shareWhatsApp();
        expect(open.mock.calls[0][0]).toMatch(/^https:\/\/wa\.me\/\?text=/);
        expect(decodeURIComponent(open.mock.calls[0][0])).toMatch(/Month statement · Oct 2026/);
        global.URL.createObjectURL = jest.fn(() => 'blob:x');
        global.URL.revokeObjectURL = jest.fn();
        const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
        await StatementsManager.downloadCsv();
        expect(click).toHaveBeenCalled();
        const doc = { write: jest.fn(), close: jest.fn() };
        jest.spyOn(window, 'open').mockReturnValue({ document: doc, print: jest.fn() });
        await StatementsManager.print();
        expect(doc.write.mock.calls[0][0]).toMatch(/Month statement/);
        expect(AuditService.note.mock.calls.map(c => `${c[1].format}:${c[1].exportStatus}`)).toEqual(['whatsapp:started', 'whatsapp:done', 'csv:started', 'csv:done', 'print:started', 'print:done']);
    });

    test('exports are the owner\'s (#103): no export buttons or export-only statements for anyone else', async () => {
        AppState.userRole = 'manager';
        AppState.settings = { roleAccess: { manager: { reports: true } } };
        StatementsManager.init();
        const ownerOnly = [...document.querySelectorAll('#statements [data-owner-only]')];
        expect(ownerOnly.map(el => el.id || el.getAttribute('data-onclick'))).toEqual(expect.arrayContaining(['statementsActions']));
        expect(ownerOnly.length).toBe(2);
        ownerOnly.forEach(el => expect(el.hidden).toBe(true));
        StatementsManager.open('accountant');
        expect(StatementsManager.kind).toBe(null);
        expect(document.getElementById('statementsView').hidden).toBe(true);
        jest.spyOn(UIManager, 'showToast').mockImplementation(() => {});
        const open = jest.spyOn(openExternalMod, 'openExternal').mockImplementation(() => 'tab');
        const note = jest.spyOn(AuditService, 'note').mockImplementation(() => {});
        expect(await StatementsManager.exportDayBook('whatsapp', '2026-10-20')).toBe(false);
        expect(open).not.toHaveBeenCalled();
        expect(note).not.toHaveBeenCalled();
        AppState.userRole = 'owner';
        StatementsManager.init();
        ownerOnly.forEach(el => expect(el.hidden).toBe(false));
    });

    test('a statement with names asks first; the shared text and the CSV carry shop, period, time and user (#103)', async () => {
        AppState.settings = { shopName: 'Gupta Traders' };
        AppState.userName = 'Asha';
        const modal = jest.spyOn(UIManager, 'showModal').mockResolvedValueOnce(false).mockResolvedValue(true);
        const note = jest.spyOn(AuditService, 'note').mockImplementation(() => {});
        const open = jest.spyOn(openExternalMod, 'openExternal').mockImplementation(() => 'tab');
        expect(await StatementsManager.exportDayBook('whatsapp', '2026-10-20')).toBe(false);
        expect(open).not.toHaveBeenCalled();
        expect(note).not.toHaveBeenCalled();
        expect(await StatementsManager.exportDayBook('whatsapp', '2026-10-20')).toBe(true);
        const text = decodeURIComponent(open.mock.calls[0][0].replace('https://wa.me/?text=', ''));
        expect(text.split('\n')[0]).toBe('Gupta Traders');
        expect(text).toMatch(/Period: Day book · .* · Exported: \d{2}-[A-Z][a-z]{2}-\d{4}, \d{2}:\d{2}$/);
        expect(text).not.toMatch(/Asha/);
        expect(note).toHaveBeenLastCalledWith('EXPORT', expect.objectContaining({ exportKind: 'day', format: 'whatsapp', from: '2026-10-20', to: '2026-10-20', rows: StatementsManager.dayBookDoc('2026-10-20').csvRows.length, exportStatus: 'done' }));
        const saved = [];
        jest.spyOn(Exporter, 'saveBlob').mockImplementation(async (blob, name) => { saved.push({ blob, name }); return true; });
        const Real = global.Blob;
        global.Blob = class { constructor(parts) { this.text = parts.join(''); } };
        StatementsManager.set('csvFrom', '2026-10-01');
        StatementsManager.open('accountant');
        await StatementsManager.downloadCsv();
        global.Blob = Real;
        const lines = saved[0].blob.text.split('\r\n');
        // Days are DD-Mon-YYYY and the time its own cell, so no spreadsheet shows them month-first; no "By" row.
        expect(lines.slice(0, 2)).toEqual(['\uFEFFShop,Gupta Traders', `Period,01-Oct-2026 – ${csvDay(StatementsManager.csvTo)}`]);
        expect(lines[2]).toMatch(/^Exported,"\d{2}-(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)-\d{4}, \d{2}:\d{2}"$/);
        expect(lines[3]).toBe('');
        expect(saved[0].blob.text).not.toMatch(/Asha|^By,/m);
        expect(lines[4]).toBe('date,time,entry,bill_type,bill_no,party,bill_total,cash,online,due,difference,payment_amount,category,note');
        const rows = lines.slice(5).filter(Boolean);
        expect(rows.length).toBeGreaterThan(0);
        rows.forEach(l => expect(l).toMatch(/^\d{2}-(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)-\d{4},\d{2}:\d{2},/));
        expect(saved[0].name).toMatch(new RegExp(`^Gupta-Traders_accountant_2026-10-01_${StatementsManager.csvTo}_\\d{8}-\\d{4}\\.csv$`));
        expect(modal).toHaveBeenCalledTimes(3);
    });

    test('a day before the loaded bills says so instead of exporting', async () => {
        AppState.historyLoadedFrom = new Date(2026, 9, 1).getTime();
        expect(shown(StatementsManager.dayBookDoc('2026-09-30')).textContent).toMatch(/not loaded/);
        const toast = jest.spyOn(UIManager, 'showToast').mockImplementation(() => {});
        expect(await StatementsManager.exportDayBook('print', '2026-09-30')).toBe(false);
        expect(toast.mock.calls[0][0]).toMatch(/not loaded/);
    });
});

describe('payments on old bills with part of the history loaded (round-3 review)', () => {
    const num = (s) => Number(String(s).replace(/−/g, '-').replace(/[^\d.-]/g, ''));
    const SESSION = {
        id: 's-2026-10-20', date: '2026-10-20', signedOut: true, closingBalance: 0,
        duePayments: [{ id: 'pay-old', billId: 'w-may', billType: 'wholesale', billNumber: 'W-MAY', type: 'received', customer: 'Old Buyer', cash: 500, online: 0, timestamp: '2026-10-20T11:00:00' }]
    };
    const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

    test('a 5-month-old due cleared this month is in the month statement (M12, M14) and the day book, as on Money › Cash', async () => {
        AppState.historyLoadedFrom = new Date(2026, 9, 1).getTime();
        MoneyManager.sessionCache = new Map();
        MoneyManager.summaryCache = { sig: null, map: new Map(), computed: 0 };
        Object.assign(MoneyManager, { snapshots: {}, snapshotsLoaded: true, section: 'cash' });
        const load = jest.spyOn(FirebaseService, 'loadCashSessionsBetween').mockResolvedValue([SESSION]);
        document.getElementById('statements').classList.add('active');
        const val = (id) => num(document.querySelector(`#statementsDoc [data-metric-export="${id}"]`).textContent);

        StatementsManager.open('month');
        expect(document.getElementById('statementsDoc').textContent).toMatch(/payments on old bills may be missing/);
        await flush();
        expect(load).toHaveBeenCalled();
        expect(document.getElementById('statementsDoc').textContent).not.toMatch(/payments on old bills may be missing/);
        const r = { from: new Date(2026, 9, 1).getTime(), to: NOW + 1 };
        const base = { state: {}, from: -Infinity };
        const before = moneySummary({ ...data, base }, r);
        const after = moneySummary({ ...data, base, sessions: [SESSION] }, r);
        expect(after.M12.total).toBe(before.M12.total + 500);
        expect(val('M12')).toBe(Math.round(after.M12.total));
        expect(val('M14')).toBe(Math.round(after.M14));

        document.body.insertAdjacentHTML('beforeend', fs.readFileSync(path.join(ROOT, 'www/templates/money.html'), 'utf8'));
        document.getElementById('money').classList.add('active');
        MoneyManager.init('cash');
        expect(num(document.getElementById('moneyIn').textContent)).toBe(val('M12'));
        expect(num(document.getElementById('moneyNetCash').textContent)).toBe(val('M14'));

        StatementsManager.dayBookDoc('2026-10-20');
        await flush();
        const day = StatementsManager.dayBookDoc('2026-10-20');
        const row = [...shown(day).querySelectorAll('tbody tr')].find(tr => /W-MAY/.test(tr.textContent));
        expect(row.textContent).toMatch(/Old Buyer/);
        const { totals } = dayBook(data, { from: new Date(2026, 9, 20).getTime(), to: DAY[0] }, { sessions: [SESSION] });
        const plain = dayBook(data, { from: new Date(2026, 9, 20).getTime(), to: DAY[0] });
        expect(totals.dueReceived).toBe(plain.totals.dueReceived + 500);
        expect(day.share).toMatch(new RegExp(`${t('ui.statements.t_due_received')}: ₹${totals.dueReceived.toLocaleString('en-IN')}`));
    });

    test('a payment on a loaded bill and its session leg count once', () => {
        const bill = data.purchases.find(b => b.id === 'p2');
        const leg = { id: bill.payments[0].id, billId: 'p2', type: 'paid', customer: 'Ram Lal', cash: 400, online: 0, timestamp: bill.payments[0].date };
        const plain = dayBook(data, { from: DAY[0], to: DAY[1] });
        const withLeg = dayBook(data, { from: DAY[0], to: DAY[1] }, { sessions: [{ id: 's', date: '2026-10-21', duePayments: [leg] }] });
        expect(withLeg.totals).toEqual(plain.totals);
        expect(withLeg.rows.length).toBe(plain.rows.length);
    });
});

test('CSV labour of an old bill with only `labour` adds up to M7 (round-3 review)', () => {
    const purchases = data.purchases.map(b => {
        if (b.id !== 'p3') return b;
        const { laborCharges, ...old } = b;
        return { ...old, labour: laborCharges };
    });
    const r = { from: new Date(2026, 9, 1).getTime(), to: NOW + 1 };
    const src = { ...data, purchases };
    const lines = exportLines(src, data.items, r).filter(l => l.type === 'purchase');
    const m = moneySummary({ ...src, base: { state: {}, from: -Infinity } }, r);
    expect(m.M7).toBe(6);
    expect(lines.reduce((a, l) => a + l.labour, 0)).toBe(m.M7);
});

describe('party ledger for a period (ST-1, ST-3)', () => {
    const at = (y, m, d, h = 10) => new Date(y, m - 1, d, h).getTime();
    const iso = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
    // Bill A on 1 Sep: ₹1,000, ₹200 paid with it, ₹300 on 10 Sep, ₹100 on 5 Oct; bill B on 3 Oct: ₹500 unpaid
    const SRC = {
        purchases: [],
        wholesaleSales: [
            { id: 'a', billNumber: 'W-A', customerName: 'Sample Buyer', customerPhone: '9876500011', timestamp: at(2026, 9, 1), total: 1000,
                payment: { cash: 600, online: 0, due: 400 },
                payments: [{ id: 'p1', amount: 300, cash: 300, online: 0, at: at(2026, 9, 10) }, { id: 'p2', amount: 100, cash: 100, online: 0, at: at(2026, 10, 5) }] },
            { id: 'b', billNumber: 'W-B', customerName: 'Sample Buyer', timestamp: at(2026, 10, 3), total: 500, payment: { cash: 0, online: 0, due: 500 } }
        ],
        retailSales: []
    };
    const KEY = normalizePartyName('Sample Buyer');

    test('ST3-RANGE: This month, Last month, This FY and chosen days', () => {
        const now = new Date(2026, 9, 21, 15);
        expect(ledgerRange('this-month', {}, now)).toMatchObject({ preset: 'this-month', from: new Date(2026, 9, 1).getTime(), to: new Date(2026, 9, 22).getTime(), first: '2026-10-01', last: '2026-10-21' });
        expect(ledgerRange('last-month', {}, now)).toMatchObject({ from: new Date(2026, 8, 1).getTime(), to: new Date(2026, 9, 1).getTime(), first: '2026-09-01', last: '2026-09-30' });
        expect(ledgerRange('this-fy', {}, now)).toMatchObject({ from: new Date(2026, 3, 1).getTime(), first: '2026-04-01', last: '2026-10-21' });
        // January is still in the FY that began the April before
        expect(ledgerRange('this-fy', {}, new Date(2027, 0, 5))).toMatchObject({ first: '2026-04-01', last: '2027-01-05' });
        expect(ledgerRange('last-month', {}, new Date(2027, 0, 5))).toMatchObject({ first: '2026-12-01', last: '2026-12-31' });
        // Chosen days: either order, both included, never past today
        expect(ledgerRange('custom', { from: '2026-10-10', to: '2026-09-15' }, now)).toMatchObject({ preset: 'custom', first: '2026-09-15', last: '2026-10-10', to: new Date(2026, 9, 11).getTime() });
        expect(ledgerRange('custom', { from: '2026-10-01', to: '2026-12-31' }, now)).toMatchObject({ last: '2026-10-21', to: new Date(2026, 9, 22).getTime() });
        // Not two dates, or starting after today: This month
        expect(ledgerRange('custom', { from: '2026-11-01', to: '2026-11-05' }, now).preset).toBe('this-month');
        expect(ledgerRange('custom', { from: '', to: '2026-10-05' }, now).preset).toBe('this-month');
        expect(ledgerRange('nonsense', {}, now).preset).toBe('this-month');
    });

    test('ST3-OPEN: the opening balance is everything before the start; opening + rows = closing = Dues', () => {
        const oct = ledgerRange('this-month', {}, new Date(2026, 9, 21, 15));
        const l = partyLedger(SRC, KEY, 'customer', { from: oct.from, to: oct.to });
        expect(l.opening).toBe(500);
        expect(l.rows.map(r => [r.kind, r.debit, r.credit, r.balance])).toEqual([['bill', 500, 0, 1000], ['payment', 0, 100, 900]]);
        expect(l.closing).toBe(900);
        expect(l.closing).toBe(l.due);
        const sep = ledgerRange('last-month', {}, new Date(2026, 9, 21, 15));
        const s = partyLedger(SRC, KEY, 'customer', { from: sep.from, to: sep.to });
        expect(s.opening).toBe(0);
        expect(s.closing).toBe(500);
        // The next period opens where this one closed
        expect(partyLedger(SRC, KEY, 'customer', { from: sep.to, to: oct.to }).opening).toBe(s.closing);
        expect(l.phone).toBe('919876500011');
    });

    test('ST3-OPEN: a bill marked cleared later is still owed in a period before that', () => {
        const src = { purchases: [], retailSales: [], wholesaleSales: [{ id: 'c', billNumber: 'W-C', customerName: 'Sample Buyer', timestamp: at(2026, 4, 2), total: 700, payment: { cash: 0, online: 0, due: 700 }, cleared: true, clearedAt: new Date(2026, 11, 5).toISOString() }] };
        const sep = ledgerRange('last-month', {}, new Date(2026, 9, 21, 15));
        const s = partyLedger(src, KEY, 'customer', { from: sep.from, to: sep.to });
        expect([s.opening, s.closing]).toEqual([700, 700]);
    });

    test('the page: opening and closing rows; the customer copy has no internal check or stamp; past periods skip the Dues check', async () => {
        AppState.salesHistory = copy(SRC.wholesaleSales);
        AppState.retailSalesHistory = [];
        AppState.settings = { shopName: 'Sample Shop' };
        StatementsManager.openParty(KEY, 'customer');
        const doc = document.getElementById('statementsDoc');
        const rows = [...doc.querySelectorAll('tbody tr')].map(tr => tr.querySelector('.st-what').textContent);
        expect(rows[0]).toBe('Opening balance');
        expect(rows[rows.length - 1]).toBe('Closing balance');
        expect(doc.textContent).toMatch(/Matches Dues/);
        expect(StatementsManager.current.printHtml).not.toMatch(/Matches Dues|st-match/);
        expect(StatementsManager.current.printHtml).toMatch(/Sample Shop/);
        expect(StatementsManager.current.csvRows[0]).toEqual([csvDay(new Date(2026, 9, 1).getTime()), 'Opening balance', '', '', '', 500]);
        jest.spyOn(AuditService, 'note').mockImplementation(() => {});
        jest.spyOn(UIManager, 'showModal').mockResolvedValue(true);
        const w = { write: jest.fn(), close: jest.fn() };
        jest.spyOn(window, 'open').mockReturnValue({ document: w, print: jest.fn() });
        await StatementsManager.print();
        expect(w.write.mock.calls[0][0]).not.toMatch(/Exported|By:|Matches Dues/);
        StatementsManager.set('partyPreset', 'last-month');
        expect(doc.textContent).not.toMatch(/Matches Dues/);
        StatementsManager.set('partyPreset', 'custom');
        expect([StatementsManager.partyFrom, StatementsManager.partyTo]).toEqual(['2026-09-01', '2026-09-30']);
        expect(document.querySelectorAll('#statementsControls .st-range-days input[type="date"]').length).toBe(2);
    });

    test('WhatsApp sends the whole statement as a PDF to the party\'s own number, without the export stamp', async () => {
        AppState.salesHistory = copy(SRC.wholesaleSales);
        AppState.retailSalesHistory = [];
        AppState.settings = { shopName: 'Sample Shop' };
        jest.spyOn(AuditService, 'note').mockImplementation(() => {});
        jest.spyOn(UIManager, 'showModal').mockResolvedValue(true);
        jest.spyOn(statementShare, 'statementPdf').mockReturnValue(new Blob(['%PDF']));
        const saved = jest.spyOn(Exporter, 'saveBlob').mockResolvedValue(true);
        const open = jest.spyOn(openExternalMod, 'openExternal').mockImplementation(() => 'tab');
        StatementsManager.openParty(KEY, 'customer');
        expect(await StatementsManager.shareWhatsApp()).toBe(true);
        expect(statementShare.statementPdf.mock.calls[0][0].rows.length).toBe(4);
        expect(saved.mock.calls[0][1]).toMatch(/_party_.*\.pdf$/);
        const url = open.mock.calls[0][0];
        expect(url.startsWith('https://wa.me/919876500011?text=')).toBe(true);
        expect(decodeURIComponent(url)).not.toMatch(/Exported|By:|9876500011\n|Matches/);
    });

    test('PDF pages: the first holds fewer rows (header), the rest follow', () => {
        expect(pageSlices(0)).toEqual([[0, 0]]);
        expect(pageSlices(5, { first: 3, rest: 4 })).toEqual([[0, 3], [3, 5]]);
        expect(pageSlices(11, { first: 3, rest: 4 })).toEqual([[0, 3], [3, 7], [7, 11]]);
    });

    describe('D-072: one ledger rule, the stored due (H2: dues-A DA-1/4/5, dues-B DB-1/3/4, statements-B SB-1, cross F2, M14, M15)', () => {
        const bill = (id, t, total, payment, extra = {}) => ({ id, billNumber: id, customerName: 'Sample Buyer', timestamp: t, total, payment, ...extra });

        test('DB-3 / DA-5 / F2: old bills saved short or over with due 0 close at ₹0 as on Dues, with a difference row', () => {
            const src = { purchases: [], wholesaleSales: [], retailSales: [
                bill('S1', at(2026, 9, 1), 1000, { cash: 999, online: 0, due: 0 }),
                bill('S2', at(2026, 9, 2), 1000, { cash: 1001, online: 0, due: 0 }),
                bill('S3', at(2026, 9, 3), 300.4, { cash: 300, online: 0, due: 0 }, { cleared: true })
            ] };
            const l = partyLedger(src, KEY, 'customer');
            expect(l.closing).toBe(0);
            expect(l.closing).toBeCloseTo(l.due - l.advance, 2);
            expect(l.rows.filter(r => r.kind === 'difference').map(r => [r.billNo, r.debit, r.credit])).toEqual([['S1', 0, 1], ['S2', 1, 0], ['S3', 0, 0.4]]);
        });

        test('SB-1 / DB-4: a past FY\'s dues at the year end and duesAt(now) use the stored due (= Dues)', () => {
            const src = { retailSales: [], wholesaleSales: [], purchases: [
                { id: 'P1', billNumber: 'P1', supplierName: 'Supp', customerName: 'Supp', timestamp: at(2026, 1, 18), grandTotal: 90304, payment: { cash: 85570, online: 0, due: 0 } },
                { id: 'P2', billNumber: 'P2', customerName: 'Supp', timestamp: at(2026, 2, 5), grandTotal: 500, payment: { cash: 0, online: 0, due: 500 }, payments: [{ id: 'q', cash: 500, online: 0, amount: 500, at: at(2026, 5, 1) }] }
            ] };
            src.purchases[1].payment = { cash: 500, online: 0, due: 0 };
            expect(duesAt(src, fyRange(2025).to).payable).toBe(500);
            expect(duesAt(src, Infinity).payable).toBe(outstandingTotals(src).payable.total);
        });

        test('DA-1 / DB-1 / M14: a party paid ahead reads "Advance ₹X" (English and Hindi), on the page and the customer copy', () => {
            const src = [bill('A1', at(2026, 10, 2), 1000, { cash: 1200, online: 0, due: -200 })];
            const l = partyLedger({ purchases: [], wholesaleSales: [], retailSales: src }, KEY, 'customer');
            expect([l.closing, l.due, l.advance]).toEqual([-200, 0, 200]);
            AppState.salesHistory = [];
            AppState.retailSalesHistory = copy(src);
            StatementsManager.openParty(KEY, 'customer');
            const doc = document.getElementById('statementsDoc');
            expect(doc.querySelector('.st-balance .hero-fig').textContent).toBe('Advance ₹200');
            expect(doc.textContent).not.toMatch(/to receive/);
            expect(doc.textContent).toMatch(/Matches Dues/);
            expect(StatementsManager.current.statement.balance).toMatch(/Advance ₹200$/);
            expect(StatementsManager.current.share).not.toMatch(/to receive/);
            expect(t('ui.statements.advance', { amount: '₹200' }, 'hi')).toBe('एडवांस ₹200');
        });

        test('DA-4 / M15: the ledger opened from Dues › Retail reads retail bills only and its ✓ matches that list', () => {
            const src = { purchases: [], retailSales: [bill('R1', at(2026, 10, 2), 300, { cash: 0, online: 0, due: 300 })],
                wholesaleSales: [bill('W1', at(2026, 10, 3), 700, { cash: 0, online: 0, due: 700 })] };
            expect(partyLedger(src, KEY, 'customer', { scope: 'retail' })).toMatchObject({ closing: 300, due: 300 });
            expect(partyLedger(src, KEY, 'customer')).toMatchObject({ closing: 1000, due: 1000 });
            AppState.retailSalesHistory = copy(src.retailSales);
            AppState.salesHistory = copy(src.wholesaleSales);
            StatementsManager.selectParty(KEY, 'customer', 'due', 'retail');
            StatementsManager.open('party');
            expect(document.querySelector('#statementsDoc .st-balance .hero-fig').textContent).toBe('₹300 to receive');
            // a role without Wholesale never sees wholesale bills in the ledger
            AppState.userRole = 'member';
            AppState.settings = { roleAccess: { member: { wholesale: false } } };
            StatementsManager.selectParty(KEY, 'customer', 'due', null);
            expect(StatementsManager.ledgerScope()).toBe('retail');
        });
    });
});

describe('FY statement (ST7), the accountant CSV with expenses, and the month statement (ST-2, ST-4)', () => {
    const num = (s) => Number(String(s).replace(/−/g, '-').replace(/[^\d.-]/g, ''));
    const at = (y, m, d, h = 0, min = 0) => new Date(y, m - 1, d, h, min).getTime();
    const iso = (ms) => new Date(ms).toISOString();
    const sale = (id, t, total, paid) => ({ id, billNumber: id, date: iso(t), timestamp: t, customerName: 'Buyer A', total, grandTotal: total, paymentMode: 'cash', cashAmount: paid, payment: { cash: paid, online: 0, due: total - paid }, items: [] });
    // A sale, an expense and a withdrawal on each side of the year end (31 Mar 23:30 / 1 Apr 00:00)
    const edge = () => ({
        purchases: [], wholesaleSales: [], stockAdjustments: [],
        retailSales: [sale('R-MAR', at(2026, 3, 31, 23, 30), 1000, 600), sale('R-APR', at(2026, 4, 1), 300, 300)],
        expenses: [
            { id: 'e-mar', date: '2026-03-31', amount: 200, type: 'Rent', category: 'business' },
            { id: 'e-apr', date: '2026-04-01', amount: 70, type: 'Transport', category: 'business', remarks: 'auto' },
            { id: 'e-own', date: '2026-04-01', amount: 40, category: 'personal' }
        ],
        withdrawals: [{ id: 'w-mar', date: '2026-03-31', amount: 500, purpose: 'personal' }, { id: 'w-apr', date: '2026-04-01', amount: 900, purpose: 'Home' }]
    });

    test('FY boundaries: 31 Mar belongs to the year before, 1 Apr 00:00 starts the new one', () => {
        expect(fyStartYear(at(2026, 3, 31, 23, 59))).toBe(2025);
        expect(fyStartYear(at(2026, 4, 1))).toBe(2026);
        expect(fyStartYear(at(2027, 1, 15))).toBe(2026);
        expect(fyRange(2025)).toEqual({ from: at(2025, 4, 1), to: at(2026, 4, 1) });
        const src = edge();
        const year = (y) => yearStatement(moneySummary({ ...src, base: { state: {}, from: -Infinity } }, fyRange(y)));
        expect(year(2025)).toMatchObject({ sales: 1000, withdrawals: 500, expenses: 200 });
        expect(year(2026)).toMatchObject({ sales: 300, withdrawals: 900, expenses: 70, personal: 40 });
        const acc = (y) => accountantLines(src, fyRange(y)).map(r => `${r.entry}:${r.billNo || r.category}`);
        expect(acc(2025)).toEqual(['expense:Rent', 'withdrawal:', 'bill:R-MAR']);
        expect(acc(2026).sort()).toEqual(['bill:R-APR', 'expense:Transport', 'personal_expense:personal', 'withdrawal:']);
    });

    test('M12, M13: day book expenses are business only (as Money) for every role; written-off dues are rows in the day book and the accountant CSV', () => {
        const src = edge();
        src.retailSales[1] = { ...sale('R-APR', at(2026, 4, 1), 300, 50), payments: [{ id: 'wo1', kind: 'writeOff', amount: 250, at: at(2026, 4, 1, 18) }] };
        src.purchases = [{ id: 'P1', billNumber: 'P1', date: iso(at(2026, 4, 1, 9)), timestamp: at(2026, 4, 1, 9), supplierName: 'Seller A', total: 500, grandTotal: 500, payment: { cash: 400, online: 0, due: 100 }, items: [],
            payments: [{ id: 'wo2', kind: 'writeOff', amount: 100, at: at(2026, 4, 1, 19) }] }];
        const day = { from: at(2026, 4, 1), to: at(2026, 4, 2) };
        const owner = dayBook(src, day);
        const staff = dayBook(src, day, { personal: false });
        expect([owner.totals.expenses, staff.totals.expenses]).toEqual([70, 70]);
        expect([owner.totals.personal, staff.totals.personal]).toEqual([40, 0]);
        expect([owner.totals.writtenOff, owner.totals.writtenOffPayable]).toEqual([250, 100]);
        expect(owner.rows.filter(r => r.kind.startsWith('writeOff')).map(r => [r.kind, r.billNo, r.amount, r.cash, r.online])).toEqual([['writeOff', 'R-APR', 250, 0, 0], ['writeOffPaid', 'P1', 100, 0, 0]]);
        const m = moneySummary({ ...src, base: { state: {}, from: -Infinity } }, day);
        expect(owner.totals.expenses).toBe(m.M4.total);
        expect(owner.totals.writtenOff).toBe(m.M5);
        const acc = accountantLines(src, day).filter(r => r.entry.startsWith('write_off')).map(r => [r.entry, r.billNo, r.payment, r.cash, r.online, r.category]);
        expect(acc).toEqual([['write_off', 'R-APR', 250, 0, 0, 'bad_debt'], ['write_off_payable', 'P1', 100, 0, 0, 'payable_written_off']]);
    });

    test('M11: the year statement\'s stock section adds up: start + purchases at line value ± corrections − end = cost of what was sold', () => {
        const r = { from: fyRange(2026).from, to: NOW + 1 };
        const m = moneySummary({ ...data, items: AppState.items || [], base: { state: {}, from: -Infinity } }, r);
        expect(m.M17).not.toBeNull();
        expect(m.M17.opening + m.M17.purchases + m.M17.adjustments - m.M17.gap - m.M17.closing).toBeCloseTo(m.M2, 2);
        StatementsManager.open('fy');
        const lines = [...document.querySelectorAll('#statementsDoc .ins-line')].map(l => l.firstElementChild.textContent);
        expect(lines).toContain(t('ui.money.plus_bought'));
        expect(lines).toContain(t('ui.statements.f_purchase_bills'));
        expect(lines).toContain(t('ui.statements.f_cogs_eq'));
    });

    test('dues at the year end count what was open on 31 Mar, not payments made after it', () => {
        const src = edge();
        src.retailSales[0].payments = [{ id: 'p1', cash: 400, online: 0, at: at(2026, 4, 2, 10) }];
        src.retailSales[0].payment = { cash: 1000, online: 0, due: 0 };
        expect(duesAt(src, fyRange(2025).to).receivable).toBe(400);
        expect(duesAt(src, Infinity).receivable).toBe(outstandingTotals(src).receivable.total);
    });

    test('the year adds up: gross profit − expenses (by category, labour, written off) = net profit; withdrawals are not expenses', () => {
        const r = { from: fyRange(2026).from, to: NOW + 1 };
        const m = moneySummary({ ...data, base: { state: {}, from: -Infinity } }, r);
        const y = yearStatement(m);
        expect(m.M9).toBeGreaterThan(0);
        expect(y.withdrawals).toBe(m.M9);
        expect(y.expenses).toBeCloseTo(m.M4.total - m.M7 + m.M5, 2);
        expect(y.gross - y.expenses).toBeCloseTo(y.profit, 2);
        expect(y.categories.reduce((a, c) => a + c.total, 0) + y.labour.paid).toBeCloseTo(m.M4.total, 2);
        // D-038: profit's labour is paid − cut from bills, so the cut is not lost from the year
        expect(y.labour.net).toBeCloseTo(y.labour.paid - m.M7, 2);
        expect(y.profit).toBeCloseTo(m.M6.total, 2);
    });

    test('accountant CSV has every expense and withdrawal of the range (category, note), adding up to Money', () => {
        const r = { from: new Date(2026, 9, 1).getTime(), to: NOW + 1 };
        const lines = accountantLines(data, r);
        const m = moneySummary({ ...data, base: { state: {}, from: -Infinity } }, r);
        const sum = (entries) => lines.filter(x => entries.includes(x.entry)).reduce((a, x) => a + x.payment, 0);
        expect(sum(['expense'])).toBeCloseTo(m.M4.total, 2);
        expect(sum(['personal_expense'])).toBeCloseTo(m.M8.total, 2);
        expect(sum(['withdrawal'])).toBeCloseTo(m.M9, 2);
        lines.filter(x => x.entry === 'expense').forEach(x => expect(x.category).not.toBe(''));
        expect(accountantLines(data, r, { personal: false }).some(x => x.entry === 'personal_expense')).toBe(false);
        StatementsManager.set('csvFrom', '2026-10-01');
        StatementsManager.open('accountant');
        const cur = StatementsManager.current;
        expect(cur.csvHeader.slice(-2)).toEqual(['category', 'note']);
        expect(cur.csvRows.filter(row => row[2] === 'withdrawal').length).toBe(lines.filter(x => x.entry === 'withdrawal').length);
        expect(document.querySelector('#statementsDoc .ins-hint')).toBeNull();
        expect(document.querySelector('#statementsDoc .info-tip')).not.toBeNull();
    });

    test('accountant export: an added due\'s note is the row\'s note, in the CSV and the printed copy', () => {
        const t0 = new Date(NOW).setHours(0, 1, 0, 0);
        const added = {
            id: 'adv1', billNumber: '', customerName: 'Ramesh', type: 'retail', isPurchase: false, items: [], total: 5000,
            payment: { cash: 0, online: 0, due: 5000, total: 0 }, timestamp: t0, date: new Date(t0).toISOString(),
            addedDue: { mode: 'cash', note: 'advance for wheat' }
        };
        const r = { from: t0 - 60000, to: NOW + 1 };
        const line = accountantLines({ ...data, retailSales: [...data.retailSales, added] }, r).find(x => x.entry === 'due_added_receivable');
        expect(line).toMatchObject({ party: 'Ramesh', payment: 5000, cash: 5000, note: 'advance for wheat' });
        AppState.retailSalesHistory = [...copy(FIX.retailSales), added];
        StatementsManager.set('csvFrom', isoDay(NOW));
        StatementsManager.open('accountant');
        const cur = StatementsManager.current;
        const row = cur.csvRows.find(x => x[2] === 'due_added_receivable');
        expect(row[cur.csvHeader.indexOf('note')]).toBe('advance for wheat');
        expect(cur.printHtml).toContain('advance for wheat');
    });

    test('CSV days are DD-Mon-YYYY (never month-first in any spreadsheet locale) and times HH:mm, in their own cells', () => {
        expect(csvDay(at(2026, 12, 4, 8, 20))).toBe('04-Dec-2026');
        expect(csvTime(at(2026, 12, 4, 8, 20))).toBe('08:20');
        expect(csvTime(at(2026, 12, 4, 20, 5))).toBe('20:05');
        expect(csvDay('2026-04-12')).toBe('12-Apr-2026');
        expect(csvDay('2026-04-12 21:05')).toBe('12-Apr-2026');
        expect(csvTime('2026-04-12 21:05')).toBe('21:05');
        expect(csvTime('2026-04-12')).toBe('');
        expect([csvDay(null), csvTime(null), csvDay('')]).toEqual(['', '', '']);
    });

    test('every printout carries its rows, not a summary line; the CSV exports print their CSV columns in order, totals first', async () => {
        jest.spyOn(AuditService, 'note').mockImplementation(() => {});
        jest.spyOn(UIManager, 'showModal').mockResolvedValue(true);
        const printed = [];
        jest.spyOn(Exporter, 'printPage').mockImplementation((page) => { printed.push(page); return true; });
        const printOf = async (kind) => {
            StatementsManager.open(kind);
            printed.length = 0;
            expect(await StatementsManager.print()).toBe(true);
            return printed[0];
        };
        StatementsManager.set('csvFrom', '2026-10-01');
        const acc = await printOf('accountant');
        const cur = StatementsManager.current;
        expect(cur.csvRows.length).toBeGreaterThan(3);
        const doc = document.createElement('div');
        doc.innerHTML = acc.html;
        const tables = doc.querySelectorAll('table');
        expect(tables.length).toBe(2);
        expect([...tables[0].querySelectorAll('th')].map(th => th.textContent)).toEqual(['entry', 'count', 'bill_total', 'cash', 'online', 'due', 'difference', 'payment_amount']);
        expect([...tables[1].querySelectorAll('th')].map(th => th.textContent)).toEqual(cur.csvHeader);
        const body = [...tables[1].querySelectorAll('tbody tr')];
        expect(body.length).toBe(cur.csvRows.length);
        body.forEach((tr, i) => {
            const cells = [...tr.children].map(td => td.textContent);
            expect(cells.slice(0, 6)).toEqual(cur.csvRows[i].slice(0, 6).map(v => String(v ?? '')));
        });
        ['expense', 'withdrawal'].forEach(e => expect(body.some(tr => tr.children[2].textContent === e)).toBe(true));
        // Totals first, per bill type: sales and purchases are never added together
        const totals = [...tables[0].querySelectorAll('tbody tr')].map(tr => [...tr.children].map(td => td.textContent));
        const types = [...new Set(cur.csvRows.filter(r => r[2] === 'bill').map(r => r[3]))];
        expect(types.length).toBeGreaterThan(1);
        types.forEach(type => {
            const row = totals.find(c => c[0] === `bill · ${type}`);
            const of = cur.csvRows.filter(r => r[2] === 'bill' && r[3] === type);
            expect(num(row[1])).toBe(of.length);
            expect(num(row[2])).toBeCloseTo(of.reduce((a, r) => a + Number(r[6]), 0), 2);
        });
        expect(totals.some(c => c[0] === 'bill')).toBe(false);
        expect(acc.landscape).toBe(true);
        // "Shop · statement · period" once; no page title repeating it, no "By"
        expect(acc.stampText.endsWith(` · ${cur.title}`)).toBe(true);
        expect(acc.html).not.toContain(cur.title);
        expect(acc.stampText + acc.footText).not.toMatch(/Asha|By:/);
        expect(acc.footText).toMatch(/^Exported: \d{2}-[A-Z][a-z]{2}-\d{4}, \d{2}:\d{2}$/);
        const csv = await printOf('csv');
        doc.innerHTML = csv.html;
        const csvTables = doc.querySelectorAll('table');
        expect(csvTables[1].querySelectorAll('tbody tr').length).toBe(StatementsManager.current.csvRows.length);
        expect([...csvTables[1].querySelectorAll('thead th')].map(th => th.textContent)).toEqual(StatementsManager.current.csvHeader);
        // Totals per type (Purchase / Retail / Wholesale), not one sum of all bills
        const kinds = new Set(StatementsManager.current.csvRows.map(r => r[2]));
        expect(csvTables[0].querySelectorAll('tbody tr').length).toBe(kinds.size);
        for (const kind of ['month', 'fy', 'party']) {
            const page = await printOf(kind);
            doc.innerHTML = page.html;
            expect(doc.querySelectorAll('tbody tr, .ins-line').length).toBeGreaterThan(1);
        }
        // History's day book and an item's stock history (D-044) print their rows too
        for (const run of [() => StatementsManager.exportDayBook('print', isoDay(NOW)), () => StatementsManager.printItem(AppState.items[0].id)]) {
            printed.length = 0;
            expect(await run()).toBe(true);
            doc.innerHTML = printed[0].html;
            expect(doc.querySelectorAll('tbody tr, .ins-line').length).toBeGreaterThan(1);
        }
    });

    test('FY statement page: Money\'s figures of the year, withdrawals apart, printable with its dates', async () => {
        StatementsManager.open('fy');
        expect(StatementsManager.fy).toBe(2026);
        const m = moneySummary({ ...data, base: { state: {}, from: -Infinity } }, { from: fyRange(2026).from, to: NOW + 1 });
        const val = (id) => num(document.querySelector(`#statementsDoc [data-metric-export="${id}"]`).textContent);
        expect(val('M1')).toBe(Math.round(m.M1.total));
        expect(val('M6')).toBe(Math.round(m.M6.total));
        expect(val('M9')).toBe(Math.round(m.M9));
        expect(document.getElementById('statementsDoc').textContent).toMatch(/Dues today/);
        StatementsManager.stepFy(-1);
        expect(StatementsManager.fy).toBe(2025);
        StatementsManager.stepFy(1);
        StatementsManager.stepFy(1);
        expect(StatementsManager.fy).toBe(2026);
        jest.spyOn(AuditService, 'note').mockImplementation(() => {});
        const doc = { write: jest.fn(), close: jest.fn() };
        jest.spyOn(window, 'open').mockReturnValue({ document: doc, print: jest.fn() });
        await StatementsManager.print();
        expect(doc.write.mock.calls[0][0]).toMatch(/Year statement \(FY\) · FY 2026-27/);
        expect(doc.write.mock.calls[0][0]).toMatch(/1 Apr 2026/);
    });

    test('Money › Print on a financial year opens this FY statement', async () => {
        const { setInsightsContext } = await import('../utils/insights-context.js');
        setInsightsContext({ preset: 'last-fy' });
        const selectFy = jest.fn();
        const showTab = jest.fn();
        window.app = { statements: { selectFy }, nav: { showTab } };
        expect(await MoneyManager.printSummary()).toBe(true);
        expect(selectFy).toHaveBeenCalledWith(2025);
        expect(showTab).toHaveBeenCalledWith('statements-fy');
        // A manager can't print or export Statements: Money prints its own summary
        const own = jest.spyOn(MoneyManager, 'summaryNow').mockReturnValue(null);
        jest.spyOn(UIManager, 'showToast').mockImplementation(() => {});
        AppState.userRole = 'manager';
        AppState.settings = { roleAccess: { manager: { finance: true, reports: true } } };
        showTab.mockClear();
        await MoneyManager.printSummary();
        expect(showTab).not.toHaveBeenCalled();
        expect(own).toHaveBeenCalled();
        delete window.app;
        setInsightsContext({ preset: 'this-month' });
    });

    test('month statement: "(estimate)" while a cost is unknown, its warnings in one closed row, an empty month in one line', () => {
        AppState.items = [{ id: 'i', name: 'Rice' }];
        AppState.purchaseHistory = [];
        AppState.salesHistory = [];
        AppState.stockAdjustments = [];
        AppState.expensesHistory = [];
        AppState.withdrawalsHistory = [];
        AppState.retailSalesHistory = [{ id: 'r', billNumber: 'R-1', date: '2026-10-05', timestamp: at(2026, 10, 5, 10), total: 50, grandTotal: 50, cashAmount: 50, items: [{ itemId: 'i', name: 'Rice', qty: 2, rate: 25, total: 50 }] }];
        StatementsManager.open('month');
        const doc = document.getElementById('statementsDoc');
        expect(doc.textContent).toContain(t('ui.money.profit_eq_estimate'));
        const warn = doc.querySelectorAll('.page-warning');
        expect(warn.length).toBe(1);
        expect(warn[0].querySelector('.disclosure-body').hidden).toBe(true);
        StatementsManager.set('month', '2026-08');
        expect(doc.querySelectorAll('.ins-line').length).toBe(0);
        expect(doc.querySelector('.empty').textContent).toBe('No activity in Aug 2026');
    });
});
