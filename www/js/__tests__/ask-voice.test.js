/**
 * Ask by voice (D-055): the spoken summary (short, no contact info, no tables), when an answer is
 * said by itself (mic always, typed only with the speaker switch on), and the mic filling and asking.
 */
import { spokenSummary, shouldSpeak, speakerOn, speechLang, heardQuestion, plainLine, SPEAKER_KEY } from '../utils/ask-speech.js';
import { AskManager } from '../modules/ask.js';
import { AppState } from '../utils/state.js';

jest.mock('../utils/lazy-scripts.js', () => ({ ensureXLSX: jest.fn(async () => {}), ensureXLSXWriter: jest.fn(async () => {}) }));
jest.mock('../modules/voice-billing.js', () => ({
    openSession: jest.fn(),
    micPermission: jest.fn(async () => 'granted'),
    voiceErrorKey: (code) => (String(code).includes('not-allowed') ? 'msg.voice.mic_denied' : 'msg.voice.failed')
}));

describe('spokenSummary', () => {
    test('the first two sentences of the lines shown, in order', () => {
        expect(spokenSummary(['Sales were good this week. Rice sold most. Dal was slow.', 'Open Money for more'])).toBe('Sales were good this week. Rice sold most.');
        expect(spokenSummary(["Today's sales: ₹12,500 (8 bills)", 'Open Today'])).toBe("Today's sales: ₹12,500 (8 bills). Open Today.");
    });
    test('rows full of figures (a table) are skipped while there is prose', () => {
        const lines = ['Purchases this month', 'Lah Kusmi: 120 kg, ₹300/kg, ₹36,000, 3 bills, after labour ₹35,500', 'Ask your accountant about tax.'];
        expect(spokenSummary(lines)).toBe('Purchases this month. Ask your accountant about tax.');
        expect(spokenSummary(['1, 2, 3, 4, 5 kg'])).toBe('1, 2, 3, 4, 5 kg.');
    });
    test('never speaks contact info: phone numbers, e-mails, UPI IDs, links', () => {
        const text = spokenSummary(['Call Ramesh on +91 98765 43210 or ramesh@example.com.', 'Pay to ramesh@okaxis via wa.me/919876543210']);
        expect(text).not.toMatch(/\d{5}|@|wa\.me/);
        expect(text).toContain('Ramesh');
    });
    test('markdown, bullets and emoji are not read out; Hindi sentences end at the danda', () => {
        expect(plainLine('- **Sales** up 🎉')).toBe('Sales up');
        expect(spokenSummary(['आज की बिक्री ₹500 है। कल से ज़्यादा है। तीसरा वाक्य।'])).toBe('आज की बिक्री ₹500 है। कल से ज़्यादा है।');
    });
    test('long text is cut at a word; nothing to say is empty', () => {
        const text = spokenSummary([`${'word '.repeat(80)}end.`], { maxChars: 50 });
        expect(text.length).toBeLessThanOrEqual(51);
        expect(text.endsWith('word…')).toBe(true);
        expect(spokenSummary([])).toBe('');
        expect(spokenSummary(['  ', '₹500', '9876543210'])).toBe('');
    });
});

describe('when an answer is said', () => {
    test.each([
        [{ byVoice: true, speaker: false }, true],
        [{ byVoice: false, speaker: true }, true],
        [{ byVoice: false, speaker: false }, false],
        [{}, false]
    ])('%j → %s', (p, want) => expect(shouldSpeak(p)).toBe(want));
    test('the switch is off until switched on', () => {
        expect(speakerOn({ getItem: () => null })).toBe(false);
        expect(speakerOn({ getItem: (k) => (k === SPEAKER_KEY ? '1' : null) })).toBe(true);
        expect(speakerOn({ getItem: () => { throw new Error('blocked'); } })).toBe(false);
    });
    test('voice language follows the text; the best heard guess is the question', () => {
        expect(speechLang('आज की बिक्री')).toBe('hi-IN');
        expect(speechLang('aaj ki bikri')).toBe('en-IN');
        expect(heardQuestion(['', '  aaj ki   bikri ', 'other'])).toBe('aaj ki bikri');
        expect(heardQuestion(null)).toBe('');
    });
});

