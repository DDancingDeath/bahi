/**
 * M5 (calc review 9 Dec, D-076): rate trends stay in line when an older bill is edited or voided, without a
 * rebuild or bill reads; the month carried over from the old app is rebuilt with this app's bills since the cut.
 */
import {
    billsToYearDocs, planStatsDelta, statsDeltaIds, itemFrequencyDelta, planCarriedRebuild, carriedBucket, istDayStartMs, finalizeStats, aggregateBills
} from '../utils/rate-trends.js';

const items = [{ id: 'rice', name: 'Rice' }, { id: 'dal', name: 'Dal' }];
const ist = (day, h = 10) => istDayStartMs(day) + h * 3600000;
const purchase = (id, day, lines, extra = {}) => ({ id, timestamp: ist(day), date: day, items: lines.map(([itemId, qty, rate]) => ({ itemId, qty, rate, total: qty * rate })), ...extra });
const win = { fromMonth: '2026-11', fromWeek: '2026-10-26' };
const asStored = (docs) => Object.entries(docs).map(([id, d]) => ({ id, ...d }));

describe('M5: an older bill edited or voided updates its rateStats buckets (no rebuild)', () => {
    const sep = purchase('p1', '2026-09-10', [['rice', 500, 10]]);
    const other = purchase('p2', '2026-09-12', [['rice', 10, 12]]);
    const stored = () => asStored(billsToYearDocs({ purchase: [sep, other] }, items));

    test('voiding the 500 kg Sep purchase leaves Sep at 10 kg (was 510 for good)', () => {
        const writes = planStatsDelta(stored(), sep, { ...sep, voided: true }, 'purchase', items, win);
        expect(writes.map(w => w.id)).toEqual(['rice_2026']);
        const sepMonth = writes[0].data.months['m2026-09'];
        expect(sepMonth.purchase).toMatchObject({ kg: 10, amount: 120, avg: 12, bills: 1 });
        expect(sepMonth.bills).toBe(1);
        // As rebuilding from the remaining bills, but min / max only widen: the removed ₹10 line's min stays until a rebuild
        const rebuilt = billsToYearDocs({ purchase: [other] }, items).rice_2026.months['m2026-09'];
        expect({ ...sepMonth.purchase, min: rebuilt.purchase.min }).toEqual(rebuilt.purchase);
        expect(sepMonth.purchase.min).toBe(10);
    });

    test('an edit moves the kg; a new item gets its bucket; buckets in the roll-forward window are left alone', () => {
        const edited = { ...sep, items: [{ itemId: 'rice', qty: 300, rate: 10, total: 3000 }, { itemId: 'dal', qty: 50, rate: 60, total: 3000 }] };
        const docs = [...stored(), { id: 'dal_2026', itemId: 'dal', year: '2026', weeks: {}, months: {} }];
        const writes = planStatsDelta(docs, sep, edited, 'purchase', items, win);
        const byId = Object.fromEntries(writes.map(w => [w.id, w.data]));
        expect(byId.rice_2026.months['m2026-09'].purchase).toMatchObject({ kg: 310, bills: 2 });
        expect(byId.dal_2026.months['m2026-09'].purchase).toMatchObject({ kg: 50, avg: 60, bills: 1 });
        const nov = purchase('p3', '2026-11-20', [['rice', 40, 11]]);
        expect(planStatsDelta(asStored(billsToYearDocs({ purchase: [nov] }, items)), nov, { ...nov, voided: true }, 'purchase', items, win)).toEqual([]);
        expect(statsDeltaIds(sep, edited, 'purchase', items)).toEqual(['dal_2026', 'rice_2026']);
    });

    test('no stored history: nothing written; voided away completely: the bucket is dropped', () => {
        expect(planStatsDelta([], sep, { ...sep, voided: true }, 'purchase', items, win)).toEqual([]);
        const only = asStored(billsToYearDocs({ purchase: [sep] }, items));
        const data = planStatsDelta(only, sep, null, 'purchase', items, win)[0].data;
        expect(data.months['m2026-09']).toBeUndefined();
    });

    test('a carried history\'s cut buckets change only once rebuilt (they keep the carried part)', () => {
        const cut = { month: '2026-09', week: '2026-09-07' };
        expect(planStatsDelta(stored(), sep, { ...sep, voided: true }, 'purchase', items, win, cut)).toEqual([]);
        const rebuilt = stored();
        rebuilt[0].months['m2026-09'] = carriedBucket(rebuilt[0].months['m2026-09'], null);
        const w = planStatsDelta(rebuilt, sep, { ...sep, voided: true }, 'purchase', items, win, cut)[0].data.months['m2026-09'];
        expect(w.purchase.kg).toBe(10);
        expect(w.carried.purchase.kg).toBe(510);
    });

    test('itemFrequency: a void takes the bill\'s score back; an edit only the difference; wholesale kg read from quantity', () => {
        expect(itemFrequencyDelta([{ itemId: 'rice', qty: 40 }], null)).toEqual({ rice: { score: -104, count: -1 } });
        expect(itemFrequencyDelta([{ itemId: 'rice', qty: 40 }], [{ itemId: 'rice', qty: 60 }])).toEqual({ rice: { score: 2, count: 0 } });
        expect(itemFrequencyDelta([{ itemId: 'rice', qty: 40 }], [{ itemId: 'rice', qty: 40 }])).toEqual({});
        expect(itemFrequencyDelta(null, [{ itemId: 'dal', quantity: 100 }])).toEqual({ dal: { score: 110, count: 1 } });
    });
});

describe('M5: the carried-over month rebuilt with this app\'s bills since the cut', () => {
    // Carried from the old app on 15 Nov 2026 12:00 IST: 50 kg in 1–15 Nov; this app's bill of 40 kg on 20 Nov
    const at = istDayStartMs('2026-11-15') + 12 * 3600000;
    const cut = { month: '2026-11', week: '2026-11-09' };
    const carried = asStored(billsToYearDocs({ retail: [purchase('old', '2026-11-03', [['rice', 50, 20]])] }, items));
    const newer = purchase('s1', '2026-11-20', [['rice', 40, 22]]);
    const computed = finalizeStats(aggregateBills({ retail: [newer] }, items, { fromMs: at }));

    test('Nov = 50 carried + 40 new = 90 kg; rebuilt again it stays 90', () => {
        const writes = planCarriedRebuild(carried, computed, cut);
        const nov = writes[0].data.months['m2026-11'];
        expect(nov.retail).toMatchObject({ kg: 90, amount: 1880, min: 20, max: 22, bills: 2 });
        expect(nov.carried.retail.kg).toBe(50);
        const again = planCarriedRebuild([{ id: writes[0].id, ...writes[0].data }], computed, cut);
        expect(again).toEqual([]);
        // The cut week had nothing new: kept as carried, marked once
        expect(writes[0].data.weeks['w2026-11-09'] ?? null).toBeNull();
    });
});
