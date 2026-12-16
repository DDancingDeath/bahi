/**
 * @fileoverview Money's month snapshots (monthStats): loading, rolling, rebuilding stale months and Build month history.
 * Methods of MoneyManager: modules/money.js spreads them in, so `this` is MoneyManager.
 * @module modules/money-month-snapshots
 */

import { AppState } from '../utils/state.js';
import { FirebaseService } from '../firebase/firestore-service.js';
import { UIManager } from '../ui/ui-manager.js';
import { t, tn } from '../i18n/index.js';
import { parseAnyBillDate, monthStart } from '../utils/dates.js';
import { historyLoadedFrom, isFullHistoryLoaded, ensureHistoryFrom, refreshOnDemandHistory } from '../utils/history-window.js';
import { moneySummary, netWorth, outstandingTotals } from '../utils/business-metrics.js';
import {
    buildSnapshot, monthsToRoll, monthBounds, monthKeysBetween, snapshotsFrom, staleToRebuild, outdatedOlderMonths, monthKeyOf, SNAPSHOT_ROLL_MS, keptWeeks
} from '../utils/month-snapshots.js';

export const MoneyMonthSnapshots = {
    async loadSnapshots() {
        if (this.snapshotsLoaded || !FirebaseService.loadMonthStats) return;
        const role = AppState.userRole;
        if (role !== 'owner' && role !== 'manager') return;
        this.snapshotsLoaded = true;
        this.listenSnapshots();
        try {
            this.snapshots = await FirebaseService.loadMonthStats(snapshotsFrom(Date.now()), 40);
            this.noteStaleSeen();
            await this.rollSnapshots();
            if (this.isOpen()) this.render();
        } catch (e) {
            console.error('Money: month snapshots failed:', e);
            this.snapshotsLoaded = false;
        }
    },

    /** When this device first saw each stale snapshot (its own clock; see staleToRebuild). */
    noteStaleSeen(seen = Date.now()) {
        Object.entries(this.snapshots || {}).forEach(([k, doc]) => {
            if (doc?.stale && !Number.isFinite(this.staleSeen[k])) this.staleSeen[k] = seen;
            if (!doc?.stale) delete this.staleSeen[k];
        });
    },

    /** Stale marks written by this device, and full history arriving (a rebuild can then run). */
    listenSnapshots() {
        if (this.listening || typeof window === 'undefined') return;
        this.listening = true;
        window.addEventListener('aadhat:monthstale', (e) => this.onMonthStale(e.detail));
        window.addEventListener('aadhat:historyextended', (e) => {
            if (e.detail?.from !== 0 || !this.snapshotsLoaded) return;
            this.rollSnapshots().then(() => { if (this.isOpen()) this.render(); })
                .catch(err => console.error('Money: rebuilding month snapshots failed:', err));
        });
    },

    onMonthStale({ months = [], at } = {}) {
        if (!this.snapshotsLoaded) return;
        const seen = Date.now();
        months.forEach(k => {
            this.snapshots[k] = { ...(this.snapshots[k] || { month: k }), stale: true, staleAt: at };
            this.staleSeen[k] = seen;
        });
        if (this.isOpen()) this.render();
    },

    /** Rolls the current / previous month and rebuilds stale older months (one run at a time). */
    rollSnapshots() {
        const run = (this.rollChain || Promise.resolve()).then(() => this.rollNow());
        this.rollChain = run.catch(() => {});
        return run;
    },

    /**
     * Owner/manager phones that load every expense write the shared month snapshots; a phone
     * that didn't load the personal expense rows (#98) would store them without, so it only reads.
     */
    writesSnapshots() {
        const role = AppState.userRole;
        return (role === 'owner' || role === 'manager') && !!FirebaseService.personalRowsLoaded?.();
    },

    /** Rebuilds the current / previous month snapshot from the loaded bills (≤ 2 writes, every 6 h). */
    async rollNow() {
        if (!this.writesSnapshots()) return;
        if (FirebaseService.dataFreshness?.() === 'cache') {
            // Cached bills may miss other phones' (#59): roll once the server confirmed them.
            this.rollAfterServer = this.rollAfterServer || FirebaseService.whenServerConfirmed().then(ok => {
                this.rollAfterServer = null;
                if (ok) this.rollSnapshots().catch(e => console.warn('Month snapshots not rolled:', e?.code || e));
            });
            return;
        }
        const now = Date.now();
        const keys = monthsToRoll(this.snapshots, { now, loadedFrom: isFullHistoryLoaded() ? 0 : historyLoadedFrom() });
        const docs = keys.map(k => this.snapshotFor(k, now)).filter(Boolean);
        if (docs.length) {
            docs.forEach(d => { this.snapshots[d.month] = d; delete this.staleSeen[d.month]; });
            await FirebaseService.saveMonthStats(docs);
        }
        await this.rebuildStale(now);
    },

    /**
     * Stale months before the previous one, rebuilt from the full history when it was read after
     * the stale mark was seen here (staleToRebuild), and months built by an older version
     * (outdatedOlderMonths): 1 read + 1 write each, no bill reads.
     * @returns {Promise<number>} snapshots written
     */
    async rebuildStale(now = Date.now()) {
        if (!isFullHistoryLoaded() || !FirebaseService.rebuildMonthStat) return 0;
        const fetchedAt = FirebaseService.getFullHistoryFetchedAt?.() || 0;
        let written = 0;
        for (const k of staleToRebuild(this.snapshots, { now, fetchedAt, seenAt: this.staleSeen })) {
            const doc = this.snapshotFor(k, now);
            if (!doc) continue;
            const res = await FirebaseService.rebuildMonthStat(doc, this.snapshots[k].staleAt);
            this.snapshots[k] = res.doc;
            if (res.status === 'newer') this.staleSeen[k] = Date.now();
            else delete this.staleSeen[k];
            if (res.status === 'written') written += 1;
        }
        // Built by an older version (SNAPSHOT_VERSION, e.g. #129's stock valuation): once, 1 read + 1 write each
        for (const k of FirebaseService.saveMonthStatGuarded ? outdatedOlderMonths(this.snapshots, now) : []) {
            const doc = this.snapshotFor(k, now);
            if (!doc) continue;
            const res = await FirebaseService.saveMonthStatGuarded(doc, null);
            this.snapshots[k] = res.doc;
            if (res.status === 'written') written += 1;
        }
        return written;
    },

    snapshotFor(month, now = Date.now()) {
        const b = monthBounds(month);
        const input = this.input(b.from);
        if (!input.base) return null;
        const m = moneySummary(input, { from: b.from, to: Math.min(b.to, now + 1) }, { detail: true });
        const doc = buildSnapshot(month, m, input, now);
        // F10: the current month keeps net worth as of this save (M15-SINCE); a month already over keeps the one it had
        const worth = b.from <= now && now < b.to ? this.worthForSnapshot(m, new Date(now)) : null;
        const kept = this.snapshots?.[month]?.m;
        if (worth !== null) Object.assign(doc.m, { W: Math.round(worth.worth), Wt: now, Wd: Math.round(worth.drawer) });
        else if (typeof kept?.W === 'number' && typeof kept?.Wt === 'number') Object.assign(doc.m, { W: kept.W, Wt: kept.Wt, ...(typeof kept.Wd === 'number' ? { Wd: kept.Wd } : {}) });
        // M15-WEEK (D-121): the weeks it kept, and this save's net worth for its week (same save, no read, no extra write)
        const weeks = keptWeeks(kept?.Ww, worth !== null ? { W: doc.m.W, Wt: now } : null);
        if (Object.keys(weeks).length) doc.m.Ww = weeks;
        return doc;
    },

    /**
     * M15 as Worth shows it now, for the snapshot, with the drawer term in it; null unless every term is known,
     * the drawer counted or open too (M2: a worth without the drawer would make "since" jump when a count
     * arrives), and the accounts may be read. Only from what Worth has already loaded: a snapshot save never costs a read.
     * @returns {?{worth: number, drawer: number}}
     */
    worthForSnapshot(m, now = new Date()) {
        if (!this.canSeeAccounts() || m.stockNow === null || m.stockNow === undefined) return null;
        const accounts = this.accountsTotal(now, { peek: true });
        const drawer = this.drawerNow(now, { peek: true });
        if (accounts === null || !drawer || !(drawer.state === 'counted' || drawer.state === 'open') || typeof drawer.amount !== 'number') return null;
        const dues = outstandingTotals({ purchases: AppState.purchaseHistory, wholesaleSales: AppState.salesHistory, retailSales: AppState.retailSalesHistory });
        const cfg = this.cfg();
        const worth = netWorth({ stock: m.stockNow, receivable: dues.receivable.total, payable: dues.payable.total, accounts, drawer: drawer.amount }, cfg);
        return worth === null ? null : { worth, drawer: cfg.netWorthTerms.includes('drawer') ? drawer.amount : 0 };
    },

    /**
     * F10: Worth has every term now, but this month's snapshot has no net worth from the last 6 h
     * (the roll runs as Money opens, before Worth has read the accounts): the current month again,
     * 1 write, no read.
     */
    keepWorth(now = Date.now()) {
        // As rollNow: never a shared snapshot from cached bills that may miss other phones' (#59)
        if (this.worthKeeping || !this.snapshotsLoaded || !this.writesSnapshots() || FirebaseService.dataFreshness?.() === 'cache') return;
        const k = monthKeyOf(now);
        const cur = this.snapshots?.[k];
        if (!cur || (typeof cur.m?.Wt === 'number' && now - cur.m.Wt < SNAPSHOT_ROLL_MS)) return;
        const doc = this.snapshotFor(k, now);
        if (typeof doc?.m?.W !== 'number' || doc.m.Wt !== now) return;
        this.worthKeeping = true;
        this.snapshots[k] = doc;
        Promise.resolve(FirebaseService.saveMonthStats([doc]))
            .catch(e => console.warn('Month snapshot net worth not saved:', e?.code || e))
            .finally(() => { this.worthKeeping = false; });
    },

    /** Owner/manager: load all bills once and write one snapshot per month. */
    async buildHistory() {
        if (this.building || !this.writesSnapshots()) return;
        this.building = true;
        this.render();
        try {
            const ok = await ensureHistoryFrom(null);
            if (!ok) throw new Error('full history not loaded');
            // Bills read before a stale mark was seen may miss the change behind it: read them again.
            const seen = Object.values(this.staleSeen).filter(Number.isFinite);
            if (seen.length && !((FirebaseService.getFullHistoryFetchedAt?.() || 0) > Math.max(...seen))) await refreshOnDemandHistory();
            const all = [...(AppState.purchaseHistory || []), ...(AppState.salesHistory || []), ...(AppState.retailSalesHistory || [])]
                .map(b => parseAnyBillDate(b.timestamp ?? b.date)?.getTime()).filter(Number.isFinite);
            const now = Date.now();
            const fetchedAt = FirebaseService.getFullHistoryFetchedAt?.() || 0;
            const prevFrom = monthStart(now, -1).getTime();
            const floor = monthBounds(snapshotsFrom(now)).from;
            // Months a stale mark can reach (read back, older than the two rolled ones) are written guarded.
            const markable = (k) => { const f = monthBounds(k).from; return f >= floor && f < prevFrom; };
            const docs = monthKeysBetween(Math.min(...all, now), now + 1).map(k => this.snapshotFor(k, now)).filter(Boolean);
            const plain = docs.filter(x => !markable(x.month));
            plain.forEach(x => { this.snapshots[x.month] = x; delete this.staleSeen[x.month]; });
            await FirebaseService.saveMonthStats(plain);
            const results = await Promise.all(docs.filter(x => markable(x.month)).map(x => {
                const known = this.snapshots[x.month];
                const handled = known?.stale && fetchedAt > this.staleSeen[x.month] ? { staleAt: known.staleAt } : null;
                return FirebaseService.saveMonthStatGuarded(x, handled).then(res => ({ res, known }));
            }));
            let written = plain.length;
            results.forEach(({ res, known }) => {
                const k = res.doc.month;
                this.snapshots[k] = res.doc;
                if (res.status === 'written') {
                    delete this.staleSeen[k];
                    written += 1;
                } else if (!Number.isFinite(this.staleSeen[k]) || res.doc.staleAt !== known?.staleAt) {
                    this.staleSeen[k] = Date.now();
                }
            });
            // M5: the rate history's month carried over from the old app, with this app's bills since the cut (owner)
            if (AppState.userRole === 'owner') {
                try {
                    const { RateTrendsManager } = await import('./rate-trends.js');
                    await RateTrendsManager.rebuildCarriedMonth();
                } catch (e) {
                    console.warn('Money: rebuilding the carried rate month failed:', e?.code || e?.message || e);
                }
            }
            UIManager.showToast(tn('msg.money.history_built', written), 'success');
        } catch (e) {
            console.error('Money: building month history failed:', e);
            UIManager.showToast(t('msg.money.could_not_load'));
        } finally {
            this.building = false;
            this.render();
        }
    }
};
