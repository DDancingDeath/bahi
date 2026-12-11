/**
 * @fileoverview Bill details extras shared by History and Wholesale › History:
 * the "Voided" banner (#75), "Edited N× · View changes" and its list (#121),
 * the reason dialog for a void or an edit, and which action buttons
 * (Edit, Void, Delete permanently, Reprint, Share) the open bill shows.
 * @module ui/bill-status
 */

import { Helpers } from '../utils/helpers.js';
import { t } from '../i18n/index.js';
import { isActiveBill } from '../utils/money.js';
import { cleanReason, describeEdit, editCountOf, editHeading, editReasonOf, REASON_MAX } from '../utils/bill-edits.js';
import { formatDayTime } from '../utils/dates.js';
import { accessFor, canDeleteBillWith, canEditBillWith, canVoidBillWith } from '../utils/role-access.js';
import { billDateOf } from '../utils/history-filters.js';
import { ageInDays, dueTone } from '../utils/aging.js';
import { moneyHtml } from './components.js';
import { UIManager } from './ui-manager.js';

const L = (key, params) => Helpers.escapeHtml(t(key, params));

/**
 * Banner at the top of a voided bill's details: chip, reason, who and when.
 * @param {Object} bill
 * @returns {string} HTML ('' for a bill that counts)
 */
export function voidedBannerHtml(bill) {
    if (isActiveBill(bill)) return '';
    const when = formatDayTime(bill.voidedAt);
    const by = bill.voidedByName || '';
    const line = by ? L('ui.void.by_line', { name: by, when: when || '—' }) : (when ? L('ui.void.when_line', { when }) : '');
    return `<div class="notice bill-voided-notice" role="status">
        <span class="voided-chip">${L('ui.void.chip')}</span>
        <div class="bill-voided-notice__reason">${L('ui.void.reason_line', { reason: bill.voidReason || '—' })}</div>
        ${line ? `<div class="bill-voided-notice__by">${line}</div>` : ''}
    </div>`;
}

/**
 * The bill's note (its comments) as a plain row in the details sheet (NEW-13): a note is not a warning.
 * @param {Object} bill
 * @returns {string} HTML ('' for a bill without a note)
 */
export function billNoteHtml(bill) {
    const note = String(bill?.comments ?? '').trim();
    if (!note) return '';
    return `<section class="bill-view-sec bill-view-note">
        <div class="row"><div class="row-main">
            <div class="row-meta">${L('ui.wholesale.comments')}</div>
            <div class="bill-view-note-text">${Helpers.escapeHtml(note)}</div>
        </div></div>
    </section>`;
}

/**
 * "Edited 2× · View changes" (nothing for a bill never edited). The changes
 * are read only when tapped.
 * @param {Object} bill
 * @param {string} onclick safe inline handler
 * @returns {string} HTML
 */
export function editsRowHtml(bill, onclick) {
    const n = editCountOf(bill);
    if (!n) return '';
    return `<div class="bill-edits" id="billEditsBox">
        <span class="bill-edits__count">${L('ui.edits.edited_times', { count: n })}</span>
        <span aria-hidden="true">·</span>
        <button type="button" class="bill-edits__view" id="billEditsToggle" data-onclick="${onclick}">${L('ui.edits.view_changes')}</button>
        <div class="bill-edits__list" id="billEditsList" hidden></div>
    </div>`;
}

/**
 * Fills the edits list: one block per edit (who, when, the reason when one was given, what changed).
 * @param {HTMLElement} list
 * @param {Array<Object>} edits stored edit records, oldest first
 */
