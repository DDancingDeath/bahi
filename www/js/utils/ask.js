// @ts-check
/**
 * @fileoverview Ask's own answers (#88, D-067): the app's cards for typed questions Gemini picked
 * with a tool (utils/ask-tools.js): today's sales, purchases or expenses (ASK-1), a party's due (ASK-2),
 * the total dues (ASK-3), an item's stock (ASK-4), item reports (ASK-5, ASK-6) and why a closed cash
 * day is short or over (ASK-8), from the data already on the phone and the same functions the home
 * pages use (Today: todaySummary; Outstanding: dueRows + buildAging; Stock: stockRows). There is no
 * word parser any more: the question's words are Gemini's to read. Pure: no DOM, no AppState, no
 * Firestore. Specs: docs/calculations.md ASK-1..ASK-8.
 * @module utils/ask
 */

import { todaySummary } from './calc/today.js';
import { stockRows } from './calc/stock.js';
import { buildAging, dueRows } from './aging.js';
import { partyNameKey } from './parties.js';
import { devanagariToLatin, latinToDevanagari, suggestEnglishName, suggestHindiName } from './item-name-autofill.js';
import { itemReport, kgOnlyReport, matchKinds, reportBillTypes, reportKinds, reportParties, reportPeriod, startsKindName, validateSpec } from './ask-report.js';
import { investigateCashGap } from './cash-gap.js';
import { sessionForDate } from './cash-session.js';
import { addLocalDays, toLocalISODate } from './dates.js';

/** Answer → its spec ID in docs/calculations.md. */
export const ASK_SPEC = Object.freeze({
    sales_today: 'ASK-1',
    purchases_today: 'ASK-1',
    expenses_today: 'ASK-1',
    party_due: 'ASK-2',
    total_due: 'ASK-3',
    item_stock: 'ASK-4',
    item_report: 'ASK-5',
    cash_gap: 'ASK-8'
});

/** Members see "Available" above this many kg, as on the Stock page. */
export const MEMBER_STOCK_LIMIT_KG = 100;
/** Most names offered when a question matches several parties or items. */
export const ASK_MATCH_LIMIT = 5;
/** @typedef {{key: string, name: string, hindiName: string}} Kind */

/** Most "not counted" kinds an item report offers to pick from by hand (every counted kind has a chip). */
export const REPORT_POOL_LIMIT = 12;
/** The cash days ASK-8 checks: today, yesterday and the day before. */
export const CASH_GAP_DAYS = 3;
const DEVANAGARI = /[\u0900-\u097F]/;
/**
 * The spellings a name may be typed in: as written, and Latin ↔ Devanagari word by word.
 * @param {*} text
 * @returns {string[]}
 */
function spellings(text) {
    const key = partyNameKey(text);
    if (!key) return [];
    const parts = key.split(' ');
    const other = DEVANAGARI.test(key) ? parts.map(devanagariToLatin).join(' ') : parts.map(latinToDevanagari).join(' ');
    return [...new Set([key, partyNameKey(other)].filter(Boolean))];
}

/**
 * Entries whose names match the typed subject: exact spellings first, else
 * names with a word starting with it (at least 2 letters).
 * @template T
 * @param {T[]} list
 * @param {(entry: T) => string[]} namesOf normalised names of an entry
 * @param {string[]} typed normalised spellings of the subject
 * @returns {T[]}
 */
function matchNames(list, namesOf, typed) {
    if (!typed.length) return [];
    const exact = list.filter(e => namesOf(e).some(n => typed.includes(n)));
    if (exact.length) return exact;
    return list.filter(e => namesOf(e).some(n => typed.some(q => q.length >= 2 && (n.startsWith(q) || n.split(' ').some(w => w.startsWith(q))))));
}

/**
 * Catalogue items (not archived) and "Unmatched" stock rows whose English or Hindi name matches
 * the typed one, also through the item-name table (#134: "chawal" = चावल = Rice).
 * @param {?Array<Rec>|undefined} items
 * @param {?Array<Rec>|undefined} rows stockRows()
 * @param {string} text
 * @returns {Array<{itemId: *, name: string, hindiName: string}>}
 */
