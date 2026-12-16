// @ts-check
/**
 * @fileoverview "Dues changes" notifications (D-115): the owners hear of every change someone else makes to a due —
 * a payment (part or all), a clear (cash / online / written off as a loss), Complete all due, an added due added,
 * changed or deleted, an advance adjusted, a bill edit that changes its due, a bill with a due deleted. A new bill
 * saved with a due is not one (normal billing; Big bill covers large ones). One notification per action (a person's
 * dues cleared at once = one), never to the person who did it. Pure: the docs and their text; no Firestore / DOM.
 * @module utils/due-change
 */

import { formatRupees, round2 } from './money.js';

export const DUE_CHANGE_TYPE = 'due_change';
/** What happened: a payment, a whole-due clear, a write-off, an added due added / changed / deleted, an advance adjusted, a bill edited / deleted. */
export const DUE_CHANGE_ACTIONS = Object.freeze(['paid', 'cleared', 'written_off', 'added', 'edited', 'deleted', 'adjusted', 'bill_edited', 'bill_deleted', 'merged']);
/** @type {Readonly<Object<string, string>>} Bill collection → its Dues list. */
export const DUE_CHANGE_LISTS = Object.freeze({ purchases: 'purchase', retailSales: 'sale', wholesaleSales: 'sale' });

/**
 * The people to tell: every owner but the one who did it (D-115).
 * @param {Array<{id: string, role: string}>} users - getUsersForNotifications
 * @param {string} actorUid
 * @returns {string[]}
 */
export function dueChangeRecipients(users, actorUid) {
    return [...new Set((users || []).filter(u => u?.id && u.role === 'owner' && u.id !== actorUid).map(u => u.id))];
}

/**
 * Whether a due moved (more than half a paisa): an edit or a delete that changes nothing due is not a Dues change.
 * @param {number} before
 * @param {number} after
 * @returns {boolean}
 */
export function dueMoved(before, after) {
    return Math.abs(round2(Number(after) || 0) - round2(Number(before) || 0)) > 0.005;
}

/**
 * The party's name as on the bill (trimmed, at most 60 letters): a tap opens Dues on that party.
 * @param {*} name
 * @returns {string}
 */
function partyName(name) {
    return String(name ?? '').trim().replace(/\s+/g, ' ').slice(0, 60);
}

/**
 * Notification docs for one due change, one per owner but the doer.
 * @param {{eventId: string, action: string, kind: string, party: *, amount: number, left?: ?number, before?: ?number,
 *   method?: string, count?: number, billId?: string, billNo?: string, from?: string, date: string}} change
 * @param {string[]} recipientIds
 * @param {{uid: string, name: string}} actor
 * @param {Object} [stamps] - read, timestamp
 * @returns {Array<{id: string, data: Object}>}
 */
export function dueChangeDocs(change, recipientIds, actor, stamps = {}) {
    if (!change || !DUE_CHANGE_ACTIONS.includes(change.action) || !DUE_CHANGE_LISTS[change.kind] || !actor?.uid) return [];
    const eventKey = String(change.eventId || '').replace(/[^\w-]/g, '_').slice(0, 100);
    if (!eventKey) return [];
    const ids = [...new Set((recipientIds || []).filter(id => id && id !== actor.uid))];
    /** @type {Object<string, *>} */
    const data = {
        type: DUE_CHANGE_TYPE,
        action: change.action,
        kind: change.kind,
        party: partyName(change.party),
        amount: round2(Number(change.amount) || 0),
        date: String(change.date || '').slice(0, 40),
        changedBy: String(actor.name || '').slice(0, 200),
        changedByUserId: actor.uid
    };
    if (change.left !== undefined && change.left !== null) data.left = round2(Number(change.left) || 0);
    if (change.before !== undefined && change.before !== null) data.before = round2(Number(change.before) || 0);
    if (['cash', 'online', 'split'].includes(String(change.method))) data.method = change.method;
    if (Number(change.count) > 1) data.count = Math.trunc(Number(change.count));
    if (change.billId) data.billId = String(change.billId).slice(0, 60);
    if (change.billNo) data.billNo = String(change.billNo).slice(0, 40);
    // Merge into… (D-119): the name merged away; `party` is the name kept
    if (change.from) data.from = partyName(change.from);
    return ids.map(userId => ({
        id: `${eventKey}_${userId}`.replace(/[/\s]/g, '_'),
        data: { ...data, userId, eventKey, ...stamps }
    }));
}

/** @type {Readonly<Object<string, {en: string, hi: string}>>} */
const METHODS = Object.freeze({
    cash: { en: 'cash', hi: 'नकद' },
    online: { en: 'online', hi: 'ऑनलाइन' },
    split: { en: 'cash + online', hi: 'नकद + ऑनलाइन' }
});

/**
 * The bell's text (push-sender/Core.js says the same): "Ravi received ₹2,000 from Ramesh (cash) · ₹500 still due".
 * @param {*} n
 * @returns {{en: string, hi: string}}
 */
