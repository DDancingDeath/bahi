/**
 * @fileoverview The Money / Insights calculation layer (utils/business-metrics.js),
 * function by function: spec IDs PERIOD, PERIOD-CUSTOM, CMP, BILL-TIME, M1–M19,
 * I1–I12 and M15's accounts (#74) in docs/calculations.md, worked by hand
 * (#160: these cases kill the mutants the oracle suites let through).
 */
import {
    bankBook, bankMovements, upiBook, bookBoundary, bookAdjustment, accountEntry, accountAgeDays, oldAccounts, drawerTerm, accountId, accountsFromPhone, accountsList, accountsTotal, addsUp, belowCostSales, biggestChange,
    billCount, billTime, change, comparisonRanges, customRangePreset, expenseCategories, itemSummary, lowProfitItems,
    MAX_WORTH_ACCOUNTS, moneySummary, netMoneyByDay, netWorth, outstandingTotals, overdueParties, partySummary, periodHasRecords,
    periodRange, profitPerDay, purchaseItems, recordTime, seasonIndex, seasonKgTotal, seasonWindow, sharePct, soldKgByMonth,
    stockUpItems, stoppedComingCheck, topShare, weeklyKgByItem, weeklyKgWindow
} from '../utils/business-metrics.js';
import { INSIGHTS_DEFAULTS } from '../utils/insights-config.js';
import { dueRows } from '../utils/aging.js';
import { todaySummary } from '../utils/calc/today.js';
import { drawerDay } from '../utils/calc/cash.js';
import { dayBook } from '../utils/statements.js';
import { uncostedMaterial } from '../utils/finance-calc.js';

const DAY = 86400000;
const at = (day, hour = 10, month = 9, year = 2026) => new Date(year, month, day, hour).getTime();
const d = (y, m, day = 1, h = 0, min = 0) => new Date(y, m, day, h, min).getTime();
const NOW = new Date(2026, 9, 15, 14, 30);
const ALL = { from: -Infinity, to: Infinity };
const FULL = { state: {}, from: -Infinity };
const ITEMS = [{ id: 'rice', name: 'Rice', hindiName: 'चावल' }, { id: 'dal', name: 'Dal' }];
const line = (itemId, name, qty, rate, total = qty * rate) => ({ itemId, name, qty, rate, total });
const iso = (t) => new Date(t).toISOString();

describe('BILL-TIME', () => {
    test('a bill counts at its timestamp, else its date; undated is null', () => {
        expect(billTime({ timestamp: at(3) })).toBe(at(3));
        expect(billTime({ date: '03/10/2026' })).toBe(d(2026, 9, 3));
        expect(billTime({})).toBeNull();
        expect(billTime({ date: 'not a date' })).toBeNull();
        expect(recordTime('2026-10-03')).toBe(d(2026, 9, 3));
        expect(recordTime('')).toBeNull();
    });

    test('BILL-COUNT counts activity bills of the period by type', () => {
        const src = {
            purchases: [{ timestamp: at(2) }],
            retailSales: [{ timestamp: at(2) }, { timestamp: at(3), voided: true }, { timestamp: at(3), openingBalance: { amount: 5 } }],
            wholesaleSales: [{ timestamp: at(4) }, { timestamp: at(9) }]
        };
        expect(billCount(src, at(1), at(5))).toEqual({ purchases: 1, retail: 1, wholesale: 1, sales: 2 });
        expect(billCount({}, -Infinity, Infinity)).toEqual({ purchases: 0, retail: 0, wholesale: 0, sales: 0 });
    });
});

describe('PERIOD: periodRange', () => {
    const endOfToday = d(2026, 9, 16);

    test('calendar periods run up to the end of today', () => {
        expect(periodRange('this-month', NOW)).toEqual({ preset: 'this-month', from: d(2026, 9, 1), to: endOfToday, month: '2026-10' });
        expect(periodRange('last-month', NOW)).toEqual({ preset: 'last-month', from: d(2026, 8, 1), to: d(2026, 9, 1), month: '2026-09' });
        expect(periodRange('last-month', new Date(2027, 0, 5))).toMatchObject({ from: d(2026, 11, 1), to: d(2027, 0, 1), month: '2026-12' });
        expect(periodRange('this-year', NOW)).toEqual({ preset: 'this-year', from: d(2026, 0, 1), to: endOfToday });
        expect(periodRange('last-year', NOW)).toEqual({ preset: 'last-year', from: d(2025, 0, 1), to: d(2026, 0, 1) });
        expect(periodRange('last-30', NOW)).toEqual({ preset: 'last-30', from: d(2026, 8, 16), to: endOfToday });
        expect(periodRange('all', NOW)).toEqual({ preset: 'all', from: -Infinity, to: Infinity });
    });

    test('"This month" as the last 30 days, and an April year (settings)', () => {
        expect(periodRange('this-month', NOW, { ...INSIGHTS_DEFAULTS, monthMode: 'last30' }))
            .toEqual({ preset: 'this-month', from: d(2026, 8, 16), to: endOfToday });
        const april = { ...INSIGHTS_DEFAULTS, yearStartMonth: 3 };
        expect(periodRange('this-year', NOW, april)).toMatchObject({ from: d(2026, 3, 1), to: endOfToday });
        expect(periodRange('last-year', NOW, april)).toMatchObject({ from: d(2025, 3, 1), to: d(2026, 3, 1) });
        expect(periodRange('this-year', new Date(2027, 1, 10), april)).toMatchObject({ from: d(2026, 3, 1) });
        expect(periodRange('this-year', new Date(2027, 3, 1, 9), april)).toMatchObject({ from: d(2027, 3, 1) });
    });

    test('a chosen month: whole, or up to today, or empty when it has not started', () => {
        expect(periodRange('month:2026-08', NOW)).toEqual({ preset: 'month:2026-08', from: d(2026, 7, 1), to: d(2026, 8, 1), month: '2026-08' });
        expect(periodRange('month:2026-10', NOW)).toMatchObject({ from: d(2026, 9, 1), to: endOfToday });
        expect(periodRange('month:2026-11', NOW)).toMatchObject({ from: d(2026, 10, 1), to: d(2026, 10, 1) });
    });

    test('PERIOD-CUSTOM: both days included, either order, never past today', () => {
        expect(periodRange('range:2026-10-03:2026-10-01', NOW)).toEqual({
            preset: 'range:2026-10-03:2026-10-01', from: d(2026, 9, 1), to: d(2026, 9, 4), custom: true, first: '2026-10-01', last: '2026-10-03'
        });
        expect(periodRange('range:2026-10-10:2026-10-20', NOW)).toMatchObject({ from: d(2026, 9, 10), to: endOfToday, last: '2026-10-15' });
    });

    test('anything else is this month', () => {
        const thisMonth = { from: d(2026, 9, 1), to: endOfToday, month: '2026-10' };
        ['bogus', 'xmonth:2026-08', 'month:2026-08x', 'range:2026-13-01:2026-10-01', 'range:2026-10-00:2026-10-01',
            'range:2026-02-29:2026-03-01', 'xrange:2026-10-01:2026-10-02', 'range:2026-10-01:2026-10-02x']
            .forEach(p => expect(periodRange(p, NOW)).toEqual({ preset: p, ...thisMonth }));
    });

    test('customRangePreset: two chosen days as a preset, or null', () => {
        expect(customRangePreset('2026-10-05', '2026-10-01', NOW)).toBe('range:2026-10-01:2026-10-05');
        expect(customRangePreset('2026-10-15', '2026-10-20', NOW)).toBe('range:2026-10-15:2026-10-20');
        expect(customRangePreset('2026-10-16', '2026-10-20', NOW)).toBeNull();
        expect(customRangePreset('2026-10-01', 'x', NOW)).toBeNull();
        expect(customRangePreset('x', '2026-10-01', NOW)).toBeNull();
        expect(customRangePreset('x2026-10-01', '2026-10-02', NOW)).toBeNull();
        expect(customRangePreset('2026-10-01', '2026-10-02x', NOW)).toBeNull();
        expect(customRangePreset('2026-02-30', '2026-03-01', NOW)).toBeNull();
    });
});

