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
import { formatMonth, formatDay, monthStart, parseLocalDate, toLocalISODate, rangeChunks, endUpToNow } from '../utils/dates.js';
import {
    outstandingTotals, netWorth, accountsTotal, accountsList, accountEntry, accountsFromPhone, MAX_WORTH_ACCOUNTS,
    DRAWER_MAX_AGE_DAYS, oldAccounts, accountAgeDays, bankBook, bookBoundary, bookAdjustment, MAX_BANK_ADJUSTMENTS, upiBook
} from '../utils/business-metrics.js';
import { ensureHistoryFrom } from '../utils/history-window.js';
import { moneyText } from '../utils/money.js';
import { monthKeyOf, worthSince, worthSeries, snapshotsFrom, figuresFromSnapshot, monthBounds } from '../utils/month-snapshots.js';
import { worthMonths, worthLinePoints, worthSpan, worthWhyBars } from '../utils/worth-trend.js';
import { worthTakeaways } from '../utils/takeaways.js';
import { canEditWorthAccounts, canReadWorthAccounts } from '../utils/role-access.js';
import {
    accountBalance, accountDirection, accountHistory, accountOpening, editedLine, editedOpening, isPersonAccount, lineAmountText, lineLabelKind, mergedLines, newAccountLine, ACCOUNT_NOTE_MAX, MAX_ACCOUNT_LINES
} from '../utils/other-money.js';
import { AuditService } from '../services/audit.js';
import { moneyHtml, emptyState } from '../ui/components.js';
import { icon } from '../ui/icons.js';
import { warningHtml, warningNotesHtml } from '../ui/disclosure.js';
import { doubtfulRatesNoticeHtml } from '../ui/doubtful-rates.js';
import { infoTipHtml } from '../ui/info-tip.js';
import { esc, TM, SESSION_TTL_MS, takeawayTipHtml } from './money-view.js';

const ACCOUNTS_KEY = 'financeCustomAccounts';
/** The Bank, lent, owed and other money card: open unless this phone closed it (D-103). */
const ACCOUNTS_BOX_KEY = 'happa.open.money-accounts';

