/**
 * @fileoverview Personal expenses (#98) live in their own collection, which
 * firestore.rules let only the owner and roles with Roles & access › Personal
 * expenses read or write. Each day's total and count are kept in
 * personalExpenseDays/{YYYY-MM-DD} (written with the expense), so the cash
 * count and Today still add them up on phones whose role can't read them.
 * @module utils/personal-expenses
 */

import { can } from './role-access.js';
import { parseAnyBillDate, toLocalISODate } from './dates.js';
import { round2 } from './money.js';

export const PERSONAL_COLLECTION = 'personalExpenses';
export const PERSONAL_DAYS_COLLECTION = 'personalExpenseDays';

/**
 * EXP-KIND: personal only when tagged personal (`category`, older rows `type`).
 * @param {Object} e
 * @returns {boolean}
 */
export function isPersonalExpense(e) {
    return String(e?.category || e?.type || '').toLowerCase() === 'personal';
}

/**
 * Whether firestore.rules let this role read personal expenses.
 * @param {string} role
 * @param {Object} [roleAccess] settings/app.roleAccess
 * @returns {boolean}
 */
export function canReadPersonalExpenses(role, roleAccess) {
    return role === 'owner' || can(role, 'personalExpenses', roleAccess);
}

/**
 * Collection a new expense is saved in.
 * @param {Object} expense
 * @returns {'expenses'|'personalExpenses'}
 */
export function expenseCollectionFor(expense) {
    return expense?.category === 'personal' ? PERSONAL_COLLECTION : 'expenses';
}

/**
 * Local day (YYYY-MM-DD) an expense counts on, or null when its date can't be read.
 * @param {*} date
 * @returns {?string}
 */
export function personalDayKey(date) {
    const d = parseAnyBillDate(date);
    return d ? toLocalISODate(d) : null;
}

/**
 * Changes to the day totals for a personal expense going from `before` to
 * `after` (null = none): create +amount / +1, delete −amount / −1, edit the
 * difference on its day.
 * @param {?Object} before
 * @param {?Object} after
 * @returns {Array<{day: string, total: number, count: number}>}
 */
export function personalDayDeltas(before, after) {
    const out = new Map();
    const add = (rec, sign) => {
        if (!rec) return;
        const day = personalDayKey(rec.date);
        if (!day) return;
        const cur = out.get(day) || { day, total: 0, count: 0 };
        cur.total = round2(cur.total + sign * (Number(rec.amount) || 0));
        cur.count += sign;
        out.set(day, cur);
    };
    add(before, -1);
    add(after, 1);
    return [...out.values()].filter(d => d.total !== 0 || d.count !== 0);
}

/**
 * Personal expenses of a day as the cash count and Today show them: the
 * personal rows this phone has, plus, when its role can't read the collection,
 * the stored day total (rows still in `expenses`, from before #98, are counted
 * from the list either way).
 * @param {Array<Object>} rows that day's personal rows in memory
 * @param {boolean} readable canReadPersonalExpenses() for this phone
 * @param {?{total?: number, count?: number}} dayDoc personalExpenseDays/{day}
 * @returns {{total: number, count: number}}
 */
export function personalForDay(rows, readable, dayDoc) {
    const list = Array.isArray(rows) ? rows : [];
    let total = list.reduce((s, e) => s + (Number(e.amount) || Number(e.total) || 0), 0);
    let count = list.length;
    if (!readable && dayDoc) {
        total += Number(dayDoc.total) || 0;
        count += Number(dayDoc.count) || 0;
    }
    return { total: round2(total), count };
}
