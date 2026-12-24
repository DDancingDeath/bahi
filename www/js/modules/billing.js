/**
 * @fileoverview Billing Core module for coordinating purchase and sale transactions
 * Handles mode switching, item dropdowns, drafts, auto-save, and editing
 * @module modules/billing
 */

import { showAmount } from '../ui/number-input.js';
import { showUndo, hideUndo } from '../ui/undo-bar.js';
import { WeightPhotoDrafts } from '../ui/photo-weights.js';
import { AppState } from '../utils/state.js';
import { printNoteDefault } from '../utils/print-note.js';
import { SecurityMonitor } from '../services/security-monitor.js';
import { on, REFRESH, ITEM_FREQUENCY_CHANGED } from '../utils/events.js';
import { UIManager, buildSheet, closeSheet, openSheet } from '../ui/ui-manager.js';
import { FirebaseService } from '../firebase/firestore-service.js';
import * as BillDrafts from '../firebase/repos/bill-drafts.js';
import { PrinterService } from '../services/printer.js';
import { AuditService } from '../services/audit.js';
import { Helpers } from '../utils/helpers.js';
import { billLabour, isActiveBill, readPayment, saleLabour, sumMoney, formatRupees } from '../utils/money.js';
import { labourTicked } from '../utils/labour.js';
import { hasAdjustment } from '../utils/added-dues.js';
import { buildPaymentSplit, editIgnoreUnder, editKeepsMoney, ignoreDiffUnder, labourWorkingParts, withClearedFromDue } from '../utils/calc/billing.js';
import { BillChecksUI, clearFieldError, warningsNoticeHtml } from '../ui/bill-highlight.js';
import { bindPartySuggest } from '../ui/party-suggest.js';
import { bindPartyPhone, partyPhoneText, partyPhoneTyped, restorePartyPhone, setPartyPhone } from '../ui/party-phone.js';
import { billContactText, withBillContact } from '../utils/party-contact.js';
import { findBillIndex } from '../utils/history-window.js';
import { TIME_MS, AUTO_SAVE_DELAY } from '../utils/constants.js';
import { PurchaseManager } from './purchase.js';
import { RetailSaleManager } from './retail-sale.js';
import { t, tn } from '../i18n/index.js';
import { friendlyError } from '../utils/friendly-error.js';
import { emptyState } from '../ui/components.js';
import { refusedForClock } from '../utils/clock-skew.js';
import { isStorageFullError, saveFailedText, STORAGE_FULL_KEY, SAVED_ON_PHONE_KEY } from '../utils/storage-full.js';
import { accessFor, canEditBillWith } from '../utils/role-access.js';
import { billEditChanges, hasEditChanges } from '../utils/bill-edits.js';
import { askReason } from '../ui/bill-status.js';
import { prepareBillDate, renderBillDateLine, revealBillDate } from '../ui/bill-date-input.js';
import { autoSaveSummary, nextBillNumberHint, restoreFigures } from '../utils/calc/billing.js';
import { formatDateTimeIN, formatDate } from '../utils/dates.js';
import { isArchivedItem } from '../utils/item-catalog.js';
import { billingRates } from '../ui/rate-access.js';
import { onUnsavedBillCheck } from '../ui/navigation.js';

const EDIT_OFFLINE_KEY = 'msg.billing.edit_offline';
const EDIT_TIMEOUT_MS = 20000;

/**
 * Who may edit a bill (firestore.rules canFullyEditBill): owner; a manager any
 * bill, the creator their own, both only within the role's edit window (#87,
 * days set in Roles & access, #84). Legacy bills without userId/createdAt: owner.
 */
export function canEditBill(bill) {
    return canEditBillWith(bill, {
        uid: AppState.currentUser?.uid, role: AppState.userRole, raw: AppState.settings?.roleAccess
    });
}
/** DUE-ADJUST (D-107): a bill with an advance adjusted on it can't be edited; says so. */
function adjustedNoEdit(bill) {
    if (!hasAdjustment(bill)) return false;
    UIManager.showToast(t('msg.dues_add.adjusted_no_edit'), 'warning');
    return true;
}
export const EDIT_NOT_ALLOWED_KEY = 'msg.billing.edit_not_allowed';
export const EDIT_WINDOW_CLOSED_KEY = 'msg.roles.edit_window_closed';

/** Message for a refused edit: the window closed, or not this user's bill. */
export function editRefusedMessage(bill) {
    const role = AppState.userRole;
    const mine = !!bill?.userId && bill.userId === AppState.currentUser?.uid;
    if (role === 'manager' || mine) {
        return t(EDIT_WINDOW_CLOSED_KEY, { days: accessFor(role, AppState.settings?.roleAccess).editDays });
    }
    return t(EDIT_NOT_ALLOWED_KEY);
}

/** Draft fields that make the bill checks treat the form as an edit of `bill` (#37). */
export const editCheckContext = (bill) => ({
    isEdit: true, id: bill.id, editingBill: bill, date: bill.date, enteredAt: bill.enteredAt || bill.timestamp
});

/**
 * The one "Save changes" sheet of an edit (F53): the bill-check warnings (confirmSave with
 * deferWarnings) as a notice above the reason for the edit (#121). The reason box shows only
 * when the edit changes something that is recorded, and is optional (owner, D-102); with
 * neither, it saves at once.
 * @param {Object} bill
 * @param {Object} updated
 * @param {{warnings?: Array<string>, accept?: Function, restore?: Function}} [checks]
 * @returns {Promise<?string>} the reason ('' when none), null when cancelled
 */
export async function askEditReason(bill, updated, checks = null) {
    const warnings = checks?.warnings || [];
    const askWhy = hasEditChanges(billEditChanges(bill, updated));
    let reason = '';
    if (askWhy) {
        reason = await askReason({
            titleKey: 'ui.edits.save_title', explainKey: 'ui.edits.reason_explain', labelKey: 'ui.edits.reason_label',
            confirmKey: 'ui.confirm.save_changes', leadHtml: warningsNoticeHtml(warnings), optional: true
        });
    } else if (warnings.length) {
        const ok = await UIManager.showModalWithHtml(warningsNoticeHtml(warnings), t('ui.edits.save_title'), true,
            { confirmLabel: t('ui.confirm.save_changes') });
        if (!ok) reason = null;
    }
    if (reason === null) checks?.restore?.();
    else checks?.accept?.();
    return reason;
}

// Per-bill "Print comments" toggle: carried through edit, drafts and autosave.
const readPrintComments = (id) => !!document.getElementById(id)?.checked;
function setPrintComments(id, value) {
    const el = document.getElementById(id);
    if (el) el.checked = !!value;
    syncBillNotes(id === 'salePrintComments' ? 'saleComments' : 'billComments');
}

const NOTE_INPUTS = ['billComments', 'saleComments'];

/**
 * Notes and "Print in bill" fold behind "Add note"; a bill that has a note (a draft, a restored
 * or edited bill) shows them open.
 * @param {string} inputId
 * @param {boolean} [open] force open; otherwise open only when there is a note
 */
export function syncBillNotes(inputId, open = false) {
    const input = document.getElementById(inputId);
    const field = input?.closest('.bill-notes');
    if (!field) return;
    // A tick that is only this phone's usual choice does not open the field
    const hasNote = !!input.value.trim() || (!!field.querySelector('input[type="checkbox"]')?.checked && !printNoteDefault());
    const shown = open || hasNote;
    field.hidden = !shown;
    const toggle = field.parentElement?.querySelector('.bill-note-toggle');
    if (toggle) toggle.hidden = shown;
}

/**
 * "Clear bill: 3 lines, ₹16,191?" with Keep as draft (focused) and Clear; Esc / Back keep the bill (U-06).
 * @param {string} summary
 * @param {{editing?: boolean}} [opts] - editing: the form holds an edit (the saved bill stays as it was)
 * @returns {Promise<'draft'|'clear'|'cancel'>}
 */
function askClearBill(summary, { editing = false } = {}) {
    return new Promise((resolve) => {
        const { overlay, body, footer } = buildSheet({
            role: 'alertdialog', labelId: 'clearBillTitle', title: t('ui.billing.clear_title'), describedBy: 'clearBillMessage', className: 'clear-bill-sheet'
        });
        const p = document.createElement('p');
        p.id = 'clearBillMessage';
        p.textContent = summary;
        body.appendChild(p);
        if (editing) {
            const note = document.createElement('p');
            note.textContent = t('msg.billing.clear_edit_note');
            body.appendChild(note);
        }
        let done = false;
        const finish = (/** @type {'draft'|'clear'|'cancel'} */ choice) => {
            if (done) return;
            done = true;
            closeSheet(overlay);
            overlay.remove();
            resolve(choice);
        };
        const button = (cls, text, choice) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = cls;
            b.dataset.choice = choice;
            if (choice === 'cancel') b.dataset.dismiss = '';
            b.textContent = text;
            b.addEventListener('click', () => finish(choice));
            footer.appendChild(b);
            return b;
        };
        button('btn btn-ghost', t('ui.modals.cancel'), 'cancel');
        button('btn btn-danger', t('ui.billing.clear'), 'clear');
        const keep = button('btn btn-primary', t('ui.billing.keep_draft'), 'draft');
        document.body.appendChild(overlay);
        openSheet(overlay, { focus: keep });
    });
}

/** Waits for a bill edit transaction; gives up waiting after EDIT_TIMEOUT_MS. */
export async function commitBillEdit(writePromise) {
    let timer = null;
    try {
        return await Promise.race([
            writePromise,
            new Promise((_, reject) => {
                timer = setTimeout(() => reject(Object.assign(
                    new Error('Saving the edit is taking too long — check the internet connection and try again'),
                    { code: 'edit-timeout' }
                )), EDIT_TIMEOUT_MS);
            })
        ]);
    } finally {
        clearTimeout(timer);
    }
}

/**
 * @type {number|null} Timer ID for auto-save functionality
 * @private
 */
let autoSaveTimer = null;
let autoSaveFullWarnedAt = 0;
let restoring = false;
/** Drafts on the open Drafts sheet (Undo after Delete writes one back). */
let shownDrafts = [];
/** A draft with weights but no lines is kept this long (U-37): long enough for the next shift. */
const EMPTY_DRAFT_KEEP_MS = 24 * 60 * 60 * 1000;

const BILL_COLLECTIONS = { purchase: 'purchases', retail: 'retailSales', wholesale: 'wholesaleSales' };
const historyOf = (billType) => (billType === 'purchase' ? AppState.purchaseHistory
    : billType === 'retail' ? AppState.retailSalesHistory : AppState.salesHistory) || [];

/** One form of an auto-save (`purchase` / `sale`), or a draft / an older auto-save (one form at the top level). */
const formOf = (data, mode) => data?.[mode] || (data?.mode === mode && !data.purchase && !data.sale ? data : null);
const formHasContent = (form) => !!form && ((form.items || []).length > 0 || (form.weights || []).length > 0
    || !!form.typedWeight || !!form.selectedItem || !!form.rate);

/** Entry boxes whose text means a bill is being entered (what an auto-save keeps besides the lines). */
const ENTRY_BOX_IDS = ['billItem', 'billRate', 'newWeight', 'customerName', 'saleItem', 'saleRate', 'saleWeight', 'saleCustomerName'];

/** The saved bill an auto-save or a draft was editing (#93), or null when it holds a new bill. */
function editTargetOf(data) {
    if (!data?.editingBillId) return null;
    const billType = BILL_COLLECTIONS[data.editingBillType] ? data.editingBillType : (data.mode === 'sale' ? 'retail' : 'purchase');
    return {
        id: data.editingBillId === 'unknown' ? null : String(data.editingBillId),
        billType,
        mode: billType === 'retail' ? 'sale' : 'purchase',
        base: data.editingBase || null
    };
}

/** What an edit's form holds besides a draft's fields: the payment rows, the labour and (purchase) its switch. */
const EDIT_FIELDS = {
    purchase: { values: ['onlinePayment', 'cashPayment', 'dueAmount', 'manualLaborCharges'], ticks: ['onlineCheckbox', 'cashCheckbox', 'dueCheckbox', 'autoLaborCharge'] },
    sale: { values: ['saleOnlinePayment', 'saleCashPayment', 'saleDueAmount', 'saleLabour'], ticks: ['saleOnlineCheckbox', 'saleCashCheckbox', 'saleDueCheckbox'] }
};

/** @param {'purchase'|'sale'} mode */
function readEditFields(mode) {
    const { values, ticks } = EDIT_FIELDS[mode];
    const labour = document.getElementById('manualLaborCharges');
    return {
        values: Object.fromEntries(values.map(id => [id, /** @type {?HTMLInputElement} */ (document.getElementById(id))?.value ?? ''])),
        ticks: Object.fromEntries(ticks.map(id => [id, !!/** @type {?HTMLInputElement} */ (document.getElementById(id))?.checked])),
        labourTyped: mode === 'purchase' ? !!labour?.dataset.manuallySet : null
    };
}

/**
 * Puts back what readEditFields read.
 * @param {?{values?: Object<string, string>, ticks?: Object<string, boolean>, labourTyped?: ?boolean}} [fields]
 */
