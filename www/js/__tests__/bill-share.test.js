/**
 * @fileoverview #136: reprint/share a saved bill from History — printer
 * payload (bill's own date + COPY mark), receipt header, WhatsApp text, and
 * the History detail actions.
 * Timezone is pinned to Asia/Kolkata in jest.config.js.
 */

jest.mock('../firebase/firestore-service.js', () => ({ FirebaseService: { db: null } }));
jest.mock('../services/audit.js', () => ({ AuditService: { log: jest.fn(), ACTIONS: {} } }));
jest.mock('../ui/infinite-scroll.js', () => ({ attachOlderHistoryScroll: jest.fn() }));

import {
    copyMark, buildReprintPayload, buildBillShareText, buildDraftShareText, receiptDateTime, formatReceiptDateTime, groupedPhone, receiptPartyLines
} from '../utils/bill-share.js';
import { BluetoothPrinterManager, PrinterService, loadReceiptDrawing } from '../services/printer.js';
import { HistoryManager } from '../modules/history.js';
import { AppState } from '../utils/state.js';
import { setLang } from '../i18n/index.js';

// The receipt drawing is imported on the first print (#59)
beforeAll(() => loadReceiptDrawing());

const PURCHASE = {
    id: 'p1', billNumber: 'P20261003-001', type: 'purchase', isPurchase: true,
    customerName: 'Ram', comments: 'internal note', printComments: false,
    date: '2026-10-03T09:15:00.000Z', timestamp: new Date(2026, 9, 3, 14, 45).getTime(),
    items: [{ name: 'Wheat', rate: 25, qty: 40, total: 1000, weights: [20, 20] }],
    billTotal: 1000, laborCharges: 12, grandTotal: 988, amountPayable: 988,
    payment: { cash: 500, online: 0, due: 488 }
};

const WHOLESALE = {
    id: 'w1', billNumber: 'W20250915-004', type: 'wholesale', customerName: 'Shyam Traders',
    date: '15/09/2025, 6:05:00 pm', // legacy en-IN string, no timestamp
    items: [{ name: 'Rice', rate: 40, quantity: 100, total: 4000 }],
    total: 4000, expenses: 150, profit: 600,
    payment: { cash: 1000, online: 500, due: 2500 },
    createdByName: 'Owner'
};

describe('receipt date', () => {
    test('uses the bill date, not the print time', () => {
        const now = new Date(2026, 9, 22, 1, 0);
        expect(receiptDateTime(PURCHASE, now)).toBe('03/10/2026 02:45 pm');
        expect(receiptDateTime(WHOLESALE, now)).toBe('15/09/2025 06:05 pm');
        expect(receiptDateTime({}, now)).toBe(formatReceiptDateTime(now));
    });

    test('printer header draws the bill date and the COPY mark on reprints only', () => {
        const manager = new BluetoothPrinterManager();
        const drawn = [];
        const ctx = { fillText: (t) => drawn.push(t), fillRect: () => {}, measureText: () => ({ width: 50 }), font: '' };
        const utils = { drawCenter: (t, y) => { drawn.push(t); return y + 20; }, drawLeft: (t, y) => { drawn.push(t); return y + 20; } };
        const config = { width: 384, padding: { side: 0 }, spacing: { line: 24, section: 12 }, fonts: { title: {}, header: {}, subtext: {} } };

        manager._drawReceiptHeader(ctx, buildReprintPayload(WHOLESALE, 'wholesale'), config, utils, 0);
        expect(drawn).toEqual(['Receipt', copyMark(), 'Bill: W20250915-004', '15/09/2025 06:05 pm']);

        drawn.length = 0;
        manager._drawReceiptHeader(ctx, PURCHASE, config, utils, 0);
        expect(drawn).not.toContain(copyMark());
        expect(drawn).toContain('03/10/2026 02:45 pm');
        // D-122 (amended): the packet weights come in the header, before the title
        expect(drawn.indexOf('Wheat (2 packets, 40.0 kg)')).toBeGreaterThan(-1);
        expect(drawn.indexOf('Wheat (2 packets, 40.0 kg)')).toBeLessThan(drawn.indexOf('Receipt'));
    });
});

