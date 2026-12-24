#!/usr/bin/env node
/**
 * @fileoverview Shop admin tasks, run by hand from .github/workflows/prod-admin.yml (workflow_dispatch) with the
 * project's Firebase Admin service account. Every task prints counts and ids, never phone numbers.
 *
 *   TASK=min-app-version  settings/app.minAppVersion = MIN_APP_VERSION (merged into the doc; D-116)
 *   TASK=merge-parties    Dues › Merge into… (D-119) for the pairs in lib.MERGE_PAIRS, as the app does it
 *   TASK=logo-check       read-only: the shop logo in settings/app.receipt
 *   TASK=ai-diagnostics   read-only: why photo of weights / Ask calls to Gemini fail (logs, metrics, limits, App Check)
 *
 * Env: SA_JSON (service-account JSON), PROJECT (must match it), DRY_RUN ('false' to write; anything else is a dry
 * run), MERGE_INTO (merge-parties, real run: the names that must stay, comma-separated, as the dry run chose them).
 * Run with TZ=Asia/Kolkata (the shop's day and months).
 * @module tools/admin/admin
 */

import { pathToFileURL } from 'node:url';
import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { nameWithoutPhone, partyNameKey } from '../../www/js/utils/parties.js';
import { CLIENT_VERSION } from '../../www/js/firebase/db.js';
import { MERGE_CHUNK } from '../../www/js/utils/party-merge.js';
import { dueChangeDocs, dueChangeRecipients } from '../../www/js/utils/due-change.js';
import { isTeamMember } from '../../www/js/utils/team-directory.js';
import { staleMark, staleMonthsFor } from '../../www/js/utils/month-snapshots.js';
import { eventTime } from '../../www/js/utils/stock-replay.js';
import { todayLocalISO } from '../../www/js/utils/dates.js';
import { isActiveBill, round2 } from '../../www/js/utils/money.js';
import { APP_IDENTITY } from '../../www/js/config/app-identity.js';
import {
    ADMIN_NAME, ADMIN_UID, BILL_COLLECTIONS, MERGE_PAIRS, MIN_APP_VERSION, auditEntry, chooseDirection, gateTable,
    logoReport, maskName, mergeItems, namePrefixes, noticeList, partySummary, renameWrites
} from './lib.js';
import { aiDiagnostics } from './ai-diagnostics.js';

const PROJECTS = ['bahi-happa', 'bahi-happa-dev'];
const TASKS = ['min-app-version', 'merge-parties', 'logo-check', 'ai-diagnostics'];
const READ_ONLY = ['logo-check', 'ai-diagnostics'];

let reads = 0;
const log = (...a) => console.log(...a);

function fail(msg) {
    console.error(`::error::${msg}`);
    process.exit(1);
}

function connect(project) {
    if (!PROJECTS.includes(project)) fail(`PROJECT must be one of ${PROJECTS.join(', ')}`);
    let sa;
    try {
        sa = JSON.parse(process.env.SA_JSON || '');
    } catch {
        fail('SA_JSON is not set or not JSON');
    }
    if (sa.project_id !== project) fail(`The service account is for another project than ${project}`);
    initializeApp({ credential: cert(sa), projectId: project });
    return getFirestore();
}

async function readSettings(db) {
    const snap = await db.collection('settings').doc('app').get();
    reads++;
    return snap.exists ? snap.data() || {} : null;
}

async function minAppVersion(db, dry) {
    log(`What minAppVersion ${MIN_APP_VERSION} does (updateRequired, CLIENT_VERSION ${CLIENT_VERSION}):`);
    gateTable(MIN_APP_VERSION, CLIENT_VERSION).forEach(r => log(`  ${r.app}: ${r.blocked ? 'BLOCKED' : 'ok'}`));
    const before = await readSettings(db);
    const fieldsBefore = before ? Object.keys(before).length : 0;
    log(`settings/app: ${before ? `${fieldsBefore} fields` : 'missing'}; minAppVersion = ${JSON.stringify(before?.minAppVersion ?? null)}; minClientVersion = ${JSON.stringify(before?.minClientVersion ?? null)}`);
    if (before?.minAppVersion === MIN_APP_VERSION) {
        log('Already set: nothing to write.');
        return;
    }
    if (dry) {
        log(`DRY RUN: would merge { minAppVersion: "${MIN_APP_VERSION}" } into settings/app (other fields untouched).`);
        return;
    }
    await db.collection('settings').doc('app').set({ minAppVersion: MIN_APP_VERSION }, { merge: true });
    log('Written.');
    const after = await readSettings(db);
    const fieldsAfter = after ? Object.keys(after).length : 0;
    const added = before && 'minAppVersion' in before ? 0 : 1;
    log(`Verify: minAppVersion = ${JSON.stringify(after?.minAppVersion ?? null)}; minClientVersion = ${JSON.stringify(after?.minClientVersion ?? null)}; ${fieldsAfter} fields (before ${fieldsBefore})`);
    if (after?.minAppVersion !== MIN_APP_VERSION || fieldsAfter !== fieldsBefore + added
        || JSON.stringify(after?.minClientVersion ?? null) !== JSON.stringify(before?.minClientVersion ?? null)) {
        fail('Verification failed');
    }
    log('VERIFIED');
}

