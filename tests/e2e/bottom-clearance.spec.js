/**
 * Nothing at a page's end hides under the phone's fixed bars: on every page and sub-tab, scrolled to the bottom, the
 * last visible line of the page (Money's "Some numbers don't add up", Insights' check line, Statements' WhatsApp /
 * Print / CSV row) ends above the bottom tab bar and above Billing's Save row. Phone sizes 360×800 and 412×915, with
 * and without a home-indicator inset (env(safe-area-inset-bottom)). The room comes from one rule: .tab's
 * padding-bottom: var(--tab-end) (variables.css).
 */
const { test, expect, login, settle } = require('./support/app');
const { seed } = require('./support/seed');

// showTabFromNav draws a page's default sub-tab in a setTimeout of 100 ms
const NAV_TIMER_MS = 100;

// name, route (nav.showTab) and/or act (JS run after), the .tab that must show
const PAGES = [
    { name: 'Today', route: 'day', act: "window.app.day.showSubTab('today')", page: 'day' },
    { name: 'Today › Cash', route: 'day', act: "window.app.day.showSubTab('cash')", page: 'day' },
    { name: 'Billing › Purchase', route: 'billing', page: 'billing' },
    { name: 'Billing › Retail sale', route: 'billing', act: "window.app.billing.switchMode('sale', { currentTarget: document.getElementById('saleModeBtn') })", page: 'billing' },
    { name: 'Wholesale › Sale', route: 'wholesale-sales', page: 'wholesale-sales' },
    { name: 'History › Purchase', route: 'history', act: "window.app.history.filterHistory('purchase')", page: 'history' },
    { name: 'History › Sale', route: 'history', act: "window.app.history.filterHistory('sale')", page: 'history' },
    { name: 'Dues › Purchase', route: 'due', act: "window.app.outstanding.filterDue('purchase', { target: document.querySelector('#due .filter-purchase') })", page: 'due' },
    { name: 'Dues › Sale', route: 'due', act: "window.app.outstanding.filterDue('sale', { target: document.querySelector('#due .filter-sale') })", page: 'due' },
    { name: 'Dues › Wholesale', route: 'wholesale-outstanding', page: 'due' },
    { name: 'Expenses › Business', route: 'expenses', page: 'expenses' },
    { name: 'Expenses › Personal', route: 'expenses', act: "window.app.expenses.filterExpenseTab('personal')", page: 'expenses' },
    { name: 'Items & rates', route: 'rates', page: 'items' },
    { name: 'Stock › Current', route: 'stock', page: 'stock' },
    { name: 'Stock › Not selling', route: 'stock', act: "window.app.stock.filterTab('dead')", page: 'stock' },
    { name: 'Stock › Adjustment', route: 'stock', act: "window.app.stock.filterTab('adjustment')", page: 'stock' },
    { name: 'Money › Profit', route: 'money-profit', page: 'money' },
    { name: 'Money › Spending', route: 'money-spending', page: 'money' },
    { name: 'Money › Worth', route: 'money-worth', page: 'money' },
    { name: 'Money › Labour', route: 'money-labour', page: 'money' },
    { name: 'Insights › To do', route: 'insights-actions', page: 'insights' },
    { name: 'Insights › Items', route: 'insights-items', page: 'insights' },
    { name: 'Insights › Parties', route: 'insights-parties', page: 'insights' },
    { name: 'Insights › Seasons', route: 'insights-seasons', page: 'insights' },
    { name: 'Insights › Trends', route: 'insights-trends', page: 'insights' },
    { name: 'Insights › Product traffic', route: 'insights-traffic', page: 'insights' },
    { name: 'Statements', route: 'statements', page: 'statements' },
    { name: 'Statements › Day', route: 'statements-day', page: 'statements' },
    { name: 'Statements › Month', route: 'statements-month', page: 'statements' },
    { name: 'Statements › FY', route: 'statements-fy', page: 'statements' },
    { name: 'Statements › Party', route: 'statements-party', page: 'statements' },
    { name: 'Statements › Item', route: 'statements-item', page: 'statements' },
    { name: 'Statements › CSV', route: 'statements-csv', page: 'statements' },
    { name: 'Statements › Accountant CSV', route: 'statements-accountant', page: 'statements' },
    { name: 'Ask', route: 'ask', page: 'ask' },
    { name: 'Anomalies › List', route: 'anomalies', page: 'anomalies' },
    { name: 'Anomalies › Patterns', route: 'anomalies', act: "window.app.anomalies.showView('patterns')", page: 'anomalies' },
    { name: 'App health', route: 'health', page: 'health' },
    { name: 'Workers', route: 'workers', page: 'workers' },
    { name: 'Recurring bills', route: 'recurring', page: 'recurring' },
    { name: 'Admin › Users', route: 'admin', act: "window.app.admin.showTab('users')", page: 'admin' },
    { name: 'Admin › Data', route: 'admin', act: "window.app.admin.showTab('data')", page: 'admin' },
    { name: 'Diagnostics › Number checks', route: 'diagnostics', act: "window.app.diagnostics.showTab('numbers')", page: 'diagnostics' },
    { name: 'Diagnostics › Errors', route: 'diagnostics', act: "window.app.diagnostics.showTab('errors')", page: 'diagnostics' },
    { name: 'Diagnostics › Audit', route: 'diagnostics', act: "window.app.diagnostics.showTab('audit')", page: 'diagnostics' },
    { name: 'Settings', route: 'settings-common', page: 'settings' },
    { name: 'Settings › Appearance', route: 'settings-appearance', page: 'settings' },
    { name: 'Settings › Appearance, previewing a theme', act: "window.app.settings.previewTheme('classic')", page: 'settings', expect: '#themePreviewBar' },
    { name: 'Settings › Printing & receipts', route: 'settings-printing', page: 'settings' },
    { name: 'Settings › Billing tools', route: 'settings-billing', page: 'settings' },
    { name: 'Settings › Help & about', route: 'settings-help', page: 'settings' },
    { name: 'Settings › Aadhat', route: 'settings-shop', page: 'settings' },
    { name: 'Settings › Rentals', route: 'settings-rentals', page: 'settings' },
    { name: 'Settings › Team', route: 'settings-roles', page: 'settings' },
    { name: 'Rentals › This month', act: "window.app.rentals.open('rent')", page: 'rentals' },
    { name: 'Rentals › Tenants', act: "window.app.rentals.page('tenants')", page: 'rentals' },
    { name: 'Rentals › Properties', act: "window.app.rentals.page('properties')", page: 'rentals' },
    { name: 'Rentals › Reports', act: "window.app.rentals.page('reports')", page: 'rentals' },
    { name: 'Back to Aadhat › Today', act: "(async () => { await window.app.business.set('shop'); await new Promise(r => setTimeout(r, 600)); await window.app.nav.showTab('day'); })()", page: 'day' }
];

