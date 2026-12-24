/**
 * @fileoverview WhatsApp share of a bill as its receipt picture: one layout with the print,
 * the share path (WhatsApp chat, share sheet, Web Share, download), the text fallback, the
 * caption, the shared text format and press-and-hold for text.
 */
jest.mock('../services/usage.js', () => ({ track: jest.fn() }));

import { PrinterService, loadReceiptDrawing } from '../services/printer.js';
import { renderBillImage, shareBill, shareBillImage } from '../services/bill-image-share.js';
import { SHARE_DOTS } from '../utils/printer-settings.js';
import { billPhone, buildBillShareCaption, buildBillShareText, buildDraftShareText, buildReprintPayload } from '../utils/bill-share.js';
import { installActions } from '../ui/actions.js';
import { UIManager } from '../ui/ui-manager.js';
import { AppState } from '../utils/state.js';
import { setLang } from '../i18n/index.js';

beforeAll(() => loadReceiptDrawing());

let log;
let getContext;
let toBlob;

function fakeContext(canvas) {
    return {
        canvas,
        font: '',
        fillStyle: '',
        textAlign: 'left',
        scale: (x, y) => log.push(['scale', canvas.width, x, y]),
        fillRect: () => {},
        fillText: (s, x, y) => log.push(['text', String(s), x, y]),
        drawImage: () => {},
        measureText: (s) => ({ width: String(s).length * 9 }),
        createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
        putImageData: () => {},
        getImageData: (x, y, w, h) => { log.push(['pixels']); return { data: new Uint8ClampedArray(w * h * 4).fill(255) }; }
    };
}

const BILL = {
    id: 'p1', billNumber: 'P20261125-001', type: 'purchase', isPurchase: true,
    customerName: 'Hitesh - 9876543210', date: '2026-11-24T18:44:00.000Z', timestamp: new Date(2026, 10, 25, 0, 14).getTime(),
    items: [{ itemId: 'm1', name: 'Mahua', rate: 55, qty: 20, total: 1100 }],
    billTotal: 1100, laborCharges: 0, grandTotal: 1100, amountPayable: 1100,
    payment: { cash: 600, online: 0, due: 500 }
};

const texts = () => log.filter(e => e[0] === 'text');

beforeEach(() => {
    log = [];
    localStorage.clear();
    PrinterService.setSharedReceipt(null);
    setLang('en');
    AppState.items = [{ id: 'm1', name: 'Mahua', hindiName: 'महुआ' }];
    getContext = HTMLCanvasElement.prototype.getContext;
    toBlob = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.getContext = function () { return fakeContext(this); };
    HTMLCanvasElement.prototype.toBlob = function (cb) { cb(new Blob(['png'], { type: 'image/png' })); };
    URL.createObjectURL = jest.fn(() => 'blob:x');
    URL.revokeObjectURL = jest.fn();
    jest.spyOn(UIManager, 'showToast').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
    HTMLCanvasElement.prototype.getContext = getContext;
    HTMLCanvasElement.prototype.toBlob = toBlob;
    setLang('en');
});

