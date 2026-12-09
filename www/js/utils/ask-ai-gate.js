// @ts-check
/**
 * @fileoverview Who may use Ask and how often (D-033, D-067). Ask works only online, through Gemini.
 * Tiny and pure, so Settings and the app bar can check it without loading the AI code.
 * Two kinds of limit (D-067): allowances a day per person on one phone (questions, spoken answers),
 * and one per-minute budget for every request this phone sends to Gemini (the tool loop's turns and
 * the voice), which services/ask.js schedules; Google's own 429s are waited out once.
 * @module utils/ask-ai-gate
 */

/** Questions a day per person on one phone. */
export const DAILY_AI_CAP = 100;
/** Spoken answers (Gemini's voice) a day per person on one phone; a replay is free. */
export const DAILY_VOICE_CAP = 60;
/** Requests to Gemini a minute from this phone, all calls together (a question is 2–4, a spoken answer 1). */
export const REQ_PER_MINUTE = 15;
/** The longest question sent (characters). */
export const QUESTION_MAX = 500;
/** Below this many questions left today, Ask shows the count. */
export const SHOW_LEFT_BELOW = 15;
/** The projects whose builds may offer Ask (live and test). */
export const AI_PROJECTS = Object.freeze(['bahi-happa', 'bahi-happa-dev']);

/**
 * Can this phone offer Ask at all? A role that may open Ask, a Bahi build (live or test) and an App
 * Check key (AI Logic refuses calls without App Check).
 * @param {{canAsk?: boolean, projectId?: string, siteKey?: string}} p
 * @returns {boolean}
 */
export function aiAvailable({ canAsk, projectId, siteKey }) {
    return !!canAsk && AI_PROJECTS.includes(String(projectId || '')) && String(siteKey || '').trim() !== '';
}

/**
 * The owner's kill switch in settings/app (`askAi.disabled`): Ask off on every phone at once.
 * @param {?Rec|undefined} appSettings
 * @returns {boolean}
 */
export function aiKilled(appSettings) {
    return appSettings?.askAi?.disabled === true;
}

/**
 * Uses left today of a daily allowance.
 * @param {?{day?: string, count?: number}} record
 * @param {string} day YYYY-MM-DD
 * @param {number} [cap]
 * @returns {number}
 */
export function aiUsesLeft(record, day, cap = DAILY_AI_CAP) {
    const used = record?.day === day ? Math.max(0, Number(record.count) || 0) : 0;
    return Math.max(0, cap - used);
}

/**
 * The day's record after n more uses.
 * @param {?{day?: string, count?: number}} record
 * @param {string} day
 * @param {number} [n]
 * @returns {{day: string, count: number}}
 */
export function nextAiUse(record, day, n = 1) {
    return { day, count: (record?.day === day ? (Number(record.count) || 0) : 0) + n };
}

/**
 * The day's record with n uses given back (the kill switch said no after it was charged).
 * @param {?{day?: string, count?: number}} record the record as stored now
 * @param {string} day
 * @param {number} [n]
 * @returns {{day: string, count: number}}
 */
export function refundAiUse(record, day, n = 1) {
    return { day, count: record?.day === day ? Math.max(0, (Number(record.count) || 0) - n) : 0 };
}

/**
 * The per-minute request budget: the last minute's request times, whether one more may go now and,
 * if not, how long until it may.
 * @param {*} times stored times (ms)
 * @param {number} now
 * @param {number} [cap]
 * @returns {{ok: boolean, times: number[], waitMs: number}} times: the last minute's, with now added when ok
 */
export function perMinute(times, now, cap = REQ_PER_MINUTE) {
    const recent = (Array.isArray(times) ? times : []).filter(t => Number.isFinite(t) && t > now - 60000 && t <= now).sort((a, b) => a - b);
    if (recent.length >= cap) return { ok: false, times: recent, waitMs: recent[recent.length - cap] + 60000 - now + 1 };
    return { ok: true, times: [...recent, now], waitMs: 0 };
}

/**
 * How long Google asked to wait before trying again (a 429's retry delay), in ms; 0 when it didn't say.
 * @param {*} err
 * @returns {number}
 */
export function retryAfterMs(err) {
    const text = `${err?.message || ''} ${JSON.stringify(err?.customErrorData || err?.errorDetails || '')}`;
    const m = /retry(?:Delay|[- ]after| in)?["':\s]*"?(\d+(?:\.\d+)?)\s*s/i.exec(text);
    return m ? Math.round(Number(m[1]) * 1000) : 0;
}

/**
 * Ask's state on this phone (D-067), first reason wins.
 * @param {{available: boolean, online: boolean, killed: boolean}} p
 * @returns {'ok'|'unavailable'|'offline'|'killed'}
 */
export function askState({ available, online, killed }) {
    if (!available) return 'unavailable';
    if (!online) return 'offline';
    if (killed) return 'killed';
    return 'ok';
}
