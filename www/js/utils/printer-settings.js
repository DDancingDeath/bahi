// @ts-check
// Printer settings on this phone (#130, #107): saved printers, which one is in
// use and each printer's paper width. What the
// printed bill shows is shared by every phone (settings/app.receipt); the older
// per-phone choices are only used until a shared one exists. Pure: the caller
// stores the returned object.

/**
 * @typedef {{deviceId: string, deviceName: ?string, widthMm: number}} SavedPrinter
 * @typedef {{footer: string, qr: boolean, lang: string, density: string}} ReceiptOptions
 * @typedef {{enabled: boolean, deviceId: ?string, deviceName: ?string, printers: SavedPrinter[], receipt: ReceiptOptions, appLogo: boolean}} PrinterSettings
 */

/** Printable dots per line at 203 dpi. */
export const PAPER_DOTS = Object.freeze({ 58: 384, 80: 576 });

/** The WhatsApp bill picture: the 58 mm layout drawn at 2× (768 px), with a white margin. */
export const SHARE_SCALE = 2;
export const SHARE_DOTS = PAPER_DOTS[58] * SHARE_SCALE;
export const SHARE_MARGIN = 16 * SHARE_SCALE;

/**
 * Size of the share picture around a drawn slip.
 * @param {number} width
 * @param {number} height
 * @returns {{width: number, height: number}}
 */
export function sharePictureSize(width, height) {
    return { width: width + SHARE_MARGIN * 2, height: height + SHARE_MARGIN * 2 };
}
export const PAPER_WIDTHS = Object.freeze([58, 80]);
export const MAX_SAVED_PRINTERS = 5;

const widthOf = (/** @type {*} */ mm) => (Number(mm) === 80 ? 80 : 58);

/**
 * Dots per line for a paper width in mm (58 mm when unknown).
 * @param {*} widthMm
 * @returns {number}
 */
export function paperDots(widthMm) {
    return PAPER_DOTS[widthOf(widthMm)];
}

/**
 * Reads any stored shape (old: one deviceId/deviceName) into
 * { enabled, deviceId, deviceName, printers: [{ deviceId, deviceName, widthMm }] }.
 * @param {*} raw
 * @returns {PrinterSettings}
 */
export function normalizePrinterSettings(raw) {
    const s = raw && typeof raw === 'object' ? raw : {};
    /** @type {SavedPrinter[]} */
    const printers = [];
    const add = (/** @type {?Rec} */ p) => {
        if (!p || !p.deviceId || printers.some(x => x.deviceId === String(p.deviceId))) return;
        printers.push({ deviceId: String(p.deviceId), deviceName: p.deviceName ? String(p.deviceName) : null, widthMm: widthOf(p.widthMm) });
    };
    if (Array.isArray(s.printers)) s.printers.forEach(add);
    if (s.deviceId) add({ deviceId: s.deviceId, deviceName: s.deviceName, widthMm: s.widthMm });
    const deviceId = s.deviceId ? String(s.deviceId) : null;
    const current = printers.find(p => p.deviceId === deviceId);
    return {
        // D-088: on unless switched off on this phone; Bluetooth is asked only when scanning or printing
        enabled: typeof s.enabled === 'boolean' ? s.enabled : true,
        deviceId,
        deviceName: current ? current.deviceName : null,
        printers: printers.slice(0, MAX_SAVED_PRINTERS),
        receipt: normalizeReceiptOptions(s.receipt),
        // D-124: print the app's logo when the shop has none; on unless switched off on this phone
        appLogo: typeof s.appLogo === 'boolean' ? s.appLogo : true
    };
}

/**
 * Raster threshold per print density: a higher threshold prints more grey edges black.
 * @type {Readonly<Object<string, number>>}
 */
export const DENSITY_THRESHOLDS = Object.freeze({ light: 96, normal: 128, dark: 176 });
/** Receipt languages (D-064): Mixed (English header, Hindi items and totals, the default), English, Hindi. */
export const RECEIPT_LANGS = Object.freeze(['mixed', 'en', 'hi']);
export const MAX_FOOTER_CHARS = 80;

