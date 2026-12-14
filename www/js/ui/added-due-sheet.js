/**
 * @fileoverview Dues › ＋ Add due (D-107): a sheet to add a due by hand (an advance given to a supplier, money
 * someone took from the shop, money the shop owes someone, a balance carried over), and to change or delete one.
 * Party (the names on the bills, or a new one), They owe us (the default) / We owe them, amount (whole ₹), date
 * (today by default), an optional note and how the money moved: Cash / Online / No money moved. Saved with the
 * sales (they owe us) or the purchases (we owe them) as a balance record (utils/added-dues.js): Dues, aging,
 * reminders, statements and Record payment work on it; the money it moved counts in the drawer (C11), Today
 * (T6–T9) and Money (M12, M13). Changing one keeps its direction and how the money moved; Delete needs no reason
 * (D-082, D-102) and is refused while payments are recorded on it, as for a bill.
 * @module ui/added-due-sheet
 */

import { AppState } from '../utils/state.js';
import { FirebaseService } from '../firebase/firestore-service.js';
import { UIManager, buildSheet, openSheet, closeSheet } from './ui-manager.js';
import { Helpers } from '../utils/helpers.js';
import { AuditService } from '../services/audit.js';
import { icon } from './icons.js';
import { infoTipHtml } from './info-tip.js';
import { t } from '../i18n/index.js';
import { billTotal, formatRupees, isActiveBill } from '../utils/money.js';
import { toLocalISODate } from '../utils/dates.js';
import { billDayRange, billTimeFor, validateBillDay } from '../utils/bill-date.js';
import { allowBackdatedCash } from './bill-date-input.js';
import { partyEntries } from '../utils/party-match.js';
import { canEditBillWith, canVoidBillWith, can } from '../utils/role-access.js';
import { friendlyError } from '../utils/friendly-error.js';
import {
    ADDED_DUE_COLLECTION, ADDED_DUE_NOTE_MAX, ADDED_DUE_TYPE, addedDueDirection, addedDueEdit, addedDueMode, addedDueNote,
    addedDueRecord, addedDueSettled, isAddedDue, validateAddedDue
} from '../utils/added-dues.js';

const esc = (/** @type {*} */ s) => Helpers.escapeHtml(String(s ?? ''));

/** Whether the signed-in role may add a due: everyone who may record a payment on Dues (U-20). */
export function canAddDue() {
    return ['owner', 'manager', 'staff'].includes(/** @type {string} */ (AppState.userRole));
}

/** The names on the bills this phone has (purchases and sales), for the party box. */
function partyNames() {
    const sales = [...(AppState.retailSalesHistory || [])];
    if (can(/** @type {string} */ (AppState.userRole), 'wholesale', AppState.settings?.roleAccess)) sales.push(...(AppState.salesHistory || []));
    return partyEntries([...(AppState.purchaseHistory || []), ...sales]).map(e => e.name).slice(0, 300);
}

const who = () => ({ uid: AppState.currentUser?.uid, role: /** @type {string} */ (AppState.userRole), raw: AppState.settings?.roleAccess });

