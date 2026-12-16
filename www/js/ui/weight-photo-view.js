/**
 * @fileoverview Weights photos kept on this phone (D-113): the "Weights photo" row in History's bill
 * details, the full-screen viewer (pinch, double-tap or the mouse wheel to zoom, drag to move) with the
 * weights added from that photo beside it, and the Settings line "Weights photos kept on this phone: N
 * (X MB)" with Delete all. Imported with import() only (LAZY_ASSETS). An image's object URL is revoked as
 * soon as it has loaded (or failed), so none is left behind however the viewer is closed.
 * @module ui/weight-photo-view
 */

import { UIManager, buildSheet, openSheet, closeSheet } from './ui-manager.js';
import { Helpers } from '../utils/helpers.js';
import { t, tn } from '../i18n/index.js';
import { icon } from './icons.js';
import { formatKg, formatWeight } from '../utils/money.js';
import { megabytes, photoWeightsShown } from '../utils/weight-photos.js';
import { WeightPhotos } from '../services/weight-photos.js';

const ZOOM_MAX = 5;
const DOUBLE_TAP_MS = 300;

const el = (tag, cls = '', text = '') => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text) e.textContent = text;
    return e;
};

/**
 * History › bill details: the row, when this phone keeps a photo of the bill (none: nothing is shown).
 * @param {{id: *}} bill
 * @param {HTMLElement} host
 * @param {{photos?: ReturnType<typeof import('../services/weight-photos.js').createWeightPhotos>, isOpen?: (id: *) => boolean}} [deps]
 * @returns {Promise<number>} how many photos the row opens
 */
export async function renderBillPhotos(bill, host, { photos = WeightPhotos, isOpen = (id) => String(window.currentBillId) === String(id) } = {}) {
    const list = await photos.ofBill(bill.id);
    if (!list.length || !host.isConnected || !isOpen(bill.id)) return 0;
    const added = list.flatMap(p => photoWeightsShown(p).added);
    const row = el('button', 'row bill-photo-row');
    row.type = 'button';
    row.dataset.weightPhotos = String(list.length);
    const title = list.length === 1 ? t('ui.photo_weights.kept_row') : t('ui.photo_weights.kept_rows', { n: list.length });
    row.innerHTML = `${icon('camera')}<span class="row-main"><span class="row-title">${Helpers.escapeHtml(title)}</span>`
        + `<span class="row-meta">${Helpers.escapeHtml(t('ui.photo_weights.kept_only_here'))} · ${Helpers.escapeHtml(photoSummary(added))}</span></span>${icon('chevR', 'i-sm')}`;
    row.addEventListener('click', () => openWeightPhotoViewer(list, 0, { photos }));
    const sec = el('section', 'bill-view-sec');
    sec.append(row);
    host.replaceChildren(sec);
    host.hidden = false;
    return list.length;
}

const photoSummary = (weights) => tn('ui.photo_weights.summary', weights.length, { kg: formatKg(photoWeightsShown({ weights }).total) });

