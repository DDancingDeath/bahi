#!/usr/bin/env node
/**
 * Splits the Playwright E2E suite into shards of about equal run time (e2e.yml).
 * Playwright's own --shard cuts the test list into equal counts, so the 12 slow
 * every-page smokes (~2 min each) piled up in one shard. This assigns each test to
 * the least-loaded shard, slowest first, using the last measured times in
 * tests/e2e/shard-timings.json (a new test counts as the median), and writes the
 * shard's tests as a Playwright --test-list file.
 *   npx playwright test --list --reporter=json > e2e-list.json
 *   node tools/ci/e2e-shard.js split 2 6 e2e-list.json shard.txt
 *   npx playwright test --test-list shard.txt
 * Refresh the times from a merged CI report (artifact "playwright-report"):
 *   node tools/ci/e2e-shard.js timings e2e-results.json > tests/e2e/shard-timings.json
 */
const fs = require('fs');
const path = require('path');

const SEP = ' › ';
const TIMINGS = path.join(__dirname, '../../tests/e2e/shard-timings.json');

/** Every test of a Playwright JSON report or --list output: { key, ms }. */
function collect(report) {
    const out = [];
    const walk = (suite, trail, file) => {
        for (const spec of suite.specs || []) {
            for (const t of spec.tests || []) {
                const titles = [...trail, spec.title];
                for (const title of titles) {
                    if (title !== title.trim() || /[›>\n]/.test(title)) throw new Error(`Title can't go in a test list: "${title}"`);
                }
                // First attempt only: a retry would double a flaky test's cost
                const ms = (t.results && t.results[0] && t.results[0].duration) || 0;
                out.push({ key: [`[${t.projectName}]`, spec.file || file, ...titles].join(SEP), ms });
            }
        }
        for (const s of suite.suites || []) walk(s, [...trail, s.title], file);
    };
    for (const s of report.suites || []) walk(s, [], s.file || s.title);
    return out;
}

/** Test keys per shard (longest-processing-time first, deterministic). */
function split(keys, total, timings) {
    const known = Object.values(timings).sort((a, b) => a - b);
    const fallback = known.length ? known[Math.floor(known.length / 2)] : 1;
    const cost = (k) => (k in timings ? timings[k] : fallback);
    const sorted = [...new Set(keys)].sort((a, b) => cost(b) - cost(a) || (a < b ? -1 : a > b ? 1 : 0));
    const shards = Array.from({ length: total }, () => ({ load: 0, keys: [] }));
    for (const k of sorted) {
        const target = shards.reduce((best, s) => (s.load < best.load ? s : best), shards[0]);
        target.load += cost(k);
        target.keys.push(k);
    }
    return shards;
}

function main(argv) {
    const [cmd, ...args] = argv;
    if (cmd === 'timings') {
        const timings = {};
        for (const t of collect(JSON.parse(fs.readFileSync(args[0], 'utf8')))) timings[t.key] = Math.round(t.ms / 100) / 10;
        const sorted = Object.fromEntries(Object.keys(timings).sort().map((k) => [k, timings[k]]));
        process.stdout.write(JSON.stringify(sorted, null, 1) + '\n');
        return;
    }
    if (cmd === 'split') {
        const [current, total, listFile, outFile] = args;
        const n = Number(current), of = Number(total);
        if (!(Number.isInteger(n) && Number.isInteger(of) && n >= 1 && n <= of)) throw new Error(`Bad shard ${current}/${total}`);
        const timings = fs.existsSync(TIMINGS) ? JSON.parse(fs.readFileSync(TIMINGS, 'utf8')) : {};
        const shards = split(collect(JSON.parse(fs.readFileSync(listFile, 'utf8'))).map((t) => t.key), of, timings);
        const mine = shards[n - 1];
        fs.writeFileSync(outFile, mine.keys.join('\n') + '\n');
        shards.forEach((s, i) => console.log(`shard ${i + 1}/${of}: ${s.keys.length} tests, ~${Math.round(s.load)}s${i === n - 1 ? '  <- this one' : ''}`));
        return;
    }
    throw new Error('Usage: e2e-shard.js split <n> <total> <list.json> <out.txt> | timings <results.json>');
}

if (require.main === module) {
    try {
        main(process.argv.slice(2));
    } catch (e) {
        console.error(e.message);
        process.exit(1);
    }
}

module.exports = { collect, split };