function matchItems(items, rows, text) {
    const entries = [
        ...(items || []).filter(i => i && !i.archived).map(i => ({ itemId: i.id, name: i.name, hindiName: i.hindiName || '' })),
        ...(rows || []).filter(r => r.isOrphan).map(r => ({ itemId: r.itemId, name: r.name, hindiName: '' }))
    ];
    const namesOf = (/** @type {{name: string, hindiName: string}} */ e) => [e.name, e.hindiName, suggestHindiName(e.name), suggestEnglishName(e.hindiName)]
        .map(partyNameKey).filter(Boolean);
    const subject = partyNameKey(text);
    const typed = [...new Set([subject, partyNameKey(suggestHindiName(subject)), partyNameKey(suggestEnglishName(subject))].filter(Boolean))];
    return matchNames(entries, namesOf, typed);
}

/**
 * The cash day an ASK-8 card checks (YYYY-MM-DD, local): today, yesterday or the day before; null
 * for any other day (Cash has those).
 * @param {{date?: string}} q
 * @param {Date} [today]
 * @returns {?string}
 */
export function cashGapDate(q, today = new Date()) {
    const want = String(q?.date || '');
    for (let n = 0; n < CASH_GAP_DAYS; n++) {
        const day = addLocalDays(today, -n);
        if (day && toLocalISODate(day) === want) return want;
    }
    return null;
}

/**
 * The app's card for a typed question. `role` decides what the role may see, as on the pages:
 * wholesale dues only with Wholesale (`wholesale`), members see "Available" above 100 kg on Stock.
 * @param {{intent: string, subject?: string, range?: string, billType?: string, groupBy?: string, keys?: string[], date?: string}} q
 *   the tool's typed question (utils/ask-tools.js); keys: kinds picked by hand; date: the cash day (ASK-8)
 * @param {Object} src
 * @param {{purchases?: Rec[], retailSales?: Rec[], wholesaleSales?: Rec[]}} [src.bills]
 * @param {Rec[]} [src.expenses]
 * @param {Object<string, {quantity: number, rate: number}>} [src.stock]
 * @param {Array<{id: string, name: string, hindiName?: string}>} [src.items] catalogue
 * @param {Rec} [src.settings]
 * @param {Rec[]} [src.sessions] cash sessions on the phone (ASK-8)
 * @param {{purchase?: Rec[], retail?: Rec[], wholesale?: Rec[]}} [src.voided] cancelled bills on the phone (ASK-8)
 * @param {{role?: string, wholesale?: boolean, reports?: boolean, stockReady?: boolean, today?: Date, covered?: boolean, limitFrom?: number, cfg?: Rec}} [opts]
 *   reports: the role may open Statements (a manager's item reports, in kg only); covered: false when the bills an
 *   item report needs are not all on the phone; limitFrom: the oldest bill time a manager's report may need; cfg: insightsSettings()
 * @returns {Rec} answer; `intent` and `spec` always set, `page` = where the figure lives
 */