/** Pinch / wheel / double-tap zoom and drag on the image; returns a reset for the next photo. */
function zoomable(stage, img) {
    let scale = 1;
    let x = 0;
    let y = 0;
    const pointers = new Map();
    let pinch = null;
    let pan = null;
    let lastTap = 0;
    const apply = () => {
        if (scale <= 1) { scale = 1; x = 0; y = 0; }
        img.style.setProperty('--wp-scale', String(scale));
        img.style.setProperty('--wp-x', `${x}px`);
        img.style.setProperty('--wp-y', `${y}px`);
        stage.classList.toggle('is-zoomed', scale > 1);
    };
    const zoomTo = (next) => {
        const s = Math.min(ZOOM_MAX, Math.max(1, next));
        x *= s / scale;
        y *= s / scale;
        scale = s;
        apply();
    };
    const dist = () => {
        const [a, b] = [...pointers.values()];
        return Math.hypot(a.x - b.x, a.y - b.y) || 1;
    };
    stage.addEventListener('pointerdown', (e) => {
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        stage.setPointerCapture?.(e.pointerId);
        if (pointers.size === 2) {
            pinch = { d: dist(), scale };
            pan = null;
        } else if (pointers.size === 1) {
            pan = { x: e.clientX - x, y: e.clientY - y };
        }
    });
    stage.addEventListener('pointermove', (e) => {
        if (!pointers.has(e.pointerId)) return;
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pinch && pointers.size >= 2) {
            e.preventDefault();
            zoomTo(pinch.scale * (dist() / pinch.d));
        } else if (pan && scale > 1) {
            e.preventDefault();
            x = e.clientX - pan.x;
            y = e.clientY - pan.y;
            apply();
        }
    });
    const end = (e) => {
        if (!pointers.delete(e.pointerId)) return;
        if (pointers.size < 2) pinch = null;
        if (pointers.size === 1) {
            const [p] = [...pointers.values()];
            pan = { x: p.x - x, y: p.y - y };
        }
        if (!pointers.size) {
            pan = null;
            if (e.type === 'pointerup') {
                const now = Date.now();
                if (now - lastTap < DOUBLE_TAP_MS) {
                    zoomTo(scale > 1 ? 1 : 2.5);
                    lastTap = 0;
                } else {
                    lastTap = now;
                }
            }
        }
    };
    stage.addEventListener('pointerup', end);
    stage.addEventListener('pointercancel', end);
    stage.addEventListener('wheel', (e) => {
        e.preventDefault();
        zoomTo(scale * Math.exp(-e.deltaY / 300));
    }, { passive: false });
    return () => { scale = 1; apply(); };
}

/** The weights beside the photo: what was added, and what was read when it was changed first. */
function weightsPanel(photo) {
    const shown = photoWeightsShown(photo);
    const wrap = el('div', 'wp-weights');
    wrap.append(el('h3', 'wp-weights-title', t('ui.photo_weights.kept_added')));
    const list = el('ol', 'wp-weight-list');
    shown.added.forEach(w => list.append(el('li', 'wp-weight', formatWeight(w))));
    wrap.append(list, el('p', 'wp-weights-sum', photoSummary(shown.added)));
    if (shown.changed && shown.read.length) {
        wrap.append(el('p', 'setting-description', t('ui.photo_weights.kept_read_first')));
        const read = el('ol', 'wp-weight-list is-read');
        shown.read.forEach(w => read.append(el('li', 'wp-weight', w === null ? '?' : formatWeight(w))));
        wrap.append(read);
    }
    return wrap;
}

/**
 * The full-screen viewer for the photos of one bill.
 * @param {Array<Object>} list - photo rows (services/weight-photos.js)
 * @param {number} [start]
 * @param {{photos?: Object}} [deps]
 * @returns {HTMLElement} the overlay
 */