/**
 * Receipt options (#107): { footer, qr, lang: 'mixed'|'en'|'hi', density: 'light'|'normal'|'dark' }.
 * An unset language, or the old 'app' ("same as the app", before D-064), is Mixed.
 * @param {*} raw
 * @returns {ReceiptOptions}
 */
export function normalizeReceiptOptions(raw) {
    const r = raw && typeof raw === 'object' ? raw : {};
    return {
        footer: String(r.footer || '').replace(/\s+/g, ' ').trim().slice(0, MAX_FOOTER_CHARS),
        qr: !!r.qr,
        lang: RECEIPT_LANGS.includes(r.lang) ? r.lang : 'mixed',
        density: r.density in DENSITY_THRESHOLDS ? r.density : 'normal'
    };
}

/**
 * @param {*} settings
 * @param {Rec} patch
 * @returns {PrinterSettings}
 */
export function setReceiptOptions(settings, patch) {
    const s = normalizePrinterSettings(settings);
    return { ...s, receipt: normalizeReceiptOptions({ ...s.receipt, ...patch }) };
}

/** Receipt options from a receipt ({ lang, density, … }) or printer settings ({ receipt }). */
const receiptOf = (/** @type {*} */ r) => normalizeReceiptOptions(r?.receipt || r);

/**
 * Language to print in.
 * @param {*} receipt
 * @returns {'mixed'|'en'|'hi'}
 */
export function receiptLang(receipt) {
    return /** @type {'mixed'|'en'|'hi'} */ (receiptOf(receipt).lang);
}

/**
 * Text language for one part of the slip: on a Mixed receipt the header (title, bill, date, party, note)
 * is English and the body (item table, item names, totals) Hindi, like the old app's slip (D-064).
 * @param {string|undefined} lang receiptLang()
 * @param {'head'|'body'} part
 * @returns {'en'|'hi'|undefined} undefined = the app language
 */
export function receiptTextLang(lang, part) {
    if (lang === 'mixed') return part === 'head' ? 'en' : 'hi';
    return lang === 'en' || lang === 'hi' ? lang : undefined;
}

/**
 * @param {*} receipt
 * @returns {number}
 */
export function rasterThreshold(receipt) {
    return DENSITY_THRESHOLDS[receiptOf(receipt).density];
}

/** Logo size on the slip: at most 384 × 120 dots, aspect kept, never enlarged. */
export const LOGO_MAX = Object.freeze({ width: 384, height: 120 });
/** Longest logo `bits` (base64 of 384 × 120 1-bit dots, 5,760 bytes); firestore.rules allow no more. */
export const LOGO_BITS_MAX = 7680;
/**
 * Largest size the logo prints at on the slip's 58 mm layout (D-122/D-124 amended 24 Dec): at most 72 dots
 * tall (about 9 mm) and 240 wide, aspect kept, never enlarged; 80 mm paper and the shared picture scale it
 * with the slip. The stored logo keeps LOGO_MAX. Change it here.
 */
export const LOGO_PRINT_MAX_H = 72;
export const LOGO_PRINT_MAX = Object.freeze({ width: 240, height: LOGO_PRINT_MAX_H });

/**
 * A size fitted into `max` (LOGO_MAX unless given), aspect kept, never enlarged.
 * @param {*} width
 * @param {*} height
 * @param {{width: number, height: number}} [max=LOGO_MAX]
 * @returns {{width: number, height: number}}
 */
export function logoSize(width, height, max = LOGO_MAX) {
    const w = Math.max(1, Number(width) || 1);
    const h = Math.max(1, Number(height) || 1);
    const k = Math.min(1, max.width / w, max.height / h);
    return { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(h * k)) };
}

/**
 * A receipt logo { width, height, bits } (1-bit rows, base64) of the right size, or null.
 * @param {*} raw
 * @returns {?{width: number, height: number, bits: string}}
 */
