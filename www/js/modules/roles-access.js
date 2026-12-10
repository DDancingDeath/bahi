/**
 * @fileoverview Settings → Roles & access (#84, D-079): the owner chooses, per role,
 * which pages, numbers and rates managers and members see, how far back History goes
 * and for how many days bills can be edited or deleted.
 * @module modules/roles-access
 */

import { AppState } from '../utils/state.js';
import { UIManager } from '../ui/ui-manager.js';
import { FirebaseService } from '../firebase/firestore-service.js';
import { AuditService } from '../services/audit.js';
import { AuthManager } from '../auth/authentication.js';
import { Helpers } from '../utils/helpers.js';
import { icon } from '../ui/icons.js';
import { CHANGED_ELSEWHERE, NEEDS_INTERNET, writeErrorKey } from '../utils/write-conflict.js';
import { t } from '../i18n/index.js';
import {
    CONFIGURABLE_ROLES, SECTION_PERMISSIONS, RATE_PERMISSIONS, COST_PERMISSIONS, SETTINGS_PERMISSIONS, SWITCH_PERMISSIONS,
    MAX_EDIT_DAYS, MAX_HISTORY_DAYS, normalizeRoleAccess, PERSONAL_CHOSEN, chosenKey, personAreas, rentRoleFor
} from '../utils/role-access.js';
import { PAGES, PAGE_GROUPS, GROUP_LABEL_KEYS } from '../utils/page-registry.js';
import { applyPersonAreas, profileAreas } from '../ui/person-areas.js';

const ROLE_LABEL_KEYS = { manager: 'ui.roles.manager', staff: 'ui.roles.member' };
const PERMISSION_LABEL_KEYS = {
    personalExpenses: 'ui.roles.perm_personal_expenses',
    personalAdd: 'ui.roles.perm_personal_add',
    profit: 'ui.roles.perm_profit',
    stockValue: 'ui.roles.perm_stock_value',
    oldCashSessions: 'ui.roles.perm_old_cash_sessions',
    contacts: 'ui.roles.perm_contacts',
    shopSettings: 'ui.roles.perm_shop_settings',
    historyDays: 'ui.roles.perm_history_days',
    editDays: 'ui.roles.perm_edit_days'
};
const RATE_LABEL_KEYS = { purchaseRates: 'ui.trends.purchase', retailRates: 'ui.trends.retail', wholesaleRates: 'ui.trends.wholesale' };
// Page | Owner | Manager | Member: the same widths in every table, so the switches line up
const COLS = '<colgroup><col><col class="role-col"><col class="role-col"><col class="role-col"></colgroup>';
const DAY_LIMITS = { historyDays: MAX_HISTORY_DAYS, editDays: MAX_EDIT_DAYS };

const fieldId = (role, permission) => `ra-${role}-${permission}`;

export class RolesAccessManager {
    /** Roles & access in use on this device (defaults when the owner has not set any). */
    static current() {
        return normalizeRoleAccess(AppState.settings?.roleAccess);
    }

    /**
     * Use roleAccess from settings/app (the startup read) and re-apply the page/section gating.
     * @param {Object|null} appSettings
     */
    static applyShared(appSettings) {
        AppState.settings.roleAccess = normalizeRoleAccess(appSettings?.roleAccess);
        try { localStorage.setItem('settings', JSON.stringify(AppState.settings)); } catch (_) { /* storage full/blocked */ }
        applyPersonAreas();
        AuthManager.applyRoleBasedRestrictions();
    }

