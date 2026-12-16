/**
 * @fileoverview Repository of Money › Worth's bank, savings and other accounts
 * (`settings/accounts`, #74): one document shared by every phone,
 * `{ accounts: { <id>: { name, balance, type, asOf?, book?, at?, adj?, upi?, have?, lines? } }, updatedAt, updatedBy, changedId, removedId? }`
 * (asOf: ACC-ASOF; book, at, adj: a bank book, BANK-1…BANK-4; lines: the history of other money, ACC-LINES, D-103;
 * removedId: the entry a rename or Merge took away in the same write).
 * Read by roles with Money on; written by the owner and managers with Money on
 * (firestore.rules). One account changes per write (a merge on its own key), so
 * two phones editing different accounts never overwrite each other.
 * @module firebase/repos/worth-accounts
 */

import { col } from '../db.js';
import { AppState } from '../../utils/state.js';
import { newAuditId, setAuditEntry } from './bill-fields.js';

const accountsRef = (db) => db.collection(col('settings')).doc('accounts');

/** A stored map with its keys in order, to compare two copies of one line. */
const sorted = (/** @type {*} */ o) => (o && typeof o === 'object' && !Array.isArray(o) ? Object.fromEntries(Object.keys(o).sort().map(k => [k, o[k]])) : o);

const stamp = () => ({
    updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    updatedBy: AppState.currentUser?.uid || null
});

