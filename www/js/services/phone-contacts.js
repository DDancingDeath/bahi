// @ts-check
/**
 * @fileoverview The phone's contacts for "Save to contacts" on the bill forms (D-126), through the
 * @capacitor-community/contacts plugin already in the Android app (`Capacitor.Plugins.Contacts`,
 * READ and WRITE_CONTACTS under one "contacts" permission). Looking a number up never asks for the
 * permission: without it the answer is "unknown". Saving asks then, once. The web has no contacts
 * API, so everything here says "unsupported" there. Numbers stay on the phone: nothing here is
 * logged, counted or sent anywhere.
 * @module services/phone-contacts
 */

import { contactNameMap, newContactInput } from '../utils/bill-send.js';

/** How long the list of numbers read from the contacts is reused. */
const NUMBERS_TTL_MS = 60 * 1000;

/** @type {{at: number, numbers: Promise<Map<string, string>>}|null} */
let cache = null;

/** Test hook. */
export function resetPhoneContacts() {
    cache = null;
}

/** @param {any} [win] the contacts plugin in the Android app, else null */
export function contactsPlugin(win = globalThis) {
    const cap = win?.Capacitor;
    if (!cap?.isNativePlatform?.() || !cap.isPluginAvailable?.('Contacts')) return null;
    const plugin = cap.Plugins?.Contacts;
    return plugin?.createContact && plugin?.getContacts ? plugin : null;
}

/**
 * The contacts permission as it stands, never asking: 'granted', 'denied', 'prompt'…, or '' when unknown.
 * @param {any} plugin
 * @returns {Promise<string>}
 */
export async function contactsPermission(plugin) {
    try {
        return String((await plugin?.checkPermissions?.())?.contacts || '');
    } catch {
        return '';
    }
}

/** @param {any} plugin @returns {Promise<Map<string, string>>} number → contact name */
function numbers(plugin) {
    const now = Date.now();
    if (!cache || now - cache.at > NUMBERS_TTL_MS) {
        const p = Promise.resolve(plugin.getContacts({ projection: { name: true, phones: true } }))
            .then(res => contactNameMap(res?.contacts || []));
        cache = { at: now, numbers: p };
        p.catch(() => { if (cache?.numbers === p) cache = null; });
    }
    return cache.numbers;
}

/**
 * Is this mobile number in the phone's contacts? Only looked up when the permission is already
 * granted; null when it isn't (or the lookup failed), so the tick shows.
 * @param {string} mobile 10 digits
 * @param {any} [win]
 * @returns {Promise<{permission: string, inContacts: boolean|null, contactName: string}>} contactName: the
 *   contact's name when the number is there ('' otherwise)
 */
export async function lookUpNumber(mobile, win = globalThis) {
    const plugin = contactsPlugin(win);
    if (!plugin) return { permission: '', inContacts: null, contactName: '' };
    const permission = await contactsPermission(plugin);
    if (permission !== 'granted') return { permission, inContacts: null, contactName: '' };
    try {
        const known = await numbers(plugin);
        return { permission, inContacts: known.has(mobile), contactName: known.get(mobile) || '' };
    } catch {
        return { permission, inContacts: null, contactName: '' };
    }
}

/**
 * Saves a party's number in the phone's contacts. Asks for the permission when it isn't granted yet;
 * skips a number already there (checked again now).
 * @param {{name: string, mobile: string}} c
 * @param {any} [win]
 * @returns {Promise<'created'|'exists'|'denied'|'unsupported'|'error'>}
 */
export async function saveToContacts({ name, mobile }, win = globalThis) {
    const plugin = contactsPlugin(win);
    if (!plugin || !/^\d{10}$/.test(mobile || '')) return 'unsupported';
    try {
        let permission = await contactsPermission(plugin);
        if (permission !== 'granted') permission = String((await plugin.requestPermissions?.())?.contacts || '');
        if (permission !== 'granted') return 'denied';
        cache = null;
        if ((await numbers(plugin)).has(mobile)) return 'exists';
        await plugin.createContact(newContactInput(name, mobile));
        const known = await numbers(plugin).catch(() => null);
        known?.set(mobile, String(name || '').trim());
        return 'created';
    } catch (err) {
        cache = null;
        if (/permission/i.test(String(/** @type {any} */ (err)?.message || err || ''))) return 'denied';
        // Never the error text: it could carry the number
        console.warn('Save to contacts failed');
        return 'error';
    }
}
