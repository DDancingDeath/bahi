/**
 * @fileoverview Pure parts of the shop admin tasks (admin.js, .github/workflows/prod-admin.yml): the merge of two
 * party names exactly as Dues › Merge into… does it (D-119, www/js/utils/party-merge.js), the minimum app version
 * (D-116) and the receipt logo report. No Firestore here; admin.js does the reads and writes.
 * @module tools/admin/lib
 */

import { partyDisplayNames } from '../../www/js/utils/parties.js';
import { mergeStep, mergeUpdate } from '../../www/js/utils/party-merge.js';
import { editRecord } from '../../www/js/utils/bill-edits.js';
import { isActiveBill, outstandingDue, round2 } from '../../www/js/utils/money.js';
import { billDateOf } from '../../www/js/utils/history-filters.js';
import { formatVersion, updateRequired } from '../../www/js/utils/release-info.js';
import { normalizeLogo } from '../../www/js/utils/printer-settings.js';

/** Who the edit records, audit entries and notifications name (not a real account). */
export const ADMIN_UID = 'admin-script';
export const ADMIN_NAME = 'Owner (via assistant)';

/** The pairs the owner asked to merge (D-119); `prefer`: the right spelling, kept when the counts are close. */
export const MERGE_PAIRS = Object.freeze([
    Object.freeze({ a: 'Anil Bhaiya Aadhat', b: 'Anil bhaiya', prefer: null }),
    Object.freeze({ a: 'vishnu bhaiya', b: 'Vishun bhaiya', prefer: /^vishnu\b/i })
]);

/** "Close" bill counts for the preferred spelling: within 20% of the larger. */
export const CLOSE_COUNTS = 0.2;

/** The minimum app version for settings/app (D-116). */
export const MIN_APP_VERSION = '1.0.0-rc30';

/** Bill collections with dues (www/js/firebase/core/records.js, `dues: true`). */
export const BILL_COLLECTIONS = Object.freeze(['purchases', 'retailSales', 'wholesaleSales']);

/**
 * Name prefixes to find every stored spelling of these names with range queries (`customerName` from the prefix to
 * prefix + '\uf8ff'): the first word in lower, Title and UPPER case. Wider than the app's `in` query of known
 * spellings, so spellings with other spaces or case later in the name are found too.
 * @param {string[]} names
 * @returns {string[]}
 */
export function namePrefixes(names) {
    const out = new Set();
    (names || []).forEach(n => {
        const first = String(n || '').trim().split(/\s+/)[0];
        if (!first) return;
        const lower = first.toLowerCase();
        out.add(lower);
        out.add(lower.charAt(0).toUpperCase() + lower.slice(1));
        out.add(first.toUpperCase());
        out.add(first);
    });
    return [...out].sort();
}

/** A name for the log with any phone-like number hidden. */
export function maskName(name) {
    return String(name ?? '').replace(/\d[\d\s]{4,}\d/g, '#####');
}

/**
 * One party's bills summed up: count (non-deleted), per collection, the dues to receive (sales) and to pay
 * (purchases), its latest bill date and the spellings it is stored under.
 * @param {Array<{collKey: string, id: string, bill: Object}>} items bills of this party (any state)
 * @returns {{count: number, byColl: Object<string, number>, saleDue: number, purchaseDue: number,
 *   retailDue: number, wholesaleDue: number, open: number, latest: ?string, latestMs: number, spellings: string[], name: string}}
 */
export function partySummary(items) {
    const active = (items || []).filter(x => isActiveBill(x.bill));
    const byColl = { purchases: 0, retailSales: 0, wholesaleSales: 0 };
    let retailDue = 0;
    let wholesaleDue = 0;
    let purchaseDue = 0;
    let open = 0;
    let latestMs = 0;
    const spellings = new Set();
    active.forEach(({ collKey, bill }) => {
        byColl[collKey] = (byColl[collKey] || 0) + 1;
        const due = outstandingDue(bill);
        if (due > 0) open++;
        if (collKey === 'purchases') purchaseDue += due;
        else if (collKey === 'retailSales') retailDue += due;
        else wholesaleDue += due;
        const t = billDateOf(bill)?.getTime() || 0;
        if (t > latestMs) latestMs = t;
        if (typeof bill.customerName === 'string') spellings.add(bill.customerName);
    });
    const names = active.map(x => x.bill.customerName).filter(n => typeof n === 'string');
    const shown = [...partyDisplayNames(names).values()][0] || '';
    return {
        count: active.length,
        byColl,
        saleDue: round2(retailDue + wholesaleDue),
        retailDue: round2(retailDue),
        wholesaleDue: round2(wholesaleDue),
        purchaseDue: round2(purchaseDue),
        open,
        latest: latestMs ? isoDay(latestMs) : null,
        latestMs,
        spellings: [...spellings].sort(),
        name: shown
    };
}

