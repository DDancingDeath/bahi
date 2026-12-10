/**
 * @fileoverview Rate trends chart (D-043): range filter, tooltip text, actual (kg-weighted) against set rate, and the
 * insight callouts with their thresholds.
 */
import {
    DAY_MS, INSIGHT_RULES, chartPoints, chipWindow, dateDMY, dayBuckets, discountLeak, discountLeakLoaded, gapPct, inWindow, itemLines, kgTip, mixedPoints,
    niceScale, pickGranularity, rangeMargin, rankInsights, rateTip, seasonTip, setRateFor, staleRate, timeTicks, tipModel,
    weightedRate, zoomWindow, panWindow, rateNow
} from '../utils/rate-chart.js';
import { istDayStartMs, istMonthStartMs } from '../utils/rate-trends.js';
import { lowestRate, rateSteps } from '../utils/item-rate-series.js';
import { barsInWindow, chipsWithin, dayBars, moneyScale, weekBars } from '../utils/chart-window.js';
import { RateChartView } from '../ui/rate-chart-view.js';
import { resetSeriesForTests } from '../ui/chart-series.js';

const at = (day, h = 10) => istDayStartMs(day) + h * 3600000;
const items = [{ id: 'wheat', name: 'Wheat' }];
const bill = (id, day, kgRate, h = 10) => ({ id, timestamp: at(day, h), items: kgRate.map(([qty, rate]) => ({ itemId: 'wheat', qty, rate })) });
const NOW = at('2026-12-08', 18);

