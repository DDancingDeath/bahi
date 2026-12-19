// @ts-check
/**
 * @fileoverview Pure image maths for the printed-bill logo: grey levels, the trim box,
 * Otsu's threshold, Floyd–Steinberg dithering, a 1-bit block downscale and packing into
 * printer rows. No canvas here: printer.js `makeLogo()` reads the pixels and calls these.
 * @module utils/logo-image
 */

/** A pixel at or above this grey level is paper (the trim box keeps only darker ones). */
export const INK_BELOW = 235;
/** Grey levels counted as mid-tone when telling a flat logo from a photo. */
const MID_LOW = 40;
const MID_HIGH = 216;
/** A picture with more mid-tone pixels than this share is dithered, else thresholded. */
export const PHOTO_MID_SHARE = 0.25;
/** A block of a 1-bit picture made smaller prints black when at least this share of it is black. */
export const BLOCK_BLACK_SHARE = 0.4;

/**
 * Grey level (0 black … 255 white) of each pixel of RGBA data (alpha ignored: the picture
 * is drawn on white first, so a transparent part is already paper).
 * @param {ArrayLike<number>} rgba
 * @param {number} count pixels
 * @returns {Float32Array}
 */
export function greyLevels(rgba, count) {
    const out = new Float32Array(count);
    for (let i = 0; i < count; i++) {
        const p = i * 4;
        out[i] = 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2];
    }
    return out;
}

/**
 * The smallest box holding every ink pixel (grey < INK_BELOW), or null when the picture is blank.
 * @param {ArrayLike<number>} grey
 * @param {number} width
 * @param {number} height
 * @returns {?{x: number, y: number, w: number, h: number}}
 */
export function trimBox(grey, width, height) {
    let x0 = width;
    let y0 = height;
    let x1 = -1;
    let y1 = -1;
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            if (grey[y * width + x] < INK_BELOW) {
                if (x < x0) x0 = x;
                if (x > x1) x1 = x;
                if (y < y0) y0 = y;
                y1 = y;
            }
        }
    }
    return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/** Grey levels per histogram bin when finding a flat logo's few colours. */
const BIN = 8;
/** A flat logo's colours: at most this many bins hold most of it (paper, ink, a fill or two). */
const FLAT_COLOURS = 4;

/**
 * Share of pixels in the mid-tones (40–215) that are not one of the picture's few main
 * colours: a flat logo has few (a red or blue fill is one of its colours, edges are few), a photo many.
 * @param {ArrayLike<number>} grey
 * @returns {number} 0…1
 */
export function midToneShare(grey) {
    if (!grey.length) return 0;
    const bins = new Array(Math.ceil(256 / BIN)).fill(0);
    for (let i = 0; i < grey.length; i++) bins[Math.max(0, Math.min(255, Math.round(grey[i]))) >> 3]++;
    const main = new Set(bins.map((n, b) => [n, b]).sort((a, b) => b[0] - a[0]).slice(0, FLAT_COLOURS).filter(([n]) => n > 0).map(([, b]) => b));
    let mid = 0;
    for (let i = 0; i < grey.length; i++) {
        const v = Math.max(0, Math.min(255, Math.round(grey[i])));
        if (v >= MID_LOW && v < MID_HIGH && !main.has(v >> 3)) mid++;
    }
    return mid / grey.length;
}

/**
 * True when the picture should be dithered (a photo) rather than thresholded (a flat logo).
 * @param {ArrayLike<number>} grey
 * @returns {boolean}
 */
export function isPhotoLike(grey) {
    return midToneShare(grey) > PHOTO_MID_SHARE;
}

/**
 * Otsu's threshold: the grey level that best splits the picture into ink and paper.
 * A pixel is black when its grey is below the result. 128 for a picture of one level.
 * @param {ArrayLike<number>} grey
 * @returns {number} 1…255
 */
export function otsuThreshold(grey) {
    const hist = new Array(256).fill(0);
    for (let i = 0; i < grey.length; i++) hist[Math.max(0, Math.min(255, Math.round(grey[i])))]++;
    const total = grey.length;
    let sum = 0;
    for (let v = 0; v < 256; v++) sum += v * hist[v];
    let sumB = 0;
    let wB = 0;
    let best = -1;
    let level = -1;
    for (let v = 0; v < 255; v++) {
        wB += hist[v];
        if (!wB) continue;
        const wF = total - wB;
        if (!wF) break;
        sumB += v * hist[v];
        const between = wB * wF * (sumB / wB - (sum - sumB) / wF) ** 2;
        if (between > best) {
            best = between;
            level = v;
        }
    }
    // black = grey below the result, so the split level v itself is black
    return level < 0 ? 128 : level + 1;
}

