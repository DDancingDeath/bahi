/**
 * @fileoverview The signed-in person's areas (D-086): Aadhat on or off and their Rentals role, from their own
 * choice (users/{uid}.aadhat, .rentRole; AppState.profileAreas, set at sign-in) else their role's defaults
 * (settings/app.roleAccess). Worked out again when Roles & access changes.
 * @module ui/person-areas
 */

import { AppState } from '../utils/state.js';
import { personAreas } from '../utils/role-access.js';
import { pageOf } from '../utils/page-registry.js';

/** @type {{aadhat: boolean, rentals: ?string}} */
let current = { aadhat: true, rentals: null };

/**
 * The person's own choices, from their profile.
 * @param {?Object} data - users/{uid}
 * @returns {{aadhat: *, rentRole: *, hasRentRole: boolean}}
 */
export const profileAreas = (data) => ({ aadhat: data?.aadhat, rentRole: data?.rentRole ?? null, hasRentRole: !!data && 'rentRole' in data });

/** Works out the signed-in person's areas (after sign-in and whenever Roles & access changes). */
export function applyPersonAreas() {
    current = personAreas(AppState.userRole, AppState.profileAreas, AppState.settings?.roleAccess);
    return current;
}

/** Aadhat is on for the signed-in person (no profile read yet: yes). */
export const aadhatOn = () => !AppState.profileAreas || current.aadhat !== false;

/**
 * The signed-in person's own Rentals role ('manager' | 'member'), else null (the owner: see rentRoleOf).
 * @returns {?string}
 */
export const myRentRole = () => {
    if (!AppState.profileAreas) return AppState.rentRole ?? null;
    return current.rentals === 'owner' ? null : current.rentals;
};

/**
 * A page this person can't open because Aadhat is off for them: every page but Rentals and Settings.
 * @param {string} tab - page element id
 * @returns {boolean}
 */
export function aadhatBlocks(tab) {
    if (aadhatOn()) return false;
    const group = pageOf(tab)?.group;
    return group !== 'rentals' && group !== 'setup';
}
