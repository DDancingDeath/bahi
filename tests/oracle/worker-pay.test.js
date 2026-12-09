/**
 * Worker pay oracle (#373, docs/calculations.md WP-1 … WP-10): an independent recomputation from
 * running totals (Σ pay − Σ paid up to a month, no month-to-month carry), compared with
 * utils/worker-pay.js on generated workers; plus the worked examples of advance recovery.
 */
import fc from 'fast-check';
import {
    payFor, workerLedger, paySummary, withPay, withStart, monthState, checkEntry, wholeRupees, payDue, payDueMonths,
    partMonthPay, joinPays, leavePays, startDayOf, payBeforeLeaving, owedSince, monthlyPay, hasPayFrom, allocateOldestFirst, monthView
} from '../../www/js/utils/worker-pay.js';

const MONTHS = ['2025-11', '2025-12', '2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06'];
const NOW = '2026-06';

// Oracle: plain loops over the month list.
function oraclePay(w, m) {
    if (m < w.startMonth) return 0;
    let pay = 0;
    let at = '';
    for (const p of w.pays) if (p.from <= m && p.from >= at) { pay = p.amount; at = p.from; }
    return pay;
}
const oraclePaid = (w, m) => w.entries.filter(e => e.month === m).reduce((s, e) => s + e.amount, 0);
function oracleBalance(w, upto) {
    let owed = 0;
    for (const m of MONTHS) if (m <= upto) owed += oraclePay(w, m) - oraclePaid(w, m);
    return owed;
}
function oracleMonth(w, m) {
    const before = MONTHS.indexOf(m) ? oracleBalance(w, MONTHS[MONTHS.indexOf(m) - 1]) : 0;
    const pay = oraclePay(w, m);
    const paid = oraclePaid(w, m);
    const arrears = before > 0 ? before : 0;
    const credit = before < 0 ? -before : 0;
    const recovered = Math.min(pay, credit);
    // State in the words of WP-6, not from the balance: Y = pay + arrears, X = paid + advance used.
    const y = pay + arrears;
    const x = paid + recovered;
    const state = y === 0 ? null : x >= y ? 'paid' : x === 0 ? 'due' : 'part';
    return { pay, paid, opening: before, recovered, closing: oracleBalance(w, m), state, owed: y, covered: y === 0 ? 0 : Math.min(x, y) };
}

const month = fc.constantFrom(...MONTHS);
const workerArb = fc.record({
    startMonth: month,
    steps: fc.array(fc.record({ from: month, amount: fc.integer({ min: 0, max: 20000 }) }), { maxLength: 3 }),
    first: fc.integer({ min: 1000, max: 20000 }),
    entries: fc.array(fc.record({
        month, day: fc.integer({ min: 1, max: 28 }), amount: fc.integer({ min: 1, max: 15000 }),
        kind: fc.constantFrom('pay', 'advance'), dateMonth: month
    }), { maxLength: 10 })
}).map(({ startMonth, steps, first, entries }) => {
    const later = steps.filter(s => s.from > startMonth);
    const pays = [{ from: startMonth, amount: first }, ...later.filter((s, i) => later.findIndex(x => x.from === s.from) === i)];
    return {
        name: 'W', startMonth, active: true, pays,
        entries: entries.map((e, i) => ({ id: `e${i}`, month: e.month, date: `${e.dateMonth}-${String(e.day).padStart(2, '0')}`, amount: e.amount, kind: e.kind, mode: 'cash' }))
    };
});

describe('WP-1 … WP-6: each worker, month by month', () => {
    test('pay, paid, carried in, advance recovered, balance and state agree with running totals', () => {
        fc.assert(fc.property(workerArb, (w) => {
            const { months, balance } = workerLedger(w, NOW);
            for (const r of months) {
                if (!MONTHS.includes(r.month)) continue;
                expect(payFor(w, r.month)).toBe(oraclePay(w, r.month));
                const o = oracleMonth(w, r.month);
                expect({ pay: r.pay, paid: r.paid, opening: r.opening, recovered: r.recovered, closing: r.closing, state: r.state, owed: r.owed, covered: r.covered })
                    .toEqual(o);
            }
            expect(balance).toBe(oracleBalance(w, NOW));
        }), { numRuns: 200 });
    });
});

