// @ts-check
/**
 * @fileoverview Dues added by hand on Dues (D-107, docs/calculations.md DUE-ADD*): an advance given to
 * a supplier, money someone took from the shop, money the shop owes someone, a balance carried over.
 *
 * Each one is a bill-shaped record, like the old app's opening records: no lines, `total` = its amount,
 * `payment.due` = what is still open, and `addedDue` = {mode, note}. "They owe us" is stored with the
 * retail sales (it is money to receive: Dues › Sales), "We owe them" with the purchases (Dues ›
 * Purchases). So Dues, aging, reminders, statements, Record payment, Mark as cleared and Write off
 * work on it as on any open bill. It is a balance (isOpeningRecord): it is never a sale, a purchase,
 * profit, stock or a bill count. The money it moved (Cash / Online; "No money moved" moves none)
 * counts on its own day: out of the drawer or the bank for "They owe us", in for "We owe them"
 * (DUE-ADD-MONEY). An advance is adjusted on the supplier's next purchase bill (DUE-ADJUST): a
 * `payments[]` entry of kind 'adjust' on both records (no cash, no online), with `payment.adjusted`.
 * Pure: no DOM, no Firestore.
 * @module utils/added-dues
 */

import { activeBills, billTotal, countsInFigures, isActiveBill, isAddedDue, outstandingDue, readPayment, round2, toMoney } from './money.js';
import { billDayTime } from './dates.js';
import { partyNameKey } from './parties.js';
import { allocateOldestFirst, entryAmount } from './calc/billing.js';

export { isAddedDue };

/** How the money moved when the due was added. */
export const ADDED_DUE_MODES = Object.freeze(['cash', 'online', 'none']);
/** Longest note (the rules allow the same). */
export const ADDED_DUE_NOTE_MAX = 200;
/** Largest amount one added due may have (whole rupees), as a typing guard. */
export const ADDED_DUE_MAX = 10000000;

/**
 * Which way the due goes: 'theyOwe' (stored with the sales: they owe the shop) or 'weOwe' (with the purchases).
 * @param {?Rec|undefined} bill
 * @returns {'theyOwe'|'weOwe'}
 */
export function addedDueDirection(bill) {
    return bill?.isPurchase === true || bill?.type === 'purchase' ? 'weOwe' : 'theyOwe';
}

/** Collection key of each direction. */
export const ADDED_DUE_COLLECTION = Object.freeze({ theyOwe: 'retailSales', weOwe: 'purchases' });
/** Bill type (Dues' transactionType) of each direction. */
export const ADDED_DUE_TYPE = Object.freeze({ theyOwe: 'retail', weOwe: 'purchase' });

/**
 * How the money moved: 'cash', 'online' or 'none'.
 * @param {?Rec|undefined} bill
 * @returns {'cash'|'online'|'none'}
 */
export function addedDueMode(bill) {
    const m = bill?.addedDue?.mode;
    return m === 'cash' || m === 'online' ? m : 'none';
}

/**
 * The note saved with an added due ('' when none).
 * @param {?Rec|undefined} bill
 * @returns {string}
 */
export function addedDueNote(bill) {
    return String(bill?.addedDue?.note || '').trim();
}

/**
 * DUE-ADD: the form's fields checked. Amount: whole rupees (MONEY-ROUND), more than 0.
 * @param {{party?: string, dir?: string, amount?: *, mode?: string, note?: string}} form
 * @returns {{ok: true, amount: number}|{ok: false, field: 'party'|'dir'|'amount'|'mode'|'note', key: string}}
 */
export function validateAddedDue({ party = '', dir = '', amount = '', mode = '', note = '' } = {}) {
    if (!partyNameKey(party)) return { ok: false, field: 'party', key: 'msg.dues_add.party_required' };
    if (dir !== 'theyOwe' && dir !== 'weOwe') return { ok: false, field: 'dir', key: 'msg.dues_add.dir_required' };
    const typed = String(amount ?? '').replace(/[,\s₹]/g, '');
    const value = entryAmount(typed);
    if (!typed || !Number.isFinite(Number(typed)) || !(value > 0)) return { ok: false, field: 'amount', key: 'msg.common.enter_valid_amount' };
    if (value > ADDED_DUE_MAX) return { ok: false, field: 'amount', key: 'msg.dues_add.amount_too_big' };
    if (!ADDED_DUE_MODES.includes(mode)) return { ok: false, field: 'mode', key: 'msg.dues_add.mode_required' };
    if (String(note || '').length > ADDED_DUE_NOTE_MAX) return { ok: false, field: 'note', key: 'msg.dues_add.note_too_long' };
    return { ok: true, amount: value };
}

