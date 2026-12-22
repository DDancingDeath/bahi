/**
 * @fileoverview I8 "Sold below cost" (Insights) and the Item ledger (ST4) use one rule
 * (docs/calculations.md I8, owner decision on #160): a sale is below cost only when its
 * cost of goods sold is more than ₹0.50 above its value.
 */
import { moneySummary, belowCostSales, belowCostCheck } from '../utils/business-metrics.js';
import { itemLedger } from '../utils/statements.js';
import { soldBelowCost, BELOW_COST_ALLOWANCE } from '../utils/money.js';

const at = (day, hour = 10) => new Date(2026, 9, day, hour).getTime();
const ITEMS = [{ id: 'rice', name: 'Rice', hindiName: 'चावल' }];
const line = (qty, rate, total) => ({ itemId: 'rice', name: 'Rice', qty, rate, total });
// 10 kg at ₹100/kg; then 1 kg sold 49 paise under cost and 1 kg sold 51 paise under cost
const src = {
    items: ITEMS,
    base: { state: {}, from: -Infinity },
    purchases: [{ id: 'p', timestamp: at(1), items: [line(10, 100, 1000)], grandTotal: 1000 }],
    retailSales: [
        { id: 'r49', billNo: 'R-49', timestamp: at(2), items: [line(1, 99.51, 99.51)], total: 99.51 },
        { id: 'r51', billNo: 'R-51', timestamp: at(3), items: [line(1, 99.49, 99.49)], total: 99.49 }
    ],
    wholesaleSales: [],
    stockAdjustments: []
};

describe('Sold below cost: 50-paise allowance, the same in Insights (I8) and the Item ledger (ST4)', () => {
    test('the allowance is 50 paise', () => {
        expect(BELOW_COST_ALLOWANCE).toBe(0.5);
        expect(soldBelowCost(99.51, 100)).toBe(false);
        expect(soldBelowCost(99.5, 100)).toBe(false);
        expect(soldBelowCost(99.49, 100)).toBe(true);
    });

    test('I8: 49 paise under is not flagged, 51 paise under is', () => {
        const m = moneySummary(src, { from: -Infinity, to: Infinity }, { detail: true });
        expect(belowCostSales(m)).toEqual([{ itemKey: 'rice', item: 'Rice', itemHi: 'चावल', times: 1, qty: 1, lost: 0.51 }]);
    });

    test('Item ledger: 49 paise under is not flagged, 51 paise under is', () => {
        const sales = itemLedger(src, ITEMS, 'rice').rows.filter(r => r.kind === 'retail');
        expect(sales.map(r => [r.billNo, r.cost, r.belowCost])).toEqual([['R-49', 100, false], ['R-51', 100, true]]);
    });

    test('an item\'s lines on one bill are judged together, in both views', () => {
        const two = {
            ...src,
            retailSales: [
                // 30 paise under twice: 60 paise under for the bill
                { id: 'a', billNo: 'R-A', timestamp: at(2), items: [line(1, 99.7, 99.7), line(1, 99.7, 99.7)], total: 199.4 },
                // ₹1 under and ₹1 over: even for the bill
                { id: 'b', billNo: 'R-B', timestamp: at(3), items: [line(1, 99, 99), line(1, 101, 101)], total: 200 }
            ]
        };
        const m = moneySummary(two, { from: -Infinity, to: Infinity }, { detail: true });
        expect(belowCostSales(m)).toEqual([{ itemKey: 'rice', item: 'Rice', itemHi: 'चावल', times: 1, qty: 2, lost: 0.6 }]);
        const sales = itemLedger(two, ITEMS, 'rice').rows.filter(r => r.kind === 'retail');
        expect(sales.map(r => [r.billNo, r.belowCost])).toEqual([['R-A', true], ['R-A', true], ['R-B', false], ['R-B', false]]);
    });
});