describe('one receipt layout for the print and the WhatsApp picture', () => {
    test.each([['en'], ['hi']])('same drawing, same lines and places for the same bill (receipt %s)', async (lang) => {
        PrinterService.updateSettings?.({ receiptLang: lang });
        if (lang === 'hi') setLang('hi');
        const manager = PrinterService.manager;
        const draw = jest.spyOn(manager, '_drawBill');
        const payload = buildReprintPayload(BILL, 'purchase');

        manager.billBytes(payload, 384, PrinterService.receiptOptions());
        const printed = texts();
        expect(log.some(e => e[0] === 'pixels')).toBe(true);
        log = [];
        const canvas = await renderBillImage(payload);
        const shared = texts();

        expect(draw).toHaveBeenCalledTimes(2);
        expect(draw.mock.calls[1][1]).toBe(draw.mock.calls[0][1]);
        expect(draw.mock.calls[1][2]).toEqual(draw.mock.calls[0][2]);
        expect(shared).toEqual(printed);
        expect(shared.map(e => e[1])).toEqual(expect.arrayContaining(['Bill: P20261125-001'.replace('Bill', lang === 'hi' ? 'बिल नं.' : 'Bill')].filter(() => lang === 'en')));
        if (lang === 'hi') expect(shared.map(e => e[1]).join(' ')).toMatch(/महुआ/);
        // the picture: 2× on white with a margin, never turned into printer dots
        expect(log).toContainEqual(['scale', SHARE_DOTS, 2, 2]);
        expect(log.some(e => e[0] === 'pixels')).toBe(false);
        expect(canvas.width).toBe(SHARE_DOTS + 64);
    });

    test('a draft is marked on the picture', async () => {
        await renderBillImage({ ...buildReprintPayload(BILL, 'purchase'), isCopy: false, isDraft: true });
        expect(texts().map(e => e[1])).toContain('DRAFT, not saved');
    });

    test('item names come from the catalogue by itemId in the receipt language (2026-12-04)', async () => {
        AppState.items = [{ id: 'm1', name: 'Mahua Dry', hindiName: 'महुआ' }];
        const bill = { ...BILL, items: [{ itemId: 'm1', name: 'Mahua', rate: 55, qty: 20, total: 1100 }, { name: 'महुआ', rate: 1, qty: 1, total: 1 }] };
        PrinterService.setSharedReceipt({ footer: '', qr: false, lang: 'en', density: 'normal', logo: null });
        await renderBillImage(buildReprintPayload(bill, 'purchase'));
        const en = texts().map(e => e[1]);
        expect(en.filter(s => s === 'Mahua Dry')).toHaveLength(2);
        expect(en).not.toContain('Mahua');
        log = [];
        PrinterService.setSharedReceipt({ footer: '', qr: false, lang: 'hi', density: 'normal', logo: null });
        setLang('hi');
        await renderBillImage(buildReprintPayload(bill, 'purchase'));
        expect(texts().map(e => e[1]).filter(s => s === 'महुआ')).toHaveLength(2);
    });

    describe('receipt languages and layout (D-064)', () => {
        const OWNER_LIKE = {
            id: 'p9', billNumber: 'P20261209-026', type: 'purchase', isPurchase: true,
            customerName: 'Test Party', comments: 'sample note', printComments: true,
            timestamp: new Date(2026, 11, 9, 16, 52).getTime(),
            items: [
                { itemId: 'd1', name: 'Dhan', rate: 19, qty: 1100, total: 20900 },
                { itemId: 'd2', name: 'Dhan mota/dagi', rate: 17, qty: 102.3, total: 1739 },
                { itemId: 'j1', name: 'Jau', rate: 0, qty: 0, total: 0 }
            ],
            billTotal: 22639, laborCharges: 109, grandTotal: 22530, amountPayable: 22530,
            payment: { cash: 22530, online: 0, due: 0 }
        };
        const CATALOGUE = [
            { id: 'd1', name: 'Dhan', hindiName: 'धान' },
            { id: 'd2', name: 'Dhan mota/dagi', hindiName: 'धान मोटा/दागी' },
            { id: 'j1', name: 'Jau', hindiName: '' }
        ];
        const render = async (lang, bill = OWNER_LIKE) => {
            AppState.items = CATALOGUE;
            if (lang) PrinterService.setSharedReceipt({ footer: '', qr: false, lang, density: 'normal', logo: null });
            log = [];
            await renderBillImage(bill);
            return texts().map(e => e[1]);
        };

        test('no language set prints Mixed: English header, Hindi table and totals worded like the old slip', async () => {
            setLang('en');
            const shown = await render(null);
            expect(shown).toEqual(expect.arrayContaining(['Receipt', 'Bill: P20261209-026', 'Customer: Test Party', 'Note: sample note']));
            expect(shown).toEqual(expect.arrayContaining(['वस्तु', 'दर(₹)', 'मात्रा(kg)', 'कुल(₹)', 'धान', 'Jau']));
            expect(shown).toEqual(expect.arrayContaining(['मजदूरी:', 'कुल:', 'नकद:', 'by happa']));
            // the old slip: कुल before labour and कुल after it (D-083)
            expect(shown.filter(s => s === 'कुल:')).toHaveLength(2);
            expect(shown).not.toContain('Total:');
            expect(shown).not.toContain('रसीद');
            // a Hindi app changes nothing on a Mixed slip
            setLang('hi');
            expect(await render(null)).toEqual(shown);
        });

        test('English and Hindi stay whole-slip choices, worded like the old slip', async () => {
            const en = await render('en');
            expect(en).toEqual(expect.arrayContaining(['Receipt', 'Item', 'Dhan', 'Labour:', 'Total:', 'Cash:', 'Customer: Test Party']));
            expect(en.filter(s => s === 'Total:')).toHaveLength(2);
            const hi = await render('hi');
            expect(hi).toEqual(expect.arrayContaining(['रसीद', 'बिल: P20261209-026', 'ग्राहक: Test Party', 'नोट: sample note', 'कुल:']));
            expect(hi.filter(s => s === 'कुल:')).toHaveLength(2);
        });

        test('a long item name goes on to a second line instead of being cut', async () => {
            const name = 'धान मोटा/दागी बहुत लम्बा नाम वाला';
            AppState.items = [{ id: 'd2', name: 'Dhan', hindiName: name }];
            PrinterService.setSharedReceipt({ footer: '', qr: false, lang: 'mixed', density: 'normal', logo: null });
            log = [];
            await renderBillImage({ ...OWNER_LIKE, items: [OWNER_LIKE.items[1]] });
            const rows = texts();
            const start = rows.findIndex(e => e[1] === 'कुल(₹)') + 1;
            const nameLines = rows.slice(start).filter(e => e[2] === 2 && !/:/.test(e[1])).map(e => e[1]);
            expect(nameLines.length).toBeGreaterThan(1);
            expect(nameLines.join(' ')).toBe(name);
            // the figures stay on the first line
            expect(rows[start + 1][1]).toBe('17');
        });

        test('the party word follows the bill kind and is never "Supplier"', async () => {
            const sale = { ...OWNER_LIKE, isPurchase: false, type: 'wholesale', billNumber: 'W1', laborCharges: 0, billTotal: 22639, grandTotal: 22639, amountPayable: 22639 };
            for (const lang of ['mixed', 'en']) {
                expect(await render(lang)).toContain('Customer: Test Party');
                expect(await render(lang, sale)).toContain('Customer: Test Party');
            }
            const all = [...await render('hi'), ...await render('hi', sale)];
            expect(all.filter(s => s === 'ग्राहक: Test Party')).toHaveLength(2);
            expect(all.join(' ')).not.toMatch(/Supplier/i);
        });
    });
});

