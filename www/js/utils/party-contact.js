// @ts-check
/**
 * @fileoverview PARTY-CONTACT (D-123): the Phone field of the Purchase, Retail and Wholesale forms.
 * One optional field under the name holds a 10-digit Indian mobile number, stored on the bill as
 * `customerPhone` (10 digits: spaces, dashes, +91 / 0 dropped), so every reader of `customerPhone`
 * (WhatsApp chat, Dues' Call and Remind, statements) gets a mobile number. A UPI ID goes in the
 * bill's note (owner, 24 Dec; `findUpiId` reads it there): typed in the Phone field it shows "UPI ID?
 * Put it in the note." and is kept as typed in `customerContact` like any other text (shown again on
 * an edit, used nowhere else); it never stops a save. Bills saved before keep their `customerUpi`
 * (read, printed and shared as before; never written now). Pure: no DOM, Firestore or AppState.
 * @module utils/party-contact
 */

import { normalisePhone } from './contact-picker.js';
import { nameWithoutPhone, partyNameSpelling, sameParty } from './parties.js';
import { billDateOf } from './history-filters.js';

/** Each bill form's name field → its Phone field (D-123). */
export const PHONE_FIELD_OF = Object.freeze(/** @type {Record<string, string>} */ ({
    customerName: 'customerPhone',
    saleCustomerName: 'saleCustomerPhone',
    wholesaleCustomerName: 'wholesaleCustomerPhone'
}));

/** The bill keys the Phone field is saved in (an old bill's `customerUpi` is left as it is). */
const CONTACT_KEYS = Object.freeze(['customerPhone', 'customerContact']);
/** Longest text kept from the field (the input's maxlength). */
const CONTACT_MAX = 80;

/** A UPI ID: handle@bank ("ramesh.k@okaxis", "9876543210@ybl"). */
const UPI_ID = /^[a-z0-9][a-z0-9._-]{1,255}@[a-z][a-z0-9]{1,63}$/i;

/**
 * The first UPI ID in a text (a bill's note, owner 24 Dec): a word that is handle@bank, without the
 * punctuation around it ("Pay to ramesh@okaxis." → "ramesh@okaxis"); '' when none.
 * @param {*} text
 * @returns {string}
 */
