/**
 * @fileoverview Waiting changes that stop reaching the server get the connection going again (D-134):
 * services/sync-heal.js (when to repair, restart, never twice at once), firebase/core/network.js
 * (the network restart, the transaction error the SDK asserts on) and the pill's new states.
 */
import {
    createSyncHeal, nextStep, readHealStats, HEAL_STATS_KEY, HEAL_RELOAD_KEY, SOFT_AFTER_MS, SOFT_GAP_MS,
    RELOAD_AFTER_MS, TICK_MS, EVENT_DEBOUNCE_MS, EVENT_REPAIR_GAP_MS, AUTO_RESTART_GAP_MS
} from '../services/sync-heal.js';
import { restartNetwork, safeTransactionError, isSdkFailure } from '../firebase/core/network.js';
import { createSyncStatus, syncStatusText } from '../ui/sync-status.js';
import { installFirestoreMeter, getIoCounts } from '../firebase/firestore-meter.js';

const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
const ASSERT = 'FIRESTORE (10.7.1) INTERNAL ASSERTION FAILED: Unexpected state';
const authError = () => Object.assign(new Error('Firebase: Error (auth/network-request-failed).'), { name: 'FirebaseError', code: 'auth/network-request-failed' });

function memoryStore() {
    const m = new Map();
    return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) };
}

describe('nextStep (D-134)', () => {
    const base = { now: 0, stuckSince: 0, tries: 0, lastTryAt: 0, gapMs: SOFT_GAP_MS, sdkFailed: false };
    test('nothing before the first SOFT_AFTER_MS, then a repair, spaced by the gap', () => {
        expect(nextStep({ ...base, stuckSince: null })).toBe('none');
        expect(nextStep({ ...base, now: SOFT_AFTER_MS - 1 })).toBe('none');
        expect(nextStep({ ...base, now: SOFT_AFTER_MS, lastTryAt: -SOFT_GAP_MS })).toBe('repair');
        expect(nextStep({ ...base, now: SOFT_AFTER_MS + 1000, tries: 1, lastTryAt: SOFT_AFTER_MS })).toBe('none');
    });
    test('a restart only after two repairs and RELOAD_AFTER_MS, or at once when the SDK failed', () => {
        expect(nextStep({ ...base, now: RELOAD_AFTER_MS, tries: 1, lastTryAt: RELOAD_AFTER_MS - SOFT_GAP_MS })).toBe('repair');
        expect(nextStep({ ...base, now: RELOAD_AFTER_MS - 1, tries: 2, lastTryAt: 0 })).toBe('repair');
        expect(nextStep({ ...base, now: RELOAD_AFTER_MS, tries: 2, lastTryAt: RELOAD_AFTER_MS })).toBe('restart');
        expect(nextStep({ ...base, now: 1, sdkFailed: true })).toBe('restart');
    });
});

