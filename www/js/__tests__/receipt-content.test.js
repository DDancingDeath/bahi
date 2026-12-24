/**
 * @fileoverview What the printed bill shows (#107): footer, bill QR, receipt
 * language, print density and logo; plus the small QR encoder.
 */
import fs from 'fs';
import path from 'path';
import { PrinterService, loadReceiptDrawing } from '../services/printer.js';
import { weightGrid } from '../utils/weight-grid.js';
import { SettingsManager } from '../modules/settings.js';
import { FirebaseService } from '../firebase/firestore-service.js';
import { createFakeFirestore } from './__mocks__/fake-firestore.js';
import { UIManager } from '../ui/ui-manager.js';
import { AppState } from '../utils/state.js';
import { setLang } from '../i18n/index.js';
import { encodeQr, QR_MAX_BYTES } from '../utils/qr-code.js';
import { billQrText, receiptPayable } from '../utils/bill-share.js';
import { dottedRuleDots } from '../utils/receipt-layout.js';
import { billTotal } from '../utils/money.js';
import { appIconSrc, appLogoCacheKey, bytesHash, printLogo } from '../utils/app-logo.js';
import { APP_IDENTITY } from '../config/app-identity.js';
import {
    effectiveReceipt, hasOwnReceipt, LOGO_BITS_MAX, LOGO_PRINT_MAX, LOGO_PRINT_MAX_H, logoSize, normalizeLogo, normalizeReceiptOptions, normalizeSharedReceipt,
    rasterThreshold, receiptLang, setReceiptOptions, usePrinter
} from '../utils/printer-settings.js';

// The receipt drawing is imported on the first print (#59)
beforeAll(() => loadReceiptDrawing());

const TEMPLATE = fs.readFileSync(path.join(__dirname, '..', '..', 'templates', 'settings.html'), 'utf8');

// Reference matrices from the `qrcode` npm package (byte mode, level M, fixed mask).
const REF_V3_MASK2 = ['11111110000011010001001111111', '10000010011011110010001000001', '10111010110101011011001011101', '10111010111000111110101011101', '10111010101000000001001011101', '10000010111100011110101000001', '11111110101010101010101111111', '00000000101000100011100000000', '10111110011110011111001111100', '01110000000111100001011010001', '10000011000101110100110100010', '10101101100011000010010110011', '01011111001110111110100101110', '10101100100000000011001010001', '00010110110010010010101110110', '11010100101100111010010100000', '00101110011000000100110001101', '11111000001011100101011011011', '10001011101001111000110110110', '10000100001011010011110010010', '10111011110010111111111111110', '00000000111110000010100010000', '11111110001100011011101011000', '10000010101110110110100010010', '10111010110110001100111111100', '10111010101101100011010100011', '10111010100001000110001011010', '10000010011011100111110010010', '11111110110001110010010011100'];
const REF_V4_MASK5 = ['111111100011000000000000001111111', '100000101111111011001000001000001', '101110101010110101100110101011101', '101110101010100100010101001011101', '101110100100010101100011001011101', '100000100010000010101000001000001', '111111101010101010101010101111111', '000000001100001000000010100000000', '100000101100111111001011011001110', '100010011111100100010101010110010', '011110111011000110101100001001110', '100101011000101000000010110011110', '110010101100011011101000001000010', '101100001010001011001111011100011', '001111100000010000110100001001110', '101011010100110100010000111001111', '100110101111001011011011010011001', '100011011110000111011111011100011', '110000100000111100010111010010101', '110000011000101001100010110011110', '110011101100110010010011010011001', '100110001110000011101101010110010', '100010110101101110101100001001110', '101101011111010000000010110011101', '111100110101010100000000111110011', '000000001010000110011111100010011', '111111100010111110101101101011110', '100000100000011010001001100011111', '101110100100100000111010111111001', '101110100001001011011111110110011', '101110100010101011110111000010111', '100000100110110110000011001101100', '111111101101000011011011110111010'];
const rows = (qr) => qr.modules.map(r => r.map(b => (b ? '1' : '0')).join(''));

let drawn;
let placed;
let rects;
let images;
let pixel;
let paint;
let smoothing;
let getContext;

function fakeContext(canvas) {
    return {
        canvas,
        font: '',
        fillStyle: '',
        textAlign: 'left',
        scale: () => {},
        fillRect: (x, y, w, h) => rects.push([x, y, w, h]),
        fillText: (s, x, y) => { drawn.push(String(s)); placed.push([String(s), x, y]); },
        drawImage(img) { images.push(img); smoothing.push(this.imageSmoothingEnabled); },
        measureText: (s) => ({ width: String(s).length * 9 }),
        createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
        putImageData: () => {},
        getImageData: (x, y, w, h) => ({ data: (paint && paint(w, h)) || new Uint8ClampedArray(w * h * 4).fill(pixel) })
    };
}

const bill = {
    billNumber: 'P-20261101-7',
    date: '2026-11-01T10:05:00',
    items: [{ itemId: 'i1', name: 'Rice', qty: 10, rate: 20, total: 200 }],
    grandTotal: 200,
    billTotal: 200,
    isPurchase: true
};

beforeEach(() => {
    drawn = [];
    placed = [];
    rects = [];
    images = [];
    smoothing = [];
    pixel = 255;
    paint = null;
    localStorage.clear();
    PrinterService.setSharedReceipt(null);
    setLang('en');
    document.body.innerHTML = TEMPLATE;
    AppState.items = [{ id: 'i1', name: 'Rice', hindiName: 'चावल' }];
    AppState.printerSettings = { enabled: false };
    getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function () { return fakeContext(this); };
    jest.spyOn(UIManager, 'showToast').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
    HTMLCanvasElement.prototype.getContext = getContext;
    setLang('en');
});

describe('QR encoder', () => {
    test('matches a reference encoder module for module (versions 3 and 4, two blocks)', () => {
        expect(rows(encodeQr('P-20261101-7 | 01/11/2026 | ₹1,234', { mask: 2 }))).toEqual(REF_V3_MASK2);
        const v4 = encodeQr('y'.repeat(50), { mask: 5 });
        expect(v4.version).toBe(4);
        expect(rows(v4)).toEqual(REF_V4_MASK5);
    });

    test('picks the smallest version and a mask; too long gives null', () => {
        expect(encodeQr('P-7')).toMatchObject({ version: 1, size: 21 });
        expect(encodeQr('z'.repeat(QR_MAX_BYTES))).toMatchObject({ version: 5, size: 37 });
        expect(encodeQr('z'.repeat(QR_MAX_BYTES + 1))).toBeNull();
    });
});

describe('receipt options (pure)', () => {
    test('defaults, limits and unknown values', () => {
        expect(normalizeReceiptOptions(undefined)).toEqual({ footer: '', qr: false, lang: 'mixed', density: 'normal' });
        expect(normalizeReceiptOptions({ footer: '  Thank\n you  ', qr: 1, lang: 'fr', density: 'max' }))
            .toEqual({ footer: 'Thank you', qr: true, lang: 'mixed', density: 'normal' });
        expect(normalizeReceiptOptions({ footer: 'x'.repeat(200) }).footer).toHaveLength(80);
        const s = setReceiptOptions({}, { lang: 'hi', density: 'dark' });
        expect(receiptLang(s)).toBe('hi');
        expect(receiptLang({})).toBe('mixed');
        // D-064: the old 'app' (same as the app) and an unset language print Mixed; English and Hindi are kept
        expect(normalizeReceiptOptions({ lang: 'app' }).lang).toBe('mixed');
        expect(normalizeReceiptOptions({ lang: 'en' }).lang).toBe('en');
        expect(rasterThreshold(s)).toBe(176);
        expect(rasterThreshold({})).toBe(128);
        expect(rasterThreshold(setReceiptOptions({}, { density: 'light' }))).toBe(96);
    });

    test('logo fits 384 × 120 dots and is never enlarged', () => {
        expect(logoSize(1000, 500)).toEqual({ width: 240, height: 120 });
        expect(logoSize(2000, 100)).toEqual({ width: 384, height: 19 });
        expect(logoSize(50, 20)).toEqual({ width: 50, height: 20 });
    });

    test('the QR text carries the bill number, the slip date and the payable (BILL-TOTAL) in rupees', () => {
        expect(receiptPayable(bill)).toBe(billTotal(bill));
        expect(billQrText({ ...bill, grandTotal: 987.5 })).toBe('P-20261101-7 | 01/11/2026 10:05 am | ₹988');
        expect(billQrText({ ...bill, billNumber: '' })).toBe('');
    });
});

