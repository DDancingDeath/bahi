/**
 * @fileoverview Expenses list (#90): search, the Quick fill dropdown and the section
 * totals (docs/calculations.md EXP-LIST). The totals are also checked against
 * an independent oracle in tests/oracle/expense-list.test.js.
 */
import fs from 'fs';
import path from 'path';
import { ExpensesManager } from '../modules/miscellaneous.js';
import { FirebaseService } from '../firebase/firestore-service.js';
import { UIManager } from '../ui/ui-manager.js';
import { AppState } from '../utils/state.js';
import { installActions } from '../ui/actions.js';
import { expenseTemplates, expenseTotals, expenseTypes, filterExpenses } from '../utils/expense-list.js';

const TEMPLATE = fs.readFileSync(path.join(__dirname, '../../templates/expenses.html'), 'utf8');
const NOW = new Date(2026, 9, 31, 14, 5, 34);

const ROWS = [
    { id: 'a', category: 'business', type: 'Tea', personName: 'Ramu', amount: 20, remarks: 'morning', date: '31/10/2026, 9:00:00 am', timestamp: new Date(2026, 9, 31, 9).getTime() },
    { id: 'b', category: 'business', type: 'tea ', personName: 'Ramu', amount: '20', date: '30/10/2026, 9:00:00 am', timestamp: new Date(2026, 9, 30, 9).getTime() },
    { id: 'c', category: 'business', type: 'Labour', personName: 'Shyam', amount: 300, remarks: 'unloading truck', date: '15/10/2026, 5:00:00 pm', timestamp: new Date(2026, 9, 15, 17).getTime() },
    { id: 'd', category: 'business', type: 'Rent', amount: 5000, date: '30/09/2026, 10:00:00 am', timestamp: new Date(2026, 8, 30, 10).getTime() },
    { id: 'v', category: 'business', type: 'Diesel', amount: 900, date: '31/10/2026, 8:00:00 am', voided: true, timestamp: new Date(2026, 9, 31, 8).getTime() }
];

describe('expense-list helpers (#90)', () => {
    test('search: every word in type, name, remarks, amount or date; type filter ignores case and spaces', () => {
        expect(filterExpenses(ROWS, { text: 'ramu tea' }).map(e => e.id)).toEqual(['a', 'b']);
        expect(filterExpenses(ROWS, { text: 'TRUCK' }).map(e => e.id)).toEqual(['c']);
        expect(filterExpenses(ROWS, { text: '5000' }).map(e => e.id)).toEqual(['d']);
        expect(filterExpenses(ROWS, { type: 'TEA' }).map(e => e.id)).toEqual(['a', 'b']);
        expect(filterExpenses(ROWS, { text: 'morning', type: 'labour' })).toEqual([]);
        expect(filterExpenses(ROWS, {})).toHaveLength(ROWS.length);
    });

    test('types: distinct ignoring case and spaces, A–Z', () => {
        expect(expenseTypes(ROWS)).toEqual(['Diesel', 'Labour', 'Rent', 'Tea']);
    });

    test('templates: newest distinct type + name + amount that counts; never a voided one', () => {
        expect(expenseTemplates(ROWS)).toEqual([
            { type: 'Tea', personName: 'Ramu', amount: 20 },
            { type: 'Labour', personName: 'Shyam', amount: 300 },
            { type: 'Rent', personName: '', amount: 5000 }
        ]);
        expect(expenseTemplates(ROWS, 1)).toHaveLength(1);
    });

    test('totals: today and this month by the expense day, voided never; a search adds what it shows', () => {
        expect(expenseTotals(ROWS, { now: NOW, shown: filterExpenses(ROWS, { text: 'tea' }) })).toMatchObject({
            today: 20, todayCount: 1, month: 340, monthCount: 3, monthFrom: '2026-10-01', partialMonth: false, shown: 40, shownCount: 2
        });
        // history loaded only from the 20th: the month total is "since" that day
        expect(expenseTotals(ROWS, { now: NOW, loadedFrom: new Date(2026, 9, 20).getTime() })).toMatchObject({ monthFrom: '2026-10-20', partialMonth: true });
        expect(expenseTotals(ROWS, { now: NOW, loadedFrom: new Date(2026, 8, 1) }).partialMonth).toBe(false);
        // an expense saved after that day but dated before it (#118) is not in "since"
        const backDated = { id: 'bd', type: 'Tea', amount: 70, date: '05/10/2026, 10:00:00 am', timestamp: new Date(2026, 9, 21).getTime() };
        expect(expenseTotals([...ROWS, backDated], { now: NOW, loadedFrom: new Date(2026, 9, 20).getTime() }).month)
            .toBe(expenseTotals(ROWS, { now: NOW, loadedFrom: new Date(2026, 9, 20).getTime() }).month);
        expect(expenseTotals([...ROWS, backDated], { now: NOW }).month).toBe(410);
    });
});

