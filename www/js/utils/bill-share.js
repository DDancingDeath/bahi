// @ts-check
/**
 * @fileoverview Pure builders for reprinting / sharing a saved bill from
 * History (#136): the printer payload (bill's own date + COPY mark) and the
 * WhatsApp text in the app language. No DOM, Firestore or AppState access.
 * @module utils/bill-share
 */

import { billLabour, billLineTotal, billTotal, outstandingDue, saleLabour, readPayment, readLineItem, formatKg, formatRupees, round2, toMoney } from './money.js';
import { billDateOf } from './history-filters.js';
import { getLang, t } from '../i18n/index.js';
import { formatDay, formatTimeOfDay } from './dates.js';
import { normalizePhone } from './due-reminder.js';
import { lineItemIdentity } from './item-catalog.js';
import { billMobile, billUpi, contactFields, nameNumber, readContact } from './party-contact.js';
import { nameWithoutPhone, partyNameSpelling } from './parties.js';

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
 * @typedef {{key: string, amount: number, bold?: boolean}} PaymentLine
 */

/**
 * The payment lines under the payable on the slip, the shared picture and the WhatsApp text
 * (D-112), each only when its amount is above 0: Cash, Online (its own line whenever anything
 * was paid online, also on a bill paid fully online), Total paid / received only when both cash
 * and online are above 0, From advance (DUE-ADJUST, D-107), then Due (BILL-DUE, bold on the slip).
 * Amounts as the bill holds them (BILL-PAY), as the slip printed them before.
 * @param {Rec} bill
 * @param {boolean} isPurchase
 * @returns {PaymentLine[]}
 */
