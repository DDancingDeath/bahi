// @ts-check
/**
 * @fileoverview Ask's one tool registry (D-067): every tool Gemini may call, with its declaration,
 * who may use it, strict argument checks and a read-only handler over the role-scoped snapshot the
 * Ask service built (services/ask-data.js). The app's own answers (today's totals, dues, an item's
 * stock, item reports, the cash gap) are typed tools: they return a short summary for the model and a
 * card (a typed question) the app shows with its own figures and buttons. Results go out through
 * utils/ask-grounding.js toEvidence(): figures, dates and ids as references, no notes or remarks.
 * Pure: no DOM, AppState or Firestore.
 * @module utils/ask-tools
 */

import { moneySummary, itemSummary as itemRows, periodRange, periodCompare } from './business-metrics.js';
import { buildAging, dueRows } from './aging.js';
import { stockRows } from './calc/stock.js';
import { itemReport, matchKinds, mergeReportBills, reportBillTypes, reportKinds, reportPeriod, REPORT_COLLECTIONS, REPORT_PRESETS } from './ask-report.js';
import { investigateCashGap } from './cash-gap.js';
import { answerQuestion, cashGapDate } from './ask.js';
import { sessionForDate, sessionTotals, isNotCounted } from './cash-session.js';
import { drawerDay, billDayTime } from './calc/cash.js';
import { activeExpenses, activityBills, billTotal, isOnlineExpense, isPersonalExpense, readLineItem, readPayment, round2, toMoney, outstandingDue } from './money.js';
import { partyNameKey } from './parties.js';
import { addLocalDays, parseAnyBillDate, toLocalISODate } from './dates.js';
import { idOf } from './ask-grounding.js';

export const ROWS_MAX = 50;
/** A tool result is cut to about this many characters of JSON (arrays shortened, "more" counts added). */
export const RESULT_MAX_CHARS = 12000;
const MAX_PERIOD_DAYS = 731;
const DAY_MS = 86400000;

/** Pages an answer may link to (the app builds the buttons; the model only names them). */
export const LINK_PAGES = Object.freeze(['today', 'cash', 'money', 'dues', 'stock', 'insights', 'statements', 'history']);

const PERIOD = {
    type: 'string',
    description: "today | yesterday | this-week | this-month | last-month | this-year | last-year | last-30 | month:YYYY-MM | range:YYYY-MM-DD:YYYY-MM-DD (at most 2 years)"
};
const DATE = { type: 'string', description: 'YYYY-MM-DD' };
const N = (/** @type {number} */ max) => ({ type: 'integer', description: `1 to ${max}` });

/** A typed report or the cash gap's day; ids the model passes back are the references it was given. */
const REPORT_PERIOD = { type: 'string', enum: [...REPORT_PRESETS] };
const OWNER = (/** @type {Rec} */ a) => a.role === 'owner';

/**
 * The registry: every tool the model may call, all read-only, with who may call it. `allow` gets the
 * person's access ({role, wholesale, reports, limitFrom, pages: {day, due, stock}}) as the Ask service
 * snapshotted it; a tool not allowed is neither declared to the model nor run.
 */
