/**
 * @fileoverview Notifications (#12): bilingual text for every type, unread
 * badge, read-state rules, listener attach/detach, inbox paging, retention,
 * per-event de-duplication and the rate old→new capture.
 */

jest.mock('../ui/ui-manager.js', () => ({
    UIManager: {
        openSheet: jest.fn(),
        closeSheet: jest.fn(),
        showToast: jest.fn(),
        showLoading: jest.fn(),
        hideLoading: jest.fn(),
        showModal: jest.fn(async () => true)
    }
}));
jest.mock('../services/telemetry.js', () => ({
    TelemetryService: { logWarning: jest.fn(), logError: jest.fn(), captureError: jest.fn() }
}));

import fs from 'fs';
import path from 'path';
import { UIManager } from '../ui/ui-manager.js';
import { TelemetryService } from '../services/telemetry.js';
import { AppState } from '../utils/state.js';
import { FirebaseService } from '../firebase/firestore-service.js';
import { NotificationsManager, notificationErrorMessage } from '../modules/notifications.js';
import { ItemsManager } from '../modules/items.js';
import { createFakeFirestore } from './__mocks__/fake-firestore.js';
import { notifyBigBill } from '../firebase/repos/notifications.js';
import { buildTeamDirectory, teamPeople, sameTeam } from '../utils/team-directory.js';
import { saveRentReminder, saveLeaseReminders } from '../utils/reminders.js';
import { toLocalISODate } from '../utils/dates.js';
import { recordQuotaAlert, QUOTA_ALERT_KEY } from '../utils/quota-guard.js';
import { emit, REMINDERS_CHANGED } from '../utils/events.js';
import {
    describeNotification, notificationText, formatWhen, badgeText, idsToMarkRead,
    prepareList, newArrivals, planNotificationDocs, createRateEditTracker,
    diffItemRates, diffItemFields, UNREAD_LIMIT, UPDATE_KINDS, notificationKind, wantsUpdate, cashEventId, updateKindsFor, notifyRecipients
} from '../utils/notification-format.js';

const NOW = Date.UTC(2026, 9, 22, 6, 30); // 22 Oct 2026, 12:00 IST
const MIN = 60 * 1000;
const DAY = 24 * 60 * MIN;

const SAMPLES = [
    { id: 'r1', type: 'rate_change', itemName: 'Gehu', itemHindiName: 'गेहूं', rateType: 'sale', oldRate: 40, newRate: 45, changedBy: 'Ramesh', timestamp: NOW },
    { id: 'r2', type: 'rate_change', itemName: 'Chana', rateType: 'wholesale', oldRate: [50, 52], newRate: [55], changedBy: 'Ramesh', timestamp: NOW },
    { id: 'i1', type: 'item_edit', action: 'added', itemName: 'Moong', itemHindiName: 'मूंग', changedBy: 'Sita', timestamp: NOW },
    { id: 'i2', type: 'item_edit', action: 'updated', fields: ['name', 'contactPerson'], itemName: 'Moong', changedBy: 'Sita', timestamp: NOW },
    { id: 'e1', type: 'edit', documentType: 'sale', documentId: 's1', editedBy: 'Sita', newData: { billNumber: 'W-12' }, timestamp: NOW },
    { id: 'e2', type: 'edit', documentType: 'payment', editedBy: 'Sita', timestamp: NOW },
    { id: 'x1', type: 'cash_mismatch', message: 'Cash count differs by ₹200', messageHi: 'नकद में ₹200 का अंतर', timestamp: NOW },
    { id: 'x2', type: 'something_new', timestamp: NOW }
];

