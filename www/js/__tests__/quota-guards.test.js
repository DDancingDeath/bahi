/**
 * #194 quota guards: quota-error detection, today's data-limit alert (D-071),
 * the read counter (pure + SDK wrappers), preview-host detection in
 * firebaseConfig.js and the stock-checkpoint rebuild lease decision.
 */
import {
    isQuotaExhaustedError,
    createQuotaGuard,
    createReadCounter,
    readsForQueryGet,
    readsForQuerySnapshot,
    readsForDocSnapshot,
    quotaResetAfter,
    quotaAlertUntil,
    activeQuotaAlert,
    recordQuotaAlert,
    QUOTA_ALERT_KEY
} from '../utils/quota-guard.js';
import { deletesIssued, installFirestoreMeter, getQuotaStatus, getIoCounts, onServerQueryRead, sourceLabel, tagQuery } from '../firebase/firestore-meter.js';
import { decideStockRebuild, leaseOwnerUid, LEASE_MAX_WAIT_MS, memberWindowStart, MEMBER_APPROX_MAX_EXTRA_MS } from '../utils/rebuild-lease.js';

const fs = require('fs');
const path = require('path');

describe('isQuotaExhaustedError', () => {
    test.each([
        [{ code: 'resource-exhausted', message: 'Quota exceeded.' }],
        [{ code: 'RESOURCE_EXHAUSTED' }],
        [{ code: 8, message: '8 RESOURCE_EXHAUSTED: Quota exceeded' }],
        [{ status: 429 }],
        [new Error('FirebaseError: [code=resource-exhausted]: Quota exceeded.')],
        ['@firebase/firestore: Firestore (10.7.1): FirebaseError: [code=resource-exhausted]: Quota exceeded.']
    ])('detects %p', (err) => expect(isQuotaExhaustedError(err)).toBe(true));

    test.each([
        [null], [undefined], [42],
        [{ code: 'permission-denied', message: 'Missing or insufficient permissions.' }],
        [{ code: 'unavailable' }],
        [new DOMException('Setting the value exceeded the quota.', 'QuotaExceededError')],
        ['Telemetry sync failed']
    ])('ignores %p', (err) => expect(isQuotaExhaustedError(err)).toBe(false));
});

