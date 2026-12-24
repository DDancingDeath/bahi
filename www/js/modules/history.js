/**
 * @fileoverview History Management Module
 * Handles bill history, sales history, and transaction records
 * Provides both card and table view modes for displaying history
 * @module modules/history
 */

import { AppState } from '../utils/state.js';
import { SecurityMonitor } from '../services/security-monitor.js';
import { on, PRINT_STATUS_CHANGED, REFRESH } from '../utils/events.js';
import { UIManager } from '../ui/ui-manager.js';
import { FirebaseService } from '../firebase/firestore-service.js';
import { AuditService } from '../services/audit.js';
import { Helpers } from '../utils/helpers.js';
import { attachOlderHistoryScroll } from '../ui/infinite-scroll.js';
import { PrinterService } from '../services/printer.js';
import {
    ensureHistoryFrom, isFullHistoryLoaded, historyLoadedFrom, formatWindowDate, findBillIndex, syncAllDatesLabel,
    renderStaleHistoryHint, rangeStatus, retryRange, applyRangeState, needsHistoryFrom, loadOlderHistory, monthStart
} from '../utils/history-window.js';
import {
    filterHistoryBills, resolveHistoryRange, normalizeHistoryFilter, formatHistoryRange, billTimeMs,
    validateCustomRange, olderMonthsToLoad, normalizeHistoryTab, historyListTotal, historyKindOf, normalizeHistoryKind,
    historyFilterCount, historyGrouper, historyGroupTotals, DEFAULT_HISTORY_FILTER, HISTORY_FILTER_KEY, HISTORY_TAB_KEY, HISTORY_KIND_KEY,
    HISTORY_VIEW_KEY, WIDE_LOAD_MONTHS, dayBookSpan
} from '../utils/history-filters.js';
import { buildBillRow, buildOpeningGroup, addOpeningToggle, billTableHtml, printStatusText, billRowDate, badDateBadgeHtml } from '../ui/bill-row.js';
import { printStatusOf, recordPrint } from '../utils/print-status.js';
import { STORAGE_FULL_KEY } from '../utils/storage-full.js';
import { accessFor, canDeleteBillWith, canOpenPage, canVoidBillWith, historyCutoff, withinBillEditWindow } from '../utils/role-access.js';
import { askVoidReason, billNoteHtml, editsRowHtml, payAmountHtml, renderEditsList, setBillActions, setBillDetailsTitle, voidedBannerHtml } from '../ui/bill-status.js';
import { voidBlocker } from '../utils/bill-edits.js';
import { buildReprintPayload, buildBillShareText } from '../utils/bill-share.js';
import { shareBill } from '../services/bill-image-share.js';
import { billTimes, refusedForClock } from '../utils/clock-skew.js';
import { todayLocalISO, formatDay, parseLocalDate } from '../utils/dates.js';
import { Exporter } from '../services/exporter.js';
import { paymentBreakdown, paidSoFar } from '../utils/due-payments.js';
import { billTraceId } from '../utils/status-report.js';
import { t, tn, loadAllCatalogues, getLang } from '../i18n/index.js';
import { moneyHtml, moneyInText, emptyState } from '../ui/components.js';
import { icon } from '../ui/icons.js';
import { syncFilterCount, toggleFilterPanel } from '../ui/filter-panel.js';
import { lineItemIdentity } from '../utils/item-catalog.js';
import { billingSeesRates } from '../ui/rate-access.js';
import { showBillWeightPhotos } from '../ui/photo-weights.js';
import { billLabour, billLineTotal, billTotal, saleLabour, hasBillAmount, isActiveBill, isAddedDue, isOpeningRecord, readPayment, UNKNOWN_AMOUNT, formatRupees, formatAmount, formatKg, formatWeight, toMoney } from '../utils/money.js';

const L = (key, params) => Helpers.escapeHtml(t(key, params));
/** A bill line's item name in the language item names are shown in (F58). */
const lineName = (line) => lineItemIdentity({ itemId: line?.itemId || line?.id, name: line?.name || line?.item }, AppState.items, !!AppState.settings?.showHindi).label;
const NOUN_KEYS = { purchase: 'ui.history.noun_purchase', sale: 'ui.history.noun_sale', retail: 'ui.history.noun_sale', wholesale: 'ui.history.noun_wholesale' };
/** Bill type → Firestore collection key and AppState list. */
const BILL_COLLECTION = { purchase: 'purchases', retail: 'retailSales', wholesale: 'wholesaleSales' };
const BILL_STATE = { purchase: 'purchaseHistory', retail: 'retailSalesHistory', wholesale: 'salesHistory' };

/**
 * The bills of a type that History can show and open: AppState's list (bills
 * that count) plus the voided ones FirebaseService keeps aside (#75), each once.
 * @param {'purchase'|'retail'|'wholesale'} type
 * @returns {Array<Object>}
 */
export function billPool(type) {
    const list = AppState[BILL_STATE[type]] || [];
    const voided = BILL_COLLECTION[type] ? (FirebaseService.voidedBills?.(BILL_COLLECTION[type]) || []) : [];
    if (!voided.length) return list;
    const ids = new Set(list.map(b => String(b?.id)));
    return [...list, ...voided.filter(b => !ids.has(String(b?.id)))];
}

/**
 * Stable reference to a bill for inline onclick handlers. Indices into the
 * history arrays shift when live sync or older-history loads add records, so
 * handlers pass the bill id instead ("id:<id>"); viewBill resolves it.
 * @param {Object} bill
 * @returns {string} JS-and-HTML-escaped string literal body
 */
const billRef = (bill) => Helpers.escapeJsAttr(`id:${bill.id}`);

/**
 * History Manager - Manages transaction history
 * @class HistoryManager
 */
/**
 * The bill's two times (#115): entered on the phone (its own clock) and saved on the
 * server, with a note when they are far apart. '' when the bill has neither.
 * @param {Object} bill
 * @returns {string} HTML
 */
function billTimesHtml(bill) {
    const waiting = !!(FirebaseService.savedOnPhoneOnly?.(bill) || FirebaseService.saveUnconfirmed?.(bill));
    const { entered, server, far } = billTimes(bill, { waiting });
    if (!entered && !server) return '';
    const row = (key, d) => (d ? `
                        <div class="row bill-time-row">
                            <span class="row-main">${L(key)}</span>
                            <span>${Helpers.escapeHtml(Helpers.formatDateTime(d))}</span>
                        </div>` : '');
    return row('ui.history.entered_at', entered) + row('ui.history.server_at', server)
        + (far ? `<div class="bill-times-note" role="note">${L('ui.history.times_differ')}</div>` : '');
}

export class HistoryManager {
    /**
     * Current view mode for history display
     * @type {'card'|'table'}
     * @static
     */
    static viewMode = 'card';

    /** True once the view remembered on the device was read. */
    static viewModeRead = false;

    /** Date group of a bill in the last render, and each group's label and H-TOTAL (2026-12-04). */
    static groupOf = null;
    static groupTotals = new Map();
    /** Date group of the last card in the list (a group going on after Show more gets no second header). */
    static lastGroupKey = null;

    /** Search term of the last render (infinite scroll is off while searching). */
    static activeSearch = '';

    /** True while "Search older bills" is loading full history. */
    static searchingOlder = false;

    /** Bills rendered per page; more on "Show more" / scroll (#24). */
    static PAGE_SIZE = 50;
    static visibleCount = 50;
    static pageKey = '';
    /** Full filtered + sorted list of the last render (search covers all of it). */
    static pageBills = [];
    static pageType = 'purchase';
    /** Old-app opening records of the last render (shown only when the toggle is on). */
    static pageOpenings = [];

    /** Sale Type of the last render ('all' | 'retail' | 'wholesale'; 'all' on Purchase). */
    static pageKind = 'all';

    /** "Show dues carried from old app" toggle, per tab (off by default). */
    static showOpening = { purchase: false, sale: false };
    /** Old-app opening records matching the current tab, dates and search. */
    static openingCount = 0;

    /** "Show voided bills" toggle, per tab (off by default, #75). */
    static showVoided = { purchase: false, sale: false };
    /** Voided bills of the last render (shown only when the toggle is on). */
    static pageVoided = [];
    /** Voided bills matching the current tab, dates and search. */
    static voidedCount = 0;

