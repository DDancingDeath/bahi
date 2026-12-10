/**
 * Workers / Salaries (#373): owner only, read once per open, each tap writes one change, each pay or
 * advance is saved with its one expense (WP-12; cash / online always picked) or linked to one already
 * in Expenses, and the month's state and cards come from utils/worker-pay.js (WP-*).
 */
jest.mock('../firebase/repos/workers.js', () => ({
    loadWorkers: jest.fn(),
    addWorker: jest.fn(),
    updateWorker: jest.fn(),
    deleteWorker: jest.fn(),
    addEntry: jest.fn(),
    removeEntry: jest.fn(),
    payWrite: jest.fn((id, entry) => ({ payWrite: id, entry })),
    linkedWrite: jest.fn((id, payId) => ({ linkedWrite: id, payId }))
}));

import * as repo from '../firebase/repos/workers.js';
import { WorkersManager as W } from '../modules/workers.js';
import { AppState } from '../utils/state.js';
import { UIManager } from '../ui/ui-manager.js';
import { FirebaseService } from '../firebase/firestore-service.js';
import * as billStatus from '../ui/bill-status.js';
import { todayLocalISO, daysInMonth } from '../utils/dates.js';
import { monthKeyOf, addMonthKey } from '../utils/worker-pay.js';
import { payDueReminder } from '../utils/pay-reminder.js';

const NOW = monthKeyOf(new Date());
const PREV = addMonthKey(NOW, -1);
const ramu = () => ({ id: 'w1', name: 'Ramu', startMonth: PREV, active: true, pays: [{ from: PREV, amount: 9000 }], entries: [
    { id: 'a', month: PREV, date: `${PREV}-28`, amount: 9000, kind: 'pay', mode: 'cash' },
    { id: 'b', month: NOW, date: `${NOW}-05`, amount: 3000, kind: 'advance', mode: 'cash' }
] });
const body = () => document.getElementById('workersBody');

beforeEach(() => {
    document.body.innerHTML = '<div id="workers" class="tab active"><div id="workersBody"></div></div><div id="toast"></div>';
    AppState.userRole = 'owner';
    jest.clearAllMocks();
    W.reset();
    repo.loadWorkers.mockResolvedValue([ramu()]);
    jest.spyOn(UIManager, 'showToast').mockImplementation(() => {});
    AppState.expensesHistory = [];
    AppState.settings = {};
    saved = [];
    jest.spyOn(FirebaseService, 'startSaveExpense').mockImplementation((expense, opts) => {
        const record = { id: `exp${saved.length + 1}`, ...expense };
        saved.push({ expense, opts, record });
        return { record, committed: Promise.resolve(), stored: Promise.resolve(true) };
    });
    jest.spyOn(FirebaseService, 'linkExpense').mockResolvedValue(undefined);
    jest.spyOn(FirebaseService, 'voidExpense').mockResolvedValue({});
});
afterEach(() => jest.restoreAllMocks());
let saved;

test('a member or manager gets no read and no data', async () => {
    AppState.userRole = 'manager';
    await W.init();
    expect(repo.loadWorkers).not.toHaveBeenCalled();
    expect(body().textContent).toMatch(/Crew is off for your role/);
});

test('Crew switched on for a role (D-086): that role reads and sees the crew; deleting a member stays the owner\'s', async () => {
    AppState.userRole = 'staff';
    AppState.settings = { ...(AppState.settings || {}), roleAccess: { staff: { crew: true } } };
    try {
        await W.init();
        expect(repo.loadWorkers).toHaveBeenCalledTimes(1);
        expect(body().querySelector('[data-worker="w1"]')).not.toBeNull();
        expect(body().innerHTML).not.toContain('workers.deleteMember()');
    } finally {
        delete AppState.settings.roleAccess;
    }
});

