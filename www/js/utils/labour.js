// @ts-check
/**
 * @fileoverview Labour on purchases (docs/calculations.md T-LAB-1, T-LAB-2):
 * what was deducted from farmers on the bills, and the estimate to pay the labour
 * (deducted + the light packets' kg ÷ package weight, rounded up, × labour rate; D-108).
 * Pure: callers pass the bills of one day (or another period) and the settings.
 * @module utils/labour
 */

import {
    activeExpenses, activityBills, billLabour, formatKg, formatRupees, isPersonalExpense, normalizeLabourSettings, readLineItem, round2, toMoney,
    DEFAULT_LABOUR_PACKAGE_KG, LABOUR_PACKAGE_KG_MIN, LABOUR_PACKAGE_KG_MAX, normalizePackageKg
} from './money.js';
import { tn } from '../i18n/index.js';

export { billLabour, formatKg, DEFAULT_LABOUR_PACKAGE_KG, LABOUR_PACKAGE_KG_MIN, LABOUR_PACKAGE_KG_MAX, normalizePackageKg };

/**
 * "= deducted ₹60 + light packets 500 kg ÷ 35 kg = 15 × ₹6" in the app language.
 * @param {{deducted?: number, kg: number, packageKg: number, packages: number, rate: number}} toPay - labourToPay result
 * @param {string} key - catalogue key with {deducted} {kg} {packageKg} {packages} {rate}
 * @param {Rec} [params] - extra params
 * @param {'en'|'hi'} [lang]
 * @returns {string}
 */
export function labourCalcText(toPay, key, params = {}, lang) {
    return tn(key, toPay.packages, {
        deducted: formatRupees(toPay.deducted || 0, 'exact'),
        kg: formatKg(toPay.kg), packageKg: formatKg(toPay.packageKg), packages: toPay.packages,
        rate: formatRupees(toPay.rate, { small: true }), ...params
    }, lang);
}

/**
 * T-LAB-2: Labour was ticked on this purchase bill. Not stored as such: labour on the bill (> 0, typed or worked
 * out), or the form's saved working (`laborCalc`, "6 × 0" when ticked with no heavy packet). A bill ticked with
 * ₹0 typed by hand looks unticked.
 * @param {?Bill|undefined} bill
 * @returns {boolean}
 */
export function labourTicked(bill) {
    if (billLabour(bill) > 0) return true;
    return typeof bill?.laborCalc === 'string' && bill.laborCalc.trim() !== '';
}

/**
 * T-LAB-2: kg of the light packets on a purchase bill (at or below the heavy weight, the BF-LAB rule: heavy is
 * above it). A line with packet weights: Σ its weights at or below the threshold. A line without them (older
 * bills): the whole line is light only when its average packet is at or below the threshold; its packets are
 * the line's `packets`, else the bill's `totalPackets` not counted on other lines (shared by those lines' kg),
 * else 1 (the line is one packet of its kg).
 * @param {?Bill|undefined} bill
 * @param {number} heavyWeightThreshold - kg
 * @returns {number}
 */
export function billLightKg(bill, heavyWeightThreshold) {
    const items = (Array.isArray(bill?.items) ? bill.items : []).filter(i => i && typeof i === 'object');
    /** @type {(item: *) => number[]} */
    const weightsOf = (item) => (Array.isArray(item.weights) ? item.weights.map(Number).filter((/** @type {number} */ w) => w > 0) : []);
    const countOf = (/** @type {*} */ item) => {
        const n = toMoney(item.packets);
        return n && n > 0 ? n : 0;
    };
    const centi = (/** @type {number} */ kg) => Math.round(kg * 100);
    let light = 0;
    let counted = 0;
    /** @type {number[]} */
    const bare = [];
    items.forEach(item => {
        const weights = weightsOf(item);
        if (weights.length) {
            counted += weights.length;
            light += weights.filter(w => w <= heavyWeightThreshold).reduce((s, w) => s + w, 0);
            return;
        }
        const qty = readLineItem(item).qty;
        const packets = countOf(item);
        if (packets) {
            counted += packets;
            if (qty > 0 && centi(qty) <= centi(heavyWeightThreshold) * packets) light += qty;
            return;
        }
        bare.push(qty);
    });
    const bareKg = bare.reduce((s, q) => s + (q > 0 ? q : 0), 0);
    const stored = toMoney(bill?.totalPackets);
    const left = stored && stored > 0 ? Math.round(stored) - counted : 0;
    if (bare.length && left > 0) {
        if (bareKg > 0 && centi(bareKg) <= centi(heavyWeightThreshold) * left) light += bareKg;
    } else {
        bare.forEach(q => { if (q > 0 && q <= heavyWeightThreshold) light += q; });
    }
    return round2(light);
}

