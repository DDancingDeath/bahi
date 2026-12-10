/**
 * @fileoverview Expenses Module
 * Handles business and personal expense tracking
 * Supports expense categorization, history, and receipt printing
 * @module modules/miscellaneous
 */

import { AppState } from '../utils/state.js';
import { on, REFRESH } from '../utils/events.js';
import { UIManager, openSheet, closeSheet } from '../ui/ui-manager.js';
import { FirebaseService } from '../firebase/firestore-service.js';
import { Helpers } from '../utils/helpers.js';
import { AuditService } from '../services/audit.js';
import { attachOlderHistoryScroll } from '../ui/infinite-scroll.js';
import { isFullHistoryLoaded, historyLoadedFrom, formatWindowDate } from '../utils/history-window.js';
import { EXPENSE_LOCKED_KEY, isPermissionDenied } from '../utils/record-permissions.js';
import { askReason, voidedBannerHtml } from '../ui/bill-status.js';
import { SyncStatus } from '../ui/sync-status.js';
import { t } from '../i18n/index.js';
import { friendlyError } from '../utils/friendly-error.js';
import { saveFailedText, EXPENSE_UNCONFIRMED_KEY } from '../utils/storage-full.js';
import { refusedForClock } from '../utils/clock-skew.js';
import { moneyHtml, moneyInText, emptyState, skeleton } from '../ui/components.js';
import { icon } from '../ui/icons.js';
import { syncFilterCount, toggleFilterPanel } from '../ui/filter-panel.js';

const tx = (key, params) => Helpers.escapeHtml(t(key, params));
import { can, canOpenTab, canVoidExpenseWith } from '../utils/role-access.js';
import { expenseTypeLabelKey, isLinkedExpense } from '../utils/linked-expense.js';
import { expenseMode, formatAmount, isActiveExpense, isPersonalExpense, moneyText } from '../utils/money.js';
import { entryAmount } from '../utils/calc/billing.js';
import { DEFAULT_EXPENSE_MODE, expenseDateFields, expenseDayRange, isEditedExpense, validateExpenseEntry } from '../utils/expense-entry.js';
import { toLocalISODate, formatDate, formatDayTime } from '../utils/dates.js';
import { personalDayKey } from '../utils/personal-expenses.js';
import { sessionForDate } from '../utils/cash-session.js';
import { expenseTemplates, expenseTotals, expenseTypes, filterExpenses, isExpenseSearch, sameExpenseType } from '../utils/expense-list.js';

/** Expense save / print buttons, disabled while one is being saved (#95). */
const EXPENSE_BUTTONS = '[data-expense-save]';

/** Business / Personal buttons of the page. */
const EXPENSE_TABS = '#expenses .exp-seg > button';

/** An input of a section's form: formField('business', 'Amount') → #businessExpenseAmount. */
const formField = (category, name) => document.getElementById(`${category}Expense${name}`);

/** How long the "saved" toast waits to learn whether a back-dated cash day is closed (#118). */
const CLOSED_DAY_WAIT_MS = 1500;

/** Escaped "Cash" / "Online" of an expense (EXP-MODE; no mode = cash). */
/** A stored system type ("Bills", #437) in the app's language; anything typed stays as typed. */
/** The note on an expense that counts a payment kept elsewhere (#437, #373). */
const linkedNoteKey = (e) => (e?.recurringBillId ? 'ui.expenses.linked_bill' : e?.workerId ? 'ui.expenses.linked_salary' : '');
const typeLabel = (type) => { const key = expenseTypeLabelKey(type); return key ? t(key) : (type ?? ''); };
const modeLabel = (expense) => tx(expenseMode(expense) === 'online' ? 'ui.expenses.mode_online' : 'ui.expenses.mode_cash');

/** The signed-in user, as canVoidExpenseWith expects it. */
const currentUserInfo = () => ({ uid: AppState.currentUser?.uid, role: AppState.userRole, raw: AppState.settings?.roleAccess });

/**
 * Expenses Manager - Manages expense operations
 * @class ExpensesManager
 */
export class ExpensesManager {
    /**
     * Expense being edited ({ id, category, expense }), or null (2026-12-04): its section's form holds
     * it, and the next save of that category voids it and saves the corrected one (`replacesId`) in one
     * transaction. Nothing changes until that save.
     * @type {{id: string, category: string, expense: Object}|null}
     */
    static replacing = null;

    /** Voided expenses are shown in the lists (struck through) when on. */
    static showVoided = false;

    /** Search of each section's list (#90): words and an expense type ('' = any). */
    static search = { business: { text: '', type: '' }, personal: { text: '', type: '' } };

    /** Quick fill entries on screen per section (#90), in dropdown order. */
    static templates = { business: [], personal: [] };

    /**
     * New expense whose save this phone has not confirmed yet ({ id, category }):
     * the next save of that category reuses the id (#153).
     * @type {{id: string, category: string}|null}
     */
    static pendingExpense = null;

    /**
     * Create a new expense. Expenses are never changed in place (#99): an Edit
     * voids the old one and saves a new one with `replacesId` (persistEdit).
     * @param {Object} expense - Expense built from the form
     * @returns {Promise<false|null>} false when saved; null if this phone refused it
     *   or has not confirmed storing it (message already shown)
     */
    static async persistExpense(expense) {
        const replacing = this.replacing?.category === expense.category ? this.replacing : null;
        if (replacing) return this.persistEdit(expense, replacing);
        // Shown at once (also offline); the listener reconciles it (#89). A save
        // after "not confirmed" reuses that expense's id so it can't duplicate.
        const pending = this.pendingExpense?.category === expense.category ? this.pendingExpense : null;
        // Sent again unchanged, the second write changes nothing on the server (firestore.rules, #99)
        if (pending && pending.day === expense.day) Object.assign(expense, { timestamp: pending.timestamp, date: pending.date });
        const { record, committed, stored } = FirebaseService.startSaveExpense(expense, { id: pending?.id });
        const forget = () => { if (this.pendingExpense?.id === record.id) this.pendingExpense = null; };
        committed.catch(async err => {
            console.error('Expense save failed:', err);
            forget();
            UIManager.showToast(await refusedForClock(err)
                ? t('msg.common.phone_clock_wrong_save')
                : saveFailedText(err, t('msg.expenses.expense_not_saved', { value: friendlyError(err) })), 'error');
            this.refreshExpenseViews();
        });
        this.refreshExpenseViews();
        // Not "saved" unless this phone stored it: refused (storage full, #153) or
        // still unconfirmed after a few seconds keeps the form
        const ok = stored ? await stored : true;
        if (ok === null) {
            this.pendingExpense = { id: record.id, category: expense.category, day: expense.day, timestamp: expense.timestamp, date: expense.date };
            UIManager.showToast(t(EXPENSE_UNCONFIRMED_KEY), 'warning');
            return null;
        }
        forget();
        if (ok !== true) return null;
        return false;
    }