async function logoCheck(db) {
    const s = await readSettings(db);
    const r = logoReport(s?.receipt);
    if (!r.receipt) return log('settings/app.receipt: not set (no shared receipt).');
    if (!r.logo) return log('settings/app.receipt: set; no logo.');
    log(`Logo: ${r.width} × ${r.height} dots, ${r.bytes} bytes of 1-bit data, ink ${r.inkPercent}% of dots; usable by the app: ${r.valid ? 'yes' : 'NO'}`);
}

/** Every bill whose name starts with one of the prefixes, keyed `coll/id`. */
async function findBills(db, prefixes) {
    const out = new Map();
    for (const coll of BILL_COLLECTIONS) {
        for (const p of prefixes) {
            const snap = await db.collection(coll).where('customerName', '>=', p).where('customerName', '<', `${p}\uf8ff`).get();
            reads += Math.max(1, snap.size);
            snap.docs.forEach(doc => out.set(`${coll}/${doc.id}`, { collKey: coll, id: doc.id, bill: doc.data() || {} }));
        }
    }
    return [...out.values()];
}

function byKey(items, key) {
    return items.filter(x => partyNameKey(x.bill.customerName) === key);
}

function printSummary(label, s) {
    log(`  ${label}: ${s.count} bills (purchases ${s.byColl.purchases}, retail ${s.byColl.retailSales}, wholesale ${s.byColl.wholesaleSales}); `
        + `${s.open} open; due to receive ₹${s.saleDue} (retail ₹${s.retailDue}, wholesale ₹${s.wholesaleDue}), due to pay ₹${s.purchaseDue}; `
        + `latest bill ${s.latest || '-'}; spellings: ${s.spellings.map(n => JSON.stringify(maskName(n))).join(', ')}`);
}

async function plan(db) {
    const names = MERGE_PAIRS.flatMap(p => [p.a, p.b]);
    const all = await findBills(db, namePrefixes(names));
    const plans = MERGE_PAIRS.map(p => {
        const keyA = partyNameKey(p.a);
        const keyB = partyNameKey(p.b);
        const itemsA = byKey(all, keyA);
        const itemsB = byKey(all, keyB);
        const sa = { key: keyA, ...partySummary(itemsA) };
        const sb = { key: keyB, ...partySummary(itemsB) };
        if (!sa.name) sa.name = p.a;
        if (!sb.name) sb.name = p.b;
        const choice = chooseDirection(sa, sb, p.prefer);
        const [to, from, fromItems] = choice.to === 'a' ? [sa, sb, itemsB] : [sb, sa, itemsA];
        return { pair: p, sa, sb, choice, to, from, items: mergeItems(fromItems, from.key) };
    });
    return { plans, all };
}

function printPlan(plans, all) {
    plans.forEach(({ pair, sa, sb, choice, to, from, items }) => {
        log(`Pair "${pair.a}" ↔ "${pair.b}":`);
        printSummary(`"${maskName(sa.name)}"`, sa);
        printSummary(`"${maskName(sb.name)}"`, sb);
        // "Name - number" spellings are another party to the app (PARTY), so the merge leaves them as they are
        const withNumber = all.filter(x => isActiveBill(x.bill) && ![sa.key, sb.key].includes(partyNameKey(x.bill.customerName))
            && [sa.key, sb.key].includes(partyNameKey(nameWithoutPhone(x.bill.customerName)))).length;
        if (withNumber) log(`  Not merged: ${withNumber} bills under a "name - number" spelling of these names (another party in the app)`);
        const deleted = (key) => all.filter(x => !isActiveBill(x.bill) && partyNameKey(x.bill.customerName) === key).length;
        log(`  Deleted (voided) bills, never renamed: "${sa.name}" ${deleted(sa.key)}, "${sb.name}" ${deleted(sb.key)}`);
        log(`  Direction: merge "${maskName(from.name)}" INTO "${maskName(to.name)}" (${choice.why})`);
        const ids = BILL_COLLECTIONS.map(c => `${c}: [${items.filter(x => x.collKey === c).map(x => x.id).join(', ')}]`).join('; ');
        log(`  Bills to rename: ${items.length} — ${ids}`);
    });
}

