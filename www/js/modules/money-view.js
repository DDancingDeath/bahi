/**
 * @fileoverview Money page: the render helpers its parts share (escaping, comparisons, takeaways, bar charts,
 * signed labour figures). Pure markup from values; no AppState, no Firestore.
 * @module modules/money-view
 */

import { Helpers } from '../utils/helpers.js';
import { t } from '../i18n/index.js';
import { formatAmount, moneyText, screenMinus } from '../utils/money.js';
import { change } from '../utils/business-metrics.js';
import { moneyHtml } from '../ui/components.js';
import { infoTipHtml } from '../ui/info-tip.js';
import { icon } from '../ui/icons.js';

/** How long Money keeps a period's cash sessions before reading them again. */
export const SESSION_TTL_MS = 10 * 60 * 1000;

export const esc = (s) => Helpers.escapeHtml(String(s ?? ''));
/** Money's on-screen minus is the true minus (−₹500). */
export const TM = { trueMinus: true };
/** True when a route's page is in the app (a link to a page not shipped yet is hidden). */
export function routeAvailable(link) {
    if (typeof document === 'undefined' || !link) return false;
    return !!(document.getElementById(link) || document.getElementById(String(link).split('-')[0]));
}

const TAKEAWAY_RUPEES = ['amount', 'taken', 'kept', 'loss'];

/** Takeaway params with the ₹ amounts grouped like the cards ("4,927"). */
export function takeawayParams(params) {
    if (!params) return params;
    const out = { ...params };
    TAKEAWAY_RUPEES.forEach(k => { if (typeof out[k] === 'number') out[k] = formatAmount(out[k]); });
    return out;
}

/**
 * Renders takeaways as escaped sentences; a link becomes a small button. A sentence that only says the headline
 * again (`restates`) goes behind an ⓘ at the end of the first one.
 */
export function takeawayHtml(list) {
    const items = list || [];
    const sentence = (x) => screenMinus(t(x.key, takeawayParams(x.params)));
    const tip = infoTipHtml(items.filter(x => x.restates).map(sentence).join(' '));
    const paras = items.filter(x => !x.restates).map(x => {
        const link = x.link && routeAvailable(x.link) ? ` <button type="button" class="btn btn-ghost btn-sm" data-go="${esc(x.link)}">${esc(t('ui.money.open'))} ›</button>` : '';
        return [esc(sentence(x)), link];
    });
    if (!tip) return paras.map(([text, link]) => `<p>${text}${link}</p>`).join('');
    if (!paras.length) return `<p>${tip}</p>`;
    return paras.map(([text, link], i) => `<p>${text}${link}${i === 0 ? ` ${tip}` : ''}</p>`).join('');
}

/**
 * Takeaways as one ⓘ (Spending, owner 8 Dec: no sentences above the categories); '' when there are none.
 * @param {Array<{key: string, params?: Object}>} list
 * @param {string} [lead] HTML (escaped by the caller) shown first in the ⓘ, e.g. Profit's sold-beyond-stock note (D-099)
 * @returns {string}
 */
export function takeawayTipHtml(list, lead = '') {
    const text = takeawayText(list);
    return infoTipHtml(text, { lead });
}

/** Takeaways as one plain sentence run ('' when none). */
export function takeawayText(list) {
    return (list || []).map(x => screenMinus(t(x.key, takeawayParams(x.params)))).join(' ');
}

/**
 * A headline's ⓘ that also opens a block under the headline (D-096): the lead (if any, e.g. Profit's sold-beyond-stock
 * note, D-099), the note (if any), then a link button (`data-reveal` = the block's id), e.g. "How profit is worked out ›".
 * @param {string} text plain text, escaped here; may be empty
 * @param {{label: string, reveal: string, lead?: string}} link lead: HTML the caller has escaped, shown first
 * @returns {string}
 */
export function tipWithLinkHtml(text, link) {
    const label = t('ui.common.more_info');
    const note = String(text ?? '').trim();
    const lead = link.lead || '';
    return '<details class="menu info-tip">'
        + `<summary class="btn btn-ghost btn-icon info-tip-btn" aria-label="${esc(label)}" title="${esc(label)}">${icon('info', 'i-sm')}</summary>`
        + `<div class="panel menu-list info-pop" role="note">${lead}${!note ? '' : lead ? `<p class="info-pop-text">${esc(note)}</p>` : `<span class="info-pop-text">${esc(note)}</span>`}`
        + `<button type="button" class="btn btn-ghost btn-sm info-pop-link" data-reveal="${esc(link.reveal)}">${esc(link.label)} ›</button></div></details>`;
}

/**
 * "▲ 12% vs Sep · ▼ 3% vs Oct 2025" (arrows and words, not only colour). Only the comparisons that are known:
 * one whose other figure is not known (bills not loaded, no month snapshot, a stale one) or is 0 is left out
 * (2026-12-04), and with none there is no line.
 * @param {Array<{c: ?Object, label: string, unknown?: boolean}>} items
 */
export function compareHtml(items) {
    const parts = (items || []).filter(x => x && x.c).map(({ c, label }) => {
        const arrow = c.dir === 'up' ? '▲' : c.dir === 'down' ? '▼' : '＝';
        const text = c.dir === 'same' ? t('ui.money.same_as', { when: label }) : t('ui.money.pct_vs', { pct: Math.abs(c.pct), when: label });
        return `<span class="ins-cmp ins-cmp-${c.dir}">${arrow} ${esc(text)}</span>`;
    });
    return parts.join('<span class="ins-dot"> · </span>');
}