describe('I8-DOUBT: no precise loss when the cost is doubtful', () => {
    // Rates page: Dal is bought at ₹88/kg.
    const DAL = [{ id: 'dal', name: 'Moong dal', hindiName: 'मूंग दाल', rates: [88] }];
    const dal = (qty, rate, total) => ({ itemId: 'dal', name: 'Moong dal', qty, rate, total });
    const sale = (id, day, qty) => ({ id, billNumber: id.toUpperCase(), timestamp: at(day), items: [dal(qty, 96, qty * 96)], total: qty * 96 });
    const run = (over) => belowCostCheck(moneySummary({
        items: DAL, base: { state: {}, from: -Infinity }, purchases: [], retailSales: [], wholesaleSales: [], stockAdjustments: [], ...over
    }, { from: -Infinity, to: Infinity }, { detail: true }));
    // 30 kg typed at ₹8,800/kg instead of ₹88 (100×)
    const typo = { id: 'p1', billNumber: 'P20261114-001', timestamp: at(1), items: [dal(30, 8800, 264000)] };

    test('a doubtful purchase rate: no ₹ lost, the item and its bill are listed as uncertain', () => {
        const r = run({ purchases: [typo], retailSales: [sale('s1', 2, 2), sale('s4', 3, 5)] });
        expect(r.sure).toEqual([]);
        expect(r.uncertain).toEqual([{ itemKey: 'dal', item: 'Moong dal', itemHi: 'मूंग दाल', times: 2, qty: 7, reason: 'doubtful-rate', billId: 'p1', billNo: 'P20261114-001', at: at(3) }]);
    });

    test('D-127: an item with kg sold beyond stock in the period claims no loss, even on a line its stock covered', () => {
        // 5 kg bought at ₹100; 2 kg sold at ₹96 (below cost, covered), then 4 kg sold with 3 kg on hand
        const p = { id: 'p5', timestamp: at(1), items: [dal(5, 100, 500)] };
        const r = run({ purchases: [p], retailSales: [sale('s1', 2, 2), sale('s2', 3, 4)] });
        expect(r.sure).toEqual([]);
        expect(r.uncertain.map(u => [u.reason, u.times])).toEqual([['short', 1]]);
        // Without the oversell the covered line is a sure loss
        expect(run({ purchases: [p], retailSales: [sale('s1', 2, 2)] }).sure.map(s => s.lost)).toEqual([8]);
    });

    test('the doubt ends when that stock is sold out or set as Opening stock with a rate; a real loss is then counted', () => {
        const fine = { id: 'p2', timestamp: at(4), items: [dal(10, 100, 1000)] };
        const soldOut = run({ purchases: [typo, fine], retailSales: [sale('s1', 2, 30), sale('s5', 5, 1)] });
        expect(soldOut.sure).toEqual([{ itemKey: 'dal', item: 'Moong dal', itemHi: 'मूंग दाल', times: 1, qty: 1, lost: 4 }]);
        expect(soldOut.uncertain.map(u => [u.times, u.reason])).toEqual([[1, 'doubtful-rate']]);
        const set = run({ purchases: [typo], retailSales: [sale('s5', 5, 1)], stockAdjustments: [{ id: 'a', timestamp: at(3), itemId: 'dal', itemName: 'Moong dal', adjustType: 'set', reasonCode: 'opening', quantity: 30, rate: 100 }] });
        expect(set.sure.map(s => s.lost)).toEqual([4]);
        // D-073: a count with a rate prices only kg added, so the doubtful cost stays in doubt
        const count = run({ purchases: [typo], retailSales: [sale('s5', 5, 1)], stockAdjustments: [{ id: 'a', timestamp: at(3), itemId: 'dal', itemName: 'Moong dal', adjustType: 'set', reasonCode: 'count', quantity: 30, rate: 100 }] });
        expect(count.sure).toEqual([]);
        expect(set.uncertain).toEqual([]);
    });

    test('a doubtful bill that is mixed with good stock keeps the cost in doubt', () => {
        const fine = { id: 'p2', timestamp: at(2), items: [dal(1000, 88, 88000)] };
        const r = run({ purchases: [typo, fine], retailSales: [sale('s5', 5, 1)] });
        expect(r.sure).toEqual([]);
        expect(r.uncertain[0].billNo).toBe('P20261114-001');
    });

    test('cost from a checkpoint (doubtful bill not replayed): a cost ≥ 5× the purchase rate is uncertain', () => {
        const r = belowCostCheck(moneySummary({
            items: DAL, base: { state: { dal: { quantity: 30, rate: 0, totalValue: 264000 } }, from: at(1) },
            purchases: [], retailSales: [sale('s1', 2, 2)], wholesaleSales: [], stockAdjustments: []
        }, { from: at(1), to: Infinity }, { detail: true }));
        expect(r.sure).toEqual([]);
        expect(r.uncertain.map(u => [u.reason, u.billId])).toEqual([['rate-cap', null]]);
    });

    test('sold beyond stock, or stock added without a rate: uncertain', () => {
        const fine = { id: 'p2', timestamp: at(1), items: [dal(1, 300, 300)] };
        expect(run({ purchases: [fine], retailSales: [sale('s1', 2, 3)] }).uncertain.map(u => u.reason)).toEqual(['short']);
        const added = { id: 'a', timestamp: at(2), itemId: 'dal', itemName: 'Moong dal', adjustType: 'add', quantity: 1 };
        const r = run({ purchases: [{ id: 'p3', timestamp: at(1), items: [dal(10, 200, 2000)] }], stockAdjustments: [added], retailSales: [sale('s1', 3, 1)] });
        expect(r.sure).toEqual([]);
        expect(r.uncertain.map(u => u.reason)).toEqual(['unknown-cost']);
    });

    test('Money\'s figures do not change: cost of goods sold and profit stay the replay\'s', () => {
        const m = moneySummary({ items: DAL, base: { state: {}, from: -Infinity }, purchases: [typo], retailSales: [sale('s1', 2, 2)], wholesaleSales: [], stockAdjustments: [] },
            { from: -Infinity, to: Infinity }, { detail: true });
        expect([m.M2, m.M3.total]).toEqual([17600, 192 - 17600]);
        expect(m.detail.stock.cogs[0]).toMatchObject({ amount: 17600, costDoubt: { reason: 'doubtful-rate', billNo: 'P20261114-001' } });
    });
});
