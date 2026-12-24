/**
 * @fileoverview TASK=ai-diagnostics (read-only): why photo of weights / Ask calls to Gemini fail, from the project's
 * own records, for the last DAYS days (default 7), in the shop's time (IST). Each step stands alone; a step the
 * service account may not run prints the role it lacks. Nothing is written anywhere.
 *
 *   1. What the account may read (testIamPermissions) and the roles it lacks
 *   2. Cloud Logging: entries of the AI Logic / Gemini / App Check / reCAPTCHA services, by service, code and day
 *   3. Cloud Monitoring: calls to those services by method, HTTP code and day; failed calls by hour; quota use and
 *      "quota exceeded" for them
 *   4. Gemini free-tier limits (requests per minute / per day) of the app's models
 *   5. App Check: enforcement, the reCAPTCHA minimum score, the key's allowed domains, scores per day
 *   6. Firestore error reports (`telemetry`) about AI calls, by day, feature, reason and status
 * @module tools/admin/ai-diagnostics
 */

import { readFileSync } from 'node:fs';
import { getApp } from 'firebase-admin/app';
import { PHOTO_WEIGHTS_MODEL } from '../../www/js/utils/photo-weights.js';
import {
    AI_SERVICES, NEEDED, dayLine, errorHours, istDay, istMidnightAfter, freeTierLimits, missingRoles, quotaTable, requestTable, roleFor, scoreDays,
    telemetrySummary
} from './ai-diag-lib.js';

const log = (...a) => console.log(...a);

/** A string constant of an app file (utils/ask-ai.js can't be imported here: it needs the browser). */
function appConst(file, name) {
    const text = readFileSync(new URL(`../../www/js/${file}`, import.meta.url), 'utf8');
    return new RegExp(`export const ${name} = '([^']+)'`).exec(text)?.[1] || '?';
}
const DAY_MS = 86400000;

/** The build target's web app id and reCAPTCHA site key (config/targets/<project>.json). */
function target(project) {
    const url = new URL(`../../config/targets/${project}.json`, import.meta.url);
    const t = JSON.parse(readFileSync(url, 'utf8'));
    return { appId: t.firebase?.appId || '', siteKey: t.appCheck?.siteKey || '' };
}

async function token() {
    const { access_token: t } = await getApp().options.credential.getAccessToken();
    return t;
}

/** One REST call; resolves {ok, status, json}; a network failure is status 0 (the step says so, the others still run). */
async function call(tok, url, body) {
    let res;
    try {
        res = await fetch(url, {
            method: body ? 'POST' : 'GET',
            headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' },
            body: body ? JSON.stringify(body) : undefined
        });
    } catch (e) {
        return { ok: false, status: 0, json: { error: { message: `network: ${e?.message || e}` } } };
    }
    let json = {};
    try { json = await res.json(); } catch { json = {}; }
    return { ok: res.ok, status: res.status, json };
}

/** Prints why a step could not run; with a 403, the role that grants `permission`. */
function refused(step, r, permission) {
    const msg = String(r.json?.error?.message || '').replace(/\s+/g, ' ').replace(/https?:\/\/\S+/g, '<url>').replace(/Help Token: \S+/, '').slice(0, 200);
    const role = r.status === 403 && permission ? roleFor(permission) : null;
    log(`  ${step}: NOT READ (HTTP ${r.status}${r.json?.error?.status ? ` ${r.json.error.status}` : ''}) ${msg}`);
    if (role) log(`  → the service account needs ${role} for ${permission}`);
}

async function permissions(tok, project) {
    log('\n1. What this service account may read');
    const r = await call(tok, `https://cloudresourcemanager.googleapis.com/v1/projects/${project}:testIamPermissions`, { permissions: NEEDED.map(n => n.permission) });
    if (!r.ok) return refused('testIamPermissions', r);
    const missing = missingRoles(r.json.permissions);
    NEEDED.forEach(n => log(`  ${missing.includes(n) ? 'NO ' : 'yes'} ${n.permission} (${n.step})`));
    const roles = [...new Map(missing.map(m => [m.role, m])).values()];
    if (roles.length) log(`  Missing roles: ${roles.map(m => `${m.title} (${m.role})`).join(', ')}`);
}

