/**
 * @fileoverview Insights page (D-052): looking things up. Two tabs, Items and Parties, each a one-line control
 * row and a table; a tap opens the item's page (its rate chart, kg bought and sold, profit by month, busy months,
 * buyers and suppliers, links) or the party's page. Actions live on Today (Needs attention), documents in
 * Statements. Every figure comes from utils/business-metrics.js; this module only renders.
 * @module modules/insights
 */

import { AppState } from '../utils/state.js';
import { Helpers } from '../utils/helpers.js';
import { FirebaseService } from '../firebase/firestore-service.js';
import { t, getLang } from '../i18n/index.js';
import { formatKg, moneyText, screenMinus, formatAmount, UNKNOWN_AMOUNT } from '../utils/money.js';
import { rateSummary } from '../utils/item-catalog.js';
import { caveatKey } from '../utils/takeaways.js';
import { formatMonth, formatDay, monthStart, endUpToNow } from '../utils/dates.js';
import { pickReplayBase } from '../utils/finance-calc.js';
import { historyLoadedFrom, isFullHistoryLoaded } from '../utils/history-window.js';
import { findDeadStock } from '../utils/dead-stock.js';
import { can, canOpenTab, canOpenSection, canOpenPage } from '../utils/role-access.js';
import {
    moneySummary, periodRange, comparisonRanges, change, itemSummary, belowCostCheck, partySummary, seasonIndex, seasonWindow,
    soldKgByMonth, roundTo, addsUp, fiscalYearLabel, stepDayOrWeek, itemsKg, itemsProfit, perKg, itemParties, partyItems, partyProfit,
    partyDues, averageDaysToPay, busyMonths
} from '../utils/business-metrics.js';
import { insightsSettings } from '../utils/insights-config.js';
import { getInsightsContext, setInsightsContext } from '../utils/insights-context.js';
import { figuresFromSnapshot, monthKeyOf, monthBounds, lastMonthKeys } from '../utils/month-snapshots.js';
import { seasonTip } from '../utils/rate-chart.js';
import { partyNameKey } from '../utils/parties.js';
import { MoneyManager } from './money.js';
import { barsSvg } from './money-view.js';
import { moneyHtml } from '../ui/components.js';
import { icon } from '../ui/icons.js';
import { warningNotesHtml } from '../ui/disclosure.js';
import { attachScrollCue } from '../ui/scroll-cue.js';
import { UIManager } from '../ui/ui-manager.js';
import { STORAGE_FULL_KEY } from '../utils/storage-full.js';
import { seesRates } from '../ui/rate-access.js';
import {
    compareBarHtml, writeBar, compareTarget, choosePreset, chooseCompare, applyDates, applySaved, saveCurrentRange,
    removeCurrentRange, periodText, presetSelectValue, toggleCompareBar
} from '../ui/period-compare.js';

const esc = (s) => Helpers.escapeHtml(String(s ?? ''));
/** Insights' on-screen minus is the true minus (−₹500). */
const TM = { trueMinus: true };
/** ₹ per kg on screen: at most one decimal, the true minus. */
const PER_KG = { upTo: 1, trueMinus: true };
const SECTIONS = ['items', 'parties', 'item', 'party'];
const LIST_SORTS = ['profit', 'kg', 'sales', 'margin'];
const PARTY_SORTS = ['amount', 'profit', 'due', 'last'];
const CHIPS = ['retail', 'wholesale', 'losing', 'dead'];
/** Old sections (To do, Seasons, Rate trends, Product traffic) and where they open now. */
const OLD_SECTIONS = { actions: 'items', seasons: 'items', trends: 'item', traffic: 'item' };
const NOT_SELLING_DAYS = 30;

/** Display name of an item row in the chosen language. */
const nameOf = (r) => (getLang() === 'hi' ? r.itemHi || r.item : r.item) || t('ui.insights.bill_adjustments');
const catalogueName = (item) => (item ? (getLang() === 'hi' ? item.hindiName || item.name : item.name) : '');
const arrowText = (c) => (c ? `${c.dir === 'up' ? '▲' : c.dir === 'down' ? '▼' : '＝'}${Math.abs(c.pct)}%` : '');
const arrowHtml = (c) => (c ? `<span class="ins-cmp ins-cmp-${esc(c.dir)}">${esc(arrowText(c))}</span>` : '');
const matches = (text, q) => !q || String(text || '').toLowerCase().includes(q);
const byNumber = (field, dir = -1) => (a, b) => {
    const x = a[field];
    const y = b[field];
    if (x === null || x === undefined) return y === null || y === undefined ? 0 : 1;
    if (y === null || y === undefined) return -1;
    return dir * (x - y);
};

