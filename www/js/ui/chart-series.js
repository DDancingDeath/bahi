/**
 * @fileoverview Series toggles for every chart (D-050; Money's charts, Rate trends): the legend is a row of chips, one a
 * series; a tap shows or hides it (at least one stays on), and each chart keeps its choice for the rest of the visit
 * (in memory, nothing stored).
 * @module ui/chart-series
 */

import { Helpers } from '../utils/helpers.js';
import { t } from '../i18n/index.js';

const esc = (v) => Helpers.escapeHtml(v == null ? '' : String(v));
/** Chart id → the series turned on and off this visit; a series never tapped keeps its default (shown unless `off`). */
const chosen = new Map();

/**
 * The series a chart shows: its choices this visit, else every series not marked `off`. A series that appears later
 * (Spending's categories change with the data) starts with its default, not hidden.
 * @param {string} chartId
 * @param {Array<{id: string, off?: boolean}>} series
 * @returns {Set<string>}
 */
export function visibleSeries(chartId, series) {
    const ids = series.map(s => s.id);
    const kept = chosen.get(chartId) || { on: [], off: [] };
    const set = new Set(series.filter(s => kept.on.includes(s.id) || (!kept.off.includes(s.id) && !s.off)).map(s => s.id));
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
    const ids = series.map(s => s.id);
    chosen.set(chartId, { on: ids.filter(x => set.has(x)), off: ids.filter(x => !set.has(x)) });
    return set;
}

/**
 * The legend as chips: a swatch (`.tc-sw-<color>`; `.tc-sw-dash` for a dashed line, an estimate) and the series' name;
 * aria-pressed says whether it is shown.
 * @param {Array<{id: string, labelKey: string, color: string, dashed?: boolean}>} series
 * @param {Set<string>} visible
 * @returns {string}
 */
export function seriesChipsHtml(series, visible) {
    return series.map(s => `<button type="button" class="chip tc-key" data-series="${esc(s.id)}" aria-pressed="${esc(String(visible.has(s.id)))}">`
        + `<i class="tc-sw tc-sw-${esc(s.color)}${s.dashed ? ' tc-sw-dash' : ''}" aria-hidden="true"></i>${esc(s.label ?? t(s.labelKey))}</button>`).join('');
}

/** Test helper. */
export function resetSeriesForTests() {
    chosen.clear();
}
