// Wholesale Sales Management Module
import { AppState } from '../utils/state.js';
import { on, REFRESH, ITEM_FREQUENCY_CHANGED, PRINT_STATUS_CHANGED } from '../utils/events.js';
import { UIManager } from '../ui/ui-manager.js';
import { FirebaseService } from '../firebase/firestore-service.js';
import { PrinterService } from '../services/printer.js';
import { AuditService } from '../services/audit.js';
import { Helpers } from '../utils/helpers.js';
import { computeShortfallsFrom, approxStockNote, stockWarnOnlyNote } from '../utils/stock-check.js';
import { awaitingServer } from '../utils/data-freshness.js';
import { normalizeThresholds, stockCreditFor } from '../utils/bill-checks.js';
import { showAmount } from '../ui/number-input.js';
import { showUndo, hideUndo } from '../ui/undo-bar.js';
import { showLastSaved } from '../ui/last-saved.js';
import { lineNameHtml } from '../ui/bill-line.js';
import { BillChecksUI, clearFieldError, readTypedNumber, showFieldError } from '../ui/bill-highlight.js';
import { settlePendingLine } from '../ui/pending-line.js';
import { checkLineRate } from '../ui/rate-check.js';
import {
    isFullHistoryLoaded, historyLoadedFrom, formatWindowDate
} from '../utils/history-window.js';
import { filterHistoryBills, billTimeMs } from '../utils/history-filters.js';
import { buildBillRow } from '../ui/bill-row.js';
import { billNoteHtml, editsRowHtml, payAmountHtml, setBillActions, setBillDetailsTitle, voidedBannerHtml } from '../ui/bill-status.js';
import { billPool, HistoryManager } from './history.js';
import { historyCutoff } from '../utils/role-access.js';
import { OutstandingManager } from './outstanding.js';
import { partyNameKey } from '../utils/parties.js';
import { partyDues } from '../utils/due-payments.js';
import { onUnsavedBillCheck } from '../ui/navigation.js';
import { getLang, t, tn } from '../i18n/index.js';
import { friendlyError } from '../utils/friendly-error.js';
import { saveFailedText, SAVED_ON_PHONE_KEY, SAVE_UNCONFIRMED_KEY } from '../utils/storage-full.js';
import { buildDraftShareText } from '../utils/bill-share.js';
import { billContactText, contactFields, withBillContact } from '../utils/party-contact.js';
import { partyPhoneText, setPartyPhone } from '../ui/party-phone.js';
import { shareBill } from '../services/bill-image-share.js';
import { afterBillSaved, sendChoices } from '../ui/bill-send-ticks.js';
import { lineItemIdentity, isArchivedItem } from '../utils/item-catalog.js';
import { billTimeFor, validateBillDay } from '../utils/bill-date.js';
import { allowBackdatedCash, billDateWho, lockBillDate, pickedBillDay, prepareBillDate, resetBillDate } from '../ui/bill-date-input.js';
import { moneyHtml, emptyState } from '../ui/components.js';
import { icon } from '../ui/icons.js';

const L = (key, params) => Helpers.escapeHtml(t(key, params));

import {
    KEPT_SERVER_PAYMENT_KEY, readLineItem, readPayment, outstandingDue, isOpeningRecord, isActiveBill,
    formatAmount, formatKg, formatRate, formatRupees
} from '../utils/money.js';
import {
    buildPaymentSplit, computeLine, computeWholesaleTotals, draftLineSum, editIgnoreUnder, editKeepsMoney, editSplitFor, ignoreDiffUnder, paidOnScreen, paymentSplit, pendingLine,
    restInDue, shownAmount, tickRest, typedAmount, validatePaymentSplit, wholesaleLiveProfit, withClearedFromDue, withLineRate
} from '../utils/calc/billing.js';
import { askEditReason, BillingManager, commitBillEdit, editCheckContext, syncBillNotes } from './billing.js';
import { billingSeesRates, billingRates } from '../ui/rate-access.js';

/** Wholesale bills shown under the entry form (the rest are in History › Wholesale). */
const RECENT_SALES = 5;

/** Each payment row: [amount box, tick box]. */
const PAY_IDS = {
    online: ['wholesaleOnlinePayment', 'wholesaleOnlineCheckbox'],
    cash: ['wholesaleCashPayment', 'wholesaleCashCheckbox'],
    due: ['wholesaleDueAmount', 'wholesaleDueCheckbox']
};

/** Buttons disabled while a wholesale save/print is in flight */
const WHOLESALE_BUTTONS = '[data-onclick*="wholesaleSales.completeSale"], [data-onclick*="wholesaleSales.printWholesaleSale"]';

let wholesaleSaleItems = [];

/** Most bills one "Complete all due" settles (one transaction; the oldest first). */
const COMPLETE_ALL_MAX = 100;

/** Live profit last shown on the form (WS-PROFIT), used by the WhatsApp text. */
let shownProfit = 0;

/**
 * Id (and bill number, once issued) of the wholesale sale being entered, reused
 * by every save attempt so a retry cannot create a second bill (#70).
 * @type {{id: string, billNumber: (string|null)}|null}
 */
let pendingBill = null;

/**
 * The saved sale open in the form to edit (U-30) and its payments when it was opened
 * (a payment recorded elsewhere before saving is a conflict); null for a new sale.
 * @type {{bill: Object, paymentSig: *}|null}
 */
let editing = null;

function ensurePendingBill() {
    if (!pendingBill) pendingBill = { id: Helpers.generateId(), billNumber: null, attempted: false, date: null, timestamp: null, enteredAt: null };
    return pendingBill;
}

export class WholesaleSalesManager {
    static async generateBillNumber() {
        return Helpers.generateBillNumber('W', 'wholesaleSales');
    }

    static async pickContact() {
        await Helpers.pickContact('wholesaleCustomerName');
    }

    static loadItemsDropdown() {
        prepareBillDate('wholesaleDate');
        const select = document.getElementById('sellItem');
        if (!select) return;
        
        select.innerHTML = `<option value="">${L('ui.wholesale.select_item')}</option>`;

        // While stock is still being calculated in the background, list every item
        // (the dropdown is refreshed with the stock filter once it is ready)
        const stockReady = AppState.stockReady !== false;
        if (!stockReady) {
            select.options[0].textContent = t('ui.wholesale.select_item_updating');
        }

        // Load only items that have stock
        AppState.items.forEach(item => {
            if (isArchivedItem(item)) return;
            // Check stock by itemId first, then by name
            const stockData = AppState.stock[item.id] || AppState.stock[item.name];
            
            // Only show items with positive stock quantity
            if (!stockReady || (stockData && stockData.quantity > 0)) {
                const opt = document.createElement('option');
                opt.value = item.name;
                const displayName = (AppState.settings.showHindi && item.hindiName) ? item.hindiName : item.name;
                opt.textContent = displayName;
                select.appendChild(opt);
            }
        });
    }

    static loadItemDetails() {
        this.fillItemDetails();
        this.syncItemStats();
    }

