// @ts-check
/**
 * @fileoverview Other money with a history (D-103, ACC-LINES, ACC-MERGE in docs/calculations.md):
 * a "Have or lent" / "Owe" entry of Money › Worth keeps dated lines (lent, got back, borrowed,
 * paid back, amount updated) after its opening amount. Pure: no DOM, no Firestore, no AppState.
 *
 * Stored in the entry (settings/accounts `accounts.<id>`): the opening stays `balance` (≥ 0),
 * `type` (its sign) and `asOf` (its day), exactly as entries were saved before D-103, so an old
 * entry reads as its opening line with nothing to migrate; `lines` is a list of
 * `{id, d, a, k, n?, by, bn?, t, f?}`: id, day 'YYYY-MM-DD', signed whole rupees (+ they owe us /
 * we have it, − we owe), kind, note, who recorded it (uid, name), when (ms) and, for lines moved
 * in by Merge, the old entry's name.
 * @module utils/other-money
 */

import { parseLocalDate, toLocalISODate } from './dates.js';
import { moneyText } from './money.js';

/** Most lines one entry keeps (firestore.rules: settings/accounts); the 30-entry cap is separate. */
export const MAX_ACCOUNT_LINES = 100;
/** Longest note on a line (firestore.rules). */
export const ACCOUNT_NOTE_MAX = 60;
const NAME_MAX = 40;
const AMOUNT_MAX = 1e10;

/**
 * ACC-LINES (D-104): the two buttons, the person's action seen from the business, and how each moves the balance
 * (+ the person owes the business more, − the business owes them more): `took` money from the business +,
 * `gave` money to the business −. The four kinds saved before D-104 keep their sign and read as one of the two:
 * `lent` (the business lent them) and `paid` (the business paid back) are Took; `got` (got back) and
 * `borrowed` (the business borrowed) are Gave.
 */
export const LINE_SIGN = Object.freeze({ took: 1, gave: -1, lent: 1, paid: 1, got: -1, borrowed: -1 });
/** Every stored kind: the buttons (and the older four), `set` (Update amount: the difference) and `open` (an opening moved in by Merge). */
export const LINE_KINDS = Object.freeze(['took', 'gave', 'lent', 'got', 'borrowed', 'paid', 'set', 'open']);
/** The buttons that add a line today. */
const NEW_KINDS = ['took', 'gave', 'set'];

/**
 * ACC-LINES (D-104): how a line reads in the history: 'took' / 'gave' (any older kind by its sign), 'set'
 * (Updated), 'open' (Opening; "from <name>" when merged in).
 * @param {string} kind a stored kind (accountLines)
 * @returns {'took'|'gave'|'set'|'open'}
 */
export function lineLabelKind(kind) {
    if (kind === 'set' || kind === 'open') return kind;
    return (LINE_SIGN[/** @type {keyof typeof LINE_SIGN} */ (kind)] ?? 1) > 0 ? 'took' : 'gave';
}

const dayOk = (/** @type {*} */ v) => typeof v === 'string' && !!parseLocalDate(v);
const whole = (/** @type {*} */ v) => Math.round(Number(v)) + 0; // + 0: no -0 (a decimal in Firestore)

/**
 * ACC-LINES: an entry's opening amount, signed: `balance` as saved before D-103, "Owe" negative.
 * @param {?{balance?: *, type?: string}} a
 * @returns {number}
 */
export function accountOpening(a) {
    const b = Math.round(Number(a?.balance) || 0);
    return (a?.type === 'liability' ? -b : b) + 0;
}

/**
 * ACC-LINES: the readable stored lines of an entry, oldest first (by day, then save time);
 * a line without a day or a whole amount is left out (it counts nowhere).
 * @param {*} lines
 * @returns {Array<{id: string, day: string, amount: number, kind: string, note: string, by: string, byName: string, at: number, from: string, raw: Object}>}
 */
export function accountLines(lines) {
    return (Array.isArray(lines) ? lines : [])
        .filter(l => l && typeof l === 'object' && dayOk(l.d) && Number.isFinite(Number(l.a)) && typeof l.a !== 'boolean' && l.a !== null && l.a !== '')
        .map((l, i) => ({
            id: String(l.id ?? ''), day: String(l.d), amount: whole(l.a), kind: LINE_KINDS.includes(l.k) ? l.k : 'set',
            note: typeof l.n === 'string' ? l.n : '', by: typeof l.by === 'string' ? l.by : '', byName: typeof l.bn === 'string' ? l.bn : '',
            at: typeof l.t === 'number' && Number.isFinite(l.t) ? l.t : 0, from: typeof l.f === 'string' ? l.f : '', raw: l, i
        }))
        // Same day and time: in the order saved (arrayUnion appends)
        .sort((x, y) => x.day.localeCompare(y.day) || x.at - y.at || x.i - y.i);
}

/**
 * ACC-LINES: the entry's balance = signed opening + every readable line. + they owe us / we have it, − we owe.
 * @param {?{balance?: *, type?: string, lines?: *}} a
 * @returns {number}
 */
