/**
 * Ask's cash-gap question (#558 PR 1, ASK-8): which days it answers, who may ask, explainGap's
 * edge cases, and the answer's links (History's bill, the expense, Cash). The figures are checked
 * on the 24 Nov case in tests/oracle/cash-gap.test.js.
 */
import { answerQuestion, cashGapDate } from '../utils/ask.js';
import { explainGap, investigateCashGap, rankCauses } from '../utils/cash-gap.js';
import { AskManager } from '../modules/ask.js';
import { cashDays } from '../services/ask-data.js';
import { CashManagementManager } from '../modules/cash-management.js';
import { FirebaseService } from '../firebase/firestore-service.js';
import { setLang } from '../i18n/index.js';
import { buildCase } from '../../../tests/fixtures/cash-gap/nov24-case.js';

jest.mock('../utils/lazy-scripts.js', () => ({ ensureXLSX: jest.fn(async () => {}), ensureXLSXWriter: jest.fn(async () => {}) }));

const NIGHT = new Date(2026, 10, 24, 20, 0);
const TODAY = { intent: 'cash_gap', date: '2026-11-24' };
const src = () => {
    const c = buildCase();
    return {
        bills: { purchases: c.bills.purchase, retailSales: c.bills.retail, wholesaleSales: [] },
        expenses: c.expenses, sessions: [c.session], voided: c.voided
    };
};

describe('cashGapDate', () => {
    test('today, yesterday and the day before (local); any other day or none → null', () => {
        expect(cashGapDate({ date: '2026-11-24' }, NIGHT)).toBe('2026-11-24');
        expect(cashGapDate({ date: '2026-11-23' }, NIGHT)).toBe('2026-11-23');
        expect(cashGapDate({ date: '2026-11-22' }, NIGHT)).toBe('2026-11-22');
        expect(cashGapDate({ date: '2026-11-30' }, new Date(2026, 11, 1, 9))).toBe('2026-11-30');
        expect(cashGapDate({ date: '2026-11-21' }, NIGHT)).toBeNull();
        expect(cashGapDate({ date: '2026-11-25' }, NIGHT)).toBeNull();
        expect(cashGapDate({}, NIGHT)).toBeNull();
    });
});

describe('answerQuestion: cash gap', () => {
    test('owner only: a manager or member gets no figures', () => {
        ['manager', 'staff'].forEach(role => {
            const a = answerQuestion(TODAY, src(), { role, today: NIGHT });
            expect(a).toEqual({ intent: 'cash_gap', spec: 'ASK-8', page: null, notAllowed: true });
        });
    });

    test('a day 3 or more days back gets no figures, only where to look', () => {
        const a = answerQuestion({ intent: 'cash_gap', date: '2026-11-21' }, src(), { role: 'owner', today: NIGHT });
        expect(a).toEqual({ intent: 'cash_gap', spec: 'ASK-8', page: 'cash', otherDay: true });
    });

    test('a day with no session on the phone', () => {
        const a = answerQuestion(TODAY, { ...src(), sessions: [] }, { role: 'owner', today: NIGHT });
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
        const a = answerQuestion(TODAY, src(), { role: 'owner', today: NIGHT });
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
        const html = AskManager.answerHtml(answerQuestion(TODAY, s, { role: 'owner', today: NIGHT }), 'a1');
        expect(html).not.toContain('<b>P-85</b>');
        expect(html).toContain('&lt;b&gt;P-85&lt;/b&gt;');
        expect(html).not.toContain("'id:p'1<x>'");
    });

    test('Hindi: one language, no English sentence', async () => {
        await setLang('hi');
        const a = answerQuestion(TODAY, src(), { role: 'owner', today: NIGHT });
        const html = AskManager.answerHtml(a, 'a1');
        expect(html).toContain('होना चाहिए');
        expect(html).not.toMatch(/Possible causes|Ask the worker/);
    });

    test('the page reads the session held in memory, never the server', async () => {
        const c = buildCase();
        try {
            CashManagementManager.todaySession = c.session;
            const load = jest.spyOn(FirebaseService, 'loadCashSessionsForDate').mockResolvedValue([]);
            const days = await cashDays(NIGHT);
            expect(days['2026-11-24']).toEqual({ state: 'loaded', sessions: [c.session] });
            expect(load).not.toHaveBeenCalledWith('2026-11-24', expect.anything());
            load.mock.calls.forEach(([, opts]) => expect(opts).toEqual({ source: 'cache' }));
            const a = answerQuestion(TODAY, { ...src(), sessions: days['2026-11-24'].sessions }, { role: 'owner', today: NIGHT });
            expect(a.causes[0].billNumber).toBe('P20261124-085');
        } finally {
            CashManagementManager.todaySession = null;
        }
    });

    test('with nothing in memory it reads only the phone\'s offline copy', async () => {
        CashManagementManager.todaySession = null;
        CashManagementManager.cachedSessions = [];
        const load = jest.spyOn(FirebaseService, 'loadCashSessionsForDate').mockResolvedValue([]);
        const days = await cashDays(NIGHT);
        expect(load.mock.calls).toEqual([['2026-11-24', { source: 'cache' }], ['2026-11-23', { source: 'cache' }], ['2026-11-22', { source: 'cache' }]]);
        expect(days['2026-11-24']).toEqual({ state: 'unknown', sessions: [] });
        const a = answerQuestion(TODAY, { ...src(), sessions: days['2026-11-24'].sessions }, { role: 'owner', today: NIGHT });
        expect(a.status).toBe('no-session');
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