describe('notification text', () => {
    test('rate change shows item, rate type and old → new in English and Hindi', () => {
        const d = describeNotification(SAMPLES[0]);
        expect(d.en).toBe('Gehu: Retail rate ₹40 → ₹45');
        expect(d.hi).toBe('गेहूं: फुटकर रेट ₹40 → ₹45');
        expect(d.who).toBe('Ramesh');
        expect(d.target).toEqual({ tab: 'items', itemId: null, query: 'Gehu' });
        expect(describeNotification(SAMPLES[1]).en).toBe('Chana: Wholesale rate ₹50, ₹52 → ₹55');
    });

    test('item edits, document edits and unknown types all get bilingual text', () => {
        expect(describeNotification(SAMPLES[2])).toMatchObject({ en: 'New item added: Moong', hi: 'नया आइटम जोड़ा गया: मूंग' });
        expect(describeNotification(SAMPLES[3])).toMatchObject({ en: 'Item updated: Moong (name, notes)', hi: 'आइटम बदला गया: Moong (नाम, नोट)' });
        expect(describeNotification(SAMPLES[4])).toMatchObject({ en: 'Wholesale sale W-12 edited', hi: 'थोक बिक्री W-12 बदला गया', target: { tab: 'wholesale-sales', documentId: 's1' } });
        expect(describeNotification(SAMPLES[5]).en).toBe('Payment edited');
        expect(describeNotification(SAMPLES[6])).toMatchObject({ en: 'Cash count differs by ₹200', hi: 'नकद में ₹200 का अंतर' });
        expect(describeNotification(SAMPLES[7])).toMatchObject({ en: 'New update', hi: 'नई सूचना', target: null });
    });

    test('cash opened / closed: who, opening or count, short / extra only when not zero; opens Today › Cash', () => {
        const open = { type: 'cash_open', amount: 5000, changedBy: 'Ramesh' };
        expect(describeNotification(open)).toEqual({
            icon: '💵', en: 'Cash opened by Ramesh · ₹5,000 opening', hi: 'Ramesh ने नकद खोला · ₹5,000 शुरुआती', who: '', target: { tab: 'day-cash' }
        });
        const close = { type: 'cash_close', amount: 12300, difference: -200, changedBy: 'Ramesh' };
        expect(describeNotification(close)).toMatchObject({
            en: 'Cash closed by Ramesh · counted ₹12,300 · short ₹200', hi: 'Ramesh ने नकद बंद किया · गिना ₹12,300 · ₹200 कम'
        });
        expect(describeNotification({ ...close, difference: 50.5 }).en).toBe('Cash closed by Ramesh · counted ₹12,300 · extra ₹50.50');
        expect(describeNotification({ ...close, difference: 0.001 }).en).toBe('Cash closed by Ramesh · counted ₹12,300');
        expect(notificationText(open, 'en')).toBe('💵 Cash opened by Ramesh · ₹5,000 opening');
    });

    test('per-kind switches: unset = on, role changes always on, other types always shown', () => {
        expect(UPDATE_KINDS).toEqual(['rate', 'item', 'cashOpen', 'cashClose', 'billsDue', 'bigBill', 'dueChange', 'role']);
        expect(notificationKind({ type: 'big_bill' })).toBe('bigBill');
        expect(wantsUpdate({ type: 'big_bill' }, { bigBill: false })).toBe(false);
        expect(['owner', 'manager', 'staff'].map(r => updateKindsFor(r).bigBill)).toEqual([true, true, false]);
        expect(notificationKind({ type: 'cash_close' })).toBe('cashClose');
        expect(notificationKind({ type: 'edit' })).toBeNull();
        const off = { rate: false, cashOpen: false, role: false };
        expect(wantsUpdate({ type: 'rate_change' }, off)).toBe(false);
        expect(wantsUpdate({ type: 'cash_open' }, off)).toBe(false);
        expect(wantsUpdate({ type: 'cash_close' }, off)).toBe(true);
        expect(wantsUpdate({ type: 'role_change' }, off)).toBe(true);
        expect(wantsUpdate({ type: 'something_new' }, off)).toBe(true);
        expect(wantsUpdate({ type: 'rate_change' }, null)).toBe(true);
    });

    test('bills due (RB-13, 2026-12-08): name, days left or overdue, the amount; opens that bill; its own switch, owners and managers', () => {
        const soon = { type: 'bills_due', billId: 'b1', itemName: 'Electricity (shop)', stage: 'soon', days: 3, amount: 3700, changedBy: 'Ramesh' };
        expect(describeNotification(soon)).toEqual({
            icon: '📅', en: 'Electricity (shop) due in 3 days · ₹3,700', hi: 'Electricity (shop): 3 दिन में देना है · ₹3,700', who: '',
            target: { tab: 'recurring', billId: 'b1' }
        });
        expect(describeNotification({ ...soon, days: 1 }).en).toBe('Electricity (shop) due tomorrow · ₹3,700');
        expect(describeNotification({ ...soon, days: 0, itemName: 'बिजली' }).hi).toBe('बिजली: आज देना है · ₹3,700');
        expect(describeNotification({ ...soon, stage: 'overdue' })).toMatchObject({ en: 'Electricity (shop) overdue · ₹3,700', hi: 'Electricity (shop): समय निकला · ₹3,700' });
        expect(describeNotification({ ...soon, amount: 0 }).en).toBe('Electricity (shop) due in 3 days');
        expect(notificationKind(soon)).toBe('billsDue');
        expect(wantsUpdate(soon, { billsDue: false })).toBe(false);
        expect(wantsUpdate(soon, { cashOpen: false })).toBe(true);
        expect(['owner', 'manager', 'staff'].map(r => updateKindsFor(r).billsDue)).toEqual([true, true, false]);
    });

    test('D-101 recipients: owners always; managers and members only with Aadhat on, as far as their role sees; never the actor', () => {
        const users = [
            { id: 'o1', role: 'owner' }, { id: 'o2', role: 'owner' }, { id: 'm1', role: 'manager' }, { id: 'm2', role: 'manager', aadhat: false },
            { id: 's1', role: 'staff' }, { id: 's2', role: 'staff', aadhat: false }, { id: 'n1', role: 'none' }
        ];
        const to = (event, roleAccess) => notifyRecipients(event, users, { actorUid: 'o1', roleAccess }).sort();
        expect(to({ type: 'cash' })).toEqual(['m1', 'o2']);
        expect(to({ type: 'bigBill', collKey: 'purchases' })).toEqual(['m1', 'o2']);
        expect(to({ type: 'bigBill', collKey: 'purchases' }, { manager: { purchaseRates: false } })).toEqual(['o2']);
        expect(to({ type: 'bigBill', collKey: 'nope' })).toEqual(['o2']);
        expect(to({ type: 'rate', rateType: 'sale' })).toEqual(['m1', 'o2', 's1']);
        expect(to({ type: 'rate', rateType: 'purchase' })).toEqual(['m1', 'o2']);
        expect(to({ type: 'rate', rateType: 'wholesale' }, { staff: { wholesaleRates: true } })).toEqual(['m1', 'o2', 's1']);
        // Aadhat off for the role, on for this person (their own choice wins, D-086)
        expect(notifyRecipients({ type: 'cash' }, [{ id: 'm3', role: 'manager', aadhat: true }], { roleAccess: { manager: { aadhat: false } } })).toEqual(['m3']);
        expect(notifyRecipients({ type: 'cash' }, [{ id: 'm4', role: 'manager' }], { roleAccess: { manager: { aadhat: false } } })).toEqual([]);
    });

    test('D-101: the team directory keeps a person\'s own Aadhat choice, so a member\'s phone can leave them out', () => {
        const dir = buildTeamDirectory([{ id: 'a', name: 'A', role: 'manager', aadhat: false }, { id: 'b', name: 'B', role: 'staff' }]);
        expect(dir.people).toEqual({ a: { name: 'A', role: 'manager', aadhat: false }, b: { name: 'B', role: 'staff' } });
        expect(teamPeople(dir)).toEqual([{ id: 'a', name: 'A', role: 'manager', aadhat: false }, { id: 'b', name: 'B', role: 'staff' }]);
        // an old directory without it is written again by the owner's phone
        expect(sameTeam(dir, { people: { a: { name: 'A', role: 'manager' }, b: { name: 'B', role: 'staff' } } })).toBe(false);
    });

    test('one event id per cash transition', () => {
        const s = { id: 'cash_2026-11-23', date: '2026-11-23', signOutTime: '2026-11-23T14:00:00.000Z' };
        expect(cashEventId('open', s)).toBe('cash-open-cash_2026-11-23');
        expect(cashEventId('close', s)).toBe(cashEventId('close', { ...s }));
        expect(cashEventId('close', s)).not.toBe(cashEventId('close', { ...s, signOutTime: '2026-11-23T18:00:00.000Z' }));
    });

    test('every type has English and Hindi text, and never says "staff"', () => {
        SAMPLES.forEach(n => {
            const d = describeNotification(n);
            expect(d.en).toBeTruthy();
            expect(/[\u0900-\u097F]/.test(d.hi)).toBe(true);
            const all = `${notificationText(n)} ${JSON.stringify(d)}`;
            expect(all).not.toMatch(/staff|स्टाफ/i);
        });
        [notificationErrorMessage({ code: 'failed-precondition' }), notificationErrorMessage({ code: 'permission-denied' }), notificationErrorMessage(new Error('x'))]
            .forEach(m => expect(m).not.toMatch(/staff|स्टाफ/i));
    });

    test('user-facing notification files never use the word "staff"', () => {
        const root = path.join(__dirname, '..', '..');
        const files = ['js/utils/notification-format.js', 'js/modules/notifications.js', 'css/notifications.css'];
        files.forEach(f => {
            const src = fs.readFileSync(path.join(root, f), 'utf8');
            expect(src).not.toMatch(/staff|स्टाफ/i);
        });
        const nav = fs.readFileSync(path.join(root, 'templates/navigation.html'), 'utf8');
        const bell = nav.slice(nav.indexOf('notifBell'), nav.indexOf('<!-- Side Navigation -->'));
        expect(bell).not.toMatch(/staff|स्टाफ/i);
    });

    test('relative time in both languages', () => {
        expect(formatWhen(NOW, NOW)).toMatchObject({ en: 'just now', hi: 'अभी' });
        expect(formatWhen(NOW - 5 * MIN, NOW)).toMatchObject({ en: '5 min ago', hi: '5 मिनट पहले' });
        expect(formatWhen(NOW - 3 * 60 * MIN, NOW)).toMatchObject({ en: '3 h ago', hi: '3 घंटे पहले' });
        expect(formatWhen(NOW - DAY - MIN, NOW)).toMatchObject({ en: 'yesterday', hi: 'कल' });
        expect(formatWhen(NOW - 4 * DAY, NOW)).toMatchObject({ en: '4 days ago', hi: '4 दिन पहले' });
        expect(formatWhen(NOW, NOW).abs).toMatch(/22 Oct.*12:00/);
    });
});

