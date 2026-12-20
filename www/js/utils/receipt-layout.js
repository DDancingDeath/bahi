// @ts-check
/**
 * @fileoverview Pure layout maths for the printed bill (receipt-drawing.js): text heights
 * around a baseline, word wrapping and where the section dividers and the title's underline go (D-122).
 * @module utils/receipt-layout
 */

/**
 * Dots from a text baseline up to the top of its tallest letters: Arial capitals, or with `tall`
 * the Hindi vowel signs above the top line.
 * @param {number} size font size
 * @param {boolean} [tall=false]
 * @returns {number}
 */
export function ascent(size, tall = false) {
    return Math.ceil(size * (tall ? 0.95 : 0.75));
}

/**
 * Dots from a text baseline down to the bottom of its descenders (p, y, Devanagari's ु).
 * @param {number} size font size
 * @returns {number}
 */
export function descent(size) {
    return Math.ceil(size * 0.22);
}

/** Clear rows between a divider and the text above or below it. */
export const DIVIDER_GAP = 7;

/**
 * The left edges of a dotted rule's dots from `from` up to (not including) `to`: 1 dot on, 3 off.
 * @param {number} from
 * @param {number} to
 * @returns {number[]}
 */
export function dottedRuleDots(from, to) {
    const dots = [];
    for (let x = from; x < to; x += 4) dots.push(x);
    return dots;
}

/**
 * Where the underline of a centred title goes: just under its descenders, as wide as the word.
 * @param {number} baseline
 * @param {number} size font size
 * @param {number} textWidth
 * @param {number} slipWidth
 * @param {number} [thickness=2]
 * @returns {{x: number, y: number, w: number, h: number}}
 */
export function titleUnderline(baseline, size, textWidth, slipWidth, thickness = 2) {
    const w = Math.round(textWidth);
    return { x: Math.round((slipWidth - w) / 2), y: baseline + descent(size) + 1, w, h: thickness };
}

/**
 * Splits text into lines no wider than `maxWidth` (by word; a word wider than a line breaks by letter).
 * @param {string} text
 * @param {(s: string) => number} measure width of a string
 * @param {number} maxWidth
 * @returns {string[]} at least one line ('' for empty text)
 */
export function wrapWords(text, measure, maxWidth) {
    const fits = (/** @type {string} */ s) => measure(s) <= maxWidth;
    const lines = [];
    let line = '';
    for (const word of String(text).split(/\s+/).filter(Boolean)) {
        const next = line ? `${line} ${word}` : word;
        if (fits(next)) {
            line = next;
            continue;
        }
        if (line) lines.push(line);
        line = word;
        if (!fits(line)) {
            const chars = typeof Intl.Segmenter === 'function'
                ? [...new Intl.Segmenter().segment(line)].map((s) => s.segment) : Array.from(line);
            line = '';
            for (const ch of chars) {
                if (line && !fits(line + ch)) {
                    lines.push(line);
                    line = ch;
                } else {
                    line += ch;
                }
            }
        }
    }
    lines.push(line);
    return lines;
}
