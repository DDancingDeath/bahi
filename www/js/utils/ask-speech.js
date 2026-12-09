// @ts-check
/**
 * @fileoverview Ask's speaker (D-055, D-067): when an answer is said aloud. The summary itself is
 * Gemini's, checked like its points (utils/ask-ai.js groundSpoken); Gemini's voice says it. Pure.
 * - shouldSpeak: a question asked by mic is always answered aloud; a typed one only with the
 *   speaker switch on.
 * @module utils/ask-speech
 */

/** The speaker switch, per device ('1' on, '0' off; off until switched on). */
export const SPEAKER_KEY = 'happa.askSpeaker';

/**
 * Is the speaker switch on? Off when never set or unreadable.
 * @param {?{getItem: (k: string) => ?string}} storage
 * @returns {boolean}
 */
export function speakerOn(storage) {
    try { return storage?.getItem(SPEAKER_KEY) === '1'; } catch { return false; }
}

/**
 * Speak this answer by itself? Asked by mic: yes; typed (or a chip): when the switch is on.
 * @param {{byVoice?: boolean, speaker?: boolean}} p
 * @returns {boolean}
 */
export function shouldSpeak({ byVoice = false, speaker = false } = {}) {
    return !!byVoice || !!speaker;
}

/**
 * What is said for an answer: Gemini's checked summary, else (every sentence was dropped, or a card
 * was changed by hand) a line with no figures, so a wrong number is never said.
 * @param {?string} spoken groundSpoken()
 * @param {string} fallback the app's own line (no figures)
 * @returns {string}
 */
export function spokenText(spoken, fallback) {
    const s = String(spoken || '').trim();
    return s || String(fallback || '').trim();
}
