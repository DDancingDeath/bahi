// @ts-check
/**
 * @fileoverview One calculation layer for every money and insight figure
 * (docs/insights-redesign.md §7, spec IDs M*, I* and the building blocks
 * BILL-TIME, BILL-COUNT, OPENING, CMP in docs/calculations.md).
 *
 * Pure: no DOM, no Firestore, no AppState. Pages pass plain arrays in and only
 * render what comes back. Dates are read only through utils/dates.js (via the
 * stock replay's eventTime for bills), dues only through outstandingDue(),
 * opening records are left out of period figures with activityBills().
 * @module utils/business-metrics
 */

import { computeFinanceSummary, billsInRange, profitByDay } from './finance-calc.js';
import { activeBills, activeExpenses, activityBills, billLabour, billTotal, isOnlineExpense, isPersonalExpense, outstandingDue, readLineItem, round2, soldBelowCost } from './money.js';
import { eventTime, createItemKeyResolver } from './stock-replay.js';
import { parseAnyBillDate, parseLocalDate, toLocalISODate } from './dates.js';
import { saleTimePayment, dueEvents, sumDueEvents } from './due-payments.js';
import { addedDueMoney, addedDueRows } from './added-dues.js';
import { buildAging } from './aging.js';
import { partyNameKey, partyNameSpelling, pickPartyName } from './parties.js';
import { INSIGHTS_DEFAULTS } from './insights-config.js';
import { lastCountedSession } from './cash-session.js';
import { labourPaid } from './labour.js';
import { accountBalance, accountLastDay, accountLines, accountOpening, isPersonAccount } from './other-money.js';

const DAY_MS = 86400000;
/** @typedef {import('./finance-calc.js').Catalogue} Catalogue */

const num = (/** @type {*} */ v) => {
    const x = typeof v === 'number' ? v : parseFloat(v);
    return Number.isFinite(x) ? x : 0;
};
const inRange = (/** @type {number} */ t, /** @type {number} */ from, /** @type {number} */ to) => Number.isFinite(t) && t >= from && t < to;

// ------------------------------------------------------------------ BILL-TIME, PERIOD, CMP

/**
 * BILL-TIME: when a bill counts (numeric `timestamp`, else its date via dates.js).
 * @param {Rec} bill
 * @returns {?number} ms, null when undated
 */
export function billTime(bill) {
    const t = eventTime(bill);
    return Number.isFinite(t) && t !== Number.MAX_SAFE_INTEGER ? t : null;
}

/**
 * Time of an expense / withdrawal / payment `date` (dates.js only; fixes #49).
 * @param {*} value
 * @returns {?number}
 */
export function recordTime(value) {
    const d = parseAnyBillDate(value);
    return d ? d.getTime() : null;
}

const localMidnight = (/** @type {Date} */ d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

/**
 * PERIOD: Monday 00:00 of the week containing `d` (weeks start on Monday).
 * @param {Date} d
 * @returns {Date}
 */
const weekStart = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7));

/**
 * PERIOD: [from, to) for a preset. Calendar periods run up to the end of today.
 * @param {string} preset 'today' | 'this-week' | 'this-month' | 'last-month' | 'this-year' | 'last-year' | 'last-30' | 'all'
 *   | 'month:YYYY-MM' | 'range:YYYY-MM-DD:YYYY-MM-DD' (PERIOD-CUSTOM: both days included, never past today)
 * @param {Date} [now]
 * @param {{monthMode?: string, yearStartMonth?: number}} [cfg]
 * @returns {{preset: string, from: number, to: number, month?: string, first?: string, last?: string, custom?: boolean, day?: boolean, week?: boolean}}
 */
export function periodRange(preset, now = new Date(), cfg = INSIGHTS_DEFAULTS) {
    const today = localMidnight(now);
    const endOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1).getTime();
    const todayIso = toLocalISODate(today);
    const y = now.getFullYear();
    const m = now.getMonth();
    const ys = cfg.yearStartMonth || 0;
    const yearStart = (/** @type {number} */ offset) => {
        const startYear = m >= ys ? y : y - 1;
        return new Date(startYear + offset, ys, 1);
    };
    /** @type {(from: Date|number, to: Date|number, extra?: Rec) => {preset: string, from: number, to: number, month?: string}} */
    const mk = (from, to, extra = {}) => ({ preset, from: from instanceof Date ? from.getTime() : from, to: to instanceof Date ? to.getTime() : to, ...extra });
    const monthKey = (/** @type {Date} */ d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    if (preset === 'this-month' && cfg.monthMode === 'last30') return mk(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 29), endOfToday);
    switch (preset) {
        case 'today': return mk(today, endOfToday, { day: true, first: todayIso, last: todayIso });
        case 'this-week': return mk(weekStart(today), endOfToday, { week: true, first: toLocalISODate(weekStart(today)), last: todayIso });
        case 'this-month': return mk(new Date(y, m, 1), endOfToday, { month: monthKey(now) });
        case 'last-month': return mk(new Date(y, m - 1, 1), new Date(y, m, 1), { month: monthKey(new Date(y, m - 1, 1)) });
        case 'this-year': return mk(yearStart(0), endOfToday);
        case 'last-year': return mk(yearStart(-1), yearStart(0));
        case 'this-fy': return mk(fyStart(now, 0), endOfToday, { fy: fyStart(now, 0).getFullYear() });
        case 'last-fy': return mk(fyStart(now, -1), fyStart(now, 0), { fy: fyStart(now, -1).getFullYear() });
        case 'last-30': return mk(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 29), endOfToday);
        case 'all': return mk(-Infinity, Infinity);
        default: {
            const custom = customRangeDays(preset);
            if (custom) {
                const from = new Date(custom.from[0], custom.from[1] - 1, custom.from[2]).getTime();
                const end = new Date(custom.to[0], custom.to[1] - 1, custom.to[2] + 1).getTime();
                const to = Math.max(from, Math.min(end, endOfToday));
                return mk(from, to, { custom: true, first: toLocalISODate(new Date(from)), last: toLocalISODate(new Date(Math.max(from, to - 1))) });
            }
            const hit = /^month:(\d{4})-(\d{2})$/.exec(String(preset));
            if (hit) {
                const from = new Date(+hit[1], +hit[2] - 1, 1);
                const end = new Date(+hit[1], +hit[2], 1);
                return mk(from, Math.min(end.getTime(), Math.max(from.getTime(), endOfToday)), { month: `${hit[1]}-${hit[2]}` });
            }
            return mk(new Date(y, m, 1), endOfToday, { month: monthKey(now) });
        }
    }
}

const CUSTOM_RANGE = /^range:(\d{4})-(\d{2})-(\d{2}):(\d{4})-(\d{2})-(\d{2})$/;

/**
 * PERIOD-CUSTOM: the two days of a 'range:' preset ([y, m, d] each, from ≤ to), else null.
 * @param {*} preset
 * @returns {?{from: number[], to: number[]}}
 */
function customRangeDays(preset) {
    const m = CUSTOM_RANGE.exec(String(preset));
    if (!m) return null;
    const a = [+m[1], +m[2], +m[3]];
    const b = [+m[4], +m[5], +m[6]];
    const valid = (/** @type {number[]} */ d) => d[1] >= 1 && d[1] <= 12 && d[2] >= 1 && d[2] <= new Date(d[0], d[1], 0).getDate();
    if (!valid(a) || !valid(b)) return null;
    return toKey(a) <= toKey(b) ? { from: a, to: b } : { from: b, to: a };
}
const toKey = (/** @type {number[]} */ d) => d[0] * 10000 + d[1] * 100 + d[2];

/**
 * PERIOD-CUSTOM: the preset for two chosen days ('YYYY-MM-DD', either order), or null when one is not a
 * date or both are after today.
 * @param {string} fromIso
 * @param {string} toIso
 * @param {Date} [now]
 * @returns {?string}
 */
