/**
 * @fileoverview The bill forms' Phone field (D-123): normalising and checking a number or UPI ID,
 * how it is stored on the bill, the auto-fill from the party's last bill, and that Ask never gets it.
 */
import { billContact, billContactText, contactFields, lastPartyContact, nameNumber, readContact, withBillContact } from '../utils/party-contact.js';
import { autoFillPartyPhone, bindPartyPhone, partyPhoneText, partyPhoneTyped, restorePartyPhone, setPartyPhone } from '../ui/party-phone.js';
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
        [' anil @ paytm ', 'upi', 'anil@paytm'],
        ['९८७६५ ४३२१०', 'phone', '9876543210']
    ])('%s → %s %s', (raw, kind, value) => {
        expect(readContact(raw)).toEqual({ kind, value, valid: true });
    });

    test('empty is fine; anything else is not, kept as typed', () => {
        expect(readContact('')).toEqual({ kind: '', value: '', valid: true });
        expect(readContact('   ')).toEqual({ kind: '', value: '', valid: true });
        expect(readContact(null)).toEqual({ kind: '', value: '', valid: true });
        expect(readContact('12345')).toEqual({ kind: '', value: '12345', valid: false });
        expect(readContact('5876543210')).toMatchObject({ valid: false });
        expect(readContact('98765432101')).toMatchObject({ valid: false });
        expect(readContact('ram@')).toEqual({ kind: '', value: 'ram@', valid: false });
        expect(readContact(' call me ')).toEqual({ kind: '', value: 'call me', valid: false });
        expect(readContact('ram@ok.axis')).toMatchObject({ valid: false });
        expect(readContact('call me')).toMatchObject({ valid: false });
    });
});

