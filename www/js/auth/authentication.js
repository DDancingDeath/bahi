// -------------------- AUTHENTICATION MODULE --------------------

import { AppState } from '../utils/state.js';
import { UIManager } from '../ui/ui-manager.js';
import { Helpers } from '../utils/helpers.js';
import { t, tn } from '../i18n/index.js';
import { APP_IDENTITY } from '../config/app-identity.js';
import { canOpenPage, hiddenPermissionClasses } from '../utils/role-access.js';
import { pageOf } from '../utils/page-registry.js';
import { aadhatBlocks, myRentRole } from '../ui/person-areas.js';
import { shopRoleOf, rentRoleOf } from '../utils/settings-sections.js';
import { userProfile, createProfileIfMissing, workerEmailDomain } from '../firebase/repos/users.js';
import { loginEmailFor } from '../utils/worker-accounts.js';
import { afterLoginFailure, isStaleBackoff, loginWaitMs, waitParts } from '../utils/login-backoff.js';
import { safeSetItem } from '../utils/storage-full.js';
import { SyncStatus } from '../ui/sync-status.js';
import { NavBarManager } from '../ui/nav-bar.js';
import { AuditService } from '../services/audit.js';
import { PushNotify } from '../modules/push-notify.js';

const BACKOFF_KEY = 'happaLoginBackoff';
/** How long Wait and sync waits for the server before saying it is still not sent (U-03). */
const LOGOUT_SYNC_WAIT_MS = 60000;
/** D-093: the waiting card checks again on return to the app / back online at most this often. */
const PENDING_WAKE_GAP_MS = 15000;

const clearBackoff = () => {
    try { localStorage.removeItem(BACKOFF_KEY); } catch (_) { /* nothing stored */ }
};

/** The stored backoff; one the phone clock has moved back past is cleared, not obeyed. */
const readBackoff = () => {
    let state = null;
    try {
        state = JSON.parse(localStorage.getItem(BACKOFF_KEY) || 'null');
    } catch (_) {
        return null;
    }
    if (state && isStaleBackoff(state, Date.now())) {
        clearBackoff();
        return null;
    }
    return state;
};

/** "Try again in N s / N min" for a sign-in wait (#105). */
function loginWaitText(ms) {
    const p = waitParts(ms);
    return 'minutes' in p ? t('msg.auth.wait_minutes', p) : t('msg.auth.wait_seconds', p);
}

const FORM_IDS = { login: 'loginForm', register: 'registerForm', reset: 'resetForm', googleLink: 'googleLinkForm' };
const NOTICE_TONE = { error: 'neg', success: 'pos', info: 'info' };

/**
 * Whether "Continue with Google" is offered here (docs/google-sign-in.md): 'native' in the
 * Android app when switched on and the APK has the plugin with its Firebase config, 'web' in a
 * browser when switched on, else null. Both are on in happa.config.json (owner request, Dec 2026). Local
 * E2E against the emulators may switch the web one on with
 * ?emulator=1&google=1 (localhost only) when the switch is off.
 * @returns {'native'|'web'|null}
 */
export function googleSignInMode(win = window, identity = APP_IDENTITY) {
    const flags = identity.googleSignIn || {};
    const cap = win.Capacitor;
    if (cap?.isNativePlatform?.()) {
        return flags.android === true && cap.isPluginAvailable?.('FirebaseAuthentication') ? 'native' : null;
    }
    if (flags.web === true) return 'web';
    const loc = win.location;
    const q = new URLSearchParams(loc?.search || '');
    const local = ['localhost', '127.0.0.1'].includes(loc?.hostname) && /^https?:$/.test(loc?.protocol || '');
    return local && q.get('emulator') === '1' && q.get('google') === '1' ? 'web' : null;
}

/** Set just before the web fallback's full-page redirect to Google (per tab). */
export const GOOGLE_REDIRECT_KEY = 'happa.googleRedirect';
const GOOGLE_REDIRECT_MAX_MS = 15 * 60 * 1000;

export function markGoogleRedirect(now = Date.now()) {
    try { sessionStorage.setItem(GOOGLE_REDIRECT_KEY, String(now)); } catch (_) { /* the redirect result then waits for a sign-in */ }
}

export function clearGoogleRedirect() {
    try { sessionStorage.removeItem(GOOGLE_REDIRECT_KEY); } catch (_) { /* nothing stored */ }
}

export function googleRedirectPending(now = Date.now()) {
    let at = NaN;
    try { at = Number(sessionStorage.getItem(GOOGLE_REDIRECT_KEY)); } catch (_) { return false; }
    if (!(at > 0) || now - at > GOOGLE_REDIRECT_MAX_MS || now < at) {
        clearGoogleRedirect();
        return false;
    }
    return true;
}

const NETWORK = 'msg.auth.err_network';
const NOT_ALLOWED = 'msg.auth.err_operation_not_allowed';
const CONFIG_ERROR = 'msg.auth.err_configuration';

