// @ts-check
/**
 * @fileoverview Customer / supplier name suggestions while billing (#139 phase 1, plan P3.B2):
 * the names already used on the bills loaded on this phone, matched in any spelling
 * (Latin or Devanagari, through the transliteration of utils/item-name-autofill.js),
 * and "Did you mean …?" for a new name close to a known one. Grouping and the shown
 * spelling stay PARTY (utils/parties.js); the loose spellings and honorifics are used
 * only for these suggestions, never to group bills. Pure: no DOM, Firestore or AppState.
 * @module utils/party-match
 */

import { nameWithoutPhone, partyDisplayNames, partyNameKey, partyNameSpelling } from './parties.js';
import { devanagariToLatin } from './item-name-autofill.js';
import { buildAging } from './aging.js';
import { billDateOf } from './history-filters.js';
import { isActiveBill } from './money.js';

const DEVANAGARI = /[\u0900-\u097F]/;
// Words of respect left out when comparing names for "Did you mean" ("Ramesh Ji" ~ "Ramesh")
const HONORIFICS = new Set(['ji', 'bhai', 'bhaiya', 'seth', 'sethji', 'sahab', 'saheb', 'shri', 'sri']);

/**
 * One word in a loose Latin spelling: "रमेश", "Ramesh" and "RAMESH" are "ramesh";
 * "Seeta" and "सीता" are "sita".
 * @param {*} word
 * @returns {string}
 */
export function looseWord(word) {
    const w = partyNameKey(word);
    const latin = DEVANAGARI.test(w) ? devanagariToLatin(w) : w;
    return latin.replace(/ph/g, 'f').replace(/w/g, 'v').replace(/z/g, 'j').replace(/q/g, 'k').replace(/ck/g, 'k')
        .replace(/[^a-z0-9]/g, '')
        .replace(/ee|ii/g, 'i').replace(/oo|uu/g, 'u')
        .replace(/([a-z])\1+/g, '$1');
}

/**
 * The loose words of a name.
 * @param {*} name
 * @returns {string[]}
 */
export function looseWords(name) {
    return partyNameKey(name).split(' ').map(looseWord).filter(Boolean);
}

/** The name in one loose run, honorifics left out (all kept when the name is only honorifics). */
function coreOf(/** @type {string[]} */ words) {
    const core = words.filter(w => !HONORIFICS.has(w));
    return (core.length ? core : words).join('');
}

/**
 * @typedef {{key: string, name: string, words: string[], core: string, last: number, count: number, due: number, dueBills: number}} PartyEntry
 * key: PARTY key; name: the spelling shown (the one used most); last: newest bill time (ms);
 * due: what is open on the party's loaded bills (the "Already owes" figure, PARTY)
 */

/**
 * The parties named on these bills, newest first (voided bills left out).
 * @param {?Array<?Rec>|undefined} bills
 * @param {{today?: Date, excludeId?: *}} [opts] excludeId: the bill being edited
 * @returns {PartyEntry[]}
 */
export function partyEntries(bills, { today = new Date(), excludeId = null } = {}) {
    const skip = excludeId === null || excludeId === undefined ? null : String(excludeId);
    const active = (bills || []).filter(b => isActiveBill(b) && (skip === null || String(b?.id) !== skip));
    /** @type {string[]} */
    const names = [];
    /** @type {Map<string, {last: number, count: number}>} */
    const seen = new Map();
    active.forEach(b => {
        const name = partyNameSpelling(b?.customerName ?? b?.supplierName);
        const key = partyNameKey(name);
        if (!key) return;
        names.push(name);
        const time = billDateOf(/** @type {Rec} */ (b))?.getTime() ?? 0;
        const info = seen.get(key) || { last: 0, count: 0 };
        seen.set(key, { last: Math.max(info.last, Number.isFinite(time) ? time : 0), count: info.count + 1 });
    });
    const dues = new Map(buildAging(/** @type {Bill[]} */ (active), { today }).parties.map(p => [p.key, p]));
    /** @type {PartyEntry[]} */
    const out = [];
    partyDisplayNames(names).forEach((name, key) => {
        const words = looseWords(name);
        const info = seen.get(key) || { last: 0, count: 0 };
        const due = dues.get(key);
        const open = due && due.total > 0 ? due : null;
        out.push({ key, name, words, core: coreOf(words), last: info.last, count: info.count, due: open ? open.total : 0, dueBills: open ? open.bills.length : 0 });
    });
    return out.sort((a, b) => b.last - a.last || b.count - a.count || a.name.localeCompare(b.name));
}

