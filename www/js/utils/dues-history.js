// @ts-check
/**
 * @fileoverview Dues history (DUE-HIST, D-125): one line per change to a due, built from what the phone already holds —
 * the bills' `payments[]` (DUE-PAY: part or full payments, Mark as cleared / Clear due / Complete all due, write-offs,
 * advance adjustments, DUE-ADJUST), the dues added on Dues (DUE-ADD) and the old app's opening balances, bills marked
 * cleared without a payment, the deleted bills this phone loaded (VOID), today's cash-session legs of bills not loaded,
 * and the edit records (#121) the user chose to load (a bill edit that moved its due; Merge into…, D-119).
 * Used by Dues › a person › History and Dues › Activity, and by Today's Dues today rows (the same sums).
 * The sentence of each line is the "Dues changes" notification's (D-115, utils/due-change.js, push-sender Core.js)
 * without the person who did it: "Received ₹2,000 from Ramesh (cash) · ₹500 still due". Pure: no Firestore, no DOM.
 * @module utils/dues-history
 */

import { billTotal, countsInFigures, formatRupees, isActiveBill, isSampleRecord, isAddedDue, isOpeningBalance, isOpeningRecord, openingAmount, outstandingDue, readPayment, round2 } from './money.js';
import { billEntryParts, entryTime } from './due-payments.js';
import { addedDueDirection, addedDueMode, addedDueNote } from './added-dues.js';
import { billDayTime, parseAnyBillDate, toJsDate } from './dates.js';
import { partyNameKey, partyNameSpelling, pickPartyName } from './parties.js';
import { dueMoved } from './due-change.js';
import { t } from '../i18n/index.js';

/** Bill type → collection (the notification's `kind`) and list. */
const KIND = Object.freeze({ purchase: 'purchases', retail: 'retailSales', wholesale: 'wholesaleSales' });
const LIST = Object.freeze({ purchase: 'purchase', retail: 'sale', wholesale: 'sale' });

/** Activity's filters (chips): All, then Received (Sales) or Paid (Purchases), Cleared, Written off, Added, Edited, New due. */
export const DUES_HISTORY_FILTERS = Object.freeze(['all', 'received', 'paid', 'cleared', 'written_off', 'added', 'edited', 'new']);
/** Activity's periods (as History's presets). */
export const DUES_HISTORY_RANGES = Object.freeze(['today', 'week', 'month']);

/**
 * @typedef {Object} DuesEvent
 * @property {string} id unique key of the line
 * @property {string} action paid | cleared | written_off | added | opening | adjusted | bill_edited | edited | bill_deleted | deleted | merged | new_due
 * @property {string} kind purchases | retailSales | wholesaleSales
 * @property {string} billType purchase | retail | wholesale
 * @property {'purchase'|'sale'} list
 * @property {string} party the name on the bill
 * @property {number} at ms (NaN when unknown)
 * @property {number} amount
 * @property {number} cash money in / out in cash (payments and clears only)
 * @property {number} online money in / out online (payments and clears only)
 * @property {string} [method] cash | online | split
 * @property {?number} [left] the bill's due after a payment (null: unknown)
 * @property {number} [before] the due before an edit
 * @property {string} [from] Merge into…: the name merged away
 * @property {number} [count] Merge into…: bills moved
 * @property {?string} billId the bill to open ('' / null: none)
 * @property {string} billNo
 * @property {string} by who did it ('' when not recorded)
 * @property {string} [reason] write-off, edit or delete reason
 * @property {string} [mode] added due: cash | online | none
 * @property {string} [dir] added due: theyOwe | weOwe
 * @property {string} [note] added due's note
 * @property {string} [withBillNo] an advance used: the purchase bill's number
 * @property {boolean} [open] the bill can be opened (loaded and not deleted)
 * @property {boolean} [dayOnly] the bill has a day but no time
 */

const num = (/** @type {*} */ v) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
};

/** A recorded name, '' for none or a placeholder ("Unknown", "User", "N/A"). */
function nameOf(/** @type {*} */ v) {
    const s = String(v ?? '').trim();
    return !s || /^(unknown|user|n\/a)$/i.test(s) ? '' : s.slice(0, 200);
}

/** Cash / online / both. */
function methodOf(/** @type {number} */ cash, /** @type {number} */ online) {
    if (cash > 0.005 && online > 0.005) return 'split';
    if (online > 0.005) return 'online';
    if (cash > 0.005) return 'cash';
    return '';
}

/** A bill's number as shown ("" for an added due or an opening without one). */
function billNoOf(/** @type {Rec} */ bill) {
    return String(bill?.billNumber || bill?.billNo || '').trim();
}