    static showMoreObserver = null;

    /** Type + date filter (#160); remembered for the browser session. */
    static filter = null;

    /** Active date range of the last render ({from, to} ms, null = open). */
    static activeRange = { from: null, to: null };

    /**
     * Range part not covered by the loaded window and not loaded automatically:
     * 'confirm' = a wide From needing the user's OK, 'older' = a To-only range.
     * @type {?{kind: 'confirm'|'older', from?: number}}
     */
    static rangeGap = null;

    /** Earliest range start the user agreed to load in this page session (ms). */
    static confirmedFrom = null;

    /** True while "Load older" from the range footer is running. */
    static loadingGap = false;

    /**
     * Tab (Purchase / Sale) and the Sale Type (remembered per device) + dates (remembered for the session).
     * A remembered old Wholesale tab is Sale with Type = Wholesale.
     * @returns {{type: 'purchase'|'sale', kind: 'all'|'retail'|'wholesale', preset: string, from: string, to: string}}
     */
    static getFilter() {
        if (!this.filter) {
            let saved = null;
            let tab = null;
            let kind = null;
            try { saved = sessionStorage.getItem(HISTORY_FILTER_KEY); } catch { /* storage blocked */ }
            try { tab = localStorage.getItem(HISTORY_TAB_KEY); } catch { /* storage blocked */ }
            try { kind = localStorage.getItem(HISTORY_KIND_KEY); } catch { /* storage blocked */ }
            const filter = normalizeHistoryFilter(saved);
            this.filter = {
                ...filter,
                type: tab ? normalizeHistoryTab(tab) : filter.type,
                kind: kind ? normalizeHistoryKind(kind) : (historyKindOf(tab) || filter.kind)
            };
        }
        return this.filter;
    }

    static setFilter(patch) {
        if (patch.preset !== undefined) this.homeDates = null;
        this.filter = normalizeHistoryFilter({ ...this.getFilter(), ...patch });
        const saved = { ...this.filter, ...(this.homeTab || {}), ...(this.homeDates || {}) };
        try { sessionStorage.setItem(HISTORY_FILTER_KEY, JSON.stringify(saved)); } catch { /* storage blocked */ }
        if (patch.type !== undefined || patch.kind !== undefined) {
            try {
                localStorage.setItem(HISTORY_TAB_KEY, this.filter.type);
                localStorage.setItem(HISTORY_KIND_KEY, this.filter.kind);
            } catch { /* storage blocked */ }
        }
        return this.filter;
    }

    /**
     * The filter patch for a tab value from a button, a link or an old saved filter:
     * 'wholesale' (the old Wholesale tab) is Sale with Type = Wholesale.
     * @param {*} type
     * @returns {{type: 'purchase'|'sale', kind?: 'wholesale'}}
     */
    static tabPatch(type) {
        const kind = historyKindOf(type);
        return { type: normalizeHistoryTab(type), ...(kind ? { kind } : {}) };
    }

    /** Tab and Type the user picked, while a link's (Wholesale bills) are shown for one visit; null otherwise. */
    static homeTab = null;

    /**
     * History opened from the menu or tab bar: the remembered tab. 'wholesale' (Wholesale bills)
     * shows Sale with Type = Wholesale for this visit only, 'today' (Today's bills row) the Today dates; the next plain
     * visit is back on the remembered tab, Type and dates.
     * @param {?string} [section]
     */
    static open(section) {
        let filter = this.getFilter();
        if (section === 'wholesale') {
            if (this.homeTab === null) this.homeTab = { type: filter.type, kind: filter.kind };
            filter = { ...filter, ...this.tabPatch('wholesale') };
        } else if (this.homeTab !== null) {
            filter = { ...filter, ...this.homeTab };
            this.homeTab = null;
        }
        if (section === 'today') {
            if (this.homeDates === null) this.homeDates = { preset: filter.preset, from: filter.from, to: filter.to };
            filter = { ...filter, preset: 'today' };
        } else if (this.homeDates !== null) {
            filter = { ...filter, ...this.homeDates };
            this.homeDates = null;
        }
        this.filter = filter;
        this.refreshHistory();
    }

    /** Dates the user picked, while Today's bills row shows Today for one visit; null otherwise. */
    static homeDates = null;

    /** Wholesale bills (Sale and Wholesale tabs) only for a role that may open Wholesale. */
    static canSeeWholesale() {
        const role = AppState.userRole;
        return !role || canOpenPage('wholesale-sales', role, AppState.settings?.roleAccess);
    }

    /** The tab shown (Purchase / Sale). */
    static shownTab() {
        return normalizeHistoryTab(this.getFilter().type);
    }

    /** The Sale Type shown: 'all' on Purchase and for a role without Wholesale (it gets no Type filter). */
    static shownKind() {
        return this.shownTab() === 'sale' && this.canSeeWholesale() ? normalizeHistoryKind(this.getFilter().kind) : 'all';
    }

    /**
     * Render purchase or sale (retail + wholesale, narrowed by the Sale Type) bills with date filter, search and paging.
     * Old-app opening records are
     * hidden unless the tab's "Show dues carried from old app" toggle is on.
     * Supports both card and table view modes
     * @param {'purchase'|'sale'|'wholesale'} [type] - Tab (defaults to the remembered one;
     *   old values: 'retail' = Sale, 'wholesale' = Sale with Type = Wholesale, 'all' = Purchase)
     * @param {string} [searchTerm=''] - Optional search term to filter by
     */
    static renderHistory(type, searchTerm = '') {
        const container = document.getElementById("historyList");
        if (!container) return;

        if (type) {
            const patch = this.tabPatch(type);
            const now = this.getFilter();
            if (patch.type !== now.type || (patch.kind && patch.kind !== now.kind)) this.setFilter(patch);
        }
        const filter = this.getFilter();
        type = this.shownTab();
        const kind = this.shownKind();
        this.readViewMode();
        this.syncFilterUi();
        syncAllDatesLabel(/** @type {?HTMLSelectElement} */ (document.getElementById('historyDatePreset')));

        const range = resolveHistoryRange(filter.preset, new Date(), filter);
        this.activeRange = range;
        this.syncExportMenu(range);
        // Ranges older than the loaded window load on demand (with a notice);
        // wide ones wait for the user's OK, To-only ones load on "Load older".
        // "All dates" keeps the month-by-month infinite scroll instead.
        this.rangeGap = null;
        let status = 'ready';
        const cutoff = historyCutoff(AppState.userRole, AppState.settings?.roleAccess);
        // Never load months the role may not see (its "days back"): a range loads from the cutoff at the earliest
        const loadFrom = range.from !== null && cutoff !== null ? Math.max(range.from, cutoff) : range.from;
        if (loadFrom !== null) {
            const confirmed = this.confirmedFrom !== null && this.confirmedFrom <= loadFrom;
            if (needsHistoryFrom(loadFrom) && !confirmed &&
                olderMonthsToLoad(loadFrom, historyLoadedFrom()) > WIDE_LOAD_MONTHS) {
                this.rangeGap = { kind: 'confirm', from: loadFrom };
            } else {
                status = rangeStatus('history', loadFrom, () => this.refreshHistory());
            }
        } else if (range.to !== null && !isFullHistoryLoaded()) {
            this.rangeGap = { kind: 'older' };
        }
        applyRangeState(container, status, {
            loadingText: t('ui.history.loading_older_bills'),
            errorText: t('ui.history.older_load_failed', { date: formatWindowDate(historyLoadedFrom()) }),
            onRetry: () => { retryRange('history'); this.refreshHistory(); }
        });
        
        const wholesale = () => billPool('wholesale').map(s => ({ ...s, type: 'wholesale', isPurchase: false }));
        const tabBills = type === 'sale'
            ? [
                ...billPool('retail').map(s => ({ ...s, type: 'retail', isPurchase: false })),
                ...(this.canSeeWholesale() ? wholesale() : [])
            ]
            : billPool('purchase').map(b => ({ ...b, type: 'purchase', isPurchase: true }));
        // History is bills only: a due added on Dues (D-107) is never listed here, also when deleted
        const allHistory = tabBills.filter(b => !isAddedDue(b) && (cutoff === null || billTimeMs(b) >= cutoff));
        
        // The Sale Type narrows Sale to retail or wholesale bills (the H-TOTAL line follows it)
        const listType = type === 'sale' && kind !== 'all' ? kind : type;
        const matched = filterHistoryBills(allHistory, { type: listType, range, search: searchTerm, items: AppState.items });
        // Voided bills (#75) and old-app carried dues are hidden unless their toggle is on.
        const voided = matched.filter(b => !isActiveBill(b));
        const live = matched.filter(isActiveBill);
        const openings = live.filter(b => isOpeningRecord(b));
        const sortedBills = live.filter(b => !isOpeningRecord(b));
        const showOpenings = !!this.showOpening[type] && openings.length > 0;
        const showVoided = !!this.showVoided[type] && voided.length > 0;
        this.pageOpenings = showOpenings ? openings : [];
        this.openingCount = openings.length;
        this.pageVoided = showVoided ? voided : [];
        this.voidedCount = voided.length;
        this.pageKind = kind;
        this.activeSearch = (searchTerm || '').trim();
        this.syncFilterBadge();
        this.updateRangeLabel(range, sortedBills.length + this.pageOpenings.length + this.pageVoided.length, historyListTotal(sortedBills));
        
        // Only the first PAGE_SIZE bills go into the DOM; live refreshes keep
        // how many are shown, a new filter/search/view starts over (#24).
        const pageKey = `${type}|${kind}|${filter.preset}|${range.from}|${range.to}|${this.activeSearch}|${this.viewMode}|${showOpenings}|${showVoided}`;
        if (pageKey !== this.pageKey) {
            this.pageKey = pageKey;
            this.visibleCount = this.PAGE_SIZE;
        }
        this.pageBills = sortedBills;
        this.pageType = type;
        const groupOfMs = historyGrouper(new Date());
        this.groupOf = (bill) => groupOfMs(billTimeMs(bill));
        this.groupTotals = historyGroupTotals(sortedBills, this.groupOf);
        if (this.viewMode === 'table') {
            this.renderHistoryTable(sortedBills.slice(0, this.visibleCount), type);
            this.renderShowMore(container);
            this.updateOlderHistoryUi();
            return;
        }

        if (sortedBills.length === 0 && !showOpenings && !showVoided) {
            const searching = !!(searchTerm || '').trim();
            container.innerHTML = emptyState({ icon: 'receipt', title: this.emptyMessage(type, searchTerm), action: searching ? { onclick: 'history.clearSearch()', label: t('ui.common.clear_search') } : null });
            this.renderShowMore(container);
            this.updateOlderHistoryUi();
            return;
        }

        container.innerHTML = "";
        const fragment = document.createDocumentFragment();
        if (showOpenings) fragment.appendChild(buildOpeningGroup(openings, bill => this.buildHistoryCard(bill)));
        if (showVoided) fragment.appendChild(buildOpeningGroup(voided, bill => this.buildHistoryCard(bill), 'voided'));
        this.lastGroupKey = null;
        this.appendGroupedCards(fragment, sortedBills.slice(0, this.visibleCount));
        container.appendChild(fragment);
        this.renderShowMore(container);
        this.updateOlderHistoryUi();
    }

