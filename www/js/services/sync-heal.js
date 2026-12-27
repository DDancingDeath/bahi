/**
 * @fileoverview Gets changes that wait to be sent moving again without closing the app (D-134).
 *
 * The shop's billing phone (Android app) sometimes stopped sending for hours while it had the
 * internet: the pill kept "N not sent" (or "Offline"), other phones never saw the bills, and only
 * closing and opening the app sent them. This watches for that, at no read cost: while changes
 * wait, the phone is online and nothing reached the server for a while, it
 *   1. reads navigator.onLine again (a missed 'online' event left "Offline" on the pill),
 *   2. refreshes the sign-in token (every send needs one; an expired token that can't be refreshed
 *      stops everything) and turns Firestore's network off and on (new connections at once),
 *   3. still stuck after that: the pill says so, the sync sheet offers Reconnect (the app starts
 *      again, like closing and opening it: the waiting changes are kept on the phone and sent after
 *      it), and on the next return to the app it does that by itself when no bill is being entered
 *      (at most once in AUTO_RESTART_GAP_MS, and never without Firestore's offline storage). The SDK
 *      failing inside (its queue refuses everything) restarts it at once under the same conditions.
 * Not while today's data limit is reached (D-071): the server refuses on purpose until the reset.
 * Checks run on resume, on 'online', when the page is shown again and every TICK_MS while changes
 * wait; one at a time (never two network restarts at once). Every step is counted for Diagnostics
 * (counts and codes only) and the outcome is reported once through `log` (Diagnostics › Errors).
 * @module services/sync-heal
 */

import { safeSetItem } from '../utils/storage-full.js';
import { isSdkFailure } from '../firebase/core/network.js';

/** Stuck this long (online, changes waiting, none sent) before the first repair. */
export const SOFT_AFTER_MS = 30000;
/** Least time between two repairs; doubles after each one that didn't help, up to SOFT_GAP_MAX_MS. */
export const SOFT_GAP_MS = 60000;
export const SOFT_GAP_MAX_MS = 5 * 60000;
/** Still stuck this long, after RELOAD_AFTER_TRIES repairs: only a restart of the app helps. */
export const RELOAD_AFTER_MS = 3 * 60000;
export const RELOAD_AFTER_TRIES = 2;
/** How often a check runs while changes wait and the page is on screen. */
export const TICK_MS = 10000;
/** Events closer together than this make one check. */
export const EVENT_DEBOUNCE_MS = 2000;
/** Coming back to the app or the internet coming back repairs at once (stuck long enough), at most this often. */
export const EVENT_REPAIR_GAP_MS = 15000;
/** Longest wait for a token refresh. */
export const TOKEN_TIMEOUT_MS = 15000;
/** localStorage: counts and the last steps (Diagnostics), and a restart made by Reconnect. */
export const HEAL_STATS_KEY = 'happa.syncHeal';
export const HEAL_RELOAD_KEY = 'happa.syncHealReload';
/** When the app last started again by itself (ms): at most once per AUTO_RESTART_GAP_MS (Reconnect is not held back). */
export const HEAL_RESTARTED_AT_KEY = 'happa.syncHealRestartedAt';
export const AUTO_RESTART_GAP_MS = 2 * 3600e3;
const LAST_MAX = 12;

/**
 * The repair to do now, from the state (pure).
 * @param {{now: number, stuckSince: ?number, tries: number, lastTryAt: number, gapMs: number, sdkFailed: boolean, event?: boolean}} s
 *   event: the app came back to the front or the internet came back (the gap is EVENT_REPAIR_GAP_MS)
 * @returns {'none'|'repair'|'restart'}
 */
export function nextStep({ now, stuckSince, tries, lastTryAt, gapMs, sdkFailed, event = false }) {
    if (stuckSince === null || stuckSince === undefined) return 'none';
    const stuckFor = now - stuckSince;
    if (sdkFailed || (tries >= RELOAD_AFTER_TRIES && stuckFor >= RELOAD_AFTER_MS)) return 'restart';
    if (stuckFor >= SOFT_AFTER_MS && now - lastTryAt >= (event ? Math.min(gapMs, EVENT_REPAIR_GAP_MS) : gapMs)) return 'repair';
    return 'none';
}

/** Short code of an error (or 'ok'). */
const codeOf = (e) => String(e?.code || e?.name || 'error').slice(0, 40);

