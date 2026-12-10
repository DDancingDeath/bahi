// @ts-check
/**
 * @fileoverview Big bill notifications (D-087): the owner's shop setting (settings/app.bigBill), whether a
 * saved bill crosses it, and the notification docs and text. Pure: no Firestore / DOM.
 * @module utils/big-bill
 */

import { formatRupees, billTotal, isActiveBill } from './money.js';

export const BIG_BILL_TYPE = 'big_bill';
/** Lowest amount the setting accepts (whole rupees); below it a save reads nothing. */
export const BIG_BILL_MIN = 1000;
export const BIG_BILL_MAX = 100000000;
/** Unset: on, ₹50,000, owners only. */
export const BIG_BILL_DEFAULT = Object.freeze({ on: true, amount: 50000, managers: false });

/** @type {Readonly<Object<string, string>>} Bill collection → History's bill type (`history.viewBill(…, type)`). */
export const BIG_BILL_KINDS = Object.freeze({ purchases: 'purchase', retailSales: 'retail', wholesaleSales: 'wholesale' });

/**
 * settings/app.bigBill as used: defaults for anything missing or out of range.
 * @param {*} raw
 * @returns {{on: boolean, amount: number, managers: boolean}}
 */
export function bigBillSettings(raw) {
    const r = raw && typeof raw === 'object' ? raw : {};
    const amount = Math.trunc(Number(r.amount));
    return {
        on: r.on === undefined ? BIG_BILL_DEFAULT.on : r.on === true,
        amount: Number.isFinite(amount) && amount >= BIG_BILL_MIN && amount <= BIG_BILL_MAX ? amount : BIG_BILL_DEFAULT.amount,
        managers: r.managers === true
    };
}

/**
 * Typed amount → whole rupees within the limits, or null.
 * @param {*} text
 * @returns {?number}
 */
export function parseBigBillAmount(text) {
    const digits = String(text ?? '').replace(/[,\s₹]/g, '');
    if (!/^\d{1,9}$/.test(digits)) return null;
    const n = Number(digits);
    return n >= BIG_BILL_MIN && n <= BIG_BILL_MAX ? n : null;
}

/**
 * Whether this save makes the bill a big bill for the first time: total at or above the amount now,
 * and not before (`prevTotal`: the stored total before an edit; null/undefined for a new bill).
 * @param {number} total
 * @param {?number|undefined} prevTotal
 * @param {{on: boolean, amount: number}} settings
 * @returns {boolean}
 */
export function crossesBigBill(total, prevTotal, settings) {
    if (!settings?.on || !(Number(total) >= settings.amount)) return false;
    return !(Number(prevTotal) >= settings.amount);
}

/**
 * Stable event id, one per bill: an edit or a second phone never notifies twice.
 * @param {string} collKey
 * @param {string} billId
 * @returns {string}
 */
export function bigBillEventId(collKey, billId) {
    return `bigbill-${collKey}-${String(billId).replace(/[^\w-]/g, '_')}`.slice(0, 100);
}

/**
 * The party's first name for the text, '' when none (shown as Walk-in). Never anything that looks like
 * a phone number, email or UPI ID (D-033).
 * @param {*} bill
 * @returns {string}
 */
export function partyFirstName(bill) {
    const name = String(bill?.customerName || bill?.partyName || bill?.supplierName || '').trim();
    const first = name.split(/\s+/)[0] || '';
    if (!first || /\d{3,}|@/.test(first) || /^(n\/?a|walk-?in|cash)$/i.test(first)) return '';
    return first.slice(0, 24);
}

/**
 * Notification docs for one big bill: to the owners, and the managers when chosen; never to the
 * person who saved it.
 * @param {{collKey: string, bill: *, recipients: Array<{id: string, role: string}>, settings: {managers: boolean},
 *   actor: {uid: string, name: string}, stamps?: Object}} p
 * @returns {Array<{id: string, data: Object}>}
 */
export function bigBillDocs({ collKey, bill, recipients, settings, actor, stamps = {} }) {
    if (!BIG_BILL_KINDS[collKey] || !bill?.id || !actor?.uid) return [];
    const eventId = bigBillEventId(collKey, bill.id);
    const ids = [...new Set((recipients || [])
        .filter(u => u && u.id && u.id !== actor.uid && (u.role === 'owner' || (settings?.managers && u.role === 'manager')))
        .map(u => u.id))];
    return ids.map(userId => ({
        // notification-format.js notificationDocId (not imported: that module imports this one)
        id: `${eventId}_${userId}`.replace(/[/\s]/g, '_'),
        data: {
            type: BIG_BILL_TYPE,
            billId: String(bill.id),
            kind: collKey,
            billNo: String(bill.billNumber || '').slice(0, 40),
            party: partyFirstName(bill),
            amount: Math.round(billTotal(bill)),
            date: typeof bill.date === 'string' ? bill.date.slice(0, 40) : '',
            changedBy: actor.name || '',
            changedByUserId: actor.uid,
            userId,
            eventKey: eventId,
            ...stamps
        }
    }));
}

/**
 * Whether a saved bill should be checked at all (before reading the setting): counts, has an id, and
 * is at least the lowest possible amount, and an edit grew it.
 * @param {*} bill
 * @param {?number|undefined} prevTotal
 * @returns {boolean}
 */
export function mayBeBigBill(bill, prevTotal) {
    if (!isActiveBill(bill) || !bill.id) return false;
    const total = billTotal(bill);
    if (total < BIG_BILL_MIN) return false;
    return !(Number(prevTotal) >= total);
}

/**
 * "Big bill: P20261210-001 · Ramesh · ₹52,000" (Walk-in without a party).
 * @param {*} n
 * @returns {{en: string, hi: string}}
 */
export function bigBillText(n) {
    const no = typeof n?.billNo === 'string' && n.billNo.trim() ? `${n.billNo.trim()} · ` : '';
    const party = typeof n?.party === 'string' ? n.party.trim() : '';
    const amount = formatRupees(Math.round(Number(n?.amount) || 0));
    return {
        en: `Big bill: ${no}${party || 'Walk-in'} · ${amount}`,
        hi: `बड़ा बिल: ${no}${party || 'सीधा ग्राहक'} · ${amount}`
    };
}
