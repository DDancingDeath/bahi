/**
 * @fileoverview The AI cash-gap investigator's model (#558 PR 2): Gemini through Firebase AI Logic,
 * set up the same way as photo of weights (firebase/photo-weights-ai.js): the vendored modular SDK
 * (vendor/firebase/13.2.0) imported on first use, a second Firebase app with the running app's own
 * config (no key in the code, no Firestore), App Check required with limited-use tokens. It only
 * turns the SDK into `send(contents)` for utils/cash-gap-agent.js runInvestigation(); the tools,
 * limits and grounding live there. Nothing is stored.
 * @module firebase/cash-gap-ai
 */

import { AI_TIMEOUT_MS, CASH_GAP_MODEL, TOOL_DECLARATIONS, systemPrompt } from '../utils/cash-gap-agent.js';
import { appCheckSiteKey, startAppCheck } from '../services/app-check.js';

const APP_NAME = 'cash-gap-ai';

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
    model: CASH_GAP_MODEL
});

/** @type {Map<string, Promise<*>>} one model per language per app open; built again after a failure */
const models = new Map();

async function buildModel(deps, lang) {
    const [appSdk, ai, check] = await deps.loadSdk();
    const app = appSdk.getApps().find(a => a.name === APP_NAME) || appSdk.initializeApp(deps.options(), APP_NAME);
    const siteKey = appCheckSiteKey(deps.win);
    if (!siteKey || !await deps.startAppCheck()) throw Object.assign(new Error('App Check not started'), { code: 'app-check' });
    try {
        check.initializeAppCheck(app, { provider: new check.ReCaptchaEnterpriseProvider(siteKey), isTokenAutoRefreshEnabled: true });
    } catch (e) {
        // Already started on this app (a second language's model)
        if (!/already/i.test(String(e?.message || ''))) throw e;
    }
    const service = ai.getAI(app, { backend: new ai.GoogleAIBackend(), useLimitedUseAppCheckTokens: true });
    return ai.getGenerativeModel(service, {
        model: deps.model,
        systemInstruction: systemPrompt(lang),
        tools: [{ functionDeclarations: TOOL_DECLARATIONS }],
        toolConfig: { functionCallingConfig: { mode: 'AUTO' } },
        generationConfig: { temperature: 0 }
    }, { timeout: AI_TIMEOUT_MS });
}

function modelFor(deps, lang) {
    if (!models.has(lang)) {
        const p = buildModel(deps, lang);
        models.set(lang, p);
        p.catch(() => models.delete(lang));
    }
    return /** @type {Promise<*>} */ (models.get(lang));
}

/**
 * `send(contents)` for runInvestigation: one generateContent call; the model's function calls,
 * its text (when it answered) and its turn as it is sent back next time.
 * @param {{lang?: string, signal?: AbortSignal, deps?: Object}} [opts]
 * @returns {(contents: Array<Object>) => Promise<{calls: Array<{name: string, args: *}>, text: string, content: ?Object}>}
 */
export function cashGapSend({ lang = 'en', signal, deps } = {}) {
    const d = { ...defaults(), ...(deps || {}) };
    return async (contents) => {
        if (signal?.aborted) throw Object.assign(new Error('cancelled'), { name: 'AbortError' });
        const model = await modelFor(d, lang);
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
export function _resetCashGapAi() {
    models.clear();
}