describe('WP-7 … WP-10: the page cards', () => {
    test('pay this month, paid out (by date), still to pay and advances carried', () => {
        fc.assert(fc.property(fc.array(workerArb, { maxLength: 5 }), month, (list, m) => {
            const s = paySummary(list, m);
            const balances = list.map(w => oracleBalance(w, m));
            expect(s.pay).toBe(list.reduce((t, w) => t + oraclePay(w, m), 0));
            expect(s.paidOut).toBe(list.reduce((t, w) => t + w.entries.filter(e => e.date.startsWith(m)).reduce((x, e) => x + e.amount, 0), 0));
            expect(s.toPay).toBe(balances.filter(b => b > 0).reduce((t, b) => t + b, 0));
            expect(s.advances).toBe(balances.filter(b => b < 0).reduce((t, b) => t - b, 0));
            // The counts follow the list rows (WP-14, oldest unpaid month first): what is left is the newest pay unpaid
            const states = list.map((w) => { const left = Math.max(0, oracleBalance(w, m)); const pay = oraclePay(w, m); return left === 0 ? (pay > 0 ? 'paid' : null) : left < pay ? 'part' : 'due'; });
            expect(s.counts).toEqual({ paid: states.filter(x => x === 'paid').length, part: states.filter(x => x === 'part').length, due: states.filter(x => x === 'due').length });
        }), { numRuns: 200 });
    });
});

describe('WP-11: salaries due on Today', () => {
    test('workers still owed at the end of the month and what they are owed, this month and the next ones', () => {
        fc.assert(fc.property(fc.array(workerArb, { maxLength: 5 }), month, (list, m) => {
            const owed = list.map(w => oracleBalance(w, m)).filter(b => b > 0);
            expect(payDue(list, m)).toEqual({ count: owed.length, due: owed.reduce((t, b) => t + b, 0) });
            expect(payDue(list, m).due).toBe(paySummary(list, m).toPay);
            const months = payDueMonths(list, m, 3);
            expect(Object.keys(months)).toHaveLength(3);
            for (const [k, v] of Object.entries(months)) expect(v).toEqual(payDue(list, k));
        }), { numRuns: 200 });
    });

    test('due from the 1st of the month: an unpaid month counts at once; an advance ahead does not', () => {
        const pays = [{ from: '2026-01', amount: 9000 }];
        const ramu = { name: 'Ramu', startMonth: '2026-01', active: true, pays, entries: [] };
        const ahead = { ...ramu, entries: [{ id: 'a', month: '2026-01', date: '2026-01-05', amount: 12000, kind: 'advance', mode: 'cash' }] };
        expect(payDue([ramu, ahead], '2026-01')).toEqual({ count: 1, due: 9000 });
        expect(payDue([ramu, ahead], '2026-02')).toEqual({ count: 2, due: 18000 + 6000 });
        expect(payDue([], '2026-01')).toEqual({ count: 0, due: 0 });
    });
});