/** Firebase Auth error code -> catalogue key, per flow (login / register / reset). */
const AUTH_ERROR_KEYS = {
    login: {
        'auth/user-not-found': 'msg.auth.err_user_not_found',
        'auth/wrong-password': 'msg.auth.err_wrong_password',
        // Returned instead of the two above while email enumeration protection is on
        'auth/invalid-credential': 'msg.auth.err_invalid_credential',
        'auth/invalid-login-credentials': 'msg.auth.err_invalid_credential',
        'auth/invalid-email': 'msg.auth.err_invalid_email',
        'auth/too-many-requests': 'msg.auth.err_too_many_requests',
        'auth/network-request-failed': NETWORK,
        'auth/user-disabled': 'msg.auth.err_user_disabled',
        'auth/operation-not-allowed': NOT_ALLOWED
    },
    register: {
        'auth/email-already-in-use': 'msg.auth.err_email_in_use',
        'auth/invalid-email': 'msg.auth.err_invalid_email',
        'auth/weak-password': 'msg.auth.err_weak_password',
        'auth/too-many-requests': 'msg.auth.err_too_many_requests',
        'auth/network-request-failed': NETWORK,
        'auth/operation-not-allowed': NOT_ALLOWED
    },
    reset: {
        'auth/invalid-email': 'msg.auth.err_invalid_email_format',
        'auth/user-not-found': 'msg.auth.err_reset_user_not_found',
        'auth/user-disabled': 'msg.auth.err_user_disabled',
        'auth/network-request-failed': NETWORK,
        'auth/too-many-requests': 'msg.auth.err_too_many_resets',
        'auth/operation-not-allowed': NOT_ALLOWED,
        'auth/missing-android-pkg-name': CONFIG_ERROR,
        'auth/missing-continue-uri': CONFIG_ERROR,
        'auth/missing-ios-bundle-id': CONFIG_ERROR,
        'auth/invalid-continue-uri': CONFIG_ERROR,
        'auth/unauthorized-continue-uri': CONFIG_ERROR
    }
};

/**
 * Readable text for a failed sign-in / registration / reset, in the app language.
 * Unknown errors fall back to a generic message that names the code.
 * @param {{code?: string}|null|undefined} error
 * @param {'login'|'register'|'reset'} flow
 * @returns {string}
 */
function authErrorMessage(error, flow) {
    const code = error?.code;
    const key = code && AUTH_ERROR_KEYS[flow]?.[code];
    return key ? t(key) : t('msg.auth.err_unknown', { code: code || 'unknown' });
}

