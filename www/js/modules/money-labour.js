/**
 * @fileoverview Money › Labour (LH1–LH3) and its notes (M7, M18, M20, M21): rendering only; the figures come from utils/calc/labour-days.js.
 * Methods of MoneyManager: modules/money.js spreads them in, so `this` is MoneyManager.
 * @module modules/money-labour
 */

import { AppState } from '../utils/state.js';
import { Helpers } from '../utils/helpers.js';
import { UIManager } from '../ui/ui-manager.js';
import { t, tn, getLang } from '../i18n/index.js';
import { formatRupees, normalizeLabourSettings } from '../utils/money.js';
import { labourCalcText, periodLabourGap, labourPaidGap } from '../utils/labour.js';
import { formatDay } from '../utils/dates.js';
import { labourPeriod } from '../utils/calc/labour-days.js';
import { moneyHtml, emptyState } from '../ui/components.js';

import { esc, TM, signedHtml, labourBalanceHtml } from './money-view.js';

export const MoneyLabour = {
    /** Money's labour for the period: Spending and Money › Labour read the same days (labourPeriod), picked as Today picks them. */
    labourFor(r) {
        return labourPeriod({
            purchases: AppState.purchaseHistory || [], retailSales: AppState.retailSalesHistory || [], expenses: AppState.expensesHistory || [],
            settings: AppState.settings || {}, from: r.from, to: r.to
        });
    },

    /**
     * The labour figures' notes behind the Labour tab's ⓘ: T-LAB-1 bills, T-LAB-2's working (M18), T-LAB-3, the
     * labour expenses (M20) and paid − labour in (M21: paid − deducted − collected, the labour cost profit counts: D-038, D-132).
     */
    renderLabourNotes({ deducted, collected, paid, toPay: days, totals }) {
        const { laborRate: rate, labourPackageKg: packageKg } = normalizeLabourSettings(AppState.settings || {});
        const toPay = { ...days, deducted: deducted.amount, collected: collected?.amount || 0, packageKg, rate };
        const labourIn = totals.labourIn;
        this.text('moneyLabourBills', tn('ui.today.labour_deducted_bills', deducted.bills));
        const paidGap = labourPaidGap(paid.amount, labourIn);
        this.text('moneyLabourPaidCount', tn('ui.today.labour_paid_count', paid.count));
        this.text('moneyLabourPaidDiff', t({ same: 'ui.today.labour_paid_same', more: 'ui.today.labour_paid_more', less: 'ui.today.labour_paid_less' }[paidGap.kind], { amount: formatRupees(paidGap.amount) }));
        this.text('moneyLabourCalc', labourCalcText(toPay, 'ui.money.labour_to_pay_calc'));
        const gap = periodLabourGap(toPay.amount, labourIn);
        const key = { same: 'ui.today.labour_same', more: 'ui.today.labour_more', less: 'ui.today.labour_less' }[gap.kind];
        this.text('moneyLabourDiff', t(key, { amount: formatRupees(gap.amount) }));
    },

    /** LH1–LH3: the period's days with labour, each as Today's Labour card shows it, and the running balance. */
    renderLabourHistory(r) {
        const h = this.labourFor(r);
        this.lastLabourDays = h;
        const { totals } = h;
        this.html('lhDeducted', moneyHtml(totals.deducted, TM));
        // D-132: the labour collected on retail sales, owed to the labourers too; the column and figure only when there is some
        const withRetail = totals.collected > 0;
        this.html('lhCollected', moneyHtml(totals.collected, TM));
        const collectedBox = document.getElementById('lhCollectedBox');
        if (collectedBox) collectedBox.hidden = !withRetail;
        this.html('lhEst', moneyHtml(totals.toPay, TM));
        this.html('lhPaid', moneyHtml(totals.paid, TM));
        this.html('lhBalance', labourBalanceHtml(totals.balance));
        this.renderLabourNotes(h);
        const lang = getLang();
        this.html('lhDays', h.days.length
            ? `<table class="table"><thead><tr><th scope="col">${esc(t('ui.money.lh_date'))}</th>`
                + `<th scope="col" class="num">${esc(t('ui.money.lh_deducted'))}</th>`
                + (withRetail ? `<th scope="col" class="num">${esc(t('ui.money.lh_collected'))}</th>` : '')
                + `<th scope="col" class="num">${esc(t('ui.money.lh_est'))}</th>`
                + `<th scope="col" class="num">${esc(t('ui.money.lh_paid'))}</th>`
                + `<th scope="col" class="num"><span aria-hidden="true">±</span><span class="sr-only">${esc(t('ui.money.lh_diff'))}</span></th></tr></thead><tbody>`
                + h.days.map(d => {
                    const day = formatDay(d.key, { lang, year: false });
                    return `<tr role="button" tabindex="0" data-lh-day="${esc(d.key)}" data-onclick="money.openLabourDay('${Helpers.escapeJsAttr(d.key)}')" aria-label="${esc(t('ui.money.lh_open_day', { day }))}">`
                        + `<th scope="row">${esc(day)}</th><td class="num">${moneyHtml(d.deducted.amount, TM)}</td>`
                        + (withRetail ? `<td class="num">${moneyHtml(d.collected.amount, TM)}</td>` : '')
                        + `<td class="num">${moneyHtml(d.toPay.amount, TM)}</td><td class="num">${moneyHtml(d.paid.amount, TM)}</td>`
                        + `<td class="num">${signedHtml(d.balance)}</td></tr>`;
                }).join('') + '</tbody></table>'
            : emptyState({ icon: 'users', title: t('ui.money.lh_none') }));
        return h;
    },

    /** A day of Money › Labour: its purchase bills (bill, customer, packets, labour), its retail sales with labour (D-132) and its labour payments. */
    openLabourDay(key) {
        const d = (this.lastLabourDays?.days || []).find(x => x.key === key);
        if (!d) return Promise.resolve(false);
        const lang = getLang();
        const bills = d.rows.length
            ? `<div class="lh-bills"><table class="table"><thead><tr><th scope="col">${esc(t('ui.money.lh_col_customer'))}</th>`
                + `<th scope="col" class="num">${esc(t('ui.today.labour_col_packets'))}</th><th scope="col" class="num">${esc(t('ui.today.labour_col_deducted'))}</th></tr></thead><tbody>`
                + d.rows.map(({ bill, packets, labour }) => `<tr><td><span class="lh-cust">${esc(bill?.customerName || bill?.seller || t('ui.reports.unknown'))}</span>`
                    + `<span class="row-meta">${esc(bill?.billNumber ? `#${bill.billNumber}` : '—')}</span></td><td class="num">${esc(packets)}</td>`
                    + `<td class="num">${moneyHtml(labour, TM)}</td></tr>`).join('')
                + '</tbody></table></div>'
            : `<p class="lh-note">${esc(t('ui.money.lh_no_bills'))}</p>`;
        const retailRows = d.retailRows || [];
        const retail = retailRows.length
            ? `<h3 class="section-title">${esc(t('ui.today.labour_retail_title'))}</h3><div class="lh-bills"><table class="table"><thead><tr><th scope="col">${esc(t('ui.money.lh_col_customer'))}</th>`
                + `<th scope="col" class="num">${esc(t('ui.today.labour_col_collected'))}</th></tr></thead><tbody>`
                + retailRows.map(({ bill, labour }) => `<tr><td><span class="lh-cust">${esc(bill?.customerName || t('ui.reports.unknown'))}</span>`
                    + `<span class="row-meta">${esc(bill?.billNumber ? `#${bill.billNumber}` : '—')}</span></td><td class="num">${moneyHtml(labour, TM)}</td></tr>`).join('')
                + '</tbody></table></div>'
            : '';
        const pays = d.labourExpenses.length
            ? `<div class="panel">${d.labourExpenses.map(x => `<div class="row"><span class="row-main"><span class="row-title">${esc(x.type || '')}</span>`
                + (x.remarks ? `<span class="row-meta">${esc(x.remarks)}</span>` : '')
                + `</span><span class="row-amt">${moneyHtml(Number(x.amount) || 0, TM)}</span></div>`).join('')}</div>`
            : `<p class="lh-note">${esc(t('ui.money.lh_no_payments'))}</p>`;
        const metric = (key, amount) => `<div class="metric"><span class="metric-label">${esc(t(key))}</span><span class="metric-value">${moneyHtml(amount, TM)}</span></div>`;
        const html = `<div class="panel lh-totals">${metric('ui.money.lh_deducted', d.deducted.amount)}${d.collected.amount > 0 ? metric('ui.money.lh_collected', d.collected.amount) : ''}${metric('ui.money.lh_est', d.toPay.amount)}${metric('ui.money.lh_paid', d.paid.amount)}</div>`
            + `<p class="lh-balance">${labourBalanceHtml(d.balance)}</p>`
            + `<h3 class="section-title">${esc(t('ui.money.lh_bills'))}</h3>${bills}${retail}`
            + `<h3 class="section-title">${esc(t('ui.money.lh_payments'))}</h3>${pays}`;
        return UIManager.showModalWithHtml(html, formatDay(d.key, { lang }));
    }
};
