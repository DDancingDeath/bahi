/**
 * @fileoverview Ask through Gemini (D-033, D-067): Firebase AI Logic, set up as photo of weights
 * (firebase/photo-weights-ai.js): the vendored modular SDK (vendor/firebase/13.2.0) imported on first
 * use, a second Firebase app with the running app's own config (no key in the code, no Firestore),
 * App Check required with the standard (auto-refreshed) token, a fresh App Check after an App Check failure and
 * one more try (D-128), a per-request timeout. The transport only:
 * - askAiSend: `send(contents)` for utils/ask-ai.js runAskLoop() (the tools, limits, scrubbing and
 *   checks live there and in services/ask.js);
 * - askAiTranscribe: a spoken question (a short WAV clip) → its text;
 * - askAiSpeak: the checked spoken summary → speech (WAV) from Gemini's TTS model.
 * Nothing is stored: the clip is sent once and dropped; its text is scrubbed of contact info before
 * the app uses it (D-067). On an emulator ("demo-") project the E2E suite's scripted fake stands in.
 * @module firebase/ask-ai
 */

import { ASK_AI_MODEL, ASK_TTS_MODEL, ASK_TTS_VOICE, PER_CALL_MS, systemPrompt, transcribePrompt } from '../utils/ask-ai.js';
import { isAppCheckError } from '../utils/photo-weights.js';
import { toolsFor } from '../utils/ask-tools.js';
import { appCheckSiteKey, startAppCheck } from '../services/app-check.js';

const APP_NAME = 'ask-ai';

const loadSdk = () => Promise.all([
    import('../../vendor/firebase/13.2.0/firebase-app.js'),
    import('../../vendor/firebase/13.2.0/firebase-ai.js'),
    import('../../vendor/firebase/13.2.0/firebase-app-check.js')
]);

const defaults = () => ({
    loadSdk,
    options: () => ({ ...window.firebase.app().options }),
    win: window,
    startAppCheck,
    model: ASK_AI_MODEL,
    ttsModel: ASK_TTS_MODEL
});

/** @type {?Promise<{app: *, ai: *, service: *}>} */
let ready = null;
/** The Firebase app behind `ready`, and the SDK's deleteApp, to drop it for a fresh App Check. */
let built = null;
/** Fresh starts so far: each gets its own app name (the SDK names reCAPTCHA's hidden box after the app). */
let generation = 0;

async function start(deps) {
    const [appSdk, ai, check] = await deps.loadSdk();
    const name = generation ? `${APP_NAME}-${generation}` : APP_NAME;
    const app = appSdk.getApps().find(a => a.name === name) || appSdk.initializeApp(deps.options(), name);
    const siteKey = appCheckSiteKey(deps.win);
    if (!siteKey || !await deps.startAppCheck()) throw Object.assign(new Error('App Check not started'), { code: 'app-check' });
    check.initializeAppCheck(app, { provider: new check.ReCaptchaEnterpriseProvider(siteKey), isTokenAutoRefreshEnabled: true });
    built = { app, deleteApp: appSdk.deleteApp };
    // The standard token (D-128): a question is 2–4 calls, and limited-use tokens cost a reCAPTCHA check each
    return { app, ai, service: ai.getAI(app, { backend: new ai.GoogleAIBackend(), useLimitedUseAppCheckTokens: false }) };
}

function service(d) {
    if (!ready) {
        ready = start(d);
        ready.catch(() => { ready = null; });
    }
    return ready;
}

/**
 * Drops the app (with its App Check, which the SDK holds back for a day after a 403) so the next call starts afresh.
 * Only when the failed call used the current app: an older call failing late must not drop the new one.
 * @param {number} gen - the generation the failed call used
 */
function startAfresh(gen) {
    if (gen !== generation) return;
    ready = null;
    generation++;
    const old = built;
    built = null;
    if (old?.deleteApp) Promise.resolve().then(() => old.deleteApp(old.app)).catch(() => {});
}

/**
 * Runs `call`; after an App Check failure (D-128) once more with a fresh App Check (`call` must get the service
 * again). Any other error, a second App Check failure or a cancel comes back as it is.
 * @template T
 * @param {() => Promise<T>} call
 * @param {AbortSignal} [signal]
 * @returns {Promise<T>}
 */
async function withFreshAppCheck(call, signal) {
    const gen = generation;
    try {
        return await call();
    } catch (err) {
        if (signal?.aborted || !isAppCheckError(err)) throw err;
        startAfresh(gen);
        return call();
    }
}

const aborted = () => Object.assign(new Error('cancelled'), { name: 'AbortError' });

/** The E2E suite's scripted Gemini: only on an emulator ("demo-") project, never on a Bahi build. */
function fake(deps) {
    if (deps || typeof window === 'undefined' || !window.__happaAskAiFake) return null;
    let project = '';
    try { project = String(window.firebase?.app?.()?.options?.projectId || ''); } catch { project = ''; }
    return project.startsWith('demo-') ? window.__happaAskAiFake : null;
}