/**
 * The counts kept on this phone (Diagnostics › Status).
 * @param {?Storage} store
 * @param {number} [at] `since` when nothing is kept yet
 * @returns {{since: number, counts: Object<string, number>, last: Array<Object>}}
 */
export function readHealStats(store, at = Date.now()) {
    try {
        const raw = JSON.parse(store?.getItem(HEAL_STATS_KEY) || 'null');
        if (raw && typeof raw === 'object' && raw.counts && typeof raw.counts === 'object') {
            return { since: Number(raw.since) || at, counts: raw.counts, last: Array.isArray(raw.last) ? raw.last : [] };
        }
    } catch (_) { /* unreadable: start again */ }
    return { since: at, counts: {}, last: [] };
}

const withTimeout = (promise, ms, code, timers) => {
    let timer;
    return Promise.race([
        promise,
        new Promise((_, reject) => { timer = timers.set(() => reject(Object.assign(new Error(code), { code })), ms); })
    ]).finally(() => timers.clear(timer));
};

/**
 * @param {Object} deps
 * @param {function(): number} deps.pending changes waiting (SyncStatus.pendingCount)
 * @param {function(): ?number} deps.lastAckAt when a change last reached the server (SyncStatus.lastSyncAt)
 * @param {function(): boolean} deps.recheckOnline reads navigator.onLine again; returns online (SyncStatus.recheckOnline)
 * @param {function(boolean): void} deps.setStuck the pill's "can't reach server" (SyncStatus.setStuck)
 * @param {function(): Promise<*>} deps.refreshToken forced sign-in token refresh
 * @param {function(): Promise<string>} deps.restartNetwork firebase/core/network.js: 'ok' | 'sdk-failed' | code
 * @param {function(): boolean} deps.canRestart no bill being entered, no save running
 * @param {function(): boolean} [deps.keepsChanges] the waiting changes are in the phone's store (Firestore
 *   persistence on), so a restart keeps them; without it the app never restarts
 * @param {function(): boolean} [deps.quotaExhausted] today's data limit was reached: the server refuses on purpose
 *   until the reset, so nothing is repaired (D-071)
 * @param {function(): void} deps.restart starts the app again (location.reload)
 * @param {function(string, Object): void} [deps.log] one line to Diagnostics › Errors (counts only)
 * @param {function(): boolean} [deps.visible]
 * @param {Storage} [deps.store]
 * @param {function(): number} [deps.now]
 * @param {{set: Function, clear: Function}} [deps.timers]
 */
