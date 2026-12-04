/**
 * @fileoverview Ask's AI answers (D-033): Gemini through Firebase AI Logic, set up as photo of
 * weights (firebase/photo-weights-ai.js): the vendored modular SDK (vendor/firebase/13.2.0) imported on
 * first use, a second Firebase app with the running app's own config (no key in the code, no
 * Firestore), App Check required with limited-use tokens, a per-request timeout. It only turns the SDK
 * into `send(contents)` for utils/ask-ai.js runAskLoop(); the tools, limits, scrubbing and checks
 * live there. Nothing is stored.
 * @module firebase/ask-ai
 */

import { ASK_AI_MODEL, PER_CALL_MS, TOOL_DECLARATIONS, systemPrompt } from '../utils/ask-ai.js';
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
    model: ASK_AI_MODEL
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

/**
 * `send(contents)` for runAskLoop: one generateContent call with the fixed tool list; the model's
 * function calls, its text (when it answered) and its turn as it is sent back.
 * @param {{lang: string, today: string, page?: string, signal?: AbortSignal, deps?: Object}} opts
 * @returns {(contents: Array<Object>) => Promise<{calls: Array<{name: string, args: *}>, text: string, content: ?Object}>}
 */
export function askAiSend({ lang, today, page = '', signal, deps } = /** @type {*} */ ({})) {
    const d = { ...defaults(), ...(deps || {}) };
    let model = null;
    return async (contents) => {
        if (signal?.aborted) throw Object.assign(new Error('cancelled'), { name: 'AbortError' });
        if (!ready) {
            ready = start(d);
            ready.catch(() => { ready = null; });
        }
        if (!model) {
            const { ai, service } = await ready;
            model = ai.getGenerativeModel(service, {
                model: d.model,
                systemInstruction: systemPrompt({ lang, today, page }),
                tools: [{ functionDeclarations: TOOL_DECLARATIONS }],
                toolConfig: { functionCallingConfig: { mode: 'AUTO' } },
                generationConfig: { temperature: 0, maxOutputTokens: 800 }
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

/** Tests only. */
export function _resetAskAi() {
    ready = null;
}
