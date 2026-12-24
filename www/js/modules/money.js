/**
 * @fileoverview Money page (docs/insights-redesign.md §5.2): profit, cash,
 * spending and worth for one period, each with "vs previous" and "vs last
 * year", a plain takeaway and "tap any number to see what makes it up".
 * Every figure comes from utils/business-metrics.js; this module only reads
 * AppState, month snapshots and cash sessions, and renders.
 * Its parts, spread into MoneyManager: money-labour.js, money-withdrawals.js, money-worth-accounts.js and
 * money-month-snapshots.js; the render helpers they share are in money-view.js.
 * @module modules/money
 */

import { AppState } from '../utils/state.js';
import { STORAGE_FULL_KEY } from '../utils/storage-full.js';
import { FirebaseService } from '../firebase/firestore-service.js';
import { UIManager } from '../ui/ui-manager.js';
import { FinanceBreakdownSheet } from '../ui/finance-breakdown-sheet.js';
import { t, tn, getLang } from '../i18n/index.js';
import { formatRupees, formatAmount, moneyText, screenMinus } from '../utils/money.js';
import {
    formatMonth, formatDay, toLocalISODate, monthStart, addLocalDays, periodBounds, endUpToNow,
    daysInMonth
} from '../utils/dates.js';
import { pickReplayBase } from '../utils/finance-calc.js';
import { historyLoadedFrom, isFullHistoryLoaded, ensureHistoryFrom } from '../utils/history-window.js';
import {
    moneySummary, periodRange, comparisonRanges, change, fiscalYearLabel, periodCompare,
    roundTo, sharePct, moneyInOutByDay, salesPurchasesByDay, compareDelta, expensePer100Sales, drawerTerm, stepDayOrWeek,
    dayOrWeekSpan, periodHasRecords, DRAWER_MAX_AGE_DAYS
} from '../utils/business-metrics.js';
import { dayBars, daysMs } from '../utils/chart-window.js';
import { insightsSettings } from '../utils/insights-config.js';
import { getInsightsContext, setInsightsContext } from '../utils/insights-context.js';
import { figuresFromSnapshot, rangeFigures, monthBounds, monthKeysBetween, lastMonthKeys, monthKeyOf, isOutdated } from '../utils/month-snapshots.js';
import { profitTakeaways, noSalesTakeaway, spendingTakeaways, caveatKey } from '../utils/takeaways.js';
import { can, canOpenSection } from '../utils/role-access.js';
import { Exporter } from '../services/exporter.js';
import { dataSignature } from '../utils/render-memo.js';
import { overAllowance } from '../utils/number-checks.js';
import { openExternal } from '../utils/open-external.js';
import { APP_IDENTITY } from '../config/app-identity.js';
import { PrinterService } from '../services/printer.js';
import { moneyHtml, emptyState } from '../ui/components.js';
import { icon } from '../ui/icons.js';
import { warningNotesHtml } from '../ui/disclosure.js';
import { expenseTypeLabelKey } from '../utils/linked-expense.js';
import { doubtfulRatesNoticeHtml } from '../ui/doubtful-rates.js';
import { billingSeesRates } from '../ui/rate-access.js';
import {
    compareBarHtml, writeBar, compareTableHtml, compareTarget, choosePreset, chooseCompare, applyDates, applySaved,
    saveCurrentRange, removeCurrentRange, periodText, presetSelectValue, summaryLines, summaryText, summaryCanvas,
    toggleCompareBar
} from '../ui/period-compare.js';
import { infoTipHtml } from '../ui/info-tip.js';
import { createTimeChart } from '../ui/time-chart.js';
import { spendingSplit, spendingByDay } from '../utils/spending-chart.js';
import { esc, TM, SESSION_TTL_MS, routeAvailable, takeawayTipHtml, takeawayText, tipWithLinkHtml, deltaLineHtml, deltaPillHtml } from './money-view.js';
import { MoneyLabour } from './money-labour.js';
import { MoneyWithdrawals } from './money-withdrawals.js';
import { MoneyWorthAccounts, WORTH_SERIES, WORTH_WHY_SERIES } from './money-worth-accounts.js';
import { MoneyMonthSnapshots } from './money-month-snapshots.js';
import { CashManagementManager } from './cash-management.js';
import { sessionForDate } from '../utils/cash-session.js';
import { expectedCash } from '../utils/calc/cash.js';
export { routeAvailable, takeawayParams, takeawayHtml, compareHtml, vsItem, barsSvg } from './money-view.js';

const SECTIONS = ['profit', 'spending', 'inout', 'labour', 'worth'];
/** Money in and out is the In & out tab's headline breakdown (F62, D-096); 'cash' (route money-cash) opens it there. */
const sectionOf = (s) => (s === 'cash' ? 'inout' : s);

const listIds = new WeakMap();
let nextListId = 1;
const listId = (list) => {
    if (!Array.isArray(list) || !list.length) return 0;
    if (!listIds.has(list)) listIds.set(list, nextListId++);
    return listIds.get(list);
};

