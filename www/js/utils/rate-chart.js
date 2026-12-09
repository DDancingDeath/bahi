// @ts-check
/**
 * @fileoverview Rate trends chart (#65, D-043): actual rates from bills (kg-weighted, per day / week / month) and the
 * set rate from Items & rates on one time axis, the range chips, zoom and pan, the tooltip text and the insight
 * callouts (margin, discount leak, stale rate, season). Pure: no DOM, no reads.
 * @module utils/rate-chart
 */

import {
    RATE_KINDS, addMonths, createCatalogueResolver, istDayKey, istDayStartMs, istMonthKey, istMonthStartMs, istWeekStart,
    lineKg, lineRate, monthLabel
} from './rate-trends.js';
import { dailyRates, rateAt } from './item-rate-series.js';
import { eventTime } from './stock-replay.js';
import { countsInFigures, formatRupees, isOpeningRecord } from './money.js';

export const DAY_MS = 86400000;
export const RANGE_CHIPS = ['1m', '3m', '6m', '1y', 'all'];
/** @type {Object<string, number>} */
const CHIP_MONTHS = { '1m': 1, '3m': 3, '6m': 6, '1y': 12 };
const SELL_KINDS = ['retail', 'wholesale'];

/** Thresholds of the callouts (D-043). */
export const INSIGHT_RULES = {
    /** Fewer bills than this in the period: no callout. */
    minBills: 3,
    /** Retail and wholesale margins shown apart when they differ by at least this (₹/kg). */
    splitMarginGap: 2,
    /** A sale counts as below your rate when it is at least this much under the lowest set rate (₹/kg). */
    leakMinGap: 0.1,
    /** A discount leak smaller than this (₹) is not shown. */
    leakMinRupees: 100,
    /** Stale rate: buying moved by at least this % … */
    stalePct: 3,
    /** … and at least this ₹/kg since the sell rate was last changed. */
    staleMinRupees: 1,
    /** Days before the last change the "before" buy rate is taken from. */
    staleBeforeDays: 28,
    /** Days since the last change before a stale rate is called. */
    staleMinDays: 7,
    /** Months of purchase history before a season tip. */
    seasonMinMonths: 12,
    /** The cheapest months must be at least this % below the year's average. */
    seasonMinPct: 3
};

