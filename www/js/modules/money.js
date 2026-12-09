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
    formatMonth, formatDay, toLocalISODate, monthStart, addLocalDays, periodBounds, localDayKeys, endUpToNow,
    daysInMonth
} from '../utils/dates.js';
import { pickReplayBase } from '../utils/finance-calc.js';
import { historyLoadedFrom, isFullHistoryLoaded, ensureHistoryFrom } from '../utils/history-window.js';
import {
    moneySummary, periodRange, comparisonRanges, change, fiscalYearLabel, periodCompare, itemSummary,
    biggestChange, roundTo, sharePct, addsUp, netMoneyByDay, expensePer100Sales, drawerTerm, stepDayOrWeek,
    dayOrWeekSpan, periodHasRecords, DRAWER_MAX_AGE_DAYS
} from '../utils/business-metrics.js';
import { insightsSettings } from '../utils/insights-config.js';
import { getInsightsContext, setInsightsContext } from '../utils/insights-context.js';
import { figuresFromSnapshot, rangeFigures, monthBounds, monthKeysBetween, lastMonthKeys, monthKeyOf, isOutdated } from '../utils/month-snapshots.js';
import { profitTakeaways, noSalesTakeaway, cashTakeaways, spendingTakeaways, caveatKey } from '../utils/takeaways.js';
import { can, canOpenSection } from '../utils/role-access.js';
import { Exporter } from '../services/exporter.js';
import { dataSignature } from '../utils/render-memo.js';
import { runNumberChecks, failedChecks, overAllowance } from '../utils/number-checks.js';
import { openExternal } from '../utils/open-external.js';
import { APP_IDENTITY } from '../config/app-identity.js';
import { PrinterService } from '../services/printer.js';
import { moneyHtml, emptyState } from '../ui/components.js';
import { icon } from '../ui/icons.js';
import { warningHtml, warningNotesHtml } from '../ui/disclosure.js';
import { infoTipHtml } from '../ui/info-tip.js';
import { expenseTypeLabelKey } from '../utils/linked-expense.js';
import { doubtfulRatesNoticeHtml } from '../ui/doubtful-rates.js';
import {
    compareBarHtml, writeBar, compareTableHtml, compareTarget, choosePreset, chooseCompare, applyDates, applySaved,
    saveCurrentRange, removeCurrentRange, periodText, presetSelectValue, summaryLines, summaryText, summaryCanvas,
    toggleCompareBar
} from '../ui/period-compare.js';
import { esc, TM, SESSION_TTL_MS, routeAvailable, takeawayHtml, takeawayTipHtml, compareHtml, vsItem, vsB, barsSvg } from './money-view.js';
import { MoneyLabour } from './money-labour.js';
import { MoneyWithdrawals } from './money-withdrawals.js';
import { MoneyWorthAccounts } from './money-worth-accounts.js';
import { MoneyMonthSnapshots } from './money-month-snapshots.js';
import { CashManagementManager } from './cash-management.js';
import { sessionForDate } from '../utils/cash-session.js';
import { expectedCash } from '../utils/calc/cash.js';
export { routeAvailable, takeawayParams, takeawayHtml, compareHtml, vsItem, barsSvg } from './money-view.js';