export function renderEditsList(list, edits) {
    if (!list) return;
    if (!edits.length) {
        list.innerHTML = `<p class="bill-edits__empty">${L('ui.edits.none_found')}</p>`;
        return;
    }
    // The reason is optional (D-102): an edit without one shows no Reason line
    const reasonLine = (/** @type {*} */ e) => {
        const why = String(e.reason ?? '').trim();
        return why ? `<div class="bill-edit__reason">${L('ui.edits.reason', { reason: why })}</div>` : '';
    };
    list.innerHTML = edits.map(e => `
        <div class="bill-edit">
            <div class="bill-edit__head">${Helpers.escapeHtml(editHeading(e))}</div>
            ${reasonLine(e)}
            <ul class="bill-edit__changes">${describeEdit(e).map(s => `<li>${Helpers.escapeHtml(s)}</li>`).join('')}</ul>
        </div>`).join('');
}

/**
 * Asks for a reason (an expense, crew pay or recurring payment void; a bill edit's, optional).
 * Required: too short or cancelled is null. Optional (D-102): '' when none, null only when cancelled.
 * @param {{titleKey: string, explainKey?: string, labelKey: string, confirmKey?: string, danger?: boolean, leadHtml?: string, optional?: boolean}} keys
 *   confirmKey: the confirm button's verb ("Void bill"); danger: a destructive confirm; leadHtml: trusted, escaped HTML shown first
 * @returns {Promise<?string>}
 */
export async function askReason({ titleKey, explainKey, labelKey, confirmKey, danger = false, leadHtml = '', optional = false }) {
    const html = `${leadHtml}${explainKey ? `<p>${L(explainKey)}</p>` : ''}
        <div class="field">
            <label for="reasonInput">${L(labelKey)}</label>
            <textarea id="reasonInput" class="input" rows="2" maxlength="${REASON_MAX}"></textarea>
        </div>`;
    const ok = await UIManager.showModalWithHtml(html, t(titleKey), true, { confirmLabel: confirmKey ? t(confirmKey) : '', danger });
    if (!ok) return null;
    const typed = /** @type {?HTMLTextAreaElement} */ (document.getElementById('reasonInput'))?.value;
    if (optional) return editReasonOf(typed);
    const reason = cleanReason(typed);
    if (!reason) {
        UIManager.showToast(t('msg.edits.reason_required'));
        return null;
    }
    return reason;
}

export const VOID_REASON_KEYS = Object.freeze(['ui.void.r_wrong', 'ui.void.r_duplicate', 'ui.void.r_cancelled', 'ui.void.r_other']);

/**
 * The stored reason of a delete (void): the chosen chip and the note, either may be empty.
 * @param {?string} chip a chip's label
 * @param {*} note
 * @returns {string} '' when neither is given
 */
export function voidReasonText(chip, note) {
    return [String(chip ?? '').trim(), String(note ?? '').trim()].filter(Boolean).join(' · ').slice(0, REASON_MAX);
}

/**
 * Confirms deleting (voiding) a bill (owner, 2026-12-10): the reason is optional, one tap on a chip
 * (Wrong entry · Duplicate · Cancelled · Other) and / or a short note.
 * @returns {Promise<?string>} the reason ('' when none), null when cancelled
 */
export async function askVoidReason() {
    const chips = VOID_REASON_KEYS.map(k => `<button type="button" class="chip" aria-pressed="false" data-void-reason="${L(k)}">${L(k)}</button>`).join('');
    const html = `<p>${L('ui.void.explain')}</p>
        <div class="void-reasons" role="group" aria-label="${L('ui.void.reason_label')}">${chips}</div>
        <div class="field">
            <label for="voidNoteInput">${L('ui.void.note_label')}</label>
            <input id="voidNoteInput" class="input" type="text" maxlength="${REASON_MAX}" autocomplete="off">
        </div>`;
    const shown = UIManager.showModalWithHtml(html, t('ui.void.title'), true, { confirmLabel: t('ui.void.confirm'), danger: true });
    const group = document.querySelector('#modalMessage .void-reasons');
    group?.addEventListener('click', (e) => {
        const chip = /** @type {?HTMLElement} */ (/** @type {HTMLElement} */ (e.target).closest?.('[data-void-reason]'));
        if (!chip) return;
        const on = chip.getAttribute('aria-pressed') !== 'true';
        group.querySelectorAll('[data-void-reason]').forEach(c => c.setAttribute('aria-pressed', String(c === chip && on)));
    });
    const ok = await shown;
    if (!ok) return null;
    const chosen = document.querySelector('#modalMessage [data-void-reason][aria-pressed="true"]');
    return voidReasonText(chosen?.getAttribute('data-void-reason'), /** @type {?HTMLInputElement} */ (document.getElementById('voidNoteInput'))?.value);
}

