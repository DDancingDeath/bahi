/**
 * @fileoverview D-126: "Send on WhatsApp" and "Save to contacts" under the bill forms' Phone field.
 * Visibility (a valid mobile only, contacts tick only in the Android app and only for a number not in
 * the contacts, never looking without the permission), the remembered WhatsApp choice, the share after
 * a save with the bill's number (never for a draft, a failed or unconfirmed save), and the contact
 * save with the permission granted, asked, refused or the number already there. Runs on the real
 * billing.html with the Capacitor contacts plugin mocked.
 */
import fs from 'fs';
import path from 'path';

jest.mock('../services/bill-image-share.js', () => ({
    shareBill: jest.fn(),
    shareBillImage: jest.fn(() => Promise.resolve('whatsapp'))
}));

import { shareBillImage } from '../services/bill-image-share.js';
import { contactNumbers, contactTickShown, newContactInput, rememberSendWhatsApp, sendMobile, sendWhatsAppDefault, whatsAppTickShown } from '../utils/bill-send.js';
import { lookUpNumber, resetPhoneContacts, saveToContacts } from '../services/phone-contacts.js';
import { afterBillSaved, resetSendTicks, sendChoices, syncSendTicks } from '../ui/bill-send-ticks.js';
import { bindPartyPhone, restorePartyPhone, setPartyPhone } from '../ui/party-phone.js';
import { billPhone } from '../utils/bill-share.js';
import { PurchaseManager } from '../modules/purchase.js';
import { RetailSaleManager } from '../modules/retail-sale.js';
import { UIManager } from '../ui/ui-manager.js';
import { AppState } from '../utils/state.js';
import { setLang, t } from '../i18n/index.js';

const BILLING = fs.readFileSync(path.join(__dirname, '..', '..', 'templates', 'billing.html'), 'utf8');
const MOBILE = '9876543210';
const BILL = {
    id: 'r1', billNumber: 'S20261222-001', type: 'retail', isPurchase: false, customerName: 'Ramesh',
    customerPhone: MOBILE, items: [{ itemId: 'rice', name: 'Rice', qty: 10, rate: 30, total: 300 }],
    total: 300, saleTotal: 300, payment: { cash: 0, online: 300, due: 0 }, date: '2026-12-22T10:00:00.000Z', timestamp: 1
};

/** A contacts plugin as @capacitor-community/contacts 7 answers. */
function contactsMock({ permission = 'granted', asked = 'granted', numbers = [] } = {}) {
    const plugin = {
        checkPermissions: jest.fn(async () => ({ contacts: permission })),
        requestPermissions: jest.fn(async () => { permission = asked; return { contacts: asked }; }),
        getContacts: jest.fn(async () => ({ contacts: numbers.map((n, i) => ({ contactId: String(i), phones: [{ type: 'mobile', number: n }] })) })),
        createContact: jest.fn(async () => ({ contactId: 'new' }))
    };
    window.Capacitor = { isNativePlatform: () => true, isPluginAvailable: (n) => n === 'Contacts', Plugins: { Contacts: plugin } };
    return plugin;
}

const flush = () => new Promise(r => setTimeout(r, 0));
const tickLabel = (id) => document.getElementById(id).closest('label');
const typePhone = async (id, value) => {
    const input = document.getElementById(id);
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await flush();
    await flush();
};

beforeAll(() => bindPartyPhone());

beforeEach(() => {
    setLang('en');
    localStorage.clear();
    resetPhoneContacts();
    delete window.Capacitor;
    document.body.className = '';
    document.body.innerHTML = `<main><div id="billing" class="tab active">${BILLING}</div></main><div id="toast"></div>`;
    AppState.items = [];
    shareBillImage.mockClear();
    jest.spyOn(UIManager, 'showToast').mockImplementation(() => {});
});

afterEach(() => {
    jest.restoreAllMocks();
    delete window.Capacitor;
});

