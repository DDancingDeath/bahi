/**
 * M1 (calc review 9 Dec, D-076): a cash session past midnight. Bills and "No bill" entries belong to the
 * session open when they were saved; its expected cash (C7) includes them, the next day's doesn't.
 */
import { drawerDay, sessionWindow, noBillLeg, sessionTotals } from '../utils/calc/cash.js';

const at = (d, h, m = 0) => new Date(`${d}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00+05:30`).getTime();
const sale = (id, t, cash) => ({ id, billNumber: id, date: new Date(t).toISOString(), timestamp: t, total: cash, payment: { cash, online: 0, due: 0 }, items: [] });
const D = '2026-03-31';
const N = '2026-04-01';

describe('SESSION-WINDOW: a session open past midnight', () => {
    const bills = { retail: [sale('S1', at(D, 18), 500), sale('S2', at(N, 0, 15), 300), sale('S3', at(N, 9), 700)] };
    const leg = noBillLeg({ id: 'L1', type: 'received', party: 'N/A', amount: 400, notes: '', timestamp: new Date(at(N, 0, 20)).toISOString(), recordedBy: 'A' });
    const open = { id: 'cash_d', date: D, openingBalance: 1000, signedOut: false, duePayments: [leg], cashDeposits: [] };

    test('open on this phone at 00:30: the 00:15 bill and the 00:20 "No bill" entry count on D; expected cash includes them', () => {
        const window = sessionWindow(open, [], { live: true, now: at(N, 0, 30) });
        expect(window).toEqual({ from: at(D, 0), to: at(N, 0, 30) + 1 });
        const tx = drawerDay({ date: D, bills, session: open, window });
        expect([tx.cashSales, tx.dueReceived]).toEqual([800, 400]);
        expect(sessionTotals(open, tx).expected).toBe(1000 + 800 + 400);
        // Before the fix (the calendar day): the 00:15 sale and the leg counted nowhere
        expect(drawerDay({ date: D, bills, session: open })).toMatchObject({ cashSales: 500, dueReceived: 0 });
    });

    test('closed at 00:30: the next day starts at the close, so nothing is counted twice', () => {
        const closed = { ...open, signedOut: true, signOutTime: new Date(at(N, 0, 30)).toISOString() };
        expect(sessionWindow(closed, [])).toEqual({ from: at(D, 0), to: at(N, 0, 30) });
        const next = { id: 'cash_n', date: N, openingBalance: 2200, signedOut: false, duePayments: [], cashDeposits: [] };
        const window = sessionWindow(next, [closed, next], { live: true, now: at(N, 12) });
        expect(window).toEqual({ from: at(N, 0, 30), to: at('2026-04-02', 0) });
        const tx = drawerDay({ date: N, bills, session: next, window });
        expect(tx.cashSales).toBe(700);
        // The legs of D's session are D's: the next day's drawer never has them
        expect(drawerDay({ date: N, bills, session: next, window }).dueReceived).toBe(0);
    });

    test('a day auto-closed at its midnight, or not live on this phone, keeps the calendar day', () => {
        const auto = { ...open, signedOut: true, autoClosed: true, signOutTime: new Date(at(N, 0)).toISOString() };
        expect(sessionWindow(auto, [])).toEqual({ from: at(D, 0), to: at(N, 0) });
        expect(sessionWindow(open, [], { now: at(N, 9) })).toEqual({ from: at(D, 0), to: at(N, 0) });
        const next = { id: 'cash_n', date: N, signedOut: false };
        expect(sessionWindow(next, [auto]).from).toBe(at(N, 0));
        // A previous day closed in its own evening changes nothing
        expect(sessionWindow(next, [{ ...open, signedOut: true, signOutTime: new Date(at(D, 21)).toISOString() }]).from).toBe(at(N, 0));
    });
});

describe('Lows (calc review TA-6, TB-6, TA-8): paise and an empty day', () => {
    test('expected cash on the status card is rounded to paise like C7; expenses and dues on Today too; an empty day is not an outflow', async () => {
        const { drawerStatus } = await import('../utils/calc/cash.js');
        const { todaySummary } = await import('../utils/calc/today.js');
        expect(drawerStatus({ openingBalance: 0.1, signedOut: false }, { cashDeposits: 0.2 }).availableCash).toBe(0.3);
        const day = new Date(at(D, 12));
        const s = todaySummary({ expenses: [{ id: 'a', date: D, amount: 0.1, category: 'business' }, { id: 'b', date: D, amount: 0.2, category: 'business' }], today: day });
        expect(s.businessExpenses).toBe(0.3);
        expect(todaySummary({ today: day }).isOutflow).toBe(false);
    });
});