export const AddedDueSheet = {
    /** @type {?HTMLElement} */
    overlay: null,
    /** @type {'theyOwe'|'weOwe'} */
    dir: 'theyOwe',
    /** @type {?string} */
    mode: null,
    /** The due being changed ({bill, billType}), or null for a new one. @type {?{bill: Rec, billType: string}} */
    editing: null,
    /** Id of a new due whose save had no answer: the next Save writes the same one. @type {?string} */
    pendingId: null,

    /**
     * Opens the sheet for a new due.
     * @param {{party?: string}} [opts]
     */
    open({ party = '' } = {}) {
        if (!canAddDue()) {
            UIManager.showToast(t('msg.common.access_denied'), 'error');
            return;
        }
        this.build(null, party);
    },

    /**
     * Opens the sheet on a saved added due: change its amount, day and note, or delete it.
     * @param {string} billType 'retail' | 'purchase'
     * @param {string} billId
     */
    openEdit(billType, billId) {
        const list = billType === 'purchase' ? AppState.purchaseHistory : AppState.retailSalesHistory;
        const bill = (list || []).find(b => String(b.id) === String(billId));
        if (!bill || !isAddedDue(bill) || !isActiveBill(bill)) {
            UIManager.showToast(t('msg.common.bill_not_found'));
            return;
        }
        this.build({ bill, billType }, '');
    },

    /**
     * @param {?{bill: Rec, billType: string}} editing
     * @param {string} party
     */
    build(editing, party) {
        this.close();
        this.editing = editing;
        const bill = editing?.bill || null;
        this.dir = bill ? addedDueDirection(bill) : 'theyOwe';
        this.mode = bill ? addedDueMode(bill) : null;
        if (!bill) this.pendingId = null;
        const { overlay, title, body, footer } = buildSheet({ labelId: 'addDueTitle', title: t(bill ? 'ui.dues_add.edit_title' : 'ui.dues_add.title') });
        const head = document.createElement('div');
        head.className = 'dialog-head';
        title.before(head);
        head.appendChild(title);
        title.insertAdjacentHTML('beforeend', ` ${infoTipHtml(t('ui.dues_add.help'))}`);
        const x = document.createElement('button');
        x.type = 'button';
        x.className = 'btn btn-ghost btn-icon';
        x.dataset.dismiss = '';
        x.setAttribute('aria-label', t('ui.common.close'));
        x.title = t('ui.common.close');
        x.innerHTML = icon('x');
        x.addEventListener('click', () => this.close());
        head.appendChild(x);

        const range = billDayRange({ role: /** @type {string} */ (AppState.userRole), roleAccess: AppState.settings?.roleAccess });
        const day = bill ? toLocalISODate(new Date(Number(bill.timestamp) || Date.now())) : range.max;
        const seg = (/** @type {string} */ name, /** @type {Array<[string, string]>} */ opts, /** @type {?string} */ on, /** @type {string} */ label) =>
            `<div class="add-due-group"><div class="seg" role="group" aria-label="${esc(label)}">${opts.map(([v, k]) =>
                `<button type="button" data-due-${esc(name)}="${esc(v)}" aria-pressed="${String(v === on)}"${bill ? ' disabled' : ''}>${esc(t(k))}</button>`).join('')}</div></div>`;
        body.classList.add('add-due');
        body.innerHTML = `
            <div class="field-float">
                <label for="addDueParty">${esc(t('ui.dues_add.party'))}</label>
                <input type="text" class="input" id="addDueParty" list="addDuePartyList" autocomplete="off" enterkeyhint="next" maxlength="120"
                    value="${esc(bill ? bill.customerName || '' : party)}"${bill ? ' readonly' : ''}>
                <datalist id="addDuePartyList">${bill ? '' : partyNames().map(n => `<option value="${esc(n)}"></option>`).join('')}</datalist>
            </div>
            ${seg('dir', [['theyOwe', 'ui.dues_add.they_owe'], ['weOwe', 'ui.dues_add.we_owe']], this.dir, t('ui.dues_add.direction'))}
            <div class="add-due-line">
                <div class="adorn add-due-amount">
                    <span class="adorn-pre" aria-hidden="true">₹</span>
                    <input type="text" class="input" id="addDueAmount" inputmode="numeric" pattern="[0-9]*" autocomplete="off" enterkeyhint="next" data-money
                        placeholder="0" aria-label="${esc(t('ui.dues_add.amount'))}" value="${bill ? esc(String(billTotal(bill))) : ''}">
                </div>
                <input type="date" class="input add-due-date" id="addDueDate" value="${esc(day)}" max="${esc(range.max)}"${range.min ? ` min="${esc(range.min)}"` : ''}
                    aria-label="${esc(t('ui.dues_add.date'))}">
            </div>
            <p class="row-meta add-due-label">${esc(t('ui.dues_add.how'))}</p>
            ${seg('mode', [['cash', 'ui.dues_add.mode_cash'], ['online', 'ui.dues_add.mode_online'], ['none', 'ui.dues_add.mode_none']], this.mode, t('ui.dues_add.how'))}
            <div class="field-float">
                <label for="addDueNote">${esc(t('ui.dues_add.note'))}</label>
                <input type="text" class="input" id="addDueNote" enterkeyhint="done" maxlength="${esc(ADDED_DUE_NOTE_MAX)}"
                    placeholder="${esc(t('ui.dues_add.note_ph'))}" value="${esc(bill ? addedDueNote(bill) : '')}">
            </div>
            <p class="notice info add-due-effect" id="addDueEffect" aria-live="polite"></p>
            ${bill && addedDueSettled(bill) > 0 ? `<p class="row-meta">${esc(t('ui.dues_add.settled_so_far', { amount: formatRupees(addedDueSettled(bill)) }))}</p>` : ''}`;
        body.querySelectorAll('[data-due-dir]').forEach(b => b.addEventListener('click', () => this.setDir(/** @type {HTMLElement} */ (b).dataset.dueDir || 'theyOwe')));
        body.querySelectorAll('[data-due-mode]').forEach(b => b.addEventListener('click', () => this.setMode(/** @type {HTMLElement} */ (b).dataset.dueMode || 'none')));
        body.querySelector('#addDueAmount')?.addEventListener('input', () => this.renderEffect());
        body.querySelector('#addDueNote')?.addEventListener('keydown', (e) => {
            if (/** @type {KeyboardEvent} */ (e).key === 'Enter') { e.preventDefault(); this.save(); }
        });
        if (bill && canVoidBillWith(bill, who())) {
            const del = document.createElement('button');
            del.type = 'button';
            del.className = 'btn btn-ghost add-due-delete';
            del.id = 'addDueDelete';
            del.textContent = t('ui.dues_add.delete');
            del.addEventListener('click', () => this.remove());
            footer.appendChild(del);
        }
        const save = document.createElement('button');
        save.type = 'button';
        save.className = 'btn btn-primary';
        save.id = 'addDueSave';
        save.textContent = t('ui.common.save');
        save.addEventListener('click', () => this.save());
        footer.appendChild(save);
        overlay.id = 'addDueSheet';
        overlay.addEventListener('click', (e) => { if (e.target === overlay) this.close(); });
        document.body.appendChild(overlay);
        this.overlay = overlay;
        this.renderEffect();
        openSheet(overlay, { focus: /** @type {HTMLElement} */ (body.querySelector(bill ? '#addDueAmount' : '#addDueParty')) });
    },

    close() {
        if (!this.overlay) return;
        closeSheet(this.overlay);
        this.overlay.remove();
        this.overlay = null;
    },

    /** @param {string} dir */
    setDir(dir) {
        if (this.editing) return;
        this.dir = dir === 'weOwe' ? 'weOwe' : 'theyOwe';
        this.overlay?.querySelectorAll('[data-due-dir]').forEach(b => b.setAttribute('aria-pressed', String(/** @type {HTMLElement} */ (b).dataset.dueDir === this.dir)));
        this.renderEffect();
    },

    /** @param {string} mode */
    setMode(mode) {
        if (this.editing) return;
        this.mode = ['cash', 'online', 'none'].includes(mode) ? mode : null;
        this.overlay?.querySelectorAll('[data-due-mode]').forEach(b => b.setAttribute('aria-pressed', String(/** @type {HTMLElement} */ (b).dataset.dueMode === this.mode)));
        this.renderEffect();
    },

    /** One line saying what the save does to the due and to the money (cash drawer / online). */
    renderEffect() {
        const el = this.overlay?.querySelector('#addDueEffect');
        if (!el) return;
        const typed = /** @type {HTMLInputElement} */ (this.overlay?.querySelector('#addDueAmount'))?.value || '';
        const check = validateAddedDue({ party: 'x', dir: this.dir, amount: typed, mode: this.mode || 'none' });
        const amount = check.ok ? formatRupees(check.amount) : '₹…';
        const mode = this.mode || 'pick';
        el.textContent = t(`ui.dues_add.effect_${this.dir === 'weOwe' ? 'we' : 'they'}_${mode}`, { amount });
    },

    save() {
        return Helpers.runExclusive('add-due', '#addDueSave', () => (this.editing ? this.saveEdit() : this.saveNew()));
    },

    /** The form's values. */
    read() {
        const box = this.overlay;
        const val = (/** @type {string} */ id) => /** @type {HTMLInputElement} */ (box?.querySelector(id))?.value || '';
        return { party: val('#addDueParty').trim(), amount: val('#addDueAmount'), day: val('#addDueDate'), note: val('#addDueNote').trim() };
    },

    /** @param {string} key @param {string} [field] */
    refuse(key, field) {
        UIManager.showToast(t(key), 'warning');
        const id = { party: '#addDueParty', amount: '#addDueAmount', note: '#addDueNote' }[/** @type {string} */ (field)];
        if (id) /** @type {HTMLElement} */ (this.overlay?.querySelector(id))?.focus?.();
        return false;
    },

    async saveNew() {
        if (!this.overlay) return false;
        const f = this.read();
        const check = validateAddedDue({ party: f.party, dir: this.dir, amount: f.amount, mode: this.mode || '', note: f.note });
        if (!check.ok) return this.refuse(check.key, check.field);
        const now = new Date();
        const dayProblem = validateBillDay(f.day, { role: AppState.userRole, roleAccess: AppState.settings?.roleAccess, now });
        if (dayProblem) return this.refuse(dayProblem.key);
        if (typeof navigator !== 'undefined' && navigator.onLine === false) return this.refuse('msg.dues_add.internet_required');
        // Cash on an earlier day: as on a bill (#147), that day's drawer may already be counted
        if (!(await allowBackdatedCash(f.day, this.mode === 'cash' ? check.amount : 0))) return false;
        if (!this.pendingId) this.pendingId = Helpers.generateId();
        const record = addedDueRecord({
            id: this.pendingId, party: f.party, dir: this.dir, amount: check.amount, mode: /** @type {string} */ (this.mode), note: f.note,
            at: billTimeFor(f.day, now), enteredAt: now.getTime(),
            userId: AppState.currentUser?.uid || 'unknown', userName: AppState.userName || AppState.currentUser?.email || 'User'
        });
        const collKey = ADDED_DUE_COLLECTION[this.dir];
        const audit = {
            id: `due_${record.id}`,
            data: AuditService.entry(AuditService.ACTIONS.ADD_DUE, {
                party: record.customerName, direction: this.dir, amount: check.amount, mode: this.mode, note: f.note, date: f.day
            })
        };
        try {
            UIManager.showLoading();
            await FirebaseService.createAddedDue(collKey, record, audit);
        } catch (error) {
            UIManager.hideLoading();
            console.error('Add due failed:', error);
            UIManager.showToast(t('msg.dues_add.not_saved', { message: friendlyError(error) }), 'error');
            return false;
        }
        UIManager.hideLoading();
        this.pendingId = null;
        this.close();
        UIManager.showToast(t('msg.dues_add.saved', { amount: formatRupees(check.amount), name: record.customerName }));
        UIManager.hapticFeedback?.('success');
        window.app?.outstanding?.afterAddedDue?.(ADDED_DUE_TYPE[this.dir], record.customerName);
        return true;
    },

    async saveEdit() {
        const editing = this.editing;
        if (!this.overlay || !editing) return false;
        const { bill, billType } = editing;
        if (!canEditBillWith(bill, who())) return this.refuse('msg.billing.edit_not_allowed');
        const f = this.read();
        const mode = addedDueMode(bill);
        const check = validateAddedDue({ party: bill.customerName || '-', dir: addedDueDirection(bill), amount: f.amount, mode, note: f.note });
        if (!check.ok) return this.refuse(check.key, check.field);
        const oldDay = toLocalISODate(new Date(Number(bill.timestamp) || 0));
        const now = new Date();
        if (f.day !== oldDay) {
            const dayProblem = validateBillDay(f.day, { role: AppState.userRole, roleAccess: AppState.settings?.roleAccess, now });
            if (dayProblem) return this.refuse(dayProblem.key);
            if (!(await allowBackdatedCash(f.day, mode === 'cash' ? check.amount : 0))) return false;
        }
        if (typeof navigator !== 'undefined' && navigator.onLine === false) return this.refuse('msg.dues_add.internet_required');
        const at = f.day === oldDay ? new Date(Number(bill.timestamp)) : billTimeFor(f.day, now);
        const out = addedDueEdit(bill, { amount: check.amount, at, note: f.note });
        if (!out.ok) {
            UIManager.showToast(t(out.key, { amount: formatRupees(out.settled) }), 'warning');
            return false;
        }
        const updated = { ...out.record, editedAt: now.toISOString(), editedBy: AppState.currentUser?.uid || 'unknown' };
        const audit = AuditService.entry(AuditService.ACTIONS.EDIT_DUE, {
            party: bill.customerName, direction: addedDueDirection(bill), before: Number(bill.total) || 0, amount: check.amount, note: f.note, date: f.day
        });
        try {
            UIManager.showLoading();
            FirebaseService.withLoadedPaymentSignature(updated, FirebaseService.loadedPaymentSignature(bill));
            if (billType === 'purchase') await FirebaseService.updatePurchase(updated, { reason: '', audit });
            else await FirebaseService.updateRetailSale(updated, { reason: '', audit });
        } catch (error) {
            UIManager.hideLoading();
            console.error('Due change failed:', error);
            UIManager.showToast(error?.code === 'conflict' ? t('msg.dues_add.changed_elsewhere') : t('msg.dues_add.not_saved', { message: friendlyError(error) }), 'error');
            return false;
        }
        UIManager.hideLoading();
        this.close();
        UIManager.showToast(t('msg.dues_add.changed'));
        window.app?.outstanding?.afterAddedDue?.(billType, bill.customerName);
        return true;
    },

    /** Delete (void) the due being changed: no reason asked (D-082, D-102); refused while payments are on it. */
    remove() {
        return Helpers.runExclusive('add-due', '#addDueDelete', () => this._remove());
    },

    async _remove() {
        const editing = this.editing;
        if (!editing) return false;
        const { bill, billType } = editing;
        if (!canVoidBillWith(bill, who())) return this.refuse('msg.billing.edit_not_allowed');
        if ((bill.payments || []).length) return this.refuse('msg.dues_add.has_payments');
        const ok = await UIManager.showModal(t('msg.dues_add.delete_confirm', { amount: formatRupees(Number(bill.total) || 0), name: bill.customerName || '' }),
            t('ui.dues_add.delete'), true, { confirmLabel: t('ui.dues_add.delete') });
        if (!ok) return false;
        if (typeof navigator !== 'undefined' && navigator.onLine === false) return this.refuse('msg.dues_add.internet_required');
        try {
            UIManager.showLoading();
            await FirebaseService.voidBill(billType === 'purchase' ? 'purchases' : 'retailSales', bill, '', {
                audit: AuditService.entry(AuditService.ACTIONS.DELETE_DUE, {
                    party: bill.customerName, direction: addedDueDirection(bill), amount: Number(bill.total) || 0, mode: addedDueMode(bill), note: addedDueNote(bill)
                })
            });
        } catch (error) {
            UIManager.hideLoading();
            console.error('Due delete failed:', error);
            UIManager.showToast(error?.code === 'has-payments' ? t('msg.dues_add.has_payments') : t('msg.dues_add.not_saved', { message: friendlyError(error) }), 'error');
            return false;
        }
        UIManager.hideLoading();
        this.close();
        UIManager.showToast(t('msg.dues_add.deleted'));
        window.app?.outstanding?.afterAddedDue?.(billType, bill.customerName);
        return true;
    }
};
