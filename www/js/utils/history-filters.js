// @ts-check
/**
 * @fileoverview Pure helpers for the History screen filters (#160):
 * bill tab (Purchase / Sale; Sale = retail and wholesale sales, with a Type filter All / Retail / Wholesale;
 * the old Wholesale tab, F14, is Sale with Type = Wholesale), date-range presets in local (IST) time, search, and the
 * filter remembered for the session (the tab is remembered per device).
 * Nothing here touches the DOM, Firestore or AppState.
 * @module utils/history-filters
 */

import { toJsDate, parseLocalDate, formatDate, toLocalISODate } from './dates.js';
import { t } from '../i18n/index.js';
import { billTotal, hasBillAmount, sumMoney, outstandingDue } from './money.js';

export const HISTORY_TYPES = ['purchase', 'sale'];
/** The Sale tab's Type filter (2026-12-04): all sales, retail only or wholesale only. */
export const HISTORY_KINDS = ['all', 'retail', 'wholesale'];
export const HISTORY_PRESETS = ['all', 'today', 'yesterday', 'week', 'month', 'lastMonth', 'custom'];

export const DEFAULT_HISTORY_FILTER = Object.freeze({ type: 'purchase', kind: 'all', preset: 'all', from: '', to: '' });

/** sessionStorage key for the last History filter (dates). */
export const HISTORY_FILTER_KEY = 'aadhat.historyFilter';

/** localStorage key for the last History tab (remembered per device). */
export const HISTORY_TAB_KEY = 'aadhat.historyTab';

/** localStorage key for the Sale tab's Type filter (remembered per device, like the tab). */
export const HISTORY_KIND_KEY = 'aadhat.historySaleKind';

/** localStorage key for the History view, 'card' or 'table' (remembered per device). */
export const HISTORY_VIEW_KEY = 'aadhat.historyView';

/**
 * History tab for a stored or linked type. Old values: 'retail' is the Sale
 * tab, 'wholesale' (the old Wholesale tab) is Sale with Type = Wholesale
 * (see historyKindOf); 'all' / unknown fall back to Purchase.
 * @param {*} type
 * @returns {'purchase'|'sale'}
 */
export function normalizeHistoryTab(type) {
    if (type === 'sale' || type === 'retail' || type === 'wholesale') return 'sale';
    return 'purchase';
}

/**
 * The Sale Type a stored or linked tab value asks for: the old Wholesale tab is Type = Wholesale;
 * anything else asks for none (null: keep the current Type).
 * @param {*} type
 * @returns {?'wholesale'}
 */
export function historyKindOf(type) {
    return type === 'wholesale' ? 'wholesale' : null;
}

/**
 * @param {*} kind
 * @returns {'all'|'retail'|'wholesale'}
 */
export function normalizeHistoryKind(kind) {
    return HISTORY_KINDS.includes(kind) ? kind : 'all';
}

/**
 * How many History filters differ from their default (the filter button's badge): the period,
 * the Sale Type (only where it is shown) and "Show voided bills" when it shows some.
 * @param {{preset?: string, kind?: string}} filter - kind as shown (pass 'all' where the Type filter is hidden)
 * @param {{voidedOn?: boolean}} [o]
 * @returns {number}
 */
export function historyFilterCount(filter, o = {}) {
    return (filter?.preset && filter.preset !== DEFAULT_HISTORY_FILTER.preset ? 1 : 0)
        + (filter?.kind && filter.kind !== DEFAULT_HISTORY_FILTER.kind ? 1 : 0)
        + (o.voidedOn ? 1 : 0);
}

/** Earliest date a custom range may start (no business data before this). */
export const MIN_HISTORY_DATE = '2020-01-01';

/** Loading more than this many months older than the window needs a confirm. */
export const WIDE_LOAD_MONTHS = 3;

/**
 * Validate custom From/To inputs ('YYYY-MM-DD', either may be empty).
 * Rejects partially typed years (0002, 0202…), dates before 2020 and dates
 * after tomorrow, so a half-typed date never starts a big history read.
 * @param {string} from
 * @param {string} to
 * @param {Date} [now=new Date()]
 * @returns {{ok: true, from: string, to: string}|{ok: false, error: string}}
 */
export function validateCustomRange(from, to, now = new Date()) {
    const values = [String(from || '').trim(), String(to || '').trim()];
    if (!values[0] && !values[1]) return { ok: false, error: t('msg.history.pick_from_or_to') };
    const min = /** @type {Date} */ (parseLocalDate(MIN_HISTORY_DATE));
    const max = dayStart(now, 1);
    for (const v of values) {
        if (!v) continue;
        const d = parseLocalDate(v);
        if (!d) return { ok: false, error: t('msg.history.enter_valid_date') };
        if (d < min) return { ok: false, error: t('msg.history.before_2020') };
        if (d > max) return { ok: false, error: t('msg.history.future_date') };
    }
    return { ok: true, from: values[0], to: values[1] };
}

