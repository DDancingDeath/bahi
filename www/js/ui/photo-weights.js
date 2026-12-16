/**
 * @fileoverview Photo of weights (#374): the Billing button and the owner's switch. The button shows
 * only when the shop's switch is on (settings/app.photoWeights, on unless the owner switched it off, D-088), this build can read photos (App Check key) and this device can pick a photo. Everyone may
 * use it (owner, manager, members). The camera opens from the tap itself (a file input needs the user's
 * gesture: Camera or Gallery is asked first, everywhere); the reading code loads
 * with import() once a photo is taken. Purchase only for now.
 * @module ui/photo-weights
 */

import { AppState } from '../utils/state.js';
import { UIManager, buildSheet, openSheet, closeSheet } from './ui-manager.js';
import { icon } from './icons.js';
import { t } from '../i18n/index.js';
import { appCheckSiteKey } from '../services/app-check.js';

/** Forms that have the button; Retail and Wholesale can be added here later. */
export const PHOTO_FORMS = Object.freeze({
    purchase: { input: 'photoWeightsInput', weightInput: 'newWeight' }
});

/** settings/app.photoWeights as read at start-up (kept here like the printer's shared receipt). On by default (D-088). */
let sharedSetting = { enabled: true };

/** Does the owner's shop-wide switch say on? Unset = on (D-088); only an explicit off is off. */
export function photoWeightsOn(setting = sharedSetting) {
    return setting?.enabled !== false;
}

/** Can this device pick or take a photo (a file input)? */
export function canPickPhoto(doc = document) {
    try {
        const input = doc.createElement('input');
        input.type = 'file';
        return input.type === 'file' && !input.disabled;
    } catch {
        return false;
    }
}

/**
 * Can photos be read on this build? Firebase AI Logic refuses calls without App Check
 * (firebase/photo-weights-ai.js PHOTO_APP_CHECK_REQUIRED), which needs happa.config.json appCheck.siteKey.
 */
export function photoReadingReady(win = window) {
    return appCheckSiteKey(win) !== '';
}

/** settings/app.photoWeights as stored (only `enabled` is used; unset = on, D-088). */
export function photoWeightsSettings(raw) {
    return { enabled: raw?.enabled !== false };
}

const focusWeight = (mode) => document.getElementById(PHOTO_FORMS[mode]?.weightInput)?.focus();

// ---- Weights photos kept on this phone (D-113). The photos are in IndexedDB (services/weight-photos.js,
// imported only when needed); these few localStorage marks let start-up, billing and History skip it on
// a phone that keeps none.

/** '1' once this phone has kept a weights photo (cleared by Delete all). */
const KEPT_KEY = 'happa.weightPhotos.kept';
/** Ids of bills being entered that hold a photo waiting for the save. */
const DRAFTS_KEY = 'happa.weightPhotos.drafts';
/** A cleared bill's photo goes after the Undo has passed (Undo puts the bill, and so its photo, back). */
const DISCARD_AFTER_MS = 8000;

const loadWeightPhotos = () => import('../services/weight-photos.js');
const readList = (key) => {
    try {
        const v = JSON.parse(localStorage.getItem(key) || '[]');
        return Array.isArray(v) ? v.map(String) : [];
    } catch {
        return [];
    }
};
const writeList = (key, list) => {
    try {
        if (list.length) localStorage.setItem(key, JSON.stringify(list.slice(-50)));
        else localStorage.removeItem(key);
    } catch (e) {
        console.warn('Weights photo mark not saved:', e?.name || e);
    }
};

/** Does this phone keep any weights photo? */
export function weightPhotosKept() {
    try {
        return localStorage.getItem(KEPT_KEY) === '1';
    } catch {
        return false;
    }
}

export function markWeightPhotosKept(on) {
    try {
        if (on) localStorage.setItem(KEPT_KEY, '1');
        else {
            localStorage.removeItem(KEPT_KEY);
            localStorage.removeItem(DRAFTS_KEY);
        }
    } catch (e) {
        console.warn('Weights photo mark not saved:', e?.name || e);
    }
}

const discardTimers = new Map();

/**
 * The photos of the bill being entered (held by its id until it is saved, D-113). Called by the bill
 * forms; every call is cheap when the bill holds no photo.
 */
