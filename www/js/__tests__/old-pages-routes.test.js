/**
 * @fileoverview Redesign phase 5: Finance, Reports and Analytics are gone. Their ids
 * (and every old Trends / Product traffic id from Rates and Reports) open the new
 * pages, Trends and Product traffic live in Insights › Seasons for owner/manager,
 * and rate-trends code still loads only when one of them opens.
 */
const fs = require('fs');
const path = require('path');
import { NavigationManager, resolveRoute } from '../ui/navigation.js';
import { UIManager } from '../ui/ui-manager.js';
import { AppState } from '../utils/state.js';
import { OutstandingManager } from '../modules/outstanding.js';
import en from '../i18n/en.js';

const WWW = path.join(__dirname, '..', '..');
const read = (rel) => fs.readFileSync(path.join(WWW, rel), 'utf8');

// The real window.app from main.js, so a handler the pages call but main.js never registers fails here.
beforeAll(async () => {
    jest.spyOn(console, 'log').mockImplementation(() => {});
    await import('../main.js');
});

let toast;
beforeEach(() => {
    jest.useFakeTimers();
    toast = jest.spyOn(UIManager, 'showToast').mockImplementation(() => {});
    jest.spyOn(UIManager, 'hapticFeedback').mockImplementation(() => {});
    AppState.userRole = 'owner';
    AppState.settings = {};
    document.body.innerHTML = `
        <div class="side-nav"><nav class="nav-menu">
            <a href="#" data-onclick="nav.showTab('billing', event)">Billing</a>
            <a href="#" data-onclick="nav.showTab('money', event)">Money</a>
            <a href="#" data-onclick="nav.showTab('insights', event)">Insights</a>
            <a href="#" data-onclick="nav.showTab('statements', event)">Statements</a>
        </nav></div>
        <div class="scrim nav-scrim"></div>
        <div class="tab" id="billing"></div>
        <div class="tab" id="day"></div>
        <div class="tab" id="money"></div>
        <div class="tab" id="insights"></div>
        <div class="tab" id="statements"></div>`;
    ['money', 'insights', 'statements'].forEach(p => jest.spyOn(window.app[p], 'init').mockResolvedValue(undefined));
    jest.spyOn(window.app.rateTrends, 'open').mockResolvedValue(undefined);
    jest.spyOn(window.app.billing, 'switchMode').mockImplementation(() => {});
    jest.spyOn(window.app.day, 'init').mockImplementation(() => {});
    NavigationManager.currentTab = null;
    history.replaceState(null, '');
});
afterEach(() => {
    jest.runOnlyPendingTimers();
    jest.useRealTimers();
    jest.restoreAllMocks();
});

const open = (id) => { NavigationManager.showTabFromNav(id); jest.runAllTimers(); };
const activeTab = () => document.querySelector('.tab.active')?.id;
const activeNav = () => document.querySelector('.nav-menu a.active')?.textContent;

