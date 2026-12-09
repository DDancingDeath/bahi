/**
 * @fileoverview Speaking on this device (#81, D-055): the browser's speechSynthesis, only through a
 * voice installed on this device (`localService`). A network voice (Chrome's "Google …" voices)
 * would send the text to a server, so it is never used. Voice billing's readback and Ask's spoken
 * summary share it. The Android WebView often has no speechSynthesis or no voices: then nothing is
 * spoken and the controls stay hidden.
 * @module ui/local-voice
 */

/**
 * An on-device voice for the language (exact tag first, then the same language), or null.
 * @param {string} lang 'hi-IN' or 'en-IN'
 * @param {any} [win]
 * @returns {?SpeechSynthesisVoice}
 */
export function localVoice(lang, win = window) {
    try {
        const synth = win.speechSynthesis;
        if (typeof synth?.speak !== 'function' || typeof win.SpeechSynthesisUtterance !== 'function') return null;
        const want = String(lang || '').toLowerCase();
        const tag = (v) => String(v.lang || '').replace('_', '-').toLowerCase();
        const voices = (synth.getVoices?.() || []).filter(v => v && v.localService === true);
        return voices.find(v => tag(v) === want) || voices.find(v => tag(v).split('-')[0] === want.split('-')[0]) || null;
    } catch {
        return null;
    }
}

/**
 * Says the text with an on-device voice, stopping anything being said. onEnd runs once when it
 * ends, fails or is stopped.
 * @param {string} text
 * @param {string} lang
 * @param {{win?: any, onEnd?: () => void}} [opts]
 * @returns {boolean} true when it was handed to a voice
 */
export function speakText(text, lang, { win = window, onEnd } = {}) {
    if (!text) return false;
    const voice = localVoice(lang, win);
    if (!voice) return false;
    try {
        const synth = win.speechSynthesis;
        synth.cancel();
        const u = new win.SpeechSynthesisUtterance(text);
        u.lang = lang;
        u.voice = voice;
        let ended = false;
        const end = () => {
            if (ended) return;
            ended = true;
            try { onEnd?.(); } catch { /* display only */ }
        };
        u.onend = end;
        u.onerror = end;
        synth.speak(u);
        return true;
    } catch {
        return false;
    }
}

/** Stops whatever is being said. */
export function stopSpeech(win = window) {
    try { win.speechSynthesis?.cancel?.(); } catch { /* nothing to stop */ }
}

/**
 * Runs fn once when the browser's voice list changes (Chrome fills it after the first ask).
 * @param {() => void} fn
 * @param {any} [win]
 */
export function onVoicesChanged(fn, win = window) {
    try {
        const synth = win.speechSynthesis;
        synth?.getVoices?.();
        synth?.addEventListener?.('voiceschanged', fn, { once: true });
    } catch { /* no speech synthesis */ }
}
