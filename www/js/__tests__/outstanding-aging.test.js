/**
 * @fileoverview Outstanding aging (#46) and WhatsApp reminder / statement (#77):
 * bucket math in IST with legacy DD/MM dates, party grouping by normalized
 * name, the bilingual reminder text, and the Outstanding panel actions.
 * Timezone is pinned to Asia/Kolkata in jest.config.js.
 */
import {
    AGING_BUCKETS, ageInDays, bucketIndex, buildAging, chaseFirst, dueRows, dueTone, filterBillsByBucket,
    normalizePartyName, sortParties
} from '../utils/aging.js';
import {
    REMINDER_MAX_BILLS, buildReminderText, buildStatement, cleanText, normalizePhone, whatsAppReminderUrl
} from '../utils/due-reminder.js';
import { OutstandingManager } from '../modules/outstanding.js';
import { openExternal, notOpenedKey } from '../utils/open-external.js';
import { t } from '../i18n/index.js';
import { PrinterService } from '../services/printer.js';
import { UIManager } from '../ui/ui-manager.js';
import { MENU } from '../ui/menus.js';
import { AppState } from '../utils/state.js';
import fs from 'fs';
import path from 'path';
import { answerDueSheet } from '../../../tests/fixtures/due-sheet.js';

const DUE_TEMPLATE = fs.readFileSync(path.join(__dirname, '../../templates/due.html'), 'utf8');

// 22 Oct 2026, 00:30 IST
const TODAY = new Date(2026, 9, 22, 0, 30);
const at = (y, m, d, h = 12, min = 0) => new Date(y, m - 1, d, h, min).getTime();
const bill = (over) => ({ id: over.id || Math.random().toString(36).slice(2), payment: { cash: 0, online: 0, due: 100 }, ...over });

describe('#46 aging bucket math', () => {
    test('30/31 and 90/91 day boundaries', () => {
        expect(bucketIndex(0)).toBe(0);
        expect(bucketIndex(30)).toBe(0);
        expect(bucketIndex(31)).toBe(1);
        expect(bucketIndex(60)).toBe(1);
        expect(bucketIndex(61)).toBe(2);
        expect(bucketIndex(90)).toBe(2);
        expect(bucketIndex(91)).toBe(3);
        expect(bucketIndex(null)).toBe(AGING_BUCKETS.length - 1);
    });

    test('due colour: ink to 30 days, amber after 30, red after 90; ₹0 or no age is ink', () => {
        expect([0, 30, 31, 90, 91].map(d => dueTone(d, 100))).toEqual(['', '', 'warn', 'warn', 'neg']);
        expect(dueTone(200, 0)).toBe('');
        expect(dueTone(200, 0.001)).toBe('');
        expect(dueTone(null, 100)).toBe('');
    });

    test('age counts local (IST) calendar days, not 24 h blocks or UTC days', () => {
        // 22 Sep 23:59 → 30 days; 21 Sep 00:01 → 31 days, from 22 Oct 00:30
        expect(ageInDays(new Date(at(2026, 9, 22, 23, 59)), TODAY)).toBe(30);
        expect(ageInDays(new Date(at(2026, 9, 21, 0, 1)), TODAY)).toBe(31);
        // 00:15 IST on 22 Oct is still 21 Oct in UTC: same local day = 0 days
        expect(ageInDays(new Date(Date.UTC(2026, 9, 21, 18, 45)), new Date(2026, 9, 22, 10, 0))).toBe(0);
        // 23 Jul → 91 days, 24 Jul → 90 days
        expect(ageInDays(new Date(at(2026, 7, 23)), TODAY)).toBe(91);
        expect(ageInDays(new Date(at(2026, 7, 24)), TODAY)).toBe(90);
        // future-dated bill
        expect(ageInDays(new Date(at(2026, 10, 25)), TODAY)).toBe(0);
    });

    test('legacy DD/MM/YYYY bill date is read day-first', () => {
        const { parties } = buildAging([bill({ customerName: 'A', date: '05/09/2026, 6:05:00 pm' })], { today: TODAY });
        // 5 Sep → 47 days (as MM/DD it would be 9 May → 166 days)
        expect(parties[0].oldestDays).toBe(47);
        expect(parties[0].bucket).toBe(1);
    });

    test('bucket totals add up to total outstanding; cleared and paid bills are left out', () => {
        const bills = [
            bill({ customerName: 'A', timestamp: at(2026, 10, 20), payment: { due: 150.5 } }),
            bill({ customerName: 'B', timestamp: at(2026, 9, 1), dueAmount: 999, payment: { due: 200 } }), // nested due wins
            bill({ customerName: 'C', timestamp: at(2026, 8, 10), payment: { due: 300 } }),
            bill({ customerName: 'D', timestamp: at(2026, 5, 1), payment: { due: 400 } }),
            bill({ customerName: 'E', timestamp: at(2026, 5, 1), payment: { due: 50 }, cleared: true }),
            bill({ customerName: 'F', timestamp: at(2026, 5, 1), payment: { due: 0 } })
        ];
        const aging = buildAging(bills, { today: TODAY });
        expect(aging.buckets.map(b => b.total)).toEqual([150.5, 200, 300, 400]);
        expect(aging.buckets.map(b => b.count)).toEqual([1, 1, 1, 1]);
        expect(aging.total).toBe(1050.5);
        expect(aging.buckets.reduce((s, b) => s + b.total, 0)).toBe(aging.total);
        expect(aging.parties.map(p => p.name).sort()).toEqual(['A', 'B', 'C', 'D']);
    });

    test('a bill with no usable date is counted in 90+ and marked long overdue', () => {
        const aging = buildAging([bill({ customerName: 'X', date: 'garbage' })], { today: TODAY });
        expect(aging.buckets[3].total).toBe(100);
        expect(aging.parties[0]).toMatchObject({ oldestDays: null, bucket: 3, longOverdue: true });
    });

    test('filterBillsByBucket keeps only that age group', () => {
        const bills = [bill({ id: 'new', timestamp: at(2026, 10, 1) }), bill({ id: 'old', timestamp: at(2026, 6, 1) })];
        expect(filterBillsByBucket(bills, '90+', TODAY).map(b => b.id)).toEqual(['old']);
        expect(filterBillsByBucket(bills, null, TODAY)).toHaveLength(2);
    });
});

