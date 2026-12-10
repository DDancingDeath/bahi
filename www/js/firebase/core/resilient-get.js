/**
 * @fileoverview One-off reads that still work past the free daily read limit (Spark, 50k/day).
 * Past the limit Firestore refuses one-off reads with resource-exhausted (429) but keeps serving
 * listeners, so a refused get() is read again by a one-shot listener: subscribe, take the first
 * answer from the server, unsubscribe. Same documents, same rules, same read cost. Any other error
 * (permission-denied, offline…) is thrown as before, and so is the listener's own error.
 * @module firebase/core/resilient-get
 */

import { isQuotaExhaustedError } from '../../utils/quota-guard.js';

/** How long the one-shot listener waits for the server's answer before giving up (ms). */
export const SNAPSHOT_FALLBACK_TIMEOUT_MS = 20000;

/**
 * The first server snapshot of `ref` (a document reference or a query) from a one-shot listener.
 * A cached snapshot is never returned: a profile missing from the cache is not a missing profile.
 * @param {Object} ref has onSnapshot(options, next, error)
 * @param {*} refused the get() error, thrown again when the server never answers in time
 * @param {number} timeoutMs
 * @returns {Promise<Object>}
 */
export function snapshotOnce(ref, refused, timeoutMs = SNAPSHOT_FALLBACK_TIMEOUT_MS) {
    return new Promise((resolve, reject) => {
        let done = false;
        let unsubscribe = null;
        let timer = null;
        const finish = (fn, value) => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            if (unsubscribe) unsubscribe();
            fn(value);
        };
        timer = setTimeout(() => finish(reject, refused), timeoutMs);
        try {
            unsubscribe = ref.onSnapshot(
                { includeMetadataChanges: true },
                (snap) => { if (!snap?.metadata?.fromCache) finish(resolve, snap); },
                (err) => finish(reject, err)
            );
        } catch (err) {
            finish(reject, err);
            return;
        }
        // The answer came before onSnapshot returned
        if (done && typeof unsubscribe === 'function') unsubscribe();
    });
}

/**
 * ref.get(options), read again by a one-shot listener when the daily limit refused it.
 * A cache-only read (`{source: 'cache'}`) never falls back.
 * @param {Object} ref a document reference or a query
 * @param {{source?: 'default'|'server'|'cache'}} [options]
 * @param {{timeoutMs?: number}} [opts]
 * @returns {Promise<Object>} the DocumentSnapshot / QuerySnapshot
 */
export async function getResilient(ref, options, { timeoutMs = SNAPSHOT_FALLBACK_TIMEOUT_MS } = {}) {
    try {
        return await (options ? ref.get(options) : ref.get());
    } catch (err) {
        if (!isQuotaExhaustedError(err) || options?.source === 'cache' || typeof ref?.onSnapshot !== 'function') throw err;
        console.warn('Daily read limit: reading again through a listener', err?.code || '');
        return snapshotOnce(ref, err, timeoutMs);
    }
}

/** getResilient for a document reference. */
export const getDocResilient = getResilient;
/** getResilient for a query or collection. */
export const getDocsResilient = getResilient;
