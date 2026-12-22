/**
 * @fileoverview Repository of in-app notifications (`notifications`, #12): sending an
 * event to its recipients in batches, the unread listener, pages, marking read and
 * cleaning up. Moved verbatim out of firestore-service.js (docs/project/ARCHITECTURE.md,
 * phase 5); still called as FirebaseService.sendNotification() etc.
 * @module firebase/repos/notifications
 */

import { AppState } from '../../utils/state.js';
import { getDb, col } from '../db.js';
import { planNotificationDocs, newEventId, cashEventId, testNotificationDocs, billDueDocs, notifyRecipients } from '../../utils/notification-format.js';
import { isPermissionDenied } from '../../utils/record-permissions.js';
import { getUsersForNotifications } from './user-profiles.js';
import { triggerPush } from '../push-trigger.js';
import { readBigBillSetting } from './settings.js';
import { BIG_BILL_KINDS, bigBillDocs, bigBillSettings, crossesBigBill, mayBeBigBill } from '../../utils/big-bill.js';
import { billTotal } from '../../utils/money.js';
import { DUE_CHANGE_LISTS, dueChangeDocs, dueChangeRecipients } from '../../utils/due-change.js';
import { partyDisplayName } from '../../utils/dues-history.js';
import { todayLocalISO } from '../../utils/dates.js';

/**
 * Writes planned notification docs ({id, data}) one by one, so a refused doc (say a recipient whose role
 * just changed) never holds back the others, as one batch did. Doc ids are per event + recipient, so
 * re-sending an event never duplicates it.
 * @returns {Promise<number>} docs written; rejects with the first error when none was
 */
const writeEach = async (docs) => {
    const ref = getDb().collection(col('notifications'));
    const results = await Promise.allSettled(docs.map(({ id, data }) => ref.doc(id).set(data)));
    const written = results.filter(x => x.status === 'fulfilled').length;
    const refused = results.find(x => x.status === 'rejected');
    if (!written && refused) throw /** @type {PromiseRejectedResult} */ (refused).reason;
    return written;
};

const notificationFromDoc = (doc) => {
    const data = typeof doc.data === 'function' ? (doc.data({ serverTimestamps: 'estimate' }) || {}) : {};
    return { ...data, id: doc.id };
};

/**
 * Big bill (D-087, recipients D-101): after a bill is saved (new, or an edit from `prevTotal`), notifies the
 * owners and the managers who see that kind's rates, once per bill (a stable event id; the rules refuse a
 * second write of the same doc), never the person who saved it. Uses settings/app.bigBill as stored now (one
 * read, only for a bill that could qualify). Never rejects.
 * @param {string} collKey - 'purchases' | 'retailSales' | 'wholesaleSales'
 * @param {Object} bill - the saved bill
 * @param {?number} [prevTotal] - its stored total before an edit; null for a new bill
 * @param {{readSetting?: function(): Promise<*>}} [deps]
 * @returns {Promise<number>} docs written
 */
export async function notifyBigBill(collKey, bill, prevTotal = null, { readSetting = readBigBillSetting } = {}) {
    try {
        const uid = AppState.currentUser?.uid || '';
        if (!uid || !BIG_BILL_KINDS[collKey] || !mayBeBigBill(bill, prevTotal)) return 0;
        const settings = bigBillSettings(await readSetting());
        if (!crossesBigBill(billTotal(bill), prevTotal, settings)) return 0;
        const recipientIds = notifyRecipients({ type: 'bigBill', collKey }, await getUsersForNotifications(),
            { actorUid: uid, roleAccess: AppState.settings?.roleAccess });
        const docs = bigBillDocs({
            collKey, bill, recipientIds, actor: { uid, name: AppState.userName || '' },
            stamps: { read: false, timestamp: firebase.firestore.FieldValue.serverTimestamp() }
        });
        if (!docs.length) return 0;
        const written = await writeEach(docs);
        if (written) triggerPush(docs[0].data.eventKey);
        return written;
    } catch (error) {
        console.warn('Big bill notification not sent:', error?.code || error?.message || error);
        return 0;
    }
}

/**
 * Dues changes (D-115): tells every owner but the person who did it about one change to a due (a payment, a clear,
 * a write-off, an added due added / changed / deleted, an advance adjusted, a bill edit that changed its due, a bill
 * with a due deleted); one notification per action. `eventId` is stable per action (a retry writes the same docs,
 * which the rules refuse to overwrite). Fire and forget: never rejects.
 * @param {{eventId: string, action: string, kind: string, party: *, amount: number, left?: ?number, before?: ?number,
 *   method?: string, count?: number, billId?: string, billNo?: string}} change
 * @returns {Promise<number>} docs written
 */