/**
 * Calendar months of history older than the loaded window that a range
 * starting at `fromMs` would need (0 = nothing to load).
 * @param {number|null} fromMs
 * @param {number} loadedFrom - window start ms; 0 = everything loaded
 * @returns {number}
 */
export function olderMonthsToLoad(fromMs, loadedFrom) {
    if (!loadedFrom || fromMs === null || fromMs === undefined || fromMs >= loadedFrom) return 0;
    const a = new Date(fromMs);
    const b = new Date(loadedFrom);
    return Math.max(1, (b.getFullYear() - a.getFullYear()) * 12 + (b.getMonth() - a.getMonth()));
}

/**
 * Bill date as a Date: numeric/Firestore `timestamp` first (what the history
 * window queries on), then `date` (ISO or legacy DD/MM/YYYY), then `createdAt`.
 * @param {Rec} bill
 * @returns {Date|null}
 */
export function billDateOf(bill) {
    if (!bill || typeof bill !== 'object') return null;
    for (const value of [bill.timestamp, bill.date, bill.createdAt]) {
        const d = toJsDate(value);
        if (d) return d;
    }
    return null;
}

/**
 * @param {Rec} bill
 * @returns {number|null} ms epoch, or null when the bill has no usable date
 */
export function billTimeMs(bill) {
    const d = billDateOf(bill);
    return d ? d.getTime() : null;
}

/**
 * Does a (type-tagged) history bill match the type filter?
 * 'sale' = retail and wholesale sales (the History Sale tab, V2 O-9; the page
 * leaves wholesale bills out for a role without Wholesale); 'all' = anything.
 * @param {{type?: string, isPurchase?: boolean}} bill
 * @param {string} type
 * @returns {boolean}
 */
export function matchesHistoryType(bill, type) {
    if (!bill) return false;
    const billType = bill.type || (bill.isPurchase ? 'purchase' : '');
    switch (type) {
        case 'purchase': return billType === 'purchase';
        case 'sale': return billType === 'retail' || billType === 'wholesale';
        case 'retail': return billType === 'retail';
        case 'wholesale': return billType === 'wholesale';
        default: return true;
    }
}

/**
 * @param {Date} d
 * @param {number} [offsetDays]
 * @returns {Date}
 */
const dayStart = (d, offsetDays = 0) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + offsetDays);

/**
 * Resolve a date preset to a half-open local-time range [from, to).
 * Weeks start on Monday. Custom dates are 'YYYY-MM-DD' (inclusive), either
 * side may be empty (open-ended) and reversed dates are swapped.
 * @param {string} preset
 * @param {Date} [now=new Date()]
 * @param {{from?: string, to?: string}} [custom]
 * @returns {{from: number|null, to: number|null}} ms epoch; null = unbounded
 */
export function resolveHistoryRange(preset, now = new Date(), custom = {}) {
    const today = dayStart(now);
    switch (preset) {
        case 'today':
            return { from: today.getTime(), to: dayStart(now, 1).getTime() };
        case 'yesterday':
            return { from: dayStart(now, -1).getTime(), to: today.getTime() };
        case 'week': {
            const sinceMonday = (today.getDay() + 6) % 7;
            return { from: dayStart(now, -sinceMonday).getTime(), to: dayStart(now, 1).getTime() };
        }
        case 'month':
            return {
                from: new Date(now.getFullYear(), now.getMonth(), 1).getTime(),
                to: new Date(now.getFullYear(), now.getMonth() + 1, 1).getTime()
            };
        case 'lastMonth':
            return {
                from: new Date(now.getFullYear(), now.getMonth() - 1, 1).getTime(),
                to: new Date(now.getFullYear(), now.getMonth(), 1).getTime()
            };
        case 'custom': {
            let a = parseLocalDate(custom.from || '');
            let b = parseLocalDate(custom.to || '');
            if (a && b && a > b) [a, b] = [b, a];
            return {
                from: a ? a.getTime() : null,
                to: b ? dayStart(b, 1).getTime() : null
            };
        }
        default:
            return { from: null, to: null };
    }
}

/**
 * The days History › Print / Share puts in the day book (D-044): the range shown, never past today;
 * "All dates" (or a range without a start) is one day, today or the range's last day.
 * @param {?{from: number|null, to: number|null}} range half-open, ms
 * @param {Date} [now]
 * @returns {{first: string, last: string}} ISO days, inclusive
 */
export function dayBookSpan(range, now = new Date()) {
    const iso = (/** @type {number} */ ms) => toLocalISODate(new Date(ms));
    const nowMs = now.getTime();
    const last = iso(range?.to === null || range?.to === undefined ? nowMs : Math.min(range.to - 1, nowMs));
    const first = range?.from === null || range?.from === undefined ? last : iso(range.from);
    return first > last ? { first, last: first } : { first, last };
}