/** Time of a stored stamp (ms, ISO, Timestamp, {seconds}), NaN when unknown. */
function stampMs(/** @type {*} */ v) {
    if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
    const d = toJsDate(v);
    return d ? d.getTime() : NaN;
}

/**
 * The bill's events from its own fields: how it began (an added due, an old-app opening, a new bill with a due),
 * each payments[] entry, and a mark-cleared without a payment.
 * @param {Rec} bill an active bill
 * @param {'purchase'|'retail'|'wholesale'} billType
 * @param {Map<string, string>} purchaseNos purchase id → bill number (an advance used on it)
 * @param {?Rec[]} [records] its loaded edit records (null: not loaded)
 * @returns {DuesEvent[]}
 */
function billEvents(bill, billType, purchaseNos, records = null) {
    const kind = KIND[billType];
    const list = LIST[billType];
    const party = String(bill.customerName || bill.supplierName || '').trim();
    const billId = bill.id != null ? String(bill.id) : '';
    const billNo = billNoOf(bill);
    const base = { kind, billType, list, party, billId, billNo, open: !!billId, cash: 0, online: 0 };
    /** @type {DuesEvent[]} */
    const out = [];
    const t0 = billDayTime(bill);
    // A bill dated by its day only: its lines show the day, not a time
    const dayOnly = !(typeof bill.timestamp === 'number' && bill.timestamp > 0) && /^\d{4}-\d{2}-\d{2}$|^\d{1,2}\/\d{1,2}\/\d{4}$/.test(String(bill.date || '').trim());
    if (isAddedDue(bill)) {
        out.push({
            ...base, id: `add:${kind}:${billId}`, action: 'added', at: t0, dayOnly, amount: round2(billTotal(bill)), by: nameOf(bill.createdByName),
            mode: addedDueMode(bill), dir: addedDueDirection(bill), note: addedDueNote(bill)
        });
    } else if (isOpeningBalance(bill)) {
        out.push({ ...base, id: `open:${kind}:${billId}`, action: 'opening', at: t0, dayOnly, amount: openingAmount(bill), by: '' });
    } else if (!isOpeningRecord(bill)) {
        // T15 / T16: a bill saved with a due still open (Activity › New due only; never a Dues change, D-115)
        const due = outstandingDue(bill);
        if (due > 0.005) out.push({ ...base, id: `new:${kind}:${billId}`, action: 'new_due', at: t0, dayOnly, amount: due, by: nameOf(bill.createdByName) });
    }

    const entries = Array.isArray(bill.payments) ? bill.payments : [];
    const parts = billEntryParts(bill);
    // The due after each entry, from the stored due back (DUE-PAY): each later entry gave its amount back and each later
    // loaded edit that moved the due (#121) its due before. A bill edited after an entry whose edits are not loaded:
    // unknown (no "still due" / "· cleared")
    const stored = readPayment(bill).due;
    const moves = (records || [])
        .map(r => ({ at: stampMs(r?.at), before: editDue(r?.fields, 'before'), after: editDue(r?.fields, 'after') }))
        .filter(m => Number.isFinite(m.at) && m.before !== null && m.after !== null && dueMoved(/** @type {number} */ (m.before), /** @type {number} */ (m.after)))
        .sort((a, b) => b.at - a.at);
    const lastEdit = num(bill.editCount) > 0 ? stampMs(bill.editedAt) : NaN;
    /** @type {Array<?number>} */
    const after = new Array(entries.length);
    let running = stored;
    let j = 0;
    for (let i = entries.length - 1; i >= 0; i--) {
        const t = entryTime(entries[i]);
        while (Number.isFinite(t) && j < moves.length && moves[j].at > t) {
            running = /** @type {number} */ (moves[j].before);
            j++;
        }
        after[i] = !records && Number.isFinite(lastEdit) && Number.isFinite(t) && lastEdit > t ? null : round2(running);
        const p = parts[i] || { cash: 0, online: 0, writeOff: 0 };
        running += p.cash + p.online + p.writeOff + (p.adjust || 0);
    }
    let settled = false;
    entries.forEach((entry, i) => {
        if (!entry || typeof entry !== 'object') return;
        const p = parts[i] || { cash: 0, online: 0, writeOff: 0 };
        const at = entryTime(entry);
        const id = `pay:${kind}:${billId}:${entry.id ? String(entry.id) : i}`;
        const by = nameOf(entry.recordedBy || entry.byName);
        if (p.writeOff > 0.005) {
            settled = true;
            out.push({ ...base, id, action: 'written_off', at, amount: p.writeOff, by, reason: String(entry.reason || '').trim() });
            return;
        }
        if ((p.adjust || 0) > 0.005) {
            const other = entry.with && entry.with !== 'advance' ? String(entry.with) : '';
            out.push({ ...base, id, action: 'adjusted', at, amount: round2(p.adjust || 0), by, left: after[i], ...(other ? { withBillNo: purchaseNos.get(other) || '' } : {}) });
            return;
        }
        const money = round2(p.cash + p.online);
        if (money <= 0.005) return;
        const clear = entry.settlesDue === true;
        if (clear) settled = true;
        out.push({
            ...base, id, action: clear ? 'cleared' : 'paid', at, amount: money, cash: round2(p.cash), online: round2(p.online),
            method: methodOf(p.cash, p.online), left: after[i], by
        });
    });
    // A bill marked cleared without a settling payment (older Mark as cleared; ST3's "Marked cleared")
    if (bill.cleared && !settled && Math.abs(stored) >= 0.005) {
        const marked = stampMs(bill.clearedAt);
        const last = entries.reduce((m, e) => Math.max(m, num(entryTime(e)) || 0), Number.isFinite(t0) ? t0 : 0);
        out.push({
            ...base, id: `mark:${kind}:${billId}`, action: 'cleared', at: Number.isFinite(marked) ? Math.max(marked, last) : last,
            amount: round2(Math.abs(stored)), by: nameOf(bill.clearedByName)
        });
    }
    return out;
}