function writeEditFields(fields) {
    if (!fields) return;
    Object.entries(fields.values || {}).forEach(([id, value]) => {
        const el = /** @type {?HTMLInputElement} */ (document.getElementById(id));
        if (el) el.value = value;
    });
    Object.entries(fields.ticks || {}).forEach(([id, on]) => {
        const el = /** @type {?HTMLInputElement} */ (document.getElementById(id));
        if (el) el.checked = on;
    });
    const labour = document.getElementById('manualLaborCharges');
    if (labour && typeof fields.labourTyped === 'boolean') {
        if (fields.labourTyped) labour.dataset.manuallySet = 'true';
        else delete labour.dataset.manuallySet;
    }
}

/**
 * Billing Manager - Coordinates purchase and sale operations
 * @namespace BillingManager
 */
const BillingManager = {
    /**
     * Current billing mode
     * @type {'purchase'|'sale'}
     */
    currentMode: 'purchase',
    
    /**
     * Whether auto-save is enabled
     * @type {boolean}
     */
    autoSaveEnabled: true,
    
    /**
     * Cached item frequency data from database
     * @type {{purchase: Object, sale: Object}}
     */
    itemFrequency: { purchase: {}, sale: {} },

    /**
     * Current bill being edited (undefined if not editing)
     * @type {number|undefined}
     */
    editingBillIndex: undefined,

    /**
     * ID of bill being edited
     * @type {string|undefined}
     */
    editingBillId: undefined,

    /**
     * Type of bill being edited
     * @type {'purchase'|'sale'|undefined}
     */
    editingBillType: undefined,

    /**
     * Payment-state signature of the bill when the editor opened (see FirebaseService.loadedPaymentSignature)
     * @type {?string|undefined}
     */
    editingBillPaymentSig: undefined,
    /** The copy of the bill the editor opened (#127): the save builds on it, never on a newer or older one in memory. */
    editingBill: undefined,

    /**
     * Initialize the billing manager
     */
    init() {
        // Initialize child managers with reference to this
        PurchaseManager.init(this);
        RetailSaleManager.init(this);
        ['billPrintComments', 'salePrintComments'].forEach(id => {
            const box = document.getElementById(id);
            if (box) box.checked = printNoteDefault();
        });
    },

    // -------------------- MODE SWITCHING --------------------

    /**
     * Billing opened from the menu / bottom bar (D-5): starts on Purchase synchronously,
     * so a mode the user taps right after is never switched back by a late timer.
     * A bill being edited keeps its own mode.
     */
    startFromNav() {
        if (this.editingBillIndex !== undefined) return;
        this.switchMode('purchase', { currentTarget: document.getElementById('purchaseModeBtn') });
    },

    /**
     * Switch between purchase and sale modes
     * @param {'purchase'|'sale'} mode - The mode to switch to
     * @param {Event} [event] - The click, if any (the buttons follow the mode either way)
     */
    switchMode(mode, event) {
        hideUndo();
        const purchaseSection = document.getElementById('purchaseSection');
        const saleSection = document.getElementById('saleSection');
        const purchaseBtn = document.getElementById('purchaseModeBtn');
        const saleBtn = document.getElementById('saleModeBtn');
        
        if (!purchaseSection || !saleSection) return;
        
        // Auto-save current mode before switching
        if (this.autoSaveEnabled && this.currentMode !== mode) {
            this.autoSaveToCloud().catch(e => console.warn('Auto-save failed:', e));
        }
        
        // An open mic of the form now hidden is switched off (ui/voice-mic.js)
        if (this.currentMode !== mode) window.dispatchEvent(new CustomEvent('aadhat:billmode', { detail: { mode } }));

        // The buttons follow the mode shown, whoever switched it (a draft passes no event)
        const onBtn = mode === 'sale' ? saleBtn : purchaseBtn;
        [purchaseBtn, saleBtn].forEach(btn => {
            if (!btn) return;
            btn.classList.toggle('active', btn === onBtn);
            btn.setAttribute('aria-pressed', String(btn === onBtn));
        });
        clearFieldError('billRate');
        clearFieldError('saleRate');
        
        if (mode === 'sale') {
            this.currentMode = 'sale';
            purchaseSection.style.display = 'none';
            saleSection.style.display = 'block';
            
            // Preserve current selections (the picker keeps its item by id)
            const currentRate = document.getElementById('saleRate')?.value;
            const currentWeight = document.getElementById('saleWeight')?.value;
            
            this.loadSaleItemsDropdown();
            
            if (currentRate) {
                setTimeout(() => {
                    const saleRateInput = document.getElementById('saleRate');
                    if (saleRateInput) { saleRateInput.value = currentRate; clearFieldError('saleRate'); }
                }, 50);
            }
            if (currentWeight) {
                const saleWeightInput = document.getElementById('saleWeight');
                if (saleWeightInput) saleWeightInput.value = currentWeight;
            }
            
            RetailSaleManager.renderSalesBill();
            RetailSaleManager.renderSaleWeights();
            RetailSaleManager.updateSaleTotals();
        } else {
            this.currentMode = 'purchase';
            saleSection.style.display = 'none';
            purchaseSection.style.display = 'block';
            
            PurchaseManager.renderBill();
            PurchaseManager.renderWeights();
            PurchaseManager.updateTotals();
        }
        
        this.prepareBillDates();
        if (this.pendingRecovery) this.showRecoveryBanner(this.pendingRecovery);
        this.focusFirstItem();
        UIManager.hapticFeedback();
    },

    /** The Date boxes (#147): the role's days; an edited bill shows its own day, locked. */
    prepareBillDates() {
        const editing = this.editingBillIndex === undefined ? null : this.getEditingBill();
        prepareBillDate('billDate', editing && this.editingBillType !== 'retail' ? editing : null);
        prepareBillDate('saleDate', editing && this.editingBillType === 'retail' ? editing : null);
    },

    /** "Change date" (owner): unfolds the Date box. */
    showDate(id) {
        revealBillDate(id);
    },

    /** "Add note": unfolds Notes and "Print in bill". */
    showNotes(inputId) {
        syncBillNotes(inputId, true);
        document.getElementById(inputId)?.focus();
    },

    /** Notes open when the bill has one, folded otherwise (after a draft, restore, edit or clear). */
    syncNotes() {
        NOTE_INPUTS.forEach(id => syncBillNotes(id));
    },

    /**
     * The bill number line above Save (#117, BF-NO): the edited bill's number, the
     * number this bill already got on a failed save, or the likely next one.
     */
    renderBillNumber() {
        this.renderEditNotice();
        const editingMode = this.editingBillIndex === undefined ? null
            : (this.editingBillType === 'retail' ? 'sale' : 'purchase');
        [['purchase', 'purchaseBillNo', PurchaseManager.getPendingBill(), 'P', AppState.purchaseHistory],
            ['sale', 'saleBillNo', RetailSaleManager.getPendingBill(), 'S', AppState.retailSalesHistory]
        ].forEach(([mode, id, pending, prefix, bills]) => {
            const el = document.getElementById(id);
            if (!el) return;
            const known = editingMode === mode ? this.getEditingBill()?.billNumber : pending?.billNumber;
            if (editingMode === mode && !known) {
                el.replaceChildren();
                delete el.dataset.kind;
                return;
            }
            const number = document.createElement('strong');
            number.lang = 'zxx';
            number.translate = false;
            number.textContent = known || nextBillNumberHint(prefix, bills);
            el.dataset.kind = known ? 'known' : 'next';
            el.replaceChildren(document.createTextNode(`${t(known ? 'ui.billing.bill_no' : 'ui.billing.next_bill_no')} `), number);
        });
    },

    /** "Editing #P12" above the form while a saved bill is open in the editor, until it is saved. */
    renderEditNotice() {
        const notice = document.getElementById('billEditNotice');
        if (!notice) return;
        const editing = this.editingBillIndex !== undefined;
        notice.hidden = !editing;
        const text = document.getElementById('billEditNoticeText');
        if (!editing || !text) return;
        const number = this.getEditingBill()?.billNumber;
        text.textContent = number ? t('ui.billing.editing_notice', { number }) : t('ui.billing.editing_notice_unnumbered');
    },

    /**
     * A fresh bill starts on the Item box (#117), on a desktop only: on a phone the
     * focus would open the keyboard over the form.
     */
    focusFirstItem() {
        if (this.editingBillIndex !== undefined) return;
        if (typeof window.matchMedia !== 'function' || !window.matchMedia('(min-width: 1024px) and (pointer: fine)').matches) return;
        if (!document.getElementById('billing')?.classList.contains('active')) return;
        if (document.getElementById('modalOverlay')?.classList.contains('active')) return;
        const purchase = this.currentMode === 'purchase';
        if ((purchase ? PurchaseManager.getBillItems() : RetailSaleManager.getSaleItems()).length > 0) return;
        const active = document.activeElement;
        if (active && active.matches?.('input, select, textarea')) return;
        document.getElementById(purchase ? 'billItem' : 'saleItem')?.focus({ preventScroll: true });
    },

    // -------------------- ITEM FREQUENCY --------------------

    /**
     * Load item frequency data from Firebase (global, shared across all users)
     * @async
     */
    async loadItemFrequency() {
        try {
            // Use a global document instead of per-user to ensure all users see same order
            const data = await BillDrafts.loadItemFrequency();
            this.itemFrequency = data || { purchase: {}, sale: {} };
        } catch (error) {
            console.error('Failed to load item frequency:', error);
            this.itemFrequency = { purchase: {}, sale: {} };
        }
    },

    /**
     * Update item frequency after a transaction (global, shared across all users)
     * @async
     * @param {Array<Object>} items - Items used in the transaction
     * @param {'purchase'|'sale'} [mode='purchase'] - The transaction mode
     */
    async updateItemFrequency(items, mode = 'purchase') {
        try {
            const now = Date.now();
            if (!this.itemFrequency[mode]) this.itemFrequency[mode] = {};
            
            // Aggregate per item so a bill with repeated items sends one increment each.
            const deltas = {};
            (items || []).forEach(item => {
                const itemId = item.itemId || item.name;
                if (!itemId) return;
                const baseScore = 100;
                const quantityBonus = (Number(item.qty ?? item.quantity) || 0) / 10;
                const recencyMultiplier = 1.0;
                const score = (baseScore + quantityBonus) * recencyMultiplier;
                if (!deltas[itemId]) deltas[itemId] = { score: 0, count: 0 };
                deltas[itemId].score += score;
                deltas[itemId].count += 1;
            });
            
            const added = {};
            Object.entries(deltas).forEach(([itemId, delta]) => {
                // Optimistic local update so dropdown ordering reflects the sale immediately
                const existing = this.itemFrequency[mode][itemId];
                const local = (existing && typeof existing === 'object') ? existing : { score: 0, lastUsed: 0, count: 0 };
                local.score = (local.score || 0) + delta.score;
                local.count = (local.count || 0) + delta.count;
                local.lastUsed = now;
                local.effectiveScore = local.score;
                this.itemFrequency[mode][itemId] = local;
                
                // Score and count are added atomically by the repository; effectiveScore
                // is only a ranking hint (decay is applied on read).
                added[itemId] = {
                    score: delta.score,
                    count: delta.count,
                    lastUsed: now,
                    effectiveScore: local.score
                };
            });
            if (Object.keys(added).length === 0) return;
            
            await BillDrafts.addItemFrequency(mode, added);
        } catch (error) {
            console.error('Failed to update item frequency:', error);
        }
    },

    /**
     * Get item frequency for a mode, with time decay applied to effectiveScore
     * (items unused for 90 days keep 10% of their score).
     * @param {'purchase'|'sale'} mode - The mode
     * @returns {Object} Frequency data
     */
    getItemFrequency(mode = 'purchase') {
        const source = this.itemFrequency[mode] || {};
        const now = Date.now();
        const result = {};
        Object.keys(source).forEach(itemId => {
            const itemData = source[itemId];
            if (itemData && typeof itemData === 'object' && typeof itemData.score === 'number') {
                const daysSinceLastUse = (now - (itemData.lastUsed || 0)) / TIME_MS.DAY;
                const decayFactor = Math.max(0.1, 1 - (daysSinceLastUse / 90));
                result[itemId] = { ...itemData, effectiveScore: itemData.score * decayFactor };
            } else {
                result[itemId] = itemData;
            }
        });
        return result;
    },

    // -------------------- DROPDOWNS --------------------

    /**
     * Load items dropdown for purchase mode
     */
    loadItemsDropdown() {
        const select = document.getElementById('billItem');
        if (!select) return;
        const kept = { ...(select.selectedOptions?.[0]?.dataset || {}) };
        
        select.innerHTML = '';
        
        const freq = this.getItemFrequency('purchase');
        
        const sortedItems = [...AppState.items].sort((a, b) => {
            const dataA = freq[a.id] || freq[a.name];
            const dataB = freq[b.id] || freq[b.name];
            const scoreA = dataA ? (dataA.effectiveScore || dataA.score || dataA) : 0;
            const scoreB = dataB ? (dataB.effectiveScore || dataB.score || dataB) : 0;
            return scoreB - scoreA;
        });
        
        sortedItems.forEach((item) => {
            if (isArchivedItem(item)) return;
            const opt = document.createElement('option');
            const originalIndex = AppState.items.findIndex(i => i.id === item.id || i.name === item.name);
            opt.value = originalIndex;
            if (item.id) opt.dataset.itemId = item.id;
            const displayName = (AppState.settings.showHindi && item.hindiName) ? item.hindiName : item.name;
            opt.textContent = displayName;
            select.appendChild(opt);
        });
        
        const typedRate = document.getElementById('billRate')?.value;
        this.keepSelection('billItem', kept);
        if (AppState.items.length > 0) {
            this.loadRates();
            this.keepTypedRate('billItem', 'billRate', kept, typedRate);
        }
    },

    /**
     * Load items dropdown for sale mode
     */
    loadSaleItemsDropdown() {
        const select = document.getElementById('saleItem');
        if (!select) return;
        const kept = { ...(select.selectedOptions?.[0]?.dataset || {}) };
        
        select.innerHTML = '';
        
        const freq = this.getItemFrequency('sale');
        
        const sortedItems = [...AppState.items].sort((a, b) => {
            const dataA = freq[a.id] || freq[a.name];
            const dataB = freq[b.id] || freq[b.name];
            const scoreA = dataA ? (dataA.effectiveScore || dataA.score || dataA) : 0;
            const scoreB = dataB ? (dataB.effectiveScore || dataB.score || dataB) : 0;
            return scoreB - scoreA;
        });
        
        sortedItems.forEach((item) => {
            if (isArchivedItem(item)) return;
            const opt = document.createElement('option');
            const originalIndex = AppState.items.findIndex(i => i.id === item.id || i.name === item.name);
            opt.value = originalIndex;
            if (item.id) opt.dataset.itemId = item.id;
            const displayName = (AppState.settings.showHindi && item.hindiName) ? item.hindiName : item.name;
            opt.textContent = displayName;
            select.appendChild(opt);
        });
        
        const typedRate = document.getElementById('saleRate')?.value;
        this.keepSelection('saleItem', kept);
        if (AppState.items.length > 0) {
            this.loadSaleRates();
            this.keepTypedRate('saleItem', 'saleRate', kept, typedRate);
        }
    },

    /**
     * Editing a bill line (#123): the pickers leave archived items out, so add
     * that one option back for this line, and mark the line's option so a picker
     * rebuild keeps it even if the item is archived meanwhile.
     * @param {string} selectId
     * @param {number} itemIndex position in AppState.items
     */
    ensureItemOption(selectId, itemIndex) {
        const select = document.getElementById(selectId);
        const item = AppState.items[itemIndex];
        if (!select || !item) return;
        const existing = [...select.options].find(o => o.value === String(itemIndex));
        if (existing) {
            existing.dataset.editLine = '1';
            return;
        }
        const opt = document.createElement('option');
        opt.value = itemIndex;
        if (item.id) opt.dataset.itemId = item.id;
        opt.dataset.editLine = '1';
        opt.textContent = (AppState.settings.showHindi && item.hindiName) ? item.hindiName : item.name;
        select.appendChild(opt);
    },

    /**
     * A rebuild that kept the same item keeps the rate typed for it.
     * @param {string} selectId
     * @param {string} rateId
     * @param {{itemId?: string}} kept dataset of the option selected before the rebuild
     * @param {string} [typedRate]
     */
    keepTypedRate(selectId, rateId, kept, typedRate) {
        const rateInput = document.getElementById(rateId);
        if (!rateInput || !typedRate || !kept?.itemId) return;
        if (document.getElementById(selectId)?.selectedOptions?.[0]?.dataset.itemId === kept.itemId) { rateInput.value = typedRate; clearFieldError(rateId); }
    },

    /**
     * Restoring an auto-save taken while a line of an archived item was being
     * edited: its weights need that item back in the picker.
     * @param {string} selectId
     * @param {string|number} selected saved picker value (index in AppState.items)
     * @param {Array} [weights] restored weights
     */
    restoreEditedLineOption(selectId, selected, weights) {
        const index = Number(selected);
        if (Array.isArray(weights) && weights.length > 0 && isArchivedItem(AppState.items[index])) this.ensureItemOption(selectId, index);
    },

    /**
     * A rebuilt picker (another phone's bill, an item change) keeps the item that
     * was selected, found again by id since positions in AppState.items can
     * shift. An archived item comes back only for a bill line being edited or
     * while weights are entered for it, so they can't move to another item;
     * otherwise it drops out.
     * @param {string} selectId
     * @param {{itemId?: string, editLine?: string}} kept dataset of the option selected before the rebuild
     */
    keepSelection(selectId, kept) {
        if (!kept?.itemId) return;
        const index = AppState.items.findIndex(i => i && i.id === kept.itemId);
        if (index === -1) return;
        if (isArchivedItem(AppState.items[index])) {
            const pending = selectId === 'saleItem' ? RetailSaleManager.getSaleWeights() : PurchaseManager.getWeights();
            if (kept.editLine !== '1' && !(pending?.length > 0)) return;
            this.ensureItemOption(selectId, index);
        }
        const select = document.getElementById(selectId);
        if ([...select.options].some(o => o.value === String(index))) select.value = String(index);
    },

    /**
     * Load rates for selected purchase item
     */
    loadRates() {
        const itemIndex = document.getElementById('billItem')?.value;
        const rateInput = document.getElementById('billRate');
        const rateDatalist = document.getElementById('rateOptions');
        
        if (!rateInput || !rateDatalist) return;
        
        rateDatalist.innerHTML = '';
        rateInput.value = '';
        clearFieldError(rateInput.id);
        rateInput.placeholder = t('ui.billing.select_enter_rate');
        
        if (itemIndex !== undefined && itemIndex !== '') {
            const item = AppState.items[parseInt(itemIndex)];
            if (item) {
                billingRates(item, 'rates').forEach(rate => {
                    const option = document.createElement('option');
                    option.value = rate;
                    rateDatalist.appendChild(option);
                });
            }
        }
    },

    /**
     * Load rates for selected sale item
     */
    loadSaleRates() {
        const itemIndex = document.getElementById('saleItem')?.value;
        const rateInput = document.getElementById('saleRate');
        const rateDatalist = document.getElementById('saleRateOptions');
        
        if (!rateInput || !rateDatalist) return;
        
        rateDatalist.innerHTML = '';
        rateInput.value = '';
        clearFieldError(rateInput.id);
        rateInput.placeholder = t('ui.billing.select_enter_rate');
        
        if (itemIndex !== undefined && itemIndex !== '') {
            const item = AppState.items[parseInt(itemIndex)];
            if (item) {
                billingRates(item, 'saleRates').forEach(rate => {
                    const option = document.createElement('option');
                    option.value = rate;
                    rateDatalist.appendChild(option);
                });
            }
        }
    },

    // -------------------- DRAFT MANAGEMENT --------------------

    /**
     * Save current bill as draft
     * @async
     */
    saveDraft() {
        return Helpers.runExclusive('draft', '#saveDraftBtn', () => this._saveDraft());
    },

    async _saveDraft() {
        const mode = this.currentMode;
        
        const currentUser = firebase.auth().currentUser;
        if (!currentUser) {
            UIManager.showToast(t('msg.billing.login_save_drafts'));
            return;
        }

        const draft = {
            id: Helpers.generateId(),
            userId: currentUser.uid,
            userName: AppState.userName || currentUser.email || 'User',
            // Any worker of the shop can continue it (U-37)
            shared: true,
            mode: mode,
            timestamp: Date.now(),
            date: Helpers.getCurrentDateTime()
        };

        if (mode === 'purchase') {
            const weightInput = document.getElementById('newWeight');
            const pendingWeight = parseFloat(weightInput?.value);
            if (pendingWeight && pendingWeight > 0) {
                const weights = PurchaseManager.getWeights();
                weights.push(pendingWeight);
                PurchaseManager.setWeights(weights);
                weightInput.value = '';
                PurchaseManager.renderWeights();
            }

            const billItems = PurchaseManager.getBillItems();
            const weights = PurchaseManager.getWeights();
            
            if (billItems.length === 0 && weights.length === 0) {
                UIManager.showToast(t('msg.billing.no_items_or_weights_save'));
                return;
            }
            draft.items = [...billItems];
            draft.weights = [...weights];
            draft.pendingBill = PurchaseManager.getPendingBill();
            draft.customerName = Helpers.getInputText('customerName');
            draft.customerContact = partyPhoneTyped('customerName');
            draft.laborCharges = Helpers.getInputNumber('manualLaborCharges');
            draft.comments = Helpers.getInputText('billComments');
            draft.printComments = readPrintComments('billPrintComments');
            draft.billTotal = PurchaseManager.computeTotals(0).billTotal;
        } else {
            const saleWeightInput = document.getElementById('saleWeight');
            const pendingSaleWeight = parseFloat(saleWeightInput?.value);
            if (pendingSaleWeight && pendingSaleWeight > 0) {
                const saleWeights = RetailSaleManager.getSaleWeights();
                saleWeights.push(pendingSaleWeight);
                RetailSaleManager.setSaleWeights(saleWeights);
                saleWeightInput.value = '';
                RetailSaleManager.renderSaleWeights();
            }

            const saleItems = RetailSaleManager.getSaleItems();
            const saleWeights = RetailSaleManager.getSaleWeights();
            
            if (saleItems.length === 0 && saleWeights.length === 0) {
                UIManager.showToast(t('msg.billing.no_items_or_weights_save'));
                return;
            }
            draft.items = [...saleItems];
            draft.weights = [...saleWeights];
            draft.pendingBill = RetailSaleManager.getPendingBill();
            draft.customerName = Helpers.getInputText('saleCustomerName');
            draft.customerContact = partyPhoneTyped('saleCustomerName');
            draft.laborCharges = RetailSaleManager.typedLabour();
            draft.comments = Helpers.getInputText('saleComments');
            draft.printComments = readPrintComments('salePrintComments');
            draft.saleTotal = sumMoney(saleItems, item => item.total);
        }
        // A draft of an edit loads back as that edit, never as a second bill (#93)
        const edit = this.editFormMode() === mode ? this.editContext() : null;
        const editFields = edit ? readEditFields(mode) : null;
        if (this.editFormMode() === mode) Object.assign(draft, this.editMarker(), { pendingBill: null });

        let write;
        try {
            // Saved on the phone at once (also offline); if the server refuses it, the bill comes back
            write = BillDrafts.saveDraft(draft);
        } catch (error) {
            console.error('Failed to save draft:', error);
            UIManager.showToast(saveFailedText(error, t('msg.billing.failed_save_draft')), 'error');
            return;
        }
        write.catch(error => {
            console.error('Failed to save draft:', error);
            UIManager.showToast(saveFailedText(error, t('msg.billing.failed_save_draft')), 'error');
            // A draft of an edit comes back as that edit, never as a new bill
            if (edit) this.resumeEdit(edit, { ...draft, fields: editFields });
            else if (this.editorEmpty(draft.mode)) this.applyDraft(draft);
            this.updateDraftCount().catch(e => console.error('Draft count refresh failed:', e));
        });
        const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
        UIManager.showToast(t(offline ? SAVED_ON_PHONE_KEY : 'msg.billing.draft_saved_cloud'));
        UIManager.hapticFeedback('light');
        // A weights photo held for this bill stays with the draft (D-113)
        const photoId = mode === 'purchase' ? PurchaseManager.photoDraftId({ create: false }) : null;
        this.clearBill();
        // The draft holds the edit: the form is a new bill again
        if (edit) this.exitEdit();
        WeightPhotoDrafts.keep(photoId);
        this.updateDraftCount().catch(e => console.error('Draft count refresh failed:', e));
    },

    /** Whether the bill editor of `mode` has no items and no weights. */
    editorEmpty(mode) {
        return mode === 'purchase'
            ? PurchaseManager.getBillItems().length === 0 && PurchaseManager.getWeights().length === 0
            : RetailSaleManager.getSaleItems().length === 0 && RetailSaleManager.getSaleWeights().length === 0;
    },

    /**
     * Clear current bill
     */
    clearBill() {
        if (this.currentMode === 'purchase') {
            PurchaseManager.clearBill();
        } else {
            RetailSaleManager.clearSale();
        }
        // An edit is still open here (Cancel edit, Clear and Save draft leave it): the box stays on the bill's own day
        this.prepareBillDates();
        this.deleteAutoSave().catch(e => console.warn('Auto-save cleanup failed:', e));
    },

    /**
     * Clear from the ⋯ menu (U-06): with lines or weights it says what goes ("3 lines, ₹16,191")
     * and offers Keep as draft; a clear can be undone for a few seconds. On a bill being edited
     * Clear leaves the edit too (the saved bill stays as it was; Undo opens the edit again).
     */
    async confirmClear() {
        const editing = () => this.editFormMode() === this.currentMode;
        if (this.editorEmpty(this.currentMode)) {
            if (editing()) this.cancelEdit(t('msg.billing.bill_cleared'));
            else this.clearBill();
            return;
        }
        const choice = await askClearBill(this.clearSummary(), { editing: editing() });
        if (choice === 'draft') {
            await this.saveDraft();
            return;
        }
        if (choice !== 'clear') return;
        if (editing()) {
            this.cancelEdit(t('msg.billing.bill_cleared'));
            return;
        }
        const snapshot = this.formSnapshot();
        this.clearBill();
        const form = this.currentMode === 'purchase' ? PurchaseManager : RetailSaleManager;
        showUndo(t('msg.billing.bill_cleared'), () => {
            this.applyDraft(snapshot, { exact: true });
            this.triggerAutoSave();
        }, { tag: () => form.getPendingBill()?.id ?? null });
    },

    /**
     * Cancel edit on the "Editing #…" notice (owner, 16 Dec 2026), also Clear on an edit: the edit ends
     * without saving, the saved bill stays as it was and the form is an empty new bill of the same kind.
     * Undo (a few seconds) opens the edit again as it was.
     * @param {string} [message]
     */
    cancelEdit(message = t('msg.billing.edit_cancelled')) {
        const edit = this.editContext();
        if (!edit) return;
        // The edit is being saved: it ends with the save
        if (Helpers.isBusy(edit.mode === 'purchase' ? 'purchase' : 'retail')) return;
        if (this.currentMode !== edit.mode) this.switchMode(edit.mode);
        const snapshot = { ...this.formSnapshot(), fields: readEditFields(edit.mode) };
        this.clearBill();
        this.exitEdit();
        if (edit.bill) showUndo(message, () => this.resumeEdit(edit, snapshot));
    },

    /** The edit open in the form: its bill, kind, place in History and form; null when none. */
    editContext() {
        const mode = this.editFormMode();
        if (!mode) return null;
        return { bill: this.getEditingBill(), billType: this.editingBillType || 'purchase', index: this.editingBillIndex, mode };
    },

    /** The editor's state goes (after a save, or an edit left without saving). */
    clearEditState() {
        this.editingBillIndex = undefined;
        this.editingBillId = undefined;
        this.editingBillType = undefined;
        this.editingBillPaymentSig = undefined;
        this.editingBill = undefined;
    },

    /**
     * An edit left without saving (its form already cleared): no "Editing" notice, the Date box
     * back to today and, on a purchase, labour as on a new bill.
     */
    exitEdit() {
        const purchase = this.editFormMode() === 'purchase';
        this.clearEditState();
        if (purchase) {
            const tick = /** @type {?HTMLInputElement} */ (document.getElementById('autoLaborCharge'));
            if (tick) tick.checked = tick.defaultChecked;
            const labour = document.getElementById('manualLaborCharges');
            if (labour) delete labour.dataset.manuallySet;
            PurchaseManager.updateTotals();
        }
        this.prepareBillDates();
        this.renderBillNumber();
        this.focusFirstItem();
    },

    /**
     * Undo of a cancelled edit (or a draft of an edit whose save failed): the bill opens in the editor
     * again with the form as it was. Nothing happens once another edit or bill is in that form.
     * @param {{bill: ?Object, billType: string, index: number, mode: 'purchase'|'sale'}} edit
     * @param {Object} form - the form as a draft (formSnapshot), with `fields` from readEditFields
     */
    resumeEdit(edit, form) {
        if (!edit?.bill || this.editingBillIndex !== undefined || !this.editorEmpty(edit.mode)) return;
        this.openEditor(edit.bill, edit.billType, edit.index);
        // The labour switch and "typed by hand" first, so the totals drawn by applyDraft keep a typed labour
        writeEditFields(form.fields);
        this.applyDraft({ ...form, mode: edit.mode, pendingBill: null }, { exact: true });
        writeEditFields(form.fields);
        if (edit.mode === 'purchase') PurchaseManager.updateTotals();
        else RetailSaleManager.updateSaleTotals();
        this.prepareBillDates();
        this.renderBillNumber();
        this.triggerAutoSave();
    },

    /** "3 lines, ₹16,191" for the Clear question. */
    clearSummary() {
        const purchase = this.currentMode === 'purchase';
        const lines = purchase ? PurchaseManager.getBillItems() : RetailSaleManager.getSaleItems();
        const amount = purchase ? PurchaseManager.computeTotals().grandTotal : RetailSaleManager.computeTotals().total;
        return lines.length
            ? tn('msg.billing.clear_summary', lines.length, { amount: formatRupees(amount) })
            : tn('msg.billing.clear_summary_weights', (purchase ? PurchaseManager.getWeights() : RetailSaleManager.getSaleWeights()).length);
    },

    /** The open form as a draft (not saved anywhere): what Undo after Clear puts back. */
    formSnapshot() {
        const mode = this.currentMode;
        const purchase = mode === 'purchase';
        return {
            mode,
            items: (purchase ? PurchaseManager.getBillItems() : RetailSaleManager.getSaleItems()).map(item => ({ ...item })),
            weights: [...(purchase ? PurchaseManager.getWeights() : RetailSaleManager.getSaleWeights())],
            pendingBill: purchase ? PurchaseManager.getPendingBill() : RetailSaleManager.getPendingBill(),
            customerName: Helpers.getInputText(purchase ? 'customerName' : 'saleCustomerName'),
            customerContact: partyPhoneTyped(purchase ? 'customerName' : 'saleCustomerName'),
            comments: Helpers.getInputText(purchase ? 'billComments' : 'saleComments'),
            printComments: readPrintComments(purchase ? 'billPrintComments' : 'salePrintComments'),
            laborCharges: purchase ? Helpers.getInputNumber('manualLaborCharges') : RetailSaleManager.typedLabour()
        };
    },

    /**
     * Show drafts overlay
     * @async
     */
    async showDrafts() {
        const overlay = document.getElementById('draftsOverlay');
        const content = document.getElementById('draftsContent');

        try {
            const currentUser = firebase.auth().currentUser;
            if (!currentUser) {
                content.innerHTML = `<p class="empty">${Helpers.escapeHtml(t('ui.billing.login_to_view_drafts'))}</p>`;
                UIManager.openSheet(overlay);
                return;
            }

            const mode = this.currentMode === 'purchase' ? 'purchase' : 'sale';
            const uid = currentUser.uid;
            // A draft with no lines holds nothing to continue once a day has passed (U-37): removed, not listed;
            // so is one another worker took over. Only a draft this user may delete is removed.
            const all = await BillDrafts.listDrafts(uid);
            const stale = all.filter(d => this.mayDeleteDraft(d, uid)
                && (d.takenBy || (!(d.items?.length) && Date.now() - (Number(d.timestamp) || 0) > EMPTY_DRAFT_KEEP_MS)));
            if (stale.length) {
                Promise.all(stale.map(d => BillDrafts.deleteDraft(d.id)))
                    .then(() => this.updateDraftCount())
                    .catch(e => console.warn('Old empty drafts not removed:', e?.code || e));
            }
            // This mode's drafts first
            shownDrafts = all
                .filter(d => !stale.includes(d) && !d.takenBy && (d.items?.length || 0) + (d.weights?.length || 0) > 0)
                .sort((a, b) => Number(b.mode === mode) - Number(a.mode === mode) || (b.timestamp || 0) - (a.timestamp || 0));
            const drafts = shownDrafts;

            if (drafts.length === 0) {
                content.innerHTML = emptyState({ icon: 'file', title: t('ui.billing.no_saved_drafts') });
            } else {
                content.innerHTML = drafts.map((draft) => {
                    const purchase = draft.mode === 'purchase';
                    const lines = draft.items?.length || 0;
                    const amount = Number(purchase ? draft.billTotal : draft.saleTotal) || 0;
                    const meta = lines
                        ? `${tn('ui.billing.draft_lines', lines)} · ${formatRupees(amount)}`
                        : tn('ui.billing.draft_weights_only', draft.weights?.length || 0);
                    const when = formatDate(draft.date, 'datetime') || draft.date;
                    const by = draft.userId !== uid && draft.userName ? ` · ${Helpers.escapeHtml(t('ui.billing.draft_by', { name: draft.userName }))}` : '';
                    const del = this.mayDeleteDraft(draft, uid) ? `
                                <button type="button" class="btn btn-ghost btn-sm draft-delete" data-onclick="billing.deleteDraft('${Helpers.escapeJsAttr(draft.id)}')">
                                    ${Helpers.escapeHtml(t('ui.modals.delete'))}
                                </button>` : '';
                    return `
                    <div class="panel draft">
                        <div class="draft-head">
                            <span class="draft-title"><span class="mode-dot${purchase ? '' : ' sale'}" aria-hidden="true"></span>${Helpers.escapeHtml(t(purchase ? 'ui.billing.purchase_draft' : 'ui.billing.sale_draft'))}</span>
                            <span class="draft-meta">${Helpers.escapeHtml(meta)}</span>
                        </div>
                        <div class="draft-row">
                            <div class="draft-date">${Helpers.escapeHtml(when)}${draft.customerName ? ` · <strong class="draft-customer">${Helpers.escapeHtml(draft.customerName)}</strong>` : ''}${by}</div>
                            <div class="draft-actions">${del}
                                <button type="button" class="btn btn-primary btn-sm" data-onclick="billing.loadDraft('${Helpers.escapeJsAttr(draft.id)}')">
                                    ${Helpers.escapeHtml(t('ui.billing.load'))}
                                </button>
                            </div>
                        </div>
                    </div>
                `;
                }).join('');
            }

            UIManager.openSheet(overlay);
        } catch (error) {
            console.error('Failed to load drafts:', error);
            content.innerHTML = `<p class="empty tone-neg">${Helpers.escapeHtml(t('ui.billing.failed_load_drafts'))}</p>`;
            UIManager.openSheet(overlay);
        }
    },

    /**
     * Close drafts overlay
     */
    closeDrafts() {
        UIManager.closeSheet(document.getElementById('draftsOverlay'));
    },

    /**
     * Put a draft's bill back into the editor.
     * @param {Object} draft
     */
    applyDraft(draft, { exact = false } = {}) {
        this.switchMode(draft.mode);
        // exact: an unsaved edit over its bill, so a cleared name or labour stays cleared
        const put = (id, value, empty = '') => {
            const el = document.getElementById(id);
            if (el && (exact || value)) el.value = value || empty;
        };

        if (draft.mode === 'purchase') {
            PurchaseManager.setBillItems(draft.items || []);
            PurchaseManager.setWeights(draft.weights || []);
            PurchaseManager.setPendingBill(draft.pendingBill);
            PurchaseManager.renderBill();
            PurchaseManager.renderWeights();
            put('customerName', draft.customerName);
            if (exact || draft.customerName || draft.customerContact) restorePartyPhone('customerName', draft.customerContact, { editing: exact });
            put('manualLaborCharges', draft.laborCharges, '0');
            put('billComments', draft.comments);
            setPrintComments('billPrintComments', draft.printComments);
        } else {
            RetailSaleManager.setSaleItems(draft.items || []);
            RetailSaleManager.setSaleWeights(draft.weights || []);
            RetailSaleManager.setPendingBill(draft.pendingBill);
            // Always the draft's own (0 when it has none), never one left in the box
            RetailSaleManager.setLabour(draft.laborCharges);
            RetailSaleManager.renderSalesBill();
            RetailSaleManager.renderSaleWeights();
            put('saleCustomerName', draft.customerName);
            if (exact || draft.customerName || draft.customerContact) restorePartyPhone('saleCustomerName', draft.customerContact, { editing: exact });
            put('saleComments', draft.comments);
            setPrintComments('salePrintComments', draft.printComments);
        }

        PurchaseManager.updateTotals();
    },

    /**
     * Load a draft
     * @async
     * @param {string} draftId - Draft ID to load
     */
    async loadDraft(draftId) {
        try {
            const draft = await BillDrafts.getDraft(draftId);
            
            if (!draft) {
                UIManager.showToast(t('msg.billing.draft_not_found'));
                return;
            }
            const uid = firebase.auth().currentUser?.uid;
            if (draft.takenBy && draft.takenBy !== uid) {
                UIManager.showToast(t('msg.billing.draft_taken'));
                await this.showDrafts();
                return;
            }

            const plan = await this.planRestore(draft);
            if (!plan) return;
            const form = plan.forms[draft.mode];
            if (!form) {
                // Its bill is already saved (or its edit can't go back): the draft stays unless the saved bill is opened
                const opened = plan.saved.find(s => s.open);
                if (!opened) return;
                this.closeDrafts();
                await this.finishDraft(draftId, draft, uid);
                await this.updateDraftCount();
                this.openSavedBill(opened);
                return;
            }

            if (plan.edit) this.openEditor(plan.edit.bill, plan.edit.billType);
            this.applyDraft(form, { exact: !!plan.edit });
            if (plan.edit) this.prepareBillDates();
            this.closeDrafts();

            await this.finishDraft(draftId, draft, uid);
            await this.updateDraftCount();

            UIManager.showToast(t('msg.billing.draft_loaded'));
            UIManager.hapticFeedback('light');
        } catch (error) {
            console.error('Failed to load draft:', error);
            UIManager.showToast(t('msg.billing.failed_load_draft'));
        }
    },

    /** Its maker, the owner or a manager may delete a draft (firestore.rules). */
    mayDeleteDraft(draft, uid) {
        return draft.userId === uid || ['owner', 'manager'].includes(AppState.userRole);
    },

    /** A continued draft goes; one of another worker's is marked taken instead (U-37). */
    async finishDraft(draftId, draft, uid) {
        if (this.mayDeleteDraft(draft, uid)) await BillDrafts.deleteDraft(draftId);
        else await BillDrafts.takeDraft(draftId, uid);
    },

    /**
     * Delete a draft
     * @async
     * @param {string} draftId - Draft ID to delete
     */
    async deleteDraft(draftId) {
        const draft = shownDrafts.find(d => d.id === draftId) || null;
        try {
            await BillDrafts.deleteDraft(draftId);
            await this.updateDraftCount();
            await this.showDrafts();
            // Undo writes the same draft back (U-06); only its maker may write it
            if (!draft || draft.userId !== firebase.auth().currentUser?.uid) {
                UIManager.showToast(t('msg.billing.draft_deleted'));
                return;
            }
            showUndo(t('msg.billing.draft_deleted'), () => {
                Promise.resolve(BillDrafts.saveDraft(draft))
                    .then(() => this.updateDraftCount())
                    .then(() => (document.getElementById('draftsOverlay')?.classList.contains('active') ? this.showDrafts() : undefined))
                    .catch(error => {
                        console.error('Failed to put the draft back:', error);
                        UIManager.showToast(saveFailedText(error, t('msg.billing.failed_save_draft')), 'error');
                    });
            });
        } catch (error) {
            console.error('Failed to delete draft:', error);
            UIManager.showToast(t('msg.billing.failed_delete_draft'));
        }
    },

    /**
     * Update draft count display
     * @async
     */
    async updateDraftCount() {
        try {
            const currentUser = firebase.auth().currentUser;
            if (!currentUser) return;
            
            const count = await BillDrafts.countDrafts(currentUser.uid);
            
            const countElement = document.getElementById('draftCount');
            if (countElement) {
                countElement.textContent = count;
            }
            const draftsBtn = document.getElementById('draftsBtn');
            if (draftsBtn) draftsBtn.hidden = !(count > 0);
            const badge = document.getElementById('draftBadge');
            if (badge) {
                badge.textContent = String(count);
                badge.hidden = !(count > 0);
            }
        } catch (error) {
            console.error('Failed to update draft count:', error);
        }
    },

    // -------------------- AUTO-SAVE --------------------

    /**
     * Trigger auto-save timer
     */
    triggerAutoSave() {
        if (!this.autoSaveEnabled) return;
        
        if (autoSaveTimer) {
            clearTimeout(autoSaveTimer);
        }
        
        autoSaveTimer = setTimeout(() => {
            this.autoSaveToCloud().catch(e => console.warn('Auto-save failed:', e));
        }, AUTO_SAVE_DELAY);
    },

    /**
     * Auto-save to cloud
     * @async
     */
    async autoSaveToCloud() {
        try {
            if (!AppState.currentUser) return;
            const unseen = this.recoveryChecked ? await this.afterRecoveryCheck() : false;
            if (unseen === null) return;
            
            const mode = this.currentMode;
            const billItems = PurchaseManager.getBillItems();
            const weights = PurchaseManager.getWeights();
            const saleItems = RetailSaleManager.getSaleItems();
            const saleWeights = RetailSaleManager.getSaleWeights();
            
            const hasPurchaseData = billItems.length > 0 || weights.length > 0 || document.getElementById('newWeight')?.value;
            const hasSaleData = saleItems.length > 0 || saleWeights.length > 0 || document.getElementById('saleWeight')?.value;
            
            if (!hasPurchaseData && !hasSaleData) {
                // Nothing typed yet: the unsaved bill on the banner stays where it is
                if (!this.pendingRecovery) await this.deleteAutoSave();
                return;
            }
            // A new bill is being typed: the one on the banner moves to Drafts first
            this.keepRecoveryAsDrafts({ unseen });

            // A new bill carries its id from its first auto-save, so a restored copy of a bill
            // saved meanwhile is recognised (#93); an edit carries the bill and its version
            const editForm = this.editFormMode();
            if (hasPurchaseData && editForm !== 'purchase') PurchaseManager.ensurePendingBill();
            if (hasSaleData && editForm !== 'sale') RetailSaleManager.ensurePendingBill();

            const autoSaveData = {
                userId: AppState.currentUser.uid,
                userName: AppState.userName,
                mode: mode,
                deviceInfo: navigator.userAgent,
                ...(editForm ? this.editMarker() : {})
            };

            autoSaveData.purchase = {
                items: billItems,
                weights: weights,
                pendingBill: PurchaseManager.getPendingBill(),
                typedWeight: document.getElementById('newWeight')?.value || '',
                selectedItem: Helpers.getInputText('billItem'),
                rate: Helpers.getInputText('billRate'),
                customerName: Helpers.getInputText('customerName'),
                customerContact: partyPhoneTyped('customerName'),
                laborCharges: Helpers.getInputNumber('manualLaborCharges'),
                comments: Helpers.getInputText('billComments'),
                printComments: readPrintComments('billPrintComments'),
                billTotal: PurchaseManager.computeTotals(0).billTotal
            };

            autoSaveData.sale = {
                items: saleItems,
                weights: saleWeights,
                pendingBill: RetailSaleManager.getPendingBill(),
                typedWeight: Helpers.getInputText('saleWeight'),
                selectedItem: Helpers.getInputText('saleItem'),
                rate: Helpers.getInputText('saleRate'),
                customerName: Helpers.getInputText('saleCustomerName'),
                customerContact: partyPhoneTyped('saleCustomerName'),
                laborCharges: RetailSaleManager.typedLabour(),
                comments: Helpers.getInputText('saleComments'),
                printComments: readPrintComments('salePrintComments'),
                saleTotal: sumMoney(saleItems, item => item.total)
            };

            // lastSaved: the server time, added by the repository
            await BillDrafts.saveAutoSave(AppState.currentUser.uid, autoSaveData);
            
        } catch (error) {
            console.error('Auto-save failed:', error);
            if (isStorageFullError(error) && Date.now() - autoSaveFullWarnedAt > TIME_MS.MINUTE) {
                autoSaveFullWarnedAt = Date.now();
                UIManager.showToast(t(STORAGE_FULL_KEY), 'error');
            }
        }
    },

    /**
     * Delete auto-save
     * @async
     */
    async deleteAutoSave() {
        try {
            if (!AppState.currentUser) return;
            const unseen = this.recoveryChecked ? await this.afterRecoveryCheck() : false;
            if (unseen === null) return;
            // After a save the save's own toast stays on screen
            this.keepRecoveryAsDrafts({ quiet: true, unseen });
            await BillDrafts.deleteAutoSave(AppState.currentUser.uid);
        } catch (error) {
            if (error.code !== 'not-found') {
                console.error('Failed to delete auto-save:', error);
            }
        }
    },

    /**
     * Look for an auto-saved bill at start. Found: a banner offers Restore / Discard
     * without blocking the app (#117). Typing a new bill (or saving / clearing one)
     * before picking moves it to Drafts, so it is never lost.
     * @async
     */
    checkAutoSave() {
        const uid = AppState.currentUser?.uid;
        const check = this.readAutoSave(() => this.recoveryChecked === check && AppState.currentUser?.uid === uid);
        this.recoveryChecked = check;
        check.then(() => {
            if (this.recoveryChecked === check) this.recoveryChecked = null;
        });
        return check;
    },

    /**
     * Auto-save writes and deletes wait for a start-up check still reading, so the auto-save is
     * never deleted or overwritten unread (#59: the first screen no longer waits for the check).
     * Callers only call it while `recoveryChecked` is set (no extra wait otherwise).
     * @returns {Promise<?boolean>} true (the banner was not on screen before the write), or null when
     *   the user changed meanwhile (nothing may be written)
     * @private
     */
    async afterRecoveryCheck() {
        const uid = AppState.currentUser?.uid;
        let check;
        while ((check = this.recoveryChecked)) {
            await check;
            if (AppState.currentUser?.uid !== uid) return null;
        }
        return true;
    },

    /**
     * The start-up check; auto-save writes and deletes wait for it (`recoveryChecked`).
     * @param {function(): boolean} current - false once another check or user replaced this one
     * @private
     */
    async readAutoSave(current) {
        this.setRecovery(null);
        try {
            if (!AppState.currentUser) return;
            
            const autoSaveData = await BillDrafts.getAutoSave(AppState.currentUser.uid);
            
            if (!autoSaveData || (current && !current())) return;
            
            // A bill already being typed (the first screen doesn't wait for this check): the banner
            // comes too late to be a choice, so typing on keeps this one in Drafts, also an edit
            this.setRecovery({ ...autoSaveData, userId: autoSaveData.userId || AppState.currentUser.uid },
                { unseen: this.typingStarted() });
        } catch (error) {
            console.error('Failed to check auto-save:', error);
        }
    },

    /** Auto-save waiting for Restore / Discard on the banner; null when none. */
    pendingRecovery: null,

    /** The banner's auto-save showed up while a bill was already being typed (#59). */
    recoveryUnseen: false,

    /** The start-up auto-save check while it is still reading (it never rejects); null once done. */
    recoveryChecked: null,

    /** Shows the banner for `data`, or hides it (null). */
    setRecovery(data, { unseen = false } = {}) {
        this.pendingRecovery = data || null;
        this.recoveryUnseen = !!data && unseen;
        const banner = document.getElementById('autoSaveBanner');
        if (banner) banner.hidden = !data;
        if (data) this.showRecoveryBanner(data);
    },

    /** The banner's auto-save when it belongs to the signed-in user (another user's is dropped). */
    takeRecovery() {
        const data = this.pendingRecovery;
        if (!data) return null;
        this.setRecovery(null);
        return data.userId === AppState.currentUser?.uid ? data : null;
    },

    showRecoveryBanner(data) {
        const text = document.getElementById('autoSaveBannerText');
        if (!text) return;
        const { mode, lines, total } = autoSaveSummary(data);
        text.textContent = t(mode === 'purchase' ? 'ui.billing.recover_purchase' : 'ui.billing.recover_sale', {
            when: formatDateTimeIN(data.lastSaved, undefined, t('msg.billing.recover_earlier')),
            lines,
            total: formatRupees(total)
        });
    },

    /**
     * Moves the auto-save on the banner into Drafts (one draft per form that has
     * lines or weights) and hides the banner. The draft writes are queued at once
     * (also offline), before the auto-save is overwritten or deleted.
     */
    keepRecoveryAsDrafts({ quiet = false, unseen: waited = false } = {}) {
        const unseen = waited || !!this.recoveryUnseen;
        const data = this.takeRecovery();
        // An unfinished edit of a saved bill is not a new bill: it is dropped, as before. One the
        // banner never offered (typed over during the start-up check) is kept as a draft of that edit.
        const edit = editTargetOf(data);
        if (!data || (edit && !unseen)) return;
        const now = Date.now();
        const drafts = ['purchase', 'sale'].map(mode => {
            const form = data[mode] || (data.mode === mode && !data.purchase && !data.sale ? data : null);
            if (!form || !((form.items || []).length || (form.weights || []).length)) return null;
            const draft = {
                id: Helpers.generateId(),
                userId: data.userId,
                userName: AppState.userName || 'User',
                mode,
                timestamp: now,
                date: Helpers.getCurrentDateTime(),
                items: form.items || [],
                weights: form.weights || [],
                pendingBill: form.pendingBill || null,
                customerName: form.customerName || '',
                customerContact: form.customerContact || '',
                comments: form.comments || '',
                printComments: !!form.printComments
            };
            draft.laborCharges = form.laborCharges || 0;
            if (mode === 'purchase') {
                draft.billTotal = form.billTotal || 0;
            } else {
                draft.saleTotal = form.saleTotal || 0;
            }
            // A draft of an edit loads back as that edit, never as a second bill (#93)
            if (edit && edit.mode === mode) {
                Object.assign(draft, {
                    editingBillId: data.editingBillId, editingBillType: edit.billType, editingBase: edit.base, pendingBill: null
                });
            }
            return draft;
        }).filter(Boolean);
        if (!drafts.length) return;
        drafts.forEach(draft => {
            try {
                BillDrafts.saveDraft(draft).catch(e => console.error('Failed to keep the unsaved bill as a draft:', e));
            } catch (e) {
                console.error('Failed to keep the unsaved bill as a draft:', e);
            }
        });
        if (!quiet || unseen) UIManager.showToast(t('msg.billing.unsaved_moved_to_drafts'), 'info');
        this.updateDraftCount().catch(e => console.error('Draft count refresh failed:', e));
    },

    /**
     * The banner's Restore (true) or Discard (false). Restore needs an empty form:
     * it never replaces a bill on screen or a bill opened for editing. A form whose bill
     * is already saved is offered to open instead, an edit goes back on its bill (#93).
     * @async
     * @param {boolean} restore
     */
    async resolveRecovery(restore) {
        if (restore && this.pendingRecovery) {
            if (!this.formsFreeForRestore()) {
                UIManager.showToast(t('msg.billing.restore_needs_empty_form'), 'warning');
                return;
            }
            const data = this.pendingRecovery;
            if (data.userId !== AppState.currentUser?.uid) {
                this.takeRecovery();
                return;
            }
            if (restoring) return;
            restoring = true;
            let plan;
            try {
                plan = await this.planRestore(data);
            } finally {
                restoring = false;
            }
            // Kept on the banner (No / no connection), or replaced or typed over meanwhile
            if (!plan || this.pendingRecovery !== data) return;
            if (!this.formsFreeForRestore()) {
                UIManager.showToast(t('msg.billing.restore_needs_empty_form'), 'warning');
                return;
            }
            this.takeRecovery();
            const modes = Object.keys(plan.forms);
            if (modes.length) {
                if (plan.edit) this.openEditor(plan.edit.bill, plan.edit.billType);
                const mode = plan.edit ? editTargetOf(data).mode : (plan.forms[data.mode] ? data.mode : modes[0]);
                await this.recoverAutoSave({ ...data, mode, purchase: plan.forms.purchase || {}, sale: plan.forms.sale || {} },
                    { exactMode: plan.edit ? mode : null });
                // The edited bill's own day stays in the Date box
                if (plan.edit) this.prepareBillDates();
                this.triggerAutoSave();
            } else {
                await BillDrafts.deleteAutoSave(AppState.currentUser.uid).catch(e => console.error('Failed to delete auto-save:', e));
            }
            const opened = plan.saved.find(s => s.open);
            if (opened) this.openSavedBill(opened);
            return;
        }
        if (this.takeRecovery()) await BillDrafts.deleteAutoSave(AppState.currentUser.uid).catch(e => console.error('Failed to delete auto-save:', e));
    },

    /** Whether a bill is being entered: lines, weights, a bill open for editing or text in the entry boxes. */
    typingStarted() {
        return !this.formsFreeForRestore() || ENTRY_BOX_IDS.some(id => !!String(document.getElementById(id)?.value || '').trim());
    },

    /** Whether Restore may fill the forms: nothing typed and no bill open for editing. */
    formsFreeForRestore() {
        return this.editingBillIndex === undefined && this.editorEmpty('purchase') && this.editorEmpty('sale');
    },

    /** The form ('purchase' | 'sale') holding the bill open for editing, or null. */
    editFormMode() {
        if (this.editingBillIndex === undefined) return null;
        return this.editingBillType === 'retail' ? 'sale' : 'purchase';
    },

    /**
     * An edit belongs to its own form: with a bill of the other form open for editing, this form's Save
     * (and Save & print) is refused with a message saying which edit to finish first.
     * @param {'purchase'|'sale'} mode the form whose Save was pressed
     * @returns {boolean} true: refused (said so)
     */
    editOpenInOtherForm(mode) {
        const editing = this.editFormMode();
        if (!editing || editing === mode) return false;
        const number = this.getEditingBill()?.billNumber || '';
        UIManager.showToast(t(editing === 'sale' ? 'msg.billing.finish_sale_edit_first' : 'msg.billing.finish_purchase_edit_first', { number }), 'warning');
        return true;
    },

    /** What an auto-save or a draft of an edit carries (#93): the bill and the version the editor opened. */
    editMarker() {
        return {
            editingBillId: this.editingBillId || 'unknown',
            editingBillType: this.editingBillType || 'purchase',
            editingBase: FirebaseService.billVersion(this.getEditingBill())
        };
    },

    /**
     * Checks an auto-save or a draft against the saved bills before it goes back into the
     * form (#93), one server read per form at most (none for a bill in memory):
     * - an edit re-opens its bill (the server's copy); changed there since → asks, with both
     *   totals (BF-RESTORE); voided, gone, past its edit window or unknown → left out, said why;
     * - a new bill whose id is already saved (in memory, on the server, or offline in this
     *   phone's cache) is left out and offered to open;
     * - any other new bill goes back marked `restored`: its first save online creates it only
     *   while its id is still free (a transaction), so it never goes over a saved bill.
     * @param {Object} data - the auto-save, or a draft
     * @returns {Promise<?{edit: ?{bill: Object, billType: string}, forms: Object, saved: Array<{bill: Object, billType: string, open: boolean}>}>}
     *   null: restore nothing and keep the auto-save / draft
     */
    async planRestore(data) {
        const target = editTargetOf(data);
        const plan = { edit: null, forms: {}, saved: [] };
        for (const mode of ['purchase', 'sale']) {
            const form = formOf(data, mode);
            if (!formHasContent(form)) continue;
            if (target?.mode === mode) {
                const edit = await this.editToRestore(target, form);
                if (edit === false) return null;
                if (edit) {
                    plan.edit = edit;
                    plan.forms[mode] = { ...form, pendingBill: null };
                }
                continue;
            }
            const id = form.pendingBill?.id;
            if (!id) {
                plan.forms[mode] = form;
                continue;
            }
            const billType = mode === 'sale' ? 'retail' : 'purchase';
            const saved = await this.savedBillFor(billType, String(id));
            if (saved) {
                plan.saved.push({ bill: saved, billType, open: await this.askOpenSaved(saved, billType, form) });
                continue;
            }
            if (saved === undefined && form.pendingBill.knownSaved) {
                UIManager.showToast(t('msg.billing.copy_already_saved'), 'warning');
                continue;
            }
            if (saved === undefined) UIManager.showToast(t('msg.billing.restore_not_checked'), 'warning');
            // Not saved when checked (or not checkable): its saves online create it only while the id is free
            plan.forms[mode] = { ...form, pendingBill: { ...form.pendingBill, restored: true } };
        }
        return plan;
    },

    /**
     * "This bill is already saved … Open the saved bill?" for a restored copy whose id is a
     * saved bill (#93); with both totals (BF-RESTORE) when the copy's lines differ from it.
     * @param {Object} bill - the saved bill
     * @param {'purchase'|'retail'} billType
     * @param {Object} form - the copy (auto-save form, draft or the form on screen)
     * @returns {Promise<boolean>} true: open it
     */
    async askOpenSaved(bill, billType, form) {
        const figures = restoreFigures(form, billType === 'retail' ? 'sale' : 'purchase', bill);
        const number = bill.billNumber || '—';
        const text = figures.saved === figures.unsaved
            ? t('msg.billing.restore_already_saved', { number, total: formatRupees(figures.payable) })
            : t('msg.billing.restore_already_saved_differs', {
                number, saved: formatRupees(figures.saved), unsaved: formatRupees(figures.unsaved)
            });
        return !!(await UIManager.showModal(text, t('ui.billing.already_saved_title'), true, { confirmLabel: t('ui.confirm.open_saved_bill') }));
    },

    /** A save refused because its id is a bill saved on another phone (#93): offers to open it. */
    async offerSavedBill(bill, billType, form) {
        if (!bill?.id) return;
        const { saved, unsaved } = restoreFigures(form, billType === 'retail' ? 'sale' : 'purchase', bill);
        const open = await UIManager.showModal(t('msg.billing.saved_on_other_phone', {
            number: bill.billNumber || '—', saved: formatRupees(saved), unsaved: formatRupees(unsaved)
        }), t('ui.billing.already_saved_title'), true, { confirmLabel: t('ui.confirm.open_saved_bill') });
        if (open) this.openSavedBill({ bill, billType });
    },

    /**
     * The saved bill with a restored new bill's id (#93): from memory, else the server's copy
     * (`latestBill`, one read, never the cache); the server out of reach: this phone's cache.
     * @returns {Promise<?Object|undefined>} null: not saved; undefined: not on this phone and
     *   the server couldn't be asked
     */
    async savedBillFor(billType, id) {
        const history = historyOf(billType);
        const index = findBillIndex(history, id, -1);
        if (index !== -1) return history[index];
        try {
            const res = await UIManager.withLoading(() => FirebaseService.latestBill(BILL_COLLECTIONS[billType], { id }, { idOnly: true }));
            return res.bill || null;
        } catch (error) {
            console.warn('Checking whether a restored bill was saved failed:', error?.code || error);
            return (await FirebaseService.billOnThisPhone(BILL_COLLECTIONS[billType], id)) || undefined;
        }
    },

    /**
     * The bill an unsaved edit goes back on (#93): the server's copy (`latestBill`, one read).
     * @returns {Promise<?{bill: Object, billType: string}|false>} null: leave this edit out (said
     *   why); false: restore nothing (the user said No, or it needs the connection)
     */
    async editToRestore(target, form) {
        if (!target.id) {
            UIManager.showToast(t('msg.billing.restore_edit_unknown'));
            return null;
        }
        const history = historyOf(target.billType);
        const inMemory = history[findBillIndex(history, target.id, -1)] || null;
        let bill;
        try {
            bill = (await UIManager.withLoading(() => FirebaseService.latestBill(BILL_COLLECTIONS[target.billType], { id: target.id }, { idOnly: true }))).bill;
        } catch (error) {
            console.warn('Reading the bill of a restored edit failed:', error?.code || error);
            if (!inMemory) {
                UIManager.showToast(t('msg.billing.restore_edit_offline'), 'warning');
                return false;
            }
            // The save checks the server's copy again before writing
            UIManager.showToast(t('msg.billing.latest_check_failed'), 'warning');
            bill = inMemory;
        }
        if (!bill) {
            UIManager.showToast(t('msg.common.bill_not_found'));
            return null;
        }
        if (!isActiveBill(bill)) {
            UIManager.showToast(t('msg.void.already'));
            return null;
        }
        if (!canEditBill(bill)) {
            UIManager.showToast(editRefusedMessage(bill));
            return null;
        }
        // DUE-ADJUST (D-107): an advance adjusted on it since the edit was kept
        if (adjustedNoEdit(bill)) return null;
        if (target.base && FirebaseService.billVersion(bill) === target.base) return { bill, billType: target.billType };
        const { saved, unsaved } = restoreFigures(form, target.mode, bill);
        const apply = await UIManager.showModal(
            t('msg.billing.restore_edit_changed', { saved: formatRupees(saved), unsaved: formatRupees(unsaved) }),
            t('ui.billing.restore_changed_title'), true, { confirmLabel: t('ui.confirm.apply_edit') });
        return apply ? { bill, billType: target.billType } : false;
    },

    /** Opens a saved bill's details (History), e.g. the one a restored copy turned out to be. */
    openSavedBill({ bill, billType }) {
        Promise.resolve(window.app?.history?.viewBill?.(`id:${bill.id}`, billType))
            .catch(e => console.error('Opening the saved bill failed:', e));
    },

    /** Redraws the banner and the bill number lines in the new language. */
    refreshForLanguage() {
        if (this.pendingRecovery) this.showRecoveryBanner(this.pendingRecovery);
        this.renderBillNumber();
    },

    /**
     * Recover auto-saved data
     * @async
     * @param {Object} autoSaveData - Auto-save data to recover
     * @param {{exactMode?: ?string}} [options] - the form holding an unsaved edit over its bill:
     *   its name, labour and comments are put back even when empty
     */
    async recoverAutoSave(autoSaveData, { exactMode = null } = {}) {
        const put = (mode, id, value, empty = '') => {
            const el = document.getElementById(id);
            if (el && (exactMode === mode || value)) el.value = value || empty;
        };
        try {
            if (autoSaveData.mode !== this.currentMode) {
                const modeBtn = autoSaveData.mode === 'purchase' 
                    ? document.getElementById('purchaseModeBtn')
                    : document.getElementById('saleModeBtn');
                if (modeBtn) {
                    this.switchMode(autoSaveData.mode, { currentTarget: modeBtn });
                }
            }
            
            await new Promise(resolve => setTimeout(resolve, 50));
            
            // Restore purchase data
            const purchaseData = autoSaveData.purchase || (autoSaveData.mode === 'purchase' ? autoSaveData : {});
            if (purchaseData.items || purchaseData.weights || purchaseData.selectedItem || purchaseData.rate) {
                PurchaseManager.setBillItems(purchaseData.items || []);
                PurchaseManager.setWeights(purchaseData.weights || []);
                PurchaseManager.setPendingBill(purchaseData.pendingBill);
                
                if (purchaseData.selectedItem) {
                    const itemSelect = document.getElementById('billItem');
                    if (itemSelect) {
                        this.restoreEditedLineOption('billItem', purchaseData.selectedItem, purchaseData.weights);
                        itemSelect.value = purchaseData.selectedItem;
                        this.loadRates();
                    }
                }
                
                setTimeout(() => {
                    if (purchaseData.rate) {
                        const rateInput = document.getElementById('billRate');
                        if (rateInput) { rateInput.value = purchaseData.rate; clearFieldError('billRate'); }
                    }
                }, 100);
                
                if (purchaseData.typedWeight) {
                    const weightInput = document.getElementById('newWeight');
                    if (weightInput) weightInput.value = purchaseData.typedWeight;
                }
                
                put('purchase', 'customerName', purchaseData.customerName);
                if (exactMode === 'purchase' || purchaseData.customerName || purchaseData.customerContact) restorePartyPhone('customerName', purchaseData.customerContact, { editing: exactMode === 'purchase' });
                put('purchase', 'manualLaborCharges', purchaseData.laborCharges, '0');
                put('purchase', 'billComments', purchaseData.comments);
                setPrintComments('billPrintComments', purchaseData.printComments);
                
                PurchaseManager.renderBill();
                PurchaseManager.renderWeights();
            }

            // Restore sale data
            const saleData = autoSaveData.sale || (autoSaveData.mode === 'sale' ? autoSaveData : {});
            if (saleData.items || saleData.weights || saleData.selectedItem || saleData.rate) {
                RetailSaleManager.setSaleItems(saleData.items || []);
                RetailSaleManager.setSaleWeights(saleData.weights || []);
                RetailSaleManager.setPendingBill(saleData.pendingBill);
                RetailSaleManager.setLabour(saleData.laborCharges);
                
                if (saleData.selectedItem) {
                    const saleItemSelect = document.getElementById('saleItem');
                    if (saleItemSelect) {
                        this.restoreEditedLineOption('saleItem', saleData.selectedItem, saleData.weights);
                        saleItemSelect.value = saleData.selectedItem;
                        this.loadSaleRates();
                    }
                }
                
                setTimeout(() => {
                    if (saleData.rate) {
                        const saleRateInput = document.getElementById('saleRate');
                        if (saleRateInput) { saleRateInput.value = saleData.rate; clearFieldError('saleRate'); }
                    }
                }, 100);
                
                if (saleData.typedWeight) {
                    const saleWeightInput = document.getElementById('saleWeight');
                    if (saleWeightInput) saleWeightInput.value = saleData.typedWeight;
                }
                
                put('sale', 'saleCustomerName', saleData.customerName);
                if (exactMode === 'sale' || saleData.customerName || saleData.customerContact) restorePartyPhone('saleCustomerName', saleData.customerContact, { editing: exactMode === 'sale' });
                put('sale', 'saleComments', saleData.comments);
                setPrintComments('salePrintComments', saleData.printComments);
                
                RetailSaleManager.renderSalesBill();
                RetailSaleManager.renderSaleWeights();
            }

            UIManager.showToast(t('msg.billing.bill_recovered_successfully'));
            UIManager.hapticFeedback('success');
            
        } catch (error) {
            console.error('Failed to recover auto-save:', error);
            UIManager.showToast(t('msg.billing.failed_recover_bill'));
        }
    },

    // -------------------- EDIT BILL --------------------

    /**
     * The copy of a bill the editor starts from (#127): the server's, read once, because an
     * older bill isn't live and may have changed on another phone. Changed → asks before
     * loading the latest; voided or gone → says so. Offline: the copy in memory (saving an
     * edit needs the internet and checks payments again).
     * @param {'purchase'|'retail'|'wholesale'} billType
     * @param {Object} bill
     * @returns {Promise<?Object>} the bill to edit, null to stop
     */
    async latestCopyForEdit(billType, bill) {
        const collKey = { purchase: 'purchases', retail: 'retailSales', wholesale: 'wholesaleSales' }[billType];
        let res;
        try {
            res = await UIManager.withLoading(() => FirebaseService.latestBill(collKey, bill));
        } catch (error) {
            console.warn('Reading the latest bill before editing failed:', error?.code || error);
            UIManager.showToast(t('msg.billing.latest_check_failed'), 'warning');
            return bill;
        }
        if (!res.bill) {
            UIManager.showToast(t('msg.common.bill_not_found'));
            return null;
        }
        if (!isActiveBill(res.bill)) {
            UIManager.showToast(t('msg.void.already'));
            return null;
        }
        if (!res.changed) return res.bill;
        const reload = await UIManager.showModal(t('msg.billing.changed_elsewhere_reload'), t('ui.billing.changed_elsewhere_title'), true, { confirmLabel: t('ui.confirm.reload') });
        return reload ? res.bill : null;
    },

    /**
     * Just before an edit is saved (#127): the server's copy again (no read when a listener
     * keeps the bill current). Changed on another phone since the editor opened → asks
     * before saving; voided or gone → stops. A failed read goes on: the save's transaction
     * needs the server and still refuses a payment recorded elsewhere.
     * @param {'purchase'|'retail'|'wholesale'} billType
     * @param {Object} bill - the copy the editor opened
     * @returns {Promise<boolean>} true to save
     */
    async stillLatestBeforeSave(billType, bill) {
        const collKey = { purchase: 'purchases', retail: 'retailSales', wholesale: 'wholesaleSales' }[billType];
        let res;
        try {
            res = await FirebaseService.latestBill(collKey, bill);
        } catch (error) {
            console.warn('Reading the latest bill before saving the edit failed:', error?.code || error);
            return true;
        }
        if (!res.bill) {
            UIManager.showToast(t('msg.common.bill_not_found'));
            return false;
        }
        if (!isActiveBill(res.bill)) {
            UIManager.showToast(t('msg.billing.edit_voided'));
            return false;
        }
        if (adjustedNoEdit(res.bill)) return false;
        if (!res.changed) return true;
        return !!(await UIManager.showModal(t('msg.billing.changed_while_editing'), t('ui.billing.changed_elsewhere_title'), true, { confirmLabel: t('ui.confirm.save_anyway') }));
    },

    /**
     * Edit an existing bill
     * @async
     * @param {number} billIndex - Index of bill in history
     * @param {'purchase'|'sale'} billType - Type of bill
     */
    async editBill(billIndex, billType = 'purchase') {
        try {
            // Determine which history array to use based on type
            let history;
            if (billType === 'purchase') {
                history = AppState.purchaseHistory;
            } else if (billType === 'retail') {
                history = AppState.retailSalesHistory;
            } else if (billType === 'wholesale') {
                history = AppState.salesHistory;
            } else {
                UIManager.showToast(t('msg.billing.unknown_bill_type', { billType }));
                return;
            }
            // Prefer the id stored by viewBill: indices shift when records are added
            let resolvedIndex = findBillIndex(history, window.currentBillId, billIndex);
            let bill = history[resolvedIndex];
            if (!bill) {
                UIManager.showToast(t('msg.common.bill_not_found'));
                return;
            }
            if (!canEditBill(bill)) {
                // #124: a try to change a bill past its edit window goes to the owner's review
                if (isActiveBill(bill) && (AppState.userRole === 'manager' || (bill.userId && bill.userId === AppState.currentUser?.uid))) {
                    SecurityMonitor.noteOldBillTry(bill, billType, 'edit');
                }
                UIManager.showToast(editRefusedMessage(bill));
                return;
            }
            // DUE-ADJUST (D-107): a bill with an advance adjusted on it keeps its money as it is
            if (adjustedNoEdit(bill)) return;
            const latest = await this.latestCopyForEdit(billType, bill);
            if (!latest) return;
            if (latest !== bill) {
                bill = latest;
                const i = findBillIndex(history, bill.id, -1);
                if (i !== -1) resolvedIndex = i;
            }
            // The server's copy may have had an advance adjusted on it since this phone loaded the bill
            if (adjustedNoEdit(bill)) return;
            if (billType === 'wholesale') {
                // Wholesale bills are edited on the Wholesale page, with the same window and record (U-30)
                UIManager.closeSheet(document.getElementById('billDetailsOverlay'));
                await window.app?.wholesaleSales?.openEditor?.(bill);
                return;
            }
            this.openEditor(bill, billType, resolvedIndex);
        } catch (error) {
            console.error('Failed to load bill for editing:', error);
            UIManager.showToast(t('msg.billing.failed_load_bill'));
        }
    },

    /**
     * Opens `bill` in the form as an edit: the editor's state and the bill's lines, names
     * and payment (editBill, and an unsaved edit restored on its bill, #93).
     * @param {Object} bill - the copy the save builds on
     * @param {'purchase'|'retail'|'wholesale'} billType
     * @param {number} [index] - its place in the history list
     */
    openEditor(bill, billType, index = findBillIndex(historyOf(billType), bill.id, -1)) {
        hideUndo();
        this.editingBillIndex = index;
        this.editingBillId = bill.id;
        this.editingBillType = billType;
        // Payment state when the editor opened: a payment recorded elsewhere before
        // saving must cause a conflict instead of being overwritten by the form values
        this.editingBillPaymentSig = FirebaseService.loadedPaymentSignature(bill);
        this.editingBill = bill;

        // Retail bills use 'sale' mode, wholesale cannot be edited from billing tab
        const mode = billType === 'retail' ? 'sale' : 'purchase';
        if (this.currentMode !== mode) {
            const btn = mode === 'sale' ? document.getElementById('saleModeBtn') : document.getElementById('purchaseModeBtn');
            this.switchMode(mode, { currentTarget: btn });
        }

        UIManager.closeSheet(document.getElementById('billDetailsOverlay'));

        if (mode === 'purchase') {
            PurchaseManager.setBillItems(bill.items.map(item => ({ ...item })));
            PurchaseManager.setWeights([]);
            
            if (bill.customerName) document.getElementById('customerName').value = bill.customerName;
            setPartyPhone('customerPhone', billContactText(bill), { editing: true });
            if (bill.comments) document.getElementById('billComments').value = bill.comments;
            setPrintComments('billPrintComments', bill.printComments);
            // Labour and payment as BILL-PAY reads them (every stored shape), so an edit that
            // changes no money is recognised and keeps the stored figures (#129)
            const labour = billLabour(bill);
            const labourBox = document.getElementById('manualLaborCharges');
            const labourTick = document.getElementById('autoLaborCharge');
            // Ticked with no heavy packet is ₹0 with its working "6 × 0" (T-LAB-2 reads it): it reopens ticked
            if (labourTick) labourTick.checked = labourTicked(bill);
            if (labour && labourBox) labourBox.value = labour;
            // Labour typed by hand (its saved working doesn't give it) stays as typed; else it follows the heavy bags (D-072)
            if (labourBox) {
                if (labour > 0 && !labourWorkingParts(bill.laborCalc, labour)) labourBox.dataset.manuallySet = 'true';
                else delete labourBox.dataset.manuallySet;
            }
            PurchaseManager.editLabourBags = PurchaseManager.computeTotals(0).heavyPackets;
            PurchaseManager.editLabour = labour;
            
            const paid = readPayment(bill);
            if (paid.online > 0) {
                showAmount(document.getElementById('onlinePayment'), paid.online);
                document.getElementById('onlineCheckbox').checked = true;
            }
            if (paid.cash > 0) {
                showAmount(document.getElementById('cashPayment'), paid.cash);
                document.getElementById('cashCheckbox').checked = true;
            }
            // An advance is a due below 0 (D-072)
            if (paid.due !== 0) {
                showAmount(document.getElementById('dueAmount'), paid.due);
                document.getElementById('dueCheckbox').checked = true;
            }
            
            PurchaseManager.renderBill();
            PurchaseManager.updateTotals();
            this.prepareBillDates();
            
            window.app.nav.showTab('billing');
        } else {
            RetailSaleManager.setSaleItems(bill.items.map(item => ({ ...item })));
            RetailSaleManager.setSaleWeights([]);
            RetailSaleManager.setLabour(saleLabour(bill));
            
            if (bill.customerName) document.getElementById('saleCustomerName').value = bill.customerName;
            setPartyPhone('saleCustomerPhone', billContactText(bill), { editing: true });
            if (bill.comments) document.getElementById('saleComments').value = bill.comments;
            setPrintComments('salePrintComments', bill.printComments);
            
            // Payment as BILL-PAY reads it (payment object first, then top-level fields)
            const paid = readPayment(bill);
            const onlineValue = paid.online;
            const cashValue = paid.cash;
            
            if (onlineValue > 0) {
                showAmount(document.getElementById('saleOnlinePayment'), onlineValue);
                document.getElementById('saleOnlineCheckbox').checked = true;
            }
            if (cashValue > 0) {
                showAmount(document.getElementById('saleCashPayment'), cashValue);
                document.getElementById('saleCashCheckbox').checked = true;
            }
            
            const dueValue = paid.due;
            if (dueValue !== 0) {
                showAmount(document.getElementById('saleDueAmount'), dueValue);
                document.getElementById('saleDueCheckbox').checked = true;
            }
            
            RetailSaleManager.renderSalesBill();
            RetailSaleManager.updateSaleTotals();
            this.prepareBillDates();
            
            window.app.nav.showTab('billing');
        }
    },

    /**
     * Saved copy of the bill open in the editor (null when not editing / not found).
     * @returns {Object|null}
     */
    getEditingBill() {
        if (this.editingBillIndex === undefined) return null;
        if (this.editingBill) return this.editingBill;
        const type = this.editingBillType || 'purchase';
        const history = type === 'purchase' ? AppState.purchaseHistory
            : type === 'retail' ? AppState.retailSalesHistory : AppState.salesHistory;
        const index = findBillIndex(history || [], this.editingBillId, this.editingBillIndex);
        return index === -1 ? null : history[index] || null;
    },

    /**
     * Save edited bill. Called from inside the purchase/retail save locks.
     * @async
     * @param {Object} [options]
     * @param {Function} [options.onWriteIssued] - Called with the updated bill as soon
     *   as the Firestore write is issued (used to start printing early)
     * @returns {Promise<Object>} Updated bill
     */
    async saveEditedBill(options = {}) {
        try {
            if (this.editingBillIndex === undefined) {
                return this.currentMode === 'purchase' ? PurchaseManager._saveBill(options) : RetailSaleManager._completeSale(options);
            }
            // Edits are checked against the server copy (transaction), so they need a connection.
            if (typeof navigator !== 'undefined' && navigator.onLine === false) {
                UIManager.showToast(t(EDIT_OFFLINE_KEY));
                return undefined;
            }

            const billIndex = this.editingBillIndex;
            const billType = this.editingBillType || 'purchase';
            
            // Determine which history array to use based on type
            let history;
            if (billType === 'purchase') {
                history = AppState.purchaseHistory;
            } else if (billType === 'retail') {
                history = AppState.retailSalesHistory;
            } else if (billType === 'wholesale') {
                history = AppState.salesHistory;
            } else {
                UIManager.showToast(t('msg.billing.unknown_bill_type', { billType }));
                return;
            }
            const currentIndex = findBillIndex(history, this.editingBillId, billIndex);
            // The copy the editor opened: its payments are what the save is checked against
            const bill = this.editingBill || history[currentIndex];
            
            if (!bill) {
                UIManager.showToast(t('msg.billing.original_bill_not_found'));
                return;
            }
            if (!(await this.stillLatestBeforeSave(billType, bill))) return undefined;

            // The edited bill's own form, never the form on screen (an edit belongs to its form)
            if (billType === 'purchase') {
                const billItems = PurchaseManager.getBillItems();
                // Totals come from the items, never from the (rounded) text on screen
                const { billTotal, laborCharges, totalPackets, grandTotal } = PurchaseManager.computeTotals();
                // Money untouched: the stored figures stay exactly (paise of an old bill included);
                // else whole rupees with the split settled on the new payable (MONEY-ROUND, #129)
                const keepMoney = editKeepsMoney({ bill, items: billItems, labour: PurchaseManager.typedLabour(), typed: PurchaseManager.readTypedSplit() });
                const split = PurchaseManager.readPaymentSplit();
                const customerName = Helpers.getInputText('customerName');
                const contact = partyPhoneText('customerName');
                const comments = Helpers.getInputText('billComments');
                const printComments = readPrintComments('billPrintComments');
                
                const checks = await BillChecksUI.confirmSave('purchase', editCheckContext(bill), { deferWarnings: true });
                if (!checks.ok) return undefined;
                
                // The working is saved only when the labour follows it, as on a new bill (BA-10)
                const laborCalculationSpan = document.getElementById('laborCalculation');
                const labourTyped = !document.getElementById('autoLaborCharge')?.checked || !!document.getElementById('manualLaborCharges')?.dataset.manuallySet;
                const laborCalc = labourTyped ? null : laborCalculationSpan?.dataset.working || null;

                const money = keepMoney ? {} : {
                    items: billItems,
                    billTotal,
                    laborCharges,
                    laborCalc,
                    totalPackets,
                    grandTotal,
                    amountPayable: grandTotal,
                    onlinePayment: split.online,
                    cashPayment: split.cash,
                    payment: buildPaymentSplit(split, grandTotal, editIgnoreUnder(bill, split, grandTotal, ignoreDiffUnder(AppState.settings?.checkThresholds)))
                };
                // "Cleared" follows the new due (D-072)
                const updatedBill = withClearedFromDue({
                    ...withBillContact(bill, contact),
                    ...money,
                    customerName,
                    comments,
                    printComments,
                    editedAt: new Date().toISOString(),
                    editedBy: AppState.currentUser ? AppState.currentUser.uid : 'unknown',
                    ...BillChecksUI.billFields(checks, bill)
                }, bill);

                // Wait for the server: only a committed edit is printed, kept and cleared from the editor.
                const reason = await askEditReason(bill, updatedBill, checks);
                if (reason === null) return undefined;
                FirebaseService.withLoadedPaymentSignature(updatedBill, this.editingBillPaymentSig);
                // The audit entry lands with the edit and its edit record (D-3)
                await commitBillEdit(FirebaseService.updatePurchase(updatedBill, {
                    reason,
                    audit: AuditService.entry(AuditService.ACTIONS.EDIT_BILL, {
                        billNumber: updatedBill.billNumber || 'N/A',
                        amount: billTotal,
                        supplier: customerName
                    })
                }));
                if (typeof options.onWriteIssued === 'function') options.onWriteIssued(updatedBill);
                const savedIndex = findBillIndex(AppState.purchaseHistory, bill.id, currentIndex);
                if (savedIndex !== -1) AppState.purchaseHistory[savedIndex] = updatedBill;
                
                this._refreshAfterEdit();
                
                UIManager.showToast(t('msg.billing.bill_updated_successfully'));
                // A weights photo taken while editing is linked to the bill (D-113)
                WeightPhotoDrafts.saved(updatedBill);
                
                this.clearEditState();
                PurchaseManager.clearBill();
                
                return updatedBill;
            } else {
                const saleItems = RetailSaleManager.getSaleItems();
                const labour = RetailSaleManager.typedLabour();
                const { total: salesTotal, packetsSaved: totalPackets } = RetailSaleManager.computeTotals();
                const sameLabour = labour === saleLabour(bill);
                const keepMoney = sameLabour && editKeepsMoney({ bill, items: saleItems, typed: RetailSaleManager.readTypedSplit() });
                const saleSplit = RetailSaleManager.readPaymentSplit();
                const saleCustomer = Helpers.getInputText('saleCustomerName');
                const saleContact = partyPhoneText('saleCustomerName');
                const saleComments = Helpers.getInputText('saleComments');
                const printComments = readPrintComments('salePrintComments');

                const checks = await BillChecksUI.confirmSave('retail', editCheckContext(bill), { deferWarnings: true });
                if (!checks.ok) return undefined;

                const saleMoney = keepMoney ? {} : {
                    items: saleItems,
                    total: salesTotal,
                    saleTotal: salesTotal,
                    // Written only when it changes: an old bill without the field stays without it (SALE-LAB)
                    ...(sameLabour ? {} : { laborCharges: labour }),
                    totalPackets: totalPackets,
                    onlinePayment: saleSplit.online,
                    cashPayment: saleSplit.cash,
                    payment: buildPaymentSplit(saleSplit, salesTotal, editIgnoreUnder(bill, saleSplit, salesTotal, ignoreDiffUnder(AppState.settings?.checkThresholds)))
                };
                const updatedSale = withClearedFromDue({
                    ...withBillContact(bill, saleContact),
                    ...saleMoney,
                    customerName: saleCustomer,
                    comments: saleComments,
                    printComments: printComments,
                    editedAt: new Date().toISOString(),
                    editedBy: AppState.currentUser ? AppState.currentUser.uid : 'unknown',
                    ...BillChecksUI.billFields(checks, bill)
                }, bill);

                const reason = await askEditReason(bill, updatedSale, checks);
                if (reason === null) return undefined;
                FirebaseService.withLoadedPaymentSignature(updatedSale, this.editingBillPaymentSig);
                await commitBillEdit(FirebaseService.updateRetailSale(updatedSale, {
                    reason,
                    audit: AuditService.entry(AuditService.ACTIONS.EDIT_SALE, {
                        billNumber: updatedSale.billNumber || 'N/A',
                        amount: salesTotal,
                        customer: saleCustomer
                    })
                }));
                if (typeof options.onWriteIssued === 'function') options.onWriteIssued(updatedSale);
                const saleIndex = AppState.retailSalesHistory.findIndex(s => s.id === bill.id);
                if (saleIndex !== -1) {
                    AppState.retailSalesHistory[saleIndex] = updatedSale;
                }
                
                this._refreshAfterEdit();
                
                UIManager.showToast(t('msg.billing.sale_updated_successfully'));
                
                this.clearEditState();
                RetailSaleManager.clearSale();
                
                return updatedSale;
            }
            
        } catch (error) {
            console.error('Failed to update bill:', error);
            // Known outcomes keep the editor open so nothing typed is lost.
            if (isStorageFullError(error)) {
                UIManager.showToast(t(STORAGE_FULL_KEY), 'error');
                return undefined;
            }
            if (error?.code === 'conflict' || error?.code === 'edit-timeout') {
                UIManager.showToast(t(error.code === 'edit-timeout' ? 'msg.billing.edit_timeout' : 'msg.billing.edit_conflict'));
                return undefined;
            }
            if (error?.code === 'voided') {
                UIManager.showToast(t('msg.billing.edit_voided'));
                return undefined;
            }
            if (error?.code === 'adjusted') {
                UIManager.showToast(t('msg.dues_add.adjusted_no_edit'), 'warning');
                return undefined;
            }
            if (error?.code === 'unavailable' || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
                UIManager.showToast(t(EDIT_OFFLINE_KEY));
                return undefined;
            }
            // Refused by the rules (a wrong phone clock fails the audit entry's time; else an edit
            // without its record, OD-14): never the raw message
            if (error?.code === 'permission-denied') {
                UIManager.showToast(t(await refusedForClock(error) ? 'msg.common.phone_clock_wrong_save' : 'msg.billing.edit_refused'), 'error');
                return undefined;
            }
            UIManager.showToast(t('msg.billing.failed_update_bill', { message: friendlyError(error) }));
            throw error;
        }
    },

    /**
     * Refresh derived views after an edit without blocking the save.
     * @private
     */
    _refreshAfterEdit() {
        Promise.resolve()
            .then(() => FirebaseService.calculateStock())
            .then(stock => { AppState.stock = stock; })
            .catch(error => console.error('Stock recalculation after edit failed:', error))
            .finally(() => {
                if (typeof window.app?.finance?.calculateOverview === 'function') {
                    window.app.finance.calculateOverview();
                }
                if (typeof window.app?.outstanding?.renderDue === 'function') {
                    window.app.outstanding.renderDue();
                }
            });
    },

    // -------------------- DELEGATE METHODS --------------------
    // These methods delegate to the appropriate manager for backward compatibility

    // Purchase delegates
    addWeight: (autoAdd) => PurchaseManager.addWeight(autoAdd),
    renderWeights: () => PurchaseManager.renderWeights(),
    removeWeight: (index) => PurchaseManager.removeWeight(index),
    clearWeights: () => PurchaseManager.clearWeights(),
    addToBill: (autoAdd) => PurchaseManager.addToBill(autoAdd),
    renderBill: () => PurchaseManager.renderBill(),
    deleteBillItem: (index) => PurchaseManager.deleteBillItem(index),
    editBillItem: (index) => PurchaseManager.editBillItem(index),
    updateTotals: (heavy) => PurchaseManager.updateTotals(heavy),
    updatePaymentTotal: () => PurchaseManager.updatePaymentTotal(),
    fillPayableAmount: (type) => PurchaseManager.fillPayableAmount(type),
    saveBillToHistory: (options) => PurchaseManager.saveBillToHistory(options),
    printBill: () => PurchaseManager.printBill(),
    shareWhatsApp: (asText) => PurchaseManager.shareWhatsApp(asText),
    /** ⋯ › Share draft (D-129): the form that is open. */
    shareDraft(asText = false) {
        document.getElementById('billMenu')?.removeAttribute('open');
        return this.currentMode === 'sale' ? RetailSaleManager.shareSaleWhatsApp(asText) : PurchaseManager.shareWhatsApp(asText);
    },
    pickContact: () => Helpers.pickContact('customerName'),
    getBillItems: () => PurchaseManager.getBillItems(),
    getWeights: () => PurchaseManager.getWeights(),

    // Retail sale delegates  
    addSaleWeight: (autoAdd) => RetailSaleManager.addSaleWeight(autoAdd),
    renderSaleWeights: () => RetailSaleManager.renderSaleWeights(),
    removeSaleWeight: (index) => RetailSaleManager.removeSaleWeight(index),
    clearSaleWeights: () => RetailSaleManager.clearSaleWeights(),
    addToSalesBill: (autoAdd) => RetailSaleManager.addToSalesBill(autoAdd),
    renderSalesBill: () => RetailSaleManager.renderSalesBill(),
    removeSalesItem: (index) => RetailSaleManager.removeSaleItem(index),
    removeSaleItem: (index) => RetailSaleManager.removeSaleItem(index),
    editSaleItem: (index) => RetailSaleManager.editSaleItem(index),
    updateSaleTotals: () => RetailSaleManager.updateSaleTotals(),
    updateSaleRunningTotal: () => RetailSaleManager.updateSaleRunningTotal(),
    updateSalePaymentTotal: () => RetailSaleManager.updateSalePaymentTotal(),
    fillReceivableAmount: (type) => RetailSaleManager.fillReceivableAmount(type),
    fillSalePayableAmount: (type) => RetailSaleManager.fillReceivableAmount(type),
    putRestInDue: (mode) => (mode === 'sale' ? RetailSaleManager.putRestInDue() : PurchaseManager.putRestInDue()),
    completeSale: () => RetailSaleManager.completeSale(),
    shareSaleWhatsApp: (asText) => RetailSaleManager.shareSaleWhatsApp(asText),
    printSale: () => RetailSaleManager.printSale(),
    pickSaleContact: () => RetailSaleManager.pickSaleContact(),
    getSaleItems: () => RetailSaleManager.getSaleItems(),
    getSaleWeights: () => RetailSaleManager.getSaleWeights()
};