/** One compareHtml item: the change from `then`, or "not known" when `then` is missing. */
export function vsItem(now, then, label) {
    return { c: change(now, then), label, unknown: !Number.isFinite(then) };
}

/** The period B item (#140), only while a period B is chosen. */
export function vsB(now, then, labels) {
    return labels.b ? vsItem(now, then, labels.b) : null;
}

/** Simple inline-SVG bars; `faint` is an optional second series (last year). */
export function barsSvg(values, { faint = null, labels = [], height = 120, onTap = 'data-day', label = '' } = {}) {
    const n = values.length;
    if (!n) return '';
    const all = [...values, ...(faint || [])].filter(v => Number.isFinite(v));
    const max = Math.max(1, ...all.map(Math.abs));
    const hasNeg = all.some(v => v < 0);
    const zero = hasNeg ? height / 2 : height - 14;
    const scale = (hasNeg ? height / 2 - 4 : height - 18) / max;
    const w = 100 / n;
    const bars = values.map((v, i) => {
        if (!Number.isFinite(v)) return '';
        const h = Math.max(1, Math.abs(v) * scale);
        const y = v >= 0 ? zero - h : zero;
        const tag = labels[i] ? ` ${onTap}="${esc(labels[i].key || '')}"` : '';
        return `<rect class="ins-bar ${v < 0 ? 'neg' : ''}" x="${(i * w + w * 0.15).toFixed(2)}%" y="${y.toFixed(1)}" width="${(w * 0.7).toFixed(2)}%" height="${h.toFixed(1)}"${tag}><title>${esc(labels[i]?.title || '')}</title></rect>`;
    }).join('');
    let line = '';
    if (faint && faint.some(Number.isFinite)) {
        const pts = faint.map((v, i) => (Number.isFinite(v) ? `${((i + 0.5) * w).toFixed(2)},${(zero - v * scale).toFixed(1)}` : null)).filter(Boolean);
        line = `<svg width="100%" height="${height}" viewBox="0 0 100 ${height}" preserveAspectRatio="none">`
            + `<polyline class="ins-faint" points="${pts.join(' ')}" vector-effect="non-scaling-stroke"/></svg>`;
    }
    // The first and last labels hug the edges so they are never cut off
    const tickAt = (i) => (i === 0 ? [0, ' ins-tick-first'] : i === n - 1 ? [n * w, ' ins-tick-last'] : [(i + 0.5) * w, '']);
    const ticks = labels.map((l, i) => (l && l.tick ? `<text x="${tickAt(i)[0].toFixed(2)}%" y="${height - 2}" class="ins-tick${esc(tickAt(i)[1])}">${esc(l.tick)}</text>` : '')).join('');
    // Only the last-year line is stretched; bars and labels use % / px so the text keeps its shape.
    return `<svg class="ins-svg" width="100%" height="${height}" role="img" aria-label="${esc(label)}" style="--h:${height}px">`
        + `<line class="ins-axis" x1="0" x2="100%" y1="${zero}" y2="${zero}"/>${bars}${line}${ticks}</svg>`;
}

const ARROW = { up: '▲', down: '▼', same: '＝' };

/**
 * CMP-DELTA under Profit's headline (D-050): "▲ ₹42,000 (+15%) vs Nov", green when profit went up; '' without a baseline.
 * @param {?{diff: number, dir: string, pct: ?number}} d compareDelta()
 * @param {?string} when the period compared with
 * @returns {string}
 */
export function deltaLineHtml(d, when) {
    if (!d || !when) return '';
    const pct = d.pct === null ? '' : ` (${d.pct > 0 ? '+' : d.pct < 0 ? '−' : ''}${Math.abs(d.pct)}%)`;
    const tone = d.dir === 'up' ? 'mp-good' : d.dir === 'down' ? 'mp-bad' : 'mp-same';
    return `<span class="ins-cmp ${tone}" data-cmp-delta>${esc(t('ui.money.delta_vs', { arrow: ARROW[d.dir], amount: moneyText(Math.abs(d.diff)), pct, when }))}</span>`;
}

/**
 * A row's ▲▼ (D-050): the % change, or the ₹ change when a % means nothing; green when it is better for the shop
 * (`tone` 1: up is good, −1: up is bad, 0: neither); '' without a baseline.
 * @param {?{diff: number, dir: string, pct: ?number}} d compareDelta()
 * @param {number} tone
 * @param {string} id the figure's spec ID
 * @returns {string}
 */
export function deltaPillHtml(d, tone, id) {
    if (!d) return '';
    const text = d.pct !== null ? `${Math.abs(d.pct)}%` : moneyText(Math.abs(d.diff));
    const good = tone === 0 || d.dir === 'same' ? 'mp-same' : (d.dir === 'up') === (tone > 0) ? 'mp-good' : 'mp-bad';
    return ` <span class="ins-cmp ${good}" data-cmp-delta data-metric-ref="${esc(id)}">${ARROW[d.dir]} ${esc(text)}</span>`;
}

/** LH1 ± / LH3: Est. pay − Paid as a signed number, "+" while still owed, the true minus when paid extra. */
export function signedHtml(b) {
    return b.kind === 'owed' ? `+${moneyHtml(b.amount, TM)}` : moneyHtml(b.kind === 'same' ? 0 : b.difference, TM);
}

/** LH3: "Balance" and the signed number, amber while owed, green when paid extra. */
export function labourBalanceHtml(b) {
    const tone = b.kind === 'owed' ? 'tone-warn' : b.kind === 'extra' ? 'tone-pos' : '';
    return `<span class="metric-label">${esc(t('ui.money.lh_balance'))}</span> <strong class="${tone}">${signedHtml(b)}</strong>`;
}
