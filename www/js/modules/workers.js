/**
 * @fileoverview Crew (formerly Workers) / Salaries (#373): the owner's monthly pay tracker. Each member's
 * month is paid, part-paid or due, with payments and advances and the balance carried to the next
 * month (docs/calculations.md WP-1 … WP-13). Imported on first open; one read per member per open.
 * Each pay or advance counts in Money and Today through its one expense, saved with it (WP-12).
 * @module modules/workers
 */

import { UIManager } from '../ui/ui-manager.js';
import { Helpers } from '../utils/helpers.js';
import { AppState } from '../utils/state.js';
import { t, getLang } from '../i18n/index.js';
import { emptyState, skeleton } from '../ui/components.js';
import { icon } from '../ui/icons.js';
import { disclosureHtml } from '../ui/disclosure.js';
import { formatRupees, moneyText } from '../utils/money.js';
import { formatMonth, formatDay, todayLocalISO, daysInMonth } from '../utils/dates.js';
import * as repo from '../firebase/repos/workers.js';
import {
    MAX_NAME, MAX_NOTE, MAX_PAY_STEPS, leftFrom, monthKeyOf, addMonthKey, payFor,
    paySummary, balanceParts, checkEntry, checkWorker, isMonthKey, isDayKey, payDueMonths, joinPays, leavePays, startDayOf,
    payBeforeLeaving, monthlyPay, withPay, withStart, hasPayFrom, allocateOldestFirst
} from '../utils/worker-pay.js';
import { savePayDue, payDueKept } from '../utils/pay-reminder.js';
import { FirebaseService } from '../firebase/firestore-service.js';
import { askReason } from '../ui/bill-status.js';
import { infoTipHtml } from '../ui/info-tip.js';
import { sheetForm, closeFormSheet } from '../ui/form-sheet.js';
import { validateExpenseEntry } from '../utils/expense-entry.js';
import { salaryExpense, linkCandidates, payExpenseId, payFromExpense, expenseDayOf } from '../utils/linked-expense.js';
import { isPermissionDenied } from '../utils/record-permissions.js';
import { ageInDays, dueTone } from '../utils/aging.js';
import { openExternal } from '../utils/open-external.js';
import { canOpenPage } from '../utils/role-access.js';

const esc = (v) => Helpers.escapeHtml(v == null ? '' : String(v));
const js = (v) => Helpers.escapeJsAttr(v);
const et = (key, p) => esc(t(key, p));
const byId = (id) => document.getElementById(id);
const val = (id) => (byId(id)?.value ?? '').trim();
const monthName = (key) => formatMonth(`${key}-01`, { lang: getLang() });
const monthText = (key) => esc(monthName(key));
/** "Nov" (the year only when it is not this year). */
const monthShort = (key) => formatMonth(`${key}-01`, { lang: getLang(), year: String(key).slice(0, 4) !== todayLocalISO().slice(0, 4) });
/** "5 Dec" (the year only when it is not this year). */
const dayName = (day) => formatDay(day, { lang: getLang(), year: String(day).slice(0, 4) !== todayLocalISO().slice(0, 4) });
const thisMonth = () => monthKeyOf(new Date());
const isOwner = () => AppState.userRole === 'owner';
// Crew is a Roles & access switch (D-086): the owner, and managers / members with Crew on
const mayUse = () => canOpenPage('workers', AppState.userRole, AppState.settings?.roleAccess);
const isShown = () => byId('workers')?.classList.contains('active');
const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
const lastDayOf = (month) => `${month}-${String(daysInMonth(`${month}-01`)).padStart(2, '0')}`;

const state = {
    workers: [],
    loaded: false,
    error: false,
    month: null,
    open: '',
    form: '',
    seq: 0,
    rejoining: false,
    /** The pay form's choices: mode (Cash to start with, owner 9 Dec), in 'new' | 'have', the picked expense. */
    pay: { mode: 'cash', inExp: 'new', expenseId: '', amount: '', kind: 'pay', month: '', date: '', note: '' }
};

/** Days since a month's pay fell due (the 1st of the next month); 0 until then. */
function monthAgeDays(month) {
    if (!isMonthKey(month)) return null;
    return ageInDays(new Date(`${addMonthKey(month, 1)}-01T00:00:00`));
}

/** Paid is green; what is owed takes the colour of its oldest unpaid month's age (as Outstanding's aging). */
const toneOf = (row, since) => (row.state === 'paid' ? 'pos' : since ? dueTone(monthAgeDays(since), 1) : '');

function stateTag(row, since) {
    if (!row?.state) return '';
    const text = row.state === 'part'
        ? t('ui.workers.state_part', { paid: formatRupees(row.covered), of: formatRupees(row.owed) })
        : row.state === 'due' ? t('ui.workers.state_due', { amount: formatRupees(row.owed) }) : t('ui.workers.state_paid');
    const tone = toneOf(row, since);
    return `<span class="tag${tone ? ` ${esc(tone)}` : ''}" data-wp-state="${esc(row.state)}">${esc(text)}</span>`;
}

/** Month by month: the state in a word (the Pay and Paid columns hold the amounts). */
const SHORT_KEYS = { paid: 'ui.workers.state_paid', part: 'ui.workers.short_part', due: 'ui.workers.short_due' };
function shortTag(row, since) {
    const tone = toneOf(row, since);
    return `<span class="tag${tone ? ` ${esc(tone)}` : ''}" data-wp-state="${esc(row.state)}">${et(SHORT_KEYS[row.state])}</span>`;
}