/**
 * Is the bill inside the range? Bills without a date only show for "All dates".
 * @param {Rec} bill
 * @param {?{from: number|null, to: number|null}} range
 * @returns {boolean}
 */
export function isBillInRange(bill, range) {
    if (!range || (range.from === null && range.to === null)) return true;
    const t = billTimeMs(bill);
    if (t === null) return false;
    if (range.from !== null && t < range.from) return false;
    if (range.to !== null && t >= range.to) return false;
    return true;
}

/**
 * Item search text: NFC, trimmed, spaces collapsed, lower-case and without the nukta
 * (मज़दूरी = मजदूरी), as LABOUR_TYPE in utils/labour.js compares.
 * @param {*} s
 * @returns {string}
 */
export function normalizeItemSearch(s) {
    return String(s ?? '').normalize('NFC').replace(/\u093C/g, '').trim().replace(/\s+/g, ' ').toLowerCase();
}

/**
 * The catalogue's names per item for History search (2026-12-04): English name, Hindi name and any
 * aliases, normalized. Lines find their item by itemId, else by their stored English or Hindi name.
 * Built once per search.
 * @param {?Array<Rec>|undefined} items
 * @returns {{byId: Map<string, string>, byName: Map<string, string>}}
 */
export function itemSearchIndex(items) {
    const byId = new Map();
    const byName = new Map();
    (items || []).forEach(item => {
        if (!item?.id) return;
        const names = [item.name, item.hindiName, ...(Array.isArray(item.aliases) ? item.aliases : [])]
            .map(normalizeItemSearch).filter(Boolean);
        const text = names.join('\n');
        byId.set(item.id, text);
        names.forEach(n => { if (!byName.has(n)) byName.set(n, text); });
    });
    return { byId, byName };
}

/**
 * Does a bill line match the item search? Its stored name (the name when it was saved), or the
 * catalogue item's current English / Hindi name and aliases looked up by itemId.
 * @param {Rec} line
 * @param {string} q - normalizeItemSearch(term)
 * @param {?ReturnType<typeof itemSearchIndex>} index
 * @returns {boolean}
 */
function lineMatchesSearch(line, q, index) {
    const stored = normalizeItemSearch(line?.name || line?.item || '');
    if (stored.includes(q)) return true;
    if (!index) return false;
    const text = (line?.itemId && index.byId.get(line.itemId)) || index.byName.get(stored);
    return !!text && text.includes(q);
}

/**
 * Text search over bill number / customer / item names (case-insensitive). Item names also match
 * the catalogue item's names in both languages when `index` (itemSearchIndex) is given.
 * @param {Rec} bill
 * @param {string} term
 * @param {?ReturnType<typeof itemSearchIndex>} [index]
 * @returns {boolean}
 */
export function matchesHistorySearch(bill, term, index = null) {
    const q = String(term || '').trim().toLowerCase();
    if (!q) return true;
    const billNumber = bill.billNumber || (typeof bill.id === 'string' ? bill.id.substring(0, 8) : String(bill.id ?? ''));
    if (String(billNumber).toLowerCase().includes(q)) return true;
    if (bill.customerName && String(bill.customerName).toLowerCase().includes(q)) return true;
    const itemQ = normalizeItemSearch(term);
    return !!itemQ && Array.isArray(bill.items) && bill.items.some(item => lineMatchesSearch(item, itemQ, index));
}

/**
 * Filter by type, range and search, newest first.
 * @param {Array<Rec>} bills - type-tagged bills ({type: 'purchase'|'retail'|'wholesale'})
 *   ('all' type = no type filter, used by Wholesale › History)
 * @param {{type?: string, range?: ?{from: number|null, to: number|null}, search?: string, items?: ?Array<Rec>}} filter
 *   items: the item catalogue, so a search finds lines by the item's names in both languages
 * @returns {Array<Rec>} new array
 */
export function filterHistoryBills(bills, { type = 'all', range = null, search = '', items = null } = {}) {
    const timeOf = (/** @type {Rec} */ b) => billTimeMs(b) ?? 0;
    const index = String(search || '').trim() && items ? itemSearchIndex(items) : null;
    return (bills || [])
        .filter(b => matchesHistoryType(b, type) && isBillInRange(b, range) && matchesHistorySearch(b, search, index))
        .sort((a, b) => timeOf(b) - timeOf(a));
}

/**
 * H-TOTAL: the ₹ total of the bills a History list shows (the caller passes the
 * counted ones: no voided bills, no old-app carried dues). Σ BILL-TOTAL;
 * `unknown` = bills with no amount (not in the total, #80); `due` = their open dues (BILL-DUE, U-73).
 * @param {Array<Rec>} bills
 * @returns {{count: number, total: number, unknown: number, due: number}}
 */
