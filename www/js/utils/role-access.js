// @ts-check
/**
 * @fileoverview Roles & access (#84): what each role may see and do, set by
 * the owner in Settings → Roles & access. Stored in settings/app.roleAccess
 * (dev_settings/app for dev_), read with the settings/app read the app already
 * makes at startup. firestore.rules read `editDays` for bill edits/deletes,
 * counted from the bill's server `createdAt` (#87).
 * Design: docs/role-permissions.md.
 * @module utils/role-access
 */

import { isActiveBill, isActiveExpense } from './money.js';
import { PAGES, SECTION_ROLES } from './page-registry.js';

/** Roles the owner configures ('staff' is shown as "Member"). The owner always has full access. */
export const CONFIGURABLE_ROLES = ['manager', 'staff'];

/** Page switches, in menu order (utils/page-registry.js). */
export const PAGE_PERMISSIONS = PAGES.filter(p => p.perm).map(p => /** @type {string} */ (p.perm));
export const SECTION_PERMISSIONS = ['personalExpenses', 'personalAdd', 'profit', 'stockValue', 'oldCashSessions', 'contacts'];
/**
 * Rates they can see (D-079), per bill kind. Without purchase rates every figure that reveals cost goes too
 * (profit, margins, below cost, stock ₹ value): normalizeRoleAccess turns profit and stockValue off with it.
 */
export const RATE_PERMISSIONS = ['purchaseRates', 'retailRates', 'wholesaleRates'];
/** @type {Readonly<Object<string, string>>} */
export const RATE_KIND_PERMISSIONS = Object.freeze({ purchase: 'purchaseRates', retail: 'retailRates', wholesale: 'wholesaleRates' });
/** Switches that need purchase rates: they reveal the cost of goods. */
export const COST_PERMISSIONS = ['profit', 'stockValue'];
/** Managers only: may edit the Aadhat settings (Settings › Aadhat; firestore.rules check it on settings/app). */
export const SETTINGS_PERMISSIONS = ['shopSettings'];
/**
 * The two business areas (D-086), the role's defaults for new people: Aadhat (the shop's pages) and Rentals.
 * A person's own choice (users/{uid}.aadhat, users/{uid}.rentRole) wins; see personAreas.
 */
export const AREA_PERMISSIONS = ['aadhat', 'rentals'];
export const SWITCH_PERMISSIONS = [...AREA_PERMISSIONS, ...PAGE_PERMISSIONS, ...SECTION_PERMISSIONS, ...RATE_PERMISSIONS, ...SETTINGS_PERMISSIONS];

/**
 * Personal expenses are off for managers and members unless the owner turned them on (#98).
 * Roles & access used to save every switch, so a stored `personalExpenses: true` without this
 * mark is the old default, not a choice: it counts as off. Every save from Roles & access sets
 * the mark (firestore.rules read the same pair).
 */
export const PERSONAL_CHOSEN = 'personalExpensesChosen';

/**
 * Add own personal expenses (D-068): on by default, so managers and members can note what they take from the
 * drawer for themselves (vegetables and so on); they see only their own entries. firestore.rules read it as
 * roleAccess.<role>.personalAdd, missing = on. Personal expenses (read all) implies it.
 */
export const PERSONAL_ADD = 'personalAdd';

/**
 * Billing used to offer every kind's preset rates to every role (members need them for purchase bills). Until the
 * owner changes a kind's switch in a role's Rates they can see (D-079), Billing keeps doing so for that kind;
 * Roles & access sets the kind's mark (`purchaseRatesChosen`, …) then.
 * @param {string} permission - RATE_PERMISSIONS
 * @returns {string}
 */
export const chosenKey = (permission) => `${permission}Chosen`;

export const DEFAULT_EDIT_DAYS = 2;
export const MAX_EDIT_DAYS = 30;
export const MAX_HISTORY_DAYS = 3650;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * One role's access: a boolean per switch (SWITCH_PERMISSIONS, PERSONAL_CHOSEN) and the day limits.
 * @typedef {{[key: string]: *, historyDays: number, editDays: number}} RoleAccess
 */

/**
 * Today's behaviour (and #87: bills editable for 2 days); used when settings/app has no roleAccess.
 * @type {Readonly<Object<string, Readonly<RoleAccess>>>}
 */
