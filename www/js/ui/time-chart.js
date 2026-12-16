/**
 * @fileoverview Money's charts (D-050): one time chart on canvas with range chips, Reset, zoom and pan
 * (ui/chart-gestures.js, the same as Rate trends), a legend of series chips that show or hide each series
 * (ui/chart-series.js), and a tap tooltip with "Open ›". Bars for amounts per period, side by side (`group`) or
 * stacked (`stack`; the tooltip adds the total); day bars become week bars beyond 90 days; a line for a balance over time
 * (docs/design-system.md, Charts). Values come in ready-made; this file only draws them.
 * @module ui/time-chart
 */

import {
    DAY_MS, RANGE_CHIPS, barsInWindow, daysMs, fineFits, chipWindow, chipsWithin, clampWindow, inWindow, moneyScale, stackEnds, stackTotal,
    timeTicks
} from '../utils/chart-window.js';
import { Helpers } from '../utils/helpers.js';
import { formatRupeesShort, moneyText } from '../utils/money.js';
import { t, getLang } from '../i18n/index.js';
import { ChartGestures } from './chart-gestures.js';
import { visibleSeries, toggleSeries, seriesChipsHtml } from './chart-series.js';

const esc = (v) => Helpers.escapeHtml(v == null ? '' : String(v));
const token = (name) => (typeof getComputedStyle === 'function' ? getComputedStyle(document.documentElement).getPropertyValue(name).trim() : '');
const PAD = { right: 10, top: 10, bottom: 22 };
/** An estimate's line (`dashed` series): dash, gap. */
const DASH = [5, 4];
const CHIP_KEYS = { '1m': 'ui.trends.chip_1m', '3m': 'ui.trends.chip_3m', '6m': 'ui.trends.chip_6m', '1y': 'ui.trends.chip_1y', all: 'ui.trends.all' };
const isDesktop = () => typeof matchMedia === 'function' && matchMedia('(min-width: 1024px)').matches;
/** A series colour name → its token: sign = green above ₹0 and red below. */
const COLOR_TOKENS = { pos: '--positive', neg: '--negative', muted: '--ink-3', accent: '--accent' };
const colorOf = (name, v) => token(name === 'sign' ? (v < 0 ? '--negative' : '--positive') : COLOR_TOKENS[name] || `--chart-${name}`);
const finite = (v) => typeof v === 'number' && Number.isFinite(v);
/** A series' name: its own (a category's) or its catalogue key's. */
const seriesName = (s) => s.label ?? t(s.labelKey);

/**
 * A chart in `spec.id` (an element id). A point: {key, start, end, gran, values: {seriesId: ?number}} (bars over
 * [start, end)); for a line, start = end = the instant.
 * A series has a catalogue `labelKey` or its own `label`; `apart` keeps it out of a stack's total, `outline` draws it outlined,
 * `dashed` draws a line series dashed with open dots (an estimate). A line point's `join` lists series whose value there only
 * carries that series' line on to it (no dot, not in the tooltip).
 * @param {{id: string, kind: 'group'|'stack'|'line', labelKey: string, series: Array<{id: string, labelKey?: string, label?: string, color: string, off?: boolean, apart?: boolean, outline?: boolean, dashed?: boolean}>,
 *   chips?: Array<string>, defaultChip?: string, minSpan?: number, date: (p: Object) => string,
 *   onOpen?: ?((p: Object) => void)}} spec
 */
