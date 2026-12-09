/**
 * @fileoverview What Ask may look at, per person (D-067). The Ask service snapshots the signed-in
 * person's identity and access once, when the question is asked, and builds the data the tools read
 * from it: the owner gets the phone's whole picture; everyone else only what their pages show
 * (wholesale bills only with Wholesale, item reports in kg from the days back History allows, no
 * expenses unless Today is theirs, no cash days, no settings). Cash days are a bounded read: today,
 * yesterday and the day before, from memory or the phone's offline copy, never the server, and a day
 * the phone has no copy of is "not on this phone", not "no cash day". No Firestore call here.
 * @module services/ask-data
 */

import { AppState } from '../utils/state.js';
import { FirebaseService } from '../firebase/firestore-service.js';
import { CashManagementManager } from '../modules/cash-management.js';
import { can, canOpenPage, historyCutoff } from '../utils/role-access.js';
import { REPORT_COLLECTIONS } from '../utils/ask-report.js';
import { CASH_GAP_DAYS } from '../utils/ask.js';
import { insightsSettings } from '../utils/insights-config.js';
import { pickReplayBase } from '../utils/finance-calc.js';
import { historyLoadedFrom, isFullHistoryLoaded } from '../utils/history-window.js';
import { addLocalDays, toLocalISODate } from '../utils/dates.js';

/**
 * Who is asking, taken once per question: later awaits never read a newer sign-in.
 * @returns {{uid: string, role: string, roleAccess: *, access: {role: string, wholesale: boolean, reports: boolean, limitFrom: number, pages: {day: boolean, due: boolean, stock: boolean}}}}
 */
export function askIdentity(now = Date.now()) {
    const role = String(AppState.userRole || '');
    const roleAccess = AppState.settings?.roleAccess;
    const owner = role === 'owner';
    const full = isFullHistoryLoaded();
    const windowFrom = full ? 0 : Number(FirebaseService.getHistoryWindowStart?.()) || 0;
    return {
        uid: String(AppState.currentUser?.uid || ''),
        role,
        roleAccess,
        access: {
            role,
            wholesale: owner || can(role, 'wholesale', roleAccess),
            reports: owner || can(role, 'reports', roleAccess),
            limitFrom: owner ? 0 : Math.max(windowFrom, historyCutoff(role, roleAccess, now) || 0),
            pages: {
                day: owner || canOpenPage('day', role, roleAccess),
                due: owner || canOpenPage('due', role, roleAccess),
                stock: owner || canOpenPage('stock', role, roleAccess)
            }
        }
    };
}

/**
 * The bills, expenses, items and stock this person's tools and cards read (references to the lists
 * on the phone, never copies that could go stale mid-question).
 * @param {ReturnType<typeof askIdentity>['access']} access
 */
export function scopedData(access) {
    const owner = access.role === 'owner';
    const bills = {
        purchases: AppState.purchaseHistory || [],
        retailSales: AppState.retailSalesHistory || [],
        wholesaleSales: access.wholesale ? (AppState.salesHistory || []) : []
    };
    return {
        ...bills,
        expenses: owner || access.pages.day ? (AppState.expensesHistory || []) : [],
        stockAdjustments: owner ? (AppState.stockAdjustments || []) : [],
        withdrawals: owner ? (AppState.withdrawalsHistory || []) : [],
        items: AppState.items || [],
        stock: owner || access.pages.stock ? (AppState.stock || {}) : {},
        sessions: [],
        duesComplete: true
    };
}

/**
 * The cash days ASK-8 may look at (owner only): each with 'loaded' sessions or 'unknown' when this
 * phone has no copy. Memory first (Cash, Today), else the offline copy; never a server read.
 * @param {Date} now
 * @param {{signal?: AbortSignal}} [opts]
 * @returns {Promise<Object<string, {state: 'loaded'|'unknown', sessions: Array<Rec>}>>}
 */
export async function cashDays(now, { signal } = {}) {
    /** @type {Object<string, {state: 'loaded'|'unknown', sessions: Array<Rec>}>} */
    const out = {};
    const held = [CashManagementManager.todaySession, ...(CashManagementManager.cachedSessions || [])].filter(Boolean);
    for (let n = 0; n < CASH_GAP_DAYS; n++) {
        if (signal?.aborted) break;
        const d = addLocalDays(now, -n);
        if (!d) continue;
        const date = toLocalISODate(d);
        const mine = held.filter(s => s.date === date);
        if (mine.length) { out[date] = { state: 'loaded', sessions: mine }; continue; }
        try {
            const cached = await FirebaseService.loadCashSessionsForDate(date, { source: 'cache' }) || [];
            out[date] = cached.length ? { state: 'loaded', sessions: cached } : { state: 'unknown', sessions: [] };
        } catch (e) {
            out[date] = { state: 'unknown', sessions: [] };
        }
    }
    return out;
}

/** The owner-guide index for helpSearch (scripts/build-help-index.js), fetched once; [] when it can't be. */
let helpPromise = null;
export function helpIndex() {
    if (!helpPromise) {
        helpPromise = (typeof fetch === 'function' ? fetch('js/data/help-index.json').then(r => (r.ok ? r.json() : [])) : Promise.resolve([])).catch(() => []);
        helpPromise.then(list => { if (!list.length) helpPromise = null; });
    }
    return helpPromise;
}

/**
 * The tools' context for one question, from the identity taken when it was asked.
 * @param {ReturnType<typeof askIdentity>} who
 * @param {{now: Date, lang: string, signal?: AbortSignal}} p
 */
export async function askContext(who, { now, lang, signal }) {
    const owner = who.role === 'owner';
    const full = isFullHistoryLoaded();
    const loadedFrom = full ? 0 : Number(historyLoadedFrom()) || 0;
    const data = scopedData(who.access);
    const voided = {};
    if (owner) Object.entries(REPORT_COLLECTIONS).forEach(([kind, coll]) => { voided[kind] = FirebaseService.voidedBills?.(coll) || []; });
    let stockReady = AppState.stockReady !== false;
    let stockFailed = false;
    if (owner || who.access.pages.stock) {
        try { await FirebaseService.getStock(); } catch { stockReady = false; stockFailed = true; }
    }
    const [help, cash] = await Promise.all([helpIndex(), owner ? cashDays(now, { signal }) : Promise.resolve({})]);
    return {
        now, lang, help, cash, voided, fullHistory: full, loadedFrom, windowFrom: full ? 0 : Number(FirebaseService.getHistoryWindowStart?.()) || 0, stockReady, stockFailed, stockApprox: AppState.stockApprox || null,
        access: who.access,
        // owner only: older bills read for a report earlier this session (as the report card merges them)
        heldBills: owner ? (/** @type {string} */ coll, /** @type {number|null} */ from) => FirebaseService.reportBillsInMemory?.(coll, from) || null : null,
        voidedIds: owner ? (/** @type {string} */ coll) => (FirebaseService.voidedBills?.(coll) || []).map((/** @type {*} */ b) => b.id) : null,
        cfg: insightsSettings(AppState.settings?.insights),
        settings: AppState.settings,
        thresholds: owner ? (AppState.settings?.checkThresholds || {}) : {},
        data: { ...data, base: owner ? pickReplayBase({ checkpoint: FirebaseService.getStockCheckpointState?.() || null, fullHistory: full, from: loadedFrom }) : null }
    };
}