describe('rules', () => {
    test('the WhatsApp tick needs a 10-digit mobile number, never a UPI ID', () => {
        expect(whatsAppTickShown('98765 43210')).toBe(true);
        expect(whatsAppTickShown('+91 98765-43210')).toBe(true);
        expect(sendMobile('०९८७६५४३२१०')).toBe(MOBILE);
        expect(whatsAppTickShown('ramesh@okaxis')).toBe(false);
        expect(whatsAppTickShown('9876543210@ybl')).toBe(false);
        expect(whatsAppTickShown('12345')).toBe(false);
        expect(whatsAppTickShown('')).toBe(false);
    });

    test('the contacts tick: a mobile in the app; unknown without permission shows; known only when not there', () => {
        const base = { mobile: MOBILE, native: true };
        expect(contactTickShown({ ...base, native: false, permission: 'granted', inContacts: false })).toBe(false);
        expect(contactTickShown({ ...base, mobile: '' })).toBe(false);
        expect(contactTickShown({ ...base, permission: 'prompt', inContacts: null })).toBe(true);
        expect(contactTickShown({ ...base, permission: 'denied', inContacts: null })).toBe(true);
        expect(contactTickShown({ ...base, permission: 'granted', inContacts: true })).toBe(false);
        expect(contactTickShown({ ...base, permission: 'granted', inContacts: false })).toBe(true);
        expect(contactTickShown({ ...base, permission: 'granted', inContacts: null })).toBe(false);
    });

    test('the WhatsApp choice: off the first time, then the last choice on this phone', () => {
        expect(sendWhatsAppDefault()).toBe(false);
        rememberSendWhatsApp(true);
        expect(sendWhatsAppDefault()).toBe(true);
        rememberSendWhatsApp(false);
        expect(sendWhatsAppDefault()).toBe(false);
    });

    test('contact numbers are read as 10 digits; a new contact gets the name and +91 number', () => {
        const set = contactNumbers([{ phones: [{ number: '+91 98765-43210' }, { number: '022 1234' }] }, { phones: null }, {}]);
        expect([...set]).toEqual([MOBILE]);
        expect(newContactInput(' Ramesh ', MOBILE)).toEqual({
            contact: { name: { given: 'Ramesh' }, phones: [{ type: 'mobile', number: '+919876543210', isPrimary: true }] }
        });
    });
});

