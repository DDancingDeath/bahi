// @ts-check
/**
 * @fileoverview Who may use the AI cash-gap investigator and how often (#558 PR 2, D-028). Tiny and
 * pure so Settings can show its switch without loading the investigator.
 * @module utils/cash-gap-gate
 */

/** D-028: AI investigations a day per owner on one phone. */
export const DAILY_AI_CAP = 10;

/**
 * Can this phone use the AI investigator at all (D-028)? Owner only, a dev build (Firebase project
 * id ending in "-dev"), and an App Check key (AI Logic refuses calls without App Check).
 * @param {{role?: string, projectId?: string, siteKey?: string}} p
 * @returns {boolean}
 */
export function aiAvailable({ role, projectId, siteKey }) {
    return role === 'owner' && /-dev$/.test(String(projectId || '')) && String(siteKey || '').trim() !== '';
}

/**
 * Investigations left today on this phone (DAILY_AI_CAP a day per signed-in owner).
 * @param {?{day?: string, count?: number}} record - stored use record
 * @param {string} day - YYYY-MM-DD today
 * @returns {number}
 */
export function aiUsesLeft(record, day) {
    const used = record?.day === day ? Math.max(0, Number(record.count) || 0) : 0;
    return Math.max(0, DAILY_AI_CAP - used);
}

/**
 * The use record after one more investigation today.
 * @param {?{day?: string, count?: number}} record
 * @param {string} day
 * @returns {{day: string, count: number}}
 */
export function nextAiUse(record, day) {
    return { day, count: record?.day === day ? (Number(record.count) || 0) + 1 : 1 };
}
