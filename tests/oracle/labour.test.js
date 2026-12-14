/**
 * @fileoverview Oracle tests for labour (docs/calculations.md T-LAB-1 … T-LAB-5, M20, M21, LABOUR-EXP):
 * the independent oracle reproduces the hand-worked fixture numbers, the Today
 * Labour card shows them, and utils/labour.js agrees with the oracle on
 * generated bills.
 */
import fs from 'fs';
import path from 'path';
import fc from 'fast-check';
import * as O from './oracle.js';
import { DayManager } from '../../www/js/modules/day.js';
import { AnomaliesManager } from '../../www/js/modules/anomalies.js';
import { UIManager } from '../../www/js/ui/ui-manager.js';
import { CashManagementManager } from '../../www/js/modules/cash-management.js';
import { AppState } from '../../www/js/utils/state.js';
import { labourSummary, labourPaid, labourPaidGap } from '../../www/js/utils/labour.js';
import { todaySummary } from '../../www/js/utils/calc/today.js';
import { labourPaidIn, moneySummary } from '../../www/js/utils/business-metrics.js';

const FIX = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../fixtures/calculations/shop-month.json'), 'utf8'));
const NOW = O.timeOf(FIX.now);
const E = FIX.expected.labourToday;
const data = { purchases: FIX.purchases };
const copy = (v) => JSON.parse(JSON.stringify(v));
const text = (id) => document.getElementById(id).textContent;
const amount = (id) => Number(text(id).replace(/[^\d.-]/g, ''));

test('oracle reproduces the hand-worked labour numbers', () => {
    const { settings, ...want } = E;
    expect(O.labourDay(data, NOW, settings)).toEqual(want);
});

describe('Today Labour card == oracle', () => {
    const want = O.labourDay(data, NOW, E.settings);
    beforeEach(() => {
        jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
        jest.setSystemTime(new Date(NOW));
        jest.spyOn(console, 'warn').mockImplementation(() => {});
        jest.spyOn(AnomaliesManager, 'renderDayReport').mockImplementation(() => {});
        AppState.purchaseHistory = copy(FIX.purchases);
        AppState.salesHistory = [];
        AppState.retailSalesHistory = [];
        AppState.expensesHistory = [];
        AppState.settings = { showHindi: false, ...E.settings };
        CashManagementManager.todaySession = null;
        document.body.innerHTML = ['todayLaborCost', 'todayLabourToPay']
            .map(id => `<div id="${id}"></div>`).join('');
        DayManager.loadTodayData();
    });
    afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
        AppState.purchaseHistory = [];
    });

    const breakdown = () => {
        const modal = jest.spyOn(UIManager, 'showModalWithHtml').mockResolvedValue(true);
        DayManager.showLabourBreakdown();
        const box = document.createElement('div');
        box.innerHTML = modal.mock.calls[0][0];
        return box;
    };
    test('T-LAB-1 deducted from farmers (the bills in the breakdown)', () => {
        expect(amount('todayLaborCost')).toBe(Math.round(want.T_LAB_1_deducted));
        const deducted = [...breakdown().querySelectorAll('tbody tr')].filter(tr => Number(tr.lastElementChild.textContent.replace(/[^\d.-]/g, '')) > 0);
        expect(deducted).toHaveLength(want.T_LAB_1_bills);
    });
    test('T-LAB-2 to pay labour, with its working in the breakdown', () => {
        expect(amount('todayLabourToPay')).toBe(Math.round(want.T_LAB_2_toPay));
        expect(breakdown().textContent).toContain(`= deducted ₹${want.T_LAB_1_deducted} + light packets ${want.T_LAB_2_kg} kg ÷ 35 kg = ${want.T_LAB_2_packages} × ₹6`);
    });
    test('T-LAB-3 difference: Today shows no line for it (owner, Today layout); it is Estimated pay − Deducted on the card', () => {
        expect(amount('todayLabourToPay') - amount('todayLaborCost')).toBe(Math.round(want.T_LAB_3_difference));
        expect(document.getElementById('todayLabourDiff')).toBeNull();
    });
});

