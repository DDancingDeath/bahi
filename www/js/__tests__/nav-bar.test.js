/** Settings › Bottom bar (D-080): the saved order, the access filter, reset and the shop default. */
import fs from 'fs';
import path from 'path';
import { DEFAULT_BAR, encodeNavBar, moveInBar, parseNavBar, resolveNavBar } from '../utils/nav-bar.js';
import { NavBarManager } from '../ui/nav-bar.js';
import { BottomNav, swipeTarget } from '../ui/bottom-nav.js';
import { AppState } from '../utils/state.js';

const read = (f) => fs.readFileSync(path.resolve(__dirname, '../../templates', f), 'utf8');
const NAV = read('navigation.html');
const SETTINGS = read('settings.html');

const barIds = () => [...document.querySelectorAll('.bottom-nav-item[data-tab]')].map(a => a.dataset.tab);
const menuBar = () => [...document.querySelectorAll('.nav-group:not([data-biz]) a[data-bar]')].map(a => a.getAttribute('data-onclick').match(/showTab\('([^']+)'/)[1]);
const rows = () => [...document.querySelectorAll('#navBarList li[data-id]')].map(li => li.dataset.id);

describe('which pages are on the bar', () => {
    test('the person\'s saved order wins; without one the shop default, else Billing · Today · History · Items', () => {
        expect(resolveNavBar({})).toEqual([...DEFAULT_BAR]);
        expect(resolveNavBar({ shopDefault: 'due,billing,day,stock' })).toEqual(['due', 'billing', 'day', 'stock']);
        expect(resolveNavBar({ own: 'money,billing', shopDefault: 'due,billing,day,stock' })).toEqual(['money', 'billing']);
    });

    test('a page the person may no longer open is dropped and its slot filled from the defaults', () => {
        const member = (id) => !['money', 'insights', 'admin'].includes(id);
        expect(resolveNavBar({ own: 'money,day,history,insights', canOpen: member })).toEqual(['day', 'history', 'billing', 'items']);
        expect(resolveNavBar({ own: 'money,stock', shopDefault: 'due,day', canOpen: member })).toEqual(['stock', 'due']);
    });

    test('stored text: known pages only, no repeats, at most 4', () => {
        expect(parseNavBar('day,day,nope,history,items,due,stock')).toEqual(['day', 'history', 'items', 'due']);
        expect(parseNavBar('')).toBeNull();
        expect(parseNavBar(42)).toBeNull();
        expect(encodeNavBar(['stock', 'billing'])).toBe('stock,billing');
        expect(moveInBar(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b']);
        expect(moveInBar(['a', 'b'], 1, 2)).toEqual(['a', 'b']);
    });
});

describe('the bar, the menu and Settings', () => {
    let saveOwn;
    let saveShop;
    beforeEach(() => {
        jest.useFakeTimers();
        document.body.innerHTML = `${NAV}<div id="appContent">${SETTINGS}</div>`;
        AppState.currentUser = { uid: 'u1' };
        AppState.userRole = 'staff';
        AppState.settings = {};
        NavBarManager.own = null;
        NavBarManager.shopDefault = null;
        saveOwn = jest.fn(() => Promise.resolve());
        saveShop = jest.fn(() => Promise.resolve());
        NavBarManager.homes = null;
        NavBarManager.init({ saveOwn, saveShop });
    });
    afterEach(() => jest.useRealTimers());

    test('the saved order renders on the bar (More last), first in the menu, and swipes follow it', () => {
        NavBarManager.own = 'stock,billing,due';
        NavBarManager.apply();
        expect(barIds()).toEqual(['stock', 'billing', 'due', 'more']);
        const stock = document.querySelector('.bottom-nav-item[data-tab="stock"]');
        expect(stock.getAttribute('data-onclick')).toBe("nav.showTab('stock', event)");
        expect(stock.querySelector('use').getAttribute('href')).toBe('#i-box');
        expect(menuBar()).toEqual(['stock', 'billing', 'due']);
        const daily = [...document.querySelector('.nav-group').querySelectorAll('a')].slice(0, 3);
        expect(daily.map(a => a.hasAttribute('data-bar'))).toEqual([true, true, true]);
        expect(swipeTarget('billing', -120, 0, BottomNav.tabs)).toBe('due');
        BottomNav.markActive('day');
        expect(document.querySelector('.bottom-nav-item.active').dataset.tab).toBe('more');
        // Back to the default: the menu is the template's again
        NavBarManager.own = null;
        NavBarManager.apply();
        expect(barIds()).toEqual([...DEFAULT_BAR, 'more']);
        expect(menuBar()).toEqual(['billing', 'day', 'history', 'rates']);
        expect(document.querySelector('.nav-menu a[data-onclick*="showTab(\'stock\'"]').parentElement.querySelector('a[data-onclick*="showTab(\'expenses\'"]')).not.toBeNull();
    });

    test('a member loses Money: it leaves the bar and the slot is filled', () => {
        AppState.userRole = 'manager';
        NavBarManager.own = 'money,day';
        NavBarManager.apply();
        expect(barIds()).toEqual(['money', 'day', 'more']);
        AppState.settings = { roleAccess: { manager: { finance: false } } };
        NavBarManager.apply();
        expect(barIds()).toEqual(['day', 'billing', 'more']);
        expect(rows()).toEqual(['day', 'billing']);
    });

    test('Settings: ▲▼, remove and add change the bar and save once on the profile', () => {
        NavBarManager.apply();
        expect(rows()).toEqual([...DEFAULT_BAR]);
        expect(document.querySelector('#navBarList li:last-child').textContent).toContain('More');
        expect(document.getElementById('navBarAdd').disabled).toBe(true);
        NavBarManager.move(3, -1);
        NavBarManager.move(2, -1);
        expect(rows()).toEqual(['billing', 'items', 'day', 'history']);
        expect(barIds()).toEqual(['billing', 'items', 'day', 'history', 'more']);
        NavBarManager.remove(0);
        expect(document.getElementById('navBarAdd').disabled).toBe(false);
        NavBarManager.openPicker();
        const picks = [...document.querySelectorAll('#navBarPickList button')].map(b => b.getAttribute('data-onclick'));
        expect(picks).toContain("navBar.add('billing')");
        // Members don't see Money, admin pages or Crew
        expect(picks.some(p => /money|admin|workers/.test(p))).toBe(false);
        NavBarManager.add('stock');
        NavBarManager.add('stock');
        expect(rows()).toEqual(['items', 'day', 'history', 'stock']);
        expect(saveOwn).not.toHaveBeenCalled();
        jest.runAllTimers();
        expect(saveOwn).toHaveBeenCalledTimes(1);
        expect(saveOwn).toHaveBeenCalledWith('u1', 'items,day,history,stock');
    });

    test('Reset to default removes the person\'s own bar: the shop default shows', () => {
        NavBarManager.shopDefault = 'due,day';
        NavBarManager.own = 'stock,billing';
        NavBarManager.apply();
        NavBarManager.reset();
        expect(saveOwn).toHaveBeenCalledWith('u1', null);
        expect(NavBarManager.own).toBeNull();
        expect(barIds()).toEqual(['due', 'day', 'more']);
    });

    test('Set as shop default: the owner only; it becomes the bar of everyone without their own', async () => {
        NavBarManager.apply();
        expect(document.getElementById('navBarShopDefault').hidden).toBe(true);
        await NavBarManager.setShopDefault();
        expect(saveShop).not.toHaveBeenCalled();
        AppState.userRole = 'owner';
        NavBarManager.own = 'money,billing,day';
        NavBarManager.apply();
        expect(document.getElementById('navBarShopDefault').hidden).toBe(false);
        await NavBarManager.setShopDefault();
        expect(saveShop).toHaveBeenCalledWith('money,billing,day');
        expect(NavBarManager.shopDefault).toBe('money,billing,day');
        // A member without their own bar gets it, without the pages they may not open
        AppState.userRole = 'staff';
        NavBarManager.own = null;
        NavBarManager.apply();
        expect(barIds()).toEqual(['billing', 'day', 'history', 'more']);
    });
});
