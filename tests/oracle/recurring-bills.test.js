/**
 * Recurring bills oracle (#437, docs/calculations.md RB-1 … RB-11): an independent recomputation from
 * running totals (Σ bills − Σ paid up to a period, no period-to-period carry), periods found by testing
 * every month, compared with utils/recurring-bills.js on generated bill items; plus worked examples.
 */
import fc from 'fast-check';
import {
    periodsUpTo, billLedger, itemView, billsSummary, billsDue, billsDueDays, checkEntry, checkItem, unusualBill, entryPeriods, dueDateOf, billsAfter,
    usualAmountKeeps, usualAmountFrom, billReminders, restartSkips
} from '../../www/js/utils/recurring-bills.js';

const MONTHS = [];
for (let y = 2025; y <= 2026; y++) for (let m = 1; m <= 12; m++) MONTHS.push(`${y}-${String(m).padStart(2, '0')}`);
const mIdx = (k) => Number(k.slice(0, 4)) * 12 + Number(k.slice(5)) - 1;

// ---- Oracle: plain loops, written from the spec's words ----
function oPeriods(item, upto) {
    const out = [];
    for (let i = mIdx(item.startMonth); i <= mIdx(upto); i++) {
        const k = `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`;
        if ((i - mIdx(item.startMonth)) % item.cadence !== 0) continue;
        if (item.endMonth && k > item.endMonth) continue;
        out.push(k);
    }
    return out;
}
// The period an entry's month falls in: the newest period starting on or before it (before the start: the first).
function oSlot(item, month) {
    const all = oPeriods(item, month < item.startMonth ? item.startMonth : month);
    return all.length ? all[all.length - 1] : item.startMonth;
}
function oBill(item, p) {
    // A stopped item has no bill after its last month: such a bill entry is not one of its bills
    const bills = item.entries.filter(e => e.kind === 'bill' && (!item.endMonth || e.period <= item.endMonth) && oSlot(item, e.period) === p);
    if (bills.length) return bills[bills.length - 1].amount;
    return item.expected > 0 ? item.expected : null;
}
const oPaid = (item, p) => item.entries.filter(e => e.kind === 'pay' && oSlot(item, e.period) === p).reduce((s, e) => s + e.amount, 0);
function oBalance(item, upto) {
    return oPeriods(item, upto).reduce((s, p) => s + (oBill(item, p) ?? 0) - oPaid(item, p), 0);
}
// Paid ahead: payments for a period not counted yet (after upto's last period) are a credit on the item
function oAhead(item, upto) {
    const list = oPeriods(item, upto);
    const last = list.length ? list[list.length - 1] : '';
    return item.entries.filter(e => e.kind === 'pay' && oSlot(item, e.period) > last).reduce((s, e) => s + e.amount, 0);
}
// While a bill is owed, paid ahead stays a separate credit; else it nets the balance
const oHeld = (item, upto) => (oBalance(item, upto) > 0 ? oBalance(item, upto) : oBalance(item, upto) - oAhead(item, upto));
const oCredit = (item, upto) => (oHeld(item, upto) < 0 ? -oHeld(item, upto) : oHeld(item, upto) > 0 ? oAhead(item, upto) : 0);
// Due date: the due day of the period's month; dueDay 0 = that month's last day (day 0 of the next month)
function oDueDate(item, p) {
    const day = item.dueDay === 0 ? new Date(Number(p.slice(0, 4)), Number(p.slice(5, 7)), 0).getDate() : item.dueDay;
    return `${p}-${String(day).padStart(2, '0')}`;
}
function oRow(item, p, today) {
    const list = oPeriods(item, p);
    const before = list.length > 1 ? oBalance(item, list[list.length - 2]) : 0;
    const bill = oBill(item, p);
    const paid = oPaid(item, p);
    const after = before + (bill ?? 0) - paid;
    const arrears = Math.max(0, before);
    const credit = Math.max(0, -before);
    const y = (bill ?? 0) + arrears;
    const x = paid + Math.min(credit, bill ?? 0);
    const due = oDueDate(item, p);
    // Overdue: still owed after this bill, and either its due date has passed or what was owed from before is not paid off
    const overdue = after > 0 && (today > due || paid < arrears);
    let state;
    // An unpaid earlier bill is overdue even while this one's amount is not entered
    if (overdue) state = 'overdue';
    else if (bill === null) state = 'nobill';
    else if (after <= 0) state = 'paid';
    else if (x > 0) state = 'part';
    else state = 'due';
    return { period: p, due, bill, paid, opening: before, closing: after, owed: y, covered: Math.min(x, y), overdue, state };
}
function oNextDue(item, today) {
    const list = oPeriods(item, today.slice(0, 7));
    const cur = list[list.length - 1];
    if (cur && oRow(item, cur, today).state !== 'paid') return oDueDate(item, cur);
    const later = oPeriods(item, '2099-12').find(p => p > (cur || '0000'));
    return later ? oDueDate(item, later) : null;
}
function oPlusDays(day, n) {
    const d = new Date(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8)) + n);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function oDue(items, day) {
    const soon = oPlusDays(day, 3);
    const out = { count: 0, due: 0, nobill: 0 };
    for (const item of items) {
        const list = oPeriods(item, soon.slice(0, 7));
        if (!list.length) continue;
        const r = oRow(item, list[list.length - 1], day);
        const amount = r.due <= soon ? Math.max(0, r.closing) : Math.max(0, Math.min(r.closing, r.opening - r.paid));
        // A month's last days: this month's bill, due within the 3 days, has no amount while next month's is the newest
        const missing = (r.bill === null && r.due <= soon)
            || list.some(p => p !== r.period && oBill(item, p) === null && oDueDate(item, p) >= day && oDueDate(item, p) <= soon);
        if (amount > 0 || missing) {
            out.count++;
            out.due += amount;
            if (missing) out.nobill++;
        }
    }
    return out;
}

