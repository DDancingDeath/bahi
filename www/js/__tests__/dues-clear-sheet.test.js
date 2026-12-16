/**
 * @fileoverview Dues: one "Receive or clear" sheet for a person or a bill (D-109). A person's dues to receive written
 * off as a loss all at once (DUE-WRITEOFF-ALL): each exactly as one Write off, in one transaction, the reason filled in;
 * money effects (M5, profit, net worth, drawer) against the independent oracle; a person's Mark as cleared; partial
 * failure when the dues need more than one transaction.
 */
import { OutstandingManager } from '../modules/outstanding.js';
import { FirebaseService } from '../firebase/firestore-service.js';
import { AuditService } from '../services/audit.js';
import { UIManager } from '../ui/ui-manager.js';
import { AppState } from '../utils/state.js';
import { normalizePartyName } from '../utils/aging.js';
import { dueEvents, sumDueEvents, writeOffStep } from '../utils/due-payments.js';
import { addedDueRecord } from '../utils/added-dues.js';
import { moneySummary } from '../utils/business-metrics.js';
import { createFakeFirestore } from './__mocks__/fake-firestore.js';
import { answerDueSheet } from '../../../tests/fixtures/due-sheet.js';
import * as O from '../../../tests/oracle/oracle.js';

const DUE_DOM = '<div id="due"><div id="dueAging"></div><div id="dueList"></div></div><button id="modalConfirm" class="btn btn-primary"></button>';
const DAY = (d) => new Date(2026, 9, d, 9, 0, 0);
const sale = (id, name, total, due, day, extra = {}) => ({
    id, billNumber: id.toUpperCase(), customerName: name, date: DAY(day).toISOString(), timestamp: DAY(day).getTime(),
    total, items: [], cashPayment: total - due, payment: { cash: total - due, online: 0, due, total: total - due }, ...extra
});
const SITA = normalizePartyName('Sita');

let fake;
let toast;
beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
    jest.setSystemTime(new Date(2026, 9, 21, 10, 0, 0));
    fake = createFakeFirestore();
    jest.spyOn(FirebaseService, 'db', 'get').mockReturnValue(fake.db);
    global.firebase = fake.firebase;
    window.getCollection = (n) => n;
    jest.spyOn(AuditService, 'log').mockResolvedValue(undefined);
    jest.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(true);
    toast = jest.spyOn(UIManager, 'showToast').mockImplementation(() => {});
    jest.spyOn(UIManager, 'hapticFeedback').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
    AppState.currentUser = { uid: 'u1', email: 'o@x' };
    AppState.userName = 'Owner';
    AppState.userRole = 'owner';
    AppState.settings = {};
    AppState.currentDueFilter = 'sale';
    Object.assign(OutstandingManager, { agingBucket: null, partyFilter: null });
    document.body.innerHTML = DUE_DOM;
});
afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    delete window.getCollection;
    delete global.firebase;
    ['salesHistory', 'retailSalesHistory', 'purchaseHistory'].forEach(k => { AppState[k] = []; });
});

/** Sita owes on two retail bills, a due added on Dues, an old-app opening and a wholesale bill; Ravi on one bill. */
function seedShop() {
    const retail = [
        sale('r0', 'Sita', 1000, 600, 2),
        sale('r1', 'sita ', 795, 495, 20),
        addedDueRecord({ id: 'ad1', party: 'Sita', dir: 'theyOwe', amount: 300, mode: 'none', note: '', at: DAY(10), userId: 'u1', userName: 'Owner' }),
        { ...sale('op1', 'Sita', 0, 200, 1), billNumber: 'OLD', openingBalance: { amount: 200, billTotal: 500, paidBefore: 300 } },
        sale('rv1', 'Ravi', 300, 100, 15)
    ];
    const wholesale = [sale('w1', 'Sita', 900, 400, 5, { source: 'sales-tab' })];
    fake.seed('retailSales', retail);
    fake.seed('wholesaleSales', wholesale);
    AppState.retailSalesHistory = JSON.parse(JSON.stringify(retail));
    AppState.salesHistory = JSON.parse(JSON.stringify(wholesale));
    AppState.purchaseHistory = [];
}

const server = () => ({
    retailSales: [...fake.raw('retailSales').values()],
    wholesaleSales: [...fake.raw('wholesaleSales').values()],
    purchases: [],
    expenses: []
});