function balanceLine(balance) {
    const { left, advance } = balanceParts(balance);
    if (left > 0) return `<span class="wp-left">${et('ui.workers.balance_left', { amount: formatRupees(left) })}</span>`;
    if (advance > 0) return `<span class="tone-info">${et('ui.workers.advance_carried', { amount: formatRupees(advance) })}</span>`;
    return `<span class="tone-muted">${et('ui.workers.nothing_left')}</span>`;
}

const metric = (id, key, amount, span = false) => `<div class="metric${span ? ' metric-span' : ''}"><div class="metric-label">${et(key)}</div><div class="metric-value" data-wp="${esc(id)}">${moneyText(amount)}</div></div>`;

const COUNT_KEYS = [['due', 'ui.workers.n_due', 'warn'], ['part', 'ui.workers.n_part', 'info'], ['paid', 'ui.workers.n_paid', 'pos']];

function renderSummary(sum) {
    const latest = state.month >= thisMonth();
    const counts = COUNT_KEYS.filter(([k]) => sum.counts[k] > 0)
        .map(([k, key, tone]) => `<span class="tone-${esc(tone)}" data-wp-count="${esc(k)}">${et(key, { n: sum.counts[k] })}</span>`).join(' · ');
    // One control row (D-078): the month, ⓘ (what the page is) and a compact + (Add member)
    return `<div class="page-tools wp-tools">
            <div class="page-tools-main wp-month">
                <button type="button" class="btn btn-icon btn-ghost" data-onclick="workers.step(-1)" aria-label="${et('ui.workers.prev_month')}">${icon('chevL')}</button>
                <b id="workersMonth">${monthText(state.month)}</b>
                <button type="button" class="btn btn-icon btn-ghost" data-onclick="workers.step(1)" aria-label="${et('ui.workers.next_month')}"${latest ? ' disabled' : ''}>${icon('chevR')}</button>
            </div>
            ${infoTipHtml(t('ui.workers.info'))}
            <button type="button" class="btn btn-tonal btn-icon wp-add" data-onclick="workers.showForm('add')" aria-label="${et('ui.workers.add')}" title="${et('ui.workers.add')}">${icon('plus')}</button>
        </div>
        <div class="panel metrics wp-metrics">
            ${metric('WP-7', 'ui.workers.pay_month', sum.pay)}
            ${metric('WP-8', 'ui.workers.paid_out_month', sum.paidOut)}
            ${metric('WP-9', 'ui.workers.to_pay', sum.toPay)}
            ${metric('WP-10', 'ui.workers.advances', sum.advances)}
        </div>
        ${counts ? `<p class="page-sum wp-counts">${counts}</p>` : ''}`;
}

/** The list row, one line: name, pay a month, the month's state (an advance carried, or nothing left, beside it). */
function renderRow({ worker, balance, view }) {
    const meta = worker.active === false ? t('ui.workers.left') : t('ui.workers.pay_a_month', { amount: formatRupees(monthlyPay(worker, state.month)) });
    const open = state.open === worker.id;
    const { advance } = balanceParts(balance);
    const credit = advance > 0 ? `<span class="row-meta"><span class="tone-info">${et('ui.workers.advance_short', { amount: formatRupees(advance) })}</span></span>` : '';
    const ended = !view.state && !credit ? `<span class="row-meta tone-muted">${et('ui.workers.nothing_left')}</span>` : '';
    return `<button type="button" class="row row-1${open ? ' selected' : ''}" data-worker="${esc(worker.id)}" aria-expanded="${open}" data-onclick="workers.open('${js(worker.id)}')">
            <span class="row-main"><span class="row-title">${esc(worker.name)}</span><span class="row-meta">${esc(meta)}</span></span>
            <span class="row-trail">${stateTag(view, view.since)}${credit}${ended}</span>
        </button>`;
}

const label = (id, key) => `<label for="${esc(id)}">${et(key)}</label>`;
/** A label with its explanation behind ⓘ (docs/design-system.md, Info tip). */
const labelTip = (id, key, tipKey) => `<span class="wp-label">${label(id, key)}${infoTipHtml(t(tipKey))}</span>`;
const payInput = (value = '') => `<div class="adorn"><span class="adorn-pre" aria-hidden="true">₹</span><input class="input" id="wpPay" inputmode="numeric" pattern="[0-9]*" autocomplete="off" type="number" min="1" step="1" value="${esc(value)}"></div>`;

const KIND_KEYS = { pay: 'ui.workers.kind_pay', advance: 'ui.workers.kind_advance' };
const MODE_KEYS = { cash: 'ui.workers.mode_cash', online: 'ui.workers.mode_online' };
const options = (keys, chosen) => Object.entries(keys).map(([v, key]) => `<option value="${esc(v)}"${v === chosen ? ' selected' : ''}>${et(key)}</option>`).join('');

function formActions(save) {
    return `<div class="wp-actions">
            <button type="button" class="btn btn-primary" id="wpSave" data-onclick="workers.${esc(save)}()">${et('ui.workers.save')}</button>
            <button type="button" class="btn btn-ghost" data-dismiss data-onclick="workers.cancel()">${et('ui.modals.cancel')}</button>
        </div>`;
}

