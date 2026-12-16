/**
 * @fileoverview Dues changes (D-115): who is told (the owners, never the doer), one doc per owner per action, the bell
 * text for each change (payments part or full, clears, write-offs, added dues, adjustments, bill edits / deletes), and
 * where a tap goes; the bill edit and delete hooks notify only when the due moved.
 */
jest.mock('../firebase/repos/notifications.js', () => ({ notifyBigBill: jest.fn(), notifyDueChange: jest.fn(async () => 1) }));

import {
    DUE_CHANGE_TYPE, dueChangeDocs, dueChangeRecipients, dueChangeTarget, dueChangeText, dueMoved
} from '../utils/due-change.js';
import { describeNotification, updateKindsFor, wantsUpdate } from '../utils/notification-format.js';
import { notifyDueChange } from '../firebase/repos/notifications.js';
import { updateBillChecked, voidBillDoc } from '../firebase/repos/bill-edit.js';
import { FirebaseService } from '../firebase/firestore-service.js';
import { AppState } from '../utils/state.js';
import { createFakeFirestore } from './__mocks__/fake-firestore.js';

const USERS = [{ id: 'o1', role: 'owner' }, { id: 'o2', role: 'owner' }, { id: 'm1', role: 'manager' }, { id: 's1', role: 'staff' }];
const actor = { uid: 's1', name: 'Ravi' };

describe('who is told', () => {
    test('every owner but the doer; never managers or members', () => {
        expect(dueChangeRecipients(USERS, 's1')).toEqual(['o1', 'o2']);
        expect(dueChangeRecipients(USERS, 'o1')).toEqual(['o2']);
        expect(dueChangeRecipients([{ id: 'o1', role: 'owner' }], 'o1')).toEqual([]);
    });

    test('one doc per owner for one action, its own event id, never to the doer', () => {
        const docs = dueChangeDocs({ eventId: 'due-e1', action: 'cleared', kind: 'retailSales', party: ' Ramesh  Kumar ', amount: 1595, method: 'cash', count: 4, date: '2026-12-16' },
            ['o1', 'o2', 's1'], actor, { read: false });
        expect(docs.map(d => d.id)).toEqual(['due-e1_o1', 'due-e1_o2']);
        expect(docs[0].data).toEqual({ type: DUE_CHANGE_TYPE, action: 'cleared', kind: 'retailSales', party: 'Ramesh Kumar', amount: 1595, date: '2026-12-16',
            method: 'cash', count: 4, changedBy: 'Ravi', changedByUserId: 's1', userId: 'o1', eventKey: 'due-e1', read: false });
        expect(dueChangeDocs({ eventId: 'x', action: 'nope', kind: 'retailSales' }, ['o1'], actor)).toEqual([]);
        expect(dueChangeDocs({ eventId: 'x', action: 'paid', kind: 'users' }, ['o1'], actor)).toEqual([]);
    });

    test('the owner\'s switch: on by default for owners, offered only to owners', () => {
        expect(updateKindsFor('owner').dueChange).toBe(true);
        expect(updateKindsFor('manager').dueChange).toBe(false);
        const n = { type: DUE_CHANGE_TYPE };
        expect(wantsUpdate(n, {})).toBe(true);
        expect(wantsUpdate(n, { dueChange: false })).toBe(false);
    });
});

