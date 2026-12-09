/**
 * Personal expenses in their own collection (#98): saved, edited and deleted
 * there with their key in the day doc; read only when the role may; the cash
 * count and Today add up the day doc on phones that didn't load the rows.
 */
import { FirebaseService } from '../firebase/firestore-service.js';
import { AppState } from '../utils/state.js';
import { createFakeFirestore } from './__mocks__/fake-firestore.js';
import { canAddPersonalExpenses, canReadPersonalExpenses, dayDocTotals, personalDayFixes, personalDaysFromRows, personalForDay, personalOnlineFromRows } from '../utils/personal-expenses.js';
import { toLocalISODate } from '../utils/dates.js';
import { drawerDay, expectedCash } from '../utils/calc/cash.js';
import { personalDayCache } from '../firebase/repos/expenses.js';
import { computeFinanceSummary } from '../utils/finance-calc.js';

const settle = async (fake, rounds = 10) => {
    for (let i = 0; i < rounds; i++) await fake.settle();
};

/** Roles & access with Personal expenses turned on by the owner for both roles (#98: default off). */
const PERSONAL_ON = {
    manager: { personalExpenses: true, personalExpensesChosen: true },
    staff: { personalExpenses: true, personalExpensesChosen: true }
};

describe('personal expense helpers', () => {
    test('who reads them: owner always; others only once the owner turned them on in Roles & access', () => {
        expect(canReadPersonalExpenses('owner', { owner: { personalExpenses: false } })).toBe(true);
        expect(canReadPersonalExpenses('staff', undefined)).toBe(false);
        expect(canReadPersonalExpenses('manager', undefined)).toBe(false);
        expect(canReadPersonalExpenses('staff', PERSONAL_ON)).toBe(true);
        expect(canReadPersonalExpenses('staff', { ...PERSONAL_ON, staff: { personalExpenses: false, personalExpensesChosen: true } })).toBe(false);
        expect(canReadPersonalExpenses('manager', { ...PERSONAL_ON, staff: { personalExpenses: false } })).toBe(true);
    });

    test('who adds them (D-068): Add own personal expenses is on by default; Personal expenses (see all) implies it', () => {
        expect(canAddPersonalExpenses('owner', undefined)).toBe(true);
        expect(canAddPersonalExpenses('staff', undefined)).toBe(true);
        expect(canAddPersonalExpenses('manager', undefined)).toBe(true);
        expect(canAddPersonalExpenses('staff', { staff: { personalAdd: false } })).toBe(false);
        expect(canAddPersonalExpenses('staff', { staff: { personalAdd: false, personalExpenses: true, personalExpensesChosen: true } })).toBe(true);
        expect(canReadPersonalExpenses('staff', undefined)).toBe(false);
    });

    test('day docs: one key per expense; totals are the sum; fixes set or remove keys', () => {
        expect(dayDocTotals({ amounts: { a: 50, b: 25.25 } })).toEqual({ total: 75.25, count: 2, online: 0, onlineCount: 0 });
        expect(dayDocTotals(null)).toEqual({ total: 0, count: 0, online: 0, onlineCount: 0 });
        const want = personalDaysFromRows([
            { id: 'a', day: '2026-10-22', amount: 50 }, { id: 'b', date: '22/10/2026, 6:00:00 pm', amount: 10 },
            { id: 'c', day: '2026-10-21', amount: 5 }, { id: 'd', amount: 1 }
        ]);
        expect(want).toEqual({ '2026-10-22': { a: 50, b: 10 }, '2026-10-21': { c: 5 } });
        expect(personalDayFixes(want['2026-10-22'], { amounts: { a: 40, z: 9 } }))
            .toEqual([{ id: 'a', amount: 50, online: false }, { id: 'b', amount: 10, online: false }, { id: 'z', amount: null, online: false }]);
        expect(personalDayFixes(want['2026-10-22'], { amounts: { a: 50, b: 10 } })).toEqual([]);
    });

    test('day docs flag the expenses paid online (#118); a flag without an amount counts nowhere', () => {
        expect(dayDocTotals({ amounts: { a: 50, b: 25.25 }, online: { b: true, gone: true, a: false } }))
            .toEqual({ total: 75.25, count: 2, online: 25.25, onlineCount: 1 });
        const rows = [
            { id: 'a', day: '2026-10-22', amount: 50, paymentMode: 'online' }, { id: 'b', day: '2026-10-22', amount: 10 },
            { id: 'c', day: '2026-10-21', amount: 5, paymentMode: 'cash' }
        ];
        const online = personalOnlineFromRows(rows);
        expect(online).toEqual({ '2026-10-22': { a: true } });
        const want = personalDaysFromRows(rows)['2026-10-22'];
        expect(personalDayFixes(want, { amounts: { a: 50, b: 10 } }, online['2026-10-22'])).toEqual([{ id: 'a', amount: 50, online: true }]);
        expect(personalDayFixes(want, { amounts: { a: 50, b: 10 }, online: { a: true, b: true } }, online['2026-10-22']))
            .toEqual([{ id: 'b', amount: 10, online: false }]);
        expect(personalDayFixes(want, { amounts: { a: 50, b: 10 }, online: { a: true } }, online['2026-10-22'])).toEqual([]);
    });

    test('a day: the rows when readable; else the rows still in expenses + the day total', () => {
        const rows = [{ amount: 50 }, { amount: 25.25 }];
        expect(personalForDay(rows, true, { total: 999, count: 9 })).toEqual({ total: 75.25, count: 2, online: 0 });
        expect(personalForDay([], false, { total: 300, count: 2 })).toEqual({ total: 300, count: 2, online: 0 });
        expect(personalForDay(rows, false, { total: 300, count: 2 })).toEqual({ total: 375.25, count: 4, online: 0 });
        expect(personalForDay([], false, null)).toEqual({ total: 0, count: 0, online: 0 });
        // EXP-MODE (#118): the online part, from the rows and the day doc
        expect(personalForDay([{ amount: 50, paymentMode: 'online' }, { amount: 25.25 }], false, { total: 300, count: 2, online: 100 }))
            .toEqual({ total: 375.25, count: 4, online: 150 });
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
        personalDayCache.clear();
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

    test('saved in personalExpenses with its key in the day doc; edits and deletes follow; business stays in expenses', async () => {
        await open('staff', PERSONAL_ON);
        const { record, committed } = FirebaseService.startSaveExpense({ type: 'Food', amount: 80, category: 'personal', date });
        await committed;
        await FirebaseService.saveExpense({ type: 'Tea', amount: 20, category: 'business', date });
        await settle(fake);
        expect(fake.raw('personalExpenses').get(record.id)).toMatchObject({ amount: 80, category: 'personal', userId: 'u1', day: today });
        expect(fake.raw('expenses').size).toBe(1);
        expect(fake.raw('personalExpenseDays').get(today)).toEqual({ amounts: { [record.id]: 80 }, online: {}, last: record.id });
        expect(AppState.expensesHistory.map(e => e.amount).sort()).toEqual([20, 80]);

        await FirebaseService.updateExpense(record.id, { amount: 65 });
        expect(fake.raw('personalExpenses').get(record.id).amount).toBe(65);
        expect(fake.raw('personalExpenseDays').get(today).amounts).toEqual({ [record.id]: 65 });

        // paid online after all (#118): the flag follows the mode, the amount stays
        await FirebaseService.updateExpense(record.id, { paymentMode: 'online' });
        expect(fake.raw('personalExpenseDays').get(today)).toMatchObject({ amounts: { [record.id]: 65 }, online: { [record.id]: true } });
        expect(dayDocTotals(fake.raw('personalExpenseDays').get(today))).toMatchObject({ total: 65, online: 65 });

        AppState.expensesHistory = AppState.expensesHistory.filter(e => e.id !== record.id);
        await FirebaseService.deleteExpense(record.id);
        await settle(fake);
        expect(fake.raw('personalExpenses').has(record.id)).toBe(false);
        expect(fake.raw('personalExpenseDays').get(today).amounts).toEqual({});
        expect(AppState.expensesHistory.map(e => e.amount)).toEqual([20]);
    });

    test('void (#99): the expense stays stored, leaves AppState and its day total; voided again is refused', async () => {
        fake.seed('personalExpenses', [{ id: 'p1', amount: 80, category: 'personal', date, day: today, timestamp: NOW, userId: 'u1' }]);
        fake.seed('personalExpenseDays', [{ id: today, amounts: { p1: 80 }, online: {} }]);
        fake.seed('expenses', [{ id: 'b1', amount: 20, category: 'business', date, timestamp: NOW, userId: 'u1' },
            { id: 'b2', amount: 30, category: 'business', date, timestamp: NOW, userId: 'u1' }]);
        await open('owner');
        expect(AppState.expensesHistory.map(e => e.amount).sort()).toEqual([20, 30, 80]);
        await FirebaseService.voidExpense('p1', 'typed twice');
        await FirebaseService.voidExpense('b1', 'wrong shop');
        expect(AppState.expensesHistory.map(e => e.amount)).toEqual([30]);
        expect(FirebaseService.voidedExpenses().map(e => e.amount).sort()).toEqual([20, 80]);
        await settle(fake);
        expect(fake.raw('personalExpenses').get('p1')).toMatchObject({ amount: 80, voided: true, voidReason: 'typed twice', voidedBy: 'u1' });
        expect(fake.raw('expenses').get('b1')).toMatchObject({ amount: 20, voided: true, voidReason: 'wrong shop' });
        expect(fake.raw('personalExpenseDays').get(today).amounts).toEqual({});
        expect(AppState.expensesHistory.map(e => e.amount)).toEqual([30]);
        expect(personalDaysFromRows(FirebaseService.voidedExpenses())).toEqual({});
        await expect(FirebaseService.voidExpense('b1', 'again')).rejects.toMatchObject({ code: 'already-voided' });
        await expect(FirebaseService.voidExpense('b2', 'no')).rejects.toMatchObject({ code: 'reason-required' });
    });

    test('Edit (2026-12-04): one transaction voids the old ("Edited") and saves the new (replacesId); the day keys move with them', async () => {
        const yesterday = toLocalISODate(new Date(NOW - 86400000));
        fake.seed('personalExpenses', [{ id: 'p1', amount: 80, category: 'personal', date, day: today, timestamp: NOW, userId: 'u1' },
            { id: 'p2', amount: 10, category: 'personal', date, day: today, timestamp: NOW, userId: 'u1' }]);
        fake.seed('personalExpenseDays', [{ id: today, amounts: { p1: 80, p2: 10 }, online: {} }]);
        fake.seed('expenses', [{ id: 'b1', amount: 20, category: 'business', date, timestamp: NOW, userId: 'u1' },
            { id: 'r1', amount: 500, category: 'business', date, timestamp: NOW, userId: 'u1', recurringBillId: 'rb', recurringPayId: 'pay1' }]);
        await open('owner');
        const db = fake.firebase.firestore();
        const runTransaction = jest.spyOn(db, 'runTransaction');
        const batch = jest.spyOn(db, 'batch');
        const entry = { action: 'EDIT_EXPENSE', userId: 'u1', details: { expenseId: 'b1' }, timestamp: NOW };

        // business: void + new + its audit entry in one transaction, no batch
        const { record } = await FirebaseService.replaceExpense('b1', { type: 'Tea', amount: 25, category: 'business', date, paymentMode: 'cash' }, { audit: entry });
        expect([runTransaction.mock.calls.length, batch.mock.calls.length]).toEqual([1, 0]);
        await settle(fake);
        expect(fake.raw('expenses').get('b1')).toMatchObject({ amount: 20, voided: true, voidReason: 'Edited', voidedBy: 'u1' });
        expect(fake.raw('expenses').get(record.id)).toMatchObject({ amount: 25, replacesId: 'b1', userId: 'u1' });
        expect([...fake.raw('auditLogs').values()]).toEqual([expect.objectContaining({ action: 'EDIT_EXPENSE' })]);
        expect(AppState.expensesHistory.map(e => e.id).sort()).toEqual(['p1', 'p2', 'r1', record.id].sort());
        expect(FirebaseService.voidedExpenses().map(e => e.id)).toEqual(['b1']);

        // personal, same day, now online: one day-doc write drops the old key and adds the new one (`drop`)
        const p = await FirebaseService.replaceExpense('p1', { type: 'Food', amount: 90, category: 'personal', date, day: today, paymentMode: 'online' });
        await settle(fake);
        expect(fake.raw('personalExpenses').get('p1')).toMatchObject({ voided: true, voidReason: 'Edited' });
        expect(fake.raw('personalExpenseDays').get(today)).toEqual({ amounts: { p2: 10, [p.record.id]: 90 }, online: { [p.record.id]: true }, last: p.record.id, drop: 'p1' });
        expect(dayDocTotals(fake.raw('personalExpenseDays').get(today))).toMatchObject({ total: 100, count: 2, online: 90 });

        // personal, to another day: each day doc gets its own write
        const q = await FirebaseService.replaceExpense(p.record.id, { type: 'Food', amount: 90, category: 'personal', date, day: yesterday, paymentMode: 'cash' });
        await settle(fake);
        expect(fake.raw('personalExpenseDays').get(today).amounts).toEqual({ p2: 10 });
        expect(fake.raw('personalExpenseDays').get(yesterday)).toMatchObject({ amounts: { [q.record.id]: 90 }, last: q.record.id });

        // a linked payment's expense, or one already voided: refused, nothing written
        const before = fake.raw('expenses').size;
        await expect(FirebaseService.replaceExpense('r1', { type: 'Bills', amount: 400, category: 'business', date })).rejects.toMatchObject({ code: 'linked' });
        await expect(FirebaseService.replaceExpense('b1', { type: 'Tea', amount: 30, category: 'business', date })).rejects.toMatchObject({ code: 'already-voided' });
        await expect(FirebaseService.replaceExpense('p2', { type: 'Tea', amount: 30, category: 'business', date })).rejects.toMatchObject({ code: 'wrong-section' });
        await settle(fake);
        expect(fake.raw('expenses').size).toBe(before);
        expect(fake.raw('expenses').get('r1').voided).toBeUndefined();
        expect(fake.raw('personalExpenses').get('p2').voided).toBeUndefined();
    });

    test('Edit of a personal expense still in `expenses` (before #98): voided there, replaced in personalExpenses with its day key', async () => {
        fake.seed('expenses', [{ id: 'old1', amount: 70, category: 'personal', date, timestamp: NOW, userId: 'u1' }]);
        fake.seed('personalExpenseDays', [{ id: today, amounts: { p9: 5 }, online: {} }]);
        await open('owner');
        const { record } = await FirebaseService.replaceExpense('old1', { type: 'Food', amount: 75, category: 'personal', date, day: today, paymentMode: 'cash' });
        await settle(fake);
        expect(fake.raw('expenses').get('old1')).toMatchObject({ amount: 70, voided: true, voidReason: 'Edited' });
        expect(fake.raw('personalExpenses').get(record.id)).toMatchObject({ amount: 75, replacesId: 'old1', category: 'personal' });
        expect(fake.raw('expenses').has(record.id)).toBe(false);
        expect(fake.raw('personalExpenseDays').get(today)).toMatchObject({ amounts: { p9: 5, [record.id]: 75 }, last: record.id });
        expect(fake.raw('personalExpenseDays').get(today).drop).toBeUndefined();
        expect(AppState.expensesHistory.map(e => e.id)).toEqual([record.id]);
    });

    test('saving again over a not-yet-confirmed personal expense keeps one key', async () => {
        await open('owner');
        const first = FirebaseService.startSaveExpense({ type: 'Food', amount: 80, category: 'personal', date });
        await first.committed;
        const again = FirebaseService.startSaveExpense({ type: 'Food', amount: 90, category: 'personal', date }, { id: first.record.id });
        await again.committed;
        await settle(fake);
        expect(fake.raw('personalExpenses').size).toBe(1);
        expect(dayDocTotals(fake.raw('personalExpenseDays').get(today))).toMatchObject({ total: 90, count: 1 });
    });

    test('a row moved from the old app (numeric id field) is edited and deleted in personalExpenses', async () => {
        fake.seed('personalExpenses', [{ id: 'doc1', amount: 30, category: 'personal', date, day: today, timestamp: NOW }]);
        fake.raw('personalExpenses').get('doc1').id = 1761020000000;
        fake.seed('personalExpenseDays', [{ id: today, amounts: { doc1: 30 } }]);
        await open('owner');
        const row = AppState.expensesHistory.find(e => e.amount === 30);
        expect(row.id).toBe(1761020000000);
        await FirebaseService.updateExpense(row.id, { amount: 35 });
        expect(fake.raw('personalExpenses').get('doc1').amount).toBe(35);
        AppState.expensesHistory = AppState.expensesHistory.filter(e => e !== row);
        await FirebaseService.deleteExpense(String(row.id));
        await settle(fake);
        expect(fake.raw('personalExpenses').has('doc1')).toBe(false);
        expect(fake.raw('personalExpenseDays').get(today).amounts).toEqual({});
        expect(AppState.expensesHistory).toEqual([]);
    });

    test('a personal listener failing later drops its rows: never counted twice with the day total', async () => {
        fake.seed('personalExpenses', [{ id: 'p1', amount: 80, category: 'personal', date, day: today, timestamp: NOW }]);
        fake.seed('expenses', [{ id: 'b1', amount: 20, category: 'business', date, timestamp: NOW }]);
        await open('staff', PERSONAL_ON);
        expect(FirebaseService.personalRowsLoaded()).toBe(true);
        expect(AppState.expensesHistory.map(e => e.id).sort()).toEqual(['b1', 'p1']);
        fake.failListeners('personalExpenses', Object.assign(new Error('denied'), { code: 'permission-denied' }));
        await settle(fake);
        expect(FirebaseService.personalRowsLoaded()).toBe(false);
        expect(AppState.expensesHistory.map(e => e.id)).toEqual(['b1']);
    });

    test('a member who may only add their own (D-068): saved with its day key, out of memory; the drawer drops by the cash part, profit unchanged', async () => {
        fake.seed('personalExpenses', [{ id: 'other', amount: 500, category: 'personal', date, day: today, timestamp: NOW, userId: 'u2' }]);
        fake.seed('personalExpenseDays', [{ id: today, amounts: { other: 500 }, online: {} }]);
        fake.seed('expenses', [{ id: 'b1', amount: 20, category: 'business', date, timestamp: NOW, userId: 'u2' }]);
        await open('staff');
        expect(FirebaseService.personalRowsLoaded()).toBe(false);
        const cash = FirebaseService.startSaveExpense({ type: 'Vegetables', amount: 80, category: 'personal', date, paymentMode: 'cash' });
        await cash.committed;
        const online = FirebaseService.startSaveExpense({ type: 'Milk', amount: 30, category: 'personal', date, paymentMode: 'online' });
        await online.committed;
        await settle(fake);
        expect(fake.raw('personalExpenses').get(cash.record.id)).toMatchObject({ amount: 80, userId: 'u1', day: today, category: 'personal' });
        expect(fake.raw('personalExpenseDays').get(today).amounts).toEqual({ other: 500, [cash.record.id]: 80, [online.record.id]: 30 });
        // never in memory: Today and the drawer count it once, from the day total
        expect(AppState.expensesHistory.map(e => e.id)).toEqual(['b1']);
        const dayDoc = await FirebaseService.loadPersonalExpenseDay(today, { maxAgeMs: 0 });
        expect(dayDoc).toMatchObject({ total: 610, count: 3, online: 30 });
        const session = { date: today, openingCash: 1000, duePayments: [], deposits: [] };
        const before = drawerDay({ date: today, expenses: AppState.expensesHistory, session, personalReadable: false, personalDay: { total: 500, count: 1, online: 0 } });
        const after = drawerDay({ date: today, expenses: AppState.expensesHistory, session, personalReadable: false, personalDay: dayDoc });
        expect(after.personalExpenses - before.personalExpenses).toBe(80);
        expect(after.businessExpenses).toBe(before.businessExpenses);
        expect(expectedCash(session, before) - expectedCash(session, after)).toBe(80);
        // their own entries of the day only
        expect((await FirebaseService.myPersonalExpenses(today)).map(e => e.id).sort()).toEqual([cash.record.id, online.record.id].sort());
        // the owner's Money: business expenses and profit don't change with personal ones
        const sources = { wholesaleSales: [], retailSales: [], purchases: [] };
        const rows = [...fake.raw('expenses').values(), ...fake.raw('personalExpenses').values()].map(r => ({ ...r }));
        const withP = computeFinanceSummary({ sources, items: [], base: null, expenses: rows });
        const without = computeFinanceSummary({ sources, items: [], base: null, expenses: rows.filter(r => r.category !== 'personal') });
        expect(withP.expenses.business).toBe(without.expenses.business);
        expect(withP.expenses.personal).toBe(610);
        expect(withP.profit).toEqual(without.profit);
    });

    test('a role with Personal expenses off never queries them; it reads the day total instead', async () => {
        fake.seed('personalExpenses', [{ id: 'p1', amount: 80, category: 'personal', date, timestamp: NOW }]);
        fake.seed('personalExpenseDays', [{ id: today, amounts: { p1: 80 } }]);
        fake.seed('expenses', [{ id: 'b1', amount: 20, category: 'business', date, timestamp: NOW }]);

        await open('owner');
        expect(AppState.expensesHistory.map(e => e.id).sort()).toEqual(['b1', 'p1']);
        expect(FirebaseService.personalRowsLoaded()).toBe(true);

        fake.stats.listenLog.length = 0;
        fake.stats.queryLog.length = 0;
        await open('staff');
        expect(AppState.expensesHistory.map(e => e.id)).toEqual(['b1']);
        expect(FirebaseService.personalRowsLoaded()).toBe(false);
        expect([...fake.stats.listenLog, ...fake.stats.queryLog.map(q => q.coll)]).not.toContain('personalExpenses');
        expect(await FirebaseService.loadPersonalExpenseDay(today)).toMatchObject({ total: 80, count: 1, online: 0 });
        expect(FirebaseService.personalExpenseDay(today)).toMatchObject({ total: 80, count: 1, online: 0 });
    });
});

describe('rows loaded or not (#98)', () => {
    afterEach(() => { AppState.userRole = null; jest.restoreAllMocks(); });

    test('only owner/manager phones whose personal listener delivered the rows write the shared snapshots', async () => {
        const { MoneyManager } = await import('../modules/money.js');
        const loaded = jest.spyOn(FirebaseService, 'personalRowsLoaded');
        const as = (role, rows) => { AppState.userRole = role; loaded.mockReturnValue(rows); return MoneyManager.writesSnapshots(); };
        expect(as('owner', true)).toBe(true);
        expect(as('owner', false)).toBe(false);
        expect(as('manager', true)).toBe(true);
        expect(as('manager', false)).toBe(false);
        expect(as('staff', true)).toBe(false);
    });

    test('auto-closing past days without the rows: a day whose total could not be loaded stays open', async () => {
        const { CashManagementManager } = await import('../modules/cash-management.js');
        jest.spyOn(FirebaseService, 'personalRowsLoaded').mockReturnValue(false);
        jest.spyOn(FirebaseService, 'loadPersonalExpenseDay').mockImplementation(async d => (d === '2026-10-20' ? { total: 30, count: 1 } : null));
        expect(await CashManagementManager.loadPersonalDays(['2026-10-20', '2026-10-21']))
            .toEqual({ '2026-10-20': { total: 30, count: 1 }, '2026-10-21': null });
        FirebaseService.personalRowsLoaded.mockReturnValue(true);
        expect(await CashManagementManager.loadPersonalDays(['2026-10-21'])).toEqual({ '2026-10-21': undefined });
    });
});

describe('rebuild of the day docs from the rows (#98)', () => {
    let fake;
    afterEach(() => {
        FirebaseService.cleanup();
        jest.restoreAllMocks();
        delete global.firebase;
        AppState.userRole = null;
    });

    test('an owner/manager phone sets wrong keys and removes stray ones; nothing when right', async () => {
        fake = createFakeFirestore();
        global.firebase = fake.firebase;
        jest.spyOn(console, 'log').mockImplementation(() => {});
        jest.spyOn(console, 'info').mockImplementation(() => {});
        const now = Date.now();
        const today = toLocalISODate(new Date(now));
        fake.seed('items', []);
        fake.seed('personalExpenses', [
            { id: 'p1', amount: 80, category: 'personal', day: today, date: new Date(now).toISOString(), timestamp: now },
            { id: 'p2', amount: 20, category: 'personal', day: today, date: new Date(now).toISOString(), timestamp: now }
        ]);
        fake.seed('personalExpenseDays', [{ id: today, amounts: { p1: 5, gone: 99 } }]);
        AppState.currentUser = { uid: 'm1' };
        AppState.userRole = 'manager';
        AppState.settings = { roleAccess: PERSONAL_ON };
        await FirebaseService.setupRealtimeListeners();
        await settle(fake);
        expect(await FirebaseService.rebuildPersonalExpenseDays([today])).toBe(3);
        expect(fake.raw('personalExpenseDays').get(today).amounts).toEqual({ p1: 80, p2: 20 });
        expect(await FirebaseService.rebuildPersonalExpenseDays([today])).toBe(0);
        AppState.currentUser = null;
    });

    test('never from rows the server has not confirmed yet (#59: other phones\' rows may be missing)', async () => {
        fake = createFakeFirestore({ holdServer: true });
        global.firebase = fake.firebase;
        jest.spyOn(console, 'log').mockImplementation(() => {});
        jest.spyOn(console, 'info').mockImplementation(() => {});
        const now = Date.now();
        const today = toLocalISODate(new Date(now));
        fake.seed('items', [{ id: 'i1', name: 'Gehu' }]);
        fake.seed('personalExpenses', [{ id: 'p1', amount: 80, category: 'personal', day: today, date: new Date(now).toISOString(), timestamp: now }]);
        fake.seed('personalExpenseDays', [{ id: today, amounts: { gone: 99 } }]);
        AppState.currentUser = { uid: 'm1' };
        AppState.userRole = 'manager';
        AppState.settings = { roleAccess: PERSONAL_ON };
        jest.useFakeTimers();
        let ready = false;
        const started = FirebaseService.setupRealtimeListeners().then(() => { ready = true; });
        for (let i = 0; i < 8 && !ready; i++) {
            await settle(fake);
            jest.advanceTimersByTime(2600);
        }
        await started;
        jest.useRealTimers();
        expect(FirebaseService.personalRowsLoaded()).toBe(true);
        expect(await FirebaseService.rebuildPersonalExpenseDays([today])).toBe(0);
        expect(fake.raw('personalExpenseDays').get(today).amounts).toEqual({ gone: 99 });

        fake.releaseServer();
        await settle(fake);
        expect(await FirebaseService.rebuildPersonalExpenseDays([today])).toBe(2);
        expect(fake.raw('personalExpenseDays').get(today).amounts).toEqual({ p1: 80 });
        AppState.currentUser = null;
    });
});
