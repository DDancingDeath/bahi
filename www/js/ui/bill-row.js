/**
 * @fileoverview One bill row for the bill history lists (History and
 * Wholesale › History), the matching Table View, and the "dues carried from
 * the old app" toggle. Both pages use these so their rows line up the same way:
 * desktop = one grid row with fixed columns (bill no | party | amount |
 * date & by | items | payment chips), phone = a two-line card (see
 * history.css / desktop.css, `[data-bill-row]`).
 * @module ui/bill-row
 */

import { Helpers } from '../utils/helpers.js';
import { t, tn, getLang } from '../i18n/index.js';
import { AppState } from '../utils/state.js';
import { lineItemIdentity } from '../utils/item-catalog.js';
import { billTotal, formatAmount, formatRupees, hasBillAmount, isActiveBill, isAddedDue, isOpeningBalance, isOpeningRecord, openingAmount, outstandingDue, readPayment, UNKNOWN_AMOUNT, formatKg, formatRate } from '../utils/money.js';
import { billDateOf } from '../utils/history-filters.js';
import { ageInDays, dueTone } from '../utils/aging.js';
import { printStatusOf } from '../utils/print-status.js';
import { SyncStatus } from './sync-status.js';
import { billingSeesRates } from './rate-access.js';

const L = (key, params) => Helpers.escapeHtml(t(key, params));

/** Class names of the row slots, in desktop column order. */
export const BILL_ROW_SLOTS = Object.freeze(['no', 'party', 'amount', 'date', 'items', 'chips']);

const MODE_DOT = Object.freeze({ retail: ' sale', sale: ' sale', wholesale: ' wholesale' });

/**
 * Bill number shown in lists ("S20261022-005"; short id when there is none).
 * @param {Object} bill
 * @returns {string}
 */
export function billNumberOf(bill) {
    return String(bill?.billNumber || (typeof bill?.id === 'string' ? bill.id.substring(0, 8) : (bill?.id ?? '')));
}

/**
 * Amount shown for the bill: the carried due for an old-app opening record,
 * else the bill total.
 * @param {Object} bill
 * @returns {number}
 */
export function billListAmount(bill) {
    if (isOpeningBalance(bill)) return openingAmount(bill);
    return billTotal(bill);
}

/**
 * The row's amount as shown: "₹1,234", or "—" for a bill that stores no amount (#80).
 * @param {Object} bill
 * @returns {string}
 */
export function billListAmountText(bill) {
    if (!isOpeningRecord(bill) && !hasBillAmount(bill)) return UNKNOWN_AMOUNT;
    return formatRupees(billListAmount(bill));
}

/**
 * The row's date as shown, and whether it could be read. A bill whose date can't be
 * read keeps its stored text and gets a "Date?" badge (#80).
 * @param {Object} bill
 * @returns {{text: string, bad: boolean}}
 */
export function billRowDate(bill) {
    const d = billDateOf(bill);
    if (d) return { text: Helpers.formatDateTime(d), bad: false };
    const raw = bill?.date;
    return { text: raw === undefined || raw === null ? '' : String(raw), bad: true };
}

/** "Date?" badge for a date that can't be read (title says why). */
/** "By {name}" with the name escaped (and in <strong> unless strong is false). */
export function byNameHtml(name, strong = true) {
    const who = Helpers.escapeHtml(name);
    return L('ui.outstanding.by_name').replace('{name}', () => (strong ? `<strong>${who}</strong>` : who));
}

export function badDateBadgeHtml() {
    return ` <span class="bad-date-badge" title="${L('ui.history.bad_date_title')}">${L('ui.history.bad_date')}</span>`;
}

/**
 * Online / cash / due chips (empty string when nothing was paid or is due).
 * @param {Object} bill
 * @returns {string} HTML
 */
export function paymentChipsHtml(bill) {
    // BILL-PAY and BILL-DUE, as the reprint and Outstanding read them
    const pay = readPayment(bill);
    const p = { online: pay.online, cash: pay.cash, due: outstandingDue(bill) };
    const chips = [];
    if (p.online > 0) chips.push(`<span class="tag payment-badge payment-online">${L('ui.history.badge_online', { amount: formatAmount(p.online) })}</span>`);
    if (p.cash > 0) chips.push(`<span class="tag payment-badge payment-cash">${L('ui.history.badge_cash', { amount: formatAmount(p.cash) })}</span>`);
    const date = billDateOf(bill);
    // A due always stands out from Cash / Online (U-73); older dues go orange, then red
    const tone = dueTone(date ? ageInDays(date) : null, p.due) || 'warn';
    if (p.due > 0) chips.push(`<span class="tag payment-badge payment-due${tone ? ` ${Helpers.escapeHtml(tone)}` : ''}">${L('ui.history.badge_due', { amount: formatAmount(p.due) })}</span>`);
    return chips.join('');
}

