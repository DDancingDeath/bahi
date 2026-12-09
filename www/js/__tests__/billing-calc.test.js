/**
 * @fileoverview utils/calc/billing.js: the bill forms' maths (docs/calculations.md
 * BF-*, WS-PROFIT, WS-MARGIN, DUE-CHECK). The forms themselves are pinned by
 * bill-forms-characterisation.test.js; the oracle is tests/oracle/billing.test.js.
 */
import {
    autoLabour, BILLING_SPEC, buildPaymentSplit, editIgnoreUnder, IGNORE_DIFF_DEFAULT, ignoreDiffUnder, computeLine, computePurchaseTotals, computeRetailTotals,
    computeWholesaleTotals, draftLineSum, editedPaymentSplit, editKeepsMoney, entryAmount, hasPaise, meterAmount,
    paidOnScreen, payableOnScreen, paymentSplit, settleSplit,
    prefillPayment, restInDue, roundFor, tickRest, ROUNDING, shownAmount, sumWeights, typedAmount, validateDuePayment,
    validatePaymentSplit, weightsForEdit, wholesaleCostRate, wholesaleLiveProfit, editBelowLaterPayments, withClearedFromDue
} from '../utils/calc/billing.js';
import { saleTimePayment, paymentBreakdown, dueEvents } from '../utils/due-payments.js';
import { outstandingDue } from '../utils/money.js';
import * as billing from '../utils/calc/billing.js';
import { drawerDay } from '../utils/calc/cash.js';
import { channelSplit } from '../utils/calc/today.js';

describe('ROUNDING: one named policy per figure (MONEY-ROUND, #129)', () => {
    test('the owner\'s decision: every money amount a whole rupee, half-up', () => {
        expect(ROUNDING).toEqual({
            lineAmount: 'rupee', billTotal: 'rupee', labour: 'rupee', payment: 'rupee', restInDue: 'rupee',
            tickFill: 'rupee', entryAmount: 'rupee', meterAmount: 'rupee', autoLabourBox: 'rupee', shown: 'rupee',
            margin: 'tenthOfPercent'
        });
        expect([roundFor('lineAmount', 415.4), roundFor('billTotal', 987.5), roundFor('billTotal', 987.49), roundFor('margin', 0.57753)])
            .toEqual([415, 988, 987, 57.8]);
        // Half-up on the amount in paise: 0.7 kg × ₹45 is ₹31.50 (31.499999999999996 in floating point)
        expect(computeLine({ rate: 45, qty: 0.7 }).total).toBe(32);
        expect(Object.is(roundFor('billTotal', -0.4), 0)).toBe(true);
    });

    test('every exported function has a spec ID', () => {
        const fns = Object.keys(billing).filter(k => typeof billing[k] === 'function' && !['roundFor', 'shownAmount', 'typedAmount'].includes(k));
        expect(fns.filter(k => !BILLING_SPEC[k])).toEqual([]);
    });
});

describe('BF-KG, BF-LINE: lines', () => {
    test('weights add up; the line amount is qty × rate in whole rupees', () => {
        expect(sumWeights([40, 20.3])).toBe(60.3);
        expect(sumWeights([])).toBe(0);
        expect(computeLine({ rate: 25.5, weights: [40, 20.3] })).toEqual({ qty: 60.3, packets: 2, total: 1538 });
        expect(computeLine({ rate: 33.5, qty: 12.4 })).toEqual({ qty: 12.4, packets: 0, total: 415 });
        expect(computeLine({ rate: 10, weights: [0.25] }).total).toBe(3);
    });

    test('weights put back when a line is edited', () => {
        expect(weightsForEdit({ qty: 50, packets: 2 })).toEqual([25, 25]);
        expect(weightsForEdit({ qty: 9, packets: 2, weights: [4, 5] })).toEqual([4, 5]);
        expect(weightsForEdit({ qty: 7.5 })).toEqual([7.5]);
    });
});