describe('worked examples', () => {
    const w = (entries, pays = [{ from: '2026-01', amount: 9000 }]) => ({ name: 'Ramu', startMonth: '2026-01', active: true, pays, entries });
    const e = (month, amount, date = `${month}-15`, kind = 'pay') => ({ id: `${month}${amount}`, month, date, amount, kind, mode: 'cash' });
    const row = (worker, m) => workerLedger(worker, m).months.find(r => r.month === m);

    test('a mid-month advance counts towards that month: part-paid, then paid', () => {
        expect(row(w([e('2026-01', 3000, '2026-01-12', 'advance')]), '2026-01')).toMatchObject({ state: 'part', covered: 3000, owed: 9000, closing: 6000 });
        expect(row(w([e('2026-01', 3000, '2026-01-12', 'advance'), e('2026-01', 6000, '2026-02-01')]), '2026-01')).toMatchObject({ state: 'paid', closing: 0 });
    });

    test('carry-forward: an unpaid month is owed in the next one (₹Y due = 2 months)', () => {
        expect(row(w([]), '2026-02')).toMatchObject({ opening: 9000, owed: 18000, state: 'due', closing: 18000 });
        expect(row(w([e('2026-02', 9000)]), '2026-02')).toMatchObject({ state: 'part', covered: 9000, owed: 18000, closing: 9000 });
    });

    test('advance recovery: an advance bigger than the pay pays the next month first', () => {
        const big = w([e('2026-01', 15000, '2026-01-05', 'advance')]);
        expect(row(big, '2026-01')).toMatchObject({ state: 'paid', closing: -6000 });
        expect(row(big, '2026-02')).toMatchObject({ opening: -6000, recovered: 6000, state: 'part', covered: 6000, owed: 9000, closing: 3000 });
        expect(paySummary([big], '2026-01')).toMatchObject({ toPay: 0, advances: 6000, paidOut: 15000, pay: 9000 });
        expect(paySummary([big], '2026-02')).toMatchObject({ toPay: 3000, advances: 0, paidOut: 0 });
    });

    test('paid out this month (WP-8) counts the date, not the month it pays', () => {
        const late = w([e('2026-01', 9000, '2026-02-02')]);
        expect(paySummary([late], '2026-01').paidOut).toBe(0);
        expect(paySummary([late], '2026-02').paidOut).toBe(9000);
    });

    test('a raise counts from its month; leaving stops the pay; what is owed stays', () => {
        const pays = withPay([{ from: '2026-01', amount: 9000 }], '2026-01', '2026-03', 10000);
        expect(['2026-02', '2026-03'].map(m => payFor({ startMonth: '2026-01', pays }, m))).toEqual([9000, 10000]);
        const left = withPay(pays, '2026-01', '2026-04', 0);
        const worker = w([e('2026-01', 9000), e('2026-02', 9000)], left);
        expect(payFor(worker, '2026-05')).toBe(0);
        expect(workerLedger(worker, '2026-06').balance).toBe(10000);
        expect(row(worker, '2026-06')).toMatchObject({ state: 'due', owed: 10000 });
        expect(withStart(pays, '2026-02')).toEqual([{ from: '2026-02', amount: 9000 }, { from: '2026-03', amount: 10000 }]);
        expect(withPay(pays, '2026-01', '2025-10', 8000)).toEqual([{ from: '2026-01', amount: 8000 }]);
    });

    test('no state when nothing is owed; entries for a later month wait', () => {
        expect(monthState(0, 0, 0).state).toBeNull();
        expect(monthState(0, -500, -500).state).toBeNull();
        expect(workerLedger(w([e('2026-03', 9000)]), '2026-02').balance).toBe(18000);
    });

    test('form checks: whole rupees, no future month or date', () => {
        expect(['500', ' 12 ', '0', '1.5', '-3', '', '10000001'].map(wholeRupees)).toEqual([500, 12, null, null, null, null, null]);
        const base = { amount: '500', month: '2026-06', date: '2026-06-01', kind: 'advance', mode: 'online' };
        expect(checkEntry(base, '2026-06').entry).toEqual({ month: '2026-06', date: '2026-06-01', amount: 500, kind: 'advance', mode: 'online' });
        expect(checkEntry({ ...base, month: '2026-07' }, '2026-06').error).toBe('msg.workers.bad_month');
        expect(checkEntry({ ...base, date: '2026-07-01' }, '2026-06').error).toBe('msg.workers.bad_date');
    });
});