// ---- Generators ----
const month = fc.constantFrom(...MONTHS);
const dayArb = fc.record({ m: month, d: fc.integer({ min: 1, max: 28 }) }).map(({ m, d }) => `${m}-${String(d).padStart(2, '0')}`);
const itemArb = fc.record({
    startMonth: month,
    cadence: fc.constantFrom(1, 2, 3, 6, 12),
    dueDay: fc.integer({ min: 0, max: 28 }),
    expected: fc.oneof(fc.constant(0), fc.integer({ min: 100, max: 5000 })),
    end: fc.option(month, { nil: '' }),
    entries: fc.array(fc.record({
        kind: fc.constantFrom('bill', 'pay', 'pay'), period: month, day: fc.integer({ min: 1, max: 28 }), dateMonth: month,
        amount: fc.integer({ min: 0, max: 6000 })
    }), { maxLength: 12 })
}).map(({ startMonth, cadence, dueDay, expected, end, entries }) => ({
    name: 'Bill', startMonth, cadence, dueDay, expected, active: !end || end < startMonth ? true : false,
    endMonth: end && end >= startMonth ? end : '',
    entries: entries.map((e, i) => ({
        id: `e${i}`, kind: e.kind, period: e.period, date: `${e.dateMonth}-${String(e.day).padStart(2, '0')}`,
        amount: e.kind === 'pay' ? Math.max(1, e.amount) : e.amount, ...(e.kind === 'pay' ? { mode: 'cash' } : {})
    }))
}));

describe('RB-1 … RB-7: each bill item, period by period', () => {
    test('periods, bill, paid, carried in, balance, state and overdue agree with running totals', () => {
        fc.assert(fc.property(itemArb, month, dayArb, (item, upto, today) => {
            expect(periodsUpTo(item, upto)).toEqual(oPeriods(item, upto));
            const { periods, balance } = billLedger(item, upto, today);
            for (const r of periods) {
                const o = oRow(item, r.period, today);
                expect({ period: r.period, due: r.due, bill: r.bill, paid: r.paid, opening: r.opening, closing: r.closing, owed: r.owed, covered: r.covered, overdue: r.overdue, state: r.state }).toEqual(o);
            }
            expect(balance).toBe(oHeld(item, upto));
        }), { numRuns: 300 });
    });

    test('RB-10 next due: the current bill while it is not paid, else the next one (none after a stop)', () => {
        fc.assert(fc.property(itemArb, dayArb, (item, today) => {
            expect(itemView(item, today).nextDue).toBe(oNextDue(item, today));
        }), { numRuns: 300 });
    });
});

describe('RB-8, RB-9: the page cards', () => {
    test('Due now, credit carried, Paid this month (by date) and the counts', () => {
        fc.assert(fc.property(fc.array(itemArb, { maxLength: 5 }), dayArb, (list, today) => {
            const s = billsSummary(list, today);
            const balances = list.map(i => oHeld(i, today.slice(0, 7)));
            expect(s.dueNow).toBe(balances.filter(b => b > 0).reduce((t, b) => t + b, 0));
            expect(s.credit).toBe(list.map(i => oCredit(i, today.slice(0, 7))).reduce((t, b) => t + b, 0));
            expect(s.paidMonth).toBe(list.flatMap(i => i.entries).filter(e => e.kind === 'pay' && e.date.startsWith(today.slice(0, 7))).reduce((t, e) => t + e.amount, 0));
            const states = list.map(i => oPeriods(i, today.slice(0, 7))).map((ps, n) => (ps.length ? oRow(list[n], ps[ps.length - 1], today).state : null));
            for (const k of ['paid', 'part', 'due', 'overdue', 'nobill']) expect(s.counts[k]).toBe(states.filter(x => x === k).length);
        }), { numRuns: 300 });
    });
});

describe('RB-11: bills due on Today', () => {
    test('items due within 3 days or overdue, what is due by then, and those with no amount', () => {
        fc.assert(fc.property(fc.array(itemArb, { maxLength: 5 }), dayArb, (list, day) => {
            expect(billsDue(list, day)).toEqual(oDue(list, day));
            const days = billsDueDays(list, day, 3);
            expect(Object.keys(days)).toEqual([day, oPlusDays(day, 1), oPlusDays(day, 2)]);
            for (const [k, v] of Object.entries(days)) expect(v).toEqual(oDue(list, k));
        }), { numRuns: 300 });
    });
});

