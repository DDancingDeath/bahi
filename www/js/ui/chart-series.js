/**
 * @fileoverview Series toggles for every chart (D-050; Money's charts, Rate trends): the legend is a row of chips, one a
 * series; a tap shows or hides it (at least one stays on), and each chart keeps its choice for the rest of the visit
 * (in memory, nothing stored).
 * @module ui/chart-series
 */

import { Helpers } from '../utils/helpers.js';
import { t } from '../i18n/index.js';

const esc = (v) => Helpers.escapeHtml(v == null ? '' : String(v));
/** Chart id → the series ids shown, for this visit. */
const chosen = new Map();

/**
 * The series a chart shows: its choice this visit, else every series not marked `off`.
 * @param {string} chartId
 * @param {Array<{id: string, off?: boolean}>} series
 * @returns {Set<string>}
 */
export function visibleSeries(chartId, series) {
    const ids = series.map(s => s.id);
    const kept = chosen.get(chartId);
    const set = new Set((kept || series.filter(s => !s.off).map(s => s.id)).filter(id => ids.includes(id)));
    if (!set.size && ids.length) set.add(ids[0]);
    return set;
}

/**
 * Shows or hides one series; the last one shown stays on. Kept for this visit.
 * @param {string} chartId
 * @param {Array<{id: string, off?: boolean}>} series
 * @param {string} id
 * @returns {Set<string>} the series now shown
 */
export function toggleSeries(chartId, series, id) {
    const set = visibleSeries(chartId, series);
    if (set.has(id)) {
        if (set.size > 1) set.delete(id);
    } else if (series.some(s => s.id === id)) {
        set.add(id);
    }
    chosen.set(chartId, [...set]);
    return set;
}

/**
 * The legend as chips: a swatch (`.tc-sw-<color>`) and the series' name; aria-pressed says whether it is shown.
 * @param {Array<{id: string, labelKey: string, color: string}>} series
 * @param {Set<string>} visible
 * @returns {string}
 */
export function seriesChipsHtml(series, visible) {
    return series.map(s => `<button type="button" class="chip tc-key" data-series="${esc(s.id)}" aria-pressed="${esc(String(visible.has(s.id)))}">`
        + `<i class="tc-sw tc-sw-${esc(s.color)}" aria-hidden="true"></i>${esc(t(s.labelKey))}</button>`).join('');
}

/** Test helper. */
export function resetSeriesForTests() {
    chosen.clear();
}
