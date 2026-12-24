# AI in Bahi: cost, quotas, privacy and guardrails

Status: living doc, started 4 Dec 2026 for #558. Decisions: [D-015](project/DECISIONS.md) (photo of
weights), [D-028](project/DECISIONS.md) (Gemini privacy, synthetic first), [D-029](project/DECISIONS.md)
(cash-gap investigator), [D-033](project/DECISIONS.md) (AI answers in Ask: shop data may be sent,
contact info never), **[D-067](project/DECISIONS.md) (Ask is Gemini only and online only; figures only
as references; a Gemini-written-down mic; Gemini's voice)**. The plan behind it is the owner's agentic learning plan (§2, §6.1, §6.2).

**The one rule:** AI may choose what to look at and word the answer. JavaScript computes every rupee,
Firestore rules decide access, and the owner decides what changes. No AI answer ever writes data.

## Where AI is used

| Feature | Status | Model | Sends | Doc |
|---|---|---|---|---|
| Photo of weights (#374) | Live, off until the owner switches it on | `gemini-3.5-flash-lite` (`PHOTO_WEIGHTS_MODEL`) | One shrunk photo of a weight sheet | [photo-weights.md](photo-weights.md) |
| **Ask (ASK-1 … ASK-9, D-067)** | Live and test builds; every role that may open Ask; online only; the owner's kill switch for all phones | `gemini-3.5-flash-lite` (`ASK_AI_MODEL`, pinned) | The question and tool results as evidence (shop data, never contact info, addresses, notes or remarks) | "Ask" below |
| **Ask: mic (D-067)** | With Ask, where the phone can record | `gemini-3.5-flash-lite` (`ASK_AI_MODEL`) | **The spoken clip itself** (a short 16 kHz WAV, up to 15 s), once, to be written down; the text is scrubbed before anything else | "Ask" below |
| **Ask: Read answers aloud (D-067)** | With Ask; always for a spoken question, for typed ones per phone (off at first) | `gemini-3.8-flash-lite-tts` (`ASK_TTS_MODEL`) | The checked, scrubbed spoken summary only | "Ask" below |

Ask has **no offline mode and no word parser** any more (D-067). Its **mic** is Gemini's too: the spoken clip
goes to Gemini once to be written down (so the sound itself, with anything said in it, reaches Google), is never
stored, and the text is scrubbed of contact info at once, before it is shown, asked, kept on the page or read aloud.
The mic shows "Don't say phone numbers or addresses." Voice billing keeps its own mic, unchanged.

## Ask (ASK-9)

**Turns:** only `user` and `model` turns are sent; the app's tool results go back as a `user` turn of `functionResponse` parts. The Gemini Developer API refuses a `function` turn (400 "Role 'function' is not supported"), which made every question fail after #646 (D-098).

**Flow.** Every Ask question goes to Gemini through Firebase AI Logic (the photo-of-weights setup:
vendored `firebase/ai`, a second Firebase app, App Check with the standard auto-refreshed token and a fresh App Check after a failure, D-128). The layers:

| Layer | File | Does |
|---|---|---|
| Controller | `modules/ask.js` | submit, cancel (Clear, sign-out), render one answer by its id, focus, the app's cards (report Change, Excel / CSV, the confirm before older bills) |
| Use case | `services/ask.js` | identity and access taken once, one 60 s deadline from the moment it is asked, one cancellation scope, the daily allowances, the shared request budget and 429, terminal states |
| Data | `services/ask-data.js` | the role-scoped snapshot; cash days today / yesterday / the day before from memory or the offline copy only |
| Tools | `utils/ask-tools.js` | one registry: declarations, who may call each, strict argument checks, read-only handlers |
| Evidence | `utils/ask-grounding.js` | figures, dates, periods, bill numbers and ids out as references; the checks on the answer and the spoken summary |
| Transport | `firebase/ask-ai.js` | generation and speech, App Check |
| Speaker | `services/ask-voice.js` | plays and replays Gemini's WAV, stops it |

No new formulas and no Firestore reads (one small read of `settings/app` at most once a minute, for the kill
switch; an item report's older bills only after the owner confirms, as before). The tools:

| Tool | Who | What it returns | From |
|---|---|---|---|
| `periodSummary(period)` | owner | sales, purchases, business expenses, gross profit, profit, money in / out, net | Money (`moneySummary`) |
| `compare(periodA, periodB)` | owner | those figures side by side, difference, % change | `periodCompare` |
| `topItems(period, by, n)` | owner | items by sales, profit, kg sold or margin | Insights › Items (`itemSummary`) |
| `itemSummary(item, period)` | owner | kg and amount bought / sold, average rates, profit, stock | Ask's item reports, Stock |
| `dues(kind, top, overdue)` | owner | to receive / to pay: total, biggest parties | Dues (`dueRows`, `buildAging`) |
| `stockAlerts()` | owner | below zero, most stock | Stock (`stockRows`) |
| `cashDay(date)`, `gapChecks(date)`, `tryCombination(date, causeIds)` | owner | the drawer and the cash-gap checks of today, yesterday or the day before | Cash, `investigateCashGap` |
| `bills(period, kind, party?, item?, limit)`, `partyLedger(party, period)`, `expenses(period, type?)` | owner | the lists, **without notes or remarks** | the bill and expense lists |
| `todayTotal(what)` → card ASK-1 | with Today | today's sales / purchases / expenses | `todaySummary` |
| `dueTotals()`, `partyDue(party)` → cards ASK-3, ASK-2 | with Dues | dues | `dueRows`, `buildAging` |
| `itemStock(item)` → card ASK-4 | with Stock | one item's stock (members: "available" above 100 kg, no kg) | `stockRows` |
| `itemReport(billType, item?, party?, period, groupBy)` → card ASK-5 / ASK-6 / ASK-7 | owner; manager with Statements (kg only) | per group kg, amount and average rate (manager: kg and bills only), totals; never bill rows | `itemReport`, `kgOnlyReport` |
| `cashGap(date)` → card ASK-8 | owner | the gap, causes, best combination | `investigateCashGap` |
| `helpSearch(query, lang)` | everyone | owner-guide sections | `www/js/data/help-index.json` |

A tool a person may not use is neither declared to Gemini nor run (refused in `runAskTool`). A card tool's
typed question is answered again by the app from the same snapshot and shown as its own card under Gemini's
points; changing a report by hand drops Gemini's points and summary for it.

## Privacy (D-033, D-067)

- **Shop data may be sent** to Gemini on the free tier (the owner accepted it: "there is no data privacy
  concern"): items, amounts, party names, dates, as references and names. **Notes and remarks are not sent.**
- **Contact info and addresses are never sent.** One sanitizer (`utils/contact-scrub.js`) runs on every outgoing
  text: phone numbers in any form, e-mails, UPI IDs, contact links, and addresses (house / flat / plot / shop
  numbers, a PIN with "pin" or after a comma, "<name> road / rd / marg / street / lane / gali", village, post
  office, district, tehsil, police station; Hindi too). Fields named address, phone, mobile, email, contact*,
  whatsapp*, upi*, ids of users or devices, any token are dropped whole; an id-like field keeps its letters only
  when it holds no contact info. Record ids go out as references, never their values.
- **Voice:** the mic's clip goes to Gemini once to be written down: **the sound itself reaches Google**, so a
  phone number or address said aloud does too (the hint under the mic asks not to). The clip is held only in
  memory until that call and then dropped; the text is scrubbed before it is shown, asked or read aloud. Only the
  checked, scrubbed spoken summary goes to Gemini's voice.
- **Never stored:** questions and answers are not saved in Firestore or on the phone (only this session's page);
  the spoken sound is kept in memory for Listen and dropped with the answer. Firebase AI monitoring can keep
  prompts: keep prompt / response logging off.
- **Telemetry:** usage counters only (asked, answered, parts dropped, couldn't answer and why, a tool call, slow,
  read aloud); never the question, the answer or any figure. A question, spoken question or spoken answer that
  fails also goes to **Diagnostics › Errors** as a warning (D-098): the reason, the HTTP status, Google's reason
  code, the start of the error message (contact info scrubbed, no URL) and the tools tried.

## Guardrails

| Area | Guardrail | Where | Test |
|---|---|---|---|
| Input | Contact and address sanitizer on the question and every tool result | `scrubText`, `toEvidence`, `runAskLoop` | `ask-ai.test.js` "contact and address scrubber", "outbound payloads" |
| Input | A role that may open Ask; Bahi builds only (`bahi-happa`, `bahi-happa-dev`); App Check key needed | `aiAvailable` | "limits" |
| Access | Per-person tool registry; manager and member payloads hold only what their pages show (kg only, no wholesale without Wholesale, within History's days back) | `toolsFor`, `runAskTool`, `services/ask-data.js` | "tools: one registry, per person", "a manager's report goes out in kg…" |
| Tools | JSON-schema checks: types, enums, periods ≤ 2 years, ≤ 50 rows, cash days only today / yesterday / the day before | `argsProblem`, `readPeriod`, `cashGapDate` | "refused" table |
| Tools | Result size cap (~12 kB), long lists cut with a "…More" count | `capResult` | "results are capped" |
| Tools | At most 8 calls and 6 turns; 2 failed turns stop; 25 s a request, 60 s from the moment it is asked; cancelled on Clear or sign-out (nothing more is sent, a late answer is dropped) | `runAskLoop`, `createRun` | "failed turns, the deadline and a cancelled run", "Clear and sign-out drop questions in flight" |
| Prompt injection | Tool content is untrusted data; notes and remarks not sent; read-only | `systemPrompt`, `toEvidence` | "red team" |
| Output | **Figures only as references**: a sentence with a number of its own (digits in any script, ₹ / %, a number word with lakh / thousand / percent / rupees / kg), an unknown reference or a record id is dropped; a unit or scale word written by the model drops the sentence; references render the tool's own value, unit and sign (counts with the app's own word: bills, parties, days, items, entries; a count the app has no word for is never shown); a ₹ figure in a sentence naming another metric gets its name; the spoken summary is cut by whole sentences | `checkSentence`, `groundAskReply` | "typed evidence", the old bypasses ("Profit is ₹-25.", "मुनाफा २५ प्रतिशत है।", "बिक्री एक लाख रुपये है।", a note's "Sales 76543"), evals |
| Output | Links, markdown, images and URLs ignored; the app builds page buttons; text escaped | `groundAskReply`, `pointsHtml` | "links only to the app's pages" |
| Output | Contact info or an address: the sentence goes; claims to have changed data go | `checkSentence` | "an unknown reference, a record id, contact info…" |
| Output | The spoken summary: the same checks, at most 2 sentences, 280 characters; nothing left → "The answer is on the screen." | `groundSpoken`, `spokenText` | "the spoken summary gets the same checks", `ask-voice.test.js` |
| Control | "Allow Ask on all phones" (owner, `settings/app.askAi.disabled`, no rules change), read again before asking (at most once a minute) | `ui/ask-ai-setting.js`, `aiKilled` | "kill switch" |
| Control | Terminal states with their own line (offline, limit, per-minute, quota, Google busy (5xx or overloaded), not set up (403 / 404), refused (400, an app bug), owner's switch, settings not read, unavailable, too slow, not checked, security check, error) and Try again where it helps; each failure reported to Diagnostics (D-098) | `runQuestion`, `fallbackReason`, `reportFailure`, `aiHtml` | "a line why, never a local answer", "tried again in place" |
| Evals | Scripted-model golden set in CI: business summary, top items, a party's due, an item's stock, an item report, today's sales, an app-help question, a Hindi question, a comparison; tool choice, card and checked output | `tests/ci/ask-ai-evals.test.js` | — |

No live model is called in CI. Live-model evals (pass@k, pass^k on the golden set, weekly, with a budget)
are the next step.

## Quotas and limits

| Limit | Value | Where |
|---|---|---|
| Questions | **100 a day per person on one phone**; the count shows under 15 left | `DAILY_AI_CAP` |
| Voice calls | **60 a day per person on one phone**: writing down a spoken question and making a spoken answer each count one (a replay is free), so about 30 fully spoken questions | `DAILY_VOICE_CAP` |
| Requests to Gemini | **15 a minute from one phone, every call together** (a question is 2–4, writing down a spoken question 1, a spoken answer 1); a question waits for a slot within its deadline; a 429 with a retry delay that fits is waited out once | `REQ_PER_MINUTE`, `scheduled` |
| AI Logic requests per user | Default 100 a minute; **set to 20** (the app keeps to 15) | Firebase console › AI Logic › Settings, both projects |
| Gemini free tier | Set by Google per model and project. bahi-happa (Service Usage, 24 Dec 2026): `gemini-3.5-flash-lite` **15 a minute, 500 a day** (Ask and photo of weights together), `gemini-3.8-flash-lite-tts` **3 a minute, 10 a day**. Used 18–24 Dec: at most 8 requests a day | AI Studio, or the Prod admin `ai-diagnostics` task |
| Photo of weights | No cap of our own; the free tier's limit is the cap | photo-weights.md |
| App Check | Enforced on AI Logic; the standard token (one reCAPTCHA check an hour), and after an App Check failure a fresh App Check and one more try (D-128: the SDK holds an app back for a day after one 403) | security.md "App Check", photo-weights.md |

## Cost (estimate; measure and replace)

| Item | Estimate |
|---|---|
| One typed question | 2–4 model requests (tools, then the answer, which carries the spoken summary), ~10–20k input tokens, < 1k output: roughly **$0.005–0.01** on the paid tier, **$0** within the free quota |
| Asking by mic | **1 more request** to write the clip down (`gemini-3.5-flash-lite`, ~15 s of audio ≈ 500 input tokens); the answer is then read aloud (below) |
| Reading it aloud | **1 more request** to the TTS model, first Listen only (Listen again replays it): ~50 input tokens and a few seconds of audio |
| A typical day (3 phones × 30 questions, a third read aloud) | ~200–400 requests: roughly **$0.50–1 a day** if paid; within the free tier only while Google's daily limits for both models stay above that (check AI Studio) |
| Extra Firestore reads | ≤ 1 a minute while asking (the kill switch); tools read memory only |

## Owner / console steps (both `bahi-happa` and `bahi-happa-dev`)

1. Firebase console › each project › **AI Logic**: Gemini Developer API on; `gemini-3.5-flash-lite` and
   `gemini-3.8-flash-lite-tts` available.
2. **App Check** › APIs: Firebase AI Logic **enforced** (both projects; security.md lists the keys).
3. AI Logic › Settings: **per-user rate limit 20 requests a minute** (it was 5; a question now takes 2–4).
4. AI monitoring: **prompt / response logging off** (or a short retention).
5. "Allow Ask on all phones" (Settings › Billing tools) stays on unless Ask must stop everywhere.
6. When Google retires a model: change `ASK_AI_MODEL` and `PHOTO_WEIGHTS_MODEL` together (or `ASK_TTS_MODEL`),
   run the evals, and record measured requests and tokens per question in "Cost".