/**
 * 1-bit picture (1 = black) of the pixels darker than `threshold`.
 * @param {ArrayLike<number>} grey
 * @param {number} threshold
 * @returns {Uint8Array}
 */
export function thresholdBits(grey, threshold) {
    const out = new Uint8Array(grey.length);
    for (let i = 0; i < grey.length; i++) out[i] = grey[i] < threshold ? 1 : 0;
    return out;
}

/**
 * Floyd–Steinberg dithering to a 1-bit picture (1 = black); the input is not changed.
 * @param {ArrayLike<number>} grey
 * @param {number} width
 * @param {number} height
 * @returns {Uint8Array}
 */
export function ditherFloydSteinberg(grey, width, height) {
    const g = Float32Array.from(grey);
    const out = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const i = y * width + x;
            const black = g[i] < 128;
            out[i] = black ? 1 : 0;
            const e = g[i] - (black ? 0 : 255);
            if (x + 1 < width) g[i + 1] += e * 7 / 16;
            if (y + 1 < height) {
                if (x > 0) g[i + width - 1] += e * 3 / 16;
                g[i + width] += e * 5 / 16;
                if (x + 1 < width) g[i + width + 1] += e / 16;
            }
        }
    }
    return out;
}

/**
 * A 1-bit picture made smaller: each target dot covers a block of source dots and is black
 * when at least `share` of that block is black, so thin lines survive (a plain resample
 * drops them). A target as big or bigger samples the nearest dot.
 * @param {ArrayLike<number>} bits 1 = black, row-major
 * @param {number} width
 * @param {number} height
 * @param {number} toWidth
 * @param {number} toHeight
 * @param {number} [share=BLOCK_BLACK_SHARE]
 * @returns {Uint8Array}
 */
export function blockDownscale(bits, width, height, toWidth, toHeight, share = BLOCK_BLACK_SHARE) {
    const out = new Uint8Array(toWidth * toHeight);
    for (let ty = 0; ty < toHeight; ty++) {
        const y0 = Math.floor(ty * height / toHeight);
        const y1 = Math.max(y0 + 1, Math.floor((ty + 1) * height / toHeight));
        for (let tx = 0; tx < toWidth; tx++) {
            const x0 = Math.floor(tx * width / toWidth);
            const x1 = Math.max(x0 + 1, Math.floor((tx + 1) * width / toWidth));
            let black = 0;
            for (let y = y0; y < y1; y++) {
                for (let x = x0; x < x1; x++) black += bits[y * width + x] ? 1 : 0;
            }
            out[ty * toWidth + tx] = black >= share * (y1 - y0) * (x1 - x0) ? 1 : 0;
        }
    }
    return out;
}

/**
 * Packs a 1-bit picture into printer rows (MSB = leftmost dot, 1 = black), the layout of
 * packMonochromeRaster and of a stored logo's `bits`.
 * @param {ArrayLike<number>} bits
 * @param {number} width
 * @param {number} height
 * @returns {Uint8Array} ceil(width / 8) * height bytes
 */
export function packBits(bits, width, height) {
    const bytesPerLine = (width + 7) >> 3;
    const out = new Uint8Array(bytesPerLine * height);
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            if (bits[y * width + x]) out[y * bytesPerLine + (x >> 3)] |= 0x80 >> (x & 7);
        }
    }
    return out;
}

/**
 * Unpacks printer rows (a stored logo's bits, already decoded from base64) to one value per dot.
 * @param {string} bin binary string, one char per byte
 * @param {number} width
 * @param {number} height
 * @returns {Uint8Array} 1 = black
 */
export function unpackBits(bin, width, height) {
    const bytesPerLine = (width + 7) >> 3;
    const out = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            out[y * width + x] = (bin.charCodeAt(y * bytesPerLine + (x >> 3)) & (0x80 >> (x & 7))) ? 1 : 0;
        }
    }
    return out;
}

/**
 * How much bigger than the logo to threshold a flat picture before the block downscale
 * (1–4; 1 when the picture is not bigger than the logo).
 * @param {number} srcW
 * @param {number} srcH
 * @param {number} toW
 * @param {number} toH
 * @returns {number}
 */
export function supersample(srcW, srcH, toW, toH) {
    return Math.max(1, Math.min(4, Math.floor(Math.min(srcW / toW, srcH / toH))));
}
