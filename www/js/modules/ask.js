/**
 * @fileoverview Ask page (#88): a box for questions. With the owner's "AI answers in Ask" switch on
 * and the phone online, every question goes to Gemini first (ASK-9, D-033: utils/ask-ai.js, read-only
 * tools over the phone's data, checked answers); otherwise, and whenever AI can't answer, utils/ask.js
 * understands the question by its words and answers with the home pages' own functions, offline.
 * This module gathers AppState and renders. Imported on first open.
 * @module modules/ask
 */

import { AppState } from '../utils/state.js';
import { Helpers } from '../utils/helpers.js';
import { FirebaseService } from '../firebase/firestore-service.js';
import { t, tn, getLang } from '../i18n/index.js';
import { formatKg, formatRate, formatRupees, moneyText } from '../utils/money.js';
import { can } from '../utils/role-access.js';
import { parseQuestion, answerQuestion, cashGapDate } from '../utils/ask.js';
import { CashManagementManager } from './cash-management.js';
import { GAP_NORMAL_BELOW } from '../utils/cash-gap.js';
import { QUESTION_MAX, SHOW_LEFT_BELOW, aiKilled, aiUsesLeft, nextAiUse, perMinute, refundAiUse } from '../utils/ask-ai-gate.js';
import { askAiOn } from '../ui/ask-ai-setting.js';
import { ASK_HINTS, askContext, clearAskContext } from '../ui/ask-shortcut.js';
import { safeSetItem } from '../utils/storage-full.js';
import { todayLocalISO } from '../utils/dates.js';
import { pickReplayBase } from '../utils/finance-calc.js';
import { historyLoadedFrom, isFullHistoryLoaded } from '../utils/history-window.js';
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
import { SPEAKER_KEY, heardQuestion, shouldSpeak, speakerOn, speechLang, spokenSummary } from '../utils/ask-speech.js';
import { voiceEngine } from '../ui/voice-mic.js';
import { localVoice, onVoicesChanged, speakText, stopSpeech } from '../ui/local-voice.js';

const esc = (s) => Helpers.escapeHtml(String(s ?? ''));
/** Suggestion chips (generic, never a party or item name): the last two only with AI answers. */
const CHIPS = ['sales', 'due', 'expenses', 'summary', 'stock_alerts'];
const AI_CHIPS = new Set(['summary', 'stock_alerts']);
const CHIPS_MAX = 5;
/** AI answers' page buttons: page → handler and label. */
const AI_LINKS = {
    today: ["nav.showTab('day', event)", 'ui.nav.today'], cash: ['ask.openCash()', 'ui.ask.link_cash'],
    money: ["nav.showTab('money', event)", 'ui.nav.money'], dues: ["nav.showTab('due', event)", 'ui.nav.outstanding_short'],
    stock: ["nav.showTab('stock', event)", 'ui.nav.stocks'], insights: ["nav.showTab('insights', event)", 'ui.nav.insights'],
    statements: ["nav.showTab('statements', event)", 'ui.nav.statements'], history: ["nav.showTab('history', event)", 'ui.nav.history']
};
const MAX_ANSWERS = 10;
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
/** Today's AI questions on this phone, per owner (`<key>.<uid>`: {day, count}). */
const AI_USES_KEY = 'happa.askAiUses';
/** The last minute's AI question times on this phone, per owner. */
const AI_TIMES_KEY = 'happa.askAiTimes';
/** The kill switch (settings/app) is read again at most this often while asking. */
const KILL_CHECK_MS = 60000;
let killCheckedAt = 0;
/** An AI answer slower than this counts as slow (usage counter). */
const AI_SLOW_MS = 15000;
const readJson = (key) => { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; } };
/** The oldest bill's time per collection: one read per signed-in person, shared by questions asked meanwhile. */
let oldest = { uid: undefined, promises: new Map() };