function renderAddForm() {
    return `<div class="panel panel-pad wp-form" id="wpAddForm">
            <h3>${et('ui.workers.add')}</h3>
            <div class="field">${label('wpName', 'ui.workers.name')}<input class="input" id="wpName" maxlength="${esc(MAX_NAME)}" autocomplete="off"></div>
            <div class="field">${label('wpPay', 'ui.workers.monthly_pay')}${payInput()}</div>
            <div class="field">${labelTip('wpStart', 'ui.workers.started_on', 'ui.workers.started_help')}<input class="input" id="wpStart" type="date" value="${esc(`${thisMonth()}-01`)}" max="${esc(lastDayOf(addMonthKey(thisMonth(), 1)))}"></div>
            ${formActions('saveWorker')}
        </div>`;
}

const seg = (key, field, pairs, chosen) => `<div class="field"><span class="wp-pick-label" id="wp-${esc(field)}-l">${et(key)}</span>
            <div class="seg" role="group" aria-labelledby="wp-${esc(field)}-l" data-wp-seg="${esc(field)}">${pairs.map(([v, k]) => `<button type="button" aria-pressed="${String(v === chosen)}" data-onclick="workers.pick('${js(field)}', '${js(v)}')">${et(k)}</button>`).join('')}</div></div>`;

/** "Already entered in Expenses": the expenses near the entry's day, the same amount first. */
function expenseChoices(p) {
    const list = linkCandidates(AppState.expensesHistory || [], { day: p.date || todayLocalISO(), amount: Number(p.amount) || 0 }).slice(0, 12);
    if (!list.length) return `<p class="tone-muted" id="wpNoExpense">${et('ui.workers.no_expense_match')}</p>`;
    return `<div class="panel wp-exp-list" role="radiogroup" aria-label="${et('ui.workers.pick_expense')}">${list.map(x => `<label class="row">
            <input type="radio" name="wpExpense" value="${esc(x.id)}"${String(x.id) === p.expenseId ? ' checked' : ''} data-onchange="workers.pick('expenseId', '${js(x.id)}')">
            <span class="row-main"><span class="row-title">${esc(formatRupees(x.amount))} · ${esc(x.personName || x.type || '')}</span>
            <span class="row-meta">${esc(dayName(expenseDayOf(x)))} · ${et(MODE_KEYS[x.paymentMode === 'online' ? 'online' : 'cash'])}${x.remarks ? ` · ${esc(x.remarks)}` : ''}</span></span></label>`).join('')}</div>`;
}

/** The pay form; the amount starts at what is still to pay (WP-5), if anything. */
function renderPayForm(item) {
    const p = state.pay;
    const have = p.inExp === 'have';
    const amount = p.amount !== '' ? p.amount : (balanceParts(item.balance).left || '');
    return `<div class="panel panel-pad wp-form" id="wpPayForm">
            <div class="wp-label wp-form-head"><h3>${et('ui.workers.record', { name: item.worker.name })}</h3>${infoTipHtml(t(have ? 'ui.workers.counts_once_have' : 'ui.workers.counts_once_new'))}</div>
            <div class="field">${label('wpAmount', 'ui.workers.amount')}<div class="adorn"><span class="adorn-pre" aria-hidden="true">₹</span><input class="input" id="wpAmount" inputmode="numeric" pattern="[0-9]*" autocomplete="off" type="number" min="1" step="1" value="${esc(amount)}" data-onchange="workers.keep()"></div></div>
            <div class="field">${label('wpKind', 'ui.workers.kind')}<select class="input" id="wpKind">${options(KIND_KEYS, p.kind)}</select></div>
            <div class="field">${label('wpForMonth', 'ui.workers.for_month')}<input class="input" id="wpForMonth" type="month" value="${esc(p.month || state.month)}" max="${esc(thisMonth())}"></div>
            <div class="field">${label('wpDate', 'ui.workers.date')}<input class="input" id="wpDate" type="date" value="${esc(p.date || todayLocalISO())}" max="${esc(todayLocalISO())}" data-onchange="workers.keep()"></div>
            ${seg('ui.workers.in_expenses', 'inExp', [['new', 'ui.workers.add_to_expenses'], ['have', 'ui.workers.already_in_expenses']], p.inExp)}
            ${have ? expenseChoices(p) : seg('ui.workers.mode', 'mode', Object.entries(MODE_KEYS), p.mode)}
            <div class="field">${label('wpNote', 'ui.workers.note')}<input class="input" id="wpNote" maxlength="${esc(MAX_NOTE)}" autocomplete="off" value="${esc(p.note)}"></div>
            ${formActions('savePay')}
        </div>`;
}

function renderEditForm(worker) {
    const rejoining = state.rejoining && worker.active === false;
    const hidePay = worker.active === false && !rejoining;
    // From this month, or the start month when it is later; with a pay already set from the month after the start
    // (a part first month, WP-13), a new pay counts from then, so saving unchanged keeps the steps as saved
    const base = rejoining || thisMonth() >= worker.startMonth ? thisMonth() : worker.startMonth;
    const from = !rejoining && base === worker.startMonth && hasPayFrom(worker, addMonthKey(base, 1)) ? addMonthKey(base, 1) : base;
    const pay = rejoining ? payBeforeLeaving(worker.pays) : payFor(worker, from);
    const stop = hidePay ? leftFrom(worker.pays) : null;
    const startMax = stop ? ` max="${esc(addMonthKey(stop, -1))}"` : '';
    const payFields = hidePay ? '' : `<div class="field">${label('wpPay', 'ui.workers.monthly_pay')}${payInput(pay || '')}</div>
            <div class="field">${labelTip('wpPayFrom', 'ui.workers.pay_from', 'ui.workers.pay_from_help')}<input class="input" id="wpPayFrom" type="month" value="${esc(from)}" min="${esc(worker.startMonth)}"></div>`;
    return `<div class="panel panel-pad wp-form" id="wpEditForm">
            <h3>${et(rejoining ? 'ui.workers.rejoin' : 'ui.workers.edit')}</h3>
            <div class="field">${label('wpName', 'ui.workers.name')}<input class="input" id="wpName" maxlength="${esc(MAX_NAME)}" value="${esc(worker.name)}" autocomplete="off"></div>
            <div class="field">${label('wpStart', 'ui.workers.start_month')}<input class="input" id="wpStart" type="month" value="${esc(worker.startMonth)}"${startMax}></div>
            ${payFields}
            ${formActions('saveEdit')}
        </div>`;
}

