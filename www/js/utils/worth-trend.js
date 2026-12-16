// @ts-check
/**
 * @fileoverview Net worth over time, worked out (D-121, docs/calculations.md M15-EST, M15-WHY, M15-SPAN): the months
 * before net worth was saved estimated backwards, and what changed it each month (start + profit − personal −
 * withdrawals ± Other money (took, gave) ± other changes = end). Pure: from the points of `worthSeries`, figures
 * already loaded (month snapshots, loaded months) and the Other money entries; never stored.
 * @module utils/worth-trend
 */

import { monthBounds, monthKeyOf, monthKeysBetween } from './month-snapshots.js';
import { accountLines } from './other-money.js';
import { parseLocalDate } from './dates.js';

const isNum = (/** @type {*} */ v) => typeof v === 'number' && Number.isFinite(v);
const whole = (/** @type {number} */ v) => Math.round(v) + 0;

/**
 * M15-WHY "Other money (took, gave)": what the Took / Gave lines of Other money dated in [from, to) did to the Other money
 * entries, as net worth counts them (ACC-LINES: Took + the person owes the business more, Gave −). The cash that went
 * with them (drawer, bank) is in Other changes, so when it was counted the two cancel. Update amount (`set`), openings
 * and lines moved by Merge (`open`) are in Other changes too. Bank books have no lines.
 * @param {?Object<string, *>|undefined} accounts settings/accounts entries (id → entry)
 * @param {number} from
 * @param {number} to
 * @returns {number} whole rupees
 */
export function otherMoneyFlows(accounts, from, to) {
    let sum = 0;
    Object.values(accounts || {}).forEach(a => {
        if (!a || typeof a !== 'object' || a.book) return;
        accountLines(a.lines).forEach(l => {
            if (l.kind === 'set' || l.kind === 'open') return;
            const at = parseLocalDate(l.day)?.getTime();
            if (isNum(at) && /** @type {number} */ (at) >= from && /** @type {number} */ (at) < to) sum += l.amount;
        });
    });
    return whole(sum);
}

/**
 * The months What changed it can reach, oldest first: from `firstMonth` (the first snapshot loaded) to this one.
 * @param {string} firstMonth 'YYYY-MM'
 * @param {number} now
 * @returns {string[]}
 */
export function trendMonthKeys(firstMonth, now) {
    return monthKeysBetween(monthBounds(firstMonth).from, now + 1);
}

/**
 * @typedef {{value: number, at: number, est: boolean}} WorthPoint
 * @typedef {{profit: number, personal: number, withdrawals: number, flows: number}} WorthParts
 * @typedef {{key: string, current: boolean, start: WorthPoint, end: WorthPoint, parts: ?WorthParts, other: number, change: number, est: boolean}} WorthMonth
 * @typedef {(key: string, from: number, to: number) => ?{M6?: *, M8?: *, M9?: *}|undefined} FiguresFor
 */

/**
 * Parts in whole rupees: Profit (M6), Personal expenses (M8), Withdrawals (M9) and Other money (took, gave); null when
 * one of M6, M8, M9 is not known.
 * @param {?{M6?: *, M8?: *, M9?: *}|undefined} f
 * @param {number} flows
 * @returns {?WorthParts}
 */
function partsOf(f, flows) {
    if (!f || !isNum(f.M6) || !isNum(f.M8) || !isNum(f.M9)) return null;
    return { profit: whole(/** @type {number} */ (f.M6)), personal: whole(/** @type {number} */ (f.M8)), withdrawals: whole(/** @type {number} */ (f.M9)), flows: whole(flows) };
}

/**
 * M15-EST: what the business kept, profit − personal − withdrawals (M10, whole rupees): the part of a change an estimate
 * takes away. Other money's took / gave move money inside net worth (the cash goes the other way), so they are not.
 * @param {?WorthParts} p
 * @returns {number}
 */
export function keptOf(p) {
    return p ? p.profit - p.personal - p.withdrawals : 0;
}

/**
 * M15-WHY: what the lines explain, start to end: profit − personal − withdrawals ± Other money (took, gave).
 * @param {?WorthParts} p
 * @returns {number}
 */
export function partsTotal(p) {
    return p ? keptOf(p) + p.flows : 0;
}

/**
 * M15-EST and M15-WHY, newest first. Each month runs from its start to its end, and its lines are worked out for
 * exactly that time ([start, end), `figuresFor`):
 * - end: the last real point in the month (worthSeries; the current month's is the one now), else the estimated start
 *   of the next month;
 * - start: the last real point of the month before; with none, estimated (M15-EST): W(start) = W(end) − (profit −
 *   personal − withdrawals) of [1st of the month, end) (M10, whole rupees), true at the 1st, 00:00;
 * - Other changes = end − start − the lines (so start + lines + other = end exactly, in whole rupees).
 * Going back stops at the first month whose figures are not known, at a month that is over with nothing in it (before
 * the shop's records), or at the first month loaded.
 * @param {{points: Array<{start: number, value: number}>, figuresFor: FiguresFor, accounts?: ?Object<string, *>, now: number,
 *   firstMonth: string}} input points: worthSeries() (real ones only)
 * @returns {WorthMonth[]}
 */
