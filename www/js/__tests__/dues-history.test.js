/**
 * @fileoverview Dues history (DUE-HIST, D-125): every line type from bills already loaded (payments part and full,
 * "· cleared", clears, write-offs with the reason, added dues and old-app openings, advances used, bill edits that
 * moved the due, merges, deleted bills with a due, today's session legs), newest first, a missing recordedBy left out,
 * the Activity filters and sums (= Today's T13–T16), the "Load older" and "Show bill edits" checks, and the parity of
 * every sentence with the owners' Dues changes notification (dueChangeText).
 */
import {
    asDueChange, duesEventText, duesHistory, duesHistoryTotal, editKey, editsToLoad, isMergeEdit, listTypes, matchesDuesFilter, oldestOpenDue
} from '../utils/dues-history.js';
import { dueChangeText } from '../utils/due-change.js';
import { todaySummary } from '../utils/calc/today.js';

const DAY = new Date(2026, 11, 22, 0, 0, 0).getTime();
const at = (h, m = 0, dayOffset = 0) => new Date(2026, 11, 22 + dayOffset, h, m).getTime();
/** Every line but New due (Activity's All, a person's History). */
const all = (lines) => lines.filter(e => matchesDuesFilter(e, 'all'));

/** A retail bill of ₹5,000, ₹1,000 paid at the save, then a part payment and a last one that cleared it. */
function partThenFull() {
    return {
        id: 'r1', billNumber: 'R-12', customerName: 'Ramesh', date: '2026-12-20', timestamp: at(9, 0, -2), createdByName: 'Asha',
        total: 5000, payment: { cash: 4000, online: 1000, due: 0, total: 5000 },
        payments: [
            { id: 'p1', amount: 2000, cash: 2000, online: 0, at: at(10), recordedBy: 'Ravi' },
            { id: 'p2', amount: 2000, cash: 1000, online: 1000, at: at(11), recordedBy: 'Unknown' }
        ]
    };
}