describe('CMP: comparisonRanges and change', () => {
    test('open-ended periods have nothing to compare with', () => {
        expect(comparisonRanges({ from: -Infinity, to: at(5) })).toEqual({ previous: null, lastYear: null });
        expect(comparisonRanges({ from: at(5), to: Infinity })).toEqual({ previous: null, lastYear: null });
    });

    test('a month so far: the same days of the previous month, to the same time of day', () => {
        const r = comparisonRanges({ preset: 'this-month', month: '2026-10', from: d(2026, 9, 1), to: d(2026, 9, 15, 14, 30) });
        expect(r.previous).toEqual({ from: d(2026, 8, 1), to: d(2026, 8, 15, 14, 30) });
        expect(r.lastYear).toEqual({ from: d(2025, 9, 1), to: d(2025, 9, 15, 14, 30) });
    });

    test('1–28 March compares with all of February', () => {
        expect(comparisonRanges({ preset: 'month:2026-03', month: '2026-03', from: d(2026, 2, 1), to: d(2026, 2, 29) }).previous)
            .toEqual({ from: d(2026, 1, 1), to: d(2026, 2, 1) });
    });

    test('rolling 30 days compare with the 30 days just before, even from the 1st', () => {
        const r = { preset: 'last-30', from: d(2026, 2, 1), to: d(2026, 2, 31) };
        expect(comparisonRanges(r).previous).toEqual({ from: d(2026, 0, 30), to: d(2026, 2, 1) });
        const rolling = { preset: 'this-month', from: d(2026, 2, 1), to: d(2026, 2, 31) };
        expect(comparisonRanges(rolling).previous).toEqual({ from: d(2026, 0, 30), to: d(2026, 2, 1) });
    });

    test('a period not starting on the 1st, or longer than a month: the same length just before', () => {
        expect(comparisonRanges({ preset: 'range:x', from: d(2026, 9, 1, 6), to: d(2026, 9, 11, 6) }).previous)
            .toEqual({ from: d(2026, 8, 21, 6), to: d(2026, 9, 1, 6) });
        expect(comparisonRanges({ preset: 'range:x', from: d(2026, 7, 1), to: d(2026, 8, 11) }).previous)
            .toEqual({ from: d(2026, 7, 1) - 41 * DAY, to: d(2026, 7, 1) });
    });

    test('% change: rounded, "about the same" under 2 %, none without a base', () => {
        expect(change(102, 100)).toEqual({ pct: 2, diff: 2, dir: 'up' });
        expect(change(101, 100)).toEqual({ pct: 1, diff: 1, dir: 'same' });
        expect(change(98, 100)).toEqual({ pct: -2, diff: -2, dir: 'down' });
        expect(change(-50, -100)).toEqual({ pct: 50, diff: 50, dir: 'up' });
        expect(change(5, 0)).toBeNull();
        expect(change(NaN, 5)).toBeNull();
        expect(change(5, Infinity)).toBeNull();
        expect(change(null, 5)).toBeNull();
        expect(change(5, undefined)).toBeNull();
    });
});

describe('moneySummary: M1–M17 of a small week', () => {
    const input = () => ({
        items: ITEMS,
        base: FULL,
        purchases: [
            // ₹1,200 of rice less ₹20 labour; ₹700 cash + ₹300 online at the bill, ₹80 later
            { id: 'p1', supplierName: 'Mohan', timestamp: at(5, 12), items: [line('rice', 'Rice', 20, 60)], laborCharges: 20, grandTotal: 1180,
                payment: { cash: 730, online: 350, due: 100 }, payments: [{ id: 'pp', at: at(9), cash: 30, online: 50 }] }
        ],
        retailSales: [{ id: 'r1', timestamp: at(6), items: [line('rice', 'Rice', 10, 100)], total: 1000, payment: { cash: 600, online: 400, due: 0 } }],
        wholesaleSales: [
            { id: 'w1', customerName: 'Asha', timestamp: at(7), items: [line('rice', 'Rice', 5, 100)], total: 500,
                payment: { cash: 50, online: 400, due: 50 }, payments: [{ id: 'wp', at: at(8), cash: 50, online: 100 }] }
        ],
        expenses: [
            { id: 'e1', date: iso(at(6)), amount: 200, category: 'business', type: 'Rent', paymentMode: 'online' },
            { id: 'e2', date: iso(at(6)), amount: 30, type: 'Tea' },
            { id: 'e3', date: iso(at(6)), amount: 100, category: 'personal' }
        ],
        sessions: [{ id: 's', duePayments: [{ id: 'leg', type: 'received', cash: 25, at: at(8) }] }]
    });

    test('every figure, cash and online apart', () => {
        const m = moneySummary(input(), ALL);
        expect(m.range).toEqual(ALL);
        expect(m.M1).toEqual({ total: 1500, count: 2, due: 50, retail: { total: 1000, count: 1 }, wholesale: { total: 500, count: 1 } });
        expect(m.M2).toBe(900);
        expect(m.M3).toEqual({ total: 600, per100: 40 });
        expect(m.M4).toMatchObject({ total: 230, count: 2, uncategorised: 30 });
        expect(m.M5).toBe(0);
        expect(m.M6).toEqual({ total: 390, per100: 26 });
        expect(m.M7).toBe(20);
        expect(m.M8).toEqual({ total: 100, count: 1 });
        expect(m.M9).toBe(0);
        expect(m.M10).toBe(290);
        expect(m.M12).toEqual({ cash: 675, online: 800, atSale: 1300, dueReceived: 175, dueAdded: 0, total: 1475 });
        expect(m.M13).toEqual({ cash: 860, online: 550, atPurchase: 1000, duePaid: 80, dueAdded: 0, expenses: 330, expensesCash: 130, expensesOnline: 200, total: 1410 });
        expect(m.M14).toBe(65);
        expect(m.M16).toEqual({ total: 1180, count: 1, lineValue: 1200, labour: 20 });
        expect(m.M17).toEqual({ opening: 0, purchases: 1200, cogs: 900, adjustments: 0, closing: 300, now: 300, gap: 0 });
        expect(m.stockNow).toBe(300);
        expect(m.caveats).toEqual([{ key: 'untagged', ids: ['M4'], amount: 30 }]);
    });

    describe('D-038 (OD-03 step 2): labour counts once in profit, as paid − cut from bills', () => {
        // 100 kg rice at ₹50 = ₹5,000 at the line rate, ₹180 labour cut from the bill (pay the supplier ₹4,820); all sold for ₹6,000
        const shop = (labourPaid) => ({
            items: ITEMS, base: FULL,
            purchases: [{ id: 'p1', timestamp: at(5), items: [line('rice', 'Rice', 100, 50)], laborCharges: 180, grandTotal: 4820, payment: { cash: 4820, online: 0, due: 0 } }],
            retailSales: [{ id: 'r1', timestamp: at(6), items: [line('rice', 'Rice', 100, 60)], total: 6000, payment: { cash: 6000, online: 0, due: 0 } }],
            expenses: labourPaid ? [{ id: 'lab', date: iso(at(5, 18)), amount: labourPaid, category: 'business', type: 'Labour' }] : []
        });

        test('₹200 paid to the labourers: profit = 6,000 − 5,000 − (200 − 180) = 980', () => {
            const m = moneySummary(shop(200), ALL, { detail: true });
            expect(m.M2).toBe(5000);
            expect(m.M3.total).toBe(1000);
            expect(m.M4.total).toBe(200);
            expect(m.M7).toBe(180);
            expect(m.M16).toMatchObject({ total: 4820, lineValue: 5000, labour: 180 });
            expect(m.M6.total).toBe(980);
            expect(Object.values(profitPerDay(m)).reduce((a, v) => a + v, 0)).toBe(980);
        });

        test('no double count: paid = cut nets to 0 (profit = profit on goods), nothing paid adds the cut once', () => {
            expect(moneySummary(shop(180), ALL).M6.total).toBe(1000);
            expect(moneySummary(shop(0), ALL).M6.total).toBe(1180);
        });
    });

    test('caveats: cost not known, dues may be missing', () => {
        const m = moneySummary({ ...input(), base: null, duesComplete: false }, ALL);
        expect(m.caveats).toEqual([
            { key: 'history', ids: ['M2', 'M3', 'M6', 'M10', 'M17'] },
            { key: 'untagged', ids: ['M4'], amount: 30 },
            { key: 'dues', ids: ['M5', 'M12', 'M13', 'M14'] }
        ]);
        expect(m).toMatchObject({ M2: null, M3: { total: null, per100: null }, M6: { total: null, per100: null }, M17: null, stockNow: null });
    });

    test('caveats: goods sold before they were bought (uncosted, check line off)', () => {
        const m = moneySummary({
            items: ITEMS, base: FULL,
            retailSales: [{ id: 'r', timestamp: at(2), items: [line('rice', 'Rice', 4, 100)], total: 400 }],
            purchases: [{ id: 'p', timestamp: at(3), items: [line('rice', 'Rice', 10, 60)], grandTotal: 600 }]
        }, { from: at(1), to: at(5) });
        expect(m.caveats).toEqual([
            { key: 'uncosted', ids: ['M2', 'M3', 'M6'], qty: 4, estimate: 240, items: [{ itemKey: 'rice', item: 'Rice', itemHi: 'चावल', qty: 4 }] },
            { key: 'gap', ids: ['M17'], gap: 240 }
        ]);
    });

    test('no bills of a kind given: nothing counted, no profit per ₹100 without sales', () => {
        const m = moneySummary({ base: FULL, purchases: [{ id: 'p', timestamp: at(3), grandTotal: 90 }] }, ALL);
        expect(m.M1).toEqual({ total: 0, count: 0, due: 0, retail: { total: 0, count: 0 }, wholesale: { total: 0, count: 0 } });
        expect(m.M16).toEqual({ total: 90, count: 1, lineValue: 0, labour: 0 });
        expect(m.M3.per100).toBeNull();
        expect(m.caveats).toEqual([]);
    });
});