describe('data-limit alert (D-071)', () => {
    const IST = (d, h, m = 0) => Date.UTC(2026, 11, d, h, m) - 330 * 60000; // 10 Dec 2026 is winter in California
    const quiet = { warn: jest.fn() };
    const memStore = () => {
        const m = new Map();
        return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) };
    };
    afterEach(() => { document.body.innerHTML = ''; });

    test('the quota resets at midnight Pacific: 13:30 IST in winter, 12:30 IST in summer', () => {
        expect(quotaResetAfter(IST(10, 11))).toBe(IST(10, 13, 30));
        expect(quotaResetAfter(IST(10, 13, 30))).toBe(IST(11, 13, 30));
        expect(quotaResetAfter(IST(10, 20))).toBe(IST(11, 13, 30));
        expect(quotaResetAfter(Date.UTC(2026, 6, 1, 5))).toBe(Date.UTC(2026, 6, 1, 7));
        // Just after midnight on a daylight-saving day, the next midnight has the new offset
        expect(quotaResetAfter(Date.UTC(2026, 2, 8, 8, 30))).toBe(Date.UTC(2026, 2, 9, 7));
        expect(quotaResetAfter(Date.UTC(2026, 10, 1, 7, 30))).toBe(Date.UTC(2026, 10, 2, 8));
    });

    test('an alert clears at the reset or at midnight, whichever is first', () => {
        expect(quotaAlertUntil(IST(10, 9))).toBe(IST(10, 13, 30));
        expect(quotaAlertUntil(IST(10, 20))).toBe(IST(11, 0));
    });

    test('one alert a day however many errors arrive; no banner on the page', () => {
        const store = memStore();
        const onAlert = jest.fn();
        const onQuota = jest.fn();
        let now = IST(10, 9);
        const guard = createQuotaGuard({ log: quiet, alertStore: store, now: () => now, onAlert, onQuota });
        for (let i = 0; i < 5; i++) guard.noteQuotaExhausted('purchases listen');
        expect(onAlert).toHaveBeenCalledTimes(1);
        expect(onQuota).toHaveBeenCalledTimes(1);
        expect(guard.alert()).toEqual({ day: '2026-12-10', at: IST(10, 9), until: IST(10, 13, 30) });
        expect(guard.status().quota).toMatchObject({ count: 5, lastSource: 'purchases listen' });
        expect(document.body.children).toHaveLength(0);
        expect(document.getElementById('quotaBanner')).toBeNull();
        // A reload the same morning reads the kept alert and adds none
        const again = createQuotaGuard({ log: quiet, alertStore: store, now: () => now, onAlert });
        expect(again.alert()).toMatchObject({ day: '2026-12-10' });
        again.noteQuotaExhausted('items get');
        expect(onAlert).toHaveBeenCalledTimes(1);
        // Cleared at the reset; a new limit that evening is the same day's alert (same key in the bell)
        now = IST(10, 13, 30);
        expect(guard.alert()).toBeNull();
        now = IST(10, 20);
        guard.noteQuotaExhausted('items get');
        expect(onAlert).toHaveBeenCalledTimes(2);
        expect(guard.alert()).toEqual({ day: '2026-12-10', at: IST(10, 20), until: IST(11, 0) });
        now = IST(11, 0);
        expect(guard.alert()).toBeNull();
    });

    test('a stored alert that is unreadable or out of range is ignored', () => {
        const store = memStore();
        expect(activeQuotaAlert(store, IST(10, 9))).toBeNull();
        store.setItem(QUOTA_ALERT_KEY, '{oops');
        expect(activeQuotaAlert(store, IST(10, 9))).toBeNull();
        store.setItem(QUOTA_ALERT_KEY, JSON.stringify({ day: '2026-12-10', at: IST(10, 9), until: IST(20, 9) }));
        expect(activeQuotaAlert(store, IST(10, 10))).toBeNull();
        expect(recordQuotaAlert(store, IST(10, 10)).added).toBe(true);
        expect(recordQuotaAlert(store, IST(10, 11)).added).toBe(false);
        expect(recordQuotaAlert(null, IST(10, 11))).toMatchObject({ added: true, alert: { until: IST(10, 13, 30) } });
    });

    test('the banner and its page offset are gone from the stylesheets', () => {
        const css = (f) => fs.readFileSync(path.join(__dirname, '../../css', f), 'utf8');
        for (const f of ['variables.css', 'desktop.css', 'surfaces.css', 'auth.css']) expect(css(f)).not.toMatch(/shell-notice/);
    });
});

