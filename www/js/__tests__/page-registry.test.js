/**
 * @fileoverview One page list (D-079): every page is in the menu, the route guard and Roles & access; More keeps its
 * group headings for every role; Rates they can see.
 */
import fs from 'fs';
import path from 'path';
import { PAGES, PAGE_GROUPS, HOSTED_TABS, pageOf } from '../utils/page-registry.js';
import {
    accessFor, billingSeesRateKind, canOpenTab, canSeeRateKind, hiddenPermissionClasses, normalizeRoleAccess, rateKindsFor, PAGE_PERMISSIONS
} from '../utils/role-access.js';
import { AuthManager } from '../auth/authentication.js';
import { AppState } from '../utils/state.js';
import { maskPoints } from '../utils/rate-chart.js';
import { buildCheckContext, evaluateBill } from '../utils/bill-checks.js';
import { personAreas } from '../utils/role-access.js';
import { applyPersonAreas, profileAreas } from '../ui/person-areas.js';
import { NavigationManager } from '../ui/navigation.js';
import { settingsView } from '../utils/settings-sections.js';

const TEMPLATES = path.resolve(__dirname, '../../templates');
const NAV = fs.readFileSync(path.join(TEMPLATES, 'navigation.html'), 'utf8');
const tabOf = (a) => a.getAttribute('data-onclick')?.match(/showTab\('([^']+)'/)?.[1];