export function receiptPaymentLines(bill, isPurchase) {
    const pay = readPayment(bill);
    /** @type {PaymentLine[]} */
    const lines = [];
    if (pay.cash > 0) lines.push({ key: 'ui.history.cash', amount: pay.cash });
    if (pay.online > 0) lines.push({ key: 'ui.history.online', amount: pay.online });
    if (pay.cash > 0 && pay.online > 0) {
        lines.push({ key: isPurchase ? 'ui.print.total_paid' : 'ui.print.total_received', amount: pay.paid });
    }
    const adjusted = round2(toMoney(bill?.payment?.adjusted) || 0);
    if (adjusted > 0) lines.push({ key: 'ui.print.from_advance', amount: adjusted });
    const due = outstandingDue(bill);
    if (due > 0) lines.push({ key: 'ui.bill.due', amount: due, bold: true });
    return lines;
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
 * A 10-digit mobile number grouped 5 + 5 for reading on paper ("98765 43210"); anything else as it is.
 * @param {string} digits
 * @returns {string}
 */
export function groupedPhone(digits) {
    const s = String(digits ?? '');
    return /^\d{10}$/.test(s) ? `${s.slice(0, 5)} ${s.slice(5)}` : s;
}

/**
 * The party lines of a printed bill (D-123, amended 24 Dec): the name, the phone (grouped 5 + 5) and the
 * UPI ID, each '' when the bill has none. The phone is the stored mobile number (`customerPhone`, or an
 * old bill's `phone` / `mobile`), else the number in an old picked-contact name "Name - Number"; when the
 * phone shown is that number the name is printed without it, so it never prints twice. The UPI ID (an
 * old bill's `customerUpi`, else the first one in the note, `billUpi`; owner 24 Dec) prints on its own
 * line too, with or without a phone and whether or not the note is printed, on every bill kind (only the
 * ID, never the rest of the note), unless the note printed on the bill already has it, so it never
 * prints twice. `customerContact` (free text) is not printed.
 * @param {Rec} bill
 * @returns {{name: string, phone: string, upi: string}}
 */
export function receiptPartyLines(bill) {
    const raw = String(bill?.customerName || '').trim();
    const stored = [bill?.customerPhone, bill?.phone, bill?.mobile].map(readContact).find((c) => c.kind === 'phone');
    const inName = nameNumber(raw);
    const phone = stored?.value || inName;
    const found = billUpi(bill);
    const name = phone && inName === phone ? raw.replace(/(?:^|\s-\s*)(\+?[\d\s-]{10,})$/, '').trim() : raw;
    // The note prints only with Print in bill (receipt-drawing.js); then it already shows the ID
    const note = bill?.printComments ? String(bill?.comments || '').toLowerCase() : '';
    const upi = found && !note.includes(found.toLowerCase()) ? found : '';
    return { name, phone: groupedPhone(phone), upi };
}

/**
 * The party's WhatsApp number (country code + number) from the bill: a stored phone, else the
 * number in a picked contact's "Name - Number" (or a name that is only a number); '' when none.
 * @param {Rec} bill
 * @returns {string}
 */
export function billPhone(bill) {
    // The Phone field's number first (D-123); a UPI ID is kept apart (`customerUpi`) and never opens a chat
    const raw = [bill?.customerPhone, bill?.phone, bill?.mobile].find(v => v && !String(v).includes('@')) || '';
    const stored = normalizePhone(raw);
    if (stored) return stored;
    const name = String(bill?.customerName || '').trim();
    const m = /(?:^|\s-\s*)(\+?[\d\s-]{10,})$/.exec(name);
    return m ? normalizePhone(m[1]) : '';
}

/**
 * The payment lines under the caption's first line and at the end of the WhatsApp text (D-123), each
 * only with its data: the bill's online part (BILL-PAY) as `Pay online: ₹X` on a purchase and `Paid online: ₹X`
 * on a sale (received already), the party's name
 * (a picked contact's old "Name - Number" without the number) when there is a number, a UPI ID, an online
 * part or a due, then the phone (10 digits) and the UPI ID (an old bill's `customerUpi`, else the first one
 * in the note, owner 24 Dec), each alone on its own line, so a long-press copies exactly it.
 * @param {Rec} bill
 * @param {string} kind
 * @returns {string[]}
 */
export function paymentContactLines(bill, kind) {
    const online = readPayment(bill).online;
    const due = outstandingDue(bill);
    const phone = billMobile(bill);
    const upi = billUpi(bill);
    const name = nameWithoutPhone(partyNameSpelling(bill?.customerName));
    const nameIsContact = !!phone && name.replace(/[\s+-]/g, '').replace(/^(91|0)(?=\d{10}$)/, '') === phone;
    /** @type {string[]} */
    const lines = [];
    if (online > 0) lines.push(t(kind === 'purchase' ? 'ui.bill.pay_online' : 'ui.bill.paid_online', { amount: formatRupees(online) }));
    if (name && !nameIsContact && (phone || upi || online > 0 || due > 0)) lines.push(`${partyLabel(kind)}: ${name}`);
    if (phone) lines.push(phone);
    if (upi) lines.push(upi);
    return lines;
}

/**
 * Caption sent with the bill picture (D-120, D-123): at most five short lines in the app language, the
 * same for sale and purchase (no bill title). First "Bill #123 · ₹4,500 · Due ₹1,000": the number only
 * when the bill has one, a short (draft) / (COPY) mark, the due only when some is owed. Then the payment
 * lines (paymentContactLines): Pay online, the party's name, the phone, the UPI ID.
 * @param {Rec} bill a print payload (buildReprintPayload, or a draft with `isDraft`)
 * @param {string} [type] the bill kind (else the payload's own)
 * @returns {string}
 */
export function buildBillShareCaption(bill, type) {
    let head = t('ui.bill.bill_no');
    if (bill?.billNumber) head += ` #${bill.billNumber}`;
    if (bill?.isDraft) head += ` (${t('ui.bill.draft_short')})`;
    else if (bill?.isCopy) head += ` (${copyMark()})`;
    const parts = [head, formatRupees(billTotal(bill))];
    const due = outstandingDue(bill);
    if (due > 0) parts.push(`${t('ui.bill.due')} ${formatRupees(due)}`);
    return [parts.join(' · '), ...paymentContactLines(bill, reprintType(bill, type))].join('\n');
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

    // The lines, then labour (off a purchase, onto a retail sale: SALE-LAB) and what is payable
    const purchase = kind === 'purchase';
    const labor = purchase ? billLabour(p) : saleLabour(p);
    lines.push(`*${t('ui.bill.total')}: ${formatRupees(purchase || labor > 0 ? billLineTotal(p, purchase) : billTotal(p))}*`);
    if (labor > 0) {
        lines.push(`${t('ui.bill.labour')}: ${formatRupees(labor)}`);
        lines.push(`*${t('ui.bill.payable')}: ${formatRupees(billTotal(p))}*`);
    }
    // The slip's payment lines (D-112)
    receiptPaymentLines(p, kind === 'purchase').forEach(({ key, amount }) => lines.push(`${t(key)}: ${formatRupees(amount)}`));
    // Paid beyond the bill: kept as the party's advance (D-072)
    if (p.payment.due < 0) lines.push(t('ui.statements.advance', { amount: formatRupees(-p.payment.due) }));
    // The caption's payment lines at the end (D-123): Pay online, the party, the phone, the UPI ID
    const block = paymentContactLines(p, kind);
    if (block.length) lines.push('', ...block);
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
 * @param {number} draft.total - what the lines come to (before labour)
 * @param {number} [draft.labour] - taken off a purchase, added on a retail sale
 * @param {number} [draft.expenses] - wholesale only
 * @param {number} [draft.profit] - wholesale only
 * @param {?Array<{id: string, name?: string, hindiName?: string}>} [draft.catalogue] the item catalogue (item names in the app language)
 * @param {{cash?: number, online?: number, due?: number}} [draft.payment] the form's payment split (Pay online, D-123)
 * @param {string} [draft.contact] the Phone field as typed (D-123)
 * @param {string} [draft.comments] the note as typed (its UPI ID ends the text, owner 24 Dec)
 * @returns {string}
 */
export function buildDraftShareText({ kind, customer, date = new Date(), note, items = [], total, labour = 0, expenses = 0, profit = 0, catalogue = null, payment = undefined, contact = '', comments = note }) {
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
    if (kind !== 'wholesale' && labour > 0) {
        lines.push(`${t('ui.bill.labour')}: ${formatRupees(labour)}`);
        lines.push(`*${t('ui.bill.payable')}: ${formatRupees(kind === 'purchase' ? total - labour : total + labour)}*`);
    }
    if (kind === 'wholesale' && expenses > 0) lines.push(`${t('ui.bill.expenses')}: ${formatRupees(expenses)}`);
    if (kind === 'wholesale' && Number.isFinite(profit) && profit !== 0) lines.push(`${t('ui.bill.profit')}: ${formatRupees(profit)}`);
    // The caption's payment lines at the end (D-123)
    const block = paymentContactLines({ isDraft: true, customerName: customer, payment: payment || {}, ...contactFields(contact), comments }, kind);
    if (block.length) lines.push('', ...block);
    return lines.join('\n');
}