describe('worked examples', () => {
    const elec = (entries, extra = {}) => ({ name: 'Electricity', cadence: 2, dueDay: 10, startMonth: '2026-01', expected: 0, active: true, endMonth: '', entries, ...extra });
    const bill = (period, amount, id = `b${period}${amount}`) => ({ id, kind: 'bill', period, date: `${period}-02`, amount });
    const pay = (period, amount, date = `${period}-08`) => ({ id: `p${period}${amount}${date}`, kind: 'pay', period, date, amount, mode: 'cash' });
    const row = (item, p, today = '2026-12-31') => billLedger(item, '2026-12', today).periods.find(r => r.period === p);

    test('bimonthly electricity with a varying amount: bills every 2 months on the 10th', () => {
        const item = elec([bill('2026-01', 1240), pay('2026-01', 1240), bill('2026-03', 1580), pay('2026-03', 1580), bill('2026-05', 990)]);
        expect(periodsUpTo(item, '2026-06')).toEqual(['2026-01', '2026-03', '2026-05']);
        expect(dueDateOf(item, '2026-05')).toBe('2026-05-10');
        expect(billLedger(item, '2026-06', '2026-06-01').periods.map(r => [r.bill, r.state])).toEqual([[1240, 'paid'], [1580, 'paid'], [990, 'overdue']]);
        expect(itemView(item, '2026-05-05')).toMatchObject({ balance: 990, nextDue: '2026-05-10', current: { state: 'due', owed: 990 } });
        expect(itemView(item, '2026-04-20').nextDue).toBe('2026-05-10');
    });

    test('a part payment, then the rest', () => {
        const part = elec([bill('2026-01', 1240), pay('2026-01', 500)]);
        expect(itemView(part, '2026-01-09').current).toMatchObject({ state: 'part', covered: 500, owed: 1240, closing: 740 });
        expect(itemView(part, '2026-01-11').current).toMatchObject({ state: 'overdue', closing: 740, overdue: true });
        const rest = elec([...part.entries, pay('2026-01', 740, '2026-01-12')]);
        expect(itemView(rest, '2026-01-12')).toMatchObject({ balance: 0, current: { state: 'paid' }, nextDue: '2026-03-10' });
    });

    test('an overpayment carries as a credit to the next bill', () => {
        const item = elec([bill('2026-01', 1240), pay('2026-01', 1500), bill('2026-03', 1580)]);
        expect(row(item, '2026-01')).toMatchObject({ state: 'paid', closing: -260 });
        expect(billsSummary([item], '2026-02-15')).toMatchObject({ dueNow: 0, credit: 260 });
        expect(row(item, '2026-03', '2026-03-05')).toMatchObject({ opening: -260, owed: 1580, covered: 260, state: 'part', closing: 1320 });
    });

    test('unpaid carries forward: the next bill is overdue at once for what was carried in', () => {
        const item = elec([bill('2026-01', 1240), bill('2026-03', 1580)]);
        const mar = billLedger(item, '2026-03', '2026-03-01').periods[1];
        expect(mar).toMatchObject({ opening: 1240, owed: 2820, closing: 2820, overdue: true, state: 'overdue' });
        expect(billsDue([item], '2026-03-01')).toEqual({ count: 1, due: 1240, nobill: 0 });
        expect(billsDue([item], '2026-03-07')).toEqual({ count: 1, due: 2820, nobill: 0 });
    });

    test('a stopped item: no bill after its last month; what is owed stays', () => {
        const item = elec([bill('2026-01', 1240), bill('2026-03', 1580), pay('2026-03', 1000)], { active: false, endMonth: '2026-03' });
        expect(periodsUpTo(item, '2026-12')).toEqual(['2026-01', '2026-03']);
        expect(itemView(item, '2026-08-01')).toMatchObject({ balance: 1820, nextDue: '2026-03-10', current: { period: '2026-03', state: 'overdue' } });
        const paid = elec([bill('2026-01', 1240), pay('2026-01', 1240)], { active: false, endMonth: '2026-02' });
        expect(itemView(paid, '2026-08-01')).toMatchObject({ balance: 0, nextDue: null });
    });

    test('a start mid-year: quarterly from July', () => {
        const item = { ...elec([]), cadence: 3, startMonth: '2026-07', dueDay: 5 };
        expect(periodsUpTo(item, '2027-03')).toEqual(['2026-07', '2026-10', '2027-01']);
        expect(itemView(item, '2026-05-20')).toMatchObject({ current: null, nextDue: '2026-07-05', periods: [] });
        expect(entryPeriods(item, '2026-05-20')).toEqual(['2026-07']);
    });

    test('a period with no bill entered yet: "amount not entered"; the usual amount stands in when set', () => {
        const item = elec([]);
        expect(itemView(item, '2026-01-05').current).toMatchObject({ bill: null, state: 'nobill', closing: 0 });
        expect(billsDue([item], '2026-01-07')).toEqual({ count: 1, due: 0, nobill: 1 });
        expect(billsDue([item], '2026-01-06')).toEqual({ count: 0, due: 0, nobill: 0 });
        const usual = { ...item, expected: 1200 };
        expect(itemView(usual, '2026-01-05').current).toMatchObject({ bill: 1200, source: 'expected', state: 'due' });
    });

    test('a correction is a newer bill entry for the same period: the newest counts', () => {
        const item = elec([bill('2026-01', 12400, 'b1'), bill('2026-01', 1240, 'b2')]);
        expect(row(item, '2026-01').bill).toBe(1240);
    });

    test('Today: due within 3 days, across a month end', () => {
        const monthly = { ...elec([bill('2026-02', 700)]), cadence: 1, startMonth: '2026-02', dueDay: 1 };
        expect(billsDue([monthly], '2026-01-28')).toEqual({ count: 0, due: 0, nobill: 0 });
        expect(billsDue([monthly], '2026-01-29')).toEqual({ count: 1, due: 700, nobill: 0 });
    });

    test('unusual bill: more than 3 times the last one (or the usual amount)', () => {
        const item = elec([bill('2026-01', 1000)]);
        expect(unusualBill(item, '2026-03', 3000)).toBeNull();
        expect(unusualBill(item, '2026-03', 3001)).toBe(1000);
        expect(unusualBill(elec([]), '2026-01', 9000)).toBeNull();
        expect(unusualBill(elec([], { expected: 500 }), '2026-01', 1501)).toBe(500);
    });

    test('form checks', () => {
        const item = elec([]);
        expect(checkEntry({ kind: 'pay', amount: '500', period: '2026-03', date: '2026-03-04', mode: 'online' }, item, '2026-03-04').entry)
            .toEqual({ kind: 'pay', period: '2026-03', date: '2026-03-04', amount: 500, mode: 'online' });
        expect(checkEntry({ kind: 'bill', amount: '0', period: '2026-05', date: '2026-03-04' }, item, '2026-03-04').entry).toEqual({ kind: 'bill', period: '2026-05', date: '2026-03-04', amount: 0 });
        expect(checkEntry({ kind: 'pay', amount: '0', period: '2026-03', date: '2026-03-04' }, item, '2026-03-04').error).toBe('msg.rbills.bad_amount');
        expect(checkEntry({ kind: 'pay', amount: '5', period: '2026-02', date: '2026-03-04' }, item, '2026-03-04').error).toBe('msg.rbills.bad_period');
        expect(checkEntry({ kind: 'pay', amount: '5', period: '2026-07', date: '2026-03-04' }, item, '2026-03-04').error).toBe('msg.rbills.bad_period');
        expect(checkEntry({ kind: 'pay', amount: '5', period: '2026-03', date: '2026-03-05' }, item, '2026-03-04').error).toBe('msg.rbills.bad_date');
        const f = { name: ' Water ', cadence: '1', dueDay: '28', startMonth: '2026-03', expected: '', note: ' K-55 ' };
        expect(checkItem(f, '2026-03').item).toEqual({ name: 'Water', cadence: 1, dueDay: 28, startMonth: '2026-03', expected: 0, note: 'K-55' });
        expect(checkItem({ ...f, cadence: '4' }, '2026-03').error).toBe('msg.rbills.bad_cadence');
        expect(checkItem({ ...f, dueDay: '31' }, '2026-03').error).toBe('msg.rbills.bad_due_day');
        expect(checkItem({ ...f, expected: '1.5' }, '2026-03').error).toBe('msg.rbills.bad_amount');
        expect(checkItem({ ...f, startMonth: '2027-04' }, '2026-03').error).toBe('msg.rbills.bad_month');
    });
});