describe('BF-TOTAL, BF-LAB, BF-PAYABLE: purchase (#26)', () => {
    const items = [
        { total: 1530.25, weights: [40, 20.5] },
        { total: 1049.5, weights: [35] },
        { qty: 2.5, rate: 10.1 } // legacy line without total/weights
    ];
    test('totals from the lines in whole rupees; labour typed with paise is saved rounded (₹12.50 → ₹13)', () => {
        expect(computePurchaseTotals(items, 12.5, 30)).toEqual({
            billTotal: 2605, laborCharges: 13, grandTotal: 2592, totalPackets: 3, heavyPackets: 2
        });
        expect(computePurchaseTotals(items, 12.49, 30)).toMatchObject({ laborCharges: 12, grandTotal: 2593 });
    });
    test('#129 example: ₹1,000 of lines, ₹12.50 labour → ₹13 labour, ₹987 payable on screen, in the tick and saved', () => {
        const totals = computePurchaseTotals([{ total: 1000, weights: [40] }], 12.5, 30);
        expect(totals).toMatchObject({ billTotal: 1000, laborCharges: 13, grandTotal: 987 });
        expect(payableOnScreen(1000, 12.5)).toBe(987);
        expect(prefillPayment('cash', totals.grandTotal).cash).toBe(987);
        expect(validatePaymentSplit(totals.grandTotal, { cash: 987 })).toEqual({ ok: true, entered: 987, difference: 0, ignored: 0 });
    });
    test('heavy packets use the threshold; no labour / junk labour → 0', () => {
        expect(computePurchaseTotals(items, undefined, 36)).toMatchObject({ heavyPackets: 1, laborCharges: 0, grandTotal: 2605 });
        expect(computePurchaseTotals([], 'x')).toEqual({ billTotal: 0, laborCharges: 0, grandTotal: 0, totalPackets: 0, heavyPackets: 0 });
    });
    test('auto labour: shared rate × heavy packets, whole rupees in the box (as toFixed(0) did)', () => {
        expect(autoLabour({ laborRate: 6 }, 2)).toEqual({ rate: 6, heavyPackets: 2, amount: 12, box: 12, working: '6 × 2' });
        expect(autoLabour({ laborRate: 6.25 }, 2)).toMatchObject({ amount: 12.5, box: 13, working: '6.25 × 2' });
        expect(autoLabour({ laborRate: '' }, 3)).toMatchObject({ rate: 6, box: 18 });
        for (let cents = 1; cents <= 2000; cents += 7) {
            for (let heavy = 0; heavy <= 12; heavy++) {
                const amount = (cents / 100) * heavy;
                expect(String(autoLabour({ laborRate: cents / 100 }, heavy).box)).toBe(amount.toFixed(0));
            }
        }
    });
    test('payable on screen: line total less the labour as saved, whole rupees (= grandTotal)', () => {
        expect(payableOnScreen(1953, 12.5)).toBe(1940);
        expect(payableOnScreen(1953, 0)).toBe(1953);
        expect(payableOnScreen(1953, '')).toBe(1953);
    });
});

describe('BF-TOTAL: retail', () => {
    test('saved total in whole rupees, screen total as a plain sum, packets shown vs saved', () => {
        // Lines with paise only come from bills saved before #129 (an edit re-saves them)
        const lines = [{ total: 100.4, qty: 2.5 }, { total: 50.3, qty: 1.5, packets: 2 }];
        expect(computeRetailTotals(lines)).toEqual({
            total: 151, screenTotal: 100.4 + 50.3, packetsShown: 3, packetsSaved: 2, kg: 4, lines: 2
        });
        expect(shownAmount(computeRetailTotals(lines).screenTotal)).toBe(151);
        expect(computeRetailTotals([])).toEqual({ total: 0, screenTotal: 0, packetsShown: 0, packetsSaved: 0, kg: 0, lines: 0 });
        expect(draftLineSum([{ total: 415 }, { total: 291 }])).toBe(706);
    });
});