    /** True while loaded bills matching the current filter are not in the DOM yet. */
    static hasHiddenBills() {
        return this.pageBills.length > this.visibleCount;
    }

    /**
     * Adds the next PAGE_SIZE bills of the current list (Show more button,
     * or automatically when the button scrolls into view).
     */
    static showMoreHistory() {
        const container = document.getElementById('historyList');
        if (!container || !this.hasHiddenBills()) return;
        const from = this.visibleCount;
        this.visibleCount += this.PAGE_SIZE;
        if (this.viewMode === 'table') {
            this.renderHistoryTable(this.pageBills.slice(0, this.visibleCount), this.pageType);
        } else {
            container.querySelector('.history-show-more')?.remove();
            const fragment = document.createDocumentFragment();
            this.appendGroupedCards(fragment, this.pageBills.slice(from, this.visibleCount));
            container.appendChild(fragment);
        }
        this.renderShowMore(container);
        this.updateOlderHistoryUi();
    }

    /**
     * "12 bills · ₹4,500 · Due ₹300" (H-TOTAL): the count, the ₹ total (with the bills that have no amount) and the due when > 0.
     * @param {{count: number, total: number, unknown: number, due: number}} sum
     * @returns {string}
     */
    static sumText(sum) {
        const parts = [t(sum.count === 1 ? 'ui.outstanding.bills_one' : 'ui.outstanding.bills_many', { count: sum.count })];
        parts.push(sum.unknown > 0 ? t('ui.history.list_total_unknown', { total: formatRupees(sum.total), n: sum.unknown }) : formatRupees(sum.total));
        if (sum.due > 0) parts.push(t('ui.history.list_due', { amount: formatRupees(sum.due) }));
        return parts.join(' · ');
    }

    /**
     * A bill's date group with its header text, for both views.
     * @param {Object} bill
     * @returns {{key: string, label: string, meta: string}}
     */
    static groupHead(bill) {
        const g = this.groupOf(bill);
        const total = this.groupTotals.get(g.key);
        return { key: g.key, label: g.label, meta: total ? this.sumText(total.sum) : '' };
    }

    /**
     * Cards for `bills` (the next part of the newest-first list), each date group led by its header; a group
     * already started above (before Show more) goes on without a second header.
     * @param {DocumentFragment} fragment
     * @param {Array<Object>} bills
     */
    static appendGroupedCards(fragment, bills) {
        for (const bill of bills) {
            const g = this.groupHead(bill);
            if (g.key !== this.lastGroupKey) {
                this.lastGroupKey = g.key;
                const head = document.createElement('h3');
                head.className = 'history-group';
                head.dataset.group = g.key;
                const label = document.createElement('span');
                label.textContent = g.label;
                const meta = document.createElement('span');
                meta.className = 'history-group__meta';
                meta.textContent = g.meta;
                head.append(label, meta);
                fragment.appendChild(head);
            }
            fragment.appendChild(this.buildHistoryCard(bill));
        }
    }

    /** "Show more" row at the end of the list while loaded bills are hidden. */
    static renderShowMore(container) {
        this.showMoreObserver?.disconnect();
        this.showMoreObserver = null;
        container.querySelector('.history-show-more')?.remove();
        if (!this.hasHiddenBills()) return;
        const row = document.createElement('div');
        row.className = 'history-show-more';
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'infinite-scroll-more';
        btn.textContent = t('ui.history.show_more', { count: this.pageBills.length - this.visibleCount });
        btn.addEventListener('click', () => this.showMoreHistory());
        row.appendChild(btn);
        container.appendChild(row);
        if (typeof IntersectionObserver === 'function') {
            this.showMoreObserver = new IntersectionObserver(entries => {
                if (entries.some(e => e.isIntersecting)) this.showMoreHistory();
            }, { rootMargin: '0px 0px 300px 0px' });
            this.showMoreObserver.observe(row);
        }
    }

    /**
     * One history row (shared layout with Wholesale's recent bills, see ui/bill-row.js).
     * @param {Object} bill - type-tagged ('purchase' | 'retail')
     * @returns {HTMLElement}
     */
    static buildHistoryCard(bill) {
        return buildBillRow(bill, {
            kind: bill.type,
            onclick: `history.viewBill('${billRef(bill)}', '${Helpers.escapeJsAttr(bill.type)}')`,
            rowTap: true,
            // Only while Sale lists both kinds (Type = All)
            typeTag: this.pageType === 'sale' && this.pageKind === 'all' && (bill.type === 'retail' || bill.type === 'wholesale')
        });
    }

    /** "Show dues carried from old app" chip for the current tab. */
    static toggleOpenings() {
        const tab = this.shownTab();
        this.showOpening = { ...this.showOpening, [tab]: !this.showOpening[tab] };
        this.refreshHistory();
    }

    /** "Show voided bills" switch in Filters, for the current tab (#75). */
    static toggleVoided() {
        const tab = this.shownTab();
        this.showVoided = { ...this.showVoided, [tab]: !this.showVoided[tab] };
        this.refreshHistory();
    }

    /** The filter button opens or closes the Filters panel under the search row. */
    static toggleFilters() {
        toggleFilterPanel('historyFilters', 'historyFilterBtn');
    }