describe('the printed bill', () => {
    const render = (receipt) => PrinterService.manager._renderBillCanvas(bill, 384, receipt);

    describe('the weights list at the top (one decimal, right-aligned columns)', () => {
        const weights = [45, 23.5, 23, 25.5, 26, 27, 30.25, 9];
        const bagBill = { ...bill, items: [{ itemId: 'i1', name: 'Rice', qty: 209.25, rate: 20, total: 4185, weights }] };
        const listed = () => placed.filter(([s]) => /^\d[\d,]*\.\d+$/.test(s)).slice(0, weights.length);

        test('weightGrid: equal cells as wide as "999.9", as many as fit the line', () => {
            const g = weightGrid(weights, (s) => s.length * 9, 380);
            expect(g.cell).toBe(45);
            expect(g.perLine).toBe(6);
            expect(g.rows).toEqual([['45.0', '23.5', '23.0', '25.5', '26.0', '27.0'], ['30.25', '9.0']]);
            expect([g.right(0), g.right(1), g.right(5)]).toEqual([45, 102, 330]);
            expect(weightGrid([1, 2], (s) => s.length * 9, 30).perLine).toBe(1);
        });

        test.each([[58, 384], [80, 576]])('%i mm: each weight right-aligned on its column, the rows on one grid', (mm, dots) => {
            PrinterService.manager._renderBillCanvas(bagBill, dots, {});
            const got = listed();
            expect(got.map(([s]) => s)).toEqual(['45.0', '23.5', '23.0', '25.5', '26.0', '27.0', '30.25', '9.0']);
            const right = (i) => 2 + (i + 1) * 45 + i * 12;
            expect(got.slice(0, 6).map(([, x]) => x)).toEqual([0, 1, 2, 3, 4, 5].map(right));
            expect(got.slice(6).map(([, x]) => x)).toEqual([right(0), right(1)]);
            expect(new Set(got.slice(0, 6).map(([, , y]) => y)).size).toBe(1);
            expect(got[6][2]).toBe(got[0][2] + 16 + 6);
            expect(drawn).toContain('Rice (8 packets, 209.25 kg)');
        });
    });

    test('footer line and QR print below the totals; off by default', () => {
        const plain = render({});
        const plainRects = rects.length;
        drawn = [];
        rects = [];
        const withBoth = render({ footer: 'Thank you, visit again', qr: true });
        expect(drawn.slice(-2)).toEqual(['Thank you, visit again', 'by happa']);
        const dark = encodeQr(billQrText(bill)).modules.flat().filter(Boolean).length;
        expect(rects.length - plainRects).toBe(dark);
        expect(withBoth.height).toBeGreaterThan(plain.height + 100);
    });

    test('the slip and the shared image end with a small centred "by happa" line, below the QR, in every language (#109, D-083)', async () => {
        const { height } = render({ qr: true });
        const [text, x, y] = placed[placed.length - 1];
        const qrBottom = Math.max(...rects.filter(([, , w, h]) => w === h && w > 1 && w < 10).map(([, top, , h]) => top + h));
        expect(text).toBe('by happa');
        expect(x).toBe((384 - 'by happa'.length * 9) / 2);
        expect(y).toBeGreaterThan(qrBottom);
        expect(height).toBe(y + 16 + 6);

        drawn = [];
        placed = [];
        const shared = await PrinterService.manager.generateBillCanvas(bill, {});
        expect(drawn.slice(-1)).toEqual(['by happa']);
        expect(shared.height).toBe(placed[placed.length - 1][2] + 16 + 6);
        for (const lang of ['hi', 'mixed']) {
            drawn = [];
            render({ lang });
            expect(drawn.slice(-1)).toEqual(['by happa']);
        }
    });

    test('a long bill grows the canvas: totals, QR and the mark are never cut off, on 58 and 80 mm', () => {
        const items = Array.from({ length: 120 }, () => ({ ...bill.items[0] }));
        const long = { ...bill, items, payment: { cash: 100, online: 0, due: 100 } };
        for (const dots of [384, 576]) {
            drawn = [];
            rects = [];
            const { canvas, height } = PrinterService.manager._renderBillCanvas(long, dots, { qr: true });
            const [last, , markBottom] = placed[placed.length - 1];
            expect(last).toBe('by happa');
            expect(markBottom).toBeGreaterThan(2600);
            expect(drawn).toEqual(expect.arrayContaining(['Cash:', 'Due:', '₹100']));
            expect(height).toBe(Math.ceil((markBottom + 16 + 6) * dots / 384));
            expect(canvas.height).toBeGreaterThanOrEqual(height);
        }
    });

    test('a raster taller than one print block goes as several GS v 0 blocks covering every row', () => {
        const items = Array.from({ length: 150 }, () => ({ ...bill.items[0] }));
        const { height } = PrinterService.manager._renderBillCanvas({ ...bill, items }, 384, {});
        const bytes = PrinterService.manager.billBytes({ ...bill, items }, 384, {});
        const blocks = [];
        for (let i = 0; i + 8 <= bytes.length; i++) {
            if (bytes[i] === 0x1D && bytes[i + 1] === 0x76 && bytes[i + 2] === 0x30) {
                blocks.push(bytes[i + 6] | (bytes[i + 7] << 8));
                i += 7 + (bytes[i + 4] | (bytes[i + 5] << 8)) * (bytes[i + 6] | (bytes[i + 7] << 8));
            }
        }
        expect(height).toBeGreaterThan(2600);
        expect(blocks.length).toBe(Math.ceil(height / 2600));
        expect(blocks.every((rows) => rows <= 2600)).toBe(true);
        expect(blocks.reduce((a, b) => a + b, 0)).toBe(height);
    });

    test('item columns start where the old app\'s did (2 / 100 / 190 / 320 of 384), left-aligned under their headers (D-083)', () => {
        placed = [];
        PrinterService.manager._renderBillCanvas({ ...bill, items: [{ itemId: 'i1', name: 'Rice', qty: 1100, rate: 19, total: 20900 }] }, 384, {});
        const at = (s) => placed.find(([t]) => t === s);
        expect([at('Item')[1], at('Rate(₹)')[1], at('Qty(kg)')[1]]).toEqual([2, 100, 190]);
        expect([at('Rice')[1], at('19')[1], at('1,100')[1]]).toEqual([2, 100, 190]);
        // "Total(₹)" (8 × 9 dots) would run off the paper at 320: its column moves left just enough
        expect(at('Total(₹)')[1]).toBe(382 - 8 * 9);
        expect(at('20900')[1]).toBe(at('Total(₹)')[1]);
        expect(at('Rice')[2]).toBe(at('19')[2]);
    });

    test('wide figures push the columns left so they fit; a long name wraps under the item column, never cut', () => {
        const long = 'Basmati rice premium long grain';
        AppState.items = [{ id: 'i1', name: long }];
        const wide = { ...bill, items: [{ itemId: 'i1', name: long, qty: 1250.5, rate: 1234.75, total: 1544124 }] };
        placed = [];
        PrinterService.manager._renderBillCanvas(wide, 384, {});
        const at = (s) => placed.find(([t]) => t === s);
        const rightOf = ([s, x]) => x + s.length * 9;
        const cols = [['Rate(₹)', '1234.75'], ['Qty(kg)', '1,250.5'], ['Total(₹)', '1544124']];
        for (const [headKey, value] of cols) {
            expect(at(value)[1]).toBe(at(headKey)[1]);
            expect(rightOf(at(headKey))).toBeLessThanOrEqual(384);
        }
        for (let c = 1; c < cols.length; c++) {
            const prev = Math.max(rightOf(at(cols[c - 1][0])), rightOf(at(cols[c - 1][1])));
            expect(at(cols[c][0])[1]).toBeGreaterThanOrEqual(prev + 10);
        }
        const nameLines = placed.filter(([t, x]) => x === 2 && long.includes(t) && t.length > 0 && t !== 'Item');
        expect(nameLines.length).toBeGreaterThan(1);
        expect(nameLines.map(([t]) => t).join(' ')).toBe(long);
        nameLines.forEach((n) => expect(rightOf(n)).toBeLessThan(at('1234.75')[1]));
    });

    test('the shop details line and the Receipt title do not overlap', () => {
        const saved = AppState.settings;
        AppState.settings = { shopName: 'Sharma Traders', businessDetails: 'Main Bazar, Kota' };
        render({});
        const details = placed.find(([t]) => t === 'Main Bazar, Kota');
        const title = placed.find(([t]) => t === 'Receipt');
        // baselines at least one title height apart: the 16 px line's descent clears the 26 px title's ascent
        expect(title[2] - details[2]).toBeGreaterThanOrEqual(26);
        AppState.settings = saved;
    });

    test('a long footer wraps instead of running off the paper', () => {
        render({ footer: 'word '.repeat(20).trim() });
        const lines = drawn.filter(s => s.startsWith('word'));
        expect(lines.length).toBeGreaterThan(1);
        lines.forEach(l => expect(l.length * 9).toBeLessThanOrEqual(384 - 8));
    });

    test('no QR without a bill number', () => {
        PrinterService.manager._renderBillCanvas({ ...bill, billNumber: '' }, 384, { qr: true });
        const before = rects.length;
        rects = [];
        PrinterService.manager._renderBillCanvas({ ...bill, billNumber: '' }, 384, {});
        expect(rects.length).toBe(before);
    });

    test('receipt language: English slip on a Hindi app, Hindi slip on an English app', () => {
        setLang('hi');
        render({ lang: 'en' });
        expect(drawn).toContain('Receipt');
        expect(drawn).toContain('Rice');
        expect(drawn).not.toContain('चावल');

        setLang('en');
        drawn = [];
        render({ lang: 'hi' });
        expect(drawn).toContain('रसीद');
        expect(drawn).toContain('चावल');

        drawn = [];
        render({});
        expect(drawn).toContain('Receipt');
        expect(drawn).toContain('Rice');
        expect(drawn).not.toContain('चावल');
    });

    test('labour reads "6 × 3" (rate × bags, as the old app printed it), only when that working still gives the amount (N-16, D-083)', () => {
        const labourBill = { ...bill, billTotal: 200, laborCharges: 18, laborCalc: '6 × 3', grandTotal: 182 };
        PrinterService.manager._renderBillCanvas(labourBill, 384, {});
        expect(drawn).toContain('6 × 3');
        expect(drawn.some(s => /bag/.test(s))).toBe(false);
        drawn = [];
        PrinterService.manager._renderBillCanvas(labourBill, 384, { lang: 'hi' });
        expect(drawn).toContain('6 × 3');
        drawn = [];
        PrinterService.manager._renderBillCanvas({ ...labourBill, laborCharges: 25, grandTotal: 175 }, 384, {});
        expect(drawn.some(s => /6 × 3/.test(s))).toBe(false);
        expect(drawn).toContain('₹25');
    });

    test('the party line says Customer on a purchase (owner: no "Supplier") and on a sale, in the slip language', () => {
        PrinterService.manager._renderBillCanvas({ ...bill, customerName: 'Ram Kisan' }, 384, {});
        expect(drawn).toContain('Customer: Ram Kisan');
        drawn = [];
        PrinterService.manager._renderBillCanvas({ ...bill, isPurchase: false, customerName: 'Sita' }, 384, {});
        expect(drawn).toContain('Customer: Sita');
        drawn = [];
        PrinterService.manager._renderBillCanvas({ ...bill, customerName: 'Ram Kisan' }, 384, { lang: 'hi' });
        expect(drawn).toContain('ग्राहक: Ram Kisan');
    });

    test('the phone prints on its own line under the name, grouped 5 + 5, in the header language; UPI too (D-123 amended)', () => {
        const at = (s) => placed.find(([t]) => t === s);
        const draw = (b, receipt = {}) => {
            drawn = [];
            placed = [];
            PrinterService.manager._renderBillCanvas({ ...bill, ...b }, 384, receipt);
        };
        draw({ customerName: 'Ram Kisan', customerPhone: '9876543210' });
        const name = at('Customer: Ram Kisan');
        const phone = at('Phone: 98765 43210');
        // the same left edge, the next line (the customer line's 18 px font + its 6 px step)
        expect(phone[1]).toBe(name[1]);
        expect(phone[2]).toBe(name[2] + 24);
        // the rule before the items comes after the phone, the item heading below it
        const rule = rects.filter(([x, , w]) => x === 2 && w === 380).map(([, ry]) => ry).find((ry) => ry > name[2]);
        expect(rule).toBeGreaterThan(phone[2]);
        expect(at('Item')[2]).toBeGreaterThan(rule);
        // a sale, Hindi and Mixed (the header part is English in Mixed)
        draw({ isPurchase: false, customerName: 'Sita', customerPhone: '9876543210' }, { lang: 'hi' });
        expect(drawn).toEqual(expect.arrayContaining(['ग्राहक: Sita', 'फ़ोन: 98765 43210']));
        draw({ customerName: 'Sita', customerPhone: '9876543210' }, { lang: 'mixed' });
        expect(drawn).toEqual(expect.arrayContaining(['Customer: Sita', 'Phone: 98765 43210']));
        // only a UPI ID; both
        draw({ customerName: 'Ram', customerUpi: 'ram@okaxis' });
        expect(drawn).toContain('UPI: ram@okaxis');
        expect(drawn.some((s) => s.startsWith('Phone:'))).toBe(false);
        draw({ customerName: 'Ram', customerPhone: '9876543210', customerUpi: 'ram@okaxis' }, { lang: 'hi' });
        expect(at('यूपीआई: ram@okaxis')[2]).toBe(at('फ़ोन: 98765 43210')[2] + 24);
        // an old "Name - Number" name: the number once, on the Phone line
        draw({ customerName: 'Ram Kisan - 98765 43210' });
        expect(drawn).toEqual(expect.arrayContaining(['Customer: Ram Kisan', 'Phone: 98765 43210']));
        expect(drawn.filter((s) => /98765/.test(s))).toHaveLength(1);
        // no number: the slip is as before
        draw({ customerName: 'Ram Kisan' });
        expect(drawn.some((s) => /^(Phone|UPI):/.test(s))).toBe(false);
        // reprints, copies and drafts use the same lines
        draw({ customerName: 'Ram', customerPhone: '9876543210', isCopy: true });
        expect(drawn).toContain('Phone: 98765 43210');
        draw({ customerName: 'Ram', customerPhone: '9876543210', isDraft: true, billNumber: '' });
        expect(drawn).toContain('Phone: 98765 43210');
    });

    test('the Test Print sample bill and the Settings preview show a made-up phone', () => {
        drawn = [];
        PrinterService.manager._renderBillCanvas(PrinterService.sampleBill(), 384, {});
        expect(drawn).toContain('Phone: 98765 43210');
    });

    test('density sets how dark grey edges print', () => {
        pixel = 150;
        const normal = PrinterService.manager.billBytes(bill, 384, { threshold: 128 });
        const dark = PrinterService.manager.billBytes(bill, 384, { threshold: 176 });
        expect(normal[13]).toBe(0x00);
        expect(dark[13]).toBe(0xFF);
    });

    test('a print job carries this phone\'s receipt options', async () => {
        window.bluetoothSerial = {
            connect: jest.fn((id, ok) => ok()),
            isConnected: jest.fn((ok) => ok()),
            write: jest.fn((bytes, ok) => ok())
        };
        try {
            AppState.printerSettings = setReceiptOptions(usePrinter({ enabled: true }, { deviceId: 'A' }), { density: 'dark', footer: 'Hi', qr: true });
            const write = jest.spyOn(PrinterService.manager, 'write');
            await PrinterService.printBill(bill);
            expect(write.mock.calls[0][1].receipt).toMatchObject({ footer: 'Hi', qr: true, threshold: 176, logo: null });
        } finally {
            delete window.bluetoothSerial;
        }
    });
});