describe('pages', () => {
    test('every Money button names an action window.app.money has (a missing one throws on tap)', () => {
        const src = ['money.js', 'money-worth-accounts.js', 'money-month-snapshots.js'].map(f => read(`js/modules/${f}`)).join('\n') + read('templates/money.html');
        const names = [...new Set([...src.matchAll(/data-on(?:click|change|input)="money\.([A-Za-z]+)\(/g)].map(m => m[1]))];
        expect(names).toEqual(expect.arrayContaining(['openBook', 'adjustBook', 'editBook']));
        names.forEach(n => expect([n, typeof window.app.money[n]]).toEqual([n, 'function']));
    });
    test('the side menu has Money, Insights and Statements, and no Finance, Reports or Analytics', () => {
        const nav = read('templates/navigation.html');
        ['money', 'insights', 'statements'].forEach(id => expect(nav).toContain(`showTab('${id}', event)" id="${id}NavLink">`));
        expect(nav).not.toMatch(/showTab\('(finance|reports|analytics)'/);
    });

    test('the old pages and their code are gone; the Trends block sits inside Insights', () => {
        ['js/modules/finance.js', 'js/modules/reports.js', 'js/modules/analytics.js',
            'templates/finance.html', 'templates/reports.html', 'templates/analytics.html']
            .forEach(f => expect(fs.existsSync(path.join(WWW, f))).toBe(false));
        const loader = read('js/utils/template-loader.js');
        expect(loader).not.toMatch(/'(finance|reports|analytics)'/);
        expect(loader).toMatch(/querySelector\('#insights'\)[^\n]*insertAdjacentHTML\('beforeend', templates\['rate-trends'\]\)/);
        expect(read('service-worker.js')).not.toMatch(/(modules|templates)\/(finance|reports|analytics)\./);
    });
});

describe('Old Wholesale History / Outstanding tabs open the global pages with Wholesale picked (F14)', () => {
    beforeEach(() => {
        document.body.insertAdjacentHTML('beforeend', '<div class="tab" id="history"></div><div class="tab" id="due"></div><div class="tab" id="wholesale-sales"></div>');
        jest.spyOn(window.app.history, 'open').mockImplementation(() => {});
        jest.spyOn(window.app.outstanding, 'open').mockImplementation(() => {});
    });

    test('wholesale-history opens History on its Wholesale tab', () => {
        open('wholesale-history');
        expect(activeTab()).toBe('history');
        expect(window.app.history.open).toHaveBeenCalledWith('wholesale');
    });

    test('wholesale-outstanding opens Outstanding with the Wholesale chip', () => {
        open('wholesale-outstanding');
        expect(activeTab()).toBe('due');
        expect(window.app.outstanding.open).toHaveBeenCalledWith('wholesale');
    });

    test('plain History / Outstanding open without the Wholesale filter', () => {
        open('history');
        expect(window.app.history.open).toHaveBeenCalledWith(null);
        open('due');
        expect(window.app.outstanding.open).toHaveBeenCalledWith(null);
    });

    test('Today\'s collect / pay reminders open their list for that visit only', async () => {
        const filterDue = jest.spyOn(window.app.outstanding, 'filterDue').mockImplementation(() => {});
        await window.app.day.openDues('retail');
        jest.runAllTimers();
        expect(activeTab()).toBe('due');
        expect(filterDue).toHaveBeenCalledWith('retail', { once: true });
    });

    test('a member without Wholesale is told so and gets History / Outstanding unfiltered', () => {
        AppState.userRole = 'staff';
        open('wholesale-history');
        expect(toast).toHaveBeenCalledWith(en['msg.roles.tab_role_only']);
        expect(activeTab()).toBe('history');
        expect(window.app.history.open).not.toHaveBeenCalledWith('wholesale');
        open('wholesale-outstanding');
        expect(activeTab()).toBe('due');
        expect(window.app.outstanding.open).not.toHaveBeenCalledWith('wholesale');
    });

    test('a wholesale bill\'s "Already owes" line opens Outstanding › Wholesale for that party', () => {
        const show = jest.spyOn(OutstandingManager, 'showParty').mockImplementation(() => {});
        window.app.outstanding.showParty('wholesale', 'Gupta');
        jest.runAllTimers();
        expect(activeTab()).toBe('due');
        expect(show).toHaveBeenCalledWith('wholesale', 'Gupta');
    });

    test('Dues › a party\'s Statement opens its ledger through window.app (ST-5)', () => {
        const ledger = jest.spyOn(OutstandingManager, 'openLedger').mockImplementation(() => {});
        window.app.outstanding.openLedger('gupta');
        expect(ledger).toHaveBeenCalledWith('gupta');
    });

    test('the Wholesale page links to them instead of its own tabs', () => {
        const page = read('templates/wholesale-sales.html');
        expect(page).toContain("nav.showTab('wholesale-history', event)");
        expect(page).toContain("nav.showTab('wholesale-outstanding', event)");
        expect(page).not.toMatch(/salesHistorySection|salesOutstandingSection|ws-tabs/);
    });
});

describe('old routes redirect', () => {
    test.each([
        ['finance', 'money', 'money', null],
        ['finance-withdrawals', 'money', 'money', null],
        ['reports', 'statements', 'statements', null],
        ['reports-overview', 'statements', 'statements', null],
        ['analytics', 'insights', 'insights', null],
        // D-052: Rate trends and Product traffic are an item's page; Seasons and To do are gone (Items, Today)
        ['reports-trends', 'insights-item', 'insights', 'item'],
        ['reports-traffic', 'insights-item', 'insights', 'item'],
        ['rate-trends', 'insights-item', 'insights', 'item'],
        ['rates-trends', 'insights-item', 'insights', 'item'],
        ['rates-traffic', 'insights-item', 'insights', 'item'],
        ['insights-trends', 'insights-item', 'insights', 'item'],
        ['insights-traffic', 'insights-item', 'insights', 'item'],
        ['insights-seasons', 'insights-items', 'insights', 'items'],
        ['insights-actions', 'day', 'day', null],
        ['insights-item', 'insights-item', 'insights', 'item'],
        ['insights-party', 'insights-party', 'insights', 'party'],
        ['rates', 'rates', 'items', null],
        ['wholesale-history', 'wholesale-history', 'history', 'wholesale'],
        ['wholesale-outstanding', 'wholesale-outstanding', 'due', 'wholesale'],
        // D-044: Statements keeps its own documents; the old tiles' links open their new homes
        ['statements-day', 'history', 'history', null],
        ['statements-item', 'rates', 'items', null],
        ['statements-export', 'statements-export', 'statements', 'export'],
        ['statements-csv', 'statements-csv', 'statements', 'csv'],
        ['statements-accountant', 'statements-accountant', 'statements', 'accountant'],
        ['statements-party', 'statements-party', 'statements', 'party']
    ])('%s -> %s', (id, canonical, tab, section) => {
        expect(resolveRoute(id)).toMatchObject({ id: canonical, tab, section });
    });

    test.each([['finance', 'money', 'Money'], ['reports', 'statements', 'Statements'], ['analytics', 'insights', 'Insights']])(
        '%s opens %s and keeps the new id in history', (id, page, label) => {
            open(id);
            expect(activeTab()).toBe(page);
            expect(activeNav()).toBe(label);
            expect(history.state.happaTab).toBe(page);
            expect(window.app[page].init).toHaveBeenCalled();
        });

    test.each(['reports-trends', 'rate-trends', 'rates-trends', 'reports-traffic', 'rates-traffic', 'insights-trends', 'insights-traffic'])(
        'old id %s opens the item page of Insights (the list when no item is chosen: InsightsManager)', (id) => {
            open(id);
            expect(activeTab()).toBe('insights');
            expect(activeNav()).toBe('Insights');
            expect(history.state.happaTab).toBe('insights-item');
            expect(window.app.insights.init).toHaveBeenCalledWith('item');
        });

    test('the old To do link opens Today (Needs attention)', () => {
        open('insights-actions');
        expect(activeTab()).toBe('day');
        expect(history.state.happaTab).toBe('day');
        expect(window.app.insights.init).not.toHaveBeenCalled();
    });

    test('the old Day book link opens History (D-044) and keeps History in history', () => {
        document.body.insertAdjacentHTML('beforeend', '<div class="tab" id="history"></div>');
        jest.spyOn(window.app.history, 'open').mockImplementation(() => {});
        open('statements-day');
        expect(activeTab()).toBe('history');
        expect(history.state.happaTab).toBe('history');
        expect(window.app.statements.init).not.toHaveBeenCalled();
    });

    test('back and forward between Insights sections', () => {
        open('billing');
        const start = history.length;
        open('insights');
        open('reports-trends');
        expect(history.length).toBe(start + 2);
        NavigationManager.handlePopState({ state: { happaTab: 'insights' } });
        jest.runAllTimers();
        expect(window.app.insights.init).toHaveBeenLastCalledWith(null);
        NavigationManager.handlePopState({ state: { happaTab: 'insights-item' } });
        jest.runAllTimers();
        expect(window.app.insights.init).toHaveBeenLastCalledWith('item');
    });
});

describe('roles', () => {
    test.each(['reports-trends', 'reports-traffic', 'rate-trends'])('a member with Insights on opening %s gets Insights without the item page', (id) => {
        AppState.userRole = 'staff';
        AppState.settings = { roleAccess: { staff: { analytics: true } } };
        open(id);
        expect(activeTab()).toBe('insights');
        expect(toast).toHaveBeenCalledWith(en['msg.roles.tab_role_only']);
        expect(window.app.insights.init).not.toHaveBeenCalledWith('item');
    });

    test('a member without Insights opening an old Trends link goes to Today', () => {
        AppState.userRole = 'staff';
        open('rate-trends');
        expect(activeTab()).toBe('day');
        expect(toast).toHaveBeenCalledWith(en['msg.roles.page_role_only']);
    });

    test('a member opening the old Finance link without Money is refused', () => {
        AppState.userRole = 'staff';
        open('finance');
        expect(activeTab()).toBe('billing');
        expect(toast).toHaveBeenCalledWith(en['msg.roles.page_not_allowed']);
    });

    test('a manager opens the old Product traffic link on the item page', () => {
        AppState.userRole = 'manager';
        open('reports-traffic');
        expect(window.app.insights.init).toHaveBeenCalledWith('item');
    });
});

describe('rate-trends code loads only when Trends / Product traffic open', () => {
    test('rate-trends.js (the only rateStats reader) is outside the static import graph of main.js', () => {
        const seen = new Set();
        const visit = (file) => {
            if (seen.has(file)) return;
            seen.add(file);
            const src = fs.readFileSync(file, 'utf8');
            for (const m of src.matchAll(/^\s*(?:import|export)\s[^;]*?\sfrom\s+['"](\.[^'"]+)['"]/gm)) {
                visit(path.resolve(path.dirname(file), m[1]));
            }
            for (const m of src.matchAll(/^\s*import\s+['"](\.[^'"]+)['"]/gm)) visit(path.resolve(path.dirname(file), m[1]));
        };
        visit(path.join(WWW, 'js', 'main.js'));
        expect(seen.has(path.join(WWW, 'js', 'modules', 'rate-trends.js'))).toBe(false);
        expect(read('js/main.js')).toContain(`import('./modules/rate-trends.js')`);
        const readers = fs.readdirSync(path.join(WWW, 'js', 'modules'))
            .filter(f => /loadRateStats|loadServerRateStats/.test(read(`js/modules/${f}`)));
        expect(readers).toEqual(['rate-trends.js']);
    });
});

describe('every window.app method that navigation calls is registered by main.js', () => {
    const CALL = /window\.app(?:\?\.|\.)([A-Za-z_]\w*)(?:\?\.|\.)([A-Za-z_]\w*)\s*(?:\?\.)?\(/g;
    // Delegated handlers (#89): data-on<event>="ns.fn(…)" calls window.app.ns.fn
    const DATA_CALL = /data-on[a-z]+="([A-Za-z_]\w*)\.([A-Za-z_]\w*)\s*\(/g;
    const calls = (rel) => [...new Set([...read(rel).matchAll(CALL), ...read(rel).matchAll(DATA_CALL)].map(m => `${m[1]}.${m[2]}`))];

    test.each(['js/ui/navigation.js', 'js/modules/insights.js', 'templates/insights.html', 'templates/money.html', 'templates/statements.html', 'templates/rate-trends.html'])('%s', (rel) => {
        const used = calls(rel);
        expect(used.length).toBeGreaterThan(0);
        const missing = used.filter(k => { const [ns, fn] = k.split('.'); return typeof window.app[ns]?.[fn] !== 'function'; });
        expect(missing).toEqual([]);
    });

    test('the scan catches a missing method', () => {
        expect([...'window.app?.reports?.nope(1)'.matchAll(CALL)].map(m => m[2])).toEqual(['nope']);
    });
});