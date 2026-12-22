/**
 * @fileoverview Dues history lines (DUE-HIST, D-125): the rows of Dues › a person › History and Dues › Activity, and
 * Activity's head (period and filter chips, the total). Markup only: the lines come from utils/dues-history.js and
 * OutstandingManager (modules/outstanding.js) draws them into the page.
 * @module ui/dues-history-view
 */

import { Helpers } from '../utils/helpers.js';
import { t, tn, getLang } from '../i18n/index.js';
import { pickLang } from '../i18n/localize.js';
import { formatDate, startOfLocalDay } from '../utils/dates.js';
import { duesEventText, movedMoney, DUES_HISTORY_RANGES } from '../utils/dues-history.js';
import { icon } from './icons.js';
import { moneyHtml } from './components.js';

const esc = (v) => Helpers.escapeHtml(v);
const attr = (v) => Helpers.escapeJsAttr(v);

/** Tone of a line's leading arrow: money in green, out indigo, a loss red, a change amber. */
const TONE = {
    received: 'tone-pos', paid: 'tone-out', written_off: 'tone-neg', added: 'tone-warn', opening: 'tone-warn', new_due: 'tone-warn', hidden_new: 'tone-warn',
    adjusted: '', bill_edited: 'tone-warn', edited: 'tone-warn', bill_deleted: 'tone-neg', deleted: 'tone-neg', merged: '', cleared: 'tone-pos'
};

/** When it happened: the time when today ("Today" for a bill dated by its day only), else the day ("22 Dec"; the year when not this year). */
export function whenText(at, now = new Date(), dayOnly = false) {
    if (!Number.isFinite(at)) return t('ui.dues_hist.date_unknown');
    if (startOfLocalDay(new Date(at)).getTime() === startOfLocalDay(now).getTime()) {
        return dayOnly ? t('ui.dues_hist.range_today') : t('ui.dues_hist.today_at', { time: formatDate(at, 'time') });
    }
    const d = new Date(at);
    return formatDate(at, d.getFullYear() === now.getFullYear() ? 'short' : 'full');
}

/** The tone key of a line (money moved by a payment or a clear: in on Sales, out on Purchases). */
function toneOf(e) {
    if (e.action === 'paid' || e.action === 'hidden_received' || (e.action === 'cleared' && movedMoney(e) > 0)) return TONE[e.list === 'purchase' ? 'paid' : 'received'];
    return TONE[e.action] || '';
}

/** The line's leading icon: ↙ money in, ↗ money out, else the history clock. */
function leadIcon(e) {
    if (e.action !== 'paid' && e.action !== 'cleared' && e.action !== 'hidden_received') return icon('history', 'i-sm');
    return e.list === 'purchase' ? icon('arrOut', 'i-sm') : icon('arrIn', 'i-sm');
}

/**
 * The meta line: when · bill · by whom · what else (reason, how an added due's money moved, the bill an advance was used on).
 * @param {import('../utils/dues-history.js').DuesEvent} e
 * @param {Date} now
 * @returns {string} text (escaped by the caller)
 */
function metaText(e, now) {
    const parts = [whenText(e.at, now, !!e.dayOnly)];
    if (e.billNo) parts.push(`#${e.billNo}`);
    if (e.withBillNo) parts.push(t('ui.dues_hist.advance_on', { no: e.withBillNo }));
    if (e.by) parts.push(t('ui.outstanding.by_name', { name: e.by }));
    if (e.action === 'added' && e.mode) parts.push(t(`ui.dues_add.mode_${e.mode === 'cash' || e.mode === 'online' ? e.mode : 'none'}`));
    if (e.note) parts.push(e.note);
    if (e.reason) parts.push(t('ui.dues_hist.reason', { reason: e.reason }));
    return parts.filter(Boolean).join(' · ');
}

/**
 * One line per event: the notification's sentence, the meta line; a tap opens the bill (when it is loaded and not
 * deleted). In Activity a second button opens the person on Dues.
 * @param {Array<import('../utils/dues-history.js').DuesEvent>} events newest first
 * @param {{activity?: boolean, now?: Date}} [opts]
 * @returns {string}
 */
export function duesHistoryRowsHtml(events, { activity = false, now = new Date() } = {}) {
    const lang = getLang();
    return (events || []).map(e => {
        const text = pickLang(duesEventText(e), lang);
        const tone = toneOf(e);
        const lead = `<span class="dues-hist-dot ${esc(tone)}" aria-hidden="true">${leadIcon(e)}</span>`;
        const main = `<span class="row-main"><span class="row-title dues-hist-text">${esc(text)}</span><span class="row-meta">${esc(metaText(e, now))}</span></span>`;
        const opens = e.open && e.billId;
        const body = opens
            ? `<button type="button" class="dues-hist-open" data-onclick="outstanding.showDetails('${attr(e.billId)}', '${attr(e.billType)}')">${lead}${main}${icon('chevR', 'i-sm')}</button>`
            : `<div class="dues-hist-open">${lead}${main}</div>`;
        const person = activity && e.party
            ? `<button type="button" class="btn btn-sm btn-ghost btn-icon dues-hist-person" data-onclick="outstanding.openPersonFromActivity('${attr(e.list)}', '${attr(e.party)}')" aria-label="${esc(t('ui.dues_hist.open_person', { name: e.party }))}" title="${esc(t('ui.dues_hist.open_person', { name: e.party }))}">${icon('user', 'i-sm')}</button>`
            : '';
        return `<div class="row dues-hist-line" data-history-item data-dues-action="${esc(e.action)}">${body}${person}</div>`;
    }).join('');
}

