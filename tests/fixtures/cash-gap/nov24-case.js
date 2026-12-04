/**
 * The "24 Nov" cash-gap case of #558, anonymised and synthetic: names, items, ids and every
 * bill not named in the issue are made up; only the shape of the day is kept. The drawer is
 * ₹4,061 short (expected ₹26,271, counted ₹22,210) and the day's lists add up exactly to the
 * stored totals (purchases ₹2,08,436 cash, sales ₹7,868 cash, expenses ₹41,511), so the gap
 * comes from what was entered, not from the sums:
 *
 * - P20261124-085: total ₹5,737, only ₹1,527 marked as cash, ₹4,210 not cash, online or due → the cause (rank 1)
 * - P20261124-081: ₹1,054 cash, cancelled and never entered again → a cause
 * - P20261124-102: the same ₹808 bill saved twice within a minute → a cause (hides ₹808)
 * - P20261124-076 / -083 / -052: cancelled copies of -075 / -084 / -053 → correct, never flagged
 * - a ₹9,411 cash expense "dhan ka due tha" pays yesterday's P20261123-041, which still shows ₹9,411 due
 *
 * In Bahi a bill is cancelled (voided), never deleted (D-017), so the old app's deleted bills are
 * cancelled bills here. No real shop data: AGENTS.md "Real data never goes into the repo".
 */

export const DATE = '2026-11-24';
const at = (h, m, s = 0) => new Date(2026, 10, 24, h, m, s).getTime();
const iso = (ms) => {
    const d = new Date(ms);
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};

/** A purchase bill of one line, paid as given. */
export function purchase(id, billNumber, ts, total, { cash = total, online = 0, due = 0, party = '', item = 'Grain', voided = false } = {}) {
    return {
        id, billNumber, timestamp: ts, enteredAt: ts, date: iso(ts), customerName: party,
        items: [{ itemId: `i-${item.toLowerCase()}`, name: item, qty: total / 25, rate: 25, total }],
        billTotal: total, grandTotal: total,
        payment: { cash, online, due, total },
        ...(voided ? { voided: true, voidedAt: ts + 40 * 60000, voidedBy: 'u-owner', voidReason: 'entered twice' } : {})
    };
}

/** A retail sale of one line. */
export function sale(id, billNumber, ts, total, { cash = total, online = 0, due = 0 } = {}) {
    return {
        id, billNumber, timestamp: ts, enteredAt: ts, date: iso(ts), customerName: `Buyer ${id}`,
        items: [{ itemId: 'i-rice', name: 'Rice', qty: total / 40, rate: 40, total }],
        total, grandTotal: total,
        payment: { cash, online, due, total }
    };
}

export function buildCase() {
    const named = [
        purchase('p026', 'P20261124-026', at(10, 5), 3000, { cash: 1000, online: 2000, party: 'Supplier 26', item: 'Wheat' }),
        purchase('p053', 'P20261124-053', at(13, 31), 1460, { party: 'Supplier 53', item: 'Maize' }),
        purchase('p075', 'P20261124-075', at(14, 1), 1528, { party: 'Supplier 75', item: 'Barley' }),
        purchase('p084', 'P20261124-084', at(14, 14), 6769, { party: 'Supplier 84', item: 'Millet' }),
        purchase('p085', 'P20261124-085', at(14, 21), 5737, { cash: 1527, online: 0, due: 0, party: 'Supplier 85', item: 'Paddy' }),
        purchase('p102a', 'P20261124-102', at(15, 23, 5), 808, { party: '', item: 'Gram' }),
        purchase('p102b', 'P20261124-102', at(15, 23, 50), 808, { party: '', item: 'Gram' })
    ];
    const sumCash = (list) => list.reduce((s, b) => s + b.payment.cash, 0);
    // Ordinary bills of the day, each a different amount, party and item; then one whose cash makes the stored total exact
    const ordinary = Array.from({ length: 20 }, (_, i) => purchase(`p2${i}`, `P20261124-2${String(i).padStart(2, '0')}`,
        at(9 + Math.floor(i / 3), (i * 17) % 60), 7000 + i * 113, { party: `Supplier X${i}`, item: `Lot${i}` }));
    const rest = 208436 - sumCash(named) - sumCash(ordinary);
    const filler = purchase('p299', 'P20261124-299', at(17, 40), rest, { party: 'Supplier Z', item: 'Mixed' });
    const yesterdayDue = purchase('p041', 'P20261123-041', new Date(2026, 10, 23, 12, 0).getTime(), 9411,
        { cash: 0, due: 9411, party: 'Supplier 41', item: 'Paddy' });
    const purchases = [yesterdayDue, ...named, ...ordinary, filler];

    const cancelledPurchases = [
        purchase('p052', 'P20261124-052', at(13, 30), 1460, { party: 'Supplier 53', item: 'Maize', voided: true }),
        purchase('p076', 'P20261124-076', at(14, 2), 1528, { party: 'Supplier 75', item: 'Barley', voided: true }),
        purchase('p081', 'P20261124-081', at(14, 11), 1054, { party: 'Supplier 81', item: 'Sorghum', voided: true }),
        purchase('p083', 'P20261124-083', at(14, 14, 30), 6769, { party: 'Supplier 84', item: 'Millet', voided: true })
    ];

    // 13 sales: 10 in cash adding up to ₹7,868, 3 online (₹675, ₹600, ₹75)
    const cashSales = [700, 720, 740, 760, 780, 800, 820, 840, 860, 848];
    const retailSales = [
        ...cashSales.map((amt, i) => sale(`s${i + 1}`, `S20261124-${String(i + 1).padStart(3, '0')}`, at(9 + i, 10), amt)),
        sale('s11', 'S20261124-011', at(16, 1), 675, { cash: 0, online: 675 }),
        sale('s12', 'S20261124-012', at(16, 30), 600, { cash: 0, online: 600 }),
        sale('s13', 'S20261124-013', at(17, 0), 75, { cash: 0, online: 75 })
    ];

    const expense = (id, amount, extra) => ({ id, date: DATE, amount, category: 'business', type: 'Other', ...extra });
    const expenses = [
        expense('e1', 30650, { personName: 'Person A' }),
        expense('e2', 9411, { personName: 'Supplier 41', remarks: 'dhan ka due tha' }),
        expense('e3', 1200, { type: 'Transport' }),
        expense('e4', 130, { type: 'Tea' }),
        expense('e5', 100, { type: 'Tea' }),
        expense('e6', 20, { type: 'Tea' })
    ];

    const session = {
        id: `cash_${DATE}`, date: DATE, openingBalance: 28350, signedOut: true, counted: true, signOutTime: new Date(at(19, 30)).toISOString(),
        cashDeposits: [140000, 40000, 40000, 20000].map((amount, i) => ({ id: `d${i}`, amount })),
        duePayments: [],
        transactions: { cashSales: 7868, cashPurchases: 208436, businessExpenses: 41511, personalExpenses: 0, dueReceived: 0, duePaid: 0, cashDeposits: 240000 },
        expectedBalance: 26271, closingBalance: 22210, difference: -4061
    };

    return {
        date: DATE,
        session,
        bills: { purchase: purchases, retail: retailSales, wholesale: [] },
        voided: { purchase: cancelledPurchases, retail: [], wholesale: [] },
        expenses
    };
}