export function findUpiId(text) {
    for (const word of String(text ?? '').split(/[\s,;()[\]{}"'<>]+/)) {
        const w = word.replace(/^[.:!?-]+|[.:!?-]+$/g, '');
        if (w.includes('@') && UPI_ID.test(w)) return w;
    }
    return '';
}
const MOBILE = /^[6-9]\d{9}$/;
// Devanagari digits typed on a Hindi keyboard read as 0-9
const asciiDigits = (/** @type {string} */ s) => s.replace(/[\u0966-\u096F]/g, d => String(d.charCodeAt(0) - 0x966));

/** @typedef {{kind: 'phone'|'upi'|'', value: string, valid: boolean}} ContactValue */

/**
 * What the Phone field holds: a mobile number (10 digits), a UPI ID, nothing ('' is valid), or
 * something else (`valid` false; `value` as typed, trimmed).
 * @param {*} raw
 * @returns {ContactValue}
 */
export function readContact(raw) {
    const text = String(raw ?? '').trim();
    if (!text) return { kind: '', value: '', valid: true };
    const compact = asciiDigits(text).replace(/\s+/g, '');
    if (compact.includes('@')) {
        return UPI_ID.test(compact) ? { kind: 'upi', value: compact, valid: true } : { kind: '', value: text, valid: false };
    }
    const phone = normalisePhone(compact);
    return MOBILE.test(phone) ? { kind: 'phone', value: phone, valid: true } : { kind: '', value: text, valid: false };
}

/**
 * The bill fields the Phone field is saved as: `customerPhone` (a mobile number) or `customerContact`
 * (anything else as typed, a UPI ID too: that goes in the note); none when empty.
 * @param {*} raw
 * @returns {{customerPhone?: string, customerContact?: string}}
 */
export function contactFields(raw) {
    const c = readContact(raw);
    if (c.kind === 'phone') return { customerPhone: c.value };
    const text = String(raw ?? '').trim();
    return text ? { customerContact: text.slice(0, CONTACT_MAX) } : {};
}

/**
 * A bill with the Phone field's value: the old `customerPhone` / `customerContact` replaced (an emptied
 * field removes them). Other stored keys (an old bill's `customerUpi`, `phone`, `mobile`) are left alone.
 * @template {Record<string, *>} T
 * @param {T} bill
 * @param {*} raw
 * @returns {T}
 */
export function withBillContact(bill, raw) {
    /** @type {Record<string, *>} */
    const out = { ...bill };
    CONTACT_KEYS.forEach(k => { delete out[k]; });
    return /** @type {T} */ (Object.assign(out, contactFields(raw)));
}

/**
 * What the Phone field shows for a saved bill or a draft: what it was saved from (the phone or the
 * text as typed), else an old bill's `phone` / `mobile`; '' when none. An old bill's `customerUpi` is
 * not put in the field (it stays on the bill). An old "Name - Number" name is not split into it (old
 * bills are never rewritten).
 * @param {*} bill
 * @returns {string}
 */
export function billContactText(bill) {
    for (const k of ['customerPhone', 'customerContact', 'phone', 'mobile']) {
        const v = String(bill?.[k] ?? '').trim();
        if (v) return v;
    }
    return '';
}

/**
 * The number in an old picked-contact name, "Ramesh - 9876543210" → 9876543210; '' when none.
 * @param {*} name
 * @returns {string}
 */
export function nameNumber(name) {
    const m = /(?:^|\s-\s*)(\+?[\d\s-]{10,})$/.exec(String(name ?? '').trim());
    const c = m ? readContact(m[1]) : null;
    return c?.kind === 'phone' ? c.value : '';
}

/**
 * The party's mobile number (10 digits) on a bill: a valid stored `customerPhone` (or an old bill's
 * `phone` / `mobile`), else the number of an old picked-contact name "Name - Number"; '' when none.
 * @param {*} bill
 * @returns {string}
 */
export function billMobile(bill) {
    for (const raw of [bill?.customerPhone, bill?.phone, bill?.mobile]) {
        const c = readContact(raw);
        if (c.kind === 'phone') return c.value;
    }
    return nameNumber(bill?.customerName);
}

/**
 * The bill's UPI ID: an old bill's `customerUpi`, else the first UPI ID in its note (owner, 24 Dec);
 * '' when none.
 * @param {*} bill
 * @returns {string}
 */
export function billUpi(bill) {
    const old = readContact(bill?.customerUpi);
    return old.kind === 'upi' ? old.value : findUpiId(bill?.comments);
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
    return nameNumber(bill?.customerName);
}

/**
 * Auto-fill (D-123): the mobile number of the latest loaded bill of this party that has one (a UPI ID
 * goes in the note, owner 24 Dec, so none is filled). A
 * bill is the party's when its name is the same party (PARTY), or an old picked-contact name
 * "Name - Number" whose name is. Nothing when the party's bills carry two different contacts (a
 * name used for many people, "Cash", "Customer"): a wrong number would open the wrong chat. No
 * reads: only the bills already on the phone.
 * @param {*} name the name typed or chosen
 * @param {Array<Array<*>|null|undefined>} lists bill lists (purchases, retail, wholesale)
 * @returns {string} '' when none (or not one) is known
 */
export function lastPartyContact(name, lists) {
    if (!String(name ?? '').trim()) return '';
    let best = '';
    let bestAt = -Infinity;
    const seen = new Set();
    (lists || []).forEach(list => (Array.isArray(list) ? list : []).forEach(bill => {
        if (!bill || bill.voided) return;
        const own = bill.customerName;
        if (!sameParty(own, name) && !sameParty(nameWithoutPhone(own), name)) return;
        const contact = billMobile(bill);
        if (!contact) return;
        seen.add(contact.toLowerCase());
        const at = billDateOf(bill)?.getTime() ?? 0;
        if (at > bestAt) { best = contact; bestAt = at; }
    }));
    return seen.size === 1 ? best : '';
}

/**
 * The party a mobile number belongs to on the loaded bills (D-126): the name of the latest bill whose
 * phone (or old "Name - Number" name) is that number, without the number, as the bill spells it; ''
 * when no loaded bill has it. No reads.
 * @param {string} mobile 10 digits
 * @param {Array<Array<*>|null|undefined>} lists bill lists (purchases, retail, wholesale)
 * @returns {string}
 */
export function partyForPhone(mobile, lists) {
    if (!/^\d{10}$/.test(String(mobile || ''))) return '';
    let best = '';
    let bestAt = -Infinity;
    (lists || []).forEach(list => (Array.isArray(list) ? list : []).forEach(bill => {
        if (!bill || bill.voided || billMobile(bill) !== mobile) return;
        const name = nameWithoutPhone(partyNameSpelling(bill.customerName)).trim();
        const at = billDateOf(bill)?.getTime() ?? 0;
        if (name && at > bestAt) { best = name; bestAt = at; }
    }));
    return best;
}