/** FirebaseService methods for the shared accounts; spread into FirebaseService (`this` is FirebaseService). */
export const worthAccountMethods = {
    /**
     * The shared accounts map (server first, the offline cache when it can't be reached).
     * @returns {Promise<Object<string, Object>>} {} when nothing was saved yet
     */
    async loadWorthAccounts() {
        const doc = await accountsRef(this.db).get();
        const map = doc.exists ? (doc.data() || {}).accounts : null;
        return map && typeof map === 'object' ? map : {};
    },

    /**
     * Adds or replaces one account. Not async: queued on the phone at once.
     * @param {string} id
     * @param {{name: string, balance: number, type: string}} entry
     * @returns {Promise<void>} the server acknowledgement
     */
    saveWorthAccount(id, entry) {
        // A merge keeps fields the new entry no longer has: a book turned plain (or a dropped `at`) removes them
        const gone = Object.fromEntries(['asOf', 'book', 'at', 'adj', 'upi', 'have'].filter(k => !(k in entry)).map(k => [k, firebase.firestore.FieldValue.delete()]));
        return accountsRef(this.db).set({ accounts: { [id]: { ...entry, ...gone } }, changedId: id, ...stamp() }, { merge: true });
    },

    /**
     * BANK-3: adds one "adjust balance" entry to a bank book (arrayUnion: two phones never drop each other's).
     * Not async: queued on the phone at once.
     * @param {string} id
     * @param {{d: string, b: number, t?: number}} adj
     * @returns {Promise<void>} the server acknowledgement
     */
    addWorthAdjustment(id, adj) {
        return accountsRef(this.db).set({
            accounts: { [id]: { adj: firebase.firestore.FieldValue.arrayUnion(adj) } }, changedId: id, ...stamp()
        }, { merge: true });
    },

    /**
     * Removes one account. Not async: queued on the phone at once.
     * @param {string} id
     * @returns {Promise<void>} the server acknowledgement
     */
    removeWorthAccount(id) {
        return accountsRef(this.db).set({
            accounts: { [id]: firebase.firestore.FieldValue.delete() }, changedId: id, ...stamp()
        }, { merge: true });
    },

    /**
     * Owner only: the first shared list, from one phone's accounts. Writes only while the
     * shared list is still empty (re-read on the server in a transaction).
     * @param {Object<string, Object>} map
     * @returns {Promise<boolean>} false when another phone saved accounts first
     */
    useAccountsForAllPhones(map) {
        const ref = accountsRef(this.db);
        return this.db.runTransaction(async (tx) => {
            const snap = await tx.get(ref);
            const now = snap.exists ? (snap.data() || {}).accounts : null;
            if (now && typeof now === 'object' && Object.keys(now).length) return false;
            tx.set(ref, { accounts: map, ...stamp() });
            return true;
        });
    },

    /**
     * ACC-LINES (D-103): adds one line to an entry's history (arrayUnion: two phones never drop each
     * other's; the rules check the new last line). Not async: queued on the phone at once.
     * @param {string} id
     * @param {Object} line utils/other-money newAccountLine
     * @returns {Promise<void>} the server acknowledgement
     */
    addWorthLine(id, line) {
        return accountsRef(this.db).set({
            accounts: { [id]: { lines: firebase.firestore.FieldValue.arrayUnion(line) } }, changedId: id, ...stamp()
        }, { merge: true });
    },

    /**
     * ACC-LINES: deletes one line (the stored object, arrayRemove) or, with `line` null, the opening
     * amount (set to 0), with its audit entry in the same batch (D-3). Not async: queued at once.
     * @param {string} id
     * @param {?Object} line the stored line; null = the opening
     * @param {?Object} audit AuditService.entry()
     * @returns {Promise<void>}
     */
    deleteWorthLine(id, line, audit) {
        const batch = this.db.batch();
        const change = line ? { lines: firebase.firestore.FieldValue.arrayRemove(line) } : { balance: 0 };
        batch.set(accountsRef(this.db), { accounts: { [id]: change }, changedId: id, ...stamp() }, { merge: true });
        setAuditEntry(batch, audit ? { id: newAuditId(), data: audit } : null);
        return batch.commit();
    },

    /**
     * ACC-LINE-EDIT (D-104): replaces one history line in place, in a transaction on the server's copy (needs the
     * internet), with its audit entry. Refused (`changed-elsewhere`) when that line changed or went meanwhile.
     * @param {string} id
     * @param {Object} before the line as this phone has it
     * @param {Object} after the edited line (same id)
     * @param {?Object} audit AuditService.entry()
     * @returns {Promise<void>}
     */
    editWorthLine(id, before, after, audit) {
        const ref = accountsRef(this.db);
        const log = audit ? { id: newAuditId(), data: audit } : null;
        const same = (/** @type {*} */ x, /** @type {*} */ y) => JSON.stringify(sorted(x)) === JSON.stringify(sorted(y));
        return this.db.runTransaction(async (tx) => {
            const snap = await tx.get(ref);
            const lines = (snap.exists ? (snap.data() || {}).accounts?.[id]?.lines : null);
            const i = Array.isArray(lines) ? lines.findIndex(l => l && l.id === before.id) : -1;
            if (i < 0 || !same(lines[i], before)) throw Object.assign(new Error('changed-elsewhere'), { code: 'changed-elsewhere' });
            const next = lines.slice();
            next[i] = after;
            tx.set(ref, { accounts: { [id]: { lines: next } }, changedId: id, ...stamp() }, { merge: true });
            setAuditEntry(tx, log);
        });
    },

    /**
     * ACC-LINE-EDIT: the opening amount and day of an entry (its `balance` / `asOf`), with its audit entry in the
     * same batch. Not async: queued at once (offline too).
     * @param {string} id
     * @param {{balance: number, asOf: string}} opening
     * @param {?Object} audit AuditService.entry()
     * @returns {Promise<void>}
     */
    editWorthOpening(id, opening, audit) {
        const batch = this.db.batch();
        batch.set(accountsRef(this.db), { accounts: { [id]: { balance: opening.balance, asOf: opening.asOf } }, changedId: id, ...stamp() }, { merge: true });
        setAuditEntry(batch, audit ? { id: newAuditId(), data: audit } : null);
        return batch.commit();
    },

    /**
     * Moves an entry to another key in one write: a rename (`entry` is the whole entry under its new
     * name's id) or Merge into… (ACC-MERGE: `build` makes the target's new lines from the server's
     * copy). The source key goes in the same write (`removedId`), so nothing ever counts twice or is
     * lost. A transaction: needs the internet; refused (`code`) when either entry changed meanwhile.
     * `name` instead of `entry`: a rename only, the server's copy of the entry under its new name (`have`: a plain amount, D-104).
     * @param {{from: string, to: string, entry?: Object, name?: string, have?: boolean, build?: (map: Object<string, Object>) => {lines?: Array<Object>, error?: string}, audit?: ?Object}} move (audit: AuditService.entry())
     * @returns {Promise<void>}
     */
    moveWorthAccount({ from, to, entry, name, have = false, build, audit = null }) {
        const ref = accountsRef(this.db);
        // Made before the transaction, so its retries write the same entry
        const log = audit ? { id: newAuditId(), data: audit } : null;
        return this.db.runTransaction(async (tx) => {
            const snap = await tx.get(ref);
            const map = (snap.exists ? (snap.data() || {}).accounts : null) || {};
            const fail = (/** @type {string} */ code) => Object.assign(new Error(code), { code });
            if (!map[from] || from === to) throw fail('changed-elsewhere');
            /** @type {Object} */
            let target;
            if (build) {
                if (!map[to]) throw fail('changed-elsewhere');
                const r = build(map);
                if (r.error || !r.lines) throw fail(r.error || 'changed-elsewhere');
                target = { lines: r.lines };
            } else {
                if (map[to]) throw fail('exists');
                if (typeof name === 'string') {
                    target = { ...map[from], name };
                    if (have) target.have = true; else delete target.have;
                } else target = { ...entry, ...(Array.isArray(map[from].lines) ? { lines: map[from].lines } : {}) };
            }
            tx.set(ref, {
                accounts: { [to]: target, [from]: firebase.firestore.FieldValue.delete() }, changedId: to, removedId: from, ...stamp()
            }, { merge: true });
            setAuditEntry(tx, log);
        });
    }
};
