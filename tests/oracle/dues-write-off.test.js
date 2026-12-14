/**
 * @fileoverview Oracle check of Dues' "Write off as loss" for a person (D-109, docs/calculations.md DUE-WRITEOFF-ALL):
 * on the month fixture, every open due to receive of the person with the most is written off exactly as one Write off
 * (OutstandingManager.writeOffFields). The app's Money (M5 dues written off, M6 profit) must equal the independent
 * oracle, profit must drop and M5 rise by the total written off, and net worth must drop by it; no money moves.
 */
import fs from 'fs';
import path from 'path';
import * as O from './oracle.js';
import { moneySummary } from '../../www/js/utils/business-metrics.js';
import { OutstandingManager } from '../../www/js/modules/outstanding.js';
import { readPayment } from '../../www/js/utils/money.js';
import { partyNameKey } from '../../www/js/utils/parties.js';

const FIX = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../fixtures/calculations/shop-month.json'), 'utf8'));
const copy = (v) => JSON.parse(JSON.stringify(v));

describe('Write off as loss for a person (D-109) == oracle', () => {
    test('M5 up and M6 profit down by the total written off; net worth down by it; the app equals the oracle', () => {
        const before = O.withoutVoided(copy(FIX));
        const open = [['retail', before.retailSales], ['wholesale', before.wholesaleSales]]
            .flatMap(([type, list]) => (list || []).map(bill => ({ type, bill, due: O.openDue(bill) })))
            .filter(x => x.due > 0.01 && !O.isOpening(x.bill));
        const byParty = new Map();
        open.forEach(x => {
            const k = partyNameKey(x.bill.customerName);
            byParty.set(k, [...(byParty.get(k) || []), x]);
        });
        const [, dues] = [...byParty.entries()].sort((a, b) => b[1].length - a[1].length)[0];
        expect(dues.length).toBeGreaterThan(0);
        const total = O.r2(dues.reduce((s, x) => s + x.due, 0));

        const after = copy(before);
        dues.forEach(x => {
            const list = x.type === 'retail' ? after.retailSales : after.wholesaleSales;
            const i = list.findIndex(b => b.id === x.bill.id);
            const { update, amount } = OutstandingManager.writeOffFields(x.type, list[i], list[i], 'Not paid for a long time');
            expect(amount).toBe(readPayment(x.bill).due);
            list[i] = { ...list[i], ...update };
        });

        const [m0, m1] = [O.metrics(before), O.metrics(after)];
        expect(O.r2(m1.M5_badDebts - m0.M5_badDebts)).toBe(total);
        expect(O.r2(m0.M6_profit - m1.M6_profit)).toBe(total);
        expect([m1.M12_inCash, m1.M12_inOnline, m1.M13_outCash]).toEqual([m0.M12_inCash, m0.M12_inOnline, m0.M13_outCash]);
        expect(O.r2(O.netWorth(before) - O.netWorth(after))).toBe(total);

        const range = { from: -Infinity, to: Infinity };
        const input = (d) => ({ ...copy(d), sessions: [], base: { state: {}, from: -Infinity } });
        const [a0, a1] = [moneySummary(input(before), range), moneySummary(input(after), range)];
        expect(a1.M5).toBe(m1.M5_badDebts);
        expect(a1.M6.total).toBeCloseTo(m1.M6_profit, 2);
        expect(a0.M6.total - a1.M6.total).toBeCloseTo(total, 2);
    });
});