describe('section dividers and the title underline (D-122, option C)', () => {
    const SHOP = { shopName: 'Sharma Traders', businessDetails: 'Main Bazar, Kota' };
    let savedSettings;
    beforeEach(() => {
        savedSettings = AppState.settings;
        AppState.settings = { ...SHOP };
    });
    afterEach(() => { AppState.settings = savedSettings; });

    /** Full-width rules [y, thickness], top to bottom (text starts at 2, so do the rules). */
    const rules = () => rects.filter(([x, , w]) => x === 2 && w === 380).map(([, y, , h]) => [y, h]).sort((a, b) => a[0] - b[0]);
    const at = (s) => placed.find(([t]) => t === s);
    const draw = (b, receipt = {}) => {
        drawn = [];
        placed = [];
        rects = [];
        images = [];
        return PrinterService.manager._renderBillCanvas(b, 384, receipt);
    };
    const KINDS = {
        'purchase with labour and payments': { ...bill, customerName: 'Ram', billTotal: 200, laborCharges: 18, laborCalc: '6 × 3', grandTotal: 182, payment: { cash: 100, online: 50, due: 32 } },
        'sale paid in cash': { ...bill, isPurchase: false, type: 'retail', customerName: 'Sita', payment: { cash: 200, online: 0, due: 0 } },
        'wholesale, nothing paid yet (no payment lines)': { ...bill, isPurchase: false, type: 'wholesale', payment: { cash: 0, online: 0, due: 0 }, cleared: true },
        'draft': { ...bill, isDraft: true, billNumber: '' },
        'copy (reprint) with a note': { ...bill, isCopy: true, printComments: true, comments: 'Paid by evening', payment: { cash: 0, online: 0, due: 200 } },
        'no items': { ...bill, items: [], billTotal: 0, grandTotal: 0 },
        'Test Print sample bill': PrinterService.sampleBill(),
        'purchase with packet weights on two lines': {
            ...bill,
            items: [
                { itemId: 'i1', name: 'Rice', qty: 300, rate: 20, total: 6000, weights: Array(12).fill(25) },
                { itemId: 'i1', name: 'Rice', qty: 140, rate: 20, total: 2800, weights: Array(7).fill(20) }
            ]
        }
    };

    /** The dotted rules (1 dot on, 3 off) as their rows: [y, dot count]. */
    const dotted = () => {
        const dots = rects.filter(([, , w, h]) => w === 1 && h === 1);
        return [...new Set(dots.map(([, y]) => y))].sort((a, b) => a - b).map((y) => [y, dots.filter(([, dy]) => dy === y).length]);
    };

    test('packet weights go under the shop header and before the title: a rule above, a dotted line between two lines\' blocks, a rule after', () => {
        const b = KINDS['purchase with packet weights on two lines'];
        draw(b);
        const names = placed.filter(([s]) => /packets/.test(s));
        expect(names.map(([s]) => s)).toEqual(['Rice (12 packets, 300.0 kg)', 'Rice (7 packets, 140.0 kg)']);
        const y = (s) => at(s)[2];
        const weightRows = placed.filter(([s, , wy]) => /^\d+\.\d$/.test(s) && wy < y('Receipt'));
        const lastOfFirst = Math.max(...weightRows.filter(([, , wy]) => wy < names[1][2]).map(([, , wy]) => wy));
        const lastOfAll = Math.max(...weightRows.map(([, , wy]) => wy));
        const got = rules();
        // order: shop block, rule, weights, dotted line, weights, rule, title
        expect(got[0][0]).toBeGreaterThan(y('Main Bazar, Kota'));
        expect(got[0][0]).toBeLessThan(names[0][2] - 14);
        const [between] = dotted();
        expect(between[0]).toBeGreaterThan(lastOfFirst);
        expect(between[0]).toBeLessThan(names[1][2] - 12);
        expect(between[1]).toBe(dottedRuleDots(2, 382).length);
        expect(rects.filter(([, ry, w, h]) => w === 1 && h === 1 && ry === between[0]).every(([x]) => (x - 2) % 4 === 0)).toBe(true);
        expect(got[1][0]).toBeGreaterThan(lastOfAll);
        expect(got[1][0]).toBeLessThan(y('Receipt') - 20);
        expect(dotted()).toHaveLength(1);
        // a single line with weights: the rules above and after it, no dotted line
        draw({ ...bill, items: [b.items[1]] });
        expect(dotted()).toEqual([]);
        const name = placed.find(([s]) => /packets/.test(s));
        expect(rules()[0][0]).toBeLessThan(name[2]);
        expect(rules()[1][0]).toBeGreaterThan(name[2]);
        expect(rules()[1][0]).toBeLessThan(y('Receipt'));
    });

    test('no logo, name or details: the weights start the slip with no rule above; the title clears the rule after them', () => {
        AppState.settings = {};
        const one = { ...bill, items: [KINDS['purchase with packet weights on two lines'].items[1]] };
        for (const [lang, title, rise] of [['en', 'Receipt', 20], ['hi', 'रसीद', 25]]) {
            draw(one, { lang });
            const name = placed.find(([s]) => /packets|पैकेट/.test(s));
            // as first as the old slip put them
            expect(name[2]).toBe(20);
            expect(placed[0]).toBe(name);
            const [ry, h] = rules()[0];
            expect(ry).toBeGreaterThan(name[2]);
            expect(at(title)[2] - rise).toBeGreaterThanOrEqual(ry + h + 7);
        }
    });

    test('lines and dots are snapped to whole pixels of the scaled canvas (80 mm, shared picture): pure black, at least 1 pixel', () => {
        const got = [];
        const fake = (k) => ({
            getTransform: () => ({ a: k, d: k, e: 0, f: 0 }), setTransform() {}, save() {}, restore() {}, fillStyle: '',
            fillRect: (...r) => got.push([...r])
        });
        PrinterService.manager._fillDots(fake(1.5), 2, 4, 1, 1);
        PrinterService.manager._fillDots(fake(1.5), 2, 4, 380, 1);
        PrinterService.manager._fillDots(fake(2), 6, 10, 1, 1);
        PrinterService.manager._fillDots(fake(1), 3, 7, 1, 2);
        expect(got).toEqual([[3, 6, 2, 2], [3, 6, 570, 2], [12, 20, 2, 2], [3, 7, 1, 2]]);
        got.flat().forEach((v) => expect(Number.isInteger(v)).toBe(true));
    });

    test('no weights: the slip has no weights block and the same rules as before (now 1 dot)', () => {
        draw({ ...bill, customerName: 'Ram' });
        expect(drawn.some((s) => /packets/.test(s))).toBe(false);
        expect(dotted()).toEqual([]);
        // the shop block starts where it always did
        expect(at('Sharma Traders')[2]).toBe(32);
        expect(rules().length).toBe(5);
    });
    test('a 1-dot rule under the header, after the bill and customer lines, under the heading, after the items, after the Total and after the payments', () => {
        draw({ ...bill, customerName: 'Ram', payment: { cash: 100, online: 50, due: 50 } }, { footer: 'Thank you' });
        const got = rules();
        expect(got.map(([, h]) => h)).toEqual([1, 1, 1, 1, 1, 1]);
        // on even rows, so on 80 mm paper (× 1.5) each starts on a whole printer row
        got.forEach(([ry]) => expect(ry % 2).toBe(0));
        const y = (s) => at(s)[2];
        const between = ([ry], above, below) => {
            expect(ry).toBeGreaterThan(y(above));
            expect(ry).toBeLessThan(y(below) - 10);
        };
        between(got[0], 'Main Bazar, Kota', 'Receipt');
        between(got[1], 'Customer: Ram', 'Item');
        between(got[2], 'Item', 'Rice');
        between(got[3], 'Rice', 'Total:');
        between(got[4], 'Total:', 'Cash:');
        between(got[5], 'Due:', 'Thank you');
        // none between item rows or between payment lines
        expect(got.filter(([ry]) => ry > y('Cash:') && ry < y('Due:'))).toEqual([]);
    });

    test.each(Object.entries(KINDS))('%s: never two rules back to back, the underline clear of every rule, in en / hi / mixed', (_, b) => {
        for (const lang of ['en', 'hi', 'mixed']) {
            draw(b, { lang });
            const got = rules();
            expect(got.length).toBeGreaterThanOrEqual(3);
            for (let i = 1; i < got.length; i++) {
                const [top, h] = got[i - 1];
                const textBetween = placed.some(([, , ty]) => ty > top + h && ty < got[i][0] + 12);
                expect(textBetween).toBe(true);
                expect(got[i][0] - (top + h)).toBeGreaterThanOrEqual(14);
            }
            const underline = rects.filter(([x, , w, h]) => h === 2 && w < 380 && x > 2);
            expect(underline).toHaveLength(1);
            got.forEach(([ry, h]) => {
                const [, uy] = underline[0];
                expect(Math.abs(ry - uy)).toBeGreaterThan(h + 10);
            });
        }
    });

    test('the title is underlined as wide as the word, centred, just under it; COPY / DRAFT marks are not', () => {
        for (const [lang, title] of [['en', 'Receipt'], ['hi', 'रसीद']]) {
            draw({ ...bill, isCopy: true }, { lang });
            const [, , ty] = at(title);
            const lines = rects.filter(([x, , w, h]) => h === 2 && w < 380 && x > 2);
            expect(lines).toEqual([[Math.round((384 - title.length * 9) / 2), ty + 7, title.length * 9, 2]]);
            // the next line (COPY) starts below the underline
            const next = placed.find(([, , y]) => y > ty);
            expect(next[2] - 15).toBeGreaterThan(ty + 9);
        }
    });

    test('no shop name, details or logo: no rule above the title', () => {
        AppState.settings = {};
        draw(bill);
        expect(rules()[0][0]).toBeGreaterThan(at('Receipt')[2]);
    });

    test('a long business name wraps on the paper and the header grows; the rule goes under its last line', () => {
        AppState.settings = { shopName: 'Shri Ganesh Agro Traders and Commission Agents Krishi Upaj Mandi Samiti', businessDetails: 'Shop 12, Grain Market, Station Road, Kota, Rajasthan · 90000 00000' };
        draw(bill);
        const head = placed.filter(([, , y]) => y < at('Receipt')[2]);
        expect(head.length).toBeGreaterThanOrEqual(4);
        head.forEach(([s, x]) => {
            expect(x).toBeGreaterThanOrEqual(0);
            expect(x + s.length * 9).toBeLessThanOrEqual(384);
        });
        expect(head.map(([s]) => s).join(' ')).toContain('Shri Ganesh Agro Traders');
        const lastHead = Math.max(...head.map(([, , y]) => y));
        expect(rules()[0][0]).toBeGreaterThan(lastHead);
        expect(rules()[0][0]).toBeLessThan(at('Receipt')[2]);
    });
});