export const WeightPhotoDrafts = {
    /** A photo is kept for the bill being entered under `billId`. */
    hold(billId) {
        if (!billId) return;
        const id = String(billId);
        this.keep(id);
        const list = readList(DRAFTS_KEY).filter(x => x !== id);
        writeList(DRAFTS_KEY, [...list, id]);
    },

    has(billId) {
        return !!billId && readList(DRAFTS_KEY).includes(String(billId));
    },

    /** The bill was saved: its photos are linked to it (shown in History on this phone). */
    saved(bill) {
        const id = bill?.id != null ? String(bill.id) : '';
        if (!this.has(id)) return Promise.resolve(0);
        this.keep(id);
        writeList(DRAFTS_KEY, readList(DRAFTS_KEY).filter(x => x !== id));
        return loadWeightPhotos()
            .then(m => m.WeightPhotos.attach(id, bill.billNumber || null))
            .catch(e => { console.warn('Weights photo not linked:', e?.name || e?.message || e); return 0; });
    },

    /** The bill was cleared without saving: its photos go once Undo has passed. */
    cleared(billId) {
        if (!this.has(billId)) return;
        const id = String(billId);
        clearTimeout(discardTimers.get(id));
        discardTimers.set(id, setTimeout(() => {
            discardTimers.delete(id);
            if (!this.has(id)) return;
            writeList(DRAFTS_KEY, readList(DRAFTS_KEY).filter(x => x !== id));
            loadWeightPhotos()
                .then(m => m.WeightPhotos.discard(id))
                .catch(e => console.warn('Weights photo not removed:', e?.name || e?.message || e));
        }, DISCARD_AFTER_MS));
    },

    /** The bill is back in the form (Undo, a draft or auto-save restored): its photos stay. */
    keep(billId) {
        if (!billId) return;
        const id = String(billId);
        clearTimeout(discardTimers.get(id));
        discardTimers.delete(id);
    }
};

/** At app start, on a phone that keeps photos: those older than 60 days are deleted. */
export function cleanupWeightPhotos() {
    if (!weightPhotosKept()) return Promise.resolve(0);
    return loadWeightPhotos()
        .then(m => m.WeightPhotos.cleanup())
        .catch(e => { console.warn('Weights photos not cleaned up:', e?.name || e?.message || e); return 0; });
}

/**
 * History › a Purchase bill: "Weights photo" when this phone keeps one for it (other phones show nothing).
 * @param {Object} bill
 * @param {HTMLElement|null} host - an empty, hidden element in the bill details
 * @returns {Promise<number>} how many photos are shown
 */
export function showBillWeightPhotos(bill, host) {
    if (!host || bill?.id == null || !weightPhotosKept()) return Promise.resolve(0);
    return import('./weight-photo-view.js')
        .then(m => m.renderBillPhotos(bill, host))
        .catch(e => { console.warn('Weights photo not shown:', e?.name || e?.message || e); return 0; });
}

/** Settings › Billing tools › Photo of weights: "Weights photos kept on this phone: N (X MB)". */
function renderKeptLine() {
    const line = document.getElementById('weightPhotosKept');
    if (!line) return;
    // A phone that never kept one shows 0 without opening IndexedDB
    const known = weightPhotosKept() ? undefined : { count: 0, bytes: 0 };
    import('./weight-photo-view.js').then(m => m.renderKeptLine(line, known))
        .catch(e => console.warn('Weights photos line not shown:', e?.name || e?.message || e));
}

/** Settings › Delete all (asks first). */
export function deleteAllWeightPhotos() {
    return import('./weight-photo-view.js').then(m => m.deleteAllKept())
        .catch(e => { console.warn('Weights photos not deleted:', e?.name || e?.message || e); return false; });
}

/** A file input without `capture`, made on first use next to the form's camera input. */
function galleryInput(mode) {
    const id = `${PHOTO_FORMS[mode].input}Gallery`;
    let input = /** @type {HTMLInputElement|null} */ (document.getElementById(id));
    if (!input) {
        input = document.createElement('input');
        input.type = 'file';
        input.id = id;
        input.accept = 'image/*';
        input.hidden = true;
        input.addEventListener('change', () => PhotoWeights.picked(input, mode));
        document.body.appendChild(input);
    }
    return input;
}