export const ROLE_ACCESS_DEFAULTS = Object.freeze({
    manager: Object.freeze({
        aadhat: true, rentals: false, crew: false,
        dues: true, expenses: true, stock: true, ask: true,
        finance: true, reports: true, analytics: true, wholesale: true, recurringBills: true,
        personalExpenses: false, personalAdd: true, profit: true, stockValue: true, oldCashSessions: true, contacts: true,
        purchaseRates: true, retailRates: true, wholesaleRates: true,
        shopSettings: false, purchaseRatesChosen: false, retailRatesChosen: false, wholesaleRatesChosen: false,
        historyDays: 0, editDays: DEFAULT_EDIT_DAYS
    }),
    staff: Object.freeze({
        aadhat: true, rentals: false, crew: false,
        dues: true, expenses: true, stock: true, ask: true,
        finance: false, reports: false, analytics: false, wholesale: false,
        // Members pay the regular bills (#437)
        recurringBills: true,
        // Members don't see the shop's margins by default (U-09): profit, stock value, purchase rates, past cash days
        personalExpenses: false, personalAdd: true, profit: false, stockValue: false, oldCashSessions: false, contacts: true,
        // Items & rates showed members the retail rates only (D-079 keeps that)
        purchaseRates: false, retailRates: true, wholesaleRates: false,
        shopSettings: false, purchaseRatesChosen: false, retailRatesChosen: false, wholesaleRatesChosen: false,
        historyDays: 0, editDays: DEFAULT_EDIT_DAYS
    })
});

const OWNER_ACCESS = Object.freeze({
    ...Object.fromEntries(SWITCH_PERMISSIONS.map(p => [p, true])),
    historyDays: 0, editDays: Infinity
});

/**
 * Page ids (navigation tab ids) that a permission controls, from utils/page-registry.js. The stored keys kept
 * their old names when the pages were replaced (phase 5): 'finance' opens Money,
 * 'analytics' Insights and 'reports' Statements, so roles keep what they had.
 */
/** @type {Readonly<Object<string, string>>} */
export const TAB_PERMISSIONS = Object.freeze(Object.fromEntries(PAGES.filter(p => p.perm).map(p => [p.tab, /** @type {string} */ (p.perm)])));

/**
 * Whether the role sees the rates of a bill kind (Roles & access › Rates they can see). Unknown kinds: yes.
 * @param {string} kind - 'purchase' | 'retail' | 'wholesale'
 * @param {string} role
 * @param {*} [raw]
 * @returns {boolean}
 */
export function canSeeRateKind(kind, role, raw) {
    const p = RATE_KIND_PERMISSIONS[kind];
    return !p || can(role, p, raw);
}

/**
 * Billing's preset rates, usual rate and rate check for a kind: as canSeeRateKind once the owner has changed the role's
 * kind's switch (chosenKey); before that, every kind, as Billing always did.
 * @param {string} kind
 * @param {string} role
 * @param {*} [raw]
 * @returns {boolean}
 */
export function billingSeesRateKind(kind, role, raw) {
    const p = RATE_KIND_PERMISSIONS[kind];
    return canSeeRateKind(kind, role, raw) || !p || accessFor(role, raw)[chosenKey(p)] !== true;
}

/**
 * The bill kinds whose rates the role sees.
 * @param {string} role
 * @param {*} [raw]
 * @returns {string[]}
 */
export function rateKindsFor(role, raw) {
    return Object.keys(RATE_KIND_PERMISSIONS).filter(k => canSeeRateKind(k, role, raw));
}

/**
 * @param {*} value
 * @param {number} fallback
 * @param {number} max
 * @returns {number}
 */
function wholeDays(value, fallback, max) {
    const n = Number(value);
    if (value === null || value === undefined || value === '' || !Number.isFinite(n)) return fallback;
    return Math.min(Math.max(Math.floor(n), 0), max);
}

/**
 * Fills missing/invalid entries with the defaults; unknown keys are dropped. The result is
 * what the app uses and what Roles & access saves, so it carries PERSONAL_CHOSEN.
 * @param {*} raw - settings/app.roleAccess (may be missing)
 * @returns {{manager: RoleAccess, staff: RoleAccess}}
 */
