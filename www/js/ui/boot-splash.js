/**
 * @fileoverview The start-up screen of index.html (U-25, D-097): main.js names the step it waits
 * for and reports progress, and removes the screen once the login screen or the app is drawn.
 * js/boot/boot-splash.js (window.happaBoot) uses the steps to tell slow from stuck.
 * @module ui/boot-splash
 */

/** @returns {{progress: function(): void, done: function(): void, fail: function(): void}|null} */
const boot = () => (typeof window !== 'undefined' && window.happaBoot) || null;

/** @param {string} text - the step, in the app language */
export function bootStep(text) {
    boot()?.progress();
    const root = typeof document !== 'undefined' ? document.getElementById('bootSplash') : null;
    const el = root?.querySelector('[data-boot-text]');
    if (!el) return;
    root.setAttribute('data-boot-stepped', '');
    el.textContent = text;
}

/** A start-up step finished without a new text (the profile read, the data listeners). */
export function bootProgress() {
    boot()?.progress();
}

/** The start cannot go on (e.g. the screens did not load): reload once, else offer Try again. */
export function bootFailed() {
    boot()?.fail();
}

export function hideBootSplash() {
    if (typeof document === 'undefined') return;
    boot()?.done();
    const root = document.getElementById('bootSplash');
    if (!root) return;
    root.remove();
    // js/boot/sw-register.js checks for a new version only now, so its download never slows the start
    window.dispatchEvent(new Event('happa:boot-done'));
}