describe('lines from a bill', () => {
    test('a part payment says what is still due, the last one says "· cleared"; newest first; no name when not recorded', () => {
        const lines = duesHistory({ bills: { retail: [partThenFull()] }, list: 'sale' });
        expect(lines.map(e => [e.action, e.amount, e.left, e.method, e.by])).toEqual([
            ['paid', 2000, 0, 'split', ''],
            ['paid', 2000, 2000, 'cash', 'Ravi']
        ]);
        expect(duesEventText(lines[1]).en).toBe('Received ₹2,000 from Ramesh (cash) · ₹2,000 still due');
        expect(duesEventText(lines[0]).en).toBe('Received ₹2,000 from Ramesh (cash + online) · cleared');
        expect(duesEventText(lines[0]).hi).toBe('Ramesh से ₹2,000 लिए (नकद + ऑनलाइन) · चुकता');
        expect(lines[0]).toMatchObject({ billId: 'r1', billNo: 'R-12', billType: 'retail', list: 'sale', open: true });
        expect(matchesDuesFilter(lines[0], 'cleared')).toBe(true);
        expect(matchesDuesFilter(lines[1], 'cleared')).toBe(false);
    });

    test('Purchases: "Paid {party}" wording and the purchase list only', () => {
        const bill = { ...partThenFull(), id: 'p9', customerName: 'Mohan' };
        const lines = duesHistory({ bills: { purchase: [bill], retail: [partThenFull()] }, list: 'purchase' });
        expect(lines.every(e => e.list === 'purchase')).toBe(true);
        expect(duesEventText(lines[1]).en).toBe('Paid Mohan ₹2,000 (cash) · ₹2,000 still due');
        expect(duesEventText(lines[1]).hi).toBe('Mohan को ₹2,000 दिए (नकद) · ₹2,000 बाकी');
    });

    test('Mark as cleared / Clear due / Complete all due (settlesDue) is a Cleared line; an old mark-cleared without a payment too', () => {
        const cleared = {
            id: 'r2', billNumber: 'R-13', customerName: 'Sita', timestamp: at(8), total: 900, payment: { cash: 900, online: 0, due: 0 },
            payments: [{ id: 'c1', amount: 900, at: at(12), recordedBy: 'Ravi', settlesDue: true }]
        };
        const marked = {
            id: 'r3', billNumber: 'R-14', customerName: 'Sita', timestamp: at(7), total: 300, payment: { cash: 0, online: 0, due: 300 },
            cleared: true, clearedAt: new Date(at(13)).toISOString(), clearedByName: 'Gita'
        };
        const lines = duesHistory({ bills: { retail: [cleared, marked] }, list: 'sale' });
        expect(lines.map(e => [e.action, e.amount, e.by, e.cash + e.online])).toEqual([['cleared', 300, 'Gita', 0], ['cleared', 900, 'Ravi', 900]]);
        expect(duesEventText(lines[1]).en).toBe("Cleared Sita's due ₹900 (cash)");
        expect(duesEventText(lines[0]).en).toBe("Cleared Sita's due ₹300");
        // Money moved only by the settling payment: Received counts it, the mark does not
        expect(lines.filter(e => matchesDuesFilter(e, 'received')).map(e => e.amount)).toEqual([900]);
    });

    test('a write-off is a loss with its reason and who wrote it off', () => {
        const bill = {
            id: 'r4', billNumber: 'R-15', customerName: 'Kalu', timestamp: at(6, 0, -40), total: 700, payment: { cash: 0, online: 0, due: 0, writtenOff: 700 },
            cleared: true, payments: [{ id: 'w1', kind: 'writeOff', amount: 700, reason: 'Not paid for a long time', at: at(14), recordedBy: 'Ravi' }]
        };
        const [line] = duesHistory({ bills: { retail: [bill] }, list: 'sale' });
        expect(line).toMatchObject({ action: 'written_off', amount: 700, reason: 'Not paid for a long time', by: 'Ravi' });
        expect(duesEventText(line).en).toBe("Wrote off Kalu's ₹700 as loss");
        expect(matchesDuesFilter(line, 'written_off')).toBe(true);
        expect(matchesDuesFilter(line, 'received')).toBe(false);
    });

    test('a due added on Dues (D-107), an old-app OPENING as "Opening balance", and an advance used on a purchase bill', () => {
        const advance = {
            id: 'a1', customerName: 'Hari', timestamp: at(9, 0, -5), total: 3000, addedDue: { mode: 'cash', note: 'Seed money' },
            createdByName: 'Owner', payment: { cash: 0, online: 0, due: 1000 },
            payments: [{ id: 'adj_1', kind: 'adjust', amount: 2000, cash: 0, online: 0, at: at(15), byName: 'Ravi', with: 'pu1' }]
        };
        const opening = { id: 'o1', billNumber: 'OLD-7', customerName: 'Hari', timestamp: at(9, 0, -300), total: 450, openingBalance: { amount: 450 }, payment: { due: 450 } };
        const purchase = { id: 'pu1', billNumber: 'P-31', customerName: 'Hari', timestamp: at(15), total: 2500, payment: { cash: 500, online: 0, due: 0 } };
        const lines = duesHistory({ bills: { retail: [advance, opening], purchase: [purchase] }, list: 'sale' });
        expect(lines.map(e => e.action)).toEqual(['adjusted', 'added', 'opening']);
        expect(lines[0]).toMatchObject({ amount: 2000, withBillNo: 'P-31', by: 'Ravi', left: 1000 });
        expect(duesEventText(lines[0]).en).toBe("Adjusted ₹2,000 of Hari's advance on a purchase bill · ₹1,000 still due");
        expect(lines[1]).toMatchObject({ amount: 3000, mode: 'cash', note: 'Seed money', by: 'Owner' });
        expect(duesEventText(lines[1]).en).toBe('Added a due: Hari owes ₹3,000');
        expect(duesEventText(lines[2]).en).toBe('Opening balance: Hari ₹450');
        expect(duesEventText(lines[2]).hi).toBe('शुरुआती बाकी: Hari ₹450');
        expect(lines.filter(e => matchesDuesFilter(e, 'added')).map(e => e.action)).toEqual(['added', 'opening']);
    });

    test('a deleted bill (VOID) that had a due; none for one without a due', () => {
        const voided = { id: 'v1', billNumber: 'R-20', customerName: 'Ramesh', total: 800, payment: { cash: 300, due: 500 }, voided: true, voidedAt: at(16), voidedByName: 'Ravi', voidReason: 'Wrong party' };
        const paid = { ...voided, id: 'v2', payment: { cash: 800, due: 0 } };
        const lines = duesHistory({ bills: {}, voided: { retail: [voided, paid] }, list: 'sale' });
        expect(lines).toHaveLength(1);
        expect(lines[0]).toMatchObject({ action: 'bill_deleted', amount: 500, by: 'Ravi', reason: 'Wrong party', open: false });
        expect(duesEventText(lines[0]).en).toBe("Deleted Ramesh's bill R-20 with ₹500 due");
        expect(matchesDuesFilter(lines[0], 'edited')).toBe(true);
    });
});

