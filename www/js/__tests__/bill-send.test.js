/**
 * @fileoverview D-126, D-129, D-131, D-133: the customer's WhatsApp toggle at the end of the Phone row, and
 * "WhatsApp to group" and "Save to contacts" in one row under the bill forms' Customer | Phone row.
 * The toggle's state matrix (enabled only for a valid mobile, the disabled tap's message), visibility
 * of the ticks (contacts tick only in the Android app and only for a number not in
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
import { contactNameMap, contactNumbers, contactTickShown, newContactInput, rememberSaveContact, rememberSendWhatsApp, saveContactDefault, sendMobile, sendWhatsAppDefault, rememberSendGroup, saveWaGroupName, sendGroupDefault, waGroupName, waToggleState } from '../utils/bill-send.js';
import { contactFields, findUpiId, partyForPhone } from '../utils/party-contact.js';
import { lookUpNumber, resetPhoneContacts, saveToContacts } from '../services/phone-contacts.js';
import { LEAVE_WAIT_MS, OPEN_WAIT_MS, afterBillSaved, renderGroupName, resetSendTicks, sendChoices, syncSendTicks } from '../ui/bill-send-ticks.js';
import { bindPartyPhone, restorePartyPhone, setPartyPhone } from '../ui/party-phone.js';
import { bindPartySuggest } from '../ui/party-suggest.js';
import { billPhone, buildBillShareCaption, buildBillShareText, buildReprintPayload, receiptPartyLines } from '../utils/bill-share.js';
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
        getContacts: jest.fn(async () => ({
            contacts: numbers.map((n, i) => (typeof n === 'string' ? { number: n } : n))
                .map((c, i) => ({ contactId: String(i), name: { display: c.name || null }, phones: [{ type: 'mobile', number: c.number }] }))
        })),
        createContact: jest.fn(async () => ({ contactId: 'new' }))
    };
    window.Capacitor = { isNativePlatform: () => true, isPluginAvailable: (n) => n === 'Contacts', Plugins: { Contacts: plugin } };
    return plugin;
}

const flush = () => new Promise(r => setTimeout(r, 0));
const tickLabel = (id) => document.getElementById(id).closest('label');
/** The customer's WhatsApp toggle (D-133): [enabled, ON]. */
const waState = (id) => {
    const b = document.getElementById(id);
    return [b.getAttribute('aria-disabled') !== 'true', b.getAttribute('aria-pressed') === 'true'];
};
/** Switches the toggle ON or OFF with taps, as the person would. */
const setWaOn = (id, on) => {
    if (waState(id)[1] !== on) document.getElementById(id).click();
};
const typePhone = async (id, value) => {
    const input = document.getElementById(id);
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await flush();
    await flush();
};

beforeAll(() => {
    bindPartyPhone();
    bindPartySuggest();
});

beforeEach(() => {
    setLang('en');
    localStorage.clear();
    resetPhoneContacts();
    delete window.Capacitor;
    document.body.className = '';
    document.body.innerHTML = `<main><div id="billing" class="tab active">${BILLING}</div></main><div id="toast"></div>`;
    AppState.items = [];
    AppState.purchaseHistory = [];
    AppState.retailSalesHistory = [];
    AppState.salesHistory = [];
    shareBillImage.mockClear();
    jest.spyOn(UIManager, 'showToast').mockImplementation(() => {});
});

afterEach(() => {
    jest.restoreAllMocks();
    delete window.Capacitor;
});

