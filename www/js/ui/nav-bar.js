/**
 * @fileoverview The bottom bar the person chose (D-080): draws the phone bar's 4 pages (More stays
 * last), puts the same pages first in the side menu (desktop sidebar order; the phone's More leaves them
 * out) and runs Settings › Bottom bar: reorder by drag or ▲▼, add from a sheet, remove, reset, and the
 * owner's "Set as shop default". Which pages: utils/nav-bar.js; who may open them: utils/role-access.js.
 * @module ui/nav-bar
 */

import { AppState } from '../utils/state.js';
import { canOpenPage } from '../utils/role-access.js';
import { addablePages, encodeNavBar, moveInBar, navPage, resolveNavBar } from '../utils/nav-bar.js';
import { t, LANG_CHANGE_EVENT } from '../i18n/index.js';
import { BottomNav } from './bottom-nav.js';
import { UIManager, openSheet, closeSheet } from './ui-manager.js';
import { writeErrorKey } from '../utils/write-conflict.js';

const SAVE_DELAY_MS = 700;

/** The side-menu link that opens a page (its icon is copied onto the bar and the settings rows). */
const menuLink = (route) => /** @type {?HTMLAnchorElement} */ (document.querySelector(`.nav-menu a[data-onclick*="showTab('${route}'"]`));

/** @param {string} id @param {string} [extra] */
function pageIcon(id, extra = '') {
    const page = navPage(id);
    const svg = page && menuLink(page.route)?.querySelector('svg');
    if (!svg) return null;
    const copy = /** @type {SVGElement} */ (svg.cloneNode(true));
    if (extra) copy.classList.add(extra);
    return copy;
}

/**
 * @param {string} tag
 * @param {Object<string, string>} [attrs]
 * @param {Array<?Node|string>} [kids]
 */
function el(tag, attrs = {}, kids = []) {
    const n = document.createElement(tag);
    Object.entries(attrs).forEach(([k, v]) => n.setAttribute(k, v));
    kids.forEach(k => { if (k) n.append(k); });
    return n;
}

/** A copy of one of Settings' icons (templates/settings.html #navBarIcons). */
function iconCopy(name) {
    const tpl = /** @type {?HTMLTemplateElement} */ (document.getElementById('navBarIcons'));
    const svg = tpl?.content.querySelector(`[data-icon="${name}"]`);
    return svg ? /** @type {Element} */ (svg.cloneNode(true)) : null;
}

