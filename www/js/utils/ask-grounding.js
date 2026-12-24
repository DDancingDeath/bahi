// @ts-check
/**
 * @fileoverview Typed evidence for Gemini's answers in Ask (D-067). The model never sees a shop figure
 * as a number it could copy or change: every trusted number a tool computed (sales, kg, a count, a %),
 * every date, period, bill number and record id goes out as a reference ("{F3}", "{D1}", "{P2}", "{R4}")
 * that this run registered with its value, unit, metric, entity and period. The model writes the
 * references; the app renders them (₹ / kg / % / dates in the app's own format), so the figure on
 * screen and in the spoken summary is always the tool's own, with its sign and unit. A sentence with
 * any number of its own (digits in any script, a number word with a scale, unit or ₹ / %), an unknown
 * reference, contact info or a claim of having changed data is dropped. Names, notes and the owner
 * guide's text never ground a figure (they are text, not references). Pure.
 * @module utils/ask-grounding
 */

import { formatKg, formatRupees } from './money.js';
import { formatDay } from './dates.js';
import { scrubText, hasContact } from './contact-scrub.js';

/** @typedef {'inr'|'kg'|'pct'|'count'|'days'|'number'} Unit */
/** @typedef {{kind: 'F', value: number, unit: Unit, metric: string, entity: string, period: string, family?: string}|{kind: 'D', value: string}|{kind: 'P', value: string}|{kind: 'R', value: string, label: string}} Ref */

const MONEY = /^(sales|retailSales|wholesaleSales|purchases|businessExpenses|grossProfit|labourCollected|profit|moneyIn|moneyOut|net|total|totalInPeriod|amount|due|dueNow|cash|online|overdueTotal|opening|cashIn|cashOut|expected|counted|difference|effect|after|rate|avgRate|a|b|toReceive|toPay|theyOwe|weOwe)$/;
const KG = /^(kg|kgSold|kgBought|quantity|stockKgNow)$/;
const PCT = /^(changePct|profitPer100Sales|pct)$/;
const COUNT = /^(bills|salesBills|purchaseBills|count|parties|overdueBills|billsInPeriod|itemsInStock|found|more|.+More|.+Parties|.+Bills)$/;
const DAYS = /^(oldestDays|days)$/;
const DATE_KEY = /^(date|from|to|billsOnPhoneFrom|first|last)$/;
const PERIOD_KEY = /^(period|periodA|periodB)$/;
const ID_KEY = /^(id|billId|expenseId|causeId|causeIds|itemId)$/;
const ENTITY_KEY = /^(item|itemHi|party|name|figure|kind|type)$/;
/** Free text a tool result must never carry to the model (D-067: outbound records without notes). */
const DROP_KEY = /^(note|notes|remarks|remark|comment|comments|description)$/i;

/** @returns {{refs: Map<string, Ref>, byId: Map<string, string>, n: number}} */
export function newEvidence() {
    return { refs: new Map(), byId: new Map(), n: 0 };
}

/**
 * @param {ReturnType<typeof newEvidence>} ev
 * @param {Ref} ref
 * @returns {string} the token
 */
function add(ev, ref) {
    const dedupe = ref.kind === 'R' ? `R:${ref.value}` : '';
    if (dedupe && ev.byId.has(dedupe)) return /** @type {string} */ (ev.byId.get(dedupe));
    ev.n += 1;
    const token = `{${ref.kind}${ev.n}}`;
    ev.refs.set(token, ref);
    if (dedupe) ev.byId.set(dedupe, token);
    return token;
}

/** @param {string} key @returns {Unit} */
function unitOf(key) {
    if (MONEY.test(key)) return 'inr';
    if (KG.test(key)) return 'kg';
    if (PCT.test(key)) return 'pct';
    if (DAYS.test(key)) return 'days';
    if (COUNT.test(key)) return 'count';
    return 'number';
}

