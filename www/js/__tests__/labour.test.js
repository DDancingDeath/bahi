/**
 * @fileoverview Labour on purchases (docs/calculations.md T-LAB-1, T-LAB-2):
 * utils/labour.js, the package-weight setting, the Today Labour card in English
 * and Hindi, its bill-wise breakdown and the day report lines.
 */
import fs from 'fs';
import path from 'path';
import {
    labourDeducted, labourGap, periodLabourGap, labourToPay, labourPackages, labourSummary, labourToPayByDay, billKg, billPackets, billLightKg, labourTicked,
    normalizePackageKg, DEFAULT_LABOUR_PACKAGE_KG
} from '../utils/labour.js';
import { buildDayReportText } from '../utils/anomalies.js';
import { DayManager } from '../modules/day.js';
import { AnomaliesManager } from '../modules/anomalies.js';
import { CashManagementManager } from '../modules/cash-management.js';
import { SettingsManager, packageKgInRange } from '../modules/settings.js';
import { FirebaseService } from '../firebase/firestore-service.js';
import { UIManager } from '../ui/ui-manager.js';
import { AppState } from '../utils/state.js';
import { todayLocalISO } from '../utils/dates.js';
import { applyTranslations, setLang, resetLangForTests } from '../i18n/index.js';

const DEVANAGARI = /[\u0900-\u097F]/;
// English words; the unit kg is written the same in Hindi.
const LATIN_WORD = /(?!kg(?![A-Za-z]))[A-Za-z]{2,}/;
const RATE = { laborRate: 6, labourPackageKg: 35 };

const line = (qty, packets = 0) => ({ name: 'Wheat', qty, rate: 25, total: qty * 25, weights: Array(packets).fill(packets ? qty / packets : 0) });
const bags = (...groups) => groups.flatMap(([n, kg]) => Array(n).fill(kg));
const weighed = (weights) => ({ name: 'Wheat', qty: weights.reduce((a, w) => a + w, 0), rate: 25, total: 0, weights });
const purchase = (id, items, laborCharges, extra = {}) => ({ id, date: `${todayLocalISO()}T10:00:00`, items, laborCharges, ...extra });
// Labour ticked with no heavy packet: ₹0 deducted, the form saves its working "6 × 0"
const tickedLight = (id, items, extra = {}) => purchase(id, items, 0, { laborCalc: '6 × 0', ...extra });
const opening = (id) => ({ id, date: `${todayLocalISO()}T09:00:00`, items: [line(500, 25)], laborCharges: 60, laborCalc: '6 × 10', openingBalance: { amount: 900 } });