describe('logo', () => {
    test('a picture is fitted, made black and white and drawn at the top', () => {
        pixel = 0;
        const logo = PrinterService.makeLogo({ naturalWidth: 800, naturalHeight: 400 });
        expect(logo).toMatchObject({ width: 240, height: 120 });
        expect(atob(logo.bits).charCodeAt(0)).toBe(0xFF);
        expect(PrinterService.makeLogo({ naturalWidth: 5000, naturalHeight: 5000 }).bits.length).toBeLessThanOrEqual(LOGO_BITS_MAX);

        images = [];
        smoothing = [];
        PrinterService.manager._renderBillCanvas(bill, 384, { logo });
        // stored 240 × 120, printed at most 72 dots tall (LOGO_PRINT_MAX, D-124 amended): 144 × 72
        expect(images[0]).toMatchObject({ width: 144, height: 72 });
        // drawn dot for dot (nearest neighbour), so 80 mm and the shared picture stay crisp
        expect(smoothing[0]).toBe(false);
    });

    test('the logo is centred on top with a little space before the shop name, then a rule, then the title', () => {
        const saved = AppState.settings;
        AppState.settings = { shopName: 'Sharma Traders' };
        const logo = { width: 120, height: 120, bits: btoa('\xFF'.repeat(15 * 120)) };
        const drawImage = jest.fn();
        HTMLCanvasElement.prototype.getContext = function () { return { ...fakeContext(this), drawImage }; };
        PrinterService.manager._renderBillCanvas(bill, 384, { logo });
        AppState.settings = saved;
        // the first baseline is y = 32: the logo's top is 16 above it, centred, printed 72 × 72 (stored 120 × 120)
        expect(drawImage.mock.calls[0].slice(1)).toEqual([156, 16, 72, 72]);
        const name = placed.find(([t]) => t === 'Sharma Traders');
        const title = placed.find(([t]) => t === 'Receipt');
        // the name's letters (ascent 15) start 8 dots below the logo's bottom (88)
        expect(name[2] - 15).toBe(88 + 8);
        const rule = rects.find(([x, , w]) => x === 2 && w === 380);
        expect(rule[1]).toBeGreaterThan(name[2]);
        expect(rule[1]).toBeLessThan(title[2] - 20);
    });

    test('a picture is trimmed of its white margins before it is fitted', () => {
        // an 800 × 200 picture, black only in its middle 200 × 200: the logo is that square, not 384 × 96
        paint = (w, h) => {
            if (w !== 800) return null;
            const d = new Uint8ClampedArray(w * h * 4).fill(255);
            for (let y = 0; y < h; y++) for (let x = 300; x < 500; x++) d.fill(0, (y * w + x) * 4, (y * w + x) * 4 + 3);
            return d;
        };
        pixel = 0;
        const logo = PrinterService.makeLogo({ naturalWidth: 800, naturalHeight: 200 });
        expect(logo).toMatchObject({ width: 120, height: 120 });
        expect(atob(logo.bits).charCodeAt(0)).toBe(0xFF);
        // a blank picture is no logo (the "could not use the picture" message shows)
        paint = null;
        pixel = 255;
        expect(PrinterService.makeLogo({ naturalWidth: 800, naturalHeight: 200 })).toBeNull();
    });

    test('a flat colour logo is thresholded solid; a photo-like one is dithered', () => {
        // a red (grey ~76) square on white: one of its few colours, so solid black, not speckled
        paint = (w, h) => {
            const d = new Uint8ClampedArray(w * h * 4).fill(255);
            for (let i = 0; i < w * h; i++) d.set([200, 30, 30], i * 4);
            return d;
        };
        const flat = PrinterService.makeLogo({ naturalWidth: 400, naturalHeight: 400 });
        expect(new Set(atob(flat.bits))).toEqual(new Set(['\xFF']));
        // a left-to-right grey ramp at every size: dithered, so both black and white dots
        paint = (w, h) => {
            const d = new Uint8ClampedArray(w * h * 4).fill(255);
            for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d.fill(Math.round(30 + 200 * x / w), (y * w + x) * 4, (y * w + x) * 4 + 3);
            return d;
        };
        const photo = PrinterService.makeLogo({ naturalWidth: 400, naturalHeight: 400 });
        const bin = atob(photo.bits);
        const row = [...bin.slice(0, 15)].map((c) => c.charCodeAt(0));
        expect(row.some((b) => b !== 0 && b !== 0xFF)).toBe(true);
        // darker on the left than on the right
        const ones = (b) => b.toString(2).split('1').length - 1;
        expect(ones(row[0])).toBeGreaterThan(ones(row[14]));
    });

    test('printed size: at most 72 dots tall and 240 wide, aspect kept, never enlarged; stored logos keep 384 × 120 (D-124 amended)', () => {
        expect(LOGO_PRINT_MAX).toEqual({ width: 240, height: LOGO_PRINT_MAX_H });
        expect(LOGO_PRINT_MAX_H).toBe(72);
        expect(logoSize(120, 120, LOGO_PRINT_MAX)).toEqual({ width: 72, height: 72 });
        expect(logoSize(384, 120, LOGO_PRINT_MAX)).toEqual({ width: 230, height: 72 });
        expect(logoSize(384, 40, LOGO_PRINT_MAX)).toEqual({ width: 240, height: 25 });
        expect(logoSize(60, 30, LOGO_PRINT_MAX)).toEqual({ width: 60, height: 30 });
        expect(logoSize(1000, 500)).toEqual({ width: 240, height: 120 });
    });

    test('a bigger stored logo is block-downscaled for the slip: a 1-dot line survives, on 58 and 80 mm, with no smoothing', () => {
        // a 240 × 120 stored logo, white with one 2-dot vertical line at x = 120 (a pattern no other test uses): printed 144 × 72
        const w = 240;
        const h = 120;
        const bytes = new Uint8Array((w / 8) * h);
        for (let y = 0; y < h; y++) bytes[y * (w / 8) + 15] = 0xC0;
        const logo = { width: w, height: h, bits: btoa(String.fromCharCode(...bytes)) };
        let data;
        const drawImage = jest.fn();
        HTMLCanvasElement.prototype.getContext = function () {
            return { ...fakeContext(this), drawImage, putImageData: (img) => { if (img.width === 144) data = img.data; } };
        };
        for (const dots of [384, 576]) {
            drawImage.mockClear();
            PrinterService.manager._renderBillCanvas(bill, dots, { logo });
            // the same layout place and size on 80 mm (the canvas scale makes it 1.5× there)
            expect(drawImage.mock.calls[0].slice(1)).toEqual([120, 16, 144, 72]);
        }
        // the first render made the 144 × 72 dots (later ones reuse them)
        expect(data).toBeTruthy();
        const blackInRow = [];
        for (let x = 0; x < 144; x++) if (data[x * 4] === 0) blackInRow.push(x);
        expect(blackInRow.length).toBeGreaterThanOrEqual(1);
        expect(blackInRow.every((x) => x >= 70 && x <= 74)).toBe(true);
    });
    test('a damaged or too big logo is ignored', () => {
        localStorage.setItem('receiptLogo', JSON.stringify({ width: 8, height: 2, bits: btoa('x') }));
        expect(PrinterService.localLogo()).toBeNull();
        localStorage.setItem('receiptLogo', '{');
        expect(PrinterService.localLogo()).toBeNull();
        expect(normalizeLogo({ width: 384, height: 121, bits: btoa('\0'.repeat(48 * 121)) })).toBeNull();
        expect(normalizeLogo({ width: 8, height: 1, bits: btoa('\xFF'), extra: 1 })).toEqual({ width: 8, height: 1, bits: btoa('\xFF') });
    });
});

