// @ts-check
/**
 * @fileoverview Statements (docs/insights-redesign.md §5.4): day book, party
 * ledger, item ledger and the CSV export, as plain rows. Pure: no DOM, no
 * Firestore. Totals come from the same rules as the pages (BILL-TOTAL,
 * BILL-AT-SAVE, DUE-PAY, AVG-COST), so a statement closes on the page's figure.
 * @module utils/statements
 */

import { billsInRange, profitOf } from './finance-calc.js';
import { activeBills, activeExpenses, activityBills, billIgnoredDiff, billLabour, billTotal, isAddedDue, isOpeningRecord, isOnlineExpense, isPersonalExpense, openingAmount, outstandingDue, readLineItem, readPayment, round2, soldBelowCost, saleLabour } from './money.js';
import { saleTimePayment, billEntryParts, entryTime, dueEvents } from './due-payments.js';
import { collectEvents, createItemKeyResolver, replayWithValues, eventTime } from './stock-replay.js';
import { partyNameKey } from './parties.js';
import { addedDueNote, addedDueRows } from './added-dues.js';
import { parseAnyBillDate, toLocalISODate } from './dates.js';
import { periodRange, customRangePreset, expenseCategoryKey } from './business-metrics.js';
import { billPhone } from './bill-share.js';
import { isLabourExpense } from './labour.js';
import { partyDisplayMap } from './dues-history.js';

/**
 * @typedef {{t: ?number, kind: string, billNo: string, party: string, amount: number, cash: number, online: number, due: number, note: string,
 *   category?: string, memo?: string, diff?: number}} DayRow
 */

const num = (/** @type {*} */ v) => {
    const x = typeof v === 'number' ? v : parseFloat(v);
    return Number.isFinite(x) ? x : 0;
};
const timeOf = (/** @type {Rec} */ bill) => {
    const t = eventTime(bill);
    return Number.isFinite(t) && t !== Number.MAX_SAFE_INTEGER ? t : null;
};
const recTime = (/** @type {?Rec|undefined} */ rec) => parseAnyBillDate(rec?.date)?.getTime() ?? null;
const billNo = (/** @type {?Rec|undefined} */ b) => String(b?.billNumber || b?.billNo || '');
const partyOf = (/** @type {?Rec|undefined} */ b) => String(b?.customerName ?? b?.supplierName ?? '').trim();

/**
 * Day book (ST1): every bill, expense, withdrawal and due payment of [from, to), in time order.
 * Due payments come from the bills and the range's cash-session legs (de-duplicated by id, as M12).
 * @param {Rec} src {purchases, wholesaleSales, retailSales, expenses, withdrawals}
 * @param {{from: number, to: number}} range
 * @param {{personal?: boolean, sessions?: Array<Rec>}} [opts] personal: false leaves personal expenses out (no personalExpenses permission)
 * @returns {{rows: Array<DayRow>,
 *   totals: {sales: number, purchases: number, expenses: number, personal: number, withdrawals: number, dueReceived: number, duePaid: number,
 *   writtenOff: number, writtenOffPayable: number, salesCount: number, purchaseCount: number}}}
 *   `expenses` is business expenses only (M4, the same for every role); personal ones are `personal` (M8, with the permission).
 *   A due written off is a row (`writeOff` receivable, M5; `writeOffPaid` payable) with no cash or online.
 *   Expense and withdrawal rows also carry `category` (the expense type; 'personal'; '' for a withdrawal) and `memo` (remarks / purpose).
 */