describe('read counter', () => {
    test('aggregates by source, ranks the top 5 and warns once past the threshold', () => {
        const onHeavy = jest.fn();
        const c = createReadCounter({ threshold: 100, onHeavy });
        ['a', 'b', 'c', 'd', 'e', 'f'].forEach((s, i) => c.add(s, (i + 1) * 5));
        c.add('a', 0);
        c.add('a', -3);
        expect(c.total).toBe(105);
        expect(onHeavy).toHaveBeenCalledTimes(1);
        expect(onHeavy.mock.calls[0][0]).toBe(105);
        c.add('a', 50);
        expect(onHeavy).toHaveBeenCalledTimes(1);
        expect(c.top(5)).toEqual([
            { source: 'a', reads: 55 }, { source: 'f', reads: 30 }, { source: 'e', reads: 25 },
            { source: 'd', reads: 20 }, { source: 'c', reads: 15 }
        ]);
    });

    test('counts billed reads: server results only, initial load in full, then changes', () => {
        const snap = (size, fromCache, changes = []) => ({ size, metadata: { fromCache }, docChanges: () => changes });
        expect(readsForQueryGet(snap(0, false))).toBe(1);
        expect(readsForQueryGet(snap(40, false))).toBe(40);
        expect(readsForQueryGet(snap(40, true))).toBe(0);

        const st = { synced: false };
        expect(readsForQuerySnapshot(snap(300, true), st)).toBe(0);
        expect(readsForQuerySnapshot(snap(300, false), st)).toBe(300);
        const own = { type: 'added', doc: { metadata: { hasPendingWrites: true } } };
        const remote = { type: 'modified', doc: { metadata: { hasPendingWrites: false } } };
        expect(readsForQuerySnapshot(snap(301, false, [own, remote, { type: 'removed', doc: {} }]), st)).toBe(1);

        const ds = { synced: false };
        expect(readsForDocSnapshot({ metadata: { fromCache: true } }, ds)).toBe(0);
        expect(readsForDocSnapshot({ metadata: { fromCache: false } }, ds)).toBe(1);
        expect(readsForDocSnapshot({ metadata: { fromCache: false, hasPendingWrites: true } }, ds)).toBe(0);
    });

    test('the SDK wrappers count gets and listener snapshots and keep the SDK results', async () => {
        const result = (size) => ({ size, metadata: { fromCache: false }, docChanges: () => [] });
        class Query {
            constructor(p) { this._delegate = { _query: { path: { canonicalString: () => p } } }; }
            get() { return Promise.resolve(result(7)); }
            onSnapshot(opts, next, error) {
                this.fire = (s) => next(s);
                this.fail = (e) => error(e);
                return 'unsub';
            }
        }
        class CollectionReference extends Query {
            constructor(p) { super(p); this.path = p; }
            add() { return Promise.reject(Object.assign(new Error('Quota exceeded.'), { code: 'resource-exhausted' })); }
        }
        class DocumentReference {
            constructor(p) { this.path = p; }
            get() { return Promise.resolve({ exists: true, metadata: { fromCache: false } }); }
            set() { return Promise.resolve(); }
            delete() { return Promise.resolve(); }
        }
        class Transaction { set() { return this; } delete() { return this; } }
        class WriteBatch { delete() { return this; } commit() { return Promise.resolve(); } }
        class Firestore { runTransaction(fn) { return Promise.resolve().then(() => fn(new Transaction())); } }
        const sdk = { Query, CollectionReference, DocumentReference, Transaction, WriteBatch, Firestore };
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
        expect(installFirestoreMeter(sdk)).toBe(true);
        const before = getQuotaStatus().reads;
        const io0 = getIoCounts();
        const fetched = [];
        const offFetched = onServerQueryRead(coll => fetched.push(coll));

        const snap = await new Query('dev_purchases').get();
        expect(snap.size).toBe(7);
        expect(fetched).toEqual(['dev_purchases']);
        // An Ask item report's reads count under their own name (#415); the listener heal still sees the collection.
        await tagQuery(new Query('dev_purchases'), 'ask report').get();
        expect(fetched).toEqual(['dev_purchases', 'dev_purchases']);
        expect(getQuotaStatus().top).toEqual(expect.arrayContaining([{ source: 'ask report: dev_purchases get', reads: 7 }]));
        offFetched();
        await new DocumentReference('stockCheckpoints/current').get();
        const q = new Query('items');
        const seen = [];
        const errors = [];
        expect(q.onSnapshot({ includeMetadataChanges: true }, s => seen.push(s), e => errors.push(e))).toBe('unsub');
        q.fire(result(12));
        q.fire({ size: 12, metadata: { fromCache: false }, docChanges: () => [{ type: 'modified', doc: { metadata: {} } }] });
        expect(seen).toHaveLength(2);

        const st = getQuotaStatus();
        expect(st.reads - before).toBe(7 + 7 + 1 + 12 + 1);
        expect(st.top).toEqual(expect.arrayContaining([
            { source: 'items listen', reads: 13 },
            { source: 'dev_purchases get', reads: 7 },
            { source: 'stockCheckpoints (doc) get', reads: 1 }
        ]));

        // A healed listener (the same callback subscribed again, #59) counts only changed documents.
        const healed = new Query('dev_wholesaleSales');
        const onHealed = s => seen.push(s);
        healed.onSnapshot({ includeMetadataChanges: true }, onHealed, () => {});
        healed.fire(result(5));
        healed.onSnapshot({ includeMetadataChanges: true }, onHealed, () => {});
        healed.fire(result(5));
        expect(getQuotaStatus().reads - st.reads).toBe(5);

        // Quota errors on writes and listeners reach the banner; the caller still sees the error.
        await expect(new CollectionReference('purchases').add({})).rejects.toMatchObject({ code: 'resource-exhausted' });
        q.fail({ code: 'resource-exhausted', message: 'Quota exceeded.' });
        expect(errors).toHaveLength(1);
        expect(getQuotaStatus().quota.count).toBeGreaterThanOrEqual(2);

        // Diagnostics › Status counters (#119): writes sent, failed writes, failed reads.
        await new DocumentReference('settings/app').set({});
        const io = getIoCounts();
        expect(io.writes - io0.writes).toBe(2);
        expect(io.writeErrors - io0.writeErrors).toBe(1);
        expect(io.readErrors - io0.readErrors).toBe(1);
        expect(io.lastWriteAckAt).toEqual(expect.any(Number));

        // Transactions: one write only when they wrote; only the SDK's own errors are refused writes.
        const db = new Firestore();
        await db.runTransaction(async () => 'read only');
        await db.runTransaction(async (tx) => { tx.set({}, {}); tx.set({}, {}); });
        await expect(db.runTransaction(async () => { throw new Error('app check'); })).rejects.toThrow('app check');
        const sdkErr = Object.assign(new Error('aborted'), { name: 'FirebaseError', code: 'aborted' });
        await expect(db.runTransaction(async (tx) => { tx.set({}, {}); throw sdkErr; })).rejects.toBe(sdkErr);
        const readErr = Object.assign(new Error('unavailable'), { name: 'FirebaseError', code: 'unavailable' });
        await expect(db.runTransaction(async () => { throw readErr; })).rejects.toBe(readErr);
        const io2 = getIoCounts();
        expect(io2.writes - io.writes).toBe(2);
        expect(io2.writeErrors - io.writeErrors).toBe(1);
        expect(io2.readErrors - io.readErrors).toBe(1);
        expect(document.getElementById('quotaBanner')).toBeNull();
        expect(JSON.parse(localStorage.getItem(QUOTA_ALERT_KEY))).toMatchObject({ until: expect.any(Number) });

        // Deletes by collection (the checkpoint rebuild re-reads a page read meanwhile, #159)
        await new DocumentReference('dev_purchases/a').delete();
        new WriteBatch().delete(new DocumentReference('dev_purchases/b'));
        await db.runTransaction(async (tx) => { tx.delete(new DocumentReference('dev_expenses/c')); });
        expect(deletesIssued('dev_purchases')).toBe(2);
        expect(deletesIssued('dev_expenses')).toBe(1);
        expect(deletesIssued('items')).toBe(0);
        warn.mockRestore();
        document.body.innerHTML = '';
    });

    test('labels documents by their collection', () => {
        expect(sourceLabel({ path: 'users/abc' }, 'get')).toBe('users (doc) get');
        expect(sourceLabel({ path: 'dev_items' }, 'listen')).toBe('dev_items listen');
        expect(sourceLabel({}, 'get')).toBe('query get');
    });
});

