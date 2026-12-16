/**
 * @fileoverview Net worth over time (D-121): weekly points kept with the 6-hourly snapshot save (M15-WEEK), months
 * before net worth was saved estimated backwards (M15-EST), what changed it adding up exactly (M15-WHY) and a span
 * between two months (M15-SPAN). Pure functions; the page is tested in money-page.test.js.
 */
import { keptWeeks, mergeWeeks, withStoredWeeks, weekEndKey, worthSeries, monthKeyOf } from '../utils/month-snapshots.js';
import { otherMoneyFlows, partsTotal, keptOf, worthLinePoints, worthMonths, worthSpan, worthWhyBars } from '../utils/worth-trend.js';

const at = (y, m, d, h = 12) => new Date(y, m - 1, d, h).getTime();
const sumUp = (x) => x.start.value + partsTotal(x.parts) + x.other;

describe('M15-WEEK: a week (Mon–Sun, local) keyed by its Sunday', () => {
    test('every day of a week has the same key, its Sunday; Monday starts the next', () => {
        expect(weekEndKey(at(2026, 12, 14))).toBe('2026-12-20'); // Monday
        expect(weekEndKey(at(2026, 12, 20, 23))).toBe('2026-12-20'); // Sunday night
        expect(weekEndKey(at(2026, 12, 21, 0))).toBe('2026-12-27'); // next Monday, 00:00
        // A week across two months ends in the next one
        expect(weekEndKey(at(2026, 12, 31))).toBe('2027-01-03');
    });

    test('a save puts its net worth in for its week; a later save in the same week replaces it, older weeks stay', () => {
        let ww = keptWeeks(undefined, { W: 1000, Wt: at(2026, 12, 8) });
        expect(ww).toEqual({ '2026-12-13': { W: 1000, Wt: at(2026, 12, 8) } });
        ww = keptWeeks(ww, { W: 1200, Wt: at(2026, 12, 15) });
        ww = keptWeeks(ww, { W: 1300, Wt: at(2026, 12, 17) });
        expect(ww).toEqual({ '2026-12-13': { W: 1000, Wt: at(2026, 12, 8) }, '2026-12-20': { W: 1300, Wt: at(2026, 12, 17) } });
        // No net worth this save: the weeks as they were; unreadable entries are dropped
        expect(keptWeeks({ ...ww, junk: { W: 1 }, '2026-12-27': { W: 'x', Wt: at(2026, 12, 8) } }, null)).toEqual(ww);
    });

    test('a write over a stored month keeps the weeks another phone saved (each week: the later save)', () => {
        const stored = { m: { Ww: { '2026-12-13': { W: 1, Wt: at(2026, 12, 8) }, '2026-12-20': { W: 9, Wt: at(2026, 12, 19) } } } };
        const mine = { month: '2026-12', m: { W: 7, Ww: { '2026-12-20': { W: 7, Wt: at(2026, 12, 16) }, '2026-12-27': { W: 8, Wt: at(2026, 12, 22) } } } };
        expect(mergeWeeks(stored.m.Ww, mine.m.Ww)).toEqual({
            '2026-12-13': { W: 1, Wt: at(2026, 12, 8) }, '2026-12-20': { W: 9, Wt: at(2026, 12, 19) }, '2026-12-27': { W: 8, Wt: at(2026, 12, 22) }
        });
        expect(withStoredWeeks(mine, stored).m).toMatchObject({ W: 7, Ww: { '2026-12-13': { W: 1, Wt: at(2026, 12, 8) } } });
        const plain = { month: '2026-11', m: { W: 3 } };
        expect(withStoredWeeks(plain, null)).toBe(plain);
    });

    test('the line: weekly points, the month points they don\'t repeat, then now (this week gives way to now)', () => {
        const now = at(2026, 12, 23);
        const snaps = {
            '2026-11': { m: { W: 900, Wt: at(2026, 11, 30) } },
            '2026-12': { m: { W: 1300, Wt: at(2026, 12, 22), Ww: { '2026-12-13': { W: 1000, Wt: at(2026, 12, 8) }, '2026-12-20': { W: 1200, Wt: at(2026, 12, 19) }, '2026-12-27': { W: 1300, Wt: at(2026, 12, 22) } } } }
        };
        expect(worthSeries(snaps, 1400, now).map(p => [p.key, p.value])).toEqual([
            ['2026-11', 900], ['w:2026-12-13', 1000], ['w:2026-12-20', 1200], ['now', 1400]
        ]);
        // Not known now: the current week's point stays, and this month's point is the same save, once
        expect(worthSeries(snaps, null, now).map(p => p.key)).toEqual(['2026-11', 'w:2026-12-13', 'w:2026-12-20', 'w:2026-12-27']);
    });

    test('a week across two months kept in both snapshots: the later save wins', () => {
        const now = at(2027, 1, 10);
        const snaps = {
            '2026-12': { m: { W: 500, Wt: at(2026, 12, 31), Ww: { '2027-01-03': { W: 500, Wt: at(2026, 12, 31) } } } },
            '2027-01': { m: { W: 650, Wt: at(2027, 1, 9), Ww: { '2027-01-03': { W: 600, Wt: at(2027, 1, 2) } } } }
        };
        const pts = worthSeries(snaps, 700, now);
        expect(pts.find(p => p.key === 'w:2027-01-03').value).toBe(600);
        // The month point of December is its own real point (31 Dec)
        expect(pts.map(p => p.key)).toEqual(['2026-12', 'w:2027-01-03', 'now']);
    });
});

