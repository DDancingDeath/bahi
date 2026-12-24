/**
 * @fileoverview Photo of weights (#374): the photo is made smaller on the phone, read by
 * firebase/photo-weights-ai.js and shown in a check sheet: the photo with a numbered box over each
 * weight, and the weights to edit, remove or add, unclear ones highlighted, crossed-out ones left
 * out. "Add N weights" only puts them in the line's bag chips (PurchaseManager.addWeights): the user
 * still picks the item and rate, adds the line and saves. Nothing is saved to the bill here; a small copy
 * of the checked photo is kept on this phone only, linked to the bill when it is saved (D-113,
 * services/weight-photos.js), and the full photo is kept only in memory while the sheet is open.
 * @module modules/photo-weights
 */

import { UIManager, buildSheet, openSheet, closeSheet } from '../ui/ui-manager.js';
import { Helpers } from '../utils/helpers.js';
import { t, tn } from '../i18n/index.js';
import { formatKg } from '../utils/money.js';
import { icon } from '../ui/icons.js';
import { track } from '../services/usage.js';
import { showFieldError, clearFieldError } from '../ui/bill-highlight.js';
import { confirmBagWeights } from '../ui/rate-check.js';
import { PhotoWeights, PHOTO_FORMS, WeightPhotoDrafts } from '../ui/photo-weights.js';
import { readWeightsPhoto } from '../firebase/photo-weights-ai.js';
import { keepWeightsPhoto } from '../services/weight-photos.js';
import { PurchaseManager } from './purchase.js';
import {
    CROP_SOURCE_MAX_SIDE, FULL_CROP, PHOTO_JPEG_QUALITY, READ_TIMEOUT_MS, TRY_AGAIN_KEYS, clampCropBox, cropRegion, croppedSize, dragCropBox,
    fitWithin, normaliseReading, normaliseRotation, parseWeightText, photoErrorKey, photoFailureReport, reviewSummary, rotateBox, turnCropBox
} from '../utils/photo-weights.js';
import { BAG_WEIGHT_LIMIT_KG, heavyBag } from '../utils/calc/billing.js';
import { safeSetItem } from '../utils/storage-full.js';

/** This device's last crop box and turn (the scale or sheet is usually in the same place). */
const CROP_KEY = 'happa.photoWeights.crop';
/** Long side of the photo drawn in the crop step, in px. */
const CROP_VIEW_MAX_SIDE = 1200;

/** Per form: where the weights go and the save lock that must be free. */
const TARGETS = {
    purchase: { manager: PurchaseManager, lock: 'purchase', unit: 'bag' }
};

const el = (tag, cls = '', text = '') => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text) e.textContent = text;
    return e;
};

const button = (cls, text, onClick) => {
    const b = el('button', cls, text);
    b.type = 'button';
    b.addEventListener('click', onClick);
    return b;
};

const online = () => (typeof navigator === 'undefined' ? true : navigator.onLine !== false);

/** A photo that was not read goes to Diagnostics › Errors as a warning, as Ask's do (D-098, D-128). Best effort. */
function reportPhotoFailure(key, err) {
    const report = photoFailureReport(key, err);
    if (!report) return;
    import('../services/telemetry.js')
        .then(m => m.TelemetryService?.logWarning?.(report.line, report.context))
        .catch(() => {});
}

const makeCanvas = () => document.createElement('canvas');

/**
 * The photo upright as the camera meant it (EXIF orientation applied), at most CROP_SOURCE_MAX_SIDE px,
 * as a canvas: only pixels are kept, never the file or its metadata (EXIF, location).
 * @param {Blob} file
 * @returns {Promise<HTMLCanvasElement>}
 */
export async function loadPhoto(file) {
    const image = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const { width, height } = fitWithin(image.width, image.height, CROP_SOURCE_MAX_SIDE);
    const canvas = makeCanvas();
    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d').drawImage(image, 0, 0, width, height);
    image.close?.();
    return canvas;
}

/**
 * A region of `source` turned `rotation` clockwise, the long side at most `max`, on a new canvas.
 * @param {HTMLCanvasElement} source
 * @param {{sx: number, sy: number, sw: number, sh: number}} region
 * @param {0|90|180|270} rotation
 * @param {number} [max]
 * @param {() => HTMLCanvasElement} [createCanvas]
 * @returns {HTMLCanvasElement}
 */
