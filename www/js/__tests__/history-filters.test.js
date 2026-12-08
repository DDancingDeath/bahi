/**
 * @fileoverview #160: History type filter, IST date-range presets, search
 * and the remembered session filter (pure helpers).
 * Timezone is pinned to Asia/Kolkata in jest.config.js.
 */

import {
    billDateOf, billTimeMs, matchesHistoryType, resolveHistoryRange, isBillInRange,
    matchesHistorySearch, filterHistoryBills, normalizeHistoryFilter, formatHistoryRange,
    validateCustomRange, olderMonthsToLoad, normalizeHistoryTab, historyListTotal, historyKindOf, historyFilterCount,
    historyGrouper, historyGroupTotals, dayBookSpan
} from '../utils/history-filters.js';

const local = (y, m, d, h = 0, min = 0) => new Date(y, m - 1, d, h, min).getTime();

describe('billDateOf', () => {
    test('prefers the numeric timestamp, then date, then createdAt', () => {
        expect(billTimeMs({ timestamp: 5, date: '01/01/2020' })).toBe(5);
        expect(billTimeMs({ date: '2026-10-21T18:45:00.000Z' })).toBe(Date.UTC(2026, 9, 21, 18, 45));
        expect(billTimeMs({ createdAt: { seconds: 10, nanoseconds: 0 } })).toBe(10000);
        expect(billDateOf({})).toBeNull();
    });

    test('legacy DD/MM/YYYY en-IN dates are day-first', () => {
        expect(billTimeMs({ date: '03/10/2026, 11:30:00 pm' })).toBe(local(2026, 10, 3, 23, 30));
        expect(billTimeMs({ date: '25/12/2025' })).toBe(local(2025, 12, 25));
    });
});

describe('matchesHistoryType', () => {
    const p = { type: 'purchase' };
    const r = { type: 'retail' };
    const w = { type: 'wholesale' };
    test.each([
        ['all', [true, true, true]],
        ['purchase', [true, false, false]],
        ['retail', [false, true, false]],
        ['wholesale', [false, false, true]],
        ['sale', [false, true, true]]
    ])('%s', (type, expected) => {
        expect([p, r, w].map(b => matchesHistoryType(b, type))).toEqual(expected);
    });
});

describe('resolveHistoryRange (IST)', () => {
    // Thursday 22 Oct 2026, 00:30 IST (= 21 Oct 19:00 UTC: a UTC-based day would be wrong)
    const now = new Date(2026, 9, 22, 0, 30);

    test('today / yesterday use local midnight', () => {
        expect(resolveHistoryRange('today', now)).toEqual({ from: local(2026, 10, 22), to: local(2026, 10, 23) });
        expect(resolveHistoryRange('yesterday', now)).toEqual({ from: local(2026, 10, 21), to: local(2026, 10, 22) });
    });

    test('this week starts on Monday (also when today is Sunday)', () => {
        expect(resolveHistoryRange('week', now).from).toBe(local(2026, 10, 19));
        expect(resolveHistoryRange('week', new Date(2026, 9, 25, 21)).from).toBe(local(2026, 10, 19));
        expect(resolveHistoryRange('week', new Date(2026, 9, 19, 0, 1)).from).toBe(local(2026, 10, 19));
    });

    test('this month / last month, across a year boundary', () => {
        expect(resolveHistoryRange('month', now)).toEqual({ from: local(2026, 10, 1), to: local(2026, 11, 1) });
        expect(resolveHistoryRange('lastMonth', now)).toEqual({ from: local(2026, 9, 1), to: local(2026, 10, 1) });
        expect(resolveHistoryRange('lastMonth', new Date(2027, 0, 5))).toEqual({ from: local(2026, 12, 1), to: local(2027, 1, 1) });
    });

    test('custom range is inclusive, swaps reversed dates, allows open ends', () => {
        expect(resolveHistoryRange('custom', now, { from: '2026-10-05', to: '2026-10-01' }))
            .toEqual({ from: local(2026, 10, 1), to: local(2026, 10, 6) });
        expect(resolveHistoryRange('custom', now, { from: '2026-10-05' })).toEqual({ from: local(2026, 10, 5), to: null });
        expect(resolveHistoryRange('custom', now, { from: 'junk', to: '' })).toEqual({ from: null, to: null });
    });

    test('all = unbounded', () => {
        expect(resolveHistoryRange('all', now)).toEqual({ from: null, to: null });
    });
});