export async function notifyDueChange(change) {
    try {
        const uid = AppState.currentUser?.uid || '';
        if (!uid || !change) return 0;
        const recipientIds = dueChangeRecipients(await getUsersForNotifications(), uid);
        // The person as Dues shows them (their row's spelling, D-125), as Dues › History says it; a merge names its own two
        const bills = { purchase: AppState.purchaseHistory || [], retail: AppState.retailSalesHistory || [], wholesale: AppState.salesHistory || [] };
        const party = change.action === 'merged' ? change.party : partyDisplayName(bills, DUE_CHANGE_LISTS[change.kind] || 'sale', change.party);
        const docs = dueChangeDocs({ ...change, party, date: todayLocalISO() }, recipientIds, { uid, name: AppState.userName || '' },
            { read: false, timestamp: firebase.firestore.FieldValue.serverTimestamp() });
        if (!docs.length) return 0;
        const written = await writeEach(docs);
        if (written) triggerPush(docs[0].data.eventKey);
        return written;
    } catch (error) {
        console.warn('Dues change notification not sent:', error?.code || error?.message || error);
        return 0;
    }
}

/** FirebaseService methods for notifications; spread into FirebaseService (`this` is FirebaseService). */
export const notificationMethods = {
    /** Dues changes to the owners (D-115); never rejects. */
    notifyDueChange(change) {
        return notifyDueChange(change);
    },

    /**
     * Sends one notification event to the given recipients (actor excluded)
     * in batched writes. Callers fire-and-forget with `.catch(...)` logging.
     * @param {string} eventId - same id → same docs, so an event never notifies twice
     * @param {string[]} recipientIds
     * @param {Object} data - notification fields (type, …)
     * @returns {Promise<number>} number of recipients
     */
    async sendNotification(eventId, recipientIds, data) {
        const docs = planNotificationDocs(eventId, recipientIds, AppState.currentUser?.uid, {
            ...data,
            read: false,
            timestamp: firebase.firestore.FieldValue.serverTimestamp()
        });
        if (docs.length && await writeEach(docs)) triggerPush(eventId);
        return docs.length;
    },

    /**
     * Notifies users about item rate changes (one event per rate type): the owners, and the managers and
     * members with Aadhat on who see that kind's rates (D-101; notifyRecipients). Never rejects.
     * @param {Object} item - the saved item
     * @param {Array<{rateType: string, oldRate: *, newRate: *}>} changes
     * @param {string} [eventPrefix] - stable id prefix for this save
     * @returns {Promise<void>}
     */
    async notifyRateChanges(item, changes, eventPrefix = newEventId('rate')) {
        try {
            if (!changes?.length) return;
            const users = await getUsersForNotifications();
            const opts = { actorUid: AppState.currentUser?.uid || '', roleAccess: AppState.settings?.roleAccess };
            const labels = { purchase: 'Purchase', sale: 'Sale', wholesale: 'Wholesale' };
            for (const ch of changes) {
                await this.sendNotification(`${eventPrefix}-${ch.rateType}`, notifyRecipients({ type: 'rate', rateType: ch.rateType }, users, opts), {
                    type: 'rate_change',
                    itemId: item.id || null,
                    itemName: item.name || '',
                    itemHindiName: item.hindiName || '',
                    rateType: ch.rateType,
                    rateTypeLabel: labels[ch.rateType] || ch.rateType,
                    oldRate: ch.oldRate,
                    newRate: ch.newRate,
                    changedBy: AppState.userName || 'Unknown',
                    changedByUserId: AppState.currentUser?.uid || null
                });
            }
        } catch (error) {
            console.error('Error notifying rate change:', error);
        }
    },

    /**
     * Notifies all users when one item rate is changed (inline rate editor).
     * Callers need not await this; it never rejects.
     * @param {Object} item - The item with changed rate
     * @param {string} rateType - 'purchase' | 'sale' | 'wholesale'
     * @param {number} oldRate - value when editing started
     * @param {number} newRate - committed value
     * @returns {Promise<void>}
     */
    async notifyRateChange(item, rateType, oldRate, newRate) {
        return this.notifyRateChanges(item, [{ rateType, oldRate, newRate }]);
    },

    /**
     * Tells owners that an item was added or its name/contact changed
     * (rate changes go through notifyRateChanges). Never rejects.
     * @param {Object} item
     * @param {'added'|'updated'} action
     * @param {string[]} [fields] - changed non-rate fields
     * @returns {Promise<void>}
     */
    async notifyItemEdit(item, action, fields = []) {
        try {
            const users = await getUsersForNotifications();
            const ownerIds = users.filter(u => u.role === 'owner').map(u => u.id);
            await this.sendNotification(newEventId('item'), ownerIds, {
                type: 'item_edit',
                action,
                fields,
                itemId: item.id || null,
                itemName: item.name || '',
                itemHindiName: item.hindiName || '',
                changedBy: AppState.userName || 'Unknown',
                changedByUserId: AppState.currentUser?.uid || null
            });
        } catch (error) {
            console.error('Error notifying item edit:', error);
        }
    },

    /**
     * Tells the owners and the managers with Aadhat on that the cash drawer was opened or closed (D-101; the
     * actor is left out). One event id per transition (cashEventId). Never rejects.
     * @param {'open'|'close'} kind
     * @param {Object} session - the opened / closed session
     * @returns {Promise<void>}
     */
    async notifyCash(kind, session) {
        try {
            const ids = notifyRecipients({ type: 'cash' }, await getUsersForNotifications(),
                { actorUid: AppState.currentUser?.uid || '', roleAccess: AppState.settings?.roleAccess });
            const closing = kind === 'close';
            await this.sendNotification(cashEventId(kind, session), ids, {
                type: closing ? 'cash_close' : 'cash_open',
                date: String(session?.date || ''),
                amount: Number(closing ? session?.closingBalance : session?.openingBalance) || 0,
                ...(closing ? { difference: Number(session?.difference) || 0 } : {}),
                changedBy: AppState.userName || 'Unknown',
                changedByUserId: AppState.currentUser?.uid || null
            });
        } catch (error) {
            console.error('Error notifying cash change:', error);
        }
    },

    /**
     * A recurring bill reminder (RB-13) to each recipient, the writer included. The doc ids are per event and
     * person, so a second phone's write is refused by the rules (an update): that counts as sent. The writer's own
     * doc is looked up first (one read), so their phone never shows an old reminder again.
     * @param {{eventId: string, billId: string, name: string, due: string, stage: string, amount: number, days: number}} r
     * @param {string[]} recipientIds
     * @returns {Promise<boolean>} true when every doc is there (written now or before)
     */
    async notifyBillDue(r, recipientIds) {
        const uid = AppState.currentUser?.uid || '';
        const docs = billDueDocs(r, recipientIds, { uid, name: AppState.userName || '' },
            { read: false, timestamp: firebase.firestore.FieldValue.serverTimestamp() });
        if (!uid || !docs.length) return false;
        const ref = getDb().collection(col('notifications'));
        const mine = docs.find(d => d.data.userId === uid);
        if (mine && (await ref.doc(mine.id).get({ source: 'server' })).exists) return true;
        const results = await Promise.allSettled(docs.map(({ id, data }) => ref.doc(id).set(data)));
        if (results.some(x => x.status === 'fulfilled')) triggerPush(r.eventId);
        return results.every(x => x.status === 'fulfilled' || isPermissionDenied(x.reason));
    },

    /**
     * RB-13 reminders to the owners and (when they see Recurring bills) the managers, one event after another.
     * @param {Array<{eventId: string, billId: string, name: string, due: string, stage: string, amount: number, days: number}>} reminders
     * @param {{managers?: boolean}} [opts]
     * @returns {Promise<string[]>} the event ids now on the server (written now or before)
     */
    async notifyBillsDue(reminders, { managers = true } = {}) {
        const users = await getUsersForNotifications();
        const ids = users.filter(u => u.role === 'owner' || (managers && u.role === 'manager')).map(u => u.id);
        const done = [];
        for (const r of reminders || []) {
            try {
                if (await this.notifyBillDue(r, ids)) done.push(r.eventId);
            } catch (e) {
                console.warn('Bill reminder not sent:', e?.code || e?.message || e);
            }
        }
        return done;
    },

    /**
     * A test notification (Settings › Notifications › Test) to each recipient, the sender included when
     * listed. The caller asks the push sender itself (requestPush), so it can wait for the answer.
     * @param {string[]} recipientIds
     * @returns {Promise<{eventId: string, count: number}>}
     */
    async sendTestNotification(recipientIds) {
        const eventId = newEventId('test');
        const docs = testNotificationDocs(eventId, recipientIds, {
            uid: AppState.currentUser?.uid || '', name: AppState.userName || ''
        }, { read: false, timestamp: firebase.firestore.FieldValue.serverTimestamp() });
        if (docs.length) await writeEach(docs);
        return { eventId, count: docs.length };
    },

    /**
     * Live listener on the user's newest unread notifications
     * (index: userId + read + timestamp desc).
     * @param {string} uid
     * @param {number} limit
     * @param {function(Array<Object>, Array<{type: string, id: string}>, Object): void} onNext
     * @param {function(Error): void} onError
     * @returns {function(): void} unsubscribe
     */
    listenUnreadNotifications(uid, limit, onNext, onError) {
        return getDb().collection(col('notifications'))
            .where('userId', '==', uid)
            .where('read', '==', false)
            .orderBy('timestamp', 'desc')
            .limit(limit)
            .onSnapshot(snapshot => {
                const list = snapshot.docs.map(notificationFromDoc);
                const changes = snapshot.docChanges().map(ch => ({ type: ch.type, id: ch.doc.id }));
                onNext(list, changes, snapshot.metadata || {});
            }, onError);
    },

    /**
     * One page of the user's notifications, newest first (read and unread).
     * `read in [false, true]` lets the existing userId + read + timestamp
     * index serve this query, so no new index has to be deployed.
     * @param {string} uid
     * @param {{limit?: number, after?: Object}} [opts] - `after` = cursor from the previous page
     * @returns {Promise<{items: Array<Object>, cursor: ?Object, hasMore: boolean}>}
     */
    async loadNotificationsPage(uid, { limit = 30, after = null } = {}) {
        let query = getDb().collection(col('notifications'))
            .where('userId', '==', uid)
            .where('read', 'in', [false, true])
            .orderBy('timestamp', 'desc');
        if (after) query = query.startAfter(after);
        const snapshot = await query.limit(limit).get();
        const docs = snapshot.docs;
        return {
            items: docs.map(notificationFromDoc),
            cursor: docs.length ? docs[docs.length - 1] : after,
            hasMore: docs.length === limit
        };
    },

    /**
     * Marks notifications read (batched). Fire-and-forget callers add `.catch`.
     * @param {string[]} ids
     * @returns {Promise<void>}
     */
    async markNotificationsRead(ids) {
        const unique = [...new Set((ids || []).filter(Boolean))];
        if (!unique.length) return;
        const db = getDb();
        const ref = db.collection(col('notifications'));
        for (let i = 0; i < unique.length; i += 450) {
            const batch = db.batch();
            unique.slice(i, i + 450).forEach(id => batch.update(ref.doc(id), { read: true, readAt: Date.now() }));
            await batch.commit();
        }
    },

    /**
     * Marks all of this user's unread notifications read, in bounded pages
     * (`pageSize` docs per batch, at most `maxPages` pages) so a huge backlog
     * can't run away with reads/writes.
     * @param {string} uid
     * @param {{pageSize?: number, maxPages?: number}} [opts]
     * @returns {Promise<number>} number marked read
     */
    async markAllNotificationsRead(uid, { pageSize = 450, maxPages = 3 } = {}) {
        if (!uid) return 0;
        const db = getDb();
        let marked = 0;
        for (let page = 0; page < maxPages; page++) {
            const snapshot = await db.collection(col('notifications'))
                .where('userId', '==', uid)
                .where('read', '==', false)
                .limit(pageSize)
                .get();
            if (snapshot.empty) break;
            const batch = db.batch();
            snapshot.docs.forEach(doc => batch.update(doc.ref, { read: true, readAt: Date.now() }));
            await batch.commit();
            marked += snapshot.size;
            if (snapshot.size < pageSize) break;
        }
        return marked;
    },

    /**
     * Deletes this user's notifications older than `cutoffMs` (at most `max`
     * per run, to keep reads cheap).
     * @param {string} uid
     * @param {number} cutoffMs
     * @param {number} [max=100]
     * @returns {Promise<number>} deleted count
     */
    async deleteOldNotifications(uid, cutoffMs, max = 100) {
        const db = getDb();
        const cutoff = typeof firebase !== 'undefined' && firebase.firestore?.Timestamp?.fromMillis
            ? firebase.firestore.Timestamp.fromMillis(cutoffMs)
            : cutoffMs;
        const snapshot = await db.collection(col('notifications'))
            .where('userId', '==', uid)
            .where('read', 'in', [false, true])
            .where('timestamp', '<', cutoff)
            .orderBy('timestamp', 'desc')
            .limit(max)
            .get();
        if (snapshot.empty) return 0;
        const batch = db.batch();
        snapshot.docs.forEach(doc => batch.delete(doc.ref));
        await batch.commit();
        return snapshot.size;
    }
};