// Hand-computed (no oracle code): every figure below was worked out on paper from the spec's words.
describe('hand-computed examples (RB-6, RB-7, RB-11, stop)', () => {
    const b = (period, amount) => ({ id: `b${period}${amount}`, kind: 'bill', period, date: `${period}-02`, amount });
    const p = (period, amount, date) => ({ id: `p${period}${amount}${date}`, kind: 'pay', period, date, amount, mode: 'cash' });
    const pick = (r) => [r.period, r.bill, r.paid, r.opening, r.closing, r.owed, r.covered, r.overdue, r.state];
    const water = { name: 'Water', cadence: 1, dueDay: 10, startMonth: '2026-01', expected: 0, active: true, endMonth: '',
        entries: [b('2026-01', 400), p('2026-01', 400, '2026-01-08'), b('2026-02', 500), p('2026-02', 200, '2026-02-12'), b('2026-03', 450)] };

    test('RB-6 / RB-7 state by state on 5 Apr: paid, overdue (past due), overdue (carried in), and still overdue while the next amount is not entered', () => {
        expect(billLedger(water, '2026-04', '2026-04-05').periods.map(pick)).toEqual([
            ['2026-01', 400, 400, 0, 0, 400, 400, false, 'paid'],
            ['2026-02', 500, 200, 0, 300, 500, 200, true, 'overdue'],
            ['2026-03', 450, 0, 300, 750, 750, 0, true, 'overdue'],
            ['2026-04', null, 0, 750, 750, 750, 0, true, 'overdue']
        ]);
    });

    test('RB-6 / RB-7 before the due date: owed from before unpaid = overdue; paid off = part-paid; nothing paid, nothing before = due', () => {
        expect(pick(billLedger(water, '2026-03', '2026-03-05').periods[2])).toEqual(['2026-03', 450, 0, 300, 750, 750, 0, true, 'overdue']);
        const paidOff = { ...water, entries: [...water.entries, p('2026-03', 300, '2026-03-03')] };
        expect(pick(billLedger(paidOff, '2026-03', '2026-03-05').periods[2])).toEqual(['2026-03', 450, 300, 300, 450, 750, 300, false, 'part']);
        const fresh = { ...water, startMonth: '2026-03', entries: [b('2026-03', 450)] };
        expect(pick(billLedger(fresh, '2026-03', '2026-03-05').periods[0])).toEqual(['2026-03', 450, 0, 0, 450, 450, 0, false, 'due']);
        expect(pick(billLedger(fresh, '2026-03', '2026-03-10').periods[0])).toEqual(['2026-03', 450, 0, 0, 450, 450, 0, false, 'due']);
        expect(pick(billLedger(fresh, '2026-03', '2026-03-11').periods[0])).toEqual(['2026-03', 450, 0, 0, 450, 450, 0, true, 'overdue']);
    });

    test('RB-11 on 8 Mar and 17 Mar over four bills', () => {
        const paidOff = { ...water, entries: [...water.entries, p('2026-03', 300, '2026-03-03')] };
        const elec = { name: 'Electricity', cadence: 2, dueDay: 15, startMonth: '2026-01', expected: 0, active: true, endMonth: '',
            entries: [b('2026-01', 1240), p('2026-01', 1240, '2026-01-12'), b('2026-03', 1580)] };
        const net = { name: 'Internet', cadence: 1, dueDay: 10, startMonth: '2026-03', expected: 0, active: true, endMonth: '', entries: [] };
        const rent = { name: 'Rent', cadence: 1, dueDay: 20, startMonth: '2026-01', expected: 5000, active: true, endMonth: '', entries: [p('2026-01', 5000, '2026-01-20')] };
        // 8 Mar (up to 11 Mar): water ₹450 (due 10 Mar); electricity due 15 Mar, nothing from before: not yet;
        // internet due 10 Mar with no amount; rent due 20 Mar, but February's ₹5,000 is unpaid
        expect(billsDue([paidOff, elec, net, rent], '2026-03-08')).toEqual({ count: 3, due: 450 + 5000, nobill: 1 });
        // 17 Mar (up to 20 Mar): water 450, electricity 1,580, internet (no amount), rent Feb + Mar 10,000
        expect(billsDue([paidOff, elec, net, rent], '2026-03-17')).toEqual({ count: 4, due: 450 + 1580 + 10000, nobill: 1 });
    });

    test('stop: a bill entered early for a month after the stop is ignored; a payment after it is credit on the last bill', () => {
        const base = { name: 'Gas', cadence: 1, dueDay: 10, startMonth: '2026-10', expected: 0, active: false, endMonth: '2026-11',
            entries: [b('2026-11', 1000), b('2026-12', 1500)] };
        expect(periodsUpTo(base, '2027-01')).toEqual(['2026-10', '2026-11']);
        expect(billLedger(base, '2027-01', '2027-01-05').periods.map(r => [r.period, r.bill, r.closing])).toEqual([['2026-10', null, 0], ['2026-11', 1000, 1000]]);
        expect(billsAfter(base, '2026-11')).toEqual(['2026-12']);
        expect(billsAfter(base, '2026-12')).toEqual([]);
        const paidAfter = { ...base, entries: [...base.entries, p('2026-12', 1200, '2026-12-05')] };
        expect(itemView(paidAfter, '2027-01-05')).toMatchObject({ balance: -200, nextDue: null, current: { period: '2026-11', bill: 1000, paid: 1200, state: 'paid' } });
        // Not stopped, the same December bill is December's own
        expect(billLedger({ ...base, active: true, endMonth: '' }, '2026-12', '2026-12-05').periods.map(r => [r.period, r.bill])).toEqual([['2026-10', null], ['2026-11', 1000], ['2026-12', 1500]]);
    });
});
describe('audit 2026-12-07: paid ahead, a new usual amount, month ends', () => {
    const pay = (period, amount, date) => ({ id: `p${period}${amount}${date}`, kind: 'pay', period, date, amount, mode: 'online' });
    const net = { name: 'Internet', cadence: 1, dueDay: 20, startMonth: '2026-10', expected: 999, active: true, endMonth: '', entries: [] };

    test('a payment for next month is a credit now (RB-5, RB-8), not lost until its month', () => {
        const item = { ...net, entries: [pay('2026-10', 999, '2026-10-18'), pay('2026-11', 999, '2026-11-18'), pay('2026-12', 999, '2026-12-06'), pay('2027-01', 999, '2026-12-06')] };
        const v = itemView(item, '2026-12-07');
        expect([v.current.state, v.balance, v.ahead]).toEqual(['paid', -999, 999]);
        const s = billsSummary([item], '2026-12-07');
        expect([s.dueNow, s.credit, s.paidMonth]).toEqual([0, 999, 1998]);
        // In January the payment pays January's bill
        const jan = itemView(item, '2027-01-21');
        expect([jan.current.period, jan.current.state, jan.balance, jan.ahead]).toEqual(['2027-01', 'paid', 0, 0]);
        // Paid ahead while December is still owed: December stays due (as on Today, RB-11); the payment is a credit beside it
        const owing = { ...net, entries: [pay('2026-10', 999, '2026-10-18'), pay('2026-11', 999, '2026-11-18'), pay('2027-01', 400, '2026-12-06')] };
        const o = billsSummary([owing], '2026-12-21');
        expect([o.dueNow, o.credit, o.rows[0].current.state, o.rows[0].balance]).toEqual([999, 400, 'overdue', 999]);
        expect(billsDue([owing], '2026-12-21').due).toBe(999);
    });

    test('an unpaid earlier bill stays overdue while the current amount is not entered', () => {
        const elec = { name: 'Electricity', cadence: 1, dueDay: 15, startMonth: '2026-11', expected: 0, active: true, endMonth: '',
            entries: [{ id: 'b1', kind: 'bill', period: '2026-11', date: '2026-11-10', amount: 3100 }, pay('2026-11', 2000, '2026-11-14')] };
        const v = itemView(elec, '2026-12-07');
        expect([v.current.period, v.current.bill, v.current.state, v.balance]).toEqual(['2026-12', null, 'overdue', 1100]);
        expect(billsSummary([elec], '2026-12-07').counts).toMatchObject({ overdue: 1, nobill: 0 });
        // Paid off: back to "amount not entered" (and RB-11 still counts it as missing once due)
        const paid = { ...elec, entries: [...elec.entries, pay('2026-12', 1100, '2026-12-07')] };
        expect(itemView(paid, '2026-12-07').current.state).toBe('nobill');
        expect(billsDue([paid], '2026-12-13')).toEqual({ count: 1, due: 0, nobill: 1 });
    });

    test('a new usual amount from a chosen bill: earlier bills keep the old one', () => {
        const rent = { name: 'Rent', cadence: 1, dueDay: 5, startMonth: '2026-09', expected: 15000, active: true, endMonth: '',
            entries: [pay('2026-09', 15000, '2026-09-05'), pay('2026-10', 15000, '2026-10-05'), pay('2026-11', 15000, '2026-11-05'),
                { id: 'bo', kind: 'bill', period: '2026-10', date: '2026-10-01', amount: 15500 }] };
        // On 7 Dec, December's rent (due 5 Dec) has passed: the default is January's
        expect(usualAmountFrom(rent, '2026-12-07')).toBe('2027-01');
        expect(usualAmountFrom(rent, '2026-12-04')).toBe('2026-12');
        const keeps = usualAmountKeeps(rent, '2027-01', '2026-12-07');
        // October has its own bill; Sep, Nov and Dec took the usual amount
        expect(keeps).toEqual([{ period: '2026-09', amount: 15000 }, { period: '2026-11', amount: 15000 }, { period: '2026-12', amount: 15000 }]);
        const before = billLedger(rent, '2026-12', '2026-12-07').periods.map(r => [r.period, r.bill, r.closing, r.state]);
        const after = { ...rent, expected: 18000, entries: [...rent.entries, ...keeps.map((k, i) => ({ id: `k${i}`, kind: 'bill', period: k.period, date: '2026-12-07', amount: k.amount }))] };
        expect(billLedger(after, '2026-12', '2026-12-07').periods.map(r => [r.period, r.bill, r.closing, r.state])).toEqual(before);
        expect(itemView(after, '2027-01-07').current).toMatchObject({ period: '2027-01', bill: 18000 });
        // From December: December takes the new amount too
        expect(usualAmountKeeps(rent, '2026-12', '2026-12-07').map(k => k.period)).toEqual(['2026-09', '2026-11']);
        // No usual amount before: nothing to keep
        expect(usualAmountKeeps({ ...rent, expected: 0 }, '2027-01', '2026-12-07')).toEqual([]);
    });

    test('month ends: due on the 28th in February; a quarter across a year end; a yearly bill', () => {
        const feb = { name: 'Water', cadence: 1, dueDay: 28, startMonth: '2027-02', expected: 300, active: true, endMonth: '', entries: [] };
        expect(dueDateOf(feb, '2027-02')).toBe('2027-02-28');
        expect(itemView(feb, '2027-02-28').current.state).toBe('due');
        expect(itemView(feb, '2027-03-01').current).toMatchObject({ period: '2027-03', state: 'overdue', opening: 300 });
        expect(checkItem({ name: 'Rent', cadence: 1, dueDay: '31', startMonth: '2026-12', expected: '' }, '2026-12')).toEqual({ error: 'msg.rbills.bad_due_day' });
        const q = { name: 'Water', cadence: 3, dueDay: 10, startMonth: '2026-03', expected: 1200, active: true, endMonth: '', entries: [] };
        expect(periodsUpTo(q, '2027-04')).toEqual(['2026-03', '2026-06', '2026-09', '2026-12', '2027-03']);
        expect(itemView({ ...q, entries: ['2026-03', '2026-06', '2026-09', '2026-12'].map(m => pay(m, 1200, `${m}-07`)) }, '2027-01-15').nextDue).toBe('2027-03-10');
        const lic = { name: 'Licence', cadence: 12, dueDay: 28, startMonth: '2026-04', expected: 5000, active: true, endMonth: '', entries: [pay('2026-04', 5000, '2026-04-20')] };
        expect(itemView(lic, '2026-12-07')).toMatchObject({ balance: 0, nextDue: '2027-04-28' });
    });
});