export function customRangePreset(fromIso, toIso, now = new Date()) {
    const ok = (/** @type {*} */ s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
    if (!ok(fromIso) || !ok(toIso)) return null;
    const days = customRangeDays(`range:${fromIso}:${toIso}`);
    if (!days) return null;
    const iso = (/** @type {number[]} */ d) => `${d[0]}-${String(d[1]).padStart(2, '0')}-${String(d[2]).padStart(2, '0')}`;
    if (iso(days.from) > toLocalISODate(now)) return null;
    return `range:${iso(days.from)}:${iso(days.to)}`;
}

/**
 * PERIOD: 1 for a one-day period (Today, one chosen day), 7 for a week (This week, a chosen Monday–Sunday), else 0.
 * @param {{from: number, preset?: string, custom?: boolean, first?: string, last?: string}} r periodRange()
 * @returns {0|1|7}
 */
export function dayOrWeekSpan(r) {
    if (r.preset === 'today' || (r.custom && r.first && r.first === r.last)) return 1;
    if (r.preset === 'this-week') return 7;
    if (r.custom && r.first && r.last) {
        const a = new Date(r.from);
        const sunday = toLocalISODate(new Date(a.getFullYear(), a.getMonth(), a.getDate() + 6));
        if (a.getDay() === 1 && r.last === sunday) return 7;
    }
    return 0;
}

/**
 * PERIOD: ‹ › from a day or a week. Today and a one-day range step a day; this week and a Monday–Sunday
 * range step a week. Never past today: the current day / week becomes 'today' / 'this-week' again.
 * @param {string} preset
 * @param {number} dir -1 earlier, 1 later
 * @param {Date} [now]
 * @returns {?string} the new preset (the same one when the step would pass today), null for any other period
 */
export function stepDayOrWeek(preset, dir, now = new Date()) {
    const r = periodRange(preset, now);
    const days = dayOrWeekSpan(r);
    if (!days) return null;
    const f = new Date(r.from);
    const start = new Date(f.getFullYear(), f.getMonth(), f.getDate() + Math.sign(dir) * days);
    const today = localMidnight(now);
    if (start.getTime() > today.getTime()) return preset;
    if (days === 1) {
        const iso = toLocalISODate(start);
        return iso === toLocalISODate(today) ? 'today' : `range:${iso}:${iso}`;
    }
    if (start.getTime() === weekStart(today).getTime()) return 'this-week';
    return `range:${toLocalISODate(start)}:${toLocalISODate(new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6))}`;
}

/**
 * PERIOD-FY: 1 April of the Indian financial year containing `now`, `offset` years away.
 * @param {Date} now
 * @param {number} [offset]
 * @returns {Date}
 */
function fyStart(now, offset = 0) {
    const y = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
    return new Date(y + offset, 3, 1);
}

/**
 * PERIOD-FY: the label of the financial year starting in April of `startYear`: "2026-27".
 * @param {number} startYear
 * @returns {string}
 */
export function fiscalYearLabel(startYear) {
    return `${startYear}-${String((startYear + 1) % 100).padStart(2, '0')}`;
}

/**
 * The same local date `years` / `months` away, clipped to the month's last day.
 * @param {number} ms
 * @param {{years?: number, months?: number}} by
 * @returns {number}
 */
function shiftDate(ms, { years = 0, months = 0 }) {
    const d = new Date(ms);
    const target = new Date(d.getFullYear() + years, d.getMonth() + months, 1);
    const last = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
    return new Date(target.getFullYear(), target.getMonth(), Math.min(d.getDate(), last), d.getHours(), d.getMinutes()).getTime();
}

/**
 * CMP: the two comparison ranges for a period. A (partial) calendar month is
 * compared with the same days of the previous month; a day or a week (dayOrWeekSpan)
 * with the day / the same days of the week before; other periods with the
 * same length just before. "Last year" = the same dates one year earlier.
 * @param {{from: number, to: number, month?: string, preset?: string, custom?: boolean, first?: string, last?: string}} range
 * @returns {{previous: ?{from: number, to: number}, lastYear: ?{from: number, to: number}}}
 */
export function comparisonRanges(range) {
    if (!Number.isFinite(range.from) || !Number.isFinite(range.to)) return { previous: null, lastYear: null };
    let previous;
    const f = new Date(range.from);
    const rolling = range.preset === 'last-30' || (range.preset === 'this-month' && !range.month);
    const back = dayOrWeekSpan(range);
    if (back) {
        // The day before / the same days of the week before (Monday to the same weekday), also on the 1st
        const t = new Date(range.to);
        previous = {
            from: new Date(f.getFullYear(), f.getMonth(), f.getDate() - back).getTime(),
            to: new Date(t.getFullYear(), t.getMonth(), t.getDate() - back).getTime()
        };
    } else if (!rolling && f.getDate() === 1 && f.getHours() === 0 && range.to - range.from <= 31 * DAY_MS) {
        previous = { from: shiftDate(range.from, { months: -1 }), to: Math.min(shiftEnd(range.to, { months: -1 }), range.from) };
    } else {
        previous = { from: range.from - (range.to - range.from), to: range.from };
    }
    const lastYear = { from: shiftDate(range.from, { years: -1 }), to: shiftEnd(range.to, { years: -1 }) };
    return { previous, lastYear };
}

/**
 * Exclusive end shifted by its inclusive last day (to − 1 ms), clipped to the month's end (a month's last day stays the last day), plus a day.
 * @param {number} to
 * @param {{years?: number, months?: number}} by
 * @returns {number}
 */
function shiftEnd(to, by) {
    const last = new Date(to - 1);
    const dayStart = new Date(last.getFullYear(), last.getMonth(), last.getDate()).getTime();
    const monthEnd = new Date(last.getFullYear(), last.getMonth() + 1, 0).getDate() === last.getDate();
    const shifted = new Date(shiftDate(dayStart, by));
    const end = monthEnd
        ? new Date(shifted.getFullYear(), shifted.getMonth() + 1, 1)
        : new Date(shifted.getFullYear(), shifted.getMonth(), shifted.getDate() + 1);
    return end.getTime() - (dayStart + DAY_MS - to);
}

/**
 * CMP: % change now vs then. null when `then` is 0/unknown or `now` unknown.
 * @param {?number} now
 * @param {?number} then
 * @param {number} [sameWithin=2]
 * @returns {?{pct: number, diff: number, dir: 'up'|'down'|'same'}}
 */
export function change(now, then, sameWithin = INSIGHTS_DEFAULTS.sameWithinPct) {
    if (now === null || now === undefined || then === null || then === undefined) return null;
    if (!Number.isFinite(now) || !Number.isFinite(then) || then === 0) return null;
    const pct = Math.round(((now - then) / Math.abs(then)) * 100);
    const dir = Math.abs(pct) < sameWithin ? 'same' : pct > 0 ? 'up' : 'down';
    return { pct, diff: round2(now - then), dir };
}

/**
 * M19: business expenses per ₹100 of sales = M4 ÷ M1 × 100, to 1 decimal (personal expenses are
 * not business expenses: Q7 of #111), and whether it is above the nudge level.
 * @param {{M1: {total: number}, M4: {total: number}}} m moneySummary()
 * @returns {?{value: number, high: boolean}} null without sales
 */
export function expensePer100Sales(m, cfg = INSIGHTS_DEFAULTS) {
    const sales = num(m?.M1?.total);
    if (!(sales > 0)) return null;
    const value = roundTo((num(m?.M4?.total) / sales) * 100, 1);
    return { value, high: value > cfg.expenseNudgePer100 };
}

/** CMP-AB: the figures a period A vs period B comparison shows, in order (Money). */
export const PERIOD_COMPARE_IDS = Object.freeze(['M1', 'M16', 'M4', 'M6', 'M14']);

/**
 * CMP-AB: period A against any chosen period B, figure by figure: both values,
 * the ₹ difference A − B and CMP's % change (null when either is not known, or
 * no % when B is 0).
 * @param {Object<string, ?number>} a figures of A by spec ID (e.g. { M1, M4, M6, M14, M16 })
 * @param {?Object<string, ?number>} b figures of B (null: not known)
 * @param {ReadonlyArray<string>} [ids]
 * @returns {Array<{id: string, a: ?number, b: ?number, diff: ?number, c: ?{pct: number, diff: number, dir: string}}>}
 */
export function periodCompare(a, b, ids = PERIOD_COMPARE_IDS) {
    const val = (/** @type {?Object<string, ?number>|undefined} */ src, /** @type {string} */ id) => (src && Number.isFinite(src[id]) ? src[id] : null);
    return ids.map(id => {
        const x = val(a, id);
        const y = val(b, id);
        return { id, a: x, b: y, diff: x === null || y === null ? null : round2(x - y), c: change(x, y) };
    });
}

/**
 * CMP-EMPTY: whether a comparison period has anything to compare. A period with no bill (sale or purchase) and no
 * expense (business or personal) has no baseline: its figures are "not known" (null), shown as "—", not ₹0.
 * @param {?Rec|undefined} m moneySummary() of the period, or figures from month snapshots (rangeFigures)
 * @returns {boolean}
 */
export function periodHasRecords(m) {
    if (!m) return false;
    if (m.M1 && typeof m.M1 === 'object') {
        return num(m.M1.count) + num(m.M16?.count) + num(m.M4?.count) + num(m.M8?.count) > 0;
    }
    // Snapshot figures carry totals (and M1count for whole months), not every count.
    return ['M1count', 'M1', 'M16', 'M4', 'M8', 'M6'].some(k => Number.isFinite(m[k]) && m[k] !== 0);
}

// ------------------------------------------------------------------ BILL-COUNT

/**
 * BILL-COUNT: activity bills (no opening records) whose BILL-TIME is in [from, to).
 * @param {Rec} src {purchases, wholesaleSales, retailSales}
 * @param {number} from
 * @param {number} to
 * @returns {{purchases: number, retail: number, wholesale: number, sales: number}}
 */
export function billCount(src, from, to) {
    const c = (/** @type {?Array<Rec>|undefined} */ list) => billsInRange(list || [], from, to).length;
    const retail = c(src.retailSales);
    const wholesale = c(src.wholesaleSales);
    return { purchases: c(src.purchases), retail, wholesale, sales: retail + wholesale };
}

// ------------------------------------------------------------------ Money (M*)

const sumBills = (/** @type {Array<Bill>} */ bills) => round2(bills.reduce((a, b) => a + billTotal(b), 0));

/**
 * Every Money figure (M1–M17) for [from, to).
 * @param {Rec} input {purchases, wholesaleSales, retailSales, stockAdjustments, expenses,
 *   withdrawals, sessions, items, base, duesComplete}
 * @param {{from: number, to: number}} range
 * @param {{detail?: boolean}} [opts]
 * @returns {Rec} M1…M17 plus `caveats` and (with detail) `detail`
 */
export function moneySummary(input, { from, to }, { detail = false } = {}) {
    const sources = {
        purchases: input.purchases || [],
        wholesaleSales: input.wholesaleSales || [],
        retailSales: input.retailSales || [],
        stockAdjustments: input.stockAdjustments || []
    };
    const s = computeFinanceSummary({
        sources, items: input.items || [], base: input.base ?? null,
        expenses: input.expenses || [], withdrawals: input.withdrawals || [],
        sessions: input.sessions || [], duesComplete: input.duesComplete !== false,
        from, to, detail
    });
    const retail = billsInRange(sources.retailSales, from, to);
    const wholesale = billsInRange(sources.wholesaleSales, from, to);
    const purchases = billsInRange(sources.purchases, from, to);
    const lineValue = round2(purchases.reduce((a, b) => a + (Array.isArray(b.items) ? b.items : []).reduce((x, l) => x + readLineItem(l).total, 0), 0));

    // Money in / out split by cash and online (M12–M14).
    const at = (/** @type {Array<Bill>} */ bills) => bills.reduce((a, b) => {
        const p = saleTimePayment(b);
        a.cash += p.cash;
        a.online += p.online;
        return a;
    }, { cash: 0, online: 0 });
    const events = dueEvents({
        bills: { retail: sources.retailSales, wholesale: sources.wholesaleSales, purchase: sources.purchases },
        sessions: input.sessions || [], from, to
    });
    const dues = sumDueEvents(events);
    const sold = at([...wholesale, ...retail]);
    const bought = at(purchases);
    const expensesAll = round2(s.expenses.business + s.expenses.personal);
    // EXP-MODE (#118): online expenses are online money out; the rest (and every expense without a mode) cash
    const expensesOnline = s.expenses.online || 0;
    // DUE-ADD-MONEY (D-107): money moved by dues added on Dues: an advance given is money out, money taken is money in
    const added = addedDueMoney({ retail: sources.retailSales, wholesale: sources.wholesaleSales, purchase: sources.purchases }, from, to);
    /** @type {{cash: number, online: number, atSale: number, dueReceived: number, dueAdded: number, total?: number}} */
    const moneyIn = {
        cash: round2(sold.cash + dues.receivedCash + added.cashIn), online: round2(sold.online + dues.receivedOnline + added.onlineIn),
        atSale: round2(sold.cash + sold.online), dueReceived: round2(dues.receivedCash + dues.receivedOnline), dueAdded: round2(added.cashIn + added.onlineIn)
    };
    moneyIn.total = round2(moneyIn.cash + moneyIn.online);
    /** @type {{cash: number, online: number, atPurchase: number, duePaid: number, dueAdded: number, expenses: number, expensesCash: number, expensesOnline: number, total?: number}} */
    const moneyOut = {
        cash: round2(bought.cash + dues.paidCash + added.cashOut + expensesAll - expensesOnline), online: round2(bought.online + dues.paidOnline + added.onlineOut + expensesOnline),
        atPurchase: round2(bought.cash + bought.online), duePaid: round2(dues.paidCash + dues.paidOnline), dueAdded: round2(added.cashOut + added.onlineOut), expenses: expensesAll,
        expensesCash: round2(expensesAll - expensesOnline), expensesOnline
    };
    moneyOut.total = round2(moneyOut.cash + moneyOut.online);

    /** @type {Array<Rec>} */
    const caveats = [];
    if (s.stock === null) caveats.push({ key: 'history', ids: ['M2', 'M3', 'M6', 'M10', 'M17'] });
    if (s.uncostedWarning) {
        const u = /** @type {import('./finance-calc.js').StockMovement} */ (s.stock).uncosted;
        caveats.push({ key: 'uncosted', ids: ['M2', 'M3', 'M6'], qty: u.qty, estimate: u.estimate, items: u.items });
    }
    if (s.expenses.uncategorised > 0) caveats.push({ key: 'untagged', ids: ['M4'], amount: s.expenses.uncategorised });
    if (s.duesApproximate) caveats.push({ key: 'dues', ids: ['M5', 'M12', 'M13', 'M14'] });
    if (s.stockMismatch) caveats.push({ key: 'gap', ids: ['M17'], gap: /** @type {import('./finance-calc.js').StockMovement} */ (s.stock).gap });

    const salesTotal = s.sales.total;
    const per100 = (/** @type {?number} */ v) => (v === null || !salesTotal ? null : round2((v / salesTotal) * 100));
    return {
        range: { from, to },
        M1: {
            total: salesTotal, count: s.sales.count, due: s.sales.due,
            retail: { total: sumBills(retail), count: retail.length },
            wholesale: { total: sumBills(wholesale), count: wholesale.length }
        },
        M2: s.cogs,
        M3: { total: s.grossProfit, per100: per100(s.grossProfit) },
        M4: { total: s.expenses.business, count: s.expenses.businessCount, uncategorised: s.expenses.uncategorised, byCategory: expenseCategories(input.expenses, from, to) },
        M5: s.badDebts,
        M6: { total: s.profit, per100: per100(s.profit) },
        M7: s.labourCut,
        M27: s.ignoredDiffs,
        M28: s.labourCollected,
        M8: { total: s.expenses.personal, count: s.expenses.personalCount },
        M9: s.withdrawn,
        M10: s.afterWithdrawals,
        M12: moneyIn,
        M13: moneyOut,
        M14: round2(/** @type {number} */ (moneyIn.total) - /** @type {number} */ (moneyOut.total)),
        M16: { total: s.purchases.total, count: s.purchases.count, lineValue, labour: s.purchases.labour },
        M17: s.stock ? {
            opening: s.stock.opening, purchases: s.stock.purchases, cogs: s.stock.cogs, adjustments: s.stock.adjustments,
            closing: s.stock.closing, now: s.stock.now, gap: s.stock.gap
        } : null,
        stockNow: s.stock ? s.stock.now : null,
        caveats,
        finance: s,
        detail: s.detail
    };
}

/**
 * Business expenses per category (M4 breakdown). The category is the expense's
 * `type` (rent, transport…); untagged business expenses are their own row.
 * @param {?Array<Expense>|undefined} expenses
 * @param {number} from
 * @param {number} to
 * @returns {Array<{category: string, total: number, count: number}>}
 */
export function expenseCategories(expenses, from, to) {
    /** @type {Map<string, {category: string, total: number, count: number}>} */
    const out = new Map();
    businessExpensesIn(expenses, from, to).forEach(e => {
        const key = expenseCategoryKey(e);
        const row = out.get(key) || { category: key, total: 0, count: 0 };
        row.total = round2(row.total + num(e.amount));
        row.count++;
        out.set(key, row);
    });
    return [...out.values()].sort((a, b) => b.total - a.total);
}

/**
 * M4 category of a business expense: its `type`, else 'other' (tagged business) or 'untagged'.
 * @param {?Expense|undefined} e
 * @returns {string}
 */
export function expenseCategoryKey(e) {
    return String(e?.type || '').trim() || (e?.category === 'business' ? 'other' : 'untagged');
}

/**
 * M4's expenses: the active business expenses (EXP-KIND) dated in [from, to); undated ones only for all time.
 * @param {?Array<Expense>|undefined} expenses
 * @param {number} from
 * @param {number} to
 * @returns {Array<Expense>}
 */
function businessExpensesIn(expenses, from, to) {
    return activeExpenses(expenses).filter(e => {
        if (isPersonalExpense(e)) return false;
        const t = recordTime(e?.date);
        return t !== null ? inRange(t, from, to) : from === -Infinity && to === Infinity;
    });
}

/**
 * M20: paid to labourers in the period = T-LAB-4 over M4's expenses (LABOUR-EXP).
 * @param {?Array<Expense>|undefined} expenses
 * @param {number} from
 * @param {number} to
 * @returns {{amount: number, count: number}}
 */
export function labourPaidIn(expenses, from, to) {
    return labourPaid(businessExpensesIn(expenses, from, to), e => parseFloat(String(e?.amount)) || 0);
}

/**
 * M6 per day of a detailed summary (sums to M6). Keys are local YYYY-MM-DD.
 * @param {Rec} summary moneySummary(..., {detail: true})
 * @returns {Object<string, number>}
 */
export function profitPerDay(summary) {
    const pad = (/** @type {number} */ x) => String(x).padStart(2, '0');
    return profitByDay(summary.detail, (ms) => {
        const d = new Date(ms);
        return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    });
}

// ------------------------------------------------------------------ Outstanding totals (O3/O4)

/**
 * O3 / O4 totals and bill counts (BILL-DUE: cleared bills and opening records'
 * settled dues handled by outstandingDue). Receivables include wholesale.
 * @param {Rec} src {purchases, wholesaleSales, retailSales}
 * @returns {{payable: {total: number, count: number}, receivable: {total: number, count: number}}}
 */
export function outstandingTotals(src) {
    const tally = (/** @type {?Array<Rec>|undefined} */ bills) => /** @type {Array<Rec>} */ (activeBills(bills)).reduce((a, b) => {
        const d = outstandingDue(b);
        if (d > 0.005) { a.total += d; a.count++; }
        return a;
    }, { total: 0, count: 0 });
    const p = tally(src.purchases);
    const r = tally([...(src.retailSales || []), ...(src.wholesaleSales || [])]);
    return { payable: { total: round2(p.total), count: p.count }, receivable: { total: round2(r.total), count: r.count } };
}

// ------------------------------------------------------------------ Items (I1, I2, I8)

/**
 * I1/I2: sales, cost of goods sold and profit per item for the period, from a
 * detailed moneySummary. Rows add up to M1 (a bill whose total differs from its
 * lines adds a "bill adjustments" row, itemKey '') and to M2. Labour collected on retail sales (M28, D-131) is in that
 * no-item row's sales (`labour`) but never in its profit, so the rows' profit adds up to M3 (profit on goods).
 * @param {Rec} summary moneySummary(..., {detail: true})
 * @param {{type?: 'retail'|'wholesale'|'both'}} [opts]
 *   An item with any kg sold beyond its stock has `costUnknown` and no profit (nor per ₹100): its cost of
 *   goods counts those kg at ₹0. Per item this needs no threshold (UNCOSTED-MATERIAL is for the period's profit only).
 * @returns {Array<{itemKey: string, item: string, itemHi: string, sales: number, labour: number, qty: number, cogs: ?number, profit: ?number,
 *   per100: ?number, retail: number, wholesale: number, adjustment: boolean, costUnknown: boolean}>}
 */
export function itemSummary(summary, { type = 'both' } = {}) {
    const d = summary.detail;
    if (!d) return [];
    const uncostedKeys = new Set((summary.finance?.stock?.uncosted?.items || []).map((/** @type {Rec} */ x) => x.itemKey));
    /** @type {Map<string, Rec>} */
    const rows = new Map();
    const row = (/** @type {Rec} */ r) => {
        const k = r.itemKey || '';
        if (!rows.has(k)) rows.set(k, { itemKey: k, item: r.item || '', itemHi: r.itemHi || '', sales: 0, qty: 0, cogs: 0, labour: 0, retail: 0, wholesale: 0, adjustment: !k });
        return /** @type {Rec} */ (rows.get(k));
    };
    const want = (/** @type {string} */ bt) => type === 'both' || bt === type;
    (d.sales || []).forEach((/** @type {Rec} */ r) => {
        if (!want(r.billType)) return;
        const x = row(r);
        x.sales += num(r.amount);
        x.qty += num(r.qty);
        if (r.saleLabour) x.labour += num(r.amount);
        if (r.billType === 'retail') x.retail += num(r.amount); else x.wholesale += num(r.amount);
    });
    (d.stock?.cogs || []).forEach((/** @type {Rec} */ r) => {
        if (!want(r.billType)) return;
        row(r).cogs += num(r.amount);
    });
    const known = !!d.stock;
    return /** @type {ReturnType<typeof itemSummary>} */ ([...rows.values()].map(x => {
        const sales = round2(x.sales);
        const cogs = known ? round2(x.cogs) : null;
        const costUnknown = cogs !== null && uncostedKeys.has(x.itemKey);
        const labour = round2(x.labour);
        const profit = cogs === null || costUnknown ? null : round2(sales - labour - cogs);
        return {
            ...x, sales, labour, qty: round2(x.qty), cogs, profit, costUnknown,
            retail: round2(x.retail), wholesale: round2(x.wholesale),
            per100: profit === null || !sales ? null : round2((profit / sales) * 100)
        };
    })).sort((a, b) => (b.profit ?? b.sales) - (a.profit ?? a.sales));
}

/**
 * I8 per sale line (bill × item: an item's lines on one bill count together): the lines sold below their cost
 * (money.soldBelowCost), each with its bill and `doubt` when its cost is not exact (I8-DOUBT). An item with kg
 * sold beyond its stock in the period has no known cost (I1 "Cost not known", UNCOSTED-MATERIAL, D-127): its
 * lines carry the doubt `short` too, so no ₹ loss is claimed from a cost basis the stock record can't back.
 * @param {Rec} summary moneySummary(..., {detail: true})
 * @returns {Array<{billType: string, billId: ?string, billNo: string, party: string, t: ?number, itemKey: string, item: string,
 *   itemHi: string, qty: number, sales: number, cogs: number, lost: number, doubt: ?{reason: string, billId?: ?string, billNo?: string}}>}
 */
export function belowCostLines(summary) {
    const d = summary.detail;
    if (!d || !d.stock) return [];
    const uncostedKeys = new Set((summary.finance?.stock?.uncosted?.items || []).map((/** @type {Rec} */ x) => x.itemKey));
    /** @type {Map<string, Rec>} */
    const byLine = new Map();
    const key = (/** @type {Rec} */ r) => `${r.billType}|${r.billId}|${r.itemKey}`;
    (d.sales || []).forEach((/** @type {Rec} */ r) => {
        if (!r.itemKey) return;
        const x = byLine.get(key(r)) || {
            billType: r.billType, billId: r.billId ?? null, billNo: r.billNo || '', party: r.party || '', t: r.t ?? null,
            itemKey: r.itemKey, item: r.item, itemHi: r.itemHi, sales: 0, cogs: 0, qty: 0, doubt: null
        };
        x.sales += num(r.amount);
        x.qty += num(r.qty);
        byLine.set(key(r), x);
    });
    (d.stock.cogs || []).forEach((/** @type {Rec} */ r) => {
        const x = byLine.get(key(r));
        if (!x) return;
        x.cogs += num(r.amount);
        // A doubtful purchase bill is the most useful one to show (it can be opened and fixed).
        if (r.costDoubt && (!x.doubt || (r.costDoubt.reason === 'doubtful-rate' && x.doubt.reason !== 'doubtful-rate'))) x.doubt = r.costDoubt;
    });
    /** @type {ReturnType<typeof belowCostLines>} */
    const out = [];
    byLine.forEach(x => {
        if (!soldBelowCost(x.sales, x.cogs)) return;
        const doubt = x.doubt || (uncostedKeys.has(x.itemKey) ? { reason: 'short' } : null);
        out.push(/** @type {ReturnType<typeof belowCostLines>[number]} */ ({ ...x, qty: round2(x.qty), lost: round2(x.cogs - x.sales), doubt }));
    });
    return out;
}

/**
 * I8: sale lines sold below their cost (cost of goods sold of the same bill and
 * item more than ₹0.50 above the sale value: money.soldBelowCost), per item.
 * I8-DOUBT: a line whose cost is not exact (a cost row with `costDoubt`: a
 * doubtful purchase rate, stock added without a rate, sold beyond stock, or a
 * cost per kg ≥ 5× the item's purchase rate; or any kg of the item sold beyond
 * stock in the period, D-127) is left out of `sure` and listed in
 * `uncertain` instead, so no ₹ loss is claimed from a cost that may be mistyped.
 * @param {Rec} summary moneySummary(..., {detail: true})
 * @param {{from?: number, to?: number}} [within] only the sale lines in [from, to) (Today's, D-127); the doubts are still the period's
 * @returns {{sure: Array<{itemKey: string, item: string, itemHi: string, times: number, qty: number, lost: number}>,
 *   uncertain: Array<{itemKey: string, item: string, itemHi: string, times: number, qty: number, reason: string, billId: ?string, billNo: string, at: ?number}>}}
 */
export function belowCostCheck(summary, { from = -Infinity, to = Infinity } = {}) {
    /** @type {Map<string, Rec>} */
    const sure = new Map();
    /** @type {Map<string, Rec>} */
    const uncertain = new Map();
    const inside = (/** @type {?number} */ t) => (from === -Infinity && to === Infinity) || (t !== null && t >= from && t < to);
    belowCostLines(summary).filter(x => inside(x.t)).forEach(x => {
        if (x.doubt) {
            const u = uncertain.get(x.itemKey) || { itemKey: x.itemKey, item: x.item, itemHi: x.itemHi, times: 0, qty: 0, reason: x.doubt.reason, billId: null, billNo: '', at: null };
            u.times++;
            u.qty = round2(u.qty + x.qty);
            if (x.t !== null && (u.at === null || x.t > u.at)) u.at = x.t;
            if (x.doubt.reason === 'doubtful-rate' && !u.billId) Object.assign(u, { reason: x.doubt.reason, billId: x.doubt.billId || null, billNo: x.doubt.billNo || '' });
            uncertain.set(x.itemKey, u);
            return;
        }
        const o = sure.get(x.itemKey) || { itemKey: x.itemKey, item: x.item, itemHi: x.itemHi, times: 0, qty: 0, lost: 0 };
        o.times++;
        o.qty = round2(o.qty + x.qty);
        o.lost = round2(o.lost + x.cogs - x.sales);
        sure.set(x.itemKey, o);
    });
    return /** @type {ReturnType<typeof belowCostCheck>} */ ({
        sure: [...sure.values()].sort((a, b) => b.lost - a.lost),
        uncertain: [...uncertain.values()].sort((a, b) => b.qty - a.qty)
    });
}

/**
 * I8: the sale lines sold below a cost that is known (belowCostCheck().sure).
 * @param {Rec} summary moneySummary(..., {detail: true})
 * @returns {Array<{itemKey: string, item: string, itemHi: string, times: number, qty: number, lost: number}>}
 */
export function belowCostSales(summary) {
    return belowCostCheck(summary).sure;
}

/**
 * I7: items with enough sales and too little profit per ₹100 (or a loss).
 * @param {?Array<Rec>|undefined} items itemSummary rows
 * @param {typeof INSIGHTS_DEFAULTS} [cfg]
 */
export function lowProfitItems(items, cfg = INSIGHTS_DEFAULTS) {
    return (items || []).filter(r => r.itemKey && r.per100 !== null && r.sales >= cfg.lowMarginMinSales && r.per100 < cfg.lowMarginPer100)
        .sort((a, b) => a.per100 - b.per100);
}

/**
 * Purchases per item with labour shared out by line value (#47), so the rows
 * add up to M16 (bill totals after labour). A bill whose lines don't match its
 * total adds a "bill adjustments" row (itemKey '').
 * @param {?Array<Rec>|undefined} purchases bills
 * @param {?Catalogue|undefined} items catalogue
 * @param {{from: number, to: number}} range
 */
export function purchaseItems(purchases, items, { from, to }) {
    const getKey = createItemKeyResolver(items || []);
    const byId = new Map((items || []).map(i => [i.id, i]));
    /** @type {Map<string, Rec>} */
    const rows = new Map();
    const row = (/** @type {string} */ k, /** @type {*} */ raw) => {
        if (!rows.has(k)) {
            const it = byId.get(k);
            rows.set(k, { itemKey: k, item: it?.name || raw || '', itemHi: it?.hindiName || it?.name || raw || '', lineValue: 0, labour: 0, amount: 0, qty: 0 });
        }
        return /** @type {Rec} */ (rows.get(k));
    };
    billsInRange(purchases || [], from, to).forEach(b => {
        const lines = (Array.isArray(b.items) ? b.items : []).map((/** @type {BillLine} */ l) => ({ l, v: readLineItem(l) }));
        const value = lines.reduce((a, x) => a + x.v.total, 0);
        const labour = billLabour(b);
        let used = 0;
        lines.forEach(({ l, v }) => {
            const share = value > 0 ? labour * (v.total / value) : 0;
            const r = row(getKey(l), l.name);
            r.lineValue += v.total;
            r.labour += share;
            r.amount += v.total - share;
            r.qty += v.qty;
            used += v.total - share;
        });
        const rest = billTotal(b) - used;
        if (Math.abs(rest) >= 0.005) row('', '').amount += rest;
    });
    return [...rows.values()].map(r => ({
        ...r, lineValue: round2(r.lineValue), labour: round2(r.labour), amount: round2(r.amount), qty: round2(r.qty)
    })).sort((a, b) => b.amount - a.amount);
}

// ------------------------------------------------------------------ Parties (I3, I4)

/**
 * I3 (kind 'sales': retail + wholesale) or I4 (kind 'purchases'): totals per
 * party key (name trimmed, case-folded, single spaces). Unnamed bills form one
 * '' row. Rows add up to M1 / M16.
 * @param {Rec} src {purchases, wholesaleSales, retailSales}
 * @param {'sales'|'purchases'} kind
 * @param {{from: number, to: number}} range
 */
export function partySummary(src, kind, { from, to }) {
    const bills = kind === 'purchases'
        ? billsInRange(src.purchases || [], from, to)
        : [...billsInRange(src.retailSales || [], from, to), ...billsInRange(src.wholesaleSales || [], from, to)];
    /** @type {Map<string, Rec>} */
    const rows = new Map();
    bills.forEach(b => {
        const raw = partyNameSpelling(b.customerName ?? b.supplierName);
        const key = partyNameKey(raw);
        const t = billTime(b) ?? 0;
        const r = rows.get(key) || { key, spellings: new Map(), total: 0, count: 0, labour: 0, qty: 0, last: 0 };
        const sp = r.spellings.get(raw) || { count: 0, last: 0 };
        sp.count++;
        sp.last = Math.max(sp.last, t);
        r.spellings.set(raw, sp);
        r.total += billTotal(b);
        r.count++;
        // Labour taken off purchases (I4); a retail sale's labour (SALE-LAB) is in its total, not here
        r.labour += kind === 'purchases' ? billLabour(b) : 0;
        r.qty += (Array.isArray(b.items) ? b.items : []).reduce((/** @type {number} */ a, /** @type {BillLine} */ l) => a + readLineItem(l).qty, 0);
        r.last = Math.max(r.last, t);
        rows.set(key, r);
    });
    return [...rows.values()].map(r => ({
        key: r.key, name: pickPartyName(r.spellings), total: round2(r.total), count: r.count,
        labour: round2(r.labour), qty: round2(r.qty), last: r.last || null
    })).sort((a, b) => b.total - a.total);
}

/**
 * Regular buyers who stopped coming: bought in at least 3 of the 3 calendar
 * months around this month last year and have no bill in the last
 * `stoppedComingDays` days.
 * @param {Rec} src {wholesaleSales, retailSales}
 * @param {Date} now
 * @param {typeof INSIGHTS_DEFAULTS} [cfg]
 * @returns {Array<{key: string, name: string, last: ?number}>}
 */
export function stoppedComing(src, now = new Date(), cfg = INSIGHTS_DEFAULTS) {
    return stoppedComingCheck(src, now, cfg).list;
}

/**
 * I4 with honesty about missing data. Last year's three months come from the
 * loaded bills when they are loaded, else from that month's snapshot
 * customer list (its top customers); a month with neither makes the answer
 * unknown (`known: false`), so the page never claims "every regular came".
 * @param {Rec} src {wholesaleSales, retailSales}
 * @param {Date} now
 * @param {typeof INSIGHTS_DEFAULTS} [cfg]
 * @param {{loadedFrom?: number, snapshotCustomers?: Object<string, ?Array<{key: string, name: string}>>}} [ctx]
 *   loadedFrom: start of the loaded bills (0 = all); snapshotCustomers: 'YYYY-MM' → customers
 * @returns {{list: Array<{key: string, name: string, last: ?number}>, known: boolean}}
 */
export function stoppedComingCheck(src, now = new Date(), cfg = INSIGHTS_DEFAULTS, { loadedFrom = 0, snapshotCustomers = {} } = {}) {
    const y = now.getFullYear() - 1;
    const m = now.getMonth();
    const lyMonths = [-1, 0, 1].map(k => new Date(y, m + k, 1));
    const months = lyMonths.map(d => `${d.getFullYear()}-${d.getMonth()}`);
    const cutoff = now.getTime() - cfg.stoppedComingDays * DAY_MS;
    if (loadedFrom > cutoff) return { list: [], known: false };
    /** @type {Map<string, Rec>} */
    const seen = new Map();
    const rowOf = (/** @type {string} */ key) => seen.get(key) || { key, spellings: new Map(), months: new Set(), last: 0 };
    /** @type {Bill[]} */ (activityBills([...(src.retailSales || []), ...(src.wholesaleSales || [])])).forEach(b => {
        const raw = partyNameSpelling(b.customerName);
        const key = partyNameKey(raw);
        if (!key) return;
        const t = billTime(b);
        if (t === null) return;
        const r = rowOf(key);
        const d = new Date(t);
        r.months.add(`${d.getFullYear()}-${d.getMonth()}`);
        r.last = Math.max(r.last, t);
        const sp = r.spellings.get(raw) || { count: 0, last: 0 };
        sp.count++;
        sp.last = Math.max(sp.last, t);
        r.spellings.set(raw, sp);
        seen.set(key, r);
    });
    for (let i = 0; i < lyMonths.length; i++) {
        if (lyMonths[i].getTime() >= loadedFrom) continue;
        const pad = String(lyMonths[i].getMonth() + 1).padStart(2, '0');
        const list = snapshotCustomers[`${lyMonths[i].getFullYear()}-${pad}`];
        if (!Array.isArray(list)) return { list: [], known: false };
        list.forEach((/** @type {Rec} */ p) => {
            const key = partyNameKey(p.key || p.name || '');
            if (!key) return;
            const r = rowOf(key);
            r.months.add(months[i]);
            if (!r.spellings.size && p.name) r.spellings.set(p.name, { count: 1, last: 0 });
            seen.set(key, r);
        });
    }
    const list = [...seen.values()]
        .filter(r => months.every(k => r.months.has(k)) && r.last < cutoff)
        .map(r => ({ key: r.key, name: pickPartyName(r.spellings), last: r.last || null }))
        .sort((a, b) => (b.last || 0) - (a.last || 0));
    return { list, known: true };
}

/**
 * I10: parties with OVERDUE bills (OD-08: open BILL-DUE on a bill more than 30 days old,
 * Outstanding's aging) and the Σ due on those bills only; oldest known age in days.
 * @param {?Array<Rec>|undefined} bills purchases or sales
 * @param {Date} now
 * @returns {{parties: number, total: number, oldestDays: number}}
 */
export function overdueParties(bills, now = new Date()) {
    const late = buildAging(bills || [], { today: now }).parties.filter(p => p.overdue > 0);
    let total = 0;
    let oldest = 0;
    late.forEach(p => {
        total += p.overdue;
        p.bills.forEach(b => { if (b.days !== null) oldest = Math.max(oldest, b.days); });
    });
    return { parties: late.length, total: round2(total), oldestDays: oldest };
}

// ------------------------------------------------------------------ Seasons (I5, I9)

/**
 * I5 window: the last `months` whole calendar months before `now`'s month (the running,
 * part month is left out, so it never counts as a full month).
 * @param {Date|number} now
 * @param {number} [months=24]
 * @returns {{first: string, last: string, years: string[]}} 'YYYY-MM' keys, both included; years to read
 */
export function seasonWindow(now, months = 24) {
    const d = new Date(now);
    const key = (/** @type {Date} */ x) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}`;
    const first = new Date(d.getFullYear(), d.getMonth() - months, 1);
    const last = new Date(d.getFullYear(), d.getMonth() - 1, 1);
    const years = [];
    for (let y = first.getFullYear(); y <= last.getFullYear(); y++) years.push(String(y));
    return { first: key(first), last: key(last), years };
}

/**
 * I5 input: kg sold (retail + wholesale) per item and 'YYYY-MM' from rateStats
 * year docs (RT4 months), only the months inside `span` when one is given. With a span,
 * every month from the item's first month in rateStats (any line, also before the span)
 * to the span's end is present, 0 when nothing sold (M4: a month with no sale counts).
 * @param {?Array<?{itemId?: string, months?: Rec}>|undefined} docs
 * @param {?{first: string, last: string}} [span] seasonWindow()
 * @returns {Map<string, Object<string, number>>}
 */
export function soldKgByMonth(docs, span = null) {
    /** @type {Map<string, Object<string, number>>} */
    const out = new Map();
    /** @type {Map<string, string>} */
    const firstSeen = new Map();
    (docs || []).forEach(d => {
        const itemId = d?.itemId;
        if (!d || !itemId) return;
        /** @type {Object<string, number>} */
        const m = out.get(itemId) || {};
        Object.entries(d.months || {}).forEach((/** @type {[string, *]} */ [k, b]) => {
            const key = String(k).replace(/^m/, '');
            if (!/^\d{4}-\d{2}$/.test(key)) return;
            const seen = firstSeen.get(itemId);
            if (!seen || key < seen) firstSeen.set(itemId, key);
            if (span && (key < span.first || key > span.last)) return;
            m[key] = (m[key] || 0) + (Number(b?.retail?.kg) || 0) + (Number(b?.wholesale?.kg) || 0);
        });
        out.set(itemId, m);
    });
    if (span) {
        const { first, last } = span;
        out.forEach((m, itemId) => {
            const from = firstSeen.get(itemId) || last;
            for (let key = from > first ? from : first, i = 0; key <= last && i < 600; i++) {
                if (!(key in m)) m[key] = 0;
                const y = Number(key.slice(0, 4)); const mo = Number(key.slice(5, 7));
                key = mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`;
            }
        });
    }
    return out;
}