describe('Expenses page: search, templates and totals (#90)', () => {
    // The page's buttons are data-on* attributes (#89), run by the delegated dispatcher
    beforeAll(() => installActions(document));
    beforeEach(() => {
        jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
        jest.setSystemTime(NOW);
        document.body.innerHTML = TEMPLATE;
        jest.spyOn(UIManager, 'showToast').mockImplementation(() => {});
        jest.spyOn(FirebaseService, 'voidedExpenses').mockReturnValue([]);
        AppState.currentUser = { uid: 'u1' };
        AppState.userRole = 'owner';
        AppState.settings = {};
        AppState.expensesHistory = ROWS.filter(e => !e.voided);
        window.app = { expenses: ExpensesManager };
        ExpensesManager.renderexpensesHistory();
    });
    afterEach(() => {
        ExpensesManager.search = { business: { text: '', type: '' }, personal: { text: '', type: '' } };
        jest.useRealTimers();
        jest.restoreAllMocks();
        delete window.app;
        AppState.expensesHistory = [];
        AppState.userRole = null;
    });

    const list = () => document.getElementById('businessExpenseHistoryList');
    const cards = () => list().querySelectorAll('.exp-row').length;

    test('totals line: today and this month; a search adds what it shows', () => {
        const totals = document.getElementById('businessExpenseTotals');
        expect(totals.textContent).toBe('Today ₹20 · This month ₹340');
        document.getElementById('businessExpenseSearch').value = 'ramu';
        ExpensesManager.onSearch('business');
        expect(cards()).toBe(2);
        expect(totals.textContent).toBe('Today ₹20 · This month ₹340 · 2 shown ₹40');
    });

    test('type filter lists the types; picking one narrows the list; no match says so', () => {
        const filter = document.getElementById('businessExpenseTypeFilter');
        expect([...filter.options].map(o => o.value)).toEqual(['', 'Labour', 'Rent', 'Tea']);
        filter.value = 'Labour';
        ExpensesManager.onSearch('business');
        expect(cards()).toBe(1);
        expect(document.getElementById('businessExpenseTypeFilter').value).toBe('Labour');
        document.getElementById('businessExpenseSearch').value = 'zzz';
        ExpensesManager.onSearch('business');
        expect(cards()).toBe(0);
        expect(list().textContent).toContain('No expenses match this search');
    });

    test('one row: search and a Filters button; the panel holds Type and "Show voided (n)", the badge counts what is on', () => {
        FirebaseService.voidedExpenses.mockReturnValue([ROWS[4]]);
        ExpensesManager.renderexpensesHistory();
        const btn = document.getElementById('businessExpenseFilterBtn');
        const panel = document.getElementById('businessExpenseFilters');
        const badge = document.getElementById('businessExpenseFilterCount');
        expect(btn.closest('.history-search').querySelector('#businessExpenseSearch')).not.toBeNull();
        expect(panel.hidden).toBe(true);
        expect(panel.querySelector('#businessExpenseTypeFilter')).not.toBeNull();
        expect(panel.querySelector('[data-expense-voided-text]').textContent).toBe('Show deleted (1)');
        expect(badge.hidden).toBe(true);
        btn.click();
        expect([panel.hidden, btn.getAttribute('aria-expanded')]).toEqual([false, 'true']);
        const filter = document.getElementById('businessExpenseTypeFilter');
        filter.value = 'Labour';
        ExpensesManager.onSearch('business');
        ExpensesManager.toggleVoided(true);
        expect([badge.hidden, badge.textContent, btn.getAttribute('aria-label')]).toEqual([false, '2', 'Filters (2 on)']);
        ExpensesManager.toggleVoided(false);
        expect(badge.textContent).toBe('1');
        expect(document.getElementById('personalExpenseFilterCount').hidden).toBe(true);
    });

    test('the picked type stays selected when a newer entry spells it in another case', () => {
        const filter = document.getElementById('businessExpenseTypeFilter');
        filter.value = 'Labour';
        ExpensesManager.onSearch('business');
        AppState.expensesHistory = [{ id: 'n', category: 'business', type: 'LABOUR', amount: 50, date: '31/10/2026, 11:00:00 am', timestamp: NOW.getTime() }, ...AppState.expensesHistory];
        ExpensesManager.renderexpensesHistory();
        expect(document.getElementById('businessExpenseTypeFilter').value).toBe('LABOUR');
        expect(cards()).toBe(2);
    });

    test('Quick fill is one dropdown: picking an entry fills type, name and amount, then shows Quick fill again; nothing is saved', () => {
        const save = jest.spyOn(FirebaseService, 'startSaveExpense');
        const picker = document.getElementById('businessExpenseTemplates');
        expect(picker.tagName).toBe('SELECT');
        expect(picker.hidden).toBe(false);
        expect([...picker.options].map(o => o.textContent)).toEqual(['Quick fill', 'Tea · Ramu · ₹20', 'Labour · Shyam · ₹300', 'Rent · ₹5,000']);
        picker.value = '1';
        picker.dispatchEvent(new Event('change', { bubbles: true }));
        expect(['Type', 'Person', 'Amount'].map(n => document.getElementById(`businessExpense${n}`).value)).toEqual(['Labour', 'Shyam', '300']);
        expect(picker.value).toBe('');
        expect(save).not.toHaveBeenCalled();
    });

    test('Quick fill is hidden when there is nothing to fill', () => {
        AppState.expensesHistory = [];
        ExpensesManager.renderexpensesHistory();
        const picker = document.getElementById('businessExpenseTemplates');
        expect(picker.hidden).toBe(true);
        expect(picker.options).toHaveLength(0);
    });

    test('Date, Paid by and Remarks are one closed row whose summary follows the fields', () => {
        const toggle = document.getElementById('businessExpenseDetailsToggle');
        const body = document.getElementById('businessExpenseDetailsBody');
        const summary = () => document.getElementById('businessExpenseDetailsSummary').textContent;
        expect(toggle.getAttribute('aria-expanded')).toBe('false');
        expect(body.hidden).toBe(true);
        expect(summary()).toBe('Today · Cash');
        document.getElementById('businessExpenseMode').value = 'online';
        document.getElementById('businessExpenseMode').dispatchEvent(new Event('change', { bubbles: true }));
        const remarks = document.getElementById('businessExpenseRemarks');
        remarks.value = 'van';
        remarks.dispatchEvent(new Event('input', { bubbles: true }));
        const date = document.getElementById('businessExpenseDate');
        date.value = '2026-10-03';
        date.dispatchEvent(new Event('change', { bubbles: true }));
        expect(summary()).toBe('3 Oct · Online · van');
        expect(body.hidden).toBe(true);
        toggle.click();
        expect([toggle.getAttribute('aria-expanded'), body.hidden]).toEqual(['true', false]);
        toggle.click();
        expect(body.hidden).toBe(true);
        // A save or an abandoned edit closes it again, back to today and cash
        ExpensesManager.setDetailsOpen('business', true);
        remarks.value = '';
        ExpensesManager.resetExpenseForm('business');
        expect([body.hidden, summary()]).toEqual([true, 'Today · Cash']);
    });

    test('a day or mode problem opens the details row to show it', () => {
        jest.spyOn(UIManager, 'showModal').mockImplementation(() => {});
        document.getElementById('businessExpenseType').value = 'Tea';
        document.getElementById('businessExpenseAmount').value = '20';
        const date = document.getElementById('businessExpenseDate');
        date.value = '2026-11-05';
        date.dataset.picked = '1';
        expect(ExpensesManager.expenseFromForm('business')).toBeNull();
        expect(document.getElementById('businessExpenseDetailsBody').hidden).toBe(false);
    });

    test('editing an expense opens the details row only when they differ from today and cash, or have remarks', () => {
        jest.spyOn(UIManager, 'showModal').mockImplementation(() => {});
        const body = document.getElementById('businessExpenseDetailsBody');
        const base = { id: 'r', type: 'Tea', amount: 20, day: '2026-10-31', paymentMode: 'cash' };
        ExpensesManager.startEdit(base, 'business');
        expect(body.hidden).toBe(true);
        ExpensesManager.startEdit({ ...base, day: '2026-10-30' }, 'business');
        expect(body.hidden).toBe(false);
        ExpensesManager.startEdit({ ...base, paymentMode: 'online' }, 'business');
        expect(body.hidden).toBe(false);
        ExpensesManager.startEdit({ ...base, remarks: 'extra' }, 'business');
        expect([body.hidden, document.getElementById('businessExpenseDetailsSummary').textContent]).toEqual([false, 'Today · Cash · extra']);
        ExpensesManager.stopReplacing();
    });

    test('the earlier layout (owner, 11 Dec): the form on the page, then the history heading, totals, search and taller rows with remarks', () => {
        const section = document.getElementById('businessExpenseSection');
        const order = ['.exp-form', '.exp-title', '#businessExpenseTotals', '.history-controls', '#businessExpenseHistoryList']
            .map(sel => section.querySelector(sel));
        order.slice(1).forEach((el, i) => expect(order[i].compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy());
        expect(section.querySelector('.exp-form').closest('.dialog')).toBeNull();
        expect(document.querySelector('[data-onclick*="expenses.openForm"], .form-sheet')).toBeNull();
        const row = list().querySelector('.exp-row');
        expect(row.classList.contains('row-1')).toBe(false);
        expect(row.querySelector('.exp-row-note').textContent).toContain('morning');
        ExpensesManager.startEdit({ id: 'r', type: 'Tea', amount: 20, day: '2026-10-31', paymentMode: 'cash' }, 'business');
        expect(document.getElementById('businessExpenseEditNotice').closest('#businessExpenseSection')).toBe(section);
        ExpensesManager.stopReplacing();
    });

    test('Personal follows "Add own personal expenses": the form without the personal history, or no Personal at all', () => {
        const prev = [AppState.userRole, AppState.settings];
        AppState.userRole = 'staff';
        const tab = document.getElementById('personalExpenseTab');
        const section = document.getElementById('personalExpenseSection');
        try {
            AppState.settings = { ...(prev[1] || {}), roleAccess: { staff: { personalAdd: true, personalExpenses: false } } };
            ExpensesManager.prepareExpenseForms();
            ExpensesManager.filterExpenseTab('personal');
            expect([tab.hidden, section.hidden]).toEqual([false, false]);
            expect(document.getElementById('personalExpenseAmount').closest('[data-perm]')).toBeNull();
            expect(document.getElementById('personalExpenseHistoryList').closest('[data-perm]').dataset.perm).toBe('personalExpenses');
            AppState.settings = { ...(prev[1] || {}), roleAccess: { staff: { personalAdd: false, personalExpenses: false } } };
            ExpensesManager.prepareExpenseForms();
            expect([tab.hidden, section.hidden, document.getElementById('businessExpenseSection').hidden]).toEqual([true, true, false]);
        } finally {
            [AppState.userRole, AppState.settings] = prev;
            ExpensesManager.prepareExpenseForms();
            ExpensesManager.filterExpenseTab('business');
        }
    });

    test('every expenses.* action in the page is in the app table (main.js)', () => {
        const main = fs.readFileSync(path.join(__dirname, '../main.js'), 'utf8');
        const table = main.slice(main.indexOf('    expenses: {'), main.indexOf('\n    },', main.indexOf('    expenses: {')));
        const called = new Set([...TEMPLATE.matchAll(/expenses\.(\w+)\(/g)].map(m => m[1]));
        expect([...called].filter(name => !new RegExp(`\\b${name}:`).test(table))).toEqual([]);
    });

    test('names are escaped in Quick fill and the type filter', () => {
        AppState.expensesHistory = [{ id: 'x', category: 'business', type: '<img src=x onerror=alert(1)>', amount: 5, date: '31/10/2026, 9:00:00 am', timestamp: 1 }];
        ExpensesManager.renderexpensesHistory();
        expect(document.querySelector('#businessExpenseTemplates img')).toBeNull();
        expect(document.querySelector('#businessExpenseTypeFilter img')).toBeNull();
    });
});

describe('Expenses list loading (F36, F63)', () => {
    beforeEach(() => {
        document.body.innerHTML = TEMPLATE;
        jest.spyOn(FirebaseService, 'voidedExpenses').mockReturnValue([]);
        AppState.userRole = 'owner';
        AppState.settings = {};
        AppState.expensesHistory = [];
    });
    afterEach(() => {
        jest.restoreAllMocks();
        AppState.expensesHistory = [];
        AppState.userRole = null;
    });
    const list = () => document.getElementById('businessExpenseHistoryList');
    const sentinel = () => list().nextElementSibling;

    test('first load: grey rows (skeleton), not "No expenses", and no older-months line yet', () => {
        jest.spyOn(FirebaseService, 'expenseRowsLoaded').mockReturnValue(false);
        ExpensesManager.renderexpensesHistory();
        expect(list().querySelector('.skel-list[aria-busy="true"]')).not.toBeNull();
        expect(list().querySelector('.empty')).toBeNull();
        expect(sentinel().dataset.state).toBe('disabled');
    });

    test('rows in and nothing older to load: the end-of-list line, no spinner', () => {
        jest.spyOn(FirebaseService, 'expenseRowsLoaded').mockReturnValue(true);
        AppState.expensesHistory = ROWS.filter(e => !e.voided);
        ExpensesManager.renderexpensesHistory();
        expect(list().querySelectorAll('.exp-row')).toHaveLength(4);
        expect(sentinel().dataset.state).toBe('end');
        expect(sentinel().textContent).toBe('No older expenses');
        expect(sentinel().querySelector('.history-range-spinner')).toBeNull();
    });
});