describe('edit records loaded on a tap', () => {
    const bill = { id: 'r5', billNumber: 'R-30', customerName: 'Anil Bhaiya Aadhat', timestamp: at(8, 0, -3), total: 2000, payment: { cash: 0, due: 2000 }, editCount: 3 };
    const edits = [
        { n: 1, at: { seconds: at(9, 0, -2) / 1000 }, byName: 'Ravi', reason: 'Rate fixed', fields: { payment: { before: { cash: 0, due: 2500 }, after: { cash: 0, due: 2000 } } } },
        { n: 2, at: at(10, 0, -2), byName: 'Ravi', reason: '', fields: { comments: { before: '', after: 'x' }, payment: { before: { due: 2000 }, after: { due: 2000 } } } },
        { n: 3, at: at(11, 0, -1), byName: 'Owner', reason: 'Merged into Anil Bhaiya Aadhat', fields: { customerName: { before: 'Anil bhaiya', after: 'Anil Bhaiya Aadhat' } } }
    ];

    test('only an edit that moved the due is a line (before → after); Merge into… is "Merged from"', () => {
        const lines = all(duesHistory({ bills: { retail: [bill] }, edits: { [editKey('retail', bill)]: edits }, list: 'sale' }));
        expect(lines.map(e => e.action)).toEqual(['merged', 'bill_edited']);
        expect(lines[1]).toMatchObject({ before: 2500, amount: 2000, by: 'Ravi', reason: 'Rate fixed' });
        expect(duesEventText(lines[1]).en).toBe("Edited Anil Bhaiya Aadhat's bill R-30: due ₹2,500 → ₹2,000");
        expect(lines[0]).toMatchObject({ from: 'Anil bhaiya', by: 'Owner', count: 1 });
        expect(duesEventText(lines[0]).en).toBe('Merged Anil bhaiya into Anil Bhaiya Aadhat (1 bill)');
        expect(isMergeEdit({ reason: 'अनिल में मिलाया', fields: { customerName: { before: 'a', after: 'सुनील' } } })).toBe(false);
        expect(isMergeEdit({ reason: 'Fixed the name', fields: { customerName: { before: 'a', after: 'Anil' } } })).toBe(false);
        expect(isMergeEdit({ reason: 'Anil में मिलाया', fields: { customerName: { before: 'a', after: 'Anil' } } })).toBe(true);
    });

    test('one merge of several bills is one line with the count', () => {
        const other = { ...bill, id: 'r6', billNumber: 'R-31' };
        const lines = all(duesHistory({
            bills: { retail: [bill, other] }, list: 'sale',
            edits: new Map([[editKey('retail', bill), [edits[2]]], [editKey('retail', other), [{ ...edits[2], at: at(11, 0, -1) + 2000 }]]])
        }));
        expect(lines).toHaveLength(1);
        expect(lines[0]).toMatchObject({ action: 'merged', count: 2, open: false, billId: '' });
        expect(duesEventText(lines[0]).hi).toBe('Anil bhaiya को Anil Bhaiya Aadhat में मिलाया (2 बिल)');
    });

    test('which bills a tap reads: edited ones of the person (or edited in the period), not loaded yet; one read per record', () => {
        const plain = { id: 'r7', customerName: 'Anil Bhaiya Aadhat', timestamp: at(8), payment: { due: 0 } };
        const someoneElse = { ...bill, id: 'r8', customerName: 'Sita', editCount: 1 };
        expect(editsToLoad({ bills: { retail: [bill, plain, someoneElse] }, list: 'sale', party: 'anil bhaiya aadhat' }))
            .toEqual({ items: [{ billType: 'retail', bill, key: editKey('retail', bill) }], reads: 3 });
        expect(editsToLoad({ bills: { retail: [bill] }, list: 'sale', party: 'anil bhaiya aadhat', edits: { [editKey('retail', bill)]: [] } }).items).toEqual([]);
        // Activity: edited in the period (editedAt); a merge (never stamped) only from a person's History
        const old = { ...someoneElse, editedAt: new Date(at(9, 0, -40)).toISOString() };
        const recent = { ...someoneElse, id: 'r9', editedAt: new Date(at(9)).toISOString() };
        expect(editsToLoad({ bills: { retail: [old, recent, bill] }, list: 'sale', from: DAY }).items.map(i => i.bill.id)).toEqual(['r9']);
        // A new edit (editCount up) needs a new read
        expect(editKey('retail', { ...bill, editCount: 4 })).not.toBe(editKey('retail', bill));
    });
});