describe('M4 by category: expenseCategories', () => {
    test('business expenses of the period per type; tagged business without a type is "other", untagged "untagged"', () => {
        const ex = [
            { date: iso(at(1, 0)), amount: 200, category: 'business', type: 'Rent' },
            { date: iso(at(3)), amount: 100, type: ' Rent ' },
            { date: iso(at(3)), amount: '30', type: 'Tea' },
            { date: iso(at(3)), amount: 50, category: 'business' },
            { date: iso(at(3)), amount: 40 },
            { date: iso(at(3)), amount: 999, category: 'personal', type: 'Rent' },
            { date: iso(at(3)), amount: 999, type: 'Rent', voided: true },
            { date: iso(at(5, 0)), amount: 999, type: 'Rent' },
            { date: iso(at(1, 0) - 1), amount: 999, type: 'Rent' },
            { amount: 7, type: 'Undated' }
        ];
        expect(expenseCategories(ex, at(1, 0), at(5, 0))).toEqual([
            { category: 'Rent', total: 300, count: 2 },
            { category: 'other', total: 50, count: 1 },
            { category: 'untagged', total: 40, count: 1 },
            { category: 'Tea', total: 30, count: 1 }
        ]);
        expect(expenseCategories(ex, -Infinity, at(5, 0)).find(r => r.category === 'Undated')).toBeUndefined();
        expect(expenseCategories(ex, -Infinity, Infinity).find(r => r.category === 'Undated')).toEqual({ category: 'Undated', total: 7, count: 1 });
    });
});

describe('outstandingTotals (O3, O4)', () => {
    test('open dues to pay and to receive, with bill counts', () => {
        const src = {
            purchases: [{ payment: { due: 100 } }, { payment: { due: 0 } }],
            retailSales: [{ payment: { due: 30 } }],
            wholesaleSales: [{ payment: { due: 20 } }, { payment: { due: 50 }, cleared: true }]
        };
        expect(outstandingTotals(src)).toEqual({ payable: { total: 100, count: 1 }, receivable: { total: 50, count: 2 } });
        expect(outstandingTotals({})).toEqual({ payable: { total: 0, count: 0 }, receivable: { total: 0, count: 0 } });
    });
});

describe('Items: I1, I2, I7, I8', () => {
    // Rice at ₹100/kg and dal at ₹50/kg; some lines sold below cost; r1 has ₹10 off.
    const data = {
        items: ITEMS, base: FULL,
        purchases: [{ id: 'p1', timestamp: at(1), items: [line('rice', 'Rice', 10, 100), line('dal', 'Dal', 10, 50)], grandTotal: 1500 }],
        retailSales: [
            { id: 'r1', timestamp: at(2), items: [line('rice', 'Rice', 2, 80), line('dal', 'Dal', 1, 60)], total: 210 },
            { id: 'r2', timestamp: at(4), items: [line('dal', 'Dal', 2, 40)], total: 80 },
            { id: 'r3', timestamp: at(5), items: [line('rice', 'Rice', 1, 90)], total: 90 }
        ],
        wholesaleSales: [
            { id: 'w1', timestamp: at(3, 10), items: [line('rice', 'Rice', 3, 120)], total: 360 },
            { id: 'w2', timestamp: at(3, 12), items: [line('rice', 'Rice', 1, 100)], total: 100 }
        ]
    };
    const rice = { itemKey: 'rice', item: 'Rice', itemHi: 'चावल', labour: 0, adjustment: false, costUnknown: false };
    const dal = { itemKey: 'dal', item: 'Dal', itemHi: 'Dal', labour: 0, adjustment: false, costUnknown: false };
    const rest = { itemKey: '', item: '', itemHi: '', sales: -10, labour: 0, qty: 0, cogs: 0, profit: -10, per100: expect.any(Number), retail: -10, wholesale: 0, adjustment: true, costUnknown: false };

    test('I1 / I2: sales, cost and profit per item, retail and wholesale apart, best profit first', () => {
        const m = moneySummary(data, ALL, { detail: true });
        expect(itemSummary(m)).toEqual([
            { ...rice, sales: 710, qty: 7, cogs: 700, profit: 10, per100: 1.41, retail: 250, wholesale: 460 },
            { ...dal, sales: 140, qty: 3, cogs: 150, profit: -10, per100: -7.14, retail: 140, wholesale: 0 },
            rest
        ]);
        expect(itemSummary(m, { type: 'retail' })).toEqual([
            { ...dal, sales: 140, qty: 3, cogs: 150, profit: -10, per100: -7.14, retail: 140, wholesale: 0 },
            rest,
            { ...rice, sales: 250, qty: 3, cogs: 300, profit: -50, per100: -20, retail: 250, wholesale: 0 }
        ]);
        expect(itemSummary(m, { type: 'wholesale' })).toEqual([
            { ...rice, sales: 460, qty: 4, cogs: 400, profit: 60, per100: 13.04, retail: 0, wholesale: 460 }
        ]);
    });

    test('without the cost, items are by sales and have no profit', () => {
        const m = moneySummary({ ...data, base: null }, ALL, { detail: true });
        expect(itemSummary(m).map(r => [r.itemKey, r.sales, r.cogs, r.profit, r.per100])).toEqual([
            ['rice', 710, null, null, null], ['dal', 140, null, null, null], ['', -10, null, null, null]
        ]);
        expect(belowCostSales(m)).toEqual([]);
        expect(itemSummary({})).toEqual([]);
        expect(belowCostSales({})).toEqual([]);
    });

    test('I8: lines sold below their cost, per item, biggest loss first', () => {
        const m = moneySummary(data, ALL, { detail: true });
        expect(belowCostSales(m)).toEqual([
            { itemKey: 'rice', item: 'Rice', itemHi: 'चावल', times: 2, qty: 3, lost: 50 },
            { itemKey: 'dal', item: 'Dal', itemHi: 'Dal', times: 1, qty: 2, lost: 20 }
        ]);
    });

    test('M11 days: profit per local day adds up to M6', () => {
        const m = moneySummary(data, ALL, { detail: true });
        const days = profitPerDay(m);
        expect(days).toEqual({ '2026-10-02': -40, '2026-10-03': 60, '2026-10-04': -20, '2026-10-05': -10 });
        expect(Object.values(days).reduce((a, b) => a + b, 0)).toBe(m.M6.total);
    });

    test('I7: enough sales and under ₹3 profit per ₹100 (or a loss), worst first', () => {
        const rows = [
            { itemKey: 'a', sales: 5000, per100: 2.9 },
            { itemKey: 'b', sales: 6000, per100: 3 },
            { itemKey: 'c', sales: 4999, per100: 1 },
            { itemKey: '', sales: 9000, per100: 1 },
            { itemKey: 'd', sales: 9000, per100: null },
            { itemKey: 'e', sales: 5000, per100: -5 }
        ];
        expect(lowProfitItems(rows).map(r => r.itemKey)).toEqual(['e', 'a']);
        expect(lowProfitItems(undefined)).toEqual([]);
    });
});

describe('I11: purchaseItems', () => {
    test('labour shared by line value; a bill whose lines differ from its total adds a "bill adjustments" row', () => {
        const purchases = [
            { id: 'p1', timestamp: at(2), items: [line('rice', 'Rice', 10, 100), line('dal', 'Dal', 5, 100)], laborCharges: 30, grandTotal: 1470 },
            { id: 'p2', timestamp: at(3), items: [{ name: 'Gur', qty: 2, rate: 50, total: 100 }], grandTotal: 90 },
            { id: 'p3', timestamp: at(3), grandTotal: 100 },
            { id: 'p4', timestamp: at(9), items: [line('rice', 'Rice', 1, 1)], grandTotal: 1 }
        ];
        const rows = purchaseItems(purchases, ITEMS, { from: at(1), to: at(5) });
        expect(rows).toEqual([
            { itemKey: 'rice', item: 'Rice', itemHi: 'चावल', lineValue: 1000, labour: 20, amount: 980, qty: 10 },
            { itemKey: 'dal', item: 'Dal', itemHi: 'Dal', lineValue: 500, labour: 10, amount: 490, qty: 5 },
            { itemKey: 'gur', item: 'Gur', itemHi: 'Gur', lineValue: 100, labour: 0, amount: 100, qty: 2 },
            { itemKey: '', item: '', itemHi: '', lineValue: 0, labour: 0, amount: 90, qty: 0 }
        ]);
        expect(rows.reduce((a, r) => a + r.amount, 0)).toBe(1660);
        expect(purchaseItems(purchases.slice(1, 2), null, ALL)).toEqual([
            { itemKey: 'gur', item: 'Gur', itemHi: 'Gur', lineValue: 100, labour: 0, amount: 100, qty: 2 },
            { itemKey: '', item: '', itemHi: '', lineValue: 0, labour: 0, amount: -10, qty: 0 }
        ]);
    });
});

