/**
 * @fileoverview Pure parts of the read-only `ai-diagnostics` task (ai-diagnostics.js, the Prod admin workflow): why a
 * Firebase AI Logic call (photo of weights, Ask) failed, from the project's own records. Days and hours are the
 * shop's (IST). No network here.
 * @module tools/admin/ai-diag-lib
 */

/** The services an AI Logic call goes through (the app → AI Logic → Gemini; App Check → reCAPTCHA). */
export const AI_SERVICES = Object.freeze([
    'firebasevertexai.googleapis.com',
    'generativelanguage.googleapis.com',
    'firebaseml.googleapis.com',
    'firebaseappcheck.googleapis.com',
    'recaptchaenterprise.googleapis.com'
]);

/** What each step needs, and the predefined role that grants it (roles checked in IAM, Dec 2026). */
export const NEEDED = Object.freeze([
    { permission: 'logging.logEntries.list', role: 'roles/logging.viewer', title: 'Logs Viewer', step: 'Cloud Logging' },
    { permission: 'monitoring.timeSeries.list', role: 'roles/monitoring.viewer', title: 'Monitoring Viewer', step: 'Cloud Monitoring' },
    { permission: 'serviceusage.quotas.get', role: 'roles/serviceusage.serviceUsageViewer', title: 'Service Usage Viewer', step: 'Gemini free-tier limits' },
    { permission: 'firebaseappcheck.services.get', role: 'roles/firebaseappcheck.viewer', title: 'Firebase App Check Viewer', step: 'App Check enforcement' },
    { permission: 'firebaseappcheck.recaptchaEnterpriseConfig.get', role: 'roles/firebaseappcheck.viewer', title: 'Firebase App Check Viewer', step: 'App Check reCAPTCHA settings' },
    { permission: 'recaptchaenterprise.keys.get', role: 'roles/recaptchaenterprise.viewer', title: 'reCAPTCHA Enterprise Viewer', step: 'reCAPTCHA key (allowed domains)' },
    { permission: 'recaptchaenterprise.metrics.get', role: 'roles/recaptchaenterprise.viewer', title: 'reCAPTCHA Enterprise Viewer', step: 'reCAPTCHA scores per day' },
    { permission: 'datastore.entities.list', role: 'roles/datastore.viewer', title: 'Cloud Datastore Viewer', step: 'Firestore error reports' }
]);

const IST_MS = 5.5 * 3600 * 1000;

/** @param {string|number|Date} t @returns {string} YYYY-MM-DD in IST */
export function istDay(t) {
    return new Date(new Date(t).getTime() + IST_MS).toISOString().slice(0, 10);
}

/** @param {string|number|Date} t @returns {string} YYYY-MM-DD HH:00 in IST */
export function istHour(t) {
    return `${new Date(new Date(t).getTime() + IST_MS).toISOString().slice(0, 13).replace('T', ' ')}:00`;
}

/**
 * The next midnight in IST after `now` (ms): Monitoring aligns its day buckets to the end of the interval, so ending
 * there makes each bucket one IST calendar day (and each hour bucket an IST hour).
 * @param {number} now
 * @returns {number}
 */
export function istMidnightAfter(now) {
    const day = 86400000;
    return Math.floor((now + IST_MS) / day) * day + day - IST_MS;
}

/**
 * The permissions the account lacks (testIamPermissions answer), each with the role that grants it.
 * @param {string[]} granted
 * @returns {Array<{permission: string, role: string, title: string, step: string}>}
 */
export function missingRoles(granted) {
    const have = new Set(granted || []);
    return NEEDED.filter(n => !have.has(n.permission));
}

/** The role that grants a permission this task needs, as "Title (roles/…)", or null. */
export function roleFor(permission) {
    const hit = NEEDED.find(n => n.permission === permission);
    return hit ? `${hit.title} (${hit.role})` : null;
}

/** "service › method" without the long proto prefix. */
export function shortMethod(service, method) {
    return `${String(service || '').replace('.googleapis.com', '')} › ${String(method || '').split('.').pop()}`;
}

/**
 * Who made a call (Monitoring `credential_id`): an API key (the app's AI Logic calls use the public web key, and
 * so can anyone who has it), none (Gemini called by AI Logic on the app's behalf), else the kind of account.
 * @param {string} [credentialId]
 * @returns {string}
 */