export const AskManager = {
    answers: [],
    /** The answer being read aloud (its id), or null. */
    speaking: null,
    /** Bumped on every start and stop, so a stopped utterance's late "end" changes nothing. */
    speakToken: 0,
    /** The mic's listen while it runs (voice-billing.js openSession). */
    session: null,
    micBusy: false,
    micCancelled: false,
    /** Counts leaving the Ask page: an answer that comes after the person left is not said. */
    leaves: 0,

    init() {
        this.renderChips();
        this.renderAnswers();
        this.setPlaceholder(askContext());
        this.applyVoice();
        const input = document.getElementById('askInput');
        if (input && !window.matchMedia?.('(pointer: coarse)')?.matches) input.focus();
    },

    /** D-055: the mic shows where this device can listen, the speaker switch where it has a voice. */
    applyVoice() {
        const mic = document.getElementById('askMic');
        if (mic) mic.hidden = !voiceEngine();
        const box = document.getElementById('askSpeaker');
        if (box) {
            box.hidden = !this.canSpeak();
            box.setAttribute('aria-pressed', this.speakerOn() ? 'true' : 'false');
        }
        if (!this.voicesHooked && !this.canSpeak()) {
            // Chrome fills its voice list after the first ask
            this.voicesHooked = true;
            onVoicesChanged(() => {
                this.voicesHooked = false;
                if (this.canSpeak()) { this.applyVoice(); this.renderAnswers(); }
            });
        }
    },

    /** An on-device voice in English or Hindi exists. */
    canSpeak() {
        return !!(localVoice('en-IN') || localVoice('hi-IN'));
    },

    speakerOn() {
        return speakerOn(typeof localStorage === 'undefined' ? null : localStorage);
    },

    /** The "Read answers aloud" switch (per device). */
    toggleSpeaker() {
        const on = !this.speakerOn();
        safeSetItem(SPEAKER_KEY, on ? '1' : '0');
        if (!on) this.stopSpeaking();
        this.applyVoice();
        return on;
    },

    /**
     * The mic: listen to the question (to the first pause), then ask it and say the answer.
     * Tapped while listening: stop and use what was heard.
     */
    async mic() {
        if (this.session) {
            this.session.stop();
            return undefined;
        }
        if (this.micBusy) return undefined;
        const engine = voiceEngine();
        if (!engine) {
            UIManager.showToast(t('msg.ask.mic_unavailable'), 5000);
            return undefined;
        }
        this.micBusy = true;
        this.micCancelled = false;
        this.stopSpeaking();
        const input = /** @type {?HTMLInputElement} */ (document.getElementById('askInput'));
        const lang = getLang() === 'hi' ? 'hi-IN' : 'en-IN';
        let V = null;
        let heard = [];
        const typed = input?.value || '';
        try {
            V = await import('./voice-billing.js');
            if (engine === 'native') {
                const plugin = window.Capacitor?.Plugins?.SpeechRecognition;
                if (!plugin) throw new Error('unavailable');
                const { available } = await plugin.available();
                if (!available) throw new Error('no-recogniser');
                if ((await V.micPermission(plugin)) === 'denied') throw new Error('not-allowed');
            }
            this.session = V.openSession(engine, lang, { onPartial: (text) => { if (input) input.value = text; } });
            this.session.finishOnSilence();
            this.setListening(true);
            heard = await this.session.result;
        } catch (e) {
            if (input) input.value = typed;
            const key = V ? V.voiceErrorKey(e?.message || e) : 'msg.voice.failed';
            if (key) UIManager.showToast(t(key), 5000);
            return undefined;
        } finally {
            this.session = null;
            this.micBusy = false;
            this.setListening(false);
        }
        if (this.micCancelled) return undefined;
        const question = heardQuestion(heard);
        if (!question) {
            if (input) input.value = typed;
            UIManager.showToast(t('msg.voice.no_speech'));
            return undefined;
        }
        track('ask.voice');
        if (input) input.value = '';
        return this.ask(question, { byVoice: true });
    },

    /** Leaving Ask or signing out while the mic listens: drop what was heard, say nothing. */
    cancelMic() {
        if (!this.session) return;
        this.micCancelled = true;
        this.session.abort();
    },

    setListening(on) {
        const btn = document.getElementById('askMic');
        if (btn) {
            btn.classList.toggle('voice-listening', on);
            btn.setAttribute('aria-pressed', on ? 'true' : 'false');
            const label = t(on ? 'ui.ask.mic_stop' : 'ui.ask.mic');
            btn.setAttribute('aria-label', label);
            btn.setAttribute('title', label);
        }
        const input = document.getElementById('askInput');
        if (input) {
            if (on) input.placeholder = t('ui.ask.listening');
            else this.setPlaceholder(askContext());
        }
    },

    /** The answer's lines as shown (AI points first, then the app's lines), outside the Change controls. */
    answerLines(id) {
        const el = document.querySelector(`#askAnswers .ask-answer[data-ask-id="${id}"]`);
        if (!el) return [];
        return [...el.querySelectorAll('.ask-bullets li, .ask-line')]
            .filter(n => !n.closest('.ask-change, .ask-ai-tag'))
            .map(n => n.textContent || '');
    },

    /**
     * Reads one answer's short summary aloud (D-055): utils/ask-speech.js picks 1-2 sentences of
     * what the answer shows, contact info removed; an on-device voice says it.
     * @returns {boolean} true when it is being said
     */
    speak(id) {
        const entry = this.mine().find(e => e.id === id);
        if (!entry?.answer || entry.answer.state === 'running') return false;
        const text = spokenSummary(this.answerLines(id));
        if (!text) return false;
        const token = ++this.speakToken;
        const ok = speakText(text, speechLang(text), {
            onEnd: () => {
                if (this.speakToken !== token) return;
                this.speaking = null;
                this.updateSpeakButtons();
            }
        });
        if (!ok) {
            this.speaking = null;
            this.updateSpeakButtons();
            return false;
        }
        this.speaking = id;
        this.updateSpeakButtons();
        track('ask.spoken');
        return true;
    },

    /** An answer's Listen / Stop button. */
    toggleSpeak(id) {
        if (this.speaking === id) {
            this.stopSpeaking();
            return false;
        }
        const ok = this.speak(id);
        if (!ok) UIManager.showToast(t('msg.ask.no_voice'), 4000);
        return ok;
    },

    stopSpeaking() {
        if (this.speaking === null) return;
        this.speakToken++;
        this.speaking = null;
        stopSpeech();
        this.updateSpeakButtons();
    },

    updateSpeakButtons() {
        document.querySelectorAll('#askAnswers [data-ask-speak]').forEach((b) => {
            const on = /** @type {HTMLElement} */ (b).dataset.askSpeak === this.speaking;
            b.textContent = t(on ? 'ui.ask.speak_stop' : 'ui.ask.speak');
            b.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
    },

    /** An answer's Listen button ('' while it is still coming or this device has no voice). */
    speakHtml(entry) {
        if (!entry.answer || entry.answer.state === 'running' || !this.canSpeak()) return '';
        const on = this.speaking === entry.id;
        return `<button type="button" class="btn btn-sm btn-ghost ask-speak" data-ask-speak="${esc(entry.id)}" aria-pressed="${on ? 'true' : 'false'}" `
            + `data-onclick="ask.toggleSpeak('${Helpers.escapeJsAttr(entry.id)}')">${esc(t(on ? 'ui.ask.speak_stop' : 'ui.ask.speak'))}</button>`;
    },

    /** From the app-bar button: the box focused (phones too), with the page's hint as placeholder. */
    focus(fromPage = '') {
        this.setPlaceholder(fromPage);
        const input = document.getElementById('askInput');
        if (input) setTimeout(() => input.focus(), 120);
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
        const ai = askAiOn();
        const list = CHIPS.filter(k => ai || !AI_CHIPS.has(k)).slice(0, CHIPS_MAX).map(k => t(`ui.ask.chip_${k}`));
        host.innerHTML = list
            .map(q => `<button type="button" class="chip ask-example" data-onclick="ask.ask('${Helpers.escapeJsAttr(q)}')">${esc(q)}</button>`)
            .join('');
        host.hidden = this.mine().length > 0;
    },

    /** Clear the answers: the chips come back. */
    clear() {
        this.stopSpeaking();
        const uid = this.uid();
        this.answers = this.answers.filter(a => a.uid !== uid);
        this.renderAnswers();
    },

    submit(event) {
        event?.preventDefault?.();
        const input = document.getElementById('askInput');
        const text = String(input?.value || '').trim();
        if (!text) return;
        if (input) input.value = '';
        return this.ask(text);
    },

    async ask(text, { byVoice = false } = {}) {
        const question = String(text || '').trim().slice(0, QUESTION_MAX);
        if (!question) return undefined;
        this.stopSpeaking();
        // Both answer paths add their entry with the next id before their first wait
        const id = `a${seq + 1}`;
        const leaves = this.leaves;
        const answer = askAiOn() ? await this.aiAnswer(question) : await this.localAnswer(question);
        // Said only while it is still the newest answer: a slower earlier one never talks over a later question
        if (shouldSpeak({ byVoice, speaker: this.speakerOn() }) && this.leaves === leaves && this.mine()[0]?.id === id) this.speak(id);
        return answer;
    },

    /** Adds the entry (or puts its new answer in place) and redraws. */
    show(entry, replace) {
        if (!replace) this.answers = [entry, ...this.mine()].slice(0, MAX_ANSWERS);
        this.renderAnswers();
        return entry.answer;
    },

    /**
     * The word parser's answer (ASK-1 … ASK-8), offline; `replace`: the AI entry it stands in for.
     * @param {string} text
     * @param {?Object} [replace]
     */
    async localAnswer(text, replace = null) {
        const q = parseQuestion(text);
        const entry = replace || { uid: this.uid(), id: `a${++seq}`, question: text };
        entry.q = q;
        if (q.intent === 'cash_gap') {
            entry.answer = await this.cashGapAnswer(q);
            return this.show(entry, replace);
        }
        if (q.intent === 'item_report') {
            if (!replace) entry.answer = null;
            entry.answer = await this.reportAnswer(entry);
            return this.show(entry, replace);
        }
        let stockReady = true;
        let stockFailed = false;
        if (q.intent === 'item_stock' && q.subject) {
            try {
                await FirebaseService.getStock();
            } catch (e) {
                console.warn('Ask: stock not loaded:', e?.message || e);
                stockFailed = true;
            }
            stockReady = !stockFailed && AppState.stockReady !== false;
        }
        const answer = answerQuestion(q, {
            bills: { purchases: AppState.purchaseHistory, retailSales: AppState.retailSalesHistory, wholesaleSales: AppState.salesHistory },
            expenses: AppState.expensesHistory,
            stock: AppState.stock,
            items: AppState.items,
            settings: AppState.settings
        }, {
            role: AppState.userRole,
            wholesale: can(AppState.userRole, 'wholesale', AppState.settings?.roleAccess),
            stockReady,
            today: new Date()
        });
        if (answer.intent === 'item_stock') Object.assign(answer, { failed: stockFailed, approx: stockFailed ? null : AppState.stockApprox || null });
        entry.answer = answer;
        return this.show(entry, replace);
    },

    /**
     * ASK-9 (D-033): Gemini first. Shows "…" at once, then the checked AI answer; when AI can't
     * answer (offline, a limit, the kill switch, an error, nothing checked), the word parser's.
     * @param {string} text
     */
    async aiAnswer(text) {
        const page = askContext();
        const entry = { uid: this.uid(), id: `a${++seq}`, question: text, answer: { intent: 'ai', state: 'running' } };
        this.show(entry);
        const started = Date.now();
        const res = await this.runAskAi(text, page).catch(err => ({ ok: false, reason: 'error', err }));
        track('ask.ai');
        if (res.ok) {
            entry.answer = { intent: 'ai', state: 'done', ...res.reply, left: res.left };
            track(res.reply.dropped ? 'ask.ai_dropped' : 'ask.ai_answered');
            if (Date.now() - started > AI_SLOW_MS) track('ask.ai_slow');
            if (this.mine().includes(entry)) this.renderAnswers();
            return entry.answer;
        }
        track('ask.ai_fallback');
        track(`ask.ai_fallback.${res.reason}`);
        const answer = await this.localAnswer(text, entry);
        if (answer && typeof answer === 'object') answer.left = res.left;
        if (this.mine().includes(entry)) this.renderAnswers();
        return answer;
    },

    /**
     * One AI question within the guardrails (docs/ai.md): online, the kill switch, 50 a day and 5 a
     * minute on this phone, a total time limit. Resolves {ok, reply, left} or {ok: false, reason, left}.
     */
    async runAskAi(text, page) {
        const uid = this.uid() || '';
        const day = todayLocalISO();
        const usesKey = `${AI_USES_KEY}.${uid}`;
        const record = readJson(usesKey);
        const left = aiUsesLeft(record, day);
        if (typeof navigator !== 'undefined' && navigator.onLine === false) return { ok: false, reason: 'offline', left };
        if (left <= 0) return { ok: false, reason: 'limit', left };
        const timesKey = `${AI_TIMES_KEY}.${uid}`;
        const minute = perMinute(readJson(timesKey), Date.now());
        if (!minute.ok) return { ok: false, reason: 'rate', left };
        // Charged before any wait, so questions asked meanwhile see it; given back when the kill switch says no
        safeSetItem(usesKey, JSON.stringify(nextAiUse(record, day)));
        safeSetItem(timesKey, JSON.stringify(minute.times));
        const refund = (reason) => {
            safeSetItem(usesKey, JSON.stringify(refundAiUse(readJson(usesKey), day)));
            return { ok: false, reason, left };
        };
        try {
            const settings = await FirebaseService.loadAppSettings({ refresh: Date.now() - killCheckedAt > KILL_CHECK_MS });
            killCheckedAt = Date.now();
            if (aiKilled(settings)) return refund('killed');
        } catch (e) {
            return refund('settings');
        }
        const nowLeft = left - 1;
        const [AI, help] = await Promise.all([import('../utils/ask-ai.js'), this.helpIndex()]);
        const ctx = await this.aiContext(help, AI.questionLang(text));
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), AI.TOTAL_MS);
        try {
            const send = this.aiSend || (await import('../firebase/ask-ai.js')).askAiSend({ lang: ctx.lang, today: day, page, signal: ctrl.signal });
            const run = await AI.runAskLoop({
                send, ctx, question: text, page, deadline: Date.now() + AI.TOTAL_MS, onTool: () => track('ask.ai_tool')
            });
            if (!run.ok) return { ok: false, reason: run.reason, left: nowLeft };
            const reply = AI.groundAskReply(AI.parseAskReply(run.text), run.ledger, { question: text });
            if (!reply) return { ok: false, reason: 'grounding', left: nowLeft };
            return { ok: true, reply, left: nowLeft };
        } catch (err) {
            console.warn('Ask: AI answer not used:', err?.message || err);
            return { ok: false, reason: AI.fallbackReason(err, { online: typeof navigator === 'undefined' || navigator.onLine !== false }), left: nowLeft };
        } finally {
            clearTimeout(timer);
        }
    },

    /** The owner-guide index for helpSearch (scripts/build-help-index.js), fetched once; [] when it can't be. */
    helpIndex() {
        if (!this.helpPromise) {
            this.helpPromise = (typeof fetch === 'function' ? fetch('js/data/help-index.json').then(r => (r.ok ? r.json() : [])) : Promise.resolve([])).catch(() => []);
            this.helpPromise.then(list => { if (!list.length) this.helpPromise = null; });
        }
        return this.helpPromise;
    },

    /** What the AI tools read: the pages' own inputs (as Money builds them), stock, cash days, cancelled bills. */
    async aiContext(help, lang) {
        const now = new Date();
        const today = todayLocalISO();
        const yesterday = cashGapDate({ daysAgo: 1 }, now);
        const sessions = [...await this.gapSessions(today), ...await this.gapSessions(yesterday)];
        const voided = {};
        Object.entries(REPORT_COLLECTIONS).forEach(([kind, coll]) => { voided[kind] = FirebaseService.voidedBills?.(coll) || []; });
        const full = isFullHistoryLoaded();
        const loadedFrom = full ? 0 : Number(historyLoadedFrom()) || 0;
        let stockReady = AppState.stockReady !== false;
        try { await FirebaseService.getStock(); } catch { stockReady = false; }
        return {
            now, lang, help, sessions, voided, fullHistory: full, loadedFrom, stockReady, stockApprox: AppState.stockApprox || null,
            cfg: insightsSettings(AppState.settings?.insights), settings: AppState.settings, thresholds: AppState.settings?.checkThresholds || {},
            data: {
                purchases: AppState.purchaseHistory || [], wholesaleSales: AppState.salesHistory || [], retailSales: AppState.retailSalesHistory || [],
                stockAdjustments: AppState.stockAdjustments || [], expenses: AppState.expensesHistory || [], withdrawals: AppState.withdrawalsHistory || [],
                items: AppState.items || [], stock: AppState.stock || {}, sessions: [], duesComplete: true,
                base: pickReplayBase({ checkpoint: FirebaseService.getStockCheckpointState?.() || null, fullHistory: full, from: loadedFrom })
            }
        };
    },

    /**
     * ASK-8 (#558): why a closed cash day is short or over, from the bills, cancelled bills, expenses
     * and cash sessions already on this phone (no server read; offline too). Owner only.
     */
    async cashGapAnswer(q) {
        const owner = AppState.userRole === 'owner';
        const date = owner ? cashGapDate(q, new Date()) : null;
        const sessions = date ? await this.gapSessions(date) : [];
        const voided = {};
        Object.entries(REPORT_COLLECTIONS).forEach(([kind, coll]) => { voided[kind] = FirebaseService.voidedBills?.(coll) || []; });
        const answer = answerQuestion(q, {
            bills: { purchases: AppState.purchaseHistory, retailSales: AppState.retailSalesHistory, wholesaleSales: AppState.salesHistory },
            expenses: AppState.expensesHistory,
            items: AppState.items,
            settings: AppState.settings,
            sessions,
            voided
        }, { role: AppState.userRole, today: new Date() });
        if (owner) track('ask.cash_gap');
        return answer;
    },

    /** The day's cash sessions held in memory (Cash, Today), else the phone's offline copy: never a server read. */
    async gapSessions(date) {
        const held = [CashManagementManager.todaySession, ...(CashManagementManager.cachedSessions || [])]
            .filter(s => s && s.date === date);
        if (held.length) return held;
        try {
            return await FirebaseService.loadCashSessionsForDate(date, { source: 'cache' }) || [];
        } catch (e) {
            console.warn('Ask: cash day not on this phone:', e?.message || e);
            return [];
        }
    },

    /** A cash day in the answer opens Today › Cash, as the Day report does. */
    openCash() {
        window.app?.nav?.showTab('day');
        setTimeout(() => window.app?.day?.showSubTab('cash'), 150);
    },

    /** Sign-out: nothing of this person's answers stays on the page. */
    reset() {
        this.stopSpeaking();
        this.cancelMic();
        this.answers = [];
        clearAskContext();
        oldest = { uid: undefined, promises: new Map() };
        const host = document.getElementById('askAnswers');
        if (host) host.innerHTML = '';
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
                    if (entry.answer === answer && this.mine().includes(entry)) this.renderAnswers();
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
            this.renderAnswers();
            return;
        }
        const text = a.estimate ? t('msg.ask.load_confirm', { count: a.estimate.toLocaleString('en-IN') }) : t('msg.ask.load_confirm_unknown');
        if (!(await UIManager.showModal(text, t('msg.ask.load_title'), true, { confirmLabel: t('ui.confirm.load_bills') }))) return;
        entry.busy = true;
        entry.answer = { ...a, loading: true, failed: false };
        this.renderAnswers();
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
        this.renderAnswers();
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
        try {
            entry.q = q;
            entry.answer = await this.reportAnswer(entry);
        } finally {
            entry.busy = false;
        }
        this.renderAnswers();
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

    /** The chips inside an answer the word parser didn't understand. */
    chipsHtml() {
        const ai = askAiOn();
        return `<div class="ask-examples ask-chips-inline">${CHIPS.filter(k => ai || !AI_CHIPS.has(k)).slice(0, CHIPS_MAX).map(k => t(`ui.ask.chip_${k}`))
            .map(q => `<button type="button" class="chip ask-example" data-onclick="ask.ask('${Helpers.escapeJsAttr(q)}')">${esc(q)}</button>`).join('')}</div>`;
    },

    renderAnswers() {
        const host = document.getElementById('askAnswers');
        if (!host) return;
        this.answers = this.mine();
        host.innerHTML = this.answers.map(a => `<div class="ask-answer" data-ask-id="${esc(a.id)}"><div class="ask-question">${esc(a.question)}</div>${this.answerHtml(a.answer, a.id)}${this.speakHtml(a)}${this.leftHtml(a.answer)}</div>`).join('')
            + (this.answers.length ? `<button type="button" class="btn btn-sm btn-ghost ask-clear" data-onclick="ask.clear()">${esc(t('ui.ask.clear'))}</button>` : '');
        const chips = document.getElementById('askExamples');
        if (chips) chips.hidden = this.answers.length > 0;
    },

    /** The AI answer: a tiny "AI" tag with ⓘ, the checked bullets (escaped text) and the app's own page buttons. */
    aiHtml(a) {
        if (a.state === 'running') return `<div class="ask-line ask-thinking" aria-busy="true">${esc(t('ui.ask.ai_thinking'))}</div>`;
        const tag = `<div class="ask-ai-tag"><span class="tag">${esc(t('ui.ask.ai_tag'))}</span>`
            + `<details class="ask-ai-info"><summary class="btn btn-ghost btn-sm btn-icon" aria-label="${esc(t('ui.ask.ai_info_label'))}">${icon('info', 'i-sm')}</summary>`
            + `<span class="ask-ai-note">${esc(t('ui.ask.ai_note'))}</span></details></div>`;
        const bullets = `<ul class="ask-bullets">${a.bullets.map(b => `<li>${esc(b)}</li>`).join('')}</ul>`;
        const advice = a.advice ? `<div class="ask-line">${esc(t('ui.ask.ai_advice'))}</div>` : '';
        const links = a.links.filter(l => AI_LINKS[l]).map(l => `<button type="button" class="btn btn-sm ask-open" data-onclick="${AI_LINKS[l][0]}">${esc(t(AI_LINKS[l][1]))}</button>`).join('');
        return tag + bullets + advice + links;
    },

    /** "N AI answers left today", only below SHOW_LEFT_BELOW. */
    leftHtml(a) {
        return a && Number.isFinite(a.left) && a.left < SHOW_LEFT_BELOW ? `<div class="ask-left">${esc(tn('ui.ask.ai_left', a.left))}</div>` : '';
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

        case 'today_only':
            return line(t('ui.ask.today_only'));
        case 'help':
            return line(t('ui.ask.help'));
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
            return line(t('ui.ask.unknown')) + this.chipsHtml();
        }
    }
};

// Leaving Ask stops the mic and the voice (D-055)
if (typeof window !== 'undefined') {
    window.addEventListener('aadhat:tabshown', (e) => {
        if (e?.detail?.tabId === 'ask') return;
        AskManager.leaves++;
        AskManager.cancelMic();
        AskManager.stopSpeaking();
    });
}