export const TOOLS = Object.freeze([
    { allow: OWNER, decl: { name: 'periodSummary', description: 'Money figures for a period: sales, purchases, business expenses, gross profit, profit, money in, money out, net.', parameters: { type: 'object', properties: { period: PERIOD }, required: ['period'] } } },
    { allow: OWNER, decl: { name: 'compare', description: 'Two periods side by side: sales, purchases, expenses, profit, net, with the difference and % change.', parameters: { type: 'object', properties: { periodA: PERIOD, periodB: PERIOD }, required: ['periodA', 'periodB'] } } },
    { allow: OWNER, decl: { name: 'topItems', description: 'Items ranked for a period by sales, profit, kg sold or margin (profit per ₹100 of sales).', parameters: { type: 'object', properties: { period: PERIOD, by: { type: 'string', enum: ['sales', 'profit', 'kg', 'margin'] }, n: N(20) }, required: ['period', 'by'] } } },
    { allow: OWNER, decl: { name: 'itemSummary', description: 'One item (name in English or Hindi) for a period: kg and amount bought and sold, average rates, profit, stock now. For kinds, parties, months or Excel use itemReport.', parameters: { type: 'object', properties: { item: { type: 'string' }, period: PERIOD }, required: ['item', 'period'] } } },
    { allow: OWNER, decl: { name: 'dues', description: 'Dues now: to receive (customers) or to pay (suppliers): total and the biggest parties, optionally only overdue (over 30 days).', parameters: { type: 'object', properties: { kind: { type: 'string', enum: ['receive', 'pay'] }, top: N(20), overdue: { type: 'boolean' } }, required: ['kind'] } } },
    { allow: OWNER, decl: { name: 'stockAlerts', description: 'Stock now: items below zero, items with the most stock.', parameters: { type: 'object', properties: {}, required: [] } } },
    { allow: OWNER, decl: { name: 'cashDay', description: 'The cash drawer of today, yesterday or the day before: opening, cash added, expected, counted, difference.', parameters: { type: 'object', properties: { date: DATE }, required: ['date'] } } },
    { allow: OWNER, decl: { name: 'gapChecks', description: "Why a closed cash day's count (today, yesterday or the day before) differs from the expected cash: the app's checks, possible causes ranked with what each would leave.", parameters: { type: 'object', properties: { date: DATE }, required: ['date'] } } },
    { allow: OWNER, decl: { name: 'tryCombination', description: 'The difference left if these gapChecks causes were all real (the app adds them up). causeIds: the references gapChecks gave.', parameters: { type: 'object', properties: { date: DATE, causeIds: { type: 'array', items: { type: 'string' } } }, required: ['date', 'causeIds'] } } },
    { allow: OWNER, decl: { name: 'bills', description: 'Bills of a period, newest first: bill number, date, party, lines (item, kg, rate, amount), cash / online / due. Narrow by party or item.', parameters: { type: 'object', properties: { period: PERIOD, kind: { type: 'string', enum: ['purchase', 'sale', 'retail', 'wholesale', 'all'] }, party: { type: 'string' }, item: { type: 'string' }, limit: N(ROWS_MAX) }, required: ['period', 'kind'] } } },
    { allow: OWNER, decl: { name: 'partyLedger', description: "One party's bills in a period (both ways), what they bought / sold, paid, and the due now.", parameters: { type: 'object', properties: { party: { type: 'string' }, period: PERIOD }, required: ['party', 'period'] } } },
    { allow: OWNER, decl: { name: 'expenses', description: 'Expenses of a period: date, type, person, amount, cash or online; optionally one type.', parameters: { type: 'object', properties: { period: PERIOD, type: { type: 'string' } }, required: ['period'] } } },
    { allow: (/** @type {Rec} */ a) => !!a.pages?.day, decl: { name: 'todayTotal', description: "Today's sales, purchases or business expenses, as on Today. The app shows its own card under your bullets.", parameters: { type: 'object', properties: { what: { type: 'string', enum: ['sales', 'purchases', 'expenses'] } }, required: ['what'] } } },
    { allow: (/** @type {Rec} */ a) => !!a.pages?.due, decl: { name: 'dueTotals', description: 'The total to receive and to pay now, as on Dues. The app shows its own card.', parameters: { type: 'object', properties: {}, required: [] } } },
    { allow: (/** @type {Rec} */ a) => !!a.pages?.due, decl: { name: 'partyDue', description: "What one party owes or is owed now (name in any language). The app shows its own card.", parameters: { type: 'object', properties: { party: { type: 'string' } }, required: ['party'] } } },
    { allow: (/** @type {Rec} */ a) => !!a.pages?.stock, decl: { name: 'itemStock', description: "One item's stock now (name in any language). The app shows its own card.", parameters: { type: 'object', properties: { item: { type: 'string' } }, required: ['item'] } } },
    { allow: (/** @type {Rec} */ a) => a.role === 'owner' || (a.role === 'manager' && !!a.reports), decl: { name: 'itemReport', description: 'Item report: which kinds of an item were bought or sold, kg, average rate and amount, by item, party or month, optionally for one party; the app shows its own report card with Excel / CSV and, when older bills are needed, a button to load them. billType: purchase, sale (retail + wholesale), retail or wholesale.', parameters: { type: 'object', properties: { billType: { type: 'string', enum: ['purchase', 'sale', 'retail', 'wholesale'] }, item: { type: 'string' }, party: { type: 'string' }, period: REPORT_PERIOD, groupBy: { type: 'string', enum: ['item', 'party', 'month'] } }, required: ['billType', 'period'] } } },
    { allow: OWNER, decl: { name: 'cashGap', description: 'Why the cash of today, yesterday or the day before is short or over: the app shows its own card with the bills to check.', parameters: { type: 'object', properties: { date: DATE }, required: ['date'] } } },
    { allow: () => true, decl: { name: 'helpSearch', description: "Search the app's owner guide (how to use the app): short sections in English or Hindi.", parameters: { type: 'object', properties: { query: { type: 'string' }, lang: { type: 'string', enum: ['en', 'hi'] } }, required: ['query'] } } }
]);
export const TOOL_DECLARATIONS = Object.freeze(TOOLS.map(t => t.decl));

/**
 * The declarations this person may use.
 * @param {Rec} access
 * @returns {Array<Rec>}
 */
export function toolsFor(access) {
    return TOOLS.filter(t => t.allow(access || {})).map(t => t.decl);
}
// ---------------- periods ----------------

const PRESETS = new Set(['today', 'yesterday', 'this-week', 'this-month', 'last-month', 'this-year', 'last-year', 'last-30']);

/**
 * A period argument as [from, to) (PERIOD of business-metrics), or why it is refused.
 * @param {*} value
 * @param {Date} now
 * @param {Rec} [cfg]
 * @returns {{from: number, to: number, label: string}|{error: string}}
 */
export function readPeriod(value, now, cfg) {
    let p = String(value || '').trim();
    if (p === 'yesterday') {
        const d = toLocalISODate(/** @type {Date} */ (addLocalDays(now, -1)));
        p = `range:${d}:${d}`;
    } else if (!PRESETS.has(p) && !/^month:\d{4}-\d{2}$/.test(p) && !/^range:\d{4}-\d{2}-\d{2}:\d{4}-\d{2}-\d{2}$/.test(p)) {
        return { error: `period "${String(value).slice(0, 40)}" is not one of: ${PERIOD.description}` };
    }
    const r = periodRange(p, now, /** @type {*} */ (cfg));
    if (!Number.isFinite(r?.from) || !Number.isFinite(r?.to) || r.to <= r.from) return { error: `period "${p}" is not a valid range` };
    if ((r.to - r.from) / DAY_MS > MAX_PERIOD_DAYS) return { error: 'a period may be at most 2 years' };
    return { from: r.from, to: r.to, label: `${toLocalISODate(new Date(r.from))} to ${toLocalISODate(new Date(r.to - 1))}` };
}