/** The due an edit record shows before / after (payment.due, else the legacy dueAmount it recorded). */
function editDue(/** @type {Rec} */ fields, /** @type {'before'|'after'} */ side) {
    const p = fields?.payment?.[side];
    if (p && typeof p === 'object' && p.due !== undefined && p.due !== null) return num(p.due);
    if (fields?.dueAmount && fields.dueAmount[side] !== undefined && fields.dueAmount[side] !== null) return num(fields.dueAmount[side]);
    return null;
}

/** Whether an edit's reason is Merge into…'s for this name (in either language, D-119). */
export function isMergeEdit(/** @type {Rec} */ edit) {
    const name = edit?.fields?.customerName;
    if (!name || typeof name.after !== 'string') return false;
    // A name-only change (a picked contact's number may move to the phone, D-123) with Merge into…'s reason, in either
    // language: the phone loads only its own language's words, so both are written here as well
    if (Object.keys(edit?.fields || {}).some(k => k !== 'customerName' && k !== 'customerPhone')) return false;
    const reason = String(edit?.reason || '').trim();
    const to = name.after;
    return reason === `Merged into ${to}` || reason === `${to} में मिलाया`
        || ['en', 'hi'].some(l => t('ui.dues_merge.reason', { to }, /** @type {'en'|'hi'} */ (l)) === reason);
}

/**
 * Events from a bill's loaded edit records: a recorded due change (before → after) and Merge into….
 * @param {Rec} bill
 * @param {'purchase'|'retail'|'wholesale'} billType
 * @param {Rec[]} records
 * @returns {DuesEvent[]}
 */
function editEvents(bill, billType, records) {
    const kind = KIND[billType];
    const billId = bill.id != null ? String(bill.id) : '';
    const base = {
        kind, billType, list: LIST[billType], party: String(bill.customerName || '').trim(), billId, billNo: billNoOf(bill),
        open: isActiveBill(bill) && !!billId, cash: 0, online: 0
    };
    /** @type {DuesEvent[]} */
    const out = [];
    (records || []).forEach((r, i) => {
        if (!r || typeof r !== 'object') return;
        const at = stampMs(r.at);
        const by = nameOf(r.byName);
        const id = `edit:${kind}:${billId}:${r.n ?? i}`;
        if (isMergeEdit(r)) {
            out.push({ ...base, id, action: 'merged', at, amount: 0, by, from: String(r.fields.customerName.before || '').trim(), count: 1 });
            return;
        }
        const before = editDue(r.fields, 'before');
        const afterDue = editDue(r.fields, 'after');
        if (before === null || afterDue === null || !dueMoved(before, afterDue)) return;
        out.push({
            ...base, id, action: isAddedDue(bill) ? 'edited' : 'bill_edited', at, amount: round2(afterDue), before: round2(before), by,
            reason: String(r.reason || '').trim()
        });
    });
    return out;
}

/**
 * A deleted bill that still had a due (VOID; the notification's "deleted … with ₹X due").
 * @param {Rec} bill
 * @param {'purchase'|'retail'|'wholesale'} billType
 * @returns {?DuesEvent}
 */
function voidEvent(bill, billType) {
    if (!bill || isActiveBill(bill) || bill.cleared) return null;
    const due = readPayment(bill).due;
    if (!(due > 0.005)) return null;
    const kind = KIND[billType];
    const billId = bill.id != null ? String(bill.id) : '';
    return {
        id: `void:${kind}:${billId}`, action: isAddedDue(bill) ? 'deleted' : 'bill_deleted', kind, billType, list: LIST[billType],
        party: String(bill.customerName || '').trim(), at: stampMs(bill.voidedAt), amount: round2(due), cash: 0, online: 0,
        billId, billNo: billNoOf(bill), by: nameOf(bill.voidedByName), reason: String(bill.voidReason || '').trim(), open: false
    };
}