export function dayBook(src, { from, to }, { personal = true, sessions = [] } = {}) {
    /** @type {Array<DayRow>} */
    const rows = [];
    /** @type {Object<string, number>} */
    const totals = { sales: 0, purchases: 0, expenses: 0, personal: 0, withdrawals: 0, dueReceived: 0, duePaid: 0, writtenOff: 0, writtenOffPayable: 0, saleDiffs: 0, purchaseDiffs: 0, salesCount: 0, purchaseCount: 0 };
    const addBills = (/** @type {?Array<Rec>|undefined} */ list, /** @type {string} */ kind) => billsInRange(list || [], from, to).forEach(b => {
        const p = saleTimePayment(b);
        const total = billTotal(b);
        const diff = billIgnoredDiff(b);
        rows.push({ t: timeOf(b), kind, billNo: billNo(b), party: partyOf(b), amount: total, cash: p.cash, online: p.online, due: round2(Math.max(0, total - diff - p.cash - p.online)), diff, note: '' });
        if (kind === 'purchase') { totals.purchases += total; totals.purchaseDiffs += diff; totals.purchaseCount++; } else { totals.sales += total; totals.saleDiffs += diff; totals.salesCount++; }
    });
    addBills(src.purchases, 'purchase');
    addBills(src.retailSales, 'retail');
    addBills(src.wholesaleSales, 'wholesale');
    activeExpenses(src.expenses).forEach(e => {
        const t = recTime(e);
        if (t === null || t < from || t >= to) return;
        if (!personal && isPersonalExpense(e)) return;
        const amount = num(e.amount);
        const online = isOnlineExpense(e);
        const personalOne = isPersonalExpense(e);
        rows.push({
            t, kind: personalOne ? 'personal' : 'expense', billNo: '', party: String(e.personName || '').trim(), amount, cash: online ? 0 : amount, online: online ? amount : 0, due: 0,
            note: [e.type, e.remarks].filter(Boolean).join(' · '),
            category: personalOne ? 'personal' : expenseCategoryKey(e), memo: String(e.remarks || '').trim()
        });
        if (personalOne) totals.personal += amount; else totals.expenses += amount;
    });
    // Withdrawals come from the bank, not the drawer (D-042): online, as the bank book (BANK-2) and Money read them
    (src.withdrawals || []).forEach((/** @type {Rec} */ w) => {
        const t = recTime(w);
        if (t === null || t < from || t >= to) return;
        rows.push({ t, kind: 'withdrawal', billNo: '', party: String(w.person || '').trim(), amount: num(w.amount), cash: 0, online: num(w.amount), due: 0, note: String(w.purpose || ''), category: '', memo: String(w.purpose || '') });
        totals.withdrawals += num(w.amount);
    });
    const bills = { purchase: src.purchases || [], retail: src.retailSales || [], wholesale: src.wholesaleSales || [] };
    dueEvents({ bills, sessions, from, to }).forEach(e => {
        const writeOff = round2(e.writeOff || 0);
        if (writeOff > 0) {
            const paid = e.direction === 'paid';
            rows.push({ t: Number.isFinite(e.at) ? e.at : null, kind: paid ? 'writeOffPaid' : 'writeOff', billNo: e.billNo || '', party: String(e.party || '').trim(), amount: writeOff, cash: 0, online: 0, due: 0, note: '', category: paid ? 'payable_written_off' : 'bad_debt' });
            if (paid) totals.writtenOffPayable += writeOff; else totals.writtenOff += writeOff;
        }
        const amount = round2(e.cash + e.online);
        if (amount === 0) return;
        const kind = e.direction === 'paid' ? 'duePaid' : 'dueReceived';
        rows.push({ t: Number.isFinite(e.at) ? e.at : null, kind, billNo: e.billNo || '', party: String(e.party || '').trim(), amount, cash: e.cash, online: e.online, due: 0, note: '' });
        totals[kind] += amount;
    });
    // DUE-ADD-MONEY (D-107): a due added on Dues: its amount, and the cash or online that moved ("No money moved": none)
    addedDueRows(bills, from, to).forEach(r => {
        const out = r.dir === 'theyOwe';
        rows.push({ t: r.at, kind: out ? 'dueAddedOut' : 'dueAddedIn', billNo: '', party: r.party, amount: r.amount,
            cash: r.mode === 'cash' ? r.amount : 0, online: r.mode === 'online' ? r.amount : 0, due: 0, note: r.note, memo: r.note });
    });
    rows.sort((a, b) => (a.t ?? 0) - (b.t ?? 0));
    Object.keys(totals).forEach(k => { if (!/Count$/.test(k)) totals[k] = round2(totals[k]); });
    return { rows, totals: /** @type {*} */ (totals) };
}

/** English column keys of the accountant CSV (ST6); the headers are always English. */
export const ACCOUNTANT_COLUMNS = Object.freeze(['date', 'time', 'entry', 'bill_type', 'bill_no', 'party', 'bill_total', 'cash', 'online', 'due', 'difference', 'payment_amount', 'category', 'note']);

/** @typedef {'bill'|'payment_received'|'payment_made'|'expense'|'personal_expense'|'withdrawal'|'write_off'|'write_off_payable'|'due_added_receivable'|'due_added_payable'} AccountantEntry */

/** @type {Object<string, AccountantEntry>} */
const ACCOUNTANT_KINDS = {
    purchase: 'bill', retail: 'bill', wholesale: 'bill', dueReceived: 'payment_received', duePaid: 'payment_made',
    expense: 'expense', personal: 'personal_expense', withdrawal: 'withdrawal', writeOff: 'write_off', writeOffPaid: 'write_off_payable',
    dueAddedOut: 'due_added_receivable', dueAddedIn: 'due_added_payable'
};