describe('PARTY: partySummary (I3, I4)', () => {
    test('I3: per customer (case and spaces ignored), the most used spelling, biggest first', () => {
        const src = {
            retailSales: [
                { customerName: 'Asha', timestamp: at(3), total: 100, items: [line('rice', 'Rice', 1, 100)] },
                { customerName: 'Ravi  Kumar', timestamp: at(4), total: 50, items: [] },
                { customerName: 'ravi kumar', date: 'not a date', total: 20 },
                { timestamp: at(2), total: 30 },
                { customerName: 'Asha', timestamp: at(9, 10, 8), total: 1, voided: true }
            ],
            wholesaleSales: [{ customerName: 'asha  ', timestamp: at(5), total: 200, items: [line('rice', 'Rice', 2, 100), line('dal', 'Dal', 1.5, 0)] }]
        };
        expect(partySummary(src, 'sales', ALL)).toEqual([
            { key: 'asha', name: 'Asha', total: 300, count: 2, labour: 0, qty: 4.5, last: at(5) },
            { key: 'ravi kumar', name: 'Ravi Kumar', total: 70, count: 2, labour: 0, qty: 0, last: at(4) },
            { key: '', name: '', total: 30, count: 1, labour: 0, qty: 0, last: at(2) }
        ]);
        expect(partySummary({ retailSales: [{ customerName: 'X', date: 'n/a', total: 5 }] }, 'sales', ALL)[0].last).toBeNull();
    });

    test('I4: per supplier, with labour and kg', () => {
        const src = {
            purchases: [
                { supplierName: 'Mohan', timestamp: at(2), grandTotal: 970, laborCharges: 30, items: [line('rice', 'Rice', 10, 100)] },
                { supplierName: 'mohan', timestamp: at(3), grandTotal: 495, laborCharges: 5, items: [line('dal', 'Dal', 5, 100)] },
                { supplierName: 'Gopal', timestamp: at(1), grandTotal: 1000, items: [] }
            ]
        };
        expect(partySummary(src, 'purchases', { from: at(1, 12), to: at(5) })).toEqual([
            { key: 'mohan', name: 'Mohan', total: 1465, count: 2, labour: 35, qty: 15, last: at(3) }
        ]);
        expect(partySummary({}, 'sales', ALL)).toEqual([]);
    });
});

describe('Stopped coming (I3): stoppedComingCheck', () => {
    const now = NOW;
    const cutoff = now.getTime() - 60 * DAY;
    const b = (name, ...times) => times.map(t => ({ customerName: name, timestamp: t }));
    const ly = (m) => d(2025, m, 10, 10);
    const src = {
        retailSales: [
            ...b('Asha', ly(8), ly(9), ly(10), d(2026, 6, 1, 10)),
            ...b('Ravi', ly(8), ly(9), ly(10), d(2026, 9, 1, 10)),
            ...b('Mohan', ly(8), ly(9)),
            ...b('', ly(8), ly(9), ly(10), d(2026, 1, 1)),
            { customerName: 'Hari', timestamp: ly(8), openingBalance: { amount: 5 } }
        ],
        wholesaleSales: [...b('Gita  Devi', ly(8), ly(9), ly(10), d(2026, 7, 1, 10)), ...b('Hari', ly(9), ly(10))]
    };

    test('bought in each of the same 3 months last year, no bill for 60 days; latest first', () => {
        expect(stoppedComingCheck(src, now)).toEqual({
            list: [
                { key: 'gita devi', name: 'Gita Devi', last: d(2026, 7, 1, 10) },
                { key: 'asha', name: 'Asha', last: d(2026, 6, 1, 10) }
            ],
            known: true
        });
    });

    test('not known when the bills of the last 60 days are not all loaded', () => {
        expect(stoppedComingCheck(src, now, INSIGHTS_DEFAULTS, { loadedFrom: cutoff + 1 })).toEqual({ list: [], known: false });
        const empty = { '2025-09': [], '2025-10': [], '2025-11': [] };
        expect(stoppedComingCheck(src, now, INSIGHTS_DEFAULTS, { loadedFrom: cutoff, snapshotCustomers: empty }).known).toBe(true);
    });

    test('months last year that are not loaded come from that month\'s snapshot, else not known', () => {
        const loadedFrom = d(2025, 9, 1);
        const loaded = (from) => ({ retailSales: src.retailSales.filter(x => x.timestamp >= from), wholesaleSales: src.wholesaleSales.filter(x => x.timestamp >= from) });
        expect(stoppedComingCheck(loaded(loadedFrom), now, INSIGHTS_DEFAULTS, { loadedFrom })).toEqual({ list: [], known: false });
        expect(stoppedComingCheck(loaded(d(2025, 8, 1)), now, INSIGHTS_DEFAULTS, { loadedFrom: d(2025, 8, 1) }).known).toBe(true);
        const sep = [{ key: 'asha', name: 'Asha' }, { name: 'Ravi' }, { name: '' }];
        expect(stoppedComingCheck(loaded(loadedFrom), now, INSIGHTS_DEFAULTS, { loadedFrom, snapshotCustomers: { '2025-09': sep } }).list)
            .toEqual([{ key: 'asha', name: 'Asha', last: d(2026, 6, 1, 10) }]);
    });

    test('a regular known only from the snapshots, with the snapshot spelling', () => {
        const months = { '2025-09': [{ key: 'gopal', name: 'Gopal' }], '2025-10': [{ name: 'Gopal' }], '2025-11': [{ key: 'GOPAL', name: 'gopal' }] };
        expect(stoppedComingCheck({}, now, INSIGHTS_DEFAULTS, { loadedFrom: d(2025, 11, 1), snapshotCustomers: months }))
            .toEqual({ list: [{ key: 'gopal', name: 'Gopal', last: null }], known: true });
    });
});

describe('I10: overdueParties', () => {
    test('parties with a due older than 30 days (an undated one counts, OD-08): count, total on those bills, oldest', () => {
        const bills = [
            { customerName: 'Asha', timestamp: d(2026, 8, 14, 18), payment: { due: 100 } },
            { customerName: 'asha ', timestamp: d(2026, 8, 1, 9), payment: { due: 50 } },
            { customerName: 'Ravi', timestamp: d(2026, 8, 15, 9), payment: { due: 70 } },
            { customerName: 'Paid', timestamp: d(2026, 5, 1), payment: { due: 0 } },
            { customerName: 'Undated', payment: { due: 40 } }
        ];
        expect(overdueParties(bills, NOW)).toEqual({ parties: 2, total: 190, oldestDays: 44 });
        expect(overdueParties(undefined, NOW)).toEqual({ parties: 0, total: 0, oldestDays: 0 });
        // a party with an undated bill still reports its dated bills' age
        expect(overdueParties([...bills, { customerName: 'asha', payment: { due: 5 } }], NOW)).toEqual({ parties: 2, total: 195, oldestDays: 44 });
    });
});

