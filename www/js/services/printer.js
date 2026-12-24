// -------------------- BLUETOOTH PRINTER MANAGER --------------------

import { AppState } from '../utils/state.js';
import { UIManager, buildSheet, openSheet, closeSheet } from '../ui/ui-manager.js';
import { icon } from '../ui/icons.js';
import { disclosureHtml } from '../ui/disclosure.js';
import { getAndroidMajorVersion, Helpers } from '../utils/helpers.js';
import { t, loadAllCatalogues } from '../i18n/index.js';
import { friendlyError } from '../utils/friendly-error.js';
import { PrinterLink } from './printer-link.js';
import { PrinterTelemetry } from './printer-telemetry.js';
import { track } from './usage.js';
import { tip } from '../tip/index.js';
import { printProps } from '../tip/scenarios/print.js';
import { recordPrint } from '../utils/print-status.js';
import { emit, PRINTER_CHANGED } from '../utils/events.js';
import {
    currentPrinter, effectiveReceipt, hasOwnReceipt, LOGO_MAX, LOGO_PRINT_MAX, logoSize, normalizeLogo, normalizePrinterSettings, normalizeSharedReceipt,
    paperDots, rasterThreshold, receiptLang, receiptTextLang, usePrinter
} from '../utils/printer-settings.js';
import { safeSetItem } from '../utils/storage-full.js';
import {
    blockDownscale, ditherFloydSteinberg, greyLevels, isPhotoLike, otsuThreshold, packBits, supersample, thresholdBits, trimBox
} from '../utils/logo-image.js';
import { shellMethod } from '../utils/native-shell.js';
import { appIconSrc, appLogoCacheKey, appLogoKeyPrefix, FALLBACK_APP_ICON, printLogo } from '../utils/app-logo.js';
import { APP_IDENTITY } from '../config/app-identity.js';

/** Dots darker than this (average of R,G,B) print black */
const RASTER_THRESHOLD = 128;
/** Tallest single GS v 0 image: the old fixed slip canvas, known to print on the shops' printers. */
const MAX_RASTER_ROWS = 2600;

const jobKey = (kind, id) => (id ? `${kind}:${id}` : null);
const UNCERTAIN_KEY = 'printerMayHavePrinted';
const UNCERTAIN_TTL_MS = 24 * 60 * 60 * 1000;
const STOPPED_KEY = 'printerDisconnected';
const LOGO_KEY = 'receiptLogo';
/** Longest side of the working copy a picture is read at when made into a logo. */
const LOGO_WORK_MAX = 1200;
const SHARED_RECEIPT_KEY = 'receiptShared';
/** The app's own logo, converted once on this phone (D-124): { key, logo }. */
const APP_LOGO_KEY = 'receiptAppLogo';
/** A print or preview waits at most this long for the app's logo the first time. */
const APP_LOGO_WAIT_MS = 2500;
/** Ids for the preview dialogs' titles */
let previewSeq = 0;

/** A bill whose print failed can be tried again from its preview, this many tries in all (#77, Q16). */
export const BILL_PRINT_TRIES = 3;
const CONNECT_PERMISSION = 'android.permission.BLUETOOTH_CONNECT';
const SCAN_PERMISSION = 'android.permission.BLUETOOTH_SCAN';
const PERMISSION_CHECK_MS = 3000;

/**
 * Android 12+ "Nearby devices": CONNECT to list and link, and SCAN too, because the Bluetooth
 * plugin's connect thread calls cancelDiscovery(), which without SCAN throws and closes the app.
 * One system dialog covers both; SCAN is declared neverForLocation, so no location prompt.
 */
const nearbyPermissions = (perms) => ({
    connect: perms.BLUETOOTH_CONNECT || CONNECT_PERMISSION,
    scan: perms.BLUETOOTH_SCAN || SCAN_PERMISSION
});

/** @returns {Promise<'granted'|'denied'|'unknown'>} */
function checkOnePermission(perms, name) {
    return new Promise((resolve) => {
        try {
            perms.checkPermission(name, (st) => resolve(st?.hasPermission ? 'granted' : 'denied'), () => resolve('unknown'));
        } catch {
            resolve('unknown');
        }
    });
}

/** @returns {Promise<boolean>} granted */
function askOnePermission(perms, name) {
    return new Promise((resolve) => {
        try {
            perms.requestPermission(name, (r) => resolve(!!r?.hasPermission), () => resolve(false));
        } catch {
            resolve(false);
        }
    });
}

/** Checks each Nearby devices permission and asks for the missing ones. @returns {Promise<boolean>} */
async function askNearbyPermissions(perms) {
    const states = {};
    for (const [key, name] of Object.entries(nearbyPermissions(perms))) {
        const granted = (await checkOnePermission(perms, name)) === 'granted' || (await askOnePermission(perms, name));
        states[key] = granted ? 'granted' : 'denied';
        if (!granted) break;
    }
    PrinterTelemetry.note(states);
    return Object.values(states).every(s => s === 'granted') && Object.keys(states).length === 2;
}

/** settings/app.receipt as last read (undefined = not looked at yet: the offline copy is read on first use). */
let sharedReceipt;
const sharedReceiptNow = () => {
    if (sharedReceipt === undefined) {
        try {
            sharedReceipt = normalizeSharedReceipt(JSON.parse(localStorage.getItem(SHARED_RECEIPT_KEY)));
        } catch {
            sharedReceipt = null;
        }
    }
    return sharedReceipt;
};

/**
 * The app's converted logo (undefined = not read yet, null = none), whether it was checked against
 * the build's icon in this session, and the check / conversion running now.
 */
let appLogo;
let appLogoChecked = false;
let appLogoBuilding = null;

/**
 * The running build's own icon file (its manifest's biggest plain PNG, so each brand prints its
 * own; from the service worker's cache offline); null where the browser cannot read it as a picture.
 * @returns {Promise<?{src: string, bytes: Uint8Array, decode: () => Promise<ImageBitmap>}>}
 */
async function loadAppIcon() {
    if (typeof fetch !== 'function' || typeof createImageBitmap !== 'function') return null;
    const manifestHref = document.querySelector('link[rel="manifest"]')?.getAttribute('href');
    let src = null;
    if (manifestHref) {
        try {
            const manifestUrl = new URL(manifestHref, document.baseURI);
            const res = await fetch(manifestUrl.href);
            const icon = res.ok ? appIconSrc(await res.json()) : null;
            if (icon) src = new URL(icon, manifestUrl).href;
        } catch {
            src = null;
        }
    }
    src = src || new URL(FALLBACK_APP_ICON, document.baseURI).href;
    const res = await fetch(src);
    if (!res.ok) return null;
    const blob = await res.blob();
    return { src, bytes: new Uint8Array(await blob.arrayBuffer()), decode: () => createImageBitmap(blob) };
}

/** The status details' last print and Nearby devices rows. */
const JOB_KEYS = { printed: 'ui.settings.printer_job_printed', cancelled: 'ui.settings.printer_job_cancelled', failed: 'ui.settings.printer_job_failed' };
const PERMISSION_KEYS = { granted: 'ui.settings.printer_perm_granted', denied: 'ui.settings.printer_perm_denied' };