/** Merges already made (Dues › Merge into…, PARTY_MERGE audit entries) between the names of these pairs. */
async function pastMerges(db, plans) {
    const snap = await db.collection('auditLogs').where('action', '==', 'PARTY_MERGE').limit(200).get();
    reads += Math.max(1, snap.size);
    const keys = new Set(plans.flatMap(p => [p.sa.key, p.sb.key]));
    const ours = snap.docs.map(d => d.data() || {}).filter(e => keys.has(partyNameKey(e.details?.from)) && keys.has(partyNameKey(e.details?.to)));
    log(`Earlier merges (PARTY_MERGE audit entries): ${snap.size === 200 ? 'at least 200 (list may be incomplete)' : `${snap.size} in all`}, ${ours.length} between these names`);
    ours.sort((x, y) => (Number(x.timestamp) || 0) - (Number(y.timestamp) || 0)).forEach(e => {
        log(`  ${e.date || '-'}: "${maskName(e.details.from)}" → "${maskName(e.details.to)}", ${Number(e.details.bills) || 0} bills, by ${e.userRole || '?'}`);
    });
}

async function ownerRecipients(db) {
    const snap = await db.collection('users').get();
    reads += Math.max(1, snap.size);
    const users = snap.docs.map(d => ({ id: d.id, ...d.data() })).filter(isTeamMember).map(u => ({ id: u.id, role: u.role }));
    return dueChangeRecipients(users, ADMIN_UID);
}

async function renameAll(db, { items, fromKey, toName, reason, merge }) {
    const renamed = [];
    for (let start = 0; start < items.length; start += MERGE_CHUNK) {
        const chunk = items.slice(start, start + MERGE_CHUNK);
        const refs = chunk.map(x => db.collection(x.collKey).doc(String(x.id)));
        const auditRef = db.collection('auditLogs').doc();
        let done;
        try {
            done = await db.runTransaction(async tx => {
                const snaps = await Promise.all(refs.map(r => tx.get(r)));
                const out = [];
                snaps.forEach((snap, i) => {
                    const fresh = snap.exists ? snap.data() || {} : null;
                    const w = renameWrites(fresh, { fromKey, toName, reason, clientVersion: CLIENT_VERSION, at: FieldValue.serverTimestamp() });
                    if (!w) return;
                    tx.update(refs[i], w.fields);
                    tx.set(refs[i].collection('edits').doc(w.editId), w.edit);
                    out.push({ collKey: chunk[i].collKey, id: String(chunk[i].id), before: fresh });
                });
                if (out.length) {
                    tx.set(auditRef, { ...auditEntry(merge, out.map(x => x.id), Date.now()), serverTime: FieldValue.serverTimestamp() });
                }
                return out;
            });
        } catch (error) {
            // As the app: the first chunk that fails stops the rest; what was renamed still gets its marks and notice
            log(`  chunk ${start / MERGE_CHUNK + 1}: FAILED (${error?.code || error?.message || error})`);
            return { renamed, error };
        }
        reads += chunk.length;
        renamed.push(...done);
        log(`  chunk ${start / MERGE_CHUNK + 1}: renamed ${done.length}/${chunk.length}`);
    }
    return { renamed, error: null };
}

/** markMonthsStale (www/js/firebase/core/history-window.js) for the renamed bills: their month snapshots name parties. */
async function markStale(db, renamed) {
    const now = Date.now();
    const times = renamed.map(r => eventTime(r.before)).map(t => (t === Number.MAX_SAFE_INTEGER ? null : t));
    const months = staleMonthsFor(times, { now, cascade: false });
    if (!months.length) return months;
    const batch = db.batch();
    months.forEach(k => batch.set(db.collection('monthStats').doc(k), staleMark(k, now), { merge: true }));
    await batch.commit();
    return months;
}

async function notify(db, project, recipients, { renamed, toName, fromName, notice }) {
    const first = renamed[0];
    const docs = dueChangeDocs({
        eventId: `due-merge-${first.collKey}-${first.id}-${renamed.length}`, action: 'merged', kind: notice.kind,
        party: toName, from: fromName, amount: notice.due, count: renamed.length, date: todayLocalISO()
    }, recipients, { uid: ADMIN_UID, name: ADMIN_NAME }, { read: false, timestamp: FieldValue.serverTimestamp() });
    let written = 0;
    for (const { id, data } of docs) {
        try {
            await db.collection('notifications').doc(id).create(data);
            written++;
        } catch (e) {
            log(`  notification ${id}: not written (${e.code || e.message})`);
        }
    }
    if (written && project === APP_IDENTITY.projectId && APP_IDENTITY.push?.url) {
        try {
            await fetch(APP_IDENTITY.push.url, { method: 'POST', body: JSON.stringify({ eventId: docs[0].data.eventKey, project }) });
        } catch (e) {
            log(`  push trigger failed (the sender's sweep sends it later): ${e.message}`);
        }
    }
    return written;
}