export function normalizeRoleAccess(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    /** @type {Object<string, RoleAccess>} */
    const out = {};
    for (const role of CONFIGURABLE_ROLES) {
        const def = ROLE_ACCESS_DEFAULTS[role];
        const r = src[role] && typeof src[role] === 'object' ? src[role] : {};
        /** @type {RoleAccess} */
        const entry = /** @type {*} */ ({});
        for (const p of SWITCH_PERMISSIONS) entry[p] = typeof r[p] === 'boolean' ? r[p] : def[p];
        if (r[PERSONAL_CHOSEN] !== true) entry.personalExpenses = def.personalExpenses;
        entry[PERSONAL_CHOSEN] = true;
        RATE_PERMISSIONS.forEach(p => { entry[chosenKey(p)] = r[chosenKey(p)] === true; });
        if (role !== 'manager') entry.shopSettings = false;
        if (!entry.purchaseRates) COST_PERMISSIONS.forEach(p => { entry[p] = false; });
        entry.historyDays = wholeDays(r.historyDays, def.historyDays, MAX_HISTORY_DAYS);
        entry.editDays = wholeDays(r.editDays, def.editDays, MAX_EDIT_DAYS);
        out[role] = entry;
    }
    return /** @type {{manager: RoleAccess, staff: RoleAccess}} */ (out);
}

/**
 * Access of one role. Owner: everything, no edit limit. Unknown roles get the member defaults.
 * @param {string} role
 * @param {*} raw - settings/app.roleAccess
 * @returns {RoleAccess}
 */
/**
 * A person's areas (D-086; firestore.rules shopOn and rentRoleOf do the same): Aadhat on or off, and their Rentals role.
 * Their own choice wins (users/{uid}.aadhat; users/{uid}.rentRole, null = Rentals off); without one, the role's
 * defaults (roleAccess.<role>.aadhat, .rentals). The owner has both; a person with no shop role only their Rentals role.
 * @param {string} role
 * @param {?{aadhat?: *, rentRole?: *, hasRentRole?: boolean}} profile - hasRentRole: the profile has a rentRole field (even null)
 * @param {*} [raw]
 * @returns {{aadhat: boolean, rentals: ?string}}
 */
export function personAreas(role, profile, raw) {
    if (role === 'owner') return { aadhat: true, rentals: 'owner' };
    const p = profile && typeof profile === 'object' ? profile : {};
    const own = ['manager', 'member'].includes(p.rentRole) ? p.rentRole : null;
    if (role !== 'manager' && role !== 'staff') return { aadhat: false, rentals: own };
    const aadhat = typeof p.aadhat === 'boolean' ? p.aadhat : can(role, 'aadhat', raw);
    const fromRole = can(role, 'rentals', raw) ? (role === 'manager' ? 'manager' : 'member') : null;
    return { aadhat, rentals: own || (p.hasRentRole ? null : fromRole) };
}

/**
 * The Rentals role a person gets when their Rentals is switched on: their shop role's level.
 * @param {string} role
 * @returns {'manager'|'member'}
 */
export const rentRoleFor = (role) => (role === 'manager' ? 'manager' : 'member');

/**
 * Access of one role. Owner: everything, no edit limit. Unknown roles get the member defaults.
 * @param {string} role
 * @param {*} raw - settings/app.roleAccess
 * @returns {RoleAccess}
 */
export function accessFor(role, raw) {
    if (role === 'owner') return OWNER_ACCESS;
    const all = normalizeRoleAccess(raw);
    return /** @type {Object<string, RoleAccess>} */ (all)[role] || all.staff;
}

/**
 * @param {string} role
 * @param {string} permission
 * @param {*} [raw] settings/app.roleAccess
 * @returns {boolean}
 */
export function can(role, permission, raw) {
    return accessFor(role, raw)[permission] === true;
}

/** Pages that show withdrawals: Money, Statements, Insights (stored ids). */
export const WITHDRAWAL_PERMISSIONS = Object.freeze(['finance', 'reports', 'analytics']);

/**
 * firestore.rules (roleSeesMoneyPages) let a manager or member read withdrawals
 * only when one of those pages is on for the role; the owner always.
 * @param {string} role
 * @param {*} [raw]
 * @returns {boolean}
 */
export function canReadWithdrawals(role, raw) {
    if (role === 'owner') return true;
    return WITHDRAWAL_PERMISSIONS.some(p => can(role, p, raw));
}

