/**
 * @fileoverview Today › Needs attention, its lines (D-052; Insights' old To do): today's sales below cost (I8, D-127:
 * one per bill, the Day report's own "Sold below cost" record, hidden once reviewed, a tap opens the bill), then
 * this month's low-profit items (I7), "Mahua season in 3 weeks: stock up" (I9) and items not selling for 30 days, one
 * line each with ›, the top three and "+N more". A sale whose cost is in doubt (I8-DOUBT, also an item sold beyond
 * stock) is a data problem, not an action: it goes to the Anomalies list. Worked out from the bills already on the
 * phone; the season calendar (rateStats year docs) is read through Rate trends' kept copies, at most once a month on a phone.
 * Imported by Today when the phone is idle; renders nothing itself (Today draws the lines).
 * @module modules/needs-attention
 */

import { AppState } from '../utils/state.js';
import { FirebaseService } from '../firebase/firestore-service.js';
import { t, tn, getLang } from '../i18n/index.js';
import { pickLang } from '../i18n/localize.js';
import { formatAmount, screenMinus } from '../utils/money.js';
import { pickReplayBase } from '../utils/finance-calc.js';
import { historyLoadedFrom, isFullHistoryLoaded } from '../utils/history-window.js';
import { findDeadStock } from '../utils/dead-stock.js';
import { can, canOpenSection } from '../utils/role-access.js';
import {
    moneySummary, periodRange, itemSummary, belowCostCheck, belowCostLines, lowProfitItems, seasonIndex, seasonWindow, stockUpItems,
    soldKgByMonth, seasonKgTotal, weeklyKgWindow, weeklyKgByItem, roundTo
} from '../utils/business-metrics.js';
import { insightsSettings } from '../utils/insights-config.js';
import { addDaysToKey, anomalyText, belowCostAnomalies, costDoubtAnomalies, istDayKey, istDayStartMs } from '../utils/anomalies.js';

/** Lines shown before "+N more". */
export const ATTENTION_TOP = 3;
const NOT_SELLING_DAYS = 30;

const nameOf = (r) => (getLang() === 'hi' ? r.itemHi || r.item : r.item) || '';