describe('rules', () => {
    test('the customer send needs a 10-digit mobile number, never a UPI ID', () => {
        expect(sendMobile('98765 43210')).toBe(MOBILE);
        expect(sendMobile('+91 98765-43210')).toBe(MOBILE);
        ['ramesh@okaxis', '9876543210@ybl', '12345', ''].forEach(v => expect(sendMobile(v)).toBe(''));
    });

    test('the group: off the first time, then the last choice; its name is one short line on this phone', () => {
        expect(sendGroupDefault()).toBe(false);
        rememberSendGroup(true);
        expect(sendGroupDefault()).toBe(true);
        expect(waGroupName()).toBe('');
        expect(saveWaGroupName('  Ghar \n ka   group ')).toBe('Ghar ka group');
        expect(waGroupName()).toBe('Ghar ka group');
        expect(saveWaGroupName('x'.repeat(80))).toHaveLength(30);
        saveWaGroupName('');
        expect(waGroupName()).toBe('');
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

    // D-133: always shown; enabled only for a 10-digit mobile number, else greyed and OFF with the reason
    test.each([
        ['no number', '', false, [false, false, 'msg.bill_send.wa_need_mobile']],
        ['no number, remembered on', '', true, [false, false, 'msg.bill_send.wa_need_mobile']],
        ['an invalid number', sendMobile('98765'), true, [false, false, 'msg.bill_send.wa_need_mobile']],
        ['a UPI ID', sendMobile('ramesh@okaxis'), true, [false, false, 'msg.bill_send.wa_need_mobile']],
        ['a mobile, off', sendMobile(MOBILE), false, [true, false, '']],
        ['a mobile, on', sendMobile(MOBILE), true, [true, true, '']]
    ])('the WhatsApp toggle: %s', (_what, mobile, on, [enabled, pressed, reason]) => {
        expect(waToggleState({ mobile, on })).toEqual({ enabled, pressed, reason });
        if (reason) expect(t(reason)).toBe('Enter a mobile number first');
    });

    test('the WhatsApp choice: off the first time, then the last choice on this phone', () => {
        expect(sendWhatsAppDefault()).toBe(false);
        rememberSendWhatsApp(true);
        expect(sendWhatsAppDefault()).toBe(true);
        rememberSendWhatsApp(false);
        expect(sendWhatsAppDefault()).toBe(false);
    });

    test('Save to contacts: on the first time, then the last choice on this phone', () => {
        expect(saveContactDefault()).toBe(true);
        rememberSaveContact(false);
        expect(saveContactDefault()).toBe(false);
        rememberSaveContact(true);
        expect(saveContactDefault()).toBe(true);
    });

    test('a number\'s names: the latest loaded bill\'s party (not voided), the contact\'s name', () => {
        const lists = [[
            { customerName: 'Anil', customerPhone: MOBILE, timestamp: 1 },
            { customerName: 'Anil Bhaiya Aadhat', customerPhone: MOBILE, timestamp: 5 },
            { customerName: 'Wrong', customerPhone: MOBILE, timestamp: 9, voided: true }
        ], [{ customerName: 'Old - 9999911111', timestamp: 2 }]];
        expect(partyForPhone(MOBILE, lists)).toBe('Anil Bhaiya Aadhat');
        expect(partyForPhone('9999911111', lists)).toBe('Old');
        expect(partyForPhone('9000000000', lists)).toBe('');
        expect(partyForPhone('r@okaxis', lists)).toBe('');
        const map = contactNameMap([{ name: { display: 'Anil Contact' }, phones: [{ number: '+91 98765 43210' }] }, { name: { given: 'X', family: 'Y' }, phones: [{ number: '9999911111' }] }]);
        expect([...map]).toEqual([[MOBILE, 'Anil Contact'], ['9999911111', 'X Y']]);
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
    // D-131: one tick row under the Customer | Phone row; each tick only when it applies, the row gone when none does
    test.each([
        ['no number', '', '', 'web', false, []],
        ['a short number', '98765', '', 'web', false, []],
        ['a UPI ID', 'ramesh@okaxis', '', 'web', false, []],
        ['a mobile, web', MOBILE, '', 'web', true, []],
        ['a mobile and a group, web', MOBILE, 'Family', 'web', true, ['group']],
        ['a group, no number', '', 'Family', 'web', false, ['group']],
        ['a UPI ID and a group', 'ramesh@okaxis', 'Family', 'web', false, ['group']],
        ['a mobile, app (contacts not asked yet)', MOBILE, '', 'app', true, ['contact']],
        ['a mobile and a group, app', MOBILE, 'Family', 'app', true, ['group', 'contact']],
        ['a mobile, app, a role without phone contacts', MOBILE, '', 'no-perm', true, []],
        ['a mobile already in the contacts, app', MOBILE, '', 'known', true, []],
        ['no number, app', '', '', 'app', false, []]
    ])('%s: the toggle enabled or greyed, the ticks that apply', async (_what, phone, group, where, enabled, _shown) => {
        if (where !== 'web') contactsMock({ permission: where === 'known' ? 'granted' : 'prompt', numbers: where === 'known' ? [MOBILE] : [] });
        if (where === 'no-perm') document.body.className = 'no-perm-contacts';
        if (group) saveWaGroupName(group);
        await typePhone('saleCustomerPhone', phone);
        const toggle = document.getElementById('saleCustomerPhoneSendWa');
        expect(toggle.hidden).toBe(false);
        expect(waState('saleCustomerPhoneSendWa')[0]).toBe(enabled);
        const shown = [['group', 'saleCustomerPhoneSendGroup'], ['contact', 'saleCustomerPhoneSaveContact']]
            .filter(([, id]) => !tickLabel(id).hidden).map(([k]) => k);
        expect(shown).toEqual(_shown);
        expect(document.getElementById('saleCustomerPhoneSendTicks').hidden).toBe(_shown.length === 0);
    });

    test('the toggle ends the Phone row, before the mic, on every form; the tick row holds the group and contacts only', () => {
        document.body.insertAdjacentHTML('beforeend', fs.readFileSync(path.join(__dirname, '..', '..', 'templates', 'wholesale-sales.html'), 'utf8'));
        ['customerPhone', 'saleCustomerPhone', 'wholesaleCustomerPhone'].forEach(id => {
            const toggle = document.getElementById(`${id}SendWa`);
            expect(toggle.tagName).toBe('BUTTON');
            expect(toggle.type).toBe('button');
            expect(toggle.previousElementSibling).toBe(document.getElementById(id).closest('.bill-phone'));
            expect(toggle.parentElement.classList.contains('bill-head')).toBe(true);
            if (id !== 'wholesaleCustomerPhone') expect(toggle.nextElementSibling.matches('[data-voice-mic]')).toBe(true);
            expect(toggle.getAttribute('aria-label')).toBe('Send bill to customer on WhatsApp');
            expect(toggle.title).toBe('Send bill to customer on WhatsApp');
            const row = document.getElementById(`${id}SendTicks`);
            expect(row.previousElementSibling.id).toBe(`${id}Match`);
            expect([...row.querySelectorAll('label')].map(l => l.querySelector('input').id)).toEqual([`${id}SendGroup`, `${id}SaveContact`]);
            row.querySelectorAll('label').forEach(l => expect(l.textContent.replace(/\s+/g, ' ').trim()).not.toBe(''));
        });
        expect(document.querySelector('.bill-actions input[type="checkbox"]')).toBeNull();
        expect(document.querySelectorAll('#billing .bill-actions > .bill-share')).toHaveLength(2);
    });

    test('the toggle: a tap while disabled says why and changes nothing; enabled, one tap switches ON / OFF at once with a message', async () => {
        const id = 'customerPhoneSendWa';
        const toggle = document.getElementById(id);
        await typePhone('customerPhone', '');
        expect(waState(id)).toEqual([false, false]);
        toggle.click();
        expect(waState(id)).toEqual([false, false]);
        expect(UIManager.showToast).toHaveBeenLastCalledWith('Enter a mobile number first', 'info');
        expect(sendWhatsAppDefault()).toBe(false);
        await typePhone('customerPhone', '98765');
        toggle.click();
        expect(waState(id)).toEqual([false, false]);
        await typePhone('customerPhone', MOBILE);
        expect(waState(id)).toEqual([true, false]);
        toggle.click();
        expect(waState(id)).toEqual([true, true]);
        expect(UIManager.showToast).toHaveBeenLastCalledWith('Will send on WhatsApp after save', 'info');
        expect(sendWhatsAppDefault()).toBe(true);
        expect(sendChoices('customerName')).toMatchObject({ mobile: MOBILE, wa: true });
        toggle.click();
        expect(waState(id)).toEqual([true, false]);
        expect(UIManager.showToast).toHaveBeenLastCalledWith("Won't send on WhatsApp", 'info');
        expect(sendWhatsAppDefault()).toBe(false);
        expect(sendChoices('customerName').wa).toBe(false);
        // ON, then the number taken away: greyed and OFF (nothing sent); the choice comes back with the number
        toggle.click();
        await typePhone('customerPhone', 'ramesh@okaxis');
        expect(waState(id)).toEqual([false, false]);
        expect(toggle.hidden).toBe(false);
        expect(sendChoices('customerName').wa).toBe(false);
        await typePhone('customerPhone', MOBILE);
        expect(waState(id)).toEqual([true, true]);
        // Hindi
        await setLang('hi');
        expect(toggle.getAttribute('aria-label')).toBe('ग्राहक को WhatsApp पर बिल भेजें');
        await typePhone('customerPhone', '');
        toggle.click();
        expect(UIManager.showToast).toHaveBeenLastCalledWith('पहले मोबाइल नंबर डालें', 'info');
        await setLang('en');
    });

    test('remembered ON before the number is typed: it counts once the number is in', async () => {
        rememberSendWhatsApp(true);
        await resetSendTicks('customerPhone');
        await typePhone('customerPhone', '');
        expect(waState('customerPhoneSendWa')).toEqual([false, false]);
        expect(sendChoices('customerName').wa).toBe(false);
        await typePhone('customerPhone', MOBILE);
        expect(waState('customerPhoneSendWa')).toEqual([true, true]);
        expect(sendChoices('customerName')).toMatchObject({ mobile: MOBILE, wa: true });
    });

    test('the first bill after the app opens starts with the last choices; the group only with a name set', async () => {
        rememberSendWhatsApp(true);
        rememberSendGroup(true);
        await typePhone('customerPhone', MOBILE);
        expect(sendChoices('customerName')).toMatchObject({ wa: true, group: false });
        saveWaGroupName('Family');
        expect(sendChoices('customerName')).toMatchObject({ wa: true, group: true });
    });

    test('a customer toggle that was disabled sends nothing, even with a number in the box by then', () => {
        rememberSendWhatsApp(true);
        document.getElementById('customerPhone').value = MOBILE;
        expect(sendChoices('customerName')).toMatchObject({ mobile: MOBILE, wa: false });
    });

    test('the group tick reads "WhatsApp to group (name)" with the name from Settings, also after a language change; no name hides it', async () => {
        const name = document.querySelector('#purchaseSection .bill-send-ticks [data-wa-group-name]');
        const label = tickLabel('customerPhoneSendGroup');
        renderGroupName();
        expect(label.hidden).toBe(true);
        saveWaGroupName('<b>Ghar</b>');
        renderGroupName();
        expect(label.hidden).toBe(false);
        expect(label.textContent.replace(/\s+/g, ' ').trim()).toBe('WhatsApp to group (<b>Ghar</b>)');
        expect(name.children).toHaveLength(0);
        await setLang('hi');
        expect(label.textContent.replace(/\s+/g, ' ').trim()).toBe(`${t('ui.billing.send_group')} (<b>Ghar</b>)`);
        await setLang('en');
        const box = document.getElementById('customerPhoneSendGroup');
        box.checked = true;
        box.dispatchEvent(new Event('change', { bubbles: true }));
        expect(sendGroupDefault()).toBe(true);
        saveWaGroupName('');
        renderGroupName();
        expect(label.hidden).toBe(true);
        expect(sendChoices('customerName').group).toBe(false);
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
    });

    test('a role without the contacts permission never gets the contacts tick', async () => {
        contactsMock({ permission: 'prompt' });
        document.body.className = 'no-perm-contacts';
        await typePhone('customerPhone', MOBILE);
        expect(tickLabel('customerPhoneSaveContact').hidden).toBe(true);
    });

    test('a new bill starts with each tick\'s last choice on this phone (WhatsApp off, contacts on the first time); ticking remembers', async () => {
        contactsMock({ permission: 'prompt' });
        await typePhone('customerPhone', MOBILE);
        const contact = document.getElementById('customerPhoneSaveContact');
        expect(waState('customerPhoneSendWa')).toEqual([true, false]);
        expect(contact.checked).toBe(true);
        expect(sendChoices('customerName')).toEqual({ mobile: MOBILE, wa: false, group: false, contact: true });
        setWaOn('customerPhoneSendWa', true);
        contact.checked = false;
        contact.dispatchEvent(new Event('change', { bubbles: true }));
        setPartyPhone('customerPhone');
        await flush();
        await typePhone('customerPhone', MOBILE);
        expect(waState('customerPhoneSendWa')).toEqual([true, true]);
        expect(contact.checked).toBe(false);
        expect(sendWhatsAppDefault()).toBe(true);
        expect(saveContactDefault()).toBe(false);
        // Ticked again: remembered on again
        contact.checked = true;
        contact.dispatchEvent(new Event('change', { bubbles: true }));
        expect(saveContactDefault()).toBe(true);
    });

    test('without a mobile number nothing goes to the customer', async () => {
        await typePhone('customerPhone', MOBILE);
        setWaOn('customerPhoneSendWa', true);
        await typePhone('customerPhone', 'ramesh@okaxis');
        expect(sendChoices('customerName')).toEqual({ mobile: '', wa: false, group: false, contact: false });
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
    const choices = (o = {}) => ({ mobile: MOBILE, wa: true, group: false, contact: false, ...o });

    test('a bill opened to edit starts with every tick off, whatever the last choices', async () => {
        contactsMock({ permission: 'prompt' });
        rememberSendWhatsApp(true);
        rememberSendGroup(true);
        const group = document.getElementById('customerPhoneSendGroup');
        const wa = () => waState('customerPhoneSendWa')[1];
        const contact = document.getElementById('customerPhoneSaveContact');
        setPartyPhone('customerPhone', MOBILE, { editing: true });
        await flush();
        expect([wa(), group.checked, contact.checked]).toEqual([false, false, false]);
        expect(waState('customerPhoneSendWa')[0]).toBe(true);
        // Another number typed on the edit: the contacts tick stays off too
        await typePhone('customerPhone', '9999911111');
        expect(contact.checked).toBe(false);
        setPartyPhone('customerPhone', MOBILE);
        await flush();
        expect([wa(), contact.checked]).toEqual([true, true]);
        // An unsaved edit put back (Undo, its draft, the auto-save) stays off too
        restorePartyPhone('customerName', MOBILE, { editing: true });
        await flush();
        expect([wa(), contact.checked]).toEqual([false, false]);
        // An edit can still send when switched on
        setWaOn('customerPhoneSendWa', true);
        expect(sendChoices('customerName').wa).toBe(true);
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
        setWaOn('customerPhoneSendWa', true);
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
        expect(opts).toMatchObject({ type: 'retail', pictureOnly: true });
        expect(opts.pickChat).toBeFalsy();
    });

    describe('to the group', () => {
        const hide = (v) => {
            Object.defineProperty(document, 'hidden', { configurable: true, get: () => v });
            document.dispatchEvent(new Event('visibilitychange'));
        };
        afterEach(() => { delete document.hidden; jest.useRealTimers(); });

        test('the saved bill, not a draft or copy: WhatsApp asks whom, a note names the group; no number needed', async () => {
            saveWaGroupName('Ghar');
            await afterBillSaved(choices({ mobile: '', wa: false, group: true }), { ...BILL, customerPhone: undefined }, 'retail');
            expect(shareBillImage).toHaveBeenCalledTimes(1);
            const [payload, opts] = shareBillImage.mock.calls[0];
            expect([payload.isCopy, !!payload.isDraft]).toEqual([false, false]);
            expect(opts).toMatchObject({ pickChat: true });
            expect(opts.pictureOnly).toBeFalsy();
            expect(UIManager.showToast).toHaveBeenCalledWith('In WhatsApp, pick Ghar and tap Send.', 'info');
        });

        test('another number than the ticked one stops only the customer, not the group', async () => {
            await afterBillSaved(choices({ group: true }), { ...BILL, customerPhone: '9999911111' }, 'retail');
            expect(shareBillImage).toHaveBeenCalledTimes(1);
            expect(shareBillImage.mock.calls[0][1].pickChat).toBe(true);
        });

        test('app, both ticked: the group waits until the person is back from the customer\'s chat', async () => {
            window.Capacitor = { isNativePlatform: () => true, Plugins: {} };
            const done = afterBillSaved(choices({ group: true }), BILL, 'retail');
            await flush();
            expect(shareBillImage).toHaveBeenCalledTimes(1);
            expect(shareBillImage.mock.calls[0][1].pictureOnly).toBe(true);
            hide(true);
            await flush();
            expect(shareBillImage).toHaveBeenCalledTimes(1);
            hide(false);
            await done;
            expect(shareBillImage).toHaveBeenCalledTimes(2);
            expect(shareBillImage.mock.calls[1][1].pickChat).toBe(true);
        });

        test('app: the customer\'s send did not open WhatsApp, so the group follows after a short wait', async () => {
            jest.useFakeTimers();
            window.Capacitor = { isNativePlatform: () => true, Plugins: {} };
            shareBillImage.mockResolvedValueOnce('failed');
            const done = afterBillSaved(choices({ group: true }), BILL, 'retail');
            await jest.advanceTimersByTimeAsync(LEAVE_WAIT_MS + 1);
            await done;
            expect(shareBillImage).toHaveBeenCalledTimes(2);
        });

        test('app: Android asks which WhatsApp over the app (blurred, not hidden): the group waits for the answer', async () => {
            jest.useFakeTimers();
            window.Capacitor = { isNativePlatform: () => true, Plugins: {} };
            shareBillImage.mockImplementationOnce(async () => { window.dispatchEvent(new Event('blur')); return 'whatsapp'; });
            const done = afterBillSaved(choices({ group: true }), BILL, 'retail');
            await jest.advanceTimersByTimeAsync(LEAVE_WAIT_MS * 5);
            expect(shareBillImage).toHaveBeenCalledTimes(1);
            hide(true);
            await jest.advanceTimersByTimeAsync(1000);
            expect(shareBillImage).toHaveBeenCalledTimes(1);
            hide(false);
            await done;
            expect(shareBillImage).toHaveBeenCalledTimes(2);
        });

        test('app: something over the app before WhatsApp opened does not count as back from WhatsApp', async () => {
            jest.useFakeTimers();
            window.Capacitor = { isNativePlatform: () => true, Plugins: {} };
            shareBillImage.mockImplementationOnce(async () => {
                window.dispatchEvent(new Event('blur'));
                window.dispatchEvent(new Event('focus'));
                return 'whatsapp';
            });
            const done = afterBillSaved(choices({ group: true }), BILL, 'retail');
            await jest.advanceTimersByTimeAsync(1000);
            expect(shareBillImage).toHaveBeenCalledTimes(1);
            hide(true);
            hide(false);
            await done;
            expect(shareBillImage).toHaveBeenCalledTimes(2);
        });

        test('app: WhatsApp said it opened but was never seen: nothing is opened over it, a message says how', async () => {
            jest.useFakeTimers();
            window.Capacitor = { isNativePlatform: () => true, Plugins: {} };
            shareBillImage.mockResolvedValueOnce('whatsapp');
            const done = afterBillSaved(choices({ group: true }), BILL, 'retail');
            await jest.advanceTimersByTimeAsync(OPEN_WAIT_MS + 1);
            await done;
            expect(shareBillImage).toHaveBeenCalledTimes(1);
            expect(UIManager.showToast).toHaveBeenLastCalledWith(t('msg.bill_send.group_later'), 'info');
        });

        test('app: away for long, the old bill is not opened again; back in the app, a message says how to send it', async () => {
            jest.useFakeTimers();
            window.Capacitor = { isNativePlatform: () => true, Plugins: {} };
            const done = afterBillSaved(choices({ group: true }), BILL, 'retail');
            await jest.advanceTimersByTimeAsync(0);
            hide(true);
            await jest.advanceTimersByTimeAsync(11 * 60 * 1000);
            await done;
            expect(shareBillImage).toHaveBeenCalledTimes(1);
            expect(UIManager.showToast).not.toHaveBeenCalledWith(t('msg.bill_send.group_later'), 'info');
            hide(false);
            expect(UIManager.showToast).toHaveBeenLastCalledWith(t('msg.bill_send.group_later'), 'info');
        });

        test('never for a draft or a save that failed', async () => {
            await afterBillSaved(choices({ wa: false, group: true }), { ...BILL, isDraft: true }, 'retail');
            await afterBillSaved(choices({ wa: false, group: true }), undefined, 'retail');
            expect(shareBillImage).not.toHaveBeenCalled();
        });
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
        setWaOn('saleCustomerPhoneSendWa', true);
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
        setWaOn('saleCustomerPhoneSendWa', true);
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
        setWaOn('customerPhoneSendWa', true);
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
        expect(await lookUpNumber(MOBILE)).toEqual({ permission: 'granted', inContacts: true, contactName: 'Ramesh' });
    });

    test('refused: nothing created, a small toast, the bill still shared; the tick goes off and stays off', async () => {
        const plugin = contactsMock({ permission: 'prompt', asked: 'denied' });
        await typePhone('saleCustomerPhone', '9999911111');
        const box = document.getElementById('saleCustomerPhoneSaveContact');
        expect(box.checked).toBe(true);
        await afterBillSaved({ mobile: MOBILE, wa: true, contact: true }, BILL, 'retail');
        expect(plugin.requestPermissions).toHaveBeenCalledTimes(1);
        expect(plugin.createContact).not.toHaveBeenCalled();
        expect(UIManager.showToast).toHaveBeenCalledWith(t('msg.bill_send.contact_denied'), 'warning');
        expect(shareBillImage).toHaveBeenCalledTimes(1);
        expect(box.checked).toBe(false);
        expect(saveContactDefault()).toBe(false);
        // The next bill starts unticked, so its save asks nothing
        setPartyPhone('saleCustomerPhone');
        await typePhone('saleCustomerPhone', MOBILE);
        expect(sendChoices('saleCustomerName').contact).toBe(false);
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
        expect(await lookUpNumber(MOBILE)).toEqual({ permission: '', inContacts: null, contactName: '' });
    });
});

describe('a known number: "Use this name?"', () => {
    const box = () => document.getElementById('customerPhoneMatch');
    const name = () => document.getElementById('customerName');
    const buttons = () => [...box().querySelectorAll('button')].map(b => b.textContent);
    const known = () => {
        AppState.purchaseHistory = [{ id: 'p0', customerName: 'Anil Bhaiya Aadhat', customerPhone: MOBILE, timestamp: 5 }];
    };

    test('a party on the bills under another name: the prompt, Use puts the bill\'s name', async () => {
        known();
        name().value = 'Anil';
        await typePhone('customerPhone', MOBILE);
        expect(box().hidden).toBe(false);
        expect(box().textContent).toContain('98765 43210 is saved as Anil Bhaiya Aadhat. Use this name?');
        expect(box().querySelector('strong').textContent).toBe('Anil Bhaiya Aadhat');
        expect(buttons()).toEqual(['Use', 'Keep mine']);
        box().querySelector('button').click();
        expect(name().value).toBe('Anil Bhaiya Aadhat');
        expect(box().hidden).toBe(true);
        // Filled as a pick: the name suggestion list stays closed (typing would open it)
        const openLists = () => [...document.querySelectorAll('.party-suggest')].filter(l => !l.hidden).length;
        expect(openLists()).toBe(0);
        name().value = 'Anil Bh';
        name().dispatchEvent(new Event('input', { bubbles: true }));
        expect(openLists()).toBe(1);
    });

    test('Keep mine: dismissed for this bill and that number', async () => {
        known();
        name().value = 'Anil';
        await typePhone('customerPhone', MOBILE);
        box().querySelectorAll('button')[1].click();
        expect(name().value).toBe('Anil');
        expect(box().hidden).toBe(true);
        await typePhone('customerPhone', MOBILE);
        expect(box().hidden).toBe(true);
        // A new bill asks again
        setPartyPhone('customerPhone');
        await typePhone('customerPhone', MOBILE);
        expect(box().hidden).toBe(false);
    });

    test('no name yet: the bill\'s name is filled in without asking; the same party asks nothing', async () => {
        known();
        name().value = '';
        await typePhone('customerPhone', MOBILE);
        expect(name().value).toBe('Anil Bhaiya Aadhat');
        expect(box().hidden).toBe(true);
        name().value = 'anil  bhaiya aadhat';
        await typePhone('customerPhone', '9999911111');
        await typePhone('customerPhone', MOBILE);
        expect(box().hidden).toBe(true);
    });

    test('never for a UPI ID or an unknown number', async () => {
        AppState.purchaseHistory = [{ customerName: 'Anil', customerUpi: 'anil@okaxis', timestamp: 1 }];
        name().value = 'Ram';
        await typePhone('customerPhone', 'anil@okaxis');
        expect(box().hidden).toBe(true);
        await typePhone('customerPhone', '9000000000');
        expect(box().hidden).toBe(true);
    });

    test('a saved bill opened to edit: not for its own number, only once the phone is changed', async () => {
        AppState.purchaseHistory = [{ customerName: 'Anil Bhaiya Aadhat', customerPhone: MOBILE, timestamp: 5 }, { customerName: 'Sita', customerPhone: '9999911111', timestamp: 6 }];
        name().value = 'Anil';
        setPartyPhone('customerPhone', MOBILE, { editing: true });
        await flush();
        expect(box().hidden).toBe(true);
        expect(name().value).toBe('Anil');
        await typePhone('customerPhone', '9999911111');
        expect(box().hidden).toBe(false);
        expect(box().textContent).toContain('Sita');
    });

    test('app with the permission: the contact\'s name; with a bill party too, the party first and the contact second', async () => {
        contactsMock({ numbers: [{ number: '+91 98765 43210', name: 'Anil Contact' }] });
        name().value = 'Ram';
        await typePhone('customerPhone', MOBILE);
        expect(box().textContent).toContain('saved as Anil Contact');
        expect(tickLabel('customerPhoneSaveContact').hidden).toBe(true);
        known();
        setPartyPhone('customerPhone');
        await typePhone('customerPhone', MOBILE);
        const lines = [...box().querySelectorAll('p')].map(p => p.textContent);
        expect(lines[0]).toContain('saved as Anil Bhaiya Aadhat');
        expect(lines[1]).toContain("In the phone's contacts: Anil Contact");
        expect(buttons()).toEqual(['Use', 'Keep mine', 'Use this']);
        box().querySelectorAll('button')[2].click();
        expect(name().value).toBe('Anil Contact');
    });

    test('app without the permission: the contacts are never read or asked for; bills still match', async () => {
        const plugin = contactsMock({ permission: 'prompt', numbers: [{ number: MOBILE, name: 'Anil Contact' }] });
        known();
        name().value = 'Ram';
        await typePhone('customerPhone', MOBILE);
        expect(plugin.getContacts).not.toHaveBeenCalled();
        expect(plugin.requestPermissions).not.toHaveBeenCalled();
        expect(box().textContent).toContain('Anil Bhaiya Aadhat');
        expect(box().querySelectorAll('p')).toHaveLength(1);
    });

    test('Hindi', async () => {
        setLang('hi');
        known();
        name().value = 'Ram';
        await typePhone('customerPhone', MOBILE);
        expect(box().textContent).toContain('यह नंबर 98765 43210, Anil Bhaiya Aadhat नाम से सेव है। यही नाम लें?');
        expect(buttons()).toEqual(['यही लें', 'मेरा रखें']);
    });
});

describe('a UPI ID goes in the note (owner, 24 Dec)', () => {
    test('the Phone field: "Mobile number" only; a UPI ID shows "put it in the note" and is not saved as a phone or customerUpi', async () => {
        const input = document.getElementById('customerPhone');
        expect(input.placeholder).toBe('Mobile number');
        expect(document.querySelector('label[for="customerPhone"]').textContent).toBe('Phone');
        await typePhone('customerPhone', 'ramesh@okaxis');
        const hint = document.getElementById('customerPhoneHint');
        expect(hint.hidden).toBe(false);
        expect(hint.textContent).toBe('UPI ID? Put it in the note.');
        expect(contactFields('ramesh@okaxis')).toEqual({ customerContact: 'ramesh@okaxis' });
        expect(document.getElementById('customerPhoneSendTicks').hidden).toBe(true);
        expect(waState('customerPhoneSendWa')[0]).toBe(false);
        await typePhone('customerPhone', '98765');
        expect(hint.textContent).toBe('Not a 10-digit mobile number. It is saved as typed.');
        await typePhone('customerPhone', MOBILE);
        expect(hint.hidden).toBe(true);
        setLang('hi');
        await typePhone('saleCustomerPhone', 'ramesh@okaxis');
        expect(document.getElementById('saleCustomerPhoneHint').textContent).toBe('यूपीआई आईडी? नोट में लिखें।');
    });

    test('finds a UPI ID in a note', () => {
        expect(findUpiId('Pay to ramesh.k@okaxis.')).toBe('ramesh.k@okaxis');
        expect(findUpiId('UPI: 9876543210@ybl, thanks')).toBe('9876543210@ybl');
        expect(findUpiId('mail ram@gmail.com or call')).toBe('');
        expect(findUpiId('')).toBe('');
    });

    test('a note with a UPI ID: the caption and text end with it alone, after the phone; at most five lines', () => {
        const bill = { ...BILL, customerPhone: MOBILE, comments: 'Pay to ramesh@okaxis please', payment: { cash: 0, online: 100, due: 200 }, total: 300 };
        const caption = buildBillShareCaption(buildReprintPayload(bill, 'retail'), 'retail').split('\n');
        expect(caption).toHaveLength(5);
        expect(caption.slice(-2)).toEqual([MOBILE, 'ramesh@okaxis']);
        expect(buildBillShareText(bill, 'retail').split('\n').slice(-2)).toEqual([MOBILE, 'ramesh@okaxis']);
        // No phone: the party line and the UPI ID
        const noPhone = buildBillShareCaption({ ...bill, customerPhone: undefined, payment: { cash: 300, online: 0, due: 0 } }, 'retail').split('\n');
        expect(noPhone.slice(1)).toEqual(['Customer: Ramesh', 'ramesh@okaxis']);
    });

    test('an old bill\'s customerUpi still shows and prints; not printed twice when the printed note has it', () => {
        const old = { ...BILL, customerPhone: undefined, customerUpi: 'ram@ybl' };
        expect(buildBillShareCaption(old, 'retail').split('\n').at(-1)).toBe('ram@ybl');
        expect(receiptPartyLines(old).upi).toBe('ram@ybl');
        expect(receiptPartyLines({ ...old, comments: 'pay ram@ybl', printComments: true }).upi).toBe('');
        expect(receiptPartyLines({ ...old, comments: 'pay ram@ybl', printComments: false }).upi).toBe('ram@ybl');
        // A new bill's UPI ID is in its note: printed with the printed note, not a second time
        expect(receiptPartyLines({ ...BILL, comments: 'pay ram@ybl', printComments: true }).upi).toBe('');
    });

    test('the note\'s UPI ID prints as its own line on every bill kind, even without Print in bill (only the ID)', async () => {
        const { PrinterService } = await import('../services/printer.js');
        // Retail / purchase: the note not printed
        expect(receiptPartyLines({ ...BILL, comments: 'Pay to Ram.K@okaxis today', printComments: false })).toMatchObject({ phone: '98765 43210', upi: 'Ram.K@okaxis' });
        expect(receiptPartyLines({ ...BILL, type: 'purchase', isPurchase: true, comments: 'upi ram@ybl' }).upi).toBe('ram@ybl');
        expect(receiptPartyLines({ ...BILL, comments: 'no id here' }).upi).toBe('');
        // Wholesale: its print payload carries the note (no Print in bill there), so the line prints
        const sent = [];
        jest.spyOn(PrinterService, 'printBill').mockImplementation(async (bill) => { sent.push(bill); return true; });
        await PrinterService.printWholesaleSale({ ...BILL, type: 'wholesale', comments: 'ram@ybl', items: BILL.items }, {});
        expect(receiptPartyLines(sent[0])).toMatchObject({ phone: '98765 43210', upi: 'ram@ybl' });
    });
});
