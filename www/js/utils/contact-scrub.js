// @ts-check
/**
 * @fileoverview Contact-info scrubber for everything Ask sends to Gemini (D-033): shop data may be
 * sent (names, items, rates, amounts, notes), contact info never. One function for text, one for any
 * payload (tool results, the question): phone numbers in any form (+91, spaces, dashes, dots,
 * brackets, Devanagari digits, any run of 7+ digits), e-mail addresses, UPI IDs (name@bank), contact
 * links (tel:, mailto:, wa.me, …) go; fields that are contact or account data (address, phone,
 * mobile, email, contact*, whatsapp*, upi*, a bill's customerPhone / customerUpi (D-123), tokens, uids, device ids) are dropped whole.
 * Pure. Tested in __tests__/ask-ai.test.js.
 * @module utils/contact-scrub
 */

/** Field names never sent, whatever they hold. */
export const CONTACT_FIELD = /^(address\w*|addr|phone\w*|mobile\w*|mob|email\w*|e_?mail|contact\w*|whatsapp\w*|wa|upi\w*|vpa|customer(?:phone|upi|mobile|contact)\w*|gstin?|pan|aadhaar\w*|uid|userid|user_id|createdby|editedby|voidedby|recordedbyid|deviceid|device\w*|\w*token\w*|appcheck\w*|push\w*|fcm\w*|password|pin)$/i;

const DEVANAGARI = /[\u0966-\u096F]/g;
// The app's bill numbers (P20261124-085: a prefix, the date, a counter) are not phone numbers
const BILL_NO = /\b[A-Z]{1,3}\d{6,}-\d{1,5}\b/gi;
const maskBills = (/** @type {string} */ s) => s.replace(BILL_NO, m => m.replace(/\d/g, 'x'));
// Any script's digits as ASCII, so one pattern catches ९८७६५४३२१० too
const asciiDigits = (/** @type {string} */ s) => s.replace(DEVANAGARI, d => String(d.charCodeAt(0) - 0x966)).replace(/\p{Nd}/gu, d => (/[0-9]/.test(d) ? d : '0'));

const LINK = /\b(?:tel|mailto|sms|whatsapp):\S*|\bhttps?:\/\/\S*(?:wa\.me|whatsapp|tel=|phone=|mobile=|email=|contact)\S*|\bwa\.me\/\S*/gi;
const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.\p{L}{2,}/gu;
// UPI ID: handle@bank (no dot after the @), e.g. ramesh@okaxis, 98xxxx@ybl
const UPI = /[\p{L}\p{N}._-]{2,}@[\p{L}]{2,}\b/gu;
// Phones: an Indian mobile (6-9 then 9 more digits, +91 / 0 before it allowed) or any +country number,
// with spaces, dashes, dots or brackets between the digits; and any 7 or more digits in a row (landlines,
// numbers typed without a format). Dates (24-11-2026) and amounts with commas are not matched.
const PHONE = /(?:\+\s*9\s*1|\b0)?[\s().-]*\b[6-9](?:[\s().-]*\d){9}\b|\+\s*\d(?:[\s().-]*\d){7,13}|\d{7,}/g;