describe('range chips and the range filter', () => {
    test('6M ends today and starts the same day six months back; All starts at the first data', () => {
        const w = chipWindow('6m', NOW);
        expect(w.to).toBe(istDayStartMs('2026-12-09'));
        expect(w.from).toBe(istDayStartMs('2026-06-09'));
        expect(chipWindow('all', NOW, istDayStartMs('2024-01-01')).from).toBe(istDayStartMs('2024-01-01'));
        expect(chipWindow('1m', at('2026-03-31')).from).toBe(istDayStartMs('2026-03-01'));
    });

    test('keeps points that overlap the window, a week across its start too', () => {
        const pts = [{ start: 0, end: 10 }, { start: 10, end: 20 }, { start: 20, end: 30 }];
        expect(inWindow(pts, { from: 5, to: 20 })).toEqual(pts.slice(0, 2));
        expect(inWindow(pts, { from: 30, to: 40 })).toEqual([]);
    });

    test('days only for a short window whose bills are on the phone', () => {
        const w = chipWindow('1m', NOW);
        expect(pickGranularity(w, 0)).toBe('day');
        expect(pickGranularity(w, null)).toBe('week');
        expect(pickGranularity(w, w.from + DAY_MS)).toBe('day');
        expect(pickGranularity(w, w.to)).toBe('week');
        expect(pickGranularity(chipWindow('1y', NOW), 0)).toBe('week');
        expect(pickGranularity({ from: 0, to: 4 * 366 * DAY_MS }, 0)).toBe('month');
    });

    test('a short range that starts before the loaded bills: weeks before them, days after, each period once', () => {
        const day = (d) => ({ start: istDayStartMs(d), end: istDayStartMs(d) + DAY_MS, key: d });
        const week = (d) => ({ start: istDayStartMs(d), end: istDayStartMs(d) + 7 * DAY_MS, key: 'w' + d });
        const cutoff = istDayStartMs('2026-11-15');
        const mixed = mixedPoints([day('2026-11-15'), day('2026-11-16'), day('2026-11-20')], [week('2026-11-02'), week('2026-11-09'), week('2026-11-16')], cutoff);
        expect(mixed.map(p => p.key)).toEqual(['w2026-11-02', 'w2026-11-09', '2026-11-16', '2026-11-20']);
        expect(mixedPoints([day('2026-11-20')], [week('2026-11-16')], 0).map(p => p.key)).toEqual(['2026-11-20']);
    });

    test('zoom and pan stay inside the data', () => {
        const bounds = { min: 0, max: 100 * DAY_MS };
        const z = zoomWindow({ from: 0, to: 100 * DAY_MS }, 0.5, 50 * DAY_MS, bounds);
        expect(z).toEqual({ from: 25 * DAY_MS, to: 75 * DAY_MS });
        expect(panWindow(z, -60 * DAY_MS, bounds)).toEqual({ from: 0, to: 50 * DAY_MS });
        expect(zoomWindow(z, 10, 50 * DAY_MS, bounds)).toEqual({ from: 0, to: 100 * DAY_MS });
    });

    test('date ticks follow the zoom: days when zoomed in, months when out', () => {
        const days = timeTicks(istDayStartMs('2026-12-01'), istDayStartMs('2026-12-08'), 600);
        expect(days.map(x => x.label)).toEqual(['1 Dec', '2 Dec', '3 Dec', '4 Dec', '5 Dec', '6 Dec', '7 Dec', '8 Dec']);
        const months = timeTicks(istMonthStartMs('2026-01'), istMonthStartMs('2026-12'), 320);
        expect(months.map(x => x.label)).toEqual(['Jan 26', 'Mar', 'May', 'Jul', 'Sep', 'Nov']);
        expect(timeTicks(istMonthStartMs('2026-10'), istMonthStartMs('2027-03'), 300).map(x => x.label)).toEqual(['Oct 26', 'Nov', 'Dec', 'Jan 27', 'Feb', 'Mar']);
        // Under month bars, a one-month window is labelled with its month, never with weekly dates (D-096)
        const dec = [istMonthStartMs('2026-12'), istMonthStartMs('2027-01')];
        expect(timeTicks(dec[0], dec[1], 300).map(x => x.label)).toEqual(['7 Dec', '14 Dec', '21 Dec', '28 Dec']);
        expect(timeTicks(dec[0], dec[1], 300, 'en', { months: true }).map(x => x.label)).toEqual(['Dec 26', 'Jan 27']);
    });

    test('the axis ends on a round step above the largest value (no clipped top label)', () => {
        const s = niceScale(0, 2847, 3);
        expect(s.hi).toBeGreaterThanOrEqual(2847);
        expect(s.ticks[s.ticks.length - 1]).toBe(s.hi);
        expect(s.ticks[0]).toBe(0);
        expect(s.decimals).toBe(0);
        // Flat rates above ₹100: labels with enough decimals to differ
        const flat = niceScale(119.5, 120.5, 4);
        expect(flat.decimals).toBe(2);
        expect(new Set(flat.ticks.map(v => v.toFixed(flat.decimals))).size).toBe(flat.ticks.length);
        expect(niceScale(10, 20, 4).decimals).toBe(1);
    });
});

describe('tooltip text', () => {
    test('date as DD-Mon-YYYY, ₹/kg to one decimal, kg with Indian grouping', () => {
        expect(dateDMY(at('2026-11-05'))).toBe('05-Nov-2026');
        expect(dateDMY(at('2026-11-05'), 'hi')).toBe('05-नवंबर-2026');
        expect(rateTip(26.66)).toBe('₹26.7');
        expect(rateTip(-0.8)).toBe('−₹0.8');
        expect(rateTip(null)).toBe('—');
        expect(kgTip(123456.54)).toBe('1,23,456.5 kg');
        expect(kgTip(0)).toBe('0.0 kg');
    });

    test('actual against set as a signed %', () => {
        expect(gapPct(26.7, 28)).toBe('−4.6%');
        expect(gapPct(28.56, 28)).toBe('+2.0%');
        expect(gapPct(28, 28)).toBe('0.0%');
        expect(gapPct(null, 28)).toBeNull();
        expect(gapPct(26, null)).toBeNull();
    });

    test('one row per rate with set and actual, margin and kg', () => {
        const p = {
            key: '2026-12-01', gran: 'day', start: istDayStartMs('2026-12-01'),
            actual: { purchase: 22, retail: 26.7, wholesale: null }, set: { purchase: null, retail: 28, wholesale: 25 },
            margin: 4.7, kgBought: 1500, kgSold: 420.25
        };
        const m = tipModel(p);
        expect(m.date).toBe('01-Dec-2026');
        expect(m.rows).toEqual([
            { kind: 'purchase', set: null, actual: '₹22.0', gap: null },
            { kind: 'retail', set: '₹28.0', actual: '₹26.7', gap: '−4.6%' },
            { kind: 'wholesale', set: '₹25.0', actual: null, gap: null }
        ]);
        expect(m.margin).toBe('₹4.7');
        expect(m.bought).toBe('1,500.0 kg');
        expect(m.sold).toBe('420.3 kg');
    });
});