const round1 = (/** @type {*} */ n) => Math.round((Number(n) || 0) * 10) / 10;
const round2 = (/** @type {*} */ n) => Math.round((Number(n) || 0) * 100) / 100;
const num = (/** @type {*} */ v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

// ---------- time axis ----------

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
 * Default range chip: 6 months on a phone, a year on a computer.
 * @param {boolean} desktop
 * @returns {string}
 */
export function defaultChip(desktop) {
    return desktop ? '1y' : '6m';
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
 * Days while the window is short and some of its bills are on the phone, weeks up to three years, months beyond.
 * @param {{from: number, to: number}} win
 * @param {?number} dailyFrom first instant the loaded bills cover (0 = all; null = none)
 * @returns {'day'|'week'|'month'}
 */
export function pickGranularity(win, dailyFrom) {
    const span = win.to - win.from;
    if (span <= 95 * DAY_MS && dailyFrom !== null && dailyFrom !== undefined && win.to > dailyFrom) return 'day';
    return span <= 3 * 366 * DAY_MS ? 'week' : 'month';
}

/**
 * Day points where the phone has the bills, the week points before that (a short range that starts before the loaded
 * bills, or before a carried history's cutoff, still shows every period once).
 * @template {{start: number, end: number}} P
 * @param {Array<P>} dayPts
 * @param {Array<P>} weekPts
 * @param {?number} dailyFrom
 * @returns {Array<P>}
 */
export function mixedPoints(dayPts, weekPts, dailyFrom) {
    if (!(Number(dailyFrom) > 0)) return dayPts || [];
    const weeks = (weekPts || []).filter(p => p.start < /** @type {number} */ (dailyFrom));
    const daysFrom = weeks.length ? Math.max(.../** @type {Array<number>} */ (weeks.map(p => p.end))) : /** @type {number} */ (dailyFrom);
    return [...weeks, ...(dayPts || []).filter(p => p.start >= daysFrom)].sort((a, b) => a.start - b.start);
}

/**
 * Start and end (ms) of a bucket key.
 * @param {string} key 'YYYY-MM-DD' (day or the Monday of a week) or 'YYYY-MM'
 * @param {'day'|'week'|'month'} gran
 * @returns {{start: number, end: number}}
 */
export function bucketSpan(key, gran) {
    if (gran === 'month') return { start: istMonthStartMs(key), end: istMonthStartMs(/** @type {string} */ (addMonths(key, 1))) };
    const start = istDayStartMs(key);
    return { start, end: start + (gran === 'week' ? 7 : 1) * DAY_MS };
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
 * @returns {Array<{t: number, label: string}>}
 */
export function timeTicks(from, to, width, lang = 'en') {
    const fit = Math.max(2, Math.floor(width / 48));
    const days = (to - from) / DAY_MS;
    const dayLabel = (/** @type {string} */ d) => `${Number(d.slice(8, 10))} ${monthLabel(d.slice(0, 7), lang, false)}`;
    /** @type {Array<{t: number, label: string}>} */
    const out = [];
    const dayStep = [1, 2, 7, 14].find(s => days / s <= fit);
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

// ---------- series ----------

/**
 * kg-weighted average rate of a section ({kg, amount}), or null when nothing was sold (a gap, never 0).
 * @param {?{kg?: *, amount?: *}|undefined} sec
 * @returns {?number}
 */
export function weightedRate(sec) {
    const kg = num(sec?.kg);
    const amount = num(sec?.amount);
    return kg > 0 && amount > 0 ? round2(amount / kg) : null;
}

const isUsable = (/** @type {*} */ bill) => bill && bill.deleted !== true && bill.isDeleted !== true && countsInFigures(bill)
    && !isOpeningRecord(bill) && Array.isArray(bill.items);

/**
 * Lines of one item on the loaded bills: { kind, at, kg, rate }, oldest first (from `fromMs` on).
 * @param {?Object<string, Array<Rec>|undefined>|undefined} sources purchase, retail, wholesale
 * @param {?Array<{id: string, name?: string, hindiName?: string}>|undefined} items
 * @param {string} itemId
 * @param {number} [fromMs]
 * @returns {Array<{kind: string, at: number, kg: number, rate: number, bill: string}>}
 */
export function itemLines(sources, items, itemId, fromMs = 0) {
    return linesByItem(sources, items, fromMs).get(itemId) || [];
}

/**
 * itemLines() for every catalogue item in one pass.
 * @param {?Object<string, Array<Rec>|undefined>|undefined} sources
 * @param {?Array<{id: string, name?: string, hindiName?: string}>|undefined} items
 * @param {number} [fromMs]
 * @returns {Map<string, Array<{kind: string, at: number, kg: number, rate: number, bill: string}>>}
 */
export function linesByItem(sources, items, fromMs = 0) {
    const resolve = createCatalogueResolver(items);
    /** @type {Map<string, Array<{kind: string, at: number, kg: number, rate: number, bill: string}>>} */
    const out = new Map();
    RATE_KINDS.forEach(kind => (sources?.[kind] || []).forEach((bill, i) => {
        if (!isUsable(bill)) return;
        const at = eventTime(bill);
        if (!Number.isFinite(at) || at === Number.MAX_SAFE_INTEGER || at < fromMs) return;
        bill.items.forEach((/** @type {?Rec} */ line) => {
            if (!line) return;
            const kg = lineKg(line);
            const rate = lineRate(line, kg);
            const id = kg > 0 && rate > 0 ? resolve(line) : null;
            if (!id) return;
            const list = out.get(id) || [];
            if (!list.length) out.set(id, list);
            list.push({ kind, at, kg, rate, bill: `${kind}:${bill.id || i}` });
        });
    }));
    out.forEach(list => list.sort((a, b) => a.at - b.at));
    return out;
}

/**
 * Day buckets ({ day, purchase|retail|wholesale: {kg, amount, bills} }) from item lines, oldest first.
 * @param {Array<{kind: string, at: number, kg: number, rate: number, bill: string}>} lines
 * @returns {Array<Rec>}
 */
export function dayBuckets(lines) {
    /** @type {Map<string, Rec>} */
    const byDay = new Map();
    /** @type {Set<string>} */
    const seen = new Set();
    (lines || []).forEach(l => {
        const day = istDayKey(l.at);
        let b = byDay.get(day);
        if (!b) {
            b = { day };
            RATE_KINDS.forEach(k => { /** @type {Rec} */ (b)[k] = { kg: 0, amount: 0, bills: 0 }; });
            byDay.set(day, b);
        }
        const s = b[l.kind];
        s.kg += l.kg;
        s.amount += l.kg * l.rate;
        const once = `${day}|${l.bill}`;
        if (!seen.has(once)) { seen.add(once); s.bills += 1; }
    });
    return [...byDay.values()].sort((a, b) => (a.day < b.day ? -1 : 1));
}

/**
 * The set rate (Items & rates) for a bucket: the average of the rates in effect at the end of each of its days from
 * the cutoff (when Bahi started recording) to now; null before the cutoff.
 * @param {?Array<{at: number, rate: ?number}>|undefined} steps
 * @param {number} start
 * @param {number} end
 * @param {number} cutoffMs
 * @param {number} now
 * @returns {?number}
 */
export function setRateFor(steps, start, end, cutoffMs, now) {
    if (!steps || !(cutoffMs > 0)) return null;
    const from = Math.max(start, cutoffMs);
    const to = Math.min(end - 1, now);
    if (!(to >= from)) return null;
    const rates = dailyRates(steps, from, to).map(d => d.rate).filter(r => r !== null);
    return rates.length ? round2(rates.reduce((s, r) => s + /** @type {number} */ (r), 0) / rates.length) : null;
}

/**
 * Margin per kg: kg-weighted actual sale rate (retail + wholesale) minus the actual purchase rate.
 * @param {?Rec|undefined} b bucket with purchase / retail / wholesale sections
 * @returns {?number}
 */
export function marginOf(b) {
    const buy = weightedRate(b?.purchase);
    const sell = weightedRate({ kg: num(b?.retail?.kg) + num(b?.wholesale?.kg), amount: num(b?.retail?.amount) + num(b?.wholesale?.amount) });
    return buy !== null && sell !== null ? round2(sell - buy) : null;
}

/**
 * Chart points of one granularity: actual and set rate per kind, kg bought and sold, margin.
 * @param {Array<Rec>} buckets week / month buckets (weekBuckets / monthBuckets) or dayBuckets
 * @param {'day'|'week'|'month'} gran
 * @param {{steps?: ?Object<string, ?Array<{at: number, rate: ?number}>>, cutoffMs?: number, now: number}} opts
 * @returns {Array<Rec>}
 */
export function chartPoints(buckets, gran, { steps = null, cutoffMs = 0, now }) {
    const keyOf = (/** @type {Rec} */ b) => b.day || b.week || b.month || b.key;
    return (buckets || []).filter(b => b && keyOf(b)).map(b => {
        const key = keyOf(b);
        const { start, end } = bucketSpan(key, gran);
        /** @type {Rec} */
        const actual = {};
        /** @type {Rec} */
        const set = {};
        /** @type {Rec} */
        const bills = {};
        RATE_KINDS.forEach(k => {
            actual[k] = weightedRate(b[k]);
            set[k] = setRateFor(steps?.[k], start, end, cutoffMs, now);
            bills[k] = num(b[k]?.bills);
        });
        return {
            key, gran, start, end, actual, set, bills,
            sections: { purchase: b.purchase || null, retail: b.retail || null, wholesale: b.wholesale || null },
            kgBought: round2(b.purchase?.kg),
            kgSold: round2(num(b.retail?.kg) + num(b.wholesale?.kg)),
            sell: weightedRate({ kg: num(b.retail?.kg) + num(b.wholesale?.kg), amount: num(b.retail?.amount) + num(b.wholesale?.amount) }),
            margin: marginOf(b)
        };
    }).sort((a, b) => a.start - b.start);
}

// ---------- tooltip text ----------

const MONTH_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * DD-Mon-YYYY of an instant (IST); Hindi month names in Hindi.
 * @param {number} ms
 * @param {string} [lang]
 * @returns {string}
 */
export function dateDMY(ms, lang = 'en') {
    const d = istDayKey(ms);
    const m = Number(d.slice(5, 7));
    const name = lang === 'hi' ? monthLabel(d.slice(0, 7), 'hi', false) : MONTH_EN[m - 1];
    return `${d.slice(8, 10)}-${name}-${d.slice(0, 4)}`;
}

/**
 * ₹/kg to one decimal: "₹26.7"; null → "—".
 * @param {?number} v
 * @returns {string}
 */
export function rateTip(v) {
    if (v === null || v === undefined || !Number.isFinite(Number(v))) return '—';
    const n = round1(v);
    return formatRupees(n, { decimals: 1, trueMinus: true });
}

/**
 * kg with Indian digit grouping, one decimal: "1,23,456.5 kg".
 * @param {?number} v
 * @returns {string}
 */
export function kgTip(v) {
    const n = round1(v);
    return `${n.toLocaleString('en-IN', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} kg`;
}

/**
 * Actual against set: "−4.6%" (true minus) / "+2.0%", or null when either is missing.
 * @param {?number} actual
 * @param {?number} set
 * @returns {?string}
 */
export function gapPct(actual, set) {
    if (actual === null || actual === undefined || !(Number(set) > 0)) return null;
    const p = round1((Number(actual) / Number(set) - 1) * 100);
    return `${p < 0 ? '−' : p > 0 ? '+' : ''}${Math.abs(p).toFixed(1)}%`;
}

/**
 * Tooltip model of one point: the date line, one row per kind with set and actual, margin and kg.
 * @param {Rec} p chartPoints() point
 * @param {string} [lang]
 * @returns {{date: string, rows: Array<{kind: string, set: ?string, actual: ?string, gap: ?string}>, margin: ?string, bought: string, sold: string}}
 */
export function tipModel(p, lang = 'en') {
    const date = p.gran === 'month' ? monthLabel(p.key, lang, true) : dateDMY(p.start, lang);
    const rows = ['purchase', 'retail', 'wholesale'].map(kind => {
        const a = p.actual?.[kind] ?? null;
        const s = p.set?.[kind] ?? null;
        return { kind, set: s === null ? null : rateTip(s), actual: a === null ? null : rateTip(a), gap: gapPct(a, s) };
    });
    return { date, rows, margin: p.margin === null || p.margin === undefined ? null : rateTip(p.margin), bought: kgTip(p.kgBought), sold: kgTip(p.kgSold) };
}

// ---------- insight callouts ----------

/**
 * kg, amount and bills of one or more kinds over points (their sections).
 * @param {Array<Rec>} points
 * @param {Array<string>} kinds
 * @returns {{kg: number, amount: number, bills: number}}
 */
export function sumKinds(points, kinds) {
    let kg = 0;
    let amount = 0;
    let bills = 0;
    (points || []).forEach(p => kinds.forEach(k => {
        kg += num(p.sections?.[k]?.kg);
        amount += num(p.sections?.[k]?.amount);
        bills += num(p.sections?.[k]?.bills);
    }));
    return { kg, amount, bills };
}

/**
 * Margin per kg over points (kg-weighted, sell − buy), with retail and wholesale apart; null when too thin.
 * @param {Array<Rec>} points
 * @returns {?{margin: number, retail: ?number, wholesale: ?number, kgSold: number, split: boolean}}
 */
export function rangeMargin(points) {
    const buy = sumKinds(points, ['purchase']);
    const sell = sumKinds(points, SELL_KINDS);
    if (buy.bills < INSIGHT_RULES.minBills || sell.bills < INSIGHT_RULES.minBills || !(buy.kg > 0) || !(sell.kg > 0)) return null;
    const buyRate = buy.amount / buy.kg;
    const one = (/** @type {string} */ k) => {
        const s = sumKinds(points, [k]);
        return s.bills >= INSIGHT_RULES.minBills && s.kg > 0 ? round2(s.amount / s.kg - buyRate) : null;
    };
    const retail = one('retail');
    const wholesale = one('wholesale');
    const split = retail !== null && wholesale !== null && Math.abs(retail - wholesale) >= INSIGHT_RULES.splitMarginGap;
    return { margin: round2(sell.amount / sell.kg - buyRate), retail, wholesale, kgSold: round2(sell.kg), split };
}

/**
 * Discount leak: retail / wholesale lines sold under the lowest set rate in effect at the time.
 * ₹ = Σ (set − sold) × kg over those lines.
 * @param {Array<{kind: string, at: number, kg: number, rate: number, bill: string}>} lines
 * @param {Object<string, ?Array<{at: number, rate: ?number}>>} lowSteps lowest-rate steps per kind
 * @param {{from: number, to: number}} win
 * @param {number} cutoffMs set rates are known from here on
 * @returns {?{rupees: number, kg: number, perKg: number, bills: number, worstAt: number}}
 */
export function discountLeak(lines, lowSteps, win, cutoffMs) {
    if (!(cutoffMs > 0) || !lowSteps) return null;
    let rupees = 0;
    let kg = 0;
    let worst = 0;
    let worstAt = 0;
    const bills = new Set();
    const sold = new Set();
    (lines || []).forEach(l => {
        if (!SELL_KINDS.includes(l.kind) || l.at < Math.max(win.from, cutoffMs) || l.at >= win.to) return;
        sold.add(l.bill);
        const set = rateAt(lowSteps?.[l.kind], l.at + 1);
        // In paise: 20.2 − 20.1 is 0.0999… in floating point
        if (set === null || !(Math.round((set - l.rate) * 100) >= Math.round(INSIGHT_RULES.leakMinGap * 100))) return;
        const lost = (set - l.rate) * l.kg;
        rupees += lost;
        kg += l.kg;
        bills.add(l.bill);
        if (lost > worst) { worst = lost; worstAt = l.at; }
    });
    if (sold.size < INSIGHT_RULES.minBills || rupees < INSIGHT_RULES.leakMinRupees) return null;
    return { rupees: Math.round(rupees), kg: round1(kg), perKg: round1(rupees / kg), bills: bills.size, worstAt };
}

/**
 * The discount leak over the bills on the phone (M6, RT-INS): the leak needs each sale line, and the bills
 * are loaded only from `loadedFrom` (older ones still owing are there too, but not all of them), so a range
 * starting earlier is clipped to `loadedFrom` and the result says `since` then; 0 = everything loaded.
 * @param {Array<{kind: string, at: number, kg: number, rate: number, bill: string}>} lines
 * @param {Object<string, ?Array<{at: number, rate: ?number}>>} lowSteps
 * @param {{from: number, to: number}} win
 * @param {number} cutoffMs
 * @param {number} loadedFrom first loaded bill time (ms), 0 when all bills are loaded
 * @returns {?{rupees: number, kg: number, perKg: number, bills: number, worstAt: number, since: ?number}}
 */
export function discountLeakLoaded(lines, lowSteps, win, cutoffMs, loadedFrom) {
    const from = Number(loadedFrom) > 0 && loadedFrom > win.from ? Number(loadedFrom) : win.from;
    const leak = discountLeak(lines, lowSteps, { from, to: win.to }, cutoffMs);
    return leak && { ...leak, since: from > win.from && from > cutoffMs ? from : null };
}

/**
 * Stale rate: the actual purchase rate moved by ≥ stalePct % and ≥ ₹staleMinRupees/kg since a sell rate was last
 * changed (or since recording began). The kind with the larger ₹ effect wins.
 * @param {Array<{kind: string, at: number, kg: number, rate: number, bill: string}>} lines loaded bill lines of the item
 * @param {Object<string, ?Array<{at: number, rate: ?number}>>} steps base-rate steps per kind
 * @param {number} cutoffMs
 * @param {number} now
 * @param {?Array<Rec>} [weekPoints] week chartPoints for the "before" rate when its bills are not loaded
 * @returns {?{kind: string, since: number, changed: boolean, before: number, after: number, move: number, impact: number}}
 */
export function staleRate(lines, steps, cutoffMs, now, weekPoints = null) {
    if (!(cutoffMs > 0) || !steps) return null;
    const R = INSIGHT_RULES;
    const buyOver = (/** @type {number} */ from, /** @type {number} */ to) => {
        let kg = 0;
        let amount = 0;
        const bills = new Set();
        (lines || []).forEach(l => {
            if (l.kind !== 'purchase' || l.at < from || l.at >= to) return;
            kg += l.kg;
            amount += l.kg * l.rate;
            bills.add(l.bill);
        });
        return { kg, amount, bills: bills.size };
    };
    const firstLine = (lines || []).length ? lines[0].at : Infinity;
    /** @type {?{kind: string, since: number, changed: boolean, before: number, after: number, move: number, impact: number}} */
    let best = null;
    SELL_KINDS.forEach(kind => {
        const s = steps[kind];
        if (!s) return;
        const changed = s.filter(x => Number.isFinite(x.at) && x.at > cutoffMs);
        const since = changed.length ? changed[changed.length - 1].at : cutoffMs;
        if (now - since < R.staleMinDays * DAY_MS) return;
        const from = since - R.staleBeforeDays * DAY_MS;
        let before = buyOver(from, since);
        if (from < firstLine && weekPoints) {
            before = sumKinds((weekPoints || []).filter(p => p.start >= from && p.end <= since), ['purchase']);
        }
        const after = buyOver(since, now + 1);
        if (before.bills < R.minBills || after.bills < R.minBills || !(before.kg > 0) || !(after.kg > 0)) return;
        const b = before.amount / before.kg;
        const a = after.amount / after.kg;
        const move = a - b;
        if (Math.abs(move) < R.staleMinRupees || Math.abs(move) / b * 100 < R.stalePct) return;
        let soldKg = 0;
        (lines || []).forEach(l => { if (l.kind === kind && l.at >= since) soldKg += l.kg; });
        const impact = Math.abs(move) * soldKg;
        if (!best || impact > best.impact) best = { kind, since, changed: changed.length > 0, before: round2(b), after: round2(a), move: round2(move), impact: Math.round(impact) };
    });
    return best;
}

/**
 * Season tip: the two calendar months in a row with the cheapest kg-weighted purchase rate across all years,
 * shown when there are ≥ seasonMinMonths months of purchases and they are ≥ seasonMinPct % below the average.
 * @param {Array<Rec>} monthPoints month chartPoints (all history)
 * @returns {?{months: Array<number>, avg: number, yearAvg: number, impact: number}} months 1–12
 */
export function seasonTip(monthPoints) {
    const R = INSIGHT_RULES;
    const withBuys = (monthPoints || []).filter(p => num(p.sections?.purchase?.kg) > 0 && num(p.sections?.purchase?.amount) > 0);
    if (withBuys.length < R.seasonMinMonths) return null;
    const first = withBuys[0].key;
    const last = withBuys[withBuys.length - 1].key;
    const spanMonths = (Number(last.slice(0, 4)) - Number(first.slice(0, 4))) * 12 + Number(last.slice(5, 7)) - Number(first.slice(5, 7)) + 1;
    if (spanMonths < R.seasonMinMonths) return null;
    const cal = Array.from({ length: 12 }, () => ({ kg: 0, amount: 0, bills: 0 }));
    let kg = 0;
    let amount = 0;
    withBuys.forEach(p => {
        const c = cal[Number(p.key.slice(5, 7)) - 1];
        c.kg += num(p.sections.purchase.kg);
        c.amount += num(p.sections.purchase.amount);
        c.bills += num(p.sections.purchase.bills);
        kg += num(p.sections.purchase.kg);
        amount += num(p.sections.purchase.amount);
    });
    const yearAvg = amount / kg;
    /** @type {?{months: Array<number>, avg: number, kg: number}} */
    let best = null;
    for (let m = 0; m < 12; m++) {
        const a = cal[m];
        const b = cal[(m + 1) % 12];
        if (a.bills < R.minBills || b.bills < R.minBills) continue;
        const avg = (a.amount + b.amount) / (a.kg + b.kg);
        if (!best || avg < best.avg) best = { months: [m + 1, (m + 1) % 12 + 1], avg, kg: a.kg + b.kg };
    }
    if (!best || (yearAvg - best.avg) / yearAvg * 100 < R.seasonMinPct) return null;
    const years = Math.max(1, spanMonths / 12);
    return { months: best.months, avg: round2(best.avg), yearAvg: round2(yearAvg), impact: Math.round((yearAvg - best.avg) * best.kg / years) };
}

/**
 * The callouts for a range, ranked by ₹ effect, at most `max`.
 * @param {{margin?: ?Rec, marginBefore?: ?Rec, leak?: ?Rec, stale?: ?Rec, season?: ?Rec}} found
 * @param {number} [max]
 * @returns {Array<{kind: string, impact: number, data: Rec}>}
 */
export function rankInsights(found, max = 3) {
    /** @type {Array<{kind: string, impact: number, data: Rec}>} */
    const out = [];
    if (found.margin) {
        const before = found.marginBefore?.margin;
        const delta = Number.isFinite(before) ? round2(found.margin.margin - /** @type {number} */ (before)) : null;
        out.push({ kind: 'margin', impact: delta === null ? 0 : Math.round(Math.abs(delta) * found.margin.kgSold), data: { ...found.margin, delta } });
    }
    if (found.leak) out.push({ kind: 'leak', impact: found.leak.rupees, data: found.leak });
    if (found.stale) out.push({ kind: 'stale', impact: found.stale.impact, data: found.stale });
    if (found.season) out.push({ kind: 'season', impact: found.season.impact, data: found.season });
    return out.sort((a, b) => b.impact - a.impact).slice(0, max);
}
