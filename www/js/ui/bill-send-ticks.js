// @ts-check
/**
 * @fileoverview The after-save sends of the Purchase, Retail sale and Wholesale forms (D-126, D-129, D-131, D-133).
 * The customer's WhatsApp toggle sits at the end of the Phone row, under the 🎤 (D-133): always shown, enabled
 * only while the Phone field holds a 10-digit mobile number (else greyed, and a tap says why); ON, after a
 * save (and its printing) the saved bill's picture, with no text, goes to that number's WhatsApp chat. The
 * tick row under the Customer | Phone row holds the rest, each tick shown only when it applies, the row gone
 * when none does: "WhatsApp to group (name)" shows once a group name is set in Settings › Billing tools: the
 * same picture, and WhatsApp asks
 * whom (no app can open a group). Both start with this phone's last choice and the person still taps Send
 * there; with both ticked the group waits until the person is back from the customer's chat. Save to
 * contacts shows in the Android app for a number not in the phone's contacts (looked up only when the
 * permission is already granted), starts with this phone's last choice (first time on), and puts the
 * party's name and number in the contacts after the save. None ever runs for a draft or a save that
 * failed, and none stops a save.
 * A number already known (a party on the loaded bills, or a phone contact when the permission is
 * granted) under another name offers "Use this name?" under the Phone field; with no name typed yet,
 * that name is filled in.
 * @module ui/bill-send-ticks
 */

import { AppState } from '../utils/state.js';
import { t } from '../i18n/index.js';
import { UIManager } from './ui-manager.js';
import { PHONE_FIELD_OF, partyForPhone } from '../utils/party-contact.js';
import { nameWithoutPhone, sameParty } from '../utils/parties.js';
import { contactTickShown, rememberSaveContact, rememberSendGroup, rememberSendWhatsApp, saveContactDefault, sendGroupDefault, sendMobile, sendWhatsAppDefault, waGroupName, waToggleState } from '../utils/bill-send.js';
import { buildBillShareText, buildReprintPayload, reprintType } from '../utils/bill-share.js';
import { contactsPlugin, lookUpNumber, saveToContacts } from '../services/phone-contacts.js';
import { shareBillImage } from '../services/bill-image-share.js';
import { partyPhoneText } from './party-phone.js';
import { fillPartyName } from './party-suggest.js';

/** @typedef {{mobile: string, wa: boolean, group: boolean, contact: boolean}} SendChoices */

/** With both sends ticked: how long to watch for another app when WhatsApp did not say it opened, how long it may take to appear when it did, and how long the group waits for the person to be back. */
export const LEAVE_WAIT_MS = 3000;
export const OPEN_WAIT_MS = 60 * 1000;
export const BACK_WAIT_MS = 10 * 60 * 1000;

const PHONE_IDS = new Set(Object.values(PHONE_FIELD_OF));
/** Phone field → its name field. */
const NAME_OF = Object.freeze(Object.fromEntries(Object.entries(PHONE_FIELD_OF).map(([name, phone]) => [phone, name])));
const byId = (/** @type {string} */ id) => /** @type {HTMLInputElement|null} */ (document.getElementById(id));
const noContactsPerm = () => !!document.body?.classList.contains('no-perm-contacts');

/** @param {string} phoneId */
const parts = (phoneId) => ({
    row: document.getElementById(`${phoneId}SendTicks`),
    wa: /** @type {HTMLButtonElement|null} */ (document.getElementById(`${phoneId}SendWa`)),
    group: byId(`${phoneId}SendGroup`),
    contact: byId(`${phoneId}SaveContact`)
});

/** @param {HTMLInputElement|null} box @param {boolean} shown */
function showTick(box, shown) {
    const label = /** @type {HTMLElement|null} */ (box?.closest('label') || null);
    if (label) label.hidden = !shown;
}

/**
 * The customer's toggle drawn for its choice (`data-on`) and the number its Phone field held at the last
 * sync (`data-mobile`): disabled reads as off, never hidden, so the row never moves.
 * @param {HTMLButtonElement|null} btn
 */
function renderWa(btn) {
    if (!btn) return;
    const s = waToggleState({ mobile: btn.dataset.mobile || '', on: btn.dataset.on === '1' });
    btn.setAttribute('aria-pressed', String(s.pressed));
    btn.setAttribute('aria-disabled', String(!s.enabled));
}

