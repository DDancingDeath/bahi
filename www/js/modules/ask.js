/**
 * @fileoverview Ask page (#88, D-067): a box for questions that works only online, through Gemini.
 * This module is the page's controller: it submits, cancels, renders and keeps focus. The use case is
 * services/ask.js (identity taken once, one deadline, one cancellation scope, limits), the data each
 * person may see services/ask-data.js, the tools utils/ask-tools.js and the checks
 * utils/ask-grounding.js. When Gemini used one of the app's own answers (today's totals, dues, stock,
 * item reports, the cash gap) the app shows it as its own card, with the same figures as the pages
 * and its buttons (Change, Excel / CSV, Load older bills after a confirm), under Gemini's checked
 * points. A question can be spoken: the clip goes to Gemini to be written down, then is dropped, and the
 * text is scrubbed of contact info before it is asked. Gemini's checked spoken summary is read aloud with
 * Gemini's voice (always for a spoken question; for a typed one with Read answers aloud on). Imported on first open.
 * @module modules/ask
 */

import { AppState } from '../utils/state.js';
import { Helpers } from '../utils/helpers.js';
import { FirebaseService } from '../firebase/firestore-service.js';
import { t, tn, getLang } from '../i18n/index.js';
import { formatKg, formatRate, formatRupees, moneyText } from '../utils/money.js';
import { can } from '../utils/role-access.js';
import { answerQuestion } from '../utils/ask.js';
import { GAP_NORMAL_BELOW } from '../utils/cash-gap.js';
import { SHOW_LEFT_BELOW, askState } from '../utils/ask-ai-gate.js';
import { AskAiSetting, askAiAvailable } from '../ui/ask-ai-setting.js';
import { ASK_HINTS, askContext, clearAskContext } from '../ui/ask-shortcut.js';
import { safeSetItem } from '../utils/storage-full.js';
import { icon } from '../ui/icons.js';
import { track } from '../services/usage.js';
import { approxStockNote } from '../utils/stock-check.js';
import { pickLang } from '../i18n/localize.js';
import { estimateReportReads, groupLabel, mergeReportBills, quickItemSummary, quickPeriodOk, REPORT_COLLECTIONS, REPORT_GROUPS, REPORT_PRESETS, REPORT_TYPES, reportBillTypes, reportCsv, reportDays, reportPeriod, reportSheets, totalLabelKey } from '../utils/ask-report.js';
import { insightsSettings } from '../utils/insights-config.js';
import { exportFilename, stampPairs } from '../utils/export-stamp.js';
import { formatDay, formatDayTime } from '../utils/dates.js';
import { ensureXLSXWriter } from '../utils/lazy-scripts.js';
import { getQuotaStatus } from '../firebase/firestore-meter.js';
import { Exporter } from '../services/exporter.js';
import { UIManager } from '../ui/ui-manager.js';
import { historyCutoff } from '../utils/role-access.js';
import { SPEAKER_KEY, shouldSpeak, speakerOn, spokenText } from '../utils/ask-speech.js';
import { createRun, questionsLeft, refreshKillSwitch, reportFailure, runQuestion, speakSummary, transcribeQuestion } from '../services/ask.js';
import { errorInfo } from '../utils/ask-ai.js';
import { micErrorKey } from '../utils/ask-mic.js';
import { micSupported, play, record, revoke, soundUrl, stop as stopSound } from '../services/ask-voice.js';

const esc = (s) => Helpers.escapeHtml(String(s ?? ''));
/** Suggestion chips (generic, never a party or item name). */
const CHIPS = ['sales', 'due', 'expenses', 'summary', 'stock_alerts'];
const CHIPS_MAX = 5;
/** AI answers' page buttons: page → handler and label. */
const AI_LINKS = {
    today: ["nav.showTab('day', event)", 'ui.nav.today'], cash: ['ask.openCash()', 'ui.ask.link_cash'],
    money: ["nav.showTab('money', event)", 'ui.nav.money'], dues: ["nav.showTab('due', event)", 'ui.nav.outstanding_short'],
    stock: ["nav.showTab('stock', event)", 'ui.nav.stocks'], insights: ["nav.showTab('insights', event)", 'ui.nav.insights'],
    statements: ["nav.showTab('statements', event)", 'ui.nav.statements'], history: ["nav.showTab('history', event)", 'ui.nav.history']
};
/** Why Ask couldn't answer → its own line; anything else is "couldn't answer this time". */
const FAIL_KEYS = new Set(['offline', 'limit', 'rate', 'killed', 'unavailable', 'quota', 'timeout', 'grounding', 'app-check', 'busy', 'setup', 'rejected', 'settings']);
/** Worth a "Try again" button (a limit or the owner's switch is not). */
const RETRY = new Set(['error', 'timeout', 'grounding', 'tool-errors', 'turns', 'call-cap', 'settings', 'rate', 'quota', 'app-check', 'offline', 'busy']);
/** Metric → its name, for a figure whose sentence doesn't say what it is (utils/ask-grounding.js). */
const METRIC_LABELS = {
    sales: 'ui.ask.metric_sales', purchases: 'ui.ask.metric_purchases', profit: 'ui.ask.metric_profit', grossProfit: 'ui.ask.metric_profit',
    businessExpenses: 'ui.ask.metric_expenses', due: 'ui.ask.metric_due', dueNow: 'ui.ask.metric_due', net: 'ui.ask.metric_net',
    moneyIn: 'ui.ask.metric_money_in', moneyOut: 'ui.ask.metric_money_out'
};
const MAX_ANSWERS = 10;
/** One question's deadline, from the moment it is asked. */
const TOTAL_MS = 60000;
/** A quick figure reads about one stats doc per kind and year: more kinds than this wait for the bills. */
const QUICK_MAX_KINDS = 20;
const PAGE_NAMES = { day: 'ui.ask.open_today', due: 'ui.ask.open_outstanding', stock: 'ui.ask.open_stock' };
/** Bill type → the AppState list of the bills on the phone. */
const LOADED = { purchase: 'purchaseHistory', retail: 'retailSalesHistory', wholesale: 'salesHistory' };
const bills = (n) => tn('ui.today.bills_count', n);
const parties = (n) => tn('ui.ask.parties_count', n);
let seq = 0;
/** A bill as a button that opens it in History (the same call as Anomalies); id and type escaped for the handler. */
const billButton = (type, billId, label) => `<button type="button" class="btn btn-sm btn-ghost ask-bill" data-onclick="history.viewBill('id:${Helpers.escapeJsAttr(billId)}', '${Helpers.escapeJsAttr(type)}')">${esc(label)}</button>`;
/** An AI answer slower than this counts as slow (usage counter). */
const AI_SLOW_MS = 15000;
/** The oldest bill's time per collection: one read per signed-in person, shared by questions asked meanwhile. */
let oldest = { uid: undefined, promises: new Map() };
const online = () => typeof navigator === 'undefined' || navigator.onLine !== false;
/**
 * In the Android app: does Android say the mic is allowed for the app (the speech plugin's permission is
 * RECORD_AUDIO)? null on the website or when it can't tell.
 * @returns {Promise<?boolean>}
 */