// ---------------- argument checks ----------------

/**
 * What is wrong with a call's arguments (only declared keys, required ones, types, enums, limits), or null.
 * @param {Rec} decl
 * @param {*} args
 * @returns {?string}
 */
export function argsProblem(decl, args) {
    if (!args || typeof args !== 'object' || Array.isArray(args)) return 'arguments must be an object';
    const props = decl.parameters.properties;
    for (const key of Object.keys(args)) if (!(key in props)) return `unknown argument "${String(key).slice(0, 30)}"`;
    for (const key of decl.parameters.required) if (args[key] === undefined || args[key] === null || args[key] === '') return `missing "${key}"`;
    for (const [key, v] of Object.entries(args)) {
        const p = props[key];
        if (v === undefined || v === null) continue;
        if (p.type === 'string' && (typeof v !== 'string' || v.length > 200)) return `"${key}" must be a short string`;
        if (p.type === 'boolean' && typeof v !== 'boolean') return `"${key}" must be true or false`;
        if (p.type === 'integer') {
            const max = Number(/to (\d+)/.exec(p.description || '')?.[1]) || ROWS_MAX;
            if (!Number.isInteger(v) || v < 1 || v > max) return `"${key}" must be a whole number from 1 to ${max}`;
        }
        if (p.type === 'array' && (!Array.isArray(v) || v.length > 12 || v.some(x => typeof x !== 'string'))) return `"${key}" must be at most 12 strings`;
        if (p.enum && !p.enum.includes(v)) return `"${key}" must be one of ${p.enum.join(', ')}`;
        if (p === DATE && !/^\d{4}-\d{2}-\d{2}$/.test(v)) return `"${key}" must be YYYY-MM-DD`;
    }
    return null;
}

// ---------------- the tools ----------------

const kinds3 = /** @type {const} */ (['purchase', 'retail', 'wholesale']);
const LIST_OF = { purchase: 'purchases', retail: 'retailSales', wholesale: 'wholesaleSales' };
const lineOf = (/** @type {*} */ it) => {
    const l = readLineItem(it);
    return { item: String(l.name || ''), kg: round2(l.qty), rate: round2(l.rate), amount: round2(l.total) };
};
const day = (/** @type {number} */ ms) => (Number.isFinite(ms) ? toLocalISODate(new Date(ms)) : '');
const partyOf = (/** @type {Rec} */ b) => String(b?.customerName || b?.supplierName || '').trim();

/**
 * The money figures of a period (moneySummary: M1, M16, M4, M3, M28, M6, M12, M13, M14).
 * @param {Rec} ctx
 * @param {{from: number, to: number}} r
 */
function summary(ctx, r, detail = false) {
    return moneySummary(ctx.data, { from: r.from, to: Math.min(r.to, ctx.now.getTime() + 1) }, { detail });
}
const figures = (/** @type {Rec} */ m) => ({
    sales: m.M1.total, salesBills: m.M1.count, retailSales: m.M1.retail.total, wholesaleSales: m.M1.wholesale.total,
    purchases: m.M16.total, purchaseBills: m.M16.count, businessExpenses: m.M4.total,
    grossProfit: m.M3.total, labourCollected: m.M28 || 0, profit: m.M6.total, profitPer100Sales: m.M6.per100,
    moneyIn: m.M12.total, moneyOut: m.M13.total, net: m.M14,
    caveats: (m.caveats || []).map((/** @type {Rec} */ c) => c.key)
});

/**
 * Bills on the phone start here: an older period is only partly known.
 * @param {Rec} ctx
 * @param {{from: number}} r
 */
function coverage(ctx, r) {
    return ctx.loadedFrom > 0 && r.from < ctx.loadedFrom ? { partial: true, billsOnPhoneFrom: day(ctx.loadedFrom) } : {};
}

/**
 * Catalogue kinds whose name has the words (Ask's own item matching, ASK-5).
 * @param {Rec} ctx
 * @param {string} text
 */
function kindsFor(ctx, text) {
    const all = [...(ctx.data.purchases || []), ...(ctx.data.retailSales || []), ...(ctx.data.wholesaleSales || [])];
    return matchKinds(reportKinds(ctx.data.items, all), text).kinds;
}

/**
 * Parties whose name key equals or starts with the typed words.
 * @param {Rec} ctx
 * @param {string} text
 * @returns {Array<[string, string]>}
 */
function partiesFor(ctx, text) {
    const want = partyNameKey(text);
    if (!want) return [];
    /** @type {Map<string, string>} */
    const names = new Map();
    kinds3.forEach(k => (ctx.data[LIST_OF[k]] || []).forEach((/** @type {Rec} */ b) => {
        const n = partyOf(b);
        const key = partyNameKey(n);
        if (n && key && !names.has(key)) names.set(key, n);
    }));
    const exact = [...names.entries()].filter(([k]) => k === want);
    if (exact.length) return exact;
    return [...names.entries()].filter(([k]) => k.startsWith(want) || k.split(' ').some(w => w.startsWith(want))).slice(0, 8);
}