/**
 * `send(contents)` for runAskLoop: one generateContent call with the tools this person may use; the
 * model's function calls, its text (when it answered) and its turn as it is sent back.
 * @param {{lang: string, today: string, page?: string, access: Rec, signal?: AbortSignal, deps?: Object}} opts
 * @returns {(contents: Array<Object>) => Promise<{calls: Array<{name: string, args: *}>, text: string, content: ?Object}>}
 */
export function askAiSend({ lang, today, page = '', access, signal, deps } = /** @type {*} */ ({})) {
    const role = access?.role || 'staff';
    const f = fake(deps);
    if (f?.send) return (contents) => f.send(contents, { lang, role, tools: toolsFor(access).map(d => d.name) });
    const d = { ...defaults(), ...(deps || {}) };
    let model = null;
    let modelGen = -1;
    return async (contents) => {
        if (signal?.aborted) throw aborted();
        const result = await withFreshAppCheck(async () => {
            // Built again after a fresh App Check (a new generation)
            if (!model || modelGen !== generation) {
                const { ai, service: s } = await service(d);
                modelGen = generation;
                model = ai.getGenerativeModel(s, {
                    model: d.model,
                    systemInstruction: systemPrompt({ lang, today, page, role }),
                    tools: [{ functionDeclarations: toolsFor(access) }],
                    toolConfig: { functionCallingConfig: { mode: 'AUTO' } },
                    generationConfig: { temperature: 0, maxOutputTokens: 2048 }
                }, { timeout: PER_CALL_MS });
            }
            return model.generateContent({ contents }, signal ? { signal } : undefined);
        }, signal);
        const response = result.response;
        const calls = (typeof response.functionCalls === 'function' ? response.functionCalls() : null) || [];
        let text = '';
        if (!calls.length) {
            try { text = response.text(); } catch { text = ''; }
        }
        return { calls: calls.map(c => ({ name: c.name, args: c.args })), text, content: response.candidates?.[0]?.content || null };
    };
}

/**
 * Speech for a checked summary (D-067): Gemini's TTS model, one prebuilt voice, the app language's
 * accent. The text is the grounded, scrubbed summary only. Firebase AI Logic answers with WAV in
 * the first inline part.
 * @param {{text: string, lang: 'hi'|'en', signal?: AbortSignal, deps?: Object}} p
 * @returns {Promise<{mimeType: string, data: string}>} data: base64
 */
export async function askAiSpeak({ text, lang, signal, deps }) {
    const f = fake(deps);
    if (f?.speak) return f.speak({ text, lang });
    if (signal?.aborted) throw aborted();
    const d = { ...defaults(), ...(deps || {}) };
    const result = await withFreshAppCheck(async () => {
        const { ai, service: s } = await service(d);
        const model = ai.getGenerativeModel(s, {
            model: d.ttsModel,
            generationConfig: {
                responseModalities: ['AUDIO'],
                speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: ASK_TTS_VOICE } }, languageCode: lang === 'hi' ? 'hi-IN' : 'en-IN' }
            }
        }, { timeout: PER_CALL_MS });
        return model.generateContent({ contents: [{ role: 'user', parts: [{ text }] }] }, signal ? { signal } : undefined);
    }, signal);
    const part = (result.response.candidates?.[0]?.content?.parts || []).find(p => p?.inlineData?.data);
    if (!part) throw Object.assign(new Error('no audio'), { code: 'no-audio' });
    return { mimeType: part.inlineData.mimeType || 'audio/wav', data: part.inlineData.data };
}

/**
 * A spoken question → its text (D-067): the clip goes to Gemini once, inline, and is not kept by
 * the app; the caller scrubs the text (utils/ask-ai.js cleanTranscript) before it is used.
 * @param {{audio: {mimeType: string, data: string}, lang: string, signal?: AbortSignal, deps?: Object}} p
 * @returns {Promise<string>}
 */
export async function askAiTranscribe({ audio, lang, signal, deps }) {
    const f = fake(deps);
    if (f?.transcribe) return f.transcribe({ audio, lang });
    if (signal?.aborted) throw aborted();
    const d = { ...defaults(), ...(deps || {}) };
    const result = await withFreshAppCheck(async () => {
        const { ai, service: s } = await service(d);
        const model = ai.getGenerativeModel(s, {
            model: d.model,
            generationConfig: { temperature: 0, maxOutputTokens: 200 }
        }, { timeout: PER_CALL_MS });
        return model.generateContent({
            contents: [{ role: 'user', parts: [{ text: transcribePrompt(lang) }, { inlineData: { mimeType: audio.mimeType, data: audio.data } }] }]
        }, signal ? { signal } : undefined);
    }, signal);
    try { return String(result.response.text() || ''); } catch { return ''; }
}

/** Tests only. */
export function _resetAskAi() {
    ready = null;
    built = null;
    generation = 0;
}
