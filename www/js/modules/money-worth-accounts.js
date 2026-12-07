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
import { formatMonth, formatDay, monthStart, parseLocalDate, toLocalISODate } from '../utils/dates.js';
import {
    outstandingTotals, netWorth, accountsTotal, accountsList, accountEntry, accountsFromPhone, MAX_WORTH_ACCOUNTS,
    DRAWER_MAX_AGE_DAYS, oldAccounts, accountAgeDays
} from '../utils/business-metrics.js';
import { figuresFromSnapshot, monthKeyOf } from '../utils/month-snapshots.js';
import { worthTakeaways } from '../utils/takeaways.js';
import { canEditWorthAccounts, canReadWorthAccounts } from '../utils/role-access.js';
import { moneyHtml, emptyState } from '../ui/components.js';
import { icon } from '../ui/icons.js';
import { warningHtml, warningNotesHtml } from '../ui/disclosure.js';
import { doubtfulRatesNoticeHtml } from '../ui/doubtful-rates.js';
import { esc, TM, SESSION_TTL_MS, takeawayHtml, compareHtml, vsItem } from './money-view.js';

const ACCOUNTS_KEY = 'financeCustomAccounts';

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

    accountsTotal() {
        const list = this.accounts();
        return list ? accountsTotal(list) : null;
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
        if (open) document.getElementById('moneyAccName')?.focus?.();
    },

    /** Tap an account: the form opens with its values and today's date, to update it (or remove it). */
    editAccount(id) {
        const a = (this.sharedAccounts.list || []).find(x => x.id === id);
        const f = document.getElementById('moneyAccForm');
        if (!a || !f || !this.canEditAccounts() || this.sharedAccounts.state !== 'ready') return;
        this.fillAccountForm(a);
        f.hidden = false;
        document.getElementById('moneyAccBalance')?.focus?.();
    },

    fillAccountForm(a) {
        this.editingAccount = a ? a.id : null;
        const set = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
        set('moneyAccName', a ? a.name : '');
        set('moneyAccBalance', a ? String(a.balance) : '');
        set('moneyAccType', a?.type === 'liability' ? 'liability' : 'asset');
        const today = toLocalISODate(new Date());
        const d = document.getElementById('moneyAccDate');
        if (d) { d.max = today; d.value = today; }
        const rm = document.getElementById('moneyAccRemove');
        if (rm) rm.hidden = !a;
    },

    closeAccountForm() {
        const f = document.getElementById('moneyAccForm');
        if (f) f.hidden = true;
        this.fillAccountForm(null);
    },

    saveAccount() {
        if (!this.canEditAccounts() || this.sharedAccounts.state !== 'ready') return;
        const e = accountEntry({
            name: document.getElementById('moneyAccName')?.value,
            balance: document.getElementById('moneyAccBalance')?.value,
            type: document.getElementById('moneyAccType')?.value,
            asOf: document.getElementById('moneyAccDate')?.value || toLocalISODate(new Date())
        });
        if (!e) { UIManager.showToast(t('msg.common.enter_valid_amount'), 'error'); return; }
        const was = this.sharedAccounts.map?.[e.id];
        const editing = this.editingAccount && this.sharedAccounts.map?.[this.editingAccount] ? this.editingAccount : null;
        const renamed = editing && editing !== e.id ? editing : null;
        if (renamed && was) { UIManager.showToast(t('msg.money.account_exists'), 'error'); return; }
        if (!was && !renamed && (this.sharedAccounts.list || []).length >= MAX_WORTH_ACCOUNTS) {
            UIManager.showToast(t('msg.money.accounts_full', { n: MAX_WORTH_ACCOUNTS }), 'error');
            return;
        }
        this.closeAccountForm();
        if (was && was.name === e.entry.name && Number(was.balance) === e.entry.balance && was.type === e.entry.type && was.asOf === e.entry.asOf) return;
        this.setLocalAccount(e.id, e.entry);
        Promise.resolve(FirebaseService.saveWorthAccount(e.id, e.entry)).catch(err => this.accountWriteFailed(err));
        // A new name is a new account (its id is the name's): the old one goes, so nothing counts twice.
        if (renamed && this.sharedAccounts.map?.[renamed]) {
            this.setLocalAccount(renamed, null);
            Promise.resolve(FirebaseService.removeWorthAccount(renamed)).catch(err => this.accountWriteFailed(err));
        }
        this.render();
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
        const accounts = seeAccounts ? this.accountsTotal() : 0;
        const worth = netWorth({ stock, receivable: dues.receivable.total, payable: dues.payable.total, accounts, drawer: drawer.amount }, cfg);
        const seeStock = this.can('stockValue');
        this.html('moneyWorthValue', seeStock ? moneyHtml(worth, TM) : '—');
        const lyMonth = monthStart(now, -12);
        const lyClose = figuresFromSnapshot(this.snapshots[monthKeyOf(lyMonth.getTime())])?.closing;
        const sinceLabel = formatMonth(lyMonth, { lang: getLang() });
        // Compared on the stock + dues part only (old dues and accounts are not kept per month).
        const cmp = vsItem(stock, lyClose, t('ui.money.stock_vs', { when: sinceLabel }));
        this.html('moneyWorthCompare', seeStock && Number.isFinite(stock) ? compareHtml([cmp]) : '');
        this.html('moneyWorthTakeaway', seeStock ? takeawayHtml(worthTakeaways({ worth, change: null, receivable: dues.receivable.total, sinceLabel, accountsKnown: accounts !== null || !cfg.netWorthTerms.includes('accounts') })) : '');
        const drawerWhy = drawerKnown ? '' : t(`ui.money.drawer_${drawer.state}`, { days: DRAWER_MAX_AGE_DAYS });
        this.html('moneyWorthCaveats', warningNotesHtml('money-worth', 'moneyWorthWarn', [(seeStock && worth !== null && cfg.netWorthTerms.includes('drawer') && !drawerKnown
            ? `<div class="notice warn ins-caveat">${icon('triangle', 'i-sm')}<span class="grow"><span class="sr-only">⚠ </span>${esc(t('ui.money.worth_no_drawer', { why: drawerWhy }))}</span></div>` : ''),
            seeStock ? doubtfulRatesNoticeHtml(['purchase']) : '']));
        const go = (link) => `<button type="button" class="btn btn-ghost btn-sm" data-go="${esc(link)}">${esc(t(`ui.money.home_${link.replace(/-/g, '_')}`))} ›</button>`;
        const term = (label, value, link, ref) => `<div class="row ins-line"><span class="row-main">${esc(t(label))}</span><span class="row-trail"><span class="row-amt"${ref ? ` data-metric-ref="${ref}"` : ''}>${moneyHtml(value, TM)}</span> ${go(link)}</span></div>`;
        // C9 not known (loading, not loaded, no count in 30 days): "—" and why, never ₹0 (#92).
        // F1/F3: while today's drawer is open it is the expected cash now (C7), the last count under it.
        const countedOn = drawer.date ? t('ui.money.drawer_counted_on', { day: formatDay(parseLocalDate(drawer.date), { lang: getLang(), year: false }) }) : t('ui.money.drawer_now');
        const drawerMeta = drawer.state === 'open' ? countedOn : drawerKnown ? '' : drawerWhy;
        const drawerRow = `<div class="row ins-line" data-drawer="${esc(drawer.state)}"><span class="row-main"><span class="row-title">${esc(t(drawer.state === 'open' ? 'ui.money.drawer_cash' : drawerKnown ? 'ui.money.drawer_last' : 'ui.money.drawer_cash'))}</span>`
            + `${drawerMeta ? `<span class="row-meta">${esc(drawerMeta)}</span>` : ''}</span>`
            + `<span class="row-trail"><span class="row-amt" data-metric-ref="${drawer.state === 'open' ? 'C7' : 'C9'}">${drawerKnown ? moneyHtml(drawer.amount, TM) : '—'}</span> ${go('cash-management')}</span></div>`;
        const accountsNote = !seeAccounts && this.cfg().netWorthTerms.includes('accounts')
            ? `<div class="row ins-line"><span class="row-main">${esc(t('ui.money.other_accounts'))}</span><span class="row-meta">${esc(t('ui.money.accounts_owner_manager'))}</span></div>` : '';
        this.html('moneyWorthTerms',
            (seeStock && cfg.netWorthTerms.includes('stock') ? term('ui.money.stock_value', stock, 'stock', 'S4') : '')
            + (cfg.netWorthTerms.includes('receivable') ? term('ui.money.to_receive', dues.receivable.total, 'due', 'O4') : '')
            + (cfg.netWorthTerms.includes('drawer') ? drawerRow : '')
            + (cfg.netWorthTerms.includes('accounts') ? `<div class="row ins-line"><span class="row-main">${esc(t('ui.money.other_accounts'))}</span><span class="row-amt" data-input>${moneyHtml(accounts, TM)}</span></div>` : accountsNote)
            + term('ui.money.to_pay', -dues.payable.total, 'due', 'O3')
            + (seeStock ? `<div class="row ins-line ins-total"><span class="row-main">${esc(t('ui.money.net_worth'))}</span><span class="row-amt" data-metric-ref="M15">${moneyHtml(worth, TM)}</span></div>` : ''));
        const list = this.accounts();
        const state = this.sharedAccounts.state;
        const edit = this.canEditAccounts();
        const lang = getLang();
        const accIcon = (a) => (a.type === 'liability' ? icon('coins', 'i-sm') : icon('building', 'i-sm'));
        const old = list ? oldAccounts(list, now) : [];
        const asOfText = (a) => (a.asOf ? t('ui.money.acc_as_of', { day: formatDay(parseLocalDate(a.asOf), { lang, year: false }) }) : t('ui.money.acc_no_date'));
        const accRow = (a) => {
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