export const MoneyManager = {
    ...MoneyLabour,
    ...MoneyWithdrawals,
    ...MoneyWorthAccounts,
    ...MoneyMonthSnapshots,
    /** Worth opens first (owner, 9 Dec); the last section stays open for the rest of the visit. */
    section: 'worth',
    snapshots: {},
    snapshotsLoaded: false,
    staleSeen: {},
    sessionCache: new Map(),
    sharedAccounts: { state: 'idle', list: null, map: null },
    accountEdits: 0,
    editingAccount: null,
    adjustingAccount: null,
    building: false,
    lastSummary: null,
    summaryCache: { sig: null, map: new Map(), computed: 0 },
    /** Set by the first init(): a data refresh before it (the page's first open) would draw the default tab, not the route's. */
    opened: false,

    /** Opens the page (from the side menu or a route like money-cash). */
    init(section) {
        this.opened = true;
        if (section && SECTIONS.includes(sectionOf(section))) this.section = sectionOf(section);
        if (this.section === 'labour' && !this.labourAllowed()) this.section = 'worth';
        this.setupTaps();
        this.sharedAccounts = { ...this.sharedAccounts, stale: true };
        const sel = document.getElementById('moneyPreset');
        const { preset } = getInsightsContext();
        if (sel) sel.value = /^month:/.test(preset) ? 'this-month' : presetSelectValue(preset);
        this.showSection(this.section);
        this.render();
        if (section === 'cash') this.revealCash();
        this.loadSnapshots().catch(e => console.error('Money: month snapshots failed:', e));
    },

    setSection(section) {
        if (!SECTIONS.includes(sectionOf(section))) return;
        if (section === 'labour' && !this.labourAllowed()) return;
        this.section = sectionOf(section);
        this.showSection(this.section);
        this.render();
        if (section === 'cash') this.revealCash();
    },

    revealCash() {
        this.showBlock('moneyCash', true);
        document.getElementById('moneyCash')?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
    },

    /**
     * The block a headline opens (D-096): Profit's working (moneyLadder) and In & out's Money in and out (moneyCash), shown
     * under their headline; `open` null toggles. Every [data-toggle] naming it says whether it is open.
     */
    showBlock(id, open = null) {
        const el = document.getElementById(id);
        if (!el) return;
        el.hidden = open === null ? !el.hidden : !open;
        document.querySelectorAll(`#money [data-toggle="${id}"]`).forEach(b => b.setAttribute('aria-expanded', String(!el.hidden)));
    },

    /** Number checks › Stock check (M17 moved there, D-096), for the period Money shows. */
    openStockCheck() {
        const nav = window.app?.nav;
        if (!nav) return Promise.resolve();
        return Promise.resolve(nav.showTab('diagnostics'))
            .then(() => window.app?.diagnostics?.openStockCheck?.())
            .catch(e => console.warn('Money: opening the stock check failed:', e));
    },

    /**
     * Money's charts (D-050, D-065), one each, made on first use: Profit by month, Sales & purchases by month, Money in and
     * Money out by day (cash and online stacked) and Spending by month (stacked by category), all bars; Net worth over
     * time, a line. Each has its series chips. Their data comes in with setData() on each render; no reads of their own.
     */
    chart(name) {
        this.charts = this.charts || {};
        if (this.charts[name]) return this.charts[name];
        const lang = () => getLang();
        const day = (p) => (p.gran === 'month' ? formatMonth(p.start, { lang: lang() })
            : p.gran === 'week' ? t('ui.money.tip_week', { day: formatDay(p.start, { lang: lang(), year: false }) }) : formatDay(p.start, { lang: lang() }));
        const open = (p) => (p.gran === 'month' ? this.openMonth(p.key) : this.openDays(p));
        const cashOnline = [{ id: 'cash', labelKey: 'ui.money.series_cash', color: 'wholesale' }, { id: 'online', labelKey: 'ui.money.series_online', color: 'purchase' }];
        // A title that names the bars drawn (D-096): a bar a month, a day when zoomed into the period, a week beyond 90 days
        const salesTitle = { titleId: 'moneySalesTitle', titleKeys: { month: 'ui.money.sales_by_month', week: 'ui.money.sales_by_week', day: 'ui.money.sales_by_day' } };
        const flowTitle = { titleId: 'moneyFlowTitle', titleKeys: { month: 'ui.money.cash_by_month', week: 'ui.money.cash_by_week', day: 'ui.money.cash_by_day' } };
        const specs = {
            sales: {
                id: 'moneySalesChart', kind: 'group', labelKey: 'ui.money.sales_by_month', chips: ['3m', '6m', '1y', 'all'], defaultChip: '1y',
                minSpan: daysMs(7), date: day, onOpen: open, ...salesTitle,
                series: [{ id: 'sales', labelKey: 'ui.money.series_sales', color: 'retail' }, { id: 'purchases', labelKey: 'ui.money.series_purchases', color: 'purchase' }]
            },
            profit: {
                id: 'moneyProfitChart', kind: 'group', labelKey: 'ui.money.profit_by_month', chips: ['3m', '6m', '1y', 'all'], defaultChip: '1y',
                minSpan: daysMs(60), date: day, onOpen: open,
                series: [{ id: 'profit', labelKey: 'ui.money.series_profit', color: 'sign' }, { id: 'ly', labelKey: 'ui.money.series_last_year', color: 'muted' }]
            },
            in: {
                id: 'moneyInChart', kind: 'stack', labelKey: 'ui.money.view_in', chips: ['1m', '3m', '6m', '1y', 'all'], defaultChip: '3m',
                date: day, onOpen: open, series: cashOnline, ...flowTitle
            },
            out: {
                id: 'moneyOutChart', kind: 'stack', labelKey: 'ui.money.view_out', chips: ['1m', '3m', '6m', '1y', 'all'], defaultChip: '3m',
                date: day, onOpen: open, series: cashOnline, ...flowTitle
            },
            spend: {
                id: 'moneySpendChart', kind: 'stack', labelKey: 'ui.money.spending_by_month', chips: ['3m', '6m', '1y', 'all'], defaultChip: '1y',
                minSpan: daysMs(7), date: day, onOpen: open,
                titleId: 'moneySpendTitle', titleKeys: { month: 'ui.money.spending_by_month', week: 'ui.money.spending_by_week', day: 'ui.money.spending_by_day' },
                // Set on each render from the data (renderSpendChart): the top categories, Other, Labour, Crew pay, Personal, Withdrawals
                series: []
            },
            worth: {
                id: 'moneyWorthChart', kind: 'line', labelKey: 'ui.money.worth_over_time', chips: ['3m', '6m', '1y', 'all'], defaultChip: '1y',
                minSpan: daysMs(30), onOpen: (p) => this.openWorthMonth(p.est ? p.key.slice(2) : monthKeyOf(p.start)),
                date: (p) => (p.key === 'now' ? t('ui.money.tip_now') : formatDay(p.start, { lang: lang() })),
                // Set on each render (renderWorth): Net worth, and Estimated (dashed) when there are months before it was saved (M15-EST)
                series: [WORTH_SERIES.worth]
            },
            // What changed net worth (M15-WHY, D-121): a bar a month, its parts stacked; the total is the month's change
            worthWhy: {
                id: 'moneyWorthWhyChart', kind: 'stack', labelKey: 'ui.money.worth_why_chart', chips: ['3m', '6m', '1y', 'all'], defaultChip: '1y',
                minSpan: daysMs(60), onOpen: (p) => this.openWorthMonth(p.key),
                date: (p) => (p.est ? t('ui.money.tip_estimated', { when: day(p) }) : day(p)),
                series: [...WORTH_WHY_SERIES]
            }
        };
        this.charts[name] = createTimeChart(specs[name]);
        return this.charts[name];
    },

    /** The chart the Out | In switch shows (Out first, D-065), kept for the visit. */
    views: { flow: 'out' },

    /** A chart switch: shows that chart and draws it (a hidden canvas has no width). */
    setView(kind, view) {
        this.views = { ...this.views, [kind]: view };
        this.syncViews();
        const c = this.charts?.[view];
        if (c?.data) c.draw();
    },

    syncViews() {
        const show = { moneyInChart: this.views.flow === 'in', moneyOutChart: this.views.flow === 'out' };
        Object.entries(show).forEach(([id, on]) => { const el = document.getElementById(id); if (el) el.hidden = !on; });
        document.querySelectorAll('#money [data-view]').forEach(b => {
            const [kind, view] = b.dataset.view.split(':');
            b.setAttribute('aria-pressed', String(this.views[kind] === view));
        });
    },

    /** A month bar's "Open ›": Money for that month. */
    openMonth(key) {
        setInsightsContext({ preset: key === monthKeyOf(Date.now()) ? 'this-month' : `month:${key}` });
        const sel = document.getElementById('moneyPreset');
        if (sel) sel.value = presetSelectValue(getInsightsContext().preset);
        this.render();
        document.getElementById('money')?.scrollIntoView?.({ block: 'start' });
    },

    /** A day (or week) bar's "Open ›": Money for that day (or Monday to Sunday). */
    openDays(p) {
        const first = toLocalISODate(new Date(p.start));
        const last = toLocalISODate(addLocalDays(new Date(p.end), -1));
        setInsightsContext({ preset: `range:${first}:${last}` });
        const sel = document.getElementById('moneyPreset');
        if (sel) sel.value = presetSelectValue(getInsightsContext().preset);
        this.render();
        document.getElementById('money')?.scrollIntoView?.({ block: 'start' });
    },

    showSection(section) {
        document.querySelectorAll('#money [data-money-pane]').forEach(el => { el.hidden = el.dataset.moneyPane !== section; });
        document.querySelectorAll('#money [data-money-section]').forEach(b => {
            const on = b.dataset.moneySection === section;
            b.classList.toggle('active', on);
            b.setAttribute('aria-selected', String(on));
        });
        // Worth is where things stand now (#92): no period, no compare / share
        const worth = section === 'worth';
        ['moneyPeriodBar', 'moneyCmpToggle', 'moneyCmpBar'].forEach(id => {
            const el = document.getElementById(id);
            if (el) el.hidden = worth || (section === 'labour' && id === 'moneyCmpToggle');
        });
        const now = document.getElementById('moneyNow');
        if (now) now.hidden = !worth;
    },

    /** Labour (no tab, owner 8 Dec): its ‹ goes back to where it was opened from (Today › Labour), else to Spending. */
    labourBack() {
        if (typeof window !== 'undefined' && window.history?.state?.happaTab && window.history.length > 1) {
            window.history.back();
            return;
        }
        this.setSection('spending');
    },

    /** Phone: opens / closes "Compare & share" (#92). */
    toggleCompare() {
        toggleCompareBar('money');
    },

    setPreset(preset) {
        choosePreset(preset);
        const sel = document.getElementById('moneyPreset');
        if (sel) sel.value = presetSelectValue(getInsightsContext().preset);
        this.render();
    },

    // Period B (#140): compare with any preset or two chosen days; saved ranges on this phone.
    setCompare(value) {
        chooseCompare(value);
        this.render();
    },

    applyDates(which) {
        if (!applyDates('money', which)) UIManager.showToast(t('msg.cmp.pick_both_days'));
        this.render();
    },

    applySaved(id) {
        if (applySaved(id)) {
            const sel = document.getElementById('moneyPreset');
            if (sel) sel.value = presetSelectValue(getInsightsContext().preset);
        }
        this.render();
    },

    saveRange() {
        const res = saveCurrentRange();
        UIManager.showToast(res.ok ? t('msg.cmp.saved') : t(res.full ? STORAGE_FULL_KEY : 'msg.cmp.not_saved'));
        this.render();
    },

    removeRange() {
        removeCurrentRange();
        this.render();
    },

    /** ‹ / ›: one month (month periods) or one year (year periods) back / forward. */
    step(dir) {
        const now = new Date();
        const r = this.range();
        const { preset } = getInsightsContext();
        const dayOrWeek = stepDayOrWeek(preset, dir, now);
        if (dayOrWeek) {
            setInsightsContext({ preset: dayOrWeek });
        } else if (/year$/.test(preset)) {
            setInsightsContext({ preset: preset === 'this-year' ? (dir < 0 ? 'last-year' : 'this-year') : (dir > 0 ? 'this-year' : 'last-year') });
        } else if (/-fy$/.test(preset)) {
            setInsightsContext({ preset: dir < 0 ? 'last-fy' : 'this-fy' });
        } else {
            const from = Number.isFinite(r.from) ? new Date(r.from) : now;
            const target = monthStart(from, dir);
            if (target > now) return;
            const key = monthKeyOf(target.getTime());
            setInsightsContext({ preset: key === monthKeyOf(now.getTime()) ? 'this-month' : `month:${key}` });
        }
        const sel = document.getElementById('moneyPreset');
        const p = getInsightsContext().preset;
        if (sel) sel.value = presetSelectValue(p);
        this.render();
    },

    cfg() {
        return insightsSettings(AppState.settings?.insights);
    },

    can(permission) {
        return can(AppState.userRole, permission, AppState.settings?.roleAccess);
    },

    /** Money › Labour: owner and managers who see Money (SECTION_TABS money:labour). */
    labourAllowed() {
        return canOpenSection('money', 'labour', AppState.userRole, AppState.settings?.roleAccess);
    },

    range() {
        return periodRange(getInsightsContext().preset, new Date(), this.cfg());
    },

    periodLabel(r = this.range()) {
        const lang = getLang();
        const { preset } = getInsightsContext();
        if (r.custom || r.day || r.week) return periodText(r, preset, lang);
        if (r.month) {
            const label = formatMonth(r.from, { lang });
            if (preset !== 'this-month') return label;
            const day = new Date().getDate();
            return day === 1 ? formatDay(r.from, { lang }) : t('ui.money.month_to_date', { month: label, day });
        }
        if (preset === 'last-30') return t('ui.money.p_last_30');
        if (/year$/.test(preset)) return String(new Date(r.from).getFullYear());
        if (r.fy) return t('ui.money.fy_label', { years: fiscalYearLabel(r.fy) });
        return t('ui.money.p_all');
    },

    /** CMP label for this month so far: the same days of the other month, "1–8 Oct"; all of it, "Oct". */
    monthToDate(x, year) {
        const lang = getLang();
        const day = Number(periodBounds(x.from, x.to).last.slice(8));
        if (day >= daysInMonth(x.from)) return formatMonth(x.from, { lang, year });
        return day === 1 ? formatDay(x.from, { lang, year })
            : t('ui.money.cmp_days', { month: formatMonth(x.from, { lang, year }), day });
    },

    /** Bills, expenses… as the calculation layer wants them. */
    input(from, sessions = []) {
        const base = pickReplayBase({
            checkpoint: FirebaseService.getStockCheckpointState?.() || null,
            fullHistory: isFullHistoryLoaded(),
            from
        });
        return {
            purchases: AppState.purchaseHistory || [],
            wholesaleSales: AppState.salesHistory || [],
            retailSales: AppState.retailSalesHistory || [],
            stockAdjustments: AppState.stockAdjustments || [],
            expenses: AppState.expensesHistory || [],
            withdrawals: AppState.withdrawalsHistory || [],
            items: AppState.items || [],
            sessions: sessions.list || [],
            duesComplete: sessions.complete !== false,
            base
        };
    },

    /** Loaded bills cover [from, …)? */
    covered(from) {
        if (isFullHistoryLoaded()) return true;
        return Number.isFinite(from) && from >= historyLoadedFrom();
    },

    /**
     * Cash sessions for a range (their due-payment legs count payments on bills no longer loaded).
     * `onLoad` runs when a pending load settles (Statements re-renders with them). `peek`: what is
     * already loaded, never a read.
     */
    sessions({ from, to }, onLoad = null, { peek = false } = {}) {
        if (isFullHistoryLoaded()) return { list: [], complete: true };
        const end = Math.min(to, Date.now());
        if (!Number.isFinite(from) || end - from > 62 * 86400000) return { list: [], complete: false };
        const { first, last } = periodBounds(from, end);
        const key = `${first}|${last}`;
        const hit = this.sessionCache.get(key);
        if (hit && hit.list && Date.now() - hit.at < SESSION_TTL_MS) return { list: hit.list, complete: true };
        if (!peek && (!hit || (!hit.pending && Date.now() - hit.at >= SESSION_TTL_MS))) {
            const [a, b] = key.split('|');
            const waiters = new Set();
            this.sessionCache.set(key, { pending: true, at: Date.now(), list: hit?.list || null, waiters });
            const settle = () => waiters.forEach(fn => {
                try { fn(); } catch (e) { console.error('Money: sessions listener failed:', e); }
            });
            Promise.resolve(FirebaseService.loadCashSessionsBetween?.(a, b)).then(list => {
                this.sessionCache.set(key, { pending: false, at: Date.now(), list: list || [] });
                if (this.isOpen()) this.render();
                settle();
            }).catch(e => {
                console.error('Money: loading cash sessions failed:', e);
                this.sessionCache.set(key, { pending: false, at: Date.now(), list: null });
                settle();
            });
        }
        if (onLoad) this.sessionCache.get(key)?.waiters?.add(onLoad);
        return { list: hit?.list || [], complete: false };
    },

    isOpen() {
        const el = document.getElementById('money');
        return !!el && el.classList.contains('active');
    },

    /**
     * M15 drawer term: the last 30 days of cash sessions, always fetched on
     * their own (sessions() returns none once full history is loaded, because
     * its due legs are then on the bills; the drawer balance is not). `peek`: null unless already loaded, never a read.
     */
    drawerSessions(now = new Date(), { peek = false } = {}) {
        const a = toLocalISODate(addLocalDays(now, -DRAWER_MAX_AGE_DAYS));
        const b = toLocalISODate(now);
        const key = `${a}|${b}`;
        const hit = this.drawerCache;
        const fresh = hit && hit.key === key && (hit.loaded || hit.failed) && Date.now() - hit.at < SESSION_TTL_MS;
        if (peek) return fresh && hit.loaded ? hit.list : null;
        if (!fresh && !(hit && hit.pending && hit.key === key)) {
            // An earlier list (another day's window, or before the TTL) is kept until this load answers.
            this.drawerCache = { key, pending: true, at: Date.now(), list: hit?.list || [], loaded: !!hit?.loaded, failed: false };
            Promise.resolve(FirebaseService.loadCashSessionsBetween?.(a, b)).then(list => {
                this.drawerCache = { key, pending: false, at: Date.now(), list: list || [], loaded: true, failed: false };
                if (this.isOpen()) this.render();
            }).catch(e => {
                console.error('Money: loading drawer sessions failed:', e);
                this.drawerCache = { key, pending: false, at: Date.now(), list: hit?.list || [], loaded: !!hit?.loaded, failed: true };
                if (this.isOpen()) this.render();
            });
        }
        return this.drawerCache?.list || [];
    },

    /** M15 drawer term (C9, or C7 while today's session is open) and why it is not known (drawerTerm). */
    drawerNow(now = new Date(), { peek = false } = {}) {
        const list = this.drawerSessions(now, { peek });
        if (list === null) return null;
        const c = this.drawerCache;
        const load = c?.loaded ? 'ready' : c?.failed ? 'error' : 'loading';
        return drawerTerm(list, load, now, this.openDrawerExpected(list, now));
    },

    /** Owner / manager: today's expected drawer (C7) as Today › Cash works it out, while today's session is open; else null. */
    openDrawerExpected(list, now = new Date()) {
        // Owner and managers run the drawer; other roles keep the last count (C9)
        if (AppState.userRole !== 'owner' && AppState.userRole !== 'manager') return null;
        const today = toLocalISODate(now);
        const held = CashManagementManager.todaySession;
        const listed = sessionForDate(list || [], today);
        const session = held && held.date === today ? held : listed;
        // Closed on any copy (another phone, auto close): the count is the figure, not C7
        if (!session || session.signedOut || listed?.signedOut) return null;
        if (!CashManagementManager.personalReadable() && FirebaseService.personalExpenseDay?.(today) == null) {
            // Without today's personal total C7 would be too high: the last count until it is in
            if (!this.personalDayLoading) {
                this.personalDayLoading = true;
                Promise.resolve(CashManagementManager.loadPersonalDays([today]))
                    .catch(e => console.error('Money: personal day total failed:', e))
                    .finally(() => { this.personalDayLoading = false; if (this.isOpen() && FirebaseService.personalExpenseDay?.(today) != null) this.render(); });
            }
            return null;
        }
        return expectedCash(session, CashManagementManager.calculateTransactionsForDate(today, session));
    },

    /**
     * moneySummary for a range, kept until the data changes (AppState.dataVersion,
     * the loaded arrays and history window; render-memo's dataSignature), so a tab
     * switch or a re-render reuses every period it has already worked out.
     */
    summary(r, { sessions = null, detail = false } = {}) {
        const sig = dataSignature();
        if (this.summaryCache.sig !== sig) this.summaryCache = { sig, map: new Map(), computed: this.summaryCache.computed };
        const s = sessions || { list: [], complete: true };
        const key = (d) => `${r.from}|${r.to}|${d ? 1 : 0}|${listId(s.list)}|${s.complete !== false}`;
        const map = this.summaryCache.map;
        const hit = map.get(key(true)) || (!detail && map.get(key(false)));
        if (hit) return hit;
        const m = moneySummary(this.input(r.from, s), r, { detail });
        this.summaryCache.computed += 1;
        map.set(key(detail), m);
        return m;
    },

    /** Figures for a comparison range: computed when loaded, else from month snapshots; null when not known or empty (CMP-EMPTY). */
    figuresFor(r, now = new Date()) {
        if (!r) return null;
        if (this.covered(r.from)) {
            const m = this.summary(r);
            if (!periodHasRecords(m)) return null;
            return { M1: m.M1.total, M4: m.M4.total, M6: m.M6.total, M14: m.M14, M16: m.M16.total, computed: true };
        }
        const f = rangeFigures(this.snapshots, r.from, r.to);
        return periodHasRecords(f) ? f : null;
    },

    /** Renders the open section. */
    render() {
        const page = document.getElementById('money');
        if (!page || !this.opened) return;
        const now = new Date();
        if (this.section === 'worth') {
            this.renderWorthNow(now);
            return;
        }
        const r = this.range();
        const label = document.getElementById('moneyPeriodLabel');
        if (label) label.textContent = this.periodLabel(r);
        // Share: the period's statement when it has one; a comparison (A vs B) or another role shares Money's summary;
        // the owner's other periods have nothing to share (their documents are Statements')
        const doc = this.statementDoc(r);
        const share = !doc && (!!compareTarget(this.cfg(), new Date()) || !Exporter.allowed());
        writeBar('moneyCmpBar', compareBarHtml('money', { share, doc: doc ? t(doc.kind === 'fy' ? 'ui.statements.fy' : 'ui.statements.month') : null, compare: this.section !== 'labour' }));
        if (!this.covered(r.from)) {
            this.renderNotLoaded(r);
            return;
        }
        this.showBody(true);
        if (this.section === 'labour') {
            this.renderCompare(null, null, {});
            this.renderLabourHistory(r);
            return;
        }
        const sessions = this.sessions(r);
        const m = this.summary(r, { sessions, detail: true });
        this.lastSummary = m;
        const cmpR = comparisonRanges(r);
        const prev = this.figuresFor(cmpR.previous, now);
        const ly = this.figuresFor(cmpR.lastYear, now);
        const lang = getLang();
        const span = dayOrWeekSpan(r);
        const prevKey = r.day ? 'ui.money.yesterday' : r.week ? 'ui.money.last_week'
            : span === 1 ? 'ui.money.day_before' : span === 7 ? 'ui.money.week_before' : 'ui.money.before';
        const toDate = r.month && getInsightsContext().preset === 'this-month';
        const monthText = (x, year) => (toDate && x ? this.monthToDate(x, year) : formatMonth(x?.from, { lang, year }));
        const labels = {
            prev: r.month ? monthText(cmpR.previous, false) : t(prevKey),
            ly: r.month ? monthText(cmpR.lastYear, true) : t(r.day ? 'ui.money.same_day_last_year' : 'ui.money.last_year')
        };
        const target = compareTarget(this.cfg(), now);
        const b = target ? this.figuresFor(target.range, now) : null;
        if (target) labels.b = target.label;
        // No comparison table (D-050): a period B is the baseline of Profit's ▲▼ instead
        this.renderCompare(null, null, {});
        const ctx = { m, prev, ly, b, labels, r, now, cfg: this.cfg() };
        this.renderProfit(ctx);
        if (this.section === 'profit') this.renderProfitRows(ctx);
        if (this.section === 'inout') this.renderInOut(ctx);
        if (this.section === 'spending') this.renderSpending(ctx);
    },

    /**
     * Worth (#92): where things stand now, whatever period the other tabs show. Stock now comes
     * from this month's replay (always loaded), dues and accounts are all-time.
     */
    renderWorthNow(now = new Date()) {
        const label = document.getElementById('moneyNowLabel');
        if (label) label.textContent = t('ui.money.worth_now', { day: formatDay(now, { lang: getLang() }) });
        const r = periodRange('this-month', now, this.cfg());
        if (!this.covered(r.from)) {
            this.renderNotLoaded(r);
            return;
        }
        this.showBody(true);
        this.renderCompare(null, null, {});
        const m = this.summary(r, { sessions: this.sessions(r), detail: true });
        this.renderWorth({ m, now });
    },

    /** Shows the figures, or hides all of them behind the "not loaded" message. */
    showBody(show) {
        const body = document.getElementById('moneyBody');
        if (body) body.hidden = !show;
        const box = document.getElementById('moneyNotLoaded');
        if (box) {
            box.hidden = show;
            if (show) box.innerHTML = '';
        }
    },

    renderNotLoaded(r) {
        this.showBody(false);
        this.renderCompare(null, null, {});
        this.lastSummary = null;
        this.html('moneyNotLoaded', `<div class="empty"><p>${esc(t('ui.money.older_not_loaded', { period: this.periodLabel(r) }))}</p>`
            + `<button type="button" class="btn btn-tonal" data-onclick="money.loadOlder()">${esc(t('ui.money.load_older'))}</button></div>`);
    },

    /** A's headline figures, as figuresFor() gives them for a comparison period. */
    figuresOf(m) {
        return { M1: m.M1.total, M4: m.M4.total, M6: m.M6.total, M14: m.M14, M16: m.M16.total };
    },

    /** CMP-AB rows a role may see (profit only with the profit switch). */
    compareRows(m, b) {
        return periodCompare(this.figuresOf(m), b).filter(row => row.id !== 'M6' || this.can('profit'));
    },

    /** Period A vs period B card (#140): shown while a period B is chosen. */
    renderCompare(m, b, labels) {
        const card = document.getElementById('moneyCmpCard');
        if (card) card.hidden = !labels.b;
        if (!labels.b) { this.html('moneyCmpTable', ''); return; }
        const a = this.periodLabel();
        this.text('moneyCmpTitle', t('ui.cmp.a_vs_b', { a, b: labels.b }));
        this.html('moneyCmpTable', compareTableHtml(this.compareRows(m, b), { a, b: labels.b }));
    },

    /** Period summary (A, and B when chosen) as lines for WhatsApp / the printer; null when A is not loaded. */
    summaryNow() {
        const r = this.range();
        if (!this.covered(r.from)) return null;
        const now = new Date();
        const m = this.summary(r, { sessions: this.sessions(r) });
        const target = compareTarget(this.cfg(), now);
        const b = target ? this.figuresFor(target.range, now) : null;
        return summaryLines(this.compareRows(m, b), { a: this.periodLabel(r), b: target?.label || null, shop: AppState.settings?.shopName || APP_IDENTITY.appName });
    },

    shareSummary() {
        if (this.statementDoc()) return this.openStatement();
        const lines = this.summaryNow();
        if (!lines) { UIManager.showToast(t('msg.cmp.not_loaded')); return; }
        openExternal(`https://wa.me/?text=${encodeURIComponent(summaryText(lines))}`);
    },

    /**
     * The period's document on Statements (owner 8 Dec: Money links to it instead of a second summary): a month's Month
     * statement, a financial year's Year statement, for whoever can share it there (the owner, with Statements open to
     * them) and only while no period B is compared. null otherwise.
     * @returns {?{kind: 'month', key: string}|{kind: 'fy', fy: number}}
     */
    statementDoc(r = this.range()) {
        if (compareTarget(this.cfg(), new Date()) || !Exporter.allowed()) return null;
        const may = (s) => canOpenSection('statements', s, AppState.userRole, AppState.settings?.roleAccess);
        if (r.month && !r.custom && may('month')) return { kind: 'month', key: r.month };
        if (r.fy && may('fy')) return { kind: 'fy', fy: r.fy };
        return null;
    },

    /** Opens the period's statement (statementDoc). */
    async openStatement() {
        const doc = this.statementDoc();
        if (!doc || !window.app?.statements || !window.app?.nav) return false;
        if (doc.kind === 'fy') await window.app.statements.selectFy(doc.fy);
        else await window.app.statements.selectMonth(doc.key);
        window.app.nav.showTab(`statements-${doc.kind}`);
        return true;
    },

    async printSummary() {
        if (this.statementDoc()) return this.openStatement();
        const lines = this.summaryNow();
        if (!lines) { UIManager.showToast(t('msg.cmp.not_loaded')); return false; }
        return PrinterService.printCanvas(summaryCanvas(lines), 'summary.png', t('ui.cmp.summary'));
    },

    async loadOlder() {
        const r = this.range();
        try {
            const ok = await ensureHistoryFrom(Number.isFinite(r.from) ? new Date(r.from) : null);
            if (!ok) UIManager.showToast(t('msg.money.could_not_load'));
        } catch (e) {
            console.error('Money: loading older bills failed:', e);
            UIManager.showToast(t('msg.money.could_not_load'));
        }
        this.render();
    },

    /** The caveats of these figures as notices (a list; warningNotesHtml folds them into one row); `skip`: caveat keys left out. */
    caveatsHtml(m, ids, skip = []) {
        const list = (m.caveats || []).filter(c => c.ids.some(id => ids.includes(id)) && !skip.includes(c.key));
        return list.map(c => {
            const params = { qty: c.qty, amount: formatAmount(c.estimate ?? c.amount ?? c.gap ?? 0) };
            return `<div class="notice warn ins-caveat">${icon('triangle', 'i-sm')}<span class="grow"><span class="sr-only">⚠ </span>${esc(screenMinus(t(`ui.money.caveat_${caveatKey(c)}`, params)))}</span></div>`;
        });
    },

    /** Number checks › Stock check is open to this person: owner and managers (Number checks) who see stock value. */
    seesStockCheck() {
        return (AppState.userRole === 'owner' || AppState.userRole === 'manager') && this.can('stockValue');
    },

    /** M17's check gap, when it is more than the checks' ₹1 allowance; else null. */
    stockGap(m) {
        return m.M17 ? overAllowance(m.M17.gap) : null;
    },

    /**
     * The start of the Profit ⓘ (D-099; no banner) when enough was sold beyond the recorded stock to make profit an
     * estimate (the uncosted caveat, UNCOSTED-MATERIAL): "3 items were sold beyond stock (Gehu, Chaval, Dal), so profit
     * may be about ₹X too high." (up to 3 names, biggest first), how many kg, why the Stock check is off by another ₹
     * when it is, and "Fix on Stock ›" (Stock › Current stock, Needs attention open). '' without the caveat.
     */
    uncostedTipHtml(m) {
        const c = (m.caveats || []).find(x => x.key === 'uncosted');
        if (!c) return '';
        const hi = getLang() === 'hi';
        const names = (c.items || []).map(x => (hi ? x.itemHi || x.item : x.item)).filter(Boolean);
        const shown = names.slice(0, 3).join(', ') + (names.length > 3 ? '…' : '');
        const line = (text) => `<p>${esc(screenMinus(text))}</p>`;
        const gap = this.stockGap(m);
        const known = caveatKey(c) === 'uncosted';
        const head = names.length
            ? line(tn(known ? 'ui.money.sold_beyond_tip' : 'ui.money.sold_beyond_tip_unknown', names.length, { items: shown, amount: formatAmount(c.estimate ?? 0) }))
            : '';
        const fix = routeAvailable('stock')
            ? `<p><button type="button" class="btn btn-ghost btn-sm" data-fix-stock data-onclick="money.fixOnStock()">${esc(t('ui.money.fix_on_stock', { page: t('ui.nav.stocks') }))} ›</button></p>`
            : '';
        // The Stock check is in Settings › Number checks (D-096), for those who open it there
        const stockCheck = gap !== null && this.seesStockCheck()
            ? `<p><button type="button" class="btn btn-ghost btn-sm" data-open-stock-check>${esc(t('ui.money.stock_movement'))} ›</button></p>` : '';
        return `<div class="mp-uncosted" data-uncosted-tip>${head}`
            + line(t(names.length ? 'ui.money.sold_beyond_kg' : `ui.money.caveat_${caveatKey(c)}`, { qty: c.qty, amount: formatAmount(c.estimate ?? 0) }))
            + (gap === null ? '' : line(t('ui.money.cost_unknown_gap', { amount: formatAmount(gap) })))
            + `${fix}${stockCheck}</div>`;
    },

    /** "Fix on Stock ›" in the Profit ⓘ (D-099): Stock › Current stock with Needs attention open (items below zero). */
    async fixOnStock() {
        document.querySelectorAll('#money details.info-tip[open]').forEach(d => d.removeAttribute('open'));
        const nav = window.app?.nav;
        if (!nav) return;
        try {
            await nav.showTab('stock');
            await window.app?.stock?.openAttention?.();
        } catch (e) {
            console.warn('Money: opening Stock failed:', e);
        }
    },

    renderProfit({ m, prev, ly, b, labels, r, now }) {
        const vsPrev = change(m.M6.total, prev?.M6 ?? null);
        const vsLy = change(m.M6.total, ly?.M6 ?? null);
        const estimate = m.caveats.some(c => c.key === 'uncosted');
        this.text('moneyProfitLabel', t(estimate ? 'ui.money.profit_earned_estimate' : 'ui.money.profit_earned'));
        this.text('moneyProfitEqLabel', t(estimate ? 'ui.money.profit_eq_estimate' : 'ui.money.profit_eq'));
        this.html('moneyProfitValue', moneyHtml(m.M6.total, TM));
        // One line under the headline (D-050): "▲ ₹42,000 (+15%) vs Nov", against the baseline; nothing without one
        const base = this.baseline({ prev, ly, b, labels });
        this.html('moneyProfitCompare', deltaLineHtml(compareDelta(m.M6.total, base.fig?.M6), base.label));
        const onProfit = this.section === 'profit';
        const noSales = noSalesTakeaway({
            count: m.M1.count, day: !!r.day, week: !!r.week,
            month: r.month ? formatMonth(r.from, { lang: getLang() }) : null, ongoing: r.to > now.getTime()
        });
        const said = profitTakeaways({
            profit: m.M6.total, vsLastYear: vsLy, vsPrevious: vsPrev, lastYearLabel: labels.ly, previousLabel: labels.prev,
            driver: null,
            salesVsLastYear: change(m.M1.total, ly?.M1 ?? null),
            noSales
        });
        // The headline's ⓘ (D-099, D-096): the sold-beyond-stock note first, then the takeaways and how profit is counted,
        // then "How profit is worked out ›", which opens the working under the headline
        this.html('moneyProfitTakeaway', tipWithLinkHtml([takeawayText(said), t('ui.money.profit_caption_tip')].filter(Boolean).join(' '),
            { label: t('ui.money.how_profit_worked'), reveal: 'moneyLadder', lead: this.uncostedTipHtml(m) }));
        this.html('moneyProfitCaveats', warningNotesHtml('money-profit', 'moneyProfitWarn', [...this.caveatsHtml(m, ['M2', 'M6'], ['uncosted']), doubtfulRatesNoticeHtml(['purchase', 'retail', 'wholesale'].filter(k => billingSeesRates(k)))]));
        this.html('moneySales', moneyHtml(m.M1.total, TM));
        const splitLink = routeAvailable('insights-items')
            ? ` <button type="button" class="btn btn-ghost btn-sm" data-go="insights-items" data-metric-ref="I2">${esc(t('ui.money.split_link'))} ›</button>` : '';
        this.html('moneySalesSplit', `<span data-metric-ref="M1">${esc(tn('ui.money.bills', m.M1.count))}</span>${splitLink}`);
        this.html('moneyCogs', moneyHtml(m.M2, TM));
        this.html('moneyGross', m.M3.total === null ? '—' : `${moneyHtml(m.M3.total, TM)}${m.M3.per100 !== null ? esc(` · ${screenMinus(t('ui.money.per100', { value: formatAmount(roundTo(m.M3.per100, 1), 'per100') }))}`) : ''}`);
        this.html('moneyBusinessTerm', moneyHtml(m.M4.total, TM));
        this.html('moneyLabourCut', moneyHtml(m.M7, TM));
        // M28 (D-131): labour collected on retail sales is in Sales but not profit on goods; both rows only when there is some
        this.html('moneyLabourInSales', moneyHtml(m.M28 || 0, TM));
        this.html('moneyLabourCollected', moneyHtml(m.M28 || 0, TM));
        ['moneyLabourInSalesRow', 'moneyLabourCollectedRow'].forEach(id => {
            const row = document.getElementById(id);
            if (row) row.hidden = !m.M28;
        });
        this.html('moneyDiffs', moneyHtml(m.M27 || 0, TM));
        const diffsRow = document.getElementById('moneyDiffsRow');
        if (diffsRow) diffsRow.hidden = !m.M27;
        this.html('moneyBadDebts', moneyHtml(m.M5, TM));
        this.html('moneyProfitTerm', moneyHtml(m.M6.total, TM));
        // Without the profit switch the headline (and so its tap) is hidden: the working's other rows stay shown (D-096)
        if (!this.can('profit')) this.showBlock('moneyLadder', true);
        if (onProfit) this.renderTrendCharts(m, r, now, { profit: true });
    },

    /**
     * CMP-BASE (D-050): what Profit compares with: a chosen period B; else the same period last year once there is a year
     * of figures (last year is known: figuresFor, CMP-EMPTY); else the previous period. fig null: nothing to compare.
     */
    baseline({ prev, ly, b, labels }) {
        if (labels.b) return { fig: b, label: labels.b };
        if (ly) return { fig: ly, label: labels.ly };
        return { fig: prev, label: labels.prev };
    },

    /**
     * Profit's rows (D-050): Sales, Purchases and Business expenses, each with its ▲▼ against the baseline (none when it
     * has no figures). A row opens its breakdown. Money in − out is the In & out tab's headline (D-096).
     */
    renderProfitRows({ m, prev, ly, b, labels }) {
        const base = this.baseline({ prev, ly, b, labels }).fig;
        const rows = [
            { id: 'M1', key: 'ui.money.sales', value: m.M1.total, card: 'sales', tone: 1 },
            { id: 'M16', key: 'ui.money.bought_after_labour', value: m.M16.total, card: null, tone: 0, tip: t('ui.money.purchases_tip'), elId: 'moneyPurchases' },
            { id: 'M4', key: 'ui.money.business_expenses', value: m.M4.total, card: 'business', tone: -1 }
        ];
        this.html('moneyProfitRows', rows.map(x => {
            const tap = x.card ? ` ins-tap" data-breakdown="${x.card}" role="button" tabindex="0` : '';
            const delta = deltaPillHtml(compareDelta(x.value, base?.[x.id]), x.tone, x.id);
            return `<div class="row${tap}" data-cmp-row="${x.id}"><span class="row-main"><span class="row-title">${esc(t(x.key))}${x.tip ? ` ${infoTipHtml(x.tip)}` : ''}</span>`
                + `${x.sub ? `<span class="row-meta">${esc(x.sub)}</span>` : ''}</span>`
                + `<span class="row-trail"><span class="row-amt"${x.elId ? ` id="${x.elId}"` : ''} data-metric-ref="${x.id}">${moneyHtml(x.value, TM)}</span>${delta}</span></div>`;
        }).join(''));
    },

    /**
     * Stock check (M17), shown in Settings › Number checks since D-096: opening stock + bought − cost of what was sold ±
     * corrections = closing, the note under it, and Purchases (M16) with its ⓘ. Rows open their breakdowns
     * (`data-breakdown`, openBreakdown). Markup only.
     */
    stockCheckHtml(m) {
        const s = m?.M17;
        const purchases = `<div class="row"><span class="row-main"><span>${esc(t('ui.money.bought_after_labour'))}</span> ${infoTipHtml(t('ui.money.purchases_tip'))}</span>`
            + `<span class="row-amt" data-metric-ref="M16">${moneyHtml(m.M16.total, TM)}${esc(` · ${tn('ui.money.bills', m.M16.count)}`)}</span></div>`;
        if (!s) return `<p class="empty">${esc(t('ui.money.caveat_history'))}</p>${purchases}`;
        const row = (k, v, card) => `<div class="row ins-line ins-tap" data-breakdown="${card}" role="button" tabindex="0"><span class="row-main">${esc(t(k))}</span><span class="row-amt">${esc(moneyText(v, 'signed'))}</span></div>`;
        return row('ui.money.opening_stock', s.opening, 'stockOpening')
            + row('ui.money.plus_bought', s.purchases, 'stockPurchases')
            + row('ui.money.cogs_minus', s.cogs, 'cogs')
            + row('ui.money.corrections', s.adjustments, 'stockAdjustments')
            + row('ui.money.closing_stock', s.closing, 'stockClosing')
            + this.stockNoteHtml(m)
            + purchases;
    },

    /** Under the Stock check: ✓ adds up; off by ₹X, explained in the Profit ⓘ when that says so (D-099); else a warning (shown in Number checks, D-096). */
    stockNoteHtml(m) {
        const gap = this.stockGap(m);
        if (gap === null) return `<div class="notice pos ins-stock-note">${icon('check', 'i-sm')}<span class="grow"><span class="sr-only">✓ </span>${esc(t('ui.money.check_ok'))}</span></div>`;
        // "See ⓘ by Profit" only where the profit block (and so its ⓘ with the sold-beyond-stock note) is shown
        if (this.can('profit') && m.caveats.some(c => c.key === 'uncosted')) {
            return `<p class="ins-hint ins-stock-note ins-tap" data-breakdown="stockCheck" role="button" tabindex="0">${esc(screenMinus(t('ui.money.gap_see_cost', { amount: formatAmount(gap) })))}</p>`;
        }
        return `<div class="notice warn ins-caveat ins-stock-note ins-tap" data-breakdown="stockCheck" role="button" tabindex="0">${icon('triangle', 'i-sm')}<span class="grow"><span class="sr-only">⚠ </span>${esc(screenMinus(t('ui.money.caveat_gap', { amount: formatAmount(gap) })))}</span></div>`;
    },

    /**
     * The month charts (D-050, D-065): Profit's Profit by month (M11, last year's month beside it) and In & out's Sales &
     * purchases (M1, M16 a month; a day each when zoomed into the period; D-096), from the loaded months and the month
     * snapshots (2 years back); a bar's "Open ›" opens that month or day. Both tabs get the Build month history prompt.
     */
    renderTrendCharts(m, r, now, { profit = false, sales = false } = {}) {
        const keys = lastMonthKeys(now.getTime(), 25);
        const current = monthKeyOf(now.getTime());
        const figs = (k) => {
            if (k === current && r.month === current) return { M1: m.M1.total, M6: m.M6.total, M16: m.M16.total };
            const b = monthBounds(k);
            if (b.from > now.getTime()) return null;
            if (this.covered(b.from)) { const s = this.summary({ from: b.from, to: endUpToNow(b.to, now) }); return { M1: s.M1.total, M6: s.M6.total, M16: s.M16.total }; }
            return figuresFromSnapshot(this.snapshots[k]);
        };
        const lyKey = (k) => { const [y, mo] = k.split('-').map(Number); return `${y - 1}-${String(mo).padStart(2, '0')}`; };
        const all = keys.map(figs);
        const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
        // Months before the first one with a figure are left out, so the charts start where the shop's records do
        const first = all.findIndex(f => f && [f.M1, f.M6, f.M16].some(v => num(v) !== null && v !== 0));
        const month = (fn) => keys.map((k, i) => ({ key: k, ...monthBounds(k), gran: 'month', values: fn(all[i], k) }))
            .map(({ from, to, ...p }) => ({ ...p, start: from, end: to }))
            .filter((p, i) => first !== -1 && i >= first);
        if (sales) {
            this.chart('sales').setData({
                points: month(f => ({ sales: num(f?.M1), purchases: num(f?.M16) })),
                fine: dayBars(r.from, endUpToNow(r.to, now), (ks) => salesPurchasesByDay(m.detail, ks)),
                now: now.getTime()
            });
        }
        if (profit && this.can('profit')) {
            this.chart('profit').setData({ points: month((f, k) => ({ profit: num(f?.M6), ly: num(figuresFromSnapshot(this.snapshots[lyKey(k)])?.M6) })), now: now.getTime() });
        }
        this.syncViews();
        const missing = keys.slice(-13).some((k, i) => all[all.length - 13 + i] === null) || keys.slice(-13).every(k => figuresFromSnapshot(this.snapshots[lyKey(k)])?.M6 == null);
        const cmpR = comparisonRanges(r);
        const cmpKeys = [cmpR.previous, cmpR.lastYear].filter(x => x && !this.covered(x.from)).flatMap(x => monthKeysBetween(x.from, x.to));
        const stale = [...keys, ...cmpKeys].some(k => this.snapshots[k]?.stale);
        const canBuild = this.writesSnapshots();
        // M2: months saved by an older calculation are not shown; the owner rebuilds them (and the rate history's carried month) in one tap
        const outdated = [...keys, ...keys.map(lyKey), ...cmpKeys].some(k => isOutdated(this.snapshots[k]));
        const build = (html) => ['moneyProfitBuild', 'moneyBuildHistory'].forEach(id => this.html(id, html));
        if (outdated && canBuild && AppState.userRole === 'owner') {
            build(`<button type="button" class="btn btn-ghost btn-sm" data-rebuild-history ${this.building ? 'disabled' : ''} data-onclick="money.buildHistory()">${esc(t(this.building ? 'ui.money.building' : 'ui.money.rebuild_history'))}</button>${infoTipHtml(t('ui.money.rebuild_history_help'))}`);
            return;
        }
        build((missing || stale) && canBuild
            ? `${infoTipHtml(t(stale ? 'ui.money.stale_hint' : 'ui.money.build_hint'))}<button type="button" class="btn btn-sm" ${this.building ? 'disabled' : ''} data-onclick="money.buildHistory()">${esc(t(this.building ? 'ui.money.building' : 'ui.money.build_history'))}</button>`
            : '');
    },

    /**
     * In & out (D-096): Money in − out (M14, "cash + bank") with its ▲▼ against Profit's baseline (CMP-BASE); a tap, or
     * "Money in and out ›" in its ⓘ, opens Money in (M12) and Money out (M13) under it. Then Money in and out by day
     * (Out | In) and Sales & purchases with Build month history.
     */
    renderInOut({ m, prev, ly, b, labels, r, now }) {
        const base = this.baseline({ prev, ly, b, labels });
        this.html('moneyNetCash', moneyHtml(m.M14, TM));
        this.html('moneyNetCashTerm', moneyHtml(m.M14, TM));
        this.html('moneyNetCashCompare', deltaLineHtml(compareDelta(m.M14, base.fig?.M14), base.label));
        this.html('moneyNetCashTip', tipWithLinkHtml(t('ui.money.cash_change_tip'), { label: t('ui.money.money_in_out'), reveal: 'moneyCash' }));
        this.html('moneyCashCaveats', warningNotesHtml('money-cash', 'moneyCashWarn', this.caveatsHtml(m, ['M12', 'M14'])));
        this.html('moneyIn', moneyHtml(m.M12.total, TM));
        this.html('moneyOut', moneyHtml(m.M13.total, TM));
        this.html('moneyInSplit', `<span data-metric-ref="M12">${esc(t('ui.money.cash_online', { cash: formatRupees(m.M12.cash), online: formatRupees(m.M12.online) }))}</span>`);
        this.html('moneyOutSplit', `<span data-metric-ref="M13">${esc(t('ui.money.cash_online', { cash: formatRupees(m.M13.cash), online: formatRupees(m.M13.online) }))}</span>`);
        const days = dayBars(r.from, endUpToNow(r.to, now), (keys) => moneyInOutByDay(m.detail, keys));
        const side = (cash, online) => days.map(({ values: v, ...p }) => ({ ...p, values: { cash: v[cash], online: v[online] } }));
        this.chart('in').setData({ points: side('inCash', 'inOnline'), now: now.getTime() });
        this.chart('out').setData({ points: side('outCash', 'outOnline'), now: now.getTime() });
        this.syncViews();
        this.renderTrendCharts(m, r, now, { sales: true });
    },

    renderSpending({ m, prev, ly, b, labels, r, now }) {
        this.html('moneyBusiness', moneyHtml(m.M4.total, TM));
        const vsLy = change(m.M4.total, ly?.M4 ?? null);
        // Comparisons are Profit's (D-050)
        this.html('moneySpendCompare', '');
        const cats = m.M4.byCategory || [];
        const catName = (k) => this.categoryName(k);
        this.html('moneySpendTakeaway', takeawayTipHtml(spendingTakeaways({
            business: m.M4.total, vsLastYear: vsLy, topCategory: cats[0] ? catName(cats[0].category) : null,
            withdrawn: m.M9, kept: m.M10, personal: m.M8.total,
            show: { profit: this.can('profit'), personal: this.can('personalExpenses') },
            per100Sales: expensePer100Sales(m, this.cfg()), nudgeAt: this.cfg().expenseNudgePer100
        })));
        this.html('moneySpendCaveats', warningNotesHtml('money-spend', 'moneySpendWarn', this.caveatsHtml(m, ['M4'])));
        // Categories first, as a table (D-050): a row opens that category's expenses
        this.html('moneyCategories', cats.length
            ? `<table class="table"><thead><tr><th scope="col">${esc(t('ui.money.col_category'))}</th><th scope="col" class="num">${esc(t('ui.money.col_amount'))}</th><th scope="col" class="num">%</th></tr></thead><tbody>`
                + cats.map(c => `<tr class="ins-tap" data-category="${esc(c.category)}" role="button" tabindex="0"><th scope="row">${esc(catName(c.category))}</th>`
                    + `<td class="num ins-cat-amt">${moneyHtml(c.total, TM)}</td><td class="num ins-cat-pct">${esc(String(sharePct(c.total, m.M4.total)))}%</td></tr>`).join('')
                + '</tbody></table>'
            : emptyState({ icon: 'banknote', title: t('ui.money.no_expenses') }));
        this.html('moneyPersonal', moneyHtml(m.M8.total, TM));
        this.html('moneyWithdrawn', moneyHtml(m.M9, TM));
        this.html('moneyKept', moneyHtml(m.M10, TM));
        this.renderWithdrawals(m);
        this.renderSpendChart(m, r, now);
    },

    /** An M4 category's name (expenseCategoryKey): Untagged, Other, a system type's label, else the type as typed. */
    categoryName(k) {
        return k === 'untagged' ? t('ui.money.untagged') : k === 'other' ? t('ui.money.other') : expenseTypeLabelKey(k) ? t(expenseTypeLabelKey(k)) : k;
    },

    /**
     * Spending by month (SP-CHART, D-065): each month's business expenses by category (the top 5, Other, Labour, Crew
     * pay) and, for those who see them, Personal and Withdrawals (outlined, not in the total), stacked; a day each when
     * zoomed into the period. From the loaded months and the month snapshots Profit's charts use; no reads of its own.
     * A bar's "Open ›" opens that month (or day) here, with its By category table.
     */
    renderSpendChart(m, r, now) {
        const keys = lastMonthKeys(now.getTime(), 25);
        const current = monthKeyOf(now.getTime());
        const of = (s) => ({ categories: Object.fromEntries((s.M4.byCategory || []).map(c => [c.category, c.total])), personal: s.M8.total, withdrawn: s.M9 });
        const figs = (k) => {
            if (k === current && r.month === current) return of(m);
            const b = monthBounds(k);
            if (b.from > now.getTime()) return null;
            if (this.covered(b.from)) return of(this.summary({ from: b.from, to: endUpToNow(b.to, now) }));
            const doc = this.snapshots[k];
            if (!doc?.m || doc.stale) return null;
            // A snapshot without its categories: its M4 as Other, so the month still adds up
            const cats = doc.categories && Object.keys(doc.categories).length ? doc.categories : (doc.m.M4 ? { other: doc.m.M4 } : {});
            return { categories: cats, personal: doc.m.M8, withdrawn: doc.m.M9 };
        };
        const personal = this.can('personalExpenses');
        const split = spendingSplit(keys.map(figs), { personal });
        const first = split.values.findIndex(v => v && Object.values(v).some(x => x));
        const fixed = {
            other: { labelKey: 'ui.money.other', color: 'other' },
            labour: { labelKey: 'ui.money.series_labour', color: 'labour' },
            crew: { labelKey: 'ui.money.series_crew', color: 'crew' },
            personal: { labelKey: 'ui.money.series_personal', color: 'personal' },
            withdrawn: { labelKey: 'ui.money.withdrawals', color: 'withdrawal', apart: true, outline: true }
        };
        const chart = this.chart('spend');
        chart.spec.series = split.ids.map(id => (id.startsWith('cat:')
            ? { id, label: this.categoryName(id.slice(4)), color: `c${split.categories.indexOf(id.slice(4)) + 1}` }
            : { id, ...fixed[id] }));
        chart.setData({
            points: keys.map((k, i) => { const b = monthBounds(k); return { key: k, start: b.from, end: b.to, gran: 'month', values: split.values[i] || {} }; })
                .filter((p, i) => first !== -1 && i >= first),
            fine: dayBars(r.from, endUpToNow(r.to, now), (ks) => spendingSplit(spendingByDay(m.detail, ks, (ms) => toLocalISODate(new Date(ms))),
                { personal, categories: split.categories }).values),
            now: now.getTime()
        });
    },

    // ---- taps

    setupTaps() {
        const page = document.getElementById('money');
        if (!page || page.dataset.taps) return;
        page.dataset.taps = '1';
        const handler = (e) => {
            if (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ') return;
            // "How profit is worked out ›" / "Money in and out ›" in a headline's ⓘ: closes the note, opens the block under it
            const reveal = e.target.closest('[data-reveal]');
            if (reveal && e.type === 'click') {
                reveal.closest('details')?.removeAttribute('open');
                this.showBlock(reveal.dataset.reveal, true);
                document.getElementById(reveal.dataset.reveal)?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
                return;
            }
            // "Stock check ›" in the Profit ⓘ: Number checks › Stock check (D-096)
            const stockLink = e.target.closest('[data-open-stock-check]');
            if (stockLink && e.type === 'click') { stockLink.closest('details')?.removeAttribute('open'); this.openStockCheck(); return; }
            // An ⓘ in a row opens its note, not the row
            if (e.target.closest('.info-tip')) return;
            // What changed it (M15-WHY): a line opens its existing list for that month
            const worthLine = e.target.closest('[data-worth-open]');
            if (worthLine) { if (e.type === 'keydown') e.preventDefault(); this.worthOpen(worthLine.dataset.worthOpen); return; }
            const toggle = e.target.closest('[data-toggle]');
            if (toggle) { if (e.type === 'click') this.showBlock(toggle.dataset.toggle); return; }
            const go = e.target.closest('[data-go]');
            if (go) { e.preventDefault(); window.app?.nav?.showTab(go.dataset.go); return; }
            if (e.target.closest('[data-open-accounts]')) { this.openAccountsBox(true); return; }
            const view = e.target.closest('[data-view]');
            if (view && e.type === 'click') { const [kind, v] = view.dataset.view.split(':'); this.setView(kind, v); return; }
            const cat = e.target.closest('[data-category]');
            if (cat) {
                if (e.type === 'keydown') e.preventDefault();
                this.openCategory(cat.dataset.category, cat.querySelector('th')?.textContent || cat.dataset.category);
                return;
            }
            const day = e.target.closest('[data-day]');
            if (day && day.dataset.day) { this.openCashDay(day.dataset.day); return; }
            const month = e.target.closest('[data-month]');
            if (month && month.dataset.month) {
                setInsightsContext({ preset: month.dataset.month === monthKeyOf(Date.now()) ? 'this-month' : `month:${month.dataset.month}` });
                const sel = document.getElementById('moneyPreset');
                if (sel) sel.value = presetSelectValue(getInsightsContext().preset);
                this.render();
                return;
            }
            const el = e.target.closest('[data-breakdown]');
            if (!el) return;
            if (e.type === 'keydown') e.preventDefault();
            this.openBreakdown(el.dataset.breakdown);
        };
        page.addEventListener('click', handler);
        page.addEventListener('keydown', handler);
    },

    /** A day of the Money in and out chart: Today › Cash, with that day's drawer open when it has one. */
    openCashDay(key) {
        const nav = window.app?.nav;
        if (!nav) return Promise.resolve();
        // A role without Today › Cash gets the page's own refusal, and no sheet over the fallback page
        const allowed = canOpenSection('day', 'cash', AppState.userRole, AppState.settings?.roleAccess);
        return Promise.resolve(nav.showTab('cash-management'))
            .then(() => (allowed ? window.app?.cashManagement?.showDetails?.(key, { quietIfMissing: true }) : null))
            .catch(e => console.warn('Money: opening the cash day failed:', e));
    },

    openBreakdown(cardId, category = null) {
        const r = this.range();
        FinanceBreakdownSheet.open(cardId, {
            getSummary: () => this.summary(r, { sessions: this.sessions(r), detail: true }).finance,
            periodLabel: this.periodLabel(r),
            category
        });
    },

    /** A Spending category row (FB-CAT): only that category's business expenses. */
    openCategory(type, label) {
        this.openBreakdown('business', { type, label });
    },

    text(id, value) {
        const el = document.getElementById(id);
        if (el) el.textContent = value;
    },

    html(id, value) {
        const el = document.getElementById(id);
        if (el) el.innerHTML = value;
    }
};