/** The key of a bill's edit records in the `edits` map: collection and id (edit count: a new edit needs a new read). */
export function editKey(/** @type {string} */ billType, /** @type {Rec} */ bill) {
    return `${KIND[/** @type {'purchase'} */ (billType)] || billType}:${bill?.id ?? ''}:${num(bill?.editCount)}`;
}

/**
 * Which bill types a list shows: Purchases; Sales = retail + wholesale (wholesale only for a role that sees it, O2).
 * @param {string} list purchase | sale | retail | wholesale
 * @param {boolean} [wholesale=true]
 * @returns {Array<'purchase'|'retail'|'wholesale'>}
 */
export function listTypes(list, wholesale = true) {
    if (list === 'purchase') return ['purchase'];
    if (list === 'retail') return ['retail'];
    if (list === 'wholesale') return wholesale ? ['wholesale'] : [];
    return wholesale ? ['retail', 'wholesale'] : ['retail'];
}

/**
 * Each person's display name on a list (PARTY): the spelling on most of their bills still owing (all their bills when none
 * owes), then the one with more capitals,
 * then the newest — the rule of the party rows on Dues (buildAging, pickPartyName) — so a line reads "whaid Miya
 * jamel" as the row does, whichever spelling its own bill has.
 * @param {Array<?Rec|undefined>} bills the list's bills (deleted ones too)
 * @returns {Map<string, string>} partyNameKey → display name
 */
export function partyDisplayMap(bills) {
    // The row counts the bills still owing; a person with none is named from all their bills
    const open = spellingMap((bills || []).filter(b => isActiveBill(b) && outstandingDue(b) > 0.005));
    const all = spellingMap(bills || []);
    all.forEach((name, key) => { if (!open.has(key)) open.set(key, name); });
    return open;
}

/** partyNameKey → pickPartyName over these bills' spellings. */
function spellingMap(/** @type {Array<?Rec|undefined>} */ bills) {
    /** @type {Map<string, Map<string, {count: number, last: number}>>} */
    const byKey = new Map();
    bills.forEach(b => {
        const name = partyNameSpelling(b?.customerName || b?.supplierName || '');
        const key = partyNameKey(name);
        if (!key) return;
        if (!byKey.has(key)) byKey.set(key, new Map());
        const spellings = /** @type {Map<string, {count: number, last: number}>} */ (byKey.get(key));
        const t = billDayTime(b);
        const seen = spellings.get(name) || { count: 0, last: -Infinity };
        spellings.set(name, { count: seen.count + 1, last: Math.max(seen.last, Number.isFinite(t) ? t : -Infinity) });
    });
    /** @type {Map<string, string>} */
    const out = new Map();
    byKey.forEach((spellings, key) => out.set(key, pickPartyName(spellings)));
    return out;
}

/**
 * The display name of a person on a list (partyDisplayMap), or the name as given when no loaded bill has it.
 * @param {{purchase?: Rec[], retail?: Rec[], wholesale?: Rec[]}} bills
 * @param {string} list purchase | sale | retail | wholesale
 * @param {*} name
 * @returns {string}
 */
export function partyDisplayName(bills, list, name) {
    const raw = partyNameSpelling(name);
    const key = partyNameKey(raw);
    if (!key) return raw;
    const own = listTypes(list).flatMap(type => (bills?.[type] || []).filter(b => partyNameKey(b?.customerName || b?.supplierName || '') === key));
    return partyDisplayMap(own).get(key) || raw;
}

/**
 * DUE-HIST: every line of the list, newest first.
 * @param {Object} src
 * @param {{purchase?: Rec[], retail?: Rec[], wholesale?: Rec[]}} src.bills the loaded bills (AppState)
 * @param {{purchase?: Rec[], retail?: Rec[], wholesale?: Rec[]}} [src.voided] the deleted bills loaded
 * @param {Object<string, Rec[]>|Map<string, Rec[]>} [src.edits] loaded edit records by editKey()
 * @param {Rec[]} [src.sessions] cash sessions whose due legs count (Today's: payments on bills not loaded)
 * @param {string} [src.list='sale'] purchase | sale | retail | wholesale
 * @param {boolean} [src.wholesale=true] the role sees wholesale
 * @param {?string} [src.party] partyNameKey(): one person only
 * @param {number} [src.from] inclusive (ms)
 * @param {number} [src.to] exclusive (ms)
 * @param {string} [src.partyName] one person's name as Dues shows it (their row): every line says it
 * @param {boolean} [src.hiddenWholesale] Activity on Sales for a role without Wholesale: the wholesale money in and new dues
 *   as one line each, with no names or bills (Today's T13 / T15 count wholesale for every role)
 * @returns {DuesEvent[]}
 */