/**
 * Accountant CSV (ST6): the day book's rows (ST1) of [from, to) for the accountant: one per bill
 * (BILL-TOTAL, paid with the bill BILL-AT-SAVE, due at the bill, the difference ignored at the save BILL-IGNORED), one per due payment made in it
 * (DUE-PAY), one per expense (business by its M4 category, personal), one per withdrawal (out of
 * the business, not an expense) and one per due written off (`write_off`, category `bad_debt` = M5; a payable one
 * `write_off_payable`; no cash or online). The amount of a row that is not a bill is in `payment`.
 * @param {Rec} src {purchases, wholesaleSales, retailSales, expenses, withdrawals}
 * @param {{from: number, to: number}} range
 * @param {{sessions?: Array<Rec>, personal?: boolean}} [opts] personal: false leaves personal expenses out
 * @returns {Array<{t: ?number, entry: AccountantEntry, billType: string, billNo: string, party: string,
 *   total: ?number, cash: number, online: number, due: ?number, difference: ?number, payment: ?number, category: string, note: string}>}
 */
export function accountantLines(src, range, { sessions = [], personal = true } = {}) {
    return dayBook(src, range, { sessions, personal }).rows
        .filter(r => ACCOUNTANT_KINDS[r.kind])
        .map(r => {
            const bill = ACCOUNTANT_KINDS[r.kind] === 'bill';
            return {
                t: r.t, entry: ACCOUNTANT_KINDS[r.kind], billType: bill ? r.kind : '', billNo: r.billNo, party: r.party,
                total: bill ? r.amount : null, cash: r.cash, online: r.online, due: bill ? r.due : null, difference: bill ? (r.diff || 0) : null, payment: bill ? null : r.amount,
                category: r.category || '', note: r.memo || ''
            };
        });
}

/**
 * FY: start year of the Indian financial year (1 April – 31 March, local time) that holds `t`.
 * @param {number|Date} t
 * @returns {number}
 */
export function fyStartYear(t) {
    const d = new Date(t);
    return d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1;
}

/**
 * FY: [1 April startYear, 1 April startYear + 1) in local time, so 31 March 23:59 is the year before 1 April 00:00.
 * @param {number} startYear
 * @returns {{from: number, to: number}}
 */
export function fyRange(startYear) {
    return { from: new Date(startYear, 3, 1).getTime(), to: new Date(startYear + 1, 3, 1).getTime() };
}

/**
 * One bill's ledger lines (ST3): the bill or old-app balance (+), paid with the bill, later payments and
 * write-offs (−), and "marked cleared" for the rest (at its last payment).
 * @param {Rec} b
 * @returns {Array<{t: number, kind: string, billNo: string, debit: number, credit: number, note?: string}>}
 */
function billEntries(b) {
    /** @type {Array<{t: number, kind: string, billNo: string, debit: number, credit: number, note?: string}>} */
    const entries = [];
    const t = timeOf(b) ?? 0;
    /** @type {number} */
    let balance;
    if (isAddedDue(b)) {
        // DUE-ADD (D-107): a due added on Dues, with its note
        balance = billTotal(b);
        entries.push({ t, kind: 'dueAdded', billNo: billNo(b), debit: balance, credit: 0, note: addedDueNote(b) });
    } else if (isOpeningRecord(b)) {
        balance = openingAmount(b);
        entries.push({ t, kind: 'opening', billNo: billNo(b), debit: balance, credit: 0 });
    } else {
        // The bill net of a difference ignored at the save (BILL-IGNORED, D-048): never owed
        const total = round2(billTotal(b) - billIgnoredDiff(b));
        const p = saleTimePayment(b);
        entries.push({ t, kind: 'bill', billNo: billNo(b), debit: total, credit: 0 });
        if (p.cash + p.online > 0) entries.push({ t, kind: 'paidAtBill', billNo: billNo(b), debit: 0, credit: round2(p.cash + p.online) });
        balance = total - p.cash - p.online;
    }
    let last = t;
    const list = Array.isArray(b.payments) ? b.payments : [];
    const parts = billEntryParts(b);
    /** @type {Array<{t: number, kind: string, billNo: string, debit: number, credit: number, note?: string}>} */
    const later = [];
    list.forEach((e, i) => {
        const et = entryTime(e);
        const at = Number.isFinite(et) ? et : t;
        const p = parts[i];
        const amount = round2(p.cash + p.online + p.writeOff + (p.adjust || 0));
        if (!amount) return;
        later.push({ t: at, kind: p.adjust ? 'adjusted' : p.writeOff ? 'writeOff' : 'payment', billNo: billNo(b), debit: 0, credit: amount });
        balance -= amount;
        last = Math.max(last, at);
    });
    // D-072: every bill closes on its stored due (BILL-DUE, signed: below 0 is an advance), as Dues reads it.
    // What the bill's figures leave unexplained (an old bill saved short or over with due 0) is a difference at the bill.
    const stored = readPayment(b).due;
    const gap = round2(balance - stored);
    if (Math.abs(gap) >= 0.005) entries.push({ t, kind: 'difference', billNo: billNo(b), debit: gap < 0 ? -gap : 0, credit: gap > 0 ? gap : 0 });
    entries.push(...later);
    if (b.cleared && Math.abs(stored) >= 0.005) {
        const marked = parseAnyBillDate(b.clearedAt)?.getTime();
        entries.push({ t: Number.isFinite(marked) ? Math.max(last, /** @type {number} */ (marked)) : last, kind: 'cleared', billNo: billNo(b), debit: stored < 0 ? round2(-stored) : 0, credit: stored > 0 ? round2(stored) : 0 });
    }
    return entries;
}

