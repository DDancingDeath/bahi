/**
 * @fileoverview Rate trends charts (D-042): the rate chart and the kg chart on one time axis, drawn on canvas.
 * Range chips, pinch / drag / Ctrl+wheel / drag-select zoom, and one tooltip and crosshair shared by both charts.
 * A vertical swipe on a phone still scrolls the page (touch-action: pan-y); a sideways drag pans.
 * Data and maths are in utils/rate-chart.js.
 * @module ui/rate-chart-view
 */

import {
    DAY_MS, chipWindow, clampWindow, inWindow, mixedPoints, niceScale, panWindow, pickGranularity, timeTicks, tipModel, zoomWindow
} from '../utils/rate-chart.js';
import { Helpers } from '../utils/helpers.js';
import { formatRupees } from '../utils/money.js';
import { t, getLang } from '../i18n/index.js';

const esc = (v) => Helpers.escapeHtml(v == null ? '' : String(v));
const token = (name) => (typeof getComputedStyle === 'function' ? getComputedStyle(document.documentElement).getPropertyValue(name).trim() : '');
const KINDS = ['purchase', 'retail', 'wholesale'];
const KIND_KEYS = { purchase: 'ui.trends.purchase', retail: 'ui.trends.retail', wholesale: 'ui.trends.wholesale' };
const LONG_PRESS_MS = 350;
const SLOP_PX = 8;
const MIN_SPAN = { day: 5 * DAY_MS, other: 14 * DAY_MS };
const PAD = { right: 10, lineTop: 10, barTop: 12, bottom: 22 };

const isDesktop = () => typeof matchMedia === 'function' && matchMedia('(min-width: 1024px)').matches;
const kgAxis = (v) => (v >= 100000 ? `${(v / 100000).toLocaleString('en-IN', { maximumFractionDigits: 1 })} L` : Math.round(v).toLocaleString('en-IN'));
/** Axis ₹ with as many decimals as the step needs, so no two labels read the same. */
const rateAxisFor = (scale) => (v) => formatRupees(v, scale.decimals ? { decimals: scale.decimals } : {});