const clockTime = (ms) => {
    const d = new Date(ms);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

/**
 * Pack RGBA pixels into a 1-bit ESC/POS raster (MSB = leftmost dot, 1 = black).
 * A pixel prints black when (r + g + b) / 3 < threshold.
 * @param {Uint8ClampedArray|Uint8Array} pixels - RGBA data (ImageData.data), row-major
 * @param {number} width - Image width in pixels
 * @param {number} height - Image height in pixels
 * @param {number} [threshold=128]
 * @returns {Uint8Array} ceil(width / 8) * height bytes
 */
export function packMonochromeRaster(pixels, width, height, threshold = RASTER_THRESHOLD) {
    const bytesPerLine = (width + 7) >> 3;
    const out = new Uint8Array(bytesPerLine * height);
    // (r + g + b) / 3 < threshold  <=>  r + g + b < 3 * threshold (exact for integers)
    const limit = threshold * 3;
    let p = 0;
    for (let y = 0; y < height; y++) {
        const rowStart = y * bytesPerLine;
        for (let x = 0; x < width; x++, p += 4) {
            if (pixels[p] + pixels[p + 1] + pixels[p + 2] < limit) {
                out[rowStart + (x >> 3)] |= 0x80 >> (x & 7);
            }
        }
    }
    return out;
}

/**
 * Wrap a packed raster in the ESC/POS commands used for printing:
 * ESC @, ESC a 1 (center), GS v 0 raster, ESC d 3 (feed), GS V A 3 (partial cut).
 * A raster taller than MAX_RASTER_ROWS goes as several GS v 0 blocks, one under the other.
 * Returns a standalone Uint8Array (byteOffset 0) because bluetoothSerial.write
 * sends `data.buffer`.
 * @param {Uint8Array} raster - Output of packMonochromeRaster
 * @param {number} bytesPerLine
 * @param {number} height - Height in dots
 * @returns {Uint8Array}
 */
export function buildRasterPrintCommand(raster, bytesPerLine, height) {
    const header = [0x1B, 0x40, 0x1B, 0x61, 0x01];
    const trailer = [
        0x1B, 0x64, 0x03,
        0x1D, 0x56, 0x41, 0x03
    ];
    const bands = Math.max(1, Math.ceil(height / MAX_RASTER_ROWS));
    const out = new Uint8Array(header.length + bands * 8 + raster.length + trailer.length);
    out.set(header, 0);
    let at = header.length;
    for (let top = 0, b = 0; b < bands; b++, top += MAX_RASTER_ROWS) {
        const rows = Math.min(MAX_RASTER_ROWS, height - top);
        out.set([0x1D, 0x76, 0x30, 0x00, bytesPerLine & 0xFF, (bytesPerLine >> 8) & 0xFF, rows & 0xFF, (rows >> 8) & 0xFF], at);
        at += 8;
        out.set(raster.subarray(top * bytesPerLine, (top + rows) * bytesPerLine), at);
        at += rows * bytesPerLine;
    }
    out.set(trailer, at);
    return out;
}

/**
 * Convert the top `height` rows of a canvas into a ready-to-send ESC/POS buffer,
 * scaled to `dots` per line when the paper is wider than the canvas.
 * @param {HTMLCanvasElement} canvas
 * @param {number} [height=canvas.height]
 * @param {number} [dots=canvas.width]
 * @param {number} [threshold=128] print density (#107)
 * @returns {Uint8Array}
 */
export function canvasToEscPos(canvas, height = canvas.height, dots = canvas.width, threshold = RASTER_THRESHOLD) {
    if (dots && dots !== canvas.width) {
        const scaled = document.createElement('canvas');
        scaled.width = dots;
        scaled.height = Math.ceil(height * (dots / canvas.width));
        const ctx = scaled.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, scaled.width, scaled.height);
        ctx.drawImage(canvas, 0, 0, canvas.width, height, 0, 0, scaled.width, scaled.height);
        return canvasToEscPos(scaled, scaled.height, dots, threshold);
    }
    const width = canvas.width;
    const { data } = canvas.getContext('2d').getImageData(0, 0, width, height);
    const raster = packMonochromeRaster(data, width, height, threshold || RASTER_THRESHOLD);
    return buildRasterPrintCommand(raster, (width + 7) >> 3, height);
}

/** A white canvas with high-quality smoothing, for scaling a picture into a logo. */
function whiteCanvas(width, height) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    return { canvas, ctx };
}

class BluetoothPrinterManager {
    /** @param {Object} [linkOptions] PrinterLink options (transport, timeouts, retry, sleep, now) */
    constructor(linkOptions) {
        this.link = new PrinterLink(linkOptions);
    }

    get device() { return this.link.deviceId; }
    set device(value) { this.link.deviceId = value; }
    get printerName() { return this.link.deviceName; }
    set printerName(value) { this.link.deviceName = value; }

    /**
     * Send raw bytes as one job (serialized, timed out, reconnects to `target`).
     * @private
     */
    async _send(bytes, label, job = {}) {
        try {
            return await this.link.send(bytes, job.target, job);
        } catch (error) {
            console.error(`[${label}] Print ${error?.outcome || 'failed'}:`, error);
            PrinterTelemetry.error('print', error);
            throw error;
        }
    }

    sendCanvas(canvas, job) {
        return this._send(canvasToEscPos(canvas, canvas.height, job?.dots, job?.receipt?.threshold), 'WRITE CANVAS', job);
    }

    async scan() {
        if (!window.bluetoothSerial) {
            const errorMsg = 'Bluetooth Serial plugin not available';
            console.error('[SCAN]', errorMsg);
            throw new Error(errorMsg);
        }
        
        // Android 12+: Nearby devices (CONNECT and SCAN, one dialog); nothing before that.
        const permissions = window.cordova?.plugins?.permissions;
        if (permissions && getAndroidMajorVersion() >= 12) {
            if (!(await askNearbyPermissions(permissions))) {
                throw Object.assign(new Error('Bluetooth permission denied'), { kind: 'permission' });
            }
        }

        await this.link.enableBluetooth();
        UIManager.showLoading();
        try {
            PrinterTelemetry.step('scan');
            const devices = await this.link.list();
            PrinterTelemetry.note({ paired: (devices || []).length });
            return devices || [];
        } catch (error) {
            console.error('[SCAN] Error:', error);
            throw error;
        } finally {
            UIManager.hideLoading();
        }
    }

    async connect(deviceId, deviceName = null) {
        if (!this.link.transport.available()) {
            throw new Error('Bluetooth Serial plugin not available');
        }
        UIManager.showLoading();
        try {
            return await this.link.connectNow(deviceId, deviceName);
        } catch (error) {
            console.error('[CONNECT] Error:', error);
            throw error;
        } finally {
            UIManager.hideLoading();
        }
    }

    async disconnect() {
        await this.link.disconnect();
    }
}

let drawingLoading = null;

const isNativeApp = () => !!window.Capacitor?.isNativePlatform?.();

/**
 * The Android app's WebView has no Web Share and drops downloads, so a preview's picture goes to
 * Android's share sheet (save to Files, WhatsApp, …) through the exporter; the web keeps its own path.
 * @returns {Promise<boolean>} true when handled here (the Android app)
 */
async function saveInApp(blob, filename, title) {
    if (!isNativeApp()) return false;
    const { Exporter } = await import('./exporter.js');
    await Exporter.saveBlob(blob, filename, { title });
    return true;
}
/**
 * Receipt drawing (services/receipt-drawing.js, #59): imported on the first print or preview
 * (main.js also starts it when the phone is idle after the first screen), with both language
 * catalogues for a receipt in the other language.
 * @returns {Promise<void>}
 */
export function loadReceiptDrawing() {
    if (!drawingLoading) {
        drawingLoading = Promise.all([import('./receipt-drawing.js'), loadAllCatalogues()])
            .then(([m]) => m.addReceiptDrawing(BluetoothPrinterManager))
            .catch(e => { drawingLoading = null; throw e; });
    }
    return drawingLoading;
}

