/**
 * @fileoverview Repository of Dues › Merge into… (D-119, utils/party-merge.js): finding every bill of a party on the
 * server, renaming them to the other party's name a few bills per transaction (each a name-only bill edit with its
 * edit record, #121, and the chunk's audit entry, D-3), and the shop's "Not the same" pairs in settings/app.
 * @module firebase/repos/party-merge
 */

import { CLIENT_VERSION, col, getDb, serverCreatedAt } from '../db.js';
import { HISTORY_COLLECTIONS, mapDoc } from '../core/records.js';
import { markMonthsStale, monthTimeOf, noteLocalRecordWrite } from '../core/history-window.js';
import { getWithRetry } from '../core/reads.js';
import { billEditsRef, newAuditId, setAuditEntry } from './bill-fields.js';
import { editRecord } from '../../utils/bill-edits.js';
import { MERGE_CHUNK, SPELLINGS_PER_QUERY, mergeStep, mergeUpdate } from '../../utils/party-merge.js';
import { AppState } from '../../utils/state.js';
import { notifyDueChange } from './notifications.js';

/** The bill collections a party's bills are in (purchases, retail and wholesale sales); read on use, not at load. */
const billCollections = () => HISTORY_COLLECTIONS.filter(s => s.dues).map(s => s.key);

/**
 * Every bill stored under one of these exact names, from the server (a read from this phone's cache could miss
 * bills, so it is refused with code 'offline'). Deleted (voided) bills are left out.
 * @param {string[]} spellings utils/party-merge.mergeSpellings()
 * @returns {Promise<Array<{collKey: string, id: string, bill: Object}>>}
 */
export async function findPartyBills(spellings) {
    const names = [...new Set((spellings || []).filter(s => typeof s === 'string' && s))];
    const out = [];
    const db = getDb();
    for (const collKey of billCollections()) {
        for (let i = 0; i < names.length; i += SPELLINGS_PER_QUERY) {
            const part = names.slice(i, i + SPELLINGS_PER_QUERY);
            const snap = await getWithRetry(a => {
                const q = db.collection(col(collKey)).where('customerName', 'in', part);
                return a ? q.limit(1000000 + a) : q;
            }, `${collKey} of a party`);
            if (snap.metadata?.fromCache) throw Object.assign(new Error('Bills read from this phone only'), { code: 'offline' });
            snap.docs.forEach(doc => {
                const bill = mapDoc(doc);
                if (bill.voided === true) return;
                out.push({ collKey, id: doc.id, bill });
            });
        }
    }
    return out;
}

/**
 * Renames bills of one party to `toName`, MERGE_CHUNK bills per transaction (all or nothing each, oldest chunk
 * first; the first that fails stops the rest). Each bill is read again inside its transaction and renamed only while
 * it is still under the old name and not deleted (utils/party-merge.mergeStep), so trying again after a failure
 * renames only the rest and never writes an edit twice. Each rename writes `customerName`, `editCount` and
 * `clientVersion` (and an old "Name - Number" name's number as `customerPhone`, D-123) and its edit record (`edits/{n}`: customerName before → after, the reason); each transaction also
 * writes one audit entry (`audit` with `details.bills` = the bills it renamed). Needs a connection. When any bill was
 * renamed, the owners get one "Dues changes" notification (D-115; `notice`: the name merged away, its due and list).
 * @param {Array<{collKey: string, id: string}>} items
 * @param {{fromKey: string, toName: string, reason: string, audit?: ?Object, notice?: ?{from: string, due: number, kind: string}}} opts
 *   audit: AuditService.entry() data
 * @returns {Promise<{renamed: Array<{collKey: string, id: string, before: Object, fields: Object}>, error: *}>}
 */
export async function renamePartyBills(items, { fromKey, toName, reason, audit = null, notice = null }) {
    const db = getDb();
    const renamed = [];
    let error = null;
    for (let start = 0; start < items.length; start += MERGE_CHUNK) {
        const chunk = items.slice(start, start + MERGE_CHUNK);
        const refs = chunk.map(x => db.collection(col(x.collKey)).doc(String(x.id)));
        const auditId = audit ? newAuditId() : null;
        try {
            const done = await db.runTransaction(async tx => {
                const snaps = await Promise.all(refs.map(r => tx.get(r)));
                const out = [];
                snaps.forEach((snap, i) => {
                    const fresh = snap.exists ? snap.data() || {} : null;
                    if (mergeStep(fresh, fromKey) !== 'rename') return;
                    const { fields, changes } = mergeUpdate(fresh, toName, CLIENT_VERSION);
                    tx.update(refs[i], fields);
                    tx.set(billEditsRef(refs[i]).doc(String(fields.editCount)), editRecord({
                        n: fields.editCount, at: serverCreatedAt(), by: AppState.currentUser?.uid || null, byName: AppState.userName, reason, changes
                    }));
                    out.push({ collKey: chunk[i].collKey, id: String(chunk[i].id), before: fresh, fields });
                });
                if (out.length && audit) {
                    setAuditEntry(tx, { id: auditId, data: { ...audit, details: { ...(audit.details || {}), bills: out.length, ids: out.map(x => x.id).join(',').slice(0, 400) } } });
                }
                return out;
            });
            renamed.push(...done);
        } catch (e) {
            error = e;
            break;
        }
    }
    renamed.forEach(r => noteLocalRecordWrite(r.collKey, r.id, { ...r.before, ...r.fields, id: r.before.id ?? r.id }));
    // Month snapshots name the parties of their bills: the months of the renamed bills are built again
    markMonthsStale(renamed.map(r => monthTimeOf(r.collKey, r.before)), false);
    if (renamed.length && notice) {
        // In the background, never blocking the merge (notifyDueChange never rejects)
        notifyDueChange({
            eventId: `due-merge-${renamed[0].collKey}-${renamed[0].id}-${renamed.length}`, action: 'merged', kind: notice.kind,
            party: toName, from: notice.from, amount: Number(notice.due) || 0, count: renamed.length
        });
    }
    return { renamed, error };
}

/**
 * "Not the same" (D-119): a pair of parties never suggested again on this shop's phones, added to settings/app
 * `notSameParties` (arrayUnion, so two phones never undo each other; owner and managers). Needs a connection.
 * @param {string} pairKey utils/party-match.partyPairKey()
 * @returns {Promise<void>}
 */
export async function addNotSameParties(pairKey) {
    await getDb().collection(col('settings')).doc('app')
        .update({ notSameParties: firebase.firestore.FieldValue.arrayUnion(String(pairKey)) });
}

/** FirebaseService methods (spread into FirebaseService). */
export const partyMergeMethods = {
    findPartyBills,
    renamePartyBills,
    addNotSameParties
};
