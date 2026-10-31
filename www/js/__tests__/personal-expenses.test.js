/**
 * Personal expenses in their own collection (#98): saved, edited and deleted
 * there with their day total; read only when the role may; the cash count and
 * Today add up the day total on phones that can't read the rows.
 */
import { FirebaseService } from '../firebase/firestore-service.js';
import { AppState } from '../utils/state.js';
import { createFakeFirestore } from './__mocks__/fake-firestore.js';
import { canReadPersonalExpenses, isPersonalExpense, personalDayDeltas, personalForDay } from '../utils/personal-expenses.js';
import { toLocalISODate } from '../utils/dates.js';

const settle = async (fake, rounds = 10) => {
    for (let i = 0; i < rounds; i++) await fake.settle();
};

describe('personal expense helpers', () => {
    test('EXP-KIND: tagged personal (category, older rows type); everything else business', () => {
        expect(isPersonalExpense({ category: 'personal', type: 'Food' })).toBe(true);
        expect(isPersonalExpense({ type: 'Personal' })).toBe(true);
        expect(isPersonalExpense({ category: 'business', type: 'personal' })).toBe(false);
        expect(isPersonalExpense({ type: 'Tea' })).toBe(false);
    });

    test('who reads them: owner always; others by Roles & access (default on)', () => {
        expect(canReadPersonalExpenses('owner', { owner: { personalExpenses: false } })).toBe(true);
        expect(canReadPersonalExpenses('staff', undefined)).toBe(true);
        expect(canReadPersonalExpenses('staff', { staff: { personalExpenses: false } })).toBe(false);
        expect(canReadPersonalExpenses('manager', { staff: { personalExpenses: false } })).toBe(true);
    });

    test('day deltas: create, delete, edit on its day', () => {
        const e = { date: '2026-10-22T05:00:00.000Z', amount: 120.5 };
        const day = toLocalISODate(new Date(e.date));
        expect(personalDayDeltas(null, e)).toEqual([{ day, total: 120.5, count: 1 }]);
        expect(personalDayDeltas(e, null)).toEqual([{ day, total: -120.5, count: -1 }]);
        expect(personalDayDeltas(e, { ...e, amount: 100 })).toEqual([{ day, total: -20.5, count: 0 }]);
        expect(personalDayDeltas(e, { ...e })).toEqual([]);
        expect(personalDayDeltas({ amount: 5 }, null)).toEqual([]);
    });

    test('a day: the rows when readable; else the rows still in expenses + the day total', () => {
        const rows = [{ amount: 50 }, { amount: 25.25 }];
        expect(personalForDay(rows, true, { total: 999, count: 9 })).toEqual({ total: 75.25, count: 2 });
        expect(personalForDay([], false, { total: 300, count: 2 })).toEqual({ total: 300, count: 2 });
        expect(personalForDay(rows, false, { total: 300, count: 2 })).toEqual({ total: 375.25, count: 4 });
        expect(personalForDay([], false, null)).toEqual({ total: 0, count: 0 });
    });
});