test('the owner reads once per open; the month shows part-paid and the cards', async () => {
    await W.init();
    await W.init();
    expect(repo.loadWorkers).toHaveBeenCalledTimes(2);
    expect(body().querySelector('[data-worker="w1"] [data-wp-state]').textContent).toBe('Part-paid, ₹3,000 of ₹9,000');
    expect(body().querySelector('[data-worker="w1"] [data-wp-state]').className).toBe('tag');
    expect(body().querySelector('[data-worker="w1"] .tone-neg')).toBeNull();
    const card = (id) => body().querySelector(`[data-wp="${id}"]`).textContent;
    expect([card('WP-7'), card('WP-8'), card('WP-9')]).toEqual(['₹9,000', '₹3,000', '₹6,000']);
    expect(body().querySelector('[data-wp="WP-10"]').textContent).toBe('₹0');
    expect(body().querySelectorAll('.wp-metrics .metric')).toHaveLength(4);
    W.step(-1);
    expect(card('WP-8')).toBe('₹9,000');
    expect(body().querySelector('[data-worker="w1"] [data-wp-state]').textContent).toBe('Paid');
});

test('recording pay saves one Salaries expense with the entry in one batch; Cash to start with; nothing with a bad amount', async () => {
    await W.init();
    W.open('w1');
    W.showForm('pay');
    expect([...document.querySelectorAll('[data-wp-seg="mode"] [aria-pressed="true"]')].map(b => b.textContent)).toEqual(['Cash']);
    document.getElementById('wpAmount').value = '6000.5';
    await W.savePay();
    expect(FirebaseService.startSaveExpense).not.toHaveBeenCalled();
    document.getElementById('wpAmount').value = '6000';
    await W.savePay();
    expect(repo.addEntry).not.toHaveBeenCalled();
    const entry = repo.payWrite.mock.calls[0][1];
    expect(entry).toMatchObject({ month: NOW, amount: 6000, kind: 'pay', mode: 'cash', date: todayLocalISO() });
    expect(saved[0].expense).toMatchObject({ type: 'Salaries', personName: 'Ramu', category: 'business', amount: 6000, paymentMode: 'cash', workerId: 'w1', workerPayId: entry.id });
    expect(saved[0].opts.withBatch).toBe(repo.payWrite.mock.results[0].value);
    expect(body().querySelector('[data-worker="w1"] [data-wp-state]').textContent).toBe('Paid');
});

test('"Already entered in Expenses" links the expense picked; older entries: marked, added to Money one by one; a linked one is voided with its expense', async () => {
    AppState.expensesHistory = [{ id: 'x', type: 'Pay Ramu', amount: 6000, category: 'business', paymentMode: 'online', day: todayLocalISO() }];
    jest.spyOn(billStatus, 'askReason').mockResolvedValue('wrong month');
    await W.init();
    W.open('w1');
    expect(body().querySelectorAll('[data-wp-not-in-money]')).toHaveLength(2);
    W.showForm('pay');
    W.pick('inExp', 'have');
    await W.savePay();
    expect(UIManager.showToast).toHaveBeenLastCalledWith('Pick the expense this pay is.', 'warning');
    W.pick('expenseId', 'x');
    await W.savePay();
    expect(FirebaseService.startSaveExpense).not.toHaveBeenCalled();
    const entry = repo.payWrite.mock.calls[0][1];
    expect(FirebaseService.linkExpense).toHaveBeenCalledWith('x', { workerId: 'w1', workerPayId: entry.id }, repo.payWrite.mock.results[0].value);
    expect(entry).toMatchObject({ amount: 6000, mode: 'online' });

    await W.addToMoney('w1', 'b');
    expect(saved[0].expense).toMatchObject({ type: 'Salaries', amount: 3000, paymentMode: 'cash', day: `${NOW}-05`, workerId: 'w1', workerPayId: 'b' });
    expect(repo.linkedWrite).toHaveBeenCalledWith('w1', 'b');
    expect(body().querySelector('[data-entry="b"] [data-wp-not-in-money]')).toBeNull();
    await W.removeEntry('w1', 'b');
    expect(FirebaseService.voidExpense).toHaveBeenCalledWith('exp1', 'wrong month');
    expect(repo.removeEntry).not.toHaveBeenCalled();
    expect(body().querySelector('[data-entry="b"]')).toBeNull();
});