const billRow = (/** @type {Rec} */ b, /** @type {string} */ kind) => {
    const pay = readPayment(b);
    // An outbound record (D-067): no notes or remarks; the id and bill number go out as references
    return {
        id: String(b.id), billNumber: String(b.billNumber || ''), date: day(billDayTime(b)), kind, party: partyOf(b),
        total: billTotal(b), cash: pay.cash, online: pay.online, due: pay.due, dueNow: outstandingDue(b),
        lines: (Array.isArray(b.items) ? b.items : []).slice(0, 10).map(lineOf)
    };
};

/**
 * The cash day a tool may look at: today, yesterday or the day before, as the Ask service read it
 * (bounded, no server read). `known` false: this phone has no copy of that day (not "no cash day").
 * @param {Rec} ctx
 * @param {string} date
 * @returns {?{known: boolean, sessions: Array<Rec>}}
 */
function cashDayOf(ctx, date) {
    if (!cashGapDate({ date }, ctx.now)) return null;
    const held = ctx.cash?.[date];
    return held ? { known: held.state === 'loaded', sessions: held.sessions || [] } : { known: false, sessions: [] };
}

/**
 * The app's own answer (utils/ask.js) with this person's limits: the same as its card.
 * @param {Rec} ctx
 * @param {Rec} q
 * @param {Array<Rec>} [sessions]
 * @param {{covered?: boolean}} [opts] covered: the bills the answer needs are all on the phone
 */
function appAnswer(ctx, q, sessions = [], { covered = ctx.fullHistory } = {}) {
    const a = ctx.access;
    return answerQuestion(/** @type {*} */ (q), {
        bills: { purchases: ctx.data.purchases, retailSales: ctx.data.retailSales, wholesaleSales: ctx.data.wholesaleSales },
        expenses: ctx.data.expenses, stock: ctx.data.stock, items: ctx.data.items, settings: ctx.settings, sessions, voided: ctx.voided
    }, { role: a.role, wholesale: !!a.wholesale, reports: !!a.reports, limitFrom: a.limitFrom || 0, stockReady: ctx.stockReady, today: ctx.now, covered, cfg: ctx.cfg });
}

/** An item report answer as the model gets it: the totals per group (kg only when the card is), never bill rows. */
function reportSummary(/** @type {Rec} */ a) {
    if (a.notAllowed) return { notAllowed: true };
    const nameOf = (/** @type {Rec} */ k) => k.name || k.hindiName || '';
    const totals = (/** @type {Rec} */ x) => (a.kgOnly ? { kg: x.kg, bills: x.bills } : { kg: x.kg, amount: x.amount, avgRate: x.avgRate, bills: x.bills });
    const r = a.report;
    return {
        billType: a.billType, groupBy: a.groupBy, preset: a.period?.preset || '',
        kinds: Array.isArray(a.kinds) ? a.kinds.map(nameOf) : 'every item', notCounted: (a.near || []).map(nameOf), party: a.party || '',
        partyMatches: a.partyMatches || [], needsOlderBills: !!a.needsOlder, onlyFrom: a.limited ? day(a.limited) : '', kgOnly: !!a.kgOnly,
        groups: r ? r.groups.filter((/** @type {Rec} */ g) => g.totals.bills).slice(0, 20).map((/** @type {Rec} */ g) => ({ name: g.name || g.month || '', ...totals(g.totals) })) : [],
        totals: r ? totals(r.totals) : null
    };
}

/**
 * Runs one tool this person may use on the role-scoped snapshot. Unknown names, tools the person may
 * not use and bad arguments are refused. A card tool also returns the typed question of its card.
 * @param {Rec} ctx - see services/ask-data.js (data, access, cash, now, …)
 * @param {string} name
 * @param {*} args
 * @param {*} ev - this run's evidence (utils/ask-grounding.js): ids the model passes back
 * @returns {{ok: boolean, result: Rec, card?: Rec}}
 */
