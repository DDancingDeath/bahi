// @ts-check
/**
 * @fileoverview Cash-gap checks (#558 PR 1, ASK-8): why a closed cash day's count differs
 * from the expected cash. Plain checks over the data already on the phone, no AI and no
 * reads: they rank the bills that could explain the difference (each with what the
 * difference would become if it were the cause), pick the combination that explains it
 * best (`explainGap`) and list side findings that don't move the drawer.
 *
 * Every rupee here comes from the app's own functions (readPayment, BF-SPLIT, drawerDay,
 * the Day report's checks in detectAnomalies); nothing is guessed. A later AI agent (#558
 * PR 2) may only call these and explain them, never compute money itself.
 *
 * Pure: no DOM, no AppState, no Firestore, no clock. Spec: docs/calculations.md ASK-8.
 * @module utils/cash-gap
 */

import { detectAnomalies, billTime } from './anomalies.js';
import { activeExpenses, activityBills, billIgnoredDiff, billTotal, isActiveBill, isOnlineExpense, isOpeningBalance, isPersonalExpense, outstandingDue, readPayment, round2, toMoney } from './money.js';
import { validatePaymentSplit } from './calc/billing.js';
import { billDayTime, dayBounds, drawerDay, WARN_FROM } from './calc/cash.js';
import { isNotCounted, sessionTotals } from './cash-session.js';
import { parseAnyBillDate, toJsDate } from './dates.js';

/** A difference under this many rupees is normal counting / rounding: no causes are offered (C8 "ok" band). */
export const GAP_NORMAL_BELOW = WARN_FROM;
/** A cancelled bill counts as entered again when an active bill of the same kind is within this time of it… */
export const COPY_WINDOW_MS = 3 * 60 * 60 * 1000;
/** …and its total is within this many rupees, or COPY_MARGIN_SHARE of the cancelled total when larger. */
export const COPY_MARGIN = 1;
export const COPY_MARGIN_SHARE = 0.005;
/** explainGap tries every combination of at most this many of the best-ranked causes (2^12 sums). */
export const EXPLAIN_MAX = 12;
/** Live expected cash that moved by less than this since the close is not a cause. */
const CHANGED_MIN = 1;

/** Bill kinds, as in detectAnomalies and History (`history.viewBill(…, kind)`). */
const KINDS = /** @type {const} */ (['purchase', 'retail', 'wholesale']);
/** Words in an expense's type, person or remarks that say it paid a due. */
const DUE_WORDS = /(^|[^a-z])(due|dues|baaki|baki|bakaya|baqaya|udhaar|udhar|udhari)([^a-z]|$)|बाकी|बाक़ी|बकाया|उधार/i;

/**
 * Which way a bill's cash moves the drawer: a purchase pays cash out (−1), a sale takes it in (+1).
 * @param {string} kind
 * @returns {number}
 */
const drawerSign = (kind) => (kind === 'purchase' ? -1 : 1);

/**
 * @typedef {Object} GapCause
 * @property {string} id - `<check>:<kind>:<billId>` (or `changed:day`)
 * @property {'split'|'cancelled'|'duplicate'|'changed'} check
 * @property {?string} billType - purchase | retail | wholesale; null for `changed`
 * @property {?string} billId
 * @property {?string} billNumber
 * @property {number} total - the bill total (BILL-TOTAL); for `changed` the live expected cash
 * @property {number} cash - cash recorded on the bill; for `changed` the expected cash saved at the close
 * @property {number} amount - |effect|
 * @property {number} effect - how much the expected cash would change if this were the cause
 * @property {number} after - the difference (counted − expected) it would leave: difference − effect
 * @property {number} at - when the bill was entered (ms), 0 when not known
 */

/**
 * The bill a Day report anomaly is about, from the loaded lists.
 * @param {Object<string, Array<Rec>>} byKind
 * @param {Rec} a
 * @returns {?Rec}
 */
function anomalyBill(byKind, a) {
    if (a.refKind !== 'bill' || !KINDS.includes(a.billType)) return null;
    return (byKind[a.billType] || []).find(b => String(b.id) === String(a.refId)) || null;
}

/**
 * @param {string} check
 * @param {string} kind
 * @param {Rec} bill
 * @param {number} effect
 * @param {number} diff
 * @returns {GapCause}
 */
