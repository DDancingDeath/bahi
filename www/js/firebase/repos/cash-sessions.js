/**
 * @fileoverview Repository of cash-drawer sessions (`cashManagement/{id}`) for the
 * Cash page's writes (docs/project/ARCHITECTURE.md phase 4): checked updates in a
 * transaction (auto-close, late count), field updates (close) and entries added
 * with arrayUnion (deposits, "No bill" legs), so another device's additions are
 * never overwritten. Reads and opening a day are FirebaseService methods in
 * repos/cash-days.js (loadCashSessions, openCashSession…). Queued writes are
 * tracked by SyncStatus, so the session's row shows Waiting to sync / Saved (#70).
 * @module firebase/repos/cash-sessions
 */
import { FirebaseService } from '../firestore-service.js';
import { SyncStatus } from '../../ui/sync-status.js';

const sessionRef = (sessionId) => {
    const name = window.getCollection ? window.getCollection('cashManagement') : 'cashManagement';
    return FirebaseService.db.collection(name).doc(String(sessionId));
};

/** Sends a write and tells SyncStatus about it until the server acknowledges or refuses it. */
const tracked = (ref, write) => {
    const sent = write(ref);
    SyncStatus.trackWrite(ref.path || `cashManagement/${ref.id}`, sent);
    return sent;
};

/** FirebaseService's col(): the env prefix from window.COLLECTION_PREFIX. */
const prefixed = (name) => (window.COLLECTION_PREFIX || '') + name;

/**
 * A session's document reference for another repository's transaction (bill-payments:
 * the drawer leg of a due payment). Named with FirebaseService's prefix
 * (`window.COLLECTION_PREFIX`, the same as getCollection in the app). Never given to pages.
 * @param {string} sessionId
 */
export const sessionRefForTransaction = (sessionId) => FirebaseService.db
    .collection(prefixed('cashManagement')).doc(String(sessionId));

/**
 * Re-reads a session in a transaction and writes `fieldsFor(fresh)`, so a session
 * changed on another device (e.g. closed) since it was loaded is never clobbered.
 * Needs the server (fails offline).
 * @param {string} sessionId
 * @param {function(Object): ?Object} fieldsFor - fresh session (`{ id, ...data }`) → fields to
 *   update, or null to write nothing
 * @returns {Promise<?Object>} the session with the fields written, or null (missing / nothing written)
 */
export function updateSessionChecked(sessionId, fieldsFor) {
    const ref = sessionRef(sessionId);
    return FirebaseService.db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) return null;
        const fresh = { id: snap.id, ...snap.data() };
        const fields = fieldsFor(fresh);
        if (!fields) return null;
        tx.update(ref, fields);
        return { ...fresh, ...fields };
    });
}

/**
 * Reads a session from the server (not the phone's cache), so closing counts every phone's entries (M1).
 * Needs the server (fails offline).
 * @param {string} sessionId
 * @returns {Promise<?Object>} `{ id, ...data }`, or null when it doesn't exist
 */
export async function readSessionFresh(sessionId) {
    const snap = await sessionRef(sessionId).get({ source: 'server' });
    return snap.exists ? { id: snap.id, ...snap.data() } : null;
}

/**
 * Field-level update (never the whole document). Not async: queued on the phone at once.
 * @param {string} sessionId
 * @param {Object} fields
 * @returns {Promise<void>} the server acknowledgement
 */
export function updateSession(sessionId, fields) {
    return tracked(sessionRef(sessionId), ref => ref.update(fields));
}

/**
 * Adds one entry to a list field with arrayUnion (queued offline; entries added on
 * other devices are kept). Not async: queued on the phone at once.
 * @param {string} sessionId
 * @param {'cashDeposits'|'duePayments'} field
 * @param {Object} entry
 * @returns {Promise<void>} the server acknowledgement
 */
export function addSessionEntry(sessionId, field, entry) {
    return tracked(sessionRef(sessionId), ref => ref.update({
        [field]: firebase.firestore.FieldValue.arrayUnion(entry)
    }));
}
