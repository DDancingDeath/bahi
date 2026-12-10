/**
 * @fileoverview Big bill (D-087): the setting's defaults and limits, the crossing rule and the party text.
 */
import { bigBillSettings, parseBigBillAmount, crossesBigBill, partyFirstName, bigBillEventId } from '../utils/big-bill.js';

describe('big bill', () => {
    test('unset: on, ₹50,000, owners only; bad amounts fall back', () => {
        expect(bigBillSettings(undefined)).toEqual({ on: true, amount: 50000, managers: false });
        expect(bigBillSettings({ on: false, amount: 10000, managers: true })).toEqual({ on: false, amount: 10000, managers: true });
        expect(bigBillSettings({ amount: 5 }).amount).toBe(50000);
    });

    test('amount field: whole rupees, ₹1,000 or more', () => {
        expect(parseBigBillAmount('50,000')).toBe(50000);
        expect(parseBigBillAmount(' 10000 ')).toBe(10000);
        expect(parseBigBillAmount('999')).toBeNull();
        expect(parseBigBillAmount('1000.5')).toBeNull();
        expect(parseBigBillAmount('abc')).toBeNull();
    });

    test('under / at / above, and an edit only when it crosses', () => {
        const s = { on: true, amount: 50000 };
        expect(crossesBigBill(49999.99, null, s)).toBe(false);
        expect(crossesBigBill(50000, null, s)).toBe(true);
        expect(crossesBigBill(80000, undefined, s)).toBe(true);
        expect(crossesBigBill(80000, 40000, s)).toBe(true);
        expect(crossesBigBill(80000, 50000, s)).toBe(false);
        expect(crossesBigBill(80000, null, { ...s, on: false })).toBe(false);
    });

    test('party: the first name only, never a number or email (D-033)', () => {
        expect(partyFirstName({ customerName: 'Ramesh Kisan' })).toBe('Ramesh');
        expect(partyFirstName({ customerName: '9876543210 Ramesh' })).toBe('');
        expect(partyFirstName({ customerName: 'a@b.in' })).toBe('');
        expect(partyFirstName({ customerName: 'N/A' })).toBe('');
        expect(partyFirstName({})).toBe('');
    });

    test('one event id per bill', () => {
        expect(bigBillEventId('purchases', 'abc')).toBe('bigbill-purchases-abc');
        expect(bigBillEventId('retailSales', 'a/b c')).toBe('bigbill-retailSales-a_b_c');
    });
});
