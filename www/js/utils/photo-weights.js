// @ts-check
/**
 * @fileoverview Photo of weights (#374, spec PW-1 in docs/calculations.md): the request sent to the
 * model and what its answer means. The answer is only ever shown for checking; nothing here saves.
 * Pure, no DOM.
 * @module utils/photo-weights
 */

import { heavyBag, sumWeights } from './calc/billing.js';

/** Firebase AI Logic model (Gemini Developer API). Change it here when Google retires it. */
export const PHOTO_WEIGHTS_MODEL = 'gemini-3.5-flash-lite';
/** Long side of the photo sent, in px (JPEG). */
export const PHOTO_MAX_SIDE = 1600;
export const PHOTO_JPEG_QUALITY = 0.8;
/** Below this confidence a reading is shown as not clear. */
export const UNCLEAR_BELOW = 0.8;
export const READ_TIMEOUT_MS = 25000;

/** The prompt that read 15/15 weights on the 3 sample sheets (accuracy spike, 15 Nov 2026). */
export const PHOTO_WEIGHTS_PROMPT = `You are reading a photo of a handwritten sheet of bag weights (kilograms) from an Indian grain/produce trader.

Rules:
- The photo may be rotated 0, 90, 180 or 270 degrees. Work out the rotation first and report rotation_degrees as the clockwise rotation needed to make the writing upright.
- Read ONLY the individual bag weights. Do not include a written total or bag count as an entry; report them separately in written_total / written_count (null if absent). Usually there is no total.
- A sheet may have any number of columns. Read column by column: the leftmost column first, top to bottom, then the next column to the right, and so on (orientation as upright).
- A dash is often used as the decimal point: "23-0" means 23.0 and "94-6" means 94.6. A dot may also be used. A comma may also be a decimal point.
- Ignore stray tick marks, check marks or underlines written after numbers; they are not digits.
- Crossed-out or overwritten entries must NOT be in weights; list them in crossed_out instead.
- raw_text is exactly what is written (e.g. "94-6"); value is the number in kg.
- Do not guess. If a digit is unclear, give your best reading with a low confidence (0-1).
- column and row are 1-based in the upright orientation.
- box is [ymin, xmin, ymax, xmax] normalised 0-1000 on the image AS GIVEN (not rotated).
`;

const ENTRY_SCHEMA = {
    type: 'object',
    properties: {
        value: { type: 'number' },
        raw_text: { type: 'string' },
        confidence: { type: 'number' },
        column: { type: 'integer' },
        row: { type: 'integer' },
        box: { type: 'array', items: { type: 'integer' } }
    },
    required: ['value', 'raw_text', 'confidence', 'column', 'row', 'box'],
    propertyOrdering: ['value', 'raw_text', 'confidence', 'column', 'row', 'box']
};

/** Structured output schema (the spike's, in the SDK's lower-case form). */
export const PHOTO_WEIGHTS_SCHEMA = {
    type: 'object',
    properties: {
        rotation_degrees: { type: 'integer' },
        columns: { type: 'integer' },
        weights: { type: 'array', items: ENTRY_SCHEMA },
        written_total: { type: 'number', nullable: true },
        written_count: { type: 'integer', nullable: true },
        crossed_out: { type: 'array', items: ENTRY_SCHEMA },
        notes: { type: 'string' }
    },
    required: ['rotation_degrees', 'columns', 'weights', 'written_total', 'written_count', 'crossed_out'],
    propertyOrdering: ['rotation_degrees', 'columns', 'weights', 'written_total', 'written_count', 'crossed_out', 'notes']
};

/**
 * @typedef {[number, number, number, number]} Box [ymin, xmin, ymax, xmax], 0–1000
 * @typedef {{value: ?number, text: string, confidence: number, box: ?Box, unclear: boolean, heavy: boolean}} PhotoEntry
 * @typedef {{rotation: 0|90|180|270, entries: PhotoEntry[], crossedOut: PhotoEntry[], writtenTotal: ?number, writtenCount: ?number}} PhotoReading
 */

const DEVANAGARI_ZERO = 0x0966;
const grams = (/** @type {number} */ n) => Math.round(n * 1000) / 1000;

/**
 * PW-1: a handwritten weight as a number of kg: "94-6" and "94,6" are 94.6, "48½" is 48.5,
 * Devanagari digits count, a tick or letter after the number is ignored. null when it is not one number.
 * @param {*} raw
 * @returns {?number}
 */