/**
 * A bill line's item name in the app language: the catalogue item by itemId (else its English or Hindi name),
 * so an English-stored line shows the Hindi name in Hindi; a line matching no item keeps its own name.
 * @param {Object} line
 * @returns {string} plain text (caller escapes)
 */
export function lineItemName(line) {
    return lineItemIdentity({ itemId: line?.itemId || line?.id, name: line?.name || line?.item }, AppState.items, getLang() === 'hi').label;
}

/**
 * "Wheat, Rice • 3 packets", or the opening-record summary.
 * @param {Object} bill
 * @returns {string} plain text (caller escapes)
 */
export function billItemsText(bill) {
    // A due added on Dues (D-107): what it is and its note
    if (isAddedDue(bill)) return [t(bill.isPurchase ? 'ui.dues_add.chip_we_owe' : 'ui.dues_add.chip_they_owe'), String(bill.addedDue?.note || '').trim()].filter(Boolean).join(' · ');
    if (isOpeningRecord(bill)) return t('ui.history.opening_summary');
    const names = (Array.isArray(bill?.items) ? bill.items : []).map(lineItemName).filter(Boolean).join(', ');
    const packets = bill?.totalPackets;
    const packetText = packets !== undefined && packets !== null && packets !== '' ? tn('ui.history.n_packets', packets) : '';
    return [names, packetText].filter(Boolean).join(' • ');
}

/**
 * One bill row element (`div[data-history-item][data-bill-row]`).
 * @param {Object} bill
 * @param {Object} opts
 * @param {string} opts.onclick - safe data-onclick call for the bill number (built with Helpers.escapeJsAttr)
 * @param {string} [opts.kind] - 'purchase' | 'retail' | 'wholesale' (colour only)
 * @param {boolean} [opts.rowTap] - the whole row opens the bill (History), not only its number
 * @param {boolean} [opts.typeTag] - a Retail / Wholesale tag (History › Sale lists both)
 * @returns {HTMLElement}
 */
export function buildBillRow(bill, { onclick, kind, rowTap = false, typeTag = false } = {}) {
    const div = document.createElement('div');
    const opening = isOpeningRecord(bill);
    const voided = !isActiveBill(bill);
    const type = kind || bill?.type || 'purchase';
    div.className = `row${opening ? ' is-opening' : ''}${voided ? ' is-voided' : ''}`;
    div.dataset.historyItem = '';
    div.dataset.billRow = '';
    div.setAttribute('data-type', type);
    if (rowTap && onclick) {
        // `onclick` is escaped for markup (escapeJsAttr): parse it as markup, as the link's was
        const probe = document.createElement('div');
        probe.innerHTML = `<i data-onclick="${onclick}"></i>`;
        div.setAttribute('role', 'button');
        div.setAttribute('tabindex', '0');
        div.setAttribute('data-onclick', probe.firstElementChild?.getAttribute('data-onclick') || '');
    }
    const link = rowTap ? '' : ` role="button" tabindex="0" data-onclick="${onclick || ''}"`;
    const tag = typeTag ? typeTagHtml(type) : '';
    const number = billNumberOf(bill);
    const party = bill?.customerName ? String(bill.customerName) : '';
    const by = bill?.createdByName || bill?.userName;
    const date = billRowDate(bill);
    const items = billItemsText(bill);
    div.innerHTML = `
        <span class="bill-row__no" title="#${Helpers.escapeHtml(number)}"><span class="mode-dot${Helpers.escapeHtml(MODE_DOT[type] || '')}" aria-hidden="true"></span><span class="bill-row__link"${link}>#${Helpers.escapeHtml(number)}</span></span>
        <span class="bill-row__party" title="${Helpers.escapeHtml(party)}">${party ? `<strong>${Helpers.escapeHtml(party)}</strong>` : '—'}</span>
        <span class="bill-row__amount">${Helpers.escapeHtml(billListAmountText(bill))}</span>
        <span class="bill-row__meta">
            <span class="bill-row__date">${Helpers.escapeHtml(date.text)}${date.bad ? badDateBadgeHtml() : ''}${by ? `<span class="bill-row__by"> • ${byNameHtml(by)}</span>` : ''}</span>
            <span class="bill-row__items" title="${Helpers.escapeHtml(items)}">${Helpers.escapeHtml(items)}</span>
            <span class="bill-row__chips history-payment">${tag}${opening ? `<span class="old-app-chip">${L('ui.history.old_app_chip')}</span>` : ''}${opening ? '' : SyncStatus.chipHtml(bill?.id)}${voidedChipHtml(bill)}${printStatusChipHtml(bill)}${paymentChipsHtml(bill)}</span>
        </span>
    `;
    return div;
}