describe('utils/labour.js', () => {
    test('0 kg: nothing to pay, nothing deducted', () => {
        expect(labourToPay([], RATE)).toEqual({ deducted: 0, collected: 0, kg: 0, packageKg: 35, packages: 0, rate: 6, amount: 0 });
        expect(labourToPay([tickedLight('p', [])], RATE).packages).toBe(0);
        expect(labourDeducted([])).toEqual({ amount: 0, bills: 0 });
        expect(labourSummary(undefined, RATE)).toMatchObject({ difference: 0, rows: [], kg: 0 });
    });

    test.each([[35, 1], [70, 2], [350, 10], [3500, 100]])('exact multiple of light kg: %p kg = %p packages', (kg, packages) => {
        expect(labourToPay([tickedLight('p', [line(kg, kg / 5)])], RATE)).toMatchObject({ deducted: 0, kg, packages, amount: packages * 6 });
    });

    test.each([[1, 1], [34.99, 1], [35.01, 2], [1000, 29], [69.5, 2]])('a part package is rounded up: %p kg = %p packages', (kg, packages) => {
        expect(labourPackages(kg, 35)).toBe(packages);
    });

    test('light kg summed from several lines is not pushed over a package by float error', () => {
        expect(labourToPay([tickedLight('p', [line(23.1, 1), line(11.9, 1)])], RATE)).toMatchObject({ kg: 35, packages: 1 });
    });

    test('D-108 worked example: A 10 × 40 kg ₹60 + B 20 × 25 kg ₹0 = 60 + ⌈500 ÷ 35⌉ = 15 × ₹6 = ₹150', () => {
        const A = purchase('A', [weighed(bags([10, 40]))], 60, { laborCalc: '6 × 10' });
        const B = tickedLight('B', [weighed(bags([20, 25]))]);
        expect(labourToPay([A, B], RATE)).toEqual({ deducted: 60, collected: 0, kg: 500, packageKg: 35, packages: 15, rate: 6, amount: 150 });
        // C: Labour unticked (5 × 40 + 4 × 25): adds nothing, its light packets included
        const C = purchase('C', [weighed(bags([5, 40], [4, 25]))], 0);
        expect(labourToPay([A, B, C], RATE)).toMatchObject({ deducted: 60, kg: 500, packages: 15, amount: 150 });
        // D: 10 heavy packets, ₹40 typed by hand (no working saved): adds the ₹40 typed
        const D = purchase('D', [weighed(bags([10, 40]))], 40);
        expect(labourToPay([A, B, C, D], RATE)).toMatchObject({ deducted: 100, kg: 500, packages: 15, amount: 190 });
        expect(labourSummary([A, B, C, D], RATE)).toMatchObject({ difference: 90, kg: 1600 });
    });

    test('a bill with heavy and light packets: the heavy ones are deducted, the light ones estimated', () => {
        const mixed = purchase('M', [weighed(bags([3, 40], [2, 25])), weighed(bags([2, 30], [1, 30.5]))], 18, { laborCalc: '6 × 3' });
        // light: 2 × 25 + 2 × 30 (at the heavy weight is light) = 110 kg → ⌈110 ÷ 35⌉ = 4
        expect(labourToPay([mixed], RATE)).toEqual({ deducted: 18, collected: 0, kg: 110, packageKg: 35, packages: 4, rate: 6, amount: 42 });
        expect(labourToPay([mixed], { ...RATE, heavyWeightThreshold: 24 })).toMatchObject({ kg: 0, packages: 0, amount: 18 });
        expect(labourToPay([mixed], { ...RATE, heavyWeightThreshold: 50 })).toMatchObject({ kg: 260.5, packages: 8, amount: 66 });
    });

    test('Labour ticked: labour on the bill or a saved working; ₹0 with no working is unticked', () => {
        expect([{ laborCharges: 6 }, { labour: 6 }, { laborCalc: '6 × 0' }, { laborCharges: 0 }, { laborCalc: ' ' }, {}, null].map(labourTicked))
            .toEqual([true, true, true, false, false, false, false]);
    });

    test('older lines without packet weights: light only when their average packet is at or below the heavy weight', () => {
        expect(billLightKg({ items: [{ qty: 250, packets: 10 }, { qty: 400, packets: 10 }] }, 30)).toBe(250);
        expect(billLightKg({ items: [{ quantity: 300, packets: 10 }] }, 30)).toBe(300);
        // no packet count on the line: the bill's packets not counted on other lines, else one packet of its kg
        expect(billLightKg({ items: [{ qty: 300 }], totalPackets: 12 }, 30)).toBe(300);
        expect(billLightKg({ items: [{ qty: 300 }], totalPackets: 5 }, 30)).toBe(0);
        expect(billLightKg({ items: [{ qty: 50, weights: [25, 25] }, { qty: 100 }], totalPackets: 6 }, 30)).toBe(150);
        expect(billLightKg({ items: [{ qty: 20 }, { qty: 40 }] }, 30)).toBe(20);
        expect(billLightKg({ items: [{ qty: 40 }], totalPackets: 'x' }, 30)).toBe(0);
        expect(billLightKg({}, 30)).toBe(0);
    });

    test('a package weight change changes the packages; out-of-range values use 35 kg', () => {
        const bills = [tickedLight('p', [line(1000, 50)])];
        expect(labourToPay(bills, { laborRate: 6, labourPackageKg: 40 })).toMatchObject({ packages: 25, amount: 150 });
        expect(labourToPay(bills, { laborRate: 6, labourPackageKg: 50 })).toMatchObject({ packages: 20, amount: 120 });
        expect(labourToPay(bills, { laborRate: 8, labourPackageKg: 1 })).toMatchObject({ packages: 1000, amount: 8000 });
        [0, -5, 200.5, 500, 'x', '', null, undefined].forEach(bad => {
            expect(labourToPay(bills, { laborRate: 6, labourPackageKg: bad })).toMatchObject({ packageKg: DEFAULT_LABOUR_PACKAGE_KG, packages: 29 });
        });
        expect(labourToPay(bills, {})).toMatchObject({ packageKg: 35, rate: 6, amount: 174 });
        // Billing (purchase.js) treats a 0 rate as unset and uses ₹6; so does To pay.
        expect(labourToPay(bills, { laborRate: 0 })).toMatchObject({ rate: 6, packages: 29, amount: 174 });
    });

    test('old-app opening records are left out of both figures', () => {
        const s = labourSummary([opening('o1'), tickedLight('p', [line(70, 7)])], RATE);
        expect(s.deducted).toEqual({ amount: 0, bills: 0 });
        expect(s.toPay).toMatchObject({ kg: 70, packages: 2, amount: 12 });
        expect(s.rows.map(r => r.bill.id)).toEqual(['p']);
    });

    test('mixed bills: deducted counts ticked labour; the estimate adds the light kg of ticked bills only', () => {
        const bills = [
            purchase('ticked', [line(600, 12)], 72, { laborCalc: '6 × 12' }),
            purchase('unticked', [line(400, 20)], 0),
            purchase('legacy', [{ item: 'Rice', quantity: 35, amount: 700 }], undefined, { labour: 6, totalPackets: 1 })
        ];
        const s = labourSummary(bills, RATE);
        expect(s.deducted).toEqual({ amount: 78, bills: 2 });
        expect(s.toPay).toMatchObject({ deducted: 78, kg: 0, packages: 0, amount: 78 });
        expect(s.difference).toBe(0);
        expect(s.kg).toBe(1035);
        expect(s.rows.map(r => [r.bill.id, r.kg, r.packets, r.labour])).toEqual([
            ['ticked', 600, 12, 72], ['unticked', 400, 20, 0], ['legacy', 35, 1, 6]
        ]);
        expect(billKg({})).toBe(0);
        expect(billPackets({ totalPackets: 'x' })).toBe(0);
    });

    test('a period is rounded up day by day', () => {
        const bills = [{ ...tickedLight('a', [line(10, 1)]), day: 'd1' }, { ...purchase('b', [line(10, 1)], 6), day: 'd2' }, opening('o')];
        expect(labourToPayByDay(bills, RATE, b => b.day || 'd1')).toEqual({ deducted: 6, kg: 20, packages: 2, amount: 18, days: 2 });
        expect(labourToPay(bills, RATE)).toMatchObject({ packages: 1, amount: 12 });
    });

    test('normalizePackageKg keeps 1–200 kg', () => {
        expect([1, 35, 42.5, 200, '40'].map(normalizePackageKg)).toEqual([1, 35, 42.5, 200, 40]);
        expect([0.99, 201, NaN].map(normalizePackageKg)).toEqual([35, 35, 35]);
    });
});

