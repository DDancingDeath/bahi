/**
 * @fileoverview The start-up screen script (U-25, D-097): in the Android app it tells the system splash
 * to go once the screen is drawn; "Slow internet" only when the start is slow and stuck; a failed start
 * reloads once (at most one automatic reload in two minutes), then offers Try again; offline it waits
 * for the connection instead.
 */
import fs from 'fs';
import path from 'path';

const SCRIPT = fs.readFileSync(path.join(__dirname, '..', 'boot', 'boot-splash.js'), 'utf8');
const SW_REGISTER = fs.readFileSync(path.join(__dirname, '..', 'boot', 'sw-register.js'), 'utf8');

const MARKUP = '<div id="bootSplash"><p data-boot-text></p><p data-boot-line></p><p data-boot-slow hidden></p><button data-boot-retry hidden></button></div>';

let clock = 0;
let navigations = 0;
const setOnline = (on) => Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => on });

beforeEach(() => {
    clock = 0;
    navigations = 0;
    jest.useFakeTimers();
    jest.spyOn(performance, 'now').mockImplementation(() => clock);
    // jsdom reports location.reload() as "not implemented: navigation": count those
    jest.spyOn(console, 'error').mockImplementation((e) => { if (/navigation/i.test(String(e?.message || e))) navigations++; });
    setOnline(true);
});

afterEach(() => {
    delete window.Capacitor;
    delete window.happaBoot;
    delete window.caches;
    sessionStorage.clear();
    localStorage.clear();
    jest.useRealTimers();
    jest.restoreAllMocks();
});

const run = () => {
    document.body.innerHTML = MARKUP;
    jest.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => { cb(0); return 0; });
    // js/main.js ran (jsdom's page has already loaded)
    window.happaMainRan = true;
    window.eval(SCRIPT);
    return document.getElementById('bootSplash');
};
/** Moves the page clock and the script's timers on by ms. */
const pass = (ms) => {
    for (let i = 0; i < ms; i += 500) {
        clock += 500;
        jest.advanceTimersByTime(500);
    }
};
const note = () => document.querySelector('[data-boot-slow]');
const retry = () => document.querySelector('[data-boot-retry]');

describe('boot splash hand-off (U-25)', () => {
    test('the Android app hears when the start-up screen is drawn', async () => {
        const splashDone = jest.fn().mockResolvedValue(undefined);
        window.Capacitor = { Plugins: { AppShell: { splashDone } } };
        run();
        await Promise.resolve();
        expect(splashDone).toHaveBeenCalledTimes(1);
    });

    test('an older APK without the method, or the web, is left alone', () => {
        window.Capacitor = { Plugins: { AppShell: {} } };
        expect(run).not.toThrow();
        delete window.Capacitor;
        expect(run).not.toThrow();
    });
});

