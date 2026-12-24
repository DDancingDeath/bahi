// @ts-check
/**
 * @fileoverview PARTY-CONTACT (D-123): the Phone field of the Purchase, Retail and Wholesale forms.
 * One optional field under the name holds a 10-digit Indian mobile number or a UPI ID. A number is
 * stored on the bill as `customerPhone` (10 digits: spaces, dashes, +91 / 0 dropped), a UPI ID as
 * `customerUpi`, so every reader of `customerPhone` (WhatsApp chat, Dues' Call and Remind,
 * statements) still gets a mobile number and a UPI ID never opens a chat. Anything else typed is
 * kept as typed in `customerContact` (shown again on an edit, used nowhere else) and the form shows
 * a hint; it never stops a save. Pure: no DOM, Firestore or AppState.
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

/** The bill keys the Phone field is saved in. */
const CONTACT_KEYS = Object.freeze(['customerPhone', 'customerUpi', 'customerContact']);
/** Longest text kept from the field (the input's maxlength). */
const CONTACT_MAX = 80;

/** A UPI ID: handle@bank ("ramesh.k@okaxis", "9876543210@ybl"). */
const UPI_ID = /^[a-z0-9][a-z0-9._-]{1,255}@[a-z][a-z0-9]{1,63}$/i;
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
 * The bill fields the Phone field is saved as: `customerPhone` (a mobile number), `customerUpi`
 * (a UPI ID) or `customerContact` (anything else, as typed); none when empty.
 * @param {*} raw
 * @returns {{customerPhone?: string, customerUpi?: string, customerContact?: string}}
 */
export function contactFields(raw) {
    const c = readContact(raw);
    if (c.kind === 'phone') return { customerPhone: c.value };
    if (c.kind === 'upi') return { customerUpi: c.value };
    return c.value ? { customerContact: c.value.slice(0, CONTACT_MAX) } : {};
}

/**
 * A bill with the Phone field's value: the old `customerPhone` / `customerUpi` / `customerContact`
 * replaced (an emptied field removes them). Other stored keys (`phone`, `mobile` of old bills) are
 * left alone.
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
 * What the Phone field shows for a saved bill or a draft: what it was saved from (UPI ID, phone or
 * the text as typed), else an old bill's `phone` / `mobile`; '' when none. An old "Name - Number"
 * name is not split into it (old bills are never rewritten).
 * @param {*} bill
 * @returns {string}
 */
export function billContactText(bill) {
    for (const k of ['customerUpi', 'customerPhone', 'customerContact', 'phone', 'mobile']) {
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
 * Auto-fill (D-123): the phone or UPI ID of the latest loaded bill of this party that has one. A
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
        const contact = billContact(bill);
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
        if (!bill || bill.voided || billContact(bill) !== mobile) return;
        const name = nameWithoutPhone(partyNameSpelling(bill.customerName)).trim();
        const at = billDateOf(bill)?.getTime() ?? 0;
        if (name && at > bestAt) { best = name; bestAt = at; }
    }));
    return best;
}