describe('the ticks on the form', () => {
    test('web: the WhatsApp tick follows the phone; the contacts tick never shows', async () => {
        const row = document.getElementById('saleCustomerPhoneSendTicks');
        expect(row.hidden).toBe(true);
        await typePhone('saleCustomerPhone', MOBILE);
        expect(row.hidden).toBe(false);
        expect(tickLabel('saleCustomerPhoneSendWa').hidden).toBe(false);
        expect(tickLabel('saleCustomerPhoneSaveContact').hidden).toBe(true);
        await typePhone('saleCustomerPhone', 'ramesh@okaxis');
        expect(row.hidden).toBe(true);
        await typePhone('saleCustomerPhone', '98765');
        expect(row.hidden).toBe(true);
    });

    test('app, permission not granted: the contacts tick shows and the contacts are never read or asked for', async () => {
        const plugin = contactsMock({ permission: 'prompt' });
        await typePhone('customerPhone', MOBILE);
        expect(tickLabel('customerPhoneSaveContact').hidden).toBe(false);
        expect(plugin.getContacts).not.toHaveBeenCalled();
        expect(plugin.requestPermissions).not.toHaveBeenCalled();
    });

    test('app, permission granted: shown for a new number, hidden for one in the contacts', async () => {
        contactsMock({ numbers: ['+91 99999 11111'] });
        await typePhone('customerPhone', MOBILE);
        expect(tickLabel('customerPhoneSaveContact').hidden).toBe(false);
        await typePhone('customerPhone', '9999911111');
        expect(tickLabel('customerPhoneSaveContact').hidden).toBe(true);
        expect(tickLabel('customerPhoneSendWa').hidden).toBe(false);
    });

    test('a role without the contacts permission never gets the contacts tick', async () => {
        contactsMock({ permission: 'prompt' });
        document.body.className = 'no-perm-contacts';
        await typePhone('customerPhone', MOBILE);
        expect(tickLabel('customerPhoneSaveContact').hidden).toBe(true);
    });

    test('a new bill starts with the last WhatsApp choice and the contacts tick off; ticking remembers', async () => {
        contactsMock({ permission: 'prompt' });
        await typePhone('customerPhone', MOBILE);
        const wa = document.getElementById('customerPhoneSendWa');
        const contact = document.getElementById('customerPhoneSaveContact');
        expect(wa.checked).toBe(false);
        wa.checked = true;
        wa.dispatchEvent(new Event('change', { bubbles: true }));
        contact.checked = true;
        expect(sendChoices('customerName')).toEqual({ mobile: MOBILE, wa: true, contact: true });
        setPartyPhone('customerPhone');
        await flush();
        expect(contact.checked).toBe(false);
        await typePhone('customerPhone', MOBILE);
        expect(wa.checked).toBe(true);
        expect(sendWhatsAppDefault()).toBe(true);
    });

    test('a hidden tick is never acted on', async () => {
        await typePhone('customerPhone', MOBILE);
        document.getElementById('customerPhoneSendWa').checked = true;
        await typePhone('customerPhone', 'ramesh@okaxis');
        expect(sendChoices('customerName')).toEqual({ mobile: '', wa: false, contact: false });
    });

    test('a number changed while the lookup runs keeps the newer answer', async () => {
        contactsMock({ numbers: [] });
        const input = document.getElementById('customerPhone');
        input.value = MOBILE;
        const first = syncSendTicks(input);
        input.value = 'ramesh@okaxis';
        await syncSendTicks(input);
        await first;
        expect(tickLabel('customerPhoneSaveContact').hidden).toBe(true);
        await resetSendTicks('customerPhone');
    });
});

