/**
 * @fileoverview Dues groups (DUE-GROUP, D-114): each party by its oldest open due (Recent / 1–3 months /
 * Long pending) and Small (party total under the amount), the chips on Dues (counts, the filtered total,
 * sort and search inside a group, Purchases too) and Settings › Aadhat › Dues by age (defaults, ranges, save).
 * Timezone is pinned to Asia/Kolkata in jest.config.js.
 */
import {
    DUE_GROUP_DEFAULTS, buildAging, checkDueGroups, dueGroupBills, dueGroupOf, groupDueParties, inDueGroup, normalizeDueGroups
} from '../utils/aging.js';
import { OutstandingManager } from '../modules/outstanding.js';
import { SettingsManager } from '../modules/settings.js';
import { FirebaseService } from '../firebase/firestore-service.js';
import { UIManager } from '../ui/ui-manager.js';
import { AppState } from '../utils/state.js';
import fs from 'fs';
import path from 'path';

const DUE_TEMPLATE = fs.readFileSync(path.join(__dirname, '../../templates/due.html'), 'utf8');
const DAY = 86400000;
const TODAY = new Date(2026, 9, 22, 10, 0);
const daysAgo = (n) => new Date(2026, 9, 22 - n, 12, 0).getTime();
const sale = (id, name, days, due) => ({ id, billNumber: id, customerName: name, timestamp: Date.now() - days * DAY, total: due, payment: { cash: 0, online: 0, due } });

describe('DUE-GROUP: the group of the oldest due', () => {
    test('defaults: 0–30 days Recent, 31–90 1–3 months, 91+ and no date Long pending', () => {
        expect([0, 1, 30, 31, 90, 91, 400].map(d => dueGroupOf(d))).toEqual(['recent', 'recent', 'recent', 'months', 'months', 'long', 'long']);
        expect(dueGroupOf(null)).toBe('long');
        expect(dueGroupOf(undefined)).toBe('long');
        expect(dueGroupOf(NaN)).toBe('long');
    });

    test('the boundaries follow the settings', () => {
        const cfg = { recentDays: 15, longDays: 60, smallBelow: 500 };
        expect([15, 16, 60, 61].map(d => dueGroupOf(d, cfg))).toEqual(['recent', 'months', 'months', 'long']);
    });

    test('a party is grouped by its oldest open due (a due added on Dues counts from its date)', () => {
        const bills = [
            { id: 'a', customerName: 'Ram', timestamp: daysAgo(5), payment: { due: 100 } },
            { id: 'b', customerName: 'ram ', timestamp: daysAgo(31), payment: { due: 50 } },
            { id: 'c', customerName: 'Shyam', isOpeningRecord: true, openingBalance: {}, addedDue: { mode: 'none', note: '' }, timestamp: daysAgo(91), total: 900, payment: { total: 900, due: 900 } }
        ];
        const { parties } = groupDueParties(buildAging(bills, { today: TODAY }).parties);
        expect(Object.fromEntries(parties.map(p => [p.key, p.group]))).toEqual({ ram: 'months', shyam: 'long' });
    });

    test('Small: the party total under the amount, at any age; ₹0 turns it off', () => {
        const parties = [
            { key: 'a', total: 499.99, oldestDays: 200 }, { key: 'b', total: 500, oldestDays: 2 }, { key: 'c', total: 120, oldestDays: 3 }
        ];
        const g = groupDueParties(parties);
        expect(g.parties.map(p => p.small)).toEqual([true, false, true]);
        expect(g.counts).toEqual({ all: 3, long: 1, months: 0, recent: 2, small: 2 });
        expect(g.totals).toEqual({ all: 1119.99, long: 499.99, months: 0, recent: 620, small: 619.99 });
        expect(groupDueParties(parties, { ...DUE_GROUP_DEFAULTS, smallBelow: 0 }).counts.small).toBe(0);
        expect(g.parties.filter(p => inDueGroup(p, 'small')).map(p => p.key)).toEqual(['a', 'c']);
        expect(g.parties.filter(p => inDueGroup(p, 'all')).map(p => p.key)).toEqual(['a', 'b', 'c']);
    });

    test('a chip keeps the bills of its parties only', () => {
        const bills = [sale('r1', 'Ram', 100, 10), sale('r2', ' RAM', 2, 20), sale('r3', 'Sita', 3, 5000)];
        const { parties } = groupDueParties(buildAging(bills).parties);
        expect(dueGroupBills(bills, parties, 'long').map(b => b.id)).toEqual(['r1', 'r2']);
        expect(dueGroupBills(bills, parties, 'recent').map(b => b.id)).toEqual(['r3']);
        expect(dueGroupBills(bills, parties, 'all')).toHaveLength(3);
        expect(dueGroupBills(bills, parties, 'nonsense')).toHaveLength(3);
    });
});

