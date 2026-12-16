/**
 * @fileoverview Weights photos kept on the phone (D-113): the copy is made small (≤ 1280 px, JPEG 0.7, about
 * 200 KB), held against the bill being entered, linked to it when it is saved, dropped when it is cleared
 * (after Undo has passed), deleted after 60 days, shown only on the phone that has it, and counted / deleted
 * in Settings. IndexedDB is the memory backend here (jsdom has none); the e2e covers the real one.
 */
import { PurchaseManager } from '../modules/purchase.js';
import { PhotoWeightsFlow } from '../modules/photo-weights.js';
import { FirebaseService } from '../firebase/firestore-service.js';
import { AuditService } from '../services/audit.js';
import { UIManager } from '../ui/ui-manager.js';
import { Helpers } from '../utils/helpers.js';
import { AppState } from '../utils/state.js';
import { setLang } from '../i18n/index.js';
import { withCanonicalDue } from '../firebase/repos/bill-due.js';
import { sampleItems } from '../../../tests/fixtures/sample-items.js';
import { WeightPhotoDrafts, showBillWeightPhotos, weightPhotosKept, markWeightPhotosKept } from '../ui/photo-weights.js';
import { WeightPhotos, compressForKeeping, createWeightPhotos, memoryBackend } from '../services/weight-photos.js';
import { renderBillPhotos, renderKeptLine, deleteAllKept } from '../ui/weight-photo-view.js';
import { keepCutoff, keptPhotoSize, megabytes, photosToDelete, photoWeightsShown } from '../utils/weight-photos.js';

jest.mock('../firebase/repos/bill-drafts.js', () => ({
    getAutoSave: jest.fn(),
    saveAutoSave: jest.fn().mockResolvedValue(undefined),
    deleteAutoSave: jest.fn().mockResolvedValue(undefined),
    saveDraft: jest.fn().mockResolvedValue(undefined),
    countDrafts: jest.fn().mockResolvedValue(0)
}));

const DAY = 24 * 60 * 60 * 1000;
const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); await new Promise(r => setTimeout(r, 0)); };
const jpeg = (bytes) => new Blob([new Uint8Array(bytes)], { type: 'image/jpeg' });

/** A canvas whose JPEG size depends on its size and the quality asked. */
function fakeCanvasFactory(sizeFor) {
    const made = [];
    const create = () => {
        const c = {
            width: 0, height: 0, drawn: null,
            getContext: () => ({ drawImage: (src, x, y, w, h) => { c.drawn = [w, h]; } }),
            toBlob: (cb, type, q) => { c.calls.push(q); cb(jpeg(sizeFor(c.width, c.height, q))); },
            calls: []
        };
        made.push(c);
        return c;
    };
    return { create, made };
}

describe('compressing the kept copy', () => {
    test('the long side at most 1280 px, never larger than the photo', () => {
        expect(keptPhotoSize(1600, 900)).toEqual({ width: 1280, height: 720 });
        expect(keptPhotoSize(700, 1600)).toEqual({ width: 560, height: 1280 });
        expect(keptPhotoSize(800, 600)).toEqual({ width: 800, height: 600 });
    });

    test('JPEG 0.7 when it is small enough; the canvas is emptied afterwards', async () => {
        const { create, made } = fakeCanvasFactory(() => 150 * 1024);
        const out = await compressForKeeping({ width: 1600, height: 1200 }, { createCanvas: create });
        expect(out).toMatchObject({ width: 1280, height: 960 });
        expect(out.blob.size).toBe(150 * 1024);
        expect(made[0].calls).toEqual([0.7]);
        expect([made[0].width, made[0].height]).toEqual([0, 0]);
    });

    test('a lower quality while over 200 KB, then 960 px', async () => {
        const { create, made } = fakeCanvasFactory((w, h, q) => (q >= 0.6 ? 300 * 1024 : 210 * 1024));
        const out = await compressForKeeping({ width: 1600, height: 1200 }, { createCanvas: create });
        expect(made[0].calls).toEqual([0.7, 0.6, 0.5, 0.4]);
        expect(made[1].drawn).toEqual([960, 720]);
        expect(out).toMatchObject({ width: 960, height: 720 });
    });
});

