/**
 * @fileoverview Purchase module for managing purchase transactions
 * Handles purchase bill creation, weight tracking, and saving
 * @module modules/purchase
 */

import { AppState } from '../utils/state.js';
import { printNoteDefault } from '../utils/print-note.js';
import { UIManager } from '../ui/ui-manager.js';
import { FirebaseService } from '../firebase/firestore-service.js';
import { AuditService } from '../services/audit.js';
import { PrinterService } from '../services/printer.js';
import { Helpers } from '../utils/helpers.js';
import { KEPT_SERVER_PAYMENT_KEY, normalizeLabourSettings, formatRate, formatRupees, formatKg, formatWeight, formatAmount, readPayment } from '../utils/money.js';
import { adjustPlan } from '../utils/added-dues.js';
import { advancesFor, advanceTicked, renderAdvanceAdjust } from '../ui/advance-adjust.js';
import {
    autoLabour, bagChecks, buildPaymentSplit, withLineRate, computeLine, computePurchaseTotals, draftLineSum, editSplitFor, ignoreDiffUnder, paidOnScreen, payableOnScreen,
    paymentSplit, pendingLine, prefillPayment, restInDue, shownAmount, sumWeights, tickRest, validatePaymentSplit
} from '../utils/calc/billing.js';
import { showAmount } from '../ui/number-input.js';
import { showUndo, hideUndo } from '../ui/undo-bar.js';
import { showLastSaved } from '../ui/last-saved.js';
import { lineNameHtml } from '../ui/bill-line.js';
import { BillChecksUI, clearFieldError, readTypedNumber, showFieldError } from '../ui/bill-highlight.js';
import { settlePendingLine } from '../ui/pending-line.js';
import { checkBagWeight, checkLineRate, confirmLineBags, keptBagChecks } from '../ui/rate-check.js';
import { t, tn } from '../i18n/index.js';
import { friendlyError } from '../utils/friendly-error.js';
import { icon } from '../ui/icons.js';
import { infoTipHtml } from '../ui/info-tip.js';
import { emit, BILL_CLEARED } from '../utils/events.js';
import { saveFailedText, SAVED_ON_PHONE_KEY, SAVE_UNCONFIRMED_KEY } from '../utils/storage-full.js';
import { buildDraftShareText } from '../utils/bill-share.js';
import { contactFields } from '../utils/party-contact.js';
import { partyPhoneText, setPartyPhone } from '../ui/party-phone.js';
import { shareBill } from '../services/bill-image-share.js';
import { afterBillSaved, sendChoices } from '../ui/bill-send-ticks.js';
import { lineItemIdentity, isArchivedItem } from '../utils/item-catalog.js';
import { billTimeFor, validateBillDay } from '../utils/bill-date.js';
import { allowBackdatedCash, billDateWho, lockBillDate, pickedBillDay, resetBillDate } from '../ui/bill-date-input.js';
import { WeightPhotoDrafts } from '../ui/photo-weights.js';

/** Name to show for a catalogue item or bill line in the chosen item-name language. */
const lineLabel = (line) => lineItemIdentity(line && 'itemId' in line ? line : { itemId: line?.id, name: line?.name }, AppState.items, AppState.settings.showHindi).label;

/** Each payment row: [amount box, tick box]. */
const PAY_IDS = {
    online: ['onlinePayment', 'onlineCheckbox'],
    cash: ['cashPayment', 'cashCheckbox'],
    due: ['dueAmount', 'dueCheckbox']
};

/** Buttons disabled while a purchase save/print is in flight */
const PURCHASE_BUTTONS = '#saveBillBtn, #printBillBtn';

/**
 * @type {Array<Object>} Current bill items for purchase mode
 * @private
 */
let billItems = [];

/**
 * @type {Array<number>} Weight entries for purchase mode
 * @private
 */
let weights = [];
/** Confirms of heavy bags among the weights (BF-BAGCHECK), moved onto the line at Add to bill. */
let weightChecks = [];
/** The line taken back into the entry boxes to edit (its rate confirm is kept if put back unchanged). */
let editedLine = null;

/**
 * Id (and bill number, once issued) of the bill being entered. Created with the
 * bill and reused by every save attempt, so a retry after a timeout overwrites
 * the same document instead of creating a second bill (#70). Cleared only after
 * a confirmed save or when the bill is discarded.
 * @type {{id: string, billNumber: (string|null)}|null}
 */
let pendingBill = null;

/**
 * Purchase Manager - Handles all purchase operations
 * @namespace PurchaseManager
 */