describe('the text', () => {
    const n = (extra) => ({ type: DUE_CHANGE_TYPE, changedBy: 'Ravi', party: 'Ramesh', kind: 'retailSales', amount: 2000, ...extra });
    test.each([
        [{ action: 'paid', left: 500, method: 'cash' }, 'Ravi received ₹2,000 from Ramesh (cash) · ₹500 still due', 'Ravi ने Ramesh से ₹2,000 लिए (नकद) · ₹500 बाकी'],
        [{ action: 'paid', left: 0, method: 'online' }, 'Ravi received ₹2,000 from Ramesh (online) · cleared', 'Ravi ने Ramesh से ₹2,000 लिए (ऑनलाइन) · चुकता'],
        [{ action: 'paid', left: 300, method: 'split', kind: 'purchases', count: 3 }, 'Ravi paid Ramesh ₹2,000 (cash + online) · ₹300 still due · 3 dues', 'Ravi ने Ramesh को ₹2,000 दिए (नकद + ऑनलाइन) · ₹300 बाकी · 3 बकाया'],
        [{ action: 'cleared', method: 'cash', count: 4 }, "Ravi cleared Ramesh's due ₹2,000 (cash) · 4 dues", 'Ravi ने Ramesh का बकाया ₹2,000 चुकता किया (नकद) · 4 बकाया'],
        [{ action: 'written_off' }, "Ravi wrote off Ramesh's ₹2,000 as loss", 'Ravi ने Ramesh के ₹2,000 नुकसान मानकर माफ़ किए'],
        [{ action: 'added' }, 'Ravi added a due: Ramesh owes ₹2,000', 'Ravi ने बकाया जोड़ा: Ramesh को ₹2,000 देने हैं'],
        [{ action: 'added', kind: 'purchases' }, 'Ravi added a due: the shop owes Ramesh ₹2,000', 'Ravi ने बकाया जोड़ा: दुकान पर Ramesh के ₹2,000 बाकी'],
        [{ action: 'edited', before: 1500 }, "Ravi changed Ramesh's added due ₹1,500 → ₹2,000", 'Ravi ने Ramesh का जोड़ा गया बकाया बदला: ₹1,500 → ₹2,000'],
        [{ action: 'deleted' }, "Ravi deleted Ramesh's added due of ₹2,000", 'Ravi ने Ramesh का जोड़ा गया बकाया ₹2,000 हटाया'],
        [{ action: 'adjusted', kind: 'purchases', left: 500 }, "Ravi adjusted ₹2,000 of Ramesh's advance on a purchase bill · ₹500 still due", 'Ravi ने Ramesh के एडवांस से ₹2,000 खरीद बिल में काटे · ₹500 बाकी'],
        [{ action: 'bill_edited', before: 2500, billNo: 'S1' }, "Ravi edited Ramesh's bill S1: due ₹2,500 → ₹2,000", 'Ravi ने Ramesh का बिल S1 बदला: बकाया ₹2,500 → ₹2,000'],
        [{ action: 'bill_deleted', billNo: 'S1' }, "Ravi deleted Ramesh's bill S1 with ₹2,000 due", 'Ravi ने Ramesh का बिल S1 हटाया (₹2,000 बाकी था)']
    ])('%p', (extra, en, hi) => {
        expect(dueChangeText(n(extra))).toEqual({ en, hi });
        expect(describeNotification(n(extra))).toMatchObject({ en, hi, who: '' });
    });

    test('a tap opens Dues on that party, on its list', () => {
        expect(dueChangeTarget(n({ kind: 'purchases' }))).toEqual({ tab: 'due', filter: 'purchase', party: 'Ramesh' });
        expect(describeNotification(n({ action: 'paid', kind: 'wholesaleSales' })).target).toEqual({ tab: 'due', filter: 'sale', party: 'Ramesh' });
    });
});

describe('bill edits and deletes', () => {
    let fake;
    beforeEach(() => {
        fake = createFakeFirestore();
        jest.spyOn(FirebaseService, 'db', 'get').mockReturnValue(fake.db);
        global.firebase = fake.firebase;
        window.getCollection = (c) => c;
        AppState.currentUser = { uid: 's1' };
        AppState.userName = 'Ravi';
        notifyDueChange.mockClear();
    });
    afterEach(() => {
        jest.restoreAllMocks();
        delete global.firebase;
        delete window.getCollection;
    });
    const bill = { id: 'r1', billNumber: 'S1', customerName: 'Ramesh', total: 1000, items: [], payment: { cash: 400, online: 0, due: 600, total: 400 } };

    test('dueMoved: more than half a paisa', () => {
        expect(dueMoved(600, 600.004)).toBe(false);
        expect(dueMoved(600, 500)).toBe(true);
    });

    test('an edit that changes the due notifies (before → after); one that does not, nothing', async () => {
        fake.seed('retailSales', [bill]);
        await updateBillChecked('retailSales', { ...bill, payment: { cash: 400, online: 0, due: 600, total: 400 }, comments: 'note' });
        expect(notifyDueChange).not.toHaveBeenCalled();
        await updateBillChecked('retailSales', { ...bill, total: 900, payment: { cash: 400, online: 0, due: 500, total: 400 } });
        expect(notifyDueChange).toHaveBeenCalledTimes(1);
        expect(notifyDueChange.mock.calls[0][0]).toMatchObject({ action: 'bill_edited', kind: 'retailSales', party: 'Ramesh', amount: 500, before: 600, billId: 'r1', billNo: 'S1' });
    });

    test('deleting a bill with a due notifies; one paid in full does not', async () => {
        fake.seed('retailSales', [bill, { ...bill, id: 'r2', payment: { cash: 1000, online: 0, due: 0, total: 1000 } }]);
        await voidBillDoc('retailSales', { id: 'r1' }, '');
        expect(notifyDueChange.mock.calls[0][0]).toMatchObject({ action: 'bill_deleted', amount: 600, eventId: 'due-del-retailSales-r1' });
        await voidBillDoc('retailSales', { id: 'r2' }, '');
        expect(notifyDueChange).toHaveBeenCalledTimes(1);
    });
});