export function historyListTotal(bills) {
    const list = bills || [];
    const known = list.filter(b => hasBillAmount(b));
    return { count: list.length, total: sumMoney(known, billTotal), unknown: list.length - known.length, due: sumMoney(list, outstandingDue) };
}

/**
 * The date group of a bill time (2026-12-04), for the group headers of both History views: Today, Yesterday,
 * This week (from Monday, as the This week preset), This month, then each earlier month of this year
 * ("Nov 2026") and each earlier year ("2025"). Local (IST) calendar days. A bill with no date is in 'none'.
 * @param {Date} [now=new Date()]
 * @returns {(ms: ?number) => {key: string, label: string}}
 */
export function historyGrouper(now = new Date()) {
    const today = dayStart(now).getTime();
    const yesterday = dayStart(now, -1).getTime();
    const week = /** @type {number} */ (resolveHistoryRange('week', now).from);
    const month = /** @type {number} */ (resolveHistoryRange('month', now).from);
    const year = now.getFullYear();
    const fixed = {
        today: { key: 'today', label: t('ui.history.today') },
        yesterday: { key: 'yesterday', label: t('ui.history.yesterday') },
        week: { key: 'week', label: t('ui.history.week') },
        month: { key: 'month', label: t('ui.history.month') },
        none: { key: 'none', label: t('ui.history.bad_date') }
    };
    /** @type {Map<string, {key: string, label: string}>} */
    const older = new Map();
    return (ms) => {
        if (ms === null || ms === undefined || !Number.isFinite(ms)) return fixed.none;
        if (ms >= today) return fixed.today;
        if (ms >= yesterday) return fixed.yesterday;
        if (ms >= week) return fixed.week;
        if (ms >= month) return fixed.month;
        const d = new Date(ms);
        const key = d.getFullYear() === year ? `m${d.getMonth()}` : `y${d.getFullYear()}`;
        let group = older.get(key);
        if (!group) {
            group = { key, label: key[0] === 'm' ? formatDate(ms, 'month') : String(d.getFullYear()) };
            older.set(key, group);
        }
        return group;
    };
}

/**
 * H-TOTAL per date group of a newest-first list: each group's label and its count, ₹ total and due.
 * @param {Array<Rec>} bills
 * @param {(bill: Rec) => {key: string, label: string}} groupOf
 * @returns {Map<string, {label: string, sum: {count: number, total: number, unknown: number, due: number}}>}
 */
export function historyGroupTotals(bills, groupOf) {
    /** @type {Map<string, {label: string, bills: Array<Rec>}>} */
    const byKey = new Map();
    for (const bill of bills || []) {
        const g = groupOf(bill);
        const entry = byKey.get(g.key);
        if (entry) entry.bills.push(bill);
        else byKey.set(g.key, { label: g.label, bills: [bill] });
    }
    return new Map([...byKey].map(([key, g]) => [key, { label: g.label, sum: historyListTotal(g.bills) }]));
}

/**
 * Validate a restored filter into a complete one.
 * @param {*} value - object or JSON string (e.g. from sessionStorage)
 * @returns {{type: string, kind: string, preset: string, from: string, to: string}}
 */
export function normalizeHistoryFilter(value) {
    let obj = value;
    if (typeof value === 'string') {
        try { obj = JSON.parse(value); } catch { obj = null; }
    }
    if (!obj || typeof obj !== 'object') return { ...DEFAULT_HISTORY_FILTER };
    const isoOrEmpty = (/** @type {*} */ s) => {
        const d = typeof s === 'string' ? parseLocalDate(s) : null;
        return d && d >= /** @type {Date} */ (parseLocalDate(MIN_HISTORY_DATE)) ? s : '';
    };
    return {
        type: normalizeHistoryTab(obj.type),
        kind: HISTORY_KINDS.includes(obj.kind) ? obj.kind : (historyKindOf(obj.type) || DEFAULT_HISTORY_FILTER.kind),
        preset: HISTORY_PRESETS.includes(obj.preset) ? obj.preset : DEFAULT_HISTORY_FILTER.preset,
        from: isoOrEmpty(obj.from),
        to: isoOrEmpty(obj.to)
    };
}

/**
 * Short label for the active range, e.g. "1 Oct 2026 – 22 Oct 2026" (DATE-TEXT).
 * @param {{from: number|null, to: number|null}} range
 * @returns {string}
 */
export function formatHistoryRange(range) {
    if (!range || (range.from === null && range.to === null)) return '';
    const fmt = (/** @type {number} */ ms) => formatDate(ms);
    const from = range.from !== null ? fmt(range.from) : '…';
    const to = range.to !== null ? fmt(range.to - 1) : '…';
    return from === to ? from : `${from} – ${to}`;
}