    /** Sale Type in Filters (All / Retail / Wholesale), remembered per device like the tab. */
    static setSaleKind(kind) {
        this.homeTab = null;
        this.setFilter({ type: 'sale', kind: normalizeHistoryKind(kind) });
        this.refreshHistory();
    }

    /**
     * The filter button's count (filters not at their default: period, Sale Type, voided bills shown)
     * and the voided switch (shown only when the list has voided bills).
     */
    static syncFilterBadge() {
        const n = historyFilterCount({ preset: this.getFilter().preset, kind: this.shownKind() }, { voidedOn: this.pageVoided.length > 0 });
        syncFilterCount('historyFilterBtn', 'historyFilterCount', n);
        const field = document.getElementById('historyVoidedField');
        if (field) field.hidden = !this.voidedCount;
        const text = document.getElementById('historyVoidedText');
        if (text) text.textContent = t('ui.void.show', { count: this.voidedCount });
        const toggle = /** @type {?HTMLInputElement} */ (document.getElementById('historyVoidedToggle'));
        if (toggle) toggle.checked = this.pageVoided.length > 0;
    }

    /**
     * Empty-list message; mentions the loaded window when older bills may exist.
     * @param {string} type
     * @param {string} searchTerm
     * @returns {string} plain text (caller escapes)
     */
    static emptyMessage(type, searchTerm) {
        if (searchTerm && searchTerm.trim()) return t('ui.history.no_results_for', { searchTerm });
        const nounType = type === 'sale' && this.pageKind !== 'all' ? this.pageKind : type;
        const noun = t(NOUN_KEYS[nounType] || NOUN_KEYS.purchase);
        const r = this.activeRange;
        if (this.rangeGap && (this.rangeGap.kind === 'confirm' || (r.to !== null && r.to <= historyLoadedFrom()))) {
            const date = formatWindowDate(historyLoadedFrom());
            return t('ui.history.not_loaded_tap_load_older', { date });
        }
        if (r.from !== null || r.to !== null) {
            return t('ui.history.none_in_period', { noun });
        }
        if (!isFullHistoryLoaded()) {
            return t('ui.history.none_since', { noun, date: formatWindowDate(historyLoadedFrom()) });
        }
        return t('ui.history.none_yet', { noun });
    }

    /**
     * Infinite scroll sentinel (loads one older month at a time) and the
     * "Search older bills" footer shown while searching a partial window.
     */
    static updateOlderHistoryUi() {
        const list = document.getElementById('historyList');
        if (!list) return;

        addOpeningToggle(list, {
            id: 'historyOpeningToggle', count: this.openingCount, on: this.pageOpenings.length > 0,
            onToggle: () => this.toggleOpenings()
        });
        const ranged = this.activeRange.from !== null || this.activeRange.to !== null;
        attachOlderHistoryScroll(list, {
            noun: 'bills',
            // Older months load only once every loaded bill is on screen.
            enabled: () => !this.activeSearch && !this.hasHiddenBills() && !ranged,
            onLoaded: () => this.refreshHistory()
        });
        // Only while bills older than the live window are on screen.
        const shown = [...this.pageOpenings, ...this.pageVoided, ...this.pageBills.slice(0, this.visibleCount)];
        renderStaleHistoryHint(list, {
            id: 'historyStaleHint',
            onRefreshed: () => this.refreshHistory(),
            isRelevant: (info) => shown.some(b => { const ms = billTimeMs(b); return ms !== null && ms < info.liveFrom; })
        });
        this.renderRangeGap(list);

        let footer = document.getElementById('historySearchFooter');
        if (!footer) {
            footer = document.createElement('div');
            footer.id = 'historySearchFooter';
            footer.className = 'history-search-footer';
            list.parentNode?.appendChild(footer);
        }
        if (!this.activeSearch || ranged || (isFullHistoryLoaded() && !this.searchingOlder)) {
            footer.hidden = true;
            footer.textContent = '';
            return;
        }
        footer.hidden = false;
        footer.textContent = '';
        const text = document.createElement('span');
        text.textContent = t('ui.history.matches_since', { date: formatWindowDate(historyLoadedFrom()) });
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn btn-tonal btn-sm';
        btn.disabled = this.searchingOlder;
        btn.textContent = t(this.searchingOlder ? 'ui.history.searching_older' : 'ui.history.search_older');
        btn.addEventListener('click', () => this.searchOlderBills());
        footer.append(text, ' ', btn);
    }

    /**
     * Load the full history (explicit user action — expensive) and re-run
     * the current search over it.
     * @async
     */
    static async searchOlderBills() {
        if (this.searchingOlder) return;
        this.searchingOlder = true;
        this.updateOlderHistoryUi();
        try {
            const covered = await ensureHistoryFrom(null);
            if (!covered) UIManager.showToast(t('msg.history.couldn_t_load_older_bills'));
        } catch (error) {
            console.error('Loading full history failed:', error);
            UIManager.showToast(t('msg.history.couldn_t_load_older_bills'));
        } finally {
            this.searchingOlder = false;
            this.refreshHistory();
        }
    }

    /**
     * Resolve a viewBill reference ("id:<id>" from the list, or a legacy
     * numeric index) to the bill's current index in `history`.
     * @param {Array<Object>} history
     * @param {string|number} ref
     * @returns {number}
     */
    static resolveBillIndex(history, ref) {
        if (typeof ref === 'string' && ref.startsWith('id:')) {
            return findBillIndex(history, ref.slice(3));
        }
        const index = Number(ref);
        return Number.isInteger(index) ? index : -1;
    }

