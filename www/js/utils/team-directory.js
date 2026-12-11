// @ts-check
/**
 * @fileoverview The team directory, `settings/team` (#87): names and roles of the
 * approved people, written by the owner's phone from the profiles it reads. Managers
 * read this one document (App health device names, notification fan-out) instead of
 * every profile, so emails and other profile fields stay owner-only.
 * Pure: no Firestore, AppState or DOM.
 * @module utils/team-directory
 */

const ROLES = ['owner', 'manager', 'staff'];
const GONE = ['pending', 'rejected', 'disabled'];

/** A profile that may use the shop: a known role and not pending, rejected or removed. */
export const isTeamMember = (/** @type {?Rec|undefined} */ u) => !!u && ROLES.includes(u.role) && !GONE.includes(u.status);

/**
 * The directory document for these profiles. A person's own Aadhat choice (D-086, `users/{uid}.aadhat`)
 * is kept as `aadhat` when they made one, so a phone sending a notification can leave out someone with
 * Aadhat off (D-101).
 * @param {Array<{id: string, name?: string, role?: string, status?: string, aadhat?: *}>} users
 * @returns {{people: Object<string, {name: string, role: string, aadhat?: boolean}>}}
 */
export function buildTeamDirectory(users) {
    /** @type {Object<string, {name: string, role: string, aadhat?: boolean}>} */
    const people = {};
    (users || []).filter(u => u && u.id && isTeamMember(u))
        .sort((a, b) => String(a.id).localeCompare(String(b.id)))
        .forEach(u => {
            people[u.id] = { name: String(u.name || '').slice(0, 100), role: /** @type {string} */ (u.role),
                ...(typeof u.aadhat === 'boolean' ? { aadhat: u.aadhat } : {}) };
        });
    return { people };
}

/**
 * The directory as the list the pages use: `[{ id, name, role }]`, plus `aadhat` when the person chose it.
 * @param {?Rec|undefined} doc
 * @returns {Array<{id: string, name: string, role: string, aadhat?: boolean}>}
 */
export function teamPeople(doc) {
    const people = doc && typeof doc.people === 'object' && doc.people ? doc.people : {};
    return Object.entries(people)
        .filter(([, p]) => p && ROLES.includes(p.role))
        .map(([id, p]) => ({ id, name: String(p.name || ''), role: p.role, ...(typeof p.aadhat === 'boolean' ? { aadhat: p.aadhat } : {}) }));
}

/**
 * True when two directories list the same people with the same names and roles.
 * @param {?Rec|undefined} a
 * @param {?Rec|undefined} b
 * @returns {boolean}
 */
export function sameTeam(a, b) {
    const key = (/** @type {?Rec|undefined} */ d) => JSON.stringify(teamPeople(d).sort((x, y) => x.id.localeCompare(y.id)));
    return key(a) === key(b);
}