describe('isBillInRange', () => {
    const today = resolveHistoryRange('today', new Date(2026, 9, 22, 12));
    test('a bill at 23:59 IST is today, 00:00 next day is not', () => {
        expect(isBillInRange({ timestamp: local(2026, 10, 22, 23, 59) }, today)).toBe(true);
        expect(isBillInRange({ timestamp: local(2026, 10, 23) }, today)).toBe(false);
        expect(isBillInRange({ date: '22/10/2026, 12:05:00 am' }, today)).toBe(true);
        expect(isBillInRange({ date: '21/10/2026, 11:59:00 pm' }, today)).toBe(false);
    });

    test('bills without a date only show for All dates', () => {
        expect(isBillInRange({}, today)).toBe(false);
        expect(isBillInRange({}, { from: null, to: null })).toBe(true);
    });
});

describe('filterHistoryBills', () => {
    const bills = [
        { id: 'a', type: 'purchase', billNumber: 'P1', customerName: 'Ram', timestamp: local(2026, 10, 20), items: [{ name: 'Wheat' }] },
        { id: 'b', type: 'retail', billNumber: 'S1', customerName: 'Shyam', date: '22/10/2026, 9:00:00 am', items: [{ name: 'Rice' }] },
        { id: 'c', type: 'wholesale', billNumber: 'W1', customerName: 'Ram', date: '21/10/2026, 6:00:00 pm', items: [{ name: 'Wheat' }] },
        { id: 'd', type: 'wholesale', billNumber: 'W0', customerName: 'Old', timestamp: local(2026, 8, 1), items: [] }
    ];

    test('type + range + search combine; newest first', () => {
        const thisWeek = resolveHistoryRange('week', new Date(2026, 9, 22, 10));
        expect(filterHistoryBills(bills, { type: 'all', range: thisWeek }).map(b => b.id)).toEqual(['b', 'c', 'a']);
        expect(filterHistoryBills(bills, { type: 'wholesale', range: thisWeek }).map(b => b.id)).toEqual(['c']);
        expect(filterHistoryBills(bills, { type: 'all', range: thisWeek, search: 'wheat' }).map(b => b.id)).toEqual(['c', 'a']);
        expect(filterHistoryBills(bills, { type: 'wholesale' }).map(b => b.id)).toEqual(['c', 'd']);
    });

    test('search matches bill number, customer and item', () => {
        expect(matchesHistorySearch(bills[0], 'p1')).toBe(true);
        expect(matchesHistorySearch(bills[1], 'SHYAM')).toBe(true);
        expect(matchesHistorySearch(bills[1], 'rice')).toBe(true);
        expect(matchesHistorySearch(bills[1], 'wheat')).toBe(false);
        expect(matchesHistorySearch({ id: 12345, items: [{}] }, '123')).toBe(true);
    });

    describe('item names in both languages, by itemId (2026-12-04)', () => {
        const items = [
            { id: 'ch', name: 'Chaval', hindiName: 'चावल' },
            { id: 'mz', name: 'Mazdoori Bag', hindiName: 'मज़दूरी बोरी' },
            { id: 'rn', name: 'Basmati', hindiName: 'बासमती' }
        ];
        const list = [
            { id: 'x', type: 'purchase', timestamp: 1, items: [{ itemId: 'ch', name: 'Chaval' }] },
            { id: 'y', type: 'purchase', timestamp: 2, items: [{ name: 'चावल' }] },
            { id: 'z', type: 'purchase', timestamp: 3, items: [{ itemId: 'rn', name: 'Old Rice' }] },
            { id: 'm', type: 'purchase', timestamp: 4, items: [{ itemId: 'mz', name: 'Mazdoori Bag' }] }
        ];
        const ids = (search) => filterHistoryBills(list, { search, items }).map(b => b.id).sort();

        test('a Hindi search finds an English-stored line, an English one a Hindi-stored line', () => {
            expect(ids('चावल')).toEqual(['x', 'y']);
            expect(ids('chaval')).toEqual(['x', 'y']);
            expect(ids('  CHAVAL ')).toEqual(['x', 'y']);
        });

        test('a renamed item is found by its new names and its stored old name', () => {
            expect(ids('basmati')).toEqual(['z']);
            expect(ids('बासमती')).toEqual(['z']);
            expect(ids('old rice')).toEqual(['z']);
        });

        test('nukta-insensitive, NFC and spaces collapsed', () => {
            expect(ids('मजदूरी')).toEqual(['m']);
            expect(ids('म\u091C\u093Cदूरी   बोरी')).toEqual(['m']);
        });

        test('without the catalogue only the stored name matches; party search unchanged', () => {
            expect(filterHistoryBills(list, { search: 'चावल' }).map(b => b.id)).toEqual(['y']);
            expect(matchesHistorySearch({ customerName: 'Ram', items: [] }, 'ram')).toBe(true);
        });
    });
});