    // Stock and average rate are shown only once an item is picked (no "₹-/kg" placeholders)
    static syncItemStats() {
        const box = document.getElementById('wholesaleItemStats');
        const stock = document.getElementById('availableStock');
        const avg = document.getElementById('avgPurchaseRate');
        if (!box || !stock || !avg) return;
        const unknown = (el) => el.textContent.trim() === '-';
        box.hidden = !document.getElementById('sellItem')?.value || (unknown(stock) && unknown(avg));
        const unit = document.getElementById('availableStockUnit');
        if (unit) unit.hidden = !/^-?[\d,.]+$/.test(stock.textContent.trim());
        const avgRow = document.getElementById('avgPurchaseRateRow');
        if (avgRow) avgRow.hidden = unknown(avg);
    }

    static fillItemDetails() {
        const itemName = document.getElementById("sellItem")?.value;
        const availableStockEl = document.getElementById("availableStock");
        const avgRateEl = document.getElementById("avgPurchaseRate");
        const sellRateEl = document.getElementById("sellRate");
        
        if (!availableStockEl || !avgRateEl || !sellRateEl) return;
        clearFieldError('sellRate');

        const approxEl = document.getElementById("availableStockApprox");
        if (approxEl) {
            const note = AppState.stockReady === false ? null : approxStockNote(AppState.stockApprox);
            approxEl.textContent = note ? (getLang() === 'hi' ? note.hi : note.en) : "";
            approxEl.style.display = note ? "block" : "none";
        }
        
        if (!itemName) {
            availableStockEl.textContent = "-";
            avgRateEl.textContent = "-";
            sellRateEl.value = "";
            return;
        }
        
        // Find item to get itemId
        const item = AppState.items.find(i => i.name === itemName);
        if (!item) {
            availableStockEl.textContent = "-";
            avgRateEl.textContent = "-";
            sellRateEl.value = "";
            return;
        }
        
        // Check stock by itemId first, then by name
        const stockData = AppState.stock[item.id] || AppState.stock[itemName];

        if (AppState.stockReady === false) {
            availableStockEl.textContent = t('ui.wholesale.updating');
            avgRateEl.textContent = "-";
        } else if (!stockData) {
            availableStockEl.textContent = formatKg(0);
            avgRateEl.textContent = "-";
            sellRateEl.value = "";
            return;
        } else {
            availableStockEl.textContent = formatKg(stockData.quantity);
            // Average cost reveals the purchase rate (D-079)
            avgRateEl.textContent = billingSeesRates('purchase') ? formatAmount(stockData.rate, 'rate') : '-';
        }
        
        // Check if item has predefined wholesale rates
        if (billingRates(item, 'wholesaleRates').length > 0) {
            // Use first wholesale rate as default
            const firstValidRate = billingRates(item, 'wholesaleRates').find(rate => rate && rate > 0);
            sellRateEl.value = firstValidRate || "";
        } else {
            sellRateEl.value = "";
        }
    }

    static async addToWholesaleBill() {
        const itemName = Helpers.getInputText('sellItem');
        const rate = Helpers.getInputNumber('sellRate');
        const quantity = Helpers.getInputNumber('sellQuantity');
        
        if (!itemName) {
            UIManager.showToast(t('msg.common.select_item'));
            return;
        }
        
        if (!rate || rate <= 0) {
            if (!showFieldError('sellRate', t('msg.common.enter_valid_rate'))) UIManager.showToast(t('msg.common.enter_valid_rate'));
            return;
        }
        clearFieldError('sellRate');
        
        if (!quantity || quantity <= 0) {
            UIManager.showToast(t('msg.wholesale.enter_valid_quantity'));
            return;
        }
        
        // Find item
        const item = AppState.items.find(i => i.name === itemName);
        if (!item) {
            UIManager.showToast(t('msg.common.item_not_found'));
            return;
        }
        
        // Check stock
        if (AppState.stockReady === false) {
            UIManager.showToast(t('msg.wholesale.stock_still_updating_try_again'));
            return;
        }
        // Same limit as at save (#37, Q18/Q57): a small oversell only warns, beyond the limit it blocks
        const { oversellBlockKg } = normalizeThresholds(AppState.settings?.checkThresholds);
        const short = computeShortfallsFrom([...wholesaleSaleItems, { itemId: item.id, name: itemName, qty: quantity }],
            { items: AppState.items, stock: AppState.stock, stockReady: AppState.stockReady },
            stockCreditFor(AppState, 'wholesale', { draftId: pendingBill?.id }))
            .find(s => s.key === item.id);
        if (short && short.shortfall > oversellBlockKg + 1e-6) {
            const approx = stockWarnOnlyNote({ stockApprox: AppState.stockApprox, stockUnconfirmed: awaitingServer() });
            if (!approx) {
                UIManager.showToast(t('msg.wholesale.insufficient_stock_available_kg', { available: formatKg(short.available) }));
                return;
            }
            // Approximate stock (#129) may be off by older edits, unconfirmed stock (#59) may miss other phones' bills: warn only.
            UIManager.showToast(t('msg.wholesale.approx_stock_warning', { itemName, available: formatKg(short.available), note: getLang() === 'hi' ? approx.hi : approx.en }), 6000);
        }
        
        const { total } = computeLine({ rate, qty: quantity });
        // ≥ 5× or ≤ ⅕ of today's rate: confirm first (BF-RATECHECK, OD-02)
        const label = lineItemIdentity({ itemId: item.id, name: item.name }, AppState.items, AppState.settings.showHindi).label;
        const { ok, rateCheck } = await checkLineRate({ kind: 'wholesale', item, label, rate, qty: quantity, rateInputId: 'sellRate' });
        if (!ok) return;
        ensurePendingBill();
        
        wholesaleSaleItems.push({
            itemId: item.id,
            // Catalogue name on the bill; Hindi is only for display (#143, Reports group by item).
            name: item.name,
            rate,
            qty: quantity,
            total,
            ...(rateCheck ? { rateCheck } : {}),
            timestamp: Date.now()
        });
        
        // Clear inputs
        document.getElementById('sellQuantity').value = '';
        
        this.renderWholesaleBill();
        UIManager.hapticFeedback();
    }

    static renderWholesaleBill() {
        const tbody = document.querySelector('#salesTable tbody');
        const totalEl = document.getElementById('salesTotalAmount');
        const expensesInput = document.getElementById('salesExpensesAmount');
        const profitEl = document.getElementById('salesProfitAmount');
        const profitPercentEl = document.getElementById('salesProfitPercent');
        
        if (!tbody || !totalEl) return;
        
        if (wholesaleSaleItems.length === 0) {
            tbody.innerHTML = `<tr><td colspan="5" class="empty" data-i18n="msg.common.no_items_in_bill">${L('msg.common.no_items_in_bill')}</td></tr>`;
            totalEl.textContent = '0';
            this.showBarTotal();
            if (expensesInput) expensesInput.value = '0';
            if (profitEl) this.showProfit(profitEl, 0);
            if (profitPercentEl) profitPercentEl.textContent = '0';
            shownProfit = 0;
            this.updatePaymentTotal();
            return;
        }
        
        const remove = L('ui.modals.delete');
        tbody.innerHTML = wholesaleSaleItems.map((item, index) => {
            return `
                <tr class="bill-line" data-onclick="wholesaleSales.editWholesaleItem(${index})">
                    <td>${lineNameHtml(lineItemIdentity(item, AppState.items, AppState.settings.showHindi).label)}</td>
                    <td>${formatRate(item.rate)}</td>
                    <td>${formatKg(item.qty)} kg</td>
                    <td>${moneyHtml(shownAmount(item.total))}</td>
                    <td><button type="button" class="btn btn-ghost btn-icon bill-line-remove" data-onclick="event.stopPropagation(); wholesaleSales.removeWholesaleItem(${index})" aria-label="${remove}" title="${remove}">${icon('x')}</button></td>
                </tr>
            `;
        }).join('');
        
        totalEl.textContent = formatAmount(shownAmount(this.computeTotals().total), 'exact');
        this.showBarTotal();
        
        this.updateProfitCalculation();
    }