describe('app logo when the shop has none (D-124)', () => {
    const shopLogo = { width: 8, height: 1, bits: btoa('\xFF') };
    const image = { naturalWidth: 512, naturalHeight: 512 };
    const iconFile = (bytes = [1, 2, 3]) => ({ src: '/icons/icon-512.png', bytes: new Uint8Array(bytes), decode: jest.fn(async () => image) });

    beforeEach(() => {
        PrinterService._resetAppLogo();
        pixel = 0;
    });
    afterEach(() => PrinterService._resetAppLogo());

    test('no shop logo: the app icon, converted by makeLogo, prints in the uploaded logo\'s place', async () => {
        const loadIcon = jest.fn(async () => iconFile());
        expect(PrinterService.receiptOptions().logo).toBeNull();
        const logo = await PrinterService.ensureAppLogo({ loadIcon });
        // converted straight at the printed size (D-124 amended)
        expect(logo).toMatchObject({ width: 72, height: 72 });
        expect(PrinterService.receiptOptions().logo).toEqual(logo);

        const drawImage = jest.fn();
        HTMLCanvasElement.prototype.getContext = function () { return { ...fakeContext(this), drawImage }; };
        PrinterService.manager._renderBillCanvas(bill, 384, PrinterService.receiptOptions());
        // top-centred, the same place and size as an uploaded square logo: 72 × 72
        expect(drawImage.mock.calls[0].slice(1)).toEqual([156, 16, 72, 72]);
    });

    test('the conversion is done once: kept in memory and on this phone, never in Firestore; a new icon is converted again', async () => {
        const file = iconFile();
        const loadIcon = jest.fn(async () => file);
        const make = jest.spyOn(PrinterService, 'makeLogo');
        const save = jest.spyOn(FirebaseService, 'saveReceiptSettings');
        const [a, b] = await Promise.all([PrinterService.ensureAppLogo({ loadIcon }), PrinterService.ensureAppLogo({ loadIcon })]);
        expect(b).toEqual(a);
        await PrinterService.ensureAppLogo({ loadIcon });
        expect(loadIcon).toHaveBeenCalledTimes(1);
        expect(make).toHaveBeenCalledTimes(1);
        expect(JSON.parse(localStorage.getItem('receiptAppLogo')).key).toBe(appLogoCacheKey(APP_IDENTITY, '/icons/icon-512.png', [1, 2, 3]));
        // after a restart it is on the phone at once; the icon file is read to check it, not converted again
        PrinterService._resetAppLogo();
        expect(PrinterService.appLogoNow()).toEqual(a);
        expect(await PrinterService.ensureAppLogo({ loadIcon })).toEqual(a);
        expect(file.decode).toHaveBeenCalledTimes(1);
        expect(make).toHaveBeenCalledTimes(1);
        // a release with a new icon under the same name: converted again
        PrinterService._resetAppLogo();
        const changed = iconFile([1, 2, 4]);
        await PrinterService.ensureAppLogo({ loadIcon: async () => changed });
        expect(changed.decode).toHaveBeenCalledTimes(1);
        expect(make).toHaveBeenCalledTimes(2);
        expect(bytesHash([1, 2, 3])).not.toBe(bytesHash([1, 2, 4]));
        // another brand's (or an older conversion's) copy is not used
        localStorage.setItem('receiptAppLogo', JSON.stringify({ key: 'com.other|v1|/icons/icon-512.png|00000000', logo: a }));
        PrinterService._resetAppLogo();
        expect(PrinterService.appLogoNow()).toBeNull();
        expect(save).not.toHaveBeenCalled();
        make.mockRestore();
    });

    test('not used when the switch is off on this phone, or when the shop has a logo', async () => {
        const loadIcon = jest.fn(async () => iconFile());
        AppState.printerSettings = { enabled: false, appLogo: false };
        expect(await PrinterService.ensureAppLogo({ loadIcon })).toBeNull();
        expect(PrinterService.receiptOptions().logo).toBeNull();
        expect(loadIcon).not.toHaveBeenCalled();

        AppState.printerSettings = { enabled: false };
        const appLogo = await PrinterService.ensureAppLogo({ loadIcon });
        expect(appLogo).not.toBeNull();
        PrinterService.setSharedReceipt({ footer: '', qr: false, lang: 'mixed', density: 'normal', logo: shopLogo });
        expect(PrinterService.receiptOptions().logo).toEqual(shopLogo);
        expect(printLogo(shopLogo, true, appLogo)).toBe(shopLogo);
        expect(printLogo(null, false, appLogo)).toBeNull();
        expect(printLogo(null, true, null)).toBeNull();
    });

    test('Settings › Printed bill: the switch is on by default and kept on this phone', () => {
        SettingsManager.renderReceiptOptions({ force: true });
        const box = document.getElementById('settingReceiptAppLogo');
        expect(box.checked).toBe(true);
        expect(document.getElementById('receiptLogoStatus').dataset.i18n).toBe('ui.settings.receipt_logo_app');
        box.checked = false;
        SettingsManager.toggleReceiptAppLogo();
        expect(PrinterService.settings().appLogo).toBe(false);
        expect(document.getElementById('receiptLogoStatus').dataset.i18n).toBe('ui.settings.receipt_logo_none');
    });

    test('the running build\'s own icon is chosen from its manifest, so another brand prints its own', async () => {
        const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'manifest.webmanifest'), 'utf8'));
        expect(appIconSrc(manifest)).toBe('/icons/icon-512.png');
        const other = { icons: [
            { src: 'brand/small.png', sizes: '192x192', type: 'image/png' },
            { src: 'brand/mask.png', sizes: '1024x1024', type: 'image/png', purpose: 'maskable' },
            { src: 'brand/big.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
            { src: 'brand/logo.svg', sizes: 'any', type: 'image/svg+xml' }
        ] };
        expect(appIconSrc(other)).toBe('brand/big.png');
        expect(appIconSrc({})).toBeNull();
        expect(appLogoCacheKey({ androidPackage: 'com.happa' }, 'a.png', [1])).not.toBe(appLogoCacheKey({ androidPackage: 'com.other' }, 'a.png', [1]));

        // the default loader reads the page's manifest, then that icon (no Firestore)
        document.head.innerHTML = '<link rel="manifest" href="/other/manifest.webmanifest">';
        const urls = [];
        global.fetch = jest.fn(async (url) => {
            urls.push(new URL(url).pathname);
            return url.endsWith('.webmanifest')
                ? { ok: true, json: async () => other }
                : { ok: true, blob: async () => ({ arrayBuffer: async () => new Uint8Array([9, 9]).buffer }) };
        });
        global.createImageBitmap = jest.fn(async () => ({ width: 512, height: 512 }));
        try {
            expect(await PrinterService.ensureAppLogo()).toMatchObject({ width: 72, height: 72 });
            expect(urls).toEqual(['/other/manifest.webmanifest', '/other/brand/big.png']);
        } finally {
            delete global.fetch;
            delete global.createImageBitmap;
            document.head.innerHTML = '';
        }
    });
});