describe('DUE-GROUP settings: defaults and ranges', () => {
    test('defaults 30 / 90 / ₹500; blank is the default', () => {
        expect(normalizeDueGroups(undefined)).toEqual({ recentDays: 30, longDays: 90, smallBelow: 500 });
        expect(checkDueGroups({ recentDays: '', longDays: ' ', smallBelow: null })).toEqual({ ok: true, value: DUE_GROUP_DEFAULTS });
        expect(checkDueGroups({ recentDays: '1', longDays: '730', smallBelow: '0' })).toEqual({ ok: true, value: { recentDays: 1, longDays: 730, smallBelow: 0 } });
        expect(checkDueGroups({ recentDays: 365, longDays: 366, smallBelow: 100000 }).ok).toBe(true);
    });

    test('whole numbers in range only, and Long pending after more days than Recent', () => {
        expect(checkDueGroups({ recentDays: 0 })).toEqual({ ok: false, field: 'recentDays' });
        expect(checkDueGroups({ recentDays: 366, longDays: 400 })).toEqual({ ok: false, field: 'recentDays' });
        expect(checkDueGroups({ recentDays: 7.5 })).toEqual({ ok: false, field: 'recentDays' });
        expect(checkDueGroups({ longDays: 731 })).toEqual({ ok: false, field: 'longDays' });
        expect(checkDueGroups({ recentDays: 60, longDays: 60 })).toEqual({ ok: false, field: 'longDays' });
        expect(checkDueGroups({ recentDays: 100 })).toEqual({ ok: false, field: 'longDays' });
        expect(checkDueGroups({ smallBelow: -1 })).toEqual({ ok: false, field: 'smallBelow' });
        expect(checkDueGroups({ smallBelow: 100001 })).toEqual({ ok: false, field: 'smallBelow' });
        expect(checkDueGroups({ smallBelow: 'abc' })).toEqual({ ok: false, field: 'smallBelow' });
        expect(normalizeDueGroups({ recentDays: 100, longDays: 90, smallBelow: 500 })).toEqual(DUE_GROUP_DEFAULTS);
        expect(normalizeDueGroups({ recentDays: 15, longDays: 60, smallBelow: 1000 })).toEqual({ recentDays: 15, longDays: 60, smallBelow: 1000 });
    });
});

