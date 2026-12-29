/**
 * @fileoverview One cash session per day (AadhatManagementApp#38): opening the day
 * is a transaction on `cashManagement/session_YYYYMMDD`, so a second phone joins
 * the open session instead of creating another; older random-id sessions stay
 * readable and are joined too; sign-out records closedBy; the owner sees days
 * that already have two sessions.
 */
import fs from 'fs';
import path from 'path';
import { CashManagementManager } from '../modules/cash-management.js';
import { FirebaseService } from '../firebase/firestore-service.js';
import { UIManager } from '../ui/ui-manager.js';
import { AppState } from '../utils/state.js';
import { todayLocalISO } from '../utils/dates.js';
import { cashDayId, pickDaySession, duplicateCashDays } from '../utils/cash-session.js';
import { createFakeFirestore } from './__mocks__/fake-firestore.js';

const CASH_TEMPLATE = fs.readFileSync(path.join(__dirname, '../../templates/cash-management.html'), 'utf8');
const today = todayLocalISO();
const dayId = cashDayId(today);

let fake;
let toast;

function asPhone(uid, name) {
    AppState.currentUser = { uid };
    AppState.userName = name;
    CashManagementManager.todaySession = null;
    CashManagementManager.cachedSessions = null;
    document.body.innerHTML = CASH_TEMPLATE;
}

async function openWith(amount) {
    document.getElementById('cashSignInAmount').value = String(amount);
    await CashManagementManager.signIn();
}

const cashDocs = () => [...fake.raw('cashManagement').entries()].map(([id, d]) => ({ id, ...d }));

beforeEach(() => {
    fake = createFakeFirestore();
    global.firebase = fake.firebase;
    window.firebase = fake.firebase;
    toast = jest.spyOn(UIManager, 'showToast').mockImplementation(() => {});
    jest.spyOn(UIManager, 'showModal').mockResolvedValue(true);
    jest.spyOn(UIManager, 'hapticFeedback').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    ['salesHistory', 'retailSalesHistory', 'purchaseHistory', 'expensesHistory'].forEach(k => { AppState[k] = []; });
    AppState.userRole = 'owner';
});

afterEach(() => {
    CashManagementManager.todaySession = null;
    CashManagementManager.cachedSessions = null;
    delete window.firebase;
});

describe('pure helpers', () => {
    test('cashDayId is session_YYYYMMDD', () => {
        expect(cashDayId('2026-10-26')).toBe('session_20261026');
    });

    test('pickDaySession prefers the per-day doc, then an open session, then the earliest', () => {
        const d = '2026-10-26';
        const legacyClosed = { id: 'a', date: d, signedOut: true, signInTime: '2026-10-26T03:00:00Z' };
        const legacyOpenLate = { id: 'b', date: d, signedOut: false, signInTime: '2026-10-26T05:00:00Z' };
        const legacyOpenEarly = { id: 'c', date: d, signedOut: false, signInTime: '2026-10-26T04:00:00Z' };
        const fixed = { id: 'session_20261026', date: d, signedOut: true };
        expect(pickDaySession([legacyClosed, legacyOpenLate, legacyOpenEarly, fixed], d)).toBe(fixed);
        expect(pickDaySession([legacyClosed, legacyOpenLate, legacyOpenEarly], d)).toBe(legacyOpenEarly);
        expect(pickDaySession([legacyClosed, { id: 'x', date: '2026-10-25' }], d)).toBe(legacyClosed);
        expect(pickDaySession([], d)).toBeNull();
    });

    test('duplicateCashDays lists days with more than one session, newest first', () => {
        const s = (id, date) => ({ id, date });
        expect(duplicateCashDays([s(1, '2026-10-20'), s(2, '2026-10-20'), s(3, '2026-10-21'), s(4, '2026-10-22'), s(5, '2026-10-22')]))
            .toEqual(['2026-10-22', '2026-10-20']);
    });
});