describe('shared receipt (settings/app.receipt)', () => {
    const logo = { width: 8, height: 1, bits: btoa('\xFF') };
    const shared = { footer: 'Shop line', qr: true, lang: 'hi', density: 'light', logo };

    test('every phone prints with the shared receipt; this phone\'s own choices only until one is shared', () => {
        AppState.printerSettings = setReceiptOptions({}, { footer: 'Mine', density: 'dark' });
        expect(PrinterService.receiptOptions()).toMatchObject({ footer: 'Mine', threshold: 176, logo: null });
        PrinterService.setSharedReceipt(shared);
        expect(PrinterService.receiptOptions()).toEqual({ footer: 'Shop line', qr: true, lang: 'hi', threshold: 96, logo });
        expect(effectiveReceipt({}, null, null)).toEqual({ footer: '', qr: false, lang: 'mixed', density: 'normal', logo: null });
        expect(normalizeSharedReceipt(null)).toBeNull();
    });

    test('kept on the phone for an offline start', async () => {
        PrinterService.setSharedReceipt(shared);
        jest.resetModules();
        const { PrinterService: fresh } = await import('../services/printer.js');
        expect(fresh.sharedReceipt()).toEqual(shared);
        PrinterService.setSharedReceipt(null);
        expect(localStorage.getItem('receiptShared')).toBeNull();
    });

    test('only phones with their own choices or logo have something to share', () => {
        expect(hasOwnReceipt({}, null)).toBe(false);
        expect(hasOwnReceipt(setReceiptOptions({}, { qr: true }), null)).toBe(true);
        expect(hasOwnReceipt({}, logo)).toBe(true);
    });
});

