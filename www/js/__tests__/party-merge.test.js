/**
 * @fileoverview Dues › Merge into… and "Same person?" (D-119): which names look alike (the owner's screenshots),
 * the rename batch (a name-only bill edit with its edit record, a few bills per transaction, amounts unchanged),
 * a retry after a partial failure moving only the rest, and the Dues page: one row with the summed due afterwards,
 * "Not the same" hiding the card, members never offered it.
 */
import { OutstandingManager } from '../modules/outstanding.js';
import { FirebaseService } from '../firebase/firestore-service.js';
import { AuditService } from '../services/audit.js';
import { UIManager } from '../ui/ui-manager.js';
import { PartyMergeSheet } from '../ui/party-merge-sheet.js';
import { AppState } from '../utils/state.js';
import { partyNameKey } from '../utils/parties.js';
import { likelyDuplicatePair, partyPairKey, partySimilarity, rankMergeTargets } from '../utils/party-match.js';
import { MERGE_CHUNK, mergeSpellings, mergeStep, mergeUpdate } from '../utils/party-merge.js';
import { addedDueRecord } from '../utils/added-dues.js';
import { createFakeFirestore } from './__mocks__/fake-firestore.js';
import * as Notes from '../firebase/repos/notifications.js';
import { dueChangeDocs, dueChangeText } from '../utils/due-change.js';

const DAY = (d) => new Date(2026, 9, d, 9, 0, 0);
const bill = (id, name, total, due, day, extra = {}) => ({
    id, billNumber: id.toUpperCase(), customerName: name, date: DAY(day).toISOString(), timestamp: DAY(day).getTime(),
    total, items: [{ name: 'Wheat', qty: 10, rate: total / 10, total }], cashPayment: total - due,
    payment: { cash: total - due, online: 0, due, total: total - due }, ...extra
});
const ANIL = 'Anil bhaiya';
const ANIL_A = 'Anil Bhaiya Aadhat';

describe('Same person? which names look alike (D-119)', () => {
    test('the owner\'s pairs look alike; Raju bhaiya and Nirdos bhaiya do not', () => {
        expect(partySimilarity('Anil bhaiya', 'Anil Bhaiya Aadhat')).toBe(1);
        expect(partySimilarity('vishnu bhaiya', 'Vishun bhaiya')).toBe(2);
        expect(partySimilarity('Raju bhaiya', 'Nirdos bhaiya')).toBe(Infinity);
    });

    test('Hindi / English, spacing, case and honorifics are the same name; one name is never a pair with itself', () => {
        expect(partySimilarity('Ramesh Kumar', 'RameshKumar Ji')).toBe(0);
        expect(partySimilarity('Sita Devi', 'सीता देवी')).toBe(0);
        expect(partySimilarity('Ramesh', '  ramesh ')).toBe(Infinity);
        // a different first word, or a different letter that is not a slip, is another person
        expect(partySimilarity('Kumar', 'Raju Kumar')).toBe(Infinity);
        expect(partySimilarity('Ramesh', 'Rakesh')).toBe(Infinity);
        expect(partySimilarity('Anil', 'Sunil')).toBe(Infinity);
        expect(partySimilarity('Ram', 'Rom')).toBe(Infinity);
    });

    test('one pair at a time: the closest, with the larger due first; a pair told "Not the same" is never suggested', () => {
        const parties = [
            { key: partyNameKey('Raju bhaiya'), name: 'Raju bhaiya', total: 900 },
            { key: partyNameKey(ANIL), name: ANIL, total: 300 },
            { key: partyNameKey(ANIL_A), name: ANIL_A, total: 1200 },
            { key: partyNameKey('vishnu bhaiya'), name: 'vishnu bhaiya', total: 50 },
            { key: partyNameKey('Vishun bhaiya'), name: 'Vishun bhaiya', total: 70 },
            { key: partyNameKey('Nirdos bhaiya'), name: 'Nirdos bhaiya', total: 10 }
        ];
        const first = likelyDuplicatePair(parties);
        expect([first.a.name, first.b.name]).toEqual([ANIL_A, ANIL]);
        const next = likelyDuplicatePair(parties, [partyPairKey(ANIL, ANIL_A)]);
        expect([next.a.name, next.b.name]).toEqual(['Vishun bhaiya', 'vishnu bhaiya']);
        expect(likelyDuplicatePair(parties, [partyPairKey(ANIL, ANIL_A), partyPairKey('Vishun bhaiya', 'vishnu bhaiya')])).toBeNull();
    });

    test('the picker: the names most like it first, then by name; the search keeps matching names', () => {
        const parties = ['Zafar', ANIL_A, 'Bharat', ANIL, 'Anita'].map(n => ({ key: partyNameKey(n), name: n }));
        expect(rankMergeTargets(parties, ANIL).map(p => p.name)).toEqual([ANIL_A, 'Anita', 'Bharat', 'Zafar']);
        expect(rankMergeTargets(parties, ANIL, 'bhar').map(p => p.name)).toEqual(['Bharat']);
    });
});