describe('opening the day', () => {
    test('two phones opening at the same moment end up with one session doc', async () => {
        const a = { date: today, openingBalance: 500, userId: 'u1', userName: 'Ravi', signedOut: false, duePayments: [] };
        const b = { ...a, openingBalance: 800, userId: 'u2', userName: 'Mohan' };
        const [ra, rb] = await Promise.all([FirebaseService.openCashSession(a), FirebaseService.openCashSession(b)]);
        expect([ra.created, rb.created].sort()).toEqual([false, true]);
        expect(cashDocs()).toHaveLength(1);
        expect(cashDocs()[0]).toMatchObject({ id: dayId, date: today });
        expect(ra.session.openingBalance).toBe(rb.session.openingBalance);
    });

    test('the second phone joins the open session instead of creating another', async () => {
        asPhone('u1', 'Ravi');
        await openWith(500);
        expect(cashDocs()).toEqual([expect.objectContaining({ id: dayId, openingBalance: 500, userId: 'u1', signedOut: false })]);
        expect(toast).toHaveBeenLastCalledWith('✓ Cash opened for today');

        asPhone('u2', 'Mohan');
        await openWith(900);
        expect(cashDocs()).toHaveLength(1);
        expect(cashDocs()[0]).toMatchObject({ openingBalance: 500, userId: 'u1' });
        expect(CashManagementManager.todaySession).toMatchObject({ id: dayId, openingBalance: 500 });
        expect(toast.mock.calls.at(-1)[0]).toMatch(/^Ravi already opened today's cash at .+\. You're now using the same day\.$/);
    });

    test('a phone with a stale list still joins (the transaction sees the existing doc)', async () => {
        asPhone('u1', 'Ravi');
        await openWith(500);
        asPhone('u2', 'Mohan');
        jest.spyOn(FirebaseService, 'loadCashSessions').mockResolvedValueOnce([]);
        await openWith(900);
        expect(cashDocs()).toHaveLength(1);
        expect(CashManagementManager.todaySession).toMatchObject({ id: dayId, openingBalance: 500 });
    });

    test('a session opened today by an older app (random id) is joined, not duplicated', async () => {
        fake.seed('cashManagement', [{ id: 'legacy1', date: today, openingBalance: 300, userId: 'u9', userName: 'Old phone', signedOut: false, signInTime: new Date().toISOString() }]);
        asPhone('u2', 'Mohan');
        await openWith(900);
        expect(cashDocs().map(d => d.id)).toEqual(['legacy1']);
        expect(CashManagementManager.todaySession.id).toBe('legacy1');
    });

    test('opening needs the server: offline failure says so and writes nothing', async () => {
        asPhone('u1', 'Ravi');
        jest.spyOn(FirebaseService, 'openCashSession').mockRejectedValueOnce(Object.assign(new Error('offline'), { code: 'unavailable' }));
        await openWith(500);
        expect(cashDocs()).toHaveLength(0);
        expect(toast).toHaveBeenLastCalledWith(expect.stringContaining('needs internet'), 'error');
        expect(CashManagementManager.todaySession).toBeNull();
    });
});

describe('closing and history', () => {
    test('sign-out updates only closing fields and records closedBy', async () => {
        asPhone('u1', 'Ravi');
        await openWith(500);
        asPhone('u2', 'Mohan');
        await openWith(0);
        document.getElementById('cashSignOutAmount').value = '500';
        await CashManagementManager.signOut();
        expect(cashDocs()[0]).toMatchObject({ openingBalance: 500, userId: 'u1', signedOut: true, closedBy: 'u2', closedByName: 'Mohan', closingBalance: 500 });
    });

    test('the owner is shown days that already have two sessions', () => {
        const container = document.createElement('div');
        const list = [
            { id: 'a', date: '2026-10-20', openingBalance: 1, signedOut: true, counted: true },
            { id: 'b', date: '2026-10-20', openingBalance: 2, signedOut: true, counted: true }
        ];
        CashManagementManager.renderSessionList(container, [...list]);
        expect(container.textContent).toContain('Some days have two cash sessions');
        expect(container.textContent).toContain('2026-10-20');
        AppState.userRole = 'manager';
        CashManagementManager.renderSessionList(container, [...list]);
        expect(container.textContent).not.toContain('Some days have two cash sessions');
    });
});