describe('Settings › Printed bill', () => {
    const logo1 = { width: 8, height: 1, bits: btoa('\xFF') };
    let save;
    // settings/app.receipt as the server has it; saveReceiptSettings is a transaction over it
    let server;
    beforeEach(() => {
        AppState.userRole = 'owner';
        server = null;
        save = jest.spyOn(FirebaseService, 'saveReceiptSettings').mockImplementation(async (patch, { base, onlyIfMissing } = {}) => {
            if (server && onlyIfMissing) return { receipt: server, applied: false };
            server = normalizeSharedReceipt({ ...(server || base || {}), ...patch });
            return { receipt: server, applied: true };
        });
        jest.spyOn(FirebaseService, 'saveSharedLabourSettings').mockResolvedValue();
    });
    afterEach(() => {
        AppState.userRole = null;
    });

    test('the owner\'s choices are saved for everyone and shown again', async () => {
        document.getElementById('settingReceiptFooter').value = 'Dhanyavaad';
        document.getElementById('settingReceiptQr').checked = true;
        document.getElementById('settingReceiptLang').value = 'hi';
        document.getElementById('settingReceiptDensity').value = 'light';
        await expect(SettingsManager.saveReceiptOptions()).resolves.toBe(true);
        expect(save.mock.calls[0][0]).toEqual({ footer: 'Dhanyavaad', qr: true, lang: 'hi', density: 'light' });
        expect(server).toEqual({ footer: 'Dhanyavaad', qr: true, lang: 'hi', density: 'light', logo: null });

        document.body.innerHTML = TEMPLATE;
        SettingsManager.renderReceiptOptions();
        expect(document.getElementById('settingReceiptFooter').value).toBe('Dhanyavaad');
        expect(document.getElementById('settingReceiptQr').checked).toBe(true);
        expect(document.getElementById('settingReceiptLang').value).toBe('hi');
        expect(document.getElementById('settingReceiptFooter').disabled).toBe(false);
        expect(document.getElementById('receiptLogoStatus').textContent).toBe("No shop logo: the app's logo prints at the top");
        expect(document.getElementById('receiptLogoRemoveBtn').hidden).toBe(true);
    });

    test('only the changed field is sent: an old copy on this phone never undoes another phone\'s logo', async () => {
        PrinterService.setSharedReceipt({ footer: 'A', qr: false, lang: 'mixed', density: 'normal', logo: null });
        server = { footer: 'A', qr: false, lang: 'mixed', density: 'normal', logo: logo1 };
        SettingsManager.renderReceiptOptions();
        document.getElementById('settingReceiptQr').checked = true;
        await expect(SettingsManager.saveReceiptOptions()).resolves.toBe(true);
        expect(save.mock.calls[0][0]).toEqual({ qr: true });
        expect(server).toMatchObject({ qr: true, logo: logo1 });
        expect(PrinterService.receipt()).toMatchObject({ qr: true, logo: logo1 });
        await expect(SettingsManager.saveReceiptOptions()).resolves.toBe(false);
        expect(save).toHaveBeenCalledTimes(1);
    });

    test('a logo is saved for everyone and can be removed', async () => {
        pixel = 0;
        const preview = jest.spyOn(PrinterService, 'showBillPreview').mockResolvedValue();
        const OrigImage = global.Image;
        global.Image = class { set src(v) { this.naturalWidth = 800; this.naturalHeight = 400; this.onload(); } };
        URL.createObjectURL = jest.fn(() => 'blob:x');
        URL.revokeObjectURL = jest.fn();
        try {
            await expect(SettingsManager.chooseReceiptLogo({ files: [{}], value: 'x' })).resolves.toBe(true);
        } finally {
            global.Image = OrigImage;
        }
        expect(Object.keys(save.mock.calls[0][0])).toEqual(['logo']);
        expect(server.logo).toMatchObject({ width: 240, height: 120 });
        expect(preview).toHaveBeenCalled();
        expect(document.getElementById('receiptLogoRemoveBtn').hidden).toBe(false);
        await SettingsManager.removeReceiptLogo();
        expect(save.mock.calls[1][0]).toEqual({ logo: null });
        expect(PrinterService.logo()).toBeNull();
    });

    test('a refused save keeps the shared choices as they were', async () => {
        PrinterService.setSharedReceipt({ footer: 'Old', qr: false, lang: 'mixed', density: 'normal', logo: null });
        save.mockRejectedValue(Object.assign(new Error('denied'), { code: 'permission-denied' }));
        document.getElementById('settingReceiptFooter').value = 'New';
        await expect(SettingsManager.saveReceiptOptions()).resolves.toBe(false);
        expect(PrinterService.receipt().footer).toBe('Old');
        expect(document.getElementById('settingReceiptFooter').value).toBe('Old');
        // a dropdown keeps focus after its picker closes: it is put back too
        const density = document.getElementById('settingReceiptDensity');
        density.focus();
        density.value = 'dark';
        await expect(SettingsManager.saveReceiptOptions()).resolves.toBe(false);
        expect(document.activeElement).toBe(density);
        expect(density.value).toBe('normal');
    });

    test('members see the shared choices but cannot change them', async () => {
        AppState.userRole = 'staff';
        PrinterService.setSharedReceipt({ footer: 'Shop line', qr: true, lang: 'en', density: 'dark', logo: null });
        SettingsManager.renderReceiptOptions();
        expect(document.getElementById('settingReceiptFooter').value).toBe('Shop line');
        expect(document.getElementById('settingReceiptFooter').disabled).toBe(true);
        expect(document.getElementById('settingReceiptDensity').disabled).toBe(true);
        expect(document.getElementById('receiptViewOnly').hidden).toBe(false);
        document.getElementById('settingReceiptFooter').value = 'Mine';
        await expect(SettingsManager.saveReceiptOptions()).resolves.toBe(false);
        expect(save).not.toHaveBeenCalled();
    });

    test('nothing shared yet: the owner is offered this phone\'s choices once, and the button shares them', async () => {
        AppState.printerSettings = setReceiptOptions({}, { footer: 'Mine', qr: true });
        localStorage.setItem('receiptLogo', JSON.stringify(logo1));
        const modal = jest.spyOn(UIManager, 'showModal').mockResolvedValue(false);
        await SettingsManager.applySharedSettings({});
        await expect(SettingsManager.offerReceiptShare()).resolves.toBe(false);
        expect(modal).toHaveBeenCalledTimes(1);
        expect(document.getElementById('receiptShareBtn').hidden).toBe(false);
        await SettingsManager.offerReceiptShare();
        expect(modal).toHaveBeenCalledTimes(1);

        await expect(SettingsManager.shareOwnReceipt()).resolves.toBe(true);
        expect(save).toHaveBeenCalledWith({}, { base: { footer: 'Mine', qr: true, lang: 'mixed', density: 'normal', logo: logo1 }, onlyIfMissing: true });
        expect(server).toEqual({ footer: 'Mine', qr: true, lang: 'mixed', density: 'normal', logo: logo1 });
        expect(document.getElementById('receiptShareBtn').hidden).toBe(true);
    });

    test('sharing this phone\'s choices never replaces ones another phone shared meanwhile', async () => {
        AppState.printerSettings = setReceiptOptions({}, { footer: 'Mine' });
        server = { footer: 'Theirs', qr: true, lang: 'en', density: 'dark', logo: null };
        await expect(SettingsManager.shareOwnReceipt()).resolves.toBe(false);
        expect(server.footer).toBe('Theirs');
        expect(PrinterService.receipt().footer).toBe('Theirs');
        expect(UIManager.showToast).toHaveBeenCalledWith(expect.stringContaining('already saved for everyone'));
    });

    test('no offer when the shop already shares a receipt, for members, with nothing of its own, offline or over another question', async () => {
        const modal = jest.spyOn(UIManager, 'showModal').mockResolvedValue(true);
        await SettingsManager.applySharedSettings({});
        await expect(SettingsManager.offerReceiptShare()).resolves.toBe(false);
        AppState.printerSettings = setReceiptOptions({}, { footer: 'Mine' });
        AppState.userRole = 'staff';
        await expect(SettingsManager.offerReceiptShare()).resolves.toBe(false);
        AppState.userRole = 'owner';
        AppState.modalResolve = () => {};
        await expect(SettingsManager.offerReceiptShare()).resolves.toBe(false);
        AppState.modalResolve = null;
        const online = jest.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
        await expect(SettingsManager.offerReceiptShare()).resolves.toBe(false);
        online.mockRestore();
        expect(localStorage.getItem('receiptShareAsked')).toBeNull();
        await SettingsManager.applySharedSettings({ receipt: { footer: 'Shop', qr: false, lang: 'mixed', density: 'normal', logo: null } });
        await expect(SettingsManager.offerReceiptShare()).resolves.toBe(false);
        expect(modal).not.toHaveBeenCalled();
        expect(PrinterService.receipt().footer).toBe('Shop');
    });

    test('Preview the bill shows the sample bill with the shared options', async () => {
        const gen = jest.spyOn(PrinterService.manager, 'generateBillCanvas').mockResolvedValue({ width: 384, height: 10, toDataURL: () => 'data:,' });
        PrinterService.setSharedReceipt({ footer: 'Thanks' });
        await SettingsManager.previewReceipt();
        expect(gen.mock.calls[0][0]).toMatchObject({ billNumber: 'TEST-1' });
        expect(gen.mock.calls[0][1]).toMatchObject({ footer: 'Thanks' });
    });

    test('sample and walk-in names follow the bill language, not the app language', async () => {
        setLang('hi');
        PrinterService.setSharedReceipt({ lang: 'en' });
        expect(PrinterService.sampleBill()).toMatchObject({ customerName: 'Test customer', items: [{ name: 'Test item' }] });
        const print = jest.spyOn(PrinterService, 'printBill').mockResolvedValue(false);
        await PrinterService.printWholesaleSale({ billNumber: 'W-1', items: [], total: 0 });
        expect(print.mock.calls[0][0].customerName).toBe('Walk-in customer');
        // a wholesale sale's phone and UPI ID reach the slip (D-123 amended)
        await PrinterService.printWholesaleSale({ billNumber: 'W-2', customerName: 'Shyam', customerPhone: '9876543210', customerUpi: 'shyam@okaxis', items: [], total: 0 });
        expect(print.mock.calls[1][0]).toMatchObject({ customerPhone: '9876543210', customerUpi: 'shyam@okaxis' });
    });
});