test('a raise counts from its month; marking as left adds a pay of 0 after the last month', async () => {
    await W.init();
    W.open('w1');
    W.showForm('edit');
    document.getElementById('wpPay').value = '10000';
    await W.saveEdit();
    expect(repo.updateWorker).toHaveBeenLastCalledWith('w1', { name: 'Ramu', startMonth: PREV, pays: [{ from: PREV, amount: 9000 }, { from: NOW, amount: 10000 }] });
    W.showForm('left');
    await W.saveLeft();
    expect(repo.updateWorker).toHaveBeenLastCalledWith('w1', { active: false, pays: [{ from: PREV, amount: 9000 }, { from: NOW, amount: 10000 }, { from: addMonthKey(NOW, 1), amount: 0 }] });
});

test('a worker who left: the start month cannot move to or past the month pay stopped, so they can always work again', async () => {
    const stop = addMonthKey(NOW, 1);
    repo.loadWorkers.mockResolvedValue([{ ...ramu(), active: false, pays: [{ from: PREV, amount: 9000 }, { from: stop, amount: 0 }] }]);
    await W.init();
    W.open('w1');
    W.showForm('edit');
    expect(document.getElementById('wpPay')).toBeNull();
    expect(document.getElementById('wpStart').getAttribute('max')).toBe(NOW);
    document.getElementById('wpStart').value = stop;
    await W.saveEdit();
    expect(repo.updateWorker).not.toHaveBeenCalled();
    expect(UIManager.showToast).toHaveBeenLastCalledWith(expect.stringMatching(/before the month they stopped/), 'warning');
    W.rejoin();
    expect(document.getElementById('wpPay').value).toBe('9000');
    expect(document.getElementById('wpPayFrom').value).toBe(NOW);
    await W.saveEdit();
    expect(repo.updateWorker).toHaveBeenLastCalledWith('w1', { name: 'Ramu', startMonth: PREV, active: true, pays: [{ from: PREV, amount: 9000 }, { from: NOW, amount: 9000 }] });
});

test('working again with no earlier pay asks for the pay instead of a dead end', async () => {
    repo.loadWorkers.mockResolvedValue([{ ...ramu(), active: false, pays: [{ from: PREV, amount: 0 }] }]);
    await W.init();
    W.open('w1');
    W.rejoin();
    expect(repo.updateWorker).not.toHaveBeenCalled();
    document.getElementById('wpPay').value = '8000';
    await W.saveEdit();
    expect(repo.updateWorker).toHaveBeenLastCalledWith('w1', { name: 'Ramu', startMonth: PREV, active: true, pays: [{ from: PREV, amount: 0 }, { from: NOW, amount: 8000 }] });
});

test('Today\'s salaries due (WP-11) is kept when the page loads and saves, without another read; the daily refresh reads once, owner only', async () => {
    localStorage.clear();
    AppState.currentUser = { uid: 'o1' };
    await W.init();
    expect(repo.loadWorkers).toHaveBeenCalledTimes(1);
    expect(payDueReminder(localStorage, 'o1', NOW)).toMatchObject({ count: 1, due: 6000 });
    W.open('w1');
    W.showForm('pay');
    W.pick('mode', 'cash');
    document.getElementById('wpAmount').value = '6000';
    await W.savePay();
    expect(payDueReminder(localStorage, 'o1', NOW)).toBeNull();
    expect(repo.loadWorkers).toHaveBeenCalledTimes(1);

    localStorage.clear();
    W.reset();
    repo.loadWorkers.mockResolvedValue([ramu()]);
    expect(await W.refreshPayDue()).toBe(true);
    expect(repo.loadWorkers).toHaveBeenCalledTimes(2);
    expect(payDueReminder(localStorage, 'o1', NOW)).toMatchObject({ count: 1, due: 6000 });
    expect(payDueReminder(localStorage, 'o1', addMonthKey(NOW, 1))).toMatchObject({ count: 1, due: 15000 });
    AppState.userRole = 'manager';
    expect(await W.refreshPayDue()).toBe(false);
    expect(repo.loadWorkers).toHaveBeenCalledTimes(2);
    AppState.currentUser = null;
});

