/**
 * @fileoverview Phone notifications (docs/notifications.md): bell updates in the status bar
 * while the app runs but is not in front, and reminders at a time. Android app:
 * @capacitor/local-notifications (shown now, or scheduled so they come with the app closed).
 * Browser: the service worker's showNotification, only while the app is open. Phone notifications are on
 * by default (D-088): the phone's permission is asked once at the first start after sign-in, then only when
 * the user switches notifications on or sends a test.
 * @module modules/phone-notify
 */

import { AppState } from '../utils/state.js';
import { UIManager } from '../ui/ui-manager.js';
import { t, getLang } from '../i18n/index.js';
import { pickLang } from '../i18n/localize.js';
import { APP_IDENTITY } from '../config/app-identity.js';
import { on, REFRESH, REMINDERS_CHANGED, TODOS_CHANGED } from '../utils/events.js';
import { describeNotification, wantsUpdate, UPDATE_KINDS, ALWAYS_ON_KINDS, TEST_TYPE } from '../utils/notification-format.js';
import { rentReminder } from '../utils/reminders.js';
import { drillReminder } from '../utils/backup-verify.js';
import { billsForKind } from '../utils/party-due.js';
import { canOpenPage } from '../utils/role-access.js';
import { toLocalISODate } from '../utils/dates.js';
import { safeSetItem } from '../utils/storage-full.js';
import { rentalsRole } from '../ui/business-switcher.js';
import { ManualReminders, TODAY_REMINDERS_KEY } from '../ui/manual-reminders.js';
import { setDisclosureOpen } from '../ui/disclosure.js';
import { PushNotify } from './push-notify.js';
import { BigBillSetting } from '../ui/big-bill-setting.js';
import { aadhatOn } from '../ui/person-areas.js';
import {
    NOTIFY_PREFS_KEY, LEGACY_SYSTEM_KEY, NOTIFY_TYPES, NOTIFY_IDS, notifyPrefs, planReminders, planKey,
    ownReminderIds, udhaarSummary, webTimers, inMs, isTimeText, BELL_EACH_MAX, bellNotifyId, bellTag, isBellDelivered
} from '../utils/phone-reminders.js';

const CHANNEL_BELL = 'bahi';
const CHANNEL_REMINDERS = 'reminders';
const SMALL_ICON = 'ic_stat_bahi';
const RESCHEDULE_MS = 1500;
const FIRST_PLAN_MS = 8000;
const TEST_LATER_MS = 10000;
const ROUTES = new Set(['bell', 'cash', 'todo', 'udhaar', 'rent', 'backup', 'test']);

const capacitor = () => (typeof window !== 'undefined' ? window.Capacitor : null);
const isNative = () => !!capacitor()?.isNativePlatform?.();