export function accountBalance(a) {
    return accountLines(a?.lines).reduce((s, l) => s + l.amount, accountOpening(a)) + 0;
}

/**
 * ACC-LINES (D-104): which way a person's balance points, from the business's side: 'owes' (> 0, the person owes
 * the business), 'lent' (< 0, the person lent to the business: the business owes them) or 'settled' (0).
 * @param {number} balance
 * @returns {'owes'|'lent'|'settled'}
 */
export function accountDirection(balance) {
    return balance > 0 ? 'owes' : balance < 0 ? 'lent' : 'settled';
}

/**
 * ACC-LINES (D-104): entries are people unless saved as a plain "have" amount (`have: true`: bank, savings, gold),
 * or a bank book. A person's entry shows owes business / lent to business / settled and the Took / Gave buttons;
 * a plain amount keeps "as of <day>", the old-amount nudge and Update amount.
 * @param {?{have?: *, book?: *}} a
 * @returns {boolean}
 */
export function isPersonAccount(a) {
    return a?.have !== true && a?.book !== true;
}

/**
 * ACC-LINES: a line's amount with its sign, "+₹1,50,000" / "−₹6,50,000" / "₹0".
 * @param {number} amount
 * @returns {string}
 */
export function lineAmountText(amount) {
    return `${amount > 0 ? '+' : ''}${moneyText(amount, 'signed')}`;
}

/**
 * ACC-LINES: the day of the entry's last change: its opening day or a later line's.
 * @param {?{asOf?: *, lines?: *}} a
 * @returns {?string}
 */
export function accountLastDay(a) {
    const days = [dayOk(a?.asOf) ? String(a?.asOf).trim() : null, ...accountLines(a?.lines).map(l => l.day)].filter(Boolean);
    return days.length ? /** @type {string} */ (days.sort().pop()) : null;
}

/**
 * ACC-LINES: one new line from the sheet's form. `kind` 'took' or 'gave' (the amount is entered > 0 and
 * signed here) or 'set' (Update amount: `amount` is the size of the amount now, ≥ 0, in the entry's current
 * direction (owed stays owed); the line is the difference from `balance`). The day may not be after `today`;
 * the note is trimmed and cut.
 * @param {{kind: string, amount: *, day?: *, note?: *, uid: string, name?: *, now: number, id: string, balance?: number}} input
 * @param {string} [today] 'YYYY-MM-DD'
 * @returns {{line?: {id: string, d: string, a: number, k: string, n?: string, by: string, bn?: string, t: number}, error?: 'amount'|'day'|'same'|'who'}}
 */
export function newAccountLine({ kind, amount, day, note, uid, name, now, id, balance = 0 }, today = toLocalISODate(new Date())) {
    if (!uid) return { error: 'who' };
    const v = whole(amount);
    if (amount === '' || amount === null || amount === undefined || !Number.isFinite(v) || Math.abs(v) > AMOUNT_MAX) return { error: 'amount' };
    const d = day === undefined || day === null || day === '' ? today : String(day).trim();
    if (!dayOk(d) || d > today) return { error: 'day' };
    /** @type {number} */
    let a;
    if (kind === 'set') {
        const b = Math.round(Number(balance) || 0);
        if (v < 0) return { error: 'amount' };
        a = whole((b < 0 ? -v : v) - b);
        if (a === 0) return { error: 'same' };
    } else if (NEW_KINDS.includes(kind)) {
        if (v <= 0) return { error: 'amount' };
        a = whole(LINE_SIGN[/** @type {keyof typeof LINE_SIGN} */ (kind)] * v);
    } else return { error: 'amount' };
    /** @type {{id: string, d: string, a: number, k: string, n?: string, by: string, bn?: string, t: number}} */
    const line = { id: String(id), d, a, k: kind, by: String(uid), t: Math.round(now) };
    const n = String(note ?? '').trim().replace(/\s+/g, ' ').slice(0, ACCOUNT_NOTE_MAX).trim();
    if (n) line.n = n;
    const who = String(name ?? '').trim().slice(0, NAME_MAX).trim();
    if (who) line.bn = who;
    return { line };
}

/**
 * ACC-LINES: the entry's history, newest first, each row with the balance after it; the opening is the
 * oldest row ("Opening", its day the entry's `asOf`), shown while it is not 0 or when there is no line.
 * @param {?{balance?: *, type?: string, asOf?: *, lines?: *}} a
 * @returns {Array<{kind: string, id: ?string, day: ?string, amount: number, balance: number, note: string, byName: string, from: string, raw: ?Object}>}
 */