export function caller(credentialId) {
    const kind = String(credentialId || '').split(':')[0];
    if (!kind) return 'via AI Logic';
    return kind === 'apikey' ? 'API key' : kind;
}

/** A series' row label: service › method [caller]. */
const callLabel = (s) => `${shortMethod(s?.resource?.labels?.service, s?.resource?.labels?.method)} [${caller(s?.resource?.labels?.credential_id)}]`;

const add = (map, key, n) => map.set(key, (map.get(key) || 0) + n);
const pointValue = (pt) => Number(pt?.value?.int64Value ?? pt?.value?.doubleValue ?? 0);

/**
 * Monitoring `request_count` series (grouped by service, method, response code) as one row per call kind and code,
 * with the count per IST day (the point's interval end − 1 ms, so a day ending at midnight stays on that day).
 * @param {Array<Object>} series
 * @returns {Array<{call: string, code: string, total: number, byDay: Object<string, number>}>} largest first
 */
export function requestTable(series) {
    const rows = new Map();
    for (const s of series || []) {
        const call = callLabel(s);
        const code = String(s?.metric?.labels?.response_code ?? '?');
        const key = `${call}|${code}`;
        const row = rows.get(key) || { call, code, total: 0, byDay: {} };
        for (const pt of s?.points || []) {
            const n = pointValue(pt);
            if (!n) continue;
            const day = istDay(new Date(pt.interval.endTime).getTime() - 1);
            row.byDay[day] = (row.byDay[day] || 0) + n;
            row.total += n;
        }
        if (row.total) rows.set(key, row);
    }
    return [...rows.values()].sort((a, b) => a.call.localeCompare(b.call) || a.code.localeCompare(b.code));
}

/**
 * The failed calls hour by hour (IST): only codes ≥ 400, and only the hours with one.
 * @param {Array<Object>} series - request_count grouped as for requestTable, aligned per hour
 * @returns {Array<{hour: string, call: string, code: string, n: number}>} oldest first
 */
export function errorHours(series) {
    const out = [];
    for (const s of series || []) {
        const code = String(s?.metric?.labels?.response_code ?? '?');
        // Key scanners list Gemini models with the public web key all day (refused, 403): per day only
        if (!(Number(code) >= 400) || /ListModels$/.test(String(s?.resource?.labels?.method))) continue;
        const call = callLabel(s);
        for (const pt of s?.points || []) {
            const n = pointValue(pt);
            if (n) out.push({ hour: istHour(new Date(pt.interval.endTime).getTime() - 1), call, code, n });
        }
    }
    return out.sort((a, b) => a.hour.localeCompare(b.hour) || a.call.localeCompare(b.call));
}

/**
 * Quota series (`quota/exceeded`, `quota/rate/net_usage`) as rows: the quota and its per-day values.
 * @param {Array<Object>} series
 * @returns {Array<{quota: string, total: number, byDay: Object<string, number>}>}
 */
export function quotaTable(series) {
    const rows = new Map();
    for (const s of series || []) {
        const l = s?.metric?.labels || {};
        const quota = [s?.resource?.labels?.service?.replace('.googleapis.com', ''), l.quota_metric?.split('/').pop(), l.limit_name].filter(Boolean).join(' › ');
        const row = rows.get(quota) || { quota, total: 0, byDay: {} };
        for (const pt of s?.points || []) {
            const n = pointValue(pt);
            if (!n) continue;
            const day = istDay(new Date(pt.interval.endTime).getTime() - 1);
            row.byDay[day] = (row.byDay[day] || 0) + n;
            row.total += n;
        }
        if (row.total) rows.set(quota, row);
    }
    return [...rows.values()];
}

/**
 * The Gemini free-tier limits for the app's models (consumerQuotaMetrics, view FULL): requests per minute and per
 * day, the effective limit (an override, else the default). null when Google lists none for that model.
 * @param {Array<Object>} metrics
 * @param {string[]} models
 * @returns {Array<{model: string, perMinute: ?number, perDay: ?number}>}
 */
