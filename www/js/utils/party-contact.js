// @ts-check
/**
 * @fileoverview PARTY-CONTACT (D-123): the Phone field of the Purchase, Retail and Wholesale forms.
 * One optional field under the name holds a 10-digit Indian mobile number or a UPI ID. A number is
 * stored on the bill as `customerPhone` (10 digits: spaces, dashes, +91 / 0 dropped), a UPI ID as
 * `customerUpi`, so every reader of `customerPhone` (WhatsApp chat, Dues, statements) still gets a
 * phone number. Anything else typed is kept as typed (no spaces) and the form shows a hint; it
 * never stops a save. Pure: no DOM, Firestore or AppState.
 * @module utils/party-contact
 */

import { normalisePhone } from './contact-picker.js';
import { nameWithoutPhone, sameParty } from './parties.js';

/** Each bill form's name field → its Phone field (D-123). */
export const PHONE_FIELD_OF = Object.freeze(/** @type {Record<string, string>} */ ({
    customerName: 'customerPhone',
    saleCustomerName: 'saleCustomerPhone',
    wholesaleCustomerName: 'wholesaleCustomerPhone'
}));

/** A UPI ID: handle@bank ("ramesh.k@okaxis", "9876543210@ybl"). */
const UPI_ID = /^[a-z0-9][a-z0-9._-]{1,255}@[a-z][a-z0-9]{1,63}$/i;
const MOBILE = /^[6-9]\d{9}$/;

/** @typedef {{kind: 'phone'|'upi'|'', value: string, valid: boolean}} ContactValue */

/**
 * What the Phone field holds: a mobile number (10 digits), a UPI ID, nothing ('' is valid), or
 * something else (`valid` false; `value` as typed without spaces).
 * @param {*} raw
 * @returns {ContactValue}
 */
export function readContact(raw) {
    const text = String(raw ?? '').trim();
    if (!text) return { kind: '', value: '', valid: true };
    const compact = text.replace(/\s+/g, '');
    if (compact.includes('@')) return UPI_ID.test(compact) ? { kind: 'upi', value: compact, valid: true } : { kind: '', value: compact, valid: false };
    const phone = normalisePhone(text);
    return MOBILE.test(phone) ? { kind: 'phone', value: phone, valid: true } : { kind: '', value: phone, valid: false };
}

/**
 * The bill fields the Phone field is saved as: `customerUpi` for anything holding the at sign, else
 * `customerPhone`; none when empty.
 * @param {*} raw
 * @returns {{customerPhone?: string, customerUpi?: string}}
 */
export function contactFields(raw) {
    const c = readContact(raw);
    if (!c.value) return {};
    return c.value.includes('@') ? { customerUpi: c.value } : { customerPhone: c.value };
}

/**
 * A bill with the Phone field's value: the old `customerPhone` / `customerUpi` replaced (an emptied
 * field removes them). Other stored keys (`phone`, `mobile` of old bills) are left alone.
 * @template {Record<string, *>} T
 * @param {T} bill
 * @param {*} raw
 * @returns {T}
 */
export function withBillContact(bill, raw) {
    /** @type {Record<string, *>} */
    const out = { ...bill };
    delete out.customerPhone;
    delete out.customerUpi;
    return /** @type {T} */ (Object.assign(out, contactFields(raw)));
}

/**
 * What the Phone field shows for a saved bill or a draft: its UPI ID or its phone ('' when none).
 * An old "Name - Number" name is not split into it (old bills are never rewritten).
 * @param {*} bill
 * @returns {string}
 */
export function billContactText(bill) {
    return String(bill?.customerUpi || bill?.customerPhone || '').trim();
}

/**
 * The party's phone (10 digits) or UPI ID as shared text shows it (D-123): a valid UPI ID, else a
 * valid mobile number from `customerPhone` (or an old bill's `phone` / `mobile`), else the number of
 * an old picked-contact name "Name - Number"; '' when none.
 * @param {*} bill
 * @returns {string}
 */
export function billContact(bill) {
    for (const raw of [bill?.customerUpi, bill?.customerPhone, bill?.phone, bill?.mobile]) {
        const c = readContact(raw);
        if (c.kind) return c.value;
    }
    const name = String(bill?.customerName || '').trim();
    const m = /(?:^|\s-\s*)(\+?[\d\s-]{10,})$/.exec(name);
    const c = m ? readContact(m[1]) : null;
    return c?.kind === 'phone' ? c.value : '';
}

/**
 * Auto-fill (D-123): the phone or UPI ID of the latest loaded bill of this party that has one.
 * A bill is the party's when its name is the same party (PARTY), or an old picked-contact name
 * "Name - Number" whose name is. No reads: only the bills already on the phone.
 * @param {*} name the name typed or chosen
 * @param {Array<Array<*>|null|undefined>} lists bill lists (purchases, retail, wholesale)
 * @returns {string} '' when none is known
 */
export function lastPartyContact(name, lists) {
    if (!String(name ?? '').trim()) return '';
    let best = '';
    let bestAt = -Infinity;
    (lists || []).forEach(list => (Array.isArray(list) ? list : []).forEach(bill => {
        if (!bill || bill.voided) return;
        const own = bill.customerName;
        if (!sameParty(own, name) && !sameParty(nameWithoutPhone(own), name)) return;
        const contact = billContact(bill);
        if (!contact) return;
        const at = Number(bill.timestamp) || 0;
        if (at > bestAt) { best = contact; bestAt = at; }
    }));
    return best;
}