describe('last day of the month (2026-12-08): dueDay 0', () => {
    const b = (period, amount) => ({ id: `b${period}${amount}`, kind: 'bill', period, date: `${period}-02`, amount });
    const p = (period, amount, date) => ({ id: `p${period}${amount}${date}`, kind: 'pay', period, date, amount, mode: 'cash' });
    const shop = (extra = {}) => ({ name: 'Electricity (shop)', cadence: 1, dueDay: 0, startMonth: '2027-11', expected: 3700, active: true, endMonth: '', entries: [], ...extra });

    test('each month its own last day: 30, 31, 28 and 29 in leap year 2028', () => {
        const item = shop();
        expect(['2027-11', '2027-12', '2028-01', '2028-02', '2028-03', '2028-04'].map(m => dueDateOf(item, m)))
            .toEqual(['2027-11-30', '2027-12-31', '2028-01-31', '2028-02-29', '2028-03-31', '2028-04-30']);
        expect(dueDateOf(item, '2027-02')).toBe('2027-02-28');
        expect(dueDateOf({ ...item, dueDay: 28 }, '2028-02')).toBe('2028-02-28');
    });

    test('quarterly and yearly bills fall on their month\'s last day', () => {
        expect(periodsUpTo(shop({ cadence: 3 }), '2028-08').map(m => dueDateOf(shop(), m))).toEqual(['2027-11-30', '2028-02-29', '2028-05-31', '2028-08-31']);
        expect(itemView(shop({ cadence: 12, startMonth: '2028-02', entries: [p('2028-02', 3700, '2028-02-20')] }), '2028-03-01').nextDue).toBe('2029-02-28');
    });

    test('due on the last day, overdue the day after, across Dec → Jan', () => {
        const item = shop();
        expect(itemView(item, '2027-12-31').current).toMatchObject({ period: '2027-12', due: '2027-12-31', state: 'overdue' });
        const paidNov = shop({ entries: [b('2027-11', 3700), p('2027-11', 3700, '2027-11-29')] });
        expect(itemView(paidNov, '2027-12-31').current).toMatchObject({ period: '2027-12', state: 'due', overdue: false });
        expect(itemView(paidNov, '2028-01-01').current).toMatchObject({ period: '2028-01', due: '2028-01-31', state: 'overdue', closing: 7400 });
        expect(itemView(paidNov, '2027-12-05').nextDue).toBe('2027-12-31');
    });

    test('Today\'s line (RB-11): 3 days before the last day, Feb 2028 and Dec → Jan', () => {
        const feb = shop({ startMonth: '2028-02' });
        expect(billsDue([feb], '2028-02-25')).toEqual({ count: 0, due: 0, nobill: 0 });
        expect(billsDue([feb], '2028-02-26')).toEqual({ count: 1, due: 3700, nobill: 0 });
        const jan = shop({ startMonth: '2028-01' });
        expect(billsDue([jan], '2027-12-31')).toEqual({ count: 0, due: 0, nobill: 0 });
        expect(billsDue([jan], '2028-01-28')).toEqual({ count: 1, due: 3700, nobill: 0 });
    });

    test('Today\'s line (RB-11) in a month\'s last days: this month\'s bill without an amount still counts', () => {
        const none = shop({ expected: 0 });
        expect(billsDue([none], '2027-11-27')).toEqual({ count: 1, due: 0, nobill: 1 });
        expect(billsDue([none], '2027-11-28')).toEqual({ count: 1, due: 0, nobill: 1 });
        expect(billsDue([none], '2027-11-26')).toEqual({ count: 0, due: 0, nobill: 0 });
        expect(billsDue([none], '2027-12-01')).toEqual({ count: 0, due: 0, nobill: 0 });
    });

    test('the form: "Last day of the month" saves dueDay 0 whatever the day box holds', () => {
        const f = { name: 'Rent', cadence: '1', dueDay: '', lastDay: true, startMonth: '2026-12', expected: '', note: '' };
        expect(checkItem(f, '2026-12').item).toMatchObject({ dueDay: 0 });
        expect(checkItem({ ...f, dueDay: '45' }, '2026-12').item).toMatchObject({ dueDay: 0 });
        expect(checkItem({ ...f, lastDay: false, dueDay: '0' }, '2026-12').error).toBe('msg.rbills.bad_due_day');
    });
});

