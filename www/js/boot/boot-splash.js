// Classic async script for the start-up screen in index.html (U-25, D-097). It runs before the app's
// own code and language files, so its few words are here in English and Hindi (the saved app language).
// - A short line under the step text changes every few seconds while the app opens.
// - "Slow internet" shows only when the app is still not up after SLOW_AFTER_MS and no start-up step
//   moved for SLOW_STILL_MS (main.js reports each step through js/ui/boot-splash.js).
// - A start that failed (an app file did not load, or nothing moved for a long time) reloads the page
//   once on its own; another failure within RELOAD_GAP_MS shows Try again instead (sessionStorage
//   guard, so it never loops). Offline it never reloads: it says so and reloads when the phone is back
//   online.
// In the Android app the system splash stays until this screen is drawn, so there is no blank frame.
(function () {
    var TEXT = {
        en: {
            loading: 'Loading…',
            lines: ['Opening your bahi…', 'Turning the pages…', 'Almost there…'],
            slow: 'Slow internet. Still opening, please wait.',
            offline: 'No internet. It opens by itself when you are back online.',
            reloading: 'Trying again…',
            failed: 'The app did not open.',
            retry: 'Try again'
        },
        hi: {
            loading: 'ऐप खुल रहा है…',
            lines: ['आपकी बही खुल रही है…', 'पन्ने पलट रहे हैं…', 'बस थोड़ा और…'],
            slow: 'इंटरनेट धीमा है। खुल रहा है, थोड़ा रुकें।',
            offline: 'इंटरनेट नहीं है। इंटरनेट आते ही अपने-आप खुलेगा।',
            reloading: 'फिर से खोल रहे हैं…',
            failed: 'ऐप नहीं खुला।',
            retry: 'फिर से कोशिश करें'
        }
    };
    /** Since the page started (ms) before "Slow internet" may show… */
    var SLOW_AFTER_MS = 12000;
    /** …and how long no start-up step must have moved (ms). */
    var SLOW_STILL_MS = 8000;
    /** A start still not done after this long (ms) with no step moving for FAIL_STILL_MS has failed. */
    var FAIL_AFTER_MS = 30000;
    var FAIL_STILL_MS = 20000;
    /** After an uncaught error, a start with no step for this long (ms) has failed. */
    var ERROR_STILL_MS = 10000;
    /** The changing line starts after LINES_AFTER_MS and moves on every LINE_EVERY_MS. */
    var LINES_AFTER_MS = 2500;
    var LINE_EVERY_MS = 3000;
    /** At most one automatic reload in this long (ms). */
    var RELOAD_GAP_MS = 120000;
    var RELOAD_KEY = 'happa.bootReload';
    /** Try again waits at most this long (ms) for the service worker to fetch the app files again. */
    var REFRESH_WAIT_MS = 20000;

    /**
     * What the screen should do now.
     * @param {{now: number, lastStep: number, errorAt: ?number}} s times in ms since the page started
     * @returns {'wait'|'slow'|'fail'}
     */
    function plan(s) {
        var still = s.now - s.lastStep;
        if (s.errorAt !== null && s.errorAt >= s.lastStep && s.now - s.errorAt >= ERROR_STILL_MS) return 'fail';
        if (s.now >= FAIL_AFTER_MS && still >= FAIL_STILL_MS) return 'fail';
        if (s.now >= SLOW_AFTER_MS && still >= SLOW_STILL_MS) return 'slow';
        return 'wait';
    }

    /**
     * @param {number} lastAt Date.now() of the last automatic reload of this tab, 0 for none
     * @param {number} now Date.now()
     * @returns {boolean} whether the start may reload the page on its own now
     */
    function mayAutoReload(lastAt, now) {
        return !(lastAt > 0 && now - lastAt < RELOAD_GAP_MS);
    }

    /** @param {number} at ms since the page started @returns {string} the changing line at that time, '' before it starts */
    function lineAt(words, at) {
        if (at < LINES_AFTER_MS) return '';
        return words.lines[Math.min(words.lines.length - 1, Math.floor((at - LINES_AFTER_MS) / LINE_EVERY_MS))];
    }

    var api = { plan: plan, mayAutoReload: mayAutoReload, lineAt: lineAt, RELOAD_KEY: RELOAD_KEY, progress: function () {}, done: function () {}, fail: function () {} };
    window.happaBoot = api;

    var lang = 'en';
    try {
        if (localStorage.getItem('aadhat.lang') === 'hi') lang = 'hi';
    } catch (e) { /* storage blocked */ }
    var words = TEXT[lang];
    var root = document.getElementById('bootSplash');
    if (!root) return;
    var text = root.querySelector('[data-boot-text]');
    var line = root.querySelector('[data-boot-line]');
    var note = root.querySelector('[data-boot-slow]');
    var retry = root.querySelector('[data-boot-retry]');
    if (lang !== 'en') {
        root.setAttribute('lang', lang);
        if (text && !root.hasAttribute('data-boot-stepped')) text.textContent = words.loading;
        if (retry) retry.textContent = words.retry;
    }

    var clock = function () { return (window.performance && performance.now) ? performance.now() : 0; };
    var state = { done: false, failed: false, shown: '', lastStep: clock(), errorAt: null, timer: null };
    var reload = function () { window.location.reload(); };
    var readLast = function () {
        try { return Number(sessionStorage.getItem(RELOAD_KEY)) || 0; } catch (e) { return 0; }
    };
    var noteReload = function (at) {
        try { sessionStorage.setItem(RELOAD_KEY, String(at)); return sessionStorage.getItem(RELOAD_KEY) === String(at); } catch (e) { return false; }
    };
    var offline = function () { return navigator.onLine === false; };

    function show(kind) {
        if (state.shown === kind) return;
        state.shown = kind;
        root.setAttribute('data-boot-state', kind);
        if (note) {
            note.textContent = words[kind];
            note.hidden = false;
        }
        if (retry) retry.hidden = kind === 'reloading';
    }

    function onOnline() {
        if (!state.done && root.isConnected) reload();
    }

    function fail() {
        if (state.done || state.failed) return;
        if (!root.isConnected) {
            api.done();
            return;
        }
        state.failed = true;
        if (offline()) {
            show('offline');
            window.addEventListener('online', onOnline);
            return;
        }
        var now = Date.now();
        // No reload when the guard can't be stored: it could not stop a loop
        if (mayAutoReload(readLast(), now) && noteReload(now)) {
            show('reloading');
            reload();
            return;
        }
        show('failed');
    }

    function tick() {
        if (state.done) return;
        if (!root.isConnected) {
            api.done();
            return;
        }
        var now = clock();
        if (line) line.textContent = lineAt(words, now);
        if (state.failed || document.hidden) return;
        var next = plan({ now: now, lastStep: state.lastStep, errorAt: state.errorAt });
        if (next === 'fail') fail();
        else if (next === 'slow') show(offline() ? 'offline' : 'slow');
    }

    api.progress = function () {
        state.lastStep = clock();
        state.errorAt = null;
        if (!state.failed && (state.shown === 'slow' || state.shown === 'offline')) {
            state.shown = '';
            root.removeAttribute('data-boot-state');
            if (note) note.hidden = true;
            if (retry) retry.hidden = true;
        }
    };
    api.done = function () {
        state.done = true;
        clearInterval(state.timer);
        window.removeEventListener('online', onOnline);
    };
    api.fail = fail;

    // An app file that did not load (script or stylesheet of this site) fails the start at once; any
    // other uncaught error only if no step moves after it.
    var ownFile = function (url) { return typeof url === 'string' && url.indexOf(window.location.origin + '/') === 0; };
    window.addEventListener('error', function (e) {
        if (state.done) return;
        var el = e && e.target;
        if (el && el !== window && el.tagName) {
            if ((el.tagName === 'SCRIPT' && ownFile(el.src)) || (el.tagName === 'LINK' && /stylesheet/.test(el.rel) && ownFile(el.href))) fail();
            return;
        }
        if (state.errorAt === null) state.errorAt = clock();
    }, true);
    window.addEventListener('unhandledrejection', function () {
        if (!state.done && state.errorAt === null) state.errorAt = clock();
    });
    // The app's code (js/main.js and everything it imports) runs before the page's load event. If it
    // did not run by then, it did not load: this script may have come too late to hear the error.
    var checkAppCode = function () {
        if (!state.done && !window.happaMainRan) fail();
    };
    if (document.readyState === 'complete') checkAppCode();
    else window.addEventListener('load', checkAppCode);

    if (retry) {
        retry.addEventListener('click', function () {
            // The automatic reload did not help: the service worker fetches every app file again over its
            // cached copies (stale or broken ones are replaced; nothing is deleted, so offline still works,
            // and the shop's data is not touched), then the page reloads. At most REFRESH_WAIT_MS.
            var reloadedRecently = state.shown === 'failed' || !mayAutoReload(readLast(), Date.now());
            var sw = navigator.serviceWorker;
            if (reloadedRecently && !offline() && sw && sw.controller) {
                show('reloading');
                var once = false;
                var go = function () { if (!once) { once = true; reload(); } };
                sw.addEventListener('message', function (e) { if (e.data && e.data.type === 'APP_FILES_REFRESHED') go(); });
                setTimeout(go, REFRESH_WAIT_MS);
                try { sw.controller.postMessage({ type: 'REFRESH_APP_FILES' }); } catch (e) { go(); }
                return;
            }
            reload();
        });
    }
    // Time in the background is no "stuck" start: the start's own timers pause there too
    document.addEventListener('visibilitychange', function () {
        if (document.visibilityState !== 'visible') return;
        state.lastStep = clock();
        state.errorAt = null;
    });
    var shell = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.AppShell;
    if (shell && typeof shell.splashDone === 'function') {
        requestAnimationFrame(function () {
            requestAnimationFrame(function () {
                Promise.resolve().then(function () { return shell.splashDone(); }).catch(function () { /* older APK */ });
            });
        });
    }
    state.timer = setInterval(tick, 500);
})();
