// @ts-check
/**
 * @fileoverview "Send on WhatsApp" and "Save to contacts" under the Phone field of the Purchase, Retail
 * sale and Wholesale forms (D-126). Send on WhatsApp shows for a 10-digit mobile number and starts
 * with this phone's last choice; after a save (and its printing) the saved bill's picture goes to that
 * number's WhatsApp chat (the person still taps Send there). Save to contacts shows in the Android app
 * for a number not in the phone's contacts (looked up only when the permission is already granted),
 * starts off, and puts the party's name and number in the contacts after the save. Neither ever runs
 * for a draft or a save that failed, and neither stops a save.
 * @module ui/bill-send-ticks
 */

import { AppState } from '../utils/state.js';
import { t } from '../i18n/index.js';
import { UIManager } from './ui-manager.js';
import { PHONE_FIELD_OF } from '../utils/party-contact.js';
import { nameWithoutPhone } from '../utils/parties.js';
import { contactTickShown, rememberSendWhatsApp, sendMobile, sendWhatsAppDefault } from '../utils/bill-send.js';
import { buildBillShareText, buildReprintPayload, reprintType } from '../utils/bill-share.js';
import { contactsPlugin, lookUpNumber, saveToContacts } from '../services/phone-contacts.js';
import { shareBillImage } from '../services/bill-image-share.js';
import { partyPhoneText } from './party-phone.js';

/** @typedef {{mobile: string, wa: boolean, contact: boolean}} SendChoices */

const PHONE_IDS = new Set(Object.values(PHONE_FIELD_OF));
const byId = (/** @type {string} */ id) => /** @type {HTMLInputElement|null} */ (document.getElementById(id));
const noContactsPerm = () => !!document.body?.classList.contains('no-perm-contacts');

/** @param {string} phoneId */
const parts = (phoneId) => ({
    row: document.getElementById(`${phoneId}SendTicks`),
    wa: byId(`${phoneId}SendWa`),
    contact: byId(`${phoneId}SaveContact`)
});

/** @param {HTMLInputElement|null} box @param {boolean} shown */
function showTick(box, shown) {
    const label = /** @type {HTMLElement|null} */ (box?.closest('label') || null);
    if (label) label.hidden = !shown;
}

/** @param {HTMLElement|null} row */
function syncRow(row) {
    if (!row) return;
    row.hidden = ![...row.querySelectorAll('label')].some(l => !(/** @type {HTMLElement} */ (l)).hidden);
}

/**
 * Shows or hides the two ticks for what the Phone field holds now. The contacts lookup is async; its
 * answer is used only while the field still holds that number.
 * @param {HTMLInputElement|null} input a Phone field
 * @returns {Promise<void>}
 */
export async function syncSendTicks(input) {
    if (!input || !PHONE_IDS.has(input.id)) return;
    const { row, wa, contact } = parts(input.id);
    if (!row) return;
    const mobile = sendMobile(input.value);
    showTick(wa, !!mobile);
    if (contact && row.dataset.mobile !== mobile) {
        // Another number: the contacts tick starts off again, hidden until known
        contact.checked = false;
        showTick(contact, false);
    }
    row.dataset.mobile = mobile;
    syncRow(row);
    if (!contact) return;
    const native = !!contactsPlugin(window);
    if (!mobile || !native || noContactsPerm()) {
        showTick(contact, false);
        syncRow(row);
        return;
    }
    const found = await lookUpNumber(mobile, window);
    if (sendMobile(input.value) !== mobile) return;
    showTick(contact, contactTickShown({ mobile, native, ...found }));
    if (contact.closest('label')?.hidden) contact.checked = false;
    syncRow(row);
}

/**
 * A new or reopened bill on the form: Send on WhatsApp back to this phone's last choice (off for a saved
 * bill opened to edit: fixing a bill doesn't send it again unless ticked), Save to contacts off, both
 * shown for the field's value.
 * @param {string} phoneId
 * @param {{editing?: boolean}} [opts]
 * @returns {Promise<void>}
 */
export function resetSendTicks(phoneId, { editing = false } = {}) {
    const { row, wa, contact } = parts(phoneId);
    if (wa) wa.checked = !editing && sendWhatsAppDefault();
    if (contact) contact.checked = false;
    if (row) delete row.dataset.mobile;
    return syncSendTicks(byId(phoneId));
}