test('a background refresh still in flight when the page loads and saves never overwrites the page\'s newer figure', async () => {
    localStorage.clear();
    AppState.currentUser = { uid: 'o1' };
    let answer;
    repo.loadWorkers.mockReturnValueOnce(new Promise(r => { answer = r; }));
    const refresh = W.refreshPayDue();
    await W.init();
    W.open('w1');
    W.showForm('pay');
    W.pick('mode', 'cash');
    document.getElementById('wpAmount').value = '6000';
    await W.savePay();
    expect(payDueReminder(localStorage, 'o1', NOW)).toBeNull();
    answer([ramu()]);
    expect(await refresh).toBe(false);
    expect(payDueReminder(localStorage, 'o1', NOW)).toBeNull();
    AppState.currentUser = null;
});

test('F63/F39, D-078: a skeleton while loading; then one control row (month, ⓘ, compact + Add member), the counts above the list; forms open in a sheet', async () => {
    let done;
    repo.loadWorkers.mockReturnValue(new Promise(r => { done = r; }));
    const open = W.init();
    expect(body().querySelector('.skel-list[role="status"] .skel')).not.toBeNull();
    expect(body().querySelector('p.empty')).toBeNull();
    expect(body().textContent).toContain('Loading…');
    done([ramu()]);
    await open;
    const row = body().querySelector('.page-tools');
    expect(row).toBe(body().firstElementChild);
    expect(row.querySelector('#workersMonth')).not.toBeNull();
    expect(row.querySelector('details.info-tip .info-pop').textContent).toMatch(/Monthly pay per member/);
    const add = row.lastElementChild;
    expect(add.matches('button.btn-icon.wp-add[data-onclick="workers.showForm(\'add\')"]')).toBe(true);
    expect(add.getAttribute('aria-label')).toBe('Add member');
    expect(add.textContent.trim()).toBe('');
    expect(body().querySelector('.wp-counts').nextElementSibling.classList.contains('wp-list')).toBe(true);
    expect(body().querySelector('.wp-list .row.row-1[data-worker="w1"]')).not.toBeNull();
    W.showForm('add');
    const sheet = document.getElementById('wpSheet');
    expect(sheet.classList.contains('active')).toBe(true);
    expect(sheet.querySelector('#wpAddForm')).not.toBeNull();
    expect(body().querySelector('#wpAddForm')).toBeNull();
    expect(sheet.querySelector('.app-dialog').getAttribute('aria-labelledby')).toBe(sheet.querySelector('#wpAddForm h3').id);
    // Cancel (Esc, Back and a tap outside press it: data-dismiss) closes the sheet
    expect(sheet.querySelector('[data-dismiss][data-onclick="workers.cancel()"]')).not.toBeNull();
    W.cancel();
    expect(sheet.classList.contains('active')).toBe(false);
    expect(sheet.querySelector('#wpAddForm')).toBeNull();
});

