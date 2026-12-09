/**
 * @fileoverview A page's form in a bottom sheet (a dialog from 600 px wide), D-063: the page draws its form as
 * before, then sheetForm() moves that element into the sheet, so the form keeps its ids, handlers and checks.
 * The form's Cancel button carries `data-dismiss`: Esc, Back and a tap outside press it (keyboard-shortcuts.js
 * closeTopDialog), and the page's own cancel then draws no form, which closes the sheet.
 * @module ui/form-sheet
 */

import { buildSheet, openSheet, closeSheet } from './ui-manager.js';

/** @type {Map<string, {overlay: HTMLDivElement, box: HTMLDivElement, body: HTMLDivElement}>} */
const sheets = new Map();

function sheetFor(key) {
    let s = sheets.get(key);
    if (s && s.overlay.isConnected) return s;
    const built = buildSheet({ labelId: `${key}SheetTitle`, title: '', className: 'form-sheet' });
    built.overlay.id = `${key}Sheet`;
    // The form's own heading names the sheet; the built title and action row stay out
    built.title.remove();
    built.footer.remove();
    document.body.appendChild(built.overlay);
    s = { overlay: built.overlay, box: built.box, body: built.body };
    sheets.set(key, s);
    return s;
}

/**
 * Shows `form` (already drawn by the page) in the page's sheet, or closes the sheet when there is no form.
 * @param {string} key one sheet per page (its id is `<key>Sheet`)
 * @param {?HTMLElement} form
 * @returns {?HTMLElement} the sheet's overlay while it shows a form
 */
export function sheetForm(key, form) {
    if (!form) {
        closeFormSheet(key);
        return null;
    }
    const s = sheetFor(key);
    const heading = form.querySelector('h2, h3');
    if (heading) {
        if (!heading.id) heading.id = `${key}SheetTitle`;
        s.box.setAttribute('aria-labelledby', heading.id);
    }
    s.body.replaceChildren(form);
    if (!s.overlay.classList.contains('active')) openSheet(s.overlay);
    return s.overlay;
}

/**
 * Closes the page's sheet (a save, Cancel, the page left) and drops the form it held.
 * @param {string} key
 */
export function closeFormSheet(key) {
    const s = sheets.get(key);
    if (!s) return;
    if (s.overlay.classList.contains('active')) closeSheet(s.overlay);
    s.body.replaceChildren();
}