describe('DUE-WRITEOFF-ALL: Write off as loss for a person (D-109)', () => {
    test('writeOffStep: nothing due is skipped, more than shown stops, else written off whole', () => {
        expect(writeOffStep(0.004, 100)).toBe('none');
        expect(writeOffStep(100, 100)).toBe('write');
        expect(writeOffStep(100.005, 100)).toBe('write');
        expect(writeOffStep(120, 100)).toBe('changed');
    });

    test('all of the person\'s dues (bills, the added due, the opening, retail and wholesale) in ONE transaction, each as one Write off, with the reason filled in', async () => {
        seedShop();
        const before = O.withoutVoided(server());
        const tx = jest.spyOn(fake.db, 'runTransaction');
        let seen = null;
        answerDueSheet(UIManager, OutstandingManager, { choice: 'writeOff', seen: (x) => { seen = { ...x, rows: document.querySelectorAll('.due-wo-more tbody tr').length, summary: document.querySelector('.due-wo-more > summary').textContent, confirm: document.getElementById('modalConfirm') }; } });
        OutstandingManager.renderDue();
        const btn = [...document.querySelectorAll('#dueAgingParties [data-party-pay]')].find(b => b.getAttribute('data-onclick').includes(`'${SITA}'`));
        expect(btn.getAttribute('data-onclick')).toBe(`outstanding.clearParty('${SITA}', '')`);

        expect(await OutstandingManager.clearParty(SITA, '')).toBe(true);

        expect(seen.title).toBe('Receive or clear');
        // Opened on Receive payment; choosing Write off makes the confirm a red "Write off ₹X"
        expect(seen.opts).toMatchObject({ confirmLabel: 'Record payment', danger: false });
        expect([seen.confirm.textContent, seen.confirm.classList.contains('btn-danger')]).toEqual(['Write off ₹1,995', true]);
        expect(seen.html).toContain('5 dues, ₹1,995 in all, will not be received');
        expect([seen.rows, seen.summary]).toEqual([5, 'Show the 5 dues']);
        expect(tx).toHaveBeenCalledTimes(1);
        const want = { r0: 600, r1: 495, ad1: 300, op1: 200 };
        Object.entries(want).forEach(([id, amount]) => {
            const b = fake.raw('retailSales').get(id);
            expect(b).toMatchObject({ cleared: true, openDue: false, payment: { due: 0, writtenOff: amount } });
            expect(b.payments.at(-1)).toMatchObject({ kind: 'writeOff', amount, reason: 'Not paid for a long time', recordedById: 'u1' });
            expect(fake.raw('auditLogs').get(`wo_${b.payments.at(-1).id}`)).toMatchObject({ action: 'CLEAR_DUE', details: { method: 'writeOff', amount, transactionType: 'retail' } });
        });
        expect(fake.raw('wholesaleSales').get('w1')).toMatchObject({ payment: { due: 0, writtenOff: 400 } });
        expect(fake.raw('auditLogs').size).toBe(5);
        expect(fake.raw('retailSales').get('rv1').payment.due).toBe(100);
        expect(toast).toHaveBeenLastCalledWith('✓ 5 dues written off: ₹1,995');
        // The person leaves Dues; Ravi stays
        expect(OutstandingManager.findParty(SITA).party).toBeNull();
        expect(document.getElementById('dueAgingParties').textContent).toContain('Ravi');
        expect(document.getElementById('dueAgingParties').textContent).not.toContain('Sita');

        // Money, against the oracle: M5 up and profit down by what was written off (an old-app opening written off
        // is not a bad debt, as before); no money moved (drawer, M12); net worth down by every due written off
        const after = O.withoutVoided(server());
        const [m0, m1] = [O.metrics(before), O.metrics(after)];
        expect(m1.M5_badDebts - m0.M5_badDebts).toBe(1795);
        expect(m0.M6_profit - m1.M6_profit).toBe(1795);
        expect([m1.M12_inCash, m1.M12_inOnline]).toEqual([m0.M12_inCash, m0.M12_inOnline]);
        expect(O.netWorth(before) - O.netWorth(after)).toBe(1995);
        const app = moneySummary({ ...JSON.parse(JSON.stringify(after)), sessions: [] }, { from: -Infinity, to: Infinity });
        // The app's Money (M5) is the oracle's; its profit needs a stock history, which this shop has not got
        expect(app.M5).toBe(m1.M5_badDebts);
        const events = sumDueEvents(dueEvents({ bills: { retail: after.retailSales, wholesale: after.wholesaleSales }, from: DAY(21).setHours(0), to: DAY(22).setHours(0) }));
        expect(events).toMatchObject({ receivedCash: 0, receivedOnline: 0, writtenOffReceivable: 1795 });
        // Statements keep each due, written off (the party's bills carry their write-off entry)
        expect(after.retailSales.filter(b => b.customerName.trim() === 'Sita' || b.customerName === 'sita ').every(b => b.payments.at(-1).kind === 'writeOff')).toBe(true);
    });

    test('a reason typed is kept; one or two letters is refused under the field, as before', async () => {
        seedShop();
        let opts = null;
        answerDueSheet(UIManager, OutstandingManager, { choice: 'writeOff', reason: 'ab', ok: false, seen: (x) => { opts = x.opts; } });
        await OutstandingManager.clearParty(SITA, '');
        expect(opts.validate()).toBe(false);
        expect(document.getElementById('writeOffReasonError').textContent).toBe('Please write a reason for the write-off');
        document.getElementById('writeOffReason').value = '';
        expect(opts.validate()).toBe(true);
        answerDueSheet(UIManager, OutstandingManager, { choice: 'writeOff', reason: 'Left the town' });
        expect(await OutstandingManager.clearParty(SITA, 'retail')).toBe(true);
        expect(fake.raw('retailSales').get('r0').payments.at(-1).reason).toBe('Left the town');
    });

    test('a due raised on another phone meanwhile: nothing is written off, the user is told', async () => {
        seedShop();
        fake.raw('retailSales').get('r1').payment.due = 795;
        answerDueSheet(UIManager, OutstandingManager, { choice: 'writeOff' });
        expect(await OutstandingManager.clearParty(SITA, '')).toBe(false);
        expect(toast).toHaveBeenLastCalledWith('A due changed meanwhile; nothing was written off. Check and try again');
        expect(fake.raw('auditLogs').size).toBe(0);
        expect(fake.raw('retailSales').get('r0').payment.due).toBe(600);
    });

    test('more dues than one transaction holds: written in chunks; a failed chunk says how many were written, and trying again writes only the rest', async () => {
        const many = Array.from({ length: 205 }, (_, i) => sale(`m${String(i).padStart(3, '0')}`, 'Mohan', 100, 50, 1 + (i % 19), { timestamp: DAY(1).getTime() + i }));
        fake.seed('retailSales', many);
        AppState.retailSalesHistory = JSON.parse(JSON.stringify(many));
        const run = fake.db.runTransaction.bind(fake.db);
        const tx = jest.spyOn(fake.db, 'runTransaction')
            .mockImplementationOnce(run)
            .mockImplementationOnce(async () => { throw Object.assign(new Error('refused'), { code: 'permission-denied' }); });
        answerDueSheet(UIManager, OutstandingManager, { choice: 'writeOff' });
        expect(await OutstandingManager.clearParty(normalizePartyName('Mohan'), 'retail')).toBe(false);
        expect(tx).toHaveBeenCalledTimes(2);
        expect(toast).toHaveBeenLastCalledWith('200 of 205 dues written off (₹10,000); the rest were not. Try again for the rest.');
        const open = () => [...fake.raw('retailSales').entries()].filter(([, b]) => b.payment.due > 0).map(([id]) => id);
        expect(open()).toEqual(['m200', 'm201', 'm202', 'm203', 'm204']);
        // Again: only the 5 left, written off once
        tx.mockRestore();
        answerDueSheet(UIManager, OutstandingManager, { choice: 'writeOff' });
        expect(await OutstandingManager.clearParty(normalizePartyName('Mohan'), 'retail')).toBe(true);
        expect(toast).toHaveBeenLastCalledWith('✓ 5 dues written off: ₹250');
        expect(open()).toEqual([]);
        expect(fake.raw('auditLogs').size).toBe(205);
        expect([...fake.raw('retailSales').values()].every(b => b.payments.filter(p => p.kind === 'writeOff').length === 1)).toBe(true);
    });

    test('a batch whose answer is lost is never called "not written off": the user is told to check, and trying again writes off only what is still due', async () => {
        const many = Array.from({ length: 201 }, (_, i) => sale(`k${String(i).padStart(3, '0')}`, 'Kamal', 100, 50, 1 + (i % 19), { timestamp: DAY(1).getTime() + i }));
        fake.seed('retailSales', many);
        AppState.retailSalesHistory = JSON.parse(JSON.stringify(many));
        const run = fake.db.runTransaction.bind(fake.db);
        const tx = jest.spyOn(fake.db, 'runTransaction')
            .mockImplementationOnce(run)
            .mockImplementationOnce(async (fn) => { await run(fn); throw Object.assign(new Error('deadline'), { code: 'deadline-exceeded' }); });
        answerDueSheet(UIManager, OutstandingManager, { choice: 'writeOff' });
        expect(await OutstandingManager.clearParty(normalizePartyName('Kamal'), 'retail')).toBe(false);
        expect(toast).toHaveBeenLastCalledWith('No answer from the server: check their dues, then try again for any still due');
        tx.mockRestore();
        AppState.retailSalesHistory = [...fake.raw('retailSales').entries()].map(([id, b]) => ({ ...b, id }));
        answerDueSheet(UIManager, OutstandingManager, { choice: 'writeOff' });
        expect(await OutstandingManager.clearParty(normalizePartyName('Kamal'), 'retail')).toBe(false);
        expect(toast).toHaveBeenLastCalledWith('Nothing is due for this party');
        expect(fake.raw('auditLogs').size).toBe(201);
    });

    test('Purchases: Record payment | Clear due with Paid in cash / Paid online only, no write-off', async () => {
        const p = { id: 'p1', billNumber: 'P1', customerName: 'Ram', date: DAY(3).toISOString(), timestamp: DAY(3).getTime(), grandTotal: 500, payment: { cash: 0, online: 0, due: 500, total: 0 } };
        fake.seed('purchases', [p]);
        AppState.purchaseHistory = [{ ...p }];
        AppState.currentDueFilter = 'purchase';
        let seen = null;
        answerDueSheet(UIManager, OutstandingManager, { ok: false, seen: (x) => { seen = x; } });
        OutstandingManager.renderDue();
        expect(document.querySelector('#dueAgingParties [data-party-pay]').textContent).toBe('Pay or clear');
        await OutstandingManager.clearParty(normalizePartyName('Ram'), 'purchase');
        expect(seen.title).toBe('Pay or clear');
        expect([...document.querySelectorAll('[data-clear-choice]')].map(b => b.textContent)).toEqual(['Record payment', 'Clear due']);
        expect(document.getElementById('ppAmount').labels[0].textContent).toBe('Amount paid');
        expect([...document.querySelectorAll('#clearMethodSet label')].map(l => l.textContent.trim())).toEqual(['Paid in cash (₹500)', 'Paid online (₹500)']);
        expect(document.querySelector('input[name="clearMethod"][value="writeOff"]')).toBeNull();
    });
});