/**
 * In the page: scrolls the active page (and any scroll box inside it) to the end, then returns what still ends
 * below the top of the fixed bars at the bottom of the screen (the tab bar, Billing's Save row, a theme preview's bar).
 */
function hiddenAtEnd() {
    const tab = document.querySelector('.tab.active');
    if (!tab) return { error: 'no active page' };
    const shown = (el) => { const cs = getComputedStyle(el); return cs.display !== 'none' && cs.visibility !== 'hidden' && el.getClientRects().length > 0; };
    const fixed = (el) => { for (let e = el; e && e !== document.body; e = e.parentElement) if (getComputedStyle(e).position === 'fixed') return true; return false; };
    // Chromium still gives a closed <details>' content boxes
    const folded = (el) => {
        for (let d = el.closest('details:not([open])'); d; d = d.parentElement && d.parentElement.closest('details:not([open])')) {
            const s = el.closest('summary');
            if (!s || s.parentElement !== d) return true;
        }
        return false;
    };
    const bars = [document.getElementById('bottomNav'), document.getElementById('themePreviewBar'), ...tab.querySelectorAll('*')]
        .filter(el => el && shown(el) && getComputedStyle(el).position === 'fixed')
        .map(el => el.getBoundingClientRect())
        .filter(r => r.height > 0 && r.width > 0 && r.top > innerHeight / 2);
    const limit = Math.min(innerHeight, ...bars.map(r => r.top));
    const out = [];
    for (const el of tab.querySelectorAll('*')) {
        if (!shown(el) || fixed(el)) continue;
        const cs = getComputedStyle(el);
        if (/(auto|scroll)/.test(cs.overflowY) && el.scrollHeight > el.clientHeight + 1) el.scrollTop = el.scrollHeight;
    }
    tab.style.scrollBehavior = 'auto';
    tab.scrollTop = tab.scrollHeight;
    document.documentElement.style.scrollBehavior = 'auto';
    window.scrollTo(0, document.scrollingElement.scrollHeight);
    for (const el of tab.querySelectorAll('*')) {
        if (el.children.length || !shown(el) || fixed(el) || folded(el) || getComputedStyle(el).clipPath !== 'none') continue;
        let r = el.getBoundingClientRect();
        let top = r.top, bottom = r.bottom;
        for (let a = el.parentElement; a && a !== tab; a = a.parentElement) {
            const cs = getComputedStyle(a);
            if (cs.overflowY !== 'visible' || cs.overflowX !== 'visible') {
                const ar = a.getBoundingClientRect();
                top = Math.max(top, ar.top); bottom = Math.min(bottom, ar.bottom);
            }
        }
        if (bottom - top < 1 || r.width < 1) continue;
        if (bottom > limit + 0.5) {
            const name = el.id ? `#${el.id}` : `${el.tagName.toLowerCase()}${el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).join('.') : ''}`;
            out.push(`${name} "${(el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 40)}" ends at ${Math.round(bottom)}, bars start at ${Math.round(limit)}`);
        }
    }
    if (out.length) out.unshift(`page box ${tab.clientHeight}px, content ${tab.scrollHeight}px, scrolled ${Math.round(tab.scrollTop)}px; window scrolled ${Math.round(scrollY)}px`);
    return { hidden: out.slice(0, 6), limit, bars: bars.length };
}