    /**
     * Saves an Edit (2026-12-04): the old expense is voided (reason "Edited") and the corrected one saved
     * with `replacesId`, in one transaction. Needs the internet, as a void; on any failure nothing
     * changed and the form keeps the entry.
     * @param {Object} expense from the form
     * @param {{id: string, category: string, expense: Object}} replacing
     * @returns {Promise<false|null>} false when saved; null when not (message shown)
     */
    static async persistEdit(expense, replacing) {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            UIManager.showToast(t('msg.expenses.void_needs_internet'));
            return null;
        }
        const old = this.findExpense(replacing.id, replacing.category) || replacing.expense;
        if (!canVoidExpenseWith(old, currentUserInfo())) {
            UIManager.showToast(t(EXPENSE_LOCKED_KEY), 4000);
            return null;
        }
        const audit = AuditService.entry(AuditService.ACTIONS.EDIT_EXPENSE, {
            expenseId: replacing.id,
            category: replacing.category,
            before: { amount: old.amount, type: old.type ?? '', day: old.day || personalDayKey(old.date), paymentMode: expenseMode(old) },
            after: { amount: expense.amount, type: expense.type, day: expense.day, paymentMode: expense.paymentMode }
        });
        try {
            const { record } = await FirebaseService.replaceExpense(replacing.id, expense, { audit });
            expense.id = record.id;
            expense.replacesId = record.replacesId;
        } catch (error) {
            console.error('Expense edit failed:', error);
            UIManager.showToast(isPermissionDenied(error) ? t(EXPENSE_LOCKED_KEY)
                : error?.code === 'already-voided' ? t('msg.expenses.already_voided')
                    : error?.code === 'linked' ? t('msg.expenses.edit_linked')
                        : error?.code === 'wrong-section' ? t('msg.expenses.edit_wrong_section')
                            : t('msg.expenses.edit_failed'), 5000);
            this.refreshExpenseViews();
            return null;
        }
        if (this.replacing === replacing) this.stopReplacing(false);
        this.refreshExpenseViews();
        return false;
    }

    /**
     * The expense in a section's form, checked (#118: day and mode too), or null
     * after telling the user what is wrong. Editing keeps the expense's date.
     * @param {'business'|'personal'} category
     * @returns {?Object}
     */
    static expenseFromForm(category) {
        const type = formField(category, 'Type').value.trim();
        const personName = formField(category, 'Person').value.trim();
        // Whole rupees (MONEY-ROUND, #129): ₹0.40 is not an amount
        const amount = entryAmount(formField(category, 'Amount').value);
        const remarks = formField(category, 'Remarks').value.trim();

        if (!type) {
            UIManager.showModal(t('msg.expenses.enter_expense_type'));
            return null;
        }

        if (!amount || amount <= 0) {
            UIManager.showModal(t('msg.common.enter_valid_amount'));
            return null;
        }

        const now = new Date();
        const mode = formField(category, 'Mode')?.value || DEFAULT_EXPENSE_MODE;
        // A day the user didn't pick is today at save time (a form left open over midnight, #118)
        const dateInput = formField(category, 'Date');
        const day = dateInput?.dataset.picked && dateInput.value ? dateInput.value : toLocalISODate(now);
        const problem = validateExpenseEntry({ day, mode }, { role: AppState.userRole, roleAccess: AppState.settings?.roleAccess, now });
        if (problem) {
            // The day and mode are in the closed details row: open it to show what to fix
            this.setDetailsOpen(category, true);
            UIManager.showModal(t(problem.key, problem.params));
            return null;
        }

        return {
            type,
            personName,
            amount,
            remarks,
            category,
            paymentMode: mode,
            ...expenseDateFields(day, now),
            // Save time: the members' edit window counts from it, the expense's day is `date` / `day`
            timestamp: now.getTime(),
            createdBy: AppState.currentUser ? AppState.currentUser.uid : 'unknown',
            createdByName: AppState.userName || (AppState.currentUser ? AppState.currentUser.email : 'Unknown')
        };
    }

    /**
     * Date and mode inputs of both sections (#118): the days the role may pick,
     * today unless the user picked another day.
     */
    static prepareExpenseForms() {
        const range = expenseDayRange({ role: AppState.userRole, roleAccess: AppState.settings?.roleAccess });
        ['business', 'personal'].forEach(category => {
            const input = formField(category, 'Date');
            if (!input) return;
            input.max = range.max;
            if (range.min) input.min = range.min;
            else input.removeAttribute('min');
            if (!input.dataset.prepared) {
                input.dataset.prepared = '1';
                // Picking today is the same as not picking: it follows the clock
                input.addEventListener('change', () => {
                    if (input.value && input.value !== toLocalISODate(new Date())) input.dataset.picked = '1';
                    else delete input.dataset.picked;
                });
            }
            input.disabled = false;
            if (!input.dataset.picked || !input.value) input.value = range.max;
            const box = formField(category, 'Details');
            if (box && !box.dataset.prepared) {
                box.dataset.prepared = '1';
                box.addEventListener('change', () => this.updateDetailsSummary(category));
                box.addEventListener('input', () => this.updateDetailsSummary(category));
            }
            this.updateDetailsSummary(category);
        });
    }

    /**
     * The closed details row of a form (2026-12-04): "Today · Cash", the day as "3 Dec" when it
     * isn't today, then the remarks when there are any.
     * @param {'business'|'personal'} category
     * @returns {string} plain text
     */
    static detailsSummary(category) {
        const today = toLocalISODate(new Date());
        const day = formField(category, 'Date')?.value || today;
        const mode = formField(category, 'Mode')?.value || DEFAULT_EXPENSE_MODE;
        const remarks = formField(category, 'Remarks')?.value.trim() || '';
        return [
            day === today ? t('ui.expenses.details_today') : formatDate(day, 'datetime'),
            t(mode === 'online' ? 'ui.expenses.mode_online' : 'ui.expenses.mode_cash'),
            remarks
        ].filter(Boolean).join(' · ');
    }

    /** @param {'business'|'personal'} category */
    static updateDetailsSummary(category) {
        const el = formField(category, 'DetailsSummary');
        if (el) el.textContent = this.detailsSummary(category);
    }

    /**
     * Opens or closes a form's Date / Paid by / Remarks (closed by default and after a save).
     * @param {'business'|'personal'} category
     * @param {boolean} open
     */
    static setDetailsOpen(category, open) {
        const toggle = formField(category, 'DetailsToggle');
        const body = formField(category, 'DetailsBody');
        if (toggle) toggle.setAttribute('aria-expanded', String(open));
        if (body) body.hidden = !open;
    }

    /** @param {'business'|'personal'} category */
    static toggleDetails(category) {
        this.setDetailsOpen(category, formField(category, 'DetailsToggle')?.getAttribute('aria-expanded') !== 'true');
    }

    /**
     * "Saved" toast. A new cash expense dated on an earlier day whose cash is
     * already closed adds that the closed day's figures won't change (#118):
     * the closed session keeps the totals it was counted with.
     * @param {string} key i18n key of the saved message
     * @param {Object} expense
     */
    static async showSavedToast(key, expense) {
        const text = t(key);
        if (expenseMode(expense) !== 'cash' || !expense.day || expense.day >= toLocalISODate(new Date())) {
            UIManager.showToast(text);
            return;
        }
        if (await this.cashDayClosed(expense.day)) UIManager.showToast(t('msg.expenses.saved_cash_day_closed', { message: text }), 5000);
        else UIManager.showToast(text);
    }

    /**
     * Whether a day's cash is closed (waits at most CLOSED_DAY_WAIT_MS; unknown = not closed).
     * @param {string} day YYYY-MM-DD
     * @returns {Promise<boolean>}
     */
    static async cashDayClosed(day) {
        try {
            const timeout = new Promise(resolve => setTimeout(() => resolve(null), CLOSED_DAY_WAIT_MS));
            const sessions = await Promise.race([FirebaseService.loadCashSessionsForDate(day), timeout]);
            return !!sessionForDate(sessions || [], day)?.signedOut;
        } catch (e) {
            console.warn('Expense: cash day not checked:', e?.code || e);
            return false;
        }
    }

    /**
     * After a save or an abandoned edit: today and cash again.
     * @param {'business'|'personal'} category
     */
    static resetExpenseForm(category) {
        const input = formField(category, 'Date');
        if (input) {
            delete input.dataset.picked;
            input.value = '';
            input.disabled = false;
        }
        const mode = formField(category, 'Mode');
        if (mode) mode.value = DEFAULT_EXPENSE_MODE;
        this.setDetailsOpen(category, false);
        this.prepareExpenseForms();
        this.hideForm(category);
    }

    /**
     * Opens a section's form in its bottom sheet (a dialog from 600 px, D-078): the control row's +, or an Edit.
     * @param {'business'|'personal'} category
     */
    static openForm(category) {
        const sheet = formField(category, 'Sheet');
        if (sheet && !sheet.classList.contains('active')) openSheet(sheet);
    }

    /**
     * × (and Esc, Back or a tap outside, through its data-dismiss): an Edit is cancelled and the expense stays as
     * it was; a new entry keeps what was typed for the next +.
     * @param {'business'|'personal'} category
     */
    static closeForm(category) {
        if (this.replacing?.category === category) this.cancelExpenseEdit();
        this.hideForm(category);
    }

    /** @param {'business'|'personal'} category */
    static hideForm(category) {
        const sheet = formField(category, 'Sheet');
        if (sheet?.classList.contains('active')) closeSheet(sheet);
    }

    /**
     * Update expense person autocomplete options
     * Extracts unique person names from expense history
     */
    static updateExpensePersonOptions() {
        const uniquePersons = [...new Set(
            AppState.expensesHistory
                .filter(p => p.personName && p.personName.trim() !== '')
                .map(p => p.personName)
        )];
        
        const businessDatalist = document.getElementById('businessExpensePersonOptions');
        if (businessDatalist) {
            businessDatalist.innerHTML = uniquePersons.map(name => `<option value="${Helpers.escapeHtml(name)}">`).join('');
        }
        
        const personalDatalist = document.getElementById('personalExpensePersonOptions');
        if (personalDatalist) {
            personalDatalist.innerHTML = uniquePersons.map(name => `<option value="${Helpers.escapeHtml(name)}">`).join('');
        }
    }

    /**
     * Filter between business and personal expense tabs
     * @param {'business'|'personal'} view - Tab to display
     * @param {Event} [evt] - Optional click event for button styling
     */
    static filterExpenseTab(view, evt) {
        if (view === 'personal' && !can(AppState.userRole, 'personalExpenses', AppState.settings?.roleAccess)) {
            UIManager.showToast(t('msg.roles.section_not_allowed'));
            return;
        }
        if (this.replacing?.category !== view) this.cancelExpenseEdit();
        const tabs = [...document.querySelectorAll(EXPENSE_TABS)];
        const on = evt?.target?.closest?.('button') || tabs[view === 'business' ? 0 : 1];
        tabs.forEach(btn => btn.setAttribute('aria-pressed', String(btn === on)));

        document.getElementById('businessExpenseSection').hidden = view !== 'business';
        document.getElementById('personalExpenseSection').hidden = view === 'business';
    }

    /**
     * Save a business expense with loading indicator
     * Validates input, creates expense object, and saves to Firebase
     * @async
     * @returns {Promise<void>}
     */
    static saveBusinessExpense() {
        return Helpers.runExclusive('expense', EXPENSE_BUTTONS, () => this._saveBusinessExpense());
    }

    static async _saveBusinessExpense() {
        const expense = this.expenseFromForm('business');
        if (!expense) return;

        // Use withLoading for the Firebase operation
        let result = false;
        await UIManager.withLoading(async () => {
            result = await this.persistExpense(expense);
        });
        if (result === null) return;
        
        
        UIManager.hapticFeedback('medium');
        await this.showSavedToast('msg.expenses.business_expense_saved', expense);
        
        document.getElementById('businessExpenseType').value = '';
        document.getElementById('businessExpensePerson').value = '';
        document.getElementById('businessExpenseAmount').value = '';
        document.getElementById('businessExpenseRemarks').value = '';
        this.resetExpenseForm('business');
        
        if (window.app.finance && document.getElementById('financeOverviewSection') && document.getElementById('financeOverviewSection').style.display !== 'none') {
            window.app.finance.calculateOverview();
        }
        
        // Refresh cash management if available
        if (window.app.cashManagement) {
            window.app.cashManagement.calculateTodayTransactions()
                .catch(e => console.error('Cash refresh after expense failed:', e));
            window.app.cashManagement.updateUI();
        }
    }

    /**
     * Save a personal expense with loading indicator
     * Validates input, creates expense object, and saves to Firebase
     * @async
     * @returns {Promise<void>}
     */
    static savePersonalExpense() {
        return Helpers.runExclusive('expense', EXPENSE_BUTTONS, () => this._savePersonalExpense());
    }

    static async _savePersonalExpense() {
        const expense = this.expenseFromForm('personal');
        if (!expense) return;

        // Use withLoading for the Firebase operation
        let result = false;
        await UIManager.withLoading(async () => {
            result = await this.persistExpense(expense);
        });
        if (result === null) return;
        
        UIManager.hapticFeedback('medium');
        await this.showSavedToast('msg.expenses.personal_expense_saved', expense);
        
        
        document.getElementById('personalExpenseType').value = '';
        document.getElementById('personalExpenseAmount').value = '';
        document.getElementById('personalExpensePerson').value = '';
        document.getElementById('personalExpenseRemarks').value = '';
        this.resetExpenseForm('personal');
        
        if (window.app.finance && document.getElementById('financeOverviewSection') && document.getElementById('financeOverviewSection').style.display !== 'none') {
            window.app.finance.calculateOverview();
        }
        
        // Refresh cash management if available
        if (window.app.cashManagement) {
            window.app.cashManagement.calculateTodayTransactions()
                .catch(e => console.error('Cash refresh after expense failed:', e));
            window.app.cashManagement.updateUI();
        }
    }

    /**
     * Redraw every view that shows expenses after a local add/delete (#89).
     */
    static refreshExpenseViews() {
        try {
            if (document.getElementById('businessExpenseHistoryList') || document.getElementById('personalExpenseHistoryList')) {
                this.renderexpensesHistory();
            }
            if (document.getElementById('todayTotalIn')) window.app?.day?.loadTodayData?.();
        } catch (e) {
            console.error('Expense view refresh failed:', e);
        }
    }

    /**
     * Render all expense history (business + personal)
     */
    static renderexpensesHistory() {
        // Expenses loads on first visit (#66): nothing to draw before then
        if (!document.getElementById('expenses')) return;
        this.prepareExpenseForms();
        this.renderBusinessExpenseHistory();
        this.renderPersonalExpenseHistory();
    }

    /**
     * Render business expense history list
     */
    static renderBusinessExpenseHistory() {
        this.renderExpenseList('business', document.getElementById('businessExpenseHistoryList'));
    }

    /**
     * Expenses of a section for its list, newest first: the counted ones, and the
     * voided ones too when "Show voided" is on (#99).
     * @param {'business'|'personal'} category
     * @returns {Array<Object>}
     */
    static listedExpenses(category) {
        const ofCategory = (e) => e && e.id && (category === 'personal') === isPersonalExpense(e);
        const rows = AppState.expensesHistory.filter(ofCategory);
        if (this.showVoided) rows.push(...FirebaseService.voidedExpenses().filter(ofCategory));
        const listed = filterExpenses(rows, this.search[category]);
        return listed.sort((a, b) => (Helpers.parseDate(b.date)?.getTime() || 0) - (Helpers.parseDate(a.date)?.getTime() || 0));
    }

    /**
     * The search box and type filter of a section changed (#90): redraw its list.
     * @param {'business'|'personal'} category
     */
    static onSearch(category) {
        this.search[category] = {
            text: formField(category, 'Search')?.value || '',
            type: formField(category, 'TypeFilter')?.value || ''
        };
        if (category === 'personal') this.renderPersonalExpenseHistory();
        else this.renderBusinessExpenseHistory();
    }

    /**
     * Above a section's list (#90): today's and this month's totals (EXP-LIST),
     * the total of what a search shows, the type filter and the template chips.
     * @param {'business'|'personal'} category
     * @param {Array<Object>} listed rows on screen
     */
    static renderSectionTools(category, listed) {
        const counted = AppState.expensesHistory.filter(e => e && (category === 'personal') === isPersonalExpense(e));
        const totals = expenseTotals(counted, { now: new Date(), loadedFrom: isFullHistoryLoaded() ? null : historyLoadedFrom(), shown: listed });
        const box = formField(category, 'Totals');
        if (box) {
            const month = totals.partialMonth
                ? moneyInText(t('ui.expenses.total_month_since', { amount: formatAmount(totals.month), date: formatWindowDate(historyLoadedFrom()) }), totals.month)
                : moneyInText(t('ui.expenses.total_month', { amount: formatAmount(totals.month) }), totals.month);
            const shown = isExpenseSearch(this.search[category])
                ? ` · <strong>${moneyInText(t('ui.expenses.total_shown', { count: totals.shownCount, amount: formatAmount(totals.shown) }), totals.shown)}</strong>` : '';
            box.innerHTML = `${moneyInText(t('ui.expenses.total_today', { amount: formatAmount(totals.today) }), totals.today)} · ${month}${shown}`;
        }
        const filter = formField(category, 'TypeFilter');
        if (filter) {
            const want = this.search[category].type;
            const types = expenseTypes(counted);
            const picked = want ? types.find(type => sameExpenseType(type, want)) : '';
            if (want && !picked) types.unshift(want);
            // The list's spelling of the picked type (a newer entry may spell it in another case)
            if (picked) this.search[category].type = picked;
            const selected = picked || want;
            filter.innerHTML = `<option value="">${tx('ui.expenses.all_types')}</option>`
                + types.map(type => `<option value="${Helpers.escapeHtml(type)}"${type === selected ? ' selected' : ''}>${Helpers.escapeHtml(type)}</option>`).join('');
        }
        const voidedCount = (FirebaseService.voidedExpenses?.() || []).filter(e => e && (category === 'personal') === isPersonalExpense(e)).length;
        const voidedText = document.querySelector(`#${category}ExpenseFilters [data-expense-voided-text]`);
        if (voidedText) voidedText.textContent = t('ui.expenses.show_voided_n', { count: voidedCount });
        syncFilterCount(`${category}ExpenseFilterBtn`, `${category}ExpenseFilterCount`, (this.search[category].type ? 1 : 0) + (this.showVoided ? 1 : 0));
        const picker = formField(category, 'Templates');
        if (picker) {
            const templates = expenseTemplates(counted);
            this.templates[category] = templates;
            picker.hidden = templates.length === 0;
            picker.innerHTML = templates.length === 0 ? '' : `<option value="">${tx('ui.expenses.templates_label')}</option>`
                + templates.map((tpl, i) => `<option value="${i}">${Helpers.escapeHtml(tpl.type)}${tpl.personName ? ` · ${Helpers.escapeHtml(tpl.personName)}` : ''} · ${Helpers.escapeHtml(moneyText(tpl.amount, { small: true }))}</option>`).join('');
        }
    }

    /**
     * The Quick fill dropdown (#90; a dropdown, not chips, since 2026-12-04): fills the type,
     * name and amount of the form, then shows "Quick fill" again; the user checks the day and
     * mode and saves it (never saved by the pick).
     * @param {'business'|'personal'} category
     * @param {HTMLSelectElement} select
     */
    static applyTemplate(category, select) {
        const tpl = this.templates[category]?.[select?.value];
        if (select) select.value = '';
        if (!tpl) return;
        const set = (name, value) => { const el = formField(category, name); if (el) el.value = value; };
        set('Type', tpl.type);
        set('Person', tpl.personName);
        set('Amount', String(tpl.amount));
        formField(category, 'Amount')?.focus?.();
    }

    /**
     * One section's expense cards; voided ones struck through with a chip (#99).
     * @param {'business'|'personal'} category
     * @param {?HTMLElement} container
     */
    static renderExpenseList(category, container) {
        if (!container) return;
        const expenses = this.listedExpenses(category);
        // First load (F63): the rows' first answer is not in yet, so grey rows, not "No expenses"
        const loading = expenses.length === 0 && !isExpenseSearch(this.search[category]) && FirebaseService.expenseRowsLoaded?.() === false;
        this.attachExpenseScroll(container);
        this.renderSectionTools(category, expenses);
        if (loading) {
            container.innerHTML = skeleton({ label: t('ui.expenses.loading') });
            return;
        }
        if (expenses.length === 0) {
            const empty = isExpenseSearch(this.search[category]) ? t('ui.expenses.no_match') : this.emptyExpenseMessage(category);
            container.innerHTML = emptyState({ icon: 'banknote', title: empty });
            return;
        }
        container.innerHTML = `<div class="panel exp-list">${expenses.map(payment => {
            const voided = !isActiveExpense(payment);
            // An Edit's old entry says "Edited", not "Voided"; the entry that replaced it has a small "Edited" too
            const chipKey = voided ? (isEditedExpense(payment) ? 'ui.expenses.edited_chip' : 'ui.void.chip') : payment.replacesId ? 'ui.expenses.edited_chip' : '';
            // One line (D-078): type · person, when · mode, the chips and amount at the right; remarks in its details
            const who = payment.personName ? ` · ${Helpers.escapeHtml(payment.personName)}` : '';
            return `
            <div class="row row-1 exp-row${voided ? ' is-voided' : ''}" data-onclick="expenses.viewExpenseDetails('${Helpers.escapeJsAttr(payment.id)}', '${category}')">
                <div class="row-main">
                    <span class="row-title exp-row-type">${Helpers.escapeHtml(typeLabel(payment.type))}${who}</span>
                    <span class="row-meta">${Helpers.escapeHtml(formatDate(payment.date, 'datetime') || payment.date)} • ${modeLabel(payment)}</span>
                </div>
                <div class="row-trail">${chipKey ? `<span class="tag"${voided ? '' : ' data-edited'}>${tx(chipKey)}</span>` : ''}${SyncStatus.chipHtml(payment.id)}<span class="row-amt exp-row-amt">${moneyHtml(payment.amount, { exact: true })}</span></div>
            </div>`;
        }).join('')}</div>`;
    }

    /** "Show voided" switch of the expense lists (both sections follow it). */
    static toggleVoided(show) {
        this.showVoided = !!show;
        document.querySelectorAll('[data-expense-voided-toggle]').forEach(box => { box.checked = this.showVoided; });
        this.renderexpensesHistory();
    }

    /** @param {'business'|'personal'} category */
    static toggleFilters(category) {
        toggleFilterPanel(`${category}ExpenseFilters`, `${category}ExpenseFilterBtn`);
    }

    /**
     * Older expenses load one month at a time as the user scrolls the list: not before the first rows are in, a
     * skeleton while a month loads, then "No older expenses" at the end (F36).
     * @param {HTMLElement} container
     */
    static attachExpenseScroll(container) {
        attachOlderHistoryScroll(container, {
            noun: 'expenses',
            skeleton: true,
            enabled: () => FirebaseService.expenseRowsLoaded?.() !== false,
            onLoaded: () => this.renderexpensesHistory()
        });
    }

    /**
     * @param {'business'|'personal'} category
     * @returns {string} plain text
     */
    static emptyExpenseMessage(category) {
        const kind = category === 'personal' ? 'personal' : 'business';
        if (isFullHistoryLoaded()) return t(`ui.expenses.no_${kind}_expenses_recorded_yet`);
        return t(`ui.expenses.no_${kind}_since`, { date: formatWindowDate(historyLoadedFrom()) });
    }

    static renderPersonalExpenseHistory() {
        const container = document.getElementById('personalExpenseHistoryList');
        if (!container) return;
        if (!can(AppState.userRole, 'personalExpenses', AppState.settings?.roleAccess)) {
            container.innerHTML = '';
            return;
        }
        this.renderExpenseList('personal', container);
    }

    static async printExpenseReceipt(expense) {
        // Always use PrinterService for consistent preview/print experience
        if (window.app && window.app.printer) {
            await window.app.printer.printExpense(expense);
        } else {
            UIManager.showToast(t('msg.expenses.printer_service_not_available'));
        }
    }

    static saveAndPrintBusiness() {
        return Helpers.runExclusive('expense', EXPENSE_BUTTONS, () => this._saveAndPrintBusiness());
    }

    static async _saveAndPrintBusiness() {
        const expense = this.expenseFromForm('business');
        if (!expense) return;

        if (await this.persistExpense(expense) === null) return;
        
        UIManager.hapticFeedback('medium');
        await this.showSavedToast('msg.expenses.business_expense_saved', expense);
        
        document.getElementById('businessExpenseType').value = '';
        document.getElementById('businessExpensePerson').value = '';
        document.getElementById('businessExpenseAmount').value = '';
        document.getElementById('businessExpenseRemarks').value = '';
        this.resetExpenseForm('business');
        
        if (window.app.finance && document.getElementById('financeOverviewSection') && document.getElementById('financeOverviewSection').style.display !== 'none') {
            window.app.finance.calculateOverview();
        }

        // Print the expense
        this.printExpenseReceipt(expense).catch(e => {
            console.error('Expense print failed:', e);
            UIManager.showToast(t('msg.expenses.expense_saved_but_printing_failed'), 3500);
        });
    }

    /**
     * An expense of a section by id: a counted one, or a voided one (#99).
     * @param {string} expenseId
     * @param {'business'|'personal'} category
     * @returns {?Object}
     */
    static findExpense(expenseId, category) {
        const match = (p) => String(p.id) === String(expenseId) && (category === 'personal') === isPersonalExpense(p);
        return AppState.expensesHistory.find(match) || FirebaseService.voidedExpenses().find(match) || null;
    }

    static viewExpenseDetails(expenseId, category) {
        const expense = this.findExpense(expenseId, category);
        
        if (!expense) {
            UIManager.showToast(t('msg.expenses.expense_not_found'));
            return;
        }

        // Store current expense for edit/delete operations
        window.currentExpenseId = String(expense.id);
        window.currentExpenseCategory = category;

        // Hide what the rules would refuse (#99): void and edit inside the role's edit window
        const allowed = canVoidExpenseWith(expense, currentUserInfo());
        const editHintKey = allowed ? this.editBlockedKey(expense) : '';
        const content = `
            ${isEditedExpense(expense) ? this.editedBannerHtml(expense, category) : voidedBannerHtml(expense)}
            ${expense.replacesId && isActiveExpense(expense) ? `<div class="notice info" data-edited-from>${icon('history', 'i-sm')}<span class="grow">${tx('ui.expenses.edited_new')}</span>
                <button type="button" class="btn btn-text btn-sm" data-onclick="expenses.viewExpenseDetails('${Helpers.escapeJsAttr(String(expense.replacesId))}', '${Helpers.escapeJsAttr(category)}')">${tx('ui.expenses.open_old_version')}</button></div>` : ''}
            <div class="exp-detail-figure">
                <div class="metric-label">${tx('ui.outstanding.sort_amount')}</div>
                <div class="display-num">${moneyHtml(expense.amount, { exact: true })}</div>
            </div>
            <div class="panel">
                <div class="row exp-field"><span class="row-main exp-field-label">${icon('tag', 'i-sm')}${tx('ui.reports.pdf_type')}</span><span class="row-trail">${Helpers.escapeHtml(typeLabel(expense.type))}</span></div>
                <div class="row exp-field"><span class="row-main exp-field-label">${icon('grid', 'i-sm')}${tx('ui.expenses.d_category')}</span><span class="row-trail">${tx(category === 'personal' ? 'ui.expenses.personal_expenses' : 'ui.expenses.business_expenses')}</span></div>
                <div class="row exp-field"><span class="row-main exp-field-label">${icon('calendar', 'i-sm')}${tx('ui.history.date')}</span><span class="row-trail">${Helpers.escapeHtml(formatDate(expense.date, 'datetime') || expense.date)}</span></div>
                <div class="row exp-field"><span class="row-main exp-field-label">${icon('card', 'i-sm')}${tx('ui.expenses.d_paid_by')}</span><span class="row-trail">${modeLabel(expense)}</span></div>
                ${expense.personName ? `<div class="row exp-field"><span class="row-main exp-field-label">${icon('user', 'i-sm')}${tx('ui.expenses.d_person')}</span><span class="row-trail">${Helpers.escapeHtml(expense.personName)}</span></div>` : ''}
                ${expense.createdByName ? `<div class="row exp-field"><span class="row-main exp-field-label">${icon('users', 'i-sm')}${tx('ui.expenses.d_created_by')}</span><span class="row-trail">${Helpers.escapeHtml(expense.createdByName)}</span></div>` : ''}
            </div>
            ${expense.remarks ? `
            <div class="notice exp-detail-note">${icon('file', 'i-sm')}<div class="grow"><b>${tx('ui.expenses.d_remarks')}</b>${Helpers.escapeHtml(expense.remarks)}</div></div>
            ` : ''}
            ${linkedNoteKey(expense) ? `<p class="notice info" data-linked-bill>${tx(linkedNoteKey(expense))}</p>` : ''}
            ${editHintKey ? `<p class="notice info" id="expenseEditHint">${icon('info', 'i-sm')}<span class="grow">${tx(editHintKey)}</span></p>` : ''}
            ${this.mayLinkBill(expense, category) ? `<button type="button" class="btn btn-tonal btn-sm" data-onclick="recurring.linkFrom('${Helpers.escapeJsAttr(String(expense.id))}')">${tx('ui.expenses.link_bill')}</button>` : ''}
        `;

        document.getElementById('expenseDetailsContent').innerHTML = content;
        const voidBtn = document.getElementById('expenseVoidBtn');
        if (voidBtn) voidBtn.style.display = allowed ? '' : 'none';
        // Edit: shown wherever Void is; off (with the reason above) for a linked expense or a day the role can't enter now
        const editBtn = document.getElementById('expenseEditBtn');
        if (editBtn) {
            editBtn.style.display = allowed ? '' : 'none';
            editBtn.disabled = !!editHintKey;
            if (editHintKey) editBtn.setAttribute('aria-describedby', 'expenseEditHint');
            else editBtn.removeAttribute('aria-describedby');
        }
        UIManager.openSheet(document.getElementById('expenseDetailsOverlay'));
    }

    /**
     * The old entry of an Edit (voided with reason "Edited"): who edited it and when, and a link to the
     * entry that replaced it when that one is loaded.
     * @param {Object} expense
     * @param {'business'|'personal'} category
     * @returns {string} HTML
     */
    static editedBannerHtml(expense, category) {
        const when = formatDayTime(expense.voidedAt);
        const by = expense.voidedByName || '';
        const line = by ? tx('ui.expenses.edited_by', { name: by, when: when || '—' }) : (when ? tx('ui.expenses.edited_when', { when }) : '');
        const newer = AppState.expensesHistory.find(e => e && String(e.replacesId) === String(expense.id)
            && (category === 'personal') === isPersonalExpense(e));
        return `<div class="notice bill-voided-notice" role="status" data-edited-old>
            <span class="voided-chip">${tx('ui.expenses.edited_chip')}</span>
            <div class="bill-voided-notice__reason">${tx('ui.expenses.edited_old')}</div>
            ${line ? `<div class="bill-voided-notice__by">${line}</div>` : ''}
            ${newer ? `<button type="button" class="btn btn-text btn-sm" data-onclick="expenses.viewExpenseDetails('${Helpers.escapeJsAttr(String(newer.id))}', '${Helpers.escapeJsAttr(category)}')">${tx('ui.expenses.open_new_version')}</button>` : ''}
        </div>`;
    }

    /**
     * Why Edit is off for an expense the user may void, as an i18n key ('' = it may be edited): a
     * recurring-bill payment or a worker's pay is changed on its page; a day older than the role may
     * enter now can only be voided (EXP-MODE).
     * @param {Object} expense
     * @returns {string}
     */
    static editBlockedKey(expense) {
        if (!isActiveExpense(expense)) return '';
        if (expense.recurringBillId) return 'ui.expenses.edit_linked_bill';
        if (expense.workerId) return 'ui.expenses.edit_linked_salary';
        return this.editDayProblem(expense) ? 'ui.expenses.edit_too_old' : '';
    }

    /**
     * "Link to a recurring bill" (#437): an active business expense not linked yet, for anyone who sees
     * Recurring bills; the link is made there (the payment and the expense in one batch).
     */
    static mayLinkBill(expense, category) {
        return category !== 'personal' && isActiveExpense(expense) && !isLinkedExpense(expense) && Number.isInteger(Number(expense.amount))
            && !!AppState.userRole && canOpenTab('recurring', AppState.userRole, AppState.settings?.roleAccess);
    }

    static closeExpenseDetails() {
        UIManager.closeSheet(document.getElementById('expenseDetailsOverlay'));
        window.currentExpenseId = null;
        window.currentExpenseCategory = null;
    }

    /**
     * Voids the open expense with a reason (#99): it stays in the list, struck
     * through, and counts in no total. A cash expense's money goes back into its
     * day's drawer while that day's cash is open; a closed day keeps its count.
     * @returns {Promise<boolean>} true when voided
     */
    static async voidExpenseFromModal() {
        const category = window.currentExpenseCategory;
        const expense = this.findExpense(window.currentExpenseId, category);
        if (!expense) {
            UIManager.showToast(t('msg.expenses.expense_not_found'));
            return false;
        }
        if (!canVoidExpenseWith(expense, currentUserInfo())) {
            UIManager.showToast(t(EXPENSE_LOCKED_KEY), 4000);
            return false;
        }
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            UIManager.showToast(t('msg.expenses.void_needs_internet'));
            return false;
        }
        const day = expense.day || personalDayKey(expense.date);
        const cash = expenseMode(expense) === 'cash';
        const explainKey = !cash ? 'ui.expenses.void_explain'
            : (day && await this.cashDayClosed(day)) ? 'ui.expenses.void_explain_closed' : 'ui.expenses.void_explain_cash';
        const reason = await askReason({
            titleKey: 'ui.expenses.void_title',
            explainKey,
            labelKey: 'ui.expenses.void_reason',
            confirmKey: 'ui.expenses.void_confirm',
            danger: true,
            leadHtml: linkedNoteKey(expense) ? `<p>${tx(linkedNoteKey(expense))}</p>` : ''
        });
        if (!reason) return false;
        this.closeExpenseDetails();
        let voided;
        try {
            voided = await UIManager.withLoading(() => FirebaseService.voidExpense(expense.id, reason));
        } catch (error) {
            console.error('Error voiding expense:', error);
            UIManager.showToast(isPermissionDenied(error) ? t(EXPENSE_LOCKED_KEY)
                : error?.code === 'already-voided' ? t('msg.expenses.already_voided')
                    : t('msg.expenses.void_failed'), 4000);
            this.refreshExpenseViews();
            return false;
        }
        AuditService.log(AuditService.ACTIONS.VOID_EXPENSE, {
            expenseId: String(expense.id),
            category,
            amount: expense.amount,
            type: expense.type,
            reason
        }).catch(e => console.warn('Audit log failed:', e));
        UIManager.hapticFeedback('medium');
        this.refreshExpenseViews();
        // A crew member's pay went with it (VOID-EXP): Crew and Today's salaries line follow
        if (voided?.unlinked?.coll === 'workers') {
            Promise.resolve(window.app?.workers?.payVoided?.(voided.unlinked)).catch(e => console.warn('Salaries due refresh failed:', e?.code || e));
        }
        if (window.app.cashManagement) {
            window.app.cashManagement.calculateTodayTransactions()
                .catch(e => console.error('Cash refresh after void failed:', e));
            window.app.cashManagement.updateUI();
        }
        UIManager.showToast(t('msg.expenses.voided'));
        return true;
    }

    /**
     * Why the expense couldn't be saved again on its own day (back-dating window of the role, #118), or
     * null: such an expense is not edited, only voided.
     * @param {Object} expense
     * @returns {?Object}
     */
    static editDayProblem(expense) {
        return validateExpenseEntry({ day: expense.day || personalDayKey(expense.date), mode: expenseMode(expense) },
            { role: AppState.userRole, roleAccess: AppState.settings?.roleAccess, now: new Date() });
    }

    /**
     * Edit of the open expense (2026-12-04): its section's form, filled with it, in an "Editing" state.
     * Nothing changes until Save (persistEdit); Cancel or leaving the tab drops the edit.
     * @returns {boolean} true when the form is open for the edit
     */
    static editExpenseFromModal() {
        const category = window.currentExpenseCategory;
        const expense = this.findExpense(window.currentExpenseId, category);
        if (!expense || !isActiveExpense(expense)) {
            UIManager.showToast(t(expense ? 'msg.expenses.already_voided' : 'msg.expenses.expense_not_found'));
            return false;
        }
        if (!canVoidExpenseWith(expense, currentUserInfo())) {
            UIManager.showToast(t(EXPENSE_LOCKED_KEY), 4000);
            return false;
        }
        const blocked = this.editBlockedKey(expense);
        if (blocked) {
            UIManager.showToast(t(blocked), 5000);
            return false;
        }
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            UIManager.showToast(t('msg.expenses.void_needs_internet'));
            return false;
        }
        this.closeExpenseDetails();
        // The sheet also opens from other pages (Ask): go to Expenses first, then fill its form
        const onPage = document.getElementById('expenses')?.classList.contains('active');
        const shown = onPage ? null : window.app?.nav?.showTab?.('expenses');
        if (shown && typeof shown.then === 'function') {
            shown.then(ok => { if (ok !== false) this.startEdit(expense, category); });
            return true;
        }
        if (shown === false) return false;
        this.startEdit(expense, category);
        return true;
    }

    /**
     * Puts an expense in its section's form to be saved corrected, on its own day unless the user picks
     * another; the save replaces it (`replacesId`). The Date / Paid by / Remarks row opens when they
     * differ from today and cash, or there are remarks.
     * @param {Object} expense
     * @param {'business'|'personal'} category
     */
    static startEdit(expense, category) {
        this.stopReplacing();
        const tabBtn = [...document.querySelectorAll(EXPENSE_TABS)][category === 'personal' ? 1 : 0];
        this.filterExpenseTab(category, tabBtn ? { target: tabBtn } : undefined);
        formField(category, 'Type').value = expense.type || '';
        formField(category, 'Amount').value = expense.amount || '';
        formField(category, 'Person').value = expense.personName || '';
        formField(category, 'Remarks').value = expense.remarks || '';
        const modeInput = formField(category, 'Mode');
        if (modeInput) modeInput.value = expenseMode(expense);
        const dateInput = formField(category, 'Date');
        const day = expense.day || personalDayKey(expense.date);
        if (dateInput && day) {
            dateInput.value = day;
            if (day !== toLocalISODate(new Date())) dateInput.dataset.picked = '1';
        }
        const today = toLocalISODate(new Date());
        this.setDetailsOpen(category, (!!day && day !== today) || expenseMode(expense) !== DEFAULT_EXPENSE_MODE || !!expense.remarks);
        this.updateDetailsSummary(category);
        this.replacing = { id: String(expense.id), category, expense };
        this.renderEditNotice(category);
        this.openForm(category);
        formField(category, 'Amount')?.focus?.();
    }

    /** The "Editing expense" line above a section's form, while that section holds an Edit. */
    static renderEditNotice(category) {
        const notice = formField(category, 'EditNotice');
        if (notice) notice.hidden = this.replacing?.category !== category;
    }

    /**
     * Ends an Edit: the next save is a new expense. `resetForm`: also empty the form (today, cash), as on
     * Cancel; after a save the save clears it.
     * @param {boolean} [resetForm=true]
     */
    static stopReplacing(resetForm = true) {
        const was = this.replacing;
        this.replacing = null;
        if (!was || typeof document === 'undefined') return;
        this.renderEditNotice(was.category);
        if (!resetForm) return;
        ['Type', 'Person', 'Amount', 'Remarks'].forEach(name => {
            const el = formField(was.category, name);
            if (el) el.value = '';
        });
        this.resetExpenseForm(was.category);
    }

    /** Cancel of an Edit, or leaving the section or the tab: the expense stays as it was. */
    static cancelExpenseEdit() {
        this.stopReplacing();
    }

    static saveAndPrintPersonal() {
        return Helpers.runExclusive('expense', EXPENSE_BUTTONS, () => this._saveAndPrintPersonal());
    }

    static async _saveAndPrintPersonal() {
        const expense = this.expenseFromForm('personal');
        if (!expense) return;

        if (await this.persistExpense(expense) === null) return;
        
        UIManager.hapticFeedback('medium');
        await this.showSavedToast('msg.expenses.personal_expense_saved', expense);
        
        document.getElementById('personalExpenseType').value = '';
        document.getElementById('personalExpenseAmount').value = '';
        document.getElementById('personalExpensePerson').value = '';
        document.getElementById('personalExpenseRemarks').value = '';
        this.resetExpenseForm('personal');
        
        if (window.app.finance && document.getElementById('financeOverviewSection') && document.getElementById('financeOverviewSection').style.display !== 'none') {
            window.app.finance.calculateOverview();
        }

        // Print the expense
        this.printExpenseReceipt(expense).catch(e => {
            console.error('Expense print failed:', e);
            UIManager.showToast(t('msg.expenses.expense_saved_but_printing_failed'), 3500);
        });
    }
}

// Leaving the Expenses tab abandons any in-progress edit; showing it (or the app again) moves
// the date inputs to today if the day changed meanwhile (#118)
if (typeof window !== 'undefined') {
    window.addEventListener('aadhat:tabshown', (event) => {
        if (event.detail?.tabId !== 'expenses') ExpensesManager.cancelExpenseEdit();
        else ExpensesManager.prepareExpenseForms();
    });
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') ExpensesManager.prepareExpenseForms();
    });
}

// Data changes re-render this page (firestore-service.js emits, utils/events.js).
on(REFRESH.expensesHistory, () => ExpensesManager.renderexpensesHistory());