describe('Seasons: I5, I9', () => {
    test('soldKgByMonth: retail + wholesale kg per item and month from the rateStats year docs', () => {
        const docs = [
            { itemId: 'rice', months: { 'm2026-01': { retail: { kg: 10 }, wholesale: { kg: 5 } }, '2026-02': { retail: { kg: '3' } }, mx: { retail: { kg: 9 } }, 'm2026-1': { retail: { kg: 9 } }, 'm2026-03x': { retail: { kg: 9 } } } },
            { itemId: 'rice', months: { 'm2026-01': { wholesale: { kg: 1 } }, 'm2026-04': { retail: { kg: 'x' } } } },
            { itemId: 'dal' }, { months: {} }, null
        ];
        const out = soldKgByMonth(docs);
        expect([...out.entries()]).toEqual([['rice', { '2026-01': 16, '2026-02': 3, '2026-04': 0 }], ['dal', {}]]);
        expect(soldKgByMonth(undefined).size).toBe(0);
    });

    test('M4: within the season window every month since the item\'s first line counts, 0 when nothing sold', () => {
        const span = seasonWindow(new Date(2026, 11, 9, 16));
        expect(span).toMatchObject({ first: '2024-12', last: '2026-11' });
        // Sells May–Oct only, 100 kg a month and 160 kg in October; first line in Apr 2024 (a purchase)
        const months = { 'm2024-04': { purchase: { kg: 50 } } };
        for (const y of [2025, 2026]) for (let m = 5; m <= 10; m++) months[`m${y}-${String(m).padStart(2, '0')}`] = { retail: { kg: m === 10 ? 160 : 100 } };
        const kg = soldKgByMonth([{ itemId: 'a', months }], span).get('a');
        expect(Object.keys(kg)).toHaveLength(24);
        expect(kg['2025-01']).toBe(0);
        const idx = seasonIndex(kg);
        // 1,320 kg over 24 months = 55 a month: October 160 ÷ 55 = 2.91 (busy); January 0 (quiet, not blank)
        expect(idx[9]).toBe(2.91);
        expect(idx[0]).toBe(0);
        // An item that sells 5 months a year (10 months with sales) still gets an index
        const five = {};
        for (const y of [2025, 2026]) for (let m = 6; m <= 10; m++) five[`m${y}-${String(m).padStart(2, '0')}`] = { retail: { kg: 100 } };
        five['m2024-11'] = { purchase: { kg: 10 } };
        expect(seasonIndex(soldKgByMonth([{ itemId: 'b', months: five }], span).get('b'))[7]).toBe(2.4);
        // An item first seen 5 months ago has 5 months: still too new for an index
        const young = soldKgByMonth([{ itemId: 'c', months: { 'm2026-07': { retail: { kg: 10 } } } }], span).get('c');
        expect(Object.keys(young)).toEqual(['2026-07', '2026-08', '2026-09', '2026-10', '2026-11']);
        expect(seasonIndex(young)).toBeNull();
    });

    test('seasonKgTotal: kg over all months', () => {
        expect(seasonKgTotal({ '2026-01': 10, '2026-02': 2.5 })).toBe(12.5);
        expect(seasonKgTotal(undefined)).toBe(0);
    });

    test('seasonIndex: a month\'s kg over the average month, needs 12 months', () => {
        const kg = { total: 500, '2027-01': Infinity, 'x2025-07': 99, '2025-08x': 99 };
        for (let m = 1; m <= 12; m++) kg[`2025-${String(m).padStart(2, '0')}`] = 10;
        kg['2025-06'] = 40;
        kg['2026-06'] = 20;
        const idx = seasonIndex(kg);
        // 13 months, 170 kg: average 13.08; June (40 + 20) / 2 = 30 → 2.29; other months 10 → 0.76
        expect(idx).toEqual([0.76, 0.76, 0.76, 0.76, 0.76, 2.29, 0.76, 0.76, 0.76, 0.76, 0.76, 0.76]);
        const eleven = Object.fromEntries(Object.entries(kg).filter(([k]) => k.startsWith('2025-') && k !== '2025-12'));
        expect(seasonIndex(eleven)).toBeNull();
        const none = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`2025-${String(i + 1).padStart(2, '0')}`, 0]));
        expect(seasonIndex(none)).toBeNull();
        const gaps = { ...none, '2025-03': 12 };
        delete gaps['2025-04'];
        gaps['2024-01'] = 0;
        expect(seasonIndex(gaps)[3]).toBeNull();
    });

    test('stockUpItems: a busy month in the next 8 weeks and stock for fewer weeks than it takes + 4', () => {
        const index = (busy) => Array.from({ length: 12 }, (_, i) => busy[i] ?? 1);
        const rows = [
            { itemKey: 'A', index: index({ 10: 1.5 }), qty: 10, weeklyKg: 5 },
            { itemKey: 'B', index: index({ 11: 2 }), qty: 100, weeklyKg: 10 },
            { itemKey: 'C', index: index({ 0: 3 }), qty: 1, weeklyKg: 10 },
            { itemKey: 'D', index: index({ 10: 2 }), qty: 100, weeklyKg: 5 },
            { itemKey: 'E', index: null, qty: 0, weeklyKg: 5 },
            { itemKey: 'F', index: index({ 10: 2 }), qty: 0, weeklyKg: 0 },
            { itemKey: 'G', index: index({ 10: null, 11: 1.6 }), qty: -5, weeklyKg: 5 },
            { itemKey: 'H', index: index({ 10: 1.5 }), qty: 30, weeklyKg: 5 },
            { itemKey: 'I', index: index({ 10: 1.49 }), qty: 1, weeklyKg: 5 }
        ];
        expect(stockUpItems(rows, NOW)).toEqual([
            { ...rows[6], busyMonth: 11, weeksToBusy: 7, coverWeeks: 0 },
            { ...rows[0], busyMonth: 10, weeksToBusy: 2, coverWeeks: 2 },
            { ...rows[1], busyMonth: 11, weeksToBusy: 7, coverWeeks: 10 }
        ]);
        expect(stockUpItems(undefined, NOW)).toEqual([]);
    });

    test('stockUpItems: a busy month more than 8 weeks away is not yet a card (1 Dec, February busy)', () => {
        const rows = [{ itemKey: 'A', index: Array.from({ length: 12 }, (_, i) => (i === 1 ? 3 : 1)), qty: 0, weeklyKg: 1 }];
        expect(stockUpItems(rows, new Date(2026, 11, 1, 9))).toEqual([]);
        expect(stockUpItems(rows, new Date(2026, 11, 8, 9))[0]).toMatchObject({ busyMonth: 1, weeksToBusy: 8 });
    });

    test('stockUpItems: the busy month being this week is 0 weeks away', () => {
        const rows = [{ itemKey: 'A', index: Array.from({ length: 12 }, (_, i) => (i === 10 ? 2 : 1)), qty: 1, weeklyKg: 1 }];
        expect(stockUpItems(rows, new Date(2026, 9, 31, 12))[0]).toMatchObject({ weeksToBusy: 0, coverWeeks: 1 });
    });

    test('weeklyKgWindow: the last 8 weeks, or from the first loaded bill; none under 2 weeks', () => {
        const end = NOW.getTime();
        expect(weeklyKgWindow(NOW)).toEqual({ from: end - 56 * DAY, to: end + 1, weeks: 8 });
        expect(weeklyKgWindow(end, end - 21 * DAY)).toEqual({ from: end - 21 * DAY, to: end + 1, weeks: 3 });
        expect(weeklyKgWindow(end, end - 14 * DAY)).toEqual({ from: end - 14 * DAY, to: end + 1, weeks: 2 });
        expect(weeklyKgWindow(end, end - 13 * DAY)).toBeNull();
        expect(weeklyKgWindow(end, -Infinity, { weeksBack: 4 })).toEqual({ from: end - 28 * DAY, to: end + 1, weeks: 4 });
        expect(weeklyKgByItem([{ itemKey: 'a', qty: 16 }, { itemKey: 'b', qty: 2 }], 8)).toEqual(new Map([['a', 2], ['b', 0.25]]));
        expect(weeklyKgByItem(undefined, 8)).toEqual(new Map());
    });
});

describe('Shares and checks: I2, I12, AC10 / AC11', () => {
    test('sharePct: whole-number %, 0 of nothing', () => {
        expect(sharePct(25, 200)).toBe(13);
        expect(sharePct(5, 0)).toBe(0);
    });

    test('I12 topShare: the biggest named parties\' share of all parties', () => {
        const rows = [{ key: 'a', total: 500 }, { key: '', total: 300 }, { key: 'b', total: 150 }, { key: 'c', total: 50 }];
        expect(topShare(rows)).toEqual({ total: 1000, top: 700, pct: 70 });
        expect(topShare(rows, 1)).toEqual({ total: 1000, top: 500, pct: 50 });
        expect(topShare(undefined)).toEqual({ total: 0, top: 0, pct: null });
        expect(topShare([{ key: 'a', total: -5 }])).toEqual({ total: -5, top: -5, pct: null });
    });

    test('addsUp: rows add up to the total within ₹1', () => {
        const rows = [{ amount: 100 }, { amount: 50.5 }];
        expect(addsUp(rows, 'amount', 150.5)).toBe(true);
        expect(addsUp(rows, 'amount', 151.5)).toBe(true);
        expect(addsUp(rows, 'amount', 149.4)).toBe(false);
        expect(addsUp(rows, 'amount', 152, 2)).toBe(true);
        expect(addsUp(undefined, 'amount', 0)).toBe(true);
        expect(addsUp(undefined, 'amount', 2)).toBe(false);
    });
});

describe('M14 per day: netMoneyByDay', () => {
    test('money in − money out of each local day, to paise', () => {
        const detail = {
            receivedAtSale: [{ t: d(2026, 9, 1, 9), amount: 100.1 }, { t: null, amount: 999 }],
            dueReceived: [{ t: d(2026, 9, 1, 23), amount: 50.2 }],
            paidAtPurchase: [{ t: d(2026, 9, 2, 1), amount: 80 }],
            duePaid: [{ t: d(2026, 9, 2, 9), amount: '20' }],
            business: [{ t: d(2026, 9, 1, 12), amount: 10 }],
            personal: [{ t: d(2026, 9, 3), amount: 5 }, { t: d(2026, 9, 3), amount: 'x' }]
        };
        expect(netMoneyByDay(detail, ['2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04'])).toEqual([140.3, -100, -5, 0]);
        expect(netMoneyByDay(undefined, ['2026-10-01'])).toEqual([0]);
        expect(netMoneyByDay(detail, undefined)).toEqual([]);
    });
});

