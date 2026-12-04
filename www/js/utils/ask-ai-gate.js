// @ts-check
/**
 * @fileoverview Who may use AI answers in Ask and how often (D-033). Tiny and pure, so Settings and
 * the app bar can check it without loading the AI code.
 * @module utils/ask-ai-gate
 */

/** AI questions a day per owner on one phone (D-033). */
export const DAILY_AI_CAP = 50;
/** AI questions a minute per phone (the console's per-user limit is 5 a minute too). */
export const PER_MINUTE_AI_CAP = 5;
/** The longest question sent (characters). */
export const QUESTION_MAX = 500;
/** Below this many questions left today, Ask shows the count. */
export const SHOW_LEFT_BELOW = 10;
/** The projects whose builds may offer AI answers (live and test). */
export const AI_PROJECTS = Object.freeze(['bahi-happa', 'bahi-happa-dev']);

/**
 * Can this phone offer AI answers at all? The owner, a Bahi build (live or test) and an App Check
 * key (AI Logic refuses calls without App Check).
 * @param {{role?: string, projectId?: string, siteKey?: string}} p
 * @returns {boolean}
 */
export function aiAvailable({ role, projectId, siteKey }) {
    return role === 'owner' && AI_PROJECTS.includes(String(projectId || '')) && String(siteKey || '').trim() !== '';
}

/**
 * The owner's kill switch in settings/app (`askAi.disabled`): off for every phone at once.
 * @param {?Rec|undefined} appSettings
 * @returns {boolean}
 */
export function aiKilled(appSettings) {
    return appSettings?.askAi?.disabled === true;
}

/**
 * Questions left today (DAILY_AI_CAP a day per owner on this phone).
 * @param {?{day?: string, count?: number}} record
 * @param {string} day YYYY-MM-DD
 * @returns {number}
 */
export function aiUsesLeft(record, day) {
    const used = record?.day === day ? Math.max(0, Number(record.count) || 0) : 0;
    return Math.max(0, DAILY_AI_CAP - used);
}

/**
 * The day's record after one more question.
 * @param {?{day?: string, count?: number}} record
 * @param {string} day
 * @returns {{day: string, count: number}}
 */
export function nextAiUse(record, day) {
    return { day, count: record?.day === day ? (Number(record.count) || 0) + 1 : 1 };
}

/**
 * The day's record with one question given back (the kill switch said no after it was charged).
 * @param {?{day?: string, count?: number}} record the record as stored now
 * @param {string} day
 * @returns {{day: string, count: number}}
 */
export function refundAiUse(record, day) {
    return { day, count: record?.day === day ? Math.max(0, (Number(record.count) || 0) - 1) : 0 };
}

/**
 * The per-minute limit: the times of the questions asked in the last minute, and whether one more may go.
 * @param {*} times stored times (ms)
 * @param {number} now
 * @returns {{ok: boolean, times: number[]}} times: the last minute's, with now added when ok
 */
export function perMinute(times, now) {
    const recent = (Array.isArray(times) ? times : []).filter(t => Number.isFinite(t) && t > now - 60000 && t <= now);
    if (recent.length >= PER_MINUTE_AI_CAP) return { ok: false, times: recent };
    return { ok: true, times: [...recent, now] };
}