export function parseWeightText(raw) {
    if (typeof raw !== 'string' || raw.includes('?')) return null;
    let s = raw.replace(/[\u0966-\u096F]/g, (d) => String(d.charCodeAt(0) - DEVANAGARI_ZERO));
    const half = /½/.test(s);
    s = s.replace(/½/g, '').replace(/[^0-9.,-]/g, ' ').trim();
    const parts = s.split(/\s+/).filter(p => /\d/.test(p));
    if (parts.length !== 1) return null;
    const num = parts[0].replace(/^[.,-]+|[.,-]+$/g, '').replace(/[-,]/g, '.');
    if (!/^\d+(\.\d+)?$/.test(num)) return null;
    const n = Number(num) + (half ? 0.5 : 0);
    return n > 0 ? grams(n) : null;
}

/** @param {*} v @returns {?Box} */
function cleanBox(v) {
    if (!Array.isArray(v) || v.length !== 4 || !v.every(n => typeof n === 'number' && Number.isFinite(n))) return null;
    const [y0, x0, y1, x1] = v.map(n => Math.min(1000, Math.max(0, n)));
    if (y1 <= y0 || x1 <= x0) return null;
    return [y0, x0, y1, x1];
}

/**
 * PW-1: one reading. The written text wins over the model's number (it catches a missed
 * decimal point); when they disagree, or the confidence is low, it is not clear.
 * @param {*} e
 * @param {number} [unclearBelow]
 * @returns {PhotoEntry & {column: number, row: number}}
 */
function cleanEntry(e, unclearBelow = UNCLEAR_BELOW) {
    const text = typeof e?.raw_text === 'string' ? e.raw_text.trim() : '';
    const fromText = parseWeightText(text);
    const modelValue = typeof e?.value === 'number' && Number.isFinite(e.value) && e.value > 0 ? grams(e.value) : null;
    const value = fromText ?? modelValue;
    const confidence = typeof e?.confidence === 'number' && Number.isFinite(e.confidence) ? Math.min(1, Math.max(0, e.confidence)) : 0;
    const disagree = (fromText !== null && modelValue !== null && fromText !== modelValue) || (text !== '' && fromText === null);
    return {
        value,
        text: text || (value !== null ? String(value) : ''),
        confidence,
        box: cleanBox(e?.box),
        unclear: value === null || disagree || confidence < unclearBelow,
        heavy: value !== null && heavyBag(value),
        column: Number.isInteger(e?.column) && e.column > 0 ? e.column : 0,
        row: Number.isInteger(e?.row) && e.row > 0 ? e.row : 0
    };
}

/** Column by column, top to bottom; the model's order when it gave no column / row. */
function readingOrder(/** @type {Array<PhotoEntry & {column: number, row: number}>} */ list) {
    if (!list.every(e => e.column && e.row)) return list;
    return list.map((e, i) => ({ e, i }))
        .sort((a, b) => a.e.column - b.e.column || a.e.row - b.e.row || a.i - b.i)
        .map(x => x.e);
}

const strip = (/** @type {PhotoEntry & {column: number, row: number}} */ e) => ({
    value: e.value, text: e.text, confidence: e.confidence, box: e.box, unclear: e.unclear, heavy: e.heavy
});

/**
 * PW-1: the model's answer (the spike's schema) as entries to check, in reading order.
 * Crossed-out entries are kept apart and are never added unless the user puts one back.
 * @param {*} raw - the parsed JSON
 * @param {{unclearBelow?: number}} [opts]
 * @returns {PhotoReading}
 */
export function normaliseReading(raw, { unclearBelow = UNCLEAR_BELOW } = {}) {
    const list = (/** @type {*} */ v) => (Array.isArray(v) ? v : []).map(e => cleanEntry(e, unclearBelow));
    const total = raw?.written_total;
    const count = raw?.written_count;
    return {
        rotation: normaliseRotation(raw?.rotation_degrees),
        entries: readingOrder(list(raw?.weights)).map(strip),
        crossedOut: readingOrder(list(raw?.crossed_out)).map(strip),
        writtenTotal: typeof total === 'number' && Number.isFinite(total) && total > 0 ? grams(total) : null,
        writtenCount: Number.isInteger(count) && count > 0 ? count : null
    };
}

/**
 * @param {*} deg
 * @returns {0|90|180|270}
 */
export function normaliseRotation(deg) {
    const n = Number(deg);
    if (!Number.isFinite(n)) return 0;
    const r = ((Math.round(n / 90) * 90) % 360 + 360) % 360;
    return /** @type {0|90|180|270} */ (r);
}

