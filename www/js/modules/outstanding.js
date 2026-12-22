/**
 * @fileoverview Outstanding Payments Module
 * Handles tracking and managing due payments for purchases and sales
 * Provides filtering, search, and payment clearing functionality
 * @module modules/outstanding
 */

import { AppState } from '../utils/state.js';
import { on, REFRESH } from '../utils/events.js';
import { UIManager } from '../ui/ui-manager.js';
import { FirebaseService } from '../firebase/firestore-service.js';
import { readBillFromServer, updateBillGroupInTransaction, updateBillInTransaction, updateBillsInTransaction } from '../firebase/repos/bill-payments.js';
import { Helpers } from '../utils/helpers.js';
import { AuditService } from '../services/audit.js';
import {
    isRetryOf, paymentEntryOf, paymentIntentIds, paymentIntentKey, paymentOutcomeUnknown, pendingPaymentIntent, settlePaymentIntent
} from '../services/payment-intents.js';
import { formatAmount, formatRupees, isActiveBill, isAddedDue, isOpeningBalance, openingOldTotals, outstandingDue, readPayment, round2, sumMoney } from '../utils/money.js';
import { addedDueDirection, addedDueMode, addedDueNote } from '../utils/added-dues.js';
import { AddedDueSheet } from '../ui/added-due-sheet.js';
import { formatDayTime, parseAnyBillDate, startOfLocalDay, todayLocalISO } from '../utils/dates.js';
import { billAgeOrder, directionFor, duePaymentUpdate, partyDues, settleDueUpdate, writeOffStep } from '../utils/due-payments.js';
import { allocateOldestFirst, checkAllocation, hasPaise, validateDuePayment } from '../utils/calc/billing.js';
import { CashManagementManager } from './cash-management.js';
import { PrinterService } from '../services/printer.js';
import { openExternal } from '../utils/open-external.js';
import { billDateOf, resolveHistoryRange } from '../utils/history-filters.js';
import { getLang, t, tn } from '../i18n/index.js';
import { byNameHtml } from '../ui/bill-row.js';
import { tip } from '../tip/index.js';
import { track } from '../services/usage.js';
import { paymentRecordProps, paymentErrorOutcome } from '../tip/scenarios/payment-record.js';
import { refusedForClock } from '../utils/clock-skew.js';
import { icon } from '../ui/icons.js';
import { disclosureHtml } from '../ui/disclosure.js';
import { syncFilterCount, toggleFilterPanel } from '../ui/filter-panel.js';
import { moneyHtml, emptyState } from '../ui/components.js';

/** i18n key + params for a bill age in days (null = unknown). */
function ageKey(days) {
    if (days === null) return ['ui.outstanding.date_unknown'];
    if (days === 0) return ['ui.outstanding.today'];
    return [days === 1 ? 'ui.outstanding.day_one' : 'ui.outstanding.days_many', { count: days }];
}
import {
    AGING_BUCKETS, DUE_FILTERS, DUE_GROUP_FILTERS, ageInDays, bucketIndex, buildAging, chaseFirst, dueGroupBills, dueGroupOf,
    dueRows, filterBillsByBucket, groupDueParties, normalizeDueGroups, sortParties
} from '../utils/aging.js';
import { partyNameKey } from '../utils/parties.js';
import { likelyDuplicatePair, partyEntries, partyPairKey } from '../utils/party-match.js';
import { NOT_SAME_MAX, mergeSpellings, mergeStep } from '../utils/party-merge.js';
import { PartyMergeSheet } from '../ui/party-merge-sheet.js';
import { can, canOpenTab } from '../utils/role-access.js';
import {
    buildReminderText, buildStatement, normalizePhone, whatsAppReminderUrl
} from '../utils/due-reminder.js';
import { quickAmount, splitCash, onlineRest, splitCashOldestFirst, paymentParts } from '../utils/due-split.js';
import {
    DUES_HISTORY_FILTERS, DUES_HISTORY_RANGES, duesHistory, duesHistoryTotal, editsToLoad, matchesDuesFilter, oldestOpenDue, partyDisplayName
} from '../utils/dues-history.js';
import { activityHeadHtml, duesHistoryRowsHtml, historyFootHtml, partyTabsHtml } from '../ui/dues-history-view.js';
import {
    ensureHistoryFrom, formatWindowDate, historyLoadedFrom, isFullHistoryLoaded, loadOlderHistory, needsHistoryFrom
} from '../utils/history-window.js';

const PAYMENT_TOLERANCE = 0.01;
/** Most bills one party payment is spread over (oldest first), as Complete all due. */
const PARTY_PAY_MAX = 100;
/** Most dues one write-off transaction holds (D-109): two writes each (the bill, its audit entry), under Firestore's 500. */
const WRITE_OFF_CHUNK = 200;
/** ₹ with paise only when there are any (party payment dialog: old dues may carry paise). */
const paiseText = (v) => formatRupees(v, { decimals: hasPaise(v) ? 2 : 0 });
const COLLECTION_BY_TYPE = { purchase: 'purchases', retail: 'retailSales', wholesale: 'wholesaleSales' };
/** Aging panel title of each receivables list (#125). */
const RECEIVABLE_TITLE = { retail: 'ui.outstanding.retail_by_age', wholesale: 'ui.outstanding.wholesale_by_age' };

/** Record / Mark cleared buttons disabled while a due payment is being saved (#70, #95) */
const RECORD_PAYMENT_BUTTONS = '[data-record-payment], [data-mark-cleared], [data-write-off], [data-clear-open]';

/** Age tag tone per aging bucket: ink, amber after 30 days, red after 90 (DIRECTION 3.1). */
const AGE_TONE = ['', ' warn', ' warn', ' neg'];
/** Dues groups (D-114): the label and text tone of each chip; a party row's strip is its `due-g-<group>` class. */
const DUE_GROUP_LABEL = { all: 'ui.outstanding.group_all', long: 'ui.outstanding.group_long', months: 'ui.outstanding.group_months', recent: 'ui.outstanding.group_recent', small: 'ui.outstanding.group_small' };
const DUE_GROUP_TONE = { recent: ' tone-pos', months: ' tone-warn', long: ' tone-neg' };

/** Translated text that holds formatRupees(amount), with that figure drawn by moneyHtml(); the text is unchanged. */
function withMoney(text, amount) {
    const s = String(text ?? '');
    const figure = formatRupees(amount);
    const i = s.indexOf(figure);
    if (i < 0) return Helpers.escapeHtml(s);
    return `${Helpers.escapeHtml(s.slice(0, i))}${moneyHtml(amount)}${Helpers.escapeHtml(s.slice(i + figure.length))}`;
}

/** Up to two initials of a party name for its avatar (drawn by CSS, so not part of the row's text). */
function initials(name) {
    return String(name || '').trim().split(/\s+/).filter(Boolean).slice(0, 2)
        .map(w => Array.from(w)[0].toUpperCase()).join('');
}

/**
 * Outstanding Manager - Manages due payments
 * @class OutstandingManager
 */
export class OutstandingManager {
    /**
     * Search and filter outstanding payments
     * Filters by customer name, amount, or date
     */
    static searchOutstanding() {
        const searchInput = document.getElementById("outstandingSearchInput");
        const raw = searchInput?.value.trim() || '';
        const searchTerm = raw.toLowerCase();
        const container = document.getElementById("dueList");
        
        if (!container) return;
        const clear = document.getElementById('outstandingSearchClear');
        if (clear) clear.hidden = !raw;

        // Party rows of the aging panel follow the same search (#46)
        let partiesShown = 0;
        document.querySelectorAll('#dueAgingParties .aging-party').forEach(row => {
            const match = row.textContent.toLowerCase().includes(searchTerm);
            row.style.display = match ? '' : 'none';
            if (match) partiesShown++;
        });
        // Totals for all parties would contradict a search: hidden while searching (U-72); Activity's too (D-125)
        const activityTotal = document.getElementById('duesActivityTotal');
        if (activityTotal) activityTotal.hidden = !!searchTerm;
        document.querySelectorAll('#dueAging .aging-hero, #dueAging .aging-chase').forEach(el => { el.hidden = !!searchTerm; });
        
        const items = container.querySelectorAll('[data-history-item]');
        
        if (items.length === 0) {
            this.renderDue();
            return;
        }
        container.hidden = !this.billsShown();
        const toggle = document.getElementById('dueBillsToggle');
        if (toggle) toggle.setAttribute('aria-expanded', String(!container.hidden));
        
        let visibleCount = 0;
        
        items.forEach(item => {
            const itemText = item.textContent.toLowerCase();
            if (itemText.includes(searchTerm)) {
                item.style.display = '';
                visibleCount++;
            } else {
                item.style.display = 'none';
            }
        });
        
        const billsPanel = container.querySelector('.due-bills');
        if (billsPanel) billsPanel.hidden = visibleCount === 0;
        let noResultsMsg = container.querySelector('.no-results-message');
        if (visibleCount === 0 && partiesShown === 0 && searchTerm !== '') {
            if (!noResultsMsg) {
                noResultsMsg = document.createElement('div');
                noResultsMsg.className = 'no-results-message';
                container.appendChild(noResultsMsg);
            }
            noResultsMsg.innerHTML = emptyState({ icon: 'search', title: t('ui.common.no_match_for', { q: raw }), action: { onclick: 'outstanding.clearSearch()', label: t('ui.common.clear_search') } });
        } else if (noResultsMsg) {
            noResultsMsg.remove();
        }
    }

    static clearSearch() {
        const input = document.getElementById('outstandingSearchInput');
        if (input) {
            input.value = '';
            input.focus();
        }
        this.renderDue();
        this.searchOutstanding();
    }

    /** Outstanding list the user last picked here; plain visits open it (a link's list is for that visit only). */
    static homeFilter = 'sale';

    /**
     * Filter outstanding payments by type (#125): Purchases, or Sales with All /
     * Retail / Wholesale (wholesale only for roles that may open Wholesale).
     * @param {'purchase'|'sale'|'retail'|'wholesale'} filter
     * @param {{once?: boolean, keep?: boolean}} [opts] once: a link's list, shown this visit only (not remembered);
     *   keep: Clear filters, the search, a party shown and an age bucket stay
     */
    static filterDue(filter, opts) {
        AppState.currentDueFilter = DUE_FILTERS.includes(filter) ? filter : 'sale';
        if (opts?.once !== true) this.homeFilter = AppState.currentDueFilter;
        this.dueGroup = 'all';
        // Activity follows the list: Received on Sales, Paid on Purchases (D-125)
        if (this.activity) {
            const pay = AppState.currentDueFilter === 'purchase';
            if (this.activity.filter === 'received' && pay) this.activity.filter = 'paid';
            else if (this.activity.filter === 'paid' && !pay) this.activity.filter = 'received';
        }
        const searchInput = document.getElementById("outstandingSearchInput");
        if (opts?.keep !== true) {
            this.agingBucket = null;
            this.partyFilter = null;
            if (searchInput) searchInput.value = '';
            const clear = document.getElementById('outstandingSearchClear');
            if (clear) clear.hidden = true;
        }
        
        this.renderDue();
        if (opts?.keep === true && searchInput?.value.trim()) this.searchOutstanding();
    }

    /**
     * Outstanding opened from the menu or tab bar: the list last picked here (Sales at first, U-69).
     * 'wholesale' (Wholesale dues, Today's wholesale reminder) shows the Wholesale list for this visit only.
     * @param {?string} [section]
     */
    static open(section) {
        // A plain visit leaves Activity and a person's History (D-125)
        this.activity = null;
        this.partyView = 'bills';
        if (section === 'wholesale') this.filterDue('wholesale', { once: true });
        else this.filterDue(this.homeFilter, { once: true });
    }

    /** Whether this role sees wholesale dues here (the Wholesale page's switch). */
    static seesWholesale() {
        return can(AppState.userRole, 'wholesale', AppState.settings?.roleAccess);
    }

    /** The list shown: 'retail' / 'wholesale' collapse to 'sale' for a role without Wholesale. */
    static dueFilter() {
        const f = DUE_FILTERS.includes(AppState.currentDueFilter) ? AppState.currentDueFilter : 'sale';
        return f === 'wholesale' && !this.seesWholesale() ? 'sale' : f;
    }

    /** Purchases | Sales buttons, and All / Retail / Wholesale under Sales. */
    static syncFilterButtons(filter = this.dueFilter()) {
        const sale = filter !== 'purchase';
        const set = (btn, on) => { btn.classList.toggle('active', on); btn.setAttribute('aria-pressed', String(on)); };
        document.querySelectorAll('#due .filter-purchase').forEach(btn => set(btn, !sale));
        document.querySelectorAll('#due .filter-sale').forEach(btn => set(btn, sale));
        const kinds = document.getElementById('dueSaleKinds');
        if (kinds) kinds.hidden = !sale || !this.seesWholesale();
        const kindField = document.getElementById('dueKindField');
        if (kindField) kindField.hidden = !sale || !this.seesWholesale();
        document.querySelectorAll('#dueSaleKinds [data-due-kind]').forEach(btn => set(btn, btn.dataset.dueKind === filter));
        const search = document.getElementById('outstandingSearchInput');
        if (search) {
            const key = sale ? 'ui.outstanding.search_customer_name_id' : 'ui.outstanding.search_supplier_name_id';
            search.dataset.i18nPlaceholder = key;
            search.dataset.i18nAriaLabel = key;
            search.placeholder = t(key);
            search.setAttribute('aria-label', t(key));
        }
    }

    /**
     * Both totals on the Purchases | Sales buttons, so neither needs a switch to be seen (U-69).
     * The Sales total follows the Retail / Wholesale chip under it, so it always matches the list shown.
     */
    static renderSegTotals(filter = this.dueFilter()) {
        const lists = { purchases: AppState.purchaseHistory, retailSales: AppState.retailSalesHistory, wholesaleSales: AppState.salesHistory };
        const total = (f) => sumMoney(dueRows(lists, f, { wholesale: this.seesWholesale() }), b => b.outstanding);
        const set = (id, f) => {
            const el = document.getElementById(id);
            if (!el) return;
            const v = total(f);
            el.textContent = v > 0 ? formatRupees(v) : '';
        };
        set('dueSegTotalPurchase', 'purchase');
        set('dueSegTotalSale', filter === 'purchase' ? 'sale' : filter);
    }

