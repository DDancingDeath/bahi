/**
 * @fileoverview Weights photos kept on the phone (D-113). When weights read from a photo are added to a
 * Purchase bill, a small JPEG of that photo (at most 1280 px, about 200 KB) is kept in IndexedDB on this
 * phone, held against the bill being entered and linked to it when the bill is saved; a bill that is
 * cleared without saving drops it. History › the bill shows it only on this phone. Nothing is uploaded:
 * not to Firestore, Storage or anywhere else. Photos older than 60 days are deleted at app start.
 * Imported with import() only (LAZY_ASSETS). Never throws into billing: every failure is logged.
 * @module services/weight-photos
 */

import {
    WEIGHT_PHOTO_MAX_BYTES, WEIGHT_PHOTO_QUALITIES, WEIGHT_PHOTO_SMALL_SIDE, keptPhotoSize, keptSummary, photosOfBill, photosToDelete
} from '../utils/weight-photos.js';
import { markWeightPhotosKept } from '../ui/photo-weights.js';

const DB_NAME = 'happa-weight-photos';
const META = 'meta';
const DATA = 'data';

const warn = (msg, e) => { try { console.warn(`[weight photos] ${msg}:`, e?.name || e?.message || e); } catch (_) { /* never */ } };

const request = (req) => new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
});

/**
 * IndexedDB backend: `meta` holds the small rows (bill, weights, size), `data` the JPEG bytes as an
 * ArrayBuffer (a Blob in IndexedDB is not reliable in every Android WebView), so lists and the Settings
 * line never load the photos into memory.
 * @param {IDBFactory} [idb]
 */
export function idbBackend(idb = globalThis.indexedDB) {
    let dbPromise = null;
    const open = () => {
        if (!dbPromise) {
            dbPromise = new Promise((resolve, reject) => {
                const req = idb.open(DB_NAME, 1);
                req.onupgradeneeded = () => {
                    const db = req.result;
                    if (!db.objectStoreNames.contains(META)) db.createObjectStore(META, { keyPath: 'id' });
                    if (!db.objectStoreNames.contains(DATA)) db.createObjectStore(DATA, { keyPath: 'id' });
                };
                req.onsuccess = () => {
                    const db = req.result;
                    // Another tab upgrading later: let it, this one opens again on its next use
                    db.onversionchange = () => { db.close(); dbPromise = null; };
                    resolve(db);
                };
                req.onerror = () => reject(req.error);
                req.onblocked = () => reject(new Error('blocked'));
            });
            dbPromise.catch(() => { dbPromise = null; });
        }
        return dbPromise;
    };
    const run = async (stores, mode, fn) => {
        const db = await open();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(stores, mode);
            let out;
            Promise.resolve(fn(tx)).then(v => { out = v; }, reject);
            tx.oncomplete = () => resolve(out);
            tx.onerror = () => reject(tx.error);
            tx.onabort = () => reject(tx.error || new Error('aborted'));
        });
    };
    return {
        async put(meta, data) {
            await run([META, DATA], 'readwrite', tx => {
                tx.objectStore(DATA).put({ id: meta.id, data });
                tx.objectStore(META).put(meta);
            });
        },
        async allMeta() {
            return run([META], 'readonly', tx => request(tx.objectStore(META).getAll())).then(rows => rows || []);
        },
        async updateMeta(rows) {
            if (!rows.length) return;
            await run([META], 'readwrite', tx => { rows.forEach(r => tx.objectStore(META).put(r)); });
        },
        async getData(id) {
            const row = await run([DATA], 'readonly', tx => request(tx.objectStore(DATA).get(id)));
            return row?.data || null;
        },
        async remove(ids) {
            if (!ids.length) return;
            await run([META, DATA], 'readwrite', tx => {
                ids.forEach(id => { tx.objectStore(META).delete(id); tx.objectStore(DATA).delete(id); });
            });
        },
        async clear() {
            await run([META, DATA], 'readwrite', tx => { tx.objectStore(META).clear(); tx.objectStore(DATA).clear(); });
        }
    };
}

