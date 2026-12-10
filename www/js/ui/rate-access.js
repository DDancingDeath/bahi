/**
 * @fileoverview Rates they can see (Roles & access, D-079) for the signed-in role: which bill kinds' rates
 * show in Items & rates, item pages, charts and anomalies (seesRates), and in Billing and bills (billingSeesRates).
 * @module ui/rate-access
 */

import { AppState } from '../utils/state.js';
import { billingSeesRateKind, canSeeRateKind } from '../utils/role-access.js';

/** Bill kinds by the names the app uses for them (bill types, Items & rates fields, rate history fields). */
const KIND_OF = Object.freeze({
    purchase: 'purchase', retail: 'retail', sale: 'retail', wholesale: 'wholesale',
    rates: 'purchase', saleRates: 'retail', wholesaleRates: 'wholesale'
});

/**
 * The signed-in role sees this kind's rates (unknown kinds, e.g. a name change: yes).
 * @param {string} kind
 * @returns {boolean}
 */
export function seesRates(kind) {
    const k = KIND_OF[kind];
    return !k || canSeeRateKind(k, AppState.userRole, AppState.settings?.roleAccess);
}

/**
 * Billing (quick rates, usual rate, rate check) and bills (History, prints, shares): as seesRates once the owner
 * changed that kind's switch for the role (chosenKey); before that, every kind, as always.
 * @param {string} kind
 * @returns {boolean}
 */
export function billingSeesRates(kind) {
    const k = KIND_OF[kind];
    return !k || billingSeesRateKind(k, AppState.userRole, AppState.settings?.roleAccess);
}

/**
 * Billing's quick rates of an item for a kind, or none when the role doesn't see them.
 * @param {?Object|undefined} item
 * @param {'rates'|'saleRates'|'wholesaleRates'} field
 * @returns {Array<*>}
 */
export function billingRates(item, field) {
    const list = item?.[field];
    return billingSeesRates(field) && Array.isArray(list) ? list : [];
}