describe('M15: net worth and the shared accounts (#74)', () => {
    test('only the chosen terms count; payables are always taken off', () => {
        const t = { stock: 1000, receivable: 300, payable: 200, accounts: 50, drawer: 25 };
        expect(netWorth(t)).toBe(1175);
        const stockOnly = { ...INSIGHTS_DEFAULTS, netWorthTerms: ['stock'] };
        expect(netWorth(t, stockOnly)).toBe(800);
        expect(netWorth({ ...t, accounts: null }, stockOnly)).toBe(800);
        expect(netWorth({ ...t, stock: null }, { ...INSIGHTS_DEFAULTS, netWorthTerms: ['receivable'] })).toBe(100);
        expect(netWorth({ ...t, stock: undefined })).toBeNull();
        expect(netWorth({ ...t, accounts: null })).toBeNull();
    });

    test('accountsTotal: assets minus liabilities', () => {
        expect(accountsTotal([{ balance: 100 }, { balance: '50', type: 'liability' }, { balance: 'x' }, { balance: 0.004 }])).toBe(50);
        expect(accountsTotal(undefined)).toBe(0);
    });

    test('accountId: FNV-1a of the name, case and spaces ignored', () => {
        expect(accountId('')).toBe('a811c9dc5');
        expect(accountId('a')).toBe('ae40c292c');
        expect(accountId('  FooBar ')).toBe('abf9cf968');
        expect(accountId(' SBI   Savings')).toBe(accountId('sbi savings'));
        expect(accountId(undefined)).toBe('a811c9dc5');
    });

    test('ACC-ASOF: accountEntry keeps a real, not-future "as of" day; age and the 7-day nudge', () => {
        expect(accountEntry({ name: 'Bank', balance: 5, asOf: '2026-12-08' }, '2026-12-08').entry.asOf).toBe('2026-12-08');
        ['2026-12-09', '2026-02-30', '08/12/2026', 20261208].forEach(asOf => expect(accountEntry({ name: 'Bank', balance: 5, asOf }, '2026-12-08').entry).not.toHaveProperty('asOf'));
        const now = new Date(2026, 11, 8, 19, 30);
        expect(accountAgeDays('2026-12-08', now)).toBe(0);
        expect(accountAgeDays('2026-11-30', now)).toBe(8);
        expect(accountAgeDays(null, now)).toBeNull();
        const list = [{ id: 'a', asOf: '2026-12-01' }, { id: 'b', asOf: '2026-11-30' }, { id: 'c', asOf: null }];
        expect(oldAccounts(list, now).map(a => a.id)).toEqual(['b', 'c']);
    });

    test('drawerTerm: an open session today is the expected cash now (state open), with the last count\'s day', () => {
        const now = new Date(2026, 11, 8, 12);
        const sessions = [{ date: '2026-12-07', signedOut: true, counted: true, closingBalance: 500 }];
        expect(drawerTerm(sessions, 'ready', now, 1234.567)).toEqual({ state: 'open', amount: 1234.57, date: '2026-12-07' });
        expect(drawerTerm(sessions, 'loading', now, 10)).toEqual({ state: 'open', amount: 10, date: null });
        expect(drawerTerm(sessions, 'ready', now, null).state).toBe('counted');
    });

    test('accountEntry: a name of 1–40 characters and a balance of 0 or more, in whole rupees', () => {
        expect(accountEntry({ name: ' SBI  Savings ', balance: '1234.6' }))
            .toEqual({ id: accountId('sbi savings'), entry: { name: 'SBI Savings', balance: 1235, type: 'asset' } });
        expect(accountEntry({ name: 'Loan', balance: 10, type: 'liability' }).entry.type).toBe('liability');
        expect(accountEntry({ name: 'Loan', balance: 10, type: 'other' }).entry.type).toBe('asset');
        expect(Object.is(accountEntry({ name: 'Zero', balance: -0.4 }).entry.balance, 0)).toBe(true);
        expect(accountEntry({ name: 'x'.repeat(40), balance: 1 })).not.toBeNull();
        expect(accountEntry({ name: 'Max', balance: 1e10 })).not.toBeNull();
        [
            { name: '', balance: 1 }, { name: '   ', balance: 1 }, { name: 'x'.repeat(41), balance: 1 },
            { name: 'A', balance: '' }, { name: 'A', balance: null }, { name: 'A', balance: 'abc' },
            { name: 'A', balance: -1 }, { name: 'A', balance: 1e10 + 1 }, { name: 'A' }, undefined
        ].forEach(input => expect(accountEntry(input)).toBeNull());
    });

    test('accountsList: readable accounts sorted by name, whole rupees', () => {
        const map = {
            a1: { name: ' Zed ', balance: 10.6 }, a2: { name: 'abc', balance: 'x', type: 'liability' }, a3: null,
            a4: { name: '  ' }, a5: 'bad', a0: { name: 'abc', balance: 5 }
        };
        expect(accountsList(map)).toEqual([
            { id: 'a0', name: 'abc', balance: 5, type: 'asset', asOf: null, total: 5, opening: 5, openingDay: null, lineCount: 0, person: true },
            { id: 'a2', name: 'abc', balance: 0, type: 'liability', asOf: null, total: 0, opening: 0, openingDay: null, lineCount: 0, person: true },
            { id: 'a1', name: 'Zed', balance: 11, type: 'asset', asOf: null, total: 11, opening: 11, openingDay: null, lineCount: 0, person: true }
        ]);
        expect(accountsList(null)).toEqual([]);
        expect(accountsList('x')).toEqual([]);
    });

    test('accountsFromPhone: names in another case are one account with their total; the rest stay on the phone', () => {
        const long = `${'L'.repeat(39)} tail`;
        const list = [
            { name: 'SBI', balance: 100 }, { name: ' sbi ', balance: '50' },
            { name: 'Loan', balance: 300, type: 'liability' },
            { name: 'Card', balance: -20 },
            { name: 'Gold', balance: 100 }, { name: 'gold', balance: 150, type: 'liability' },
            { name: 'Even', balance: 40 }, { name: 'even', balance: 40, type: 'liability' },
            { name: '', balance: 5 }, { name: 'X', balance: '' }, { name: 'Y', balance: null }, { name: 'Z', balance: 'abc' }, null,
            { name: 'Big', balance: 2e10 },
            { name: long, balance: 1 }
        ];
        const { map, skipped } = accountsFromPhone(list);
        expect(map).toEqual({
            [accountId('SBI')]: { name: 'SBI', balance: 150, type: 'asset' },
            [accountId('Loan')]: { name: 'Loan', balance: 300, type: 'liability' },
            [accountId('Card')]: { name: 'Card', balance: 20, type: 'liability' },
            [accountId('Gold')]: { name: 'Gold', balance: 50, type: 'liability' },
            [accountId('Even')]: { name: 'Even', balance: 0, type: 'asset' },
            [accountId('L'.repeat(39))]: { name: 'L'.repeat(39), balance: 1, type: 'asset' }
        });
        expect(skipped).toEqual([list[8], list[9], list[10], list[11], list[13]]);
        expect(accountsFromPhone('x')).toEqual({ map: {}, skipped: [] });
    });

    test('accountsFromPhone: at most 30 accounts move', () => {
        const list = Array.from({ length: MAX_WORTH_ACCOUNTS + 1 }, (_, i) => ({ name: `Acc ${i}`, balance: i }));
        const { map, skipped } = accountsFromPhone(list);
        expect(Object.keys(map)).toHaveLength(MAX_WORTH_ACCOUNTS);
        expect(skipped).toEqual([list[MAX_WORTH_ACCOUNTS]]);
    });
});

describe('I6: biggestChange', () => {
    const v = (r) => r.v;

    test('the named row with the largest change either way', () => {
        const now = [{ key: 'a', v: 10 }, { key: 'b', v: 5 }, { key: '', v: 100 }];
        const then = [{ key: 'a', v: 4 }, { key: 'c', v: 9 }];
        expect(biggestChange(now, then, v)).toEqual({ key: 'c', row: then[1], diff: -9 });
        expect(biggestChange(now, undefined, v)).toEqual({ key: 'a', row: now[0], diff: 10 });
    });

    test('a tie keeps the first; no change is no answer', () => {
        expect(biggestChange([{ key: 'a', v: 10 }, { key: 'b', v: 10 }], [], v).key).toBe('a');
        expect(biggestChange([{ key: 'a', v: 3 }], [{ key: 'a', v: 3 }], v)).toBeNull();
        expect(biggestChange(undefined, undefined, v)).toBeNull();
    });
});