describe('createSyncHeal (D-134)', () => {
    let clock;
    let state;
    let deps;
    let heal;
    let store;

    beforeEach(() => {
        jest.useFakeTimers();
        clock = 1_000_000;
        store = memoryStore();
        state = { pending: 2, ack: null, online: true, stuck: false, canRestart: true };
        deps = {
            now: () => clock,
            pending: () => state.pending,
            lastAckAt: () => state.ack,
            recheckOnline: jest.fn(() => state.online),
            setStuck: jest.fn((v) => { state.stuck = v; }),
            refreshToken: jest.fn(() => Promise.resolve('token')),
            restartNetwork: jest.fn(() => Promise.resolve('ok')),
            canRestart: () => state.canRestart,
            restart: jest.fn(),
            log: jest.fn(),
            store
        };
        heal = createSyncHeal(deps);
    });
    afterEach(() => {
        heal.stop();
        jest.useRealTimers();
    });
    const later = (ms) => { clock += ms; };

    test('nothing waits or the phone is offline: no repair, never "stuck"', async () => {
        state.pending = 0;
        expect(await heal.check('resume')).toBe('idle');
        state.pending = 3;
        state.online = false;
        expect(await heal.check('online')).toBe('offline');
        later(10 * 60000);
        expect(await heal.check('tick')).toBe('offline');
        expect(deps.restartNetwork).not.toHaveBeenCalled();
        expect(state.stuck).toBe(false);
    });

    test('online, changes waiting and none sent for 30 s: the token is refreshed and the network restarted, once', async () => {
        expect(await heal.check('resume')).toBe('waiting');
        later(SOFT_AFTER_MS - 1000);
        expect(await heal.check('tick')).toBe('waiting');
        later(1000);
        let release;
        deps.restartNetwork.mockImplementation(() => new Promise(r => { release = () => r('ok'); }));
        const first = heal.check('tick');
        // Events while the repair runs never start a second one
        expect(await heal.check('visible')).toBe('busy');
        expect(await heal.check('online')).toBe('busy');
        for (let i = 0; i < 10 && !release; i++) await flush();
        release();
        expect(await first).toBe('repair');
        deps.restartNetwork.mockResolvedValue('ok');
        expect(deps.refreshToken).toHaveBeenCalledTimes(1);
        expect(deps.restartNetwork).toHaveBeenCalledTimes(1);
        expect(state.stuck).toBe(true);
        expect(deps.log).toHaveBeenCalledWith('Sync stuck: repairing the connection', expect.objectContaining({ token: 'ok', network: 'ok', pending: 2 }));
        // Not again before the (doubled) gap
        later(SOFT_GAP_MS);
        expect(await heal.check('tick')).toBe('waiting');
        expect(deps.restartNetwork).toHaveBeenCalledTimes(1);
        later(SOFT_GAP_MS);
        expect(await heal.check('tick')).toBe('repair');
        expect(deps.restartNetwork).toHaveBeenCalledTimes(2);
    });

    test('a change reaching the server is progress: no repair; sending again after a repair is reported once', async () => {
        await heal.check('resume');
        later(SOFT_AFTER_MS - 5000);
        state.ack = clock;
        state.pending = 1;
        expect(await heal.check('tick')).toBe('moving');
        later(SOFT_AFTER_MS - 5000);
        expect(await heal.check('tick')).toBe('waiting');
        expect(deps.restartNetwork).not.toHaveBeenCalled();
        later(5000);
        expect(await heal.check('tick')).toBe('repair');
        state.pending = 0;
        state.ack = clock;
        expect(await heal.check('tick')).toBe('idle');
        expect(state.stuck).toBe(false);
        expect(deps.log).toHaveBeenLastCalledWith('Sync resumed after a repair', expect.objectContaining({ repairs: 1, network: 'ok' }));
        expect(readHealStats(store).counts).toMatchObject({ repairs: 1, resumed: 1, 'token.ok': 1, 'network.ok': 1 });
    });

    test('still stuck after two repairs: restarts the app only when the person comes back and no bill is open', async () => {
        await heal.check('resume');
        later(SOFT_AFTER_MS);
        await heal.check('tick');
        later(2 * SOFT_GAP_MS);
        await heal.check('tick');
        expect(deps.restartNetwork).toHaveBeenCalledTimes(2);
        later(RELOAD_AFTER_MS);
        expect(await heal.check('tick')).toBe('restart-later');
        state.canRestart = false;
        expect(await heal.check('resume')).toBe('restart-later');
        expect(deps.restart).not.toHaveBeenCalled();
        state.canRestart = true;
        expect(await heal.check('visible')).toBe('restart');
        expect(deps.restart).toHaveBeenCalledTimes(1);
        expect(JSON.parse(store.getItem(HEAL_RELOAD_KEY))).toMatchObject({ pending: 2, cause: 'visible', sdkFailed: false });
        expect(readHealStats(store).counts.restarts).toBe(1);
    });

    test('the SDK failed inside (its queue refuses everything): the app restarts at once when no bill is open', async () => {
        deps.restartNetwork.mockResolvedValue('sdk-failed');
        await heal.check('resume');
        later(SOFT_AFTER_MS);
        state.canRestart = false;
        expect(await heal.check('tick')).toBe('repair');
        expect(await heal.check('tick')).toBe('restart-later');
        state.canRestart = true;
        expect(await heal.check('tick')).toBe('restart');
        expect(deps.restart).toHaveBeenCalledTimes(1);
    });

    test('an SDK failure seen as an unhandled rejection restarts the app, even with nothing waiting (its listeners are dead too)', async () => {
        state.pending = 0;
        heal.start();
        await flush();
        heal.noteError(new Error('Some other error'));
        await flush();
        expect(deps.restart).not.toHaveBeenCalled();
        heal.noteError(new Error('FIRESTORE (10.7.1) INTERNAL ASSERTION FAILED: AsyncQueue is already failed'));
        await flush();
        expect(deps.restart).toHaveBeenCalledTimes(1);
        expect(readHealStats(store).counts).toMatchObject({ sdkFailures: 1, restarts: 1 });
    });

    test('the app restarts by itself at most once in two hours (a phone online without real internet); Reconnect still can', async () => {
        const stuckTwice = async () => {
            await heal.check('resume');
            later(SOFT_AFTER_MS);
            await heal.check('tick');
            later(2 * SOFT_GAP_MS);
            await heal.check('tick');
            later(RELOAD_AFTER_MS);
        };
        await stuckTwice();
        expect(await heal.check('visible')).toBe('restart');
        // After the restart: a new session, the same phone
        heal = createSyncHeal(deps);
        await stuckTwice();
        expect(await heal.check('visible')).toBe('restart-later');
        expect(await heal.reconnect()).toBe('restart');
        expect(deps.restart).toHaveBeenCalledTimes(2);
        later(AUTO_RESTART_GAP_MS);
        heal = createSyncHeal(deps);
        await stuckTwice();
        expect(await heal.check('visible')).toBe('restart');
    });

    test('an automatic restart that can\'t be recorded (storage full) is not done: it would not be held back', async () => {
        const full = memoryStore();
        full.setItem = () => { throw Object.assign(new Error('full'), { name: 'QuotaExceededError' }); };
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
        heal = createSyncHeal({ ...deps, store: full });
        heal.start();
        await flush();
        heal.noteError(new Error('FIRESTORE (10.7.1) INTERNAL ASSERTION FAILED: AsyncQueue is already failed'));
        await flush();
        expect(deps.restart).not.toHaveBeenCalled();
        expect(await heal.reconnect()).toBe('restart');
        expect(deps.restart).toHaveBeenCalledTimes(1);
        warn.mockRestore();
    });

    test('never restarts without the phone\'s store (the waiting changes would be lost); repairs go on', async () => {
        deps.keepsChanges = () => false;
        heal = createSyncHeal(deps);
        await heal.check('resume');
        later(SOFT_AFTER_MS);
        await heal.check('tick');
        later(2 * SOFT_GAP_MS);
        await heal.check('tick');
        later(RELOAD_AFTER_MS);
        expect(await heal.check('visible')).toBe('restart-later');
        expect(await heal.reconnect()).toBe('repair');
        expect(deps.restart).not.toHaveBeenCalled();
    });

    test('the daily limit (D-071): no repair, no restart, never "can\'t reach server", until it resets', async () => {
        let quota = true;
        deps.quotaExhausted = () => quota;
        heal = createSyncHeal(deps);
        expect(await heal.check('resume')).toBe('quota');
        later(RELOAD_AFTER_MS * 2);
        expect(await heal.check('visible')).toBe('quota');
        expect(deps.restartNetwork).not.toHaveBeenCalled();
        expect(deps.restart).not.toHaveBeenCalled();
        expect(state.stuck).toBe(false);
        quota = false; // the reset (13:30 IST): the clock starts now
        expect(await heal.check('visible')).toBe('waiting');
        later(SOFT_AFTER_MS);
        expect(await heal.check('tick')).toBe('repair');
    });

    test('a failed token refresh is counted with its code and the network is still restarted', async () => {
        deps.refreshToken.mockRejectedValue(authError());
        await heal.check('resume');
        later(SOFT_AFTER_MS);
        await heal.check('tick');
        expect(deps.restartNetwork).toHaveBeenCalledTimes(1);
        expect(readHealStats(store).counts['token.auth/network-request-failed']).toBe(1);
    });

    test('Reconnect: a repair now; once repairs did not help, the restart, unless a bill is being entered', async () => {
        await heal.check('resume');
        expect(await heal.reconnect()).toBe('repair');
        expect(deps.restartNetwork).toHaveBeenCalledTimes(1);
        expect(await heal.reconnect()).toBe('repair');
        state.canRestart = false;
        expect(await heal.reconnect()).toBe('busy-bill');
        expect(deps.restart).not.toHaveBeenCalled();
        state.canRestart = true;
        expect(await heal.reconnect()).toBe('restart');
        expect(deps.restart).toHaveBeenCalledTimes(1);
    });

    test('coming back to the app (or the internet coming back) repairs at once when stuck, at most every 15 s', async () => {
        await heal.check('pending');
        later(SOFT_AFTER_MS);
        expect(await heal.check('tick')).toBe('repair');
        later(5000);
        expect(await heal.check('visible')).toBe('waiting');
        later(EVENT_REPAIR_GAP_MS);
        expect(await heal.check('visible')).toBe('repair');
        later(EVENT_REPAIR_GAP_MS);
        expect(await heal.check('online')).toBe('repair');
        expect(deps.restartNetwork).toHaveBeenCalledTimes(3);
    });

    test('changes starting to wait start the clock (the pill\'s count), so the first repair comes 30 s after the save', async () => {
        state.pending = 0;
        heal.start();
        await flush();
        state.pending = 1;
        heal.onPending(1);
        await flush();
        later(SOFT_AFTER_MS);
        jest.advanceTimersByTime(TICK_MS);
        await flush();
        expect(deps.restartNetwork).toHaveBeenCalledTimes(1);
        heal.onPending(0);
        expect(deps.restartNetwork).toHaveBeenCalledTimes(1);
    });

    test('events close together make one check; a tick keeps checking while changes wait', async () => {
        heal.start();
        await flush();
        const calls = deps.recheckOnline.mock.calls.length;
        heal.onEvent('resume');
        heal.onEvent('visible');
        heal.onEvent('online');
        await flush();
        expect(deps.recheckOnline.mock.calls.length - calls).toBe(1);
        later(EVENT_DEBOUNCE_MS);
        jest.advanceTimersByTime(EVENT_DEBOUNCE_MS);
        await flush();
        expect(deps.recheckOnline.mock.calls.length - calls).toBe(2);
        jest.advanceTimersByTime(TICK_MS);
        await flush();
        expect(deps.recheckOnline.mock.calls.length - calls).toBe(3);
    });

    test('after a restart it reports how it went (changes still waiting?), once', async () => {
        store.setItem(HEAL_RELOAD_KEY, JSON.stringify({ at: 1, pending: 3, stuckSec: 400, cause: 'resume', sdkFailed: true }));
        state.pending = 0;
        heal.start();
        expect(store.getItem(HEAL_RELOAD_KEY)).toBeNull();
        jest.advanceTimersByTime(60000);
        expect(deps.log).toHaveBeenCalledWith('Sync: the app was restarted to send waiting changes',
            expect.objectContaining({ pendingBefore: 3, pendingAfter: 0, stuckSec: 400, sdkFailed: true }));
    });
});