describe('normalizeHistoryFilter / formatHistoryRange', () => {
    test('restores a saved filter and rejects junk', () => {
        expect(normalizeHistoryFilter('{"type":"retail","preset":"custom","from":"2026-10-01","to":"bad"}'))
            .toEqual({ type: 'sale', kind: 'all', preset: 'custom', from: '2026-10-01', to: '' });
        expect(normalizeHistoryFilter('not json')).toEqual({ type: 'purchase', kind: 'all', preset: 'all', from: '', to: '' });
        expect(normalizeHistoryFilter({ type: 'x', kind: 'x', preset: 'y' })).toEqual({ type: 'purchase', kind: 'all', preset: 'all', from: '', to: '' });
        expect(normalizeHistoryFilter({ preset: 'custom', from: '0202-08-03', to: '1999-12-31' }))
            .toEqual({ type: 'purchase', kind: 'all', preset: 'custom', from: '', to: '' });
        expect(normalizeHistoryFilter({ type: 'sale', kind: 'retail' })).toMatchObject({ type: 'sale', kind: 'retail' });
    });

    test('History tabs are Purchase | Sale (2026-12-04); the old Wholesale tab is Sale with Type = Wholesale', () => {
        expect(['purchase', 'sale', 'retail', 'all', 'wholesale', undefined].map(normalizeHistoryTab))
            .toEqual(['purchase', 'sale', 'sale', 'purchase', 'sale', 'purchase']);
        expect(['wholesale', 'sale', 'retail', undefined].map(historyKindOf)).toEqual(['wholesale', null, null, null]);
        expect(normalizeHistoryFilter('{"type":"wholesale","preset":"all"}')).toMatchObject({ type: 'sale', kind: 'wholesale' });
    });

    test('the Filters badge counts the filters not at their default', () => {
        expect(historyFilterCount({ preset: 'all', kind: 'all' })).toBe(0);
        expect(historyFilterCount({ preset: 'month', kind: 'all' })).toBe(1);
        expect(historyFilterCount({ preset: 'all', kind: 'wholesale' }, { voidedOn: false })).toBe(1);
        expect(historyFilterCount({ preset: 'custom', kind: 'retail' }, { voidedOn: true })).toBe(3);
    });

    test('label uses the app date (DATE-TEXT) and the inclusive end day', () => {
        const now = new Date(2026, 9, 22);
        expect(formatHistoryRange(resolveHistoryRange('today', now))).toBe('22 Oct 2026');
        expect(formatHistoryRange(resolveHistoryRange('lastMonth', now))).toBe('1 Sep 2026 – 30 Sep 2026');
        expect(formatHistoryRange({ from: null, to: null })).toBe('');
    });
});

describe('validateCustomRange / olderMonthsToLoad (quota guard)', () => {
    const now = new Date(2026, 9, 22, 1, 0);
    test('a year being typed (0002 → 0020 → 0202 → 2026) is rejected until complete', () => {
        for (const partial of ['0002-08-03', '0020-08-03', '0202-08-03']) {
            expect(validateCustomRange(partial, '', now).ok).toBe(false);
        }
        expect(validateCustomRange('2026-08-03', '', now)).toEqual({ ok: true, from: '2026-08-03', to: '' });
    });

    test('before 2020, after tomorrow, invalid and empty are rejected with a hint', () => {
        expect(validateCustomRange('2019-12-31', '', now).error).toBe('Dates before 2020 are not allowed');
        expect(validateCustomRange('2020-01-01', '2026-10-23', now).ok).toBe(true);
        expect(validateCustomRange('', '2026-10-24', now).error).toBe('Date is in the future');
        expect(validateCustomRange('2026-02-31', '', now).ok).toBe(false);
        expect(validateCustomRange('', '', now).ok).toBe(false);
    });

    test('months older than the loaded window', () => {
        const window = local(2026, 9, 1);
        expect(olderMonthsToLoad(local(2026, 9, 15), window)).toBe(0);
        expect(olderMonthsToLoad(local(2026, 8, 20), window)).toBe(1);
        expect(olderMonthsToLoad(local(2026, 1, 1), window)).toBe(8);
        expect(olderMonthsToLoad(local(2020, 1, 1), 0)).toBe(0);
    });
});

