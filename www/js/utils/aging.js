// @ts-check
/**
 * @fileoverview Pure dues-aging helpers for Outstanding (#46): bucket each
 * open bill by its age in local (IST) calendar days, total the buckets, group
 * bills by party (normalized name) and pick who to chase first.
 * No DOM, Firestore or AppState access.
 * @module utils/aging
 */

import { activeBills, openingAmount, outstandingDue, readPayment, round2 } from './money.js';
import { billDateOf } from './history-filters.js';
import { partyNameKey, partyNameSpelling, pickPartyName } from './parties.js';

/** OVERDUE (OD-08): a bill with a due is overdue when it is more than this many days old. */
export const OVERDUE_DAYS = 30;

/** Days after which a party's oldest due gets the "Over 90 days" badge. */
export const LONG_OVERDUE_DAYS = 90;

export const AGING_BUCKETS = [
    { key: '0-30', label: '0–30', max: OVERDUE_DAYS },
    { key: '31-60', label: '31–60', max: 60 },
    { key: '61-90', label: '61–90', max: 90 },
    { key: '90+', label: '90+', max: Infinity }
];

const DAY_MS = 86400000;
const DUE_EPSILON = 0.005;

/**
 * Outstanding's lists (#125): `purchase` = payables (O1, O3); receivables: `sale` = retail
 * and wholesale together (O2, O4: the same total as Money's "to receive"), `retail`, `wholesale`.
 */
export const DUE_FILTERS = Object.freeze(['purchase', 'sale', 'retail', 'wholesale']);

/**
 * The open bills of one Outstanding list, each with its BILL-DUE (`outstanding`, > ₹0.005,
 * as the aging panel and Money count it), total and paid. Voided and cleared bills owe
 * nothing (`outstandingDue`); OPENING records are kept (a balance only).
 * @param {{purchases?: Array<Rec>, retailSales?: Array<Rec>, wholesaleSales?: Array<Rec>}} src
 * @param {string} filter one of DUE_FILTERS (anything else = `purchase`)
 * @param {{wholesale?: boolean}} [opts] wholesale false: the role can't open Wholesale, so `sale` is retail only
 * @returns {Array<Rec>} copies of the bills with transactionType, outstanding, totalAmount, paidAmount
 */
export function dueRows(src, filter, { wholesale = true } = {}) {
    const lists = /** @type {Array<[string, Array<Rec>|undefined]>} */ (filter === 'retail' ? [['retail', src.retailSales]]
        : filter === 'wholesale' ? (wholesale ? [['wholesale', src.wholesaleSales]] : [])
            : filter === 'sale' ? [['retail', src.retailSales], ...(wholesale ? [['wholesale', src.wholesaleSales]] : [])]
                : [['purchase', src.purchases]]);
    /** @type {Array<Rec>} */
    const rows = [];
    lists.forEach(([type, bills]) => activeBills(bills).forEach(bill => {
        const due = round2(outstandingDue(bill));
        if (!(due > DUE_EPSILON)) return;
        const pay = readPayment(bill);
        rows.push({
            ...bill,
            transactionType: type,
            outstanding: due,
            totalAmount: (type === 'retail' ? bill.total : pay.total) || openingAmount(bill),
            paidAmount: pay.paid
        });
    }));
    return rows;
}

/**
 * Whole local calendar days from `billDate` to `today` (0 = same day).
 * Uses each date's local Y/M/D so the time of day never shifts the count.
 * @param {Date} billDate
 * @param {Date} [today=new Date()]
 * @returns {number} never negative (future-dated bills count as 0)
 */
export function ageInDays(billDate, today = new Date()) {
    const a = Date.UTC(billDate.getFullYear(), billDate.getMonth(), billDate.getDate());
    const b = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
    return Math.max(0, Math.round((b - a) / DAY_MS));
}

/**
 * Bucket index (0..3) for an age. Unknown age (no usable bill date) goes to
 * the oldest bucket so it is never hidden from the chase list.
 * @param {?number} days
 * @returns {number}
 */
export function bucketIndex(days) {
    if (days === null || days === undefined || !Number.isFinite(days)) return AGING_BUCKETS.length - 1;
    return AGING_BUCKETS.findIndex(b => days <= b.max);
}