describe('firebase/core/network.js (D-134)', () => {
    test('an Auth error in a transaction becomes "unavailable" (the SDK asserts on unknown codes); Firestore and app errors pass', () => {
        const safe = safeTransactionError(authError());
        expect(safe).toBeInstanceOf(Error);
        expect(safe.name).toBe('Error');
        expect(safe).toMatchObject({ code: 'unavailable', sdkCode: 'auth/network-request-failed' });
        const fsErr = Object.assign(new Error('x'), { name: 'FirebaseError', code: 'aborted' });
        expect(safeTransactionError(fsErr)).toBe(fsErr);
        const appErr = Object.assign(new Error('This bill is already saved'), { code: 'already-saved' });
        expect(safeTransactionError(appErr)).toBe(appErr);
        expect(safeTransactionError(undefined)).toBeUndefined();
    });

    test('restartNetwork turns the network off and on; on again even when off failed; "sdk-failed" on an internal assertion', async () => {
        const calls = [];
        const db = { disableNetwork: jest.fn(async () => calls.push('off')), enableNetwork: jest.fn(async () => calls.push('on')) };
        expect(await restartNetwork(db)).toBe('ok');
        expect(calls).toEqual(['off', 'on']);
        db.disableNetwork.mockRejectedValueOnce(Object.assign(new Error('x'), { code: 'unavailable' }));
        expect(await restartNetwork(db)).toBe('ok');
        expect(db.enableNetwork).toHaveBeenCalledTimes(2);
        db.disableNetwork.mockImplementationOnce(() => { throw new Error(ASSERT); });
        expect(await restartNetwork(db)).toBe('sdk-failed');
        expect(await restartNetwork({})).toBe('unsupported');
        expect(isSdkFailure(new Error(ASSERT))).toBe(true);
    });
});