export function runAskTool(ctx, name, args, ev) {
    const tool = TOOLS.find(t => t.decl.name === name);
    if (!tool) return { ok: false, result: { error: `unknown tool "${String(name).slice(0, 40)}"; use only ${toolsFor(ctx.access).map(d => d.name).join(', ')}` } };
    if (!ctx.access || !tool.allow(ctx.access)) return { ok: false, result: { error: `not allowed for this person; use only ${toolsFor(ctx.access).map(d => d.name).join(', ')}` } };
    const decl = tool.decl;
    const problem = argsProblem(decl, args);
    if (problem) return { ok: false, result: { error: problem } };
    const period = (/** @type {string} */ key) => readPeriod(args[key], ctx.now, ctx.cfg);
    /** @type {Rec} */
    let result;
    /** @type {Rec|undefined} */
    let card;
    try {
        switch (name) {
        case 'periodSummary': {
            const r = period('period');
            if ('error' in r) return { ok: false, result: r };
            result = { period: r.label, ...figures(summary(ctx, r)), ...coverage(ctx, r) };
            break;
        }
        case 'compare': {
            const a = period('periodA');
            const b = period('periodB');
            if ('error' in a) return { ok: false, result: a };
            if ('error' in b) return { ok: false, result: b };
            const fa = summary(ctx, a);
            const fb = summary(ctx, b);
            const pick = (/** @type {Rec} */ m) => ({ M1: m.M1.total, M16: m.M16.total, M4: m.M4.total, M6: m.M6.total, M14: m.M14 });
            const NAMES = { M1: 'sales', M16: 'purchases', M4: 'businessExpenses', M6: 'profit', M14: 'net' };
            result = {
                periodA: a.label, periodB: b.label,
                rows: periodCompare(pick(fa), pick(fb)).map(r => ({ figure: /** @type {Rec} */ (NAMES)[r.id], a: r.a, b: r.b, difference: r.diff, changePct: r.c ? r.c.pct : null })),
                ...coverage(ctx, { from: Math.min(a.from, b.from) })
            };
            break;
        }
        case 'topItems': {
            const r = period('period');
            if ('error' in r) return { ok: false, result: r };
            const key = { sales: 'sales', profit: 'profit', kg: 'qty', margin: 'per100' }[/** @type {'sales'} */ (args.by)];
            const rows = /** @type {Array<Rec>} */ (itemRows(summary(ctx, r, true))).filter(x => !x.adjustment && x[key] !== null && x[key] !== undefined)
                .sort((x, y) => Number(y[key]) - Number(x[key]));
            result = {
                period: r.label, by: args.by, count: rows.length,
                items: rows.slice(0, args.n || 10).map(x => ({ item: x.item, itemHi: x.itemHi, sales: x.sales, kgSold: round2(x.qty), profit: x.profit, profitPer100Sales: x.per100 })),
                ...coverage(ctx, r)
            };
            break;
        }
        case 'itemSummary': {
            const r = period('period');
            if ('error' in r) return { ok: false, result: r };
            const kinds = kindsFor(ctx, args.item);
            if (!kinds.length) { result = { found: false, item: args.item }; break; }
            const src = (/** @type {Array<string>} */ types) => types.map(type => ({ type: /** @type {*} */ (type), bills: ctx.data[LIST_OF[/** @type {'purchase'} */ (type)]] || [] }));
            const bought = itemReport(src(['purchase']), ctx.data.items, { kinds, groupBy: 'item', billType: 'purchase' }, r).totals;
            const sold = itemReport(src(['retail', 'wholesale']), ctx.data.items, { kinds, groupBy: 'item', billType: 'sale' }, r).totals;
            const keys = new Set(kinds.map(k => k.key));
            const profitRows = itemRows(summary(ctx, r, true)).filter(x => keys.has(x.itemKey));
            const stock = stockRows(ctx.data.stock || {}, ctx.data.items || [], { includeBelowZero: true }).rows.filter(x => keys.has(String(x.itemId)));
            result = {
                period: r.label, kinds: kinds.map(k => k.name || k.hindiName),
                bought: { kg: bought.kg, amount: bought.amount, avgRate: bought.avgRate, bills: bought.bills },
                sold: { kg: sold.kg, amount: sold.amount, avgRate: sold.avgRate, bills: sold.bills },
                profit: profitRows.length && profitRows.every(x => x.profit !== null) ? round2(profitRows.reduce((n, x) => n + (Number(x.profit) || 0), 0)) : null,
                stockKgNow: ctx.stockReady ? round2(stock.reduce((n, x) => n + (Number(x.quantity) || 0), 0)) : null,
                ...coverage(ctx, r)
            };
            break;
        }
        case 'dues': {
            const side = args.kind === 'receive' ? 'sale' : 'purchase';
            const aging = buildAging(dueRows(ctx.data, side, { wholesale: true }), { today: ctx.now });
            const parties = aging.parties.filter((/** @type {Rec} */ p) => !args.overdue || p.oldestDays > 30)
                .sort((/** @type {Rec} */ a, /** @type {Rec} */ b) => b.total - a.total);
            result = {
                kind: args.kind, total: aging.total, parties: aging.parties.length, overdueTotal: aging.overdue, overdueBills: aging.overdueCount,
                top: parties.slice(0, args.top || 10).map((/** @type {Rec} */ p) => ({ party: p.name, due: p.total, bills: p.bills.length, oldestDays: p.oldestDays }))
            };
            break;
        }
        case 'stockAlerts': {
            if (!ctx.stockReady) { result = { known: false }; break; }
            const rows = stockRows(ctx.data.stock || {}, ctx.data.items || [], { includeBelowZero: true }).rows;
            result = {
                belowZero: rows.filter(x => x.quantity < 0).slice(0, 20).map(x => ({ item: x.name, kg: round2(x.quantity) })),
                most: rows.filter(x => x.quantity > 0).sort((a, b) => b.quantity - a.quantity).slice(0, 10).map(x => ({ item: x.name, kg: round2(x.quantity) })),
                itemsInStock: rows.filter(x => x.quantity > 0).length,
                approximate: !!ctx.stockApprox
            };
            break;
        }
        case 'cashDay': {
            const held = cashDayOf(ctx, args.date);
            if (!held) return { ok: false, result: { error: 'only today, yesterday or the day before; older days are on the Cash page' } };
            const s = sessionForDate(held.sessions, args.date);
            if (!s) { result = { date: args.date, session: false, onThisPhone: held.known }; break; }
            const tx = s.signedOut ? (s.transactions || {}) : drawerDay({ date: args.date, bills: { purchase: ctx.data.purchases, retail: ctx.data.retailSales, wholesale: ctx.data.wholesaleSales }, expenses: ctx.data.expenses, session: s });
            const t = sessionTotals(s, tx);
            result = {
                date: args.date, closed: !!s.signedOut, counted: s.signedOut && !isNotCounted(s) ? round2(toMoney(s.closingBalance) || 0) : null,
                opening: t.opening, cashIn: t.cashIn, cashOut: t.cashOut,
                expected: s.signedOut ? round2(toMoney(s.expectedBalance) ?? t.expected) : t.expected,
                difference: s.signedOut && !isNotCounted(s) ? round2(toMoney(s.difference) || 0) : null
            };
            break;
        }
        case 'gapChecks':
        case 'tryCombination':
        case 'cashGap': {
            const held = cashDayOf(ctx, args.date);
            if (!held) return { ok: false, result: { error: 'only today, yesterday or the day before; older days are on the Cash page' } };
            const gap = investigateCashGap({
                date: args.date, session: sessionForDate(held.sessions, args.date),
                bills: { purchase: ctx.data.purchases, retail: ctx.data.retailSales, wholesale: ctx.data.wholesaleSales },
                voided: ctx.voided || {}, expenses: ctx.data.expenses, thresholds: ctx.thresholds || {}, catalogue: ctx.data.items || []
            });
            const notLoaded = gap.status === 'no-session' && !held.known;
            if (name === 'gapChecks' || name === 'cashGap') {
                result = {
                    date: args.date, status: notLoaded ? 'not-on-this-phone' : gap.status, expected: gap.expected ?? null, counted: gap.counted ?? null, difference: gap.difference ?? null,
                    causes: (gap.causes || []).map((/** @type {Rec} */ c) => ({ causeId: c.id, check: c.check, billNumber: c.billNumber, kind: c.billType, amount: c.amount, effect: c.effect, after: c.after })),
                    best: gap.best ? { causeIds: gap.best.ids, after: gap.best.after } : null,
                    sideFindings: (gap.side || []).map((/** @type {Rec} */ s) => ({ amount: s.amount, billNumber: s.billNumber, due: s.due }))
                };
                if (name === 'cashGap') card = { intent: 'cash_gap', date: args.date, notLoaded };
            } else {
                const known = new Map((gap.causes || []).map((/** @type {Rec} */ c) => [c.id, c]));
                const ids = /** @type {string[]} */ (args.causeIds).map(tok => idOf(ev, tok));
                const bad = ids.findIndex(id => !id || !known.has(id));
                if (bad >= 0) return { ok: false, result: { error: `unknown causeId "${String(args.causeIds[bad]).slice(0, 20)}"; use the references gapChecks gave` } };
                const unique = [...new Set(/** @type {string[]} */ (ids))];
                const effect = round2(unique.reduce((n, id) => n + known.get(id).effect, 0));
                result = { causeIds: unique, effect, after: round2((gap.difference || 0) - effect) };
            }
            break;
        }
        case 'bills': {
            const r = period('period');
            if ('error' in r) return { ok: false, result: r };
            const types = args.kind === 'all' ? kinds3 : args.kind === 'sale' ? ['retail', 'wholesale'] : [args.kind];
            const want = args.party ? new Set(partiesFor(ctx, args.party).map(([k]) => k)) : null;
            const kinds = args.item ? new Set(kindsFor(ctx, args.item).map(k => k.name.toLowerCase())) : null;
            const rows = types.flatMap(kind => activityBills(ctx.data[LIST_OF[/** @type {'purchase'} */ (kind)]] || [])
                .filter(b => {
                    const t = billDayTime(b);
                    if (!(t >= r.from && t < r.to)) return false;
                    if (want && !want.has(partyNameKey(partyOf(/** @type {Rec} */ (b))))) return false;
                    if (kinds && !(Array.isArray(b?.items) ? b.items : []).some(it => kinds.has(String(readLineItem(it).name).toLowerCase()))) return false;
                    return true;
                })
                .map(b => ({ t: billDayTime(b), row: billRow(/** @type {Rec} */ (b), kind) })))
                .sort((a, b) => b.t - a.t);
            result = { period: r.label, count: rows.length, bills: rows.slice(0, args.limit || 20).map(x => x.row), ...coverage(ctx, r) };
            break;
        }
        case 'partyLedger': {
            const r = period('period');
            if ('error' in r) return { ok: false, result: r };
            const found = partiesFor(ctx, args.party);
            if (found.length !== 1) { result = { found: found.length, matches: found.map(([, n]) => n) }; break; }
            const [key, partyName] = found[0];
            const mine = (/** @type {string} */ kind) => activityBills(ctx.data[LIST_OF[/** @type {'purchase'} */ (kind)]] || []).filter(b => partyNameKey(partyOf(/** @type {Rec} */ (b))) === key);
            const side = (/** @type {string[]} */ kinds) => {
                const all = kinds.flatMap(k => mine(k).map(b => ({ b: /** @type {Rec} */ (b), k })));
                const inP = all.filter(x => { const t = billDayTime(x.b); return t >= r.from && t < r.to; });
                return {
                    billsInPeriod: inP.length, totalInPeriod: round2(inP.reduce((n, x) => n + billTotal(x.b), 0)),
                    dueNow: round2(all.reduce((n, x) => n + outstandingDue(x.b), 0)),
                    recent: inP.sort((a, b) => billDayTime(b.b) - billDayTime(a.b)).slice(0, 10).map(x => billRow(x.b, x.k))
                };
            };
            result = { party: partyName, period: r.label, theyBought: side(['retail', 'wholesale']), weBought: side(['purchase']), ...coverage(ctx, r) };
            break;
        }
        case 'expenses': {
            const r = period('period');
            if ('error' in r) return { ok: false, result: r };
            const type = args.type ? String(args.type).toLowerCase() : '';
            const rows = activeExpenses(ctx.data.expenses).filter(e => {
                const t = parseAnyBillDate(e.date)?.getTime() ?? NaN;
                return t >= r.from && t < r.to && (!type || String(e.type || e.category || '').toLowerCase().includes(type));
            }).sort((a, b) => (parseAnyBillDate(b.date)?.getTime() || 0) - (parseAnyBillDate(a.date)?.getTime() || 0));
            result = {
                period: r.label, count: rows.length, total: round2(rows.reduce((n, e) => n + (toMoney(e.amount) || 0), 0)),
                expenses: rows.slice(0, ROWS_MAX).map(e => ({
                    id: String(e.id ?? ''), date: day(parseAnyBillDate(e.date)?.getTime() ?? NaN), type: String(e.type || ''), personal: isPersonalExpense(e),
                    person: String(e.personName || ''), amount: round2(toMoney(e.amount) || 0), mode: isOnlineExpense(e) ? 'online' : 'cash'
                })),
                ...coverage(ctx, r)
            };
            break;
        }
        case 'todayTotal': {
            const intent = `${args.what}_today`;
            const a = appAnswer(ctx, { intent });
            result = { what: args.what, amount: a.amount, bills: a.count };
            card = { intent };
            break;
        }
        case 'dueTotals': {
            const a = appAnswer(ctx, { intent: 'total_due' });
            result = { toReceive: a.receive, receiveParties: a.receiveCount, toPay: a.pay, payParties: a.payCount };
            card = { intent: 'total_due' };
            break;
        }
        case 'partyDue': {
            const a = appAnswer(ctx, { intent: 'party_due', subject: args.party });
            result = a.name
                ? { party: a.name, theyOwe: a.receive?.total ?? null, theyOweBills: a.receive?.count ?? null, weOwe: a.pay?.total ?? null, weOweBills: a.pay?.count ?? null }
                : { found: false, matches: a.matches || [] };
            card = { intent: 'party_due', subject: args.party };
            break;
        }
        case 'itemStock': {
            const a = appAnswer(ctx, { intent: 'item_stock', subject: args.item });
            // A member sees "available" above 100 kg, never the kg (as on Stock)
            result = a.name ? { item: a.name, ...(a.limited ? { available: true } : { kg: a.quantity }), updating: !!a.updating } : { found: false, matches: (a.matches || []).map((/** @type {Rec} */ m) => m.name) };
            card = { intent: 'item_stock', subject: args.item };
            break;
        }
        case 'itemReport': {
            const q = { intent: 'item_report', billType: args.billType, subject: [args.item, args.party].filter(Boolean).join(' '), range: args.period, groupBy: args.groupBy || 'item' };
            // Covered as the card works it out (modules/ask.js reportAnswer): the period's bills are all inside the
            // loaded window, or (owner) every older bill it needs was read for a report earlier this session
            const { loadFrom } = reportPeriod(args.period, ctx.now, ctx.cfg);
            const windowFrom = ctx.fullHistory ? 0 : Number(ctx.windowFrom) || 0;
            const needOlder = windowFrom > 0 && (loadFrom === null || loadFrom < windowFrom);
            const colls = reportBillTypes(args.billType, !!ctx.access.wholesale).map(t => REPORT_COLLECTIONS[/** @type {'purchase'|'retail'|'wholesale'} */ (t)]);
            const held = needOlder && ctx.access.role === 'owner' && typeof ctx.heldBills === 'function' ? colls.map(c => ctx.heldBills(c, loadFrom)) : [];
            const covered = !needOlder || (held.length > 0 && held.every(Boolean));
            let use = ctx;
            if (needOlder && covered) {
                const merged = /** @type {Rec} */ ({});
                colls.forEach((c, i) => { merged[c] = mergeReportBills(ctx.data[c] || [], held[i].bills, (ctx.voidedIds?.(c) || []), windowFrom); });
                use = { ...ctx, data: { ...ctx.data, ...merged } };
            }
            result = reportSummary(appAnswer(use, q, [], { covered }));
            card = q;
            break;
        }
        case 'helpSearch':
            result = { sections: searchHelp(ctx.help || [], args.query, args.lang || (ctx.lang === 'hi' ? 'hi' : 'en')) };
            break;
        default:
            return { ok: false, result: { error: 'not allowed' } };
        }
    } catch (e) {
        return { ok: false, result: { error: 'the app could not work this out' } };
    }
    return card ? { ok: true, result, card } : { ok: true, result };
}