describe('OD-03 step 1: paid to labourers (T-LAB-4 / M20) and paid − deducted (T-LAB-5 / M21) == oracle', () => {
    const DAY = '2026-10-21';
    const at = O.timeOf(`${DAY}T10:00:00`);
    const TYPES = ['Labour', 'labor', ' LABOUR  charges', 'Labourers', 'labour-loading', 'मजदूरी', 'मज\u093Cदूरी', 'लेबर', 'लेबर चार्ज', 'लेबरी', 'Laboratory', 'Tea', 'Salary', '', 'personal', 'Labor 2'];
    const expense = fc.record({
        type: fc.constantFrom(...TYPES), amount: fc.integer({ min: 0, max: 500000 }).map(x => x / 100),
        category: fc.constantFrom(undefined, 'business', 'personal', 'Personal'), voided: fc.boolean(),
        date: fc.constantFrom(DAY, '2026-10-20', '2026-10-22', '2026-10-05', '2026-09-30')
    }).map(e => Object.fromEntries(Object.entries(e).filter(([, v]) => v !== undefined)));
    const bill = fc.record({ laborCharges: fc.integer({ min: 0, max: 900 }), date: fc.constantFrom(DAY, '2026-10-20') })
        .map((b, i) => ({ id: `p${i}`, ...b, items: [{ qty: 10, weights: [10] }] }));

    test('Today: the day\'s business Labour expenses, and their difference from T-LAB-1', () => {
        fc.assert(fc.property(fc.array(expense, { maxLength: 12 }), fc.array(bill, { maxLength: 4 }), (expenses, purchases) => {
            const data = O.withoutVoided({ expenses, purchases });
            const want = O.labourPaid(data, O.dayRange(at));
            const deducted = O.labourDay(data, at).T_LAB_1_deducted;
            const got = todaySummary({ bills: { purchase: purchases }, expenses, today: new Date(at) }).labour;
            expect(got.paid).toEqual(want);
            expect(got.paidGap.difference).toBe(O.r2(want.amount - deducted));
            expect(got.paidGap.kind).toBe(Math.abs(want.amount - deducted) < 0.5 ? 'same' : want.amount > deducted ? 'more' : 'less');
        }), { seed: 303, numRuns: Number(process.env.FC_RUNS) || 300 });
    });

    test('Money › Spending (M20): the period\'s business Labour expenses, never more than M4 (they are part of it)', () => {
        const range = [O.timeOf('2026-10-01T00:00:00'), O.timeOf('2026-11-01T00:00:00')];
        fc.assert(fc.property(fc.array(expense, { maxLength: 12 }), (expenses) => {
            const want = O.labourPaid(O.withoutVoided({ expenses }), range);
            const got = labourPaidIn(expenses, range[0], range[1]);
            expect(got).toEqual(want);
            const m = moneySummary({ items: [], purchases: [], wholesaleSales: [], retailSales: [], stockAdjustments: [], expenses, withdrawals: [], base: { state: {}, from: -Infinity } }, { from: range[0], to: range[1] });
            expect(got.amount).toBeLessThanOrEqual(m.M4.total + 0.001);
        }), { seed: 303, numRuns: Number(process.env.FC_RUNS) || 200 });
    });

    test('the card shows them: ₹100 paid (3 expenses) against ₹72 deducted = ₹28 more paid', () => {
        const got = labourPaid([{ type: 'Labor', amount: 50 }, { type: 'labour charges', amount: 40 }, { type: 'मजदूरी', amount: 10 }]);
        expect(got).toEqual({ amount: 100, count: 3 });
        expect(labourPaidGap(got.amount, 72)).toEqual({ difference: 28, amount: 28, kind: 'more' });
        expect(labourPaidGap(71.6, 72).kind).toBe('same');
    });
});

