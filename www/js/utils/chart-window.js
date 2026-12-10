// @ts-check
/**
 * @fileoverview Time-axis charts (Rate trends D-043, Money D-050): the range chips' windows, zoom and pan inside the
 * data, date ticks, a round value axis, and day bars grouped into weeks for long windows. Pure: no DOM, no reads.
 * Chart rule (docs/design-system.md, Charts): bars for amounts per period, a line for a balance over time.
 * @module utils/chart-window
 */

import { addMonths, istDayKey, istDayStartMs, istMonthKey, istMonthStartMs, istWeekStart, monthLabel } from './rate-trends.js';
import { addLocalDays, localDayKeys, parseLocalDate } from './dates.js';

export const DAY_MS = 86400000;
export const RANGE_CHIPS = ['1m', '3m', '6m', '1y', 'all'];
/** @type {Object<string, number>} */
const CHIP_MONTHS = { '1m': 1, '3m': 3, '6m': 6, '1y': 12 };
/** Day bars become week bars when the window is longer than this many days. */
export const BAR_DAYS_MAX = 90;
/** A period is drawn as day (or week) bars up to about three years. */
export const DAY_BARS_MAX_DAYS = 1100;

const round2 = (/** @type {*} */ n) => Math.round((Number(n) || 0) * 100) / 100;
/**
 * The same IST day `n` calendar months earlier or later (the day clamped to the month's length).
 * @param {number} ms
 * @param {number} n
 * @returns {number} start of that IST day
 */
export function shiftMonthsMs(ms, n) {
    const day = istDayKey(ms);
    const month = /** @type {string} */ (addMonths(day.slice(0, 7), n));
    const last = istDayKey(istMonthStartMs(/** @type {string} */ (addMonths(month, 1))) - DAY_MS);
    const d = Math.min(Number(day.slice(8, 10)), Number(last.slice(8, 10)));
    return istDayStartMs(`${month}-${String(d).padStart(2, '0')}`);
}

/**
 * The time window of a range chip, ending with today (IST). 'all' starts at `firstMs`.
 * @param {string} chip
 * @param {number} now
 * @param {?number} [firstMs] first day with data
 * @returns {{from: number, to: number}}
 */
export function chipWindow(chip, now, firstMs = null) {
    const to = istDayStartMs(istDayKey(now)) + DAY_MS;
    const months = CHIP_MONTHS[chip];
    let from = months ? shiftMonthsMs(to - DAY_MS, -months) + DAY_MS : Number(firstMs);
    if (!Number.isFinite(from) || from >= to - DAY_MS) from = to - 30 * DAY_MS;
    return { from, to };
}

/**
 * Points that overlap the window (range filter).
 * @template {{start: number, end: number}} P
 * @param {Array<P>} points
 * @param {{from: number, to: number}} win
 * @returns {Array<P>}
 */
export function inWindow(points, win) {
    return (points || []).filter(p => p.end > win.from && p.start < win.to);
}

/**
 * Keeps a window inside the data and at least `minSpan` long.
 * @param {{from: number, to: number}} win
 * @param {{min: number, max: number}} bounds
 * @param {number} [minSpan]
 * @returns {{from: number, to: number}}
 */
export function clampWindow(win, bounds, minSpan = 7 * DAY_MS) {
    const full = bounds.max - bounds.min;
    let span = Math.max(Math.min(win.to - win.from, full), Math.min(minSpan, full));
    let from = Math.max(bounds.min, Math.min(win.from, bounds.max - span));
    if (!Number.isFinite(from)) from = win.from;
    if (!Number.isFinite(span)) span = win.to - win.from;
    return { from, to: from + span };
}

/**
 * Zoom by `factor` (< 1 in, > 1 out) around the instant `at`.
 * @param {{from: number, to: number}} win
 * @param {number} factor
 * @param {number} at
 * @param {{min: number, max: number}} bounds
 * @returns {{from: number, to: number}}
 */
export function zoomWindow(win, factor, at, bounds) {
    const f = Math.min(Math.max(factor, 0.05), 20);
    return clampWindow({ from: at - (at - win.from) * f, to: at + (win.to - at) * f }, bounds);
}

/**
 * Pan by `dt` ms (negative = earlier).
 * @param {{from: number, to: number}} win
 * @param {number} dt
 * @param {{min: number, max: number}} bounds
 * @returns {{from: number, to: number}}
 */
export function panWindow(win, dt, bounds) {
    return clampWindow({ from: win.from + dt, to: win.to + dt }, bounds);
}

