/**
 * @fileoverview "What's new" sheet, Android soft-update banner and app sharing.
 * Everything here is best-effort: failures are logged and never block the app.
 * @module modules/app-updates
 */

import { APP_VERSION } from '../version.js';
import { UIManager, buildSheet } from '../ui/ui-manager.js';
import { openExternal } from '../utils/open-external.js';
import { icon } from '../ui/icons.js';
import { getLang, t, LANG_CHANGE_EVENT } from '../i18n/index.js';
import {
    APP_NAME, DOWNLOAD_PAGE_URL, LATEST_RELEASE_API,
    buildShareMessage, findRelease, formatVersion, shouldCheckForUpdate, updateToOffer,
    whatsAppShareUrl, whatsNewToShow, whatsNewContent, WHATS_NEW_LABELS
} from '../utils/release-info.js';

const KEYS = {
    lastSeen: 'aadhat.lastSeenVersion',
    lastCheck: 'aadhat.updateLastCheck',
    latestTag: 'aadhat.updateLatestTag',
    dismissed: 'aadhat.updateDismissedVersion',
    snoozedUntil: 'aadhat.updateSnoozedUntil'
};

/** "Later" on the update card hides it for a day. */
const SNOOZE_MS = 24 * 60 * 60 * 1000;

const store = {
    get(key) { try { return localStorage.getItem(key); } catch (_) { return null; } },
    set(key, value) { try { localStorage.setItem(key, String(value)); } catch (_) { /* storage full/blocked */ } }
};

function isNative() {
    return Boolean(window.Capacitor?.isNativePlatform?.());
}

/** The APK's versionName (its release tag, e.g. 1.0.0-rc11); the bundled web version if unknown. */
async function installedVersion() {
    return (await nativeVersion()) || APP_VERSION;
}

/** In the Android app: the APK's versionName as a version (e.g. 1.0.0-rc31); null on the web, a dev APK or unknown. */
async function nativeVersion() {
    if (!isNative()) return null;
    try {
        return formatVersion((await window.Capacitor?.Plugins?.App?.getInfo?.())?.version);
    } catch (_) {
        return null;
    }
}

function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
}

let changelogPromise = null;

export class AppUpdatesManager {
    static get appVersion() {
        return APP_VERSION;
    }

    /** UPDATE-GATE: the installed APK's version (Android), null on the web or a dev APK. */
    static installedAppVersion() {
        return nativeVersion();
    }

    /** Fetches changelog.json (bypassing the HTTP cache; the SW serves it network-first). */
    static loadChangelog() {
        if (!changelogPromise) {
            changelogPromise = fetch('changelog.json', { cache: 'no-cache' })
                .then((res) => (res.ok ? res.json() : null))
                .catch(() => null)
                .then((data) => {
                    if (!data) changelogPromise = null;
                    return data;
                });
        }
        return changelogPromise;
    }

    /** Called once the main UI is visible. Non-blocking. */
    static onAppReady() {
        setTimeout(() => {
            this.maybeShowWhatsNew().catch((e) => console.warn('[updates] whats-new failed:', e));
            this.checkForAndroidUpdate().catch((e) => console.warn('[updates] update check failed:', e));
        }, 800);
    }

    static async maybeShowWhatsNew() {
        const changelog = await this.loadChangelog();
        const release = whatsNewToShow(changelog, APP_VERSION, store.get(KEYS.lastSeen));
        if (release) this.renderWhatsNew(release);
    }

    /** Settings → "What's new": reopen the notes for the running version. */
    static async showWhatsNew() {
        const changelog = await this.loadChangelog();
        const release = findRelease(changelog, APP_VERSION) || changelog?.releases?.[0];
        if (!release) {
            UIManager.showToast(t('msg.updates.could_not_load_release_notes'));
            return;
        }
        this.renderWhatsNew(release);
    }

    static renderWhatsNew(release) {
        const open = document.getElementById('whatsNewSheet');
        if (open) {
            UIManager.closeSheet(open);
            open.remove();
        }
        const { overlay: backdrop, box: sheet, title, body, footer } = buildSheet({ labelId: 'whatsNewTitle', title: '', className: 'page-sheet' });
        backdrop.id = 'whatsNewSheet';

        // Changelog text is only ever set via textContent (never innerHTML), so it cannot inject markup.
        // The sheet follows the app language (#143); it has no language switch of its own.
        const versionLine = el('p', 'tone-muted');
        const fallbackNote = el('p', 'notice warn');
        fallbackNote.setAttribute('role', 'note');
        const list = el('ul', 'whats-new-notes');
        const close = el('button', 'btn btn-primary');
        close.type = 'button';
        close.dataset.dismiss = '';
        body.append(versionLine, fallbackNote, list);
        footer.appendChild(close);

        const render = (storedLang) => {
            const { lang, notesLang, notes, fellBack } = whatsNewContent(release, storedLang);
            const labels = WHATS_NEW_LABELS[lang];
            sheet.lang = lang;
            title.textContent = labels.title;
            versionLine.textContent = labels.version(release.version);
            fallbackNote.textContent = fellBack ? labels.fallback : '';
            fallbackNote.hidden = !fellBack;
            list.lang = notesLang;
            list.replaceChildren(...notes.map((note) => el('li', '', note)));
            close.textContent = labels.close;
        };
        render(getLang());
        const onLangChange = (e) => render(e.detail?.lang || getLang());
        window.addEventListener(LANG_CHANGE_EVENT, onLangChange);

        const dismiss = () => {
            store.set(KEYS.lastSeen, APP_VERSION);
            window.removeEventListener(LANG_CHANGE_EVENT, onLangChange);
            UIManager.closeSheet(backdrop);
            backdrop.remove();
        };
        close.addEventListener('click', dismiss);

        document.body.appendChild(backdrop);
        UIManager.openSheet(backdrop, { focus: close });
    }