export const PhoneNotify = {
    uid: null,
    permission: 'unknown',
    appActive: true,
    bound: false,
    timer: null,
    webTimers: [],
    lastKey: null,
    /** Set once the data had time to come in after sign-in: until then the phone keeps what it had scheduled. */
    ready: false,
    chain: Promise.resolve(),
    pendingRoute: null,
    /** Event keys of push tests this phone sent to its own person: no toast or local notification here. */
    quiet: new Set(),
    /** Called after the card is filled (the test panel). */
    afterRender: null,
    /** The first start's one ask (D-088), settled once the phone answered. */
    asking: Promise.resolve(),

    /** The native plugin, or null (the browser, or an app built without it). */
    plugin() {
        return isNative() ? capacitor()?.Plugins?.LocalNotifications || null : null;
    },

    /** 'native' | 'web' | null (nothing can show a phone notification here). */
    platform() {
        if (isNative()) return this.plugin() ? 'native' : null;
        return typeof window !== 'undefined' && 'Notification' in window ? 'web' : null;
    },

    stored() {
        try {
            const s = JSON.parse(localStorage.getItem(NOTIFY_PREFS_KEY) || 'null');
            return s && typeof s === 'object' ? s : {};
        } catch (_) {
            return {};
        }
    },

    save(patch) {
        safeSetItem(NOTIFY_PREFS_KEY, JSON.stringify({ ...this.stored(), ...patch }));
    },

    prefs() {
        return notifyPrefs(this.stored(), {
            role: AppState.userRole,
            rentals: !!rentalsRole(AppState),
            granted: this.permission === 'granted',
            // D-088: on by default on every phone (an explicit off is kept)
            defaultOn: true
        });
    },

    enabled(type) {
        const p = this.prefs();
        return p.on && !!p.types[type];
    },

    /** Whether bell item `n` should toast, badge and phone-notify (its kind's switch on this phone). */
    wants(n) {
        if (n?.type === TEST_TYPE) return !this.quiet.has(n.eventKey);
        return wantsUpdate(n, this.stored());
    },

    /** The app is on screen (then the bell and its toast are enough). */
    foreground() {
        if (typeof document === 'undefined') return true;
        const visible = document.visibilityState !== 'hidden';
        return isNative() ? this.appActive && visible : visible;
    },

    async readNotifyPermission() {
        const kind = this.platform();
        try {
            if (kind === 'native') {
                const r = await this.plugin().checkPermissions();
                this.permission = r?.display === 'granted' ? 'granted' : r?.display === 'denied' ? 'denied' : 'prompt';
            } else if (kind === 'web') {
                const p = window.Notification.permission;
                this.permission = p === 'granted' ? 'granted' : p === 'denied' ? 'denied' : 'prompt';
            } else {
                this.permission = 'unsupported';
            }
        } catch (e) {
            console.warn('Notification permission check failed:', e?.message || e);
            this.permission = 'unsupported';
        }
        return this.permission;
    },

    /** Asks the phone (Android 13+ / the browser) once, from a tap. */
    async askNotifyPermission() {
        const kind = this.platform();
        try {
            if (kind === 'native') {
                const r = await this.plugin().requestPermissions();
                this.permission = r?.display === 'granted' ? 'granted' : 'denied';
            } else if (kind === 'web') {
                const p = await window.Notification.requestPermission();
                this.permission = p === 'granted' ? 'granted' : p === 'denied' ? 'denied' : 'prompt';
            }
        } catch (e) {
            console.warn('Notification permission request failed:', e?.message || e);
            await this.readNotifyPermission();
        }
        return this.permission;
    },

    /**
     * D-088: notifications are on by default, so the first start after sign-in asks the phone once
     * (then the push token is registered). Never again after that, and not when the user chose on or off.
     * @returns {Promise<boolean>} true when the phone was asked now
     */
    async askOnce() {
        const s = this.stored();
        if (!this.platform() || typeof s.on === 'boolean' || s.asked || this.permission !== 'prompt') return false;
        this.save({ asked: true });
        await this.askNotifyPermission();
        return true;
    },

    /** Listeners that never change: taps on a notification, the app going to the back. Once per page. */
    init() {
        if (this.bound || typeof window === 'undefined') return;
        this.bound = true;
        PushNotify.init((r) => this.route(r));
        PushNotify.onToken = () => this.syncPush();
        PushNotify.onTest = () => UIManager.showToast(t('msg.notify.test_push_open'), 6000);
        const native = this.plugin();
        if (native) {
            try {
                native.addListener('localNotificationActionPerformed', (ev) => this.route(ev?.notification?.extra?.route));
            } catch (e) {
                console.warn('Notification tap listener failed:', e?.message || e);
            }
        }
        const app = isNative() ? capacitor()?.Plugins?.App : null;
        if (app?.addListener) {
            try {
                app.addListener('appStateChange', ({ isActive }) => {
                    this.appActive = !!isActive;
                    if (!isActive) this.planNow();
                    else this.readNotifyPermission().then(() => this.reschedule());
                });
            } catch (e) {
                console.warn('App state listener failed:', e?.message || e);
            }
        }
        if (typeof document !== 'undefined') {
            document.addEventListener('visibilitychange', () => {
                if (document.visibilityState === 'hidden') this.planNow();
            });
        }
        if (!isNative() && navigator.serviceWorker?.addEventListener) {
            navigator.serviceWorker.addEventListener('message', (ev) => {
                if (ev.data?.type === 'HAPPA_NOTIFICATION') this.route(ev.data.route);
                else if (ev.data?.type === 'HAPPA_PUSH') PushNotify.received(ev.data);
            });
        }
        try {
            const url = new URL(window.location.href);
            const r = url.searchParams.get('notify');
            if (r) {
                url.searchParams.delete('notify');
                window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
                this.route(r);
            }
        } catch (_) { /* no launch link */ }
        [REMINDERS_CHANGED, TODOS_CHANGED, REFRESH.due, REFRESH.today, REFRESH.history].forEach(name => on(name, () => this.reschedule()));
        window.addEventListener('aadhat:langchange', () => {
            this.reschedule();
            this.syncPush();
            this.renderSettings().catch(e => console.warn('Notification settings failed:', e?.message || e));
        });
    },

    /** Signed in: channels, the To do listener when needed, then the first plan. */
    async start(uid) {
        this.init();
        this.uid = uid || null;
        this.lastKey = null;
        this.ready = false;
        if (!this.uid) return;
        const native = this.plugin();
        if (native) {
            try {
                await native.createChannel({ id: CHANNEL_BELL, name: APP_IDENTITY.appName || 'Bahi', description: t('ui.notify.channel_bell'), importance: 4, visibility: 0 });
                await native.createChannel({ id: CHANNEL_REMINDERS, name: t('ui.notify.channel_reminders'), description: t('ui.notify.channel_reminders_hint'), importance: 4, visibility: 0 });
            } catch (e) {
                console.warn('Notification channels not made:', e?.message || e);
            }
        }
        await this.readNotifyPermission();
        // Not awaited: the phone's prompt may wait for an answer; the rest starts now and follows once allowed
        this.asking = this.askOnce().then(asked => {
            if (!asked || this.uid !== uid) return;
            this.syncPush();
            this.listenTodos();
            this.reschedule();
            this.renderSettings().catch(e => console.warn('Notification settings failed:', e?.message || e));
        });
        this.syncPush();
        this.listenTodos();
        clearTimeout(this.timer);
        this.timer = setTimeout(() => { this.ready = true; this.planNow(); }, FIRST_PLAN_MS);
        if (this.pendingRoute) {
            const r = this.pendingRoute;
            this.pendingRoute = null;
            setTimeout(() => this.route(r), 1500);
        }
    },

    /** Signed out: nothing of this person comes later. */
    stop() {
        this.uid = null;
        this.ready = false;
        clearTimeout(this.timer);
        this.clearWebTimers();
        this.lastKey = null;
        this.apply([]);
    },

    /** Push while closed: this phone's device doc follows the switches (stage 2; no-op without a sender). */
    syncPush() {
        if (!this.uid || !PushNotify.kind()) return Promise.resolve();
        return PushNotify.sync(this.uid, this.prefs(), getLang());
    },

    /** To do reminders come from Today's listener; started here too when they may notify. */
    listenTodos() {
        // Today's To do is Aadhat's: none read with Aadhat off (D-086)
        if (!this.uid || !this.enabled('todo') || !aadhatOn()) return;
        ManualReminders.start(ManualReminders.onChange);
    },

    reschedule() {
        if (!this.uid || !this.ready) return;
        clearTimeout(this.timer);
        this.timer = setTimeout(() => this.planNow(), RESCHEDULE_MS);
    },

    /** What to schedule from what this phone has now. */
    plan(now = new Date()) {
        const prefs = this.prefs();
        if (!this.uid || !prefs.on) return [];
        const role = AppState.userRole;
        let udhaar = null;
        if (prefs.types.udhaar) {
            const lists = [];
            if (canOpenPage('due', role, AppState.settings?.roleAccess)) lists.push(AppState.retailSalesHistory || []);
            if (canOpenPage('wholesale-sales', role, AppState.settings?.roleAccess)) lists.push(billsForKind(AppState, 'wholesale'));
            udhaar = lists.length ? udhaarSummary(lists, now) : null;
        }
        let rent = null;
        let backup = null;
        try { if (prefs.types.rent) rent = rentReminder(localStorage, this.uid, toLocalISODate(now).slice(0, 7)); } catch (_) { rent = null; }
        try { if (prefs.types.backup) backup = drillReminder(localStorage, this.uid, now.getTime()); } catch (_) { backup = null; }
        return planReminders({ prefs, now, todos: ManualReminders.uid === this.uid ? ManualReminders.list : [], udhaar, rent, backup });
    },

    planNow() {
        if (!this.uid || !this.ready) return Promise.resolve();
        clearTimeout(this.timer);
        let plan = [];
        try { plan = this.plan(); } catch (e) { console.warn('Reminder plan failed:', e?.message || e); }
        return this.apply(plan);
    },

    /**
     * Android: cancel our scheduled reminders and make the plan again (one at a time, skipped when
     * nothing changed). Browser: timers while the app is open.
     */
    apply(plan) {
        const key = planKey(plan);
        const native = this.plugin();
        if (!native) {
            this.webTimersFor(plan);
            return Promise.resolve();
        }
        this.chain = this.chain.then(async () => {
            if (key === this.lastKey) return;
            const pending = await native.getPending();
            const ids = ownReminderIds(pending?.notifications);
            if (ids.length) await native.cancel({ notifications: ids.map(id => ({ id })) });
            if (plan.length) {
                await native.schedule({
                    notifications: plan.map(p => ({
                        id: p.id, title: p.title, body: p.body, channelId: CHANNEL_REMINDERS, smallIcon: SMALL_ICON,
                        autoCancel: true, extra: { route: p.route }, schedule: { at: p.at, allowWhileIdle: true }
                    }))
                });
            }
            this.lastKey = key;
        }).catch(e => {
            this.lastKey = null;
            console.warn('Reminders not scheduled:', e?.message || e);
        });
        return this.chain;
    },

    clearWebTimers() {
        this.webTimers.forEach(id => clearTimeout(id));
        this.webTimers = [];
    },

    webTimersFor(plan) {
        this.clearWebTimers();
        if (this.platform() !== 'web') return;
        webTimers(plan, Date.now()).forEach(({ item: p, wait }) => {
            this.webTimers.push(setTimeout(() => {
                if (this.foreground()) UIManager.showToast(`${p.title}: ${p.body}`, 8000);
                else this.show({ id: p.id, title: p.title, body: p.body, route: p.route, tag: `happa-${p.kind}`, channel: CHANNEL_REMINDERS });
            }, wait));
        });
    },

    /** Shows one notification now. */
    async show({ id, title, body, route, tag, channel = CHANNEL_BELL, at = null }) {
        const native = this.plugin();
        if (native) {
            const n = { id, title, body, channelId: channel, smallIcon: SMALL_ICON, autoCancel: true, extra: { route } };
            if (at) n.schedule = { at, allowWhileIdle: true };
            await native.schedule({ notifications: [n] });
            return true;
        }
        if (this.platform() !== 'web' || window.Notification.permission !== 'granted') return false;
        const options = { body, tag, icon: '/icons/icon-192.png', badge: '/icons/favicon-32.png', data: { route } };
        try {
            const reg = navigator.serviceWorker ? await navigator.serviceWorker.getRegistration() : null;
            if (reg?.showNotification) {
                await reg.showNotification(title, options);
                return true;
            }
        } catch (e) {
            console.warn('Service worker notification failed:', e?.message || e);
        }
        try {
            const note = new window.Notification(title, options);
            note.onclick = () => { window.focus(); this.route(route); note.close(); };
            return true;
        } catch (e) {
            console.warn('Notification failed:', e?.message || e);
            return false;
        }
    },

    /**
     * New bell items (notifications.js): each its own status-bar notification when the app is not in
     * front, so they stack (D-111): its own id and tag from the doc id (the same tag as its push, so a
     * browser merges the two); beyond BELL_EACH_MAX the rest go in one "N more". Never for this person's
     * own changes (they are never sent to them either).
     */
    bell(fresh, uid) {
        if (!uid || uid !== this.uid || !this.prefs().on || this.foreground()) return false;
        if (isNative() && PushNotify.handlesBell(uid)) return false;
        const list = (fresh || []).filter(n => n && (n.type === TEST_TYPE || (n.byUid !== uid && n.createdBy !== uid)) && this.wants(n));
        if (!list.length) return false;
        const name = APP_IDENTITY.appName || 'Bahi';
        const text = (d) => `${pickLang(d)}${d.who ? ` — ${d.who}` : ''}`;
        const each = list.length > BELL_EACH_MAX ? list.slice(0, BELL_EACH_MAX - 1) : list;
        const rest = list.slice(each.length);
        const failed = (e) => console.warn('Bell notification failed:', e?.message || e);
        const notes = rest.length ? [{ id: NOTIFY_IDS.bell, tag: 'happa-bell', title: t('ui.notify.bell_more', { app: name, count: rest.length }),
            body: text(describeNotification(rest[0])), route: 'bell' }] : [];
        // Oldest first, one after another (the summary before them), so the newest is on top
        each.slice().reverse().forEach(n => {
            const d = describeNotification(n);
            const one = d.target;
            const route = one?.tab === 'day-cash' ? 'cash' : one?.tab === 'recurring' && one.billId ? `recurring:${one.billId}`
                : one?.bill ? `bill:${one.bill.kind}:${one.bill.id}`
                    : one?.tab === 'due' && one.filter ? `dues:${one.filter}:${encodeURIComponent(String(one.party || '').slice(0, 60))}` : 'bell';
            const own = n.id ? { id: bellNotifyId(n.id), tag: bellTag(n.id) } : { id: NOTIFY_IDS.bell, tag: 'happa-bell' };
            notes.push({ ...own, title: name, body: text(d), route });
        });
        notes.reduce((chain, note) => chain.then(() => this.show(note)).catch(failed), Promise.resolve());
        return true;
    },

    /**
     * Read in the bell (opened, tapped or Mark all read): those notifications leave the status bar, the
     * app's own (its id) and the pushed one (its tag; Android shows a push with id 0). `all` (Mark all read) also
     * clears the "N more" summary and every other bell notification still shown (isBellDelivered). Never rejects.
     * @param {string[]} ids - notification doc ids
     * @param {{all?: boolean}} [opts]
     */
    async clearDelivered(ids, { all = false } = {}) {
        const list = [...new Set((ids || []).filter(Boolean))];
        if (!list.length && !all) return;
        try {
            const native = this.plugin();
            if (native?.removeDeliveredNotifications) {
                const notes = list.flatMap(id => [{ id: bellNotifyId(id) }, { id: 0, tag: bellTag(id) }]);
                if (all) {
                    notes.push({ id: NOTIFY_IDS.bell }, { id: 0, tag: 'happa-bell' });
                    // Mark all read: every bell one still in the status bar, also those older than the inbox page
                    // this phone loaded (its pushes included); reminders and tests stay
                    const shown = native.getDeliveredNotifications ? ((await native.getDeliveredNotifications())?.notifications || []) : [];
                    shown.filter(isBellDelivered).forEach(n => notes.push(n.tag ? { id: Number(n.id) || 0, tag: n.tag } : { id: Number(n.id) }));
                }
                await native.removeDeliveredNotifications({ notifications: notes });
                return;
            }
            if (isNative() || typeof navigator === 'undefined' || !navigator.serviceWorker) return;
            const reg = await navigator.serviceWorker.getRegistration();
            if (!reg?.getNotifications) return;
            const tags = new Set(list.map(bellTag));
            if (all) tags.add('happa-bell');
            (await reg.getNotifications()).forEach(n => { if (tags.has(n.tag) || (all && isBellDelivered({ tag: n.tag }))) n.close(); });
        } catch (e) {
            console.warn('Clearing notifications failed:', e?.message || e);
        }
    },

    /** A Dues change (D-115): Dues on that party (its list), or Dues when the name can't be read. */
    openDues(filter, encoded) {
        let party = '';
        try { party = decodeURIComponent(encoded || ''); } catch (_) { party = ''; }
        const app = window.app;
        Promise.resolve(app.nav.showTab('due')).then(() => {
            if (party) app.outstanding?.showParty?.(filter, party);
            else app.outstanding?.filterDue?.(filter);
        }).catch(e => console.warn('Opening Dues failed:', e?.message || e));
    },

    /** A tap on a notification (or the browser's message about one): the page it is about. */
    route(r) {
        const bill = /^recurring:([\w-]{1,60})$/.exec(String(r || ''));
        const big = /^bill:(purchase|retail|wholesale):([\w-]{1,60})$/.exec(String(r || ''));
        const dues = /^dues:(purchase|sale):([^\s]{0,600})$/.exec(String(r || ''));
        const page = ROUTES.has(r) || bill || big || dues ? r : null;
        if (!page) return;
        if (!this.uid || !window.app?.nav) {
            this.pendingRoute = page;
            return;
        }
        const app = window.app;
        if (page === 'bell') app.notifications?.open?.();
        else if (page === 'cash') app.nav.showTab('day-cash');
        else if (page === 'todo') {
            setDisclosureOpen(TODAY_REMINDERS_KEY, true);
            app.nav.showTab('day');
        } else if (page === 'udhaar') app.day?.openDues?.('retail');
        else if (page === 'rent') app.rentals?.open?.('rent');
        else if (page === 'backup') app.day?.openBackupCheck?.();
        else if (bill) Promise.resolve(app.nav.showTab('recurring')).then(() => app.recurring?.focus?.(bill[1]));
        else if (big) Promise.resolve(app.nav.showTab('history')).then(() => app.history?.viewBill?.(`id:${big[2]}`, big[1]));
        else if (dues) this.openDues(dues[1], dues[2]);
    },

    // ---------- Settings › Notifications ----------

    async setOn(checked) {
        if (checked) {
            if (this.permission !== 'granted') await this.askNotifyPermission();
            if (this.permission !== 'granted') {
                this.save({ on: false });
                UIManager.showToast(t('msg.notify.denied'), 6000);
                this.renderSettings();
                return false;
            }
            this.save({ on: true });
            try { localStorage.removeItem(LEGACY_SYSTEM_KEY); } catch (_) { /* old switch */ }
            UIManager.showToast(t(this.platform() === 'native' ? 'msg.notify.on_app' : 'msg.notify.on_web'));
            this.listenTodos();
        } else {
            this.save({ on: false });
        }
        this.lastKey = null;
        this.renderSettings();
        this.reschedule();
        this.syncPush();
        return true;
    },

    setType(type, checked) {
        if (!NOTIFY_TYPES.includes(type)) return;
        this.save({ [type]: !!checked });
        if (type === 'todo') this.listenTodos();
        this.renderSettings();
        this.reschedule();
        this.syncPush();
    },

    /** A switch under "Updates from others": the bell's toast and badge and the phone, on this phone. */
    setUpdate(kind, checked) {
        if (!UPDATE_KINDS.includes(kind) || ALWAYS_ON_KINDS.includes(kind)) return;
        this.save({ [kind]: !!checked });
        this.renderSettings();
        this.syncPush();
    },

    setTime(value) {
        if (!isTimeText(value)) return;
        this.save({ time: value });
        this.reschedule();
    },

    /**
     * One now and, in the Android app, one 10 s later (close the app or lock the phone to try it).
     * The test panel: `{now: false, laterMs}` for the background test only, `toast: false` (it shows a result line).
     * @returns {Promise<boolean|string>} true, or (with `toast: false`) the failure: 'unsupported' | 'denied' | 'failed'
     */
    async sendTest({ now = true, laterMs = TEST_LATER_MS, toast = true } = {}) {
        const fail = (reason, msg, ms) => {
            if (toast) UIManager.showToast(t(msg), ms);
            return toast ? false : reason;
        };
        if (!this.platform()) return fail('unsupported', 'msg.notify.unsupported');
        if (this.permission !== 'granted') await this.askNotifyPermission();
        if (this.permission !== 'granted') {
            this.renderSettings();
            return fail('denied', 'msg.notify.denied', 6000);
        }
        const name = APP_IDENTITY.appName || 'Bahi';
        const laterBody = t(now ? 'ui.notify.test_later_body' : 'ui.notify.test_bg_body');
        try {
            if (now) await this.show({ id: NOTIFY_IDS.testNow, title: name, body: t('ui.notify.test_body'), route: 'test', tag: 'happa-test' });
            if (laterMs && this.plugin()) {
                await this.show({ id: NOTIFY_IDS.testLater, title: name, body: laterBody, route: 'test', channel: CHANNEL_REMINDERS, at: inMs(laterMs) });
            } else if (laterMs && !now) {
                setTimeout(() => {
                    this.show({ id: NOTIFY_IDS.testLater, title: name, body: laterBody, route: 'test', tag: 'happa-test-later' })
                        .catch(e => console.warn('Test notification failed:', e?.message || e));
                }, laterMs);
            }
        } catch (e) {
            console.warn('Test notification failed:', e?.message || e);
            return fail('failed', 'msg.notify.test_failed');
        }
        if (toast) UIManager.showToast(t(this.plugin() ? 'msg.notify.test_sent_app' : 'msg.notify.test_sent_web'), 6000);
        this.renderSettings();
        return true;
    },

    /** Fills the card from the choices on this phone (Settings opens, or something changed). */
    async renderSettings() {
        const card = typeof document !== 'undefined' ? document.getElementById('notifSettingsCard') : null;
        if (!card) return;
        const kind = this.platform();
        card.hidden = false;
        BigBillSetting.apply();
        card.querySelectorAll('[data-notify-phone]').forEach(el => { el.hidden = !kind; });
        const tip = document.getElementById('notifPlatformTip');
        if (tip) tip.hidden = !kind;
        const u = this.prefs();
        UPDATE_KINDS.forEach(k => {
            const row = card.querySelector(`[data-notify-update="${k}"]`);
            if (row) row.hidden = !u.updatesAllowed[k];
            const box = row?.querySelector('input');
            if (box) box.checked = !!u.updates[k];
        });
        if (!kind) {
            this.afterRender?.();
            return;
        }
        await this.readNotifyPermission();
        const p = this.prefs();
        const master = document.getElementById('settingPhoneNotifications');
        if (master) master.checked = p.on;
        NOTIFY_TYPES.forEach(type => {
            const row = card.querySelector(`[data-notify-type="${type}"]`);
            if (row) row.hidden = !p.allowed[type];
            const box = row?.querySelector('input');
            if (box) {
                box.checked = !!p.types[type];
                box.disabled = !p.on;
            }
        });
        const time = document.getElementById('notifSummaryTime');
        if (time) {
            time.value = p.time;
            time.disabled = !p.on;
            const row = time.closest('[data-notify-time]');
            if (row) row.hidden = !(p.allowed.udhaar || p.allowed.rent || p.allowed.backup);
        }
        const perm = document.getElementById('notifPermNote');
        if (perm) {
            perm.hidden = this.permission !== 'denied';
            const text = document.getElementById('notifPermText') || perm;
            text.textContent = t(kind === 'native' ? 'ui.notify.denied_app' : 'ui.notify.denied_web');
        }
        const note = document.getElementById('notifPlatformNote');
        if (note) {
            const push = !!PushNotify.kind();
            note.textContent = kind === 'native'
                ? t(push ? 'ui.notify.note_app_push' : 'ui.notify.note_app')
                : t(push ? 'ui.notify.note_web_push' : 'ui.notify.note_web');
        }
        this.afterRender?.();
    }
};