    /**
     * Draws the owner-only Roles & access card in Settings: one table of every page (utils/page-registry.js,
     * grouped as More) × Owner | Manager | Member, then the numbers, the rates they can see (folded), settings and days.
     */
    static render() {
        const card = document.getElementById('roleAccessCard');
        if (!card) return;
        const isOwner = AppState.userRole === 'owner';
        const peopleCard = document.getElementById('teamPeopleCard');
        if (peopleCard) peopleCard.hidden = !isOwner;
        card.hidden = !isOwner;
        card.style.display = isOwner ? '' : 'none';
        const grid = document.getElementById('roleAccessGrid');
        if (!isOwner || !grid) {
            if (grid) grid.innerHTML = '';
            return;
        }
        const e = Helpers.escapeHtml;
        const access = this.current();
        const roleName = (r) => t(ROLE_LABEL_KEYS[r]);
        const yes = `<span class="role-fixed" title="${e(t('ui.roles.always'))}">${icon('check', 'i-sm')}<span class="sr-only">${e(t('ui.roles.always'))}</span></span>`;
        const no = `<span class="role-fixed role-fixed-off" title="${e(t('ui.roles.not_allowed'))}">—<span class="sr-only">${e(t('ui.roles.not_allowed'))}</span></span>`;
        const toggle = (r, p, label) => {
            const off = COST_PERMISSIONS.includes(p) && !access[r].purchaseRates;
            const sync = p === 'purchaseRates' ? ` data-onchange="roles.syncCost('${r}')"` : '';
            return `<input type="checkbox" class="switch" id="${fieldId(r, p)}" aria-label="${e(`${label} – ${roleName(r)}`)}"${access[r][p] ? ' checked' : ''}${off ? ' disabled' : ''}${sync}>`;
        };
        const row = (label, cells) => `<tr><th scope="row">${e(label)}</th><td>${yes}</td>${cells.map(c => `<td>${c}</td>`).join('')}</tr>`;
        const switchRow = (p, label, roles = CONFIGURABLE_ROLES) => row(label, CONFIGURABLE_ROLES.map(r => (roles.includes(r) ? toggle(r, p, label) : no)));
        const pageCells = (page) => {
            const label = t(page.label);
            if (page.perm) return CONFIGURABLE_ROLES.map(r => toggle(r, /** @type {string} */ (page.perm), label));
            if (page.rentals) return CONFIGURABLE_ROLES.map(() => `<span class="role-fixed role-per-person">${e(t('ui.roles.per_person'))}</span>`);
            if (page.roles) return CONFIGURABLE_ROLES.map(r => (page.roles.includes(r) ? yes : no));
            return CONFIGURABLE_ROLES.map(() => yes);
        };
        const groupRow = (key) => `<tr class="role-sect"><th scope="colgroup" colspan="4">${e(t(key))}</th></tr>`;
        const head = (first = 'ui.roles.page') => `<thead><tr><th scope="col">${e(t(first))}</th><th scope="col">${e(t('ui.roles.owner'))}</th>${CONFIGURABLE_ROLES.map(r => `<th scope="col">${e(roleName(r))}</th>`).join('')}</tr></thead>`;
        const table = (rows, withHead = false, first = undefined) => `<table class="table role-table">${COLS}${withHead ? head(first) : ''}<tbody>${rows}</tbody></table>`;
        // Aadhat and Rentals (D-086) head the card: the role's defaults for new people; Rentals' pages are its own
        const areas = table(switchRow('aadhat', t('ui.biz.shop')) + switchRow('rentals', t('ui.biz.rentals')), true, 'ui.roles.area');
        const pages = PAGE_GROUPS.filter(g => g !== 'rentals').map(g => {
            const list = PAGES.filter(p => p.group === g);
            return list.length ? groupRow(GROUP_LABEL_KEYS[g]) + list.map(p => row(t(p.label), pageCells(p))).join('') : '';
        }).join('');
        const numbers = groupRow('ui.roles.group_numbers') + SECTION_PERMISSIONS.map(p => switchRow(p, t(PERMISSION_LABEL_KEYS[p]))).join('');
        // Rates they can see (D-079), first in the card: folded, its summary names each role's kinds now
        const rates = table(RATE_PERMISSIONS.map(p => switchRow(p, t(RATE_LABEL_KEYS[p]))).join(''), true, 'ui.common.rate');
        const ratesNow = CONFIGURABLE_ROLES.map(r => `${roleName(r)}: ${RATE_PERMISSIONS.filter(p => access[r][p]).map(p => t(RATE_LABEL_KEYS[p])).join(' · ') || t('ui.roles.not_allowed')}`).join('; ');
        const settings = groupRow('ui.roles.group_settings') + SETTINGS_PERMISSIONS.map(p => switchRow(p, t(PERMISSION_LABEL_KEYS[p]), ['manager'])).join('');
        const days = (p) => row(t(PERMISSION_LABEL_KEYS[p]), CONFIGURABLE_ROLES.map(r => `<input type="number" class="input role-days-input" inputmode="numeric" pattern="[0-9]*" autocomplete="off" min="0" max="${DAY_LIMITS[p]}" step="1" id="${fieldId(r, p)}" aria-label="${e(`${t(PERMISSION_LABEL_KEYS[p])} – ${roleName(r)}`)}" value="${e(access[r][p])}">`));
        grid.innerHTML = `
            <div id="roleAreas">${areas}<p class="setting-description">${e(t('ui.roles.area_hint'))}</p></div>
            <h4 class="set-subtitle role-aadhat-title">${e(t('ui.roles.aadhat_pages'))}</h4>
            <details class="role-rates" id="roleRates">
                <summary class="row"><span class="row-main"><span class="row-title">${e(t('ui.roles.group_rates'))} ›</span><span class="row-meta" id="roleRatesNow">${e(ratesNow)}</span></span>${icon('chevD', 'i-sm')}</summary>
                ${rates}
            </details>
            ${table(pages + numbers, true)}
            ${table(settings + groupRow('ui.roles.group_days') + days('historyDays') + days('editDays'))}
            <details class="page-help"><summary class="btn btn-ghost btn-sm"><span>${e(t('ui.common.about'))}</span>${icon('chevD', 'i-sm')}</summary>
                <p class="setting-description">${e(t('ui.roles.rates_hint'))}</p>
                <p class="setting-description">${e(t('ui.roles.personal_totals_note'))}</p>
                <p class="setting-description">${e(t('ui.roles.history_days_hint'))} ${e(t('ui.roles.client_only_note'))}</p>
                <p class="setting-description">${e(t('ui.roles.edit_days_hint', { max: MAX_EDIT_DAYS }))}</p>
            </details>`;
        const status = document.getElementById('roleAccessStatus');
        if (status) status.textContent = '';
    }