/**
 * DUE-ADD: the record a new added due is saved as (the repository adds createdAt and clientVersion). No `enteredAt`:
 * the rules' bill-time checks that read it cost more than the rules' expression budget allows on top of the record's
 * own checks; its day is checked by the app as a bill's (validateBillDay, allowBackdatedCash).
 * @param {{id: string, party: string, phone?: string, dir: 'theyOwe'|'weOwe', amount: number, mode: string, note?: string,
 *   at: Date, userId: string, userName: string}} f
 * @returns {Rec}
 */
export function addedDueRecord({ id, party, phone = '', dir, amount, mode, note = '', at, userId, userName }) {
    const purchase = dir === 'weOwe';
    const value = round2(amount);
    /** @type {Rec} */
    const record = {
        id,
        billNumber: '',
        customerName: String(party).trim().replace(/\s+/g, ' '),
        type: purchase ? 'purchase' : 'retail',
        isPurchase: purchase,
        items: [],
        total: value,
        cashPayment: 0,
        onlinePayment: 0,
        payment: { cash: 0, online: 0, due: value, total: 0 },
        date: at.toISOString(),
        timestamp: at.getTime(),
        userId,
        userName,
        createdByName: userName,
        addedDue: { mode: ADDED_DUE_MODES.includes(mode) ? mode : 'none', note: String(note || '').trim().slice(0, ADDED_DUE_NOTE_MAX) }
    };
    const tel = String(phone || '').trim();
    if (tel) record.customerPhone = tel;
    return record;
}

/** The fields a new added due is known by: a stored record with the same values is that due (sameAddedDue). */
const ADDED_DUE_KEY_FIELDS = Object.freeze(['customerName', 'customerPhone', 'type', 'isPurchase', 'total', 'timestamp', 'userId']);

/**
 * DUE-ADD: whether a record stored under a new added due's id is that same due (a retry whose first try
 * landed): same party, direction, amount, time, writer, how the money moved and note. Anything else under
 * that id is not reported as this due saved.
 * @param {?Rec|undefined} stored the server's record
 * @param {?Rec|undefined} record addedDueRecord() sent
 * @returns {boolean}
 */
export function sameAddedDue(stored, record) {
    if (!isAddedDue(stored) || !isAddedDue(record) || !isActiveBill(stored)) return false;
    const norm = (/** @type {*} */ v) => (v === undefined || v === null ? '' : v);
    if (ADDED_DUE_KEY_FIELDS.some(k => norm(/** @type {Rec} */ (stored)[k]) !== norm(/** @type {Rec} */ (record)[k]))) return false;
    return addedDueMode(stored) === addedDueMode(record) && addedDueNote(stored) === addedDueNote(record);
}

/**
 * DUE-ADD: a record under a new added due's id that is that due, saved and then changed or deleted since (its first
 * try landed unseen, then someone edited or deleted it on Dues): the same party, direction, writer and way the money
 * moved (what can't change), and edited (editCount) or deleted. Never a second due to save.
 * @param {?Rec|undefined} stored the server's record
 * @param {?Rec|undefined} record addedDueRecord() sent
 * @returns {boolean}
 */
export function addedDueChangedSince(stored, record) {
    if (!isAddedDue(stored) || !isAddedDue(record)) return false;
    const fixed = ['customerName', 'type', 'isPurchase', 'userId'];
    if (fixed.some(k => /** @type {Rec} */ (stored)[k] !== /** @type {Rec} */ (record)[k]) || addedDueMode(stored) !== addedDueMode(record)) return false;
    return Number(/** @type {Rec} */ (stored).editCount) > 0 || !isActiveBill(stored);
}

/**
 * What is already settled on an added due: paid, written off or adjusted (its amount − its open due).
 * @param {?Rec|undefined} bill
 * @returns {number}
 */
export function addedDueSettled(bill) {
    return round2(Math.max(0, billTotal(bill) - Math.max(0, readPayment(bill).due)));
}

/**
 * DUE-ADD-EDIT: an added due's new amount, day and note. The amount may not go below what is
 * already settled on it (payments, write-off, adjustment); its open due becomes amount − settled.
 * @param {Rec} bill the record as saved
 * @param {{amount: number, at: Date, note: string}} change
 * @returns {{ok: true, record: Rec}|{ok: false, key: string, settled: number}}
 */
