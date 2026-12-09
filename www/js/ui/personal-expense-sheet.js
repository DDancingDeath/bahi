/**
 * @fileoverview Today › Personal exp. (D-068): a sheet to note a personal expense (vegetables and so on: money taken
 * for oneself, not the shop's) and the day's entries. Amount, note, Cash / Online (Cash by default) and the date.
 * A member or manager with Add own personal expenses sees only their own entries of the day (one small query);
 * the owner and roles with Personal expenses see everyone's. Personal expenses never count as business expenses or
 * in profit; paid in cash they leave the drawer (docs/calculations.md T5, C3).
 * @module ui/personal-expense-sheet
 */

import { AppState } from '../utils/state.js';
import { FirebaseService } from '../firebase/firestore-service.js';
import { UIManager, buildSheet, openSheet, closeSheet } from './ui-manager.js';
import { Helpers } from '../utils/helpers.js';
import { icon } from './icons.js';
import { infoTipHtml } from './info-tip.js';
import { emptyState } from './components.js';
import { t } from '../i18n/index.js';
import { canOpenTab, can } from '../utils/role-access.js';
import { canAddPersonalExpenses, personalDayKey } from '../utils/personal-expenses.js';
import { DEFAULT_EXPENSE_MODE, expenseDateFields, expenseDayRange, validateExpenseEntry } from '../utils/expense-entry.js';
import { entryAmount } from '../utils/calc/billing.js';
import { expenseMode, isPersonalExpense, moneyText } from '../utils/money.js';
import { toLocalISODate } from '../utils/dates.js';
import { friendlyError } from '../utils/friendly-error.js';
import { saveFailedText, EXPENSE_UNCONFIRMED_KEY } from '../utils/storage-full.js';

const esc = (/** @type {*} */ s) => Helpers.escapeHtml(String(s ?? ''));

/**
 * The personal expense a phone saves from the sheet.
 * @param {{amount: number, note: string, mode: string, day: string}} entry
 * @param {Date} [now]
 * @returns {Object}
 */
export function personalExpenseFrom({ amount, note, mode, day }, now = new Date()) {
    return {
        type: note.trim() || t('ui.personal.default_note'),
        personName: '',
        amount,
        remarks: '',
        category: 'personal',
        paymentMode: mode,
        ...expenseDateFields(day, now),
        timestamp: now.getTime(),
        createdBy: AppState.currentUser ? AppState.currentUser.uid : 'unknown',
        createdByName: AppState.userName || (AppState.currentUser ? AppState.currentUser.email : 'Unknown')
    };
}

/** Whether this phone shows everyone's personal entries (it has the rows), not only the user's own. */
const seesAll = () => !!FirebaseService.personalRowsLoaded?.();