/**
 * A payment amount in the bill details: in ink; a due older than 30 / 90 days is a toned tag (dueTone, as History's Due tag).
 * @param {Object} bill
 * @param {number} amount
 * @param {boolean} [due]
 * @returns {string} HTML
 */
export function payAmountHtml(bill, amount, due = false) {
    const date = due ? billDateOf(bill) : null;
    const tone = due ? dueTone(date ? ageInDays(date) : null, amount) : '';
    return tone ? `<span class="tag ${Helpers.escapeHtml(tone)}">${moneyHtml(amount)}</span>` : `<span class="row-amt">${moneyHtml(amount)}</span>`;
}

/**
 * The bill details title, "Bill #P…", with the party under it.
 * @param {*} billNumber
 * @param {*} party
 */
export function setBillDetailsTitle(billNumber, party) {
    const title = document.getElementById('billDetailsTitle');
    const sub = document.getElementById('billDetailsParty');
    if (title) title.textContent = t('ui.outstanding.bill_no', { billNumber: String(billNumber ?? '') });
    if (sub) {
        const name = String(party ?? '').trim();
        sub.textContent = name;
        sub.hidden = !name;
    }
}

/**
 * Shows the action buttons this user may use on the open bill: Edit (not for
 * wholesale or voided bills), Void, Delete permanently (owner, voided bills),
 * Reprint and Share (not for voided bills).
 * @param {Object} bill
 * @param {{uid: string, role: string, raw: Object}} who
 * @param {{editable?: boolean}} [opts] editable: this kind of bill can be edited here
 */
export function setBillActions(bill, who, { editable = true } = {}) {
    const show = (id, on, locked = null) => {
        const el = document.getElementById(id);
        if (!el) return;
        el.style.display = on ? '' : 'none';
        el.hidden = !on;
        if (locked === null) return;
        // Edit / Void: a locked button is greyed with "🔒 Edit window closed"; a tap only explains the window
        el.classList.toggle('bill-action-locked', on && locked);
        if (on && locked) {
            el.setAttribute('aria-disabled', 'true');
            el.dataset.lockedLabel = t('ui.bill.edit_window_closed');
            el.title = t('ui.bill.edit_window_closed');
        } else {
            el.removeAttribute('aria-disabled');
            delete el.dataset.lockedLabel;
            el.removeAttribute('title');
        }
    };
    const active = isActiveBill(bill);
    // #124: past the edit window, Edit / Void stay visible but locked for those who could act inside it
    const role = who?.role;
    const mine = !!bill?.userId && bill.userId === who?.uid;
    // Only when the role has a window at all (editDays 0 = never: the buttons stay hidden)
    const hasWindow = accessFor(role, who?.raw).editDays > 0;
    const canEdit = editable && canEditBillWith(bill, who);
    const canVoid = canVoidBillWith(bill, who);
    const lockedEdit = !canEdit && editable && active && hasWindow && (role === 'manager' || mine);
    const lockedVoid = !canVoid && active && hasWindow && mine;
    show('billEditBtn', canEdit || lockedEdit, lockedEdit);
    show('billVoidBtn', canVoid || lockedVoid, lockedVoid);
    show('billDeleteBtn', canDeleteBillWith(bill, who));
    show('billReprintBtn', active);
    show('billShareBtn', active);
}