test('historyListTotal: the list total and its open dues (voided and cleared bills owe nothing, U-73)', () => {
    const bills = [
        { total: 100, payment: { cash: 60, online: 0, due: 40 } },
        { total: 50, payment: { cash: 0, online: 0, due: 50 }, cleared: true },
        { total: 70, payment: { cash: 0, online: 0, due: 70 }, voided: true },
        { total: 30, payment: { cash: 30, online: 0, due: 0 } }
    ];
    expect(historyListTotal(bills)).toMatchObject({ count: 4, due: 40 });
    expect(historyListTotal([])).toMatchObject({ count: 0, total: 0, due: 0 });
});
describe('historyGrouper (2026-12-04 date groups, IST, weeks from Monday)', () => {
    const wed = new Date(2026, 11, 2, 10); // Wed 2 Dec 2026; the week began Mon 30 Nov
    const keyOf = (now, ms) => historyGrouper(now)(ms).key;

    test('today, yesterday, this week, this month, months of this year, then years', () => {
        const g = historyGrouper(wed);
        expect(g(local(2026, 12, 2, 0, 0))).toEqual({ key: 'today', label: 'Today' });
        expect(g(local(2026, 12, 1, 23, 59)).label).toBe('Yesterday');
        expect(g(local(2026, 12, 1, 0, 0)).key).toBe('yesterday');
        expect(g(local(2026, 11, 30, 0, 0))).toEqual({ key: 'week', label: 'This week' });
        expect(g(local(2026, 11, 29, 23, 59))).toEqual({ key: 'm10', label: 'Nov 2026' });
        expect(g(local(2026, 1, 1))).toEqual({ key: 'm0', label: 'Jan 2026' });
        expect(g(local(2025, 12, 31, 23, 59))).toEqual({ key: 'y2025', label: '2025' });
        expect(g(local(2024, 6, 1)).label).toBe('2024');
        expect(g(null).key).toBe('none');
    });

    test('IST midnight, not UTC: 00:01 IST is today although it is still yesterday in UTC', () => {
        expect(keyOf(wed, Date.UTC(2026, 11, 1, 18, 31))).toBe('today');
        expect(keyOf(wed, Date.UTC(2026, 11, 1, 18, 29))).toBe('yesterday');
    });

    test('This week excludes today and yesterday; This month excludes the week', () => {
        const fri = new Date(2026, 11, 18, 9); // week from Mon 14 Dec
        expect(keyOf(fri, local(2026, 12, 17, 8))).toBe('yesterday');
        expect(keyOf(fri, local(2026, 12, 14, 0))).toBe('week');
        expect(keyOf(fri, local(2026, 12, 13, 23, 59))).toBe('month');
        expect(keyOf(fri, local(2026, 12, 1))).toBe('month');
        expect(keyOf(fri, local(2026, 11, 30, 23))).toBe('m10');
        const mon = new Date(2026, 11, 14, 10); // Sunday is yesterday, not this week
        expect(keyOf(mon, local(2026, 12, 13, 12))).toBe('yesterday');
        expect(keyOf(mon, local(2026, 12, 12, 12))).toBe('month');
    });

    test('historyGroupTotals: count, total and due per group, newest group first', () => {
        const groupOf = (b) => historyGrouper(wed)(b.timestamp);
        const totals = historyGroupTotals([
            { timestamp: local(2026, 12, 2, 9), total: 100, payment: { due: 0 } },
            { timestamp: local(2026, 12, 2, 8), total: 250, payment: { due: 50 } },
            { timestamp: local(2025, 3, 1), total: 40, payment: { due: 0 } }
        ], groupOf);
        expect([...totals.keys()]).toEqual(['today', 'y2025']);
        expect(totals.get('today')).toEqual({ label: 'Today', sum: { count: 2, total: 350, unknown: 0, due: 50 } });
        expect(totals.get('y2025').sum).toEqual({ count: 1, total: 40, unknown: 0, due: 0 });
    });
});

describe('dayBookSpan (D-044: History › Print or share)', () => {
    const now = new Date(2026, 11, 8, 15);
    test('the days shown, never past today; All dates or no start is one day', () => {
        expect(dayBookSpan(resolveHistoryRange('yesterday', now), now)).toEqual({ first: '2026-12-07', last: '2026-12-07' });
        expect(dayBookSpan(resolveHistoryRange('month', now), now)).toEqual({ first: '2026-12-01', last: '2026-12-08' });
        expect(dayBookSpan(resolveHistoryRange('lastMonth', now), now)).toEqual({ first: '2026-11-01', last: '2026-11-30' });
        expect(dayBookSpan(resolveHistoryRange('all', now), now)).toEqual({ first: '2026-12-08', last: '2026-12-08' });
        expect(dayBookSpan(resolveHistoryRange('custom', now, { to: '2026-11-20' }), now)).toEqual({ first: '2026-11-20', last: '2026-11-20' });
        expect(dayBookSpan(resolveHistoryRange('custom', now, { from: '2026-12-20' }), now)).toEqual({ first: '2026-12-20', last: '2026-12-20' });
    });
});