const SECTIONS = ['profit', 'spending', 'labour', 'worth'];
/** Money in and out is a block of Profit (F62); 'cash' (route money-cash) opens it there. */
const sectionOf = (s) => (s === 'cash' ? 'profit' : s);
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
    checksCache: null,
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
        document.getElementById('moneyCash')?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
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
        this.renderCompare(m, b, labels);
        const ctx = { m, prev, ly, b, labels, r, now, cfg: this.cfg() };
        this.renderProfit(ctx);
        if (this.section === 'profit') this.renderCash(ctx);
        if (this.section === 'spending') this.renderSpending(ctx);
        this.renderChecks(ctx);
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
        this.renderChecks({ m });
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
        this.html('moneyChecks', '');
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

    /** M17's check gap, when it is more than the checks' ₹1 allowance; else null. */
    stockGap(m) {
        return m.M17 ? overAllowance(m.M17.gap) : null;
    },

    /**
     * One collapsed "⚠ Some items sold beyond stock: Gehu, Chaval… ▾" when enough was sold beyond the recorded stock
     * to make profit an estimate (the uncosted caveat, UNCOSTED-MATERIAL); behind the tap, by how much and, when the
     * Stock check is off too, why its ₹ is another number.
     */
    uncostedWarningHtml(m) {
        const c = (m.caveats || []).find(x => x.key === 'uncosted');
        if (!c) return '';
        const hi = getLang() === 'hi';
        const names = (c.items || []).map(x => (hi ? x.itemHi || x.item : x.item)).filter(Boolean);
        const shown = names.slice(0, 3).join(', ') + (names.length > 3 ? '…' : '');
        const line = (text) => `<p>${esc(screenMinus(text))}</p>`;
        const gap = this.stockGap(m);
        return warningHtml({
            key: 'money-cost-unknown', id: 'moneyCostWarn',
            summary: esc(shown ? t('ui.money.sold_beyond_stock', { items: shown }) : t('ui.money.cost_unknown')),
            body: [
                line(t(`ui.money.caveat_${caveatKey(c)}`, { qty: c.qty, amount: formatAmount(c.estimate ?? 0) })),
                gap === null ? '' : line(t('ui.money.cost_unknown_gap', { amount: formatAmount(gap) }))
            ].join('')
        });
    },

    renderProfit({ m, prev, ly, b, labels, r, now }) {
        const vsPrev = change(m.M6.total, prev?.M6 ?? null);
        const vsLy = change(m.M6.total, ly?.M6 ?? null);
        const estimate = m.caveats.some(c => c.key === 'uncosted');
        this.text('moneyProfitLabel', t(estimate ? 'ui.money.profit_estimate' : 'ui.money.profit'));
        this.text('moneyProfitEqLabel', t(estimate ? 'ui.money.profit_eq_estimate' : 'ui.money.profit_eq'));
        this.html('moneyProfitValue', moneyHtml(m.M6.total, TM));
        this.html('moneyProfitCompare', compareHtml([vsItem(m.M6.total, prev?.M6, labels.prev), vsItem(m.M6.total, ly?.M6, labels.ly), vsB(m.M6.total, b?.M6, labels)]));
        const onProfit = this.section === 'profit';
        const driverRows = onProfit ? this.itemDriver(m, r) : null;
        const noSales = noSalesTakeaway({
            count: m.M1.count, day: !!r.day, week: !!r.week,
            month: r.month ? formatMonth(r.from, { lang: getLang() }) : null, ongoing: r.to > now.getTime()
        });
        this.html('moneyProfitTakeaway', takeawayHtml(profitTakeaways({
            profit: m.M6.total, vsLastYear: vsLy, vsPrevious: vsPrev, lastYearLabel: labels.ly, previousLabel: labels.prev,
            driver: driverRows,
            salesVsLastYear: change(m.M1.total, ly?.M1 ?? null),
            noSales
        })));
        this.html('moneyProfitCaveats', this.uncostedWarningHtml(m)
            + warningNotesHtml('money-profit', 'moneyProfitWarn', [...this.caveatsHtml(m, ['M2', 'M6'], ['uncosted']), doubtfulRatesNoticeHtml(['purchase', 'retail', 'wholesale'])]));
        this.html('moneySales', moneyHtml(m.M1.total, TM));
        const splitLink = routeAvailable('insights-items')
            ? ` <button type="button" class="btn btn-ghost btn-sm" data-go="insights-items" data-metric-ref="I2">${esc(t('ui.money.split_link'))} ›</button>` : '';
        this.html('moneySalesSplit', `<span data-metric-ref="M1">${esc(tn('ui.money.bills', m.M1.count))}</span>${splitLink}`);
        this.html('moneyCogs', moneyHtml(m.M2, TM));
        this.html('moneyGross', m.M3.total === null ? '—' : `${moneyHtml(m.M3.total, TM)}${m.M3.per100 !== null ? esc(` · ${screenMinus(t('ui.money.per100', { value: formatAmount(roundTo(m.M3.per100, 1), 'per100') }))}`) : ''}`);
        this.html('moneyBusinessTerm', moneyHtml(m.M4.total, TM));
        this.html('moneyLabourCut', moneyHtml(m.M7, TM));
        this.html('moneyDiffs', moneyHtml(m.M27 || 0, TM));
        const diffsRow = document.getElementById('moneyDiffsRow');
        if (diffsRow) diffsRow.hidden = !m.M27;
        this.html('moneyBadDebts', moneyHtml(m.M5, TM));
        this.html('moneyProfitTerm', moneyHtml(m.M6.total, TM));
        this.html('moneyPurchases', `${moneyHtml(m.M16.total, TM)}${esc(` · ${tn('ui.money.bills', m.M16.count)}`)}`);
        this.renderStockMovement(m);
        if (onProfit) this.renderProfitChart(m, r, now);
    },

    /** I6: the item whose profit changed most vs the previous period (loaded bills only). */
    itemDriver(m, r) {
        const prevR = comparisonRanges(r).previous;
        if (!prevR || !this.covered(prevR.from) || m.M6.total === null) return null;
        const prevM = this.summary(prevR, { detail: true });
        if (prevM.M6.total === null) return null;
        const key = (x) => ({ ...x, key: x.itemKey });
        // An item whose cost is not known (UNCOSTED-MATERIAL) in either period has no profit change to tell
        const rows = (s) => itemSummary(s).filter(x => !x.costUnknown).map(key);
        const best = biggestChange(rows(m), rows(prevM), x => x.profit || 0);
        if (!best || !best.key) return null;
        return { name: getLang() === 'hi' ? best.row.itemHi || best.row.item : best.row.item, diff: best.diff };
    },

    renderStockMovement(m) {
        const s = m.M17;
        if (!s) { this.html('moneyStockMovement', `<p class="empty">${esc(t('ui.money.caveat_history'))}</p>`); return; }
        const row = (k, v, card) => `<div class="row ins-line ins-tap" data-breakdown="${card}" role="button" tabindex="0"><span class="row-main">${esc(t(k))}</span><span class="row-amt">${esc(moneyText(v, 'signed'))}</span></div>`;
        this.html('moneyStockMovement', row('ui.money.opening_stock', s.opening, 'stockOpening')
            + row('ui.money.plus_bought', s.purchases, 'stockPurchases')
            + row('ui.money.cogs_minus', s.cogs, 'cogs')
            + row('ui.money.corrections', s.adjustments, 'stockAdjustments')
            + row('ui.money.closing_stock', s.closing, 'stockClosing')
            + this.stockNoteHtml(m));
    },

    /** Under the Stock check: ✓ adds up; off by ₹X, explained in "Cost not known" above when that is shown; else a warning. */
    stockNoteHtml(m) {
        const gap = this.stockGap(m);
        if (gap === null) return `<div class="notice pos ins-stock-note">${icon('check', 'i-sm')}<span class="grow"><span class="sr-only">✓ </span>${esc(t('ui.money.check_ok'))}</span></div>`;
        // "See above" only where the profit block (and so the Cost not known warning) is shown
        if (this.can('profit') && m.caveats.some(c => c.key === 'uncosted')) {
            return `<p class="ins-hint ins-stock-note ins-tap" data-breakdown="stockCheck" role="button" tabindex="0">${esc(screenMinus(t('ui.money.gap_see_cost', { amount: formatAmount(gap) })))}</p>`;
        }
        return `<div class="notice warn ins-caveat ins-stock-note ins-tap" data-breakdown="stockCheck" role="button" tabindex="0">${icon('triangle', 'i-sm')}<span class="grow"><span class="sr-only">⚠ </span>${esc(screenMinus(t('ui.money.caveat_gap', { amount: formatAmount(gap) })))}</span></div>`;
    },

    /** M11: 13 months of profit, last year as a faint line. */
    renderProfitChart(m, r, now) {
        const keys = lastMonthKeys(now.getTime(), 13);
        const current = monthKeyOf(now.getTime());
        const lang = getLang();
        const valueOf = (k) => {
            if (k === current && r.month === current) return m.M6.total;
            const b = monthBounds(k);
            if (this.covered(b.from)) return this.summary({ from: b.from, to: endUpToNow(b.to, now) }).M6.total;
            return figuresFromSnapshot(this.snapshots[k])?.M6 ?? null;
        };
        const vals = keys.map(valueOf);
        const lyKey = (k) => { const [y, mo] = k.split('-').map(Number); return `${y - 1}-${String(mo).padStart(2, '0')}`; };
        const lyVals = keys.map(k => figuresFromSnapshot(this.snapshots[lyKey(k)])?.M6 ?? null);
        const labels = keys.map((k, i) => ({ key: k, tick: i % 3 === 0 || i === keys.length - 1 ? formatMonth(monthBounds(k).from, { lang, year: false }) : '', title: `${formatMonth(monthBounds(k).from, { lang })}: ${moneyText(vals[i], 'signed')}` }));
        this.html('moneyProfitChart', barsSvg(vals.map(v => (v === null ? NaN : v)), { faint: lyVals.map(v => (v === null ? NaN : v)), labels, onTap: 'data-month', label: t('ui.money.profit_by_month') }));
        this.html('moneyProfitLegend', `<span class="ins-key ins-key-bar"></span> ${esc(t('ui.money.this_year'))} <span class="ins-key ins-key-line"></span> ${esc(t('ui.money.last_year'))}`);
        const missing = keys.some((k, i) => vals[i] === null) || lyVals.every(v => v === null);
        const cmpR = comparisonRanges(r);
        const cmpKeys = [cmpR.previous, cmpR.lastYear].filter(x => x && !this.covered(x.from)).flatMap(x => monthKeysBetween(x.from, x.to));
        const stale = [...keys, ...keys.map(lyKey), ...cmpKeys].some(k => this.snapshots[k]?.stale);
        const canBuild = this.writesSnapshots();
        // M2: months saved by an older calculation are not shown; the owner rebuilds them (and the rate history's carried month) in one tap
        const outdated = [...keys, ...keys.map(lyKey), ...cmpKeys].some(k => isOutdated(this.snapshots[k]));
        if (outdated && canBuild && AppState.userRole === 'owner') {
            this.html('moneyBuildHistory', `<button type="button" class="btn btn-ghost btn-sm" data-rebuild-history ${this.building ? 'disabled' : ''} data-onclick="money.buildHistory()">${esc(t(this.building ? 'ui.money.building' : 'ui.money.rebuild_history'))}</button>${infoTipHtml(t('ui.money.rebuild_history_help'))}`);
            return;
        }
        this.html('moneyBuildHistory', (missing || stale) && canBuild
            ? `<p class="ins-hint">${esc(t(stale ? 'ui.money.stale_hint' : 'ui.money.build_hint'))}</p><button type="button" class="btn btn-sm" ${this.building ? 'disabled' : ''} data-onclick="money.buildHistory()">${esc(t(this.building ? 'ui.money.building' : 'ui.money.build_history'))}</button>`
            : '');
    },

    renderCash({ m, prev, ly, b, labels, r }) {
        this.html('moneyNetCash', moneyHtml(m.M14, TM));
        this.html('moneyCashCompare', compareHtml([vsItem(m.M14, prev?.M14, labels.prev), vsItem(m.M14, ly?.M14, labels.ly), vsB(m.M14, b?.M14, labels)]));
        this.html('moneyCashTakeaway', takeawayHtml(cashTakeaways({ net: m.M14, out: m.M13 })));
        this.html('moneyCashCaveats', warningNotesHtml('money-cash', 'moneyCashWarn', this.caveatsHtml(m, ['M12', 'M14'])));
        this.html('moneyIn', moneyHtml(m.M12.total, TM));
        this.html('moneyOut', moneyHtml(m.M13.total, TM));
        this.html('moneyInSplit', `<span data-metric-ref="M12">${esc(t('ui.money.cash_online', { cash: formatRupees(m.M12.cash), online: formatRupees(m.M12.online) }))}</span>`);
        this.html('moneyOutSplit', `<span data-metric-ref="M13">${esc(t('ui.money.cash_online', { cash: formatRupees(m.M13.cash), online: formatRupees(m.M13.online) }))}</span>`);
        // Day by day (net money in, M14 per day), only for a month.
        if (!r.month) { this.html('moneyCashChart', ''); return; }
        const keys = localDayKeys(r.from, Math.min(r.to, Date.now()));
        const net = netMoneyByDay(m.detail, keys);
        const lang = getLang();
        const labelsD = keys.map((k, i) => ({ key: k, tick: i % 7 === 0 ? String(Number(k.slice(8))) : '', title: `${formatDay(k, { lang, year: false })}: ${moneyText(net[i], 'signed')}` }));
        this.html('moneyCashChart', barsSvg(net, { labels: labelsD, onTap: 'data-day', label: t('ui.money.by_day') }));
    },

    renderSpending({ m, prev, ly, b, labels, r }) {
        this.html('moneyBusiness', moneyHtml(m.M4.total, TM));
        const vsLy = change(m.M4.total, ly?.M4 ?? null);
        this.html('moneySpendCompare', compareHtml([vsItem(m.M4.total, prev?.M4, labels.prev), vsItem(m.M4.total, ly?.M4, labels.ly), vsB(m.M4.total, b?.M4, labels)]));
        const cats = m.M4.byCategory || [];
        const catName = (k) => (k === 'untagged' ? t('ui.money.untagged') : k === 'other' ? t('ui.money.other') : expenseTypeLabelKey(k) ? t(expenseTypeLabelKey(k)) : k);
        this.html('moneySpendTakeaway', takeawayTipHtml(spendingTakeaways({
            business: m.M4.total, vsLastYear: vsLy, topCategory: cats[0] ? catName(cats[0].category) : null,
            withdrawn: m.M9, kept: m.M10, personal: m.M8.total,
            show: { profit: this.can('profit'), personal: this.can('personalExpenses') },
            per100Sales: expensePer100Sales(m, this.cfg()), nudgeAt: this.cfg().expenseNudgePer100
        })));
        this.html('moneySpendCaveats', warningNotesHtml('money-spend', 'moneySpendWarn', this.caveatsHtml(m, ['M4'])));
        const max = Math.max(1, ...cats.map(c => c.total));
        this.html('moneyCategories', cats.length
            ? cats.map(c => `<div class="ins-barrow ins-tap" data-breakdown="business" role="button" tabindex="0"><span class="ins-barname">${esc(catName(c.category))}</span><span class="ins-bartrack"><span class="ins-barfill" style="--w:${sharePct(c.total, max)}%"></span></span><span class="ins-barval">${moneyHtml(c.total, TM)}</span></div>`).join('')
            : emptyState({ icon: 'banknote', title: t('ui.money.no_expenses') }));
        this.html('moneyPersonal', moneyHtml(m.M8.total, TM));
        this.html('moneyWithdrawn', moneyHtml(m.M9, TM));
        this.html('moneyKept', moneyHtml(m.M10, TM));
        this.renderWithdrawals(m);
    },

    /**
     * The check line says what Diagnostics › Number checks says (and, through its daily flags, Today's Day report):
     * the same checks (runNumberChecks) with the same ₹1 allowance, plus AC10 (items add up to sales).
     */
    renderChecks({ m }) {
        const okItems = addsUp(itemSummary(m), 'sales', m.M1.total);
        const ok = okItems && !failedChecks(this.numberChecks()).length;
        this.html('moneyChecks', `<button type="button" class="notice ins-checkline ${ok ? 'pos ok' : 'warn'}" data-go="diagnostics">${ok ? icon('check', 'i-sm') : icon('triangle', 'i-sm')}<span class="grow"><span class="sr-only">${ok ? '✓' : '⚠'} </span>${esc(t(ok ? 'ui.money.checks_ok' : 'ui.money.checks_warn'))}</span></button>`);
    },

    /** runNumberChecks on the loaded data, once per data change (no drawer session: AC6 is Today › Cash's). */
    numberChecks() {
        const sig = dataSignature();
        if (this.checksCache?.sig !== sig) {
            this.checksCache = {
                sig,
                results: runNumberChecks({
                    items: AppState.items || [], purchases: AppState.purchaseHistory || [], wholesaleSales: AppState.salesHistory || [],
                    retailSales: AppState.retailSalesHistory || [], stockAdjustments: AppState.stockAdjustments || []
                }, { fullHistory: isFullHistoryLoaded() })
            };
        }
        return this.checksCache.results;
    },

    // ---- taps

    setupTaps() {
        const page = document.getElementById('money');
        if (!page || page.dataset.taps) return;
        page.dataset.taps = '1';
        const handler = (e) => {
            if (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ') return;
            const go = e.target.closest('[data-go]');
            if (go) { e.preventDefault(); window.app?.nav?.showTab(go.dataset.go); return; }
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

    openBreakdown(cardId) {
        const r = this.range();
        FinanceBreakdownSheet.open(cardId, {
            getSummary: () => this.summary(r, { sessions: this.sessions(r), detail: true }).finance,
            periodLabel: this.periodLabel(r)
        });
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