const AuthManager = {
    authFlowInProgress: false,
    busy: { login: false, register: false, reset: false, googleLink: false },

    /**
     * Writes `text` into the card's inline message area (above its button).
     * textContent only, so nothing in the text is ever parsed as HTML.
     * Falls back to a toast if the area isn't on the page.
     * @param {'login'|'register'} form
     * @param {string} text
     * @param {'error'|'success'|'info'} [kind]
     */
    showMessage(form, text, kind = 'error') {
        const el = document.getElementById(`${form}Message`);
        if (!el) {
            UIManager.showToast(text, 4000);
            return;
        }
        el.classList.remove('error', 'success', 'info', 'neg', 'pos');
        el.classList.add(kind, NOTICE_TONE[kind] || 'neg');
        el.textContent = text;
    },

    clearMessage(form) {
        const el = document.getElementById(`${form}Message`);
        if (el) el.textContent = '';
    },

    /**
     * The browser's own (English) bubbles are off (novalidate, U-57): empty or wrong fields are
     * marked for screen readers and the first one gets focus; the message says what to do.
     * @param {Array<?HTMLInputElement>} inputs
     * @param {boolean} [all] mark every given input, not only the empty ones
     */
    markEmpty(inputs, all = false) {
        const bad = inputs.filter(el => el && (all || !el.value.trim()));
        bad.forEach(el => {
            el.setAttribute('aria-invalid', 'true');
            el.addEventListener('input', () => el.removeAttribute('aria-invalid'), { once: true });
        });
        bad[0]?.focus();
    },

    /**
     * Show-password eye (#105): switches the field between hidden and plain text.
     * @param {string} inputId
     * @param {HTMLElement} [btn] - the eye button (its pressed state and label follow)
     * @returns {boolean} true when the password is now shown
     */
    togglePassword(inputId, btn) {
        const input = document.getElementById(inputId);
        if (!input) return false;
        const show = input.type === 'password';
        this.setPasswordShown(input, btn || document.querySelector(`[data-password-toggle="${inputId}"]`), show);
        input.focus();
        return show;
    },

    setPasswordShown(input, btn, show) {
        input.type = show ? 'text' : 'password';
        // A toggle button: the label stays "Show password", the pressed state says whether it is shown
        if (btn) btn.setAttribute('aria-pressed', String(show));
    },

    /** Every password field back to hidden (switching cards, after signing in). */
    hidePasswords() {
        document.querySelectorAll('[data-password-toggle]').forEach(btn => {
            const input = document.getElementById(btn.dataset.passwordToggle);
            if (input) this.setPasswordShown(input, btn, false);
        });
    },

    /** Loading state on the card's submit button; disabled so a double tap can't submit twice. */
    setBusy(form, busy, labelKey) {
        if (form in this.busy) this.busy[form] = busy;
        const btn = document.querySelector(`#${FORM_IDS[form] || 'loginForm'} button[type="submit"]`);
        if (!btn) return;
        if (busy) {
            if (btn.dataset.idleLabel === undefined) btn.dataset.idleLabel = btn.textContent;
            if (labelKey) btn.textContent = t(labelKey);
            btn.disabled = true;
            btn.setAttribute('aria-busy', 'true');
        } else {
            if (btn.dataset.idleLabel !== undefined) btn.textContent = btn.dataset.idleLabel;
            delete btn.dataset.idleLabel;
            btn.disabled = false;
            btn.removeAttribute('aria-busy');
        }
    },

    // Creates the pending Firestore profile for an auth user that doesn't have one yet.
    // Runs in a transaction (which always reads from the server, never the offline cache)
    // so an existing - possibly already approved - profile is never overwritten.
    // Returns true if a profile was created, false if one already existed.
    async createPendingProfile(user, name, email) {
        return createProfileIfMissing(user.uid, {
            name: String(name || email.split('@')[0]).slice(0, 80),
            email: email,
            role: 'staff', // Default role for new registrations - can be changed by admin
            status: 'pending'
        });
    },

    // An auth account can exist without a Firestore profile if an earlier registration was
    // interrupted. Sign in with the supplied password and finish creating the profile.
    // This is a password try too, so it shares the Login card's backoff (#105).
    async recoverExistingRegistration(name, email, password) {
        const wait = loginWaitMs(readBackoff(), Date.now());
        if (wait > 0) return loginWaitText(wait);
        let credential;
        try {
            credential = await firebase.auth().signInWithEmailAndPassword(email, password);
        } catch (e) {
            const backoff = afterLoginFailure(readBackoff(), Date.now(), e?.code);
            safeSetItem(BACKOFF_KEY, JSON.stringify(backoff));
            const after = loginWaitMs(backoff, Date.now());
            return after > 0
                ? `${t('msg.auth.already_registered_forgot')} ${loginWaitText(after)}`
                : t('msg.auth.already_registered_forgot');
        }
        clearBackoff();
        try {
            const created = await this.createPendingProfile(credential.user, name, email);
            return created ? null : t('msg.auth.already_registered_login');
        } finally {
            await firebase.auth().signOut();
        }
    },

    // Show/Hide authentication tabs
    showAuthTab(tab) {
        const tabs = document.querySelectorAll('[data-auth-tab]');
        const loginForm = document.getElementById('loginForm');
        const registerForm = document.getElementById('registerForm');
        
        if (!loginForm || !registerForm) {
            console.error('Forms not found!');
            return false;
        }
        
        if (tabs.length < 2) {
            console.error('Not enough tabs found!');
            return false;
        }
        
        // Remove active from all tabs and hide all forms
        tabs.forEach((t) => {
            t.classList.remove('on');
            t.setAttribute('aria-selected', 'false');
        });
        loginForm.classList.add('hidden');
        registerForm.classList.add('hidden');
        this.clearMessage('login');
        this.clearMessage('register');
        this.hidePasswords();
        
        // Show selected tab
        if (tab === 'login') {
            tabs[0].classList.add('on');
            tabs[0].setAttribute('aria-selected', 'true');
            loginForm.classList.remove('hidden');
        } else if (tab === 'register') {
            tabs[1].classList.add('on');
            tabs[1].setAttribute('aria-selected', 'true');
            registerForm.classList.remove('hidden');
        }
        
        return false;
    },

    // Initialize auth tab switching
    initAuthTabs() {
        const tabs = document.querySelectorAll('[data-auth-tab]');
        if (tabs.length === 0) {
            setTimeout(() => this.initAuthTabs(), 10);
            return;
        }
        tabs.forEach((tab, index) => {
            tab.addEventListener('click', function(e) {
                e.preventDefault();
                e.stopPropagation();
                const tabType = index === 0 ? 'login' : 'register';
                AuthManager.showAuthTab(tabType);
            });
        });
        // Editing a field clears that card's message
        Object.entries(FORM_IDS).forEach(([form, id]) => {
            document.getElementById(id)?.addEventListener('input', () => this.clearMessage(form));
        });
        this.initGoogleSignIn();
    },

    /**
     * After Firebase signed the person in (password, Google, or Google linked to a password):
     * the profile decides. No profile yet: a pending one is made (the owner approves it, never
     * the app) and the person is signed out. Pending / rejected / removed: signed out with the
     * reason. Approved: the app starts.
     * @param {Object} user - the Firebase user
     * @param {{email: string, name?: string, form?: string, createdKey?: string, createdKind?: string, stillWanted?: function(): boolean}} opts
     *   form: the card that shows the result; createdKey / createdKind: the text when a profile was made;
     *   stillWanted: false once the person left (signed out) while the profile was being read
     * @returns {Promise<'created'|'pending'|'rejected'|'disabled'|'signed-in'|'signed-out'>}
     */
    async completeSignIn(user, { email, name = '', form = 'login', createdKey = 'msg.common.account_pending_approval_wait_admin', createdKind = 'info', stillWanted = () => true }) {
        const profile = userProfile(user.uid);
        let userDoc = await profile.read();

        if (!userDoc.exists) {
            // No profile: a new Google account, or an interrupted registration. Create the pending
            // profile so the person isn't stuck between "please register" and "email already in use".
            const created = await this.createPendingProfile(user, name, email);
            if (created) {
                this.showMessage(form, t(createdKey), createdKind);
                if (!this.showPending(user, name)) await firebase.auth().signOut();
                return 'created';
            }
            // The profile exists on the server; the first read came from a stale cache.
            userDoc = await profile.read({ source: 'server' });
        }

        if (userDoc.data.status === 'pending') {
            // Re-check the server so a stale cached copy can't hide a recent approval
            userDoc = await profile.read({ source: 'server' }).catch(() => userDoc);
        }

        const userData = userDoc.data;

        if (!stillWanted()) return 'signed-out';

        if (userData.status === 'pending') {
            this.showMessage(form, t('msg.common.account_pending_approval_wait_admin'), 'info');
            if (!this.showPending(user, userData.name)) await firebase.auth().signOut();
            return 'pending';
        }

        if (userData.status === 'rejected' || userData.status === 'disabled') {
            await firebase.auth().signOut();
            this.showMessage(form, t(userData.status === 'disabled' ? 'msg.common.account_removed_contact_owner' : 'msg.common.account_has_been_rejected_contact'));
            return userData.status;
        }

        AppState.currentUser = user;
        AppState.userRole = userData.role || 'staff';
        AppState.userName = userData.name || 'User';

        UIManager.showToast(t('msg.auth.login_successful'));
        this.hidePasswords();

        // Hide auth screen and initialize app
        document.getElementById('authScreen').style.display = 'none';

        // Initialize the app
        if (window.initializeApp) {
            await window.initializeApp();
        }
        return 'signed-in';
    },

    /**
     * One password try that shares the Login card's wrong-password backoff, for linking Google to an
     * account that already has a password.
     * @returns {Promise<{credential?: Object, message?: string}>} the credential, or the text to show
     */
    async passwordTry(email, password) {
        const wait = loginWaitMs(readBackoff(), Date.now());
        if (wait > 0) return { message: loginWaitText(wait) };
        try {
            const credential = await firebase.auth().signInWithEmailAndPassword(email, password);
            clearBackoff();
            return { credential };
        } catch (error) {
            const backoff = afterLoginFailure(readBackoff(), Date.now(), error?.code);
            safeSetItem(BACKOFF_KEY, JSON.stringify(backoff));
            const after = loginWaitMs(backoff, Date.now());
            return { message: after > 0 ? `${authErrorMessage(error, 'login')} ${loginWaitText(after)}` : authErrorMessage(error, 'login') };
        }
    },

    // ---- Google sign-in (docs/google-sign-in.md): the code is in google-signin.js, loaded only when on ----

    /** The loaded google-signin.js (null until import() finished). */
    google: null,
    googleLoading: null,

    loadGoogle() {
        if (!this.googleLoading) {
            this.googleLoading = import('./google-signin.js')
                .then((m) => { this.google = m.GoogleSignIn; return this.google; })
                .catch((e) => { this.googleLoading = null; throw e; });
        }
        return this.googleLoading;
    },

    /** Shows "Continue with Google" when it is switched on; its code loads now, so a tap can open the popup at once. */
    initGoogleSignIn() {
        const box = document.getElementById('googleSignIn');
        if (!box || !googleSignInMode()) return Promise.resolve(false);
        return this.loadGoogle()
            .then(() => { box.hidden = false; return true; })
            .catch((e) => { console.warn('Google sign-in not loaded:', e?.message || e); return false; });
    },

    signInWithGoogle() {
        const mode = googleSignInMode();
        if (!mode) return Promise.resolve();
        // Loaded with the button: start() opens the popup in this tap (no await before it)
        if (this.google) return this.google.start(this, mode);
        return this.loadGoogle().then((g) => g.start(this, mode), () => this.showMessage('google', t('msg.auth.err_network')));
    },

    linkGoogle() {
        return this.google ? this.google.submitLink(this) : Promise.resolve();
    },

    cancelGoogleLink() {
        this.google?.cancelLink(this);
    },

    /**
     * The web fallback signs in with a full-page redirect: the page comes back signed in.
     * Finish that sign-in (profile check, approval) before the app starts on it.
     * Call before onAuthStateChanged is registered. @returns {boolean} true when a redirect is finishing
     */
    resumeGoogleRedirect() {
        if (googleSignInMode() !== 'web' || !googleRedirectPending()) return false;
        this.authFlowInProgress = true;
        this.loadGoogle()
            .then((g) => g.completeRedirect(this))
            .catch(async (e) => {
                console.warn('Google sign-in not finished:', e?.message || e);
                clearGoogleRedirect();
                await firebase.auth().signOut().catch(() => {});
                this.authFlowInProgress = false;
                this.showMessage('google', t('msg.auth.google_failed'));
            });
        return true;
    },

    // Handle login
    async handleLogin() {
        if (this.busy.login || this.busy.reset) return;
        this.clearMessage('login');

        // Check Firebase initialization
        if (typeof firebase === 'undefined') {
            this.showMessage('login', t('msg.auth.firebase_not_loaded_refresh_page'));
            console.error('Firebase is undefined!');
            return;
        }
        
        const emailInput = document.getElementById('loginEmail');
        const passwordInput = document.getElementById('loginPassword');
        
        if (!emailInput || !passwordInput) {
            this.showMessage('login', t('msg.auth.form_elements_not_found'));
            console.error('Form inputs not found!');
            return;
        }
        
        // An email, or the username of a worker account the owner made (U-56)
        const typed = emailInput.value.trim();
        const password = passwordInput.value;
        
        if (!typed || !password) {
            this.showMessage('login', t('msg.auth.enter_email_password'));
            this.markEmpty([emailInput, passwordInput]);
            return;
        }
        const email = loginEmailFor(typed, workerEmailDomain());
        
        // Too many wrong tries on this phone: wait first (#105)
        const wait = loginWaitMs(readBackoff(), Date.now());
        if (wait > 0) {
            this.showMessage('login', loginWaitText(wait));
            return;
        }
        
        this.setBusy('login', true, 'ui.auth.signing_in');
        
        try {
            const userCredential = await firebase.auth().signInWithEmailAndPassword(email, password);
            clearBackoff();
            await this.completeSignIn(userCredential.user, { email });
        } catch (error) {
            console.error('Login error:', error?.code, error?.message);
            const backoff = afterLoginFailure(readBackoff(), Date.now(), error?.code);
            safeSetItem(BACKOFF_KEY, JSON.stringify(backoff));
            const wait = loginWaitMs(backoff, Date.now());
            this.showMessage('login', wait > 0
                ? `${authErrorMessage(error, 'login')} ${loginWaitText(wait)}`
                : authErrorMessage(error, 'login'));
        } finally {
            this.setBusy('login', false);
            UIManager.hideLoading();
        }
    },

    // Handle registration
    async handleRegister() {
        if (this.busy.register) return;
        this.clearMessage('register');

        const name = document.getElementById('registerName').value.trim();
        const email = document.getElementById('registerEmail').value.trim();
        const password = document.getElementById('registerPassword').value;
        const confirmPassword = document.getElementById('registerConfirmPassword')?.value;
        
        if (!name || !email || !password) {
            this.showMessage('register', t('msg.auth.fill_all_fields'));
            this.markEmpty(['registerName', 'registerEmail', 'registerPassword'].map(id => document.getElementById(id)));
            return;
        }
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            this.showMessage('register', t('msg.auth.enter_valid_email_address'));
            this.markEmpty([document.getElementById('registerEmail')], true);
            return;
        }
        
        if (confirmPassword && password !== confirmPassword) {
            this.showMessage('register', t('msg.auth.passwords_do_not_match'));
            return;
        }
        
        if (password.length < 6) {
            this.showMessage('register', t('msg.auth.password_must_at_least_6'));
            return;
        }
        
        this.setBusy('register', true, 'ui.auth.creating_account');
        // Suppresses the app's onAuthStateChanged initialization for the temporary sign-ins below
        this.authFlowInProgress = true;
        
        // After a successful registration the user is sent to the Login card with the result there
        const doneOnLoginCard = (text) => {
            this.showAuthTab('login');
            this.showMessage('login', text, 'success');
        };
        
        try {
            const userCredential = await firebase.auth().createUserWithEmailAndPassword(email, password);
            
            try {
                await this.createPendingProfile(userCredential.user, name, email);
            } catch (profileError) {
                // Roll back so a retry doesn't fail with "email already in use"
                await userCredential.user.delete().catch(() => {});
                throw profileError;
            }
            
            doneOnLoginCard(t('msg.auth.registration_successful_wait_admin_approval'));
            // Signed in and waiting for the owner (U-24)
            if (!this.showPending(userCredential.user, name)) await firebase.auth().signOut();
            
        } catch (error) {
            console.error('Registration error:', error?.code, error?.message);
            
            if (error.code === 'auth/email-already-in-use') {
                try {
                    const message = await this.recoverExistingRegistration(name, email, password);
                    if (message) {
                        this.showAuthTab('login');
                        this.showMessage('login', message, 'info');
                    } else {
                        doneOnLoginCard(t('msg.auth.registration_successful_wait_admin_approval'));
                    }
                    return;
                } catch (recoveryError) {
                    console.error('Registration recovery error:', recoveryError);
                    error = recoveryError;
                }
            }
            
            this.showMessage('register', authErrorMessage(error, 'register'));
        } finally {
            this.authFlowInProgress = false;
            this.setBusy('register', false);
            UIManager.hideLoading();
        }
    },

    // "Forgot password?" opens an email field on the Login card
    handleForgotPassword() {
        const form = document.getElementById('resetForm');
        const toggle = document.getElementById('resetToggle');
        if (!form) return;
        const open = form.hidden;
        form.hidden = !open;
        toggle?.setAttribute('aria-expanded', String(open));
        if (!open) return;
        const resetEmail = document.getElementById('resetEmail');
        const loginEmail = document.getElementById('loginEmail')?.value?.trim();
        if (resetEmail && !resetEmail.value && loginEmail) resetEmail.value = loginEmail;
        resetEmail?.focus();
    },

    // Sends the reset link; the result is shown in the Login card's message area
    async handleSendPasswordReset() {
        if (this.busy.reset || this.busy.login) return;
        this.clearMessage('login');

        const email = document.getElementById('resetEmail')?.value?.trim();
        if (!email) {
            this.showMessage('login', t('msg.auth.enter_email_address'));
            return;
        }
        // A worker account has no mailbox (U-56): only the owner can help
        if (!email.includes('@')) {
            this.showMessage('login', t('msg.auth.worker_forgot_pin'), 'info');
            return;
        }
        
        // Validate email format
        const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        if (!emailRegex.test(email)) {
            this.showMessage('login', t('msg.auth.enter_valid_email_address'));
            return;
        }
        
        this.setBusy('reset', true);
        this.showMessage('login', t('msg.auth.sending_reset_email'), 'info');
        
        try {
            // Configure action code settings for password reset
            const actionCodeSettings = {
                url: APP_IDENTITY.siteUrl,
                handleCodeInApp: false
            };
            
            await firebase.auth().sendPasswordResetEmail(email, actionCodeSettings);
            
            this.showMessage('login', t('msg.auth.password_reset_email_sent_check', { email }), 'success');
        } catch (error) {
            console.error('Password reset error:', error?.code, error?.message);
            this.showMessage('login', t('msg.auth.reset_email_failed', { reason: authErrorMessage(error, 'reset') }));
        } finally {
            this.setBusy('reset', false);
            UIManager.hideLoading();
        }
    },

    /**
     * Shows a result of the app's own sign-in checks (pending / rejected / no profile /
     * outdated app) on the Login card, e.g. when the check runs from onAuthStateChanged.
     */
    showLoginNotice(text, kind = 'error') {
        this.showMessage('login', text, kind);
    },

    /** The signed-in user waiting for approval (U-24), while the waiting card shows. */
    pendingUser: null,

    /** Counts the times the waiting card was left: a check started before then must not open the app. */
    pendingSession: 0,

    /** Stops the waiting card's watch on the person's profile (D-093); null when not watching. */
    stopPendingWatch: null,
    pendingWatchUid: null,

    /** The check in flight (Check again, or the automatic one), shared so two never run at once. */
    pendingCheck: null,
    lastPendingCheck: 0,
    pendingWakeHandler: null,

    /**
     * Waiting for approval (U-24): the person stays signed in on a short card with Check again
     * and Sign out. The app opens by itself once the owner approves (D-093).
     * @param {Object} user - the Firebase user
     * @param {string} [name]
     */
    showPending(user, name = '') {
        const card = document.getElementById('pendingCard');
        if (!card) return false;
        this.pendingUser = user;
        document.querySelectorAll('#authScreen .auth-switch, #loginForm, #registerForm').forEach(el => { /** @type {HTMLElement} */ (el).hidden = true; });
        const google = document.getElementById('googleSignIn');
        if (google && !google.hidden) {
            google.dataset.wasShown = '1';
            google.hidden = true;
        }
        const who = document.getElementById('pendingName');
        if (who) who.textContent = name ? t('ui.auth.pending_hello', { name }) : '';
        const msg = document.getElementById('pendingMessage');
        if (msg) msg.textContent = '';
        card.hidden = false;
        const screen = document.getElementById('authScreen');
        if (screen) screen.style.display = 'flex';
        this.watchPending(user);
        return true;
    },

    /**
     * UPDATE-GATE: this app is older than the shop's minimum. The sign-in screen shows only "Please update Bahi to
     * continue" with Get the update (the download page); the app stays hidden and nothing is saved (main.js
     * blockOutdatedApp). It stays until the app is updated (a new start of the new version).
     */
    showUpdateRequired() {
        const card = document.getElementById('updateCard');
        if (!card) return false;
        document.querySelectorAll('#authScreen .auth-switch, #loginForm, #registerForm, #pendingCard, #googleSignIn').forEach(el => { /** @type {HTMLElement} */ (el).hidden = true; });
        card.hidden = false;
        const screen = document.getElementById('authScreen');
        if (screen) screen.style.display = 'flex';
        /** @type {?HTMLElement} */ (document.getElementById('updateGetBtn'))?.focus?.();
        return true;
    },
    /** Back to the sign-in forms (signed out). */
    hidePending() {
        this.pendingSession++;
        this.pendingCheck = null;
        this.unwatchPending();
        this.pendingUser = null;
        const card = document.getElementById('pendingCard');
        if (card) card.hidden = true;
        document.querySelectorAll('#authScreen .auth-switch, #loginForm, #registerForm').forEach(el => { /** @type {HTMLElement} */ (el).hidden = false; });
        const google = document.getElementById('googleSignIn');
        if (google?.dataset.wasShown) {
            delete google.dataset.wasShown;
            google.hidden = false;
        }
    },

    /**
     * D-093: listens to the person's own profile (the rules let them read it while pending: one
     * read to start, one when the owner changes it). A change away from pending runs the same
     * check as Check again, so approval opens the app and a rejection shows its reason. Coming
     * back to the app or back online checks once too (the listener may have stopped meanwhile).
     * @param {Object} user
     */
    watchPending(user) {
        const uid = user?.uid;
        if (!uid) return;
        if (!this.pendingWakeHandler) {
            this.pendingWakeHandler = () => this.onPendingWake();
            window.addEventListener('online', this.pendingWakeHandler);
            document.addEventListener('visibilitychange', this.pendingWakeHandler);
        }
        if (this.stopPendingWatch && this.pendingWatchUid === uid) return;
        this.stopProfileWatch();
        this.pendingWatchUid = uid;
        try {
            this.stopPendingWatch = userProfile(uid).watch(snap => {
                if (this.pendingUser?.uid !== uid) return;
                if (!snap.exists || snap.fromCache || snap.data?.status === 'pending') return;
                const check = () => this.checkPending({ quiet: true });
                // A check that read the profile before this change may still say pending: check once more after it
                if (this.pendingCheck) {
                    this.pendingCheck.then(result => { if (result === 'pending' && this.pendingUser?.uid === uid) check(); });
                } else {
                    check();
                }
            }, error => {
                console.warn('Approval not watched:', error?.code || error);
                if (this.pendingWatchUid === uid) {
                    this.stopPendingWatch = null;
                    this.pendingWatchUid = null;
                }
            });
        } catch (error) {
            console.warn('Approval not watched:', error?.code || error);
            this.stopPendingWatch = null;
            this.pendingWatchUid = null;
        }
    },

    stopProfileWatch() {
        const stop = this.stopPendingWatch;
        this.stopPendingWatch = null;
        this.pendingWatchUid = null;
        if (stop) {
            try { stop(); } catch (error) { console.warn('Approval watch not stopped:', error?.code || error); }
        }
    },

    /** Stops the listener and the foreground / online checks (the card is left). */
    unwatchPending() {
        this.stopProfileWatch();
        if (this.pendingWakeHandler) {
            window.removeEventListener('online', this.pendingWakeHandler);
            document.removeEventListener('visibilitychange', this.pendingWakeHandler);
            this.pendingWakeHandler = null;
        }
    },

    /** Back in the app or back online while waiting: one quiet check (at most every 15 s), and the listener again. */
    onPendingWake() {
        const user = this.pendingUser;
        if (!user || document.visibilityState === 'hidden') return;
        if (navigator.onLine === false) return;
        if (Date.now() - this.lastPendingCheck < PENDING_WAKE_GAP_MS) return;
        this.watchPending(user);
        this.checkPending({ quiet: true });
    },

    /**
     * Check again: the same checks as a sign-in (profile from the server); approved starts the app.
     * quiet (the automatic check): no "Not yet" or network text on the card.
     * @param {{quiet?: boolean}} [opts]
     */
    checkPending({ quiet = false } = {}) {
        if (this.pendingCheck) {
            if (!quiet) this.pendingCheck.then(result => { if (result === 'pending') this.showPendingNote('msg.auth.still_waiting'); });
            return this.pendingCheck;
        }
        const check = this.runPendingCheck(quiet).finally(() => {
            if (this.pendingCheck === check) this.pendingCheck = null;
        });
        this.pendingCheck = check;
        return check;
    },

    showPendingNote(key) {
        const msg = document.getElementById('pendingMessage');
        if (msg && this.pendingUser) msg.textContent = t(key);
    },

    async runPendingCheck(quiet) {
        const user = this.pendingUser || firebase.auth().currentUser;
        if (!user) {
            this.hidePending();
            return 'signed-out';
        }
        this.lastPendingCheck = Date.now();
        const session = this.pendingSession;
        const btn = document.getElementById('pendingCheckBtn');
        if (btn) btn.disabled = true;
        try {
            const result = await this.completeSignIn(user, {
                email: user.email || '', name: user.displayName || '',
                stillWanted: () => this.pendingSession === session
            });
            if (result === 'pending' || result === 'created') {
                if (!quiet) this.showPendingNote('msg.auth.still_waiting');
            } else if (result !== 'signed-out') {
                this.hidePending();
            }
            return result;
        } catch (error) {
            console.warn('Approval not checked:', error?.code || error);
            if (!quiet) this.showPendingNote('msg.auth.err_network');
            return 'error';
        } finally {
            if (btn) btn.disabled = false;
        }
    },

    /** Sign out from the waiting card, to sign in with another account. */
    async leavePending() {
        this.hidePending();
        try {
            await firebase.auth().signOut();
        } catch (error) {
            console.warn('Sign-out failed:', error?.code || error);
        }
        this.showAuthTab('login');
    },

    /**
     * Before sign-out (U-03): changes this phone has not sent stay queued under this login,
     * so they reach the books only if the same person signs in here again. Returns whether
     * to go on with the sign-out.
     * @param {{switching?: boolean}} [opts] - Switch user (U-86): the same check, its own question
     * @returns {Promise<boolean>}
     */
    async confirmLogoutWithUnsent({ switching = false } = {}) {
        const unsent = await SyncStatus.unsentCount();
        if (unsent === 0) {
            return switching
                ? UIManager.showModal(t('msg.auth.switch_user_confirm'), t('ui.settings.switch_user'), true, { confirmLabel: t('ui.settings.switch_user') })
                : UIManager.showModal(t('msg.auth.are_sure_want_logout'), t('msg.auth.confirm_logout'), true, { confirmLabel: t('ui.settings.logout') });
        }
        const esc = Helpers.escapeHtml;
        const title = unsent > 0 ? tn('msg.auth.unsent_title', unsent) : t('msg.auth.unsent_title_unknown');
        for (;;) {
            const choice = await UIManager.showCustomModal(
                `<h3 class="dialog-title">${esc(title)}</h3><p>${esc(t('msg.auth.unsent_body'))}</p>`,
                [
                    { text: t('ui.modals.cancel'), value: null, class: 'btn btn-ghost' },
                    { text: t('ui.auth.logout_anyway'), value: 'force', class: 'btn btn-danger-outline' },
                    { text: t('ui.auth.wait_and_sync'), value: 'wait', class: 'btn btn-primary' }
                ]);
            if (choice === 'wait') {
                if (!SyncStatus.isOnline()) {
                    UIManager.showToast(t('msg.auth.no_internet_to_send'), 'warning');
                    continue;
                }
                UIManager.showToast(t('msg.auth.waiting_to_send'));
                UIManager.showLoading();
                const sent = await SyncStatus.waitUntilSent(LOGOUT_SYNC_WAIT_MS);
                UIManager.hideLoading();
                if (sent) {
                    UIManager.showToast(t('msg.auth.all_sent'));
                    return true;
                }
                UIManager.showToast(t('msg.auth.still_not_sent'), 'warning');
                continue;
            }
            if (choice !== 'force') return false;
            const sure = await UIManager.showModal(t('msg.auth.logout_anyway_confirm'), title, true, { confirmLabel: t('ui.auth.logout_anyway'), danger: true });
            if (!sure) continue;
            AuditService.log(AuditService.ACTIONS.LOGOUT_WITH_UNSENT, { unsent: unsent > 0 ? unsent : null, online: SyncStatus.isOnline() })
                .catch(e => console.warn('Audit entry not written:', e?.code || e));
            return true;
        }
    },

    /**
     * Log out; with `switching` (Switch user, U-86) the login card is shown empty for the next person.
     * @param {{switching?: boolean}} [opts]
     */
    async handleLogout({ switching = false } = {}) {
        const confirmed = await this.confirmLogoutWithUnsent({ switching });
        
        if (!confirmed) return;
        
        UIManager.showLoading();
        
        try {
            await PushNotify.forget();
            await firebase.auth().signOut();
            AppState.currentUser = null;
            AppState.userRole = 'staff';
            AppState.userName = 'User';
            
            document.getElementById('authScreen').style.display = 'flex';
            UIManager.hideLoading();
            if (switching) {
                this.showAuthTab('login');
                ['loginEmail', 'loginPassword'].forEach(id => {
                    const input = /** @type {?HTMLInputElement} */ (document.getElementById(id));
                    if (input) input.value = '';
                });
                document.getElementById('loginEmail')?.focus();
            }
            UIManager.showToast(t(switching ? 'msg.auth.switch_user_done' : 'msg.auth.logged_out_successfully'));
        } catch (error) {
            console.error('Logout error:', error);
            UIManager.hideLoading();
            UIManager.showToast(t('msg.auth.logout_failed', { message: authErrorMessage(error, 'login') }));
        }
    },

    // Update user display in settings
    updateUserDisplay() {
        const userNameDisplay = document.getElementById('userNameDisplay');
        const userRoleDisplay = document.getElementById('userRoleDisplay');
        const userEmailDisplay = document.getElementById('userEmail');
        
        if (userNameDisplay) userNameDisplay.textContent = AppState.userName;
        if (userRoleDisplay) userRoleDisplay.textContent = Helpers.roleLabel(AppState.userRole).toUpperCase();
        
        const user = AppState.currentUser || firebase.auth().currentUser;
        if (userEmailDisplay && user) {
            userEmailDisplay.textContent = user.email || '-';
        }
    },

    // Apply role-based UI restrictions (pages and sections per Roles & access, #84)
    applyRoleBasedRestrictions() {
        const isOwnerOrManager = AppState.userRole === 'owner' || AppState.userRole === 'manager';
        const isOwner = AppState.userRole === 'owner';
        const roleAccess = AppState.settings?.roleAccess;
        const mayOpen = (tabId) => !aadhatBlocks(tabId) && canOpenPage(tabId, AppState.userRole, roleAccess);
        
        // Update username display in navigation
        const userNameDisplay = document.getElementById('currentUserName');
        if (userNameDisplay) userNameDisplay.textContent = AppState.userName || 'User';
        const roleDisplay = document.getElementById('currentUserRole');
        if (roleDisplay) {
            // The shop role, else the Rentals role (a Rentals-only user); none: no label and no separator
            const role = shopRoleOf(AppState.userRole) || rentRoleOf(AppState.userRole, myRentRole());
            if (role) {
                roleDisplay.setAttribute('data-i18n', `ui.role.${role}`);
                roleDisplay.textContent = t(`ui.role.${role}`);
            } else {
                roleDisplay.removeAttribute('data-i18n');
                roleDisplay.textContent = '';
            }
        }
        
        // Hide/show tabs based on role
        const restrictedTabs = {
            'salesTab': mayOpen('wholesale-sales')
        };
        
        Object.entries(restrictedTabs).forEach(([tabId, allowed]) => {
            const tab = document.getElementById(tabId);
            if (tab) {
                tab.style.display = allowed ? 'block' : 'none';
            }
        });
        
        // Menu links: every page's rule from the one page list (utils/page-registry.js, D-079)
        const navItems = document.querySelectorAll('.nav-menu a');
        navItems.forEach(item => {
            const onclick = item.getAttribute('data-onclick');
            const tabId = onclick?.match(/showTab\('([^']+)'/)?.[1];
            if (!tabId) return;
            const page = pageOf(tabId);
            if (page) item.hidden = !mayOpen(page.tab);
            else if (tabId === 'sales') item.hidden = !mayOpen('wholesale-sales');
        });

        // Sections marked data-perm="<permission>" (styles.css hides them via these body classes)
        if (document.body) {
            [...document.body.classList].filter(c => c.startsWith('no-perm-')).forEach(c => document.body.classList.remove(c));
            hiddenPermissionClasses(AppState.userRole, roleAccess).forEach(c => document.body.classList.add(c));
        }
        
        // Restrict sensitive buttons
        const deleteButtons = document.querySelectorAll('[data-requires-owner]');
        deleteButtons.forEach(btn => {
            if (!isOwner) {
                btn.disabled = true;
                btn.title = t('ui.auth.owner_only');
            }
        });
        
        // Restrict data export
        const exportButtons = document.querySelectorAll('[data-requires-manager]');
        exportButtons.forEach(btn => {
            if (!isOwnerOrManager) {
                btn.disabled = true;
                btn.title = t('ui.auth.manager_only_export');
            }
        });

        // D-080: the person's bottom bar and the menu order follow what they may open now
        NavBarManager.apply();

        // More keeps its group headings for every role (D-079): a group goes only when nothing in it is left to open
        document.querySelectorAll('.nav-menu .nav-group').forEach(group => {
            const shown = [...group.querySelectorAll('a')].filter(a => !a.hidden).length;
            group.hidden = shown === 0;
            const title = group.querySelector('.nav-group-title');
            if (title) title.hidden = false;
        });
    }
};
// Export AuthManager
export { AuthManager, authErrorMessage };
