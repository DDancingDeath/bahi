/**
 * @fileoverview Ask's use case (D-067): one question, online only, through Gemini. A run takes the
 * person's identity and access once, has one deadline from the moment it was asked and one
 * cancellation scope (Clear, sign-out, a newer run of the same answer): every stage checks it after
 * each wait and before anything is sent. Limits: a daily allowance per person on this phone
 * (questions; voice calls: hearing a spoken question and saying an answer each count one), and one
 * per-minute budget for every request this phone sends to Gemini,
 * shared by the tool loop and the voice; a 429 is waited out once when Google says how long and the
 * deadline allows. Counters on the phone are best effort. Terminal states: unavailable, offline,
 * killed, limit, voice-limit, rate, quota, app-check, timeout, grounding, cancelled, error (and the
 * tool loop's call-cap, tool-errors, turns).
 * @module services/ask
 */

import { FirebaseService } from '../firebase/firestore-service.js';
import { safeSetItem } from '../utils/storage-full.js';
import { todayLocalISO } from '../utils/dates.js';
import { DAILY_AI_CAP, DAILY_VOICE_CAP, aiKilled, aiUsesLeft, nextAiUse, perMinute, refundAiUse, retryAfterMs } from '../utils/ask-ai-gate.js';
import { AskAiSetting, askAiAvailable } from '../ui/ask-ai-setting.js';
import { askContext, askIdentity } from './ask-data.js';
import { isQuotaError } from '../utils/photo-weights.js';

/** Today's questions on this phone, per person (`<key>.<uid>`: {day, count}). */
export const AI_USES_KEY = 'happa.askAiUses';
/** Today's voice calls on this phone, per person (a spoken question heard, an answer said). */
export const VOICE_USES_KEY = 'happa.askVoiceUses';
/** The last minute's Gemini requests from this phone (all calls). */
export const REQ_TIMES_KEY = 'happa.askReqTimes';
/** The kill switch (settings/app) is read again at most this often while asking. */
const KILL_CHECK_MS = 60000;
/** A spoken answer has its own short deadline (it comes after the answer). */
export const SPEAK_MS = 30000;
let killCheckedAt = 0;
/** In-memory copy of the request times (localStorage may be full or blocked). */
let reqTimes = [];

const readJson = (key) => { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; } };
const online = () => typeof navigator === 'undefined' || navigator.onLine !== false;
const sleep = (ms, signal) => new Promise((resolve, reject) => {
    const id = setTimeout(resolve, ms);
    signal?.addEventListener?.('abort', () => { clearTimeout(id); reject(Object.assign(new Error('cancelled'), { name: 'AbortError' })); }, { once: true });
});
const failure = (reason, extra = {}) => Object.assign(new Error(reason), { askReason: reason, ...extra });

/**
 * A run for one question: identity and access snapshotted now, one deadline, one cancellation scope.
 * @param {{totalMs: number, isCurrent?: () => boolean}} p isCurrent: false once the page dropped this run
 */
export function createRun({ totalMs, isCurrent = () => true }) {
    const now = Date.now();
    const who = askIdentity(now);
    const ctrl = new AbortController();
    return {
        who,
        ctrl,
        signal: ctrl.signal,
        startedAt: now,
        deadline: now + totalMs,
        /** Still wanted: not cancelled, the same person signed in, the page still shows it. */
        live() {
            return !ctrl.signal.aborted && isCurrent() && askIdentity().uid === who.uid && Date.now() <= this.deadline;
        },
        cancel() { ctrl.abort(); }
    };
}

/**
 * Charges a daily allowance before the call (so calls made meanwhile see it).
 * @param {string} key
 * @param {string} uid
 * @param {number} cap
 * @returns {{ok: boolean, left: number, refund: () => void}}
 */
export function useAllowance(key, uid, cap) {
    const day = todayLocalISO();
    const k = `${key}.${uid}`;
    const record = readJson(k);
    const left = aiUsesLeft(record, day, cap);
    if (left < 1) return { ok: false, left, refund: () => {} };
    safeSetItem(k, JSON.stringify(nextAiUse(record, day)));
    return { ok: true, left: left - 1, refund: () => safeSetItem(k, JSON.stringify(refundAiUse(readJson(k), day))) };
}

/** Questions left today for this person on this phone. */
export function questionsLeft(uid) {
    return aiUsesLeft(readJson(`${AI_USES_KEY}.${uid}`), todayLocalISO(), DAILY_AI_CAP);
}

