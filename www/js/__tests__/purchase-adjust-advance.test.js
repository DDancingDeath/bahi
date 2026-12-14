// D-107 (DUE-ADJUST): the purchase save adjusts the supplier's advance after the bill is saved, and says so when it can't.
import { PurchaseManager } from '../modules/purchase.js';
import { FirebaseService } from '../firebase/firestore-service.js';
import { AppState } from '../utils/state.js';
import { addedDueRecord } from '../utils/added-dues.js';

const advance = addedDueRecord({ id: 'a1', party: 'Ramesh', dir: 'theyOwe', amount: 200, mode: 'cash', note: '', at: new Date(), userId: 'u', userName: 'O' });
const bill = { id: 'p1', billNumber: 'P-1', customerName: 'Ramesh', grandTotal: 300, payment: { cash: 100, online: 0, due: 200 } };
const online = Object.getOwnPropertyDescriptor(window.navigator, 'onLine') || Object.getOwnPropertyDescriptor(Object.getPrototypeOf(window.navigator), 'onLine');

describe('purchase.adjustAfterSave (DUE-ADJUST)', () => {
    beforeEach(() => {
        AppState.retailSalesHistory = [advance];
        AppState.salesHistory = [];
        FirebaseService.adjustAdvance = jest.fn().mockResolvedValue({});
    });
    afterEach(() => {
        if (online) Object.defineProperty(Object.getPrototypeOf(window.navigator), 'onLine', online);
    });

    test('settles min(advance, the bill\'s due) in one call; nothing when there is no advance', async () => {
        await expect(PurchaseManager.adjustAfterSave(bill)).resolves.toEqual({ amount: 200, missed: null });
        expect(FirebaseService.adjustAdvance).toHaveBeenCalledWith({ id: 'p1' }, [{ id: 'a1', part: 200 }], expect.objectContaining({ id: 'adj_p1' }), expect.objectContaining({ id: 'adj_p1' }));
        AppState.retailSalesHistory = [];
        await expect(PurchaseManager.adjustAfterSave(bill)).resolves.toEqual({ amount: 0, missed: null });
    });

    test('offline or refused: nothing adjusted, and the message for the save\'s one toast says so', async () => {
        FirebaseService.adjustAdvance = jest.fn().mockRejectedValue(Object.assign(new Error('x'), { code: 'exceeds-due' }));
        const failed = await PurchaseManager.adjustAfterSave(bill);
        expect(failed.amount).toBe(0);
        expect(failed.missed).toMatch(/advance \(₹200\) was not adjusted/);
        Object.defineProperty(Object.getPrototypeOf(window.navigator), 'onLine', { configurable: true, get: () => false });
        const offline = await PurchaseManager.adjustAfterSave(bill);
        expect(offline.missed).toMatch(/No internet/);
    });
});
