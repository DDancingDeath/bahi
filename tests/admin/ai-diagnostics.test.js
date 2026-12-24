/**
 * tools/admin ai-diagnostics (read-only, the Prod admin workflow): the per-day tables are IST calendar days, the
 * roles named for a refused step are the ones that grant it, and only AI error reports are counted.
 */
import {
    dayLine, errorHours, freeTierLimits, istMidnightAfter, missingRoles, quotaTable, requestTable, roleFor, scoreDays, telemetrySummary
} from '../../tools/admin/ai-diag-lib.js';

const pt = (end, n) => ({ interval: { endTime: end }, value: { int64Value: String(n) } });
const series = (method, code, credential, points) => ({
    resource: { labels: { service: 'firebasevertexai.googleapis.com', method: `google.firebase.vertexai.v1beta.GenerativeService.${method}`, credential_id: credential } },
    metric: { labels: { response_code: String(code) } },
    points
});

describe('tools/admin ai-diagnostics', () => {
    test('days and hours end at IST midnight; a bucket ending at midnight belongs to the day before', () => {
        // 24 Dec 2026 15:00 IST → the next midnight is 24 Dec 18:30 UTC
        expect(new Date(istMidnightAfter(Date.parse('2026-12-24T09:30:00Z'))).toISOString()).toBe('2026-12-24T18:30:00.000Z');
        const rows = requestTable([series('GenerateContent', 200, 'apikey:x', [pt('2026-12-24T18:30:00Z', 2), pt('2026-12-23T18:30:00Z', 1), pt('2026-12-22T18:30:00Z', 0)])]);
        expect(rows).toEqual([{ call: 'firebasevertexai › GenerateContent [API key]', code: '200', total: 3, byDay: { '2026-12-24': 2, '2026-12-23': 1 } }]);
    });

    test('failed calls by hour: codes from 400 only, without the key scanners\' ListModels', () => {
        const hours = errorHours([
            series('GenerateContent', 403, '', [pt('2026-12-22T21:30:00Z', 1)]),
            series('GenerateContent', 200, '', [pt('2026-12-22T21:30:00Z', 5)]),
            series('ListModels', 403, 'apikey:x', [pt('2026-12-22T21:30:00Z', 2)])
        ]);
        expect(hours).toEqual([{ hour: '2026-12-23 02:00', call: 'firebasevertexai › GenerateContent [via AI Logic]', code: '403', n: 1 }]);
    });

    test('a refused step names the role that grants it', () => {
        const missing = missingRoles(['datastore.entities.list', 'firebaseappcheck.services.get', 'firebaseappcheck.recaptchaEnterpriseConfig.get']);
        expect([...new Set(missing.map(m => m.role))]).toEqual([
            'roles/logging.viewer', 'roles/monitoring.viewer', 'roles/serviceusage.serviceUsageViewer', 'roles/recaptchaenterprise.viewer'
        ]);
        expect(roleFor('serviceusage.quotas.get')).toBe('Service Usage Viewer (roles/serviceusage.serviceUsageViewer)');
    });

    test('free-tier limits: the model\'s own per-minute and per-day buckets, the override first', () => {
        const metric = {
            metric: 'generativelanguage.googleapis.com/generate_content_free_tier_requests',
            consumerQuotaLimits: [
                { unit: '1/min/{project}/{model}', quotaBuckets: [{ defaultLimit: '15', dimensions: { model: 'm-lite' } }, { defaultLimit: '3', dimensions: { model: 'other' } }] },
                { unit: '1/d/{project}/{model}', quotaBuckets: [{ defaultLimit: '500', effectiveLimit: '20', dimensions: { model: 'm-lite' } }] }
            ]
        };
        expect(freeTierLimits([metric, { metric: 'x/generate_requests_per_model', consumerQuotaLimits: [] }], ['m-lite', 'm-tts']))
            .toEqual([{ model: 'm-lite', perMinute: 15, perDay: 20 }, { model: 'm-tts', perMinute: null, perDay: null }]);
    });

    test('reCAPTCHA scores: checks under the App Check minimum are counted per day', () => {
        const m = { startTime: '2026-12-21T07:00:00Z', scoreMetrics: [
            { overallMetrics: { scoreBuckets: { 10: '2', 30: '1', 70: '5', 90: '74' } } },
            { overallMetrics: { scoreBuckets: {} } },
            { overallMetrics: { scoreBuckets: { 0: '1', 90: '3' } } }
        ] };
        expect(scoreDays(m, 0.3)).toEqual([
            { day: '2026-12-21', total: 82, low: 2, buckets: { '0.1': 2, '0.3': 1, '0.7': 5, '0.9': 74 } },
            { day: '2026-12-23', total: 4, low: 1, buckets: { '0.0': 1, '0.9': 3 } }
        ]);
    });

    test('error reports: AI ones only, by day, feature, reason and status; older ones left out', () => {
        const since = Date.parse('2026-12-18T00:00:00Z');
        const docs = [
            { message: 'Ask: no answer (quota, 429)', count: 3, lastSeen: Date.parse('2026-12-21T06:00:00Z'), context: '{"reason":"quota","status":429}' },
            { message: 'Photo of weights: not read (app-check)', count: 1, lastSeen: Date.parse('2026-12-22T06:00:00Z'), context: '{"kind":"app-check","status":0}' },
            { message: 'Ask: no answer (busy, 503)', count: 1, lastSeen: Date.parse('2026-12-10T06:00:00Z'), context: '{}' },
            { message: 'TypeError: x is undefined', count: 9, lastSeen: Date.parse('2026-12-22T06:00:00Z') },
            { message: 'App Check not started: reCAPTCHA not ready', count: 2, lastSeen: Date.parse('2026-12-22T06:00:00Z') }
        ];
        expect(telemetrySummary(docs, since)).toEqual({
            rows: [
                { day: '2026-12-21', feature: 'ask', reason: 'quota', status: '429', n: 3 },
                { day: '2026-12-22', feature: 'photo', reason: 'app-check', status: '-', n: 1 }
            ],
            other: 2
        });
    });

    test('quota rows: service › quota › limit, per IST day; the text line lists the days', () => {
        const rows = quotaTable([{
            resource: { labels: { service: 'generativelanguage.googleapis.com' } },
            metric: { labels: { quota_metric: 'generativelanguage.googleapis.com/generate_content_free_tier_requests', limit_name: 'PerDay' } },
            points: [pt('2026-12-22T18:30:00Z', 1), pt('2026-12-21T18:30:00Z', 4)]
        }]);
        expect(rows).toEqual([{ quota: 'generativelanguage › generate_content_free_tier_requests › PerDay', total: 5, byDay: { '2026-12-22': 1, '2026-12-21': 4 } }]);
        expect(dayLine(rows[0].quota, rows[0].total, rows[0].byDay)).toBe('generativelanguage › generate_content_free_tier_requests › PerDay: 5 (12-21=4 12-22=1)');
    });
});