/**
 * Activity's head: the title with Close, the period chips, the filter chips (Received on Sales, Paid on Purchases)
 * and, for a filter whose lines add up, "N lines · ₹X".
 * @param {{range: string, filter: string, list: string, count: number, total: ?number}} s
 * @returns {string}
 */
export function activityHeadHtml({ range, filter, list, count, total }) {
    const chip = (group, key, label, on) => `<button type="button" class="chip" data-dues-${esc(group)}="${esc(key)}" aria-pressed="${esc(String(on))}" data-onclick="outstanding.setActivity${group === 'range' ? 'Range' : 'Filter'}('${attr(key)}')">${esc(label)}</button>`;
    const filters = ['all', list === 'purchase' ? 'paid' : 'received', 'cleared', 'written_off', 'added', 'edited', 'new'];
    const totalHtml = total === null || total === undefined ? ''
        : `<p class="dues-activity-total" id="duesActivityTotal">${esc(tn('ui.dues_hist.lines', count))} · <strong class="row-amt">${moneyHtml(total)}</strong></p>`;
    return `
        <section class="dues-activity-head" aria-labelledby="duesActivityTitle">
            <div class="dues-activity-top">
                <h3 class="dues-activity-title" id="duesActivityTitle">${icon('history', 'i-sm')}${esc(t(list === 'purchase' ? 'ui.dues_hist.activity_purchases' : 'ui.dues_hist.activity_sales'))}</h3>
                <button type="button" class="btn btn-sm btn-ghost" data-onclick="outstanding.closeActivity()">${esc(t('ui.dues_hist.close'))}</button>
            </div>
            <div class="due-chips dues-activity-ranges" role="group" aria-label="${esc(t('ui.dues_hist.period'))}">${DUES_HISTORY_RANGES.map(r => chip('range', r, t(`ui.dues_hist.range_${r}`), r === range)).join('')}</div>
            <div class="due-chips dues-activity-filters" role="group" aria-label="${esc(t('ui.dues_hist.show'))}">${filters.map(f => chip('filter', f, t(`ui.dues_hist.f_${f}`), f === filter)).join('')}</div>
            ${totalHtml}
        </section>`;
}

/**
 * The person's Bills | History tabs (D-125), under the "Showing only" note.
 * @param {'bills'|'history'} view
 * @param {number} bills open bills on the list
 * @returns {string}
 */
export function partyTabsHtml(view, bills) {
    const tab = (key, label) => `<button type="button" role="tab" id="duePartyTab-${esc(key)}" aria-selected="${esc(String(view === key))}" class="${view === key ? 'active' : ''}" data-due-party-view="${esc(key)}" data-onclick="${esc(`outstanding.setPartyView('${key}')`)}">${esc(label)}</button>`;
    return `<div class="seg due-party-view" role="tablist" aria-label="${esc(t('ui.dues_hist.tabs_label'))}">${tab('bills', tn('ui.dues_hist.tab_bills', bills))}${tab('history', t('ui.dues_hist.tab_history'))}</div>`;
}

/**
 * What ends a list: Load older (the loaded bills don't reach back far enough), Show bill edits (N bills; their edit
 * records are read only on this tap) and "Showing from {date}".
 * @param {{older: boolean, since: string, edits: number, busy?: string}} s
 * @returns {string}
 */
export function historyFootHtml({ older, since, edits, busy = '' }) {
    const out = [];
    if (edits > 0) {
        out.push(`<button type="button" class="btn btn-sm btn-tonal" id="duesHistEdits" data-onclick="outstanding.loadHistoryEdits()"${busy === 'edits' ? ' disabled aria-busy="true"' : ''}>${icon('pencil', 'i-sm')}${esc(busy === 'edits' ? t('ui.dues_hist.loading') : tn('ui.dues_hist.show_edits', edits))}</button>`);
    }
    if (older) {
        out.push(`<button type="button" class="btn btn-sm btn-tonal" id="duesHistOlder" data-onclick="outstanding.loadHistoryOlder()"${busy === 'older' ? ' disabled aria-busy="true"' : ''}>${icon('history', 'i-sm')}${esc(busy === 'older' ? t('ui.dues_hist.loading') : t('ui.dues_hist.load_older'))}</button>`);
    }
    const note = since ? `<p class="row-meta dues-hist-since">${esc(t('ui.dues_hist.since', { date: since }))}</p>` : '';
    return out.length || note ? `<div class="dues-hist-foot">${note}${out.join('')}</div>` : '';
}