/**
 * I5: an item's kg sold over all the months given (orders the season calendar).
 * @param {Object<string, number>} kgByMonth 'YYYY-MM' → kg
 * @returns {number}
 */
export function seasonKgTotal(kgByMonth) {
    return Object.values(kgByMonth || {}).reduce((a, b) => a + b, 0);
}

/**
 * I5: season index per item and calendar month (0–11): kg sold in that month
 * ÷ the item's average monthly kg, over the months given. Needs ≥ 12 months.
 * @param {Object<string, number>} kgByMonth 'YYYY-MM' → kg sold (one item)
 * @returns {?Array<?number>} 12 values (null where no data), null when < 12 months
 */
export function seasonIndex(kgByMonth) {
    const entries = Object.entries(kgByMonth || {}).filter(([k, v]) => /^\d{4}-\d{2}$/.test(k) && Number.isFinite(v));
    if (entries.length < 12) return null;
    const avg = entries.reduce((a, [, v]) => a + v, 0) / entries.length;
    if (!(avg > 0)) return null;
    const by = Array.from({ length: 12 }, () => /** @type {number[]} */ ([]));
    entries.forEach(([k, v]) => by[Number(k.slice(5, 7)) - 1].push(v));
    return by.map(list => (list.length ? round2(list.reduce((a, b) => a + b, 0) / list.length / avg) : null));
}