/**
 * Dues at a moment (FY statement's year end): Σ over the bills dated before `at` of what was still
 * open then, from the same ledger lines as ST3 (payments, write-offs and "marked cleared" after `at`
 * don't count). With `at` after every payment it is O3 / O4.
 * @param {Rec} src {purchases, wholesaleSales, retailSales}
 * @param {number} at
 * @returns {{receivable: number, payable: number}}
 */
export function duesAt(src, at) {
    const open = (/** @type {?Array<Rec>|undefined} */ list) => round2(activeBills(list || []).reduce((sum, b) => {
        const bal = billEntries(b).reduce((a, e) => (e.t < at ? a + e.debit - e.credit : a), 0);
        return bal > 0.005 ? sum + bal : sum;
    }, 0));
    return { receivable: open([...(src.retailSales || []), ...(src.wholesaleSales || [])]), payable: open(src.purchases) };
}

/**
 * Nothing happened in a period's moneySummary: no bill, expense, withdrawal, write-off or money in / out.
 * @param {Rec} m moneySummary()
 * @returns {boolean}
 */
export function periodIsEmpty(m) {
    return !m.M1.count && !m.M16.count && !m.M4.count && !m.M8.count && !num(m.M9) && !num(m.M5)
        && !num(m.M12?.total) && !num(m.M13?.total);
}

/**
 * FY statement (ST7): a year's P&L for the accountant from Money's figures (M1–M17) of that year.
 * Business expenses by category (M4) with labour on its own line as the profit counts it; withdrawals
 * and personal expenses are money taken out, never expenses. gross − expenses = profit (M6).
 * @param {Rec} m moneySummary() of the year
 * @param {{dues?: ?{receivable: number, payable: number}}} [opts] dues at the year end (duesAt / O3, O4)
 * @returns {{sales: number, purchases: number, openingStock: ?number, closingStock: ?number, cogs: ?number, gross: ?number,
 *   categories: Array<{category: string, total: number, count: number}>, labour: {paid: number, cut: number, net: number},
 *   badDebts: number, ignoredDiffs: number, expenses: number, profit: ?number, estimate: boolean, personal: number, withdrawals: number,
 *   dues: ?{receivable: number, payable: number}, empty: boolean}}
 */
