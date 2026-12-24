/**
 * @fileoverview Voice billing switch and mic buttons (#81). Off by default and kept
 * per device; the mic buttons show only when it is on and this device has a speech
 * engine. The speech code loads with import() on the first tap.
 * @module ui/voice-mic
 */

import { safeSetItem } from '../utils/storage-full.js';
import { UIManager } from './ui-manager.js';
import { t } from '../i18n/index.js';

export const VOICE_KEY = 'aadhat.voiceBilling';
/** A short tone after each listen (#131); off unless switched on, per device. */
export const BEEP_KEY = 'aadhat.voiceBeep';
/** A press shorter than this is a tap: it keeps listening until the next tap (send). */
export const HOLD_MS = 350;
/** Released this far (px) outside the mic, a hold is cancelled ("slide away to cancel"). */
export const SLIDE_CANCEL_PX = 48;

/** Voice is on but this device has no speech engine: say so (the mic stays, #498). */
function noEngine() {
    UIManager.showToast(t('msg.voice.unavailable_here'), 5000);
    return false;
}

/** @typedef {{btn: HTMLElement, mode: 'purchase'|'sale', pointerId?: number, t0: number, released: boolean, cancel: boolean, left: boolean, session: any, onHeard?: () => void}} Listen */

/** @type {?Listen} the press being made */
let hold = null;
/** @type {?Listen} a listen started by a tap: the mic shows send, and the next tap ends it */
let live = null;
/** @type {?Listen} sent, its last words still coming */
let ending = null;
let lastPointerAt = 0;
let bound = false;

/**
 * Every `[data-voice-hold]` mic (#498, D-129), with pointer events (touch, pen, mouse; the Android
 * WebView and Chrome): a tap starts listening and the mic turns into a send button, the next tap uses
 * what was said. Press and hold still works: release to use it; released off the button or a cancelled
 * press drops it. A key or TalkBack (a click with no press) taps. Leaving the page, the other bill
 * type or the app in the background switches the mic off. No text selection or long-press menu on it.
 */
export function bindHold(doc = typeof document === 'undefined' ? null : document) {
    if (bound || !doc) return;
    bound = true;
    doc.addEventListener('pointerdown', onDown, true);
    doc.addEventListener('pointerup', onUp, true);
    doc.addEventListener('pointercancel', onCancel, true);
    doc.addEventListener('click', onClick, true);
    doc.addEventListener('contextmenu', (e) => {
        if (/** @type {HTMLElement} */ (e.target)?.closest?.('[data-voice-hold]')) e.preventDefault();
    }, true);
    doc.addEventListener('visibilitychange', () => { if (doc.hidden) dropLive(); });
    window.addEventListener('aadhat:tabshown', dropLive);
    // The other bill type hides this form and its mic (a tap, a draft or an edit put back)
    window.addEventListener('aadhat:billmode', dropLive);
}

/** @param {HTMLElement} btn @returns {'purchase'|'sale'} */
const modeOf = (btn) => (btn.dataset.voiceHold === 'sale' ? 'sale' : 'purchase');

/** @param {Listen} h @param {'native'|'web'} engine */
function begin(h, engine) {
    // The words are in: from here the check sheet has them, and the next tap is a new listen
    h.onHeard = () => forget(h);
    import('../modules/voice-billing.js')
        .then(m => m.VoiceBilling.beginHold(h.mode, engine, h))
        .catch(() => {})
        .finally(() => forget(h));
}

/** @param {Listen} h */
function forget(h) {
    if (hold === h) hold = null;
    if (live === h) live = null;
    if (ending === h) ending = null;
}

/** @param {Listen} h */
function end(h) {
    h.released = true;
    if (h.session) import('../modules/voice-billing.js').then(m => m.VoiceBilling.endHold(h));
}

/** The send tap: what was said so far is used. */
function sendLive() {
    const h = live;
    live = null;
    ending = h;
    if (h) end(h);
}

/** The mic must not stay open behind another page: what was said is dropped, quietly. */
function dropLive() {
    const h = live || ending;
    if (!h) return;
    h.cancel = true;
    h.left = true;
    live = null;
    ending = null;
    end(h);
}

function onDown(e) {
    const btn = /** @type {?HTMLElement} */ (e.target?.closest?.('[data-voice-hold]'));
    if (!btn || btn.hidden || btn.disabled || (e.button !== undefined && e.button > 0)) return;
    e.preventDefault();
    lastPointerAt = Date.now();
    if (live) {
        sendLive();
        return;
    }
    if (hold || !VoiceMic.isOn()) return;
    const engine = voiceEngine();
    if (!engine) {
        noEngine();
        return;
    }
    try { btn.setPointerCapture?.(e.pointerId); } catch { /* not capturable */ }
    hold = { btn, mode: modeOf(btn), pointerId: e.pointerId, t0: Date.now(), released: false, cancel: false, left: false, session: null };
    begin(hold, engine);
}

