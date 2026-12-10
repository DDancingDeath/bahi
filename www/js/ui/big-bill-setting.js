/**
 * @fileoverview Big bill (D-087): the owner's controls in Settings › Notifications (switch, amount,
 * managers too). The shop's value is settings/app.bigBill, read at start-up; each bill save reads it
 * again (firebase/repos/notifications.js notifyBigBill), so a change applies to the next bill.
 * @module ui/big-bill-setting
 */

import { AppState } from '../utils/state.js';
import { bigBillSettings } from '../utils/big-bill.js';

/** settings/app.bigBill as read at start-up or last saved on this phone. */
let sharedSetting = bigBillSettings(undefined);

export const BigBillSetting = {
    /** The shop's value from settings/app (start-up read, or the owner's save). */
    setShared(raw) {
        sharedSetting = bigBillSettings(raw);
        this.apply();
    },

    shared() {
        return { ...sharedSetting };
    },

    /** Shows the controls to the owner only, filled with the shop's value. */
    apply() {
        if (typeof document === 'undefined') return;
        const box = document.getElementById('bigBillSetting');
        if (!box) return;
        const owner = AppState.userRole === 'owner';
        box.hidden = !owner;
        const s = sharedSetting;
        const on = /** @type {HTMLInputElement|null} */ (document.getElementById('settingBigBill'));
        if (on) on.checked = s.on;
        const amount = /** @type {HTMLInputElement|null} */ (document.getElementById('settingBigBillAmount'));
        if (amount && document.activeElement !== amount) amount.value = String(s.amount);
        if (amount) amount.disabled = !s.on;
        const managers = /** @type {HTMLInputElement|null} */ (document.getElementById('settingBigBillManagers'));
        if (managers) {
            managers.checked = s.managers;
            managers.disabled = !s.on;
        }
    }
};