export function yearStatement(m, { dues = null } = {}) {
    /** @type {Array<{category: string, total: number, count: number}>} */
    const all = m.M4.byCategory || [];
    const labourCats = all.filter(c => isLabourExpense({ type: c.category }));
    const categories = all.filter(c => !labourCats.includes(c));
    const paid = round2(labourCats.reduce((a, c) => a + num(c.total), 0));
    // Profit's labour cost (M21, D-038): paid to labourers (in M4) − cut from the bills (M7, added back by profitOf).
    const cut = round2(num(m.M7));
    // Labour collected on retail sales (M28, D-131): profit, outside profit on goods, so it lowers the expenses as the cut does
    const collected = round2(num(m.M28));
    const labour = { paid, cut, collected, net: round2(paid - cut) };
    // Payment differences ignored at the save (M27, D-048): + lowers the expenses (paid less on purchases)
    const ignoredDiffs = round2(num(m.M27));
    const expenses = round2(categories.reduce((a, c) => a + num(c.total), 0) + labour.net - collected + num(m.M5) - ignoredDiffs);
    return {
        sales: m.M1.total, purchases: m.M16.total,
        openingStock: m.M17 ? m.M17.opening : null, closingStock: m.M17 ? m.M17.closing : null,
        cogs: m.M2 ?? null, gross: m.M3.total ?? null,
        categories, labour, badDebts: num(m.M5), ignoredDiffs, expenses,
        profit: profitOf({ grossProfit: m.M3.total, business: m.M4.total, badDebts: m.M5, labourCut: m.M7, labourCollected: collected, ignoredDiffs }), estimate: (m.caveats || []).some((/** @type {Rec} */ c) => c.key === 'uncosted'),
        personal: num(m.M8.total), withdrawals: num(m.M9), dues, empty: periodIsEmpty(m)
    };
}
/**
 * Party ledger (ST3): the running balance of one party. Customers: retail +
 * wholesale bills, balance = what they owe the shop; suppliers: purchases,
 * balance = what the shop owes. Old-app balances (OPENING) start as their
 * carried amount. Bills marked cleared without a payment close their rest.
 * @param {Rec} src {purchases, wholesaleSales, retailSales}
 * @param {string} partyKey partyNameKey() key
 * @param {'customer'|'supplier'} kind
 * @param {{from?: number, to?: number, scope?: ?('retail'|'wholesale')}} [range] opening = the balance of every entry before `from` (ST3-OPEN);
 *   scope: customers' retail or wholesale bills only, as the Dues list the ledger was opened from (none: both)
 * @returns {{name: string, opening: number, rows: Array<Rec>, closing: number, due: number, advance: number, count: number, phone: string}}
 *   due = Σ BILL-DUE of the party's bills (Outstanding's figure) and advance = Σ of their advances (a stored due below 0, D-072),
 *   so `closing` = due − advance; phone = the WhatsApp number saved on the party's newest bill that has one ('' when none; stays on this phone)
 */
export function partyLedger(src, partyKey, kind, { from = -Infinity, to = Infinity, scope = null } = {}) {
    const sales = scope === 'retail' ? (src.retailSales || []) : scope === 'wholesale' ? (src.wholesaleSales || []) : [...(src.retailSales || []), ...(src.wholesaleSales || [])];
    const bills = activeBills(kind === 'supplier' ? src.purchases : sales)
        .filter(b => partyNameKey(partyOf(b)) === partyKey);
    // DUE-ADD (D-107): a due added the other way round (a supplier's advance: they owe us; money we owe a
    // customer) is in this party's ledger too, with its sides swapped, so the balance nets it
    const crossed = activeBills(kind === 'supplier' ? [...(src.retailSales || []), ...(src.wholesaleSales || [])] : (src.purchases || []))
        .filter(b => isAddedDue(b) && partyNameKey(partyOf(b)) === partyKey);
    /** @type {Array<{t: number, kind: string, billNo: string, debit: number, credit: number, note?: string}>} */
    const entries = [];
    let name = '';
    let phone = '';
    let phoneAt = -Infinity;
    bills.forEach(b => {
        if (!name && partyOf(b)) name = partyOf(b);
        const t = timeOf(b) ?? 0;
        const p = billPhone(b);
        if (p && t >= phoneAt) { phone = p; phoneAt = t; }
        entries.push(...billEntries(b));
    });
    crossed.forEach(b => {
        if (!name && partyOf(b)) name = partyOf(b);
        entries.push(...billEntries(b).map(e => ({ ...e, debit: e.credit, credit: e.debit })));
    });
    // The name Dues shows for them (their row's spelling, D-125), whichever bill comes first
    name = partyDisplayMap([...bills, ...crossed]).get(partyKey) || name;
    const rank = (/** @type {string} */ k) => ({ opening: 0, bill: 0, paidAtBill: 1, difference: 2 })[k] ?? 3;
    entries.sort((a, b) => a.t - b.t || rank(a.kind) - rank(b.kind));
    let running = 0;
    let opening = 0;
    /** @type {Array<Rec>} */
    const rows = [];
    entries.forEach(e => {
        running = round2(running + e.debit - e.credit);
        if (e.t < from) { opening = running; return; }
        if (e.t >= to) return;
        rows.push({ ...e, balance: running });
    });
    const closing = rows.length ? rows[rows.length - 1].balance : opening;
    const due = round2(bills.reduce((a, b) => a + outstandingDue(b), 0));
    const advance = round2(bills.reduce((a, b) => a + (b.cleared ? 0 : Math.max(0, -readPayment(b).due)), 0)
        + crossed.reduce((a, b) => a + outstandingDue(b), 0));
    return { name, opening, rows, closing, due, advance, count: bills.length + crossed.length, phone };
}

