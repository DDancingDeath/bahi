/**
 * Multi-year data-load benchmark (#59), on the phone project with a 4× slower CPU
 * (like startup-perf.spec.js). With the 3-year shop of global-setup.js:
 *   - firstSignInMs: the first sign-in (cold: nothing cached, the legacy scan and the stock
 *     checkpoint are built), navigation start → app shown; firstSignInReads: its reads until the
 *     checkpoint is stored (the reopens wait for it: one cut short by a reload is read again on
 *     every start, #159);
 *   - then BENCH_RUNS (3) reopens; medians of appShownMs (navigation start → first screen),
 *     todayOpenMs (opening Today until its figures are drawn) and firstTodayMs (the two added),
 *     and the reads the app's read meter counted until it was still (startupReads; startupTop:
 *     the meter's top sources in that run);
 *   - historyLoadMs / historyReads: the whole history window (ensureHistoryFrom(null), what
 *     "All time" and the stock rebuild ask for) after the last reopen.
 * Writes test-results/bench-result.json for tools/bench/record.js. No budget is checked here.
 */
const fs = require('fs');
const path = require('path');
const { test, expect, login, showTab } = require('../e2e/support/app');
const { settledReads } = require('../e2e/support/read-budget');

const RUNS = Number(process.env.BENCH_RUNS || 3);
const OUT = path.join(__dirname, '..', '..', 'test-results', 'bench-result.json');
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null; };
const appShown = (page) => page.evaluate(() => {
    const m = performance.getEntriesByName('aadhat:app-shown')[0];
    return m ? Math.round(m.startTime) : null;
});

async function openToday(page) {
    const t0 = Date.now();
    await showTab(page, 'day');
    await page.waitForFunction(() => {
        const el = document.getElementById('dayTodayContent');
        if (!el || el.offsetParent === null) return false;
        const text = el.innerText || '';
        return text.length > 40 && !/Loading|लोड हो रह/.test(text);
    }, null, { timeout: 120000 });
    return Date.now() - t0;
}

test('3-year shop: first Today and the whole history window', async ({ page, problems }) => {
    test.setTimeout(900000);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });

    await login(page, 'owner');
    const firstSignInMs = await appShown(page);
    await expect.poll(() => page.evaluate(() => !!window.FirebaseService.getStockCheckpointInfo()),
        { message: 'the first sign-in stores the stock checkpoint', timeout: 300000, intervals: [1000] }).toBe(true);
    const firstSignInReads = await settledReads(page, { quiet: 3000, timeout: 120000 });

    const runs = [];
    for (let i = 0; i < RUNS; i++) {
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => performance.getEntriesByName('aadhat:app-shown').length > 0, null, { timeout: 300000 });
        const shown = await appShown(page);
        const todayOpen = await openToday(page);
        const reads = await settledReads(page, { quiet: 2000, timeout: 60000 });
        const top = await page.evaluate(() => window.FirebaseService.getReadStats().top);
        runs.push({ appShownMs: shown, todayOpenMs: todayOpen, firstTodayMs: shown + todayOpen, startupReads: reads, startupTop: top });
    }

    const idbDump = () => page.evaluate(async () => {
        const dbs = await indexedDB.databases();
        const name = dbs.map(d => d.name).find(n => n.startsWith('firestore/') && n.endsWith('/main'));
        const db = await new Promise((res, rej) => { const r = indexedDB.open(name); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
        const all = (store) => new Promise((res, rej) => { const r = db.transaction(store).objectStore(store).getAll(); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
        const targets = await all('targets');
        const docs = await all('remoteDocumentsV14');
        db.close();
        const us = t => (t ? t.seconds * 1e6 + Math.floor(t.nanoseconds / 1e3) : 0);
        const byColl = {};
        docs.forEach(d => { (byColl[d.collectionGroup] = byColl[d.collectionGroup] || []).push(d.readTime[0] * 1e6 + Math.floor(d.readTime[1] / 1e3)); });
        return {
            docCounts: Object.fromEntries(Object.entries(byColl).map(([k, v]) => [k, v.length])),
            targets: targets.map(t => {
                const cg = t.canonicalId.split('|')[0].split('/').slice(-1)[0];
                const lf = us(t.lastLimboFreeSnapshotVersion);
                return { id: t.targetId, c: t.canonicalId.slice(0, 110), snap: us(t.readTime), lf, newer: lf ? (byColl[cg] || []).filter(x => x > lf).length : -1 };
            })
        };
    });
    const extra = { afterRuns: await idbDump() };
    const timeline = async () => page.evaluate(() => ({
        marks: performance.getEntriesByType('mark').filter(m => m.name.startsWith('aadhat:')).map(m => [m.name, Math.round(m.startTime)]),
        listen: window.__probeListen || []
    }));
    extra.before = await timeline();
    await page.evaluate(() => window.FirebaseService.cleanup());
    await page.waitForTimeout(3000);
    extra.afterCleanup = await idbDump();
    for (let k = 0; k < 2; k++) {
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => performance.getEntriesByName('aadhat:app-shown').length > 0, null, { timeout: 300000 });
        extra['healed' + k] = { shown: await appShown(page), today: await openToday(page) };
        await page.waitForTimeout(6000);
        extra['healedTimeline' + k] = await timeline();
    }
    extra.afterHealed = await idbDump();
    fs.mkdirSync(path.dirname(OUT), { recursive: true });
    fs.writeFileSync(path.join(path.dirname(OUT), 'bench-probe.json'), JSON.stringify(extra, null, 1));

    const history = await page.evaluate(async () => {
        const s = window.FirebaseService;
        const r0 = s.getReadStats().reads;
        const t0 = performance.now();
        await s.ensureHistoryFrom(null);
        const a = window.AppState;
        return {
            historyLoadMs: Math.round(performance.now() - t0),
            historyReads: s.getReadStats().reads - r0,
            bills: (a.purchaseHistory || []).length + (a.retailSalesHistory || []).length + (a.salesHistory || []).length
        };
    });

    const pick = (k) => median(runs.map(r => r[k]));
    const startupReads = pick('startupReads');
    const result = {
        at: new Date().toISOString(),
        dataset: JSON.parse(process.env.BENCH_DATASET || '{}'),
        cpu: 4,
        runs: RUNS,
        firstSignInMs,
        firstSignInReads,
        appShownMs: pick('appShownMs'),
        todayOpenMs: pick('todayOpenMs'),
        firstTodayMs: pick('firstTodayMs'),
        startupReads,
        startupTop: runs.find(r => r.startupReads === startupReads)?.startupTop || [],
        ...history,
        samples: runs
    };
    fs.mkdirSync(path.dirname(OUT), { recursive: true });
    fs.writeFileSync(OUT, `${JSON.stringify(result, null, 2)}\n`);
    console.log(`[bench] ${JSON.stringify({ ...result, samples: undefined })}`);

    const c = result.dataset.counts || {};
    expect(history.bills, 'every seeded bill is loaded').toBeGreaterThanOrEqual((c.purchases || 0) + (c.retailSales || 0) + (c.wholesaleSales || 0));
    expect(problems.pageErrors).toEqual([]);
});