export function renderRegion(source, region, rotation, max = undefined, createCanvas = makeCanvas) {
    const { sx, sy, sw, sh } = region;
    const size = croppedSize(region, rotation, max);
    const sideways = rotation === 90 || rotation === 270;
    const scale = size.width / (sideways ? sh : sw);
    const canvas = createCanvas();
    canvas.width = size.width;
    canvas.height = size.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return canvas;
    ctx.translate(size.width / 2, size.height / 2);
    if (rotation) ctx.rotate((rotation * Math.PI) / 180);
    ctx.drawImage(source, sx, sy, sw, sh, (-sw * scale) / 2, (-sh * scale) / 2, sw * scale, sh * scale);
    return canvas;
}

/**
 * PW-4: only the chosen box, turned as shown and at most PHOTO_MAX_SIDE px, as the canvas shown in the
 * check sheet and the JPEG sent to the reader. A canvas JPEG carries no EXIF or location.
 * @param {HTMLCanvasElement} source - from loadPhoto
 * @param {import('../utils/photo-weights.js').CropBox} box
 * @param {0|90|180|270} rotation
 * @param {() => HTMLCanvasElement} [createCanvas]
 * @returns {Promise<{canvas: HTMLCanvasElement, blob: Blob}>}
 */
export async function cropPhoto(source, box, rotation, createCanvas = makeCanvas) {
    const canvas = renderRegion(source, cropRegion(box, rotation, source.width, source.height), rotation, undefined, createCanvas);
    const blob = await new Promise((resolve, reject) => {
        canvas.toBlob(b => (b ? resolve(b) : reject(new Error('photo not made'))), 'image/jpeg', PHOTO_JPEG_QUALITY);
    });
    return { canvas, blob };
}

/** This device's last crop (box and turn); the whole photo the first time. */
export function savedCrop(store = undefined) {
    try {
        const raw = JSON.parse((store || localStorage).getItem(CROP_KEY) || 'null');
        return { box: clampCropBox(raw?.box), rotation: normaliseRotation(raw?.rotation) };
    } catch {
        return { box: [...FULL_CROP], rotation: 0 };
    }
}

export function saveCrop({ box, rotation }, store = undefined) {
    safeSetItem(CROP_KEY, JSON.stringify({ box: clampCropBox(box), rotation }), store);
}

/** The photo turned so the writing is upright (the model says how far). */
function uprightCanvas(source, rotation) {
    if (!rotation) return source;
    const turned = document.createElement('canvas');
    const sideways = rotation === 90 || rotation === 270;
    turned.width = sideways ? source.height : source.width;
    turned.height = sideways ? source.width : source.height;
    const ctx = turned.getContext('2d');
    ctx.translate(turned.width / 2, turned.height / 2);
    ctx.rotate((rotation * Math.PI) / 180);
    ctx.drawImage(source, -source.width / 2, -source.height / 2);
    return turned;
}

