/**
 * @fileoverview The bill forms' Phone field (D-123): normalising and checking a number or UPI ID,
 * how it is stored on the bill, the auto-fill from the party's last bill, and that Ask never gets it.
 */
import { billContact, billContactText, contactFields, lastPartyContact, readContact, withBillContact } from '../utils/party-contact.js';
import { autoFillPartyPhone, bindPartyPhone, setPartyPhone } from '../ui/party-phone.js';
import { scrubPayload } from '../utils/contact-scrub.js';
import { AppState } from '../utils/state.js';

describe('readContact: a 10-digit mobile number or a UPI ID', () => {
    test.each([
        ['9876543210', 'phone', '9876543210'],
        ['98765 43210', 'phone', '9876543210'],
        ['+91 98765-43210', 'phone', '9876543210'],
        ['+91-98765-43210', 'phone', '9876543210'],
        ['919876543210', 'phone', '9876543210'],
        ['098765 43210', 'phone', '9876543210'],
        ['(98765) 43210', 'phone', '9876543210'],
        ['ramesh.k@okaxis', 'upi', 'ramesh.k@okaxis'],
        ['9876543210@ybl', 'upi', '9876543210@ybl'],
        [' anil @ paytm ', 'upi', 'anil@paytm']
    ])('%s → %s %s', (raw, kind, value) => {
        expect(readContact(raw)).toEqual({ kind, value, valid: true });
    });

    test('empty is fine; anything else is not, kept as typed without spaces', () => {
        expect(readContact('')).toEqual({ kind: '', value: '', valid: true });
        expect(readContact('   ')).toEqual({ kind: '', value: '', valid: true });
        expect(readContact(null)).toEqual({ kind: '', value: '', valid: true });
        expect(readContact('12345')).toEqual({ kind: '', value: '12345', valid: false });
        expect(readContact('5876543210')).toMatchObject({ valid: false });
        expect(readContact('98765432101')).toMatchObject({ valid: false });
        expect(readContact('ram@')).toEqual({ kind: '', value: 'ram@', valid: false });
        expect(readContact('ram@ok.axis')).toMatchObject({ valid: false });
        expect(readContact('call me')).toMatchObject({ valid: false });
    });
});

describe('stored on the bill: customerPhone for a number, customerUpi for a UPI ID', () => {
    test('contactFields', () => {
        expect(contactFields('+91 98765 43210')).toEqual({ customerPhone: '9876543210' });
        expect(contactFields('anil@okaxis')).toEqual({ customerUpi: 'anil@okaxis' });
        expect(contactFields('0755 234')).toEqual({ customerPhone: '0755234' });
        expect(contactFields('anil@')).toEqual({ customerUpi: 'anil@' });
        expect(contactFields('')).toEqual({});
    });

    test('an edit replaces both, an emptied field removes them, old keys stay', () => {
        const bill = { id: 'b1', customerName: 'Ram', customerPhone: '9111111111', phone: '9222222222' };
        expect(withBillContact(bill, 'ram@ybl')).toEqual({ id: 'b1', customerName: 'Ram', customerUpi: 'ram@ybl', phone: '9222222222' });
        expect(withBillContact({ ...bill, customerUpi: 'x@y' }, '')).toEqual({ id: 'b1', customerName: 'Ram', phone: '9222222222' });
        expect(bill.customerPhone).toBe('9111111111');
        expect(billContactText({ customerPhone: '9111111111' })).toBe('9111111111');
        expect(billContactText({ customerUpi: 'ram@ybl', customerPhone: '9111111111' })).toBe('ram@ybl');
        expect(billContactText({ customerName: 'Ram - 9111111111' })).toBe('');
    });

    test('billContact: a valid UPI ID, else a valid number, else an old "Name - Number"', () => {
        expect(billContact({ customerUpi: 'ram@ybl', customerPhone: '9111111111' })).toBe('ram@ybl');
        expect(billContact({ customerPhone: '9111111111' })).toBe('9111111111');
        expect(billContact({ customerPhone: '12345', mobile: '+91 92222 22222' })).toBe('9222222222');
        expect(billContact({ customerName: 'Ram - 9333333333' })).toBe('9333333333');
        expect(billContact({ customerName: 'Ram 12' })).toBe('');
    });
});