    /**
     * Purchase rates off: profit and stock ₹ value go off with them (they reveal the cost); on: they can be chosen again.
     * @param {string} role
     */
    static syncCost(role) {
        if (!CONFIGURABLE_ROLES.includes(role)) return;
        const on = !!(/** @type {?HTMLInputElement} */ (document.getElementById(fieldId(role, 'purchaseRates'))))?.checked;
        COST_PERMISSIONS.forEach(p => {
            const el = /** @type {?HTMLInputElement} */ (document.getElementById(fieldId(role, p)));
            if (!el) return;
            el.disabled = !on;
            if (!on) el.checked = false;
        });
    }

    /** Values on the screen, normalized (missing/invalid → defaults, days clamped). */
    static readForm() {
        const raw = {};
        for (const role of CONFIGURABLE_ROLES) {
            raw[role] = {};
            for (const p of SWITCH_PERMISSIONS) {
                const el = document.getElementById(fieldId(role, p));
                if (el) raw[role][p] = !!el.checked;
            }
            // What the owner saves on this screen is a choice (#98)
            raw[role][PERSONAL_CHOSEN] = true;
            for (const p of ['historyDays', 'editDays']) {
                const el = document.getElementById(fieldId(role, p));
                if (el) raw[role][p] = el.value;
            }
        }
        return normalizeRoleAccess(raw);
    }