export function answerQuestion(q, src = {}, { role = 'staff', wholesale = false, reports = false, stockReady = true, today = new Date(), covered = true, limitFrom = 0, cfg = undefined } = {}) {
    const intent = q?.intent || 'unknown';
    const spec = /** @type {Rec} */ (ASK_SPEC)[intent] || null;
    const bills = src.bills || {};

    if (intent === 'cash_gap') {
        // Owner only (#558 decision, 4 Dec 2026): it shows the drawer and who was paid what
        if (role !== 'owner') return { intent, spec, page: null, notAllowed: true };
        const date = cashGapDate(q, today);
        if (!date) return { intent, spec, page: 'cash', otherDay: true };
        const gap = investigateCashGap({
            date,
            session: sessionForDate(src.sessions || [], date),
            bills: { purchase: bills.purchases || [], retail: bills.retailSales || [], wholesale: bills.wholesaleSales || [] },
            voided: src.voided || {},
            expenses: src.expenses || [],
            thresholds: src.settings?.checkThresholds || {},
            catalogue: src.items || []
        });
        return { intent, spec, page: 'cash', ...gap };
    }

    if (intent === 'sales_today' || intent === 'purchases_today' || intent === 'expenses_today') {
        const s = todaySummary({
            bills: { purchase: bills.purchases || [], wholesale: bills.wholesaleSales || [], retail: bills.retailSales || [] },
            expenses: src.expenses || [],
            settings: src.settings || {},
            today
        });
        const pick = intent === 'sales_today' ? [s.sales, s.saleCount]
            : intent === 'purchases_today' ? [s.purchases, s.purchaseCount]
                : [s.businessExpenses, s.businessExpenseCount];
        return { intent, spec, page: 'day', amount: pick[0], count: pick[1] };
    }

    if (intent === 'party_due' || intent === 'total_due') {
        const lists = {
            receive: buildAging(dueRows(bills, 'sale', { wholesale }), { today }),
            pay: buildAging(dueRows(bills, 'purchase'), { today })
        };
        if (intent === 'total_due') {
            return { intent, spec, page: 'due', receive: lists.receive.total, receiveCount: lists.receive.parties.length, pay: lists.pay.total, payCount: lists.pay.parties.length };
        }
        const typed = spellings(q.subject);
        const keys = new Map();
        /** @type {Array<'receive'|'pay'>} */ (['receive', 'pay']).forEach(side => lists[side].parties.forEach(p => {
            if (!keys.has(p.key)) keys.set(p.key, { key: p.key, name: p.name, names: spellings(p.name) });
        }));
        const hits = matchNames([...keys.values()], e => [e.key, ...e.names], typed);
        if (hits.length !== 1) {
            return { intent, spec, page: 'due', subject: q.subject, matches: hits.slice(0, ASK_MATCH_LIMIT).map(h => h.name), more: Math.max(0, hits.length - ASK_MATCH_LIMIT) };
        }
        const side = (/** @type {'receive'|'pay'} */ s) => {
            const p = lists[s].parties.find(x => x.key === hits[0].key);
            return p ? { total: p.total, count: p.bills.length, oldestDays: p.oldestDays } : null;
        };
        return { intent, spec, page: 'due', subject: q.subject, name: hits[0].name, key: hits[0].key, receive: side('receive'), pay: side('pay') };
    }

    if (intent === 'item_stock') {
        if (!q.subject) return { intent, spec, page: 'stock', needsItem: true };
        if (stockReady === false) return { intent, spec, page: 'stock', subject: q.subject, updating: true };
        const { rows } = stockRows(src.stock || {}, src.items || []);
        const byId = new Map(rows.map(r => [r.itemId, r]));
        const hits = matchItems(src.items, rows, q.subject);
        if (hits.length !== 1) {
            return { intent, spec, page: 'stock', subject: q.subject, matches: hits.slice(0, ASK_MATCH_LIMIT).map(h => ({ name: h.name, hindiName: h.hindiName })), more: Math.max(0, hits.length - ASK_MATCH_LIMIT) };
        }
        const row = byId.get(hits[0].itemId);
        const quantity = row ? row.quantity : 0;
        return {
            intent, spec, page: 'stock', subject: q.subject, name: hits[0].name, hindiName: hits[0].hindiName,
            quantity, limited: role === 'staff' && quantity > MEMBER_STOCK_LIMIT_KG
        };
    }

    if (intent === 'item_report') {
        const owner = role === 'owner';
        const types = reportBillTypes(q.billType || '', owner || wholesale);
        if ((!owner && !(role === 'manager' && reports)) || !types.length) return { intent, spec, page: null, notAllowed: true };
        const rs = validateSpec({ v: 1, billType: q.billType, item: { text: q.subject || '' }, keys: q.keys, range: { preset: q.range }, groupBy: q.groupBy });
        if (!rs) return { intent: 'unknown', spec: null, page: null };
        const listOf = { purchase: bills.purchases, retail: bills.retailSales, wholesale: bills.wholesaleSales };
        const sources = types.map(type => ({ type, bills: listOf[type] || [] }));
        const all = sources.flatMap(s => s.bills);
        const period = reportPeriod(rs.range.preset, today, cfg);
        const base = {
            intent, spec: rs.billType === 'purchase' ? 'ASK-5' : 'ASK-6', page: null, billType: rs.billType, groupBy: rs.groupBy,
            retailOnly: rs.billType === 'sale' && types.length === 1, kgOnly: !owner, subject: rs.item?.text || '', period,
            kinds: /** @type {?Array<Kind>} */ (null), near: /** @type {Array<Kind>} */ ([]), nearMore: 0, pool: /** @type {Array<Kind>} */ ([]), party: /** @type {?string} */ (null)
        };
        // Bills this role can't load: a manager sees the ones on the phone only
        const older = owner ? { needsOlder: true } : { limited: limitFrom };
        /** @type {?string} */
        let partyKey = null;
        if (rs.item) {
            const m = matchKinds(reportKinds(src.items, all), rs.item.text);
            const picked = rs.keys ? new Set(rs.keys) : null;
            // every kind the words name, and the "not counted" ones picked by hand, always have a chip
            const nearPicked = picked ? m.near.filter(k => picked.has(k.key)) : [];
            const nearRest = m.near.filter(k => !nearPicked.includes(k)).slice(0, Math.max(0, REPORT_POOL_LIMIT - m.kinds.length - nearPicked.length));
            const pool = [...m.kinds, ...nearPicked, ...nearRest];
            const kinds = picked ? pool.filter(k => picked.has(k.key)) : m.kinds;
            const near = picked ? pool.filter(k => !picked.has(k.key)) : m.near;
            Object.assign(base, { kinds, pool, picked: !!picked, near: near.slice(0, ASK_MATCH_LIMIT), nearMore: Math.max(0, near.length - ASK_MATCH_LIMIT) });
            if (m.unknown.length) {
                // "Ramesh se lah kitna kharida", "Ramesh ko kya kya becha": the words that name no item name a party
                const parties = reportParties(all);
                const namesOf = (/** @type {{key: string, name: string}} */ p) => [p.key, ...spellings(p.name)];
                const lookUp = (/** @type {string[]} */ ws) => {
                    const typed = spellings(ws.join(' '));
                    const hits = matchNames(parties, namesOf, typed);
                    // only a name that starts with the words ("bhai" → Bhairav Traders) is offered, never counted
                    return { hits, one: hits.length === 1 && namesOf(hits[0]).some(n => typed.includes(n)) ? hits[0] : null };
                };
                let partyWords = m.unknown;
                let found = lookUp(partyWords);
                // "chaw" only started the name of the kind then picked by hand (Chawal): not a party
                if (!found.one && picked && kinds.length) {
                    partyWords = m.unknown.filter(w => !kinds.some(k => startsKindName(w, k)));
                    found = partyWords.length ? lookUp(partyWords) : { hits: [], one: null };
                }
                if (found.one) {
                    partyKey = found.one.key;
                    base.party = found.one.name;
                } else if (found.hits.length) {
                    return { ...base, partyMatches: found.hits.slice(0, ASK_MATCH_LIMIT).map(h => h.name), partyMore: Math.max(0, found.hits.length - ASK_MATCH_LIMIT) };
                } else if (partyWords.length) {
                    // A name only on bills older than this phone has may still be found once they are read
                    if (!covered) return { ...base, ...older, maybeParty: true };
                    return kinds.length ? { ...base, notItems: partyWords } : base;
                }
            }
            // only a party named: every item it bought or sold
            if (!m.kinds.length && !picked) Object.assign(base, { kinds: null, pool: [], near: [], nearMore: 0 });
            if (picked && !kinds.length) return { ...base, noKinds: true };
        }
        if (!owner && limitFrom > 0 && (period.loadFrom === null || period.loadFrom < limitFrom)) return { ...base, limited: limitFrom };
        if (!covered) return { ...base, ...older };
        const report = itemReport(sources, src.items, { kinds: base.kinds, partyKey, groupBy: rs.groupBy, billType: rs.billType }, period);
        return { ...base, report: owner ? report : kgOnlyReport(report) };
    }

    return { intent, spec, page: null };
}