    static async viewBill(ref, type = 'purchase') {
        if (!BILL_STATE[type]) {
            UIManager.showModal(t('msg.history.unknown_bill_type', { type }));
            return;
        }
        // Bills that count and voided ones (#75)
        const history = billPool(type);
        const index = this.resolveBillIndex(history, ref);
        const bill = history[index];
        
        if (!bill) {
            UIManager.showModal(t('msg.common.bill_not_found'));
            return;
        }
        
        // Store bill index, id and type for edit/delete (id re-resolves the
        // index later in case the arrays shifted in between)
        window.currentBillIndex = index;
        window.currentBillId = bill.id;
        window.currentBillType = type;
        
        const totalPackets = bill.totalPackets || 0;
        const isPurchase = type === 'purchase';
        
        // Build weight breakdown (purchases and sales)
        let weightBreakdownHTML = '';
        bill.items.forEach(item => {
            // Only show weight breakdown if there are 2 or more packets
            if (item.weights && item.weights.length >= 2) {
                const weightsDisplay = item.weights.map(w => `<span class="bill-view-w">${Helpers.escapeHtml(formatWeight(w))}</span>`).join(' ');
                weightBreakdownHTML += `
                    <div class="row bill-view-weight">
                        <div class="row-main">
                            <div class="row-title">${Helpers.escapeHtml(lineName(item))} (${Helpers.escapeHtml(tn('ui.history.packets_kg', item.weights.length, { packets: item.weights.length, kg: formatWeight(item.qty) }))})</div>
                            <div class="bill-view-weights">${weightsDisplay}</div>
                        </div>
                    </div>
                `;
            }
        });
        
        // Build items table; a kind whose rates the role doesn't see shows kg only (D-079: a line's amount gives its rate)
        const showRates = billingSeesRates(type);
        const itemsHTML = bill.items.map(item => `
            <tr>
                <td>${Helpers.escapeHtml(lineName(item))}</td>
                ${showRates ? `<td class="num">${toMoney(item.rate) === null ? '—' : formatAmount(item.rate, 'rate')}</td>` : ''}
                <td class="num">${formatKg(item.qty || item.quantity)}</td>
                ${showRates ? `<td class="num"><strong>${(toMoney(item.total) ?? toMoney(item.amount)) === null ? '—' : formatAmount(toMoney(item.total) ?? toMoney(item.amount), { exact: true })}</strong></td>` : ''}
            </tr>
        `).join('');
        
        // Paid at save, paid later, written off and still due add up to the total (T18 on Today shows the same parts)
        // A voided bill counts nowhere, but its details still show what was paid (it may need refunding)
        const voidPay = isActiveBill(bill) ? null : readPayment(bill);
        const parts = voidPay
            ? { atSave: { cash: voidPay.cash, online: voidPay.online }, later: { cash: 0, online: 0, total: 0 }, writtenOff: 0, due: 0 }
            : paymentBreakdown(bill);
        const afterSave = parts.later.total > 0 || parts.writtenOff > 0 || (parts.adjusted || 0) > 0;
        const payRow = (key, value, split = false, due = false) => `
                    <div class="row">
                        <div class="row-main">
                            <div>${L(key)}</div>
                            ${split ? `<div class="row-meta">${moneyInText(t('ui.history.paid_later_split', { cash: formatRupees(parts.later.cash), online: formatRupees(parts.later.online) }), [parts.later.cash, parts.later.online])}</div>` : ''}
                        </div>
                        ${payAmountHtml(bill, value, due)}
                    </div>`;
        const paymentHTML = (parts.atSave.online > 0 || parts.atSave.cash > 0 || afterSave || parts.due > 0) ? `
            <section class="bill-view-sec">
                <h3 class="bill-view-title">${L('ui.history.payment_details')}</h3>
                ${parts.atSave.online > 0 ? payRow(afterSave ? 'ui.history.online_at_save' : 'ui.history.online', parts.atSave.online) : ''}
                ${parts.atSave.cash > 0 ? payRow(afterSave ? 'ui.history.cash_at_save' : 'ui.history.cash', parts.atSave.cash) : ''}
                ${parts.later.total > 0 ? payRow('ui.history.paid_later', parts.later.total, true) : ''}
                ${parts.writtenOff > 0 ? payRow('ui.history.written_off', parts.writtenOff) : ''}
                ${(parts.adjusted || 0) > 0 ? payRow('ui.history.adjusted_advance', parts.adjusted) : ''}
                ${parts.due > 0 ? payRow('ui.history.due', parts.due, false, true) : ''}
            </section>
        ` : '';
        // Each later payment of a wholesale bill: date, who, written off (as the Wholesale page showed, F14)
        const paymentsListHTML = type === 'wholesale' && Array.isArray(bill.payments) && bill.payments.length ? `
            <section class="bill-view-sec bill-view-payments">
                <h3 class="bill-view-title">${L('ui.wholesale.payment_history')}</h3>
                ${bill.payments.map(p => `
                    <div class="row">
                        <span class="row-main">${Helpers.escapeHtml(p.date)}${p.recordedBy ? ` ${L('ui.wholesale.by_name', { name: p.recordedBy })}` : ''}${p.kind === 'writeOff' ? ` — ${L('ui.wholesale.written_off', { reason: p.reason || '' })}` : ''}</span>
                        <strong class="row-amt">${moneyHtml(p.amount)}</strong>
                    </div>
                `).join('')}
            </section>
        ` : '';
        const billNumber = bill.billNumber || (typeof bill.id === 'string' ? bill.id.substring(0, 8) : bill.id);
        // A bill that stores no amount shows "—", not ₹0 (#80)
        const known = hasBillAmount(bill);
        const shownDate = billRowDate(bill);
        
        const content = `
            <div class="bill-view${isPurchase ? '' : ' is-sale'}">
                ${voidedBannerHtml(bill)}
                <div class="panel">
                <div class="panel-pad bill-view-head">
                    <div class="bill-view-sum hero-num">${known ? moneyHtml(billTotal(bill)) : Helpers.escapeHtml(UNKNOWN_AMOUNT)}</div>
                    ${paidSoFar(parts) > 0 || parts.due > 0 ? `<div class="bill-view-paid">${[
                        paidSoFar(parts) > 0 ? `<span>${L('ui.history.chip_paid', { amount: formatAmount(paidSoFar(parts)) })}</span>` : '',
                        parts.due > 0 ? `<span>${L('ui.history.badge_due', { amount: formatAmount(parts.due) })}</span>` : ''
                    ].filter(Boolean).join('<span aria-hidden="true"> · </span>')}</div>` : ''}
                    <div class="row-meta">${Helpers.escapeHtml(shownDate.text)}${shownDate.bad ? badDateBadgeHtml() : ''}</div>
                </div>
                ${billNoteHtml(bill)}
                
                ${weightBreakdownHTML ? `
                    <section class="bill-view-sec">
                    <h3 class="bill-view-title">${L('ui.history.weight_breakdown')}</h3>
                    ${weightBreakdownHTML}
                    </section>
                ` : ''}
                ${isPurchase ? '<div id="billWeightsPhoto" hidden></div>' : ''}
                
                <section class="bill-view-sec">
                <h3 class="bill-view-title">${L(isPurchase ? 'ui.common.bill_items' : 'ui.history.sale_items')}</h3>
                <table class="table bill-view-items">
                    <thead>
                        <tr>
                            <th>${L('ui.common.item_2')}</th>
                            ${showRates ? `<th class="num">${L('ui.history.rate_rs')}</th>` : ''}
                            <th class="num">${L('ui.history.qty_kg')}</th>
                            ${showRates ? `<th class="num">${L('ui.history.total_rs')}</th>` : ''}
                        </tr>
                    </thead>
                    <tbody>
                        ${itemsHTML}
                    </tbody>
                </table>
                
                <div class="bill-view-packets">
                    ${L('ui.billing.total_packets')} <strong>${Helpers.escapeHtml(totalPackets)}</strong>
                </div>
                </section>
                
                <section class="bill-view-sec">
                    ${isPurchase ? `
                        <div class="row bill-view-total">
                            <span class="row-main">${L('ui.billing.purchase_total')}</span>
                            <strong class="row-amt">${known ? moneyHtml(billLineTotal(bill, true)) : Helpers.escapeHtml(UNKNOWN_AMOUNT)}</strong>
                        </div>
                        
                        ${billLabour(bill) > 0 ? `
                            <div class="row bill-view-total">
                                <span class="row-main">${L('ui.history.labour')}</span>
                                <strong class="row-amt">${moneyHtml(billLabour(bill))}</strong>
                            </div>
                            
                            <div class="row bill-view-total bill-view-grand">
                                <span class="row-main">${L('ui.billing.total_payable')}</span>
                                <strong class="row-amt">${known ? moneyHtml(billTotal(bill)) : Helpers.escapeHtml(UNKNOWN_AMOUNT)}</strong>
                            </div>
                        ` : ''}
                    ` : `
                        <div class="row bill-view-total">
                            <span class="row-main">${L('ui.billing.sale_total')}</span>
                            <strong class="row-amt">${known ? moneyHtml(saleLabour(bill) > 0 ? billLineTotal(bill, false) : billTotal(bill)) : Helpers.escapeHtml(UNKNOWN_AMOUNT)}</strong>
                        </div>
                        ${saleLabour(bill) > 0 ? `
                            <div class="row bill-view-total">
                                <span class="row-main">${L('ui.history.labour')}</span>
                                <strong class="row-amt">${moneyHtml(saleLabour(bill))}</strong>
                            </div>
                            
                            <div class="row bill-view-total bill-view-grand">
                                <span class="row-main">${L('ui.billing.total_receivable_label')}</span>
                                <strong class="row-amt">${moneyHtml(billTotal(bill))}</strong>
                            </div>
                        ` : ''}
                    `}
                </section>
                
                ${paymentHTML}
                ${paymentsListHTML}
                </div>
                ${editsRowHtml(bill, 'history.showEdits()')}
                <details class="panel bill-view-more">
                    <summary class="row">${L('ui.history.record_details')}</summary>
                    <div class="bill-view-info">
                    <div class="row">
                        <span class="row-main">${L('ui.history.bill_no')}</span>
                        <strong class="bill-view-no">#${Helpers.escapeHtml(billNumber)}</strong>
                    </div>
                    ${bill.createdByName || bill.userName ? `
                        <div class="row">
                            <span class="row-main">${L('ui.history.created_by')}</span>
                            <span>${Helpers.escapeHtml(bill.createdByName || bill.userName)}</span>
                        </div>
                    ` : ''}
                    ${billTimesHtml(bill)}
                    ${billTraceId(bill, type) ? `
                        <div class="row bill-trace-row">
                            <span class="row-main">${L('ui.status.trace_id')}</span>
                            <span class="bill-trace"><code lang="zxx" translate="no">${Helpers.escapeHtml(billTraceId(bill, type))}</code>
                                <button type="button" class="btn btn-ghost btn-sm bill-trace-copy" data-onclick="history.copyTraceId()">${L('ui.status.copy_short')}</button></span>
                        </div>
                    ` : ''}
                    </div>
                </details>
            </div>
        `;
        
        document.getElementById('billDetailsContent').innerHTML = content;
        setBillDetailsTitle(billNumber, bill.customerName);
        
        // Edit / Void only while this user may still change the bill (#87 edit window, #84, #75)
        const who = { uid: AppState.currentUser?.uid, role: AppState.userRole, raw: AppState.settings?.roleAccess };
        setBillActions(bill, who);
        if (isActiveBill(bill) && AppState.userRole !== 'owner' && !withinBillEditWindow(bill, who)) {
            document.getElementById('billDetailsContent').insertAdjacentHTML('beforeend',
                `<div class="notice bill-window-note">${icon('lock', 'i-sm')}<span class="grow">${L('msg.roles.edit_window_closed', { days: accessFor(AppState.userRole, who.raw).editDays })}</span></div>`);
        }
        this.renderPrintStatus();
        if (!showRates) ['billReprintBtn', 'billShareBtn'].forEach(id => { const b = document.getElementById(id); if (b) { b.hidden = true; b.style.display = 'none'; } });
        
        UIManager.openSheet(document.getElementById('billDetailsOverlay'));
        // D-113: the weights photo, only on the phone that took it
        if (isPurchase) showBillWeightPhotos(bill, document.getElementById('billWeightsPhoto'));
    }