/**
 * One request to Gemini through the shared per-minute budget: waits for a slot (never past the
 * deadline), sends, and when Google answers 429 with a delay that fits, waits it out and sends once more.
 * @template T
 * @param {() => Promise<T>} call
 * @param {{signal?: AbortSignal, deadline: number, live?: () => boolean}} run
 * @returns {Promise<T>}
 */
export async function scheduled(call, run) {
    for (let attempt = 0; ; attempt++) {
        for (;;) {
            const stored = readJson(REQ_TIMES_KEY);
            // The phone's stored list (shared by open tabs); the memory copy when storage can't be read
            const slot = perMinute(Array.isArray(stored) ? stored : reqTimes, Date.now());
            if (slot.ok) {
                reqTimes = slot.times;
                safeSetItem(REQ_TIMES_KEY, JSON.stringify(slot.times));
                break;
            }
            if (Date.now() + slot.waitMs > run.deadline) throw failure('rate');
            await sleep(slot.waitMs, run.signal);
        }
        if (run.live && !run.live()) throw failure('cancelled');
        try {
            return await call();
        } catch (err) {
            const wait = retryAfterMs(err);
            if (attempt === 0 && isQuotaError(err) && wait > 0 && Date.now() + wait < run.deadline) {
                await sleep(wait, run.signal);
                continue;
            }
            throw err;
        }
    }
}

/**
 * The owner's switch read again (at most once a minute from the server) and kept, both ways: a phone that
 * saw Ask turned off sees it turned back on.
 * @returns {Promise<?Rec>} settings/app
 */
export async function refreshKillSwitch() {
    const settings = await FirebaseService.loadAppSettings({ refresh: Date.now() - killCheckedAt > KILL_CHECK_MS });
    killCheckedAt = Date.now();
    AskAiSetting.setShared(settings?.askAi);
    return settings;
}

/** Why it failed, as one of the terminal states. */
export function reasonOf(err, AI) {
    if (err?.askReason) return err.askReason;
    return AI.fallbackReason(err, { online: online() });
}

/**
 * A question that got no answer goes to Diagnostics › Errors as a warning (D-ASKFIX): the reason, the
 * HTTP status, code and Google's reason, the start of the message (scrubbed), the tools tried. Never
 * the question, the answer or any figure. Best effort: never into the caller.
 * @param {string} reason
 * @param {*} err
 * @param {*} AI utils/ask-ai.js
 * @param {Object<string, string>} [extra]
 */
export function reportFailure(reason, err, AI, extra = {}) {
    if (reason === 'offline' || reason === 'limit' || reason === 'killed') return;
    try {
        const info = err ? AI.errorInfo(err) : { status: 0, code: '', why: '', message: '' };
        const line = `Ask: no answer (${reason}${info.status ? `, ${info.status}` : ''}${info.why ? `, ${info.why}` : ''})`;
        import('./telemetry.js')
            .then(m => m.TelemetryService?.logWarning?.(line, { reason, ...info, ...extra }))
            .catch(() => {});
    } catch { /* reporting only */ }
}

/**
 * Answers one question within the guardrails (docs/ai.md). Resolves {ok, reply, cards, ctx, left} or
 * {ok: false, reason, left}.
 * @param {ReturnType<typeof createRun>} run
 * @param {{question: string, page?: string, lang: string, labels?: Rec, units?: Rec, send?: Function}} p send: tests' fake model
 */
