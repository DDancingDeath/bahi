// -------------------- RATE TRENDS MODULE (#65) --------------------
// The rate chart of an item's page in Insights (owner/manager; D-052: mount() with embed). The past comes from a one-time owner-triggered
// backfill over all bills (weekly and monthly kg-weighted rates in one
// rateStats doc per item and year; resumable, read budget per day, stops on a
// quota error); after that backfill (the cutoff, rateStats/_meta.backfillAt)
// the bill roll-forward keeps the weeks and months current from Bahi's bills. The chart's main line is the
// actual rate from bills (D-043), with the rate set on Items & rates (rebuilt from rateHistory) as a thin step line
// (ui/rate-chart-view.js, utils/rate-chart.js), with kg bought and sold under it. Math lives in utils/rate-trends.js
// and utils/item-rate-series.js; Today's stock-up reminder reads the season calendar through yearStats().

import { AppState } from '../utils/state.js';
import { UIManager } from '../ui/ui-manager.js';
import { Helpers } from '../utils/helpers.js';
import { formatRupees, moneyText } from '../utils/money.js';
import { t, getLang, tn } from '../i18n/index.js';
import { emptyState } from '../ui/components.js';
import { FirebaseService } from '../firebase/firestore-service.js';
import { setInsightsContext } from '../utils/insights-context.js';
import { formatDate } from '../utils/dates.js';
import { isQuotaExhaustedError } from '../utils/quota-guard.js';
import { RATE_FIELDS, fieldLabel } from '../utils/rate-history.js';
import {
    DEFAULT_DAILY_READ_BUDGET, DIRECTION_KEYS, CONFIDENCE_KEYS, READ_BUDGET_OPTIONS,
    addMonths, addWeeks, aggregateBills, backfillDays, clampWindowToMigration, isCarriedHistory, estimateBackfillReads, explainOutlook, finalizeStats,
    istDayStartMs, istMonthKey, istMonthStartMs, istWeekStart, itemsByUsage, monthBuckets, monthLabel, monthSeries,
    newCursor, parseCursor, billChangedSince, carriedCutOf, planCarriedRebuild, planRollForward, rollForwardWeekGap, rollForwardWindow, runBackfillReads, seasonalOutlookCombined,
    trendRows, weekBuckets, yearOverlay
} from '../utils/rate-trends.js';
import { ITEM_RATE_KINDS, cutoffMonth, cutoffWeek, itemRateSeries, lowestRate, mergeHistoryEntries, rateChangeRows, rateSteps } from '../utils/item-rate-series.js';
import {
    INSIGHT_RULES, RANGE_CHIPS, chartPoints, chipWindow, dayBuckets, defaultChip, discountLeak, discountLeakLoaded, inWindow, kgTip, linesByItem, mixedPoints, niceScale,
    maskPoints, pickGranularity,
    rangeMargin, rankInsights, rateNow, rateTip, seasonTip, staleRate
} from '../utils/rate-chart.js';
import { RateChartView } from '../ui/rate-chart-view.js';
import { seesRates } from '../ui/rate-access.js';
import { isSettledYear } from '../utils/product-traffic.js';

const CURSOR_KEY = 'aadhatRateStatsBackfill';
const BUDGET_KEY = 'aadhatRateStatsBudget';
const ROLL_KEY = 'aadhatRateStatsRoll';
const HISTORY_CACHE_PREFIX = 'aadhatRateHistory_';
const YEAR_CACHE_PREFIX = 'aadhatRateStatsYear_';
const ROLL_EVERY_MS = 6 * 60 * 60 * 1000;
const ROLL_RETRY_MS = 60 * 1000;
const ROLL_RETRIES = 5;
/** Server read cap for the roll-forward (item-year docs of this and maybe last year). */
const ROLL_SERVER_MAX = 300;
/** Read caps: Items-page rate changes per item, item docs per traffic year. */
const HISTORY_MAX = 500;
const YEAR_MAX = 300;
const META_TTL_MS = 5 * 60 * 1000;
const COLORS = { purchase: '#4e72b0', retail: '#3f8a68', wholesale: '#a8782f', bought: '#93c5fd', sold: '#6ee7b7' };
const YEAR_COLORS = ['#dc2626', '#2563eb', '#059669', '#7c3aed', '#d97706'];
/** Grid, axis text and marker greys come from the theme tokens, read at draw time (light: the same greys as before). */
const token = (name) => (typeof getComputedStyle === 'function' ? getComputedStyle(document.documentElement).getPropertyValue(name).trim() : '');
/** A series colour: the --chart-* token (the legend swatches use the same), the fixed colour without CSS. */
const chartColor = (k) => token(`--chart-${k}`) || COLORS[k];
const STOP_KEYS = { quota: 'ui.trends.stop_quota', budget: 'ui.trends.stop_budget', error: 'ui.trends.stop_error', save: 'ui.trends.stop_save' };

const esc = (v) => Helpers.escapeHtml(v == null ? '' : String(v));
const canSee = () => AppState.userRole === 'owner' || AppState.userRole === 'manager';
/** The kinds whose rates this role sees (Roles & access › Rates they can see, D-079); margins need all of them. */
const kindsShown = () => ITEM_RATE_KINDS.filter(k => seesRates(k));
const allKindsShown = () => kindsShown().length === ITEM_RATE_KINDS.length;
const kindsHidden = () => ITEM_RATE_KINDS.filter(k => !seesRates(k));
const isOwner = () => AppState.userRole === 'owner';
const num = (n) => Math.round(Number(n) || 0).toLocaleString('en-IN');
const kgText = (n) => `${num(n)} kg`;
const dateText = (ms) => (Number(ms) > 0 ? Helpers.formatDate(Number(ms)) : '—');
const isDenied = (e) => e?.code === 'permission-denied' || /permission/i.test(String(e?.message || ''));
const isDesktop = () => typeof matchMedia === 'function' && matchMedia('(min-width: 1024px)').matches;
const KIND_KEYS = { purchase: 'ui.trends.purchase', wholesale: 'ui.trends.wholesale', retail: 'ui.trends.retail' };

function loadedBills() {
    return {
        purchase: AppState.purchaseHistory || [],
        retail: AppState.retailSalesHistory || [],
        wholesale: AppState.salesHistory || []
    };
}

function itemLabel(item) {
    if (!item) return '';
    if (getLang() === 'hi' && item.hindiName) return item.hindiName;
    return item.name || item.hindiName || '';
}

function readBudget() {
    const v = Number(localStorage.getItem(BUDGET_KEY));
    return READ_BUDGET_OPTIONS.includes(v) ? v : DEFAULT_DAILY_READ_BUDGET;
}

function loadCursor() {
    try { return parseCursor(localStorage.getItem(CURSOR_KEY)); } catch (_) { return null; }
}

function storeCursor(cursor) {
    try {
        localStorage.setItem(CURSOR_KEY, JSON.stringify(cursor));
    } catch (e) {
        console.warn('Rate trends: could not save the backfill position:', e?.name || e);
    }
}

function readJson(key) {
    try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch (_) { return null; }
}

function writeJson(key, value) {
    try {
        localStorage.setItem(key, JSON.stringify(value));
    } catch (e) {
        console.warn('Rate trends: could not keep data on this device:', e?.name || e);
    }
}

const compactSection = (s) => ({ kg: Number(s?.kg) || 0, bills: Number(s?.bills) || 0, amount: Number(s?.amount) || 0 });
const compactBucket = (b) => ({
    bills: Number(b?.bills) || 0,
    purchase: compactSection(b?.purchase), wholesale: compactSection(b?.wholesale), retail: compactSection(b?.retail)
});
/** Year doc reduced to what the month overview needs (kept on the device). */
const compactYearDoc = (d) => {
    const months = {};
    Object.keys(d.months || {}).forEach(k => { months[k] = compactBucket(d.months[k]); });
    return { itemId: d.itemId, year: String(d.year), weeks: {}, months };
};

