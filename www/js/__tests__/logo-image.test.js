/**
 * @fileoverview The printed-bill logo's image maths (utils/logo-image.js) and the receipt
 * layout helpers (utils/receipt-layout.js), D-122.
 */
import {
    blockDownscale, ditherFloydSteinberg, greyLevels, isPhotoLike, midToneShare, otsuThreshold, packBits,
    supersample, thresholdBits, trimBox, unpackBits
} from '../utils/logo-image.js';
import { ascent, descent, dottedRuleDots, titleUnderline, wrapWords } from '../utils/receipt-layout.js';

/** A grey picture from rows of characters: '#' black, '.' white, digits 0–9 a grey step each. */
const picture = (rows) => {
    const g = [];
    rows.forEach((r) => [...r].forEach((c) => g.push(c === '#' ? 0 : c === '.' ? 255 : Number(c) * 25)));
    return { grey: Float32Array.from(g), w: rows[0].length, h: rows.length };
};
const asRows = (bits, w) => Array.from({ length: bits.length / w }, (_, y) => [...bits.slice(y * w, (y + 1) * w)].map((b) => (b ? '#' : '.')).join(''));

describe('logo image maths', () => {
    test('grey levels: luminance of each RGBA pixel', () => {
        expect([...greyLevels([0, 0, 0, 255, 255, 255, 255, 255, 255, 0, 0, 255], 3)].map(Math.round)).toEqual([0, 255, 76]);
    });

    test('trim box: the near-white margins go (below 235 is ink); a blank picture has none', () => {
        const { grey, w, h } = picture([
            '......',
            '..#...',
            '...9..',
            '......'
        ]);
        // 9 × 25 = 225 < 235 counts as ink
        expect(trimBox(grey, w, h)).toEqual({ x: 2, y: 1, w: 2, h: 2 });
        grey[2 * w + 3] = 240;
        expect(trimBox(grey, w, h)).toEqual({ x: 2, y: 1, w: 1, h: 1 });
        grey[1 * w + 2] = 240;
        expect(trimBox(grey, w, h)).toBeNull();
    });

    test('Otsu splits ink from paper between the two groups; one level gives 128', () => {
        const flat = Float32Array.from([...Array(60).fill(30), ...Array(40).fill(220)]);
        const t = otsuThreshold(flat);
        expect(t).toBeGreaterThan(30);
        expect(t).toBeLessThanOrEqual(220);
        expect([...thresholdBits(flat, t)].filter(Boolean)).toHaveLength(60);
        expect(otsuThreshold(Float32Array.from(Array(10).fill(0)))).toBe(128);
        expect(otsuThreshold(Float32Array.from(Array(10).fill(255)))).toBe(128);
        // a light logo on white: Otsu keeps it, the old fixed 128 lost it
        const light = Float32Array.from([...Array(30).fill(170), ...Array(70).fill(250)]);
        expect([...thresholdBits(light, otsuThreshold(light))].filter(Boolean)).toHaveLength(30);
        expect([...thresholdBits(light, 128)].filter(Boolean)).toHaveLength(0);
    });

    test('flat or photo: a photo has more than 25% mid-tones outside its few main colours', () => {
        // a flat logo: paper, black and a red fill (grey ~76) are its colours, whatever their share
        const flat = Float32Array.from([...Array(40).fill(255), ...Array(30).fill(0), ...Array(30).fill(76)]);
        expect(midToneShare(flat)).toBe(0);
        expect(isPhotoLike(flat)).toBe(false);
        // a gradient spreads over many grey levels
        const photo = Float32Array.from({ length: 200 }, (_, i) => 30 + i);
        expect(midToneShare(photo)).toBeGreaterThan(0.25);
        expect(isPhotoLike(photo)).toBe(true);
    });

    test('Floyd–Steinberg keeps the average darkness of a grey and never changes its input', () => {
        const w = 40;
        const h = 40;
        const grey = new Float32Array(w * h).fill(128);
        const bits = ditherFloydSteinberg(grey, w, h);
        const share = bits.reduce((a, b) => a + b, 0) / (w * h);
        expect(share).toBeGreaterThan(0.45);
        expect(share).toBeLessThan(0.55);
        expect(grey[0]).toBe(128);
        expect([...ditherFloydSteinberg(Float32Array.from([0, 255, 0, 255]), 2, 2)]).toEqual([1, 0, 1, 0]);
    });

    test('block downscale: a block is black from 40% black, so a 1-dot line survives halving', () => {
        const { grey, w, h } = picture([
            '#.......',
            '#.......',
            '#...##..',
            '#...##..'
        ]);
        const bits = thresholdBits(grey, 128);
        // 2 × 2 blocks: the line covers half of each left block (≥ 40%), the square a whole one
        expect(asRows(blockDownscale(bits, w, h, 4, 2), 4)).toEqual(['#...', '#.#.']);
        // a block one quarter black (25% < 40%) stays white
        expect(asRows(blockDownscale(thresholdBits(picture(['#.', '..']).grey, 128), 2, 2, 1, 1), 1)).toEqual(['.']);
        // the same size copies; uneven blocks (3 → 2) still cover every dot
        expect([...blockDownscale(bits, w, h, w, h)]).toEqual([...bits]);
        expect(blockDownscale(new Uint8Array(9).fill(1), 3, 3, 2, 2)).toEqual(Uint8Array.from([1, 1, 1, 1]));
    });

    test('packs to printer rows (MSB left, padded to whole bytes) and back', () => {
        const bits = Uint8Array.from([1, 0, 0, 0, 0, 0, 0, 1, 1, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1]);
        const packed = packBits(bits, 10, 2);
        expect([...packed]).toEqual([0x81, 0x80, 0xFF, 0xC0]);
        expect([...unpackBits(String.fromCharCode(...packed), 10, 2)]).toEqual([...bits]);
    });

    test('a flat logo is thresholded up to 4× larger before the block downscale', () => {
        expect(supersample(1200, 1200, 120, 120)).toBe(4);
        expect(supersample(250, 120, 120, 120)).toBe(1);
        expect(supersample(300, 280, 120, 120)).toBe(2);
        expect(supersample(50, 20, 50, 20)).toBe(1);
    });
});

