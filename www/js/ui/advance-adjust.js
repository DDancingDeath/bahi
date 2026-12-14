/**
 * @fileoverview Purchase bill › "Adjust ₹X advance" (DUE-ADJUST, D-107): shown under the payment only when the
 * supplier typed has an advance added on Dues (a "They owe us" due under that name with something still open),
 * and never on an edit. Unticked by default: nothing changes unless it is ticked. Ticked, an empty Due box gets the
 * rest of the bill (Rest → Due, BF-FILL) and, once the bill is saved, as much of the bill's due as the advance
 * covers is settled against it (purchase.js adjustAfterSave: one transaction, no money moves). Refreshed with
 * the bill checks (ui/bill-highlight.js), like the "Already owes" line.
 * @module ui/advance-adjust
 */

import { AppState } from '../utils/state.js';
import { t } from '../i18n/index.js';
import { formatRupees } from '../utils/money.js';
import { adjustPlan, partyAdvances } from '../utils/added-dues.js';

const LINE_ID = 'purchaseAdvanceAdjust';
const BOX_ID = 'advanceAdjust';

/** The supplier's open advances as this phone has them (retail sales: where "They owe us" dues are kept). */
export function advancesFor(name) {
    return partyAdvances([...(AppState.retailSalesHistory || []), ...(AppState.salesHistory || [])], name);
}

/** Whether "Adjust advance" is ticked on the purchase form now. */
export function advanceTicked() {
    if (typeof document === 'undefined') return false;
    const line = document.getElementById(LINE_ID);
    const box = /** @type {?HTMLInputElement} */ (document.getElementById(BOX_ID));
    return !!line && !line.hidden && !!box?.checked;
}

/**
 * Shows, updates or hides the line for the purchase form.
 * @param {?{partyName?: string, isEdit?: boolean, payment?: {due?: number}}} draft the purchase check draft (its payment as typed)
 * @returns {number} the advance shown (0 when hidden)
 */
export function renderAdvanceAdjust(draft) {
    if (typeof document === 'undefined') return 0;
    const due = Number(draft?.payment?.due) || 0;
    const name = String(draft?.partyName || '').trim();
    const adv = draft?.isEdit || !name ? { total: 0, bills: [] } : advancesFor(name);
    let line = document.getElementById(LINE_ID);
    if (!(adv.total > 0)) {
        if (line) {
            line.hidden = true;
            const box = /** @type {?HTMLInputElement} */ (line.querySelector(`#${BOX_ID}`));
            if (box) box.checked = false;
            delete line.dataset.party;
        }
        return 0;
    }
    if (!line) {
        const dueLine = document.getElementById('dueAmount')?.closest('.pay-line');
        if (!dueLine) return 0;
        line = document.createElement('div');
        line.id = LINE_ID;
        line.className = 'pay-line pay-advance';
        line.innerHTML = `<label class="checkbox-label"><input type="checkbox" id="${BOX_ID}" data-onchange="billing.advanceAdjustTicked(this.checked)"> <span id="advanceAdjustText"></span></label>`
            + '<span class="row-meta" id="advanceAdjustHint"></span>';
        dueLine.insertAdjacentElement('afterend', line);
    }
    // A new supplier name starts unticked
    const box = /** @type {HTMLInputElement} */ (line.querySelector(`#${BOX_ID}`));
    if (line.dataset.party !== name.toLowerCase()) box.checked = false;
    line.dataset.party = name.toLowerCase();
    line.hidden = false;
    const text = line.querySelector('#advanceAdjustText');
    if (text) text.textContent = t('ui.billing.adjust_advance', { amount: formatRupees(adv.total) });
    const hint = line.querySelector('#advanceAdjustHint');
    if (hint) {
        const plan = adjustPlan(due, adv.bills);
        hint.textContent = box.checked
            ? (plan.amount > 0 ? t('ui.billing.adjust_advance_will', { amount: formatRupees(plan.amount) }) : t('ui.billing.adjust_advance_put_due'))
            : '';
    }
    return adv.total;
}

/** Hide and untick (bill cleared or saved). */
export function hideAdvanceAdjust() {
    if (typeof document === 'undefined') return;
    const line = document.getElementById(LINE_ID);
    if (!line) return;
    line.hidden = true;
    const box = /** @type {?HTMLInputElement} */ (line.querySelector(`#${BOX_ID}`));
    if (box) box.checked = false;
    delete line.dataset.party;
}