describe('audit 2026-12-08', () => {
    const e = (id, month, amount, date = `${month}-28`, kind = 'pay') => ({ id, month, date, amount, kind, mode: 'cash' });
    const row = (worker, m) => workerLedger(worker, m).months.find(r => r.month === m);

    test('a raise never re-prices the months before it: paid months stay paid, only the new month owes more', () => {
        const before = { name: 'Ramu', startMonth: '2026-01', active: true, pays: [{ from: '2026-01', amount: 9000 }], entries: [e('a', '2026-01', 9000), e('b', '2026-02', 9000)] };
        const raised = { ...before, pays: withPay(withStart(before.pays, '2026-01'), '2026-01', '2026-03', 10000) };
        for (const m of ['2026-01', '2026-02']) expect(row(raised, m)).toEqual(row(before, m));
        expect(row(raised, '2026-03')).toMatchObject({ pay: 10000, state: 'due', owed: 10000 });
        // Edit again later with the same pay: no new step, nothing moves
        expect(withPay(raised.pays, '2026-01', '2026-05', 10000)).toEqual([...raised.pays, { from: '2026-05', amount: 10000 }]);
        expect(['2026-03', '2026-04', '2026-05'].map(m => payFor(raised, m))).toEqual([10000, 10000, 10000]);
    });

    test('WP-13: a member who starts after the 1st is paid that month only for the days from then; the full pay after', () => {
        expect(partMonthPay(9000, '2026-11', 15)).toBe(4500);
        expect(partMonthPay(9000, '2026-02', 28)).toBe(9000);
        expect(partMonthPay(10000, '2026-12', 10)).toBe(3226);
        expect(joinPays('2026-11-01', 9000)).toEqual([{ from: '2026-11', amount: 9000 }]);
        expect(joinPays('2026-11-16', 9000)).toEqual([{ from: '2026-11', amount: 4500 }, { from: '2026-12', amount: 9000 }]);
        const w = { name: 'S', startMonth: '2026-11', active: true, pays: joinPays('2026-11-16', 9000), entries: [] };
        expect(row(w, '2026-11')).toMatchObject({ pay: 4500, owed: 4500 });
        expect(monthlyPay(w, '2026-11')).toBe(9000);
        expect(monthlyPay(w, '2026-12')).toBe(9000);
    });

    test('WP-13: leaving mid-month pays that month up to the last day worked, then nothing; working again takes the full pay', () => {
        const w = { name: 'M', startMonth: '2026-09', active: true, pays: [{ from: '2026-09', amount: 10000 }], entries: [e('a', '2026-09', 10000)] };
        expect(leavePays(w, '2026-10-31')).toEqual([{ from: '2026-09', amount: 10000 }, { from: '2026-11', amount: 0 }]);
        const pays = leavePays(w, '2026-10-12');
        expect(pays).toEqual([{ from: '2026-09', amount: 10000 }, { from: '2026-10', amount: 3871 }, { from: '2026-11', amount: 0 }]);
        const left = { ...w, active: false, pays };
        expect(workerLedger(left, '2026-12').balance).toBe(3871);
        expect(payBeforeLeaving(pays)).toBe(10000);
        expect(payBeforeLeaving([{ from: '2026-09', amount: 10000 }, { from: '2026-11', amount: 0 }])).toBe(10000);
        // Joined and left in the same month: only the days D … L at the full pay (D-074)
        const joined = { ...w, startMonth: '2026-11', pays: joinPays('2026-11-16', 9000) };
        expect(startDayOf(joined)).toBe(16);
        expect(leavePays(joined, '2026-11-20')).toEqual([{ from: '2026-11', amount: 1500 }, { from: '2026-12', amount: 0 }]);
        expect(leavePays(joined, '2026-11-30')).toEqual([{ from: '2026-11', amount: 4500 }, { from: '2026-12', amount: 0 }]);
    });

    test('M7 / D-074: ₹30,000 a month, joined 16 Sep, left 20 Sep → ₹5,000; joined 16 Apr, left 25 Apr → ₹10,000', () => {
        const sep = { name: 'M', startMonth: '2026-09', active: true, pays: joinPays('2026-09-16', 30000), entries: [] };
        expect(leavePays(sep, '2026-09-20')).toEqual([{ from: '2026-09', amount: 5000 }, { from: '2026-10', amount: 0 }]);
        expect(workerLedger({ ...sep, active: false, pays: leavePays(sep, '2026-09-20') }, '2026-10').balance).toBe(5000);
        const apr = { name: 'N', startMonth: '2026-04', active: true, pays: joinPays('2026-04-16', 30000), entries: [] };
        expect(leavePays(apr, '2026-04-25')[0]).toEqual({ from: '2026-04', amount: 10000 });
        // The start day the owner confirms on the form wins over the one read from the pay steps
        expect(leavePays(apr, '2026-04-25', 21)[0]).toEqual({ from: '2026-04', amount: 5000 });
        // Leaving in a later month is unchanged
        expect(leavePays(apr, '2026-05-15')).toEqual([{ from: '2026-04', amount: 15000 }, { from: '2026-05', amount: 14516 }, { from: '2026-06', amount: 0 }]);
    });

    test('WP-13: Edit works on the pay steps as they are (no guessing): the row shows the pay from the next month in the start month', () => {
        const w = { name: 'S', startMonth: '2026-12', active: true, pays: joinPays('2026-12-20', 31000), entries: [] };
        expect(w.pays).toEqual([{ from: '2026-12', amount: 12000 }, { from: '2027-01', amount: 31000 }]);
        expect(monthlyPay(w, '2026-12')).toBe(31000);
        expect(hasPayFrom(w, '2027-01')).toBe(true);
        // An ordinary raise in the second month is never rewritten or dropped
        const raise = { name: 'R', startMonth: '2026-11', active: true, pays: [{ from: '2026-11', amount: 9000 }, { from: '2026-12', amount: 10000 }], entries: [] };
        expect(withPay(raise.pays, '2026-11', '2026-12', 11000)).toEqual([{ from: '2026-11', amount: 9000 }, { from: '2026-12', amount: 11000 }]);
        expect(['2026-10', '2026-11', '2026-12'].map(m => payFor({ ...raise, startMonth: '2026-10', pays: withStart(raise.pays, '2026-10') }, m))).toEqual([9000, 9000, 10000]);
        // A raise in the second month reads as a start day (it can't be told apart); the form shows it and the owner sets the 1st
        expect(startDayOf(raise)).toBe(4);
        expect(leavePays(raise, '2026-11-15', 1)).toEqual([{ from: '2026-11', amount: 4500 }, { from: '2026-12', amount: 0 }]);
    });

    test('owed since: the oldest month of the run still unpaid colours the tag; a paid month ends the run', () => {        const w = { name: 'R', startMonth: '2026-08', active: true, pays: [{ from: '2026-08', amount: 8000 }], entries: [e('a', '2026-08', 8000)] };
        expect(owedSince(workerLedger(w, '2026-11').months)).toBe('2026-09');
        expect(owedSince(workerLedger(w, '2026-08').months)).toBeNull();
        expect(owedSince([])).toBeNull();
    });

    test('a pay given on a later day than today is refused', () => {
        const f = { amount: '500', month: '2026-06', date: '2026-06-20', kind: 'pay', mode: 'cash' };
        expect(checkEntry(f, '2026-06', '2026-06-10').error).toBe('msg.workers.bad_date');
        expect(checkEntry(f, '2026-06', '2026-06-20').entry).toMatchObject({ date: '2026-06-20' });
    });
});

