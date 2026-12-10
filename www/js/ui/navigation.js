// -------------------- NAVIGATION AND TAB MANAGEMENT --------------------

import { UIManager } from './ui-manager.js';
import { AppState } from '../utils/state.js';
import { canOpenTab, canOpenPage, canOpenSection, roleMayOpenTab, SECTION_TABS } from '../utils/role-access.js';
import { t } from '../i18n/index.js';
import { closeTopDialog, trapFocus } from '../utils/keyboard-shortcuts.js';
import { TemplateLoader } from '../utils/template-loader.js';
import { MENU } from './menus.js';
import { aadhatBlocks } from './person-areas.js';

export { trapFocus };

/** Below the desktop width the side menu is a modal bottom sheet (redesign 4.1). */
const isSheet = () => typeof window === 'undefined' || !window.matchMedia || !window.matchMedia('(min-width: 1024px)').matches;

const shown = (el) => !!el && el.isConnected && el.getClientRects().length > 0;

/** The shop's own name under the Bahi mark in the More sheet / sidebar head (U-90); hidden while it has none. */
export function showShopName() {
    const el = document.getElementById('navShopName');
    if (!el) return;
    const name = String(AppState.settings?.shopName || '').trim();
    el.textContent = name;
    el.hidden = !name;
}

/**
 * Focus back after the sheet closes: what opened it if it still shows, else the opener showing now
 * (switching business swaps More for the bar's menu button), else the page title.
 */
function focusOpener(prev) {
    const target = [prev, ...document.querySelectorAll('.bottom-nav-item[data-tab="more"], .app-bar .hamburger')].find(shown)
        || document.getElementById('appBarTitle');
    target?.focus?.({ preventScroll: true });
}