describe('badge and read rules', () => {
    test('badge text', () => {
        expect(badgeText(0)).toBe('');
        expect(badgeText(3)).toBe('3');
        expect(badgeText(UNREAD_LIMIT)).toBe(`${UNREAD_LIMIT}+`);
    });

    test('showing a toast never marks anything read; opening or tapping does', () => {
        const list = [{ id: 'a', read: false }, { id: 'b', read: true }, { id: 'c', read: false }];
        expect(idsToMarkRead('toast', list)).toEqual([]);
        expect(idsToMarkRead('open', list)).toEqual(['a', 'c']);
        expect(idsToMarkRead('tap', list, 'c')).toEqual(['c']);
        expect(idsToMarkRead('tap', list, 'b')).toEqual([]);
    });

    test('list is newest first, de-duplicated by id and event, and hides > 30 days', () => {
        const list = prepareList([
            { id: 'old', timestamp: NOW - 31 * DAY },
            { id: 'a', timestamp: NOW - 2 * MIN, eventKey: 'e1' },
            { id: 'b', timestamp: NOW - MIN, eventKey: 'e1' },
            { id: 'c', timestamp: NOW },
            { id: 'c', timestamp: NOW }
        ], NOW);
        expect(list.map(n => n.id)).toEqual(['c', 'b']);
    });

    test('only docs added after the first snapshot are new arrivals, once', () => {
        const seen = new Set();
        expect(newArrivals([{ type: 'added', id: 'a' }], seen, true)).toEqual([]);
        expect(newArrivals([{ type: 'added', id: 'a' }, { type: 'added', id: 'b' }, { type: 'modified', id: 'c' }], seen, false)).toEqual(['b']);
        expect(newArrivals([{ type: 'added', id: 'b' }], seen, false)).toEqual([]);
    });

    test('an event produces at most one notification per user (actor excluded)', () => {
        const docs = planNotificationDocs('evt-1', ['u1', 'u2', 'u2', 'actor', ''], 'actor', { type: 'rate_change' });
        expect(docs.map(d => d.id)).toEqual(['evt-1_u1', 'evt-1_u2']);
        expect(docs[0].data).toMatchObject({ userId: 'u1', eventKey: 'evt-1', type: 'rate_change' });
        expect(planNotificationDocs('evt-1', ['u1'], 'actor', {})[0].id).toBe(docs[0].id);
    });
});

describe('rate old → new capture', () => {
    test('keystrokes 4, 45 after 40 report 40 → 45 once', () => {
        const t = createRateEditTracker();
        t.begin('k', 40);
        t.begin('k', 4);
        t.begin('k', 45);
        expect(t.commit('k', 45)).toEqual({ oldRate: 40, newRate: 45 });
        expect(t.commit('k', 45)).toBeNull();
    });

    test('no report when the value ends where it started or is cleared', () => {
        const t = createRateEditTracker();
        t.begin('k', 40);
        expect(t.commit('k', 40)).toBeNull();
        t.begin('k', 40);
        expect(t.commit('k', '')).toBeNull();
    });

    test('item dialog diffs', () => {
        const before = { name: 'Gehu', hindiName: 'गेहूं', rates: [40], saleRates: [50, 52], wholesaleRates: [45] };
        const after = { name: 'Gehu ', hindiName: 'गेहूँ', contactPerson: 'Ram', rates: [42], saleRates: [50, 52], wholesaleRates: [] };
        expect(diffItemRates(before, after)).toEqual([
            { rateType: 'purchase', oldRate: 40, newRate: 42 },
            { rateType: 'wholesale', oldRate: [45], newRate: [] }
        ]);
        expect(diffItemFields(before, after)).toEqual(['hindiName', 'contactPerson']);
    });
});