describe('Activity: list, period, filters and sums', () => {
    test('Sales is retail + wholesale (wholesale only for a role that sees it); Retail / Wholesale alone', () => {
        expect(listTypes('sale')).toEqual(['retail', 'wholesale']);
        expect(listTypes('sale', false)).toEqual(['retail']);
        expect(listTypes('wholesale', false)).toEqual([]);
        expect(listTypes('purchase')).toEqual(['purchase']);
    });

    test('Received / New due sum to Today\'s T13 / T15 and Paid / New due to T14 / T16, with a session leg of a bill not loaded', () => {
        const now = new Date(at(18));
        const r1 = partThenFull();
        const todaysSale = { id: 'r10', billNumber: 'R-40', customerName: 'Sita', date: '2026-12-22', timestamp: at(9), total: 1200, payment: { cash: 200, online: 0, due: 600 },
            payments: [{ id: 'p10', amount: 400, cash: 0, online: 400, at: at(17) }] };
        const wholesale = { id: 'w1', billNumber: 'W-3', customerName: 'Gopal', timestamp: at(8), total: 900, payment: { cash: 0, online: 0, due: 900 } };
        const purchase = { id: 'pu2', billNumber: 'P-40', customerName: 'Mohan', timestamp: at(10), total: 5000, payment: { cash: 1000, due: 2500 },
            payments: [{ id: 'pp1', amount: 1500, cash: 1500, at: at(12) }] };
        const sample = { id: 'r11', customerName: 'Test', timestamp: at(9), total: 50, isSample: true, sample: true, payment: { due: 0 }, payments: [{ id: 'ps', amount: 50, at: at(9) }] };
        const voided = { id: 'r12', customerName: 'Sita', timestamp: at(9), total: 100, voided: true, payment: { due: 100 } };
        const sessions = [{ id: 's1', date: '2026-12-22', duePayments: [
            { id: 'p10', billType: 'retail', customer: 'Sita', cash: 0, online: 400, timestamp: new Date(at(17)).toISOString() },
            { id: 'old1', billType: 'retail', billId: 'gone', customer: 'Bhola', cash: 250, online: 0, timestamp: new Date(at(16)).toISOString(), recordedBy: 'Ravi' },
            { id: 'old2', billType: 'purchase', type: 'paid', billId: 'gone2', customer: 'Mohan', cash: 0, online: 300, timestamp: new Date(at(16)).toISOString() }
        ] }];
        const bills = { retail: [r1, todaysSale, sample], wholesale: [wholesale], purchase: [purchase] };
        const s = todaySummary({ bills: { ...bills, retail: [r1, todaysSale, sample, voided] }, sessions, today: now });
        const range = { from: DAY, to: at(0, 0, 1) };
        const sale = duesHistory({ bills, sessions, list: 'sale', ...range });
        const pay = duesHistory({ bills, sessions, list: 'purchase', ...range });
        const pick = (lines, f) => lines.filter(e => matchesDuesFilter(e, f));
        expect(duesHistoryTotal(pick(sale, 'received'), 'received')).toBe(s.dueReceived);
        expect(duesHistoryTotal(pick(pay, 'paid'), 'paid')).toBe(s.duePaid);
        expect(duesHistoryTotal(pick(sale, 'new'), 'new')).toBe(s.dueToReceive);
        expect(duesHistoryTotal(pick(pay, 'new'), 'new')).toBe(s.dueToPay);
        expect(s.dueReceived).toBe(4650);
        // The leg of a bill not loaded is a line without a bill to open; the one already on a bill is not repeated
        const leg = sale.find(e => e.id === 'leg:old1');
        expect(leg).toMatchObject({ action: 'paid', amount: 250, by: 'Ravi', open: false, left: null });
        expect(duesEventText(leg).en).toBe('Received ₹250 from Bhola (cash)');
        expect(sale.filter(e => e.id.includes('p10'))).toHaveLength(1);
        // New due is only under its own chip; All leaves it out
        expect(pick(sale, 'all').some(e => e.action === 'new_due')).toBe(false);
        expect(duesEventText(pick(sale, 'new').find(e => e.billId === 'r10')).en).toBe('New bill R-40 for Sita: ₹600 due');
        expect(duesHistoryTotal(pick(sale, 'all'), 'all')).toBeNull();
        expect(duesHistoryTotal([], 'received')).toBe(0);
    });

    test('a role without Wholesale: Activity on Sales leaves wholesale out', () => {
        const wholesale = { id: 'w1', customerName: 'Gopal', timestamp: at(8), total: 900, payment: { due: 0 }, payments: [{ id: 'x', amount: 900, at: at(9) }] };
        expect(duesHistory({ bills: { wholesale: [wholesale] }, list: 'sale', wholesale: false })).toEqual([]);
        expect(duesHistory({ bills: { wholesale: [wholesale] }, list: 'sale' })).toHaveLength(1);
    });

    test('…but Activity still adds up to Today: the wholesale money and new dues as one nameless line each', () => {
        const paid = { id: 'w1', billNumber: 'W-1', customerName: 'Gopal', timestamp: at(8), total: 900, payment: { cash: 900, due: 0 }, payments: [{ id: 'x', amount: 900, at: at(9) }] };
        const owing = { id: 'w2', billNumber: 'W-2', customerName: 'Hiralal', timestamp: at(10), total: 500, payment: { cash: 0, online: 0, due: 500 } };
        const retail = { id: 'r1', customerName: 'Sita', timestamp: at(9), total: 200, payment: { cash: 0, online: 100, due: 100 }, payments: [{ id: 'y', amount: 100, cash: 0, online: 100, at: at(11) }] };
        const bills = { retail: [retail], wholesale: [paid, owing] };
        const s = todaySummary({ bills, today: new Date(at(18)) });
        const lines = duesHistory({ bills, list: 'sale', wholesale: false, hiddenWholesale: true, from: DAY, to: at(0, 0, 1) });
        const pick = (f) => lines.filter(e => matchesDuesFilter(e, f));
        expect(duesHistoryTotal(pick('received'), 'received')).toBe(s.dueReceived);
        expect(duesHistoryTotal(pick('new'), 'new')).toBe(s.dueToReceive);
        const hidden = lines.filter(e => e.action.startsWith('hidden'));
        expect(hidden.map(e => [e.action, e.amount, e.party, e.billNo, e.open])).toEqual([['hidden_new', 500, '', '', false], ['hidden_received', 900, '', '', false]]);
        expect(duesEventText(hidden[1]).en).toBe('Received ₹900 on wholesale bills (cash) · 1 payment');
        expect(duesEventText(hidden[0]).hi).toBe('1 नए थोक बिल: ₹500 बाकी');
        expect(JSON.stringify(lines)).not.toMatch(/Gopal|Hiralal/);
    });

    test('a payment before a bill edit: "still due" only when the edit records are loaded (then from their due before)', () => {
        const bill = {
            id: 'r1', billNumber: 'R-1', customerName: 'Ramesh', timestamp: at(8), total: 400, editCount: 1, editedAt: new Date(at(12)).toISOString(),
            payment: { cash: 400, online: 0, due: 0 }, payments: [{ id: 'p', amount: 400, cash: 400, at: at(10) }]
        };
        const [line] = all(duesHistory({ bills: { retail: [bill] }, list: 'sale' }));
        expect(line.left).toBeNull();
        expect(duesEventText(line).en).toBe('Received ₹400 from Ramesh (cash)');
        expect(matchesDuesFilter(line, 'cleared')).toBe(false);
        const edits = { [editKey('retail', bill)]: [{ n: 1, at: at(12), byName: 'Owner', fields: { payment: { before: { due: 600 }, after: { due: 0 } } } }] };
        const [paidLine] = all(duesHistory({ bills: { retail: [bill] }, edits, list: 'sale' })).filter(e => e.action === 'paid');
        expect(paidLine.left).toBe(600);
    });

    test('placeholders are no name; a deleted SAMPLE bill is no line; a day-only bill is marked', () => {
        const leg = { id: 's1', date: '2026-12-22', duePayments: [{ id: 'l1', billType: 'retail', customer: 'N/A', cash: 50, online: 0, timestamp: new Date(at(9)).toISOString(), recordedBy: 'User' }] };
        const [line] = duesHistory({ bills: {}, sessions: [leg], list: 'sale' });
        expect([line.party, line.by]).toEqual(['', '']);
        expect(duesEventText(line).en).toBe('Received ₹50 from Walk-in (cash)');
        const sample = { id: 'v', customerName: 'Demo', sample: true, voided: true, payment: { due: 500 }, voidedAt: at(9) };
        expect(duesHistory({ bills: {}, voided: { retail: [sample] }, list: 'sale' })).toEqual([]);
        const dayOnly = { id: 'a', customerName: 'Hari', date: '2026-12-22', total: 300, addedDue: { mode: 'none', note: '' }, payment: { due: 300 } };
        expect(duesHistory({ bills: { retail: [dayOnly] }, list: 'sale' })[0].dayOnly).toBe(true);
    });

    test('one person: their lines only; the oldest open due History must reach', () => {
        const a = { id: 'r1', customerName: 'Ramesh ', timestamp: at(9, 0, -30), total: 100, payment: { due: 100 } };
        const b = { id: 'r2', customerName: 'ramesh', timestamp: at(9, 0, -10), total: 100, payment: { due: 0 }, payments: [{ id: 'q', amount: 100, at: at(9) }] };
        const c = { id: 'r3', customerName: 'Sita', timestamp: at(9, 0, -90), total: 100, payment: { due: 100 } };
        const bills = { retail: [a, b, c] };
        expect(all(duesHistory({ bills, list: 'sale', party: 'ramesh' })).map(e => e.billId)).toEqual(['r2']);
        expect(oldestOpenDue(bills, 'sale', 'ramesh')).toBe(a.timestamp);
        expect(oldestOpenDue(bills, 'sale', 'nobody')).toBeNull();
    });
});