/**
 * Money › Worth's shared accounts (#74, settings/accounts): firestore.rules let only the
 * owner and managers with Money (finance) on read and change them; members never see bank balances.
 * @param {string} role
 * @param {*} [raw]
 * @returns {boolean}
 */
export function canReadWorthAccounts(role, raw) {
    return role === 'owner' || (role === 'manager' && can(role, 'finance', raw));
}

export const canEditWorthAccounts = canReadWorthAccounts;

/**
 * Pages (and page parts) whose rules are fixed by role (not configurable in Roles & access), from utils/page-registry.js.
 * @type {Readonly<Object<string, ReadonlyArray<string>>>}
 */
export const TAB_ROLES = Object.freeze({
    ...Object.fromEntries(PAGES.filter(p => p.roles).map(p => [p.tab, /** @type {ReadonlyArray<string>} */ (p.roles)])),
    ...SECTION_ROLES
});

/**
 * Whether the role's built-in level allows the page (TAB_ROLES).
 * @param {string} tabId
 * @param {string} role
 * @returns {boolean}
 */
export function roleMayOpenTab(tabId, role) {
    const roles = TAB_ROLES[tabId];
    return !roles || roles.includes(role);
}

/**
 * Whether the role may open a page: its built-in role level (TAB_ROLES) and
 * its Roles & access switch (TAB_PERMISSIONS).
 * @param {string} tabId
 * @param {string} role
 * @param {*} [raw]
 * @returns {boolean}
 */
export function canOpenTab(tabId, role, raw) {
    if (!roleMayOpenTab(tabId, role)) return false;
    const permission = TAB_PERMISSIONS[tabId];
    return !permission || can(role, permission, raw);
}

/**
 * Sections of a page that show another page's data keep that page's rule:
 * An Insights item page hosts Rate trends (owner, manager; D-052); Money › Labour is owner and manager only.
 */
/** @type {Readonly<Object<string, string>>} */
export const SECTION_TABS = Object.freeze({
    'insights:item': 'rate-trends',
    'money:labour': 'labour-history'
});

/**
 * canOpenTab for a page section (route): the page's rule and the hosted page's rule.
 * @param {string} tabId
 * @param {?string|undefined} section
 * @param {string} role
 * @param {*} [raw]
 * @returns {boolean}
 */
export function canOpenSection(tabId, section, role, raw) {
    const alsoBy = section ? SECTION_ALSO_ALLOWED[`${tabId}:${section}`] : null;
    const pageOk = canOpenTab(tabId, role, raw)
        || (!!alsoBy && roleMayOpenTab(tabId, role) && alsoBy.some(p => can(role, p, raw)));
    if (!pageOk) return false;
    const hosted = section ? SECTION_TABS[`${tabId}:${section}`] : null;
    return !hosted || canOpenTab(hosted, role, raw);
}

/**
 * Back-compat (phase 5): Trends and Product traffic were tabs of Reports, so the old
 * Reports switch still opens an item's page in Insights, where the rate chart is now (as does Insights' own switch).
 */
/** @type {Readonly<Object<string, ReadonlyArray<string>>>} */
export const SECTION_ALSO_ALLOWED = Object.freeze({
    'insights:item': Object.freeze(['reports'])
});

/**
 * The page opens at all: its own rule, or one of its sections opens by another switch (then only those sections show).
 * @param {string} tabId
 * @param {string} role
 * @param {*} [raw]
 * @returns {boolean}
 */
export function canOpenPage(tabId, role, raw) {
    if (canOpenTab(tabId, role, raw)) return true;
    return Object.keys(SECTION_ALSO_ALLOWED).some(k => k.startsWith(`${tabId}:`) && canOpenSection(tabId, k.slice(tabId.length + 1), role, raw));
}

/**
 * When the bill was first saved (ms): its server `createdAt` (Firestore
 * Timestamp, or the local estimate right after saving). null for bills saved
 * before #87 / by old apps — those are outside the window (owner only).
 * @param {?Rec|undefined} bill
 * @returns {?number}
 */
export function billCreatedMs(bill) {
    const c = bill?.createdAt;
    if (c === null || c === undefined) return null;
    if (typeof c === 'number') return Number.isFinite(c) ? c : null;
    if (typeof c.toMillis === 'function') return c.toMillis();
    if (c instanceof Date) return Number.isFinite(c.getTime()) ? c.getTime() : null;
    if (typeof c.seconds === 'number') return c.seconds * 1000 + Math.floor((c.nanoseconds || 0) / 1e6);
    return null;
}

