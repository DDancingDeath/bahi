/**
 * Ask's mic and speaker (D-067). A spoken question is recorded as a short clip, written down by Gemini
 * (the clip is sent once, never kept) and scrubbed of contact info before it is shown or asked; its
 * answer is said aloud. Gemini's checked spoken summary is said with Gemini's voice; Read answers aloud
 * drives the automatic reading of typed questions (off until switched on); Listen makes the sound once and replays it; Stop, a new question, leaving Ask and
 * sign-out stop it; a sound that arrives late is never played; only the grounded, scrubbed summary is
 * ever sent to the voice; voice calls (hearing a question, saying an answer) have their own daily allowance.
 */
import { shouldSpeak, speakerOn, spokenText, SPEAKER_KEY } from '../utils/ask-speech.js';
import { AskManager } from '../modules/ask.js';
import { AppState } from '../utils/state.js';
import { FirebaseService } from '../firebase/firestore-service.js';
import { CashManagementManager } from '../modules/cash-management.js';
import { AskAiSetting } from '../ui/ask-ai-setting.js';
import { _resetAskService } from '../services/ask.js';
import { DAILY_VOICE_CAP } from '../utils/ask-ai-gate.js';
import { cleanTranscript } from '../utils/ask-ai.js';
import { downsample, encodeWav, stopReason } from '../utils/wav.js';
import { micErrorKey } from '../utils/ask-mic.js';
import en from '../i18n/en.js';
import hi from '../i18n/hi.js';

const mockMic = { supported: true, next: null };
jest.mock('../services/ask-voice.js', () => {
    const actual = jest.requireActual('../services/ask-voice.js');
    return { ...actual, micSupported: () => mockMic.supported, record: jest.fn(opts => mockMic.next(opts)) };
});

jest.mock('../utils/lazy-scripts.js', () => ({ ensureXLSX: jest.fn(async () => {}), ensureXLSXWriter: jest.fn(async () => {}) }));

const NOW = new Date(2026, 9, 21, 15);
const TODAY = '2026-10-21';
const reply = (bullets, spoken = '') => ({ calls: [], text: JSON.stringify({ bullets, links: [], spoken }) });
const sales = () => [{ calls: [{ name: 'todayTotal', args: { what: 'sales' } }] }, (c) => {
    const r = c.filter(x => x.parts?.some(p => p.functionResponse)).slice(-1)[0].parts[0].functionResponse.response;
    return reply([`Sales today are ${r.amount}.`], `Sales today are ${r.amount}. Call Ramu on 9876543210.`);
}];
function scripted(steps) {
    let n = 0;
    return jest.fn(async (contents) => {
        const step = steps[Math.min(n++, steps.length - 1)];
        return typeof step === 'function' ? step(contents) : step;
    });
}

describe('when an answer is said', () => {
    test.each([
        [{ speaker: true }, true],
        [{ speaker: false }, false],
        [{ byVoice: true, speaker: false }, true],
        [{}, false]
    ])('%j → %s', (p, want) => expect(shouldSpeak(p)).toBe(want));
    test('the switch is off until switched on; a summary with nothing checked says the line with no figures', () => {
        expect(speakerOn({ getItem: () => null })).toBe(false);
        expect(speakerOn({ getItem: (k) => (k === SPEAKER_KEY ? '1' : null) })).toBe(true);
        expect(speakerOn({ getItem: () => { throw new Error('blocked'); } })).toBe(false);
        expect(spokenText('', 'The answer is on the screen.')).toBe('The answer is on the screen.');
        expect(spokenText('Sales were ₹5.', 'x')).toBe('Sales were ₹5.');
    });
});