    /**
     * Owner saves Roles & access for every device (settings/app, owner-only in rules).
     * @returns {Promise<boolean>} true when saved
     */
    static async saveForm() {
        if (AppState.userRole !== 'owner') {
            UIManager.showToast(t('msg.roles.owner_only'));
            return false;
        }
        const before = this.current();
        const next = this.readForm();
        // Each role keeps Aadhat or Rentals (D-086): a new person with neither could open nothing
        if (CONFIGURABLE_ROLES.some(r => !next[r].aadhat && !next[r].rentals)) {
            UIManager.showToast(t('msg.roles.area_needed'));
            return false;
        }
        // A kind's rate switch changed for a role: Billing follows that switch from now on (chosenKey, D-079)
        for (const role of CONFIGURABLE_ROLES) {
            RATE_PERMISSIONS.forEach(p => { next[role][chosenKey(p)] = before[role][chosenKey(p)] || next[role][p] !== before[role][p]; });
        }
        const changes = [];
        for (const role of CONFIGURABLE_ROLES) {
            for (const [p, value] of Object.entries(next[role])) {
                if (before[role][p] !== value) changes.push(`${role}.${p}=${value}`);
            }
        }
        AppState.settings.roleAccess = next;
        try { localStorage.setItem('settings', JSON.stringify(AppState.settings)); } catch (_) { /* storage full/blocked */ }
        applyPersonAreas();
        AuthManager.applyRoleBasedRestrictions();
        this.render();
        try {
            await FirebaseService.saveRoleAccess(next);
        } catch (error) {
            console.error('Saving roles & access failed:', error);
            const messageKey = writeErrorKey(error, 'msg.roles.not_saved');
            UIManager.showToast(t(messageKey));
            if (error?.code === CHANGED_ELSEWHERE || error?.code === NEEDS_INTERNET) {
                // Not saved: back to what is stored (the other phone's values when it changed meanwhile)
                let stored = { roleAccess: before };
                if (error.code === CHANGED_ELSEWHERE) {
                    try { stored = await FirebaseService.loadAppSettings(); } catch (e) { console.warn('Roles & access not read again:', e); }
                }
                this.applyShared(stored);
                this.render();
            }
            return false;
        }
        if (changes.length) {
            AuditService.log(AuditService.ACTIONS.CHANGE_ROLE_ACCESS, { changes: changes.join(', ').slice(0, 900) })
                .catch(e => console.warn('Audit log failed:', e));
        }
        const status = document.getElementById('roleAccessStatus');
        if (status) status.textContent = t('msg.roles.saved');
        UIManager.showToast(t('msg.roles.saved'));
        return true;
    }

    /** Approved users, loaded only when the owner asks (one users read). */
    static people = null;
    /** settings/team.firstOwnerUid, read with the people. */
    static firstOwnerUid = null;

    static async loadPeople() {
        if (AppState.userRole !== 'owner') return false;
        const box = document.getElementById('rolePeopleList');
        if (box) box.innerHTML = `<p class="setting-description">${Helpers.escapeHtml(t('ui.navigation.loading'))}</p>`;
        try {
            this.people = await FirebaseService.loadUsers();
            this.firstOwnerUid = await Promise.resolve().then(() => FirebaseService.loadFirstOwner()).catch(() => null);
        } catch (error) {
            console.warn('Roles & access: users not loaded', error?.code || error);
            this.people = null;
            if (box) box.innerHTML = '';
            UIManager.showToast(t('msg.common.failed_load_users'));
            return false;
        }
        this.renderPeople();
        return true;
    }

    /** The person's areas now (D-086): their own choice, else their role's defaults. */
    static areasOf(u) {
        return personAreas(u.role, profileAreas(u), AppState.settings?.roleAccess);
    }

