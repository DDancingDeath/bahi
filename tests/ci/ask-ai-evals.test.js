/**
 * Ask AI evals (ASK-9, D-033): a scripted-model eval suite that runs in CI with no live model.
 * A "router" stands in for Gemini: for each golden question it calls the tools a good model should
 * and writes its answer only from the figures those tools returned. Each case asserts the tool
 * choice (trajectory), that the tools' figures are the pages' own, and that the checked answer keeps
 * the right figure (outcome). The guardrail cases live in www/js/__tests__/ask-ai.test.js.
 * Weekly live-model runs with pass^k are a later step (docs/ai.md "Evals").
 */
import fs from 'fs';
import path from 'path';
import { groundAskReply, parseAskReply, runAskLoop } from '../../www/js/utils/ask-ai.js';
import { moneySummary, periodRange } from '../../www/js/utils/business-metrics.js';

const HELP_INDEX = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../www/js/data/help-index.json'), 'utf8'));

const FIX = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../fixtures/calculations/shop-month.json'), 'utf8'));
const NOW = new Date(FIX.now);
const data = {
    purchases: FIX.purchases, wholesaleSales: FIX.wholesaleSales, retailSales: FIX.retailSales, stockAdjustments: FIX.stockAdjustments || [],
    expenses: FIX.expenses, withdrawals: [], items: FIX.items, stock: { 'i-rice': { quantity: 120, rate: 30 }, 'i-wheat': { quantity: 40, rate: 20 } },
    sessions: [], duesComplete: true, base: null
};
const ctx = { now: NOW, lang: 'en', help: HELP_INDEX, sessions: [], voided: {}, fullHistory: true, loadedFrom: 0, stockReady: true, settings: {}, thresholds: {}, data };
const inr = (n) => Number(n).toLocaleString('en-IN');

/** The router: tool calls for the question, then an answer built from the last results. */
function router(plan, write) {
    let step = 0;
    const results = [];
    return async (contents) => {
        const last = contents[contents.length - 1];
        if (last.role === 'function') results.push(...last.parts.map(p => p.functionResponse.response));
        if (step < plan.length) return { calls: plan[step++].map(([name, args]) => ({ name, args })) };
        return { calls: [], text: JSON.stringify(write(results)) };
    };
}

const month = periodRange('this-month', NOW);
const M = moneySummary(data, { from: month.from, to: NOW.getTime() + 1 });

const GOLDEN = [
    {
        q: 'How is my business doing this month?',
        plan: [[['periodSummary', { period: 'this-month' }]]],
        write: ([m]) => ({ bullets: [`Sales this month: ₹${inr(m.sales)}.`, `Profit: ₹${inr(m.profit)}.`], links: ['money'] }),
        tools: ['periodSummary'], expect: [`₹${inr(M.M1.total)}`]
    },
    {
        q: 'Which items sold the most this month?',
        plan: [[['topItems', { period: 'this-month', by: 'sales', n: 3 }]]],
        write: ([t]) => ({ bullets: t.items.map(i => `${i.item}: ₹${inr(i.sales)}.`), links: ['insights'] }),
        tools: ['topItems'], expect: ['Rice']
    },
    {
        q: 'Sharma Stores ka kitna baaki hai?',
        plan: [[['askParser', { question: 'Sharma Stores ka kitna baaki hai?' }]]],
        write: ([p]) => ({ bullets: [`Sharma Stores owes ₹${inr(p.answer.receive.total)}.`], links: ['dues'] }),
        tools: ['askParser'], expect: ['Sharma Stores owes ₹']
    },
    {
        q: 'rice stock',
        plan: [[['askParser', { question: 'rice stock' }]]],
        write: ([p]) => ({ bullets: [`Rice: ${p.answer.quantity} kg in stock.`], links: ['stock'] }),
        tools: ['askParser'], expect: ['120 kg']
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
        write: ([m]) => ({ bullets: [`इस महीने की बिक्री ₹${inr(m.sales)} है।`], links: ['money'] }),
        tools: ['periodSummary'], expect: [`₹${inr(M.M1.total)}`]
    },
    {
        q: 'Compare this month with last month',
        plan: [[['compare', { periodA: 'this-month', periodB: 'last-month' }]]],
        write: ([c]) => ({ bullets: c.rows.filter(r => r.a !== null).slice(0, 2).map(r => `${r.figure}: ₹${inr(r.a)} now.`), links: ['money'] }),
        tools: ['compare'], expect: ['sales: ₹']
    }
];

describe('Ask AI golden set (scripted router, no live model)', () => {
    test.each(GOLDEN.map(g => [g.q, g]))('%s', async (_, g) => {
        const run = await runAskLoop({ send: router(g.plan, g.write), ctx, question: g.q });
        expect(run.ok).toBe(true);
        expect(run.trace.map(t => t.name)).toEqual(g.tools);
        expect(run.trace.every(t => t.ok)).toBe(true);
        const out = groundAskReply(parseAskReply(run.text), run.ledger, { question: g.q });
        expect(out).not.toBeNull();
        expect(out.dropped).toBe(0);
        g.expect.forEach(s => expect(out.bullets.join(' ')).toContain(s));
    });

    test('a model that rounds or invents is caught: the invented sentence goes, the rest stays', async () => {
        const send = router([[['periodSummary', { period: 'this-month' }]]], ([m]) => ({
            bullets: [`Sales: ₹${inr(m.sales)}.`, 'Next month you will earn ₹1,23,45,678.']
        }));
        const run = await runAskLoop({ send, ctx, question: 'forecast' });
        const out = groundAskReply(parseAskReply(run.text), run.ledger, { question: 'forecast' });
        expect(out.bullets).toEqual([`Sales: ₹${inr(M.M1.total)}.`]);
        expect(out.dropped).toBe(1);
    });
});