// Note: BillingManager.init() is called from main.js after all modules are loaded

export { BillingManager, PurchaseManager, RetailSaleManager };

// Data changes re-render this page (firestore-service.js emits, utils/events.js).
// Showing Billing (or the app again) sets the Date boxes: the role's days, today if the day changed (#147)
if (typeof window !== 'undefined') {
    window.addEventListener('aadhat:tabshown', (event) => {
        if (event.detail?.tabId === 'billing') BillingManager.prepareBillDates();
    });
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') BillingManager.prepareBillDates();
    });
    window.addEventListener('aadhat:langchange', () => {
        renderBillDateLine('billDate');
        renderBillDateLine('saleDate');
    });
    // Name suggestions on the customer / supplier fields (#139 phase 1)
    bindPartySuggest();
    // The Phone field's hint and auto-fill on every bill form (D-123)
    bindPartyPhone();
}

onUnsavedBillCheck(() => !BillingManager.editorEmpty('purchase') || !BillingManager.editorEmpty('sale'));
on(REFRESH.billingDropdown, () => {
    BillingManager.loadItemsDropdown();
    BillingManager.loadSaleItemsDropdown();
    BillingManager.renderBillNumber();
});
on(ITEM_FREQUENCY_CHANGED, (data) => {
    if (data) BillingManager.itemFrequency = { purchase: {}, sale: {}, ...data };
    BillingManager.loadItemsDropdown();
    BillingManager.loadSaleItemsDropdown();
});