export function normalizeLogo(raw) {
    try {
        const ok = raw && Number.isInteger(raw.width) && Number.isInteger(raw.height)
            && raw.width > 0 && raw.height > 0 && raw.width <= LOGO_MAX.width && raw.height <= LOGO_MAX.height
            && typeof raw.bits === 'string' && raw.bits.length <= LOGO_BITS_MAX
            && atob(raw.bits).length === ((raw.width + 7) >> 3) * raw.height;
        return ok ? { width: raw.width, height: raw.height, bits: raw.bits } : null;
    } catch {
        return null;
    }
}

/**
 * The shop's receipt, shared by every phone (settings/app.receipt, #107):
 * { footer, qr, lang, density, logo }, or null when none has been saved yet.
 * @param {*} raw
 * @returns {?(ReceiptOptions & {logo: ?{width: number, height: number, bits: string}})}
 */
export function normalizeSharedReceipt(raw) {
    if (!raw || typeof raw !== 'object') return null;
    return { ...normalizeReceiptOptions(raw), logo: normalizeLogo(raw.logo) };
}

/**
 * What bills print with: the shared receipt, or this phone's own older choices until one is shared.
 * @param {*} printerSettings
 * @param {*} shared
 * @param {*} localLogo
 * @returns {ReceiptOptions & {logo: ?{width: number, height: number, bits: string}}}
 */
export function effectiveReceipt(printerSettings, shared, localLogo) {
    return normalizeSharedReceipt(shared)
        || { ...normalizePrinterSettings(printerSettings).receipt, logo: normalizeLogo(localLogo) };
}

/**
 * This phone has receipt choices of its own (not the defaults, or a logo) that could be shared.
 * @param {*} printerSettings
 * @param {*} localLogo
 * @returns {boolean}
 */
export function hasOwnReceipt(printerSettings, localLogo) {
    const own = normalizePrinterSettings(printerSettings).receipt;
    const plain = normalizeReceiptOptions({});
    return !!normalizeLogo(localLogo) || /** @type {Array<keyof ReceiptOptions>} */ (Object.keys(plain)).some(k => own[k] !== plain[k]);
}

/**
 * The printer in use, or null.
 * @param {*} settings
 * @returns {?SavedPrinter}
 */
export function currentPrinter(settings) {
    const s = normalizePrinterSettings(settings);
    return s.printers.find(p => p.deviceId === s.deviceId) || null;
}

/**
 * Saves (or renames) a printer and puts it in use; the oldest drops off past the limit.
 * @param {*} settings
 * @param {{deviceId: *, deviceName?: ?string}} printer
 * @returns {PrinterSettings}
 */
export function usePrinter(settings, { deviceId, deviceName = null }) {
    const s = normalizePrinterSettings(settings);
    if (!deviceId) return s;
    const id = String(deviceId);
    const old = s.printers.find(p => p.deviceId === id);
    const entry = { deviceId: id, deviceName: deviceName ? String(deviceName) : (old?.deviceName || null), widthMm: old ? old.widthMm : 58 };
    const printers = [entry, ...s.printers.filter(p => p.deviceId !== id)].slice(0, MAX_SAVED_PRINTERS);
    return { ...s, deviceId: id, deviceName: entry.deviceName, printers };
}

/**
 * Forgets a printer; when it was in use, no printer is in use.
 * @param {*} settings
 * @param {*} deviceId
 * @returns {PrinterSettings}
 */
export function forgetPrinter(settings, deviceId) {
    const s = normalizePrinterSettings(settings);
    const printers = s.printers.filter(p => p.deviceId !== String(deviceId));
    if (s.deviceId !== String(deviceId)) return { ...s, printers };
    return { ...s, printers, deviceId: null, deviceName: null };
}

/**
 * @param {*} settings
 * @param {*} deviceId
 * @param {*} widthMm
 * @returns {PrinterSettings}
 */
export function setPaperWidth(settings, deviceId, widthMm) {
    const s = normalizePrinterSettings(settings);
    return { ...s, printers: s.printers.map(p => (p.deviceId === String(deviceId) ? { ...p, widthMm: widthOf(widthMm) } : p)) };
}