export async function runQuestion(run, { question, page = '', lang, labels = {}, units = {}, send: fakeSend }) {
    const uid = run.who.uid;
    const left = questionsLeft(uid);
    if (!askAiAvailable()) return { ok: false, reason: 'unavailable', left };
    if (!online()) return { ok: false, reason: 'offline', left };
    const charge = useAllowance(AI_USES_KEY, uid, DAILY_AI_CAP);
    if (!charge.ok) return { ok: false, reason: 'limit', left: 0 };
    const AI = await import('../utils/ask-ai.js');
    try {
        try {
            const settings = await refreshKillSwitch();
            if (aiKilled(settings)) {
                charge.refund();
                return { ok: false, reason: 'killed', left };
            }
        } catch (e) {
            charge.refund();
            reportFailure('settings', e, AI);
            return { ok: false, reason: 'settings', left };
        }
        if (!run.live()) throw failure('cancelled');
        const ctx = await askContext(run.who, { now: new Date(run.startedAt), lang: AI.questionLang(question), signal: run.signal });
        if (!run.live()) throw failure('cancelled');
        const model = fakeSend || (await import('../firebase/ask-ai.js')).askAiSend({ lang: ctx.lang, today: todayLocalISO(), page, access: run.who.access, signal: run.signal });
        const send = (contents) => scheduled(() => model(contents), run);
        const out = await AI.runAskLoop({ send, ctx, question, page, deadline: run.deadline, live: () => run.live() });
        if (!out.ok) {
            const reason = out.reason === 'cancelled' && Date.now() > run.deadline ? 'timeout' : out.reason;
            if (reason !== 'cancelled') reportFailure(reason, null, AI, { tools: out.trace.map((/** @type {*} */ t) => `${t.name}:${t.ok ? 'ok' : 'no'}`).join(',') });
            return { ok: false, reason, left: charge.left };
        }
        const reply = AI.groundAskReply(AI.parseAskReply(out.text), out.ev, { question, card: out.cards.length > 0, lang, labels, units });
        if (!reply) {
            reportFailure('grounding', null, AI);
            return { ok: false, reason: 'grounding', left: charge.left };
        }
        return { ok: true, reply, cards: out.cards, ctx, trace: out.trace, left: charge.left };
    } catch (err) {
        if (!err?.askReason) console.warn('Ask: no answer:', err?.message || err);
        const reason = err?.name === 'AbortError' ? (Date.now() > run.deadline ? 'timeout' : 'cancelled') : reasonOf(err, AI);
        if (reason !== 'cancelled') reportFailure(reason, err, AI);
        return { ok: false, reason, left: charge.left };
    }
}

/**
 * Gemini's voice for a checked summary (the only text sent to it), within the voice allowance and the
 * shared request budget. Resolves {mimeType, data} (base64 WAV).
 * @param {{text: string, lang: 'hi'|'en', uid: string, signal?: AbortSignal, live?: () => boolean, speak?: Function}} p speak: tests' fake
 */
export async function speakSummary({ text, lang, uid, signal, live, speak: fakeSpeak }) {
    if (!online()) throw failure('offline');
    if (AskAiSetting.killed()) throw failure('killed');
    const charge = useAllowance(VOICE_USES_KEY, uid, DAILY_VOICE_CAP);
    if (!charge.ok) throw failure('voice-limit');
    const run = { signal, deadline: Date.now() + SPEAK_MS, live };
    try {
        const speak = fakeSpeak || (await import('../firebase/ask-ai.js')).askAiSpeak;
        return await scheduled(() => speak({ text, lang, signal }), run);
    } catch (err) {
        if (err?.askReason === 'cancelled' || err?.name === 'AbortError') charge.refund();
        else reportFailure(`speak-${err?.askReason || 'error'}`, err, await import('../utils/ask-ai.js'));
        throw err;
    }
}

/**
 * A spoken question's text (D-067): the clip is sent to Gemini once, within the voice allowance and
 * the shared request budget, then dropped; the text is scrubbed of contact info before anything else
 * sees it. Resolves '' when nothing usable was heard.
 * @param {{audio: {mimeType: string, data: string}, lang: string, uid: string, signal?: AbortSignal, live?: () => boolean, transcribe?: Function}} p transcribe: tests' fake
 * @returns {Promise<string>}
 */
export async function transcribeQuestion({ audio, lang, uid, signal, live, transcribe: fake }) {
    if (!askAiAvailable()) throw failure('unavailable');
    if (!online()) throw failure('offline');
    if (AskAiSetting.killed()) throw failure('killed');
    const charge = useAllowance(VOICE_USES_KEY, uid, DAILY_VOICE_CAP);
    if (!charge.ok) throw failure('voice-limit');
    const run = { signal, deadline: Date.now() + SPEAK_MS, live };
    const AI = await import('../utils/ask-ai.js');
    try {
        const transcribe = fake || (await import('../firebase/ask-ai.js')).askAiTranscribe;
        const text = await scheduled(() => transcribe({ audio, lang, signal }), run);
        if (live && !live()) throw failure('cancelled');
        return AI.cleanTranscript(text);
    } catch (err) {
        if (err?.askReason === 'cancelled' || err?.name === 'AbortError') charge.refund();
        else reportFailure(`mic-${err?.askReason || 'error'}`, err, AI);
        throw err;
    }
}

/** Tests only. */
export function _resetAskService() {
    reqTimes = [];
    killCheckedAt = 0;
}
