// @ts-check
/**
 * @fileoverview A PDF of JPEG pages, one picture per page, with no library: catalog, pages,
 * then per page its page object, image XObject and content stream. Pure: no DOM.
 * @module utils/pdf
 */

/**
 * @param {Array<{jpeg: Uint8Array, w: number, h: number, pw?: number, ph?: number}>} pages
 *   w × h the picture in px; pw × ph the page in pt (default the picture at 0.75 pt per px)
 * @returns {Uint8Array}
 */
export function pdfFromJpegs(pages) {
    /** @type {Uint8Array[]} */
    const parts = [];
    /** @type {number[]} */
    const offsets = [];
    let len = 0;
    const push = (/** @type {string|Uint8Array} */ x) => {
        const b = typeof x === 'string' ? Uint8Array.from(x, ch => ch.charCodeAt(0)) : x;
        parts.push(b);
        len += b.length;
    };
    const obj = (/** @type {number} */ n, /** @type {Array<string|Uint8Array>} */ ...body) => {
        offsets[n] = len;
        push(`${n} 0 obj\n`);
        body.forEach(push);
        push('\nendobj\n');
    };
    const pageNo = (/** @type {number} */ i) => 3 + i * 3;
    push('%PDF-1.4\n');
    obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
    obj(2, `<< /Type /Pages /Kids [${pages.map((_, i) => `${pageNo(i)} 0 R`).join(' ')}] /Count ${pages.length} >>`);
    pages.forEach((p, i) => {
        const n = pageNo(i);
        const pw = Math.round(p.pw ?? p.w * 0.75);
        const ph = Math.round(p.ph ?? p.h * 0.75);
        const draw = `q ${pw} 0 0 ${ph} 0 0 cm /Im0 Do Q`;
        obj(n, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] /Resources << /XObject << /Im0 ${n + 1} 0 R >> >> /Contents ${n + 2} 0 R >>`);
        obj(n + 1, `<< /Type /XObject /Subtype /Image /Width ${p.w} /Height ${p.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>\nstream\n`, p.jpeg, '\nendstream');
        obj(n + 2, `<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`);
    });
    const count = 3 + pages.length * 3;
    const xref = len;
    push(`xref\n0 ${count}\n0000000000 65535 f \n${Array.from({ length: count - 1 }, (_, i) => `${String(offsets[i + 1]).padStart(10, '0')} 00000 n \n`).join('')}`);
    push(`trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
    const out = new Uint8Array(len);
    let at = 0;
    parts.forEach(p => { out.set(p, at); at += p.length; });
    return out;
}