async function mergeParties(db, project, dry) {
    const { plans, all } = await plan(db);
    printPlan(plans, all);
    await pastMerges(db, plans);
    const recipients = await ownerRecipients(db);
    log(`"Dues changes" notification: ${recipients.length} owner(s) per merge that renames a bill.`);
    if (dry) {
        log(`DRY RUN: nothing written. Reads so far: ${reads}.`);
        return;
    }
    const want = String(process.env.MERGE_INTO || '').split(',').map(s => partyNameKey(s)).filter(Boolean);
    if (want.length !== plans.length || plans.some((p, i) => partyNameKey(p.to.name) !== want[i])) {
        fail(`MERGE_INTO must list the names that stay, in pair order, as the dry run chose them: ${plans.map(p => p.to.name).join(', ')}`);
    }
    const totalsBefore = plans.map(p => ({
        count: p.sa.count + p.sb.count, saleDue: round2(p.sa.saleDue + p.sb.saleDue), purchaseDue: round2(p.sa.purchaseDue + p.sb.purchaseDue)
    }));
    for (const p of plans) {
        if (!p.items.length) {
            log(`"${maskName(p.from.name)}": nothing to rename.`);
            continue;
        }
        log(`Merging "${maskName(p.from.name)}" into "${maskName(p.to.name)}" (${p.items.length} bills)…`);
        const notice = noticeList(p.from);
        const merge = { from: p.from.name, to: p.to.name, total: p.items.length, due: notice.due };
        const { renamed, error } = await renameAll(db, { items: p.items, fromKey: p.from.key, toName: p.to.name, reason: `Merged into ${p.to.name}`, merge });
        const months = await markStale(db, renamed);
        log(`  renamed ${renamed.length}; month snapshots marked stale: ${months.join(', ') || 'none'}`);
        if (renamed.length) {
            const n = await notify(db, project, recipients, { renamed, toName: p.to.name, fromName: p.from.name, notice });
            log(`  notification docs written: ${n} (list ${notice.kind}, ₹${notice.due})`);
        }
        if (error) fail(`Merge stopped after ${renamed.length} of ${p.items.length} bills; run again to rename the rest.`);
    }
    log('Verify (read again):');
    const { plans: after } = await plan(db);
    let ok = true;
    after.forEach((p, i) => {
        const to = partyNameKey(plans[i].to.name) === p.sa.key ? p.sa : p.sb;
        const from = to === p.sa ? p.sb : p.sa;
        printSummary(`"${maskName(to.name)}" (kept)`, to);
        printSummary(`"${maskName(from.name)}" (merged away)`, from);
        const b = totalsBefore[i];
        const near = (x, y) => Math.abs(x - y) <= 0.011;
        const good = from.count === 0 && to.count === b.count && near(to.saleDue, b.saleDue) && near(to.purchaseDue, b.purchaseDue);
        log(`  before: ${b.count} bills, due to receive ₹${b.saleDue}, due to pay ₹${b.purchaseDue} → ${good ? 'MATCHES' : 'MISMATCH'}`);
        ok = ok && good;
    });
    if (!ok) fail('Verification failed');
    log('VERIFIED');
}

async function main() {
    const task = String(process.env.TASK || '');
    const project = String(process.env.PROJECT || '');
    const dry = process.env.DRY_RUN !== 'false';
    if (!TASKS.includes(task)) fail(`TASK must be one of ${TASKS.join(', ')}`);
    const db = connect(project);
    log(`Task ${task} on ${project} — ${READ_ONLY.includes(task) ? 'read-only' : dry ? 'DRY RUN' : 'REAL RUN'}`);
    if (task === 'min-app-version') await minAppVersion(db, dry);
    else if (task === 'merge-parties') await mergeParties(db, project, dry);
    else if (task === 'ai-diagnostics') reads += await aiDiagnostics(db, project, { days: Math.min(42, Math.max(1, Math.round(Number(process.env.DAYS) || 7))) });
    else await logoCheck(db);
    log(`Firestore reads: about ${reads}.`);
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main().catch(e => fail(e?.stack || e?.message || String(e)));

export { minAppVersion, mergeParties, logoCheck };