describe('buildReprintPayload', () => {
    test('marks a copy, keeps the bill date and does not mutate the bill', () => {
        const before = JSON.stringify(WHOLESALE);
        const p = buildReprintPayload(WHOLESALE, 'wholesale');
        expect(JSON.stringify(WHOLESALE)).toBe(before);
        expect(p).toMatchObject({
            isCopy: true, isPurchase: false, type: 'wholesale', date: WHOLESALE.date,
            total: 4000, saleTotal: 4000, amountPayable: 4000,
            payment: { cash: 1000, online: 500, due: 2500 }
        });
        expect(p.items[0]).toMatchObject({ name: 'Rice', qty: 100, rate: 40, total: 4000 });
    });

    test('purchase keeps labour fields and reads top-level legacy payment', () => {
        const legacy = { ...PURCHASE, payment: undefined, cashPayment: 300, onlinePayment: 200, dueAmount: 488 };
        const p = buildReprintPayload(legacy);
        expect(p).toMatchObject({ isPurchase: true, laborCharges: 12, timestamp: PURCHASE.timestamp });
        expect(p.payment).toMatchObject({ cash: 300, online: 200, due: 488 });
    });
});

describe('buildBillShareText', () => {
    test('bilingual, bill date, COPY mark, no internal figures', () => {
        const text = buildBillShareText(WHOLESALE, 'wholesale');
        expect(text).toContain('*Wholesale bill* (COPY)');
        expect(text).toContain('Date: 15 Sep 2025, 6:05 pm');
        expect(text).toContain('Customer: Shyam Traders');
        expect(text).toContain('  ₹40.00 × 100 kg = ₹4,000');
        expect(text).toContain('*Total: ₹4,000*');
        expect(text).toContain('Cash: ₹1,000\nOnline: ₹500\nTotal received: ₹1,500\nDue: ₹2,500');
        expect(text).toContain('Due: ₹2,500');
        expect(text).not.toMatch(/[\u0900-\u097F]/);
        expect(text).not.toMatch(/profit|expense|owner|staff|स्टाफ/i);
    });

    test('purchase shows labour and payable; comments only when marked for print', () => {
        const text = buildBillShareText(PURCHASE, 'purchase');
        expect(text).toContain('Customer: Ram');
        const draft = buildDraftShareText({ kind: 'purchase', customer: 'Ram', items: PURCHASE.items, total: 1000 });
        expect(draft).toContain('Customer: Ram');
        expect(draft).toContain('DRAFT, not saved');
        expect(buildDraftShareText({ kind: 'retail', customer: 'Gita', items: [], total: 0 })).toContain('Customer: Gita');
        // F54: the draft's date is the app's one date format, not the device's "21/11/2026"
        expect(buildDraftShareText({ kind: 'retail', customer: 'Gita', date: new Date(2026, 10, 21, 17, 52), items: [], total: 0 }))
            .toContain('Date: 21 Nov 2026, 5:52 pm\n');
        expect(text).toContain('*Purchase bill*');
        expect(text).toContain('Date: 3 Oct 2026, 2:45 pm');
        expect(text).toContain('Labour: ₹12');
        expect(text).toContain('*Payable: ₹988*');
        expect(text).toContain('Cash: ₹500\nDue: ₹488');
        expect(text).not.toContain('internal note');
        expect(buildBillShareText({ ...PURCHASE, printComments: true })).toContain('Note: internal note');
        expect(buildBillShareText(PURCHASE, 'purchase', { copy: false })).not.toContain(copyMark());
    });
});

