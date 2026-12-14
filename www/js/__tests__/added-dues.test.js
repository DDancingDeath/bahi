// D-107: dues added on Dues (DUE-ADD), the money they move (DUE-ADD-MONEY) and an advance adjusted on the
// supplier's next purchase bill (DUE-ADJUST). docs/calculations.md.
import {
    addedDueEdit, addedDueMoney, addedDueRecord, addedDueRows, adjustPlan, adjustUpdate, partyAdvances, validateAddedDue
} from '../utils/added-dues.js';
import { activityBills, isOpeningRecord, outstandingDue } from '../utils/money.js';
import { dueEvents, paymentBreakdown, sumDueEvents } from '../utils/due-payments.js';
import { todaySummary } from '../utils/calc/today.js';
import { drawerDay, expectedCash } from '../utils/calc/cash.js';
import { moneySummary, netWorth, outstandingTotals, bankMovements } from '../utils/business-metrics.js';
import { partyLedger, dayBook } from '../utils/statements.js';
import { checkBillSplit } from '../utils/number-checks.js';
import { dueRows } from '../utils/aging.js';
import { partyNameKey } from '../utils/parties.js';

const DAY = new Date(2026, 11, 14, 10, 0, 0);
const at = (h) => new Date(2026, 11, 14, h, 0, 0);
const from = new Date(2026, 11, 14).getTime();
const to = new Date(2026, 11, 15).getTime();
const user = { userId: 'u1', userName: 'Owner' };

const advance = (amount = 5000, mode = 'cash', extra = {}) => ({
    ...addedDueRecord({ id: `adv-${amount}-${mode}`, party: 'Ramesh', dir: 'theyOwe', amount, mode, note: 'advance for wheat', at: at(9), enteredAt: at(9).getTime(), ...user }),
    ...extra
});
const weOwe = (amount = 2000, mode = 'cash') =>
    addedDueRecord({ id: `owe-${amount}`, party: 'Suresh', dir: 'weOwe', amount, mode, note: '', at: at(11), enteredAt: at(11).getTime(), ...user });
// A purchase from Ramesh: ₹8,000 of goods, ₹3,000 paid in cash, ₹5,000 left as due
const purchase = () => ({
    id: 'p1', billNumber: 'P-1', customerName: 'Ramesh', type: 'purchase', isPurchase: true, items: [{ name: 'Wheat', qty: 400, rate: 20, total: 8000 }],
    billTotal: 8000, grandTotal: 8000, amountPayable: 8000, cashPayment: 3000, onlinePayment: 0,
    payment: { cash: 3000, online: 0, due: 5000, total: 3000 }, date: at(12).toISOString(), timestamp: at(12).getTime()
});
const session = { id: 'cash_2026-12-14', date: '2026-12-14', openingBalance: 10000, signedOut: false, duePayments: [] };

describe('DUE-ADD: the record and its checks', () => {
    test('the form: a name, a direction, a whole-rupee amount above 0, how the money moved, a short note', () => {
        expect(validateAddedDue({ party: ' ', dir: 'theyOwe', amount: '100', mode: 'cash' })).toMatchObject({ ok: false, field: 'party' });
        expect(validateAddedDue({ party: 'A', dir: 'x', amount: '100', mode: 'cash' })).toMatchObject({ ok: false, field: 'dir' });
        expect(validateAddedDue({ party: 'A', dir: 'theyOwe', amount: '0', mode: 'cash' })).toMatchObject({ ok: false, field: 'amount' });
        expect(validateAddedDue({ party: 'A', dir: 'theyOwe', amount: 'abc', mode: 'cash' })).toMatchObject({ ok: false, field: 'amount' });
        expect(validateAddedDue({ party: 'A', dir: 'theyOwe', amount: '100', mode: '' })).toMatchObject({ ok: false, field: 'mode' });
        expect(validateAddedDue({ party: 'A', dir: 'weOwe', amount: '100', mode: 'none', note: 'x'.repeat(201) })).toMatchObject({ ok: false, field: 'note' });
        expect(validateAddedDue({ party: 'A', dir: 'weOwe', amount: '₹1,000.6', mode: 'online' })).toEqual({ ok: true, amount: 1001 });
    });

    test('They owe us is a sale-side balance, We owe them a purchase-side one: a due, never activity', () => {
        const a = advance();
        expect(a).toMatchObject({ type: 'retail', isPurchase: false, items: [], total: 5000, payment: { cash: 0, online: 0, due: 5000 }, addedDue: { mode: 'cash', note: 'advance for wheat' } });
        expect(weOwe()).toMatchObject({ type: 'purchase', isPurchase: true, total: 2000, payment: { due: 2000 } });
        expect(isOpeningRecord(a)).toBe(true);
        expect(activityBills([a, purchase()])).toHaveLength(1);
        expect(outstandingDue(a)).toBe(5000);
        const rows = dueRows({ retailSales: [a], purchases: [weOwe()], wholesaleSales: [] }, 'sale');
        expect(rows.map(r => [r.customerName, r.outstanding])).toEqual([['Ramesh', 5000]]);
        expect(outstandingTotals({ retailSales: [a], purchases: [weOwe()] })).toEqual({ payable: { total: 2000, count: 1 }, receivable: { total: 5000, count: 1 } });
    });

    test('a change keeps what is already settled: the new due is the new amount less it, never below', () => {
        const a = adjustUpdate(advance(), 1500, { id: 'x', at: 1, kind: 'adjust', amount: 1500, cash: 0, online: 0 }).update;
        const settled = { ...advance(), ...a };
        expect(addedDueEdit(settled, { amount: 4000, at: at(9), note: 'n' })).toMatchObject({ ok: true, record: { total: 4000, payment: { due: 2500 }, addedDue: { mode: 'cash', note: 'n' } } });
        expect(addedDueEdit(settled, { amount: 1000, at: at(9), note: '' })).toMatchObject({ ok: false, settled: 1500 });
    });
});