describe('the store on this phone', () => {
    let now;
    let photos;
    beforeEach(() => {
        now = new Date(2026, 11, 16, 10, 0);
        photos = createWeightPhotos({ backend: memoryBackend(), now: () => now, markKept: () => {} });
    });

    test('held for the bill being entered: not shown until linked by the save; a clear drops only waiting ones', async () => {
        const id = await photos.keep({ billId: 'b1', blob: jpeg(1000), weights: [40, 35.5], read: [40, 35] });
        expect(id).toEqual(expect.any(String));
        expect(await photos.ofBill('b1')).toEqual([]);
        expect(await photos.attach('b1', 'P20261216-001')).toBe(1);
        const [row] = await photos.ofBill('b1');
        expect(row).toMatchObject({ billId: 'b1', billNumber: 'P20261216-001', saved: true, weights: [40, 35.5], read: [40, 35], size: 1000 });
        expect((await photos.image(row.id)).size).toBe(1000);

        await photos.keep({ billId: 'b1', blob: jpeg(500), weights: [20] });
        expect(await photos.discard('b1')).toBe(1);
        expect((await photos.ofBill('b1')).length).toBe(1);
        expect(await photos.summary()).toEqual({ count: 1, bytes: 1000 });
    });

    test('several photos per bill, oldest first', async () => {
        await photos.keep({ billId: 'b2', blob: jpeg(10), weights: [1] });
        now = new Date(now.getTime() + 60000);
        await photos.keep({ billId: 'b2', blob: jpeg(20), weights: [2] });
        await photos.attach('b2');
        expect((await photos.ofBill('b2')).map(r => r.weights)).toEqual([[1], [2]]);
    });

    test('a save while the photo is still being made small links it once written', async () => {
        const prepared = new Promise(r => setTimeout(() => r({ blob: jpeg(30), width: 10, height: 20 }), 20));
        const kept = photos.keep({ billId: 'r1', prepared, weights: [5] });
        const linked = photos.attach('r1', 'P9');
        await Promise.all([kept, linked]);
        expect(await linked).toBe(1);
        expect(await photos.ofBill('r1')).toEqual([expect.objectContaining({ billNumber: 'P9', width: 10, height: 20, size: 30 })]);
    });

    test('60 days: older photos are deleted at app start (local days), newer ones stay', async () => {
        await photos.keep({ billId: 'old', blob: jpeg(10), weights: [1] });
        await photos.attach('old');
        now = new Date(2027, 1, 14, 9, 0); // 60 days later: still kept
        expect(await photos.cleanup()).toBe(0);
        now = new Date(2027, 1, 15, 9, 0); // 61 days
        await photos.keep({ billId: 'new', blob: jpeg(10), weights: [2] });
        expect(await photos.summary()).toEqual({ count: 1, bytes: 10 });
        expect(await photos.ofBill('old')).toEqual([]);
    });

    test('the oldest go first when all of them are over the size cap', () => {
        const rows = [{ id: 'a', createdAt: 3, size: 60 }, { id: 'b', createdAt: 2, size: 60 }, { id: 'c', createdAt: 1, size: 60 }];
        expect(photosToDelete(rows, { now: new Date(3), days: 60, maxTotal: 130 })).toEqual(['c']);
        expect(keepCutoff(new Date(2026, 11, 16, 10), 60)).toBe(new Date(2026, 9, 17).getTime());
    });

    test('phone storage full: the oldest saved photos make room once, then it is kept', async () => {
        const backend = memoryBackend();
        const put = backend.put.bind(backend);
        let full = true;
        backend.put = async (m, d) => {
            if (full && m.billId === 'b9') { full = false; throw Object.assign(new Error('full'), { name: 'QuotaExceededError' }); }
            return put(m, d);
        };
        const p = createWeightPhotos({ backend, now: () => now, markKept: () => {} });
        await p.keep({ billId: 'b8', blob: jpeg(10), weights: [1] });
        await p.attach('b8');
        expect(await p.keep({ billId: 'b9', blob: jpeg(10), weights: [2] })).toEqual(expect.any(String));
        expect((await p.summary()).count).toBe(1);
    });

    test('the weights shown: those added, and the reading when it was changed before adding', () => {
        expect(photoWeightsShown({ weights: [40, 35.5], read: [40, 35.5] })).toMatchObject({ changed: false, total: 75.5 });
        expect(photoWeightsShown({ weights: [40, 35.5], read: [40, 53.5, null] })).toMatchObject({ changed: true, read: [40, 53.5, null] });
        expect(megabytes(0)).toBe('0');
        expect(megabytes(1500)).toBe('0.1');
        expect(megabytes(3.25 * 1024 * 1024)).toBe('3.3');
    });
});

