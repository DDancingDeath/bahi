/**
 * @fileoverview Ask's shop-wide switch (D-033, D-067). Ask works only online, through Gemini, for
 * every role that may open Ask on a Bahi build with an App Check key; there is no per-phone switch any
 * more. The owner's "Allow Ask on all phones" (settings/app `askAi.disabled`) turns it off on every
 * phone at the next question.
 * @module ui/ask-ai-setting
 */

import { AppState } from '../utils/state.js';
import { appCheckSiteKey } from '../services/app-check.js';
import { aiAvailable, aiKilled } from '../utils/ask-ai-gate.js';
import { canOpenPage } from '../utils/role-access.js';

/** The old "AI answers on this phone" switch (D-033): forgotten (D-067). */
export const OLD_ASK_AI_KEY = 'happa.askAi';

/** The Firebase project this build talks to ('' when Firebase isn't up). */
export function projectId(win = window) {
    try {
        return String(win.firebase?.app?.()?.options?.projectId || '');
    } catch {
        return '';
    }
}

/**
 * The scripted Gemini of the E2E suite: only on an emulator ("demo-") project, never on a Bahi build.
 * @returns {?Object}
 */
export function askAiFake(win = window) {
    const fake = win.__happaAskAiFake;
    return fake && projectId(win).startsWith('demo-') ? fake : null;
}

const canAsk = () => !!AppState.userRole && canOpenPage('ask', AppState.userRole, AppState.settings?.roleAccess);

/** Can the signed-in person use Ask on this phone and build at all? */
export function askAiAvailable(win = window) {
    if (askAiFake(win)) return canAsk();
    return aiAvailable({ canAsk: canAsk(), projectId: projectId(win), siteKey: appCheckSiteKey(win) });
}

/** settings/app.askAi as last read (the kill switch). */
let shared = null;

export const AskAiSetting = {
    /** @param {*} raw settings/app.askAi */
    setShared(raw) {
        const before = this.killed();
        shared = raw && typeof raw === 'object' ? { disabled: raw.disabled === true } : null;
        this.apply();
        if (before !== this.killed() && typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('happa:askstate'));
    },

    shared() {
        return shared ? { ...shared } : null;
    },

    /** The owner turned Ask off for every phone (as last read). */
    killed() {
        return aiKilled({ askAi: shared });
    },

    /** The owner's card, only where Ask can work. */
    apply() {
        try { localStorage.removeItem(`${OLD_ASK_AI_KEY}.${AppState.currentUser?.uid || ''}`); } catch { /* nothing kept */ }
        const card = document.getElementById('askAiCard');
        if (!card) return;
        const owner = AppState.userRole === 'owner';
        const available = owner && askAiAvailable();
        card.hidden = !available;
        const all = /** @type {?HTMLInputElement} */ (document.getElementById('settingAskAiAll'));
        if (all) {
            all.checked = !this.killed();
            all.disabled = !available;
        }
    }
};
