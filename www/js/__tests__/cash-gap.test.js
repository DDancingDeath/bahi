/**
 * Ask's cash-gap question (#558 PR 1, ASK-8): the words that ask it, who may ask, explainGap's
 * edge cases, and the answer's links (History's bill, the expense, Cash). The figures are checked
 * on the 24 Nov case in tests/oracle/cash-gap.test.js.
 */
import { parseQuestion, answerQuestion, cashGapDate } from '../utils/ask.js';
import { explainGap, investigateCashGap, rankCauses } from '../utils/cash-gap.js';
import { AskManager } from '../modules/ask.js';
import { CashManagementManager } from '../modules/cash-management.js';
import { FirebaseService } from '../firebase/firestore-service.js';
import { AppState } from '../utils/state.js';
import { setLang } from '../i18n/index.js';
import { buildCase } from '../../../tests/fixtures/cash-gap/nov24-case.js';

jest.mock('../utils/lazy-scripts.js', () => ({ ensureXLSX: jest.fn(async () => {}), ensureXLSXWriter: jest.fn(async () => {}) }));

const NIGHT = new Date(2026, 10, 24, 20, 0);
const src = () => {
    const c = buildCase();
    return {
        bills: { purchases: c.bills.purchase, retailSales: c.bills.retail, wholesaleSales: [] },
        expenses: c.expenses, sessions: [c.session], voided: c.voided
    };
};

describe('parseQuestion: cash gap', () => {
    test.each([
        ['aaj cash kam kyon hai', 0],
        ['aaj cash kam kyun', 0],
        ["why is today's cash short?", 0],
        ['cash short', 0],
        ['galla kyu nahi mila', 0],
        ['आज नकद कम क्यों है', 0],
        ['कल का कैश क्यों नहीं मिला?', 1],
        ['kal ka cash kyon nahi mila', 1],
        ['yesterday cash difference', 1],
        ['parso cash kam kyon', 2],
        ['24 Nov ko ₹4,061 kam kyun aaya?', null],
        ['24/11 cash kam kyon', null],
        ['aaj 4061 kam kyun aaya', 0],
        ['cash 4061 kam kyon', 0],
        ['pichle hafte cash kam kyon', null]
    ])('%s → cash_gap, %s days ago', (text, daysAgo) => {
        expect(parseQuestion(text)).toEqual({ intent: 'cash_gap', daysAgo });
    });

    test.each([
        ['aaj ki bikri', 'sales_today'],
        ['cash baaki', 'unknown'],
        ['kul baaki', 'total_due'],
        ['chawal ka stock', 'item_stock'],
        ['sabse zyada kya bika', 'item_report'],
        ['gehun ka stock kam kyon hai', 'item_stock'],
        ['why is wheat stock less', 'item_stock'],
        ['Ramesh ka baaki zyada kyon hai', 'party_due'],
        ['aaj bikri kam kyon hui', 'item_report'],
        ['why are sales less today', 'item_report']
    ])('%s is not a cash-gap question', (text, intent) => {
        expect(parseQuestion(text).intent).toBe(intent);
    });

    test('cashGapDate counts back calendar days', () => {
        expect(cashGapDate({ daysAgo: 0 }, NIGHT)).toBe('2026-11-24');
        expect(cashGapDate({ daysAgo: 1 }, new Date(2026, 11, 1, 9))).toBe('2026-11-30');
        expect(cashGapDate({ daysAgo: null }, NIGHT)).toBeNull();
    });
});

describe('answerQuestion: cash gap', () => {
    test('owner only: a manager or member gets no figures', () => {
        ['manager', 'staff'].forEach(role => {
            const a = answerQuestion(parseQuestion('aaj cash kam kyon'), src(), { role, today: NIGHT });
            expect(a).toEqual({ intent: 'cash_gap', spec: 'ASK-8', page: null, notAllowed: true });
        });
    });

    test('another day gets no figures, only where to look', () => {
        const a = answerQuestion(parseQuestion('24 Nov ko cash kam kyun'), src(), { role: 'owner', today: NIGHT });
        expect(a).toEqual({ intent: 'cash_gap', spec: 'ASK-8', page: 'cash', otherDay: true });
    });

    test('a day with no session on the phone', () => {
        const a = answerQuestion(parseQuestion('aaj cash kam kyon'), { ...src(), sessions: [] }, { role: 'owner', today: NIGHT });
        expect(a.status).toBe('no-session');
    });
});

describe('explainGap / rankCauses', () => {
    test('no combination helps → null; an empty list → null', () => {
        expect(explainGap(-500, [{ id: 'a', effect: 900 }])).toBeNull();
        expect(explainGap(-500, [])).toBeNull();
    });

    test('ties go to fewer causes, then to the better-ranked one', () => {
        expect(explainGap(-100, [{ id: 'a', effect: -100 }, { id: 'b', effect: -60 }, { id: 'c', effect: -40 }]).ids).toEqual(['a']);
        expect(explainGap(-100, [{ id: 'x', effect: -100 }, { id: 'y', effect: -100 }]).ids).toEqual(['x']);
    });

    test('a cause that makes the difference worse ranks after one that helps, whatever its size', () => {
        const ranked = rankCauses([
            { id: 'worse', effect: 5000, after: -9000, amount: 5000, at: 1 },
            { id: 'helps', effect: -300, after: -3700, amount: 300, at: 2 }
        ], -4000);
        expect(ranked.map(c => c.id)).toEqual(['helps', 'worse']);
    });
});