describe('actual rate from bills (kg-weighted) and the set rate', () => {
    test('kg-weighted, not a plain average of line rates; no kg is a gap, not 0', () => {
        expect(weightedRate({ kg: 100 + 300, amount: 100 * 20 + 300 * 24 })).toBe(23);
        expect(weightedRate({ kg: 0, amount: 0 })).toBeNull();
        expect(weightedRate(undefined)).toBeNull();
    });

    test('day buckets: only days with bills, each bill counted once per day', () => {
        const lines = itemLines({ purchase: [bill('p1', '2026-12-01', [[100, 20], [300, 24]]), bill('p2', '2026-12-03', [[50, 22]])] }, items, 'wheat');
        const days = dayBuckets(lines);
        expect(days.map(d => d.day)).toEqual(['2026-12-01', '2026-12-03']);
        expect(days[0].purchase).toEqual({ kg: 400, amount: 9200, bills: 1 });
        const pts = chartPoints(days, 'day', { now: NOW });
        expect(pts[0].actual.purchase).toBe(23);
        expect(pts[0].actual.retail).toBeNull();
        expect(pts[1].start - pts[0].end).toBe(DAY_MS);
    });

    test('no bills: no points; a single bill: one point; zero-kg lines are left out', () => {
        expect(dayBuckets(itemLines({}, items, 'wheat'))).toEqual([]);
        const one = dayBuckets(itemLines({ retail: [bill('r1', '2026-12-02', [[10, 30], [0, 99]])] }, items, 'wheat'));
        expect(one).toHaveLength(1);
        expect(chartPoints(one, 'day', { now: NOW })[0].actual.retail).toBe(30);
    });

    test('set rate lines up with the same bucket: the rate in effect at the end of each of its days', () => {
        const cutoff = istDayStartMs('2026-11-15');
        const steps = rateSteps([28], [{ field: 'retail', old: 26, new: 28, at: at('2026-12-02', 12), id: 'x_1' }], 'retail');
        expect(setRateFor(steps, istDayStartMs('2026-12-01'), istDayStartMs('2026-12-02'), cutoff, NOW)).toBe(26);
        expect(setRateFor(steps, istDayStartMs('2026-12-02'), istDayStartMs('2026-12-03'), cutoff, NOW)).toBe(28);
        // A week with two days at 26 and five at 28
        expect(setRateFor(steps, istDayStartMs('2026-11-30'), istDayStartMs('2026-12-07'), cutoff, NOW)).toBe(27.43);
        // Before Bahi recorded rates: no set rate
        expect(setRateFor(steps, istDayStartMs('2026-11-01'), istDayStartMs('2026-11-08'), cutoff, NOW)).toBeNull();
        const lines = itemLines({ retail: [bill('r1', '2026-12-01', [[10, 25]]), bill('r2', '2026-12-02', [[10, 27]])] }, items, 'wheat');
        const pts = chartPoints(dayBuckets(lines), 'day', { steps: { retail: steps }, cutoffMs: cutoff, now: NOW });
        expect(pts.map(p => [p.key, p.set.retail, p.actual.retail])).toEqual([['2026-12-01', 26, 25], ['2026-12-02', 28, 27]]);
    });

    test('lowest-rate steps follow the cheapest rate of the list', () => {
        const steps = rateSteps([30, 26], [{ field: 'retail', old: null, new: 26, at: at('2026-12-01'), index: 1, id: 'x_1' }], 'retail', lowestRate);
        expect(steps.map(s => s.rate)).toEqual([30, 26]);
    });
});

