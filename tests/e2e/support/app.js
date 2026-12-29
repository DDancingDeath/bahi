/**
 * Shared fixture: every page records page errors, console errors and any
 * request to production Firebase (none are allowed in emulator mode), and
 * exposes small helpers for logging in and driving the SPA.
 */
const base = require('@playwright/test');
const { USERS, PASSWORD } = require('./emulator');
const APP_VERSION = require('../../../package.json').version;

const test = base.test.extend({
    problems: async ({ page }, use) => {
        const problems = { pageErrors: [], consoleErrors: [], prodRequests: [], where: '' };
        const tag = (text) => (problems.where ? `[${problems.where}] ${text}` : text);
        page.on('pageerror', e => problems.pageErrors.push(tag(String(e.message || e))));
        page.on('console', m => {
            // The service worker is blocked in tests; its registration failure is expected.
            if (m.type() === 'error' && !/service ?worker|\[SW\]/i.test(m.text())) problems.consoleErrors.push(tag(m.text()));
        });
        page.on('request', r => {
            if (/googleapis\.com/.test(r.url()) && !/127\.0\.0\.1|localhost/.test(r.url())) problems.prodRequests.push(r.url());
        });
        page.on('dialog', d => d.accept());
        await use(problems);
        base.expect(problems.prodRequests, 'no request may reach production Firebase').toEqual([]);
    }
});

const isReady = () => {
    const ac = document.getElementById('appContent');
    const ov = document.getElementById('loadingOverlay');
    const au = document.getElementById('authScreen');
    return !!ac && !ac.classList.contains('hidden') && !(ov && ov.classList.contains('active')) && au && au.style.display === 'none';
};

async function openApp(page, { lang = null } = {}) {
    // Keep the one-time "What's new" sheet and the update banner out of the way.
    await page.addInitScript(([version, language]) => {
        localStorage.setItem('aadhat.lastSeenVersion', version);
        localStorage.setItem('aadhat.updateLastCheck', String(Date.now()));
        localStorage.setItem('aadhat.updateDismissedVersion', '999.0.0');
        if (language) localStorage.setItem('aadhat.lang', language);
    }, [APP_VERSION, lang]);
    await page.goto('/?emulator=1', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#loginEmail', { state: 'visible' });
}

async function login(page, role = 'owner', opts = {}) {
    await openApp(page, opts);
    await page.fill('#loginEmail', USERS[role].email);
    await page.fill('#loginPassword', PASSWORD);
    await page.click('#loginForm button[type=submit]');
    if (role !== 'pending') await page.waitForFunction(isReady, null, { timeout: 60000 });
}

/**
 * Opens a route and waits until its page is shown. `pageId` is the page (.tab)
 * the route opens; by default the route's own .tab, else whichever page is active.
 * Some route ids also name a hidden inner element (#rate-trends sits in Insights),
 * so only a .tab element counts as the route's page.
 */
async function showTab(page, tab, pageId = null) {
    await page.evaluate((t) => window.app.nav.showTab(t), tab);
    await page.waitForFunction(([t, want]) => {
        const own = document.getElementById(t);
        const id = want || (own && own.classList.contains('tab') ? t : null);
        const el = document.querySelector('.tab.active');
        return !!el && el.offsetParent !== null && (!id || el.id === id);
    }, [tab, pageId]);
}

/** Resolves when #toast shows text matching re. */
async function expectToast(page, re, timeout = 20000) {
    await base.expect(page.locator('#toast')).toHaveText(re, { timeout });
}

/** Accept the app's own confirm modal if it is open. */
async function confirmModalIfOpen(page) {
    const open = await page.evaluate(() => document.getElementById('modalOverlay')?.classList.contains('active'));
    if (open) await page.click('#modalConfirm');
}

module.exports = { test, expect: base.expect, login, openApp, showTab, expectToast, confirmModalIfOpen };