async function logging(tok, project, since) {
    log('\n2. Cloud Logging (AI Logic, Gemini, App Check, reCAPTCHA)');
    const svc = AI_SERVICES.map(s => `"${s}"`).join(' OR ');
    const filter = `timestamp>="${since.toISOString()}" AND (protoPayload.serviceName=(${svc}) OR resource.labels.service=(${svc}))`;
    const counts = new Map();
    let pageToken = '';
    let n = 0;
    do {
        const r = await call(tok, 'https://logging.googleapis.com/v2/entries:list',
            { resourceNames: [`projects/${project}`], filter, pageSize: 1000, pageToken: pageToken || undefined });
        if (!r.ok) return refused('entries:list', r, 'logging.logEntries.list');
        for (const e of r.json.entries || []) {
            const service = e.protoPayload?.serviceName || e.resource?.labels?.service || '?';
            const code = e.httpRequest?.status || e.protoPayload?.status?.code || e.severity || '-';
            const key = `${service.replace('.googleapis.com', '')} › ${String(e.protoPayload?.methodName || e.logName?.split('/').pop() || '').split('.').pop()} › ${code}`;
            const row = counts.get(key) || { total: 0, byDay: {} };
            const day = istDay(e.timestamp);
            row.byDay[day] = (row.byDay[day] || 0) + 1;
            row.total++;
            counts.set(key, row);
            n++;
        }
        pageToken = r.json.nextPageToken;
    } while (pageToken && n < 20000);
    if (!n) {
        log('  No entries. (Gemini / AI Logic calls are not logged unless Data Access audit logs are on; Admin Activity logs only.)');
        const names = await call(tok, `https://logging.googleapis.com/v2/projects/${project}/logs?pageSize=50`);
        if (names.ok) log(`  Logs in the project: ${(names.json.logNames || []).map(l => decodeURIComponent(l.split('/logs/')[1])).join(', ') || 'none'}`);
        return;
    }
    [...counts.entries()].sort().forEach(([k, v]) => log(`  ${dayLine(k, v.total, v.byDay)}`));
}

async function series(tok, project, filter, { since, end, period, groupBy, aligner = 'ALIGN_SUM' }) {
    const q = new URLSearchParams({
        filter, 'interval.startTime': since.toISOString(), 'interval.endTime': end.toISOString(),
        'aggregation.alignmentPeriod': period, 'aggregation.perSeriesAligner': aligner, 'aggregation.crossSeriesReducer': 'REDUCE_SUM'
    });
    groupBy.forEach(g => q.append('aggregation.groupByFields', g));
    let out = [];
    let pageToken = '';
    do {
        const r = await call(tok, `https://monitoring.googleapis.com/v3/projects/${project}/timeSeries?${q}${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`);
        if (!r.ok) return { refused: r };
        out = out.concat(r.json.timeSeries || []);
        pageToken = r.json.nextPageToken;
    } while (pageToken);
    return { series: out };
}

