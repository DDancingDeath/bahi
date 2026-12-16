/**
 * @fileoverview D-107 on the server's copy: an adjusted bill is never edited (even when the editor's copy had no
 * adjustment yet), and a retried Add due returns what the server holds under its id, never a different due.
 */
import { FirebaseService } from '../firebase/firestore-service.js';
import { AppState } from '../utils/state.js';
import { addedDueRecord, adjustUpdate } from '../utils/added-dues.js';
import { createFakeFirestore } from './__mocks__/fake-firestore.js';
import { AddedDueSheet } from '../ui/added-due-sheet.js';
import { UIManager } from '../ui/ui-manager.js';
import { AuditService } from '../services/audit.js';

let fake;

beforeEach(() => {
    fake = createFakeFirestore();
    global.firebase = fake.firebase;
    FirebaseService.cleanup();
    AppState.currentUser = { uid: 'u1' };
    AppState.userName = 'Owner';
    AppState.userRole = 'owner';
    jest.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(true);
});

afterEach(() => {
    jest.restoreAllMocks();
    FirebaseService.cleanup();
});

const purchase = (over = {}) => ({
    id: 'p1', billNumber: 'P-1', type: 'purchase', isPurchase: true,
    date: '2026-12-14T10:00:00.000Z', timestamp: 1797242400000,
    items: [{ itemId: 'rice', name: 'Rice', qty: 10, rate: 30, total: 300, weights: [10] }],
    billTotal: 300, laborCharges: 0, grandTotal: 300, amountPayable: 300,
    cashPayment: 100, onlinePayment: 0, customerName: 'Ramesh', comments: '',
    payment: { cash: 100, online: 0, due: 200, total: 100 },
    ...over
});
const due = (over = {}) => addedDueRecord({
    id: 'd1', party: 'Ramesh', dir: 'theyOwe', amount: 5000, mode: 'cash', note: 'advance', at: new Date(1797242400000), userId: 'u1', userName: 'Owner', ...over
});

describe('an adjusted bill is not edited (D-107, checked in the save transaction)', () => {
    test('refused with code "adjusted" when the server copy has an adjustment the editor\'s copy did not have', async () => {
        const opened = purchase();
        await FirebaseService.savePurchase(opened, { retry: false });
        // Another phone adjusts the advance on it after this phone opened the edit
        const { update } = adjustUpdate(opened, 200, { id: 'adj_p1', at: Date.now(), kind: 'adjust', amount: 200, cash: 0, online: 0 });
        await fake.db.collection('purchases').doc('p1').update(update);
        const edited = { ...opened, comments: 'changed', grandTotal: 400 };
        await expect(FirebaseService.updatePurchase(edited, { reason: '' })).rejects.toMatchObject({ code: 'adjusted' });
        expect(fake.raw('purchases').get('p1')).toMatchObject({ grandTotal: 300, payment: { due: 0, adjusted: 200 } });
    });

    test('an added due with an adjustment on it can still be changed by its own sheet', async () => {
        const record = due();
        await FirebaseService.createAddedDue('retailSales', { ...record });
        const { update } = adjustUpdate(record, 2000, { id: 'adj_p1_1', at: Date.now(), kind: 'adjust', amount: 2000, cash: 0, online: 0 });
        await fake.db.collection('retailSales').doc('d1').update(update);
        const stored = { ...fake.raw('retailSales').get('d1'), id: 'd1' };
        await expect(FirebaseService.updateRetailSale({ ...stored, addedDue: { mode: 'cash', note: 'changed' } }, { reason: '' })).resolves.toBeTruthy();
        expect(fake.raw('retailSales').get('d1').addedDue.note).toBe('changed');
    });
});

describe('Add due retried after a lost answer (DUE-ADD)', () => {
    test('the same due again: nothing written twice, and the stored record comes back', async () => {
        const first = await FirebaseService.createAddedDue('retailSales', { ...due() });
        const again = await FirebaseService.createAddedDue('retailSales', { ...due() });
        expect(fake.raw('retailSales').size).toBe(1);
        expect(again).toMatchObject({ id: 'd1', total: 5000, customerName: 'Ramesh', addedDue: { mode: 'cash', note: 'advance' } });
        expect(again.total).toBe(first.total);
    });

    test('a different due under the id is refused, never confirmed as saved', async () => {
        await FirebaseService.createAddedDue('retailSales', { ...due() });
        await expect(FirebaseService.createAddedDue('retailSales', { ...due({ amount: 7000 }) })).rejects.toMatchObject({ code: 'id-taken' });
        await expect(FirebaseService.createAddedDue('retailSales', { ...due({ note: 'other' }) })).rejects.toMatchObject({ code: 'id-taken' });
        expect(fake.raw('retailSales').get('d1')).toMatchObject({ total: 5000, addedDue: { note: 'advance' } });
    });
});