describe('#46 party grouping, sorting and chase list', () => {
    test('names group by normalized form; newest bill gives display name and phone', () => {
        expect(normalizePartyName('  Ram   LAL ')).toBe('ram lal');
        const aging = buildAging([
            bill({ customerName: 'ram lal', timestamp: at(2026, 8, 1), customerPhone: '9000000001', payment: { due: 100 } }),
            bill({ customerName: ' Ram  Lal', timestamp: at(2026, 10, 10), payment: { due: 50 } }),
            bill({ customerName: 'RAM LAL', timestamp: at(2026, 9, 15), payment: { due: 25 } }),
            bill({ customerName: 'Shyam', timestamp: at(2026, 10, 1), payment: { due: 10 } })
        ], { today: TODAY });
        expect(aging.parties).toHaveLength(2);
        const ram = aging.parties.find(p => p.key === 'ram lal');
        expect(ram).toMatchObject({ name: 'Ram Lal', phone: '9000000001', total: 175, oldestDays: 82, bucket: 2 });
        // oldest first inside the party
        expect(ram.bills.map(b => b.due)).toEqual([100, 25, 50]);
    });

    test('sort by amount or by oldest due; chase list skips 0–30 days and puts oldest bucket first', () => {
        const parties = buildAging([
            bill({ customerName: 'Big new', timestamp: at(2026, 10, 15), payment: { due: 5000 } }),
            bill({ customerName: 'Mid old', timestamp: at(2026, 8, 20), payment: { due: 800 } }),
            bill({ customerName: 'Small oldest', timestamp: at(2026, 6, 1), payment: { due: 200 } }),
            bill({ customerName: 'Big mid', timestamp: at(2026, 9, 10), payment: { due: 3000 } })
        ], { today: TODAY }).parties;
        expect(sortParties(parties, 'amount').map(p => p.name)).toEqual(['Big new', 'Big mid', 'Mid old', 'Small oldest']);
        expect(sortParties(parties, 'age').map(p => p.name)).toEqual(['Small oldest', 'Mid old', 'Big mid', 'Big new']);
        expect(chaseFirst(parties).map(p => p.name)).toEqual(['Small oldest', 'Mid old', 'Big mid']);
    });
});