/**
 * The parties on purchases and sales together, for a name box that is not one bill's kind (Dues › Add due):
 * the same entries and order as partyEntries over all the bills, each with what they owe us on the sales
 * (owes) and what we owe them on the purchases (weOwe), kept apart; due is both, for "has a due".
 * @param {?Array<?Rec>|undefined} purchases
 * @param {?Array<?Rec>|undefined} sales
 * @param {{today?: Date}} [opts]
 * @returns {Array<PartyEntry & {owes: number, weOwe: number}>}
 */
export function duesPartyEntries(purchases, sales, opts = {}) {
    const owes = new Map(partyEntries(sales, opts).map(e => [e.key, e.due]));
    const weOwe = new Map(partyEntries(purchases, opts).map(e => [e.key, e.due]));
    return partyEntries([...(purchases || []), ...(sales || [])], opts).map(e => {
        const o = owes.get(e.key) || 0;
        const w = weOwe.get(e.key) || 0;
        return { ...e, owes: o, weOwe: w, due: o + w };
    });
}

/**
 * Suggestions for a typed name: every typed word starts a word of the party's name, in any
 * spelling ("sit" → Sita Devi, "सीता" → Sita Devi, "devi s" → Sita Devi). Newest first; the
 * party already typed exactly is not suggested.
 * @param {PartyEntry[]} entries partyEntries()
 * @param {*} typed
 * @param {{limit?: number}} [opts]
 * @returns {PartyEntry[]}
 */
export function matchParties(entries, typed, { limit = 5 } = {}) {
    const key = partyNameKey(typed);
    const words = looseWords(nameWithoutPhone(typed));
    if (!key || !words.length) return [];
    return (entries || [])
        .filter(e => e.key !== key && words.every(w => e.words.some(x => x.startsWith(w))))
        .slice(0, limit);
}

/**
 * Entries for names known only by their spelling (no bills loaded for them), e.g. a form's name list.
 * @param {Array<*>} names
 * @returns {PartyEntry[]}
 */
export function entriesFromNames(names) {
    /** @type {Map<string, PartyEntry>} */
    const out = new Map();
    (names || []).forEach(n => {
        const name = String(n ?? '').trim();
        const key = partyNameKey(name);
        if (!key || out.has(key)) return;
        const words = looseWords(name);
        out.set(key, { key, name, words, core: coreOf(words), last: 0, count: 0, due: 0, dueBills: 0 });
    });
    return [...out.values()];
}

/** Two loose words close enough to be one spoken word: the same, one starting the other (3+ letters), or 1–2 letters off. */
function wordDistance(/** @type {string} */ a, /** @type {string} */ b) {
    if (a === b) return 0;
    if (Math.min(a.length, b.length) >= 3 && (a.startsWith(b) || b.startsWith(a))) return 1;
    const max = Math.min(a.length, b.length) >= 6 ? 2 : Math.min(a.length, b.length) >= 4 ? 1 : 0;
    if (!max) return Infinity;
    const d = editDistance(a, b, max);
    return d > max ? Infinity : d + 1;
}