describe('share path', () => {
    const native = (plugins) => ({
        Capacitor: { isNativePlatform: () => true, Plugins: plugins },
        open: jest.fn(),
        navigator: {}
    });
    const fs = () => ({ rmdir: jest.fn().mockResolvedValue(), writeFile: jest.fn().mockResolvedValue({ uri: 'file:///cache/bill-share/x.png' }) });
    const payload = () => buildReprintPayload(BILL, 'purchase');
    const text = buildBillShareText(BILL, 'purchase');

    test('Android: straight to the customer\'s WhatsApp chat with the picture and caption', async () => {
        const AppShell = { shareToWhatsApp: jest.fn().mockResolvedValue({ opened: true }) };
        const Share = { share: jest.fn() };
        const win = native({ Filesystem: fs(), AppShell, Share });
        expect(await shareBillImage(payload(), { type: 'purchase', text, win })).toBe('whatsapp');
        expect(AppShell.shareToWhatsApp).toHaveBeenCalledWith({
            uri: 'file:///cache/bill-share/x.png', phone: '919876543210', text: buildBillShareCaption(payload(), 'purchase')
        });
        expect(win.Capacitor.Plugins.Filesystem.writeFile).toHaveBeenCalledWith(expect.objectContaining({ path: 'bill-share/purchase_bill_P20261125-001_copy.png', directory: 'CACHE' }));
        expect(Share.share).not.toHaveBeenCalled();
    });

    test('Android: the share sheet when WhatsApp is not there or the APK has no method', async () => {
        const Share = { share: jest.fn().mockResolvedValue({}) };
        const notThere = native({ Filesystem: fs(), AppShell: { shareToWhatsApp: jest.fn().mockResolvedValue({ opened: false }) }, Share });
        expect(await shareBillImage(payload(), { type: 'purchase', text, win: notThere })).toBe('sheet');
        const older = native({ Filesystem: fs(), AppShell: {}, Share });
        expect(await shareBillImage(payload(), { type: 'purchase', text, win: older })).toBe('sheet');
        expect(Share.share).toHaveBeenCalledWith(expect.objectContaining({ files: ['file:///cache/bill-share/x.png'], text: expect.stringContaining('#P20261125-001') }));
    });

    test('browser: Web Share with the file, else a download and the text', async () => {
        const share = jest.fn().mockResolvedValue();
        const web = { navigator: { canShare: () => true, share }, open: jest.fn() };
        expect(await shareBillImage(payload(), { type: 'purchase', text, win: web })).toBe('web');
        expect(share.mock.calls[0][0].files[0].name).toBe('purchase_bill_P20261125-001_copy.png');
        expect(share.mock.calls[0][0].text).toBe('Bill #P20261125-001 (COPY) · ₹1,100 · Due ₹500\nCustomer: Hitesh\n9876543210');

        const plain = { navigator: {}, open: jest.fn(() => ({})) };
        expect(await shareBillImage(payload(), { type: 'purchase', text, win: plain })).toBe('download');
        expect(URL.createObjectURL).toHaveBeenCalled();
        expect(plain.open.mock.calls[0][0]).toBe(`https://wa.me/919876543210?text=${encodeURIComponent(text)}`);
    });

    test('a failure sends the text with a toast; closing the sheet does not', async () => {
        const failing = native({ Filesystem: fs(), AppShell: {}, Share: { share: jest.fn().mockRejectedValue(new Error('boom')) } });
        expect(await shareBillImage(payload(), { type: 'purchase', text, win: failing })).toBe('text');
        expect(UIManager.showToast).toHaveBeenCalledWith('The bill picture could not be shared, so the bill went as text.', 'warning');
        expect(failing.open).toHaveBeenCalledWith(`https://wa.me/919876543210?text=${encodeURIComponent(text)}`, '_system');

        UIManager.showToast.mockClear();
        const closed = native({ Filesystem: fs(), AppShell: {}, Share: { share: jest.fn().mockRejectedValue(new Error('Share canceled')) } });
        expect(await shareBillImage(payload(), { type: 'purchase', text, win: closed })).toBe('cancelled');
        expect(UIManager.showToast).not.toHaveBeenCalled();
        expect(closed.open).not.toHaveBeenCalled();

        HTMLCanvasElement.prototype.getContext = () => null;
        const web = { navigator: { canShare: () => true, share: jest.fn() }, open: jest.fn(() => ({})) };
        expect(await shareBillImage(payload(), { type: 'purchase', text, win: web })).toBe('text');
        expect(web.navigator.share).not.toHaveBeenCalled();
    });

    test('to the customer (D-129): the picture alone on every path, and never the text when it fails', async () => {
        const only = { type: 'purchase', text, pictureOnly: true };
        const AppShell = { shareToWhatsApp: jest.fn().mockResolvedValue({ opened: true }) };
        expect(await shareBillImage(payload(), { ...only, win: native({ Filesystem: fs(), AppShell, Share: {} }) })).toBe('whatsapp');
        expect(AppShell.shareToWhatsApp).toHaveBeenCalledWith({ uri: 'file:///cache/bill-share/x.png', phone: '919876543210', text: '' });

        const Share = { share: jest.fn().mockResolvedValue({}) };
        await shareBillImage(payload(), { ...only, win: native({ Filesystem: fs(), AppShell: {}, Share }) });
        expect(Share.share.mock.calls[0][0]).not.toHaveProperty('text');

        const share = jest.fn().mockResolvedValue();
        await shareBillImage(payload(), { ...only, win: { navigator: { canShare: () => true, share }, open: jest.fn() } });
        expect(share.mock.calls[0][0]).not.toHaveProperty('text');

        const plain = { navigator: {}, open: jest.fn(() => ({})) };
        expect(await shareBillImage(payload(), { ...only, win: plain })).toBe('download');
        expect(plain.open.mock.calls[0][0]).toBe('https://wa.me/919876543210?text=');

        UIManager.showToast.mockClear();
        const failing = native({ Filesystem: fs(), AppShell: {}, Share: { share: jest.fn().mockRejectedValue(new Error('boom')) } });
        expect(await shareBillImage(payload(), { ...only, win: failing })).toBe('failed');
        expect(failing.open).not.toHaveBeenCalled();
        expect(UIManager.showToast).toHaveBeenCalledWith('The bill picture could not be sent. The bill is saved.', 'error');
    });

    test('to the group (D-129): no number, so WhatsApp asks whom; the caption stays', async () => {
        const AppShell = { shareToWhatsApp: jest.fn().mockResolvedValue({ opened: true }) };
        await shareBillImage(payload(), { type: 'purchase', text, pickChat: true, win: native({ Filesystem: fs(), AppShell, Share: {} }) });
        expect(AppShell.shareToWhatsApp).toHaveBeenCalledWith({ uri: 'file:///cache/bill-share/x.png', phone: '', text: buildBillShareCaption(payload(), 'purchase') });
    });

    test('share as text (held) skips the picture', async () => {
        const web = { navigator: { canShare: () => true, share: jest.fn() }, open: jest.fn(() => ({})) };
        expect(await shareBill(payload(), { type: 'purchase', text, asText: true, win: web })).toBe('text');
        expect(web.navigator.share).not.toHaveBeenCalled();
        expect(web.open.mock.calls[0][0]).toContain('https://wa.me/919876543210?text=');
    });
});

