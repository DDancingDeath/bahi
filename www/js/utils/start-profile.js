// @ts-check
/**
 * @fileoverview The profile read at start-up (D-097). The first screen waited for the server's copy of
 * the signed-in person's profile on every open, so on mobile data the start waited seconds for one
 * document this phone already had. Now it waits up to PROFILE_SERVER_WAIT_MS; then it opens with the
 * phone's copy when that copy lets the person in, and the server's copy still arrives: if it changes
 * what the start decided (status, role, Aadhat / Rentals), the app opens again with it.
 * @module utils/start-profile
 */

/** @typedef {{[key: string]: any}} ProfileData */
/** @typedef {{exists: boolean, data?: ProfileData, fromCache?: boolean}} ProfileDoc */

/** How long the start waits for the server's profile before it uses this phone's copy (ms). */
export const PROFILE_SERVER_WAIT_MS = 3000;

const NOT_IN = new Set(['pending', 'rejected', 'disabled']);

/**
 * A copy the start may open with: it exists and lets the person in. A pending, refused or removed
 * copy is always checked with the server first (it may be stale).
 * @param {?ProfileDoc} doc
 * @returns {boolean}
 */
export const usableCachedProfile = (doc) => !!doc?.exists && !NOT_IN.has(doc.data?.status);

/**
 * Whether the server's profile changes what the start decided from the phone's copy.
 * @param {?ProfileData} seen the profile data the start used
 * @param {?ProfileDoc} server
 * @returns {boolean}
 */
export function startProfileChanged(seen, server) {
    if (!server?.exists) return true;
    /** @type {ProfileData} */
    const a = seen || {};
    /** @type {ProfileData} */
    const b = server.data || {};
    return a.status !== b.status
        || (a.role || 'staff') !== (b.role || 'staff')
        || a.aadhat !== b.aadhat
        || (a.rentRole ?? null) !== (b.rentRole ?? null)
        || ('rentRole' in a) !== ('rentRole' in b);
}

/** @param {number} ms @returns {Promise<void>} */
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

/**
 * @param {{read: function({source?: string}=): Promise<ProfileDoc>}} profile userProfile(uid)
 * @param {{waitMs?: number}} [opts]
 * @returns {Promise<{doc: ProfileDoc, later: ?Promise<ProfileDoc>}>} the copy to start with, and the
 *   server's answer still to come when that copy is the phone's
 */
export async function readStartProfile(profile, { waitMs = PROFILE_SERVER_WAIT_MS } = {}) {
    const server = profile.read();
    // Both outcomes handled here, so a late refusal is never an unhandled rejection
    /** @type {Promise<{doc?: ProfileDoc, error?: any}>} */
    const answered = server.then(doc => ({ doc }), error => ({ error }));
    const first = await Promise.race([answered, sleep(waitMs).then(() => null)]);
    if (first?.error) throw first.error;
    if (first?.doc) return { doc: first.doc, later: null };
    const cached = await profile.read({ source: 'cache' }).catch(() => null);
    if (!cached || !usableCachedProfile(cached)) return { doc: await server, later: null };
    return { doc: cached, later: server };
}
