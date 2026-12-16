/**
 * @fileoverview In-app notifications (#12): bell + unread badge, inbox panel,
 * toasts for new notifications, and a phone notification for them while the app
 * runs but is not in front (modules/phone-notify.js). No server push: on the
 * free Spark plan nothing reaches a closed app.
 * @module modules/notifications
 */

import { UIManager } from '../ui/ui-manager.js';
import { icon } from '../ui/icons.js';
import { emptyState } from '../ui/components.js';
import { FirebaseService } from '../firebase/firestore-service.js';
import { TelemetryService } from '../services/telemetry.js';
import { Helpers } from '../utils/helpers.js';
import { t, tn, getLang } from '../i18n/index.js';
import { pickLang } from '../i18n/localize.js';
import { AppState } from '../utils/state.js';
import { rentRoleOf } from '../utils/settings-sections.js';
import { myRentRole } from '../ui/person-areas.js';
import { toLocalISODate, formatDayTime, formatTimeOfDay } from '../utils/dates.js';
import { on, REMINDERS_CHANGED } from '../utils/events.js';
import { rentBellItems, bellSeen, markBellSeen, leaseReminderText } from '../utils/reminders.js';
import {
    UNREAD_LIMIT, PAGE_SIZE, describeNotification, notificationText, formatWhen,
    badgeText, idsToMarkRead, prepareList, newArrivals, notificationTime, retentionCutoff
} from '../utils/notification-format.js';
import { formatRupees } from '../utils/money.js';
import { BIG_BILL_TYPE } from '../utils/big-bill.js';
import { getPendingJoins, writeOffsByOthers } from '../utils/owner-alerts.js';
import { quotaGuard } from '../firebase/firestore-meter.js';
import { trapFocus } from '../utils/keyboard-shortcuts.js';
import { PhoneNotify } from './phone-notify.js';

const CLEANUP_KEY = 'aadhat.notifications.cleanupAt';
const CLEANUP_EVERY_MS = 24 * 60 * 60 * 1000;
const TOAST_MS = 5000;

/** Row icon by notification type (the toast keeps describeNotification's emoji). */
const rowIcon = (type) => (type === 'rate_change' ? icon('tag')
    : type === 'item_edit' ? icon('box')
        : type === 'role_change' ? icon('user')
        : type === 'cash_open' || type === 'cash_close' ? icon('wallet')
        : type === 'edit' || type === BIG_BILL_TYPE ? icon('receipt') : icon('bell'));

/** Message for a listener / query failure. */
export function notificationErrorMessage(error) {
    const code = error?.code || '';
    if (code === 'failed-precondition') return t('msg.notifications.needs_index');
    if (code === 'permission-denied') return t('msg.notifications.no_permission');
    return t('msg.notifications.could_not_load');
}

