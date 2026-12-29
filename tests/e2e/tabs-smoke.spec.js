/**
 * Every page, every role, in English and Hindi; the phone and desktop projects
 * give both sizes (#127). Each page must open for the roles that may see it
 * (and be refused for the rest), show no raw i18n key or broken value, and log
 * no page or console error (e.g. a read the rules refuse).
 */
const { test, expect, login, showTab } = require('./support/app');

const ALL = ['owner', 'manager', 'staff', 'rentMember'];
const OM = ['owner', 'manager'];
const RENTALS = ['owner', 'manager', 'rentMember'];

const sub = (pageId, call) => `#${pageId} [onclick*="${call}"]`;

// route, page (.tab id) it opens, roles that may open it, sub-view buttons clicked when shown.
// alias: an old id that only redirects (checked in English only).
const PAGES = [
    { route: 'day', page: 'day', roles: ALL, clicks: [sub('day', "showSubTab('cash')"), sub('day', "showSubTab('today')")] },
    { route: 'billing', page: 'billing', roles: ALL, clicks: ['#saleModeBtn', '#purchaseModeBtn'] },
    {
        route: 'wholesale-sales', page: 'wholesale-sales', roles: OM,
        clicks: ['history', 'outstanding', 'sales'].map(v => sub('wholesale-sales', `filterTab('${v}'`))
    },
    { route: 'wholesale-history', page: 'wholesale-sales', roles: OM },
    { route: 'expenses', page: 'expenses', roles: ALL, clicks: ['personal', 'business'].map(v => sub('expenses', `filterExpenseTab('${v}'`)) },
    { route: 'rates', page: 'items', roles: ALL },
    { route: 'history', page: 'history', roles: ALL, clicks: ['sale', 'purchase'].map(v => sub('history', `filterHistory('${v}')`)) },
    { route: 'stock', page: 'stock', roles: ALL, clicks: ['adjustment', 'dead', 'current'].map(v => sub('stock', `filterTab('${v}'`)) },
    { route: 'due', page: 'due', roles: ALL, clicks: ['sale', 'purchase'].map(v => sub('due', `filterDue('${v}'`)) },
    { route: 'cash-management', page: 'cash-management', roles: ALL },
    ...['money', 'money-profit', 'money-cash', 'money-spending', 'money-worth'].map(route => ({ route, page: 'money', roles: OM })),
    ...['insights', 'insights-actions', 'insights-items', 'insights-parties', 'insights-seasons', 'insights-trends', 'insights-traffic']
        .map(route => ({ route, page: 'insights', roles: OM })),
    ...['statements', 'statements-day', 'statements-month', 'statements-party', 'statements-item', 'statements-csv']
        .map(route => ({ route, page: 'statements', roles: OM })),
    { route: 'anomalies', page: 'anomalies', roles: OM, clicks: ['patterns', 'list'].map(v => sub('anomalies', `showView('${v}')`)) },
    { route: 'health', page: 'health', roles: OM },
    { route: 'diagnostics', page: 'diagnostics', roles: OM, clicks: ['numbers', 'errors', 'audit'].map(v => sub('diagnostics', `showTab('${v}')`)) },
    { route: 'admin', page: 'admin', roles: ['owner'], clicks: ['data', 'users'].map(v => sub('admin', `showTab('${v}')`)) },
    { route: 'chat', page: 'chat', roles: ALL },
    ...['settings', 'settings-common', 'settings-shop', 'settings-rentals', 'settings-roles'].map(route => ({ route, page: 'settings', roles: ALL })),
    ...[['items', 'items'], ['finance', 'money'], ['reports', 'statements'], ['analytics', 'insights'], ['reports-trends', 'insights'],
        ['reports-traffic', 'insights'], ['rate-trends', 'insights'], ['rates-trends', 'insights'], ['rates-traffic', 'insights'],
        ['settings-aadhat', 'settings'], ['admin-configure', 'settings']]
        .map(([route, page]) => ({ route, page, roles: page === 'items' || page === 'settings' ? ALL : OM, alias: true }))
];

const RENTAL_VIEWS = [
    ['rent, property wise', () => window.app.rentals.setView('properties')],
    ['rent, one property', () => window.app.rentals.openProperty('prop_e2e')],
    ['rent, unit wise', () => window.app.rentals.setView('units')],
    ['tenants', () => window.app.rentals.page('tenants')],
    ['properties', () => window.app.rentals.page('properties')]
];