    /** Android only: offer a newer APK published on GitHub Releases. */
    static async checkForAndroidUpdate(now = Date.now()) {
        if (!isNative()) return;
        let latestTag = store.get(KEYS.latestTag);
        if (shouldCheckForUpdate(store.get(KEYS.lastCheck), now)) {
            try {
                const res = await fetch(LATEST_RELEASE_API, { headers: { Accept: 'application/vnd.github+json' } });
                if (res.ok) {
                    const data = await res.json();
                    if (typeof data?.tag_name === 'string') {
                        latestTag = data.tag_name;
                        store.set(KEYS.latestTag, latestTag);
                    }
                }
                store.set(KEYS.lastCheck, now);
            } catch (_) {
                // Offline / rate limited: try again next start.
            }
        }
        const version = updateToOffer(await installedVersion(), latestTag, store.get(KEYS.dismissed));
        this.offeredVersion = version || null;
        if (version && !(Number(store.get(KEYS.snoozedUntil)) > now)) this.renderUpdateBanner(version);
        this.renderSettings();
    }

    /**
     * The update card: at the top of Today, in the page (never over Billing's controls). Download opens the
     * download page (install steps, Play Protect help, then the APK); Later hides it for a day; × skips this version.
     * Settings › Updates shows the offer too.
     */
    static renderUpdateBanner(version) {
        document.getElementById('appUpdateBanner')?.remove();
        const host = document.querySelector('#day .day-container');
        if (!host) return;
        const banner = el('div', 'notice info app-update');
        banner.id = 'appUpdateBanner';
        banner.setAttribute('role', 'status');

        const text = el('div', 'app-update-text');
        text.appendChild(el('strong', '', t('ui.updates.available', { version })));
        banner.appendChild(text);

        const actions = el('div', 'notice-actions');
        const download = el('button', 'btn btn-sm btn-primary', t('ui.updates.download'));
        download.type = 'button';
        download.addEventListener('click', () => this.openExternal(DOWNLOAD_PAGE_URL));
        const later = el('button', 'btn btn-sm btn-ghost', t('ui.updates.later'));
        later.type = 'button';
        later.addEventListener('click', () => {
            store.set(KEYS.snoozedUntil, Date.now() + SNOOZE_MS);
            banner.remove();
        });
        const close = el('button', 'btn btn-sm btn-ghost btn-icon');
        close.type = 'button';
        close.innerHTML = icon('x');
        close.setAttribute('aria-label', t('ui.updates.dismiss'));
        close.addEventListener('click', () => {
            store.set(KEYS.dismissed, version);
            this.offeredVersion = null;
            banner.remove();
            this.renderSettings();
        });
        actions.append(download, later, close);
        banner.appendChild(actions);
        host.prepend(banner);
    }

    /** Opens a URL outside the app (system browser / WhatsApp on Android). */
    static openExternal(url) {
        openExternal(url);
    }

    static async getShareMessage() {
        const changelog = await this.loadChangelog();
        const release = findRelease(changelog, APP_VERSION) || changelog?.releases?.[0] || { version: APP_VERSION };
        return buildShareMessage(release, DOWNLOAD_PAGE_URL, getLang());
    }

    static async shareOnWhatsApp() {
        this.openExternal(whatsAppShareUrl(await this.getShareMessage()));
    }

    static canNativeShare() {
        return typeof navigator !== 'undefined' && typeof navigator.share === 'function';
    }

    static async shareNative() {
        if (!this.canNativeShare()) {
            await this.shareOnWhatsApp();
            return;
        }
        try {
            await navigator.share({ title: APP_NAME, text: await this.getShareMessage() });
        } catch (e) {
            if (e?.name !== 'AbortError') UIManager.showToast(t('msg.updates.share_failed'));
        }
    }

    static openDownloadPage() {
        this.openExternal(DOWNLOAD_PAGE_URL);
    }

    /** Settings › Updates: the app version (the APK's own in the app), the web build, the update offer; hides unsupported buttons. */
    static renderSettings() {
        const versionText = document.getElementById('appVersionText');
        if (versionText) {
            versionText.textContent = APP_VERSION;
            if (isNative()) {
                Promise.resolve(window.Capacitor?.Plugins?.App?.getInfo?.()).then((info) => {
                    const v = formatVersion(info?.version);
                    if (v) versionText.textContent = info?.build ? `${v} (${info.build})` : v;
                }).catch(() => { /* no App plugin: the bundled version stays */ });
            }
        }
        const webText = document.getElementById('appWebVersionText');
        if (webText) {
            const build = typeof window !== 'undefined' ? String(window.__AADHAT_BUILD__ || '').split('-')[0] : '';
            webText.textContent = build || '-';
        }
        const offer = document.getElementById('appUpdateOffer');
        if (offer) {
            offer.hidden = !this.offeredVersion;
            offer.textContent = this.offeredVersion ? t('ui.updates.available', { version: this.offeredVersion }) : '';
        }
        const nativeShareBtn = document.getElementById('shareAppNativeBtn');
        if (nativeShareBtn) {
            nativeShareBtn.hidden = !this.canNativeShare();
            nativeShareBtn.style.display = this.canNativeShare() ? '' : 'none';
        }
    }
}