export function accountHistory(a) {
    const opening = accountOpening(a);
    const lines = accountLines(a?.lines);
    /** @type {Array<{kind: string, id: ?string, day: ?string, amount: number, balance: number, note: string, byName: string, from: string, raw: ?Object}>} */
    const rows = [];
    if (opening !== 0 || !lines.length) {
        rows.push({ kind: 'opening', id: null, day: dayOk(a?.asOf) ? String(a?.asOf).trim() : null, amount: opening, balance: opening, note: '', byName: '', from: '', raw: null });
    }
    let balance = opening;
    lines.forEach(l => {
        balance += l.amount;
        rows.push({ kind: l.kind, id: l.id, day: l.day, amount: l.amount, balance: balance + 0, note: l.note, byName: l.byName, from: l.from, raw: l.raw });
    });
    return rows.reverse();
}

/**
 * ACC-MERGE: the target entry's lines after "Merge into…": its own lines, then the source's opening (when
 * not 0) as an `open` line on its day (else `today`), then the source's lines, each moved one labelled with
 * the source's name (`f`; a line already moved keeps its first name). Net worth is unchanged: the target's
 * new balance = its old balance + the source's. Refused when the result would pass MAX_ACCOUNT_LINES.
 * @param {{name?: *, balance?: *, type?: string, asOf?: *, lines?: *}} source
 * @param {{lines?: *}} target
 * @param {{uid: string, name?: *, now: number, id: string, today?: string}} who the opening line's recorder and id
 * @returns {{lines?: Array<Object>, error?: 'full'|'book'}}
 */
export function mergedLines(source, target, { uid, name, now, id, today = toLocalISODate(new Date()) }) {
    if (/** @type {*} */ (source)?.book === true || /** @type {*} */ (target)?.book === true) return { error: 'book' };
    const from = String(source?.name ?? '').trim().slice(0, NAME_MAX);
    const own = Array.isArray(target?.lines) ? target.lines.slice() : [];
    /** @type {Array<Object>} */
    const moved = [];
    const opening = accountOpening(source);
    if (opening !== 0) {
        /** @type {Record<string, *>} */
        const line = { id: String(id), d: dayOk(source?.asOf) ? String(source?.asOf).trim() : today, a: opening, k: 'open', by: String(uid), t: Math.round(now), f: from };
        const who = String(name ?? '').trim().slice(0, NAME_MAX).trim();
        if (who) line.bn = who;
        moved.push(line);
    }
    accountLines(source?.lines).forEach(l => moved.push({ ...l.raw, f: l.from || from }));
    const lines = [...own, ...moved];
    if (lines.length > MAX_ACCOUNT_LINES) return { error: 'full' };
    return { lines };
}

/**
 * ACC-LINE-EDIT (D-104): one history line changed in place: the amount (entered without a sign; the line keeps its
 * own sign, so a Took stays + and a Gave −), its day (not after `today`) and its note. Its id, kind, save time and
 * "from" stay; `by` / `bn` become the person who edited it (firestore.rules check `by`). `{error: 'same'}` when
 * nothing changed.
 * @param {Record<string, *>} stored the line as stored
 * @param {{amount: *, day?: *, note?: *, uid: string, name?: *}} input
 * @param {string} [today] 'YYYY-MM-DD'
 * @returns {{line?: Object, error?: 'amount'|'day'|'same'|'who'}}
 */
export function editedLine(stored, { amount, day, note, uid, name }, today = toLocalISODate(new Date())) {
    if (!uid) return { error: 'who' };
    const v = whole(amount);
    if (amount === '' || amount === null || amount === undefined || !Number.isFinite(v) || v <= 0 || v > AMOUNT_MAX) return { error: 'amount' };
    const d = String(day ?? '').trim();
    if (!dayOk(d) || d > today) return { error: 'day' };
    const a = whole((Number(stored?.a) < 0 ? -1 : 1) * v);
    const n = String(note ?? '').trim().replace(/\s+/g, ' ').slice(0, ACCOUNT_NOTE_MAX).trim();
    if (a === whole(stored?.a) && d === stored?.d && n === (typeof stored?.n === 'string' ? stored.n : '')) return { error: 'same' };
    /** @type {Record<string, *>} */
    const line = { ...stored, d, a, by: String(uid) };
    if (n) line.n = n; else delete line.n;
    const who = String(name ?? '').trim().slice(0, NAME_MAX).trim();
    if (who) line.bn = who; else delete line.bn;
    return { line };
}

/**
 * ACC-LINE-EDIT: the opening changed in place (Edit on the Opening line): its size (≥ 0; the sign stays with the
 * entry's Type) and its day (not after `today`).
 * @param {{balance?: *, asOf?: *}} a the entry as stored
 * @param {{amount: *, day?: *}} input
 * @param {string} [today]
 * @returns {{balance?: number, asOf?: string, error?: 'amount'|'day'|'same'}}
 */
export function editedOpening(a, { amount, day }, today = toLocalISODate(new Date())) {
    const v = whole(amount);
    if (amount === '' || amount === null || amount === undefined || !Number.isFinite(v) || v < 0 || v > AMOUNT_MAX) return { error: 'amount' };
    const d = String(day ?? '').trim();
    if (!dayOk(d) || d > today) return { error: 'day' };
    if (v === whole(a?.balance) && d === a?.asOf) return { error: 'same' };
    return { balance: v, asOf: d };
}
