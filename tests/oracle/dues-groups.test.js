/**
 * @fileoverview Oracle test for the Dues groups (O7, O8; DUE-GROUP, D-114): the chips' counts and the group totals
 * the Dues page shows (`groupDueParties(buildAging(dueRows(...)).parties)`) equal the independent oracle on a
 * generated multi-year shop, for Purchases and Sales, with the default and other settings.
 */
import { generateShop } from '../fixtures/generator.js';
import * as O from './oracle.js';
import { buildAging, dueRows, groupDueParties } from '../../www/js/utils/aging.js';

const shop = generateShop({ seed: 112, years: 2 });
const today = new Date(shop.truth.end);
const lists = { purchases: shop.purchases, retailSales: shop.retailSales, wholesaleSales: shop.wholesaleSales };

describe.each([
    ['defaults', { recentDays: 30, longDays: 90, smallBelow: 500 }],
    ['a week / 2 months / ₹2,000', { recentDays: 7, longDays: 60, smallBelow: 2000 }],
    ['no Small', { recentDays: 45, longDays: 180, smallBelow: 0 }]
])('O7 / O8 with %s', (_name, cfg) => {
    test.each([['purchase', 'purchases'], ['sale', 'sales']])('%s: counts and totals == oracle', (filter) => {
        const bills = dueRows(lists, filter);
        const app = groupDueParties(buildAging(bills, { today }).parties, cfg);
        const want = O.dueGroups(filter === 'purchase' ? shop.purchases : [...shop.retailSales, ...shop.wholesaleSales], shop.truth.end, cfg);
        expect(app.counts).toEqual(want.counts);
        Object.keys(want.totals).forEach(k => expect(app.totals[k]).toBeCloseTo(want.totals[k], 2));
        expect(app.counts.all).toBeGreaterThan(0);
        expect(app.counts.long + app.counts.months + app.counts.recent).toBe(app.counts.all);
    });
});