    /** The phone action bar repeats Total receivable as shown. */
    static showBarTotal() {
        const bar = document.getElementById('wholesaleBarTotal');
        const total = document.getElementById('salesTotalAmount');
        if (bar && total) bar.textContent = total.textContent;
    }

    /**
     * Sale total, cost (stock average rates) and profit (sale − cost − expenses),
     * computed from the bill lines — the screen is display-only.
     * @returns {{total: number, cost: number, profit: ?number, profitPercent: ?number, unknownCost: number[]}}
     */
    static computeTotals() {
        return computeWholesaleTotals(wholesaleSaleItems, this.costStock(), Helpers.getInputNumber('salesExpensesAmount'), AppState.items);
    }

    /** Stock to cost the lines with: none while it is still loading (no cost is known yet, #102). */
    static costStock() {
        return AppState.stockReady === false ? {} : AppState.stock;
    }

    /**
     * Profit as shown: grouped, a loss with the true minus before the template's ₹ (`#salesProfitSign`).
     * @param {HTMLElement} el
     * @param {?number} profit
     */
    static showProfit(el, profit) {
        const sign = document.getElementById('salesProfitSign');
        const loss = profit !== null && profit < 0;
        if (sign) sign.textContent = loss ? '−' : '';
        el.textContent = profit === null ? '—' : `${loss && !sign ? '−' : ''}${formatAmount(Math.abs(profit), 'exact')}`;
    }

    static updateProfitCalculation() {
        const profitEl = document.getElementById('salesProfitAmount');
        const profitPercentEl = document.getElementById('salesProfitPercent');
        const live = wholesaleLiveProfit(wholesaleSaleItems, this.costStock(), Helpers.getInputNumber('salesExpensesAmount'), AppState.items);
        
        // Cost of a line not known (#102): profit is not known either, never counted at cost ₹0
        if (profitEl) this.showProfit(profitEl, live.shownProfit);
        shownProfit = profitEl ? live.shownProfit : 0;
        if (profitPercentEl) profitPercentEl.textContent = live.profitPercent === null ? '—' : live.profitPercent.toFixed(1);
        this.updatePaymentTotal();
    }

    /**
     * Cash / online / due typed on the wholesale form
     * @returns {{cash: number, online: number, due: number}}
     */
    static readPaymentSplit() {
        const typed = this.readTypedSplit();
        // An edited sale's split settles on its new total, as on Billing (#129)
        return editing ? editSplitFor(typed, this.computeTotals().total, editing.bill) : paymentSplit(typed);
    }

    /** Cash / online / due as typed, before rounding. */
    static readTypedSplit() {
        return {
            online: Helpers.getInputNumber('wholesaleOnlinePayment'),
            cash: Helpers.getInputNumber('wholesaleCashPayment'),
            due: Helpers.getInputNumber('wholesaleDueAmount')
        };
    }

    /** The saved sale being edited, or null. */
    static getEditingSale() {
        return editing?.bill || null;
    }

    /**
     * Opens a saved sale in the form to edit (U-30): its lines, customer, note, expenses and
     * payment; the date stays the bill's. Saved with an edit record (optional reason, D-102) like Billing's edits.
     * @param {Object} bill
     */
    static openEditor(bill) {
        if (!bill) return;
        hideUndo();
        editing = { bill, paymentSig: FirebaseService.loadedPaymentSignature(bill) };
        pendingBill = null;
        wholesaleSaleItems = (Array.isArray(bill.items) ? bill.items : []).map(item => {
            const line = readLineItem(item);
            return {
                itemId: item.itemId, name: line.name, rate: line.rate, qty: line.qty, total: line.total,
                ...(item.rateCheck ? { rateCheck: item.rateCheck } : {})
            };
        });
        const set = (id, value) => { const el = document.getElementById(id); if (el) el.value = value; };
        set('wholesaleCustomerName', bill.customerName || '');
        setPartyPhone('wholesaleCustomerPhone', billContactText(bill), { editing: true });
        set('salesComments', bill.comments || '');
        set('salesExpensesAmount', String(Number(bill.expenses) || 0));
        set('sellQuantity', '');
        this.resetPaymentFields();
        const paid = readPayment(bill);
        [['wholesaleOnlinePayment', 'wholesaleOnlineCheckbox', paid.online], ['wholesaleCashPayment', 'wholesaleCashCheckbox', paid.cash],
            ['wholesaleDueAmount', 'wholesaleDueCheckbox', paid.due]].forEach(([inputId, boxId, value]) => {
            // An advance is a due below 0 (D-072)
            if (!value) return;
            showAmount(/** @type {?HTMLInputElement} */ (document.getElementById(inputId)), value);
            const box = /** @type {?HTMLInputElement} */ (document.getElementById(boxId));
            if (box) box.checked = true;
        });
        prepareBillDate('wholesaleDate', bill);
        syncBillNotes('salesComments');
        this.showEditNotice();
        this.renderWholesaleBill();
        BillChecksUI.run('wholesale');
    }

    /** "Editing bill W…" with Cancel edit, while a saved sale is open in the form. */
    static showEditNotice() {
        const box = document.getElementById('wholesaleEditNotice');
        if (!box) return;
        box.hidden = !editing;
        const text = document.getElementById('wholesaleEditNoticeText');
        if (text && editing) text.textContent = t('ui.wholesale.editing_bill', { no: editing.bill.billNumber || '' });
    }

    /** Leaves the edit without saving: the form is empty again. */
    static cancelEdit() {
        editing = null;
        this.clearForm();
    }

    /** Empties the form (after a save, or a cancelled edit). */
    static clearForm() {
        hideUndo();
        pendingBill = null;
        wholesaleSaleItems = [];
        const set = (id, value) => { const el = document.getElementById(id); if (el) el.value = value; };
        set('wholesaleCustomerName', '');
        setPartyPhone('wholesaleCustomerPhone');
        set('sellQuantity', '');
        set('sellRate', '');
        clearFieldError('sellRate');
        set('salesComments', '');
        set('salesExpensesAmount', '0');
        this.resetPaymentFields();
        const date = /** @type {?HTMLInputElement} */ (document.getElementById('wholesaleDate'));
        if (date) date.disabled = false;
        resetBillDate('wholesaleDate');
        const stock = document.getElementById('availableStock');
        if (stock) stock.textContent = '-';
        const avg = document.getElementById('avgPurchaseRate');
        if (avg) avg.textContent = '-';
        this.syncItemStats();
        this.showEditNotice();
        syncBillNotes('salesComments');
        this.renderWholesaleBill();
    }