function billCause(check, kind, bill, effect, diff) {
    const at = billTime(bill);
    return {
        id: `${check}:${kind}:${bill.id}`,
        check: /** @type {*} */ (check),
        billType: kind,
        billId: String(bill.id),
        billNumber: bill.billNumber ? String(bill.billNumber) : null,
        total: billTotal(bill),
        cash: readPayment(bill).cash,
        amount: round2(Math.abs(effect)),
        effect: round2(effect),
        after: round2(diff - effect),
        at: Number.isFinite(at) ? at : 0
    };
}

/**
 * Cancelled (voided, #75) bills of the day that were not entered again: no active bill of the same
 * kind with about the same total (COPY_MARGIN) within COPY_WINDOW_MS of it. Each active bill is the
 * copy of at most one cancelled bill, the nearest in time. A cancelled bill with a copy is a correct
 * cancel and is never offered; one without cash on it can't move the drawer.
 * @param {Object<string, Array<Rec>>} active - the day's active bills by kind
 * @param {Object<string, Array<Rec>>} cancelled - the day's cancelled bills by kind
 * @returns {Array<{kind: string, bill: Rec}>}
 */
export function cancelledNotReentered(active, cancelled) {
    /** @type {Array<{kind: string, bill: Rec}>} */
    const out = [];
    KINDS.forEach(kind => {
        const used = new Set();
        const pool = (active[kind] || []).map(b => ({ b, at: billTime(b), total: billTotal(b) }));
        (cancelled[kind] || [])
            .map(bill => ({ bill, at: billTime(bill), total: billTotal(bill) }))
            .sort((x, y) => x.at - y.at)
            .forEach(({ bill, at, total }) => {
                const margin = Math.max(COPY_MARGIN, total * COPY_MARGIN_SHARE);
                let best = null;
                let bestGap = Infinity;
                pool.forEach((c, i) => {
                    if (used.has(i) || Math.abs(c.total - total) > margin) return;
                    const gap = Math.abs(c.at - at);
                    if (gap <= COPY_WINDOW_MS && gap < bestGap) { best = i; bestGap = gap; }
                });
                if (best !== null) used.add(best);
                else if (readPayment(bill).cash > 0) out.push({ kind, bill });
            });
    });
    return out;
}

/**
 * Business cash expenses of the day that look like paying a due on a bill (#558): the amount equals
 * an open purchase due (within ₹1), or the type, person or remarks say "due" / "baaki" / "udhaar".
 * The drawer is right (the cash did leave), but the bill still shows the due, so the party may be
 * paid twice. They never explain a difference.
 * @param {Array<Rec>} expenses - the day's active expenses
 * @param {Array<Rec>} purchases - every loaded purchase bill (any day)
 * @param {number} dayEnd - end of the day (ms, exclusive)
 * @returns {Array<{expenseId: string, amount: number, name: string, billType: ?string, billId: ?string, billNumber: ?string, due: number}>}
 */
export function expensesLikeDuePayments(expenses, purchases, dayEnd) {
    const open = /** @type {Array<Rec>} */ (activityBills(purchases))
        .filter(b => b && billDayTime(b) < dayEnd && outstandingDue(b) > 0)
        .map(b => ({ b, due: outstandingDue(b), at: billTime(b) }));
    /** @type {Set<string>} */
    const usedBills = new Set();
    return expenses
        .filter(e => e && e.id != null && !isPersonalExpense(e) && !isOnlineExpense(e) && (toMoney(e.amount) || 0) > 0)
        .flatMap(e => {
            const amount = round2(toMoney(e.amount) || 0);
            const name = String(e.personName || e.type || '').trim();
            const bill = open
                .filter(o => !usedBills.has(String(o.b.id)) && Math.abs(o.due - amount) <= COPY_MARGIN)
                .sort((x, y) => y.at - x.at)[0];
            const said = DUE_WORDS.test([e.type, e.personName, e.remarks].map(v => String(v || '')).join(' '));
            if (!bill && !said) return [];
            if (bill) usedBills.add(String(bill.b.id));
            return [{
                expenseId: String(e.id), amount, name,
                billType: bill ? 'purchase' : null,
                billId: bill ? String(bill.b.id) : null,
                billNumber: bill?.b.billNumber ? String(bill.b.billNumber) : null,
                due: bill ? round2(bill.due) : 0
            }];
        });
}