export function dueChangeText(n) {
    const who = String(n?.changedBy || '').trim();
    const enWho = who || 'Someone';
    const hiWho = who || 'किसी';
    const party = String(n?.party || '').trim();
    const enParty = party || 'Walk-in';
    const hiParty = party || 'सीधा ग्राहक';
    const money = (/** @type {*} */ v) => formatRupees(Number(v) || 0, { exact: true });
    const amount = money(n?.amount);
    const m = METHODS[n?.method] || null;
    const enM = m ? ` (${m.en})` : '';
    const hiM = m ? ` (${m.hi})` : '';
    const count = Math.trunc(Number(n?.count)) > 1 ? Math.trunc(Number(n.count)) : 0;
    const enN = count ? ` · ${count} dues` : '';
    const hiN = count ? ` · ${count} बकाया` : '';
    const pay = n?.kind === 'purchases';
    const no = String(n?.billNo || '').trim();
    const enNo = no ? ` ${no}` : '';
    const left = Number(n?.left) || 0;
    switch (n?.action) {
    case 'paid': {
        // `left` unknown (a payment found after a lost answer): neither "still due" nor "cleared"
        const known = n?.left !== undefined && n?.left !== null;
        const enLeft = !known ? '' : left > 0.005 ? ` · ${money(left)} still due` : ' · cleared';
        const hiLeft = !known ? '' : left > 0.005 ? ` · ${money(left)} बाकी` : ' · चुकता';
        return pay
            ? { en: `${enWho} paid ${enParty} ${amount}${enM}${enLeft}${enN}`, hi: `${hiWho} ने ${hiParty} को ${amount} दिए${hiM}${hiLeft}${hiN}` }
            : { en: `${enWho} received ${amount} from ${enParty}${enM}${enLeft}${enN}`, hi: `${hiWho} ने ${hiParty} से ${amount} लिए${hiM}${hiLeft}${hiN}` };
    }
    case 'cleared':
        return { en: `${enWho} cleared ${enParty}'s due ${amount}${enM}${enN}`, hi: `${hiWho} ने ${hiParty} का बकाया ${amount} चुकता किया${hiM}${hiN}` };
    case 'written_off':
        return { en: `${enWho} wrote off ${enParty}'s ${amount} as loss${enN}`, hi: `${hiWho} ने ${hiParty} के ${amount} नुकसान मानकर माफ़ किए${hiN}` };
    case 'added':
        return pay
            ? { en: `${enWho} added a due: the shop owes ${enParty} ${amount}`, hi: `${hiWho} ने बकाया जोड़ा: दुकान पर ${hiParty} के ${amount} बाकी` }
            : { en: `${enWho} added a due: ${enParty} owes ${amount}`, hi: `${hiWho} ने बकाया जोड़ा: ${hiParty} को ${amount} देने हैं` };
    case 'edited':
        return { en: `${enWho} changed ${enParty}'s added due ${money(n?.before)} → ${amount}`, hi: `${hiWho} ने ${hiParty} का जोड़ा गया बकाया बदला: ${money(n?.before)} → ${amount}` };
    case 'deleted':
        return { en: `${enWho} deleted ${enParty}'s added due of ${amount}`, hi: `${hiWho} ने ${hiParty} का जोड़ा गया बकाया ${amount} हटाया` };
    case 'adjusted': {
        const enLeft = left > 0.005 ? ` · ${money(left)} still due` : '';
        const hiLeft = left > 0.005 ? ` · ${money(left)} बाकी` : '';
        return { en: `${enWho} adjusted ${amount} of ${enParty}'s advance on a purchase bill${enLeft}`, hi: `${hiWho} ने ${hiParty} के एडवांस से ${amount} खरीद बिल में काटे${hiLeft}` };
    }
    case 'bill_edited':
        return { en: `${enWho} edited ${enParty}'s bill${enNo}: due ${money(n?.before)} → ${amount}`, hi: `${hiWho} ने ${hiParty} का बिल${enNo} बदला: बकाया ${money(n?.before)} → ${amount}` };
    case 'bill_deleted':
        return { en: `${enWho} deleted ${enParty}'s bill${enNo} with ${amount} due`, hi: `${hiWho} ने ${hiParty} का बिल${enNo} हटाया (${amount} बाकी था)` };
    case 'merged': {
        // Dues › Merge into… (D-119): "Ravi merged Anil bhaiya into Anil Bhaiya Aadhat (3 bills, ₹2,400)"
        const from = String(n?.from || '').trim();
        const bills = Math.max(1, Math.trunc(Number(n?.count)) || 1);
        return {
            en: `${enWho} merged ${from || enParty} into ${enParty} (${bills === 1 ? '1 bill' : `${bills} bills`}, ${amount})`,
            hi: `${hiWho} ने ${from || hiParty} को ${hiParty} में मिलाया (${bills} बिल, ${amount})`
        };
    }
    default:
        return { en: `${enWho} changed ${enParty}'s due`, hi: `${hiWho} ने ${hiParty} का बकाया बदला` };
    }
}

/**
 * Where a tap goes: Dues on that party, on the list of that bill (Purchases or Sales).
 * @param {*} n
 * @returns {{tab: string, filter: string, party: string}}
 */
export function dueChangeTarget(n) {
    return { tab: 'due', filter: DUE_CHANGE_LISTS[n?.kind] || 'sale', party: String(n?.party || '').trim() };
}
