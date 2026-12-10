/**
 * @fileoverview Money › Worth (M15) and the shared bank, savings and other accounts (#74).
 * Methods of MoneyManager: modules/money.js spreads them in, so `this` is MoneyManager.
 * @module modules/money-worth-accounts
 */

import { AppState } from '../utils/state.js';
import { Helpers } from '../utils/helpers.js';
import { saveFailedText, safeSetItem } from '../utils/storage-full.js';
import { FirebaseService } from '../firebase/firestore-service.js';
import { UIManager } from '../ui/ui-manager.js';
import { t, tn, getLang } from '../i18n/index.js';
import { formatMonth, formatDay, monthStart, parseLocalDate, toLocalISODate, rangeChunks } from '../utils/dates.js';
import {
    outstandingTotals, netWorth, accountsTotal, accountsList, accountEntry, accountsFromPhone, MAX_WORTH_ACCOUNTS,
    DRAWER_MAX_AGE_DAYS, oldAccounts, accountAgeDays, bankBook, bookBoundary, bookAdjustment, MAX_BANK_ADJUSTMENTS, upiBook
} from '../utils/business-metrics.js';
import { ensureHistoryFrom } from '../utils/history-window.js';
import { moneyText } from '../utils/money.js';
import { monthKeyOf, worthSince, worthSeries } from '../utils/month-snapshots.js';
import { worthTakeaways } from '../utils/takeaways.js';
import { canEditWorthAccounts, canReadWorthAccounts } from '../utils/role-access.js';
import { moneyHtml, emptyState } from '../ui/components.js';
import { icon } from '../ui/icons.js';
import { warningHtml, warningNotesHtml } from '../ui/disclosure.js';
import { doubtfulRatesNoticeHtml } from '../ui/doubtful-rates.js';
import { esc, TM, SESSION_TTL_MS, takeawayTipHtml } from './money-view.js';

const ACCOUNTS_KEY = 'financeCustomAccounts';

/** A bank book's failed bill load is asked again after this long. */
const BOOK_RETRY_MS = 60 * 1000;