export function addedDueEdit(bill, { amount, at, note }) {
    const settled = addedDueSettled(bill);
    const value = round2(amount);
    if (value < settled - 0.005) return { ok: false, key: 'msg.dues_add.below_settled', settled };
    const due = round2(value - settled);
    const record = {
        ...bill,
        total: value,
        payment: { ...(bill.payment && typeof bill.payment === 'object' ? bill.payment : {}), due },
        date: at.toISOString(),
        timestamp: at.getTime(),
        addedDue: { ...(bill.addedDue || {}), mode: addedDueMode(bill), note: String(note || '').trim().slice(0, ADDED_DUE_NOTE_MAX) }
    };
    return { ok: true, record };
}

/**
 * DUE-ADD-MONEY: the money that moved when each added due of [from, to) was added (by its BILL-TIME):
 * "They owe us" = money out (cash out of the drawer, or online out of the bank), "We owe them" =
 * money in; "No money moved" counts nowhere. The amount is the record's amount (BILL-TOTAL).
 * @param {{retail?: Rec[], wholesale?: Rec[], purchase?: Rec[]}} bills
 * @param {number} from inclusive (ms)
 * @param {number} to exclusive (ms)
 * @returns {Array<{id: string, billType: string, dir: 'theyOwe'|'weOwe', mode: 'cash'|'online'|'none', amount: number, at: number, party: string, note: string}>}
 *   every active added due of the range (also "No money moved"), oldest first
 */