    /**
     * Saves the sale open in the editor (U-30): needs the internet (checked against the
     * server copy), keeps the stored money exactly when no money changed (#129), and writes
     * the edit record with its reason in the same transaction (#121, D-3).
     * @param {Object} [options] - onWriteIssued(sale) as for a new sale
     * @returns {Promise<Object|undefined>}
     */
    static async _saveEdit(options = {}) {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            UIManager.showToast(t('msg.billing.edit_offline'));
            return undefined;
        }
        const bill = editing.bill;
        try {
            if (!(await BillingManager.stillLatestBeforeSave('wholesale', bill))) return undefined;
            const totals = this.computeTotals();
            const { total, profit, profitPercent, unknownCost } = totals;
            const split = this.readPaymentSplit();
            const expenses = typedAmount(Helpers.getInputNumber('salesExpensesAmount'));
            const customerName = Helpers.getInputText('wholesaleCustomerName');
            const contact = partyPhoneText('wholesaleCustomerName');
            const comments = Helpers.getInputText('salesComments');
            this.updatePaymentTotal();
            const checks = await BillChecksUI.confirmSave('wholesale', editCheckContext(bill), { deferWarnings: true });
            if (!checks.ok) return undefined;
            const keepMoney = editKeepsMoney({ bill, items: wholesaleSaleItems, typed: this.readTypedSplit() })
                && expenses === (typedAmount(Number(bill.expenses) || 0));
            const money = keepMoney ? {} : {
                items: wholesaleSaleItems.map((item, i) => ({
                    itemId: item.itemId,
                    name: item.name,
                    rate: item.rate,
                    quantity: item.qty,
                    total: item.total,
                    ...(item.rateCheck ? { rateCheck: item.rateCheck } : {}),
                    ...(unknownCost.includes(i) ? { costUnknown: true } : {})
                })),
                total,
                expenses,
                profit,
                profitPercent,
                ...(unknownCost.length ? { costUnknown: true } : {}),
                onlinePayment: split.online,
                cashPayment: split.cash,
                payment: buildPaymentSplit(split, total, editIgnoreUnder(bill, split, total, ignoreDiffUnder(AppState.settings?.checkThresholds)))
            };
            // "Cleared" follows the new due (D-072)
            const updated = withClearedFromDue({
                ...withBillContact(bill, contact),
                ...money,
                customerName,
                comments,
                editedAt: new Date().toISOString(),
                editedBy: AppState.currentUser?.uid || 'unknown',
                ...BillChecksUI.billFields(checks, bill)
            }, bill);
            const reason = await askEditReason(bill, updated, checks);
            if (reason === null) return undefined;
            FirebaseService.withLoadedPaymentSignature(updated, editing.paymentSig);
            await commitBillEdit(FirebaseService.updateWholesaleSale(updated, {
                reason,
                audit: AuditService.entry(AuditService.ACTIONS.EDIT_SALE, {
                    billNumber: updated.billNumber || 'N/A', amount: total, customer: customerName
                })
            }));
            if (typeof options.onWriteIssued === 'function') options.onWriteIssued(updated);
            editing = null;
            this.clearForm();
            this.renderSalesHistory();
            BillingManager._refreshAfterEdit();
            UIManager.showToast(t('msg.billing.sale_updated_successfully'));
            return updated;
        } catch (error) {
            console.error('Failed to update wholesale sale:', error);
            const code = error?.code;
            UIManager.showToast(t(code === 'edit-timeout' ? 'msg.billing.edit_timeout'
                : code === 'conflict' ? 'msg.billing.edit_conflict'
                    : code === 'voided' ? 'msg.billing.edit_voided'
                        : code === 'permission-denied' ? 'msg.billing.edit_refused'
                            : code === 'unavailable' ? 'msg.billing.edit_offline'
                                : 'msg.billing.failed_update_bill', { message: error?.message || '' }), 'error');
            return undefined;
        }
    }

    /** Refresh "Total Received" and what is not split yet. */
    static updatePaymentTotal() {
        const split = this.readPaymentSplit();
        const receivedEl = document.getElementById('wholesaleTotalReceived');
        if (receivedEl) {
            receivedEl.textContent = formatAmount(paidOnScreen(split), 'exact');
        }
        Helpers.syncPaymentTicks(PAY_IDS);
        Helpers.showSplitRemaining('wholesaleSplitRemaining', validatePaymentSplit(this.computeTotals().total, split, ignoreDiffUnder(AppState.settings?.checkThresholds)), Math.max(0, -split.due));
        BillChecksUI.schedule('wholesale');
    }

    /**
     * A payment row's tick box: ticked, the rest of the bill in that row; unticked, 0 (BF-FILL,
     * same as the retail sale form).
     * @param {'online'|'cash'|'due'} type
     */
    static fillReceivableAmount(type) {
        Helpers.applyPaymentTick(type, tickRest(type, this.computeTotals().total, this.readPaymentSplit()), PAY_IDS);
        this.updatePaymentTotal();
    }

    /** One tap: put whatever is not yet received (total − cash − online) in Due. */
    static putRestInDue() {
        const rest = restInDue(this.computeTotals().total, this.readPaymentSplit());
        const dueInput = document.getElementById('wholesaleDueAmount');
        showAmount(dueInput, rest.due);
        const dueCheckbox = document.getElementById('wholesaleDueCheckbox');
        if (dueCheckbox) dueCheckbox.checked = rest.dueTicked;
        this.updatePaymentTotal();
    }

    static resetPaymentFields() {
        ['wholesaleOnlinePayment', 'wholesaleCashPayment', 'wholesaleDueAmount'].forEach(id => {
            const el = document.getElementById(id);
            if (el) el.value = '';
        });
        ['wholesaleOnlineCheckbox', 'wholesaleCashCheckbox', 'wholesaleDueCheckbox'].forEach(id => {
            const el = document.getElementById(id);
            if (el) el.checked = false;
        });
        this.updatePaymentTotal();
    }

    /** Current bill lines (for draft recovery / tests). */
    static getItems() {
        return wholesaleSaleItems;
    }

    static setItems(items) {
        wholesaleSaleItems = items || [];
        if (wholesaleSaleItems.length === 0) pendingBill = null;
    }

    /** @returns {{id: string, billNumber: (string|null)}|null} */
    static getPendingBill() {
        return pendingBill ? { ...pendingBill } : null;
    }

    /**
     * The sale as the check engine sees it (utils/bill-checks.js).
     * @returns {Object}
     */
    static getCheckDraft() {
        const itemName = Helpers.getInputText('sellItem');
        const item = itemName ? AppState.items.find(i => i.name === itemName) : null;
        return {
            kind: 'wholesale',
            ...(editing ? editCheckContext(editing.bill) : { isEdit: false, id: pendingBill?.id || null }),
            items: wholesaleSaleItems,
            total: this.computeTotals().total,
            payment: this.readPaymentSplit(),
            partyName: Helpers.getInputText('wholesaleCustomerName'),
            ...(editing ? {} : {
                date: pendingBill?.date || billTimeFor(pickedBillDay('wholesaleDate')).toLocaleString('en-IN'),
                enteredAt: pendingBill?.enteredAt || pendingBill?.timestamp
            }),
            entry: item ? { itemId: item.id, name: item.name, rate: readTypedNumber('sellRate'), qty: readTypedNumber('sellQuantity') } : null
        };
    }

    /** Change a bill line's rate in place (per-quintal slip fixed with one tap, U-01). */
    static setLineRate(index, rate) {
        if (!wholesaleSaleItems[index] || !(rate > 0)) return;
        wholesaleSaleItems[index] = withLineRate(wholesaleSaleItems[index], rate);
        this.renderWholesaleBill();
    }

    /**
     * Tap a bill line to change it (as on Billing, U-59): it goes back into the entry boxes.
     * @param {number} index
     */
    static editWholesaleItem(index) {
        const line = wholesaleSaleItems[index];
        if (!line) return;
        const select = /** @type {?HTMLSelectElement} */ (document.getElementById('sellItem'));
        const item = AppState.items.find(i => i.id === line.itemId) || AppState.items.find(i => i.name === line.name);
        if (select && item && ![...select.options].some(o => o.value === item.name)) {
            const opt = document.createElement('option');
            opt.value = item.name;
            opt.textContent = lineItemIdentity(line, AppState.items, AppState.settings?.showHindi).label;
            select.appendChild(opt);
        }
        wholesaleSaleItems.splice(index, 1);
        if (select && item) select.value = item.name;
        this.loadItemDetails();
        const rate = /** @type {?HTMLInputElement} */ (document.getElementById('sellRate'));
        if (rate) rate.value = String(line.rate);
        const qty = /** @type {?HTMLInputElement} */ (document.getElementById('sellQuantity'));
        if (qty) {
            qty.value = String(line.qty);
            qty.focus();
        }
        this.renderWholesaleBill();
        UIManager.showToast(t('msg.common.item_loaded_editing'));
    }

    static removeWholesaleItem(index) {
        const line = wholesaleSaleItems[index];
        if (!line) return;
        wholesaleSaleItems.splice(index, 1);
        this.renderWholesaleBill();
        UIManager.hapticFeedback();
        const item = lineItemIdentity(line, AppState.items, AppState.settings?.showHindi).label;
        showUndo(t('msg.billing.line_removed', { item, kg: formatKg(line.qty) }), () => {
            wholesaleSaleItems.splice(Math.min(index, wholesaleSaleItems.length), 0, line);
            this.renderWholesaleBill();
        }, { tag: () => pendingBill?.id ?? null });
    }

    static async completeSale(options = {}) {
        const send = sendChoices('wholesaleCustomerName');
        const sale = await Helpers.runExclusive('wholesale', WHOLESALE_BUTTONS, () => this._completeSale(options));
        afterBillSaved(send, sale, 'wholesale').catch(e => console.warn('After-save send failed:', e?.name));
        return sale;
    }

    // Unguarded save; callers must hold the 'wholesale' lock.
    // options.onWriteIssued(saleData) is called as soon as the write is issued.
    static async _completeSale(options = {}) {
        if (!(await this.settleEntryLine())) return undefined;
        if (wholesaleSaleItems.length === 0) {
            UIManager.showToast(t('msg.wholesale.add_items_bill'));
            return;
        }
        if (editing) return this._saveEdit(options);

        const customerName = Helpers.getInputText('wholesaleCustomerName');
        const contact = contactFields(partyPhoneText('wholesaleCustomerName'));
        const comments = Helpers.getInputText('salesComments');
        const expenses = typedAmount(Helpers.getInputNumber('salesExpensesAmount'));
        
        // Total and profit come from the bill lines, never from the text on screen
        const totals = this.computeTotals();
        const { total, profit, profitPercent } = totals;
        const { unknownCost } = totals;
        const split = this.readPaymentSplit();
        const { cash, online } = split;
        
        // The bill's day (#147), fixed by the first attempt (a retry is written identically)
        const day = pickedBillDay('wholesaleDate');
        const dayProblem = pendingBill?.timestamp ? null : validateBillDay(day, billDateWho());
        if (dayProblem) {
            UIManager.showToast(t(dayProblem.key, dayProblem.params), 'warning');
            return;
        }
        // Cash on a back-dated bill: owner only (that day's drawer may be closed)
        if (!(await allowBackdatedCash(day, cash, pendingBill))) return;
        
        // Payment, name-for-Due, stock and the other bill checks (#23, #68, #37)
        this.updatePaymentTotal();
        const checks = await BillChecksUI.confirmSave('wholesale');
        if (!checks.ok) return;
        
        try {
            const pending = ensurePendingBill();
            if (!pending.billNumber) pending.billNumber = await Helpers.generateBillNumber('W', 'wholesaleSales');
            // A retry keeps the first attempt's time so an unchanged sale is written identically
            if (!pending.timestamp) {
                const now = new Date();
                const at = billTimeFor(pickedBillDay('wholesaleDate', now), now);
                pending.timestamp = at.getTime();
                pending.date = at.toLocaleString('en-IN');
                pending.enteredAt = now.getTime();
                lockBillDate('wholesaleDate', pending.timestamp);
            }
            
            const saleData = {
                id: pending.id,
                billNumber: pending.billNumber,
                customerName,
                ...contact,
                items: wholesaleSaleItems.map((item, i) => ({
                    itemId: item.itemId,
                    name: item.name,
                    rate: item.rate,
                    quantity: item.qty,
                    total: item.total,
                    ...(item.rateCheck ? { rateCheck: item.rateCheck } : {}),
                    ...(unknownCost.includes(i) ? { costUnknown: true } : {})
                })),
                total,
                expenses,
                profit,
                profitPercent,
                ...(unknownCost.length ? { costUnknown: true } : {}),
                comments,
                type: 'wholesale',
                // Top-level copies keep readPayment(), the cash drawer and Outstanding in step
                onlinePayment: online,
                cashPayment: cash,
                payment: buildPaymentSplit(split, total, ignoreDiffUnder(AppState.settings?.checkThresholds)),
                date: pending.date,
                timestamp: pending.timestamp,
                enteredAt: pending.enteredAt || pending.timestamp,
                createdBy: AppState.currentUser?.uid || 'unknown',
                createdByName: AppState.userName || 'User',
                source: 'sales-tab',
                ...BillChecksUI.billFields(checks)
            };
            
            const retry = pending.attempted;
            pending.attempted = true;
            const writePromise = FirebaseService.saveWholesaleSale(saleData, { retry });
            if (typeof options.onWriteIssued === 'function') {
                options.onWriteIssued(saleData);
            }
            await writePromise;
            // Not confirmed even on this phone: keep the form (a retry reuses the same id) (#153)
            if (FirebaseService.saveUnconfirmed(saleData)) {
                UIManager.showToast(t(SAVE_UNCONFIRMED_KEY), 'warning');
                return undefined;
            }
            
            Helpers.runInBackground([
                () => AuditService.log(AuditService.ACTIONS.CREATE_SALE, {
                    billNumber: saleData.billNumber,
                    total: saleData.total,
                    customerName: saleData.customerName || 'N/A',
                    itemCount: saleData.items.length,
                    source: 'sales-tab'
                })
            ]);
            
            // Update customer options
            this.updateWholesaleCustomerOptions(customerName);
            
            // Clear bill
            hideUndo();
            pendingBill = null;
            wholesaleSaleItems = [];
            document.getElementById('wholesaleCustomerName').value = '';
            setPartyPhone('wholesaleCustomerPhone');
            document.getElementById('sellQuantity').value = '';
            document.getElementById('sellRate').value = '';
            clearFieldError('sellRate');
            document.getElementById('salesComments').value = '';
            syncBillNotes('salesComments');
            document.getElementById('salesExpensesAmount').value = '0';
            this.resetPaymentFields();
            resetBillDate('wholesaleDate');
            
            // Clear stock details
            document.getElementById('availableStock').textContent = '-';
            document.getElementById('avgPurchaseRate').textContent = '-';
            this.syncItemStats();
            
            this.renderWholesaleBill();
            this.renderSalesHistory();
            
            // Stock is not recalculated here: the wholesaleSales realtime listener
            // fires on the local write, recalculates AppState.stock and refreshes
            // this dropdown. The item detail fields were cleared above so no stale
            // per-item stock is shown in the meantime.
            
            UIManager.showToast(this.savedText(saleData));
            showLastSaved('wholesale', saleData);
            UIManager.hapticFeedback();
            return saleData;
        } catch (error) {
            console.error('Error completing sale:', error);
            UIManager.showToast(saveFailedText(error, t('msg.common.error', { message: friendlyError(error) })), 'error');
        }
    }

    static async printWholesaleSale() {
        if (Helpers.isBusy('wholesale')) return;
        if (wholesaleSaleItems.length === 0 && this.entryLineEmpty()) {
            UIManager.showToast(t('msg.wholesale.no_items_print'));
            return;
        }
        const ready = await PrinterService.beforeSavePrint();
        if (ready === 'cancel') return;
        if (ready === 'save') {
            await this.completeSale();
            return;
        }
        
        let printPromise = null;
        const report = {};
        const send = sendChoices('wholesaleCustomerName');
        try {
            // Print the exact sale being saved, as soon as its write is issued
            const savedSale = await Helpers.runExclusive('wholesale', WHOLESALE_BUTTONS, () => this._completeSale({
                onWriteIssued: (sale) => { printPromise = PrinterService.printWholesaleSale(sale, report); }
            }));
            
            if (!printPromise) return;
            const printed = await printPromise;
            if (!savedSale) return;
            PrinterService.showSavePrintStatus({
                printed, report, savedText: this.savedText(savedSale),
                printedText: FirebaseService.savedOnPhoneOnly(savedSale) ? t(SAVED_ON_PHONE_KEY) : t('msg.common.sale_saved_printed')
            });
            // D-126: after the printing, the ticked WhatsApp send / Save to contacts
            afterBillSaved(send, savedSale, 'wholesale').catch(e => console.warn('After-save send failed:', e?.name));
        } catch (error) {
            console.error('Print error:', error);
            UIManager.showToast(t('msg.common.error_2', { value: friendlyError(error) }));
        }
    }

    /** What the save toast says for a saved sale (also the first half of the print status). */
    static savedText(sale) {
        if (FirebaseService.keptServerPayment(sale)) return t(KEPT_SERVER_PAYMENT_KEY);
        if (FirebaseService.savedOnPhoneOnly(sale)) return t(SAVED_ON_PHONE_KEY);
        return t('msg.wholesale.sale_completed_successfully');
    }

    /** The entry boxes as BF-PENDING reads them. */
    static entryLine() {
        const itemName = Helpers.getInputText('sellItem');
        const item = itemName ? AppState.items.find(i => i.name === itemName) : null;
        return {
            item,
            entry: {
                itemChosen: !!item,
                rateText: document.getElementById('sellRate')?.value,
                qtyText: document.getElementById('sellQuantity')?.value
            }
        };
    }

    static entryLineEmpty() {
        return pendingLine(this.entryLine().entry).state === 'empty';
    }

    /**
     * A line typed but not added to the sale is never dropped silently (BF-PENDING):
     * the user adds or discards it, or goes back to it.
     * @returns {Promise<boolean>} true when the save may go on
     */
    static async settleEntryLine() {
        const { item, entry } = this.entryLine();
        return settlePendingLine({
            entry,
            label: item ? lineItemIdentity({ itemId: item.id, name: item.name }, AppState.items, AppState.settings.showHindi).label : '',
            inputs: { item: 'sellItem', rate: 'sellRate', qty: 'sellQuantity' },
            add: async () => {
                const before = wholesaleSaleItems.length;
                await this.addToWholesaleBill();
                return wholesaleSaleItems.length > before;
            },
            discard: () => {
                const qty = document.getElementById('sellQuantity');
                if (qty) qty.value = '';
            }
        });
    }

    /**
     * WhatsApp: the draft sale's receipt picture (the printed layout, marked DRAFT), or its text when `asText`.
     * @param {boolean} [asText]
     */
    static shareViaWhatsApp(asText = false) {
        if (wholesaleSaleItems.length === 0) {
            UIManager.showToast(t('msg.wholesale.no_items_share'));
            return;
        }
        
        const customerName = Helpers.getInputText('wholesaleCustomerName');
        const total = draftLineSum(wholesaleSaleItems);
        const expenses = typedAmount(Helpers.getInputNumber('salesExpensesAmount'));
        const profit = shownProfit;
        const comments = Helpers.getInputText('salesComments');
        
        const contact = partyPhoneText('wholesaleCustomerName');
        const payment = this.readPaymentSplit();
        const message = buildDraftShareText({
            kind: 'wholesale', customer: customerName, note: comments, items: wholesaleSaleItems, total, expenses, profit, catalogue: AppState.items, payment, contact
        });
        const draft = {
            type: 'wholesale', isPurchase: false, isDraft: true, customerName, ...contactFields(contact), items: wholesaleSaleItems,
            total, saleTotal: total, grandTotal: total, amountPayable: total, payment,
            // The caption's UPI ID comes from the note (owner, 24 Dec); not printed (no Print in bill here)
            comments,
            date: new Date().toISOString()
        };
        return shareBill(draft, { type: 'wholesale', text: message, asText });
    }

    static updateWholesaleCustomerOptions(newCustomer) {
        const salesHistory = AppState.salesHistory;
        const uniqueCustomers = [...new Set(
            salesHistory
                .filter(s => s.source === 'sales-tab' && s.customerName)
                .map(s => s.customerName)
        )];
        
        if (newCustomer && !uniqueCustomers.includes(newCustomer)) {
            uniqueCustomers.unshift(newCustomer);
        }
        
        const datalist = document.getElementById('wholesaleCustomerOptions');
        if (datalist) {
            datalist.innerHTML = uniqueCustomers.map(name => `<option value="${Helpers.escapeHtml(name)}">`).join('');
        }
    }

    /** "Complete all due" is for the owner and managers (#150, Q36). */
    static canCompleteAllDue() {
        return AppState.userRole === 'owner' || AppState.userRole === 'manager';
    }

    /**
     * "Complete all due" for one party (#150): asks how the money came (cash /
     * online) with the bill count and total (DUE-ALL), then settles every open
     * bill of the party in one transaction (OutstandingManager.settleAllDues).
     * @param {string} name - the party as written on a bill
     */
    static async completeAllDue(name) {
        if (Helpers.isBusy('due-payment')) return;
        if (!this.canCompleteAllDue()) {
            UIManager.showToast(t('msg.common.access_denied'), 'error');
            return;
        }
        const group = partyDues((AppState.salesHistory || []).filter(s => s.source === 'sales-tab'), partyNameKey(name), partyNameKey);
        if (!group.bills.length) {
            UIManager.showToast(t('msg.outstanding.nothing_due_party'));
            return;
        }
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            UIManager.showToast(t('msg.common.internet_required_record_payment'));
            return;
        }
        const chosen = group.bills.slice(0, COMPLETE_ALL_MAX);
        const bills = chosen.map(x => x.bill);
        const shown = bills.length < group.bills.length ? partyDues(bills, partyNameKey(name), partyNameKey) : group;
        const esc = (v) => Helpers.escapeHtml(v);
        const amount = formatRupees(shown.total);
        const html = `
            <div class="due-dlg">
                <div><strong>${esc(String(name).trim())}</strong><br>
                    ${esc(tn('msg.wholesale.complete_all_due_summary', shown.bills.length, { total: amount }))}</div>
                ${shown.bills.length < group.bills.length ? `<div class="due-dlg-note">${esc(tn('msg.wholesale.complete_all_due_oldest', shown.bills.length, { all: group.bills.length }))}</div>` : ''}
                <div class="due-dlg-head">${esc(t('ui.wholesale.complete_all_due_how'))}</div>
                <label class="due-dlg-opt"><input type="radio" name="completeAllMethod" value="cash"> ${esc(t('ui.wholesale.complete_all_due_cash'))}</label>
                <label class="due-dlg-opt"><input type="radio" name="completeAllMethod" value="online"> ${esc(t('ui.wholesale.complete_all_due_online'))}</label>
            </div>`;
        const confirmed = await UIManager.showModalWithHtml(html, t('ui.wholesale.complete_all_due'), true, { confirmLabel: t('ui.wholesale.complete_all_due') });
        if (!confirmed) return;
        const method = document.querySelector('input[name="completeAllMethod"]:checked')?.value || '';
        if (!method) {
            UIManager.showToast(t('msg.outstanding.choose_how_due_was_settled'));
            return;
        }
        await Helpers.runExclusive('due-payment', '[data-record-payment], [data-mark-cleared], [data-write-off], [data-complete-all]',
            () => this._completeAllDue(String(name).trim(), bills, method, chosen.map(x => x.due)));
    }

    /**
     * Payment entry ids of a Complete all due, kept for the same party, method and bills until a definite
     * result (#70): a retry after a write that reached the server but answered with an error finds its own
     * entries, so it is reported (and audited) as done, never recorded twice.
     */
    static settleEntryIds(name, method, bills) {
        const key = [partyNameKey(name), method, ...bills.map(b => (FirebaseService.documentIdOf ? FirebaseService.documentIdOf(b) : String(b.id)))].join('|');
        if (this.pendingSettle?.key !== key) this.pendingSettle = { key, ids: bills.map(() => Helpers.generateId()) };
        return this.pendingSettle.ids;
    }

    static async _completeAllDue(name, bills, method, confirmed) {
        let result;
        const entryIds = this.settleEntryIds(name, method, bills);
        try {
            result = await OutstandingManager.settleAllDues('wholesale', bills, method, confirmed, entryIds, { name });
        } catch (error) {
            console.error('Complete all due failed:', error);
            // A definite refusal forgets the ids; any other error may have reached the server: a retry reuses them
            if (['due-changed', 'voided', 'not-found', 'permission-denied', 'invalid-argument'].includes(error?.code)) this.pendingSettle = null;
            if (OutstandingManager.isOfflineError(error)) {
                UIManager.showToast(t('msg.common.internet_required_record_payment'));
            } else if (error?.code === 'due-changed') {
                UIManager.showToast(t('msg.wholesale.complete_all_due_changed'));
            } else if (error?.code === 'not-found') {
                UIManager.showToast(t('msg.outstanding.error_transaction_not_found'));
            } else {
                UIManager.showToast(await OutstandingManager.paymentRefusedText(error));
            }
            OutstandingManager.renderDue();
            return;
        }
        this.pendingSettle = null;
        const { settled, total } = result;
        if (!settled.length) {
            // Nothing was due on the server: an earlier attempt went through (its answer was lost) or someone settled them
            UIManager.showToast(t('msg.wholesale.complete_all_due_already'));
            try {
                OutstandingManager.refreshAfterPayment();
            } catch (e) {
                console.warn('Redraw after Complete all due failed:', e);
            }
            return;
        }
        settled.forEach(s => Object.assign(s.bill, s.fields));
        // Dues changes (D-115): one notification for the owners
        OutstandingManager.notifyDue({ eventId: `due-${entryIds[0]}`, action: 'cleared', kind: 'wholesaleSales', party: name, amount: total, method, count: settled.length });
        UIManager.showToast(tn('msg.wholesale.complete_all_due_done', settled.length, { total: formatRupees(total) }));
        UIManager.hapticFeedback('light');
        // Saved: a screen that fails to redraw must not look like a failed payment
        try {
            OutstandingManager.refreshAfterPayment();
            this.renderSalesHistory();
        } catch (e) {
            console.warn('Redraw after Complete all due failed:', e);
        }
    }

    /** Re-render the recent bills under the entry form. */
    static renderSalesHistory() {
        this.renderRecentSales();
    }

    /** Oldest time (ms) this role may see in History lists (role's "days back"); null = no limit. */
    static historyCutoff() {
        return historyCutoff(AppState.userRole, AppState.settings?.roleAccess);
    }

    /**
     * Wholesale bills as list rows (opening records included; callers filter),
     * without bills older than the role's History "days back" limit.
     */
    static wholesaleBills() {
        const cutoff = this.historyCutoff();
        // Voided bills (#75) come along for the "Show voided bills" toggle; callers split them off.
        return billPool('wholesale')
            .filter(s => cutoff === null || billTimeMs(s) >= cutoff)
            .map(s => ({ ...s, type: 'wholesale', isPurchase: false }));
    }

    static buildSaleRow(sale) {
        return buildBillRow(sale, {
            kind: 'wholesale',
            onclick: `wholesaleSales.reprintSaleById('${Helpers.escapeJsAttr(sale.id)}')`
        });
    }

    /** Latest few wholesale bills under the entry form (old-app dues left out). */
    static renderRecentSales() {
        const container = document.getElementById('salesRecentList');
        if (!container) return;
        const recent = filterHistoryBills(this.wholesaleBills().filter(b => isActiveBill(b) && !isOpeningRecord(b)), {}).slice(0, RECENT_SALES);
        // No recent bills: the block stays out of the way (U-36); History says why
        [container, document.querySelector('#salesEntrySection .ws-recent-title'), document.querySelector('#salesEntrySection .ws-more')]
            .forEach(el => { if (el) el.hidden = recent.length === 0; });
        if (recent.length === 0) {
            const message = isFullHistoryLoaded() ? t('ui.wholesale.no_sales_yet') : t('ui.wholesale.no_sales_since', { date: formatWindowDate(historyLoadedFrom()) });
            container.innerHTML = emptyState({ icon: 'receipt', title: message });
            return;
        }
        container.innerHTML = '';
        const fragment = document.createDocumentFragment();
        recent.forEach(sale => fragment.appendChild(this.buildSaleRow(sale)));
        container.appendChild(fragment);
    }

    static async reprintSale(index) {
        // Bills that count and voided ones (#75); index into this list
        const salesHistory = billPool('wholesale');
        const sale = salesHistory[index];
        if (!sale) {
            UIManager.showModal(t('msg.common.sale_not_found'));
            return;
        }
        
        // Store index and type for edit/delete functionality
        window.currentBillIndex = index;
        window.currentBillId = sale.id;
        window.currentBillType = 'wholesale';
        
        const itemsHTML = sale.items.map(item => {
            const qty = item.qty || item.quantity || 0;
            return `
                <tr>
                    <td>${Helpers.escapeHtml(item.name)}</td>
                    <td class="num">${Helpers.escapeHtml(item.rate)}</td>
                    <td class="num">${Helpers.escapeHtml(qty)}</td>
                    <td class="num"><strong>${Math.round(item.total)}</strong></td>
                </tr>
            `;
        }).join('');
        
        const pay = readPayment(sale);
        const payment = { online: pay.online, cash: pay.cash, due: outstandingDue(sale) };
        const payRow = (key, amount, due = false) => `
                    <div class="row">
                        <span class="row-main">${L(key)}</span>
                        ${payAmountHtml(sale, amount, due)}
                    </div>`;
        const paymentHTML = (payment.online > 0 || payment.cash > 0 || payment.due > 0) ? `
            <div class="panel bill-view-panel">
                <h3 class="bill-view-title">${L('ui.history.payment_details')}</h3>
                ${payment.online > 0 ? payRow('ui.history.online', payment.online) : ''}
                ${payment.cash > 0 ? payRow('ui.history.cash', payment.cash) : ''}
                ${payment.due > 0 ? payRow('ui.history.due', payment.due, true) : ''}
            </div>
        ` : '';
        
        const paymentsHistoryHTML = sale.payments && sale.payments.length > 0 ? `
            <div class="panel bill-view-panel">
                <h3 class="bill-view-title">${L('ui.wholesale.payment_history')}</h3>
                ${sale.payments.map(p => `
                    <div class="row">
                        <span class="row-main">• ${Helpers.escapeHtml(p.date)}${p.recordedBy ? ` ${L('ui.wholesale.by_name', { name: p.recordedBy })}` : ''}${p.kind === 'writeOff' ? ` — ${L('ui.wholesale.written_off', { reason: p.reason || '' })}` : ''}</span>
                        <strong class="row-amt">${moneyHtml(p.amount)}</strong>
                    </div>
                `).join('')}
            </div>
        ` : '';
        
        const billNumber = sale.billNumber || sale.id;
        
        const content = `
            <div class="bill-view">
                ${voidedBannerHtml(sale)}
                <div class="panel bill-view-info">
                    <div class="row">
                        <span class="row-main">${L('ui.history.bill_no')}</span>
                        <strong>#${Helpers.escapeHtml(billNumber)}</strong>
                    </div>
                    <div class="row">
                        <span class="row-main">${L('ui.history.date_label')}</span>
                        <span>${Helpers.escapeHtml(sale.date)}</span>
                    </div>
                    ${sale.createdByName ? `
                        <div class="row">
                            <span class="row-main">${L('ui.history.created_by')}</span>
                            <span>${Helpers.escapeHtml(sale.createdByName)}</span>
                        </div>
                    ` : ''}
                </div>
                ${billNoteHtml(sale)}
                
                <h3 class="bill-view-title">${L('ui.history.sale_items')}</h3>
                <table class="table bill-view-items">
                    <thead>
                        <tr>
                            <th>${L('ui.common.item_2')}</th>
                            <th class="num">${L('ui.history.rate_rs')}</th>
                            <th class="num">${L('ui.history.qty_kg')}</th>
                            <th class="num">${L('ui.history.total_rs')}</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${itemsHTML}
                    </tbody>
                </table>
                
                <div class="panel bill-view-panel">
                    <div class="row bill-view-total">
                        <span class="row-main">${L('ui.billing.sale_total')}</span>
                        <strong class="row-amt">${moneyHtml(sale.total)}</strong>
                    </div>
                </div>
                
                ${paymentHTML}
                ${paymentsHistoryHTML}
                ${editsRowHtml(sale, 'history.showEdits()')}
            </div>
        `;
                document.getElementById('billDetailsContent').innerHTML = content;
        setBillDetailsTitle(billNumber, sale.customerName);
        // Edit within the role's window, as in History (U-30); Void / Delete permanently as there (#75)
        setBillActions(sale, { uid: AppState.currentUser?.uid, role: AppState.userRole, raw: AppState.settings?.roleAccess });
        HistoryManager.renderPrintStatus();
        UIManager.openSheet(document.getElementById('billDetailsOverlay'));
    }

    static async reprintSaleById(saleId) {
        const salesHistory = billPool('wholesale');
        const index = salesHistory.findIndex(s => String(s.id) === String(saleId));
        if (index === -1) {
            UIManager.showModal(t('msg.common.sale_not_found'));
            return;
        }
        await this.reprintSale(index);
    }
}