describe('DUE-ADD-MONEY: the money an added due moved', () => {
    test('an advance given in cash lowers the drawer\'s expected cash, and Today\'s cash out, by its amount; T13–T16 stay bills only', () => {
        const bills = { retail: [advance(5000, 'cash')], purchase: [weOwe(2000, 'online')], wholesale: [] };
        const day = drawerDay({ date: '2026-12-14', bills, session });
        expect(day).toMatchObject({ addedDueOut: 5000, duePaid: 0, dueReceived: 0, cashSales: 0 });
        expect(day).not.toHaveProperty('addedDueIn');
        expect(expectedCash(session, day)).toBe(5000);
        expect(expectedCash(session, drawerDay({ date: '2026-12-14', bills: { retail: [], purchase: [], wholesale: [] }, session }))).toBe(10000);
        const s = todaySummary({ bills, today: DAY });
        expect(s).toMatchObject({ cashOut: 5000, onlineIn: 2000, cashIn: 0, onlineOut: 0, dueReceived: 0, duePaid: 0, dueToReceive: 0, dueToPay: 0, sales: 0, purchases: 0, saleCount: 0 });
        expect(s.addedDues.map(r => [r.party, r.dir, r.mode, r.amount, r.note])).toEqual([['Ramesh', 'theyOwe', 'cash', 5000, 'advance for wheat'], ['Suresh', 'weOwe', 'online', 2000, '']]);
    });

    test('No money moved counts nowhere; a deleted one neither', () => {
        expect(addedDueMoney({ retail: [advance(5000, 'none'), advance(700, 'cash', { voided: true })] }, from, to)).toEqual({ cashOut: 0, onlineOut: 0, cashIn: 0, onlineIn: 0 });
        expect(addedDueRows({ retail: [advance(5000, 'none')] }, from, to)).toHaveLength(1);
    });

    test('Money: money out, never an expense; profit and net worth stay the same (cash → to receive)', () => {
        const base = { purchases: [], wholesaleSales: [], retailSales: [], expenses: [], stockAdjustments: [], items: [] };
        const before = moneySummary(base, { from, to });
        const after = moneySummary({ ...base, retailSales: [advance(5000, 'cash')] }, { from, to });
        expect(after.M13).toMatchObject({ cash: 5000, dueAdded: 5000, expenses: 0 });
        expect(after.M14).toBe(-5000);
        expect([after.M1.total, after.M4.total, after.M5, after.M6.total]).toEqual([before.M1.total, before.M4.total, before.M5, before.M6.total]);
        const worth = (bills, drawer) => netWorth({ stock: 0, accounts: 0, drawer, ...(() => { const o = outstandingTotals(bills); return { receivable: o.receivable.total, payable: o.payable.total }; })() });
        const drawerBefore = expectedCash(session, drawerDay({ date: '2026-12-14', bills: {}, session }));
        const drawerAfter = expectedCash(session, drawerDay({ date: '2026-12-14', bills: { retail: [advance(5000, 'cash')] }, session }));
        expect(worth({ retailSales: [advance(5000, 'cash')] }, drawerAfter)).toBe(worth({}, drawerBefore));
    });

    test('online: in the bank book; the day book lists each with the money it moved', () => {
        const rows = bankMovements({ retailSales: [advance(5000, 'online')], purchases: [weOwe(2000, 'online')] }, from - 1, to);
        expect(rows.map(r => [r.kind, r.amount])).toEqual([['dueAdded', -5000], ['dueAdded', 2000]]);
        const book = dayBook({ retailSales: [advance(5000, 'cash')], purchases: [weOwe(2000, 'none')] }, { from, to });
        expect(book.rows.map(r => [r.kind, r.amount, r.cash, r.online])).toEqual([['dueAddedOut', 5000, 5000, 0], ['dueAddedIn', 2000, 0, 0]]);
        expect(book.totals.sales).toBe(0);
    });

    test('written off, an added due is a bad debt (the shop gave that money), unlike an old-app balance', () => {
        const wo = { ...advance(), payment: { cash: 0, online: 0, due: 0, total: 0, writtenOff: 5000 }, payments: [{ id: 'w', kind: 'writeOff', amount: 5000, at: at(15).getTime() }] };
        expect(sumDueEvents(dueEvents({ bills: { retail: [wo] }, from, to })).writtenOffReceivable).toBe(5000);
    });
});

