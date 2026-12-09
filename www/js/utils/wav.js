// @ts-check
/**
 * @fileoverview A spoken question as a small WAV (D-067): mono 16-bit PCM at 16 kHz, the format
 * Gemini takes for speech on every phone (MediaRecorder's formats differ by browser and WebView). Pure.
 * @module utils/wav
 */

/** Gemini's speech input rate; more only makes the clip bigger. */
export const WAV_RATE = 16000;

/**
 * Samples at `from` Hz to `to` Hz (averaging, which also smooths a little).
 * @param {Float32Array} samples
 * @param {number} from
 * @param {number} [to]
 * @returns {Float32Array}
 */
export function downsample(samples, from, to = WAV_RATE) {
    if (!(from > to)) return samples;
    const ratio = from / to;
    const out = new Float32Array(Math.floor(samples.length / ratio));
    for (let i = 0; i < out.length; i++) {
        const a = Math.floor(i * ratio);
        const b = Math.min(samples.length, Math.floor((i + 1) * ratio));
        let sum = 0;
        for (let j = a; j < b; j++) sum += samples[j];
        out[i] = b > a ? sum / (b - a) : 0;
    }
    return out;
}

/**
 * A WAV file (RIFF, PCM 16-bit, mono).
 * @param {Float32Array} samples -1..1
 * @param {number} [rate]
 * @returns {Uint8Array}
 */
export function encodeWav(samples, rate = WAV_RATE) {
    const buf = new ArrayBuffer(44 + samples.length * 2);
    const v = new DataView(buf);
    const text = (/** @type {number} */ at, /** @type {string} */ s) => { for (let i = 0; i < s.length; i++) v.setUint8(at + i, s.charCodeAt(i)); };
    text(0, 'RIFF');
    v.setUint32(4, 36 + samples.length * 2, true);
    text(8, 'WAVE');
    text(12, 'fmt ');
    v.setUint32(16, 16, true);
    v.setUint16(20, 1, true);
    v.setUint16(22, 1, true);
    v.setUint32(24, rate, true);
    v.setUint32(28, rate * 2, true);
    v.setUint16(32, 2, true);
    v.setUint16(34, 16, true);
    text(36, 'data');
    v.setUint32(40, samples.length * 2, true);
    for (let i = 0; i < samples.length; i++) {
        const s = Math.max(-1, Math.min(1, samples[i]));
        v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    }
    return new Uint8Array(buf);
}

/**
 * Bytes as base64 (inline data for Gemini).
 * @param {Uint8Array} bytes
 * @returns {string}
 */
export function toBase64(bytes) {
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, /** @type {*} */ (bytes.subarray(i, i + 0x8000)));
    return btoa(s);
}

/**
 * The loudness of one buffer (root mean square), for "has stopped speaking".
 * @param {Float32Array} samples
 * @returns {number}
 */
export function rms(samples) {
    if (!samples.length) return 0;
    let sum = 0;
    for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
    return Math.sqrt(sum / samples.length);
}

/**
 * When a recording stops by itself: the person spoke and then was quiet for `silenceMs`, nothing
 * was heard for `waitMs`, or `maxMs` passed. Pure, so the rule is tested without a mic.
 * @param {{elapsedMs: number, heard: boolean, quietMs: number}} s
 * @param {{maxMs: number, silenceMs: number, waitMs: number}} limits
 * @returns {''|'max'|'silence'|'nothing'}
 */
export function stopReason({ elapsedMs, heard, quietMs }, { maxMs, silenceMs, waitMs }) {
    if (elapsedMs >= maxMs) return 'max';
    if (heard && quietMs >= silenceMs) return 'silence';
    if (!heard && elapsedMs >= waitMs) return 'nothing';
    return '';
}
