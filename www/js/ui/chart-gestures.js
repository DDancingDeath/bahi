/**
 * @fileoverview Zoom, pan and tap on a time chart drawn on canvas (Rate trends, D-043; Money, D-050), spread into a chart
 * object. A tap shows the values there (a second tap on the same point hides them), a long press scrubs, a sideways drag
 * pans, two fingers pinch, a mouse drag selects a range, Ctrl / ⌘ + wheel zooms, double-click resets, ← → + − Esc on
 * the keyboard. A vertical swipe on a phone still scrolls the page (the canvas has touch-action: pan-y).
 * The chart provides: canvases(), zoomWrap(), win, bounds(), lastLayout {t(x), plotW}, setWindow(win), points() (each with
 * a `key`), optionally navPoints() (the ones ← → step through), hoverPoint(), mid(p), reset(), schedule(), and the state
 * hover, pinned, gesture, pointers (its own Map).
 * @module ui/chart-gestures
 */

import { panWindow, zoomWindow } from '../utils/chart-window.js';

const LONG_PRESS_MS = 350;
const SLOP_PX = 8;

export const ChartGestures = {
    bind() {
        if (this.bound) return;
        const wrap = this.zoomWrap();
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
        if (this.docBound) return;
        this.docBound = true;
        document.addEventListener('pointerdown', (e) => {
            if (this.pinned && !this.zoomWrap()?.contains(e.target)) { this.pinned = false; this.setHover(null); }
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
        // The points a key steps through (a chart may leave out points with no figure), found again by key
        const pts = this.navPoints ? this.navPoints() : this.points();
        if (!pts.length) return;
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
            e.preventDefault();
            const cur = this.hoverPoint();
            let i = cur ? pts.findIndex(p => p.key === cur.key) : pts.length - 1;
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
    }
};