/**
 * Date ticks that fit `width` px (about one per 64 px): days, weeks, months or years as the zoom needs.
 * @param {number} from
 * @param {number} to
 * @param {number} width
 * @param {string} [lang]
 * @param {{months?: boolean}} [opts] months: month ticks at the least (under month bars)
 * @returns {Array<{t: number, label: string}>}
 */
export function timeTicks(from, to, width, lang = 'en', { months: monthsOnly = false } = {}) {
    const fit = Math.max(2, Math.floor(width / 48));
    const days = (to - from) / DAY_MS;
    const dayLabel = (/** @type {string} */ d) => `${Number(d.slice(8, 10))} ${monthLabel(d.slice(0, 7), lang, false)}`;
    /** @type {Array<{t: number, label: string}>} */
    const out = [];
    const dayStep = monthsOnly ? undefined : [1, 2, 7, 14].find(s => days / s <= fit);
    if (dayStep) {
        let t = istDayStartMs(istDayKey(from));
        if (dayStep >= 7) t = istDayStartMs(istWeekStart(t));
        for (; t <= to; t += dayStep * DAY_MS) if (t >= from) out.push({ t, label: dayLabel(istDayKey(t)) });
        return out;
    }
    const months = (to - from) / (30.44 * DAY_MS);
    const step = [1, 2, 3, 6, 12, 24].find(s => months / s <= fit) || 48;
    let m = istMonthKey(from);
    m = /** @type {string} */ (addMonths(m, (step - (Number(m.slice(5, 7)) - 1) % step) % step));
    for (; istMonthStartMs(m) <= to; m = /** @type {string} */ (addMonths(m, step))) {
        const t = istMonthStartMs(m);
        if (t < from) continue;
        const name = monthLabel(m, lang, false);
        // The year only where it changes (the first tick and every January): "Nov", "Dec", "Jan 27"
        const withYear = !out.length || m.endsWith('-01');
        out.push({ t, label: step >= 12 ? m.slice(0, 4) : (withYear ? `${name} ${m.slice(2, 4)}` : name) });
    }
    return out;
}

/**
 * A round axis around [lo, hi] with about `n` steps: the axis ends on a step, so the top label is never cut.
 * @param {number} lo
 * @param {number} hi
 * @param {number} [n]
 * @returns {{lo: number, hi: number, ticks: Array<number>, decimals: number}} decimals: what the labels need to differ
 */
export function niceScale(lo, hi, n = 4) {
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) return { lo: 0, hi: 1, ticks: [0, 1], decimals: 0 };
    if (!(hi > lo)) hi = lo + Math.max(1, Math.abs(lo) * 0.1);
    const raw = (hi - lo) / n;
    const mag = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= raw - 1e-12) || raw;
    const a = Math.floor(lo / step + 1e-9) * step;
    const b = Math.ceil(hi / step - 1e-9) * step;
    const ticks = [];
    for (let v = a; v <= b + step / 2; v += step) ticks.push(round2(v));
    const decimals = Number.isInteger(round2(step)) ? 0 : (Number.isInteger(round2(step * 10)) ? 1 : 2);
    return { lo: round2(a), hi: round2(b), ticks, decimals };
}

// ---------- bars and lines of money (Money's charts) ----------

/**
 * Week bars (Monday to Sunday) from day bars: each series' week total, null when none of its days has a figure.
 * @param {Array<{key: string, start: number, end: number, values: Object<string, ?number>}>} days
 * @returns {Array<{key: string, start: number, end: number, values: Object<string, ?number>, gran: 'week'}>}
 */
export function weekBars(days) {
    /** @type {Map<string, {key: string, start: number, end: number, values: Object<string, ?number>, gran: 'week'}>} */
    const weeks = new Map();
    (days || []).forEach(d => {
        const key = istWeekStart(d.start);
        let w = weeks.get(key);
        if (!w) {
            const start = istDayStartMs(key);
            w = { key, start, end: start + 7 * DAY_MS, values: {}, gran: 'week' };
            weeks.set(key, w);
        }
        const wk = /** @type {{values: Object<string, ?number>}} */ (w);
        Object.entries(d.values || {}).forEach(([id, v]) => {
            if (!(id in wk.values)) wk.values[id] = null;
            if (v !== null && v !== undefined && Number.isFinite(v)) wk.values[id] = round2((wk.values[id] || 0) + v);
        });
    });
    return [...weeks.values()].sort((a, b) => a.start - b.start);
}