/** @param {HTMLButtonElement|null} btn @param {boolean} on */
function setWa(btn, on) {
    if (!btn) return;
    btn.dataset.on = on ? '1' : '';
    renderWa(btn);
}

/** The customer's toggle is enabled (a mobile number at the last sync) and ON. @param {HTMLButtonElement|null} btn */
const waPressed = (btn) => btn?.getAttribute('aria-pressed') === 'true' && btn.getAttribute('aria-disabled') !== 'true';

/**
 * A tap on the customer's toggle: disabled, it says why and changes nothing; enabled, it switches at once,
 * remembers the choice on this phone and says what will happen.
 * @param {HTMLButtonElement} btn
 */
export function tapWaToggle(btn) {
    const s = waToggleState({ mobile: btn.dataset.mobile || '', on: btn.dataset.on === '1' });
    if (!s.enabled) {
        UIManager.showToast(t(s.reason), 'info');
        return;
    }
    const on = !s.pressed;
    setWa(btn, on);
    rememberSendWhatsApp(on);
    UIManager.showToast(t(on ? 'msg.bill_send.wa_on' : 'msg.bill_send.wa_off'), 'info');
}

/** @param {HTMLElement|null} row */
function syncRow(row) {
    if (!row) return;
    row.hidden = ![...row.querySelectorAll('label')].some(l => !(/** @type {HTMLElement} */ (l)).hidden);
}

/** Each group tick carries the group's name on this phone and shows only while one is set (Settings › Billing tools). */
export function renderGroupName() {
    const name = waGroupName();
    document.querySelectorAll('[data-wa-group-name]').forEach(el => { el.textContent = name; });
    for (const phoneId of PHONE_IDS) {
        const { row, group } = parts(phoneId);
        showTick(group, !!name);
        syncRow(row);
    }
}

/** Forms whose ticks have not been set yet (the first bill after the app opened) get this phone's last choices. */
function readyTicks() {
    for (const phoneId of PHONE_IDS) {
        const { row, wa, group } = parts(phoneId);
        if (!row || row.dataset.ready === '1') continue;
        row.dataset.ready = '1';
        setWa(wa, sendWhatsAppDefault());
        if (group) group.checked = sendGroupDefault();
    }
    renderGroupName();
}

/**
 * The customer's toggle is enabled or greyed, and Save to contacts shows or hides, for what the Phone field
 * holds now (a 10-digit mobile number only, never a UPI ID). The contacts lookup is async; its answer is used only while the
 * field still holds that number.
 * @param {HTMLInputElement|null} input a Phone field
 * @returns {Promise<void>}
 */
export async function syncSendTicks(input) {
    if (!input || !PHONE_IDS.has(input.id)) return;
    const { row, wa, contact } = parts(input.id);
    if (!row) return;
    const mobile = sendMobile(input.value);
    const changed = row.dataset.mobile !== mobile;
    readyTicks();
    if (wa) {
        wa.dataset.mobile = mobile;
        renderWa(wa);
    }
    if (contact && changed) {
        // Another number: the contacts tick starts from this phone's last choice (off on an edit), hidden until known
        contact.checked = row.dataset.editing !== '1' && saveContactDefault();
        showTick(contact, false);
    }
    row.dataset.mobile = mobile;
    syncRow(row);
    if (!contact) return;
    const native = !!contactsPlugin(window);
    if (!mobile || !native || noContactsPerm()) {
        showTick(contact, false);
        syncRow(row);
        renderNameMatch(input, mobile, '', changed);
        return;
    }
    const found = await lookUpNumber(mobile, window);
    if (sendMobile(input.value) !== mobile) return;
    showTick(contact, contactTickShown({ mobile, native, ...found }));
    syncRow(row);
    renderNameMatch(input, mobile, found.contactName || '', changed);
}

/**
 * The names a known number goes by, best first: the party on the loaded bills (so Dues stays one
 * person), then the phone contact's name when it is another one.
 * @param {string} mobile
 * @param {string} contactName
 * @returns {string[]}
 */
function knownNames(mobile, contactName) {
    const state = /** @type {any} */ (AppState);
    const party = partyForPhone(mobile, [state.purchaseHistory, state.retailSalesHistory, state.salesHistory]);
    const names = party ? [party] : [];
    if (contactName && !names.some(n => sameParty(n, contactName))) names.push(contactName);
    return names;
}

