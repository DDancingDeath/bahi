/**
 * @fileoverview Labour added on a retail sale (D-130, SALE-LAB) on every page, for the worked example in
 * docs/calculations.md: 10 kg × ₹30 + ₹20 labour, ₹200 cash and ₹120 due, against the independent oracle
 * and against the same sale without labour. Labour is in the bill's total, sales, money in, dues and profit;
 * never in an item's sales, rate or profit, in stock, or in the purchase labour figures.
 */
import * as O from './oracle.js';
import { todaySummary } from '../../www/js/utils/calc/today.js';
import { drawerDay } from '../../www/js/utils/calc/cash.js';
import { itemSummary, moneySummary, outstandingTotals, partyProfit, partySummary } from '../../www/js/utils/business-metrics.js';
import { buildBreakdown } from '../../www/js/utils/finance-breakdown.js';
import { describeRow } from '../../www/js/ui/finance-breakdown-sheet.js';
import { dayBook, exportLines, partyLedger, yearStatement } from '../../www/js/utils/statements.js';
import { itemReport } from '../../www/js/utils/ask-report.js';
import { computeStock } from '../../www/js/utils/stock-replay.js';
import { runNumberChecks } from '../../www/js/utils/number-checks.js';

const at = (iso) => new Date(iso).getTime();
const DAY = '2026-12-24';
const NOW = at(`${DAY}T18:00:00`);
const range = { from: at(`${DAY}T00:00:00`), to: at('2026-12-25T00:00:00') };
const items = [{ id: 'rice', name: 'Rice', hindiName: 'चावल' }];
const line = (qty, rate) => ({ itemId: 'rice', name: 'Rice', qty, rate, total: qty * rate, weights: [qty] });
/** Bought the day before: 100 kg at ₹20, ₹6 labour cut. */
const purchase = {
    id: 'p1', billNumber: 'P1', customerName: 'Farmer', isPurchase: true, date: '2026-12-23T10:00:00', timestamp: at('2026-12-23T10:00:00'),
    items: [line(100, 20)], billTotal: 2000, laborCharges: 6, grandTotal: 1994, payment: { cash: 1994, online: 0, due: 0 }
};
const sale = (labour) => ({
    id: 's1', billNumber: 'S1', customerName: 'Sita', type: 'retail', isPurchase: false, date: `${DAY}T10:00:00`, timestamp: at(`${DAY}T10:00:00`),
    items: [line(10, 30)], total: 300 + labour, ...(labour ? { laborCharges: labour } : {}),
    cashPayment: 200, payment: { cash: 200, online: 0, due: 100 + labour, total: 300 + labour }
});
const wage = { id: 'e1', category: 'business', type: 'Labour', amount: 15, date: `${DAY}T12:00:00` };
const shop = (labour, expenses = []) => ({
    items, purchases: [purchase], retailSales: [sale(labour)], wholesaleSales: [], stockAdjustments: [], expenses, withdrawals: []
});
const money = (data) => moneySummary({ ...data, base: { state: {}, from: -Infinity } }, range, { detail: true });
const bills = (data) => ({ purchase: data.purchases, retail: data.retailSales, wholesale: [] });

const WITH = shop(20);
const WITHOUT = shop(0);

test('Today: sales 320, cash in 200, due 120; the item 10 kg at ₹30; the purchase Labour row untouched', () => {
    const t = todaySummary({ bills: bills(WITH), items, today: new Date(NOW) });
    const want = O.today(WITH, NOW);
    expect([t.sales, t.cashIn, t.totalIn, t.dueToReceive]).toEqual([320, 200, 200, 120]);
    expect([t.sales, t.cashIn, t.totalIn, t.dueToReceive]).toEqual([want.T2_sales, want.T6_cashIn, want.T10_totalIn, want.T15_dueToReceive]);
    expect(t.retailItems).toEqual(todaySummary({ bills: bills(WITHOUT), items, today: new Date(NOW) }).retailItems);
    expect(t.retailItems[0]).toMatchObject({ quantity: 10, totalValue: 300, avgRate: 30 });
    // D-132: the retail labour is owed to the labourers: collected, and in the estimate to pay; nothing deducted
    expect([t.labour.deducted.amount, t.labour.deducted.bills, t.labour.collected.amount, t.labour.collected.bills, t.labour.toPay.amount]).toEqual([0, 0, 20, 1, 20]);
});