describe('after the save', () => {
    const choices = (o = {}) => ({ mobile: MOBILE, wa: true, contact: false, ...o });

    test('a bill opened to edit starts with Send on WhatsApp off, whatever the last choice', async () => {
        rememberSendWhatsApp(true);
        setPartyPhone('customerPhone', MOBILE, { editing: true });
        await flush();
        expect(document.getElementById('customerPhoneSendWa').checked).toBe(false);
        setPartyPhone('customerPhone', MOBILE);
        await flush();
        expect(document.getElementById('customerPhoneSendWa').checked).toBe(true);
        // An unsaved edit put back (Undo, its draft, the auto-save) stays off too
        restorePartyPhone('customerName', MOBILE, { editing: true });
        await flush();
        expect(document.getElementById('customerPhoneSendWa').checked).toBe(false);
    });

    test('browser: a share long after the tap (no user activation) is not tried; a message says how to send', async () => {
        Object.defineProperty(navigator, 'userActivation', { configurable: true, value: { isActive: false } });
        try {
            await afterBillSaved(choices(), BILL, 'retail');
            expect(shareBillImage).not.toHaveBeenCalled();
            expect(UIManager.showToast).toHaveBeenCalledWith(t('msg.bill_send.tap_whatsapp'), 'info');
            navigator.userActivation.isActive = true;
            await afterBillSaved(choices(), BILL, 'retail');
            expect(shareBillImage).toHaveBeenCalledTimes(1);
        } finally {
            delete navigator.userActivation;
        }
    });

    test('two saves in a row share one after the other', async () => {
        let first;
        shareBillImage.mockImplementationOnce(() => new Promise(r => { first = r; }));
        const a = afterBillSaved(choices(), BILL, 'retail');
        const b = afterBillSaved(choices(), { ...BILL, id: 'r2' }, 'retail');
        await flush();
        expect(shareBillImage).toHaveBeenCalledTimes(1);
        first('whatsapp');
        await Promise.all([a, b]);
        expect(shareBillImage).toHaveBeenCalledTimes(2);
        expect(shareBillImage.mock.calls[1][0].id).toBe('r2');
    });

    test('an auto-filled number is worked out again for the name before the ticks are read', async () => {
        AppState.purchaseHistory = [{ id: 'old', customerName: 'Sita', customerPhone: '9999911111', timestamp: 1 }];
        AppState.retailSalesHistory = [];
        AppState.salesHistory = [];
        const input = document.getElementById('customerPhone');
        input.value = MOBILE;
        input.dataset.auto = '1';
        await syncSendTicks(input);
        document.getElementById('customerPhoneSendWa').checked = true;
        document.getElementById('customerName').value = 'Sita';
        expect(sendChoices('customerName')).toMatchObject({ mobile: '9999911111', wa: true });
    });

    test('the saved bill picture goes to the bill number\'s chat, not marked COPY', async () => {
        await afterBillSaved(choices(), BILL, 'retail');
        expect(shareBillImage).toHaveBeenCalledTimes(1);
        const [payload, opts] = shareBillImage.mock.calls[0];
        expect(billPhone(payload)).toBe(`91${MOBILE}`);
        expect(payload.isCopy).toBe(false);
        expect(payload.isDraft).toBeFalsy();
        expect(opts.type).toBe('retail');
        expect(opts.text).toContain(MOBILE);
    });

    test('never for a draft, a failed save, an unticked box or a number other than the ticked one', async () => {
        await afterBillSaved(choices(), { ...BILL, isDraft: true }, 'retail');
        await afterBillSaved(choices(), undefined, 'retail');
        await afterBillSaved(choices({ wa: false }), BILL, 'retail');
        await afterBillSaved(choices(), { ...BILL, customerPhone: '9999911111' }, 'retail');
        await afterBillSaved(choices(), { ...BILL, customerPhone: undefined, customerUpi: 'r@okaxis' }, 'retail');
        expect(shareBillImage).not.toHaveBeenCalled();
    });

    test('Save calls the share once the bill is saved (offline-saved too), never when the save failed', async () => {
        document.getElementById('saleCustomerPhone').value = MOBILE;
        await syncSendTicks(document.getElementById('saleCustomerPhone'));
        document.getElementById('saleCustomerPhoneSendWa').checked = true;
        const save = jest.spyOn(RetailSaleManager, '_completeSale').mockResolvedValueOnce(undefined);
        await RetailSaleManager.completeSale();
        await flush();
        expect(shareBillImage).not.toHaveBeenCalled();
        save.mockRejectedValueOnce(new Error('refused'));
        await expect(RetailSaleManager.completeSale()).rejects.toThrow('refused');
        expect(shareBillImage).not.toHaveBeenCalled();
        save.mockResolvedValueOnce({ ...BILL, pendingWrite: true });
        await RetailSaleManager.completeSale();
        await flush();
        expect(shareBillImage).toHaveBeenCalledTimes(1);
        expect(billPhone(shareBillImage.mock.calls[0][0])).toBe(`91${MOBILE}`);
    });

    test('Save & Print: shared only after the printing finishes', async () => {
        const { PrinterService } = await import('../services/printer.js');
        document.getElementById('saleCustomerPhone').value = MOBILE;
        await syncSendTicks(document.getElementById('saleCustomerPhone'));
        document.getElementById('saleCustomerPhoneSendWa').checked = true;
        RetailSaleManager.setSaleItems([{ ...BILL.items[0] }]);
        jest.spyOn(PrinterService, 'beforeSavePrint').mockResolvedValue('print');
        jest.spyOn(PrinterService, 'showSavePrintStatus').mockImplementation(() => {});
        let printed;
        jest.spyOn(PrinterService, 'printBill').mockReturnValue(new Promise(r => { printed = r; }));
        jest.spyOn(RetailSaleManager, '_completeSale').mockImplementation(async (o) => { o.onWriteIssued(BILL); return BILL; });
        const done = RetailSaleManager.printSale();
        await flush();
        expect(shareBillImage).not.toHaveBeenCalled();
        printed(true);
        await done;
        await flush();
        expect(shareBillImage).toHaveBeenCalledTimes(1);
        RetailSaleManager.setSaleItems([]);
    });

    test('Purchase Save: the ticks are read before the save clears the form', async () => {
        const input = document.getElementById('customerPhone');
        input.value = MOBILE;
        await syncSendTicks(input);
        document.getElementById('customerPhoneSendWa').checked = true;
        jest.spyOn(PurchaseManager, '_saveBill').mockImplementation(async () => {
            setPartyPhone('customerPhone');
            return { ...BILL, type: 'purchase', isPurchase: true };
        });
        await PurchaseManager.saveBillToHistory();
        await flush();
        expect(shareBillImage).toHaveBeenCalledTimes(1);
        expect(shareBillImage.mock.calls[0][1].type).toBe('purchase');
    });
});