/**
 * The bill is inside the role's edit window (mirrors firestore.rules
 * withinBillWindow): now < createdAt + editDays days. 0 days = never. Owner: always.
 * @param {?Rec|undefined} bill
 * @param {{role?: string, now?: number, raw?: *}} [opts]
 * @returns {boolean}
 */
export function withinBillEditWindow(bill, { role, now = Date.now(), raw } = {}) {
    if (role === 'owner') return true;
    const days = accessFor(/** @type {string} */ (role), raw).editDays;
    const created = billCreatedMs(bill);
    return created !== null && now < created + days * DAY_MS;
}

/**
 * Full edit: owner; manager any bill, member own bill, both inside the window. Never a voided bill (#75).
 * @param {?Rec|undefined} bill
 * @param {{uid?: ?string, role?: string, now?: number, raw?: *}} [opts]
 * @returns {boolean}
 */
export function canEditBillWith(bill, { uid, role, now, raw } = {}) {
    if (bill && !isActiveBill(bill)) return false;
    if (role === 'owner') return true;
    if (!bill) return false;
    const mayTouch = role === 'manager' || (!!uid && !!bill.userId && bill.userId === uid);
    return mayTouch && withinBillEditWindow(bill, { role, now, raw });
}

/**
 * Void (#75), who could delete a bill before: the owner any bill; anyone else
 * only their own bill, inside the window. Not a bill that is already voided.
 * Payments recorded later block it too (bill-edits.voidBlocker), for everyone.
 * @param {?Rec|undefined} bill
 * @param {{uid?: ?string, role?: string, now?: number, raw?: *}} [opts]
 * @returns {boolean}
 */
export function canVoidBillWith(bill, { uid, role, now, raw } = {}) {
    if (!isActiveBill(bill)) return false;
    if (role === 'owner') return true;
    if (!uid || !bill.userId || bill.userId !== uid) return false;
    return withinBillEditWindow(bill, { role, now, raw });
}

/**
 * Void an expense (#99, firestore.rules expenseVoidOk): the owner any expense; a
 * manager any expense and a member their own, inside the role's edit window
 * (editDays) from the expense's save time (`timestamp`). Never one already voided; a salary expense
 * (WP-12) only the owner.
 * @param {?Rec|undefined} expense
 * @param {{uid?: ?string, role?: string, now?: number, raw?: *}} [opts]
 * @returns {boolean}
 */
export function canVoidExpenseWith(expense, { uid, role, now = Date.now(), raw } = {}) {
    if (!isActiveExpense(expense)) return false;
    if (role === 'owner') return true;
    // A worker's pay (#373): its entry is on the owner-only Workers page
    if (expense.workerId) return false;
    const creator = expense.userId !== undefined ? expense.userId : expense.createdBy;
    if (role !== 'manager' && !(uid && creator === uid)) return false;
    const t = expense.timestamp;
    return typeof t === 'number' && now < t + accessFor(/** @type {string} */ (role), raw).editDays * DAY_MS;
}

/**
 * Delete for good: the owner only, and in the app only a voided bill (test data, mistakes).
 * @param {?Rec|undefined} bill
 * @param {{role?: string}} [opts]
 * @returns {boolean}
 */
export function canDeleteBillWith(bill, { role } = {}) {
    return role === 'owner' && !!bill && !isActiveBill(bill);
}

/**
 * Oldest time (ms) the role may see in History; null = no limit.
 * @param {string} role
 * @param {*} [raw]
 * @param {number} [now]
 * @returns {?number}
 */
export function historyCutoff(role, raw, now = Date.now()) {
    const days = accessFor(role, raw).historyDays;
    return days > 0 ? now - days * DAY_MS : null;
}

/**
 * CSS classes for <body> that hide `[data-perm~="<permission>"]` elements.
 * @param {string} role
 * @param {*} [raw]
 * @returns {string[]}
 */
export function hiddenPermissionClasses(role, raw) {
    const access = accessFor(role, raw);
    return [...SECTION_PERMISSIONS, ...RATE_PERMISSIONS].filter(p => !access[p]).map(p => `no-perm-${p}`);
}
