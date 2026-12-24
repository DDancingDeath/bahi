// @ts-check
/**
 * @fileoverview The Phone field under the name on the Purchase, Retail sale and Wholesale forms
 * (D-123): its hint while what is typed is not a mobile number (a UPI ID: "put it in the note"; saving
 * is never stopped), and the auto-fill: when a name is chosen or typed and the field is empty (or holds a
 * number this auto-fill put there), the latest loaded bill of that party with a mobile number fills
 * it. Never over what the user typed or picked; no reads. Listeners on the document, so the
 * Wholesale form (loaded later) is covered too.
 * @module ui/party-phone
 */

import { AppState } from '../utils/state.js';
import { t } from '../i18n/index.js';
import { PHONE_FIELD_OF, lastPartyContact, readContact } from '../utils/party-contact.js';
import { bindSendTicks, resetSendTicks, syncSendTicks } from './bill-send-ticks.js';

/** Phone field → its name field. */
const NAME_OF = Object.freeze(Object.fromEntries(Object.entries(PHONE_FIELD_OF).map(([name, phone]) => [phone, name])));

const byId = (/** @type {string} */ id) => /** @type {HTMLInputElement|null} */ (document.getElementById(id));

/**
 * Shows the hint under a Phone field while its value is neither empty nor a mobile number: "UPI ID? Put it
 * in the note." for a UPI ID (owner, 24 Dec: a UPI ID goes in the bill's note), else "Not a 10-digit
 * mobile number".
 * @param {HTMLInputElement|null} input
 */
export function syncPhoneHint(input) {
    if (!input) return;
    const c = readContact(input.value);
    const bad = c.kind === 'upi' || !c.valid;
    const hint = document.getElementById(`${input.id}Hint`);
    if (hint) {
        const key = c.kind === 'upi' ? 'ui.billing.phone_upi' : 'ui.billing.phone_invalid';
        if (hint.dataset.i18n !== key) {
            hint.dataset.i18n = key;
            hint.textContent = t(key);
        }
        hint.hidden = !bad;
    }
    if (bad) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
    syncSendTicks(input).catch(() => {});
}

/**
 * Puts a value in a Phone field (a saved bill or draft opened, the form cleared): the user's own
 * value from then on, never replaced by the auto-fill.
 * @param {string} phoneId
 * @param {*} [value]
 * @param {{editing?: boolean}} [opts] editing: a saved bill opened to edit (D-126: Send on WhatsApp starts off)
 */
export function setPartyPhone(phoneId, value = '', opts = {}) {
    const input = byId(phoneId);
    if (!input) return;
    input.value = String(value ?? '');
    delete input.dataset.auto;
    // A new or reopened bill: the D-126 ticks start again (first, so an edit is known as one)
    resetSendTicks(phoneId, opts).catch(() => {});
    syncPhoneHint(input);
}

/**
 * The auto-fill for one form, after its name changed.
 * @param {string} nameId
 */
export function autoFillPartyPhone(nameId) {
    const input = byId(PHONE_FIELD_OF[nameId] || '');
    if (!input) return;
    const empty = !input.value.trim();
    if (!empty && input.dataset.auto !== '1') return;
    const state = /** @type {any} */ (AppState);
    const contact = lastPartyContact(byId(nameId)?.value || '', [state.purchaseHistory, state.retailSalesHistory, state.salesHistory]);
    // Only a mobile number (an old bill's UPI ID is not put back in the Phone field)
    const found = readContact(contact).kind === 'phone' ? contact : '';
    if (found) {
        input.value = found;
        input.dataset.auto = '1';
    } else if (!empty) {
        // The number the auto-fill put there belongs to the name before
        input.value = '';
        delete input.dataset.auto;
    }
    syncPhoneHint(input);
}

let bound = false;

/**
 * The Phone field's text as a save or share reads it. A number the auto-fill put there is worked out
 * again for the name on the form first: a name changed without a change event (Ctrl+S while still in
 * the box, a draft or voice Undo putting a name back) never keeps the previous party's number.
 * @param {string} nameId the form's name field
 * @returns {string}
 */
export function partyPhoneText(nameId) {
    const input = byId(PHONE_FIELD_OF[nameId] || '');
    if (!input) return '';
    if (input.dataset.auto === '1') autoFillPartyPhone(nameId);
    return input.value.trim();
}

/**
 * The Phone field's text as a draft or auto-save keeps it: only what the user typed or picked. A number
 * the auto-fill put there is left out, so putting the draft back works it out again for its name.
 * @param {string} nameId the form's name field
 * @returns {string}
 */
export function partyPhoneTyped(nameId) {
    const input = byId(PHONE_FIELD_OF[nameId] || '');
    return !input || input.dataset.auto === '1' ? '' : input.value.trim();
}

/**
 * A saved bill, draft or auto-save put back on a form: its Phone text, or (none kept) the auto-fill for
 * its name, so the number never stays from the name that was there before.
 * @param {string} nameId
 * @param {*} value
 * @param {{editing?: boolean}} [opts] an unsaved edit put back over its bill
 */
export function restorePartyPhone(nameId, value, opts = {}) {
    setPartyPhone(PHONE_FIELD_OF[nameId] || '', value, opts);
    if (!String(value ?? '').trim()) autoFillPartyPhone(nameId);
}

/** Once: the hint and the auto-fill on every form. */
export function bindPartyPhone() {
    if (bound || typeof document === 'undefined') return;
    bound = true;
    bindSendTicks();
    document.addEventListener('change', (e) => {
        const el = /** @type {HTMLInputElement} */ (e.target);
        if (!el?.id) return;
        if (PHONE_FIELD_OF[el.id]) autoFillPartyPhone(el.id);
        else if (NAME_OF[el.id]) syncPhoneHint(el);
    });
    document.addEventListener('input', (e) => {
        const el = /** @type {HTMLInputElement} */ (e.target);
        if (!el?.id || !NAME_OF[el.id]) return;
        // Typed (or picked from contacts): the user's own from now on
        delete el.dataset.auto;
        // While typing the hint only goes away (or turns to the UPI one); it comes when the field is left (change)
        if (readContact(el.value).valid) syncPhoneHint(el);
        else syncSendTicks(el).catch(() => {});
    });
}