describe('caption, number and text', () => {
    test('caption: the first line as D-120, then Pay online, the party and the number, each only with data (D-123)', () => {
        const paid = { cash: 1100, online: 0, due: 0 };
        const SALE = { ...BILL, id: 's1', billNumber: 'R20261125-004', type: 'retail', isPurchase: false };
        // An old "Name - Number" bill with a due: the name without the number, then the number alone
        expect(buildBillShareCaption(BILL, 'purchase')).toBe('Bill #P20261125-001 · ₹1,100 · Due ₹500\nCustomer: Hitesh\n9876543210');
        expect(buildBillShareCaption(SALE, 'retail')).toBe('Bill #R20261125-004 · ₹1,100 · Due ₹500\nCustomer: Hitesh\n9876543210');
        // Paid in cash with no number: one line as before
        const plain = { ...BILL, customerName: 'Hitesh', payment: paid };
        expect(buildBillShareCaption(plain)).toBe('Bill #P20261125-001 · ₹1,100');
        expect(buildBillShareCaption({ ...SALE, customerName: 'Hitesh', type: 'wholesale', payment: paid }, 'wholesale')).toBe('Bill #R20261125-004 · ₹1,100');
        // A copy keeps its mark; a draft has a short mark and no number
        expect(buildBillShareCaption(buildReprintPayload(BILL, 'purchase')).split('\n')[0]).toBe('Bill #P20261125-001 (COPY) · ₹1,100 · Due ₹500');
        expect(buildBillShareCaption({ type: 'retail', isDraft: true, total: 4500, items: [] })).toBe('Bill (draft) · ₹4,500');
        expect(buildBillShareCaption({ type: 'retail', isDraft: true, total: 4500, items: [], payment: { cash: 3500, online: 0, due: 1000 } }))
            .toBe('Bill (draft) · ₹4,500 · Due ₹1,000');
        // An advance (negative due) is not a due
        expect(buildBillShareCaption({ ...plain, payment: { cash: 1500, online: 0, due: -400 } })).toBe('Bill #P20261125-001 · ₹1,100');
    });

    test('caption with an online part: Pay online, the party, the number alone; at most four lines (D-123)', () => {
        const bill = { ...BILL, billNumber: '123', customerName: 'Anil bhaiya', customerPhone: '9876543210', items: [], billTotal: 25496, grandTotal: 25496,
            amountPayable: 25496, payment: { cash: 0, online: 20000, due: 5496 } };
        const caption = buildBillShareCaption(buildReprintPayload(bill, 'purchase'), 'purchase');
        expect(caption).toBe('Bill #123 (COPY) · ₹25,496 · Due ₹5,496\nPay online: ₹20,000\nCustomer: Anil bhaiya\n9876543210');
        expect(caption.split('\n')).toHaveLength(4);
        // A UPI ID instead of a number; no number at all keeps the name with an online part
        expect(buildBillShareCaption({ ...bill, customerPhone: undefined, customerUpi: 'anil@okaxis' }).split('\n').slice(1))
            .toEqual(['Pay online: ₹20,000', 'Customer: Anil bhaiya', 'anil@okaxis']);
        expect(buildBillShareCaption({ ...bill, customerPhone: undefined, payment: { cash: 5496, online: 20000, due: 0 } }).split('\n'))
            .toEqual(['Bill #123 · ₹25,496', 'Pay online: ₹20,000', 'Customer: Anil bhaiya']);
        // No online part but a due: no second amount line
        expect(buildBillShareCaption({ ...bill, payment: { cash: 20000, online: 0, due: 5496 } }).split('\n'))
            .toEqual(['Bill #123 · ₹25,496 · Due ₹5,496', 'Customer: Anil bhaiya', '9876543210']);
        // A number with no online part and no due still shows (whom the bill is for, how to reach them)
        expect(buildBillShareCaption({ ...bill, payment: { cash: 25496, online: 0, due: 0 } }).split('\n'))
            .toEqual(['Bill #123 · ₹25,496', 'Customer: Anil bhaiya', '9876543210']);
        // A typed number that is not a mobile number is not shown; a name that is the number is not said twice
        expect(buildBillShareCaption({ ...bill, customerPhone: '12345', payment: { cash: 25496, online: 0, due: 0 } })).toBe('Bill #123 · ₹25,496');
        expect(buildBillShareCaption({ ...bill, customerName: '98765 43210', payment: { cash: 25496, online: 0, due: 0 } }).split('\n'))
            .toEqual(['Bill #123 · ₹25,496', '9876543210']);
    });

    test('caption in Hindi (D-120, D-123)', () => {
        setLang('hi');
        expect(buildBillShareCaption(BILL, 'purchase')).toBe('बिल #P20261125-001 · ₹1,100 · बकाया ₹500\nग्राहक: Hitesh\n9876543210');
        expect(buildBillShareCaption(buildReprintPayload(BILL, 'purchase')).split('\n')[0]).toBe('बिल #P20261125-001 (प्रति) · ₹1,100 · बकाया ₹500');
        expect(buildBillShareCaption({ type: 'retail', isDraft: true, total: 4500, items: [] })).toBe('बिल (ड्राफ़्ट) · ₹4,500');
        expect(buildBillShareCaption({ ...BILL, customerName: 'Hitesh', type: 'retail', payment: { cash: 1100, online: 0, due: 0 } })).toBe('बिल #P20261125-001 · ₹1,100');
        expect(buildBillShareCaption({ ...BILL, customerName: 'अनिल भैया', customerPhone: '9876543210', payment: { cash: 0, online: 600, due: 500 } }))
            .toBe('बिल #P20261125-001 · ₹1,100 · बकाया ₹500\nऑनलाइन भुगतान: ₹600\nग्राहक: अनिल भैया\n9876543210');
    });

    test('a sale says Paid online (received already), a purchase Pay online; caption and text, en and hi (D-123)', () => {
        const pay = { cash: 0, online: 600, due: 500 };
        const purchase = { ...BILL, customerName: 'Anil', customerPhone: '9876543210', payment: pay };
        const retail = { ...purchase, id: 'r1', billNumber: 'R1', type: 'retail', isPurchase: false, total: 1100 };
        const wholesale = { ...retail, id: 'w1', billNumber: 'W1', type: 'wholesale', saleTotal: 1100 };
        const second = (bill, kind) => buildBillShareCaption(buildReprintPayload(bill, kind), kind).split('\n')[1];
        const textTail = (bill, kind) => buildBillShareText(bill, kind, { copy: false }).split('\n').slice(-3);
        expect(second(purchase, 'purchase')).toBe('Pay online: ₹600');
        expect(second(retail, 'retail')).toBe('Paid online: ₹600');
        expect(second(wholesale, 'wholesale')).toBe('Paid online: ₹600');
        expect(textTail(purchase, 'purchase')).toEqual(['Pay online: ₹600', 'Customer: Anil', '9876543210']);
        expect(textTail(retail, 'retail')).toEqual(['Paid online: ₹600', 'Customer: Anil', '9876543210']);
        expect(textTail(wholesale, 'wholesale')).toEqual(['Paid online: ₹600', 'Customer: Anil', '9876543210']);
        const draft = (kind) => buildDraftShareText({ kind, customer: 'Anil', items: BILL.items, total: 1100, payment: pay, contact: '9876543210' }).split('\n').slice(-3)[0];
        expect([draft('purchase'), draft('retail'), draft('wholesale')]).toEqual(['Pay online: ₹600', 'Paid online: ₹600', 'Paid online: ₹600']);
        setLang('hi');
        expect(second(purchase, 'purchase')).toBe('ऑनलाइन भुगतान: ₹600');
        expect(second(retail, 'retail')).toBe('ऑनलाइन मिला: ₹600');
        expect(second(wholesale, 'wholesale')).toBe('ऑनलाइन मिला: ₹600');
        expect(textTail(retail, 'retail')[0]).toBe('ऑनलाइन मिला: ₹600');
        expect(textTail(purchase, 'purchase')[0]).toBe('ऑनलाइन भुगतान: ₹600');
        expect([draft('purchase'), draft('retail'), draft('wholesale')]).toEqual(['ऑनलाइन भुगतान: ₹600', 'ऑनलाइन मिला: ₹600', 'ऑनलाइन मिला: ₹600']);
    });

    test('the customer\'s number from the bill: the Phone field first, never a UPI ID (D-123)', () => {
        expect(billPhone(BILL)).toBe('919876543210');
        expect(billPhone({ customerName: '9876543210' })).toBe('919876543210');
        expect(billPhone({ customerName: 'Ram', customerPhone: '09876543210' })).toBe('919876543210');
        expect(billPhone({ customerName: 'Ram - 9111111111', customerPhone: '9876543210' })).toBe('919876543210');
        expect(billPhone({ customerName: 'Ram', customerPhone: '9876543210', phone: '9111111111' })).toBe('919876543210');
        expect(billPhone({ customerName: 'Ram', customerUpi: '9876543210@ybl' })).toBe('');
        expect(billPhone({ customerName: 'Ram - 9111111111', customerUpi: 'ram@okaxis' })).toBe('919111111111');
        expect(billPhone({ customerName: 'Ram Traders' })).toBe('');
        expect(billPhone({ customerName: 'Shop 12345' })).toBe('');
    });
    test('text: the app\'s date style, "20 kg", one money style', () => {
        const text = buildBillShareText(BILL, 'purchase', { copy: false });
        expect(text).toBe([
            '*Purchase bill*', '', 'Bill: #P20261125-001', 'Date: 25 Nov 2026, 12:14 am', 'Customer: Hitesh - 9876543210',
            '', '*Items:*', 'Mahua', '  ₹55.00 × 20 kg = ₹1,100', '', '*Total: ₹1,100*', 'Cash: ₹600', 'Due: ₹500',
            '', 'Customer: Hitesh', '9876543210'
        ].join('\n'));
        const draft = buildDraftShareText({ kind: 'purchase', customer: 'Hitesh', date: new Date(2026, 10, 25, 0, 14), items: BILL.items, total: 1100 });
        expect(draft).toContain('Date: 25 Nov 2026, 12:14 am');
        expect(draft).toContain('\n  ₹55.00 × 20 kg = ₹1,100\n');
        // The same Pay online / party / number / UPI lines as the caption, at the end (D-123); a UPI ID comes from the note
        const withPay = buildDraftShareText({
            kind: 'purchase', customer: 'Hitesh', items: BILL.items, total: 1100, payment: { cash: 0, online: 600, due: 500 }, contact: '98765 43210',
            comments: 'Pay to hitesh@ybl.'
        });
        expect(withPay.split('\n').slice(-5)).toEqual(['', 'Pay online: ₹600', 'Customer: Hitesh', '9876543210', 'hitesh@ybl']);
        // A UPI ID typed in the Phone field is not a contact line (it goes in the note)
        expect(buildDraftShareText({ kind: 'purchase', customer: 'Hitesh', items: BILL.items, total: 1100, contact: 'hitesh@ybl' })).not.toContain('hitesh@ybl');
        expect(buildDraftShareText({ kind: 'retail', items: BILL.items, total: 1100, contact: '+91 98765-43210' }).split('\n').slice(-2))
            .toEqual(['', '9876543210']);
        expect(buildDraftShareText({ kind: 'retail', customer: 'Gita', items: BILL.items, total: 1100, payment: { cash: 1100, online: 0, due: 0 } }).split('\n').at(-1))
            .toBe('*Total: ₹1,100*');
    });

    test('text: item names by itemId in the app language with the catalogue (2026-12-04)', () => {
        const catalogue = [{ id: 'm1', name: 'Mahua Dry', hindiName: 'महुआ' }];
        expect(buildBillShareText(BILL, 'purchase', { catalogue }).split('\n')).toContain('Mahua Dry');
        setLang('hi');
        expect(buildBillShareText(BILL, 'purchase', { catalogue }).split('\n')).toContain('महुआ');
        expect(buildDraftShareText({ kind: 'purchase', items: BILL.items, total: 1100, catalogue }).split('\n')).toContain('महुआ');
    });
});

describe('press and hold', () => {
    test('data-onhold runs instead of the click', () => {
        jest.useFakeTimers();
        const calls = [];
        window.app = { t: { tap: () => calls.push('tap'), hold: (x) => calls.push(`hold:${x}`) } };
        document.body.innerHTML = '<button data-onclick="t.tap()" data-onhold="t.hold(true)"><span>wa</span></button>';
        installActions(document);
        const span = document.querySelector('span');
        span.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }));
        jest.advanceTimersByTime(600);
        span.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }));
        span.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        expect(calls).toEqual(['hold:true']);
        span.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }));
        span.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }));
        span.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        expect(calls).toEqual(['hold:true', 'tap']);
        jest.useRealTimers();
    });
});
