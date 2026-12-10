/**
 * @fileoverview The profile read at start-up (D-097): the server's copy when it comes quickly, else the
 * phone's copy when that lets the person in, with the server's copy still checked.
 */
import { readStartProfile, startProfileChanged, usableCachedProfile } from '../utils/start-profile.js';

const doc = (data, fromCache = false) => ({ exists: !!data, data: data || undefined, fromCache });
const never = () => new Promise(() => {});

describe('start-up profile read (D-097)', () => {
    test('the server answers in time: its copy, nothing to check later', async () => {
        const read = jest.fn(() => Promise.resolve(doc({ status: 'approved', role: 'owner' })));
        const r = await readStartProfile({ read }, { waitMs: 50 });
        expect(r.doc.data.role).toBe('owner');
        expect(r.later).toBeNull();
        expect(read).toHaveBeenCalledTimes(1);
    });

    test('a slow server: the phone\'s copy, the server\'s answer still to come', async () => {
        let answer;
        const server = new Promise(resolve => { answer = resolve; });
        const read = jest.fn(opts => (opts?.source === 'cache' ? Promise.resolve(doc({ status: 'approved', role: 'staff' }, true)) : server));
        const r = await readStartProfile({ read }, { waitMs: 10 });
        expect(r.doc.fromCache).toBe(true);
        answer(doc({ status: 'approved', role: 'staff' }));
        await expect(r.later).resolves.toMatchObject({ exists: true });
    });

    test('a slow server and no usable copy on the phone: waits for the server as before', async () => {
        for (const cached of [doc(null, true), doc({ status: 'pending' }, true), doc({ status: 'disabled' }, true)]) {
            let answer;
            const server = new Promise(resolve => { answer = resolve; });
            const read = (opts) => (opts?.source === 'cache' ? Promise.resolve(cached) : server);
            const pending = readStartProfile({ read }, { waitMs: 10 });
            setTimeout(() => answer(doc({ status: 'approved' })), 30);
            const r = await pending;
            expect(r.doc.fromCache).toBe(false);
            expect(r.later).toBeNull();
        }
        const read = (opts) => (opts?.source === 'cache' ? Promise.reject(new Error('not cached')) : never());
        await expect(Promise.race([readStartProfile({ read }, { waitMs: 10 }), new Promise(r => setTimeout(() => r('waiting'), 50))])).resolves.toBe('waiting');
    });

    test('a refusal before the wait is over still fails the start as before', async () => {
        const read = () => Promise.reject(Object.assign(new Error('denied'), { code: 'permission-denied' }));
        await expect(readStartProfile({ read }, { waitMs: 50 })).rejects.toThrow('denied');
    });

    test('a refusal after the phone\'s copy was used is no unhandled rejection', async () => {
        const onUnhandled = jest.fn();
        process.on('unhandledRejection', onUnhandled);
        let refuse;
        const server = new Promise((_, reject) => { refuse = reject; });
        const read = (opts) => (opts?.source === 'cache' ? Promise.resolve(doc({ status: 'approved' }, true)) : server);
        const r = await readStartProfile({ read }, { waitMs: 10 });
        refuse(new Error('offline'));
        await r.later.catch(() => {});
        await new Promise(resolve => setTimeout(resolve, 10));
        process.off('unhandledRejection', onUnhandled);
        expect(onUnhandled).not.toHaveBeenCalled();
    });

    test('usableCachedProfile: only a copy that lets the person in', () => {
        expect(usableCachedProfile(doc({ status: 'approved' }))).toBe(true);
        expect(usableCachedProfile(doc({}))).toBe(true);
        expect(usableCachedProfile(doc(null))).toBe(false);
        expect(usableCachedProfile(doc({ status: 'pending' }))).toBe(false);
        expect(usableCachedProfile(doc({ status: 'rejected' }))).toBe(false);
        expect(usableCachedProfile(null)).toBe(false);
    });

    test('startProfileChanged: status, role and areas count; other fields do not', () => {
        const seen = { status: 'approved', role: 'staff', name: 'A' };
        expect(startProfileChanged(seen, doc({ ...seen, name: 'B', lang: 'hi' }))).toBe(false);
        expect(startProfileChanged(seen, doc({ status: 'approved', name: 'A' }))).toBe(false);
        expect(startProfileChanged(seen, doc({ ...seen, status: 'disabled' }))).toBe(true);
        expect(startProfileChanged(seen, doc({ ...seen, role: 'manager' }))).toBe(true);
        expect(startProfileChanged(seen, doc({ ...seen, aadhat: false }))).toBe(true);
        expect(startProfileChanged(seen, doc({ ...seen, rentRole: null }))).toBe(true);
        expect(startProfileChanged(seen, doc(null))).toBe(true);
    });
});