/** Name fields with a suggestion list (party-suggest.js): filled through it, so the list stays closed. */
const SUGGEST_KIND = Object.freeze(/** @type {Record<string, 'purchase'|'retail'>} */ ({ customerName: 'purchase', saleCustomerName: 'retail' }));

/** @param {HTMLInputElement} nameEl @param {string} name */
function putName(nameEl, name) {
    const kind = SUGGEST_KIND[nameEl.id];
    if (kind) {
        fillPartyName(kind, name);
        return;
    }
    nameEl.value = name;
    nameEl.dispatchEvent(new Event('input', { bubbles: true }));
    nameEl.dispatchEvent(new Event('change', { bubbles: true }));
}

/** @param {string} cls @param {string} label @param {() => void} onClick */
function matchButton(cls, label, onClick) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `btn btn-sm ${cls}`;
    b.textContent = label;
    b.addEventListener('click', onClick);
    return b;
}

/** A sentence with one name in bold: the catalogue text around {name}. @param {string} key @param {Object} params @param {string} name */
function sentenceWithName(key, params, name) {
    const mark = '\u0001';
    const [before, after = ''] = t(key, { ...params, name: mark }).split(mark);
    const p = document.createElement('span');
    const b = document.createElement('strong');
    b.textContent = name;
    p.append(before, b, after);
    return p;
}

/**
 * "Use this name?" under the Phone field (D-126): the number is a known party or contact under another
 * name than the one on the form. With no name typed yet and the number just entered, the known name
 * is filled in without asking. Never for a UPI ID, after "Keep mine" for that number on this bill, or
 * on a saved bill opened to edit until its phone is changed.
 * @param {HTMLInputElement} input the Phone field
 * @param {string} mobile '' when the field holds no mobile number
 * @param {string} contactName the phone contact's name for the number ('' when unknown)
 * @param {boolean} changed the number was just entered or changed
 */
export function renderNameMatch(input, mobile, contactName, changed) {
    const box = document.getElementById(`${input.id}Match`);
    const row = parts(input.id).row;
    const nameEl = byId(NAME_OF[input.id] || '');
    if (!box || !row || !nameEl) return;
    const hide = () => { box.hidden = true; box.replaceChildren(); };
    if (!mobile || row.dataset.matchKept === mobile) return hide();
    if (row.dataset.editing === '1' && row.dataset.editMobile === mobile) return hide();
    const names = knownNames(mobile, contactName);
    const typed = nameEl.value.trim();
    if (!names.length || (typed && sameParty(names[0], typed))) return hide();
    if (!typed) {
        if (changed) putName(nameEl, names[0]);
        return hide();
    }
    const others = names.filter(n => !sameParty(n, typed));
    const use = (/** @type {string} */ name) => () => {
        row.dataset.matchKept = mobile;
        hide();
        putName(nameEl, name);
    };
    const phoneText = `${mobile.slice(0, 5)} ${mobile.slice(5)}`;
    const first = document.createElement('p');
    first.append(sentenceWithName('ui.billing.phone_match', { phone: phoneText }, others[0]),
        matchButton('btn-tonal', t('ui.billing.phone_match_use'), use(others[0])),
        matchButton('btn-ghost', t('ui.billing.phone_match_keep'), () => { row.dataset.matchKept = mobile; hide(); }));
    const lines = [first];
    if (others[1]) {
        const second = document.createElement('p');
        second.append(sentenceWithName('ui.billing.phone_match_contact', {}, others[1]),
            matchButton('btn-ghost', t('ui.billing.phone_match_use_contact'), use(others[1])));
        lines.push(second);
    }
    box.dataset.mobile = mobile;
    box.replaceChildren(...lines);
    box.hidden = false;
}

/**
 * A new or reopened bill on the form: the WhatsApp toggle and the group tick back to this phone's last
 * choices (off for a saved bill opened to edit: fixing a bill doesn't send it again unless switched on),
 * Save to contacts the same way
 * (first time on), both shown for the field's value.
 * @param {string} phoneId
 * @param {{editing?: boolean}} [opts]
 * @returns {Promise<void>}
 */
