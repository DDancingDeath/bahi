// @ts-check
/**
 * @fileoverview Worker pay (#373 phase 1, docs/calculations.md WP-1 … WP-13): monthly pay per
 * worker, what was paid for each month, and the balance carried from month to month (arrears
 * and advances). Pure; whole rupees. Each pay or advance counts in Money through its expense (WP-12).
 * @module utils/worker-pay
 */

import { daysInMonth } from './dates.js';

export const ENTRY_KINDS = Object.freeze(['pay', 'advance']);
export const ENTRY_MODES = Object.freeze(['cash', 'online']);
export const MAX_AMOUNT = 10000000;
export const MAX_NAME = 60;
export const MAX_NOTE = 120;
export const MAX_PAY_STEPS = 24;

/**
 * @typedef {{from: string, amount: number}} PayStep
 * @typedef {{id: string, month: string, date: string, amount: number, kind: string, mode: string, note?: string}} PayEntry
 * @typedef {{id?: string, name: string, startMonth: string, active: boolean, pays: PayStep[], entries?: PayEntry[]}} Worker
 * @typedef {{month: string, pay: number, paid: number, opening: number, recovered: number, closing: number, state: ?string, covered: number, owed: number}} MonthRow
 */

const pad2 = (/** @type {number} */ n) => String(n).padStart(2, '0');

/** @param {*} v */
export const isMonthKey = (v) => typeof v === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(v);
/** @param {*} v */
export const isDayKey = (v) => typeof v === 'string' && /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(v);