export function duesHistory({ bills = {}, voided = {}, edits = {}, sessions = [], list = 'sale', wholesale = true, party = null, from = -Infinity, to = Infinity, partyName = '', hiddenWholesale = false }) {
    const types = listTypes(list, wholesale);
    const editsOf = (/** @type {string} */ key) => (edits instanceof Map ? edits.get(key) : /** @type {Rec} */ (edits)?.[key]) || null;
    /** @type {Map<string, string>} */
    const purchaseNos = new Map();
    (bills.purchase || []).forEach(b => { if (b?.id != null) purchaseNos.set(String(b.id), billNoOf(b)); });
    const mine = (/** @type {Rec} */ b) => party === null || party === undefined || partyNameKey(b?.customerName || b?.supplierName || '') === party;
    /** @type {DuesEvent[]} */
    let events = [];
    const seen = new Set();
    types.forEach(type => {
        (bills[type] || []).forEach(bill => {
            if (!bill || typeof bill !== 'object') return;
            // Each payment id once (a SAMPLE bill's too: its cash-session leg counts nowhere either)
            (Array.isArray(bill.payments) ? bill.payments : []).forEach((/** @type {Rec} */ e) => { if (e?.id) seen.add(String(e.id)); });
            if (!countsInFigures(bill)) return;
            if (!mine(bill)) return;
            const records = editsOf(editKey(type, bill));
            events.push(...billEvents(bill, type, purchaseNos, records));
            if (records) events.push(...editEvents(bill, type, records));
        });
        (voided[type] || []).forEach(bill => {
            if (!bill || isSampleRecord(bill) || !mine(bill)) return;
            const ev = voidEvent(bill, type);
            if (ev) events.push(ev);
            const records = editsOf(editKey(type, bill));
            if (records) events.push(...editEvents(bill, type, records));
        });
    });
    // Today's cash-session legs of bills this phone has not loaded (each payment id once, as dueEvents / T13–T14)
    (sessions || []).forEach(session => {
        (Array.isArray(session?.duePayments) ? session.duePayments : []).forEach((leg, i) => {
            const id = leg?.id ? String(leg.id) : `session:${session.id}:${i}`;
            if (seen.has(id)) return;
            seen.add(id);
            const billType = leg.billType === 'purchase' || leg.type === 'paid' ? 'purchase' : leg.billType === 'wholesale' ? 'wholesale' : 'retail';
            if (!types.includes(billType)) return;
            if (!mine({ customerName: leg.customer })) return;
            const cash = num(leg.cash !== undefined || leg.online !== undefined ? leg.cash : (leg.method === 'cash' ? leg.amount : 0));
            const online = num(leg.cash !== undefined || leg.online !== undefined ? leg.online : (leg.method === 'cash' ? 0 : leg.amount));
            const money = round2(cash + online);
            if (money <= 0.005) return;
            const at = entryTime(leg);
            events.push({
                id: `leg:${id}`, action: 'paid', kind: KIND[billType], billType, list: LIST[billType], party: nameOf(leg.customer),
                at: Number.isFinite(at) ? at : num(parseAnyBillDate(session.date)?.getTime()), amount: money, cash: round2(cash), online: round2(online),
                method: methodOf(cash, online), left: null, billId: leg.billId != null ? String(leg.billId) : '', billNo: String(leg.billNumber || ''),
                by: nameOf(leg.recordedBy), open: false
            });
        });
    });
    // Each person by the name Dues shows (their row), not the spelling on one bill
    const shown = partyName && party ? null
        : partyDisplayMap(types.flatMap(type => [...(bills[type] || []), ...(voided[type] || [])]));
    events.forEach(e => {
        if (!e.party) return;
        e.party = shown ? (shown.get(partyNameKey(e.party)) || partyNameSpelling(e.party)) : partyNameSpelling(partyName);
    });
    events = mergeMerges(events);
    if (hiddenWholesale && list === 'sale' && !wholesale && (party === null || party === undefined)) {
        const w = duesHistory({ bills: { wholesale: bills.wholesale || [] }, sessions, list: 'wholesale', from, to });
        events.push(...hiddenLines(w));
    }
    return events
        .filter(e => from === -Infinity && to === Infinity ? true : Number.isFinite(e.at) && e.at >= from && e.at < to)
        .sort((a, b) => (num(b.at) - num(a.at)) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
}

/**
 * Wholesale lines a role without Wholesale may not see, as one line for the money received and one for the new dues
 * (no names, no bills), so Activity still adds up to Today's T13 / T15.
 * @param {DuesEvent[]} w the wholesale lines of the period
 * @returns {DuesEvent[]}
 */
function hiddenLines(w) {
    const base = { kind: 'wholesaleSales', billType: 'wholesale', list: /** @type {'sale'} */ ('sale'), party: '', billId: '', billNo: '', by: '', open: false };
    const latest = (/** @type {DuesEvent[]} */ l) => l.reduce((m, e) => Math.max(m, num(e.at)), 0);
    /** @type {DuesEvent[]} */
    const out = [];
    const money = w.filter(e => matchesDuesFilter(e, 'received'));
    if (money.length) {
        const cash = round2(money.reduce((a, e) => a + num(e.cash), 0));
        const online = round2(money.reduce((a, e) => a + num(e.online), 0));
        out.push({ ...base, id: 'hidden:received', action: 'hidden_received', at: latest(money), amount: round2(cash + online), cash, online, method: methodOf(cash, online), count: money.length });
    }
    const fresh = w.filter(e => e.action === 'new_due');
    if (fresh.length) {
        out.push({ ...base, id: 'hidden:new', action: 'hidden_new', at: latest(fresh), amount: round2(fresh.reduce((a, e) => a + num(e.amount), 0)), cash: 0, online: 0, count: fresh.length });
    }
    return out;
}

/** One line per Merge into… (D-119): the bills it renamed (same old name, new name and person, within a minute). */
function mergeMerges(/** @type {DuesEvent[]} */ events) {
    /** @type {Map<string, DuesEvent>} */
    const groups = new Map();
    /** @type {DuesEvent[]} */
    const rest = [];
    events.forEach(e => {
        if (e.action !== 'merged') {
            rest.push(e);
            return;
        }
        const key = `${e.list}|${partyNameKey(e.from)}|${partyNameKey(e.party)}|${e.by}|${Math.floor(num(e.at) / 60000)}`;
        const g = groups.get(key);
        if (g) {
            g.count = (g.count || 1) + 1;
            g.at = Math.max(num(g.at), num(e.at));
            g.billId = '';
            g.billNo = '';
            g.open = false;
        } else {
            groups.set(key, { ...e });
        }
    });
    return [...rest, ...groups.values()];
}

/**
 * Money a line moved (cash + online; 0 for a write-off, an adjustment, a mark-cleared or a change).
 * @param {DuesEvent} e
 * @returns {number}
 */
export function movedMoney(e) {
    return round2(num(e?.cash) + num(e?.online));
}

/**
 * Whether a line is in an Activity filter. Received / Paid = money in / out on a due (payments and cash / online
 * clears: T13 / T14); Cleared = a clear, or a payment that ended the due; Added = an added due or an old-app opening;
 * Edited = a bill edit that moved its due, a changed or deleted added due, a deleted bill with a due, Merge into…;
 * New due = a bill saved in the period with a due still open (T15 / T16). All = every line but New due.
 * @param {DuesEvent} e
 * @param {string} filter
 * @returns {boolean}
 */
export function matchesDuesFilter(e, filter) {
    const money = (e.action === 'paid' || e.action === 'cleared' || e.action === 'hidden_received') && movedMoney(e) > 0.005;
    switch (filter) {
    case 'received': return money && e.list === 'sale';
    case 'paid': return money && e.list === 'purchase';
    case 'cleared': return e.action === 'cleared' || (e.action === 'paid' && e.left !== null && e.left !== undefined && e.left <= 0.005);
    case 'written_off': return e.action === 'written_off';
    case 'added': return e.action === 'added' || e.action === 'opening';
    case 'edited': return ['bill_edited', 'edited', 'bill_deleted', 'deleted', 'merged'].includes(e.action);
    case 'new': return e.action === 'new_due' || e.action === 'hidden_new';
    default: return e.action !== 'new_due' && e.action !== 'hidden_new';
    }
}

/**
 * What a filtered list adds up to: money moved for Received / Paid (= T13 / T14 for Today), the open due for New due
 * (= T15 / T16), the amounts for Cleared, Written off and Added; null where a sum means nothing (All, Edited).
 * @param {DuesEvent[]} events already filtered
 * @param {string} filter
 * @returns {?number}
 */
export function duesHistoryTotal(events, filter) {
    if (filter === 'received' || filter === 'paid') return round2((events || []).reduce((a, e) => a + movedMoney(e), 0));
    if (['new', 'cleared', 'written_off', 'added'].includes(filter)) return round2((events || []).reduce((a, e) => a + num(e.amount), 0));
    return null;
}

/**
 * The person's oldest open due on the list (ms; null when none or undated): History needs the loaded window to reach it.
 * @param {{purchase?: Rec[], retail?: Rec[], wholesale?: Rec[]}} bills
 * @param {string} list
 * @param {string} party partyNameKey()
 * @param {boolean} [wholesale=true]
 * @returns {?number}
 */
export function oldestOpenDue(bills, list, party, wholesale = true) {
    let oldest = Infinity;
    listTypes(list, wholesale).forEach(type => (bills[type] || []).forEach(b => {
        if (outstandingDue(b) <= 0.005 || partyNameKey(b.customerName || b.supplierName || '') !== party) return;
        const at = billDayTime(b);
        if (Number.isFinite(at) && at < oldest) oldest = at;
    }));
    return Number.isFinite(oldest) ? oldest : null;
}

/**
 * Bills whose edit records would add lines and are not loaded yet: edited bills (`editCount` > 0) of the list (one
 * person, or edited in the period: last edit `editedAt` in it, or never stamped, as a Merge into… rename). One read per
 * edit record (Σ `editCount`).
 * @param {Object} src
 * @param {{purchase?: Rec[], retail?: Rec[], wholesale?: Rec[]}} src.bills
 * @param {{purchase?: Rec[], retail?: Rec[], wholesale?: Rec[]}} [src.voided]
 * @param {Object<string, Rec[]>|Map<string, Rec[]>} [src.edits]
 * @param {string} [src.list]
 * @param {boolean} [src.wholesale]
 * @param {?string} [src.party]
 * @param {number} [src.from]
 * @returns {{items: Array<{billType: string, bill: Rec, key: string}>, reads: number}}
 */
export function editsToLoad({ bills = {}, voided = {}, edits = {}, list = 'sale', wholesale = true, party = null, from = -Infinity }) {
    const has = (/** @type {string} */ key) => (edits instanceof Map ? edits.has(key) : !!(/** @type {Rec} */ (edits)?.[key]));
    /** @type {Array<{billType: string, bill: Rec, key: string}>} */
    const items = [];
    let reads = 0;
    listTypes(list, wholesale).forEach(type => [...(bills[type] || []), ...(voided[type] || [])].forEach(bill => {
        const n = Math.trunc(num(bill?.editCount));
        if (n <= 0 || bill?.id == null || isSampleRecord(bill)) return;
        if (party !== null && party !== undefined && partyNameKey(bill.customerName || bill.supplierName || '') !== party) return;
        // Activity: bills edited in the period only (a merge sets no editedAt: its lines come from a person's History)
        if ((party === null || party === undefined) && !(stampMs(bill.editedAt) >= from)) return;
        const key = editKey(type, bill);
        if (has(key)) return;
        items.push({ billType: type, bill, key });
        reads += n;
    }));
    return { items, reads };
}

/** @type {Readonly<Object<string, {en: string, hi: string}>>} */
const METHODS = Object.freeze({
    cash: { en: 'cash', hi: 'नकद' },
    online: { en: 'online', hi: 'ऑनलाइन' },
    split: { en: 'cash + online', hi: 'नकद + ऑनलाइन' }
});

/**
 * The line's sentence, as the Dues changes notification (dueChangeText) says it without its "{who}" / "{who} ने":
 * "Received ₹2,000 from Ramesh (cash) · ₹500 still due" / "Ramesh से ₹2,000 लिए (नकद) · ₹500 बाकी".
 * @param {DuesEvent} e
 * @returns {{en: string, hi: string}}
 */
export function duesEventText(e) {
    const party = String(e?.party || '').trim();
    const enParty = party || 'Walk-in';
    const hiParty = party || 'सीधा ग्राहक';
    const money = (/** @type {*} */ v) => formatRupees(Number(v) || 0, { exact: true });
    const amount = money(e?.amount);
    const m = METHODS[/** @type {string} */ (e?.method)] || null;
    const enM = m ? ` (${m.en})` : '';
    const hiM = m ? ` (${m.hi})` : '';
    const pay = e?.list === 'purchase';
    const no = String(e?.billNo || '').trim();
    const enNo = no ? ` ${no}` : '';
    const left = Number(e?.left) || 0;
    const known = e?.left !== undefined && e?.left !== null;
    switch (e?.action) {
    case 'paid': {
        const enLeft = !known ? '' : left > 0.005 ? ` · ${money(left)} still due` : ' · cleared';
        const hiLeft = !known ? '' : left > 0.005 ? ` · ${money(left)} बाकी` : ' · चुकता';
        return pay
            ? { en: `Paid ${enParty} ${amount}${enM}${enLeft}`, hi: `${hiParty} को ${amount} दिए${hiM}${hiLeft}` }
            : { en: `Received ${amount} from ${enParty}${enM}${enLeft}`, hi: `${hiParty} से ${amount} लिए${hiM}${hiLeft}` };
    }
    case 'cleared':
        return { en: `Cleared ${enParty}'s due ${amount}${enM}`, hi: `${hiParty} का बकाया ${amount} चुकता किया${hiM}` };
    case 'written_off':
        return { en: `Wrote off ${enParty}'s ${amount} as loss`, hi: `${hiParty} के ${amount} नुकसान मानकर माफ़ किए` };
    case 'added':
        return pay
            ? { en: `Added a due: the shop owes ${enParty} ${amount}`, hi: `बकाया जोड़ा: दुकान पर ${hiParty} के ${amount} बाकी` }
            : { en: `Added a due: ${enParty} owes ${amount}`, hi: `बकाया जोड़ा: ${hiParty} को ${amount} देने हैं` };
    case 'opening':
        return { en: `Opening balance: ${enParty} ${amount}`, hi: `शुरुआती बाकी: ${hiParty} ${amount}` };
    case 'edited':
        return { en: `Changed ${enParty}'s added due ${money(e?.before)} → ${amount}`, hi: `${hiParty} का जोड़ा गया बकाया बदला: ${money(e?.before)} → ${amount}` };
    case 'deleted':
        return { en: `Deleted ${enParty}'s added due of ${amount}`, hi: `${hiParty} का जोड़ा गया बकाया ${amount} हटाया` };
    case 'adjusted': {
        const enLeft = known && left > 0.005 ? ` · ${money(left)} still due` : '';
        const hiLeft = known && left > 0.005 ? ` · ${money(left)} बाकी` : '';
        return { en: `Adjusted ${amount} of ${enParty}'s advance on a purchase bill${enLeft}`, hi: `${hiParty} के एडवांस से ${amount} खरीद बिल में काटे${hiLeft}` };
    }
    case 'bill_edited':
        return { en: `Edited ${enParty}'s bill${enNo}: due ${money(e?.before)} → ${amount}`, hi: `${hiParty} का बिल${enNo} बदला: बकाया ${money(e?.before)} → ${amount}` };
    case 'bill_deleted':
        return { en: `Deleted ${enParty}'s bill${enNo} with ${amount} due`, hi: `${hiParty} का बिल${enNo} हटाया (${amount} बाकी था)` };
    case 'merged': {
        const from = String(e?.from || '').trim();
        const bills = Math.max(1, Math.trunc(Number(e?.count)) || 1);
        return {
            en: `Merged ${from || enParty} into ${enParty} (${bills === 1 ? '1 bill' : `${bills} bills`})`,
            hi: `${from || hiParty} को ${hiParty} में मिलाया (${bills} बिल)`
        };
    }
    case 'hidden_received': {
        const n = Math.max(1, Math.trunc(Number(e?.count)) || 1);
        return { en: `Received ${amount} on wholesale bills${enM} · ${n === 1 ? '1 payment' : `${n} payments`}`, hi: `थोक बिलों पर ${amount} लिए${hiM} · ${n} भुगतान` };
    }
    case 'hidden_new': {
        const n = Math.max(1, Math.trunc(Number(e?.count)) || 1);
        return { en: `${n === 1 ? '1 new wholesale bill' : `${n} new wholesale bills`}: ${amount} due`, hi: `${n} नए थोक बिल: ${amount} बाकी` };
    }
    case 'new_due':
        return pay
            ? { en: `New bill${enNo} from ${enParty}: ${amount} to pay`, hi: `${hiParty} का नया बिल${enNo}: ${amount} देना है` }
            : { en: `New bill${enNo} for ${enParty}: ${amount} due`, hi: `${hiParty} का नया बिल${enNo}: ${amount} बाकी` };
    default:
        return { en: `Changed ${enParty}'s due`, hi: `${hiParty} का बकाया बदला` };
    }
}

/**
 * The fields a Dues changes notification of this line would carry (dueChangeText's input), for the parity check.
 * @param {DuesEvent} e
 * @param {string} who
 * @returns {Rec}
 */
export function asDueChange(e, who) {
    const action = ['opening', 'new_due', 'hidden_received', 'hidden_new'].includes(e.action) ? null : e.action;
    return {
        action, kind: e.kind, party: e.party, amount: e.amount, changedBy: who,
        ...(e.method ? { method: e.method } : {}), ...(e.left !== undefined && e.left !== null ? { left: e.left } : {}),
        ...(e.before !== undefined ? { before: e.before } : {}), ...(e.billNo ? { billNo: e.billNo } : {}),
        ...(e.from ? { from: e.from } : {}), ...(e.count ? { count: e.count } : {})
    };
}