function release(e, cancel) {
    const h = hold;
    if (!h || (e.pointerId !== undefined && h.pointerId !== undefined && e.pointerId !== h.pointerId)) return;
    lastPointerAt = Date.now();
    hold = null;
    try { h.btn.releasePointerCapture?.(h.pointerId); } catch { /* already released */ }
    if (cancel) h.cancel = true;
    else {
        const r = h.btn.getBoundingClientRect?.();
        const off = r && (r.width || r.height) && (e.clientX < r.left - SLIDE_CANCEL_PX || e.clientX > r.right + SLIDE_CANCEL_PX
            || e.clientY < r.top - SLIDE_CANCEL_PX || e.clientY > r.bottom + SLIDE_CANCEL_PX);
        h.cancel = !!off;
        if (!off && Date.now() - h.t0 < HOLD_MS) {
            live = h;
            return;
        }
    }
    ending = h;
    end(h);
}

function onUp(e) {
    release(e, false);
}

function onCancel(e) {
    release(e, true);
}

function onClick(e) {
    const btn = /** @type {?HTMLElement} */ (e.target?.closest?.('[data-voice-hold]'));
    if (!btn) return;
    e.preventDefault();
    e.stopPropagation();
    // The click after a press was handled by the press
    if (Date.now() - lastPointerAt < 1000) return;
    if (live) {
        sendLive();
        return;
    }
    if (hold || btn.hidden || !VoiceMic.isOn()) return;
    const engine = voiceEngine();
    if (!engine) {
        noEngine();
        return;
    }
    live = { btn, mode: modeOf(btn), t0: Date.now(), released: false, cancel: false, left: false, session: null };
    begin(live, engine);
}

/** For tests: the hold being made. */
export const currentHold = () => hold;

/**
 * The speech engine this device can use: the Android app's own recogniser (native
 * plugin), the browser's Web Speech API (the Android WebView has none), or null.
 * A Permissions-Policy that blocks the microphone counts as none.
 * @param {Window} [win]
 * @returns {'native'|'web'|null}
 */
export function voiceEngine(win = window) {
    const cap = win.Capacitor;
    if (cap?.isNativePlatform?.()) return cap.isPluginAvailable?.('SpeechRecognition') ? 'native' : null;
    if (!(win.SpeechRecognition || win.webkitSpeechRecognition)) return null;
    const policy = win.document?.permissionsPolicy || win.document?.featurePolicy;
    if (typeof policy?.allowsFeature === 'function' && !policy.allowsFeature('microphone')) return null;
    return 'web';
}

export const VoiceMic = {
    /** On unless switched off on this device (D-088); unset, only where a speech engine exists, so nothing fails quietly. */
    isOn() {
        let v = null;
        try { v = localStorage.getItem(VOICE_KEY); } catch { return false; }
        if (v === '1' || v === '0') return v === '1';
        return !!voiceEngine();
    },

    setOn(on) {
        safeSetItem(VOICE_KEY, on ? '1' : '0');
        this.apply();
    },

    beepOn() {
        try { return localStorage.getItem(BEEP_KEY) === '1'; } catch { return false; }
    },

    setBeep(on) {
        safeSetItem(BEEP_KEY, on ? '1' : '0');
        this.apply();
    },

    /** Settings checkbox, its "not available" note and the Billing mic buttons. */
    apply() {
        const engine = voiceEngine();
        const on = this.isOn();
        const box = document.getElementById('settingVoiceBilling');
        if (box) {
            box.checked = on;
            // It can always be switched off; on only where a speech engine exists
            box.disabled = !engine && !on;
        }
        const note = document.getElementById('voiceBillingUnavailable');
        if (note) note.hidden = !!engine;
        // Never hidden while voice is on (#498): without an engine a tap says why
        document.querySelectorAll('[data-voice-mic], .voice-strip').forEach(b => { b.hidden = !on; });
        const beep = document.getElementById('settingVoiceBeep');
        if (beep) {
            beep.checked = this.beepOn();
            beep.disabled = !on;
        }
        bindHold();
    },

    /**
     * Listen once, to the first pause (no mic button uses it: they listen until the send tap).
     * @param {'purchase'|'sale'} mode
     * @returns {Promise<boolean>} true when something was put on the page
     */
    start(mode) {
        if (!this.isOn()) return Promise.resolve(false);
        const engine = voiceEngine();
        if (!engine) return Promise.resolve(noEngine());
        return import('../modules/voice-billing.js').then(m => m.VoiceBilling.listenOnce(mode, engine));
    },

    /** The check dialog's "Read aloud" switch (the dialog is open, so the module is loaded). */
    setReadback(on) {
        return import('../modules/voice-billing.js').then(m => m.VoiceBilling.setReadback(on));
    },

    /** The Undo button under the mic (#131): shown only after a voice change, so the module is loaded. */
    undo(mode) {
        return import('../modules/voice-billing.js').then(m => m.VoiceBilling.undoLast(mode));
    },

    /** The check dialog's Correct button and boxes (#131). */
    editLine(i) {
        return import('../modules/voice-billing.js').then(m => m.VoiceBilling.editLine(i));
    },

    lineChanged(i) {
        return import('../modules/voice-billing.js').then(m => m.VoiceBilling.lineChanged(i));
    }
};
