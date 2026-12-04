/**
 * @fileoverview "AI answers in Ask" (D-033): the owner's per-phone switch (off by default, kept on
 * this phone) and the shop-wide kill switch (settings/app `askAi.disabled`, owner only: turns AI off
 * on every phone at the next question). Shown only to the owner on a Bahi build with an App Check key.
 * @module ui/ask-ai-setting
 */

import { AppState } from '../utils/state.js';
import { appCheckSiteKey } from '../services/app-check.js';
import { aiAvailable, aiKilled } from '../utils/ask-ai-gate.js';
import { safeSetItem } from '../utils/storage-full.js';

export const ASK_AI_KEY = 'happa.askAi';

/** The Firebase project this build talks to ('' when Firebase isn't up). */
export function projectId(win = window) {
    try {
        return String(win.firebase?.app?.()?.options?.projectId || '');
    } catch {
        return '';
    }
}

/** Can the signed-in owner use AI answers on this phone and build at all? */
export function askAiAvailable(win = window) {
    return aiAvailable({ role: AppState.userRole, projectId: projectId(win), siteKey: appCheckSiteKey(win) });
}

/** Available and switched on on this phone (off by default). The shop-wide switch is checked when asking. */
export function askAiOn(win = window, ls = globalThis.localStorage) {
    if (!askAiAvailable(win)) return false;
    try {
        return ls?.getItem(`${ASK_AI_KEY}.${AppState.currentUser?.uid || ''}`) === 'on';
    } catch {
        return false;
    }
}

/** settings/app.askAi as read at start-up (the kill switch). */
let shared = null;

export const AskAiSetting = {
    /** @param {*} raw settings/app.askAi */
    setShared(raw) {
        shared = raw && typeof raw === 'object' ? { disabled: raw.disabled === true } : null;
        this.apply();
    },

    shared() {
        return shared ? { ...shared } : null;
    },

    /** Shows the card only where it can work, with both switches as stored. */
    apply() {
        const card = document.getElementById('askAiCard');
        if (!card) return;
        const available = askAiAvailable();
        card.hidden = !available;
        const box = /** @type {?HTMLInputElement} */ (document.getElementById('settingAskAi'));
        if (box) {
            box.checked = available && askAiOn();
            box.disabled = !available;
        }
        const all = /** @type {?HTMLInputElement} */ (document.getElementById('settingAskAiAll'));
        if (all) {
            all.checked = !aiKilled({ askAi: shared });
            all.disabled = !available;
        }
    },

    /** @param {boolean} on */
    setOn(on) {
        if (!askAiAvailable()) return false;
        safeSetItem(`${ASK_AI_KEY}.${AppState.currentUser?.uid || ''}`, on ? 'on' : 'off');
        this.apply();
        return true;
    }
};
