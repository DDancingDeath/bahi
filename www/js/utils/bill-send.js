// @ts-check
/**
 * @fileoverview The after-save ticks of a bill form (D-126, D-129): "Send to the customer" (the saved
 * bill's picture to the Phone field's chat), "Send to the group" (the same picture, the person picks the
 * group in WhatsApp) and "Save to contacts" (a new number into the phone's contacts). Pure rules: the
 * number, when the contacts tick shows, the remembered choices, the group's name on this phone and the
 * numbers already in the phone's contacts. No DOM, plugin or AppState.
 * @module utils/bill-send
 */

import { readContact } from './party-contact.js';
import { normalisePhone } from './contact-picker.js';
import { safeSetItem } from './storage-full.js';

/** This phone's last "Send on WhatsApp" choice ('1' / '0'). */
export const SEND_WA_KEY = 'bahi.sendWhatsApp';
/** This phone's last "Send to the group" choice ('1' / '0'). */
export const SEND_GROUP_KEY = 'bahi.sendWaGroup';
/** The WhatsApp group's name on this phone (Settings › Billing tools): a label, WhatsApp has no way to open a group by it. */
export const GROUP_NAME_KEY = 'bahi.waGroupName';
export const GROUP_NAME_MAX = 30;
/** This phone's last "Save to contacts" choice ('1' / '0'); none yet reads as on (owner, 24 Dec). */
export const SAVE_CONTACT_KEY = 'bahi.saveContact';

/**
 * The mobile number the Phone field holds (10 digits), '' for a UPI ID, an empty field or other text.
 * @param {*} raw
 * @returns {string}
 */
export function sendMobile(raw) {
    const c = readContact(raw);
    return c.kind === 'phone' ? c.value : '';
}

/**
 * "Save to contacts" shows for a mobile number in the Android app (contacts plugin there) that is not
 * in the phone's contacts. Without the contacts permission the app cannot look, so it shows (the
 * permission is asked only when ticked and saved); with it, only once the lookup says "not there".
 * @param {{mobile: string, native: boolean, permission?: string, inContacts?: boolean|null}} s
 * @returns {boolean}
 */
export function contactTickShown({ mobile, native, permission, inContacts }) {
    if (!mobile || !native) return false;
    if (permission !== 'granted') return true;
    return inContacts === false;
}

/**
 * The customer's WhatsApp toggle at the end of the Phone row (D-133): always shown, enabled only while the
 * Phone field holds a 10-digit mobile number; disabled it shows as off and a tap tells why.
 * @param {{mobile: string, on: boolean}} s mobile: sendMobile() of the field; on: the choice for this bill
 * @returns {{enabled: boolean, pressed: boolean, reason: string}} reason: the message key a disabled tap shows
 */
export function waToggleState({ mobile, on }) {
    if (!mobile) return { enabled: false, pressed: false, reason: 'msg.bill_send.wa_need_mobile' };
    return { enabled: true, pressed: !!on, reason: '' };
}

/** @param {Storage} [store] @returns {boolean} the WhatsApp toggle of a new bill: this phone's last choice, first time off */
export function sendWhatsAppDefault(store) {
    try { return (store || localStorage).getItem(SEND_WA_KEY) === '1'; } catch { return false; }
}

/** @param {boolean} on @param {Storage} [store] */
export function rememberSendWhatsApp(on, store) {
    safeSetItem(SEND_WA_KEY, on ? '1' : '0', store);
}

/** @param {Storage} [store] @returns {boolean} the group tick of a new bill: this phone's last choice, first time off */
export function sendGroupDefault(store) {
    try { return (store || localStorage).getItem(SEND_GROUP_KEY) === '1'; } catch { return false; }
}

/** @param {boolean} on @param {Storage} [store] */
export function rememberSendGroup(on, store) {
    safeSetItem(SEND_GROUP_KEY, on ? '1' : '0', store);
}

/** @param {*} raw @returns {string} a group name on one line, cut to GROUP_NAME_MAX */
export const cleanGroupName = (raw) => String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, GROUP_NAME_MAX).trim();

/** @param {Storage} [store] @returns {string} the group's name on this phone, '' when none is set */
export function waGroupName(store) {
    try { return cleanGroupName((store || localStorage).getItem(GROUP_NAME_KEY)); } catch { return ''; }
}

/** @param {*} name @param {Storage} [store] @returns {string} the name as kept */
export function saveWaGroupName(name, store) {
    const kept = cleanGroupName(name);
    safeSetItem(GROUP_NAME_KEY, kept, store);
    return kept;
}

/** @param {Storage} [store] @returns {boolean} the contacts tick of a new bill: this phone's last choice, first time on */
export function saveContactDefault(store) {
    try { return (store || localStorage).getItem(SAVE_CONTACT_KEY) !== '0'; } catch { return true; }
}

/** @param {boolean} on @param {Storage} [store] */
export function rememberSaveContact(on, store) {
    safeSetItem(SAVE_CONTACT_KEY, on ? '1' : '0', store);
}

/**
 * The 10-digit mobile numbers of the phone's contacts (the plugin's `getContacts` with phones).
 * @param {Array<{phones?: Array<{number?: string|null}>|null}>} contacts
 * @returns {Set<string>}
 */
export function contactNumbers(contacts) {
    const out = new Set();
    for (const c of contacts || []) {
        for (const p of c?.phones || []) {
            const n = normalisePhone(p?.number);
            if (/^\d{10}$/.test(n)) out.add(n);
        }
    }
    return out;
}

/**
 * Each 10-digit mobile number of the phone's contacts with that contact's name (the first contact
 * found for a number), for "Use this name?" (D-126).
 * @param {Array<{name?: {display?: string|null, given?: string|null, family?: string|null}|null, phones?: Array<{number?: string|null}>|null}>} contacts
 * @returns {Map<string, string>}
 */
export function contactNameMap(contacts) {
    const out = new Map();
    for (const c of contacts || []) {
        const n = c?.name || {};
        const name = String(n.display || [n.given, n.family].filter(Boolean).join(' ') || '').trim();
        for (const p of c?.phones || []) {
            const num = normalisePhone(p?.number);
            if (/^\d{10}$/.test(num) && !out.has(num)) out.set(num, name);
        }
    }
    return out;
}

/**
 * The contact the plugin's `createContact` gets: the party's name and the number with +91, as a mobile.
 * @param {string} name
 * @param {string} mobile 10 digits
 */
export function newContactInput(name, mobile) {
    return {
        contact: {
            name: { given: String(name || '').trim() },
            phones: [{ type: 'mobile', number: `+91${mobile}`, isPrimary: true }]
        }
    };
}