function isoDay(ms) {
    const d = new Date(ms);
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/**
 * Which name stays (the owner's rule): the one with more bills; on a tie the more recent one. With `prefer`, the
 * name matching it stays when the counts are within CLOSE_COUNTS of each other.
 * @param {{key: string, count: number, latestMs: number, name: string}} a
 * @param {{key: string, count: number, latestMs: number, name: string}} b
 * @param {?RegExp} [prefer]
 * @returns {{to: 'a'|'b', why: string}}
 */
export function chooseDirection(a, b, prefer = null) {
    const big = Math.max(a.count, b.count);
    const close = big === 0 || Math.abs(a.count - b.count) <= CLOSE_COUNTS * big;
    if (prefer && close) {
        const pa = prefer.test(a.name);
        const pb = prefer.test(b.name);
        if (pa !== pb) return { to: pa ? 'a' : 'b', why: 'right spelling, bill counts within 20%' };
    }
    if (a.count !== b.count) return { to: a.count > b.count ? 'a' : 'b', why: 'more bills' };
    if (a.latestMs !== b.latestMs) return { to: a.latestMs > b.latestMs ? 'a' : 'b', why: 'same bills, more recent' };
    return { to: 'a', why: 'same bills and date' };
}

/**
 * The bills to rename from one party to another, as the app finds them (mergeStep: still under the old name and
 * not deleted), oldest first in the chunks of the app.
 * @param {Array<{collKey: string, id: string, bill: Object}>} items
 * @param {string} fromKey
 * @returns {Array<{collKey: string, id: string, bill: Object}>}
 */
export function mergeItems(items, fromKey) {
    return (items || []).filter(x => mergeStep(x.bill, fromKey) === 'rename');
}

/**
 * The two writes of one bill's rename, as renamePartyBills (www/js/firebase/repos/party-merge.js) makes them: the
 * bill's fields and its edit record (`edits/{n}`), or null when the bill is no longer to rename.
 * @param {?Object} fresh the bill as read in the transaction
 * @param {{fromKey: string, toName: string, reason: string, clientVersion: number, at: *}} opts
 * @returns {?{fields: Object, editId: string, edit: Object}}
 */
export function renameWrites(fresh, { fromKey, toName, reason, clientVersion, at }) {
    if (mergeStep(fresh, fromKey) !== 'rename') return null;
    const { fields, changes } = mergeUpdate(fresh, toName, clientVersion);
    return {
        fields,
        editId: String(fields.editCount),
        edit: editRecord({ n: fields.editCount, at, by: ADMIN_UID, byName: ADMIN_NAME, reason, changes })
    };
}

/**
 * The audit entry of one rename chunk, as AuditService.entry(PARTY_MERGE, …) and renamePartyBills write it.
 * @param {{from: string, to: string, total: number, due: number}} merge
 * @param {string[]} ids the bills this chunk renamed
 * @param {number} now
 * @returns {Object}
 */
export function auditEntry(merge, ids, now) {
    return {
        action: 'PARTY_MERGE',
        userId: ADMIN_UID,
        userName: ADMIN_NAME,
        userRole: 'owner',
        details: { from: merge.from, to: merge.to, total: merge.total, due: merge.due, bills: ids.length, ids: ids.join(',').slice(0, 400) },
        timestamp: now,
        date: new Date(now).toISOString()
    };
}

/**
 * The Dues list of the merge notice (the app sends the list open on Dues): the one where the name merged away has
 * its biggest due, else where most of its bills are.
 * @param {ReturnType<typeof partySummary>} from
 * @returns {{kind: string, due: number}}
 */
export function noticeList(from) {
    const lists = [
        { kind: 'retailSales', due: from.retailDue, n: from.byColl.retailSales || 0 },
        { kind: 'wholesaleSales', due: from.wholesaleDue, n: from.byColl.wholesaleSales || 0 },
        { kind: 'purchases', due: from.purchaseDue, n: from.byColl.purchases || 0 }
    ];
    const best = [...lists].sort((x, y) => (y.due - x.due) || (y.n - x.n))[0];
    return { kind: best.kind, due: best.due };
}

/**
 * What the minimum app version does to each kind of app (D-116, updateRequired), for the log before writing it.
 * @param {string} min
 * @param {number} clientVersion
 * @returns {Array<{app: string, blocked: boolean}>}
 */
export function gateTable(min, clientVersion) {
    const apps = [
        ['web app', null],
        ['dev APK 1.0.0-dev.20261216.1', formatVersion('1.0.0-dev.20261216.1')],
        ['APK 1.0.0-rc29', '1.0.0-rc29'],
        ['APK 1.0.0-rc30', '1.0.0-rc30'],
        ['APK 1.0.0-rc31', '1.0.0-rc31'],
        ['APK 1.0.0', '1.0.0']
    ];
    return apps.map(([app, installed]) => ({ app, blocked: updateRequired({ installed, minAppVersion: min, clientVersion }) }));
}

/**
 * The shop logo as stored (settings/app.receipt.logo): its size and whether the app can use it.
 * @param {*} receipt
 * @returns {{receipt: boolean, logo: boolean, width?: number, height?: number, bytes?: number, valid?: boolean, inkPercent?: number}}
 */
export function logoReport(receipt) {
    if (!receipt || typeof receipt !== 'object') return { receipt: false, logo: false };
    const raw = receipt.logo;
    if (!raw) return { receipt: true, logo: false };
    const valid = !!normalizeLogo(raw);
    const out = { receipt: true, logo: true, width: raw.width, height: raw.height, valid };
    try {
        const bytes = Buffer.from(String(raw.bits || ''), 'base64');
        let ink = 0;
        for (const b of bytes) for (let i = 0; i < 8; i++) ink += (b >> i) & 1;
        out.bytes = bytes.length;
        const dots = (Number(raw.width) || 0) * (Number(raw.height) || 0);
        if (dots > 0) out.inkPercent = Math.round((ink / dots) * 1000) / 10;
    } catch {
        // not base64: reported as invalid above
    }
    return out;
}