// Addresses (D-067): a house / flat / plot / shop number, a PIN code with "pin" or after a comma, a road
// or lane named with its word ("MG Road", "Station Rd", "गली 4"), and village / post office / district /
// tehsil / police station with the name after it. Area words that are often in shop names ("nagar",
// "bazar") are left alone.
const ADDRESS = [
    /\b(?:h\.?\s*no\.?|house\s*(?:no\.?|number)?|flat\s*(?:no\.?)?|plot\s*(?:no\.?)?|door\s*no\.?|shop\s*no\.?|khasra\s*(?:no\.?)?)\s*[:#.-]?\s*\d[\w/-]*/giu,
    /(?:मकान|फ्लैट|प्लॉट|प्लाट|दुकान|खसरा)\s*(?:नं\.?|नंबर|संख्या)?\s*[:#.-]?\s*\d[\w/-]*/gu,
    /\b(?:pin(?:\s*code)?|पिन(?:\s*कोड)?)\s*[:#-]?\s*\d{6}\b|,\s*\d{6}\b/giu,
    /[\p{L}\p{M}\d.'-]+\s+(?:road|rd\.?|marg|street|lane|gali)(?![\p{L}])/giu,
    /[\p{L}\p{M}\d.'-]+\s+(?:रोड|मार्ग|गली)(?![\p{L}\p{M}])|(?:गली|लेन)\s*(?:नं\.?|नंबर)?\s*\d+/gu,
    /\b(?:vill(?:age)?|gram|gaon|p\.o\.|post\s*office|dist(?:rict)?|tehsil|thana)\.?\s*[:-]?\s+[\p{L}\p{M}]+/giu,
    /(?:गांव|गाँव|ग्राम|पोस्ट|डाकघर|जिला|ज़िला|तहसील|थाना)\s*[:-]?\s*[\p{L}\p{M}]+/gu
];
/**
 * Text with contact info removed. A name with a number glued on ("Maahi - 8298681024") keeps the name.
 * @param {*} value
 * @returns {string}
 */
export function scrubText(value) {
    if (value === null || value === undefined) return '';
    const raw = String(value);
    // Work on a copy whose digits are ASCII, keeping the positions (each digit is one UTF-16 unit)
    const digits = maskBills(asciiDigits(raw));
    /** @type {Array<[number, number]>} */
    const cuts = [];
    for (const re of [LINK, EMAIL, UPI, PHONE, ...ADDRESS]) {
        re.lastIndex = 0;
        let m;
        while ((m = re.exec(digits)) !== null) {
            cuts.push([m.index, m.index + m[0].length]);
            if (m[0].length === 0) re.lastIndex++;
        }
    }
    if (!cuts.length) return raw;
    cuts.sort((a, b) => a[0] - b[0]);
    let out = '';
    let at = 0;
    for (const [from, to] of cuts) {
        if (to <= at) continue;
        out += raw.slice(at, Math.max(at, from));
        at = Math.max(at, to);
    }
    out += raw.slice(at);
    // Separators left dangling where a number was ("Maahi - ", "(  )")
    return out.replace(/\(\s*\)/g, ' ').replace(/[\s,;:/|-]+$/g, '').replace(/^[\s,;:/|-]+/g, '').replace(/\s{2,}/g, ' ').trim();
}

/** Fields that are ids, bill numbers or dates (their digits are not phone numbers). */
const SAFE_FIELD = /^(id|billId|billNumber|billNo|no|causeId|causeIds|expenseId|itemId|date|from|to|first|last|time|period|periodA|periodB|month|day|preset)$/;

/**
 * A copy of any JSON-like payload with contact fields dropped and every string scrubbed.
 * @param {*} value
 * @param {number} [depth]
 * @returns {*}
 */
export function scrubPayload(value, depth = 0) {
    if (depth > 12) return null;
    if (typeof value === 'string') return scrubText(value);
    if (Array.isArray(value)) return value.map(v => scrubPayload(v, depth + 1));
    if (value && typeof value === 'object') {
        /** @type {Rec} */
        const out = {};
        for (const [k, v] of Object.entries(value)) {
            if (CONTACT_FIELD.test(k)) continue;
            // An id-like field keeps its letters and digits only when it holds no contact info (a phone typed as a bill number is not an id)
            out[k] = SAFE_FIELD.test(k) && (typeof v === 'string' || Array.isArray(v)) ? safeId(v) : scrubPayload(v, depth + 1);
        }
        return out;
    }
    return value;
}

/** An id-like value: kept, but only letters, digits and - _ / : . (never an e-mail or a link). */
/** @type {(v: *) => *} */
const safeId = (v) => (Array.isArray(v) ? v.map(safeId) : hasContact(v) ? scrubText(v) : String(v).replace(/[^\p{L}\p{N}_\-/:.~]/gu, '').slice(0, 80));

/**
 * Does a text still hold something that looks like contact info? (Tests and the output check.)
 * @param {*} value
 * @returns {boolean}
 */
export function hasContact(value) {
    const digits = maskBills(asciiDigits(String(value ?? '')));
    return [LINK, EMAIL, UPI, PHONE, ...ADDRESS].some(re => { re.lastIndex = 0; return re.test(digits); });
}