/** In-memory backend with the same shape (tests; a phone without IndexedDB keeps nothing). */
export function memoryBackend() {
    const meta = new Map();
    const data = new Map();
    return {
        async put(m, d) { meta.set(m.id, { ...m }); data.set(m.id, d); },
        async allMeta() { return [...meta.values()].map(m => ({ ...m })); },
        async updateMeta(rows) { rows.forEach(r => meta.set(r.id, { ...r })); },
        async getData(id) { return data.get(id) || null; },
        async remove(ids) { ids.forEach(id => { meta.delete(id); data.delete(id); }); },
        async clear() { meta.clear(); data.clear(); }
    };
}

const toBuffer = async (blob) => {
    if (typeof blob?.arrayBuffer === 'function') return blob.arrayBuffer();
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(reader.error);
        reader.readAsArrayBuffer(blob);
    });
};

const canvasBlob = (canvas, quality) => new Promise((resolve, reject) => {
    canvas.toBlob(b => (b ? resolve(b) : reject(new Error('photo not made'))), 'image/jpeg', quality);
});

/**
 * The photo made small for keeping: at most 1280 px on the long side, JPEG 0.7, a lower quality (and then
 * 960 px) while it is over about 200 KB. The canvases made here are emptied afterwards (WebView memory).
 * @param {HTMLCanvasElement} source
 * @param {{createCanvas?: () => HTMLCanvasElement, maxBytes?: number}} [opts]
 * @returns {Promise<{blob: Blob, width: number, height: number}>}
 */
export async function compressForKeeping(source, { createCanvas = () => document.createElement('canvas'), maxBytes = WEIGHT_PHOTO_MAX_BYTES } = {}) {
    const draw = (max) => {
        const size = keptPhotoSize(source.width, source.height, max);
        const canvas = createCanvas();
        canvas.width = size.width;
        canvas.height = size.height;
        canvas.getContext('2d')?.drawImage(source, 0, 0, size.width, size.height);
        return canvas;
    };
    let canvas = draw(undefined);
    try {
        let blob = null;
        for (const q of WEIGHT_PHOTO_QUALITIES) {
            blob = await canvasBlob(canvas, q);
            if (blob.size <= maxBytes) return { blob, width: canvas.width, height: canvas.height };
        }
        canvas.width = 0;
        canvas.height = 0;
        canvas = draw(WEIGHT_PHOTO_SMALL_SIDE);
        blob = await canvasBlob(canvas, WEIGHT_PHOTO_QUALITIES[WEIGHT_PHOTO_QUALITIES.length - 1]);
        return { blob, width: canvas.width, height: canvas.height };
    } finally {
        canvas.width = 0;
        canvas.height = 0;
    }
}

const newId = () => `wp_${Date.now().toString(36)}_${Math.floor(Math.random() * 1e9).toString(36)}`;

const isQuotaError = (e) => e?.name === 'QuotaExceededError' || e?.code === 22 || /quota/i.test(String(e?.message || ''));

/**
 * The kept photos of this phone.
 * @param {{backend?: Object, now?: () => Date, markKept?: (on: boolean) => void}} [deps]
 */
