// @ts-check
/**
 * @fileoverview The app's own logo on a printed bill when the shop has none (D-124): which icon of
 * the running build to use (its web manifest, so another brand prints its own icon), whether to
 * print it, and the key the converted logo is kept under on this phone. Pure: printer.js loads the
 * icon and converts it with makeLogo().
 * @module utils/app-logo
 */

/**
 * Bump when makeLogo() or the bundled icons change, so phones convert the icon again.
 */
export const APP_LOGO_VERSION = 1;

/** The icon used when the manifest cannot be read: the build's own 512 px icon. */
export const FALLBACK_APP_ICON = 'icons/icon-512.png';

/**
 * The biggest plain ("any" purpose) PNG icon of a web manifest; maskable icons are skipped
 * (their artwork is padded for a crop circle).
 * @param {*} manifest parsed manifest.webmanifest
 * @returns {?string} its src as written, or null
 */
export function appIconSrc(manifest) {
    const icons = Array.isArray(manifest?.icons) ? manifest.icons : [];
    let best = null;
    let bestSize = -1;
    for (const icon of icons) {
        const src = typeof icon?.src === 'string' ? icon.src.trim() : '';
        if (!src) continue;
        const purposes = String(icon.purpose || 'any').split(/\s+/);
        if (!purposes.includes('any')) continue;
        const png = icon.type ? icon.type === 'image/png' : /\.png(?:[?#]|$)/i.test(src);
        if (!png) continue;
        const size = Math.max(0, ...String(icon.sizes || '').split(/\s+/).map((s) => Number(s.split(/x/i)[0]) || 0));
        if (size > bestSize) {
            best = src;
            bestSize = size;
        }
    }
    return best;
}

/**
 * Key of the converted logo kept on this phone: the app (its Android package, one per brand) and
 * the conversion version, so a phone never shows another brand's or an old conversion.
 * @param {{androidPackage?: string, projectId?: string}} identity APP_IDENTITY
 * @returns {string}
 */
export function appLogoCacheKey(identity) {
    return `${identity?.androidPackage || identity?.projectId || 'app'}|v${APP_LOGO_VERSION}`;
}

/**
 * The logo a slip prints with: the shop's uploaded logo always; else the app's logo when the
 * phone's "Print app logo when no shop logo" switch is on and it is ready; else none.
 * @template T
 * @param {?T} shopLogo
 * @param {boolean} appLogoOn
 * @param {?T} appLogo
 * @returns {?T}
 */
export function printLogo(shopLogo, appLogoOn, appLogo) {
    if (shopLogo) return shopLogo;
    return appLogoOn && appLogo ? appLogo : null;
}