describe('Ask page: the cash-gap answer', () => {
    afterEach(() => { setLang('en'); });

    test('each cause links to its bill in History, the expense to Expenses, the day to Cash', () => {
        const a = answerQuestion(parseQuestion('aaj cash kam kyon'), src(), { role: 'owner', today: NIGHT });
        const html = AskManager.answerHtml(a, 'a1');
        expect(html).toContain(`history.viewBill('id:p085', 'purchase')`);
        expect(html).toContain(`history.viewBill('id:p081', 'purchase')`);
        expect(html).toContain(`history.viewBill('id:p102b', 'purchase')`);
        expect(html).not.toContain(`'id:p076'`);
        expect(html).toContain(`expenses.viewExpenseDetails('e2', 'business')`);
        expect(html).toContain(`history.viewBill('id:p041', 'purchase')`);
        expect(html).toContain('ask.openCash()');
        expect(html).toContain('Was #P20261124-085 paid ₹5,737 in cash?');
        expect(html).toMatch(/difference −₹4,061/);
        expect(html).toMatch(/Best explanation: #P20261124-085\. The difference would become \+₹149/);
    });

    test('bill numbers and names are escaped', () => {
        const s = src();
        s.bills.purchases = s.bills.purchases.map(b => (b.id === 'p085' ? { ...b, id: "p'1<x>", billNumber: '<b>P-85</b>' } : b));
        const html = AskManager.answerHtml(answerQuestion(parseQuestion('aaj cash kam kyon'), s, { role: 'owner', today: NIGHT }), 'a1');
        expect(html).not.toContain('<b>P-85</b>');
        expect(html).toContain('&lt;b&gt;P-85&lt;/b&gt;');
        expect(html).not.toContain("'id:p'1<x>'");
    });

    test('Hindi: one language, no English sentence', async () => {
        await setLang('hi');
        const a = answerQuestion(parseQuestion('आज नकद कम क्यों है'), src(), { role: 'owner', today: NIGHT });
        const html = AskManager.answerHtml(a, 'a1');
        expect(html).toContain('होना चाहिए');
        expect(html).not.toMatch(/Possible causes|Ask the worker/);
    });

    test('the page reads the session held in memory, never the server', async () => {
        const c = buildCase();
        jest.useFakeTimers().setSystemTime(NIGHT);
        try {
            Object.assign(AppState, {
                userRole: 'owner', currentUser: { uid: 'u-owner' },
                purchaseHistory: c.bills.purchase, retailSalesHistory: c.bills.retail, salesHistory: [], expensesHistory: c.expenses, items: [], settings: {}
            });
            CashManagementManager.todaySession = c.session;
            const load = jest.spyOn(FirebaseService, 'loadCashSessionsForDate').mockResolvedValue([]);
            jest.spyOn(FirebaseService, 'voidedBills').mockImplementation(coll => (coll === 'purchases' ? c.voided.purchase : []));
            const a = await AskManager.ask('aaj cash kam kyon');
            expect(load).not.toHaveBeenCalled();
            expect(a.causes[0].billNumber).toBe('P20261124-085');
        } finally {
            jest.useRealTimers();
            CashManagementManager.todaySession = null;
        }
    });

    test('with nothing in memory it reads only the phone\'s offline copy', async () => {
        jest.useFakeTimers().setSystemTime(NIGHT);
        try {
            Object.assign(AppState, { userRole: 'owner', currentUser: { uid: 'u-owner' } });
            CashManagementManager.todaySession = null;
            CashManagementManager.cachedSessions = [];
            const load = jest.spyOn(FirebaseService, 'loadCashSessionsForDate').mockResolvedValue([]);
            jest.spyOn(FirebaseService, 'voidedBills').mockReturnValue([]);
            const a = await AskManager.ask('aaj cash kam kyon');
            expect(load).toHaveBeenCalledWith('2026-11-24', { source: 'cache' });
            expect(a.status).toBe('no-session');
        } finally {
            jest.useRealTimers();
        }
    });
});

describe('SAMPLE (D-049): a demo bill paid while the drawer was open', () => {
    test('its payment\'s session leg is no "changed after the close" cause', () => {
        const c = buildCase();
        const args = { date: '2026-11-24', voided: c.voided, expenses: c.expenses };
        const base = investigateCashGap({ ...args, session: c.session, bills: c.bills });
        const at = new Date(2026, 10, 24, 12).getTime();
        const sample = {
            id: 'sample_r9', sample: true, billNumber: 'R20261124-S09', timestamp: new Date(2026, 10, 24, 11).getTime(), customerName: 'SAMPLE · A',
            items: [], total: 300, payment: { cash: 200, online: 0, due: 100 }, payments: [{ id: 'sp1', at, cash: 100, online: 0 }]
        };
        const session = { ...c.session, duePayments: [...(c.session.duePayments || []), { id: 'sp1', type: 'received', cash: 100, online: 0, at, billId: 'sample_r9' }] };
        const withSample = investigateCashGap({ ...args, session, bills: { ...c.bills, retail: [...c.bills.retail, sample] } });
        expect(base.status).toBe('gap');
        expect(withSample.causes.map(x => x.id)).toEqual(base.causes.map(x => x.id));
    });
});