describe('History detail actions', () => {
    beforeEach(() => {
        AppState.purchaseHistory = [PURCHASE];
        AppState.salesHistory = [WHOLESALE];
        AppState.retailSalesHistory = [];
        window.currentBillType = 'wholesale';
        window.currentBillId = 'w1';
        window.currentBillIndex = 5; // stale index: resolved by id
    });

    test('Reprint sends the copy payload through the normal print path', async () => {
        const spy = jest.spyOn(PrinterService, 'printBill').mockResolvedValue(true);
        await HistoryManager.reprintBill();
        expect(spy).toHaveBeenCalledTimes(1);
        expect(spy.mock.calls[0][0]).toMatchObject({ id: 'w1', isCopy: true, date: WHOLESALE.date });
        expect(AppState.salesHistory[0]).toBe(WHOLESALE);
        expect(WHOLESALE.isCopy).toBeUndefined();
    });

    test('Share as text (held) opens WhatsApp with the bill text', async () => {
        const open = jest.spyOn(window, 'open').mockReturnValue({});
        await HistoryManager.shareBill(true);
        const url = open.mock.calls[0][0];
        expect(url.startsWith('https://wa.me/?text=')).toBe(true);
        expect(decodeURIComponent(url.split('text=')[1])).toBe(buildBillShareText(WHOLESALE, 'wholesale'));
    });
});

describe('receipt totals come from the shared money functions (BILL-TOTAL, BILL-PAY, BILL-DUE)', () => {
    function totals(bill, lang) {
        const drawn = [];
        const ctx = { fillText: (txt) => drawn.push(txt), fillRect: () => {}, measureText: () => ({ width: 50 }), font: '', fillStyle: '', textAlign: '' };
        const config = { width: 384, padding: { left: 10 }, spacing: { line: 24 }, fonts: { body: { size: 20 }, total: { size: 24 } } };
        const manager = new BluetoothPrinterManager();
        manager._receipt = lang ? { lang } : null;
        manager._drawTotalsSection(ctx, bill, config, {}, 0);
        return drawn;
    }

    test('payment.cash 0 wins over a stale top-level cashPayment', () => {
        const bill = { ...WHOLESALE, cashPayment: 1000, payment: { cash: 0, online: 1500, due: 2500 } };
        expect(totals(bill)).toEqual(['Total:', '₹4,000', 'Online:', '₹1,500', 'Due:', '₹2,500']);
    });
    test('the lines total (BILL-LINES) prints as "Total" (कुल, like the old slip, D-083) only when it differs from the payable as printed, or labour comes between', () => {
        const labels = (bill, lang) => totals(bill, lang).filter((s) => /:$/.test(s) && !/₹/.test(s));
        expect(labels(WHOLESALE)).toEqual(['Total:', 'Cash:', 'Online:', 'Total received:', 'Due:']);
        expect(labels({ ...WHOLESALE, billTotal: 4000.4 })).toEqual(['Total:', 'Cash:', 'Online:', 'Total received:', 'Due:']);
        const adjusted = { ...WHOLESALE, billTotal: 4200, grandTotal: 4000 };
        expect(totals(adjusted).slice(0, 4)).toEqual(['Total:', '₹4,200', 'Total:', '₹4,000']);
        expect(labels(PURCHASE).slice(0, 3)).toEqual(['Total:', 'Labour:', 'Total:']);
        expect(labels({ ...PURCHASE, laborCharges: 0, grandTotal: 1000, amountPayable: 1000 }).filter((s) => s === 'Total:')).toHaveLength(1);
        expect(totals(PURCHASE, 'hi').slice(0, 2)).toEqual(['कुल:', '₹1,000']);
        expect(totals(PURCHASE, 'hi').filter((s) => s === 'कुल:')).toHaveLength(2);
    });
    test('a cleared bill prints no due; a legacy purchase prints its BILL-TOTAL as payable', () => {
        expect(totals({ ...WHOLESALE, cleared: true })).not.toContain('Due:');
        const legacy = { isPurchase: true, billTotal: 1000, total: 970, laborCharges: 30, items: [], cashPayment: 970, dueAmount: 0 };
        expect(totals(legacy)).toEqual(['Total:', '₹1,000', 'Labour:', '₹30', 'Total:', '₹970', 'Cash:', '₹970']);
        expect(buildBillShareText(legacy, 'purchase')).toContain('*Payable: ₹970*');
    });

    test('#80: a real ₹0 is shown as ₹0, not the next field; a purchase without billTotal shows its lines before labour', () => {
        const zero = { ...PURCHASE, billTotal: 0, laborCharges: 0, grandTotal: 0, amountPayable: 0, items: [], payment: { cash: 0, online: 0, due: 0 } };
        expect(totals({ ...zero, saleTotal: 50, total: 70 }).slice(0, 2)).toEqual(['Total:', '₹0']);
        expect(buildBillShareText({ ...zero, total: 70 }, 'purchase')).toContain('*Total: ₹0*');
        const noLines = { isPurchase: true, grandTotal: 950, laborCharges: 50, items: [], payment: { cash: 950, online: 0, due: 0 } };
        expect(totals(noLines).slice(0, 4)).toEqual(['Total:', '₹1,000', 'Labour:', '₹50']);
        expect(buildBillShareText(noLines, 'purchase')).toContain('*Total: ₹1,000*');
        expect(buildBillShareText(noLines, 'purchase')).toContain('*Payable: ₹950*');
        const oldLabour = { isPurchase: true, grandTotal: 950, labour: 30, items: [], payment: { cash: 950, online: 0, due: 0 } };
        expect(totals(oldLabour).slice(0, 6)).toEqual(['Total:', '₹980', 'Labour:', '₹30', 'Total:', '₹950']);
    });
});