export function createSyncHeal(deps) {
    const now = deps.now || (() => Date.now());
    const timers = deps.timers || { set: (fn, ms) => setTimeout(fn, ms), clear: (id) => clearTimeout(id) };
    const visible = deps.visible || (() => true);
    const log = deps.log || (() => {});
    const store = deps.store || null;
    const quotaExhausted = deps.quotaExhausted || (() => false);
    const keepsChanges = deps.keepsChanges || (() => true);

    let stuckSince = null;
    let lastPending = 0;
    let lastAck = null;
    let tries = 0;
    let lastTryAt = 0;
    let gapMs = SOFT_GAP_MS;
    let sdkFailed = false;
    let running = null;
    let tick = null;
    let lastEventAt = 0;
    let eventTimer = null;
    let started = false;
    /** What the last repair found, for the report when sending resumes. */
    let lastRepair = null;

    const stats = readHealStats(store, now());
    const saveStats = () => {
        if (store) safeSetItem(HEAL_STATS_KEY, JSON.stringify(stats), store);
    };
    const count = (key, entry = null) => {
        stats.counts[key] = (stats.counts[key] || 0) + 1;
        if (entry) {
            stats.last.push({ at: now(), ...entry });
            if (stats.last.length > LAST_MAX) stats.last.splice(0, stats.last.length - LAST_MAX);
        }
        saveStats();
    };

    const resetStuck = () => {
        stuckSince = null;
        tries = 0;
        lastTryAt = 0;
        gapMs = SOFT_GAP_MS;
        lastRepair = null;
        deps.setStuck(false);
    };

    /** Sending resumed (or nothing waits any more) after a repair: one line says what helped. */
    const noteResumed = (cause) => {
        if (stuckSince === null) return;
        const stuckSec = Math.round((now() - stuckSince) / 1000);
        if (tries > 0) {
            count('resumed', { cause, action: 'resumed', result: lastRepair ? `after-${lastRepair.network}` : 'ok', stuckSec });
            log('Sync resumed after a repair', { stuckSec, repairs: tries, cause, token: lastRepair?.token, network: lastRepair?.network });
        }
    };

    const ensureTick = () => {
        if (tick !== null || !started) return;
        tick = timers.set(() => {
            tick = null;
            check('tick');
        }, TICK_MS);
    };

    async function repair(cause) {
        tries++;
        lastTryAt = now();
        let token = 'ok';
        try {
            await withTimeout(Promise.resolve().then(() => deps.refreshToken()), TOKEN_TIMEOUT_MS, 'token-timeout', timers);
        } catch (e) {
            token = codeOf(e);
        }
        let network;
        try {
            network = await deps.restartNetwork();
        } catch (e) {
            network = codeOf(e);
        }
        if (network === 'sdk-failed') sdkFailed = true;
        lastRepair = { token, network };
        const stuckSec = Math.round((now() - stuckSince) / 1000);
        count('repairs', { cause, action: 'repair', result: `token:${token} net:${network}`, stuckSec });
        count(`token.${token}`);
        count(`network.${network}`);
        if (tries === 1) log('Sync stuck: repairing the connection', { stuckSec, pending: deps.pending(), cause, token, network });
        gapMs = Math.min(gapMs * 2, SOFT_GAP_MAX_MS);
        deps.setStuck(true);
    }

    /** An automatic restart only once per AUTO_RESTART_GAP_MS: a phone with no real internet would restart on every return. */
    const autoRestartAllowed = () => {
        const last = Number(store?.getItem(HEAL_RESTARTED_AT_KEY)) || 0;
        return !last || now() - last >= AUTO_RESTART_GAP_MS;
    };

    /**
     * @param {string} cause
     * @param {boolean} [manual] Reconnect: not held back by the 2-hour limit
     * @returns {boolean} false when an automatic restart could not be recorded (it would not be held back: no restart)
     */
    function restartApp(cause, manual = false) {
        const stuckSec = stuckSince === null ? 0 : Math.round((now() - stuckSince) / 1000);
        const noted = store ? safeSetItem(HEAL_RESTARTED_AT_KEY, String(now()), store).ok : false;
        if (!noted && !manual) return false;
        count('restarts', { cause, action: 'restart', result: sdkFailed ? 'sdk-failed' : 'still-stuck', stuckSec });
        if (store) safeSetItem(HEAL_RELOAD_KEY, JSON.stringify({ at: now(), pending: deps.pending(), stuckSec, cause, sdkFailed }), store);
        deps.restart();
        return true;
    }

    /**
     * One check (never two at once).
     * @param {string} cause 'resume' | 'visible' | 'online' | 'tick' | 'reconnect' | ...
     * @returns {Promise<string>} what it did: 'idle' | 'offline' | 'moving' | 'waiting' | 'repair' | 'restart' | 'restart-later' | 'busy'
     */
    async function check(cause) {
        if (running) return 'busy';
        // Set before the body runs: what it calls may come back here synchronously (the pill's watchers)
        running = Promise.resolve('busy');
        running = (async () => {
            const online = deps.recheckOnline();
            const pending = deps.pending();
            const ack = deps.lastAckAt();
            if (pending === 0 && sdkFailed) {
                // Nothing waits, but nothing is heard either (the SDK refuses everything): restart
                const back = cause === 'resume' || cause === 'visible' || cause === 'sdk';
                if (back && keepsChanges() && deps.canRestart() && autoRestartAllowed()) {
                    if (restartApp(cause)) return 'restart';
                }
                return 'restart-later';
            }
            if (pending === 0) {
                noteResumed(cause);
                resetStuck();
                lastPending = 0;
                lastAck = ack;
                return 'idle';
            }
            if (!online || quotaExhausted()) {
                // Offline (or the daily limit, until its reset) is not stuck: the clock starts again after it
                stuckSince = null;
                deps.setStuck(false);
                lastPending = pending;
                return online ? 'quota' : 'offline';
            }
            ensureTick();
            const moved = (ack && ack !== lastAck) || pending < lastPending;
            lastPending = pending;
            lastAck = ack;
            if (moved || stuckSince === null) {
                if (moved) noteResumed(cause);
                if (moved) resetStuck();
                stuckSince = now();
                return moved ? 'moving' : 'waiting';
            }
            const userBack = cause === 'resume' || cause === 'visible' || cause === 'reconnect';
            const step = nextStep({ now: now(), stuckSince, tries, lastTryAt, gapMs, sdkFailed, event: userBack || cause === 'online' });
            if (step === 'restart') {
                deps.setStuck(true);
                // On return to the app; at once when the SDK failed inside (nothing works until a restart)
                if ((userBack || sdkFailed) && keepsChanges() && deps.canRestart() && autoRestartAllowed()) {
                    if (restartApp(cause)) return 'restart';
                }
                return 'restart-later';
            }
            if (step === 'repair') {
                await repair(cause);
                return 'repair';
            }
            return 'waiting';
        })();
        try {
            return await running;
        } finally {
            running = null;
            if (started && deps.pending() > 0 && visible()) ensureTick();
        }
    }

    /**
     * An error the app saw (unhandled rejection): the SDK failing inside means only a restart helps.
     * @param {*} error
     */
    function noteError(error) {
        if (!started || sdkFailed || !isSdkFailure(error)) return;
        sdkFailed = true;
        count('sdkFailures', { cause: 'error', action: 'sdk-failed', result: 'restart-due', stuckSec: 0 });
        if (stuckSince === null && deps.pending() > 0) stuckSince = now();
        check('sdk').catch(() => {});
    }

    /**
     * The pill's count changed (SyncStatus.watch): changes started waiting, so the clock starts now
     * and the checks run.
     * @param {number} pending
     */
    function onPending(pending) {
        if (!started || !(pending > 0)) return;
        if (stuckSince === null && !running) check('pending').catch(() => {});
        else ensureTick();
    }

    /** Resume / online / shown: one check, events close together count once. */
    function onEvent(cause) {
        if (!started) return;
        const t = now();
        if (t - lastEventAt < EVENT_DEBOUNCE_MS) {
            if (eventTimer === null) eventTimer = timers.set(() => { eventTimer = null; onEvent(cause); }, EVENT_DEBOUNCE_MS);
            return;
        }
        lastEventAt = t;
        check(cause).catch(e => console.warn('Sync check failed:', codeOf(e)));
    }

    /**
     * The sync sheet's Reconnect: a repair now; when repairs already didn't help (or the SDK
     * failed), the restart, if no bill is being entered.
     * @returns {Promise<'restart'|'repair'|'busy-bill'|'nothing'>}
     */
    async function reconnect() {
        count('reconnectTaps');
        const restartDue = keepsChanges() && (sdkFailed || tries >= RELOAD_AFTER_TRIES);
        if (restartDue && (stuckSince !== null || sdkFailed)) {
            if (!deps.canRestart()) return 'busy-bill';
            restartApp('reconnect', true);
            return 'restart';
        }
        if (deps.pending() === 0) return 'nothing';
        if (running) await running.catch(() => {});
        if (stuckSince === null) stuckSince = now();
        await repair('reconnect');
        return 'repair';
    }

    return {
        start() {
            if (started) return;
            started = true;
            // A restart made by Reconnect / on return: report how it went (changes still waiting?)
            try {
                const raw = store?.getItem(HEAL_RELOAD_KEY);
                if (raw) {
                    store.removeItem(HEAL_RELOAD_KEY);
                    const before = JSON.parse(raw);
                    timers.set(() => {
                        log('Sync: the app was restarted to send waiting changes', {
                            stuckSec: before.stuckSec, pendingBefore: before.pending, pendingAfter: deps.pending(), cause: before.cause, sdkFailed: !!before.sdkFailed
                        });
                    }, 60000);
                }
            } catch (_) { /* nothing to report */ }
            check('start').catch(() => {});
        },
        stop() {
            started = false;
            if (tick !== null) timers.clear(tick);
            if (eventTimer !== null) timers.clear(eventTimer);
            tick = null;
            eventTimer = null;
            stuckSince = null;
            tries = 0;
            sdkFailed = false;
        },
        check,
        onEvent,
        onPending,
        noteError,
        reconnect,
        /** Diagnostics: counts since `since`, the last steps, and the state now. */
        stats() {
            return {
                since: stats.since,
                counts: { ...stats.counts },
                last: stats.last.slice(),
                stuckSince,
                tries,
                sdkFailed
            };
        }
    };
}