/**
 * The colour of a due (DIRECTION 3.1): ink ('') up to 30 days, amber ('warn') after 30, red
 * ('neg') after 90. An amount of ₹0 or less, or an unknown age, is always ink.
 * @param {?number} days
 * @param {number} amount
 * @returns {''|'warn'|'neg'}
 */
export function dueTone(days, amount) {
    if (!(Number(amount) > DUE_EPSILON) || days === null || days === undefined || !Number.isFinite(days)) return '';
    return days > LONG_OVERDUE_DAYS ? 'neg' : days > OVERDUE_DAYS ? 'warn' : '';
}

// The PARTY rule lives in utils/parties.js; these names stay for existing importers.
export { partyNameKey as normalizePartyName, pickPartyName, partyDisplayNames } from './parties.js';

/**
 * Phone stored on a bill, if any.
 * @param {Rec} bill
 * @returns {string}
 */
function billPhone(bill) {
    const p = bill.customerPhone || bill.phone || bill.mobile || '';
    return String(p).trim();
}

/**
 * @typedef {{key: string, name: string, phone: string, total: number, overdue: number, oldestDays: ?number, bucket: number, longOverdue: boolean,
 *   bills: Array<{id: *, billNumber: string, date: ?Date, days: ?number, bucket: number, due: number}>}} AgingParty
 */

/**
 * Age every open bill and group by party.
 * @param {Array<Rec>} bills Bills of ONE kind (receivables or payables)
 * @param {{today?: Date}} [opts]
 * @returns {{
 *   total: number, count: number, overdue: number, overdueCount: number,
 *   buckets: Array<{key: string, label: string, total: number, count: number}>,
 *   parties: Array<AgingParty>
 * }}
 */
export function buildAging(bills, { today = new Date() } = {}) {
    const buckets = AGING_BUCKETS.map(b => ({ key: b.key, label: b.label, total: 0, count: 0 }));
    /** @type {Map<string, Rec>} */
    const byKey = new Map();
    let total = 0;
    let count = 0;
    let overdue = 0;
    let overdueCount = 0;

    activeBills(bills).forEach(bill => {
        // BILL-DUE: 0 for cleared and voided bills (#75); SAMPLE bills owe nothing here
        const due = round2(outstandingDue(bill));
        if (!(due > DUE_EPSILON)) return;
        const date = billDateOf(bill);
        const days = date ? ageInDays(date, today) : null;
        const bucket = bucketIndex(days);

        buckets[bucket].total = round2(buckets[bucket].total + due);
        buckets[bucket].count++;
        total = round2(total + due);
        count++;
        const late = bucket > 0;
        if (late) {
            overdue = round2(overdue + due);
            overdueCount++;
        }

        const rawName = partyNameSpelling(bill.customerName);
        const key = partyNameKey(rawName);
        let party = byKey.get(key);
        if (!party) {
            party = { key, name: rawName, phone: '', total: 0, overdue: 0, oldestDays: 0, bucket: 0, longOverdue: false, bills: [], _latest: -Infinity, _names: new Map() };
            byKey.set(key, party);
        }
        // Most used spelling is the display name (pickPartyName); newest bill decides the phone
        const t = date ? date.getTime() : -Infinity;
        if (rawName) {
            const seen = party._names.get(rawName) || { count: 0, last: -Infinity };
            party._names.set(rawName, { count: seen.count + 1, last: Math.max(seen.last, t) });
        }
        if (t >= party._latest) {
            party._latest = t;
            if (billPhone(bill)) party.phone = billPhone(bill);
        } else if (!party.phone && billPhone(bill)) {
            party.phone = billPhone(bill);
        }
        party.total = round2(party.total + due);
        if (late) party.overdue = round2(party.overdue + due);
        party.bills.push({ id: bill.id, billNumber: String(bill.billNumber || ''), date, days, bucket, due });
    });

    const parties = /** @type {AgingParty[]} */ ([...byKey.values()].map(p => {
        // Oldest first; undated bills (unknown age) lead
        p.bills.sort((/** @type {Rec} */ a, /** @type {Rec} */ b) => (a.date ? a.date.getTime() : -Infinity) - (b.date ? b.date.getTime() : -Infinity));
        const oldest = p.bills[0];
        p.oldestDays = oldest.days;
        p.bucket = oldest.bucket;
        p.longOverdue = oldest.days === null || oldest.days > LONG_OVERDUE_DAYS;
        if (p._names.size) p.name = pickPartyName(p._names);
        delete p._latest;
        delete p._names;
        return p;
    }));

    return { total, count, overdue, overdueCount, buckets, parties };
}

