/**
 * @fileoverview Money › Spending's withdrawals (M9): the list and recording one.
 * Methods of MoneyManager: modules/money.js spreads them in, so `this` is MoneyManager.
 * @module modules/money-withdrawals
 */

import { AppState } from '../utils/state.js';
import { Helpers } from '../utils/helpers.js';
import { SAVED_ON_PHONE_KEY } from '../utils/storage-full.js';
import { FirebaseService } from '../firebase/firestore-service.js';
import { AuditService } from '../services/audit.js';
import { UIManager } from '../ui/ui-manager.js';
import { SyncStatus } from '../ui/sync-status.js';
import { t, getLang } from '../i18n/index.js';
import { withdrawalNoteText, WITHDRAWAL_PURPOSE_PERSONAL } from '../utils/money.js';
import { entryAmount } from '../utils/calc/billing.js';
import { formatDay, toLocalISODate, parseAnyBillDate } from '../utils/dates.js';
import { refusedForClock } from '../utils/clock-skew.js';
import { moneyHtml, emptyState } from '../ui/components.js';

import { esc, TM } from './money-view.js';

export const MoneyWithdrawals = {
    renderWithdrawals(m) {
        const rows = (m.detail?.withdrawn || []).slice().sort((a, b) => (b.t || 0) - (a.t || 0));
        const lang = getLang();
        this.html('moneyWithdrawalList', rows.length
            ? rows.map(w => `<div class="row"><span class="row-main"><span class="row-title">${esc(w.party || '—')}${w.note ? ` · ${esc(withdrawalNoteText(w.note))}` : ''}</span><span class="row-meta">${esc(formatDay(w.t, { lang }))}${SyncStatus.chipHtml(w.id)}</span></span><span class="row-amt">${moneyHtml(w.amount, TM)}</span></div>`).join('')
            : emptyState({ icon: 'banknote', title: t('ui.money.no_withdrawals') }));
        const people = [...new Set((AppState.withdrawalsHistory || []).map(w => w.person).filter(Boolean))];
        this.html('moneyWdPeople', people.map(p => `<option value="${esc(p)}">`).join(''));
    },

    toggleWithdrawalForm() {
        const f = document.getElementById('moneyWithdrawalForm');
        if (!f) return;
        f.hidden = !f.hidden;
        const d = document.getElementById('moneyWdDate');
        if (d) d.max = toLocalISODate(new Date());
        if (d && !d.value) d.value = toLocalISODate(new Date());
    },

    saveWithdrawal() {
        return Helpers.runExclusive('withdrawal', '[data-withdrawal-save]', () => this._saveWithdrawal());
    },

    _saveWithdrawal() {
        const val = (id) => (document.getElementById(id)?.value || '').trim();
        const amount = entryAmount(val('moneyWdAmount'));
        const person = val('moneyWdPerson');
        const date = val('moneyWdDate');
        if (!(amount > 0)) { UIManager.showToast(t('msg.common.enter_valid_amount'), 'error'); return; }
        if (!person) { UIManager.showToast(t('msg.finance.enter_who_withdrew_money'), 'error'); return; }
        if (!date || !parseAnyBillDate(date)) { UIManager.showToast(t('msg.finance.select_date'), 'error'); return; }
        // Its timestamp is the later of now and that day; the rules refuse a future one
        if (toLocalISODate(parseAnyBillDate(date)) > toLocalISODate(new Date())) { UIManager.showToast(t('msg.finance.withdrawal_date_future'), 'error'); return; }
        const failed = (e) => {
            console.error('Money: saving withdrawal failed:', e);
            refusedForClock(e)
                .then(clock => UIManager.showToast(t(clock ? 'msg.common.phone_clock_wrong_save' : 'msg.finance.error_recording_withdrawal'), 'error'))
                .catch(err => console.error('Money: withdrawal failure toast:', err));
        };
        let committed;
        try {
            ({ committed } = FirebaseService.startSaveWithdrawal({ amount, person, purpose: val('moneyWdPurpose') || WITHDRAWAL_PURPOSE_PERSONAL, date, createdAt: new Date().toISOString() }));
        } catch (e) {
            failed(e);
            return;
        }
        // Saved on the phone at once (also offline); a refused write is taken out again.
        // One audit entry once the server has answered (#85)
        committed.then(
            () => AuditService.note(AuditService.ACTIONS.RECORD_WITHDRAWAL, { amount, person, date, outcome: 'saved' }),
            e => {
                failed(e);
                AuditService.note(AuditService.ACTIONS.RECORD_WITHDRAWAL, { amount, person, date, outcome: 'refused' });
                this.render();
            });
        ['moneyWdAmount', 'moneyWdPerson', 'moneyWdPurpose'].forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });
        const f = document.getElementById('moneyWithdrawalForm');
        if (f) f.hidden = true;
        const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
        UIManager.showToast(t(offline ? SAVED_ON_PHONE_KEY : 'msg.finance.withdrawal_recorded_successfully'), 'success');
        this.render();
    }
};
