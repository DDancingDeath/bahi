/**
 * @fileoverview Every route id in ui/navigation.js ROUTES (and the old ids kept
 * for deep links / saved state) resolves to the right page, section, canonical
 * id and side-nav link. Wholesale › History (old History 'wholesale' links)
 * opens the Wholesale page on its History tab.
 */
const fs = require('fs');
const path = require('path');
import { NavigationManager, resolveRoute } from '../ui/navigation.js';
import { UIManager } from '../ui/ui-manager.js';
import { AppState } from '../utils/state.js';

const src = fs.readFileSync(path.join(__dirname, '..', 'ui', 'navigation.js'), 'utf8');

// [route id, canonical id, page, section, side-nav link]
const ROUTE_TABLE = [
    ['rates', 'rates', 'items', null, 'rates'],
    ['items', 'rates', 'items', null, 'rates'],
    ['reports-trends', 'reports-trends', 'reports', 'trends', 'reports'],
    ['reports-traffic', 'reports-traffic', 'reports', 'traffic', 'reports'],
    ['rate-trends', 'reports-trends', 'reports', 'trends', 'reports'],
    ['rates-trends', 'reports-trends', 'reports', 'trends', 'reports'],
    ['rates-traffic', 'reports-traffic', 'reports', 'traffic', 'reports'],
    ['wholesale-history', 'wholesale-history', 'wholesale-sales', 'history', 'wholesale-sales'],
    // plain page ids pass through
    ['history', 'history', 'history', null, 'history'],
    ['wholesale-sales', 'wholesale-sales', 'wholesale-sales', null, 'wholesale-sales']
];

describe('routes', () => {
    test('the table covers every id in ROUTES', () => {
        const block = src.slice(src.indexOf('const ROUTES = Object.freeze({'), src.indexOf('});', src.indexOf('const ROUTES')));
        const ids = [...block.matchAll(/^\s*'?([a-z][a-z-]*)'?\s*:\s*\{/gm)].map(m => m[1]);
        expect(ids.length).toBeGreaterThan(0);
        expect(ids.filter(id => !ROUTE_TABLE.some(r => r[0] === id))).toEqual([]);
    });

    test.each(ROUTE_TABLE)('%s -> %s (page %s, section %s, nav %s)', (id, canonical, tab, section, nav) => {
        expect(resolveRoute(id)).toMatchObject({ id: canonical, tab, section, nav });
    });
});

describe('Wholesale › History route', () => {
    beforeEach(() => {
        jest.useFakeTimers();
        jest.spyOn(UIManager, 'showToast').mockImplementation(() => {});
        jest.spyOn(UIManager, 'hapticFeedback').mockImplementation(() => {});
        AppState.userRole = 'owner';
        AppState.settings = {};
        document.body.innerHTML = `
            <div class="side-nav"><nav class="nav-menu">
                <a href="#" onclick="window.app.nav.showTab('history', event)">History</a>
                <a href="#" onclick="window.app.nav.showTab('wholesale-sales', event)">Wholesale</a>
            </nav></div>
            <div class="overlay"></div>
            <div class="tab" id="history"></div>
            <div class="tab" id="wholesale-sales">
                <button class="filter-btn" data-view="sales"></button>
                <button class="filter-btn" data-view="history"></button>
                <button class="filter-btn" data-view="outstanding"></button>
            </div>`;
        window.app = { wholesaleSales: { filterTab: jest.fn() }, history: { refresh: jest.fn() } };
        NavigationManager.currentTab = null;
        history.replaceState(null, '');
    });
    afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    test('opens the Wholesale page on its History tab and highlights Wholesale', () => {
        NavigationManager.showTabFromNav('wholesale-history');
        jest.runAllTimers();
        expect(document.querySelector('.tab.active').id).toBe('wholesale-sales');
        expect(document.querySelector('.nav-menu a.active').textContent).toBe('Wholesale');
        const [view, evt] = window.app.wholesaleSales.filterTab.mock.calls[0];
        expect(view).toBe('history');
        expect(evt.target.dataset.view).toBe('history');
        expect(history.state.happaTab).toBe('wholesale-history');
    });

    test('plain Wholesale still opens on Sales', () => {
        NavigationManager.showTabFromNav('wholesale-sales');
        jest.runAllTimers();
        expect(window.app.wholesaleSales.filterTab.mock.calls[0][0]).toBe('sales');
    });
});