export const RateChartView = {
    /** @type {?Object} */ data: null,
    chip: null,
    win: null,
    hover: null,
    pinned: false,
    gesture: null,
    pointers: new Map(),
    frame: 0,
    bound: false,

    /**
     * New data for the open item (no reads): points per granularity, set-rate steps, colours, the chip.
     * @param {{points: {day: Array, week: Array, month: Array}, dailyFrom: ?number, steps: ?Object, cutoffMs: number,
     *   now: number, colors: Object, onRange?: Function}} data
     */
    setData(data) {
        this.data = data;
        if (!this.chip) this.chip = isDesktop() ? '1y' : '6m';
        this.hover = null;
        this.pinned = false;
        this.applyChip(this.chip, false);
        this.bind();
    },

    /** First and last instant with data. */
    bounds() {
        const d = this.data;
        const all = [...(d?.points.week || []), ...(d?.points.month || []), ...(d?.points.day || [])];
        const now = d?.now || Date.now();
        const to = chipWindow('1m', now).to;
        const min = all.length ? Math.min(...all.map(p => p.start)) : to - 30 * DAY_MS;
        return { min: Math.min(min, to - 7 * DAY_MS), max: to };
    },

    chipWin(chip) {
        const b = this.bounds();
        return clampWindow(chipWindow(chip, this.data?.now || Date.now(), b.min), b);
    },

    applyChip(chip, draw = true) {
        this.chip = chip;
        this.win = this.chipWin(chip);
        this.syncChips();
        this.data?.onRange?.(this.win, chip);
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
        document.querySelectorAll('#rtRangeChips [data-chip]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.chip === this.chip)));
        const reset = document.getElementById('rtZoomReset');
        if (reset) reset.hidden = !this.zoomed();
    },

    setWindow(win) {
        this.win = clampWindow(win, this.bounds(), this.gran(win) === 'day' ? MIN_SPAN.day : MIN_SPAN.other);
        this.syncChips();
        this.data?.onRange?.(this.win, this.zoomed() ? null : this.chip);
        this.schedule();
    },

    gran(win = this.win) {
        return pickGranularity(win, this.data?.dailyFrom ?? null);
    },

    points(win = this.win) {
        const g = this.gran(win);
        const p = this.data?.points;
        const list = g === 'day' ? mixedPoints(p?.day, p?.week, this.data?.dailyFrom) : p?.[g];
        return inWindow(list || [], win);
    },

    // ---------- drawing ----------

    canvases() {
        return [document.getElementById('rtRateChart'), document.getElementById('rtVolumeChart')];
    },

    prep(canvas, cssH) {
        const ctx = canvas?.getContext?.('2d');
        if (!ctx) return null;
        canvas.hidden = false;
        canvas.parentElement?.querySelector(':scope > .rt-nodata')?.remove();
        const w = Math.max(280, canvas.parentElement?.clientWidth || 600);
        const dpr = Math.min(3, window.devicePixelRatio || 1);
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(cssH * dpr);
        canvas.style.setProperty('--h', `${cssH}px`);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, w, cssH);
        return { canvas, ctx, w, h: cssH };
    },

    noData(canvas, key) {
        if (!canvas) return;
        canvas.hidden = true;
        if (canvas.parentElement?.querySelector(':scope > .rt-nodata')) return;
        const note = document.createElement('p');
        note.className = 'rt-nodata rt-muted';
        note.textContent = t(key);
        canvas.after(note);
    },

    schedule() {
        if (this.frame) return;
        const run = () => { this.frame = 0; this.draw(); };
        this.frame = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(run) : setTimeout(run, 16);
    },

    /** The scales both charts share: the plot's left edge and the time → x mapping. */
    layout(w, rateScale, kgScale, ctx) {
        ctx.font = '12px Arial';
        const widths = [...rateScale.ticks.map(rateAxisFor(rateScale)), ...kgScale.ticks.map(kgAxis)].map(s => (ctx.measureText(s)?.width || 0));
        const left = Math.ceil(Math.max(30, ...widths) + 8);
        const plotW = w - left - PAD.right;
        const { from, to } = this.win;
        return { left, plotW, x: (tm) => left + ((tm - from) / (to - from)) * plotW, t: (x) => from + ((x - left) / plotW) * (to - from) };
    },

    rateValues(pts) {
        const d = this.data;
        const vals = [];
        pts.forEach(p => KINDS.forEach(k => {
            if (p.actual[k] !== null) vals.push(p.actual[k]);
            if (p.set[k] !== null) vals.push(p.set[k]);
        }));
        KINDS.forEach(k => (d?.steps?.[k] || []).forEach((s, i, arr) => {
            const end = i + 1 < arr.length ? arr[i + 1].at : d.now;
            if (s.rate !== null && end > Math.max(this.win.from, d.cutoffMs) && s.at < this.win.to && d.cutoffMs > 0) vals.push(s.rate);
        }));
        return vals;
    },

    draw() {
        const [rc, kc] = this.canvases();
        if (!rc || !kc || !this.data || !this.win) return;
        const pts = this.points();
        const phone = !isDesktop();
        const rate = this.prep(rc, phone ? 220 : 260);
        const kg = this.prep(kc, phone ? 130 : 150);
        if (!rate || !kg) return;
        const vals = this.rateValues(pts);
        if (!vals.length) this.noData(rc, 'ui.trends.no_data');
        const kgMax = Math.max(0, ...pts.map(p => Math.max(p.kgBought, p.kgSold)));
        if (!(kgMax > 0)) this.noData(kc, this.data.kgNote || 'ui.trends.no_data');
        if (!vals.length && !(kgMax > 0)) return this.renderTip();
        const lo = Math.min(...vals, Infinity);
        const hi = Math.max(...vals, -Infinity);
        const pad = Math.max((hi - lo) * 0.08, 0.5);
        const rateScale = vals.length ? niceScale(Math.max(0, lo - pad), hi + pad, 4) : niceScale(0, 1);
        const kgScale = niceScale(0, kgMax > 0 ? kgMax : 1, 3);
        const L = this.layout(rate.w, rateScale, kgScale, rate.ctx);
        this.lastLayout = L;
        if (vals.length) this.drawRate(rate, L, rateScale, pts);
        if (kgMax > 0) this.drawKg(kg, L, kgScale, pts);
        this.renderTip();
        return undefined;
    },

    axes(c, L, scale, top, fmt) {
        const { ctx, w, h } = c;
        const plotH = h - top - PAD.bottom;
        const y = (v) => top + plotH - ((v - scale.lo) / (scale.hi - scale.lo)) * plotH;
        ctx.strokeStyle = token('--line');
        ctx.lineWidth = 1;
        ctx.fillStyle = token('--ink-2');
        ctx.font = '12px Arial';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        scale.ticks.forEach(v => {
            ctx.beginPath();
            ctx.moveTo(L.left, Math.round(y(v)) + 0.5);
            ctx.lineTo(w - PAD.right, Math.round(y(v)) + 0.5);
            ctx.stroke();
            ctx.fillText(fmt(v), L.left - 6, y(v));
        });
        ctx.textBaseline = 'alphabetic';
        const ticks = timeTicks(this.win.from, this.win.to, L.plotW, getLang());
        ticks.forEach(tk => {
            const x = L.x(tk.t);
            ctx.beginPath();
            ctx.moveTo(x + 0.5, top + plotH);
            ctx.lineTo(x + 0.5, top + plotH + 4);
            ctx.stroke();
            const half = (ctx.measureText(tk.label)?.width || 0) / 2;
            ctx.textAlign = 'center';
            ctx.fillText(tk.label, Math.min(Math.max(x, L.left + half), w - PAD.right - half), h - 6);
        });
        return { y, plotH };
    },

    clip(ctx, L, top, plotH) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(L.left, top - 4, L.plotW, plotH + 8);
        ctx.clip();
    },

    mid(p) {
        return (p.start + p.end) / 2;
    },

    drawRate(c, L, scale, pts) {
        const { ctx } = c;
        const d = this.data;
        const { y, plotH } = this.axes(c, L, scale, PAD.lineTop, rateAxisFor(scale));
        this.clip(ctx, L, PAD.lineTop, plotH);
        // The margin band between the actual buy and sell rates: green while selling above cost, red below
        for (let i = 0; i + 1 < pts.length; i++) {
            const a = pts[i];
            const b = pts[i + 1];
            if (b.start !== a.end || a.sell === null || b.sell === null || a.actual.purchase === null || b.actual.purchase === null) continue;
            // The segment takes the sign of the larger margin of its two ends
            const loss = Math.abs(a.margin) >= Math.abs(b.margin) ? a.margin < 0 : b.margin < 0;
            ctx.fillStyle = token(loss ? '--negative-soft' : '--positive-soft');
            ctx.beginPath();
            ctx.moveTo(L.x(this.mid(a)), y(a.sell));
            ctx.lineTo(L.x(this.mid(b)), y(b.sell));
            ctx.lineTo(L.x(this.mid(b)), y(b.actual.purchase));
            ctx.lineTo(L.x(this.mid(a)), y(a.actual.purchase));
            ctx.closePath();
            ctx.fill();
        }
        // Set rate (Items & rates): a thin step line from when Bahi started recording it
        if (d.cutoffMs > 0) {
            KINDS.forEach(k => {
                const steps = d.steps?.[k] || [];
                ctx.strokeStyle = d.colors[k];
                ctx.lineWidth = 1.25;
                ctx.beginPath();
                let started = false;
                steps.forEach((s, i) => {
                    const from = Math.max(s.at, d.cutoffMs, this.win.from);
                    const to = Math.min(i + 1 < steps.length ? steps[i + 1].at : d.now, d.now, this.win.to);
                    if (s.rate === null || !(to > from)) { started = false; return; }
                    if (!started) ctx.moveTo(L.x(from), y(s.rate));
                    else ctx.lineTo(L.x(from), y(s.rate));
                    ctx.lineTo(L.x(to), y(s.rate));
                    started = true;
                });
                ctx.stroke();
            });
        }
        // Actual rate from bills: the main line, a gap where a period has no bills
        const spacing = pts.length > 1 ? L.plotW / pts.length : L.plotW;
        KINDS.forEach(k => {
            ctx.strokeStyle = d.colors[k];
            ctx.fillStyle = d.colors[k];
            ctx.lineWidth = 2.25;
            ctx.beginPath();
            pts.forEach((p, i) => {
                const v = p.actual[k];
                if (v === null) return;
                const prev = pts[i - 1];
                const joined = prev && prev.end === p.start && prev.actual[k] !== null;
                if (joined) ctx.lineTo(L.x(this.mid(p)), y(v));
                else ctx.moveTo(L.x(this.mid(p)), y(v));
            });
            ctx.stroke();
            pts.forEach((p, i) => {
                const v = p.actual[k];
                if (v === null) return;
                const alone = !(pts[i - 1]?.end === p.start && pts[i - 1]?.actual[k] !== null) && !(pts[i + 1]?.start === p.end && pts[i + 1]?.actual[k] !== null);
                if (!alone && spacing < 9) return;
                ctx.beginPath();
                ctx.arc(L.x(this.mid(p)), y(v), 2.5, 0, Math.PI * 2);
                ctx.fill();
            });
        });
        // Sold below cost: a small red mark at the foot of the plot
        ctx.fillStyle = token('--negative');
        pts.forEach(p => {
            if (!(p.margin < 0)) return;
            const x = L.x(this.mid(p));
            const base = PAD.lineTop + plotH;
            ctx.beginPath();
            ctx.moveTo(x, base - 7);
            ctx.lineTo(x - 4, base);
            ctx.lineTo(x + 4, base);
            ctx.closePath();
            ctx.fill();
        });
        this.drawOverlay(ctx, L, PAD.lineTop, plotH, (p) => KINDS.map(k => [p.actual[k], d.colors[k]]).filter(([v]) => v !== null).map(([v, col]) => [y(v), col]));
        ctx.restore();
    },

    drawKg(c, L, scale, pts) {
        const { ctx } = c;
        const d = this.data;
        const { y, plotH } = this.axes(c, L, scale, PAD.barTop, kgAxis);
        this.clip(ctx, L, PAD.barTop, plotH);
        const base = y(0);
        pts.forEach(p => {
            const x0 = L.x(p.start);
            const x1 = L.x(p.end);
            const slot = x1 - x0;
            const barW = Math.max(1, Math.min(18, slot * 0.4));
            const cx = (x0 + x1) / 2;
            ctx.fillStyle = d.colors.bought;
            ctx.fillRect(cx - barW - 0.5, y(p.kgBought), barW, base - y(p.kgBought));
            ctx.fillStyle = d.colors.sold;
            ctx.fillRect(cx + 0.5, y(p.kgSold), barW, base - y(p.kgSold));
        });
        this.drawOverlay(ctx, L, PAD.barTop, plotH, () => []);
        ctx.restore();
    },

    /** Crosshair at the chosen point and the drag-select band. */
    drawOverlay(ctx, L, top, plotH, dots) {
        const g = this.gesture;
        if (g?.mode === 'select' && Math.abs(g.x1 - g.x0) > 2) {
            ctx.fillStyle = token('--accent-soft') || token('--surface-3');
            ctx.fillRect(Math.min(g.x0, g.x1), top, Math.abs(g.x1 - g.x0), plotH);
        }
        const p = this.hoverPoint();
        if (!p) return;
        const x = Math.round(L.x(this.mid(p))) + 0.5;
        ctx.strokeStyle = token('--ink-2');
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x, top);
        ctx.lineTo(x, top + plotH);
        ctx.stroke();
        dots(p).forEach(([yy, col]) => {
            ctx.fillStyle = token('--surface');
            ctx.beginPath();
            ctx.arc(x, yy, 4.5, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = col;
            ctx.beginPath();
            ctx.arc(x, yy, 3, 0, Math.PI * 2);
            ctx.fill();
        });
    },

    hoverPoint() {
        if (this.hover === null) return null;
        const pts = this.points();
        if (!pts.length) return null;
        const inside = pts.find(p => this.hover >= p.start && this.hover < p.end);
        if (inside) return inside;
        let best = pts[0];
        pts.forEach(p => { if (Math.abs(this.mid(p) - this.hover) < Math.abs(this.mid(best) - this.hover)) best = p; });
        return best;
    },

    renderTip() {
        const tip = document.getElementById('rtTip');
        if (!tip) return;
        const p = this.hoverPoint();
        const L = this.lastLayout;
        if (!p || !L) {
            tip.hidden = true;
            return;
        }
        const m = tipModel(p, getLang());
        const rows = m.rows.filter(r => r.set || r.actual).map(r => {
            const parts = [];
            if (r.set) parts.push(esc(t('ui.trends.tip_set', { rate: r.set })));
            if (r.actual) parts.push(esc(t('ui.trends.tip_actual', { rate: r.actual })) + (r.gap ? ` <span class="rt-tip-gap">(${esc(r.gap)})</span>` : ''));
            return `<div class="rt-tip-line"><i class="rt-sw-${esc(r.kind)}"></i><span class="rt-tip-kind">${esc(t(KIND_KEYS[r.kind]))}</span> <span>${parts.join(' · ')}</span></div>`;
        }).join('');
        tip.innerHTML = `<div class="rt-tip-date">${esc(m.date)}</div>${rows}
            ${m.margin ? `<div class="rt-tip-line rt-tip-margin${p.margin < 0 ? ' rt-neg' : ''}">${esc(t('ui.trends.tip_margin', { rate: m.margin }))}</div>` : ''}
            <div class="rt-tip-line rt-tip-kg">${esc(t('ui.trends.bought'))} ${esc(m.bought)} · ${esc(t('ui.trends.sold'))} ${esc(m.sold)}</div>`;
        tip.hidden = false;
        const wrap = tip.parentElement;
        const canvas = document.getElementById('rtRateChart');
        const x = (canvas?.offsetLeft || 0) + L.x(this.mid(p));
        const wrapW = wrap?.clientWidth || 0;
        const tipW = tip.offsetWidth;
        let left = x > wrapW / 2 ? x - tipW - 12 : x + 12;
        left = Math.max(0, Math.min(left, wrapW - tipW));
        tip.style.setProperty('--tip-x', `${Math.round(left)}px`);
        tip.style.setProperty('--tip-y', `${Math.round((canvas?.offsetTop || 0) + 4)}px`);
    },

    // ---------- gestures ----------

    bind() {
        if (this.bound) return;
        const wrap = document.getElementById('rtZoom');
        if (!wrap) return;
        this.bound = true;
        this.canvases().forEach(c => {
            if (!c) return;
            c.addEventListener('pointerdown', (e) => this.onDown(e, c));
            c.addEventListener('pointermove', (e) => this.onMove(e, c));
            c.addEventListener('pointerup', (e) => this.onUp(e, c));
            c.addEventListener('pointercancel', (e) => this.onCancel(e));
            c.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse' && !this.gesture && !this.pinned) this.setHover(null); });
            c.addEventListener('wheel', (e) => this.onWheel(e, c), { passive: false });
            c.addEventListener('dblclick', () => this.reset());
            c.addEventListener('keydown', (e) => this.onKey(e));
        });
        document.addEventListener('pointerdown', (e) => {
            if (this.pinned && !wrap.contains(e.target)) { this.pinned = false; this.setHover(null); }
        });
    },

    localX(e, c) {
        return e.clientX - c.getBoundingClientRect().left;
    },

    timeAt(e, c) {
        const L = this.lastLayout;
        return L ? L.t(this.localX(e, c)) : null;
    },

    setHover(tm) {
        this.hover = tm;
        this.schedule();
    },

    onDown(e, c) {
        this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (this.pointers.size === 2) {
            clearTimeout(this.gesture?.timer);
            const [a, b] = [...this.pointers.values()];
            this.gesture = { mode: 'pinch', dist: Math.hypot(a.x - b.x, a.y - b.y), win: { ...this.win }, at: this.timeAt({ clientX: (a.x + b.x) / 2 }, c) };
            return;
        }
        if (this.pointers.size > 2) return;
        const g = { mode: null, x: e.clientX, y: e.clientY, t0: Date.now(), win: { ...this.win }, type: e.pointerType, x0: this.localX(e, c), x1: this.localX(e, c), c };
        if (e.pointerType === 'mouse') {
            if (e.button !== 0) return;
            g.mode = 'press';
        } else {
            g.timer = setTimeout(() => {
                if (this.gesture === g && !g.mode) {
                    g.mode = 'scrub';
                    this.pinned = true;
                    this.setHover(this.timeAt(e, c));
                }
            }, LONG_PRESS_MS);
        }
        this.gesture = g;
    },

    onMove(e, c) {
        if (this.pointers.has(e.pointerId)) this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        const g = this.gesture;
        if (!g) {
            if (e.pointerType === 'mouse' && !this.pinned) this.setHover(this.timeAt(e, c));
            return;
        }
        if (g.mode === 'pinch') {
            const [a, b] = [...this.pointers.values()];
            if (!a || !b) return;
            const dist = Math.hypot(a.x - b.x, a.y - b.y);
            if (dist > 10 && g.dist > 10) this.setWindow(zoomWindow(g.win, g.dist / dist, g.at, this.bounds()));
            e.preventDefault();
            return;
        }
        const dx = e.clientX - g.x;
        const dy = e.clientY - g.y;
        if (g.mode === 'press' && Math.abs(dx) > SLOP_PX) {
            g.mode = 'select';
            c.setPointerCapture?.(e.pointerId);
        }
        if (g.mode === 'select') {
            g.x1 = this.localX(e, c);
            this.setHover(this.timeAt(e, c));
            return;
        }
        if (e.pointerType === 'mouse') {
            if (!this.pinned) this.setHover(this.timeAt(e, c));
            return;
        }
        if (!g.mode && (Math.abs(dx) > SLOP_PX || Math.abs(dy) > SLOP_PX)) {
            clearTimeout(g.timer);
            if (Math.abs(dx) > Math.abs(dy)) {
                g.mode = 'pan';
                c.setPointerCapture?.(e.pointerId);
            } else {
                this.gesture = null;
                return;
            }
        }
        if (g.mode === 'pan') {
            const L = this.lastLayout;
            if (!L) return;
            const span = g.win.to - g.win.from;
            this.setWindow(panWindow(g.win, -(dx / L.plotW) * span, this.bounds()));
        } else if (g.mode === 'scrub') {
            this.setHover(this.timeAt(e, c));
        }
    },

    onUp(e, c) {
        this.pointers.delete(e.pointerId);
        const g = this.gesture;
        if (!g) return;
        clearTimeout(g.timer);
        if (g.mode === 'pinch') {
            if (this.pointers.size === 0) this.gesture = null;
            return;
        }
        this.gesture = null;
        if (g.mode === 'select') {
            const L = this.lastLayout;
            if (L && Math.abs(g.x1 - g.x0) > 10) {
                const a = L.t(Math.min(g.x0, g.x1));
                const b = L.t(Math.max(g.x0, g.x1));
                this.setWindow({ from: a, to: b });
            }
            this.schedule();
            return;
        }
        if (!g.mode && e.pointerType !== 'mouse') {
            // A tap shows the values there; a second tap on the same point hides them
            const tm = this.timeAt(e, c);
            const before = this.hoverPoint();
            this.hover = tm;
            const now = this.hoverPoint();
            if (this.pinned && before && now && before.key === now.key) {
                this.pinned = false;
                this.setHover(null);
            } else {
                this.pinned = true;
                this.setHover(tm);
            }
        } else if (g.mode === 'press') {
            this.pinned = !this.pinned;
            this.setHover(this.timeAt(e, c));
        }
    },

    onCancel(e) {
        this.pointers.delete(e.pointerId);
        clearTimeout(this.gesture?.timer);
        this.gesture = null;
        this.schedule();
    },

    onWheel(e, c) {
        // Plain wheel scrolls the page; Ctrl / ⌘ + wheel (and a trackpad pinch) zooms; a sideways scroll pans
        if (e.ctrlKey || e.metaKey) {
            e.preventDefault();
            const at = this.timeAt(e, c);
            if (at !== null) this.setWindow(zoomWindow(this.win, Math.exp(e.deltaY * 0.01), at, this.bounds()));
        } else if (Math.abs(e.deltaX) > Math.abs(e.deltaY) && this.lastLayout) {
            e.preventDefault();
            const span = this.win.to - this.win.from;
            this.setWindow(panWindow(this.win, (e.deltaX / this.lastLayout.plotW) * span, this.bounds()));
        }
    },

    onKey(e) {
        const pts = this.points();
        if (!pts.length) return;
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
            e.preventDefault();
            const cur = this.hoverPoint();
            let i = cur ? pts.indexOf(cur) : pts.length - 1;
            if (cur) i += e.key === 'ArrowLeft' ? -1 : 1;
            i = Math.max(0, Math.min(pts.length - 1, i));
            this.pinned = true;
            this.setHover(this.mid(pts[i]));
        } else if (e.key === '+' || e.key === '=' || e.key === '-') {
            e.preventDefault();
            const at = this.hover ?? (this.win.from + this.win.to) / 2;
            this.setWindow(zoomWindow(this.win, e.key === '-' ? 1.5 : 1 / 1.5, at, this.bounds()));
        } else if (e.key === 'Escape') {
            this.pinned = false;
            this.setHover(null);
        }
    },

    /** Shows the values at an instant (a callout was tapped). */
    showAt(tm) {
        if (!this.win || tm < this.win.from || tm >= this.win.to) {
            const span = this.win ? this.win.to - this.win.from : 60 * DAY_MS;
            this.setWindow({ from: tm - span / 2, to: tm + span / 2 });
        }
        this.pinned = true;
        this.setHover(tm);
    }
};