describe('preview channels use test data (firebaseConfig.js)', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', '..', 'firebaseConfig.js'), 'utf8');
    const block = /\/\/ --- env-detect[^\n]*\n([\s\S]*?)\/\/ --- end env-detect ---/.exec(src);
    const { isPreviewHost, getEnvironment } = new Function(`${block[1]}; return { isPreviewHost, getEnvironment };`)();
    const store = (v = null) => ({ getItem: () => v });
    const at = (url) => { const u = new URL(url); return { hostname: u.hostname, search: u.search, protocol: u.protocol }; };

    test('detects Firebase Hosting preview hosts only', () => {
        expect(isPreviewHost('aadhat-management--v13-preview-abc123.web.app')).toBe(true);
        expect(isPreviewHost('aadhat-management--pr42-x1y2.firebaseapp.com')).toBe(true);
        expect(isPreviewHost('aadhat-management.web.app')).toBe(false);
        expect(isPreviewHost('aadhat-management.firebaseapp.com')).toBe(false);
        expect(isPreviewHost('localhost')).toBe(false);
        expect(isPreviewHost('evil--x.example.com')).toBe(false);
    });

    test('preview defaults to development (dev_ data) unless ?prod=1', () => {
        expect(getEnvironment(at('https://aadhat-management--v13-abc.web.app/'), store(), false)).toBe('development');
        expect(getEnvironment(at('https://aadhat-management--v13-abc.web.app/?prod=1'), store(), false)).toBe('production');
        expect(getEnvironment(at('https://aadhat-management--v13-abc.web.app/?prod=1'), store('development'), false)).toBe('production');
        expect(getEnvironment(at('https://aadhat-management--v13-abc.web.app/?env=staging'), store(), false)).toBe('staging');
    });

    test('live site, app and localhost keep their old environment', () => {
        expect(getEnvironment(at('https://aadhat-management.web.app/'), store(), false)).toBe('production');
        expect(getEnvironment(at('https://aadhat-management.web.app/?prod=1'), store(), false)).toBe('production');
        expect(getEnvironment(at('http://localhost:8080/'), store(), false)).toBe('development');
        expect(getEnvironment(at('http://localhost/'), store(), true)).toBe('production');
        expect(getEnvironment(at('https://aadhat-management.web.app/'), store('development'), false)).toBe('development');
    });

    test('shows a PREVIEW — test data badge on preview channels', () => {
        expect(src).toContain("'PREVIEW — test data'");
        expect(src).toMatch(/APP_ENV !== 'production' \|\| IS_PREVIEW_HOST/);
    });
});