function renderLeftForm(worker) {
    // Joined after the 1st of a recent month (WP-13): the start day is shown so a leave in that month pays only D … L
    const startDay = thisMonth() <= addMonthKey(worker.startMonth, 1) ? startDayOf(worker) : 1;
    const startField = startDay > 1 ? `<div class="field">${labelTip('wpLeftStart', 'ui.workers.started_on', 'ui.workers.left_start_help')}<input class="input" id="wpLeftStart" type="date" value="${esc(`${worker.startMonth}-${String(startDay).padStart(2, '0')}`)}" min="${esc(`${worker.startMonth}-01`)}" max="${esc(lastDayOf(worker.startMonth))}"></div>` : '';
    return `<div class="panel panel-pad wp-form" id="wpLeftForm">
            <h3>${et('ui.workers.mark_left')}</h3>
            ${startField}
            <div class="field">${labelTip('wpLastDay', 'ui.workers.last_day', 'ui.workers.left_help')}<input class="input" id="wpLastDay" type="date" value="${esc(lastDayOf(thisMonth()))}" min="${esc(`${worker.startMonth}-01`)}"></div>
            ${formActions('saveLeft')}
        </div>`;
}

/** Month by month (WP-14, display only): what was paid settles the oldest unpaid month first; "in Dec" says where. */
function renderMonths(months) {
    const { rows: all, advance } = allocateOldestFirst(months);
    const since = all.find(r => r.left > 0)?.month || null;
    const last = all.length - 1;
    const shown = all.map((r, i) => ({ r, i })).filter(({ r, i }) => r.pay > 0 || months[i].paid > 0 || (i === last && advance > 0)).slice(-24).reverse();
    if (!shown.length) return '';
    const sub = (cls, key, params) => `<span class="wp-sub ${esc(cls)}">${et(key, params)}</span>`;
    const where = (r) => {
        if (!r.from.length) return '';
        if (r.from.length === 1 && r.from[0].amount === r.allocated) return sub('tone-muted', 'ui.workers.paid_in', { month: monthShort(r.from[0].month) });
        return r.from.map(f => sub('tone-muted', 'ui.workers.amount_paid_in', { amount: formatRupees(f.amount), month: monthShort(f.month) })).join('');
    };
    const rows = shown.map(({ r, i }) => `<tr data-month="${esc(r.month)}">
            <td>${esc(monthShort(r.month))}</td>
            <td class="num">${moneyText(r.pay)}</td>
            <td class="num">${moneyText(r.allocated)}${where(r)}</td>
            <td>${r.state ? shortTag(r, r.state === 'paid' ? null : since) : ''}${r.state === 'part' ? sub('tone-muted', 'ui.workers.left_short', { amount: formatRupees(r.left) }) : ''}${i === last && advance > 0 ? sub('tone-info', 'ui.workers.advance_short', { amount: formatRupees(advance) }) : ''}</td>
        </tr>`).join('');
    return `<div class="scroll-cue"><div class="scroll-cue-inner"><table class="table wp-months">
            <thead><tr><th>${et('ui.workers.month')}</th><th class="num">${et('ui.workers.col_pay')}</th><th class="num">${et('ui.workers.col_paid')}</th><th>${et('ui.workers.col_state')}</th></tr></thead>
            <tbody>${rows}</tbody></table></div></div>`;
}

function renderEntries(worker) {
    const list = [...(worker.entries || [])].sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.month).localeCompare(String(a.month)));
    if (!list.length) return emptyState({ icon: 'list', title: t('ui.workers.no_entries') });
    return list.map(e => {
        const inMoney = !!payExpenseId(worker, e);
        const mark = inMoney ? '' : ` <span class="tag warn" data-wp-not-in-money>${et('ui.workers.not_in_money')}</span>`;
        const add = inMoney ? '' : `<button type="button" class="btn btn-tonal btn-sm" data-onclick="workers.addToMoney('${js(worker.id)}', '${js(e.id)}')">${et('ui.workers.add_to_money')}</button>`;
        return `<div class="row" data-entry="${esc(e.id)}">
            <span class="row-main"><span class="row-title">${moneyText(e.amount)} · ${et(KIND_KEYS[e.kind] || KIND_KEYS.pay)}${mark}</span>
            <span class="row-meta">${et('ui.workers.entry_meta', { month: monthShort(e.month), date: dayName(e.date), mode: t(MODE_KEYS[e.mode] || MODE_KEYS.cash) })}${e.note ? ` · ${esc(e.note)}` : ''}</span></span>
            ${add}${inMoney && !isOwner() ? '' : `<button type="button" class="btn btn-ghost btn-sm" data-onclick="workers.removeEntry('${js(worker.id)}', '${js(e.id)}')">${et(inMoney ? 'ui.workers.void' : 'ui.workers.remove')}</button>`}
        </div>`;
    }).join('');
}