test('Money: sales 320, profit on goods 100 (the rice only), + labour collected 20 (M28), profit 120, money in 200; M7 stays purchase labour', () => {
    const m = money(WITH);
    const want = O.metrics(WITH, [range.from, range.to]);
    expect([m.M1.total, m.M2, m.M3.total, m.M28, m.M6.total, m.M7, m.M12.total]).toEqual([320, 200, 100, 20, 120, 0, 200]);
    expect([m.M1.total, m.M2, m.M3.total, m.M28, m.M6.total, m.M7]).toEqual([want.M1_sales, want.M2_cogs, want.M3_gross, want.M28_labourCollected, want.M6_profit, want.M7_labour]);
    expect(money(WITHOUT).M6.total).toBe(100);
});

test('D-131: labour moves out of profit on goods (M3) into its own line (M28); profit (M6) stays the same', () => {
    const m = money(WITH);
    const without = money(WITHOUT);
    // Profit on goods is the goods only: the same as the sale without labour
    expect(m.M3.total).toBe(without.M3.total);
    expect(m.M3.total).toBe(m.M1.total - m.M28 - m.M2);
    // Profit is unchanged in total: goods + labour collected, as before the split
    expect(m.M6.total).toBe(without.M6.total + 20);
    expect(m.M6.total).toBe(m.M3.total - m.M4.total + m.M7 + m.M28 - m.M5 + (m.M27 || 0));
    // Its tap lists the bill; profit's sum and the gross card add up
    const s = m.finance;
    expect(s.detail.labourCollected.map(r => r.amount)).toEqual([20]);
    // The items' profit adds up to profit on goods: the labour is in the no-item row's sales, never its profit
    const rows = itemSummary(m);
    expect(rows.reduce((a, r) => a + (r.profit || 0), 0)).toBe(m.M3.total);
    expect(rows.find(x => !x.itemKey)).toMatchObject({ sales: 20, labour: 20, profit: 0 });
    // The month statement, the FY statement and the month snapshot agree
    expect(yearStatement(m)).toMatchObject({ gross: 100, profit: 120 });
    expect(yearStatement(m).labour.collected).toBe(20);
});

test('paying the workers is an expense: labour counts once, collected − paid', () => {
    const m = money(shop(20, [wage]));
    expect([m.M4.total, m.M6.total]).toEqual([15, 105]);
    expect(m.M6.total).toBe(O.metrics(shop(20, [wage]), [range.from, range.to]).M6_profit);
    expect(yearStatement(m).profit).toBe(105);
});

test('Insights: the item is as without labour; the labour is the no-item row, so the rows add up to sales', () => {
    const rows = itemSummary(money(WITH));
    const rice = (r) => r.find(x => x.itemKey === 'rice');
    expect(rice(rows)).toEqual(rice(itemSummary(money(WITHOUT))));
    expect(rice(rows)).toMatchObject({ sales: 300, qty: 10, cogs: 200, profit: 100 });
    expect(rows.find(x => !x.itemKey)).toMatchObject({ sales: 20, qty: 0, adjustment: true });
    expect(Object.fromEntries(rows.map(r => [r.itemKey, r.sales]))).toEqual(O.metrics(WITH, [range.from, range.to]).I1_itemSales);
    expect(partySummary({ retailSales: WITH.retailSales, wholesaleSales: [], purchases: [] }, 'customers', range)[0].total).toBe(320);
    expect([...partyProfit(money(WITH)).values()]).toEqual([100]);
});

test('Money › Sales breakdown: the rows add up, the labour named', () => {
    const b = buildBreakdown(money(WITH).finance, 'sales');
    expect([b.total, b.rows.map(r => r.amount)]).toEqual([320, [300, 20]]);
    expect(describeRow(b.rows[1]).sub).toBe('Labour added on this bill');
});

test('Dues 120 and the cash drawer 200', () => {
    expect(outstandingTotals({ purchases: WITH.purchases, retailSales: WITH.retailSales, wholesaleSales: [] }).receivable.total).toBe(120);
    expect(O.outstanding(WITH).O4_receivableTotal).toBe(120);
    expect(drawerDay({ date: DAY, bills: bills(WITH) }).cashSales).toBe(200);
    expect(O.drawer(WITH, { date: DAY, openingBalance: 0 }).C1_cashSales).toBe(200);
});