describe('stock checkpoint rebuild lease (decideStockRebuild)', () => {
    const now = 1_000_000;
    test('a device already rebuilding joins its own rebuild', () => {
        expect(decideStockRebuild({ canManage: true, leaseUntil: now + 5000, now, inFlight: true })).toBe('join');
    });
    test('while another user holds the lease everyone waits (no full-history read)', () => {
        expect(decideStockRebuild({ canManage: true, leaseUntil: now + 1, leaseBy: 'other:1:x', uid: 'me', now })).toBe('wait');
        expect(decideStockRebuild({ canManage: false, leaseUntil: now + 60000, now })).toBe('wait');
    });
    test('an owner/manager takes the lease when none is active', () => {
        expect(decideStockRebuild({ canManage: true, leaseUntil: 0, now })).toBe('rebuild');
        expect(decideStockRebuild({ canManage: true, leaseUntil: now, now })).toBe('rebuild');
    });
    test('members, and owners after a failed attempt, replay full history', () => {
        expect(decideStockRebuild({ canManage: false, now })).toBe('full-read');
        expect(decideStockRebuild({ canManage: true, now, attempted: true })).toBe('full-read');
    });
    test("a lease left by the same user (reload mid-rebuild, new token) never blocks them", () => {
        expect(leaseOwnerUid('me:123:abc')).toBe('me');
        expect(decideStockRebuild({ canManage: true, leaseUntil: now + 600000, leaseBy: 'me:123:abc', uid: 'me', now })).toBe('rebuild');
        expect(decideStockRebuild({ canManage: false, leaseUntil: now + 600000, leaseBy: 'me:123:abc', uid: 'me', now })).toBe('full-read');
    });
    test('a dead lease by another user stops blocking after the wait cap', () => {
        const lease = { canManage: true, leaseUntil: now + 9 * 60000, leaseBy: 'other:1:x', uid: 'me', now };
        expect(decideStockRebuild({ ...lease, waitedMs: LEASE_MAX_WAIT_MS - 1 })).toBe('wait');
        expect(decideStockRebuild({ ...lease, waitedMs: LEASE_MAX_WAIT_MS })).toBe('full-read');
        expect(decideStockRebuild({ ...lease, canManage: false, waitedMs: LEASE_MAX_WAIT_MS })).toBe('full-read');
    });
    test('a far-future lease (holder clock ahead) is still capped by local waiting time', () => {
        const skewed = { canManage: false, leaseUntil: now + 365 * 86400000, leaseBy: 'other:1:x', uid: 'me', now };
        expect(decideStockRebuild({ ...skewed, waitedMs: 0 })).toBe('wait');
        expect(decideStockRebuild({ ...skewed, waitedMs: LEASE_MAX_WAIT_MS + 1 })).toBe('full-read');
        expect(LEASE_MAX_WAIT_MS).toBeLessThanOrEqual(60000);
    });
    test('#129 members with a stale checkpoint covering the window use it as approximate stock, never a full read', () => {
        expect(decideStockRebuild({ canManage: false, now, approxAvailable: true })).toBe('approximate');
        // ...also while an owner/manager device is rebuilding (no waiting, no blocked wholesale lines)
        expect(decideStockRebuild({ canManage: false, leaseUntil: now + 60000, leaseBy: 'other:1:x', uid: 'me', now, approxAvailable: true })).toBe('approximate');
        expect(decideStockRebuild({ canManage: false, now, waitedMs: LEASE_MAX_WAIT_MS + 1, approxAvailable: true })).toBe('approximate');
    });
    test('#129 owners/managers still rebuild (exact) even when a stale checkpoint exists', () => {
        expect(decideStockRebuild({ canManage: true, now, approxAvailable: true })).toBe('rebuild');
        expect(decideStockRebuild({ canManage: true, leaseUntil: now + 1, leaseBy: 'other:1:x', uid: 'me', now, approxAvailable: true })).toBe('wait');
    });
});

