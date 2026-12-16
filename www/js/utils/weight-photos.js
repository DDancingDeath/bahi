// @ts-check
/**
 * @fileoverview Weights photos kept on the phone (D-113): pure rules. When weights read from a photo are
 * added to a bill, a small copy of that photo is kept on this phone only (IndexedDB,
 * services/weight-photos.js), linked to the bill once it is saved, so the owner can check the reading.
 * Nothing here touches the DOM or storage.
 * @module utils/weight-photos
 */

import { addLocalDays } from './dates.js';
import { sumWeights } from './calc/billing.js';

/** Long side of the kept photo, in px. */
export const WEIGHT_PHOTO_MAX_SIDE = 1280;
/** JPEG qualities tried in turn until the photo is small enough. */
export const WEIGHT_PHOTO_QUALITIES = Object.freeze([0.7, 0.6, 0.5, 0.4]);
/** Aim for at most this size per photo. */
export const WEIGHT_PHOTO_MAX_BYTES = 200 * 1024;
/** Long side tried when even the lowest quality is too big. */
export const WEIGHT_PHOTO_SMALL_SIDE = 960;
/** Photos older than this are deleted at app start. */
export const WEIGHT_PHOTO_KEEP_DAYS = 60;
/** All photos on the phone together stay under this; the oldest go first. */
export const WEIGHT_PHOTO_MAX_TOTAL_BYTES = 150 * 1024 * 1024;

/**
 * The size of the kept photo: the long side at most `max`, never larger than the source.
 * @param {number} width
 * @param {number} height
 * @param {number} [max]
 * @returns {{width: number, height: number}}
 */
export function keptPhotoSize(width, height, max = WEIGHT_PHOTO_MAX_SIDE) {
    const w = Math.max(1, Math.round(Number(width) || 1));
    const h = Math.max(1, Math.round(Number(height) || 1));
    const scale = Math.min(1, max / Math.max(w, h));
    return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
}

/**
 * The time before which a photo is too old to keep (local days, so a day ends at midnight here).
 * @param {Date|number} [now]
 * @param {number} [days]
 * @returns {number} ms
 */
export function keepCutoff(now = new Date(), days = WEIGHT_PHOTO_KEEP_DAYS) {
    return addLocalDays(new Date(now), -days)?.getTime() ?? 0;
}

/**
 * Ids of the photos to delete: older than the keep days, then the oldest while all of them together
 * are over the size cap.
 * @param {Array<{id: string, createdAt: number, size?: number}>} rows
 * @param {{now?: Date|number, days?: number, maxTotal?: number}} [opts]
 * @returns {string[]}
 */
export function photosToDelete(rows, { now = new Date(), days = WEIGHT_PHOTO_KEEP_DAYS, maxTotal = WEIGHT_PHOTO_MAX_TOTAL_BYTES } = {}) {
    const cutoff = keepCutoff(now, days);
    const list = (Array.isArray(rows) ? rows : []).filter(r => r && r.id != null);
    const old = new Set(list.filter(r => !(Number(r.createdAt) >= cutoff)).map(r => r.id));
    let total = 0;
    const kept = list.filter(r => !old.has(r.id)).sort((a, b) => b.createdAt - a.createdAt);
    kept.forEach(r => {
        total += Number(r.size) || 0;
        if (total > maxTotal) old.add(r.id);
    });
    return [...old];
}

/**
 * How many photos and how many bytes are kept.
 * @param {Array<{size?: number}>} rows
 * @returns {{count: number, bytes: number}}
 */
export function keptSummary(rows) {
    const list = Array.isArray(rows) ? rows : [];
    return { count: list.length, bytes: list.reduce((sum, r) => sum + (Number(r?.size) || 0), 0) };
}

/**
 * Megabytes for the Settings line: one decimal, at least 0.1 when anything is kept.
 * @param {number} bytes
 * @returns {string}
 */
export function megabytes(bytes) {
    const n = Number(bytes) || 0;
    if (n <= 0) return '0';
    return Math.max(0.1, Math.round((n / (1024 * 1024)) * 10) / 10).toFixed(1);
}

/**
 * The saved photos of one bill, oldest first (the order they were taken). A photo of a bill still being
 * entered (not saved) is never shown.
 * @template {{saved?: boolean, billId?: *, createdAt: number}} T
 * @param {T[]} rows
 * @param {string|number} billId
 * @returns {T[]}
 */
export function photosOfBill(rows, billId) {
    if (billId == null || billId === '') return [];
    const id = String(billId);
    return (Array.isArray(rows) ? rows : [])
        .filter(r => r && r.saved === true && String(r.billId) === id)
        .sort((a, b) => a.createdAt - b.createdAt);
}

/**
 * The weights shown beside a photo: what was added to the bill, and what was read when the user
 * changed it before adding (so the reading can be compared).
 * @param {{weights?: number[], read?: Array<?number>}} row
 * @returns {{added: number[], read: Array<?number>, changed: boolean, total: number}}
 */
export function photoWeightsShown(row) {
    const added = (Array.isArray(row?.weights) ? row.weights : []).filter(w => typeof w === 'number' && w > 0);
    const read = Array.isArray(row?.read) ? row.read.map(w => (typeof w === 'number' && w > 0 ? w : null)) : added;
    const changed = read.length !== added.length || read.some((w, i) => w !== added[i]);
    return { added, read, changed, total: sumWeights(added) };
}