export const PhotoWeights = {
    /** The shop's switch from settings/app (start-up read, or the owner's save). */
    setShared(raw) {
        sharedSetting = photoWeightsSettings(raw);
        this.apply();
    },

    shared() {
        return { ...sharedSetting };
    },

    /** Shows or hides the Billing buttons and sets the Settings switch (with why it can't work on this build). */
    apply() {
        const ready = photoReadingReady();
        const show = photoWeightsOn() && canPickPhoto() && ready;
        document.querySelectorAll('[data-photo-weights]').forEach(b => { b.hidden = !show; });
        const box = document.getElementById('settingPhotoWeights');
        if (box) {
            box.checked = photoWeightsOn();
            box.disabled = AppState.userRole !== 'owner';
        }
        const ownerOnly = document.getElementById('photoWeightsOwnerOnly');
        if (ownerOnly) ownerOnly.hidden = AppState.userRole === 'owner';
        const needsSetup = document.getElementById('photoWeightsNeedsSetup');
        if (needsSetup) needsSetup.hidden = ready;
        renderKeptLine();
    },

    /**
     * The button: opens the camera (or the file picker). Offline it says so and puts the
     * cursor in the weight box instead.
     * @param {'purchase'} mode
     * @returns {boolean} true when the camera was opened
     */
    pick(mode) {
        const form = PHOTO_FORMS[mode];
        if (!form || !photoWeightsOn()) return false;
        if (navigator.onLine === false) {
            UIManager.showToast(t('msg.photo_weights.offline'), 4000);
            focusWeight(mode);
            return false;
        }
        const input = document.getElementById(form.input);
        if (!input) return false;
        this.chooseSource(mode, /** @type {HTMLInputElement} */ (input));
        return true;
    },

    /**
     * Camera (the input with `capture`) or Gallery (one without, e.g. a slip received on WhatsApp). The input
     * is clicked from the tap on the choice itself, so the browser allows it. In the Android app the WebView
     * opens the camera for a `capture` input and the system photo picker without it (no permission needed).
     * @param {'purchase'} mode
     * @param {HTMLInputElement} camera
     * @returns {HTMLElement} the sheet
     */
    chooseSource(mode, camera) {
        document.getElementById('photoWeightsSource')?.remove();
        const parts = buildSheet({ labelId: 'photoWeightsSourceTitle', title: t('ui.photo_weights.button'), className: 'photo-weights-source' });
        parts.overlay.id = 'photoWeightsSource';
        const done = () => {
            closeSheet(parts.overlay);
            parts.overlay.remove();
        };
        const source = (value, label, cls) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = `btn ${cls} pw-source`;
            b.dataset.source = value;
            b.innerHTML = value === 'camera' ? icon('camera') : icon('image');
            const text = document.createElement('span');
            text.textContent = label;
            b.append(text);
            b.addEventListener('click', () => {
                done();
                const input = value === 'camera' ? camera : galleryInput(mode);
                input.value = '';
                input.click();
            });
            return b;
        };
        const row = document.createElement('div');
        row.className = 'pw-sources';
        row.append(
            source('camera', t('ui.photo_weights.camera'), 'btn-primary'),
            source('gallery', t('ui.photo_weights.gallery'), 'btn-tonal')
        );
        parts.body.append(row);
        const cancel = document.createElement('button');
        cancel.type = 'button';
        cancel.className = 'btn btn-ghost';
        cancel.textContent = t('ui.modals.cancel');
        cancel.dataset.dismiss = '';
        cancel.addEventListener('click', done);
        parts.footer.append(cancel);
        document.body.appendChild(parts.overlay);
        openSheet(parts.overlay, { focus: row.firstElementChild });
        return parts.overlay;
    },

    /**
     * The photo was taken: read it and show the check sheet.
     * @param {HTMLInputElement} input
     * @param {'purchase'} [mode]
     * @returns {Promise<boolean>} true when weights were added to the form
     */
    picked(input, mode = 'purchase') {
        const file = input?.files?.[0];
        // The full-size photo is not kept on the page
        if (input) input.value = '';
        if (!file || !PHOTO_FORMS[mode]) return Promise.resolve(false);
        return import('../modules/photo-weights.js').then(m => m.PhotoWeightsFlow.read(file, mode));
    }
};