describe('BF-TOTAL, WS-PROFIT, WS-MARGIN: wholesale (#26)', () => {
    test('total, cost from stock average rates, profit and profit % from the lines', () => {
        const lines = [{ itemId: 'a', qty: 10.5, total: 420 }, { itemId: 'b', quantity: 4, total: 100.5 }, { itemId: 'c', qty: 1, total: 50 }];
        const stock = { a: { rate: 30.2 }, b: { rate: 20 }, c: { rate: 15 } };
        // cost 317.1 + 80 + 15 = 412.1 → 412; total 570.5 → 571; expenses 20.50 → 21 (as saved)
        expect(computeWholesaleTotals(lines, stock, 20.5)).toEqual({ total: 571, cost: 412, profit: 138, profitPercent: 24.2, unknownCost: [] });
        expect(computeWholesaleTotals([], {}, 0)).toEqual({ total: 0, cost: 0, profit: 0, profitPercent: 0, unknownCost: [] });
    });
    test('a line without an average cost makes the profit unknown, never cost ₹0 (#102, WS-COST)', () => {
        const lines = [{ itemId: 'a', qty: 10.5, total: 420 }, { itemId: 'b', quantity: 4, total: 100.5 }, { itemId: 'c', qty: 1, total: 50 }];
        expect(computeWholesaleTotals(lines, { a: { rate: 30.2 }, b: { rate: 20 }, c: { rate: 0 } }, 20.5))
            .toEqual({ total: 571, cost: 397, profit: null, profitPercent: null, unknownCost: [2] });
        expect(wholesaleLiveProfit(lines.slice(2), {}).shownProfit).toBeNull();
    });
    test('WS-COST finds the stock by itemId, else the catalogue item by id / name / Hindi name', () => {
        const catalogue = [{ id: 'rice', name: 'Rice', hindiName: 'चावल' }, { id: 'dal', name: 'Dal' }];
        expect(wholesaleCostRate({ itemId: 'rice' }, { rice: { rate: 30 } }, catalogue)).toBe(30);
        expect(wholesaleCostRate({ name: 'चावल' }, { rice: { rate: 31 } }, catalogue)).toBe(31);
        expect(wholesaleCostRate({ itemId: 'old-id', name: 'rice ' }, { Rice: { rate: 29 } }, catalogue)).toBe(29);
        expect(wholesaleCostRate({ itemId: 'dal' }, { dal: { quantity: 5 } }, catalogue)).toBeNull();
        expect(wholesaleCostRate({ name: 'Corn ' }, { corn: { rate: 18 } }, catalogue)).toBe(18);
        expect(wholesaleCostRate({ itemId: 'gone', name: 'Gone' }, { rice: { rate: 30 } }, catalogue)).toBeNull();
    });
    test('live profit adds the whole-rupee figure the form shows (never -0)', () => {
        const lines = [{ itemId: 'a', qty: 3.3, total: 66 }];
        expect(wholesaleLiveProfit(lines, { a: { rate: 22.4 } }, 10)).toEqual({ total: 66, cost: 74, profit: -18, profitPercent: -27.3, shownProfit: -18, unknownCost: [] });
        expect(Object.is(wholesaleLiveProfit([{ itemId: 'a', qty: 1, total: 10 }], { a: { rate: 10.3 } }).shownProfit, 0)).toBe(true);
    });
});

