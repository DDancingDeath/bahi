/**
 * @fileoverview Admin Manager - owner-only panel: Users (approval, roles) and Data.
 * Labour, bill checks and the business name moved to Settings › Aadhat; the old
 * Configure tab opens that section.
 * @module modules/admin
 */

import { AppState } from '../utils/state.js';
import { UIManager } from '../ui/ui-manager.js';
import { Helpers } from '../utils/helpers.js';
import { FirebaseService } from '../firebase/firestore-service.js';
import { AuditService } from '../services/audit.js';
import { Exporter } from '../services/exporter.js';
import { todayLocalISO, formatDateTimeIN, formatDay, formatDayTime, toLocalISODate } from '../utils/dates.js';
import { verifyBackup, verifyBackupText, recordDrill, readLimited } from '../utils/backup-verify.js';
import { userCounts, activityByUser, activityRange, ACTIVITY_RANGES } from '../utils/user-activity.js';
import { historyLoadedFrom } from '../utils/history-window.js';
import { getLang } from '../i18n/index.js';
import { friendlyError } from '../utils/friendly-error.js';
import { buildBackup, isDeleteConfirmed, DELETE_CONFIRM_WORD, canClearCollection } from '../utils/data-export.js';
import { t, tn } from '../i18n/index.js';
import { UserAdmin, isRemovedProfile, logUserAction } from '../services/user-admin.js';
import { icon } from '../ui/icons.js';
import { ROLE_CHOICES, roleChangeCheck, activeOwnerIds, isActiveOwner, isFounderLocked, canHandOverFirstOwner } from '../utils/owner-roles.js';
import { moneyHtml, emptyState } from '../ui/components.js';
import { setPendingJoins } from '../utils/owner-alerts.js';
import { FIRST_RUN_TEAM_KEY } from '../utils/first-run.js';
import { safeSetItem } from '../utils/storage-full.js';
import { normalizeUsername, rolesFor, validPin, workerEmail, workerUsername } from '../utils/worker-accounts.js';
import { createWorkerAccount, workerEmailDomain } from '../firebase/repos/users.js';
import { personAreas, rentRoleFor } from '../utils/role-access.js';

const tx = (key, params) => Helpers.escapeHtml(t(key, params));
/** Most audit entries the activity report reads per tap. */
const ACTIVITY_LIMIT = 300;
/** Largest backup file checked on a phone (memory). */
const BACKUP_MAX_BYTES = 80 * 1024 * 1024;
/** Reasons readBackupFile gives; anything else thrown (a file moved away, a lapsed permission) is 'unreadable'. */
const BACKUP_READ_CODES = ['too_big', 'encrypted', 'gzip'];

/** Why a role change is refused (utils/owner-roles.js reasons). */
const ROLE_REFUSALS = {
    last_owner: 'msg.owners.last_owner',
    pending: 'msg.owners.approve_first',
    own_account: 'msg.users.cannot_change_own_account',
    founder: 'msg.owners.founder_locked'
};

/**
 * Admin Manager - owner-only panel
 * @namespace AdminManager
 */