export function resetSendTicks(phoneId, { editing = false } = {}) {
    const { row, wa, group, contact } = parts(phoneId);
    setWa(wa, !editing && sendWhatsAppDefault());
    if (group) group.checked = !editing && sendGroupDefault();
    if (contact) contact.checked = !editing && saveContactDefault();
    if (row) {
        row.dataset.ready = '1';
        delete row.dataset.mobile;
        delete row.dataset.matchKept;
        row.dataset.editing = editing ? '1' : '';
        row.dataset.editMobile = editing ? sendMobile(byId(phoneId)?.value) : '';
    }
    return syncSendTicks(byId(phoneId));
}

/**
 * What the toggle and ticks ask for, read before the save clears the form: only ticks that are shown and
 * ticked, the customer's only while its toggle is enabled (a mobile number in the Phone field) and ON.
 * @param {string} nameId the form's name field
 * @returns {SendChoices}
 */
export function sendChoices(nameId) {
    const phoneId = PHONE_FIELD_OF[nameId] || '';
    readyTicks();
    const { wa, group, contact } = parts(phoneId);
    // Only a toggle the person could switch on: a number filled in by the save itself (Ctrl+S in the name box) sends nothing
    const waOn = waPressed(wa) && !wa?.closest('[hidden]');
    // The number as the save will read it: an auto-filled one is worked out again for the name first
    const before = byId(phoneId)?.value;
    if (partyPhoneText(nameId) !== String(before ?? '').trim()) syncSendTicks(byId(phoneId)).catch(() => {});
    const mobile = sendMobile(byId(phoneId)?.value);
    const on = (/** @type {HTMLInputElement|null} */ box) => !!box?.checked && !box.closest('label')?.hidden && !box.closest('[hidden]');
    return {
        mobile,
        wa: waOn && !!mobile,
        group: on(group) && !!waGroupName(),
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
 * the number's WhatsApp chat, then to the group. Nothing for no bill (a save that failed or was not
 * confirmed) or a draft; nothing for the customer when the saved number is not the one ticked for.
 * @param {SendChoices|null|undefined} choices from sendChoices before the save
 * @param {any} bill the saved bill, as the save returned it
 * @param {string} kind 'purchase' | 'retail' | 'wholesale'
 * @returns {Promise<void>}
 */
export function afterBillSaved(choices, bill, kind) {
    if (!choices || !bill || bill.isDraft || (!choices.wa && !choices.group && !choices.contact)) return Promise.resolve();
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
    const sameNumber = !!mobile && mobile === choices.mobile;
    try {
        if (choices.contact && sameNumber) {
            const name = nameWithoutPhone(String(bill.customerName || '')).trim();
            const result = name ? await saveToContacts({ name, mobile }, window) : 'error';
            const toast = CONTACT_TOAST[/** @type {keyof typeof CONTACT_TOAST} */ (result)];
            if (result === 'denied') {
                // Refused: off from now on on this phone, so the next saves don't ask again until ticked
                rememberSaveContact(false);
                document.querySelectorAll('[data-save-contact]').forEach(b => { /** @type {HTMLInputElement} */ (b).checked = false; });
            }
            if (!name) UIManager.showToast(t('msg.bill_send.contact_no_name'), 'warning');
            else if (toast) UIManager.showToast(t(toast[0]), toast[1]);
        }
        const toCustomer = choices.wa && sameNumber;
        const cover = toCustomer && choices.group && /** @type {any} */ (window).Capacitor?.isNativePlatform?.() ? watchCover() : null;
        let back = true;
        try {
            const how = toCustomer ? await sendPicture(bill, kind, { pictureOnly: true }) : undefined;
            if (cover) back = await backFromWhatsApp(cover, how);
        } finally {
            cover?.stop();
        }
        if (choices.group) {
            if (!back) {
                tellWhenBack(t('msg.bill_send.group_later'));
                return;
            }
            const name = waGroupName();
            await sendPicture(bill, kind, { pickChat: true }, name ? t('msg.bill_send.pick_group', { name }) : t('msg.bill_send.pick_group_any'));
        }
    } catch (err) {
        console.warn('After-save send failed:', /** @type {any} */ (err)?.name || 'error');
    }
}

/**
 * The saved bill's picture to WhatsApp; a browser that would refuse it now gets a message instead.
 * @param {any} bill @param {string} kind
 * @param {{pictureOnly?: boolean, pickChat?: boolean}} to
 * @param {string} [note] shown just before WhatsApp opens
 * @returns {Promise<string|undefined>} how it went (shareBillImage); undefined: not tried
 */
async function sendPicture(bill, kind, to, note = '') {
    if (!webShareAllowed()) {
        UIManager.showToast(t('msg.bill_send.tap_whatsapp'), 'info');
        return undefined;
    }
    if (note) UIManager.showToast(note, 'info');
    const type = reprintType(bill, kind);
    return shareBillImage({ ...buildReprintPayload(bill, type), isCopy: false }, {
        type, text: buildBillShareText(bill, type, { copy: false, catalogue: /** @type {any} */ (AppState).items }), ...to
    });
}

/**
 * Follows whether another app (WhatsApp, or Android asking which WhatsApp) is over Bahi, from before it is
 * opened: Android's question covers the app without hiding it, so the window's focus counts too.
 */
function watchCover() {
    let covered = document.hidden;
    let wasCovered = covered;
    let changed = () => {};
    const set = (/** @type {boolean} */ on) => {
        covered = on;
        wasCovered = wasCovered || on;
        changed();
    };
    const onBlur = () => set(true);
    const onFocus = () => set(document.hidden);
    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    /** @param {() => boolean} test @param {number} ms @returns {Promise<boolean>} false: not within `ms` */
    const until = (test, ms) => new Promise(resolve => {
        const end = (/** @type {boolean} */ ok) => {
            clearTimeout(timer);
            changed = () => {};
            resolve(ok);
        };
        const timer = setTimeout(() => end(false), ms);
        changed = () => { if (test()) end(true); };
        changed();
    });
    return {
        /** Only what covers the app from now on counts (a notification pulled down while the picture was drawn doesn't). */
        restart: () => { wasCovered = covered; },
        left: (/** @type {number} */ ms) => until(() => wasCovered, ms),
        back: (/** @type {number} */ ms) => until(() => !covered, ms),
        stop() {
            window.removeEventListener('blur', onBlur);
            window.removeEventListener('focus', onFocus);
            document.removeEventListener('visibilitychange', onFocus);
        }
    };
}

/**
 * In the Android app, opening WhatsApp answers at once: the group's send waits until WhatsApp has covered
 * the app and the person is back, or it would open over the customer's chat before Send was tapped.
 * @param {ReturnType<typeof watchCover>} cover @param {string|undefined} how the customer's send, as shareBillImage answered
 * @returns {Promise<boolean>} false: the group is left to the saved bill's WhatsApp button
 */
async function backFromWhatsApp(cover, how) {
    const opened = how === 'whatsapp';
    cover.restart();
    // Never covered: fine when WhatsApp did not open; when it did (a slow phone), opening another now could cover it
    if (!await cover.left(opened ? OPEN_WAIT_MS : LEAVE_WAIT_MS)) return !opened;
    const left = Date.now();
    return await cover.back(BACK_WAIT_MS) && Date.now() - left <= BACK_WAIT_MS;
}

/** A message the person sees: once they are back, when another app is over this one. @param {string} text */
function tellWhenBack(text) {
    if (!document.hidden) {
        UIManager.showToast(text, 'info');
        return;
    }
    const show = () => {
        if (document.hidden) return;
        document.removeEventListener('visibilitychange', show);
        UIManager.showToast(text, 'info');
    };
    document.addEventListener('visibilitychange', show);
}

let bound = false;

/** Once: the toggle's and ticks' choices are remembered on this phone, and each form starts with them. */
export function bindSendTicks() {
    if (bound || typeof document === 'undefined') return;
    bound = true;
    readyTicks();
    window.addEventListener('aadhat:tabshown', readyTicks);
    document.addEventListener('click', (e) => {
        const btn = /** @type {HTMLElement|null} */ (e.target)?.closest?.('[data-send-wa]');
        if (btn) tapWaToggle(/** @type {HTMLButtonElement} */ (btn));
    });
    document.addEventListener('change', (e) => {
        const el = /** @type {HTMLInputElement} */ (e.target);
        if (el?.matches?.('[data-send-group]')) rememberSendGroup(el.checked);
        else if (el?.matches?.('[data-save-contact]')) rememberSaveContact(el.checked);
        else if (el?.id && PHONE_FIELD_OF[el.id]) {
            // Another name typed: the "Use this name?" line follows it
            const phone = byId(PHONE_FIELD_OF[el.id]);
            if (phone) syncSendTicks(phone).catch(() => {});
        }
    });
}
