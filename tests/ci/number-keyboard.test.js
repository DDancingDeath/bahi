/**
 * @jest-environment node
 */
/**
 * Number fields open the phone's number keypad (docs/design-system.md, "Number fields"). Scans every
 * `<input …>` in www/templates and in the markup strings of www/js, then checks:
 * - each number field (type="number", or inputmode decimal / numeric) has inputmode decimal or numeric,
 *   autocomplete="off" (a PIN may use new-password) and no autocapitalize; numeric adds pattern="[0-9]*";
 * - each phone field (type="tel") has inputmode="tel" and autocomplete="tel";
 * - every field in KNOWN is still found with its inputmode, so dropping one fails here.
 */
const fs = require('fs');
const path = require('path');

const WWW = path.join(__dirname, '..', '..', 'www');

/** id (or a stable attribute for a field built per row) → expected inputmode. */
const KNOWN = {
    // Billing (purchase / retail sale)
    billRate: 'decimal', newWeight: 'decimal', manualLaborCharges: 'decimal',
    onlinePayment: 'decimal', cashPayment: 'decimal', dueAmount: 'decimal',
    saleRate: 'decimal', saleWeight: 'decimal',
    saleOnlinePayment: 'decimal', saleCashPayment: 'decimal', saleDueAmount: 'decimal',
    // Wholesale
    sellRate: 'decimal', sellQuantity: 'decimal', salesExpensesAmount: 'decimal',
    wholesaleOnlinePayment: 'decimal', wholesaleCashPayment: 'decimal', wholesaleDueAmount: 'decimal',
    // Cash
    cashSignInAmount: 'decimal', transactionAmount: 'decimal', cashSignOutAmount: 'decimal', lateCountAmount: 'decimal',
    // Expenses, Money
    businessExpenseAmount: 'decimal', personalExpenseAmount: 'decimal',
    moneyWdAmount: 'decimal', moneyAccBalance: 'numeric',
    // Settings, Roles
    settingHeavyWeight: 'decimal', settingLaborRate: 'decimal', settingLabourPackageKg: 'decimal',
    'settingCheck_${key}': 'decimal', '${fieldId(r, p)}': 'numeric',
    // Stock
    adjustQuantity: 'decimal', adjustRate: 'decimal', lowStockInput: 'decimal', 'count_${Helpers.escapeHtml(i.id)}': 'decimal',
    // Dues
    '${Helpers.escapeHtml(inputIds.cash)}': 'decimal', '${Helpers.escapeHtml(inputIds.online)}': 'decimal',
    'ppPart-${i}': 'decimal', ppAmount: 'decimal', ppCash: 'decimal',
    // Recurring bills, crew pay
    rbDueDay: 'numeric', rbExpected: 'numeric', rbAmount: 'numeric', wpPay: 'numeric', wpAmount: 'numeric',
    // Voice billing
    voiceRate: 'decimal', voiceLabour: 'decimal', 'voicePay-${esc(k)}': 'decimal',
    // App lock PIN
    appLockPin: 'numeric', appLockNewPin: 'numeric', appLockNewPin2: 'numeric', appLockOffPin: 'numeric',
    // Rentals
    rentPayAmount: 'decimal', rentExpAmount: 'decimal', rentTRent: 'decimal', rentTDeposit: 'decimal',
    rentTDay: 'numeric', rentTPct: 'decimal', rentTOpen: 'decimal', rentTRate: 'decimal',
    rentUnitRent: 'decimal', rentUnitArea: 'decimal', rentAgrNotice: 'numeric',
    rentSetDueDay: 'numeric', rentSetIncrease: 'decimal', rentSetMeterRate: 'decimal',
    rentMeterPrev: 'decimal', rentMeterCurr: 'decimal', rentMeterRate: 'decimal',
    rentEditRent: 'decimal', rentEditDay: 'numeric', rentEditPct: 'decimal',
    rentTPhone: 'tel', rentTPhone2: 'tel', rentTenantPhone: 'tel', rentTenantPhone2: 'tel',
    rentEditPhone: 'tel', rentEditPhone2: 'tel'
};
/** Fields built per row without an id: [file, marker in the tag, inputmode]. */
const KNOWN_MARKERS = [
    ['js/modules/items.js', 'class="rate-input purchase"', 'decimal'],
    ['js/modules/items.js', 'class="rate-input sale"', 'decimal'],
    ['js/modules/items.js', 'class="rate-input wholesale"', 'decimal'],
    ['js/modules/voice-billing.js', 'data-voice-field=', 'decimal'],
    ['js/rentals/rent-meter.js', 'data-oninput="rentals.meterPreview()"', 'decimal'],
    ['js/rentals/rent-unit.js', 'id="${id}"', 'decimal']
];