/** Retail / Wholesale: a plain tag with the kind's dot (D-077: one muted colour per kind, never a coloured fill). */
const TYPE_TAGS = Object.freeze({
    retail: { key: 'ui.history.tag_retail', dot: 'sale' },
    wholesale: { key: 'ui.history.tag_wholesale', dot: 'wholesale' }
});

/** Retail / Wholesale tag ('' for other types). */
function typeTagHtml(type) {
    const tag = TYPE_TAGS[type];
    return tag ? `<span class="tag bill-type-tag"><span class="mode-dot ${Helpers.escapeHtml(tag.dot)}" aria-hidden="true"></span>${L(tag.key)}</span>` : '';
}

const PRINT_CHIP_KEYS = Object.freeze({
    printed: 'ui.print_status.chip_printed',
    failed: 'ui.print_status.chip_failed',
    uncertain: 'ui.print_status.chip_uncertain',
    hand: 'ui.print_status.chip_hand'
});

/**
 * Print status chip from this phone (#132); '' when this phone never printed the bill.
 * @param {Object} bill
 * @returns {string} HTML
 */
export function printStatusChipHtml(bill) {
    if (isOpeningRecord(bill)) return '';
    const st = printStatusOf(bill);
    return st ? `<span class="print-chip print-chip--${st.s}">${L(PRINT_CHIP_KEYS[st.s])}</span>` : '';
}

/**
 * The bill details' print line (#132), plain text (caller escapes).
 * @param {Object} bill
 * @param {(e: {kind?: string, message?: string}) => string} [errorText] translates a stored failure
 * @returns {string}
 */
export function printStatusText(bill, errorText = (e) => e.message || '') {
    const st = printStatusOf(bill);
    if (!st) return t('ui.print_status.none');
    const time = Helpers.formatDateTime(st.at);
    const message = st.s === 'failed' && (st.k || st.err) ? errorText({ kind: st.k, message: st.err }) : '';
    if (st.s === 'failed') return message ? t('ui.print_status.failed', { time, message }) : t('ui.print_status.failed_plain', { time });
    return t(`ui.print_status.${st.s}`, { time });
}

/**
 * "Voided" chip with the reason (#75); '' for a bill that counts.
 * @param {Object} bill
 * @returns {string} HTML
 */
export function voidedChipHtml(bill) {
    if (isActiveBill(bill)) return '';
    const reason = String(bill.voidReason || '');
    return `<span class="voided-chip" title="${Helpers.escapeHtml(reason)}">${L('ui.void.chip')}</span>${reason ? `<span class="voided-reason">${Helpers.escapeHtml(reason)}</span>` : ''}`;
}

/**
 * Heading + container for a group of rows shown only when its toggle is on:
 * old-app dues ('opening') or voided bills ('voided').
 * @param {Array<Object>} bills
 * @param {(bill: Object) => HTMLElement} build
 * @param {'opening'|'voided'} [kind]
 * @returns {HTMLElement}
 */
export function buildOpeningGroup(bills, build, kind = 'opening') {
    const group = document.createElement('section');
    group.className = `bill-group bill-group--${kind}`;
    const heading = document.createElement('div');
    heading.className = 'bill-group__title';
    heading.textContent = t(kind === 'voided' ? 'ui.void.group' : 'ui.history.old_dues_group');
    group.appendChild(heading);
    bills.forEach(bill => group.appendChild(build(bill)));
    return group;
}

/**
 * The "Show dues carried from old app (N)" chip, placed as the first child of
 * `list` (call after the list content is rendered). None when count is 0.
 * @param {HTMLElement} list
 * @param {Object} opts
 * @param {string} opts.id - element id for this screen
 * @param {number} opts.count
 * @param {boolean} opts.on
 * @param {Function} opts.onToggle
 * @returns {?HTMLElement}
 */
export function addOpeningToggle(list, opts) {
    return addToggleChip(list, { ...opts, kind: 'opening', showKey: 'ui.history.show_old_dues', hideKey: 'ui.history.hide_old_dues' });
}

function addToggleChip(list, { id, count, on, onToggle, kind, showKey, hideKey }) {
    if (!list || !id) return null;
    document.getElementById(id)?.remove();
    if (!count) return null;
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.id = id;
    chip.className = 'chip';
    chip.dataset.groupToggle = kind;
    chip.setAttribute('aria-pressed', on ? 'true' : 'false');
    chip.textContent = t(on ? hideKey : showKey, { count });
    chip.addEventListener('click', () => onToggle?.());
    list.prepend(chip);
    return chip;
}

/**
 * Items cell of the Table View: one line per item with weight and rate
 * ("Wheat · 60.0 kg × ₹25"), or the opening-record summary.
 * @param {Object} bill
 * @returns {string} HTML
 */
