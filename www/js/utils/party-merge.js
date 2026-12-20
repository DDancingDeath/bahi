// @ts-check
/**
 * @fileoverview Dues › a party's ⋯ › Merge into… (D-119): two names for the same person become one. Every bill of
 * the party (open and settled, purchases and sales, dues added on Dues) gets the other party's exact name, each as a
 * name-only bill edit with its edit record (#121); amounts, payments, dates, profit and stock stay as they are.
 * The quick fix for duplicate names; stable party ids are #139. Pure: no DOM, Firestore or AppState.
 * @module utils/party-merge
 */

import { partyNameKey, partyNameSpelling } from './parties.js';
import { isActiveBill } from './money.js';
import { billEditChanges, nextEditNumber } from './bill-edits.js';
import { nameNumber } from './party-contact.js';

/**
 * Bills renamed per transaction. Each bill is two writes (the bill, its edit record) and the rules of each read the
 * bill before and after it and its edit record: three document reads a bill, and Firestore allows 20 a transaction
 * (with the caller's profile and settings/app), so 5 bills (15 + 2) fit with room to spare.
 */
export const MERGE_CHUNK = 5;

/** Most names one Firestore `in` query may hold. */
export const SPELLINGS_PER_QUERY = 30;

/** Most "Not the same" pairs kept in settings/app (firestore.rules allows 100). */
export const NOT_SAME_MAX = 100;

/**
 * The exact names the party's bills may be stored under, to find them on the server (`customerName in …`): every
 * spelling on the loaded bills of that PARTY key, and the shown name with its case variants (older settled bills
 * outside the loaded history may use one of them).
 * @param {Array<?Rec>} bills the loaded bills (any lists)
 * @param {string} fromKey PARTY key of the party merged
 * @param {*} [shown] the name shown for it
 * @returns {string[]}
 */
export function mergeSpellings(bills, fromKey, shown = '') {
    /** @type {Set<string>} */
    const out = new Set();
    const add = (/** @type {*} */ v) => { if (typeof v === 'string' && v && partyNameKey(v) === fromKey) out.add(v); };
    (bills || []).forEach(b => add(b?.customerName));
    const name = partyNameSpelling(shown);
    if (partyNameKey(name) === fromKey) {
        add(name);
        add(name.toLowerCase());
        add(name.toUpperCase());
        add(name.toLowerCase().replace(/(^|\s)(\S)/g, (m, s, c) => s + c.toUpperCase()));
    }
    return [...out];
}

/**
 * What the merge does with a bill as the server has it now: 'rename' when it is still under the old name and not
 * deleted (voided); 'skip' otherwise (renamed already, by a try before or another phone, or deleted: a deleted bill
 * counts in nothing and never changes).
 * @param {?Rec|undefined} fresh
 * @param {string} fromKey
 * @returns {'rename'|'skip'}
 */
export function mergeStep(fresh, fromKey) {
    if (!fresh || !isActiveBill(fresh)) return 'skip';
    return partyNameKey(fresh.customerName) === fromKey && fromKey !== '' ? 'rename' : 'skip';
}

/**
 * The bill fields a merge writes (the name, the edit number, the app version) and the changes its edit record keeps
 * (customerName before → after, nothing else). A picked contact's old name "Ramesh - 9876543210" merged into a name
 * without that number keeps the number as the bill's `customerPhone` (D-123), when the bill has none, so its WhatsApp
 * chat and the Phone auto-fill still find it.
 * @param {Rec} fresh the bill as stored
 * @param {string} toName the other party's exact name
 * @param {number} clientVersion
 * @returns {{fields: {customerName: string, editCount: number, clientVersion: number, customerPhone?: string}, changes: ReturnType<typeof billEditChanges>}}
 */
export function mergeUpdate(fresh, toName, clientVersion) {
    const n = nextEditNumber(fresh);
    const number = nameNumber(fresh.customerName);
    const keep = number && !fresh.customerPhone && nameNumber(toName) !== number ? { customerPhone: number } : {};
    return {
        fields: { customerName: toName, editCount: n, clientVersion, ...keep },
        changes: billEditChanges(fresh, { ...fresh, customerName: toName })
    };
}

/**
 * The stored "Not the same" pairs (D-119, settings/app `notSameParties`), cleaned: strings with a "|", each once.
 * @param {*} list
 * @returns {string[]}
 */
export function notSameList(list) {
    return Array.isArray(list) ? [...new Set(list.filter(x => typeof x === 'string' && x.includes('|')))] : [];
}