    /** Copies the open bill's trace id (#119): kind letter + document id, no name or amount. */
    static async copyTraceId() {
        const bill = billPool(window.currentBillType).find(b => String(b.id) === String(window.currentBillId));
        const id = billTraceId(bill, window.currentBillType);
        if (!id) return;
        try {
            await navigator.clipboard.writeText(id);
            UIManager.showToast(t('msg.status.trace_copied', { id }), 'success');
        } catch (_) {
            UIManager.showModal(id);
        }
    }

    static closeBillDetails() {
        UIManager.closeSheet(document.getElementById('billDetailsOverlay'));
    }

    /**
     * "View changes" in the bill details (#121): reads the open bill's edit records
     * (one read each) the first time, then shows / hides them.
     */
    static async showEdits() {
        const list = document.getElementById('billEditsList');
        const toggle = document.getElementById('billEditsToggle');
        const current = this.currentBill();
        if (!list || !current) return;
        if (!list.hidden) {
            list.hidden = true;
            if (toggle) toggle.textContent = t('ui.edits.view_changes');
            return;
        }
        list.hidden = false;
        if (toggle) toggle.textContent = t('ui.edits.hide_changes');
        if (list.dataset.loaded === String(current.bill.id)) return;
        list.textContent = t('ui.edits.loading');
        try {
            // A reason saved in the other language is recognised with both catalogues (#59)
            const [edits] = await Promise.all([FirebaseService.loadBillEdits(BILL_COLLECTION[current.type], current.bill), loadAllCatalogues()]);
            renderEditsList(list, edits);
            list.dataset.loaded = String(current.bill.id);
        } catch (error) {
            console.error('Loading bill edits failed:', error);
            list.textContent = t('ui.edits.load_failed');
        }
    }