async function monitoring(tok, project, since, end) {
    log('\n3. Cloud Monitoring');
    const services = `resource.labels.service=one_of(${AI_SERVICES.map(s => `"${s}"`).join(',')})`;
    const reqFilter = `metric.type="serviceruntime.googleapis.com/api/request_count" AND resource.type="consumed_api" AND ${services}`;
    const groupBy = ['resource.labels.service', 'resource.labels.method', 'metric.labels.response_code', 'resource.labels.credential_id'];
    const daily = await series(tok, project, reqFilter, { since, end, period: '86400s', groupBy });
    if (daily.refused) return refused('timeSeries.list', daily.refused, 'monitoring.timeSeries.list');
    log('  Calls by method and HTTP code, per day (IST):');
    const rows = requestTable(daily.series);
    if (!rows.length) log('  none');
    rows.forEach(r => log(`  ${dayLine(`${r.call} ${r.code}`, r.total, r.byDay)}`));
    const hourly = await series(tok, project, reqFilter, { since, end, period: '3600s', groupBy });
    if (!hourly.refused) {
        const hours = errorHours(hourly.series);
        log(`  Failed calls by hour (IST): ${hours.length ? '' : 'none'}`);
        hours.forEach(h => log(`    ${h.hour}  ${h.call} ${h.code} ×${h.n}`));
    }
    const quotaServices = 'resource.labels.service=one_of("generativelanguage.googleapis.com","firebasevertexai.googleapis.com","firebaseml.googleapis.com")';
    const qGroup = ['resource.labels.service', 'metric.labels.quota_metric', 'metric.labels.limit_name'];
    const exceeded = await series(tok, project, `metric.type="serviceruntime.googleapis.com/quota/exceeded" AND resource.type="consumer_quota" AND ${quotaServices}`,
        { since, end, period: '86400s', groupBy: qGroup, aligner: 'ALIGN_COUNT_TRUE' });
    if (exceeded.refused) refused('quota/exceeded', exceeded.refused, 'monitoring.timeSeries.list');
    else {
        const q = quotaTable(exceeded.series);
        log(`  Quota exceeded (Gemini / AI Logic): ${q.length ? '' : 'never in these days'}`);
        q.forEach(r => log(`    ${dayLine(r.quota, r.total, r.byDay)}`));
    }
    const usage = await series(tok, project, `metric.type="serviceruntime.googleapis.com/quota/rate/net_usage" AND resource.type="consumer_quota" AND ${quotaServices}`,
        { since, end, period: '86400s', groupBy: qGroup.slice(0, 2) });
    if (!usage.refused) {
        log('  Quota use per day:');
        quotaTable(usage.series).forEach(r => log(`    ${dayLine(r.quota, r.total, r.byDay)}`));
    }
}

async function limits(tok, project) {
    log('\n4. Gemini free-tier limits for the app\'s models');
    const ASK_AI_MODEL = appConst('utils/ask-ai.js', 'ASK_AI_MODEL');
    const ASK_TTS_MODEL = appConst('utils/ask-ai.js', 'ASK_TTS_MODEL');
    const models = [...new Set([PHOTO_WEIGHTS_MODEL, ASK_AI_MODEL, ASK_TTS_MODEL])];
    let metrics = [];
    let pageToken = '';
    do {
        const r = await call(tok, `https://serviceusage.googleapis.com/v1beta1/projects/${project}/services/generativelanguage.googleapis.com/consumerQuotaMetrics?view=FULL&pageSize=100${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`);
        if (!r.ok) return refused('consumerQuotaMetrics', r, 'serviceusage.quotas.get');
        metrics = metrics.concat(r.json.metrics || []);
        pageToken = r.json.nextPageToken;
    } while (pageToken);
    const users = new Map(models.map(m => [m, []]));
    users.get(PHOTO_WEIGHTS_MODEL).push('photo of weights');
    users.get(ASK_AI_MODEL).push('Ask: 2–4 per question, and the spoken question');
    users.get(ASK_TTS_MODEL).push('Ask voice');
    freeTierLimits(metrics, models).forEach(l => log(`  ${l.model} (${users.get(l.model).join('; ')}): ${l.perMinute ?? '?'} a minute, ${l.perDay ?? '?'} a day`));
}