export function createWeightPhotos({ backend = null, now = () => new Date(), markKept = markWeightPhotosKept } = {}) {
    let store = backend;
    const db = () => {
        if (!store) store = typeof indexedDB !== 'undefined' && indexedDB ? idbBackend(indexedDB) : memoryBackend();
        return store;
    };
    // One change at a time, so a save's link never races the clear that follows it
    let queue = Promise.resolve();
    const serial = (fn) => {
        const next = queue.then(fn, fn);
        queue = next.catch(() => {});
        return next;
    };

    const api = {
        /**
         * Keeps a photo against the bill being entered (not shown anywhere until the bill is saved).
         * `prepared` (the compression still running) takes the queue's place at once, so a save or a clear
         * that comes while the photo is being made small is applied after it is written.
         * @param {{billId: string, form?: string, blob?: Blob, prepared?: Promise<{blob: Blob, width: number, height: number}>,
         *   width?: number, height?: number, weights: number[], read?: Array<?number>}} photo
         * @returns {Promise<?string>} its id, null when it could not be kept
         */
        keep({ billId, form = 'purchase', blob = undefined, prepared = undefined, width = 0, height = 0, weights = [], read = undefined }) {
            if (!billId || !(blob || prepared)) return Promise.resolve(null);
            return serial(async () => {
                if (prepared) ({ blob, width, height } = await prepared);
                const data = await toBuffer(blob);
                const meta = {
                    id: newId(), billId: String(billId), form, saved: false, billNumber: null,
                    createdAt: now().getTime(), savedAt: null, size: data.byteLength, width, height, type: 'image/jpeg',
                    weights: [...weights], ...(Array.isArray(read) ? { read: [...read] } : {})
                };
                try {
                    await db().put(meta, data);
                } catch (e) {
                    if (!isQuotaError(e)) throw e;
                    // Phone storage full: make room by dropping the oldest saved photos once, then try again
                    const rows = (await db().allMeta()).filter(r => r.saved).sort((a, b) => a.createdAt - b.createdAt);
                    await db().remove(rows.slice(0, Math.max(1, Math.ceil(rows.length / 5))).map(r => r.id));
                    await db().put(meta, data);
                }
                markKept(true);
                await api._trim();
                return meta.id;
            });
        },

        /** The bill was saved: its photos are linked to it (shown in History on this phone). */
        attach(billId, billNumber = null) {
            if (!billId) return Promise.resolve(0);
            return serial(async () => {
                const id = String(billId);
                const at = now().getTime();
                const rows = (await db().allMeta()).filter(r => String(r.billId) === id && !r.saved);
                await db().updateMeta(rows.map(r => ({ ...r, saved: true, savedAt: at, billNumber: billNumber || null })));
                return rows.length;
            });
        },

        /** The bill was cleared without saving: its waiting photos go. Saved ones stay. */
        discard(billId) {
            if (!billId) return Promise.resolve(0);
            return serial(async () => {
                const id = String(billId);
                const ids = (await db().allMeta()).filter(r => String(r.billId) === id && !r.saved).map(r => r.id);
                await db().remove(ids);
                return ids.length;
            });
        },

        /** The saved photos of a bill, oldest first (no image data). */
        async ofBill(billId) {
            return photosOfBill(await db().allMeta(), billId);
        },

        /** One photo as a Blob (null when gone). */
        async image(id) {
            const data = await db().getData(id);
            return data ? new Blob([data], { type: 'image/jpeg' }) : null;
        },

        /** For Settings: how many photos and bytes this phone keeps. */
        async summary() {
            return keptSummary(await db().allMeta());
        },

        /** At app start: photos older than 60 days, and the oldest beyond the size cap, are deleted. */
        cleanup() {
            return serial(() => api._trim());
        },

        async _trim() {
            const ids = photosToDelete(await db().allMeta(), { now: now() });
            await db().remove(ids);
            return ids.length;
        },

        /** Settings › Delete all. */
        deleteAll() {
            return serial(async () => {
                await db().clear();
                markKept(false);
            });
        }
    };
    return api;
}

/** This phone's kept photos. */
export const WeightPhotos = createWeightPhotos();

/**
 * Keeps the check sheet's photo for the bill being entered (never blocks or fails the billing).
 * @param {HTMLCanvasElement} canvas - the cropped photo as checked
 * @param {{billId: string, form?: string, weights: number[], read?: Array<?number>}} info
 * @param {ReturnType<typeof createWeightPhotos>} [photos]
 * @returns {Promise<?string>}
 */
export async function keepWeightsPhoto(canvas, info, photos = WeightPhotos) {
    try {
        // No await before keep(): the photo takes its place in the queue before the bill can be saved
        return await photos.keep({ ...info, prepared: compressForKeeping(canvas) });
    } catch (e) {
        warn('photo not kept', e);
        return null;
    }
}
