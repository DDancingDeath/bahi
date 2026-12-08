/**
 * @fileoverview The party ledger as the customer's copy (ST3-SHARE): drawn on A4 pages (canvas), made into a PDF
 * (utils/pdf.js) and sent on WhatsApp. With a phone saved on the party's bills, the Android app opens that chat with
 * the PDF (AppShell.shareFileToWhatsApp); an older APK uses the share sheet. In a browser the PDF is downloaded and
 * WhatsApp opens on that number, or without a number the share sheet sends the file. The number is only used for
 * the link on this phone; it is never put in the statement or sent anywhere else.
 * @module services/statement-share
 */

import { Exporter } from './exporter.js';
import { shellMethod } from '../utils/native-shell.js';
import { openExternal } from '../utils/open-external.js';
import { whatsAppReminderUrl } from '../utils/due-reminder.js';
import { pdfFromJpegs } from '../utils/pdf.js';

/** A4 at 150 dpi: the page picture in px, and the page in pt. */
export const PAGE = Object.freeze({ w: 1240, h: 1754, pw: 595, ph: 842, pad: 80, row: 40, head: 330, headNext: 150, foot: 110 });

/**
 * Rows per page: the first page has the shop / party / balance header, the others only the column header.
 * @param {number} count
 * @param {{first?: number, rest?: number}} [o]
 * @returns {Array<[number, number]>} [start, end) of each page's rows (at least one page)
 */
export function pageSlices(count, { first = Math.floor((PAGE.h - PAGE.head - PAGE.foot) / PAGE.row), rest = Math.floor((PAGE.h - PAGE.headNext - PAGE.foot) / PAGE.row) } = {}) {
    /** @type {Array<[number, number]>} */
    const out = [[0, Math.min(count, first)]];
    for (let at = first; at < count; at += rest) out.push([at, Math.min(count, at + rest)]);
    return out;
}

/**
 * @typedef {{shop: string, title: string, period: string, balance: string, columns: string[],
 *   rows: Array<{cells: string[], strong?: boolean}>, pageLabel: (n: number, of: number) => string}} StatementDoc
 *   cells: date, what, sold / bought, paid, balance (the last three right-aligned)
 */

const FONT = 'system-ui, "Noto Sans Devanagari", "Noto Sans", Arial, sans-serif';

/**
 * The statement on A4 page canvases, black on white.
 * @param {StatementDoc} sd
 * @param {Document} [doc]
 * @returns {HTMLCanvasElement[]}
 */
export function drawStatementPages(sd, doc = document) {
    const slices = pageSlices(sd.rows.length);
    const { w, h, pad, row } = PAGE;
    const right = [860, 1020, w - pad];
    return slices.map(([start, end], i) => {
        const canvas = doc.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('canvas');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = '#111111';
        ctx.textBaseline = 'alphabetic';
        const font = (/** @type {number} */ size, bold = false) => { ctx.font = `${bold ? '600 ' : ''}${size}px ${FONT}`; };
        const fit = (/** @type {string} */ text, /** @type {number} */ max) => {
            let s = String(text ?? '');
            if (ctx.measureText(s).width <= max) return s;
            while (s.length > 1 && ctx.measureText(`${s}…`).width > max) s = s.slice(0, -1);
            return `${s}…`;
        };
        let y = pad;
        if (i === 0) {
            if (sd.shop) { font(40, true); y += 40; ctx.fillText(fit(sd.shop, w - 2 * pad), pad, y); y += 16; }
            font(30, true); y += 34; ctx.fillText(fit(sd.title, w - 2 * pad), pad, y);
            font(24); y += 38; ctx.fillText(fit(sd.period, w - 2 * pad), pad, y);
            font(30, true); y += 52; ctx.fillText(fit(sd.balance, w - 2 * pad), pad, y);
            y = Math.max(y + 40, PAGE.head - row);
        } else {
            y = PAGE.headNext - row;
        }
        const line = (/** @type {string[]} */ cells, bold = false) => {
            font(22, bold);
            ctx.textAlign = 'left';
            ctx.fillText(fit(cells[0], 190), pad, y);
            ctx.fillText(fit(cells[1], 380), pad + 210, y);
            ctx.textAlign = 'right';
            [2, 3, 4].forEach((c, k) => ctx.fillText(fit(cells[c], 150), right[k], y));
            ctx.textAlign = 'left';
        };
        const rule = (/** @type {number} */ at) => { ctx.fillRect(pad, at, w - 2 * pad, 1); };
        line(sd.columns, true);
        rule(y + 12);
        y += row;
        sd.rows.slice(start, end).forEach(r => {
            line(r.cells, !!r.strong);
            rule(y + 12);
            y += row;
        });
        font(18);
        ctx.fillStyle = '#555555';
        ctx.textAlign = 'right';
        ctx.fillText(sd.pageLabel(i + 1, slices.length), w - pad, h - pad / 2);
        ctx.textAlign = 'left';
        return canvas;
    });
}