describe('FirebaseService.saveReceiptSettings (settings/app.receipt)', () => {
    let fake;
    beforeEach(() => {
        fake = createFakeFirestore();
        global.firebase = fake.firebase;
        AppState.currentUser = { uid: 'u1' };
    });
    afterEach(() => {
        delete global.firebase;
        AppState.currentUser = null;
    });
    const stored = () => fake.raw('settings').get('app');

    test('applies only the changed fields onto the receipt saved now; keeps the other settings', async () => {
        fake.raw('settings').set('app', { minClientVersion: 4, receipt: { footer: 'A', qr: false, lang: 'mixed', density: 'normal', logo: { width: 8, height: 1, bits: btoa('\xFF') } } });
        const res = await FirebaseService.saveReceiptSettings({ qr: true }, { base: { footer: 'stale', logo: null } });
        expect(res).toEqual({ applied: true, receipt: { footer: 'A', qr: true, lang: 'mixed', density: 'normal', logo: { width: 8, height: 1, bits: btoa('\xFF') } } });
        expect(stored()).toMatchObject({ minClientVersion: 4, receipt: res.receipt, receiptUpdatedBy: 'u1' });
    });

    test('the first share uses the base; "only if missing" leaves a saved receipt alone', async () => {
        const mine = { footer: 'Mine', qr: true, lang: 'hi', density: 'dark', logo: null };
        await expect(FirebaseService.saveReceiptSettings({}, { base: mine, onlyIfMissing: true })).resolves.toEqual({ receipt: mine, applied: true });
        expect(stored().receipt).toEqual(mine);
        const res = await FirebaseService.saveReceiptSettings({}, { base: { ...mine, footer: 'Other' }, onlyIfMissing: true });
        expect(res).toEqual({ receipt: mine, applied: false });
        expect(stored().receipt.footer).toBe('Mine');
    });
});