test('Statements: day book and party ledger 320; the CSV puts labour on its own row, never on the item', () => {
    expect(dayBook(WITH, range).rows[0]).toMatchObject({ amount: 320, cash: 200, due: 120 });
    expect(partyLedger({ sales: WITH.retailSales, retailSales: WITH.retailSales, wholesaleSales: [], purchases: [] }, 'sita', 'customers').closing).toBe(120);
    const rows = exportLines(WITH, items, range);
    expect(rows.map(r => [r.item, r.qty, r.lineAmount, r.labour, r.amount])).toEqual([['Rice', 10, 300, 0, 300], ['', '', '', 20, 20]]);
    expect(exportLines(WITHOUT, items, range)).toHaveLength(1);
});

test('Ask\'s sales report: the item 300, the labour with the discounts, the bills 320', () => {
    const { totals } = itemReport([{ type: 'retail', bills: WITH.retailSales }], items, { kinds: null, groupBy: 'party', billType: 'sale' }, range);
    expect(totals).toMatchObject({ kg: 10, amount: 300, avgRate: 30, adjust: 20, billsTotal: 320 });
});

test('stock is as without labour, and the number checks pass', () => {
    const src = (d) => ({ purchases: d.purchases, retailSales: d.retailSales, wholesaleSales: [], stockAdjustments: [] });
    expect(computeStock(src(WITH), items)).toEqual(computeStock(src(WITHOUT), items));
    expect(runNumberChecks({ ...src(WITH), items }).filter(r => r.status === 'fail')).toEqual([]);
});

test('a voided sale takes its labour with it', () => {
    const data = { ...WITH, retailSales: [{ ...sale(20), voided: true }] };
    const m = money(data);
    expect([m.M1.total, m.M6.total, m.M12.total]).toEqual([0, 0, 0]);
});

test('D-132: ₹100 deducted on a purchase + ₹40 collected on a retail sale + light packets: the estimate, the balance and profit agree', async () => {
    const { labourDays } = await import('../../www/js/utils/calc/labour-days.js');
    const settings = { laborRate: 6, labourPackageKg: 35, heavyWeightThreshold: 30 };
    // Bought today: 10 light bags of 25 kg (250 kg ÷ 35 → 8 packages × ₹6 = ₹48 to estimate), ₹100 labour typed and deducted
    const bought = {
        id: 'p2', billNumber: 'P2', customerName: 'Farmer', isPurchase: true, date: `${DAY}T09:00:00`, timestamp: at(`${DAY}T09:00:00`),
        items: [{ itemId: 'rice', name: 'Rice', qty: 250, rate: 20, total: 5000, weights: Array(10).fill(25) }],
        billTotal: 5000, laborCharges: 100, grandTotal: 4900, payment: { cash: 4900, online: 0, due: 0 }
    };
    const paidWage = { id: 'e2', category: 'business', type: 'Labour', amount: 200, date: `${DAY}T17:00:00` };
    const data = { items, purchases: [bought], retailSales: [sale(40)], wholesaleSales: [], stockAdjustments: [], expenses: [paidWage], withdrawals: [] };
    // Today › Labour
    const day = todaySummary({ bills: bills(data), items, expenses: data.expenses, settings, today: new Date(NOW) }).labour;
    expect([day.deducted.amount, day.collected.amount, day.labourIn, day.toPay.packages, day.toPay.amount, day.paid.amount])
        .toEqual([100, 40, 140, 8, 188, 200]);
    expect(day.paidGap).toMatchObject({ difference: 60, kind: 'more' });
    // Money › Labour: the same day, the same figures; LH3 = estimate − paid
    const h = labourDays({ purchases: data.purchases, retailSales: data.retailSales, expenses: data.expenses, settings, ...range });
    expect(h.totals).toEqual({ deducted: 100, collected: 40, labourIn: 140, toPay: 188, paid: 200, balance: { difference: -12, amount: 12, kind: 'extra' } });
    expect(h.days[0].retailRows.map(r => [r.bill.id, r.labour])).toEqual([['s1', 40]]);
    // Profit: labour counts once, its cost = paid − deducted − collected = 60 (M6 unchanged by D-132)
    const m = money(data);
    expect([m.M7, m.M28, m.M20 ?? 200]).toEqual([100, 40, 200]);
    expect(m.M6.total).toBe(m.M3.total - m.M4.total + m.M7 + m.M28 - m.M5);
    expect(m.M4.total - m.M7 - m.M28).toBe(200 - 140);
    expect(m.M6.total).toBe(O.metrics(data, [range.from, range.to]).M6_profit);
    const y = yearStatement(m);
    expect(y.labour).toEqual({ paid: 200, cut: 100, collected: 40, net: 60 });
    expect(y.profit).toBe(m.M6.total);
});