describe('Settings › Aadhat: package weight for labour', () => {
    let shared;
    beforeEach(() => {
        document.body.innerHTML = '<input id="settingHeavyWeight"><input id="settingLaborRate"><input id="settingLabourPackageKg">';
        window.app = {};
        AppState.settings = { laborRate: 6, heavyWeightThreshold: 30 };
        AppState.userRole = 'owner';
        AppState.printerSettings = { enabled: false };
        jest.spyOn(SettingsManager, 'updatePrinterStatus').mockImplementation(() => {});
        jest.spyOn(UIManager, 'hapticFeedback').mockImplementation(() => {});
        jest.spyOn(UIManager, 'showToast').mockImplementation(() => {});
        shared = jest.spyOn(FirebaseService, 'saveSharedLabourSettings').mockResolvedValue(undefined);
        localStorage.clear();
    });
    afterEach(() => { delete window.app; jest.restoreAllMocks(); localStorage.clear(); });

    test('defaults to 35 kg and is shared with the labour rate', async () => {
        SettingsManager.loadSettings();
        const input = document.getElementById('settingLabourPackageKg');
        expect(input.value).toBe('35');
        expect(input.disabled).toBe(false);
        input.value = '40';
        expect(await SettingsManager.saveSettings()).toBe(true);
        expect(shared).toHaveBeenCalledWith({ laborRate: 6, heavyWeightThreshold: 30, labourPackageKg: 40 });
        expect(AppState.settings.labourPackageKg).toBe(40);
    });

    test.each(['0', '0.5', '201', '1000', '-35'])('%p kg is refused: the field goes back and nothing is saved', async (typed) => {
        AppState.settings.labourPackageKg = 40;
        SettingsManager.loadSettings();
        document.getElementById('settingLabourPackageKg').value = typed;
        expect(await SettingsManager.saveSettings()).toBe(false);
        expect(shared).not.toHaveBeenCalled();
        expect(document.getElementById('settingLabourPackageKg').value).toBe('40');
        expect(UIManager.showToast).toHaveBeenCalledWith('Package weight must be between 1 and 200 kg. Not changed.');
    });

    test('1 and 200 kg are allowed; blank goes back to 35', () => {
        expect(['1', '200', '35.5', ''].map(packageKgInRange)).toEqual([true, true, true, true]);
        expect(['0.99', '200.01', 'abc'].map(packageKgInRange)).toEqual([false, false, false]);
    });

    test('a member cannot change it; shared value from settings/app is used on every device', async () => {
        AppState.userRole = 'staff';
        SettingsManager.loadSettings();
        expect(document.getElementById('settingLabourPackageKg').disabled).toBe(true);
        await SettingsManager.applySharedSettings({ laborRate: 7, labourPackageKg: 50 });
        expect(AppState.settings).toMatchObject({ laborRate: 7, labourPackageKg: 50 });
        expect(document.getElementById('settingLabourPackageKg').value).toBe('50');
        await SettingsManager.applySharedSettings({ laborRate: 7, labourPackageKg: 999 });
        expect(AppState.settings.labourPackageKg).toBe(35);
    });
});