const SIZES = [{ width: 360, height: 800 }, { width: 412, height: 915 }];
const INSETS = [0, 34];

for (const size of SIZES) {
    for (const inset of INSETS) {
        test(`${size.width}×${size.height}, bottom inset ${inset}px: every page ends above the bottom bars`, async ({ page, problems }, testInfo) => {
            test.skip(testInfo.project.name !== 'phone', 'the bottom tab bar is the phone layout');
            test.setTimeout(300000);
            await seed();
            await page.setViewportSize(size);
            if (inset) {
                const cdp = await page.context().newCDPSession(page);
                await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 0, left: 0, right: 0, bottom: inset } });
            }
            await login(page, 'owner');
            if (inset) {
                // The inset reaches the CSS: the tab bar grows by it
                const pad = await page.evaluate(() => getComputedStyle(document.getElementById('bottomNav')).paddingBottom);
                expect(pad).toBe(`${inset}px`);
            }
            const problemsFound = [];
            for (const p of PAGES) {
                await test.step(p.name, async () => {
                    if (p.route) await page.evaluate(`(async () => { await window.app.nav.showTab(${JSON.stringify(p.route)}); await new Promise(r => setTimeout(r, ${NAV_TIMER_MS})); })()`);
                    if (p.act) await page.evaluate(`(async () => { await (${p.act}); await new Promise(r => setTimeout(r, ${NAV_TIMER_MS})); })()`);
                    await expect.poll(() => page.evaluate(() => document.querySelector('.tab.active')?.id || null), { message: `${p.name} shows #${p.page}` }).toBe(p.page);
                    if (p.expect) await expect(page.locator(p.expect)).toBeVisible();
                    await settle(page);
                    const found = await page.evaluate(hiddenAtEnd);
                    expect(found.error).toBeUndefined();
                    expect(found.bars, `${p.name}: the tab bar shows`).toBeGreaterThan(0);
                    await page.waitForTimeout(50);
                    const again = await page.evaluate(hiddenAtEnd);
                    again.hidden.forEach(h => problemsFound.push(`${p.name}: ${h}`));
                });
            }
            expect(problemsFound).toEqual([]);
        });
    }
}