/** Points with purchase / retail / wholesale sections, as chartPoints() makes them. */
const sec = (kg, rate, bills = 1) => ({ kg, amount: kg * rate, bills });
const pt = (s) => ({ sections: s });

describe('margin per kg', () => {
    test('kg-weighted sale minus kg-weighted buy', () => {
        const pts = [pt({ purchase: sec(100, 20, 2), retail: sec(50, 25, 2) }), pt({ purchase: sec(100, 22, 1), wholesale: sec(150, 23, 1) })];
        const m = rangeMargin(pts);
        expect(m.margin).toBe(2.5);
        expect(m.kgSold).toBe(200);
    });

    test('too thin: under 3 bills, no buys or no sales', () => {
        expect(rangeMargin([])).toBeNull();
        expect(rangeMargin([pt({ purchase: sec(100, 20, 1), retail: sec(50, 25, 5) })])).toBeNull();
        expect(rangeMargin([pt({ purchase: sec(0, 0, 5), retail: sec(50, 25, 5) })])).toBeNull();
    });

    test('retail and wholesale shown apart when their margins differ by ₹2/kg or more', () => {
        const apart = rangeMargin([pt({ purchase: sec(100, 20, 3), retail: sec(50, 26, 3), wholesale: sec(50, 21, 3) })]);
        expect(apart).toMatchObject({ retail: 6, wholesale: 1, split: true });
        const close = rangeMargin([pt({ purchase: sec(100, 20, 3), retail: sec(50, 22, 3), wholesale: sec(50, 21, 3) })]);
        expect(close.split).toBe(false);
    });
});

describe('discount leak', () => {
    const cutoff = istDayStartMs('2026-11-15');
    const low = { retail: rateSteps([28], [], 'retail', lowestRate), wholesale: rateSteps([25], [], 'wholesale', lowestRate) };
    const win = chipWindow('1m', NOW);

    test('₹ = Σ (lowest set rate − sold rate) × kg over the lines below it', () => {
        const lines = itemLines({
            retail: [bill('r1', '2026-12-01', [[100, 27]]), bill('r2', '2026-12-02', [[200, 26.5]]), bill('r3', '2026-12-03', [[50, 29]])],
            wholesale: [bill('w1', '2026-12-04', [[120, 24]])]
        }, items, 'wheat');
        const leak = discountLeak(lines, low, win, cutoff);
        expect(leak.rupees).toBe(100 * 1 + 200 * 1.5 + 120 * 1);
        expect(leak.kg).toBe(420);
        expect(leak.perKg).toBe(1.2);
        expect(leak.bills).toBe(3);
        expect(leak.worstAt).toBe(at('2026-12-02'));
    });

    test('no callout: under 3 sale bills, under ₹100, before the cutoff, or no set rate known', () => {
        const two = itemLines({ retail: [bill('r1', '2026-12-01', [[500, 20]]), bill('r2', '2026-12-02', [[500, 20]])] }, items, 'wheat');
        expect(discountLeak(two, low, win, cutoff)).toBeNull();
        const small = itemLines({ retail: ['a', 'b', 'c'].map((id, i) => bill(id, `2026-12-0${i + 1}`, [[10, 27]])) }, items, 'wheat');
        expect(discountLeak(small, low, win, cutoff)).toBeNull();
        const old = itemLines({ retail: ['a', 'b', 'c'].map((id, i) => bill(id, `2026-11-1${i}`, [[500, 20]])) }, items, 'wheat');
        expect(discountLeak(old, low, win, cutoff)).toBeNull();
        expect(discountLeak(old, low, win, 0)).toBeNull();
        expect(discountLeak([], low, win, cutoff)).toBeNull();
    });

    test('M6: a range reaching past the loaded bills is clipped to them and says since when; an older still-owing bill does not count', () => {
        const old = istDayStartMs('2026-01-01');
        const lowAll = { retail: rateSteps([28], [], 'retail', lowestRate), wholesale: null };
        const lines = itemLines({
            retail: [bill('o1', '2026-08-05', [[1000, 20]]), bill('r1', '2026-11-20', [[100, 27]]), bill('r2', '2026-12-01', [[100, 27]]), bill('r3', '2026-12-02', [[100, 27]])]
        }, items, 'wheat');
        const year = chipWindow('1y', NOW);
        const loadedFrom = istDayStartMs('2026-11-01');
        const leak = discountLeakLoaded(lines, lowAll, year, old, loadedFrom);
        expect(leak).toMatchObject({ rupees: 300, kg: 300, since: loadedFrom });
        // All bills loaded: the whole range, no "since"
        expect(discountLeakLoaded(lines, lowAll, year, old, 0)).toMatchObject({ rupees: 300 + 8000, since: null });
        // A range inside the loaded bills is unchanged
        expect(discountLeakLoaded(lines, lowAll, { from: istDayStartMs('2026-11-15'), to: year.to }, old, loadedFrom)).toMatchObject({ rupees: 300, since: null });
    });

    test('a 10-paise gap counts (in paise, not floating point)', () => {
        const lowP = { retail: rateSteps([20.2], [], 'retail', lowestRate), wholesale: null };
        const lines = itemLines({ retail: ['a', 'b', 'c'].map((id, i) => bill(id, `2026-12-0${i + 1}`, [[1000, 20.1]])) }, items, 'wheat');
        expect(discountLeak(lines, lowP, win, cutoff)).toMatchObject({ rupees: 300 });
    });
});