const PrinterService = {
    manager: new BluetoothPrinterManager(),

    async scanDevices() {
        try {
            const devices = await this.manager.scan();
            return devices;
        } catch (error) {
            console.error('Printer scan error:', error);
            PrinterTelemetry.error('scan', error);
            if (error?.kind === 'permission') {
                if (this._permissions()) this.setPermissionState('denied');
                await this.offerAppSettings();
            } else {
                UIManager.showToast(t('msg.printer.failed_scan_devices', { message: this.errorText(error) }));
            }
            throw error;
        }
    },

    /** True while a Connect (Settings or Billing's printer sheet) is running. */
    connecting: false,

    async connect(deviceId, deviceName) {
        this.connecting = true;
        this.updateStatus();
        try {
            if (await this.bluetoothPermission() === 'denied' && !(await this.requestBluetoothPermission())) {
                throw Object.assign(new Error('Bluetooth permission needed'), { kind: 'permission' });
            }
            await this.manager.connect(deviceId, deviceName);
            PrinterTelemetry.step('connected', { name: deviceName });
            localStorage.removeItem(STOPPED_KEY);
            return true;
        } catch (error) {
            console.error('Printer connect error:', error);
            PrinterTelemetry.error('connect', error);
            UIManager.showToast(t('msg.printer.failed_connect', { message: this.errorText(error) }));
            throw error;
        } finally {
            this.connecting = false;
            this.updateStatus();
        }
    },

    async disconnect() {
        try {
            localStorage.setItem(STOPPED_KEY, '1');
            await this.manager.disconnect();
            this.updateStatus();
            UIManager.showToast(t('msg.common.printer_disconnected'));
        } catch (error) {
            console.error('Disconnect error:', error);
            UIManager.showToast(t('msg.common.failed_disconnect', { message: this.errorText(error) }));
        }
    },

    /** Readable text for a print/link error (timeouts and drops are translated). */
    errorText(error) {
        const keys = {
            timeout_connect: 'msg.printer.err_timeout_connect',
            timeout_write: 'msg.printer.err_timeout_write',
            timeout_check: 'msg.printer.err_timeout_check',
            timeout_list: 'msg.printer.err_timeout_check',
            dropped: 'msg.printer.err_dropped',
            no_printer: 'msg.settings.printer_not_connected',
            stopped: 'msg.settings.printer_not_connected',
            unavailable: 'msg.printer.android_app_only',
            bluetooth_off: 'msg.printer.bluetooth_off',
            permission: 'msg.printer.err_permission'
        };
        const key = keys[error?.kind];
        return key ? t(key) : String(error?.message || error || '');
    },

    /** This phone's printer settings (saved printers, the one in use, preview). */
    settings() {
        return normalizePrinterSettings(AppState.printerSettings);
    },

    /** The printer to reconnect to: the one in use in Settings. */
    target() {
        const { deviceId, deviceName } = this.settings();
        return { deviceId, deviceName };
    },

    /** What the printed bill shows (#107): the shop's shared receipt, or this phone's own until one is shared. */
    receipt() {
        return effectiveReceipt(this.settings(), sharedReceiptNow(), this.localLogo());
    },

    /** Footer, QR, language, darkness and logo for a print job (the app's logo when the shop has none, D-124). */
    receiptOptions() {
        const r = this.receipt();
        const logo = printLogo(r.logo, this.appLogoOn(), r.logo ? null : this.appLogoNow());
        return { footer: r.footer, qr: r.qr, lang: receiptLang(r), threshold: rasterThreshold(r), logo };
    },

    /** "Print app logo when no shop logo" (D-124): on unless switched off on this phone. */
    appLogoOn() {
        return this.settings().appLogo;
    },

    /** The app's logo kept on this phone (memory, else localStorage; this app's only), or null. */
    appLogoNow() {
        if (appLogo === undefined) appLogo = this._keptAppLogo()?.logo || null;
        return appLogo;
    },

    /** @returns {?{key: string, logo: {width: number, height: number, bits: string}}} */
    _keptAppLogo() {
        try {
            const kept = JSON.parse(localStorage.getItem(APP_LOGO_KEY));
            const logo = normalizeLogo(kept?.logo);
            return logo && String(kept.key).startsWith(appLogoKeyPrefix(APP_IDENTITY)) ? { key: kept.key, logo } : null;
        } catch {
            return null;
        }
    },

    /**
     * Makes the build's own icon a slip logo (makeLogo: trim, Otsu, block downscale) and keeps it in
     * memory and on this phone; nothing is written to Firestore. Once a session the icon file is read
     * (a local, cached file) and compared with the kept copy's key; it is converted again only when
     * the icon changed. Waits at most APP_LOGO_WAIT_MS; a slow first conversion serves the next slip.
     * @param {{loadIcon?: () => Promise<*>, wait?: number}} [options] loadIcon: tests
     * @returns {Promise<?{width: number, height: number, bits: string}>}
     */
    async ensureAppLogo({ loadIcon = loadAppIcon, wait = APP_LOGO_WAIT_MS } = {}) {
        if (!this.appLogoOn() || this.receipt().logo) return null;
        if (appLogoChecked && this.appLogoNow()) return this.appLogoNow();
        if (!appLogoBuilding) {
            appLogoBuilding = Promise.resolve()
                .then(() => loadIcon())
                .then(async (icon) => {
                    if (!icon) return null;
                    const key = appLogoCacheKey(APP_IDENTITY, icon.src, icon.bytes);
                    const kept = this._keptAppLogo();
                    let logo = kept?.key === key ? kept.logo : null;
                    if (!logo) {
                        // converted straight at the printed size (D-124 amended), so it needs no downscale on the slip
                        logo = this.makeLogo(await icon.decode(), LOGO_PRINT_MAX);
                        if (logo) safeSetItem(APP_LOGO_KEY, JSON.stringify({ key, logo }));
                    }
                    if (logo) {
                        appLogo = logo;
                        appLogoChecked = true;
                    }
                    return logo;
                })
                .catch((error) => {
                    console.warn('App logo not made:', error?.message || error);
                    return null;
                })
                .finally(() => { appLogoBuilding = null; });
        }
        let timer;
        const late = new Promise((resolve) => { timer = setTimeout(() => resolve(null), wait); });
        try {
            return await Promise.race([appLogoBuilding, late]);
        } finally {
            clearTimeout(timer);
        }
    },

    /** Tests: forget the app's converted logo in memory. */
    _resetAppLogo() {
        appLogo = undefined;
        appLogoChecked = false;
        appLogoBuilding = null;
    },

    /** The receipt saved for every phone (settings/app.receipt), or null when none is yet. */
    sharedReceipt() {
        return sharedReceiptNow();
    },

    /** Takes the shared receipt from settings/app and keeps a copy on this phone for offline starts. */
    setSharedReceipt(raw) {
        sharedReceipt = normalizeSharedReceipt(raw);
        if (sharedReceipt) safeSetItem(SHARED_RECEIPT_KEY, JSON.stringify(sharedReceipt));
        else localStorage.removeItem(SHARED_RECEIPT_KEY);
        return sharedReceipt;
    },

    /** This phone's own receipt choices and logo (from before they were shared), or null when it has none. */
    ownReceipt() {
        const logo = this.localLogo();
        return hasOwnReceipt(this.settings(), logo) ? effectiveReceipt(this.settings(), null, logo) : null;
    },

    /** The logo the bill prints with, or null. */
    logo() {
        return this.receipt().logo;
    },

    /** The logo this phone saved for itself before receipts were shared. */
    localLogo() {
        try {
            return normalizeLogo(JSON.parse(localStorage.getItem(LOGO_KEY)));
        } catch {
            return null;
        }
    },

    /**
     * Turns a picture into a receipt logo: the white margins trimmed, fitted into 384 × 120 dots
     * with smooth scaling, then made black and white: a flat logo by Otsu's threshold (worked
     * out up to 4× larger and block-downscaled, so thin lines stay), a photo-like one dithered.
     * @param {HTMLImageElement|HTMLCanvasElement} image
     * @param {{width: number, height: number}} [max=LOGO_MAX] the box it is fitted into (the app's own logo: LOGO_PRINT_MAX)
     * @returns {{width: number, height: number, bits: string}|null}
     */
    makeLogo(image, max = LOGO_MAX) {
        const srcW = image.naturalWidth || image.width;
        const srcH = image.naturalHeight || image.height;
        if (!srcW || !srcH) return null;
        // a working copy at most LOGO_WORK_MAX on its longer side: enough to find the margins
        const k0 = Math.min(1, LOGO_WORK_MAX / Math.max(srcW, srcH));
        const work = whiteCanvas(Math.max(1, Math.round(srcW * k0)), Math.max(1, Math.round(srcH * k0)));
        work.ctx.drawImage(image, 0, 0, work.canvas.width, work.canvas.height);
        const workGrey = greyLevels(work.ctx.getImageData(0, 0, work.canvas.width, work.canvas.height).data, work.canvas.width * work.canvas.height);
        const box = trimBox(workGrey, work.canvas.width, work.canvas.height);
        if (!box) return null;
        const sx = box.x / k0;
        const sy = box.y / k0;
        const sw = Math.min(box.w / k0, srcW - sx);
        const sh = Math.min(box.h / k0, srcH - sy);
        const { width, height } = logoSize(sw, sh, max);
        // drawn again from the picture itself (not the smaller working copy), so a small logo in a big picture keeps its detail
        const greyAt = (w, h) => {
            const c = whiteCanvas(w, h);
            c.ctx.drawImage(image, sx, sy, sw, sh, 0, 0, w, h);
            return greyLevels(c.ctx.getImageData(0, 0, w, h).data, w * h);
        };
        // flat or photo is judged on the larger copy, where fine lines are still solid
        const k = supersample(sw, sh, width, height);
        const big = greyAt(width * k, height * k);
        let bits;
        if (isPhotoLike(big)) {
            bits = ditherFloydSteinberg(k > 1 ? greyAt(width, height) : big, width, height);
        } else {
            bits = thresholdBits(big, otsuThreshold(big));
            if (k > 1) bits = blockDownscale(bits, width * k, height * k, width, height);
        }
        const raster = packBits(bits, width, height);
        let bin = '';
        raster.forEach((b) => { bin += String.fromCharCode(b); });
        return normalizeLogo({ width, height, bits: btoa(bin) });
    },

    /** The sample bill used by Test Print and the receipt preview in Settings. */
    sampleBill() {
        const lang = receiptLang(this.receipt());
        return {
            type: 'TEST',
            billNumber: 'TEST-1',
            date: new Date().toISOString(),
            customerName: t('ui.print.test_customer', undefined, receiptTextLang(lang, 'head')),
            // a made-up number, so Test Print and the preview show the Phone line (D-123 amended)
            customerPhone: '9876543210',
            items: [
                { name: t('ui.print.test_item', undefined, receiptTextLang(lang, 'body')), qty: 10, rate: 100, total: 1000, weights: [10] }
            ],
            billTotal: 1000,
            laborCharges: 6,
            totalPackets: 1,
            amountPayable: 1006,
            isPurchase: true,
            isAutoLabor: true
        };
    },

    /** Dots per line of the printer in use (58 mm unless set to 80 mm). */
    paperDots() {
        return paperDots(currentPrinter(this.settings())?.widthMm);
    },

    /**
     * Bluetooth is used when the link is up now or a saved printer is enabled,
     * unless the user pressed Disconnect (then bills go to the preview).
     */
    canPrint() {
        if (!this.isAvailable() || this.manager.link.stopped) return false;
        const saved = this.settings();
        return this.isConnected() || !!(saved.enabled && saved.deviceId);
    },

    /** Receipts that may have printed: { key: time }, kept 24 h across restarts. */
    uncertainJobs() {
        let map = {};
        try {
            map = JSON.parse(localStorage.getItem(UNCERTAIN_KEY)) || {};
        } catch {
            map = {};
        }
        const cutoff = Date.now() - UNCERTAIN_TTL_MS;
        return Object.fromEntries(Object.entries(map).filter(([, at]) => Number(at) > cutoff));
    },

    setUncertain(key, uncertain) {
        if (!key) return;
        const map = this.uncertainJobs();
        if (uncertain) map[key] = Date.now();
        else delete map[key];
        localStorage.setItem(UNCERTAIN_KEY, JSON.stringify(map));
    },

    /**
     * One print job. The may-have-printed check runs inside the job queue, so
     * a reprint queued behind an unanswered original still asks first.
     * @param {string|null} key Same key = same receipt
     * @param {(job: Object) => Promise} send
     * @param {'quick'|'full'} [mode='quick']
     * @returns {Promise<{outcome: 'printed'|'failed'|'uncertain'|'cancelled', error?: Error}>}
     */
    async runJob(key, send, mode = 'quick') {
        // TIP Print (#161): every print job, judged by how it ended.
        const run = tip.start('Print', { flags: { mode } });
        let res = { outcome: 'failed', error: { kind: 'exception' } };
        try {
            res = await this._runJobNow(key, send, mode);
            return res;
        } finally {
            this._completePrintRun(run, res, mode);
        }
    },

    /** @private A failed connect may just be Bluetooth off: ask (without holding up the caller) before reporting. */
    _completePrintRun(run, res, mode) {
        const kind = res.error?.kind;
        if (res.outcome !== 'failed' || (kind !== 'connect' && kind !== 'timeout_connect')) {
            run.complete(printProps(res.outcome, res.error, mode));
            return;
        }
        Promise.resolve()
            .then(() => this.manager.link.bluetoothOn())
            .then(on => (on ? res.error : { kind: 'bluetooth_off' }), () => res.error)
            .then(error => run.complete(printProps(res.outcome, error, mode)));
    },

    /** @private See runJob. */
    async _runJobNow(key, send, mode) {
        let release = UIManager.holdLoading();
        const confirmReprint = async () => {
            if (!key || !this.uncertainJobs()[key]) return true;
            release();
            const again = await UIManager.showModal(t('msg.printer.confirm_print_again'), t('ui.print.may_have_printed_title'), true, { confirmLabel: t('ui.confirm.print_again') });
            release = UIManager.holdLoading();
            return again;
        };
        try {
            await this.ensureAppLogo();
            const result = await send({
                target: this.target(),
                dots: this.paperDots(),
                receipt: this.receiptOptions(),
                mode,
                confirmReprint,
                onUncertain: () => this.setUncertain(key, true),
                onPrinted: () => this.setUncertain(key, false)
            });
            if (result?.outcome === 'cancelled') return { outcome: 'cancelled' };
            this.setUncertain(key, false);
            return { outcome: 'printed' };
        } catch (error) {
            if (error?.outcome === 'uncertain') {
                this.setUncertain(key, true);
                release();
                this.updateStatus();
                await UIManager.showModal(t('msg.printer.may_have_printed'), t('ui.print.may_have_printed_title'));
                return { outcome: 'uncertain', error };
            }
            return { outcome: 'failed', error };
        } finally {
            release();
            this.updateStatus();
        }
    },

    /** Last answer about the Bluetooth permission: 'granted' | 'denied' | 'unknown'. */
    permissionState: 'unknown',
    /** CONNECT and SCAN each, from the last check (null on the web, older Android or no plugin). */
    permissionDetail: null,
    permissionBannerClosed: false,

    /** The Android permissions plugin, when the app runs on Android 12+ (else null). */
    _permissions() {
        const perms = typeof window !== 'undefined' ? window.cordova?.plugins?.permissions : null;
        if (!perms || typeof perms.checkPermission !== 'function' || !this.isAvailable()) return null;
        return getAndroidMajorVersion() >= 12 ? perms : null;
    },

    /**
     * Does Android let the app use the printer link (Nearby devices: CONNECT and SCAN, Android 12+)?
     * Never asks the user; shows or hides the "Bluetooth permission needed" banner (#77).
     * @returns {Promise<'granted'|'denied'|'unknown'>} 'unknown' on the web, older Android or no plugin
     */
    async bluetoothPermission() {
        const perms = this._permissions();
        if (!perms) {
            this.permissionDetail = null;
            if (this.permissionState !== 'unknown') this.setPermissionState('unknown');
            return 'unknown';
        }
        const names = nearbyPermissions(perms);
        let timer;
        const states = await Promise.race([
            Promise.all([checkOnePermission(perms, names.connect), checkOnePermission(perms, names.scan)]),
            new Promise((resolve) => { timer = setTimeout(() => resolve(['unknown', 'unknown']), PERMISSION_CHECK_MS); })
        ]);
        clearTimeout(timer);
        PrinterTelemetry.note({ connect: states[0], scan: states[1] });
        this.permissionDetail = { connect: states[0], scan: states[1] };
        const state = states.includes('denied') ? 'denied' : states.every(s => s === 'granted') ? 'granted' : 'unknown';
        this.setPermissionState(state);
        return state;
    },

    /** Asks Android for the permissions (one system dialog). @returns {Promise<boolean>} granted */
    async requestBluetoothPermission() {
        const perms = this._permissions();
        if (!perms || typeof perms.requestPermission !== 'function') return false;
        const granted = await askNearbyPermissions(perms);
        this.setPermissionState(granted ? 'granted' : 'denied');
        if (!granted) await this.offerAppSettings();
        return granted;
    },

    /**
     * Nearby devices was refused (maybe with "Don't ask again", when Android no longer asks): says how
     * to allow it, with a button to this app's Android settings page when the app can open it.
     * @returns {Promise<void>}
     */
    async offerAppSettings() {
        const open = shellMethod('openAppSettings');
        if (!open) {
            UIManager.showToast(t('msg.printer.permission_in_settings'), 'warning');
            return;
        }
        const go = await UIManager.showModal(t('msg.printer.permission_open_settings'), t('ui.printer.permission_title'), true,
            { confirmLabel: t('ui.common.open_settings') });
        if (go) await open().catch(() => UIManager.showToast(t('msg.printer.permission_in_settings'), 'warning'));
    },

    /** @param {'granted'|'denied'|'unknown'} state */
    setPermissionState(state) {
        this.permissionState = state;
        if (state === 'granted') this.permissionBannerClosed = false;
        this.renderPermissionBanner();
        this.updateStatus();
    },

    /**
     * "Bluetooth permission needed" banner: shown while the permission is refused and a
     * printer is in use on this phone; Allow asks Android, × hides it until the app restarts.
     */
    renderPermissionBanner() {
        if (typeof document === 'undefined' || !document.body) return;
        let banner = document.getElementById('printerPermissionBanner');
        const saved = this.settings();
        const show = this.permissionState === 'denied' && !this.permissionBannerClosed && !!(saved.enabled && saved.deviceId);
        if (!show) {
            banner?.remove();
            return;
        }
        if (!banner) {
            banner = document.createElement('div');
            banner.id = 'printerPermissionBanner';
            banner.className = 'notice warn solid float printer-perm-notice';
            banner.setAttribute('role', 'alert');
            document.body.appendChild(banner);
        }
        banner.textContent = '';
        const text = document.createElement('span');
        text.className = 'grow';
        text.textContent = t('ui.printer.permission_banner');
        const allow = document.createElement('button');
        allow.type = 'button';
        allow.className = 'btn btn-sm btn-primary printer-perm-notice__allow';
        allow.textContent = t('ui.printer.permission_allow');
        allow.addEventListener('click', () => { this.requestBluetoothPermission().catch(e => console.warn('Permission request failed:', e)); });
        const close = document.createElement('button');
        close.type = 'button';
        close.className = 'btn btn-sm btn-ghost btn-icon printer-perm-notice__close';
        close.setAttribute('aria-label', t('ui.common.close'));
        close.innerHTML = icon('x');
        close.addEventListener('click', () => {
            this.permissionBannerClosed = true;
            this.renderPermissionBanner();
        });
        banner.append(text, allow, close);
    },

    /**
     * Printer link in one word for Settings and Diagnostics › Status (#119):
     * unavailable / bluetooth_off / connected / saved (a printer is saved but not
     * connected) / none, plus the last problem kind on this phone.
     */
    linkState() {
        const available = this.isAvailable();
        const connected = this.isConnected();
        const saved = this.settings();
        const { lastError, lastJob, bluetoothOff } = this.manager.link.status;
        const state = !available ? 'unavailable'
            : (!connected && bluetoothOff) ? 'bluetooth_off'
                : connected ? 'connected'
                    : saved.deviceId ? 'saved' : 'none';
        return { state, lastErrorKind: available ? (lastError?.kind || null) : null, mayHavePrinted: available && lastJob?.outcome === 'uncertain' };
    },

    /**
     * Settings → Bluetooth Printer status line and buttons, from the real
     * connection state (AadhatManagementApp#133), when it was last checked and
     * the last problem (#77).
     */
    updateStatus() {
        const statusText = document.getElementById('printerStatusText');
        const disconnectBtn = document.getElementById('disconnectBtn');
        const testPrintBtn = document.getElementById('testPrintBtn');
        const scanBtn = document.getElementById('scanPrintersBtn');
        const saved = this.settings();
        const available = this.isAvailable();
        const connected = this.isConnected();
        const name = this.manager.printerName || saved.deviceName || '';
        const btOff = available && !connected && !!this.manager.link.status.bluetoothOff;
        const noPermission = available && this.permissionState === 'denied';

        if (statusText) {
            statusText.innerHTML = this.statusHtml({ saved, available, connected, name, btOff, noPermission });
            statusText.dataset.state = !available ? 'unavailable' : noPermission ? 'permission' : btOff ? 'bluetooth_off' : connected ? 'connected' : 'disconnected';
        }
        const show = (el, on) => { if (el) { el.hidden = !on; el.style.display = on ? '' : 'none'; } };
        show(disconnectBtn, connected);
        show(testPrintBtn, available && !btOff && (connected || saved.deviceId));
        show(scanBtn, available);
        emit(PRINTER_CHANGED);
    },

    /**
     * The status as one line (a dot, the state and the printer, Connect) over a closed disclosure with the
     * details: printer, last check, last problem, last print, paper width, Nearby devices permission.
     */
    statusHtml({ saved, available, connected, name, btOff, noPermission }) {
        const esc = (s) => Helpers.escapeHtml(String(s ?? ''));
        const { checkedAt, lastError, lastJob } = this.manager.link.status;
        const uncertain = available && lastJob?.outcome === 'uncertain';
        let head;
        let long = '';
        let tone = 'idle';
        if (!available) head = t('ui.settings.printer_android_only');
        else if (noPermission) {
            head = t('ui.settings.printer_permission_short');
            long = t('ui.settings.printer_permission_needed');
            tone = 'warn';
        } else if (btOff) {
            head = t('ui.settings.printer_bluetooth_off_short');
            long = t('ui.settings.printer_bluetooth_off');
            tone = 'warn';
        } else if (this.connecting) {
            head = t('ui.printer.state_connecting');
            tone = 'warn';
        } else if (connected) {
            head = name ? `${t('ui.printer.state_connected')} · ${name}` : t('ui.printer.state_connected');
            tone = 'pos';
        } else {
            head = saved.deviceId && name ? `${t('ui.printer.state_not_connected')} · ${name}` : t('ui.printer.state_not_connected');
        }

        let summary = '';
        if (uncertain) summary = t('ui.settings.printer_short_may_have_printed', { time: clockTime(lastJob.at) });
        else if (available && lastError && !connected) {
            summary = t(lastError.kind === 'dropped' ? 'ui.settings.printer_short_lost' : 'ui.settings.printer_short_problem', { time: clockTime(lastError.at) });
        }

        const rows = [];
        const row = (key, value) => { if (value) rows.push(`<div class="set-kv"><span>${esc(t(key))}</span><span>${esc(value)}</span></div>`); };
        if (long) rows.push(`<p class="printer-status-detail">${esc(long)}</p>`);
        if (available) {
            row('ui.settings.printer_detail_printer', name);
            if (connected && checkedAt) row('ui.settings.printer_detail_checked', clockTime(checkedAt));
            if (lastError) row('ui.settings.printer_detail_problem', `${clockTime(lastError.at)} · ${this.errorText(lastError)}`);
            if (uncertain) row('ui.settings.printer_detail_last_print', t('ui.settings.printer_last_may_have_printed', { time: clockTime(lastJob.at) }));
            else if (lastJob?.outcome && JOB_KEYS[lastJob.outcome]) row('ui.settings.printer_detail_last_print', t(JOB_KEYS[lastJob.outcome], { time: clockTime(lastJob.at) }));
            const width = currentPrinter(saved)?.widthMm;
            if (width) row('ui.settings.paper_width', t('ui.settings.paper_mm', { mm: width }));
            if (PERMISSION_KEYS[this.permissionState]) row('ui.settings.printer_detail_permission', t(PERMISSION_KEYS[this.permissionState]));
        }
        const canConnect = available && !connected && !this.connecting && !btOff && !!saved.deviceId;
        const tools = canConnect
            ? `<button type="button" class="btn btn-sm btn-tonal printer-status-connect" data-onclick="settings.connectSavedPrinter()">${esc(t('ui.settings.connect'))}</button>`
            : '';
        const title = `<span class="printer-status-dot" data-tone="${tone}" aria-hidden="true"></span><span class="printer-status-head">${esc(head)}</span>`;
        const body = rows.length ? `<div class="printer-status-details">${rows.join('')}</div>` : '';
        if (!body) return `<div class="printer-status-line">${title}${tools}</div>`;
        return disclosureHtml({ key: 'printer-status', id: 'printerStatus', title, summary: summary ? esc(summary) : '', tools, body });
    },

    /** Renders the status now, then again once the plugin has checked Bluetooth and the link. */
    async refreshStatus() {
        this.updateStatus();
        if (!this.isAvailable()) return;
        await this.bluetoothPermission();
        await this.manager.link.bluetoothOn();
        if (this.isConnected()) await this.checkConnection();
        this.updateStatus();
    },

    async testPrint() {
        if (!this.isAvailable()) {
            await UIManager.showModal(t('msg.printer.android_app_only'));
            return false;
        }
        if (this.testing) return false;
        this.testing = true;
        try {
            await loadReceiptDrawing();
            const testBill = this.sampleBill();
            const { outcome, error } = await this.runJob('test', (job) => this.manager.write(testBill, job), 'full');
            if (outcome === 'printed') {
                UIManager.showToast(t('msg.printer.test_print_successful'));
                return true;
            }
            if (outcome === 'failed') {
                console.error('Test print error:', error);
                if (error?.kind === 'no_printer' || error?.kind === 'stopped') {
                    await UIManager.showModal(t('msg.settings.printer_not_connected'));
                } else {
                    UIManager.showToast(t('msg.common.test_print_failed', { message: this.errorText(error) }), 'error');
                }
            }
            return false;
        } finally {
            this.testing = false;
        }
    },

    /** Bluetooth printing needs the Android app (cordova bluetoothSerial plugin). */
    isAvailable() {
        return this.manager.link.transport.available();
    },

    /** True while beforeSavePrint is finding the printer, so a second tap does nothing. */
    finding: false,

    /**
     * One-tap Print (D-081): the printer in use; else the last saved one, even after Disconnect or
     * with the Bluetooth printer switch off; else the phone's only paired device. That printer is
     * then remembered. Nothing is asked.
     * @returns {Promise<boolean>} true when there is a printer to print on
     */
    async ensurePrinter() {
        if (!this.isAvailable()) return false;
        if (this.canPrint()) return true;
        const saved = this.settings();
        let pick = currentPrinter(saved) || saved.printers[0] || null;
        if (!pick) pick = await this._onlyPairedPrinter();
        if (!pick?.deviceId || !this.rememberPrinter(pick)) return false;
        return this.canPrint();
    },

    /** @private The one paired Bluetooth device, or null (none, several, or the list can't be read without asking). */
    async _onlyPairedPrinter() {
        try {
            // Android 12+ lists paired devices only with Nearby devices allowed; never ask here
            const perm = await this.bluetoothPermission();
            if (this._permissions() ? perm !== 'granted' : perm === 'denied') return null;
            if (!(await this.manager.link.bluetoothOn())) return null;
            const paired = (await this.manager.link.list()) || [];
            if (paired.length !== 1) return null;
            const d = paired[0];
            const deviceId = d.address || d.deviceId || d.id;
            return deviceId ? { deviceId: String(deviceId), deviceName: d.name || null } : null;
        } catch (error) {
            console.warn('Reading paired printers failed:', error?.message || error);
            return null;
        }
    },

    /** Stores this phone's printer settings; set by Settings (the one writer of AppState.printerSettings). */
    storeSettings: null,

    /** Puts a printer in use on this phone and lets it print (clears Disconnect). @returns {boolean} stored */
    rememberPrinter({ deviceId, deviceName = null }) {
        if (typeof this.storeSettings !== 'function') return false;
        this.storeSettings({ ...usePrinter(this.settings(), { deviceId, deviceName }), enabled: true });
        localStorage.removeItem(STOPPED_KEY);
        this.manager.link.stopped = false;
        this.updateStatus();
        return true;
    },

    /**
     * Save & print (U-26, D-081): prints on the remembered or only paired printer without asking.
     * Only when the Android app knows no printer at all does it ask before the bill is saved:
     * Save only, or Cancel (connect the printer first). In a browser Print shows the bill picture.
     * @returns {Promise<'print'|'save'|'cancel'>} 'cancel' too for a second tap while the first looks
     */
    async beforeSavePrint() {
        if (!this.isAvailable() || this.canPrint()) return 'print';
        if (this.finding) return 'cancel';
        this.finding = true;
        try {
            if (await this.ensurePrinter()) return 'print';
        } finally {
            this.finding = false;
        }
        const ok = await UIManager.showModal(t('msg.printer.not_ready_before_save'), t('ui.billing.printer_not_connected'), true,
            { confirmLabel: t('ui.billing.save_only') });
        return ok ? 'save' : 'cancel';
    },

    /** Connected in this app session (the link is not kept across restarts). */
    isConnected() {
        return this.isAvailable() && !!this.manager.device;
    },

    /**
     * Asks the plugin whether the link is still up; clears the device when it
     * dropped (printer switched off / out of range).
     * @returns {Promise<boolean>}
     */
    async checkConnection() {
        if (!this.isConnected()) return false;
        return this.manager.link.check();
    },

    /**
     * @param {Object} billData
     * @param {{outcome?: ('printed'|'preview'|'failed'|'uncertain'|'cancelled'), error?: string}} [report]
     *   filled with what really happened, so the caller's toast says it (a preview is not a print)
     * @returns {Promise<boolean>}
     */
    async printBill(billData, report = {}) {
        await this.ensurePrinter();
        return this._printBillNow(billData, 1, report);
    },

    /**
     * @private Bluetooth when it can print, else the image preview. A failed try opens the
     * preview with Print, so the bill can be tried again once the printer is back (the
     * printer link itself makes one quick reconnect per try), up to BILL_PRINT_TRIES (#77).
     * @param {Object} billData
     * @param {number} [tries] this try's number
     * @param {Object} [report] see printBill
     */
    async _printBillNow(billData, tries = 1, report = {}) {
        if (this.canPrint()) {
            let outcome;
            let error;
            if (await this.bluetoothPermission() === 'denied') {
                outcome = 'failed';
                error = { kind: 'permission', message: 'Bluetooth permission needed' };
            } else {
                const key = jobKey('bill', billData.billNumber || billData.id);
                ({ outcome, error } = await this.runJob(key, (job) => loadReceiptDrawing().then(() => this.manager.write(billData, job))));
                if (error?.kind === 'permission' && this._permissions()) this.setPermissionState('denied');
            }
            if (outcome !== 'cancelled') recordPrint(billData, outcome, outcome === 'failed' ? { errorKind: error?.kind, error: error?.message } : {});
            report.outcome = outcome;
            if (outcome === 'printed') {
                track('print.bill');
                UIManager.showToast(t('msg.printer.printed_successfully'));
                return true;
            }
            if (outcome !== 'failed') return false;
            console.error('Bluetooth print failed:', error);
            report.error = this.errorText(error);
            const last = tries >= BILL_PRINT_TRIES;
            UIManager.showToast(last
                ? t('msg.printer.print_failed_last', { message: this.errorText(error), tries })
                : t('msg.printer.print_failed', { message: this.errorText(error) }));
            if (!last) return await this.showBillPreview(billData, { onPrint: () => this._retryBillPrint(billData, tries + 1, report) });
            await this.showBillPreview(billData);
            return false;
        }
        // No printer: the receipt is only shown as a picture
        const shown = await this.showBillPreview(billData);
        if (shown === true) report.outcome = 'preview';
        return shown;
    },

    /** @private Print from the preview after a failed try: asks Android first when the permission was refused. */
    async _retryBillPrint(billData, tries, report = {}) {
        // Still refused: keep the "allow it in Android settings" message and this try; the picture stays
        if (this.permissionState === 'denied' && !(await this.requestBluetoothPermission())) {
            return this.showBillPreview(billData, { onPrint: () => this._retryBillPrint(billData, tries, report) });
        }
        return this._printBillNow(billData, tries, report);
    },

    /**
     * @param {Object} billData
     * @param {{onPrint?: () => Promise<boolean>}} [options] adds a Print button (preview before print)
     */
    async showBillPreview(billData, options = {}) {
        try {
            await loadReceiptDrawing();
            await this.ensureAppLogo();
            // Generate canvas using the same method as Bluetooth printing
            const canvas = await this.manager.generateBillCanvas(billData, this.receiptOptions());
            const billType = billData.isPurchase ? 'purchase' : 'sale';
            const filename = `${billType}_bill_${billData.billNumber || billData.id || Date.now()}${billData.isCopy ? '_copy' : ''}.png`;
            return this.showImagePreview(canvas, filename, t('ui.bill.bill_no'), options);
        } catch (error) {
            console.error('Preview generation failed:', error);
            UIManager.showToast(t('msg.printer.failed_generate_bill_preview'));
            return false;
        }
    },

    /**
     * Read-only party statement (#77): print on the Bluetooth printer when
     * connected, otherwise show it as an image to save/share.
     * @param {Object} statement From buildStatement() in utils/due-reminder.js
     * @returns {Promise<boolean>}
     */
    async printStatement(statement) {
        if (await this.ensurePrinter()) {
            const key = jobKey('statement', statement.filename);
            const { outcome, error } = await this.runJob(key, (job) => loadReceiptDrawing().then(() => this.manager.writeStatement(statement, job)));
            if (outcome === 'printed') {
                UIManager.showToast(t('msg.printer.printed_successfully'));
                return true;
            }
            if (outcome !== 'failed') return false;
            console.error('Bluetooth statement print failed:', error);
            UIManager.showToast(t('msg.printer.print_failed', { message: this.errorText(error) }));
        }
        try {
            await loadReceiptDrawing();
            const canvas = this.manager.generateStatementCanvas(statement);
            return this.showImagePreview(canvas, statement.filename || 'statement.png', t('ui.print.statement'));
        } catch (error) {
            console.error('Statement preview failed:', error);
            UIManager.showToast(t('msg.printer.failed_generate_statement'));
            return false;
        }
    },

    /**
     * Any receipt already drawn on a 384 px canvas (e.g. a rent receipt): the
     * Bluetooth printer when connected, otherwise the image preview.
     * @returns {Promise<boolean>}
     */
    async printCanvas(canvas, filename, title) {
        if (await this.ensurePrinter()) {
            const { outcome, error } = await this.runJob(jobKey('canvas', filename), (job) => this.manager.sendCanvas(canvas, job));
            if (outcome === 'printed') {
                UIManager.showToast(t('msg.printer.printed_successfully'));
                return true;
            }
            if (outcome !== 'failed') return false;
            console.error('Bluetooth print failed:', error);
            UIManager.showToast(t('msg.printer.print_failed', { message: this.errorText(error) }));
        }
        return this.showImagePreview(canvas, filename, title);
    },

    /**
     * Full-screen image preview with Download (share sheet on phones) / Close,
     * and Print first when `onPrint` is given (preview before print, #130).
     * @param {HTMLCanvasElement} canvas
     * @param {string} filename
     * @param {string} [shareTitle='Bill']
     * @param {{onPrint?: () => Promise<boolean>}} [options]
     * @returns {boolean|Promise<boolean>} with onPrint: resolves with the print result, false on Close
     */
    showImagePreview(canvas, filename, shareTitle = t('ui.bill.bill_no'), { onPrint } = {}) {
        try {
            const dataUrl = canvas.toDataURL('image/png');
            // A standard app dialog (U-66): titled, takes focus, keeps Tab inside, Esc / Back / scrim close it, focus goes back
            const { overlay: modal, box, body, footer } = buildSheet({ labelId: `printPreviewTitle${++previewSeq}`, title: t('ui.print.preview_title'), className: 'print-preview' });
            box.classList.add('dialog-wide');
            const img = document.createElement('img');
            img.src = dataUrl;
            img.alt = t('ui.print.preview_alt');
            img.className = 'print-preview-img';
            body.appendChild(img);
            // No shop name yet (U-89): say where to add it, so the next slip says whose shop it is
            if (!String(AppState.settings?.shopName || '').trim()) {
                const hint = document.createElement('p');
                hint.className = 'notice info print-preview-hint';
                hint.textContent = t('ui.print.add_shop_name');
                body.appendChild(hint);
            }

            const downloadBtn = document.createElement('button');
            downloadBtn.type = 'button';
            downloadBtn.className = 'btn btn-tonal';
            downloadBtn.textContent = t(isNativeApp() ? 'ui.print.share_save' : 'ui.print.download');
            downloadBtn.onclick = async () => {
                // Create a new canvas with padding
                const padding = 20;
                const paddedCanvas = document.createElement('canvas');
                paddedCanvas.width = canvas.width + (padding * 2);
                paddedCanvas.height = canvas.height + (padding * 2);
                
                const paddedCtx = paddedCanvas.getContext('2d');
                paddedCtx.fillStyle = '#FFFFFF';
                paddedCtx.fillRect(0, 0, paddedCanvas.width, paddedCanvas.height);
                paddedCtx.drawImage(canvas, padding, padding);
                
                // Convert canvas to blob for better mobile support
                paddedCanvas.toBlob(async (blob) => {
                    if (!blob) {
                        UIManager.showToast(t('msg.printer.failed_generate_image'), 'error');
                        return;
                    }
                    
                    if (await saveInApp(blob, filename, shareTitle)) return;

                    // Try Web Share API for mobile (allows saving to gallery)
                    if (navigator.share && navigator.canShare && navigator.canShare({ files: [new File([blob], filename, { type: 'image/png' })] })) {
                        try {
                            const file = new File([blob], filename, { type: 'image/png' });
                            await navigator.share({
                                files: [file],
                                title: shareTitle
                            });
                            return;
                        } catch (e) {
                            // User cancelled or share failed, fall through to download
                            if (e.name !== 'AbortError') {
                                console.warn('Share failed, trying download:', e);
                            }
                        }
                    }
                    
                    // Fallback: Create blob URL and download
                    const url = URL.createObjectURL(blob);
                    const link = document.createElement('a');
                    link.href = url;
                    link.download = filename;
                    document.body.appendChild(link);
                    link.click();
                    document.body.removeChild(link);
                    URL.revokeObjectURL(url);
                }, 'image/png');
            };

            const closeBtn = document.createElement('button');
            closeBtn.type = 'button';
            closeBtn.className = 'btn btn-ghost';
            closeBtn.setAttribute('data-dismiss', '');
            closeBtn.textContent = t('ui.common.close');
            const close = () => {
                if (!modal.parentNode) return;
                closeSheet(modal);
                modal.remove();
            };
            closeBtn.onclick = close;
            footer.append(closeBtn, downloadBtn);

            let result = true;
            if (typeof onPrint === 'function') {
                const printBtn = document.createElement('button');
                printBtn.type = 'button';
                printBtn.textContent = t('ui.print.print');
                printBtn.className = 'btn btn-primary print-preview-print-btn';
                footer.appendChild(printBtn);
                result = new Promise((resolve) => {
                    closeBtn.onclick = () => { close(); resolve(false); };
                    printBtn.onclick = async () => {
                        close();
                        try {
                            resolve(await onPrint());
                        } catch (error) {
                            console.error('Print from preview failed:', error);
                            resolve(false);
                        }
                    };
                });
            } else {
                downloadBtn.classList.replace('btn-tonal', 'btn-primary');
            }
            document.body.appendChild(modal);
            openSheet(modal, { focus: closeBtn });
            
            return result;
        } catch (error) {
            console.error('Preview failed:', error);
            UIManager.showToast(t('msg.printer.failed_generate_preview'));
            return false;
        }
    },

    async printExpense(expense) {
        if (await this.ensurePrinter()) {
            const { outcome, error } = await this.runJob(jobKey('expense', expense.id), (job) => loadReceiptDrawing().then(() => this.manager.writeExpense(expense, job)));
            if (outcome === 'printed') {
                UIManager.showToast(t('msg.printer.expense_printed_successfully'));
                return true;
            }
            if (outcome !== 'failed') return false;
            console.error('Bluetooth expense print failed:', error);
            UIManager.showToast(t('msg.printer.print_failed', { message: this.errorText(error) }));
        }
        return await this.showExpensePreview(expense);
    },
    
    async showExpensePreview(expense) {
        try {
            await loadReceiptDrawing();
            // Generate canvas for expense
            const canvas = await this.manager.generateExpenseCanvas(expense);
            
            return this.showImagePreview(canvas, `expense_${expense.id || Date.now()}.png`, t('ui.today.expense'));
        } catch (error) {
            console.error('Failed to show expense preview:', error);
            UIManager.showToast(t('msg.printer.failed_generate_preview_2', { message: friendlyError(error) }));
            return false;
        }
    },

    /**
     * The toast after Save & Print (S-12): the save's own words and, separately, what
     * happened to the print. A receipt only shown as a picture (no printer) or a failed
     * print is never called "printed"; "may have printed" / cancelled leave the last toast.
     * @param {{printed: boolean, report: {outcome?: string, error?: string}, savedText: string, printedText: string}} status
     */
    showSavePrintStatus({ printed, report, savedText, printedText }) {
        if (report?.outcome === 'preview') {
            UIManager.showToast(t('msg.printer.saved_not_printed_preview', { saved: savedText }), 'warning', 6000);
        } else if (report?.outcome === 'failed' && printed !== true) {
            UIManager.showToast(t('msg.printer.saved_not_printed', { saved: savedText, reason: report.error || '' }), 'warning', 6000);
        } else if (printed === true) {
            UIManager.showToast(printedText);
        }
    },

    async printWholesaleSale(saleData, report = {}) {
        // The walk-in name below is in the receipt language; a failed load is reported by printBill
        await loadReceiptDrawing().catch(() => {});
        // Convert sale data to bill format for printing
        const billData = {
            id: saleData.id || Date.now(),
            billNumber: saleData.billNumber,
            customerName: saleData.customerName || t('ui.print.walk_in_customer', undefined, receiptTextLang(receiptLang(this.receipt()), 'head')),
            // the party's phone and UPI ID print under the name (D-123 amended)
            customerPhone: saleData.customerPhone,
            customerUpi: saleData.customerUpi,
            items: saleData.items.map(item => ({
                itemId: item.itemId,
                name: item.name,
                rate: item.rate,
                qty: item.qty || item.quantity,
                total: item.total
            })),
            total: saleData.total,
            saleTotal: saleData.total,
            grandTotal: saleData.total,
            amountPayable: saleData.total,
            totals: {
                billTotal: saleData.total,
                labor: 0,
                payable: saleData.total
            },
            payment: saleData.payment || {
                online: 0,
                cash: 0,
                due: saleData.total
            },
            payments: {
                online: 0,
                cash: 0,
                due: saleData.total
            },
            comments: saleData.comments || '',
            date: saleData.date || new Date().toLocaleString('en-IN'),
            mode: 'sale',
            isPurchase: false
        };

        // Use the standard printBill method
        return await this.printBill(billData, report);
    }
};

PrinterService.manager.link.onChange = () => PrinterService.updateStatus();
PrinterService.manager.link.stopped = localStorage.getItem(STOPPED_KEY) === '1';
PrinterService.manager.link.canConnect = async () => (await PrinterService.bluetoothPermission()) !== 'denied';
PrinterService.manager.link.around = (step, run, info) => PrinterTelemetry.around(step, info, run);

const printerManager = PrinterService.manager;

// Export PrinterService and manager
export { PrinterService, BluetoothPrinterManager, printerManager };