/**
 * Known parties for a spoken name (#498), closest first: any script ("रमेश" ~ "Ramesh bhai"), honorifics
 * left out, a word or two said of a longer name ("Ramesh" ~ "Ramesh Kumar") and small mishearings.
 * `sure` is set only when one party is an exact loose match and no other is close: never a guess.
 * @param {PartyEntry[]} entries
 * @param {*} spoken
 * @param {{limit?: number}} [opts]
 * @returns {{matches: Array<PartyEntry & {score: number}>, sure: ?PartyEntry}}
 */
export function rankPartyMatches(entries, spoken, { limit = 5 } = {}) {
    const words = looseWords(spoken).filter(w => !HONORIFICS.has(w));
    const core = words.join('');
    if (core.length < 2) return { matches: [], sure: null };
    /** @type {Array<PartyEntry & {score: number}>} */
    const scored = [];
    (entries || []).forEach(e => {
        if (!e?.core) return;
        let score = Infinity;
        if (e.core === core) score = 0;
        else {
            const own = e.words.filter(w => !HONORIFICS.has(w));
            const perWord = words.map(w => Math.min(...own.map(x => wordDistance(w, x))));
            if (perWord.every(Number.isFinite)) score = 1 + perWord.reduce((a, b) => a + b, 0) + (own.length > words.length ? 1 : 0);
            const whole = wordDistance(core, e.core);
            if (Number.isFinite(whole)) score = Math.min(score, 2 + whole);
        }
        if (Number.isFinite(score)) scored.push({ ...e, score });
    });
    scored.sort((a, b) => a.score - b.score || b.last - a.last || b.count - a.count || a.name.localeCompare(b.name));
    const exact = scored.filter(m => m.score === 0);
    const sure = exact.length === 1 && !scored.some(m => m.score > 0 && m.score <= 2) ? exact[0] : null;
    return { matches: scored.slice(0, limit), sure };
}

/**
 * Edit distance of two strings, or `max + 1` once it is over `max`.
 * @param {string} a
 * @param {string} b
 * @param {number} max
 * @returns {number}
 */
export function editDistance(a, b, max) {
    if (Math.abs(a.length - b.length) > max) return max + 1;
    let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
        const row = [i];
        let best = i;
        for (let j = 1; j <= b.length; j++) {
            row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
            best = Math.min(best, row[j]);
        }
        if (best > max) return max + 1;
        prev = row;
    }
    return prev[b.length];
}

const VOWELS = new Set(['a', 'e', 'i', 'o', 'u', 'y']);

/** Two loose spellings one slip apart: two letters next to each other swapped, one letter more or less, or other vowels. */
function oneSlipApart(/** @type {string} */ a, /** @type {string} */ b) {
    if (a.length === b.length) {
        let first = -1;
        let second = -1;
        for (let i = 0; i < a.length; i++) {
            if (a[i] === b[i]) continue;
            if (first < 0) first = i;
            else if (second < 0) second = i;
            else return false;
        }
        if (first < 0) return false;
        if (second === first + 1 && a[first] === b[second] && a[second] === b[first]) return true;
        return VOWELS.has(a[first]) && VOWELS.has(b[first]) && (second < 0 || (VOWELS.has(a[second]) && VOWELS.has(b[second])));
    }
    const [short, long] = a.length < b.length ? [a, b] : [b, a];
    if (long.length !== short.length + 1) return false;
    let i = 0;
    while (i < short.length && short[i] === long[i]) i++;
    for (let j = i; j < short.length; j++) if (short[j] !== long[j + 1]) return false;
    return true;
}

/**
 * How alike two party names look for "Same person?" on Dues and the Merge into… picker (D-119), or Infinity when
 * they don't: 0 the same name written differently (case, spaces, Hindi / English, honorifics: "Ramesh Kumar" ~
 * "रमेश कुमार" ~ "RameshKumar Ji"), 1 one name's words all in the other, starting with the same word ("Anil bhaiya"
 * ~ "Anil Bhaiya Aadhat"), 2 one slip apart (two letters swapped, one letter more or less, or other vowels:
 * "vishnu bhaiya" ~ "Vishun bhaiya"), from 4 letters. Never two names of one PARTY (they already are one).
 * A suggestion only: nothing is ever merged by itself.
 * @param {*} a
 * @param {*} b
 * @returns {number}
 */
