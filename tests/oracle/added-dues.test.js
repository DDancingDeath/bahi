/**
 * @fileoverview Oracle tests for dues added on Dues (D-107, docs/calculations.md DUE-ADD, DUE-ADD-MONEY,
 * DUE-ADJUST): the month fixture plus an advance given in cash, money owed taken online, a balance carried
 * over and an advance adjusted on a purchase. The app's Today (T6–T16), drawer (C1–C7, C11) and Money (M12, M13,
 * M14, M6) must equal the independent oracle, and the added dues must change no sale, purchase or profit.
 */
import fs from 'fs';
import path from 'path';
import * as O from './oracle.js';
import { todaySummary } from '../../www/js/utils/calc/today.js';
import { drawerDay, expectedCash } from '../../www/js/utils/calc/cash.js';
import { moneySummary } from '../../www/js/utils/business-metrics.js';
import { addedDueRecord, adjustUpdate } from '../../www/js/utils/added-dues.js';

const FIX = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../fixtures/calculations/shop-month.json'), 'utf8'));
const NOW = O.timeOf(FIX.now);
const copy = (v) => JSON.parse(JSON.stringify(v));
const at = (offset) => new Date(NOW - offset);
const user = { userId: 'u1', userName: 'Owner' };

function withAddedDues() {
    const advance = addedDueRecord({ id: 'adv1', party: 'Kisan Ram', dir: 'theyOwe', amount: 3000, mode: 'cash', note: 'advance', at: at(3600000), enteredAt: NOW, ...user });
    const owe = addedDueRecord({ id: 'owe1', party: 'Mohan', dir: 'weOwe', amount: 1200, mode: 'online', note: '', at: at(1800000), enteredAt: NOW, ...user });
    const carried = addedDueRecord({ id: 'old1', party: 'Gita', dir: 'theyOwe', amount: 900, mode: 'none', note: 'from the notebook', at: at(600000), enteredAt: NOW, ...user });
    // An advance adjusted on a purchase of Kisan Ram's goods: ₹2,000 of its ₹2,500 due
    const p = { id: 'kp1', billNumber: 'P-K1', customerName: 'Kisan Ram', type: 'purchase', isPurchase: true, items: [{ name: 'Wheat', qty: 100, rate: 25, total: 2500 }],
        billTotal: 2500, grandTotal: 2500, amountPayable: 2500, cashPayment: 0, onlinePayment: 0, payment: { cash: 0, online: 0, due: 2500, total: 0 },
        date: at(300000).toISOString(), timestamp: at(300000).getTime() };
    const entry = { id: 'adj', at: NOW - 200000, kind: 'adjust', amount: 2000, cash: 0, online: 0 };
    const purchase = { ...p, ...adjustUpdate(p, 2000, entry).update };
    const adv = { ...advance, ...adjustUpdate(advance, 2000, { ...entry, id: 'adj_1' }).update };
    return {
        ...copy(FIX),
        retailSales: [...copy(FIX.retailSales), adv, carried],
        purchases: [...copy(FIX.purchases), owe, purchase]
    };
}

const billsOf = (d) => ({ wholesale: d.wholesaleSales, retail: d.retailSales, purchase: d.purchases });

describe('Dues added on Dues (D-107) == oracle', () => {
    const data = O.withoutVoided(withAddedDues());

    test('Today T6–T16: the money they moved counts in cash / online in and out, never in T13–T16', () => {
        const want = O.today(data, NOW, FIX.session);
        const base = O.today(O.withoutVoided(copy(FIX)), NOW, FIX.session);
        const s = todaySummary({ bills: billsOf(copy(data)), expenses: copy(FIX.expenses), sessions: [copy(FIX.session)], today: new Date(NOW) });
        expect([s.cashIn, s.onlineIn, s.cashOut, s.onlineOut]).toEqual([want.T6_cashIn, want.T7_onlineIn, want.T8_cashOut, want.T9_onlineOut]);
        expect([s.dueReceived, s.duePaid]).toEqual([want.T13_dueReceived, want.T14_duePaid]);
        // The advance (3,000 cash out) and the money taken (1,200 online in) are the only change; the purchase's
        // 2,500 is today's purchase, its 2,000 adjusted moved no money
        expect(want.T8_cashOut - base.T8_cashOut).toBe(3000);
        expect(want.T7_onlineIn - base.T7_onlineIn).toBe(1200);
        expect([want.T13_dueReceived, want.T14_duePaid, want.T15_dueToReceive]).toEqual([base.T13_dueReceived, base.T14_duePaid, base.T15_dueToReceive]);
        expect(want.T16_dueToPay - base.T16_dueToPay).toBe(500);
        expect(s.addedDues.map(r => r.party)).toEqual(['Kisan Ram', 'Mohan', 'Gita']);
    });

    test('Cash drawer C1–C7, C11: the advance in cash leaves the drawer', () => {
        const want = O.drawer(data, FIX.session);
        const day = drawerDay({ date: FIX.session.date, bills: billsOf(copy(data)), expenses: copy(FIX.expenses), session: copy(FIX.session) });
        expect([day.addedDueOut, day.addedDueIn || 0]).toEqual([want.C11_addedDueOut, want.C11_addedDueIn]);
        expect([day.addedDueOut, day.addedDueIn]).toEqual([3000, undefined]);
        expect(expectedCash(FIX.session, day)).toBe(want.C7_expected);
        expect(want.C7_expected).toBe(FIX.expected.drawer.C7_expected - 3000);
    });

    test('Money M12 / M13 / M14 move by the money they moved; sales, purchases and profit only by the real purchase', () => {
        const want = O.metrics(data, [-Infinity, Infinity]);
        const before = O.metrics(O.withoutVoided(copy(FIX)), [-Infinity, Infinity]);
        const m = moneySummary({ ...copy(data), sessions: [] }, { from: -Infinity, to: Infinity });
        expect([m.M12.cash, m.M12.online, m.M13.cash, m.M13.online]).toEqual([want.M12_inCash, want.M12_inOnline, want.M13_outCash, want.M13_outOnline]);
        expect(m.M14).toBe(want.M14_net);
        expect(want.M1_sales).toBe(before.M1_sales);
        expect(want.M16_purchases - before.M16_purchases).toBe(2500);
        expect([want.M12_inOnline - before.M12_inOnline, want.M13_outCash - before.M13_outCash]).toEqual([1200, 3000]);
    });

    test('dues: each added due is open for what is left (F9 / F10)', () => {
        const f = O.finance(data);
        const before = O.finance(O.withoutVoided(copy(FIX)));
        // 3,000 − 2,000 adjusted + 900 carried over; 1,200 owed + the purchase's 500 left
        expect(f.F9_dueToReceive - before.F9_dueToReceive).toBe(1900);
        expect(f.F10_dueToPay - before.F10_dueToPay).toBe(1700);
    });
});
