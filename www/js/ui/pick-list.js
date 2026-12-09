/**
 * @fileoverview The app's own list of values on a box that takes a typed number or a preset (`data-pick-list="<datalist id>"`,
 * the bill's Rate). The box has no `list` attribute, so no browser draws its own list arrow beside the app's chevron
 * (Android WebView did, whatever the CSS said: two arrows). The named datalist stays the list billing.js fills and voice
 * billing reads. A tap on the box opens its presets; typing keeps the number keypad and narrows them; ↑ ↓ pick, Enter
 * fills, Esc closes; a tap on a preset fills it. Styled as the name suggestions (`.party-suggest`, billing.css).
 * @module ui/pick-list
 */

import { formatRupees } from '../utils/money.js';
import { t } from '../i18n/index.js';

/** @type {?{input: HTMLInputElement, list: HTMLUListElement, values: string[], active: number}} */
let current = null;
let filling = false;

const isPickBox = (/** @type {*} */ el) => typeof HTMLInputElement !== 'undefined' && el instanceof HTMLInputElement
    && el.hasAttribute('data-pick-list') && !el.disabled && !el.readOnly;

/**
 * The presets of a box: its datalist's values, each once.
 * @param {HTMLInputElement} input
 * @returns {string[]}
 */
export function presetsOf(input) {
    const datalist = document.getElementById(input.dataset.pickList || '');
    const values = [...(datalist?.querySelectorAll('option') || [])].map(o => String(o.value ?? '').trim()).filter(Boolean);
    return [...new Set(values)];
}

function listOf(input) {
    const id = `${input.id}-picks`;
    let list = /** @type {?HTMLUListElement} */ (document.getElementById(id));
    if (list) return list;
    list = document.createElement('ul');
    list.id = id;
    list.className = 'party-suggest';
    list.setAttribute('role', 'listbox');
    list.hidden = true;
    // Keep the focus (and the keypad) in the box while a preset is tapped
    list.addEventListener('pointerdown', (e) => e.preventDefault());
    list.addEventListener('mousedown', (e) => e.preventDefault());
    list.addEventListener('click', (e) => {
        const li = /** @type {?HTMLElement} */ (/** @type {HTMLElement} */ (e.target).closest('[role="option"]'));
        if (li && current?.list === list) pick(current.values[Number(li.dataset.index)]);
    });
    (input.closest('.field-float') || input.parentElement)?.appendChild(list);
    // A number box is a spinbutton: aria-expanded / aria-autocomplete are not allowed on it, aria-controls is
    input.setAttribute('aria-controls', id);
    return list;
}

/** Close the open list, if any. */
export function closePickList() {
    if (!current) return;
    current.list.hidden = true;
    current.list.replaceChildren();
    current.input.removeAttribute('aria-activedescendant');
    current = null;
}

function setActive(index) {
    if (!current) return;
    current.active = index;
    [...current.list.children].forEach((li, i) => li.setAttribute('aria-selected', String(i === index)));
    if (index >= 0) {
        current.input.setAttribute('aria-activedescendant', `${current.list.id}-${index}`);
        current.list.children[index]?.scrollIntoView?.({ block: 'nearest' });
    } else {
        current.input.removeAttribute('aria-activedescendant');
    }
}

/**
 * Open a box's list: every preset, or those starting with what is typed.
 * @param {HTMLInputElement} input
 * @param {boolean} [narrow] only the presets that start with the box's value
 * @returns {string[]} the presets listed
 */
export function openPickList(input, narrow = false) {
    const typed = narrow ? String(input.value || '').trim() : '';
    const values = presetsOf(input).filter(v => !typed || v.startsWith(typed));
    if (!values.length || (narrow && values.length === 1 && values[0] === typed)) {
        if (current?.input === input) closePickList();
        return [];
    }
    if (current && current.input !== input) closePickList();
    const list = listOf(input);
    list.setAttribute('aria-label', t('ui.billing.rate_presets'));
    list.replaceChildren(...values.map((v, i) => {
        const li = document.createElement('li');
        li.id = `${list.id}-${i}`;
        li.className = 'party-suggest-option';
        li.setAttribute('role', 'option');
        li.setAttribute('aria-selected', 'false');
        li.dataset.index = String(i);
        li.textContent = formatRupees(Number(v), 'rate');
        return li;
    }));
    list.hidden = false;
    current = { input, list, values, active: -1 };
    setActive(-1);
    return values;
}

function pick(value) {
    if (!current || value === undefined) return;
    const { input } = current;
    closePickList();
    // The item's rates were reloaded while the list was open: a rate no longer set is not filled
    if (!presetsOf(input).includes(value)) return;
    input.value = value;
    filling = true;
    try {
        // Bill checks, the line preview and auto-save see the rate as if typed
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
    } finally {
        filling = false;
    }
}

function onKeydown(e) {
    const el = e.target;
    if (!isPickBox(el) || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
    if (current?.input !== el) {
        if (e.key === 'ArrowDown' && openPickList(/** @type {HTMLInputElement} */ (el)).length) {
            e.preventDefault();
            setActive(0);
        }
        return;
    }
    const n = current.values.length;
    if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActive((current.active + 1) % n);
    } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActive(current.active <= 0 ? n - 1 : current.active - 1);
    } else if (e.key === 'Enter' && current.active >= 0) {
        e.preventDefault();
        e.stopPropagation();
        pick(current.values[current.active]);
    } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closePickList();
    } else if (e.key === 'Tab') {
        closePickList();
    }
}

/** Installs the listeners once (document level, so boxes put in later are covered too). */
export function installPickLists() {
    if (typeof document === 'undefined' || document.documentElement.dataset.pickLists) return;
    document.documentElement.dataset.pickLists = '1';
    document.addEventListener('click', (e) => {
        const el = e.target;
        if (!isPickBox(el)) return;
        if (current?.input === el) closePickList();
        else openPickList(/** @type {HTMLInputElement} */ (el));
    });
    document.addEventListener('input', (e) => {
        const el = e.target;
        if (filling || !isPickBox(el) || document.activeElement !== el) return;
        openPickList(/** @type {HTMLInputElement} */ (el), true);
    });
    document.addEventListener('keydown', onKeydown, true);
    document.addEventListener('focusout', (e) => {
        if (current && e.target === current.input) closePickList();
    });
}

installPickLists();
