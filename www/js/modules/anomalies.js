// -------------------- ANOMALIES MODULE (#187, #40) --------------------
// Daily anomaly scan on owner/manager devices, the "Day report" card on
// Today (absorbs the #40 review queue) and the Anomalies page with patterns.
// Detection is pure (utils/anomalies.js) over data already loaded; the only
// reads here are small bounded queries (anomaly docs for a day range, cash
// sessions for 1–7 days, audit log since the scan start — owner only).

import { AppState } from '../utils/state.js';
import { UIManager } from '../ui/ui-manager.js';
import { Helpers } from '../utils/helpers.js';
import { FirebaseService } from '../firebase/firestore-service.js';
import { Exporter } from '../services/exporter.js';
import { openExternal } from '../utils/open-external.js';
import { whatsAppReminderUrl } from '../utils/due-reminder.js';
import { chartScaleMax } from '../utils/chart-scale.js';
import { t } from '../i18n/index.js';
import { friendlyError } from '../utils/friendly-error.js';
import { pickLang } from '../i18n/localize.js';
import {
    ANOMALY_DEFAULTS, ANOMALY_TYPES, DETECTION_FIELDS, SEVERITIES, SEVERITY_LABELS, STATUS_LABELS,
    addDaysToKey, anomalyAmountPreset, anomalyPatterns, anomalyText, billTime, buildDayReportText, detectAnomalies, filterAnomalies,
    istDayKey, istDayStartMs, mergeAnomalies, planAnomalyWrites, presetRange, sortAnomalies, summarizeAnomalies, summaryLine, typeLabel,
    voidedByOthers, withoutStoredVoidTwins, withoutUnstockedOversell, withoutVoidedBillChecks
} from '../utils/anomalies.js';
import { firstStockTimes } from '../utils/stock-check.js';
import { auditScanCap } from '../utils/security-flags.js';
import { numberCheckFlags } from '../utils/number-check-flags.js';
import { safeSetItem } from '../utils/storage-full.js';
import { icon } from '../ui/icons.js';
import { moneyHtml, emptyState, skeleton } from '../ui/components.js';
import { formatDate } from '../utils/dates.js';
import { disclosureHtml, refocusDisclosure, setDisclosureOpen } from '../ui/disclosure.js';
import { closedCount } from '../utils/calc/cash.js';

const esc = (v) => Helpers.escapeHtml(v == null ? '' : String(v));
const jsAttr = (v) => Helpers.escapeJsAttr(String(v ?? ''));
const DAY_MS = 86400000;

/** Detected + stored anomalies as shown: oversells of items whose stock was never set (F15), voids already stored under their audit entry (#75) and the checks of a voided bill (U-28) are left out. */
function mergeVisible(detected, stored) {
    const stockFrom = firstStockTimes({ purchases: AppState.purchaseHistory, stockAdjustments: AppState.stockAdjustments }, AppState.items);
    const shown = withoutUnstockedOversell(mergeAnomalies(withoutStoredVoidTwins(detected, stored), stored), { stockFrom, catalogue: AppState.items || [], stock: AppState.stock || {} });
    return withoutVoidedBillChecks(shown, loadedVoided());
}
const STORED_TTL_MS = 2 * 60 * 1000;
/** Today card: server read at most every 30 min per user/device (persisted across reopens). */
const REPORT_TTL_MS = 30 * 60 * 1000;
const REPORT_KEY = 'aadhatAnomalyReportRead';
const REPORT_LIMIT = 200;
const SCAN_LIMIT = 500;
const SCAN_KEY = 'aadhatAnomalyScanDay';
/** Number-check flag ids this phone already made sure are stored (#160). */
const NUMCHECK_KNOWN_KEY = 'happa.numcheckFlags';
const NUMCHECK_KNOWN_MAX = 500;
const NUMCHECK_FLAGS_PER_RUN = 50;
const PAGE_SIZE = 200;
const SEV_TONES = { high: 'tone-neg', medium: 'tone-warn', low: 'tone-muted' };
const SEV_TAGS = { high: 'tag neg', medium: 'tag warn', low: 'tag' };
/** Today's Day report card (ui/disclosure.js), closed by default. */
const DAY_REPORT_KEY = 'day-report';
/** The Day report opens by itself once a day (then the remembered choice wins): `happa.autoopen.day-report.<day>`. */
const DAY_REPORT_AUTOOPEN = 'happa.autoopen.day-report.';
const DAY_REPORT_ROWS = 3;
// Chart series colours (data, not chrome): the canvas needs real colours, and the legend matches them
const TYPE_COLORS = ['#dc2626', '#2563eb', '#d97706', '#059669', '#7c3aed', '#db2777', '#0891b2', '#65a30d', '#ea580c', '#4f46e5', '#0d9488', '#9333ea', '#be123c', '#15803d', '#1d4ed8', '#a16207'];

const canSee = () => AppState.userRole === 'owner' || AppState.userRole === 'manager';
/** Anomalies about a bill's rate: the card offers "Correct rate on this bill" (U-01). */
const RATE_FIX_TYPES = new Set(['rate-high', 'rate-low', 'rate-confirmed']);
const todayKey = () => istDayKey(Date.now());
const loc = (o) => esc(pickLang(o));

function loadedBills() {
    return {
        purchase: AppState.purchaseHistory || [],
        retail: AppState.retailSalesHistory || [],
        wholesale: AppState.salesHistory || []
    };
}

const TYPE_GROUPS = ['rates', 'stock', 'payments', 'edits', 'cash', 'other'];

/** @param {string} id anomaly type @returns {string} one of TYPE_GROUPS */
function typeGroup(id) {
    if (/^(rate-|bag-weight|below-cost|cost-unknown|qty-invalid)/.test(id)) return 'rates';
    if (/^(oversell|stock-|numcheck-ac[18]$)/.test(id)) return 'stock';
    if (/^(payment-|party-required|due-|numcheck-ac[235]$)/.test(id)) return 'payments';
    if (/^(cash-|numcheck-ac6$)/.test(id)) return 'cash';
    if (/^(duplicate|date-|override|bill-|expense-|old-bill|numcheck-)/.test(id)) return 'edits';
    return 'other';
}

const VOIDED_COLLECTIONS = { purchase: 'purchases', retail: 'retailSales', wholesale: 'wholesaleSales' };

/** Voided bills (#75) and expenses (#99) the listeners already hold, by kind: no read. */
function loadedVoided() {
    const out = {};
    Object.entries(VOIDED_COLLECTIONS).forEach(([kind, coll]) => { out[kind] = FirebaseService.voidedBills?.(coll) || []; });
    out.expense = FirebaseService.voidedExpenses?.() || [];
    return out;
}


