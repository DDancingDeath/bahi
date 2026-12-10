/**
 * @fileoverview Ask through Gemini (D-033, D-067): Firebase AI Logic, set up as photo of weights
 * (firebase/photo-weights-ai.js): the vendored modular SDK (vendor/firebase/13.2.0) imported on first
 * use, a second Firebase app with the running app's own config (no key in the code, no Firestore),
 * App Check required with limited-use tokens, a per-request timeout. The transport only:
 * - askAiSend: `send(contents)` for utils/ask-ai.js runAskLoop() (the tools, limits, scrubbing and
 *   checks live there and in services/ask.js);
 * - askAiTranscribe: a spoken question (a short WAV clip) → its text;
 * - askAiSpeak: the checked spoken summary → speech (WAV) from Gemini's TTS model.
 * Nothing is stored: the clip is sent once and dropped; its text is scrubbed of contact info before
 * the app uses it (D-067). On an emulator ("demo-") project the E2E suite's scripted fake stands in.
 * @module firebase/ask-ai
 */

import { ASK_AI_MODEL, ASK_TTS_MODEL, ASK_TTS_VOICE, PER_CALL_MS, systemPrompt, transcribePrompt } from '../utils/ask-ai.js';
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

async function start(deps) {
    const [appSdk, ai, check] = await deps.loadSdk();
    const app = appSdk.getApps().find(a => a.name === APP_NAME) || appSdk.initializeApp(deps.options(), APP_NAME);
    const siteKey = appCheckSiteKey(deps.win);
    if (!siteKey || !await deps.startAppCheck()) throw Object.assign(new Error('App Check not started'), { code: 'app-check' });
    check.initializeAppCheck(app, { provider: new check.ReCaptchaEnterpriseProvider(siteKey), isTokenAutoRefreshEnabled: true });
    return { app, ai, service: ai.getAI(app, { backend: new ai.GoogleAIBackend(), useLimitedUseAppCheckTokens: true }) };
}

function service(d) {
    if (!ready) {
        ready = start(d);
        ready.catch(() => { ready = null; });
    }
    return ready;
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
    return async (contents) => {
        if (signal?.aborted) throw aborted();
        if (!model) {
            const { ai, service: s } = await service(d);
            model = ai.getGenerativeModel(s, {
                model: d.model,
                systemInstruction: systemPrompt({ lang, today, page, role }),
                tools: [{ functionDeclarations: toolsFor(access) }],
                toolConfig: { functionCallingConfig: { mode: 'AUTO' } },
                generationConfig: { temperature: 0, maxOutputTokens: 2048 }
            }, { timeout: PER_CALL_MS });
        }
        const result = await model.generateContent({ contents }, signal ? { signal } : undefined);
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
    const { ai, service: s } = await service(d);
    const model = ai.getGenerativeModel(s, {
        model: d.ttsModel,
        generationConfig: {
            responseModalities: ['AUDIO'],
            speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: ASK_TTS_VOICE } }, languageCode: lang === 'hi' ? 'hi-IN' : 'en-IN' }
        }
    }, { timeout: PER_CALL_MS });
    const result = await model.generateContent({ contents: [{ role: 'user', parts: [{ text }] }] }, signal ? { signal } : undefined);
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
    const { ai, service: s } = await service(d);
    const model = ai.getGenerativeModel(s, {
        model: d.model,
        generationConfig: { temperature: 0, maxOutputTokens: 200 }
    }, { timeout: PER_CALL_MS });
    const result = await model.generateContent({
        contents: [{ role: 'user', parts: [{ text: transcribePrompt(lang) }, { inlineData: { mimeType: audio.mimeType, data: audio.data } }] }]
    }, signal ? { signal } : undefined);
    try { return String(result.response.text() || ''); } catch { return ''; }
}

/** Tests only. */
export function _resetAskAi() {
    ready = null;
}