export const NavBarManager = {
    /** @type {?string} the person's own bar (users/{uid}.navBar); null: none */
    own: null,
    /** @type {?string} the shop default (settings/app.navBar); null: none */
    shopDefault: null,

    /**
     * What the profile and settings/app hold (at sign-in, after the settings/app read); apply() draws it.
     * @param {{own?: *, shopDefault?: *}} stored
     */
    useStored(stored) {
        if ('own' in stored) this.own = typeof stored.own === 'string' ? stored.own : null;
        if ('shopDefault' in stored) this.shopDefault = typeof stored.shopDefault === 'string' ? stored.shopDefault : null;
    },

    saveTimer: 0,
    /** @type {?Map<Element, {parent: Element, at: number}>} where each menu link was in the template */
    homes: null,

    /** @param {string} id */
    canOpen(id) {
        const page = navPage(id);
        return !!page && canOpenPage(id, AppState.userRole, AppState.settings?.roleAccess);
    },

    /** The bar in use: the person's own choice, the shop default, else Billing · Today · History · Items. */
    current() {
        return resolveNavBar({ own: this.own, shopDefault: this.shopDefault, canOpen: (id) => this.canOpen(id) });
    },

    /** Draws the bar and the menu order for the person and their access (also after Roles & access change). */
    apply() {
        const tabs = this.current();
        BottomNav.tabs = tabs;
        this.drawBar(tabs);
        this.orderMenu(tabs);
        BottomNav.markActive(document.querySelector('.tab.active')?.id);
        this.render();
    },

    /** @param {string[]} tabs */
    drawBar(tabs) {
        const bar = document.getElementById('bottomNav');
        if (!bar) return;
        const shown = [...bar.querySelectorAll('.bottom-nav-item[data-tab]:not([data-tab="more"])')];
        if (shown.map(a => a.getAttribute('data-tab')).join() === tabs.join()) return;
        shown.forEach(a => a.remove());
        const before = bar.querySelector('.bottom-nav-item[data-rent-bar], .bottom-nav-item[data-tab="more"]');
        tabs.forEach(id => {
            const page = /** @type {import('../utils/nav-bar.js').NavPage} */ (navPage(id));
            const key = page.short || page.label;
            const label = el('span', { class: 'bottom-nav-label', 'data-i18n': key }, [t(key)]);
            const item = el('a', { href: '#', class: 'bottom-nav-item', 'data-tab': id, 'data-onclick': `nav.showTab('${page.route}', event)` },
                [el('span', { class: 'bottom-nav-icon', 'aria-hidden': 'true' }, [pageIcon(id, 'i-lg')]), label]);
            bar.insertBefore(item, before);
        });
    },

    /** The bar's pages first in the side menu, in the bar's order (desktop); the rest where the template has them. */
    orderMenu(tabs) {
        const links = [...document.querySelectorAll('.nav-menu .nav-group:not([data-biz]) a[data-onclick]')];
        if (!links.length) return;
        if (!this.homes || ![...this.homes.keys()].every(a => a.isConnected)) {
            this.homes = new Map(links.map((a, at) => [a, { parent: /** @type {Element} */ (a.parentElement), at }]));
        }
        [...this.homes.entries()].sort((a, b) => a[1].at - b[1].at).forEach(([a, home]) => {
            home.parent.append(a);
            a.removeAttribute('data-bar');
        });
        const first = document.querySelector('.nav-menu .nav-group:not([data-biz])');
        const title = first?.querySelector('.nav-group-title');
        if (!first) return;
        [...tabs].reverse().forEach(id => {
            const link = menuLink(/** @type {*} */ (navPage(id)).route);
            if (!link) return;
            link.setAttribute('data-bar', '');
            first.insertBefore(link, title ? title.nextSibling : first.firstChild);
        });
    },

    // ---- Settings › Bottom bar ----

    /** The list shown in Settings: the bar in use. */
    shown() {
        return this.current();
    },

    /** Draws the settings list (one row per page, then More), the Add button and the owner's shop default. */
    render() {
        const list = document.getElementById('navBarList');
        if (!list) return;
        const bar = this.shown();
        const rows = bar.map((id, i) => {
            const page = /** @type {import('../utils/nav-bar.js').NavPage} */ (navPage(id));
            const name = t(page.label);
            const btn = (svg, action, label, off) => {
                const b = el('button', { type: 'button', class: 'btn btn-ghost btn-icon', 'data-onclick': action, 'aria-label': `${label}: ${name}` }, [svg]);
                if (off) /** @type {HTMLButtonElement} */ (b).disabled = true;
                return b;
            };
            return el('li', { class: 'row navbar-slot', 'data-id': id }, [
                el('button', { type: 'button', class: 'btn btn-ghost btn-icon navbar-grip', 'aria-label': `${t('ui.navbar.drag')}: ${name}`, 'data-i': String(i) }, [iconCopy('grip')]),
                el('span', { class: 'lead-icon' }, [pageIcon(id)]),
                el('span', { class: 'row-main' }, [el('span', { class: 'row-title' }, [name])]),
                btn(iconCopy('up'), `navBar.move(${i}, -1)`, t('ui.navbar.up'), i === 0),
                btn(iconCopy('down'), `navBar.move(${i}, 1)`, t('ui.navbar.down'), i === bar.length - 1),
                btn(iconCopy('remove'), `navBar.remove(${i})`, t('ui.navbar.remove'), bar.length === 1)
            ]);
        });
        const more = el('li', { class: 'row navbar-slot navbar-fixed' }, [
            el('span', { class: 'navbar-grip-space', 'aria-hidden': 'true' }),
            el('span', { class: 'lead-icon' }, [iconCopy('more')]),
            el('span', { class: 'row-main' }, [el('span', { class: 'row-title' }, [t('ui.nav.more')]), el('span', { class: 'row-meta' }, [t('ui.navbar.more_fixed')])]),
            iconCopy('fixed')
        ]);
        list.replaceChildren(...rows, more);
        this.bindDrag(list);
        const add = /** @type {?HTMLButtonElement} */ (document.getElementById('navBarAdd'));
        if (add) add.disabled = bar.length >= 4 || !addablePages(bar, (id) => this.canOpen(id)).length;
        const shop = document.getElementById('navBarShopDefault');
        if (shop) shop.hidden = AppState.userRole !== 'owner';
    },

    /** Saves the edited list on the person's profile (a short pause first, so ▲▼▲ is one write) and shows it at once. */
    use(bar) {
        this.own = encodeNavBar(bar);
        this.apply();
        clearTimeout(this.saveTimer);
        const text = this.own;
        const uid = AppState.currentUser?.uid;
        this.saveTimer = setTimeout(() => this.persist(text, uid), SAVE_DELAY_MS);
    },

    /**
     * @param {?string} text null: the field is removed (back to the default)
     * @param {string} [uid] whose profile (the person signed in when the change was made)
     */
    persist(text, uid = AppState.currentUser?.uid) {
        if (!uid || !this.saveOwn) return Promise.resolve();
        return this.saveOwn(uid, text).catch((/** @type {*} */ e) => {
            console.warn('Bottom bar not saved:', e?.code || e);
            UIManager.showToast(t('msg.navbar.not_saved'), 'error');
        });
    },

    /** @param {number} i @param {number} step -1 up, 1 down */
    move(i, step) {
        const bar = this.shown();
        const to = i + step;
        if (to < 0 || to >= bar.length) return;
        this.use(moveInBar(bar, i, to));
        /** @type {?HTMLElement} */ (document.querySelector(`#navBarList li:nth-child(${to + 1}) [data-onclick^="navBar.move(${to}, ${step}"]`)
            || document.querySelector(`#navBarList li:nth-child(${to + 1}) .navbar-grip`))?.focus();
    },

    /** @param {number} i */
    remove(i) {
        const bar = this.shown();
        if (bar.length <= 1) return;
        this.use(bar.filter((_, k) => k !== i));
        /** @type {?HTMLElement} */ (document.getElementById('navBarAdd'))?.focus();
    },

    openPicker() {
        const sheet = document.getElementById('navBarPicker');
        const box = document.getElementById('navBarPickList');
        if (!sheet || !box) return;
        const bar = this.shown();
        if (bar.length >= 4) return;
        box.replaceChildren(...addablePages(bar, (id) => this.canOpen(id)).map(id => el('button',
            { type: 'button', class: 'row', 'data-onclick': `navBar.add('${id}')` },
            [el('span', { class: 'lead-icon' }, [pageIcon(id)]), el('span', { class: 'row-main' }, [el('span', { class: 'row-title' }, [t(/** @type {*} */ (navPage(id)).label)])])])));
        openSheet(sheet, { focus: /** @type {?HTMLElement} */ (box.querySelector('button')) });
    },

    closePicker() {
        closeSheet(document.getElementById('navBarPicker'));
    },

    /** @param {string} id */
    add(id) {
        const bar = this.shown();
        this.closePicker();
        if (bar.includes(id) || bar.length >= 4 || !this.canOpen(id)) return;
        this.use([...bar, id]);
    },

    /** Back to the shop default (or Billing · Today · History · Items): the person's own choice is removed. */
    reset() {
        clearTimeout(this.saveTimer);
        this.own = null;
        this.apply();
        this.persist(null);
        UIManager.showToast(t('msg.navbar.reset_done'));
    },

    /** Owner: this list becomes the bar of everyone who has not chosen their own (settings/app.navBar). */
    async setShopDefault() {
        if (AppState.userRole !== 'owner' || !this.saveShop) return;
        const text = encodeNavBar(this.shown());
        try {
            await this.saveShop(text);
            this.shopDefault = text;
            this.apply();
            UIManager.showToast(t('msg.navbar.shop_default_saved'));
        } catch (/** @type {*} */ e) {
            console.warn('Shop default bar not saved:', e?.code || e);
            const key = writeErrorKey(e, 'msg.navbar.not_saved');
            UIManager.showToast(t(key), 'error');
        }
    },

    /**
     * Drag a row by its handle (mouse or finger); Arrow up / down on the handle moves it too.
     * @param {HTMLElement} list
     */
    bindDrag(list) {
        if (list.dataset.dragBound) return;
        list.dataset.dragBound = '1';
        list.addEventListener('keydown', (e) => {
            const grip = /** @type {?HTMLElement} */ (/** @type {Element} */ (e.target).closest?.('.navbar-grip'));
            if (!grip || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
            e.preventDefault();
            const i = Number(grip.dataset.i);
            const to = i + (e.key === 'ArrowUp' ? -1 : 1);
            if (to < 0 || to >= this.shown().length) return;
            this.use(moveInBar(this.shown(), i, to));
            /** @type {?HTMLElement} */ (list.querySelector(`li:nth-child(${to + 1}) .navbar-grip`))?.focus();
        });
        list.addEventListener('pointerdown', (e) => {
            const grip = /** @type {?HTMLElement} */ (/** @type {Element} */ (e.target).closest?.('.navbar-grip'));
            const row = /** @type {?HTMLElement} */ (grip?.closest('li'));
            if (!grip || !row || e.button > 0) return;
            e.preventDefault();
            grip.setPointerCapture?.(e.pointerId);
            const from = Number(grip.dataset.i);
            row.classList.add('dragging');
            const more = list.querySelector('.navbar-fixed');
            const onMove = (/** @type {PointerEvent} */ ev) => {
                const others = [...list.querySelectorAll('li[data-id]')].filter(r => r !== row);
                const at = others.filter(r => { const b = r.getBoundingClientRect(); return ev.clientY > b.top + b.height / 2; }).length;
                const ref = others[at] || more;
                if (ref !== row.nextElementSibling) list.insertBefore(row, ref);
            };
            const onUp = () => {
                grip.removeEventListener('pointermove', onMove);
                grip.removeEventListener('pointerup', onUp);
                grip.removeEventListener('pointercancel', onUp);
                row.classList.remove('dragging');
                const order = [...list.querySelectorAll('li[data-id]')].map(r => /** @type {string} */ (r.getAttribute('data-id')));
                const to = order.indexOf(/** @type {string} */ (row.getAttribute('data-id')));
                if (to !== from) this.use(order);
                else this.render();
            };
            grip.addEventListener('pointermove', onMove);
            grip.addEventListener('pointerup', onUp);
            grip.addEventListener('pointercancel', onUp);
        });
    },

    /**
     * Wires the writes (the module stays free of Firestore).
     * @param {{saveOwn?: function(string, ?string): Promise<*>, saveShop?: function(string): Promise<*>}} deps
     */
    init(deps = {}) {
        Object.assign(this, deps);
        if (this.bound) return;
        this.bound = true;
        window.addEventListener(LANG_CHANGE_EVENT, () => this.render());
    },

    bound: false,

    /** @type {?function(string, ?string): Promise<*>} */
    saveOwn: null,
    /** @type {?function(string): Promise<*>} */
    saveShop: null
};