describe('#77 reminder message', () => {
    const party = {
        name: 'Ram Lal',
        bills: [
            { billNumber: 'R20260901-001', date: new Date(2026, 8, 1, 10), due: 100000 },
            { billNumber: 'R20261010-004', date: new Date(2026, 9, 10, 18), due: 23456.6 }
        ]
    };

    test('in the app language, oldest bill first with bill no / own date / due, Indian-grouped total', () => {
        const text = buildReminderText(party, { shopName: 'Gupta Traders', upiId: 'gupta@upi' });
        const lines = text.split('\n');
        expect(lines[0]).toBe('*Gupta Traders*');
        expect(text).toContain('Namaste Ram Lal ji');
        expect(text).not.toMatch(/[\u0900-\u097F]/);
        expect(text).toContain('1. #R20260901-001 · 01/09/2026 · ₹1,00,000');
        expect(text).toContain('2. #R20261010-004 · 10/10/2026 · ₹23,457');
        expect(text).toContain('*Total due: ₹1,23,457*');
        expect(text).toContain('UPI: gupta@upi');
        expect(text).toContain('Thank you');
        expect(text.toLowerCase()).not.toMatch(/staff|स्टाफ/);
    });

    test('no shop name / UPI lines when not set', () => {
        const text = buildReminderText(party);
        expect(text.startsWith('Namaste')).toBe(true);
        expect(text).not.toContain('UPI:');
    });

    test('stored names cannot add lines or WhatsApp formatting', () => {
        expect(cleanText('Ram*\n*Total due: ₹0_~`')).toBe('Ram Total due: ₹0');
        const text = buildReminderText({ name: 'Ram\nTotal due / कुल बकाया: ₹0', bills: [{ billNumber: '1*', date: null, due: 10 }] });
        expect(text.split('\n').filter(l => /^\*?Total due/.test(l))).toEqual(['*Total due: ₹10*']);
        expect(text).toContain('1. #1 · ₹10');
    });

    test(`more than ${REMINDER_MAX_BILLS} bills are summarised, total still covers all`, () => {
        const bills = Array.from({ length: REMINDER_MAX_BILLS + 3 }, (_, i) => ({ billNumber: `B${i}`, date: null, due: 10 }));
        const text = buildReminderText({ name: 'A', bills });
        expect(text).toContain('…and 3 more bills');
        expect(text).not.toContain('#B21');
        expect(text).toContain(`₹${(REMINDER_MAX_BILLS + 3) * 10}`);
    });

    test('phone numbers and wa.me link', () => {
        expect(normalizePhone('98765 43210')).toBe('919876543210');
        expect(normalizePhone('+91-98765-43210')).toBe('919876543210');
        expect(normalizePhone('098765 43210')).toBe('919876543210');
        expect(normalizePhone('12345')).toBe('');
        expect(normalizePhone('')).toBe('');
        expect(whatsAppReminderUrl('a & b\nc', '9876543210')).toBe('https://wa.me/919876543210?text=a%20%26%20b%0Ac');
        expect(whatsAppReminderUrl('hi', '')).toBe('https://wa.me/?text=hi');
    });

    test('statement model lists open bills with the right total label', () => {
        const s = buildStatement(party, { kind: 'payable', shopName: 'Shop', today: TODAY });
        expect(s).toMatchObject({
            shopName: 'Shop', partyName: 'Ram Lal', asOf: '22/10/2026', total: 123456.6,
            totalLabel: 'Total due', filename: 'statement_Ram_Lal_20261022.png'
        });
        expect(s.rows.map(r => r.date)).toEqual(['01/09/2026', '10/10/2026']);
        expect(buildStatement({ name: '', bills: [] }).partyName).toBe('No name');
    });
});

