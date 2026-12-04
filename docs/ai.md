# AI in Bahi: cost, quotas and privacy

Status: living doc, started 4 Dec 2026 for #558. Decisions: [D-015](project/DECISIONS.md) (photo of
weights), [D-027](project/DECISIONS.md) (Gemini privacy), [D-028](project/DECISIONS.md) (cash-gap
investigator). The plan behind it is the owner's agentic learning plan (§2 gap "No AI cost, quota or
privacy policy doc", §6.1, §6.2).

**The one rule:** AI may choose what to look at and word the answer. JavaScript computes every rupee,
Firestore rules decide access, and the owner decides what changes. No AI answer ever writes data.

## Where AI is used

| Feature | Status | Model | Sends | Doc |
|---|---|---|---|---|
| Photo of weights (#374) | Live, off until the owner switches it on | `gemini-3.5-flash-lite` (pinned, `PHOTO_WEIGHTS_MODEL`) | One shrunk photo of a weight sheet | [photo-weights.md](photo-weights.md) |
| Ask: why is the cash short (#558 PR 1, ASK-8) | Live, owner only | **None**: plain checks on the phone | Nothing | [pages/ask.md](pages/ask.md), [calculations.md](calculations.md) ASK-8 |
| Ask: AI cash-gap investigator (#558 PR 2, ASK-9) | Built; **`bahi-happa-dev` builds only**, owner's per-phone switch, off by default | `gemini-3.5-flash-lite` (pinned, `CASH_GAP_MODEL`) | Synthetic data only (D-027); aliases, cleaned text | "Cash-gap investigator" below |

Ask's other answers (ASK-1 … ASK-8) use no AI: a word matcher on the phone.

## Privacy

- **Free tier (Spark, unpaid Gemini Developer API):** Google's terms say not to send sensitive or
  confidential information, and content may be used to improve Google's products. Shop bills, party
  names, amounts and cash are confidential.
- **Decision (D-027):** a feature that sends shop data is built and evaluated on **synthetic data on
  `bahi-happa-dev`** only. Real data needs a recorded owner decision: the paid tier (Blaze), or a
  written check that what is sent isn't sensitive. Photo of weights is the accepted exception (a sheet
  of weights only, owner, 15 Nov 2026).
- **Always, even with real data later:** no phone numbers; party names replaced on the phone by stable
  aliases ("Party 7"); only the fields a tool needs; bill notes and remarks marked as untrusted text.
- **Never stored:** prompts and answers are not saved in Firestore or on the phone. Firebase AI
  monitoring can keep prompts: leave prompt logging off, or review its retention first.
- **Telemetry:** only privacy-safe counters (model, duration, number of tool calls, fallback reason,
  grounding pass or fail), never bill text, names or amounts.

## Quotas and limits

| Limit | Value | Where |
|---|---|---|
| Firebase AI Logic requests per user | Default 100 a minute; **lower to 5** for the cash-gap agent | Firebase console › AI Logic › Settings (per project; dev first) |
| Gemini free-tier requests per minute / day for the pinned model | Set by Google per model; **TBD: record the numbers from AI Studio's rate-limit page when PR 2 starts** | AI Studio |
| Cash-gap investigations | **10 per owner per phone per day** (app counter, D-028) | PR 2 |
| Tool calls per question | **8** (D-028); 2 failures in a row stop the loop | PR 2 |
| Photo of weights | No cap of our own (about 10 a day expected); the free tier's limit is the cap | photo-weights.md |
| App Check | Enforced on AI Logic since 2 Nov 2026; limited-use tokens on every call | security.md "App Check" |

Past any limit, offline, on HTTP 429 / `RESOURCE_EXHAUSTED`, a timeout or any error, the cash-gap
question gets the **checks-only answer** (ASK-8), with one line saying why. Firestore reads are not
affected: every tool works on the data already on the phone (D-016's read budget is unchanged).

## Cost

| Item | Estimate | Notes |
|---|---|---|
| One AI cash-gap investigation | ~9 model requests, ~14k input tokens: about **$0.007** on the paid tier, **$0** within the free quota | Plan §6.1; measure it in PR 2 and replace this estimate |
| 10 investigations a day | about $0.07 a day paid, $0 free | |
| Photo of weights | $0 on the free tier | Not measured on the paid tier |
| Extra Firestore reads | 0 | Tools read memory only |

Record measured numbers here (model, date, requests and tokens per investigation) when PR 2 runs on dev.

## Evals (before any model or prompt change ships)

1. Deterministic unit tests for the tools and the money (ASK-8: `tests/oracle/cash-gap.test.js`, the
   anonymised 24 Nov case: P-085 first; P-076, P-083, P-052 never flagged).
2. Agent tests with a **scripted model** (no network): unknown tool, bad arguments, a made-up bill id,
   the call cap, parallel calls, 429, offline, timeout, and "ignore previous instructions" in a bill note.
3. Live-model evals on a versioned synthetic golden set, several runs each, reporting pass@k and pass^k;
   weekly with a budget. An LLM judge only for wording, never for money.

## Cash-gap investigator (#558 PR 2, ASK-9)

Built as designed below (`utils/cash-gap-agent.js`, `utils/cash-gap-gate.js`, `firebase/cash-gap-ai.js`,
`ui/cash-gap-ai-setting.js`, `modules/ask.js` `runAi`; tests `__tests__/cash-gap-agent.test.js`). Differences from
the first design: the model gets ASK-8's question in fixed words, never the typed text (it may hold a name); one
overall 60 s limit on top of the 25 s per request; the switch is kept per phone and per owner.

- **Where it runs:** Ask → a short-lived controller for one day → Gemini through **Firebase AI Logic**
  (the same vendored modular `firebase/ai` and second Firebase app as photo of weights; shared start-up
  code moved to one helper) → allow-listed read-only tools → structured answer → grounding check →
  the same renderer as the checks-only answer.
- **Model:** pinned `CASH_GAP_MODEL = 'gemini-3.5-flash-lite'`, temperature 0, JSON answer schema;
  `gemini-3.8-flash` only if the evals show a clear gain. Never an alias like `-latest`.
- **Tools (5, read-only, compact JSON, over memory; argument schemas validated by the app):**
  1. `cashDay({date})` → expected, counted, difference, opening, cash added, the saved day totals;
  2. `listBills({date, kind?: purchase|retail|wholesale|expense, payment?: cash|online|due|unassigned})` →
     `[{id, billNumber, kind, time, total, cash, online, due, cancelled}]`, at most 200 rows;
  3. `bill({id})` → lines (item, kg, rate, amount), payment, cancel and edit facts;
  4. `gapChecks({date})` → ASK-8's ranked causes and side findings;
  5. `tryCombination({causeIds})` → the difference those causes would leave, computed by `explainGap`.
  `date` must be the day asked; ids must exist in this run's results; anything else is an error result.
- **Loop:** at most 8 tool calls and 4 model turns per question; every function call in a turn is
  answered (the model may ask for several at once); an unknown tool or bad arguments is returned as an
  error and counted; two failures in a row end the loop with the checks-only answer.
- **Grounding check:** the answer is `{summary, causes: [{causeId | billId, note}], questions: [{billId, text}]}`.
  Every bill id, bill number and amount in it must have come from a tool result in this run; anything
  else is dropped (or the whole answer falls back when nothing is left). Amounts are shown from the
  app's figures, never the model's text. Links are built by the app from ids
  (`history.viewBill('id:…', kind)`); model text is escaped, no HTML or links from the model.
- **Prompt injection:** bill notes and remarks go in a field marked untrusted; there are no write
  tools, so an injected note can at most change wording, never data. Tested with a note that says
  "ignore previous instructions".
- **Access and gate (D-028):** owner only; a per-phone switch in Settings, off by default (kept on the
  phone, so **no Firestore rules change**: the rules file is near its 126,000-byte limit); shown only
  when the Firebase project id ends in `-dev` until D-027 allows real data and the eval gate passes;
  synthetic data from `tools/dev/load-sample-data.js` on dev.
- **App Check and limits:** limited-use App Check tokens as photo of weights; no App Check key → no AI
  (checks-only); AI Logic per-user limit lowered to 5 a minute; 10 investigations a day per phone.
- **Fallback:** offline, 429, timeout (25 s), App Check failure, grounding failure or any error →
  the ASK-8 checks-only answer and one line with the reason.
- **Tests:** scripted-model tests for every case in "Evals" step 2; the 24 Nov golden case must still
  rank P-085 first with the AI on.
- **Telemetry:** TIP / usage counters `ask.cash_gap` (exists), plus fallback reason and grounding
  pass/fail counters; no text.

## Owner / console steps (before the AI cash check can work on `bahi-happa-dev`)

1. Firebase console › **bahi-happa-dev** › AI Logic: make sure the **Gemini Developer API** is on (it is for
   photo of weights; check it still is) and that `gemini-3.5-flash-lite` is listed for the project.
2. App Check › APIs: **Firebase AI Logic enforced** on bahi-happa-dev (security.md "App Check" says it is;
   confirm). The dev web app's reCAPTCHA Enterprise key is the one in `config/targets/bahi-happa-dev.json`.
3. AI Logic › Settings › **per-user rate limit: lower from 100 to 5 requests a minute** (D-028).
4. Monitoring: leave AI Logic **prompt and response logging off** (or set short retention) so no bill data is kept.
5. Load **synthetic data only** on dev (`node tools/dev/load-sample-data.js --apply`; it refuses any project not
   ending in `-dev`), sign in there as the owner, Settings › Billing tools › **AI cash check (test)** on.
6. Live (`bahi-happa`): nothing to do. The switch never shows there; turning it on for real data needs a new
   decision after D-027 (paid tier or "not sensitive") and the eval gate (weekly live-model runs, pass^k).
7. When the model has to change (Google retires it), change `CASH_GAP_MODEL` and `PHOTO_WEIGHTS_MODEL`
   together and run the evals first; record measured requests and tokens per investigation in "Cost".