describe('Add due retried after the due was changed or deleted on Dues (DUE-ADD)', () => {
    test('saved, then edited or deleted: "changed-since" (saved, never a second due), not "id-taken"', async () => {
        await FirebaseService.createAddedDue('retailSales', { ...due() });
        await fake.db.collection('retailSales').doc('d1').update({ total: 6000, editCount: 1 });
        await expect(FirebaseService.createAddedDue('retailSales', { ...due() })).rejects.toMatchObject({ code: 'changed-since' });
        await fake.db.collection('retailSales').doc('d1').update({ total: 5000, editCount: 0, voided: true });
        await expect(FirebaseService.createAddedDue('retailSales', { ...due() })).rejects.toMatchObject({ code: 'changed-since' });
        // Another person's due under the id is still not this one
        await expect(FirebaseService.createAddedDue('retailSales', { ...due({ userId: 'u2' }) })).rejects.toMatchObject({ code: 'id-taken' });
    });
});
describe('Add due sheet: a save with no answer is frozen until its outcome is known', () => {
    const $ = (id) => document.getElementById(id);
    const fill = ({ party = 'Ramesh', amount = '5000', note = 'advance' } = {}) => {
        $('addDueParty').value = party;
        $('addDueAmount').value = amount;
        $('addDueNote').value = note;
        document.querySelector('[data-due-mode="cash"]').click();
    };
    let create;
    beforeEach(() => {
        document.body.innerHTML = '';
        AppState.settings = {};
        window.app = { outstanding: { afterAddedDue: jest.fn() } };
        jest.spyOn(UIManager, 'showToast').mockImplementation(() => {});
        jest.spyOn(UIManager, 'showLoading').mockImplementation(() => {});
        jest.spyOn(UIManager, 'hideLoading').mockImplementation(() => {});
        jest.spyOn(AuditService, 'entry').mockImplementation((action, data) => ({ action, ...data }));
        jest.spyOn(console, 'error').mockImplementation(() => {});
        create = jest.spyOn(FirebaseService, 'createAddedDue');
        AddedDueSheet.pending = null;
    });
    afterEach(() => {
        AddedDueSheet.close();
        AddedDueSheet.pending = null;
        delete window.app;
    });

    test('lost answer → fields locked; the next Save sends exactly the same due, and the stored one is confirmed', async () => {
        create.mockRejectedValueOnce(Object.assign(new Error('offline'), { code: 'unavailable' }));
        AddedDueSheet.open();
        fill();
        expect(await AddedDueSheet.save()).toBe(false);
        const first = create.mock.calls[0][1];
        expect(AddedDueSheet.pending.record.id).toBe(first.id);
        expect($('addDueAmount').disabled).toBe(true);
        expect($('addDueParty').readOnly).toBe(true);
        expect($('addDuePending')).not.toBeNull();
        // Typing into the locked box (or reopening the sheet) changes nothing that is sent
        $('addDueAmount').value = '7000';
        AddedDueSheet.close();
        AddedDueSheet.open();
        expect($('addDueAmount').value).toBe('5000');
        $('addDueAmount').value = '7000';
        create.mockImplementationOnce(async () => ({ ...first, total: 5000, createdAt: 1 }));
        expect(await AddedDueSheet.save()).toBe(true);
        const second = create.mock.calls[1][1];
        expect(second).toEqual(first);
        expect(AddedDueSheet.pending).toBeNull();
        expect(UIManager.showToast).toHaveBeenLastCalledWith(expect.stringContaining('₹5,000'));
    });

    test('the pending due was saved and changed on Dues since: the sheet closes and says so, nothing new is sent', async () => {
        create.mockRejectedValueOnce(Object.assign(new Error('offline'), { code: 'unavailable' }));
        AddedDueSheet.open();
        fill();
        await AddedDueSheet.save();
        create.mockRejectedValueOnce(Object.assign(new Error('changed'), { code: 'changed-since' }));
        expect(await AddedDueSheet.save()).toBe(false);
        expect(AddedDueSheet.pending).toBeNull();
        expect(document.getElementById('addDueSheet')).toBeNull();
        expect(UIManager.showToast).toHaveBeenLastCalledWith(expect.stringContaining('saved before'), 'warning');
        AddedDueSheet.open();
        expect($('addDueAmount').value).toBe('');
        expect(create).toHaveBeenCalledTimes(2);
    });
    test('a refusal is a known outcome: nothing frozen, the fields can be changed and sent as a new due', async () => {
        create.mockRejectedValueOnce(Object.assign(new Error('no'), { code: 'permission-denied' }));
        AddedDueSheet.open();
        fill();
        await AddedDueSheet.save();
        expect(AddedDueSheet.pending).toBeNull();
        expect($('addDueAmount').disabled).toBe(false);
        create.mockImplementationOnce(async (k, r) => r);
        fill({ amount: '6000' });
        expect(await AddedDueSheet.save()).toBe(true);
        expect(create.mock.calls[1][1].total).toBe(6000);
        expect(create.mock.calls[1][1].id).not.toBe(create.mock.calls[0][1].id);
    });
});