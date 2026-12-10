/**
 * Ask evals (ASK-9, D-033, D-067): a scripted-model eval suite that runs in CI with no live model.
 * A "router" stands in for Gemini: for each golden question it calls the typed tools a good model
 * should and writes its answer only with the references those tools returned (never a figure of its
 * own). Each case asserts the tool choice (trajectory), the app's card when the tool has one, and that
 * the checked answer shows the pages' own figure (outcome). The guardrail cases live in
 * www/js/__tests__/ask-ai.test.js. Weekly live-model runs with pass^k are a later step (docs/ai.md "Evals").
 */
import fs from 'fs';
import path from 'path';
import { groundAskReply, parseAskReply, runAskLoop } from '../../www/js/utils/ask-ai.js';
import { moneySummary, periodRange } from '../../www/js/utils/business-metrics.js';
import { formatRupees } from '../../www/js/utils/money.js';

const HELP_INDEX = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../www/js/data/help-index.json'), 'utf8'));

const FIX = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../fixtures/calculations/shop-month.json'), 'utf8'));
const NOW = new Date(FIX.now);
const data = {
    purchases: FIX.purchases, wholesaleSales: FIX.wholesaleSales, retailSales: FIX.retailSales, stockAdjustments: FIX.stockAdjustments || [],
    expenses: FIX.expenses, withdrawals: [], items: FIX.items, stock: { 'i-rice': { quantity: 120, rate: 30 }, 'i-wheat': { quantity: 40, rate: 20 } },
    sessions: [], duesComplete: true, base: null
};
const OWNER = { role: 'owner', wholesale: true, reports: true, limitFrom: 0, pages: { day: true, due: true, stock: true } };
const ctx = { now: NOW, lang: 'en', help: HELP_INDEX, cash: {}, voided: {}, fullHistory: true, loadedFrom: 0, stockReady: true, settings: {}, thresholds: {}, access: OWNER, data };

/** The router: tool calls for the question, then an answer written with the last results' references. */
function router(plan, write) {
    let step = 0;
    const results = [];
    return async (contents) => {
        const last = contents[contents.length - 1];
        if (last.parts?.some(p => p.functionResponse)) results.push(...last.parts.map(p => p.functionResponse.response));
        if (step < plan.length) return { calls: plan[step++].map(([name, args]) => ({ name, args })) };
        return { calls: [], text: JSON.stringify(write(results)) };
    };
}

/** How the app writes counts (modules/ask.js units()). */
const UNITS = { bills: n => `${n} bills`, parties: n => `${n} parties`, days: n => `${n} days`, items: n => `${n} items`, entries: n => `${n} entries` };
const month = periodRange('this-month', NOW);
const M = moneySummary(data, { from: month.from, to: NOW.getTime() + 1 });