/** A loaded bill entered (as the scan sees it, billTime) on a later IST day than it is dated, by someone other than `uid` (#147). */
function datedBackByOthers(bills, uid) {
    return Object.values(bills).some(list => list.some(b => {
        const at = billTime(b);
        return typeof b?.timestamp === 'number' && Number.isFinite(at) && istDayKey(at) > istDayKey(b.timestamp)
            && String(b.userId || b.createdBy || '') !== String(uid || '');
    }));
}

export const AnomaliesManager = {
    /** Stored docs for the Today card days: { key, docs, at, ok } */
    stored: null,
    /** Live detections for the Today card days */
    live: [],
    /** Today card days → merged list */
    reportList: [],
    refreshing: null,
    lastTotals: null,
    lastSession: null,
    /** App health lines below target today (health.todayAlerts), shown in the Day report row */
    healthAlerts: /** @type {string[]} */ ([]),
    page: {
        filters: { preset: '7d', type: 'all', severity: 'all', status: 'open', user: 'all', item: '' },
        view: 'list',
        docs: [],
        last: null,
        more: false,
        loading: false,
        seq: 0,
        range: null
    },

    // ---------- scanning ----------

    /**
     * Detect anomalies for IST days fromKey..toKey over loaded data, read the
     * stored records for those days from the server and write only new or
     * changed ones (deterministic ids, set-merge). Never writes when the
     * stored records can't be read from the server: a record unknown to this
     * device would otherwise be re-created as 'open' over someone's review.
     * @param {string} fromKey
     * @param {string} toKey
     * @param {{audit?: boolean, storedLimit?: number}} [opts] - `audit`: also read the
     *   audit log for deletes (owner only; daily scan only — it is the costly read)
     * @returns {Promise<{detected: Array, stored: Array|null}>}
     */
    async scan(fromKey, toKey, opts = {}) {
        // One scan at a time (daily scan + Today refresh): the later one reads
        // what the earlier one wrote instead of writing the same records again.
        const run = () => this.runScan(fromKey, toKey, opts);
        const next = (this.scanQueue || Promise.resolve()).then(run, run);
        this.scanQueue = next.catch(() => {});
        return next;
    },

    /** The owners' uids when read this session for this user (#147), else null. */
    knownOwnerIds() {
        const o = this.owners;
        return o && o.uid === AppState.currentUser?.uid ? o.ids : null;
    },

    /**
     * Reads who the owners are once per session (owner: the profiles; manager: the team
     * directory, #87). On failure they stay unknown and back-dated bills follow Q20. Not
     * offline: the phone's cached copy may miss an owner, and the list is kept for the session.
     */
    async loadOwnerIds() {
        const uid = AppState.currentUser?.uid;
        if (!uid || this.knownOwnerIds() || typeof FirebaseService.loadPeople !== 'function') return this.knownOwnerIds();
        if (typeof navigator !== 'undefined' && navigator.onLine === false) return null;
        try {
            // The owner's daily scan reads the profiles for the audit log too: the same cached read
            const read = AppState.userRole === 'owner' && typeof FirebaseService.loadAuditPeople === 'function'
                ? FirebaseService.loadAuditPeople() : FirebaseService.loadPeople();
            const ids = (await read || []).filter(p => p && p.role === 'owner').map(p => String(p.id));
            if (AppState.userRole === 'owner' && !ids.includes(uid)) ids.push(uid);
            if (ids.length) this.owners = { uid, ids };
        } catch (e) {
            console.warn('Anomaly scan: owners not read:', e?.code || e);
        }
        return this.knownOwnerIds();
    },

    async runScan(fromKey, toKey, { audit = false, storedLimit = REPORT_LIMIT } = {}) {
        const loadedFrom = Number(AppState.historyLoadedFrom) || 0;
        const from = Math.max(istDayStartMs(fromKey), loadedFrom);
        const to = istDayStartMs(toKey) + DAY_MS;
        const voided = loadedVoided();
        // Who the owners are matters only for bills dated back (#147), or bills or expenses voided (#75, #99), by someone else: no read otherwise
        const uid = AppState.currentUser?.uid;
        if (datedBackByOthers(loadedBills(), uid) || voidedByOthers(voided, uid, from, to)) await this.loadOwnerIds();
        const [sessions, auditLogs] = await Promise.all([
            FirebaseService.loadCashSessionsBetween(fromKey, toKey).catch(e => {
                console.warn('Anomaly scan: cash sessions not read:', e?.code || e);
                return [];
            }),
            audit && AppState.userRole === 'owner'
                ? FirebaseService.loadAuditLogsSince(from, auditScanCap(from, to)).catch(e => {
                    console.warn('Anomaly scan: audit log not read:', e?.code || e);
                    return [];
                })
                : Promise.resolve([])
        ]);
        // Audit-based flags name the profile behind the entry's userId, not the name the phone stored (#85)
        const people = auditLogs.length
            ? await FirebaseService.loadAuditPeople().catch(e => {
                console.warn('Anomaly scan: profiles not read:', e?.code || e);
                return [];
            })
            : [];
        const detected = detectAnomalies({
            bills: loadedBills(),
            sessions,
            adjustments: AppState.stockAdjustments || [],
            auditLogs,
            people,
            catalogue: AppState.items || [],
            stock: AppState.stock || {},
            thresholds: AppState.settings?.checkThresholds || {},
            // #147: anyone but an owner is flagged from 1 day back (owners not known yet: Q20)
            ownerIds: this.knownOwnerIds(),
            voided,
            from,
            to
        });
        let stored = null;
        try {
            const res = await FirebaseService.loadAnomalies(fromKey, toKey, { limit: storedLimit, server: true });
            stored = res.more ? null : res.docs;
            if (res.more) console.warn('Anomaly scan: too many stored records to compare; not writing');
        } catch (e) {
            console.warn('Anomaly scan: stored records not read (offline?):', e?.code || e);
        }
        if (stored) {
            const writes = planAnomalyWrites(withoutStoredVoidTwins(detected, stored), stored, Date.now());
            if (writes.length) {
                try {
                    await FirebaseService.saveAnomalies(writes);
                    const byId = new Map(stored.map(d => [d.id, d]));
                    writes.forEach(w => byId.set(w.id, { ...(byId.get(w.id) || {}), id: w.id, ...w.data }));
                    stored = [...byId.values()];
                } catch (e) {
                    console.warn('Anomaly scan: saving records failed:', e?.code || e);
                }
            }
        }
        return { detected, stored };
    },

    /**
     * Once per IST day per user and device (owner/manager, guarded in
     * localStorage across app reopens): scan from the last scanned day (or
     * `scanDays` back) to today over the loaded history window. The only
     * place the audit log is read (owner devices, at most AUDIT_PER_DAY entries per scanned day).
     */
    async dailyScan() {
        if (!canSee() || !AppState.currentUser) return;
        const uid = AppState.currentUser.uid;
        const today = todayKey();
        let last = null;
        try { last = JSON.parse(localStorage.getItem(SCAN_KEY) || 'null'); } catch (e) { last = null; }
        if (last && last.uid === uid && last.day === today) return;
        const earliest = addDaysToKey(today, -(ANOMALY_DEFAULTS.scanDays - 1));
        const fromKey = last && last.uid === uid && last.day > earliest ? last.day : earliest;
        const { stored } = await this.scan(fromKey, today, { audit: true, storedLimit: SCAN_LIMIT });
        if (!stored) return;
        localStorage.setItem(SCAN_KEY, JSON.stringify({ uid, day: today, at: Date.now() }));
        // The scan covered yesterday + today: the Today card needs no read of its own for a while
        const { yesterday } = this.reportKeys();
        const key = `${yesterday}|${today}`;
        this.stored = { key, docs: stored.filter(d => d.dayKey === yesterday || d.dayKey === today), at: Date.now() };
        this.markReportFresh(key);
        if (document.getElementById('dayReportCard')?.style.display === 'block') {
            this.reportList = mergeVisible(this.detectLive(), this.stored.docs);
            this.drawDayReport();
        }
    },

    /** Start the daily scan a little after startup so it never slows the first screen. */
    scheduleDailyScan(delayMs = 8000) {
        if (!canSee()) return;
        setTimeout(() => {
            this.dailyScan().catch(e => console.warn('Daily anomaly scan failed:', e));
        }, delayMs);
    },

    /**
     * The daily number checks' mismatches become flags (#160): one record per mismatch
     * (check + bill / item / day), created only when it isn't stored yet, so a reviewed
     * one stays reviewed. This phone remembers the ids it has already made sure of, so a
     * mismatch that persists costs no read the next day; a new one costs one read. At most
     * NUMCHECK_FLAGS_PER_RUN a run (the rest come the next day). Nothing when all pass.
     * @param {Array} results runNumberChecks()
     * @returns {Promise<number>} flags created
     */
    async recordNumberChecks(results, now = Date.now()) {
        if (!canSee()) return 0;
        if (typeof navigator !== 'undefined' && navigator.onLine === false) return 0;
        const uid = AppState.currentUser?.uid || '';
        let known = [];
        try {
            const k = JSON.parse(localStorage.getItem(NUMCHECK_KNOWN_KEY) || 'null');
            if (k && k.uid === uid && Array.isArray(k.ids)) known = k.ids;
        } catch (e) { known = []; }
        const seen = new Set(known);
        // High (money) first, so a backlog never holds back today's drawer check
        const flags = sortAnomalies(numberCheckFlags(results, now).filter(f => !seen.has(f.id))).slice(0, NUMCHECK_FLAGS_PER_RUN);
        if (!flags.length) return 0;
        try {
            const created = await FirebaseService.addAnomaliesIfMissing(planAnomalyWrites(flags, [], now).map(w => ({ id: w.id, data: w.data })));
            const ids = [...known, ...flags.map(f => f.id)].slice(-NUMCHECK_KNOWN_MAX);
            safeSetItem(NUMCHECK_KNOWN_KEY, JSON.stringify({ uid, ids }));
            return created;
        } catch (e) {
            console.warn('Number-check flags not saved:', e?.code || e);
            return 0;
        }
    },

    // ---------- Today: Day report card ----------

    reportKeys() {
        const t = todayKey();
        return { today: t, yesterday: addDaysToKey(t, -1) };
    },

    /** True when this user's Today card read the server for these days less than REPORT_TTL_MS ago (survives reopens). */
    reportFresh(key) {
        try {
            const r = JSON.parse(localStorage.getItem(REPORT_KEY) || 'null');
            return !!r && r.uid === AppState.currentUser?.uid && r.key === key && Date.now() - Number(r.at) < REPORT_TTL_MS;
        } catch (e) {
            return false;
        }
    },

    markReportFresh(key) {
        localStorage.setItem(REPORT_KEY, JSON.stringify({ uid: AppState.currentUser?.uid || null, key, at: Date.now() }));
    },

    /** Data problems Today found (D-052: costs in doubt), shown with the live detections; stored only when reviewed. */
    dataProblems: [],

    /**
     * Today › Needs attention hands over this month's data problems (costDoubtAnomalies): they show in the Day
     * report and the Anomalies list, never as an action line.
     * @param {Array<Object>} list
     */
    setDataProblems(list) {
        this.dataProblems = Array.isArray(list) ? list : [];
        const { yesterday, today } = this.reportKeys();
        const key = `${yesterday}|${today}`;
        this.reportList = mergeVisible(this.detectLive(), this.stored && this.stored.key === key ? this.stored.docs : []);
        if (document.getElementById('dayReportCard')?.style.display === 'block') this.drawDayReport();
        const range = this.page.range;
        if (range && document.getElementById('anomalyList')) {
            this.page.docs = mergeVisible(this.dataProblems.filter(a => a.dayKey >= range.from && a.dayKey <= range.to), this.page.docs);
            this.renderPage();
        }
    },

    /** Live detections for yesterday + today from loaded data (no reads), and the data problems Today found. */
    detectLive() {
        const { today, yesterday } = this.reportKeys();
        const session = this.lastSession && this.lastSession.signedOut ? [this.lastSession] : [];
        return [...detectAnomalies({
            bills: loadedBills(),
            sessions: session,
            adjustments: AppState.stockAdjustments || [],
            catalogue: AppState.items || [],
            stock: AppState.stock || {},
            thresholds: AppState.settings?.checkThresholds || {},
            // #147: anyone but an owner is flagged from 1 day back (owners not known yet: Q20)
            ownerIds: this.knownOwnerIds(),
            voided: loadedVoided(),
            from: Math.max(istDayStartMs(yesterday), Number(AppState.historyLoadedFrom) || 0),
            to: istDayStartMs(today) + DAY_MS
        }), ...this.dataProblems];
    },

    /**
     * Render the Day report card (called from Today with its day totals).
     * Draws at once from loaded data, then refreshes stored review status in
     * the background: from the offline cache while the persisted TTL holds,
     * from the server (and records new anomalies) at most every REPORT_TTL_MS.
     * @param {Object} [totals]
     * @param {Object|null} [session] - today's cash session
     */
    renderDayReport(totals = null, session = null) {
        const card = document.getElementById('dayReportCard');
        if (!card) return;
        if (!canSee()) {
            card.style.display = 'none';
            card.innerHTML = '';
            return;
        }
        if (totals) this.lastTotals = totals;
        this.lastSession = session;
        this.live = this.detectLive();
        const { yesterday, today } = this.reportKeys();
        const key = `${yesterday}|${today}`;
        const stored = this.stored && this.stored.key === key ? this.stored.docs : [];
        this.reportList = mergeVisible(this.live, stored);
        this.drawDayReport();
        if (!this.stored || this.stored.key !== key || Date.now() - this.stored.at > STORED_TTL_MS) {
            this.refreshDayReport().catch(e => console.warn('Day report refresh failed:', e));
        }
    },

    /**
     * Stored records for the Today card. Within the persisted TTL: offline
     * cache only (no billed reads, no writes). Otherwise, or with `force`
     * (the card's refresh button): a server scan of yesterday + today —
     * never the audit log (that is the daily scan's job).
     * @param {{force?: boolean}} [opts]
     */
    async refreshDayReport({ force = false } = {}) {
        if (this.refreshing) return this.refreshing;
        const { yesterday, today } = this.reportKeys();
        const key = `${yesterday}|${today}`;
        this.refreshing = (async () => {
            const prev = this.stored && this.stored.key === key ? this.stored.docs : [];
            if (!force && this.reportFresh(key)) {
                // Someone else's void (#75) is told apart from an owner's by the owners' list, read once a session
                const uid = AppState.currentUser?.uid;
                if (!this.knownOwnerIds() && this.ownersAskedBy !== uid && navigator.onLine !== false
                    && voidedByOthers(loadedVoided(), uid, istDayStartMs(yesterday), istDayStartMs(addDaysToKey(today, 1)))) {
                    this.ownersAskedBy = uid;
                    await this.loadOwnerIds();
                }
                let cached = [];
                try {
                    cached = (await FirebaseService.loadAnomalies(yesterday, today, { limit: REPORT_LIMIT, cacheOnly: true })).docs;
                } catch (e) {
                    cached = [];
                }
                const byId = new Map(prev.map(d => [d.id, d]));
                cached.forEach(d => byId.set(d.id, { ...(byId.get(d.id) || {}), ...d }));
                this.stored = { key, docs: [...byId.values()], at: Date.now() };
            } else {
                const { stored } = await this.scan(yesterday, today, { storedLimit: REPORT_LIMIT });
                this.stored = { key, docs: stored || prev, at: Date.now() };
                if (stored) this.markReportFresh(key);
            }
            this.reportList = mergeVisible(this.detectLive(), this.stored.docs);
            this.drawDayReport();
        })().finally(() => { this.refreshing = null; });
        return this.refreshing;
    },

    /** Card refresh button: read the server now. */
    refreshNow() {
        return this.refreshDayReport({ force: true }).catch(e => console.warn('Day report refresh failed:', e));
    },
    /**
     * App health checks below target today: an amber dot and a count on the closed Day report row,
     * the lines and "Open app health" inside it (NEW-06).
     * @param {string[]} lines
     */
    setHealthAlerts(lines) {
        const next = Array.isArray(lines) ? lines : [];
        if (next.join('\n') === this.healthAlerts.join('\n')) return;
        this.healthAlerts = next;
        if (document.getElementById('dayReportCard')?.style.display === 'block') this.drawDayReport();
    },

    drawDayReport() {
        const card = document.getElementById('dayReportCard');
        if (!card || !canSee()) return;
        const { today } = this.reportKeys();
        const isOpen = (a) => (a.status || 'open') === 'open';
        // A voided bill's checks leave the day report and its review queue (U-28)
        const todays = withoutVoidedBillChecks(this.reportList.filter(a => a.dayKey === today), loadedVoided());
        const queue = todays.filter(isOpen);
        // Older not-reviewed records stay on the Anomalies page; only their count is shown here
        const pending = this.reportList.filter(a => a.dayKey !== today && isOpen(a)).length;
        const toReview = queue.length + pending;
        const allLabel = toReview ? t('ui.anom.all_anomalies_n', { n: toReview }) : t('ui.anom.all_anomalies');
        const s = summarizeAnomalies(todays);
        const sevTags = SEVERITIES.filter(sev => s.bySeverity[sev])
            .map(sev => `<span class="${esc(SEV_TAGS[sev])}" data-day-report-sev="${esc(sev)}">${loc(SEVERITY_LABELS[sev])} ${esc(s.bySeverity[sev])}</span>`);
        if (queue.length) sevTags.push(`<span class="tag warn" data-day-report-review>${esc(t('ui.anom.review_chip', { n: queue.length }))}</span>`);
        const health = this.healthAlerts;
        if (health.length) sevTags.push(`<span class="tag warn" data-day-report-health>${esc(t('ui.anom.health_chip', { n: health.length }))}</span>`);
        // Today's card is always today: no date on the row (the share text keeps it)
        const summary = sevTags.length ? sevTags.join('') : `<span>${esc(t('ui.anom.no_issues'))}</span>`;
        const count = closedCount(this.lastSession);
        const cashOff = !!count && count.kind !== 'match';
        // Opens by itself once that day on a High anomaly, an app health alert or a short / extra count; the row's choice wins after
        if (s.bySeverity.high || health.length || cashOff) this.autoOpenDayReport(today);

        const hadFocus = document.activeElement?.id === 'dayReportToggle';
        card.style.display = 'block';
        card.innerHTML = disclosureHtml({
            key: DAY_REPORT_KEY, id: 'dayReport', line: true,
            title: `<span class="anom-card-title">${esc(t('ui.anom.day_report'))}</span>`,
            alert: health.length || queue.length || s.bySeverity.high ? esc(t(health.length ? 'ui.anom.health_alert' : 'ui.anom.review_alert')) : '',
            summary,
            // One share icon on the row, usable while it is closed (WhatsApp text or image); pull-to-refresh rescans
            tools: `<details class="menu day-report-share">
                    <summary class="btn btn-ghost btn-icon" title="${esc(t('ui.anom.share'))}" aria-label="${esc(t('ui.anom.share'))}">${icon('share')}</summary>
                    <div class="panel menu-list">
                        <button type="button" class="btn btn-sm btn-ghost" data-onclick="anomalies.shareDayReport()">${icon('wa', 'i-sm')} ${esc(t('ui.anom.share_text'))}</button>
                        <button type="button" class="btn btn-sm btn-ghost" data-onclick="anomalies.shareDayReportImage()">${icon('image', 'i-sm')} ${esc(t('ui.anom.share_image'))}</button>
                    </div>
                </details>`,
            // Compact: at most 3 rows to review, then All anomalies
            body: `
            ${health.length ? `<div class="notice warn day-report-health" data-day-report-health-lines>${icon('pulse')}<span class="grow">${health.map(l => esc(l)).join('<br>')}</span>
                <button type="button" class="btn btn-sm" data-onclick="health.openPage()">${esc(t('ui.health.open_health'))}</button></div>` : ''}
            ${queue.length ? `<div class="panel anom-list day-report-rows">${queue.slice(0, DAY_REPORT_ROWS).map(a => this.rowHtml(a, { compact: true })).join('')}</div>`
                : `<p class="tone-muted anom-all-clear" data-day-report-clear>${esc(t(s.total ? 'ui.anom.nothing_to_review' : 'ui.anom.no_issues_today'))}</p>`}
            <div class="day-report-foot">
                <button type="button" class="btn btn-ghost btn-sm day-report-all" data-onclick="anomalies.openPage()">${esc(allLabel)}${icon('chevR', 'i-sm')}</button>
            </div>`
        });
        refocusDisclosure('dayReport', hadFocus);
    },

    /**
     * Opens the Day report once on `day` (kept per phone); after that the row's remembered choice wins.
     * @param {string} day YYYY-MM-DD
     */
    autoOpenDayReport(day) {
        let done = false;
        try { done = localStorage.getItem(DAY_REPORT_AUTOOPEN + day) === '1'; } catch (_) { done = true; }
        if (done) return;
        safeSetItem(DAY_REPORT_AUTOOPEN + day, '1');
        setDisclosureOpen(DAY_REPORT_KEY, true);
    },

    /** One line for the cash-close screen (owner/manager only). */
    cashCloseLine() {
        if (!canSee()) return '';
        const { today } = this.reportKeys();
        const list = (this.reportList.length ? this.reportList : this.detectLive()).filter(a => a.dayKey === today);
        return summaryLine(list);
    },

    dayReportText() {
        const { today } = this.reportKeys();
        return buildDayReportText({
            dayKey: today,
            today: this.reportList.filter(a => a.dayKey === today),
            totals: this.lastTotals,
            shopName: AppState.settings?.shopName || ''
        });
    },

    async shareDayReport() {
        const text = this.dayReportText();
        try {
            if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
                try {
                    await navigator.share({ text });
                    return true;
                } catch (e) {
                    if (e && e.name === 'AbortError') return false;
                }
            }
            openExternal(whatsAppReminderUrl(text, ''));
            return true;
        } catch (error) {
            console.error('Could not share day report:', error);
            UIManager.showToast(t('msg.common.could_not_open_whatsapp'));
            return false;
        }
    },

    /** The share text drawn black on white (the WhatsApp text as an image). */
    dayReportCanvas() {
        const lines = this.dayReportText().replace(/\*/g, '').split('\n');
        const width = 576;
        const pad = 20;
        const lineH = 30;
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        ctx.font = '20px sans-serif';
        const wrapped = [];
        lines.forEach(line => {
            if (!line) { wrapped.push(''); return; }
            let cur = '';
            line.split(' ').forEach(word => {
                const next = cur ? `${cur} ${word}` : word;
                if (ctx.measureText(next).width > width - pad * 2 && cur) {
                    wrapped.push(cur);
                    cur = `  ${word}`;
                } else {
                    cur = next;
                }
            });
            wrapped.push(cur);
        });
        canvas.width = width;
        canvas.height = pad * 2 + wrapped.length * lineH;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = '#000000';
        wrapped.forEach((line, i) => {
            ctx.font = i === 0 ? 'bold 22px sans-serif' : '20px sans-serif';
            ctx.fillText(line, pad, pad + (i + 1) * lineH - 8);
        });
        return canvas;
    },

    /** Day report as an image: the phone's share sheet, else a download (no receipt print: a day report is shared). */
    async shareDayReportImage() {
        try {
            const canvas = this.dayReportCanvas();
            const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
            if (!blob) throw new Error('no image');
            return await Exporter.saveBlob(blob, `day_report_${todayKey().replace(/-/g, '')}.png`, { title: t('ui.anom.day_report') });
        } catch (error) {
            console.error('Day report image failed:', error);
            UIManager.showToast(t('msg.anomalies.could_not_make_report_image'));
            return false;
        }
    },

    // ---------- shared row + review ----------

    rowHtml(a, { compact = false } = {}) {
        const label = typeLabel(a.type);
        const status = a.status || 'open';
        const when = Number.isFinite(Number(a.at)) && Number(a.at) > 0
            ? formatDate(Number(a.at), 'datetime')
            : formatDate(a.dayKey);
        const meta = [
            a.billNumber ? `#${esc(a.billNumber)}` : '',
            a.party ? esc(a.party) : '',
            a.item ? `${icon('box', 'i-sm')} ${esc(a.item)}` : '',
            a.user ? `${icon('user', 'i-sm')} ${esc(a.user)}` : '',
            a.amount ? moneyHtml(a.amount, anomalyAmountPreset(a)) : '',
            esc(when)
        ].filter(Boolean).join(' · ');
        const id = jsAttr(a.id);
        const canOpen = a.refKind === 'bill' || a.refKind === 'cash' || a.refKind === 'stock';
        const statusBadge = status === 'open' ? '' : `<span class="tag ${status === 'fixed' ? 'info' : 'pos'}">${loc(STATUS_LABELS[status] || STATUS_LABELS.open)}</span>`;
        // One tonal action; the rest in the ⋯ menu so the row never wraps on a phone (NEW-16)
        const primary = status === 'open'
            ? `<button type="button" class="btn btn-sm btn-tonal" data-onclick="anomalies.review('${id}', 'ok')">${icon('check', 'i-sm')} ${esc(t('ui.anom.btn_ok'))}</button>`
            : `<button type="button" class="btn btn-sm btn-tonal" data-onclick="anomalies.review('${id}', 'open')">${icon('refresh', 'i-sm')} ${esc(t('ui.anom.btn_reopen'))}</button>`;
        const more = [
            canOpen ? `<button type="button" class="btn btn-sm btn-ghost" data-onclick="anomalies.openRef('${id}')">${icon('chevR', 'i-sm')} ${esc(t('ui.anom.btn_open'))}</button>` : '',
            a.refKind === 'bill' && RATE_FIX_TYPES.has(a.type) ? `<button type="button" class="btn btn-sm btn-ghost" data-onclick="anomalies.correctRate('${id}')">${icon('tag', 'i-sm')} ${esc(t('ui.anom.btn_correct_rate'))}</button>` : '',
            status === 'open' ? `<button type="button" class="btn btn-sm btn-ghost" data-onclick="anomalies.review('${id}', 'fixed')">${icon('clipCheck', 'i-sm')} ${esc(t('ui.anom.btn_fixed'))}</button>` : ''
        ].filter(Boolean).join('');
        return `
            <div class="row anom-row sev-${esc(a.severity)}${compact ? ' compact' : ''}">
                <div class="row-main anom-row-body"${canOpen ? ` data-onclick="anomalies.openRef('${id}')" role="button" tabindex="0"` : ''}>
                    <div class="anom-row-head"><span class="anom-dot dot-${esc(a.severity)}"></span>${loc(label)} ${statusBadge}</div>
                    <div class="anom-why">${loc(anomalyText(a))}</div>
                    <div class="anom-meta">${meta}</div>
                    ${a.note ? `<div class="anom-note">${icon('file', 'i-sm')} ${esc(a.note)}${a.reviewedByName ? ` — ${esc(a.reviewedByName)}` : ''}</div>` : ''}
                </div>
                <div class="anom-actions">
                    ${primary}
                    ${more ? `<details class="menu anom-overflow">
                        <summary class="btn btn-sm btn-ghost btn-icon" aria-label="${esc(t('ui.anom.more_actions'))}">${icon('dots', 'i-sm')}</summary>
                        <div class="panel menu-list anom-overflow-menu">${more}</div>
                    </details>` : ''}
                </div>
            </div>`;
    },

    findAnomaly(id) {
        return this.reportList.find(a => a.id === id) || this.page.docs.find(a => a.id === id) || null;
    },

    /** Tap → open the bill (or the cash / stock screen). */
    openRef(id) {
        const a = this.findAnomaly(id);
        if (!a) return undefined;
        if (a.refKind === 'bill') {
            const list = a.billType === 'purchase' ? AppState.purchaseHistory
                : a.billType === 'retail' ? AppState.retailSalesHistory : AppState.salesHistory;
            const voided = loadedVoided()[a.billType] || [];
            if (![...(list || []), ...voided].some(b => String(b.id) === String(a.refId))) {
                UIManager.showToast(t('msg.anomalies.bill_not_loaded_older_or'));
                return undefined;
            }
            return window.app?.history?.viewBill(`id:${a.refId}`, a.billType);
        } else if (a.refKind === 'cash') {
            window.app?.nav?.showTab('day');
            setTimeout(() => window.app?.day?.showSubTab('cash'), 150);
        } else if (a.refKind === 'stock') {
            window.app?.nav?.showTab('stock');
        }
        return undefined;
    },

    /**
     * "Correct rate on this bill" (U-01): the bill opens in its form to edit, within the
     * usual edit window (Edit's own checks); nothing is changed until it is saved.
     */
    async correctRate(id) {
        const a = this.findAnomaly(id);
        if (!a || a.refKind !== 'bill') return;
        await this.openRef(id);
        if (String(window.currentBillId) === String(a.refId)) window.app?.history?.editCurrentBill?.();
    },

    /** Mark OK / Fixed (with an optional note) or reopen. Owner/manager only. */
    async review(id, status) {
        if (!canSee()) return false;
        const a = this.findAnomaly(id);
        if (!a) return false;
        let note = a.note || '';
        if (status !== 'open') {
            const html = `
                <div class="anom-review">
                    <strong>${loc(typeLabel(a.type))}</strong>
                    <p class="tone-muted">${loc(anomalyText(a))}</p>
                    <div class="field">
                        <label for="anomalyReviewNote">${esc(t('ui.anom.note_optional'))}</label>
                        <textarea id="anomalyReviewNote" class="input" rows="2" maxlength="300">${esc(note)}</textarea>
                    </div>
                </div>`;
            const title = t(status === 'ok' ? 'msg.anomalies.mark_ok' : 'msg.anomalies.mark_fixed');
            const ok = await UIManager.showModalWithHtml(html, title, true, { confirmLabel: title });
            if (!ok) return false;
            note = (document.getElementById('anomalyReviewNote')?.value || '').trim().slice(0, 300);
        }
        const review = {
            status,
            note,
            reviewedBy: status === 'open' ? null : (AppState.currentUser?.uid || null),
            reviewedByName: status === 'open' ? null : (AppState.userName || null),
            reviewedAt: status === 'open' ? null : Date.now()
        };
        const data = { ...review };
        // Not stored yet (found live, e.g. offline scan): write the full record
        if (!a.detectedAt) {
            DETECTION_FIELDS.forEach(k => { if (a[k] !== undefined) data[k] = a[k]; });
            data.detectedAt = Date.now();
        }
        try {
            await FirebaseService.saveAnomalies([{ id: a.id, data }]);
        } catch (e) {
            console.error('Saving review failed:', e);
            UIManager.showToast(t('msg.anomalies.could_not_save', { value: friendlyError(e) }));
            return false;
        }
        const apply = (x) => (x.id === a.id ? { ...x, ...data } : x);
        this.reportList = this.reportList.map(apply);
        if (this.stored) {
            const has = this.stored.docs.some(d => d.id === a.id);
            this.stored.docs = has ? this.stored.docs.map(apply) : [...this.stored.docs, { ...a, ...data }];
        }
        this.page.docs = this.page.docs.map(apply);
        this.drawDayReport();
        if (document.getElementById('anomalyList')) this.renderPage();
        UIManager.showToast(status === 'open' ? t('msg.anomalies.reopened') : t('msg.anomalies.saved'));
        return true;
    },

    // ---------- Anomalies page ----------

    openPage() {
        window.app?.nav?.showTab('anomalies');
    },

    async init() {
        const root = document.getElementById('anomalies');
        if (!root) return;
        const denied = document.getElementById('anomalyDenied');
        const body = document.getElementById('anomalyBody');
        if (denied) denied.hidden = canSee();
        if (body) body.hidden = !canSee();
        if (!canSee()) return;
        this.fillTypeOptions();
        this.syncFilterInputs();
        const loading = this.loadPage(true);
        // Record today's/yesterday's anomalies (at most every 2 minutes) and fold them into the list
        if (!this.stored || Date.now() - this.stored.at > STORED_TTL_MS) {
            this.refreshDayReport()
                .then(() => {
                    const range = this.page.range;
                    if (!range) return;
                    this.page.docs = mergeVisible(this.reportList.filter(a => a.dayKey >= range.from && a.dayKey <= range.to), this.page.docs);
                    this.renderPage();
                })
                .catch(e => console.warn('Anomaly refresh failed:', e));
        }
        await loading;
    },

    fillTypeOptions(force = false) {
        const sel = document.getElementById('anomalyFilterType');
        if (!sel || (sel.dataset.filled && !force)) return;
        const cur = sel.value;
        sel.dataset.filled = '1';
        // Types in a few plain groups (U-74)
        const types = Object.entries(ANOMALY_TYPES);
        sel.innerHTML = `<option value="all">${esc(t('ui.anom.all_types'))}</option>` + TYPE_GROUPS.map(g => {
            const inGroup = types.filter(([id]) => typeGroup(id) === g);
            return inGroup.length ? `<optgroup label="${esc(t(`ui.anom.group_${g}`))}">${inGroup.map(([id, label]) => `<option value="${esc(id)}">${loc(label)}</option>`).join('')}</optgroup>` : '';
        }).join('');
        if (cur) sel.value = cur;
    },

    /** Language switched: redraw the page and its type list in the new language. */
    refreshForLanguage() {
        if (document.getElementById('anomalyDenied')?.hidden === false) return;
        this.fillTypeOptions(true);
        this.renderPage();
    },

    syncFilterInputs() {
        const f = this.page.filters;
        const set = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
        set('anomalyFilterPreset', f.preset);
        set('anomalyFilterType', f.type);
        set('anomalyFilterSeverity', f.severity);
        set('anomalyFilterStatus', f.status);
        set('anomalyFilterItem', f.item);
    },

    readFilterInputs() {
        const get = (id, d) => document.getElementById(id)?.value ?? d;
        const f = this.page.filters;
        return {
            preset: get('anomalyFilterPreset', f.preset),
            type: get('anomalyFilterType', f.type),
            severity: get('anomalyFilterSeverity', f.severity),
            status: get('anomalyFilterStatus', f.status),
            user: get('anomalyFilterUser', f.user),
            item: String(get('anomalyFilterItem', f.item) || '').trim()
        };
    },

    /** The one "Filters" chip over the folded filters (U-74): the date choice and how many others are set. */
    renderFilterChip() {
        const chip = document.getElementById('anomalyFilterChipText');
        if (!chip) return;
        const f = this.page.filters;
        const changed = ['type', 'severity', 'user'].filter(k => f[k] !== 'all').length + (f.status !== 'open' ? 1 : 0) + (f.item ? 1 : 0);
        const sel = /** @type {?HTMLSelectElement} */ (document.getElementById('anomalyFilterPreset'));
        const preset = sel?.selectedOptions?.[0]?.textContent || '';
        chip.textContent = t(changed ? 'ui.anom.filters_n' : 'ui.anom.filters', { period: preset, n: changed });
    },
    /** Any filter changed: reload from Firestore only when the date range changed. */
    applyFilters() {
        const next = this.readFilterInputs();
        const rangeChanged = next.preset !== this.page.filters.preset;
        this.page.filters = next;
        if (rangeChanged) this.loadPage(true).catch(e => console.error('Loading anomalies failed:', e));
        else this.renderPage();
    },

    /**
     * Load (or extend) the stored records for the selected range, newest day
     * first, PAGE_SIZE per read. Live detections of the last two days are
     * merged in so a record not yet synced still shows.
     */
    async loadPage(reset = false) {
        if (!reset && this.page.loading) return;
        // The newest request wins: a slower, older range must not overwrite it
        const seq = ++this.page.seq;
        const range = presetRange(this.page.filters.preset, todayKey());
        if (reset) {
            this.page.docs = [];
            this.page.last = null;
            this.page.more = false;
        }
        this.page.range = range;
        this.page.loading = true;
        this.renderPage();
        try {
            const res = await FirebaseService.loadAnomalies(range.from, range.to, { limit: PAGE_SIZE, after: reset ? null : this.page.last });
            if (seq !== this.page.seq) return;
            const live = this.reportList.filter(a => a.dayKey >= range.from && a.dayKey <= range.to);
            this.page.docs = mergeVisible(live, [...this.page.docs, ...res.docs]);
            this.page.last = res.last;
            this.page.more = res.more;
        } catch (e) {
            if (seq !== this.page.seq) return;
            console.error('Loading anomalies failed:', e);
            UIManager.showToast(t('msg.anomalies.could_not_load_anomalies'));
            if (reset) this.page.docs = this.reportList.filter(a => a.dayKey >= range.from && a.dayKey <= range.to);
        } finally {
            if (seq === this.page.seq) {
                this.page.loading = false;
                this.renderPage();
            }
        }
    },

    loadMore() {
        if (this.page.more) this.loadPage(false).catch(e => console.error('Loading anomalies failed:', e));
    },

    showView(view) {
        this.page.view = view === 'patterns' ? 'patterns' : 'list';
        [['anomalyTabList', 'list'], ['anomalyTabPatterns', 'patterns']].forEach(([id, view]) => {
            const tab = document.getElementById(id);
            if (!tab) return;
            tab.classList.toggle('active', this.page.view === view);
            tab.setAttribute('aria-selected', String(this.page.view === view));
        });
        const list = document.getElementById('anomalyListView');
        const pat = document.getElementById('anomalyPatternView');
        if (list) list.hidden = this.page.view !== 'list';
        if (pat) pat.hidden = this.page.view !== 'patterns';
        this.renderPage();
    },

    filtered() {
        const f = this.page.filters;
        const range = this.page.range || presetRange(f.preset, todayKey());
        // A voided bill's checks are not findings any more (U-28)
        return withoutVoidedBillChecks(filterAnomalies(this.page.docs, { ...range, type: f.type, severity: f.severity, status: f.status, user: f.user, item: f.item }), loadedVoided());
    },

    renderPage() {
        const listEl = document.getElementById('anomalyList');
        if (!listEl) return;
        // User options come from what is loaded for the range
        const userSel = document.getElementById('anomalyFilterUser');
        if (userSel) {
            const users = [...new Set(this.page.docs.map(a => String(a.user || a.userId || '').trim()).filter(Boolean))].sort();
            const cur = this.page.filters.user;
            userSel.innerHTML = `<option value="all">${esc(t('ui.anom.all_users'))}</option>` + users.map(u => `<option value="${esc(u)}">${esc(u)}</option>`).join('');
            userSel.value = users.includes(cur) ? cur : 'all';
        }
        this.renderFilterChip();
        const list = this.filtered();
        const s = summarizeAnomalies(list);
        const summary = document.getElementById('anomalySummary');
        if (summary) {
            const range = this.page.range;
            summary.innerHTML = this.page.loading && !list.length
                ? esc(t('ui.anom.loading'))
                : `${esc(t('ui.anom.shown', { n: s.total }))}${range ? ` · ${esc(formatDate(range.from))} – ${esc(formatDate(range.to))}` : ''} · `
                + SEVERITIES.map(sev => `<span class="${esc(SEV_TONES[sev])}">${loc(SEVERITY_LABELS[sev])} ${esc(s.bySeverity[sev])}</span>`).join(' · ');
        }
        if (this.page.view === 'list') {
            listEl.innerHTML = this.page.loading && !list.length
                ? skeleton({ label: t('ui.anom.loading'), panel: false })
                : list.length ? list.map(a => this.rowHtml(a)).join('') : emptyState({ icon: 'search', title: t('ui.anom.none_for_filters') });
        } else {
            this.renderPatterns(list);
        }
        const more = document.getElementById('anomalyMore');
        if (more) more.hidden = !(this.page.more && !this.page.loading);
    },

    renderPatterns(list) {
        const p = anomalyPatterns(list);
        const colorOf = (type) => TYPE_COLORS[Math.max(0, p.types.indexOf(type)) % TYPE_COLORS.length];

        this.drawTrend(p, colorOf);
        const legend = document.getElementById('anomalyTrendLegend');
        if (legend) {
            legend.innerHTML = p.types.map(ty => `<span class="anom-legend-item"><i style="--c:${colorOf(ty)}"></i>${loc(typeLabel(ty))}</span>`).join('');
        }

        const heat = document.getElementById('anomalyHeat');
        if (heat) {
            if (!p.heat.items.length) {
                heat.innerHTML = emptyState({ icon: 'box', title: t('ui.anom.no_item_data') });
            } else {
                const max = Math.max(1, ...p.heat.items.flatMap(i => p.heat.types.map(ty => p.heat.cells[i][ty] || 0)));
                heat.innerHTML = `<div class="anom-scroll" role="region" tabindex="0" aria-label="${esc(t('ui.anom.h_item_type'))}"><table class="table anom-heat"><thead><tr><th>${esc(t('ui.anom.th_item'))}</th>${p.heat.types.map(ty => `<th title="${loc(typeLabel(ty))}">${loc(typeLabel(ty))}</th>`).join('')}</tr></thead><tbody>${p.heat.items.map(i => `<tr><td>${esc(i)}</td>${p.heat.types.map(ty => {
                    const n = p.heat.cells[i][ty] || 0;
                    return `<td${n / max > 0.5 ? ' class="hot"' : ''} style="--a:${n ? (0.15 + 0.75 * n / max).toFixed(2) : 0}">${esc(n || '')}</td>`;
                }).join('')}</tr>`).join('')}</tbody></table></div>`;
            }
        }

        const users = document.getElementById('anomalyByUser');
        if (users) {
            users.innerHTML = p.byUser.length
                ? `<div class="anom-scroll" role="region" tabindex="0" aria-label="${esc(t('ui.anom.h_by_user'))}"><table class="table anom-table"><thead><tr><th>${esc(t('ui.anom.th_user'))}</th><th>${esc(t('ui.anom.th_total'))}</th><th>${esc(t('ui.anom.th_high'))}</th><th>${esc(t('ui.anom.th_most_common'))}</th></tr></thead><tbody>${p.byUser.map(u => {
                    const top = Object.entries(u.byType).sort((a, b) => b[1] - a[1])[0];
                    return `<tr><td>${esc(u.name)}</td><td>${esc(u.count)}</td><td>${esc(u.high)}</td><td>${top ? `${loc(typeLabel(top[0]))} (${esc(top[1])})` : ''}</td></tr>`;
                }).join('')}</tbody></table></div>`
                : emptyState({ icon: 'user', title: t('ui.anom.no_user_data') });
        }

        const hours = document.getElementById('anomalyByHour');
        if (hours) {
            const max = Math.max(1, ...p.byHour);
            hours.innerHTML = `<div class="anom-hours">${p.byHour.map((n, h) => `<div class="anom-hour" title="${esc(`${h}:00 — ${n}`)}"><div class="bar" style="--h:${Math.round(100 * n / max)}%"></div><span>${esc(h % 3 === 0 ? h : '')}</span></div>`).join('')}</div>`;
        }

        const rep = document.getElementById('anomalyRepeat');
        if (rep) {
            const block = (title, rows) => `<div class="anom-repeat-block"><h4>${title}</h4>${rows.length
                ? `<ul>${rows.map(r => `<li><strong>${esc(r.name)}</strong> — ${esc(t(r.days === 1 ? 'ui.anom.repeat_times_one_day' : 'ui.anom.repeat_times', { count: r.count, days: r.days }))} <span class="tone-muted">(${r.types.map(ty => loc(typeLabel(ty))).join(', ')})</span></li>`).join('')}</ul>`
                : `<div class="tone-muted">${esc(t('ui.anom.none'))}</div>`}</div>`;
            rep.innerHTML = block(esc(t('ui.anom.repeat_items')), p.repeat.items) + block(esc(t('ui.anom.repeat_users')), p.repeat.users) + block(esc(t('ui.anom.repeat_parties')), p.repeat.parties);
        }
    },

    /** Stacked bars per day by type (same canvas approach as Reports). */
    drawTrend(p, colorOf) {
        const canvas = document.getElementById('anomalyTrendChart');
        if (!canvas || !canvas.getContext) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        const container = canvas.parentElement;
        canvas.width = Math.max(280, container?.offsetWidth || 600);
        canvas.height = 220;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        const range = this.page.range;
        const days = [];
        if (range) {
            for (let k = range.from; k <= range.to && days.length < 120; k = addDaysToKey(k, 1)) days.push(k);
        }
        const byDay = new Map(p.days.map(d => [d.dayKey, d]));
        // Axis text in the theme's muted ink (.anom-chart canvas sets it as the canvas colour)
        const ink = getComputedStyle(canvas).color;
        if (!days.length || !p.days.length) {
            ctx.fillStyle = ink;
            ctx.font = '14px sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText(t('ui.anom.no_data'), canvas.width / 2, canvas.height / 2);
            return;
        }
        const max = chartScaleMax(days.map(d => byDay.get(d)?.total || 0));
        const left = 30;
        const bottom = 30;
        const chartH = canvas.height - bottom - 10;
        const slot = (canvas.width - left - 10) / days.length;
        const barW = Math.max(2, slot * 0.7);
        ctx.fillStyle = ink;
        ctx.font = '11px sans-serif';
        ctx.textAlign = 'right';
        ctx.fillText(String(max), left - 4, 16);
        ctx.fillText('0', left - 4, canvas.height - bottom);
        days.forEach((d, i) => {
            const x = left + i * slot + (slot - barW) / 2;
            let y = canvas.height - bottom;
            const day = byDay.get(d);
            if (day) {
                p.types.forEach(t => {
                    const n = day.byType[t] || 0;
                    if (!n) return;
                    const h = (n / max) * chartH;
                    ctx.fillStyle = colorOf(t);
                    ctx.fillRect(x, y - h, barW, h);
                    y -= h;
                });
            }
            const every = Math.ceil(days.length / 10);
            if (i % every === 0) {
                ctx.fillStyle = ink;
                ctx.textAlign = 'center';
                ctx.fillText(d.slice(8, 10) + '/' + d.slice(5, 7), x + barW / 2, canvas.height - 12);
            }
        });
    }
};