function tableItemsHtml(bill) {
    const items = Array.isArray(bill?.items) ? bill.items : [];
    if (isOpeningRecord(bill) || items.length === 0) return Helpers.escapeHtml(billItemsText(bill));
    // Rates they can see (D-079): kg only for a kind whose rates the role doesn't see
    const showRate = billingSeesRates(bill?.type || (bill?.isPurchase ? 'purchase' : ''));
    return items.map(item => {
        const rate = item?.rate === undefined || item?.rate === null || item?.rate === '' ? '—' : formatRate(item.rate);
        return `<div class="bill-table__item">${Helpers.escapeHtml(lineItemName(item))} · ${formatKg(item?.qty || item?.quantity)} kg${showRate ? ` × ${rate}` : ''}</div>`;
    }).join('');
}

/**
 * Table View rows, same column order as the row (bill no, party, amount, date,
 * items, payment), one row per bill.
 * @param {Array<Object>} bills
 * @param {Object} opts
 * @param {(bill: Object) => string} opts.onclickFor - safe data-onclick call per bill
 * @param {Array<Object>} [opts.openings] - opening records shown as a separate group on top
 * @param {boolean} [opts.typeTags] - a Type column (Retail / Wholesale), for Sale with Type All
 * @param {(bill: Object) => {key: string, label: string, meta: string}} [opts.groupOf] - a header row
 *   (label, then meta) before each bill whose group differs from the one above
 * @returns {string} HTML
 */
export function billTableHtml(bills, { onclickFor, openings = [], voided = [], typeTags = false, groupOf = null } = {}) {
    const cols = typeTags ? 7 : 6;
    const row = (bill) => {
        const opening = isOpeningRecord(bill);
        const isVoided = !isActiveBill(bill);
        const number = billNumberOf(bill);
        const by = bill?.createdByName || bill?.userName;
        const date = billRowDate(bill);
        return `
            <tr class="bill-table__row${opening ? ' is-opening' : ''}${isVoided ? ' is-voided' : ''}" data-type="${Helpers.escapeHtml(bill?.type || '')}" data-onclick="${onclickFor(bill)}">
                <td class="bill-table__no" title="#${Helpers.escapeHtml(number)}">#${Helpers.escapeHtml(number)}</td>
                <td class="bill-table__party">${Helpers.escapeHtml(bill?.customerName || '—')}</td>
                <td class="bill-table__amount">${Helpers.escapeHtml(billListAmountText(bill))}</td>${typeTags ? `
                <td class="bill-table__type">${typeTagHtml(bill?.type)}</td>` : ''}
                <td class="bill-table__date">${Helpers.escapeHtml(date.text)}${date.bad ? badDateBadgeHtml() : ''}${by ? `<div class="bill-table__by">${byNameHtml(by, false)}</div>` : ''}</td>
                <td class="bill-table__items">${tableItemsHtml(bill)}</td>
                <td class="bill-table__chips">${opening ? `<span class="old-app-chip">${L('ui.history.old_app_chip')}</span>` : ''}${opening ? '' : SyncStatus.chipHtml(bill?.id)}${voidedChipHtml(bill)}${printStatusChipHtml(bill)}${paymentChipsHtml(bill)}</td>
            </tr>`;
    };
    const group = (list, key) => (list.length ? `
            <tr class="bill-table__group"><th colspan="${cols}" scope="rowgroup">${L(key)}</th></tr>
            ${list.map(row).join('')}` : '');
    let lastKey = null;
    const dated = (bill) => {
        const g = groupOf?.(bill);
        if (!g || g.key === lastKey) return row(bill);
        lastKey = g.key;
        return `
            <tr class="bill-table__group bill-table__group--date"><th colspan="${cols}" scope="rowgroup"><span class="bill-table__group-label">${Helpers.escapeHtml(g.label)}</span><span class="bill-table__group-meta">${Helpers.escapeHtml(g.meta)}</span></th></tr>${row(bill)}`;
    };
    const openingRows = group(openings, 'ui.history.old_dues_group');
    const voidedRows = group(voided, 'ui.void.group');
    return `
        <div class="bill-table-scroll panel" tabindex="0" role="region" aria-label="${L('ui.history.table_view')}">
            <table class="table" data-bill-table>
                <thead>
                    <tr>
                        <th class="bill-table__no">${L('ui.history.col_bill_no')}</th>
                        <th class="bill-table__party">${L('ui.history.customer')}</th>
                        <th class="bill-table__amount">${L('ui.history.total_rs')}</th>${typeTags ? `
                        <th class="bill-table__type">${L('ui.history.kind')}</th>` : ''}
                        <th class="bill-table__date">${L('ui.history.date')}</th>
                        <th class="bill-table__items">${L('ui.history.items')}</th>
                        <th class="bill-table__chips">${L('ui.history.col_payment')}</th>
                    </tr>
                </thead>
                <tbody>${openingRows}${voidedRows}${bills.map(dated).join('')}</tbody>
            </table>
        </div>`;
}