describe('bank book (BANK-1…BANK-4, F1)', () => {
    const at = (d, h, m = 0) => new Date(2026, 11, d, h, m).getTime();
    const sale = (id, t, online, cash = 0) => ({ id, timestamp: t, date: '', total: online + cash, items: [], customerName: 'Customer A', payment: { cash, online, due: 0 } });
    const src = () => ({
        retailSales: [sale('r1', at(1, 10), 500), sale('r2', at(2, 11), 0, 300), sale('r0', at(30 - 30, 9), 999)],
        wholesaleSales: [{
            id: 'w1', timestamp: at(1, 9), total: 1000, items: [], customerName: 'Trader One',
            payment: { cash: 0, online: 400, due: 600 }, payments: [{ id: 'p1', online: 400, at: at(3, 12) }]
        }],
        purchases: [{ id: 'pu1', timestamp: at(2, 8), total: 900, items: [], supplierName: 'Supplier North', payment: { cash: 100, online: 800, due: 0 } }],
        expenses: [
            { id: 'e1', date: '2026-12-02', timestamp: at(2, 18), amount: 150, category: 'business', type: 'Bills', paymentMode: 'online' },
            { id: 'e2', date: '2026-12-02', timestamp: at(2, 19), amount: 70, category: 'business', type: 'Tea' },
            { id: 'e3', date: '2026-12-03', timestamp: at(3, 9), amount: 99, category: 'business', paymentMode: 'online', voided: true }
        ],
        withdrawals: [{ id: 'wd1', date: '2026-12-03', timestamp: at(3, 20), amount: 2000, person: 'Owner' }]
    });

    test('BANK-2: online in (sales, dues received) and out (purchases, online expenses, withdrawals); cash never counts', () => {
        const rows = bankMovements(src(), at(1, 0) - 1, at(4, 0));
        expect(rows.map(r => [r.kind, r.amount])).toEqual([
            ['sale', 500], ['purchase', -800], ['expense', -150], ['dueReceived', 400], ['withdrawal', -2000]
        ]);
    });

    test('BANK-4: opening + in − out since the opening day; the opening day\'s own money is in its closing balance', () => {
        const book = bankBook({ balance: 10000, asOf: '2026-12-01' }, src(), at(4, 0));
        // 1 Dec's sale (₹500) is in the 1 Dec closing balance: from 2 Dec, −800 −150 +400 −2000
        expect(book.balance).toBe(10000 - 800 - 150 + 400 - 2000);
        expect(book.rows.map(r => r.balance)).toEqual([9200, 9050, 9450, 7450]);
        expect(bankBook({ balance: 10000, asOf: '2026-11-30' }, src(), at(4, 0)).balance).toBe(10000 + 500 - 800 - 150 + 400 - 2000);
    });

    test('BANK-UPI (D-073, money-A MA-1): two "Bank, with UPI" books count online money once, in the default one', () => {
        const list = accountsList({
            a: { name: 'Axis', balance: 10000, type: 'asset', asOf: '2026-11-30', book: true },
            b: { name: 'Bank of Baroda', balance: 20000, type: 'asset', asOf: '2026-11-30', book: true },
            c: { name: 'AU Bank', balance: 5000, type: 'asset', asOf: '2026-12-08', book: true }
        });
        // unmarked: the book opened first keeps the online money, whatever the new one is called
        expect(upiBook(list)).toEqual({ id: 'a', books: 3, choose: true });
        const moved = 500 - 800 - 150 + 400 - 2000;
        const balances = list.map(a => bankBook(a, src(), at(4, 0), { online: a.id === upiBook(list).id }).balance);
        expect(list.map(a => a.id)).toEqual(['c', 'a', 'b']);
        expect(balances).toEqual([5000, 10000 + moved, 20000]);
        expect(balances.reduce((s, x) => s + x, 0)).toBe(35000 + moved);
        // the one marked upi wins, and then nothing is asked
        const marked = accountsList({ ...Object.fromEntries(list.map(a => [a.id, a])), b: { name: 'Bank of Baroda', balance: 20000, type: 'asset', asOf: '2026-11-30', book: true, upi: true } });
        expect(upiBook(marked)).toEqual({ id: 'b', books: 3, choose: false });
        expect(upiBook(accountsList({ a: list[0] }))).toEqual({ id: 'a', books: 1, choose: false });
        expect(accountEntry({ name: 'Axis', balance: 1, asOf: '2026-11-30', book: true, upi: true }, '2026-12-09').entry.upi).toBe(true);
    });

    test('BANK-1: a balance saved on its own day is true at that moment (later money that day counts, earlier not)', () => {
        expect(bookBoundary('2026-12-01', at(1, 9, 30))).toBe(at(1, 9, 30));
        expect(bookBoundary('2026-12-01', at(2, 9))).toBe(at(2, 0) - 1);
        expect(bookBoundary('2026-12-01')).toBe(at(2, 0) - 1);
        expect(bookBoundary('bad')).toBeNull();
        // saved at 9:30 on 1 Dec: the 9:00 wholesale bill is in it, the 10:00 retail sale is after it
        expect(bankBook({ balance: 10000, asOf: '2026-12-01', at: at(1, 9, 30) }, src(), at(4, 0)).balance).toBe(10000 + 500 - 800 - 150 + 400 - 2000);
    });

    test('M3 / BANK-2: an online expense back-dated to the opening day counts at that day\'s start: before an opening saved that day, after an earlier one', () => {
        // Opened on 1 Dec at 12:00 with ₹5,000; on 2 Dec at 15:00 an online expense of ₹700 is entered for 1 Dec (its date carries the save's clock)
        const back = { ...src(), retailSales: [], wholesaleSales: [], purchases: [], withdrawals: [],
            expenses: [{ id: 'b1', date: '1/12/2026, 3:00:00 pm', timestamp: at(2, 15), amount: 700, category: 'business', paymentMode: 'online' }] };
        expect(bankMovements(back, at(1, 0) - 1, at(4, 0)).map(r => r.t)).toEqual([at(1, 0)]);
        expect(bankBook({ balance: 5000, asOf: '2026-12-01', at: at(1, 12) }, back, at(4, 0)).balance).toBe(5000);
        // The book opened at the close of 30 Nov: the 1 Dec expense is after it
        expect(bankBook({ balance: 5000, asOf: '2026-11-30' }, back, at(4, 0)).balance).toBe(4300);
        // Saved on its own day it keeps its save time: after a 12:00 opening that day
        const same = { ...back, expenses: [{ ...back.expenses[0], timestamp: at(1, 15) }] };
        expect(bankBook({ balance: 5000, asOf: '2026-12-01', at: at(1, 12) }, same, at(4, 0)).balance).toBe(4300);
    });

    test('BANK-3: "adjust balance" sets the balance at its instant (a row with the difference); later money moves from it', () => {
        const book = bankBook({ balance: 10000, asOf: '2026-12-01', adj: [{ d: '2026-12-02', b: 8000 }, { d: '2026-12-09', b: 1 }] }, src(), at(4, 0));
        const adj = book.rows.find(r => r.kind === 'adjust');
        // 2 Dec close was 8,000 (−800 −150 already in it): the adjustment row is the difference from 9,050
        expect(adj).toMatchObject({ amount: 8000 - 9050, balance: 8000 });
        expect(book.balance).toBe(8000 + 400 - 2000);
        expect(book.rows.filter(r => r.kind === 'adjust')).toHaveLength(1);
    });

    test('BANK-3: bookAdjustment: whole rupees (an overdraft may be below 0), not after today, after the opening', () => {
        const acc = { asOf: '2026-12-01' };
        const when = { today: '2026-12-08', now: at(8, 12) };
        expect(bookAdjustment(acc, '-250.4', '2026-12-05', when)).toEqual({ adj: { d: '2026-12-05', b: -250 } });
        expect(bookAdjustment(acc, '900', '2026-12-08', when)).toEqual({ adj: { d: '2026-12-08', b: 900, t: at(8, 12) } });
        expect(bookAdjustment(acc, '900', '2026-12-01', when)).toEqual({ error: 'before' });
        ['', 'x'].forEach(v => expect(bookAdjustment(acc, v, '2026-12-05', when)).toEqual({ error: 'invalid' }));
        expect(bookAdjustment(acc, '1', '2026-12-09', when)).toEqual({ error: 'invalid' });
    });

    test('accountEntry keeps a bank book\'s day, save time on that day and the last 24 adjustments', () => {
        const adj = Array.from({ length: 30 }, (_, i) => ({ d: '2026-12-0' + (1 + (i % 8)), b: i }));
        const e = accountEntry({ name: 'SBI', balance: 100, asOf: '2026-12-01', book: true, at: at(1, 9), adj }, '2026-12-08').entry;
        expect(e).toMatchObject({ book: true, at: at(1, 9), asOf: '2026-12-01' });
        expect(e.adj).toHaveLength(24);
        expect(accountEntry({ name: 'SBI', balance: 100, asOf: '2026-12-01', book: true, at: at(2, 9) }, '2026-12-08').entry).not.toHaveProperty('at');
        expect(accountEntry({ name: 'Loan', balance: 100, type: 'liability', asOf: '2026-12-01', book: true }, '2026-12-08').entry).not.toHaveProperty('book');
    });
});