describe('parity with the Dues changes notification (D-115)', () => {
    const lower = (s) => s.charAt(0).toLowerCase() + s.slice(1);
    const lines = [
        { action: 'paid', list: 'sale', kind: 'retailSales', party: 'Ramesh', amount: 2000, method: 'cash', left: 500 },
        { action: 'paid', list: 'sale', kind: 'retailSales', party: 'Ramesh', amount: 500, method: 'online', left: 0 },
        { action: 'paid', list: 'purchase', kind: 'purchases', party: 'Mohan', amount: 1500, method: 'split', left: 1000 },
        { action: 'paid', list: 'sale', kind: 'retailSales', party: 'Bhola', amount: 250, method: 'cash', left: null },
        { action: 'cleared', list: 'sale', kind: 'wholesaleSales', party: 'Gopal', amount: 900, method: 'online' },
        { action: 'written_off', list: 'sale', kind: 'retailSales', party: 'Kalu', amount: 700 },
        { action: 'added', list: 'sale', kind: 'retailSales', party: 'Hari', amount: 3000 },
        { action: 'added', list: 'purchase', kind: 'purchases', party: 'Hari', amount: 3000 },
        { action: 'edited', list: 'sale', kind: 'retailSales', party: 'Hari', amount: 2000, before: 3000 },
        { action: 'deleted', list: 'sale', kind: 'retailSales', party: 'Hari', amount: 2000 },
        { action: 'adjusted', list: 'purchase', kind: 'purchases', party: 'Hari', amount: 2000, left: 500 },
        { action: 'bill_edited', list: 'sale', kind: 'retailSales', party: 'Anil', amount: 2000, before: 2500, billNo: 'R-30' },
        { action: 'bill_deleted', list: 'purchase', kind: 'purchases', party: 'Mohan', amount: 500, billNo: 'P-9' },
        { action: 'paid', list: 'sale', kind: 'retailSales', party: '', amount: 100, method: 'cash', left: 0 }
    ];

    test.each(lines.map(l => [l.action, l]))('%s reads as the notification without who did it', (_, line) => {
        const n = dueChangeText(asDueChange(line, 'Ravi'));
        const mine = duesEventText(line);
        expect(n.en).toBe(`Ravi ${lower(mine.en)}`);
        expect(n.hi).toBe(`Ravi ने ${mine.hi}`);
    });

    test('a merge reads as its notification without the amount', () => {
        const line = { action: 'merged', list: 'sale', kind: 'retailSales', party: 'Anil Bhaiya Aadhat', from: 'Anil bhaiya', count: 3, amount: 0 };
        const n = dueChangeText(asDueChange(line, 'Ravi'));
        expect(n.en.replace(/, ₹[\d,]+\)$/, ')')).toBe(`Ravi ${lower(duesEventText(line).en)}`);
        expect(n.hi.replace(/, ₹[\d,]+\)$/, ')')).toBe(`Ravi ने ${duesEventText(line).hi}`);
    });
});