/**
 * The model's answer text as JSON (a ```json fence is allowed). Throws when it is not an object.
 * @param {string} text
 * @returns {Object}
 */
export function parseModelJson(text) {
    const body = String(text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
    const data = JSON.parse(body);
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('not an object');
    return data;
}

/**
 * PW-2, PW-3: count and total of the weights that will be added, and the check against
 * a total / bag count written on the sheet. A mismatch only warns.
 * @param {number[]} values - the kept weights (each > 0)
 * @param {{writtenTotal?: ?number, writtenCount?: ?number}} [sheet]
 * @returns {{count: number, total: number, heavy: number,
 *   totalCheck: ?{sheet: number, read: number, ok: boolean}, countCheck: ?{sheet: number, read: number, ok: boolean}}}
 */
export function reviewSummary(values, { writtenTotal = null, writtenCount = null } = {}) {
    const kept = values.filter(v => typeof v === 'number' && v > 0);
    const total = grams(sumWeights(kept));
    const tolerance = Math.max(0.1, 0.05 * kept.length);
    return {
        count: kept.length,
        total,
        heavy: kept.filter(heavyBag).length,
        totalCheck: writtenTotal ? { sheet: writtenTotal, read: total, ok: Math.abs(total - writtenTotal) <= tolerance + 1e-9 } : null,
        countCheck: writtenCount ? { sheet: writtenCount, read: kept.length, ok: kept.length === writtenCount } : null
    };
}

/**
 * A box on the photo as given, moved onto the photo turned `deg` clockwise.
 * @param {Box} box
 * @param {0|90|180|270} deg
 * @returns {Box}
 */
export function rotateBox([y0, x0, y1, x1], deg) {
    if (deg === 90) return [x0, 1000 - y1, x1, 1000 - y0];
    if (deg === 180) return [1000 - y1, 1000 - x1, 1000 - y0, 1000 - x0];
    if (deg === 270) return [1000 - x1, y0, 1000 - x0, y1];
    return [y0, x0, y1, x1];
}

/**
 * Size of the photo sent: the long side at most `max`, never enlarged.
 * @param {number} width
 * @param {number} height
 * @param {number} [max]
 * @returns {{width: number, height: number}}
 */
export function fitWithin(width, height, max = PHOTO_MAX_SIDE) {
    const scale = Math.min(1, max / Math.max(width, height, 1));
    return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** Long side of the photo kept for the crop step, in px (the crop is then made at most PHOTO_MAX_SIDE). */
export const CROP_SOURCE_MAX_SIDE = 2400;
/** Smallest crop box side, as a share of the photo. */
export const CROP_MIN = 0.08;
/** The whole photo: [x0, y0, x1, y1], each 0–1 on the photo as shown (after the user's turns). */
export const FULL_CROP = Object.freeze([0, 0, 1, 1]);

/**
 * @typedef {[number, number, number, number]} CropBox [x0, y0, x1, y1], 0–1 on the photo as shown
 * @typedef {'move'|'nw'|'ne'|'sw'|'se'} CropHandle
 */

const unit = (/** @type {number} */ n) => Math.min(1, Math.max(0, n));

/**
 * PW-4: a crop box kept inside the photo, at least `min` on each side; anything unusable is the whole photo.
 * @param {*} box
 * @param {number} [min]
 * @returns {CropBox}
 */
export function clampCropBox(box, min = CROP_MIN) {
    if (!Array.isArray(box) || box.length !== 4 || !box.every(n => typeof n === 'number' && Number.isFinite(n))) return [0, 0, 1, 1];
    let [x0, y0, x1, y1] = box.map(unit);
    if (x1 < x0) [x0, x1] = [x1, x0];
    if (y1 < y0) [y0, y1] = [y1, y0];
    if (x1 - x0 < min) { x1 = Math.min(1, x0 + min); x0 = x1 - min; }
    if (y1 - y0 < min) { y1 = Math.min(1, y0 + min); y0 = y1 - min; }
    return [x0, y0, x1, y1];
}

/**
 * PW-4: the box after a drag of (dx, dy) (shares of the photo): `move` slides it inside the photo,
 * a corner resizes it and never past the opposite corner (at least `min`).
 * @param {CropBox} box
 * @param {CropHandle} handle
 * @param {number} dx
 * @param {number} dy
 * @param {number} [min]
 * @returns {CropBox}
 */
export function dragCropBox([x0, y0, x1, y1], handle, dx, dy, min = CROP_MIN) {
    if (handle === 'move') {
        const mx = Math.min(1 - x1, Math.max(-x0, dx));
        const my = Math.min(1 - y1, Math.max(-y0, dy));
        return [x0 + mx, y0 + my, x1 + mx, y1 + my];
    }
    if (handle.includes('w')) x0 = Math.min(x1 - min, unit(x0 + dx));
    if (handle.includes('e')) x1 = Math.max(x0 + min, unit(x1 + dx));
    if (handle.includes('n')) y0 = Math.min(y1 - min, unit(y0 + dy));
    if (handle.includes('s')) y1 = Math.max(y0 + min, unit(y1 + dy));
    return [x0, y0, x1, y1];
}

/**
 * PW-4: the box on the photo turned a further 90° clockwise, so the same part stays chosen.
 * @param {CropBox} box
 * @returns {CropBox}
 */
export function turnCropBox([x0, y0, x1, y1]) {
    return [1 - y1, x0, 1 - y0, x1];
}

/**
 * PW-4: the pixels of the photo (as loaded, not turned) inside a box drawn on the photo turned
 * `rotation` clockwise.
 * @param {CropBox} box
 * @param {0|90|180|270} rotation
 * @param {number} width - the photo as loaded
 * @param {number} height
 * @returns {{sx: number, sy: number, sw: number, sh: number}}
 */
export function cropRegion(box, rotation, width, height) {
    const [u0, v0, u1, v1] = clampCropBox(box, 0);
    /** @type {[number, number, number, number]} x0, x1, y0, y1 on the unturned photo, 0–1 */
    let r;
    if (rotation === 90) r = [v0, v1, 1 - u1, 1 - u0];
    else if (rotation === 180) r = [1 - u1, 1 - u0, 1 - v1, 1 - v0];
    else if (rotation === 270) r = [1 - v1, 1 - v0, u0, u1];
    else r = [u0, u1, v0, v1];
    const sx = Math.round(r[0] * width);
    const sy = Math.round(r[2] * height);
    return {
        sx,
        sy,
        sw: Math.max(1, Math.min(width - sx, Math.round(r[1] * width) - sx)),
        sh: Math.max(1, Math.min(height - sy, Math.round(r[3] * height) - sy))
    };
}

/**
 * PW-4: size of the picture made from a region turned `rotation` clockwise, the long side at most `max`.
 * @param {{sw: number, sh: number}} region
 * @param {0|90|180|270} rotation
 * @param {number} [max]
 * @returns {{width: number, height: number}}
 */
export function croppedSize({ sw, sh }, rotation, max = PHOTO_MAX_SIDE) {
    const sideways = rotation === 90 || rotation === 270;
    return fitWithin(sideways ? sh : sw, sideways ? sw : sh, max);
}

/**
 * Is this a "too many requests" answer (HTTP 429 / RESOURCE_EXHAUSTED): a free-tier limit or Google's own load?
 * quotaKind() tells which.
 * @param {*} err
 * @returns {boolean}
 */
export function isQuotaError(err) {
    const status = err?.customErrorData?.status ?? err?.status;
    if (status === 429) return true;
    return /RESOURCE_EXHAUSTED|\b429\b|quota/i.test(String(err?.message || ''));
}

/**
 * Which limit a 429 is: 'day' only when Google names a per-day quota (its QuotaFailure `quotaId`, e.g.
 * "GenerateRequestsPerDayPerProjectPerModel-FreeTier", or the message); anything else ('minute') passes within a
 * minute: the per-minute quota, or Google busy (a bare "Resource has been exhausted"). null when it is not a 429.
 * @param {*} err
 * @returns {?'day'|'minute'}
 */
export function quotaKind(err) {
    if (!isQuotaError(err)) return null;
    const details = err?.customErrorData?.errorDetails;
    const ids = (Array.isArray(details) ? details : [])
        .flatMap((/** @type {*} */ d) => (Array.isArray(d?.violations) ? d.violations : []).map((/** @type {*} */ v) => `${v?.quotaId || ''} ${v?.quotaMetric || ''}`));
    return /PerDay|per[ _-]?day\b|daily/i.test(`${ids.join(' ')} ${err?.message || ''}`) ? 'day' : 'minute';
}

/** HTTP status of a failed AI Logic call (customErrorData, else "[401 " in the message), or 0. */
function httpStatusOf(/** @type {*} */ err) {
    const s = Number(err?.customErrorData?.status ?? err?.status);
    if (Number.isFinite(s) && s >= 100) return s;
    const m = /\[(\d{3})\s/.exec(String(err?.message || ''));
    return m ? Number(m[1]) : 0;
}

/**
 * Did App Check fail for this call (D-128)? AI Logic refuses a missing or bad token with 401 ("App attestation
 * failed" / token invalid); the SDK's own failures (appCheck/throttled, appCheck/initial-throttle,
 * appCheck/recaptcha-error) name App Check. Not our own "App Check not started" (code 'app-check': no site key or
 * reCAPTCHA can't load), which is set-up, and never a cancel.
 * @param {*} err
 * @returns {boolean}
 */
export function isAppCheckError(err) {
    if (!err || err.name === 'AbortError' || err.code === 'app-check') return false;
    if (httpStatusOf(err) === 401) return true;
    return /appCheck\/|app.?check|attestation/i.test(`${err?.code || ''} ${err?.message || ''}`);
}

/** Waits before the automatic retries when Gemini is overloaded (500 / 503): at most 2 retries. */
export const OVERLOAD_RETRY_DELAYS_MS = [1500, 4000];

/**
 * Is Gemini only busy for a moment (500 "high demand" / 503 UNAVAILABLE)? Those are retried;
 * a 429, other 4xx and a cancel never are.
 * @param {*} err
 * @returns {boolean}
 */
export function isOverloadError(err) {
    if (!err || err.name === 'AbortError' || isQuotaError(err)) return false;
    const status = err?.customErrorData?.status ?? err?.status;
    if (typeof status === 'number') return status === 500 || status === 503;
    return /high demand|overloaded|\bUNAVAILABLE\b|\[50[03]\b/i.test(String(err?.message || ''));
}

/** Messages after which the same photo may simply be sent again (Try again). */
export const TRY_AGAIN_KEYS = Object.freeze(['msg.photo_weights.minute', 'msg.photo_weights.app_check']);

/**
 * The message (msg.photo_weights.*) for a photo that could not be read (after any overload retries and the one
 * fresh App Check try, D-128): an App Check failure, the daily limit, a per-minute limit (or Google busy), not set
 * up, or anything else.
 * @param {*} err
 * @param {{online?: boolean}} [opts]
 * @returns {'msg.photo_weights.offline'|'msg.photo_weights.app_check'|'msg.photo_weights.limit'|'msg.photo_weights.minute'|'msg.photo_weights.unavailable'|'msg.photo_weights.failed'}
 */
export function photoErrorKey(err, { online = true } = {}) {
    if (!online) return 'msg.photo_weights.offline';
    if (isAppCheckError(err)) return 'msg.photo_weights.app_check';
    const kind = quotaKind(err);
    if (kind) return kind === 'day' ? 'msg.photo_weights.limit' : 'msg.photo_weights.minute';
    const status = httpStatusOf(err);
    const code = String(err?.code || '');
    if ([403, 404].includes(status) || /api-not-enabled|no-api-key|no-project-id|no-app-id|app-check/i.test(code)
        || /PERMISSION_DENIED|API_KEY|not been used|disabled/i.test(String(err?.message || ''))) {
        return 'msg.photo_weights.unavailable';
    }
    return 'msg.photo_weights.failed';
}

/**
 * The Diagnostics › Errors report of a photo that was not read (as Ask's, D-098): the message key's reason, the
 * HTTP status, the SDK code, Google's reason and the start of the message without links. Never the photo or the
 * weights. null when offline (nothing was tried). A timeout (the read aborted while the sheet was open) is 'timeout'.
 * @param {string} key - from photoErrorKey
 * @param {*} err
 * @returns {?{line: string, context: {reason: string, status: number, code: string, why: string, message: string}}}
 */
export function photoFailureReport(key, err) {
    if (key === 'msg.photo_weights.offline') return null;
    const reason = err?.name === 'AbortError' ? 'timeout' : (String(key).split('.').pop() || '').replace(/_/g, '-');
    const status = httpStatusOf(err);
    const details = err?.customErrorData?.errorDetails;
    const why = Array.isArray(details) ? String(details.find((/** @type {*} */ d) => d?.reason)?.reason || '') : '';
    const message = String(err?.message || err || '').replace(/https?:\/\/\S+/g, '<url>').slice(0, 200);
    return {
        line: `Photo of weights: not read (${reason}${status ? `, ${status}` : ''})`,
        context: { reason, status, code: String(err?.code || err?.name || ''), why, message }
    };
}
