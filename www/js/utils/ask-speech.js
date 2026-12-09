// @ts-check
/**
 * @fileoverview Ask by voice (D-055): what the speaker says after an answer and when it says it.
 * The mic fills the question (voice billing's recogniser, modules/voice-billing.js); the answer's
 * short summary is spoken on this device only (an on-device voice, never a network one). Pure: no
 * DOM, no storage of its own.
 * - spokenSummary: the first 1-2 sentences of what the answer shows (its headline line or first AI
 *   point), with contact info removed and no tables, lists of figures or markdown.
 * - shouldSpeak: a question asked by mic is always answered aloud; a typed one only with the
 *   speaker switch on.
 * @module utils/ask-speech
 */

import { scrubText, hasContact } from './contact-scrub.js';

/** The speaker switch, per device ('1' on, '0' off; off until switched on). */
export const SPEAKER_KEY = 'happa.askSpeaker';
export const SPOKEN_SENTENCES = 2;
export const SPOKEN_MAX_CHARS = 240;
/** A line with more figures than this is a table row or a list of numbers: not read out. */
const FIGURES_MAX = 4;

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

/** @param {string} s */
const figures = (s) => (s.match(/\d[\d,.]*/g) || []).length;

/**
 * One line as plain speech: contact info, markdown, bullets, links and symbols a voice would
 * spell out removed; '' when nothing worth saying is left.
 * @param {*} line
 * @returns {string}
 */
export function plainLine(line) {
    let s = scrubText(String(line ?? ''));
    s = s.replace(/https?:\/\/\S+|www\.\S+/gi, ' ')
        .replace(/[*_#`~|>[\]{}]+/g, ' ')
        .replace(/^\s*(?:[-•·]|\d+[.)])\s+/, '')
        .replace(/[\u2190-\u21FF\u2300-\u23FF\u2460-\u27BF\u2B00-\u2BFF\u{1F000}-\u{1FAFF}]|\uFE0F/gu, ' ')
        .replace(/\s{2,}/g, ' ')
        .trim();
    if (!/[\p{L}]/u.test(s) || hasContact(s)) return '';
    return s;
}

/**
 * Sentences of a line: . ! ? or the Hindi danda followed by a space end one (a decimal point does not).
 * @param {string} s
 * @returns {string[]}
 */
function sentences(s) {
    return s.split(/(?<=[.!?।])\s+/).map(p => p.trim()).filter(Boolean);
}

/**
 * The short spoken summary of an answer: the first sentences (at most 2) of the lines it shows,
 * in order, skipping rows full of figures (unless there is nothing else), cut at a word near
 * SPOKEN_MAX_CHARS. '' when there is nothing to say.
 * @param {string[]} lines the answer's lines as shown (AI points, or the app's own lines), in order
 * @param {{sentences?: number, maxChars?: number}} [opts]
 * @returns {string}
 */
export function spokenSummary(lines, { sentences: maxSentences = SPOKEN_SENTENCES, maxChars = SPOKEN_MAX_CHARS } = {}) {
    const clean = (lines || []).map(plainLine).filter(Boolean);
    const prose = clean.filter(l => figures(l) <= FIGURES_MAX);
    const pool = prose.length ? prose : clean.slice(0, 1);
    /** @type {string[]} */
    const said = [];
    for (const line of pool) {
        for (const s of sentences(line)) {
            if (said.length >= maxSentences) break;
            said.push(/[.!?।]$/.test(s) ? s : `${s}.`);
        }
        if (said.length >= maxSentences) break;
    }
    let text = said.join(' ');
    if (text.length > maxChars) {
        const cut = text.slice(0, maxChars);
        const space = cut.lastIndexOf(' ');
        text = `${(space > maxChars / 2 ? cut.slice(0, space) : cut).replace(/[\s,;:-]+$/, '')}…`;
    }
    return text;
}

/**
 * The voice language for a text: Hindi when it has Devanagari, else Indian English (Hinglish too).
 * @param {string} text
 * @returns {'hi-IN'|'en-IN'}
 */
export function speechLang(text) {
    return /[\u0900-\u097F]/.test(String(text || '')) ? 'hi-IN' : 'en-IN';
}

/**
 * What the recogniser heard as one question: its best guess, trimmed; '' when nothing.
 * @param {*} heard the engine's alternatives
 * @returns {string}
 */
export function heardQuestion(heard) {
    const list = Array.isArray(heard) ? heard : [];
    return String(list.find(h => String(h || '').trim()) || '').replace(/\s+/g, ' ').trim();
}
