/**
 * @fileoverview Oracle for Number checks AC1 / AC8 (docs/calculations.md, D-100) on shops that sell
 * beyond stock, which tests/fixtures/generator.js never does: random purchases, sales (also beyond
 * stock and returns), stock adjustments with and without a rate. On any such history:
 *   - AC1 passes: the app's own accounting (#215: kg sold beyond stock cost ₹0; F8 / M17: a purchase
 *     that refills them leaves its covered kg out of the stock value) adds up;
 *   - AC8 lists exactly the items an independent kg count puts below zero now;
 *   - Money's all-time Stock check gap (M17, finance-calc.stockMovement) is the refilled shortfall.
 */
import fc from 'fast-check';
import { checkStock } from '../../www/js/utils/number-checks.js';
import { stockMovement } from '../../www/js/utils/finance-calc.js';

const ITEMS = [{ id: 'teel', name: 'Teel' }, { id: 'mahua', name: 'Mahua Naya' }, { id: 'chaval', name: 'Chaval' }];
const T0 = Date.UTC(2026, 10, 16, 4, 0, 0);

const op = fc.oneof(
    fc.record({ kind: fc.constant('purchase'), qty: fc.integer({ min: 1, max: 60 }), rate: fc.integer({ min: 10, max: 120 }), rounded: fc.boolean() }),
    fc.record({ kind: fc.constant('sale'), qty: fc.integer({ min: -5, max: 80 }), retail: fc.boolean() }),
    fc.record({ kind: fc.constant('adjustment'), type: fc.constantFrom('add', 'remove', 'set'), qty: fc.integer({ min: 0, max: 40 }),
        rate: fc.constantFrom(0, 0, 25, 60), opening: fc.boolean() })
);
const step = fc.record({ item: fc.constantFrom(...ITEMS), op });

/** Shop records from the steps, one minute apart. */
function shopOf(steps) {
    const data = { items: ITEMS, purchases: [], wholesaleSales: [], retailSales: [], stockAdjustments: [] };
    steps.forEach(({ item, op: o }, i) => {
        const timestamp = T0 + i * 60000;
        const id = `x${i}`;
        if (o.kind === 'purchase') {
            const total = o.rounded ? Math.round(o.qty * o.rate * 0.97) : o.qty * o.rate;
            data.purchases.push({ id, timestamp, grandTotal: total, items: [{ itemId: item.id, name: item.name, qty: o.qty, rate: o.rate, total }] });
        } else if (o.kind === 'sale') {
            const bill = { id, timestamp, total: o.qty * 50, items: [{ itemId: item.id, name: item.name, qty: o.qty, rate: 50, total: o.qty * 50 }] };
            data[o.retail ? 'retailSales' : 'wholesaleSales'].push(bill);
        } else {
            data.stockAdjustments.push({ id, timestamp, itemId: item.id, itemName: item.name, adjustType: o.type, quantity: o.qty, rate: o.rate,
                ...(o.type === 'set' && o.opening ? { reasonCode: 'opening' } : {}) });
        }
    });
    return data;
}

/** Independent kg count: + bought, − sold, adjustments as Stock applies them (a removal never below zero). */
function kgNow(steps) {
    const kg = {};
    steps.forEach(({ item, op: o }) => {
        const cur = kg[item.id] || 0;
        if (o.kind === 'purchase') kg[item.id] = cur + o.qty;
        else if (o.kind === 'sale') kg[item.id] = cur - o.qty;
        else if (o.type === 'add') kg[item.id] = cur + o.qty;
        else if (o.type === 'remove') kg[item.id] = cur - Math.min(o.qty, Math.max(0, cur));
        else kg[item.id] = o.qty;
    });
    return kg;
}

describe('AC1 / AC8 with sales beyond stock (D-100)', () => {
    test('AC1 passes, AC8 lists the items below zero, M17\'s gap is the refilled shortfall', () => {
        fc.assert(fc.property(fc.array(step, { minLength: 1, maxLength: 40 }), (steps) => {
            const data = shopOf(steps);
            const [ac1, ac8] = checkStock(data);
            expect(ac1.rows).toEqual([]);
            const below = Object.entries(kgNow(steps)).filter(([, q]) => q < 0)
                .map(([id, q]) => ({ item: ITEMS.find(i => i.id === id).name, qty: q })).sort((a, b) => a.item.localeCompare(b.item));
            expect(ac8.rows.map(r => ({ item: r.ref.item, qty: r.actual })).sort((a, b) => a.item.localeCompare(b.item))).toEqual(below);
            const m17 = stockMovement({ base: { state: {}, from: -Infinity }, sources: data, items: ITEMS });
            expect(Math.abs(m17.gap - m17.deficitRefilled.value)).toBeLessThanOrEqual(0.02);
        }), { numRuns: Number(process.env.FC_RUNS) || 300, seed: 96 });
    });

    test('a shape like the shop\'s: opening stock never entered, sold, then part bought back', () => {
        const steps = [
            { item: ITEMS[0], op: { kind: 'sale', qty: 50, retail: true } },
            { item: ITEMS[0], op: { kind: 'purchase', qty: 30, rate: 100, rounded: false } },
            { item: ITEMS[2], op: { kind: 'purchase', qty: 20, rate: 40, rounded: false } },
            { item: ITEMS[2], op: { kind: 'sale', qty: 25, retail: false } },
            { item: ITEMS[2], op: { kind: 'purchase', qty: 10, rate: 44, rounded: false } }
        ];
        const [ac1, ac8] = checkStock(shopOf(steps));
        // Before D-100 AC1 listed Teel (should be ₹3,000, found ₹0) and Chaval (should be ₹240, found ₹220) as well
        expect(ac1.status).toBe('pass');
        expect(ac8.rows.map(r => [r.ref.item, r.actual])).toEqual([['Teel', -20]]);
    });
});
