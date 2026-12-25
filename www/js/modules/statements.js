/**
 * @fileoverview Statements page (docs/insights-redesign.md §5.4, D-044): the documents no other page
 * has: month statement, FY statement and Export (bill lines or the CA's file). The party ledger opens
 * from the party (Dues, Insights › Parties); the day book prints from History (exportDayBook) and an
 * item's stock history shows on its sheet in Items & rates (itemHistory). Each shares by WhatsApp,
 * Print / PDF and CSV. Rows come from utils/statements.js and utils/business-metrics.js; this module
 * only renders and shares.
 * @module modules/statements
 */

import { AppState } from '../utils/state.js';
import { Helpers } from '../utils/helpers.js';
import { FirebaseService } from '../firebase/firestore-service.js';
import { UIManager } from '../ui/ui-manager.js';
import { t, tn, getLang } from '../i18n/index.js';
import { formatRupees, formatAmount, formatKg, withdrawalNoteText } from '../utils/money.js';
import { caveatKey } from '../utils/takeaways.js';
import { formatDay, formatMonth, formatDayTime, toLocalISODate, parseLocalDate, todayLocalISO, monthStart, endOfLocalDayExclusive, addLocalDays } from '../utils/dates.js';
import { pickReplayBase } from '../utils/finance-calc.js';
import { historyLoadedFrom, isFullHistoryLoaded, ensureHistoryFrom } from '../utils/history-window.js';
import { openExternal } from '../utils/open-external.js';
import { moneySummary, outstandingTotals, fiscalYearLabel } from '../utils/business-metrics.js';
import { MoneyManager } from './money.js';
import { moneyHtml, emptyState } from '../ui/components.js';
import { warningNotesHtml } from '../ui/disclosure.js';
import { infoTipHtml } from '../ui/info-tip.js';
import { icon } from '../ui/icons.js';
import { expenseTypeLabelKey } from '../utils/linked-expense.js';
import {
    dayBook, partyLedger, partyChoices, ledgerRange, itemLedger, exportLines, accountantLines, ACCOUNTANT_COLUMNS, csvLanguage, readCsvEnglish, writeCsvEnglish, plainLabel, csvDay, csvTime, groupTotals,
    fyStartYear, fyRange, duesAt, yearStatement, periodIsEmpty
} from '../utils/statements.js';
import { statementPdf, shareStatementPdf } from '../services/statement-share.js';
import { whatsAppReminderUrl } from '../utils/due-reminder.js';
import { billingSeesRateKind, can, RATE_KIND_PERMISSIONS } from '../utils/role-access.js';

/** The role sees this bill kind's rates (perms(); other rows, e.g. stock corrections: yes). */
const seesKind = (perms, kind) => !RATE_KIND_PERMISSIONS[kind] || perms[RATE_KIND_PERMISSIONS[kind]] !== false;
import { getInsightsContext } from '../utils/insights-context.js';
import { monthBounds, monthKeyOf } from '../utils/month-snapshots.js';
import { Exporter } from '../services/exporter.js';
import { stampedCsv, stampLine, printStamp, exportFilename } from '../utils/export-stamp.js';

const esc = (s) => Helpers.escapeHtml(String(s ?? ''));
/** Views of this page; 'day' and 'item' are documents made for History and the item sheet. */
const KINDS = ['month', 'fy', 'party', 'csv', 'accountant'];
/** Statements only the owner opens: their whole point is the file (#103). */
const OWNER_KINDS = ['csv', 'accountant'];
/** Statements whose files name customers or suppliers: confirm before exporting (#103). */
const NAMED_KINDS = ['day', 'party', 'item', 'csv', 'accountant'];
/** FY statement: how many financial years the picker offers (this one and the ones before). */
const FY_CHOICES = 8;

const printNum = (v) => (v === '' || v === null || v === undefined || !Number.isFinite(Number(v)) ? esc(v ?? '') : esc(Number(v).toLocaleString('en-IN', { maximumFractionDigits: 2 })));

/**
 * A CSV export as a printed table: the CSV's own header and rows, in its order, so the printout and the file agree.
 * @param {string[]} header
 * @param {Array<Array<*>>} rows
 * @param {Set<number>} numeric column indexes printed as numbers (right-aligned, Indian grouping)
 * @returns {string}
 */
function printTable(header, rows, numeric) {
    const cell = (v, i) => (numeric.has(i) ? `<td class="num">${printNum(v)}</td>` : `<td>${esc(v ?? '')}</td>`);
    return `<table class="table st-print"><thead><tr>${header.map((h, i) => `<th${numeric.has(i) ? ' class="num"' : ''}>${esc(h)}</th>`).join('')}</tr></thead>`
        + `<tbody>${rows.map(r => `<tr>${r.map(cell).join('')}</tr>`).join('')}</tbody></table>`;
}


/**
 * The month statement's stock lines (M17, M11): start + purchases at line rate ± corrections ± the stock-check gap
 * − cost of what was sold = end, all at line value, so they add up (the purchase bills, after the labour cut, are M16 above).
 * @param {Object} m moneySummary()
 * @returns {Array<[string, ?number, ?string, string]>} [label key, value, spec ID, permission]
 */
function stockLines(m) {
    const s = m.M17;
    if (!s) return [];
    return [
        ['ui.money.opening_stock', s.opening, null, 'stockValue'], ['ui.money.plus_bought', s.purchases, null, 'stockValue'],
        ...(s.adjustments ? [['ui.money.corrections', s.adjustments, null, 'stockValue']] : []),
        ...(Math.abs(s.gap) >= 0.005 ? [['ui.statements.f_stock_gap', -s.gap, null, 'stockValue']] : []),
        ['ui.money.cogs_minus', m.M2, null, 'profit'], ['ui.money.closing_stock', s.closing, null, 'stockValue']
    ];
}