export const RateTrendsManager = {
    /**
     * M5 (D-076), Money's "Rebuild history" (owner, full history loaded): the month and week the old app's
     * history was carried over in hold the carried part plus this app's bills from the cut (planCarriedRebuild).
     * A few reads (the meta and the cut's year docs) and one write per item that changes.
     * @returns {Promise<number>} docs written
     */
    async rebuildCarriedMonth() {
        if (!isOwner() || !FirebaseService.loadRateStatsMeta) return 0;
        const cut = carriedCutOf(await FirebaseService.loadRateStatsMeta({ server: true }));
        if (!cut) return 0;
        const computed = finalizeStats(aggregateBills(loadedBills(), AppState.items || [], { fromMs: cut.at }));
        const years = [...new Set([cut.month.slice(0, 4), cut.week.slice(0, 4)])].sort();
        const fresh = Object.fromEntries(Object.entries(computed).filter(([, d]) => years.includes(String(d.year))));
        // Each item's own year docs are read first, so a doc is never written over without its stored weeks and months
        const itemIds = [...new Set(Object.values(fresh).map(d => d.itemId))];
        const stored = (await Promise.all(itemIds.map(id => FirebaseService.loadRateStatsForItem(id))))
            .flat().filter(d => years.includes(String(d.year)));
        const writes = planCarriedRebuild(stored, fresh, cut);
        await FirebaseService.saveRateStats(writes);
        return writes.length;
    },

    meta: undefined,
    metaAt: 0,
    metaError: null,
    estimate: null,
    statsByItem: new Map(),
    itemId: null,
    docs: [],
    monthB: [],
    weekB: [],
    series: null,
    seriesItemId: null,
    seriesNote: null,
    chip: null,
    chartWin: null,
    /** Mounted in an Insights item page (D-052): no picker, estimates or season callout. */
    embed: false,
    seriesEntries: [],
    linesCache: null,
    view: 'chart',
    period: 'week',
    weeks: 6,
    compareKind: 'purchase',
    section: 'rates',
    running: false,
    progress: null,
    lastStop: null,
    rolling: null,
    yearDocs: new Map(),

    async init() {
        const denied = document.getElementById('rtDenied');
        const body = document.getElementById('rtBody');
        if (!canSee()) {
            if (denied) denied.style.display = 'block';
            if (body) body.style.display = 'none';
            return;
        }
        if (denied) denied.style.display = 'none';
        if (body) body.style.display = '';
        this.showSection();
        this.fillItemPicker();
        await this.loadMeta();
        this.renderStatus();
        this.fillItemPicker();
        if (this.meta?.backfillDone) this.rollForward().catch(e => console.warn('Rate trends roll-forward failed:', e));
        await this.loadItem();
    },

    /** Language switched: redraw from memory (no reads). */
    refreshForLanguage() {
        if (!canSee() || !document.getElementById('rtBody')) return;
        this.fillItemPicker();
        this.renderStatus();
        this.render();
    },

    cutoffMs() {
        return this.meta?.backfillDone ? Number(this.meta.backfillAt) || 0 : 0;
    },

    fillItemPicker() {
        const select = document.getElementById('rtItem');
        if (!select) return;
        const ranked = itemsByUsage(AppState.items || [], loadedBills());
        if (!this.itemId || !ranked.some(r => r.item.id === this.itemId)) this.itemId = ranked[0]?.item.id || null;
        // Items with a discount leak (⚠) or a stale rate (▲ / ▼) first, from memory only (D-043)
        const flagged = ranked.map((r, i) => ({ ...r, i, flag: this.itemFlag(r.item) }));
        flagged.sort((a, b) => (!!b.flag - !!a.flag) || (a.i - b.i));
        select.innerHTML = ranked.length
            ? flagged.map(r => `<option value="${esc(r.item.id)}"${r.item.id === this.itemId ? ' selected' : ''}>${r.flag ? `${esc(r.flag)} ` : ''}${esc(itemLabel(r.item))}</option>`).join('')
            : `<option value="">${esc(t('ui.trends.no_items'))}</option>`;
    },

    /** '⚠' for a discount leak in the last month, '▲' / '▼' for a stale rate, or '' (loaded bills and kept rate changes only). */
    itemFlag(item) {
        const cutoff = this.cutoffMs();
        if (!cutoff || !item?.id || !allKindsShown()) return '';
        const lines = this.itemLinesCached(item.id);
        if (lines.length < INSIGHT_RULES.minBills) return '';
        const cache = readJson(`${HISTORY_CACHE_PREFIX}${item.id}`);
        if (!cache || cache.cutoff !== cutoff || !Array.isArray(cache.entries)) return '';
        const entries = cache.entries.filter(e => Number(e.at) > cutoff);
        const steps = {};
        const low = {};
        ['retail', 'wholesale'].forEach(k => {
            steps[k] = rateSteps(item[RATE_FIELDS[k]], entries, k);
            low[k] = rateSteps(item[RATE_FIELDS[k]], entries, k, lowestRate);
        });
        const now = Date.now();
        if (discountLeak(lines, low, chipWindow('1m', now), cutoff)) return '⚠';
        const stale = staleRate(lines, steps, cutoff, now);
        return stale ? (stale.move > 0 ? '▲' : '▼') : '';
    },

    async loadMeta(force = false) {
        if (!force && this.meta !== undefined && Date.now() - this.metaAt < META_TTL_MS) return this.meta;
        try {
            this.meta = await FirebaseService.loadRateStatsMeta();
            this.metaError = null;
        } catch (e) {
            this.meta = null;
            this.metaError = isDenied(e) ? 'denied' : (isQuotaExhaustedError(e) ? 'quota' : 'offline');
            console.warn('Rate trends: status not read:', e?.code || e);
        }
        this.metaAt = Date.now();
        return this.meta;
    },

    /** Opens the rate chart on its own page (the old Rate trends routes now open an item's page in Insights). */
    open() {
        this.home();
        this.embed = false;
        this.section = 'rates';
        return this.init();
    },

    /**
     * One view, moved into a host (redesign §5.3; D-052: the item page of Insights) on the shared item.
     * `embed` keeps the view to the chart: no item picker, Weekly / monthly, estimates or same-months chart.
     * @param {HTMLElement} host
     * @param {{itemId?: ?string, embed?: boolean}} [opts]
     */
    mount(host, { itemId, embed = false } = {}) {
        const view = document.querySelector('.rt-page');
        if (host && view && view.parentElement !== host) host.appendChild(view);
        if (host) host.classList.toggle('rt-embed', !!embed);
        this.embed = !!embed;
        if (itemId) this.itemId = itemId;
        this.section = 'rates';
        return this.init();
    },

    /** Puts the view back in #rate-trends (it is moved by mount()). */
    home() {
        const view = document.querySelector('.rt-page');
        const page = document.getElementById('rate-trends');
        if (view && page && view.parentElement !== page) page.appendChild(view);
    },

    showSection() {
        const rates = document.getElementById('rtRatesSection');
        if (rates) rates.style.display = '';
    },

    // ---------- backfill status card ----------

    renderStatus() {
        const el = document.getElementById('rtStatus');
        if (!el) return;
        if (this.metaError === 'denied') {
            el.innerHTML = `<div class="rt-note">${esc(t('ui.trends.rules_not_published'))}</div>`;
            return;
        }
        const cursor = loadCursor();
        const budget = readBudget();
        const budgetSelect = `<label class="rt-budget">${esc(t('ui.trends.reads_per_day'))}
            <select data-onchange="rateTrends.setBudget(this.value)">${READ_BUDGET_OPTIONS.map(v =>
        `<option value="${v}"${v === budget ? ' selected' : ''}>${v.toLocaleString('en-IN')}</option>`).join('')}</select></label>`;
        let html = '';
        if (this.running) {
            html = `<div class="rt-note">${esc(t('ui.trends.building'))}<br><span class="rt-muted" id="rtProgress">${esc(this.progressText())}</span></div>`;
        } else if (cursor) {
            const stop = this.lastStop ? `<div class="rt-warn">${esc(t(STOP_KEYS[this.lastStop]))}</div>` : '';
            html = `${stop}<div class="rt-note">${esc(t('ui.trends.paused', { bills: num(cursor.bills), reads: num(cursor.reads) }))}</div>
                ${isOwner() ? `<div class="rt-actions"><button class="btn btn-primary" data-onclick="rateTrends.continueBackfill()">${esc(t('ui.trends.continue'))}</button></div>${budgetSelect}` : ''}`;
        } else if (this.meta?.backfillDone) {
            const stop = this.lastStop ? `<div class="rt-warn">${esc(t(STOP_KEYS[this.lastStop]))}</div>` : '';
            // A history carried from the old app can't be rebuilt from this project's bills (#15): no note, no Rebuild (D-0xx).
            html = isCarriedHistory(this.meta)
                ? stop
                : `${stop}<div class="rt-ok">${esc(t('ui.trends.built', { bills: num(this.meta.bills), date: dateText(this.meta.backfillAt) }))}</div>
                ${isOwner() ? `<div class="rt-actions"><button class="btn btn-secondary" data-onclick="rateTrends.startBackfill()">${esc(t('ui.trends.rebuild'))}</button></div>` : ''}`;
        } else if (isOwner()) {
            const est = this.estimate;
            const estText = est ? t('ui.trends.est_reads', { reads: num(est.reads) }) : t('ui.trends.est_unknown');
            html = `<div class="rt-note">${esc(t('ui.trends.need_history'))}</div>
                <div class="rt-actions"><button class="btn btn-primary" data-onclick="rateTrends.startBackfill()">${esc(t('ui.trends.build_btn', { est: estText }))}</button></div>
                ${budgetSelect}
                <div class="rt-muted">${esc(t('ui.trends.free_limit'))}</div>`;
            if (!est && this.metaError !== 'quota') this.loadEstimate().then(() => { if (this.estimate) this.renderStatus(); }).catch(() => {});
        } else {
            html = `<div class="rt-note">${esc(t('ui.trends.ask_owner'))}</div>`;
        }
        el.innerHTML = html;
    },

    progressText() {
        return this.progress ? t('ui.trends.progress', { bills: num(this.progress.bills), reads: num(this.progress.reads) }) : '';
    },

    setBudget(value) {
        const v = Number(value);
        if (READ_BUDGET_OPTIONS.includes(v)) localStorage.setItem(BUDGET_KEY, String(v));
        this.renderStatus();
    },

    async loadEstimate() {
        if (this.estimate) return this.estimate;
        const bills = loadedBills();
        const loaded = bills.purchase.length + bills.retail.length + bills.wholesale.length;
        const oldest = await FirebaseService.oldestBillTimestamp();
        const reads = estimateBackfillReads({
            loadedBills: loaded, loadedFrom: Number(AppState.historyLoadedFrom) || 0, oldest, now: Date.now(), items: (AppState.items || []).length
        });
        this.estimate = { reads, oldest };
        return this.estimate;
    },

    async startBackfill() {
        if (!isOwner() || this.running) return;
        if (isCarriedHistory(await this.loadMeta(true))) {
            UIManager.showToast(t('ui.trends.carried_no_rebuild'));
            this.renderStatus();
            return;
        }
        let est = null;
        try { est = await this.loadEstimate(); } catch (e) { console.warn('Rate trends: estimate failed:', e?.code || e); }
        const budget = readBudget();
        const days = est ? backfillDays(est.reads, budget) : null;
        const reads = est ? est.reads.toLocaleString('en-IN') : '';
        const msg = !est ? t('msg.trends.backfill_confirm')
            : days > 1 ? t('msg.trends.backfill_confirm_days', { reads, days, perDay: budget.toLocaleString('en-IN') })
            : t('msg.trends.backfill_confirm_reads', { reads });
        const ok = await UIManager.showModal(msg, t('msg.trends.build_rate_history'), true, { confirmLabel: t('ui.confirm.build_history') });
        if (!ok) return;
        const now = Date.now();
        const cursor = newCursor(now);
        storeCursor(cursor);
        try {
            await FirebaseService.saveRateStatsMeta({ startedAt: now, byUserId: AppState.currentUser?.uid || '', by: AppState.userName || '' });
        } catch (e) {
            if (isDenied(e)) {
                localStorage.removeItem(CURSOR_KEY);
                this.metaError = 'denied';
                this.renderStatus();
                return;
            }
            console.warn('Rate trends: start not recorded:', e?.code || e);
        }
        await this.runBackfill();
    },

    continueBackfill() {
        if (!isOwner() || this.running) return Promise.resolve();
        return this.runBackfill();
    },

    async runBackfill() {
        const cursor = loadCursor();
        if (!cursor) return;
        this.running = true;
        this.lastStop = null;
        this.progress = null;
        this.renderStatus();
        try {
            if (cursor.phase === 'read') {
                const result = await runBackfillReads({
                    cursor,
                    items: AppState.items || [],
                    budget: readBudget(),
                    fetchPage: (coll, after, limit) => FirebaseService.loadBillPageById(coll, after, limit),
                    saveCursor: storeCursor,
                    isQuotaError: isQuotaExhaustedError,
                    onProgress: (c) => {
                        this.progress = { bills: c.bills, reads: c.reads };
                        const el = document.getElementById('rtProgress');
                        if (el) el.textContent = this.progressText();
                    }
                });
                if (result.status !== 'read-done') {
                    this.lastStop = STOP_KEYS[result.status] ? result.status : 'error';
                    if (result.error) console.warn('Rate trends backfill stopped:', result.error?.code || result.error);
                    return;
                }
            }
            await this.finishBackfill(cursor);
        } finally {
            this.running = false;
            this.renderStatus();
        }
    },

    async finishBackfill(cursor) {
        const stats = finalizeStats(cursor.acc);
        const writes = Object.keys(stats).map(id => ({ id, data: stats[id] }));
        try {
            await FirebaseService.saveRateStats(writes);
            const meta = {
                backfillDone: true,
                backfillAt: Date.now(),
                bills: cursor.bills,
                reads: cursor.reads,
                months: writes.reduce((n, w) => n + Object.keys(w.data.months).length, 0),
                by: AppState.userName || '',
                byUserId: AppState.currentUser?.uid || ''
            };
            await FirebaseService.saveRateStatsMeta(meta);
            this.meta = { ...(this.meta || {}), ...meta };
            this.metaAt = Date.now();
            this.metaError = null;
            localStorage.removeItem(CURSOR_KEY);
            this.statsByItem.clear();
            this.yearDocs.clear();
            this.series = null;
            UIManager.showToast(t('msg.trends.rate_history_built'));
            // Months still being edited come from the loaded bills, not the backfill snapshot.
            await this.rollForward({ force: true });
            await this.loadItem();
        } catch (e) {
            this.lastStop = 'save';
            console.warn('Rate trends: saving stats failed:', e?.code || e);
        }
    },

    // ---------- roll-forward from loaded bills ----------

    /**
     * Brings the stats of months fully covered by the loaded history in line
     * with the loaded bills (kg, bills, amounts and bill rates of every item).
     * Runs only online once the bill listeners have server data (offline-cached
     * bills may be stale and would overwrite correct docs); compares with the
     * server copy of those months, so a wrong doc written by another device is
     * repaired, and writes only changed month docs.
     */
    rollForward({ force = false } = {}) {
        if (!canSee() || !AppState.currentUser) return Promise.resolve('not-allowed');
        if (this.rolling) return this.rolling;
        const run = async () => {
            const uid = AppState.currentUser.uid;
            let last = null;
            try { last = JSON.parse(localStorage.getItem(ROLL_KEY) || 'null'); } catch (_) { last = null; }
            if (!force && last && last.uid === uid && Date.now() - Number(last.at) < ROLL_EVERY_MS) return 'recent';
            const markDone = () => localStorage.setItem(ROLL_KEY, JSON.stringify({ uid, at: Date.now() }));
            // Not marked done: retried later.
            if (navigator.onLine === false || !FirebaseService.historyServerSynced()) return 'not-synced';
            const meta = await this.loadMeta();
            if (!meta?.backfillDone) {
                if (this.metaError !== 'offline') markDone();
                return this.metaError || 'no-backfill';
            }
            let loadedFrom = Number(AppState.historyLoadedFrom) || 0;
            const first = rollForwardWindow(loadedFrom, Date.now());
            const gap = rollForwardWeekGap(first, loadedFrom);
            // Only when a bill of that week was entered (dated back), edited or voided after the week ended (its last
            // in-window roll-forward may have run before that change): no reads otherwise
            const weekEnd = istDayStartMs(first.fromWeek);
            const voided = ['purchases', 'retailSales', 'wholesaleSales'].map(k => (typeof FirebaseService.voidedBills === 'function' ? FirebaseService.voidedBills(k) : []));
            if (gap !== null && typeof FirebaseService.ensureHistoryFrom === 'function'
                && billChangedSince([...Object.values(loadedBills()), ...voided], gap, weekEnd, weekEnd)
                && clampWindowToMigration(rollForwardWindow(gap, Date.now()), meta).fromWeek <= istWeekStart(gap)) {
                // The first week of the window starts before the loaded history: load those days
                // so a bill dated back into them reaches the week stats (#147). On failure the week stays as stored.
                try {
                    await FirebaseService.ensureHistoryFrom(gap);
                } catch (e) {
                    console.warn('Rate trends roll-forward: the first week of the window was not loaded:', e?.code || e);
                }
                loadedFrom = Number(AppState.historyLoadedFrom) || 0;
            }
            const win = clampWindowToMigration(rollForwardWindow(loadedFrom, Date.now()), meta);
            const fromMs = Math.min(istMonthStartMs(win.fromMonth), istDayStartMs(win.fromWeek));
            const computed = finalizeStats(aggregateBills(loadedBills(), AppState.items || [], { fromMs }));
            let server;
            try {
                server = await FirebaseService.loadServerRateStatsFromYear(win.fromYear, ROLL_SERVER_MAX);
            } catch (e) {
                console.warn('Rate trends roll-forward: stored months not read from the server:', e?.code || e);
                return 'server-unreadable';
            }
            if (server.more) return 'too-many';
            const writes = planRollForward(computed, server.docs, win);
            if (writes.length) {
                await FirebaseService.saveRateStats(writes);
                writes.forEach(w => {
                    this.statsByItem.delete(w.data.itemId);
                    this.yearDocs.delete(w.data.year);
                });
            }
            markDone();
            return writes.length ? 'written' : 'current';
        };
        const p = run().finally(() => { this.rolling = null; });
        this.rolling = p;
        return p;
    },

    /** Background roll-forward a little after startup (owner/manager devices). */
    scheduleRollForward(delayMs = 20000, attempt = 0) {
        if (!canSee()) return;
        setTimeout(() => {
            this.rollForward()
                .then(result => {
                    if ((result === 'not-synced' || result === 'server-unreadable') && attempt < ROLL_RETRIES) {
                        this.scheduleRollForward(ROLL_RETRY_MS, attempt + 1);
                    }
                })
                .catch(e => console.warn('Rate trends roll-forward failed:', e?.code || e));
        }, delayMs);
    },

    // ---------- item view ----------

    async selectItem(itemId) {
        this.itemId = itemId || null;
        setInsightsContext({ itemId: this.itemId });
        await this.loadItem();
    },

    setChip(chip) {
        if (!RANGE_CHIPS.includes(chip)) return;
        this.chip = chip;
        RateChartView.applyChip(chip, this.view === 'chart');
        if (this.view === 'table') this.render();
    },

    resetZoom() {
        RateChartView.reset();
    },

    setPeriod(value) {
        this.period = value === 'month' ? 'month' : 'week';
        this.render();
    },

    setView(value) {
        this.view = value === 'table' ? 'table' : 'chart';
        this.render();
    },

    setWeeks(value) {
        const w = Number(value);
        this.weeks = [4, 6, 8].includes(w) ? w : 6;
        this.renderOutlook();
    },

    setCompareKind(value) {
        this.compareKind = value === 'sale' ? 'sale' : 'purchase';
        this.drawYearChart();
    },

    /** The year chart's rate: Purchase or Sale (retail + wholesale), only one the role sees in full (D-079); null: none. */
    yearKind() {
        const ok = { purchase: seesRates('purchase'), sale: seesRates('retail') && seesRates('wholesale') };
        const pick = ok[this.compareKind] ? this.compareKind : (['purchase', 'sale'].find(k => ok[k]) || null);
        const select = /** @type {?HTMLSelectElement} */ (document.getElementById('rtCompareKind'));
        if (select) {
            [...select.options].forEach(o => { o.hidden = !ok[o.value === 'sale' ? 'sale' : 'purchase']; o.disabled = o.hidden; });
            if (pick) select.value = pick;
            select.hidden = !pick;
        }
        return pick;
    },

    /** Year docs of one item (one read per year of history; cached for the session). */
    async itemYearDocs(itemId) {
        let docs = this.statsByItem.get(itemId);
        if (!docs) {
            docs = await FirebaseService.loadRateStatsForItem(itemId);
            this.statsByItem.set(itemId, docs);
        }
        return docs;
    },

    async loadItem() {
        const itemId = this.itemId;
        if (!itemId || this.metaError === 'denied') {
            this.setDocs([]);
            this.series = null;
            this.render();
            return;
        }
        let docs;
        try {
            docs = await this.itemYearDocs(itemId);
        } catch (e) {
            docs = [];
            if (isDenied(e)) {
                this.metaError = 'denied';
                this.renderStatus();
            }
            console.warn('Rate trends: stats not read:', e?.code || e);
        }
        if (itemId !== this.itemId) return;
        this.setDocs(docs);
        if (this.seriesItemId !== itemId) {
            this.series = null;
            this.seriesEntries = [];
        }
        this.render();
        await this.loadItemSeries(itemId);
        if (itemId === this.itemId) {
            this.fillItemPicker();
            this.render();
        }
    },

    setDocs(docs) {
        this.docs = docs || [];
        this.monthB = monthBuckets(this.docs);
        this.weekB = weekBuckets(this.docs);
    },

    /**
     * Items-page rate changes of one item after the cutoff, newest first.
     * Kept per item on this device; only entries newer than the last kept one
     * are read (≤ HISTORY_MAX reads, 1 read when nothing changed).
     */
    async loadHistoryEntries(itemId, cutoff) {
        const key = `${HISTORY_CACHE_PREFIX}${itemId}`;
        let cache = readJson(key);
        if (!cache || cache.v !== 1 || cache.cutoff !== cutoff || !Array.isArray(cache.entries)) cache = { v: 1, cutoff, entries: [] };
        const since = cache.entries.reduce((m, e) => Math.max(m, Number(e.at) || 0), cutoff);
        let fresh;
        try {
            fresh = await FirebaseService.loadRateHistory(itemId, HISTORY_MAX, { since });
        } catch (e) {
            e.cachedEntries = cache.entries;
            throw e;
        }
        const keep = fresh
            .filter(e => RATE_FIELDS[e.field] && Number(e.at) > cutoff)
            .map(e => ({ id: e.id, field: e.field, old: e.old ?? null, new: e.new ?? null, at: Number(e.at) }));
        const entries = mergeHistoryEntries(cache.entries, keep).slice(0, HISTORY_MAX);
        writeJson(key, { v: 1, cutoff, entries });
        return entries;
    },

    async loadItemSeries(itemId) {
        const cutoff = this.cutoffMs();
        const item = (AppState.items || []).find(i => i.id === itemId);
        if (!cutoff || !item) {
            this.series = null;
            this.seriesEntries = [];
            this.seriesNote = null;
            this.seriesItemId = itemId;
            return;
        }
        let entries = [];
        let note = null;
        try {
            entries = await this.loadHistoryEntries(itemId, cutoff);
        } catch (e) {
            // Rules not published yet (or offline): fall back to the current Items-page rate.
            note = isDenied(e) ? 'denied' : 'offline';
            entries = note === 'offline' ? (e.cachedEntries || []) : [];
            console.warn('Rate trends: Items-page rate changes not read:', e?.code || e);
        }
        if (itemId !== this.itemId) return;
        this.series = itemRateSeries(item, entries, { cutoffMs: cutoff, now: Date.now() });
        this.seriesEntries = entries.filter(e => Number(e.at) > cutoff);
        this.seriesNote = note;
        this.seriesItemId = itemId;
    },

    /** First month shown (null = all). */
    rangeStart() {
        const chip = this.chip || defaultChip(isDesktop());
        if (chip === 'all') return null;
        return istMonthKey(chipWindow(chip, Date.now()).from);
    },

    /** First period shown for the current Weekly / Monthly choice (null = all). */
    periodStart() {
        const from = this.rangeStart();
        if (!from) return null;
        return this.period === 'week' ? istWeekStart(istMonthStartMs(from)) : from;
    },

    visibleRows() {
        const rows = trendRows(this.period === 'week' ? this.weekB : this.monthB, this.period);
        const from = this.periodStart();
        return from ? rows.filter(r => r.period >= from) : rows;
    },

    nextPeriod(p) {
        return this.period === 'week' ? addWeeks(p, 1) : addMonths(p, 1);
    },

    /** Every period from the first to the last of `list` (sorted keys). */
    periodAxis(list) {
        const sorted = [...new Set(list)].sort();
        const out = [];
        if (sorted.length) for (let p = sorted[0]; p && p <= sorted[sorted.length - 1]; p = this.nextPeriod(p)) out.push(p);
        return out;
    },

    /**
     * Rate line per kind: bill averages up to the cutoff period, Items-page
     * time-weighted rate from the cutoff period on (both in the cutoff period).
     */
    lineData() {
        const rows = this.visibleRows();
        const cut = this.period === 'week' ? cutoffWeek(this.cutoffMs()) : cutoffMonth(this.cutoffMs());
        const from = this.periodStart();
        const bills = {};
        const items = {};
        ITEM_RATE_KINDS.forEach(k => {
            bills[k] = {};
            items[k] = {};
            rows.forEach(r => { if (r[k] !== null && (!cut || r.period <= cut)) bills[k][r.period] = r[k]; });
            const values = (this.period === 'week' ? this.series?.[k]?.weekly : this.series?.[k]?.monthly) || {};
            Object.keys(values).forEach(p => { if (!from || p >= from) items[k][p] = values[p]; });
        });
        kindsHidden().forEach(k => { bills[k] = {}; items[k] = {}; });
        const periods = this.periodAxis([...rows.map(r => r.period), ...kindsShown().flatMap(k => Object.keys(items[k]))]);
        return { periods, bills, items, cut, rows };
    },

    /** Theme or light / dark changed: redraw the open charts in the new colours (no reads). */
    redrawCharts() {
        if (!canSee() || this.view !== 'chart' || !document.getElementById('rtRateChart')?.offsetParent) return;
        RateChartView.draw();
        this.drawYearChart();
    },

    render() {
        const chart = document.getElementById('rtChartView');
        const table = document.getElementById('rtTableView');
        if (chart) chart.style.display = this.view === 'chart' ? '' : 'none';
        if (table) table.style.display = this.view === 'table' ? '' : 'none';
        this.renderSourceNote();
        this.renderOutlook();
        const periodWrap = document.getElementById('rtPeriodWrap');
        if (periodWrap) periodWrap.hidden = this.view === 'chart';
        if (this.view === 'chart') {
            this.drawCharts();
            this.drawYearChart();
        } else {
            this.renderInsights();
            this.renderTable();
            this.renderSteps();
        }
    },

    renderSourceNote() {
        const el = document.getElementById('rtSourceNote');
        if (!el) return;
        const cutoff = this.cutoffMs();
        if (!cutoff) {
            el.innerHTML = '';
            return;
        }
        const parts = [];
        if (this.seriesNote === 'denied') parts.push(`<span class="rt-warn-inline">${esc(t('ui.trends.items_history_off'))}</span>`);
        if (this.seriesNote === 'offline') parts.push(`<span class="rt-warn-inline">${esc(t('ui.trends.items_history_offline'))}</span>`);
        el.innerHTML = parts.join('<br>');
    },

    outlookFor(kind) {
        const cut = cutoffMonth(this.cutoffMs());
        return seasonalOutlookCombined({
            bills: monthSeries(this.monthB, kind),
            items: (cut && this.series?.[kind]?.monthly) || {},
            cutoffMonth: cut
        }, { now: Date.now(), weeks: this.weeks });
    },

    renderOutlook() {
        const el = document.getElementById('rtOutlook');
        if (!el) return;
        if (!this.monthB.length && !this.series) {
            el.innerHTML = emptyState({ icon: 'trend', title: t('ui.trends.no_history_item') });
            return;
        }
        const shownKinds = kindsShown();
        if (!shownKinds.length) { el.innerHTML = ''; return; }
        const outlooks = shownKinds.map(kind => this.outlookFor(kind));
        // None of the rates has enough history: one line instead of three identical cards (U-76)
        if (outlooks.every(o => o.status !== 'ok')) {
            el.innerHTML = `<div class="rt-outlook rt-outlook-none"><div class="rt-outlook-head">${esc(t('ui.trends.not_enough_all'))}</div>
                <div class="rt-muted">${esc(explainOutlook(outlooks[0]))}</div></div>`;
            return;
        }
        el.innerHTML = shownKinds.map((kind, i) => {
            const label = fieldLabel(kind);
            const o = outlooks[i];
            const why = explainOutlook(o);
            if (o.status !== 'ok') {
                return `<div class="rt-outlook rt-outlook-none"><div class="rt-outlook-head">${esc(t('ui.trends.not_enough', { label }))}</div>
                    <div class="rt-muted">${esc(why)}</div></div>`;
            }
            const arrow = o.direction === 'up' ? '▲' : o.direction === 'down' ? '▼' : '▬';
            return `<div class="rt-outlook rt-outlook-${o.direction}">
                <div class="rt-outlook-head"><span class="rt-arrow">${arrow}</span> ${esc(label)}: ${esc(t(DIRECTION_KEYS[o.direction]))}</div>
                <div class="rt-outlook-meta"><span class="rt-conf rt-conf-${o.confidence}">${esc(t(CONFIDENCE_KEYS[o.confidence]))}</span>
                    ${esc(tn('ui.trends.years_of_data', o.seasons))}</div>
                <div class="rt-muted">${esc(why)}</div></div>`;
        }).join('');
    },

    periodLabel(p, withYear = true) {
        const lang = getLang();
        if (this.period === 'month') return monthLabel(p, lang, withYear);
        const day = Number(p.slice(8, 10));
        return t('ui.trends.week_of', { date: `${day} ${monthLabel(p.slice(0, 7), lang, withYear)}` });
    },

    renderTable() {
        const el = document.getElementById('rtTable');
        if (!el) return;
        const { periods, bills, items, cut, rows } = this.lineData();
        const byPeriod = new Map(rows.map(r => [r.period, r]));
        if (!periods.length) {
            el.innerHTML = emptyState({ icon: 'trend', title: t('ui.trends.no_data') });
            return;
        }
        const cols = ['purchase', 'wholesale', 'retail'].filter(k => seesRates(k));
        const margin = allKindsShown();
        const body = periods.slice().reverse().map(p => {
            const r = byPeriod.get(p);
            const fromItems = cut && p > cut;
            const rate = (k) => moneyText(fromItems ? items[k][p] : bills[k][p], 'rate');
            if (!r && !fromItems) return '';
            return `<tr><td>${esc(this.periodLabel(p))}</td>${cols.map(k => `<td>${rate(k)}</td>`).join('')}
                <td class="rt-src">${esc(t(fromItems ? 'ui.trends.src_items' : 'ui.trends.src_bills'))}</td>
                ${margin ? `<td class="${r?.margin < 0 ? 'rt-neg' : ''}">${moneyText(r ? r.margin : null, 'rate')}</td>` : ''}
                <td>${kgText(r?.kgBought)}</td><td>${kgText(r?.kgSold)}</td><td>${r ? r.bills : 0}</td></tr>`;
        }).join('');
        el.innerHTML = `<table class="table" data-rt-table><thead><tr>
            <th>${esc(t(this.period === 'week' ? 'ui.trends.th_week' : 'ui.trends.th_month'))}</th>${cols.map(k => `<th>${esc(t(KIND_KEYS[k]))}</th>`).join('')}
            <th>${esc(t('ui.trends.rate_source'))}</th>${margin ? `<th>${esc(t('ui.trends.margin_kg'))}</th>` : ''}
            <th>${esc(t('ui.trends.bought'))}</th><th>${esc(t('ui.trends.sold'))}</th><th>${esc(t('ui.trends.bills'))}</th></tr></thead>
            <tbody>${body}</tbody></table>`;
    },

    renderSteps() {
        const el = document.getElementById('rtSteps');
        if (!el) return;
        const cutoff = this.cutoffMs();
        if (!cutoff) {
            el.innerHTML = emptyState({ icon: 'trend', title: t('ui.trends.steps_after_history') });
            return;
        }
        const rows = rateChangeRows(this.series).filter(r => seesRates(r.kind));
        const current = kindsShown().map(k => `${esc(t(KIND_KEYS[k]))}: ${moneyText(this.series?.[k]?.current ?? null, 'rate')}`).join(' · ');
        const head = `<div class="rt-muted">${esc(t('ui.trends.current_items_rate'))} ${current}</div>`;
        if (!rows.length) {
            el.innerHTML = `${head}${emptyState({ icon: 'trend', title: t('ui.trends.no_items_changes', { date: dateText(cutoff) }) })}`;
            return;
        }
        el.innerHTML = `${head}<table class="table" data-rt-table><thead><tr><th>${esc(t('ui.trends.th_date'))}</th><th>${esc(t('ui.trends.th_rate'))}</th>
            <th>${esc(t('ui.trends.th_change'))}</th></tr></thead><tbody>
            ${rows.map(r => `<tr><td>${esc(dateText(r.at))}</td><td>${esc(t(KIND_KEYS[r.kind]))}</td><td>${moneyText(r.from, 'rate')} → ${moneyText(r.to, 'rate')}</td></tr>`).join('')}
            </tbody></table>`;
    },

    // ---------- charts (same hand-drawn canvas approach as Reports) ----------

    /** An empty chart is one short line, not an empty box (U-76); `key` says why when it is known. */
    noData(c, key = 'ui.trends.no_data') {
        c.canvas.hidden = true;
        const note = document.createElement('p');
        note.className = 'rt-nodata rt-muted';
        note.textContent = t(key);
        c.canvas.after(note);
    },

    /**
     * Lines over shared x labels with a min–max y scale (rates sit far above 0); the left edge fits the ₹ labels.
     * series: [{values: Array<number|null>, color, width?}]. Returns the layout for the tooltip.
     */
    drawLines(c, labels, series) {
        const { ctx, canvas } = c;
        const values = series.flatMap(s => s.values).filter(v => v !== null && v !== undefined);
        if (!values.length) return this.noData(c);
        const lo = Math.min(...values);
        const hi = Math.max(...values);
        const pad = Math.max((hi - lo) * 0.1, hi * 0.02, 0.5);
        const scale = niceScale(Math.max(0, lo - pad), hi + pad, 4);
        ctx.font = '12px Arial';
        const yLabel = (v) => formatRupees(v, { decimals: v < 100 ? 1 : 0 });
        const left = Math.ceil(Math.max(30, ...scale.ticks.map(v => (ctx.measureText(yLabel(v))?.width || 0))) + 8);
        const right = 12;
        const top = 10;
        const bottom = 24;
        const width = c.w || canvas.width;
        const height = c.h || canvas.height;
        const w = width - left - right;
        const h = height - top - bottom;
        const step = labels.length > 1 ? w / (labels.length - 1) : 0;
        const xAt = (i) => left + (labels.length > 1 ? i * step : w / 2);
        const yAt = (v) => top + h - ((v - scale.lo) / (scale.hi - scale.lo)) * h;

        ctx.strokeStyle = token('--line');
        ctx.lineWidth = 1;
        ctx.fillStyle = token('--ink-2');
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        scale.ticks.forEach(v => {
            const y = Math.round(yAt(v)) + 0.5;
            ctx.beginPath();
            ctx.moveTo(left, y);
            ctx.lineTo(width - right, y);
            ctx.stroke();
            ctx.fillText(yLabel(v), left - 6, y);
        });
        ctx.textBaseline = 'alphabetic';
        const every = Math.max(1, Math.ceil(labels.length / Math.max(1, Math.floor(w / 40))));
        labels.forEach((l, i) => {
            if (i % every !== 0) return;
            ctx.textAlign = i === 0 ? 'left' : (i === labels.length - 1 ? 'right' : 'center');
            ctx.fillText(l, xAt(i), height - 6);
        });

        series.forEach(s => {
            ctx.strokeStyle = s.color;
            ctx.fillStyle = s.color;
            ctx.lineWidth = s.width || 2.5;
            ctx.beginPath();
            let drawing = false;
            s.values.forEach((v, i) => {
                if (v === null || v === undefined) {
                    drawing = false;
                    return;
                }
                if (!drawing) ctx.moveTo(xAt(i), yAt(v));
                else ctx.lineTo(xAt(i), yAt(v));
                drawing = true;
            });
            ctx.stroke();
            s.values.forEach((v, i) => {
                if (v === null || v === undefined) return;
                ctx.beginPath();
                ctx.arc(xAt(i), yAt(v), 3, 0, Math.PI * 2);
                ctx.fill();
            });
        });
        return { xAt, yAt, step, left, top, h, n: labels.length };
    },

    /** Chart input of the open item, from memory only (year docs, loaded bills, Items-page history): no reads. */
    chartInput() {
        const itemId = this.itemId;
        const now = Date.now();
        const cutoffMs = this.cutoffMs();
        const item = (AppState.items || []).find(i => i.id === itemId);
        const lines = this.itemLinesCached(itemId);
        // Set rates only once this item's own Items-page history is in (never another item's, never a guess)
        const known = !!(cutoffMs && item && this.series && this.seriesItemId === itemId);
        let steps = null;
        let lowSteps = null;
        if (known) {
            steps = {};
            lowSteps = {};
            ITEM_RATE_KINDS.forEach(k => {
                steps[k] = this.series[k]?.steps || null;
                lowSteps[k] = rateSteps(item[RATE_FIELDS[k]], this.seriesEntries || [], k, lowestRate);
            });
        }
        const historyRead = known && this.seriesNote !== 'denied';
        const opts = { steps, cutoffMs, now };
        const loadedFrom = Number(AppState.historyLoadedFrom) || 0;
        // A history carried from the old app has no bills before the cutoff: days start there
        const dailyFrom = lines.length ? Math.max(loadedFrom, isCarriedHistory(this.meta) ? cutoffMs : 0) : null;
        const day = chartPoints(dayBuckets(lines), 'day', opts).filter(p => dailyFrom !== null && p.start >= dailyFrom);
        const hidden = kindsHidden();
        const mask = (list) => maskPoints(list, hidden);
        hidden.forEach(k => { if (steps) steps[k] = null; if (lowSteps) lowSteps[k] = null; });
        return {
            itemId, now, cutoffMs, lines: lines.filter(l => !hidden.includes(l.kind)), steps, lowSteps, historyRead, dailyFrom, loadedFrom,
            points: { day: mask(day), week: mask(chartPoints(this.weekB, 'week', opts)), month: mask(chartPoints(this.monthB, 'month', opts)) }
        };
    },

    /** Loaded bill lines per item, worked out once per change of the loaded bills. */
    linesMap() {
        const bills = loadedBills();
        const sig = `${bills.purchase.length}|${bills.retail.length}|${bills.wholesale.length}|${(AppState.items || []).length}|${AppState.historyLoadedFrom || 0}`;
        if (this.linesCache?.sig !== sig) this.linesCache = { sig, map: linesByItem(bills, AppState.items || []) };
        return this.linesCache.map;
    },

    itemLinesCached(itemId) {
        return (itemId && this.linesMap().get(itemId)) || [];
    },

    drawCharts() {
        if (!document.getElementById('rtRateChart')) return;
        const input = this.chartInput();
        this.chartData = input;
        if (!this.chip) this.chip = defaultChip(isDesktop());
        RateChartView.chip = this.chip;
        RateChartView.setData({
            ...input,
            colors: { purchase: chartColor('purchase'), retail: chartColor('retail'), wholesale: chartColor('wholesale'), bought: chartColor('bought'), sold: chartColor('sold') },
            allowed: kindsShown(),
            // Kg here comes from the history built from bills, not from the bills Insights › Items reads (U-76)
            kgNote: this.meta?.backfillDone ? 'ui.trends.no_data' : 'ui.trends.kg_needs_history',
            onRange: (win, chip) => this.onChartRange(win, chip)
        });
        RateChartView.draw();
        this.renderCurrentRates();
    },

    onChartRange(win, chip) {
        this.chartWin = win;
        this.chartChip = chip;
        clearTimeout(this.insightTimer);
        this.insightTimer = setTimeout(() => this.renderInsights(), 120);
    },

    /** One line above the chart (D-050): "Your rate now: Purchase ₹20 · Wholesale ₹21.8", only the kinds with a rate. */
    renderCurrentRates() {
        const el = document.getElementById('rtRateNow');
        if (!el) return;
        const list = ['purchase', 'retail', 'wholesale'].filter(k => ITEM_RATE_KINDS.includes(k) && seesRates(k))
            .map(k => [k, this.series?.[k]?.current ?? null]).filter(([, v]) => v !== null && Number.isFinite(Number(v)))
            .map(([k, v]) => `${t(KIND_KEYS[k])} ${rateNow(v)}`);
        el.textContent = list.length ? t('ui.trends.rate_now', { list: list.join(' · ') }) : '';
        el.hidden = !list.length;
    },

    /** The callouts for the chosen range (D-043), at most three, largest ₹ effect first. */
    insightsFor(win, chip) {
        const d = this.chartData;
        if (!d || !win) return [];
        const R = RateChartView;
        const pts = (w) => {
            const g = pickGranularity(w, d.dailyFrom);
            return inWindow(g === 'day' ? mixedPoints(d.points.day, d.points.week, d.dailyFrom) : d.points[g], w);
        };
        const all = allKindsShown();
        const margin = all ? rangeMargin(pts(win)) : null;
        let marginBefore = null;
        if (margin && chip && chip !== 'all') {
            const span = win.to - win.from;
            const prev = { from: win.from - span, to: win.from };
            if (prev.from >= R.bounds().min) marginBefore = rangeMargin(pts(prev));
        }
        return rankInsights({
            margin,
            marginBefore,
            leak: discountLeakLoaded(d.lines, d.lowSteps, win, d.cutoffMs, d.loadedFrom),
            stale: all && d.historyRead ? staleRate(d.lines, d.steps, d.cutoffMs, d.now, d.points.week) : null,
            // On an item page the busy line above already names the cheapest months (D-052)
            season: this.embed || !seesRates('purchase') ? null : seasonTip(d.points.month)
        });
    },

    renderInsights() {
        const el = document.getElementById('rtInsights');
        if (!el) return;
        const list = this.view === 'chart' ? this.insightsFor(this.chartWin, this.chartChip) : [];
        this.insights = list;
        const lang = getLang();
        const kindName = (k) => t(KIND_KEYS[k]);
        el.innerHTML = list.map(({ kind, data }) => {
            let text = '';
            let go = '';
            let tone = '';
            if (kind === 'margin') {
                text = data.split
                    ? t('ui.trends.ins_margin_split', { retail: rateTip(data.retail), wholesale: rateTip(data.wholesale) })
                    : t('ui.trends.ins_margin', { rate: rateTip(data.margin) });
                if (data.delta !== null && Math.abs(data.delta) >= 0.05) {
                    text += ` · ${t('ui.trends.ins_vs', { change: `${data.delta < 0 ? '▼' : '▲'}${rateTip(Math.abs(data.delta))}`, when: t(`ui.trends.vs_${this.chartChip}`) })}`;
                }
                tone = data.margin < 0 ? ' rt-insight-neg' : '';
            } else if (kind === 'leak') {
                const p = { rate: rateTip(data.perKg), kg: kgTip(data.kg), amount: moneyText(data.rupees) };
                text = data.since ? t('ui.trends.ins_leak_since', { ...p, date: formatDate(data.since, 'short') }) : t('ui.trends.ins_leak', p);
                tone = ' rt-insight-warn';
            } else if (kind === 'stale') {
                const key = data.changed ? 'ins_stale' : 'ins_stale_since';
                text = t(`ui.trends.${key}_${data.move > 0 ? 'up' : 'down'}`, {
                    rate: rateTip(Math.abs(data.move)), kind: kindName(data.kind), date: formatDate(data.since, 'short')
                });
                go = `<span class="rt-insight-go">${esc(t('ui.trends.ins_update'))}</span>`;
                tone = ' rt-insight-warn';
            } else if (kind === 'season') {
                const months = data.months.map(m => monthLabel(`2000-${String(m).padStart(2, '0')}`, lang, false)).join('–');
                text = t('ui.trends.ins_season', { months, rate: rateTip(data.avg) });
            }
            return `<button type="button" class="rt-insight${tone}" data-insight="${esc(kind)}" data-onclick="rateTrends.insightTap('${Helpers.escapeJsAttr(kind)}')"><span class="rt-insight-text">${esc(text)}</span>${go}</button>`;
        }).join('');
    },

    insightTap(kind) {
        const found = (this.insights || []).find(i => i.kind === kind);
        if (!found) return undefined;
        if (kind === 'stale') return this.openItemRates();
        if (kind === 'season') {
            document.getElementById('rtYearChart')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            return undefined;
        }
        const pts = RateChartView.points();
        const at = kind === 'leak' ? found.data.worstAt : (pts.length ? (pts[pts.length - 1].start + pts[pts.length - 1].end) / 2 : null);
        if (at) {
            document.getElementById('rtRateChart')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            RateChartView.showAt(at);
        }
        return undefined;
    },

    /** The item's sheet (Items & rates' edit sheet) over this page. */
    async openItemRates() {
        const id = this.itemId;
        if (!id) return;
        window.app?.items?.openEditModal?.(id);
    },

    // ---------- year chart (with values on hover / tap) ----------

    drawYearChart() {
        const canvas = document.getElementById('rtYearChart');
        const c = this.prepYearCanvas(canvas, 220);
        if (!c) return;
        const kind = this.yearKind();
        if (!kind) { this.yearChart = null; this.noData(c); return; }
        const series = monthSeries(this.monthB, kind);
        const years = [...new Set(Object.keys(series).map(m => Number(m.slice(0, 4))))].sort((a, b) => b - a).slice(0, YEAR_COLORS.length);
        const overlay = yearOverlay(series, years);
        const thisYear = Number(istMonthKey(Date.now()).slice(0, 4));
        const lang = getLang();
        const labels = Array.from({ length: 12 }, (_, i) => monthLabel(`2000-${String(i + 1).padStart(2, '0')}`, lang, false));
        const lines = years.map((y, i) => ({ year: y, values: overlay[y], color: YEAR_COLORS[i], width: y === thisYear ? 3.5 : 2 }));
        const layout = this.drawLines(c, labels, lines);
        this.yearChart = layout ? { layout, lines, labels, c } : null;
        if (layout && this.yearHover !== null && this.yearHover !== undefined) this.drawYearHover();
        this.bindYearChart(canvas);
        const legend = document.getElementById('rtYearLegend');
        if (legend) legend.innerHTML = years.map((y, i) => `<span><i class="rt-sw-year" style="--c:${YEAR_COLORS[i]}"></i>${y}</span>`).join('');
    },

    prepYearCanvas(canvas, cssH) {
        const ctx = canvas?.getContext?.('2d');
        if (!ctx) return null;
        canvas.hidden = false;
        canvas.parentElement?.querySelector(':scope > .rt-nodata')?.remove();
        const w = Math.max(280, canvas.parentElement?.clientWidth || 600);
        const dpr = Math.min(3, window.devicePixelRatio || 1);
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(cssH * dpr);
        canvas.style.setProperty('--h', `${cssH}px`);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, w, cssH);
        return { canvas, ctx, w, h: cssH };
    },

    bindYearChart(canvas) {
        if (!canvas || canvas.dataset.bound) return;
        canvas.dataset.bound = '1';
        const pick = (e) => {
            const yc = this.yearChart;
            if (!yc) return null;
            const x = e.clientX - canvas.getBoundingClientRect().left;
            const i = Math.round((x - yc.layout.left) / (yc.layout.step || 1));
            return Math.max(0, Math.min(yc.layout.n - 1, i));
        };
        canvas.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') this.setYearHover(pick(e)); });
        canvas.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') this.setYearHover(null); });
        canvas.addEventListener('pointerup', (e) => {
            if (e.pointerType === 'mouse') return;
            const i = pick(e);
            this.setYearHover(i === this.yearHover ? null : i);
        });
    },

    setYearHover(i) {
        if (i === this.yearHover) return;
        this.yearHover = i;
        this.drawYearChart();
        if (i === null) {
            const tip = document.getElementById('rtYearTip');
            if (tip) tip.hidden = true;
        }
    },

    drawYearHover() {
        const yc = this.yearChart;
        const tip = document.getElementById('rtYearTip');
        const i = this.yearHover;
        if (!yc || !tip || i === null || i === undefined) return;
        const { ctx } = yc.c;
        const x = Math.round(yc.layout.xAt(i)) + 0.5;
        ctx.strokeStyle = token('--ink-2');
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x, yc.layout.top);
        ctx.lineTo(x, yc.layout.top + yc.layout.h);
        ctx.stroke();
        const rows = yc.lines.filter(l => l.values[i] !== null && l.values[i] !== undefined)
            .map(l => `<div class="rt-tip-line"><i class="rt-sw-year" style="--c:${esc(l.color)}"></i>${esc(l.year)} <strong>${esc(rateTip(l.values[i]))}</strong></div>`).join('');
        tip.innerHTML = `<div class="rt-tip-date">${esc(yc.labels[i])}</div>${rows || `<div class="rt-tip-line">${esc(t('ui.trends.no_data'))}</div>`}`;
        tip.hidden = false;
        const wrapW = tip.parentElement?.clientWidth || 0;
        const cx = (yc.c.canvas.offsetLeft || 0) + x;
        const left = cx > wrapW / 2 ? cx - tip.offsetWidth - 12 : cx + 12;
        tip.style.setProperty('--tip-x', `${Math.round(Math.max(0, Math.min(left, wrapW - tip.offsetWidth)))}px`);
        tip.style.setProperty('--tip-y', `${Math.round((yc.c.canvas.offsetTop || 0) + 4)}px`);
    },

    /**
     * Every item's year doc for one year (≤ YEAR_MAX reads), for the season calendar (I5, Today's stock-up I9).
     * Settled years are kept on the device per backfill; the running year for the running month (the calendar
     * uses whole months only, so its months so far don't change within the month): reopening costs no reads.
     */
    async yearStats(year) {
        if (this.yearDocs.has(year)) return this.yearDocs.get(year);
        const at = Number(this.meta?.backfillAt) || 0;
        const settled = isSettledYear(year, Date.now());
        const month = istMonthKey(Date.now());
        const cached = readJson(`${YEAR_CACHE_PREFIX}${year}`);
        if (cached && cached.at === at && Array.isArray(cached.docs) && (settled || cached.month === month)) {
            const res = { docs: cached.docs, more: !!cached.more };
            this.yearDocs.set(year, res);
            return res;
        }
        const res = await FirebaseService.loadRateStatsForYear(year, YEAR_MAX);
        const compact = { docs: res.docs.filter(d => d.itemId && String(d.year) === year).map(compactYearDoc), more: res.more };
        this.yearDocs.set(year, compact);
        writeJson(`${YEAR_CACHE_PREFIX}${year}`, { at, ...(settled ? {} : { month }), ...compact });
        return compact;
    }
};

if (typeof window !== 'undefined') window.addEventListener('aadhat:themechange', () => RateTrendsManager.redrawCharts());