/**
 * The bars a window shows: day bars up to BAR_DAYS_MAX days, week bars beyond (month bars stay months).
 * @template {{key: string, start: number, end: number, values: Object<string, ?number>, gran?: string}} P
 * @param {Array<P>} points
 * @param {{from: number, to: number}} win
 * @returns {Array<{key: string, start: number, end: number, values: Object<string, ?number>, gran?: string}>}
 */
export function barsInWindow(points, win) {
    const daily = (points || []).length > 0 && points.every(p => p.gran === 'day');
    /** @type {Array<{key: string, start: number, end: number, values: Object<string, ?number>, gran?: string}>} */
    const list = daily && win.to - win.from > BAR_DAYS_MAX * DAY_MS ? weekBars(points) : points;
    return inWindow(list || [], win);
}

/**
 * Range chips that fit the data: the ones shorter than its span, then 'all'.
 * @param {Array<string>} chips
 * @param {number} span ms from the first point to the end
 * @returns {Array<string>}
 */
export function chipsWithin(chips, span) {
    return chips.filter(c => c === 'all' || (CHIP_MONTHS[c] && CHIP_MONTHS[c] * 30.44 * DAY_MS < span));
}

/**
 * The value axis of a money chart: always takes in 0, so bars grow from it and a fall shows below it.
 * @param {Array<?number>} values
 * @param {{zero?: boolean}} [opts] zero: false lets a line of balances float (net worth)
 * @returns {{lo: number, hi: number, ticks: Array<number>, decimals: number}}
 */
export function moneyScale(values, { zero = true } = {}) {
    const known = /** @type {Array<number>} */ ((values || []).filter(v => v !== null && v !== undefined && Number.isFinite(v)));
    if (!known.length) return niceScale(0, 1);
    let lo = Math.min(...known);
    let hi = Math.max(...known);
    if (zero) { lo = Math.min(0, lo); hi = Math.max(0, hi); } else {
        const pad = Math.max((hi - lo) * 0.1, Math.abs(hi) * 0.02, 1);
        lo -= pad;
        hi += pad;
    }
    return niceScale(lo, hi, 4);
}

/**
 * Day bars of a period [from, to): one bar a local day with its figures per series (e.g. M14 per day: netMoneyByDay);
 * none for an open-ended period or one longer than DAY_BARS_MAX_DAYS.
 * @param {number} from
 * @param {number} to
 * @param {(keys: Array<string>) => Array<Object<string, ?number>>} valuesOf each day's figures by series, in key order
 * @returns {Array<{key: string, start: number, end: number, values: Object<string, ?number>, gran: 'day'}>}
 */
export function dayBars(from, to, valuesOf) {
    if (!Number.isFinite(from) || !Number.isFinite(to) || to - from > DAY_BARS_MAX_DAYS * DAY_MS) return [];
    const keys = localDayKeys(from, to);
    const values = valuesOf(keys);
    return keys.map((k, i) => {
        const d = /** @type {Date} */ (parseLocalDate(k));
        return { key: k, start: d.getTime(), end: /** @type {Date} */ (addLocalDays(d, 1)).getTime(), values: values[i] || {}, gran: 'day' };
    });
}

/**
 * The total of a stacked bar's figures (the tooltip's Total), to the paise.
 * @param {Array<number>} values
 * @returns {number}
 */
export function stackTotal(values) {
    return round2((values || []).reduce((a, v) => a + (Number.isFinite(v) ? v : 0), 0));
}

/**
 * Where a stacked bar reaches above and below ₹0: [sum of the figures above, sum of those below].
 * @param {Array<?number>} values
 * @returns {[number, number]}
 */
export function stackEnds(values) {
    const vs = (values || []).filter(v => v !== null && v !== undefined && Number.isFinite(v));
    return [stackTotal(/** @type {Array<number>} */ (vs).filter(v => v > 0)), stackTotal(/** @type {Array<number>} */ (vs).filter(v => v < 0))];
}

/**
 * Days as ms, for a chart's shortest zoom.
 * @param {number} n
 * @returns {number}
 */
export function daysMs(n) {
    return n * DAY_MS;
}

/**
 * A chart's day points are drawn instead of its months when the window lies inside them and is no longer than
 * BAR_DAYS_MAX days (zoomed into the period).
 * @param {Array<{start: number, end: number}>} fine
 * @param {{from: number, to: number}} win
 * @returns {boolean}
 */
export function fineFits(fine, win) {
    return !!fine && fine.length > 0 && win.to - win.from <= BAR_DAYS_MAX * DAY_MS
        && win.from >= fine[0].start - DAY_MS && win.to <= fine[fine.length - 1].end + DAY_MS;
}