describe('Firestore paths (fake Firestore)', () => {
    let fake;
    beforeEach(() => {
        fake = createFakeFirestore();
        global.firebase = fake.firebase;
        AppState.currentUser = { uid: 'owner1' };
        AppState.userName = 'Owner';
        AppState.userRole = 'owner';
        FirebaseService.forgetPeopleCaches();
        fake.seed('users', [
            { id: 'owner1', role: 'owner' }, { id: 'owner2', role: 'owner' },
            { id: 'mgr', role: 'manager' }, { id: 'u3', role: 'staff' },
            // rejected / removed / pending people get no notifications (#84)
            { id: 'no', role: 'staff', status: 'rejected' }, { id: 'gone', status: 'disabled' }, { id: 'p', role: 'staff', status: 'pending' }
        ]);
    });
    afterEach(() => {
        NotificationsManager.stop();
        delete global.firebase;
    });

    test("a manager's fan-out reads the team directory, never the profiles (#87)", async () => {
        AppState.currentUser = { uid: 'mgr' };
        AppState.userRole = 'manager';
        fake.seed('settings', [{ id: 'team', people: {
            owner1: { name: 'O', role: 'owner' }, mgr: { name: 'M', role: 'manager' }, u3: { name: 'U', role: 'staff' }
        } }]);
        fake.raw('users').clear();
        await FirebaseService.notifyRateChanges({ id: 'g', name: 'Gehu' }, [{ rateType: 'wholesale', oldRate: 38, newRate: 41 }], 'evt-m');
        expect([...fake.raw('notifications').values()].map(d => d.userId)).toEqual(['owner1']);
    });

    test('a test notification goes to each person listed, the sender too, with only the test fields', async () => {
        const r = await FirebaseService.sendTestNotification(['owner1', 'u3', 'u3']);
        expect(r.count).toBe(2);
        expect(r.eventId).toMatch(/^test-/);
        const docs = [...fake.raw('notifications').entries()];
        expect(docs.map(([id]) => id).sort()).toEqual([`${r.eventId}_owner1`, `${r.eventId}_u3`]);
        const { timestamp, ...rest } = docs.find(([id]) => id.endsWith('_owner1'))[1];
        expect(rest).toEqual({ type: 'test', changedBy: 'Owner', changedByUserId: 'owner1', userId: 'owner1', eventKey: r.eventId, read: false });
        expect(timestamp).toBeDefined();
        expect(describeNotification(rest)).toMatchObject({ en: 'Test notification: it reached this phone.', who: 'Owner', target: null });
    });

    test('rate changes go to everyone who sees that kind\'s rates but the actor (D-101); one event per rate type', async () => {
        await FirebaseService.notifyRateChanges({ id: 'g', name: 'Gehu' }, [
            { rateType: 'sale', oldRate: 40, newRate: 45 },
            { rateType: 'wholesale', oldRate: 38, newRate: 41 },
            { rateType: 'purchase', oldRate: 30, newRate: 31 }
        ], 'evt-x');
        const docs = [...fake.raw('notifications').entries()];
        const to = (type) => docs.filter(([, d]) => d.rateType === type).map(([, d]) => d.userId).sort();
        expect(to('sale')).toEqual(['mgr', 'owner2', 'u3']);
        // members see neither wholesale nor purchase rates by default
        expect(to('wholesale')).toEqual(['mgr', 'owner2']);
        expect(to('purchase')).toEqual(['mgr', 'owner2']);
        expect(docs.every(([, d]) => d.read === false && d.oldRate !== undefined)).toBe(true);

        // Re-sending the same event does not duplicate it
        await FirebaseService.notifyRateChanges({ id: 'g', name: 'Gehu' }, [{ rateType: 'sale', oldRate: 40, newRate: 45 }], 'evt-x');
        expect(fake.raw('notifications').size).toBe(7);
    });

    test('item edits go to owners only', async () => {
        await FirebaseService.notifyItemEdit({ id: 'g', name: 'Gehu' }, 'updated', ['name']);
        const users = [...fake.raw('notifications').values()].map(d => d.userId);
        expect(users).toEqual(['owner2']);
    });

    test('cash open / close go to owners and managers but the actor, once per transition', async () => {
        const session = { id: 'cash_2026-11-23', date: '2026-11-23', openingBalance: 5000 };
        await FirebaseService.notifyCash('open', session);
        await FirebaseService.notifyCash('open', session);
        const closed = { ...session, closingBalance: 12300, difference: -200, signOutTime: '2026-11-23T14:00:00.000Z' };
        await FirebaseService.notifyCash('close', closed);
        const docs = [...fake.raw('notifications').entries()];
        expect(docs.map(([id]) => id).sort()).toEqual([
            'cash-close-cash_2026-11-23-' + Date.parse(closed.signOutTime).toString(36) + '_mgr',
            'cash-close-cash_2026-11-23-' + Date.parse(closed.signOutTime).toString(36) + '_owner2',
            'cash-open-cash_2026-11-23_mgr', 'cash-open-cash_2026-11-23_owner2'
        ].sort());
        const open = docs.find(([id]) => id.startsWith('cash-open'))[1];
        expect(open).toMatchObject({ type: 'cash_open', date: '2026-11-23', amount: 5000, changedBy: 'Owner', changedByUserId: 'owner1', read: false });
        expect(open).not.toHaveProperty('difference');
        expect(docs.find(([id]) => id.startsWith('cash-close'))[1]).toMatchObject({ type: 'cash_close', amount: 12300, difference: -200 });
    });

    test('D-101: a member opening the drawer tells the owners and the managers with Aadhat on, from the team directory', async () => {
        AppState.currentUser = { uid: 'u3' };
        AppState.userRole = 'staff';
        fake.seed('settings', [{ id: 'team', people: {
            owner1: { name: 'O', role: 'owner' }, mgr: { name: 'M', role: 'manager' }, rentMgr: { name: 'R', role: 'manager', aadhat: false },
            u3: { name: 'U', role: 'staff' }, u4: { name: 'V', role: 'staff' }
        } }]);
        fake.raw('users').clear();
        await FirebaseService.notifyCash('open', { id: 'cash_2026-12-11', date: '2026-12-11', openingBalance: 1000 });
        expect([...fake.raw('notifications').values()].map(d => d.userId).sort()).toEqual(['mgr', 'owner1']);
    });

    test('D-101: one refused recipient does not hold back the others', async () => {
        const db = fake.firebase.firestore();
        const realCollection = db.collection.bind(db);
        const spy = jest.spyOn(db, 'collection').mockImplementation((name) => {
            const c = realCollection(name);
            if (!/notifications/.test(name)) return c;
            const realDoc = c.doc.bind(c);
            c.doc = (id) => {
                const d = realDoc(id);
                if (String(id).endsWith('_mgr')) d.set = () => Promise.reject(Object.assign(new Error('denied'), { code: 'permission-denied' }));
                return d;
            };
            return c;
        });
        await FirebaseService.notifyCash('open', { id: 'cash_x', date: '2026-12-11', openingBalance: 1000 });
        spy.mockRestore();
        expect([...fake.raw('notifications').values()].map(d => d.userId)).toEqual(['owner2']);
    });

    test('bill reminders (RB-13) go to owners and managers, the writer too, once: a reminder already there is not written again', async () => {
        const r = { eventId: 'rb-b1-2026-12-soon', billId: 'b1', name: 'Electricity (shop)', due: '2026-12-11', stage: 'soon', amount: 3700, days: 3 };
        expect(await FirebaseService.notifyBillsDue([r])).toEqual(['rb-b1-2026-12-soon']);
        const docs = [...fake.raw('notifications').entries()];
        expect(docs.map(([id]) => id).sort()).toEqual(['rb-b1-2026-12-soon_mgr', 'rb-b1-2026-12-soon_owner1', 'rb-b1-2026-12-soon_owner2']);
        const { timestamp, ...mine } = docs.find(([id]) => id.endsWith('_owner1'))[1];
        expect(mine).toEqual({ type: 'bills_due', billId: 'b1', itemName: 'Electricity (shop)', stage: 'soon', days: 3, date: '2026-12-11', amount: 3700,
            changedBy: 'Owner', changedByUserId: 'owner1', userId: 'owner1', eventKey: 'rb-b1-2026-12-soon', read: false });
        expect(timestamp).toBeDefined();
        // Read meanwhile: never written again (the own doc is looked up first)
        fake.raw('notifications').set('rb-b1-2026-12-soon_owner1', { ...mine, read: true });
        expect(await FirebaseService.notifyBillsDue([r])).toEqual(['rb-b1-2026-12-soon']);
        expect(fake.raw('notifications').get('rb-b1-2026-12-soon_owner1').read).toBe(true);
        // Managers who don't see Recurring bills get none
        await FirebaseService.notifyBillsDue([{ ...r, eventId: 'rb-b2-2026-12-overdue', stage: 'overdue' }], { managers: false });
        expect([...fake.raw('notifications').keys()].filter(id => id.startsWith('rb-b2')).sort()).toEqual(['rb-b2-2026-12-overdue_owner1', 'rb-b2-2026-12-overdue_owner2']);
    });

    test('inbox pages newest first with "show more", and marks read in a batch', async () => {
        fake.seed('notifications', Array.from({ length: 35 }, (_, i) => ({
            id: `n${String(i).padStart(2, '0')}`, userId: 'owner1', read: i % 2 === 0, timestamp: NOW - i * MIN, type: 'rate_change'
        })).concat([{ id: 'other', userId: 'mgr', read: false, timestamp: NOW, type: 'rate_change' }]));
        const p1 = await FirebaseService.loadNotificationsPage('owner1', { limit: 30 });
        expect(p1.items).toHaveLength(30);
        expect(p1.items[0].id).toBe('n00');
        expect(p1.hasMore).toBe(true);
        const p2 = await FirebaseService.loadNotificationsPage('owner1', { limit: 30, after: p1.cursor });
        expect(p2.items.map(n => n.id)).toEqual(['n30', 'n31', 'n32', 'n33', 'n34']);
        expect(p2.hasMore).toBe(false);

        await FirebaseService.markNotificationsRead(['n01', 'n03', 'n03']);
        expect(fake.raw('notifications').get('n01').read).toBe(true);
        expect(fake.raw('notifications').get('n03').read).toBe(true);
        expect(fake.raw('notifications').get('n05').read).toBe(false);
    });

    test('mark all read covers unread beyond memory, bounded by pages', async () => {
        fake.seed('notifications', Array.from({ length: 12 }, (_, i) => ({
            id: `u${String(i).padStart(2, '0')}`, userId: 'owner1', read: false, timestamp: NOW - i * MIN, type: 'rate_change'
        })).concat([{ id: 'other', userId: 'mgr', read: false, timestamp: NOW, type: 'rate_change' }]));
        expect(await FirebaseService.markAllNotificationsRead('owner1', { pageSize: 5, maxPages: 2 })).toBe(10);
        const mine = [...fake.raw('notifications').entries()].filter(([, d]) => d.userId === 'owner1');
        expect(mine.filter(([, d]) => !d.read)).toHaveLength(2);
        expect(await FirebaseService.markAllNotificationsRead('owner1', { pageSize: 5, maxPages: 2 })).toBe(2);
        expect(mine.length).toBe(12);
        expect([...fake.raw('notifications').values()].filter(d => d.userId === 'owner1').every(d => d.read)).toBe(true);
        expect(fake.raw('notifications').get('other').read).toBe(false);
    });

    test('retention deletes only this user\'s notifications older than the cut-off', async () => {
        fake.seed('notifications', [
            { id: 'old', userId: 'owner1', read: true, timestamp: NOW - 40 * DAY },
            { id: 'oldUnread', userId: 'owner1', read: false, timestamp: NOW - 31 * DAY },
            { id: 'new', userId: 'owner1', read: true, timestamp: NOW - DAY },
            { id: 'otherOld', userId: 'mgr', read: true, timestamp: NOW - 40 * DAY }
        ]);
        const n = await FirebaseService.deleteOldNotifications('owner1', NOW - 30 * DAY);
        expect(n).toBe(2);
        expect([...fake.raw('notifications').keys()].sort()).toEqual(['new', 'otherOld']);
    });

    describe('NotificationsManager', () => {
        beforeEach(() => {
            document.body.innerHTML = `
                <button id="notifBell" hidden><span id="notifBadge" hidden></span></button>
                <div id="notifBackdrop" hidden></div>
                <div id="notifPanel" hidden><div id="notifList"></div><button id="notifMore" hidden></button></div>`;
            UIManager.showToast.mockClear();
            TelemetryService.logWarning.mockClear();
            jest.spyOn(console, 'error').mockImplementation(() => {});
        });
        afterEach(() => jest.restoreAllMocks());

        test('attaches after login, re-attaches once on re-login, detaches on logout', async () => {
            NotificationsManager.start('owner1');
            NotificationsManager.start('owner1');
            await fake.settle();
            expect(fake.listenerCount()).toBe(1);
            expect(document.getElementById('notifBell').hidden).toBe(false);
            NotificationsManager.stop();
            expect(fake.listenerCount()).toBe(0);
            expect(document.getElementById('notifBell').hidden).toBe(true);
        });

        test('new notification → 5 s toast + badge, still unread; opening the inbox marks it read', async () => {
            fake.seed('notifications', [{ id: 'early', userId: 'owner1', read: false, timestamp: Date.now() - 5 * MIN, type: 'rate_change', itemName: 'Moong', rateType: 'sale', oldRate: 1, newRate: 2 }]);
            NotificationsManager.start('owner1');
            await fake.settle();
            expect(document.getElementById('notifBadge').textContent).toBe('1');
            UIManager.showToast.mockClear();

            AppState.currentUser = { uid: 'mgr' };
            AppState.userName = 'Manager';
            await FirebaseService.notifyRateChange({ id: 'g', name: 'Gehu', hindiName: 'गेहूं' }, 'sale', 40, 45);
            await fake.settle();

            expect(UIManager.showToast).toHaveBeenCalledTimes(1);
            const [msg, ms] = UIManager.showToast.mock.calls[0];
            expect(msg).toContain('Gehu: Retail rate ₹40 → ₹45');
            expect(msg).not.toMatch(/[\u0900-\u097F]/); // one language: English by default (#143)
            expect(msg).toContain('Manager');
            expect(ms).toBe(5000);
            expect(document.getElementById('notifBadge').textContent).toBe('2');
            const stored = [...fake.raw('notifications').values()].filter(d => d.userId === 'owner1');
            expect(stored.every(d => d.read === false)).toBe(true);

            await NotificationsManager.openInbox();
            await fake.settle();
            expect(document.getElementById('notifPanel').hidden).toBe(false);
            const items = document.querySelectorAll('#notifList button.row');
            expect(items).toHaveLength(2);
            expect([...items].map(r => r.querySelector('.lead-icon use').getAttribute('href'))).toEqual(['#i-tag', '#i-tag']);
            expect(items[0].textContent).not.toMatch(/\p{Extended_Pictographic}/u);
            expect([...fake.raw('notifications').values()].filter(d => d.userId === 'owner1').every(d => d.read === true)).toBe(true);
            expect(document.getElementById('notifBadge').hidden).toBe(true);
        });

        test('a switched-off kind is listed in the inbox but gives no toast or badge', async () => {
            localStorage.setItem('happa.notify', JSON.stringify({ cashOpen: false }));
            NotificationsManager.start('owner1');
            await fake.settle();
            UIManager.showToast.mockClear();
            AppState.currentUser = { uid: 'mgr' };
            AppState.userName = 'Manager';
            await FirebaseService.notifyCash('open', { id: 'cash_x', date: '2026-11-23', openingBalance: 5000 });
            await fake.settle();
            expect(UIManager.showToast).not.toHaveBeenCalled();
            expect(document.getElementById('notifBadge').hidden).toBe(true);
            await NotificationsManager.openInbox();
            await fake.settle();
            const rows = document.querySelectorAll('#notifList button.row');
            expect(rows).toHaveLength(1);
            expect(rows[0].textContent).toContain('Cash opened by Manager');
            localStorage.removeItem('happa.notify');
        });

        test('"Mark all read" clears unread beyond the 20 in the listener, so the badge stays empty', async () => {
            fake.seed('notifications', Array.from({ length: 25 }, (_, i) => ({
                id: `m${String(i).padStart(2, '0')}`, userId: 'owner1', read: false, timestamp: Date.now() - (i + 10) * MIN, type: 'rate_change', itemName: 'Gehu', rateType: 'sale', oldRate: 1, newRate: 2
            })));
            NotificationsManager.start('owner1');
            await fake.settle();
            expect(document.getElementById('notifBadge').textContent).toBe(`${UNREAD_LIMIT}+`);

            NotificationsManager.markAllRead();
            await fake.settle();
            await fake.settle();
            expect([...fake.raw('notifications').values()].every(d => d.read === true)).toBe(true);
            expect(document.getElementById('notifBadge').hidden).toBe(true);
            expect(UIManager.showToast).not.toHaveBeenCalledWith(expect.stringContaining('Gehu'), expect.anything());
        });

        test('rent reminders (REM-2/REM-4) in the bell for rentals roles only; badge returns when rent turns late', async () => {
            const month = toLocalISODate(new Date()).slice(0, 7);
            localStorage.clear();
            AppState.rentRole = null;
            AppState.userRole = 'manager';
            NotificationsManager.start('owner1');
            await fake.settle();
            saveRentReminder(localStorage, { uid: 'owner1', month, due: 12000, late: 0, dueUnits: 2 });
            saveLeaseReminders(localStorage, { uid: 'owner1', month, items: [{ kind: 'increase', place: 'Shop 1', tenant: '<b>Ravi</b>', pct: 5, newRent: 10500 }] });
            expect(document.getElementById('notifBadge').hidden).toBe(true);

            AppState.rentRole = 'member';
            saveRentReminder(localStorage, { uid: 'owner1', month, due: 12000, late: 0, dueUnits: 2 });
            expect(document.getElementById('notifBadge').textContent).toBe('2');
            await NotificationsManager.openInbox();
            await fake.settle();
            const rows = document.querySelectorAll('#notifList [data-reminder]');
            expect([...rows].map(r => r.dataset.reminder)).toEqual(['rent', 'lease']);
            expect(rows[0].textContent).toContain('Rent due ₹12,000');
            expect([...rows].map(r => r.querySelector('.lead-icon use').getAttribute('href'))).toEqual(['#i-home', '#i-file']);
            expect(rows[1].innerHTML).toContain('&lt;b&gt;Ravi');
            expect(rows[1].textContent).toContain('rent increase due: 5% → ₹10,500');
            expect(document.getElementById('notifBadge').hidden).toBe(true);
            NotificationsManager.close();

            saveRentReminder(localStorage, { uid: 'owner1', month, due: 12000, late: 1, dueUnits: 2 });
            expect(document.getElementById('notifBadge').textContent).toBe('1');
            const open = jest.fn();
            window.app = { rentals: { open } };
            NotificationsManager.openReminder('tenants');
            expect(open).toHaveBeenCalledWith('tenants');
            NotificationsManager.markAllRead();
            expect(document.getElementById('notifBadge').hidden).toBe(true);
            delete window.app;
            AppState.rentRole = null;
            localStorage.clear();
        });

        test("today's data limit (D-071): one bell row for owners and managers, counted once, no toast, gone once cleared", async () => {
            localStorage.clear();
            AppState.userRole = 'staff';
            NotificationsManager.start('owner1');
            await fake.settle();
            const badge = () => document.getElementById('notifBadge');
            recordQuotaAlert(localStorage);
            emit(REMINDERS_CHANGED);
            expect(badge().hidden).toBe(true);

            AppState.userRole = 'owner';
            emit(REMINDERS_CHANGED);
            expect(badge().textContent).toBe('1');
            expect(recordQuotaAlert(localStorage).added).toBe(false);
            emit(REMINDERS_CHANGED);
            expect(badge().textContent).toBe('1');

            await NotificationsManager.openInbox();
            await fake.settle();
            const rows = () => document.querySelectorAll('#notifList [data-owner-alert="quota"]');
            expect(rows()).toHaveLength(1);
            expect(rows()[0].textContent).toContain('Data limit reached today');
            expect(rows()[0].textContent).toMatch(/until (\d{1,2}:\d\d [ap]m|tomorrow)/);
            expect(rows()[0].querySelector('.lead-icon use').getAttribute('href')).toBe('#i-triangle');
            expect(badge().hidden).toBe(true);
            NotificationsManager.openOwnerItem(rows()[0].dataset.onclick.match(/'(quota:[^']+)'/)[1]);
            expect(document.getElementById('notifPanel').hidden).toBe(true);
            expect(UIManager.showToast).not.toHaveBeenCalledWith(expect.stringMatching(/limit/i), expect.anything());

            const kept = JSON.parse(localStorage.getItem(QUOTA_ALERT_KEY));
            localStorage.setItem(QUOTA_ALERT_KEY, JSON.stringify({ ...kept, until: Date.now() - 1 }));
            await NotificationsManager.openInbox();
            await fake.settle();
            expect(rows()).toHaveLength(0);
            localStorage.clear();
        });

        test('listener errors: one bilingual toast + Diagnostics entry, no crash', async () => {
            fake = createFakeFirestore({ failures: { notifications: Object.assign(new Error('index'), { code: 'failed-precondition' }) } });
            global.firebase = fake.firebase;
            NotificationsManager.start('owner1');
            await fake.settle();
            expect(UIManager.showToast).toHaveBeenCalledTimes(1);
            expect(UIManager.showToast.mock.calls[0][0]).toMatch(/database index/);
            expect(TelemetryService.logWarning).toHaveBeenCalledWith('Notifications listener failed', expect.objectContaining({ code: 'failed-precondition' }));
            expect(document.getElementById('notifBell').classList.contains('notif-error')).toBe(true);
        });
    });

    describe('Big bill (D-087)', () => {
        const bill = (id, total, extra = {}) => ({ id, billNumber: `P-${id}`, customerName: 'Ramesh Kisan 9876543210', total, items: [], ...extra });
        const notes = () => [...fake.raw('notifications').entries()];
        const setAmount = (amount, managers = false) => fake.seed('settings', [{ id: 'app', bigBill: { on: true, amount, managers } }]);
        beforeEach(() => {
            AppState.currentUser = { uid: 'u3' };
            AppState.userName = 'Staff';
            AppState.userRole = 'staff';
            fake.seed('settings', [{ id: 'team', people: {
                owner1: { name: 'O', role: 'owner' }, owner2: { name: 'O2', role: 'owner' }, mgr: { name: 'M', role: 'manager' }, u3: { name: 'U', role: 'staff' }
            } }]);
            setAmount(10000);
        });
        afterEach(() => {
            AppState.currentUser = { uid: 'owner1' };
            AppState.userName = 'Owner';
            AppState.userRole = 'owner';
        });

        test('under the amount: nothing; at it: the owners and managers (D-101), with the bill, the first name and the total', async () => {
            expect(await notifyBigBill('purchases', bill('b1', 9999.5))).toBe(0);
            expect(await notifyBigBill('purchases', bill('b2', 10000))).toBe(3);
            const docs = notes();
            expect(docs.map(([id]) => id).sort()).toEqual(['bigbill-purchases-b2_mgr', 'bigbill-purchases-b2_owner1', 'bigbill-purchases-b2_owner2']);
            const { timestamp, ...doc } = docs[0][1];
            expect(doc).toMatchObject({ type: 'big_bill', billId: 'b2', kind: 'purchases', billNo: 'P-b2', party: 'Ramesh', amount: 10000,
                changedBy: 'Staff', changedByUserId: 'u3', eventKey: 'bigbill-purchases-b2', read: false });
            expect(JSON.stringify(doc)).not.toMatch(/9876/);
            expect(describeNotification(doc)).toMatchObject({ en: 'Big bill: P-b2 · Ramesh · ₹10,000', who: 'Staff',
                target: { tab: 'history', bill: { kind: 'purchase', id: 'b2' } } });
        });

        test('managers who see that kind\'s rates, with Aadhat on (D-101); never the person who saved it', async () => {
            AppState.currentUser = { uid: 'owner1' };
            AppState.userRole = 'owner';
            FirebaseService.forgetPeopleCaches();
            expect(await notifyBigBill('wholesaleSales', bill('w1', 25000, { customerName: '' }))).toBe(2);
            expect(notes().map(([, d]) => d.userId).sort()).toEqual(['mgr', 'owner2']);
            expect(notes()[0][1].party).toBe('');
            expect(describeNotification(notes()[0][1]).en).toBe('Big bill: P-w1 · Walk-in · ₹25,000');
            // the stored "managers too" (D-087) no longer matters
            setAmount(10000, false);
            const prevSettings = AppState.settings;
            AppState.settings = { roleAccess: { manager: { wholesaleRates: false } } };
            expect(await notifyBigBill('wholesaleSales', bill('w2', 25000))).toBe(1);
            expect(await notifyBigBill('retailSales', bill('r9', 25000))).toBe(2);
            AppState.settings = prevSettings;
            fake.raw('users').set('mgr', { role: 'manager', aadhat: false });
            FirebaseService.forgetPeopleCaches();
            expect(await notifyBigBill('purchases', bill('p9', 25000))).toBe(1);
        });

        test('a changed amount applies to the next save (read at save time)', async () => {
            expect(await notifyBigBill('retailSales', bill('r1', 30000))).toBe(3);
            setAmount(50000);
            expect(await notifyBigBill('retailSales', bill('r2', 30000))).toBe(0);
            fake.raw('settings').set('app', { bigBill: { on: false, amount: 10000 } });
            expect(await notifyBigBill('retailSales', bill('r3', 90000))).toBe(0);
        });

        test('once per bill: an edit that stays above, or grows, is not a new event; an edit that crosses is', async () => {
            await notifyBigBill('purchases', bill('b1', 12000));
            await notifyBigBill('purchases', bill('b1', 12000));
            expect(notes()).toHaveLength(3);
            expect(await notifyBigBill('purchases', bill('b1', 15000), 12000)).toBe(0);
            expect(await notifyBigBill('purchases', bill('b2', 15000), 8000)).toBe(3);
            expect(new Set(notes().map(([, d]) => d.eventKey))).toEqual(new Set(['bigbill-purchases-b1', 'bigbill-purchases-b2']));
            expect(await notifyBigBill('purchases', bill('b1', 20000, { voided: true }), 5000)).toBe(0);
        });

        test('an edit through updatePurchase notifies when it crosses the amount', async () => {
            fake.seed('purchases', [bill('e1', 4000)]);
            await FirebaseService.updatePurchase(bill('e1', 11000), { reason: 'rate fixed' });
            for (let i = 0; i < 5; i++) await fake.settle();
            expect(notes().map(([id]) => id).sort()).toEqual(['bigbill-purchases-e1_mgr', 'bigbill-purchases-e1_owner1', 'bigbill-purchases-e1_owner2']);
        });
    });
});