/** A line's id: unique enough for one entry's 100 lines, made on the phone (offline too). */
const newLineId = () => `l${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

/** A bank book's failed bill load is asked again after this long. */
const BOOK_RETRY_MS = 60 * 1000;

/** Net worth over time's series (M15-TREND; M15-EST dashed, D-121): the same chart and legend chips as Money's others. */
export const WORTH_SERIES = Object.freeze({
    worth: Object.freeze({ id: 'worth', labelKey: 'ui.money.series_worth', color: 'accent' }),
    est: Object.freeze({ id: 'est', labelKey: 'ui.money.series_worth_est', color: 'accent', dashed: true })
});
/**
 * What changed it (M15-WHY): a month's parts, stacked (personal expenses and withdrawals below ₹0), in the colours the
 * other Money charts give them: profit green above ₹0 / red below (Profit by month), Personal and Withdrawals (outlined)
 * as on Spending by month; Other money and Other changes in the fixed crew blue and grey. All five are tokens no theme
 * re-colours (unlike `c1`–`c5`), so they stay apart in every theme, light and dark.
 */
export const WORTH_WHY_SERIES = Object.freeze([
    { id: 'profit', labelKey: 'ui.money.series_profit', color: 'sign' },
    { id: 'personal', labelKey: 'ui.money.series_personal', color: 'personal' },
    { id: 'withdrawals', labelKey: 'ui.money.withdrawals', color: 'withdrawal', outline: true },
    { id: 'flows', labelKey: 'ui.money.series_flows', color: 'crew' },
    { id: 'other', labelKey: 'ui.money.series_other_changes', color: 'other' }
]);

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

    /**
     * Edit (D-104): the form opens with the entry's name, Type and opening amount and day (an entry without lines: its
     * amount, renewed for today, ACC-ASOF), to change them (or remove it). The history stays with it.
     */
    editAccount(id) {
        const a = (this.sharedAccounts.list || []).find(x => x.id === id);
        const f = document.getElementById('moneyAccForm');
        if (!a || !f || !this.canEditAccounts() || this.sharedAccounts.state !== 'ready') return;
        this.fillAccountForm(a);
        f.hidden = false;
        this.openAccountsBox();
        f.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
        document.getElementById('moneyAccBalance')?.focus?.();
    },

    /** The accounts list and its form sit behind a tap (D-050): opened when the form is needed. */
    openAccountsBox(scroll = false) {
        const box = document.getElementById('moneyAccountsBox');
        if (!box) return;
        box.open = true;
        if (scroll) box.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
    },

    /** D-103: the card is open by default; closing (or opening) it is kept on this phone, like the other cards. */
    accountsBoxToggled(open) {
        safeSetItem(ACCOUNTS_BOX_KEY, open ? '1' : '0');
    },

    /** Applies this phone's choice once, when the card is first drawn. */
    applyAccountsBoxChoice() {
        const box = document.getElementById('moneyAccountsBox');
        if (!box || box.dataset.choiceApplied) return;
        box.dataset.choiceApplied = '1';
        let closed = false;
        try { closed = localStorage.getItem(ACCOUNTS_BOX_KEY) === '0'; } catch { /* storage blocked: open */ }
        box.open = !closed;
    },

    fillAccountForm(a, { adjust = null } = {}) {
        this.editingAccount = a ? a.id : null;
        this.adjustingAccount = adjust !== null && a ? a.id : null;
        const stored = a ? this.sharedAccounts.map?.[a.id] : null;
        const lines = Array.isArray(stored?.lines) && stored.lines.length > 0;
        const set = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
        set('moneyAccName', a ? a.name : '');
        // With a history the form edits the opening (as stored), not the balance after the lines (D-104)
        set('moneyAccBalance', adjust !== null ? String(adjust) : lines ? String(Math.abs(accountOpening(stored))) : a ? String(a.balance) : '');
        // The Type is the stored opening's (the list's type is the sign of the total after the lines)
        const src = stored && !a?.book ? stored : a;
        set('moneyAccType', a?.book ? 'book' : src?.have ? 'have' : src?.type === 'liability' ? 'liability' : 'asset');
        // "Adjust balance" (BANK-3) asks only the balance and its day
        ['moneyAccName', 'moneyAccType'].forEach(id => { const el = document.getElementById(id); if (el) el.hidden = this.adjustingAccount !== null; });
        // An entry with lines can't become a bank book (a book has no lines: they would stop counting)
        const typeSel = /** @type {HTMLSelectElement|null} */ (document.getElementById('moneyAccType'));
        [...(typeSel?.options || [])].forEach(o => { o.disabled = lines && o.value === 'book'; });
        // A person entry that may be a bank or gold amount (D-104): say how to make it one
        const hint = document.getElementById('moneyAccTypeHint');
        if (hint) hint.hidden = !a || adjust !== null || !!a.book || !!src?.have || src?.type === 'liability';
        const today = toLocalISODate(new Date());
        const d = document.getElementById('moneyAccDate');
        // A bank book and an entry with lines keep their opening day (BANK-1, D-104); other balances are renewed for today (ACC-ASOF)
        if (d) { d.max = today; d.value = (a?.book && adjust === null && a.asOf) ? a.asOf : (lines && stored.asOf) ? stored.asOf : today; }
        const dl = document.getElementById('moneyAccDateLabel');
        if (dl) dl.hidden = !lines;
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
            type: type === 'liability' ? 'liability' : 'asset', book: type === 'book', have: type === 'have', adj: before?.adj, upi: before?.upi === true
        }, today);
        if (!e) { UIManager.showToast(t('msg.common.enter_valid_amount'), 'error'); return; }
        // BANK-1: the opening keeps its save time while its day and balance are unchanged; a new one for today is now
        const kept = before && before.asOf === asOf && before.balance === e.entry.balance && typeof before.at === 'number' ? before.at : null;
        if (e.entry.book && kept !== null) e.entry.at = kept;
        else if (e.entry.book && asOf === today) e.entry.at = Date.now();
        const was = this.sharedAccounts.map?.[e.id];
        const renamed = editing && editing !== e.id ? editing : null;
        if (renamed && was) { UIManager.showToast(t('msg.money.account_exists'), 'error'); return; }
        // ACC-LINES (D-103): saving a name that is already there never writes over its amount and history
        if (!editing && was && !was.book) {
            this.closeAccountForm();
            UIManager.showToast(t('msg.money.acc_has_history', { name: was.name }), 'info');
            this.openAccount(e.id);
            return;
        }
        if (!was && !renamed && (this.sharedAccounts.list || []).length >= MAX_WORTH_ACCOUNTS) {
            UIManager.showToast(t('msg.money.accounts_full', { n: MAX_WORTH_ACCOUNTS }), 'error');
            return;
        }
        this.closeAccountForm();
        if (was && JSON.stringify({ ...was, lines: undefined }) === JSON.stringify(e.entry)) return;
        // A new name is a new account (its id is the name's): the old one goes in the same write, so nothing counts twice
        if (renamed && this.sharedAccounts.map?.[renamed]) return this.moveAccount(renamed, e.id, e.entry);
        const lines = this.sharedAccounts.map?.[e.id]?.lines;
        this.setLocalAccount(e.id, Array.isArray(lines) ? { ...e.entry, lines } : e.entry);
        Promise.resolve(FirebaseService.saveWorthAccount(e.id, e.entry)).catch(err => this.accountWriteFailed(err));
        this.render();
    },

    /** A rename in one write (moveWorthAccount, needs the internet): the history goes with it. */
    moveAccount(from, to, entry) {
        const before = this.sharedAccounts.map?.[from];
        const lines = before?.lines;
        this.setLocalAccount(from, null);
        this.setLocalAccount(to, Array.isArray(lines) ? { ...entry, lines } : entry);
        this.render();
        return Promise.resolve(FirebaseService.moveWorthAccount({ from, to, entry })).catch(err => this.accountMoveFailed(err));
    },

    accountMoveFailed(e) {
        const code = e?.code;
        UIManager.showToast(code === 'exists' ? t('msg.money.account_exists') : code === 'full' ? t('msg.money.lines_full', { n: MAX_ACCOUNT_LINES })
            : code === 'changed-elsewhere' ? t('msg.sync.changed_elsewhere') : saveFailedText(e, t('msg.money.accounts_not_saved')), 'error');
        console.error('Money: moving an amount failed:', e);
        return this.loadAccounts();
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

    // ------------------------------------------------------------------ History of other money (ACC-LINES, ACC-MERGE, D-103)

    /** The entry as stored (map) and as listed; null when it is gone or is a bank book. */
    ledgerOf(id) {
        const raw = this.sharedAccounts.map?.[id];
        const a = (this.sharedAccounts.list || []).find(x => x.id === id);
        return raw && a && !a.book ? { raw, a: a.name ? a : { ...a, name: t('ui.money.acc_orphan') } } : null;
    },

    /** Tap an entry: its balance, the money buttons and its history, newest first (the sheet of a bank book). */
    openAccount(id) {
        const e = this.ledgerOf(id);
        if (!e) return Promise.resolve(false);
        const { raw, a } = e;
        const lang = getLang();
        const edit = this.canEditAccounts() && this.sharedAccounts.state === 'ready';
        const total = accountBalance(raw);
        const person = isPersonAccount(raw);
        const dir = accountDirection(total);
        const jsId = Helpers.escapeJsAttr(id);
        const btn = (kind) => `<button type="button" class="btn btn-tonal btn-sm" data-line-kind="${esc(kind)}" data-onclick="money.startLine('${jsId}', '${Helpers.escapeJsAttr(kind)}')">${esc(t(`ui.money.line_${kind}`))}</button>`;
        // D-104: a person's entry has Took / Gave, a plain amount Update amount; the rest is under ⋯
        const shown = person ? ['took', 'gave'] : ['set'];
        // D-104: Edit (name, Type, opening) next to them; Merge into… and Remove under ⋯
        const editBtn = a.orphan ? '' : `<button type="button" class="btn btn-tonal btn-sm" data-acc-edit data-onclick="money.renameAccount('${jsId}')">${icon('pencil', 'i-sm')}${esc(t('ui.money.book_edit'))}</button>`;
        const others = (this.sharedAccounts.list || []).filter(x => x.id !== id && !x.book && !x.orphan);
        const more = [
            others.length ? `<button type="button" class="btn btn-ghost btn-sm" data-acc-merge data-onclick="money.mergeAccount('${jsId}')">${esc(t('ui.money.acc_merge'))}</button>` : '',
            `<button type="button" class="btn btn-ghost btn-sm" data-acc-remove data-onclick="money.confirmRemoveAccount('${jsId}')">${icon('trash', 'i-sm')}${esc(t('ui.money.acc_remove'))}</button>`
        ].filter(Boolean);
        const actions = edit ? `<div class="acc-actions" data-acc-actions>${shown.map(btn).join('')}${editBtn}`
            + `<details class="acc-more" data-acc-more><summary class="btn btn-ghost btn-icon btn-sm" aria-label="${esc(t('ui.money.acc_more'))}" title="${esc(t('ui.money.acc_more'))}">${icon('dots', 'i-sm')}</summary>`
            + `<div class="acc-actions">${more.join('')}</div></details></div>` : '';
        const today = toLocalISODate(new Date());
        const form = edit ? `<div class="ins-form ins-inline" id="moneyLineForm" data-acc="${esc(id)}" hidden>`
            + `<p class="row-title" id="moneyLineTitle"></p>`
            + `<input type="number" inputmode="numeric" pattern="[0-9]*" autocomplete="off" min="0" step="1" id="moneyLineAmount" class="form-control input" placeholder="${esc(t('ui.money.acc_balance'))}" aria-label="${esc(t('ui.money.acc_balance'))}">`
            + `<input type="date" id="moneyLineDate" class="form-control input" max="${esc(today)}" value="${esc(today)}" aria-label="${esc(t('ui.money.line_date'))}" title="${esc(t('ui.money.line_date'))}">`
            + `<input type="text" id="moneyLineNote" class="form-control input" maxlength="${esc(String(ACCOUNT_NOTE_MAX))}" placeholder="${esc(t('ui.money.line_note'))}" aria-label="${esc(t('ui.money.line_note'))}">`
            + `<button type="button" class="btn btn-primary" data-onclick="money.saveLine()">${esc(t('ui.money.acc_save'))}</button>`
            + `<button type="button" class="btn btn-ghost" data-onclick="money.cancelLine()">${esc(t('ui.modals.cancel'))}</button></div>` : '';
        const day = (d) => (d ? formatDay(parseLocalDate(d), { lang, year: true }) : t('ui.money.acc_no_date'));
        const rows = accountHistory(raw).map(r => {
            const kind = r.kind === 'opening' ? 'opening' : lineLabelKind(r.kind);
            // An opening merged in reads "from <old name>"; any other merged line keeps its label, "from …" under it
            const label = kind === 'open' && r.from ? t('ui.money.hist_open_from', { name: r.from }) : t(`ui.money.hist_${kind}`);
            const meta = [day(r.day), r.from && kind !== 'open' ? t('ui.money.hist_from', { name: r.from }) : '', r.byName ? t('ui.money.hist_by', { name: r.byName }) : ''].filter(Boolean).join(' · ');
            const del = edit && (r.kind !== 'opening' || r.amount !== 0)
                ? `<button type="button" class="btn btn-ghost btn-icon btn-sm" data-line-delete aria-label="${esc(t('ui.money.line_delete'))}" title="${esc(t('ui.money.line_delete'))}" data-onclick="money.deleteLine('${jsId}', '${Helpers.escapeJsAttr(r.id ?? '')}'); event.stopPropagation()">${icon('trash', 'i-sm')}</button>` : '';
            // D-104: a tap on a line edits it (amount, date, note)
            const canTap = edit && !a.orphan;
            const tap = canTap ? ` role="button" tabindex="0" aria-label="${esc(t('ui.money.line_edit_of', { what: label }))}" data-onclick="money.startLineEdit('${jsId}', '${Helpers.escapeJsAttr(r.id ?? '')}')"` : '';
            return `<tr data-line="${esc(r.id ?? 'opening')}"${tap}><td><span class="lh-cust">${esc(label)}</span>${r.note ? `<span class="row-meta">${esc(r.note)}</span>` : ''}<span class="row-meta">${esc(meta)}</span></td>`
                + `<td class="num">${esc(lineAmountText(r.amount))}</td><td class="num">${moneyHtml(r.balance, TM)}${del}</td></tr>`;
        }).join('');
        const label = person ? t(`ui.money.acc_dir_${dir}`, { amount: moneyText(Math.abs(total)) })
            : a.asOf ? t('ui.money.acc_as_of', { day: formatDay(parseLocalDate(a.asOf), { lang, year: false }) }) : t('ui.money.acc_no_date');
        const html = `<div class="hero-num" data-metric="ACC-LINES">${moneyHtml(total, TM)}</div><p class="row-meta"${person ? ` data-acc-direction="${esc(dir)}"` : ''}>${esc(label)}</p>${actions}${form}`
            + `<table class="table bank-book" data-acc-history="${esc(id)}"><thead><tr><th scope="col">${esc(t('ui.money.book_col_what'))}</th>`
            + `<th scope="col" class="num">±</th><th scope="col" class="num">${esc(t('ui.money.book_col_balance'))}</th></tr></thead><tbody>${rows}</tbody></table>`;
        this.openLedger = id;
        return UIManager.showModalWithHtml(html, a.name);
    },

    /** A money button: the line form under the buttons (amount, date = today, note). */
    startLine(id, kind) {
        const f = document.getElementById('moneyLineForm');
        if (!f || f.dataset.acc !== id || !this.ledgerOf(id)) return;
        this.lineKind = kind;
        this.editingLine = null;
        f.hidden = false;
        document.querySelector('#modalMessage [data-acc-more][open]')?.removeAttribute('open');
        const date = /** @type {HTMLInputElement|null} */ (document.getElementById('moneyLineDate'));
        if (date) date.value = toLocalISODate(new Date());
        const note = /** @type {HTMLInputElement|null} */ (document.getElementById('moneyLineNote'));
        if (note) { note.value = ''; note.hidden = false; }
        const title = document.getElementById('moneyLineTitle');
        if (title) title.textContent = t(kind === 'set' ? 'ui.money.line_set_title' : `ui.money.line_${kind}_title`);
        const amount = /** @type {HTMLInputElement|null} */ (document.getElementById('moneyLineAmount'));
        if (amount) { amount.value = kind === 'set' ? String(Math.abs(accountBalance(this.sharedAccounts.map[id]))) : ''; amount.focus?.(); }
    },

    /** D-104: a tap on a history line: the same form with its amount (no sign), date and note, to change them. */
    startLineEdit(id, lineId) {
        const f = document.getElementById('moneyLineForm');
        const e = this.ledgerOf(id);
        if (!f || f.dataset.acc !== id || !e || !this.canEditAccounts() || this.sharedAccounts.state !== 'ready') return;
        const row = accountHistory(e.raw).find(r => (lineId ? r.id === lineId : r.kind === 'opening'));
        if (!row) return;
        this.lineKind = 'edit';
        this.editingLine = lineId || '';
        f.hidden = false;
        document.querySelector('#modalMessage [data-acc-more][open]')?.removeAttribute('open');
        const kind = row.kind === 'opening' ? 'opening' : lineLabelKind(row.kind);
        const title = document.getElementById('moneyLineTitle');
        if (title) title.textContent = t('ui.money.line_edit_title', { what: kind === 'open' && row.from ? t('ui.money.hist_open_from', { name: row.from }) : t(`ui.money.hist_${kind}`) });
        const amount = /** @type {HTMLInputElement|null} */ (document.getElementById('moneyLineAmount'));
        if (amount) amount.value = String(Math.abs(row.amount));
        const date = /** @type {HTMLInputElement|null} */ (document.getElementById('moneyLineDate'));
        if (date) date.value = row.day || toLocalISODate(new Date());
        const note = /** @type {HTMLInputElement|null} */ (document.getElementById('moneyLineNote'));
        // The opening has no note
        if (note) { note.value = row.note || ''; note.hidden = row.kind === 'opening'; }
        amount?.focus?.();
    },

    /** Saves an edited line (a transaction, needs the internet) or opening (queued offline too), with its audit entry. */
    saveLineEdit(id) {
        const e = this.ledgerOf(id);
        if (!e) return;
        const lineId = this.editingLine;
        const today = toLocalISODate(new Date());
        const input = {
            amount: document.getElementById('moneyLineAmount')?.value, day: document.getElementById('moneyLineDate')?.value,
            note: document.getElementById('moneyLineNote')?.value, uid: AppState.currentUser?.uid, name: AppState.userName
        };
        const fail = (/** @type {string} */ err) => UIManager.showToast(t(err === 'day' ? 'msg.money.line_bad_day' : err === 'same' ? 'msg.money.line_same' : 'msg.common.enter_valid_amount'), 'error');
        const raw = e.raw;
        if (!lineId) {
            const r = editedOpening(raw, input, today);
            if (r.error) { fail(r.error); return; }
            const audit = AuditService.entry(AuditService.ACTIONS.OTHER_MONEY_LINE_EDIT, {
                account: e.a.name, kind: 'opening', amountBefore: accountOpening(raw), amountAfter: accountOpening({ ...raw, balance: r.balance }),
                dayBefore: raw.asOf || '', dayAfter: r.asOf || ''
            });
            this.lineKind = null;
            this.editingLine = null;
            this.setLocalAccount(id, { ...raw, balance: r.balance, asOf: r.asOf });
            Promise.resolve(FirebaseService.editWorthOpening(id, { balance: /** @type {number} */ (r.balance), asOf: /** @type {string} */ (r.asOf) }, audit))
                .catch(err => this.accountWriteFailed(err));
            this.render();
            this.openAccount(id);
            return;
        }
        const stored = (Array.isArray(raw.lines) ? raw.lines : []).find(l => l && l.id === lineId);
        if (!stored) { this.openAccount(id); return; }
        const r = editedLine(stored, input, today);
        if (r.error || !r.line) { fail(r.error || 'amount'); return; }
        const line = r.line;
        const audit = AuditService.entry(AuditService.ACTIONS.OTHER_MONEY_LINE_EDIT, {
            account: e.a.name, kind: lineLabelKind(String(stored.k)), amountBefore: stored.a, amountAfter: line.a,
            dayBefore: String(stored.d || ''), dayAfter: line.d, noteBefore: typeof stored.n === 'string' ? stored.n : '', noteAfter: line.n || '',
            recordedBy: typeof stored.bn === 'string' ? stored.bn : ''
        });
        return Helpers.runExclusive('money-line-edit', '#moneyLineForm button', async () => {
            try {
                await FirebaseService.editWorthLine(id, stored, line, audit);
                this.lineKind = null;
                this.editingLine = null;
                const now = this.ledgerOf(id);
                if (now) this.setLocalAccount(id, { ...now.raw, lines: (now.raw.lines || []).map(l => (l && l.id === lineId ? line : l)) });
                this.render();
                this.openAccount(id);
            } catch (err) {
                await this.accountMoveFailed(err);
                if (this.ledgerOf(id)) this.openAccount(id);
            }
        });
    },

    cancelLine() {
        const f = document.getElementById('moneyLineForm');
        if (f) f.hidden = true;
        this.lineKind = null;
        this.editingLine = null;
    },

    /** Saves the line (arrayUnion, offline too); the sheet and Worth show the new balance at once. */
    saveLine() {
        const f = document.getElementById('moneyLineForm');
        const id = f?.dataset.acc;
        const e = id ? this.ledgerOf(id) : null;
        if (!e || !this.lineKind || !this.canEditAccounts() || this.sharedAccounts.state !== 'ready') return;
        if (this.lineKind === 'edit') return this.saveLineEdit(id);
        const lines = Array.isArray(e.raw.lines) ? e.raw.lines : [];
        if (lines.length >= MAX_ACCOUNT_LINES) { UIManager.showToast(t('msg.money.lines_full', { n: MAX_ACCOUNT_LINES }), 'error'); return; }
        const r = newAccountLine({
            kind: this.lineKind, amount: document.getElementById('moneyLineAmount')?.value, day: document.getElementById('moneyLineDate')?.value,
            note: document.getElementById('moneyLineNote')?.value, uid: AppState.currentUser?.uid, name: AppState.userName,
            now: Date.now(), id: newLineId(), balance: accountBalance(e.raw)
        });
        if (r.error || !r.line) {
            UIManager.showToast(t(r.error === 'day' ? 'msg.money.line_bad_day' : r.error === 'same' ? 'msg.money.line_same' : 'msg.common.enter_valid_amount'), 'error');
            return;
        }
        const line = r.line;
        this.lineKind = null;
        this.setLocalAccount(id, { ...e.raw, lines: [...lines, line] });
        Promise.resolve(FirebaseService.addWorthLine(id, line)).catch(err => this.accountWriteFailed(err));
        this.render();
        this.openAccount(id);
    },

    /** Deletes one line (or the opening amount) after a confirm; logged in the audit log with the line. */
    async deleteLine(id, lineId) {
        const e = this.ledgerOf(id);
        if (!e || !this.canEditAccounts() || this.sharedAccounts.state !== 'ready') return;
        const row = accountHistory(e.raw).find(r => (lineId ? r.id === lineId : r.kind === 'opening'));
        if (!row) return;
        const lang = getLang();
        const ok = await UIManager.showModal(t('msg.money.line_delete_confirm', {
            what: t(`ui.money.hist_${row.kind === 'opening' ? 'opening' : lineLabelKind(row.kind)}`), amount: lineAmountText(row.amount),
            day: row.day ? formatDay(parseLocalDate(row.day), { lang, year: true }) : t('ui.money.acc_no_date')
        }), t('ui.money.line_delete'), true, { confirmLabel: t('ui.money.line_delete'), danger: true });
        const now = this.ledgerOf(id);
        if (!ok || !now) { if (now) this.openAccount(id); return; }
        const stored = row.raw ? (now.raw.lines || []).find(l => l && l.id === lineId) : null;
        if (row.raw && !stored) { this.openAccount(id); return; }
        const audit = AuditService.entry(AuditService.ACTIONS.OTHER_MONEY_LINE_DELETE, {
            account: e.a.name, kind: row.kind, amount: row.amount, day: row.day || '', note: row.note || '', recordedBy: row.byName || ''
        });
        this.setLocalAccount(id, stored ? { ...now.raw, lines: (now.raw.lines || []).filter(l => l !== stored) } : { ...now.raw, balance: 0 });
        Promise.resolve(FirebaseService.deleteWorthLine(id, stored, audit)).catch(err => this.accountWriteFailed(err));
        this.render();
        this.openAccount(id);
    },

    /** Edit (D-104): the entry's form (name, Type, opening amount and day); its history stays. */
    renameAccount(id) {
        const e = this.ledgerOf(id);
        if (!e || e.a.orphan) return;
        UIManager.closeModal?.();
        this.editAccount(id);
    },

    /** ⋯ Remove: asks first when the entry has a history or an amount (net worth changes by it). */
    async confirmRemoveAccount(id) {
        const e = this.ledgerOf(id);
        if (!e) return;
        const total = accountBalance(e.raw);
        const ok = await UIManager.showModal(t('msg.money.remove_confirm', { name: e.a.name, amount: moneyText(total, 'signed') }),
            t('ui.money.acc_remove'), true, { confirmLabel: t('ui.money.acc_remove'), danger: true });
        if (ok) this.removeAccount(id);
        else this.openAccount(id);
    },

    /**
     * ⋯ Merge into… (ACC-MERGE): pick another entry, confirm, and this one's opening and lines move into
     * that one's history ("from <old name>") and this entry goes, in one write. Net worth stays the same.
     */
    async mergeAccount(id) {
        const e = this.ledgerOf(id);
        if (!e || !this.canEditAccounts() || this.sharedAccounts.state !== 'ready') return;
        const targets = (this.sharedAccounts.list || []).filter(x => x.id !== id && !x.book && !x.orphan);
        if (!targets.length) return;
        const to = await UIManager.showCustomModal(`<p>${esc(t('ui.money.merge_pick', { name: e.a.name }))}</p>`,
            [...targets.map(x => ({ text: x.name || t('ui.money.acc_orphan'), value: x.id, class: 'btn btn-tonal btn-block' })), { text: t('ui.modals.cancel'), value: null, class: 'btn btn-ghost btn-block' }]);
        if (!to || !this.ledgerOf(to)) { if (this.ledgerOf(id)) this.openAccount(id); return; }
        const target = this.ledgerOf(to);
        const ok = await UIManager.showModal(t('msg.money.merge_confirm', { from: e.a.name, to: target.a.name }), t('ui.money.acc_merge'), true, { confirmLabel: t('ui.money.merge_btn') });
        if (!ok) { if (this.ledgerOf(id)) this.openAccount(id); return; }
        const who = { uid: AppState.currentUser?.uid, name: AppState.userName, now: Date.now(), id: newLineId(), today: toLocalISODate(new Date()) };
        const audit = AuditService.entry(AuditService.ACTIONS.OTHER_MONEY_MERGE, {
            from: e.a.name, to: target.a.name, amount: accountBalance(e.raw), lines: Array.isArray(e.raw.lines) ? e.raw.lines.length : 0
        });
        return Helpers.runExclusive('money-accounts-merge', '#modalMessage button', async () => {
            try {
                await FirebaseService.moveWorthAccount({ from: id, to, build: (map) => mergedLines(map[id], map[to], who), audit });
                UIManager.showToast(t('msg.money.merged', { from: e.a.name, to: target.a.name }), 'success');
                await this.loadAccounts();
                this.openAccount(to);
            } catch (err) {
                await this.accountMoveFailed(err);
            }
        });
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
        this.applyAccountsBoxChoice();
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
        // Net worth over time (M15-TREND, M15-WEEK): a line from the snapshots' net worth (weekly where kept) to now, once there are two points
        // Only for those who see the accounts: the snapshots' net worth counts them (as M15-SINCE)
        const series = seeStock && seeAccounts ? worthSeries(this.snapshots, worth, now.getTime()) : [];
        // M15-EST / M15-WHY (D-121): the months before it was saved estimated, and what changed it; they show profit and
        // personal expenses, so only with both
        const why = seeStock && seeAccounts && this.can('profit') && this.can('personalExpenses') && series.length
            ? worthMonths({ points: series, figuresFor: this.worthFigures(now), accounts: this.sharedAccounts.map, now: now.getTime(), firstMonth: snapshotsFrom(now.getTime()) })
            : [];
        const line = worthLinePoints(series, why);
        const trend = document.getElementById('moneyWorthTrend');
        if (trend) trend.hidden = line.points.length < 2;
        if (line.points.length >= 2) {
            const chart = this.chart('worth');
            chart.spec.series = line.estimated ? [WORTH_SERIES.worth, WORTH_SERIES.est] : [WORTH_SERIES.worth];
            chart.setData({ points: line.points, now: now.getTime() });
        }
        this.renderWorthWhy(why, now);
        const list = now2 ? now2.list : null;
        const state = this.sharedAccounts.state;
        const edit = this.canEditAccounts();
        const lang = getLang();
        const accIcon = (a) => (a.type === 'liability' ? icon('coins', 'i-sm') : icon('building', 'i-sm'));
        const old = list ? oldAccounts(list.filter(a => !a.book && !a.person), now) : [];
        const asOfText = (a) => (a.asOf ? t('ui.money.acc_as_of', { day: formatDay(parseLocalDate(a.asOf), { lang, year: false }) }) : t('ui.money.acc_no_date'));
        const accRow = (a) => {
            if (a.book) {
                // BANK-4: the running balance; tap for its money in and out
                const meta = t('ui.money.book_from', { day: formatDay(parseLocalDate(a.asOf), { lang, year: false }) });
                return `<button type="button" class="row" data-acc-id="${esc(a.id)}" data-book-row data-onclick="money.openBook('${Helpers.escapeJsAttr(a.id)}')" aria-label="${esc(a.name)}">`
                    + `<span class="lead-icon">${icon('wallet', 'i-sm')}</span><span class="row-main"><span class="row-title">${esc(a.name)}</span><span class="row-meta" data-acc-asof>${esc(meta)}</span></span>`
                    + `<span class="row-trail"><span class="row-amt" data-metric-ref="BANK-4">${a.ledger ? moneyHtml(a.balance, TM) : '—'}</span> ${icon('chevR', 'i-sm')}</span></button>`;
            }
            const person = a.person;
            const dir = accountDirection(a.total ?? 0);
            // ACC-LINES (D-103): a person's entry says lent / owe / settled; a plain amount keeps "as of <day>"
            const meta = person ? t(`ui.money.acc_dir_${dir}`, { amount: moneyText(Math.abs(a.total ?? 0)) }) : asOfText(a);
            const name = a.name || t('ui.money.acc_orphan');
            const main = `<span class="lead-icon">${accIcon(a)}</span><span class="row-main"><span class="row-title">${esc(name)}</span>`
                + `<span class="row-meta" data-acc-asof${person ? ` data-acc-dir="${esc(dir)}"` : ''}>${esc(meta)}</span></span>`
                + `<span class="row-trail"><span class="row-amt">${a.type === 'liability' ? '−' : ''}${moneyHtml(a.balance, TM)}</span> ${icon('chevR', 'i-sm')}</span>`;
            return `<button type="button" class="row" data-acc-id="${esc(a.id)}" data-onclick="money.openAccount('${Helpers.escapeJsAttr(a.id)}')" aria-label="${esc(t('ui.money.acc_history_of', { name }))}">${main}</button>`;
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
    },

    // ------------------------------------------------------------------ What changed it (M15-WHY, M15-EST, M15-SPAN; D-121)

    /**
     * Profit (M6), Personal expenses (M8) and Withdrawals (M9) of [from, to) in a month (M15-WHY): worked out from the
     * loaded bills when they are loaded (as Profit by month), else the month's snapshot (the whole month). No reads.
     * @returns {(key: string, from: number, to: number) => ?{M6: ?number, M8: ?number, M9: ?number}}
     */
    worthFigures(now) {
        const nowMs = now.getTime();
        return (k, from, to) => {
            if (!this.covered(from)) return figuresFromSnapshot(this.snapshots?.[k]);
            const s = this.summary({ from, to: endUpToNow(to === nowMs ? Infinity : to, now) });
            return { M6: s.M6.total, M8: s.M8.total, M9: s.M9 };
        };
    },

    /**
     * The lines of one month's (or a span's) breakdown: start + profit − personal − withdrawals ± money put in or taken
     * out ± other changes = end. A line with its own list opens it (that month's profit working, personal expenses,
     * withdrawals; Other money's list), no new lists.
     */
    worthWhyLinesHtml(x, lang, key = null) {
        const when = (p) => (p.est ? t('ui.money.why_est_at', { day: formatDay(p.at, { lang, year: false }) }) : formatDay(p.at, { lang, year: false }));
        const row = (label, value, { open = null, meta = '', tip = '', total = false } = {}) => {
            const tap = open ? ` ins-tap" data-worth-open="${esc(open)}" role="button" tabindex="0` : '';
            return `<div class="row ins-line${total ? ' ins-total' : ''}${tap}"><span class="row-main"><span class="row-title">${esc(t(label))}${tip}</span>`
                + `${meta ? `<span class="row-meta">${esc(meta)}</span>` : ''}</span><span class="row-amt">${moneyHtml(value, TM)}</span></div>`;
        };
        const p = x.parts;
        // A month whose bills are loaded opens its list; an older one's list would be empty
        const on = (kind) => (key && this.covered(monthBounds(key).from) ? `${kind}:${key}` : null);
        return `<div class="ins-ladder" data-metric="M15-WHY">`
            + row('ui.money.why_start', x.start.value, { meta: when(x.start) })
            + (p ? row('ui.money.why_profit', p.profit, { open: on('profit') })
                + row('ui.money.why_personal', p.personal, { open: on('personal') })
                + row('ui.money.why_withdrawals', p.withdrawals, { open: on('withdrawn') })
                + row('ui.money.why_flows', p.flows, { open: 'accounts:', tip: infoTipHtml(t('ui.money.why_flows_tip')) })
                : `<p class="ins-hint">${esc(t('ui.money.why_not_known'))}</p>`)
            + row('ui.money.why_other', x.other, { tip: infoTipHtml(t('ui.money.why_other_tip')) })
            + row('ui.money.why_end', x.end.value, { meta: !x.end.est && x.current && x.end.at === this.worthNow ? t('ui.money.tip_now') : when(x.end), total: true })
            + (x.est ? `<p class="ins-hint" data-why-est>${esc(t('ui.money.why_est_note'))}</p>` : '')
            + '</div>';
    },

    /** One month of What changed it: its name ("so far" for this month), its change, and its lines when opened. */
    worthWhyMonthHtml(m, lang) {
        const name = formatMonth(monthBounds(m.key).from, { lang });
        const title = m.current ? t('ui.money.why_so_far', { month: name }) : name;
        return `<details class="ins-details ins-why" data-why-month="${esc(m.key)}"${this.worthOpenMonth === m.key ? ' open' : ''}>`
            + `<summary class="row"><span class="row-main"><span class="row-title">${esc(title)}</span>${m.est ? `<span class="row-meta" data-why-est>${esc(t('ui.money.why_estimated'))}</span>` : ''}</span>`
            + `<span class="row-trail"><span class="row-amt">${moneyHtml(m.change, TM)}</span> ${icon('chevD', 'i-sm ins-chev')}</span></summary>`
            + `<div class="panel-pad">${this.worthWhyLinesHtml(m, lang, m.key)}</div></details>`;
    },

    /**
     * What changed it, under the line (collapsed, D-121): the stacked bars (a month each), Compare (two months: the span
     * from the start of one to the end of the other, M15-SPAN) and the months, newest first. Hidden without months.
     * @param {Array<Object>} months worthMonths(), newest first
     */
    renderWorthWhy(months, now) {
        const box = document.getElementById('moneyWorthWhyBox');
        if (!box) return;
        this.worthWhy = months;
        this.worthNow = now.getTime();
        box.hidden = !months.length;
        if (!months.length) {
            this.html('moneyWorthWhyList', '');
            this.html('moneyWorthSpan', '');
            return;
        }
        const lang = getLang();
        this.html('moneyWorthWhyList', months.map(m => this.worthWhyMonthHtml(m, lang)).join(''));
        this.renderWorthSpan(lang);
        this.chart('worthWhy').setData({ points: worthWhyBars(months), now: now.getTime() });
    },

    /** Compare: From and To (months, oldest first); the span's breakdown under them. */
    renderWorthSpan(lang = getLang()) {
        const months = this.worthWhy || [];
        const keys = months.map(m => m.key).sort();
        if (keys.length < 2) { this.html('moneyWorthSpan', ''); return; }
        const chosen = this.worthSpanPick && keys.includes(this.worthSpanPick.from) && keys.includes(this.worthSpanPick.to)
            ? [this.worthSpanPick.from, this.worthSpanPick.to].sort() : [keys[0], keys[keys.length - 1]];
        const pick = { from: chosen[0], to: chosen[1] };
        const opts = (sel) => keys.map(k => `<option value="${esc(k)}"${k === sel ? ' selected' : ''}>${esc(formatMonth(monthBounds(k).from, { lang }))}</option>`).join('');
        const span = worthSpan(months, pick.from, pick.to);
        this.html('moneyWorthSpan', `<p class="row-title">${esc(t('ui.money.why_compare'))}</p><div class="ins-form ins-inline" data-worth-span>`
            + `<label class="row-meta" for="moneyWorthFrom">${esc(t('ui.money.why_from'))}</label><select class="input" id="moneyWorthFrom" data-onchange="money.setWorthSpan()">${opts(pick.from)}</select>`
            + `<label class="row-meta" for="moneyWorthTo">${esc(t('ui.money.why_to'))}</label><select class="input" id="moneyWorthTo" data-onchange="money.setWorthSpan()">${opts(pick.to)}</select></div>`
            + (span ? `<div data-metric="M15-SPAN">${this.worthWhyLinesHtml(span, lang)}</div>` : ''));
    },

    setWorthSpan() {
        const from = document.getElementById('moneyWorthFrom')?.value;
        const to = document.getElementById('moneyWorthTo')?.value;
        if (from && to) this.worthSpanPick = { from, to };
        this.renderWorthSpan();
    },

    /** The box opened: its bars are drawn now (a closed box's canvas has no width). */
    worthWhyToggled(open) {
        if (open && this.charts?.worthWhy?.data) this.charts.worthWhy.draw();
    },

    /** A point's or a bar's "Open ›": What changed it, open at that month. */
    openWorthMonth(key) {
        this.worthOpenMonth = key;
        const box = document.getElementById('moneyWorthWhyBox');
        if (!box || box.hidden) return;
        box.open = true;
        box.querySelectorAll('[data-why-month]').forEach(d => { d.open = d.dataset.whyMonth === key; });
        this.worthWhyToggled(true);
        box.querySelector(`[data-why-month="${key}"]`)?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
    },

    /**
     * A breakdown line's tap (`kind:month`): that month's existing list. Profit: Money › Profit for that month with its
     * working open; Personal expenses / Withdrawals: their sheet for that month; Money put in / taken out: Other money.
     */
    worthOpen(spec) {
        const [kind, key] = String(spec).split(':');
        if (kind === 'accounts') { this.openAccountsBox(true); return; }
        if (!/^\d{4}-\d{2}$/.test(key || '')) return;
        if (kind === 'profit') {
            this.setSection('profit');
            this.openMonth(key);
            this.showBlock('moneyLadder', true);
            return;
        }
        this.openMonth(key);
        if (kind === 'personal' || kind === 'withdrawn') this.openBreakdown(kind);
    }
};