/**
 * Rank causes: those that move the difference towards zero first, by what they would leave
 * (|after|, smallest first); then the rest, biggest first. Ties keep the entry time order.
 * @param {Array<GapCause>} causes
 * @param {number} diff
 * @returns {Array<GapCause>}
 */
export function rankCauses(causes, diff) {
    const helps = (/** @type {GapCause} */ c) => Math.abs(c.after) < Math.abs(diff);
    return [...causes].sort((a, b) => {
        const ha = helps(a);
        const hb = helps(b);
        if (ha !== hb) return ha ? -1 : 1;
        if (ha) return Math.abs(a.after) - Math.abs(b.after) || a.at - b.at;
        return b.amount - a.amount || a.at - b.at;
    });
}

/**
 * The combination of causes whose effects together leave the smallest difference (counted −
 * expected − Σ effect), over every subset of the first EXPLAIN_MAX causes (already ranked). Ties
 * go to fewer causes, then to the better-ranked ones. Null when no combination makes the
 * difference smaller than it is.
 * @param {number} target - the difference, counted − expected
 * @param {Array<{id: string, effect: number}>} candidates - ranked best first
 * @returns {?{ids: string[], effect: number, after: number}}
 */
export function explainGap(target, candidates) {
    const list = (candidates || []).slice(0, EXPLAIN_MAX);
    const diff = round2(Number(target) || 0);
    /** @type {?{mask: number, size: number, after: number}} */
    let best = null;
    for (let mask = 1; mask < (1 << list.length); mask++) {
        let sum = 0;
        let size = 0;
        for (let i = 0; i < list.length; i++) {
            if (mask & (1 << i)) { sum += Number(list[i].effect) || 0; size++; }
        }
        const after = round2(diff - sum);
        const better = !best || Math.abs(after) < Math.abs(best.after)
            || (Math.abs(after) === Math.abs(best.after) && (size < best.size || (size === best.size && lowerRanks(mask, best.mask))));
        if (better) best = { mask, size, after };
    }
    if (!best || Math.abs(best.after) >= Math.abs(diff)) return null;
    const picked = list.filter((_, i) => best && (best.mask & (1 << i)));
    return { ids: picked.map(c => c.id), effect: round2(diff - best.after), after: best.after };
}

/**
 * Whether subset `a` uses better-ranked causes than `b` (same size): compares the sorted ranks.
 * @param {number} a
 * @param {number} b
 * @returns {boolean}
 */
function lowerRanks(a, b) {
    for (let i = 0; i < 31; i++) {
        const ia = (a >> i) & 1;
        const ib = (b >> i) & 1;
        if (ia !== ib) return ia === 1;
    }
    return false;
}

/**
 * Investigate one cash day (ASK-8): the gap, the ranked causes with what each would leave, the
 * best combination and the side findings.
 * @param {Object} src
 * @param {string} src.date - the cash day, YYYY-MM-DD (local)
 * @param {?Rec} src.session - that day's cash session (sessionForDate)
 * @param {{purchase?: Rec[], retail?: Rec[], wholesale?: Rec[]}} [src.bills] - loaded bills (every day; cancelled ones are dropped here)
 * @param {{purchase?: Rec[], retail?: Rec[], wholesale?: Rec[]}} [src.voided] - loaded cancelled bills (FirebaseService.voidedBills)
 * @param {Rec[]} [src.expenses] - loaded expenses
 * @param {Rec} [src.thresholds] - settings/app checkThresholds (the Day report's)
 * @param {Rec[]} [src.catalogue] - items, for the Day report's checks
 * @returns {Rec} `status`: no-session | open | not-counted | normal | gap
 */