export function openWeightPhotoViewer(list, start = 0, { photos = WeightPhotos } = {}) {
    document.getElementById('weightPhotoViewer')?.remove();
    const parts = buildSheet({ labelId: 'weightPhotoViewerTitle', title: t('ui.photo_weights.kept_row'), className: 'wp-viewer' });
    const { overlay, title, body, footer } = parts;
    overlay.id = 'weightPhotoViewer';
    const head = el('div', 'dialog-head');
    const close = el('button', 'btn btn-ghost btn-icon');
    close.type = 'button';
    close.innerHTML = icon('x');
    close.setAttribute('aria-label', t('ui.common.close'));
    close.dataset.dismiss = '';
    title.replaceWith(head);
    head.append(title, close);

    const stage = el('div', 'wp-stage');
    const img = /** @type {HTMLImageElement} */ (el('img', 'wp-img'));
    img.alt = t('ui.photo_weights.kept_alt');
    img.draggable = false;
    const missing = el('p', 'notice warn', t('ui.photo_weights.kept_missing'));
    missing.hidden = true;
    stage.append(img, missing);
    const hint = el('p', 'setting-description wp-hint', t('ui.photo_weights.kept_zoom_hint'));
    const weights = el('div', 'wp-side');
    body.classList.add('wp-body');
    body.replaceChildren(stage, hint, weights);
    const reset = zoomable(stage, img);

    let index = Math.min(Math.max(0, start), list.length - 1);
    let shownSeq = 0;
    const prev = el('button', 'btn btn-tonal btn-icon');
    prev.type = 'button';
    prev.innerHTML = icon('chevL');
    prev.setAttribute('aria-label', t('ui.photo_weights.kept_prev'));
    const count = el('span', 'wp-count grow');
    count.setAttribute('aria-live', 'polite');
    const next = el('button', 'btn btn-tonal btn-icon');
    next.type = 'button';
    next.innerHTML = icon('chevR');
    next.setAttribute('aria-label', t('ui.photo_weights.kept_next'));
    footer.classList.add('wp-nav');
    footer.hidden = list.length < 2;
    footer.replaceChildren(prev, count, next);

    const show = async (i) => {
        index = i;
        const seq = ++shownSeq;
        const photo = list[index];
        reset();
        count.textContent = t('ui.photo_weights.kept_n_of', { i: index + 1, n: list.length });
        prev.disabled = index === 0;
        next.disabled = index === list.length - 1;
        weights.replaceChildren(weightsPanel(photo));
        img.removeAttribute('src');
        let blob = null;
        try {
            blob = await photos.image(photo.id);
        } catch (e) {
            console.warn('Weights photo not read:', e?.name || e?.message || e);
        }
        if (seq !== shownSeq || !overlay.isConnected) return;
        missing.hidden = !!blob;
        img.hidden = !blob;
        if (!blob) return;
        const url = URL.createObjectURL(blob);
        const revoke = () => URL.revokeObjectURL(url);
        img.addEventListener('load', revoke, { once: true });
        img.addEventListener('error', revoke, { once: true });
        img.src = url;
    };
    prev.addEventListener('click', () => { if (index > 0) show(index - 1); });
    next.addEventListener('click', () => { if (index < list.length - 1) show(index + 1); });
    close.addEventListener('click', () => {
        shownSeq++;
        closeSheet(overlay);
        img.removeAttribute('src');
        overlay.remove();
    });
    document.body.appendChild(overlay);
    openSheet(overlay, { focus: close });
    show(index);
    return overlay;
}

/**
 * Settings › Billing tools › Photo of weights: "Weights photos kept on this phone: N (X MB)", Delete all
 * when there are any.
 * @param {HTMLElement} line
 * @param {{count: number, bytes: number}} [known] - skips IndexedDB (a phone that keeps none)
 * @param {{photos?: Object}} [deps]
 */
export async function renderKeptLine(line, known = undefined, { photos = WeightPhotos } = {}) {
    let s = known;
    if (!s) {
        try {
            s = await photos.summary();
        } catch (e) {
            console.warn('Weights photos not counted:', e?.name || e?.message || e);
            s = { count: 0, bytes: 0 };
        }
    }
    const text = line.querySelector('[data-kept-text]') || line;
    text.textContent = t('ui.settings.weight_photos_kept', { n: s.count, mb: megabytes(s.bytes) });
    const del = /** @type {HTMLButtonElement|null} */ (line.querySelector('[data-kept-delete]'));
    if (del) {
        del.hidden = !s.count;
        del.dataset.count = String(s.count);
    }
    line.hidden = false;
    return s;
}

/** Delete all, after asking. */
export async function deleteAllKept({ photos = WeightPhotos } = {}) {
    const line = document.getElementById('weightPhotosKept');
    const s = await photos.summary().catch(() => ({ count: 0, bytes: 0 }));
    if (!s.count) {
        if (line) await renderKeptLine(line, { count: 0, bytes: 0 });
        return false;
    }
    const ok = await UIManager.showModal(
        tn('msg.photo_weights.delete_all_confirm', s.count),
        t('ui.settings.weight_photos_delete_all'),
        true,
        { confirmLabel: t('ui.settings.weight_photos_delete_all'), danger: true }
    );
    if (!ok) return false;
    try {
        await photos.deleteAll();
        UIManager.showToast(t('msg.photo_weights.deleted_all'));
    } catch (e) {
        console.warn('Weights photos not deleted:', e?.name || e?.message || e);
        UIManager.showToast(t('msg.photo_weights.delete_failed'), 'error');
    }
    if (line) await renderKeptLine(line);
    return true;
}