describe('Ask page: mic and speaker', () => {
    let spoken;
    beforeEach(() => {
        spoken = [];
        localStorage.clear();
        window.speechSynthesis = {
            getVoices: () => [{ lang: 'en-IN', localService: true }, { lang: 'en-US', localService: false }],
            speak: jest.fn(u => spoken.push(u)),
            cancel: jest.fn(),
            addEventListener: jest.fn()
        };
        window.SpeechSynthesisUtterance = function (text) { this.text = text; };
        window.webkitSpeechRecognition = function () {};
        document.body.innerHTML = '<input id="askInput"><button id="askMic" hidden></button><button id="askSpeaker" hidden></button>'
            + '<div id="askExamples"></div><div id="askAnswers"></div>';
        AskManager.answers = [];
        AskManager.speaking = null;
        Object.assign(AppState, { currentUser: { uid: 'owner1' }, userRole: 'owner', purchaseHistory: [], retailSalesHistory: [], salesHistory: [], expensesHistory: [], items: [], settings: {} });
    });
    afterEach(() => {
        delete window.speechSynthesis;
        delete window.SpeechSynthesisUtterance;
        delete window.webkitSpeechRecognition;
    });

    test('mic and speaker show only where this device can listen / speak with an on-device voice', () => {
        AskManager.applyVoice();
        expect(document.getElementById('askMic').hidden).toBe(false);
        expect(document.getElementById('askSpeaker').hidden).toBe(false);
        delete window.webkitSpeechRecognition;
        window.speechSynthesis.getVoices = () => [{ lang: 'en-IN', localService: false }];
        AskManager.applyVoice();
        expect(document.getElementById('askMic').hidden).toBe(true);
        expect(document.getElementById('askSpeaker').hidden).toBe(true);
    });

    test('a typed question is said only with the speaker on; Listen replays and Stop stops', async () => {
        await AskManager.ask('kul baaki');
        expect(spoken).toHaveLength(0);
        AskManager.toggleSpeaker();
        expect(localStorage.getItem(SPEAKER_KEY)).toBe('1');
        await AskManager.ask('kul baaki');
        expect(spoken).toHaveLength(1);
        expect(spoken[0].text).toMatch(/^To receive: /);
        expect(spoken[0].lang).toBe('en-IN');
        const id = AskManager.mine()[0].id;
        expect(AskManager.speaking).toBe(id);
        expect(document.querySelector(`[data-ask-speak="${id}"]`).getAttribute('aria-pressed')).toBe('true');
        AskManager.toggleSpeak(id);
        expect(AskManager.speaking).toBe(null);
        expect(window.speechSynthesis.cancel).toHaveBeenCalled();
        AskManager.toggleSpeak(id);
        expect(spoken).toHaveLength(2);
    });

    test('an answer that comes after leaving Ask is not said', async () => {
        localStorage.setItem(SPEAKER_KEY, '1');
        const asked = AskManager.ask('kul baaki');
        window.dispatchEvent(new CustomEvent('aadhat:tabshown', { detail: { tabId: 'billing' } }));
        await asked;
        expect(spoken).toHaveLength(0);
    });

    test('a stopped utterance ending late does not clear the one now being said', async () => {
        localStorage.setItem(SPEAKER_KEY, '1');
        await AskManager.ask('kul baaki');
        const first = spoken[0];
        const id = AskManager.mine()[0].id;
        AskManager.toggleSpeak(id);
        AskManager.toggleSpeak(id);
        first.onend();
        expect(AskManager.speaking).toBe(id);
        spoken[1].onend();
        expect(AskManager.speaking).toBe(null);
    });

    test('the mic fills the box as it hears, asks, and says the answer with the speaker off', async () => {
        const { openSession } = jest.requireMock('../modules/voice-billing.js');
        openSession.mockImplementation((engine, lang, { onPartial }) => {
            expect([engine, lang]).toEqual(['web', 'en-IN']);
            onPartial('kul');
            expect(document.getElementById('askInput').value).toBe('kul');
            return { result: Promise.resolve(['kul baaki']), stop: jest.fn(), abort: jest.fn(), finishOnSilence: jest.fn() };
        });
        await AskManager.mic();
        expect(AskManager.mine()[0].question).toBe('kul baaki');
        expect(document.getElementById('askInput').value).toBe('');
        expect(spoken).toHaveLength(1);
        expect(document.getElementById('askMic').classList.contains('voice-listening')).toBe(false);
    });

    test('mic denied: says so, asks nothing', async () => {
        const { openSession } = jest.requireMock('../modules/voice-billing.js');
        openSession.mockImplementation(() => ({ result: Promise.reject(new Error('not-allowed')), stop: jest.fn(), abort: jest.fn(), finishOnSilence: jest.fn() }));
        document.body.insertAdjacentHTML('beforeend', '<div id="toast"></div>');
        await AskManager.mic();
        expect(AskManager.mine()).toHaveLength(0);
        expect(document.getElementById('toast').textContent).toMatch(/Microphone permission/);
    });
});