export const PersonalExpenseSheet = {
    /** @type {?HTMLElement} */
    overlay: null,
    mode: DEFAULT_EXPENSE_MODE,
    /** A save this phone has not confirmed yet ({ id, day }): the next save reuses its id (#153). */
    /** @type {?{id: string, day: string, timestamp: number, date: string}} */
    pending: null,

    /** Whether the signed-in role may add one. */
    allowed() {
        return canAddPersonalExpenses(/** @type {string} */ (AppState.userRole), AppState.settings?.roleAccess);
    },

    open() {
        if (!this.allowed()) return;
        this.close();
        this.pending = null;
        const { overlay, title, body, footer } = buildSheet({ labelId: 'personalExpTitle', title: t('ui.personal.title') });
        const head = document.createElement('div');
        head.className = 'dialog-head';
        title.before(head);
        head.appendChild(title);
        title.insertAdjacentHTML('beforeend', ` ${infoTipHtml(t('ui.personal.help'))}`);
        const x = document.createElement('button');
        x.type = 'button';
        x.className = 'btn btn-ghost btn-icon';
        x.dataset.dismiss = '';
        x.setAttribute('aria-label', t('ui.common.close'));
        x.title = t('ui.common.close');
        x.innerHTML = icon('x');
        x.addEventListener('click', () => this.close());
        head.appendChild(x);

        const range = expenseDayRange({ role: /** @type {string} */ (AppState.userRole), roleAccess: AppState.settings?.roleAccess });
        this.mode = DEFAULT_EXPENSE_MODE;
        body.classList.add('pexp');
        body.innerHTML = `
            <div class="pexp-line">
                <input type="text" class="input pexp-amount" id="peAmount" inputmode="decimal" autocomplete="off" enterkeyhint="next"
                    placeholder="₹" aria-label="${esc(t('ui.expenses.amount'))}">
                <input type="text" class="input pexp-note" id="peNote" enterkeyhint="done" maxlength="80"
                    placeholder="${esc(t('ui.personal.note_ph'))}" aria-label="${esc(t('ui.personal.note'))}">
            </div>
            <div class="pexp-line">
                <div class="seg pexp-mode" role="group" aria-label="${esc(t('ui.expenses.paid_by'))}">
                    <button type="button" data-pe-mode="cash" aria-pressed="true">${esc(t('ui.expenses.mode_cash'))}</button>
                    <button type="button" data-pe-mode="online" aria-pressed="false">${esc(t('ui.expenses.mode_online'))}</button>
                </div>
                <input type="date" class="input pexp-date" id="peDate" value="${esc(range.max)}" max="${esc(range.max)}"${range.min ? ` min="${esc(range.min)}"` : ''}
                    aria-label="${esc(t('ui.expenses.date'))}">
            </div>
            <h3 class="pexp-title" id="peListTitle">${esc(t(seesAll() ? 'ui.personal.today_all' : 'ui.personal.today_mine'))}</h3>
            <div class="panel today-stack pexp-list" id="peList" aria-labelledby="peListTitle" aria-live="polite"></div>
            ${seesAll() && canOpenTab('expenses', /** @type {string} */ (AppState.userRole)) && can(/** @type {string} */ (AppState.userRole), 'personalExpenses', AppState.settings?.roleAccess)
                ? `<button type="button" class="btn btn-ghost btn-sm pexp-all" id="peAll">${esc(t('ui.personal.all'))}${icon('chevR', 'i-sm')}</button>` : ''}`;
        body.querySelectorAll('[data-pe-mode]').forEach(b => b.addEventListener('click', () => this.setMode(/** @type {HTMLElement} */ (b).dataset.peMode || 'cash')));
        body.querySelector('#peAll')?.addEventListener('click', () => this.openAll());
        body.querySelector('#peNote')?.addEventListener('keydown', (e) => {
            if (/** @type {KeyboardEvent} */ (e).key === 'Enter') { e.preventDefault(); this.save(); }
        });
        const save = document.createElement('button');
        save.type = 'button';
        save.className = 'btn btn-primary';
        save.id = 'peSave';
        save.textContent = t('ui.common.save');
        save.addEventListener('click', () => this.save());
        footer.appendChild(save);
        overlay.addEventListener('click', (e) => { if (e.target === overlay) this.close(); });
        document.body.appendChild(overlay);
        this.overlay = overlay;
        openSheet(overlay, { focus: /** @type {HTMLElement} */ (body.querySelector('#peAmount')) });
        return this.renderList();
    },

    close() {
        if (!this.overlay) return;
        closeSheet(this.overlay);
        this.overlay.remove();
        this.overlay = null;
    },

    /** @param {string} mode */
    setMode(mode) {
        this.mode = mode === 'online' ? 'online' : 'cash';
        this.overlay?.querySelectorAll('[data-pe-mode]').forEach(b => b.setAttribute('aria-pressed', String(/** @type {HTMLElement} */ (b).dataset.peMode === this.mode)));
    },

    openAll() {
        this.close();
        Promise.resolve(window.app?.nav?.showTab?.('expenses'))
            .then(() => window.app?.expenses?.filterExpenseTab?.('personal'))
            .catch(e => console.warn('Personal expenses page not opened:', e));
    },

    /**
     * Today's entries: everyone's from memory on a phone with the rows, else the user's own (one query).
     * @returns {Promise<Array<Object>>}
     */
    async todayRows() {
        const day = toLocalISODate(new Date());
        if (seesAll()) {
            return (AppState.expensesHistory || [])
                .filter(e => isPersonalExpense(e) && (e.day || personalDayKey(e.date)) === day)
                .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
        }
        return FirebaseService.myPersonalExpenses(day);
    },

    async renderList() {
        const host = this.overlay?.querySelector('#peList');
        if (!host) return;
        let rows;
        try {
            rows = await this.todayRows();
        } catch (e) {
            console.warn('Personal expenses of today not loaded:', e);
            rows = null;
        }
        if (!this.overlay?.contains(host)) return;
        const all = seesAll();
        host.innerHTML = rows === null
            ? emptyState({ title: t('ui.personal.not_loaded') })
            : rows.length
                ? rows.map(r => `<div class="row"><span class="row-main"><span class="row-title">${esc(r.type || t('ui.personal.default_note'))}</span>`
                    + `${all && r.createdByName ? `<span class="row-meta">${esc(r.createdByName)}</span>` : ''}</span>`
                    + `${expenseMode(r) === 'online' ? `<span class="tag">${esc(t('ui.expenses.mode_online'))}</span>` : ''}`
                    + `<span class="row-amt">${esc(moneyText(Number(r.amount) || 0))}</span></div>`).join('')
                : emptyState({ title: t('ui.personal.none_today') });
    },

    save() {
        return Helpers.runExclusive('personal-exp', '#peSave', () => this._save());
    },

    async _save() {
        const box = this.overlay;
        if (!box) return false;
        const amountEl = /** @type {HTMLInputElement} */ (box.querySelector('#peAmount'));
        const noteEl = /** @type {HTMLInputElement} */ (box.querySelector('#peNote'));
        const dateEl = /** @type {HTMLInputElement} */ (box.querySelector('#peDate'));
        // Whole rupees (MONEY-ROUND, #129)
        const amount = entryAmount(amountEl.value);
        if (!amount || amount <= 0) {
            UIManager.showToast(t('msg.common.enter_valid_amount'), 'warning');
            amountEl.focus();
            return false;
        }
        const now = new Date();
        const day = dateEl.value || toLocalISODate(now);
        const problem = validateExpenseEntry({ day, mode: this.mode }, { role: /** @type {string} */ (AppState.userRole), roleAccess: AppState.settings?.roleAccess, now });
        if (problem) {
            UIManager.showToast(t(problem.key, problem.params), 'warning');
            return false;
        }
        const expense = personalExpenseFrom({ amount, note: noteEl.value, mode: this.mode, day }, now);
        const pending = this.pending && this.pending.day === expense.day ? this.pending : null;
        // Sent again unchanged, the second write changes nothing on the server (#153)
        if (pending) Object.assign(expense, { timestamp: pending.timestamp, date: pending.date });
        const { record, committed, stored } = FirebaseService.startSaveExpense(expense, { id: pending?.id });
        committed.then(() => { if (this.pending?.id === record.id) this.pending = null; }, () => {});
        committed.catch(err => {
            console.error('Personal expense save failed:', err);
            if (this.pending?.id === record.id) this.pending = null;
            UIManager.showToast(saveFailedText(err, t('msg.expenses.expense_not_saved', { value: friendlyError(err) })), 'error');
            this.refreshViews();
        });
        this.refreshViews();
        const ok = await stored;
        if (ok === null) {
            this.pending = { id: record.id, day: expense.day, timestamp: expense.timestamp, date: expense.date };
            UIManager.showToast(t(EXPENSE_UNCONFIRMED_KEY), 'warning');
            return false;
        }
        if (this.pending?.id === record.id) this.pending = null;
        if (ok !== true) return false;
        UIManager.hapticFeedback?.('light');
        UIManager.showToast(t('msg.expenses.personal_expense_saved'));
        amountEl.value = '';
        noteEl.value = '';
        this.setMode(DEFAULT_EXPENSE_MODE);
        amountEl.focus();
        committed.then(() => this.refreshViews(), () => {});
        return true;
    },

    /** Today, the drawer and the sheet's list after a save. */
    refreshViews() {
        this.renderList();
        try {
            if (document.getElementById('todayTotalIn')) window.app?.day?.loadTodayData?.();
            window.app?.cashManagement?.calculateTodayTransactions?.()?.catch?.((/** @type {*} */ e) => console.error('Cash refresh after expense failed:', e));
        } catch (e) {
            console.error('Refresh after personal expense failed:', e);
        }
    }
};