export function partySimilarity(a, b) {
    return preparedSimilarity(prepareName(a), prepareName(b));
}

/**
 * @typedef {{key: string, words: string[], joined: string}} PreparedName
 * key: PARTY key; words: the loose words without honorifics (all of them when it is only honorifics); joined: those words in one run
 */

/** A name worked out once for partySimilarity (the comparisons only read these). */
function prepareName(/** @type {*} */ name) {
    const all = looseWords(nameWithoutPhone(name));
    const core = all.filter(w => !HONORIFICS.has(w));
    const words = core.length ? core : all;
    return { key: partyNameKey(name), words, joined: words.join('') };
}

/** partySimilarity of two prepared names. */
function preparedSimilarity(/** @type {PreparedName} */ a, /** @type {PreparedName} */ b) {
    if (!a.key || !b.key || a.key === b.key) return Infinity;
    if (a.joined.length < 3 || b.joined.length < 3) return Infinity;
    if (a.joined === b.joined) return 0;
    const [short, long] = a.words.length <= b.words.length ? [a.words, b.words] : [b.words, a.words];
    if (short[0] === long[0] && short.every(w => long.includes(w))) return 1;
    if (Math.min(a.joined.length, b.joined.length) >= 4 && oneSlipApart(a.joined, b.joined)) return 2;
    return Infinity;
}

/**
 * The stored key of a pair of parties ("Not the same", settings/app `notSameParties`): both PARTY keys, sorted, joined by "|".
 * @param {*} a
 * @param {*} b
 * @returns {string}
 */
export function partyPairKey(a, b) {
    return [partyNameKey(a), partyNameKey(b)].sort().join('|');
}

/**
 * "Same person?" on Dues (D-119): the two parties of the list whose names look most alike (partySimilarity), leaving
 * out the pairs told "Not the same"; on a tie the pair with more due. Null when no names look alike.
 * @param {Array<{key: string, name: string, total?: number}>} parties the parties listed
 * @param {Iterable<string>} [notSame] partyPairKey()s told "Not the same"
 * @returns {?{a: {key: string, name: string, total?: number}, b: {key: string, name: string, total?: number}, score: number}}
 */
export function likelyDuplicatePair(parties, notSame = []) {
    const skip = new Set(notSame || []);
    const memoKey = `${[...skip].sort().join('\n')}\n\n${(parties || []).map(p => `${p?.key}\t${p?.name}\t${p?.total}`).join('\n')}`;
    if (lastPair.key === memoKey) return lastPair.value;
    const value = findLikelyPair(parties, skip);
    lastPair.key = memoKey;
    lastPair.value = value;
    return value;
}

/** The last likelyDuplicatePair answer: Dues draws again on every data change, mostly with the same parties. */
const lastPair = { key: '', value: /** @type {*} */ (null) };