/**
 * A tool result as the model gets it: numbers, dates, periods, ids and bill numbers as references,
 * free-text fields left out, every other string scrubbed of contact info.
 * @param {*} value
 * @param {ReturnType<typeof newEvidence>} ev
 * @param {{key?: string, entity?: string, period?: string, depth?: number, counts?: string}} [at] counts: what a bare
 *   `count` beside it counts (its list: bills, expenses, items)
 * @returns {*}
 */
export function toEvidence(value, ev, at = {}) {
    const { key = '', depth = 0 } = at;
    if (depth > 12) return null;
    if (typeof value === 'number') {
        if (!Number.isFinite(value)) return null;
        return add(ev, { kind: 'F', value, unit: unitOf(key), metric: key, entity: at.entity || '', period: at.period || '', family: familyOf(key, at.counts) });
    }
    if (typeof value === 'string') {
        if (ID_KEY.test(key)) return add(ev, { kind: 'R', value, label: '' });
        if (key === 'billNumber') return value ? add(ev, { kind: 'R', value: `bill:${value}`, label: value }) : '';
        if (DATE_KEY.test(key) && /^\d{4}-\d{2}-\d{2}$/.test(value)) return add(ev, { kind: 'D', value });
        if (PERIOD_KEY.test(key)) return add(ev, { kind: 'P', value });
        return scrubText(value).slice(0, 300);
    }
    if (Array.isArray(value)) return value.map(v => toEvidence(v, ev, { ...at, depth: depth + 1 }));
    if (value && typeof value === 'object') {
        const entityKey = Object.keys(value).find(k => ENTITY_KEY.test(k) && typeof value[k] === 'string');
        const entity = entityKey ? scrubText(value[entityKey]) : at.entity;
        const period = typeof value.period === 'string' ? value.period : at.period;
        // A bare "count" counts the list beside it: the bills tool's bills, the expenses tool's entries, topItems' items
        const counts = Array.isArray(value.bills) ? 'bills' : Array.isArray(value.expenses) ? 'entries' : Array.isArray(value.items) ? 'items' : '';
        /** @type {Rec} */
        const out = {};
        for (const [k, v] of Object.entries(value)) {
            if (DROP_KEY.test(k) || v === undefined) continue;
            out[k] = toEvidence(v, ev, { key: k, entity, period, depth: depth + 1, counts });
        }
        return out;
    }
    return value;
}

/**
 * The real id behind a reference the model passed back as an argument (tryCombination's causeIds).
 * @param {ReturnType<typeof newEvidence>} ev
 * @param {*} token
 * @returns {?string}
 */
export function idOf(ev, token) {
    const ref = ev.refs.get(String(token));
    return ref && ref.kind === 'R' && !ref.label ? ref.value : null;
}