describe('Ask page: speaker', () => {
    let played;
    let saved;
    beforeEach(() => {
        jest.restoreAllMocks();
        jest.useFakeTimers({ now: NOW, doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
        played = [];
        saved = { firebase: window.firebase, key: window.APP_CHECK_SITE_KEY, Audio: window.Audio, url: URL.createObjectURL, revoke: URL.revokeObjectURL };
        window.firebase = { app: () => ({ options: { projectId: 'bahi-happa' } }) };
        window.APP_CHECK_SITE_KEY = 'site-key';
        window.Audio = function FakeAudio(url) {
            this.url = url;
            this.play = jest.fn(async () => { played.push(this); });
            this.pause = jest.fn();
        };
        URL.createObjectURL = jest.fn(() => `blob:${Math.random()}`);
        URL.revokeObjectURL = jest.fn();
        localStorage.clear();
        _resetAskService();
        AskAiSetting.setShared(null);
        AskManager.reset();
        document.body.innerHTML = '<input id="askInput"><button id="askMic" hidden></button><button id="askSubmit"></button><p id="askState" hidden></p><p id="askMicState" hidden></p><p id="askMicHint" hidden></p><button id="askSpeaker" hidden></button><div id="toast"></div>'
            + '<div id="askExamples"></div><div id="askAnswers"></div><p id="askLive"></p>';
        Object.assign(AppState, { currentUser: { uid: 'u1' }, userRole: 'owner', purchaseHistory: [], retailSalesHistory: [], salesHistory: [], expensesHistory: [], items: [], settings: {}, stock: {} });
        CashManagementManager.todaySession = null;
        CashManagementManager.cachedSessions = [];
        jest.spyOn(FirebaseService, 'loadAppSettings').mockResolvedValue({});
        jest.spyOn(FirebaseService, 'loadCashSessionsForDate').mockResolvedValue([]);
        jest.spyOn(FirebaseService, 'getStock').mockResolvedValue({});
        jest.spyOn(FirebaseService, 'isFullHistoryLoaded').mockReturnValue(true);
        AskManager.aiSend = scripted(sales());
        AskManager.aiSpeak = jest.fn(async () => ({ mimeType: 'audio/wav', data: 'UklGRg==' }));
    });
    afterEach(() => {
        jest.useRealTimers();
        Object.assign(window, { firebase: saved.firebase, APP_CHECK_SITE_KEY: saved.key, Audio: saved.Audio });
        URL.createObjectURL = saved.url;
        URL.revokeObjectURL = saved.revoke;
        AskManager.aiSend = null;
        AskManager.aiSpeak = null;
        AskManager.aiTranscribe = null;
        mockMic.supported = true;
    });

    test('the speaker switch shows only where Ask works', () => {
        AskManager.applyState();
        expect(document.getElementById('askSpeaker').hidden).toBe(false);
        jest.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
        AskManager.applyState();
        expect(document.getElementById('askSpeaker').hidden).toBe(true);
    });

    test('speaker off: nothing is said by itself; Listen makes the sound once (only the checked, scrubbed summary is sent) and replays it', async () => {
        await AskManager.ask("Today's sales");
        expect(AskManager.aiSpeak).not.toHaveBeenCalled();
        const id = AskManager.mine()[0].id;
        await AskManager.toggleSpeak(id);
        expect(AskManager.aiSpeak).toHaveBeenCalledTimes(1);
        const sent = AskManager.aiSpeak.mock.calls[0][0];
        expect(sent.text).toMatch(/^Sales today are ₹[\d,]+\.$/);
        expect(sent.text).not.toMatch(/9876543210|Ramu/);
        expect(played).toHaveLength(1);
        expect(AskManager.speaking).toBe(id);
        AskManager.toggleSpeak(id);
        expect(AskManager.speaking).toBe(null);
        expect(played[0].pause).toHaveBeenCalled();
        await AskManager.toggleSpeak(id);
        expect(AskManager.aiSpeak).toHaveBeenCalledTimes(1);
        expect(played).toHaveLength(2);
        expect(JSON.parse(localStorage.getItem('happa.askVoiceUses.u1')).count).toBe(1);
    });

    test('speaker on: the answer is said by itself; a summary with an unchecked figure says the line with no figures', async () => {
        AskManager.toggleSpeaker();
        expect(localStorage.getItem(SPEAKER_KEY)).toBe('1');
        AskManager.aiSend = scripted([reply(['Business is steady.'], 'Profit was 9999 rupees.')]);
        await AskManager.ask('how is business');
        expect(AskManager.aiSpeak).toHaveBeenCalledWith(expect.objectContaining({ text: 'The answer is on the screen.' }));
        expect(played).toHaveLength(1);
    });

    test('a sound that arrives after Stop, a new question or leaving Ask is never played', async () => {
        let deliver;
        AskManager.aiSpeak = jest.fn(() => new Promise(r => { deliver = r; }));
        await AskManager.ask("Today's sales");
        const id = AskManager.mine()[0].id;
        const listening = AskManager.toggleSpeak(id);
        window.dispatchEvent(new CustomEvent('aadhat:tabshown', { detail: { tabId: 'billing' } }));
        deliver({ mimeType: 'audio/wav', data: 'UklGRg==' });
        expect(await listening).toBe(false);
        expect(played).toHaveLength(0);
        expect(AskManager.speaking).toBe(null);
    });

    test('an answer that comes after leaving Ask is not said', async () => {
        localStorage.setItem(SPEAKER_KEY, '1');
        const asked = AskManager.ask("Today's sales");
        window.dispatchEvent(new CustomEvent('aadhat:tabshown', { detail: { tabId: 'billing' } }));
        await asked;
        expect(AskManager.aiSpeak).not.toHaveBeenCalled();
    });

    test('spoken answers have their own daily allowance', async () => {
        localStorage.setItem('happa.askVoiceUses.u1', JSON.stringify({ day: TODAY, count: DAILY_VOICE_CAP }));
        await AskManager.ask("Today's sales");
        expect(await AskManager.toggleSpeak(AskManager.mine()[0].id)).toBe(false);
        expect(AskManager.aiSpeak).not.toHaveBeenCalled();
        expect(document.getElementById('toast').textContent).toMatch(/voice on this phone is used up/);
    });

    test('Clear stops the voice and lets the sounds go', async () => {
        await AskManager.ask("Today's sales");
        await AskManager.toggleSpeak(AskManager.mine()[0].id);
        AskManager.clear();
        expect(played[0].pause).toHaveBeenCalled();
        expect(URL.revokeObjectURL).toHaveBeenCalled();
        expect(AskManager.speaking).toBe(null);
    });

    /** A recorder that hears a clip: listening at once, the clip when stopped (or `auto` at once). */
    const clip = { mimeType: 'audio/wav', data: 'UklGRg==' };
    function recorder({ auto = true, fail = null } = {}) {
        const rec = { signal: null, stop: jest.fn() };
        mockMic.next = (opts) => {
            rec.signal = opts.signal;
            let resolve;
            let reject;
            const done = new Promise((res, rej) => { resolve = res; reject = rej; });
            rec.resolve = resolve;
            rec.stop.mockImplementation(() => resolve(clip));
            opts.signal.addEventListener('abort', () => resolve(null));
            if (fail) reject(fail);
            else {
                opts.onListening?.();
                if (auto) resolve(clip);
            }
            return { stop: rec.stop, done };
        };
        return rec;
    }

    test('the mic and its hint show only where Ask works and the phone can record', () => {
        AskManager.applyState();
        expect(document.getElementById('askMic').hidden).toBe(false);
        expect(document.getElementById('askMicHint').hidden).toBe(false);
        mockMic.supported = false;
        AskManager.applyState();
        expect(document.getElementById('askMic').hidden).toBe(true);
        mockMic.supported = true;
        jest.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
        AskManager.applyState();
        expect(document.getElementById('askMic').hidden).toBe(true);
        expect(document.getElementById('askMicHint').hidden).toBe(true);
    });

    test('a spoken question: the clip is written down once, the text is scrubbed before it is shown or asked, and the answer is said', async () => {
        recorder();
        AskManager.aiTranscribe = jest.fn(async () => "Today's sales? Call Ramu on 9876543210 or ramu@shop.in");
        const asked = await AskManager.mic();
        expect(AskManager.aiTranscribe).toHaveBeenCalledTimes(1);
        expect(AskManager.aiTranscribe.mock.calls[0][0]).toEqual(expect.objectContaining({ audio: clip, lang: 'en' }));
        expect(asked).not.toMatch(/9876543210|ramu@shop\.in/);
        const entry = AskManager.mine()[0];
        expect(entry.question).toBe(asked);
        expect(entry.byVoice).toBe(true);
        expect(JSON.stringify(AskManager.aiSend.mock.calls)).not.toMatch(/9876543210|ramu@shop/);
        expect(document.getElementById('askAnswers').textContent).not.toMatch(/9876543210|ramu@shop/);
        // Asked by voice: said aloud with the switch off
        expect(AskManager.aiSpeak).toHaveBeenCalledTimes(1);
        expect(played).toHaveLength(1);
        // Hearing the question and saying the answer each count one voice call
        expect(JSON.parse(localStorage.getItem('happa.askVoiceUses.u1')).count).toBe(2);
        expect(AskManager.micState).toBe('idle');
    });

    test('a tap while listening ends the clip; a tap while it is written down cancels and nothing is asked', async () => {
        const rec = recorder({ auto: false });
        let write;
        AskManager.aiTranscribe = jest.fn(() => new Promise(r => { write = r; }));
        const first = AskManager.mic();
        await Promise.resolve();
        expect(AskManager.micState).toBe('listening');
        expect(document.getElementById('askMicState').hidden).toBe(false);
        await AskManager.mic();
        expect(rec.stop).toHaveBeenCalled();
        for (let i = 0; i < 20 && AskManager.micState !== 'writing'; i++) await Promise.resolve();
        await new Promise(r => setTimeout(r, 0));
        expect(AskManager.micState).toBe('writing');
        await AskManager.mic();
        expect(AskManager.micState).toBe('idle');
        write("Today's sales");
        expect(await first).toBe(null);
        expect(AskManager.mine()).toHaveLength(0);
        expect(AskManager.aiSend).not.toHaveBeenCalled();
    });

    test('leaving Ask while the mic starts lets it go; nothing is sent', async () => {
        const rec = recorder({ auto: false });
        AskManager.aiTranscribe = jest.fn(async () => 'x');
        const first = AskManager.mic();
        window.dispatchEvent(new CustomEvent('aadhat:tabshown', { detail: { tabId: 'billing' } }));
        expect(rec.signal.aborted).toBe(true);
        expect(await first).toBe(null);
        expect(AskManager.aiTranscribe).not.toHaveBeenCalled();
        expect(AskManager.micState).toBe('idle');
    });

    test('mic refused or nothing heard: a hint, nothing sent', async () => {
        recorder({ fail: Object.assign(new Error('no'), { name: 'NotAllowedError' }) });
        AskManager.aiTranscribe = jest.fn(async () => 'x');
        expect(await AskManager.mic()).toBe(null);
        expect(document.getElementById('toast').textContent).toMatch(/mic isn't allowed/);
        mockMic.next = () => ({ stop() {}, done: Promise.resolve(null) });
        expect(await AskManager.mic()).toBe(null);
        expect(document.getElementById('toast').textContent).toMatch(/Didn't hear a question/);
        expect(AskManager.aiTranscribe).not.toHaveBeenCalled();
    });

    test('in the Android app, "not allowed" while Android says the mic is allowed asks for the app update, not a setting', async () => {
        const savedCap = window.Capacitor;
        window.Capacitor = { isNativePlatform: () => true, Plugins: { SpeechRecognition: { checkPermissions: jest.fn(async () => ({ speechRecognition: 'granted' })) } } };
        try {
            recorder({ fail: Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' }) });
            expect(await AskManager.mic()).toBe(null);
            expect(document.getElementById('toast').textContent).toMatch(/next app update fixes it/);
            window.Capacitor.Plugins.SpeechRecognition.checkPermissions.mockResolvedValue({ speechRecognition: 'denied' });
            recorder({ fail: Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' }) });
            await AskManager.mic();
            expect(document.getElementById('toast').textContent).toMatch(/mic isn't allowed/);
        } finally {
            window.Capacitor = savedCap;
        }
    });

    test('no voice calls left: the clip is not sent', async () => {
        localStorage.setItem('happa.askVoiceUses.u1', JSON.stringify({ day: TODAY, count: DAILY_VOICE_CAP }));
        recorder();
        AskManager.aiTranscribe = jest.fn(async () => 'x');
        expect(await AskManager.mic()).toBe(null);
        expect(AskManager.aiTranscribe).not.toHaveBeenCalled();
        expect(document.getElementById('toast').textContent).toMatch(/voice on this phone is used up/);
    });
});

describe('the spoken clip and its text', () => {
    test('the transcript is one line with contact info removed', () => {
        const out = cleanTranscript('"Ramesh ka baaki?\nPhone 98765 43210, upi ramesh@okaxis, mail r@x.com"');
        expect(out).not.toMatch(/98765|43210|okaxis|r@x\.com|\n|"/);
        expect(out).toMatch(/^Ramesh ka baaki\?/);
        expect(cleanTranscript('   ')).toBe('');
    });
    test('a 16 kHz mono WAV, and when recording stops by itself', () => {
        const wav = encodeWav(new Float32Array([0, 1, -1]));
        expect(String.fromCharCode(...wav.slice(0, 4))).toBe('RIFF');
        expect(wav.length).toBe(44 + 6);
        expect(new DataView(wav.buffer).getUint32(24, true)).toBe(16000);
        expect(downsample(new Float32Array(48000), 48000).length).toBe(16000);
        const limits = { maxMs: 15000, silenceMs: 1600, waitMs: 6000 };
        expect(stopReason({ elapsedMs: 15000, heard: true, quietMs: 0 }, limits)).toBe('max');
        expect(stopReason({ elapsedMs: 4000, heard: true, quietMs: 1600 }, limits)).toBe('silence');
        expect(stopReason({ elapsedMs: 6000, heard: false, quietMs: 6000 }, limits)).toBe('nothing');
        expect(stopReason({ elapsedMs: 3000, heard: true, quietMs: 500 }, limits)).toBe('');
    });
});

describe('the mic starting (Android WebView and browsers)', () => {
    test.each([
        ['NotAllowedError', null, 'msg.ask.mic_denied'],
        ['NotAllowedError', false, 'msg.ask.mic_denied'],
        ['NotAllowedError', true, 'msg.ask.mic_app_update'],
        ['PermissionDeniedError', null, 'msg.ask.mic_denied'],
        ['NotFoundError', null, 'msg.ask.mic_none'],
        ['NotReadableError', null, 'msg.ask.mic_busy'],
        ['AbortError', null, 'msg.ask.mic_busy'],
        ['SecurityError', null, 'msg.ask.mic_unavailable'],
        ['OverconstrainedError', null, 'msg.ask.mic_unavailable'],
        ['Weird', null, 'msg.ask.mic_start_failed']
    ])('%s (app says allowed: %s) → %s', (name, appMicAllowed, key) => {
        expect(micErrorKey({ name }, { appMicAllowed })).toBe(key);
    });

    test('every mic message exists in English and Hindi', () => {
        ['mic_denied', 'mic_app_update', 'mic_none', 'mic_busy', 'mic_unavailable', 'mic_start_failed'].forEach((k) => {
            expect(en[`msg.ask.${k}`]).toBeTruthy();
            expect(hi[`msg.ask.${k}`]).toBeTruthy();
        });
    });

    /** Web Audio and getUserMedia as a WebView gives them: no MediaRecorder at all. */
    function fakeAudio({ fail = [] } = {}) {
        const track = { stop: jest.fn() };
        const asked = [];
        const node = { connect: jest.fn(), disconnect: jest.fn(), onaudioprocess: null };
        const saved = { md: navigator.mediaDevices, Ctx: window.AudioContext, MR: window.MediaRecorder };
        Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: jest.fn(async (c) => { asked.push(c); const f = fail.shift(); if (f) throw Object.assign(new Error(f), { name: f }); return { getTracks: () => [track] }; }) } });
        window.AudioContext = function FakeCtx() {
            this.sampleRate = 48000;
            this.destination = {};
            this.resume = jest.fn(async () => {});
            this.close = jest.fn(async () => {});
            this.createMediaStreamSource = () => ({ connect: jest.fn(), disconnect: jest.fn() });
            this.createScriptProcessor = () => node;
        };
        delete window.MediaRecorder;
        const restore = () => { Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: saved.md }); window.AudioContext = saved.Ctx; if (saved.MR) window.MediaRecorder = saved.MR; };
        return { track, asked, node, restore };
    }
    const realRecord = jest.requireActual('../services/ask-voice.js').record;
    const flush = () => new Promise(r => setTimeout(r, 0));

    test('the clip is always a 16 kHz WAV (no MediaRecorder format needed) and the mic is let go after', async () => {
        const f = fakeAudio();
        try {
            const rec = realRecord({});
            await flush();
            const loud = new Float32Array(4096).fill(0.3);
            f.node.onaudioprocess({ inputBuffer: { getChannelData: () => loud } });
            rec.stop();
            const clip = await rec.done;
            expect(clip.mimeType).toBe('audio/wav');
            expect(atob(clip.data).slice(0, 4)).toBe('RIFF');
            expect(f.track.stop).toHaveBeenCalled();
        } finally { f.restore(); }
    });

    test('a phone that refuses the extra settings is asked once more for plain audio', async () => {
        const f = fakeAudio({ fail: ['OverconstrainedError'] });
        try {
            const rec = realRecord({});
            await flush();
            expect(f.asked).toEqual([expect.objectContaining({ audio: expect.objectContaining({ channelCount: 1 }) }), { audio: true }]);
            rec.stop();
            await rec.done;
        } finally { f.restore(); }
    });

    test('a refusal reaches the page with its own name', async () => {
        const f = fakeAudio({ fail: ['NotAllowedError'] });
        try {
            await expect(realRecord({}).done).rejects.toEqual(expect.objectContaining({ name: 'NotAllowedError' }));
            expect(f.asked).toHaveLength(1);
        } finally { f.restore(); }
    });
});