// Routes: every id that showTab() accepts besides plain page ids (the .tab element id).
//   tab     page element to show            section  sub-view handed to the page (see showTabFromNav)
//   needs   extra TAB_ROLES/TAB_PERMISSIONS id   id   canonical id kept in history (aliases / old ids)
//   nav     side-nav link to highlight (default: tab)
//   parent  route a sub-page's Back returns to (history gets it beneath the sub-page)
// To add a page's sub-routes, add one group below (one group per page)
// and open the section for that page in showTabFromNav.
const ROUTES = Object.freeze({
    // Rates page (the items list). Old id: items.
    rates: { tab: 'items', nav: 'rates' },
    items: { tab: 'items', nav: 'rates', id: 'rates' },

    // Old pages (redesign phase 5): Finance → Money, Reports → Statements, Analytics → Insights.
    finance: { tab: 'money', id: 'money' },
    reports: { tab: 'statements', id: 'statements' },
    analytics: { tab: 'insights', id: 'insights' },

    // Insights (D-052): Items and Parties; an item's page (its rate chart, kg bought and sold) and a party's page.
    // Their ‹ returns to the list. To do moved to Today › Needs attention; Seasons, Rate trends and Product
    // traffic to the item page (its rate chart: owner/manager, 'rate-trends'): their old ids open the item page
    // (the list when no item is chosen).
    'insights-item': { tab: 'insights', section: 'item', needs: 'rate-trends' },
    'insights-party': { tab: 'insights', section: 'party' },
    'insights-actions': { tab: 'day', id: 'day', nav: 'day' },
    'insights-seasons': { tab: 'insights', section: 'items', id: 'insights-items' },
    'insights-trends': { tab: 'insights', section: 'item', needs: 'rate-trends', id: 'insights-item' },
    'insights-traffic': { tab: 'insights', section: 'item', needs: 'rate-trends', id: 'insights-item' },
    'reports-trends': { tab: 'insights', section: 'item', needs: 'rate-trends', id: 'insights-item' },
    'reports-traffic': { tab: 'insights', section: 'item', needs: 'rate-trends', id: 'insights-item' },
    'rate-trends': { tab: 'insights', section: 'item', needs: 'rate-trends', id: 'insights-item' },
    'rates-trends': { tab: 'insights', section: 'item', needs: 'rate-trends', id: 'insights-item' },
    'rates-traffic': { tab: 'insights', section: 'item', needs: 'rate-trends', id: 'insights-item' },

    // Wholesale's old History and Outstanding tabs (F14) open History and Outstanding with the Wholesale filter.
    'wholesale-history': { tab: 'history', section: 'wholesale', needs: 'wholesale-sales', nav: 'history' },
    'wholesale-outstanding': { tab: 'due', section: 'wholesale', needs: 'wholesale-sales', nav: 'due' },
    // Today's bills row: History on Today for this visit only
    'history-today': { tab: 'history', section: 'today', nav: 'history' },

    // Settings groups (sub-pages of the Settings list; parent: Back returns there). Aadhat = internal 'shop'.
    // Old ids: settings-common (the list), settings-roles (Team), settings-aadhat and admin-configure (Aadhat).
    'settings-appearance': { tab: 'settings', section: 'appearance', parent: 'settings' },
    'settings-bar': { tab: 'settings', section: 'bar', parent: 'settings' },
    'settings-notifications': { tab: 'settings', section: 'notifications', parent: 'settings' },
    'settings-updates': { tab: 'settings', section: 'updates', parent: 'settings' },
    'settings-printing': { tab: 'settings', section: 'printing', parent: 'settings' },
    'settings-billing': { tab: 'settings', section: 'billing', parent: 'settings' },
    'settings-shop': { tab: 'settings', section: 'shop', parent: 'settings' },
    'settings-rentals': { tab: 'settings', section: 'rentals', parent: 'settings' },
    'settings-team': { tab: 'settings', section: 'team', parent: 'settings' },
    'settings-help': { tab: 'settings', section: 'help', parent: 'settings' },
    'settings-common': { tab: 'settings', id: 'settings' },
    'settings-roles': { tab: 'settings', section: 'team', id: 'settings-team' },
    'settings-aadhat': { tab: 'settings', section: 'shop', id: 'settings-shop' },
    'admin-configure': { tab: 'settings', section: 'shop', id: 'settings-shop' },
    // D-088: Notifications and App updates left Help & about
    'settings-notify': { tab: 'settings', section: 'notifications', id: 'settings-notifications' },
    'settings-app-updates': { tab: 'settings', section: 'updates', id: 'settings-updates' },

    // One Cash screen (U-32): Today › Cash. The old Cash page route (Money's cash drawer link) opens it.
    'day-cash': { tab: 'day', section: 'cash', nav: 'day' },
    'cash-management': { tab: 'day', section: 'cash', id: 'day-cash', nav: 'day' },

    // Ask (#88) replaced the unused Chat page.
    chat: { tab: 'ask', id: 'ask' },

    // Statements keeps only its own documents (D-044): the day book prints from History, an item's
    // stock history is on its sheet in Items & rates. Old links open those pages.
    'statements-day': { tab: 'history', id: 'history', nav: 'history' },
    'statements-item': { tab: 'items', nav: 'rates', id: 'rates' }
});

// Money / Insights / Statements (redesign): '<page>-<section>' opens a section, e.g. 'money-inout' (In & out; 'money-cash' opens its Money in and out).
const SECTION_PAGES = Object.freeze({
    money: ['profit', 'cash', 'spending', 'inout', 'labour', 'worth'],
    insights: ['items', 'parties'],
    statements: ['month', 'fy', 'party', 'export', 'csv', 'accountant']
});

function sectionRoute(tabId) {
    const [page, ...rest] = String(tabId).split('-');
    const sections = SECTION_PAGES[page];
    if (!sections) return null;
    const section = rest.join('-');
    if (!section) return { id: page, tab: page, section: null, needs: null, nav: page };
    return sections.includes(section) ? { id: tabId, tab: page, section, needs: SECTION_TABS[`${page}:${section}`] || null, nav: page } : null;
}