describe('BF-PAID, BF-SAVE, BF-FILL: the payment split', () => {
    test('typed amounts saved in whole rupees; paid shown in rupees; payment object', () => {
        const split = paymentSplit({ online: 500.354, cash: 1000.5, due: 0 });
        expect(split).toEqual({ online: 500, cash: 1001, due: 0 });
        expect(paidOnScreen(split)).toBe(1501);
        expect(buildPaymentSplit({ online: 500, cash: 1001, due: 445 })).toEqual({ online: 500, cash: 1001, due: 445, total: 1946 });
        expect([typedAmount(20.505), typedAmount(20.49), typedAmount(20.5)]).toEqual([21, 20, 21]);
    });
    test('MONEY-ROUND: expense, withdrawal, deposit and "No bill" amounts as saved; electricity (RENT-7)', () => {
        expect([entryAmount('45.50'), entryAmount(45.49), entryAmount('0.4'), entryAmount(''), entryAmount('x')]).toEqual([46, 45, 0, 0, 0]);
        // 123 units × ₹7.35 = ₹904.05
        expect([meterAmount(123, 7.35), meterAmount(50.5, 8), meterAmount(3, 0.5)]).toEqual([904, 404, 2]);
    });
    test('a tick puts the rest of the total in that row (the others as they are), never below 0', () => {
        expect(tickRest('cash', 7291, { online: 7000, cash: 0, due: 0 })).toBe(291);
        expect(tickRest('due', 1940.5, {})).toBe(1941);
        expect(tickRest('online', 1000, { online: 400, cash: 300, due: 200 })).toBe(500);
        expect([tickRest('due', 500, { cash: 500 }), tickRest('due', 500, { cash: 600 })]).toEqual([0, 0]);
    });
    test('voice "pura cash" fills the whole total in rupees, 0 in the others', () => {
        expect(prefillPayment('cash', 1940.5)).toEqual({ online: '0', cash: 1941, due: '0' });
        expect(prefillPayment('online', 706)).toEqual({ online: 706, cash: '0', due: '0' });
        expect(prefillPayment('due', 99.4)).toEqual({ online: '0', cash: '0', due: 99 });
    });
    test('Rest → Due: what is left in paise; more than the total paid is kept as an advance (D-072, M14)', () => {
        expect(restInDue(1945.75, { cash: 1000.4, online: 500.35 })).toEqual({ ok: true, due: 445, dueTicked: true, advance: 0 });
        expect(restInDue(100, { cash: 100, online: 0 })).toEqual({ ok: true, due: 0, dueTicked: false, advance: 0 });
        expect(restInDue(1953, { cash: 2000, online: 6 })).toEqual({ ok: true, due: -53, dueTicked: true, advance: 53 });
        // the advance adds up and is saved as a due below 0, never lost
        expect(validatePaymentSplit(1953, { cash: 2000, online: 6, due: -53 }).ok).toBe(true);
        expect(buildPaymentSplit({ cash: 2000, online: 6, due: -53 }, 1953, 5)).toEqual({ cash: 2000, online: 6, due: -53, total: 1953 });
        expect(outstandingDue({ total: 1953, payment: { cash: 2000, online: 6, due: -53 } })).toBe(0);
    });
});

describe('BF-SPLIT: validatePaymentSplit (#23)', () => {
    test('match, short, over and rounding within ₹1', () => {
        expect(validatePaymentSplit(1000, { cash: 600, online: 100, due: 300 })).toEqual({ ok: true, entered: 1000, difference: 0, ignored: 0 });
        expect(validatePaymentSplit(5000, { cash: 500 })).toEqual({ ok: false, entered: 500, difference: 4500, ignored: 0 });
        expect(validatePaymentSplit(5000, { cash: 50000 })).toEqual({ ok: false, entered: 50000, difference: -45000, ignored: 0 });
        expect(validatePaymentSplit(2567.5, { cash: 2568 }).ok).toBe(true);
        expect(validatePaymentSplit(100, { cash: 0.1, online: 0.2, due: 98.7 })).toMatchObject({ ok: true, entered: 99 });
        expect(validatePaymentSplit(100, { cash: 98.9 }).ok).toBe(false);
    });
});