/**
 * The statement as a PDF (A4 pages).
 * @param {StatementDoc} sd
 * @param {Document} [doc]
 * @returns {Blob}
 */
export function statementPdf(sd, doc = document) {
    const pages = drawStatementPages(sd, doc).map(c => {
        const bin = atob(c.toDataURL('image/jpeg', 0.85).split(',')[1] || '');
        return { jpeg: Uint8Array.from(bin, ch => ch.charCodeAt(0)), w: c.width, h: c.height, pw: PAGE.pw, ph: PAGE.ph };
    });
    return new Blob([pdfFromJpegs(pages)], { type: 'application/pdf' });
}

/** Android app: the file in the app's cache (one at a time); its file:// uri. */
async function writeCache(win, blob, filename) {
    const { Filesystem } = win.Capacitor.Plugins;
    const data = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
    });
    await Filesystem.rmdir({ path: 'exports', directory: 'CACHE', recursive: true }).catch(() => {});
    const { uri } = await Filesystem.writeFile({ path: `exports/${filename}`, data, directory: 'CACHE', recursive: true });
    return uri;
}

/**
 * Sends the statement PDF on WhatsApp, to `phone` when there is one.
 * @param {{blob: Blob, filename: string, phone?: string, caption: string, win?: any}} o
 *   phone: country code + number (normalizePhone), '' when none; caption: a short text with the PDF
 * @returns {Promise<boolean>} false when the person cancelled the share sheet
 */
export async function shareStatementPdf({ blob, filename, phone = '', caption, win = window }) {
    if (win.Capacitor?.isNativePlatform?.()) {
        const direct = shellMethod('shareFileToWhatsApp', win);
        if (direct && win.Capacitor.Plugins?.Filesystem?.writeFile) {
            try {
                const uri = await writeCache(win, blob, filename);
                const res = await direct({ uri, text: caption, phone, type: 'application/pdf' });
                if (res?.opened) return true;
            } catch (e) {
                // An APK without the method, or no WhatsApp: the share sheet below
                console.warn('Statement: WhatsApp share not opened:', e?.message || e);
            }
        }
        return Exporter.saveBlob(blob, filename, { title: caption.split('\n')[0] || filename });
    }
    if (!phone && typeof File !== 'undefined' && win.navigator?.canShare) {
        const file = new File([blob], filename, { type: 'application/pdf' });
        if (win.navigator.canShare({ files: [file] })) {
            try {
                await win.navigator.share({ files: [file], text: caption });
                return true;
            } catch (e) {
                if (e?.name === 'AbortError') return false;
                console.warn('Statement: share failed, downloading instead:', e?.message || e);
            }
        }
    }
    await Exporter.saveBlob(blob, filename, { shareFirst: false });
    openExternal(whatsAppReminderUrl(caption, phone), win);
    return true;
}
