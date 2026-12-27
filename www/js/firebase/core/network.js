/**
 * @fileoverview Getting a stuck Firestore connection going again (D-134), for services/sync-heal.js.
 *
 * On the shop's billing phone (Android app) the SDK sometimes stopped sending for hours while the
 * phone was online: bills stayed "N not sent" until the app was closed and opened again. Two things
 * here: restartNetwork() drops the SDK's connections (and any request hanging on a dead one) and
 * opens new ones at once, without waiting out its backoff; and safeTransactionError() keeps an
 * error the SDK does not know (an Auth error such as `auth/network-request-failed` from a failed
 * token refresh) from reaching its transaction retry check, which asserts on it
 * ("FIRESTORE (10.7.1) INTERNAL ASSERTION FAILED: Unexpected state") and leaves the transaction
 * unanswered (firestore-meter.js applies it to every transaction callback). The same check on a failed commit runs
 * inside the SDK's queue and fails it for good; services/sync-heal.js then restarts the app (isSdkFailure).
 * @module firebase/core/network
 */

import { getDb } from '../db.js';

/** Every Firestore error code (FirestoreErrorCode): the SDK's retry check knows only these. */
export const FIRESTORE_CODES = new Set([
    'cancelled', 'unknown', 'invalid-argument', 'deadline-exceeded', 'not-found', 'already-exists',
    'permission-denied', 'resource-exhausted', 'failed-precondition', 'aborted', 'out-of-range',
    'unimplemented', 'internal', 'unavailable', 'data-loss', 'unauthenticated'
]);

/** The SDK failed inside (its queue then refuses everything until the app starts again). */
export const isSdkFailure = (e) => /INTERNAL ASSERTION FAILED|AsyncQueue is already failed/i.test(String(e?.message || e || ''));

/**
 * An error a transaction callback may reject with, safe for the SDK: a FirebaseError whose code is
 * not a Firestore code (Auth's, App Check's) becomes a plain Error with code `unavailable` (the
 * original code kept in `sdkCode`), so the transaction fails at once as "no connection" instead
 * of hanging; anything else is returned as it is.
 * @param {*} error
 * @returns {*}
 */
export function safeTransactionError(error) {
    if (error?.name !== 'FirebaseError' || FIRESTORE_CODES.has(error.code)) return error;
    return Object.assign(new Error(`No connection to the server (${String(error.code || 'unknown').slice(0, 60)})`), {
        code: 'unavailable', sdkCode: String(error.code || ''), cause: error
    });
}

const withTimeout = (promise, ms, code) => {
    let timer;
    return Promise.race([
        promise,
        new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error(code), { code })), ms); })
    ]).finally(() => clearTimeout(timer));
};

/** Longest wait for each of disableNetwork / enableNetwork. */
export const NETWORK_STEP_TIMEOUT_MS = 10000;

/**
 * Turns the SDK's network off and on again. Queued writes stay queued (they are in the phone's
 * store) and go out on the new connection; listeners resume from where they were.
 * @param {Object} [db]
 * @returns {Promise<'ok'|'sdk-failed'|string>} 'ok', 'sdk-failed' (only a restart of the app helps),
 *   or the error code of a step that failed or timed out
 */
export async function restartNetwork(db = getDb()) {
    if (typeof db?.disableNetwork !== 'function' || typeof db?.enableNetwork !== 'function') return 'unsupported';
    try {
        await withTimeout(Promise.resolve().then(() => db.disableNetwork()), NETWORK_STEP_TIMEOUT_MS, 'disable-timeout');
    } catch (e) {
        if (isSdkFailure(e)) return 'sdk-failed';
        // Turn it on again whatever happened, never leave it off
    }
    try {
        await withTimeout(Promise.resolve().then(() => db.enableNetwork()), NETWORK_STEP_TIMEOUT_MS, 'enable-timeout');
        return 'ok';
    } catch (e) {
        if (isSdkFailure(e)) return 'sdk-failed';
        return String(e?.code || 'error').slice(0, 40);
    }
}
