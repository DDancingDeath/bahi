/**
 * @fileoverview Repository of the dues added on Dues (D-107, utils/added-dues.js): creating one (online, in a
 * transaction that only creates, with its audit entry) and adjusting a supplier's advance on a saved purchase
 * bill (one transaction over the purchase and the advances: a `payments[]` entry of kind 'adjust' on each, with
 * its audit entry). Editing and deleting one use the bills' own checked edit and void (repos/bill-edit.js).
 * @module firebase/repos/added-dues
 */

import { CLIENT_VERSION, col, getDb, serverCreatedAt } from '../db.js';
import { prepareStockRecord, noteLocalRecordWrite, noteMonthWrite } from '../core/history-window.js';
import { noteStockWrite } from '../core/stock-checkpoint.js';
import { HISTORY_SPEC } from '../core/records.js';
import { setAuditEntry } from './bill-fields.js';
import { withCanonicalDue } from './bill-due.js';
import { addedDueChangedSince, adjustUpdate, sameAddedDue } from '../../utils/added-dues.js';
import { isActiveBill, readPayment, sumMoney } from '../../utils/money.js';
import { notifyDueChange } from './notifications.js';

/**
 * Saves a new added due (DUE-ADD). Needs a connection: refused offline by the caller. The document is
 * created only while its id is free: a retry after a lost answer never writes twice, and returns the record
 * the server holds under that id, read in the same transaction (its first try landed). A record already
 * there that is not this one (sameAddedDue) is refused: code 'changed-since' when it is this due, saved and then
 * changed or deleted on Dues (addedDueChangedSince), else 'id-taken'; never reported as saved as sent.
 * @param {'retailSales'|'purchases'} collKey
 * @param {Object} record utils/added-dues.addedDueRecord()
 * @param {?{id: string, data: Object}} audit its audit entry, in the same transaction
 * @returns {Promise<Object>} the record as kept on this phone (the stored one when it was already there)
 */
export async function createAddedDue(collKey, record, audit = null) {
    prepareStockRecord(collKey, record, true);
    withCanonicalDue(record);
    const ref = getDb().collection(col(collKey)).doc(String(record.id));
    let created = false;
    let stored = null;
    await getDb().runTransaction(async tx => {
        created = false;
        stored = null;
        const snap = await tx.get(ref);
        if (snap.exists) {
            stored = snap.data() || {};
            if (!sameAddedDue(stored, record)) {
                // Saved by an earlier try, then changed or deleted on Dues: saved, but not as sent
                if (addedDueChangedSince(stored, record)) throw Object.assign(new Error('This due was saved and changed since'), { code: 'changed-since', stored });
                throw Object.assign(new Error('Another record has this id'), { code: 'id-taken' });
            }
            return;
        }
        tx.set(ref, { ...record, createdAt: serverCreatedAt() });
        setAuditEntry(tx, audit);
        created = true;
    });
    const createdAt = created ? Date.now() : (typeof stored?.createdAt?.toMillis === 'function' ? stored.createdAt.toMillis() : (stored?.createdAt ?? Date.now()));
    const saved = created ? { ...record, createdAt } : { ...stored, id: String(record.id), createdAt };
    if (created) {
        noteStockWrite(collKey, null, saved);
        // Dues changes (D-115): the owners hear of a due added by someone else
        notifyDueChange({ eventId: `due-add-${record.id}`, action: 'added', kind: collKey, party: record.customerName, amount: Number(record.total) || 0, billId: String(record.id) });
    }
    // Also when an earlier try landed unseen: its month was never marked stale here (marking again is harmless)
    noteMonthWrite(collKey, null, saved);
    noteLocalRecordWrite(collKey, String(record.id), saved);
    return saved;
}

/**
 * DUE-ADJUST: settles `parts` of a saved purchase's due against the supplier's advances, in one transaction:
 * on each advance its part, on the purchase their sum, each as a `payments[]` entry of kind 'adjust' (no cash,
 * no online) with `payment.adjusted` raised by it. Refused as a whole (code 'exceeds-due') when a part is now
 * more than that bill's due, or 'voided' when one of them was deleted.
 * @param {{id: string}} purchase the saved purchase (its document id)
 * @param {Array<{id: string, part: number}>} advances document ids of the advances (sales) and their parts
 * @param {{id: string, at: number, by: string, byName: string}} entry base of the entries (the same id on every bill)
 * @param {?{id: string, data: Object}} audit
 * @returns {Promise<{purchase: Object, advances: Array<Object>}>} the fields written per bill
 */
export async function adjustAdvance(purchase, advances, entry, audit = null) {
    const db = getDb();
    const pRef = db.collection(col('purchases')).doc(String(purchase.id));
    const aRefs = advances.map(a => db.collection(col('retailSales')).doc(String(a.id)));
    const total = sumMoney(advances, a => a.part);
    const written = await db.runTransaction(async tx => {
        const snaps = await Promise.all([pRef, ...aRefs].map(r => tx.get(r)));
        if (snaps.some(s => !s.exists)) throw Object.assign(new Error('Bill not found'), { code: 'not-found' });
        const data = snaps.map(s => s.data() || {});
        if (data.some(d => !isActiveBill(d))) throw Object.assign(new Error('This bill was voided'), { code: 'voided' });
        // A retry of an adjustment that already reached the server: nothing to add
        if ((data[0].payments || []).some(e => e && e.id === entry.id)) return null;
        const fields = (fresh, part, collKey, other, id) => {
            const out = adjustUpdate(fresh, part, { ...entry, id, kind: 'adjust', amount: part, cash: 0, online: 0, with: other });
            if (!out.ok) throw Object.assign(new Error('Adjustment is more than the due'), { code: 'exceeds-due', due: out.due });
            const update = { ...out.update, clientVersion: CLIENT_VERSION };
            if (HISTORY_SPEC[collKey].dues) update.openDue = out.due > 0;
            return update;
        };
        const pUpdate = fields(data[0], total, 'purchases', 'advance', entry.id);
        // Each bill's entry has its own id (payments are counted once per id)
        const aUpdates = advances.map((a, i) => fields(data[i + 1], a.part, 'retailSales', String(purchase.id), `${entry.id}_${i + 1}`));
        tx.update(pRef, withCanonicalDue(pUpdate));
        aRefs.forEach((r, i) => tx.update(r, withCanonicalDue(aUpdates[i])));
        setAuditEntry(tx, audit);
        return { purchase: pUpdate, advances: aUpdates, before: data };
    });
    if (!written) return null;
    const after = { ...written.before[0], ...written.purchase };
    noteLocalRecordWrite('purchases', String(purchase.id), after);
    // Dues changes (D-115): one notification for the adjustment
    notifyDueChange({
        eventId: `due-adj-${entry.id}`, action: 'adjusted', kind: 'purchases', party: after.customerName, amount: total,
        left: readPayment(after).due, billId: String(purchase.id), billNo: after.billNumber || ''
    });
    advances.forEach((a, i) => noteLocalRecordWrite('retailSales', String(a.id), { ...written.before[i + 1], ...written.advances[i] }));
    return written;
}

/** FirebaseService methods (spread into FirebaseService). */
export const addedDueMethods = {
    createAddedDue,
    adjustAdvance
};