const PURCHASE_DOM = `
  <select id="billItem"><option value=""></option><option value="0">Rice</option><option value="1">Wheat</option></select>
  <input id="billRate"><input id="newWeight"><div id="weightsList"></div><div id="weightsDisplay"></div>
  <table id="billTable"><tbody></tbody></table><div id="weightBreakdownSection"></div>
  <span id="billTotal">0</span><span id="totalPacketsInBill">0</span>
  <input type="checkbox" id="autoLaborCharge" checked><input id="manualLaborCharges" value="0"><span id="laborCalculation"></span>
  <span id="amountPayable">0</span><span id="totalPayment">0</span>
  <input id="onlinePayment"><input id="cashPayment"><input id="dueAmount"><strong id="purchaseSplitRemaining"></strong>
  <input type="checkbox" id="onlineCheckbox"><input type="checkbox" id="cashCheckbox"><input type="checkbox" id="dueCheckbox">
  <input id="customerName"><input id="billComments"><input type="checkbox" id="billPrintComments">
  <button id="saveBillBtn"></button><button id="printBillBtn"></button><div id="toast"></div>`;

describe('with a Purchase bill', () => {
    beforeEach(async () => {
        setLang('en');
        document.body.innerHTML = PURCHASE_DOM;
        jest.spyOn(UIManager, 'showToast').mockImplementation(() => {});
        jest.spyOn(UIManager, 'hapticFeedback').mockImplementation(() => {});
        jest.spyOn(console, 'error').mockImplementation(() => {});
        jest.spyOn(console, 'log').mockImplementation(() => {});
        jest.spyOn(Helpers, 'generateBillNumber').mockImplementation(async (prefix) => `${prefix}20261216-001`);
        jest.spyOn(AuditService, 'log').mockResolvedValue(undefined);
        jest.spyOn(FirebaseService, 'savePurchase').mockImplementation(async (b) => { withCanonicalDue(b); });
        AppState.items = sampleItems();
        AppState.stock = {};
        AppState.settings = { laborRate: 6, heavyWeightThreshold: 30 };
        AppState.currentUser = { uid: 'u1', email: 'o@x' };
        localStorage.clear();
        await WeightPhotos.deleteAll();
    });

    afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
        PurchaseManager.setBillItems([]);
        PurchaseManager.setWeights([]);
        PurchaseManager.setPendingBill(null);
    });

    /** "Add N weights" in the check sheet: the photo is kept against the bill being entered. */
    async function addFromPhoto(weights) {
        PurchaseManager.addWeights(weights);
        const canvas = { width: 1600, height: 1200 };
        const keep = jest.fn((c, info) => WeightPhotos.keep({ ...info, blob: jpeg(2048) }));
        await PhotoWeightsFlow.keepPhoto({ canvas, mode: 'purchase' }, { manager: PurchaseManager }, weights, weights, keep);
        return keep;
    }

    test('kept against the new bill\'s id; the save links it to the bill and its number', async () => {
        const keep = await addFromPhoto([40, 20]);
        const id = PurchaseManager.getPendingBill().id;
        expect(keep.mock.calls[0][1]).toMatchObject({ billId: id, form: 'purchase', weights: [40, 20] });
        expect(WeightPhotoDrafts.has(id)).toBe(true);
        expect(weightPhotosKept()).toBe(true);

        document.getElementById('billItem').value = '0';
        document.getElementById('billRate').value = '25';
        await PurchaseManager.addToBill();
        document.getElementById('cashPayment').value = String(PurchaseManager.computeTotals().grandTotal);
        const bill = await PurchaseManager.saveBillToHistory();
        expect(bill.id).toBe(id);
        await flush();
        const [row] = await WeightPhotos.ofBill(id);
        expect(row).toMatchObject({ saved: true, billNumber: 'P20261216-001', weights: [40, 20] });
        expect(WeightPhotoDrafts.has(id)).toBe(false);
    });

    test('a cleared bill drops its photo once Undo has passed; Undo (the bill back in the form) keeps it', async () => {
        await addFromPhoto([30]);
        const id = PurchaseManager.getPendingBill().id;
        jest.useFakeTimers();
        PurchaseManager.clearBill();
        PurchaseManager.setPendingBill({ id }); // Undo
        jest.advanceTimersByTime(9000);
        jest.useRealTimers();
        await flush();
        expect(WeightPhotoDrafts.has(id)).toBe(true);
        expect((await WeightPhotos.summary()).count).toBe(1);

        jest.useFakeTimers();
        PurchaseManager.clearBill();
        jest.advanceTimersByTime(9000);
        jest.useRealTimers();
        await flush();
        expect(WeightPhotoDrafts.has(id)).toBe(false);
        expect((await WeightPhotos.summary()).count).toBe(0);
    });

    test('editing a saved bill: the photo is held under that bill; Undo after Clear keeps it', async () => {
        const before = PurchaseManager.billingManager;
        PurchaseManager.billingManager = { editingBillIndex: 0, editingBillId: 'saved-1', triggerAutoSave: () => {}, deleteAutoSave: async () => {} };
        try {
            expect(PurchaseManager.photoDraftId()).toBe('saved-1');
            WeightPhotoDrafts.hold('saved-1');
            jest.useFakeTimers();
            PurchaseManager.clearBill();
            PurchaseManager.setPendingBill(null); // Undo of an edit: no new-bill id
            jest.advanceTimersByTime(9000);
            jest.useRealTimers();
            expect(WeightPhotoDrafts.has('saved-1')).toBe(true);
        } finally {
            PurchaseManager.billingManager = before;
        }
    });

    test('History on the phone that has it: "Weights photo" opens the full-screen viewer with the weights', async () => {
        await addFromPhoto([40, 35.5]);
        const id = PurchaseManager.getPendingBill().id;
        await WeightPhotos.attach(id, 'P1');
        const host = document.createElement('div');
        host.hidden = true;
        document.body.append(host);
        window.currentBillId = id;
        const created = [];
        const revoked = [];
        URL.createObjectURL = jest.fn(() => { created.push(`blob:${created.length}`); return created[created.length - 1]; });
        URL.revokeObjectURL = jest.fn(u => revoked.push(u));

        expect(await renderBillPhotos({ id }, host)).toBe(1);
        expect(host.hidden).toBe(false);
        const row = host.querySelector('.bill-photo-row');
        expect(row.textContent).toContain('Weights photo');
        expect(row.textContent).toContain('Only on this phone · 2 bags · 75.5 kg');

        row.click();
        await flush();
        const viewer = document.getElementById('weightPhotoViewer');
        expect(viewer.querySelector('.wp-weights').textContent).toContain('40.0');
        expect(viewer.querySelector('.wp-weights').textContent).toContain('35.5');
        expect(viewer.querySelector('.wp-nav').hidden).toBe(true);
        const img = viewer.querySelector('.wp-img');
        expect(img.getAttribute('src')).toBe('blob:0');
        img.dispatchEvent(new Event('load'));
        expect(revoked).toEqual(['blob:0']);
        viewer.querySelector('[data-dismiss]').click();
        expect(document.getElementById('weightPhotoViewer')).toBeNull();
    });

    test('another phone (none kept here): nothing is shown and IndexedDB is not opened', async () => {
        markWeightPhotosKept(false);
        const host = document.createElement('div');
        host.hidden = true;
        document.body.append(host);
        const ofBill = jest.spyOn(WeightPhotos, 'ofBill');
        expect(await showBillWeightPhotos({ id: 'from-another-phone' }, host)).toBe(0);
        expect(host.hidden).toBe(true);
        expect(host.innerHTML).toBe('');
        expect(ofBill).not.toHaveBeenCalled();

        // This phone keeps photos, but not of that bill: still nothing
        markWeightPhotosKept(true);
        window.currentBillId = 'from-another-phone';
        expect(await showBillWeightPhotos({ id: 'from-another-phone' }, host)).toBe(0);
        expect(host.hidden).toBe(true);
    });

    test('Settings: "Weights photos kept on this phone: N (X MB)" and Delete all after asking', async () => {
        await addFromPhoto([40]);
        await WeightPhotos.attach(PurchaseManager.getPendingBill().id);
        document.body.insertAdjacentHTML('beforeend', '<div id="weightPhotosKept" hidden><span data-kept-text></span><button data-kept-delete hidden></button></div>');
        const line = document.getElementById('weightPhotosKept');
        await renderKeptLine(line);
        expect(line.textContent).toContain('Weights photos kept on this phone: 1 (0.1 MB)');
        expect(line.querySelector('[data-kept-delete]').hidden).toBe(false);

        const ask = jest.spyOn(UIManager, 'showModal').mockResolvedValue(true);
        expect(await deleteAllKept()).toBe(true);
        expect(ask.mock.calls[0][0]).toBe('Delete the 1 weights photo kept on this phone? Bills are not changed.');
        expect(line.textContent).toContain('Weights photos kept on this phone: 0 (0 MB)');
        expect(line.querySelector('[data-kept-delete]').hidden).toBe(true);
        expect(weightPhotosKept()).toBe(false);
    });
});