describe('BF-IGNORE: payment differences under the shop\'s amount are ignored (D-048)', () => {
    test('the amount: ₹5 by default, the shop\'s whole rupees 1–100, 0 when switched off', () => {
        expect(IGNORE_DIFF_DEFAULT).toBe(5);
        expect(ignoreDiffUnder(undefined)).toBe(5);
        expect(ignoreDiffUnder({ ignoreDiffRs: 10 })).toBe(10);
        expect(ignoreDiffUnder({ ignoreDiffRs: 0 })).toBe(5);
        expect(ignoreDiffUnder({ ignoreDiffRs: 101 })).toBe(5);
        expect(ignoreDiffUnder({ ignoreDiffRs: 2.5 })).toBe(5);
        expect(ignoreDiffUnder({ ignoreDiffOn: false, ignoreDiffRs: 10 })).toBe(0);
    });

    test('paid ₹4 less or ₹4 more on ₹3,019: accepted, the signed difference kept', () => {
        expect(validatePaymentSplit(3019, { cash: 3015 }, 5)).toEqual({ ok: true, entered: 3015, difference: 4, ignored: 4 });
        expect(validatePaymentSplit(3019, { cash: 3020, online: 3 }, 5)).toEqual({ ok: true, entered: 3023, difference: -4, ignored: -4 });
        expect(validatePaymentSplit(3019, { cash: 3015, due: 2 }, 5)).toMatchObject({ ok: true, ignored: 2 });
    });

    test('at the amount or over it still blocks (strictly under); off blocks as before', () => {
        expect(validatePaymentSplit(3019, { cash: 3014 }, 5)).toEqual({ ok: false, entered: 3014, difference: 5, ignored: 0 });
        expect(validatePaymentSplit(3019, { cash: 3024 }, 5).ok).toBe(false);
        expect(validatePaymentSplit(3019, { cash: 2000 }, 5).ok).toBe(false);
        expect(validatePaymentSplit(3019, { cash: 3015 }, 0)).toMatchObject({ ok: false, difference: 4, ignored: 0 });
        expect(validatePaymentSplit(3019, { cash: 3015 }, ignoreDiffUnder({ ignoreDiffOn: false }))).toMatchObject({ ok: false });
    });

    test('a custom amount: under ₹10 lets ₹9 through, not ₹10', () => {
        expect(validatePaymentSplit(3019, { cash: 3010 }, 10)).toMatchObject({ ok: true, ignored: 9 });
        expect(validatePaymentSplit(3019, { cash: 3009 }, 10)).toMatchObject({ ok: false, ignored: 0 });
    });

    test('the saved payment carries ignoredDiff only when one was ignored: paid + due + difference = total', () => {
        const p = buildPaymentSplit({ online: 0, cash: 3015, due: 0 }, 3019, 5);
        expect(p).toEqual({ online: 0, cash: 3015, due: 0, total: 3015, ignoredDiff: 4 });
        expect(p.cash + p.online + p.due + p.ignoredDiff).toBe(3019);
        expect(buildPaymentSplit({ online: 0, cash: 3019, due: 0 }, 3019, 5)).not.toHaveProperty('ignoredDiff');
        expect(buildPaymentSplit({ online: 0, cash: 3015, due: 0 }, 3019, 0)).not.toHaveProperty('ignoredDiff');
        expect(buildPaymentSplit({ online: 0, cash: 3015, due: 0 })).not.toHaveProperty('ignoredDiff');
    });

    test('an edit keeping the total and split keeps the stored difference, even switched off or lowered', () => {
        const bill = { total: 3019, payment: { cash: 3015, online: 0, due: 0, ignoredDiff: 4 } };
        const same = { cash: 3015, online: 0, due: 0 };
        expect(buildPaymentSplit(same, 3019, editIgnoreUnder(bill, same, 3019, 0))).toMatchObject({ ignoredDiff: 4 });
        expect(buildPaymentSplit(same, 3019, editIgnoreUnder(bill, same, 3019, 3))).toMatchObject({ ignoredDiff: 4 });
        expect(editIgnoreUnder(bill, { cash: 3014 }, 3019, 0)).toBe(0);
        expect(editIgnoreUnder(bill, same, 3020, 0)).toBe(0);
        expect(editIgnoreUnder(null, same, 3019, 5)).toBe(5);
    });

    test('Today by bill type (T18): cash + online + paid later + written off + due + differences = the total', () => {
        const at = new Date(2026, 11, 9, 10).getTime();
        const bills = [
            { id: 'a', timestamp: at, total: 3019, payment: buildPaymentSplit({ online: 0, cash: 3015, due: 0 }, 3019, 5) },
            { id: 'b', timestamp: at, total: 1000, payment: buildPaymentSplit({ online: 500, cash: 503, due: 0 }, 1000, 5) },
            { id: 'c', timestamp: at, total: 400, payment: buildPaymentSplit({ online: 0, cash: 100, due: 300 }, 400, 5) }
        ];
        const c = channelSplit(bills);
        expect(c.diff).toBe(1);
        expect(c.cash + c.online + c.paidLater + c.writtenOff + c.due + c.diff).toBe(c.total);
    });

    test('the drawer counts the cash typed, not the total: ₹3,015 out for a ₹3,019 purchase, ₹3,023 in for a ₹3,019 sale', () => {
        const at = new Date(2026, 11, 9, 10).getTime();
        const purchase = { id: 'p', timestamp: at, grandTotal: 3019, payment: buildPaymentSplit({ online: 0, cash: 3015, due: 0 }, 3019, 5) };
        const sale = { id: 'r', timestamp: at, total: 3019, payment: buildPaymentSplit({ online: 0, cash: 3023, due: 0 }, 3019, 5) };
        expect(drawerDay({ date: '2026-12-09', bills: { purchase: [purchase], retail: [sale] } })).toMatchObject({ cashPurchases: 3015, cashSales: 3023 });
    });
});