describe('M15-EST / M15-WHY: months worked back from the first real point, adding up exactly', () => {
    const now = at(2026, 12, 16);
    const figures = {
        '2026-10': { M6: 30000.4, M8: 5000, M9: 10000 },
        '2026-11': { M6: 40000, M8: 6000.6, M9: 12000 },
        '2026-12': { M6: 20000, M8: 3000, M9: 5000 }
    };
    // As Money's: the month's figures (a test shop with no bills before October)
    const calls = [];
    const figuresFor = (k, from, to) => { calls.push([k, from, to]); return k in figures ? figures[k] : { M6: 0, M8: 0, M9: 0 }; };
    const accounts = {
        ramesh: { name: 'Ramesh', balance: 0, type: 'asset', asOf: '2026-01-01', lines: [
            { id: 'a', d: '2026-11-05', a: 10000, k: 'took' }, // took ₹10,000 out of the business
            { id: 'b', d: '2026-11-20', a: -2500, k: 'gave' }, // gave ₹2,500 to it
            { id: 'c', d: '2026-11-21', a: 700, k: 'set' } // Update amount: not money put in or taken out
        ] },
        bank: { name: 'SBI', balance: 1000, type: 'asset', asOf: '2026-11-01', book: true }
    };

    test('Other money (took, gave) as net worth counts it: Took +, Gave −; Update amount, openings and bank books are not in it', () => {
        expect(otherMoneyFlows(accounts, at(2026, 11, 1, 0), at(2026, 12, 1, 0))).toBe(7500);
        expect(otherMoneyFlows(accounts, at(2026, 12, 1, 0), at(2027, 1, 1, 0))).toBe(0);
        expect(otherMoneyFlows(null, 0, now)).toBe(0);
    });

    test('W(start) = W(end) − (profit − personal − withdrawals), month by month back; each month adds up exactly', () => {
        const points = [{ start: at(2026, 12, 8), value: 500000 }, { start: now, value: 520000 }];
        const months = worthMonths({ points, figuresFor, accounts, now, firstMonth: '2026-10' });
        expect(months.map(m => m.key)).toEqual(['2026-12', '2026-11', '2026-10']);
        const [dec, nov, oct] = months;
        // December: ends now, starts estimated on 1 Dec from now's figure
        expect(dec.current).toBe(true);
        expect(dec.end).toEqual({ value: 520000, at: now, est: false });
        expect(dec.start).toEqual({ value: 520000 - (20000 - 3000 - 5000), at: at(2026, 12, 1, 0), est: true });
        // November ends where December starts; whole rupees (M8 ₹6,000.60 → ₹6,001). Took / Gave move money inside net
        // worth (the cash goes the other way): not in the estimate, so Other changes holds the cash side
        expect(nov.end).toBe(dec.start);
        expect(nov.start.value).toBe(dec.start.value - (40000 - 6001 - 12000));
        expect(nov.parts.flows).toBe(7500);
        expect(nov.other).toBe(-7500);
        expect(oct.start.value).toBe(nov.start.value - (30000 - 5000 - 10000));
        months.forEach(m => {
            expect(m.est).toBe(true);
            expect(m.start.value).toBe(m.end.value - keptOf(m.parts));
            expect(m.other + m.parts.flows).toBe(0);
            expect(sumUp(m)).toBe(m.end.value);
            expect(m.change).toBe(m.end.value - m.start.value);
        });
        // Each month's lines are for its own time: 1st of the month to its end point
        expect(calls).toContainEqual(['2026-12', at(2026, 12, 1, 0), now]);
        expect(calls).toContainEqual(['2026-11', at(2026, 11, 1, 0), at(2026, 12, 1, 0)]);
        // A month over with nothing in it (before the shop's records) ends the estimate
        expect(worthMonths({ points, figuresFor, accounts, now, firstMonth: '2026-06' }).map(m => m.key)).toEqual(['2026-12', '2026-11', '2026-10']);
    });

    test('a real start: the lines are worked out from that point to the end point', () => {
        calls.length = 0;
        const points = [{ start: at(2026, 11, 20, 20), value: 480000 }, { start: now, value: 497777 }];
        worthMonths({ points, figuresFor, accounts, now, firstMonth: '2026-10' });
        expect(calls[0]).toEqual(['2026-12', at(2026, 11, 20, 20), now]);
        expect(calls[1]).toEqual(['2026-11', at(2026, 11, 1, 0), at(2026, 11, 20, 20)]);
    });

    test('real start and end: Other changes is what the parts do not explain, and it all adds up exactly', () => {
        const points = [{ start: at(2026, 11, 30, 20), value: 480000 }, { start: now, value: 497777 }];
        const [dec, nov] = worthMonths({ points, figuresFor, accounts, now, firstMonth: '2026-10' });
        expect(dec.est).toBe(false);
        expect(dec.start).toEqual({ value: 480000, at: at(2026, 11, 30, 20), est: false });
        expect(dec.parts).toEqual({ profit: 20000, personal: 3000, withdrawals: 5000, flows: 0 });
        expect(dec.other).toBe(497777 - 480000 - 12000);
        expect(sumUp(dec)).toBe(dec.end.value);
        // November ends at its last real point, starts estimated
        expect(nov.end.est).toBe(false);
        expect(nov.start.est).toBe(true);
        expect(sumUp(nov)).toBe(nov.end.value);
    });

    test('going back stops at a month whose figures are not known; nothing is estimated past it', () => {
        const points = [{ start: now, value: 520000 }];
        const months = worthMonths({ points, figuresFor: (k) => (k === '2026-11' ? null : figures[k]), accounts, now, firstMonth: '2026-10' });
        expect(months.map(m => m.key)).toEqual(['2026-12']);
    });

    test('a month with real ends but no figures: the whole change is Other changes', () => {
        const points = [{ start: at(2026, 11, 30), value: 100 }, { start: now, value: 250 }];
        const [dec] = worthMonths({ points, figuresFor: () => null, now, firstMonth: '2026-11' });
        expect(dec.parts).toBeNull();
        expect(dec.other).toBe(150);
        expect(sumUp(dec)).toBe(250);
    });

    test('M15-SPAN: two months added up, start of one to end of the other, either order; estimated said', () => {
        const points = [{ start: at(2026, 11, 30, 20), value: 480000 }, { start: now, value: 497777 }];
        const months = worthMonths({ points, figuresFor, accounts, now, firstMonth: '2026-10' });
        const span = worthSpan(months, '2026-12', '2026-10');
        expect(span.from).toBe('2026-10');
        expect(span.months).toBe(3);
        expect(span.start).toBe(months[2].start);
        expect(span.end.value).toBe(497777);
        expect(span.parts.profit).toBe(20000 + 40000 + 30000);
        expect(span.parts.flows).toBe(7500);
        expect(span.est).toBe(true);
        expect(span.other).toBe(months.reduce((s, m) => s + m.other, 0));
        expect(sumUp(span)).toBe(span.end.value);
        expect(worthSpan(months, '2026-12', '2026-12').est).toBe(false);
        expect(worthSpan(months, '2025-01', '2026-12')).toBeNull();
        // A month missing between the two: its lines are not known for the span; it still adds up through Other changes
        const gap = worthSpan(months.filter(m => m.key !== '2026-11'), '2026-10', '2026-12');
        expect(gap.parts).toBeNull();
        expect(sumUp(gap)).toBe(gap.end.value);
    });

    test('the line: estimated month starts as a dashed series joined to the first real point; bars add up to the change', () => {
        const real = [{ key: 'w:2026-12-13', start: at(2026, 12, 8), end: at(2026, 12, 8), value: 500000 }, { key: 'now', start: now, end: now, value: 520000 }];
        const months = worthMonths({ points: real, figuresFor, accounts, now, firstMonth: '2026-10' });
        const line = worthLinePoints(real, months);
        expect(line.estimated).toBe(true);
        expect(line.points.map(p => p.key)).toEqual(['e:2026-10', 'e:2026-11', 'e:2026-12', 'w:2026-12-13', 'now']);
        expect(line.points[3]).toMatchObject({ values: { worth: 500000, est: 500000 }, join: ['est'] });
        expect(line.points.filter(p => p.est).every(p => p.values.worth === undefined)).toBe(true);
        // No estimates: only the real points, unchanged
        expect(worthLinePoints(real, []).points.map(p => p.values)).toEqual([{ worth: 500000 }, { worth: 520000 }]);
        const bars = worthWhyBars(months);
        expect(bars.map(b => b.key)).toEqual(['2026-10', '2026-11', '2026-12']);
        bars.forEach((b, i) => {
            const total = Object.values(b.values).reduce((s, v) => s + v, 0);
            expect(total).toBe([...months].reverse()[i].change);
            expect(b.gran).toBe('month');
            expect(monthKeyOf(b.start)).toBe(b.key);
        });
    });
});