describe('when the start is slow or stuck (D-097)', () => {
    test('plan: slow only after 12 s with no step for 8 s; failed after 30 s with none for 20 s', () => {
        run();
        const { plan } = window.happaBoot;
        expect(plan({ now: 11999, lastStep: 0, errorAt: null })).toBe('wait');
        expect(plan({ now: 12000, lastStep: 0, errorAt: null })).toBe('slow');
        expect(plan({ now: 14000, lastStep: 7000, errorAt: null })).toBe('wait');
        expect(plan({ now: 29999, lastStep: 0, errorAt: null })).toBe('slow');
        expect(plan({ now: 30000, lastStep: 0, errorAt: null })).toBe('fail');
        expect(plan({ now: 40000, lastStep: 25000, errorAt: null })).toBe('slow');
        // An uncaught error fails the start only when no step follows it for 10 s
        expect(plan({ now: 9999, lastStep: 0, errorAt: 0 })).toBe('wait');
        expect(plan({ now: 10000, lastStep: 0, errorAt: 0 })).toBe('fail');
        expect(plan({ now: 10000, lastStep: 1000, errorAt: 0 })).toBe('wait');
    });

    test('mayAutoReload: at most one automatic reload in two minutes', () => {
        run();
        const { mayAutoReload } = window.happaBoot;
        expect(mayAutoReload(0, 1000)).toBe(true);
        expect(mayAutoReload(1000, 1000 + 119999)).toBe(false);
        expect(mayAutoReload(1000, 1000 + 120000)).toBe(true);
        // A clock moved back never allows a loop
        expect(mayAutoReload(50000, 1000)).toBe(false);
    });

    test('a start that keeps moving never shows the slow note; a stuck one does, and a step hides it again', () => {
        run();
        for (let i = 0; i < 4; i++) {
            pass(6000);
            window.happaBoot.progress();
        }
        expect(note().hidden).toBe(true);
        pass(8000);
        expect(note().hidden).toBe(false);
        expect(note().textContent).toMatch(/Slow internet/);
        expect(retry().hidden).toBe(false);
        window.happaBoot.progress();
        expect(note().hidden).toBe(true);
        expect(retry().hidden).toBe(true);
    });

    test('the changing line follows the saved language', () => {
        localStorage.setItem('aadhat.lang', 'hi');
        run();
        const line = document.querySelector('[data-boot-line]');
        pass(1000);
        expect(line.textContent).toBe('');
        pass(2000);
        expect(line.textContent).toBe('आपकी बही खुल रही है…');
        pass(60000);
        expect(line.textContent).toBe('बस थोड़ा और…');
    });

    test('a failed start reloads once; failing again soon after shows Try again', () => {
        let root = run();
        window.happaBoot.fail();
        expect(root.getAttribute('data-boot-state')).toBe('reloading');
        expect(navigations).toBe(1);
        expect(Number(sessionStorage.getItem('happa.bootReload'))).toBeGreaterThan(0);

        // The reloaded page fails too
        root = run();
        pass(31000);
        expect(root.getAttribute('data-boot-state')).toBe('failed');
        expect(navigations).toBe(1);
        expect(note().textContent).toBe('The app did not open.');
        expect(retry().hidden).toBe(false);
    });

    test('this script came after the app code failed to load: by the page load the app code has not run, so the start failed', () => {
        document.body.innerHTML = MARKUP;
        delete window.happaMainRan;
        window.eval(SCRIPT);
        expect(document.getElementById('bootSplash').getAttribute('data-boot-state')).toBe('reloading');
        expect(navigations).toBe(1);
    });
    test('an app file that does not load fails the start at once', () => {
        const root = run();
        const script = document.createElement('script');
        script.src = `${window.location.origin}/js/main.js`;
        document.body.appendChild(script);
        script.dispatchEvent(new Event('error'));
        expect(root.getAttribute('data-boot-state')).toBe('reloading');
    });

    test('Try again after the automatic reload has the service worker fetch the app files again (nothing deleted), then reloads', () => {
        sessionStorage.setItem('happa.bootReload', String(Date.now()));
        const listeners = {};
        const postMessage = jest.fn();
        window.caches = { keys: jest.fn(), delete: jest.fn() };
        Object.defineProperty(window.navigator, 'serviceWorker', { configurable: true, value: {
            controller: { postMessage },
            addEventListener: (type, fn) => { listeners[type] = fn; }
        } });
        try {
            const root = run();
            window.happaBoot.fail();
            retry().click();
            expect(postMessage).toHaveBeenCalledWith({ type: 'REFRESH_APP_FILES' });
            expect(root.getAttribute('data-boot-state')).toBe('reloading');
            expect(navigations).toBe(0);
            listeners.message({ data: { type: 'APP_FILES_REFRESHED' } });
            expect(navigations).toBe(1);
            jest.advanceTimersByTime(30000);
            expect(navigations).toBe(1);
            expect(window.caches.delete).not.toHaveBeenCalled();
        } finally {
            delete window.navigator.serviceWorker;
        }
    });

    test('time in the background does not count as a stuck start', () => {
        const root = run();
        let hidden = false;
        jest.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
        jest.spyOn(document, 'visibilityState', 'get').mockImplementation(() => (hidden ? 'hidden' : 'visible'));
        pass(2000);
        hidden = true;
        pass(60000);
        expect(root.hasAttribute('data-boot-state')).toBe(false);
        hidden = false;
        document.dispatchEvent(new Event('visibilitychange'));
        pass(5000);
        expect(root.hasAttribute('data-boot-state')).toBe(false);
        expect(navigations).toBe(0);
    });

    test('offline it never reloads by itself; it reloads when the phone is back online', () => {
        setOnline(false);
        const root = run();
        pass(31000);
        expect(root.getAttribute('data-boot-state')).toBe('offline');
        expect(note().textContent).toMatch(/No internet/);
        expect(navigations).toBe(0);
        expect(sessionStorage.getItem('happa.bootReload')).toBeNull();
        setOnline(true);
        window.dispatchEvent(new Event('online'));
        expect(navigations).toBe(1);
    });

    test('a finished start does nothing more', () => {
        const root = run();
        window.happaBoot.done();
        pass(60000);
        expect(root.hasAttribute('data-boot-state')).toBe(false);
        expect(navigations).toBe(0);
    });
});

describe('service worker registration waits for the start (D-097)', () => {
    let register;
    beforeEach(() => {
        register = jest.fn().mockResolvedValue(null);
        Object.defineProperty(window.navigator, 'serviceWorker', { configurable: true, value: { register, addEventListener: jest.fn() } });
    });
    afterEach(() => {
        delete window.navigator.serviceWorker;
    });

    test('not while the start-up screen is up; once it is gone', () => {
        document.body.innerHTML = MARKUP;
        window.eval(SW_REGISTER);
        window.dispatchEvent(new Event('load'));
        expect(register).not.toHaveBeenCalled();
        window.dispatchEvent(new Event('happa:boot-done'));
        expect(register).toHaveBeenCalledTimes(1);
        jest.advanceTimersByTime(60000);
        expect(register).toHaveBeenCalledTimes(1);
    });

    test('at the latest 30 s after load, so a start that never finishes still gets a fixed version', () => {
        document.body.innerHTML = MARKUP;
        window.eval(SW_REGISTER);
        window.dispatchEvent(new Event('load'));
        jest.advanceTimersByTime(29999);
        expect(register).not.toHaveBeenCalled();
        jest.advanceTimersByTime(1);
        expect(register).toHaveBeenCalledTimes(1);
    });
});