describe('the read meter keeps the SDK from asserting on a transaction (D-134)', () => {
    // Like Firestore 10.7.1's TransactionRunner: a rejection whose code it doesn't know asserts, and the
    // transaction never answers (the field's "INTERNAL ASSERTION FAILED: Unexpected state").
    const KNOWN = new Set(['aborted', 'unavailable', 'failed-precondition', 'already-exists', 'permission-denied']);
    class Firestore {
        runTransaction(fn) {
            return new Promise((resolve, reject) => {
                Promise.resolve(fn({})).then(resolve, (e) => {
                    if (e?.name === 'FirebaseError' && !KNOWN.has(e.code)) return; // asserts: never settles
                    reject(e);
                });
            });
        }
    }
    class Query {}
    class DocumentReference {}

    test('a transaction whose read hit an Auth error fails at once as "unavailable"', async () => {
        installFirestoreMeter({ Firestore, Query, DocumentReference });
        const before = getIoCounts().foreignTxErrors;
        const db = new Firestore();
        await expect(db.runTransaction(async () => { throw authError(); })).rejects.toMatchObject({ code: 'unavailable', sdkCode: 'auth/network-request-failed' });
        expect(getIoCounts().foreignTxErrors - before).toBe(1);
        const appErr = Object.assign(new Error('voided'), { code: 'voided' });
        await expect(db.runTransaction(async () => { throw appErr; })).rejects.toBe(appErr);
        await expect(db.runTransaction(async () => 7)).resolves.toBe(7);
    });
});

