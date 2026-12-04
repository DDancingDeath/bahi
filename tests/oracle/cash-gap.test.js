/**
 * @fileoverview Oracle for the cash-gap checks (#558 PR 1, docs/calculations.md ASK-8) on the
 * anonymised "24 Nov" case: the day's lists add up to the stored drawer totals (the gap is in
 * what was entered), P20261124-085 ranks first, the cancelled bill never entered again and the
 * double save are listed, the cancelled copies are not, and the ₹9,411 expense is flagged
 * against the bill whose due it paid. Expected values come from the issue, not from the code.
 */
import { buildCase, purchase, sale, DATE } from '../fixtures/cash-gap/nov24-case.js';
import { investigateCashGap, explainGap } from '../../www/js/utils/cash-gap.js';
import { drawerDay } from '../../www/js/utils/calc/cash.js';
import { answerQuestion, parseQuestion } from '../../www/js/utils/ask.js';

const run = (c = buildCase(), extra = {}) => investigateCashGap({ ...c, ...extra });
const NOON = new Date(2026, 10, 24, 20, 0);

describe('ASK-8 golden: the 24 Nov case', () => {
    test('the day adds up: re-added lists equal the stored drawer totals (the gap is in the entries)', () => {
        const c = buildCase();
        const cashOf = (list) => list.filter(b => String(b.date).startsWith(DATE)).reduce((s, b) => s + b.payment.cash, 0);
        expect(cashOf(c.bills.purchase)).toBe(208436);
        expect(cashOf(c.bills.retail)).toBe(7868);
        expect(c.expenses.reduce((s, e) => s + e.amount, 0)).toBe(41511);
        const tx = drawerDay({ date: DATE, bills: c.bills, expenses: c.expenses, session: c.session });
        expect(tx).toEqual(expect.objectContaining({ cashPurchases: 208436, cashSales: 7868, businessExpenses: 41511, cashDeposits: 240000 }));
        expect(28350 + 240000 + 7868 - 208436 - 41511).toBe(c.session.expectedBalance);
    });

    test('P20261124-085 ranks first: ₹4,210 not cash, online or due leaves +₹149', () => {
        const r = run();
        expect(r.status).toBe('gap');
        expect(r).toEqual(expect.objectContaining({ expected: 26271, counted: 22210, difference: -4061 }));
        expect(r.causes[0]).toEqual(expect.objectContaining({
            check: 'split', billType: 'purchase', billId: 'p085', billNumber: 'P20261124-085',
            total: 5737, cash: 1527, amount: 4210, effect: -4210, after: 149
        }));
    });

    test('lists P-081 (cancelled, never entered again) and P-102 (saved twice), nothing else', () => {
        const r = run();
        const byNumber = Object.fromEntries(r.causes.map(c => [`${c.check} ${c.billNumber}`, c]));
        expect(Object.keys(byNumber).sort()).toEqual([
            'cancelled P20261124-081', 'duplicate P20261124-102', 'split P20261124-085'
        ]);
        expect(byNumber['cancelled P20261124-081']).toEqual(expect.objectContaining({ billId: 'p081', effect: -1054, after: -3007 }));
        expect(byNumber['duplicate P20261124-102']).toEqual(expect.objectContaining({ billId: 'p102b', effect: 808, after: -4869 }));
        expect(r.causes.map(c => c.billNumber)).toEqual(['P20261124-085', 'P20261124-081', 'P20261124-102']);
    });

    test('correct cancels are never flagged: P-076, P-083, P-052 have their copies', () => {
        const flagged = run().causes.map(c => c.billNumber);
        ['P20261124-076', 'P20261124-083', 'P20261124-052'].forEach(n => expect(flagged).not.toContain(n));
    });

    test('best explanation is P-085 alone (+₹149); the issue\'s combination table holds', () => {
        const r = run();
        expect(r.best).toEqual({ ids: ['split:purchase:p085'], effect: -4210, after: 149 });
        const e = { p085: -4210, p081: -1054, p102: 808 };
        const after = (...ids) => explainGap(-4061, ids.map(id => ({ id, effect: e[id] }))).after;
        expect(after('p085', 'p081')).toBe(149);
        // the issue's rows, each combination taken as real
        expect(-4061 - (e.p085 + e.p081)).toBe(1203);
        expect(-4061 - (e.p085 + e.p102)).toBe(-659);
        expect(-4061 - (e.p085 + e.p081 + e.p102)).toBe(395);
    });

    test('flags the ₹9,411 expense against P20261123-041, still ₹9,411 due; it never explains the gap', () => {
        const r = run();
        expect(r.side).toEqual([expect.objectContaining({ expenseId: 'e2', amount: 9411, billId: 'p041', billNumber: 'P20261123-041', due: 9411 })]);
        expect(r.causes.some(c => c.billId === 'p041')).toBe(false);
    });

    test('nothing changed after the close: no "changed" cause', () => {
        expect(run().causes.some(c => c.check === 'changed')).toBe(false);
    });

    test('Ask answers it for the owner, in Hinglish, English and Hindi', () => {
        const c = buildCase();
        const src = {
            bills: { purchases: c.bills.purchase, retailSales: c.bills.retail, wholesaleSales: [] },
            expenses: c.expenses, sessions: [c.session], voided: c.voided
        };
        ['aaj cash kam kyun hai', "why is today's cash short?", 'आज नकद कम क्यों है'].forEach(text => {
            const a = answerQuestion(parseQuestion(text), src, { role: 'owner', today: NOON });
            expect(a).toEqual(expect.objectContaining({ intent: 'cash_gap', spec: 'ASK-8', status: 'gap', difference: -4061 }));
            expect(a.causes[0].billNumber).toBe('P20261124-085');
        });
        const next = answerQuestion(parseQuestion('kal ka cash kyon nahi mila'), src, { role: 'owner', today: new Date(2026, 10, 25, 9, 0) });
        expect(next.causes[0].billNumber).toBe('P20261124-085');
    });
});

