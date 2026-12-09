// @ts-check
/**
 * @fileoverview Pure builders for reprinting / sharing a saved bill from
 * History (#136): the printer payload (bill's own date + COPY mark) and the
 * WhatsApp text in the app language. No DOM, Firestore or AppState access.
 * @module utils/bill-share
 */

import { billLabour, billLineTotal, billTotal, outstandingDue, readPayment, readLineItem, formatKg, formatRupees } from './money.js';
import { billDateOf } from './history-filters.js';
import { getLang, t } from '../i18n/index.js';
import { formatDay, formatTimeOfDay } from './dates.js';
import { normalizePhone } from './due-reminder.js';
import { lineItemIdentity } from './item-catalog.js';

/**
 * "COPY" mark on a reprinted slip / shared text, in the app language (or `lang`).
 * @param {'en'|'hi'} [lang]
 * @returns {string}
 */
export const copyMark = (lang) => t('ui.bill.copy_mark', undefined, lang);

const pad2 = (/** @type {number} */ n) => String(n).padStart(2, '0');

/**
 * "DD/MM/YYYY hh:mm am" in device local time (IST), the receipt format.
 * @param {Date} date
 * @returns {string}
 */
export function formatReceiptDateTime(date) {
    const h = date.getHours();
    const h12 = h % 12 || 12;
    return `${pad2(date.getDate())}/${pad2(date.getMonth() + 1)}/${date.getFullYear()} ` +
        `${pad2(h12)}:${pad2(date.getMinutes())} ${h >= 12 ? 'pm' : 'am'}`;
}

/**
 * Date/time printed on the slip: the bill's own date, `now` only when the
 * bill has no usable date (e.g. a test print).
 * @param {Rec} billData
 * @param {Date} [now=new Date()]
 * @returns {string}
 */
export function receiptDateTime(billData, now = new Date()) {
    return formatReceiptDateTime(billDateOf(billData) || now);
}

/**
 * Amount payable on the printed slip: BILL-TOTAL (a present 0 counts; #80).
 * @param {Rec} billData
 * @returns {number}
 */
export function receiptPayable(billData) {
    return billTotal(billData);
}

/**
 * Text of the bill QR on the slip (#107): bill number, date/time and the
 * payable in whole rupees as printed; '' without a bill number.
 * @param {Rec} billData
 * @returns {string}
 */
export function billQrText(billData) {
    if (!billData?.billNumber) return '';
    return `${billData.billNumber} | ${receiptDateTime(billData)} | ${formatRupees(receiptPayable(billData))}`;
}

/**
 * History bill type of a stored record.
 * @param {Rec} bill
 * @param {string} [type] - explicit type from the caller (wins)
 * @returns {'purchase'|'retail'|'wholesale'}
 */
export function reprintType(bill, type) {
    const t = type || bill?.type;
    if (t === 'retail' || t === 'wholesale' || t === 'purchase') return t;
    return bill?.isPurchase === false ? 'retail' : 'purchase';
}

/**
 * Printer payload for reprinting a saved bill. Never mutates `bill`.
 * @param {Rec} bill
 * @param {string} [type]
 * @returns {Rec}
 */
export function buildReprintPayload(bill, type) {
    const kind = reprintType(bill, type);
    const pay = readPayment(bill);
    const due = outstandingDue(bill);
    const items = (bill?.items || []).map((/** @type {BillLine} */ item) => {
        const line = readLineItem(item);
        return { ...item, name: line.name, qty: line.qty, rate: line.rate, total: line.total };
    });
    const payload = {
        ...bill,
        items,
        type: kind,
        isPurchase: kind === 'purchase',
        isCopy: true,
        payment: { ...(bill?.payment || {}), cash: pay.cash, online: pay.online, due }
    };
    if (kind === 'wholesale') {
        const total = billTotal(bill);
        Object.assign(payload, { total, saleTotal: total, grandTotal: total, amountPayable: total });
    }
    return payload;
}