describe('DUE-CHECK: validateDuePayment', () => {
    test.each([
        // A due with paise (saved before #129) paid off exactly: whole-rupee legs, its paise remainder in one leg
        ['500.26', 0, 500.25, { ok: true, cash: 500.25, online: 0, total: 500.25 }],
        ['987.5', 0, 987.5, { ok: true, cash: 987.5, online: 0, total: 987.5 }],
        ['487.5', '500', 987.5, { ok: true, cash: 487.5, online: 500, total: 987.5 }],
        ['487.4', '500.1', 987.5, { ok: true, cash: 487.5, online: 500, total: 987.5 }],
        // A whole-rupee due gets whole-rupee legs, even when the paise add up to it
        ['0.01', '99.99', 100, { ok: true, cash: 0, online: 100, total: 100 }],
        ['99.5', '0.5', 100, { ok: false, error: 'exceeds-due' }],
        // Anything else is saved in whole rupees
        ['500.27', 0, 500.25, { ok: true, cash: 500, online: 0, total: 500 }],
        ['300.6', '200.2', 1000, { ok: true, cash: 301, online: 200, total: 501 }],
        ['988', 0, 987.5, { ok: false, error: 'exceeds-due' }],
        ['0.4', 0, 10, { ok: false, error: 'empty' }],
        ['', undefined, 10, { ok: false, error: 'empty' }],
        ['abc', 0, 10, { ok: false, error: 'empty' }],
        [0, -1, 10, { ok: false, error: 'negative' }]
    ])('validateDuePayment(%p, %p, due %p)', (cash, online, due, expected) => {
        expect(validateDuePayment(cash, online, due)).toEqual(expected);
    });
});