describe('WP-14: Month by month, oldest unpaid month first (display only)', () => {
    const m = (month, pay, paid = 0) => ({ month, pay, paid });
    const view = (rows) => rows.map(r => [r.month, r.allocated, r.state, r.from.map(f => `${f.amount}@${f.month}`).join(',')]);

    test('a later pay that exactly clears the older month: Nov paid "in Dec", Dec paid, no advance', () => {
        const { rows, advance } = allocateOldestFirst([m('2026-11', 12000), m('2026-12', 12000, 24000)]);
        expect(view(rows)).toEqual([['2026-11', 12000, 'paid', '12000@2026-12'], ['2026-12', 12000, 'paid', '']]);
        expect(advance).toBe(0);
    });

    test('partial: the older month is cleared first, the paying month keeps only what is left', () => {
        const { rows, advance } = allocateOldestFirst([m('2026-11', 12000), m('2026-12', 12000, 15000)]);
        expect(view(rows)).toEqual([['2026-11', 12000, 'paid', '12000@2026-12'], ['2026-12', 3000, 'part', '']]);
        expect(rows[1].left).toBe(9000);
        expect(advance).toBe(0);
    });

    test('excess beyond every month is the advance; an advance carried forward says where it was paid', () => {
        const a = allocateOldestFirst([m('2026-11', 10000), m('2026-12', 10000, 25000)]);
        expect(a.advance).toBe(5000);
        const b = allocateOldestFirst([m('2026-11', 10000, 15000), m('2026-12', 10000)]);
        expect(view(b.rows)).toEqual([['2026-11', 10000, 'paid', ''], ['2026-12', 5000, 'part', '5000@2026-11']]);
        expect(b.advance).toBe(0);
    });

    test('multiple months: oldest first across several payments; a month paid from two others lists both', () => {
        const { rows, advance } = allocateOldestFirst([m('2026-09', 8000), m('2026-10', 8000, 4000), m('2026-11', 8000, 6000), m('2026-12', 8000, 10000)]);
        expect(view(rows)).toEqual([
            ['2026-09', 8000, 'paid', '4000@2026-10,4000@2026-11'],
            ['2026-10', 8000, 'paid', '2000@2026-11,6000@2026-12'],
            ['2026-11', 4000, 'part', '4000@2026-12'],
            ['2026-12', 0, 'due', '']
        ]);
        expect(advance).toBe(0);
    });

    test('totals stay the ledger\'s: Σ left − advance = the balance (WP-5) for any member', () => {
        fc.assert(fc.property(workerArb, (w) => {
            const { months, balance } = workerLedger(w, NOW);
            const { rows, advance } = allocateOldestFirst(months);
            expect(rows.reduce((s, r) => s + r.left, 0) - advance).toBe(balance);
            expect(rows.reduce((s, r) => s + r.allocated, 0) + advance).toBe(months.reduce((s, r) => s + r.paid, 0));
        }));
    });
});

