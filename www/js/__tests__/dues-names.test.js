/**
 * @fileoverview A Dues changes notification (D-115) names the person as Dues shows them (their row's spelling,
 * D-125), as Dues › History and the Statement do, whichever spelling the changed bill has; a merge keeps its two names.
 */
jest.mock('../firebase/repos/user-profiles.js', () => ({ getUsersForNotifications: jest.fn(async () => [{ id: 'o1', role: 'owner' }, { id: 'u1', role: 'staff' }]) }));
jest.mock('../firebase/push-trigger.js', () => ({ triggerPush: jest.fn() }));

import { notifyDueChange } from '../firebase/repos/notifications.js';
import { FirebaseService } from '../firebase/firestore-service.js';
import { AppState } from '../utils/state.js';
import { partyLedger } from '../utils/statements.js';
import { partyDisplayName } from '../utils/dues-history.js';
import { createFakeFirestore } from './__mocks__/fake-firestore.js';

const bills = [
    { id: 'a', billNumber: 'S-1', customerName: 'whaid miya jamel', timestamp: new Date(2026, 11, 1).getTime(), total: 500, payment: { due: 500 } },
    { id: 'b', billNumber: 'S-2', customerName: 'whaid Miya jamel', timestamp: new Date(2026, 11, 5).getTime(), total: 900, payment: { due: 900 } },
    { id: 'c', billNumber: 'S-3', customerName: 'whaid Miya jamel', timestamp: new Date(2026, 11, 9).getTime(), total: 100, payment: { due: 100 } }
];

let fake;
beforeEach(() => {
    fake = createFakeFirestore();
    jest.spyOn(FirebaseService, 'db', 'get').mockReturnValue(fake.db);
    global.firebase = fake.firebase;
    window.getCollection = (n) => n;
    AppState.currentUser = { uid: 'u1' };
    AppState.userName = 'Ravi';
    AppState.retailSalesHistory = bills;
    AppState.salesHistory = [];
    AppState.purchaseHistory = [];
});
afterEach(() => {
    jest.restoreAllMocks();
    delete window.getCollection;
    delete global.firebase;
    AppState.retailSalesHistory = [];
});

test('the display name: most bills\' spelling (then capitals, then newest), as the Dues row; unknown names as given', () => {
    expect(partyDisplayName({ retail: bills }, 'sale', 'whaid miya jamel')).toBe('whaid Miya jamel');
    expect(partyDisplayName({ retail: bills }, 'purchase', 'whaid miya jamel')).toBe('whaid miya jamel');
    expect(partyDisplayName({ retail: bills }, 'sale', '  Someone  New ')).toBe('Someone New');
});

test('the row counts only the bills still owing: closed bills in another spelling don\'t change the name; with none owing, all count', () => {
    const paid = (id) => ({ id, customerName: 'ramesh', timestamp: new Date(2026, 10, 1).getTime(), total: 100, payment: { due: 0 } });
    const list = [paid('p1'), paid('p2'), paid('p3'), { id: 'o', customerName: 'Ramesh', timestamp: new Date(2026, 11, 1).getTime(), total: 50, payment: { due: 50 } }];
    expect(partyDisplayName({ retail: list }, 'sale', 'ramesh')).toBe('Ramesh');
    expect(partyDisplayName({ retail: list.slice(0, 3) }, 'sale', 'RAMESH')).toBe('ramesh');
});

test('a payment on the lower-case bill is told with the row\'s name; a merge keeps its own names', async () => {
    await notifyDueChange({ eventId: 'due-pay-1', action: 'paid', kind: 'retailSales', party: 'whaid miya jamel', amount: 1, left: 499, method: 'cash' });
    await notifyDueChange({ eventId: 'due-merge-1', action: 'merged', kind: 'retailSales', party: 'anil Bhaiya', from: 'anil', amount: 0, count: 2 });
    const docs = [...fake.raw('notifications').values()];
    expect(docs.find(d => d.action === 'paid').party).toBe('whaid Miya jamel');
    expect(docs.find(d => d.action === 'merged')).toMatchObject({ party: 'anil Bhaiya', from: 'anil' });
});

test('the Statement (party ledger) is titled with the same name, not the first bill\'s spelling', () => {
    expect(partyLedger({ retailSales: bills, wholesaleSales: [], purchases: [] }, 'whaid miya jamel', 'customer').name).toBe('whaid Miya jamel');
});