/**
 * I9: items to stock up: a busy month (season index ≥ busy) within the next
 * `weeksAhead` weeks while the stock covers fewer weeks than that.
 * @param {?Array<{itemKey: string, item?: string, itemHi?: string, index: ?Array<?number>, qty: number, weeklyKg: number}>|undefined} rows
 * @param {Date} now
 * @param {{weeksAhead?: number}} [opts]
 * @param {typeof INSIGHTS_DEFAULTS} [cfg]
 */
export function stockUpItems(rows, now = new Date(), { weeksAhead = 8 } = {}, cfg = INSIGHTS_DEFAULTS) {
    /** @type {Array<Rec>} */
    const out = [];
    (rows || []).forEach(r => {
        if (!r.index) return;
        for (let k = 1; k <= Math.ceil(weeksAhead / 4.345); k++) {
            const mDate = new Date(now.getFullYear(), now.getMonth() + k, 1);
            const idx = r.index[mDate.getMonth()];
            if (idx !== null && idx >= cfg.seasonBusy) {
                const weeksToBusy = Math.max(0, Math.round((mDate.getTime() - now.getTime()) / (7 * DAY_MS)));
                if (weeksToBusy > weeksAhead) break;
                const cover = r.weeklyKg > 0 ? round2(Math.max(0, r.qty) / r.weeklyKg) : null;
                if (cover !== null && cover < weeksToBusy + 4) {
                    out.push({ ...r, busyMonth: mDate.getMonth(), weeksToBusy, coverWeeks: cover });
                }
                break;
            }
        }
    });
    return out.sort((a, b) => a.coverWeeks - b.coverWeeks);
}