const nothingRecorded = (w) => !(w.entries || []).length && !Object.keys(w.linked || {}).length;

function renderDetail(item) {
    const w = item.worker;
    const more = [
        item.row ? `<button type="button" class="btn btn-sm btn-ghost" data-onclick="workers.share()">${icon('wa', 'i-sm')}${et('ui.workers.share')}</button>` : '',
        `<button type="button" class="btn btn-sm btn-ghost" data-onclick="workers.showForm('edit')">${icon('sliders', 'i-sm')}${et('ui.workers.edit')}</button>`,
        w.active === false
            ? `<button type="button" class="btn btn-sm btn-ghost" data-onclick="workers.rejoin()">${icon('refresh', 'i-sm')}${et('ui.workers.rejoin')}</button>`
            : `<button type="button" class="btn btn-sm btn-ghost" data-onclick="workers.showForm('left')">${icon('x', 'i-sm')}${et('ui.workers.mark_left')}</button>`,
        nothingRecorded(w) && isOwner() ? `<button type="button" class="btn btn-sm btn-ghost" data-onclick="workers.deleteMember()">${icon('trash', 'i-sm')}${et('ui.workers.delete')}</button>` : ''
    ].filter(Boolean);
    // One line: the name, ⋯ (share, edit, left, delete) and a compact + (Record payment)
    return `<section class="panel panel-pad wp-detail" id="wpDetail">
            <div class="wp-detail-head"><h3>${esc(w.name)}</h3><details class="menu wp-more">
                <summary class="btn btn-ghost btn-icon" aria-label="${et('ui.workers.more_actions')}" title="${et('ui.workers.more_actions')}">${icon('dots')}</summary>
                <div class="panel menu-list">${more.join('')}</div>
            </details>
            <button type="button" class="btn btn-tonal btn-icon" data-onclick="workers.showForm('pay')" aria-label="${et('ui.workers.record_btn')}" title="${et('ui.workers.record_btn')}">${icon('plus')}</button></div>
            <p>${balanceLine(item.balance)}</p>
            <h4>${et('ui.workers.by_month')}</h4>
            ${renderMonths(item.months)}
            <h4>${et('ui.workers.entries')}</h4>
            <div class="panel wp-entries">${renderEntries(w)}</div>
        </section>`;
}

/** The open form (add, pay, edit, left), drawn on its own: render() moves it into the page's sheet. */
function renderForm(open) {
    if (state.form === 'add') return renderAddForm();
    if (!open) return '';
    if (state.form === 'pay') return renderPayForm(open);
    if (state.form === 'edit') return renderEditForm(open.worker);
    if (state.form === 'left') return renderLeftForm(open.worker);
    return '';
}

const FORM_IDS = ['wpAddForm', 'wpPayForm', 'wpEditForm', 'wpLeftForm'];

export function render() {
    const root = byId('workersBody');
    if (!root) return;
    if (!mayUse()) {
        closeFormSheet('wp');
        root.innerHTML = `<p class="empty">${et('ui.workers.owner_only')}</p>`;
        return;
    }
    if (!state.loaded) {
        closeFormSheet('wp');
        root.innerHTML = state.error
            ? `<p class="notice neg">${et('msg.workers.not_loaded')}</p>`
            : skeleton({ label: t('ui.workers.loading') });
        return;
    }
    const sum = paySummary(state.workers, state.month);
    const items = [...sum.rows].sort((a, b) => (a.worker.active === false) - (b.worker.active === false) || a.worker.name.localeCompare(b.worker.name));
    // Members who left with nothing owed either way fold into one closed row
    const ended = (i) => i.worker.active === false && i.balance === 0;
    const live = items.filter(i => !ended(i));
    const done = items.filter(ended);
    const open = items.find(i => i.worker.id === state.open);
    const detail = open ? renderDetail(open) : '';
    // The open member's details sit right under their row
    const panel = (list) => (list.length ? `<div class="panel wp-list">${list.map(renderRow).join('')}</div>` : '');
    const at = open && !ended(open) ? live.indexOf(open) + 1 : 0;
    const liveHtml = at ? `${panel(live.slice(0, at))}${detail}${panel(live.slice(at))}` : panel(live);
    const doneHtml = done.length ? `<div class="panel wp-ended">${disclosureHtml({
        key: 'wp-left', id: 'wpLeftList', line: true, title: et('ui.workers.left_list'), summary: `<strong>${esc(done.length)}</strong>`,
        body: `<div class="wp-list">${done.map(renderRow).join('')}</div>`
    })}</div>${open && ended(open) ? detail : ''}` : '';
    const list = items.length ? `${liveHtml}${doneHtml}` : emptyState({ icon: 'users', title: t('ui.workers.none') });
    root.innerHTML = `${renderSummary(sum)}
        ${list}
        ${renderForm(open)}`;
    sheetForm('wp', root.querySelector(FORM_IDS.map(id => `#${id}`).join(', ')));
}

function ensureCss() {
    if (byId('workersCss')) return;
    const link = document.createElement('link');
    link.id = 'workersCss';
    link.rel = 'stylesheet';
    link.href = 'css/workers.css';
    document.head.appendChild(link);
}