describe('payment lines on the slip, the picture and the WhatsApp text (D-112)', () => {
    const SALE = { id: 'r1', type: 'retail', isPurchase: false, billNumber: 'R1', items: [{ name: 'Rice', rate: 40, qty: 30, total: 1200 }], total: 1200 };
    const sale = (payment) => ({ ...SALE, payment });
    function slip(bill, lang) {
        const drawn = [];
        const ctx = { fillText: (txt) => drawn.push(txt), fillRect: () => {}, measureText: () => ({ width: 50 }), font: '', fillStyle: '', textAlign: '' };
        const config = { width: 384, padding: { left: 10 }, spacing: { line: 24 }, fonts: { body: { size: 20 }, total: { size: 24 } } };
        const manager = new BluetoothPrinterManager();
        manager._receipt = { lang };
        manager._drawTotalsSection(ctx, bill, config, {}, 0);
        return drawn.slice(2);
    }
    const text = (bill, lang) => {
        setLang(lang);
        try {
            // The payment lines only (the D-123 Pay online / party / number lines follow after a blank line)
            return buildBillShareText(bill, 'retail', { copy: false }).split('\n*')[2].split('\n\n')[0].split('\n').slice(1);
        } finally {
            setLang('en');
        }
    };
    const CASES = {
        'all cash': [{ cash: 1200, online: 0, due: 0 }, ['Cash:', '₹1,200'], ['नकद:', '₹1,200']],
        'all online': [{ cash: 0, online: 1200, due: 0 }, ['Online:', '₹1,200'], ['ऑनलाइन:', '₹1,200']],
        'cash and online': [{ cash: 500, online: 500, due: 200 },
            ['Cash:', '₹500', 'Online:', '₹500', 'Total received:', '₹1,000', 'Due:', '₹200'],
            ['नकद:', '₹500', 'ऑनलाइन:', '₹500', 'कुल प्राप्त:', '₹1,000', 'बकाया:', '₹200']],
        'cash and due': [{ cash: 700, online: 0, due: 500 }, ['Cash:', '₹700', 'Due:', '₹500'], ['नकद:', '₹700', 'बकाया:', '₹500']],
        'all due': [{ cash: 0, online: 0, due: 1200 }, ['Due:', '₹1,200'], ['बकाया:', '₹1,200']],
        'advance adjusted (D-107)': [{ cash: 200, online: 0, due: 300, adjusted: 700 },
            ['Cash:', '₹200', 'From advance:', '₹700', 'Due:', '₹300'], ['नकद:', '₹200', 'एडवांस से:', '₹700', 'बकाया:', '₹300']]
    };
    test.each(Object.entries(CASES))('%s: only the non-zero lines, Total received only with both cash and online', (_, [payment, en, hi]) => {
        const bill = sale(payment);
        expect(slip(bill, 'en')).toEqual(en);
        expect(slip(bill, 'mixed')).toEqual(hi);
        expect(slip(bill, 'hi')).toEqual(hi);
        const pairs = (row) => row.flatMap((s, i) => (i % 2 ? [] : [`${s} ${row[i + 1]}`]));
        expect(text(bill, 'en')).toEqual(pairs(en));
        expect(text(bill, 'hi')).toEqual(pairs(hi));
    });

    test('a bill paid fully online always says Online, never only a total and never UPI, in every language', () => {
        const bill = sale({ cash: 0, online: 1200, due: 0 });
        for (const lang of ['en', 'mixed', 'hi']) {
            const drawn = slip(bill, lang);
            expect(drawn).toEqual([lang === 'en' ? 'Online:' : 'ऑनलाइन:', '₹1,200']);
        }
        expect(text(bill, 'en')).toEqual(['Online: ₹1,200']);
        expect(text(bill, 'hi')).toEqual(['ऑनलाइन: ₹1,200']);
        for (const lang of ['en', 'hi']) expect(text(bill, lang).join(' ')).not.toMatch(/UPI|Total|कुल/);
    });

    test('a purchase says Total paid; a reprint after a later payment prints what the bill holds now, as before', () => {
        expect(slip({ ...PURCHASE, payment: { cash: 400, online: 88, due: 500 } }, 'en').slice(-8))
            .toEqual(['Cash:', '₹400', 'Online:', '₹88', 'Total paid:', '₹488', 'Due:', '₹500']);
        const later = sale({ cash: 700, online: 0, due: 0 });
        later.payments = [{ cash: 200, online: 0 }];
        expect(slip(later, 'en')).toEqual(['Cash:', '₹700']);
    });
});