describe('Dues changes: the owners hear of a merge (D-119)', () => {
    test('"{who} merged {A} into {B} (N bills, ₹X)" in both languages; the tap opens B', () => {
        const [doc] = dueChangeDocs({ eventId: 'due-merge-1', action: 'merged', kind: 'retailSales', party: ANIL_A, from: ANIL, amount: 2400, count: 3, date: '2026-12-16' },
            ['o2'], { uid: 'm1', name: 'Ravi' });
        expect(doc.data).toMatchObject({ type: 'due_change', action: 'merged', party: ANIL_A, from: ANIL, amount: 2400, count: 3, userId: 'o2' });
        expect(dueChangeText(doc.data)).toEqual({
            en: `Ravi merged ${ANIL} into ${ANIL_A} (3 bills, ₹2,400)`,
            hi: `Ravi ने ${ANIL} को ${ANIL_A} में मिलाया (3 बिल, ₹2,400)`
        });
        expect(dueChangeText({ ...doc.data, count: undefined }).en).toBe(`Ravi merged ${ANIL} into ${ANIL_A} (1 bill, ₹2,400)`);
    });
});

describe('the rename batch (D-119)', () => {
    let fake;
    beforeEach(() => {
        fake = createFakeFirestore();
        global.firebase = fake.firebase;
        window.getCollection = (n) => n;
        AppState.currentUser = { uid: 'm1' };
        AppState.userName = 'Manager';
        jest.spyOn(console, 'error').mockImplementation(() => {});
    });
    afterEach(() => {
        jest.restoreAllMocks();
        delete global.firebase;
        delete window.getCollection;
    });

    test('mergeSpellings: every stored spelling of the party and the shown name\'s case variants; mergeStep skips deleted and moved bills', () => {
        const key = partyNameKey(ANIL);
        expect(mergeSpellings([{ customerName: 'anil  bhaiya' }, { customerName: 'Ravi' }], key, ANIL).sort())
            .toEqual(['ANIL BHAIYA', 'Anil Bhaiya', 'Anil bhaiya', 'anil  bhaiya', 'anil bhaiya'].sort());
        expect(mergeStep({ customerName: ANIL }, key)).toBe('rename');
        expect(mergeStep({ customerName: ANIL, voided: true }, key)).toBe('skip');
        expect(mergeStep({ customerName: ANIL_A }, key)).toBe('skip');
    });

    test('mergeUpdate: an old "Name - Number" bill keeps its number as customerPhone when it has none (D-123)', () => {
        const old = { customerName: 'Anil - 9876543210', editCount: 1 };
        expect(mergeUpdate(old, ANIL, 5).fields).toEqual({ customerName: ANIL, editCount: 2, clientVersion: 5, customerPhone: '9876543210' });
        expect(mergeUpdate({ ...old, customerPhone: '9111111111' }, ANIL, 5).fields).not.toHaveProperty('customerPhone');
        expect(mergeUpdate(old, 'Anil Bhai - 9876543210', 5).fields).not.toHaveProperty('customerPhone');
        expect(mergeUpdate({ customerName: ANIL_A }, ANIL, 5).fields).toEqual({ customerName: ANIL, editCount: 1, clientVersion: 5 });
        expect(Object.keys(mergeUpdate(old, ANIL, 5).changes.fields || mergeUpdate(old, ANIL, 5).changes)).not.toContain('customerPhone');
    });

    test('every bill of the party, open and settled, sales and purchases, an added due and an adjusted one, gets the exact name; amounts and payments stay; one edit record each; 5 bills a transaction', async () => {
        const retail = [
            bill('r1', ANIL, 1000, 400, 2),
            bill('r2', 'anil  bhaiya', 500, 0, 3, { cleared: true }),
            addedDueRecord({ id: 'ad1', party: ANIL, dir: 'theyOwe', amount: 300, mode: 'none', note: '', at: DAY(4), userId: 'o', userName: 'O' }),
            bill('r9', 'Ravi', 200, 200, 4),
            bill('rv', ANIL, 100, 100, 5, { voided: true })
        ];
        const purchases = [1, 2, 3, 4, 5].map(i => bill(`p${i}`, ANIL, 1000, 100, i, { payments: [{ id: 'a', kind: 'adjust', amount: 50 }] }));
        fake.seed('retailSales', retail);
        fake.seed('purchases', purchases);
        fake.seed('wholesaleSales', [bill('w1', 'ANIL BHAIYA', 800, 800, 6, { editCount: 2 })]);
        const before = JSON.parse(JSON.stringify([...fake.raw('retailSales').entries(), ...fake.raw('purchases').entries()]));
        const found = await FirebaseService.findPartyBills(mergeSpellings(retail, partyNameKey(ANIL), ANIL));
        expect(found.map(x => x.id).sort()).toEqual(['ad1', 'p1', 'p2', 'p3', 'p4', 'p5', 'r1', 'r2', 'w1']);
        const tx = jest.spyOn(fake.db, 'runTransaction');
        const audit = AuditService.entry('PARTY_MERGE', { from: ANIL, to: ANIL_A });
        const { renamed, error } = await FirebaseService.renamePartyBills(found, { fromKey: partyNameKey(ANIL), toName: ANIL_A, reason: `Merged into ${ANIL_A}`, audit });
        expect(error).toBeNull();
        expect(renamed).toHaveLength(9);
        expect(tx).toHaveBeenCalledTimes(Math.ceil(9 / MERGE_CHUNK));
        before.forEach(([id, was]) => {
            const now = fake.raw(id.startsWith('p') ? 'purchases' : 'retailSales').get(id);
            if (id === 'r9' || id === 'rv') return expect(now).toEqual(was);
            const { customerName, editCount, clientVersion, ...rest } = now;
            const { customerName: old, editCount: oldCount, clientVersion: oldVersion, ...restBefore } = was;
            expect([customerName, editCount, clientVersion]).toEqual([ANIL_A, 1, FirebaseService.CLIENT_VERSION]);
            expect(rest).toEqual(restBefore);
            expect(fake.raw(`${id.startsWith('p') ? 'purchases' : 'retailSales'}/${id}/edits`).get('1')).toMatchObject({
                n: 1, by: 'm1', byName: 'Manager', reason: `Merged into ${ANIL_A}`, fields: { customerName: { before: old, after: ANIL_A } }
            });
        });
        expect(fake.raw('wholesaleSales').get('w1')).toMatchObject({ customerName: ANIL_A, editCount: 3 });
        expect(fake.raw('wholesaleSales/w1/edits').get('3').fields).toEqual({ customerName: { before: 'ANIL BHAIYA', after: ANIL_A } });
        const audits = [...fake.raw('auditLogs').values()];
        expect(audits.map(a => a.details.bills)).toEqual([5, 4]);
        expect(audits[0]).toMatchObject({ action: 'PARTY_MERGE', details: { from: ANIL, to: ANIL_A } });
    });

    test('a failure partway stops there; trying again moves only what still has the old name, never an edit twice', async () => {
        const purchases = Array.from({ length: 12 }, (_, i) => bill(`p${i}`, ANIL, 100, 100, (i % 9) + 1));
        fake.seed('purchases', purchases);
        const items = purchases.map(p => ({ collKey: 'purchases', id: p.id }));
        const run = fake.db.runTransaction.bind(fake.db);
        let calls = 0;
        jest.spyOn(fake.db, 'runTransaction').mockImplementation((fn) => (++calls === 2
            ? Promise.reject(Object.assign(new Error('denied'), { code: 'permission-denied' })) : run(fn)));
        const opts = { fromKey: partyNameKey(ANIL), toName: ANIL_A, reason: 'r', audit: null };
        const first = await FirebaseService.renamePartyBills(items, opts);
        expect(first.renamed).toHaveLength(5);
        expect(first.error.code).toBe('permission-denied');
        expect([...fake.raw('purchases').values()].filter(b => b.customerName === ANIL_A)).toHaveLength(5);
        const again = await FirebaseService.renamePartyBills(items, opts);
        expect(again.error).toBeNull();
        expect(again.renamed).toHaveLength(7);
        expect([...fake.raw('purchases').values()].every(b => b.customerName === ANIL_A && b.editCount === 1)).toBe(true);
    });
});