describe('RB-13 phone reminders (2026-12-08): 3 days before and overdue, once per bill, period and stage', () => {
    const pay = (period, amount, date) => ({ id: `p${period}${amount}${date}`, kind: 'pay', period, date, amount, mode: 'online' });
    const shop = (extra = {}) => ({ id: 'b1', name: 'Electricity (shop)', cadence: 1, dueDay: 10, startMonth: '2026-12', expected: 3700, active: true, endMonth: '', entries: [], ...extra });
    const pick = (list) => list.map(r => [r.eventId, r.stage, r.amount, r.days, r.due]);

    test('nothing before 3 days; then "due in 3 days" … "due today"; overdue the day after', () => {
        expect(billReminders([shop()], '2026-12-06')).toEqual([]);
        expect(pick(billReminders([shop()], '2026-12-07'))).toEqual([['rb-b1-2026-12-soon', 'soon', 3700, 3, '2026-12-10']]);
        expect(billReminders([shop()], '2026-12-09')[0]).toMatchObject({ stage: 'soon', days: 1, name: 'Electricity (shop)', billId: 'b1', period: '2026-12' });
        expect(billReminders([shop()], '2026-12-10')[0]).toMatchObject({ eventId: 'rb-b1-2026-12-soon', days: 0 });
        expect(pick(billReminders([shop()], '2026-12-11'))).toEqual([['rb-b1-2026-12-overdue', 'overdue', 3700, 0, '2026-12-10']]);
    });

    test('paid: no reminder; part paid: what is left; no amount yet: a reminder without one', () => {
        expect(billReminders([shop({ entries: [pay('2026-12', 3700, '2026-12-05')] })], '2026-12-08')).toEqual([]);
        expect(billReminders([shop({ entries: [pay('2026-12', 3700, '2026-12-05')] })], '2026-12-20')).toEqual([]);
        expect(billReminders([shop({ entries: [pay('2026-12', 1000, '2026-12-05')] })], '2026-12-12')[0]).toMatchObject({ stage: 'overdue', amount: 2700 });
        expect(billReminders([shop({ expected: 0 })], '2026-12-08')[0]).toMatchObject({ stage: 'soon', amount: 0, days: 2 });
        expect(billReminders([shop({ expected: 0 })], '2026-12-12')).toEqual([]);
    });

    test('across a month end: next month\'s bill, and an unpaid one stays overdue with what was carried in', () => {
        const first = shop({ dueDay: 1, startMonth: '2027-01' });
        expect(pick(billReminders([first], '2026-12-29'))).toEqual([['rb-b1-2027-01-soon', 'soon', 3700, 3, '2027-01-01']]);
        // December unpaid: on 2 Jan January's period is overdue for December's ₹3,700 only (January's is not due till the 10th)
        expect(pick(billReminders([shop()], '2027-01-02'))).toEqual([['rb-b1-2027-01-overdue', 'overdue', 3700, 0, '2027-01-10']]);
        expect(billReminders([shop()], '2027-01-11')[0]).toMatchObject({ eventId: 'rb-b1-2027-01-overdue', amount: 7400 });
    });

    test('last day of the month: due in 3 days on 26 Feb 2028; a bill without an id or another kind of id is left out', () => {
        const feb = shop({ dueDay: 0, startMonth: '2028-02' });
        expect(billReminders([feb], '2028-02-25')).toEqual([]);
        expect(pick(billReminders([feb], '2028-02-26'))).toEqual([['rb-b1-2028-02-soon', 'soon', 3700, 3, '2028-02-29']]);
        expect(billReminders([{ ...shop(), id: '' }, { ...shop(), id: 'a/b' }], '2026-12-08')).toEqual([]);
    });

    test('a month\'s last days: this month\'s bill is reminded until its due date, not skipped for the next month\'s', () => {
        const last = shop({ dueDay: 0, entries: [] });
        expect(['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31'].map(d => pick(billReminders([last], d))[0]))
            .toEqual([3, 2, 1, 0].map(n => ['rb-b1-2026-12-soon', 'soon', 3700, n, '2026-12-31']));
        expect(pick(billReminders([last], '2027-01-01'))).toEqual([['rb-b1-2027-01-overdue', 'overdue', 3700, 0, '2027-01-31']]);
        const nov = shop({ dueDay: 28, startMonth: '2026-11' });
        expect(pick(billReminders([nov], '2026-11-28'))).toEqual([['rb-b1-2026-11-soon', 'soon', 3700, 0, '2026-11-28']]);
    });

    test('one per item, and the same reminder on every phone on the same day', () => {
        fc.assert(fc.property(fc.array(itemArb, { maxLength: 4 }), dayArb, (list, day) => {
            const items = list.map((it, i) => ({ ...it, id: `i${i}` }));
            const out = billReminders(items, day);
            expect(new Set(out.map(r => r.billId)).size).toBe(out.length);
            expect(billReminders(items.map(x => ({ ...x })), day)).toEqual(out);
            for (const r of out) {
                expect(r.eventId).toBe(`rb-${r.billId}-${r.period}-${r.stage}`);
                expect(r.amount).toBeGreaterThanOrEqual(0);
                // Overdue: the bill shows Overdue on the page (RB-6); soon: due today or within 3 days
                if (r.stage === 'overdue') expect(itemView(items.find(x => x.id === r.billId), day).current.state).toBe('overdue');
                else expect([r.days <= 3, r.due >= day, r.due <= oPlusDays(day, 3), r.due === oPlusDays(day, r.days)]).toEqual([true, true, true, true]);
            }
        }), { numRuns: 200 });
    });
});