describe('BF-SAVE on an edited bill (#129 review)', () => {
    // A bill saved before #129: ₹1,000 of lines, ₹12.50 labour, payable ₹987.50
    const oldBill = (payment) => ({
        items: [{ itemId: 'rice', name: 'Rice', qty: 40, rate: 25, total: 1000, weights: [40] }],
        billTotal: 1000, laborCharges: 12.5, grandTotal: 987.5, amountPayable: 987.5,
        cashPayment: payment.cash, onlinePayment: payment.online, dueAmount: payment.due,
        payment: { ...payment, total: 987.5 }
    });

    test('hasPaise / settleSplit: rounded legs, the remainder in Due, else the largest leg, never below 0', () => {
        expect([hasPaise(987.5), hasPaise(988), hasPaise('0.5'), hasPaise(null)]).toEqual([true, false, true, false]);
        expect(settleSplit({ cash: 300.5, online: 300.5, due: 386.5 }, 987, ['due'])).toEqual({ cash: 301, online: 301, due: 385 });
        expect(settleSplit({ cash: 487.5, online: 500, due: 0 }, 987, ['due'])).toEqual({ cash: 488, online: 499, due: 0 });
        expect(settleSplit({ cash: 0, online: 0, due: 0.5 }, 0, ['due'])).toEqual({ cash: 0, online: 0, due: 0 });
    });

    test('2 legs, ₹987.50 old payable: the split adds up to the new ₹987 exactly (not ₹988 "overpaid")', () => {
        const typed = { cash: 487.5, online: 500, due: 0 };
        expect(paymentSplit(typed)).toEqual({ cash: 488, online: 500, due: 0 });
        const split = editedPaymentSplit(typed, 987, 987.5);
        expect(split).toEqual({ cash: 488, online: 499, due: 0 });
        expect(validatePaymentSplit(987, split)).toMatchObject({ ok: true, difference: 0 });
    });

    test('3 legs: 301 + 301 + 387 = 989 would fail BF-SPLIT against ₹987; settled it is 301 + 301 + 385', () => {
        const typed = { cash: 300.5, online: 300.5, due: 386.5 };
        expect(validatePaymentSplit(987, paymentSplit(typed)).ok).toBe(false);
        const split = editedPaymentSplit(typed, 987, 987.5);
        expect(split).toEqual({ cash: 301, online: 301, due: 385 });
        expect(buildPaymentSplit(split).total).toBe(987);
    });

    test('a ₹0.50 old due on a ₹1,000 sale: the due is ₹0 after the edit, not ₹1', () => {
        expect(paymentSplit({ cash: 999.5, online: 0, due: 0.5 })).toEqual({ cash: 1000, online: 0, due: 1 });
        expect(editedPaymentSplit({ cash: 999.5, online: 0, due: 0.5 }, 1000, 1000)).toEqual({ cash: 1000, online: 0, due: 0 });
    });

    test('a split still being changed (more than ₹1 off) is only rounded, so the form shows what is left', () => {
        expect(editedPaymentSplit({ cash: 500.4, online: 0, due: 0 }, 987, 987.5)).toEqual({ cash: 500, online: 0, due: 0 });
    });

    test('editKeepsMoney: unchanged lines, labour and split keep the stored money; any money change does not', () => {
        const bill = oldBill({ cash: 487.5, online: 500, due: 0 });
        const items = bill.items.map(l => ({ ...l }));
        const typed = { cash: 487.5, online: 500, due: 0 };
        expect(editKeepsMoney({ bill, items, labour: 12.5, typed })).toBe(true);
        expect(editKeepsMoney({ bill, items, labour: 13, typed })).toBe(false);
        expect(editKeepsMoney({ bill, items, labour: 12.5, typed: { ...typed, cash: 488 } })).toBe(false);
        expect(editKeepsMoney({ bill, items: [{ ...items[0], qty: 41 }], labour: 12.5, typed })).toBe(false);
        // Sales have no labour; top-level-only payments are read as BILL-PAY reads them
        const sale = { items: [{ name: 'Rice', qty: 2, rate: 50.25, total: 100.5 }], total: 100.5, cashPayment: 100, dueAmount: 0.5 };
        expect(editKeepsMoney({ bill: sale, items: sale.items, typed: { cash: 100, online: 0, due: 0.5 } })).toBe(true);
    });
});