export const PhotoWeightsFlow = {
    /** The open sheet's state (one at a time). */
    open: null,

    /**
     * Loads a photo, asks for the part to read (crop and turn), reads only that part and shows the check sheet.
     * @param {Blob} file
     * @param {'purchase'} mode
     * @param {{load?: typeof loadPhoto, askCrop?: (state: Object, source: HTMLCanvasElement) => Promise<?{box: number[], rotation: 0|90|180|270}>,
     *   crop?: typeof cropPhoto, read?: typeof readWeightsPhoto}} [deps] tests
     * @returns {Promise<boolean>} true when weights were added to the form
     */
    async read(file, mode, { load = loadPhoto, askCrop = (s, src) => this.showCrop(s, src), crop = cropPhoto, read = readWeightsPhoto } = {}) {
        if (!TARGETS[mode] || this.open) return false;
        const sheet = this.buildSheet(mode);
        const state = { mode, sheet, rows: [], crossed: [], reading: null, canvas: null, abort: new AbortController(), done: null };
        this.open = state;
        const finished = new Promise(resolve => { state.done = resolve; });
        this.showReading(state);
        if (!online()) {
            this.showError(state, 'msg.photo_weights.offline');
            return finished;
        }
        try {
            const source = await load(file);
            if (this.open !== state) return finished;
            const chosen = await askCrop(state, source);
            if (this.open !== state || !chosen) return finished;
            saveCrop(chosen);
            this.showReading(state);
            const { canvas, blob } = await crop(source, chosen.box, chosen.rotation);
            if (this.open !== state) return finished;
            await this.readCrop(state, { canvas, blob, read });
        } catch (err) {
            if (this.open !== state) return finished;
            console.warn('Photo of weights not read:', err?.code || err?.message || err);
            const key = photoErrorKey(err, { online: online() });
            this.showError(state, key, { retake: key === 'msg.photo_weights.failed' });
        }
        return finished;
    },

    /**
     * Reads the cropped photo and shows the check sheet, or the message for why not. After a per-minute limit or an
     * App Check failure (D-128) **Try again** sends the same crop again (no new photo). Each failure is reported to
     * Diagnostics › Errors (photoFailureReport: no photo, no weights).
     * @param {Object} state
     * @param {{canvas: HTMLCanvasElement, blob: Blob, read: typeof readWeightsPhoto}} crop
     */
    async readCrop(state, { canvas, blob, read }) {
        if (!online()) {
            this.showError(state, 'msg.photo_weights.offline');
            return;
        }
        // One controller per try: Cancel / close stops it; the timeout stops only this try
        const ctrl = new AbortController();
        const stop = () => ctrl.abort();
        state.abort.signal.addEventListener('abort', stop, { once: true });
        const timer = setTimeout(stop, READ_TIMEOUT_MS);
        try {
            const raw = await read(blob, { signal: ctrl.signal, onRetry: () => this.showBusy(state) });
            if (this.open !== state) return;
            track('photo_weights.read');
            const reading = normaliseReading(raw);
            if (!reading.entries.length && !reading.crossedOut.length) {
                this.showError(state, 'msg.photo_weights.none', { retake: true });
                return;
            }
            state.reading = reading;
            state.canvas = uprightCanvas(canvas, reading.rotation);
            state.rows = reading.entries.map(e => ({ value: e.value, text: e.value === null ? '' : String(e.value), unclear: e.unclear, box: e.box && rotateBox(e.box, reading.rotation) }));
            state.crossed = reading.crossedOut.map(e => ({ value: e.value, text: e.value === null ? '' : String(e.value), unclear: e.unclear, box: e.box && rotateBox(e.box, reading.rotation) }));
            this.showReview(state);
        } catch (err) {
            if (this.open !== state) return;
            console.warn('Photo of weights not read:', err?.code || err?.message || err);
            const key = photoErrorKey(err, { online: online() });
            reportPhotoFailure(key, err);
            const again = TRY_AGAIN_KEYS.includes(key) ? () => {
                this.showReading(state);
                this.readCrop(state, { canvas, blob, read }).catch(e => console.warn('Photo of weights not read:', e?.message || e));
            } : null;
            this.showError(state, key, { retake: key === 'msg.photo_weights.failed', again });
        } finally {
            clearTimeout(timer);
            state.abort.signal.removeEventListener('abort', stop);
        }
    },

    buildSheet(mode) {
        const parts = buildSheet({ labelId: 'photoWeightsTitle', title: t('ui.photo_weights.title'), className: 'photo-weights-sheet' });
        parts.overlay.id = 'photoWeightsSheet';
        parts.overlay.dataset.mode = mode;
        document.body.appendChild(parts.overlay);
        return parts;
    },

    /** Closes the sheet; the photo and the reading are dropped with it. */
    close(state, added = false) {
        if (!state || this.open !== state) return;
        this.open = null;
        state.abort.abort();
        state.cropResolve?.(null);
        closeSheet(state.sheet.overlay);
        state.sheet.overlay.remove();
        state.canvas = null;
        state.done(added);
    },

    /** Ends the sheet and puts the cursor in the weight box, to type instead. */
    typeInstead(state) {
        this.close(state);
        document.getElementById(PHOTO_FORMS[state.mode].weightInput)?.focus();
    },

    retake(state) {
        const { mode } = state;
        this.close(state);
        PhotoWeights.pick(mode);
    },

    showReading(state) {
        const { body, footer, overlay } = state.sheet;
        const p = el('p', 'pw-status', t('ui.photo_weights.reading'));
        p.setAttribute('role', 'status');
        p.setAttribute('aria-live', 'polite');
        body.replaceChildren(p);
        state.status = p;
        const cancel = button('btn btn-ghost', t('ui.modals.cancel'), () => this.close(state));
        cancel.dataset.dismiss = '';
        footer.replaceChildren(cancel);
        openSheet(overlay, { focus: cancel });
    },

    /**
     * PW-4: the crop step. The photo with a box to move (drag inside) or resize (drag a corner), Turn 90°,
     * Retake and Use. Starts from this device's last box and turn. Touch and mouse (pointer events).
     * @param {Object} state
     * @param {HTMLCanvasElement} source
     * @returns {Promise<?{box: import('../utils/photo-weights.js').CropBox, rotation: 0|90|180|270}>} null when closed or retaken
     */
    showCrop(state, source) {
        const { body, footer, overlay, title } = state.sheet;
        title.textContent = t('ui.photo_weights.crop_title');
        const last = savedCrop();
        const crop = { box: last.box, rotation: last.rotation };
        const stage = el('div', 'pw-crop');
        const frame = el('div', 'pw-crop-frame');
        const boxEl = el('div', 'pw-crop-sel');
        boxEl.setAttribute('aria-hidden', 'true');
        ['nw', 'ne', 'sw', 'se'].forEach(h => {
            const handle = el('span', `pw-crop-handle is-${h}`);
            handle.dataset.handle = h;
            boxEl.append(handle);
        });
        let view = null;
        const draw = () => {
            view = renderRegion(source, { sx: 0, sy: 0, sw: source.width, sh: source.height }, crop.rotation, CROP_VIEW_MAX_SIDE);
            view.className = 'pw-crop-img';
            view.setAttribute('role', 'img');
            view.setAttribute('aria-label', t('ui.photo_weights.crop_title'));
            frame.replaceChildren(view, boxEl);
            place();
        };
        const place = () => {
            const [x0, y0, x1, y1] = crop.box;
            boxEl.style.setProperty('--pw-left', `${x0 * 100}%`);
            boxEl.style.setProperty('--pw-top', `${y0 * 100}%`);
            boxEl.style.setProperty('--pw-w', `${(x1 - x0) * 100}%`);
            boxEl.style.setProperty('--pw-h', `${(y1 - y0) * 100}%`);
        };
        let drag = null;
        frame.addEventListener('pointerdown', (e) => {
            const handle = /** @type {HTMLElement} */ (e.target).closest?.('[data-handle]')?.dataset.handle
                || (/** @type {HTMLElement} */ (e.target).closest?.('.pw-crop-sel') ? 'move' : null);
            if (!handle) return;
            e.preventDefault();
            const rect = frame.getBoundingClientRect();
            drag = { id: e.pointerId, handle, x: e.clientX, y: e.clientY, w: rect.width || 1, h: rect.height || 1, box: crop.box };
            frame.setPointerCapture?.(e.pointerId);
        });
        frame.addEventListener('pointermove', (e) => {
            if (!drag || e.pointerId !== drag.id) return;
            e.preventDefault();
            crop.box = dragCropBox(drag.box, drag.handle, (e.clientX - drag.x) / drag.w, (e.clientY - drag.y) / drag.h);
            place();
        });
        const end = (e) => {
            if (drag && e.pointerId === drag.id) drag = null;
        };
        frame.addEventListener('pointerup', end);
        frame.addEventListener('pointercancel', end);
        stage.append(frame);
        body.replaceChildren(stage);

        return new Promise((resolve) => {
            state.cropResolve = (value) => {
                state.cropResolve = null;
                title.textContent = t('ui.photo_weights.title');
                resolve(value);
            };
            const retake = button('btn btn-ghost', t('ui.photo_weights.retake_short'), () => this.retake(state));
            // Esc, Back and a scrim tap close without opening the camera again
            const cancel = button('btn btn-ghost', t('ui.modals.cancel'), () => this.close(state));
            cancel.dataset.dismiss = '';
            cancel.hidden = true;
            const turn = button('btn btn-tonal btn-icon pw-turn', '', () => {
                crop.rotation = /** @type {0|90|180|270} */ ((crop.rotation + 90) % 360);
                crop.box = turnCropBox(crop.box);
                draw();
            });
            turn.innerHTML = icon('refresh');
            turn.setAttribute('aria-label', t('ui.photo_weights.turn'));
            turn.title = t('ui.photo_weights.turn');
            const use = button('btn btn-primary pw-use', t('ui.photo_weights.use'), () => state.cropResolve?.({ box: clampCropBox(crop.box), rotation: crop.rotation }));
            footer.replaceChildren(cancel, retake, turn, use);
            draw();
            openSheet(overlay, { focus: use });
        });
    },

    /** Gemini is overloaded and the read is tried again by itself (Cancel still stops it). */
    showBusy(state) {
        if (this.open !== state || !state.status?.isConnected) return;
        state.status.textContent = t('ui.photo_weights.busy');
        state.status.dataset.busy = '';
    },

    /** A clear message and the way back to typing; manual entry always stays open. `again`: Try again (same crop). */
    showError(state, key, { retake = false, again = null } = {}) {
        const { body, footer, overlay } = state.sheet;
        const note = el('p', 'notice warn', t(key));
        note.setAttribute('role', 'alert');
        note.dataset.photoError = key;
        body.replaceChildren(note);
        const type = button('btn btn-primary', t('ui.photo_weights.type_instead'), () => this.typeInstead(state));
        type.dataset.dismiss = '';
        const extra = [];
        if (again) {
            const tryAgain = button('btn btn-tonal', t('ui.photo_weights.try_again'), again);
            tryAgain.dataset.photoAgain = '';
            extra.push(tryAgain);
        }
        if (retake) extra.push(button('btn btn-tonal', t('ui.photo_weights.retake'), () => this.retake(state)));
        footer.replaceChildren(...extra, type);
        openSheet(overlay, { focus: type });
    },

    showReview(state) {
        const { body, footer, overlay } = state.sheet;
        const photo = el('figure', 'pw-photo');
        const canvas = state.canvas;
        canvas.classList.add('pw-photo-img');
        canvas.setAttribute('role', 'img');
        canvas.setAttribute('aria-label', t('ui.photo_weights.photo_alt'));
        const boxes = el('ol', 'pw-boxes');
        boxes.setAttribute('aria-hidden', 'true');
        photo.append(canvas, boxes);
        // The weights come first: the photo is a thumbnail until opened (at most 40% of the screen high)
        const photoWrap = el('div', 'pw-photo-wrap');
        const toggle = button('btn btn-ghost btn-sm pw-photo-open', '', () => setPhotoOpen(toggle.getAttribute('aria-expanded') !== 'true'));
        toggle.innerHTML = `<span>${Helpers.escapeHtml(t('ui.photo_weights.photo'))}</span><span class="pw-chev">${icon('chevR', 'i-sm')}</span>`;
        photo.id = 'pwPhoto';
        toggle.setAttribute('aria-controls', photo.id);
        photo.addEventListener('click', () => { if (toggle.getAttribute('aria-expanded') !== 'true') setPhotoOpen(true); });
        const setPhotoOpen = (open) => {
            toggle.setAttribute('aria-expanded', String(open));
            photoWrap.classList.toggle('is-open', open);
        };
        setPhotoOpen(false);
        photoWrap.append(toggle, photo);

        const hint = el('p', 'notice warn pw-unclear-hint', t('ui.photo_weights.unclear_hint'));
        const list = el('ol', 'panel pw-list');
        const addRow = button('btn btn-tonal btn-block pw-add-row', '', () => {
            state.rows.push({ value: null, text: '', unclear: false, box: null, added: true });
            this.renderRows(state);
            list.querySelector('li:last-child input')?.focus();
        });
        addRow.innerHTML = `${icon('plus')}<span>${Helpers.escapeHtml(t('ui.photo_weights.add_row'))}</span>`;
        const crossedWrap = el('div', 'pw-crossed');
        const summary = el('p', 'pw-summary');
        summary.setAttribute('aria-live', 'polite');
        const checks = el('div', 'pw-checks');
        const existing = TARGETS[state.mode].manager.getWeights().length;
        const adds = el('p', 'setting-description', existing ? tn('ui.photo_weights.adds_to', existing) : '');
        adds.hidden = !existing;
        body.replaceChildren(photoWrap, hint, list, addRow, crossedWrap, summary, checks, adds);
        state.ui = { photo: boxes, hint, list, crossedWrap, summary, checks };

        const cancel = button('btn btn-ghost', t('ui.modals.cancel'), () => this.close(state));
        cancel.dataset.dismiss = '';
        const retake = button('btn btn-tonal', t('ui.photo_weights.retake_short'), () => this.retake(state));
        const add = button('btn btn-primary pw-add', '', () => this.addToForm(state));
        state.ui.add = add;
        footer.replaceChildren(cancel, retake, add);
        this.renderRows(state);
        const firstUnclear = list.querySelector('.is-unclear input');
        openSheet(overlay, { focus: firstUnclear || add });
    },

    /** The weights still to add, as typed now (an empty row is skipped). */
    values(state) {
        return state.rows.map(r => (String(r.text).trim() === '' ? null : parseWeightText(String(r.text))));
    },

    renderRows(state) {
        const { list, photo, hint, crossedWrap } = state.ui;
        list.replaceChildren(...state.rows.map((row, i) => this.rowEl(state, row, i)));
        hint.hidden = !state.rows.some(r => r.unclear);
        photo.replaceChildren(...state.rows.map((row, i) => (row.box ? this.boxEl(row.box, i + 1, row.unclear) : null)).filter(Boolean));

        crossedWrap.replaceChildren();
        if (state.crossed.length) {
            crossedWrap.append(el('h4', 'pw-crossed-title', t('ui.photo_weights.crossed_title')));
            const ul = el('ul', 'panel pw-list');
            state.crossed.forEach((row, i) => {
                const li = el('li', 'row pw-row is-crossed');
                li.append(el('s', 'row-main', row.text || '?'));
                li.append(button('btn btn-tonal btn-sm', t('ui.photo_weights.use_crossed'), () => {
                    state.crossed.splice(i, 1);
                    state.rows.push({ ...row, unclear: true, restored: true });
                    this.renderRows(state);
                }));
                ul.append(li);
            });
            crossedWrap.append(ul);
        }
        this.renderSummary(state);
    },

    rowEl(state, row, i) {
        const n = i + 1;
        const li = el('li', `row pw-row${row.unclear ? ' is-unclear' : ''}`);
        li.dataset.pwRow = String(i);
        const num = el('span', 'pw-num', String(n));
        num.setAttribute('aria-hidden', 'true');
        const field = el('div', 'field pw-field');
        const adorn = el('div', 'adorn');
        const input = /** @type {HTMLInputElement} */ (el('input', 'input'));
        input.type = 'text';
        input.inputMode = 'decimal';
        input.autocomplete = 'off';
        input.id = `pwWeight${i}`;
        input.value = row.text;
        input.setAttribute('aria-label', t('ui.photo_weights.weight_n', { n }));
        input.addEventListener('input', () => {
            row.text = input.value;
            row.edited = true;
            clearFieldError(input.id);
            this.renderSummary(state);
            this.renderTags(li, row);
        });
        input.addEventListener('focus', () => this.highlight(state, i));
        const kg = el('span', 'adorn-post', 'kg');
        kg.setAttribute('aria-hidden', 'true');
        adorn.append(input, kg);
        field.append(adorn);
        const tags = el('span', 'pw-tags');
        const remove = button('btn btn-ghost btn-icon', '', () => {
            state.rows.splice(i, 1);
            state.removed = true;
            this.renderRows(state);
        });
        remove.innerHTML = icon('trash');
        remove.setAttribute('aria-label', t('ui.photo_weights.remove', { n }));
        li.append(num, field, tags, remove);
        this.renderTags(li, row);
        return li;
    },

    renderTags(li, row) {
        const tags = li.querySelector('.pw-tags');
        const value = String(row.text).trim() === '' ? null : parseWeightText(String(row.text));
        const out = [];
        if (row.unclear) out.push(el('span', 'tag warn', t('ui.photo_weights.unclear')));
        if (value !== null && heavyBag(value)) out.push(el('span', 'tag neg', t('ui.photo_weights.heavy', { limit: BAG_WEIGHT_LIMIT_KG })));
        tags.replaceChildren(...out);
    },

    boxEl(box, n, unclear) {
        const [y0, x0, y1, x1] = box;
        const li = el('li', `pw-box${unclear ? ' is-unclear' : ''}`);
        li.dataset.n = String(n);
        li.style.setProperty('--pw-top', `${y0 / 10}%`);
        li.style.setProperty('--pw-left', `${x0 / 10}%`);
        li.style.setProperty('--pw-h', `${(y1 - y0) / 10}%`);
        li.style.setProperty('--pw-w', `${(x1 - x0) / 10}%`);
        return li;
    },

    /** The box of the weight being edited stands out on the photo. */
    highlight(state, i) {
        state.ui.photo.querySelectorAll('.pw-box').forEach(b => b.classList.toggle('is-active', b.dataset.n === String(i + 1)));
    },

    renderSummary(state) {
        const values = this.values(state).filter(v => v !== null);
        const reading = state.reading || {};
        const s = reviewSummary(values, { writtenTotal: reading.writtenTotal, writtenCount: reading.writtenCount });
        state.ui.summary.textContent = tn('ui.photo_weights.summary', s.count, { kg: formatKg(s.total) });
        const checks = [];
        if (s.totalCheck) {
            checks.push(el('p', `notice ${s.totalCheck.ok ? 'pos' : 'warn'}`, s.totalCheck.ok
                ? t('ui.photo_weights.sheet_total_ok', { kg: formatKg(s.totalCheck.sheet) })
                : t('ui.photo_weights.sheet_total_off', { sheet: formatKg(s.totalCheck.sheet), read: formatKg(s.totalCheck.read) })));
        }
        if (s.countCheck) {
            checks.push(el('p', `notice ${s.countCheck.ok ? 'pos' : 'warn'}`, s.countCheck.ok
                ? t('ui.photo_weights.sheet_count_ok', { n: s.countCheck.sheet })
                : t('ui.photo_weights.sheet_count_off', { sheet: s.countCheck.sheet, read: s.countCheck.read })));
        }
        state.ui.checks.replaceChildren(...checks);
        state.ui.add.textContent = tn('ui.photo_weights.add_n', s.count);
        state.ui.add.disabled = s.count === 0;
    },

    /**
     * D-113: a small copy of the checked photo is kept on this phone, held against the bill being entered
     * (linked to it when it is saved, dropped when it is cleared). In the background: adding the weights
     * never waits for it or fails because of it.
     * @returns {?Promise<?string>}
     */
    keepPhoto(state, target, weights, read, keep = keepWeightsPhoto) {
        const canvas = state.canvas;
        const billId = target.manager.photoDraftId?.();
        if (!canvas || !billId || !weights.length) return null;
        WeightPhotoDrafts.hold(billId);
        return keep(canvas, { billId, form: state.mode, weights, read });
    },

    /**
     * "Add N weights": every kept weight must be a number; a bag over 100 kg is asked like a typed
     * one (BF-BAGCHECK). Then the weights go into the line's chips; nothing else changes.
     */
    async addToForm(state) {
        const target = TARGETS[state.mode];
        const typed = this.values(state);
        const bad = state.rows.findIndex((r, i) => String(r.text).trim() !== '' && typed[i] === null);
        if (bad !== -1) {
            showFieldError(`pwWeight${bad}`, t('msg.photo_weights.invalid', { n: bad + 1 }));
            return false;
        }
        const list = typed.filter(v => v !== null);
        if (!list.length) {
            UIManager.showToast(t('msg.photo_weights.nothing_to_add'), 3000);
            return false;
        }
        if (Helpers.isBusy(target.lock)) {
            UIManager.showToast(t('msg.photo_weights.finish_saving'), 4000);
            return false;
        }
        const rowOf = state.rows.map((r, i) => i).filter(i => typed[i] !== null);
        const bags = await confirmBagWeights(list, target.unit);
        if (this.open !== state) return false;
        if (!bags.ok) {
            const input = document.getElementById(`pwWeight${rowOf[bags.index]}`);
            input?.focus();
            input?.select?.();
            return false;
        }
        const n = target.manager.addWeights(list, bags.records);
        const original = (state.reading?.entries || []).map(e => e.value);
        const edited = state.removed || state.rows.some(r => r.edited || r.added || r.restored) || original.length !== list.length;
        if (edited) track('photo_weights.edited');
        track('photo_weights.added');
        this.keepPhoto(state, target, list, original);
        this.close(state, true);
        UIManager.showToast(tn('msg.photo_weights.added', n, { add: t('ui.common.add_bill') }), 4000);
        return true;
    }
};