const GOLDEN = [
    {
        q: 'How is my business doing this month?',
        plan: [[['periodSummary', { period: 'this-month' }]]],
        write: ([m]) => ({ bullets: [`Sales this month were ${m.sales}.`, `Profit was ${m.profit}.`], links: ['money'], spoken: `Sales this month were ${m.sales}.` }),
        tools: ['periodSummary'], expect: [`Sales this month were ${formatRupees(M.M1.total)}.`], spoken: `Sales this month were ${formatRupees(M.M1.total)}.`
    },
    {
        q: 'Which items sold the most this month?',
        plan: [[['topItems', { period: 'this-month', by: 'sales', n: 3 }]]],
        write: ([t]) => ({ bullets: t.items.map(i => `${i.item} sold ${i.sales}.`), links: ['insights'] }),
        tools: ['topItems'], expect: ['Rice sold ₹']
    },
    {
        q: 'Sharma Stores ka kitna baaki hai?',
        plan: [[['partyDue', { party: 'Sharma Stores' }]]],
        write: ([p]) => ({ bullets: [`Sharma Stores owes ${p.theyOwe}.`], links: ['dues'] }),
        tools: ['partyDue'], card: { intent: 'party_due', subject: 'Sharma Stores' }, expect: ['Sharma Stores owes ₹']
    },
    {
        q: 'rice stock',
        plan: [[['itemStock', { item: 'rice' }]]],
        write: ([p]) => ({ bullets: [`Rice has ${p.kg} in stock.`], links: ['stock'] }),
        tools: ['itemStock'], card: { intent: 'item_stock', subject: 'rice' }, expect: ['Rice has 120 kg in stock.']
    },
    {
        q: 'rice kitna kharida is mahine',
        plan: [[['itemReport', { billType: 'purchase', item: 'rice', period: 'this-month' }]]],
        write: () => ({ bullets: ['Here is the report.'], links: [] }),
        tools: ['itemReport'], card: { intent: 'item_report', billType: 'purchase', subject: 'rice', range: 'this-month', groupBy: 'item' }, expect: ['Here is the report.']
    },
    {
        q: "Today's sales",
        plan: [[['todayTotal', { what: 'sales' }]]],
        write: ([s]) => ({ bullets: [`Sales today are ${s.amount} from ${s.bills} bills.`], links: ['today'] }),
        tools: ['todayTotal'], card: { intent: 'sales_today' }, expect: ['Sales today are ₹', ' bills.']
    },
    {
        q: 'How do I record a due payment?',
        plan: [[['helpSearch', { query: 'record due payment', lang: 'en' }]]],
        write: ([h]) => ({ bullets: [`See ${h.sections[0].title}.`], links: ['dues'] }),
        tools: ['helpSearch'], expect: ['See ']
    },
    {
        q: 'इस महीने की बिक्री कितनी है?',
        plan: [[['periodSummary', { period: 'this-month' }]]],
        write: ([m]) => ({ bullets: [`इस महीने की बिक्री ${m.sales} है।`], links: ['money'] }),
        tools: ['periodSummary'], expect: [formatRupees(M.M1.total)]
    },
    {
        q: 'Compare this month with last month',
        plan: [[['compare', { periodA: 'this-month', periodB: 'last-month' }]]],
        write: ([c]) => ({ bullets: c.rows.slice(0, 1).map(r => `Sales are ${r.a} now.`), links: ['money'] }),
        tools: ['compare'], expect: ['Sales are ₹']
    }
];

describe('Ask golden set (scripted router, no live model)', () => {
    test.each(GOLDEN.map(g => [g.q, g]))('%s', async (_, g) => {
        const run = await runAskLoop({ send: router(g.plan, g.write), ctx, question: g.q });
        expect(run.ok).toBe(true);
        expect(run.trace.map(t => t.name)).toEqual(g.tools);
        expect(run.trace.every(t => t.ok)).toBe(true);
        expect(run.cards).toEqual(g.card ? [g.card] : []);
        const out = groundAskReply(parseAskReply(run.text), run.ev, { question: g.q, card: !!g.card, units: UNITS });
        expect(out).not.toBeNull();
        expect(out.dropped).toBe(0);
        g.expect.forEach(s => expect(out.bullets.join(' ')).toContain(s));
        if (g.spoken) expect(out.spoken).toBe(g.spoken);
    });

    test('a model that writes its own figure is caught: that sentence goes, the referenced one stays', async () => {
        const send = router([[['periodSummary', { period: 'this-month' }]]], ([m]) => ({
            bullets: [`Sales were ${m.sales}.`, 'Next month you will earn ₹1,23,45,678.', 'Profit is about 2 lakh.']
        }));
        const run = await runAskLoop({ send, ctx, question: 'forecast' });
        const out = groundAskReply(parseAskReply(run.text), run.ev, { question: 'forecast' });
        expect(out.bullets).toEqual([`Sales were ${formatRupees(M.M1.total)}.`]);
        expect(out.dropped).toBe(2);
    });
});