/**
 * Dues groups (DUE-GROUP, D-114): each party by the age of its OLDEST open due, Recent (up to
 * `recentDays`), 1–3 months (more than `recentDays`, up to `longDays`) and Long pending (more than
 * `longDays`, or no usable date); Small (party total under ₹`smallBelow`, any age) overlaps them.
 * Settings › Aadhat › Dues by age (settings/app `dueGroups`); the defaults equal the aging buckets.
 */
export const DUE_GROUP_DEFAULTS = Object.freeze({ recentDays: OVERDUE_DAYS, longDays: LONG_OVERDUE_DAYS, smallBelow: 500 });
/** Whole numbers allowed for each setting [min, max]; Long pending must also be more than Recent (firestore.rules checks the same). */
export const DUE_GROUP_LIMITS = Object.freeze({ recentDays: [1, 365], longDays: [2, 730], smallBelow: [0, 100000] });
/** The chips on Dues, in order. */
export const DUE_GROUP_FILTERS = Object.freeze(['all', 'long', 'months', 'recent', 'small']);

/** @typedef {{recentDays: number, longDays: number, smallBelow: number}} DueGroupSettings */

/**
 * Checks typed (or stored) dues-group settings: blank = its default, else a whole number in its
 * range, and Long pending after more days than Recent.
 * @param {*} raw
 * @returns {{ok: true, value: DueGroupSettings} | {ok: false, field: 'recentDays'|'longDays'|'smallBelow'}}
 */
export function checkDueGroups(raw) {
    /** @type {Rec} */
    const value = {};
    for (const field of /** @type {Array<'recentDays'|'longDays'|'smallBelow'>} */ (['recentDays', 'longDays', 'smallBelow'])) {
        const v = raw?.[field];
        if (v === undefined || v === null || String(v).trim() === '') {
            value[field] = DUE_GROUP_DEFAULTS[field];
            continue;
        }
        const n = Number(v);
        const [min, max] = DUE_GROUP_LIMITS[field];
        if (!Number.isInteger(n) || n < min || n > max) return { ok: false, field };
        value[field] = n;
    }
    if (value.longDays <= value.recentDays) return { ok: false, field: 'longDays' };
    return { ok: true, value: /** @type {DueGroupSettings} */ (value) };
}

/**
 * The dues-group settings to use: the stored ones when valid, else the defaults.
 * @param {*} raw settings/app `dueGroups`
 * @returns {DueGroupSettings}
 */
export function normalizeDueGroups(raw) {
    const c = raw && typeof raw === 'object' ? checkDueGroups(raw) : null;
    return c && c.ok ? c.value : { ...DUE_GROUP_DEFAULTS };
}

/**
 * The age group of an oldest due (DUE-GROUP): 0..recentDays Recent, up to longDays 1–3 months,
 * after that (or unknown) Long pending.
 * @param {?number} days
 * @param {DueGroupSettings} [cfg]
 * @returns {'recent'|'months'|'long'}
 */
export function dueGroupOf(days, cfg = DUE_GROUP_DEFAULTS) {
    if (days === null || days === undefined || !Number.isFinite(days)) return 'long';
    if (days <= cfg.recentDays) return 'recent';
    return days <= cfg.longDays ? 'months' : 'long';
}

/**
 * Each party's group and Small flag, with every chip's count (parties) and total (Σ O1 / O2).
 * @param {Array<Rec>} parties buildAging() parties
 * @param {DueGroupSettings} [cfg]
 * @returns {{parties: Array<Rec>, counts: Record<string, number>, totals: Record<string, number>}}
 */
