// @ts-check
/**
 * @fileoverview Money › Spending's "Spending by month" chart (SP-CHART, D-065): a period's spending split into stacked
 * series: the top business expense categories, Other (the rest), Labour (LABOUR-EXP), Crew pay ("Salaries"), and for
 * those who see them, Personal (M8) and Withdrawals (M9, not an expense: drawn apart). The business series of a period
 * add up to its M4 and to Money › Spending's By category table. Pure: callers pass figures they already have.
 * @module utils/spending-chart
 */

import { isLabourExpense } from './labour.js';
import { SALARIES_TYPE } from './linked-expense.js';
import { round2 } from './money.js';

/** How many categories get their own series; the rest go to Other. */
export const TOP_CATEGORIES = 5;

/**
 * The fixed series an M4 category goes to: Crew pay, Labour, or null (its own series or Other).
 * @param {string} key expenseCategoryKey
 * @returns {?'crew'|'labour'}
 */
export function spendingGroup(key) {
    if (key === SALARIES_TYPE) return 'crew';
    if (isLabourExpense({ type: key })) return 'labour';
    return null;
}

/**
 * Each period's figures as chart values, and the series that have a figure somewhere.
 * @param {Array<?{categories: Object<string, number>, personal?: ?number, withdrawn?: ?number}>} periods null = not known
 * @param {{personal?: boolean, top?: number, categories?: Array<string>}} [opts] personal: with Personal and Withdrawals;
 *   categories: those with their own series (else the top ones of these periods)
 * @returns {{categories: Array<string>, ids: Array<string>, values: Array<?Object<string, ?number>>}}
 *   categories: those with their own series (`cat:<key>`), largest first; ids: the series to show, in stacking order
 */
export function spendingSplit(periods, { personal = true, top = TOP_CATEGORIES, categories: given } = {}) {
    /** @type {Map<string, number>} */
    const totals = new Map();
    periods.forEach(p => Object.entries(p?.categories || {}).forEach(([k, v]) => {
        if (k === 'other' || spendingGroup(k)) return;
        totals.set(k, (totals.get(k) || 0) + (Number(v) || 0));
    }));
    const categories = given || [...totals.entries()].filter(([, v]) => Math.abs(v) >= 0.005)
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, top).map(([k]) => k);
    const all = [...categories.map(k => `cat:${k}`), 'other', 'labour', 'crew', ...(personal ? ['personal', 'withdrawn'] : [])];
    const values = periods.map(p => {
        if (!p) return null;
        /** @type {Object<string, ?number>} */
        const v = Object.fromEntries(all.map(id => [id, 0]));
        Object.entries(p.categories || {}).forEach(([k, a]) => {
            const id = spendingGroup(k) || (categories.includes(k) ? `cat:${k}` : 'other');
            v[id] = round2((v[id] || 0) + (Number(a) || 0));
        });
        if (personal) {
            v.personal = round2(Number(p.personal) || 0);
            v.withdrawn = round2(Number(p.withdrawn) || 0);
        }
        return v;
    });
    // A part with nothing in it is left out (null): no 1px slice, no "₹0" line in the tooltip
    values.forEach(v => { if (v) all.forEach(id => { if (v[id] === 0) v[id] = null; }); });
    const ids = all.filter(id => values.some(v => v && v[id] !== null));
    return { categories, ids: ids.length ? ids : all.slice(0, 1), values };
}

/**
 * SP-CHART by day (zoomed into the period): business expenses by M4 category, personal expenses and withdrawals
 * from moneySummary's detail rows, by their local day. The days add up to the period's figures.
 * @param {?Rec|undefined} detail moneySummary(…, { detail: true }).detail
 * @param {Array<string>} dayKeys local 'YYYY-MM-DD'
 * @param {(t: number) => string} dayKeyOf
 * @returns {Array<{categories: Object<string, number>, personal: number, withdrawn: number}>}
 */
export function spendingByDay(detail, dayKeys, dayKeyOf) {
    /** @type {Object<string, {categories: Object<string, number>, personal: number, withdrawn: number}>} */
    const days = {};
    const day = (/** @type {Rec} */ x) => {
        if (!Number.isFinite(x.t)) return null;
        const k = dayKeyOf(x.t);
        return days[k] || (days[k] = { categories: {}, personal: 0, withdrawn: 0 });
    };
    (detail?.business || []).forEach((/** @type {Rec} */ x) => {
        const d = day(x);
        if (d) d.categories[x.type] = round2((d.categories[x.type] || 0) + (Number(x.amount) || 0));
    });
    (detail?.personal || []).forEach((/** @type {Rec} */ x) => { const d = day(x); if (d) d.personal = round2(d.personal + (Number(x.amount) || 0)); });
    (detail?.withdrawn || []).forEach((/** @type {Rec} */ x) => { const d = day(x); if (d) d.withdrawn = round2(d.withdrawn + (Number(x.amount) || 0)); });
    return (dayKeys || []).map(k => days[k] || { categories: {}, personal: 0, withdrawn: 0 });
}
