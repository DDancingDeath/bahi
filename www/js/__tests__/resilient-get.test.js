/**
 * One-off reads past the free daily read limit (firebase/core/resilient-get.js): a get() refused
 * with resource-exhausted is read again by a one-shot listener; other errors are thrown as before.
 * The emulator side (same rules, permission errors) is in rules-tests/test.js.
 */
import { getResilient, snapshotOnce } from '../firebase/core/resilient-get.js';
import { getWithRetry } from '../firebase/core/reads.js';
import { createProfileIfMissing } from '../firebase/repos/users.js';

const quota = () => Object.assign(new Error('Quota exceeded.'), { code: 'resource-exhausted' });
const denied = () => Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' });
const snap = (fromCache, data = { name: 'A' }) => ({ exists: true, data: () => data, metadata: { fromCache } });

/** A ref whose get() fails with `getError` and whose listener sends `events` (snapshots or an error). */
function fakeRef({ getError = quota(), events = [snap(false)], sync = false } = {}) {
    const ref = {
        get: jest.fn(() => Promise.reject(getError)),
        unsubscribed: 0,
        onSnapshot: jest.fn((options, next, error) => {
            ref.options = options;
            const send = () => events.forEach(e => (e instanceof Error ? error(e) : next(e)));
            if (sync) send(); else setTimeout(send, 0);
            return () => { ref.unsubscribed++; };
        })
    };
    return ref;
}

beforeEach(() => jest.spyOn(console, 'warn').mockImplementation(() => {}));
afterEach(() => jest.restoreAllMocks());

describe('getResilient', () => {
    test('a read refused by the daily limit is answered by the first server snapshot', async () => {
        const server = snap(false, { status: 'active' });
        const ref = fakeRef({ events: [snap(true, {}), server] });
        await expect(getResilient(ref)).resolves.toBe(server);
        expect(ref.options).toEqual({ includeMetadataChanges: true });
        expect(ref.unsubscribed).toBe(1);
    });

    test('an answer delivered while subscribing still unsubscribes', async () => {
        const ref = fakeRef({ sync: true });
        await expect(getResilient(ref, { source: 'server' })).resolves.toEqual(expect.objectContaining({ exists: true }));
        expect(ref.get).toHaveBeenCalledWith({ source: 'server' });
        expect(ref.unsubscribed).toBe(1);
    });

    test('a permission error is thrown as before, without a listener', async () => {
        const ref = fakeRef({ getError: denied() });
        await expect(getResilient(ref)).rejects.toMatchObject({ code: 'permission-denied' });
        expect(ref.onSnapshot).not.toHaveBeenCalled();
    });

    test("the listener's permission error is surfaced", async () => {
        const ref = fakeRef({ events: [denied()] });
        await expect(getResilient(ref)).rejects.toMatchObject({ code: 'permission-denied' });
        expect(ref.unsubscribed).toBe(1);
    });

    test('a cache-only read never falls back', async () => {
        const ref = fakeRef();
        await expect(getResilient(ref, { source: 'cache' })).rejects.toMatchObject({ code: 'resource-exhausted' });
        expect(ref.onSnapshot).not.toHaveBeenCalled();
    });

    test('no server answer in time: the limit error, and the listener is stopped', async () => {
        const ref = fakeRef({ events: [snap(true)] });
        await expect(snapshotOnce(ref, quota(), 20)).rejects.toMatchObject({ code: 'resource-exhausted' });
        expect(ref.unsubscribed).toBe(1);
    });

    test('getWithRetry reads through the listener too', async () => {
        const server = snap(false);
        await expect(getWithRetry(fakeRef({ events: [server] }), 'Test', { attempts: 1 })).resolves.toBe(server);
    });
});

describe('createProfileIfMissing past the daily limit', () => {
    const setUp = (txError, existing, { commitError = null } = {}) => {
        const ref = fakeRef({ events: [{ exists: existing, data: () => undefined, metadata: { fromCache: false } }] });
        ref.set = jest.fn(() => Promise.resolve());
        const tx = {
            get: () => (txError ? Promise.reject(txError) : Promise.resolve({ exists: false })),
            set: () => {}
        };
        const runTransaction = jest.fn(async (fn) => {
            const result = await fn(tx);
            if (commitError) throw commitError;
            return result;
        });
        const db = { runTransaction, collection: () => ({ doc: () => ref }) };
        const fsFn = () => db;
        fsFn.FieldValue = { serverTimestamp: () => 'now' };
        global.firebase = { firestore: fsFn };
        return ref;
    };
    let before;
    beforeEach(() => { before = global.firebase; });
    afterEach(() => { global.firebase = before; });
    const profile = { name: 'N', email: 'n@x.com', role: 'staff', status: 'pending' };

    test('no profile on the server: it is created', async () => {
        const ref = setUp(quota(), false);
        await expect(createProfileIfMissing('u1', profile)).resolves.toBe(true);
        expect(ref.set).toHaveBeenCalledWith({ ...profile, createdAt: 'now' });
    });

    test('a profile on the server is never overwritten', async () => {
        const ref = setUp(quota(), true);
        await expect(createProfileIfMissing('u1', profile)).resolves.toBe(false);
        expect(ref.set).not.toHaveBeenCalled();
    });

    test('other transaction errors are thrown', async () => {
        const ref = setUp(denied(), false);
        await expect(createProfileIfMissing('u1', profile)).rejects.toMatchObject({ code: 'permission-denied' });
        expect(ref.onSnapshot).not.toHaveBeenCalled();
    });

    test('a commit refused by the write limit is thrown, not written again', async () => {
        const ref = setUp(null, false, { commitError: quota() });
        await expect(createProfileIfMissing('u1', profile)).rejects.toMatchObject({ code: 'resource-exhausted' });
        expect(ref.set).not.toHaveBeenCalled();
    });
});