BillChecksUI.register('wholesale', {
    sectionId: 'salesEntrySection',
    tableSelector: '#salesTable',
    saveButtons: WHOLESALE_BUTTONS,
    getDraft: () => WholesaleSalesManager.getCheckDraft(),
    applyRate: (index, rate) => WholesaleSalesManager.setLineRate(index, rate),
    fields: {
        party: { inputs: ['wholesaleCustomerName'] },
        payment: { inputs: ['wholesaleCashPayment', 'wholesaleOnlinePayment', 'wholesaleDueAmount'], anchor: 'wholesaleSplitRemaining' },
        'entry.rate': { inputs: ['sellRate'] },
        'entry.qty': { inputs: ['sellQuantity'] }
    }
});

// Showing Wholesale (or the app again) sets the Date box (#147)
if (typeof window !== 'undefined') {
    window.addEventListener('aadhat:tabshown', (event) => {
        if (event.detail?.tabId === 'wholesale-sales') prepareBillDate('wholesaleDate');
    });
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') prepareBillDate('wholesaleDate');
    });
}

onUnsavedBillCheck(() => wholesaleSaleItems.length > 0);

// Data changes re-render this page (firestore-service.js emits, utils/events.js).
on(REFRESH.salesDropdown, () => WholesaleSalesManager.loadItemsDropdown());
on(REFRESH.wholesaleHistory, () => WholesaleSalesManager.renderSalesHistory());
on(ITEM_FREQUENCY_CHANGED, () => WholesaleSalesManager.loadItemsDropdown());
on(PRINT_STATUS_CHANGED, () => {
    if (document.getElementById('wholesale-sales')?.classList.contains('active')) WholesaleSalesManager.renderSalesHistory();
});