describe('ASK-8 edges', () => {
    test('a normal difference (under ₹50) says nothing unusual and invents no cause', () => {
        const c = buildCase();
        const r = run(c, { session: { ...c.session, closingBalance: 26251, difference: -20 } });
        expect(r).toEqual(expect.objectContaining({ status: 'normal', difference: -20, causes: [], best: null, side: [] }));
    });

    test('no session, open drawer, closed without a count: no figures', () => {
        const c = buildCase();
        expect(run(c, { session: null }).status).toBe('no-session');
        expect(run(c, { session: { ...c.session, signedOut: false } }).status).toBe('open');
        expect(run(c, { session: { ...c.session, counted: false } }).status).toBe('not-counted');
    });

    test('a cash bill of the day added after the close is a "changed" cause', () => {
        const c = buildCase();
        const late = purchase('p300', 'P20261124-300', new Date(2026, 10, 24, 19, 0).getTime(), 2500, { party: 'Late', item: 'Late' });
        const r = run({ ...c, bills: { ...c.bills, purchase: [...c.bills.purchase, late] } });
        expect(r.causes.find(x => x.check === 'changed')).toEqual(expect.objectContaining({ total: 23771, cash: 26271, effect: -2500, after: -1561 }));
    });

    test('a sale whose money is not all assigned explains an extra, not a shortage', () => {
        const c = buildCase();
        const s = sale('s99', 'S20261124-099', new Date(2026, 10, 24, 12, 0).getTime(), 900, { cash: 600 });
        const session = { ...c.session, closingBalance: 26571, difference: 300 };
        const r = run({ ...c, session, bills: { ...c.bills, retail: [...c.bills.retail, s] },
            voided: { purchase: [], retail: [], wholesale: [] } });
        const split = r.causes.find(x => x.billId === 's99');
        expect(split).toEqual(expect.objectContaining({ check: 'split', billType: 'retail', effect: 300, after: 0 }));
    });

    test('a bill cancelled after the close is not a "cancelled" cause: the saved expected still had it ("changed" covers it)', () => {
        const c = buildCase();
        const ts = new Date(2026, 10, 24, 16, 0).getTime();
        const late = { ...purchase('p095', 'P20261124-095', ts, 2222, { party: 'L', item: 'L', voided: true }), voidedAt: new Date(2026, 10, 25, 9, 0).toISOString() };
        const r = run({ ...c, voided: { ...c.voided, purchase: [...c.voided.purchase, late] } });
        expect(r.causes.some(x => x.billId === 'p095')).toBe(false);
        const before = { ...late, voidedAt: new Date(2026, 10, 24, 17, 0).toISOString() };
        expect(run({ ...c, voided: { ...c.voided, purchase: [...c.voided.purchase, before] } }).causes.some(x => x.billId === 'p095')).toBe(true);
    });

    test('a cancelled bill without cash on it never moves the drawer', () => {
        const c = buildCase();
        const dueOnly = purchase('p090', 'P20261124-090', new Date(2026, 10, 24, 15, 0).getTime(), 3333, { cash: 0, due: 3333, party: 'D', item: 'D', voided: true });
        const r = run({ ...c, voided: { ...c.voided, purchase: [...c.voided.purchase, dueOnly] } });
        expect(r.causes.some(x => x.billId === 'p090')).toBe(false);
    });
});