describe('Today Labour card (single language)', () => {
    const template = fs.readFileSync(path.join(__dirname, '..', '..', 'templates', 'day.html'), 'utf8');
    let modal;
    beforeEach(() => {
        jest.spyOn(console, 'warn').mockImplementation(() => {});
        jest.spyOn(AnomaliesManager, 'renderDayReport').mockImplementation(() => {});
        modal = jest.spyOn(UIManager, 'showModalWithHtml').mockResolvedValue(true);
        AppState.purchaseHistory = [
            purchase('p1', [line(600, 12)], 72, { laborCalc: '6 × 12', billNumber: 'P1', customerName: 'Ram <b>Lal</b>' }),
            tickedLight('p2', [line(400, 20)], { billNumber: 'P2', customerName: 'Shyam' }),
            opening('o1')
        ];
        AppState.salesHistory = [];
        AppState.retailSalesHistory = [];
        AppState.expensesHistory = [];
        AppState.settings = { laborRate: 6, labourPackageKg: 35 };
        CashManagementManager.todaySession = null;
        document.body.innerHTML = template;
    });
    afterEach(() => {
        jest.restoreAllMocks();
        resetLangForTests();
        AppState.purchaseHistory = [];
    });
    const render = (lang) => {
        setLang(lang, { store: null });
        applyTranslations(document);
        DayManager.loadTodayData();
        return document.getElementById('todayLabourCard').textContent.replace(/\s+/g, ' ').trim();
    };

    const rows = () => [...document.querySelectorAll('#todayLabourCard .row')].map(r => [...r.children].map(c => c.textContent).join(' '));
    const line1 = () => document.querySelector('#todayLabourToggle .disclosure-summary').textContent.replace(/\s+/g, ' ').trim();

    test('English: one closed line "Deducted · Est. pay"; open: Deducted, Estimated pay and Paid with no mismatch lines', () => {
        const card = render('en');
        expect(line1()).toBe('Deducted ₹72 · Est. pay ₹144');
        expect(document.getElementById('todayLabourToggle').getAttribute('aria-expanded')).toBe('false');
        expect(document.querySelector('[data-disclosure="today-labour"] [data-disclosure-alert]')).toBeNull();
        expect(rows()).toEqual(['Deducted (purchase) ₹72', 'Estimated pay ₹144', 'Paid ₹0']);
        expect(card).not.toMatch(/less|more|differs|bills?\)|expenses?\)|kg ÷|part package|matches/);
        expect(card).toContain('Details');
        expect(card).not.toMatch(DEVANAGARI);
        const css = fs.readFileSync(path.join(__dirname, '..', '..', 'css', 'surfaces.css'), 'utf8');
        expect(css).toMatch(/\.disclosure-line \.disclosure-summary \{[^}]*text-align: right/);
    });

    test('Hindi: the same numbers with no English words', () => {
        const card = render('hi');
        expect(line1()).toBe('काटी ₹72 · अनुमान ₹144');
        expect(rows()).toEqual(['काटी गई (खरीद) ₹72', 'अनुमानित मज़दूरी ₹144', 'दिया ₹0']);
        expect(card).not.toMatch(LATIN_WORD);
    });

    test('at ≥ 1280 px: an open .panel-float "Labour" with the same three rows', () => {
        DayManager.wideToday = { matches: true };
        try {
            render('en');
            expect(document.querySelector('#todayLabourCard.panel-float > .panel-legend').textContent).toBe('Labour');
            expect(document.getElementById('todayLabourToggle')).toBeNull();
            expect(rows()).toEqual(['Deducted (purchase) ₹72', 'Estimated pay ₹144', 'Paid ₹0']);
        } finally {
            DayManager.wideToday = null;
        }
    });
    test('OD-03 step 1: paid to labourers = today\'s Labour expenses (any spelling); the difference is paid − deducted', () => {
        const today = todayLocalISO();
        AppState.expensesHistory = [
            { id: 'e1', date: today, type: 'Labor', amount: 50, category: 'business' },
            { id: 'e2', date: today, type: ' labour charges ', amount: 40 },
            { id: 'e3', date: today, type: 'मजदूरी', amount: 10 },
            { id: 'e4', date: today, type: 'Labour', amount: 500, voided: true },
            { id: 'e5', date: today, type: 'Labour', amount: 300, category: 'personal' },
            { id: 'e6', date: today, type: 'Tea', amount: 20 },
            { id: 'e7', date: '2020-01-01', type: 'Labour', amount: 70 }
        ];
        render('en');
        expect(document.getElementById('todayLabourPaid').textContent).toBe('₹100');
        AppState.expensesHistory = [{ id: 'e1', date: today, type: 'Labour', amount: 72 }];
        DayManager.loadTodayData();
        expect(document.getElementById('todayLabourPaid').textContent).toBe('₹72');
        // display only: Today's business expenses still count it once, as before
        expect(document.getElementById('todayBusinessExpenses').textContent).toBe('₹72');
    });

    test('tap: bill-wise breakdown with kg, packets and labour deducted, names escaped', async () => {
        render('en');
        DayManager.showLabourBreakdown();
        expect(modal).toHaveBeenCalledTimes(1);
        const [html, title] = modal.mock.calls[0];
        expect(title).toBe('Labour today');
        const box = document.createElement('div');
        box.innerHTML = html;
        const rows = [...box.querySelectorAll('tbody tr, tfoot tr')].map(tr => [...tr.children].map(td => td.textContent));
        expect(rows).toEqual([
            ['#P1 Ram <b>Lal</b>', '600', '12', '₹72'],
            ['#P2 Shyam', '400', '20', '₹0'],
            ['Total', '1,000', '32', '₹72']
        ]);
        expect(box.querySelector('b')).toBeNull();
        expect(box.textContent).toContain('To pay labour (estimate) ₹144 = deducted ₹72 + light packets 400 kg ÷ 35 kg = 12 × ₹6');
        expect(box.textContent).toContain('A part package counts as a full one.');
    });

    test('day report (WhatsApp / image) has both lines, in one language', async () => {
        render('en');
        for (let i = 0; i < 10; i++) await Promise.resolve();
        const totals = AnomaliesManager.renderDayReport.mock.calls.at(-1)[0];
        const en = buildDayReportText({ dayKey: todayLocalISO(), totals });
        expect(en).toContain('Labour deducted from farmers: ₹72 (1 bill)');
        expect(en).toContain('Labour to pay: ₹144 (deducted ₹72 + light packets 400 kg ÷ 35 kg = 12 × ₹6)');
        setLang('hi', { store: null });
        const hi = buildDayReportText({ dayKey: todayLocalISO(), totals });
        expect(hi).toContain('किसानों से काटी गई मज़दूरी: ₹72 (1 बिल)');
        expect(hi).toContain('मज़दूरों को देनी है: ₹144 (काटी गई ₹72 + हल्की बोरियाँ 400 kg ÷ 35 kg = 12 × ₹6)');
        expect(hi.split('\n').filter(l => /मज़दूरी|मज़दूरों/.test(l)).join(' ')).not.toMatch(LATIN_WORD);
    });
});

test('T-LAB-3: to pay and deducted match within 50 paise, else more / less', () => {
    expect(labourGap(0.49)).toEqual({ amount: 0.49, kind: 'same' });
    expect(labourGap(-0.49)).toEqual({ amount: 0.49, kind: 'same' });
    expect(labourGap(0.5)).toEqual({ amount: 0.5, kind: 'more' });
    expect(labourGap(-0.5)).toEqual({ amount: 0.5, kind: 'less' });
});

test('T-LAB-3 for a period: to pay − deducted to the paise, then labourGap', () => {
    expect(periodLabourGap(150, 102)).toEqual({ amount: 48, kind: 'more' });
    expect(periodLabourGap(100.1, 100.6)).toEqual({ amount: 0.5, kind: 'less' });
    expect(periodLabourGap(0.3, 0.1)).toEqual({ amount: 0.2, kind: 'same' });
});