describe('DUE-ADJUST: the advance adjusted on the supplier\'s next purchase bill', () => {
    test('only the supplier\'s open They owe us dues; the bill\'s due is settled oldest advance first, up to what they cover', () => {
        const old = advance(2000, 'cash', { id: 'a-old', timestamp: at(8).getTime() });
        const sales = [advance(5000), old, { ...weOwe(), customerName: 'Ramesh' }, { ...purchase(), id: 's1', type: 'retail', isPurchase: false }];
        const adv = partyAdvances(sales, ' ramesh ');
        expect(adv.total).toBe(7000);
        expect(adv.bills.map(x => x.bill.id)).toEqual(['a-old', 'adv-5000-cash']);
        expect(adjustPlan(5000, adv.bills)).toEqual({ amount: 5000, parts: [2000, 3000] });
        expect(adjustPlan(9000, adv.bills)).toEqual({ amount: 7000, parts: [2000, 5000] });
        expect(adjustPlan(0, adv.bills).amount).toBe(0);
        expect(partyAdvances(sales, 'Suresh').total).toBe(0);
    });

    test('both dues go down, no money moves, the bill\'s parts and AC2 still add up, the ledger nets to 0', () => {
        const entry = (id, amount) => ({ id, at: at(12).getTime() + 1, kind: 'adjust', amount, cash: 0, online: 0 });
        const p = purchase();
        const a = advance(5000, 'cash');
        const pAfter = { ...p, ...adjustUpdate(p, 5000, entry('adj', 5000)).update };
        const aAfter = { ...a, ...adjustUpdate(a, 5000, entry('adj_1', 5000)).update };
        expect(outstandingDue(pAfter)).toBe(0);
        expect(outstandingDue(aAfter)).toBe(0);
        expect(pAfter.payment).toMatchObject({ cash: 3000, online: 0, due: 0, adjusted: 5000 });
        expect(adjustUpdate(p, 6000, entry('x', 6000)).ok).toBe(false);
        expect(paymentBreakdown(pAfter)).toMatchObject({ atSave: { cash: 3000, online: 0 }, later: { total: 0 }, adjusted: 5000, due: 0 });
        expect(checkBillSplit({ purchases: [pAfter], retailSales: [aAfter], wholesaleSales: [] }).rows).toEqual([]);
        const bills = { purchase: [pAfter], retail: [aAfter], wholesale: [] };
        // The day: the advance left the drawer in cash, the purchase paid 3,000 cash; nothing more moved
        expect(drawerDay({ date: '2026-12-14', bills, session })).toMatchObject({ addedDueOut: 5000, cashPurchases: 3000, duePaid: 0, dueReceived: 0 });
        expect(todaySummary({ bills, today: DAY })).toMatchObject({ dueReceived: 0, duePaid: 0, cashOut: 8000 });
        const l = partyLedger({ purchases: [pAfter], retailSales: [aAfter], wholesaleSales: [] }, partyNameKey('Ramesh'), 'supplier');
        expect(l.rows.map(r => [r.kind, r.debit, r.credit, r.balance])).toEqual([
            ['dueAdded', 0, 5000, -5000],
            ['bill', 8000, 0, 3000],
            ['paidAtBill', 0, 3000, 0],
            ['adjusted', 0, 5000, -5000],
            ['adjusted', 5000, 0, 0]
        ]);
        expect(l.closing).toBe(0);
        expect(l.closing).toBe(l.due - l.advance);
        // Before the adjustment the ledger already nets: they owe 5,000, the shop owes 5,000
        const lBefore = partyLedger({ purchases: [p], retailSales: [a], wholesaleSales: [] }, partyNameKey('Ramesh'), 'supplier');
        expect([lBefore.closing, lBefore.due, lBefore.advance]).toEqual([0, 5000, 5000]);
    });
});
