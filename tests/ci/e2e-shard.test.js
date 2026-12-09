/**
 * @jest-environment node
 */
const { collect, split } = require('../../tools/ci/e2e-shard.js');

const report = {
    suites: [
        {
            title: 'a.spec.js', file: 'a.spec.js',
            specs: [{ title: 'slow', file: 'a.spec.js', tests: [
                { projectName: 'phone', results: [{ duration: 100000 }, { duration: 90000 }] },
                { projectName: 'desktop', results: [] }
            ] }],
            suites: [{ title: 'group', specs: [{ title: 'inner', file: 'a.spec.js', tests: [{ projectName: 'phone', results: [{ duration: 2000 }] }] }] }]
        }
    ]
};

describe('e2e shards by run time', () => {
    test('test keys are Playwright test-list lines; the time is the first attempt', () => {
        expect(collect(report)).toEqual([
            { key: '[phone] › a.spec.js › slow', ms: 100000 },
            { key: '[desktop] › a.spec.js › slow', ms: 0 },
            { key: '[phone] › a.spec.js › group › inner', ms: 2000 }
        ]);
    });

    test('a title that a test list cannot hold is refused', () => {
        const bad = { suites: [{ title: 'b.spec.js', file: 'b.spec.js', specs: [{ title: 'x > y', file: 'b.spec.js', tests: [{ projectName: 'phone' }] }] }] };
        expect(() => collect(bad)).toThrow(/test list/);
    });

    test('every test lands in exactly one shard and the slow ones are spread out', () => {
        const timings = { s1: 100, s2: 100, s3: 100, f1: 10, f2: 10, f3: 10, f4: 10 };
        const keys = [...Object.keys(timings), 'new1', 'new2'];
        const shards = split(keys, 3, timings);
        expect(shards.flatMap(s => s.keys).sort()).toEqual([...keys].sort());
        for (const s of shards) expect(s.keys.filter(k => k.startsWith('s'))).toHaveLength(1);
        expect(Math.max(...shards.map(s => s.load)) - Math.min(...shards.map(s => s.load))).toBeLessThanOrEqual(10);
        expect(split([...keys].reverse(), 3, timings)).toEqual(shards);
    });
});