describe('audit 2026-12-08', () => {
    const later = () => ({ id: 'w2', name: 'Sunil', startMonth: NOW, active: true, pays: [{ from: NOW, amount: 6000 }], entries: [] });
    const gone = () => ({ id: 'w3', name: 'Mohan', startMonth: PREV, active: false, pays: [{ from: PREV, amount: 5000 }, { from: NOW, amount: 0 }], entries: [
        { id: 'm1', month: PREV, date: `${PREV}-28`, amount: 5000, kind: 'pay', mode: 'cash', expenseId: 'xm' }] });

    test('a raise from this month keeps last month paid at the old pay (no re-pricing)', async () => {
        await W.init();
        W.open('w1');
        W.showForm('edit');
        document.getElementById('wpPay').value = '12000';
        await W.saveEdit();
        expect(body().querySelector(`#wpDetail tr[data-month="${PREV}"] [data-wp-state]`).dataset.wpState).toBe('paid');
        expect(body().querySelector(`#wpDetail tr[data-month="${NOW}"]`).textContent).toContain('₹12,000');
        W.step(-1);
        expect(body().querySelector('[data-worker="w1"] [data-wp-state]').textContent).toBe('Paid');
    });

    test('the open member\'s details sit under their row; counts show only the states there are; who left with nothing owed folds away', async () => {
        repo.loadWorkers.mockResolvedValue([ramu(), later(), gone()]);
        await W.init();
        expect([...body().querySelectorAll('[data-wp-count]')].map(x => [x.dataset.wpCount, x.textContent])).toEqual([['due', '1 due'], ['part', '1 part-paid']]);
        expect(body().querySelector('.wp-ended [data-worker="w3"]')).not.toBeNull();
        expect(body().querySelector('#wpLeftListToggle').getAttribute('aria-expanded')).toBe('false');
        W.open('w1');
        expect(body().querySelector('[data-worker="w1"]').closest('.wp-list').nextElementSibling.id).toBe('wpDetail');
        expect(body().querySelector('#wpDetail').nextElementSibling.querySelector('[data-worker="w2"]')).not.toBeNull();
        expect([...body().querySelectorAll('#wpDetail .wp-more .menu-list button')].map(b => b.textContent.trim())).toEqual(['Share', 'Edit', 'Mark as left']);
        W.open('w2');
        expect([...body().querySelectorAll('#wpDetail .wp-more .menu-list button')].map(b => b.textContent.trim())).toEqual(['Share', 'Edit', 'Mark as left', 'Delete member']);
        jest.spyOn(UIManager, 'showModal').mockResolvedValue(true);
        repo.deleteWorker.mockResolvedValue();
        await W.deleteMember();
        expect(repo.deleteWorker).toHaveBeenCalledWith('w2');
        expect(body().querySelector('[data-worker="w2"]')).toBeNull();
    });

    test('the row shows the state once (no repeated "still to pay"); the pay form starts at what is left, its ⓘ by the title', async () => {
        await W.init();
        const trail = body().querySelector('[data-worker="w1"] .row-trail');
        expect(trail.textContent.trim()).toBe('Part-paid, ₹3,000 of ₹9,000');
        W.open('w1');
        W.showForm('pay');
        expect(document.getElementById('wpAmount').value).toBe('6000');
        expect(document.querySelector('#wpPayForm .wp-form-head h3 + .info-tip')).not.toBeNull();
        expect(document.querySelector('#wpPayForm').textContent).not.toContain('Counts once');
        expect(document.querySelector('#wpPayForm p details')).toBeNull();
    });

    test('a member who starts after the 1st is paid that month for the days from then; leaving mid-month pays up to the last day', async () => {
        repo.addWorker.mockResolvedValue('w9');
        await W.init();
        W.showForm('add');
        document.getElementById('wpName').value = 'Sunil';
        document.getElementById('wpPay').value = '9000';
        document.getElementById('wpStart').value = `${NOW}-16`;
        await W.saveWorker();
        const days = daysInMonth(`${NOW}-01`);
        const first = Math.round(9000 * (days - 15) / days);
        expect(repo.addWorker).toHaveBeenCalledWith({ name: 'Sunil', startMonth: NOW, pays: [{ from: NOW, amount: first }, { from: addMonthKey(NOW, 1), amount: 9000 }] });
        expect(body().querySelector('[data-worker="w9"] .row-meta').textContent).toBe('₹9,000 a month');

        W.open('w1');
        W.showForm('left');
        document.getElementById('wpLastDay').value = `${NOW}-10`;
        await W.saveLeft();
        expect(repo.updateWorker).toHaveBeenLastCalledWith('w1', { active: false, pays: [{ from: PREV, amount: 9000 }, { from: NOW, amount: Math.round(9000 * 10 / days) }, { from: addMonthKey(NOW, 1), amount: 0 }] });
        W.rejoin();
        expect(document.getElementById('wpPay').value).toBe('9000');
    });

    test('Edit in the first month of a member who joined mid-month: the full pay from next month is filled in; saving keeps the part month', async () => {
        const pays = [{ from: NOW, amount: 1 }, { from: addMonthKey(NOW, 1), amount: 9000 }];
        const days = daysInMonth(`${NOW}-01`);
        pays[0].amount = Math.round(9000 * (days - 15) / days);
        repo.loadWorkers.mockResolvedValue([{ id: 'w5', name: 'Sunil', startMonth: NOW, active: true, pays, entries: [] }]);
        await W.init();
        W.open('w5');
        W.showForm('edit');
        expect([document.getElementById('wpPay').value, document.getElementById('wpPayFrom').value]).toEqual(['9000', addMonthKey(NOW, 1)]);
        await W.saveEdit();
        expect(repo.updateWorker).toHaveBeenLastCalledWith('w5', { name: 'Sunil', startMonth: NOW, pays });
        W.showForm('edit');
        document.getElementById('wpPay').value = '10000';
        await W.saveEdit();
        expect(repo.updateWorker).toHaveBeenLastCalledWith('w5', { name: 'Sunil', startMonth: NOW, pays: [pays[0], { from: addMonthKey(NOW, 1), amount: 10000 }] });
    });

    test('Edit of a member who starts next month after the 1st: the pay from then is filled in and a name change keeps the part month', async () => {
        const start = addMonthKey(NOW, 1);
        const pays = [{ from: start, amount: 2000 }, { from: addMonthKey(start, 1), amount: 9000 }];
        repo.loadWorkers.mockResolvedValue([{ id: 'w6', name: 'Raj', startMonth: start, active: true, pays, entries: [] }]);
        await W.init();
        W.open('w6');
        W.showForm('edit');
        expect([document.getElementById('wpPay').value, document.getElementById('wpPayFrom').value]).toEqual(['9000', addMonthKey(start, 1)]);
        document.getElementById('wpName').value = 'Raju';
        await W.saveEdit();
        expect(repo.updateWorker).toHaveBeenLastCalledWith('w6', { name: 'Raju', startMonth: start, pays });
    });

    test('Share sends the month on WhatsApp as text: pay, each payment, what is left', async () => {        const open = jest.fn(() => ({}));
        window.open = open;
        await W.init();
        W.open('w1');
        const text = W.statementText();
        expect(text.split('\n')).toEqual([expect.stringMatching(/^Ramu · /), 'Pay: ₹9,000', expect.stringMatching(/ · ₹3,000 · Advance · Cash$/), '₹6,000 still to pay']);
        W.share();
        expect(open.mock.calls[0][0]).toBe(`https://wa.me/?text=${encodeURIComponent(text)}`);
    });

    test('a salary expense voided in Expenses takes the pay off the page and Today\'s line at once; not loaded: one read, only when the line is kept', async () => {
        localStorage.clear();
        AppState.currentUser = { uid: 'o1' };
        await W.init();
        expect(payDueReminder(localStorage, 'o1', NOW)).toMatchObject({ due: 6000 });
        expect(await W.payVoided({ coll: 'workers', docId: 'w1', payId: 'b' })).toBe(true);
        expect(payDueReminder(localStorage, 'o1', NOW)).toMatchObject({ due: 9000 });
        expect(body().querySelector('[data-worker="w1"] [data-wp-state]').textContent).toBe('₹9,000 due');

        W.reset();
        expect(await W.payVoided({ coll: 'workers', docId: 'w1', payId: 'b' })).toBe(true);
        expect(repo.loadWorkers).toHaveBeenCalledTimes(2);
        localStorage.clear();
        expect(await W.payVoided({ coll: 'workers', docId: 'w1', payId: 'b' })).toBe(false);
        expect(await W.payVoided({ coll: 'recurringBills', docId: 'b1', payId: 'p' })).toBe(false);
        expect(repo.loadWorkers).toHaveBeenCalledTimes(2);
        AppState.currentUser = null;
    });

    test('what is owed from months ago is coloured by its oldest unpaid month', async () => {
        const old = addMonthKey(NOW, -6);
        repo.loadWorkers.mockResolvedValue([{ id: 'w4', name: 'Raju', startMonth: old, active: true, pays: [{ from: old, amount: 5000 }], entries: [] }]);
        await W.init();
        expect(body().querySelector('[data-worker="w4"] [data-wp-state]').classList.contains('neg')).toBe(true);
    });
});

