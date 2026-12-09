// @ts-check
/**
 * @fileoverview The phone's bottom bar (D-080): 4 pages the person chose, then More (fixed). The
 * choice is saved on their profile (`users/{uid}.navBar`, a short text the rules check); the owner may
 * save one as the shop default (`settings/app.navBar`), used by everyone without their own. A page the
 * person may no longer open is left out and its slot is filled from the defaults.
 * Pure: no DOM, Firestore or AppState.
 * @module utils/nav-bar
 */

import { PAGES } from './page-registry.js';

/** Pages on the bar at most; More comes after them. */
export const BAR_SLOTS = 4;

/** D-060: Billing · Today · History · Items · More. */
export const DEFAULT_BAR = Object.freeze(['billing', 'day', 'history', 'items']);

/** More's groups whose pages may go on the bar. */
const BAR_GROUPS = Object.freeze(['daily', 'money', 'manage']);

/**
 * Bar names shorter than the menu name (page element id → i18n key).
 * @type {Readonly<Object<string, string>>}
 */
const SHORT_LABELS = Object.freeze({ items: 'ui.nav.items_short' });

/**
 * Pages that may go on the bar: the shop's menu pages of the one page list (utils/page-registry.js, in the
 * More menu's order; Rentals and Settings stay off the bar). id = the page element id (also what BottomNav
 * marks), route = what nav.showTab opens, label = the menu name, short = the bar's name when shorter.
 * @typedef {{id: string, route: string, label: string, short?: string}} NavPage
 * @type {ReadonlyArray<Readonly<NavPage>>}
 */
export const NAV_PAGES = Object.freeze(PAGES
    .filter(p => BAR_GROUPS.includes(p.group))
    .map(p => Object.freeze({ id: p.tab, route: p.id, label: p.label, ...(SHORT_LABELS[p.tab] ? { short: SHORT_LABELS[p.tab] } : {}) })));

const BY_ID = new Map(NAV_PAGES.map(p => [p.id, p]));

/**
 * @param {string} id
 * @returns {?Readonly<NavPage>}
 */
export function navPage(id) {
    return BY_ID.get(id) || null;
}

/**
 * A stored bar ("billing,day,…" or a list) as known page ids, without repeats, at most BAR_SLOTS.
 * @param {*} raw
 * @returns {?string[]} null when nothing usable is stored
 */
export function parseNavBar(raw) {
    const list = typeof raw === 'string' ? raw.split(',') : Array.isArray(raw) ? raw : [];
    /** @type {string[]} */
    const out = [];
    for (const v of list) {
        const id = String(v).trim();
        if (BY_ID.has(id) && !out.includes(id)) out.push(id);
        if (out.length === BAR_SLOTS) break;
    }
    return out.length ? out : null;
}

/**
 * The text stored on the profile / shop settings (firestore.rules: 1–4 ids of a–z and '-', comma separated).
 * @param {ReadonlyArray<string>} ids
 * @returns {string}
 */
export function encodeNavBar(ids) {
    return (parseNavBar([...ids]) || [...DEFAULT_BAR]).join(',');
}

/**
 * The bar this person sees: their own choice, else the shop default, else DEFAULT_BAR; pages they
 * may not open are left out and their slots filled from the shop default, DEFAULT_BAR, then the menu order.
 * @param {{own?: *, shopDefault?: *, canOpen?: function(string): boolean}} p
 * @returns {string[]}
 */
export function resolveNavBar({ own, shopDefault, canOpen = () => true } = {}) {
    const shop = parseNavBar(shopDefault);
    const chosen = parseNavBar(own) || shop || [...DEFAULT_BAR];
    const out = chosen.filter(id => canOpen(id));
    const fill = [...(shop || []), ...DEFAULT_BAR, ...NAV_PAGES.map(p => p.id)];
    for (const id of fill) {
        if (out.length >= chosen.length) break;
        if (!out.includes(id) && canOpen(id)) out.push(id);
    }
    return out;
}

/**
 * Pages the person may add: those they may open that are not on the bar yet, in the menu order.
 * @param {ReadonlyArray<string>} bar
 * @param {function(string): boolean} [canOpen]
 * @returns {string[]}
 */
export function addablePages(bar, canOpen = () => true) {
    return NAV_PAGES.map(p => p.id).filter(id => !bar.includes(id) && canOpen(id));
}

/**
 * The list with one entry moved (drag or ▲▼); out-of-range moves leave it as it is.
 * @param {ReadonlyArray<string>} bar
 * @param {number} from
 * @param {number} to
 * @returns {string[]}
 */
export function moveInBar(bar, from, to) {
    const out = [...bar];
    if (from < 0 || from >= out.length || to < 0 || to >= out.length || from === to) return out;
    const [id] = out.splice(from, 1);
    out.splice(to, 0, id);
    return out;
}