describe('CB-2: the row and its colour follow Month by month (oldest unpaid month first)', () => {
    const p = (id, month, amount) => ({ id, month, date: `${month}-28`, amount, kind: 'pay', mode: 'cash' });
    test('owed only ₹5,000 of Nov: the row is due since Nov (8 days on 9 Dec), not since Aug', () => {
        const w = { name: 'R', startMonth: '2026-08', active: true, pays: [{ from: '2026-08', amount: 10000 }],
            entries: [p('s', '2026-09', 15000), p('o', '2026-10', 10000), p('n', '2026-11', 10000)] };
        const { months, balance } = workerLedger(w, '2026-12');
        expect(owedSince(months)).toBe('2026-11');
        expect(monthView(months)).toEqual({ state: 'due', owed: 15000, covered: 0, since: '2026-11' });
        expect(balance).toBe(15000);
        expect(paySummary([w], '2026-12').counts).toEqual({ paid: 0, part: 0, due: 1 });
    });

    test('a pay recorded for this month that clears last month: due this month (₹12,000), not part-paid of ₹24,000', () => {
        const w = { name: 'R', startMonth: '2026-11', active: true, pays: [{ from: '2026-11', amount: 12000 }], entries: [p('d', '2026-12', 12000)] };
        expect(monthView(workerLedger(w, '2026-12').months)).toEqual({ state: 'due', owed: 12000, covered: 0, since: '2026-12' });
        const part = { ...w, entries: [p('d', '2026-12', 20000)] };
        expect(monthView(workerLedger(part, '2026-12').months)).toEqual({ state: 'part', owed: 12000, covered: 8000, since: '2026-12' });
        const paid = { ...w, entries: [p('d', '2026-12', 24000)] };
        expect(monthView(workerLedger(paid, '2026-12').months)).toMatchObject({ state: 'paid', since: null });
    });
});