const NotificationsManager = {
    uid: null,
    unsubscribe: null,
    unread: [],
    seen: new Set(),
    initial: true,
    errorShown: false,
    panelOpen: false,
    /** @type {?Element} the control that opened the inbox; focus goes back to it */
    panelOpener: null,
    panelItems: [],
    cursor: null,
    hasMore: false,
    loading: false,
    cleanupTimer: null,
    startedAt: 0,
    rentNew: new Set(),
    remindersBound: false,
    quotaTimer: null,
    quotaTimerAt: 0,

    rentItems() {
        if (!this.uid || !rentRoleOf(AppState.userRole, myRentRole())) return { items: [], more: 0 };
        try {
            return rentBellItems(localStorage, this.uid, toLocalISODate(new Date()).slice(0, 7));
        } catch (_) {
            return { items: [], more: 0 };
        }
    },

    /** Rows worked out on this phone (no Firestore doc): rent, today's data limit and the owner's alerts. */
    localItems() {
        return [...this.rentItems().items, ...this.quotaItems(), ...this.ownerItems()];
    },

    unseenRentCount() {
        const items = this.localItems();
        if (!items.length) return 0;
        let seen;
        try { seen = bellSeen(localStorage, this.uid); } catch (_) { seen = new Set(); }
        return items.filter(x => !seen.has(x.key)).length;
    },

    /**
     * The owner's alerts kept on this phone: people waiting to join (U-24) and dues someone else
     * wrote off this week (U-08). Members can't send notifications (rules), so the owner's phone
     * works these out from what it already holds; no read.
     * @returns {Array<{key: string, kind: 'join'|'writeoff', title: string, meta: string, billId?: string, billType?: string}>}
     */
    ownerItems() {
        if (!this.uid || AppState.userRole !== 'owner') return [];
        const items = [];
        const waiting = getPendingJoins();
        if (waiting > 0) items.push({ key: `join:${waiting}`, kind: 'join', title: tn('ui.today.reminder_join', waiting), meta: t('ui.notif.join_meta') });
        const bills = { purchase: AppState.purchaseHistory || [], retail: AppState.retailSalesHistory || [], wholesale: AppState.salesHistory || [] };
        writeOffsByOthers(bills, this.uid).slice(0, 5).forEach(w => items.push({
            key: w.key,
            kind: 'writeoff',
            title: t('ui.notif.writeoff_title', { amount: formatRupees(w.amount), bill: [w.billNumber ? `#${w.billNumber}` : '', w.party].filter(Boolean).join(' ') }),
            meta: [t('ui.today.reminder_writeoff_by', { name: w.by || t('ui.reports.unknown') }), formatDayTime(w.at, { lang: getLang() })].join(' · '),
            billId: w.billId,
            billType: w.billType
        }));
        return items;
    },

    /**
     * Today's data-limit alert (D-071) for the owner and managers: one row a day (key per local day, so a
     * second limit the same day adds no badge), gone at the quota reset (13:30 IST) or midnight. No toast.
     * @returns {Array<{key: string, kind: 'quota', title: string, meta: string}>}
     */
    quotaItems() {
        if (!this.uid || !['owner', 'manager'].includes(AppState.userRole)) return [];
        const alert = quotaGuard.alert();
        if (!alert) return [];
        this.armQuotaExpiry(alert.until);
        const end = new Date(alert.until);
        const meta = end.getHours() === 0 && end.getMinutes() === 0
            ? t('ui.notif.quota_meta_today')
            : t('ui.notif.quota_meta', { time: formatTimeOfDay(alert.until, { lang: getLang() }) });
        return [{ key: `quota:${alert.day}`, kind: 'quota', title: t('ui.notif.quota_title'), meta }];
    },

    /** @private Redraws the badge and list when the data-limit alert clears. */
    armQuotaExpiry(until) {
        if (this.quotaTimerAt === until) return;
        clearTimeout(this.quotaTimer);
        this.quotaTimerAt = until;
        this.quotaTimer = setTimeout(() => {
            this.quotaTimerAt = 0;
            this.renderBadge();
            if (this.panelOpen) this.renderPanel();
        }, Math.min(Math.max(0, until - Date.now()) + 1000, 0x7fffffff));
    },

    /** Tap on an owner alert: Team for people waiting, the bill for a write-off; the data-limit row only closes. */
    openOwnerItem(key) {
        const item = this.ownerItems().find(x => x.key === key);
        this.close();
        if (!item) return;
        if (item.kind === 'join') window.app?.team?.openWaiting?.();
        else window.app?.history?.viewBill?.(`id:${item.billId}`, item.billType);
    },

    markRentSeen(items) {
        if (!items.length) return;
        try { markBellSeen(localStorage, this.uid, items.map(x => x.key)); } catch (_) { /* badge shows them again */ }
    },

    /**
     * Attaches the unread listener for the signed-in user. Safe to call again
     * (re-login, profile reload): the previous listener is detached first.
     * @param {string} uid
     */
    start(uid, { shop = true } = {}) {
        this.stop();
        if (!uid) return;
        this.uid = uid;
        // Aadhat off for this person (D-086): no notifications are read; the rows worked out on this phone stay
        this.shop = shop;
        this.initial = true;
        this.startedAt = Date.now();
        this.errorShown = false;
        this.setBellVisible(true);
        if (!this.remindersBound) {
            this.remindersBound = true;
            on(REMINDERS_CHANGED, () => this.renderBadge());
        }
        this.renderBadge();
        if (!shop) return;
        try {
            this.unsubscribe = FirebaseService.listenUnreadNotifications(
                uid, UNREAD_LIMIT,
                (list, changes, meta) => this.onUnread(uid, list, changes, meta),
                (error) => this.onListenerError(uid, error)
            );
        } catch (error) {
            this.onListenerError(uid, error);
        }
        this.cleanupTimer = setTimeout(() => this.cleanupOld(uid), 30000);
    },

    /** Detaches the listener and clears per-user state (logout). */
    stop() {
        if (this.unsubscribe) {
            try { this.unsubscribe(); } catch (e) { console.warn('Notifications unsubscribe failed:', e); }
        }
        clearTimeout(this.cleanupTimer);
        clearTimeout(this.quotaTimer);
        this.quotaTimerAt = 0;
        this.unsubscribe = null;
        this.uid = null;
        this.unread = [];
        this.seen = new Set();
        this.panelItems = [];
        this.rentNew = new Set();
        this.cursor = null;
        this.hasMore = false;
        this.close();
        this.renderBadge();
        this.setBellVisible(false);
    },

    /** @private */
    onUnread(uid, list, changes, meta = {}) {
        if (uid !== this.uid) return;
        this.unread = prepareList(list);
        const initial = this.initial;
        this.initial = false;
        const arrivals = newArrivals(changes, this.seen, initial);
        this.renderBadge();

        if (initial) {
            const count = this.alerting().length;
            if (count > 0 && !meta.fromCache) {
                UIManager.showToast(t('msg.notifications.new_notification_s_tap_bell', { badgeText: badgeText(count) }), TOAST_MS);
            }
            return;
        }
        // Older unread docs slide into the window when others are marked read: no toast for those.
        const fresh = arrivals.map(id => this.unread.find(n => n.id === id))
            .filter(n => n && (!notificationTime(n) || notificationTime(n) >= this.startedAt - 60000));
        if (this.panelOpen && fresh.length) {
            this.panelItems = prepareList([...fresh, ...this.panelItems]);
            this.renderPanel();
        }
        const shown = fresh.filter(n => PhoneNotify.wants(n));
        if (!shown.length) return;
        const latest = shown[0];
        const text = shown.length > 1
            ? `${notificationText(latest)} (+${shown.length - 1})`
            : notificationText(latest);
        UIManager.showToast(text, TOAST_MS);
        PhoneNotify.bell(shown, uid);
    },

    /** Unread items whose kind is switched on here (switched-off kinds stay in the inbox list only). */
    alerting() {
        return this.unread.filter(n => PhoneNotify.wants(n));
    },

    /** @private */
    onListenerError(uid, error) {
        if (uid !== this.uid) return;
        console.error('Notifications listener error:', error);
        const bell = document.getElementById('notifBell');
        if (bell) bell.classList.add('notif-error');
        try {
            TelemetryService.logWarning('Notifications listener failed', { code: error?.code || '', message: error?.message || String(error) });
        } catch (e) {
            console.warn('Telemetry unavailable:', e);
        }
        if (!this.errorShown) {
            this.errorShown = true;
            UIManager.showToast(notificationErrorMessage(error), TOAST_MS);
        }
    },

    /** @private */
    setBellVisible(visible) {
        const bell = document.getElementById('notifBell');
        if (!bell) return;
        bell.hidden = !visible;
        if (!visible) bell.classList.remove('notif-error');
    },

    /** Updates the bell badge from the unread listener. */
    renderBadge() {
        const badge = document.getElementById('notifBadge');
        const bell = document.getElementById('notifBell');
        const text = badgeText(this.alerting().length + this.unseenRentCount());
        if (badge) {
            badge.textContent = text;
            badge.hidden = !text;
        }
        if (bell) {
            bell.setAttribute('aria-label', text ? t('ui.nav.notifications_unread', { count: text }) : t('ui.common.notifications'));
        }
    },

    toggle() {
        if (this.panelOpen) this.close();
        else this.openInbox().catch(e => console.warn('Opening notifications failed:', e));
    },

    /** Opens the inbox, loads the newest page and marks what is shown as read. */
    async openInbox() {
        const panel = document.getElementById('notifPanel');
        if (!panel || !this.uid) return;
        this.panelOpen = true;
        if (panel.hidden) this.panelOpener = document.activeElement;
        panel.hidden = false;
        const backdrop = document.getElementById('notifBackdrop');
        if (backdrop) backdrop.hidden = false;
        if (!panel.dataset.trap) {
            panel.dataset.trap = '1';
            panel.addEventListener('keydown', (e) => { if (e.key === 'Tab') trapFocus(e, panel); });
        }
        /** @type {HTMLElement|null} */ (panel.querySelector('.notif-close'))?.focus({ preventScroll: true });
        this.panelItems = prepareList(this.unread.slice());
        this.cursor = null;
        this.hasMore = false;
        const items = this.localItems();
        let seen;
        try { seen = bellSeen(localStorage, this.uid); } catch (_) { seen = new Set(); }
        this.rentNew = new Set(items.filter(x => !seen.has(x.key)).map(x => x.key));
        this.markRentSeen(items);
        this.renderBadge();
        this.renderPanel();
        await this.loadPage(true);
        if (!this.panelOpen) return;
        this.markRead(idsToMarkRead('open', this.panelItems.filter(n => !n.readNow)));
    },

    close() {
        this.panelOpen = false;
        const panel = document.getElementById('notifPanel');
        const wasOpen = !!panel && !panel.hidden;
        if (panel) panel.hidden = true;
        const backdrop = document.getElementById('notifBackdrop');
        if (backdrop) backdrop.hidden = true;
        const opener = this.panelOpener;
        this.panelOpener = null;
        if (wasOpen && opener && opener.isConnected && typeof opener.focus === 'function'
            && (!document.activeElement || document.activeElement === document.body || panel.contains(document.activeElement))) {
            opener.focus({ preventScroll: true });
        }
    },

    async loadMore() {
        await this.loadPage(false);
        if (this.panelOpen) this.markRead(idsToMarkRead('open', this.panelItems.filter(n => !n.readNow)));
    },

    /** @private */
    async loadPage(first) {
        if (this.loading || !this.uid || this.shop === false) return;
        const uid = this.uid;
        this.loading = true;
        this.renderPanel();
        try {
            const page = await FirebaseService.loadNotificationsPage(uid, { limit: PAGE_SIZE, after: first ? null : this.cursor });
            if (uid !== this.uid) return;
            this.cursor = page.cursor;
            this.hasMore = page.hasMore;
            this.panelItems = prepareList([...this.panelItems, ...page.items]);
        } catch (error) {
            console.error('Loading notifications failed:', error);
            try {
                TelemetryService.logWarning('Notifications inbox load failed', { code: error?.code || '', message: error?.message || String(error) });
            } catch (e) {
                console.warn('Telemetry unavailable:', e);
            }
            UIManager.showToast(notificationErrorMessage(error), TOAST_MS);
        } finally {
            this.loading = false;
            this.renderPanel();
        }
    },

    /** @private Marks ids read locally (keeps the "new" highlight) and in Firestore. */
    markRead(ids) {
        if (!ids.length) return;
        this.applyLocalRead(ids);
        FirebaseService.markNotificationsRead(ids)
            .catch(e => console.warn('Marking notifications read failed:', e));
    },

    /** @private */
    applyLocalRead(ids, { all = false } = {}) {
        const set = new Set(ids);
        this.panelItems.forEach(n => { if (set.has(n.id)) n.readNow = true; });
        this.unread = this.unread.filter(n => !set.has(n.id));
        this.renderBadge();
        // Read ones leave the phone's status bar; the others stay (D-111). Never rejects.
        void PhoneNotify.clearDelivered(ids, { all });
    },

    /**
     * Marks every unread notification of this user read on the server, not
     * only the ones in memory: otherwise the 20-doc unread listener refills
     * with older unread and the badge comes back.
     */
    markAllRead() {
        if (!this.uid) return;
        this.markRentSeen(this.localItems());
        this.rentNew = new Set();
        const ids = idsToMarkRead('all', [...this.unread, ...this.panelItems.filter(n => !n.readNow)]);
        this.applyLocalRead(ids, { all: true });
        this.panelItems.forEach(n => { n.read = true; });
        this.renderPanel();
        if (this.shop !== false) FirebaseService.markAllNotificationsRead(this.uid)
            .catch(e => {
                console.warn('Mark all read failed:', e);
                FirebaseService.markNotificationsRead(ids)
                    .catch(err => console.warn('Marking notifications read failed:', err));
            });
    },

    /** Row tap: mark it read and go to the related item / bill list. */
    openNotification(id) {
        const n = this.panelItems.find(x => x.id === id) || this.unread.find(x => x.id === id);
        if (!n) return;
        this.markRead(idsToMarkRead('tap', [n], id));
        const target = describeNotification(n).target;
        this.close();
        if (!target?.tab || !window.app?.nav) return;
        const shown = Promise.resolve(window.app.nav.showTab(target.tab));
        if (target.tab === 'recurring' && target.billId) shown.then(() => window.app.recurring?.focus?.(target.billId));
        if (target.bill) shown.then(() => window.app.history?.viewBill?.(`id:${target.bill.id}`, target.bill.kind));
        if (target.tab === 'due' && target.filter) {
            shown.then(() => (target.party ? window.app.outstanding?.showParty?.(target.filter, target.party) : window.app.outstanding?.filterDue?.(target.filter)));
        }
        if (target.tab === 'items' && target.query) {
            shown.then(() => setTimeout(() => {
                const input = document.getElementById('itemsSearchInput');
                if (input) input.value = target.query;
                window.app.items?.search?.(target.query);
            }, 200));
        }
    },

    openReminder(page) {
        this.close();
        window.app?.rentals?.open?.(page === 'tenants' ? 'tenants' : 'rent');
    },

    /** @private Today's data limit and the owner's alerts (quotaItems, ownerItems) as inbox rows. */
    ownerRowsHtml() {
        const e = Helpers.escapeHtml;
        const lead = (kind) => (kind === 'join' ? icon('user') : kind === 'quota' ? icon('triangle') : icon('alert'));
        return [...this.quotaItems(), ...this.ownerItems()].map(x => `
                <button type="button" class="row notif-item${this.rentNew.has(x.key) ? ' unread' : ''}" data-owner-alert="${e(x.kind)}" data-onclick="notifications.openOwnerItem('${Helpers.escapeJsAttr(x.key)}')">
                    <span class="lead-icon">${lead(x.kind)}</span>
                    <span class="row-main">
                        <span class="row-title">${e(x.title)}</span>
                        <span class="row-meta">${e(x.meta)}</span>
                    </span>
                </button>`).join('');
    },

    rentRowsHtml() {
        const { items, more } = this.rentItems();
        if (!items.length) return '';
        const e = Helpers.escapeHtml;
        const asOf = (at) => t('ui.today.reminder_as_of', { time: formatDayTime(at, { lang: getLang() }) });
        const rows = items.map(x => {
            const rent = x.kind === 'rent';
            const title = rent ? `${t('ui.today.reminder_rent')} ${formatRupees(x.rent.due)}`
                : `${[x.lease.place, x.lease.tenant].filter(Boolean).join(' · ')}: ${leaseReminderText(x.lease)}`;
            const meta = rent ? `${tn('ui.today.reminder_rent_units', x.rent.dueUnits, { late: x.rent.late })} · ${asOf(x.at)}` : asOf(x.at);
            return `
                <button type="button" class="row notif-item${this.rentNew.has(x.key) ? ' unread' : ''}" data-reminder="${e(x.kind)}" data-onclick="notifications.openReminder('${rent ? 'rent' : 'tenants'}')">
                    <span class="lead-icon">${rent ? icon('home') : icon('file')}</span>
                    <span class="row-main">
                        <span class="row-title">${e(title)}</span>
                        <span class="row-meta">${e(meta)}</span>
                    </span>
                </button>`;
        });
        return rows.join('') + (more ? `<div class="row row-meta">${e(t('ui.today.reminder_more', { count: more }))}</div>` : '');
    },

    /** @private */
    renderPanel() {
        const list = document.getElementById('notifList');
        if (!list) return;
        const now = Date.now();
        const rent = this.ownerRowsHtml() + this.rentRowsHtml();
        if (!this.panelItems.length) {
            list.innerHTML = rent + (this.loading
                ? `<div class="empty">${Helpers.escapeHtml(t('ui.notif.loading'))}</div>`
                : rent ? '' : emptyState({ icon: 'bell', title: t('ui.notif.none_yet') }));
        } else {
            list.innerHTML = rent + this.panelItems.map(n => {
                const d = describeNotification(n);
                const when = formatWhen(notificationTime(n), now);
                const unread = n.read !== true;
                const who = d.who ? `${Helpers.escapeHtml(d.who)} · ` : '';
                return `
                <button type="button" class="row notif-item${unread ? ' unread' : ''}" data-onclick="notifications.openNotification('${Helpers.escapeJsAttr(n.id)}')">
                    <span class="lead-icon">${rowIcon(n.type)}</span>
                    <span class="row-main">
                        <span class="row-title">${Helpers.escapeHtml(pickLang(d))}</span>
                        <span class="row-meta">${who}<span title="${Helpers.escapeHtml(when.abs)}">${Helpers.escapeHtml(pickLang(when))}</span></span>
                    </span>
                </button>`;
            }).join('');
        }
        const more = document.getElementById('notifMore');
        if (more) {
            more.hidden = !this.hasMore;
            more.disabled = this.loading;
        }
    },

    /** Deletes this user's notifications older than 30 days, at most once a day per device. */
    async cleanupOld(uid) {
        if (uid !== this.uid) return;
        const key = `${CLEANUP_KEY}.${uid}`;
        try {
            const last = Number(localStorage.getItem(key)) || 0;
            if (Date.now() - last < CLEANUP_EVERY_MS) return;
            localStorage.setItem(key, String(Date.now()));
        } catch (e) {
            console.warn('localStorage unavailable:', e);
        }
        FirebaseService.deleteOldNotifications(uid, retentionCutoff())
            .then(n => { if (n) console.info(`Removed ${n} notifications older than 30 days`); })
            .catch(e => console.warn('Old notifications cleanup failed:', e?.code || e));
    },

    /** Settings › Notifications (modules/phone-notify.js). */
    refreshSettings() {
        PhoneNotify.renderSettings().catch(e => console.warn('Notification settings failed:', e));
    }
};

export { NotificationsManager };