/** Party ledger periods (ST3-RANGE): quick picks and a chosen pair of days. */
export const LEDGER_PRESETS = Object.freeze(['this-month', 'last-month', 'this-fy', 'custom']);

/**
 * ST3-RANGE: [from, to) of a party-ledger period, with its first and last day (ISO, local).
 * This month and This FY run to the end of today; Last month is the whole month; Custom
 * takes both chosen days (either order, never past today). A custom pair that is not two
 * dates, or starts after today, falls back to This month.
 * @param {string} preset one of LEDGER_PRESETS
 * @param {{from?: ?string, to?: ?string}} [custom] 'YYYY-MM-DD' days for 'custom'
 * @param {Date} [now]
 * @returns {{preset: string, from: number, to: number, first: string, last: string}}
 */
export function ledgerRange(preset, custom = {}, now = new Date()) {
    const chosen = preset === 'custom' ? customRangePreset(String(custom.from || ''), String(custom.to || ''), now) : null;
    const key = chosen || (LEDGER_PRESETS.includes(preset) && preset !== 'custom' ? preset : 'this-month');
    const r = periodRange(key, now);
    return {
        preset: chosen ? 'custom' : key,
        from: r.from,
        to: r.to,
        first: toLocalISODate(new Date(r.from)),
        last: toLocalISODate(new Date(Math.max(r.from, r.to - 1)))
    };
}

/**
 * Parties seen in the loaded bills, for the ledger picker (most bills first).
 * @param {Rec} src
 * @param {'customer'|'supplier'} kind
 * @returns {Array<{key: string, name: string, count: number}>}
 */
