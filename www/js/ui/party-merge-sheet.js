/**
 * @fileoverview Dues › Merge into… (D-119): the picker of the other parties on the list (closest names first, a
 * search, each with its due) and the "Same person?" card at the top of Dues. The merge itself is
 * OutstandingManager.mergeParties (modules/outstanding.js) through FirebaseService.renamePartyBills.
 * @module ui/party-merge-sheet
 */

import { buildSheet, closeSheet, openSheet } from './ui-manager.js';
import { Helpers } from '../utils/helpers.js';
import { t } from '../i18n/index.js';
import { moneyHtml } from './components.js';
import { rankMergeTargets } from '../utils/party-match.js';

const esc = (v) => Helpers.escapeHtml(v);

/** Pairs told "Not the same" on this phone this session (also added to settings/app: hidden at once, before it is read again). */
const dismissedHere = new Set();

export const PartyMergeSheet = {
    /**
     * Pairs not to suggest: the shop's (settings/app) and this phone's since.
     * @param {Array<string>} [shared]
     * @returns {Set<string>}
     */
    notSame(shared = []) {
        return new Set([...(shared || []), ...dismissedHere]);
    },

    /** Remembers a pair told "Not the same" on this phone. */
    dismiss(pairKey) {
        dismissedHere.add(String(pairKey));
    },

    /** Forgets this phone's pairs (tests). */
    reset() {
        dismissedHere.clear();
    },

    /**
     * "Same person? {A} / {B} — Merge · Not the same" (D-119): one compact card, never more.
     * @param {{a: {key: string, name: string}, b: {key: string, name: string}}} pair utils/party-match.likelyDuplicatePair()
     * @returns {string}
     */
    cardHtml(pair) {
        if (!pair) return '';
        const a = Helpers.escapeJsAttr(pair.a.key);
        const b = Helpers.escapeJsAttr(pair.b.key);
        return `
            <div class="notice info due-same" data-same-person role="group" aria-label="${esc(t('ui.dues_merge.same_label', { a: pair.a.name, b: pair.b.name }))}">
                <p class="grow due-same-text"><strong>${esc(t('ui.dues_merge.same_title'))}</strong> <span class="due-same-names"><span>${esc(pair.a.name)}</span> / <span>${esc(pair.b.name)}</span></span></p>
                <div class="due-same-actions">
                    <button type="button" class="btn btn-sm btn-tonal" data-same-merge data-onclick="outstanding.mergeSuggested('${a}', '${b}')">${esc(t('ui.dues_merge.confirm_btn'))}</button>
                    <button type="button" class="btn btn-sm btn-ghost" data-not-same data-onclick="outstanding.notSameParty('${a}', '${b}')">${esc(t('ui.dues_merge.not_same'))}</button>
                </div>
            </div>`;
    },

    /**
     * The picker: "Merge {A} into…", a search box and the other parties of the list, the names most like A first
     * (rankMergeTargets), each with its due and "Looks alike" for a close name. Resolves with the party tapped, or
     * null (Cancel, Esc, the scrim).
     * @param {{from: {key: string, name: string}, parties: Array<{key: string, name: string, total?: number}>}} opts
     * @returns {Promise<?{key: string, name: string, total?: number}>}
     */
    pick({ from, parties }) {
        return new Promise((resolve) => {
            const { overlay, body, footer } = buildSheet({
                labelId: 'partyMergeTitle', title: t('ui.dues_merge.pick_title', { name: from.name }), className: 'party-merge-sheet'
            });
            body.innerHTML = `
                <p class="row-meta">${esc(t('ui.dues_merge.pick_hint', { name: from.name }))}</p>
                <div class="due-search party-merge-search">
                    <svg class="i" aria-hidden="true" focusable="false"><use href="#i-search"/></svg>
                    <input type="search" class="input" id="partyMergeSearch" autocomplete="off" enterkeyhint="search"
                        placeholder="${esc(t('ui.dues_merge.search'))}" aria-label="${esc(t('ui.dues_merge.search'))}">
                </div>
                <div class="panel party-merge-list" id="partyMergeList" role="list"></div>`;
            const list = body.querySelector('#partyMergeList');
            const search = body.querySelector('#partyMergeSearch');
            let done = false;
            const finish = (value) => {
                if (done) return;
                done = true;
                closeSheet(overlay);
                overlay.remove();
                resolve(value);
            };
            const byKey = new Map((parties || []).map(p => [p.key, p]));
            const draw = () => {
                const rows = rankMergeTargets(parties, from.name, search.value);
                list.innerHTML = rows.length ? rows.map(p => `
                    <button type="button" class="row party-merge-row" role="listitem" data-merge-target="${esc(p.key)}">
                        <span class="row-main"><strong>${esc(p.name)}</strong>${Number.isFinite(p.score) ? ` <span class="tag due-same-tag">${esc(t('ui.dues_merge.looks_alike'))}</span>` : ''}</span>
                        <span class="row-amt">${Number(p.total) > 0 ? moneyHtml(p.total) : esc(t('ui.dues_merge.no_due'))}</span>
                    </button>`).join('')
                    : `<p class="row-meta party-merge-none">${esc(t('ui.dues_merge.none'))}</p>`;
            };
            list.addEventListener('click', (e) => {
                const row = e.target.closest('[data-merge-target]');
                if (row) finish(byKey.get(row.dataset.mergeTarget) || null);
            });
            search.addEventListener('input', draw);
            const cancel = document.createElement('button');
            cancel.type = 'button';
            cancel.className = 'btn btn-ghost';
            cancel.dataset.dismiss = '';
            cancel.textContent = t('ui.modals.cancel');
            cancel.addEventListener('click', () => finish(null));
            footer.appendChild(cancel);
            draw();
            document.body.appendChild(overlay);
            openSheet(overlay, { focus: search });
        });
    }
};