    /**
     * Void the open bill (#75): who may (canVoidBillWith), not with later payments
     * (voidBlocker), needs the internet; the reason is optional. Shown as Delete: the bill stays in History
     * under Deleted and stops counting everywhere.
     */
    static async confirmVoidBill() {
        if (Helpers.isBusy('bill-void')) return;
        const current = this.currentBill();
        if (!current) {
            this.closeBillDetails();
            UIManager.showToast(t('msg.common.bill_not_found'));
            return;
        }
        const { bill, type } = current;
        const uid = AppState.currentUser?.uid;
        const who = { uid, role: AppState.userRole, raw: AppState.settings?.roleAccess };
        if (!canVoidBillWith(bill, who)) {
            const mine = !!bill.userId && bill.userId === uid;
            if (mine && isActiveBill(bill)) SecurityMonitor.noteOldBillTry(bill, type, 'void');
            UIManager.showToast(!isActiveBill(bill) ? t('msg.void.already')
                : mine ? t('msg.roles.edit_window_closed', { days: accessFor(AppState.userRole, who.raw).editDays })
                    : t('msg.history.only_person_who_created_bill'));
            return;
        }
        if (voidBlocker(bill) === 'payments') {
            UIManager.showModal(t('msg.void.has_payments'), t('ui.void.title'));
            return;
        }
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            UIManager.showToast(t('msg.void.needs_internet'));
            return;
        }
        const reason = await askVoidReason();
        if (reason === null) return;
        await Helpers.runExclusive('bill-void', '#billVoidBtn', () => this.voidBill(type, bill, reason));
    }

    /** @private */
    static async voidBill(type, bill, reason) {
        try {
            UIManager.showLoading();
            // The audit entry lands with the void (D-3)
            await FirebaseService.voidBill(BILL_COLLECTION[type], bill, reason, {
                audit: AuditService.entry(AuditService.ACTIONS.VOID_BILL, {
                    billId: bill.id != null ? String(bill.id) : null,
                    billNumber: bill.billNumber || 'N/A',
                    billType: type,
                    amount: billTotal(bill),
                    customer: bill.customerName || 'N/A',
                    reason: reason || null
                })
            });
            this.afterBillRemoved();
            UIManager.hideLoading();
            UIManager.showToast(t('msg.void.done'));
        } catch (error) {
            console.error('Error voiding bill:', error);
            UIManager.hideLoading();
            const key = await refusedForClock(error) ? 'msg.common.phone_clock_wrong_save'
                : error?.code === 'has-payments' ? 'msg.void.has_payments'
                : error?.code === 'already-voided' ? 'msg.void.already'
                    : (error?.code === 'unavailable' || (typeof navigator !== 'undefined' && navigator.onLine === false)) ? 'msg.void.needs_internet'
                        : 'msg.void.failed';
            UIManager.showToast(t(key));
        }
    }

    /** Closes the details and refreshes what a voided or deleted bill changes. @private */
    static afterBillRemoved() {
        this.closeBillDetails();
        this.refreshHistory();
        window.app?.wholesaleSales?.renderHistory?.();
        FirebaseService.calculateStock()
            .then(stock => { AppState.stock = stock; })
            .catch(error => console.error('Stock recalculation after void failed:', error));
        window.app?.outstanding?.renderDue?.();
    }

    /** Owner only: delete a voided bill for good (test data, mistakes). */
    static async confirmDeleteBill() {
        const current = this.currentBill();
        if (!current || !canDeleteBillWith(current.bill, { role: AppState.userRole })) {
            UIManager.showToast(t('msg.common.bill_not_found'));
            return;
        }
        const confirmed = await UIManager.showModal(
            t('msg.void.delete_confirm'),
            t('msg.history.delete_bill'),
            true,
            { confirmLabel: t('ui.void.delete_permanently'), danger: true }
        );
        if (confirmed) await this.deleteBill();
    }

    static async deleteBill() {
        const current = this.currentBill();
        if (!current || !canDeleteBillWith(current.bill, { role: AppState.userRole })) {
            this.closeBillDetails();
            UIManager.showToast(t('msg.common.bill_not_found'));
            return;
        }
        const { bill, type } = current;
        try {
            UIManager.showLoading();
            await FirebaseService.deleteVoidedBill(BILL_COLLECTION[type], bill, {
                audit: AuditService.entry(type === 'purchase' ? AuditService.ACTIONS.DELETE_BILL : AuditService.ACTIONS.DELETE_SALE, {
                    billNumber: bill.billNumber || 'N/A',
                    amount: billTotal(bill),
                    customer: bill.customerName || 'N/A',
                    voided: true
                })
            });
            this.afterBillRemoved();
            UIManager.hideLoading();
            UIManager.showToast(t('msg.void.deleted'));
        } catch (error) {
            console.error('Error deleting bill:', error);
            UIManager.hideLoading();
            // Refused by the rules (only the owner deletes, and only a voided bill: #75)
            UIManager.showToast(t(await refusedForClock(error) ? 'msg.common.phone_clock_wrong_save'
                : error?.code === 'permission-denied' ? 'msg.void.delete_refused' : 'msg.history.failed_delete_bill'));
        }
    }

    static searchHistory(searchTerm) {
        const clear = document.getElementById('historySearchClear');
        if (clear) clear.hidden = !String(searchTerm || '').trim();
        this.renderHistory(this.getFilter().type, searchTerm);
    }

    static clearSearch() {
        const input = /** @type {?HTMLInputElement} */ (document.getElementById('historySearch'));
        if (input) {
            input.value = '';
            input.focus();
        }
        this.searchHistory('');
    }

    static refreshHistory() {
        const searchInput = document.getElementById('historySearch');
        this.searchHistory(searchInput ? searchInput.value : '');
    }

    /**
     * Tab (Purchase / Sale / Wholesale). Keeps the search text and date range so they work
     * together; the tab is remembered on this device.
     * @param {string} type
     */
    static filterHistory(type) {
        // A tab tapped during a link's visit (Wholesale bills) starts from the user's own Type
        const home = this.homeTab;
        this.homeTab = null;
        this.setFilter({ ...(home ? { kind: home.kind } : {}), ...this.tabPatch(type) });
        this.refreshHistory();
    }

    /** Date preset select (all/today/yesterday/week/month/lastMonth/custom). */
    static setDatePreset(preset) {
        const patch = { preset };
        if (preset === 'custom' && !this.getFilter().from && !this.getFilter().to) {
            patch.from = patch.to = todayLocalISO();
        }
        this.setFilter(patch);
        this.showRangeHint('');
        this.refreshHistory();
    }

    /**
     * Apply the custom From/To dates (Apply button). Invalid or half-typed
     * dates are rejected with a hint; loading many months older than the
     * window asks first. Nothing is saved or loaded unless it passes.
     * @param {string} [from] - defaults to the From input
     * @param {string} [to] - defaults to the To input
     * @returns {Promise<boolean>} true when applied
     */
    static async applyCustomRange(from, to) {
        if (from === undefined) from = document.getElementById('historyFromDate')?.value || '';
        if (to === undefined) to = document.getElementById('historyToDate')?.value || '';
        const check = validateCustomRange(from, to);
        this.showRangeHint(check.ok ? '' : check.error);
        if (!check.ok) return false;
        const range = resolveHistoryRange('custom', new Date(), check);
        if (range.from !== null) {
            if (!(await this.confirmOlderLoad(range.from))) return false;
            if (this.confirmedFrom === null || range.from < this.confirmedFrom) this.confirmedFrom = range.from;
        }
        this.setFilter({ preset: 'custom', from: check.from, to: check.to });
        this.refreshHistory();
        return true;
    }

    /** @deprecated kept for callers of the old API; same as applyCustomRange */
    static setCustomRange(from, to) {
        return this.applyCustomRange(from || '', to || '');
    }

    /** Bilingual validation hint under the custom range inputs. */
    static showRangeHint(text) {
        const hint = document.getElementById('historyRangeHint');
        if (!hint) return;
        hint.textContent = text || '';
        hint.hidden = !text;
    }

    /**
     * Ask before loading many months older than the loaded window (data use).
     * @param {number} fromMs
     * @returns {Promise<boolean>} true = go ahead
     */
    static async confirmOlderLoad(fromMs) {
        const cutoff = historyCutoff(AppState.userRole, AppState.settings?.roleAccess);
        const months = olderMonthsToLoad(cutoff === null ? fromMs : Math.max(fromMs, cutoff), historyLoadedFrom());
        if (months <= WIDE_LOAD_MONTHS) return true;
        return !!(await UIManager.showModal(
            t('msg.history.will_load_months_older_bills', { months }),
            t('msg.history.load_older_bills'),
            true,
            { confirmLabel: t('ui.confirm.load_bills') }
        ));
    }

    /** "Bills before <date> aren't loaded — Load older" row for an unloaded range part. */
    static renderRangeGap(list) {
        let row = document.getElementById('historyRangeGap');
        if (!this.rangeGap) {
            row?.remove();
            return;
        }
        if (!row) {
            row = document.createElement('div');
            row.id = 'historyRangeGap';
            row.className = 'history-search-footer history-range-gap';
        }
        if (row.previousElementSibling !== list) list.after(row);
        const date = formatWindowDate(historyLoadedFrom());
        row.textContent = '';
        const text = document.createElement('span');
        text.textContent = t('ui.history.bills_before_not_loaded', { date });
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn btn-tonal btn-sm';
        btn.disabled = this.loadingGap;
        btn.textContent = t(this.loadingGap ? 'ui.history.loading' : 'ui.history.load_older');
        btn.addEventListener('click', () => this.loadRangeGap());
        row.append(text, ' ', btn);
    }

    /**
     * "Load older": a wide From range loads after the confirm; a To-only range
     * loads back to the month of its To date (confirming if that is wide), or
     * one more month when the window already reaches it.
     */
    static async loadRangeGap() {
        const gap = this.rangeGap;
        if (!gap || this.loadingGap) return;
        if (gap.kind === 'confirm') {
            if (!(await this.confirmOlderLoad(gap.from))) return;
            this.confirmedFrom = gap.from;
            this.refreshHistory();
            return;
        }
        this.loadingGap = true;
        this.refreshHistory();
        try {
            const to = this.activeRange.to;
            const target = to !== null ? monthStart(0, new Date(to - 1)).getTime() : null;
            if (target !== null && needsHistoryFrom(target)) {
                if (await this.confirmOlderLoad(target)) {
                    const covered = await ensureHistoryFrom(target);
                    if (!covered) UIManager.showToast(t('msg.history.couldn_t_load_older_bills'));
                }
            } else {
                await loadOlderHistory(1);
            }
        } catch (error) {
            console.error('Loading older bills failed:', error);
            UIManager.showToast(t('msg.history.couldn_t_load_older_bills'));
        } finally {
            this.loadingGap = false;
            this.refreshHistory();
        }
    }

    /** Reflect the remembered filter in the History controls. */
    static syncFilterUi() {
        const filter = this.getFilter();
        const tab = this.shownTab();
        document.querySelectorAll('#history .history-type-filter [data-type]').forEach(btn => {
            const active = btn.dataset.type === tab;
            btn.classList.toggle('active', active);
            btn.setAttribute('aria-pressed', active ? 'true' : 'false');
        });
        // Sale Type: only on Sale, only for a role that may see wholesale bills
        const kindField = document.getElementById('historyKindField');
        if (kindField) kindField.hidden = tab !== 'sale' || !this.canSeeWholesale();
        const kind = this.shownKind();
        document.querySelectorAll('#history .history-kind-filter [data-kind]').forEach(btn => {
            const active = /** @type {HTMLElement} */ (btn).dataset.kind === kind;
            btn.classList.toggle('active', active);
            btn.setAttribute('aria-pressed', active ? 'true' : 'false');
        });
        const preset = document.getElementById('historyDatePreset');
        if (preset && preset.value !== filter.preset) preset.value = filter.preset;
        const custom = document.getElementById('historyCustomRange');
        if (custom) custom.hidden = filter.preset !== 'custom';
        const from = document.getElementById('historyFromDate');
        const to = document.getElementById('historyToDate');
        // Only when the saved range changed: a live re-render must not wipe dates being typed.
        const key = `${filter.from}|${filter.to}`;
        if (from && to && (this.syncedRangeKey !== key || from.dataset.synced !== '1')) {
            from.value = filter.from;
            to.value = filter.to;
            from.dataset.synced = '1';
            this.syncedRangeKey = key;
        }
    }

    static syncedRangeKey = null;

    /**
     * Print / Share (D-044, owner only like every export): the day book of the days shown, named in the menu.
     * @param {{from: number|null, to: number|null}} range
     */
    static syncExportMenu(range) {
        const menu = document.getElementById('historyExportMenu');
        if (!menu) return;
        menu.hidden = !Exporter.allowed();
        const head = document.getElementById('historyExportPeriod');
        if (menu.hidden || !head) return;
        const lang = getLang();
        const { first, last } = dayBookSpan(range, new Date());
        const day = (iso) => formatDay(parseLocalDate(iso) || new Date(), { lang });
        head.textContent = `${t('ui.statements.day_book')} · ${first === last ? day(first) : `${day(first)} – ${day(last)}`}`;
    }

    /**
     * The day book of the days shown, by WhatsApp, Print / PDF or CSV (Statements' export code).
     * @param {'whatsapp'|'print'|'csv'} format
     */
    static exportDayBook(format) {
        document.getElementById('historyExportMenu')?.removeAttribute('open');
        const { first, last } = dayBookSpan(this.activeRange, new Date());
        return window.app?.statements?.exportDayBook(format, first, last);
    }

    /**
     * "12 bills · ₹4,500 · Due ₹300" under the search row (H-TOTAL: the counted bills listed; an
     * empty list without a search shows no line). The period leads only when it is not the default
     * (2026-12-04): "1 Oct 2026 – 22 Oct 2026 · 12 bills · ₹4,500".
     */
    static updateRangeLabel(range, count, sum = null) {
        const label = document.getElementById('historyRangeLabel');
        if (!label) return;
        const period = this.getFilter().preset !== DEFAULT_HISTORY_FILTER.preset ? formatHistoryRange(range) : '';
        const parts = count > 0 || this.activeSearch ? [period, t(count === 1 ? 'ui.outstanding.bills_one' : 'ui.outstanding.bills_many', { count })] : [];
        if (parts.length && sum && sum.count > 0) {
            parts.push(sum.unknown > 0 ? t('ui.history.list_total_unknown', { total: formatRupees(sum.total), n: sum.unknown }) : formatRupees(sum.total));
            if (sum.due > 0) parts.push(t('ui.history.list_due', { amount: formatRupees(sum.due) }));
        }
        label.textContent = parts.filter(Boolean).join(' · ');
        label.hidden = !parts.length;
    }

    /**
     * The bill open in the details overlay (re-resolved by id; arrays shift).
     * @returns {{bill: Object, type: string}|null}
     */
    static currentBill() {
        const type = window.currentBillType;
        if (!BILL_STATE[type]) return null;
        const history = billPool(type);
        const index = findBillIndex(history, window.currentBillId, window.currentBillIndex);
        const bill = history[index];
        return bill ? { bill, type } : null;
    }

    /**
     * Reprint the open bill with its own date and a "COPY / प्रति" mark.
     * Uses the normal print path (Bluetooth, else image preview with
     * share/download), works from cached bills offline, never changes the bill.
     */
    static async reprintBill() {
        const current = this.currentBill();
        if (!current) {
            UIManager.showToast(t('msg.common.bill_not_found'));
            return;
        }
        if (this.ratesHidden(current)) return;
        try {
            await PrinterService.printBill(buildReprintPayload(current.bill, current.type));
        } catch (error) {
            console.error('Reprint failed:', error);
            UIManager.showToast(t('msg.history.reprint_failed'));
        }
    }

    /**
     * The open bill's print status on this phone (#132). After a failed or
     * may-have-printed print: Print again (no COPY mark, the customer has no slip
     * yet); until printed: Mark printed by hand.
     */
    static renderPrintStatus() {
        const host = document.getElementById('billDetailsContent');
        const current = this.currentBill();
        host?.querySelector('#billPrintStatus')?.remove();
        if (!host || !current || !isActiveBill(current.bill) || isOpeningRecord(current.bill)) return;
        const st = printStatusOf(current.bill);
        const retry = !!st && (st.s === 'failed' || st.s === 'uncertain');
        const markHand = !st || st.s === 'failed' || st.s === 'uncertain';
        host.insertAdjacentHTML('beforeend', `
            <div class="bill-print-status" id="billPrintStatus" data-state="${Helpers.escapeHtml(st ? st.s : 'none')}">
                <span class="bill-print-status__text">${icon('printer', 'i-sm')} ${Helpers.escapeHtml(printStatusText(current.bill, (e) => PrinterService.errorText(e)))}</span>
                ${retry && billingSeesRates(current.type) ? `<button type="button" class="btn btn-sm" data-onclick="history.retryPrint()">${L('ui.print_status.retry')}</button>` : ''}
                ${markHand ? `<button type="button" class="btn btn-sm" data-onclick="history.markPrintedByHand()">${L('ui.print_status.mark_hand')}</button>` : ''}
            </div>`);
    }

    /**
     * Rates they can see (D-079): a bill of a kind whose rates the role doesn't see is not printed or shared
     * (the slip and the message carry every rate); says so.
     * @param {{type: string}} current
     * @returns {boolean} true when refused
     */
    static ratesHidden(current) {
        if (billingSeesRates(current.type)) return false;
        UIManager.showToast(t('msg.roles.rates_hidden'));
        return true;
    }

    static async retryPrint() {
        const current = this.currentBill();
        if (!current || this.ratesHidden(current)) return;
        try {
            await PrinterService.printBill({ ...buildReprintPayload(current.bill, current.type), isCopy: false });
        } catch (error) {
            console.error('Print again failed:', error);
            UIManager.showToast(t('msg.history.reprint_failed'));
        }
    }

    static markPrintedByHand() {
        const current = this.currentBill();
        if (!current) return;
        if (!recordPrint(current.bill, 'hand')) {
            UIManager.showToast(t(STORAGE_FULL_KEY), 'error');
            return;
        }
        UIManager.showToast(t('msg.print_status.marked'));
    }

    /** Share the open bill on WhatsApp: its receipt picture (bill date, COPY mark), or the text when `asText`. */
    static shareBill(asText = false) {
        const current = this.currentBill();
        if (!current) {
            UIManager.showToast(t('msg.common.bill_not_found'));
            return undefined;
        }
        if (this.ratesHidden(current)) return undefined;
        return shareBill(buildReprintPayload(current.bill, current.type), {
            type: current.type, text: buildBillShareText(current.bill, current.type, { catalogue: AppState.items }), asText
        });
    }

    /** Cards ⇄ Table (2026-12-04: an icon button in the search row on every screen), remembered on the device. */
    static toggleView() {
        this.readViewMode();
        this.viewMode = this.viewMode === 'card' ? 'table' : 'card';
        try { localStorage.setItem(HISTORY_VIEW_KEY, this.viewMode); } catch { /* storage blocked */ }
        this.refreshHistory();
    }

    /** The view remembered on this device, read once. */
    static readViewMode() {
        if (!this.viewModeRead) {
            this.viewModeRead = true;
            let saved = null;
            try { saved = localStorage.getItem(HISTORY_VIEW_KEY); } catch { /* storage blocked */ }
            if (saved === 'card' || saved === 'table') this.viewMode = saved;
        }
        this.syncViewButton();
    }

    /** The view button: pressed while the table is shown. */
    static syncViewButton() {
        const btn = document.getElementById('historyViewToggle');
        if (btn) btn.setAttribute('aria-pressed', this.viewMode === 'table' ? 'true' : 'false');
    }

    static renderHistoryTable(bills, type) {
        const container = document.getElementById("historyList");
        
        if (bills.length === 0 && this.pageOpenings.length === 0 && this.pageVoided.length === 0) {
            const searchInput = document.getElementById('historySearch');
            const searchTerm = searchInput ? searchInput.value : '';
            const searching = !!(searchTerm || '').trim();
            container.innerHTML = emptyState({ icon: 'receipt', title: this.emptyMessage(type, searchTerm), action: searching ? { onclick: 'history.clearSearch()', label: t('ui.common.clear_search') } : null });
            return;
        }

        container.innerHTML = billTableHtml(bills, {
            openings: this.pageOpenings,
            voided: this.pageVoided,
            typeTags: type === 'sale' && this.pageKind === 'all',
            groupOf: (bill) => this.groupHead(bill),
            onclickFor: (bill) => `history.viewBill('${billRef(bill)}', '${Helpers.escapeJsAttr(bill.type)}')`
        });
    }
}

// Data changes re-render this page (firestore-service.js emits, utils/events.js).
on(REFRESH.history, () => HistoryManager.refreshHistory());
// Only redraw an open History: a hidden one redraws when it is shown.
on(PRINT_STATUS_CHANGED, () => {
    if (document.getElementById('history')?.classList.contains('active')) HistoryManager.refreshHistory();
    if (document.getElementById('billDetailsOverlay')?.classList.contains('active')) HistoryManager.renderPrintStatus();
});
