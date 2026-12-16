/**
 * @fileoverview UPDATE-GATE: the shop's minimum app version (settings/app.minAppVersion for the APK's version,
 * minClientVersion for the data version). An older app shows only "Please update Bahi to continue" with Get the
 * update, and saves nothing.
 */
import fs from 'fs';
import path from 'path';
import { updateRequired } from '../utils/release-info.js';
import { FirebaseService } from '../firebase/firestore-service.js';
import { CLIENT_VERSION } from '../firebase/db.js';
import { AuthManager } from '../auth/authentication.js';
import { Helpers } from '../utils/helpers.js';
import { AppState } from '../utils/state.js';
import { createFakeFirestore } from './__mocks__/fake-firestore.js';

describe('updateRequired', () => {
    test('below minAppVersion (the APK\'s release version) → update; equal or newer, or no minimum → not', () => {
        const base = { clientVersion: CLIENT_VERSION };
        expect(updateRequired({ ...base, installed: '1.0.0-rc28', minAppVersion: '1.0.0-rc30' })).toBe(true);
        expect(updateRequired({ ...base, installed: '1.0.0-rc30', minAppVersion: '1.0.0-rc30' })).toBe(false);
        expect(updateRequired({ ...base, installed: '1.0.0-rc31', minAppVersion: 'v1.0.0-rc30' })).toBe(false);
        expect(updateRequired({ ...base, installed: '1.0.0', minAppVersion: '1.0.0-rc30' })).toBe(false);
        expect(updateRequired({ ...base, installed: '1.0.0-rc28' })).toBe(false);
        expect(updateRequired({ ...base, installed: '1.0.0-rc28', minAppVersion: 'soon' })).toBe(false);
    });

    test('the web app and a dev APK (no release version) are checked by minClientVersion only', () => {
        expect(updateRequired({ clientVersion: CLIENT_VERSION, installed: null, minAppVersion: '9.0.0' })).toBe(false);
        expect(updateRequired({ clientVersion: CLIENT_VERSION, installed: '1.0.0-dev.20261215.1', minAppVersion: '9.0.0' })).toBe(false);
        expect(updateRequired({ clientVersion: 5, minClientVersion: 6 })).toBe(true);
        expect(updateRequired({ clientVersion: 6, minClientVersion: 6 })).toBe(false);
        expect(updateRequired({ clientVersion: 6, minClientVersion: '' })).toBe(false);
    });
});

describe('isClientVersionSupported reads both minimums', () => {
    let fake;
    beforeEach(() => {
        fake = createFakeFirestore();
        global.firebase = fake.firebase;
        FirebaseService.cleanup();
        AppState.currentUser = { uid: 'u1' };
    });
    afterEach(() => FirebaseService.cleanup());

    test('minAppVersion against the installed APK; refresh reads a raised minimum (resume)', async () => {
        fake.seed('settings', [{ id: 'app', minAppVersion: '1.0.0-rc30' }]);
        await expect(FirebaseService.isClientVersionSupported({ installed: '1.0.0-rc29' })).resolves.toBe(false);
        await expect(FirebaseService.isClientVersionSupported({ installed: '1.0.0-rc31' })).resolves.toBe(true);
        await expect(FirebaseService.isClientVersionSupported()).resolves.toBe(true);
        await fake.db.collection('settings').doc('app').set({ minAppVersion: '1.0.0-rc32' }, { merge: true });
        await expect(FirebaseService.isClientVersionSupported({ installed: '1.0.0-rc31' })).resolves.toBe(true);
        await expect(FirebaseService.isClientVersionSupported({ installed: '1.0.0-rc31', refresh: true })).resolves.toBe(false);
    });
});

describe('the update screen', () => {
    const AUTH = fs.readFileSync(path.join(__dirname, '..', '..', 'templates', 'auth.html'), 'utf8');

    test('only the update card shows, with Get the update; every save is refused from then on', async () => {
        document.body.innerHTML = AUTH;
        document.getElementById('authScreen').style.display = 'none';
        expect(AuthManager.showUpdateRequired()).toBe(true);
        expect(document.getElementById('authScreen').style.display).toBe('flex');
        expect(document.getElementById('updateCard').hidden).toBe(false);
        expect(document.getElementById('loginForm').hidden).toBe(true);
        expect(document.getElementById('updateGetBtn').dataset.onclick).toBe('updates.openDownloadPage()');
        const save = jest.fn(async () => 'saved');
        await expect(Helpers.runExclusive('gate-test', null, save)).resolves.toBe('saved');
        Helpers.blockWrites();
        await expect(Helpers.runExclusive('gate-test', null, save)).resolves.toBeUndefined();
        expect(save).toHaveBeenCalledTimes(1);
    });
});