export function partyChoices(src, kind) {
    const bills = activeBills(kind === 'supplier' ? src.purchases : [...(src.retailSales || []), ...(src.wholesaleSales || [])]);
    const map = new Map();
    bills.forEach(b => {
        const raw = partyOf(b);
        const key = partyNameKey(raw);
        if (!key) return;
        const r = map.get(key) || { key, name: raw, count: 0 };
        r.count++;
        map.set(key, r);
    });
    return [...map.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

/**
 * Item ledger (ST4): every purchase, sale and adjustment of one item with the
 * running kg and average cost (AVG-COST); flags a sale below cost (the I8 rule,
 * money.soldBelowCost) and a sale before the stock was bought.
 * @param {Rec} src {purchases, wholesaleSales, retailSales, stockAdjustments}
 * @param {?Array<{id: string, name?: string, hindiName?: string}>|undefined} items catalogue
 * @param {string} itemKey
 * @param {{from?: number, to?: number}} [range]
 * @returns {{opening: {qty: number, value: number}, rows: Array<Rec>, closing: {qty: number, value: number, rate: number}}}
 */
export function itemLedger(src, items, itemKey, { from = -Infinity, to = Infinity } = {}) {
    const getKey = createItemKeyResolver(items || []);
    const events = collectEvents({
        purchases: /** @type {Array<Rec>} */ (activityBills(src.purchases || [])), wholesaleSales: /** @type {Array<Rec>} */ (activityBills(src.wholesaleSales || [])),
        retailSales: /** @type {Array<Rec>} */ (activityBills(src.retailSales || [])), stockAdjustments: src.stockAdjustments || []
    });
    /** @type {Rec} */
    const state = {};
    /** @type {Array<Rec>} */
    const rows = [];
    // I8 judges the item's lines of one bill together: sale value and cost per bill
    /** @type {Map<Rec, {sales: number, cost: number, rows: Array<Rec>}>} */
    const billGroups = new Map();
    let opening = { qty: 0, value: 0 };
    let openingTaken = false;
    replayWithValues(state, events, getKey, (/** @type {Rec} */ ev, key, delta, prevQty) => {
        if (key !== itemKey) return;
        const s = state[key] || { quantity: 0, totalValue: 0 };
        if (ev.t >= to) return;
        if (ev.t < from) return;
        if (!openingTaken) {
            openingTaken = true;
            const beforeQty = num(prevQty);
            opening = { qty: round2(beforeQty), value: round2(s.totalValue - delta) };
        }
        const line = ev.item ? readLineItem(ev.item) : null;
        const qty = ev.kind === 'adjustment' ? num(ev.adj?.quantity) : /** @type {{qty: number}} */ (line).qty;
        const avg = s.quantity > 0 ? s.totalValue / s.quantity : 0;
        /** @type {Rec} */
        const row = {
            t: Number.isFinite(ev.t) && ev.t !== Number.MAX_SAFE_INTEGER ? ev.t : null,
            kind: ev.kind === 'purchase' ? 'purchase' : ev.kind === 'sale' ? ev.source : 'adjustment',
            billNo: ev.bill ? billNo(ev.bill) : '', party: ev.bill ? partyOf(ev.bill) : String(ev.adj?.adjustType || ''),
            qty: round2(s.quantity - num(prevQty)),
            rate: line ? line.rate : num(ev.adj?.rate),
            balanceQty: round2(s.quantity), avgCost: round2(avg), value: round2(Math.max(0, s.totalValue))
        };
        if (ev.kind === 'sale') {
            const cost = qty > 0 ? -delta / qty : 0;
            row.cost = round2(cost);
            row.belowCost = false;
            const g = billGroups.get(ev.bill) || { sales: 0, cost: 0, rows: [] };
            g.sales += /** @type {{total: number}} */ (line).total;
            g.cost += -delta;
            g.rows.push(row);
            billGroups.set(ev.bill, g);
            row.beforeBought = qty - Math.max(0, num(prevQty)) > 1e-9;
        }
        rows.push(row);
    });
    billGroups.forEach(g => {
        const below = soldBelowCost(g.sales, g.cost);
        g.rows.forEach(r => { r.belowCost = below; });
    });
    const s = state[itemKey] || { quantity: 0, totalValue: 0 };
    if (!openingTaken) opening = { qty: round2(s.quantity), value: round2(Math.max(0, s.totalValue)) };
    const last = rows[rows.length - 1];
    const closing = last
        ? { qty: last.balanceQty, value: last.value, rate: last.avgCost }
        : { qty: opening.qty, value: opening.value, rate: opening.qty > 0 ? round2(opening.value / opening.qty) : 0 };
    return { opening, rows, closing };
}

/** Device setting: CSV in English even when the app is in Hindi (for the accountant). */
export const CSV_ENGLISH_KEY = 'aadhat.csvEnglish';

/** @returns {boolean} */
export function readCsvEnglish() {
    try { return localStorage.getItem(CSV_ENGLISH_KEY) === '1'; } catch (_) { return false; }
}

/** @param {boolean} on */
export function writeCsvEnglish(on) {
    try { localStorage.setItem(CSV_ENGLISH_KEY, on ? '1' : '0'); } catch (_) { /* storage blocked */ }
}

/**
 * Language of a CSV: the app language, or English when English headers are chosen.
 * @param {'en'|'hi'} lang
 * @param {boolean} english
 * @returns {'en'|'hi'}
 */
export function csvLanguage(lang, english) {
    return lang === 'hi' && !english ? 'hi' : 'en';
}

/** A label without its statement sign ("− Cost of goods sold" → "Cost of goods sold"). */
export const plainLabel = (/** @type {*} */ s) => String(s ?? '').replace(/^[\s−=+±-]+/, '').trim();

/**
 * 'YYYY-MM-DD HH:mm' (local) of a time in ms; '' when unknown.
 * @param {?number|undefined} t
 * @returns {string}
 */
export function isoMinute(t) {
    if (t === null || t === undefined || !Number.isFinite(t)) return '';
    const pad = (/** @type {number} */ x) => String(x).padStart(2, '0');
    const d = new Date(t);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/;

/**
 * A CSV / print day as 'DD-Mon-YYYY' ('04-Dec-2026'): English month names, so no spreadsheet locale can
 * read it as month/day (Excel shows it as a date, 04-Dec-26, and sorts it as one). '' when unknown.
 * @param {?number|string|undefined} v ms, or 'YYYY-MM-DD[ HH:mm]' (local)
 * @returns {string}
 */
export function csvDay(v) {
    const m = typeof v === 'string' ? ISO_DAY.exec(v) : null;
    if (m) return `${m[3]}-${MONTHS_EN[Number(m[2]) - 1]}-${m[1]}`;
    if (typeof v !== 'number' || !Number.isFinite(v)) return '';
    const d = new Date(v);
    return `${String(d.getDate()).padStart(2, '0')}-${MONTHS_EN[d.getMonth()]}-${d.getFullYear()}`;
}

/**
 * A CSV / print time of day, 24-hour 'HH:mm' (local); '' when unknown.
 * @param {?number|string|undefined} v ms, or 'YYYY-MM-DD HH:mm'
 * @returns {string}
 */
export function csvTime(v) {
    if (typeof v === 'string') {
        const m = ISO_DAY.exec(v);
        return m && m[4] ? `${m[4]}:${m[5]}` : '';
    }
    return isoMinute(v).slice(11);
}

/** Σ of a column (blank cells skipped), to paise. */
const columnSum = (/** @type {Array<Array<*>>} */ rows, /** @type {number} */ i) => Math.round(rows.reduce((a, r) => a + (Number.isFinite(Number(r[i])) && r[i] !== '' && r[i] !== null ? Number(r[i]) : 0), 0) * 100) / 100;

/**
 * Printed totals, one row per group (sales and purchases never added together): [group, count, Σ of each column].
 * @param {Array<Array<*>>} rows
 * @param {(r: Array<*>) => string} keyOf
 * @param {number[]} cols
 * @param {(r: Array<*>) => boolean} [counts] rows that count (default all)
 * @returns {Array<Array<*>>}
 */
export function groupTotals(rows, keyOf, cols, counts = () => true) {
    return [...new Set(rows.map(keyOf))].sort().map(k => {
        const of = rows.filter(r => keyOf(r) === k);
        return [k, of.filter(counts).length, ...cols.map(i => (of.some(r => r[i] !== '' && r[i] !== null && r[i] !== undefined) ? columnSum(of, i) : ''))];
    });
}

/**
 * One CSV cell. Text starting with = + - @ (or tab / CR) gets a leading ' so a
 * spreadsheet shows it instead of running it as a formula (CSV injection);
 * numbers are written as they are.
 * @param {*} v
 * @returns {string}
 */
export const csvCell = (v) => {
    let s = v === null || v === undefined ? '' : String(v);
    if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/**
 * CSV text from a header and rows (RFC 4180 quoting, UTF-8 BOM for Excel).
 * @param {string[]} header
 * @param {Array<Array<*>>} rows
 * @returns {string}
 */
export function toCsv(header, rows) {
    return `\uFEFF${[header, ...rows].map(r => r.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

/**
 * Line-level export (ST5): one row per bill line in [from, to); labour shared by
 * line value, so Σ amount after labour = the bill totals (M1 / M16). Labour added on a
 * retail sale (SALE-LAB) is on its own row after the lines, never in an item's amount.
 * @param {Rec} src {purchases, wholesaleSales, retailSales}
 * @param {?Array<{id: string, name?: string, hindiName?: string}>|undefined} items
 * @param {{from: number, to: number}} range
 * @returns {Array<Rec>}
 */
export function exportLines(src, items, { from, to }) {
    const byId = new Map((items || []).map(i => [i.id, i]));
    const getKey = createItemKeyResolver(items || []);
    /** @type {Array<Rec>} */
    const out = [];
    const iso = isoMinute;
    [['purchase', src.purchases], ['retail', src.retailSales], ['wholesale', src.wholesaleSales]].forEach(([type, list]) => {
        billsInRange(list || [], from, to).forEach(b => {
            const lines = (Array.isArray(b.items) ? b.items : []).map(l => ({ l, v: readLineItem(l) }));
            const value = lines.reduce((a, x) => a + x.v.total, 0);
            const labour = type === 'purchase' ? billLabour(b) : 0;
            const p = saleTimePayment(b);
            const total = billTotal(b);
            let used = 0;
            lines.forEach(({ l, v }, i) => {
                const share = value > 0 ? labour * (v.total / value) : 0;
                const it = byId.get(getKey(l));
                used += v.total - share;
                out.push({
                    date: iso(timeOf(b)), type, billNo: billNo(b), party: partyOf(b),
                    item: it?.name || String(l.name || ''), qty: v.qty, rate: v.rate, lineAmount: round2(v.total),
                    labour: round2(share), amount: round2(v.total - share),
                    billTotal: i === 0 ? total : '', cash: i === 0 ? p.cash : '', online: i === 0 ? p.online : '',
                    due: i === 0 ? round2(Math.max(0, total - billIgnoredDiff(b) - p.cash - p.online)) : ''
                });
            });
            const rest = round2(total - used);
            if (Math.abs(rest) >= 0.005) {
                out.push({ date: iso(timeOf(b)), type, billNo: billNo(b), party: partyOf(b), item: '', qty: '', rate: '', lineAmount: '', labour: type === 'purchase' ? '' : saleLabour(b) || '', amount: rest, billTotal: lines.length ? '' : total, cash: lines.length ? '' : p.cash, online: lines.length ? '' : p.online, due: '' });
            }
        });
    });
    return out.sort((a, b) => a.date.localeCompare(b.date));
}
