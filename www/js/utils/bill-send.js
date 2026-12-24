// @ts-check
/**
 * @fileoverview The two ticks under a bill form's Phone field (D-126): "Send on WhatsApp" (the saved
 * bill's picture to that number's chat) and "Save to contacts" (a new number into the phone's
 * contacts). Pure rules: when each tick shows, the WhatsApp tick's remembered choice and the
 * numbers already in the phone's contacts. No DOM, plugin or AppState.
 * @module utils/bill-send
 */

import { readContact } from './party-contact.js';
import { normalisePhone } from './contact-picker.js';
import { safeSetItem } from './storage-full.js';

/** This phone's last "Send on WhatsApp" choice ('1' / '0'). */
export const SEND_WA_KEY = 'bahi.sendWhatsApp';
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

/** "Send on WhatsApp" shows only for a valid 10-digit mobile number (never a UPI ID). @param {*} raw */
export const whatsAppTickShown = (raw) => !!sendMobile(raw);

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

/** @param {Storage} [store] @returns {boolean} the WhatsApp tick of a new bill: this phone's last choice, first time off */
export function sendWhatsAppDefault(store) {
    try { return (store || localStorage).getItem(SEND_WA_KEY) === '1'; } catch { return false; }
}

/** @param {boolean} on @param {Storage} [store] */
export function rememberSendWhatsApp(on, store) {
    safeSetItem(SEND_WA_KEY, on ? '1' : '0', store);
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
