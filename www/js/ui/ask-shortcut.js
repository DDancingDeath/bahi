/**
 * @fileoverview The Ask button in the app bar, left of the bell: opens Ask with the input focused,
 * from any page, for every role that may open Ask (Roles & access). The page it was opened from is
 * kept as a light hint: the placeholder ("Ask about stock…") and, for AI answers, a tool-selection
 * hint (just the page's name, never data).
 * @module ui/ask-shortcut
 */

import { AppState } from '../utils/state.js';
import { canOpenPage } from '../utils/role-access.js';

/** Pages with their own placeholder hint (ui.ask.placeholder_<hint>). */
export const ASK_HINTS = Object.freeze({
    day: 'today', billing: 'bills', history: 'bills', due: 'dues', outstanding: 'dues', stock: 'stock',
    money: 'money', insights: 'business', statements: 'money', expenses: 'expenses', items: 'rates', 'wholesale-sales': 'bills'
});

/** The page Ask was last opened from (the app-bar button), until Ask is opened another way. */
let fromPage = '';

/** @returns {string} the page id Ask was opened from with the app-bar button, '' otherwise */
export function askContext() {
    return fromPage;
}

/** Forget the page (sign-out; Ask opened from the menu). */
export function clearAskContext() {
    fromPage = '';
}

export const AskShortcut = {
    bound: false,

    init() {
        if (!this.bound && typeof window !== 'undefined') {
            this.bound = true;
            window.addEventListener('aadhat:tabshown', (e) => {
                if (e.detail?.tabId !== 'ask') clearAskContext();
                this.render();
            });
        }
        this.render();
    },

    /** Shown for a signed-in role that may open Ask; not on Ask itself. */
    render() {
        const btn = document.getElementById('askShortcut');
        if (!btn) return;
        const tab = document.querySelector('.tab.active')?.id;
        btn.hidden = !AppState.currentUser || !AppState.userRole || tab === 'ask'
            || !canOpenPage('ask', AppState.userRole, AppState.settings?.roleAccess);
    },

    /** The tap: remember where from, open Ask, focus the box (also on phones). */
    open() {
        const tab = document.querySelector('.tab.active')?.id || '';
        fromPage = tab;
        const shown = window.app?.nav?.showTab('ask');
        Promise.resolve(shown).then(() => window.app?.ask?.focus?.(tab)).catch(() => {});
    }
};