export function freeTierLimits(metrics, models) {
    const out = new Map(models.map(m => [m, { model: m, perMinute: null, perDay: null }]));
    for (const m of metrics || []) {
        if (!/generate_content_free_tier_requests$/.test(String(m?.metric || ''))) continue;
        for (const l of m.consumerQuotaLimits || []) {
            const per = /^1\/min\//.test(l.unit) ? 'perMinute' : /^1\/d\//.test(l.unit) ? 'perDay' : null;
            if (!per) continue;
            for (const b of l.quotaBuckets || []) {
                const row = out.get(b?.dimensions?.model);
                const v = Number(b.effectiveLimit ?? b.defaultLimit);
                if (row && Number.isFinite(v)) row[per] = v;
            }
        }
    }
    return [...out.values()];
}

/**
 * reCAPTCHA scores per day (keys.getMetrics): how many assessments scored 0.0, 0.1 … 1.0, and how many fell under
 * the App Check minimum (those are refused: "App attestation failed", 403).
 * @param {Object} metrics
 * @param {number} minScore
 * @returns {Array<{day: string, total: number, low: number, buckets: Object<string, number>}>}
 */
export function scoreDays(metrics, minScore) {
    const start = Date.parse(metrics?.startTime || '');
    if (!Number.isFinite(start)) return [];
    return (metrics.scoreMetrics || []).map((d, i) => {
        const buckets = {};
        let total = 0;
        let low = 0;
        Object.entries(d?.overallMetrics?.scoreBuckets || {}).forEach(([k, v]) => {
            const n = Number(v) || 0;
            if (!n) return;
            buckets[(Number(k) / 100).toFixed(1)] = n;
            total += n;
            if (Number(k) / 100 < minScore) low += n;
        });
        return { day: istDay(start + i * 86400000), total, low, buckets };
    }).filter(r => r.total);
}

/** Error reports the app writes for an AI call (services/ask.js reportFailure, the photo reader). */
const AI_REPORT = /^(Ask: no answer|Photo of weights)/;
const AI_WORDS = /app.?check|recaptcha|gemini|firebasevertexai|AI\/|attestation/i;

/**
 * Firestore error reports (`telemetry`) about AI calls, counted per IST day, feature, reason and HTTP status.
 * Reads only the message, count, lastSeen and the reason / status in the context; nothing about the user.
 * @param {Array<Object>} docs
 * @param {number} sinceMs
 * @returns {{rows: Array<{day: string, feature: string, reason: string, status: string, n: number}>, other: number}}
 */
export function telemetrySummary(docs, sinceMs) {
    const counts = new Map();
    let other = 0;
    for (const d of docs || []) {
        if (!(Number(d?.lastSeen) >= sinceMs)) continue;
        const msg = String(d?.message || '');
        const n = Math.max(1, Number(d?.count) || 1);
        if (!AI_REPORT.test(msg) && !AI_WORDS.test(msg)) continue;
        let ctx = {};
        try { ctx = typeof d.context === 'string' ? JSON.parse(d.context) : (d.context || {}); } catch { ctx = {}; }
        const feature = msg.startsWith('Ask:') ? 'ask' : msg.startsWith('Photo of weights') ? 'photo' : 'other';
        if (feature === 'other') {
            other += n;
            continue;
        }
        const reason = String(ctx.reason || ctx.kind || /\(([a-z-]+)/.exec(msg)?.[1] || '?');
        const status = String(ctx.status || /, (\d{3})/.exec(msg)?.[1] || '-');
        add(counts, `${istDay(Number(d.lastSeen))}|${feature}|${reason}|${status}`, n);
    }
    const rows = [...counts.entries()].map(([k, n]) => {
        const [day, feature, reason, status] = k.split('|');
        return { day, feature, reason, status, n };
    }).sort((a, b) => a.day.localeCompare(b.day) || a.feature.localeCompare(b.feature) || b.n - a.n);
    return { rows, other };
}

/** A per-day table as text lines: `label: total (day=n, …)`. */
export function dayLine(label, total, byDay) {
    const days = Object.keys(byDay).sort().map(d => `${d.slice(5)}=${byDay[d]}`).join(' ');
    return `${label}: ${total}${days ? ` (${days})` : ''}`;
}
