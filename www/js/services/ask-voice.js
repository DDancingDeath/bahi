/**
 * @fileoverview Ask's speaker (D-067): plays Gemini's spoken summary (WAV) with an Audio element, one
 * at a time, and keeps the sound of each answer so Listen replays it without another call. Stop
 * pauses it; a sound that ends after it was stopped changes nothing.
 * The mic: record() takes one short spoken question as a 16 kHz WAV in memory (Web Audio, so the same
 * format on every phone and in the Android app), stopping by itself after a pause, when nothing is
 * heard, or at 15 s. The clip is only handed to the transcription call and never stored.
 * @module services/ask-voice
 */

import { downsample, encodeWav, rms, stopReason, toBase64 } from '../utils/wav.js';
import { retryPlainAudio } from '../utils/ask-mic.js';

/** @type {?HTMLAudioElement} */
let playing = null;
let token = 0;

/**
 * The WAV as a local object URL (revoke() it when the answer goes).
 * @param {{mimeType?: string, data: string}} wav data: base64
 * @returns {string}
 */
export function soundUrl(wav) {
    const s = atob(String(wav?.data || ''));
    const bytes = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
    return URL.createObjectURL(new Blob([bytes], { type: wav?.mimeType || 'audio/wav' }));
}

/** @param {?string} url */
export function revoke(url) {
    if (!url) return;
    try { URL.revokeObjectURL(url); } catch { /* gone */ }
}

/**
 * Plays a sound, stopping any other. onEnd runs once when it ends, fails or is stopped.
 * @param {string} url
 * @param {() => void} onEnd
 * @returns {Promise<void>} rejects when the phone refused to play it
 */
export function play(url, onEnd) {
    stop();
    const mine = ++token;
    const audio = new Audio(url);
    playing = audio;
    let ended = false;
    const end = () => {
        if (ended) return;
        ended = true;
        if (token === mine) playing = null;
        try { onEnd(); } catch { /* display only */ }
    };
    audio.onended = end;
    audio.onerror = end;
    /** @type {*} */ (audio).__end = end;
    return Promise.resolve(audio.play()).catch((e) => { end(); throw e; });
}

/** Stops the sound playing (its onEnd runs). */
export function stop() {
    const a = playing;
    playing = null;
    token++;
    if (!a) return;
    try { a.pause(); } catch { /* not playing */ }
    /** @type {*} */ (a).__end?.();
}

/** The longest question clip; a pause this long after speaking ends it; with nothing heard it ends here. */
export const MIC_LIMITS = Object.freeze({ maxMs: 15000, silenceMs: 1600, waitMs: 6000 });
/** Louder than this counts as speech. */
const SPEECH_LEVEL = 0.02;

/** Can this phone record a question (a mic API and Web Audio)? */
export function micSupported() {
    if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
    const Ctx = window.AudioContext || /** @type {*} */ (window).webkitAudioContext;
    return !!(navigator.mediaDevices?.getUserMedia && Ctx);
}

/**
 * Records one spoken question. `stop()` ends it early (the clip so far is kept); aborting `signal`
 * drops it (also while the phone is still asking for the mic permission: the mic is then let go at once).
 * `done` resolves {mimeType: 'audio/wav', data: base64} or null (nothing heard, or dropped), and
 * rejects when the mic can't be used (e.name NotAllowedError when the person said no).
 * @param {{signal?: AbortSignal, onListening?: () => void, limits?: typeof MIC_LIMITS}} [p]
 * @returns {{stop: () => void, done: Promise<?{mimeType: string, data: string}>}}
 */
export function record({ signal, onListening, limits = MIC_LIMITS } = {}) {
    const Ctx = window.AudioContext || /** @type {*} */ (window).webkitAudioContext;
    // Made in the tap itself: some phones only let a sound context start from a tap
    const ctx = new Ctx();
    /** @type {Float32Array[]} */
    let chunks = [];
    /** @type {?MediaStream} */
    let stream = null;
    let finish = (/** @type {boolean} */ keep) => { void keep; };
    let stopped = false;
    const done = new Promise((resolve, reject) => {
        let settled = false;
        let source = null;
        let node = null;
        const release = () => {
            try { node?.disconnect(); source?.disconnect(); } catch { /* gone */ }
            stream?.getTracks().forEach(tr => { try { tr.stop(); } catch { /* gone */ } });
            stream = null;
            Promise.resolve(ctx.close?.()).catch(() => {});
        };
        finish = (keep) => {
            if (settled) return;
            settled = true;
            release();
            const heard = chunks;
            chunks = [];
            if (!keep || !heard.length) return resolve(null);
            const total = heard.reduce((n, c) => n + c.length, 0);
            const all = new Float32Array(total);
            let at = 0;
            heard.forEach((c) => { all.set(c, at); at += c.length; });
            resolve({ mimeType: 'audio/wav', data: toBase64(encodeWav(downsample(all, ctx.sampleRate))) });
        };
        signal?.addEventListener?.('abort', () => finish(false), { once: true });
        if (signal?.aborted) finish(false);
        const md = navigator.mediaDevices;
        // The plainest request again when the phone refuses the extra settings
        md.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } })
            .catch(err => (retryPlainAudio(err) && !settled ? md.getUserMedia({ audio: true }) : Promise.reject(err)))
            .then((s) => {
            stream = s;
            // Dropped or stopped while the phone asked for permission: let the mic go at once
            if (settled || signal?.aborted || stopped) {
                if (settled) release(); else finish(false);
                return;
            }
            Promise.resolve(ctx.resume?.()).catch(() => {});
            source = ctx.createMediaStreamSource(s);
            node = ctx.createScriptProcessor(4096, 1, 1);
            const started = Date.now();
            let heardSpeech = false;
            let quietSince = started;
            node.onaudioprocess = (e) => {
                if (settled) return;
                const data = new Float32Array(e.inputBuffer.getChannelData(0));
                chunks.push(data);
                const now = Date.now();
                if (rms(data) > SPEECH_LEVEL) { heardSpeech = true; quietSince = now; }
                const why = stopReason({ elapsedMs: now - started, heard: heardSpeech, quietMs: now - quietSince }, limits);
                if (why) finish(why !== 'nothing');
            };
            source.connect(node);
            node.connect(ctx.destination);
            try { onListening?.(); } catch { /* display only */ }
        }).catch((err) => {
            if (settled) return;
            settled = true;
            release();
            reject(err);
        });
    });
    return {
        stop() {
            stopped = true;
            finish(true);
        },
        done
    };
}