/** 'YYYY-MM' of a local date. */
export function monthKeyOf(date = new Date()) {
    return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}`;
}

/**
 * @param {string} key 'YYYY-MM'
 * @param {number} n months to add (may be negative)
 */
export function addMonthKey(key, n) {
    const [y, m] = key.split('-').map(Number);
    const idx = y * 12 + (m - 1) + n;
    return `${Math.floor(idx / 12)}-${pad2((idx % 12) + 1)}`;
}

/** A whole number of rupees from a form value, or null (blank, not whole, ≤ 0 or too big). */
export function wholeRupees(/** @type {*} */ value) {
    const s = String(value ?? '').trim();
    if (!/^\d+$/.test(s)) return null;
    const n = Number(s);
    return n > 0 && n <= MAX_AMOUNT ? n : null;
}

/** Pay steps sorted by month, amounts as numbers. @param {*} pays @returns {PayStep[]} */
function steps(pays) {
    return (Array.isArray(pays) ? pays : [])
        .filter(p => p && isMonthKey(p.from))
        .map(p => ({ from: p.from, amount: Math.max(0, Number(p.amount) || 0) }))
        .sort((a, b) => a.from.localeCompare(b.from));
}

/**
 * WP-1: the monthly pay for `month`: the amount of the last pay step starting on or before it;
 * 0 before the start month (and from a step of 0: the worker left).
 * @param {Worker} worker
 * @param {string} month
 */
export function payFor(worker, month) {
    if (!worker || !isMonthKey(month) || month < worker.startMonth) return 0;
    let amount = 0;
    for (const p of steps(worker.pays)) if (p.from <= month) amount = p.amount;
    return amount;
}

/**
 * New pay steps: `amount` from `from` on (later steps are replaced). From the start month or
 * earlier, it is the pay from the start. amount 0 = left from that month.
 * @param {PayStep[]} pays
 * @param {string} startMonth
 * @param {string} from
 * @param {number} amount
 * @returns {PayStep[]}
 */
export function withPay(pays, startMonth, from, amount) {
    const at = from <= startMonth ? startMonth : from;
    return [...steps(pays).filter(p => p.from < at), { from: at, amount }];
}

/**
 * Pay steps for a new start month: the pay in effect then becomes the first step.
 * @param {PayStep[]} pays
 * @param {string} startMonth
 * @returns {PayStep[]}
 */
export function withStart(pays, startMonth) {
    const all = steps(pays);
    const first = all.filter(p => p.from <= startMonth).pop() || all[0] || { from: startMonth, amount: 0 };
    return [{ from: startMonth, amount: first.amount }, ...all.filter(p => p.from > startMonth)];
}

/**
 * The month a worker who left stops being paid (their newest pay step is 0), else null.
 * @param {PayStep[]} pays
 */
export function leftFrom(pays) {
    const last = steps(pays).pop();
    return last && last.amount === 0 ? last.from : null;
}

/** The newest pay above 0, or 0. @param {PayStep[]} pays */
export const lastPay = (pays) => steps(pays).filter(p => p.amount > 0).map(p => p.amount).pop() || 0;

/**
 * The monthly pay before the member left: the newest pay above 0, passing over a last month paid
 * only in part (a one-month step lower than the pay before it, right before the step of 0; WP-13).
 * @param {PayStep[]} pays
 */
export function payBeforeLeaving(pays) {
    const all = steps(pays).filter(p => p.amount > 0);
    const last = all[all.length - 1];
    const before = all[all.length - 2];
    const stop = leftFrom(pays);
    if (last && before && stop && addMonthKey(last.from, 1) === stop && last.amount < before.amount) return before.amount;
    return last ? last.amount : 0;
}

/**
 * WP-13: the pay for `days` days of `month`: pay × days ÷ the days in that month, whole rupees
 * (half up); the full pay for the whole month or more.
 * @param {number} pay
 * @param {string} month
 * @param {number} days
 */
export function partMonthPay(pay, month, days) {
    const dim = daysInMonth(`${month}-01`);
    if (!(dim > 0) || !(days > 0)) return 0;
    return days >= dim ? pay : Math.round((pay * days) / dim);
}

/** 'YYYY-MM-DD' → [month, day of the month], or null. @param {*} day */
const splitDay = (day) => (isDayKey(day) ? /** @type {[string, number]} */ ([day.slice(0, 7), Number(day.slice(8, 10))]) : null);

/**
 * WP-13: the first pay steps of a member who started on `startDay`: from the 1st, the monthly pay;
 * later in the month, that month's days (WP-13) and the full pay from the next month.
 * @param {string} startDay 'YYYY-MM-DD'
 * @param {number} pay
 * @returns {PayStep[]}
 */
export function joinPays(startDay, pay) {
    const [month, day] = splitDay(startDay) || [String(startDay).slice(0, 7), 1];
    if (day <= 1) return [{ from: month, amount: pay }];
    return [{ from: month, amount: partMonthPay(pay, month, daysInMonth(`${month}-01`) - day + 1) }, { from: addMonthKey(month, 1), amount: pay }];
}

/**
 * WP-13: the day of the start month a member started on, as `joinPays` saved it: a start month
 * paid less than the pay step right after it is a part month of D … its last day, so D = days −
 * round(part × days ÷ full) + 1; else 1. Nothing stores the day, so Mark as left shows it to check.
 * @param {Worker} worker
 * @returns {number}
 */
export function startDayOf(worker) {
    const month = worker?.startMonth;
    if (!isMonthKey(month)) return 1;
    const part = payFor(worker, month);
    const full = monthlyPay(worker, month);
    if (!(full > part) || !hasPayFrom(worker, addMonthKey(month, 1))) return 1;
    const dim = daysInMonth(`${month}-01`);
    return Math.min(dim, Math.max(2, dim - Math.round((part * dim) / full) + 1));
}

/**
 * WP-13: pay steps of a member whose last day worked is `lastDay`: the month's days up to it
 * (the whole month on its last day), then 0. Later steps are replaced. Joined on day D after the
 * 1st of that same month (`startDay`, else `startDayOf`): only days D … L at the full monthly
 * pay (D-055; ₹30,000, 16–20 Sep → ₹5,000).
 * @param {Worker} worker
 * @param {string} lastDay 'YYYY-MM-DD'
 * @param {number} [startDay]
 * @returns {PayStep[]}
 */
export function leavePays(worker, lastDay, startDay) {
    const [month, day] = splitDay(lastDay) || [String(lastDay).slice(0, 7), 31];
    const next = addMonthKey(month, 1);
    const dim = daysInMonth(`${month}-01`);
    const from = month === worker.startMonth ? Math.min(dim, Math.max(1, Math.floor(Number(startDay ?? startDayOf(worker))) || 1)) : 1;
    if (from > 1) {
        const full = monthlyPay(worker, month);
        return withPay(withPay(worker.pays, worker.startMonth, month, partMonthPay(full, month, Math.max(0, day - from + 1))), worker.startMonth, next, 0);
    }
    if (day >= dim) return withPay(worker.pays, worker.startMonth, next, 0);
    return withPay(withPay(worker.pays, worker.startMonth, month, partMonthPay(payFor(worker, month), month, day)), worker.startMonth, next, 0);
}

/**
 * The "₹X a month" of a member's row: WP-1; in the start month, the pay from the next month when one is
 * set (a first month paid only for its days, WP-13, shows the full pay). Display only.
 * @param {Worker} worker
 * @param {string} month
 */
export function monthlyPay(worker, month) {
    const next = worker && month === worker.startMonth ? steps(worker.pays).find(p => p.from === addMonthKey(month, 1)) : null;
    return next && next.amount > 0 ? next.amount : payFor(worker, month);
}

/** A pay step starts exactly in `month`. @param {Worker} worker @param {string} month */
export const hasPayFrom = (worker, month) => steps(worker?.pays).some(p => p.from === month);

/**
 * The oldest month whose pay is still owed, paying the oldest month first (WP-14, as Month by
 * month shows it); null when nothing is owed. Its age colours "due" and "part-paid".
 * @param {MonthRow[]} months
 * @returns {?string}
 */
export function owedSince(months) {
    return allocateOldestFirst(months).rows.find(r => r.left > 0)?.month || null;
}

/**
 * The member's state for the last month of `months` (the list row's tag and the page's counts),
 * by the same oldest-first allocation as Month by month (WP-14), so the row and the table agree:
 * paid when nothing is left; part-paid ("X of Y") when only that month is partly unpaid; due
 * (Y = everything still owed) otherwise; no state when nothing was owed. Display only: the
 * ledger (WP-2 … WP-13) and every total are unchanged.
 * @param {MonthRow[]} months
 * @returns {{state: ?string, owed: number, covered: number, since: ?string}}
 */
export function monthView(months) {
    const { rows } = allocateOldestFirst(months);
    const last = rows[rows.length - 1];
    const since = rows.find(r => r.left > 0)?.month || null;
    const left = rows.reduce((s, r) => s + r.left, 0);
    if (!last) return { state: null, owed: 0, covered: 0, since };
    if (left === 0) return last.pay > 0 ? { state: 'paid', owed: last.pay, covered: last.pay, since } : { state: null, owed: 0, covered: 0, since };
    if (since === last.month && last.allocated > 0) return { state: 'part', owed: last.pay, covered: last.allocated, since };
    return { state: 'due', owed: left, covered: 0, since };
}

/** @param {Worker} worker @returns {PayEntry[]} */
const entriesOf = (worker) => (Array.isArray(worker?.entries) ? worker.entries : [])
    .filter(e => e && isMonthKey(e.month) && Number(e.amount) > 0);

/**
 * What a balance (WP-5) means: still to pay (> 0) or an advance carried to the next month (< 0).
 * @param {number} balance
 */
export const balanceParts = (balance) => ({ left: Math.max(0, balance), advance: Math.max(0, -balance) });

/**
 * WP-2 … WP-6, month by month from the start month (or an earlier entry) to `upto`:
 * pay (WP-1), paid = Σ entries for the month (WP-2), opening = the month before's closing (WP-3:
 * > 0 still owed from before, < 0 an advance carried in), recovered = the part of the pay covered
 * by that advance (WP-4), closing = opening + pay − paid (WP-5: > 0 still to pay, < 0 advance
 * carried to the next month), and the month's state (WP-6). Entries after `upto` are not counted.
 * @param {Worker} worker
 * @param {string} upto 'YYYY-MM'
 * @returns {{months: MonthRow[], balance: number}}
 */
export function workerLedger(worker, upto) {
    const entries = entriesOf(worker);
    const first = [worker?.startMonth, ...entries.map(e => e.month)].filter(isMonthKey).sort()[0];
    /** @type {MonthRow[]} */
    const months = [];
    if (!first || !isMonthKey(upto)) return { months, balance: 0 };
    const paidBy = new Map();
    for (const e of entries) paidBy.set(e.month, (paidBy.get(e.month) || 0) + Number(e.amount));
    let opening = 0;
    for (let m = first; m <= upto; m = addMonthKey(m, 1)) {
        const pay = payFor(worker, m);
        const paid = paidBy.get(m) || 0;
        const recovered = Math.min(pay, Math.max(0, -opening));
        const closing = opening + pay - paid;
        months.push({ month: m, pay, paid, opening, recovered, closing, ...monthState(pay, opening, closing) });
        opening = closing;
    }
    return { months, balance: opening };
}

/**
 * WP-14, for the Month by month table only (display; WP-2 … WP-10 and every total are unchanged):
 * all that was paid, in the order of the months it was recorded for, settles the oldest unpaid
 * month first. Each month gets the part that applies to it (`allocated`), `from` lists the other
 * months that part was recorded in (a later pay clearing an older month, or an advance carried
 * forward), `left` is what stays unpaid, and what is paid beyond every month up to the last is
 * the advance. Σ left − advance = the ledger's balance (WP-5).
 * @param {{month: string, pay: number, paid: number}[]} months the ledger's rows, oldest first
 * @returns {{rows: {month: string, pay: number, allocated: number, left: number, from: {month: string, amount: number}[], state: ?string}[], advance: number}}
 */
export function allocateOldestFirst(months) {
    const pool = (months || []).filter(r => r.paid > 0).map(r => ({ month: r.month, amount: r.paid }));
    let at = 0;
    const rows = (months || []).map((r) => {
        let need = Math.max(0, r.pay);
        /** @type {Map<string, number>} */
        const by = new Map();
        while (need > 0 && at < pool.length) {
            const take = Math.min(need, pool[at].amount);
            by.set(pool[at].month, (by.get(pool[at].month) || 0) + take);
            pool[at].amount -= take;
            need -= take;
            if (pool[at].amount <= 0) at++;
        }
        const allocated = Math.max(0, r.pay) - need;
        const from = [...by].filter(([m]) => m !== r.month).map(([month, amount]) => ({ month, amount }));
        const state = r.pay > 0 ? (need === 0 ? 'paid' : allocated > 0 ? 'part' : 'due') : null;
        return { month: r.month, pay: r.pay, allocated, left: need, from, state };
    });
    const advance = pool.slice(at).reduce((s, p) => s + p.amount, 0);
    return { rows, advance };
}

/**
 * WP-6: paid (nothing left: closing ≤ 0), part-paid (X of Y) or due (Y). Y = owed = the month's
 * pay + what was still owed from before; X = covered = Y − closing (paid this month plus advance
 * recovered). No state when nothing is owed for the month (Y = 0).
 * @param {number} pay
 * @param {number} opening
 * @param {number} closing
 * @returns {{state: ?string, owed: number, covered: number}}
 */
export function monthState(pay, opening, closing) {
    const owed = pay + Math.max(0, opening);
    if (owed <= 0) return { state: null, owed: 0, covered: 0 };
    if (closing <= 0) return { state: 'paid', owed, covered: owed };
    const covered = owed - closing;
    return { state: covered > 0 ? 'part' : 'due', owed, covered };
}

/**
 * Page summary for `month` (WP-7 … WP-10) and each worker's row for it.
 * WP-7 pay this month = Σ WP-1 of every worker; WP-8 paid out this month = Σ every entry whose
 * `date` is in the month, whatever month it pays (money out, as OD-07); WP-9 still to pay =
 * Σ positive balances (WP-5) at the end of the month; WP-10 advances carried = Σ negative ones. Each row's
 * `view` (its tag) and the counts are by monthView (WP-14, display only).
 * @param {Worker[]} workers
 * @param {string} month
 */
export function paySummary(workers, month) {
    let pay = 0;
    let paidOut = 0;
    let toPay = 0;
    let advances = 0;
    const counts = { paid: 0, part: 0, due: 0 };
    const rows = (workers || []).map((w) => {
        const { months, balance } = workerLedger(w, month);
        const row = months.length && months[months.length - 1].month === month ? months[months.length - 1] : null;
        pay += row ? row.pay : 0;
        for (const e of entriesOf(w)) if (String(e.date || '').slice(0, 7) === month) paidOut += Number(e.amount);
        if (balance > 0) toPay += balance;
        else advances -= balance;
        const view = monthView(months);
        if (view.state) counts[/** @type {'paid'|'part'|'due'} */ (view.state)]++;
        return { worker: w, row, balance, months, view };
    });
    return { pay, paidOut, toPay, advances, counts, rows };
}

/**
 * WP-11: salaries due for `month` (Today). A month's pay counts as due from the 1st of that month,
 * as rent does: the workers whose balance at the end of the month (WP-5) is above 0, and Σ of those
 * balances (= WP-9 of the month).
 * @param {Worker[]} workers
 * @param {string} month
 * @returns {{count: number, due: number}}
 */
export function payDue(workers, month) {
    let count = 0;
    let due = 0;
    for (const w of workers || []) {
        const { balance } = workerLedger(w, month);
        if (balance > 0) { count++; due += balance; }
    }
    return { count, due };
}

/**
 * WP-11 for `month` and the `n - 1` months after it, kept for Today. No entry can be for a later
 * month than the current one, so these hold until something new is recorded.
 * @param {Worker[]} workers
 * @param {string} month
 * @param {number} [n]
 * @returns {Record<string, {count: number, due: number}>}
 */
export function payDueMonths(workers, month, n = 3) {
    /** @type {Record<string, {count: number, due: number}>} */
    const out = {};
    for (let i = 0; i < n; i++) out[addMonthKey(month, i)] = payDue(workers, addMonthKey(month, i));
    return out;
}

/**
 * A new entry from the form, or the i18n key of what is wrong.
 * @param {{amount: *, month: string, date: string, kind: string, mode: string, note?: string}} f
 * @param {string} thisMonth
 * @param {string} [today] 'YYYY-MM-DD': no later date
 * @returns {{entry?: Omit<PayEntry, 'id'>, error?: string}}
 */
export function checkEntry(f, thisMonth, today = '') {
    const amount = wholeRupees(f.amount);
    if (amount === null) return { error: 'msg.workers.bad_amount' };
    if (!isMonthKey(f.month) || f.month > thisMonth) return { error: 'msg.workers.bad_month' };
    if (!isDayKey(f.date) || f.date.slice(0, 7) > thisMonth || (today && f.date > today)) return { error: 'msg.workers.bad_date' };
    const kind = ENTRY_KINDS.includes(f.kind) ? f.kind : 'pay';
    // Cash or online is always picked: only cash moves the drawer (WP-12)
    if (!ENTRY_MODES.includes(f.mode)) return { error: 'msg.workers.choose_mode' };
    const mode = f.mode;
    const note = String(f.note || '').trim().slice(0, MAX_NOTE);
    return { entry: { month: f.month, date: f.date, amount, kind, mode, ...(note ? { note } : {}) } };
}

/**
 * A worker from the form, or the i18n key of what is wrong.
 * @param {{name: string, pay: *, startMonth: string}} f
 * @param {string} thisMonth
 * @returns {{worker?: {name: string, startMonth: string, pay: number}, error?: string}}
 */
export function checkWorker(f, thisMonth) {
    const name = String(f.name || '').trim().slice(0, MAX_NAME);
    if (!name) return { error: 'msg.workers.need_name' };
    const pay = wholeRupees(f.pay);
    if (pay === null) return { error: 'msg.workers.bad_pay' };
    if (!isMonthKey(f.startMonth) || f.startMonth > addMonthKey(thisMonth, 1)) return { error: 'msg.workers.bad_month' };
    return { worker: { name, startMonth: f.startMonth, pay } };
}