function walk(dir) {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) return e.name === '__tests__' || e.name === 'vendor' ? [] : walk(p);
        return /\.(html|js)$/.test(e.name) ? [p] : [];
    });
}

/** Every `<input …>` tag (template literals' `${…}` may hold `>`). */
function inputsIn(file) {
    const src = fs.readFileSync(file, 'utf8');
    const rel = path.relative(WWW, file).replace(/\\/g, '/');
    const out = [];
    const re = /<input\b(?:[^>$]|\$\{[^}]*\}|\$)*>/g;
    let m;
    while ((m = re.exec(src))) {
        const tag = m[0].replace(/\s+/g, ' ');
        const attr = (name) => {
            const a = new RegExp(`\\s${name}=(?:"([^"]*)"|'([^']*)')`).exec(tag);
            return a ? (a[1] ?? a[2]) : null;
        };
        out.push({ rel, line: src.slice(0, m.index).split('\n').length, tag, attr, has: (name) => new RegExp(`\\s${name}(\\s|=|/?>)`).test(tag) });
    }
    return out;
}

const files = [...walk(path.join(WWW, 'templates')), ...walk(path.join(WWW, 'js'))];
const inputs = files.flatMap(inputsIn);
const where = (i) => `${i.rel}:${i.line} ${i.attr('id') || ''}`;

describe('number keyboard on every number field', () => {
    test('the scan finds the app\'s inputs', () => {
        expect(inputs.length).toBeGreaterThan(150);
    });

    test('number fields have inputmode, autocomplete off, no autocapitalize; whole numbers a [0-9]* pattern', () => {
        const bad = [];
        for (const i of inputs) {
            const type = (i.attr('type') || 'text').toLowerCase();
            const mode = i.attr('inputmode');
            const numberish = type === 'number' || mode === 'decimal' || mode === 'numeric';
            if (!numberish) continue;
            if (mode !== 'decimal' && mode !== 'numeric') bad.push(`${where(i)}: inputmode="${mode}"`);
            if (!['text', 'number', 'password'].includes(type)) bad.push(`${where(i)}: type="${type}"`);
            const ac = i.attr('autocomplete');
            if (!(ac === 'off' || (type === 'password' && ac === 'new-password'))) bad.push(`${where(i)}: autocomplete="${ac}"`);
            if (i.has('autocapitalize')) bad.push(`${where(i)}: autocapitalize`);
            if (mode === 'numeric' && i.attr('pattern') !== '[0-9]*' && i.attr('id') !== 'teamWorkerPin') bad.push(`${where(i)}: no pattern="[0-9]*"`);
        }
        expect(bad).toEqual([]);
    });

    test('phone fields open the phone keypad', () => {
        const bad = inputs.filter(i => i.attr('type') === 'tel')
            .filter(i => i.attr('inputmode') !== 'tel' || i.attr('autocomplete') !== 'tel')
            .map(where);
        expect(bad).toEqual([]);
    });

    test('every known number field is still there with its keypad', () => {
        const missing = [];
        for (const [id, mode] of Object.entries(KNOWN)) {
            const found = inputs.filter(i => i.attr('id') === id && i.attr('type') !== 'checkbox');
            if (!found.length) missing.push(`${id}: not found`);
            for (const i of found) if (i.attr('inputmode') !== mode) missing.push(`${where(i)}: inputmode="${i.attr('inputmode')}", want ${mode}`);
        }
        for (const [rel, marker, mode] of KNOWN_MARKERS) {
            const found = inputs.filter(i => i.rel === rel && i.tag.includes(marker));
            if (!found.length) missing.push(`${rel} ${marker}: not found`);
            for (const i of found) if (i.attr('inputmode') !== mode) missing.push(`${where(i)}: inputmode="${i.attr('inputmode')}", want ${mode}`);
        }
        expect(missing).toEqual([]);
    });

    test('the photo weights box (built with createElement) has the decimal keypad', () => {
        const src = fs.readFileSync(path.join(WWW, 'js/modules/photo-weights.js'), 'utf8');
        expect(src).toMatch(/input\.inputMode = 'decimal';\s*input\.autocomplete = 'off';/);
    });
});