describe('Clear due for a person (D-109, D-110)', () => {
    test('received in cash: every listed due settled in one transaction and marked cleared, as Complete all due', async () => {
        seedShop();
        const tx = jest.spyOn(fake.db, 'runTransaction');
        answerDueSheet(UIManager, OutstandingManager, { choice: 'clear', clearMethod: 'cash' });
        expect(await OutstandingManager.clearParty(SITA, 'retail')).toBe(true);
        expect(tx).toHaveBeenCalledTimes(1);
        ['r0', 'r1', 'ad1', 'op1'].forEach(id => {
            const b = fake.raw('retailSales').get(id);
            expect(b).toMatchObject({ cleared: true, payment: { due: 0 } });
            expect(b.payments.at(-1)).toMatchObject({ settlesDue: true, bulk: true, online: 0 });
        });
        expect(fake.raw('wholesaleSales').get('w1').payment.due).toBe(400);
        expect(toast).toHaveBeenLastCalledWith('✓ 4 dues cleared: ₹1,595');
        const after = server();
        const events = sumDueEvents(dueEvents({ bills: { retail: after.retailSales }, from: DAY(21).setHours(0), to: DAY(22).setHours(0) }));
        expect(events).toMatchObject({ receivedCash: 1595, receivedOnline: 0, writtenOffReceivable: 0 });
    });

    test('not received: written off as a loss: all their dues to receive at once (retail and wholesale), the reason only for it', async () => {
        seedShop();
        let seen = null;
        answerDueSheet(UIManager, OutstandingManager, { choice: 'clear', clearMethod: 'cash', ok: false, seen: (x) => { seen = { ...x, box: document.getElementById('writeOffReasonField').hidden, confirm: document.getElementById('modalConfirm').textContent }; } });
        await OutstandingManager.clearParty(SITA, 'retail');
        expect([seen.box, seen.confirm]).toEqual([true, 'Clear ₹1,595']);
        answerDueSheet(UIManager, OutstandingManager, { choice: 'clear', clearMethod: 'writeOff', reason: 'Shop closed' });
        expect(await OutstandingManager.clearParty(SITA, 'retail')).toBe(true);
        expect(fake.raw('retailSales').get('r1').payments.at(-1)).toMatchObject({ kind: 'writeOff', amount: 495, reason: 'Shop closed' });
        expect(fake.raw('wholesaleSales').get('w1').payment).toMatchObject({ due: 0, writtenOff: 400 });
        expect(toast).toHaveBeenLastCalledWith('✓ 5 dues written off: ₹1,995');
    });

    test('D-115: a member clears a whole person (Clear due, as everyone may) and the owners get ONE Dues change; partial and bill payments notify too', async () => {
        seedShop();
        AppState.userRole = 'staff';
        AppState.currentUser = { uid: 'm1', email: 'm@x' };
        AppState.userName = 'Ravi';
        const notify = jest.spyOn(FirebaseService, 'notifyDueChange').mockResolvedValue(1);
        let seen = null;
        answerDueSheet(UIManager, OutstandingManager, { ok: false, seen: (x) => { seen = x; } });
        await OutstandingManager.clearParty(SITA, 'retail');
        expect([...document.querySelectorAll('[data-clear-choice]')].map(b => b.textContent)).toEqual(['Record payment', 'Clear due']);
        expect(seen.choice).toBe('receive');
        // the whole person in cash: one notification with the total and the number of dues
        answerDueSheet(UIManager, OutstandingManager, { choice: 'clear', clearMethod: 'cash' });
        expect(await OutstandingManager.clearParty(SITA, 'retail')).toBe(true);
        expect(notify).toHaveBeenCalledTimes(1);
        expect(notify.mock.calls[0][0]).toMatchObject({ action: 'cleared', kind: 'retailSales', party: 'Sita', amount: 1595, method: 'cash', count: 4 });
        // a person's write-off of the rest (the wholesale bill): one more
        answerDueSheet(UIManager, OutstandingManager, { choice: 'writeOff' });
        // (a manager: members don't see wholesale dues by default)
        AppState.userRole = 'manager';
        expect(await OutstandingManager.clearParty(SITA, '')).toBe(true);
        AppState.userRole = 'staff';
        expect(notify).toHaveBeenCalledTimes(2);
        expect(notify.mock.calls[1][0]).toMatchObject({ action: 'written_off', kind: 'wholesaleSales', amount: 400, billId: 'w1' });
        // a part payment on a bill leaves a balance: "₹Y still due"
        answerDueSheet(UIManager, OutstandingManager, { choice: 'receive', amount: 40, method: 'online' });
        expect(await OutstandingManager.clearBill('rv1', 'retail')).toBe(true);
        expect(notify).toHaveBeenCalledTimes(3);
        expect(notify.mock.calls[2][0]).toMatchObject({ action: 'paid', party: 'Ravi', amount: 40, left: 60, method: 'online', billId: 'rv1' });
        // the rest: cleared by that payment ("· cleared")
        answerDueSheet(UIManager, OutstandingManager, { choice: 'receive', amount: 60, method: 'cash' });
        expect(await OutstandingManager.clearBill('rv1', 'retail')).toBe(true);
        expect(notify.mock.calls[3][0]).toMatchObject({ action: 'paid', amount: 60, left: 0 });
        // the event ids are the entries' own, so a retry never notifies twice
        expect(new Set(notify.mock.calls.map(c => c[0].eventId)).size).toBe(4);
    });
});