    /**
     * Each person's row (D-086): name, Aadhat role, and their Aadhat and Rentals switches (their own choice; the role's
     * defaults until set). Saved at once. The owner has both; someone without an Aadhat role only Rentals.
     */
    static renderPeople() {
        const box = document.getElementById('rolePeopleList');
        if (!box) return;
        if (AppState.userRole !== 'owner' || !this.people) { box.innerHTML = ''; return; }
        const e = Helpers.escapeHtml;
        const shopRole = (r) => t(`ui.role.${r === 'owner' || r === 'manager' ? r : r === 'staff' ? 'member' : 'none'}`);
        const on = `<span class="role-fixed" title="${e(t('ui.roles.always'))}">${icon('check', 'i-sm')}<span class="sr-only">${e(t('ui.roles.always'))}</span></span>`;
        const off = `<span class="role-fixed role-fixed-off">—<span class="sr-only">${e(t('ui.roles.not_allowed'))}</span></span>`;
        const sw = (u, area, checked) => `<input type="checkbox" class="switch" data-area="${area}" aria-label="${e(`${t(area === 'aadhat' ? 'ui.biz.shop' : 'ui.biz.rentals')} – ${u.name || ''}`)}"${checked ? ' checked' : ''} data-onchange="roles.setArea('${Helpers.escapeJsAttr(u.id)}', '${area}', this.checked)">`;
        const rows = this.people
            .filter(u => !['pending', 'rejected', 'disabled'].includes(u.status) && (u.role || u.rentRole))
            .map(u => {
                const owner = u.role === 'owner';
                const shop = u.role === 'manager' || u.role === 'staff';
                const a = this.areasOf(u);
                const founder = owner && u.id === this.firstOwnerUid ? ` <span class="tag">${e(t('ui.owners.founder'))}</span>` : '';
                return `<tr data-person="${e(u.id)}"><th scope="row">${e(u.name || u.email || '')}${founder}<span class="row-meta">${e(shopRole(u.role))}</span></th>`
                    + `<td>${owner ? on : shop ? sw(u, 'aadhat', a.aadhat) : off}</td><td>${owner ? on : sw(u, 'rentals', !!a.rentals)}</td></tr>`;
            }).join('');
        box.innerHTML = `<h4 class="set-subtitle">${e(t('ui.team.areas'))}</h4>
            <table class="table role-table role-people">
                <colgroup><col><col class="role-col"><col class="role-col"></colgroup>
                <thead><tr><th scope="col">${e(t('ui.roles.person'))}</th><th scope="col">${e(t('ui.biz.shop'))}</th><th scope="col">${e(t('ui.biz.rentals'))}</th></tr></thead>
                <tbody>${rows}</tbody>
            </table>`;
    }

    /**
     * Owner: a person's Aadhat or Rentals on or off (D-086), saved at once (users/{uid}.aadhat, .rentRole: their
     * Rentals role, at their Aadhat role's level, or null for off). One of the two stays on.
     * @param {string} userId
     * @param {'aadhat'|'rentals'} area
     * @param {boolean} on
     * @returns {Promise<boolean>} true when saved
     */
    static async setArea(userId, area, on) {
        if (AppState.userRole !== 'owner') return false;
        const u = this.people?.find(x => x.id === userId);
        if (!u || u.role === 'owner' || !['aadhat', 'rentals'].includes(area)) return false;
        const shop = u.role === 'manager' || u.role === 'staff';
        if (area === 'aadhat' && !shop) return false;
        const now = this.areasOf(u);
        const next = { aadhat: area === 'aadhat' ? !!on : now.aadhat, rentals: area === 'rentals' ? !!on : !!now.rentals };
        if (shop && !next.aadhat && !next.rentals) {
            UIManager.showToast(t('msg.team.area_needed'));
            this.renderPeople();
            return false;
        }
        const data = area === 'aadhat' ? { aadhat: !!on }
            : { rentRole: on ? (['manager', 'member'].includes(u.rentRole) ? u.rentRole : rentRoleFor(u.role)) : null };
        try {
            await FirebaseService.updateUser(userId, data);
        } catch (error) {
            console.error('Areas not saved:', error);
            UIManager.showToast(t('msg.rent.save_failed'));
            this.renderPeople();
            return false;
        }
        Object.assign(u, data);
        AuditService.log(AuditService.ACTIONS.CHANGE_ROLE_ACCESS, { changes: `${userId}.${area}=${!!on}` }).catch(e => console.warn('Audit log failed:', e));
        UIManager.showToast(t('msg.team.areas_saved', { name: u.name || '' }));
        this.renderPeople();
        return true;
    }
}
