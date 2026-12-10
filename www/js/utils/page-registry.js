// @ts-check
/**
 * @fileoverview Every page of the app, once (D-079): its group in More (the side menu), its name and who may
 * open it. The menu (templates/navigation.html, kept in step by tests), the route guard (utils/role-access.js
 * canOpenTab) and Settings › Team › Roles & access all read this list, so a new page can't be left out of any.
 * Who may open a page:
 *   - `perm`: a Roles & access switch (managers and members; the owner always);
 *   - `roles`: fixed by role, shown locked in Roles & access;
 *   - `rentals`: each person's Rentals role (Roles & access › Rentals roles);
 *   - none of these: every role, always.
 * @module utils/page-registry
 */

/** More's groups, top to bottom; 'setup' is the menu's footer (Settings). */
export const PAGE_GROUPS = Object.freeze(['daily', 'money', 'manage', 'rentals', 'setup']);

/** Group headings (More and Roles & access). */
export const GROUP_LABEL_KEYS = Object.freeze({
    daily: 'ui.nav.group_daily', money: 'ui.nav.group_money', manage: 'ui.nav.group_manage',
    rentals: 'ui.biz.rentals', setup: 'ui.roles.group_setup'
});

/**
 * @typedef {Object} PageEntry
 * @property {string} id - the route id the menu opens (nav.showTab)
 * @property {string} tab - the page element id (.tab); defaults to id
 * @property {string} group - PAGE_GROUPS
 * @property {string} label - i18n key of its menu name
 * @property {string} [perm] - Roles & access switch id
 * @property {ReadonlyArray<string>} [roles] - fixed roles that may open it
 * @property {boolean} [rentals] - Rentals: per person (users/{uid}.rentRole)
 * @property {ReadonlyArray<string>} [rentNav] - Rentals' menu links (data-rent-nav)
 */

const OWNER = Object.freeze(['owner']);
const OWNER_MANAGER = Object.freeze(['owner', 'manager']);

/** @type {ReadonlyArray<Readonly<PageEntry>>} */
export const PAGES = Object.freeze([
    { id: 'billing', group: 'daily', label: 'ui.nav.billing' },
    { id: 'day', group: 'daily', label: 'ui.nav.today' },
    { id: 'history', group: 'daily', label: 'ui.nav.history' },
    { id: 'rates', tab: 'items', group: 'daily', label: 'ui.nav.rates' },
    { id: 'due', group: 'daily', label: 'ui.nav.outstanding', perm: 'dues' },
    { id: 'wholesale-sales', group: 'daily', label: 'ui.nav.sales', perm: 'wholesale' },
    { id: 'expenses', group: 'daily', label: 'ui.nav.expenses', perm: 'expenses' },
    { id: 'stock', group: 'daily', label: 'ui.nav.stocks', perm: 'stock' },
    { id: 'ask', group: 'daily', label: 'ui.nav.ask', perm: 'ask' },
    { id: 'money', group: 'money', label: 'ui.nav.money', perm: 'finance' },
    { id: 'insights', group: 'money', label: 'ui.nav.insights', perm: 'analytics' },
    { id: 'statements', group: 'money', label: 'ui.nav.statements', perm: 'reports' },
    // Crew: a switch, off for managers and members by default (D-086; firestore.rules crewOn)
    { id: 'workers', group: 'money', label: 'ui.nav.workers', perm: 'crew' },
    { id: 'recurring', group: 'money', label: 'ui.nav.recurring', perm: 'recurringBills' },
    { id: 'anomalies', group: 'manage', label: 'ui.nav.anomalies', roles: OWNER_MANAGER },
    { id: 'health', group: 'manage', label: 'ui.nav.health', roles: OWNER_MANAGER },
    { id: 'admin', group: 'manage', label: 'ui.nav.admin', roles: OWNER },
    { id: 'diagnostics', group: 'manage', label: 'ui.nav.diagnostics', roles: OWNER_MANAGER },
    { id: 'rentals', group: 'rentals', label: 'ui.biz.rentals', rentals: true, rentNav: Object.freeze(['rent', 'tenants', 'properties']) },
    { id: 'settings', group: 'setup', label: 'ui.nav.settings' }
].map(p => Object.freeze({ ...p, tab: p.tab || p.id })));

/**
 * Page elements that are not menu pages: they open as part of another page (its route), never on their own.
 * @type {Readonly<Object<string, string>>}
 */
export const HOSTED_TABS = Object.freeze({
    // Today › Cash (U-32)
    'cash-management': 'day'
});

/**
 * Parts of pages with their own fixed roles (not menu pages): an Insights item page hosts Rate trends (D-052),
 * Money › Labour is owner and manager only.
 * @type {Readonly<Object<string, ReadonlyArray<string>>>}
 */
export const SECTION_ROLES = Object.freeze({
    'rate-trends': OWNER_MANAGER,
    'labour-history': OWNER_MANAGER
});

/**
 * @param {string} id - route id or page element id
 * @returns {?Readonly<PageEntry>}
 */
export function pageOf(id) {
    return PAGES.find(p => p.id === id) || PAGES.find(p => p.tab === id) || null;
}