/** Keeps WP-11 for Today from the loaded members (no reads). */
function noteDue(list = state.workers, uid = AppState.currentUser?.uid) {
    if (!uid) return;
    try { savePayDue(localStorage, { uid, months: payDueMonths(list, thisMonth()) }); } catch (_) { /* never break the page */ }
}

/**
 * Today's salaries line (WP-11), once a day on the owner's phone (main.js, after the first screen):
 * one read per member. Nothing on the page changes.
 */
export async function refreshPayDue() {
    const uid = AppState.currentUser?.uid;
    if (!mayUse() || !uid) return false;
    const seq = state.seq;
    const list = await repo.loadWorkers();
    if (AppState.currentUser?.uid !== uid || !mayUse()) return false;
    // The page opened or saved meanwhile: its figure is newer than this read
    if (seq !== state.seq || state.loaded) return false;
    noteDue(list, uid);
    return true;
}

/**
 * A salary expense voided in Expenses took its entry off the member (VOID-EXP): the page and Today's
 * salaries line (WP-11) follow at once; with the page not loaded, one read per member, only when this
 * phone keeps that line.
 * @param {{coll: string, docId: string, payId: string}} unlinked
 */
export async function payVoided(unlinked) {
    if (!unlinked || unlinked.coll !== 'workers' || !mayUse()) return false;
    if (state.loaded) {
        const w = state.workers.find(x => x.id === unlinked.docId);
        if (w) {
            w.entries = (w.entries || []).filter(e => e.id !== unlinked.payId);
            if (w.linked?.[unlinked.payId]) w.linked = Object.fromEntries(Object.entries(w.linked).filter(([k]) => k !== unlinked.payId));
        }
        noteDue();
        if (isShown()) render();
        return true;
    }
    const uid = AppState.currentUser?.uid;
    if (!uid || !payDueKept(localStorage, uid)) return false;
    return refreshPayDue();
}

/** Opens the page: reads every member once (one read each). */
export async function init() {
    ensureCss();
    if (!state.month) state.month = thisMonth();
    state.loaded = false;
    state.error = false;
    render();
    if (!mayUse()) return;
    const seq = ++state.seq;
    try {
        const list = await repo.loadWorkers();
        if (seq !== state.seq) return;
        state.workers = list;
        state.loaded = true;
        noteDue();
    } catch (e) {
        console.warn('Crew not loaded:', e?.code || e);
        if (seq === state.seq) state.error = true;
    }
    if (isShown()) render();
}

export function step(n) {
    const next = addMonthKey(state.month || thisMonth(), n);
    if (next > thisMonth()) return;
    state.month = next;
    render();
}

export function open(id) {
    state.open = state.open === id ? '' : id;
    if (state.form !== 'add') state.form = '';
    state.rejoining = false;
    render();
    if (state.open) byId('wpDetail')?.scrollIntoView?.({ block: 'nearest' });
}

export function showForm(kind, rejoining = false) {
    state.form = kind;
    state.rejoining = rejoining;
    if (kind === 'pay') state.pay = { mode: 'cash', inExp: 'new', expenseId: '', amount: '', kind: 'pay', month: '', date: '', note: '' };
    render();
    byId(kind === 'pay' ? 'wpAmount' : kind === 'left' ? 'wpLastDay' : rejoining ? 'wpPay' : 'wpName')?.focus?.();
}

export function cancel() {
    state.form = '';
    state.rejoining = false;
    render();
}

const openWorker = () => state.workers.find(w => w.id === state.open);

/** Runs one save (one tap = one write), refusing offline; true when saved. */
async function save(key, fn, doneKey, params) {
    if (Helpers.isBusy(key)) return false;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        UIManager.showToast(t('msg.workers.needs_internet'), 'warning');
        return false;
    }
    try {
        await Helpers.runExclusive(key, '#workers .btn, #wpSheet .btn', fn);
        noteDue();
        state.form = '';
        state.rejoining = false;
        render();
        UIManager.showToast(t(doneKey, params), 'success');
        return true;
    } catch (e) {
        console.warn('Crew pay not saved:', e?.code || e);
        UIManager.showToast(t('msg.workers.not_saved'), 'error');
        return false;
    }
}

const warn = (key, params) => UIManager.showToast(t(key, params), 'warning');

/** Keeps what is typed in the pay form across a redraw. */
export function keep() {
    if (!byId('wpPayForm')) return;
    Object.assign(state.pay, { amount: val('wpAmount'), kind: val('wpKind') || 'pay', month: val('wpForMonth'), date: val('wpDate'), note: val('wpNote') });
}

/** The pay form's buttons: cash / online, add / already in Expenses, the expense picked. */
export function pick(field, value) {
    keep();
    if (!['mode', 'inExp', 'expenseId'].includes(field)) return;
    state.pay[field] = String(value);
    if (field !== 'expenseId') render();
}

/** Drawer and Today follow a new or voided salary expense at once. */
function refreshCash() {
    const cm = window.app?.cashManagement;
    if (!cm) return;
    cm.calculateTodayTransactions?.().catch?.(e => console.warn('Cash refresh after crew pay failed:', e?.code || e));
    cm.updateUI?.();
}

const expenseFor = (w, e) => salaryExpense(w, e, { uid: AppState.currentUser?.uid, name: AppState.userName || '', kindText: e.kind === 'advance' ? t(KIND_KEYS.advance) : '' });

