/**
 * @fileoverview The owner's per-phone switch for the AI cash-gap investigator (#558 PR 2, D-028):
 * shown only to the owner on a dev build (Firebase project id ending in "-dev") with an App Check
 * key, off by default, kept on this phone only (no Firestore write, so no rules change).
 * @module ui/cash-gap-ai-setting
 */

import { AppState } from '../utils/state.js';
import { appCheckSiteKey } from '../services/app-check.js';
import { aiAvailable } from '../utils/cash-gap-gate.js';
import { safeSetItem } from '../utils/storage-full.js';

export const CASH_GAP_AI_KEY = 'happa.cashGapAi';

/** The Firebase project this build talks to ('' when Firebase isn't up). */
export function projectId(win = window) {
    try {
        return String(win.firebase?.app?.()?.options?.projectId || '');
    } catch {
        return '';
    }
}

/** Can the owner on this phone and build use it at all? */
export function cashGapAiAvailable(win = window) {
    return aiAvailable({ role: AppState.userRole, projectId: projectId(win), siteKey: appCheckSiteKey(win) });
}

/** Is it available and switched on for the signed-in owner on this phone? Off by default. */
export function cashGapAiOn(win = window, ls = globalThis.localStorage) {
    if (!cashGapAiAvailable(win)) return false;
    try {
        return ls?.getItem(`${CASH_GAP_AI_KEY}.${AppState.currentUser?.uid || ''}`) === 'on';
    } catch {
        return false;
    }
}

export const CashGapAiSetting = {
    /** Shows the card only where it can work, with the switch as stored. */
    apply() {
        const card = document.getElementById('cashGapAiCard');
        if (!card) return;
        const available = cashGapAiAvailable();
        card.hidden = !available;
        const box = /** @type {?HTMLInputElement} */ (document.getElementById('settingCashGapAi'));
        if (box) {
            box.checked = available && cashGapAiOn();
            box.disabled = !available;
        }
    },

    /** @param {boolean} on */
    setOn(on) {
        if (!cashGapAiAvailable()) return false;
        safeSetItem(`${CASH_GAP_AI_KEY}.${AppState.currentUser?.uid || ''}`, on ? 'on' : 'off');
        this.apply();
        return true;
    }
};