describe('stale rate', () => {
    const cutoff = istDayStartMs('2026-10-01');
    const retailSet = rateSteps([30], [{ field: 'retail', old: 29, new: 30, at: at('2026-11-12'), id: 'x_1' }], 'retail');
    const buys = (days, rate) => days.map((d, i) => bill(`p${d}${i}`, d, [[100, rate]]));
    const before = buys(['2026-10-20', '2026-10-25', '2026-11-01', '2026-11-08'], 20);

    test('buying ≥3% and ≥₹1/kg dearer since the sell rate was last changed', () => {
        const lines = itemLines({
            purchase: [...before, ...buys(['2026-11-20', '2026-11-27', '2026-12-04'], 22)],
            retail: [bill('r1', '2026-11-21', [[80, 30]])]
        }, items, 'wheat');
        const s = staleRate(lines, { retail: retailSet, wholesale: null }, cutoff, NOW);
        expect(s).toMatchObject({ kind: 'retail', since: at('2026-11-12'), before: 20, after: 22, move: 2 });
        expect(s.impact).toBe(160);
    });

    test('a small move (under ₹1/kg or under 3%) is not stale', () => {
        const lines = itemLines({ purchase: [...before, ...buys(['2026-11-20', '2026-11-27', '2026-12-04'], 20.5)] }, items, 'wheat');
        expect(staleRate(lines, { retail: retailSet }, cutoff, NOW)).toBeNull();
    });

    test('too thin or too recent: no callout', () => {
        const thin = itemLines({ purchase: [...before, ...buys(['2026-12-04'], 25)] }, items, 'wheat');
        expect(staleRate(thin, { retail: retailSet }, cutoff, NOW)).toBeNull();
        const recent = rateSteps([30], [{ field: 'retail', old: 29, new: 30, at: at('2026-12-05'), id: 'x_1' }], 'retail');
        const lines = itemLines({ purchase: [...before, ...buys(['2026-11-20', '2026-11-27', '2026-12-04'], 25)] }, items, 'wheat');
        expect(staleRate(lines, { retail: recent }, cutoff, NOW)).toBeNull();
        expect(staleRate([], { retail: retailSet }, cutoff, NOW)).toBeNull();
        expect(staleRate(lines, { retail: retailSet }, 0, NOW)).toBeNull();
        // The item's own rate history not read yet: no claim about when the rate was set
        expect(staleRate(lines, null, cutoff, NOW)).toBeNull();
        expect(discountLeak(lines, null, chipWindow('1m', NOW), cutoff)).toBeNull();
    });
});