export const InsightsManager = {
    section: 'items',
    /** Items: search text, sort and one chip (retail | wholesale | losing | dead, '' = all). */
    search: '',
    sort: 'profit',
    chip: '',
    /** Parties: customers or suppliers, search and sort. */
    partyKind: 'customers',
    partySearch: '',
    partySort: 'amount',
    /** The party page's party: { key, kind, name }. */
    party: null,
    /** Where ‹ goes back to from an item or party page (the sections they were opened from). */
    trail: [],
    rateTrends: null,

    init(route) {
        const old = OLD_SECTIONS[route];
        let section = old || route;
        if (!SECTIONS.includes(section)) section = this.section && SECTIONS.includes(this.section) ? this.section : 'items';
        if (section === 'item' && !this.currentItem() && this.mayOpen('items')) section = 'items';
        if (section === 'party' && !this.party) section = 'parties';
        this.section = section;
        // Only the old Reports switch (no Insights switch): the item page alone
        if (!this.mayOpen(this.section)) this.section = this.mayOpen('items') ? 'items' : 'item';
        if (this.section === 'items' || this.section === 'parties') this.trail = [];
        if (this.section !== 'item' && this.rateTrends) this.rateTrends.home();
        this.setupTaps();
        const sel = document.getElementById('insightsPreset');
        const { preset } = getInsightsContext();
        if (sel) sel.value = presetSelectValue(preset);
        this.render();
        MoneyManager.loadSnapshots().then(() => { if (this.isOpen()) this.render(); })
            .catch(e => console.error('Insights: month snapshots failed:', e));
    },

    setSection(section) {
        if (!['items', 'parties'].includes(section) || !this.mayOpen(section)) return;
        this.section = section;
        if (this.rateTrends) this.rateTrends.home();
        this.render();
    },

    /** Opens a section through the app's navigation (history, Back), or draws it here when there is none (tests). */
    go(section) {
        this.section = section;
        if (window.app?.nav?.showTab) return window.app.nav.showTab(`insights-${section}`);
        this.render();
        return undefined;
    },

    /** Item page (tap on an item anywhere): its rate chart and figures for the period (roles that may see Rate trends). */
    openItem(itemId, from = null) {
        if (!itemId || !this.mayItem()) return undefined;
        setInsightsContext({ itemId });
        this.remember(from);
        return this.go('item');
    },

    /** Party page: kind 'customers' or 'suppliers'. */
    openParty(key, kind = 'customers', from = null) {
        this.party = { key: partyNameKey(key || ''), kind: kind === 'suppliers' ? 'suppliers' : 'customers' };
        this.remember(from);
        return this.go('party');
    },

    remember(from) {
        this.trail.push(from || this.section);
        if (this.trail.length > 10) this.trail.shift();
    },

    /** ‹ on an item or party page: the page it was opened from (a list, or the other page). */
    back() {
        // Opened from another Insights screen: the browser's own Back, so history stays one entry per screen
        if (this.trail.length && typeof history !== 'undefined' && history.length > 1 && window.app?.nav?.showTab) {
            this.trail.pop();
            history.back();
            return undefined;
        }
        let to = this.trail.pop();
        // Opened from Items & rates (a fresh load, no history): back to that list
        if (to === 'rates' && window.app?.nav?.showTab) return window.app.nav.showTab('rates');
        if (!SECTIONS.includes(to) || to === this.section || (to === 'item' && !this.currentItem()) || (to === 'party' && !this.party)) to = this.section === 'party' ? 'parties' : 'items';
        return this.go(to);
    },

    setSearch(value) {
        this.search = String(value || '').trim().toLowerCase();
        this.renderItemsTable();
    },

    setSort(value) {
        this.sort = LIST_SORTS.includes(value) ? value : 'profit';
        this.renderItemsTable();
    },

    /** A chip toggles; `on` sets it (Today's "not selling" line). */
    setChip(chip, on = false) {
        this.chip = CHIPS.includes(chip) && (on || this.chip !== chip) ? chip : '';
        this.render();
    },

    setPartyKind(kind) {
        this.partyKind = kind === 'suppliers' ? 'suppliers' : 'customers';
        if (this.partyKind === 'suppliers' && this.partySort === 'profit') this.partySort = 'amount';
        this.render();
    },

    setPartySearch(value) {
        this.partySearch = String(value || '').trim().toLowerCase();
        this.renderPartiesTable();
    },

    setPartySort(value) {
        this.partySort = PARTY_SORTS.includes(value) ? value : 'amount';
        this.renderPartiesTable();
    },

    setPreset(preset) {
        choosePreset(preset);
        const sel = document.getElementById('insightsPreset');
        if (sel) sel.value = presetSelectValue(getInsightsContext().preset);
        this.render();
    },

    // Period B (#140), as on Money (shared context)
    setCompare(value) {
        chooseCompare(value);
        this.render();
    },

    applyDates(which) {
        if (!applyDates('insights', which)) UIManager.showToast(t('msg.cmp.pick_both_days'));
        this.render();
    },

    applySaved(id) {
        if (applySaved(id)) {
            const sel = document.getElementById('insightsPreset');
            if (sel) sel.value = presetSelectValue(getInsightsContext().preset);
        }
        this.render();
    },

    saveRange() {
        const res = saveCurrentRange();
        UIManager.showToast(t(res.ok ? 'msg.cmp.saved' : res.full ? STORAGE_FULL_KEY : 'msg.cmp.not_saved'));
        this.render();
    },

    removeRange() {
        removeCurrentRange();
        this.render();
    },

    /** Phone: opens / closes the compare controls (#92). */
    toggleCompare() {
        toggleCompareBar('insights');
    },

    step(dir) {
        const now = new Date();
        const r = this.range();
        const { preset } = getInsightsContext();
        const dayOrWeek = stepDayOrWeek(preset, dir, now);
        if (dayOrWeek) {
            setInsightsContext({ preset: dayOrWeek });
        } else if (/year$/.test(preset)) {
            setInsightsContext({ preset: dir < 0 ? 'last-year' : 'this-year' });
        } else if (/-fy$/.test(preset)) {
            setInsightsContext({ preset: dir < 0 ? 'last-fy' : 'this-fy' });
        } else {
            const from = Number.isFinite(r.from) ? new Date(r.from) : now;
            const target = monthStart(from, dir);
            if (target > now) return;
            const key = monthKeyOf(target.getTime());
            setInsightsContext({ preset: key === monthKeyOf(now.getTime()) ? 'this-month' : `month:${key}` });
        }
        const sel = document.getElementById('insightsPreset');
        if (sel) sel.value = presetSelectValue(getInsightsContext().preset);
        this.render();
    },

    cfg() { return insightsSettings(AppState.settings?.insights); },

    /** Section permission (Roles & access), e.g. 'profit'. */
    may(permission) { return can(AppState.userRole, permission, AppState.settings?.roleAccess); },

    /** The item page hosts the Rate trends view: its role rule applies (or the old Reports switch). */
    mayItem() { return canOpenSection('insights', 'item', AppState.userRole, AppState.settings?.roleAccess); },

    /** Without Insights' own switch only the item page may open (the old Reports switch, for Rate trends). */
    mayOpen(section) {
        const page = canOpenTab('insights', AppState.userRole, AppState.settings?.roleAccess);
        if (section === 'item') return page || this.mayItem();
        return page;
    },

    range() { return periodRange(getInsightsContext().preset, new Date(), this.cfg()); },

    currentItem() {
        const { itemId } = getInsightsContext();
        if (!itemId) return null;
        return (AppState.items || []).find(i => i.id === itemId) || { id: itemId, name: itemId, hindiName: '' };
    },

    showSection() {
        document.querySelectorAll('#insights [data-insights-pane]').forEach(el => { el.hidden = el.dataset.insightsPane !== this.section; });
        const list = this.section === 'items' || this.section === 'parties';
        const tabs = document.getElementById('insightsTabs');
        if (tabs) tabs.hidden = !list;
        const bar = document.getElementById('insightsBackBar');
        if (bar) bar.hidden = list;
        const mark = (sel, attr, value, aria = 'aria-pressed') => document.querySelectorAll(sel).forEach(b => {
            const on = b.dataset[attr] === value;
            b.classList.toggle('active', on);
            b.setAttribute(aria, String(on));
        });
        mark('#insights [data-insights-section]', 'insightsSection', this.section, 'aria-selected');
        document.querySelectorAll('#insights [data-insights-section]').forEach(b => { b.hidden = !this.mayOpen(b.dataset.insightsSection); });
        mark('#insights [data-ins-chip]', 'insChip', this.chip);
        mark('#insights [data-party-kind]', 'partyKind', this.partyKind);
        const sort = /** @type {?HTMLSelectElement} */ (document.getElementById('insightsSort'));
        if (sort) sort.value = this.sort;
        const psort = /** @type {?HTMLSelectElement} */ (document.getElementById('insightsPartySort'));
        if (psort) {
            const profit = psort.querySelector('option[value="profit"]');
            if (profit) profit.hidden = this.partyKind !== 'customers' || !this.may('profit');
            psort.value = this.partySort;
        }
    },

    covered(from) {
        if (isFullHistoryLoaded()) return true;
        return Number.isFinite(from) && from >= historyLoadedFrom();
    },

    input(from) {
        return {
            purchases: AppState.purchaseHistory || [],
            wholesaleSales: AppState.salesHistory || [],
            retailSales: AppState.retailSalesHistory || [],
            stockAdjustments: AppState.stockAdjustments || [],
            expenses: AppState.expensesHistory || [],
            withdrawals: AppState.withdrawalsHistory || [],
            items: AppState.items || [],
            base: pickReplayBase({ checkpoint: FirebaseService.getStockCheckpointState?.() || null, fullHistory: isFullHistoryLoaded(), from })
        };
    },

    /** Detailed summary of a range, or null when its bills are not on the phone. */
    summaryOf(range) {
        if (!range || !this.covered(range.from)) return null;
        return moneySummary(this.input(range.from), range, { detail: true });
    },

    /** The baseline of the ▲▼: period B when one is chosen, else the period before (CMP). */
    baseline(r) {
        const target = compareTarget(this.cfg());
        const range = target ? target.range : comparisonRanges(r).previous;
        return { m: this.summaryOf(range), label: target ? target.label : null };
    },

    isOpen() {
        const el = document.getElementById('insights');
        return !!el && el.classList.contains('active');
    },

    render() {
        if (!document.getElementById('insights')) return;
        if (this.section === 'item' && !this.currentItem() && this.mayOpen('items')) this.section = 'items';
        if (this.section === 'party' && !this.party) this.section = 'parties';
        this.showSection();
        const r = this.range();
        const label = document.getElementById('insightsPeriodLabel');
        if (label) label.textContent = this.periodLabel(r);
        // Compare (period B) moves the ▲▼ of Items only.
        const cmpOn = this.section === 'items';
        const show = (id, on) => { const el = document.getElementById(id); if (el) el.hidden = !on; };
        show('insightsCmpToggle', cmpOn);
        show('insightsCmpBar', true);
        writeBar('insightsCmpBar', compareBarHtml('insights', { compare: cmpOn }));
        const m = this.covered(r.from) ? moneySummary(this.input(r.from), r, { detail: true }) : null;
        this.current = { m, r };
        if (this.section === 'items') this.renderItems(m, r);
        if (this.section === 'parties') this.renderParties(m, r);
        if (this.section === 'item') this.renderItem(m, r);
        if (this.section === 'party') this.renderParty(m, r);
        this.renderChecks(this.section === 'items' || this.section === 'parties' ? m : null);
    },

    /** Same label as Money's period: this month so far reads "1–8 Dec 2026". */
    periodLabel(r) {
        const lang = getLang();
        const { preset } = getInsightsContext();
        if (r.month) {
            const label = formatMonth(r.from, { lang });
            if (preset !== 'this-month') return label;
            const day = new Date().getDate();
            return day === 1 ? formatDay(r.from, { lang }) : t('ui.money.month_to_date', { month: label, day });
        }
        if (r.custom || r.day || r.week) return periodText(r, preset, lang);
        if (preset === 'last-30') return t('ui.money.p_last_30');
        if (r.fy) return t('ui.money.fy_label', { years: fiscalYearLabel(r.fy) });
        return String(new Date(r.from).getFullYear());
    },

    notLoadedHtml(r) {
        return `<p class="empty">${esc(t('ui.money.older_not_loaded', { period: this.periodLabel(r) }))}</p>`;
    },

    // ---- Items

    itemType() { return this.chip === 'retail' || this.chip === 'wholesale' ? this.chip : 'both'; },

    /** Headline: Sales ₹ · Profit ₹ · Kg, each ▲▼ against the baseline (hidden when the baseline has no data). */
    headline(m, rows, base, baseRows) {
        const type = this.itemType();
        const sales = (x) => (type === 'both' ? x.M1.total : x.M1[type].total);
        const profit = (x, list) => {
            if (type === 'both') return x.M3.total;
            return itemsProfit(list);
        };
        const now = { sales: sales(m), profit: m.M2 === null ? null : profit(m, rows), kg: itemsKg(rows) };
        const then = base ? { sales: sales(base), profit: base.M2 === null ? null : profit(base, baseRows), kg: itemsKg(baseRows) } : null;
        const c = (k) => (then ? change(now[k], then[k]) : null);
        const tile = (labelKey, value, cmp, extra = '') => `<div class="metric ins-fig"${extra}><div class="metric-label">${esc(t(labelKey))}</div>`
            + `<div class="metric-value">${value}</div><div class="ins-head-cmp">${arrowHtml(cmp)}</div></div>`;
        return tile('ui.money.sales', moneyHtml(now.sales, TM), c('sales'))
            + (this.may('profit') ? tile('ui.money.profit', moneyHtml(now.profit, TM), c('profit'),
                ' data-perm="profit" data-metric-ref="M3" data-go="money-profit" role="button" tabindex="0"') : '')
            + tile('ui.insights.kg_sold', esc(formatKg(roundTo(now.kg))), c('kg'), ' data-metric-ref="I1"');
    },

    renderItems(m, r) {
        if (!m) {
            this.html('insightsHeadline', '');
            this.html('insightsItemsCaveats', '');
            this.html('insightsItemsTable', `<tbody><tr><td>${this.notLoadedHtml(r)}</td></tr></tbody>`);
            this.itemsData = null;
            return;
        }
        const type = this.itemType();
        const rows = itemSummary(m, { type });
        const base = this.baseline(r);
        const baseRows = base.m ? itemSummary(base.m, { type }) : [];
        this.html('insightsHeadline', this.headline(m, rows, base.m, baseRows));
        const below = new Set(this.may('profit') ? belowCostCheck(m).sure.map(b => b.itemKey) : []);
        this.itemsData = { m, rows, below, baseByKey: base.m ? new Map(baseRows.map(x => [x.itemKey, x])) : null, baseLabel: base.label };
        const unc = m.caveats.find(c => c.key === 'uncosted');
        this.html('insightsItemsCaveats', warningNotesHtml('insights-items', 'insightsItemsWarn', [unc && this.may('profit') ? `<div class="notice warn ins-caveat">${icon('triangle', 'i-sm')}<span class="grow"><span class="sr-only">⚠ </span>${esc(screenMinus(t(`ui.money.caveat_${caveatKey({ key: 'uncosted', estimate: unc.estimate })}`, { qty: unc.qty, amount: formatAmount(unc.estimate) })))}</span></div>` : '']));
        this.renderItemsTable();
        // Rate trends' stale-rate / discount marks need its code (no reads: memory and this phone's cache only)
        if (!this.rateTrends && this.mayItem()) {
            this.loadRateTrends().then(() => { if (this.section === 'items') this.renderItemsTable(); })
                .catch(e => console.warn('Insights: rate marks not loaded:', e?.message || e));
        }
    },

    /** An item's profit, or "Cost not known" when some of its kg were sold beyond stock (I1 costUnknown). */
    profitCell(x) {
        return x.costUnknown ? `<span class="ins-hint">${esc(t('ui.money.cost_unknown'))}</span>` : moneyHtml(x.profit, TM);
    },

    /** ⚠ / ▲ / ▼ beside an item: sold below cost this period, or Rate trends' stale rate / discount (memory only, no reads). */
    itemFlag(itemKey) {
        if (this.itemsData?.below.has(itemKey)) return { mark: '⚠', title: t('ui.insights.flag_below_cost') };
        const RT = this.rateTrends;
        const item = (AppState.items || []).find(i => i.id === itemKey);
        // Stale and discount marks compare every kind's rates: only for a role that sees them all (D-079)
        if (!RT || !item || !RT.meta || !['purchase', 'retail', 'wholesale'].every(k => seesRates(k))) return null;
        try {
            const f = RT.itemFlag(item);
            if (f === '⚠') return { mark: '⚠', title: t('ui.insights.flag_discount') };
            if (f) return { mark: '⚠', title: t('ui.insights.flag_stale') };
        } catch (_) { /* a flag is a hint only */ }
        return null;
    },

    deadRows() {
        try {
            return findDeadStock({
                stock: AppState.stock || {}, items: AppState.items || [],
                sources: { purchases: AppState.purchaseHistory, wholesaleSales: AppState.salesHistory, retailSales: AppState.retailSalesHistory },
                now: Date.now(), minDays: NOT_SELLING_DAYS, windowStart: isFullHistoryLoaded() ? 0 : historyLoadedFrom()
            });
        } catch (e) {
            console.warn('Insights: not selling not worked out:', e);
            return [];
        }
    },

    renderItemsTable() {
        const d = this.itemsData;
        const table = document.getElementById('insightsItemsTable');
        if (!d || !table) return;
        const q = this.search;
        const profitOn = d.m.M2 !== null && this.may('profit');
        const cmpOn = !!d.baseByKey;
        const cmpTitle = d.baseLabel ? t('ui.cmp.vs', { period: d.baseLabel }) : t('ui.insights.vs_before');
        const head = `<thead><tr><th>${esc(t('ui.insights.item'))}</th><th class="num">${esc(t('ui.insights.kg'))}</th>`
            + `<th class="num">${esc(t('ui.money.sales'))}</th>`
            + (profitOn ? `<th class="num" data-perm="profit">${esc(t('ui.money.profit'))}</th>` : '')
            + `<th class="num">${esc(t('ui.insights.per_kg'))}</th>`
            + (cmpOn ? `<th class="num" title="${esc(cmpTitle)}"><span aria-hidden="true">▲▼</span><span class="sr-only">${esc(cmpTitle)}</span></th>` : '')
            + '</tr></thead>';
        const nameCell = (key, name) => {
            const flag = key ? this.itemFlag(key) : null;
            return `<td class="ins-name">${flag ? `<span class="ins-flag" title="${esc(flag.title)}" aria-label="${esc(flag.title)}">${esc(flag.mark)}</span> ` : ''}${esc(name)}</td>`;
        };
        let body;
        if (this.chip === 'dead') {
            const lang = getLang();
            const list = this.deadRows().filter(x => matches(x.name, q) || matches(x.hindiName, q));
            body = list.map(x => `<tr data-item="${esc(x.itemId)}">${nameCell('', lang === 'hi' ? x.hindiName || x.name : x.name)}`
                + `<td class="num">${esc(formatKg(roundTo(x.quantity)))}</td><td class="num">—</td>${profitOn ? '<td class="num" data-perm="profit">—</td>' : ''}<td class="num">—</td>`
                + (cmpOn ? `<td class="num">${esc(x.daysSinceSale === null ? t('ui.insights.days_over', { n: NOT_SELLING_DAYS }) : t('ui.insights.days_short', { n: x.daysSinceSale }))}</td>` : '')
                + '</tr>').join('');
            if (!list.length) body = `<tr><td colspan="6">${esc(t('ui.insights.none_not_selling'))}</td></tr>`;
            this.html('insightsItemsTable', head + `<tbody>${body}</tbody>`);
            return;
        }
        let rows = d.rows.filter(x => matches(x.item, q) || matches(x.itemHi, q) || (!q && !x.itemKey));
        if (this.chip === 'losing') rows = rows.filter(x => x.itemKey && ((x.profit !== null && x.profit < 0) || d.below.has(x.itemKey)));
        const sortField = { profit: 'profit', kg: 'qty', sales: 'sales', margin: 'per100' }[this.sort];
        rows = rows.slice().sort(byNumber((this.sort === 'profit' || this.sort === 'margin') && !profitOn ? 'sales' : sortField));
        body = rows.map(x => {
            const c = cmpOn ? change(x.sales, d.baseByKey.get(x.itemKey)?.sales ?? null) : null;
            return `<tr${x.itemKey ? ` data-item="${esc(x.itemKey)}"` : ''}>${nameCell(x.itemKey, nameOf(x))}`
                + `<td class="num">${esc(formatKg(roundTo(x.qty)))}</td><td class="num">${moneyHtml(x.sales, TM)}</td>`
                + (profitOn ? `<td class="num" data-perm="profit">${this.profitCell(x)}</td>` : '')
                + `<td class="num">${moneyHtml(perKg(x.sales, x.qty), PER_KG)}</td>`
                + (cmpOn ? `<td class="num">${arrowHtml(c)}</td>` : '') + '</tr>';
        }).join('');
        if (!rows.length) body = `<tr><td colspan="6">${esc(t(d.rows.length ? 'ui.insights.no_match' : 'ui.insights.no_sales'))}</td></tr>`;
        this.html('insightsItemsTable', head + `<tbody>${body}</tbody>`);
        attachScrollCue(table.parentElement);
    },

    // ---- Parties

    partyRows(m, r) {
        const src = { purchases: AppState.purchaseHistory || [], wholesaleSales: AppState.salesHistory || [], retailSales: AppState.retailSalesHistory || [] };
        const customers = this.partyKind === 'customers';
        const rows = partySummary(src, customers ? 'sales' : 'purchases', r);
        const profits = customers && this.may('profit') ? partyProfit(m) : null;
        const dues = partyDues(customers ? [...src.retailSales, ...src.wholesaleSales] : src.purchases);
        return rows.map(p => ({ ...p, profit: profits ? (profits.get(p.key) ?? null) : null, due: dues.get(p.key) || 0 }));
    },

    /** Customers (I3) and suppliers (I4) each have their own table; one shows. */
    partyTableId() { return this.partyKind === 'customers' ? 'insightsCustomersTable' : 'insightsSuppliersTable'; },

    showPartyTable() {
        const cust = document.getElementById('insightsCustomersTable');
        const sup = document.getElementById('insightsSuppliersTable');
        if (cust) cust.hidden = this.partyKind !== 'customers';
        if (sup) sup.hidden = this.partyKind !== 'suppliers';
    },

    renderParties(m, r) {
        if (!m) {
            this.partiesData = null;
            this.showPartyTable();
            this.html(this.partyTableId(), `<tbody><tr><td>${this.notLoadedHtml(r)}</td></tr></tbody>`);
            return;
        }
        this.partiesData = { rows: this.partyRows(m, r), profitOn: this.partyKind === 'customers' && m.M2 !== null && this.may('profit') };
        this.renderPartiesTable();
    },

    renderPartiesTable() {
        const d = this.partiesData;
        this.showPartyTable();
        const table = document.getElementById(this.partyTableId());
        if (!d || !table) return;
        const lang = getLang();
        const q = this.partySearch;
        const sortField = { amount: 'total', profit: 'profit', due: 'due', last: 'last' }[this.partySort];
        const rows = d.rows.filter(p => matches(p.name || t('ui.insights.walk_in'), q)).sort(byNumber(sortField === 'profit' && !d.profitOn ? 'total' : sortField));

        const head = `<thead><tr><th>${esc(t('ui.insights.party'))}</th><th class="num">${esc(t('ui.insights.bills'))}</th><th class="num">${esc(t('ui.insights.kg'))}</th>`
            + `<th class="num">${esc(t('ui.insights.amount'))}</th>${d.profitOn ? `<th class="num" data-perm="profit">${esc(t('ui.money.profit'))}</th>` : ''}`
            + `<th class="num">${esc(t('ui.insights.due'))}</th><th class="num">${esc(t('ui.insights.last_bill'))}</th></tr></thead>`;
        const body = rows.map(p => `<tr data-party="${esc(p.key)}"><td class="ins-name">${esc(p.name || t('ui.insights.walk_in'))}</td>`
            + `<td class="num">${p.count}</td><td class="num">${esc(formatKg(roundTo(p.qty)))}</td><td class="num">${moneyHtml(p.total, TM)}</td>`
            + (d.profitOn ? `<td class="num" data-perm="profit">${moneyHtml(p.profit, TM)}</td>` : '')
            + `<td class="num">${p.due > 0 ? moneyHtml(p.due, TM) : '—'}</td>`
            + `<td class="num">${esc(p.last ? formatDay(p.last, { lang, year: false }) : '—')}</td></tr>`).join('');
        this.html(this.partyTableId(), head + `<tbody>${body || `<tr><td colspan="7">${esc(t(d.rows.length ? 'ui.insights.no_match' : 'ui.insights.no_parties'))}</td></tr>`}</tbody>`);
        attachScrollCue(table.parentElement);
    },

    // ---- Item page

    async loadRateTrends() {
        if (!this.rateTrends) this.rateTrends = (await import('./rate-trends.js')).RateTrendsManager;
        return this.rateTrends;
    },

    renderItem(m, r) {
        const item = this.currentItem();
        const host = document.getElementById('insightsTrendsHost');
        if (!item) {
            // Only the old Reports switch, no item chosen: Rate trends with its own item picker
            if (this.mayItem()) {
                this.loadRateTrends().then(RT => RT.mount(host, { embed: false }))
                    .catch(e => console.warn('Insights: rate trends not loaded:', e?.message || e));
            }
            return;
        }
        const id = item.id;
        this.html('insightsBackTitle', esc(catalogueName(item) || id));
        const row = m ? itemSummary(m).find(x => x.itemKey === id) : null;
        const profitOn = !!m && m.M2 !== null && this.may('profit');
        const tile = (labelKey, value, extra = '') => `<div class="metric ins-fig"${extra}><div class="metric-label">${esc(t(labelKey))}</div><div class="metric-value">${value}</div></div>`;
        // Profit, margin/kg and kg; a role without profit sees kg and sales
        const tiles = !m ? [this.notLoadedHtml(r)] : [
            profitOn ? tile('ui.money.profit', row ? this.profitCell(row) : moneyHtml(0, TM), ' data-perm="profit"') : '',
            profitOn ? tile('ui.insights.margin_kg', moneyHtml(row ? perKg(row.profit, row.qty) : null, PER_KG), ' data-perm="profit"') : '',
            tile('ui.insights.kg_sold', esc(formatKg(roundTo(row ? row.qty : 0)))),
            profitOn ? '' : tile('ui.money.sales', moneyHtml(row ? row.sales : 0, TM))
        ];
        this.html('insightsItemHead', tiles.join(''));
        this.renderItemRates();
        this.renderItemProfit(id);
        this.renderItemParties(m, id);
        this.renderItemLinks(id);
        // The chart is the catalogue item's: an item no longer on Items & rates (old bills) has none
        const inCatalogue = (AppState.items || []).some(i => i.id === id);
        if (host) host.hidden = !inCatalogue;
        if (this.mayItem() && inCatalogue) {
            this.loadRateTrends().then(RT => RT.mount(host, { section: 'rates', itemId: id, embed: true }).then(() => {
                if (this.section === 'item' && getInsightsContext().itemId === id) this.renderBusy(RT, id);
            })).catch(e => console.warn('Insights: rate trends not loaded:', e?.message || e));
        } else {
            this.html('insightsItemBusy', '');
        }
    },

    /** I13: the item's profit by month, as bars: loaded months from the bills, older ones from month snapshots (no reads of their own). */
    renderItemProfit(id) {
        const panel = document.getElementById('insightsItemProfitCard');
        if (!this.may('profit')) { if (panel) panel.hidden = true; return; }
        const now = new Date();
        const keys = lastMonthKeys(now.getTime(), 13);
        const lang = getLang();
        const snaps = MoneyManager.snapshots || {};
        const valueOf = (k) => {
            const b = monthBounds(k);
            if (this.covered(b.from)) {
                const m = moneySummary(this.input(b.from), { from: b.from, to: endUpToNow(b.to, now) }, { detail: true });
                if (m.M2 === null) return null;
                const row = itemSummary(m).find(x => x.itemKey === id);
                return row ? row.profit : 0;
            }
            const f = figuresFromSnapshot(snaps[k]);
            if (!f) return null;
            const row = f.items.find(x => x.key === id);
            return row ? row.profit : 0;
        };
        const vals = keys.map(valueOf);
        if (panel) panel.hidden = vals.every(v => v === null || v === 0);
        const labels = keys.map((k, i) => ({ key: k, tick: i % 3 === 0 || i === keys.length - 1 ? formatMonth(monthBounds(k).from, { lang, year: false }) : '',
            title: `${formatMonth(monthBounds(k).from, { lang })}: ${vals[i] === null ? '—' : moneyText(vals[i], 'signed')}` }));
        this.html('insightsItemProfit', barsSvg(vals.map(v => (v === null ? NaN : v)), { labels, onTap: 'data-month', label: t('ui.insights.profit_by_month') }));
    },

    /** I5: "Busy: Apr–May · Cheapest: Mar" from the item's own year docs (already read for its chart), with ≥ 12 whole months. */
    renderBusy(RT, id) {
        const docs = RT.statsByItem?.get(id) || [];
        const now = new Date();
        const index = seasonIndex(soldKgByMonth(docs, seasonWindow(now)).get(id) || {});
        const el = document.getElementById('insightsItemBusy');
        if (!el) return;
        if (!index) { el.innerHTML = ''; el.hidden = true; return; }
        const lang = getLang();
        const name = (m0) => formatMonth(new Date(2000, m0, 1), { lang, year: false });
        const span = (list) => {
            const runs = [];
            list.forEach(m0 => {
                const last = runs[runs.length - 1];
                if (last && last[1] === m0 - 1) last[1] = m0; else runs.push([m0, m0]);
            });
            return runs.map(([a, b]) => (a === b ? name(a) : `${name(a)}–${name(b)}`)).join(', ');
        };
        const busy = busyMonths(index, this.cfg().seasonBusy);
        const cheap = seasonTip(RT.chartData?.points?.month || []);
        const parts = [];
        if (busy.length) parts.push(t('ui.insights.busy', { months: span(busy) }));
        if (cheap) parts.push(t('ui.insights.cheapest', { months: span(cheap.months.map(x => x - 1)) }));
        el.hidden = !parts.length;
        el.innerHTML = parts.length ? `${icon('calendar', 'i-sm')} <span>${esc(parts.join(' · '))}</span>` : '';
    },

    renderItemParties(m, id) {
        const list = (kind) => (m ? itemParties(m, id, kind).slice(0, 3) : []);
        const block = (kind, titleKey) => {
            const rows = list(kind);
            if (!rows.length) return '';
            const paid = kind === 'sales' || this.may('purchaseRates');
            return `<h3 class="section-title">${esc(t(titleKey))}</h3><table class="table ins-mini"><tbody>`
                + rows.map(p => `<tr data-party="${esc(p.key)}" data-party-kind="${kind === 'sales' ? 'customers' : 'suppliers'}"><td class="ins-name">${esc(p.name || t('ui.insights.walk_in'))}</td>`
                    + `<td class="num">${esc(formatKg(roundTo(p.kg)))}</td>${paid ? `<td class="num">${moneyHtml(p.amount, TM)}</td>` : ''}</tr>`).join('')
                + '</tbody></table>';
        };
        const html = block('sales', 'ui.insights.top_buyers') + block('purchases', 'ui.insights.top_suppliers');
        const card = document.getElementById('insightsItemPartiesCard');
        if (card) card.hidden = !html;
        this.html('insightsItemParties', html);
    },

    /** The item's preset rates from Items & rates, every one, per kind the role sees (Rates they can see, D-079). */
    renderItemRates() {
        const card = document.getElementById('insightsItemRatesCard');
        if (!card) return;
        const id = this.section === 'item' ? getInsightsContext().itemId : null;
        const item = id ? (AppState.items || []).find(i => i.id === id) : null;
        card.hidden = !item;
        if (!item) return;
        const staff = AppState.userRole === 'staff';
        const kinds = [
            ['purchase', 'rates', 'ui.items.short_buy', seesRates('purchase')],
            ['retail', 'saleRates', 'ui.items.short_retail', seesRates('retail')],
            ['wholesale', 'wholesaleRates', 'ui.items.short_wholesale', seesRates('wholesale')]
        ];
        this.html('insightsItemRates', '<tbody>' + kinds.filter(k => k[3]).map(([kind, field, label]) => {
            const { all } = rateSummary(item[field]);
            const vals = all.length ? all.map(r => `<span>${esc(formatAmount(r, 'rate'))}</span>`).join('') : esc(UNKNOWN_AMOUNT);
            return `<tr><td class="ins-ratekind"><span class="kind-dot kind-${esc(kind)}" aria-hidden="true"></span>${esc(t(label))}</td><td class="ins-ratevals">${vals}</td></tr>`;
        }).join('') + '</tbody>');
        const edit = document.getElementById('insightsItemEditRates');
        if (edit) edit.hidden = staff;
    },

    /** Edit rate on the item page: the item's sheet over this page. */
    editRates() {
        const { itemId } = getInsightsContext();
        return itemId ? this.itemLink('rate', itemId) : undefined;
    },

    renderItemLinks(id) {
        const link = (action, key) => `<button type="button" class="btn btn-ghost btn-sm" data-onclick="${action}">${esc(t(key))} ›</button>`;
        const jsId = Helpers.escapeJsAttr(id);
        const stock = canOpenTab('statements', AppState.userRole, AppState.settings?.roleAccess) ? link(`insights.itemLink('stock', '${jsId}')`, 'ui.insights.link_stock') : '';
        this.html('insightsItemLinks', stock + link(`insights.itemLink('bills', '${jsId}')`, 'ui.insights.link_bills'));
    },

    /** Stock history and Edit rate: the item's sheet over this page (#616); Bills: History searched for the item. */
    async itemLink(kind, id) {
        const nav = window.app?.nav;
        if (kind === 'stock' || kind === 'rate') {
            await window.app?.items?.openEditModal?.(id);
            return kind === 'stock' ? window.app?.items?.showStockHistory?.() : undefined;
        }
        const item = (AppState.items || []).find(i => i.id === id);
        await nav?.showTab?.('history');
        const name = item?.name || '';
        const input = /** @type {?HTMLInputElement} */ (document.getElementById('historySearch'));
        if (input) input.value = name;
        return window.app?.history?.searchHistory?.(name);
    },

    // ---- Party page

    renderParty(m, r) {
        const p = this.party;
        if (!p) return;
        const customers = p.kind === 'customers';
        const src = { purchases: AppState.purchaseHistory || [], wholesaleSales: AppState.salesHistory || [], retailSales: AppState.retailSalesHistory || [] };
        const bills = customers ? [...src.retailSales, ...src.wholesaleSales] : src.purchases;
        const row = m ? partySummary(src, customers ? 'sales' : 'purchases', r).find(x => x.key === p.key) : null;
        const name = row?.name || p.name || (p.key ? p.key : t('ui.insights.walk_in'));
        p.name = name;
        this.html('insightsBackTitle', esc(name));
        const profit = customers && m && m.M2 !== null && this.may('profit') ? (partyProfit(m)?.get(p.key) ?? 0) : undefined;
        const due = partyDues(bills).get(p.key) || 0;
        const days = averageDaysToPay(bills, p.key);
        const tile = (labelKey, value, extra = '') => `<div class="metric ins-fig"${extra}><div class="metric-label">${esc(t(labelKey))}</div><div class="metric-value">${value}</div></div>`;
        this.html('insightsPartyHead', (!m ? this.notLoadedHtml(r) : tile('ui.insights.amount', moneyHtml(row ? row.total : 0, TM)) + tile('ui.insights.bills', esc(row ? row.count : 0)))
            + (profit !== undefined ? tile('ui.money.profit', moneyHtml(profit, TM), ' data-perm="profit"') : '')
            + tile('ui.insights.due', due > 0 ? moneyHtml(due, TM) : '—')
            + (days ? tile('ui.insights.days_to_pay', esc(t('ui.insights.days_short', { n: days.days })), ` title="${esc(t('ui.insights.days_to_pay_tip', { n: days.bills }))}"`) : ''));
        const items = m ? partyItems(m, p.key, customers ? 'sales' : 'purchases') : [];
        const paid = customers || this.may('purchaseRates');
        this.html('insightsPartyItemsTitle', esc(t(customers ? 'ui.insights.items_they_buy' : 'ui.insights.items_they_sell')));
        this.html('insightsPartyItems', items.length
            ? `<tbody>${items.map(x => `<tr data-item="${esc(x.itemKey)}"><td class="ins-name">${esc(nameOf(x))}</td><td class="num">${esc(formatKg(roundTo(x.kg)))}</td>${paid ? `<td class="num">${moneyHtml(x.amount, TM)}</td>` : ''}</tr>`).join('')}</tbody>`
            : `<tbody><tr><td>${esc(t('ui.insights.no_parties'))}</td></tr></tbody>`);
        const key = Helpers.escapeJsAttr(p.key);
        const statements = canOpenTab('statements', AppState.userRole, AppState.settings?.roleAccess);
        this.html('insightsPartyLinks', (statements && p.key
            ? `<button type="button" class="btn btn-ghost btn-sm" data-onclick="insights.partyLink('ledger', '${key}')">${esc(t('ui.insights.link_ledger'))} ›</button>`
                + (AppState.userRole === 'owner' ? `<button type="button" class="btn btn-ghost btn-sm" data-onclick="insights.partyLink('share', '${key}')">${esc(t('ui.insights.link_share'))} ›</button>` : '')
            : '')
            // Dues moved off the tab bar (D-060): a party with a due opens Dues on that party
            + (due > 0 && p.key && canOpenPage('due', AppState.userRole, AppState.settings?.roleAccess)
                ? `<button type="button" class="btn btn-ghost btn-sm" data-onclick="insights.partyLink('dues', '${key}')">${esc(t('ui.nav.outstanding'))} ›</button>` : ''));
    },

    /** The party ledger (#611 / #616) or its statement shared on WhatsApp; Back returns to this page. */
    async partyLink(kind, key) {
        if (kind === 'dues') {
            const filter = this.party?.kind === 'suppliers' ? 'purchase' : 'sale';
            const ok = await window.app?.nav?.showTab?.('due');
            if (ok === false) return undefined;
            // After the page's own first render (it may load on first visit), as Today's Dues reminder
            return new Promise(resolve => setTimeout(() => {
                window.app?.outstanding?.filterDue?.(filter, { once: true });
                resolve(window.app?.outstanding?.openParty?.(key));
            }, 150));
        }
        const st = window.app?.statements;
        if (!st) return undefined;
        const ledgerKind = this.party?.kind === 'suppliers' ? 'supplier' : 'customer';
        await st.selectParty(key, ledgerKind, 'insights-party');
        await window.app.nav.showTab('statements-party');
        if (kind !== 'share') return undefined;
        // The page's own open runs a moment later: draw this party's ledger now, so the share is its statement
        await st.open('party');
        return st.shareWhatsApp();
    },

    /** "Items and parties add up to Money's sales": only when they don't, as a closed warning. */
    renderChecks(m) {
        if (!m) { this.html('insightsChecks', ''); return; }
        const items = itemSummary(m);
        const parties = partySummary({ purchases: AppState.purchaseHistory, wholesaleSales: AppState.salesHistory, retailSales: AppState.retailSalesHistory }, 'sales', m.range);
        const ok = addsUp(items, 'sales', m.M1.total) && addsUp(parties, 'total', m.M1.total);
        this.html('insightsChecks', ok ? '' : warningNotesHtml('insights-checks', 'insightsChecksWarn', [
            `<button type="button" class="notice warn ins-checkline" data-go="diagnostics">${icon('triangle', 'i-sm')}<span class="grow"><span class="sr-only">⚠ </span>${esc(t('ui.money.checks_warn'))}</span></button>`]));
    },

    setupTaps() {
        const page = document.getElementById('insights');
        if (!page || page.dataset.taps) return;
        page.dataset.taps = '1';
        page.addEventListener('click', (e) => {
            const go = e.target.closest('[data-go]');
            if (go) { e.preventDefault(); window.app?.nav?.showTab(go.dataset.go); return; }
            const party = e.target.closest('[data-party]');
            if (party) {
                const kind = party.dataset.partyKind || (this.section === 'parties' ? this.partyKind : 'customers');
                this.openParty(party.dataset.party, kind, this.section);
                return;
            }
            const item = e.target.closest('[data-item]');
            if (item && item.dataset.item && this.mayItem()) this.openItem(item.dataset.item, this.section);
        });
    },

    html(id, value) {
        const el = document.getElementById(id);
        if (el) el.innerHTML = value;
    }
};