describe('FirebaseService personal expenses (#98)', () => {
    let fake;
    const NOW = Date.now();
    const today = toLocalISODate(new Date(NOW));
    const date = new Date(NOW).toISOString();

    beforeEach(() => {
        fake = createFakeFirestore();
        global.firebase = fake.firebase;
        fake.seed('items', []);
        AppState.currentUser = { uid: 'u1' };
        AppState.userName = 'U';
        AppState.settings = {};
        jest.spyOn(console, 'info').mockImplementation(() => {});
        jest.spyOn(console, 'log').mockImplementation(() => {});
        jest.spyOn(console, 'warn').mockImplementation(() => {});
    });

    afterEach(() => {
        FirebaseService.cleanup();
        jest.restoreAllMocks();
        delete global.firebase;
        AppState.currentUser = null;
        AppState.userRole = null;
        AppState.settings = {};
    });

    const open = async (role, roleAccess) => {
        AppState.userRole = role;
        AppState.settings = { roleAccess };
        FirebaseService.cleanup();
        await FirebaseService.setupRealtimeListeners();
        await settle(fake);
    };

    test('saved in personalExpenses with its day total; edits and deletes keep the total; business stays in expenses', async () => {
        await open('staff');
        const { record, committed } = FirebaseService.startSaveExpense({ type: 'Food', amount: 80, category: 'personal', date });
        await committed;
        await FirebaseService.saveExpense({ type: 'Tea', amount: 20, category: 'business', date });
        await settle(fake);
        expect(fake.raw('personalExpenses').get(record.id)).toMatchObject({ amount: 80, category: 'personal', userId: 'u1' });
        expect(fake.raw('expenses').size).toBe(1);
        expect(fake.raw('personalExpenseDays').get(today)).toMatchObject({ date: today, total: 80, count: 1 });
        expect(AppState.expensesHistory.map(e => e.amount).sort()).toEqual([20, 80]);

        await FirebaseService.updateExpense(record.id, { amount: 65 });
        expect(fake.raw('personalExpenses').get(record.id).amount).toBe(65);
        expect(fake.raw('personalExpenseDays').get(today)).toMatchObject({ total: 65, count: 1 });

        AppState.expensesHistory = AppState.expensesHistory.filter(e => e.id !== record.id);
        await FirebaseService.deleteExpense(record.id);
        await settle(fake);
        expect(fake.raw('personalExpenses').has(record.id)).toBe(false);
        expect(fake.raw('personalExpenseDays').get(today)).toMatchObject({ total: 0, count: 0 });
        expect(AppState.expensesHistory.map(e => e.amount)).toEqual([20]);
    });

    test('saving again over a not-yet-confirmed personal expense moves the day total by the difference', async () => {
        await open('owner');
        const first = FirebaseService.startSaveExpense({ type: 'Food', amount: 80, category: 'personal', date });
        await first.committed;
        const again = FirebaseService.startSaveExpense({ type: 'Food', amount: 90, category: 'personal', date }, { id: first.record.id });
        await again.committed;
        await settle(fake);
        expect(fake.raw('personalExpenses').size).toBe(1);
        expect(fake.raw('personalExpenseDays').get(today)).toMatchObject({ total: 90, count: 1 });
    });

    test('a row moved from the old app (numeric id field) is edited and deleted in personalExpenses', async () => {
        fake.seed('personalExpenses', [{ id: 'doc1', amount: 30, category: 'personal', date, timestamp: NOW }]);
        fake.raw('personalExpenses').get('doc1').id = 1761020000000;
        fake.seed('personalExpenseDays', [{ id: today, date: today, total: 30, count: 1 }]);
        await open('owner');
        const row = AppState.expensesHistory.find(e => e.amount === 30);
        expect(row.id).toBe(1761020000000);
        await FirebaseService.updateExpense(row.id, { amount: 35 });
        expect(fake.raw('personalExpenses').get('doc1').amount).toBe(35);
        AppState.expensesHistory = AppState.expensesHistory.filter(e => e !== row);
        await FirebaseService.deleteExpense(String(row.id));
        await settle(fake);
        expect(fake.raw('personalExpenses').has('doc1')).toBe(false);
        expect(fake.raw('personalExpenseDays').get(today)).toMatchObject({ total: 0, count: 0 });
        expect(AppState.expensesHistory).toEqual([]);
    });

    test('a role with Personal expenses off never queries them; it reads the day total instead', async () => {
        fake.seed('personalExpenses', [{ id: 'p1', amount: 80, category: 'personal', date, timestamp: NOW }]);
        fake.seed('personalExpenseDays', [{ id: today, date: today, total: 80, count: 1 }]);
        fake.seed('expenses', [{ id: 'b1', amount: 20, category: 'business', date, timestamp: NOW }]);

        await open('owner');
        expect(AppState.expensesHistory.map(e => e.id).sort()).toEqual(['b1', 'p1']);

        fake.stats.listenLog.length = 0;
        fake.stats.queryLog.length = 0;
        await open('staff', { staff: { personalExpenses: false } });
        expect(AppState.expensesHistory.map(e => e.id)).toEqual(['b1']);
        expect([...fake.stats.listenLog, ...fake.stats.queryLog.map(q => q.coll)]).not.toContain('personalExpenses');
        expect(await FirebaseService.loadPersonalExpenseDay(today)).toEqual({ total: 80, count: 1 });
        expect(FirebaseService.personalExpenseDay(today)).toEqual({ total: 80, count: 1 });
    });
});

describe('month snapshots (#98)', () => {
    afterEach(() => { AppState.userRole = null; AppState.settings = {}; });

    test('only phones that load personal expenses write the shared snapshots', async () => {
        const { MoneyManager } = await import('../modules/money.js');
        const as = (role, roleAccess) => { AppState.userRole = role; AppState.settings = { roleAccess }; return MoneyManager.writesSnapshots(); };
        expect(as('owner', { owner: { personalExpenses: false } })).toBe(true);
        expect(as('manager')).toBe(true);
        expect(as('manager', { manager: { personalExpenses: false } })).toBe(false);
        expect(as('staff')).toBe(false);
    });
});
