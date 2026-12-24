/**
 * @fileoverview Photo of weights (#374): what the model's answer means (PW-1…PW-3), the free-limit
 * and offline messages, who sees the button, the AI Logic call (mocked) and the check sheet, which
 * only fills the line's bag chips and never adds a line or saves.
 */
import { BillingManager } from '../modules/billing.js';
import { PurchaseManager } from '../modules/purchase.js';
import { UIManager } from '../ui/ui-manager.js';
import { AppState } from '../utils/state.js';
import { Helpers } from '../utils/helpers.js';
import { setLang } from '../i18n/index.js';
import { SettingsManager } from '../modules/settings.js';
import { FirebaseService } from '../firebase/firestore-service.js';
import { AuditService } from '../services/audit.js';
import { PhotoWeights, canPickPhoto } from '../ui/photo-weights.js';
import { PhotoWeightsFlow, cropPhoto, savedCrop } from '../modules/photo-weights.js';
import { readWeightsPhoto, _resetPhotoWeightsAi } from '../firebase/photo-weights-ai.js';
import {
    clampCropBox, cropRegion, croppedSize, dragCropBox, turnCropBox,
    fitWithin, isAppCheckError, isOverloadError, isQuotaError, normaliseReading, normaliseRotation, parseModelJson, parseWeightText, photoErrorKey,
    photoFailureReport, quotaKind, reviewSummary, rotateBox, PHOTO_WEIGHTS_MODEL, PHOTO_WEIGHTS_SCHEMA, TRY_AGAIN_KEYS
} from '../utils/photo-weights.js';
import { TelemetryService } from '../services/telemetry.js';

jest.mock('../firebase/repos/bill-drafts.js', () => ({
    getAutoSave: jest.fn(),
    saveAutoSave: jest.fn().mockResolvedValue(undefined),
    deleteAutoSave: jest.fn().mockResolvedValue(undefined),
    saveDraft: jest.fn().mockResolvedValue(undefined),
    countDrafts: jest.fn().mockResolvedValue(0)
}));

const entry = (value, raw_text, column, row, extra = {}) => ({ value, raw_text, confidence: 0.95, column, row, box: [100, 100, 150, 300], ...extra });

/** Image (1).jpg of the spike: two columns, sideways, a dash decimal and a tick mark. */
const SAMPLE = {
    rotation_degrees: 270,
    columns: 2,
    weights: [
        entry(25.3, '25-3', 2, 1), entry(25.5, '25.5✓', 1, 1), entry(24, '24-0', 1, 2), entry(94.6, '94-6', 1, 3),
        entry(38, '38-0', 2, 2)
    ],
    written_total: null,
    written_count: null,
    crossed_out: [entry(51, '51', 1, 4)]
};

describe('PW-1: reading the answer', () => {
    test.each([
        ['94-6', 94.6], ['23-0', 23], ['25.5', 25.5], ['25.5✓', 25.5], ['48,5', 48.5], ['48½', 48.5],
        ['४८.५', 48.5], [' 40 ', 40], ['-23-2-', 23.2], ['4?.2', null], ['', null], ['0', null], ['abc', null], ['1.2.3', null]
    ])('%p → %p', (raw, kg) => {
        expect(parseWeightText(raw)).toBe(kg);
    });

    test('column by column, top to bottom; crossed-out entries kept apart; the written text wins', () => {
        const r = normaliseReading(SAMPLE);
        expect(r.entries.map(e => e.value)).toEqual([25.5, 24, 94.6, 25.3, 38]);
        expect(r.crossedOut.map(e => e.value)).toEqual([51]);
        expect(r.rotation).toBe(270);
        expect(r.entries.every(e => !e.unclear)).toBe(true);
    });

    test('a missed decimal point, a low confidence or an unreadable entry is not clear', () => {
        const r = normaliseReading({
            weights: [entry(946, '94-6', 1, 1), entry(40, '40', 1, 2, { confidence: 0.4 }), entry(42, '4?', 1, 3), entry(null, '', 1, 4)],
            crossed_out: []
        });
        expect(r.entries.map(e => [e.value, e.unclear])).toEqual([[94.6, true], [40, true], [42, true], [null, true]]);
    });

    test('over 100 kg is flagged (BF-BAGCHECK); exactly 100 is fine', () => {
        const r = normaliseReading({ weights: [entry(100, '100', 1, 1), entry(485, '485', 1, 2)], crossed_out: [] });
        expect(r.entries.map(e => e.heavy)).toEqual([false, true]);
    });

    test('no column / row: the model order; bad boxes dropped; a written total and count kept', () => {
        const r = normaliseReading({
            weights: [{ value: 30, raw_text: '30', confidence: 1, box: [5, 5, 1, 9] }, { value: 20, raw_text: '20', confidence: 1, box: [0, 0, 2000, 10] }],
            written_total: 50, written_count: 2
        });
        expect(r.entries.map(e => [e.value, e.box])).toEqual([[30, null], [20, [0, 0, 1000, 10]]]);
        expect([r.writtenTotal, r.writtenCount]).toEqual([50, 2]);
    });

    test('rotation and the JSON text', () => {
        expect([normaliseRotation(90), normaliseRotation(-90), normaliseRotation(361), normaliseRotation('x')]).toEqual([90, 270, 0, 0]);
        expect(parseModelJson('```json\n{"weights":[]}\n```')).toEqual({ weights: [] });
        expect(() => parseModelJson('[1]')).toThrow();
    });
});

describe('PW-2 / PW-3: count, total, the sheet check', () => {
    test('total and count against the sheet: a mismatch only warns', () => {
        const ok = reviewSummary([25.5, 24, 94.6], { writtenTotal: 144.1, writtenCount: 3 });
        expect(ok).toMatchObject({ count: 3, total: 144.1, heavy: 0, totalCheck: { ok: true }, countCheck: { ok: true } });
        const off = reviewSummary([25.5, 24, 140], { writtenTotal: 99.5, writtenCount: 4 });
        expect(off).toMatchObject({ count: 3, heavy: 1, totalCheck: { sheet: 99.5, read: 189.5, ok: false }, countCheck: { sheet: 4, read: 3, ok: false } });
        expect(reviewSummary([10]).totalCheck).toBeNull();
    });

    test('boxes follow the photo when it is turned upright; the photo is made smaller, never larger', () => {
        const box = [100, 200, 300, 400];
        expect(rotateBox(box, 0)).toEqual(box);
        expect(rotateBox(box, 90)).toEqual([200, 700, 400, 900]);
        expect(rotateBox(box, 180)).toEqual([700, 600, 900, 800]);
        expect(rotateBox(box, 270)).toEqual([600, 100, 800, 300]);
        expect(fitWithin(4000, 3000)).toEqual({ width: 1600, height: 1200 });
        expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600 });
    });
});