describe('ItemsManager writes', () => {
    beforeEach(() => {
        AppState.items = [{ id: 'g', name: 'Gehu', hindiName: 'गेहूं', rates: [40], saleRates: [], wholesaleRates: [] }];
        jest.spyOn(FirebaseService, 'saveItem').mockImplementation(async (item) => item);
        jest.spyOn(FirebaseService, 'notifyRateChange').mockImplementation(async () => {});
        jest.spyOn(FirebaseService, 'notifyRateChanges').mockImplementation(async () => {});
        jest.spyOn(FirebaseService, 'notifyItemEdit').mockImplementation(async () => {});
    });
    afterEach(() => jest.restoreAllMocks());

    test('inline rate typing notifies once on commit with the value from edit start', () => {
        jest.useFakeTimers();
        ItemsManager.updateRate('g', 0, '4');
        ItemsManager.updateRate('g', 0, '45');
        jest.advanceTimersByTime(600);
        expect(FirebaseService.notifyRateChange).not.toHaveBeenCalled();
        ItemsManager.commitRate('g', 0);
        expect(FirebaseService.notifyRateChange).toHaveBeenCalledTimes(1);
        expect(FirebaseService.notifyRateChange).toHaveBeenCalledWith(expect.objectContaining({ id: 'g' }), 'purchase', 40, 45);
        jest.useRealTimers();
    });

    test('edit dialog save sends rate and item-edit notifications', async () => {
        document.body.innerHTML = `
            <table><tbody id="itemsViewTableBody"></tbody></table>
            <div id="itemEditOverlay"><input id="itemModalName"><input id="itemModalHindiName"><input id="itemModalContactPerson">
            <div id="itemModalPurchaseRates"></div><div id="itemModalWholesaleRates"></div><div id="itemModalSaleRates"></div>
            <button id="itemModalArchiveBtn"></button></div>`;
        AppState.settings = { showHindi: false };
        ItemsManager.openEditModal('g');
        ItemsManager.updateModalRate('purchase', 0, '42');
        document.getElementById('itemModalContactPerson').value = 'Ram';
        await ItemsManager.saveItemFromModal();
        expect(FirebaseService.notifyRateChanges).toHaveBeenCalledWith(expect.objectContaining({ id: 'g' }), [{ rateType: 'purchase', oldRate: 40, newRate: 42 }]);
        expect(FirebaseService.notifyItemEdit).toHaveBeenCalledWith(expect.objectContaining({ id: 'g' }), 'updated', ['contactPerson']);
    });
});