/**
 * I9 weekly kg: the window it is read from, the last `weeksBack` weeks up to
 * `now`, starting later when the loaded bills start later.
 * @param {Date|number} now
 * @param {number} [loadedFrom=-Infinity] first loaded bill time (ms); -Infinity = all loaded
 * @param {{weeksBack?: number}} [opts]
 * @returns {?{from: number, to: number, weeks: number}} null under 2 weeks of bills
 */
export function weeklyKgWindow(now, loadedFrom = -Infinity, { weeksBack = 8 } = {}) {
    const end = Number(now);
    const from = Math.max(end - weeksBack * 7 * DAY_MS, loadedFrom);
    const weeks = (end - from) / (7 * DAY_MS);
    if (!(weeks >= 2)) return null;
    return { from, to: end + 1, weeks };
}

/**
 * I9: kg sold per week per item key.
 * @param {Array<{itemKey: string, qty: number}>} itemRows itemSummary() of the window
 * @param {number} weeks weeklyKgWindow().weeks
 * @returns {Map<string, number>}
 */
export function weeklyKgByItem(itemRows, weeks) {
    return new Map((itemRows || []).map(r => [r.itemKey, r.qty / weeks]));
}

// ------------------------------------------------------------------ Shares and checks (I2, I12, AC10, AC11)

/**
 * A figure rounded for display to `digits` decimals (profit per ₹100 and season
 * index to 1, kg to 0).
 * @param {number} value
 * @param {number} [digits=0]
 * @returns {number}
 */
export function roundTo(value, digits = 0) {
    const f = 10 ** digits;
    return Math.round(value * f) / f;
}

/**
 * Whole-number % of `part` in `total` (I2 retail / wholesale split, bar widths);
 * 0 when the total is 0.
 * @param {number} part
 * @param {number} total
 * @returns {number}
 */
export function sharePct(part, total) {
    return total ? Math.round((part / total) * 100) : 0;
}

/**
 * I12: share of the top `n` named parties (Insights › Parties takeaway).
 * @param {Array<{key: string, total: number}>} rows partySummary(), biggest first
 * @param {number} [n=5]
 * @returns {{total: number, top: number, pct: ?number}} pct null when the total is not above 0
 */
export function topShare(rows, n = 5) {
    const list = rows || [];
    const total = list.reduce((a, p) => a + p.total, 0);
    const top = list.filter(p => p.key).slice(0, n).reduce((a, p) => a + p.total, 0);
    return { total, top, pct: total > 0 ? Math.round((top / total) * 100) : null };
}

/**
 * AC10 / AC11: rows add up to a total (within `tolerance` rupees).
 * @param {Array<Rec>} rows
 * @param {string} field
 * @param {number} total
 * @param {number} [tolerance=1]
 * @returns {boolean}
 */
export function addsUp(rows, field, total, tolerance = 1) {
    return Math.abs((rows || []).reduce((a, x) => a + x[field], 0) - total) <= tolerance;
}

// ------------------------------------------------------------------ Item and party pages (I13, I14)

/**
 * I13: kg sold over itemSummary rows (Insights › Items headline).
 * @param {?Array<{qty: number}>|undefined} rows
 * @returns {number}
 */
export function itemsKg(rows) {
    return round2((rows || []).reduce((a, r) => a + num(r.qty), 0));
}

/**
 * I13: profit over itemSummary rows (Insights › Items headline with Retail or Wholesale chosen).
 * @param {?Array<{profit: ?number}>|undefined} rows
 * @returns {?number} null when any row's profit is not known
 */
export function itemsProfit(rows) {
    const list = rows || [];
    if (list.some(r => r.profit === null || r.profit === undefined)) return null;
    return round2(list.reduce((a, r) => a + num(r.profit), 0));
}

/**
 * I13: ₹ per kg = amount ÷ kg, to paise (sales ÷ kg is the average sale rate; profit ÷ kg the margin per kg).
 * @param {?number|undefined} amount
 * @param {?number|undefined} kg
 * @returns {?number} null without kg or with an unknown amount
 */
export function perKg(amount, kg) {
    if (amount === null || amount === undefined || !Number.isFinite(Number(amount)) || !(num(kg) > 0)) return null;
    return round2(num(amount) / num(kg));
}

/**
 * Rows grouped by party key (PARTY rule), most-used spelling as the name.
 * @param {Array<Rec>} rows detail rows with `party`, `qty`, `amount`
 * @returns {Array<{key: string, name: string, kg: number, amount: number}>} biggest ₹ first
 */
function byParty(rows) {
    /** @type {Map<string, Rec>} */
    const out = new Map();
    rows.forEach(r => {
        const raw = partyNameSpelling(r.party);
        const key = partyNameKey(raw);
        const x = out.get(key) || { key, spellings: new Map(), kg: 0, amount: 0 };
        const sp = x.spellings.get(raw) || { count: 0, last: 0 };
        sp.count++;
        sp.last = Math.max(sp.last, num(r.t));
        x.spellings.set(raw, sp);
        x.kg += num(r.qty);
        x.amount += num(r.amount);
        out.set(key, x);
    });
    return [...out.values()].map(x => ({ key: x.key, name: pickPartyName(x.spellings), kg: round2(x.kg), amount: round2(x.amount) }))
        .sort((a, b) => b.amount - a.amount);
}

/**
 * I13: one item's buyers (kind 'sales': its sale lines) or suppliers (kind 'purchases': its purchase
 * lines, at line value before the labour share) in a detailed summary's period, per party: kg and ₹.
 * @param {Rec} summary moneySummary(..., {detail: true})
 * @param {string} itemKey
 * @param {'sales'|'purchases'} kind
 * @returns {Array<{key: string, name: string, kg: number, amount: number}>} biggest ₹ first
 */