describe('season tip', () => {
    const month = (key, rate, bills = 3) => ({ key, sections: { purchase: sec(1000, rate, bills) } });
    const year = (y, cheap) => Array.from({ length: 12 }, (_, i) => month(`${y}-${String(i + 1).padStart(2, '0')}`, [3, 4].includes(i + 1) ? cheap : 25));

    test('the two cheapest months in a row across the years, with their kg-weighted average', () => {
        const tip = seasonTip([...year(2025, 20), ...year(2026, 22)]);
        expect(tip.months).toEqual([3, 4]);
        expect(tip.avg).toBe(21);
        expect(tip.yearAvg).toBeCloseTo(24.33, 2);
    });

    test(`needs ${INSIGHT_RULES.seasonMinMonths} months of buying and a real dip`, () => {
        expect(seasonTip(year(2026, 20).slice(0, 11))).toBeNull();
        expect(seasonTip([])).toBeNull();
        expect(seasonTip(year(2026, 24.9))).toBeNull();
        expect(seasonTip(year(2026, 20).map(m => ({ ...m, sections: { purchase: sec(1000, 20, 1) } })))).toBeNull();
    });
});

test('callouts are ranked by ₹ effect, at most three', () => {
    const list = rankInsights({
        margin: { margin: 2.3, kgSold: 1000 },
        marginBefore: { margin: 3.1 },
        leak: { rupees: 546 },
        stale: { impact: 2000 },
        season: { impact: 100 }
    });
    expect(list.map(i => i.kind)).toEqual(['stale', 'margin', 'leak']);
    expect(list[1].data.delta).toBe(-0.8);
    expect(rankInsights({})).toEqual([]);
});