describe('sync pill: stuck and a missed "online" event (D-134)', () => {
    let online;
    let status;
    const pill = () => document.getElementById('syncStatus');
    beforeEach(() => {
        jest.useFakeTimers();
        document.body.innerHTML = '';
        online = true;
        jest.spyOn(window.navigator, 'onLine', 'get').mockImplementation(() => online);
        status = createSyncStatus({ win: window, doc: document, pendingWrites: () => () => Promise.resolve() });
        status.start();
    });
    afterEach(() => {
        status.stop();
        jest.restoreAllMocks();
        jest.useRealTimers();
    });

    test('"N not sent · Can\'t reach server" while stuck online; back to "N not sent" when it moves', () => {
        expect(syncStatusText({ online: true, pending: 2, stuck: true })).toBe("2 not sent · Can't reach server");
        expect(syncStatusText({ online: false, pending: 2, stuck: true })).toBe('2 not sent · Offline');
        status.trackWrite('dev_retailSales/b1', new Promise(() => {}));
        jest.advanceTimersByTime(2000);
        expect(pill().textContent).toBe('1 not sent');
        status.setStuck(true);
        expect(pill().textContent).toBe("1 not sent · Can't reach server");
        status.setStuck(false);
        expect(pill().textContent).toBe('1 not sent');
    });

    test('the "online" event was missed (app in the background): a recheck puts the pill right', () => {
        online = false;
        window.dispatchEvent(new Event('offline'));
        status.trackWrite('dev_retailSales/b1', new Promise(() => {}));
        expect(pill().textContent).toBe('1 not sent · Offline');
        online = true; // no 'online' event
        expect(status.recheckOnline()).toBe(true);
        jest.advanceTimersByTime(2000);
        expect(pill().textContent).toBe('1 not sent');
        expect(status.isOnline()).toBe(true);
    });
});