export function itemParties(summary, itemKey, kind) {
    const d = summary?.detail;
    const rows = kind === 'purchases' ? d?.stock?.purchases : d?.sales;
    return byParty((rows || []).filter((/** @type {Rec} */ r) => r.itemKey && r.itemKey === itemKey));
}

/**
 * I14: what one party bought from us (kind 'sales') or sold to us ('purchases') in a detailed summary's
 * period, per item: kg and ₹ (purchases at line value, before the labour share).
 * @param {Rec} summary moneySummary(..., {detail: true})
 * @param {string} partyKey partyNameKey of the party ('' = walk-in / unnamed)
 * @param {'sales'|'purchases'} kind
 * @returns {Array<{itemKey: string, item: string, itemHi: string, kg: number, amount: number}>} biggest ₹ first
 */
export function partyItems(summary, partyKey, kind) {
    const d = summary?.detail;
    const rows = kind === 'purchases' ? d?.stock?.purchases : d?.sales;
    /** @type {Map<string, Rec>} */
    const out = new Map();
    (rows || []).forEach((/** @type {Rec} */ r) => {
        if (!r.itemKey || partyNameKey(partyNameSpelling(r.party)) !== partyKey) return;
        const x = out.get(r.itemKey) || { itemKey: r.itemKey, item: r.item || '', itemHi: r.itemHi || '', kg: 0, amount: 0 };
        x.kg += num(r.qty);
        x.amount += num(r.amount);
        out.set(r.itemKey, x);
    });
    return /** @type {ReturnType<typeof partyItems>} */ ([...out.values()].map(x => ({ ...x, kg: round2(x.kg), amount: round2(x.amount) })).sort((a, b) => b.amount - a.amount));
}

/**
 * I14: profit per customer in a detailed summary's period: their sale lines (and bill adjustments) − the
 * cost of goods sold on their bills. Adds up to the period's profit on goods (M3).
 * @param {Rec} summary moneySummary(..., {detail: true})
 * @returns {?Map<string, number>} party key → ₹; null when the cost of goods is not known
 */
export function partyProfit(summary) {
    const d = summary?.detail;
    if (!d || !d.stock) return null;
    /** @type {Map<string, number>} */
    const out = new Map();
    const add = (/** @type {?Array<Rec>|undefined} */ rows, /** @type {number} */ sign) => (rows || []).forEach(r => {
        const key = partyNameKey(partyNameSpelling(r.party));
        out.set(key, (out.get(key) || 0) + sign * num(r.amount));
    });
    add(d.sales, 1);
    // Labour collected on retail sales (M28) is not profit on goods
    add(d.labourCollected, -1);
    add(d.stock.cogs, -1);
    out.forEach((v, k) => out.set(k, round2(v)));
    return out;
}

/**
 * I14: what each party owes now (BILL-DUE on the loaded bills of one kind, Dues' party rule).
 * @param {?Array<Rec>|undefined} bills receivables (retail + wholesale) or payables (purchases)
 * @returns {Map<string, number>} party key → ₹ due
 */
export function partyDues(bills) {
    return new Map(buildAging(bills || []).parties.map(p => [p.key, p.total]));
}

/**
 * I14: average whole days from a bill to the payment that cleared it, over the party's loaded bills that
 * were left with a due at the sale and are now cleared by later payments (a write-off does not count).
 * @param {?Array<Rec>|undefined} bills one kind (receivables or payables)
 * @param {string} partyKey
 * @returns {?{days: number, bills: number}} null when no such bill is loaded
 */
export function averageDaysToPay(bills, partyKey) {
    const mine = /** @type {Bill[]} */ (activityBills(bills || [])).filter(b => partyNameKey(partyNameSpelling(b.customerName ?? b.supplierName)) === partyKey);
    if (!mine.length) return null;
    const events = dueEvents({ bills: { retail: mine }, from: -Infinity, to: Infinity });
    /** @type {Map<string, {at: number, paid: number, writeOff: number}>} */
    const last = new Map();
    events.forEach(e => {
        if (!e.billId) return;
        const x = last.get(e.billId) || { at: -Infinity, paid: 0, writeOff: 0 };
        x.at = Math.max(x.at, e.at);
        x.paid += e.cash + e.online;
        x.writeOff += e.writeOff;
        last.set(e.billId, x);
    });
    let sum = 0;
    let n = 0;
    mine.forEach(b => {
        const x = last.get(String(b.id));
        const t = billTime(b);
        if (!x || t === null || x.writeOff > 0 || !(x.paid > 0) || outstandingDue(b) > 0.005) return;
        sum += Math.max(0, Math.round((x.at - t) / DAY_MS));
        n++;
    });
    return n ? { days: Math.round(sum / n), bills: n } : null;
}

/**
 * I5: the busy calendar months of an item (season index ≥ `busy`), busiest first, at most `max`.
 * @param {?Array<?number>|undefined} index seasonIndex()
 * @param {number} busy INSIGHTS_DEFAULTS.seasonBusy
 * @param {number} [max=3]
 * @returns {number[]} months 0–11, in calendar order
 */
export function busyMonths(index, busy, max = 3) {
    if (!index) return [];
    return index.map((v, m) => ({ v, m })).filter(x => x.v !== null && x.v >= busy)
        .sort((a, b) => /** @type {number} */ (b.v) - /** @type {number} */ (a.v)).slice(0, max).map(x => x.m).sort((a, b) => a - b);
}

// ------------------------------------------------------------------ Money › Cash by day (M14)

/**
 * M14 per local day (Money › Cash chart): money in − money out of each day, to paise.
 * @param {?Rec|undefined} detail moneySummary(…, {detail: true}).detail
 * @param {string[]} dayKeys local 'YYYY-MM-DD' days, in chart order
 * @returns {number[]} one value per key
 */
export function netMoneyByDay(detail, dayKeys) {
    /** @type {Object<string, number>} */
    const days = {};
    /** @type {(rows: ?Array<Rec>|undefined, sign: number) => void} */
    const add = (rows, sign) => (rows || []).forEach(x => {
        if (!Number.isFinite(x.t)) return;
        const k = toLocalISODate(new Date(x.t));
        days[k] = (days[k] || 0) + sign * (Number(x.amount) || 0);
    });
    const d = detail || {};
    add(d.receivedAtSale, 1); add(d.dueReceived, 1); add(d.paidAtPurchase, -1); add(d.duePaid, -1);
    add(d.business, -1); add(d.personal, -1); add(d.dueAddedIn, 1); add(d.dueAddedOut, -1);
    return (dayKeys || []).map(k => round2(days[k] || 0));
}

/**
 * M12 / M13 per day, cash and online (Money's "Money in and out by day", D-050): money in = received at the sale + dues
 * received; money out = paid at the purchase + dues paid + business and personal expenses (staff pay is an expense);
 * withdrawals are not in it. Each day's four figures add up to M12 / M13's cash and online, and in − out to netMoneyByDay.
 * @param {?Rec|undefined} detail moneySummary(…, { detail: true }).detail
 * @param {Array<string>} dayKeys local 'YYYY-MM-DD'
 * @returns {Array<{inCash: number, inOnline: number, outCash: number, outOnline: number}>}
 */
export function moneyInOutByDay(detail, dayKeys) {
    /** @type {Object<string, {inCash: number, inOnline: number, outCash: number, outOnline: number}>} */
    const days = {};
    /** @type {(rows: ?Array<Rec>|undefined, side: 'in'|'out') => void} */
    const add = (rows, side) => (rows || []).forEach(x => {
        if (!Number.isFinite(x.t)) return;
        const k = toLocalISODate(new Date(x.t));
        const d = days[k] || (days[k] = { inCash: 0, inOnline: 0, outCash: 0, outOnline: 0 });
        const cash = Number(x.cash) || 0;
        const online = Number(x.online) || 0;
        if (side === 'in') { d.inCash += cash; d.inOnline += online; } else { d.outCash += cash; d.outOnline += online; }
    });
    const d = detail || {};
    add(d.receivedAtSale, 'in'); add(d.dueReceived, 'in');
    add(d.paidAtPurchase, 'out'); add(d.duePaid, 'out'); add(d.business, 'out'); add(d.personal, 'out');
    add(d.dueAddedIn, 'in'); add(d.dueAddedOut, 'out');
    return (dayKeys || []).map(k => {
        const x = days[k];
        return { inCash: round2(x?.inCash || 0), inOnline: round2(x?.inOnline || 0), outCash: round2(x?.outCash || 0), outOnline: round2(x?.outOnline || 0) };
    });
}

/**
 * M1 and M16 per day (Money's "Sales & purchases" chart zoomed into days, D-050): sale lines and purchase bill totals
 * by their local day; the days add up to M1 and M16.
 * @param {?Rec|undefined} detail moneySummary(…, { detail: true }).detail
 * @param {Array<string>} dayKeys
 * @returns {Array<{sales: number, purchases: number}>}
 */
export function salesPurchasesByDay(detail, dayKeys) {
    /** @type {(rows: ?Array<Rec>|undefined) => Object<string, number>} */
    const byDay = (rows) => {
        /** @type {Object<string, number>} */
        const out = {};
        (rows || []).forEach(x => {
            if (!Number.isFinite(x.t)) return;
            const k = toLocalISODate(new Date(x.t));
            out[k] = (out[k] || 0) + (Number(x.amount) || 0);
        });
        return out;
    };
    const sales = byDay(detail?.sales);
    const purchases = byDay(detail?.purchases);
    return (dayKeys || []).map(k => ({ sales: round2(sales[k] || 0), purchases: round2(purchases[k] || 0) }));
}

/**
 * CMP-DELTA (D-050): a figure against the period it is compared with, for "▲ ₹42,000 (+15%) vs Nov": the ₹ difference,
 * its direction, and the % only when it means something (the earlier figure above ₹0 and this one not below). null when
 * the earlier figure is not known (CMP-EMPTY: an empty period is null too), so nothing is shown.
 * @param {?number|undefined} now
 * @param {?number|undefined} then
 * @returns {?{diff: number, dir: 'up'|'down'|'same', pct: ?number}}
 */
export function compareDelta(now, then) {
    if (typeof now !== 'number' || !Number.isFinite(now) || typeof then !== 'number' || !Number.isFinite(then)) return null;
    const diff = round2(now - then);
    const dir = Math.abs(diff) < 0.5 ? 'same' : diff > 0 ? 'up' : 'down';
    const pct = then > 0 && now >= 0 ? Math.round((diff / then) * 100) : null;
    return { diff, dir, pct };
}

// ------------------------------------------------------------------ Worth (M15)

/**
 * M15 net worth = the chosen terms − payables (#39 default: stock + receivable
 * + other accounts + drawer cash − payable). Each due counted once.
 * @param {{stock: ?number, receivable: number, payable: number, accounts: ?number, drawer: ?number}} t
 *   accounts null = the shared accounts (#74) are not loaded yet; drawer null = not known
 *   (drawerTerm: loading, not loaded, or no count in 30 days), left out
 * @param {typeof INSIGHTS_DEFAULTS} [cfg]
 * @returns {?number} null when the stock value or the accounts aren't known
 */
