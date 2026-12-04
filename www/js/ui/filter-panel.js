// @ts-check
/**
 * @fileoverview The Filters button at the end of a list's search row (History, Expenses): it opens a
 * panel under the row, and its badge counts the filters not at their default (owner rule 2026-12-04:
 * one control row, the filters behind one button).
 * @module ui/filter-panel
 */

import { t } from '../i18n/index.js';

/**
 * Opens or closes the panel and keeps the button's aria-expanded in step.
 * @param {string} panelId
 * @param {string} buttonId
 */
export function toggleFilterPanel(panelId, buttonId) {
    const panel = document.getElementById(panelId);
    if (!panel) return;
    panel.hidden = !panel.hidden;
    document.getElementById(buttonId)?.setAttribute('aria-expanded', panel.hidden ? 'false' : 'true');
}

/**
 * The badge (hidden at 0) and the button's name ("Filters (n on)").
 * @param {string} buttonId
 * @param {string} countId
 * @param {number} n filters not at their default
 */
export function syncFilterCount(buttonId, countId, n) {
    const count = document.getElementById(countId);
    if (count) {
        count.textContent = n ? String(n) : '';
        count.hidden = !n;
    }
    document.getElementById(buttonId)?.setAttribute('aria-label', t(n ? 'ui.history.filters_n' : 'ui.history.filters', { n }));
}