/**
 * kg on a purchase bill: Σ line kg.
 * @param {?Bill|undefined} bill
 * @returns {number}
 */
export function billKg(bill) {
    const items = Array.isArray(bill?.items) ? bill.items : [];
    return round2(items.reduce((sum, item) => sum + readLineItem(item).qty, 0));
}

/**
 * Packets (weighings) on a purchase bill: Σ line weights, else the stored totalPackets.
 * @param {?Bill|undefined} bill
 * @returns {number}
 */
export function billPackets(bill) {
    const items = Array.isArray(bill?.items) ? bill.items : [];
    const counted = items.reduce((sum, item) => sum + (Array.isArray(item?.weights) ? item.weights.length : 0), 0);
    if (counted > 0) return counted;
    const stored = toMoney(bill?.totalPackets);
    return stored && stored > 0 ? Math.round(stored) : 0;
}

/**
 * T-LAB-1: labour deducted from farmers on these purchase bills.
 * @param {Array<?Bill|undefined>} bills
 * @returns {{amount: number, bills: number}} bills = bills with labour > 0
 */
export function labourDeducted(bills) {
    const list = activityBills(bills);
    let amount = 0;
    let count = 0;
    list.forEach(b => {
        const v = billLabour(b);
        amount += v;
        if (v > 0) count += 1;
    });
    return { amount: round2(amount), bills: count };
}

/**
 * Packages for the labour: kg ÷ package weight, rounded UP (a part package is paid as one).
 * @param {number} kg
 * @param {number} packageKg
 * @returns {number}
 */
export function labourPackages(kg, packageKg) {
    const total = round2(kg);
    if (!(total > 0)) return 0;
    return Math.ceil(total / normalizePackageKg(packageKg) - 1e-9);
}

/**
 * T-LAB-2 (D-108): what to pay the labour: the labour deducted on these purchase bills (T-LAB-1, typed amounts
 * included) + the light packets of the bills with Labour ticked, kg ÷ package weight rounded up × rate. Bills
 * with Labour unticked add nothing.
 * @param {Array<?Bill|undefined>} bills
 * @param {{laborRate?: *, labourPackageKg?: *, heavyWeightThreshold?: *}} [settings] - Settings › Aadhat (shared)
 * @returns {{deducted: number, kg: number, packageKg: number, packages: number, rate: number, amount: number}}
 *   kg = the light packets' kg
 */
export function labourToPay(bills, settings = {}) {
    const { laborRate: rate, labourPackageKg: packageKg, heavyWeightThreshold } = normalizeLabourSettings(settings);
    const list = activityBills(bills);
    const deducted = labourDeducted(list).amount;
    const kg = round2(list.filter(labourTicked).reduce((sum, b) => sum + billLightKg(b, heavyWeightThreshold), 0));
    const packages = labourPackages(kg, packageKg);
    return { deducted, kg, packageKg, packages, rate, amount: round2(deducted + packages * rate) };
}

/**
 * T-LAB-2 for a period longer than a day: each day rounded up on its own, then summed.
 * @param {Array<?Bill|undefined>} bills
 * @param {Rec} settings
 * @param {(bill: ?Bill|undefined) => (string|null)} dayKeyOf - local day of a bill (e.g. from utils/dates.js)
 * @returns {{deducted: number, kg: number, packages: number, amount: number, days: number}}
 */