export function netWorth(t, cfg = INSIGHTS_DEFAULTS) {
    const terms = cfg.netWorthTerms;
    if (terms.includes('stock') && (t.stock === null || t.stock === undefined)) return null;
    if (terms.includes('accounts') && t.accounts === null) return null;
    let v = -num(t.payable);
    if (terms.includes('stock')) v += num(t.stock);
    if (terms.includes('receivable')) v += num(t.receivable);
    if (terms.includes('accounts')) v += num(t.accounts);
    if (terms.includes('drawer')) v += num(t.drawer);
    return round2(v);
}

/** M15 / C9: how old the last count may be to count in net worth (days). */
export const DRAWER_MAX_AGE_DAYS = 30;

/**
 * M15 drawer term (C9): the last counted cash of the sessions, when it is known. Not known (amount
 * null, left out of net worth): the sessions are still loading, could not be loaded, or no session
 * of the last DRAWER_MAX_AGE_DAYS days was counted. While today's session is open, the term is
 * today's expected drawer instead (C7, as Today › Cash shows it; state 'open', `date` the last count's day or null).
 * @param {?Array<Rec>} sessions the loaded cash sessions (any days)
 * @param {'loading'|'error'|'ready'} load
 * @param {Date} [now]
 * @param {?number} [openExpected] C7 of today's open session; null / undefined when no session is open
 * @returns {{state: 'counted'|'open'|'loading'|'error'|'old', amount: ?number, date: ?string}}
 */
export function drawerTerm(sessions, load, now = new Date(), openExpected = null) {
    const oldest = toLocalISODate(new Date(now.getFullYear(), now.getMonth(), now.getDate() - DRAWER_MAX_AGE_DAYS));
    const last = load === 'ready' ? lastCountedSession((sessions || []).filter(s => s && String(s.date) >= oldest)) : null;
    if (typeof openExpected === 'number' && Number.isFinite(openExpected)) {
        return { state: 'open', amount: round2(openExpected), date: last ? String(last.date) : null };
    }
    if (load === 'loading' || load === 'error') return { state: load, amount: null, date: null };
    if (!last) return { state: 'old', amount: null, date: null };
    return { state: 'counted', amount: round2(num(last.closingBalance)), date: String(last.date) };
}

/**
 * M15 "other accounts" term: owner-entered assets minus liabilities.
 * @param {Array<{balance: *, type?: string}>} accounts
 * @returns {number}
 */
export function accountsTotal(accounts) {
    return round2((accounts || []).reduce((a, x) => a + (x.type === 'liability' ? -1 : 1) * (Number(x.balance) || 0), 0));
}

/** Most accounts the shared list keeps (firestore.rules: settings/accounts). */
export const MAX_WORTH_ACCOUNTS = 30;
const ACCOUNT_NAME_MAX = 40;
const ACCOUNT_BALANCE_MAX = 1e10;

/**
 * The shared id of an account (#74): a hash of its name (case and spaces ignored),
 * so saving a name again on any phone replaces that account.
 * @param {string} name
 * @returns {string} "a" + 8 hex digits (safe as a Firestore field name)
 */