describe('SAMPLE (D-049): demo bills and expenses count in no total', () => {
    const real = {
        retailSales: [{ id: 'r1', timestamp: at(2), items: [line('rice', 'Rice', 10, 50)], total: 500, payment: { cash: 300, online: 0, due: 200 } }],
        purchases: [{ id: 'p1', timestamp: at(1), items: [line('rice', 'Rice', 20, 30)], grandTotal: 600, payment: { cash: 600, online: 0, due: 0 } }],
        expenses: [{ id: 'e1', date: '2026-10-02', amount: 50, category: 'business', type: 'Tea' }]
    };
    const withSample = {
        retailSales: [...real.retailSales, { id: 'sample_s1', sample: true, billNumber: 'R20261002-S01', timestamp: at(2, 11), items: [line('rice', 'Rice', 5, 60)], total: 300, payment: { cash: 100, online: 0, due: 200 },
            payments: [{ id: 'sp', at: at(2, 12), cash: 50, online: 0 }] }],
        purchases: [...real.purchases, { id: 'sample_p1', sample: true, timestamp: at(1, 11), items: [line('rice', 'Rice', 40, 10)], grandTotal: 400, payment: { cash: 0, online: 0, due: 400 } }],
        expenses: [...real.expenses, { id: 'sample_e1', sample: true, date: '2026-10-02', amount: 70, category: 'business', type: 'Tea' }]
    };
    const day = { from: at(1, 0), to: at(3, 0) };

    test('Money and Insights figures, stock and dues are the same with or without the SAMPLE records', () => {
        const pick = (m) => ({ M1: m.M1, M2: m.M2, M4: m.M4.total, M6: m.M6.total, M14: m.M14, M16: m.M16, M17: m.M17, caveats: m.caveats });
        const without = moneySummary({ items: ITEMS, base: FULL, ...real }, day);
        expect(pick(moneySummary({ items: ITEMS, base: FULL, ...withSample }, day))).toEqual(pick(without));
        expect(without.M1.total).toBe(500);
        expect(outstandingTotals(withSample)).toEqual(outstandingTotals(real));
        expect(dueRows(withSample, 'sale').map(r => r.id)).toEqual(['r1']);
        expect(dueRows(withSample, 'purchase')).toEqual([]);
    });

    test('Today, the cash drawer and the day book (accountant CSV) leave them out', () => {
        const bills = (src) => ({ retail: src.retailSales, purchase: src.purchases, wholesale: [] });
        const today = new Date(2026, 9, 2, 18);
        expect(todaySummary({ bills: bills(withSample), expenses: withSample.expenses, today }))
            .toEqual(todaySummary({ bills: bills(real), expenses: real.expenses, today }));
        expect(todaySummary({ bills: bills(real), expenses: real.expenses, today })).toMatchObject({ sales: 500, purchases: 0 });
        // the SAMPLE bill's due payment also written as an open cash session's leg (same id)
        const session = { id: 's', duePayments: [{ id: 'sp', type: 'received', cash: 50, online: 0, at: at(2, 12), billId: 'sample_s1' }] };
        const real2 = drawerDay({ date: '2026-10-02', bills: bills(real), expenses: real.expenses });
        expect(drawerDay({ date: '2026-10-02', bills: bills(withSample), expenses: withSample.expenses, session })).toEqual(real2);
        expect(real2).toMatchObject({ cashSales: 300, businessExpenses: 50, dueReceived: 0 });
        const book = dayBook(withSample, day);
        expect(book.rows.map(r => r.billNo || r.kind)).not.toContain('R20261002-S01');
        expect(book.totals).toEqual(dayBook(real, day).totals);
    });
});

describe('UNCOSTED-MATERIAL (D-049): profit is an estimate only when enough was sold beyond stock', () => {
    test('more than ₹1,000 or more than 5% of the period\'s sales', () => {
        expect(uncostedMaterial({ qty: 0, revenue: 0 }, 1000)).toBe(false);
        expect(uncostedMaterial({ qty: 2, revenue: 1000 }, 100000)).toBe(false);
        expect(uncostedMaterial({ qty: 2, revenue: 1001 }, 100000)).toBe(true);
        expect(uncostedMaterial({ qty: 1, revenue: 50 }, 1000)).toBe(false);
        expect(uncostedMaterial({ qty: 1, revenue: 51 }, 1000)).toBe(true);
        expect(uncostedMaterial(null, 1000)).toBe(false);
    });

    test('a little sold beyond stock: plain profit, no caveat; a lot: the caveat names the items; either way the item row has no profit', () => {
        const sale = (id, kg, rate) => ({ id, timestamp: at(2), items: [line('rice', 'Rice', kg, rate)], total: kg * rate });
        const stocked = { id: 'p', timestamp: at(1), items: [line('rice', 'Rice', 100, 40), line('dal', 'Dal', 100, 40)], grandTotal: 8000 };
        const dal = { id: 'd', timestamp: at(2), items: [line('dal', 'Dal', 100, 60)], total: 6000 };
        const r = { from: at(1, 0), to: at(5) };
        // 101 kg rice from 100 in stock: 1 kg (₹50) beyond stock of ₹11,050 sales
        const small = moneySummary({ items: ITEMS, base: FULL, purchases: [stocked], retailSales: [sale('s', 101, 50), dal] }, r, { detail: true });
        expect(small.caveats.map(c => c.key)).not.toContain('uncosted');
        expect(itemSummary(small).find(x => x.itemKey === 'rice')).toMatchObject({ costUnknown: true, profit: null, per100: null });
        // 130 kg rice: 30 kg (₹1,500) beyond stock
        const big = moneySummary({ items: ITEMS, base: FULL, purchases: [stocked], retailSales: [sale('s', 130, 50), dal] }, r, { detail: true });
        expect(big.caveats.find(c => c.key === 'uncosted')).toMatchObject({ qty: 30, items: [{ itemKey: 'rice', item: 'Rice', itemHi: 'चावल', qty: 30 }] });
        const rows = itemSummary(big);
        expect(rows.find(x => x.itemKey === 'rice')).toMatchObject({ costUnknown: true, profit: null, per100: null, cogs: 4000 });
        expect(rows.find(x => x.itemKey === 'dal')).toMatchObject({ costUnknown: false, profit: 2000 });
    });
});

test('a busy period with one small item sold beyond stock: no period caveat, but that item\'s row is "Cost not known"', () => {
    const big = { id: 'p', timestamp: at(1), items: [line('rice', 'Rice', 1000, 40)], grandTotal: 40000 };
    const m = moneySummary({
        items: ITEMS, base: FULL, purchases: [big],
        retailSales: [{ id: 'a', timestamp: at(2), items: [line('rice', 'Rice', 1000, 50)], total: 50000 },
            { id: 'b', timestamp: at(2), items: [line('dal', 'Dal', 15, 60)], total: 900 }]
    }, { from: at(1, 0), to: at(5) }, { detail: true });
    expect(m.caveats.map(c => c.key)).not.toContain('uncosted');
    const rows = itemSummary(m);
    expect(rows.find(x => x.itemKey === 'dal')).toMatchObject({ costUnknown: true, profit: null, per100: null, sales: 900 });
    expect(rows.find(x => x.itemKey === 'rice')).toMatchObject({ costUnknown: false, profit: 10000 });
});

describe('CMP-EMPTY: a comparison period with no bill or expense has no baseline', () => {
    test('computed figures and month snapshots', () => {
        expect(periodHasRecords(moneySummary({ items: ITEMS, base: FULL }, { from: at(1), to: at(5) }))).toBe(false);
        expect(periodHasRecords(moneySummary({ items: ITEMS, base: FULL, expenses: [{ id: 'e', date: '2026-10-02', amount: 5 }] }, { from: at(1), to: at(5) }))).toBe(true);
        expect(periodHasRecords(moneySummary({ items: ITEMS, base: FULL, purchases: [{ id: 'p', timestamp: at(2), grandTotal: 90 }] }, { from: at(1), to: at(5) }))).toBe(true);
        expect(periodHasRecords(null)).toBe(false);
        expect(periodHasRecords({ M1: 0, M6: 0 })).toBe(false);
        expect(periodHasRecords({ M1: 0, M1count: 0, M16: 0, M4: 0, M8: 0, M6: null })).toBe(false);
        expect(periodHasRecords({ M1: 0, M6: -20 })).toBe(true);
        expect(periodHasRecords({ M1: 1200, M6: 300 })).toBe(true);
    });
});