/** Adds a member; started after the 1st, the first month counts only the days from then (WP-13). */
export async function saveWorker() {
    const start = val('wpStart');
    if (!isDayKey(start)) return warn('msg.workers.bad_month');
    const { worker, error } = checkWorker({ name: val('wpName'), pay: val('wpPay'), startMonth: start.slice(0, 7) }, thisMonth());
    if (error) return warn(error);
    const pays = joinPays(start, worker.pay);
    await save('workers.add', async () => {
        const id = await repo.addWorker({ name: worker.name, startMonth: worker.startMonth, pays });
        state.workers.push({ id, name: worker.name, startMonth: worker.startMonth, active: true, pays, entries: [] });
        state.open = id;
    }, 'msg.workers.added', { name: worker.name });
}

/**
 * Records a pay or advance with its one expense (WP-12), in one batch: a new expense (business,
 * "Salaries", the entry's mode and day), or one already in Expenses (its amount, day and mode). Online only.
 */
export async function savePay() {
    const w = openWorker();
    if (!w) return;
    keep();
    const p = state.pay;
    const picked = p.inExp === 'have' ? linkCandidates(AppState.expensesHistory || [], { day: p.date || todayLocalISO(), amount: Number(p.amount) || 0 }).find(x => String(x.id) === p.expenseId) : null;
    if (p.inExp === 'have' && !picked) return warn('msg.workers.pick_expense');
    if (p.inExp !== 'have' && !p.mode) return warn('msg.workers.choose_mode');
    const from = picked ? payFromExpense(picked) : { amount: p.amount, date: p.date || todayLocalISO(), mode: p.mode };
    const { entry, error } = checkEntry({ amount: from.amount, month: p.month || state.month, date: from.date, kind: p.kind, mode: from.mode, note: p.note }, thisMonth(), picked ? '' : todayLocalISO());
    if (error) return warn(error);
    if (!picked) {
        const problem = validateExpenseEntry({ day: entry.date, mode: entry.mode }, { role: AppState.userRole, roleAccess: AppState.settings?.roleAccess, now: new Date() });
        if (problem) return warn(problem.key, problem.params);
    }
    const full = { id: newId(), ...entry };
    const ok = await save('workers.pay', async () => {
        if (picked) {
            await FirebaseService.linkExpense(picked.id, { workerId: w.id, workerPayId: full.id }, repo.payWrite(w.id, full));
            full.expenseId = String(picked.id);
        } else {
            const { record, committed } = FirebaseService.startSaveExpense(expenseFor(w, full), { withBatch: repo.payWrite(w.id, full) });
            await committed;
            full.expenseId = record.id;
        }
        w.entries = [...(w.entries || []), full];
    }, 'msg.workers.recorded', { amount: formatRupees(full.amount), name: w.name });
    if (ok) refreshCash();
}

/** Puts an entry recorded before entries made expenses into Money (one new expense). */
export async function addToMoney(workerId, entryId) {
    const w = state.workers.find(x => x.id === workerId);
    const e = w?.entries?.find(x => x.id === entryId);
    if (!e || !mayUse() || payExpenseId(w, e)) return;
    const ok = await save('workers.money', async () => {
        const { record, committed } = FirebaseService.startSaveExpense(expenseFor(w, e), { withBatch: repo.linkedWrite(w.id, e.id) });
        await committed;
        w.linked = { ...(w.linked || {}), [e.id]: record.id };
    }, 'msg.workers.added_to_money', { amount: formatRupees(e.amount) });
    if (ok) refreshCash();
}

/** Name, start month or pay; "Working again" saves the pay from the month chosen (WP-1). */
export async function saveEdit() {
    const w = openWorker();
    if (!w) return;
    const rejoining = state.rejoining && w.active === false;
    const left = w.active === false && !rejoining;
    const { worker, error } = checkWorker({ name: val('wpName'), pay: left ? '1' : val('wpPay'), startMonth: val('wpStart') }, thisMonth());
    if (error) return warn(error);
    const stop = leftFrom(w.pays);
    if (left && stop && worker.startMonth >= stop) return warn('msg.workers.start_after_left');
    const from = left ? worker.startMonth : val('wpPayFrom');
    if (!isMonthKey(from)) return warn('msg.workers.bad_month');
    const started = withStart(w.pays, worker.startMonth);
    const pays = left || (!rejoining && payFor({ ...w, startMonth: worker.startMonth, pays: started }, from) === worker.pay) ? started : withPay(started, worker.startMonth, from, worker.pay);
    if (pays.length > MAX_PAY_STEPS) return warn('msg.workers.too_many_pays');
    const patch = { name: worker.name, startMonth: worker.startMonth, pays, ...(rejoining ? { active: true } : {}) };
    await save('workers.edit', async () => {
        await repo.updateWorker(w.id, patch);
        Object.assign(w, patch);
    }, rejoining ? 'msg.workers.rejoined' : 'msg.workers.saved', { name: worker.name, amount: formatRupees(worker.pay) });
}

/** Stops the pay after the last day worked; that month counts only its days up to then (WP-13). */
export async function saveLeft() {
    const w = openWorker();
    const last = val('wpLastDay');
    if (!w) return;
    if (!isDayKey(last) || last.slice(0, 7) < w.startMonth) return warn('msg.workers.bad_last_day');
    const startIn = document.getElementById('wpLeftStart') ? val('wpLeftStart') : '';
    const startDay = isDayKey(startIn) && startIn.slice(0, 7) === w.startMonth ? Number(startIn.slice(8, 10)) : undefined;
    if (startDay && last.slice(0, 7) === w.startMonth && Number(last.slice(8, 10)) < startDay) return warn('msg.workers.bad_last_day');
    const patch = { active: false, pays: leavePays(w, last, startDay) };
    if (patch.pays.length > MAX_PAY_STEPS) return warn('msg.workers.too_many_pays');
    await save('workers.left', async () => {
        await repo.updateWorker(w.id, patch);
        Object.assign(w, patch);
    }, 'msg.workers.marked_left', { name: w.name });
}