describe('#46/#77 Outstanding panel', () => {
    let toast;
    beforeEach(() => {
        toast = jest.spyOn(UIManager, 'showToast').mockImplementation(() => {});
        document.body.innerHTML = DUE_TEMPLATE;
        OutstandingManager.agingBucket = null;
        OutstandingManager.agingSort = 'amount';
        AppState.currentDueFilter = 'sale';
        AppState.purchaseHistory = [];
        AppState.retailSalesHistory = [
            { id: 'r1', billNumber: 'R1', customerName: 'Ram <img src=x onerror=alert(1)>', timestamp: Date.now() - 100 * 86400000, total: 500, payment: { cash: 0, online: 0, due: 500 }, customerPhone: '9876543210' },
            { id: 'r2', billNumber: 'R2', customerName: "O'Neil", timestamp: Date.now() - 5 * 86400000, total: 80, payment: { cash: 0, online: 0, due: 80 } }
        ];
    });
    afterEach(() => {
        jest.restoreAllMocks();
        AppState.retailSalesHistory = [];
    });

    test('shows bucket totals, chase list and party rows with names escaped', () => {
        OutstandingManager.renderDue();
        const panel = document.getElementById('dueAging');
        expect(panel.querySelectorAll('.aging-bucket')).toHaveLength(4);
        expect(panel.querySelector('.aging-total').textContent).toBe('₹580');
        expect(panel.querySelector('img')).toBeNull();
        expect(panel.querySelectorAll('.aging-party')).toHaveLength(2);
        expect(panel.querySelector('.aging-chase li').textContent).toContain('Ram <img');
        expect(panel.querySelector('.aging-badge').textContent).toContain('Over 90 days');
        expect(panel.querySelector('.aging-overdue').textContent).toBe('Overdue (> 30 days) ₹500');
        expect(panel.querySelector('.aging-chase li').textContent).toContain('₹500 overdue');
        // Who to chase first: one closed row with the top party and the overdue total (2026-12-04)
        const chase = panel.querySelector('[data-disclosure="dues-chase"] .disclosure-toggle');
        expect(chase.getAttribute('aria-expanded')).toBe('false');
        expect(chase.querySelector('.disclosure-title').textContent).toBe('Who to chase first (1)');
        expect(chase.querySelector('.disclosure-summary').textContent).toContain('₹500 overdue');
        expect(document.getElementById('dueChaseBody').hidden).toBe(true);
        expect(panel.textContent.toLowerCase()).not.toContain('staff');
        expect(document.querySelectorAll('#dueList [data-history-item]')).toHaveLength(2);
    });

    test('an age group with ₹0 is not coloured by its age', () => {
        AppState.retailSalesHistory = AppState.retailSalesHistory.slice(1);
        OutstandingManager.renderDue();
        const old = document.querySelector('#dueAging .aging-bucket.aging-b3');
        expect(old.classList.contains('is-zero')).toBe(true);
        expect(document.querySelector('#dueAging .aging-bucket.aging-b0').classList.contains('is-zero')).toBe(false);
    });

    test('tapping a bucket filters the bill list; tapping again shows all', () => {
        OutstandingManager.renderDue();
        OutstandingManager.setAgingBucket('90+');
        expect([...document.querySelectorAll('#dueList [data-history-item]')].map(el => el.textContent)).toEqual([expect.stringContaining('#R1')]);
        expect(document.querySelectorAll('#dueAgingParties .aging-party')).toHaveLength(1);
        OutstandingManager.setAgingBucket('90+');
        expect(document.querySelectorAll('#dueList [data-history-item]')).toHaveLength(2);
    });

    test('U-19/U-20: bills fold under the parties; a party tap shows its bills; chase rows act; Call only with a phone', () => {
        AppState.userRole = 'staff';
        OutstandingManager.billsOpen = false;
        OutstandingManager.partyFilter = null;
        OutstandingManager.renderDue();
        expect(document.getElementById('dueList').hidden).toBe(true);
        expect(document.getElementById('dueBillsToggle').textContent).toContain('Bills (2)');
        const chase = document.querySelector('.aging-chase li button');
        expect(chase.getAttribute('data-onclick')).toMatch(/^outstanding\.receiveFromParty\(/);
        expect(document.querySelectorAll('#dueAgingParties [data-party-pay]')).toHaveLength(2);
        expect(document.querySelectorAll('#dueAgingParties [data-party-call]')).toHaveLength(1);
        const open = jest.spyOn(window, 'open').mockImplementation(() => ({}));
        OutstandingManager.callParty(normalizePartyName('Ram <img src=x onerror=alert(1)>'));
        expect(open).toHaveBeenCalledWith('tel:+919876543210', '_blank');
        OutstandingManager.openParty(normalizePartyName("O'Neil"));
        expect(document.getElementById('dueList').hidden).toBe(false);
        expect([...document.querySelectorAll('#dueList [data-history-item]')].map(el => el.textContent)).toEqual([expect.stringContaining('#R2')]);
        OutstandingManager.clearPartyFilter();
        AppState.userRole = 'owner';
    });

    test('a party row\'s ⋯ is the shared floating menu (Remind, Statement, and Merge into… for the owner, D-119), so opening it moves nothing', () => {
        OutstandingManager.renderDue();
        const row = document.querySelector('#dueAgingParties .aging-party');
        const menu = row.querySelector('.aging-party-actions > details.menu.aging-more');
        expect(menu.matches(MENU)).toBe(true);
        expect(menu.querySelector('summary').getAttribute('aria-label')).toBe('More actions');
        expect(menu.lastElementChild.matches('.panel.menu-list')).toBe(true);
        expect([...menu.querySelectorAll('.menu-list > .btn')].map(b => b.textContent.trim())).toEqual(['Remind', 'Statement', 'Merge into…']);
        expect(fs.readFileSync(path.join(__dirname, '../../css/outstanding.css'), 'utf8')).not.toMatch(/\.aging-more/);
    });

    test('U-72: a search hides the all-party totals and says when nothing matches, with Clear search', () => {
        OutstandingManager.renderDue();
        const input = document.getElementById('outstandingSearchInput');
        input.value = 'zzz';
        OutstandingManager.searchOutstanding();
        expect(document.querySelector('#dueAging .aging-hero').hidden).toBe(true);
        expect(document.getElementById('dueList').hidden).toBe(false);
        expect(document.querySelector('#dueList .no-results-message').textContent).toContain('Nothing matches “zzz”');
        expect(document.querySelector('#dueList .due-bills').hidden).toBe(true);
        OutstandingManager.clearSearch();
        expect(input.value).toBe('');
        expect(document.querySelector('#dueAging .aging-hero').hidden).toBe(false);
        expect(document.querySelector('#dueList .no-results-message')).toBeNull();
    });

    test('F19: the bills are rows in one panel, each with one Receive or clear button (D-109)', () => {
        OutstandingManager.renderDue();
        const panels = document.querySelectorAll('#dueList > .panel.due-bills');
        expect(panels).toHaveLength(1);
        expect([...panels[0].children].map(el => el.matches('.due-bill[data-history-item]'))).toEqual([true, true]);
        expect([...panels[0].querySelectorAll('.due-bill-actions > button')].map(b => b.textContent.trim())).toEqual(['Receive or clear', 'Receive or clear']);
        expect(panels[0].querySelector('input')).toBeNull();
    });

    test('payables show no Remind button and no chase list', () => {
        AppState.currentDueFilter = 'purchase';
        AppState.purchaseHistory = [{ id: 'p1', customerName: 'Supplier', timestamp: Date.now(), payment: { cash: 0, online: 0, due: 70 } }];
        OutstandingManager.renderDue();
        const panel = document.getElementById('dueAging');
        expect(panel.textContent).toContain('To pay, by age');
        expect(panel.querySelector('.aging-remind')).toBeNull();
        expect(panel.querySelector('.aging-chase')).toBeNull();
    });

    test('Remind opens WhatsApp to the stored phone with the reminder text', async () => {
        const open = jest.spyOn(window, 'open').mockImplementation(() => ({}));
        await OutstandingManager.sendReminder(normalizePartyName('Ram <img src=x onerror=alert(1)>'));
        const url = open.mock.calls[0][0];
        expect(open).toHaveBeenCalledWith(url, '_blank');
        expect(url.startsWith('https://wa.me/919876543210?text=')).toBe(true);
        expect(decodeURIComponent(url.split('text=')[1])).toContain('Total due: ₹500');
    });

    test('Statement goes through the printer image path', async () => {
        const print = jest.spyOn(PrinterService, 'printStatement').mockResolvedValue(true);
        await OutstandingManager.printStatement("o'neil");
        expect(print).toHaveBeenCalledWith(expect.objectContaining({ partyName: "O'Neil", total: 80 }));
        await OutstandingManager.printStatement('nobody');
        expect(toast).toHaveBeenCalledWith('Nothing is due for this party');
    });
});

describe('#125 wholesale dues on Outstanding (All / Retail / Wholesale)', () => {
    const W = (over) => ({ source: 'sales-tab', timestamp: Date.now() - 10 * 86400000, total: 1000, payment: { cash: 400, online: 0, due: 600 }, ...over });
    beforeEach(() => {
        jest.spyOn(UIManager, 'showToast').mockImplementation(() => {});
        document.body.innerHTML = DUE_TEMPLATE;
        Object.assign(OutstandingManager, { agingBucket: null, partyFilter: null, agingSort: 'amount' });
        AppState.userRole = 'owner';
        AppState.settings = {};
        AppState.purchaseHistory = [{ id: 'p1', customerName: 'Supplier', timestamp: Date.now(), payment: { cash: 0, online: 0, due: 70 } }];
        AppState.retailSalesHistory = [
            { id: 'r1', billNumber: 'R1', customerName: 'Gupta', timestamp: Date.now() - 3 * 86400000, total: 500, payment: { cash: 0, online: 0, due: 500 } },
            { id: 'r2', billNumber: 'R2', customerName: 'Sita', timestamp: Date.now() - 2 * 86400000, total: 80, payment: { cash: 0, online: 0, due: 80 } }
        ];
        AppState.salesHistory = [
            W({ id: 'w1', billNumber: 'W1', customerName: 'gupta ' }),
            W({ id: 'w2', billNumber: 'W2', customerName: 'Hotel Raj' }),
            W({ id: 'w3', billNumber: 'W3', customerName: 'Paid', payment: { cash: 1000, online: 0, due: 0 } }),
            W({ id: 'w4', billNumber: 'W4', customerName: 'Void', voided: true }),
            W({ id: 'w5', billNumber: 'W5', customerName: 'Cleared', cleared: true }),
            W({ id: 'w6', billNumber: 'W6', customerName: 'Tiny', payment: { cash: 999.997, online: 0, due: 0.003 } })
        ];
    });
    afterEach(() => {
        jest.restoreAllMocks();
        AppState.retailSalesHistory = [];
        AppState.salesHistory = [];
        AppState.purchaseHistory = [];
        AppState.currentDueFilter = 'purchase';
    });
    const ids = () => [...document.querySelectorAll('#dueList [data-history-item]')].map(el => el.querySelector('[data-clear-open]').getAttribute('data-onclick').match(/clearBill\('([^']+)'/)[1]).sort();
    const total = () => document.querySelector('#dueAging .aging-total').textContent;
    const active = () => [...document.querySelectorAll('#due .due-seg > .active, #dueSaleKinds > .active')].map(b => b.dataset.dueKind || b.className.match(/filter-(purchase|sale)/)[1]);

    test('Sales shows All by default: retail and open wholesale bills (not paid, voided, cleared or a few paise)', () => {
        OutstandingManager.filterDue('sale');
        expect(ids()).toEqual(['r1', 'r2', 'w1', 'w2']);
        expect(total()).toBe('₹1,780');
        expect(active()).toEqual(['sale', 'sale']);
        expect(document.getElementById('dueSaleKinds').hidden).toBe(false);
        const chips = [...document.querySelectorAll('#dueList .due-kind-chip')].map(c => c.textContent);
        expect(chips.sort()).toEqual(['Retail', 'Retail', 'Wholesale', 'Wholesale']);
    });

    test('Retail and Wholesale lists, their own totals and titles; Purchases hides the choice', () => {
        OutstandingManager.filterDue('retail');
        expect(ids()).toEqual(['r1', 'r2']);
        expect(total()).toBe('₹580');
        expect(document.querySelector('#dueAging .aging-title').textContent).toBe('Retail: to receive, by age');
        expect(document.querySelector('#dueList .due-kind-chip')).toBeNull();
        OutstandingManager.filterDue('wholesale');
        expect(ids()).toEqual(['w1', 'w2']);
        expect(total()).toBe('₹1,200');
        expect(active()).toEqual(['sale', 'wholesale']);
        OutstandingManager.filterDue('purchase');
        expect(ids()).toEqual(['p1']);
        expect(document.getElementById('dueSaleKinds').hidden).toBe(true);
        AppState.salesHistory = [];
        OutstandingManager.filterDue('wholesale');
        expect(document.getElementById('dueList').textContent).toContain('No wholesale dues');
    });

    test('NEW-01: the Sales total follows the Retail / Wholesale chip, so it matches the list', () => {
        const seg = (id) => document.getElementById(id).textContent;
        OutstandingManager.filterDue('sale');
        expect([seg('dueSegTotalPurchase'), seg('dueSegTotalSale')]).toEqual(['₹70', '₹1,780']);
        OutstandingManager.filterDue('wholesale');
        expect([seg('dueSegTotalPurchase'), seg('dueSegTotalSale'), total()]).toEqual(['₹70', '₹1,200', '₹1,200']);
        OutstandingManager.filterDue('retail');
        expect(seg('dueSegTotalSale')).toBe('₹580');
        OutstandingManager.filterDue('purchase');
        expect(seg('dueSegTotalSale')).toBe('₹1,780');
        AppState.salesHistory = [];
        OutstandingManager.filterDue('wholesale');
        expect(seg('dueSegTotalSale')).toBe('');
    });

    test('NEW-01: Wholesale dues (and a party link) pick the list for that visit only', () => {
        OutstandingManager.homeFilter = 'sale';
        OutstandingManager.open('wholesale');
        expect(active()).toEqual(['sale', 'wholesale']);
        OutstandingManager.open(null);
        expect(active()).toEqual(['sale', 'sale']);
        expect(ids()).toEqual(['r1', 'r2', 'w1', 'w2']);
        OutstandingManager.filterDue('retail');
        OutstandingManager.open('wholesale');
        OutstandingManager.open(null);
        expect(active()).toEqual(['sale', 'retail']);
        OutstandingManager.showParty('purchase', 'Supplier');
        expect(active()).toEqual(['purchase']);
        OutstandingManager.open(null);
        expect(active()).toEqual(['sale', 'retail']);
        // A chip the user taps is remembered, as before
        OutstandingManager.filterDue('wholesale');
        OutstandingManager.open(null);
        expect(active()).toEqual(['sale', 'wholesale']);
        OutstandingManager.homeFilter = 'sale';
    });

    test('a role without Wholesale: Sales is retail only, no choice, no chips', () => {
        AppState.userRole = 'staff';
        OutstandingManager.filterDue('wholesale');
        expect(ids()).toEqual(['r1', 'r2']);
        expect(document.getElementById('dueSaleKinds').hidden).toBe(true);
        expect(document.querySelector('#dueList .due-kind-chip')).toBeNull();
        AppState.settings = { roleAccess: { staff: { wholesale: true } } };
        OutstandingManager.renderDue();
        expect(ids()).toEqual(['w1', 'w2']);
    });

    test('a wholesale bill on Outstanding records its payment, clears and opens as a wholesale bill', async () => {
        OutstandingManager.filterDue('sale');
        const row = [...document.querySelectorAll('#dueList [data-history-item]')].find(r => r.textContent.includes('W2'));
        expect(row.querySelector('[data-clear-open]').getAttribute('data-onclick')).toBe("outstanding.clearBill('w2', 'wholesale')");
        const record = jest.spyOn(OutstandingManager, 'recordDuePayment').mockResolvedValue(true);
        answerDueSheet(UIManager, OutstandingManager, { choice: 'receive', amount: 150, method: 'split', cash: 100 });
        await OutstandingManager.clearBill('w2', 'wholesale');
        expect(record).toHaveBeenCalledWith({ billType: 'wholesale', billId: 'w2', cash: 100, online: 50 });
        answerDueSheet(UIManager, OutstandingManager, { choice: 'clear', clearMethod: 'online' });
        await OutstandingManager.clearBill('w2', 'wholesale');
        expect(record).toHaveBeenLastCalledWith(expect.objectContaining({ billType: 'wholesale', billId: 'w2', cash: 0, online: 600, clear: true }));
        window.app = { wholesaleSales: { reprintSaleById: jest.fn() } };
        await OutstandingManager.showDetails('w2', 'wholesale');
        expect(window.app.wholesaleSales.reprintSaleById).toHaveBeenCalledWith('w2');
        delete window.app;
    });

    test('party rows: one Receive or clear for each; receive and clear work on one list\'s bills, so a party with both kinds picks Retail or Wholesale (D-109)', async () => {
        OutstandingManager.filterDue('sale');
        const btn = (name) => [...document.querySelectorAll('#dueAgingParties .aging-party')]
            .find(r => r.querySelector('.aging-party-name').textContent.trim().toLowerCase().startsWith(name))?.querySelector('[data-party-pay]');
        expect(btn('gupta').textContent).toBe('Receive or clear');
        expect(btn('gupta').getAttribute('data-onclick')).toBe("outstanding.clearParty('gupta', '')");
        expect(btn('hotel raj').getAttribute('data-onclick')).toContain("'wholesale')");
        expect(btn('sita').getAttribute('data-onclick')).toContain("'retail')");
        let seen = null;
        answerDueSheet(UIManager, OutstandingManager, { ok: false, seen: (x) => { seen = x; } });
        await OutstandingManager.clearParty('gupta', '');
        expect(document.querySelector('[data-clear-panel="receive"]').textContent).toContain('pick Retail or Wholesale above');
        expect(document.querySelector('#ppAmount')).toBeNull();
        expect(seen.opts.validate()).toBe(false);
        // Write off takes both
        answerDueSheet(UIManager, OutstandingManager, { choice: 'writeOff', ok: false, seen: (x) => { seen = x; } });
        await OutstandingManager.clearParty('gupta', '');
        expect(seen.opts.validate()).toBe(true);
        expect(document.querySelectorAll('.due-wo-more tbody tr')).toHaveLength(2);
        OutstandingManager.filterDue('wholesale');
        expect(btn('gupta').getAttribute('data-onclick')).toContain("'wholesale')");
    });

    test('window.app passes the list to Receive payment; the billing hint and the Today reminder open Retail', async () => {
        jest.spyOn(console, 'log').mockImplementation(() => {});
        await import('../main.js');
        const receive = jest.spyOn(OutstandingManager, 'receiveFromParty').mockResolvedValue(undefined);
        window.app.outstanding.receiveFromParty('hotel raj', 'wholesale');
        expect(receive).toHaveBeenCalledWith('hotel raj', 'wholesale');
        const show = jest.spyOn(OutstandingManager, 'showParty').mockImplementation(() => {});
        window.app.outstanding.showParty('retail', 'Gupta');
        expect(show).toHaveBeenCalledWith('retail', 'Gupta');
        show.mockRestore();
        OutstandingManager.showParty('retail', 'Gupta');
        expect(ids()).toEqual(['r1']);
        expect(document.querySelector('#dueSaleKinds [data-due-kind="retail"]').classList.contains('active')).toBe(true);
    });

    test('reminders and statements on All cover the party\'s retail and wholesale dues', async () => {
        const print = jest.spyOn(PrinterService, 'printStatement').mockResolvedValue(true);
        OutstandingManager.filterDue('sale');
        await OutstandingManager.printStatement('gupta');
        expect(print).toHaveBeenCalledWith(expect.objectContaining({ total: 1100 }));
        OutstandingManager.filterDue('retail');
        await OutstandingManager.printStatement('gupta');
        expect(print).toHaveBeenLastCalledWith(expect.objectContaining({ total: 500 }));
    });

    test('dueRows: the lists as pure data', () => {
        const src = { purchases: AppState.purchaseHistory, retailSales: AppState.retailSalesHistory, wholesaleSales: AppState.salesHistory };
        expect(dueRows(src, 'sale').map(r => [r.id, r.transactionType, r.outstanding])).toEqual([['r1', 'retail', 500], ['r2', 'retail', 80], ['w1', 'wholesale', 600], ['w2', 'wholesale', 600]]);
        expect(dueRows(src, 'sale', { wholesale: false }).map(r => r.id)).toEqual(['r1', 'r2']);
        expect(dueRows(src, 'wholesale', { wholesale: false })).toEqual([]);
        expect(dueRows(src, 'x').map(r => r.id)).toEqual(['p1']);
        expect(dueRows(src, 'wholesale')[0]).toMatchObject({ totalAmount: 1000, paidAmount: 400 });
    });
});

describe('openExternal (WhatsApp / browser links)', () => {
    const fakeWin = (opened, native = false) => {
        const w = { location: { href: 'http://app/' }, open: jest.fn(() => opened) };
        if (native) w.Capacitor = { isNativePlatform: () => true };
        return w;
    };

    test('web: a new tab opens and the app tab does not navigate', () => {
        const tab = { opener: 'app' };
        const w = fakeWin(tab);
        expect(openExternal('https://wa.me/?text=hi', w)).toBe('tab');
        expect(w.open).toHaveBeenCalledWith('https://wa.me/?text=hi', '_blank');
        expect(tab.opener).toBeNull();
        expect(w.location.href).toBe('http://app/');
    });

    test('web: only a blocked popup falls back to this tab', () => {
        const w = fakeWin(null);
        expect(openExternal('https://wa.me/?text=hi', w)).toBe('same-tab');
        expect(w.location.href).toBe('https://wa.me/?text=hi');
    });

    test('APK: handed to the system, no navigation', () => {
        const w = fakeWin(null, true);
        expect(openExternal('https://wa.me/?text=hi', w)).toBe('system');
        expect(w.open).toHaveBeenCalledWith('https://wa.me/?text=hi', '_system');
        expect(w.location.href).toBe('http://app/');
    });

    test('APK with AppShell: Android opens it, and says so when no app could', async () => {
        const toast = jest.spyOn(UIManager, 'showToast').mockImplementation(() => {});
        const w = fakeWin(null, true);
        w.Capacitor.Plugins = { AppShell: { openUrl: jest.fn(async ({ url }) => ({ opened: !url.startsWith('upi:') })) } };
        expect(openExternal('https://wa.me/?text=hi', w)).toBe('system');
        expect(openExternal('upi://pay?pa=shop@upi', w)).toBe('system');
        await new Promise(r => setTimeout(r, 0));
        expect(w.open).not.toHaveBeenCalled();
        expect(toast).toHaveBeenCalledTimes(1);
        expect(toast).toHaveBeenCalledWith(t('msg.common.could_not_open_upi'), 'warning');
        toast.mockRestore();
    });

    test('the "could not open" message names WhatsApp, UPI or a link', () => {
        expect(notOpenedKey('https://wa.me/919999?text=x')).toBe('msg.common.could_not_open_whatsapp');
        expect(notOpenedKey('whatsapp://send?text=x')).toBe('msg.common.could_not_open_whatsapp');
        expect(notOpenedKey('upi://pay?pa=x')).toBe('msg.common.could_not_open_upi');
        expect(notOpenedKey('https://example.com/a.apk')).toBe('msg.common.could_not_open_link');
    });
});