// ---------------- size cap ----------------

/**
 * A result cut to RESULT_MAX_CHARS of JSON: the longest arrays are shortened, with `<key>More` counts.
 * @param {Rec} result
 * @param {number} [max]
 * @returns {Rec}
 */
export function capResult(result, max = RESULT_MAX_CHARS) {
    let out = result;
    for (let guard = 0; guard < 40 && JSON.stringify(out).length > max; guard++) {
        /** @type {?{path: Array<string|number>, len: number}} */
        let longest = null;
        const walk = (/** @type {*} */ v, /** @type {Array<string|number>} */ path) => {
            if (Array.isArray(v)) {
                if (v.length > 1 && (!longest || JSON.stringify(v).length > longest.len)) longest = { path, len: JSON.stringify(v).length };
                v.forEach((x, i) => walk(x, [...path, i]));
            } else if (v && typeof v === 'object') Object.entries(v).forEach(([k, x]) => walk(x, [...path, k]));
        };
        out = JSON.parse(JSON.stringify(out));
        walk(out, []);
        if (!longest) return { truncated: true, note: 'result too large' };
        const { path } = /** @type {{path: Array<string|number>}} */ (longest);
        const parent = path.slice(0, -1).reduce((/** @type {*} */ o, k) => o[k], out);
        const key = path[path.length - 1];
        const arr = parent[key];
        const keep = Math.max(1, Math.floor(arr.length / 2));
        parent[key] = arr.slice(0, keep);
        if (typeof key === 'string' && !Array.isArray(parent)) parent[`${key}More`] = (Number(parent[`${key}More`]) || 0) + arr.length - keep;
    }
    return out;
}