describe('stored on the bill: customerPhone for a number, customerContact for anything else (a UPI ID too: it goes in the note)', () => {
    test('contactFields', () => {
        expect(contactFields('+91 98765 43210')).toEqual({ customerPhone: '9876543210' });
        // A UPI ID goes in the note (owner, 24 Dec): never written as customerUpi now
        expect(contactFields('anil@okaxis')).toEqual({ customerContact: 'anil@okaxis' });
        // Never a phone or UPI ID that isn't one: Dues' Call / Remind and the chat read only valid ones
        expect(contactFields('0755 234')).toEqual({ customerContact: '0755 234' });
        expect(contactFields('anil@')).toEqual({ customerContact: 'anil@' });
        expect(contactFields('x'.repeat(100)).customerContact).toHaveLength(80);
        expect(contactFields('')).toEqual({});
    });

    test('an edit replaces both, an emptied field removes them, old keys stay', () => {
        const bill = { id: 'b1', customerName: 'Ram', customerPhone: '9111111111', phone: '9222222222' };
        expect(withBillContact(bill, 'ram@ybl')).toEqual({ id: 'b1', customerName: 'Ram', customerContact: 'ram@ybl', phone: '9222222222' });
        // An old bill's customerUpi stays on an edit (read and printed as before)
        expect(withBillContact({ ...bill, customerUpi: 'x@ybl', customerContact: 'z' }, '')).toEqual({ id: 'b1', customerName: 'Ram', customerUpi: 'x@ybl', phone: '9222222222' });
        expect(withBillContact(bill, '12345')).toEqual({ id: 'b1', customerName: 'Ram', customerContact: '12345', phone: '9222222222' });
        expect(bill.customerPhone).toBe('9111111111');
        expect(billContactText({ customerPhone: '9111111111' })).toBe('9111111111');
        expect(billContactText({ customerUpi: 'ram@ybl', customerPhone: '9111111111' })).toBe('9111111111');
        expect(billContactText({ customerUpi: 'ram@ybl' })).toBe('');
        expect(billContactText({ customerContact: '12345' })).toBe('12345');
        expect(billContactText({ phone: '9222222222' })).toBe('9222222222');
        expect(billContactText({ customerName: 'Ram - 9111111111' })).toBe('');
        expect(nameNumber('Ram - +91 93333 33333')).toBe('9333333333');
        expect(nameNumber('Shop 12')).toBe('');
    });

    test('billContact: a valid UPI ID, else a valid number, else an old "Name - Number"', () => {
        expect(billContact({ customerUpi: 'ram@ybl', customerPhone: '9111111111' })).toBe('ram@ybl');
        expect(billContact({ customerPhone: '9111111111' })).toBe('9111111111');
        expect(billContact({ customerPhone: '12345', mobile: '+91 92222 22222' })).toBe('9222222222');
        expect(billContact({ customerName: 'Ram - 9333333333' })).toBe('9333333333');
        expect(billContact({ customerName: 'Ram 12' })).toBe('');
        expect(billContact({ customerContact: '9333333333x' })).toBe('');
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

    test('the latest bill of the same party that has one (old "Name - Number" bills count too); none when they differ', () => {
        expect(lastPartyContact('Anil Bhaiya', [purchases])).toBe('9111111111');
        expect(lastPartyContact('Anil Bhaiya', [retail])).toBe('9222222222');
        // Two different numbers under one name ("Cash", two Anils): no guess
        expect(lastPartyContact('ANIL BHAIYA', [purchases, retail, null])).toBe('');
        expect(lastPartyContact('Anil Bhaiya', [[...purchases, { customerName: 'Anil Bhaiya', customerPhone: '9111111111', date: '2026-12-01T10:00:00.000Z' }]])).toBe('9111111111');
        expect(lastPartyContact('Sunil', [purchases, retail])).toBe('9444444444');
        expect(lastPartyContact('Anil', [purchases, retail])).toBe('');
        expect(lastPartyContact('', [purchases])).toBe('');
        // A UPI ID is never filled in (it goes in the note); an old UPI bill doesn't hide the number
        expect(lastPartyContact('Anil Bhaiya', [[...retail.slice(1), { customerName: 'Anil Bhaiya', customerUpi: 'anil@okaxis', timestamp: 900 }]])).toBe('');
        expect(lastPartyContact('Anil Bhaiya', [[purchases[0], { customerName: 'Anil Bhaiya', customerUpi: 'anil@okaxis', timestamp: 900 }]])).toBe('9111111111');
    });

    describe('on the form', () => {
        beforeAll(() => bindPartyPhone());
        beforeEach(() => {
            document.body.innerHTML = '<input id="saleCustomerName"><input id="saleCustomerPhone"><p id="saleCustomerPhoneHint" hidden></p>';
            AppState.purchaseHistory = purchases;
            AppState.retailSalesHistory = retail.map(b => ({ ...b, customerName: b.customerName.replace('Anil Bhaiya', 'Asha') }));
            AppState.salesHistory = [];
        });
        const name = () => /** @type {HTMLInputElement} */ (document.getElementById('saleCustomerName'));
        const phone = () => /** @type {HTMLInputElement} */ (document.getElementById('saleCustomerPhone'));
        const choose = (value) => { name().value = value; name().dispatchEvent(new Event('change', { bubbles: true })); };

        test('fills an empty field; another known name replaces what it filled; an unknown one empties it', () => {
            choose('Sunil');
            expect(phone().value).toBe('9444444444');
            choose('Asha');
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
            choose('Asha');
            expect(phone().value).toBe('9666666666');
        });

        test('a save reads the number for the name on the form, also when the name changed with no change event', () => {
            choose('Sunil');
            expect(phone().value).toBe('9444444444');
            // Ctrl+S while still in the name box, a draft or voice Undo: the value changes, no change event
            name().value = 'Asha';
            expect(partyPhoneText('saleCustomerName')).toBe('9222222222');
            name().value = 'Someone New';
            expect(partyPhoneText('saleCustomerName')).toBe('');
            // A typed number is the user's: read as it is
            setPartyPhone('saleCustomerPhone', ' 98765 43210 ');
            name().value = 'Sunil';
            expect(partyPhoneText('saleCustomerName')).toBe('98765 43210');
        });

        test('a draft put back: its own number, else the auto-fill for its name (never the name before\'s)', () => {
            choose('Sunil');
            name().value = 'Asha';
            restorePartyPhone('saleCustomerName', '');
            expect(phone().value).toBe('9222222222');
            restorePartyPhone('saleCustomerName', 'asha@ybl');
            expect(phone().value).toBe('asha@ybl');
            name().value = 'Someone New';
            restorePartyPhone('saleCustomerName', undefined);
            expect(phone().value).toBe('');
        });

        test('a draft keeps only a typed number; put back, an auto-filled one is worked out again for its name', () => {
            choose('Sunil');
            expect(partyPhoneTyped('saleCustomerName')).toBe('');
            restorePartyPhone('saleCustomerName', partyPhoneTyped('saleCustomerName'));
            expect(phone().value).toBe('9444444444');
            name().value = 'Asha';
            expect(partyPhoneText('saleCustomerName')).toBe('9222222222');
            setPartyPhone('saleCustomerPhone', '9777777777');
            expect(partyPhoneTyped('saleCustomerName')).toBe('9777777777');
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