export function accountId(name) {
    const key = String(name ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
    let h = 0x811c9dc5;
    for (let i = 0; i < key.length; i += 1) {
        h ^= key.charCodeAt(i);
        h = Math.imul(h, 0x01000193) >>> 0;
    }
    return `a${h.toString(16).padStart(8, '0')}`;
}

/**
 * ACC-ASOF: a balance's "as of" day, 'YYYY-MM-DD' (a real local date), else null.
 * @param {*} value
 * @returns {?string}
 */
export function accountAsOf(value) {
    return typeof value === 'string' && parseLocalDate(value) ? value.trim() : null;
}

/**
 * One account as stored in settings/accounts (#74), or null when the input is not
 * valid: a name (1–40 characters) and a balance of 0 or more, kept in whole rupees.
 * `asOf` (ACC-ASOF, F1): the day the balance was true; kept only when it is a real date
 * and not after `today`. A bank book (BANK-4, `book`: an asset with a day) also keeps `at` (when the
 * balance was saved, only on that day; BANK-1) and its "adjust balance" entries `adj` ({d, b, t?}, the last
 * MAX_BANK_ADJUSTMENTS); `upi` marks the one book online money goes to (BANK-UPI). `have` (D-104): a plain "have" amount
 * (bank, savings, gold; an asset, not a book), not a person's entry.
 * @param {{name?: *, balance?: *, type?: string, asOf?: *, book?: boolean, at?: *, adj?: *, upi?: boolean, have?: boolean}} [input]
 * @param {string} [today] 'YYYY-MM-DD'
 * @returns {?{id: string, entry: {name: string, balance: number, type: 'asset'|'liability', asOf?: string, book?: true, at?: number, adj?: Array<Rec>, upi?: true, have?: true}}}
 */
export function accountEntry({ name, balance, type, asOf, book, at, adj, upi, have } = {}, today = toLocalISODate(new Date())) {
    const n = String(name ?? '').trim().replace(/\s+/g, ' ');
    const b = Math.round(Number(balance)) + 0; // + 0: no -0 (a decimal in Firestore)
    if (!n || n.length > ACCOUNT_NAME_MAX || balance === '' || balance === null || !Number.isFinite(b) || b < 0 || b > ACCOUNT_BALANCE_MAX) return null;
    /** @type {{name: string, balance: number, type: 'asset'|'liability', asOf?: string, book?: true, at?: number, adj?: Array<Rec>, upi?: true, have?: true}} */
    const entry = { name: n, balance: b, type: type === 'liability' ? 'liability' : 'asset' };
    const day = accountAsOf(asOf);
    if (day && day <= today) entry.asOf = day;
    if (book && entry.asOf && entry.type === 'asset') {
        entry.book = true;
        // BANK-UPI (D-073): the one book that online money goes to
        if (upi) entry.upi = true;
        if (typeof at === 'number' && Number.isFinite(at) && toLocalISODate(new Date(at)) === entry.asOf) entry.at = Math.round(at);
        const list = bookAdjustments(adj).slice(-MAX_BANK_ADJUSTMENTS).map(a => (a.at === null ? { d: a.day, b: a.balance } : { d: a.day, b: a.balance, t: a.at }));
        if (list.length) entry.adj = list;
    } else if (have && entry.type === 'asset') entry.have = true;
    return { id: accountId(n), entry };
}

/**
 * The shared accounts map as a list for the screen and accountsTotal, sorted by
 * name; balances in whole rupees (#74), unreadable entries dropped; `asOf` null when not known. An entry that is not a
 * bank book (ACC-LINES, D-103) adds `total` (signed), `opening` (signed), `openingDay`, `lineCount` and `person`; with
 * lines its `balance` / `type` are the total's size and sign, and `asOf` is its last change's day (`accountLastDay`).
 * @param {?Object<string, {name: *, balance: *, type?: string, asOf?: *, book?: *, at?: *, adj?: *, upi?: *, lines?: *, have?: *}>} map
 * @returns {Array<{id: string, name: string, balance: number, type: string, asOf: ?string, total?: number, opening?: number, openingDay?: ?string, lineCount?: number, person?: boolean}>}
 */
export function accountsList(map) {
    if (!map || typeof map !== 'object') return [];
    return Object.entries(map)
        // ACC-LINES: lines saved offline onto an entry another phone removed meanwhile stay, with no name (`orphan`), to merge
        .filter(([, a]) => a && typeof a === 'object' && (String(a.name ?? '').trim() || (a.book !== true && Array.isArray(a.lines) && a.lines.length)))
        .map(([id, a]) => {
            const book = a.book === true && a.type !== 'liability' && accountAsOf(a.asOf);
            const base = {
                id, name: String(a.name ?? '').trim(), balance: Math.round(Number(a.balance) || 0),
                type: a.type === 'liability' ? 'liability' : 'asset', asOf: accountAsOf(a.asOf)
            };
            if (book) return { ...base, book: true, at: typeof a.at === 'number' ? a.at : null, adj: Array.isArray(a.adj) ? a.adj : [], ...(a.upi === true ? { upi: true } : {}) };
            // ACC-LINES (D-103): the opening (balance, type, asOf as stored) plus the lines; balance / type are the result
            const lines = accountLines(a.lines);
            const total = accountBalance(a);
            return {
                ...base, ...(lines.length ? { balance: Math.abs(total), type: total < 0 ? 'liability' : 'asset' } : {}), ...(a.have === true ? { have: true } : {}),
                total, opening: accountOpening(a), openingDay: base.asOf, asOf: accountLastDay(a), lineCount: lines.length, person: isPersonAccount(a),
                ...(base.name ? {} : { orphan: true })
            };
        })
        .sort((x, y) => x.name.localeCompare(y.name) || x.id.localeCompare(y.id));
}

/** ACC-ASOF: a balance older than this many days gets the "update it" nudge (F1). */
export const ACCOUNT_OLD_DAYS = 7;

/**
 * ACC-ASOF: whole days from the balance's day to `now`'s day (0 = today), null when not known.
 * @param {?string} asOf
 * @param {Date} [now]
 * @returns {?number}
 */
export function accountAgeDays(asOf, now = new Date()) {
    const d = parseLocalDate(asOf);
    if (!d) return null;
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    return Math.round((today.getTime() - d.getTime()) / DAY_MS);
}

/**
 * ACC-ASOF: the accounts whose balance is older than ACCOUNT_OLD_DAYS, or has no date (saved before F1).
 * @param {Array<{asOf?: ?string}>} list accountsList()
 * @param {Date} [now]
 * @returns {Array<Rec>}
 */
export function oldAccounts(list, now = new Date()) {
    return (list || []).filter(a => {
        const age = accountAgeDays(a.asOf ?? null, now);
        return age === null || age > ACCOUNT_OLD_DAYS;
    });
}

/**
 * The accounts saved on this phone before #74 (localStorage), as a shared map for
 * the owner's one-tap move. Names are cut to 40 characters; names that differ only
 * in case or spacing become one account with their total (a negative balance meant
 * the other side); accounts that can't be moved (no name, unreadable or too large
 * balance, more than 30) are returned in `skipped`, to stay on the phone.
 * @param {Array<{name: *, balance: *, type?: string}>} list
 * @returns {{map: Object<string, {name: string, balance: number, type: string}>, skipped: Array<Rec>}}
 */
export function accountsFromPhone(list) {
    /** @type {Map<string, {name: string, total: number, items: Array<Rec>}>} */
    const groups = new Map();
    /** @type {Array<Rec>} */
    const skipped = [];
    (Array.isArray(list) ? list : []).forEach(a => {
        const name = String(a?.name ?? '').trim().replace(/\s+/g, ' ').slice(0, ACCOUNT_NAME_MAX).trim();
        const b = Number(a?.balance);
        if (!name || a?.balance === '' || a?.balance === null || !Number.isFinite(b)) { if (a) skipped.push(a); return; }
        const id = accountId(name);
        const g = groups.get(id) || { name, total: 0, items: [] };
        g.total += (a.type === 'liability' ? -1 : 1) * b;
        g.items.push(a);
        groups.set(id, g);
    });
    /** @type {Object<string, {name: string, balance: number, type: string}>} */
    const map = {};
    groups.forEach((g, id) => {
        const total = Math.round(g.total);
        const e = accountEntry({ name: g.name, balance: Math.abs(total), type: total < 0 ? 'liability' : 'asset' });
        if (e && Object.keys(map).length < MAX_WORTH_ACCOUNTS) map[id] = e.entry;
        else skipped.push(...g.items);
    });
    return { map, skipped };
}

// ------------------------------------------------------------------ Bank book (BANK-1…BANK-4, F1)

/** Most "adjust balance" entries one bank book keeps (firestore.rules: settings/accounts). */
export const MAX_BANK_ADJUSTMENTS = 24;

/**
 * BANK-1: the instant a balance entered for `day` is true. Saved on that very day (`at` on it):
 * the moment it was saved; an earlier day: that day's close (its last millisecond).
 * @param {?string} day 'YYYY-MM-DD'
 * @param {?number} [at] when it was saved (ms)
 * @returns {?number} ms; movements strictly after it count
 */
export function bookBoundary(day, at = null) {
    const d = parseLocalDate(day);
    if (!d) return null;
    const next = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
    return typeof at === 'number' && Number.isFinite(at) && at >= d.getTime() && at < next ? at : next - 1;
}

/**
 * When an expense or withdrawal happened (BANK-2): its save time when that falls on its day, else the
 * day's start (local midnight), also when its `date` carries a clock time: a back-dated entry (M3, D-076)
 * comes before an opening or balance adjustment saved on that day, and counts after one of an earlier day.
 * @param {?Rec|undefined} rec {date, timestamp}
 * @returns {?number}
 */
export function enteredTime(rec) {
    const day = recordTime(rec?.date);
    const ts = typeof rec?.timestamp === 'number' && Number.isFinite(rec.timestamp) ? rec.timestamp : null;
    if (day === null) return ts;
    if (ts !== null && toLocalISODate(new Date(ts)) === toLocalISODate(new Date(day))) return ts;
    const d = new Date(day);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/**
 * BANK-2: online money in and out after `after` (ms), up to `now`: + the online part of sales at the
 * bill (BILL-AT-SAVE) and of dues received (DUE-PAY); − the online part of purchases at the bill, of dues
 * paid and of expenses (EXP-MODE online: business, personal, salary, recurring bills), and every owner
 * withdrawal (owner decision 8 Dec 2026: withdrawals come from the bank). Cash never counts.
 * @param {Rec} src {wholesaleSales, retailSales, purchases, expenses, withdrawals, sessions}
 * @param {number} after
 * @param {number} [now]
 * @returns {Array<Rec>} rows {key, t, kind, amount (signed), billId?, billType?, billNo?, party?, note?}, oldest first
 */
export function bankMovements(src, after, now = Date.now()) {
    /** @type {Array<Rec>} */
    const rows = [];
    const from = after + 1;
    const to = now + 1;
    const fromBill = (/** @type {Rec} */ b, /** @type {string} */ type, /** @type {number} */ sign) => {
        const online = round2(saleTimePayment(b).online);
        const t = billTime(b);
        if (online > 0 && t !== null) {
            rows.push({ key: `b:${type}:${b.id}`, t, kind: type === 'purchase' ? 'purchase' : 'sale', amount: sign * online,
                billId: b.id ?? null, billType: type, billNo: String(b.billNumber || b.billNo || ''), party: String(b.customerName || b.supplierName || b.partyName || '').trim() });
        }
    };
    billsInRange(src.wholesaleSales || [], from, to).forEach(b => fromBill(b, 'wholesale', 1));
    billsInRange(src.retailSales || [], from, to).forEach(b => fromBill(b, 'retail', 1));
    billsInRange(src.purchases || [], from, to).forEach(b => fromBill(b, 'purchase', -1));
    dueEvents({
        bills: { retail: src.retailSales || [], wholesale: src.wholesaleSales || [], purchase: src.purchases || [] },
        sessions: src.sessions || [], from, to
    }).forEach(e => {
        const online = round2(num(e.online));
        if (!online || !Number.isFinite(e.at)) return;
        rows.push({ key: `d:${e.id}`, t: e.at, kind: e.direction === 'paid' ? 'duePaid' : 'dueReceived',
            amount: (e.direction === 'paid' ? -1 : 1) * online, billId: e.billId ?? null, billNo: String(e.billNo || ''), party: String(e.party || '').trim() });
    });
    // DUE-ADD-MONEY (D-107): a due added on Dues with Online: out for an advance given, in for money taken
    addedDueRows({ retail: src.retailSales || [], wholesale: src.wholesaleSales || [], purchase: src.purchases || [] }, from, to).forEach(r => {
        if (r.mode !== 'online' || !r.amount) return;
        rows.push({ key: `a:${r.billType}:${r.id}`, t: r.at, kind: 'dueAdded', amount: (r.dir === 'theyOwe' ? -1 : 1) * r.amount,
            billId: r.id, billType: r.billType, billNo: '', party: r.party, note: r.note });
    });
    activeExpenses(src.expenses).forEach((e, i) => {
        if (!isOnlineExpense(e)) return;
        const t = enteredTime(e);
        const amount = round2(num(e.amount));
        if (t === null || t < from || t >= to || !amount) return;
        rows.push({ key: `e:${e.id ?? i}`, t, kind: isPersonalExpense(e) ? 'personal' : 'expense', amount: -amount,
            party: String(e.personName || '').trim(), note: String(e.type || '').trim() });
    });
    (src.withdrawals || []).forEach((/** @type {Rec} */ w, /** @type {number} */ i) => {
        const t = enteredTime(w);
        const amount = round2(num(w?.amount));
        if (t === null || t < from || t >= to || !amount) return;
        rows.push({ key: `w:${w.id ?? i}`, t, kind: 'withdrawal', amount: -amount, party: String(w.person || '').trim(), note: String(w.purpose || '').trim() });
    });
    return rows.sort((a, b) => a.t - b.t || String(a.key).localeCompare(String(b.key)));
}

/**
 * BANK-3: the "adjust balance" entries of a bank book as stored ({d, b, t?}), readable ones only,
 * in boundary order.
 * @param {*} adj
 * @returns {Array<{day: string, balance: number, at: ?number, boundary: number}>}
 */
export function bookAdjustments(adj) {
    return (Array.isArray(adj) ? adj : [])
        .map(x => ({ day: accountAsOf(x?.d), balance: Math.round(Number(x?.b)), at: typeof x?.t === 'number' ? x.t : null }))
        .filter(x => x.day && Number.isFinite(x.balance))
        .map(x => ({ day: /** @type {string} */ (x.day), balance: x.balance, at: x.at, boundary: /** @type {number} */ (bookBoundary(x.day, x.at)) }))
        .sort((a, b) => a.boundary - b.boundary);
}

/**
 * BANK-3: one "adjust balance" entry from the form: a whole-rupee balance (may be below 0) on a day not after
 * `today` and after the book's opening instant; saved on that very day it carries the save time (BANK-1).
 * @param {{asOf?: ?string, at?: ?number}} account
 * @param {*} balance
 * @param {string} day 'YYYY-MM-DD'
 * @param {{today: string, now: number}} when
 * @returns {{adj?: {d: string, b: number, t?: number}, error?: 'invalid'|'before'}}
 */
export function bookAdjustment(account, balance, day, { today, now }) {
    const b = Math.round(Number(balance)) + 0; // + 0: no -0
    if (balance === '' || balance === null || balance === undefined || !Number.isFinite(b) || Math.abs(b) > ACCOUNT_BALANCE_MAX
        || !accountAsOf(day) || day > today) return { error: 'invalid' };
    const at = day === today ? now : null;
    const opening = bookBoundary(account?.asOf ?? null, account?.at ?? null);
    if (opening === null || /** @type {number} */ (bookBoundary(day, at)) <= opening) return { error: 'before' };
    return { adj: at === null ? { d: day, b } : { d: day, b, t: at } };
}

/**
 * BANK-UPI (D-073): the one bank book that online money (BANK-2) goes to, so nothing counts twice: the book
 * marked `upi`, else the first one opened (the book that has carried it so far; then by name). The other books keep their opening and "adjust balance"
 * entries only. `choose` asks the owner to pick one: more than one book and not exactly one marked.
 * @param {?Array<{id: string, name?: string, asOf?: ?string, at?: ?number, book?: boolean, upi?: boolean}>} list accountsList()
 * @returns {{id: ?string, books: number, choose: boolean}}
 */
export function upiBook(list) {
    const books = (list || []).filter(a => a?.book);
    const marked = books.filter(a => a.upi);
    const opened = (/** @type {Rec} */ a) => bookBoundary(a.asOf ?? null, a.at ?? null) ?? Infinity;
    const first = books.slice().sort((a, b) => opened(a) - opened(b) || String(a.name).localeCompare(String(b.name)))[0];
    return { id: (marked[0] || first)?.id ?? null, books: books.length, choose: books.length > 1 && marked.length !== 1 };
}

/**
 * BANK-4: a bank book's running balance = the opening balance (its `balance` on `asOf`, BANK-1) + online
 * money in − online money out since then (BANK-2); an "adjust balance" entry sets the balance at its
 * own instant, and later money moves from there. Each row carries the balance after it.
 * @param {{balance: *, asOf?: ?string, at?: ?number, adj?: *}} account
 * @param {Rec} src as bankMovements
 * @param {number} [now]
 * @param {{online?: boolean}} [opts] online: false for a book that is not the UPI one (BANK-UPI): opening and adjustments only
 * @returns {?{balance: number, from: number, opening: {day: string, balance: number},
 *   rows: Array<Rec>}} null without a readable opening day
 */
export function bankBook(account, src, now = Date.now(), { online = true } = {}) {
    const from = bookBoundary(account?.asOf ?? null, account?.at ?? null);
    if (from === null) return null;
    const opening = Math.round(Number(account.balance) || 0);
    const adjustments = bookAdjustments(account.adj).filter(a => a.boundary > from && a.boundary <= now);
    /** @type {Array<Rec>} */
    const rows = [];
    let balance = opening;
    let next = 0;
    const adjustTo = (/** @type {Rec} */ a) => {
        rows.push({ key: `adj:${a.day}:${a.boundary}`, t: a.boundary, kind: 'adjust', amount: round2(a.balance - balance), balance: a.balance, day: a.day });
        balance = a.balance;
    };
    (online ? bankMovements(src, from, now) : []).forEach(m => {
        while (next < adjustments.length && adjustments[next].boundary < m.t) adjustTo(adjustments[next++]);
        balance = round2(balance + m.amount);
        rows.push({ ...m, balance });
    });
    while (next < adjustments.length) adjustTo(adjustments[next++]);
    return { balance: round2(balance), from, opening: { day: /** @type {string} */ (account.asOf), balance: opening }, rows };
}

// ------------------------------------------------------------------ Drivers (I6)

/**
 * I6: the row with the largest absolute change between two keyed lists.
 * @param {Array<{key: string}>} now rows
 * @param {Array<{key: string}>} then rows
 * @param {(r: Rec) => number} value
 * @returns {?{key: string, row: Object, diff: number}}
 */
export function biggestChange(now, then, value) {
    const a = new Map((now || []).map(r => [r.key, r]));
    const b = new Map((then || []).map(r => [r.key, r]));
    /** @type {?{key: string, row: Rec, diff: number}} */
    let best = null;
    new Set([...a.keys(), ...b.keys()]).forEach(k => {
        if (!k) return;
        const diff = (a.has(k) ? value(/** @type {Rec} */ (a.get(k))) : 0) - (b.has(k) ? value(/** @type {Rec} */ (b.get(k))) : 0);
        if (!best || Math.abs(diff) > Math.abs(best.diff)) best = { key: k, row: /** @type {Rec} */ (a.get(k) || b.get(k)), diff: round2(diff) };
    });
    return best && /** @type {{diff: number}} */ (best).diff !== 0 ? best : null;
}