export function addedDueRows(bills, from, to) {
    /** @type {ReturnType<typeof addedDueRows>} */
    const rows = [];
    [['retail', bills?.retail], ['wholesale', bills?.wholesale], ['purchase', bills?.purchase]].forEach(([billType, list]) => {
        (/** @type {Rec[]|undefined} */ (list) || []).forEach(b => {
            if (!isActiveBill(b) || !countsInFigures(b) || !isAddedDue(b)) return;
            const at = billDayTime(b);
            if (!(at >= from && at < to)) return;
            rows.push({
                id: String(b.id ?? ''), billType: /** @type {string} */ (billType), dir: addedDueDirection(b), mode: addedDueMode(b),
                amount: billTotal(b), at, party: String(b.customerName || b.supplierName || '').trim(), note: addedDueNote(b)
            });
        });
    });
    return rows.sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * DUE-ADD-MONEY totals of [from, to): cash and online out (they owe us) and in (we owe them).
 * @param {{retail?: Rec[], wholesale?: Rec[], purchase?: Rec[]}} bills
 * @param {number} from
 * @param {number} to
 * @returns {{cashOut: number, onlineOut: number, cashIn: number, onlineIn: number}}
 */
export function addedDueMoney(bills, from, to) {
    const t = { cashOut: 0, onlineOut: 0, cashIn: 0, onlineIn: 0 };
    addedDueRows(bills, from, to).forEach(r => {
        if (r.mode === 'none') return;
        const key = /** @type {keyof typeof t} */ (`${r.mode}${r.dir === 'theyOwe' ? 'Out' : 'In'}`);
        t[key] += r.amount;
    });
    /** @type {Array<keyof typeof t>} */ (Object.keys(t)).forEach(k => { t[k] = round2(t[k]); });
    return t;
}

/**
 * DUE-ADD-MONEY rows of [from, to) for Money's breakdown and by-day charts (D-107): `dueAddedIn` (we owe them:
 * the money came in) and `dueAddedOut` (they owe us: it went out), each with its bill fields, cash, online and
 * amount; "No money moved" has none.
 * @param {{retail?: Rec[], wholesale?: Rec[], purchase?: Rec[]}} bills
 * @param {number} from
 * @param {number} to
 * @returns {{dueAddedIn: Array<Rec>, dueAddedOut: Array<Rec>}}
 */
export function addedDueDetail(bills, from, to) {
    /** @type {{dueAddedIn: Array<Rec>, dueAddedOut: Array<Rec>}} */
    const out = { dueAddedIn: [], dueAddedOut: [] };
    addedDueRows(bills, from, to).forEach(r => {
        if (r.mode === 'none') return;
        const row = {
            key: `added:${r.billType}:${r.id}`, t: r.at, billId: r.id, billType: r.billType, billNo: '', party: r.party, note: r.note,
            cash: r.mode === 'cash' ? r.amount : 0, online: r.mode === 'online' ? r.amount : 0, amount: r.amount
        };
        (r.dir === 'theyOwe' ? out.dueAddedOut : out.dueAddedIn).push(row);
    });
    return out;
}

/**
 * DUE-ADJUST: a supplier's open advances (added "They owe us" dues under that name: sales records
 * with `addedDue` and a due), oldest first, and their total.
 * @param {Rec[]} saleBills retail (and wholesale) sales loaded on the phone
 * @param {string} party name typed on the purchase bill
 * @returns {{bills: Array<{bill: Rec, due: number}>, total: number}}
 */
export function partyAdvances(saleBills, party) {
    const key = partyNameKey(party);
    if (!key) return { bills: [], total: 0 };
    const list = activeBills(saleBills || [])
        .filter(b => b && countsInFigures(b) && isAddedDue(b) && addedDueDirection(b) === 'theyOwe' && partyNameKey(b.customerName) === key)
        .map(bill => ({ bill: /** @type {Rec} */ (bill), due: outstandingDue(bill) }))
        .filter(x => x.due > 0)
        .sort((a, b) => (billDayTime(a.bill) - billDayTime(b.bill)) || (String(a.bill.id) < String(b.bill.id) ? -1 : 1));
    return { bills: list, total: round2(list.reduce((s, x) => s + x.due, 0)) };
}

/**
 * DUE-ADJUST: how much of a saved purchase's due an advance settles: min(advance, the bill's due),
 * in whole rupees unless it is exactly an old due with paise; spread over the advances oldest first.
 * @param {number} purchaseDue the purchase's BILL-DUE as saved
 * @param {Array<{due: number}>} advances partyAdvances().bills
 * @returns {{amount: number, parts: number[]}}
 */
export function adjustPlan(purchaseDue, advances) {
    const total = round2((advances || []).reduce((s, a) => s + (Number(a.due) || 0), 0));
    const cap = round2(Math.min(Math.max(0, Number(purchaseDue) || 0), total));
    if (!(cap > 0)) return { amount: 0, parts: (advances || []).map(() => 0) };
    const { amounts } = allocateOldestFirst((advances || []).map(a => a.due), cap);
    const amount = round2(amounts.reduce((s, a) => s + a, 0));
    return { amount, parts: amounts };
}

/**
 * DUE-ADJUST: the fields one adjustment writes on a bill (the purchase or an advance), from the bill
 * as just read on the server: its due down by `part`, `payment.adjusted` up by it, the entry appended
 * to `payments[]` and `paidAt` = its time. Refused when `part` is more than the due + tolerance.
 * @param {Rec} fresh bill data
 * @param {number} part
 * @param {Rec} entry the payments[] entry ({id, at, kind: 'adjust', amount, cash: 0, online: 0, …})
 * @param {number} [tolerance=0.01]
 * @returns {{ok: true, update: Rec, due: number}|{ok: false, error: 'exceeds-due', due: number}}
 */
export function adjustUpdate(fresh, part, entry, tolerance = 0.01) {
    const pay = readPayment(fresh);
    const amount = round2(part);
    if (!(amount > 0) || amount > pay.due + tolerance) return { ok: false, error: 'exceeds-due', due: pay.due };
    let due = round2(pay.due - amount);
    if (due < tolerance) due = 0;
    const base = fresh.payment && typeof fresh.payment === 'object' ? fresh.payment : {};
    return {
        ok: true,
        due,
        update: {
            payment: { ...base, cash: pay.cash, online: pay.online, due, adjusted: round2((toMoney(base.adjusted) || 0) + amount) },
            payments: [...(Array.isArray(fresh.payments) ? fresh.payments : []), entry],
            paidAt: entry.at
        }
    };
}

/**
 * DUE-ADJUST: what a bill's due was settled by adjustment (payment.adjusted; 0 when none).
 * @param {?Rec|undefined} bill
 * @returns {number}
 */
export function adjustedAmount(bill) {
    return round2(Math.max(0, toMoney(bill?.payment?.adjusted) || 0));
}

/**
 * Whether a saved bill has an adjustment against an advance (its money can't be edited: D-107).
 * @param {?Rec|undefined} bill
 * @returns {boolean}
 */
export function hasAdjustment(bill) {
    return (Array.isArray(bill?.payments) ? bill.payments : []).some(e => e && e.kind === 'adjust');
}