    /**
     * Render due payments list
     * Shows outstanding amounts for purchases or sales based on filter
     */
    static renderDue() {
        // Outstanding loads on first visit (#66): nothing to draw before then
        if (!document.getElementById("dueList")) return;
        const currentDueFilter = this.dueFilter();
        const container = document.getElementById("dueList");
        this.syncFilterButtons(currentDueFilter);
        this.renderSegTotals(currentDueFilter);
        this.syncActivityButton();
        // Dues › Activity (D-125): the list's due changes in a period, in place of the parties and bills
        if (this.activity) {
            this.renderActivity(container, currentDueFilter);
            return;
        }
        // BILL-DUE of each open bill (voided and cleared bills owe nothing, #75)
        const dueTransactions = dueRows({
            purchases: AppState.purchaseHistory, retailSales: AppState.retailSalesHistory, wholesaleSales: AppState.salesHistory
        }, currentDueFilter, { wholesale: this.seesWholesale() });
        
        // Aging summary + per-party rows for the same bills (#46)
        const party = this.partyFilter;
        const partyBills = party ? dueTransactions.filter(t => partyNameKey(t.customerName) === party.key) : dueTransactions;
        // Dues groups (DUE-GROUP, D-114): the chips count every party; the chosen one narrows the hero, parties and bills
        const groupCfg = normalizeDueGroups(AppState.settings?.dueGroups);
        const grouped = groupDueParties(buildAging(partyBills).parties, groupCfg);
        if (!DUE_GROUP_FILTERS.includes(this.dueGroup)) this.dueGroup = 'all';
        this.renderDueGroups(grouped);
        this.syncFilterBadge(currentDueFilter);
        const groupBills = dueGroupBills(partyBills, grouped.parties, this.dueGroup);
        this.renderAging(groupBills, currentDueFilter === 'purchase' ? 'payable' : 'receivable', groupCfg);
        this.renderPartyFilterNote();
        // A person's Bills | History (D-125)
        if (this.partyFilter) {
            document.getElementById('dueAging')?.insertAdjacentHTML('beforeend', partyTabsHtml(this.partyView, partyBills.length));
            if (this.partyView === 'history') {
                this.renderPersonHistory(container, currentDueFilter);
                return;
            }
        }
        const shownTransactions = filterBillsByBucket(groupBills, this.agingBucket);

        // Sort by date (newest first) - use timestamp if available, otherwise parse date
        shownTransactions.sort((a, b) => {
            const dateA = a.timestamp || parseAnyBillDate(a.date)?.getTime() || 0;
            const dateB = b.timestamp || parseAnyBillDate(b.date)?.getTime() || 0;
            return dateB - dateA;
        });
        
        // Bills stay folded under the party rows until asked for (U-19): a party, an age group, a search or the toggle
        container.hidden = shownTransactions.length > 0 && !this.billsShown();
        const toggle = document.getElementById('dueBillsToggle');
        if (toggle) toggle.setAttribute('aria-expanded', String(!container.hidden));

        if (shownTransactions.length === 0) {
            const message = t(groupBills.length > 0 ? 'ui.outstanding.no_bills_in_age_group'
                : partyBills.length > 0 ? 'ui.outstanding.group_none'
                : party ? 'ui.outstanding.nothing_for_party'
                : currentDueFilter === 'purchase' ? 'ui.outstanding.no_purchase_due'
                : currentDueFilter === 'retail' ? 'ui.outstanding.no_retail_due'
                : currentDueFilter === 'wholesale' ? 'ui.outstanding.no_wholesale_due' : 'ui.outstanding.no_sale_due');
            container.innerHTML = emptyState({ icon: 'wallet', title: message });
            return;
        }

        container.innerHTML = "";
        // One panel of bill rows (F19)
        const list = document.createElement('div');
        list.className = 'panel due-bills';
        container.appendChild(list);
        
        const isPurchase = currentDueFilter === 'purchase';
        const tt = (key, params) => Helpers.escapeHtml(t(key, params));

        const today = startOfLocalDay();
        shownTransactions.forEach(transaction => {
            const div = document.createElement("div");
            div.className = "due-bill";
            div.dataset.historyItem = '';
            div.setAttribute('data-type', transaction.transactionType);
            const billDate = billDateOf(transaction);
            const ageDays = billDate ? ageInDays(billDate, today) : null;
            const bucket = bucketIndex(ageDays);
            const ageBadge = `<span class="aging-age tag${Helpers.escapeHtml(AGE_TONE[bucket])} aging-b${Number(bucket)}">${tt(...ageKey(ageDays))}</span>`;
            
            const billNumber = transaction.billNumber || transaction.id?.toString().substring(0, 8) || 'N/A';
            const id = Helpers.escapeJsAttr(transaction.id);
            const type = Helpers.escapeJsAttr(transaction.transactionType);
            
            const added = isAddedDue(transaction);
            // DUE-ADD (D-107): a due added on Dues has no bill number: "Due added" opens it to change or delete
            const titleLink = added
                ? `<button type="button" class="due-bill-link added-due-chip tag" data-onclick="outstanding.editAddedDue('${id}', '${type}')">${tt(addedDueDirection(transaction) === 'weOwe' ? 'ui.dues_add.chip_we_owe' : 'ui.dues_add.chip_they_owe')}</button>`
                : `<button type="button" class="due-bill-link" data-onclick="outstanding.showDetails('${id}', '${type}')">#${Helpers.escapeHtml(billNumber)}</button>`;
            const addedNote = added ? [addedDueNote(transaction), addedDueMode(transaction) === 'none' ? t('ui.dues_add.mode_none') : t(addedDueMode(transaction) === 'cash' ? 'ui.dues_add.mode_cash' : 'ui.dues_add.mode_online')].filter(Boolean).join(' · ') : '';
            
            div.innerHTML = `
                <div class="history-header">
                    <div class="due-bill-title"><span class="due-bill-no">${titleLink}</span>${isOpeningBalance(transaction) ? ` <span class="old-app-chip">${tt('ui.history.old_app_chip')}</span>` : ''}${currentDueFilter === 'sale' && this.seesWholesale() && !added ? ` <span class="due-kind-chip tag">${tt(transaction.transactionType === 'wholesale' ? 'ui.outstanding.kind_wholesale' : 'ui.outstanding.kind_retail')}</span>` : ''}${transaction.customerName ? `  <strong>${Helpers.escapeHtml(transaction.customerName)}</strong>` : ''}</div>
                    <span class="due-bill-due">${withMoney(t('ui.outstanding.due_amount', { amount: formatAmount(transaction.outstanding) }), transaction.outstanding)}</span>
                </div>
                <div class="history-date">${Helpers.formatDate(transaction.date)}${transaction.createdByName ? ` • ${byNameHtml(transaction.createdByName)}` : ''} ${ageBadge}</div>
                ${added && addedNote ? `<div class="history-date added-due-note">${Helpers.escapeHtml(addedNote)}</div>` : ''}
                ${openingOldTotals(transaction) ? `<div class="history-date">${tt('ui.outstanding.opening_balance', { total: formatAmount(openingOldTotals(transaction).total), paid: formatAmount(openingOldTotals(transaction).paid) })}</div>` : ''}
                <div class="due-bill-actions">
                    <button type="button" class="btn btn-sm btn-tonal" data-clear-open data-onclick="outstanding.clearBill('${id}', '${type}')">${tt(isPurchase ? 'ui.outstanding.pay_or_clear' : 'ui.outstanding.receive_or_clear')}</button>
                    ${added ? `<button type="button" class="btn btn-sm btn-ghost" data-edit-added-due data-onclick="outstanding.editAddedDue('${id}', '${type}')">${tt('ui.dues_add.change')}</button>` : ''}
                </div>
            `;
            
            list.appendChild(div);
        });
    }

    /** Bills list shown on its own (U-19), kept over redraws. */
    static billsOpen = false;

    static billsShown() {
        const search = document.getElementById('outstandingSearchInput')?.value.trim();
        // Activity's lines are always shown (D-125)
        return this.billsOpen || !!this.activity || !!this.partyFilter || !!this.agingBucket || !!search;
    }

    static toggleBills() {
        this.billsOpen = !this.billsShown();
        if (!this.billsOpen) {
            this.partyFilter = null;
            this.agingBucket = null;
        }
        this.renderDue();
    }

    /** A party row tapped: only that party's bills, shown (U-19). */
    static openParty(partyKey) {
        const { party } = this.findParty(partyKey);
        if (!party) return;
        if (this.partyFilter?.key !== party.key) this.partyView = 'bills';
        this.partyFilter = { key: party.key, name: party.name || t('ui.outstanding.no_name') };
        this.renderDue();
        document.getElementById('dueList')?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
    }

    /** Statement in a party's ⋯ menu: the Party ledger of that party (ST-5), customers or suppliers as the list shown. */
    static openLedger(partyKey) {
        const filter = this.dueFilter();
        const kind = filter === 'purchase' ? 'supplier' : 'customer';
        const scope = filter === 'retail' || filter === 'wholesale' ? filter : null;
        return Promise.resolve(window.app?.statements?.selectParty(partyKey, kind, 'due', scope))
            .then(() => window.app?.nav?.showTab('statements-party'))
            .catch(err => console.warn('Dues: party ledger not opened:', err?.message || err));
    }

    /** Call a party whose bills carry a phone (U-20). */
    static callParty(partyKey) {
        const { party } = this.findParty(partyKey);
        const phone = normalizePhone(party?.phone);
        if (!phone) {
            UIManager.showToast(t('msg.outstanding.no_phone'));
            return false;
        }
        openExternal(`tel:+${phone}`);
        return true;
    }

    /** Merge into… and "Same person?" (D-119) are for the owner and managers (the rules allow them a name-only change on any bill). */
    static canMergeParties() {
        return ['owner', 'manager'].includes(AppState.userRole);
    }

    /**
     * The parties of the list shown (Purchases, or Sales with All / Retail / Wholesale), settled ones too, each with
     * its due on that list: the Merge into… picker's names.
     * @returns {Array<{key: string, name: string, total: number}>}
     */
    static mergeListParties() {
        const filter = this.dueFilter();
        const lists = filter === 'purchase' ? [AppState.purchaseHistory]
            : filter === 'retail' ? [AppState.retailSalesHistory]
            : filter === 'wholesale' ? [AppState.salesHistory]
            : [AppState.retailSalesHistory, ...(this.seesWholesale() ? [AppState.salesHistory] : [])];
        return partyEntries(lists.flatMap(l => l || [])).map(e => ({ key: e.key, name: e.name, total: e.due }));
    }

    /** A party's ⋯ › Merge into… (D-119): pick the other name of the same person, then confirm. */
    static async mergeParty(partyKey) {
        if (!this.canMergeParties()) return false;
        const parties = this.mergeListParties();
        const from = parties.find(p => p.key === String(partyKey ?? ''));
        if (!from) return false;
        const to = await PartyMergeSheet.pick({ from, parties });
        return to ? this.mergeParties(from, to) : false;
    }

    /** "Same person?" › Merge: which of the two names stays, then the same confirm as Merge into…. */
    static async mergeSuggested(keyA, keyB) {
        if (!this.canMergeParties()) return false;
        const parties = this.mergeListParties();
        const a = parties.find(p => p.key === keyA);
        const b = parties.find(p => p.key === keyB);
        if (!a || !b) return false;
        const keep = await UIManager.showCustomModal(`<p>${Helpers.escapeHtml(t('ui.dues_merge.keep_which'))}</p>`, [
            { text: t('ui.dues_merge.keep_name', { name: a.name }), value: a.key, class: 'btn btn-tonal btn-block' },
            { text: t('ui.dues_merge.keep_name', { name: b.name }), value: b.key, class: 'btn btn-tonal btn-block' },
            { text: t('ui.modals.cancel'), value: null, class: 'btn btn-ghost btn-block' }
        ]);
        if (keep === a.key) return this.mergeParties(b, a);
        if (keep === b.key) return this.mergeParties(a, b);
        return false;
    }

    /**
     * "Same person?" › Not the same: the pair is never suggested again on this shop's phones (settings/app
     * `notSameParties`); hidden here at once, also when offline (the write is sent later).
     */
    static notSameParty(keyA, keyB) {
        if (!this.canMergeParties()) return;
        const pair = partyPairKey(keyA, keyB);
        PartyMergeSheet.dismiss(pair);
        this.renderDue();
        const stored = AppState.settings?.notSameParties || [];
        if (stored.includes(pair) || stored.length >= NOT_SAME_MAX) return;
        UIManager.showToast(t('msg.dues_merge.not_same_saved'));
        Promise.resolve(FirebaseService.addNotSameParties(pair))
            .catch(err => console.warn('Dues: "Not the same" not saved for every phone:', err?.code || err));
    }