describe('Dues page: group chips (D-114)', () => {
    beforeEach(() => {
        jest.spyOn(UIManager, 'showToast').mockImplementation(() => {});
        document.body.innerHTML = DUE_TEMPLATE;
        OutstandingManager.agingBucket = null;
        OutstandingManager.agingSort = 'amount';
        OutstandingManager.partyFilter = null;
        OutstandingManager.billsOpen = false;
        OutstandingManager.dueGroup = 'all';
        AppState.settings = {};
        AppState.userRole = 'owner';
        AppState.currentDueFilter = 'sale';
        AppState.purchaseHistory = [sale('p1', 'Supplier A', 45, 2000), sale('p2', 'Supplier B', 3, 300)];
        AppState.retailSalesHistory = [
            sale('r1', 'Old Ram', 120, 5000),
            sale('r2', 'Mid Sita', 31, 1200),
            sale('r3', 'Mid Gita', 90, 400),
            sale('r4', 'New Mohan', 30, 250),
            sale('r5', 'New Sohan', 0, 800)
        ];
        AppState.salesHistory = [];
    });
    afterEach(() => {
        jest.restoreAllMocks();
        AppState.retailSalesHistory = [];
        AppState.purchaseHistory = [];
        AppState.settings = {};
        OutstandingManager.dueGroup = 'all';
    });

    const chips = () => Object.fromEntries([...document.querySelectorAll('#dueGroups [data-due-group]')]
        .map(b => [b.dataset.dueGroup, b.querySelector('.due-group-count').textContent]));
    const partyNames = () => [...document.querySelectorAll('#dueAgingParties .aging-party .aging-party-name')].map(el => el.textContent.trim().split(/\s+(Over|Small)/)[0]);

    test('chips in order with their counts; every party row carries its group strip and age tone', () => {
        OutstandingManager.renderDue();
        const row = document.getElementById('dueGroups');
        expect(row.hidden).toBe(false);
        expect([...row.querySelectorAll('.chip')].map(b => b.textContent.replace(/\s+/g, ' ').trim()))
            .toEqual(['All 5', 'Long pending 1', '1–3 months 2', 'Recent 2', 'Small 2']);
        expect(chips()).toEqual({ all: '5', long: '1', months: '2', recent: '2', small: '2' });
        expect(row.querySelector('[data-due-group="all"]').getAttribute('aria-pressed')).toBe('true');
        const byName = Object.fromEntries([...document.querySelectorAll('#dueAgingParties .aging-party')]
            .map(el => [el.querySelector('.aging-party-name').textContent.trim().split(' ')[1], el]));
        expect(byName.Ram.classList.contains('due-g-long')).toBe(true);
        expect(byName.Ram.querySelector('.aging-oldest').classList.contains('tone-neg')).toBe(true);
        expect(byName.Sita.classList.contains('due-g-months')).toBe(true);
        expect(byName.Gita.querySelector('.aging-oldest').classList.contains('tone-warn')).toBe(true);
        expect(byName.Mohan.classList.contains('due-g-recent')).toBe(true);
        expect(byName.Mohan.querySelector('.aging-oldest').classList.contains('tone-pos')).toBe(true);
        expect(byName.Mohan.querySelector('.due-small-tag').textContent).toBe('Small');
        expect(byName.Sohan.querySelector('.due-small-tag')).toBeNull();
    });

    test('a chip filters the parties and bills; the hero is labelled with the group and shows its total', () => {
        OutstandingManager.renderDue();
        OutstandingManager.setDueGroup('months');
        expect(document.getElementById('dueAgingTitle').textContent).toBe('1–3 months');
        expect(document.querySelector('#dueAging .aging-total').textContent).toBe('₹1,600');
        expect(partyNames()).toEqual(['Mid Sita', 'Mid Gita']);
        expect([...document.querySelectorAll('#dueList [data-history-item]')].map(el => el.dataset.type)).toHaveLength(2);
        expect(document.querySelector('#dueGroups [data-due-group="months"]').getAttribute('aria-pressed')).toBe('true');
        // The counts stay those of the whole list
        expect(chips().all).toBe('5');

        OutstandingManager.setDueGroup('long');
        expect(document.getElementById('dueAgingTitle').textContent).toBe('Long pending');
        expect(document.querySelector('#dueAging .aging-total').textContent).toBe('₹5,000');
        OutstandingManager.setDueGroup('small');
        expect(document.querySelector('#dueAging .aging-total').textContent).toBe('₹650');
        expect(partyNames().sort()).toEqual(['Mid Gita', 'New Mohan']);
        OutstandingManager.setDueGroup('all');
        expect(document.getElementById('dueAgingTitle').textContent).toBe('To receive, by age');
        expect(document.querySelector('#dueAging .aging-total').textContent).toBe('₹7,650');
    });

    test('sort and search work inside a group', () => {
        OutstandingManager.renderDue();
        OutstandingManager.setDueGroup('months');
        OutstandingManager.setAgingSort('age');
        expect(partyNames()).toEqual(['Mid Gita', 'Mid Sita']);
        document.getElementById('outstandingSearchInput').value = 'sita';
        OutstandingManager.searchOutstanding();
        const shown = [...document.querySelectorAll('#dueAgingParties .aging-party')].filter(el => el.style.display !== 'none');
        expect(shown).toHaveLength(1);
        expect(shown[0].textContent).toContain('Mid Sita');
    });

    test('an empty group says so and keeps the chips; Purchases get the same groups; another list resets to All', () => {
        AppState.retailSalesHistory = [sale('r1', 'Old Ram', 120, 5000)];
        OutstandingManager.renderDue();
        OutstandingManager.setDueGroup('recent');
        expect(document.getElementById('dueList').textContent).toContain('No one in this group');
        expect(document.getElementById('dueGroups').hidden).toBe(false);

        OutstandingManager.filterDue('purchase');
        expect(OutstandingManager.dueGroup).toBe('all');
        expect(chips()).toEqual({ all: '2', long: '0', months: '1', recent: '1', small: '1' });
        OutstandingManager.setDueGroup('months');
        expect(document.querySelector('#dueAging .aging-total').textContent).toBe('₹2,000');
        expect(document.querySelector('#dueAgingParties .aging-party').classList.contains('due-g-months')).toBe(true);
    });

    test('Type and Age sit in the Filters panel, closed at first; the button counts what is on and Clear filters resets', () => {
        AppState.salesHistory = [{ ...sale('w1', 'Trader', 10, 900), source: 'sales-tab' }];
        OutstandingManager.renderDue();
        const btn = document.getElementById('dueFilterBtn');
        const panel = document.getElementById('dueFilters');
        expect(panel.hidden).toBe(true);
        expect(btn.getAttribute('aria-expanded')).toBe('false');
        expect(panel.contains(document.getElementById('dueSaleKinds'))).toBe(true);
        expect(panel.contains(document.getElementById('dueGroups'))).toBe(true);
        expect(document.getElementById('dueKindField').hidden).toBe(false);
        expect(document.getElementById('dueGroupField').hidden).toBe(false);
        expect(document.getElementById('dueFilterCount').hidden).toBe(true);
        expect(document.getElementById('dueFiltersClear').hidden).toBe(true);
        expect(btn.getAttribute('aria-label')).toBe('Filters');

        OutstandingManager.toggleFilters();
        expect(panel.hidden).toBe(false);
        expect(btn.getAttribute('aria-expanded')).toBe('true');
        OutstandingManager.setDueGroup('long');
        expect(document.getElementById('dueFilterCount').textContent).toBe('1');
        expect(btn.getAttribute('aria-label')).toBe('Filters (1 on)');
        expect(document.getElementById('dueAgingTitle').textContent).toBe('Long pending');
        expect(document.getElementById('dueFiltersClear').hidden).toBe(false);
        OutstandingManager.clearFilters();
        expect(OutstandingManager.dueGroup).toBe('all');
        expect(document.getElementById('dueFilterCount').hidden).toBe(true);
        expect(panel.hidden).toBe(false);

        // Type Retail counts too; Clear filters goes back to Sales › All and keeps the search
        OutstandingManager.filterDue('retail');
        OutstandingManager.setDueGroup('recent');
        document.getElementById('outstandingSearchInput').value = 'mohan';
        expect(document.getElementById('dueFilterCount').textContent).toBe('2');
        OutstandingManager.clearFilters();
        expect(OutstandingManager.dueFilter()).toBe('sale');
        expect(OutstandingManager.dueGroup).toBe('all');
        expect(document.getElementById('outstandingSearchInput').value).toBe('mohan');
        expect(document.querySelector('#dueSaleKinds [data-due-kind="sale"]').getAttribute('aria-pressed')).toBe('true');
        expect(document.getElementById('dueFilterCount').hidden).toBe(true);
        // Purchases: no Type, Age only
        OutstandingManager.filterDue('purchase');
        expect(document.getElementById('dueKindField').hidden).toBe(true);
        expect(document.getElementById('dueGroupField').hidden).toBe(false);
        OutstandingManager.toggleFilters();
    });

    test('the shop settings move the boundaries and the Small amount', () => {
        AppState.settings = { dueGroups: { recentDays: 7, longDays: 60, smallBelow: 1000 } };
        OutstandingManager.renderDue();
        expect(chips()).toEqual({ all: '5', long: '2', months: '2', recent: '1', small: '3' });
    });

    test('no dues: no chips', () => {
        AppState.retailSalesHistory = [];
        OutstandingManager.renderDue();
        expect(document.getElementById('dueGroups').hidden).toBe(true);
        expect(document.getElementById('dueGroupField').hidden).toBe(true);
    });
});