export function worthMonths({ points, figuresFor, accounts = null, now, firstMonth }) {
    const keys = trendMonthKeys(firstMonth, now);
    /** @type {Map<string, WorthPoint>} */
    const lastIn = new Map();
    (points || []).forEach(p => {
        if (!isNum(p?.start) || !isNum(p?.value)) return;
        const k = monthKeyOf(p.start);
        const had = lastIn.get(k);
        if (!had || p.start >= had.at) lastIn.set(k, { value: whole(p.value), at: p.start, est: false });
    });
    const current = monthKeyOf(now);
    const partsFor = (/** @type {string} */ k, /** @type {number} */ from, /** @type {number} */ to) => partsOf(figuresFor(k, from, to), otherMoneyFlows(accounts, from, to));
    /** @type {WorthMonth[]} */
    const out = [];
    /** @type {?WorthPoint} */
    let carried = null;
    for (let i = keys.length - 1; i >= 0; i -= 1) {
        const k = keys[i];
        const b = monthBounds(k);
        /** @type {?WorthPoint} */
        const end = lastIn.get(k) || carried;
        carried = null;
        const before = i > 0 ? lastIn.get(keys[i - 1]) : undefined;
        if (!end) continue;
        /** @type {?WorthPoint} */
        let start = before || null;
        const parts = partsFor(k, start ? start.at : b.from, end.at);
        if (!start) {
            // Nothing in a month that is over: before the shop's records, nothing to work back
            const empty = parts && !parts.profit && !parts.personal && !parts.withdrawals && !parts.flows && b.to <= now;
            if (!parts || empty) continue;
            start = { value: end.value - keptOf(parts), at: b.from, est: true };
            carried = start;
        }
        out.push({ key: k, current: k === current, start, end, parts, other: end.value - start.value - partsTotal(parts), change: end.value - start.value, est: start.est || end.est });
    }
    return out;
}

/**
 * M15-SPAN: the breakdown between two months, from the start of the earlier to the end of the later (either order): the
 * months between added up (a line not known in one month, or a month missing, is not known for the span), Other changes
 * balancing it.
 * @param {WorthMonth[]} months worthMonths()
 * @param {string} fromKey
 * @param {string} toKey
 * @returns {?{from: string, to: string, start: WorthPoint, end: WorthPoint, parts: ?WorthParts, other: number, change: number, est: boolean, months: number}}
 */
export function worthSpan(months, fromKey, toKey) {
    const [a, b] = [fromKey, toKey].sort();
    const inside = (months || []).filter(m => m.key >= a && m.key <= b).sort((x, y) => x.key.localeCompare(y.key));
    if (!inside.length || inside[0].key !== a || inside[inside.length - 1].key !== b) return null;
    const first = inside[0];
    const last = inside[inside.length - 1];
    const all = monthKeysBetween(monthBounds(a).from, monthBounds(b).to).length === inside.length;
    /** @type {?WorthParts} */
    const parts = all && inside.every(m => m.parts) ? inside.reduce((s, m) => {
        const p = /** @type {WorthParts} */ (m.parts);
        return { profit: s.profit + p.profit, personal: s.personal + p.personal, withdrawals: s.withdrawals + p.withdrawals, flows: s.flows + p.flows };
    }, { profit: 0, personal: 0, withdrawals: 0, flows: 0 }) : null;
    return {
        from: a, to: b, start: first.start, end: last.end, parts,
        other: last.end.value - first.start.value - partsTotal(parts), change: last.end.value - first.start.value, est: inside.some(m => m.est), months: inside.length
    };
}

/**
 * The line chart's points (M15-TREND, M15-EST): the real ones (series `worth`) and the estimated month starts before
 * the first real one (series `est`, drawn dashed), oldest first. The first real point also carries the estimate's value so the dashed part
 * reaches it (`join`: not a point of its own for the tooltip).
 * @param {Array<{key: string, start: number, end: number, value: number}>} real worthSeries()
 * @param {WorthMonth[]} months worthMonths()
 * @returns {{points: Array<Object>, estimated: boolean}}
 */
export function worthLinePoints(real, months) {
    const firstReal = (real || [])[0];
    // Only the months before the first real point: a month between two real points stays on the solid line
    const ests = (months || []).filter(m => m.start.est && (!firstReal || m.start.at < firstReal.start)).map(m => ({
        key: `e:${m.key}`, start: m.start.at, end: m.start.at, est: true, values: { est: m.start.value }
    }));
    /** @type {Array<{key: string, start: number, end: number, values: Object<string, number>, join?: string[]}>} */
    const pts = (real || []).map(p => ({ key: p.key, start: p.start, end: p.end, values: { worth: p.value } }));
    if (ests.length && firstReal) {
        pts[0] = { ...pts[0], values: { worth: firstReal.value, est: firstReal.value }, join: ['est'] };
    }
    return { points: [...ests, ...pts].sort((x, y) => x.start - y.start), estimated: ests.length > 0 };
}

/**
 * The bars of What changed it (M15-WHY): a month each, oldest first, stacked by part (each with its sign: personal
 * expenses and withdrawals below ₹0); their total is the month's change, end − start.
 * @param {WorthMonth[]} months worthMonths()
 * @returns {Array<{key: string, start: number, end: number, gran: 'month', est: boolean, values: Object<string, ?number>}>}
 */
export function worthWhyBars(months) {
    return [...(months || [])].sort((a, b) => a.key.localeCompare(b.key)).map(m => {
        const b = monthBounds(m.key);
        const p = m.parts;
        return {
            key: m.key, start: b.from, end: b.to, gran: /** @type {'month'} */ ('month'), est: m.est,
            values: {
                profit: p ? p.profit : null, personal: p ? -p.personal + 0 : null, withdrawals: p ? -p.withdrawals + 0 : null,
                flows: p ? p.flows : null, other: m.other
            }
        };
    });
}