/** @type {Object<string, string>} */
const TITLES = {
    purchase: 'ui.bill.title_purchase',
    retail: 'ui.bill.title_retail',
    wholesale: 'ui.bill.title_wholesale'
};


/** The party's word on shared text (U-27): its own key per bill kind; both read Customer since v730. */
const partyLabel = (/** @type {string} */ kind) => t(kind === 'purchase' ? 'ui.bill.supplier' : 'ui.bill.customer');

/**
 * Date and time on shared text in the app's date style: "25 Nov 2026, 12:14 am".
 * @param {*} date
 * @returns {string}
 */
export function shareDateTime(date) {
    const lang = getLang();
    const day = formatDay(date, { lang });
    return day ? `${day}, ${formatTimeOfDay(date, { lang })}` : '';
}

/**
 * Item name on shared text in the app language, found by itemId in the catalogue (else the stored
 * English or Hindi name); the line's own name when no item matches (2026-12-04).
 * @param {Rec} line
 * @param {?Array<{id: string, name?: string, hindiName?: string}>|undefined} catalogue
 * @returns {string}
 */
const shareName = (line, catalogue) => (catalogue ? lineItemIdentity(line, catalogue, getLang() === 'hi').label : String(line?.name || ''));

/** One bill line on shared text: "  ₹55.00 × 20 kg = ₹1,100" (rate with paise, whole-rupee amount, MONEY-TEXT). */
const shareLine = (/** @type {{rate: number, qty: number, total: number}} */ item) =>
    `  ${formatRupees(item.rate, 'ratePaise')} × ${formatKg(item.qty)} kg = ${formatRupees(item.total)}`;

/**
 * The party's WhatsApp number (country code + number) from the bill: a stored phone, else the
 * number in a picked contact's "Name - Number" (or a name that is only a number); '' when none.
 * @param {Rec} bill
 * @returns {string}
 */
export function billPhone(bill) {
    const stored = normalizePhone(bill?.customerPhone || bill?.phone || bill?.mobile || '');
    if (stored) return stored;
    const name = String(bill?.customerName || '').trim();
    const m = /(?:^|\s-\s*)(\+?[\d\s-]{10,})$/.exec(name);
    return m ? normalizePhone(m[1]) : '';
}

/**
 * Short caption sent with the bill picture, in the app language: title (COPY / DRAFT mark),
 * bill number, total and the due when there is one.
 * @param {Rec} bill a print payload (buildReprintPayload, or a draft with `isDraft`)
 * @param {string} [type]
 * @returns {string}
 */
export function buildBillShareCaption(bill, type) {
    const kind = reprintType(bill, type);
    const mark = bill?.isDraft ? ` (${t('ui.bill.draft_mark')})` : bill?.isCopy ? ` (${copyMark()})` : '';
    const lines = [`*${t(TITLES[kind])}*${mark}`];
    if (bill?.billNumber) lines.push(`${t('ui.bill.bill_no')}: #${bill.billNumber}`);
    lines.push(`${t('ui.bill.total')}: ${formatRupees(billTotal(bill))}`);
    const due = outstandingDue(bill);
    if (due > 0) lines.push(`${t('ui.bill.due')}: ${formatRupees(due)}`);
    return lines.join('\n');
}

/**
 * WhatsApp text for a saved bill, in the app language, dated with the bill's own date.
 * Internal figures (expenses, profit, who created it) are never included.
 * @param {Rec} bill
 * @param {string} [type]
 * @param {{copy?: boolean, catalogue?: ?Array<{id: string, name?: string, hindiName?: string}>}} [opts] catalogue: the item catalogue (item names in the app language)
 * @returns {string}
 */