// ---------------- help search ----------------

/** Words that mean the same in the owner guide (English, Hinglish, Hindi). */
const HELP_SYNONYMS = [
    ['due', 'dues', 'baaki', 'baki', 'bakaya', 'udhaar', 'udhar', 'बकाया', 'बाकी', 'उधार'],
    ['payment', 'pay', 'paid', 'bhugtan', 'bhugtaan', 'jama', 'भुगतान', 'जमा'],
    ['record', 'enter', 'entry', 'add', 'likhna', 'likhe', 'likhen', 'darj', 'jodna', 'लिखें', 'लिखना', 'दर्ज', 'जोड़ें'],
    ['stock', 'maal', 'स्टॉक', 'माल'],
    ['set', 'setting', 'settings', 'sett', 'सेट', 'सेटिंग'],
    ['bill', 'bills', 'parchi', 'बिल'],
    ['expense', 'expenses', 'kharcha', 'kharch', 'खर्च'],
    ['cash', 'nakad', 'galla', 'drawer', 'नकद', 'गल्ला'],
    ['sale', 'sales', 'bikri', 'becha', 'बिक्री'],
    ['purchase', 'purchases', 'kharid', 'khareed', 'खरीद'],
    ['print', 'printer', 'प्रिंट', 'प्रिंटर'],
    ['rate', 'rates', 'bhav', 'भाव', 'रेट'],
    ['cancel', 'void', 'radd', 'रद्द'],
    ['delete', 'remove', 'hatana', 'mitana', 'हटाएँ', 'मिटाएँ'],
    ['item', 'items', 'saman', 'आइटम'],
    ['opening', 'shuru', 'शुरू'],
    ['customer', 'grahak', 'ग्राहक'],
    ['supplier', 'vikreta', 'विक्रेता'],
    ['labour', 'mazdoori', 'majduri', 'मज़दूरी'],
    ['whatsapp', 'share', 'भेजें']
];
const SYN = new Map();
HELP_SYNONYMS.forEach(group => group.forEach((/** @type {string} */ w) => SYN.set(w, group)));
const STOP = new Set(['how', 'do', 'i', 'a', 'the', 'to', 'in', 'on', 'of', 'is', 'my', 'kaise', 'kese', 'karein', 'kare', 'karna', 'karu', 'kya', 'hai', 'ka', 'ki', 'ke', 'mein', 'me', 'कैसे', 'करें', 'करना', 'क्या', 'है', 'का', 'की', 'के', 'में']);

/**
 * The owner-guide sections that best match the words, in the language asked (else the other).
 * @param {Array<{p: string, l: string, t: string, x: string}>} index HELP_INDEX
 * @param {string} query
 * @param {string} lang
 * @returns {Array<{page: string, title: string, text: string}>}
 */
export function searchHelp(index, query, lang = 'en') {
    const words = String(query || '').normalize('NFC').toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter(w => w.length > 1 && !STOP.has(w));
    if (!words.length) return [];
    /** @type {Array<string[]>} */
    const groups = words.map(w => SYN.get(w) || [w]);
    const scored = index.map(s => {
        const hay = `${s.t} ${s.x}`.toLowerCase();
        const title = s.t.toLowerCase();
        let score = 0;
        groups.forEach(g => {
            if (g.some(w => title.includes(w))) score += 3;
            else if (g.some(w => hay.includes(w))) score += 1;
        });
        return { s, score: score + (s.l === lang ? 0.5 : 0) };
    }).filter(x => x.score >= 1.5).sort((a, b) => b.score - a.score);
    return scored.slice(0, 3).map(({ s }) => ({ page: s.p, title: s.t, text: s.x.slice(0, 500) }));
}