export const StatementsManager = {
    kind: null,
    month: null,
    fy: null,
    partyKind: 'customer',
    partyKey: null,
    /** Party ledger period (ST3-RANGE): a LEDGER_PRESETS key, and the chosen days for 'custom'. */
    partyPreset: 'this-month',
    partyFrom: null,
    partyTo: null,
    itemKey: null,
    csvFrom: null,
    csvTo: null,
    current: null,
    /** Where the party ledger's Back returns to (the page it was opened from). */
    returnTab: null,

    init(route) {
        this.showOwnerParts();
        const kind = route === 'export' ? 'csv' : route;
        if (kind && KINDS.includes(kind)) this.open(kind);
        else this.showList();
    },

    /** Export buttons and the export-only statements are the owner's (#103). */
    showOwnerParts() {
        const owner = Exporter.allowed();
        document.querySelectorAll('#statements [data-owner-only]').forEach(el => { el.hidden = !owner; });
    },

    /** The page's Back: the party ledger opens from a party (D-044), so its Back returns there (Dues by default). */
    back() {
        if (this.kind === 'party' && window.app?.nav?.showTab) {
            const tab = this.returnTab || 'due';
            this.showList();
            return window.app.nav.showTab(tab);
        }
        return this.showList();
    },

    /** The three tiles. */
    showList() {
        this.kind = null;
        this.returnTab = null;
        const list = document.getElementById('statementsList');
        const view = document.getElementById('statementsView');
        if (list) list.hidden = false;
        if (view) view.hidden = true;
    },

    open(kind) {
        if (!KINDS.includes(kind)) return;
        this.showOwnerParts();
        if (OWNER_KINDS.includes(kind) && !Exporter.allowed()) {
            this.showList();
            return;
        }
        this.kind = kind;
        const list = document.getElementById('statementsList');
        const view = document.getElementById('statementsView');
        if (list) list.hidden = true;
        if (view) view.hidden = false;
        const now = new Date();
        if (!this.month) {
            const m = /^month:(\d{4}-\d{2})$/.exec(getInsightsContext().preset);
            this.month = m ? m[1] : monthKeyOf(now.getTime());
        }
        if (this.fy === null) this.fy = this.defaultFy(now);
        if (!this.csvFrom) this.csvFrom = toLocalISODate(monthStart(now));
        if (!this.csvTo) this.csvTo = todayLocalISO();
        this.renderControls();
        this.renderCsvOption();
        this.render();
    },


    /** Month statement ‹ › : one month back or forward, within the last 24 months. */
    stepMonth(dir) {
        const now = new Date();
        const opts = Array.from({ length: 24 }, (_, i) => monthKeyOf(monthStart(now, -i).getTime()));
        const next = opts[opts.indexOf(this.month) + (dir < 0 ? 1 : -1)];
        if (next) this.set('month', next);
    },

    /** FY statement: the financial years offered, newest first (start years). */
    fyOptions(now = new Date()) {
        const cur = fyStartYear(now);
        return Array.from({ length: FY_CHOICES }, (_, i) => cur - i);
    },

    /** FY statement opens on Money's FY when Money shows one, else on this financial year. */
    defaultFy(now = new Date()) {
        const { preset } = getInsightsContext();
        return preset === 'last-fy' ? fyStartYear(now) - 1 : fyStartYear(now);
    },

    /** FY statement ‹ › : one financial year back or forward, never past this one. */
    stepFy(dir) {
        const opts = this.fyOptions();
        const next = opts[opts.indexOf(this.fy) + (dir < 0 ? 1 : -1)];
        if (next !== undefined) this.set('fy', next);
    },

    /** Chooses the month the Month statement opens on next (Money › Month statement ›). */
    selectMonth(key) {
        if (/^\d{4}-\d{2}$/.test(String(key))) this.month = String(key);
    },

    /** Chooses the financial year the FY statement opens on next (Money › Print on an FY). */
    selectFy(startYear) {
        const y = Number(startYear);
        if (Number.isInteger(y) && this.fyOptions().includes(y)) this.fy = y;
    },


    /** Chooses the party the ledger opens on next (Dues › Statement, Insights › Parties row); Back returns to `from`.
     *  `scope`: 'retail' / 'wholesale' when opened from that Dues list, so the ledger shows the bills that list counts. */
    selectParty(partyKey, kind = 'customer', from = null, scope = null) {
        this.partyKey = partyKey || null;
        this.partyKind = kind === 'supplier' ? 'supplier' : 'customer';
        this.returnTab = typeof from === 'string' && from ? from : null;
        this.partyScope = scope === 'retail' || scope === 'wholesale' ? scope : null;
    },

    /** The customer bills the ledger reads: the Dues list's kind; retail only for a role without Wholesale (DA-4). */
    ledgerScope() {
        if (this.partyKind === 'supplier') return null;
        if (!can(AppState.userRole, 'wholesale', AppState.settings?.roleAccess)) return 'retail';
        return this.partyScope || null;
    },

    /** Party ledger for a party (from Insights › Parties or Dues). */
    openParty(partyKey, kind = 'customer', from = null) {
        this.selectParty(partyKey, kind, from);
        this.open('party');
    },

    /** Export: bill lines ('csv') or the CA's file ('accountant'), one tile, the same period. */
    setExport(kind) {
        if (OWNER_KINDS.includes(kind)) this.open(kind);
    },

    src() {
        return {
            purchases: AppState.purchaseHistory || [],
            wholesaleSales: AppState.salesHistory || [],
            retailSales: AppState.retailSalesHistory || [],
            stockAdjustments: AppState.stockAdjustments || [],
            expenses: AppState.expensesHistory || [],
            withdrawals: AppState.withdrawalsHistory || []
        };
    },

    covered(from) {
        return isFullHistoryLoaded() || (Number.isFinite(from) && from >= historyLoadedFrom());
    },

    /** The range's cash sessions (Money's loader and cache): their due legs count payments on old bills. */
    sessions(r) {
        return MoneyManager.sessions(r, () => { if (this.isOpen()) this.render(); });
    },

    isOpen() {
        const el = document.getElementById('statements');
        return !!el && el.classList.contains('active');
    },

    duesCaveat(sessions) {
        return sessions.complete === false ? `<div class="notice warn ins-caveat">${icon('triangle', 'i-sm')}<span class="sr-only">⚠ </span><span class="grow">${esc(t('ui.money.caveat_dues'))}</span></div>` : '';
    },

    /** Section permissions (Roles & access): lines a role may not see are left out of the screen and every export. */
    perms() {
        const may = (p) => can(AppState.userRole, p, AppState.settings?.roleAccess);
        return {
            profit: may('profit'), personalExpenses: may('personalExpenses'), stockValue: may('stockValue'),
            // Rates they can see (D-079), per bill kind
            // Sales rates as on bills until the owner changes their switches (chosenKey); purchase rates by their switch, as before
            purchaseRates: may('purchaseRates'),
            retailRates: billingSeesRateKind('retail', AppState.userRole, AppState.settings?.roleAccess),
            wholesaleRates: billingSeesRateKind('wholesale', AppState.userRole, AppState.settings?.roleAccess)
        };
    },

    /** CSV language: the app's, or English when "CSV in English" is on. */
    csvLang() { return csvLanguage(getLang(), readCsvEnglish()); },

    setCsvEnglish(on) {
        writeCsvEnglish(!!on);
        this.renderCsvOption();
        this.render();
    },

    renderCsvOption() {
        const el = document.getElementById('statementsCsvOption');
        if (!el) return;
        el.hidden = getLang() !== 'hi';
        el.innerHTML = el.hidden ? '' : `<label class="st-check"><input type="checkbox" id="statementsCsvEnglish"${readCsvEnglish() ? ' checked' : ''} data-onchange="statements.setCsvEnglish(this.checked)"> ${esc(t('ui.statements.csv_english'))}</label>`;
    },

    renderControls() {
        const lang = getLang();
        const heading = { month: 'ui.statements.month', fy: 'ui.statements.fy', party: 'ui.statements.party', csv: 'ui.statements.export', accountant: 'ui.statements.export' }[this.kind];
        const h = document.getElementById('statementsHeading');
        if (h) h.textContent = t(heading);
        let html = '';
        if (this.kind === 'month') {
            const now = new Date();
            const opts = Array.from({ length: 24 }, (_, i) => monthKeyOf(monthStart(now, -i).getTime()));
            const at = opts.indexOf(this.month);
            // The shared period control (U-61): ‹ the month as a chip ›, as on Money and the Day book
            // The one-line period control of Money and Insights (owner, 8 Dec): ‹ label › and the calendar menu
            html = `<div class="period ins-period period-compact st-month-step">`
                + `<button type="button" class="btn btn-icon" data-onclick="statements.stepMonth(-1)" aria-label="${esc(t('ui.money.earlier'))}"${at >= opts.length - 1 ? ' disabled' : ''}>${icon('chevL')}</button>`
                + `<span class="ins-period-label">${esc(formatMonth(monthBounds(this.month).from, { lang }))}</span>`
                + `<button type="button" class="btn btn-icon" data-onclick="statements.stepMonth(1)" aria-label="${esc(t('ui.money.later'))}"${at <= 0 ? ' disabled' : ''}>${icon('chevR')}</button>`
                + `<span class="period-menu">${icon('calendar')}<select class="ins-preset st-month-pick" aria-label="${esc(t('ui.statements.pick_month'))}" data-onchange="statements.set('month', this.value)">${opts.map(k => `<option value="${k}"${k === this.month ? ' selected' : ''}>${esc(formatMonth(monthBounds(k).from, { lang }))}</option>`).join('')}</select></span></div>`;
        } else if (this.kind === 'fy') {
            const opts = this.fyOptions();
            const at = opts.indexOf(this.fy);
            html = `<div class="period ins-period period-compact st-fy-step">`
                + `<button type="button" class="btn btn-icon" data-onclick="statements.stepFy(-1)" aria-label="${esc(t('ui.money.earlier'))}"${at >= opts.length - 1 ? ' disabled' : ''}>${icon('chevL')}</button>`
                + `<span class="ins-period-label">${esc(t('ui.money.fy_label', { years: fiscalYearLabel(Number(this.fy)) }))}</span>`
                + `<button type="button" class="btn btn-icon" data-onclick="statements.stepFy(1)" aria-label="${esc(t('ui.money.later'))}"${at <= 0 ? ' disabled' : ''}>${icon('chevR')}</button>`
                + `<span class="period-menu">${icon('calendar')}<select class="ins-preset st-fy-pick" aria-label="${esc(t('ui.statements.pick_fy'))}" data-onchange="statements.set('fy', this.value)">${opts.map(y => `<option value="${y}"${y === this.fy ? ' selected' : ''}>${esc(t('ui.money.fy_label', { years: fiscalYearLabel(y) }))}</option>`).join('')}</select></span></div>`;
        } else if (this.kind === 'party') {
            const parties = partyChoices(this.src(), this.partyKind);
            if (!this.partyKey || !parties.some(p => p.key === this.partyKey)) this.partyKey = parties[0]?.key || null;
            const r = ledgerRange(this.partyPreset, { from: this.partyFrom, to: this.partyTo });
            const today = todayLocalISO();
            const popt = (v, key) => `<option value="${esc(v)}"${v === this.partyPreset ? ' selected' : ''}>${esc(t(key))}</option>`;
            // One control row (ST-1): the party, then the period; "Choose dates…" adds the two days on a second row
            // Opened from a party (D-044) the side is known: only the party and the period, one row
            html = (this.returnTab ? '' : `<div class="ins-subtabs seg"><button type="button" aria-pressed="${this.partyKind === 'customer'}" data-onclick="statements.set('partyKind', 'customer')">${esc(t('ui.insights.customers'))}</button>`
                + `<button type="button" aria-pressed="${this.partyKind === 'supplier'}" data-onclick="statements.set('partyKind', 'supplier')">${esc(t('ui.insights.suppliers'))}</button></div>`)
                + `<div class="st-picks"><select class="form-control st-party-pick" aria-label="${esc(t('ui.insights.party'))}" data-onchange="statements.set('partyKey', this.value)">${parties.map(p => `<option value="${esc(p.key)}"${p.key === this.partyKey ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}</select>`
                + `<select class="form-control st-range-pick" aria-label="${esc(t('ui.money.period'))}" data-onchange="statements.set('partyPreset', this.value)">`
                + `${popt('this-month', 'ui.money.p_this_month')}${popt('last-month', 'ui.money.p_last_month')}${popt('this-fy', 'ui.statements.p_this_fy')}${popt('custom', 'ui.cmp.choose_dates')}</select></div>`
                + (this.partyPreset === 'custom'
                    ? `<div class="st-picks st-range-days"><input type="date" class="form-control" value="${esc(r.first)}" max="${esc(today)}" aria-label="${esc(t('ui.statements.from'))}" data-onchange="statements.set('partyFrom', this.value)">`
                    + `<input type="date" class="form-control" value="${esc(r.last)}" max="${esc(today)}" aria-label="${esc(t('ui.statements.to'))}" data-onchange="statements.set('partyTo', this.value)"></div>`
                    : '');
        } else if (this.kind === 'csv' || this.kind === 'accountant') {
            const seg = (k, key) => `<button type="button" aria-pressed="${this.kind === k}" data-onclick="statements.setExport('${k}')">${esc(t(key))}</button>`;
            // Export: what to export, then the period on one line (from – to)
            html = `<div class="ins-subtabs seg st-export-kind">${seg('csv', 'ui.statements.export_lines')}${seg('accountant', 'ui.statements.export_ca')}</div>`
                + `<div class="st-range"><input type="date" class="form-control" value="${esc(this.csvFrom)}" aria-label="${esc(t('ui.statements.from'))}" data-onchange="statements.set('csvFrom', this.value)">`
                + `<span aria-hidden="true">–</span><input type="date" class="form-control" value="${esc(this.csvTo)}" aria-label="${esc(t('ui.statements.to'))}" data-onchange="statements.set('csvTo', this.value)"></div>`;
        }
        const el = document.getElementById('statementsControls');
        if (el) el.innerHTML = html;
    },

    set(field, value) {
        if (!['month', 'fy', 'partyKind', 'partyKey', 'partyPreset', 'partyFrom', 'partyTo', 'csvFrom', 'csvTo'].includes(field)) return;
        if (field === 'fy') {
            const y = Number(value);
            if (!Number.isInteger(y)) return;
            value = y;
        }
        if (field === 'partyPreset' && value === 'custom' && this.partyPreset !== 'custom') {
            // Choose dates… starts on the days of the period shown
            const r = ledgerRange(this.partyPreset, { from: this.partyFrom, to: this.partyTo });
            this.partyFrom = r.first;
            this.partyTo = r.last;
        }
        this[field] = value;
        if (field === 'partyKind') this.partyKey = null;
        this.renderControls();
        this.render();
    },

    render() {
        const doc = document.getElementById('statementsDoc');
        if (!doc || !this.kind) return;
        const fn = { month: 'renderMonth', fy: 'renderFy', party: 'renderParty', csv: 'renderCsv', accountant: 'renderAccountant' }[this.kind];
        this.current = { ...this[fn](), period: this.periodOf() };
        doc.innerHTML = this.current.html;
        // Export makes a file: no WhatsApp of a one-line summary
        const wa = document.getElementById('statementsWhatsApp');
        if (wa) wa.hidden = OWNER_KINDS.includes(this.kind);
    },

    /** The period an export covers (its stamp and audit row): ISO days, `from` null = all loaded bills. */
    periodOf() {
        const loadedFrom = isFullHistoryLoaded() ? null : toLocalISODate(new Date(historyLoadedFrom()));
        if (this.kind === 'month') {
            const b = monthBounds(this.month);
            return { from: toLocalISODate(new Date(b.from)), to: toLocalISODate(addLocalDays(new Date(b.to), -1)) };
        }
        if (this.kind === 'fy') {
            const r = this.fyBounds();
            return { from: toLocalISODate(new Date(r.from)), to: toLocalISODate(addLocalDays(new Date(r.to), -1)) };
        }
        if (this.kind === 'csv' || this.kind === 'accountant') return { from: this.csvFrom, to: this.csvTo };
        if (this.kind === 'party') {
            const r = ledgerRange(this.partyPreset, { from: this.partyFrom, to: this.partyTo });
            return { from: r.first, to: r.last };
        }
        return { from: loadedFrom, to: todayLocalISO() };
    },

    notLoaded(label, from) {
        return {
            title: label, html: `<div class="empty"><p>${esc(t('ui.money.older_not_loaded', { period: label }))}</p><button type="button" class="btn btn-primary" data-onclick="statements.loadOlder(${Number.isFinite(from) ? from : 'null'})">${esc(t('ui.money.load_older'))}</button></div>`,
            share: '', csvHeader: [], csvRows: []
        };
    },

    async loadOlder(from) {
        try {
            const ok = await ensureHistoryFrom(from === null ? null : new Date(from));
            if (!ok) UIManager.showToast(t('msg.money.could_not_load'));
        } catch (e) {
            console.error('Statements: loading older bills failed:', e);
            UIManager.showToast(t('msg.money.could_not_load'));
        }
        this.renderControls();
        this.render();
    },

    kindLabel(kind, lang) {
        return t(`ui.statements.k_${String(kind).replace(/[A-Z]/g, ch => `_${ch.toLowerCase()}`)}`, null, lang);
    },

    /**
     * The day book of the days `first`–`last` (ISO, inclusive): History's Print / Share (D-044).
     * @param {string} first
     * @param {string} [last]
     */
    dayBookDoc(first, last = first) {
        const lang = getLang();
        const d = parseLocalDate(first) || new Date();
        const dLast = parseLocalDate(last) || d;
        const one = toLocalISODate(d) === toLocalISODate(dLast);
        const from = d.getTime();
        const to = endOfLocalDayExclusive(dLast).getTime();
        const label = one ? formatDay(d, { lang }) : `${formatDay(d, { lang })} – ${formatDay(dLast, { lang })}`;
        const title = `${t('ui.statements.day_book')} · ${label}`;
        if (!this.covered(from)) return this.notLoaded(label, from);
        const perms = this.perms();
        const cl = this.csvLang();
        const tc = (k) => t(k, null, cl);
        const sessions = this.sessions({ from, to });
        const { rows, totals } = dayBook(this.src(), { from, to }, { personal: perms.personalExpenses, sessions: sessions.list });
        const isToday = one && toLocalISODate(d) === todayLocalISO();
        // A period's rows carry their day too
        const timeOf = (r) => (!r.t ? '' : one ? formatDayTime(r.t, { lang }).split(', ').pop() : formatDayTime(r.t, { lang }));
        const noteOf = (r, l) => (r.kind === 'withdrawal' ? withdrawalNoteText(r.note, l) : r.note);
        // Phones stack each row like the party ledger (N-20): time and kind, then the details, with the amount always on the right
        const dueLabel = esc(t('ui.statements.due'));
        const body = rows.map(r => `<tr><td class="st-when">${esc(timeOf(r))}</td><td class="st-what">${esc(this.kindLabel(r.kind))}</td><td class="st-detail">${esc([r.billNo, r.party, noteOf(r)].filter(Boolean).join(' · '))}</td><td class="num st-amt">${moneyHtml(r.amount)}</td><td class="num st-due" data-label="${dueLabel}">${r.due ? moneyHtml(r.due) : ''}</td></tr>`).join('');
        // Expenses are business only (M4, as Money; the same for every role); personal and written-off dues get their own lines
        const tot = [
            ['ui.statements.t_sales', totals.sales, totals.salesCount, 'M1'], ['ui.statements.t_purchases', totals.purchases, totals.purchaseCount, 'M16'],
            ['ui.statements.t_expenses', totals.expenses, undefined, 'M4'], ['ui.statements.t_withdrawals', totals.withdrawals, undefined, 'M9'],
            ['ui.statements.t_due_received', totals.dueReceived, undefined, 'M12'], ['ui.statements.t_due_paid', totals.duePaid, undefined, 'M13'],
            ...(totals.personal ? [['ui.money.personal_expenses', totals.personal, undefined, 'M8']] : []),
            ...(totals.writtenOff ? [['ui.statements.t_written_off', totals.writtenOff, undefined, 'M5']] : []),
            ...(totals.writtenOffPayable ? [['ui.statements.t_written_off_payable', totals.writtenOffPayable, undefined, '']] : []),
            ...(totals.saleDiffs ? [['ui.statements.t_sale_diffs', totals.saleDiffs, undefined, 'M27']] : []), ...(totals.purchaseDiffs ? [['ui.statements.t_purchase_diffs', totals.purchaseDiffs, undefined, 'M27']] : [])
        ];
        // Totals first (owner, 8 Dec), then the rows
        const html = `<h3 class="st-title">${esc(title)}</h3>`
            + this.duesCaveat(sessions)
            + (isToday ? '' : `<div class="st-totals">${tot.map(([k, v, c, id]) => `<div class="ins-line"><span>${esc(t(k))}${c !== undefined ? ` (${c})` : ''}</span><span${id ? ` data-metric-export="${esc(id)}"` : ''}>${Number.isFinite(Number(v)) ? esc(formatRupees(Number(v))) : '—'}</span></div>`).join('')}</div>`)
            + (body ? `<div class="ins-scroll st-daybook-wrap" tabindex="0" role="region" aria-label="${esc(title)}"><table class="table st-daybook"><thead><tr><th>${esc(t('ui.statements.time'))}</th><th>${esc(t('ui.statements.what'))}</th><th>${esc(t('ui.statements.details'))}</th><th class="num">${esc(t('ui.money.amount'))}</th><th class="num">${dueLabel}</th></tr></thead><tbody>${body}</tbody></table></div>`
                : emptyState({ icon: 'file', title: t('ui.statements.nothing_on_day') }));
        let share = [title, ...tot.map(([k, v]) => `${t(k)}: ${formatRupees(v)}`)].join('\n');
        // Today's totals have one home (Today); today's day book lists the bills only.
        if (isToday) share = [title, ...rows.map(r => [timeOf(r), this.kindLabel(r.kind), r.billNo, r.party, noteOf(r), formatRupees(r.amount)].filter(Boolean).join(' · '))].join('\n');
        const csvHeader = [tc('ui.statements.date'), tc('ui.statements.time'), tc('ui.statements.what'), tc('ui.statements.bill_no'), tc('ui.insights.party'), tc('ui.statements.details'), tc('ui.money.amount'), tc('ui.statements.cash'), tc('ui.statements.online'), tc('ui.statements.due'), tc('ui.statements.difference')];
        const csvRows = rows.map(r => [csvDay(r.t), csvTime(r.t), this.kindLabel(r.kind, cl), r.billNo, r.party, noteOf(r, cl), r.amount, r.cash, r.online, r.due, r.diff || 0]);
        return { title, html, share, csvHeader, csvRows, period: { from: toLocalISODate(d), to: toLocalISODate(dLast) } };
    },

    renderMonth() {
        const lang = getLang();
        const b = monthBounds(this.month);
        const to = Math.min(b.to, Date.now() + 1);
        const label = formatMonth(b.from, { lang });
        const title = `${t('ui.statements.month')} · ${label}`;
        if (!this.covered(b.from)) return this.notLoaded(label, b.from);
        const base = pickReplayBase({ checkpoint: FirebaseService.getStockCheckpointState?.() || null, fullHistory: isFullHistoryLoaded(), from: b.from });
        const sessions = this.sessions({ from: b.from, to });
        const m = moneySummary({ ...this.src(), items: AppState.items || [], base, sessions: sessions.list, duesComplete: sessions.complete !== false }, { from: b.from, to });
        const perms = this.perms();
        const cl = this.csvLang();
        const estimate = m.caveats.some(c => c.key === 'uncosted');
        // [label, value, spec ID, permission needed]
        const lines = [
            ['ui.money.sales', m.M1.total, 'M1'], ['ui.money.cogs_minus', m.M2, 'M2', 'profit'], ...(m.M28 ? [['ui.money.labour_in_sales_minus', m.M28, 'M28']] : []), ['ui.money.gross_eq', m.M3.total, 'M3', 'profit'],
            ['ui.money.business_minus', m.M4.total, 'M4'], ['ui.money.labour_cut_plus', m.M7, 'M7'], ...(m.M28 ? [['ui.money.labour_collected_plus', m.M28, 'M28']] : []), ['ui.money.bad_debts_minus', m.M5, 'M5'], ...(m.M27 ? [['ui.money.diffs_plus', m.M27, 'M27']] : []), [estimate ? 'ui.money.profit_eq_estimate' : 'ui.money.profit_eq', m.M6.total, 'M6', 'profit'],
            ['ui.money.personal_expenses', m.M8.total, 'M8', 'personalExpenses'], ['ui.money.withdrawals', m.M9, 'M9'],
            ['ui.money.kept', m.M10, 'M10', 'profit'], ['ui.money.money_in', m.M12.total, 'M12'], ['ui.money.money_out', m.M13.total, 'M13'],
            ['ui.money.net_money', m.M14, 'M14'], ['ui.money.bought', m.M16.total, 'M16'],
            ...stockLines(m)
        ].filter(([, , , perm]) => !perm || perms[perm]);
        if (periodIsEmpty(m)) return this.noActivity(title, label);
        const notes = this.caveatNotes(perms.profit ? m.caveats : m.caveats.filter(c => c.key === 'dues'));
        const body = `<h3 class="st-title">${esc(title)}</h3>`
            + lines.map(([k, v, id, perm]) => `<div class="ins-line${/_eq|kept|net_money/.test(k) ? ' ins-total' : ''}${id ? '' : ' ins-sub'}"${perm ? ` data-perm="${perm}"` : ''}><span>${esc(t(k))}</span><span${id ? ` data-metric-export="${id}"` : ''}>${moneyHtml(v)}</span></div>`).join('');
        const html = body + warningNotesHtml('st-month', 'stMonthWarn', notes);
        const share = [title, ...lines.map(([k, v]) => `${plainLabel(t(k))}: ${v === null ? '—' : formatRupees(v)}`)].join('\n');
        return { title, html, printHtml: body + notes.join(''), share, csvHeader: [t('ui.statements.what', null, cl), t('ui.money.amount', null, cl)], csvRows: lines.map(([k, v]) => [plainLabel(t(k, null, cl)), v === null ? '' : v]) };
    },

    /** Money's caveats as notice HTML, one each (collapsed by warningNotesHtml on screen, open in print). */
    caveatNotes(caveats) {
        return caveats.map(c => `<div class="notice warn ins-caveat"${c.key === 'dues' ? '' : ' data-perm="profit"'}>${icon('triangle', 'i-sm')}<span class="sr-only">⚠ </span><span class="grow">${esc(t(`ui.money.caveat_${caveatKey(c)}`, { qty: c.qty, amount: formatAmount(c.estimate ?? c.amount ?? c.gap ?? 0) }))}</span></div>`);
    },

    /** A period with no bill, expense, withdrawal or payment: one line instead of a page of ₹0. */
    noActivity(title, label) {
        const line = t('ui.statements.no_activity', { period: label });
        return { title, html: `<h3 class="st-title">${esc(title)}</h3>${emptyState({ title: line })}`, share: `${title}\n${line}`, csvHeader: [], csvRows: [] };
    },

    /** The FY statement's [from, to): 1 April to 31 March, or to the end of today for this year. */
    fyBounds() {
        const r = fyRange(Number(this.fy));
        const endOfToday = endOfLocalDayExclusive(new Date()).getTime();
        return { from: r.from, to: Math.min(r.to, endOfToday), end: r.to, ongoing: r.to > endOfToday };
    },

    /** M4 category as shown (Money › Spending's names). */
    categoryName(k, lang) {
        if (k === 'untagged') return t('ui.money.untagged', null, lang);
        if (k === 'other') return t('ui.money.other', null, lang);
        const key = expenseTypeLabelKey(k);
        return key ? t(key, null, lang) : k;
    },

    /**
     * FY statement (ST7): the financial year's P&L for the CA, from Money's figures of that year:
     * sales, purchases, stock, gross profit, expenses by category, labour, net profit, money taken out
     * and dues at the year end. Printable; its lines are the CSV.
     */
    renderFy() {
        const lang = getLang();
        const r = this.fyBounds();
        const fyText = (l) => t('ui.money.fy_label', { years: fiscalYearLabel(Number(this.fy)) }, l);
        const fy = fyText(lang);
        const title = `${t('ui.statements.fy')} · ${fy}`;
        if (!this.covered(r.from)) return this.notLoaded(fy, r.from);
        const base = pickReplayBase({ checkpoint: FirebaseService.getStockCheckpointState?.() || null, fullHistory: isFullHistoryLoaded(), from: r.from });
        const sessions = this.sessions({ from: r.from, to: r.to });
        const src = this.src();
        const m = moneySummary({ ...src, items: AppState.items || [], base, sessions: sessions.list, duesComplete: sessions.complete !== false }, { from: r.from, to: r.to });
        if (periodIsEmpty(m)) return this.noActivity(title, fy);
        // Dues at the year end; this year's are today's, Dues' own figures (O3, O4)
        const open = outstandingTotals(src);
        const dues = r.ongoing ? { receivable: open.receivable.total, payable: open.payable.total } : duesAt(src, r.end);
        const y = yearStatement(m, { dues });
        const perms = this.perms();
        const cl = this.csvLang();
        const span = `${formatDay(r.from, { lang })} – ${formatDay(addLocalDays(new Date(r.to), -1), { lang })}`;
        const L = (key) => (l) => t(key, null, l);
        // [label in a language, value, spec ID, permission needed, class]
        // Trading (M11): stock and purchases on one basis, the line value, so start + purchases ± corrections − end = cost of
        // what was sold; the purchase bills (after the labour cut) and the labour cut are shown under the purchases
        const trading = m.M17 && perms.stockValue
            ? [
                [L('ui.money.sales'), y.sales, 'M1'],
                [L('ui.money.opening_stock'), m.M17.opening, null, 'stockValue'],
                [L('ui.money.plus_bought'), m.M17.purchases, null, 'stockValue'],
                [L('ui.statements.f_purchase_bills'), y.purchases, 'M16', null, 'ins-sub'],
                ...(m.M7 ? [[L('ui.money.labour_deducted'), m.M7, 'M7', null, 'ins-sub']] : []),
                ...(m.M17.adjustments ? [[L('ui.money.corrections'), m.M17.adjustments, null, 'stockValue']] : []),
                ...(Math.abs(m.M17.gap) >= 0.005 ? [[L('ui.statements.f_stock_gap'), -m.M17.gap, null, 'stockValue']] : []),
                [L('ui.statements.f_less_closing'), m.M17.closing, null, 'stockValue'],
                [L('ui.statements.f_cogs_eq'), y.cogs, 'M2', 'profit'],
                ...(y.labour.collected ? [[L('ui.money.labour_in_sales_minus'), y.labour.collected, 'M28', 'profit']] : []),
                [L('ui.money.gross_eq'), y.gross, 'M3', 'profit', 'ins-total']
            ]
            : [
                [L('ui.money.sales'), y.sales, 'M1'], [L('ui.statements.f_purchases'), y.purchases, 'M16'],
                [L('ui.money.cogs_minus'), y.cogs, 'M2', 'profit'],
                ...(y.labour.collected ? [[L('ui.money.labour_in_sales_minus'), y.labour.collected, 'M28', 'profit']] : []),
                [L('ui.money.gross_eq'), y.gross, 'M3', 'profit', 'ins-total']
            ];
        const groups = [
            ['ui.statements.s_trading', trading],
            ['ui.statements.s_expenses', [
                ...y.categories.map(c => [(l) => this.categoryName(c.category, l), c.total]),
                [L('ui.statements.f_labour'), y.labour.net, 'M21'],
                ...(y.labour.cut || y.labour.collected ? [[L('ui.money.labour_paid'), y.labour.paid, 'M20', null, 'ins-sub']] : []),
                ...(y.labour.cut ? [[L('ui.money.labour_deducted'), y.labour.cut, 'M7', null, 'ins-sub']] : []),
                ...(y.labour.collected ? [[L('ui.finance.labour_collected'), y.labour.collected, 'M28', null, 'ins-sub']] : []),
                ...(y.badDebts ? [[L('ui.statements.f_bad_debts'), y.badDebts, 'M5']] : []),
                ...(y.ignoredDiffs ? [[L('ui.statements.f_diffs'), -y.ignoredDiffs, 'M27']] : []),
                [L('ui.statements.f_total_expenses'), y.expenses, null, null, 'ins-total'],
                [L(y.estimate ? 'ui.statements.f_net_profit_estimate' : 'ui.statements.f_net_profit'), y.profit, 'M6', 'profit', 'ins-total']
            ]],
            ['ui.statements.s_out', [
                [L('ui.money.withdrawals'), y.withdrawals, 'M9'], [L('ui.money.personal_expenses'), y.personal, 'M8', 'personalExpenses']
            ]],
            [r.ongoing ? 'ui.statements.s_dues_now' : 'ui.statements.s_dues_end', [
                [L('ui.statements.f_to_receive'), dues.receivable], [L('ui.statements.f_to_pay'), dues.payable]
            ]]
        ].map(([head, lines]) => ({ head, lines: lines.filter(([, , , perm]) => !perm || perms[perm]) }));
        const notes = this.caveatNotes(perms.profit ? m.caveats : m.caveats.filter(c => c.key === 'dues'));
        if (!r.ongoing && !isFullHistoryLoaded()) {
            notes.push(`<div class="notice warn ins-caveat">${icon('triangle', 'i-sm')}<span class="sr-only">⚠ </span><span class="grow">${esc(t('ui.statements.fy_dues_loaded'))}</span>`
                + `<button type="button" class="btn btn-ghost btn-sm" data-onclick="statements.loadOlder(null)">${esc(t('ui.money.load_older'))}</button></div>`);
        }
        const amount = (v) => (v === null || v === undefined ? '—' : formatRupees(v));
        const lines = groups.map(g => `<h4 class="st-sec">${esc(t(g.head))}</h4>`
                + g.lines.map(([label, v, id, perm, cls]) => `<div class="ins-line${cls ? ` ${cls}` : ''}"${perm ? ` data-perm="${perm}"` : ''}><span>${esc(label(lang))}</span><span${id ? ` data-metric-export="${id}"` : ''}>${moneyHtml(v)}</span></div>`).join('')).join('');
        const share = [title, span, ...groups.flatMap(g => g.lines.map(([label, v]) => `${plainLabel(label(lang))}: ${amount(v)}`))].join('\n');
        const csvRows = groups.flatMap(g => g.lines.map(([label, v]) => [t(g.head, null, cl), plainLabel(label(cl)), v === null || v === undefined ? '' : v]));
        const head = `<h3 class="st-title">${esc(title)}</h3>`;
        // The printed copy names its dates (for the CA); on screen the FY chip says it
        return {
            title, html: head + lines + warningNotesHtml('st-fy', 'stFyWarn', notes), printHtml: `${head}<p>${esc(span)}</p>${lines}${notes.join('')}`, share,
            csvHeader: [t('ui.statements.section', null, cl), t('ui.statements.what', null, cl), t('ui.money.amount', null, cl)], csvRows
        };
    },

    renderParty() {
        const lang = getLang();
        if (!this.partyKey) return { title: t('ui.statements.party'), html: emptyState({ icon: 'users', title: t('ui.insights.no_parties') }), share: '', csvHeader: [], csvRows: [] };
        const r = ledgerRange(this.partyPreset, { from: this.partyFrom, to: this.partyTo });
        const firstDay = /** @type {Date} */ (parseLocalDate(r.first));
        const lastDay = /** @type {Date} */ (parseLocalDate(r.last));
        const period = `${formatDay(firstDay, { lang })} – ${formatDay(lastDay, { lang })}`;
        if (!this.covered(r.from)) return this.notLoaded(period, r.from);
        const l = partyLedger(this.src(), this.partyKey, this.partyKind, { from: r.from, to: r.to, scope: this.ledgerScope() });
        const title = `${t('ui.statements.party')} · ${l.name}`;
        // The year on each date only when the period spans two years (ST-12)
        const year = r.first.slice(0, 4) !== r.last.slice(0, 4);
        // Below 0 the party has paid ahead: an advance, never "to receive" (D-072)
        const word = (v, wl) => t(v < -0.005 ? 'ui.statements.advance' : this.partyKind === 'supplier' ? 'ui.statements.to_pay' : 'ui.statements.to_receive', { amount: formatRupees(Math.abs(v)) }, wl);
        const soldKey = this.partyKind === 'supplier' ? 'ui.statements.bought_col' : 'ui.statements.sold_col';
        const soldLabel = esc(t(soldKey));
        const paidLabel = esc(t('ui.statements.paid_col'));
        // ST3-OPEN: the opening balance first (everything before the period), the closing balance last
        const rows = [
            { t: firstDay.getTime(), kind: 'openingBalance', billNo: '', debit: 0, credit: 0, balance: l.opening, sum: true },
            ...l.rows,
            { t: lastDay.getTime(), kind: 'closingBalance', billNo: '', debit: 0, credit: 0, balance: l.closing, sum: true }
        ];
        // Phones stack each row (U-21): date and bill, then sold / paid, with the balance always on the right
        // A row with a bill opens it (owner, 8 Dec): payments and write-offs are on their bill too
        const side = this.partyKind === 'supplier' ? 'supplier' : 'customer';
        const tap = (no) => (no ? ` role="button" tabindex="0" class="st-tap" data-onclick="statements.openBill('${Helpers.escapeJsAttr(no)}', '${side}')"` : '');
        const body = rows.map(e => `<tr${e.sum ? ' class="st-sum"' : tap(e.billNo)}><td class="st-when">${esc(formatDay(e.t, { lang, year }))}</td><td class="st-what">${esc([this.kindLabel(e.kind), e.billNo, e.note].filter(Boolean).join(' · '))}</td><td class="num st-sold" data-label="${soldLabel}">${e.debit ? moneyHtml(e.debit) : ''}</td><td class="num st-paid" data-label="${paidLabel}">${e.credit ? moneyHtml(e.credit) : ''}</td><td class="num st-bal">${moneyHtml(e.balance)}</td></tr>`).join('');
        const table = `<div class="ins-scroll st-ledger-wrap" tabindex="0" role="region" aria-label="${esc(title)}"><table class="table st-ledger"><thead><tr><th>${esc(t('ui.statements.date'))}</th><th>${esc(t('ui.statements.what'))}</th><th class="num">${soldLabel}</th><th class="num">${paidLabel}</th><th class="num">${esc(t('ui.statements.balance'))}</th></tr></thead><tbody>${body}</tbody></table></div>`;
        const hero = (extra, mark = '') => `<div class="hero st-balance"><div class="hero-cap">${esc(t('ui.statements.k_closing_balance'))} · ${esc(period)}${mark}</div><div class="hero-fig display-num" data-metric-export="O4">${esc(word(l.closing))}</div>${extra}</div>`;
        // Internal checks stay on this screen, never on the customer's copy (ST-3): the Dues check only when the period reaches today
        const toToday = r.to >= Date.now();
        // The same basis as Dues: Σ BILL-DUE less the party's advances (D-072)
        const matches = Math.abs(l.closing - (l.due - l.advance)) <= 1;
        // Matching: a small ✓ on the caption; only a difference gets a warning line
        const tick = toToday && matches ? ` <span class="tone-pos st-match" title="${esc(t('ui.statements.matches_outstanding'))}">${icon('check', 'i-sm')}<span class="sr-only">${esc(t('ui.statements.matches_outstanding'))}</span></span>` : '';
        const check = toToday && !matches ? `<div class="notice warn st-match">${icon('triangle', 'i-sm')}<span class="grow"><span class="sr-only">⚠ </span>${esc(t('ui.statements.differs_outstanding', { amount: formatRupees(l.due) }))}</span></div>` : '';
        const loadedNote = isFullHistoryLoaded() ? '' : `<p class="ins-hint st-loaded">${infoTipHtml(t('ui.statements.opening_loaded_tip'))}<button type="button" class="btn btn-ghost btn-sm" data-onclick="statements.loadOlder(null)">${esc(t('ui.money.load_older'))}</button></p>`;
        const html = `<h3 class="st-title">${esc(l.name)}</h3>${hero(check, tick)}${loadedNote}${table}`;
        const shop = String(AppState.settings?.shopName || '').trim();
        const printHtml = `${shop ? `<h2>${esc(shop)}</h2>` : ''}<h3>${esc(title)}</h3>${hero('')}${table}`;
        const share = [title, period, `${this.kindLabel('openingBalance')}: ${formatRupees(l.opening)}`, `${this.kindLabel('closingBalance')}: ${word(l.closing)}`].join('\n');
        const caption = [shop, title, period, `${t('ui.statements.k_closing_balance')}: ${word(l.closing)}`].filter(Boolean).join('\n');
        const statement = {
            shop, title, period, balance: `${t('ui.statements.k_closing_balance')}: ${word(l.closing)}`,
            columns: [t('ui.statements.date'), t('ui.statements.what'), t(soldKey), t('ui.statements.paid_col'), t('ui.statements.balance')],
            rows: rows.map(e => ({
                cells: [formatDay(e.t, { lang, year }), [this.kindLabel(e.kind), e.billNo, e.note].filter(Boolean).join(' · '), e.debit ? formatRupees(e.debit) : '', e.credit ? formatRupees(e.credit) : '', formatRupees(e.balance)],
                strong: !!e.sum
            })),
            pageLabel: (n, of) => t('ui.statements.page_of', { n, of })
        };
        const cl = this.csvLang();
        const tc = (k) => t(k, null, cl);
        const csvHeader = [tc('ui.statements.date'), tc('ui.statements.what'), tc('ui.statements.bill_no'), tc(soldKey), tc('ui.statements.paid_col'), tc('ui.statements.balance')];
        const csvRows = rows.map(e => [csvDay(e.t), this.kindLabel(e.kind, cl), e.billNo, e.debit || '', e.credit || '', e.balance]);
        return { title, html, printHtml, share, caption, statement, phone: l.phone, csvHeader, csvRows };
    },

    renderItem() {
        const lang = getLang();
        const item = (AppState.items || []).find(i => i.id === this.itemKey);
        if (!item) return { title: t('ui.statements.item'), html: emptyState({ icon: 'file', title: t('ui.statements.nothing') }), share: '', csvHeader: [], csvRows: [] };
        const name = lang === 'hi' ? item.hindiName || item.name : item.name;
        const title = `${t('ui.statements.item')} · ${name}`;
        if (!isFullHistoryLoaded()) {
            const n = this.notLoaded(name, null);
            n.html = `<p class="ins-hint">${esc(t('ui.statements.item_needs_all'))}</p>${n.html}`;
            return n;
        }
        const l = itemLedger(this.src(), AppState.items || [], this.itemKey);
        const perms = this.perms();
        const cl = this.csvLang();
        const tc = (k) => t(k, null, cl);
        // Average cost and purchase rates need purchaseRates; stock value needs stockValue; below-cost needs profit.
        const showCost = perms.purchaseRates;
        const rateOf = (r) => (seesKind(perms, r.kind) ? r.rate : '');
        // Fits a 390 px sheet (owner, 8 Dec): short dates, kind and bill on one cut line, numbers never wrap; a bill row opens its bill
        const oneYear = new Set(l.rows.map(r => (r.t ? new Date(r.t).getFullYear() : null)).filter(Boolean)).size <= 1;
        const body = l.rows.map(r => {
            const below = r.belowCost && perms.profit;
            const cls = [below || r.beforeBought ? 'st-flag' : '', r.billNo && r.kind !== 'adjustment' ? 'st-tap' : ''].filter(Boolean).join(' ');
            const tap = r.billNo && r.kind !== 'adjustment' ? ` role="button" tabindex="0" data-onclick="statements.openBill('${Helpers.escapeJsAttr(r.billNo)}', '${Helpers.escapeJsAttr(r.kind)}')"` : '';
            return `<tr${cls ? ` class="${cls}"` : ''}${tap}><td class="st-when">${esc(r.t ? formatDay(r.t, { lang, year: !oneYear }) : '')}</td><td class="st-what" title="${esc([this.kindLabel(r.kind), r.billNo, r.party].filter(Boolean).join(' · '))}">${esc([this.kindLabel(r.kind), r.billNo].filter(Boolean).join(' · '))}${below ? ` <span class="tone-warn" data-perm="profit">${icon('triangle', 'i-sm')}<span class="sr-only">⚠ </span>${esc(t('ui.statements.below_cost'))}</span>` : ''}${r.beforeBought ? ` <span class="tone-warn">${icon('triangle', 'i-sm')}<span class="sr-only">⚠ </span>${esc(t('ui.statements.before_bought'))}</span>` : ''}</td><td class="num">${r.qty > 0 ? '+' : ''}${formatKg(r.qty)}</td><td class="num">${formatKg(r.balanceQty)}</td>${showCost ? `<td class="num" data-perm="purchaseRates">${esc(formatAmount(r.avgCost, 'avgRate'))}</td>` : ''}</tr>`;
        }).join('');
        const closingText = (rate) => (perms.stockValue && perms.purchaseRates
            ? t('ui.statements.kg_at', { kg: formatKg(l.closing.qty), rate: formatAmount(l.closing.rate, rate), value: formatRupees(l.closing.value) })
            : t('ui.statements.kg_left', { kg: formatKg(l.closing.qty) }));
        const closing = closingText('avgRate');
        const html = `<h3 class="st-title">${esc(title)}</h3>`
            + `<div class="ins-line ins-total"><span>${esc(t('ui.statements.closing_stock'))}</span><span data-metric-export="S4"${perms.stockValue ? ' data-perm="stockValue"' : ''}>${esc(closing)}</span></div>`
            + `<div class="ins-scroll" tabindex="0" role="region" aria-label="${esc(title)}"><table class="table st-item-ledger"><thead><tr><th>${esc(t('ui.statements.date'))}</th><th>${esc(t('ui.statements.what'))}</th><th class="num">${esc(t('ui.insights.kg'))}</th><th class="num">${esc(t('ui.statements.stock_kg'))}</th>${showCost ? `<th class="num" data-perm="purchaseRates">${esc(t('ui.statements.avg_cost'))}</th>` : ''}</tr></thead><tbody>${body || `<tr><td colspan="5">${esc(t('ui.statements.nothing'))}</td></tr>`}</tbody></table></div>`;
        const share = [title, closingText('ratePaise')].join('\n');
        const csvHeader = [tc('ui.statements.date'), tc('ui.statements.what'), tc('ui.statements.bill_no'), tc('ui.insights.party'), tc('ui.insights.kg'), tc('ui.statements.rate'), tc('ui.statements.stock_kg'), ...(showCost ? [tc('ui.statements.avg_cost')] : [])];
        const csvRows = l.rows.map(r => [csvDay(r.t), this.kindLabel(r.kind, cl), r.billNo, r.party, r.qty, rateOf(r), r.balanceQty, ...(showCost ? [r.avgCost] : [])]);
        return { title, html, share, csvHeader, csvRows };
    },

    renderCsv() {
        const lang = getLang();
        const from = (parseLocalDate(this.csvFrom) || new Date()).getTime();
        const toD = parseLocalDate(this.csvTo) || new Date();
        const to = endOfLocalDayExclusive(toD).getTime();
        const label = `${formatDay(from, { lang })} – ${formatDay(toD, { lang })}`;
        const title = `${t('ui.statements.csv')} · ${label}`;
        if (!this.covered(from)) return this.notLoaded(label, from);
        const rows = exportLines(this.src(), AppState.items || [], { from, to });
        const bills = new Set(rows.map(r => `${r.type}|${r.billNo}|${r.date}`)).size;
        const html = `<p>${esc(t('ui.statements.csv_ready', { lines: tn('ui.statements.n_lines', rows.length), bills: tn('ui.statements.n_bills', bills) }))}</p>`;
        const cl = this.csvLang();
        const perms = this.perms();
        const csvHeader = ['date', 'time', 'type', 'bill_no', 'party', 'item', 'kg', 'rate', 'line_amount', 'labour', 'amount_after_labour', 'bill_total', 'cash', 'online', 'due']
            .map(k => t(`ui.statements.csv_${k}`, null, cl));
        // A kind whose rates the role doesn't see keeps kg and the bill's money, not the rate per kg (D-079).
        const csvRows = rows.map(r => {
            const hide = !seesKind(perms, r.type);
            return [csvDay(r.date), csvTime(r.date), this.kindLabel(r.type, cl), r.billNo, r.party, r.item, r.qty, hide ? '' : r.rate, hide ? '' : r.lineAmount, r.labour, hide ? '' : r.amount, r.billTotal, r.cash, r.online, r.due];
        });
        // Printed: totals per bill type first (bills = rows with a bill total), then every CSV row in the CSV's columns (landscape).
        const money = new Set([7, 8, 9, 10, 11, 12, 13, 14]);
        const sumCols = [11, 12, 13, 14];
        const totals = groupTotals(csvRows, r => r[2], sumCols, r => r[11] !== '');
        const printHtml = `<h3 class="st-title">${esc(title)}</h3>`
            + (csvRows.length ? printTable([csvHeader[2], t('ui.statements.csv_bills', null, cl), ...sumCols.map(i => csvHeader[i])], totals, new Set([1, 2, 3, 4, 5])) + '<p></p>' : '')
            + printTable(csvHeader, csvRows, new Set([6, ...money]));
        return { title, html, printHtml, landscape: true, share: `${title}\n${t('ui.statements.csv_ready', { lines: tn('ui.statements.n_lines', rows.length), bills: tn('ui.statements.n_bills', bills) })}`, csvHeader, csvRows };
    },

    renderAccountant() {
        const lang = getLang();
        const from = (parseLocalDate(this.csvFrom) || new Date()).getTime();
        const toD = parseLocalDate(this.csvTo) || new Date();
        const to = endOfLocalDayExclusive(toD).getTime();
        const label = `${formatDay(from, { lang })} – ${formatDay(toD, { lang })}`;
        const title = `${t('ui.statements.accountant')} · ${label}`;
        if (!this.covered(from)) return this.notLoaded(label, from);
        const sessions = this.sessions({ from, to });
        const rows = accountantLines(this.src(), { from, to }, { sessions: sessions.list, personal: this.perms().personalExpenses });
        const count = (entry) => rows.filter(r => entry.includes(r.entry)).length;
        // Only the kinds there are: "3 bills, 1 withdrawal ready."
        const parts = [
            ['ui.statements.n_bills', count(['bill'])], ['ui.statements.n_payments', count(['payment_received', 'payment_made'])],
            ['ui.statements.n_expenses', count(['expense', 'personal_expense'])], ['ui.statements.n_withdrawals', count(['withdrawal'])],
            ['ui.statements.n_write_offs', count(['write_off', 'write_off_payable'])]
        ].filter(([, n]) => n > 0).map(([k, n]) => tn(k, n));
        const ready = parts.length ? t('ui.statements.accountant_ready', { list: parts.join(', ') }) : t('ui.statements.nothing');
        const html = this.duesCaveat(sessions)
            + `<div class="st-ready"><span>${esc(ready)}</span>${infoTipHtml(t('ui.statements.accountant_hint'))}</div>`;
        const blank = (v) => (v === null || v === undefined ? '' : v);
        const noteOf = (r) => (r.entry === 'withdrawal' ? withdrawalNoteText(r.note, 'en') : r.note);
        const csvRows = rows.map(r => [csvDay(r.t), csvTime(r.t), r.entry, r.billType, r.billNo, r.party, blank(r.total), r.cash, r.online, blank(r.due), blank(r.difference), blank(r.payment), r.category, noteOf(r)]);
        const csvHeader = [...ACCOUNTANT_COLUMNS];
        // Printed: per-entry totals first, then every CSV row in the CSV's columns and order (landscape).
        const col = (k) => csvHeader.indexOf(k);
        const sumCols = ['bill_total', 'cash', 'online', 'due', 'difference', 'payment_amount'];
        // One row per entry, and per bill type for bills: sales and purchases are never added together
        const totalRows = groupTotals(csvRows, r => [r[col('entry')], r[col('bill_type')]].filter(Boolean).join(' · '), sumCols.map(col));
        const printHtml = `<h3 class="st-title">${esc(title)}</h3>${this.duesCaveat(sessions)}`
            + (csvRows.length
                ? printTable(['entry', 'count', ...sumCols], totalRows, new Set([1, 2, 3, 4, 5, 6, 7])) + '<p></p>'
                    + printTable(csvHeader, csvRows, new Set(sumCols.map(col)))
                : `<p>${esc(t('ui.statements.nothing'))}</p>`);
        return { title, html, printHtml, landscape: true, share: `${title}\n${ready}`, csvHeader, csvRows, csvLang: 'en' };
    },

    // ---- share (owner only, confirmed, stamped and audited: services/exporter.js, #103)

    exportJob(format, produce, kind = this.kind, cur = this.current) {
        return Exporter.run({
            kind, format, period: { ...cur.period, label: format === 'csv' ? '' : cur.title }, rows: cur.csvRows.length,
            names: NAMED_KINDS.includes(kind), produce
        });
    },

    shareWhatsApp() {
        if (this.kind === 'party' && this.current?.statement) return this.shareParty();
        return this.shareText(this.kind, this.current);
    },

    /** A document as WhatsApp text. */
    shareText(kind, cur) {
        if (!cur || !cur.share) return Promise.resolve(false);
        return this.exportJob('whatsapp', (stamp) => {
            openExternal(`https://wa.me/?text=${encodeURIComponent(`${stamp.shop}\n${cur.share}\n${stampLine(stamp)}`)}`);
        }, kind, cur);
    },

    /**
     * The customer's copy needs every bill for an exact opening balance (ST3-OPEN): loads them first
     * (once a session; the export's confirm comes after, so the share or print still follows a tap).
     * @returns {Promise<boolean>} false when they could not be loaded
     */
    async completeParty() {
        if (isFullHistoryLoaded()) return true;
        await this.loadOlder(null);
        return isFullHistoryLoaded();
    },

    /** Party ledger on WhatsApp (ST3-SHARE): the whole statement as a PDF, to the party's own number when saved. */
    async shareParty() {
        if (!Exporter.allowed()) return this.exportJob('whatsapp', () => false);
        if (!(await this.completeParty()) || !this.current?.statement) return false;
        const cur = this.current;
        return this.exportJob('whatsapp', (stamp) => {
            let blob;
            try {
                blob = statementPdf(cur.statement);
            } catch (e) {
                console.warn('Statements: PDF not made:', e?.message || e);
                UIManager.showToast(t('msg.statements.pdf_failed'), 'warning');
                openExternal(whatsAppReminderUrl(cur.caption ? `${cur.caption}\n${cur.share}` : cur.share, cur.phone));
                return true;
            }
            return shareStatementPdf({ blob, filename: exportFilename(stamp, 'party', 'pdf'), phone: cur.phone, caption: cur.caption });
        });
    },

    async downloadCsv() {
        if (!this.current || !this.current.csvHeader.length) return false;
        if (this.kind === 'party' && Exporter.allowed() && !(await this.completeParty())) return false;
        return this.saveCsv(this.kind, this.current);
    },

    /** A document's rows as a CSV file. */
    saveCsv(kind, cur) {
        if (!cur?.csvHeader.length) return Promise.resolve(false);
        const lang = cur.csvLang || this.csvLang();
        return this.exportJob('csv', (stamp) => {
            const csv = stampedCsv(cur.csvHeader, cur.csvRows, stamp, lang);
            return Exporter.saveBlob(new Blob([csv], { type: 'text/csv;charset=utf-8;' }), exportFilename(stamp, kind, 'csv'), { shareFirst: false });
        }, kind, cur);
    },

    /** Print / PDF: the rows, never a summary line. The party ledger prints the customer's copy: shop name on top, no stamp or internal checks (ST-3). */
    async print() {
        if (!this.current) return false;
        if (this.kind === 'party' && this.current.printHtml && Exporter.allowed() && !(await this.completeParty())) return false;
        return this.printDoc(this.kind, this.current);
    },

    printDoc(kind, cur) {
        if (!cur) return Promise.resolve(false);
        const customerCopy = kind === 'party' && !!cur.printHtml;
        return this.exportJob('print', (stamp) => {
            const { head, foot } = printStamp(stamp, cur.title);
            // The header line names the shop, the statement and its period once, so the page's own title is left out
            const html = customerCopy ? cur.printHtml : (cur.printHtml || cur.html).replace(/<h3 class="st-title">[\s\S]*?<\/h3>/, '');
            return Exporter.printPage({
                title: cur.title, html, stampText: customerCopy ? '' : head, footText: customerCopy ? '' : `${t('ui.export.stamp_at')}: ${foot}`, landscape: !!cur.landscape, lang: getLang()
            });
        }, kind, cur);
    },

    /**
     * History › Print / Share (D-044): the day book of the days shown, as WhatsApp text, Print / PDF or CSV.
     * @param {'whatsapp'|'print'|'csv'} format
     * @param {string} first ISO day
     * @param {string} [last] ISO day (inclusive)
     */
    exportDayBook(format, first, last = first) {
        const d = parseLocalDate(first);
        if (!d) return Promise.resolve(false);
        if (!this.covered(d.getTime())) {
            UIManager.showToast(t('ui.money.older_not_loaded', { period: formatDay(d, { lang: getLang() }) }));
            return Promise.resolve(false);
        }
        const cur = this.dayBookDoc(first, last);
        if (format === 'csv') return this.saveCsv('day', cur);
        if (format === 'whatsapp') return this.shareText('day', cur);
        return this.printDoc('day', cur);
    },

    /**
     * Items & rates › an item's sheet › Stock history (D-044): stock in and out with the running stock and
     * average cost (the item ledger, ST4). It needs every bill from the start, so it loads them first.
     * @param {string} itemId
     */
    async itemHistory(itemId) {
        const el = document.getElementById('itemModalStockHistory');
        if (!el || !itemId) return;
        // The sheet may show another item (or close) while the bills load: only its own item is drawn
        el.dataset.item = itemId;
        if (!isFullHistoryLoaded()) {
            el.innerHTML = `<p class="rates-dlg-note">${esc(t('ui.rate_history.loading'))}</p>`;
            let ok = false;
            try { ok = await ensureHistoryFrom(null); } catch (e) { console.warn('Stock history: bills not loaded:', e?.message || e); }
            if (el.dataset.item !== itemId) return;
            if (!ok || !isFullHistoryLoaded()) {
                el.innerHTML = `<p class="rates-dlg-note tone-neg">${esc(t('msg.money.could_not_load'))}</p>`;
                return;
            }
        }
        this.itemKey = itemId;
        const doc = this.renderItem();
        const print = Exporter.allowed()
            ? `<button type="button" class="btn btn-ghost btn-sm st-item-print" data-onclick="statements.printItem('${Helpers.escapeJsAttr(itemId)}')">${icon('printer', 'i-sm')}${esc(t('ui.statements.print'))}</button>`
            : '';
        el.innerHTML = doc.html.replace(/<h3 class="st-title">[\s\S]*?<\/h3>/, '') + print;
    },

    /**
     * Opens a ledger row's bill (party ledger, stock history): History's bill sheet, found by its number.
     * @param {string} billNo
     * @param {string} side 'customer' | 'supplier' (party ledger) or the row kind 'purchase' | 'retail' | 'wholesale'
     */
    openBill(billNo, side) {
        const pools = side === 'supplier' || side === 'purchase' ? [['purchase', AppState.purchaseHistory]]
            : side === 'retail' ? [['retail', AppState.retailSalesHistory]]
                : side === 'wholesale' ? [['wholesale', AppState.salesHistory]]
                    : [['retail', AppState.retailSalesHistory], ['wholesale', AppState.salesHistory]];
        for (const [type, list] of pools) {
            const bill = (list || []).find(b => String(b?.billNumber || b?.billNo || '') === String(billNo));
            if (bill?.id && window.app?.history?.viewBill) return window.app.history.viewBill(`id:${bill.id}`, type);
        }
        UIManager.showToast(t('msg.common.bill_not_found'));
        return false;
    },

    /** Prints an item's stock history (the sheet's Print). */
    printItem(itemId) {
        this.itemKey = itemId;
        const loadedFrom = isFullHistoryLoaded() ? null : toLocalISODate(new Date(historyLoadedFrom()));
        return this.printDoc('item', { ...this.renderItem(), period: { from: loadedFrom, to: todayLocalISO() } });
    }

};