describe('errors: free limit, offline, not set up', () => {
    const sdk429 = (details) => Object.assign(new Error('AI: Error fetching from …: [429 Too Many Requests] Resource has been exhausted (e.g. check quota).'),
        { code: 'fetch-error', customErrorData: { status: 429, errorDetails: details } });
    const quotaFailure = (quotaId) => [{ '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [{ quotaMetric: 'generativelanguage.googleapis.com/generate_content_free_tier_requests', quotaId }] }];

    test('a 429 is the daily limit only when Google names a per-day quota; else it passes within a minute (D-128)', () => {
        const day = sdk429(quotaFailure('GenerateRequestsPerDayPerProjectPerModel-FreeTier'));
        const minute = sdk429(quotaFailure('GenerateRequestsPerMinutePerProjectPerModel-FreeTier'));
        expect(isQuotaError(sdk429())).toBe(true);
        expect(isQuotaError(new Error('RESOURCE_EXHAUSTED'))).toBe(true);
        expect(quotaKind(day)).toBe('day');
        expect(quotaKind(minute)).toBe('minute');
        // Google busy (the bare 429 seen on 17 Dec 2026 with 503s from Gemini the same hour): not "today's limit"
        expect(quotaKind(sdk429())).toBe('minute');
        expect(quotaKind(new Error('timeout'))).toBeNull();
        expect(photoErrorKey(day)).toBe('msg.photo_weights.limit');
        expect(photoErrorKey(minute)).toBe('msg.photo_weights.minute');
        expect(photoErrorKey(sdk429())).toBe('msg.photo_weights.minute');
        expect(photoErrorKey(new Error('x'), { online: false })).toBe('msg.photo_weights.offline');
        expect(photoErrorKey(Object.assign(new Error('enable it'), { code: 'api-not-enabled' }))).toBe('msg.photo_weights.unavailable');
        expect(photoErrorKey(Object.assign(new Error('x'), { customErrorData: { status: 403 } }))).toBe('msg.photo_weights.unavailable');
        expect(photoErrorKey(new Error('timeout'))).toBe('msg.photo_weights.failed');
    });

    test('App Check failures (401, the SDK\'s day-long throttle, attestation) have their own message; "not started" is set-up', () => {
        const throttled = Object.assign(new Error('AI: Error fetching from https://firebasevertexai.googleapis.com/…: AppCheck: Requests throttled due to previous 403 error. Attempts allowed again after 01d:00m:00s (appCheck/throttled). (AI/error)'), { code: 'error' });
        const invalid = Object.assign(new Error('AI: Error fetching from …: [401 ] Firebase App Check token is invalid.'), { customErrorData: { status: 401 } });
        const attest = Object.assign(new Error('[403 ] App attestation failed.'), { customErrorData: { status: 403 } });
        for (const e of [throttled, invalid, attest]) {
            expect(isAppCheckError(e)).toBe(true);
            expect(photoErrorKey(e)).toBe('msg.photo_weights.app_check');
        }
        const notStarted = Object.assign(new Error('App Check not started'), { code: 'app-check' });
        expect(isAppCheckError(notStarted)).toBe(false);
        expect(photoErrorKey(notStarted)).toBe('msg.photo_weights.unavailable');
        expect(isAppCheckError(Object.assign(new Error('cancelled'), { name: 'AbortError' }))).toBe(false);
        expect(TRY_AGAIN_KEYS).toEqual(['msg.photo_weights.minute', 'msg.photo_weights.app_check']);
    });

    test('the Diagnostics report: reason, status, Google\'s reason, the message without links; nothing when offline', () => {
        const err = sdk429([{ reason: 'RATE_LIMIT_EXCEEDED' }]);
        err.message = 'AI: Error fetching from https://firebasevertexai.googleapis.com/v1beta/x: [429 ] Resource has been exhausted';
        expect(photoFailureReport('msg.photo_weights.minute', err)).toEqual({
            line: 'Photo of weights: not read (minute, 429)',
            context: { reason: 'minute', status: 429, code: 'fetch-error', why: 'RATE_LIMIT_EXCEEDED', message: 'AI: Error fetching from <url> [429 ] Resource has been exhausted' }
        });
        expect(photoFailureReport('msg.photo_weights.failed', Object.assign(new Error('cancelled'), { name: 'AbortError' })).line).toBe('Photo of weights: not read (timeout)');
        expect(photoFailureReport('msg.photo_weights.offline', new Error('x'))).toBeNull();
    });
    test('Gemini busy (500 high demand / 503 UNAVAILABLE) is retried; the limit, other 4xx and a cancel are not', () => {
        const sdk = (status, msg) => Object.assign(new Error(`AI: Error fetching from …: [${status} ] ${msg}`), { code: 'fetch-error', customErrorData: { status } });
        expect(isOverloadError(sdk(500, 'This model is currently experiencing high demand.'))).toBe(true);
        expect(isOverloadError(sdk(503, 'UNAVAILABLE'))).toBe(true);
        expect(isOverloadError(new Error('The model is overloaded. UNAVAILABLE'))).toBe(true);
        expect(isOverloadError(sdk(429, 'Resource has been exhausted'))).toBe(false);
        expect(isOverloadError(sdk(400, 'UNAVAILABLE in the text'))).toBe(false);
        expect(isOverloadError(sdk(403, 'App attestation failed'))).toBe(false);
        expect(isOverloadError(Object.assign(new Error('cancelled'), { name: 'AbortError' }))).toBe(false);
        expect(isOverloadError(new Error('timeout'))).toBe(false);
    });
});

describe('readWeightsPhoto (Firebase AI Logic, mocked)', () => {
    const fakeSdk = (generate) => {
        const calls = {};
        const app = { name: 'photo-weights' };
        const sdk = [
            { getApps: () => [], initializeApp: jest.fn((opts, name) => { calls.init = [opts, name]; return app; }) },
            {
                GoogleAIBackend: function GoogleAIBackend() { this.kind = 'google'; },
                getAI: jest.fn((a, o) => { calls.ai = o; return { app: a }; }),
                getGenerativeModel: jest.fn((ai, params, req) => { calls.model = [params, req]; return { generateContent: generate }; })
            },
            { initializeAppCheck: jest.fn(), ReCaptchaEnterpriseProvider: function P(k) { this.key = k; } }
        ];
        return { sdk, calls };
    };
    beforeEach(() => _resetPhotoWeightsAi());

    test('the app\'s own config, JSON output with the schema, App Check (reCAPTCHA Enterprise, auto refresh) on every call', async () => {
        const generate = jest.fn().mockResolvedValue({ response: { text: () => '{"weights":[],"crossed_out":[]}' } });
        const { sdk, calls } = fakeSdk(generate);
        const startAppCheck = jest.fn().mockResolvedValue({});
        const deps = { loadSdk: async () => sdk, options: () => ({ projectId: 'any-project', apiKey: 'k', appId: 'a' }), win: { APP_CHECK_SITE_KEY: ' site ' }, startAppCheck, model: PHOTO_WEIGHTS_MODEL };
        const out = await readWeightsPhoto(new Blob(['jpeg'], { type: 'image/jpeg' }), { deps });
        expect(out).toEqual({ weights: [], crossed_out: [] });
        expect(calls.init).toEqual([{ projectId: 'any-project', apiKey: 'k', appId: 'a' }, 'photo-weights']);
        expect(calls.ai.backend.kind).toBe('google');
        expect(calls.model[0]).toMatchObject({ model: PHOTO_WEIGHTS_MODEL, generationConfig: { responseMimeType: 'application/json', responseSchema: PHOTO_WEIGHTS_SCHEMA } });
        expect(startAppCheck).toHaveBeenCalled();
        const [checkApp, checkOpts] = sdk[2].initializeAppCheck.mock.calls[0];
        expect(checkApp).toEqual({ name: 'photo-weights' });
        expect(checkOpts.provider).toBeInstanceOf(sdk[2].ReCaptchaEnterpriseProvider);
        expect(checkOpts.provider.key).toBe('site');
        expect(checkOpts.isTokenAutoRefreshEnabled).toBe(true);
        // The standard, auto-refreshed token (D-128), not a limited-use one (a reCAPTCHA check per photo)
        expect(calls.ai.useLimitedUseAppCheckTokens).toBe(false);
        const [parts] = generate.mock.calls[0];
        expect(parts[1].inlineData).toEqual({ mimeType: 'image/jpeg', data: Buffer.from('jpeg').toString('base64') });
    });

    test('AI Logic enforces App Check: no site key, or App Check not started, never calls Gemini', async () => {
        for (const [win, started] of [[{}, {}], [{ APP_CHECK_SITE_KEY: 'site' }, null]]) {
            _resetPhotoWeightsAi();
            const generate = jest.fn();
            const { sdk } = fakeSdk(generate);
            const deps = { loadSdk: async () => sdk, options: () => ({}), win, startAppCheck: jest.fn().mockResolvedValue(started), model: 'm' };
            const err = await readWeightsPhoto(new Blob(['x']), { deps }).catch((e) => e);
            expect(err).toMatchObject({ code: 'app-check' });
            expect(photoErrorKey(err)).toBe('msg.photo_weights.unavailable');
            expect(generate).not.toHaveBeenCalled();
        }
    });

    test('a 429 comes back as it is (no retry)', async () => {
        const err = Object.assign(new Error('[429 ] quota'), { customErrorData: { status: 429 } });
        const generate = jest.fn().mockRejectedValue(err);
        const { sdk } = fakeSdk(generate);
        const deps = { loadSdk: async () => sdk, options: () => ({}), win: { APP_CHECK_SITE_KEY: 'site' }, startAppCheck: jest.fn().mockResolvedValue({}), model: 'm' };
        await expect(readWeightsPhoto(new Blob(['x']), { deps })).rejects.toBe(err);
        expect(generate).toHaveBeenCalledTimes(1);
    });

    test('App Check refused (D-128): a fresh App Check on a new app and one more try at once; the old app is dropped', async () => {
        // What the SDK throws for a whole day after one 403 from the token exchange (reproduced on bahi-happa-dev)
        const throttled = () => Object.assign(new Error('AI: Error fetching from …: AppCheck: Requests throttled due to previous 403 error. Attempts allowed again after 01d:00m:00s (appCheck/throttled). (AI/error)'), { code: 'error' });
        const generate = jest.fn().mockRejectedValueOnce(throttled()).mockResolvedValue({ response: { text: () => '{"weights":[],"crossed_out":[]}' } });
        const { sdk } = fakeSdk(generate);
        sdk[0].initializeApp = jest.fn((opts, name) => ({ name }));
        sdk[0].deleteApp = jest.fn().mockResolvedValue(undefined);
        const deps = { loadSdk: async () => sdk, options: () => ({}), win: { APP_CHECK_SITE_KEY: 'site' }, startAppCheck: jest.fn().mockResolvedValue({}), model: 'm', retryDelays: [0, 0] };
        const onRetry = jest.fn();
        await expect(readWeightsPhoto(new Blob(['x']), { deps, onRetry })).resolves.toEqual({ weights: [], crossed_out: [] });
        expect(generate).toHaveBeenCalledTimes(2);
        expect(sdk[0].initializeApp.mock.calls.map(c => c[1])).toEqual(['photo-weights', 'photo-weights-1']);
        expect(sdk[2].initializeAppCheck).toHaveBeenCalledTimes(2);
        expect(sdk[0].deleteApp).toHaveBeenCalledWith({ name: 'photo-weights' });
        expect(onRetry).not.toHaveBeenCalled();

        // The next photo uses the fresh app; failing twice comes back (no third try) and the photo after starts afresh again
        generate.mockReset().mockRejectedValue(throttled());
        await expect(readWeightsPhoto(new Blob(['x']), { deps })).rejects.toMatchObject({ code: 'error' });
        expect(generate).toHaveBeenCalledTimes(2);
        expect(sdk[0].initializeApp.mock.calls.map(c => c[1])).toEqual(['photo-weights', 'photo-weights-1', 'photo-weights-2']);
        generate.mockReset().mockResolvedValue({ response: { text: () => '{"weights":[],"crossed_out":[]}' } });
        await readWeightsPhoto(new Blob(['x']), { deps });
        expect(sdk[0].initializeApp.mock.calls.map(c => c[1]).pop()).toBe('photo-weights-3');
    });

    test('cancelled before the upload: generateContent is never called (no free quota used)', async () => {
        const generate = jest.fn();
        const { sdk } = fakeSdk(generate);
        const ctrl = new AbortController();
        const deps = { loadSdk: async () => { ctrl.abort(); return sdk; }, options: () => ({}), win: { APP_CHECK_SITE_KEY: 'site' }, startAppCheck: jest.fn().mockResolvedValue({}), model: 'm' };
        await expect(readWeightsPhoto(new Blob(['x']), { signal: ctrl.signal, deps })).rejects.toMatchObject({ name: 'AbortError' });
        expect(generate).not.toHaveBeenCalled();
    });

    test('the cancel signal goes to the SDK, and a cancel during the request ends the read at once', async () => {
        let finish;
        const generate = jest.fn(() => new Promise((resolve, reject) => { finish = reject; }));
        const { sdk } = fakeSdk(generate);
        const ctrl = new AbortController();
        const deps = { loadSdk: async () => sdk, options: () => ({}), win: { APP_CHECK_SITE_KEY: 'site' }, startAppCheck: jest.fn().mockResolvedValue({}), model: 'm' };
        const reading = readWeightsPhoto(new Blob(['x']), { signal: ctrl.signal, deps });
        for (let i = 0; i < 50 && !generate.mock.calls.length; i++) await new Promise(r => setTimeout(r, 5));
        expect(generate.mock.calls[0][1]).toEqual({ signal: ctrl.signal });
        ctrl.abort();
        await expect(reading).rejects.toMatchObject({ name: 'AbortError' });
        finish(new DOMException('Aborted', 'AbortError'));
    });

    describe('Gemini busy: up to 2 retries after 1.5 s and 4 s', () => {
        const busy = () => Object.assign(new Error('[500 ] This model is currently experiencing high demand.'), { customErrorData: { status: 500 } });
        const ok = { response: { text: () => '{"weights":[],"crossed_out":[]}' } };
        const depsFor = (generate, extra = {}) => ({ loadSdk: async () => fakeSdk(generate).sdk, options: () => ({}), win: { APP_CHECK_SITE_KEY: 'site' }, startAppCheck: jest.fn().mockResolvedValue({}), model: 'm', ...extra });
        // Real timers only: the 1.5 s / 4 s waits are caught (not run) so the test decides when they end.
        const until = async (cond) => {
            for (let i = 0; i < 500 && !cond(); i++) await new Promise((r) => setTimeout(r, 0));
            expect(cond()).toBe(true);
        };
        const holdLongTimers = () => {
            const held = [];
            const real = global.setTimeout;
            jest.spyOn(global, 'setTimeout').mockImplementation((cb, ms, ...args) => {
                if (ms >= 1000) {
                    held.push({ ms, cb });
                    return 0;
                }
                return real(cb, ms, ...args);
            });
            return held;
        };
        afterEach(() => jest.restoreAllMocks());

        test('busy twice, then read: waits 1.5 s and 4 s, says so each time, sends the same photo', async () => {
            const held = holdLongTimers();
            const generate = jest.fn().mockRejectedValueOnce(busy()).mockRejectedValueOnce(busy()).mockResolvedValue(ok);
            const onRetry = jest.fn();
            const reading = readWeightsPhoto(new Blob(['jpeg'], { type: 'image/jpeg' }), { deps: depsFor(generate), onRetry });
            await until(() => held.length === 1);
            expect(held[0].ms).toBe(1500);
            expect(generate).toHaveBeenCalledTimes(1);
            expect(onRetry).toHaveBeenLastCalledWith(1);
            held[0].cb();
            await until(() => held.length === 2);
            expect(held[1].ms).toBe(4000);
            expect(generate).toHaveBeenCalledTimes(2);
            expect(onRetry).toHaveBeenLastCalledWith(2);
            held[1].cb();
            await expect(reading).resolves.toEqual({ weights: [], crossed_out: [] });
            expect(generate).toHaveBeenCalledTimes(3);
            expect(generate.mock.calls[2][0][1]).toEqual(generate.mock.calls[0][0][1]);
        });

        test('still busy after 2 retries: the last error comes back (3 calls in all)', async () => {
            const err = busy();
            const generate = jest.fn().mockRejectedValueOnce(busy()).mockRejectedValueOnce(busy()).mockRejectedValue(err);
            const onRetry = jest.fn();
            await expect(readWeightsPhoto(new Blob(['x']), { deps: depsFor(generate, { retryDelays: [0, 0] }), onRetry })).rejects.toBe(err);
            expect(generate).toHaveBeenCalledTimes(3);
            expect(onRetry).toHaveBeenCalledTimes(2);
            expect(photoErrorKey(err)).toBe('msg.photo_weights.failed');
        });

        test('a 400 or 403 is never retried', async () => {
            for (const status of [400, 403]) {
                _resetPhotoWeightsAi();
                const err = Object.assign(new Error(`[${status} ] UNAVAILABLE`), { customErrorData: { status } });
                const generate = jest.fn().mockRejectedValue(err);
                const onRetry = jest.fn();
                await expect(readWeightsPhoto(new Blob(['x']), { deps: depsFor(generate, { retryDelays: [0, 0] }), onRetry })).rejects.toBe(err);
                expect(generate).toHaveBeenCalledTimes(1);
                expect(onRetry).not.toHaveBeenCalled();
            }
        });

        test('Cancel (or the timeout) while waiting to retry: stops at once, nothing more is uploaded', async () => {
            const held = holdLongTimers();
            const generate = jest.fn().mockRejectedValue(busy());
            const ctrl = new AbortController();
            const reading = readWeightsPhoto(new Blob(['x']), { signal: ctrl.signal, deps: depsFor(generate) });
            const caught = reading.catch((e) => e);
            await until(() => held.length === 1);
            ctrl.abort();
            expect(await caught).toMatchObject({ name: 'AbortError' });
            held[0].cb();
            await new Promise((r) => setTimeout(r, 0));
            expect(generate).toHaveBeenCalledTimes(1);
        });
    });
});

const DOM = `
  <input type="checkbox" id="settingPhotoWeights"><p id="photoWeightsOwnerOnly" hidden></p><p id="photoWeightsNeedsSetup" hidden></p>
  <div id="purchaseSection">
    <select id="billItem"><option value="0">Rice</option></select>
    <input id="billRate"><input id="newWeight"><div id="weightsDisplay"></div>
    <span id="totalWeights"></span><span id="totalPackets"></span>
    <button data-photo-weights id="photoWeightsPurchase" hidden></button>
    <input type="file" id="photoWeightsInput" hidden>
    <table id="billTable"><tbody></tbody></table>
  </div>`;

const tick = () => new Promise(r => setTimeout(r, 0));
const sheet = () => document.getElementById('photoWeightsSheet');

describe('who sees it: the owner switch, every role, devices that can take a photo', () => {
    beforeEach(() => {
        document.body.innerHTML = DOM;
        window.APP_CHECK_SITE_KEY = 'site-key';
        jest.spyOn(UIManager, 'showToast').mockImplementation(() => {});
        PhotoWeights.setShared(undefined);
    });

    afterEach(() => {
        delete window.APP_CHECK_SITE_KEY;
        delete window.Capacitor;
    });

    test('no App Check key on this build: no button, and Settings says why', () => {
        AppState.userRole = 'owner';
        delete window.APP_CHECK_SITE_KEY;
        PhotoWeights.setShared({ enabled: true });
        expect(document.getElementById('photoWeightsPurchase').hidden).toBe(true);
        expect(document.getElementById('photoWeightsNeedsSetup').hidden).toBe(false);
        window.APP_CHECK_SITE_KEY = 'site-key';
        PhotoWeights.apply();
        expect(document.getElementById('photoWeightsPurchase').hidden).toBe(false);
        expect(document.getElementById('photoWeightsNeedsSetup').hidden).toBe(true);
    });

    test.each([['web', false], ['Android app', true]])('%s: the tap offers Camera (capture input) or Gallery (an input without capture)', (_, native) => {
        if (native) window.Capacitor = { isNativePlatform: () => true };
        PhotoWeights.setShared({ enabled: true });
        const camera = jest.spyOn(document.getElementById('photoWeightsInput'), 'click').mockImplementation(() => {});
        const clicks = jest.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {});
        const choose = () => document.getElementById('photoWeightsSource');
        expect(PhotoWeights.pick('purchase')).toBe(true);
        expect([...choose().querySelectorAll('.pw-sources [data-source]')].map(b => b.textContent)).toEqual(['Camera', 'Gallery']);
        choose().querySelector('[data-source="gallery"]').click();
        expect(choose()).toBeNull();
        const picker = document.getElementById('photoWeightsInputGallery');
        expect(picker.type).toBe('file');
        expect(picker.accept).toBe('image/*');
        expect(picker.hasAttribute('capture')).toBe(false);
        expect(clicks.mock.contexts).toContain(picker);
        expect(camera).not.toHaveBeenCalled();

        PhotoWeights.pick('purchase');
        choose().querySelector('[data-source="camera"]').click();
        expect(camera).toHaveBeenCalledTimes(1);

        PhotoWeights.pick('purchase');
        choose().querySelector('[data-dismiss]').click();
        expect(choose()).toBeNull();
        expect(camera).toHaveBeenCalledTimes(1);
        clicks.mockRestore();
    });

    test('on by default (D-088): unset shows the button', () => {
        AppState.userRole = 'owner';
        PhotoWeights.apply();
        expect(document.getElementById('photoWeightsPurchase').hidden).toBe(false);
        expect(document.getElementById('settingPhotoWeights').checked).toBe(true);
    });

    test('switched off: the button stays hidden and a tap opens nothing', () => {
        AppState.userRole = 'owner';
        PhotoWeights.setShared({ enabled: false });
        expect(document.getElementById('photoWeightsPurchase').hidden).toBe(true);
        const click = jest.spyOn(document.getElementById('photoWeightsInput'), 'click');
        expect(PhotoWeights.pick('purchase')).toBe(false);
        expect(click).not.toHaveBeenCalled();
    });

    test.each(['owner', 'manager', 'staff'])('on: %s sees the button and the camera opens', (role) => {
        AppState.userRole = role;
        PhotoWeights.setShared({ enabled: true });
        PhotoWeights.apply();
        expect(document.getElementById('photoWeightsPurchase').hidden).toBe(false);
        expect(document.getElementById('settingPhotoWeights').disabled).toBe(role !== 'owner');
        expect(document.getElementById('photoWeightsOwnerOnly').hidden).toBe(role === 'owner');
        const click = jest.spyOn(document.getElementById('photoWeightsInput'), 'click').mockImplementation(() => {});
        expect(PhotoWeights.pick('purchase')).toBe(true);
        document.querySelector('#photoWeightsSource [data-source="camera"]').click();
        expect(click).toHaveBeenCalled();
    });

    test('no file input on this device: hidden', () => {
        // A browser that does not know type="file" keeps the input a text box
        const doc = { createElement: () => Object.defineProperty({}, 'type', { get: () => 'text', set: () => {} }) };
        expect(canPickPhoto(doc)).toBe(false);
        expect(canPickPhoto()).toBe(true);
    });

    test('offline: says so and puts the cursor in the weight box, no camera', () => {
        PhotoWeights.setShared({ enabled: true });
        const online = jest.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
        const click = jest.spyOn(document.getElementById('photoWeightsInput'), 'click');
        expect(PhotoWeights.pick('purchase')).toBe(false);
        expect(click).not.toHaveBeenCalled();
        expect(UIManager.showToast.mock.calls[0][0]).toBe('No internet. Please type the weights.');
        expect(document.activeElement.id).toBe('newWeight');
        online.mockRestore();
    });

    test('the switch: only the owner saves it, for every phone; a manager cannot; start-up without it is on, an explicit off stays off', async () => {
        const save = jest.spyOn(FirebaseService, 'savePhotoWeightsSettings').mockResolvedValue(undefined);
        jest.spyOn(AuditService, 'note').mockImplementation(() => {});
        AppState.userRole = 'manager';
        await expect(SettingsManager.savePhotoWeights(false)).resolves.toBe(false);
        expect(save).not.toHaveBeenCalled();
        expect(PhotoWeights.shared()).toEqual({ enabled: true });

        AppState.userRole = 'owner';
        await expect(SettingsManager.savePhotoWeights(true)).resolves.toBe(true);
        expect(save).toHaveBeenCalledWith({ enabled: true });
        expect(document.getElementById('photoWeightsPurchase').hidden).toBe(false);

        save.mockRejectedValueOnce(new Error('offline'));
        await expect(SettingsManager.savePhotoWeights(false)).resolves.toBe(false);
        expect(PhotoWeights.shared()).toEqual({ enabled: true });

        AppState.userRole = 'staff';
        await SettingsManager.applySharedSettings({ laborRate: 6 });
        expect(PhotoWeights.shared()).toEqual({ enabled: true });
        await SettingsManager.applySharedSettings({ laborRate: 6, photoWeights: { enabled: false } });
        expect(PhotoWeights.shared()).toEqual({ enabled: false });
        expect(document.getElementById('photoWeightsPurchase').hidden).toBe(true);
    });
});

describe('check sheet', () => {
    const prepare = {
        load: async () => ({ width: 2000, height: 1000 }),
        askCrop: async () => ({ box: [0, 0, 1, 1], rotation: 0 }),
        crop: async () => ({ canvas: document.createElement('canvas'), blob: new Blob(['jpeg'], { type: 'image/jpeg' }) })
    };
    const answer = (raw) => ({ ...prepare, read: jest.fn().mockResolvedValue(raw) });

    beforeEach(() => {
        setLang('en');
        document.body.innerHTML = DOM;
        jest.spyOn(UIManager, 'showToast').mockImplementation(() => {});
        jest.spyOn(UIManager, 'hapticFeedback').mockImplementation(() => {});
        AppState.items = [{ id: 'r', name: 'Rice', rates: [30] }];
        AppState.settings = { ...(AppState.settings || {}), showHindi: false };
        BillingManager.init();
        PurchaseManager.setWeights([]);
        PurchaseManager.setBillItems([]);
        PhotoWeightsFlow.open = null;
    });

    test('shows the weights in order with a numbered box each; Add fills the chips only, never a line or a save', async () => {
        PurchaseManager.setWeights([30]);
        const save = jest.spyOn(BillingManager, 'saveBillToHistory');
        const addToBill = jest.spyOn(PurchaseManager, 'addToBill');
        const done = PhotoWeightsFlow.read(new Blob(['x']), 'purchase', answer({ ...SAMPLE, rotation_degrees: 0 }));
        await tick();
        const inputs = [...sheet().querySelectorAll('.pw-row input')];
        expect(inputs.map(i => i.value)).toEqual(['25.5', '24', '94.6', '25.3', '38']);
        expect(sheet().querySelectorAll('.pw-box').length).toBe(5);
        expect(sheet().querySelector('.pw-crossed').textContent).toContain('51');
        expect(sheet().querySelector('.pw-summary').textContent).toBe('5 bags · 207.4 kg');
        expect(sheet().textContent).toContain('These go with the 1 weight already entered.');

        sheet().querySelector('.pw-row:nth-child(2) .btn-icon').click();
        const add = sheet().querySelector('.pw-add');
        expect(add.textContent).toBe('Add 4 weights');
        add.click();
        await expect(done).resolves.toBe(true);
        expect(PurchaseManager.getWeights()).toEqual([30, 25.5, 94.6, 25.3, 38]);
        expect(PurchaseManager.getBillItems()).toEqual([]);
        expect(addToBill).not.toHaveBeenCalled();
        expect(save).not.toHaveBeenCalled();
        expect(sheet()).toBeNull();
    });

    test('a weight over 100 kg is asked like a typed one; Fix keeps the sheet open and adds nothing', async () => {
        const done = PhotoWeightsFlow.read(new Blob(['x']), 'purchase', answer({ weights: [entry(48.5, '48.5', 1, 1), entry(485, '485', 1, 2)], crossed_out: [] }));
        await tick();
        expect(sheet().querySelector('.pw-row:nth-child(2) .tag.neg').textContent).toBe('Over 100 kg');
        sheet().querySelector('.pw-add').click();
        await tick();
        document.querySelector('.bag-check-dialog [data-choice="fix"]').click();
        await tick();
        expect(PurchaseManager.getWeights()).toEqual([]);
        expect(document.activeElement.id).toBe('pwWeight1');

        sheet().querySelector('.pw-add').click();
        await tick();
        document.querySelector('.bag-check-dialog [data-choice="confirm"]').click();
        await expect(done).resolves.toBe(true);
        expect(PurchaseManager.getWeights()).toEqual([48.5, 485]);
    });

    test('a crossed-out weight is left out unless put back; an edited weight is used as typed', async () => {
        const done = PhotoWeightsFlow.read(new Blob(['x']), 'purchase', answer({ weights: [entry(20, '20', 1, 1)], crossed_out: [entry(51, '51', 1, 2)] }));
        await tick();
        const input = sheet().querySelector('#pwWeight0');
        input.value = '21-5';
        input.dispatchEvent(new Event('input'));
        sheet().querySelector('.pw-crossed .btn').click();
        expect(sheet().querySelector('.pw-summary').textContent).toBe('2 bags · 72.5 kg');
        sheet().querySelector('.pw-add').click();
        await expect(done).resolves.toBe(true);
        expect(PurchaseManager.getWeights()).toEqual([21.5, 51]);
    });

    test('the sheet\'s written total is checked', async () => {
        PhotoWeightsFlow.read(new Blob(['x']), 'purchase', answer({ weights: [entry(20, '20', 1, 1), entry(30, '30', 1, 2)], crossed_out: [], written_total: 60, written_count: 2 }));
        await tick();
        expect(sheet().querySelector('.pw-checks').textContent).toContain('The sheet says 60 kg in total, but these add up to 50 kg.');
        expect(sheet().querySelector('.pw-checks').textContent).toContain('Bags on the sheet: 2 — matches.');
    });

    test('free limit used up for today: a clear message, typing stays open, no retry', async () => {
        const day = [{ violations: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier' }] }];
        const read = jest.fn().mockRejectedValue(Object.assign(new Error('quota'), { customErrorData: { status: 429, errorDetails: day } }));
        const done = PhotoWeightsFlow.read(new Blob(['x']), 'purchase', { ...prepare, read });
        await tick();
        expect(sheet().querySelector('[data-photo-error]').textContent).toBe('Photo reading limit reached for today — please type the weights.');
        expect(sheet().querySelector('[data-photo-again]')).toBeNull();
        expect(read).toHaveBeenCalledTimes(1);
        sheet().querySelector('.btn-primary').click();
        await expect(done).resolves.toBe(false);
        expect(document.activeElement.id).toBe('newWeight');
    });

    test('a per-minute limit or an App Check failure: its own message, Try again sends the same crop, and Diagnostics gets a report (D-128)', async () => {
        const report = jest.spyOn(TelemetryService, 'logWarning').mockImplementation(() => {});
        const refused = Object.assign(new Error('AI: [401 ] Firebase App Check token is invalid.'), { customErrorData: { status: 401 } });
        const busy = Object.assign(new Error('[429 ] Resource has been exhausted'), { customErrorData: { status: 429 } });
        const blob = new Blob(['jpeg'], { type: 'image/jpeg' });
        const read = jest.fn().mockRejectedValueOnce(refused).mockRejectedValueOnce(busy).mockResolvedValue({ weights: [entry(20, '20', 1, 1)], crossed_out: [] });
        const done = PhotoWeightsFlow.read(new Blob(['x']), 'purchase', { ...prepare, crop: async () => ({ canvas: document.createElement('canvas'), blob }), read });
        await tick();
        expect(sheet().querySelector('[data-photo-error]').textContent).toBe("Google couldn't check this app just now. Tap Try again, or type the weights.");
        await tick();
        expect(report).toHaveBeenLastCalledWith('Photo of weights: not read (app-check, 401)', expect.objectContaining({ reason: 'app-check', status: 401 }));

        sheet().querySelector('[data-photo-again]').click();
        await tick();
        expect(sheet().querySelector('[data-photo-error]').textContent).toBe('Too many requests to Google just now. Wait a minute, then tap Try again — or type the weights.');
        sheet().querySelector('[data-photo-again]').click();
        await tick();
        expect(read).toHaveBeenCalledTimes(3);
        expect(read.mock.calls.every(c => c[0] === blob)).toBe(true);
        expect(sheet().querySelector('#pwWeight0').value).toBe('20');
        sheet().querySelector('.pw-add').click();
        await expect(done).resolves.toBe(true);
        report.mockRestore();
    });

    test('Gemini busy: "Busy, trying again…" while it retries by itself, then the weights', async () => {
        let go;
        const read = jest.fn((blob, opts) => new Promise((resolve) => {
            opts.onRetry(1);
            go = () => resolve({ weights: [entry(20, '20', 1, 1)], crossed_out: [] });
        }));
        const done = PhotoWeightsFlow.read(new Blob(['x']), 'purchase', { ...prepare, read });
        await tick();
        const status = sheet().querySelector('.pw-status');
        expect(status.textContent).toBe('Busy, trying again…');
        expect(status.getAttribute('role')).toBe('status');
        go();
        await tick();
        expect(sheet().querySelector('#pwWeight0').value).toBe('20');
        sheet().querySelector('.pw-add').click();
        await expect(done).resolves.toBe(true);
    });

    test('offline when the photo comes back: nothing is sent', async () => {
        const online = jest.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
        const read = jest.fn();
        PhotoWeightsFlow.read(new Blob(['x']), 'purchase', { ...prepare, read });
        await tick();
        expect(sheet().querySelector('[data-photo-error]').dataset.photoError).toBe('msg.photo_weights.offline');
        expect(read).not.toHaveBeenCalled();
        online.mockRestore();
    });

    test('Cancel while reading: the sheet closes, nothing is added and the abort shows no error', async () => {
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
        let signal;
        const read = jest.fn((blob, opts) => new Promise((resolve, reject) => {
            signal = opts.signal;
            opts.signal.addEventListener('abort', () => reject(Object.assign(new Error('cancelled'), { name: 'AbortError' })));
        }));
        const done = PhotoWeightsFlow.read(new Blob(['x']), 'purchase', { ...prepare, read });
        await tick();
        sheet().querySelector('[data-dismiss]').click();
        await expect(done).resolves.toBe(false);
        await tick();
        expect(signal.aborted).toBe(true);
        expect(sheet()).toBeNull();
        expect(warn).not.toHaveBeenCalled();
        expect(PurchaseManager.getWeights()).toEqual([]);
    });

    test('while the bill is saving nothing is added', async () => {
        const busy = jest.spyOn(Helpers, 'isBusy').mockReturnValue(true);
        PhotoWeightsFlow.read(new Blob(['x']), 'purchase', answer({ weights: [entry(20, '20', 1, 1)], crossed_out: [] }));
        await tick();
        sheet().querySelector('.pw-add').click();
        await tick();
        expect(PurchaseManager.getWeights()).toEqual([]);
        expect(busy).toHaveBeenCalledWith('purchase');
    });
});

describe('PW-4: crop box maths', () => {
    const near = (a, b) => a.forEach((n, i) => expect(n).toBeCloseTo(b[i], 6));

    test('box → pixels on the photo as loaded, for every turn', () => {
        // 2000 × 1000 photo; the box is the top-left quarter of the photo as shown
        const box = [0, 0, 0.5, 0.5];
        expect(cropRegion(box, 0, 2000, 1000)).toEqual({ sx: 0, sy: 0, sw: 1000, sh: 500 });
        // Turned 90° clockwise the shown top-left is the loaded bottom-left
        expect(cropRegion(box, 90, 2000, 1000)).toEqual({ sx: 0, sy: 500, sw: 1000, sh: 500 });
        expect(cropRegion(box, 180, 2000, 1000)).toEqual({ sx: 1000, sy: 500, sw: 1000, sh: 500 });
        expect(cropRegion(box, 270, 2000, 1000)).toEqual({ sx: 1000, sy: 0, sw: 1000, sh: 500 });
        expect(cropRegion([0.1, 0.2, 0.4, 0.9], 0, 2000, 1000)).toEqual({ sx: 200, sy: 200, sw: 600, sh: 700 });
    });

    test('turning keeps the same part chosen; four turns are no turn', () => {
        const box = [0.1, 0.2, 0.4, 0.9];
        const once = turnCropBox(box);
        near(once, [0.1, 0.1, 0.8, 0.4]);
        expect(cropRegion(once, 90, 2000, 1000)).toEqual(cropRegion(box, 0, 2000, 1000));
        near(turnCropBox(turnCropBox(turnCropBox(once))), box);
    });

    test('the picture sent: turned size, long side at most 1600 px', () => {
        expect(croppedSize({ sw: 2000, sh: 1000 }, 0)).toEqual({ width: 1600, height: 800 });
        expect(croppedSize({ sw: 2000, sh: 1000 }, 90)).toEqual({ width: 800, height: 1600 });
        expect(croppedSize({ sw: 400, sh: 300 }, 270)).toEqual({ width: 300, height: 400 });
    });

    test('drag: move stays inside, a corner never passes the other one, junk is the whole photo', () => {
        near(dragCropBox([0.2, 0.2, 0.6, 0.6], 'move', 0.9, -0.5), [0.6, 0, 1, 0.4]);
        near(dragCropBox([0.2, 0.2, 0.6, 0.6], 'se', 0.1, 0.2), [0.2, 0.2, 0.7, 0.8]);
        near(dragCropBox([0.2, 0.2, 0.6, 0.6], 'nw', 0.9, 0.9), [0.52, 0.52, 0.6, 0.6]);
        near(dragCropBox([0.2, 0.2, 0.6, 0.6], 'ne', 1, -1), [0.2, 0, 1, 0.6]);
        expect(clampCropBox('x')).toEqual([0, 0, 1, 1]);
        near(clampCropBox([0.99, 0.5, 0.995, 0.5]), [0.92, 0.5, 1, 0.58]);
    });

    test('cropPhoto draws only the chosen region, turned, and sends the canvas JPEG (no file, no EXIF)', async () => {
        const calls = [];
        const ctx = { translate: (...a) => calls.push(['translate', ...a]), rotate: (a) => calls.push(['rotate', a]), drawImage: (...a) => calls.push(['draw', ...a.slice(1)]) };
        const jpeg = new Blob(['jpeg'], { type: 'image/jpeg' });
        const canvas = { getContext: () => ctx, toBlob: (cb, type) => { calls.push(['blob', type]); cb(jpeg); } };
        const source = { width: 2000, height: 1000 };
        const out = await cropPhoto(source, [0, 0, 0.5, 0.5], 90, () => canvas);
        expect(out).toEqual({ canvas, blob: jpeg });
        expect([canvas.width, canvas.height]).toEqual([500, 1000]);
        expect(calls).toEqual([
            ['translate', 250, 500], ['rotate', Math.PI / 2], ['draw', 0, 500, 1000, 500, -500, -250, 1000, 500], ['blob', 'image/jpeg']
        ]);
    });
});

describe('crop step and the photo under the weights', () => {
    beforeEach(() => {
        setLang('en');
        document.body.innerHTML = DOM;
        localStorage.clear();
        jest.spyOn(UIManager, 'showToast').mockImplementation(() => {});
        AppState.items = [{ id: 'r', name: 'Rice', rates: [30] }];
        BillingManager.init();
        PurchaseManager.setWeights([]);
        PhotoWeightsFlow.open = null;
    });

    test('Use: only the cropped picture is read, never the photo file; the box is kept for next time', async () => {
        const file = new Blob(['original with EXIF'], { type: 'image/jpeg' });
        const source = { width: 2000, height: 1000 };
        const cropped = new Blob(['cropped'], { type: 'image/jpeg' });
        const crop = jest.fn(async () => ({ canvas: document.createElement('canvas'), blob: cropped }));
        const read = jest.fn().mockResolvedValue({ weights: [entry(20, '20', 1, 1)], crossed_out: [] });
        const askCrop = jest.fn(async () => ({ box: [0.1, 0.2, 0.6, 0.7], rotation: 90 }));
        const done = PhotoWeightsFlow.read(file, 'purchase', { load: async () => source, askCrop, crop, read });
        await tick();
        expect(crop).toHaveBeenCalledWith(source, [0.1, 0.2, 0.6, 0.7], 90);
        expect(read).toHaveBeenCalledTimes(1);
        expect(read.mock.calls[0][0]).toBe(cropped);
        expect(savedCrop()).toEqual({ box: [0.1, 0.2, 0.6, 0.7], rotation: 90 });
        sheet().querySelector('.pw-add').click();
        await expect(done).resolves.toBe(true);
    });

    test('the crop step starts from this device\'s last box; Turn turns the box with the photo; Use hands it on', async () => {
        localStorage.setItem('happa.photoWeights.crop', JSON.stringify({ box: [0.1, 0.2, 0.4, 0.9], rotation: 0 }));
        const crop = jest.fn(async () => ({ canvas: document.createElement('canvas'), blob: new Blob(['c']) }));
        const read = jest.fn().mockResolvedValue({ weights: [entry(20, '20', 1, 1)], crossed_out: [] });
        PhotoWeightsFlow.read(new Blob(['x']), 'purchase', { load: async () => ({ width: 2000, height: 1000 }), crop, read });
        await tick();
        expect(sheet().querySelector('.dialog-title').textContent).toBe('Crop');
        const box = sheet().querySelector('.pw-crop-sel');
        expect(box.style.getPropertyValue('--pw-left')).toBe('10%');
        expect(box.querySelectorAll('[data-handle]').length).toBe(4);
        expect([...sheet().querySelectorAll('.dialog-actions button:not([hidden])')].map(b => b.textContent || b.getAttribute('aria-label')))
            .toEqual(['Retake', 'Turn 90°', 'Use']);
        sheet().querySelector('.pw-turn').click();
        sheet().querySelector('.pw-use').click();
        await tick();
        expect(crop.mock.calls[0][2]).toBe(90);
        crop.mock.calls[0][1].forEach((n, i) => expect(n).toBeCloseTo([0.1, 0.1, 0.8, 0.4][i], 6));
        expect(read).toHaveBeenCalledTimes(1);
    });

    test('closing the crop step reads nothing', async () => {
        const read = jest.fn();
        const done = PhotoWeightsFlow.read(new Blob(['x']), 'purchase', { load: async () => ({ width: 10, height: 10 }), read });
        await tick();
        sheet().querySelector('[data-dismiss]').click();
        await expect(done).resolves.toBe(false);
        expect(read).not.toHaveBeenCalled();
    });

    test('after a result the photo is collapsed to a thumbnail row; "Photo" opens and closes it', async () => {
        PhotoWeightsFlow.read(new Blob(['x']), 'purchase', {
            load: async () => ({ width: 10, height: 10 }),
            askCrop: async () => ({ box: [0, 0, 1, 1], rotation: 0 }),
            crop: async () => ({ canvas: document.createElement('canvas'), blob: new Blob(['c']) }),
            read: jest.fn().mockResolvedValue({ weights: [entry(20, '20', 1, 1)], crossed_out: [] })
        });
        await tick();
        const wrap = sheet().querySelector('.pw-photo-wrap');
        const toggle = wrap.querySelector('.pw-photo-open');
        expect(wrap.classList.contains('is-open')).toBe(false);
        expect(toggle.getAttribute('aria-expanded')).toBe('false');
        expect(toggle.textContent).toBe('Photo');
        expect(sheet().querySelector('.dialog-body').firstElementChild).toBe(wrap);
        expect(sheet().querySelector('#pwWeight0').value).toBe('20');
        toggle.click();
        expect(wrap.classList.contains('is-open')).toBe(true);
        expect(toggle.getAttribute('aria-expanded')).toBe('true');
        toggle.click();
        expect(wrap.classList.contains('is-open')).toBe(false);
        wrap.querySelector('.pw-photo').click();
        expect(wrap.classList.contains('is-open')).toBe(true);
    });
});