function findLikelyPair(/** @type {Array<{key: string, name: string, total?: number}>} */ parties, /** @type {Set<string>} */ skip) {
    const list = (parties || []).filter(p => p && p.key && p.name).map(p => ({ p, n: prepareName(p.name) }));
    /** @type {?{a: *, b: *, score: number, due: number}} */
    let best = null;
    const consider = (/** @type {*} */ x, /** @type {*} */ y) => {
        const score = preparedSimilarity(x.n, y.n);
        if (!Number.isFinite(score) || skip.has([x.n.key, y.n.key].sort().join('|'))) return;
        const due = Number(x.p.total || 0) + Number(y.p.total || 0);
        if (!best || score < best.score || (score === best.score && due > best.due)) best = { a: x.p, b: y.p, score, due };
    };
    // Only pairs that can look alike: the same first word (one name inside the other), or loose runs at most one
    // letter apart in length (the same run, or one slip): a few hundred parties stay quick on every redraw
    /** @type {Map<string, Array<*>>} */
    const byFirst = new Map();
    list.forEach(x => {
        const first = x.n.words[0] || '';
        if (!byFirst.has(first)) byFirst.set(first, []);
        /** @type {Array<*>} */ (byFirst.get(first)).push(x);
    });
    byFirst.forEach(group => {
        for (let i = 0; i < group.length; i++) for (let j = i + 1; j < group.length; j++) consider(group[i], group[j]);
    });
    const byLength = [...list].sort((x, y) => x.n.joined.length - y.n.joined.length);
    for (let i = 0; i < byLength.length; i++) {
        for (let j = i + 1; j < byLength.length && byLength[j].n.joined.length <= byLength[i].n.joined.length + 1; j++) {
            if ((byLength[i].n.words[0] || '') !== (byLength[j].n.words[0] || '')) consider(byLength[i], byLength[j]);
        }
    }
    const top = /** @type {?{a: *, b: *, score: number, due: number}} */ (best);
    if (!top) return null;
    // The one with more due first ("Anil Bhaiya Aadhat / Anil bhaiya"): usually the name to keep
    const [a, b] = Number(top.b.total || 0) > Number(top.a.total || 0) ? [top.b, top.a] : [top.a, top.b];
    return { a, b, score: top.score };
}

/**
 * The Merge into… picker (D-119): the other parties, the names most like `from` first (partySimilarity), then by
 * name; a typed search keeps the names whose words start with the typed words (any spelling, as matchParties).
 * @template {{key: string, name: string}} P
 * @param {P[]} parties
 * @param {*} from the party being merged
 * @param {*} [typed]
 * @returns {Array<P & {score: number}>}
 */
export function rankMergeTargets(parties, from, typed = '') {
    const fromKey = partyNameKey(from);
    const words = looseWords(typed);
    return (parties || [])
        .filter(p => p && p.key && p.key !== fromKey)
        .filter(p => !words.length || words.every(w => looseWords(p.name).some(x => x.startsWith(w))))
        .map(p => ({ ...p, score: partySimilarity(from, p.name) }))
        .sort((x, y) => (x.score === y.score ? 0 : x.score < y.score ? -1 : 1) || String(x.name).localeCompare(String(y.name)));
}

/**
 * "Did you mean …?": a known party whose name is close to a typed name that no bill uses
 * yet. Close = the same loose spelling (honorifics left out: "Ramesh Ji" ~ "Ramesh",
 * "Seeta" ~ "सीता"), one starting the other with at least 4 letters ("Ramesh" ~ "Ramesh
 * Kumar"), or at most 1 letter different (2 from 6 letters on). The closest wins, then the
 * newest. A warning only: the typed name is always kept when the user says so.
 * @param {PartyEntry[]} entries partyEntries()
 * @param {*} typed
 * @returns {?PartyEntry}
 */
export function closeParty(entries, typed) {
    const key = partyNameKey(typed);
    if (!key || (entries || []).some(e => e.key === key)) return null;
    const core = coreOf(looseWords(nameWithoutPhone(typed)));
    if (core.length < 3) return null;
    /** @type {?PartyEntry} */
    let best = null;
    let bestScore = Infinity;
    (entries || []).forEach(e => {
        const c = e.core;
        if (!c) return;
        const shorter = Math.min(c.length, core.length);
        let score;
        if (c === core) score = 0;
        else if (shorter >= 4 && (c.startsWith(core) || core.startsWith(c))) score = 1;
        else {
            const max = shorter >= 6 ? 2 : shorter >= 4 ? 1 : 0;
            if (!max) return;
            const d = editDistance(c, core, max);
            if (d > max) return;
            score = d;
        }
        if (score < bestScore) {
            best = e;
            bestScore = score;
        }
    });
    return best;
}