export function investigateCashGap({ date, session, bills = {}, voided = {}, expenses = [], thresholds = {}, catalogue = [] }) {
    if (!session) return { status: 'no-session', date };
    if (!session.signedOut) return { status: 'open', date };
    if (isNotCounted(session)) return { status: 'not-counted', date };
    const expected = round2(toMoney(session.expectedBalance) || 0);
    const counted = round2(toMoney(session.closingBalance) || 0);
    const difference = round2(toMoney(session.difference) ?? (counted - expected));
    const base = { date, expected, counted, difference };
    if (Math.abs(difference) < GAP_NORMAL_BELOW) return { status: 'normal', ...base, causes: [], best: null, side: [] };

    const { from, to } = dayBounds(date);
    const inDay = (/** @type {?Rec} */ b) => {
        const t = billDayTime(b);
        return t >= from && t < to;
    };
    /** @type {Object<string, Array<Rec>>} */
    const all = {};
    /** @type {Object<string, Array<Rec>>} */
    const day = {};
    /** @type {Object<string, Array<Rec>>} */
    const cancelled = {};
    // A bill cancelled after the close was still in the saved expected cash: the "changed" check covers it
    const closedAt = toJsDate(session.signOutTime)?.getTime() ?? NaN;
    const cancelledBeforeClose = (/** @type {Rec} */ b) => {
        const at = toJsDate(b.voidedAt)?.getTime() ?? NaN;
        return !Number.isFinite(closedAt) || !Number.isFinite(at) || at <= closedAt;
    };
    KINDS.forEach(kind => {
        all[kind] = /** @type {Array<Rec>} */ (activityBills(bills[kind])).filter(b => b && b.id != null);
        day[kind] = all[kind].filter(inDay);
        cancelled[kind] = (voided[kind] || []).filter(b => b && b.id != null && b.voided === true && inDay(b) && cancelledBeforeClose(b));
    });

    /** @type {Map<string, GapCause>} */
    const causes = new Map();
    const add = (/** @type {GapCause} */ c) => { if (c.amount > 0 && !causes.has(c.id)) causes.set(c.id, c); };

    // The Day report's own checks on the day's bills: a split that doesn't add up, a bill saved twice
    const flags = detectAnomalies({ bills: all, thresholds, catalogue, from, to });
    flags.forEach(a => {
        const bill = anomalyBill(day, a);
        if (!bill) return;
        const kind = String(a.billType);
        if (a.type === 'payment-split' || a.type === 'payment-none') {
            const pay = readPayment(bill);
            const writtenOff = (toMoney(bill.payment?.writtenOff) || 0) + (toMoney(bill.payment?.adjusted) || 0);
            const unassigned = validatePaymentSplit(billTotal(bill), { cash: pay.cash, online: pay.online, due: round2(pay.due + writtenOff + billIgnoredDiff(bill)) }).difference;
            add(billCause('split', kind, bill, drawerSign(kind) * unassigned, difference));
        } else if (a.type === 'duplicate') {
            add(billCause('duplicate', kind, bill, -drawerSign(kind) * readPayment(bill).cash, difference));
        }
    });

    cancelledNotReentered(day, cancelled).forEach(({ kind, bill }) => {
        add(billCause('cancelled', kind, bill, drawerSign(kind) * readPayment(bill).cash, difference));
    });

    // Bills or expenses of the day added, changed or cancelled after the close move the live expected cash
    const dayExpenses = activeExpenses(expenses).filter(e => {
        const t = parseAnyBillDate(e.date)?.getTime() ?? NaN;
        return t >= from && t < to;
    });
    // SAMPLE bills go in as well: drawerDay leaves them out and, through them, their payments' session legs
    /** @type {Object<string, Array<Rec>>} */
    const drawerBills = {};
    // A due added on Dues (D-107) stays: its cash is in the drawer (C11); only the old app's balances are left out
    KINDS.forEach(kind => { drawerBills[kind] = (bills[kind] || []).filter(b => b && b.id != null && isActiveBill(b) && !isOpeningBalance(b)); });
    const live = sessionTotals(session, drawerDay({ date, bills: drawerBills, expenses, session, personalReadable: true })).expected;
    const moved = round2(live - expected);
    if (Math.abs(moved) >= CHANGED_MIN) {
        causes.set('changed:day', {
            id: 'changed:day', check: 'changed', billType: null, billId: null, billNumber: null,
            total: live, cash: expected, amount: Math.abs(moved), effect: moved, after: round2(difference - moved), at: 0
        });
    }

    const ranked = rankCauses([...causes.values()], difference);
    return {
        status: 'gap', ...base,
        causes: ranked,
        best: explainGap(difference, ranked),
        side: expensesLikeDuePayments(dayExpenses, bills.purchase || [], to)
    };
}