export const NeedsAttention = {
    ATTENTION_TOP,
    seasonDocs: null,
    seasonLoading: null,
    /** The last load failed: tried again at the next draw, at most every 10 minutes. */
    seasonFailedAt: 0,

    cfg() { return insightsSettings(AppState.settings?.insights); },
    may(permission) { return can(AppState.userRole, permission, AppState.settings?.roleAccess); },
    /** Who reviews the Day report's records (Looks right): owners and managers. */
    mayReview() { return AppState.userRole === 'owner' || AppState.userRole === 'manager'; },
    maySeasons() { return canOpenSection('insights', 'item', AppState.userRole, AppState.settings?.roleAccess); },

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

    covered(from) {
        return isFullHistoryLoaded() || (Number.isFinite(from) && from >= historyLoadedFrom());
    },

    /**
     * The season calendar's year docs (I5), through Rate trends' kept copies: settled years once per backfill,
     * the running year once a month. Resolves to null when they can't be read (offline, rules), and, with
     * `whenBuilt`, before the rate history is built (no calendar to read: only the status read).
     * @param {{whenBuilt?: boolean}} [opts]
     * @returns {Promise<?Array<Object>>}
     */
    loadSeasons({ whenBuilt = true } = {}) {
        if (this.seasonDocs) return Promise.resolve(this.seasonDocs);
        if (this.seasonLoading) return this.seasonLoading;
        if (Date.now() - this.seasonFailedAt < 10 * 60 * 1000) return Promise.resolve(null);
        this.seasonLoading = (async () => {
            const RT = (await import('./rate-trends.js')).RateTrendsManager;
            const meta = await RT.loadMeta();
            if (whenBuilt && !meta?.backfillDone) {
                this.seasonFailedAt = Date.now();
                return null;
            }
            const all = [];
            for (const year of seasonWindow(new Date()).years) {
                const res = await RT.yearStats(year);
                all.push(...(res.docs || []));
            }
            this.seasonDocs = all;
            return all;
        })().catch(e => {
            this.seasonFailedAt = Date.now();
            console.warn('Needs attention: season calendar not read:', e?.message || e);
            return null;
        }).finally(() => { this.seasonLoading = null; });
        return this.seasonLoading;
    },

    /**
     * I9: kg sold per week over the last 8 weeks (or the weeks of bills loaded, if fewer), per item key: one
     * summary for all items. null under 2 loaded weeks.
     * @param {Date} now
     * @returns {?{byItem: Map<string, number>, weeks: number}} weeks: the weeks of bills used (≤ 8)
     */
    weeklySoldKg(now) {
        const w = weeklyKgWindow(now.getTime(), isFullHistoryLoaded() ? -Infinity : historyLoadedFrom());
        if (!w) return null;
        const m = moneySummary(this.input(w.from), { from: w.from, to: w.to }, { detail: true });
        return { byItem: weeklyKgByItem(itemSummary(m), w.weeks), weeks: w.weeks };
    },

    /** I9: items to stock up before their busy month (season calendar + kg sold a week + stock now). */
    stockUpRows(now) {
        if (!this.seasonDocs || AppState.stockReady === false) return [];
        const w = this.weeklySoldKg(now);
        if (!w) return [];
        const weekly = w.byItem;
        const byItem = soldKgByMonth(this.seasonDocs, seasonWindow(now));
        const items = new Map((AppState.items || []).map(i => [i.id, i]));
        const lang = getLang();
        const rows = [...byItem.entries()].map(([itemKey, kg]) => {
            const it = items.get(itemKey);
            return {
                itemKey, name: it ? (lang === 'hi' ? it.hindiName || it.name : it.name) : itemKey, total: seasonKgTotal(kg), index: seasonIndex(kg),
                qty: Number(AppState.stock?.[itemKey]?.quantity) || 0, weeklyKg: weekly.get(itemKey) || 0
            };
        }).filter(r => r.index && r.total > 0 && items.has(r.itemKey));
        return stockUpItems(rows, now, {}, this.cfg());
    },

    deadCount(now) {
        try {
            return findDeadStock({
                stock: AppState.stock || {}, items: AppState.items || [],
                sources: { purchases: AppState.purchaseHistory, wholesaleSales: AppState.salesHistory, retailSales: AppState.retailSalesHistory },
                now: now.getTime(), minDays: NOT_SELLING_DAYS, windowStart: isFullHistoryLoaded() ? 0 : historyLoadedFrom()
            }).length;
        } catch (e) {
            console.warn('Needs attention: not selling not worked out:', e);
            return 0;
        }
    },

    /**
     * The lines, in order (today's sales below cost, then this month's low profit, stock up, not selling), and the
     * data problems for the Day report and Anomalies. Below cost (D-127) is today's bills only: one record per bill
     * (belowCostAnomalies, the Day report's own record and tap), never a month's old sale; a line whose cost is not
     * known (I8-DOUBT, or an item sold beyond stock this month: Insights' "Cost not known") is a "Sold with cost not
     * known" data problem instead. One replay of this month serves both (today's lines are its lines of today).
     * @param {Date} [now]
     * @returns {{rows: Array<{kind: 'below'|'low'|'stock'|'dead', text: string, itemKey?: string, anomaly?: Object}>,
     *   problems: Array<Object>, belowCostDays: ?Array<string>}} belowCostDays: the IST days (yesterday, today) whose below-cost records the replay covered (null when not worked out)
     */
    compute(now = new Date()) {
        const cfg = this.cfg();
        const r = periodRange('this-month', now, cfg);
        const day = periodRange('today', now, cfg);
        /** @type {Array<{kind: 'below'|'low'|'stock'|'dead', text: string, itemKey?: string, anomaly?: Object}>} */
        const rows = [];
        let problems = [];
        /** @type {?Array<string>} */
        let belowCostDays = null;
        // ₹ lost and ₹ per ₹100 are profit figures: not for roles without 'profit'
        if (this.may('profit')) {
            // The month (as Insights' "this month") when its bills are on the phone, else today alone
            const span = this.covered(r.from) ? r : this.covered(day.from) ? day : null;
            const m = span ? moneySummary(this.input(span.from), span, { detail: true }) : null;
            // Records with a review (the Day report's): owners and managers only
            const todayKey = istDayKey(now.getTime());
            const yStart = istDayStartMs(addDaysToKey(todayKey, -1));
            // On the 1st (or with only today's bills in the month replay) yesterday comes before it: replay from yesterday for the records
            const early = !!m && !!span && this.mayReview() && yStart < span.from && this.covered(yStart);
            const bm = early ? moneySummary(this.input(yStart), { from: yStart, to: day.to }, { detail: true }) : m;
            const bFrom = early ? yStart : span?.from ?? Infinity;
            if (bm?.detail?.stock && this.mayReview()) {
                // Yesterday's records too (the Day report's other day) follow the replay; Today's lines are today's alone
                const days = [addDaysToKey(todayKey, -1), todayKey].filter(k => istDayStartMs(k) >= bFrom);
                const end = istDayStartMs(addDaysToKey(todayKey, 1));
                const lines = days.length ? belowCostLines(bm).filter(l => l.t !== null && l.t >= istDayStartMs(days[0]) && l.t < end) : [];
                const below = belowCostAnomalies(lines, now.getTime());
                below.filter(a => a.dayKey === todayKey).forEach(a => rows.push({ kind: 'below', anomaly: a, text: pickLang(anomalyText(a)) }));
                problems = [...below, ...costDoubtAnomalies(belowCostCheck(bm, { from: istDayStartMs(todayKey), to: end }).uncertain, now.getTime())];
                belowCostDays = days.length ? days : null;
            }
            if (m && span === r) {
                lowProfitItems(itemSummary(m), cfg).forEach(x => rows.push({
                    kind: 'low', itemKey: x.itemKey,
                    text: screenMinus(t(x.per100 < 0 ? 'ui.today.na_loss' : 'ui.today.na_low', { item: nameOf(x), value: formatAmount(roundTo(x.per100, 1), 'per100') }))
                }));
            }
        }
        if (this.maySeasons()) {
            this.stockUpRows(now).forEach(x => rows.push({ kind: 'stock', itemKey: x.itemKey, text: t('ui.today.na_stock_up', { item: x.name, weeks: x.weeksToBusy }) }));
        }
        const dead = this.deadCount(now);
        if (dead > 0) rows.push({ kind: 'dead', text: tn('ui.today.na_dead', dead, { n: dead }) });
        return { rows, problems, belowCostDays };
    }
};