/** Visible text problems: raw i18n keys, broken values, "staff", and (Hindi) English UI phrases. */
function scanPage(lang) {
    const visible = (el) => !!el && (el.offsetParent !== null || getComputedStyle(el).position === 'fixed');
    const texts = [document.body.innerText];
    document.querySelectorAll('[placeholder], [title], [aria-label]').forEach(el => {
        if (!visible(el)) return;
        ['placeholder', 'title', 'aria-label'].forEach(a => { if (el.getAttribute(a)) texts.push(el.getAttribute(a)); });
    });
    const text = texts.join('\n');
    const out = new Set();
    const grab = (re, label) => {
        for (const m of text.matchAll(re)) {
            const at = m.index;
            out.add(`${label}: "${text.slice(Math.max(0, at - 25), at + m[0].length + 25).replace(/\s+/g, ' ').trim()}"`);
        }
    };
    grab(/\b(?:ui|msg)\.[a-z][a-z0-9_]*\.[a-z0-9_.]+/gi, 'raw key');
    grab(/\bundefined\b|\bNaN\b|\[object Object\]|\bInvalid Date\b/g, 'broken value');
    grab(/\bstaff\b|स्टाफ/gi, 'word "staff"');
    if (lang === 'hi') {
        // Two lowercase English words in a row in the page's own text (not names from the data).
        const active = document.querySelector('.tab.active');
        const pageText = [active?.innerText || '', document.querySelector('.nav-menu')?.innerText || ''].join('\n');
        for (const m of pageText.matchAll(/(?<![\w@.])[a-z]{3,}(?:[ '][a-z]{2,}){1,}(?![\w@])/g)) {
            out.add(`English in Hindi: "${m[0]}"`);
        }
    }
    return [...out];
}

async function settle(page) {
    await page.waitForTimeout(400);
}

for (const lang of ['en', 'hi']) {
    for (const role of ALL) {
        test(`${role} (${lang}): every page opens, translated and without errors`, async ({ page, problems }) => {
            test.setTimeout(240000);
            await login(page, role, { lang });
            if (lang === 'hi') {
                await expect(page.locator('.nav-menu a[onclick*="\'billing\'"]')).toHaveText(/[\u0900-\u097F]/);
            }
            const check = async (label) => {
                problems.where = label;
                await settle(page);
                expect.soft(await page.evaluate(scanPage, lang), `${label}: text`).toEqual([]);
            };
            for (const p of PAGES) {
                if (p.alias && lang !== 'en') continue;
                await test.step(p.route, async () => {
                    problems.where = p.route;
                    if (!p.roles.includes(role)) {
                        await page.evaluate((r) => window.app.nav.showTab(r), p.route);
                        await settle(page);
                        const active = await page.evaluate(() => document.querySelector('.tab.active')?.id);
                        expect.soft(active, `${p.route} is refused for ${role}`).not.toBe(p.page);
                        return;
                    }
                    await showTab(page, p.route, p.page);
                    await check(p.route);
                    for (const sel of p.clicks || []) {
                        const btn = page.locator(sel).first();
                        if (!(await btn.isVisible())) continue;
                        await btn.click();
                        await check(`${p.route} › ${sel}`);
                    }
                });
            }
            await test.step('rentals', async () => {
                if (!RENTALS.includes(role)) {
                    await expect(page.locator('#bizSwitch')).toBeHidden();
                    return;
                }
                problems.where = 'rentals';
                await page.evaluate(() => window.app.business.set('rentals'));
                await page.waitForFunction(() => document.getElementById('rentals')?.offsetParent !== null);
                await expect(page.locator('#rentalsBody')).toContainText('E2E Bhawan');
                await check('rentals › rent');
                for (const [label, go] of RENTAL_VIEWS) {
                    problems.where = `rentals › ${label}`;
                    await page.evaluate(go);
                    await check(`rentals › ${label}`);
                }
                await showTab(page, 'settings-rentals', 'settings');
                await check('rentals › settings');
                await page.evaluate(() => window.app.business.set('shop'));
                await expect(page.locator('body')).not.toHaveClass(/biz-rentals/);
            });
            expect.soft(problems.pageErrors, 'page errors').toEqual([]);
            expect.soft(problems.consoleErrors, 'console errors').toEqual([]);
        });
    }
}

test('owner: Rates has no Trends; old Product traffic link opens Insights › Seasons', async ({ page, problems }) => {
    await login(page, 'owner');
    const nav = await page.locator('.nav-menu').first().textContent();
    expect(nav).toContain('Rates');
    expect(nav).not.toContain('Rate trends');
    await expect(page.locator('#items .rates-subtabs')).toHaveCount(0);
    await expect(page.locator('#insights #rate-trends')).toHaveCount(1);
    await expect(page.locator('#finance, #reports, #analytics')).toHaveCount(0);
    await showTab(page, 'reports-traffic', 'insights');
    await expect(page.locator('#rtTrafficSection')).toBeVisible();
    await showTab(page, 'rate-trends', 'insights');
    await expect(page.locator('#insights .rt-page')).toBeVisible();
    await showTab(page, 'rates', 'items');
    await expect(page.locator('#rtTrafficSection')).toBeHidden();
    expect(problems.pageErrors).toEqual([]);
    expect(problems.consoleErrors).toEqual([]);
});
