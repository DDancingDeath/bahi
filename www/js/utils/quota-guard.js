// @ts-check
/**
 * @fileoverview Firestore quota guards (#194): detects "daily free limit
 * reached" (resource-exhausted) errors, keeps today's data-limit alert on this
 * phone for the bell (D-071: no banner on the pages), and keeps an estimated
 * per-session document-read counter for Diagnostics. Pure parts are exported for tests; firebase/firestore-meter.js
 * feeds them from the SDK.
 * @module utils/quota-guard
 */

/** Warn once when a single app session has read more documents than this. */
export const HEAVY_SESSION_READS = 3000;

/**
 * Past this many reads in one session (a fifth of the shared 50,000/day), the
 * optional background reads stop for the rest of the session (#159).
 */
export const SESSION_READ_CAP = 10000;

const QUOTA_TEXT_PATTERN = /resource[-_ ]exhausted|quota exceeded/i;

/**
 * Whether an error (or logged message) means Firestore refused the request
 * because the project's quota is used up.
 * @param {*} err FirestoreError, Error, string or anything logged
 * @returns {boolean}
 */
export function isQuotaExhaustedError(err) {
    if (err === null || err === undefined) return false;
    if (typeof err === 'string') return QUOTA_TEXT_PATTERN.test(err);
    if (typeof err !== 'object') return false;
    const code = err.code;
    if (code === 'resource-exhausted' || code === 'RESOURCE_EXHAUSTED' || code === 8) return true;
    if (err.status === 429 || err.status === 'RESOURCE_EXHAUSTED') return true;
    return QUOTA_TEXT_PATTERN.test(String(err.message || ''));
}

/** localStorage key of today's data-limit alert (one per day, shown in the bell). */
export const QUOTA_ALERT_KEY = 'aadhat.quotaAlert';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Local calendar day (YYYY-MM-DD) of a time.
 * @param {number} ms
 */
function localDay(ms) {
    const d = new Date(ms);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * When Firestore's daily free quota next resets after `at`: midnight Pacific time
 * (13:30 IST in winter, 12:30 IST in summer); 08:00 UTC without time-zone data.
 * @param {number} at
 * @returns {number}
 */
export function quotaResetAfter(at) {
    /** @param {number} ms @returns {?Record<string, string>} Pacific wall-clock parts */
    const pacific = (ms) => {
        try {
            const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
                timeZone: 'America/Los_Angeles', hourCycle: 'h23',
                year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric'
            }).formatToParts(new Date(ms)).map(x => [x.type, x.value]));
            return p.year ? p : null;
        } catch (_) { return null; }
    };
    const p = pacific(at);
    if (!p) {
        const d = new Date(at);
        const reset = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 8);
        return reset > at ? reset : reset + DAY_MS;
    }
    const y = Number(p.year), m = Number(p.month) - 1, d = Number(p.day);
    const offset = Date.UTC(y, m, d, Number(p.hour) % 24, Number(p.minute)) - Math.floor(at / 60000) * 60000;
    const reset = Date.UTC(y, m, d + 1) - offset;
    // The offset changes at 02:00 on a daylight-saving day: move to that midnight's own offset
    const r = pacific(reset);
    const mins = r ? (Number(r.hour) % 24) * 60 + Number(r.minute) : 0;
    return reset - (mins >= 12 * 60 ? mins - 24 * 60 : mins) * 60000;
}

/**
 * When an alert raised at `at` clears: the quota reset or the end of the local day, whichever is first.
 * @param {number} at
 * @returns {number}
 */
export function quotaAlertUntil(at) {
    const d = new Date(at);
    return Math.min(quotaResetAfter(at), new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime());
}

/**
 * Today's data-limit alert on this phone, or null when there is none or it has cleared.
 * @param {?Storage} store
 * @param {number} [now]
 * @returns {?{day: string, at: number, until: number}}
 */
export function activeQuotaAlert(store, now = Date.now()) {
    try {
        const a = JSON.parse(store?.getItem(QUOTA_ALERT_KEY) || 'null');
        const at = Number(a?.at), until = Number(a?.until);
        if (typeof a?.day === 'string' && at <= now + DAY_MS && now < until && until - at <= DAY_MS) return { day: a.day, at, until };
    } catch (_) { /* unreadable: no alert */ }
    return null;
}

/**
 * Keeps the alert for a quota error at `now`; an alert still showing is kept as it is.
 * @param {?Storage} store
 * @param {number} [now]
 * @returns {{alert: {day: string, at: number, until: number}, added: boolean}}
 */
export function recordQuotaAlert(store, now = Date.now()) {
    const active = activeQuotaAlert(store, now);
    if (active) return { alert: active, added: false };
    const alert = { day: localDay(now), at: now, until: quotaAlertUntil(now) };
    try { store?.setItem(QUOTA_ALERT_KEY, JSON.stringify(alert)); } catch (_) { /* private mode: kept in memory */ }
    return { alert, added: true };
}

/**
 * Per-session estimate of billed document reads, grouped by source label.
 * @param {{now?: () => number, threshold?: number, onHeavy?: ?((total: number, top: Array<{source: string, reads: number}>) => void)}} [opts]
 */