describe('receipt layout maths', () => {
    const measure = (s) => s.length * 10;

    test('words wrap to the width; a word wider than a line breaks by letter; empty text is one empty line', () => {
        expect(wrapWords('Sharma Traders and Sons', measure, 140)).toEqual(['Sharma Traders', 'and Sons']);
        expect(wrapWords('Supercalifragilistic', measure, 80)).toEqual(['Supercal', 'ifragili', 'stic']);
        expect(wrapWords('  ', measure, 80)).toEqual(['']);
        expect(wrapWords('Short', measure, 200)).toEqual(['Short']);
    });

    test('every wrapped line fits and the text is kept, so a long business name grows the header', () => {
        const name = 'Shri Ganesh Agro Traders and Commission Agents Krishi Upaj Mandi';
        const lines = wrapWords(name, measure, 376);
        expect(lines.length).toBe(2);
        lines.forEach((l) => expect(measure(l)).toBeLessThanOrEqual(376));
        expect(lines.join(' ')).toBe(name);
    });

    test('a dotted rule is 1 dot on, 3 off, inside its ends', () => {
        expect(dottedRuleDots(2, 18)).toEqual([2, 6, 10, 14]);
        expect(dottedRuleDots(2, 382)).toHaveLength(95);
        expect(dottedRuleDots(5, 5)).toEqual([]);
    });

    test('the title underline is centred, as wide as the word and just under its descenders', () => {
        const u = titleUnderline(100, 26, 90, 384);
        expect(u).toEqual({ x: 147, y: 100 + descent(26) + 1, w: 90, h: 2 });
        expect(u.x + u.w / 2).toBe(384 / 2);
        expect(descent(26)).toBe(6);
        expect(ascent(26)).toBe(20);
        // Hindi vowel signs rise higher: more room under a rule
        expect(ascent(26, true)).toBe(25);
    });
});