describe('auto-fill from the party\'s last loaded bill', () => {
    const purchases = [
        { id: 'p1', customerName: 'Anil Bhaiya', customerPhone: '9111111111', timestamp: 100 },
        { id: 'p2', customerName: 'anil  bhaiya', timestamp: 300 },
        { id: 'p3', customerName: 'Sunil', customerPhone: '9444444444', timestamp: 500 }
    ];
    const retail = [
        { id: 'r1', customerName: 'Anil Bhaiya - 9222222222', timestamp: 200 },
        { id: 'r2', customerName: 'Anil Bhaiya', customerUpi: 'anil@ybl', timestamp: 250, voided: true }
    ];

    test('the latest bill of the same party that has one (old "Name - Number" bills count too)', () => {
        expect(lastPartyContact('ANIL BHAIYA', [purchases, retail, null])).toBe('9222222222');
        expect(lastPartyContact('Anil Bhaiya', [purchases])).toBe('9111111111');
        expect(lastPartyContact('Sunil', [purchases, retail])).toBe('9444444444');
        expect(lastPartyContact('Anil', [purchases, retail])).toBe('');
        expect(lastPartyContact('', [purchases])).toBe('');
        expect(lastPartyContact('Anil Bhaiya', [[...retail.slice(1), { customerName: 'Anil Bhaiya', customerUpi: 'anil@okaxis', timestamp: 900 }]])).toBe('anil@okaxis');
    });

    describe('on the form', () => {
        beforeAll(() => bindPartyPhone());
        beforeEach(() => {
            document.body.innerHTML = '<input id="saleCustomerName"><input id="saleCustomerPhone"><p id="saleCustomerPhoneHint" hidden></p>';
            AppState.purchaseHistory = purchases;
            AppState.retailSalesHistory = retail;
            AppState.salesHistory = [];
        });
        const name = () => /** @type {HTMLInputElement} */ (document.getElementById('saleCustomerName'));
        const phone = () => /** @type {HTMLInputElement} */ (document.getElementById('saleCustomerPhone'));
        const choose = (value) => { name().value = value; name().dispatchEvent(new Event('change', { bubbles: true })); };

        test('fills an empty field; another known name replaces what it filled; an unknown one empties it', () => {
            choose('Sunil');
            expect(phone().value).toBe('9444444444');
            choose('Anil Bhaiya');
            expect(phone().value).toBe('9222222222');
            choose('Someone New');
            expect(phone().value).toBe('');
        });

        test('never over what the user typed or a saved bill put there', () => {
            phone().value = '98765';
            phone().dispatchEvent(new Event('input', { bubbles: true }));
            choose('Sunil');
            expect(phone().value).toBe('98765');
            setPartyPhone('saleCustomerPhone', '9555555555');
            choose('Sunil');
            expect(phone().value).toBe('9555555555');
            choose('Sunil');
            autoFillPartyPhone('saleCustomerName');
            expect(phone().value).toBe('9555555555');
        });

        test('typing over an auto-filled number makes it the user\'s', () => {
            choose('Sunil');
            phone().value = '9666666666';
            phone().dispatchEvent(new Event('input', { bubbles: true }));
            choose('Anil Bhaiya');
            expect(phone().value).toBe('9666666666');
        });

        test('the hint shows when the field is left with something that is not a number or UPI ID; never blocks', () => {
            const hint = document.getElementById('saleCustomerPhoneHint');
            phone().value = '98765';
            phone().dispatchEvent(new Event('input', { bubbles: true }));
            expect(hint.hidden).toBe(true);
            phone().dispatchEvent(new Event('change', { bubbles: true }));
            expect(hint.hidden).toBe(false);
            expect(phone().getAttribute('aria-invalid')).toBe('true');
            phone().value = '98765 43210';
            phone().dispatchEvent(new Event('input', { bubbles: true }));
            expect(hint.hidden).toBe(true);
            expect(phone().hasAttribute('aria-invalid')).toBe(false);
            setPartyPhone('saleCustomerPhone', 'x@');
            expect(hint.hidden).toBe(false);
            setPartyPhone('saleCustomerPhone');
            expect(hint.hidden).toBe(true);
        });
    });
});

test('Ask never gets the Phone field (D-033, D-123)', () => {
    const out = scrubPayload({ bills: [{ customerName: 'Anil', customerPhone: '9876543210', customerUpi: 'anil@okaxis', total: 500 }] });
    expect(out).toEqual({ bills: [{ customerName: 'Anil', total: 500 }] });
    expect(JSON.stringify(scrubPayload({ party: 'Anil', note: 'pay to anil@okaxis or 98765 43210' }))).not.toMatch(/okaxis|43210/);
});