export function labourToPayByDay(bills, settings, dayKeyOf) {
    /** @type {Map<string, Array<?Bill|undefined>>} */
    const byDay = new Map();
    activityBills(bills).forEach(b => {
        const key = dayKeyOf(b);
        if (!key) return;
        if (!byDay.has(key)) byDay.set(key, []);
        /** @type {Array<?Bill|undefined>} */ (byDay.get(key)).push(b);
    });
    let deducted = 0;
    let kg = 0;
    let packages = 0;
    let amount = 0;
    byDay.forEach(list => {
        const day = labourToPay(list, settings);
        deducted += day.deducted;
        kg += day.kg;
        packages += day.packages;
        amount += day.amount;
    });
    return { deducted: round2(deducted), kg: round2(kg), packages, amount: round2(amount), days: byDay.size };
}

/**
 * T-LAB-3: how far to pay is from deducted; within 50 paise they "match".
 * @param {number} difference - to pay − deducted
 * @returns {{amount: number, kind: 'same'|'more'|'less'}}
 */
export function labourGap(difference) {
    const amount = Math.abs(difference);
    return { amount, kind: amount < 0.5 ? 'same' : difference > 0 ? 'more' : 'less' };
}

/**
 * T-LAB-3 for a period (Money › Spending, M7 vs M18): labourGap of to pay −
 * deducted, to paise.
 * @param {number} toPay M18 amount
 * @param {number} deducted M7 amount
 * @returns {{amount: number, kind: 'same'|'more'|'less'}}
 */
export function periodLabourGap(toPay, deducted) {
    return labourGap(round2(toPay - deducted));
}

/**
 * LABOUR-EXP: an expense type that means wages paid to labourers, until OD-09's fixed list: "Labour",
 * "Labor" (the form's suggestion), "Labourers", "Labour charges", "मजदूरी", "लेबर"; any case and spacing.
 */
const LABOUR_TYPE = /^(?:labou?r(?:er)?s?|मज\u093C?दूरी|लेबर)(?![\p{L}\p{M}])/u;

/**
 * LABOUR-EXP: a business expense (EXP-KIND) whose type is a labour wage.
 * @param {?Expense|undefined} e
 * @returns {boolean}
 */
export function isLabourExpense(e) {
    if (!e || isPersonalExpense(e)) return false;
    return LABOUR_TYPE.test(String(e.type ?? '').normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase());
}

/**
 * T-LAB-4 / M20: paid to labourers = Σ amount of the LABOUR-EXP expenses among these (voided ones never count).
 * Callers pass the day's (T4) or period's (M4) expenses, and that figure's reading of `amount`.
 * @param {?Array<Expense>|undefined} expenses
 * @param {(e: Expense) => number} [amountOf] T4's by default
 * @returns {{amount: number, count: number}}
 */
export function labourPaid(expenses, amountOf = e => Number(e?.amount) || 0) {
    let amount = 0;
    let count = 0;
    activeExpenses(expenses).forEach(e => {
        if (!isLabourExpense(e)) return;
        amount += amountOf(e);
        count += 1;
    });
    return { amount: round2(amount), count };
}

/**
 * T-LAB-5 / M21: paid − deducted, to paise; within 50 paise they match.
 * @param {number} paid T-LAB-4 / M20
 * @param {number} deducted T-LAB-1 / M7
 * @returns {{difference: number, amount: number, kind: 'same'|'more'|'less'}}
 */
export function labourPaidGap(paid, deducted) {
    const difference = round2(paid - deducted);
    return { difference, ...labourGap(difference) };
}

/**
 * Both labour figures for the Today card, the day report and Money › Spending.
 * @param {Array<?Bill|undefined>} bills - purchase bills of the period (opening records are left out here)
 * @param {Rec} [settings]
 * @returns {{deducted: {amount: number, bills: number}, toPay: ReturnType<typeof labourToPay>,
 *   difference: number, rows: Array<{bill: ?Bill|undefined, kg: number, packets: number, labour: number}>, kg: number}}
 *   difference = to pay − deducted; kg = Σ kg of every bill (the breakdown's Total row)
 */
export function labourSummary(bills, settings = {}) {
    const list = activityBills(bills);
    const deducted = labourDeducted(list);
    const toPay = labourToPay(list, settings);
    const rows = list.map(bill => ({ bill, kg: billKg(bill), packets: billPackets(bill), labour: billLabour(bill) }));
    const kg = round2(rows.reduce((sum, r) => sum + r.kg, 0));
    return { deducted, toPay, difference: round2(toPay.amount - deducted.amount), rows, kg };
}