/**
 * What the ticks ask for, read before the save clears the form: only ticks that are shown and ticked.
 * @param {string} nameId the form's name field
 * @returns {SendChoices}
 */
export function sendChoices(nameId) {
    const phoneId = PHONE_FIELD_OF[nameId] || '';
    const { wa, contact } = parts(phoneId);
    // The number as the save will read it: an auto-filled one is worked out again for the name first
    const before = byId(phoneId)?.value;
    if (partyPhoneText(nameId) !== String(before ?? '').trim()) syncSendTicks(byId(phoneId)).catch(() => {});
    const on = (/** @type {HTMLInputElement|null} */ box) => !!box?.checked && !box.closest('label')?.hidden && !box.closest('[hidden]');
    return {
        mobile: sendMobile(byId(phoneId)?.value),
        wa: on(wa),
        contact: on(contact) && !noContactsPerm() && !!contactsPlugin(window)
    };
}

// A contact saved needs no message (the save already showed one); only what went wrong does
const CONTACT_TOAST = Object.freeze({
    denied: ['msg.bill_send.contact_denied', 'warning'],
    error: ['msg.bill_send.contact_failed', 'warning'],
    unsupported: ['msg.bill_send.contact_failed', 'warning']
});

/**
 * After a bill is saved (and printed, or its printing skipped): Save to contacts, then the picture to
 * the number's WhatsApp chat. Nothing for no bill (a save that failed or was not confirmed), a draft,
 * or a bill whose saved number is not the one the ticks were shown for.
 * @param {SendChoices|null|undefined} choices from sendChoices before the save
 * @param {any} bill the saved bill, as the save returned it
 * @param {string} kind 'purchase' | 'retail' | 'wholesale'
 * @returns {Promise<void>}
 */
export function afterBillSaved(choices, bill, kind) {
    if (!choices || !bill || bill.isDraft || (!choices.wa && !choices.contact)) return Promise.resolve();
    // One after another: a second save's share must not replace the first's picture while WhatsApp reads it
    queue = queue.then(() => sendAfterSave(choices, bill, kind));
    return queue;
}

/** @type {Promise<void>} */
let queue = Promise.resolve();

/** A browser lets a share start only right after a tap (not after a slow save or print). */
function webShareAllowed() {
    if (/** @type {any} */ (window).Capacitor?.isNativePlatform?.()) return true;
    const activation = /** @type {any} */ (navigator).userActivation;
    return !activation || activation.isActive;
}

/** @param {SendChoices} choices @param {any} bill @param {string} kind @returns {Promise<void>} */
async function sendAfterSave(choices, bill, kind) {
    const mobile = sendMobile(bill.customerPhone);
    if (!mobile || mobile !== choices.mobile) return;
    try {
        if (choices.contact) {
            const name = nameWithoutPhone(String(bill.customerName || '')).trim();
            const result = name ? await saveToContacts({ name, mobile }, window) : 'error';
            const toast = CONTACT_TOAST[/** @type {keyof typeof CONTACT_TOAST} */ (result)];
            if (!name) UIManager.showToast(t('msg.bill_send.contact_no_name'), 'warning');
            else if (toast) UIManager.showToast(t(toast[0]), toast[1]);
        }
        if (choices.wa && !webShareAllowed()) {
            UIManager.showToast(t('msg.bill_send.tap_whatsapp'), 'info');
        } else if (choices.wa) {
            const type = reprintType(bill, kind);
            await shareBillImage({ ...buildReprintPayload(bill, type), isCopy: false }, {
                type, text: buildBillShareText(bill, type, { copy: false, catalogue: /** @type {any} */ (AppState).items })
            });
        }
    } catch (err) {
        console.warn('After-save send failed:', /** @type {any} */ (err)?.name || 'error');
    }
}

let bound = false;

/** Once: the WhatsApp tick's choice is remembered on this phone. */
export function bindSendTicks() {
    if (bound || typeof document === 'undefined') return;
    bound = true;
    document.addEventListener('change', (e) => {
        const el = /** @type {HTMLInputElement} */ (e.target);
        if (el?.matches?.('[data-send-wa]')) rememberSendWhatsApp(el.checked);
    });
}