describe('Dues page: Merge into… and the Same person? card (D-119)', () => {
    const DUE_DOM = '<div id="due"><div id="dueGroups"></div><div id="dueAging"></div><div id="dueList"></div></div>';
    let fake;
    let toast;
    beforeEach(() => {
        jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
        jest.setSystemTime(new Date(2026, 9, 21, 10, 0, 0));
        fake = createFakeFirestore();
        jest.spyOn(FirebaseService, 'db', 'get').mockReturnValue(fake.db);
        global.firebase = fake.firebase;
        window.getCollection = (n) => n;
        jest.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(true);
        toast = jest.spyOn(UIManager, 'showToast').mockImplementation(() => {});
        jest.spyOn(UIManager, 'hapticFeedback').mockImplementation(() => {});
        jest.spyOn(console, 'error').mockImplementation(() => {});
        AppState.currentUser = { uid: 'o1' };
        AppState.userName = 'Owner';
        AppState.userRole = 'owner';
        AppState.settings = { notSameParties: [] };
        AppState.currentDueFilter = 'sale';
        Object.assign(OutstandingManager, { agingBucket: null, partyFilter: null, dueGroup: 'all' });
        PartyMergeSheet.reset();
        document.body.innerHTML = DUE_DOM;
        const retail = [bill('r1', ANIL, 1000, 400, 2), bill('r2', ANIL_A, 900, 600, 10), bill('r3', ANIL_A, 300, 0, 12), bill('r4', 'Raju bhaiya', 200, 200, 3)];
        fake.seed('retailSales', retail);
        fake.seed('settings', [{ id: 'app', laborRate: 6 }]);
        AppState.retailSalesHistory = JSON.parse(JSON.stringify(retail));
        AppState.salesHistory = [];
        AppState.purchaseHistory = [];
    });
    afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
        delete window.getCollection;
        delete global.firebase;
        AppState.retailSalesHistory = [];
    });

    const card = () => document.querySelector('#dueAging [data-same-person]');
    const rowOf = (name) => [...document.querySelectorAll('#dueAgingParties .aging-party')].find(r => r.querySelector('.aging-party-name').firstChild.textContent.trim() === name);

    test('the owner sees the card and ⋯ › Merge into…; a member sees neither', () => {
        OutstandingManager.renderDue();
        expect(card().textContent).toContain('Same person?');
        expect(card().textContent).toContain(`${ANIL_A} / ${ANIL}`);
        expect(rowOf(ANIL).querySelector('[data-merge-party]').textContent).toContain('Merge into…');
        AppState.userRole = 'staff';
        OutstandingManager.renderDue();
        expect(card()).toBeNull();
        expect(document.querySelector('[data-merge-party]')).toBeNull();
    });

    test('Merge: "Move 1 bill (₹400) from A to B?", then one row with the summed due and both bills under it', async () => {
        OutstandingManager.renderDue();
        jest.spyOn(PartyMergeSheet, 'pick').mockImplementation(async ({ parties }) => parties.find(p => p.name === ANIL_A));
        let asked = '';
        jest.spyOn(UIManager, 'showModalWithHtml').mockImplementation(async (html) => { asked = html; return true; });
        const notify = jest.spyOn(Notes, 'notifyDueChange').mockResolvedValue(1);
        expect(await OutstandingManager.mergeParty(partyNameKey(ANIL))).toBe(true);
        expect(notify).toHaveBeenCalledTimes(1);
        expect(notify.mock.calls[0][0]).toMatchObject({ action: 'merged', kind: 'retailSales', party: ANIL_A, from: ANIL, amount: 400, count: 1 });
        expect(asked).toContain(`Move 1 bill (₹400) from ${ANIL} to ${ANIL_A}?`);
        expect(fake.raw('retailSales').get('r1')).toMatchObject({ customerName: ANIL_A, total: 1000, payment: { due: 400 } });
        expect(toast).toHaveBeenLastCalledWith(`✓ 1 bill moved from ${ANIL} to ${ANIL_A}`, 'success');
        // What the listener brings back: the bill under the new name
        AppState.retailSalesHistory = [...fake.raw('retailSales').entries()].map(([id, b]) => ({ id, ...b }));
        OutstandingManager.renderDue();
        expect(rowOf(ANIL)).toBeUndefined();
        expect(rowOf(ANIL_A).querySelector('.aging-party-total').textContent).toBe('₹1,000');
        expect(card()).toBeNull();
        OutstandingManager.openParty(partyNameKey(ANIL_A));
        expect([...document.querySelectorAll('#dueList [data-history-item] .due-bill-no')].map(b => b.textContent.trim()).sort()).toEqual(['#R1', '#R2']);
    });

    test('Not the same hides the card and saves the pair for every phone', async () => {
        OutstandingManager.renderDue();
        OutstandingManager.notSameParty(partyNameKey(ANIL_A), partyNameKey(ANIL));
        expect(card()).toBeNull();
        await Promise.resolve();
        expect(fake.raw('settings').get('app').notSameParties).toEqual([partyPairKey(ANIL, ANIL_A)]);
    });

    test('offline: nothing is looked up or written', async () => {
        jest.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);
        const find = jest.spyOn(FirebaseService, 'findPartyBills');
        expect(await OutstandingManager.mergeParties({ key: partyNameKey(ANIL), name: ANIL, total: 400 }, { key: partyNameKey(ANIL_A), name: ANIL_A })).toBe(false);
        expect(find).not.toHaveBeenCalled();
        expect(toast).toHaveBeenLastCalledWith('Merging names needs the internet.');
    });
});