/** Route id -> { id (canonical), tab (page element id), section, needs (extra page permission), nav (side-nav link id) }. */
function resolveRoute(tabId) {
    const s = sectionRoute(tabId);
    if (s) return s;
    const old = String(tabId).match(/^(finance|reports|analytics)-/);
    const r = ROUTES[tabId] || (old && ROUTES[old[1]]);
    if (!r) return { id: tabId, tab: tabId, section: null, needs: null, nav: tabId };
    return { id: r.id || tabId, tab: r.tab, section: r.section || null, needs: r.needs || null, nav: r.nav || r.tab };
}

/** 'page' when the page itself is refused, 'section' when only the route's extra permission is, else null. */
function refusal(route) {
    // Aadhat off for this person (D-086): only Rentals and Settings
    if (aadhatBlocks(route.tab)) return 'page';
    const raw = AppState.settings?.roleAccess;
    if (!canOpenPage(route.tab, AppState.userRole, raw)) return 'page';
    if (route.section && !canOpenSection(route.tab, route.section, AppState.userRole, raw)) return 'section';
    if (route.needs && !canOpenTab(route.needs, AppState.userRole, raw)) return 'section';
    return null;
}

/** The role's built-in level allows the page and the route's extra permission. */
function roleMayOpenRoute(route) {
    return roleMayOpenTab(route.tab, AppState.userRole) && (!route.needs || roleMayOpenTab(route.needs, AppState.userRole));
}

/** @type {Array<() => boolean>} */
const unsavedBillChecks = [];
/** Bill editors say here whether they hold a bill with lines: Back on home and closing the page ask before leaving it. */
export function onUnsavedBillCheck(check) {
    unsavedBillChecks.push(check);
}
export const billInProgress = () => unsavedBillChecks.some(check => check());