async function nativeMicAllowed() {
    try {
        const cap = typeof window === 'undefined' ? null : window.Capacitor;
        if (!cap?.isNativePlatform?.()) return null;
        const plugin = cap.Plugins?.SpeechRecognition;
        if (!plugin?.checkPermissions) return null;
        return (await plugin.checkPermissions())?.speechRecognition === 'granted';
    } catch {
        return null;
    }
}
/** The language Gemini's voice speaks: Hindi for Devanagari text, else the app language. */
const voiceLang = (text) => (/[\u0900-\u097F]/.test(String(text || '')) || getLang() === 'hi' ? 'hi' : 'en');

export const AskManager = {
    answers: [],
    /** The answer being read aloud (its id), or null. */
    speaking: null,
    /** Bumped on every start and stop, so a stopped voice's late "end" or a late reply changes nothing. */
    speakToken: 0,
    /** Cancels the voice request in flight. */
    speakCtrl: null,
    /** Counts leaving the Ask page: an answer that comes after the person left is not said. */
    leaves: 0,
    /** Bumped by Clear and sign-out: every question asked before is dropped when it comes back. */
    gen: 0,
    /** Questions in flight (cancelled by Clear and sign-out). */
    runs: new Set(),
    /** The mic: 'idle', 'starting' (asking for the mic), 'listening' or 'writing' (Gemini writes it down). */
    micState: 'idle',
    /** Bumped when the mic is cancelled (Clear, sign-out, leaving Ask, offline): a late clip or text is dropped. */
    micGen: 0,
    micCtrl: null,
    micRec: null,
    /** Tests: fakes for Gemini's three calls. */
    aiSend: null,
    aiSpeak: null,
    aiTranscribe: null,

    init() {
        this.renderChips();
        this.renderAnswers();
        this.setPlaceholder(askContext());
        // Turned off by the owner: read the switch again (at most once a minute), it may be back on
        if (this.applyState() === 'killed' && online()) refreshKillSwitch().catch(() => {});
        const input = /** @type {?HTMLInputElement} */ (document.getElementById('askInput'));
        if (input && !input.disabled && !window.matchMedia?.('(pointer: coarse)')?.matches) input.focus();
    },

    /**
     * Ask's state on this phone now (D-067): 'ok', or why it can't answer.
     * @returns {'ok'|'unavailable'|'offline'|'killed'}
     */
    state() {
        return askState({ available: askAiAvailable(), online: online(), killed: AskAiSetting.killed() });
    },

    /** The box, the chips and the speaker switch as the state allows, and a line saying why not. */
    applyState() {
        const state = this.state();
        const ok = state === 'ok';
        const note = document.getElementById('askState');
        if (note) {
            note.hidden = ok;
            note.textContent = ok ? '' : t(`ui.ask.state_${state}`);
        }
        ['askInput', 'askSubmit'].forEach((id) => {
            const el = /** @type {?HTMLInputElement} */ (document.getElementById(id));
            if (el) el.disabled = !ok;
        });
        document.querySelectorAll('#askExamples .ask-example').forEach((b) => { /** @type {HTMLButtonElement} */ (b).disabled = !ok; });
        const mic = ok && micSupported();
        const micBtn = document.getElementById('askMic');
        if (micBtn) micBtn.hidden = !mic;
        const hint = document.getElementById('askMicHint');
        if (hint) hint.hidden = !mic;
        if (!mic) this.cancelMic();
        const box = document.getElementById('askSpeaker');
        if (box) {
            box.hidden = !ok;
            box.setAttribute('aria-pressed', this.speakerOn() ? 'true' : 'false');
        }
        if (!ok) this.stopSpeaking();
        return state;
    },

    speakerOn() {
        return speakerOn(typeof localStorage === 'undefined' ? null : localStorage);
    },

    /** The "Read answers aloud" switch (per device, off until switched on). */
    toggleSpeaker() {
        const on = !this.speakerOn();
        safeSetItem(SPEAKER_KEY, on ? '1' : '0');
        if (!on) this.stopSpeaking();
        this.applyState();
        return on;
    },

    /** How the app writes a counted figure: "12 bills", "3 parties", "5 days". */
    units() {
        return { bills: n => tn('ui.today.bills_count', n), parties: n => tn('ui.ask.parties_count', n), days: n => tn('ui.ask.days_count', n),
            items: n => tn('ui.ask.items_count', n), entries: n => tn('ui.ask.entries_count', n) };
    },

    /** Metric names in the app language (a figure the model put in a sentence that doesn't say what it is). */
    labels() {
        return Object.fromEntries(Object.entries(METRIC_LABELS).map(([k, key]) => [k, t(key)]));
    },

    /**
     * Says one answer's checked summary with Gemini's voice (D-067); the first time it is made (one
     * spoken answer of the day's allowance), then the same sound is replayed. A summary with no
     * checked sentence says a line with no figures, so a wrong number is never said.
     * @returns {Promise<boolean>} true when it plays
     */
    async speak(id) {
        const entry = this.mine().find(e => e.id === id);
        if (!entry?.answer || entry.answer.state === 'running' || entry.answer.state === 'failed' || this.state() !== 'ok') return false;
        this.stopSpeaking();
        const token = ++this.speakToken;
        this.speaking = id;
        this.updateSpeakButtons();
        const done = () => {
            if (this.speakToken !== token) return;
            this.speaking = null;
            this.updateSpeakButtons();
        };
        try {
            if (!entry.sound) {
                const text = spokenText(entry.ai?.spoken, t('ui.ask.spoken_fallback'));
                const ctrl = new AbortController();
                this.speakCtrl = ctrl;
                const wav = await speakSummary({
                    text, lang: voiceLang(text), uid: this.uid() || '', signal: ctrl.signal,
                    live: () => this.speakToken === token, speak: this.aiSpeak || undefined
                });
                // Stopped, a new question, Ask left or the answer cleared while Gemini spoke: nothing is played
                if (this.speakToken !== token || !this.mine().includes(entry)) return false;
                entry.sound = soundUrl(wav);
            }
            if (this.speakToken !== token || !this.mine().includes(entry)) return false;
            await play(entry.sound, done);
            track('ask.spoken');
            return true;
        } catch (e) {
            if (this.speakToken === token) {
                done();
                const reason = e?.askReason || (/429|resource_exhausted|quota/i.test(String(e?.message || '')) ? 'quota' : '');
                if (reason !== 'cancelled') UIManager.showToast(t(reason === 'voice-limit' ? 'msg.ask.voice_limit' : reason === 'quota' ? 'ui.ask.fail_quota' : 'msg.ask.speak_failed'), 4000);
            }
            return false;
        }
    },

    /** An answer's Listen / Stop button. */
    toggleSpeak(id) {
        if (this.speaking === id) {
            this.stopSpeaking();
            return Promise.resolve(false);
        }
        return this.speak(id);
    },

    stopSpeaking() {
        this.speakToken++;
        this.speakCtrl?.abort();
        this.speakCtrl = null;
        stopSound();
        if (this.speaking === null) return;
        this.speaking = null;
        this.updateSpeakButtons();
    },

    /** The answer's sound is made again next time (its card changed, or it is cleared). */
    forgetSpeech(entry) {
        if (!entry) return;
        if (this.speaking === entry.id) this.stopSpeaking();
        revoke(entry.sound);
        entry.sound = null;
    },

    updateSpeakButtons() {
        document.querySelectorAll('#askAnswers [data-ask-speak]').forEach((b) => {
            const on = /** @type {HTMLElement} */ (b).dataset.askSpeak === this.speaking;
            b.textContent = t(on ? 'ui.ask.speak_stop' : 'ui.ask.speak');
            b.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
    },

    /** An answer's Listen button ('' while it is coming, when it failed, or when Ask can't answer now). */
    speakHtml(entry) {
        if (!entry.answer || entry.answer.state === 'running' || entry.answer.state === 'failed' || entry.busy || this.state() !== 'ok') return '';
        const on = this.speaking === entry.id;
        return `<button type="button" class="btn btn-sm btn-ghost ask-speak" data-ask-speak="${esc(entry.id)}" aria-pressed="${on ? 'true' : 'false'}" `
            + `data-onclick="ask.toggleSpeak('${Helpers.escapeJsAttr(entry.id)}')">${esc(t(on ? 'ui.ask.speak_stop' : 'ui.ask.speak'))}</button>`;
    },

    /** From the app-bar button: the box focused (phones too), with the page's hint as placeholder. */
    focus(fromPage = '') {
        this.setPlaceholder(fromPage);
        const input = /** @type {?HTMLInputElement} */ (document.getElementById('askInput'));
        if (input && !input.disabled) setTimeout(() => input.focus(), 120);
    },

    setPlaceholder(fromPage) {
        const input = document.getElementById('askInput');
        const hint = ASK_HINTS[fromPage];
        if (input) input.placeholder = t(hint ? `ui.ask.placeholder_${hint}` : 'ui.ask.placeholder');
    },

    /** One row of generic suggestion chips, only while there is no answer on the page. */
    renderChips() {
        const host = document.getElementById('askExamples');
        if (!host) return;
        const off = this.state() !== 'ok';
        host.innerHTML = CHIPS.slice(0, CHIPS_MAX).map(k => t(`ui.ask.chip_${k}`))
            .map(q => `<button type="button" class="chip ask-example"${off ? ' disabled' : ''} data-onclick="ask.ask('${Helpers.escapeJsAttr(q)}')">${esc(q)}</button>`)
            .join('');
        host.hidden = this.mine().length > 0;
    },

    /**
     * The mic button: starts recording a question; while listening, a tap ends it (the clip so far is
     * written down); while starting or writing, a tap cancels. The clip goes to Gemini once and is
     * dropped; the text, scrubbed of contact info, is asked at once and its answer said aloud.
     * @returns {Promise<?string>} the question asked, or null
     */
    async mic() {
        if (this.micState === 'listening') {
            this.micRec?.stop();
            return null;
        }
        if (this.micState !== 'idle') {
            this.cancelMic();
            return null;
        }
        if (this.state() !== 'ok' || !micSupported()) {
            UIManager.showToast(t('msg.ask.mic_unavailable'), 4000);
            return null;
        }
        const uid = this.uid() || '';
        if (questionsLeft(uid) < 1) {
            UIManager.showToast(t('ui.ask.fail_limit'), 4000);
            return null;
        }
        this.stopSpeaking();
        const gen = ++this.micGen;
        const ctrl = new AbortController();
        this.micCtrl = ctrl;
        const current = () => this.micGen === gen && !ctrl.signal.aborted && this.uid() === (uid || null);
        this.setMic('starting');
        /** @type {?{mimeType: string, data: string}} */
        let audio = null;
        try {
            const rec = record({ signal: ctrl.signal, onListening: () => { if (current()) this.setMic('listening'); } });
            this.micRec = rec;
            audio = await rec.done;
        } catch (e) {
            if (!current()) return null;
            this.endMic();
            const appMicAllowed = e?.name === 'NotAllowedError' ? await nativeMicAllowed() : null;
            UIManager.showToast(t(micErrorKey(e, { appMicAllowed })), 6000);
            reportFailure(`mic-start-${e?.name || 'error'}`, e, { errorInfo }, { appMicAllowed: String(appMicAllowed) });
            return null;
        }
        this.micRec = null;
        if (!current()) return null;
        if (!audio) {
            this.endMic();
            UIManager.showToast(t('msg.ask.mic_nothing'), 4000);
            return null;
        }
        this.setMic('writing');
        let text = '';
        try {
            text = await transcribeQuestion({ audio, lang: getLang(), uid, signal: ctrl.signal, live: current, transcribe: this.aiTranscribe || undefined });
        } catch (e) {
            if (!current()) return null;
            this.endMic();
            const reason = e?.askReason || (/429|resource_exhausted|quota/i.test(String(e?.message || '')) ? 'quota' : '');
            const key = reason === 'voice-limit' ? 'msg.ask.voice_limit' : FAIL_KEYS.has(reason) ? `ui.ask.fail_${reason}` : 'msg.ask.mic_failed';
            UIManager.showToast(t(key), 5000);
            return null;
        } finally {
            // The clip is never kept
            audio = null;
        }
        if (!current()) return null;
        this.endMic();
        if (!text) {
            UIManager.showToast(t('msg.ask.mic_nothing'), 4000);
            return null;
        }
        track('ask.mic');
        await this.ask(text, { byVoice: true });
        return text;
    },

    /** The mic is let go and anything it brings back is dropped (no toast). */
    cancelMic() {
        this.micGen++;
        this.micCtrl?.abort();
        this.endMic();
    },

    endMic() {
        this.micCtrl = null;
        this.micRec = null;
        this.setMic('idle');
    },

    /** The mic button and its status line for a mic state. */
    setMic(state) {
        this.micState = state;
        const btn = document.getElementById('askMic');
        if (btn) {
            const busy = state !== 'idle';
            btn.classList.toggle('voice-listening', state === 'listening');
            btn.querySelector('use')?.setAttribute('href', state === 'listening' ? '#i-send' : '#i-mic');
            const label = t(state === 'listening' ? 'ui.ask.mic_stop' : busy ? 'ui.ask.mic_cancel' : 'ui.ask.mic');
            btn.setAttribute('aria-label', label);
            btn.setAttribute('title', label);
        }
        const line = document.getElementById('askMicState');
        if (line) {
            line.hidden = state === 'idle';
            line.textContent = state === 'idle' ? '' : t(`ui.ask.mic_${state}`);
        }
    },

    /** Every question in flight is dropped: nothing it brings back is shown or said. */
    cancelAll() {
        this.cancelMic();
        this.gen++;
        this.runs.forEach(r => r.cancel());
        this.runs.clear();
        this.stopSpeaking();
    },

    /** Clear the answers: the chips come back. */
    clear() {
        this.cancelAll();
        const uid = this.uid();
        this.answers.filter(a => a.uid === uid).forEach(a => this.forgetSpeech(a));
        this.answers = this.answers.filter(a => a.uid !== uid);
        this.renderAnswers();
    },

    submit(event) {
        event?.preventDefault?.();
        const input = /** @type {?HTMLInputElement} */ (document.getElementById('askInput'));
        const text = String(input?.value || '').trim();
        if (!text) return undefined;
        if (input) input.value = '';
        return this.ask(text);
    },

    /**
     * A question (typed, a chip or spoken): shown at once with "…", answered by Gemini (services/ask.js).
     * @param {string} text
     * @param {{byVoice?: boolean}} [opts] byVoice: the answer is said aloud whatever the switch
     */
    async ask(text, { byVoice = false } = {}) {
        const question = String(text || '').trim().slice(0, 500);
        if (!question) return undefined;
        this.stopSpeaking();
        const entry = { uid: this.uid(), id: `a${++seq}`, question, byVoice, answer: { intent: 'ai', state: 'running' } };
        this.answers = [entry, ...this.mine()].slice(0, MAX_ANSWERS);
        this.renderAnswers();
        return this.run(entry);
    },

    /** "Try again" on an answer that failed. */
    retry(id) {
        const entry = this.mine().find(e => e.id === id);
        if (!entry || entry.answer?.state !== 'failed' || this.state() !== 'ok') return Promise.resolve(undefined);
        return this.run(entry);
    },

    /**
     * Runs (or re-runs) one entry's question. Its result is used only while the entry is still on the
     * page, from the same run, for the same person; then the app's card is built from the same snapshot.
     * @param {Object} entry
     */
    async run(entry) {
        const gen = this.gen;
        entry.runId = (entry.runId || 0) + 1;
        const runId = entry.runId;
        const current = () => this.gen === gen && entry.runId === runId && this.mine().includes(entry);
        this.forgetAi(entry);
        entry.q = null;
        entry.answer = { intent: 'ai', state: 'running' };
        this.renderEntry(entry);
        const run = createRun({ totalMs: TOTAL_MS, isCurrent: current });
        this.runs.add(run);
        const leaves = this.leaves;
        const started = Date.now();
        let res;
        try {
            res = await runQuestion(run, { question: entry.question, page: askContext(), lang: getLang(), labels: this.labels(), units: this.units(), send: this.aiSend || undefined });
        } finally {
            this.runs.delete(run);
        }
        if (!current()) return undefined;
        track('ask.ai');
        if (!res.ok) {
            track('ask.ai_fallback');
            track(`ask.ai_fallback.${res.reason}`);
            entry.answer = { intent: 'ai', state: 'failed', reason: res.reason, left: res.left };
            this.renderEntry(entry, { announce: true });
            return entry.answer;
        }
        track(res.reply.dropped ? 'ask.ai_dropped' : 'ask.ai_answered');
        if (Date.now() - started > AI_SLOW_MS) track('ask.ai_slow');
        entry.ai = { ...res.reply, left: res.left };
        // The last card the model asked for: a later call corrects an earlier one ("Rmesh", then "Ramesh")
        const card = res.cards[res.cards.length - 1];
        if (card) {
            entry.q = card;
            entry.busy = true;
            try {
                const answer = await this.cardAnswer(entry, res.ctx);
                if (!current()) return undefined;
                entry.answer = answer;
            } finally {
                entry.busy = false;
            }
        } else {
            entry.answer = { intent: 'ai', state: 'done' };
        }
        this.renderEntry(entry, { announce: true });
        // Said for a spoken question, or with the speaker on; while Ask is open and this is still the newest answer
        if (shouldSpeak({ byVoice: !!entry.byVoice, speaker: this.speakerOn() }) && this.leaves === leaves && this.mine()[0] === entry) await this.speak(entry.id);
        return entry.answer;
    },

    /**
     * The app's own card for the typed question Gemini's tool used (ASK-1 … ASK-8), from the same
     * role-scoped snapshot the tool read: the same figures as the pages, with this person's limits.
     * @param {Object} entry
     * @param {Rec} ctx services/ask-data.js askContext()
     */
    async cardAnswer(entry, ctx) {
        const q = entry.q;
        if (q.intent === 'item_report') return this.reportAnswer(entry);
        const a = ctx.access;
        const src = {
            bills: { purchases: ctx.data.purchases, retailSales: ctx.data.retailSales, wholesaleSales: ctx.data.wholesaleSales },
            expenses: ctx.data.expenses, stock: ctx.data.stock, items: ctx.data.items, settings: ctx.settings,
            sessions: q.intent === 'cash_gap' ? (ctx.cash?.[q.date]?.sessions || []) : [], voided: ctx.voided
        };
        const answer = answerQuestion(q, src, { role: a.role, wholesale: a.wholesale, reports: a.reports, stockReady: ctx.stockReady, today: ctx.now, limitFrom: a.limitFrom, cfg: ctx.cfg });
        if (answer.intent === 'item_stock') Object.assign(answer, { failed: !!ctx.stockFailed, approx: ctx.stockFailed ? null : AppState.stockApprox || null });
        if (answer.intent === 'cash_gap') {
            if (q.notLoaded && answer.status === 'no-session') answer.notLoaded = true;
            if (a.role === 'owner') track('ask.cash_gap');
        }
        return answer;
    },

    /** A cash day in the answer opens Today › Cash, as the Day report does. */
    openCash() {
        window.app?.nav?.showTab('day');
        setTimeout(() => window.app?.day?.showSubTab('cash'), 150);
    },

    /**
     * The card was changed by hand (or its older bills loaded): Gemini's points and summary were about
     * the card as it was, so they go (never a stale figure on screen or aloud).
     */
    forgetAi(entry) {
        if (!entry) return;
        entry.ai = null;
        this.forgetSpeech(entry);
    },

    /** Sign-out: nothing of this person's answers stays on the page, and nothing in flight comes back. */
    reset() {
        this.cancelAll();
        this.answers.forEach(a => this.forgetSpeech(a));
        this.answers = [];
        clearAskContext();
        oldest = { uid: undefined, promises: new Map() };
        const host = document.getElementById('askAnswers');
        if (host) host.innerHTML = '';
        const live = document.getElementById('askLive');
        if (live) live.textContent = '';
    },

    uid() {
        return AppState.currentUser?.uid || null;
    },

    /** Answers asked by the person signed in now (another sign-in on this phone never sees them). */
    mine() {
        const uid = this.uid();
        return this.answers.filter(a => a.uid === uid);
    },

    /** The role may see wholesale bills (all sales are retail only without it). */
    wholesale() {
        return AppState.userRole === 'owner' || can(AppState.userRole, 'wholesale', AppState.settings?.roleAccess);
    },

    /** One answer's box. */
    entryNodeHtml(a) {
        return `<div class="ask-answer" data-ask-id="${esc(a.id)}"><div class="ask-question">${esc(a.question)}</div>${this.entryHtml(a)}${this.speakHtml(a)}${this.leftHtml(a.ai || a.answer)}</div>`;
    },

    /** The whole list (a question added, Clear, sign-in): the chips hide while there are answers. */
    renderAnswers() {
        const host = document.getElementById('askAnswers');
        if (!host) return;
        this.answers = this.mine();
        host.innerHTML = this.answers.map(a => this.entryNodeHtml(a)).join('')
            + (this.answers.length ? `<button type="button" class="btn btn-sm btn-ghost ask-clear" data-onclick="ask.clear()">${esc(t('ui.ask.clear'))}</button>` : '');
        const chips = document.getElementById('askExamples');
        if (chips) chips.hidden = this.answers.length > 0;
    },

    /**
     * One answer redrawn in place (its stable id): the others and the focus stay; with `announce` the
     * screen reader hears this answer only.
     * @param {Object} entry
     * @param {{announce?: boolean}} [opts]
     */
    renderEntry(entry, { announce = false } = {}) {
        const host = document.getElementById('askAnswers');
        const node = host?.querySelector(`.ask-answer[data-ask-id="${entry.id}"]`);
        if (!node) {
            this.renderAnswers();
        } else {
            const active = /** @type {?HTMLElement} */ (document.activeElement);
            const inside = active && node.contains(active);
            const key = inside ? (active.dataset.askCtl ? `[data-ask-ctl="${active.dataset.askCtl}"]`
                : active.dataset.askSpeak ? `[data-ask-speak="${active.dataset.askSpeak}"]`
                    : [...active.classList].filter(c => c.startsWith('ask-')).map(c => `.${c}`).join('')) : '';
            const tmp = document.createElement('div');
            tmp.innerHTML = this.entryNodeHtml(entry);
            const fresh = /** @type {HTMLElement} */ (tmp.firstElementChild);
            node.replaceWith(fresh);
            if (key) /** @type {?HTMLElement} */ (fresh.querySelector(key))?.focus();
        }
        if (announce) {
            const live = document.getElementById('askLive');
            const box = host?.querySelector(`.ask-answer[data-ask-id="${entry.id}"]`);
            const first = box?.querySelector('.ask-bullets li, .ask-line');
            if (live) live.textContent = `${entry.question}: ${first?.textContent || ''}`;
        }
    },

    /** One question's answer: Gemini's points, then the app's own card when Gemini used one (D-067). */
    entryHtml(e) {
        if (!e.answer) return '';
        if (e.answer.intent === 'ai') return this.aiHtml(e.answer, e.ai, e.id);
        return (e.ai ? this.pointsHtml(e.ai) : '') + this.answerHtml(e.answer, e.id);
    },

    /** A Gemini answer with no card: "…" while it comes, a line why when it couldn't answer (and Try again), else its points. */
    aiHtml(a, ai, id = '') {
        if (a.state === 'running') return `<div class="ask-line ask-thinking" aria-busy="true">${esc(t('ui.ask.ai_thinking'))}</div>`;
        if (a.state === 'failed') {
            const line = `<div class="ask-line ask-failed">${esc(t(`ui.ask.fail_${FAIL_KEYS.has(a.reason) ? a.reason : 'error'}`))}</div>`;
            const again = id && RETRY.has(a.reason) ? `<button type="button" class="btn btn-sm ask-open ask-retry" data-onclick="ask.retry('${Helpers.escapeJsAttr(id)}')">${esc(t('ui.ask.try_again'))}</button>` : '';
            return line + again;
        }
        return ai ? this.pointsHtml(ai) : '';
    },

    /** Gemini's checked points: a tiny "AI" tag with ⓘ, the bullets (escaped text) and the app's own page buttons. */
    pointsHtml(ai) {
        const bullets = ai.bullets?.length ? `<ul class="ask-bullets">${ai.bullets.map(b => `<li>${esc(b)}</li>`).join('')}</ul>` : '';
        const advice = ai.advice ? `<div class="ask-line">${esc(t('ui.ask.ai_advice'))}</div>` : '';
        const links = (ai.links || []).filter(l => AI_LINKS[l]).map(l => `<button type="button" class="btn btn-sm ask-open" data-onclick="${AI_LINKS[l][0]}">${esc(t(AI_LINKS[l][1]))}</button>`).join('');
        if (!bullets && !advice && !links) return '';
        const tag = `<div class="ask-ai-tag"><span class="tag">${esc(t('ui.ask.ai_tag'))}</span>`
            + `<details class="ask-ai-info"><summary class="btn btn-ghost btn-sm btn-icon" aria-label="${esc(t('ui.ask.ai_info_label'))}">${icon('info', 'i-sm')}</summary>`
            + `<span class="ask-ai-note">${esc(t('ui.ask.ai_note'))}</span></details></div>`;
        return tag + bullets + advice + links;
    },

    /** "N questions left today", only below SHOW_LEFT_BELOW. */
    leftHtml(a) {
        return a && Number.isFinite(a.left) && a.left < SHOW_LEFT_BELOW ? `<div class="ask-left">${esc(tn('ui.ask.ai_left', a.left))}</div>` : '';
    },

    /**
     * An item report (ASK-5, ASK-6) from the bills on the phone, plus the ones read for a report
     * earlier in this session. Without all the bills its period needs the owner gets no figures,
     * an estimate of the reads it would take, and the confirm loads them (loadOlder); a manager
     * gets the bills on the phone only, within History's days back.
     */
    async reportAnswer(entry) {
        const now = new Date();
        const role = AppState.userRole;
        const owner = role === 'owner';
        const access = AppState.settings?.roleAccess;
        const cfg = insightsSettings(AppState.settings?.insights);
        const windowFrom = FirebaseService.isFullHistoryLoaded() ? 0 : Number(FirebaseService.getHistoryWindowStart()) || 0;
        const { loadFrom } = reportPeriod(entry.q.range, now, cfg);
        const needOlder = windowFrom > 0 && (loadFrom === null || loadFrom < windowFrom);
        const types = reportBillTypes(entry.q.billType, this.wholesale());
        const held = needOlder && owner ? types.map(type => FirebaseService.reportBillsInMemory(REPORT_COLLECTIONS[type], loadFrom)) : [];
        const covered = !needOlder || (held.length > 0 && held.every(Boolean));
        const src = {};
        types.forEach((type, i) => {
            const coll = REPORT_COLLECTIONS[type];
            const loaded = AppState[LOADED[type]] || [];
            src[coll] = needOlder && covered ? mergeReportBills(loaded, held[i].bills, FirebaseService.voidedBills(coll).map(b => b.id), windowFrom) : loaded;
        });
        const answer = answerQuestion(entry.q, { bills: src, items: AppState.items }, {
            role, wholesale: this.wholesale(), reports: can(role, 'reports', access), today: now, cfg, covered,
            limitFrom: owner ? 0 : Math.max(windowFrom, historyCutoff(role, access, now.getTime()) || 0)
        });
        if (needOlder && covered) answer.readAt = Math.min(...held.map(h => h.readAt));
        if (answer.needsOlder) {
            answer.windowFrom = windowFrom;
            // bill types already read this session cost nothing more
            answer.estimate = await this.estimate(types.filter((_, i) => !held[i]), { windowFrom, now: now.getTime(), from: loadFrom });
            // The answer (and its Load button) never waits for the stats: the quick figure is added when it comes.
            this.quickPending = this.quickFigure(answer, types.map(type => ({ type, bills: src[REPORT_COLLECTIONS[type]] })), windowFrom, now)
                .then((quick) => {
                    if (!quick) return;
                    answer.quick = quick;
                    if (entry.answer === answer && this.mine().includes(entry)) this.renderEntry(entry);
                });
        }
        return answer;
    },

    /**
     * ASK-7: an older period's figures per kind at once from Insights › Seasons' item stats (a few
     * reads, no bills), while the bill-by-bill report waits for the owner's confirm. Only for kinds
     * named, grouped by kind, with no party; null when the stats can't give it.
     */
    async quickFigure(a, sources, windowFrom, now) {
        if (a.groupBy !== 'item' || a.party || a.maybeParty || !a.kinds?.length || a.kinds.length > QUICK_MAX_KINDS) return null;
        const catalogue = new Set((AppState.items || []).map(i => i.id));
        const ids = a.kinds.map(k => k.key).filter(k => catalogue.has(k));
        const quota = getQuotaStatus();
        if (!ids.length || quota.quota.count || quota.overCap || !quickPeriodOk(a.period, now)) return null;
        try {
            const held = await FirebaseService.reportItemStats(ids);
            return held ? quickItemSummary({ kinds: a.kinds, items: AppState.items, stats: held.docs, sources, period: a.period, windowFrom, now }) : null;
        } catch (e) {
            console.warn('Ask: item stats not read:', e?.message || e);
            return null;
        }
    },

    /** About how many reads loading the older bills of these bill types takes; null when not known. */
    async estimate(types, { windowFrom, now, from }) {
        const counts = await Promise.all(types.map(async type => estimateReportReads({
            loaded: AppState[LOADED[type]], windowFrom, now, oldest: await this.oldestBill(REPORT_COLLECTIONS[type]), from
        })));
        return counts.some(n => n === null) ? null : counts.reduce((a, n) => a + n, 0);
    },

    oldestBill(collKey) {
        const uid = this.uid();
        if (oldest.uid !== uid) oldest = { uid, promises: new Map() };
        const cache = oldest;
        if (!cache.promises.has(collKey)) {
            const promise = FirebaseService.oldestBillTime(collKey).catch((e) => {
                console.warn('Ask: oldest bill not read:', e?.message || e);
                if (cache.promises.get(collKey) === promise) cache.promises.delete(collKey);
                return null;
            });
            cache.promises.set(collKey, promise);
        }
        return cache.promises.get(collKey);
    },

    /** The owner's confirm, then one read of the older bills of the report's bill types (owner only). */
    async loadOlder(id) {
        const entry = this.mine().find(e => e.id === id);
        const a = entry?.answer;
        if (!a?.needsOlder || entry.busy || !Exporter.allowed()) return;
        const quota = getQuotaStatus();
        if (quota.quota.count || quota.overCap) {
            entry.answer = { ...a, stopped: true };
            if (this.mine().includes(entry)) this.renderEntry(entry);
            return;
        }
        const text = a.estimate ? t('msg.ask.load_confirm', { count: a.estimate.toLocaleString('en-IN') }) : t('msg.ask.load_confirm_unknown');
        if (!(await UIManager.showModal(text, t('msg.ask.load_title'), true, { confirmLabel: t('ui.confirm.load_bills') }))) return;
        entry.busy = true;
        this.forgetAi(entry);
        entry.answer = { ...a, loading: true, failed: false };
        if (this.mine().includes(entry)) this.renderEntry(entry);
        try {
            for (const type of reportBillTypes(a.billType, this.wholesale())) {
                await FirebaseService.readReportBills(REPORT_COLLECTIONS[type], a.period.loadFrom);
            }
            entry.answer = await this.reportAnswer(entry);
        } catch (e) {
            console.warn('Ask: older bills not read:', e?.message || e);
            entry.answer = { ...a, loading: false, failed: true };
        } finally {
            entry.busy = false;
        }
        if (this.mine().includes(entry)) this.renderEntry(entry);
    },

    /** "Change": the report's bills, period or grouping picked by hand, answered again. */
    async changeReport(id, field, value) {
        const entry = this.mine().find(e => e.id === id);
        const allowed = { billType: REPORT_TYPES, range: REPORT_PRESETS, groupBy: REPORT_GROUPS }[field];
        if (!entry || entry.busy || entry.q?.intent !== 'item_report' || !allowed?.includes(value) || entry.q[field] === value) return;
        const q = { ...entry.q, [field]: value };
        // another bill type has other kinds
        if (field === 'billType') delete q.keys;
        await this.rerun(entry, q, field);
    },

    /** A kind added to or taken out of the report by hand. */
    async toggleKind(id, key) {
        const entry = this.mine().find(e => e.id === id);
        const a = entry?.answer;
        if (!a?.pool?.some(k => k.key === key) || entry.busy) return;
        const on = new Set((a.kinds || []).map(k => k.key));
        if (on.has(key)) on.delete(key); else on.add(key);
        await this.rerun(entry, { ...entry.q, keys: [...on] });
        const chips = [...document.querySelectorAll(`[data-ask-ctl="${entry.id}-kinds"] .ask-kind`)];
        chips[(entry.answer?.pool || []).findIndex(k => k.key === key)]?.focus();
    },

    async rerun(entry, q, field) {
        entry.busy = true;
        this.forgetAi(entry);
        try {
            entry.q = q;
            entry.answer = await this.reportAnswer(entry);
        } finally {
            entry.busy = false;
        }
        if (this.mine().includes(entry)) this.renderEntry(entry);
        if (field) document.querySelector(`[data-ask-ctl="${entry.id}-${field}"]`)?.focus();
    },

    /** The report as an Excel book (Summary + one sheet per group), or CSV (owner only, Exporter). */
    async download(id, format) {
        const a = this.mine().find(e => e.id === id)?.answer;
        if (!a?.report || a.report.kgOnly) return false;
        let fmt = format === 'csv' ? 'csv' : 'xlsx';
        if (fmt === 'xlsx' && Exporter.allowed()) {
            try {
                await ensureXLSXWriter();
            } catch (e) {
                console.warn('Ask: Excel not loaded:', e?.message || e);
                UIManager.showToast(t('msg.ask.excel_offline'));
                fmt = 'csv';
            }
        }
        const lang = getLang();
        const label = this.periodLabel(a.period.preset);
        return Exporter.run({
            kind: 'ask', format: fmt, period: { ...reportDays(a.period, new Date()), label }, rows: a.report.rowCount,
            // party names in the file: grouped by party, a party column (by month) or one party's bills
            names: a.report.groupBy !== 'item' || !!a.report.party,
            produce: (stamp) => {
                const sheets = reportSheets(a.report, { lang, stamp: stampPairs(stamp, lang) });
                const name = exportFilename(stamp, 'item-report', fmt);
                return fmt === 'xlsx'
                    ? Exporter.saveWorkbook(sheets, name)
                    : Exporter.saveBlob(new Blob([reportCsv(sheets)], { type: 'text/csv;charset=utf-8;' }), name, { shareFirst: false });
            }
        });
    },

    periodLabel(preset) {
        return t(`ui.ask.period_${String(preset).replace(/-/g, '_')}`);
    },

    /** "Change": the report's bills, period, grouping and kinds, picked by hand. */
    controlsHtml(a, id, itemName) {
        const jsId = Helpers.escapeJsAttr(id);
        const select = (field, value, options) => `<label class="ask-change-field">${esc(t(`ui.ask.change_${field}`))}`
            + `<select data-ask-ctl="${esc(`${id}-${field}`)}" data-onchange="ask.changeReport('${jsId}', '${Helpers.escapeJsAttr(field)}', this.value)">`
            + options.map(([v, label]) => `<option value="${esc(v)}"${v === value ? ' selected' : ''}>${esc(label)}</option>`).join('')
            + '</select></label>';
        const types = REPORT_TYPES.filter(tp => tp !== 'wholesale' || this.wholesale());
        const on = new Set((a.kinds || []).map(k => k.key));
        const chips = (a.pool || []).map(k => `<button type="button" class="chip ask-kind" aria-pressed="${on.has(k.key) ? 'true' : 'false'}" `
            + `data-onclick="ask.toggleKind('${jsId}', '${Helpers.escapeJsAttr(k.key)}')">${esc(itemName(k) || t('ui.ask.no_item_name'))}</button>`).join('');
        return `<div class="ask-change">${select('billType', a.billType, types.map(tp => [tp, t(`ui.ask.type_${tp}`)]))}`
            + select('range', a.period.preset, REPORT_PRESETS.map(p => [p, this.periodLabel(p)]))
            + select('groupBy', a.groupBy, REPORT_GROUPS.map(g => [g, t(`ui.ask.group_${g}`)]))
            + '</div>'
            + (chips ? `<div class="ask-kinds" role="group" data-ask-ctl="${esc(`${id}-kinds`)}" aria-label="${esc(t('ui.ask.change_kinds'))}">${chips}</div>` : '');
    },

    /** ASK-7 quick figure lines ('' when there is none). */
    quickHtml(a, { line, label }) {
        const q = a.quick;
        if (!q) return '';
        const figures = (x) => ({ kg: formatKg(x.kg), rate: x.avgRate === null ? '—' : formatRate(x.avgRate), amount: formatRupees(x.amount) });
        let html = line(t(a.billType === 'purchase' ? 'ui.ask.quick_head_purchase' : 'ui.ask.quick_head_sale'));
        html += q.groups.length
            ? q.groups.map(g => line(t('ui.ask.report_kind', { name: label(g), ...figures(g.totals), bills: bills(g.totals.bills) }))).join('')
            : line(t('ui.ask.report_none'));
        if (q.groups.length > 1) html += line(t('ui.ask.quick_total', { name: t('ui.ask.total_kinds'), ...figures(q.totals) }));
        if (q.left.length) html += line(t('ui.ask.quick_left', { names: q.left.map(label).join(', ') }));
        return html;
    },

    /** One item report answer (ASK-5, ASK-6) as HTML. */
    reportHtml(a, id, { line, choose, itemName }) {
        if (a.notAllowed) return line(t('ui.ask.report_not_allowed'));
        const lang = getLang();
        const named = (k) => itemName(k) || t('ui.ask.no_item_name');
        const controls = this.controlsHtml(a, id, itemName);
        let html = line(t('ui.ask.report_head', { type: t(`ui.ask.type_${a.billType}`), period: this.periodLabel(a.period.preset) }))
            + (a.party ? line(t('ui.ask.report_party', { name: a.party })) : '')
            + (a.retailOnly ? line(t('ui.ask.report_retail_only')) : '');
        if (a.partyMatches) return html + choose(a.partyMatches, a.partyMore) + controls;
        if (a.notItems) return html + line(t('ui.ask.report_not_item', { words: a.notItems.join(' ') })) + controls;
        if (a.kinds && !a.kinds.length && !a.noKinds && !a.needsOlder && a.limited === undefined) {
            return html + (a.near.length ? choose(a.near.map(named), a.nearMore) : line(t('ui.ask.report_nothing_named', { name: a.subject }))) + controls;
        }
        html += a.kinds === null ? line(t('ui.ask.report_all_items'))
            : a.kinds.length ? line(t('ui.ask.report_kinds', { names: a.kinds.map(named).join(', ') }))
                : line(t(a.noKinds ? 'ui.ask.report_pick_kind' : 'ui.ask.report_no_item_here', { name: a.subject }));
        if (a.near.length && !a.picked) html += line(t('ui.ask.report_not_included', { names: a.near.map(named).join(', ') }));
        if (a.noKinds) return html + controls;
        if (a.limited !== undefined) return html + line(t('ui.ask.report_limited', { date: formatDay(a.limited, { lang }) })) + controls;
        if (a.needsOlder) {
            if (a.stopped) return html + line(t('ui.ask.report_quota')) + controls;
            const quickHtml = this.quickHtml(a, { line, label: named });
            if (a.loading) return html + quickHtml + line(t('ui.ask.report_loading'));
            return html + quickHtml + line(t(a.failed ? 'ui.ask.report_load_failed' : 'ui.ask.report_needs_older', { date: formatDay(a.windowFrom, { lang }) }))
                + (quickHtml ? line(t('ui.ask.quick_exact')) : '')
                + `<button type="button" class="btn btn-sm ask-open ask-load" data-onclick="ask.loadOlder('${Helpers.escapeJsAttr(id)}')">${esc(t('ui.ask.report_load'))}</button>`
                + controls;
        }
        const r = a.report;
        if (!r) return html + controls;
        const shown = r.groups.filter(g => g.totals.bills);
        if (!shown.length) return html + line(t('ui.ask.report_none')) + controls;
        const label = (g) => groupLabel(r, g, lang);
        if (r.kgOnly) {
            const kg = (name, x) => line(t('ui.ask.report_kind_kg', { name, kg: formatKg(x.kg), bills: bills(x.bills) }));
            html += shown.map(g => kg(label(g), g.totals)).join('');
            if (shown.length > 1) html += kg(t(totalLabelKey(r)), r.totals);
            return html + controls;
        }
        const figures = (x) => ({ kg: formatKg(x.kg), rate: x.avgRate === null ? '—' : formatRate(x.avgRate), amount: formatRupees(x.amount), net: moneyText(x.net), bills: bills(x.bills) });
        html += shown.map(g => line(t('ui.ask.report_kind', { name: label(g), ...figures(g.totals) }))).join('');
        if (shown.length > 1) html += line(t('ui.ask.report_kind', { name: t(totalLabelKey(r)), ...figures(r.totals) }));
        if (r.billType === 'purchase') html += line(t('ui.ask.report_after_labour', figures(r.totals)));
        if (r.totals.billsTotal !== null) html += line(t('ui.ask.report_bills_total', { amount: formatRupees(r.totals.billsTotal) }));
        if (a.readAt) html += line(t('ui.ask.report_as_of', { time: formatDayTime(a.readAt, { lang }) }));
        if (Exporter.allowed()) {
            html += `<button type="button" class="btn btn-sm ask-open ask-xlsx" data-onclick="ask.download('${Helpers.escapeJsAttr(id)}', 'xlsx')">${esc(t('ui.ask.download_excel'))}</button>`
                + `<button type="button" class="btn btn-sm ask-open ask-csv" data-onclick="ask.download('${Helpers.escapeJsAttr(id)}', 'csv')">${esc(t('ui.ask.download_csv'))}</button>`;
        }
        return html + controls;
    },

    /**
     * ASK-8 as HTML: the gap, each cause with its bill as a button (History's bill, the same call as
     * Anomalies), the best explanation, what to ask the worker and the side findings. Every figure
     * comes from utils/cash-gap.js; text from t(), escaped; ids only through escapeJsAttr.
     */
    gapHtml(a, line) {
        const lang = getLang();
        const day = a.date ? formatDay(a.date, { lang }) : '';
        const signed = (n) => `${n > 0 ? '+' : ''}${moneyText(n)}`;
        const openCash = `<button type="button" class="btn btn-sm ask-open" data-onclick="ask.openCash()">${esc(t('ui.ask.open_today'))}</button>`;
        const billLabel = (c) => (c.billNumber ? `#${c.billNumber}` : t('ui.ask.gap_bill'));
        if (a.notAllowed) return line(t('ui.ask.gap_owner_only'));
        if (a.otherDay) return line(t('ui.ask.gap_other_day')) + openCash;
        if (a.notLoaded) return line(t('ui.ask.gap_not_loaded', { day })) + openCash;
        if (a.status === 'no-session') return line(t('ui.ask.gap_no_session', { day })) + openCash;
        if (a.status === 'open') return line(t('ui.ask.gap_open', { day })) + openCash;
        if (a.status === 'not-counted') return line(t('ui.ask.gap_not_counted', { day })) + openCash;
        const head = line(t('ui.ask.gap_head', { day, expected: moneyText(a.expected), counted: moneyText(a.counted), diff: signed(a.difference) }));
        if (a.status === 'normal') return head + line(t('ui.ask.gap_normal', { limit: formatRupees(GAP_NORMAL_BELOW) })) + openCash;
        const causeText = (c) => {
            if (c.check === 'split') return t('ui.ask.gap_split', { amount: moneyText(c.amount), total: moneyText(c.total), cash: moneyText(c.cash) });
            if (c.check === 'cancelled') return t('ui.ask.gap_cancelled', { amount: moneyText(c.amount) });
            if (c.check === 'duplicate') return t('ui.ask.gap_duplicate', { amount: moneyText(c.amount) });
            return t('ui.ask.gap_changed', { live: moneyText(c.total), saved: moneyText(c.cash) });
        };
        const causes = a.causes.length
            ? line(t('ui.ask.gap_causes')) + a.causes.map(c => `<div class="ask-line">${c.billId ? `${billButton(c.billType, c.billId, billLabel(c))} ` : ''}`
                + `${esc(`${causeText(c)} ${t('ui.ask.gap_if', { after: signed(c.after) })}`)}</div>`).join('')
            : line(t('ui.ask.gap_no_causes'));
        const byId = new Map(a.causes.map(c => [c.id, c]));
        const bestCauses = a.best ? a.best.ids.map(cid => byId.get(cid)).filter(Boolean) : [];
        const best = a.best
            ? line(t('ui.ask.gap_best', { causes: bestCauses.map(c => (c.billId ? billLabel(c) : t('ui.ask.gap_changed_short'))).join(' + '), after: signed(a.best.after) }))
            : '';
        const sale = (c) => (c.billType === 'purchase' ? 'purchase' : 'sale');
        const questions = (bestCauses.length ? bestCauses : a.causes.slice(0, 3)).filter(c => c.billId).map(c => {
            const params = { bill: billLabel(c), total: moneyText(c.total), amount: moneyText(c.amount) };
            const key = c.check === 'duplicate' ? 'ui.ask.gap_q_duplicate' : `ui.ask.gap_q_${c.check}_${sale(c)}`;
            return line(t(key, params));
        });
        const ask = questions.length ? line(t('ui.ask.gap_ask_head')) + questions.join('') : '';
        const side = a.side.length
            ? line(t('ui.ask.gap_side_head')) + a.side.map(s => {
                const expense = `<button type="button" class="btn btn-sm btn-ghost ask-bill" data-onclick="expenses.viewExpenseDetails('${Helpers.escapeJsAttr(s.expenseId)}', 'business')">${esc(t('ui.ask.gap_expense'))}</button>`;
                const bill = s.billId ? billButton(s.billType, s.billId, s.billNumber ? `#${s.billNumber}` : t('ui.ask.gap_bill')) : '';
                const text = s.billId
                    ? t('ui.ask.gap_side_due_bill', { amount: moneyText(s.amount), name: s.name, bill: s.billNumber ? `#${s.billNumber}` : t('ui.ask.gap_bill'), due: moneyText(s.due) })
                    : t('ui.ask.gap_side_due', { amount: moneyText(s.amount), name: s.name });
                return `<div class="ask-line">${expense}${bill ? ` ${bill}` : ''} ${esc(text)}</div>`;
            }).join('')
            : '';
        return head + causes + best + ask + side + line(t('ui.ask.gap_checks_only')) + openCash;
    },

    /** One answer as HTML (text from t(), names escaped). */
    answerHtml(a, id) {
        const line = (text) => `<div class="ask-line">${esc(text)}</div>`;
        const open = a.page ? `<button type="button" class="btn btn-sm ask-open" data-onclick="nav.showTab('${a.page}', event)">${esc(t(PAGE_NAMES[a.page]))}</button>` : '';
        const choose = (names, more) => line(t('ui.ask.did_you_mean', { names: names.join(', ') }))
            + (more ? line(tn('ui.ask.and_more', more)) : '');
        const itemName = (n) => (getLang() === 'hi' && n.hindiName ? n.hindiName : n.name);

        switch (a.intent) {
        case 'ai':
            return this.aiHtml(a);

        case 'sales_today':
        case 'purchases_today':
        case 'expenses_today':
            return line(t(`ui.ask.ans_${a.intent}`, { amount: formatRupees(a.amount), bills: bills(a.count), entries: tn('ui.ask.entries_count', a.count) })) + open;
        case 'total_due':
            return line(t('ui.ask.ans_total_receive', { amount: formatRupees(a.receive), parties: parties(a.receiveCount) }))
                + line(t('ui.ask.ans_total_pay', { amount: formatRupees(a.pay), parties: parties(a.payCount) })) + open;
        case 'party_due':
            if (!a.name) {
                return (a.matches.length ? choose(a.matches, a.more) : line(t('ui.ask.no_party', { name: a.subject }))) + open;
            }
            return (a.receive ? line(t('ui.ask.ans_party_receive', { name: a.name, amount: formatRupees(a.receive.total), bills: bills(a.receive.count) })) : '')
                + (a.pay ? line(t('ui.ask.ans_party_pay', { name: a.name, amount: formatRupees(a.pay.total), bills: bills(a.pay.count) })) : '')
                + open;
        case 'item_report':
            return this.reportHtml(a, id, { line, choose, itemName });
        case 'cash_gap':
            return this.gapHtml(a, line);
        case 'item_stock':
            if (a.needsItem) return line(t('ui.ask.which_item'));
            if (a.failed) return line(t('ui.ask.stock_failed')) + open;
            if (a.updating) return line(t('ui.ask.stock_updating')) + open;
            if (!a.name) {
                return (a.matches.length ? choose(a.matches.map(itemName), a.more) : line(t('ui.ask.no_item', { name: a.subject }))) + open;
            }
            return line(a.limited ? t('ui.ask.ans_stock_available', { name: itemName(a) })
                : a.quantity > 0 ? t('ui.ask.ans_stock', { name: itemName(a), kg: formatKg(a.quantity) })
                    : t('ui.ask.ans_stock_none', { name: itemName(a) }))
                + (a.approx ? line(pickLang(approxStockNote(a.approx))) : '') + open;
        default:
            return '';
        }
    }
};

// Leaving Ask stops the voice (D-055); going offline or the owner's switch redraw its state (D-067)
if (typeof window !== 'undefined') {
    window.addEventListener('aadhat:tabshown', (e) => {
        if (e?.detail?.tabId === 'ask') return;
        AskManager.leaves++;
        AskManager.cancelMic();
        AskManager.stopSpeaking();
    });
    const redraw = () => {
        if (!document.getElementById('askInput')) return;
        AskManager.applyState();
        AskManager.renderChips();
        AskManager.renderAnswers();
    };
    window.addEventListener('online', redraw);
    window.addEventListener('offline', redraw);
    window.addEventListener('happa:askstate', redraw);
}
