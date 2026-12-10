// Service worker registration + auto-reload on a new version. When a new SW takes
// control (after a deploy), reload so the user sees the new code without a hard refresh.
(function () {
    if (!('serviceWorker' in navigator)) return;
    let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (reloading) return;
        reloading = true;
        console.log('[SW] New service worker took control — reloading for fresh code.');
        window.location.reload();
    });

    // Registering checks for a new version, and a new version downloads every app file again (several MB)
    // and then reloads the page. Started at once, that download shared the phone's connection with the
    // start-up's own reads after every deploy (D-097): register once the start-up screen is gone, or
    // after REGISTER_LATEST_MS at the latest, so a start that never finishes still gets a fixed version.
    const REGISTER_LATEST_MS = 30000;
    let registered = false;
    const registerOnce = () => {
        if (registered) return;
        registered = true;
        register();
    };
    window.addEventListener('load', () => {
        if (!document.getElementById('bootSplash')) {
            registerOnce();
            return;
        }
        window.addEventListener('happa:boot-done', registerOnce, { once: true });
        setTimeout(registerOnce, REGISTER_LATEST_MS);
    });

    function register() {
        let pending;
        try {
            pending = Promise.resolve(navigator.serviceWorker.register('/service-worker.js'));
        } catch (err) {
            pending = Promise.reject(err);
        }
        pending
            .then((registration) => {
                if (!registration) return;
                // Check for updates every time the page becomes visible.
                document.addEventListener('visibilitychange', () => {
                    if (document.visibilityState === 'visible') {
                        registration.update?.()?.catch?.(() => {});
                    }
                });

                // A new SW skips waiting so it activates now, not after every tab closes.
                registration.addEventListener?.('updatefound', () => {
                    const sw = registration.installing;
                    if (!sw) return;
                    sw.addEventListener('statechange', () => {
                        if (sw.state === 'installed' && navigator.serviceWorker.controller) {
                            console.log('[SW] Update installed; activating new version.');
                            try { sw.postMessage({ type: 'SKIP_WAITING' }); } catch (_) {}
                        }
                    });
                });
            })
            .catch(err => console.warn('[SW] Registration failed:', err));
    }
})();