export function groupDueParties(parties, cfg = DUE_GROUP_DEFAULTS) {
    /** @type {Record<string, number>} */
    const counts = Object.fromEntries(DUE_GROUP_FILTERS.map(g => [g, 0]));
    /** @type {Record<string, number>} */
    const totals = Object.fromEntries(DUE_GROUP_FILTERS.map(g => [g, 0]));
    const out = (parties || []).map(p => {
        const group = dueGroupOf(p.oldestDays, cfg);
        const small = Number(p.total) < cfg.smallBelow;
        for (const g of ['all', group, ...(small ? ['small'] : [])]) {
            counts[g]++;
            totals[g] = round2(totals[g] + (Number(p.total) || 0));
        }
        return { ...p, group, small };
    });
    return { parties: out, counts, totals };
}

/**
 * Whether a grouped party is on a chip's list ('all' and unknown chips: everyone).
 * @param {Rec} party groupDueParties() party
 * @param {string} filter one of DUE_GROUP_FILTERS
 * @returns {boolean}
 */
export function inDueGroup(party, filter) {
    if (filter === 'small') return party.small === true;
    if (filter === 'long' || filter === 'months' || filter === 'recent') return party.group === filter;
    return true;
}

/**
 * The bills of the parties on a chip's list (the same PARTY key as buildAging); all for 'all'.
 * @param {Array<Rec>} bills
 * @param {Array<Rec>} grouped groupDueParties().parties built from these bills
 * @param {string} filter
 * @returns {Array<Rec>}
 */
export function dueGroupBills(bills, grouped, filter) {
    if (!DUE_GROUP_FILTERS.includes(filter) || filter === 'all') return bills || [];
    const keys = new Set((grouped || []).filter(p => inDueGroup(p, filter)).map(p => p.key));
    return (bills || []).filter(b => keys.has(partyNameKey(partyNameSpelling(b.customerName))));
}

/** Age used for sorting: unknown counts as oldest. */
const sortAge = (/** @type {Rec} */ p) => (p.oldestDays === null ? Infinity : p.oldestDays);

/**
 * Parties sorted by 'amount' (largest due first) or 'age' (oldest due first).
 * Ties fall back to the other measure, then name. Returns a new array.
 * @param {Array<Rec>} parties
 * @param {'amount'|'age'} [by='amount']
 * @returns {Array<Rec>}
 */
export function sortParties(parties, by = 'amount') {
    /** @type {(a: Rec, b: Rec) => number} */
    const byName = (a, b) => a.name.localeCompare(b.name);
    /** @type {(a: Rec, b: Rec) => number} */
    const byAmount = (a, b) => b.total - a.total;
    /** @type {(a: Rec, b: Rec) => number} */
    const byAge = (a, b) => sortAge(b) - sortAge(a);
    const order = by === 'age' ? [byAge, byAmount, byName] : [byAmount, byAge, byName];
    return [...(parties || [])].sort((a, b) => {
        for (const cmp of order) {
            const r = cmp(a, b);
            if (r) return r;
        }
        return 0;
    });
}

/**
 * Who to chase first: parties with an OVERDUE bill (oldest due older than 30 days), oldest
 * bucket first, then the biggest amount.
 * @param {Array<Rec>} parties
 * @param {number} [limit=5]
 * @returns {Array<Rec>}
 */
export function chaseFirst(parties, limit = 5) {
    return [...(parties || [])]
        .filter(p => p.bucket > 0)
        .sort((a, b) => (b.bucket - a.bucket) || (b.total - a.total) || (sortAge(b) - sortAge(a)))
        .slice(0, limit);
}

/**
 * Bills (any shape with a date) that fall in one bucket; all when key is falsy.
 * @param {Array<Rec>} bills
 * @param {?string} bucketKey
 * @param {Date} [today=new Date()]
 * @returns {Array<Rec>}
 */
export function filterBillsByBucket(bills, bucketKey, today = new Date()) {
    const idx = AGING_BUCKETS.findIndex(b => b.key === bucketKey);
    if (idx < 0) return bills || [];
    return (bills || []).filter(bill => {
        const date = billDateOf(bill);
        return bucketIndex(date ? ageInDays(date, today) : null) === idx;
    });
}