describe('M8 / D-055: Start again brings back only the bills from the restart on', () => {
    const pay = (period, amount, date) => ({ id: `p${period}`, kind: 'pay', period, date, amount, mode: 'cash' });
    const stopped = () => ({
        id: 'e1', name: 'Electricity', cadence: 1, dueDay: 10, startMonth: '2026-01', expected: 3000, active: false, endMonth: '2026-02', entries: [pay('2026-01', 3000, '2026-01-08'), pay('2026-02', 3000, '2026-02-08')]
    });
    const restartOn = (item, day) => {
        const zeros = restartSkips(item, day).map((period, i) => ({ id: `z${i}`, kind: 'bill', period, date: day, amount: 0 }));
        return { ...item, active: true, endMonth: '', entries: [...item.entries, ...zeros] };
    };

    test('stopped after Feb, started again on 15 Jun: Mar–May are ₹0, only June is due, nothing overdue for the stopped months', () => {
        const item = stopped();
        expect(restartSkips(item, '2026-06-15')).toEqual(['2026-03', '2026-04', '2026-05']);
        const back = restartOn(item, '2026-06-15');
        expect(billsSummary([back], '2026-06-15').dueNow).toBe(3000);
        expect(billReminders([back], '2026-06-15').filter(r => r.stage === 'overdue').map(r => r.amount)).toEqual([3000]);
        expect(billReminders([back], '2026-06-08')).toEqual([expect.objectContaining({ stage: 'soon', amount: 3000, period: '2026-06' })]);
        // Without the ₹0 bills (before the fix) all four months came back due
        expect(billsSummary([{ ...item, active: true, endMonth: '' }], '2026-06-15').dueNow).toBe(12000);
    });

    test('a bill already entered for a stopped month is kept; restarting in the stop month or the next one adds nothing; quarterly', () => {
        const item = stopped();
        item.entries.push({ id: 'b4', kind: 'bill', period: '2026-04', date: '2026-04-02', amount: 500 });
        expect(restartSkips(item, '2026-06-01')).toEqual(['2026-03', '2026-05']);
        expect(restartSkips(stopped(), '2026-02-20')).toEqual([]);
        expect(restartSkips(stopped(), '2026-03-02')).toEqual([]);
        expect(restartSkips({ ...stopped(), active: true, endMonth: '' }, '2026-06-15')).toEqual([]);
        const q = { ...stopped(), cadence: 3, endMonth: '2026-01' };
        expect(restartSkips(q, '2026-11-05')).toEqual(['2026-04', '2026-07']);
    });
});