export const MoneyWorthAccounts = {
    /**
     * The shared accounts (#74, settings/accounts): read again each time Money opens
     * (`stale`), kept in step with this phone's own saves. null until first known.
     */
    accounts() {
        if (!this.canSeeAccounts()) return null;
        const s = this.sharedAccounts;
        if (s.state === 'idle' || (s.stale && s.state !== 'loading') || (s.state === 'error' && Date.now() - s.at >= SESSION_TTL_MS)) this.loadAccounts();
        return this.sharedAccounts.list;
    },

    loadAccounts() {
        const prev = this.sharedAccounts;
        const edits = this.accountEdits;
        this.sharedAccounts = { ...prev, state: prev.map ? 'ready' : 'loading', stale: false, at: Date.now() };
        return Promise.resolve(FirebaseService.loadWorthAccounts?.()).then(map => {
            // A save made on this phone meanwhile is already in the list; this read may predate it.
            if (this.accountEdits === edits) this.sharedAccounts = { state: 'ready', stale: false, at: Date.now(), map: map || {}, list: accountsList(map) };
            if (this.isOpen()) this.render();
        }).catch(e => {
            console.error('Money: loading accounts failed:', e);
            const cur = this.sharedAccounts;
            this.sharedAccounts = { ...cur, state: cur.map ? 'ready' : 'error', at: Date.now() };
            if (this.isOpen()) this.render();
        });
    },

    /** Accounts saved on this phone before #74, offered to the owner once the shared list is empty. */
    phoneAccounts() {
        try {
            const list = JSON.parse(localStorage.getItem(ACCOUNTS_KEY) || '[]');
            return Array.isArray(list) ? list : [];
        } catch { return []; }
    },

    /** `peek`: only what is already loaded (null otherwise), never a read (F10's snapshot). */
    accountsTotal(now = new Date(), { peek = false } = {}) {
        return this.accountsNow(now, { peek })?.total ?? null;
    },

    /**
     * BANK-4: the running bank book of a "Bank, with UPI" account; { state: 'loading' } while the bills since
     * its opening are being loaded; null for other accounts.
     */
    bookOf(a, now = new Date(), { peek = false } = {}) {
        if (!a?.book) return null;
        const from = bookBoundary(a.asOf, a.at);
        if (from === null) return null;
        if (!this.covered(from)) {
            if (peek) return { state: 'loading' };
            this.bookHistoryAsked = this.bookHistoryAsked || {};
            const asked = this.bookHistoryAsked[from];
            // Asked once; a failed load (offline, or the window not extended) is asked again after a minute
            if (!asked || (asked.failed && Date.now() - asked.at >= BOOK_RETRY_MS)) {
                this.bookHistoryAsked[from] = { at: Date.now(), failed: false };
                const failed = () => { this.bookHistoryAsked[from] = { at: Date.now(), failed: true }; };
                ensureHistoryFrom(new Date(from)).then(ok => {
                    if (ok === false) failed();
                    if (this.isOpen()) this.render();
                }).catch(e => {
                    failed();
                    console.error('Money: loading bills for the bank book failed:', e);
                });
            }
            return { state: 'loading' };
        }
        const end = now.getTime();
        // Dues paid on bills from before the opening are only in the cash sessions' legs: all of them, in pieces
        const parts = rangeChunks(from, end + 1).map(r => this.sessions(r, null, { peek }));
        if (parts.some(p => p.complete === false)) return { state: 'loading' };
        const src = {
            wholesaleSales: AppState.salesHistory, retailSales: AppState.retailSalesHistory, purchases: AppState.purchaseHistory,
            expenses: AppState.expensesHistory, withdrawals: AppState.withdrawalsHistory, sessions: parts.flatMap(p => p.list)
        };
        // BANK-UPI (D-073): online money goes to one book only, so two "Bank, with UPI" accounts never count it twice
        const book = bankBook(a, src, end, { online: a.id === upiBook(this.sharedAccounts.list).id });
        return book ? { state: 'ready', ...book } : null;
    },

    /** The accounts with each bank book at its running balance; total null while one is not known yet. */
    accountsNow(now = new Date(), { peek = false } = {}) {
        const s = this.sharedAccounts;
        const list = peek ? (this.canSeeAccounts() && s.state === 'ready' && !s.stale ? s.list : null) : this.accounts();
        if (!list) return null;
        let loading = false;
        const out = list.map(a => {
            const b = this.bookOf(a, now, { peek });
            if (!b) return a;
            if (b.state !== 'ready') { loading = true; return { ...a, ledger: null }; }
            return { ...a, balance: b.balance, ledger: b };
        });
        return { list: out, total: loading ? null : accountsTotal(out) };
    },

    canEditAccounts() {
        return canEditWorthAccounts(AppState.userRole, AppState.settings?.roleAccess);
    },

    /** Bank balances are for the owner and managers with Money on (firestore.rules); members never read them. */
    canSeeAccounts() {
        return canReadWorthAccounts(AppState.userRole, AppState.settings?.roleAccess);
    },

    /** Applies one change to the shared list here at once; the write goes on in the background. */
    setLocalAccount(id, entry) {
        const map = { ...(this.sharedAccounts.map || {}) };
        if (entry) map[id] = entry; else delete map[id];
        this.accountEdits += 1;
        this.sharedAccounts = { ...this.sharedAccounts, map, list: accountsList(map) };
    },

    accountWriteFailed(e) {
        console.error('Money: saving accounts failed:', e);
        UIManager.showToast(saveFailedText(e, t('msg.money.accounts_not_saved')), 'error');
        this.loadAccounts();
    },

    /** F16: "＋ Add account" opens an empty form; a second tap closes it. */
    toggleAccountForm() {
        const f = document.getElementById('moneyAccForm');
        if (!f) return;
        const open = f.hidden || !!this.editingAccount;
        this.fillAccountForm(null);
        f.hidden = !open;
        if (open) this.openAccountsBox();
        if (open) document.getElementById('moneyAccName')?.focus?.();
    },

    /** Tap an account: the form opens with its values and today's date, to update it (or remove it). */
    editAccount(id) {
        const a = (this.sharedAccounts.list || []).find(x => x.id === id);
        const f = document.getElementById('moneyAccForm');
        if (!a || !f || !this.canEditAccounts() || this.sharedAccounts.state !== 'ready') return;
        this.fillAccountForm(a);
        f.hidden = false;
        this.openAccountsBox();
        document.getElementById('moneyAccBalance')?.focus?.();
    },

    /** The accounts list and its form sit behind a tap (D-050): opened when the form is needed. */
    openAccountsBox(scroll = false) {
        const box = document.getElementById('moneyAccountsBox');
        if (!box) return;
        box.open = true;
        if (scroll) box.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
    },

    fillAccountForm(a, { adjust = null } = {}) {
        this.editingAccount = a ? a.id : null;
        this.adjustingAccount = adjust !== null && a ? a.id : null;
        const set = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
        set('moneyAccName', a ? a.name : '');
        set('moneyAccBalance', adjust !== null ? String(adjust) : a ? String(a.balance) : '');
        set('moneyAccType', a?.book ? 'book' : a?.type === 'liability' ? 'liability' : 'asset');
        // "Adjust balance" (BANK-3) asks only the balance and its day
        ['moneyAccName', 'moneyAccType'].forEach(id => { const el = document.getElementById(id); if (el) el.hidden = this.adjustingAccount !== null; });
        const today = toLocalISODate(new Date());
        const d = document.getElementById('moneyAccDate');
        // A bank book keeps its opening day (BANK-1); other balances are renewed for today (ACC-ASOF)
        if (d) { d.max = today; d.value = a?.book && adjust === null && a.asOf ? a.asOf : today; }
        const rm = document.getElementById('moneyAccRemove');
        if (rm) rm.hidden = !a || this.adjustingAccount !== null;
    },

    closeAccountForm() {
        const f = document.getElementById('moneyAccForm');
        if (f) f.hidden = true;
        this.fillAccountForm(null);
    },

    saveAccount() {
        if (!this.canEditAccounts() || this.sharedAccounts.state !== 'ready') return;
        if (this.adjustingAccount) return this.saveAdjustment();
        const today = toLocalISODate(new Date());
        const type = document.getElementById('moneyAccType')?.value;
        const asOf = document.getElementById('moneyAccDate')?.value || today;
        const editing = this.editingAccount && this.sharedAccounts.map?.[this.editingAccount] ? this.editingAccount : null;
        const before = editing ? this.sharedAccounts.map[editing] : null;
        const e = accountEntry({
            name: document.getElementById('moneyAccName')?.value, balance: document.getElementById('moneyAccBalance')?.value, asOf,
            type: type === 'liability' ? 'liability' : 'asset', book: type === 'book', adj: before?.adj, upi: before?.upi === true
        }, today);
        if (!e) { UIManager.showToast(t('msg.common.enter_valid_amount'), 'error'); return; }
        // BANK-1: the opening keeps its save time while its day and balance are unchanged; a new one for today is now
        const kept = before && before.asOf === asOf && before.balance === e.entry.balance && typeof before.at === 'number' ? before.at : null;
        if (e.entry.book && kept !== null) e.entry.at = kept;
        else if (e.entry.book && asOf === today) e.entry.at = Date.now();
        const was = this.sharedAccounts.map?.[e.id];
        const renamed = editing && editing !== e.id ? editing : null;
        if (renamed && was) { UIManager.showToast(t('msg.money.account_exists'), 'error'); return; }
        if (!was && !renamed && (this.sharedAccounts.list || []).length >= MAX_WORTH_ACCOUNTS) {
            UIManager.showToast(t('msg.money.accounts_full', { n: MAX_WORTH_ACCOUNTS }), 'error');
            return;
        }
        this.closeAccountForm();
        if (was && JSON.stringify(was) === JSON.stringify(e.entry)) return;
        this.setLocalAccount(e.id, e.entry);
        Promise.resolve(FirebaseService.saveWorthAccount(e.id, e.entry)).catch(err => this.accountWriteFailed(err));
        // A new name is a new account (its id is the name's): the old one goes, so nothing counts twice.
        if (renamed && this.sharedAccounts.map?.[renamed]) {
            this.setLocalAccount(renamed, null);
            Promise.resolve(FirebaseService.removeWorthAccount(renamed)).catch(err => this.accountWriteFailed(err));
        }
        this.render();
    },

    /** BANK-UPI (D-073): marks the book online money goes to; the other books lose the mark. */
    setUpiAccount(id) {
        const map = this.sharedAccounts.map || {};
        if (!this.canEditAccounts() || this.sharedAccounts.state !== 'ready' || !map[id]?.book) return;
        Object.entries(map).forEach(([key, a]) => {
            if (!a?.book) return;
            const want = key === id;
            if ((a.upi === true) === want) return;
            const entry = { ...a };
            if (want) entry.upi = true; else delete entry.upi;
            this.setLocalAccount(key, entry);
            Promise.resolve(FirebaseService.saveWorthAccount(key, entry)).catch(err => this.accountWriteFailed(err));
        });
        this.render();
    },

    /** BANK-3: "Adjust balance" adds a dated entry to the book; the opening and earlier entries stay. */
    saveAdjustment() {
        const id = this.adjustingAccount;
        const a = this.sharedAccounts.map?.[id];
        const today = toLocalISODate(new Date());
        const r = a ? bookAdjustment(a, document.getElementById('moneyAccBalance')?.value, document.getElementById('moneyAccDate')?.value || today, { today, now: Date.now() }) : { error: 'invalid' };
        if (r.error) {
            UIManager.showToast(t(r.error === 'before' ? 'msg.money.book_adjust_before_opening' : 'msg.common.enter_valid_amount'), 'error');
            return;
        }
        const adj = /** @type {{d: string, b: number, t?: number}} */ (r.adj);
        const list = [...(Array.isArray(a.adj) ? a.adj : []), adj];
        const entry = { ...a, adj: list.slice(-MAX_BANK_ADJUSTMENTS) };
        this.closeAccountForm();
        this.setLocalAccount(id, entry);
        const write = list.length > MAX_BANK_ADJUSTMENTS ? FirebaseService.saveWorthAccount(id, entry) : FirebaseService.addWorthAdjustment(id, adj);
        Promise.resolve(write).catch(err => this.accountWriteFailed(err));
        this.render();
    },

    /** BANK-4: a bank book's money in and out since its opening, newest first, each with the balance after it. */
    openBook(id, now = new Date()) {
        const a = (this.sharedAccounts.list || []).find(x => x.id === id);
        const book = a ? this.bookOf(a, now) : null;
        if (!book || book.state !== 'ready') return Promise.resolve(false);
        const lang = getLang();
        const day = (ms) => formatDay(ms, { lang, year: false });
        // Per entry: who (or what), then "8 Dec · Sale"; ± and the balance after it (a bill row opens the bill)
        const cell = (title, meta) => `<td><span class="lh-cust">${esc(title)}</span><span class="row-meta">${esc(meta)}</span></td>`;
        const rows = book.rows.slice().reverse().map(r => {
            const label = t(`ui.money.book_${r.kind}`);
            const meta = [day(r.t), r.party || r.note ? label : ''].filter(Boolean).join(' · ');
            const tap = r.billId ? ` role="button" tabindex="0" data-onclick="money.openBookBill('${Helpers.escapeJsAttr(String(r.billId))}')"` : '';
            return `<tr${tap}>${cell(r.party || r.note || label, meta)}`
                + `<td class="num">${esc(moneyText(r.amount, 'signed'))}</td><td class="num">${moneyHtml(r.balance, TM)}</td></tr>`;
        }).join('')
            + `<tr>${cell(t('ui.money.book_opening'), formatDay(parseLocalDate(book.opening.day), { lang, year: false }))}<td></td><td class="num">${moneyHtml(book.opening.balance, TM)}</td></tr>`;
        const edit = this.canEditAccounts();
        const actions = edit ? `<div class="row-actions"><button type="button" class="btn btn-tonal btn-sm" data-onclick="money.adjustBook('${Helpers.escapeJsAttr(id)}')">${esc(t('ui.money.book_adjust_btn'))}</button>`
            + `<button type="button" class="btn btn-ghost btn-sm" data-onclick="money.editBook('${Helpers.escapeJsAttr(id)}')">${esc(t('ui.money.book_edit'))}</button></div>` : '';
        const html = `<div class="hero-num" data-metric="BANK-4">${moneyHtml(book.balance, TM)}</div>${actions}`
            + `<table class="table bank-book" data-book="${esc(id)}"><thead><tr><th scope="col">${esc(t('ui.money.book_col_what'))}</th>`
            + `<th scope="col" class="num">±</th><th scope="col" class="num">${esc(t('ui.money.book_col_balance'))}</th></tr></thead><tbody>${rows}</tbody></table>`;
        return UIManager.showModalWithHtml(html, a.name);
    },

    adjustBook(id, now = new Date()) {
        const a = (this.sharedAccounts.list || []).find(x => x.id === id);
        const book = a ? this.bookOf(a, now) : null;
        const f = document.getElementById('moneyAccForm');
        if (!book || book.state !== 'ready' || !f || !this.canEditAccounts()) return;
        UIManager.closeModal?.();
        this.fillAccountForm(a, { adjust: book.balance });
        f.hidden = false;
        this.openAccountsBox();
        document.getElementById('moneyAccBalance')?.focus?.();
    },

    editBook(id) {
        UIManager.closeModal?.();
        this.editAccount(id);
    },

    /** A bill row of the bank book opens that bill. */
    openBookBill(billId) {
        const type = [['salesHistory', 'wholesale'], ['retailSalesHistory', 'retail'], ['purchaseHistory', 'purchase']]
            .find(([k]) => (AppState[k] || []).some(b => String(b?.id) === String(billId)))?.[1];
        if (!type) return;
        UIManager.closeModal?.();
        window.app?.history?.viewBill?.(`id:${billId}`, type);
    },

    removeAccount(id = this.editingAccount) {
        if (!id || !this.canEditAccounts() || this.sharedAccounts.state !== 'ready' || !this.sharedAccounts.map?.[id]) return;
        if (this.editingAccount === id) this.closeAccountForm();
        this.setLocalAccount(id, null);
        Promise.resolve(FirebaseService.removeWorthAccount(id)).catch(err => this.accountWriteFailed(err));
        this.render();
    },

    /**
     * Owner, one tap: this phone's old accounts become the shared list (only while it is
     * empty). Accounts that can't be moved stay on the phone, and the owner is told.
     */
    useThisPhonesAccounts() {
        const { map, skipped } = accountsFromPhone(this.phoneAccounts());
        if (AppState.userRole !== 'owner' || !Object.keys(map).length) return;
        return Helpers.runExclusive('money-accounts-move', '#moneyAccountsMove button', async () => {
            try {
                const done = await FirebaseService.useAccountsForAllPhones(map);
                if (done && skipped.length) {
                    safeSetItem(ACCOUNTS_KEY, JSON.stringify(skipped));
                    UIManager.showToast(tn('msg.money.accounts_moved_some', skipped.length), 'warning');
                } else if (done) {
                    try { localStorage.removeItem(ACCOUNTS_KEY); } catch { /* storage blocked */ }
                    UIManager.showToast(t('msg.money.accounts_moved'), 'success');
                } else {
                    UIManager.showToast(t('msg.money.accounts_already_shared'), 'info');
                }
            } catch (e) {
                console.error('Money: moving accounts failed:', e);
                UIManager.showToast(saveFailedText(e, t('msg.money.accounts_not_saved')), 'error');
            }
            await this.loadAccounts();
        });
    },

    renderWorth({ m, now }) {
        const dues = outstandingTotals({ purchases: AppState.purchaseHistory, wholesaleSales: AppState.salesHistory, retailSales: AppState.retailSalesHistory });
        const stock = m.stockNow;
        const drawer = this.drawerNow(now);
        const drawerKnown = drawer.state === 'counted' || drawer.state === 'open';
        const seeAccounts = this.canSeeAccounts();
        const cfg = seeAccounts ? this.cfg() : { ...this.cfg(), netWorthTerms: this.cfg().netWorthTerms.filter(x => x !== 'accounts') };
        const now2 = this.accountsNow(now);
        const accounts = seeAccounts ? (now2?.total ?? null) : 0;
        const worth = netWorth({ stock, receivable: dues.receivable.total, payable: dues.payable.total, accounts, drawer: drawer.amount }, cfg);
        const seeStock = this.can('stockValue');
        if (worth !== null && seeAccounts) this.keepWorth(now.getTime());
        this.html('moneyWorthValue', seeStock ? moneyHtml(worth, TM) : '—');
        const sinceLabel = formatMonth(monthStart(now, -12), { lang: getLang() });
        // F10: net worth now against the one saved with last month's snapshot (owner and managers who see the accounts)
        const since = seeStock && seeAccounts ? worthSince(this.snapshots[monthKeyOf(monthStart(now, -1).getTime())], worth, { drawerKnown: drawerKnown || !cfg.netWorthTerms.includes('drawer') }) : null;
        const sinceHtml = since ? `<span class="ins-cmp ins-cmp-${since.diff > 0 ? 'up' : since.diff < 0 ? 'down' : 'same'}" data-metric="M15-SINCE">${since.diff > 0 ? '▲' : since.diff < 0 ? '▼' : '＝'} `
            + `${esc(t('ui.money.worth_since', { amount: moneyText(since.amount), day: formatDay(since.from, { lang: getLang(), year: false }) }))}</span>` : '';
        // One line under the headline (D-050): "▲ ₹x since 1 Dec"
        this.html('moneyWorthCompare', seeStock && Number.isFinite(stock) ? sinceHtml : '');
        this.html('moneyWorthTakeaway', seeStock ? takeawayTipHtml(worthTakeaways({ worth, change: null, receivable: dues.receivable.total, sinceLabel, accountsKnown: accounts !== null || !cfg.netWorthTerms.includes('accounts') })) : '');
        const drawerWhy = drawerKnown ? '' : t(`ui.money.drawer_${drawer.state}`, { days: DRAWER_MAX_AGE_DAYS });
        this.html('moneyWorthCaveats', warningNotesHtml('money-worth', 'moneyWorthWarn', [(seeStock && worth !== null && cfg.netWorthTerms.includes('drawer') && !drawerKnown
            ? `<div class="notice warn ins-caveat">${icon('triangle', 'i-sm')}<span class="grow"><span class="sr-only">⚠ </span>${esc(t('ui.money.worth_no_drawer', { why: drawerWhy }))}</span></div>` : ''),
            seeStock ? doubtfulRatesNoticeHtml(['purchase']) : '']));
        // A row's › opens its home page (Stock, Dues, Today › Cash); the page's name is its label
        const go = (link) => {
            const name = t(`ui.money.home_${link.replace(/-/g, '_')}`);
            return `<button type="button" class="btn btn-ghost btn-icon btn-sm" data-go="${esc(link)}" aria-label="${esc(name)}" title="${esc(name)}">${icon('chevR', 'i-sm')}</button>`;
        };
        const term = (label, value, link, ref) => `<div class="row ins-line"><span class="row-main">${esc(t(label))}</span><span class="row-trail"><span class="row-amt"${ref ? ` data-metric-ref="${ref}"` : ''}>${moneyHtml(value, TM)}</span> ${go(link)}</span></div>`;
        // C9 not known (loading, not loaded, no count in 30 days): "—" and why, never ₹0 (#92).
        // F1/F3: while today's drawer is open it is the expected cash now (C7), the last count under it.
        const countedOn = drawer.date ? t('ui.money.drawer_counted_on', { day: formatDay(parseLocalDate(drawer.date), { lang: getLang(), year: false }) }) : t('ui.money.drawer_now');
        const drawerMeta = drawer.state === 'open' ? countedOn : drawerKnown ? '' : drawerWhy;
        const drawerRow = `<div class="row ins-line" data-drawer="${esc(drawer.state)}"><span class="row-main"><span class="row-title">${esc(t(drawer.state === 'open' ? 'ui.money.drawer_cash' : drawerKnown ? 'ui.money.drawer_last' : 'ui.money.drawer_cash'))}</span>`
            + `${drawerMeta ? `<span class="row-meta">${esc(drawerMeta)}</span>` : ''}</span>`
            + `<span class="row-trail"><span class="row-amt" data-metric-ref="${drawer.state === 'open' ? 'C7' : 'C9'}">${drawerKnown ? moneyHtml(drawer.amount, TM) : '—'}</span> ${go('cash-management')}</span></div>`;
        // The accounts' total (bank books at their running balance); tap for the list (D-050).
        // "Bank / UPI" only when every entry is a bank book; money lent, owed or anything else makes it "Other money" (D-095)
        const accList = now2?.list || [];
        const bankOnly = accList.length > 0 && accList.every(a => a.book);
        const accLabel = t(bankOnly ? 'ui.money.bank_upi' : 'ui.money.bank_accounts');
        const accountsRow = `<div class="row ins-line"><span class="row-main">${esc(accLabel)}</span><span class="row-trail"><span class="row-amt" data-input>${moneyHtml(accounts, TM)}</span> `
            + `<button type="button" class="btn btn-ghost btn-icon btn-sm" data-open-accounts aria-label="${esc(t('ui.money.other_accounts'))}" title="${esc(t('ui.money.other_accounts'))}">${icon('chevR', 'i-sm')}</button></span></div>`;
        const accountsNote = !seeAccounts && this.cfg().netWorthTerms.includes('accounts')
            ? `<div class="row ins-line"><span class="row-main">${esc(t('ui.money.other_accounts'))}</span><span class="row-meta">${esc(t('ui.money.accounts_owner_manager'))}</span></div>` : '';
        this.html('moneyWorthTerms',
            (seeStock && cfg.netWorthTerms.includes('stock') ? term('ui.money.stock_value', stock, 'stock', 'S4') : '')
            + (cfg.netWorthTerms.includes('receivable') ? term('ui.money.to_receive', dues.receivable.total, 'due', 'O4') : '')
            + (cfg.netWorthTerms.includes('drawer') ? drawerRow : '')
            + (cfg.netWorthTerms.includes('accounts') ? accountsRow : accountsNote)
            + term('ui.money.to_pay', -dues.payable.total, 'due', 'O3'));
        // Net worth over time (M15-TREND): a line from the month snapshots' net worth to now, once there are two points
        // Only for those who see the accounts: the snapshots' net worth counts them (as M15-SINCE)
        const series = seeStock && seeAccounts ? worthSeries(this.snapshots, worth, now.getTime()) : [];
        const trend = document.getElementById('moneyWorthTrend');
        if (trend) trend.hidden = series.length < 2;
        if (series.length >= 2) this.chart('worth').setData({ points: series.map(p => ({ ...p, values: { worth: p.value } })), now: now.getTime() });
        const list = now2 ? now2.list : null;
        const state = this.sharedAccounts.state;
        const edit = this.canEditAccounts();
        const lang = getLang();
        const accIcon = (a) => (a.type === 'liability' ? icon('coins', 'i-sm') : icon('building', 'i-sm'));
        const old = list ? oldAccounts(list.filter(a => !a.book), now) : [];
        const asOfText = (a) => (a.asOf ? t('ui.money.acc_as_of', { day: formatDay(parseLocalDate(a.asOf), { lang, year: false }) }) : t('ui.money.acc_no_date'));
        const accRow = (a) => {
            if (a.book) {
                // BANK-4: the running balance; tap for its money in and out
                const meta = t('ui.money.book_from', { day: formatDay(parseLocalDate(a.asOf), { lang, year: false }) });
                return `<button type="button" class="row" data-acc-id="${esc(a.id)}" data-book-row data-onclick="money.openBook('${Helpers.escapeJsAttr(a.id)}')" aria-label="${esc(a.name)}">`
                    + `<span class="lead-icon">${icon('wallet', 'i-sm')}</span><span class="row-main"><span class="row-title">${esc(a.name)}</span><span class="row-meta" data-acc-asof>${esc(meta)}</span></span>`
                    + `<span class="row-trail"><span class="row-amt" data-metric-ref="BANK-4">${a.ledger ? moneyHtml(a.balance, TM) : '—'}</span> ${icon('chevR', 'i-sm')}</span></button>`;
            }
            const main = `<span class="lead-icon">${accIcon(a)}</span><span class="row-main"><span class="row-title">${esc(a.name)}</span>`
                + `<span class="row-meta" data-acc-asof>${esc(asOfText(a))}</span></span>`
                + `<span class="row-trail"><span class="row-amt">${a.type === 'liability' ? '−' : ''}${moneyHtml(a.balance, TM)}</span>${edit ? ` ${icon('chevR', 'i-sm')}` : ''}</span>`;
            return edit
                ? `<button type="button" class="row" data-acc-id="${esc(a.id)}" data-onclick="money.editAccount('${Helpers.escapeJsAttr(a.id)}')" aria-label="${esc(t('ui.money.acc_update', { name: a.name }))}">${main}</button>`
                : `<div class="row" data-acc-id="${esc(a.id)}">${main}</div>`;
        };
        this.html('moneyAccounts', !seeAccounts
            ? `<p class="empty">${esc(t('ui.money.accounts_owner_manager'))}</p>`
            : !list
                ? `<p class="empty">${esc(t(state === 'error' ? 'ui.money.accounts_not_loaded' : 'ui.money.accounts_loading'))}</p>`
                : list.length
                    ? list.map(accRow).join('')
                    : emptyState({ icon: 'card', title: t('ui.money.no_accounts') }));
        // BANK-UPI (D-073): with more than one "Bank, with UPI", one line says (and lets the owner choose) where online money goes
        const upi = list ? upiBook(list) : null;
        const books = list ? list.filter(a => a.book) : [];
        this.html('moneyUpiChoice', seeAccounts && upi && upi.books > 1
            ? `<div class="row ins-line${upi.choose ? ' tone-warn' : ''}" data-upi-choice><span class="row-main">${esc(t('ui.money.upi_goes_to'))}</span>`
                + (edit && state === 'ready'
                    ? `<select class="input" aria-label="${esc(t('ui.money.upi_goes_to'))}" data-onchange="money.setUpiAccount(this.value)">${upi.choose ? '<option value="" selected disabled>—</option>' : ''}${books.map(a => `<option value="${esc(a.id)}"${!upi.choose && a.id === upi.id ? ' selected' : ''}>${esc(a.name)}</option>`).join('')}</select>`
                    : `<span class="row-amt">${esc(books.find(a => a.id === upi.id)?.name || '')}</span>`)
                + '</div>'
            : '');
        // F1: a gentle, closed nudge when a balance is over a week old (or has no date)
        const oldest = old.reduce((a, x) => Math.max(a, accountAgeDays(x.asOf, now) ?? Infinity), 0);
        this.html('moneyAccountsNudge', seeAccounts && old.length ? warningHtml({
            key: 'money-accounts-old', id: 'moneyAccOld',
            summary: esc(Number.isFinite(oldest) ? tn('ui.money.acc_old', old.length, { days: oldest }) : tn('ui.money.acc_old_undated', old.length)),
            body: `<p class="ins-caveat">${esc(t(edit ? 'ui.money.acc_old_fix' : 'ui.money.acc_old_ask'))}</p>`
        }) : '');
        const canAdd = edit && state === 'ready';
        const add = document.getElementById('moneyAccAdd');
        if (add) add.hidden = !canAdd;
        const form = document.getElementById('moneyAccForm');
        if (form && !canAdd) { form.hidden = true; this.editingAccount = null; }
        const phone = AppState.userRole === 'owner' && state === 'ready' && list && !list.length
            ? Object.keys(accountsFromPhone(this.phoneAccounts()).map).length : 0;
        const move = document.getElementById('moneyAccountsMove');
        if (move) {
            move.hidden = !phone;
            const n = document.getElementById('moneyAccountsMoveText');
            if (n && phone) n.textContent = tn('ui.money.accounts_on_phone', phone);
        }
    }
};