describe('Settings › Aadhat › Dues by age (D-114)', () => {
    beforeEach(() => {
        document.body.innerHTML = `<input id="settingDueRecentDays"><input id="settingDueLongDays"><input id="settingDueSmallBelow">`;
        AppState.settings = {};
        jest.spyOn(SettingsManager, 'canEditShop').mockReturnValue(true);
        jest.spyOn(SettingsManager, 'markShopSaved').mockImplementation(() => {});
    });
    afterEach(() => {
        jest.restoreAllMocks();
        AppState.settings = {};
    });
    const type = (recent, long, small) => {
        document.getElementById('settingDueRecentDays').value = recent;
        document.getElementById('settingDueLongDays').value = long;
        document.getElementById('settingDueSmallBelow').value = small;
    };

    test('shows the defaults; greyed out for who may not change shop settings', () => {
        SettingsManager.renderDueGroups(false);
        expect(['settingDueRecentDays', 'settingDueLongDays', 'settingDueSmallBelow'].map(id => document.getElementById(id).value)).toEqual(['30', '90', '500']);
        expect(document.getElementById('settingDueLongDays').disabled).toBe(true);
    });

    test('saves valid numbers for everyone', async () => {
        const save = jest.spyOn(FirebaseService, 'saveDueGroupsSettings').mockResolvedValue();
        const toast = jest.spyOn(UIManager, 'showToast').mockImplementation(() => {});
        type('15', '60', '1000');
        await expect(SettingsManager.saveDueGroups()).resolves.toBe(true);
        expect(save).toHaveBeenCalledWith({ recentDays: 15, longDays: 60, smallBelow: 1000 });
        expect(AppState.settings.dueGroups).toEqual({ recentDays: 15, longDays: 60, smallBelow: 1000 });
        expect(toast).toHaveBeenCalledWith('Settings saved for everyone');
    });

    test('refuses out-of-range values and puts the saved ones back', async () => {
        const save = jest.spyOn(FirebaseService, 'saveDueGroupsSettings').mockResolvedValue();
        const toast = jest.spyOn(UIManager, 'showToast').mockImplementation(() => {});
        AppState.settings.dueGroups = { recentDays: 20, longDays: 80, smallBelow: 300 };
        type('90', '60', '300');
        await expect(SettingsManager.saveDueGroups()).resolves.toBe(false);
        expect(save).not.toHaveBeenCalled();
        expect(toast.mock.calls[0][0]).toMatch(/^Recent: 1 to 365 days/);
        expect(document.getElementById('settingDueRecentDays').value).toBe('20');
        expect(document.getElementById('settingDueLongDays').value).toBe('80');
    });

    test('someone who may not change shop settings saves nothing', async () => {
        SettingsManager.canEditShop.mockReturnValue(false);
        const save = jest.spyOn(FirebaseService, 'saveDueGroupsSettings').mockResolvedValue();
        type('15', '60', '1000');
        await expect(SettingsManager.saveDueGroups()).resolves.toBe(false);
        expect(save).not.toHaveBeenCalled();
        expect(document.getElementById('settingDueRecentDays').value).toBe('30');
    });

    test('the shared value from settings/app is used; a bad one falls back to the defaults', async () => {
        await SettingsManager.applySharedSettings({ laborRate: 6, dueGroups: { recentDays: 10, longDays: 40, smallBelow: 200 } });
        expect(AppState.settings.dueGroups).toEqual({ recentDays: 10, longDays: 40, smallBelow: 200 });
        await SettingsManager.applySharedSettings({ laborRate: 6, dueGroups: { recentDays: 'x' } });
        expect(AppState.settings.dueGroups).toEqual(DUE_GROUP_DEFAULTS);
    });
});