describe('Save to contacts', () => {
    test('granted: creates the contact with the bill name and number, then shares', async () => {
        const plugin = contactsMock({ numbers: [] });
        await afterBillSaved({ mobile: MOBILE, wa: true, contact: true }, BILL, 'retail');
        expect(plugin.createContact).toHaveBeenCalledWith(newContactInput('Ramesh', MOBILE));
        expect(UIManager.showToast).not.toHaveBeenCalled();
        expect(shareBillImage).toHaveBeenCalledTimes(1);
        expect(plugin.createContact.mock.invocationCallOrder[0]).toBeLessThan(shareBillImage.mock.invocationCallOrder[0]);
    });

    test('not granted: asked at save time; allowed creates it', async () => {
        const plugin = contactsMock({ permission: 'prompt', asked: 'granted' });
        expect(await saveToContacts({ name: 'Ramesh', mobile: MOBILE })).toBe('created');
        expect(plugin.requestPermissions).toHaveBeenCalledTimes(1);
        expect(plugin.createContact).toHaveBeenCalledTimes(1);
        expect(await lookUpNumber(MOBILE)).toEqual({ permission: 'granted', inContacts: true });
    });

    test('refused: nothing created, a small toast, the bill still shared', async () => {
        const plugin = contactsMock({ permission: 'prompt', asked: 'denied' });
        await afterBillSaved({ mobile: MOBILE, wa: true, contact: true }, BILL, 'retail');
        expect(plugin.createContact).not.toHaveBeenCalled();
        expect(UIManager.showToast).toHaveBeenCalledWith(t('msg.bill_send.contact_denied'), 'warning');
        expect(shareBillImage).toHaveBeenCalledTimes(1);
    });

    test('already in the contacts: skipped silently', async () => {
        const plugin = contactsMock({ numbers: ['+919876543210'] });
        await afterBillSaved({ mobile: MOBILE, wa: false, contact: true }, BILL, 'retail');
        expect(plugin.createContact).not.toHaveBeenCalled();
        expect(UIManager.showToast).not.toHaveBeenCalled();
    });

    test('a plugin failure never throws; a toast says so', async () => {
        const plugin = contactsMock({ numbers: [] });
        plugin.createContact.mockRejectedValueOnce(new Error('boom'));
        jest.spyOn(console, 'warn').mockImplementation(() => {});
        await afterBillSaved({ mobile: MOBILE, wa: false, contact: true }, BILL, 'retail');
        expect(UIManager.showToast).toHaveBeenCalledWith(t('msg.bill_send.contact_failed'), 'warning');
    });

    test('the web has no contacts: unsupported, nothing asked', async () => {
        expect(await saveToContacts({ name: 'Ramesh', mobile: MOBILE })).toBe('unsupported');
        expect(await lookUpNumber(MOBILE)).toEqual({ permission: '', inContacts: null });
    });
});