const PurchaseManager = {
    /**
     * Reference to parent billing manager for shared operations
     * @type {Object}
     */
    billingManager: null,

    /**
     * Initialize with reference to billing manager
     * @param {Object} billingManager - The parent billing manager
     */
    init(billingManager) {
        this.billingManager = billingManager;
    },

    // -------------------- WEIGHT MANAGEMENT --------------------

    /**
     * Add a weight entry
     * @async
     * @param {boolean} autoAddToBill - Whether to auto-add to bill after adding weight
     */
    async addWeight(autoAddToBill = false) {
        const weightInput = document.getElementById('newWeight');
        const weight = parseFloat(weightInput?.value);
        
        if (!weight || weight <= 0) {
            UIManager.showToast(t('msg.common.enter_valid_weight'));
            return;
        }
        // One bag above 100 kg: confirm first (BF-BAGCHECK)
        const bag = await checkBagWeight(weight, 'bag', 'newWeight');
        if (!bag.ok) return;
        
        weights.push(weight);
        if (bag.record) weightChecks.push(bag.record);
        weightInput.value = '';
        weightInput.focus();
        
        this.renderWeights();
        if (this.billingManager) this.billingManager.triggerAutoSave();
        UIManager.hapticFeedback();
        
        if (autoAddToBill && weights.length === 1) {
            await this.addToBill(true);
        }
    },

    /**
     * Render the weights display
     */
    renderWeights() {
        const container = document.getElementById('weightsDisplay');
        if (!container) return;
        
        const totalWeightsSpan = document.getElementById('totalWeights');
        const totalPacketsSpan = document.getElementById('totalPackets');
        
        if (weights.length === 0) {
            container.innerHTML = '';
            if (totalWeightsSpan) totalWeightsSpan.textContent = '0';
            if (totalPacketsSpan) totalPacketsSpan.textContent = '0';
            return;
        }
        
        const total = sumWeights(weights);
        
        if (totalWeightsSpan) totalWeightsSpan.textContent = formatWeight(total);
        if (totalPacketsSpan) totalPacketsSpan.textContent = weights.length;
        
        container.innerHTML = `
            <div class="weights-compact-list">
                ${weights.map((w, i) => `
                    <div class="weight-chip">
                        <span>${formatWeight(w)}</span>
                        <button type="button" class="btn btn-ghost btn-icon" data-onclick="purchase.removeWeight(${i})" aria-label="${Helpers.escapeHtml(t('ui.billing.remove_weight', { weight: formatWeight(w) }))}">${icon('x', 'i-sm')}</button>
                    </div>
                `).join('')}
            </div>
        `;
    },

    /**
     * Remove a weight by index
     * @param {number} index - Index of weight to remove
     */
    removeWeight(index) {
        if (weights[index] === undefined) return;
        const before = { weights: [...weights], checks: [...weightChecks] };
        const kg = weights[index];
        weights.splice(index, 1);
        weightChecks = bagChecks(weights, weightChecks).confirmed;
        this.renderWeights();
        if (this.billingManager) this.billingManager.triggerAutoSave();
        UIManager.hapticFeedback();
        showUndo(t('msg.billing.weight_removed', { kg: formatKg(kg) }), () => {
            weights = before.weights;
            weightChecks = before.checks;
            this.renderWeights();
            if (this.billingManager) this.billingManager.triggerAutoSave();
        }, { tag: () => pendingBill?.id ?? null });
    },

    /**
     * Photo of weights (#374): bag weights checked in the photo sheet, with the confirms of
     * heavy ones, go into the chips as if typed one by one. Never adds a line or saves the bill.
     * @param {number[]} list - weights > 0
     * @param {Array<Object>} [records] - BF-BAGCHECK confirms for the heavy ones
     * @returns {number} how many were added
     */
    addWeights(list, records = []) {
        const kgs = (Array.isArray(list) ? list : []).filter(w => typeof w === 'number' && w > 0);
        if (!kgs.length) return 0;
        weights.push(...kgs);
        weightChecks.push(...records);
        this.renderWeights();
        if (this.billingManager) this.billingManager.triggerAutoSave();
        UIManager.hapticFeedback();
        return kgs.length;
    },

    /**
     * Clear all weights
     */
    clearWeights() {
        weights = [];
        weightChecks = [];
        this.renderWeights();
        if (this.billingManager) this.billingManager.triggerAutoSave();
        UIManager.hapticFeedback();
    },

    // -------------------- BILL MANAGEMENT --------------------

    /**
     * Add current item to bill
     * @async
     * @param {boolean} autoAdd - Whether this is an auto-add
     */
    async addToBill(autoAdd = false) {
        const itemSelect = document.getElementById('billItem');
        const rateInput = document.getElementById('billRate');
        const weightInput = document.getElementById('newWeight');
        
        if (!itemSelect || !rateInput) return;
        
        const itemIndex = parseInt(itemSelect.value);
        const rate = parseFloat(rateInput.value);
        
        if (itemIndex === undefined || itemIndex === '' || isNaN(itemIndex)) {
            UIManager.showToast(t('msg.common.select_item'));
            return;
        }
        
        if (!rate || rate <= 0) {
            if (!showFieldError('billRate', t('msg.common.enter_valid_rate'))) UIManager.showToast(t('msg.common.enter_valid_rate'));
            return;
        }
        clearFieldError('billRate');
        
        // If there's a weight typed in the input but not added, add it first
        const pendingWeight = parseFloat(weightInput?.value);
        if (pendingWeight && pendingWeight > 0) {
            // One bag above 100 kg: confirm first (BF-BAGCHECK)
            const bag = await checkBagWeight(pendingWeight, 'bag', 'newWeight');
            if (!bag.ok) return;
            weights.push(pendingWeight);
            if (bag.record) weightChecks.push(bag.record);
            weightInput.value = '';
            this.renderWeights();
        }
        
        if (weights.length === 0) {
            UIManager.showToast(t('msg.purchase.add_at_least_one_weight'));
            return;
        }
        
        const item = AppState.items[itemIndex];
        if (!item) {
            UIManager.showToast(t('msg.common.item_not_found'));
            return;
        }
        this.ensurePendingBill();
        
        const lineWeights = [...weights];
        const { qty, total } = computeLine({ rate, weights: lineWeights });
        // A heavy bag not confirmed yet (e.g. weights of a restored bill) is asked now
        const bags = await confirmLineBags(lineWeights, weightChecks, 'bag', 'newWeight');
        weightChecks = bags.kept;
        if (!bags.ok) return;
        
        // Bill lines keep the catalogue name; Hindi is only for display (#143, Reports group by item).
        const displayName = lineLabel(item);
        // ≥ 5× or ≤ ⅕ of today's rate: confirm first (BF-RATECHECK, OD-02)
        const { ok, rateCheck } = await checkLineRate({ kind: 'purchase', item, label: displayName, rate, qty, rateInputId: 'billRate', keptLines: this.keptLines() });
        if (!ok) return;
        
        billItems.push({
            itemId: item.id,
            name: item.name,
            rate,
            qty,
            total,
            weights: lineWeights,
            ...(rateCheck ? { rateCheck } : {}),
            ...(bags.weightCheck.length ? { weightCheck: bags.weightCheck } : {}),
            timestamp: Date.now()
        });
        
        // Clear inputs
        weights = [];
        weightChecks = [];
        editedLine = null;
        this.renderWeights();
        this.renderBill();
        if (this.billingManager) this.billingManager.triggerAutoSave();
        
        // Reset form
        const newWeightInput = document.getElementById('newWeight');
        if (newWeightInput) {
            newWeightInput.value = '';
            newWeightInput.focus();
        }
        
        UIManager.hapticFeedback();
        // The edited line is back on the bill: a later picker rebuild may drop an archived item
        document.querySelectorAll('#billItem option[data-edit-line]').forEach(o => { delete o.dataset.editLine; });
        if (isArchivedItem(item)) {
            UIManager.showToast(t('msg.items.archived_item_billed', { name: item.name || '' }), 4000);
        } else UIManager.showToast(t('msg.purchase.added_bill', { displayName }));
    },

    /**
     * Render the bill table
     */
    renderBill() {
        const tbody = document.querySelector('#billTable tbody');
        const weightBreakdownSection = document.getElementById('weightBreakdownSection');
        if (!tbody) return;
        this.billingManager?.renderBillNumber?.();
        
        const totalPacketsInBillSpan = document.getElementById('totalPacketsInBill');
        const billTotalSpan = document.getElementById('billTotal');
        const lines = document.getElementById('purchaseLines');
        if (lines) lines.hidden = billItems.length === 0;
        
        if (billItems.length === 0) {
            tbody.innerHTML = `<tr><td colspan="5" class="empty" data-i18n="msg.common.no_items_in_bill">${Helpers.escapeHtml(t('msg.common.no_items_in_bill'))}</td></tr>`;
            if (billTotalSpan) billTotalSpan.textContent = '0';
            if (totalPacketsInBillSpan) totalPacketsInBillSpan.textContent = '0';
            if (weightBreakdownSection) weightBreakdownSection.innerHTML = '';
            this.updateTotals();
            return;
        }
        
        // Each line once (U-18): its bag weights go on the line itself
        if (weightBreakdownSection) weightBreakdownSection.innerHTML = '';
        
        // Render bill items table
        tbody.innerHTML = billItems.map((item, index) => {
            return `
                <tr class="bill-line" data-onclick="purchase.editBillItem(${index})">
                    <td>${lineNameHtml(lineLabel(item), item.weights)}</td>
                    <td>${formatRate(item.rate)}</td>
                    <td>${formatKg(item.qty)} kg</td>
                    <td>${formatRupees(shownAmount(item.total))}</td>
                    <td><button type="button" class="btn btn-ghost btn-icon bill-line-remove" data-onclick="event.stopPropagation(); purchase.deleteBillItem(${index})" aria-label="${Helpers.escapeHtml(t('ui.modals.delete'))}" title="${Helpers.escapeHtml(t('ui.modals.delete'))}">${icon('x')}</button></td>
                </tr>
            `;
        }).join('');
        
        // Update totals
        const { billTotal, totalPackets } = this.computeTotals(0);
        
        if (billTotalSpan) billTotalSpan.textContent = formatAmount(shownAmount(billTotal), 'exact');
        if (totalPacketsInBillSpan) totalPacketsInBillSpan.textContent = totalPackets;
        
        // Don't clear manually set flag when in edit mode
        const laborChargesInput = document.getElementById('manualLaborCharges');
        if (laborChargesInput && this.billingManager?.editingBillIndex === undefined) {
            delete laborChargesInput.dataset.manuallySet;
        }
        
        this.updateTotals();
    },

    /**
     * Delete a bill item by index
     * @param {number} index - Index of item to delete
     */
    deleteBillItem(index) {
        const line = billItems[index];
        if (!line) return;
        billItems.splice(index, 1);
        this.renderBill();
        if (this.billingManager) this.billingManager.triggerAutoSave();
        UIManager.hapticFeedback();
        showUndo(t('msg.billing.line_removed', { item: lineLabel(line), kg: formatKg(line.qty) }), () => {
            billItems.splice(Math.min(index, billItems.length), 0, line);
            this.renderBill();
            if (this.billingManager) this.billingManager.triggerAutoSave();
        }, { tag: () => pendingBill?.id ?? null });
    },

    /**
     * Change a bill line's rate in place (per-quintal slip fixed with one tap, U-01).
     * @param {number} index
     * @param {number} rate
     */
    setLineRate(index, rate) {
        if (!billItems[index] || !(rate > 0)) return;
        billItems[index] = withLineRate(billItems[index], rate);
        this.renderBill();
        if (this.billingManager) this.billingManager.triggerAutoSave();
    },

    /**
     * Edit a bill item
     * @param {number} index - Index of item to edit
     */
    async editBillItem(index) {
        const currentItem = Helpers.getInputText('billItem');
        const currentRate = Helpers.getInputNumber('billRate');
        
        if (currentItem && currentRate && weights.length > 0) {
            await this.addToBill(true);
            // The typed line was not added (e.g. "Fix rate"): finish it before opening another
            if (weights.length > 0) return;
        }
        
        const item = billItems[index];
        if (!item) return;
        
        billItems.splice(index, 1);
        this.renderBill();
        
        const itemIndex = AppState.items.findIndex(i => i.id === item.itemId || i.name === item.name);
        if (itemIndex !== -1) {
            if (this.billingManager) this.billingManager.ensureItemOption('billItem', itemIndex);
            document.getElementById('billItem').value = itemIndex;
            if (this.billingManager) this.billingManager.loadRates();
            
            setTimeout(() => {
                document.getElementById('billRate').value = item.rate;
                clearFieldError('billRate');
            }, 50);
        }
        
        weights = item.weights || [];
        weightChecks = keptBagChecks(weights, item.weightCheck);
        editedLine = item;
        this.renderWeights();
        
        if (this.billingManager) this.billingManager.triggerAutoSave();
        UIManager.hapticFeedback();
        UIManager.showToast(t('msg.common.item_loaded_editing'));
    },

    // -------------------- TOTALS --------------------

    /**
     * Totals of the current bill computed from its items (the screen is display-only).
     * @param {number} [laborCharges] - labour to deduct; defaults to the labour field
     *   (0 when the Labour checkbox is unticked)
     * @returns {{billTotal: number, laborCharges: number, grandTotal: number, totalPackets: number, heavyPackets: number}}
     */
    computeTotals(laborCharges) {
        if (laborCharges === undefined) laborCharges = this.typedLabour();
        const { heavyWeightThreshold } = normalizeLabourSettings(AppState.settings);
        return computePurchaseTotals(billItems, laborCharges, heavyWeightThreshold);
    },

    /**
     * Update totals display. Heavy packets are counted from the bill items.
     */
    updateTotals() {
        const { billTotal, heavyPackets: heavyPacketsCount } = this.computeTotals(0);
        const autoLaborCheckbox = document.getElementById('autoLaborCharge');
        const laborCalculationSpan = document.getElementById('laborCalculation');
        const laborChargesInput = document.getElementById('manualLaborCharges');
        
        let laborCharges = 0;
        const labourOn = !!autoLaborCheckbox?.checked;
        if (laborCalculationSpan) laborCalculationSpan.hidden = !labourOn;
        if (!labourOn) this.toggleLabourDetail(false);
        const labourBox = laborChargesInput?.closest('.bill-money');
        if (labourBox) labourBox.hidden = !labourOn;
        if (labourOn) {
            // Shared rate for every device (#20); blank/invalid falls back to ₹6
            const suggested = autoLabour(AppState.settings, heavyPacketsCount);
            
            // An edit keeps the bill's labour while its heavy bags are as saved, and follows them as a new bill does
            // when they change (D-072); labour typed by hand stays
            const editing = this.billingManager?.editingBillIndex !== undefined;
            const asSaved = editing && heavyPacketsCount === this.editLabourBags;
            if (laborChargesInput && !laborChargesInput.dataset.manuallySet) {
                if (asSaved && this.editLabour > 0) laborChargesInput.value = this.editLabour;
                else laborChargesInput.value = suggested.box;
            }
            
            if (laborChargesInput) {
                laborChargesInput.disabled = false;
            }
            laborCharges = parseFloat(laborChargesInput?.value || 0);
            if (laborCalculationSpan) {
                // One line on screen (N-07): "7 bags × ₹6 = ₹42"; the full working and the box open on tap.
                // The bill and the slip keep the short working ("6 × 7").
                laborCalculationSpan.dataset.working = suggested.working;
                const { heavyWeightThreshold } = normalizeLabourSettings(AppState.settings);
                const amount = formatRupees(suggested.box);
                laborCalculationSpan.textContent = (laborCharges || 0) === suggested.box
                    ? tn('ui.billing.labour_short', heavyPacketsCount, { rate: formatRupees(suggested.rate, 'rate'), amount })
                    : t('ui.billing.labour_changed', { amount: formatRupees(laborCharges || 0) });
                const working = document.getElementById('laborWorking');
                // The rule is behind the ⓘ: the line above already shows bags × rate = amount
                if (working) working.innerHTML = infoTipHtml(tn('ui.billing.labour_working', heavyPacketsCount, { kg: formatKg(heavyWeightThreshold), rate: formatRupees(suggested.rate, 'rate'), amount }));
            }
        } else {
            if (laborChargesInput) {
                laborChargesInput.value = '0';
                laborChargesInput.disabled = true;
            }
            if (laborCalculationSpan) {
                laborCalculationSpan.textContent = '';
                delete laborCalculationSpan.dataset.working;
            }
            laborCharges = 0;
        }
        
        const payableShown = formatAmount(payableOnScreen(billTotal, laborCharges), 'exact');
        const grandTotalElement = document.getElementById('amountPayable');
        if (grandTotalElement) {
            grandTotalElement.textContent = payableShown;
        }
        // The phone action bar repeats BF-PAYABLE
        const barPayable = document.getElementById('barPayable');
        if (barPayable) barPayable.textContent = payableShown;
        
        this.updatePaymentTotal();
    },

    /**
     * Update payment total display
     */
    updatePaymentTotal() {
        const split = this.readPaymentSplit();
        
        const totalPaymentElement = document.getElementById('totalPayment');
        if (totalPaymentElement) {
            totalPaymentElement.textContent = formatAmount(paidOnScreen(split), 'exact');
        }
        Helpers.syncPaymentTicks(PAY_IDS);
        Helpers.showSplitRemaining('purchaseSplitRemaining', validatePaymentSplit(this.computeTotals().grandTotal, split, ignoreDiffUnder(AppState.settings?.checkThresholds)), Math.max(0, -split.due));
        BillChecksUI.schedule('purchase');
    },

    /**
     * Opens or closes the Labour working and its box (N-07).
     * @param {boolean} [open] - default: the other way round
     */
    toggleLabourDetail(open) {
        const btn = document.getElementById('laborCalculation');
        const detail = document.getElementById('laborDetail');
        if (!detail) return;
        const show = typeof open === 'boolean' ? open : detail.hidden;
        detail.hidden = !show;
        btn?.setAttribute('aria-expanded', String(show));
        if (show && typeof open !== 'boolean') document.getElementById('manualLaborCharges')?.focus();
    },

    /**
     * The Labour box as typed (0 when Labour is unticked), before rounding.
     * @returns {number}
     */
    typedLabour() {
        const autoLaborCheckbox = document.getElementById('autoLaborCharge');
        const labourOn = autoLaborCheckbox ? autoLaborCheckbox.checked : true;
        return labourOn ? Helpers.getInputNumber('manualLaborCharges') : 0;
    },

    /**
     * Cash / online / due as typed, before rounding.
     * @returns {{cash: number, online: number, due: number}}
     */
    readTypedSplit() {
        return {
            online: Helpers.getInputNumber('onlinePayment'),
            cash: Helpers.getInputNumber('cashPayment'),
            due: Helpers.getInputNumber('dueAmount')
        };
    },

    /**
     * Cash / online / due typed on the purchase form, as checked and saved
     * (BF-SAVE; an edited bill's split settles on its new total, #129).
     * @returns {{cash: number, online: number, due: number}}
     */
    readPaymentSplit() {
        const editing = this.billingManager?.editingBillIndex !== undefined ? this.billingManager.getEditingBill?.() : null;
        return editing ? editSplitFor(this.readTypedSplit(), this.computeTotals().grandTotal, editing) : paymentSplit(this.readTypedSplit());
    },

    /**
     * One tap: put whatever is not yet paid (total − cash − online) in Due.
     */
    putRestInDue() {
        const rest = restInDue(this.computeTotals().grandTotal, this.readPaymentSplit());
        const dueInput = document.getElementById('dueAmount');
        showAmount(dueInput, rest.due);
        const dueCheckbox = document.getElementById('dueCheckbox');
        if (dueCheckbox) dueCheckbox.checked = rest.dueTicked;
        this.updatePaymentTotal();
    },

    /**
     * A payment row's tick box: ticked, the rest of the payable in that row; unticked, 0 (BF-FILL).
     * @param {'online'|'cash'|'due'} type - Payment type
     */
    fillPayableAmount(type) {
        Helpers.applyPaymentTick(type, tickRest(type, this.computeTotals().grandTotal, this.readPaymentSplit()), PAY_IDS);
        this.updatePaymentTotal();
    },

    /**
     * "Adjust ₹X advance" ticked or unticked (DUE-ADJUST, D-107). Ticked with nothing in Due, the rest of the bill
     * goes to Due (BF-FILL, as its tick): that due is what the advance settles once the bill is saved.
     * @param {boolean} on
     */
    advanceAdjustTicked(on) {
        if (on && !(this.readPaymentSplit().due > 0)) {
            const dueBox = /** @type {?HTMLInputElement} */ (document.getElementById('dueCheckbox'));
            if (dueBox) dueBox.checked = true;
            this.fillPayableAmount('due');
        }
        renderAdvanceAdjust(this.getCheckDraft());
    },

    /**
     * After a purchase is saved with "Adjust advance" ticked (DUE-ADJUST, D-107): settles as much of its due as the
     * supplier's advances cover, oldest advance first, in one transaction (no money moves). Online only: offline, or
     * when it fails, the bill stays saved with its due and the save's toast says the advance was not adjusted.
     * @param {Object} bill the saved purchase
     * @returns {Promise<{amount: number, missed: ?string}>} the amount adjusted, or the message key of why
     *   the advance (missed.amount) was not adjusted; the save shows it as its one toast
     */
    async adjustAfterSave(bill) {
        const adv = advancesFor(bill.customerName);
        const plan = adjustPlan(readPayment(bill).due, adv.bills);
        if (!(plan.amount > 0)) return { amount: 0, missed: null };
        const parts = adv.bills.map((a, i) => ({ id: String(a.bill.id), part: plan.parts[i] })).filter(p => p.part > 0);
        const missed = (key) => ({ amount: 0, missed: t(key, { amount: formatRupees(plan.amount) }) });
        if (typeof navigator !== 'undefined' && navigator.onLine === false) return missed('msg.dues_add.adjust_offline');
        const entry = {
            id: `adj_${bill.id}`, at: Date.now(), date: new Date().toISOString(),
            recordedById: AppState.currentUser?.uid || 'unknown', recordedBy: AppState.userName || 'User'
        };
        const audit = {
            id: `adj_${bill.id}`,
            data: AuditService.entry(AuditService.ACTIONS.ADJUST_ADVANCE, {
                billNumber: bill.billNumber || '', supplier: bill.customerName || '', amount: plan.amount, advances: parts.length
            })
        };
        try {
            const written = await FirebaseService.adjustAdvance({ id: bill.id }, parts, entry, audit);
            // The bill as committed (its due, payment.adjusted and the entry): what is printed, shared and shown as Last saved
            if (written?.purchase) Object.assign(bill, written.purchase);
            return { amount: plan.amount, missed: null };
        } catch (error) {
            console.error('Advance not adjusted:', error);
            return missed('msg.dues_add.adjust_failed');
        }
    },

    /**
     * The whole payable in one row, 0 in the others (voice "pura cash").
     * @param {'online'|'cash'|'due'} type - Payment type
     */
    fillWholeBill(type) {
        Helpers.applyPaymentPrefill(type, prefillPayment(type, this.computeTotals().grandTotal), PAY_IDS);
        this.updatePaymentTotal();
    },

    // -------------------- SAVE PURCHASE --------------------

    /**
     * Generate bill number
     * @async
     * @returns {Promise<string>} Generated bill number
     */
    async generateBillNumber() {
        return Helpers.generateBillNumber('P', 'purchases');
    },

    /**
     * Save bill to history. A second tap while a save is in flight is ignored.
     * @async
     * @param {Object} [options] - See _saveBill
     * @returns {Promise<Object|undefined>} The saved bill
     */
    async saveBillToHistory(options = {}) {
        const send = sendChoices('customerName');
        const bill = await Helpers.runExclusive('purchase', PURCHASE_BUTTONS, () => this._saveBill(options));
        afterBillSaved(send, bill, 'purchase').catch(e => console.warn('After-save send failed:', e?.name));
        return bill;
    },

    /**
     * Save the bill and print it. Printing starts as soon as the bill write is
     * issued, using the exact bill object being saved.
     * @async
     */
    async printBill() {
        if (Helpers.isBusy('purchase')) return;
        if (billItems.length === 0 && this.entryLineEmpty()) {
            UIManager.showToast(t('msg.common.no_items_in_bill'));
            return;
        }
        if (this.billingManager?.editOpenInOtherForm?.('purchase')) return;
        const ready = await PrinterService.beforeSavePrint();
        if (ready === 'cancel') return;
        if (ready === 'save') {
            await this.saveBillToHistory();
            return;
        }
        
        let printPromise = null;
        const report = {};
        const editing = this.billingManager?.editingBillIndex !== undefined;
        const send = sendChoices('customerName');
        try {
            const savedBill = await Helpers.runExclusive('purchase', PURCHASE_BUTTONS, () => this._saveBill({
                onWriteIssued: (bill) => { printPromise = PrinterService.printBill(bill, report); }
            }));
            
            if (!printPromise) return;
            const printed = await printPromise;
            if (!savedBill) return;
            PrinterService.showSavePrintStatus({
                printed, report, savedText: editing ? t('msg.billing.bill_updated_successfully') : this.savedText(savedBill),
                printedText: FirebaseService.savedOnPhoneOnly(savedBill) ? t(SAVED_ON_PHONE_KEY) : t('msg.purchase.bill_saved_printed')
            });
            // D-126: after the printing, the ticked WhatsApp send / Save to contacts
            afterBillSaved(send, savedBill, 'purchase').catch(e => console.warn('After-save send failed:', e?.name));
        } catch (error) {
            console.error('Print error:', error);
            UIManager.showToast(saveFailedText(error, t('msg.common.error_2', { value: friendlyError(error) })), 'error');
        }
    },

    /**
     * Save bill (unguarded; callers must hold the 'purchase' lock)
     * @async
     * @param {Object} [options]
     * @param {Function} [options.onWriteIssued] - Called with the bill once its write is issued
     * @returns {Promise<Object|undefined>} The saved bill
     * @private
     */
    async _saveBill(options = {}) {
        // A sale open for editing is saved by its own form: this form's Save never saves it
        if (this.billingManager?.editOpenInOtherForm?.('purchase')) return undefined;
        if (!(await this.settleEntryLine())) return undefined;
        // Check if in edit mode
        if (this.billingManager?.editingBillIndex !== undefined) {
            return this.billingManager.saveEditedBill(options);
        }
        
        if (billItems.length === 0) {
            UIManager.showToast(t('msg.common.no_items_in_bill'));
            return;
        }
        // A restored copy of a bill the server said is already saved (#93): never written, online or not
        // A restored copy's create-only save given up on: another phone's bill was there, or not known yet
        const late = pendingBill?.restored ? FirebaseService.lateCreateState('purchases', pendingBill.id) : null;
        if (late === 'foreign') pendingBill.knownSaved = true;
        if (pendingBill?.knownSaved) {
            UIManager.showToast(t('msg.billing.copy_already_saved'), 'warning');
            return;
        }
        if (late === 'pending' && typeof navigator !== 'undefined' && navigator.onLine === false) {
            UIManager.showToast(t('msg.billing.restore_check_pending'), 'warning');
            return;
        }
        
        // Totals come from the items, never from the (rounded) text on screen
        const { billTotal, laborCharges, totalPackets, grandTotal } = this.computeTotals();
        const split = this.readPaymentSplit();
        const { online: onlinePayment, cash: cashPayment } = split;
        const customerName = Helpers.getInputText('customerName');
        const contact = contactFields(partyPhoneText('customerName'));
        const comments = Helpers.getInputText('billComments');
        const printComments = document.getElementById('billPrintComments')?.checked || false;
        
        // The bill's day (#147), fixed by the first attempt (a retry is written identically)
        const day = pickedBillDay('billDate');
        const dayProblem = pendingBill?.timestamp ? null : validateBillDay(day, billDateWho());
        if (dayProblem) {
            UIManager.showToast(t(dayProblem.key, dayProblem.params), 'warning');
            return;
        }
        // Cash on a back-dated bill: owner only (that day's drawer may be closed)
        if (!(await allowBackdatedCash(day, cashPayment, pendingBill))) return;
        
        // Payment, name-for-Due and the other bill checks (#23, #68, #37)
        this.updatePaymentTotal();
        const checks = await BillChecksUI.confirmSave('purchase');
        if (!checks.ok) return;
        
        const autoLaborCheckbox = document.getElementById('autoLaborCharge');
        const laborChargesInput = document.getElementById('manualLaborCharges');
        const laborCalculationSpan = document.getElementById('laborCalculation');
        const laborCalc = (autoLaborCheckbox?.checked && !laborChargesInput?.dataset.manuallySet) 
            ? laborCalculationSpan?.dataset.working || null 
            : null;
        
        const wasRestored = !!pendingBill?.restored;
        const adjustTicked = advanceTicked();
        try {
            UIManager.showLoading();
            const pending = this.ensurePendingBill();
            if (!pending.billNumber) pending.billNumber = await Helpers.generateBillNumber('P', 'purchases');
            // A retry keeps the first attempt's time so an unchanged bill is written identically
            if (!pending.timestamp) {
                const now = new Date();
                const at = billTimeFor(pickedBillDay('billDate', now), now);
                pending.timestamp = at.getTime();
                pending.date = at.toISOString();
                pending.enteredAt = now.getTime();
                lockBillDate('billDate', pending.timestamp);
            }
            
            const bill = {
                id: pending.id,
                billNumber: pending.billNumber,
                items: billItems,
                billTotal,
                laborCharges,
                laborCalc,
                totalPackets,
                grandTotal,
                amountPayable: grandTotal,
                onlinePayment,
                cashPayment,
                customerName,
                ...contact,
                comments,
                printComments,
                type: 'purchase',
                isPurchase: true,
                date: pending.date,
                userId: AppState.currentUser ? AppState.currentUser.uid : 'unknown',
                timestamp: pending.timestamp,
                enteredAt: pending.enteredAt || pending.timestamp,
                payment: buildPaymentSplit(split, grandTotal, ignoreDiffUnder(AppState.settings?.checkThresholds)),
                ...BillChecksUI.billFields(checks)
            };
            
            // Restored from an auto-save or a draft (#93): online it is saved only while its id is free;
            // offline it is a plain first save (a create-only try wrote nothing), after which the id may
            // be this phone's own bill
            if (pending.restored && typeof navigator !== 'undefined' && navigator.onLine === false) {
                pending.restored = false;
                pending.attempted = false;
            }
            const restored = !!pending.restored;
            const retry = pending.attempted;
            pending.attempted = true;
            // Online, a first save (and every save of a restored copy) only creates the bill: one
            // already under this id was saved by another phone (the same user's auto-save) (#93)
            const writePromise = FirebaseService.savePurchase(bill, { retry, createOnly: restored || !retry, ...(restored ? { strict: true } : {}) });
            // A restored copy is printed only once it is known not to be a copy of a saved bill
            if (restored) await writePromise;
            // An adjust-ticked bill is printed once its advance is adjusted (DUE-ADJUST): the slip shows From advance
            if (!adjustTicked && typeof options.onWriteIssued === 'function') {
                options.onWriteIssued(bill);
            }
            await writePromise;
            // Not confirmed even on this phone: keep the form (a retry reuses the same id) (#153)
            if (FirebaseService.saveUnconfirmed(bill)) {
                UIManager.hideLoading();
                this.billingManager?.renderBillNumber?.();
                UIManager.showToast(t(SAVE_UNCONFIRMED_KEY), 'warning');
                return undefined;
            }
            // D-107: "Adjust ₹X advance" was ticked: settle the bill's due against the supplier's advance
            const adjusted = adjustTicked ? await this.adjustAfterSave(bill) : { amount: 0, missed: null };
            if (adjustTicked && typeof options.onWriteIssued === 'function') options.onWriteIssued(bill);
            
            const savedItems = bill.items;
            const billingManager = this.billingManager;
            Helpers.runInBackground([
                () => AuditService.log(AuditService.ACTIONS.CREATE_BILL, {
                    billNumber: bill.billNumber,
                    total: bill.billTotal,
                    customerName: bill.customerName || 'N/A',
                    itemCount: bill.items.length
                }),
                () => billingManager?.updateItemFrequency(savedItems, 'purchase'),
                () => billingManager?.deleteAutoSave()
            ]);
            
            // Clear bill
            hideUndo();
            // A weights photo held for this bill is linked to it (D-113)
            WeightPhotoDrafts.saved(bill);
            pendingBill = null;
            billItems = [];
            emit(BILL_CLEARED, 'purchase');
            editedLine = null;
            weights = [];
            weightChecks = [];
            this.renderBill();
            this.renderWeights();
            
            // Reset form
            this.resetForm();
            
            UIManager.hideLoading();
            if (adjusted.missed) UIManager.showToast(adjusted.missed, 'warning');
            else UIManager.showToast(adjusted.amount > 0 ? t('msg.dues_add.bill_saved_adjusted', { saved: this.savedText(bill), amount: formatRupees(adjusted.amount) }) : this.savedText(bill));
            showLastSaved('purchase', bill);
            UIManager.hapticFeedback('success');
            
            return bill;
            
        } catch (error) {
            UIManager.hideLoading();
            this.billingManager?.renderBillNumber?.();
            // A create-only try that queued nothing: the next save is a first save again
            if (error?.nothingQueued && pendingBill) {
                pendingBill.attempted = false;
                if (wasRestored) pendingBill.restored = true;
            }
            if (error?.code === 'already-saved') {
                if (pendingBill) pendingBill.knownSaved = true;
                // Kept in the auto-save too, so a later Restore offline knows it
                this.billingManager?.autoSaveToCloud().catch(e => console.warn('Auto-save failed:', e));
                await this.billingManager?.offerSavedBill?.(error.bill, 'purchase', { items: billItems });
                return undefined;
            }
            UIManager.showToast(saveFailedText(error, t('msg.purchase.failed_save_bill', { message: friendlyError(error) })), 'error');
            console.error('Save bill error:', error);
            throw error;
        }
    },

    /** What the save toast says for a saved bill (also the first half of the print status). */
    savedText(bill) {
        if (FirebaseService.keptServerPayment(bill)) return t(KEPT_SERVER_PAYMENT_KEY);
        if (FirebaseService.savedOnPhoneOnly(bill)) return t(SAVED_ON_PHONE_KEY);
        return t('msg.purchase.bill_saved_successfully');
    },

    /** The entry boxes as BF-PENDING reads them. */
    entryLine() {
        const item = AppState.items[parseInt(document.getElementById('billItem')?.value)];
        return {
            item,
            entry: {
                itemChosen: !!item,
                rateText: document.getElementById('billRate')?.value,
                qtyText: document.getElementById('newWeight')?.value,
                chips: weights
            }
        };
    },

    entryLineEmpty() {
        return pendingLine(this.entryLine().entry).state === 'empty';
    },

    /**
     * A line typed but not added to the bill is never dropped silently (BF-PENDING):
     * the user adds or discards it, or goes back to it.
     * @returns {Promise<boolean>} true when the save may go on
     */
    async settleEntryLine() {
        const { item, entry } = this.entryLine();
        return settlePendingLine({
            entry,
            label: item ? lineLabel(item) : '',
            inputs: { item: 'billItem', rate: 'billRate', qty: 'newWeight' },
            add: async () => {
                const before = billItems.length;
                await this.addToBill();
                return billItems.length > before;
            },
            discard: () => {
                weights = [];
                weightChecks = [];
                const weightInput = document.getElementById('newWeight');
                if (weightInput) weightInput.value = '';
                this.renderWeights();
                if (this.billingManager) this.billingManager.triggerAutoSave();
            }
        });
    },

    /**
     * Reset the purchase form
     */
    resetForm() {
        const fields = ['customerName', 'onlinePayment', 'cashPayment', 'dueAmount', 'manualLaborCharges', 'billComments'];
        fields.forEach(id => {
            const el = document.getElementById(id);
            if (el) el.value = id === 'manualLaborCharges' ? '0' : '';
        });
        
        ['onlineCheckbox', 'cashCheckbox', 'dueCheckbox'].forEach(id => {
            const el = document.getElementById(id);
            if (el) el.checked = false;
        });
        const printNote = document.getElementById('billPrintComments');
        if (printNote) printNote.checked = printNoteDefault();
        setPartyPhone('customerPhone');
        
        resetBillDate('billDate');
        clearFieldError('billRate');
        this.billingManager?.syncNotes?.();
        this.updateTotals();
        this.billingManager?.focusFirstItem?.();
    },

    /**
     * Clear the current bill
     */
    clearBill() {
        hideUndo();
        // Not saved: a weights photo held for it goes once Undo has passed (D-113)
        WeightPhotoDrafts.cleared(pendingBill?.id);
        const editingId = this.billingManager?.editingBillIndex !== undefined ? this.billingManager.editingBillId : null;
        if (editingId != null) WeightPhotoDrafts.cleared(editingId);
        pendingBill = null;
        billItems = [];
        emit(BILL_CLEARED, 'purchase');
        editedLine = null;
        weights = [];
        weightChecks = [];
        this.renderBill();
        this.renderWeights();
        this.resetForm();
        if (this.billingManager) this.billingManager.deleteAutoSave().catch(e => console.warn('Auto-save cleanup failed:', e));
    },

    // -------------------- SHARING --------------------

    /**
     * WhatsApp: the draft's receipt picture (the printed layout, marked DRAFT), or its text when `asText`.
     * @param {boolean} [asText]
     */
    async shareWhatsApp(asText = false) {
        if (billItems.length === 0) {
            UIManager.showToast(t('msg.common.no_items_in_bill'));
            return;
        }
        
        const total = draftLineSum(billItems);
        const totals = this.computeTotals();
        const customer = Helpers.getInputText('customerName');
        const contact = partyPhoneText('customerName');
        const payment = this.readPaymentSplit();
        const message = buildDraftShareText({
            kind: 'purchase', customer, items: billItems, total, labour: totals.laborCharges, catalogue: AppState.items, payment, contact,
            comments: document.getElementById('billComments')?.value || ''
        });
        const working = document.getElementById('laborCalculation')?.dataset.working || null;
        const draft = {
            type: 'purchase', isPurchase: true, isDraft: true, customerName: customer, ...contactFields(contact), items: billItems,
            billTotal: totals.billTotal, laborCharges: totals.laborCharges, laborCalc: working,
            grandTotal: totals.grandTotal, amountPayable: totals.grandTotal, payment,
            comments: Helpers.getInputText('billComments'), printComments: !!document.getElementById('billPrintComments')?.checked,
            date: new Date().toISOString()
        };
        return shareBill(draft, { type: 'purchase', text: message, asText });
    },

    // -------------------- STATE ACCESS --------------------

    /**
     * Id/bill number of the bill being entered, created on first use (#70)
     * @returns {{id: string, billNumber: (string|null)}}
     */
    /** Lines whose rate confirm is kept when put back unchanged: the saved bill being edited, the line taken back to edit. */
    keptLines() {
        const bill = this.billingManager?.editingBillIndex !== undefined ? this.billingManager.getEditingBill?.() : null;
        return [...(Array.isArray(bill?.items) ? bill.items : []), ...(editedLine ? [editedLine] : [])];
    },

    /**
     * The bill as the check engine sees it (utils/bill-checks.js).
     * @returns {Object}
     */
    getCheckDraft() {
        const editing = this.billingManager?.editingBillIndex !== undefined;
        const original = editing ? this.billingManager.getEditingBill?.() || null : null;
        const item = AppState.items[parseInt(document.getElementById('billItem')?.value)];
        return {
            kind: 'purchase',
            isEdit: editing,
            id: editing ? original?.id || null : pendingBill?.id || null,
            editingBill: original,
            items: billItems,
            total: this.computeTotals().grandTotal,
            payment: this.readPaymentSplit(),
            partyName: Helpers.getInputText('customerName'),
            date: editing ? original?.date : (pendingBill?.date || billTimeFor(pickedBillDay('billDate')).toISOString()),
            enteredAt: editing ? (original?.enteredAt || original?.timestamp) : (pendingBill?.enteredAt || pendingBill?.timestamp),
            entry: item ? { itemId: item.id, name: item.name, rate: readTypedNumber('billRate'), qty: readTypedNumber('newWeight') } : null
        };
    },

    ensurePendingBill() {
        if (!pendingBill) pendingBill = { id: Helpers.generateId(), billNumber: null, attempted: false, date: null, timestamp: null, enteredAt: null };
        return pendingBill;
    },

    /**
     * The id a weights photo is held under until the bill is saved (D-113): the bill being edited, or the
     * new bill's own id (made now unless `create` is false), which becomes the saved bill's id.
     * @param {{create?: boolean}} [opts]
     * @returns {?string}
     */
    photoDraftId({ create = true } = {}) {
        if (this.billingManager?.editingBillIndex !== undefined) return this.billingManager.editingBillId != null ? String(this.billingManager.editingBillId) : null;
        if (!pendingBill && !create) return null;
        return this.ensurePendingBill().id;
    },

    /** @returns {{id: string, billNumber: (string|null)}|null} for auto-save / drafts */
    getPendingBill() {
        return pendingBill ? { ...pendingBill } : null;
    },

    /** Restore the bill id from an auto-save / draft. */
    setPendingBill(pending) {
        pendingBill = pending && pending.id ? {
            id: String(pending.id),
            billNumber: pending.billNumber || null,
            attempted: !!pending.attempted,
            date: pending.date || null,
            timestamp: pending.timestamp || null,
            enteredAt: pending.enteredAt || null,
            restored: !!pending.restored,
            knownSaved: !!pending.knownSaved
        } : null;
        // Back in the form (Undo, a draft or an auto-save): a weights photo held for it stays (D-113)
        WeightPhotoDrafts.keep(pendingBill?.id);
        if (this.billingManager?.editingBillIndex !== undefined) WeightPhotoDrafts.keep(this.billingManager.editingBillId);
        // A restored attempt keeps its day, shown locked; otherwise the box starts again
        if (pendingBill?.timestamp) lockBillDate('billDate', pendingBill.timestamp);
        else resetBillDate('billDate');
    },

    /**
     * Get current bill items
     * @returns {Array<Object>} Bill items
     */
    getBillItems() {
        return billItems;
    },

    /**
     * Set bill items (for recovery/editing)
     * @param {Array<Object>} items - Items to set
     */
    setBillItems(items) {
        billItems = items || [];
        emit(BILL_CLEARED, 'purchase');
    },

    /** A bill line taken back into the form to edit (#131: voice undo waits for it). */
    isEditingLine() {
        return !!editedLine;
    },

    /**
     * Get current weights
     * @returns {Array<number>} Weights
     */
    getWeights() {
        return weights;
    },

    /**
     * Set weights (for recovery/editing)
     * @param {Array<number>} w - Weights to set
     */
    setWeights(w) {
        weights = w || [];
        weightChecks = bagChecks(weights, weightChecks).confirmed;
    }
};

BillChecksUI.register('purchase', {
    sectionId: 'purchaseSection',
    tableSelector: '#billTable',
    saveButtons: '#saveBillBtn, #printBillBtn',
    getDraft: () => PurchaseManager.getCheckDraft(),
    applyRate: (index, rate) => PurchaseManager.setLineRate(index, rate),
    fields: {
        party: { inputs: ['customerName'] },
        payment: { inputs: ['cashPayment', 'onlinePayment', 'dueAmount'], anchor: 'purchaseSplitRemaining' },
        'entry.rate': { inputs: ['billRate'] },
        'entry.qty': { inputs: ['newWeight'] }
    }
});

export { PurchaseManager };