const TOKEN = /\{([FDPR])(\d+)\}/g;
const TOKEN_COUNTED = /\{([FDPR])(\d+)\}(\s+(?:bills?|parties|party|days?|items?|entries|entry|बिल|पार्टियाँ|पार्टी|दिन|माल|खर्चे)(?![\p{L}\p{M}]))?/gu;
// Numbers the model wrote itself: digits in any script, ₹ / %, or a number word with a scale or unit
const DIGIT = /[\p{Nd}₹%]/u;
const SCALE = /(^|[^\p{L}])(hundred|thousand|lakh|lakhs|lac|lacs|crore|crores|million|billion|percent|per\s*cent|सौ|हज़ार|हजार|लाख|करोड़|करोड|प्रतिशत|फ़ीसदी|फीसदी|सैकड़ा)(?=[^\p{L}\p{M}]|$)/iu;
const NUM_WORD = /(^|[^\p{L}])(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|half|dozen|ek|do|teen|char|paanch|das|bees|pachas|sau|एक|दो|तीन|चार|पांच|पाँच|छह|सात|आठ|नौ|दस|बीस|पचास|आधा|डेढ़|ढाई)(?=[^\p{L}\p{M}]|$)/iu;
const UNIT_WORD = /(^|[^\p{L}])(rupees?|rs|inr|kg|kgs|kilo|kilos|quintal|tonnes?|रुपये|रुपए|रुपया|\u0915\u093f\u0932\u094b|क्विंटल|टन)(?=[^\p{L}\p{M}]|$)/iu;
// A number word counting something ("five bills", "दो दिन"): the count is the app's to write
const COUNT_WORD = /(^|[^\p{L}])(bills?|parties|party|days?|items?|kinds?|बिल|दिन|पार्टी|पार्टियाँ|किस्में)(?=[^\p{L}\p{M}]|$)/iu;
const CHANGED = /\b(i|we)\s+(have\s+|'ve\s+)?(updated|changed|deleted|removed|saved|recorded|edited|cancelled|canceled|sent|added|created|paid|marked)\b|(मैंने|हमने)\s.*(बदल|मिटा|हटा|सेव|जोड़|भेज|रद्द|दर्ज|लिख)|\b(maine|humne)\b.*\b(badal|update|delete|save|jod|bhej|radd|darj|likh)/i;

/** Words a sentence uses for a metric; a figure without one gets its label in brackets. */
const METRIC_WORDS = {
    sales: /sale|sold|bikri|bech|बिक्री|बेच|बिक/i,
    purchases: /purchas|bought|kharid|ख़रीद|खरीद/i,
    profit: /profit|munaf|labh|मुनाफ़|मुनाफ|लाभ/i,
    grossProfit: /profit|munaf|मुनाफ़|मुनाफ|लाभ/i,
    businessExpenses: /expens|spent|kharch|खर्च|ख़र्च/i,
    due: /due|owe|baaki|baki|udhaar|udhar|बाकी|बाक़ी|बकाया|उधार/i,
    dueNow: /due|owe|baaki|baki|udhaar|udhar|बाकी|बाक़ी|बकाया|उधार/i,
    total: null,
    net: /net|bacha|बचत|शुद्ध/i,
    moneyIn: /in\b|aaya|आया|आए|आवक/i,
    moneyOut: /out\b|gaya|गया|गए|जावक/i
};

/**
 * What a count or days figure counts, from its field name (the app writes the word, never the model):
 * '' for a figure that is not a count, or a count the app has no word for (it can't be shown).
 * @param {string} metric
 * @param {string} [counts] the list beside a bare `count`
 */
function familyOf(metric, counts = '') {
    if (/^(oldestDays|days)$/.test(metric)) return 'days';
    if (/^(bills|.+Bills|billsInPeriod)$/.test(metric)) return 'bills';
    if (/^(parties|.+Parties)$/.test(metric)) return 'parties';
    if (metric === 'itemsInStock') return 'items';
    if (metric === 'count') return counts;
    return '';
}

/**
 * One reference as the app shows it, with its unit: ₹, kg, %, and for counts "N bills", "N parties", "N days".
 * @param {Ref} ref
 * @param {{lang?: string, units?: Object<string, (n: number) => string>}} opts
 */
function renderRef(ref, { lang = 'en', units = {} }) {
    if (ref.kind === 'D') return formatDay(ref.value, { lang });
    if (ref.kind === 'P') {
        const m = /^(\d{4}-\d{2}-\d{2}) to (\d{4}-\d{2}-\d{2})$/.exec(ref.value);
        return m ? `${formatDay(m[1], { lang })} – ${formatDay(m[2], { lang })}` : ref.value;
    }
    if (ref.kind === 'R') return ref.label || '';
    const v = ref.value;
    if (ref.unit === 'inr') return formatRupees(v);
    if (ref.unit === 'kg') return `${formatKg(v)} kg`;
    if (ref.unit === 'pct') return `${Math.round(v * 10) / 10}%`;
    const n = Math.round(v * 100) / 100;
    const unit = ref.family ? units[ref.family] : null;
    return unit ? unit(n) : String(n);
}

/**
 * Checks one sentence the model wrote and renders its references, or null when it must go.
 * @param {string} sentence
 * @param {ReturnType<typeof newEvidence>} ev
 * @param {{lang?: string, labels?: Rec, units?: Object<string, (n: number) => string>}} [opts] labels: metric → its name
 *   in the app language; units: 'bills' | 'parties' | 'days' → the counted words
 * @returns {?string}
 */
export function checkSentence(sentence, ev, opts = {}) {
    const s = String(sentence || '');
    const tokens = [...s.matchAll(TOKEN)].map(m => m[0]);
    if (tokens.some(t => !ev.refs.has(t))) return null;
    // A reference to a record id is for arguments only: shown, it would mean nothing
    if (tokens.some(t => { const r = ev.refs.get(t); return r?.kind === 'R' && !r.label; })) return null;
    const bare = s.replace(TOKEN, ' ');
    // Units and scales are the app's to write (with the reference), never the model's: "{F1} kg" where {F1} is a bill count goes
    if (DIGIT.test(bare) || SCALE.test(bare) || UNIT_WORD.test(bare) || (NUM_WORD.test(bare) && COUNT_WORD.test(bare))) return null;
    if (CHANGED.test(bare) || hasContact(bare)) return null;
    // A count or plain number the app has no word for can't be shown: the model would be the one saying what it counts
    if (tokens.some(t => { const r = ev.refs.get(t); return r?.kind === 'F' && (r.unit === 'count' || r.unit === 'number' || r.unit === 'days') && !(r.family && opts.units?.[r.family]); })) return null;
    const clean = scrubText(s);
    let wrongWord = false;
    // A count's own word right after it ("{F2} bills") is the app's: written once, with the figure; after any other figure the sentence goes
    const out = clean.replace(TOKEN_COUNTED, (whole, kind, n, word = '') => {
        const ref = /** @type {Ref} */ (ev.refs.get(`{${kind}${n}}`));
        const counted = ref.kind === 'F' && !!ref.family && !!opts.units?.[ref.family];
        if (word && !counted) wrongWord = true;
        const shown = renderRef(ref, opts);
        if (ref.kind !== 'F' || ref.unit !== 'inr') return shown;
        const words = /** @type {Rec} */ (METRIC_WORDS)[ref.metric];
        const label = opts.labels?.[ref.metric];
        // "Sales were {F5}" where {F5} is profit: the figure says what it is
        return words && label && !words.test(bare) ? `${shown} (${label})` : shown;
    });
    return wrongWord ? null : out;
}

const plain = (/** @type {*} */ s) => String(s)
    .replace(/!\[[^\]]*]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)]\([^)]*\)/g, '$1')
    .replace(/\b(?:https?:\/\/|www\.)\S+/gi, '')
    .replace(/[*_`>]+/g, '')
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
const sentencesOf = (/** @type {string} */ s) => plain(s).split(/(?<=[.!?।])\s+/).filter(Boolean);

/**
 * A text the model wrote, sentence by sentence: the ones that pass, rendered; and how many were dropped.
 * @param {*} text
 * @param {ReturnType<typeof newEvidence>} ev
 * @param {{lang?: string, labels?: Rec, units?: Object<string, (n: number) => string>, max?: number}} [opts]
 * @returns {{text: string, dropped: number, sentences: string[]}}
 */
export function checkText(text, ev, opts = {}) {
    let dropped = 0;
    const kept = [];
    for (const s of sentencesOf(String(text || ''))) {
        const out = checkSentence(s, ev, opts);
        if (out === null || !out.trim()) dropped++;
        else kept.push(out.trim());
        if (opts.max && kept.length >= opts.max) break;
    }
    return { text: kept.join(' '), dropped, sentences: kept };
}
