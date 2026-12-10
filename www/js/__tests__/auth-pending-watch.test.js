/**
 * @fileoverview The waiting card (U-24, D-093): one short line; the app opens by itself once
 * the owner approves (a listener on the person's own profile), a rejection shows its reason,
 * the listener stops when the card is left, and Sign out during a check never opens the app.
 */
const fs = require('fs');
const path = require('path');
import { AuthManager } from '../auth/authentication.js';
import { UIManager } from '../ui/ui-manager.js';
import { AppState } from '../utils/state.js';
import { resetLangForTests } from '../i18n/index.js';
import { createFakeFirestore } from './__mocks__/fake-firestore.js';

const AUTH_HTML = fs.readFileSync(path.join(__dirname, '..', '..', 'templates', 'auth.html'), 'utf8');
const $ = (id) => document.getElementById(id);
const user = { uid: 'p1', email: 'asha@shop.in', displayName: 'Asha' };

let fake;
let auth;

beforeEach(() => {
    fake = createFakeFirestore();
    fake.seed('users', [{ id: 'p1', name: 'Asha', email: 'asha@shop.in', role: 'staff', status: 'pending' }]);
    auth = { currentUser: user, signOut: jest.fn(async () => { auth.currentUser = null; }) };
    window.firebase = { ...fake.firebase, auth: () => auth };
    global.firebase = window.firebase;
    document.body.innerHTML = `<div id="toast"></div>${AUTH_HTML}`;
    $('authScreen').style.display = 'flex';
    jest.spyOn(UIManager, 'showToast').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    window.initializeApp = jest.fn(async () => {});
    AppState.currentUser = null;
    AuthManager.lastPendingCheck = 0;
});

afterEach(() => {
    AuthManager.hidePending();
    jest.restoreAllMocks();
    resetLangForTests();
    delete window.firebase;
    delete global.firebase;
    delete window.initializeApp;
});

const approve = async (status = 'approved') => {
    fake.raw('users').set('p1', { ...fake.raw('users').get('p1'), status });
    await fake.settle();
    await fake.settle();
};

test('the card has one short line and a small Check again', () => {
    AuthManager.showPending(user, 'Asha');
    const card = $('pendingCard');
    expect(card.querySelectorAll('p[data-i18n]')).toHaveLength(1);
    expect(card.textContent).toContain('Ask the owner to let you in.');
    expect(card.textContent).not.toContain('Settings');
    expect($('pendingCheckBtn').classList.contains('btn-primary')).toBe(false);
});

test('the app opens by itself once the owner approves, and the listener stops', async () => {
    AuthManager.showPending(user, 'Asha');
    await fake.settle();
    expect(fake.listenerCount()).toBe(1);
    expect(window.initializeApp).not.toHaveBeenCalled();

    await approve();
    expect(window.initializeApp).toHaveBeenCalledTimes(1);
    expect(AppState.currentUser).toBe(user);
    expect($('pendingCard').hidden).toBe(true);
    expect(fake.listenerCount()).toBe(0);
});

test('a rejection while waiting signs out with the reason, as Check again does', async () => {
    AuthManager.showPending(user, 'Asha');
    await fake.settle();
    await approve('rejected');
    expect(auth.signOut).toHaveBeenCalled();
    expect(window.initializeApp).not.toHaveBeenCalled();
    expect($('pendingCard').hidden).toBe(true);
    expect($('loginMessage').textContent).toMatch(/not approved/);
    expect(fake.listenerCount()).toBe(0);
});

test('Sign out stops the listener and the foreground / online checks', async () => {
    AuthManager.showPending(user, 'Asha');
    await fake.settle();
    const removeWin = jest.spyOn(window, 'removeEventListener');
    const removeDoc = jest.spyOn(document, 'removeEventListener');
    await AuthManager.leavePending();
    expect(fake.listenerCount()).toBe(0);
    expect(removeWin).toHaveBeenCalledWith('online', expect.any(Function));
    expect(removeDoc).toHaveBeenCalledWith('visibilitychange', expect.any(Function));

    const check = jest.spyOn(AuthManager, 'checkPending');
    window.dispatchEvent(new Event('online'));
    await approve();
    expect(check).not.toHaveBeenCalled();
    expect(window.initializeApp).not.toHaveBeenCalled();
});

test('Sign out while a check is reading the profile does not open the app', async () => {
    AuthManager.showPending(user, 'Asha');
    await fake.settle();
    fake.raw('users').set('p1', { ...fake.raw('users').get('p1'), status: 'approved' });
    const running = AuthManager.checkPending();
    await AuthManager.leavePending();
    expect(await running).toBe('signed-out');
    expect(window.initializeApp).not.toHaveBeenCalled();
    expect($('pendingCard').hidden).toBe(true);
});

test('back online re-checks quietly (once per 15 s) and opens the app if approved meanwhile', async () => {
    AuthManager.showPending(user, 'Asha');
    await fake.settle();
    AuthManager.stopProfileWatch();
    window.dispatchEvent(new Event('online'));
    await fake.settle();
    expect($('pendingMessage').textContent).toBe('');
    expect(fake.listenerCount()).toBe(1);
    AuthManager.stopProfileWatch();

    fake.raw('users').set('p1', { ...fake.raw('users').get('p1'), status: 'approved' });
    window.dispatchEvent(new Event('online'));
    await fake.settle();
    expect(window.initializeApp).not.toHaveBeenCalled();

    AuthManager.lastPendingCheck = 0;
    document.dispatchEvent(new Event('visibilitychange'));
    await fake.settle();
    await fake.settle();
    expect(window.initializeApp).toHaveBeenCalledTimes(1);
});

test('an approval that lands while a check is running is checked again after it', async () => {
    AuthManager.showPending(user, 'Asha');
    await fake.settle();
    const real = AuthManager.completeSignIn.bind(AuthManager);
    let finishFirst;
    jest.spyOn(AuthManager, 'completeSignIn')
        .mockImplementationOnce(() => new Promise(resolve => { finishFirst = resolve; }))
        .mockImplementation(real);
    const first = AuthManager.checkPending();
    await approve();
    expect(window.initializeApp).not.toHaveBeenCalled();
    finishFirst('pending');
    await first;
    await fake.settle();
    await fake.settle();
    expect(window.initializeApp).toHaveBeenCalledTimes(1);
});

test('Check again while still pending says Not yet', async () => {
    AuthManager.showPending(user, 'Asha');
    await fake.settle();
    await AuthManager.checkPending();
    expect($('pendingMessage').textContent).toBe('Not yet. Ask the owner to let you in.');
    expect($('pendingCard').hidden).toBe(false);
});