describe('D-072: editing a bill never moves money already received (H1: billing BA-01/02/04/09, B1–B3, money-B #1, today-A #1, dues-A DA-3)', () => {
    const at = new Date(2026, 11, 8, 10).getTime();
    const later = new Date(2026, 11, 9, 10).getTime();

    test('BA-01 / B1(a): ₹1,000 cash bill raised to ₹1,200: cash stays ₹1,000 and ₹200 is left, as on a new bill', () => {
        const split = editedPaymentSplit({ cash: 1000, online: 0, due: 0 }, 1200, 1000);
        expect(split).toEqual({ cash: 1000, online: 0, due: 0 });
        expect(validatePaymentSplit(1200, split, 5)).toMatchObject({ ok: false, difference: 200 });
        expect(restInDue(1200, split)).toMatchObject({ due: 200, advance: 0 });
        // 400 cash + 600 online to ₹2,000: online stays ₹600
        expect(editedPaymentSplit({ cash: 400, online: 600, due: 0 }, 2000, 1000)).toEqual({ cash: 400, online: 600, due: 0 });
    });

    test('B1(b): 700 cash + 300 due cut to ₹500: nothing is moved, the form shows ₹500 extra', () => {
        const split = editedPaymentSplit({ cash: 700, online: 0, due: 300 }, 500, 1000);
        expect(split).toEqual({ cash: 700, online: 0, due: 300 });
        expect(validatePaymentSplit(500, split, 5)).toMatchObject({ ok: false, difference: -500 });
    });

    test('BA-09: an edit ₹1–₹4 short is ignored like a new bill (BF-IGNORE), not pushed into a leg', () => {
        const split = editedPaymentSplit({ cash: 999, online: 0, due: 0 }, 1000, 1200);
        expect(split).toEqual({ cash: 999, online: 0, due: 0 });
        expect(buildPaymentSplit(split, 1000, 5)).toMatchObject({ cash: 999, ignoredDiff: 1 });
        // a paise remainder still settles (#129)
        expect(editedPaymentSplit({ cash: 487.5, online: 500, due: 0 }, 987, 987.5)).toEqual({ cash: 488, online: 499, due: 0 });
    });

    test('BA-04 / B2 / DA-3 / TA-1 (AC3): cash or online below what was paid later on the bill is blocked', () => {
        const bill = { id: 'r', timestamp: at, total: 1000, payment: { cash: 600, online: 0, due: 400 }, payments: [{ id: 'x', cash: 600, online: 0, amount: 600, at: later }] };
        expect(editBelowLaterPayments(bill, { cash: 0, online: 0 })).toEqual({ leg: 'cash', later: 600 });
        expect(editBelowLaterPayments(bill, { cash: 500, online: 0 })).toEqual({ leg: 'cash', later: 600 });
        // moving the later ₹600 from cash to online would count it twice (TA-1)
        expect(editBelowLaterPayments(bill, { cash: 0, online: 600 })).toEqual({ leg: 'cash', later: 600 });
        expect(editBelowLaterPayments(bill, { cash: 600, online: 0 })).toBeNull();
        expect(editBelowLaterPayments({ ...bill, payments: [] }, { cash: 0, online: 0 })).toBeNull();
        expect(editBelowLaterPayments({ ...bill, payment: { cash: 0, online: 600, due: 400 }, payments: [{ id: 'y', cash: 0, online: 600, at: later }] }, { cash: 600, online: 0 }))
            .toEqual({ leg: 'online', later: 600 });
    });

    test('BA-02: an edit that leaves a due re-opens a cleared bill; nothing due keeps it cleared', () => {
        const cleared = { cleared: true, clearedAt: 'x', clearedBy: 'u', clearedByName: 'U' };
        const owes = withClearedFromDue({ id: 's', total: 1300, payment: { cash: 1000, online: 0, due: 300 }, ...cleared });
        expect(owes).not.toHaveProperty('cleared');
        expect(owes).not.toHaveProperty('clearedBy');
        expect(outstandingDue(owes)).toBe(300);
        const none = withClearedFromDue({ id: 's', total: 1000, payment: { cash: 1000, online: 0, due: 0 }, ...cleared });
        expect(none.cleared).toBe(true);
        // an old bill cleared with its due still stored stays cleared when the edit doesn't raise the due
        const stale = { id: 's', total: 500, payment: { cash: 0, online: 0, due: 500 }, ...cleared };
        expect(withClearedFromDue({ ...stale, customerName: 'New name' }, stale).cleared).toBe(true);
        expect(withClearedFromDue({ ...stale, total: 600, payment: { cash: 0, online: 0, due: 600 } }, stale)).not.toHaveProperty('cleared');
    });

    test('DB-2: an old-app payment saved as `amount` on a bill paid online counts once, as online', () => {
        // ₹1,53,760 sale; the old app added a later ₹1,53,273 to payment.online and stored payments[{amount}]
        const bill = { id: 'old', timestamp: at, total: 153760, payment: { cash: 0, online: 153760, due: 0 }, payments: [{ amount: 153273, date: '2026-12-09T10:00:00' }] };
        expect(saleTimePayment(bill)).toEqual({ cash: 0, online: 487 });
        expect(paymentBreakdown(bill).later).toEqual({ cash: 0, online: 153273, total: 153273 });
        const ev = dueEvents({ bills: { retail: [bill] }, from: at, to: later + 86400000 });
        expect(ev).toHaveLength(1);
        expect(ev[0]).toMatchObject({ cash: 0, online: 153273 });
        // a pre-#107 entry whose cash is on the bill stays cash
        const cashBill = { id: 'c', timestamp: at, total: 1000, payment: { cash: 1000, online: 0, due: 0 }, payments: [{ amount: 600, date: '2026-12-09T10:00:00' }] };
        expect(saleTimePayment(cashBill)).toEqual({ cash: 400, online: 0 });
    });
});