test('utils/labour.js == oracle on generated purchase bills', () => {
    const day = '2026-10-21T10:00:00';
    const weighed = fc.array(fc.integer({ min: 100, max: 9000 }).map(x => x / 100), { minLength: 1, maxLength: 6 })
        .map(weights => ({ qty: weights.reduce((a, w) => a + w, 0), weights }));
    const older = fc.record({
        qty: fc.integer({ min: 0, max: 200000 }).map(x => x / 100),
        packets: fc.oneof(fc.constant(undefined), fc.integer({ min: 1, max: 40 }))
    }).map(({ qty, packets }) => (packets === undefined ? { quantity: qty } : { qty, packets }));
    const bill = fc.record({
        items: fc.array(fc.oneof(weighed, older), { maxLength: 4 }),
        laborCharges: fc.oneof(fc.constant(0), fc.integer({ min: 1, max: 500 })),
        laborCalc: fc.constantFrom(undefined, null, '6 × 0', '6 × 3'),
        totalPackets: fc.constantFrom(undefined, 0, 5, 20),
        opening: fc.boolean()
    }).map(({ items, laborCharges, laborCalc, totalPackets, opening }, i) => (opening
        ? { id: `o${i}`, date: day, items: [], laborCharges, openingBalance: { amount: 100 } }
        : { id: `p${i}`, date: day, items, laborCharges, laborCalc, totalPackets }));
    const settings = fc.record({
        laborRate: fc.integer({ min: 1, max: 5000 }).map(x => x / 100),
        labourPackageKg: fc.integer({ min: 100, max: 20000 }).map(x => x / 100),
        heavyWeightThreshold: fc.integer({ min: 10, max: 60 })
    });
    fc.assert(fc.property(fc.array(bill, { maxLength: 12 }), settings, (bills, s) => {
        const want = O.labourDay({ purchases: bills }, O.timeOf(day), s);
        const got = labourSummary(bills, s);
        expect({
            T_LAB_1_deducted: got.deducted.amount, T_LAB_1_bills: got.deducted.bills,
            T_LAB_2_kg: got.toPay.kg, T_LAB_2_packages: got.toPay.packages, T_LAB_2_toPay: got.toPay.amount,
            T_LAB_3_difference: got.difference
        }).toEqual(want);
    }), { seed: 4242, numRuns: Number(process.env.FC_RUNS) || 200 });
});

describe('D-108: estimated pay = labour deducted + light packets of the bills with Labour ticked ÷ package weight', () => {
    const day = '2026-10-21T10:00:00';
    const bags = (...groups) => groups.flatMap(([count, kg]) => Array(count).fill(kg));
    const bill = (id, weights, laborCharges, laborCalc = null) => ({ id, date: day, items: [{ qty: weights.reduce((a, w) => a + w, 0), weights }], laborCharges, laborCalc });
    const A = bill('A', bags([10, 40]), 60, '6 × 10');
    const B = bill('B', bags([20, 25]), 0, '6 × 0');
    const C = bill('C', bags([5, 40], [4, 25]), 0);
    const D = bill('D', bags([10, 40]), 40);
    const M = bill('M', bags([3, 40], [4, 25]), 18, '6 × 3');
    const check = (bills, T_LAB_1_deducted, T_LAB_2_kg, T_LAB_2_packages, T_LAB_2_toPay) => {
        const want = O.labourDay({ purchases: bills }, O.timeOf(day));
        expect(want).toMatchObject({ T_LAB_1_deducted, T_LAB_2_kg, T_LAB_2_packages, T_LAB_2_toPay });
        expect(labourSummary(bills, {}).toPay).toMatchObject({ deducted: T_LAB_1_deducted, kg: T_LAB_2_kg, packages: T_LAB_2_packages, amount: T_LAB_2_toPay });
    };
    test('A (10 × 40 kg, ₹60) + B (20 × 25 kg light, ₹0) = 60 + ⌈500 ÷ 35⌉ = 15 × ₹6 = ₹150', () => check([A, B], 60, 500, 15, 150));
    test('C, Labour unticked (5 × 40 + 4 × 25), adds ₹0', () => {
        check([C], 0, 0, 0, 0);
        check([A, B, C], 60, 500, 15, 150);
    });
    test('D, 10 heavy packets with ₹40 typed by hand, adds the ₹40', () => check([A, B, C, D], 100, 500, 15, 190));
    test('a bill with heavy and light packets: ₹18 for 3 heavy + ⌈100 ÷ 35⌉ = 3 × ₹6 = ₹36', () => {
        check([M], 18, 100, 3, 36);
        check([A, B, C, D, M], 118, 600, 18, 226);
    });
});