describe('member window start for a stale checkpoint (#129)', () => {
    const W = 10 * 86400000 * 100;
    test('widens the window to the stale checkpoint within the bound', () => {
        expect(memberWindowStart(W, W - 20 * 86400000)).toBe(W - 20 * 86400000);
        expect(memberWindowStart(W, W - MEMBER_APPROX_MAX_EXTRA_MS)).toBe(W - MEMBER_APPROX_MAX_EXTRA_MS);
    });
    test('keeps the normal window when there is no checkpoint, it is newer, or far too old', () => {
        expect(memberWindowStart(W, null)).toBe(W);
        expect(memberWindowStart(W, W + 5)).toBe(W);
        expect(memberWindowStart(W, W - MEMBER_APPROX_MAX_EXTRA_MS - 1)).toBe(W);
        expect(memberWindowStart(W, NaN)).toBe(W);
    });
});

describe('background read guard (#159)', () => {
    const make = () => createQuotaGuard({ log: { warn: jest.fn() }, cap: 100, threshold: 50, alertStore: null });

    test('allowed until the session cap, then off for the session', () => {
        const guard = make();
        guard.reads.add('purchases listen', 99);
        expect(guard.backgroundAllowed()).toBe(true);
        guard.reads.add('purchases listen', 1);
        expect(guard.backgroundAllowed()).toBe(false);
        expect(guard.backgroundAllowed()).toBe(false);
        expect(guard.status()).toMatchObject({ overCap: true, backgroundPaused: false });
    });

    test('the owner\'s kill switch and a quota error stop it', () => {
        const guard = make();
        guard.setBackgroundPaused(true);
        expect(guard.backgroundAllowed()).toBe(false);
        guard.setBackgroundPaused('yes');
        expect(guard.backgroundAllowed()).toBe(true);
        guard.noteQuotaExhausted('items get');
        expect(guard.backgroundAllowed()).toBe(false);
    });
});