describe('owner, 9 Dec 2026', () => {
    test('a pay or an advance starts at Cash; Online once picked stays through a redraw', async () => {
        await W.init();
        W.open('w1');
        W.showForm('pay');
        document.getElementById('wpKind').value = 'advance';
        W.pick('mode', 'online');
        W.pick('inExp', 'have');
        W.pick('inExp', 'new');
        expect([...document.querySelectorAll('[data-wp-seg="mode"] [aria-pressed="true"]')].map(b => b.textContent)).toEqual(['Online']);
        expect(document.getElementById('wpKind').value).toBe('advance');
        W.cancel();
        W.showForm('pay');
        expect([...document.querySelectorAll('[data-wp-seg="mode"] [aria-pressed="true"]')].map(b => b.textContent)).toEqual(['Cash']);
    });

    test('Month by month: a later pay shows on the older month it cleared ("in …"); the cards stay the same', async () => {
        repo.loadWorkers.mockResolvedValue([{ id: 'w5', name: 'Ramesh', startMonth: PREV, active: true, pays: [{ from: PREV, amount: 12000 }], entries: [
            { id: 'r1', month: NOW, date: todayLocalISO(), amount: 24000, kind: 'pay', mode: 'cash', expenseId: 'x' }] }]);
        await W.init();
        const card = (id) => body().querySelector(`[data-wp="${id}"]`).textContent;
        expect([card('WP-9'), card('WP-10')]).toEqual(['₹0', '₹0']);
        W.open('w5');
        const prev = body().querySelector(`#wpDetail tr[data-month="${PREV}"]`);
        const now = body().querySelector(`#wpDetail tr[data-month="${NOW}"]`);
        expect(prev.querySelector('[data-wp-state]').dataset.wpState).toBe('paid');
        expect(prev.cells[2].firstChild.textContent).toBe('₹12,000');
        expect(prev.cells[2].querySelector('.wp-sub').textContent).toMatch(/^in \S+/);
        expect(now.cells[2].textContent).toBe('₹12,000');
        expect(now.querySelector('[data-wp-state]').dataset.wpState).toBe('paid');
        expect(body().querySelector('#wpDetail .wp-months').textContent).not.toContain('Advance');
    });

    test('CB-2: owed only part of last month, the row is due since last month (no red), as Month by month shows it', async () => {
        const m = (n) => addMonthKey(NOW, n);
        const pay = (id, month, amount) => ({ id, month, date: `${month}-28`, amount, kind: 'pay', mode: 'cash', expenseId: `x${id}` });
        repo.loadWorkers.mockResolvedValue([{ id: 'w6', name: 'Raju', startMonth: m(-4), active: true, pays: [{ from: m(-4), amount: 10000 }],
            entries: [pay('a', m(-3), 15000), pay('b', m(-2), 10000), pay('c', PREV, 10000)] }]);
        await W.init();
        const tag = body().querySelector('[data-worker="w6"] [data-wp-state]');
        expect(tag.dataset.wpState).toBe('due');
        expect(tag.textContent).toBe('₹15,000 due');
        expect(tag.classList.contains('neg')).toBe(false);
        expect(tag.classList.contains('warn')).toBe(false);
        expect(body().querySelector('[data-wp-count="due"]')).not.toBeNull();
        expect(body().querySelector('[data-wp="WP-9"]').textContent).toBe('₹15,000');
        W.open('w6');
        expect(body().querySelector(`#wpDetail tr[data-month="${PREV}"] [data-wp-state]`).dataset.wpState).toBe('part');
        expect(body().querySelector(`#wpDetail tr[data-month="${m(-4)}"] [data-wp-state]`).dataset.wpState).toBe('paid');
    });
});