describe("Money's charts (D-050): bars per period, weeks beyond 90 days", () => {
    const days = dayBars(istDayStartMs('2026-08-01'), istDayStartMs('2026-12-09'), keys => keys.map((k, i) => ({ net: i % 2 ? -10 : 25, cash: 5 })));

    test('a bar a local day, each [start, end) one day', () => {
        expect(days[0]).toEqual({ key: '2026-08-01', start: istDayStartMs('2026-08-01'), end: istDayStartMs('2026-08-02'), values: { net: 25, cash: 5 }, gran: 'day' });
        expect(days[days.length - 1].key).toBe('2026-12-08');
        expect(dayBars(-Infinity, istDayStartMs('2026-12-09'), () => [])).toEqual([]);
    });

    test('day bars up to 90 days; beyond, Monday-to-Sunday weeks whose totals add up to the days', () => {
        const short = { from: istDayStartMs('2026-11-01'), to: istDayStartMs('2026-12-09') };
        expect(barsInWindow(days, short).every(p => p.gran === 'day')).toBe(true);
        const long = { from: istDayStartMs('2026-08-01'), to: istDayStartMs('2026-12-09') };
        const weeks = barsInWindow(days, long);
        expect(weeks.every(p => p.gran === 'week' && p.end - p.start === 7 * DAY_MS)).toBe(true);
        expect(weeks[0].key).toBe('2026-07-27');
        const sum = (list, id) => list.reduce((a, p) => a + p.values[id], 0);
        expect(sum(weeks, 'net')).toBe(sum(days, 'net'));
        expect(sum(weeks, 'cash')).toBe(sum(days, 'cash'));
        expect(weekBars([{ key: 'x', start: istDayStartMs('2026-12-07'), end: 0, values: { net: null } }])[0].values.net).toBeNull();
    });

    test('chips shorter than the data, then All; the axis takes in 0 for bars, floats for a balance', () => {
        expect(chipsWithin(['1m', '3m', '6m', '1y', 'all'], 100 * DAY_MS)).toEqual(['1m', '3m', 'all']);
        expect(chipsWithin(['3m', '6m', '1y', 'all'], 20 * DAY_MS)).toEqual(['all']);
        const bars = moneyScale([1200, 4800]);
        expect(bars.lo).toBe(0);
        expect(bars.hi).toBeGreaterThanOrEqual(4800);
        const neg = moneyScale([-3000, 500]);
        expect(neg.lo).toBeLessThanOrEqual(-3000);
        expect(moneyScale([150000, 210000], { zero: false }).lo).toBeGreaterThan(0);
    });
});
describe('Rate trends series chips (D-050): Purchase | Retail | Wholesale, Actual | Set, Bought | Sold', () => {
    const pt = (day, buy, sell, set) => ({
        key: day, gran: 'day', start: istDayStartMs(day), end: istDayStartMs(day) + DAY_MS,
        actual: { purchase: buy, retail: sell, wholesale: null }, set: { purchase: null, retail: set, wholesale: null },
        kgBought: 100, kgSold: 80, sell, margin: sell - buy, bills: {}, sections: {}
    });
    beforeEach(() => jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null));
    afterEach(() => { resetSeriesForTests(); jest.restoreAllMocks(); });

    test('a chip hides its series: the rate axis takes in only what is shown, the tooltip names only it; one stays', () => {
        document.body.innerHTML = '<div id="rtZoom"><canvas id="rtRateChart"></canvas><canvas id="rtVolumeChart"></canvas><div id="rtTip" hidden></div></div>'
            + '<button data-rt-group="kinds" data-rt-series="purchase" aria-pressed="true"></button>';
        const pts = [pt('2026-12-01', 20, 30, 32), pt('2026-12-02', 21, 31, 32)];
        RateChartView.data = { points: { day: pts, week: [], month: [] }, dailyFrom: 0, steps: null, cutoffMs: 0, now: NOW, colors: {} };
        RateChartView.win = { from: istDayStartMs('2026-11-25'), to: istDayStartMs('2026-12-09') };
        expect(RateChartView.rateValues(pts).sort()).toEqual([20, 21, 30, 31, 32, 32]);
        RateChartView.toggleSeries('kinds', 'purchase');
        expect(RateChartView.rateValues(pts).sort()).toEqual([30, 31, 32, 32]);
        expect(document.querySelector('[data-rt-series="purchase"]').getAttribute('aria-pressed')).toBe('false');
        RateChartView.toggleSeries('kinds', 'retail');
        RateChartView.toggleSeries('kinds', 'wholesale');
        expect([...RateChartView.shown('kinds')]).toEqual(['wholesale']);
        RateChartView.toggleSeries('kinds', 'wholesale');
        expect([...RateChartView.shown('kinds')]).toEqual(['wholesale']);
        RateChartView.toggleSeries('kinds', 'retail');
        RateChartView.toggleSeries('kinds', 'wholesale');
        RateChartView.toggleSeries('kg', 'sold');
        RateChartView.lastLayout = { x: () => 50, t: () => 0, left: 30, plotW: 200 };
        RateChartView.hover = pts[0].start + 1;
        RateChartView.renderTip();
        const tip = document.getElementById('rtTip').textContent;
        // "Retail: bills ₹30.0 · your rate ₹32.0" (D-050: was "Set … · Actual …")
        expect(tip).toContain('Retail: bills ₹30.0 · your rate ₹32.0');
        expect(tip).not.toContain('Purchase');
        expect(tip).not.toMatch(/Actual|Set /);
        expect(tip).toContain('Bought');
        expect(tip).not.toContain('Sold');
    });
});

describe('Rate trends: "Your rate now" (D-050)', () => {
    test('whole rupees without decimals, else one; nothing for no rate', () => {
        expect(rateNow(20)).toBe('₹20');
        expect(rateNow(21.84)).toBe('₹21.8');
        expect(rateNow(null)).toBe('');
    });
});