/** Working again: the edit form, with the pay before leaving and this month filled in. */
export function rejoin() {
    const w = openWorker();
    if (!w || w.active !== false) return;
    showForm('edit', true);
}

/** Owner: removes a member added by mistake (nothing recorded). */
export async function deleteMember() {
    const w = openWorker();
    if (!w || !isOwner() || !nothingRecorded(w) || Helpers.isBusy('workers.delete')) return;
    const ok = await UIManager.showModal(t('msg.workers.delete_confirm', { name: w.name }), t('ui.workers.delete'), true, { confirmLabel: t('ui.workers.delete'), danger: true });
    if (!ok) return;
    await save('workers.delete', async () => {
        await repo.deleteWorker(w.id);
        state.workers = state.workers.filter(x => x.id !== w.id);
        state.open = '';
    }, 'msg.workers.deleted', { name: w.name });
}

/**
 * The month shown for the open member as WhatsApp text, in the app's language: the pay, anything
 * owed from before or taken from an advance, each payment, and what carries on (WP-1 … WP-5).
 * @returns {string}
 */
export function statementText() {
    const item = paySummary(state.workers, state.month).rows.find(i => i.worker.id === state.open);
    const r = item?.row;
    if (!r) return '';
    const w = item.worker;
    const { left, advance } = balanceParts(r.closing);
    const paid = (w.entries || []).filter(e => e.month === state.month).sort((a, b) => String(a.date).localeCompare(String(b.date)));
    return [
        t('ui.workers.st_title', { name: w.name, month: monthName(state.month) }),
        t('ui.workers.st_pay', { amount: formatRupees(r.pay) }),
        r.opening > 0 ? t('ui.workers.st_before', { amount: formatRupees(r.opening) }) : '',
        r.recovered > 0 ? t('ui.workers.from_advance', { amount: formatRupees(r.recovered) }) : '',
        ...paid.map(e => `${dayName(e.date)} · ${formatRupees(e.amount)} · ${t(KIND_KEYS[e.kind] || KIND_KEYS.pay)} · ${t(MODE_KEYS[e.mode] || MODE_KEYS.cash)}`),
        left > 0 ? t('ui.workers.balance_left', { amount: formatRupees(left) })
            : advance > 0 ? t('ui.workers.advance_carried', { amount: formatRupees(advance) }) : t('ui.workers.nothing_left')
    ].filter(Boolean).join('\n');
}

/** Shares the month's statement on WhatsApp (text; the owner picks the chat). */
export function share() {
    const text = statementText();
    if (text) openExternal(`https://wa.me/?text=${encodeURIComponent(text)}`);
}

/** Takes an entry off: one in Money by voiding its expense (the entry goes with it, VOID-EXP); an older one as before. */
export async function removeEntry(workerId, entryId) {
    const w = state.workers.find(x => x.id === workerId);
    const entry = w?.entries?.find(e => e.id === entryId);
    if (!entry || Helpers.isBusy('workers.remove')) return;
    const expenseId = payExpenseId(w, entry);
    if (expenseId) {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) return warn('msg.workers.needs_internet');
        const reason = await askReason({ titleKey: 'ui.workers.void_title', explainKey: 'ui.workers.void_explain', labelKey: 'ui.expenses.void_reason', confirmKey: 'ui.workers.void', danger: true });
        if (!reason) return;
        try {
            await Helpers.runExclusive('workers.remove', '#workers .btn, #wpSheet .btn', () => FirebaseService.voidExpense(expenseId, reason));
        } catch (e) {
            console.warn('Crew pay not voided:', e?.code || e);
            UIManager.showToast(t(isPermissionDenied(e) ? 'msg.expenses.void_failed' : 'msg.workers.not_saved'), 'error');
            return;
        }
        w.entries = w.entries.filter(e => e.id !== entryId);
        if (w.linked?.[entryId]) w.linked = Object.fromEntries(Object.entries(w.linked).filter(([k]) => k !== entryId));
        noteDue();
        render();
        refreshCash();
        UIManager.showToast(t('msg.workers.voided'), 'success');
        return;
    }
    const ok = await UIManager.showModal(t('msg.workers.remove_confirm', { amount: formatRupees(entry.amount), name: w.name }), t('ui.workers.remove'), true, { confirmLabel: t('ui.workers.remove'), danger: true });
    if (!ok) return;
    await save('workers.remove', async () => {
        await repo.removeEntry(w.id, entry);
        w.entries = w.entries.filter(e => e.id !== entryId);
    }, 'msg.workers.removed');
}

/** Signed out: nothing of the last owner's stays in memory. */
export function reset() {
    Object.assign(state, { workers: [], loaded: false, error: false, month: null, open: '', form: '', seq: state.seq + 1, rejoining: false });
}

export const WorkersManager = {
    init, render, reset, step, open, showForm, cancel, saveWorker, savePay, saveEdit, saveLeft, rejoin, removeEntry,
    refreshPayDue, keep, pick, addToMoney, deleteMember, share, statementText, payVoided
};