export function buildBillShareText(bill, type, { copy = true, catalogue = null } = {}) {
    const p = buildReprintPayload(bill, type);
    const kind = p.type;
    const date = billDateOf(bill);
    const lines = [`*${t(TITLES[kind])}*${copy ? ` (${copyMark()})` : ''}`, ''];
    if (p.billNumber) lines.push(`${t('ui.bill.bill_no')}: #${p.billNumber}`);
    if (date) lines.push(`${t('ui.bill.date')}: ${shareDateTime(date)}`);
    if (p.customerName) lines.push(`${partyLabel(kind)}: ${p.customerName}`);
    if (p.printComments && String(p.comments || '').trim()) lines.push(`${t('ui.bill.note')}: ${String(p.comments).trim()}`);
    lines.push('', `*${t('ui.bill.items')}:*`);
    p.items.forEach((/** @type {{name: string, rate: number, qty: number, total: number}} */ item) => {
        lines.push(shareName(item, catalogue));
        lines.push(shareLine(item));
    });
    lines.push('');

    if (kind === 'purchase') {
        const subtotal = billLineTotal(p, true);
        const labor = billLabour(p);
        const payable = billTotal(p);
        lines.push(`*${t('ui.bill.total')}: ${formatRupees(subtotal)}*`);
        if (labor > 0) {
            lines.push(`${t('ui.bill.labour')}: ${formatRupees(labor)}`);
            lines.push(`*${t('ui.bill.payable')}: ${formatRupees(payable)}*`);
        }
    } else {
        lines.push(`*${t('ui.bill.total')}: ${formatRupees(billTotal(p))}*`);
    }
    const paid = p.payment.cash + p.payment.online;
    if (paid > 0) lines.push(`${t(kind === 'purchase' ? 'ui.bill.paid' : 'ui.bill.received')}: ${formatRupees(paid)}`);
    if (p.payment.due > 0) lines.push(`${t('ui.bill.due')}: ${formatRupees(p.payment.due)}`);
    // Paid beyond the bill: kept as the party's advance (D-053)
    else if (p.payment.due < 0) lines.push(t('ui.statements.advance', { amount: formatRupees(-p.payment.due) }));
    return lines.join('\n');
}


/**
 * WhatsApp text for a bill still being entered (Billing / Sales "Share" before saving), in the app language.
 * @param {Object} draft
 * @param {'purchase'|'retail'|'wholesale'} draft.kind
 * @param {string} [draft.customer]
 * @param {Date} [draft.date]
 * @param {string} [draft.note]
 * @param {Array<{name: string, rate: number, qty: number, total: number}>} draft.items
 * @param {number} draft.total
 * @param {number} [draft.labour] - purchase only
 * @param {number} [draft.expenses] - wholesale only
 * @param {number} [draft.profit] - wholesale only
 * @param {?Array<{id: string, name?: string, hindiName?: string}>} [draft.catalogue] the item catalogue (item names in the app language)
 * @returns {string}
 */
export function buildDraftShareText({ kind, customer, date = new Date(), note, items = [], total, labour = 0, expenses = 0, profit = 0, catalogue = null }) {
    // Not saved yet: says so, so nobody takes it for a recorded bill (S-10)
    const lines = [`*${t(TITLES[kind] || TITLES.retail)}* (${t('ui.bill.draft_mark')})`, ''];
    lines.push(`${partyLabel(kind)}: ${customer || partyLabel(kind)}`);
    lines.push(`${t('ui.bill.date')}: ${shareDateTime(date)}`);
    if (note) lines.push(`${t('ui.bill.note')}: ${note}`);
    lines.push('', `*${t('ui.bill.items')}:*`);
    items.forEach(item => {
        lines.push(shareName(item, catalogue));
        lines.push(shareLine(item));
    });
    lines.push('', `*${t('ui.bill.total')}: ${formatRupees(total)}*`);
    if (kind === 'purchase' && labour > 0) {
        lines.push(`${t('ui.bill.labour')}: ${formatRupees(labour)}`);
        lines.push(`*${t('ui.bill.payable')}: ${formatRupees(total - labour)}*`);
    }
    if (kind === 'wholesale' && expenses > 0) lines.push(`${t('ui.bill.expenses')}: ${formatRupees(expenses)}`);
    if (kind === 'wholesale' && Number.isFinite(profit) && profit !== 0) lines.push(`${t('ui.bill.profit')}: ${formatRupees(profit)}`);
    return lines.join('\n');
}