const AdminManager = {
    /**
     * Current active tab
     * @type {string}
     */
    activeTab: 'users',

    /**
     * Storage stats data
     * @type {Object|null}
     */
    storageStats: null,

    /**
     * Initialize admin panel
     */
    async init() {
        if (AppState.userRole !== 'owner') {
            UIManager.showToast(t('msg.common.access_denied'), 'error');
            return;
        }
        this.renderTabs();
        this.renderContent();
    },

    /**
     * Render the tab buttons
     */
    renderTabs() {
        const container = document.getElementById('adminTabsContainer');
        if (!container) return;

        const sel = (id) => String(this.activeTab === id);
        container.innerHTML = `
            <div class="admin-tabs">
                <div class="tabs" role="tablist">
                    <button type="button" role="tab" aria-selected="${sel('users')}" data-onclick="admin.showTab('users')">${tx('ui.admin.tab_users')}</button>
                    <button type="button" role="tab" aria-selected="${sel('data')}" data-onclick="admin.showTab('data')">${tx('ui.admin.tab_data')}</button>
                </div>
                <button class="btn btn-ghost btn-sm admin-open-settings" type="button"
                        data-onclick="nav.showTab('settings-shop', event)">
                    ${icon('sliders', 'i-sm')} ${tx('ui.admin.shop_settings_link')}
                </button>
            </div>
        `;
    },

    /**
     * Switch tab
     * @param {string} tab - Tab name
     */
    showTab(tab) {
        // Old Configure tab: its items live in Settings › Aadhat now.
        if (tab === 'configure') {
            window.app?.nav?.showTab?.('settings-shop');
            return;
        }
        this.activeTab = tab;
        this.renderTabs();
        this.renderContent();
    },

    /**
     * Render content based on active tab
     */
    renderContent() {
        switch (this.activeTab) {
            case 'users':
                this.renderUsers();
                break;
            case 'data':
                this.renderData();
                break;
        }
    },

    /**
     * Admin › Users: the counts, where people are managed (Settings › Team, U-54) and the
     * per-person activity report.
     */
    async renderUsers() {
        const container = document.getElementById('adminContainer');
        if (!container) return;

        container.innerHTML = `
            <p class="admin-hint" id="adminUserCounts"></p>
            <section class="admin-section" id="adminTeamLink">
                <p class="admin-hint">${tx('ui.admin.people_in_team')}</p>
                <button type="button" class="btn btn-tonal" data-onclick="nav.showTab('settings-team', event)">${icon('users', 'i-sm')} ${tx('ui.admin.open_team')}</button>
            </section>

            <section class="admin-section" id="adminActivityCard">
                <h3>${tx('ui.admin.activity_title')}</h3>
                <p class="admin-hint">${tx('ui.admin.activity_hint')}</p>
                <div class="seg admin-range" role="group" id="adminActivityRange">
                    ${ACTIVITY_RANGES.map(r => `<button type="button" aria-pressed="false" data-range="${Helpers.escapeHtml(r)}" data-onclick="admin.showActivity('${Helpers.escapeJsAttr(r)}')">${tx(`ui.admin.range_${r}`)}</button>`).join('')}
                </div>
                <div id="adminActivity"></div>
            </section>
        `;

        await this.loadUsers();
    },

    /** The people lists: waiting to join, people, removed (their containers; loadUsers fills them). */
    peopleListsHtml() {
        return `
            <section class="admin-section" id="teamWaitingCard">
                <h4 class="set-subtitle">${tx('ui.team.waiting_to_join')}</h4>
                <p class="admin-hint">${tx('ui.users.approve_new_users_and_assign')}</p>
                <div class="panel" id="adminPendingUsers">
                    <p class="empty">${tx('ui.navigation.loading')}</p>
                </div>
            </section>

            <section class="admin-section">
                <h4 class="set-subtitle">${tx('ui.users.active_users')}</h4>
                <p class="admin-hint">${tx('ui.users.manage_existing_user_roles')}</p>
                <div class="panel" id="adminActiveUsers">
                    <p class="empty">${tx('ui.navigation.loading')}</p>
                </div>
            </section>

            <section class="admin-section" id="adminRemovedCard" hidden>
                <h4 class="set-subtitle">${tx('ui.admin.removed_users')}</h4>
                <p class="admin-hint">${tx('ui.admin.removed_users_hint')}</p>
                <div class="panel" id="adminRemovedUsers"></div>
            </section>`;
    },

    /**
     * Settings › Team (U-54): the one place where the owner approves, changes, resets and removes
     * people. One users read, when the group opens.
     * @returns {Promise<boolean>}
     */
    async renderTeam() {
        const card = document.getElementById('teamPeopleCard');
        const host = document.getElementById('teamPeople');
        const owner = AppState.userRole === 'owner';
        if (card) card.hidden = !owner;
        if (!host || !owner) return false;
        safeSetItem(`${FIRST_RUN_TEAM_KEY}.${AppState.currentUser?.uid || ''}`, '1');
        host.innerHTML = this.peopleListsHtml();
        await this.loadUsers();
        return true;
    },

    /**
     * Settings › Team › Add a worker without email (U-56): a username and a PIN make the worker's
     * sign-in (createWorkerAccount, in a second app so the owner stays signed in); the owner then
     * approves it with the chosen role, as any registration. Needs the internet.
     * @returns {Promise<boolean>} true when the account was made and approved
     */
    async addWorker() {
        if (AppState.userRole !== 'owner') return false;
        const $ = (id) => /** @type {HTMLInputElement|null} */ (document.getElementById(id));
        const msg = $('teamWorkerMessage');
        const say = (key, params, tone = 'neg') => {
            if (!msg) return;
            msg.hidden = false;
            msg.className = `notice ${tone}`;
            msg.textContent = t(key, params);
        };
        const name = ($('teamWorkerName')?.value || '').trim();
        const username = normalizeUsername($('teamWorkerUser')?.value);
        const pin = $('teamWorkerPin')?.value || '';
        const role = 'staff';
        if (!name) { say('msg.team.enter_name'); $('teamWorkerName')?.focus(); return false; }
        if (!username) { say('msg.team.bad_username'); $('teamWorkerUser')?.focus(); return false; }
        if (!validPin(pin)) { say('msg.team.bad_pin'); $('teamWorkerPin')?.focus(); return false; }
        if (typeof navigator !== 'undefined' && navigator.onLine === false) { say('msg.team.needs_internet'); return false; }
        const button = $('teamWorkerSubmit');
        if (button) button.disabled = true;
        try {
            const uid = await createWorkerAccount({ email: workerEmail(username, workerEmailDomain()), password: pin, name });
            await FirebaseService.updateUser(uid, {
                status: 'active',
                role,
                approvedAt: FirebaseService.serverTimestamp(),
                approvedBy: AppState.currentUser?.uid
            });
            logUserAction(AuditService.ACTIONS.APPROVE_USER, { targetUserId: uid, role, workerAccount: true });
            ['teamWorkerName', 'teamWorkerUser', 'teamWorkerPin'].forEach(id => { const el = $(id); if (el) el.value = ''; });
            say('msg.team.worker_added', { name, username }, 'pos');
            await this.loadUsers();
            return true;
        } catch (error) {
            console.error('Worker account not made:', error?.code || error);
            const code = String(error?.code || '');
            say(code === 'auth/email-already-in-use' ? 'msg.team.username_taken'
                : code === 'auth/network-request-failed' ? 'msg.team.needs_internet'
                    : code === 'auth/invalid-email' ? 'msg.team.bad_username'
                        : 'msg.team.not_made', { code: code || 'unknown' });
            return false;
        } finally {
            if (button) button.disabled = false;
        }
    },

    /**
     * Load users from Firestore
     */
    async loadUsers() {
        try {
            const users = await FirebaseService.loadUsers();
            
            const pendingUsers = [];
            const activeUsers = [];
            const removedUsers = [];
            
            users.forEach(user => {
                if (isRemovedProfile(user)) {
                    removedUsers.push(user);
                    return;
                }
                // Match logic from users.js: pending if status is pending OR no role assigned
                if (user.status === 'pending' || !user.role) {
                    pendingUsers.push(user);
                } else {
                    activeUsers.push(user);
                }
            });

            this.users = users;
            setPendingJoins(pendingUsers.length);
            this.firstOwnerUid = await this.readFirstOwner();
            this.renderCounts(users);
            this.renderPendingUsers(pendingUsers);
            this.renderActiveUsers(activeUsers);
            this.renderRemovedUsers(removedUsers);
        } catch (error) {
            console.error('Error loading users:', error);
            UIManager.showToast(t('msg.common.failed_load_users'), 'error');
        }
    },

    /**
     * Removed and rejected people (#84), each with Restore (back to pending).
     * @param {Array} users
     */
    renderRemovedUsers(users) {
        const card = document.getElementById('adminRemovedCard');
        const container = document.getElementById('adminRemovedUsers');
        if (!card || !container) return;
        card.hidden = users.length === 0;
        container.innerHTML = users.map(user => this.userHtml(user, 'removed')).join('');
    },

    /**
     * One person in a Users list: name, email and a tag, with their buttons below.
     * @param {Object} user
     * @param {'pending'|'active'|'removed'} kind
     */
    userHtml(user, kind) {
        const isMe = kind === 'active' && user.id === AppState.currentUser?.uid;
        const myActions = isMe && user.role === 'owner' ? this.ownRoleActionHtml(user) : '';
        return `
            <div class="admin-user">
                <div class="row">
                    <div class="row-main">
                        <div class="row-title">${Helpers.escapeHtml(user.name || t('ui.reports.unknown'))}${isMe ? ` <span class="tag">${tx('ui.admin.you')}</span>` : ''}</div>
                        <div class="row-meta">${Helpers.escapeHtml(workerUsername(user.email) ? t('ui.team.username_is', { username: workerUsername(user.email) }) : (user.email || ''))}</div>
                    </div>
                    <div class="row-trail">${this.userTagHtml(user, kind)}</div>
                </div>
                ${isMe ? myActions : this.userActionsHtml(user, kind)}
            </div>`;
    },

    /** An owner's own row: only Edit role (step down; another owner must exist). */
    ownRoleActionHtml(user) {
        return `<div class="admin-user-actions">
                    <button type="button" class="btn btn-sm btn-tonal" data-onclick="admin.showChangeRole('${Helpers.escapeJsAttr(user.id)}', '${Helpers.escapeJsAttr(user.name || '')}', 'owner')">
                        ${icon('sliders', 'i-sm')} ${tx('ui.admin.edit_role')}
                    </button>
                </div>`;
    },

    /** settings/team.firstOwnerUid (owner), or null when it can't be read: the rules still protect them. */
    async readFirstOwner() {
        if (AppState.userRole !== 'owner') return null;
        try {
            return await FirebaseService.loadFirstOwner();
        } catch (e) {
            console.warn('First owner not read:', e?.code || e);
            return null;
        }
    },

    /** True when this row is the first owner (an active owner). */
    isFounder(user) {
        return !!this.firstOwnerUid && user?.id === this.firstOwnerUid && isActiveOwner(user);
    },

    /** The person's status (pending, removed / rejected) or role; the first owner also gets "Founder". */
    userTagHtml(user, kind) {
        if (kind === 'removed') return `<span class="tag neg">${tx(user.status === 'rejected' ? 'ui.admin.status_rejected' : 'ui.admin.status_removed')}</span>`;
        if (kind === 'pending') return `<span class="tag warn">${tx('ui.admin.pending')}</span>`;
        const founder = this.isFounder(user) ? `<span class="tag">${tx('ui.owners.founder')}</span> ` : '';
        return `${founder}<span class="tag${user.role === 'owner' ? ' info' : ''}">${Helpers.escapeHtml(Helpers.roleLabel(user.role))}</span>`;
    },

    /** Restore (removed), role + Approve / Reject (pending), Edit role / Reset password / Delete (active). */
    userActionsHtml(user, kind) {
        const id = Helpers.escapeJsAttr(user.id);
        const safeName = Helpers.escapeJsAttr(user.name || '');
        if (kind === 'removed') {
            return `<div class="admin-user-actions">
                    <button type="button" class="btn btn-sm btn-tonal" data-onclick="admin.restoreUser('${id}', '${safeName}')">
                        ${icon('refresh', 'i-sm')} ${tx('ui.admin.restore')}
                    </button>
                </div>`;
        }
        if (kind === 'pending') {
            // Role, Aadhat and Rentals in one place (D-086), filled from the role's defaults
            const d = personAreas('staff', null, AppState.settings?.roleAccess);
            const sid = Helpers.escapeHtml(user.id);
            const area = (key, label, on) => `<label class="set-toggle"><span>${tx(label)}</span><input type="checkbox" class="switch" id="area-${key}-${sid}"${on ? ' checked' : ''}></label>`;
            return `<div class="admin-user-actions">
                    <select class="input admin-role-pick" id="role-${sid}" data-onchange="admin.pendingRoleChanged('${id}')">
                        <option value="staff">${Helpers.escapeHtml(Helpers.roleLabel('staff'))}</option>
                        ${rolesFor(user.email).includes('manager') ? `<option value="manager">${Helpers.escapeHtml(Helpers.roleLabel('manager'))}</option>` : ''}
                    </select>
                    ${area('aadhat', 'ui.biz.shop', d.aadhat)}
                    ${area('rentals', 'ui.biz.rentals', !!d.rentals)}
                    <button type="button" class="btn btn-sm btn-tonal btn-approve" data-onclick="admin.approveUser('${id}')">
                        ${icon('check', 'i-sm')} ${tx('ui.admin.approve')}
                    </button>
                    <button type="button" class="btn btn-sm btn-reject" data-onclick="admin.rejectUser('${id}')">
                        ${icon('x', 'i-sm')} ${tx('ui.admin.reject')}
                    </button>
                </div>`;
        }
        const canChangeRole = user.role !== 'staff' || rolesFor(user.email).length > 1;
        const me = AppState.currentUser?.uid;
        const reset = workerUsername(user.email) ? '' : `<button type="button" class="btn btn-sm" data-onclick="admin.resetUserPassword('${id}', '${Helpers.escapeJsAttr(user.email || '')}')">
                        ${icon('lock', 'i-sm')} ${tx('ui.admin.reset_password')}
                    </button>`;
        if (isFounderLocked(user, this.firstOwnerUid, me)) {
            return `<div class="admin-user-actions">
                    ${reset}
                </div>
                <p class="admin-hint">${tx('msg.owners.founder_locked')}</p>`;
        }
        const handOver = canHandOverFirstOwner({ actor: { id: me, role: AppState.userRole }, target: user, firstOwnerUid: this.firstOwnerUid })
            ? `<button type="button" class="btn btn-sm" data-onclick="admin.handOverFirstOwner('${id}', '${safeName}')">
                        ${icon('user', 'i-sm')} ${tx('ui.owners.make_founder')}
                    </button>`
            : '';
        return `<div class="admin-user-actions">
                    ${canChangeRole ? `<button type="button" class="btn btn-sm btn-tonal" data-onclick="admin.showChangeRole('${id}', '${safeName}', '${Helpers.escapeJsAttr(user.role)}')">
                        ${icon('sliders', 'i-sm')} ${tx('ui.admin.edit_role')}
                    </button>` : ''}
                    ${handOver}
                    ${reset}
                    <button type="button" class="btn btn-sm btn-danger-outline" data-onclick="admin.deleteUser('${id}', '${safeName}')">
                        ${icon('x', 'i-sm')} ${tx('ui.confirm.delete_user')}
                    </button>
                </div>`;
    },

    /**
     * The first owner hands "Founder" to another owner (confirmation first); afterwards only that owner
     * can change or remove themself, and this owner is no longer protected.
     * @returns {Promise<boolean>} true when handed over
     */
    async handOverFirstOwner(userId, userName) {
        const actor = { id: AppState.currentUser?.uid, role: AppState.userRole };
        const target = (this.users || []).find(u => u.id === userId);
        if (!canHandOverFirstOwner({ actor, target, firstOwnerUid: this.firstOwnerUid })) {
            UIManager.showToast(t('msg.common.access_denied'), 'error');
            return false;
        }
        const ok = await UIManager.showModal(t('msg.owners.confirm_make_founder', { userName: userName || '' }),
            t('ui.owners.make_founder'), true, { confirmLabel: t('ui.owners.make_founder'), danger: true });
        if (!ok) return false;
        try {
            UIManager.showLoading();
            await FirebaseService.handOverFirstOwner(userId);
            logUserAction(AuditService.ACTIONS.CHANGE_USER_ROLE, { targetUserId: userId, targetName: userName || '', from: 'owner', to: 'founder' });
            UIManager.showToast(t('msg.owners.founder_handed', { userName: userName || '' }));
            await this.loadUsers();
            return true;
        } catch (error) {
            console.error('Error handing over the first owner:', error);
            UIManager.showToast(t('msg.common.failed_change_role'), 'error');
            return false;
        } finally {
            UIManager.hideLoading();
        }
    },

    /** People loaded for the Users tab (names for the activity report). */
    users: [],
    /** settings/team.firstOwnerUid as loaded with the people (owner). */
    firstOwnerUid: null,
    activitySeq: 0,

    /** ADM-1: counts by role, pending and removed, from the list already loaded. */
    renderCounts(users) {
        const el = document.getElementById('adminUserCounts');
        if (!el) return;
        const c = userCounts(users, isRemovedProfile);
        el.textContent = t('ui.admin.counts', {
            owner: c.owner, manager: c.manager, member: c.member, pending: c.pending, removed: c.removed
        });
    },

    /**
     * Per-person activity (#145): bills from the bills on this phone, payments,
     * edits, voids and sign-ins from the audit log of the range (one read of at
     * most ACTIVITY_LIMIT entries, only when tapped).
     * @param {'today'|'week'|'month'|'last_month'} range
     */
    async showActivity(range = 'week') {
        if (AppState.userRole !== 'owner') return;
        const host = document.getElementById('adminActivity');
        if (!host || !ACTIVITY_RANGES.includes(range)) return;
        document.querySelectorAll('#adminActivityRange [data-range]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.range === range)));
        host.innerHTML = `<p class="empty">${tx('ui.navigation.loading')}</p>`;
        const seq = ++this.activitySeq;
        const { from, to } = activityRange(range);
        let audit = [];
        let auditFailed = false;
        try {
            audit = await AuditService.getLogsBetween(from, to, ACTIVITY_LIMIT);
        } catch (error) {
            console.warn('Activity: audit log not read:', error?.code || error);
            auditFailed = true;
        }
        // A later tap (another range) wins.
        if (seq !== this.activitySeq) return;
        const bills = [...(AppState.purchaseHistory || []), ...(AppState.retailSalesHistory || []), ...(AppState.salesHistory || [])];
        const rows = activityByUser({ bills, audit, from, to });
        const names = new Map((this.users || []).map(u => [u.id, u.name || u.email || '']));
        const notes = [];
        if (auditFailed) notes.push(t('ui.admin.activity_audit_failed'));
        else if (audit.length >= ACTIVITY_LIMIT) notes.push(t('ui.admin.activity_limited', { count: ACTIVITY_LIMIT }));
        const loadedFrom = historyLoadedFrom();
        if (loadedFrom && loadedFrom > from) notes.push(t('ui.admin.activity_bills_from', { date: formatDay(loadedFrom, { lang: getLang() }) }));
        const noteHtml = notes.map(n => `<p class="notice admin-note">${Helpers.escapeHtml(n)}</p>`).join('');
        if (!rows.length) {
            host.innerHTML = `${noteHtml}${emptyState({ icon: 'list', title: t('ui.admin.activity_none') })}`;
            return;
        }
        const cell = (v) => `<td class="num">${Helpers.escapeHtml(String(v))}</td>`;
        host.innerHTML = `${noteHtml}
            <div class="panel admin-table-wrap"><table class="table admin-activity-table">
                <thead><tr><th>${tx('ui.admin.col_person')}</th><th class="num">${tx('ui.admin.col_bills')}</th>
                    <th class="num">${tx('ui.admin.col_bill_total')}</th><th class="num">${tx('ui.admin.col_payments')}</th>
                    <th class="num">${tx('ui.admin.col_edits')}</th><th class="num">${tx('ui.admin.col_voids')}</th>
                    <th class="num">${tx('ui.admin.col_last_active')}</th></tr></thead>
                <tbody>${rows.map(r => `<tr data-uid="${Helpers.escapeHtml(r.uid)}"><td>${Helpers.escapeHtml(names.get(r.uid) || t('ui.reports.unknown'))}</td>`
                    + cell(r.bills) + `<td class="num">${moneyHtml(r.billTotal)}</td>` + cell(r.payments) + cell(r.edits) + cell(r.voids)
                    + cell(r.lastActive ? formatDateTimeIN(new Date(r.lastActive)) : '—') + '</tr>').join('')}</tbody>
            </table></div>`;
    },

    /**
     * Render pending users list
     * @param {Array} users - Pending users
     */
    renderPendingUsers(users) {
        const container = document.getElementById('adminPendingUsers');
        if (!container) return;

        if (users.length === 0) {
            container.innerHTML = emptyState({ icon: 'check', tone: 'pos', title: t('ui.admin.no_pending') });
            return;
        }

        container.innerHTML = users.map(user => this.userHtml(user, 'pending')).join('');
    },

    /**
     * Render active users list
     * @param {Array} users - Active users
     */
    renderActiveUsers(users) {
        const container = document.getElementById('adminActiveUsers');
        if (!container) return;

        if (users.length === 0) {
            container.innerHTML = emptyState({ icon: 'user', title: t('ui.admin.no_active_users') });
            return;
        }

        container.innerHTML = users.map(user => this.userHtml(user, 'active')).join('');
    },

    /**
     * Approve a user
     * @param {string} userId - User ID
     */
    /** A waiting person's role changed: their Aadhat and Rentals switches take that role's defaults (D-086). */
    pendingRoleChanged(userId) {
        const role = /** @type {?HTMLSelectElement} */ (document.getElementById(`role-${userId}`))?.value || 'staff';
        const d = personAreas(role, null, AppState.settings?.roleAccess);
        const set = (key, on) => { const el = /** @type {?HTMLInputElement} */ (document.getElementById(`area-${key}-${userId}`)); if (el) el.checked = on; };
        set('aadhat', d.aadhat);
        set('rentals', !!d.rentals);
    },

    async approveUser(userId) {
        const roleSelect = document.getElementById(`role-${userId}`);
        const person = this.users.find(u => u.id === userId);
        const role = rolesFor(person?.email).includes(roleSelect?.value) ? roleSelect.value : 'staff';
        // Their own Aadhat and Rentals (D-086); one stays on
        const checked = (key, fallback) => { const el = /** @type {?HTMLInputElement} */ (document.getElementById(`area-${key}-${userId}`)); return el ? el.checked : fallback; };
        const d = personAreas(role, null, AppState.settings?.roleAccess);
        const aadhat = checked('aadhat', d.aadhat);
        const rentals = checked('rentals', !!d.rentals);
        if (!aadhat && !rentals) {
            UIManager.showToast(t('msg.team.area_needed'), 'warning');
            return;
        }

        try {
            UIManager.showLoading();
            await FirebaseService.updateUser(userId, {
                status: 'active',
                role: role,
                aadhat,
                rentRole: rentals ? rentRoleFor(role) : null,
                approvedAt: FirebaseService.serverTimestamp(),
                approvedBy: AppState.currentUser?.uid
            });

            logUserAction(AuditService.ACTIONS.APPROVE_USER, { targetUserId: userId, role });
            UIManager.showToast(t('msg.common.user_approved_as', { roleLabel: Helpers.roleLabel(role) }));
            await this.loadUsers();
        } catch (error) {
            console.error('Error approving user:', error);
            UIManager.showToast(t('msg.common.failed_approve_user'), 'error');
        } finally {
            UIManager.hideLoading();
        }
    },

    /**
     * Reject a user
     * @param {string} userId - User ID
     */
    async rejectUser(userId) {
        const rejected = await UserAdmin.rejectUser(userId);
        if (rejected) await this.loadUsers();
        return rejected;
    },

    /**
     * Restore a removed or rejected person as a pending registration (#84)
     * @param {string} userId - User ID
     * @param {string} userName - User name
     */
    async restoreUser(userId, userName) {
        const restored = await UserAdmin.restoreUser(userId, userName);
        if (restored) await this.loadUsers();
        return restored;
    },

    /**
     * Owner: pick Member / Manager / Owner for a person (or step down yourself), confirm, then save
     * the role and the owner list together (utils/owner-roles.js has the checks the rules make).
     * @param {string} userId - User ID
     * @param {string} userName - User name
     * @param {string} currentRole - Current role
     * @returns {Promise<boolean>} true when the role changed
     */
    async showChangeRole(userId, userName, currentRole) {
        const actor = { id: AppState.currentUser?.uid, role: AppState.userRole };
        if (actor.role !== 'owner') {
            UIManager.showToast(t('msg.common.access_denied'), 'error');
            return false;
        }
        const target = (this.users || []).find(u => u.id === userId) || { id: userId, name: userName, role: currentRole, status: 'active' };
        const from = target.role || currentRole;
        const next = await this.pickRole(userName, from, target.email);
        if (!next || next === from) return false;
        if (next !== 'staff' && workerUsername(target.email)) {
            UIManager.showToast(t('msg.team.member_only'), 'warning');
            return false;
        }
        const check = roleChangeCheck({ actor, target, next, users: this.users, firstOwnerUid: this.firstOwnerUid });
        if (!check.ok) {
            UIManager.showToast(t(ROLE_REFUSALS[check.reason] || 'msg.common.access_denied'), 'error');
            return false;
        }
        if (!(await this.confirmRoleChange(check.kind, userName, from, next))) return false;
        const ownerChange = check.kind === 'promote' ? 'add' : check.kind === 'plain' ? null : 'remove';
        try {
            UIManager.showLoading();
            if (ownerChange === 'remove') {
                const listed = await FirebaseService.ensureOwnersListed(activeOwnerIds(this.users));
                if (!listed.some(id => id !== userId)) throw Object.assign(new Error('last owner'), { code: 'last-owner' });
            }
            // Rentals stays at the Aadhat role's level (D-086)
            const rentFollows = userId !== AppState.currentUser?.uid && ['manager', 'member'].includes(target.rentRole) && ['manager', 'staff'].includes(next);
            await FirebaseService.changeUserRole(userId, { role: next, ...(rentFollows ? { rentRole: rentRoleFor(next) } : {}) }, ownerChange,
                check.kind === 'demote' ? { notifyRole: next } : {});
            logUserAction(AuditService.ACTIONS.CHANGE_USER_ROLE, { targetUserId: userId, targetName: userName || '', from, to: next });
            if (check.kind === 'step_down') {
                UIManager.showToast(t('msg.owners.stepped_down', { roleLabel: Helpers.roleLabel(next) }));
                this.restartAfterStepDown();
                return true;
            }
            UIManager.showToast(t('msg.admin.role_changed', { roleLabel: Helpers.roleLabel(next) }));
            await this.loadUsers();
            return true;
        } catch (error) {
            console.error('Error changing role:', error);
            UIManager.showToast(t(error?.code === 'last-owner' ? 'msg.owners.last_owner' : 'msg.common.failed_change_role'), 'error');
            return false;
        } finally {
            UIManager.hideLoading();
        }
    },

    /** After stepping down the app starts again, so every page follows the new role. */
    restartAfterStepDown() {
        setTimeout(() => window.location.reload(), 1500);
    },

    /**
     * The role choice: Member / Manager / Owner, the current one marked. A sign-in without email (U-56) is
     * only offered Member.
     * @returns {Promise<string|null>} the role picked, null on Cancel
     */
    pickRole(userName, current, email) {
        const html = `<h3 class="dialog-title">${tx('ui.owners.pick_title', { userName: userName || '' })}</h3>
            <p>${tx('ui.owners.pick_hint')}</p>`;
        const choices = workerUsername(email) ? ROLE_CHOICES.filter(role => role === 'staff' || role === current) : ROLE_CHOICES;
        const buttons = choices.map(role => ({
            text: role === current ? t('ui.owners.role_now', { roleLabel: Helpers.roleLabel(role) }) : Helpers.roleLabel(role),
            value: role,
            class: role === current ? 'btn btn-tonal' : 'btn'
        }));
        return UIManager.showCustomModal(html, [...buttons, { text: t('ui.modals.cancel'), value: null, class: 'btn btn-ghost' }]);
    },

    /** The confirmation for each kind of change; giving or taking the owner role says what it means. */
    confirmRoleChange(kind, userName, from, next) {
        const roleLabel = Helpers.roleLabel(next);
        if (kind === 'promote') {
            return UIManager.showModal(t('msg.owners.confirm_make_owner', { userName }), t('msg.owners.make_owner'), true,
                { confirmLabel: t('msg.owners.make_owner'), danger: true });
        }
        if (kind === 'demote') {
            return UIManager.showModal(t('msg.owners.confirm_demote_owner', { userName, roleLabel }), t('msg.owners.remove_owner'), true,
                { confirmLabel: t('msg.owners.remove_owner'), danger: true });
        }
        if (kind === 'step_down') {
            const founderNote = this.firstOwnerUid && this.firstOwnerUid === AppState.currentUser?.uid
                ? `\n\n${t('msg.owners.founder_step_down')}` : '';
            return UIManager.showModal(t('msg.owners.confirm_step_down', { roleLabel }) + founderNote, t('msg.owners.step_down'), true,
                { confirmLabel: t('msg.owners.step_down'), danger: true });
        }
        return UIManager.showModal(
            t('msg.admin.change_s_role_from', { userName, roleLabel: Helpers.roleLabel(from), roleLabel2: roleLabel }),
            t('msg.admin.change_role'),
            true,
            { confirmLabel: t('msg.admin.change_role') }
        );
    },

    /**
     * Send a password-reset email to a user (owner only)
     * @param {string} userId - User document ID
     * @param {string} email - User's email address
     */
    async resetUserPassword(userId, email) {
        return UserAdmin.resetPassword(userId, email);
    },

    /**
     * Remove a user's access (owner only); see services/user-admin.js
     * @param {string} userId - User document ID
     * @param {string} userName - User's display name
     */
    async deleteUser(userId, userName) {
        const removed = await UserAdmin.removeUser(userId, userName, this.users, this.firstOwnerUid);
        if (removed) await this.loadUsers();
        return removed;
    },

    /**
     * Render Data tab
     */
    renderData() {
        const container = document.getElementById('adminContainer');
        if (!container) return;

        container.innerHTML = `
            <section class="panel panel-pad admin-section">
                <h3>${icon('grid')} ${tx('ui.admin.storage_title')}</h3>
                <p class="admin-hint">${tx('ui.admin.storage_hint')}</p>
                <button type="button" class="btn btn-tonal admin-action" data-onclick="admin.loadStorageStats()">
                    ${icon('refresh', 'i-sm')} ${tx('ui.admin.storage_calc')}
                </button>
                <div id="adminStorageStats"></div>
            </section>

            <section class="panel panel-pad admin-section" id="adminBackupCheck">
                <h3>${icon('shield')} ${tx('ui.backup.title')}</h3>
                <p class="admin-hint">${tx('ui.backup.hint')}</p>
                <label class="btn btn-tonal admin-action backup-pick">
                    ${icon('file', 'i-sm')} ${tx('ui.backup.pick')}
                    <input type="file" id="adminBackupFile" accept=".json,.gz,application/json,application/gzip" hidden data-onchange="admin.checkBackupInput(this)">
                </label>
                <div id="adminBackupResult" aria-live="polite"></div>
                <details class="backup-restore-guide">
                    <summary><strong>${tx('ui.backup.restore_title')}</strong></summary>
                    <ol>
                        <li>${tx('ui.backup.step_get')}</li>
                        <li>${tx('ui.backup.step_check')}</li>
                        <li>${tx('ui.backup.step_drill')}</li>
                        <li>${tx('ui.backup.step_restore')}</li>
                    </ol>
                    <p class="admin-hint">${tx('ui.backup.restore_note')}</p>
                </details>
            </section>

            <section class="panel panel-pad admin-section" id="adminDueFields">
                <h3>${icon('receipt')} ${tx('ui.duefix.title')}</h3>
                <p class="admin-hint">${tx('ui.duefix.hint')}</p>
                <button type="button" class="btn btn-tonal admin-action" data-onclick="admin.checkDueFields()">
                    ${icon('search', 'i-sm')} ${tx('ui.duefix.check')}
                </button>
                <div id="adminDueFieldsResult" aria-live="polite">${this.dueFieldsLastRunHtml()}</div>
            </section>
            <section class="panel panel-pad admin-section danger-zone">
                <h3 class="tone-neg">${icon('alert')} ${tx('ui.admin.danger_zone')}</h3>
                <p class="admin-hint">${tx('ui.admin.danger_hint')}</p>
                <button type="button" class="btn btn-danger" data-onclick="admin.clearAllData()">
                    ${icon('trash', 'i-sm')} ${tx('ui.admin.clear_all')}
                </button>
            </section>
        `;

        // If we have cached stats, show them
        if (this.storageStats) {
            this.displayStorageStats(this.storageStats);
        }
    },

    /** The last due backfill (DUE-BACKFILL, #126) as recorded, for the Data tab. */
    dueFieldsLastRunHtml() {
        const last = FirebaseService.dueBackfillState?.();
        if (!last) return '';
        return `<p class="admin-hint">${tx('ui.duefix.last_run', { date: formatDayTime(last.at, { lang: getLang() }) || '', written: last.written || 0 })}</p>`;
    },

    /**
     * DUE-BACKFILL check (#126), a dry run: reads every bill once and says how many store their due
     * other than once, as a number in payment.due. Writes nothing.
     */
    async checkDueFields() {
        if (AppState.userRole !== 'owner' || Helpers.isBusy('due-fields')) return;
        if (!(await UIManager.showModal(t('msg.duefix.check_confirm'), t('ui.duefix.title'), true, { confirmLabel: t('ui.confirm.check_bills') }))) return;
        const box = document.getElementById('adminDueFieldsResult');
        await Helpers.runExclusive('due-fields', '#adminDueFields button', async () => {
            try {
                if (box) box.textContent = t('ui.duefix.checking');
                const check = await FirebaseService.checkDueFields();
                this.dueFieldsCheck = check;
                if (!box) return;
                const count = check.todo.length;
                box.innerHTML = `<p>${tx('ui.duefix.checked', { checked: check.checked })}</p>`
                    + (count
                        ? `<p>${tx('ui.duefix.todo', { count, missing: check.byReason.missing, notNumber: check.byReason.notNumber })}</p>
                           <button type="button" class="btn btn-primary admin-action" data-onclick="admin.backfillDueFields()">${icon('check', 'i-sm')} ${tx(count === 1 ? 'ui.duefix.run_one' : 'ui.duefix.run', { count })}</button>`
                        : `<p>${tx('ui.duefix.none')}</p>`)
                    + (check.changes.length ? `<p>${tx('ui.duefix.changes', { count: check.changes.length })}</p>` : '');
            } catch (error) {
                console.error('Due check failed:', error);
                if (box) box.textContent = t(error?.code === 'unavailable' ? 'msg.duefix.offline' : 'msg.duefix.failed');
            }
        });
    },

    /**
     * DUE-BACKFILL (#126): stores the due once in payment.due on the bills the check listed
     * (each re-read in a transaction, so a payment meanwhile is kept), with one audit entry.
     * No figure on any screen changes.
     */
    async backfillDueFields() {
        const check = this.dueFieldsCheck;
        if (AppState.userRole !== 'owner' || Helpers.isBusy('due-fields') || !check?.todo.length) return;
        const count = check.todo.length;
        if (!(await UIManager.showModal(t('msg.duefix.run_confirm', { count }), t('ui.duefix.title'), true, { confirmLabel: t('ui.confirm.update_bills') }))) return;
        const box = document.getElementById('adminDueFieldsResult');
        await Helpers.runExclusive('due-fields', '#adminDueFields button', async () => {
            try {
                if (box) box.textContent = t('ui.duefix.running');
                const result = await FirebaseService.backfillDueFields(check.todo, check.checked);
                this.dueFieldsCheck = null;
                AuditService.note(AuditService.ACTIONS.DUE_BACKFILL, {
                    checked: check.checked, listed: count, written: result.written, failed: result.failed, ...check.byReason
                });
                if (box) {
                    box.textContent = (result.failed ? t('ui.duefix.done_failed', { written: result.written, failed: result.failed }) : tn('ui.duefix.done', result.written, { written: result.written }));
                }
            } catch (error) {
                console.error('Due backfill failed:', error);
                if (box) box.textContent = t('msg.duefix.failed');
            }
        });
    },
    /**
     * The text of a chosen backup file (#63): a .json, or a .json.gz unpacked on the
     * phone; an encrypted .enc file is refused (decrypt it first, tools/backup/README.md).
     * @param {File} file
     * @returns {Promise<string>} throws an Error whose `code` is a backup problem code
     */
    async readBackupFile(file) {
        const fail = (code) => Object.assign(new Error(code), { code });
        if (file.size > BACKUP_MAX_BYTES) throw fail('too_big');
        const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
        if (String.fromCharCode(...head) === 'Salted__' || /\.enc$/i.test(file.name || '')) throw fail('encrypted');
        if (head[0] === 0x1f && head[1] === 0x8b) {
            if (typeof DecompressionStream === 'undefined') throw fail('gzip');
            // Unpacked size counts too: a small .gz can unpack to more than a phone can hold.
            const text = await readLimited(file.stream().pipeThrough(new DecompressionStream('gzip')), BACKUP_MAX_BYTES);
            if (text === null) throw fail('too_big');
            return text;
        }
        return file.text();
    },

    /**
     * Checks a backup file on this phone, read-only (#63): nothing is uploaded or written
     * to the database. A good one is the owner's restore drill: recorded on this phone
     * (REM-3 on Today) and in the audit log.
     * @param {File} file
     * @returns {Promise<Object|null>} verifyBackup() result
     */
    async checkBackupFile(file) {
        if (!file || AppState.userRole !== 'owner') return null;
        const box = document.getElementById('adminBackupResult');
        if (box) box.innerHTML = `<p>${tx('ui.backup.checking')}</p>`;
        const now = Date.now();
        let result;
        try {
            result = verifyBackupText(await this.readBackupFile(file), now);
        } catch (e) {
            result = verifyBackup(null, now);
            result.problems[0] = { code: typeof e?.code === 'string' && BACKUP_READ_CODES.includes(e.code) ? e.code : 'unreadable' };
        }
        if (result.ok) {
            const uid = AppState.currentUser?.uid || '';
            recordDrill(localStorage, { uid, at: now, exportedAt: result.exportedAt, docs: result.totalDocs });
            AuditService.note(AuditService.ACTIONS.BACKUP_CHECK, {
                recordsChecked: result.totalDocs,
                date: result.exportedAt ? toLocalISODate(new Date(result.exportedAt)) : null
            });
        }
        if (box) box.innerHTML = this.backupResultHtml(result);
        return result;
    },

    backupResultHtml(r) {
        const e = (v) => Helpers.escapeHtml(String(v ?? ''));
        const lang = getLang();
        if (!r.ok) {
            const items = r.problems.map(p => `<li>${e(t(`ui.backup.p_${p.code}`, { coll: p.coll, at: p.at, id: p.id, file: p.file, manifest: p.manifest }))}</li>`).join('');
            const more = r.problemCount > r.problems.length ? `<p>${e(tn('ui.backup.more_problems', r.problemCount - r.problems.length))}</p>` : '';
            return `<div class="notice neg backup-result backup-bad" data-backup-ok="false">${icon('x', 'i-sm')}<div class="grow"><p><b>${e(t('ui.backup.bad'))}</b></p><ul>${items}</ul>${more}</div></div>`;
        }
        const rows = [...r.collections, ...r.subcollections].map(c => `<tr><td lang="en" translate="no">${e(c.name)}</td><td class="num">${e(c.docs.toLocaleString('en-IN'))}</td></tr>`).join('');
        const lines = [
            t('ui.backup.good_docs', { docs: r.totalDocs.toLocaleString('en-IN'), collections: r.collections.length }),
            r.exportedAt ? tn('ui.backup.good_saved', r.ageDays, { when: formatDayTime(r.exportedAt, { lang }), days: r.ageDays }) : '',
            r.newestBillAt ? t('ui.backup.good_newest', { when: formatDay(r.newestBillAt, { lang }) }) : ''
        ].filter(Boolean);
        return `<div class="notice pos backup-result backup-good" data-backup-ok="true">${icon('check', 'i-sm')}<div class="grow"><p><b>${e(t('ui.backup.good'))}</b></p>`
            + lines.map(l => `<p>${e(l)}</p>`).join('')
            + (r.ageDays > 2 ? `<p class="backup-warn tone-warn">${icon('alert', 'i-sm')} ${e(t('ui.backup.old', { days: r.ageDays }))}</p>` : '')
            + `<details><summary>${e(t('ui.backup.counts'))}</summary><table class="table backup-counts">${rows}</table></details></div></div>`;
    },

    /**
     * Load storage statistics
     */
    async loadStorageStats() {
        try {
            UIManager.showLoading();
            
            const collections = [
                { name: 'items', labelKey: 'ui.admin.col_items' },
                { name: 'purchases', labelKey: 'ui.admin.col_purchases' },
                { name: 'retailSales', labelKey: 'ui.admin.col_retail_sales' },
                { name: 'wholesaleSales', labelKey: 'ui.admin.col_wholesale_sales' },
                { name: 'expenses', labelKey: 'ui.admin.col_expenses' },
                { name: 'stockAdjustments', labelKey: 'ui.admin.col_stock_adjustments' },
                { name: 'withdrawals', labelKey: 'ui.admin.col_withdrawals' },
                { name: 'cashManagement', labelKey: 'ui.admin.col_cash_management' },
                { name: 'users', labelKey: 'ui.admin.col_users' },
                { name: 'auditLogs', labelKey: 'ui.admin.col_audit_logs' },
                { name: 'telemetry', labelKey: 'ui.admin.col_telemetry' }
            ];

            let totalDocs = 0;
            const breakdown = [];

            for (const col of collections) {
                try {
                    const count = await FirebaseService.countDocuments(col.name);
                    totalDocs += count;
                    breakdown.push({
                        ...col,
                        count: count
                    });
                } catch (e) {
                    breakdown.push({
                        ...col,
                        count: 0
                    });
                }
            }

            // Rough estimate: ~1KB per document average
            const estimatedSizeKB = totalDocs * 1;
            const estimatedSize = estimatedSizeKB > 1024 
                ? (estimatedSizeKB / 1024).toFixed(1) + ' MB'
                : estimatedSizeKB + ' KB';

            this.storageStats = {
                totalDocs,
                estimatedSize,
                breakdown
            };

            this.displayStorageStats(this.storageStats);
        } catch (error) {
            console.error('Error loading storage stats:', error);
            UIManager.showToast(t('msg.admin.failed_load_storage_stats'), 'error');
        } finally {
            UIManager.hideLoading();
        }
    },

    /**
     * Display storage statistics
     * @param {Object} stats - Storage stats
     */
    displayStorageStats(stats) {
        const container = document.getElementById('adminStorageStats');
        if (!container) return;

        container.innerHTML = `
            <div class="panel metrics admin-storage">
                <div class="metric">
                    <div class="metric-label">${tx('ui.admin.total_docs')}</div>
                    <div class="metric-value">${Helpers.escapeHtml(stats.totalDocs)}</div>
                </div>
                <div class="metric">
                    <div class="metric-label">${tx('ui.admin.est_size')}</div>
                    <div class="metric-value">${Helpers.escapeHtml(stats.estimatedSize)}</div>
                </div>
            </div>
            <div class="panel admin-storage">
                ${stats.breakdown.map(col => `
                    <div class="row collection-item">
                        <span class="row-main">${tx(col.labelKey)}</span>
                        <span class="row-trail row-amt">${Helpers.escapeHtml(col.count)}</span>
                    </div>
                `).join('')}
            </div>
        `;
    },

    /**
     * Saves a JSON backup on this device: the share sheet on phones (so it can
     * go to Drive/WhatsApp), a normal download elsewhere.
     * @param {Object} backup
     * @param {string} filename
     * @returns {Promise<boolean>} true when the share sheet or download was started (the browser
     *   can't confirm the file was kept); false when sharing was cancelled, or in the Android app
     *   when sharing isn't available (its WebView drops downloads)
     */
    async saveJsonBackup(backup, filename) {
        return Exporter.saveBlob(new Blob([JSON.stringify(backup)], { type: 'application/json' }), filename, { quiet: true });
    },

    /**
     * Clear Data (owner only). Nothing is pre-selected; the owner sees how many
     * records will go and types DELETE; the JSON backup download/share is started
     * and the owner must confirm they saved the file before anything is deleted.
     * On the live data only LIVE_CLEARABLE_COLLECTIONS can be selected (#63).
     */
    async clearAllData() {
        if (AppState.userRole !== 'owner') {
            UIManager.showToast(t('msg.admin.only_owner_can_clear_data'));
            return;
        }
        // An Android app without the share plugins can't save the backup file (no Web Share, downloads dropped)
        if (window.Capacitor?.isNativePlatform?.() && !navigator.canShare && !Exporter.canShareNative()) {
            UIManager.showToast(t('msg.admin.clear_data_needs_website'));
            return;
        }
        const env = (window.getCollection && window.getCollection('x') !== 'x') ? 'dev' : 'prod';
        // Show collection selection modal
        const collections = [
            { id: 'purchases', name: t('ui.admin.col_purchases') },
            { id: 'retailSales', name: t('ui.admin.col_retail_sales') },
            { id: 'wholesaleSales', name: t('ui.admin.col_wholesale_sales') },
            { id: 'expenses', name: t('ui.admin.col_expenses') },
            { id: 'stockAdjustments', name: t('ui.admin.col_stock_adjustments') },
            { id: 'withdrawals', name: t('ui.admin.col_withdrawals') },
            { id: 'cashManagement', name: t('ui.admin.col_cash_management') },
            { id: 'autoSaves', name: t('ui.admin.col_auto_saves') },
            { id: 'drafts', name: t('ui.admin.col_drafts') },
            { id: 'itemFrequency', name: t('ui.admin.col_item_frequency') },
            { id: 'items', name: t('ui.admin.col_items'), risky: true },
            { id: 'users', name: t('ui.admin.col_users'), risky: true }
        ];
        const nameOf = (id) => collections.find(c => c.id === id)?.name || id;
        const clearable = collections.filter(c => canClearCollection(c.id, env));
        
        const modalHTML = `
            <div class="admin-clear">
                <p>${Helpers.escapeHtml(t('ui.admin.choose_what_delete'))}</p>
                <label class="admin-clear-all">
                    <input type="checkbox" id="selectAllCollections">
                    <span>${tx('ui.admin.select_all')}</span>
                </label>
                <div class="admin-clear-grid">
                    ${clearable.map(col => `
                        <label class="admin-clear-opt${col.risky ? ' tone-neg' : ''}">
                            <input type="checkbox" class="collection-checkbox" data-collection="${col.id}">
                            <span>${Helpers.escapeHtml(col.name)}${col.risky ? ` ${icon('alert', 'i-sm')}` : ''}</span>
                        </label>
                    `).join('')}
                </div>
                ${clearable.length < collections.length ? `<p class="notice">${icon('lock', 'i-sm')}<span class="grow">${tx(env === 'dev' ? 'ui.admin.bills_locked' : 'ui.admin.live_data_locked')}</span></p>` : ''}
            </div>
            <p class="notice neg admin-clear-warn">${icon('alert', 'i-sm')}<span class="grow">${tx('ui.admin.cannot_undo')}</span></p>
        `;
        
        // Setup select all handler after modal is shown
        setTimeout(() => {
            const selectAll = document.getElementById('selectAllCollections');
            if (selectAll) {
                selectAll.addEventListener('change', (e) => {
                    const checkboxes = document.querySelectorAll('.collection-checkbox');
                    checkboxes.forEach(cb => cb.checked = e.target.checked);
                });
            }
        }, 100);
        
        // Show modal and get selected collections before it closes
        let selectedCollections = [];
        
        const confirmed = await new Promise((resolve) => {
            UIManager.showModalWithHtml(modalHTML, t('msg.admin.clear_data'), true, { confirmLabel: t('ui.confirm.continue') }).then((result) => {
                if (result) {
                    // Capture checkbox values while modal content still exists
                    const checkboxes = document.querySelectorAll('.collection-checkbox:checked');
                    selectedCollections = Array.from(checkboxes).map(cb => cb.dataset.collection);
                }
                resolve(result);
            });
        });
        
        if (!confirmed) return;
        // Only what the list offered (the live business record is never in it)
        selectedCollections = selectedCollections.filter(id => clearable.some(c => c.id === id));
        
        if (selectedCollections.length === 0) {
            UIManager.showToast(t('msg.admin.no_collections_selected'));
            return;
        }
        
        // Read what will be deleted (also the backup content)
        const data = {};
        UIManager.showLoading();
        try {
            for (const collectionId of selectedCollections) {
                data[collectionId] = await FirebaseService.readCollectionForBackup(collectionId);
            }
        } catch (error) {
            console.error('Error reading data for backup:', error);
            UIManager.hideLoading();
            UIManager.showToast(t('msg.admin.could_not_read_data_backup'));
            return;
        }
        UIManager.hideLoading();
        const total = selectedCollections.reduce((n, id) => n + data[id].length, 0);
        
        const summary = selectedCollections
            .map(id => `<li>${Helpers.escapeHtml(nameOf(id))}: <strong>${Helpers.escapeHtml(data[id].length)}</strong></li>`)
            .join('');
        let typed = '';
        const finalConfirm = await new Promise((resolve) => {
            UIManager.showModalWithHtml(`
                <div class="admin-clear">
                    <p>${Helpers.escapeHtml(t('ui.admin.records_deleted_everyone'))}</p>
                    <ul class="admin-clear-list">${summary}</ul>
                    <p>${tx('ui.admin.total_label')} <strong>${Helpers.escapeHtml(total)}</strong>. ${tx('ui.admin.backup_note')}</p>
                    <div class="field">
                        <label for="clearDataConfirmInput">${t('ui.admin.type_word_to_confirm', { word: `<strong>${Helpers.escapeHtml(DELETE_CONFIRM_WORD)}</strong>` })}</label>
                        <input id="clearDataConfirmInput" class="input" type="text" autocomplete="off" autocapitalize="characters">
                    </div>
                </div>`, t('msg.admin.final_confirmation'), true, { confirmLabel: t('ui.confirm.delete_data'), danger: true }).then((result) => {
                typed = document.getElementById('clearDataConfirmInput')?.value || '';
                resolve(result);
            });
        });
        
        if (!finalConfirm) return;
        if (!isDeleteConfirmed(typed)) {
            UIManager.showToast(t('msg.admin.must_type_nothing_was_deleted', { DELETE_CONFIRM_WORD }));
            return;
        }
        
        const backup = buildBackup(data, { env, exportedBy: AppState.currentUser?.uid || null });
        const backupOffered = await this.saveJsonBackup(backup, `aadhat_backup_${env}_${todayLocalISO()}_${Date.now()}.json`);
        if (!backupOffered) {
            UIManager.showToast(t('msg.admin.backup_not_saved_nothing_deleted'));
            return;
        }
        // The browser can't tell whether the file was kept: the owner ticks a box to confirm it
        // (a box, so a double tap on the previous dialog's OK can't confirm by accident)
        let backupTicked = false;
        // Let the click that closed the DELETE dialog finish before this one opens
        await new Promise(resolve => setTimeout(resolve, 0));
        const confirmedDialog = await UIManager.showModalWithHtml(`
            <div class="admin-clear">
                <p>${tx('msg.admin.confirm_backup_saved_text')}</p>
                <label class="admin-clear-all">
                    <input type="checkbox" id="clearDataBackupSaved">
                    <span>${tx('msg.admin.confirm_backup_saved_title')}</span>
                </label>
            </div>`, t('msg.admin.final_confirmation'), true, { confirmLabel: t('ui.confirm.delete_data'), danger: true }).then((result) => {
            backupTicked = document.getElementById('clearDataBackupSaved')?.checked === true;
            return result;
        });
        const ownerConfirmedBackup = confirmedDialog === true && backupTicked;
        if (!ownerConfirmedBackup) {
            UIManager.showToast(t('msg.admin.backup_not_saved_nothing_deleted'));
            return;
        }
        
        UIManager.showLoading();
        
        try {
            // Audit first so the wipe is on record even if deleting fails midway
            await AuditService.log(AuditService.ACTIONS.CLEAR_DATA, {
                collections: selectedCollections,
                recordsToDelete: total,
                backupOffered,
                ownerConfirmedBackup
            });
            
            let deletedCount = 0;
            for (const collectionId of selectedCollections) {
                deletedCount += await FirebaseService.deleteDocsInBatches(collectionId, data[collectionId].map(d => d.id));
            }
            
            UIManager.hideLoading();
            UIManager.showToast(t('msg.admin.cleared_records_from_collections', { deletedCount, count: selectedCollections.length }));
            
            // Reload the page
            setTimeout(() => location.reload(), 1000);
            
        } catch (error) {
            console.error('Error clearing data:', error);
            UIManager.hideLoading();
            UIManager.showToast(t('msg.admin.error_clearing_data', { message: friendlyError(error) }));
        }
    }
};
export { AdminManager };