async function appCheck(tok, project, since) {
    log('\n5. App Check and reCAPTCHA');
    const { appId, siteKey } = target(project);
    const s = await call(tok, `https://firebaseappcheck.googleapis.com/v1beta/projects/${project}/services`);
    if (!s.ok) refused('App Check services', s, 'firebaseappcheck.services.get');
    else (s.json.services || []).forEach(x => log(`  ${x.name.split('/').pop()}: ${x.enforcementMode}`));
    let minScore = 0.5;
    const c = await call(tok, `https://firebaseappcheck.googleapis.com/v1/projects/${project}/apps/${appId}/recaptchaEnterpriseConfig`);
    if (!c.ok) refused('App Check reCAPTCHA settings', c, 'firebaseappcheck.recaptchaEnterpriseConfig.get');
    else {
        minScore = Number(c.json.riskAnalysis?.minValidScore ?? 0.5);
        log(`  Web app: token lifetime ${c.json.tokenTtl}, minimum score ${minScore}, key ${c.json.siteKey === siteKey ? 'matches this build' : 'DIFFERS from this build'}`);
    }
    const k = await call(tok, `https://recaptchaenterprise.googleapis.com/v1/projects/${project}/keys/${siteKey}`);
    if (!k.ok) refused('reCAPTCHA key', k, 'recaptchaenterprise.keys.get');
    else {
        const w = k.json.webSettings || {};
        const domains = w.allowAllDomains ? ['(all)'] : (w.allowedDomains || []);
        log(`  reCAPTCHA key "${k.json.displayName}": ${w.integrationType}; domains ${domains.join(', ')}; localhost (the Android app) ${w.allowAllDomains || domains.includes('localhost') ? 'allowed' : 'NOT allowed'}`);
    }
    const m = await call(tok, `https://recaptchaenterprise.googleapis.com/v1/projects/${project}/keys/${siteKey}/metrics`);
    if (!m.ok) return refused('reCAPTCHA scores', m, 'recaptchaenterprise.metrics.get');
    const days = scoreDays(m.json, minScore).filter(d => d.day >= istDay(since.getTime() - DAY_MS));
    if (!days.length) return log('  Scores per day: none recorded');
    const from = new Date(Date.parse(m.json.startTime) + 5.5 * 3600000).toISOString().slice(11, 16);
    log(`  Scores per day (each from ${from} IST; under ${minScore} = refused, 403 "App attestation failed"):`);
    days.forEach(d => log(`    ${d.day}: ${d.total} checks, ${d.low} under the minimum; ${Object.entries(d.buckets).map(([b, n]) => `${b}×${n}`).join(' ')}`));
}

async function reports(db, sinceMs) {
    log('\n6. Error reports the app sent (Firestore `telemetry`)');
    let snap;
    try {
        snap = await db.collection('telemetry').where('lastSeen', '>=', sinceMs).orderBy('lastSeen', 'desc').limit(2000).get();
    } catch (e) {
        log(`  NOT READ: ${e.code || ''} ${e.message?.slice(0, 160)}`);
        return 0;
    }
    const { rows, other } = telemetrySummary(snap.docs.map(d => d.data() || {}), sinceMs);
    log(`  ${snap.size} reports in these days; about AI: ${rows.reduce((s, r) => s + r.n, 0) + other}`);
    rows.forEach(r => log(`    ${r.day} ${r.feature} ${r.reason} status ${r.status} ×${r.n}`));
    if (other) log(`    other App Check / AI messages ×${other}`);
    log('  (Photo of weights failures show here only from app builds that report them: docs/photo-weights.md.)');
    return snap.size;
}

/**
 * @param {import('firebase-admin/firestore').Firestore} db
 * @param {string} project
 * @param {{days?: number, now?: number}} [opts]
 * @returns {Promise<number>} Firestore reads
 */
export async function aiDiagnostics(db, project, { days = 7, now = Date.now() } = {}) {
    // Whole IST days, today included (today's bucket ends at tonight's midnight)
    const end = new Date(istMidnightAfter(now));
    const since = new Date(end.getTime() - days * DAY_MS);
    log(`AI diagnostics for ${project}: ${istDay(since)} to ${istDay(now)} IST (${days} days). Read-only.`);
    const tok = await token();
    const steps = [
        ['permissions', () => permissions(tok, project)],
        ['Cloud Logging', () => logging(tok, project, since)],
        ['Cloud Monitoring', () => monitoring(tok, project, since, end)],
        ['free-tier limits', () => limits(tok, project)],
        ['App Check', () => appCheck(tok, project, since)]
    ];
    for (const [name, run] of steps) {
        try {
            await run();
        } catch (e) {
            log(`  ${name}: NOT READ (${e?.message || e})`);
        }
    }
    return reports(db, since.getTime());
}