describe('the party lines of a printed bill (D-123 amended)', () => {
    test('a mobile number: the name as typed, the phone grouped 5 + 5', () => {
        expect(receiptPartyLines({ customerName: 'Ram Kisan', customerPhone: '9876543210' })).toEqual({ name: 'Ram Kisan', phone: '98765 43210', upi: '' });
        expect(groupedPhone('9876543210')).toBe('98765 43210');
        expect(groupedPhone('12345')).toBe('12345');
    });
    test('only a UPI ID: no phone, the UPI ID as stored', () => {
        expect(receiptPartyLines({ customerName: 'Ram', customerUpi: 'ram@okaxis' })).toEqual({ name: 'Ram', phone: '', upi: 'ram@okaxis' });
    });
    test('both: the phone and the UPI ID', () => {
        expect(receiptPartyLines({ customerName: 'Ram', customerPhone: '9876543210', customerUpi: 'ram@okaxis' }))
            .toEqual({ name: 'Ram', phone: '98765 43210', upi: 'ram@okaxis' });
    });
    test('none: nothing but the name; free text in customerContact is not printed', () => {
        expect(receiptPartyLines({ customerName: 'Ram' })).toEqual({ name: 'Ram', phone: '', upi: '' });
        expect(receiptPartyLines({ customerName: 'Ram', customerContact: 'call after 6' })).toEqual({ name: 'Ram', phone: '', upi: '' });
        expect(receiptPartyLines({})).toEqual({ name: '', phone: '', upi: '' });
    });
    test('an old "Name - Number" bill: the name without the number, the number once on the Phone line', () => {
        expect(receiptPartyLines({ customerName: 'Ram Kisan - 98765 43210' })).toEqual({ name: 'Ram Kisan', phone: '98765 43210', upi: '' });
        expect(receiptPartyLines({ customerName: 'Ram - +91 98765-43210', customerPhone: '9876543210' })).toEqual({ name: 'Ram', phone: '98765 43210', upi: '' });
        // a different stored number keeps the name as it was (it is how the bill tells two people apart)
        expect(receiptPartyLines({ customerName: 'Ram - 9876543210', customerPhone: '9123456780' })).toEqual({ name: 'Ram - 9876543210', phone: '91234 56780', upi: '' });
        // a name that is only a number: the Phone line alone
        expect(receiptPartyLines({ customerName: '9876543210' })).toEqual({ name: '', phone: '98765 43210', upi: '' });
    });
});