    /**
     * Merges party `from` into party `to` (D-119): finds every bill stored under `from`'s names on the server (open and
     * settled, purchases and sales, dues added on Dues), asks "Move N bills (₹X) from A to B?" and renames them, a few
     * per transaction, each as a name-only bill edit with its edit record and audit entry. Amounts never change. A
     * partial failure says how many moved; trying again moves only the rest.
     * @param {{key: string, name: string, total?: number}} from
     * @param {{key: string, name: string}} to
     * @returns {Promise<boolean>} true when every bill was moved
     */
    static async mergeParties(from, to) {
        if (!this.canMergeParties() || !from?.key || !to?.key || from.key === to.key) return false;
        if (Helpers.isBusy('party-merge')) return false;
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            UIManager.showToast(t('msg.dues_merge.needs_internet'));
            return false;
        }
        const loaded = [AppState.purchaseHistory, AppState.retailSalesHistory, AppState.salesHistory].flatMap(l => l || []);
        let items;
        try {
            items = (await FirebaseService.findPartyBills(mergeSpellings(loaded, from.key, from.name)))
                .filter(x => mergeStep(x.bill, from.key) === 'rename');
        } catch (err) {
            console.error('Dues: finding the bills to merge failed:', err);
            UIManager.showToast(t(this.isOfflineError(err) || err?.code === 'offline' ? 'msg.dues_merge.needs_internet' : 'msg.dues_merge.failed'));
            return false;
        }
        if (!items.length) {
            UIManager.showToast(t('msg.dues_merge.nothing', { name: from.name }));
            return false;
        }
        const esc = (v) => Helpers.escapeHtml(v);
        const ask = `<p><strong>${esc(tn('msg.dues_merge.confirm', items.length, { amount: formatRupees(from.total || 0), from: from.name, to: to.name }))}</strong></p>`
            + `<p>${esc(t('msg.dues_merge.confirm_note', { from: from.name, to: to.name }))}</p>`;
        const ok = await UIManager.showModalWithHtml(ask, t('ui.dues_merge.title'), true, { confirmLabel: t('ui.dues_merge.confirm_btn') });
        if (!ok) return false;
        const done = await Helpers.runExclusive('party-merge', '[data-merge-party], [data-same-merge]', () => this._mergeParties(from, to, items));
        return done === true;
    }

    static async _mergeParties(from, to, items) {
        const audit = AuditService.entry(AuditService.ACTIONS.PARTY_MERGE, {
            from: from.name, to: to.name, total: items.length, due: Number(from.total || 0)
        });
        const { renamed, error } = await FirebaseService.renamePartyBills(
            items.map(x => ({ collKey: x.collKey, id: x.id })),
            {
                fromKey: from.key, toName: to.name, reason: t('ui.dues_merge.reason', { to: to.name }), audit,
                notice: { from: from.name, due: Number(from.total || 0), kind: COLLECTION_BY_TYPE[this.dueFilter()] || 'retailSales' }
            }
        );
        if (this.partyFilter?.key === from.key) this.partyFilter = { key: to.key, name: to.name };
        try {
            this.renderDue();
        } catch (e) {
            console.warn('Redraw after a merge failed:', e);
        }
        if (!error) {
            UIManager.showToast(tn('msg.dues_merge.done', renamed.length, { from: from.name, to: to.name }), 'success');
            UIManager.hapticFeedback('light');
            return true;
        }
        console.error('Dues: merging names failed:', error);
        if (renamed.length) {
            UIManager.showToast(t('msg.dues_merge.partial', { done: renamed.length, all: items.length, left: items.length - renamed.length }), 'warning');
        } else if (this.isOfflineError(error)) {
            UIManager.showToast(t('msg.dues_merge.needs_internet'));
        } else if (error?.code === 'permission-denied') {
            UIManager.showToast(t('msg.dues_merge.refused'));
        } else {
            UIManager.showToast(t('msg.dues_merge.failed'));
        }
        return false;
    }

    /** Selected aging bucket key (null = all) and party sort, kept while the tab is open. */
    static agingBucket = null;
    static agingSort = 'amount';
    static partiesOpen = true;

    /**
     * Aging panel above the bill list (#46): bucket totals (tap to filter),
     * who to chase first (receivables) and one row per party with
     * Remind / Statement actions (#77).
     * @param {Array<Object>} bills Open bills of the current filter
     * @param {'receivable'|'payable'} kind
     * @param {import('../utils/aging.js').DueGroupSettings} [groupCfg] Dues groups (D-114): each party row's strip, age tone and Small tag
     */
    static renderAging(bills, kind, groupCfg = normalizeDueGroups(AppState.settings?.dueGroups)) {
        const el = document.getElementById('dueAging');
        if (!el) return;
        const aging = buildAging(bills);
        if (aging.count === 0) {
            el.innerHTML = '';
            return;
        }
        const isPayable = kind === 'payable';
        const esc = (v) => Helpers.escapeHtml(v);
        const attr = (v) => Helpers.escapeJsAttr(v);
        const tt = (key, params) => esc(t(key, params));
        const daysText = (d) => t(...ageKey(d));
        const billsText = (n) => t(n === 1 ? 'ui.outstanding.bills_one' : 'ui.outstanding.bills_many', { count: n });
        const partyName = (p) => (p.name ? esc(p.name) : `<em>${tt('ui.outstanding.no_name')}</em>`);

        const buckets = aging.buckets.map((b, i) => `
            <button type="button" class="aging-bucket aging-b${i}${b.total > 0 ? '' : ' is-zero'}${this.agingBucket === b.key ? ' active' : ''}"
                aria-pressed="${this.agingBucket === b.key}"
                data-onclick="outstanding.setAgingBucket('${attr(b.key)}')">
                <span class="aging-dot" aria-hidden="true"></span>
                <span class="aging-bucket-label">${tt('ui.outstanding.bucket_days', { label: b.label })}</span>
                <strong class="aging-bucket-amount">${moneyHtml(b.total)}</strong>
                <span class="aging-bucket-count">${esc(billsText(b.count))}</span>
            </button>`).join('');
        // Meter: each age group's share of the total, as flex weights (no arithmetic here)
        const meter = aging.buckets.map((b, i) => (b.total > 0 ? `<span class="aging-b${Number(i)}" style="--w: ${Number(b.total)}"></span>` : '')).join('');

        // Receive payment works on one list's bills; a party with retail and wholesale dues pays on either list.
        const kinds = new Map();
        bills.forEach(b => {
            const k = partyNameKey(b.customerName);
            if (!kinds.has(k)) kinds.set(k, new Set());
            kinds.get(k).add(b.transactionType);
        });
        const payType = (p) => (kinds.get(p.key)?.size === 1 ? [...kinds.get(p.key)][0] : null);
        const canReceive = this.canReceiveFromParty();
        const chase = isPayable ? [] : chaseFirst(aging.parties);
        // A chase row receives straight away when it can, else opens the party's bills (U-20)
        const chaseTap = (p) => (canReceive && payType(p) ? `outstanding.receiveFromParty('${attr(p.key)}', '${attr(payType(p))}')` : `outstanding.openParty('${attr(p.key)}')`);
        // Who to chase first: one closed row "Who to chase first (n)" with the top party and its overdue (2026-12-04)
        const chaseHtml = !chase.length ? '' : `
            <div class="aging-chase panel">${disclosureHtml({
                key: 'dues-chase',
                id: 'dueChase',
                line: true,
                title: tt('ui.outstanding.who_to_chase', { count: chase.length }),
                summary: `<span>${partyName(chase[0])}</span><span>${withMoney(t('ui.outstanding.party_overdue', { amount: formatRupees(chase[0].overdue) }), chase[0].overdue)}</span>`,
                body: `<ol>${chase.map(p => `
                    <li class="row aging-b${p.bucket}"><button type="button" class="aging-chase-tap" data-onclick="${esc(chaseTap(p))}"><span class="row-main"><strong>${partyName(p)}</strong> — ${moneyHtml(p.total)} · ${withMoney(t('ui.outstanding.party_overdue', { amount: formatRupees(p.overdue) }), p.overdue)}</span>
                        <span class="aging-age tag${esc(AGE_TONE[p.bucket])} aging-b${p.bucket}">${tt('ui.outstanding.oldest', { age: daysText(p.oldestDays) })}</span></button></li>`).join('')}</ol>`
            })}</div>`;

        const parties = sortParties(aging.parties, this.agingSort)
            .filter(p => !this.agingBucket || p.bills.some(b => AGING_BUCKETS[b.bucket].key === this.agingBucket));
        // One statement per party (ST-5): Statement opens the Party ledger when this role may open Statements
        const ledger = canOpenTab('statements', AppState.userRole, AppState.settings?.roleAccess);
        const groupOf = new Map(groupDueParties(aging.parties, groupCfg).parties.map(g => [g.key, g]));
        // Merge into… and "Same person?" (D-119): owner and managers
        const merge = this.canMergeParties();
        const sameCardHtml = merge && !this.partyFilter
            ? PartyMergeSheet.cardHtml(likelyDuplicatePair(aging.parties, PartyMergeSheet.notSame(AppState.settings?.notSameParties))) : '';
        const rows = parties.map(p => {
            const phone = normalizePhone(p.phone);
            const group = groupOf.get(p.key)?.group || dueGroupOf(p.oldestDays, groupCfg);
            const small = groupOf.get(p.key)?.small === true;
            const more = `${isPayable ? '' : `<button type="button" class="btn btn-sm btn-ghost aging-remind" data-onclick="outstanding.sendReminder('${attr(p.key)}')">${icon('wa', 'i-sm i-fill')}${tt('ui.outstanding.remind')}</button>`}
                        <button type="button" class="btn btn-sm btn-ghost" data-onclick="outstanding.${ledger && p.key ? 'openLedger' : 'printStatement'}('${attr(p.key)}')">${icon('file', 'i-sm')}${tt('ui.outstanding.statement')}</button>${merge && p.key ? `
                        <button type="button" class="btn btn-sm btn-ghost" data-merge-party data-onclick="outstanding.mergeParty('${attr(p.key)}')">${icon('users', 'i-sm')}${tt('ui.dues_merge.menu')}</button>` : ''}`;
            return `
            <div class="aging-party row aging-b${Number(p.bucket)} due-g-${esc(group)}" data-due-group="${esc(group)}"${small ? ' data-due-small' : ''}>
                <span class="lead-icon aging-avatar" data-initials="${esc(initials(p.name))}" aria-hidden="true">${p.name ? '' : icon('user')}</span>
                <button type="button" class="aging-party-main" data-onclick="outstanding.openParty('${attr(p.key)}')">
                    <span class="aging-party-name">${partyName(p)}${p.longOverdue ? ` <span class="aging-badge tag neg">${tt('ui.outstanding.long_overdue')}</span>` : ''}${small ? ` <span class="aging-badge tag due-small-tag">${tt('ui.outstanding.group_small')}</span>` : ''}</span>
                    <span class="aging-party-meta">${esc(billsText(p.bills.length))} · <span class="aging-oldest${esc(DUE_GROUP_TONE[group])}">${tt('ui.outstanding.oldest', { age: daysText(p.oldestDays) })}</span>${p.overdue > 0 ? ` · ${withMoney(t('ui.outstanding.party_overdue', { amount: formatRupees(p.overdue) }), p.overdue)}` : ''}</span>
                </button>
                <strong class="aging-party-total row-amt">${moneyHtml(p.total)}</strong>
                <div class="aging-party-actions">
                    ${!canReceive ? '' : `<button type="button" class="btn btn-sm btn-tonal" data-party-pay data-onclick="outstanding.clearParty('${attr(p.key)}', '${attr(payType(p) || '')}')">${tt(isPayable ? 'ui.outstanding.pay_or_clear' : 'ui.outstanding.receive_or_clear')}</button>`}
                    ${phone ? `<button type="button" class="btn btn-sm btn-ghost btn-icon" data-party-call data-onclick="outstanding.callParty('${attr(p.key)}')" aria-label="${tt('ui.outstanding.call_name', { name: p.name || '' })}">${icon('phone', 'i-sm')}</button>` : ''}
                    <details class="menu aging-more">
                        <summary class="btn btn-sm btn-ghost btn-icon" aria-label="${tt('ui.outstanding.more_actions')}">${icon('dots', 'i-sm')}</summary>
                        <div class="panel menu-list aging-more-menu">${more}</div>
                    </details>
                </div>
            </div>`;
        }).join('');

        // The parties' order is the control row's select (D-078)
        const sortSelect = document.getElementById('dueSort');
        if (sortSelect) sortSelect.value = this.agingSort;

        el.innerHTML = `
            <div>${sameCardHtml}
                <section class="aging-hero" aria-labelledby="dueAgingTitle">
                    <div class="aging-head">
                        <p class="aging-title" id="dueAgingTitle">${tt(this.dueGroup && this.dueGroup !== 'all' ? DUE_GROUP_LABEL[this.dueGroup] || DUE_GROUP_LABEL.all : isPayable ? 'ui.outstanding.payables_by_age' : RECEIVABLE_TITLE[this.dueFilter()] || 'ui.outstanding.receivables_by_age')}</p>
                        <strong class="aging-total hero-num">${moneyHtml(aging.total)}</strong>
                    </div>
                    <div class="aging-overdue">${tt('ui.outstanding.overdue_total')} <strong class="aging-overdue-amount">${moneyHtml(aging.overdue)}</strong></div>
                    <div class="meter aging-meter" aria-hidden="true">${meter}</div>
                    <div class="aging-buckets">${buckets}</div>
                    ${this.agingBucket ? `<div class="aging-filter-note">${tt('ui.outstanding.one_age_group')}</div>` : ''}
                </section>
                ${chaseHtml}
                <details class="aging-parties"${this.partiesOpen ? ' open' : ''} data-ontoggle="outstanding.setPartiesOpen(this.open)">
                    <summary class="aging-subtitle">${tt('ui.outstanding.by_party', { count: parties.length })}</summary>
                    <div id="dueAgingParties" class="panel">${rows}</div>
                </details>
                ${this.partyFilter ? '' : `<h3 class="aging-subtitle aging-bills-title"><button type="button" class="aging-bills-toggle" id="dueBillsToggle" aria-controls="dueList" aria-expanded="${this.billsShown() ? 'true' : 'false'}" data-onclick="outstanding.toggleBills()">${tt('ui.outstanding.bills_count', { count: bills.length })} ${icon('chevD', 'i-sm')}</button></h3>`}
            </div>`;
    }

    /** Tap a bucket to show only its bills/parties; tap again for all. */
    static setAgingBucket(key) {
        this.agingBucket = this.agingBucket === key ? null : key;
        this.renderDue();
    }

    /** Dues group chip chosen (D-114): 'all' | 'long' | 'months' | 'recent' | 'small'; back to All on another list or visit. */
    static dueGroup = 'all';

    /**
     * The chips row under the control row (D-114): All · Long pending · 1–3 months · Recent · Small, each with how many
     * parties it holds; the words carry the meaning, the dot only repeats the row colour. Hidden while nothing is due.
     * @param {{counts: Record<string, number>}} grouped groupDueParties() of the list shown
     */
    static renderDueGroups(grouped) {
        const el = document.getElementById('dueGroups');
        if (!el) return;
        el.hidden = !(grouped.counts.all > 0);
        const field = document.getElementById('dueGroupField');
        if (field) field.hidden = el.hidden;
        if (el.hidden) {
            el.innerHTML = '';
            return;
        }
        const esc = (v) => Helpers.escapeHtml(v);
        el.setAttribute('aria-label', t('ui.outstanding.groups_label'));
        el.innerHTML = DUE_GROUP_FILTERS.map(g => {
            const on = this.dueGroup === g;
            return `<button type="button" class="chip due-group-chip due-gc-${esc(g)}" data-due-group="${esc(g)}" aria-pressed="${on}" data-onclick="outstanding.setDueGroup('${Helpers.escapeJsAttr(g)}')">${g === 'all' || g === 'small' ? '' : '<span class="due-group-dot" aria-hidden="true"></span>'}<span>${esc(t(DUE_GROUP_LABEL[g]))}</span> <span class="due-group-count">${esc(String(grouped.counts[g] || 0))}</span></button>`;
        }).join('');
    }

    /** The Filters button opens or closes the Type / Age panel under the search row (as History and Expenses). */
    static toggleFilters() {
        toggleFilterPanel('dueFilters', 'dueFilterBtn');
    }

    /**
     * The Filters button's badge: how many filters are not at All (Type Retail / Wholesale, an Age group),
     * and Clear filters only while one is on.
     * @param {string} [filter] the list shown
     */
    static syncFilterBadge(filter = this.dueFilter()) {
        const n = (filter === 'retail' || filter === 'wholesale' ? 1 : 0) + (this.dueGroup && this.dueGroup !== 'all' ? 1 : 0);
        syncFilterCount('dueFilterBtn', 'dueFilterCount', n);
        const clear = document.getElementById('dueFiltersClear');
        if (clear) clear.hidden = !n;
    }

    /** Clear filters: Type back to All (on Sales) and Age back to All; the search, a party shown and the panel stay. */
    static clearFilters() {
        const filter = this.dueFilter();
        if (filter === 'retail' || filter === 'wholesale') this.filterDue('sale', { keep: true });
        else this.setDueGroup('all');
    }

    /** A dues group chip tapped: that group only (All shows everyone). */
    static setDueGroup(group) {
        this.dueGroup = DUE_GROUP_FILTERS.includes(group) ? group : 'all';
        this.renderDue();
        const search = document.getElementById('outstandingSearchInput');
        if (search?.value.trim()) this.searchOutstanding();
    }

    /** Party opened from a bill's "Already owes" line (#166): {key, name} or null. */
    static partyFilter = null;

    /**
     * Open Outstanding showing only one party's open bills.
     * @param {'purchase'|'sale'|'retail'|'wholesale'} filter
     * @param {string} name Party name as typed on the bill
     */
    static showParty(filter, name, { view = 'bills' } = {}) {
        const key = partyNameKey(name);
        this.activity = null;
        this.filterDue(DUE_FILTERS.includes(filter) ? filter : 'sale', { once: true });
        if (!key) return;
        this.partyView = view === 'history' ? 'history' : 'bills';
        // The name as the person's row shows it, whichever spelling the link had (D-125)
        const bills = { purchase: AppState.purchaseHistory || [], retail: AppState.retailSalesHistory || [], wholesale: AppState.salesHistory || [] };
        this.partyFilter = { key, name: partyDisplayName(bills, this.dueFilter(), name) };
        this.renderDue();
    }

    static clearPartyFilter() {
        this.partyFilter = null;
        this.partyView = 'bills';
        this.renderDue();
    }

    /** A person's Bills | History (D-125): 'bills' (their open bills) or 'history' (DUE-HIST lines). */
    static partyView = 'bills';
    /** Dues › Activity (D-125): {range, filter} while shown, else null. */
    static activity = null;
    /** Edit records loaded on a "Show bill edits" tap, by utils/dues-history.editKey() (one read per record). */
    static historyEdits = new Map();
    /** 'edits' | 'older' while that tap is loading. */
    static historyBusy = '';

    static setPartyView(view) {
        this.partyView = view === 'history' ? 'history' : 'bills';
        this.renderDue();
    }

    /** What the history lines are built from: the bills and deleted bills on the phone, and the edits loaded. */
    static historySource() {
        const voided = (collKey) => (typeof FirebaseService.voidedBills === 'function' ? FirebaseService.voidedBills(collKey) : []) || [];
        return {
            bills: { purchase: AppState.purchaseHistory || [], retail: AppState.retailSalesHistory || [], wholesale: AppState.salesHistory || [] },
            voided: { purchase: voided('purchases'), retail: voided('retailSales'), wholesale: voided('wholesaleSales') },
            edits: this.historyEdits,
            wholesale: this.seesWholesale()
        };
    }

    /** "Showing from {date}" while older bills are not loaded ('' with all history). */
    static historySince() {
        return isFullHistoryLoaded() ? '' : formatWindowDate(historyLoadedFrom());
    }

    /**
     * A person's History (DUE-HIST): every change to their dues on the list, newest first, from the bills already on
     * the phone. Load older shows while the loaded bills don't reach back to their oldest open due (or, with nothing
     * open and nothing found, while older bills exist); Show bill edits reads their edited bills' edit records.
     */
    static renderPersonHistory(container, filter) {
        const src = this.historySource();
        const key = this.partyFilter.key;
        const events = duesHistory({ ...src, list: filter, party: key, partyName: this.partyFilter.name }).filter(e => matchesDuesFilter(e, 'all'));
        const oldest = oldestOpenDue(src.bills, filter, key, src.wholesale);
        const older = oldest !== null ? needsHistoryFrom(oldest) : (!events.length && !isFullHistoryLoaded());
        const edits = editsToLoad({ ...src, list: filter, party: key }).items.length;
        container.hidden = false;
        const toggle = document.getElementById('dueBillsToggle');
        if (toggle) toggle.setAttribute('aria-expanded', 'true');
        const body = events.length
            ? `<div class="panel dues-hist" role="tabpanel" aria-labelledby="duePartyTab-history">${duesHistoryRowsHtml(events)}</div>`
            : emptyState({ icon: 'history', title: t('ui.dues_hist.empty') });
        container.innerHTML = body + historyFootHtml({ older, since: this.historySince(), edits, busy: this.historyBusy });
    }

    /** The Activity button's state (pressed while Activity is shown). */
    static syncActivityButton() {
        const btn = document.getElementById('dueActivityBtn');
        if (btn) btn.setAttribute('aria-pressed', String(!!this.activity));
        const sort = document.getElementById('dueSort');
        if (sort) sort.hidden = !!this.activity;
    }

    /** The Activity button: shows Activity (Today, All) or goes back to the dues. */
    static toggleActivity() {
        if (this.activity) return this.closeActivity();
        return this.openActivity({});
    }

    /**
     * Opens Dues › Activity (D-125) on a list, a period and a filter: Today's Dues today rows open it on Today with
     * Received (Collected, Sales), Paid (Paid off, Purchases) or New due (New to collect / New to pay).
     * @param {{list?: string, range?: string, filter?: string}} opts
     */
    static openActivity({ list = null, range = 'today', filter = 'all' } = {}) {
        this.partyFilter = null;
        this.partyView = 'bills';
        this.activity = {
            range: DUES_HISTORY_RANGES.includes(range) ? range : 'today',
            filter: DUES_HISTORY_FILTERS.includes(filter) ? filter : 'all'
        };
        this.filterDue(list && DUE_FILTERS.includes(list) ? list : this.dueFilter(), { once: true });
        return true;
    }

    static closeActivity() {
        this.activity = null;
        this.renderDue();
        return true;
    }

    static setActivityRange(range) {
        if (!this.activity) return;
        this.activity.range = DUES_HISTORY_RANGES.includes(range) ? range : 'today';
        this.renderDue();
    }

    static setActivityFilter(filter) {
        if (!this.activity) return;
        this.activity.filter = DUES_HISTORY_FILTERS.includes(filter) ? filter : 'all';
        this.renderDue();
    }

    /** The lines Activity shows on the list: the period's, of its filter, and what they add up to. */
    static activityLines(filter = this.dueFilter(), now = new Date()) {
        const a = this.activity || { range: 'today', filter: 'all' };
        const range = resolveHistoryRange(a.range, now);
        const src = this.historySource();
        // Today's cash-session legs of bills not loaded count as Today's T13 / T14 do
        const sessions = a.range === 'today' && typeof window !== 'undefined' && typeof window.app?.day?.sessionsOn === 'function'
            ? window.app.day.sessionsOn(todayLocalISO()) || [] : [];
        const all = duesHistory({ ...src, sessions, list: filter, from: range.from, to: range.to, hiddenWholesale: true });
        const lines = all.filter(e => matchesDuesFilter(e, a.filter));
        return { range, lines, total: duesHistoryTotal(lines, a.filter), src };
    }

    /** Dues › Activity: the head (period, filter, total) in place of the dues hero, the lines in place of the bills. */
    static renderActivity(container, filter) {
        const aging = document.getElementById('dueAging');
        const a = this.activity;
        const { range, lines, total, src } = this.activityLines(filter);
        if (aging) aging.innerHTML = activityHeadHtml({ range: a.range, filter: a.filter, list: filter, count: lines.length, total });
        const older = range.from !== null && needsHistoryFrom(range.from);
        const edits = a.filter === 'all' || a.filter === 'edited'
            ? editsToLoad({ ...src, list: filter, from: range.from ?? -Infinity }).items.length : 0;
        container.hidden = false;
        const body = lines.length
            ? `<div class="panel dues-hist dues-activity-list">${duesHistoryRowsHtml(lines, { activity: true })}</div>`
            : emptyState({ icon: 'history', title: t(a.range === 'today' ? 'ui.dues_hist.nothing_today' : 'ui.dues_hist.nothing_period') });
        container.innerHTML = body + historyFootHtml({ older, since: older ? this.historySince() : '', edits, busy: this.historyBusy });
        const search = document.getElementById('outstandingSearchInput');
        if (lines.length && search?.value.trim()) this.searchOutstanding();
    }

    /** An Activity line's person button: Dues on that person, their History. */
    static openPersonFromActivity(list, name) {
        this.showParty(list === 'purchase' ? 'purchase' : this.dueFilter() === 'purchase' ? 'sale' : this.dueFilter(), name, { view: 'history' });
        document.getElementById('dueAging')?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
    }

    /** Load older: the person's oldest open due (or a few months more), or Activity's period, by the existing history loading. */
    static async loadHistoryOlder() {
        if (this.historyBusy) return false;
        let target = null;
        if (this.activity) {
            target = resolveHistoryRange(this.activity.range, new Date()).from;
        } else if (this.partyFilter) {
            const src = this.historySource();
            target = oldestOpenDue(src.bills, this.dueFilter(), this.partyFilter.key, src.wholesale);
        }
        this.historyBusy = 'older';
        this.renderDue();
        let ok = true;
        try {
            if (target !== null) ok = await ensureHistoryFrom(target);
            else await loadOlderHistory(3);
        } catch (err) {
            console.warn('Dues history: older bills not loaded:', err?.message || err);
            ok = false;
        }
        this.historyBusy = '';
        this.renderDue();
        if (!ok) UIManager.showToast(t('msg.dues_hist.older_failed'));
        return ok;
    }

    /**
     * Show bill edits: reads the edit records of the edited bills the History (or Activity's period) shows, once each
     * (FirebaseService.loadBillEdits, the bill details' own loader); their due changes and merges become lines.
     */
    static async loadHistoryEdits() {
        if (this.historyBusy) return false;
        const src = this.historySource();
        const filter = this.dueFilter();
        const opts = this.activity
            ? { from: resolveHistoryRange(this.activity.range, new Date()).from ?? -Infinity }
            : { party: this.partyFilter?.key ?? null };
        const { items } = editsToLoad({ ...src, list: filter, ...opts });
        if (!items.length) return true;
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            UIManager.showToast(t('msg.dues_hist.edits_failed'));
            return false;
        }
        this.historyBusy = 'edits';
        this.renderDue();
        let ok = true;
        for (const item of items) {
            try {
                const records = await FirebaseService.loadBillEdits(COLLECTION_BY_TYPE[item.billType], item.bill);
                this.historyEdits.set(item.key, records || []);
            } catch (err) {
                console.warn('Dues history: bill edits not loaded:', err?.message || err);
                ok = false;
                break;
            }
        }
        this.historyBusy = '';
        this.renderDue();
        if (!ok) UIManager.showToast(t('msg.dues_hist.edits_failed'));
        return ok;
    }

    static renderPartyFilterNote() {
        const el = document.getElementById('dueAging');
        if (!el || !this.partyFilter) return;
        const esc = (v) => Helpers.escapeHtml(v);
        // Wholesale dues keep the Wholesale page's Complete all due (F14, #150: owner and managers)
        const completeAll = this.dueFilter() === 'wholesale' && this.partyFilter.key && ['owner', 'manager'].includes(AppState.userRole)
            ? `<button type="button" class="btn btn-sm" data-complete-all data-onclick="wholesaleSales.completeAllDue('${Helpers.escapeJsAttr(this.partyFilter.name)}')">${esc(t('ui.wholesale.complete_all_due'))}</button>` : '';
        el.insertAdjacentHTML('afterbegin', `
            <div class="party-filter-note notice info">
                <span class="grow">${esc(t('ui.outstanding.showing_only'))} <strong>${esc(this.partyFilter.name)}</strong></span>
                <button type="button" class="btn btn-sm" data-onclick="outstanding.clearPartyFilter()">${esc(t('ui.outstanding.show_all'))}</button>
                ${completeAll}
            </div>`);
    }

    static setAgingSort(by) {
        this.agingSort = by === 'age' ? 'age' : 'amount';
        this.renderDue();
    }

    static setPartiesOpen(open) {
        this.partiesOpen = !!open;
    }

    /**
     * A party's open bills on the current Outstanding filter, aged now.
     * @param {string} partyKey normalized name
     * @returns {{party: ?Object, kind: 'receivable'|'payable'}}
     */
    static findParty(partyKey) {
        const filter = this.dueFilter();
        const kind = filter === 'purchase' ? 'payable' : 'receivable';
        const bills = dueRows({
            purchases: AppState.purchaseHistory, retailSales: AppState.retailSalesHistory, wholesaleSales: AppState.salesHistory
        }, filter, { wholesale: this.seesWholesale() });
        const party = buildAging(bills).parties.find(p => p.key === String(partyKey ?? '')) || null;
        return { party, kind };
    }

    /** Shop details for messages/statements, when set in settings. */
    static shopDetails() {
        const s = AppState.settings || {};
        return { shopName: s.shopName || '', upiId: s.upiId || '' };
    }

    /**
     * Opens WhatsApp with a polite bilingual reminder of the party's open
     * bills (#77): straight to their chat when a phone is on their bills,
     * otherwise the share sheet / WhatsApp contact picker.
     */
    static async sendReminder(partyKey) {
        const { party } = this.findParty(partyKey);
        if (!party) {
            UIManager.showToast(t('msg.outstanding.nothing_due_from_party'));
            return false;
        }
        const text = buildReminderText(party, this.shopDetails());
        const phone = normalizePhone(party.phone);
        try {
            if (!phone && typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
                try {
                    await navigator.share({ text });
                    return true;
                } catch (e) {
                    if (e && e.name === 'AbortError') return false;
                    // Share sheet unavailable: fall back to WhatsApp
                }
            }
            openExternal(whatsAppReminderUrl(text, phone));
            return true;
        } catch (error) {
            console.error('Could not open WhatsApp:', error);
            UIManager.showToast(t('msg.common.could_not_open_whatsapp'));
            return false;
        }
    }

    /** Read-only statement of the party's open bills, printed or shown as an image (#77). */
    static async printStatement(partyKey) {
        const { party, kind } = this.findParty(partyKey);
        if (!party) {
            UIManager.showToast(t('msg.outstanding.nothing_due_party'));
            return false;
        }
        const statement = buildStatement(party, { kind, shopName: this.shopDetails().shopName });
        return PrinterService.printStatement(statement);
    }

    /**
     * Ids of a bill's cash / online inputs. Wholesale rows get their own (#125): the
     * Wholesale page lists the same bills with `payment_<id>`.
     */
    static paymentInputIds(id, type) {
        return type === 'wholesale'
            ? { cash: `duePayment_${id}`, online: `duePaymentOnline_${id}` }
            : { cash: `payment_${id}`, online: `paymentOnline_${id}` };
    }

    static async recordPayment(transactionId, transactionType) {
        // Cash and online parts (#107): only the cash part reaches the drawer
        const ids = this.paymentInputIds(transactionId, transactionType);
        const cash = Number(document.getElementById(ids.cash)?.value) || 0;
        const online = Number(document.getElementById(ids.online)?.value) || 0;
        const ok = await this.recordDuePayment({ billType: transactionType, billId: transactionId, cash, online });
        if (ok) {
            // The row may have been redrawn meanwhile: clear the inputs shown now
            const paymentInput = document.getElementById(ids.cash);
            const onlineInput = document.getElementById(ids.online);
            if (paymentInput) paymentInput.value = '';
            if (onlineInput) onlineInput.value = '';
        }
    }

    /** Bill of a type ('purchase' | 'retail' | 'wholesale') from AppState. */
    static findBill(billType, billId) {
        const list = billType === 'purchase' ? AppState.purchaseHistory
            : billType === 'retail' ? AppState.retailSalesHistory
                : AppState.salesHistory;
        return (list || []).find(b => String(b.id) === String(billId)) || null;
    }

    /**
     * The one way to record a due payment (#98), used by Outstanding and the
     * Cash tab: reduces the bill's due (payment.due + payments[])
     * and, when a cash session is open today, adds the payment to it as a
     * drawer leg — all in one transaction, with its audit entry (D-3). The payment's id
     * belongs to services/payment-intents.js (same bill, amounts and action = same id until
     * it is known to be recorded), so a retry after a lost answer is never recorded twice (D-1).
     * @param {Object} args
     * @param {'purchase'|'retail'|'wholesale'} args.billType
     * @param {string} args.billId
     * @param {number} args.cash Cash part
     * @param {number} [args.online=0] Online part
     * @param {string} [args.note]
     * @returns {Promise<boolean>} true when recorded
     */
    static async recordDuePayment(args) {
        if (Helpers.isBusy('due-payment')) return false;
        const landed = await this.landedBeforeSend(args);
        if (landed !== null) return landed;
        // One payment at a time: a double tap on Record saves one payment (#70)
        const ok = await Helpers.runExclusive('due-payment', RECORD_PAYMENT_BUTTONS, () => this._recordDuePayment(args));
        return ok === true;
    }

    /** Intent key of a due payment (services/payment-intents.js): action, bill, cash and online. */
    static dueIntentKey({ billType, cash, online = 0, clear = false }, bill) {
        return paymentIntentKey({ kind: clear ? 'clear' : 'pay', billType, billId: bill.id, cash, online });
    }

    /**
     * Before a payment is sent (outside the lock, it may ask): did an earlier try of the same
     * payment, whose answer was lost, land on this phone's copy of the bill? Within
     * PAYMENT_RETRY_WINDOW_MS of that try this is its retry: reported as already recorded, nothing
     * sent (D-1). Later it may be a new payment of the same amount: the user is asked.
     * @returns {Promise<?boolean>} null: send it; true / false: done (true = nothing left to record)
     */
    static async landedBeforeSend(args) {
        const bill = this.findBill(args.billType, args.billId);
        if (!bill) return null;
        const key = this.dueIntentKey(args, bill);
        const open = pendingPaymentIntent(key);
        const entry = open ? paymentEntryOf(bill, open.ids[0]) : null;
        if (!entry) return null;
        const total = formatAmount(Number(entry.amount) || 0, { exact: true });
        if (!isRetryOf(open)) {
            const again = await UIManager.showModal(
                t('msg.outstanding.payment_recorded_earlier', { total, time: formatDayTime(entry.at, { lang: getLang() }) }),
                t('ui.outstanding.record_again_title'), true, { confirmLabel: t('ui.confirm.record_again') });
            settlePaymentIntent(key);
            if (again) return null;
        } else {
            settlePaymentIntent(key);
        }
        UIManager.showToast(t('msg.outstanding.payment_already_recorded', { total }));
        this.refreshAfterPayment();
        return true;
    }

    static async _recordDuePayment({ billType, billId, cash, online = 0, note = '', clear = false }) {
        let run = null;
        let sent = null;
        try {
            const transaction = this.findBill(billType, billId);
            if (!transaction) {
                UIManager.showToast(t('msg.outstanding.error_transaction_not_found'));
                return false;
            }

            const key = this.dueIntentKey({ billType, cash, online, clear }, transaction);

            const outstanding = readPayment(transaction).due;
            const split = validateDuePayment(cash, online, outstanding, PAYMENT_TOLERANCE);
            if (!split.ok) {
                UIManager.showToast(split.error === 'exceeds-due'
                    ? t('msg.common.payment_amount_exceeds_outstanding_amount')
                    : t('msg.common.enter_valid_payment_amount'));
                return false;
            }

            if (typeof navigator !== 'undefined' && navigator.onLine === false) {
                UIManager.showToast(t('msg.common.internet_required_record_payment'));
                return false;
            }

            const entry = {
                id: paymentIntentIds(key, [transaction.id])[0],
                amount: split.total,
                date: Helpers.getCurrentDateTime(),
                recordedBy: AppState.userName || (AppState.currentUser ? AppState.currentUser.email : 'Unknown')
            };
            if (note) entry.note = note;

            // Server-side read-modify-write so concurrent payments from two devices can't overwrite each other
            if (clear) entry.settlesDue = true;
            run = tip.start('PaymentRecord', { flags: { billType, clear: !!clear, split: split.cash > 0 && split.online > 0 } });
            this.lastPaymentTip = null;
            sent = { key, billType, billId: transaction.id, entryId: entry.id, total: split.total, dueBefore: outstanding, clear, cash: split.cash, online: split.online };
            const audit = this.paymentAudit(transaction, billType, split);
            const written = await this.applyPaymentTransaction(billType, transaction, { cash: split.cash, online: split.online }, entry, { clear, audit });
            settlePaymentIntent(key);
            Object.assign(transaction, written);
            this.notifyPayment(sent, transaction);
            track('payment.record');
            try {
                const info = this.lastPaymentTip || {};
                run.complete(paymentRecordProps(info.fresh || null, written, info));
            } catch (_) { /* TIP never breaks a payment */ }

            this.refreshAfterPayment();
            UIManager.showToast(this.recordedText(sent));
            UIManager.hapticFeedback('light');
            return true;
        } catch (error) {
            console.error('Error recording payment:', error);
            try {
                const outcome = paymentErrorOutcome(error, OutstandingManager.isOfflineError(error));
                if (run && outcome === 'fail') run.completeAndFail('tx_error', { code: String(error?.code || 'unknown').slice(0, 40) });
                else run?.discard();
            } catch (_) { /* TIP never breaks a payment */ }
            if (error && error.code === 'exceeds-due') {
                UIManager.showToast(t('msg.common.payment_amount_exceeds_outstanding_amount_2', { due: formatAmount(error.due, { exact: true }) }));
                this.renderDue();
                return false;
            }
            if (!sent) {
                UIManager.showToast(OutstandingManager.isOfflineError(error) ? t('msg.common.internet_required_record_payment') : await this.paymentRefusedText(error));
                return false;
            }
            return this.afterPaymentFailure(error, sent);
        }
    }

    /** "Payment recorded" / "due cleared" text of a recorded payment. */
    static recordedText(sent) {
        const total = formatAmount(sent.total, { exact: true });
        if (!sent.clear) return t('msg.outstanding.payment_recorded', { total });
        return t(sent.online > 0 ? 'msg.outstanding.due_cleared_online' : 'msg.outstanding.due_cleared_cash', { total });
    }

    /**
     * The audit entry written in the payment's own transaction (D-3): id from the payment id.
     * @returns {{action: string, details: Object}}
     */
    static paymentAudit(bill, billType, split) {
        return {
            action: AuditService.ACTIONS.UPDATE_PAYMENT,
            details: {
                billNumber: bill.billNumber || 'N/A',
                paymentAmount: split.total,
                cash: split.cash,
                online: split.online,
                transactionType: billType,
                customer: bill.customerName || bill.customer || bill.supplier || 'N/A'
            }
        };
    }

    /** Copies a bill's payment fields as read on the server onto this phone's copy. */
    static takeServerPayment(billType, billId, server) {
        const local = this.findBill(billType, billId);
        if (!local || !server) return;
        ['payment', 'payments', 'openDue', 'paidAt', 'cleared', 'clearedAt', 'clearedBy', 'clearedByName']
            .forEach(k => { if (Object.prototype.hasOwnProperty.call(server, k)) local[k] = server[k]; });
    }

    /**
     * A sent payment failed. A refusal is told in plain words (D-2: another phone's payment came
     * first, so the due is shown again from the server); any other error may hide a commit whose
     * answer was lost, so the bill is checked (this phone's copy, then the server) and the user
     * is told whether it was recorded, never just "try again" (D-1).
     * @param {*} error
     * @param {{key: string, billType: string, billId: string, entryId: string, total: number, dueBefore: number}} sent
     * @returns {Promise<boolean>} true when the payment turned out to be recorded
     */
    static async afterPaymentFailure(error, sent) {
        const collKey = COLLECTION_BY_TYPE[sent.billType] || 'wholesaleSales';
        const total = formatAmount(sent.total, { exact: true });
        if (error?.code === 'voided' || error?.code === 'not-found' || error?.code === 'invalid-argument') {
            UIManager.showToast(error.code === 'not-found' ? t('msg.outstanding.error_transaction_not_found') : await this.paymentRefusedText(error));
            return false;
        }
        if (error?.code === 'permission-denied') {
            if (await refusedForClock(error)) {
                UIManager.showToast(t('msg.common.phone_clock_wrong_payment'));
                return false;
            }
            const server = await readBillFromServer(collKey, sent.billId);
            if (server && paymentEntryOf(server, sent.entryId)) return this.paymentFoundRecorded(sent, server);
            if (server) {
                this.takeServerPayment(sent.billType, sent.billId, server);
                this.refreshAfterPayment();
            }
            UIManager.showToast(server && round2(readPayment(server).due) !== round2(sent.dueBefore)
                ? t('msg.outstanding.payment_changed_elsewhere', { total, due: formatAmount(outstandingDue(server), { exact: true }) })
                : t('msg.outstanding.payment_refused'));
            return false;
        }
        if (!paymentOutcomeUnknown(error)) {
            UIManager.showToast(await this.paymentRefusedText(error));
            return false;
        }
        UIManager.showToast(t('msg.outstanding.payment_checking'));
        if (paymentEntryOf(this.findBill(sent.billType, sent.billId), sent.entryId)) return this.paymentFoundRecorded(sent, null);
        const server = await readBillFromServer(collKey, sent.billId);
        if (server && paymentEntryOf(server, sent.entryId)) return this.paymentFoundRecorded(sent, server);
        if (server === null) {
            UIManager.showToast(t('msg.outstanding.payment_unconfirmed', { total }));
            return false;
        }
        if (server) {
            this.takeServerPayment(sent.billType, sent.billId, server);
            this.refreshAfterPayment();
        }
        UIManager.showToast(t('msg.outstanding.payment_not_saved', { total }));
        return false;
    }

    /**
     * Dues changes (D-115): tells the owners (never the doer) about a due change, in the background.
     * @param {Object} change - repos/notifications.js notifyDueChange
     */
    static notifyDue(change) {
        try {
            const sent = FirebaseService.notifyDueChange?.(change);
            if (sent && typeof sent.catch === 'function') sent.catch(e => console.warn('Dues change notification failed:', e?.message || e));
        } catch (e) {
            console.warn('Dues change notification failed:', e?.message || e);
        }
    }

    /** 'cash' | 'online' | 'split' of the cash and online parts of a payment. */
    static methodOf(cash, online) {
        if (cash > 0 && online > 0) return 'split';
        return cash > 0 ? 'cash' : 'online';
    }

    /** A bill's payment or cash / online clear (recorded): its Dues change, with what is still due. */
    static notifyPayment(sent, bill) {
        this.notifyDue({
            eventId: `due-${sent.entryId}`,
            action: sent.clear ? 'cleared' : 'paid',
            kind: COLLECTION_BY_TYPE[sent.billType] || 'wholesaleSales',
            party: bill.customerName,
            amount: sent.total,
            left: readPayment(bill).due,
            method: this.methodOf(sent.cash, sent.online),
            billId: String(bill.id),
            billNo: bill.billNumber || ''
        });
    }

    /** The payment whose answer was lost is on the bill: recorded once (with its audit entry). */
    static paymentFoundRecorded(sent, server) {
        settlePaymentIntent(sent.key);
        if (server) this.takeServerPayment(sent.billType, sent.billId, server);
        const bill = this.findBill(sent.billType, sent.billId);
        if (bill) this.notifyPayment(sent, bill);
        this.refreshAfterPayment();
        UIManager.showToast(this.recordedText(sent));
        UIManager.hapticFeedback('light');
        return true;
    }

    /**
     * Toast text for a payment or write-off the server refused. The rules refuse an
     * entry whose time is 10 minutes or more off the server's (#184): a phone with a
     * wrong clock is told so instead of a bare permission error. Never the raw error text (D-2).
     * @param {*} error
     * @returns {Promise<string>}
     */
    static async paymentRefusedText(error) {
        if (error?.code === 'voided') return t('msg.void.bill_was_voided');
        if (await refusedForClock(error)) return t('msg.common.phone_clock_wrong_payment');
        return t('msg.outstanding.payment_refused');
    }

    /** Re-render every screen that shows dues or today's money. */
    static refreshAfterPayment() {
        this.renderDue();
        const app = typeof window !== 'undefined' ? window.app : null;
        try {
            app?.wholesaleSales?.renderHistory?.();
            if (document.getElementById('todayTotalIn')) app?.day?.loadTodayData?.();
            if (CashManagementManager.todaySession) {
                CashManagementManager.calculateTodayTransactions()
                    .then(() => CashManagementManager.updateUI())
                    .catch(e => console.error('Cash refresh after payment failed:', e));
            }
        } catch (e) {
            console.error('Refresh after payment failed:', e);
        }
    }

    static isOfflineError(error) {
        if (!error) return false;
        if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
        const msg = String(error.message || '').toLowerCase();
        return error.code === 'unavailable' || msg.includes('offline') || msg.includes('network');
    }

    /**
     * Today's open cash session, if any (one small query when the Cash tab
     * hasn't loaded it). Failures just mean "no drawer leg".
     * @returns {Promise<?string>} session id
     */
    static async findOpenSessionId() {
        const today = todayLocalISO();
        const local = CashManagementManager.todaySession;
        if (local && local.date === today) return local.signedOut ? null : String(local.id);
        try {
            const sessions = await FirebaseService.loadCashSessionsForDate(today);
            const open = sessions.find(s => !s.signedOut);
            return open ? String(open.id) : null;
        } catch (e) {
            console.warn('Could not look up today\'s cash session:', e?.message || e);
            return null;
        }
    }

    /**
     * Record a payment against a bill inside a Firestore transaction.
     * Re-reads the bill from the server, recomputes due from the fresh doc and
     * writes only payment fields (payment.*, payments[]). When today's cash session is open, the same payment (same id)
     * is added to its duePayments in the same transaction.
     * @param {string} transactionType 'purchase' | 'retail' | 'wholesale'
     * @param {Object} bill
     * @param {number|{cash: number, online: number}} amount A number = all cash
     * @param {Object} entry payments[] entry (amount/date/recordedBy…)
     * @param {{clear?: boolean, audit?: ?{action: string, details: Object}}} [opts] `audit`: an
     *   audit entry created in the same transaction as the payment (id `pay_<entry id>`, D-3)
     * @returns {Promise<Object>} The bill fields written (for patching local state)
     */
    static async applyPaymentTransaction(transactionType, bill, amount, entry, { clear = false, audit = null } = {}) {
        const parts = typeof amount === 'number' ? { cash: amount, online: 0 } : amount;
        const cash = round2(parts.cash || 0);
        const online = round2(parts.online || 0);
        const total = round2(cash + online);
        const at = Date.now();
        const fullEntry = {
            ...entry,
            id: entry.id || Helpers.generateId(),
            amount: total,
            cash,
            online,
            at,
            recordedById: AppState.currentUser ? AppState.currentUser.uid : 'unknown'
        };

        const sessionId = await this.findOpenSessionId();
        const today = todayLocalISO();
        let legWritten = null;
        let tipInfo = null;

        // Re-read on the server: bill (and today's session) in one transaction; the
        // fields below are computed from that fresh data (the transaction may retry).
        const collKey = COLLECTION_BY_TYPE[transactionType] || 'wholesaleSales';
        const written = await updateBillInTransaction(collKey, bill.id, sessionId, (fresh, openSession) => {
            legWritten = null;
            tipInfo = null;
            if (!isActiveBill(fresh)) throw Object.assign(new Error('This bill was voided'), { code: 'voided' });
            const pay = readPayment(fresh);
            const entries = Array.isArray(fresh.payments) ? fresh.payments : [];
            tipInfo = { fresh, sessionOpen: !!(openSession && !openSession.signedOut && openSession.date === today), retried: false };

            // A retry of a payment that already reached the server: nothing to add (#70)
            if (entry?.id && entries.some(p => p && p.id === entry.id)) {
                tipInfo.retried = true;
                // The stored payment state as it is, for this phone's copy (nothing is written)
                const current = { payment: fresh.payment, payments: entries, openDue: fresh.openDue };
                return { result: current };
            }

            if (total > pay.due + PAYMENT_TOLERANCE) {
                const err = new Error('Payment amount exceeds outstanding amount');
                err.code = 'exceeds-due';
                err.due = pay.due;
                throw err;
            }

            // Phones keep loading an older bill paid inside their history window (#163): paidAt.
            const { update, due: newDue } = duePaymentUpdate(fresh, { cash, online }, fullEntry, PAYMENT_TOLERANCE);
            // "Mark as cleared" with cash/online: the payment settles the whole due
            if (clear && newDue === 0) Object.assign(update, this.clearedFields());
            update.openDue = FirebaseService.billHasOpenDue(collKey, { ...fresh, ...update });
            update.clientVersion = FirebaseService.CLIENT_VERSION;
            const auditDoc = audit ? { id: `pay_${fullEntry.id}`, data: AuditService.entry(audit.action, audit.details) } : null;

            if (openSession && !openSession.signedOut && openSession.date === today) {
                const leg = {
                    id: fullEntry.id,
                    billId: String(fresh.id ?? bill.id),
                    billType: transactionType,
                    billNumber: fresh.billNumber || bill.billNumber || '',
                    type: directionFor(transactionType),
                    customer: fresh.customerName || bill.customerName || 'N/A',
                    amount: total,
                    cash,
                    online,
                    // Older app versions count only method 'cash' legs (by amount)
                    method: cash > 0 && online > 0 ? 'split' : (cash > 0 ? 'cash' : 'online'),
                    notes: entry.note || '',
                    timestamp: new Date(at).toISOString(),
                    recordedBy: fullEntry.recordedBy || 'Unknown'
                };
                legWritten = leg;
                const duePayments = [...(Array.isArray(openSession.duePayments) ? openSession.duePayments : []), leg];
                return { bill: update, session: { duePayments }, result: update, audit: auditDoc };
            }
            return { bill: update, result: update, audit: auditDoc };
        });

        const local = CashManagementManager.todaySession;
        if (legWritten && local && String(local.id) === sessionId) {
            local.duePayments = [...(local.duePayments || []).filter(l => l.id !== legWritten.id), legWritten];
        }
        this.lastPaymentTip = tipInfo ? { ...tipInfo, legWritten: !!legWritten } : null;
        return written;
    }

    /**
     * "Mark as cleared" (#104) on one bill: the Receive or clear sheet (D-109, D-110) open on Clear due —
     * received in cash, received online, or (sales) written off as a loss. Never zeroes a due silently.
     * @param {string} transactionId
     * @param {'purchase'|'retail'|'wholesale'} transactionType
     * @returns {Promise<boolean>} true when the bill was cleared
     */
    static async markAsCleared(transactionId, transactionType) {
        return this.clearBill(transactionId, transactionType, 'clear');
    }

    /**
     * A bill card's "Receive or clear" (D-109, D-110): the one sheet for this bill, open on `choice`.
     * @param {string} transactionId
     * @param {'purchase'|'retail'|'wholesale'} transactionType
     * @param {'receive'|'clear'} [choice]
     * @param {?string} [method] - Clear due's choice picked at first ('writeOff' for Write off)
     * @returns {Promise<boolean>} true when something was recorded
     */
    static async clearBill(transactionId, transactionType, choice = 'receive', method = null) {
        if (Helpers.isBusy('due-payment')) return false;
        const transaction = this.findBill(transactionType, transactionId);
        if (!transaction) {
            UIManager.showToast(t('msg.outstanding.error_transaction_not_found'));
            return false;
        }
        const due = readPayment(transaction).due;
        if (due <= PAYMENT_TOLERANCE) {
            UIManager.showToast(t('msg.outstanding.nothing_due_on_bill'));
            return false;
        }
        const isPayable = transactionType === 'purchase';
        // The bill's total and what was paid, as its row on Dues works them out (BILL-DUE)
        const row = dueRows({
            purchases: AppState.purchaseHistory, retailSales: AppState.retailSalesHistory, wholesaleSales: AppState.salesHistory
        }, transactionType).find(r => String(r.id) === String(transaction.id));
        return this.openClearSheet({
            kind: 'bill',
            isPayable,
            billType: transactionType,
            name: String(transaction.customerName || '').trim(),
            bill: transaction,
            billTotal: row ? row.totalAmount : null,
            billPaid: row ? row.paidAmount : null,
            total: due,
            payBills: [{ bill: transaction, due }],
            payAll: 1,
            offBills: isPayable ? [] : [{ billType: transactionType, bill: transaction, due }]
        }, choice, method);
    }

    /**
     * A party row's "Receive or clear" (D-109): the one sheet for all of this person's dues in the list shown.
     * @param {string} partyKey
     * @param {string} [billType] - the one kind of bill they have here; '' when retail and wholesale (receive / clear
     *   then ask to pick a list; Write off takes both)
     */
    static clearParty(partyKey, billType = '') {
        return this.receiveFromParty(partyKey, billType || null);
    }

    /**
     * The Receive or clear sheet's tabs (D-110): Record payment | Clear due, for a bill or a person, for every role that
     * may record a payment (U-20; D-115: the owners hear of each change).
     */
    static clearChoices() {
        return ['receive', 'clear'];
    }

    /** Σ of the dues a write-off of this sheet takes off (DUE-WRITEOFF-ALL). */
    static writeOffTotal(scope) {
        return sumMoney(scope.offBills, x => x.due);
    }

    /** Σ of the dues Clear due settles in cash or online (one list's, DUE-ALL). */
    static clearTotal(scope) {
        return sumMoney(scope.payBills, x => x.due);
    }

    /** Clear due's choice picked in the sheet ('cash' | 'online' | 'writeOff', '' for none). */
    static clearMethodPicked() {
        return document.querySelector('input[name="clearMethod"]:checked')?.value || '';
    }

    /** The sheet's confirm button: Record payment, "Clear ₹X", or a red "Write off ₹X". */
    static clearConfirm(scope, choice, method = '') {
        if (choice !== 'clear') return { confirmLabel: t('ui.confirm.record_payment'), danger: false };
        if (method === 'writeOff') {
            return { confirmLabel: t('ui.outstanding.write_off_confirm', { amount: formatRupees(this.writeOffTotal(scope), { exact: true }) }), danger: true };
        }
        const amount = scope.billType ? this.clearTotal(scope) : scope.total;
        return { confirmLabel: t('ui.outstanding.clear_confirm', { amount: formatRupees(amount, { exact: true }) }), danger: false };
    }

    /**
     * The one "Receive or clear" sheet (D-109, two tabs since D-110) for a bill or a person: **Record payment** (part or
     * all; Pay wording on Purchases) | **Clear due** (the whole due: received in cash, received online or, on sales, not
     * received: written off as a loss). Each saves exactly as before: a bill's payment as Record (recordDuePayment), a
     * person's as the party payment (DUE-FIFO, one transaction), a cash / online clear as Mark as cleared (a person's in one
     * transaction, settleAllDues), a write-off as Write off (writeOffFields), a person's all at once (writeOffBills).
     * @param {{kind: 'bill'|'party', isPayable: boolean, billType: ?string, name: string, bill?: Object, total: number,
     *   payBills: Array<{bill: Object, due: number}>, payAll: number, offBills: Array<{billType: string, bill: Object, due: number}>}} scope
     *   `billType` null: a person with retail and wholesale dues (Record payment and a cash / online clear need one list)
     * @param {'receive'|'clear'} choice - the tab it opens on
     * @param {?string} [method] - Clear due's choice picked at first
     * @returns {Promise<boolean>} true when something was recorded
     */
    static async openClearSheet(scope, choice, method = null) {
        const choices = this.clearChoices(scope);
        const pick = choices.includes(choice) ? choice : choices[0];
        this.partyPay = { dues: scope.payBills.map(x => x.due) };
        const sheet = { scope, choice: pick };
        this.clearSheet = sheet;
        const preset = pick === 'clear' && method && this.clearMethods(scope).includes(method) ? method : '';
        const confirm = this.clearConfirm(scope, pick, preset);
        const ok = await UIManager.showModalWithHtml(this.clearSheetHtml(scope, pick, preset),
            t(scope.isPayable ? 'ui.outstanding.pay_or_clear' : 'ui.outstanding.receive_or_clear'), true,
            { confirmLabel: confirm.confirmLabel, danger: confirm.danger, validate: () => this.clearSheetValidate(sheet) });
        if (this.clearSheet === sheet) this.clearSheet = null;
        if (!ok) return false;
        return this.submitClearSheet(scope, sheet.choice);
    }

    /** Clear due's choices: cash and online (one list's dues), and on sales the write-off. */
    static clearMethods(scope) {
        return [...(scope.billType ? ['cash', 'online'] : []), ...(!scope.isPayable && scope.offBills.length ? ['writeOff'] : [])];
    }

    /** Tap on a tab of the sheet: its part shows and the confirm button says what it will do. */
    static setClearChoice(choice) {
        const sheet = this.clearSheet;
        if (!sheet || !this.clearChoices(sheet.scope).includes(choice)) return;
        sheet.choice = choice;
        document.querySelectorAll('[data-clear-choice]').forEach(b => b.setAttribute('aria-pressed', String(b.getAttribute('data-clear-choice') === choice)));
        document.querySelectorAll('[data-clear-panel]').forEach(p => { p.hidden = p.getAttribute('data-clear-panel') !== choice; });
        UIManager.setModalConfirm(this.clearConfirm(sheet.scope, choice, this.clearMethodPicked()));
    }

    /** Clear due: a choice picked; the reason shows only for the write-off; the button says the amount. */
    static clearMethodChanged() {
        this.clearFieldError('clearMethodError');
        const method = this.clearMethodPicked();
        const box = document.getElementById('writeOffReasonField');
        if (box) box.hidden = method !== 'writeOff';
        const sheet = this.clearSheet;
        if (sheet) UIManager.setModalConfirm(this.clearConfirm(sheet.scope, 'clear', method));
    }

    /** On confirm: the shown choice's fields are checked; what is wrong is said under its field and the sheet stays open. */
    static clearSheetValidate(sheet = this.clearSheet) {
        if (!sheet) return true;
        if (sheet.choice === 'clear') return this.markClearedValidate();
        if (!sheet.scope.billType) return false;
        return sheet.scope.kind === 'bill' ? this.billPayValidate(sheet.scope) : this.partyPayValidate();
    }

    /**
     * One bill's Receive payment: the cash and online parts of the amount typed, as its Record saved them
     * (the cash typed for a part cash, part online; the rest online). `error`: the cash is more than the amount.
     * @returns {{method: string, cash: number, online: number, error?: string}}
     */
    static billPayParts() {
        const amount = Number(document.getElementById('ppAmount')?.value) || 0;
        const method = document.querySelector('input[name="partyPayMethod"]:checked')?.value || '';
        if (method === 'split') {
            const cash = splitCash(document.getElementById('ppCash')?.value ?? '', amount, PAYMENT_TOLERANCE);
            return cash === null ? { method, cash: 0, online: 0, error: 'cash-too-much' } : { method, cash, online: onlineRest(amount, cash) };
        }
        return { method, cash: method === 'cash' ? amount : 0, online: method === 'online' ? amount : 0 };
    }

    /** One bill's Receive payment, checked as its Record checks it (validateDuePayment): said under its field. */
    static billPayValidate(scope) {
        const show = (id, text, input) => {
            const el = document.getElementById(id);
            if (el) { el.textContent = text || ''; el.hidden = !text; }
            const field = input && document.getElementById(input);
            if (field) {
                if (text) field.setAttribute('aria-invalid', 'true');
                else field.removeAttribute('aria-invalid');
            }
        };
        const typed = Number(document.getElementById('ppAmount')?.value) || 0;
        const parts = this.billPayParts();
        const check = parts.method && !parts.error ? validateDuePayment(parts.cash, parts.online, scope.payBills[0].due, PAYMENT_TOLERANCE) : null;
        const amountText = !(typed > 0) ? t('ui.outstanding.party_pay_enter')
            : check && !check.ok ? t(check.error === 'exceeds-due' ? 'msg.common.payment_amount_exceeds_outstanding_amount' : 'msg.common.enter_valid_payment_amount') : '';
        const methodText = amountText ? '' : !parts.method ? t('msg.outstanding.choose_how_due_was_settled')
            : parts.error ? t('msg.outstanding.party_pay_cash_too_much') : '';
        show('ppAmountError', amountText, 'ppAmount');
        show('ppMethodError', methodText, parts.method === 'split' ? 'ppCash' : null);
        if (amountText) document.getElementById('ppAmount')?.focus();
        return !amountText && !methodText;
    }

    /** Write off: the reason may be left empty (the default is kept), but not 1–2 letters (as before). */
    static writeOffValidate() {
        const reason = (document.getElementById('writeOffReason')?.value || '').trim();
        const text = reason && reason.length < 3 ? t('msg.outstanding.write_reason_write_off') : '';
        const el = document.getElementById('writeOffReasonError');
        if (el) { el.textContent = text; el.hidden = !text; }
        const field = document.getElementById('writeOffReason');
        if (field) {
            if (text) { field.setAttribute('aria-invalid', 'true'); field.focus?.(); } else field.removeAttribute('aria-invalid');
        }
        return !text;
    }

    /** The sheet: who and how much at the top, the two tabs, then the chosen one's fields. @private */
    static clearSheetHtml(scope, pick, method = '') {
        const esc = (v) => Helpers.escapeHtml(String(v ?? ''));
        const isPay = scope.isPayable;
        const label = { receive: 'ui.outstanding.choice_record', clear: 'ui.outstanding.choice_clear_due' };
        const choices = this.clearChoices(scope).map(c => `<button type="button" data-clear-choice="${esc(c)}" aria-pressed="${c === pick}" data-onclick="outstanding.setClearChoice('${esc(c)}')">${esc(t(label[c]))}</button>`).join('');
        const billLabel = (b) => (isAddedDue(b) ? t(addedDueDirection(b) === 'weOwe' ? 'ui.dues_add.chip_we_owe' : 'ui.dues_add.chip_they_owe')
            : isOpeningBalance(b) ? t('ui.history.old_app_chip')
                : t('ui.outstanding.bill_no', { billNumber: b.billNumber || String(b.id).slice(0, 8) }));
        const sums = scope.billTotal === null || scope.billTotal === undefined ? ''
            : `${esc(t(isPay ? 'ui.outstanding.total_payable' : 'ui.outstanding.total_receivable'))} ${moneyHtml(scope.billTotal)} · ${esc(t(isPay ? 'ui.outstanding.paid' : 'ui.outstanding.received'))} ${moneyHtml(scope.billPaid)} · `;
        const head = scope.kind === 'bill'
            ? `<div>${esc(billLabel(scope.bill))}${scope.name ? ` — <strong>${esc(scope.name)}</strong>` : ''}</div>
                <div class="row-meta">${sums}${esc(t('ui.outstanding.outstanding_label'))} <strong>${moneyHtml(scope.total, { exact: true })}</strong></div>`
            : `<div><strong>${esc(scope.name)}</strong></div>
                <div class="row-meta">${esc(t('ui.outstanding.party_due_total'))} <strong>${moneyHtml(scope.total, { exact: true })}</strong></div>`;
        const panel = (name, body) => `<div class="due-clear-part" data-clear-panel="${name}"${name === pick ? '' : ' hidden'}>${body}</div>`;
        const pickList = `<p class="notice info">${esc(t('ui.outstanding.party_pay_pick_list'))}</p>`;
        const oldest = scope.payBills.length < scope.payAll ? `<div class="due-dlg-note">${esc(tn('ui.outstanding.party_pay_oldest', scope.payBills.length, { all: scope.payAll }))}</div>` : '';
        return `
            <div class="due-dlg due-clear">
                <div class="due-clear-head">${head}</div>
                ${this.clearChoices(scope).length > 1 ? `<div class="seg due-clear-choices" role="group" aria-label="${esc(t('ui.outstanding.clear_choice'))}">${choices}</div>` : ''}
                ${panel('receive', scope.billType ? this.receivePanelHtml(scope, oldest) : pickList)}
                ${this.clearChoices(scope).includes('clear') ? panel('clear', `${scope.billType ? oldest : pickList}${this.clearPanelHtml(scope, billLabel, method)}`) : ''}
            </div>`;
    }

    /** Receive payment / Pay: amount, Full, how, and the oldest-first split over the bills (one bill: no table). @private */
    static receivePanelHtml(scope, oldest) {
        const esc = (v) => Helpers.escapeHtml(String(v ?? ''));
        const chosen = scope.payBills;
        const one = scope.kind === 'bill';
        const rows = chosen.map((x, i) => `<tr>
                <td>${esc(Helpers.formatDate(billDateOf(x.bill) || x.bill.date))}<br><small class="due-pp-billno">${esc(x.bill.billNumber || String(x.bill.id))}</small></td>
                <td class="num">${moneyHtml(x.due, { decimals: hasPaise(x.due) ? 2 : 0 })}</td>
                <td class="num"><input type="text" class="input due-pp-part" inputmode="decimal" autocomplete="off" enterkeyhint="next" id="ppPart-${i}" data-party-part
                    data-oninput="outstanding.partyPaySum()" aria-label="${esc(t('ui.outstanding.party_pay_part', { bill: x.bill.billNumber || '' }))}"></td></tr>`).join('');
        const isPay = scope.isPayable;
        const full = sumMoney(chosen, x => x.due);
        const quick = (what, key, amount) => `<button type="button" class="chip" data-onclick="outstanding.partyPayQuick('${esc(what)}')">${esc(t(key, { amount: paiseText(amount) }))}</button>`;
        return `
                ${one ? '' : `<div>${esc(tn('ui.outstanding.party_pay_summary', chosen.length, { total: paiseText(full) }))}</div>`}
                ${oldest}
                <div class="field">
                    <label for="ppAmount">${esc(t(isPay ? 'ui.outstanding.party_pay_amount_paid' : 'ui.outstanding.party_pay_amount_received'))}</label>
                    <input type="text" class="input" inputmode="decimal" autocomplete="off" enterkeyhint="next" id="ppAmount" required aria-describedby="ppAmountError" data-oninput="outstanding.partyPayFill()">
                    <div class="field-error" id="ppAmountError" role="alert" hidden></div>
                </div>
                <div class="chips due-pp-chips">${quick('full', 'ui.outstanding.party_pay_full', full)}${chosen.length > 1 ? quick('oldest', 'ui.outstanding.party_pay_oldest_bill', chosen[0].due) : ''}</div>
                <div class="due-dlg-head" id="ppHowLabel">${esc(t('ui.outstanding.party_pay_how'))}</div>
                <div role="radiogroup" aria-labelledby="ppHowLabel" data-onchange="outstanding.partyPaySplitShow()">
                    <label class="due-dlg-opt"><input type="radio" name="partyPayMethod" value="cash"> ${esc(t('ui.wholesale.complete_all_due_cash'))}</label>
                    <label class="due-dlg-opt"><input type="radio" name="partyPayMethod" value="online"> ${esc(t('ui.wholesale.complete_all_due_online'))}</label>
                    <label class="due-dlg-opt"><input type="radio" name="partyPayMethod" value="split"> ${esc(t('ui.outstanding.party_pay_split'))}</label>
                </div>
                <div class="field" id="ppCashField" hidden>
                    <label for="ppCash">${esc(t('ui.outstanding.party_pay_cash_part'))}</label>
                    <input type="text" class="input" inputmode="decimal" autocomplete="off" enterkeyhint="done" id="ppCash" aria-describedby="ppOnlineRest" data-oninput="outstanding.partyPaySum()">
                    <div class="row-meta" id="ppOnlineRest" role="status"></div>
                </div>
                <div class="field-error" id="ppMethodError" role="alert" hidden></div>
                <div${one ? ' hidden' : ''}>
                    <div class="due-dlg-note">${esc(t('ui.outstanding.party_pay_oldest_first'))}</div>
                    <table class="table due-pp-table">
                        <thead><tr><th>${esc(t('ui.outstanding.party_pay_col_bill'))}</th><th class="num">${esc(t('ui.outstanding.party_pay_col_due'))}</th><th class="num">${esc(t('ui.outstanding.party_pay_col_part'))}</th></tr></thead>
                        <tbody>${rows}</tbody>
                    </table>
                </div>
                <div id="ppSum" class="due-dlg-head" role="status"${one ? ' hidden' : ''}></div>`;
    }

    /**
     * Clear due (D-110): the whole due settled in one go — received (paid) in cash, received online, or on sales "Not
     * received: write off as loss" with its reason (filled in, shown only for it). A person's dues are listed, folded.
     * @private
     */
    static clearPanelHtml(scope, billLabel, method = '') {
        const esc = (v) => Helpers.escapeHtml(String(v ?? ''));
        const isPurchase = scope.isPayable;
        const methods = this.clearMethods(scope);
        const due = formatAmount(this.clearTotal(scope), { exact: true });
        const off = formatRupees(this.writeOffTotal(scope), { exact: true });
        const radio = (value, text) => `<label><input type="radio" name="clearMethod" value="${esc(value)}"${method === value ? ' checked' : ''}> ${esc(text)}</label>`;
        const listed = scope.billType ? scope.payBills : scope.offBills;
        const list = scope.kind === 'bill' || !listed.length ? '' : `
                <details class="due-wo-more">
                    <summary>${esc(tn('ui.outstanding.write_off_list', listed.length))}</summary>
                    <table class="table due-pp-table"><tbody>${listed.map(x => `<tr><td>${esc(Helpers.formatDate(billDateOf(x.bill) || x.bill.date))}<br><small class="due-pp-billno">${esc(billLabel(x.bill))}</small></td>
                        <td class="num">${moneyHtml(x.due, { exact: true })}</td></tr>`).join('')}</tbody></table>
                </details>`;
        const n = scope.offBills.length;
        const writeOff = methods.includes('writeOff') ? `
                <div class="field" id="writeOffReasonField"${method === 'writeOff' ? '' : ' hidden'}>
                    <div class="due-dlg-note">${esc(scope.kind === 'bill' ? t('ui.outstanding.write_off_explain', { amount: off }) : tn('ui.outstanding.write_off_party_explain', n, { amount: off }))}</div>
                    <label for="writeOffReason">${esc(t('ui.outstanding.write_off_reason_optional'))}</label>
                    <textarea id="writeOffReason" class="input" rows="2" maxlength="300" aria-describedby="writeOffReasonError" data-oninput="outstanding.clearFieldError('writeOffReasonError', 'writeOffReason')">${esc(t('ui.outstanding.write_off_default_reason'))}</textarea>
                    <div class="field-error" id="writeOffReasonError" role="alert" hidden></div>
                </div>` : '';
        return `${list}
                <fieldset class="radio-rows" id="clearMethodSet" aria-describedby="clearMethodError" data-onchange="outstanding.clearMethodChanged()">
                    <legend>${esc(t('ui.outstanding.how_settled'))}</legend>
                    ${methods.includes('cash') ? radio('cash', t(isPurchase ? 'ui.outstanding.paid_in_cash' : 'ui.outstanding.received_in_cash', { amount: due })) : ''}
                    ${methods.includes('online') ? radio('online', t(isPurchase ? 'ui.outstanding.paid_online' : 'ui.outstanding.received_online', { amount: due })) : ''}
                    ${methods.includes('writeOff') ? radio('writeOff', t('ui.outstanding.clear_write_off', { amount: off })) : ''}
                </fieldset>
                <div class="field-error" id="clearMethodError" role="alert" hidden></div>${writeOff}`;
    }

    /** Saves the sheet's choice, each the way it was saved before (see openClearSheet). @private */
    static async submitClearSheet(scope, choice) {
        if (choice === 'clear') {
            if (!this.markClearedValidate()) return false;
            const method = this.clearMethodPicked();
            if (!this.clearMethods(scope).includes(method)) return false;
            if (method === 'writeOff') {
                const reason = (document.getElementById('writeOffReason')?.value || '').trim() || t('ui.outstanding.write_off_default_reason');
                return scope.kind === 'bill' ? this.confirmWriteOff(scope.billType, scope.bill, reason) : this.writeOffParty(scope.offBills, reason);
            }
            if (scope.kind === 'party') return this.clearPartyAs(scope, method);
            const due = scope.payBills[0].due;
            return this.recordDuePayment({
                billType: scope.billType,
                billId: scope.bill.id,
                cash: method === 'cash' ? due : 0,
                online: method === 'online' ? due : 0,
                clear: true
            });
        }
        if (!scope.billType) return false;
        return scope.kind === 'party' ? this.receiveOnParty(scope) : this.receiveOnBill(scope);
    }

    /** Receive payment on one bill: the amount and how, saved as the bill's Record (cash and online parts, recordDuePayment). @private */
    static async receiveOnBill(scope) {
        const parts = this.billPayParts();
        if (!parts.method) {
            UIManager.showToast(t('msg.outstanding.choose_how_due_was_settled'));
            return false;
        }
        if (parts.error) {
            UIManager.showToast(t('msg.outstanding.party_pay_cash_too_much'));
            return false;
        }
        return this.recordDuePayment({ billType: scope.billType, billId: scope.bill.id, cash: parts.cash, online: parts.online });
    }

    /**
     * Clear due for a person in cash or online: every listed due settled in ONE transaction, as Complete all due
     * (settleAllDues: each bill its own settling entry, marked cleared).
     * @private
     */
    static async clearPartyAs(scope, method) {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            UIManager.showToast(t('msg.common.internet_required_record_payment'));
            return false;
        }
        const ok = await Helpers.runExclusive('due-payment', `${RECORD_PAYMENT_BUTTONS}, [data-complete-all]`,
            () => this._clearParty(scope.billType, scope.name, scope.payBills, method));
        return ok === true;
    }

    /** Settling entry ids of a person's Mark as cleared, kept for the same person, method and bills until a definite result (#70). */
    static clearEntryIds(name, method, bills) {
        const key = [partyNameKey(name), method, ...bills.map(b => this.docIdOf(b))].join('|');
        if (this.pendingClear?.key !== key) this.pendingClear = { key, ids: bills.map(() => Helpers.generateId()) };
        return this.pendingClear.ids;
    }

    static async _clearParty(billType, name, chosen, method) {
        const bills = chosen.map(x => x.bill);
        const ids = this.clearEntryIds(name, method, bills);
        let result;
        try {
            result = await this.settleAllDues(billType, bills, method, chosen.map(x => x.due), ids, { name });
        } catch (error) {
            console.error('Mark as cleared for a party failed:', error);
            // A definite refusal forgets the ids; any other error may have reached the server: a retry reuses them
            if (['due-changed', 'voided', 'not-found', 'permission-denied', 'invalid-argument'].includes(error?.code)) this.pendingClear = null;
            if (this.isOfflineError(error)) UIManager.showToast(t('msg.common.internet_required_record_payment'));
            else if (error?.code === 'due-changed') UIManager.showToast(t('msg.wholesale.complete_all_due_changed'));
            else if (error?.code === 'not-found') UIManager.showToast(t('msg.outstanding.error_transaction_not_found'));
            else UIManager.showToast(await this.paymentRefusedText(error));
            this.refreshAfterPayment();
            return false;
        }
        this.pendingClear = null;
        const { settled, total } = result;
        settled.forEach(s => Object.assign(s.bill, s.fields));
        if (settled.length) {
            this.notifyDue({ eventId: `due-${ids[0]}`, action: 'cleared', kind: COLLECTION_BY_TYPE[billType] || 'wholesaleSales', party: name, amount: total, method, count: settled.length });
        }
        UIManager.showToast(settled.length ? tn('msg.outstanding.party_cleared', settled.length, { total: paiseText(total) }) : t('msg.wholesale.complete_all_due_already'));
        if (settled.length) UIManager.hapticFeedback('light');
        try {
            this.refreshAfterPayment();
        } catch (e) {
            console.warn('Redraw after Mark as cleared failed:', e);
        }
        return settled.length > 0;
    }

    /**
     * Write off a person's dues (D-109): each exactly as Write off (writeOffBills), all at once.
     * @param {Array<{billType: string, bill: Object, due: number}>} items
     * @param {string} reason
     * @returns {Promise<boolean>} true when every due was written off
     */
    static async writeOffParty(items, reason) {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            UIManager.showToast(t('msg.outstanding.internet_required_clear_due'));
            return false;
        }
        const ok = await Helpers.runExclusive('due-payment', RECORD_PAYMENT_BUTTONS, () => this._writeOffParty(items, reason));
        return ok === true;
    }

    static async _writeOffParty(items, reason) {
        const { written, total, error } = await this.writeOffBills(items, reason);
        if (written.length) this.notifyWriteOff(written, total);
        try {
            this.refreshAfterPayment();
        } catch (e) {
            console.warn('Redraw after write-off failed:', e);
        }
        if (!error) {
            UIManager.showToast(written.length ? tn('msg.outstanding.party_written_off', written.length, { total: paiseText(total) }) : t('msg.outstanding.nothing_due_party'));
            if (written.length) UIManager.hapticFeedback('light');
            return written.length > 0;
        }
        console.error('Writing off a party\'s dues failed:', error);
        // Each chunk is all or nothing and only open dues are written off: trying again never writes one off twice
        if (paymentOutcomeUnknown(error) && !this.isOfflineError(error)) {
            // The last chunk may have been saved without its answer: say so, never "the rest were not"
            UIManager.showToast(t('msg.outstanding.party_write_off_unconfirmed'));
        } else if (written.length) {
            UIManager.showToast(t('msg.outstanding.party_write_off_partial', { done: written.length, all: items.length, total: paiseText(total) }));
        } else if (error?.code === 'due-changed') {
            UIManager.showToast(t('msg.outstanding.party_write_off_changed'));
        } else if (error?.code === 'not-found') {
            UIManager.showToast(t('msg.outstanding.error_transaction_not_found'));
        } else if (this.isOfflineError(error)) {
            UIManager.showToast(t('msg.outstanding.internet_required_clear_due'));
        } else {
            UIManager.showToast(await this.paymentRefusedText(error));
        }
        return false;
    }

    /**
     * Clear due (F52): a missing choice, or a write-off reason of 1–2 letters, is said under its field, and the sheet
     * stays open. An empty write-off reason keeps the one filled in.
     * @returns {boolean} true when the answers can be saved
     */
    static markClearedValidate() {
        const method = this.clearMethodPicked();
        const text = method ? '' : t('msg.outstanding.choose_how_due_was_settled');
        const el = document.getElementById('clearMethodError');
        if (el) { el.textContent = text; el.hidden = !text; }
        if (text) {
            document.querySelector('input[name="clearMethod"]')?.focus();
            return false;
        }
        return method === 'writeOff' ? this.writeOffValidate() : true;
    }

    /** Hides a dialog field's error once it is answered. */
    static clearFieldError(errorId, inputId) {
        const el = document.getElementById(errorId);
        if (el) el.hidden = true;
        if (inputId) document.getElementById(inputId)?.removeAttribute('aria-invalid');
    }

    /**
     * "Write off as loss" (OD-13) on one bill: the Receive or clear sheet (D-109) open on Clear due with "Not received:
     * write off as loss" picked (D-110). A due to
     * receive that will never come is taken off with a reason as a write-off entry (applyWriteOffTransaction), never
     * by zeroing it; the reason is filled in ("Not paid for a long time") and kept when cleared. It counts as a bad
     * debt in Money (M5) and stays on the bill and in the customer's history. Not for purchases.
     * @param {string} transactionId
     * @param {'purchase'|'retail'|'wholesale'} transactionType
     * @returns {Promise<boolean>} true when written off
     */
    static async writeOffDue(transactionId, transactionType) {
        return this.clearBill(transactionId, transactionType, 'clear', 'writeOff');
    }

    /** Writes off a bill's remaining due once a reason is given (Mark as cleared or Write off). @private */
    static async confirmWriteOff(transactionType, transaction, reason) {
        if (reason.length < 3) {
            UIManager.showToast(t('msg.outstanding.write_reason_write_off'));
            return false;
        }
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            UIManager.showToast(t('msg.outstanding.internet_required_clear_due'));
            return false;
        }
        const ok = await Helpers.runExclusive('due-payment', RECORD_PAYMENT_BUTTONS, () => this._writeOff(transactionType, transaction, reason));
        return ok === true;
    }

    /** Written off (one bill or a person's dues at once): one Dues change for the owners. */
    static notifyWriteOff(written, total) {
        const first = written[0];
        const entries = Array.isArray(first?.fields?.payments) ? first.fields.payments : [];
        const id = entries.length ? entries[entries.length - 1]?.id : null;
        if (!id) return;
        const one = written.length === 1;
        this.notifyDue({
            eventId: `due-wo-${id}`,
            action: 'written_off',
            kind: COLLECTION_BY_TYPE[first.billType] || 'wholesaleSales',
            party: first.bill?.customerName,
            amount: total,
            count: written.length,
            ...(one ? { billId: String(first.bill?.id || ''), billNo: first.bill?.billNumber || '' } : {})
        });
    }

    static async _writeOff(transactionType, transaction, reason) {
        try {
            const written = await this.applyWriteOffTransaction(transactionType, transaction, reason);
            Object.assign(transaction, written);
            const entry = Array.isArray(written?.payments) ? written.payments[written.payments.length - 1] : null;
            if (entry?.kind === 'writeOff') this.notifyWriteOff([{ billType: transactionType, bill: transaction, amount: entry.amount, fields: written }], entry.amount);
            this.refreshAfterPayment();
            UIManager.hapticFeedback('light');
            UIManager.showToast(t('msg.outstanding.due_written_off'));
            return true;
        } catch (error) {
            console.error('Error writing off due:', error);
            UIManager.showToast(OutstandingManager.isOfflineError(error) ? t('msg.outstanding.internet_required_clear_due') : await this.paymentRefusedText(error));
            return false;
        }
    }

    /** Who/when fields for a cleared bill (all allowed bookkeeping fields in firestore.rules). */
    static clearedFields() {
        return {
            cleared: true,
            clearedAt: Helpers.getCurrentDateTime(),
            clearedBy: AppState.currentUser ? AppState.currentUser.uid : 'unknown',
            clearedByName: AppState.userName || (AppState.currentUser ? AppState.currentUser.email : 'Unknown')
        };
    }

    /**
     * "Complete all due" (#150): settles the whole due of every given bill in ONE
     * transaction (all or none), received in cash or online. Each bill gets its own
     * payments[] entry at the same time `at` (now; the rules allow ±10 min, #184), its
     * due goes to 0 and it is marked cleared, exactly as a single "Mark as cleared"
     * payment writes it. The due is re-read on the server: a bill paid meanwhile is
     * skipped, a part-paid one settles what is left. No cash-session legs: the
     * session takes one leg per write (rules), and the drawer counts the bill
     * entries (due-payments.js dueEvents).
     * @param {'purchase'|'retail'|'wholesale'} billType
     * @param {Object[]} bills - the bills (with `id`)
     * @param {'cash'|'online'} method
     * @param {number[]} [confirmed] - each bill's due the user confirmed: a higher due on the
     *   server (an edit meanwhile) aborts with code 'due-changed', so no more money is recorded
     * @param {string[]} [entryIds] - one payments[] id per bill, reused when the same settle is retried
     *   (#70): entries already on the server with these ids count as this settle's, written once
     * @param {{name?: string}} [opts] - `name`: the party, for the UPDATE_PAYMENT audit entry written by the
     *   same transaction (id `pay_<first entry id>`, D-3); none without it, or when nothing new is written
     * @returns {Promise<{settled: Array<{bill: Object, amount: number, fields: Object}>, total: number}>}
     */
    static async settleAllDues(billType, bills, method, confirmed = [], entryIds = null, { name = null } = {}) {
        const collKey = COLLECTION_BY_TYPE[billType] || 'wholesaleSales';
        const at = Date.now();
        const recordedBy = AppState.userName || (AppState.currentUser ? AppState.currentUser.email : 'Unknown');
        const recordedById = AppState.currentUser ? AppState.currentUser.uid : 'unknown';
        const ids = bills.map((_, i) => entryIds?.[i] || Helpers.generateId());
        const cleared = this.clearedFields();
        // The document id, not the id field: a legacy doc may carry a different one
        const docIds = bills.map(b => (FirebaseService.documentIdOf ? FirebaseService.documentIdOf(b) : String(b.id)));
        const result = await updateBillsInTransaction(collKey, docIds, (freshList) => {
            const updates = [];
            const settled = [];
            freshList.forEach((fresh, i) => {
                if (!isActiveBill(fresh)) throw Object.assign(new Error('This bill was voided'), { code: 'voided' });
                // This settle's entry is already there: a re-run or a retry after a commit whose answer was lost
                const mine = (Array.isArray(fresh.payments) ? fresh.payments : []).find(p => p && p.id === ids[i]);
                if (mine) {
                    updates.push(null);
                    settled.push({ index: i, amount: Number(mine.amount) || 0, fields: { ...fresh } });
                    return;
                }
                const part = settleDueUpdate(fresh, method, {
                    id: ids[i], at, date: Helpers.getCurrentDateTime(), recordedBy, recordedById, settlesDue: true, bulk: true
                }, PAYMENT_TOLERANCE, confirmed[i] ?? Infinity);
                if (part?.changed) throw Object.assign(new Error('A due changed'), { code: 'due-changed' });
                if (!part) {
                    updates.push(null);
                    return;
                }
                const update = { ...part.update, ...cleared };
                update.openDue = FirebaseService.billHasOpenDue(collKey, { ...fresh, ...update });
                update.clientVersion = FirebaseService.CLIENT_VERSION;
                updates.push(update);
                settled.push({ index: i, amount: part.amount, fields: update });
            });
            const written = settled.filter(s => updates[s.index]);
            const audit = name !== null && written.length ? {
                id: `pay_${ids[0]}`,
                data: AuditService.entry(AuditService.ACTIONS.UPDATE_PAYMENT, {
                    bulk: true,
                    transactionType: billType,
                    customer: name,
                    method,
                    paymentAmount: sumMoney(written, s => s.amount),
                    billNumbers: written.map(s => freshList[s.index].billNumber || String(bills[s.index].id)).join(', ').slice(0, 900)
                })
            } : null;
            return { bills: updates, result: settled, audit };
        });
        const settled = result.map(s => ({ bill: bills[s.index], amount: s.amount, fields: s.fields }));
        return { settled, total: sumMoney(settled, s => s.amount) };
    }

    /** "Receive payment" from a party over their bills (#152); Members too (U-20): every role may record a payment. */
    static canReceiveFromParty() {
        return ['owner', 'manager', 'staff'].includes(AppState.userRole);
    }

    /** The bills of one Outstanding list (wholesale: the sales-tab bills). */
    static partyPayList(billType) {
        return (billType === 'purchase' ? AppState.purchaseHistory
            : billType === 'retail' ? AppState.retailSalesHistory
                : (AppState.salesHistory || []).filter(s => s && s.source === 'sales-tab')) || [];
    }

    /** A party's open bills of one kind, oldest first (DUE-ALL list): the first PARTY_PAY_MAX and how many in all. */
    static partyOpenBills(billType, partyKey) {
        const group = partyDues(this.partyPayList(billType), partyKey, partyNameKey);
        return { chosen: group.bills.slice(0, PARTY_PAY_MAX), all: group.bills.length };
    }

    /**
     * One payment from (or to) a party spread over their open bills (#152), in the Receive or clear sheet (D-109):
     * the amount fills the oldest bills first (DUE-FIFO); each bill's part can be changed by hand before saving.
     * All bills are written in one transaction. The same sheet clears or writes off all of the person's dues.
     * @param {string} partyKey - partyNameKey of the party
     * @param {?('purchase'|'retail'|'wholesale')} [billType] - default: the Outstanding list shown; null: retail and
     *   wholesale dues (receive / clear ask to pick a list)
     * @returns {Promise<boolean>} true when something was recorded
     */
    static async receiveFromParty(partyKey, billType = ({ purchase: 'purchase', wholesale: 'wholesale' })[this.dueFilter()] || 'retail') {
        if (Helpers.isBusy('due-payment')) return false;
        if (!this.canReceiveFromParty()) {
            UIManager.showToast(t('msg.common.access_denied'), 'error');
            return false;
        }
        const key = String(partyKey ?? '');
        const { chosen, all } = billType ? this.partyOpenBills(billType, key) : { chosen: [], all: 0 };
        const offBills = billType === 'purchase' ? [] : this.partyWriteOffBills(key);
        if (!chosen.length && !offBills.length) {
            UIManager.showToast(t('msg.outstanding.nothing_due_party'));
            return false;
        }
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            UIManager.showToast(t('msg.common.internet_required_record_payment'));
            return false;
        }
        const isPayable = billType === 'purchase';
        return this.openClearSheet({
            kind: 'party',
            isPayable,
            billType: chosen.length ? billType : null,
            name: String((chosen[0] || offBills[0]).bill.customerName || '').trim(),
            total: isPayable || !offBills.length ? sumMoney(chosen, x => x.due) : this.writeOffTotal({ offBills }),
            payBills: chosen,
            payAll: all,
            offBills
        }, 'receive');
    }

    /**
     * DUE-WRITEOFF-ALL (D-109): every open due to receive of a person on the list shown (bills, old-app openings, dues
     * added on Dues; retail and wholesale on Sales), oldest first, with its due now.
     * @param {string} partyKey
     * @returns {Array<{billType: string, bill: Object, due: number}>}
     */
    static partyWriteOffBills(partyKey) {
        const filter = this.dueFilter();
        if (filter === 'purchase') return [];
        return dueRows({
            purchases: AppState.purchaseHistory, retailSales: AppState.retailSalesHistory, wholesaleSales: AppState.salesHistory
        }, filter, { wholesale: this.seesWholesale() })
            .filter(r => partyNameKey(r.customerName) === partyKey)
            .map(r => ({ billType: r.transactionType, bill: this.findBill(r.transactionType, r.id) }))
            .filter(x => x.bill)
            .map(x => ({ ...x, due: readPayment(x.bill).due }))
            .filter(x => x.due > PAYMENT_TOLERANCE)
            .sort((a, b) => billAgeOrder(a.bill, b.bill));
    }

    /** Receive payment from a person (the sheet's first choice): checked, then saved oldest first in one transaction. @private */
    static async receiveOnParty(scope) {
        const billType = scope.billType;
        const chosen = scope.payBills;
        const name = scope.name;
        const method = document.querySelector('input[name="partyPayMethod"]:checked')?.value || '';
        const check = this.partyPayCheck();
        if (!check.ok) {
            UIManager.showToast(this.partyPayProblem(check));
            return false;
        }
        if (!method) {
            UIManager.showToast(t('msg.outstanding.choose_how_due_was_settled'));
            return false;
        }
        const picked = chosen.map((x, i) => ({ bill: x.bill, due: x.due, amount: check.amounts[i] })).filter(x => x.amount > 0);
        let cashParts = null;
        if (method === 'split') {
            const cash = this.partyPayCash(check.total);
            if (cash === null) {
                UIManager.showToast(t('msg.outstanding.party_pay_cash_too_much'));
                return false;
            }
            cashParts = splitCashOldestFirst(picked.map(x => x.amount), cash);
        }
        if (await this.partyLandedBeforeSend(billType, name, picked, method, cashParts)) return true;
        const ok = await Helpers.runExclusive('due-payment', `${RECORD_PAYMENT_BUTTONS}, [data-complete-all], [data-party-pay]`,
            () => this._receiveFromParty(billType, name, picked, method, cashParts));
        return ok === true;
    }

    /** The cash typed for a split (U-68); null when more than the total. */
    static partyPayCash(total) {
        return splitCash(document.getElementById('ppCash')?.value ?? '', total, PAYMENT_TOLERANCE);
    }

    /** Dialog: "Full ₹X" / "Oldest bill ₹Y" fill the amount. */
    static partyPayQuick(what) {
        const amount = quickAmount(this.partyPay?.dues || [], what === 'oldest' ? 'oldest' : 'full');
        const el = document.getElementById('ppAmount');
        if (!el || !amount) return;
        el.value = String(amount);
        this.partyPayFill();
    }

    /** Dialog: the cash box shows only for a split. */
    static partyPaySplitShow() {
        const split = document.querySelector('input[name="partyPayMethod"]:checked')?.value === 'split';
        const box = document.getElementById('ppCashField');
        if (box) box.hidden = !split;
        const err = document.getElementById('ppMethodError');
        if (err) err.hidden = true;
        this.partyPaySum();
    }

    /** On Record payment: what is wrong is said under its field and the dialog stays open (U-68). */
    static partyPayValidate() {
        const show = (id, text, input) => {
            const el = document.getElementById(id);
            if (el) { el.textContent = text || ''; el.hidden = !text; }
            const field = input && document.getElementById(input);
            if (field) {
                if (text) field.setAttribute('aria-invalid', 'true');
                else field.removeAttribute('aria-invalid');
            }
        };
        const check = this.partyPayCheck();
        show('ppAmountError', check.ok ? '' : this.partyPayProblem(check), 'ppAmount');
        const method = document.querySelector('input[name="partyPayMethod"]:checked')?.value || '';
        const methodText = !method ? t('msg.outstanding.choose_how_due_was_settled')
            : method === 'split' && check.ok && this.partyPayCash(check.total) === null ? t('msg.outstanding.party_pay_cash_too_much') : '';
        show('ppMethodError', methodText, method === 'split' ? 'ppCash' : null);
        const bad = !check.ok ? 'ppAmount' : methodText ? (method === 'split' ? 'ppCash' : null) : null;
        if (bad) document.getElementById(bad)?.focus();
        return check.ok && !methodText;
    }

    /** Dialog: the amount typed fills the bills oldest first (DUE-FIFO). */
    static partyPayFill() {
        const dues = this.partyPay?.dues || [];
        const { amounts } = allocateOldestFirst(dues, document.getElementById('ppAmount')?.value);
        amounts.forEach((a, i) => {
            const el = document.getElementById(`ppPart-${i}`);
            if (el) el.value = a > 0 ? String(a) : '';
        });
        this.partyPaySum();
    }

    /** The dialog's amount and parts checked against each other (DUE-FIFO, checkAllocation). */
    static partyPayCheck() {
        const dues = this.partyPay?.dues || [];
        return checkAllocation(dues, dues.map((_, i) => document.getElementById(`ppPart-${i}`)?.value ?? ''),
            document.getElementById('ppAmount')?.value ?? '', PAYMENT_TOLERANCE);
    }

    /** What is wrong with the amount or the parts, in the app language. */
    static partyPayProblem(check) {
        if (check.error === 'no-amount') return t('ui.outstanding.party_pay_enter');
        if (check.error === 'exceeds-due') return t('msg.common.payment_amount_exceeds_outstanding_amount');
        if (check.error === 'mismatch') {
            return t(check.diff > 0 ? 'msg.outstanding.party_pay_parts_more' : 'msg.outstanding.party_pay_parts_less', {
                total: paiseText(check.total), amount: paiseText(check.received), diff: paiseText(check.gap)
            });
        }
        return t('msg.common.enter_valid_payment_amount');
    }

    /** Dialog: the total of the parts (or what is wrong with them). */
    static partyPaySum() {
        const el = document.getElementById('ppSum');
        if (!el) return;
        const check = this.partyPayCheck();
        const rest = document.getElementById('ppOnlineRest');
        if (rest) {
            const cash = check.ok ? this.partyPayCash(check.total) : null;
            rest.textContent = cash === null ? '' : t('ui.outstanding.party_pay_online_rest', { amount: paiseText(onlineRest(check.total, cash)) });
        }
        el.textContent = check.ok
            ? t('ui.outstanding.party_pay_total', { total: paiseText(check.total) })
                + (check.excess > 0 ? ` · ${t(check.allFull ? 'ui.outstanding.party_pay_more_than_due' : 'ui.outstanding.party_pay_paise_left', { amount: paiseText(check.excess) })}` : '')
            : this.partyPayProblem(check);
    }

    /**
     * Intent key of a party payment (#70, D-1): same list, party, method and total. Not the split:
     * once a lost payment lands, the same amount fills the bills differently (DUE-FIFO).
     */
    static partyPayKey(billType, name, picked, method, cashParts = null) {
        const parts = cashParts ? [method, sumMoney(cashParts, x => x)] : [method];
        return paymentIntentKey({ kind: 'party', billType, billId: partyNameKey(name), cash: sumMoney(picked, x => x.amount), parts });
    }

    /** Document id of a bill (a legacy doc may carry another `id` field). */
    static docIdOf(bill) {
        return FirebaseService.documentIdOf ? FirebaseService.documentIdOf(bill) : String(bill.id);
    }

    /**
     * Before a party payment is sent (outside the lock, it may ask): did an earlier try of the same
     * payment (party, method, total), whose answer was lost, land? All its bills were written in one
     * transaction, so one entry found means all landed. Looked up on this phone's bills, and on the
     * server when this try would leave out a bill of that one. Within PAYMENT_RETRY_WINDOW_MS it is
     * reported as already recorded; later the user is asked (D-1).
     * @returns {Promise<boolean>} true when nothing is to be sent
     */
    static async partyLandedBeforeSend(billType, name, picked, method, cashParts = null) {
        const key = this.partyPayKey(billType, name, picked, method, cashParts);
        const open = pendingPaymentIntent(key);
        if (!open) return false;
        let entry = null;
        this.partyPayList(billType).some(b => open.ids.some(id => (entry = paymentEntryOf(b, id))));
        const docs = new Set(picked.map(x => this.docIdOf(x.bill)));
        if (!entry && open.docs.some(d => !docs.has(d))) {
            const server = await readBillFromServer(COLLECTION_BY_TYPE[billType] || 'wholesaleSales', open.docs[0]);
            if (server === null) {
                UIManager.showToast(t('msg.outstanding.payment_unconfirmed', { total: formatAmount(sumMoney(picked, x => x.amount), { exact: true }) }));
                return true;
            }
            entry = server ? paymentEntryOf(server, open.ids[0]) : null;
        }
        if (!entry) return false;
        const total = formatAmount(sumMoney(picked, x => x.amount), { exact: true });
        if (!isRetryOf(open)) {
            const again = await UIManager.showModal(
                t('msg.outstanding.party_pay_recorded_earlier', { total, name: String(name || ''), time: formatDayTime(entry.at, { lang: getLang() }) }),
                t('ui.outstanding.record_again_title'), true, { confirmLabel: t('ui.confirm.record_again') });
            settlePaymentIntent(key);
            if (again) return false;
        } else {
            settlePaymentIntent(key);
        }
        UIManager.showToast(t('msg.outstanding.payment_already_recorded', { total }));
        this.refreshAfterPayment();
        return true;
    }

    static async _receiveFromParty(billType, name, picked, method, cashParts = null) {
        let result;
        const key = this.partyPayKey(billType, name, picked, method, cashParts);
        const sum = sumMoney(picked, x => x.amount);
        const total = formatAmount(sum, { exact: true });
        const entryIds = paymentIntentIds(key, picked.map(x => this.docIdOf(x.bill)));
        try {
            result = await this.receivePartyPayment(billType, picked.map(x => x.bill), picked.map(x => x.amount), method, entryIds, { name, cashParts });
        } catch (error) {
            console.error('Party payment failed:', error);
            if (paymentOutcomeUnknown(error)) {
                UIManager.showToast(t('msg.outstanding.payment_checking'));
                const first = picked[0].bill;
                const docId = this.docIdOf(first);
                // One transaction for all the bills: the first bill's entry says whether it landed
                const server = paymentEntryOf(this.findBill(billType, first.id), entryIds[0])
                    ? true : await readBillFromServer(COLLECTION_BY_TYPE[billType] || 'wholesaleSales', docId);
                if (server === true || (server && paymentEntryOf(server, entryIds[0]))) {
                    settlePaymentIntent(key);
                    // Recorded after all: the owners hear of it (what is left unknown here)
                    this.notifyDue({ eventId: `due-${entryIds[0]}`, action: 'paid', kind: COLLECTION_BY_TYPE[billType] || 'wholesaleSales', party: name, amount: sum, method, count: picked.length });
                    UIManager.showToast(tn('msg.outstanding.party_pay_done', picked.length, { total: paiseText(sum) }));
                    UIManager.hapticFeedback('light');
                } else {
                    UIManager.showToast(t(server === null ? 'msg.outstanding.payment_unconfirmed' : 'msg.outstanding.payment_not_saved', { total }));
                }
            } else if (error?.code === 'due-changed') {
                UIManager.showToast(t('msg.outstanding.party_pay_changed'));
            } else if (error?.code === 'not-found') {
                UIManager.showToast(t('msg.outstanding.error_transaction_not_found'));
            } else {
                UIManager.showToast(await this.paymentRefusedText(error));
            }
            this.refreshAfterPayment();
            return false;
        }
        settlePaymentIntent(key);
        const { settled } = result;
        settled.forEach(s => Object.assign(s.bill, s.fields));
        if (settled.length) {
            this.notifyDue({
                eventId: `due-${entryIds[0]}`,
                action: 'paid',
                kind: COLLECTION_BY_TYPE[billType] || 'wholesaleSales',
                party: name,
                amount: result.total,
                left: partyDues(this.partyPayList(billType), partyNameKey(name), partyNameKey).total,
                method,
                count: settled.length
            });
        }
        UIManager.showToast(tn('msg.outstanding.party_pay_done', settled.length, { total: paiseText(result.total) }));
        UIManager.hapticFeedback('light');
        try {
            this.refreshAfterPayment();
        } catch (e) {
            console.warn('Redraw after party payment failed:', e);
        }
        return true;
    }

    /**
     * DUE-FIFO write: `amounts[i]` (paise) received on `bills[i]` in cash or online, all
     * bills in ONE transaction (all or none). Each bill gets its own payments[] entry at the
     * same time `at` (now; the rules allow ±10 min, #184) and its due goes down by its part,
     * as one "Record payment" would write it; the due is re-read on the server and a part
     * now above it (paid meanwhile) aborts with code 'due-changed'. No cash-session legs:
     * the drawer counts the bill entries (due-payments.js dueEvents), as for Complete all due.
     * @param {'purchase'|'retail'|'wholesale'} billType
     * @param {Object[]} bills
     * @param {number[]} amounts - > 0, same order
     * @param {'cash'|'online'|'split'} method - split: `opts.cashParts[i]` of each part in cash, the rest online
     * @param {string[]} [entryIds] - reused when the same payment is retried (#70)
     * @param {{name?: string, cashParts?: ?number[]}} [opts] - `name`: the party, for the audit entry written in the same
     *   transaction (id `pay_<first entry id>`, D-3); none without it
     * @returns {Promise<{settled: Array<{bill: Object, amount: number, fields: Object}>, total: number}>}
     */
    static async receivePartyPayment(billType, bills, amounts, method, entryIds = null, { name = null, cashParts = null } = {}) {
        const collKey = COLLECTION_BY_TYPE[billType] || 'wholesaleSales';
        const at = Date.now();
        const recordedBy = AppState.userName || (AppState.currentUser ? AppState.currentUser.email : 'Unknown');
        const recordedById = AppState.currentUser ? AppState.currentUser.uid : 'unknown';
        const ids = bills.map((_, i) => entryIds?.[i] || Helpers.generateId());
        const docIds = bills.map(b => (FirebaseService.documentIdOf ? FirebaseService.documentIdOf(b) : String(b.id)));
        const result = await updateBillsInTransaction(collKey, docIds, (freshList) => {
            const updates = [];
            const settled = [];
            // One transaction wrote all of an earlier try's entries: one found = that try landed, write nothing
            const landed = freshList.some((fresh, i) => paymentEntryOf(fresh, ids[i]));
            freshList.forEach((fresh, i) => {
                if (!isActiveBill(fresh)) throw Object.assign(new Error('This bill was voided'), { code: 'voided' });
                const mine = paymentEntryOf(fresh, ids[i]);
                if (mine || landed) {
                    updates.push(null);
                    if (mine) settled.push({ index: i, amount: Number(mine.amount) || 0, fields: { ...fresh } });
                    return;
                }
                const amount = round2(amounts[i]);
                const parts = paymentParts(method, amount, cashParts?.[i]);
                const entry = { id: ids[i], at, amount, ...parts, date: Helpers.getCurrentDateTime(), recordedBy, recordedById, bulk: true };
                const out = duePaymentUpdate(fresh, parts, entry, PAYMENT_TOLERANCE);
                if (!out.ok || fresh.cleared) throw Object.assign(new Error('A due changed'), { code: 'due-changed' });
                const update = out.update;
                update.openDue = FirebaseService.billHasOpenDue(collKey, { ...fresh, ...update });
                update.clientVersion = FirebaseService.CLIENT_VERSION;
                updates.push(update);
                settled.push({ index: i, amount, fields: update });
            });
            const audit = name !== null && updates.some(Boolean) ? {
                id: `pay_${ids[0]}`,
                data: AuditService.entry(AuditService.ACTIONS.UPDATE_PAYMENT, {
                    bulk: true,
                    oldestFirst: true,
                    transactionType: billType,
                    customer: name,
                    method,
                    paymentAmount: sumMoney(settled, s => s.amount),
                    billNumbers: settled.map(s => freshList[s.index].billNumber || String(bills[s.index].id)).join(', ').slice(0, 900)
                })
            } : null;
            return { bills: updates, result: settled, audit };
        });
        const settled = result.map(s => ({ bill: bills[s.index], amount: s.amount, fields: s.fields }));
        return { settled, total: sumMoney(settled, s => s.amount) };
    }
    /**
     * Write off the remaining due in one transaction: payment.due to 0,
     * payment.writtenOff raised by the amount, and a payments[] entry
     * { kind: 'writeOff', amount, reason, who, when } — never counted as money; a due to receive
     * counts as a bad debt (M5). Its CLEAR_DUE audit entry (`auditLogs/wo_<entry id>`) is
     * written by the same transaction (D-3); a run that finds nothing due writes neither.
     * @returns {Promise<Object>} fields written
     */
    static async applyWriteOffTransaction(transactionType, bill, reason) {
        return updateBillInTransaction(COLLECTION_BY_TYPE[transactionType] || 'wholesaleSales', bill.id, null, (fresh) => {
            const { update, audit } = this.writeOffFields(transactionType, bill, fresh, reason);
            return { bill: update, result: update, audit };
        });
    }

    /**
     * The fields one write-off writes on a bill, from the bill as the server has it (`fresh`), and its
     * CLEAR_DUE audit entry (null when nothing is due): the one write-off of applyWriteOffTransaction and
     * writeOffBills. Throws code 'voided' for a deleted bill.
     * @returns {{update: Object, audit: ?{id: string, data: Object}, amount: number}}
     */
    static writeOffFields(transactionType, bill, fresh, reason) {
        if (!isActiveBill(fresh)) throw Object.assign(new Error('This bill was voided'), { code: 'voided' });
        const pay = readPayment(fresh);
        const amount = pay.due > PAYMENT_TOLERANCE ? pay.due : 0;
        const base = fresh.payment && typeof fresh.payment === 'object' ? fresh.payment : {};
        const update = {
            payment: {
                ...base,
                cash: pay.cash,
                online: pay.online,
                due: 0,
                writtenOff: round2((Number(base.writtenOff) || 0) + amount)
            },
            ...this.clearedFields()
        };
        let audit = null;
        if (amount > 0) {
            const by = this.clearedFields();
            const at = Date.now();
            const id = Helpers.generateId();
            update.payments = [...(Array.isArray(fresh.payments) ? fresh.payments : []), {
                id,
                kind: 'writeOff',
                amount,
                reason,
                date: by.clearedAt,
                at,
                recordedBy: by.clearedByName,
                recordedById: by.clearedBy
            }];
            // A write-off is a bad debt of this period: phones keep loading the bill (#163).
            update.paidAt = at;
            audit = {
                id: `wo_${id}`,
                data: AuditService.entry(AuditService.ACTIONS.CLEAR_DUE, {
                    billNumber: fresh.billNumber || bill.billNumber || 'N/A',
                    transactionType,
                    method: 'writeOff',
                    amount,
                    reason,
                    customer: fresh.customerName || 'N/A'
                })
            };
        }
        update.openDue = false;
        update.clientVersion = FirebaseService.CLIENT_VERSION;
        return { update, audit, amount };
    }

    /**
     * Writes off several dues (a person's, D-109), each exactly as one Write off (writeOffFields: its own
     * write-off entry and CLEAR_DUE audit entry). Up to WRITE_OFF_CHUNK bills go in ONE transaction (all or
     * none; two writes a bill, under Firestore's 500); more are written chunk by chunk, oldest first, and the
     * first chunk that fails stops the rest. A due already 0 on the server is skipped; a due higher than the
     * one shown (`items[i].due`, an edit meanwhile) aborts its chunk with code 'due-changed'.
     * @param {Array<{billType: string, bill: Object, due: number}>} items
     * @param {string} reason
     * @returns {Promise<{written: Array<{billType: string, bill: Object, amount: number, fields: Object}>, total: number, error: *}>}
     *   `error`: what stopped a chunk (null when all were written)
     */
    static async writeOffBills(items, reason) {
        const written = [];
        let error = null;
        for (let start = 0; start < items.length; start += WRITE_OFF_CHUNK) {
            const chunk = items.slice(start, start + WRITE_OFF_CHUNK);
            try {
                const done = await updateBillGroupInTransaction(
                    chunk.map(x => ({ collKey: COLLECTION_BY_TYPE[x.billType] || 'wholesaleSales', id: this.docIdOf(x.bill) })),
                    (freshList) => {
                        const bills = [];
                        const audits = [];
                        const result = [];
                        freshList.forEach((fresh, i) => {
                            const x = chunk[i];
                            if (!isActiveBill(fresh)) throw Object.assign(new Error('This bill was voided'), { code: 'voided' });
                            const step = writeOffStep(readPayment(fresh).due, x.due, PAYMENT_TOLERANCE);
                            if (step === 'changed') throw Object.assign(new Error('A due changed'), { code: 'due-changed' });
                            if (step === 'none') {
                                bills.push(null);
                                return;
                            }
                            const out = this.writeOffFields(x.billType, x.bill, fresh, reason);
                            bills.push(out.update);
                            if (out.audit) audits.push(out.audit);
                            result.push({ index: i, amount: out.amount, fields: out.update });
                        });
                        return { bills, audits, result };
                    });
                done.forEach(d => {
                    const x = chunk[d.index];
                    Object.assign(x.bill, d.fields);
                    written.push({ billType: x.billType, bill: x.bill, amount: d.amount, fields: d.fields });
                });
            } catch (e) {
                error = e;
                break;
            }
        }
        return { written, total: sumMoney(written, w => w.amount), error };
    }

    /** Dues › ＋ Add due (D-107): the sheet for a new due; a party picked here (party filter) is filled in. */
    static addDue() {
        AddedDueSheet.open({ party: this.partyFilter?.name || '' });
    }

    /** A due added on Dues (D-107): change its amount, day or note, or delete it. */
    static editAddedDue(billId, billType) {
        AddedDueSheet.openEdit(billType, billId);
    }

    /**
     * After a due was added, changed or deleted: Dues shows the list it is on (Purchases for "We owe them",
     * Sales for "They owe us") and is drawn again.
     * @param {'retail'|'purchase'} billType
     */
    static afterAddedDue(billType) {
        const filter = this.dueFilter();
        if (billType === 'purchase' && filter !== 'purchase') this.filterDue('purchase', { once: true });
        else if (billType !== 'purchase' && (filter === 'purchase' || filter === 'wholesale')) this.filterDue('sale', { once: true });
        else this.renderDue();
    }

    static async showDetails(transactionId, transactionType) {
        if (transactionType === 'purchase') {
            const purchaseIndex = AppState.purchaseHistory.findIndex(b => String(b.id) === String(transactionId));
            if (purchaseIndex >= 0) {
                await window.app.history.viewBill(purchaseIndex, 'purchase');
            } else {
                UIManager.showModal(t('msg.outstanding.purchase_not_found'));
            }
        } else if (transactionType === 'retail') {
            const saleIndex = AppState.retailSalesHistory.findIndex(s => String(s.id) === String(transactionId));
            if (saleIndex >= 0) {
                await window.app.history.viewBill(saleIndex, 'retail');
            } else {
                UIManager.showModal(t('msg.outstanding.retail_sale_not_found'));
            }
        } else {
            // wholesale: the Wholesale page's bill view, found by id
            await window.app.wholesaleSales.reprintSaleById(transactionId);
        }
    }
}

// Data changes re-render this page (firestore-service.js emits, utils/events.js).
on(REFRESH.due, () => OutstandingManager.renderDue());