const NavigationManager = {
    isMenuOpen() {
        const sideNav = document.querySelector('.side-nav');
        return !!sideNav && sideNav.classList.contains('active');
    },

    setMenuOpen(open) {
        const sideNav = document.querySelector('.side-nav');
        const overlay = document.querySelector('.nav-scrim');
        const wasOpen = this.isMenuOpen();
        if (sideNav) sideNav.classList.toggle('active', open);
        if (overlay) overlay.classList.toggle('active', open);
        if (open) showShopName();
        document.querySelectorAll('.bottom-nav-item[data-tab="more"], .app-bar .hamburger').forEach(b => b.setAttribute('aria-expanded', String(!!open)));
        if (!sideNav || open === wasOpen || !isSheet()) return;
        // Phone: the menu is a modal bottom sheet (redesign 4.1); focus goes in, and back to what opened it
        if (open) {
            this.menuReturn = document.activeElement;
            sideNav.setAttribute('role', 'dialog');
            sideNav.setAttribute('aria-modal', 'true');
            sideNav.setAttribute('aria-label', t('ui.nav.menu'));
            sideNav.querySelector('.nav-close')?.focus({ preventScroll: true });
        } else {
            sideNav.removeAttribute('role');
            sideNav.removeAttribute('aria-modal');
            sideNav.removeAttribute('aria-label');
            if (sideNav.contains(document.activeElement)) focusOpener(this.menuReturn);
            this.menuReturn = null;
        }
    },

    openMenu() {
        this.setMenuOpen(true);
        UIManager.hapticFeedback('light');
    },

    closeMenu() {
        if (!this.isMenuOpen()) return;
        this.setMenuOpen(false);
        UIManager.hapticFeedback('light');
    },

    // Toggle side navigation menu
    toggleMenu() {
        if (this.isMenuOpen()) this.closeMenu(); else this.openMenu();
    },

    // Close the drawer on overlay tap, Esc, or a left swipe on the drawer.
    // Safe to call more than once; listeners are only attached once.
    initMenuDismiss() {
        const overlay = document.querySelector('.nav-scrim');
        if (overlay && !overlay.dataset.dismissBound) {
            overlay.dataset.dismissBound = '1';
            overlay.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                this.closeMenu();
            });
        }

        if (!document.__aadhatNavEscBound) {
            document.__aadhatNavEscBound = true;
            document.addEventListener('keydown', (e) => {
                if (e.key === 'Escape' && this.isMenuOpen()) {
                    e.preventDefault();
                    this.closeMenu();
                } else if (e.key === 'Tab' && this.isMenuOpen() && isSheet()) {
                    trapFocus(e, document.querySelector('.side-nav'));
                }
            });
        }

        const sideNav = document.querySelector('.side-nav');
        if (sideNav && !sideNav.dataset.swipeBound) {
            sideNav.dataset.swipeBound = '1';
            let startX = null;
            let startY = null;
            let atTop = false;
            sideNav.addEventListener('touchstart', (e) => {
                const t = e.touches && e.touches[0];
                startX = t ? t.clientX : null;
                startY = t ? t.clientY : null;
                atTop = sideNav.scrollTop <= 0 && (sideNav.querySelector('.nav-menu')?.scrollTop || 0) <= 0;
            }, { passive: true });
            sideNav.addEventListener('touchend', (e) => {
                const t = e.changedTouches && e.changedTouches[0];
                if (!t || startX === null) return;
                const dx = t.clientX - startX;
                const dy = t.clientY - startY;
                startX = null;
                // The sheet closes on a swipe down from its top
                if (atTop && dy > 60 && dy > Math.abs(dx) * 1.5) this.closeMenu();
            }, { passive: true });
        }
    },

    // Highlight the side-nav link for tabId (also used on startup, which bypasses showTabFromNav)
    setActiveNavLink(routeId) {
        const tabId = resolveRoute(routeId).nav;
        const links = document.querySelectorAll('.nav-menu a');
        links.forEach(link => {
            link.classList.remove('active');
            // Check if this link's data-onclick contains the tabId
            const onclick = link.getAttribute('data-onclick');
            if (onclick && onclick.includes(`'${tabId}'`)) {
                link.classList.add('active');
            }
        });
    },

    // Show tab from navigation
    showTabFromNav(tabId, event, opts = {}) {
        if (event) {
            event.preventDefault();
        }
        const route = resolveRoute(tabId);
        if (!opts.pageReady) this.navSeq++;
        // A page loaded on first visit (#66): put it in, then show it as usual
        if (!opts.pageReady && !refusal(route) && TemplateLoader.pageMissing(route.tab)) {
            this.setMenuOpen(false);
            return this.afterPageLoad(route.tab, () => this.showTabFromNav(tabId, null, { ...opts, pageReady: true }));
        }
        if (refusal(route)) {
            UIManager.showToast(this.refusedMessage(tabId));
            this.showTabFromNav(this.refusedTabFallback(tabId), null, opts);
            return;
        }
        
        this.setActiveNavLink(tabId);
        
        // Close menu
        this.setMenuOpen(false);
        
        // Show tab (use tabId directly, not tabId + 'Tab')
        this.showTab(tabId, undefined, opts);
        if (!opts.quiet) UIManager.hapticFeedback('light');
        
        // Opening Billing from the menu / bottom bar starts on Purchase at once (D-5)
        if (tabId === 'billing' && typeof window.app?.billing?.startFromNav === 'function') {
            window.app.billing.startFromNav();
        }
        
        // Rates page: render the items table
        if (route.tab === 'items' && window.app?.items) {
            setTimeout(() => window.app.items.renderTable(), 100);
        }
        
        // History: the remembered tab (#160); 'wholesale-history' shows Wholesale for this visit only
        if (route.tab === 'history' && window.app?.history) {
            setTimeout(() => window.app.history.open(route.section), 100);
        }
        
        // Outstanding: the list last picked here (Sales first, U-69); 'wholesale-outstanding' shows Wholesale for this visit only
        if (route.tab === 'due' && window.app?.outstanding) {
            setTimeout(() => window.app.outstanding.open(route.section), 100);
        }
        
        // Render stock when Stock tab is shown
        if (tabId === 'stock' && window.app?.stock) {
            setTimeout(() => window.app.stock.filterTab('current'), 100);
        }
        
        // Money (redesign §5.2): its code loads on first open
        if (route.tab === 'money' && window.app?.money) {
            setTimeout(() => window.app.money.init(route.section), 100);
        }

        // Insights (redesign §5.3): its code loads on first open
        if (route.tab === 'insights' && window.app?.insights) {
            setTimeout(() => window.app.insights.init(route.section), 100);
        }

        // Statements (redesign §5.4): its code loads on first open
        if (route.tab === 'statements' && window.app?.statements) {
            setTimeout(() => window.app.statements.init(route.section), 100);
        }

        // Ask (#88): its code loads on first open
        if (route.tab === 'ask' && window.app?.ask) {
            setTimeout(() => window.app.ask.init(), 100);
        }

        // Initialize Anomalies page (owner/manager, #187)
        if (tabId === 'anomalies' && window.app?.anomalies) {
            setTimeout(() => window.app.anomalies.init(), 100);
        }
        
        // Initialize App health page (owner/manager, #217)
        if (tabId === 'health' && window.app?.health) {
            setTimeout(() => window.app.health.init(), 100);
        }
        
        // Initialize Day page when Day tab is shown (day-cash opens its Cash tab)
        if (route.tab === 'day' && window.app?.day) {
            setTimeout(() => {
                window.app.day.init();
                if (route.section === 'cash') window.app.day.showSubTab('cash');
            }, 100);
        }
        
        // Initialize cash management when Cash Management tab is shown
        if (route.tab === 'cash-management' && window.app?.cashManagement) {
            window.app.day?.returnCashBody?.();
            setTimeout(() => window.app.cashManagement.init(), 100);
        }
        
        // Load settings when Settings tab is shown (a settings-* route opens that section)
        if (route.tab === 'settings' && window.app?.settings) {
            setTimeout(() => window.app.settings.load(route.section), 100);
        }
        if (route.tab === 'settings' && window.app?.install) {
            window.app.install.refresh();
        }
        if (route.tab === 'settings' && window.app?.notifications) {
            window.app.notifications.refreshSettings();
        }
        
        // Initialize diagnostics when Diagnostics tab is shown (owner only)
        if (tabId === 'diagnostics' && window.app?.diagnostics) {
            setTimeout(() => window.app.diagnostics.init(), 100);
        }
        
        // Initialize admin when Admin tab is shown (owner only)
        if (tabId === 'admin' && window.app?.admin) {
            setTimeout(() => window.app.admin.init(), 100);
        }

        // Workers / Salaries (#373, owner): its code loads on first open, and it reads on every open
        if (tabId === 'workers' && window.app?.workers) {
            setTimeout(() => window.app.workers.init(), 100);
        }

        // Recurring bills (#437, Roles & access): its code loads on first open, and it reads on every open
        if (tabId === 'recurring' && window.app?.recurring) {
            setTimeout(() => window.app.recurring.init(), 100);
        }
    },

    // Owner/manager-only pages fall back to Today (Trends and Product traffic to Insights); pages switched off in Roles & access to Billing
    refusedTabFallback(tabId) {
        const route = resolveRoute(tabId);
        if (aadhatBlocks(route.tab)) return 'settings';
        if (refusal(route) === 'section') return route.tab;
        return roleMayOpenRoute(route) ? 'billing' : 'day';
    },

    refusedMessage(tabId) {
        const route = resolveRoute(tabId);
        if (aadhatBlocks(route.tab)) return t('msg.roles.aadhat_off');
        if (refusal(route) === 'section') return t('msg.roles.tab_role_only');
        return t(roleMayOpenRoute(route) ? 'msg.roles.page_not_allowed' : 'msg.roles.page_role_only');
    },

    // Show tab
    showTab(tabId, evt, opts = {}) {
        const route = resolveRoute(tabId);
        if (!opts.pageReady) this.navSeq++;
        if (!opts.pageReady && !refusal(route) && TemplateLoader.pageMissing(route.tab)) {
            const target = evt?.currentTarget ? { currentTarget: evt.currentTarget } : undefined;
            return this.afterPageLoad(route.tab, () => this.showTab(tabId, target, { ...opts, pageReady: true }));
        }
        // Refused for this role (#84, F23), also for direct navigation
        if (refusal(route)) {
            UIManager.showToast(this.refusedMessage(tabId));
            const fallback = this.refusedTabFallback(tabId);
            if (tabId !== fallback) this.showTab(fallback, undefined, opts);
            return false;
        }
        this.recordTab(route.id, opts);
        const tabs = document.querySelectorAll('.tab');
        tabs.forEach(tab => tab.classList.remove('active'));
        
        const selectedTab = document.getElementById(route.tab);
        if (selectedTab) {
            selectedTab.classList.add('active');
            // The open page is the one main landmark (hidden pages are not exposed)
            selectedTab.setAttribute('role', 'main');
        }
        
        if (evt) {
            const buttons = document.querySelectorAll('.tab-button');
            buttons.forEach(btn => btn.classList.remove('active'));
            evt.currentTarget.classList.add('active');
        }
        
        // Lets data listeners refresh views that changed while this tab was hidden
        window.dispatchEvent(new CustomEvent('aadhat:tabshown', { detail: { tabId: route.tab, section: route.section || null } }));
    },

    currentTab: null,

    /** The role's start page (utils/start-page.js); Back leaves the app from it. */
    homeTab: 'billing',

    /** A page id or route the app has (a lazy page counts before it is loaded); Rentals opens only through its switch. */
    isKnownRoute(routeId) {
        const route = resolveRoute(routeId);
        if (route.tab === 'rentals') return false;
        const el = document.getElementById(route.tab);
        return (!!el && el.classList.contains('tab')) || TemplateLoader.pageMissing(route.tab);
    },

    /** The route opens for this role without a refusal. */
    canOpenRoute(routeId) {
        return this.isKnownRoute(routeId) && !refusal(resolveRoute(routeId));
    },

    /** The route this browser tab showed before a reload (history.state survives a reload, not a new launch). */
    restoredRoute() {
        return (typeof history !== 'undefined' && history.state?.happaTab) || null;
    },

    /** Sign-out: the next sign-in opens the role's start page, not the last page. */
    forgetRoute() {
        this.currentTab = null;
        if (typeof history === 'undefined' || !history.replaceState || !history.state?.happaTab) return;
        const rest = { ...history.state };
        delete rest.happaTab;
        history.replaceState(rest, '');
    },

    /** Counts navigations, so a page that finishes loading late doesn't override a newer one. */
    navSeq: 0,

    /**
     * Puts a page loaded on first visit in (#66), then runs `show` unless the user
     * went elsewhere or signed out meanwhile; a page that could not be fetched keeps
     * the current one and says so. Resolves true only when the page was shown.
     */
    afterPageLoad(tab, show) {
        const seq = this.navSeq;
        return TemplateLoader.ensurePage(tab).then(ok => {
            if (seq !== this.navSeq || !AppState.currentUser) return false;
            if (!ok) {
                UIManager.showToast(t('msg.nav.page_not_loaded'), 'error');
                return false;
            }
            return show() !== false;
        });
    },

    // A page's own tab buttons (e.g. Reports › Overview) record the route so Back returns to it
    noteRoute(routeId) {
        this.recordTab(resolveRoute(routeId).id);
    },

    // One history entry per tab change, so the phone's back button returns to the previous tab;
    // a sub-page (ROUTES parent) opened from elsewhere gets its parent beneath it, so Back shows the parent first
    recordTab(tabId, opts = {}) {
        const prev = this.currentTab;
        this.currentTab = tabId;
        if (opts.fromHistory || typeof history === 'undefined' || !history.replaceState) return;
        const parent = ROUTES[tabId]?.parent;
        const entry = (id) => ({ ...(history.state || {}), happaTab: id });
        if (!history.state || !history.state.happaTab) {
            if (parent) {
                history.replaceState(entry(parent), '');
                history.pushState(entry(tabId), '');
            } else history.replaceState(entry(tabId), '');
        } else if (prev !== tabId && !(prev === null && history.state.happaTab === tabId)) {
            if (parent && prev !== parent) history.pushState(entry(parent), '');
            history.pushState(entry(tabId), '');
        }
    },

    // The open page's route changed without a new history entry (e.g. a group the role may not open shows its list)
    replaceRoute(routeId) {
        const id = resolveRoute(routeId).id;
        this.currentTab = id;
        if (typeof history === 'undefined' || !history.replaceState) return;
        history.replaceState({ ...(history.state || {}), happaTab: id }, '');
    },

    // Closes the menu, the notifications panel or the top dialog; true when something was open
    closeOverlay() {
        if (this.isMenuOpen()) { this.setMenuOpen(false); return true; }
        const menu = /** @type {HTMLDetailsElement|null} */ (document.querySelector(`:is(${MENU})[open]`));
        if (menu) { menu.open = false; return true; }
        const notif = document.getElementById('notifPanel');
        if (notif && !notif.hidden && window.app?.notifications?.close) {
            window.app.notifications.close();
            return true;
        }
        return closeTopDialog();
    },

    handlePopState(e) {
        if (this.closeOverlay()) {
            if (this.currentTab) history.pushState({ ...(history.state || {}), happaTab: this.currentTab }, '');
            return;
        }
        const tab = e?.state?.happaTab || this.homeTab;
        if (tab === this.currentTab) return;
        this.showTabFromNav(tab, null, { fromHistory: true });
    },

    // Android back button (APK): close what is open, else go back a tab, and leave the app only from home
    handleBackButton(appPlugin) {
        if (this.closeOverlay()) return;
        if (this.currentTab && this.currentTab !== this.homeTab) {
            if (history.state?.happaTab && history.length > 1) history.back();
            else this.showTabFromNav(this.homeTab, null);
            return;
        }
        return this.leaveApp(appPlugin);
    },

    /**
     * Back on home: a bill with lines asks first; otherwise a second Back within 2 s leaves. The app is
     * minimised (it opens again warm, the bill as it was); exitApp only on an APK without minimizeApp.
     */
    async leaveApp(appPlugin) {
        const leave = () => (appPlugin?.minimizeApp ? appPlugin.minimizeApp() : appPlugin?.exitApp?.());
        if (billInProgress()) {
            const ok = await UIManager.showModal(t('msg.app.leave_with_bill'), t('ui.app.leave_title'), true, { confirmLabel: t('ui.app.leave') });
            if (ok) leave();
            return;
        }
        const now = Date.now();
        if (now - this.backPressedAt < BACK_AGAIN_MS) {
            this.backPressedAt = 0;
            leave();
            return;
        }
        this.backPressedAt = now;
        UIManager.showToast(t('msg.app.back_again_to_leave'), BACK_AGAIN_MS);
    },

    backPressedAt: 0,

    initBackNavigation() {
        if (typeof window === 'undefined' || window.__happaBackNavBound) return;
        window.__happaBackNavBound = true;
        window.addEventListener('popstate', (e) => this.handlePopState(e));
        const appPlugin = window.Capacitor?.isNativePlatform?.() ? window.Capacitor?.Plugins?.App : null;
        if (appPlugin?.addListener) {
            appPlugin.addListener('backButton', () => this.handleBackButton(appPlugin));
        }
    }
};

const BACK_AGAIN_MS = 2000;

// Export NavigationManager
export { NavigationManager, resolveRoute };