export function createReadCounter({ now = () => Date.now(), threshold = HEAVY_SESSION_READS, onHeavy = null } = {}) {
    const bySource = new Map();
    let total = 0;
    let warned = false;
    const since = now();
    return {
        /**
         * @param {string} source
         * @param {number} n
         */
        add(source, n) {
            if (!(n > 0)) return;
            total += n;
            bySource.set(source, (bySource.get(source) || 0) + n);
            if (!warned && total > threshold) {
                warned = true;
                if (onHeavy) {
                    try { onHeavy(total, this.top(5)); } catch (_) { /* never break a read */ }
                }
            }
        },
        top(n = 5) {
            return [...bySource.entries()]
                .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
                .slice(0, n)
                .map(([source, reads]) => ({ source, reads }));
        },
        get total() { return total; },
        get since() { return since; },
        get warned() { return warned; }
    };
}

/**
 * Billed reads of a one-shot query result (an empty server result still costs 1).
 * @param {*} snap
 * @returns {number}
 */
export function readsForQueryGet(snap) {
    if (!snap || snap.metadata?.fromCache) return 0;
    return Math.max(1, snap.size || 0);
}

/**
 * Billed reads of a one-shot document read.
 * @param {*} snap
 * @returns {number}
 */
export function readsForDocGet(snap) {
    if (!snap || snap.metadata?.fromCache) return 0;
    return 1;
}

/**
 * Billed reads of one query-listener snapshot. `state.synced` remembers that
 * the listener already received its initial server result: before that the
 * whole result is charged, after it only added/modified documents.
 * Snapshots from the offline cache and this device's own pending writes are free.
 * @param {*} snap
 * @param {{synced?: boolean}} state
 * @returns {number}
 */
export function readsForQuerySnapshot(snap, state) {
    if (!snap || snap.metadata?.fromCache) return 0;
    if (!state.synced) {
        state.synced = true;
        return Math.max(1, snap.size || 0);
    }
    let changes = [];
    try { changes = typeof snap.docChanges === 'function' ? snap.docChanges() : []; } catch (_) { changes = []; }
    return changes.filter((/** @type {*} */ c) => c.type !== 'removed' && !c.doc?.metadata?.hasPendingWrites).length;
}

/**
 * Billed reads of one document-listener snapshot.
 * @param {*} snap
 * @param {{synced?: boolean}} state
 * @returns {number}
 */
export function readsForDocSnapshot(snap, state) {
    if (!snap || snap.metadata?.fromCache) return 0;
    if (state.synced && snap.metadata?.hasPendingWrites) return 0;
    state.synced = true;
    return 1;
}

/**
 * Session-wide guard state: read counter + quota events. One per page load.
 * @param {{alertStore?: ?Storage, now?: () => number, log?: {warn: Function}, onQuota?: Function, onAlert?: Function, onHeavy?: Function, cap?: number, threshold?: number}} [env]
 */
export function createQuotaGuard(env = {}) {
    const alertStore = env.alertStore !== undefined ? env.alertStore : (typeof localStorage !== 'undefined' ? localStorage : null);
    const now = env.now || (() => Date.now());
    const log = env.log || console;
    const quota = { count: 0, firstAt: 0, lastAt: 0, lastSource: '' };
    const cap = env.cap || SESSION_READ_CAP;
    /** @type {?{day: string, at: number, until: number}} */
    let alert = null;
    let backgroundPaused = false;
    let capNoted = false;

    const reads = createReadCounter({
        threshold: env.threshold || HEAVY_SESSION_READS,
        onHeavy: (total, top) => {
            log.warn(`[Aadhat] This session has read about ${total} documents (free limit is 50,000/day for everyone). Top: ` +
                top.map(t => `${t.source}=${t.reads}`).join(', '));
            if (env.onHeavy) env.onHeavy(total, top);
        }
    });

    return {
        reads,
        /** Records a quota error; the first one while no alert shows adds today's bell alert. */
        noteQuotaExhausted(source = 'unknown') {
            const t = now();
            quota.count++;
            quota.lastAt = t;
            quota.lastSource = String(source).slice(0, 80);
            if (quota.count === 1) {
                quota.firstAt = t;
                log.warn(`[Aadhat] Firestore daily free limit reached (first seen: ${quota.lastSource}). Writes stay queued on this device.`);
                if (env.onQuota) {
                    try { env.onQuota(quota.lastSource); } catch (_) { /* logging must never throw */ }
                }
            }
            if (!alert || t >= alert.until) {
                const rec = recordQuotaAlert(alertStore, t);
                alert = rec.alert;
                if (rec.added && env.onAlert) {
                    try { env.onAlert(alert); } catch (_) { /* never break a read */ }
                }
            }
        },
        /**
         * Today's data-limit alert (this session's, or one kept earlier today), null once cleared.
         * @param {number} [at]
         */
        alert(at = now()) {
            if (alert && at < alert.until) return { ...alert };
            return activeQuotaAlert(alertStore, at);
        },
        /**
         * Whether optional background reads (scans, roll-forwards) may run now:
         * not while the owner's kill switch is on (settings/app.pauseBackgroundReads),
         * after a quota error, or once this session read SESSION_READ_CAP documents.
         * @returns {boolean}
         */
        backgroundAllowed() {
            if (reads.total >= cap && !capNoted) {
                capNoted = true;
                log.warn(`[Aadhat] This session has read about ${reads.total} documents; background reads stop until the app is opened again.`);
            }
            return !backgroundPaused && quota.count === 0 && reads.total < cap;
        },
        /**
         * settings/app.pauseBackgroundReads (set by the owner in the Firebase console).
         * @param {*} value
         */
        setBackgroundPaused(value) {
            backgroundPaused = value === true;
        },
        status() {
            return {
                reads: reads.total,
                since: reads.since,
                top: reads.top(5),
                heavy: reads.warned,
                quota: { ...quota },
                backgroundPaused,
                overCap: reads.total >= cap
            };
        }
    };
}