describe('the page list (D-079)', () => {
    test('every page element (.tab) is a listed page or opens inside one', () => {
        const ids = fs.readdirSync(TEMPLATES).filter(f => f.endsWith('.html'))
            .flatMap(f => [...fs.readFileSync(path.join(TEMPLATES, f), 'utf8').matchAll(/<div id="([^"]+)" class="tab[ "]/g)].map(m => m[1]));
        expect(ids.length).toBeGreaterThan(15);
        const missing = ids.filter(id => !pageOf(id) && !HOSTED_TABS[id]);
        expect(missing).toEqual([]);
        Object.values(HOSTED_TABS).forEach(host => expect(pageOf(host)).toBeTruthy());
    });

    test('More lists exactly the listed pages, in their groups and order', () => {
        document.body.innerHTML = NAV;
        const groups = [...document.querySelectorAll('.nav-menu:not(.nav-menu-footer) .nav-group')];
        const menu = groups.map(g => [...g.querySelectorAll('a')].map(a => tabOf(a) || `rent:${a.dataset.rentNav}`));
        const listed = PAGE_GROUPS.filter(g => g !== 'setup')
            .map(g => PAGES.filter(p => p.group === g).flatMap(p => (p.rentNav ? p.rentNav.map(r => `rent:${r}`) : [p.id])));
        expect(menu).toEqual(listed);
        expect([...document.querySelectorAll('.nav-menu-footer a')].map(tabOf)).toEqual(PAGES.filter(p => p.group === 'setup').map(p => p.id));
    });

    test('each page has one rule; switches default to today\'s access and guard the route', () => {
        PAGES.forEach(p => expect([p.perm, p.roles, p.rentals].filter(Boolean).length).toBeLessThanOrEqual(1));
        expect(PAGE_PERMISSIONS).toEqual(expect.arrayContaining(['dues', 'expenses', 'stock', 'ask', 'finance', 'analytics', 'reports', 'wholesale', 'recurringBills']));
        ['due', 'expenses', 'stock', 'ask'].forEach(tab => {
            expect(canOpenTab(tab, 'staff')).toBe(true);
            expect(canOpenTab(tab, 'manager')).toBe(true);
        });
        expect(canOpenTab('stock', 'staff', { staff: { stock: false } })).toBe(false);
        expect(canOpenTab('stock', 'owner', { staff: { stock: false } })).toBe(true);
        expect(canOpenTab('workers', 'manager')).toBe(false);
        expect(canOpenTab('workers', 'owner')).toBe(true);
        expect(canOpenTab('money', 'staff')).toBe(false);
        expect(canOpenTab('money', 'manager')).toBe(true);
    });
});

describe('More keeps its group headings for every role (D-079)', () => {
    beforeEach(() => {
        document.body.innerHTML = NAV;
        AppState.settings = AppState.settings || {};
        delete AppState.settings.roleAccess;
    });
    afterEach(() => { AppState.userRole = null; });

    const view = () => [...document.querySelectorAll('.nav-menu:not(.nav-menu-footer) .nav-group:not([data-biz])')].map(g => ({
        title: g.querySelector('.nav-group-title').textContent.trim(),
        shown: !g.hidden && !g.querySelector('.nav-group-title').hidden,
        links: [...g.querySelectorAll('a')].filter(a => !a.hidden).map(tabOf)
    }));

    test('a member sees Daily and Money with their headings and only the permitted pages; Manage goes', () => {
        AppState.userRole = 'staff';
        AuthManager.applyRoleBasedRestrictions();
        expect(view()).toEqual([
            { title: 'Daily', shown: true, links: ['billing', 'day', 'history', 'rates', 'due', 'expenses', 'stock', 'ask'] },
            { title: 'Money', shown: true, links: ['recurring'] },
            { title: 'Manage', shown: false, links: [] }
        ]);
    });

    test('a manager sees every group heading; Crew and Admin stay the owner\'s', () => {
        AppState.userRole = 'manager';
        AuthManager.applyRoleBasedRestrictions();
        const v = view();
        expect(v.every(g => g.shown)).toBe(true);
        expect(v[1].links).toEqual(['money', 'insights', 'statements', 'recurring']);
        expect(v[2].links).toEqual(['anomalies', 'health', 'diagnostics']);
    });

    test('a page switched off leaves its group; Dues stays first of More\'s pages (D-060)', () => {
        AppState.userRole = 'staff';
        AppState.settings.roleAccess = { staff: { recurringBills: false, expenses: false } };
        AuthManager.applyRoleBasedRestrictions();
        const v = view();
        expect(v[0].links.filter(id => !['billing', 'day', 'history', 'rates'].includes(id))).toEqual(['due', 'stock', 'ask']);
        expect(v[1]).toEqual({ title: 'Money', shown: false, links: [] });
    });
});

describe('Rates they can see (D-079)', () => {
    test('defaults keep today: members see retail only, managers all three; the owner always', () => {
        expect(rateKindsFor('staff')).toEqual(['retail']);
        expect(rateKindsFor('manager')).toEqual(['purchase', 'retail', 'wholesale']);
        expect(rateKindsFor('owner', { manager: { purchaseRates: false } })).toEqual(['purchase', 'retail', 'wholesale']);
        expect(hiddenPermissionClasses('manager')).toEqual([expect.stringMatching(/personalExpenses/)]);
    });

    test('Billing follows a kind\'s switch only once the owner changed that kind for the role', () => {
        expect(billingSeesRateKind('purchase', 'staff')).toBe(true);
        const raw = { staff: { wholesaleRates: true, wholesaleRatesChosen: true } };
        expect(billingSeesRateKind('purchase', 'staff', raw)).toBe(true);
        expect(billingSeesRateKind('purchase', 'staff', { staff: { purchaseRatesChosen: true } })).toBe(false);
    });

    test('per role and kind', () => {
        const raw = { staff: { wholesaleRates: true, retailRates: false }, manager: { retailRates: false } };
        expect(['purchase', 'retail', 'wholesale'].map(k => canSeeRateKind(k, 'staff', raw))).toEqual([false, false, true]);
        expect(['purchase', 'retail', 'wholesale'].map(k => canSeeRateKind(k, 'manager', raw))).toEqual([true, false, true]);
        expect(hiddenPermissionClasses('manager', raw)).toContain('no-perm-retailRates');
    });

    test('without purchase rates, profit and stock value go too (they reveal the cost)', () => {
        const a = accessFor('manager', { manager: { purchaseRates: false, profit: true, stockValue: true } });
        expect([a.profit, a.stockValue]).toEqual([false, false]);
        expect(normalizeRoleAccess({ staff: { purchaseRates: true, profit: true } }).staff.profit).toBe(true);
        expect(hiddenPermissionClasses('manager', { manager: { purchaseRates: false } })).toEqual(expect.arrayContaining(['no-perm-profit', 'no-perm-stockValue', 'no-perm-purchaseRates']));
    });

    test('chart points lose a hidden kind\'s rates and the margin; kg stays', () => {
        const p = { actual: { purchase: 20, retail: 25, wholesale: 23 }, set: { purchase: 21, retail: 26, wholesale: 24 }, bills: { purchase: 1, retail: 2, wholesale: 1 },
            sections: { purchase: { kg: 10 }, retail: { kg: 4 }, wholesale: { kg: 3 } }, kgBought: 10, kgSold: 7, sell: 24, margin: 4 };
        const [m] = maskPoints([p], ['purchase']);
        expect([m.actual.purchase, m.set.purchase, m.sections.purchase, m.margin, m.sell]).toEqual([null, null, null, null, null]);
        expect([m.actual.retail, m.kgBought, m.kgSold]).toEqual([25, 10, 7]);
        expect(maskPoints([p], [])[0]).toBe(p);
    });

    test('Billing checks: a role without the kind\'s rates is never told the usual rate or the average cost', () => {
        const items = [{ id: 'w', name: 'Wheat', rates: [20], saleRates: [25], wholesaleRates: [23] }];
        const state = (role, roleAccess) => ({ items, stock: { w: { quantity: 100, rate: 20 } }, userRole: role, settings: { roleAccess } });
        const draft = { kind: 'retail', items: [{ itemId: 'w', name: 'Wheat', rate: 200, qty: 1, total: 200 }] };
        const text = (s) => evaluateBill(draft, buildCheckContext(s, 'retail')).map(i => i.message?.en || i.en || JSON.stringify(i)).join(' | ');
        expect(text(state('manager'))).toMatch(/usual ₹25/);
        const hidden = text(state('manager', { manager: { retailRates: false, retailRatesChosen: true } }));
        expect(hidden).toMatch(/far from the usual rate/);
        expect(hidden).not.toMatch(/₹25/);
        const low = { kind: 'retail', items: [{ itemId: 'w', name: 'Wheat', rate: 18, qty: 1, total: 18 }] };
        const cost = (s) => evaluateBill(low, buildCheckContext(s, 'retail')).filter(i => i.id === 'below-cost').map(i => JSON.stringify(i)).join();
        expect(cost(state('manager'))).toMatch(/average cost/);
        expect(cost(state('manager', { manager: { purchaseRates: false } }))).not.toMatch(/average cost|₹20/);
        // Until the owner chooses a role's rates, Billing keeps every kind's usual rate (as before D-079)
        expect(text(state('staff'))).toMatch(/usual ₹25/);
        const purchase = { kind: 'purchase', items: [{ itemId: 'w', name: 'Wheat', rate: 200, qty: 1, total: 200 }] };
        expect(evaluateBill(purchase, buildCheckContext(state('staff'), 'purchase')).map(i => i.en).join()).toMatch(/usual ₹20\.00/);
        expect(evaluateBill(purchase, buildCheckContext(state('staff', { staff: { purchaseRatesChosen: true } }), 'purchase')).map(i => i.en).join()).not.toMatch(/₹20\.00/);
    });
});

describe('Aadhat and Rentals per person (D-086)', () => {
    const manager = (data) => { AppState.userRole = 'manager'; AppState.profileAreas = profileAreas(data); return applyPersonAreas(); };
    afterEach(() => { AppState.userRole = null; delete AppState.profileAreas; applyPersonAreas(); delete AppState.settings.roleAccess; });

    test('the person\'s own choice wins over the role\'s defaults; null Rentals is off', () => {
        expect(personAreas('manager', profileAreas({}))).toEqual({ aadhat: true, rentals: null });
        expect(personAreas('manager', profileAreas({}), { manager: { rentals: true } })).toEqual({ aadhat: true, rentals: 'manager' });
        expect(personAreas('staff', profileAreas({}), { staff: { rentals: true, aadhat: false } })).toEqual({ aadhat: false, rentals: 'member' });
        expect(personAreas('manager', profileAreas({ rentRole: null }), { manager: { rentals: true } })).toEqual({ aadhat: true, rentals: null });
        expect(personAreas('manager', profileAreas({ aadhat: true }), { manager: { aadhat: false } }).aadhat).toBe(true);
        expect(personAreas('none', profileAreas({ rentRole: 'member' }))).toEqual({ aadhat: false, rentals: 'member' });
        expect(personAreas('owner', profileAreas({ aadhat: false, rentRole: null }))).toEqual({ aadhat: true, rentals: 'owner' });
    });

    test('two managers: one on Aadhat, one on Rentals, each sees and opens only their area', () => {
        AppState.settings = AppState.settings || {};
        const view = () => {
            document.body.innerHTML = NAV + ['billing', 'money', 'settings'].map(id => `<div id="${id}" class="tab"></div>`).join('');
            AuthManager.applyRoleBasedRestrictions();
            return [...document.querySelectorAll('.nav-menu a')].filter(a => !a.hidden && tabOf(a)).map(tabOf);
        };
        manager({ aadhat: true, rentRole: null });
        expect(view()).toEqual(expect.arrayContaining(['billing', 'money', 'settings']));
        expect(NavigationManager.canOpenRoute('billing')).toBe(true);
        expect(settingsView({ userRole: 'manager', rentRole: null, aadhat: true }).rentals.visible).toBe(false);

        manager({ aadhat: false, rentRole: 'manager' });
        expect(view()).toEqual(['settings']);
        expect(NavigationManager.canOpenRoute('billing')).toBe(false);
        expect(NavigationManager.canOpenRoute('money')).toBe(false);
        expect(NavigationManager.canOpenRoute('settings-team')).toBe(true);
        expect(NavigationManager.refusedTabFallback('billing')).toBe('settings');
        const sv = settingsView({ userRole: 'manager', rentRole: 'manager', aadhat: false });
        expect([sv.shop.visible, sv.bar.visible, sv.rentals.visible]).toEqual([false, false, true]);
    });
});