export function createTimeChart(spec) {
    const chart = {
        ...ChartGestures,
        spec,
        data: null,
        chip: null,
        win: null,
        hover: null,
        pinned: false,
        gesture: null,
        pointers: new Map(),
        frame: 0,
        bound: false,
        lastLayout: null,
        userZoomed: false,

        host() {
            return document.getElementById(spec.id);
        },

        canvases() {
            return [this.host()?.querySelector('canvas')];
        },

        zoomWrap() {
            return this.host()?.querySelector('.tc-zoom');
        },

        /** The series shown (the legend chips' choice, kept for the visit). */
        visible() {
            return visibleSeries(spec.id, spec.series);
        },

        /** Shows or hides a series; the axes rescale to the series shown. */
        toggle(id) {
            toggleSeries(spec.id, spec.series, id);
            this.renderLegend();
            if (this.hover !== null && !this.hoverPoint()) { this.hover = null; this.pinned = false; }
            this.draw();
        },

        /** The chips, Reset, legend, canvas and tooltip, once per host element. */
        mount() {
            const host = this.host();
            if (!host) return false;
            if (host.dataset.tc === '1') return true;
            host.dataset.tc = '1';
            // data-i18n: a language switch re-labels them without a redraw
            host.innerHTML = `<div class="tc-bar"><div class="seg tc-range" role="group" aria-label="${esc(t('ui.trends.range'))}" data-i18n-aria-label="ui.trends.range"></div>`
                + `<button type="button" class="chip tc-reset" hidden data-i18n="ui.trends.reset">${esc(t('ui.trends.reset'))}</button></div>`
                + `<div class="tc-legend" role="group" aria-label="${esc(t('ui.money.chart_series'))}" data-i18n-aria-label="ui.money.chart_series"></div>`
                + `<div class="tc-zoom"><canvas class="tc-canvas" tabindex="0" role="img" aria-label="${esc(t(spec.labelKey))}" data-i18n-aria-label="${esc(spec.labelKey)}"></canvas>`
                + '<div class="tc-tip" role="status" aria-live="polite" hidden></div></div>';
            host.querySelector('.tc-range').addEventListener('click', (e) => {
                const b = e.target.closest('[data-chip]');
                if (b) this.applyChip(b.dataset.chip);
            });
            host.querySelector('.tc-legend').addEventListener('click', (e) => {
                const b = e.target.closest('[data-series]');
                if (b) this.toggle(b.dataset.series);
            });
            host.querySelector('.tc-reset').addEventListener('click', () => this.reset());
            host.querySelector('.tc-tip').addEventListener('click', (e) => {
                if (!e.target.closest('[data-tc-open]')) return;
                const p = this.hoverPoint();
                if (p && spec.onOpen) spec.onOpen(p);
            });
            this.bound = false;
            this.bind();
            return true;
        },

        /**
         * New points (no reads). The chip and a zoom of the person's own are kept while the data allows them.
         * @param {{points: Array<Object>, fine?: Array<Object>, now: number}} data fine: day points drawn instead of the
         *   coarse ones when the window is inside them and no longer than 90 days
         */
        setData(data) {
            if (!this.mount()) return;
            const first = !this.data;
            this.data = data;
            const chips = this.chips();
            if (!chips.includes(this.chip)) this.chip = chips.includes(spec.defaultChip) ? spec.defaultChip : chips[chips.length - 1];
            this.renderChips(chips);
            this.renderLegend();
            const hasPoints = (data.points || []).some(p => this.known(p, new Set(spec.series.map(s => s.id))));
            this.host().querySelector('.tc-bar').hidden = !hasPoints;
            if (first || !this.win || !this.userZoomed) this.win = this.chipWin(this.chip);
            else this.win = clampWindow(this.win, this.bounds(), this.minSpan());
            if (this.hover !== null && !this.hoverPoint()) { this.hover = null; this.pinned = false; }
            this.syncChips();
            this.draw();
        },

        /** Chips the data's span can fill (shorter ones than the data, then All). */
        chips() {
            const b = this.bounds();
            return chipsWithin(spec.chips || RANGE_CHIPS, b.max - b.min);
        },

        renderChips(chips) {
            const el = this.host()?.querySelector('.tc-range');
            if (!el) return;
            const html = chips.map(c => `<button type="button" data-chip="${esc(c)}" aria-pressed="false">${esc(t(CHIP_KEYS[c]))}</button>`).join('');
            if (el.dataset.html !== html) { el.innerHTML = html; el.dataset.html = html; }
            el.hidden = chips.length < 2;
        },

        renderLegend() {
            const el = this.host()?.querySelector('.tc-legend');
            if (!el) return;
            el.hidden = spec.series.length < 2;
            el.innerHTML = spec.series.length < 2 ? '' : seriesChipsHtml(spec.series, this.visible());
        },

        minSpan() {
            return spec.minSpan || daysMs(5);
        },

        bounds() {
            const pts = this.data?.points || [];
            const now = this.data?.now || Date.now();
            const max = pts.length ? Math.max(...pts.map(p => p.end)) : chipWindow('1m', now).to;
            const min = pts.length ? Math.min(...pts.map(p => p.start)) : max - daysMs(30);
            // A line's first and last instants sit a little inside the plot
            const pad = spec.kind === 'line' ? Math.max((max - min) * 0.02, DAY_MS) : 0;
            return { min: Math.min(min - pad, max - this.minSpan()), max: max + (spec.kind === 'line' ? pad : 0) };
        },

        chipWin(chip) {
            const b = this.bounds();
            // The chip's months back from the end of the data (a past period's chart ends with that period)
            const w = chipWindow(chip, b.max - 1, b.min);
            return clampWindow(chip === 'all' ? { from: b.min, to: b.max } : { from: w.from, to: b.max }, b, this.minSpan());
        },

        applyChip(chip, draw = true) {
            this.chip = chip;
            this.userZoomed = false;
            this.win = this.chipWin(chip);
            this.hover = null;
            this.pinned = false;
            this.syncChips();
            if (draw) this.draw();
        },

        reset() {
            this.applyChip(this.chip);
        },

        zoomed() {
            if (!this.win) return false;
            const w = this.chipWin(this.chip);
            return Math.abs(w.from - this.win.from) > DAY_MS / 2 || Math.abs(w.to - this.win.to) > DAY_MS / 2;
        },

        syncChips() {
            const host = this.host();
            if (!host) return;
            host.querySelectorAll('.tc-range [data-chip]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.chip === this.chip)));
            const reset = host.querySelector('.tc-reset');
            if (reset) reset.hidden = !this.zoomed();
        },

        setWindow(win) {
            this.userZoomed = true;
            this.win = clampWindow(win, this.bounds(), this.minSpan());
            this.syncChips();
            this.schedule();
        },

        /** The points in a window: the day points when zoomed inside them (≤ 90 days), else the coarse ones. */
        points(win = this.win) {
            if (!win) return [];
            const fine = this.data?.fine || [];
            if (fineFits(fine, win)) return barsInWindow(fine, win);
            const pts = this.data?.points || [];
            return spec.kind === 'line' ? inWindow(pts.map(p => ({ ...p, end: p.start + 1 })), win) : barsInWindow(pts, win);
        },

        /** A point has a figure in one of the series shown (a value that only joins a line, `p.join`, is not one). */
        known(p, visible = this.visible()) {
            return spec.series.some(s => visible.has(s.id) && this.own(p, s));
        },

        /** The point's own figure of a series (not one that only joins a dashed part of the line to it). */
        own(p, s) {
            return finite(p.values?.[s.id]) && !(Array.isArray(p.join) && p.join.includes(s.id));
        },

        /** ← → step through the points that have a figure. */
        navPoints() {
            const visible = this.visible();
            return this.points().filter(p => this.known(p, visible));
        },

        mid(p) {
            return spec.kind === 'line' ? p.start : (p.start + p.end) / 2;
        },

        /** The tooltip of a point: its date, each series shown with its figure, and a stack's total. */
        tipModel(p) {
            const visible = this.visible();
            const shown = spec.series.filter(s => visible.has(s.id) && this.own(p, s));
            const line = (s) => `${seriesName(s)} ${moneyText(p.values[s.id], 'signed')}`;
            // A series kept apart (Withdrawals on Spending) is not in the stack's total; its line comes after it
            const inTotal = shown.filter(s => !s.apart);
            const lines = inTotal.map(line);
            if (spec.kind === 'stack' && inTotal.length > 1) {
                const total = stackTotal(inTotal.map(s => p.values[s.id]));
                lines.push(t('ui.money.tip_total', { amount: moneyText(total, 'signed') }));
            }
            lines.push(...shown.filter(s => s.apart).map(line));
            return { date: spec.date(p), lines };
        },

        schedule() {
            if (this.frame) return;
            const run = () => { this.frame = 0; this.draw(); };
            this.frame = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(run) : setTimeout(run, 16);
        },

        setHover(tm) {
            this.hover = tm;
            this.schedule();
        },

        hoverPoint() {
            if (this.hover === null) return null;
            const pts = this.navPoints();
            if (!pts.length) return null;
            const inside = spec.kind !== 'line' ? pts.find(p => this.hover >= p.start && this.hover < p.end) : null;
            if (inside) return inside;
            let best = pts[0];
            pts.forEach(p => { if (Math.abs(this.mid(p) - this.hover) < Math.abs(this.mid(best) - this.hover)) best = p; });
            return best;
        },

        /** The figures the value axis must take in: each bar shown, a stack's ends, a line's points. */
        scaleValues(pts, visible) {
            const ids = spec.series.filter(s => visible.has(s.id)).map(s => s.id);
            if (spec.kind === 'stack') return pts.flatMap(p => stackEnds(ids.map(id => p.values?.[id])));
            return pts.flatMap(p => ids.map(id => p.values?.[id]).filter(finite));
        },

        draw() {
            const canvas = this.canvases()[0];
            if (!canvas || !this.data || !this.win) return;
            const visible = this.visible();
            const pts = this.points().filter(p => this.known(p, visible));
            this.syncTitle(pts);
            const ctx = canvas.getContext?.('2d');
            if (!ctx) return;
            const wrap = canvas.parentElement;
            const empty = wrap?.querySelector(':scope > .tc-nodata');
            if (!pts.length) {
                // No stale bars under the note
                ctx.clearRect(0, 0, canvas.width, canvas.height);
                canvas.hidden = true;
                if (!empty) {
                    const note = document.createElement('p');
                    note.className = 'tc-nodata ins-hint';
                    note.dataset.i18n = 'ui.money.chart_no_data';
                    note.textContent = t('ui.money.chart_no_data');
                    canvas.after(note);
                }
                this.renderTip();
                return;
            }
            canvas.hidden = false;
            empty?.remove();
            const w = Math.max(260, wrap?.clientWidth || 600);
            const h = isDesktop() ? 200 : 170;
            const dpr = Math.min(3, window.devicePixelRatio || 1);
            canvas.width = Math.round(w * dpr);
            canvas.height = Math.round(h * dpr);
            canvas.style.setProperty('--h', `${h}px`);
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            ctx.clearRect(0, 0, w, h);
            const scale = moneyScale(this.scaleValues(pts, visible), { zero: spec.kind !== 'line' });
            ctx.font = '12px Arial';
            const left = Math.ceil(Math.max(28, ...scale.ticks.map(v => ctx.measureText(formatRupeesShort(v))?.width || 0)) + 8);
            const plotW = w - left - PAD.right;
            const plotH = h - PAD.top - PAD.bottom;
            const { from, to } = this.win;
            const L = { left, plotW, x: (tm) => left + ((tm - from) / (to - from)) * plotW, t: (x) => from + ((x - left) / plotW) * (to - from) };
            this.lastLayout = L;
            const y = (v) => PAD.top + plotH - ((v - scale.lo) / (scale.hi - scale.lo)) * plotH;
            this.axes(ctx, L, scale, y, w, h, plotH, pts);
            ctx.save();
            ctx.beginPath();
            ctx.rect(L.left, PAD.top - 4, L.plotW, plotH + 8);
            ctx.clip();
            const series = spec.series.filter(s => visible.has(s.id));
            // A dashed series (an estimate) under the others
            if (spec.kind === 'line') [...series].sort((a, b) => Number(!!b.dashed) - Number(!!a.dashed)).forEach(s => this.drawLine(ctx, L, y, pts, s));
            else this.drawBars(ctx, L, y, pts, series);
            this.drawCross(ctx, L, y, plotH, series);
            ctx.restore();
            this.renderTip();
        },

        /** The bars drawn: 'month', 'week' or 'day' (null for a line or no bars). */
        barGran(pts) {
            if (spec.kind === 'line' || !pts.length) return null;
            const g = pts[0].gran || 'day';
            return pts.every(p => (p.gran || 'day') === g) ? g : null;
        },

        /**
         * A chart title that names its bars (D-096): `spec.titleKeys[gran]` into `spec.titleId`, so "by month" is said only
         * over month bars ("by day" zoomed into the period, "by week" beyond 90 days). Hidden charts leave it alone.
         */
        syncTitle(pts) {
            if (!spec.titleId || !spec.titleKeys || this.host()?.hidden) return;
            const key = spec.titleKeys[this.barGran(pts) || ''];
            const el = key ? document.getElementById(spec.titleId) : null;
            if (!el || el.dataset.i18n === key) return;
            el.dataset.i18n = key;
            el.textContent = t(key);
        },

        axes(ctx, L, scale, y, w, h, plotH, pts) {
            ctx.strokeStyle = token('--line');
            ctx.lineWidth = 1;
            ctx.fillStyle = token('--ink-2');
            ctx.textAlign = 'right';
            ctx.textBaseline = 'middle';
            scale.ticks.forEach(v => {
                ctx.strokeStyle = token(v === 0 ? '--line-strong' : '--line');
                ctx.beginPath();
                ctx.moveTo(L.left, Math.round(y(v)) + 0.5);
                ctx.lineTo(w - PAD.right, Math.round(y(v)) + 0.5);
                ctx.stroke();
                ctx.fillText(formatRupeesShort(v), L.left - 6, y(v));
            });
            ctx.strokeStyle = token('--line');
            ctx.textBaseline = 'alphabetic';
            // Bars: a date under the middle of its bar (a tick on a bar's start), none at the right edge
            const starts = spec.kind !== 'line' ? new Map(pts.map(p => [p.start, p])) : null;
            // Month bars get month ticks (D-096): a short window of months never shows day dates under them
            timeTicks(this.win.from, this.win.to, L.plotW, getLang(), { months: this.barGran(pts) === 'month' }).forEach(tk => {
                if (starts && tk.t >= this.win.to - 1) return;
                const bar = starts?.get(tk.t);
                const x = bar ? L.x(this.mid(bar)) : L.x(tk.t);
                ctx.beginPath();
                ctx.moveTo(x + 0.5, PAD.top + plotH);
                ctx.lineTo(x + 0.5, PAD.top + plotH + 4);
                ctx.stroke();
                const half = (ctx.measureText(tk.label)?.width || 0) / 2;
                ctx.textAlign = 'center';
                ctx.fillText(tk.label, Math.min(Math.max(x, L.left + half), w - PAD.right - half), h - 6);
            });
        },

        /** Side by side (group) or one on top of the other (stack), one colour a series. */
        drawBars(ctx, L, y, pts, series) {
            const base = y(0);
            const chosen = this.hoverPoint();
            const n = spec.kind === 'stack' ? 1 : series.length;
            pts.forEach(p => {
                const x0 = L.x(p.start);
                const slot = L.x(p.end) - x0;
                const groupW = Math.max(1, Math.min(28 * n, slot * 0.8));
                const barW = groupW / n;
                const left = x0 + (slot - groupW) / 2;
                ctx.globalAlpha = chosen && chosen.key !== p.key ? 0.55 : 1;
                series.forEach((s, i) => {
                    const v = p.values?.[s.id];
                    if (!finite(v)) return;
                    ctx.fillStyle = colorOf(s.color, v);
                    if (spec.kind === 'stack') {
                        // This series sits on the ones before it (above ₹0 or below)
                        const side = v >= 0 ? 0 : 1;
                        const from = stackEnds(series.slice(0, i).map(x => p.values?.[x.id]))[side];
                        const end = stackEnds(series.slice(0, i + 1).map(x => p.values?.[x.id]))[side];
                        const top = Math.min(y(from), y(end));
                        const hgt = Math.max(1, Math.abs(y(end) - y(from)));
                        if (s.outline) {
                            // Outlined, a faint fill: Withdrawals' look on every chart (whether in the total is `apart`)
                            const alpha = ctx.globalAlpha;
                            ctx.globalAlpha = alpha * 0.2;
                            ctx.fillRect(left, top, barW, hgt);
                            ctx.globalAlpha = alpha;
                            ctx.strokeStyle = ctx.fillStyle;
                            ctx.lineWidth = 1.5;
                            ctx.strokeRect(left + 0.75, top + 0.75, Math.max(0, barW - 1.5), Math.max(0, hgt - 1.5));
                        } else {
                            ctx.fillRect(left, top, barW, hgt);
                        }
                    } else {
                        ctx.fillRect(left + i * barW + (n > 1 ? 0.5 : 0), Math.min(y(v), base), Math.max(1, barW - (n > 1 ? 1 : 0)), Math.max(1, Math.abs(y(v) - base)));
                    }
                });
            });
            ctx.globalAlpha = 1;
        },

        /**
         * One series as a line with a dot a point. `dashed` (an estimate): a dashed line and open dots, in the series'
         * colour, so it reads apart in every theme. A value in `p.join` only carries the line on to that point (no dot).
         */
        drawLine(ctx, L, y, pts, s) {
            const col = colorOf(s.color, 1);
            ctx.strokeStyle = col;
            ctx.fillStyle = col;
            ctx.lineWidth = 2.25;
            const shown = pts.filter(p => finite(p.values?.[s.id]));
            if (s.dashed && typeof ctx.setLineDash === 'function') ctx.setLineDash(DASH);
            ctx.beginPath();
            shown.forEach((p, i) => (i ? ctx.lineTo(L.x(p.start), y(p.values[s.id])) : ctx.moveTo(L.x(p.start), y(p.values[s.id]))));
            ctx.stroke();
            if (typeof ctx.setLineDash === 'function') ctx.setLineDash([]);
            shown.filter(p => this.own(p, s)).forEach(p => {
                ctx.beginPath();
                ctx.arc(L.x(p.start), y(p.values[s.id]), 3, 0, Math.PI * 2);
                if (s.dashed) {
                    ctx.fillStyle = token('--surface');
                    ctx.fill();
                    ctx.lineWidth = 1.5;
                    ctx.stroke();
                    ctx.fillStyle = col;
                } else {
                    ctx.fill();
                }
            });
        },

        /** Crosshair at the chosen point (and the drag-select band); a line marks each series' figure there. */
        drawCross(ctx, L, y, plotH, series) {
            const g = this.gesture;
            if (g?.mode === 'select' && Math.abs(g.x1 - g.x0) > 2) {
                ctx.fillStyle = token('--accent-soft') || token('--surface-3');
                ctx.fillRect(Math.min(g.x0, g.x1), PAD.top, Math.abs(g.x1 - g.x0), plotH);
            }
            const p = this.hoverPoint();
            if (!p) return;
            const x = Math.round(L.x(this.mid(p))) + 0.5;
            ctx.strokeStyle = token('--ink-2');
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(x, PAD.top);
            ctx.lineTo(x, PAD.top + plotH);
            ctx.stroke();
            if (spec.kind !== 'line') return;
            series.filter(s => this.own(p, s)).forEach(s => {
                ctx.fillStyle = token('--surface');
                ctx.beginPath();
                ctx.arc(x, y(p.values[s.id]), 5, 0, Math.PI * 2);
                ctx.fill();
                ctx.fillStyle = colorOf(s.color, 1);
                ctx.beginPath();
                ctx.arc(x, y(p.values[s.id]), 3.5, 0, Math.PI * 2);
                ctx.fill();
            });
        },

        renderTip() {
            const tip = this.host()?.querySelector('.tc-tip');
            if (!tip) return;
            const p = this.hoverPoint();
            const L = this.lastLayout;
            if (!p || !L) { tip.hidden = true; return; }
            const m = this.tipModel(p);
            const open = spec.onOpen && p.open !== false
                ? `<button type="button" class="btn btn-ghost btn-sm tc-open" data-tc-open>${esc(t('ui.money.open'))} ›</button>` : '';
            tip.innerHTML = `<div class="tc-tip-date">${esc(m.date)}</div>${m.lines.map(l => `<div class="tc-tip-line">${esc(l)}</div>`).join('')}${open}`;
            tip.hidden = false;
            const wrapW = tip.parentElement?.clientWidth || 0;
            const x = L.x(this.mid(p));
            const tipW = tip.offsetWidth;
            let left = x > wrapW / 2 ? x - tipW - 12 : x + 12;
            left = Math.max(0, Math.min(left, wrapW - tipW));
            tip.style.setProperty('--tip-x', `${Math.round(left)}px`);
        }
    };
    return chart;
}
