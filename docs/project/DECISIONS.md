# Decision log

> **Status:** Living log · **Owner:** Hitesh (owner) · **Last reviewed:** 2026-12-08
>
> **What this file is:** a short record of decisions already made, and why, so nobody re-argues
> them. It links to the authoritative home of each rule and never replaces it: the rules
> themselves live in [AGENTS.md](../../AGENTS.md), [firestore.rules](../../firestore.rules) and the
> docs indexed in [RULES.md](RULES.md). Work items live in GitHub issues ([TASKS.md](TASKS.md)).

## How to use

- One entry per consequential, hard-to-reverse choice (stack, data, money, permissions, names the
  shop sees). Not for routine bug fixes.
- Format (lightweight [Nygard](https://cognitect.com/blog/2011/11/15/documenting-architecture-decisions) /
  [MADR](https://adr.github.io/madr/)): **ID** `D-NNN` (next free number, never reused) · **Status**
  `Proposed` | `Accepted` | `Superseded by D-NNN` | `Deprecated` · **Date** (ISO, when decided or first
  recorded) · **Decider** · **Related** · Context · Options · Decision · Consequences · **Confirmation**
  (the test, guard or check that keeps it true). Keep each entry under ~15 lines.
- Every entry cites evidence (a file or PR). Unknown facts say `not recorded` or `TBD`, never a guess.
- Add or update an entry **in the same PR** that makes or changes the decision. To reverse one, add a
  new entry and mark the old one `Superseded by D-NNN`; don't delete history.
- The skill [.github/skills/decision-record](../../.github/skills/decision-record/SKILL.md) writes entries in this format.

PR links point to `https://github.com/DDancingDeath/bahi/pull/N`; `#N` alone is an issue or PR in
this repo.

## Index

| ID | Decision | Status |
|---|---|---|
| D-001 | No build step or framework | Accepted |
| D-002 | Firebase compat SDK (modular only for AI Logic) | Accepted |
| D-003 | Android = Capacitor APK from tagged GitHub Releases | Accepted |
| D-004 | Live on `bahi-happa`, test on `bahi-happa-dev`; old projects never written | Accepted |
| D-005 | App name Bahi, brand happa | Accepted |
| D-006 | Migration: fresh start with opening dues | Accepted |
| D-007 | Rentals data and roles come from happa only | Accepted |
| D-008 | Hindi weight unit stays "kg" | Accepted |
| D-009 | Purchase party is called "Customer" | Accepted |
| D-010 | Billing: option C floating labels | Accepted |
| D-011 | Bottom tab says "Dues" | Accepted |
| D-012 | Members' default permissions are narrow | Accepted |
| D-013 | PIN worker accounts are Member-only | Accepted |
| D-014 | Billing: WhatsApp and Due always visible | Accepted |
| D-015 | Photo of weights via Firebase AI Logic + App Check | Accepted |
| D-016 | Free Spark plan, read budget, no Cloud Functions | Accepted |
| D-017 | Void, never delete; owner edits recorded too | Accepted |
| D-018 | "Overdue" = bills more than 30 days old | Accepted |
| D-019 | One stored due per bill: `payment.due` | Accepted |
| D-020 | Several owners, never none | Accepted |
| D-021 | Offline bill numbers per device | Accepted |
| D-022 | Oversell warns, never blocks | Accepted |
| D-023 | Rentals: one view, no Simple / Advanced | Accepted |
| D-025 | A recurring-bill payment is one expense; everyone with the page pays | Accepted |
| D-026 | Worker pay is one expense too (Salaries) | Accepted |
| D-027 | Stock page: one summary line, one Needs attention row, weights at one decimal | Accepted |
| D-028 | Gemini privacy: synthetic data only on the free tier | Accepted |
| D-029 | Cash-gap investigator (#558): owner only, dev first, low limits, checks-only fallback | Accepted |
| D-030 | Stock › Not selling: oldest sale first | Accepted |
| D-031 | Billing payment rows: tick boxes instead of "Fill" | Accepted |
| D-032 | Expenses: Edit, saved as a replacement (nothing lost on Cancel) | Accepted |
| D-033 | AI answers in Ask: AI first, shop data may go to Gemini, contact info never | Superseded by D-067 (in part) |
| D-034 | Recurring bills audit: paid ahead is a credit, a new usual amount keeps the past | Accepted |
| D-035 | Recurring bills: due on the last day of the month | Accepted |
| D-036 | Recurring bills: a phone notification when a bill is due | Accepted |
| D-037 | Crew audit: part months by days, Share on WhatsApp, oldest unpaid month colours; pay defaults to Cash, Month by month oldest first | Accepted |
| D-038 | Profit counts labour once: + labour cut from bills (OD-03 step 2) | Accepted |
| D-039 | Party ledger: a period with an opening balance; the customer's copy is a PDF to their number | Accepted |
| D-040 | Statements: a year statement (FY) for the CA; printouts and CSVs a CA can read | Accepted |
| D-041 | Insights owner review: To do waits for its inputs, like-for-like comparisons, period only where it works | Accepted |
| D-042 | Money › Worth: a running bank/UPI book; withdrawals come from the bank | Accepted |
| D-043 | Rate trends shows actual (bills) and set (Items & rates) rates | Accepted |
| D-052 | Insights is for looking things up: Items and Parties, an item page and a party page; actions on Today | Accepted |
| D-055 | Ask by voice: a mic for the question, a short spoken summary on this phone's own voice | Superseded by D-067 |
| D-058 | Today's Day report is closed when the app opens; app health is not on Today | Accepted |
| D-064 | Printed bill: Mixed language (English header, Hindi items and totals) by default, like the old app | Accepted |
| D-065 | Money charts: Profit by month on its own card, Out first, Spending by month by category | Accepted |
| D-067 | Ask is Gemini only and online only: the app's own cards as tools, figures only as references, Gemini's mic and voice | Accepted |
| D-070 | Photo of weights: Camera or Gallery, crop before reading, photo closed to a thumbnail | Accepted |
| D-071 | The daily data limit is one 🔔 bell alert a day, never a banner on the page | Accepted |
| D-072 | A bill edit never moves money already received; the party ledger closes on the stored due; extra money is an advance | Accepted |
| D-073 | Withdrawals are online in the CA's file; stock added without a cost takes the average; one bank book takes online money | Accepted |
| D-074 | Crew, recurring bills and rentals: same-month join and leave, Start again, a removed unit's dues | Accepted |
| D-075 | Statements and Insights: one stock basis, business-only day-book expenses, written-off rows, season months with no sale, the leak over the loaded bills | Accepted |
| D-076 | Cash drawer and history: a session past midnight, closing re-reads, rebuild outdated months, net worth "since", back-dated bank rows, older bills in rate trends | Accepted |

---

### D-001 — No build step or framework
- **Status** Accepted · **Date** 2026-05-09 (recorded) · **Decider** Owner · **Related** [AGENTS.md §2 rule 3](../../AGENTS.md), #89
- **Context** Recorded in AGENTS.md as "a deliberate choice": what is in `www/` is exactly what phones run.
- **Options** Bundler + framework (Vite/React) · vanilla ES modules with `window.app` globals.
- **Decision** Vanilla ES modules, no bundler, no framework; files under `www/` are served as written.
  UI handlers are delegated `data-on*` attributes since the CSP work (#89, [PR #337](https://github.com/DDancingDeath/bahi/pull/337)).
- **Consequences** No tree-shaking: start-up weight is managed by lazy `import()` and the precache budget.
- **Confirmation** Review rules `framework-import`, `ts-file-introduced` ([review-rules.yml](../../.github/review-rules.yml)); `inline-handlers.test.js`.

### D-002 — Firebase compat SDK (modular only for AI Logic)
- **Status** Accepted · **Date** 2026-05-09 (recorded) · **Decider** Owner · **Related** [AGENTS.md §4](../../AGENTS.md), D-015
- **Context** The app relies on `firebase.*` compat globals across all repositories.
- **Decision** Keep the compat SDK. Only exception: the vendored modular `firebase/ai` for photo of
  weights, run as a second app without Firestore ([PR #487](https://github.com/DDancingDeath/bahi/pull/487)).
- **Consequences** No modular-SDK size savings; one extra code path for AI.
- **Confirmation** `firebase-app-shadow.test.js`; architecture guard (no Firebase imports outside repositories).

### D-003 — Android = Capacitor APK from tagged GitHub Releases
- **Status** Accepted · **Date** 2026-11-08 (tag flow) · **Decider** Owner · **Related** [AGENTS.md §5 "Releasing"](../../AGENTS.md), [release-checklist.md](../release-checklist.md)
- **Context** Users in the field run the Android build as well as the website (AGENTS.md §2).
- **Decision** Wrap `www/` with Capacitor; a `v*` tag builds and signs `bahi.apk` and publishes a GitHub
  Release; rc tags publish as latest; `/download` links the latest APK ([PR #384](https://github.com/DDancingDeath/bahi/pull/384)).
- **Consequences** Updates reach phones via the in-app update card, not a store.
- **Confirmation** `android-release.yml`; `npm run check:release`.

### D-004 — Live on `bahi-happa`, test on `bahi-happa-dev`; old projects never written
- **Status** Accepted · **Date** 2026-11-16 · **Decider** Owner · **Related** #72, [PR #429](https://github.com/DDancingDeath/bahi/pull/429), [PR #531](https://github.com/DDancingDeath/bahi/pull/531), [happa-go-live.md](../happa-go-live.md)
- **Context** Production data had to move to the shop's own Google account, with a separate test project.
- **Decision** `main` deploys prod `bahi-happa` and test `bahi-happa-dev`; PR previews use dev only. The old
  app's `aadhat-management` is archived and never deployed to; `happa-bfc07` is retired (redirects, read-only rules).
- **Consequences** Two service-account secrets; dev mistakes never touch shop data.
- **Confirmation** `scripts/happa-config.js guard` fails on anything resolving to `aadhat-management`; `npm run check:happa-config`.

### D-005 — App name Bahi, brand happa
- **Status** Accepted · **Date** 2026-11-08 · **Decider** Owner · **Related** #375, [PR #392](https://github.com/DDancingDeath/bahi/pull/392)
- **Decision** App name "Bahi" (en and hi); brand always lowercase "happa"; Android package stays `com.happa` so installs update in place.
- **Confirmation** Values come from [happa.config.json](../../happa.config.json); `npm run check:happa-config`.

### D-006 — Migration: fresh start with opening dues
- **Status** Accepted · **Date** 2026-10-25 · **Decider** not recorded · **Related** [tools/migrate/README.md](../../tools/migrate/README.md)
- **Context** Moving from the old app without copying years of bills (reads, risk).
- **Options** `--mode full` (copy every bill) · `--mode fresh` (default).
- **Decision** Fresh start: old bills stay in the old project and the encrypted backup; each old unpaid bill
  becomes one opening record in Outstanding; items, rates, users, settings and today's bill counters carry over.
- **Consequences** History before the cut-over is not in the app; opening stock and cash are entered by hand.
- **Confirmation** `migrate-plan.test.js`, `migrate-apply.test.js`, `npm run test:migration-e2e`.

### D-007 — Rentals data and roles come from happa only
- **Status** Accepted · **Date** 2026-11-07 · **Decider** Owner · **Related** [PR #370](https://github.com/DDancingDeath/bahi/pull/370), [tools/migrate/README.md](../../tools/migrate/README.md)
- **Context** The owner decided the Rentals data already entered in happa (`happa-bfc07`) is real and must survive go-live.
- **Decision** Migration never writes `rent_*` or `rentRole` from the old app; `wipe` keeps Rentals data and helpers.
- **Confirmation** `migrate-plan.test.js` / `migrate-apply.test.js` refuse `rent_*` writes.

### D-008 — Hindi weight unit stays "kg"
- **Status** Accepted · **Date** 2026-11-01 · **Decider** Owner · **Related** [AGENTS.md §4](../../AGENTS.md), [glossary.md](../glossary.md), [PR #510](https://github.com/DDancingDeath/bahi/pull/510)
- **Decision** In Hindi the weight unit is always "kg" ("50 kg", "₹/kg"), never a Hindi word for kilo or quintal.
- **Confirmation** `hindi-kg-unit.test.js`; the mixed-language guard allows `kg`.

### D-009 — Purchase party is called "Customer"
- **Status** Accepted · **Date** 2026-11-15 (v730) · **Decider** Owner · **Related** [PR #522](https://github.com/DDancingDeath/bahi/pull/522), [PR #519](https://github.com/DDancingDeath/bahi/pull/519)
- **Decision** On every Purchase screen, share and doc the party label is "Customer".
- **Consequences** Code ids keep supplier naming; only `t()` text changed.

### D-010 — Billing: option C floating labels
- **Status** Accepted · **Date** 2026-11-15 · **Decider** Owner · **Related** [PR #500](https://github.com/DDancingDeath/bahi/pull/500), [design-system.md](../design-system.md)
- **Options** Three phone mock-ups (A, B, C).
- **Decision** Option C: labels float on the field border, 14 px labels, Item wider than Rate; `.field-float` reusable (later also Wholesale, [PR #514](https://github.com/DDancingDeath/bahi/pull/514)).
- **Consequences** Later UX fixes must leave this layout alone (respected in PR #519).

### D-011 — Bottom tab says "Dues"
- **Status** Accepted · **Date** 2026-11-15 · **Decider** UX review, shipped with owner approval (PR #519) · **Related** [PR #504](https://github.com/DDancingDeath/bahi/pull/504) (U-17)
- **Context** "Outstanding" was cut to "Outstan…" on narrow phones and large text.
- **Decision** The phone tab bar shows **Dues** (`ui.nav.outstanding_short`; Hindi बकाया unchanged); the page title stays "Outstanding".

### D-012 — Members' default permissions are narrow
- **Status** Accepted · **Date** 2026-11-15 · **Decider** UX review, shipped with owner approval · **Related** [PR #516](https://github.com/DDancingDeath/bahi/pull/516) (U-09), [role-permissions.md](../role-permissions.md)
- **Decision** For shops that never saved Roles & access, Members default to **off** for profit, stock ₹ value,
  purchase rates and past cash days; saved choices are kept. The owner can change them in Settings › Team › Roles & access.
- **Confirmation** `role-access.test.js`; the defaults table in role-permissions.md.

### D-013 — PIN worker accounts are Member-only
- **Status** Accepted · **Date** 2026-11-16 · **Decider** Independent review, shipped with owner approval · **Related** [PR #520](https://github.com/DDancingDeath/bahi/pull/520), [PR #519](https://github.com/DDancingDeath/bahi/pull/519) (U-56)
- **Decision** Such accounts can only ever be Member: the Add worker picker offers Member only and role changes refuse Manager/Owner.

### D-014 — Billing: WhatsApp and Due always visible
- **Status** Accepted (merged 2026-11-22) · **Date** 2026-11-18 · **Decider** Owner (request) · **Related** [PR #534](https://github.com/DDancingDeath/bahi/pull/534)
- **Context** The UX review (U-18, U-27) hid the share button on empty bills and folded the payment rows.
- **Decision** Revert: WhatsApp share always in the footer; Cash, Online, Total paid and Due rows always shown, Wholesale included.

### D-015 — Photo of weights via Firebase AI Logic + App Check
- **Status** Accepted · **Date** 2026-11-15 · **Decider** Owner (switch is off until the owner turns it on) · **Related** #374, [photo-weights.md](../photo-weights.md), [PR #487](https://github.com/DDancingDeath/bahi/pull/487), [PR #494](https://github.com/DDancingDeath/bahi/pull/494)
- **Decision** Read handwritten weight sheets with Gemini through Firebase AI Logic (no API key in the app);
  calls require App Check (reCAPTCHA Enterprise, limited-use tokens); the user reviews before lines are added.
- **Consequences** No photo feature on a build without an App Check key.
- **Confirmation** `photo-weights.test.js`, `app-check.test.js`; review rule `no-external-ml-api`.

### D-016 — Free Spark plan, read budget, no Cloud Functions
- **Status** Accepted · **Date** 2026-11-01 (read budget recorded) · **Decider** not recorded · **Related** #159, [read-budget.md](../read-budget.md), [notifications.md](../notifications.md), [performance-budget.md](../performance-budget.md)
- **Context** Spark gives 50,000 reads and 20,000 writes a day for the whole project; the old project ran out on 2026-10-21.
- **Decision** Stay on the free plan: no Cloud Functions or triggers (they need Blaze), recent-history window
  plus stock checkpoint, per-page read baselines, session read cap and a kill switch.
- **Consequences** Every feature is judged by its reads; see the open concern in [MEMORY.md](MEMORY.md).
- **Confirmation** Read budget in `tabs-smoke.spec.js` (`tests/e2e/read-baselines.json`); `quota-guards.test.js`; nightly bench.

### D-017 — Void, never delete; owner edits recorded too
- **Status** Accepted · **Date** 2026-11-08 · **Decider** Owner (OD-13, OD-14) · **Related** #75, #121, [PR #380](https://github.com/DDancingDeath/bahi/pull/380), [role-permissions.md](../role-permissions.md)
- **Decision** Bills and expenses are voided, not deleted (only the owner deletes, and only a voided bill).
  Every money change, including the owner's, writes an edit record, a payment / write-off or a void.
- **Confirmation** `firestore.rules` + `rules-tests/test.js`; AGENTS.md §7.

### D-018 — "Overdue" = bills more than 30 days old
- **Status** Accepted · **Date** 2026-11-08 · **Decider** Owner (OD-08) · **Related** #92, [PR #389](https://github.com/DDancingDeath/bahi/pull/389), [calculations.md](../calculations.md)
- **Decision** One meaning of overdue everywhere; party lists show the total and, separately, the overdue part.

### D-019 — One stored due per bill: `payment.due`
- **Status** Accepted · **Date** 2026-11-16 · **Decider** not recorded · **Related** #126, [PR #350](https://github.com/DDancingDeath/bahi/pull/350), [PR #433](https://github.com/DDancingDeath/bahi/pull/433)
- **Decision** `payment.due` is the only stored due; legacy `dueAmount` is neither written nor read. Rules tolerate the old mirror for one release.
- **Confirmation** Review rule `due-amount-vs-payment-due-drift`; rules tests "#126 (one release)".

### D-020 — Several owners, never none
- **Status** Accepted · **Date** 2026-11-16 · **Decider** Owner (request) · **Related** [PR #525](https://github.com/DDancingDeath/bahi/pull/525), [PR #528](https://github.com/DDancingDeath/bahi/pull/528)
- **Decision** An owner can make others owner; there is always at least one owner, and the first owner is protected.
- **Confirmation** Rules tests and the owner-roles E2E.

### D-021 — Offline bill numbers per device
- **Status** Accepted · **Date** not recorded · **Decider** not recorded · **Related** #41 (Q28), [AGENTS.md §8](../../AGENTS.md)
- **Options** Pre-issued number blocks · per-device numbers.
- **Decision** Online: a transaction on a daily counter. Offline: `{prefix}{YYYYMMDD}-{device}-{seq}`, which needs no server round-trip.
- **Confirmation** Review rule `bill-numbering-count-plus-one`.

### D-022 — Oversell warns, never blocks
- **Status** Accepted · **Date** 2026-11-09 (restated) · **Decider** Owner · **Related** #59, [PR #421](https://github.com/DDancingDeath/bahi/pull/421)
- **Decision** Selling more than the stock shows warns and never blocks the bill (restated for the time
  when stock may still come from the offline cache, before the server answers).

### D-023 — Rentals: one view, no Simple / Advanced
- **Status** Accepted · **Date** 2026-11-23 · **Decider** Owner ("if we can configure everything in Simple, that should suffice") · **Related** PRs #361, #369 (the switch), [rentals-design.md §17](../rentals-design.md)
- **Context** Advanced had no capability of its own: only denser views, filters and Reports over the same data and maths.
- **Decision** One view for everyone: the Simple layout, with This month › View by (Who owes | Property | Unit), Tenants' Filter sheet
  and Moved out (N), the property screen's ⋯ (This month, Expenses), Reports always a tab, Roles & access in the page ⋯ (owner).
  The old per-phone choice is ignored and cleared; old calls open the new equivalent. No data, rules or role changes.
- **Confirmation** `rent-views-page.test.js` (every former Advanced action reachable for the same roles; old calls), E2E tabs-smoke.

### D-024 — Push while closed: Google Apps Script sends, as the project owner
- **Status** Accepted · **Date** 2026-11-23 · **Decider** Owner · **Related** #12, [notifications.md](../notifications.md) "Stage 2"
- **Options** Cloudflare Worker (free, new account, service-account key as a secret) · Cloud Functions trigger (Blaze, needs a card) · Google Apps Script under the shop's Google account.
- **Decision** Apps Script: a web app the writing phone calls with the event id (instant) plus a 5-minute sweep for offline writers. It uses the owner account's OAuth token (no key anywhere), sends with FCM v1, marks docs `pushed` and deletes stale tokens. Stays on the free plan (D-016).
- **Confirmation** `tests/push-sender/core.test.js`; rules tests "push devices" and "no client sets pushed".

### D-025 — A recurring-bill payment is one expense; everyone with the page pays
- **Status** Accepted · **Date** 2026-11-26 · **Decider** Owner (#437 (a), (b); Cash / Online always picked) · **Related** #437, #373, [calculations.md](../calculations.md) RB-12
- **Context** Phase 1 kept payments outside Money (M23 / M24 add-on), so a bill paid from the drawer left Expected cash wrong, and one also typed into Expenses counted twice.
- **Decision** Each payment saves (or links, "Already entered in Expenses") exactly one business expense, type "Bills", in the same batch, with the payment's explicit cash / online; it counts once in M4, Today and, only when cash, the drawer. M23 / M24 retired. Voiding the expense removes the payment (VOID-EXP). Older payments are not backfilled: the owner adds each with "Add to Money figures". The page is a Roles & access switch (`recurringBills`, on for managers and members); members record payments, the owner and managers keep the items.
- **Confirmation** `tests/oracle/recurring-in-money.test.js`, `linked-expense-repo.test.js`, `recurring-bills-page.test.js`, rules tests "recurring bills".

### D-026 — Worker pay is one expense too (Salaries)
- **Status** Accepted · **Date** 2026-11-26 · **Decider** Owner (#373, "same pattern" as D-025) · **Related** #373, [calculations.md](../calculations.md) WP-12
- **Context** Worker pay showed as its own Money line (M22, M25, M26) outside Expenses, so cash pay from the drawer left Expected cash wrong.
- **Decision** Each pay or advance saves (or links) exactly one business expense, type "Salaries", with the worker as the person and its cash / online (Cash to start with since 9 Dec 2026, D-037), in one batch; it counts once in M4, Today and, only when cash, the drawer. M22 / M25 / M26 retired. The Workers page stays owner only; only the owner creates or voids a salary expense. Salary expenses are listed in Expenses like any other. Older entries: "Add to Money figures" per entry, no backfill.
- **Confirmation** `tests/oracle/recurring-in-money.test.js` (worker pay), `workers-page.test.js`, `linked-expense-repo.test.js`, rules tests "worker pay".

### D-027 — Stock page: one summary line, one Needs attention row, weights at one decimal
- **Status** Accepted · **Date** 2026-12-04 · **Decider** Owner (feedback "too bad" on Stock › Current stock at 360 px) · **Related** [docs/pages/stock.md](../pages/stock.md), [calculations.md](../calculations.md) S7, S-LOW, WEIGHT-TEXT
- **Context** Tabs wrapped, a 3+1 KPI grid overflowed ("1,77,340.733 kg"), a long doubtful-rate paragraph and a "Low stock (15)" box listing every item pushed the list down.
- **Options** Old app's list only (totals behind ⓘ) · keep our page arranged clean (chosen after the owner's second look).
- **Decision** Short tabs (Stock | Adjust | Not selling); one summary line "37 items · 1,77,340.7 kg · ≈₹86,54,892" with the value note behind ⓘ; one closed one-line disclosure "Needs attention (N)" (hidden at 0) holding the doubtful-rate line (details behind ⓘ, Open ›) and the low / below-zero items; then search and the list (name + ₹/kg left, kg coloured + ≈₹ right). Stock's kg are at exactly one decimal through the shared `formatWeight(kg, { maxDecimals: 1 })`. Calculations unchanged.
- **Confirmation** `stock-adjust.test.js` (Needs attention), `tests/oracle/screens.test.js` (summary line, rows), `pages-pinned.expected.json`, `money.test.js` (formatWeight).

### D-028 — Gemini privacy: synthetic data only on the free tier
- **Status** Accepted · **Date** 2026-12-04 · **Decider** Agent, on the owner's "go" for #558 (the owner may override with a new entry) · **Related** #558, D-015, [ai.md](../ai.md), [security.md](../security.md) "Privacy" · **Partly superseded by D-033** for AI answers in Ask (real shop data allowed there, contact info never)
- **Context** On the free (unpaid) tier, Google's Gemini API terms say not to send sensitive or confidential information, and free-tier content may be used to improve Google's products. Shop bills (amounts, party names, who was paid what) are confidential. Photo of weights (D-015) is the one exception the owner accepted: a sheet of weights only.
- **Decision** Any new AI feature that sends shop data (bills, parties, amounts, cash) is built and evaluated on **synthetic data on `bahi-happa-dev` only**. Real shop data goes to Gemini only after a **recorded owner decision** here: either the paid tier (Blaze; check then that its terms still say content isn't used to improve Google's products) or a written check that what is sent isn't sensitive. Even then: no phone numbers, party names replaced by stable aliases on the phone, only the fields a tool needs.
- **Consequences** #558 PR 2 runs on dev with sample data; live keeps the checks-only answer (D-029). Photo of weights is unchanged.
- **Confirmation** The dev-only gate and its test in #558 PR 2; [ai.md](../ai.md) "Privacy"; review rule `no-external-ml-api`.

### D-029 — Cash-gap investigator (#558): owner only, dev first, low limits, checks-only fallback
- **Status** Accepted · **Date** 2026-12-04 · **Decider** Agent, on the owner's "go" (the four open questions of #558; the owner may override with a new entry) · **Related** #558, D-028, [ai.md](../ai.md), [calculations.md](../calculations.md) ASK-8 · **Superseded by D-033**: the cash-gap investigator is now part of AI answers in Ask (tools `gapChecks`, `tryCombination`); 50 a day, live and test builds
- **Decision** (1) **Data to Gemini:** not real bill details for now (D-028); synthetic only, and party names never, even after D-028 allows real data (aliases instead). (2) **Who:** the owner only, in PR 1 (checks-only) and PR 2 (AI); managers only by a later entry. (3) **Limit:** at most 10 AI investigations per owner per phone per day, at most 8 tool calls per question, and the Firebase AI Logic per-user limit lowered from 100 to 5 requests a minute; past any limit, offline or on any error the answer is the checks-only one. (4) **Where first:** `bahi-happa-dev` with synthetic data, behind an owner-only switch that is off by default; live only after the eval gate passes and D-028's real-data decision is recorded. Model pinned (`gemini-3.5-flash-lite`, as photo of weights), through Firebase AI Logic with App Check. Money stays in code: the AI picks what to look at and words the answer; every rupee and bill comes from the ASK-8 functions.
- **Consequences** PR 1 ships the checks-only answer to everyone's app but shows it to owners only; no Firestore rules change, no new reads.
- **Confirmation** `tests/oracle/cash-gap.test.js` (24 Nov golden case), `www/js/__tests__/cash-gap.test.js` (owner only, links, no server read); `www/js/__tests__/cash-gap-agent.test.js` (PR 2, scripted model: allow-list, call cap, grounding, aliases, injection, 429 / offline / cap fallback, dev-only switch).

### D-030 — Stock › Not selling: oldest sale first
- **Status** Accepted · **Date** 2026-12-04 · **Decider** Owner ("should be oldest to latest") · **Related** [docs/pages/stock.md](../pages/stock.md) S6
- **Context** The Not selling list was sorted by stock value, highest first.
- **Decision** Last sale oldest first (no sale in the loaded bills, shown as "> N days" or "never", first), then last purchase oldest first (none first), then the higher ≈₹ value, then the name. The "No sale in N days" filter is unchanged.
- **Confirmation** `byOldestSale` in `www/js/utils/dead-stock.js`; `dead-stock.test.js`.

### D-031 — Billing payment rows: tick boxes instead of "Fill"
- **Status** Accepted · **Date** 2026-12-04 · **Decider** Owner ("can we make these checkboxes") · **Supersedes** the "Fill" / "Filled ✓" text button of Redesign 3.5 (13 Nov 2026, commits fbb6ab30, 3c43eaf3; no recorded owner decision) · **Related** [pages/billing.md](../pages/billing.md), [calculations.md](../calculations.md) BF-FILL
- **Context** 3.5 drew each payment row's tick box (`#cashCheckbox` …) as a "Fill" text button; the owner wants plain checkboxes.
- **Decision** Purchase, Retail and Wholesale show a plain checkbox (44 px tap, named "Rest in cash" / "Rest by online" / "Rest as due", sentence case per the design system; Hindi बाकी नकद / ऑनलाइन / उधार) where Fill was. Ticking puts the rest in that row (BF-FILL `tickRest`: total − the other two rows, never below 0) and leaves the other rows, so Online ₹7,000 typed + tick Cash on ₹7,291 gives Cash ₹291; with nothing left (already fully paid) the box stays unticked and nothing changes. With the other rows empty that is the whole bill, as Fill was (Fill also put 0 in the others; voice "pura cash" still does). Unticking puts 0 in that row; each box is ticked whenever its row has an amount (typed, Rest → Due, a draft, an edited bill or voice). Saved bills, print and WhatsApp unchanged.
- **Confirmation** `billing-calc.test.js` (tickRest), `bill-forms-characterisation.test.js` (split tick, tick when paid, untick), E2E `themes.spec.js` (name, tap, fill).

### D-032 — Expenses: Edit, saved as a replacement (nothing lost on Cancel)
- **Status** Accepted · **Date** 2026-12-04 · **Decider** Owner ("why can't we have edit as done in the bills?") · **Supersedes** "Void & re-enter" (#99), which voided first and then opened the form, so an abandoned form lost the expense · **Related** [pages/expenses.md](../pages/expenses.md), [calculations.md](../calculations.md) VOID-EXP, EXP-MODE, [security.md](../security.md) `validPersonalDay`
- **Context** Expenses are never edited in place (#99, VOID-EXP); the only correction was Void & re-enter.
- **Decision** The details show Close | **Edit** | Void. Edit opens the section's form filled with the expense (the date / paid by / remarks row open when they differ from today and cash) under "Editing expense" with Cancel. Nothing changes until Save, which in one transaction voids the old expense (`voidReason` "Edited", the usual void fields, so `expenseVoidOk` applies unchanged) and saves the corrected one with `replacesId`, plus its EDIT_EXPENSE audit entry. Same people as Void, needs the internet. Off (with the reason) for an expense that counts a recurring-bill payment or a worker's pay (changed on that page: their payment must move with it, which the rules don't allow in one write) and for a day older than the role may enter now. The old entry shows "Edited" behind Show voided; the new one an "Edited" mark linking to the old. A personal expense edited on the same day moves its `personalExpenseDays` key in one write: the rules gained `drop` (a second key removed, only when its expense is voided after the write); room made by moving four rules comments to security.md (125,896 of 126,000 bytes).
- **Confirmation** `expense-date-mode.test.js` (Edit), `personal-expenses.test.js` (replaceExpense), rules test "expense Edit (2026-12-04)".

### D-033 — AI answers in Ask: AI first, shop data may go to Gemini, contact info never
- **Status** Superseded by D-067 (in part: the word parser's fallback, owner only, the per-phone switch and the number-matching check; the privacy rule stays) · **Date** 2026-12-04 · **Decider** Owner ("I want AI response"; "there is no data privacy concern, so we should be able to send data — just not contact info"; "make guardrails for that") · **Supersedes** D-029; narrows D-028 for this feature · **Related** #558, [ai.md](../ai.md), [calculations.md](../calculations.md) ASK-9, [security.md](../security.md)
- **Context** Ask answered only what its word parser knew ("how is my business doing?" got "didn't understand"). The free Gemini tier may use what is sent to improve Google's products; the owner accepts that for shop data.
- **Decision** With the owner's per-phone switch on (off by default; owner only; live and test builds) and the phone online, every Ask question goes to Gemini (`gemini-3.5-flash-lite`, Firebase AI Logic, App Check) first; it answers through read-only tools that reuse the pages' functions, the word parser and the owner guide. Gemini may receive shop data (bill lines, items, rates, amounts, party names, notes, dates) but **never contact info**: one sanitizer strips phones, e-mails, UPI IDs and contact links from the question and every tool result and drops contact / account / token fields. Guardrails: allow-list, schema checks, size caps, 8 calls, 50 a day and 5 a minute per phone, numeric grounding, no links or "I changed it" claims, a kill switch for all phones in `settings/app`, fallback to the word parser.
- **Consequences** No rules change; ≤ 1 read a minute while asking. Cost on the free tier $0 within Google's quota (ai.md "Cost").
- **Confirmation** `www/js/__tests__/ask-ai.test.js` (scrubber, allow-list, caps, grounding, red team, fallbacks, roles), `tests/ci/ask-ai-evals.test.js` (golden set), `tests/ci/help-index.test.js`.

### D-034 — Recurring bills audit: paid ahead is a credit, a new usual amount keeps the past
- **Status** Accepted · **Date** 2026-12-07 · **Decider** Owner ("check the Recurring Bills page and make sure everything needed is there and correct") · **Related** #437, D-025, [calculations.md](../calculations.md) RB-2, RB-5, RB-6, RB-8, [pages/recurring.md](../pages/recurring.md), [research/recurring-bills.md](../research/recurring-bills.md)
- **Context** An audit found: a payment for next month counted nowhere until that month (the page said "Nothing to pay"); changing the usual amount re-priced every earlier bill that took it (a rent rise made every past month overdue); an unpaid earlier bill showed as "Amount not entered yet" (blue) once the new month began; a stopped bill could not be started again, nor a mistaken one deleted.
- **Decision** A payment for a period not counted yet is a credit now (RB-5; Due now and Credit carried net it). Edit asks **New usual amount from** (default: the first bill not due yet) and first writes the old amount as an entered bill on each earlier bill that took it (one entry per write: the rules add one entry at a time), so the past never changes; no new field, no rules change. Overdue outranks "Amount not entered yet" (RB-6). **Start again** clears a stop (owner, managers); the owner deletes a bill only while nothing is recorded on it (the rules already allowed it). The page shows less text: the state tag alone on a row (a credit added only when there is one), counts only for the states there are, Credit carried only above 0, four Bill-by-bill columns, help behind ⓘ, Record payment first with Edit / Stop / Start again / Delete under ⋯, the open bill's details under its row, stopped bills with nothing left in one closed row.
- **Not done (owner)** A due date at the month's last day (rules allow 1–28), a photo of the bill (no stored-photo pattern yet), and phone push for bills due (Today's line only): for the owner to decide.
- **Confirmation** `tests/oracle/recurring-bills.test.js` ("audit 2026-12-07"), `recurring-bills-page.test.js` ("audit 2026-12-07").

### D-035 — Recurring bills: due on the last day of the month
- **Status** Accepted · **Date** 2026-12-08 · **Decider** Owner (follow-up to D-034's "Not done": a due date at the month's last day) · **Related** #437, D-034, [calculations.md](../calculations.md) RB-1, RB-7, RB-10, RB-11, [pages/recurring.md](../pages/recurring.md), [security.md](../security.md) `rbOk`
- **Context** The due day was 1–28 so every month has it; a bill due at the month's end had to take the 28th.
- **Decision** A **Last day of the month** tick box under the due day (the number box keeps its number keypad and is off while ticked) stores `dueDay` 0. Each bill is then due on its month's last day in local (IST) dates (30 Nov, 31 Dec, 28 Feb, 29 Feb 2028), for every cadence; state, overdue, next due and Today's 3-day line use that date. 0 was chosen over `'last'` so the rules change is one character (`dueDay >= 0`, still an int ≤ 28; the file stays 125,896 of 126,000 bytes); the rules refuse any other value.
- **Confirmation** `tests/oracle/recurring-bills.test.js` ("last day of the month"), `recurring-bills-page.test.js` ("last day of the month"), rules test "recurring bills: create: the shape is checked".

### D-036 — Recurring bills: a phone notification when a bill is due
- **Status** Accepted · **Date** 2026-12-08 · **Decider** Owner (follow-up to D-034's "Not done": phone push for bills due) · **Related** #437, D-034, D-035, [calculations.md](../calculations.md) RB-13, [notifications.md](../notifications.md), [security.md](../security.md) `cashNoteOk`
- **Context** Bills due showed on Today only (RB-11); the payment apps send a reminder before the due date. Bell updates already reach closed phones through the push sender (Apps Script, 5-minute sweep).
- **Decision** A bill due in 3 days or less, and again once overdue, becomes a bell notification (type `bills_due`) for the owners and the managers who see Recurring bills, the writer included, once per bill, period and stage: the doc id is event + person, so the first phone that loads the bills (anyone who sees the page: on open, save, or Today's once-a-day refresh) writes it and a second phone's write is refused; each phone also remembers what it sent. The push sender sends it like any bell update with its own switch, **Bills due** (Settings › Notifications, on by default, owners and managers, needs Phone notifications for the phone). Text: "Electricity (shop) due in 3 days · ₹3,700" / "… overdue · ₹3,700"; a tap opens Recurring bills at that bill. Chosen over the Apps Script working out the bills itself (its `datastore` scope could read them without a new scope) to keep one copy of the RB rules in the app; the cost is that someone must open the app that day.
- **Consequences** Rules: `bills_due` joins `cashNoteOk` (anyone who sees Recurring bills may write it, only for an owner or manager, its own fields, naming a real bill by its name), and may go to its writer; room made by moving five comments to security.md (125,943 of 126,000 bytes). The push sender gained the kind, its text and the tap route (redeployed on the same web app).
- **Confirmation** `tests/oracle/recurring-bills.test.js` ("RB-13"), `recurring-bills-page.test.js` ("RB-13"), `notifications.test.js` (text, switch, writes once), `phone-notify.test.js` (switch, tap), `tests/push-sender/core.test.js` (kind, text, route), rules test "bill reminders (RB-13)".

### D-037 — Crew audit: part months by days, Share on WhatsApp, oldest unpaid month colours
- **Status** Accepted · **Date** 2026-12-08 · **Decider** Owner ("do the same full review for the Crew page") · **Related** #373, #598, D-034, [calculations.md](../calculations.md) WP-1, WP-6, WP-12, WP-13, [pages/workers.md](../pages/workers.md), [research/crew.md](../research/crew.md)
- **Context** An audit found: an older entry's row on a phone was a blank box (its buttons squeezed the text to nothing); the ⓘ in the pay form sat on its own line; a member's details opened below the whole list; the row said the same amount twice ("₹9,000 due" and "₹9,000 still to pay"); a member owed for months was as grey as one due today; a member who joined or left mid-month was owed the whole month; voiding a salary expense in Expenses left Today's salaries line stale until the next day; "Working again" restarted silently at the last pay; a member added by mistake could not be deleted; there was no way to send a member their month. A raise already kept the past (pay steps from a month, WP-1); a test now pins it.
- **Decision** Part months by days (WP-13): **Started on** (Add member) and **Last day worked** (Mark as left) store that month's pay as pay × days ÷ days in the month, whole rupees, as ordinary pay steps (no new field, no rules change). Owed tags take the colour of the oldest unpaid month (Outstanding's 30 / 90 days). **Share** sends the month as WhatsApp text. Voiding a salary expense in Expenses updates the page and Today at once. **Working again** opens the edit form with the pay before leaving. **Delete member** while nothing is recorded (the rules already allowed the owner). The page shows less: one state tag per row (an advance added only when there is one), counts only for the states there are, Advances carried only above 0, four Month-by-month columns, help behind ⓘ, Record pay first with Share, Edit / Mark as left / Working again / Delete under ⋯, details under the row, members who left with nothing owed in one closed row; the pay form starts at what is still to pay.
- **Not done (owner)** Attendance (present / absent / half day), daily wage, overtime, loans recovered in instalments, a phone number or note per member, and a push reminder on pay day: each needs new stored fields, so a rules change (the rules are near their size budget); for the owner to decide (see the research note).
- **Confirmation** `tests/oracle/worker-pay.test.js` and `workers-page.test.js` ("audit 2026-12-08"), `tests/oracle/recurring-in-money.test.js` ("crew pay against Money, Today and Labour").
- **Crew pay defaults to Cash (owner, 9 Dec)** The pay form starts at **Cash** for a pay and an advance alike (the crew are paid in cash); Online is one tap. It had no default so that a cash pay was never recorded by accident (D-026); the owner chose the faster default. A payment's saved mode never changes (entries are voided, not edited; Expenses › Edit keeps the expense's mode, D-032). The "Counts once in Money and Today." line is gone; its help is the ⓘ by the form's title. The form's segmented controls keep a clear gap above the next field's label (shared `.field > .seg`).
- **Display only (owner, 9 Dec)** The page's 4th card is **Advance**, shown at ₹0 too, so the cards stay two by two (WP-10). **Month by month** settles the oldest unpaid month first (WP-14, `allocateOldestFirst`): a later pay that clears older months shows on them as Paid "in Dec", the paying month keeps only its part, and any excess is the advance. The member's row tag, its colour (oldest unpaid month) and the page's counts use the same allocation (`monthView`, CB-2), so the row and the table agree. No total changes (WP-2 … WP-13, the cards, Share, Today); `tests/oracle/worker-pay.test.js` ("WP-14") and `workers-page.test.js` ("owner, 9 Dec 2026").

### D-038 — Profit counts labour once: + labour cut from bills (OD-03 step 2)
- **Status** Accepted · **Date** 2026-12-08 · **Decider** Owner ("profit must not count labour twice"; purchase cost stays at the bill line rate) · **Closes** OD-03 step 2 (open since 8 Nov 2026; step 1 = T-LAB-4) · **Related** [calculations.md](../calculations.md) M6, M7, M21, T-LAB-5, F4, [pages/money.md](../pages/money.md), owner review F4 / F5 (8 Dec 2026)
- **Context** Goods are costed at the line rate (before labour) and the labour paid to the labourers is a business expense (M4), while the labour cut from the purchase bills (M7, palledari deducted from suppliers / farmers) was never credited: profit was low by M7.
- **Options** (a) cost goods at the price after labour; (b) keep the line rate and add the labour cut back in profit.
- **Decision** (b). M6 = M3 − M4 + M7 − M5, so profit's labour cost is paid − cut (T-LAB-5). One rule, `profitOf()` in `utils/finance-calc.js`, used by Money (ladder, headline, compare, profit by month / day), month snapshots, Statements › Month statement, the period summary (WhatsApp / print) and Ask. Money's ladder shows "+ Labour cut from bills" (बिलों से कटी मज़दूरी); Spending's "Labour" row (the same M7 next to the Labour expense category, a different number) is removed, so no two "Labour" rows show different numbers. M7 and the profit term read the bills by T-LAB-1's day rule, as Today and Money › Labour. Item profits (Insights I1) stay per item before labour.
- **Consequences** Profit rises by the period's labour cut. `SNAPSHOT_VERSION` 4: older month snapshots are rebuilt once (until then they show the old profit).
- **Confirmation** `business-metrics-units.test.js` ("D-038"), oracle `F4_profit` (`tests/oracle/oracle.js`), `finance-calc.test.js`.

### D-039 — Party ledger: a period with an opening balance; the customer's copy is a PDF to their number
- **Status** Accepted · **Date** 2026-12-08 · **Decider** Owner (Statements review ST-1, ST-3, ST-5) · **Related** D-033, [calculations.md](../calculations.md) ST3, [pages/statements.md](../pages/statements.md)
- **Context** The Party ledger had no period and no opening balance, so a buyer could not get an "Apr–Nov, opening ₹X" statement. Its WhatsApp share was the last 10 rows as text to no number, ending in the export stamp; Print put the internal "Matches Dues" check on the customer's paper. Dues had its own open-bills "Statement".
- **Decision** One control row: the party and This month / Last month / This FY / Choose dates… (default This month). The first row is the opening balance (everything before the period), the last the closing balance; the Dues check shows on screen only, and only when the period reaches today. WhatsApp sends the whole statement as an A4 PDF, to the number saved on the party's newest bill when there is one (Android: a new AppShell.shareFileToWhatsApp; older APKs and browsers without a number use the share sheet; a browser with a number downloads the PDF and opens that chat). Print and the PDF carry the shop name, the period and the rows, never the Dues check or the export stamp; the export is still confirmed and audited. Because an old bill settled after the start is only on the phone once all bills are loaded, WhatsApp, Print and CSV load all bills first (once a session). The number is used only for the link on this phone and is never sent to AI (D-033). Dues › a party's ⋯ › Statement opens this ledger for roles that may open Statements (a party with no name keeps the open-bills print).
- **Not done** A party query (needs a stored party key, #139) instead of loading all bills; a shop address / phone on the statement (no such setting yet).
- **Confirmation** `www/js/__tests__/statements.test.js` ("party ledger for a period (ST-1, ST-3)").

### D-040 — Statements: a year statement (FY) for the CA; the month statement says "estimate"; printouts and CSVs a CA can read
- **Status** Accepted · **Date** 2026-12-08 · **Decider** Owner (owner review of Statements, ST-2 and ST-4: "add a Financial-year statement under Statements for the CA") · **Related** [calculations.md](../calculations.md) ST2, ST6, ST7, [pages/statements.md](../pages/statements.md)
- **Context** Year end needed Money's FY print, the accountant CSV and hand-typed expenses; expenses and withdrawals could not be exported anywhere. The month statement said "= Profit" where Money says "Profit (estimate)", listed its warnings open, and an empty month was a page of ₹0.
- **Decision** Statements › **Year statement (FY)**: 1 April – 31 March (local), a ‹ FY › picker, Money's figures of the year with expenses by category, labour on its own line as profit counts it, net profit ("estimate" while a cost is unknown), withdrawals and personal expenses apart (never expenses), and dues at the year end; printable / PDF, WhatsApp, CSV. Money › Print on This FY / Last FY opens it (one year document, not two). The accountant CSV adds one row per expense and withdrawal (`category`, `note`). The month statement uses Money's "(estimate)" label, one closed warning row, and "No activity in …" for an empty month (the same for an empty year). The year's labour line is profit's labour cost, paid − cut from bills (D-038, `profitOf`).
- **Printouts and CSVs** (owner, 8 Dec: the accountant CSV printed one summary sentence; Excel showed "########" and read 4 Dec as 12 April) Every Statements print prints its rows; the bill-lines CSV and the accountant CSV print their own CSV columns in the CSV's order (landscape), totals first. A printout's header is "Shop · statement · period" once, the print time at the foot. Days in every Statements CSV and the stamp are `DD-Mon-YYYY` (04-Dec-2026) with the time `HH:mm` in its own column: English month names can't be read month-first in any spreadsheet locale, Excel still keeps them sortable dates (shown 04-Dec-26), and they fit the default column; chosen over `DD-MM-YYYY` (read as M/D by a US-locale Excel) and text-prefixed ISO (a CA can't filter it by date). No "By" row on files or printouts (who exported it stays in the audit row).
- **Confirmation** `www/js/__tests__/statements.test.js` ("FY statement (ST7)…": 31 Mar / 1 Apr, dues at the year end, the CSV with expenses and withdrawals; "every printout carries its rows"; "CSV days are DD-Mon-YYYY"), `exports.test.js` (the stamp).

### D-041 — Insights owner review: To do waits for its inputs, like-for-like comparisons, period only where it works
- **Status** Accepted · **Date** 2026-12-08 · **Decider** Owner (Insights owner review, INS-1/2/3/6) · **Related** [calculations.md](../calculations.md) I5, I9, PT2, CMP, [pages/insights.md](../pages/insights.md)
- **Context** To do drew before stock had loaded ("stock lasts about 0 weeks") and its loss cards appeared a moment later; the season calendar counted the running part month as a full month and read 3 calendar years while saying "last 2 years"; Product traffic compared 7 days with a whole month ("−74% vs Nov"); the period picker showed on Seasons views it does not drive, and its row differed from Money's.
- **Decision** To do shows grey rows until stock (ready, not updating), month snapshots and the season calendar are loaded, then draws once; a stock change refreshes it. I5 uses the last 24 whole months. A running month in Product traffic is compared on days 1…today of the month before and of last year (from loaded bills; "—" when not loaded). The period row is Money's (‹ 1–8 Dec 2026 › 📅 + compare icon); hidden on Seasons › Calendar and Rate trends; Compare only on Items.
- **Confirmation** `insights-page.test.js` ("owner review (8 Dec)"), `product-traffic.test.js` (INS-3).

### D-042 — Money › Worth: a running bank/UPI book; withdrawals come from the bank
- **Status** Accepted · **Date** 2026-12-08 · **Decider** Owner (owner review of Money, 8 Dec: "withdrawals come from the bank, not the drawer"; F1 step B, F10 approved for build) · **Related** [calculations.md](../calculations.md) ACC-ASOF, BANK-1…BANK-4, M15, M15-SINCE, [pages/money.md](../pages/money.md), [security.md](../security.md)
- **Context** Net worth used a hand-typed bank balance with no date, so every online sale, purchase or due payment moved stock and dues but not the bank (paying a supplier ₹50,000 online raised net worth by ₹50,000). The owner does not take cash from the drawer: drawer cash goes to staff; withdrawals come from the bank.
- **Decision** Every account balance has an "as of" day (a closed nudge after 7 days). An account marked **Bank, with UPI** is a running book: the opening balance on a day, plus online sales and dues received, minus online purchases, dues paid, online expenses and every withdrawal since then. A balance saved for today is the balance at that moment; for an earlier day, that day's closing balance. A correction is an **Adjust balance** entry with a day, never an overwrite. Withdrawals stay out of the cash drawer. Net worth while today's drawer is open uses the expected cash now (owner and managers). Month snapshots keep net worth (`m.W`), shown as "▲ ₹x since 1 <month>".
- **Consequences** Data lives in the existing `settings/accounts` doc (`asOf`, `book`, `at`, `adj`) and `monthStats.m` (no new collection). firestore.rules: `worthAccountOk` accepts those fields. Rentals are not in the book.
- **Confirmation** `business-metrics-units.test.js` ("bank book"), `money-page.test.js` ("bank book", "F1"), rules tests "settings/accounts".

### D-043 — Rate trends shows actual (bills) and set (Items & rates) rates
- **Status** Accepted · **Date** 2026-12-08 · **Decider** Owner (Rate trends review: "why don't we have a zoom option here? also no values"; "show BOTH actual and set"; "really give insight") · **Related** #65, D-028, [calculations.md](../calculations.md) RT1, RT2, RT3, RT-DAY, RT-INS, [pages/insights.md](../pages/insights.md)
- **Context** From the cutoff (15 Nov 2026, when the old app's 8,096-bill history was carried over) the rate line followed the rate set on Items & rates instead of what bills were actually made at, so a rate sold under or bought over the set rate never showed. The chart had no values, no zoom, labels inside the plot overlapped, the kg axis label was cut off, and a green paragraph about the carried history took a card.
- **Decision** Each rate (purchase, retail, wholesale) shows the **actual rate from bills** as the main, solid line for the whole range: the kg-weighted average of the bill line rates (Σ kg × rate ÷ Σ kg) per day when the range is ≤ 95 days (weeks for any part whose bills are not on the phone), else per week (per month beyond 3 years); before the cutoff from the carried rateStats, after it from Bahi's bills. A period without bills is a gap, never 0. The **set rate** (Items & rates, first rate of the list) is a thin step line from rateHistory, only from the cutoff on. The band between the actual buy and sell rates is shaded (green, red when sold below cost) and a below-cost period gets a small red mark. One tooltip and crosshair shared by both charts: date (DD-Mon-YYYY), "Set ₹28.0 · Actual ₹26.7 (−4.6%)" per rate (D-050 renames them: "Purchase: bills ₹26.7 · your rate ₹28.0"), margin per kg, kg bought and sold. Range chips 1M · 3M · 6M · 1Y · All (6M on a phone, 1Y on a computer), pinch / sideways drag on a phone (a vertical swipe still scrolls), drag-select or Ctrl + wheel on a computer, Reset when zoomed. The carried-history paragraph and the Rebuild area for a carried history are gone. No new reads: rateStats, the loaded bills and the cached rateHistory only.
- **Insight callouts** (at most three, one line each, largest ₹ effect first, none when the period has fewer than **3 bills**):
  - **Margin per kg** = kg-weighted actual sale rate − kg-weighted actual purchase rate over the range; retail and wholesale shown apart when they differ by **≥ ₹2/kg**; the change against the same length just before (not for All or a zoomed range). ₹ effect = |change| × kg sold.
  - **Discount leak** = Σ (lowest set rate in effect − sold rate) × kg over retail and wholesale lines at least **₹0.10/kg** below it, from the cutoff on; the lowest rate of the list, so selling a lower quality at its own rate is not a leak; shown from **₹100**.
  - **Stale rate**: the actual purchase rate since a sell rate was last changed (or since the cutoff) against the **28 days** before moved by **≥ 3 % and ≥ ₹1/kg**, at least **7 days** after that change; ₹ effect = |move| × kg sold since. "Update rate ›" opens the item on Items & rates.
  - **Season tip**: with **≥ 12 months** of purchases, the two calendar months in a row with the lowest kg-weighted purchase rate across the years, when **≥ 3 %** below the average.
  - The item picker puts items with a leak in the last month (⚠) or a stale rate (▲ / ▼) first, from the bills on the phone and the rate changes kept on it (an item opened before).
- **Confirmation** `www/js/__tests__/rate-chart.test.js`, `rate-trends-module.test.js` ("history carried from the old app").

### D-044 — Statements holds only documents nothing else has
- **Status** Accepted · **Date** 2026-12-08 · **Decider** Owner (owner review of Statements, 8 Dec: "why do Day book, Party ledger and Item ledger repeat other pages?") · **Related** D-039, D-040, [pages/statements.md](../pages/statements.md), [pages/history.md](../pages/history.md), [pages/rates.md](../pages/rates.md)
- **Context** Statements had seven tiles. The day book repeated History (and Today), the party ledger was a second way to Dues' party statement, the item ledger belonged to the item, and the two CSV tiles were one export with two shapes.
- **Decision** Statements ends with three tiles: **Month statement**, **Year statement (FY)** and **Export** (Bill lines or For the CA, one period; owner only). The **day book** of the days History shows is History's owner-only Print or share (WhatsApp, Print / PDF, CSV; All dates = today; Today keeps the current day). The **party ledger** (period, opening and closing balance) opens from the party: Dues › a party's ⋯ › Statement and Insights › Parties; Back returns there. The **item ledger** is **Stock history** on the item's dialog in Items & rates (stock in and out, average cost, Print), for the roles that may open Statements. Old links `statements-day` and `statements-item` open History and Items & rates; `statements-csv`, `statements-accountant` and the new `statements-export` open Export.
- **Consequences** The documents, their figures, exports, stamps and audit rows are unchanged (the same Statements code makes them). Export has no WhatsApp: it makes a file.
- **Confirmation** `statements.test.js` ("D-044"), `old-pages-routes.test.js`, `history-filters.test.js` (dayBookSpan), e2e `tabs-smoke.spec.js`.

### D-045 — Money explains the period: Today's things stay on Today, documents stay on Statements
- **Status** Accepted · **Date** 2026-12-08 · **Decider** Owner (owner review of Money, 8 Dec: "money in/out first, the breakdown behind a tap"; "remove what repeats Today") · **Related** D-038, D-044, [pages/money.md](../pages/money.md), [design-system.md](../design-system.md)
- **Context** Money's Profit tab ran about four phone screens with cash flow at the bottom; Spending opened on three sentences; the Labour tab and the "Today" period repeated Today; WhatsApp / Print made a second month summary next to Statements' Month statement.
- **Decision** Profit: the profit, then **Money in and out** (Money in, Money out, Net money in; day by day one tap below), then the profit steps behind one tap (**How we got here ▾**), then Profit by month. Spending: the categories right under the total; its sentences behind the ⓘ of By category. No Labour tab: the labour day by day opens from Today › Labour with a ‹ bar (old `money-labour` links too). No Today period in Money's or Insights' menu; a remembered Today opens on this month, and ‹ › from a chosen day can still step onto today. Share: for the owner, a month links to its **Month statement ›** and a financial year to its **Year statement (FY) ›** on Statements; other periods share nothing; a comparison (period B) and managers keep the WhatsApp / Print summary.
- **Consequences** No figure changed: the same summary and the same rows, moved. Statements gained `selectMonth`.
- **Confirmation** `money-page.test.js` ("a month links to its Month statement"), `labour-history.test.js`, `fy-periods.test.js` ("no Today period").

### D-046 — One name for purchases; purchases in one place; ledgers are one line a row and open their bill
- **Status** Accepted · **Date** 2026-12-08 · **Decider** Owner (owner review of Money, Insights and Statements, 8 Dec: "one name for purchases", "the same period control", "compact rows, tapping a row opens its bill") · **Related** D-044, D-045, [calculations.md](../calculations.md) M16, I11, [pages/insights.md](../pages/insights.md), [pages/statements.md](../pages/statements.md)
- **Context** The same ₹ figure was "Bought, after labour" (Money), "What you bought" / "Bought for" (Insights) and "Purchases" (Statements); Insights showed purchases both on Items and on Parties; the party ledger took three lines a row on a phone, the stock history cut off its average cost, and no row opened its bill.
- **Decision** **Purchases / ख़रीद** everywhere for that figure ("after labour" behind an ⓘ on Money). Insights › Items is sales only; the purchases by item are **By item** under Parties › Purchase customers. Statements' month and year use the one-line period control of Money and Insights (‹ period › and the calendar menu). The party ledger is one line a row on a phone (date · what · +sold / −paid · balance), the day book prints its totals first, the stock history fits a 390 px sheet, and a row with a bill (party ledger, stock history) opens that bill. Opened from a party, the ledger shows only the party and the period.
- **Consequences** No figure changed; labels, places and row layout only.
- **Confirmation** `statements.test.js` ("a ledger row opens its bill"), `insights-page.test.js` ("sits under the suppliers").

### D-047 — Money opens on Worth: tabs Worth · Profit · Spending
- **Status** Accepted · **Date** 2026-12-09 · **Decider** Owner (owner request, 9 Dec: "Worth · Profit · Spending") · **Related** D-045, [pages/money.md](../pages/money.md)
- **Context** Money's tabs were Profit · Spending · Worth and Money opened on Profit.
- **Decision** The tabs are **Worth · Profit · Spending** (Hindi the same order) and Money opens on Worth. The last tab opened stays open for the rest of the visit (kept in memory, nothing stored); routes such as `money-profit`, `money-cash`, `money-spending` and `money-labour` still open their own section. A Labour link for a role that can't see it opens Worth.
- **Consequences** No figure changed; order and first tab only.
- **Confirmation** `money-page.test.js` ("tabs are Worth · Profit · Spending").

### D-048 — Payment differences under ₹5 are ignored silently (configurable)
- **Status** Accepted · **Date** 2026-12-09 · **Decider** Owner (9 Dec, purchase bill ₹3,019 paid ₹3,015 could not be printed: "for lack of change we pay in a round figure"; "I had mentioned in the past that if the diff is < ₹10, ignore it"; "usually we keep it less than 5"; "no round off" wording) · **Related** BF-SPLIT, BF-IGNORE, BILL-IGNORED, M27 in [calculations.md](../calculations.md); the old app's 7 bills of ₹1–2 accepted without a due, which the owner said to ignore at the cutover (Q:\aadhat\cleanslate\OWNER-FIXES.md, "the ₹10 round-offs: IGNORE")
- **Context** Cash + Online + Due had to match the bill total within ₹1, so a bill paid a few rupees short or over showed "₹4 left" and blocked Print. The old app let such bills through and recorded nothing, so their totals never reconciled.
- **Decision** When cash + online + due differs from the bill total by **less than ₹5** (strict; purchase, retail and wholesale), the bill saves and prints silently: no error, no extra line, no "round off" wording on screen, print or WhatsApp, and the due stays as typed. The signed difference is kept on the bill as `payment.ignoredDiff`, so paid + due + difference = total. ₹5 or more is refused as before. Settings › Billing tools has one row, **Ignore differences under ₹[5]**, with a switch (on by default) and the amount (whole rupees 1–100), for the owner or a manager allowed in Roles & access; off restores the old check.
- **Consequences** Profit counts the difference (a purchase paid less costs less, a sale paid less brought in less) through `profitOf` as M27, shown as "± Payment differences" on Money and Statements only when not 0. It is never a due and never money (the drawer uses the cash paid). The party ledger shows the bill net of it; the Accountant CSV has a `difference` column. The rules accept `payment.ignoredDiff` in the split (a number under 100 either way) and a payment never changes it.
- **Confirmation** `billing-calc.test.js` (BF-IGNORE: short, over, at and over the amount, off, a custom amount), `bill-checks.test.js` (Print is not blocked), `finance-calc` profit with a difference, `rules-tests/test.js` ("D-048").

### D-049 — SAMPLE records count nowhere; profit is an estimate only when enough was sold beyond stock; an empty comparison is "—"
- **Status** Accepted · **Date** 2026-12-09 · **Decider** Orchestrator for the owner (profit investigation of 9 Dec on the dev books) · **Related** D-038, D-044, [calculations.md](../calculations.md) SAMPLE, M6 (UNCOSTED-MATERIAL), I1, CMP-AB (CMP-EMPTY)
- **Context** The 17 SAMPLE docs on bahi-happa-dev (`sample: true`, bill numbers `…-S01`) were counted in Money, Insights, Statements, Today, Dues and stock. Kg sold beyond the recorded stock are costed at ₹0, so profit was too high, and any such kg, however few, marked profit "(estimate)". A comparison period with no bills showed ₹0 and large % changes.
- **Decision** One filter for totals, `countsInFigures()` (not voided, not SAMPLE), used by every total; History still lists SAMPLE records. Profit is "(estimate)" only when the kg sold beyond stock sold for more than ₹1,000 or more than 5% of the period's sales; then one collapsed note names the items ("Some items sold beyond stock: Gehu, Chaval…"). Insights › Items shows any item with kg sold beyond stock as "Cost not known", with no threshold. The figure itself is unchanged. A comparison period with no bill and no expense is not known ("—").
- **Consequences** The stock checkpoint format goes to 6 and the month snapshots to version 5, so both are rebuilt once without SAMPLE records. Small oversells no longer mark profit as an estimate.
- **Confirmation** `business-metrics-units.test.js` (SAMPLE, UNCOSTED-MATERIAL, CMP-EMPTY), `money-page.test.js` ("CMP-EMPTY").

### D-050 — Money, clean and minimal: one headline a tab, a comparison table, bars and a net worth line
- **Status** Accepted · **Date** 2026-12-09 · **Decider** Owner (owner feedback, 9 Dec: "Money page, I don't find it clean") · **Related** D-043, D-045, D-047, D-049, [pages/money.md](../pages/money.md), [design-system.md](../design-system.md) (Charts)
- **Context** Money had sentences under its headlines ("Biggest gain…", "Biggest outflow…", "Tap a day…"), a day-by-day chart of signed net money the owner found confusing, categories as bars that all opened the same list, the accounts form on the page and no trend for net worth.
- **Decision** One headline figure a tab, then a few rows, then details behind a tap; no sentences on the page (the "Biggest gain…" sentence is gone, also from behind the ⓘ); warnings closed. **Worth**: net worth with "▲ ₹x since 1 Dec", rows Stock, To receive, Cash in drawer (now), Bank / UPI, To pay, and **Net worth over time** (a line, M15-TREND); the accounts behind a tap. **Profit**: **Profit (earned)** with one line "▲ ₹42,000 (+15%) vs Nov" (CMP-DELTA), then Sales, Purchases, Business expenses and **Money in − out** (M14, was "Net money in"; "cash + bank" under it; its ⓘ: money actually received − actually paid, withdrawals apart) each with its ▲▼; no comparison table and no sideways scroll. The baseline is the previous period; last year once it has figures; a period B when chosen (CMP-BASE); none (no ▲▼) when it has no figures (CMP-EMPTY, #620). Comparisons are on Profit only. Charts: one card **Sales & purchases | Profit** (grouped bars a month, a day each when zoomed into the period; Profit with last year beside it), and **Money in and out by day**, **In | Out**, cash and online stacked with the total. How we got here, Money in and out and Stock check behind a tap. **Spending**: categories first as a table (amount, %; a row opens only that category, FB-CAT), withdrawals on their own. **Charts everywhere**: bars for amounts per period (day bars become weeks beyond 90 days), a line for a balance over time; the range chips, zoom, Reset and tap tooltip of Rate trends (D-043) shared (`utils/chart-window.js`, `ui/chart-gestures.js`, `ui/time-chart.js`); **series chips** on every chart, Money's and Rate trends' (`ui/chart-series.js`): tap to hide or show a series, one stays, the axis rescales, the tooltip names only what is shown, kept for the visit; a bar's tooltip ends with **Open ›** (that month or day). On the item rate chart (Insights) the legend is only the chips Purchase | Retail | Wholesale (no ₹ in them); a small key under it says "━ From bills · ── Your rate" (was "Actual" / "Set"; Hindi "बिल से" / "आपका रेट"); the current rates are one line above the chart, "Your rate now: Purchase ₹20 · Wholesale ₹21.8"; the tooltip reads "Purchase: bills ₹21.4 · your rate ₹20.0", then the margin and kg.
- **Consequences** No figure and no calculation changed; no new Firestore read (the net worth line uses the month snapshots Money already reads). "Profit" on Money reads "Profit (earned)"; "Net money in" is "Money in − out" on Money and in the period B card and summary.
- **Confirmation** `money-page.test.js` (the baseline, no ▲▼ without one, the rows, the charts and their sums, the series chips, the category row, comparisons only on Profit), `rate-chart.test.js` (week bars, chips, axis), `rate-trends-page.test.js` (its series chips), `tests/oracle/screens.test.js` (money in − out by day == oracle), `pages-characterisation.test.js`.

### D-051 — Web Google sign-in goes through <project>.firebaseapp.com on every host
- **Status** Accepted · **Date** 2026-12-09 · **Decider** Owner (9 Dec: web Google sign-in failed with "Error 400: redirect_uri_mismatch" on both sites and the preview channels; "push directly") · **Related** [google-sign-in.md](../google-sign-in.md), [security.md](../security.md) "Google sign-in authDomain"
- **Context** Since 8 Nov (`bbdedce1`) `www/firebaseConfig.js` set the Firebase `authDomain` to the page's own host on Firebase Hosting, so the popup / redirect helper was same-origin (a redirect through another domain loses its result in browsers that partition third-party storage). The projects' Google OAuth web clients only allow `https://<project>.firebaseapp.com/__/auth/handler`, so Google refused every web sign-in. The clients can't be edited until the owner turns on 2-step verification for the Cloud console. The Android app signs in natively and was not affected.
- **Decision** `authDomain` is `<project>.firebaseapp.com` on every web host (live, dev, preview channels, localhost). The popup stays; the redirect fallback (only when the popup can't open) stays too, accepting that a partitioning browser may lose its result and the person taps again. The CSP already frames `https://<project>.firebaseapp.com` (written by `npm run apply:happa-config`).
- **Consequences** Web Google sign-in works again on both sites and previews. Going back to the same-origin helper needs each site's origin and `/__/auth/handler` added to the project's Web OAuth client first (steps in security.md).
- **Confirmation** `happa-config.test.js` ("D-051"), the account chooser opening on https://bahi-happa-dev.web.app and https://bahi-happa.web.app.

### D-052 — Insights is for looking things up: Items and Parties, an item page and a party page; actions on Today
- **Status** Accepted · **Date** 2026-12-09 · **Decider** Owner (Insights structure, 9 Dec: "Insights is for looking things up; actions go on Today; documents go in Statements"; preview first) · **Related** D-041, D-043, D-044, D-046 (its "By item" table is gone), [calculations.md](../calculations.md) I1, I2, I5, I7–I11, I13, I14, [pages/insights.md](../pages/insights.md), [pages/today.md](../pages/today.md)
- **Context** Insights had four tabs (To do, Items, Parties, Seasons) with Rate trends and Product traffic three taps deep under Seasons; To do repeated Today's dues; an item row opened only the rate trend; purchases showed in three places; the "add up" line took a row on every tab.
- **Decision** Two tabs, **Items** (first) and **Parties**, under Money's one-line period row (Compare behind ⚙). Items: a headline Sales · Profit · Kg with ▲▼ against period B or the period before (none when that period's bills are not on the phone; Profit opens Money); one control row (search, sort Profit / kg / Sales / Margin) and the chips Retail, Wholesale, Losing, Not selling (30 days, Stock's rule); a table Item · kg · Sales · Profit · ₹/kg · ▲▼ with ⚠ for a sale below cost or, from Rate trends' kept copies, below the set rate or a stale rate (no reads). A tap opens the **item page**: profit, margin/kg and up to three callouts; the rate chart (actual vs set, zoom); kg bought and sold (Product traffic merged into it); profit by month as bars (loaded months from bills, older ones from the month snapshots already read); "Busy: Apr–May · Cheapest: Mar" only with 12 whole months; who it was sold to and bought from; Stock history ›, Edit rate ›, Bills ›. **Parties**: Sales | Purchases (the people you buy from are customers too, v730, so no "Suppliers" word), search, sort Amount / Profit / Due / Last bill; Party · Bills · kg · Amount · Profit (sales) · Due · Last bill; a tap opens the **party page**: amount, profit, due, days to pay, items, Ledger ›, Share statement ›. To do moves to **Today › Needs attention** (below cost, low profit, "Mahua season in 3 weeks: stock up", not selling; the top 3 and "+N more"); overdue dues stay Today's reminders. Seasons, Rate trends and Product traffic go; their old links open the item page (or Items without an item). The "add up" line shows only when they don't, as a closed warning. A cost in doubt (I8-DOUBT) is a data problem in the Anomalies list, not an action line. Ask stays the 💬 in the bar at the top of every page.
- **Consequences** No figure changed (same helpers; new pure ones for kg, ₹/kg, party profit, dues, items and days to pay, I13 / I14). Reads: Insights no longer reads the season calendar when it opens (it was ~1 read per item per session for To do); an item page reads what Rate trends read for that item (its year docs and rate changes, kept per item); Today's stock-up reads the season calendar at most once a month on a phone (the running year is kept for the month, settled years per history build) plus the rate-history status (1 read, kept 5 minutes).
- **Confirmation** `insights-page.test.js`, `old-pages-routes.test.js` (D-052 routes), `role-access.test.js` (item page), `tests/oracle/business-metrics.test.js` (I13, I14), e2e `tabs-smoke.spec.js`.

### D-055 — Ask by voice: a mic for the question, a short spoken summary on this phone's own voice
- **Status** Superseded by D-067 · **Date** 2026-12-09 · **Decider** Owner ("Can we have mic option in the ask and the speaker? Also if I ask something you should be able to provide the summary of the ask on the speaker"; details by Agent, the owner may override with a new entry) · **Related** #88, #131, #498, D-033, [pages/ask.md](../pages/ask.md), [voice-billing.md](../voice-billing.md)
- **Context** Ask was typed only. Voice billing already listens (the Android app's recogniser through `@capacitor-community/speech-recognition`, Chrome's Web Speech API) and reads back with an on-device voice.
- **Options** Summary: (a) a `spoken_summary` field from Gemini · (b) the first sentences of what the answer shows. Voice: any `speechSynthesis` voice · on-device voices only · a native TTS plugin.
- **Decision** A 🎤 in the Ask box reuses voice billing's listen (`openSession`, `micPermission`, `voiceErrorKey`) in the app language (`hi-IN` / `en-IN`): partial words fill the box, the first pause asks (a second tap stops sooner). It shows wherever a recogniser exists, without the Voice billing switch. (b): `utils/ask-speech.js` speaks the first 1–2 sentences of the answer's lines (AI points or the app's own lines), skipping rows with more than 4 figures, without markdown or emoji, contact info removed (`contact-scrub.js`), at most 240 characters; (a) was not taken because a model-written summary would bypass ASK-9's figure check. Only an on-device voice speaks (`ui/local-voice.js`, shared with voice billing): nothing is sent to read it; no native TTS plugin (an APK release). A spoken question is always answered aloud; a typed one only with **Read answers aloud** on (`happa.askSpeaker`, per device, off by default). Each answer has Listen / Stop; leaving Ask, a new question or sign-out stops it.
- **Consequences** No reads, no rules change. Where there is no on-device voice (often the Android WebView) the switch and Listen are hidden and the mic still works. Usage counters `ask.voice`, `ask.spoken` (never the text).
- **Confirmation** `www/js/__tests__/ask-voice.test.js` (summary, contact info, when it speaks, mic fill and ask, denied mic).

### D-058 — Today's Day report is closed when the app opens; app health is not on Today
- **Status** Accepted · **Date** 2026-12-09 · **Decider** Owner (9 Dec, phone screenshot of Dev's Today: "why is this not folded by default?"; "push directly") · **Related** NEW-06 (reversed), #589 (warnings closed), [pages/today.md](../pages/today.md), [design-system.md](../design-system.md) "Warnings"
- **Context** The Day report opened by itself once a day on a High anomaly, a short / extra cash count or an app health check below target, and the phone then remembered it open. App health lines ("Data reads: only 71.4% passed today (target 95%, 14 runs)" with **Open app health**) sat inside it next to "No issues today".
- **Decision** The Day report is closed every time the app opens, whatever it holds; a tap opens it until the app is closed (the row keeps the amber dot and the counts). App health (TIP checks) is not on Today at all: it stays in Settings › App health for owners and managers. "No issues today" shows only when there is nothing today and nothing older to review; an older record still to review shows "Review N" on the closed row.
- **Consequences** Today no longer reads today's `tipHealth` docs (up to 50 reads every 30 minutes per owner/manager phone). An owner sees a check below target only on Settings › App health and in the daily `tip-auto` GitHub issues.
- **Confirmation** `anomalies-module.test.js` ("D-058"), e2e `today-layout.spec.js` (Reminders and the Day report start closed).

### D-059 — Items & rates looks and works like Insights › Items; one item page; kind colours only as small accents
- **Status** Accepted · **Date** 2026-12-09 · **Decider** Owner (9 Dec: "not the colour as such, the UX look and feel"; "the app has not used vibrant colours") · **Related** D-052, D-044, [pages/rates.md](../pages/rates.md), [design-system.md](../design-system.md) §3 Rates and Stock
- **Context** Items & rates had a row of three big buttons (Export, Import, Add item), rate columns filled with bright tints and cells stacked up to four lines when an item had several preset rates; a tap opened an edit dialog with coloured boxes, a second item screen beside Insights' item page.
- **Decision** One control row (search, ⋯ with Show archived, A–Z order, Export, Import, and a compact +). Insights' table: no column fills, the item column sticky; a rate cell lists every preset rate one per line in saved order (Billing's default first), the row only as tall as needed (owner, 10 Dec: "all rates are not visible; make them multi-line as before"; it was the first preset and a muted +N on 9 Dec). A tap opens the item sheet straight away (owner, 10 Dec: "rate edit is two clicks away; make it one"), with **Item details ›** to the item's one page (Insights › item), which has a Rates panel listing every preset and Edit rate › opening the same sheet (plain fields); staff, who can't edit rates, go to the page. Kind colours are only small accents (a dot, a chart line) from the rate chart's tokens; no coloured fills anywhere on these screens. Stock's kg is plain ink (amber when low, red below zero stay).
- **Consequences** No figure or rule changed; no reads added (the item page already reads only for its chart). Wholesale was amber on data (chart, dots) and violet as Billing / History's mode dot; D-077 makes it one amber everywhere.
- **Confirmation** `module-pages.test.js` (every preset one per line, tap opens the item page, no column fills), `insights-page.test.js` (Rates panel, Edit rate), `items-by-id.test.js`.

### D-060 — Tab bar: Billing · Today · History · Items · More; Dues moves into More
- **Status** Accepted · **Date** 2026-12-09 · **Decider** Owner (9 Dec: "at the bottom we can have Items instead of Dues") · **Related** D-059 (Items & rates), the Dues naming decision above, [pages/outstanding.md](../pages/outstanding.md), [design-system.md](../design-system.md) App shell
- **Context** Items & rates is opened many times a day (rates, the item page); Dues has several other doors (Today's reminder, Money › Worth).
- **Decision** The phone tab bar is Billing · Today · History · **Items** (Items & rates, the tag icon; Hindi आइटम) · More. **Dues** is the first page in More. Dues stays reachable from Today › Reminders, Money › Worth (To receive / To pay) and, new, Insights › a party with a due › **Dues ›** (Dues on that party). Routes and old links to `due` are unchanged; with Dues open, More is the marked bar item. The side menu's Daily group and the desktop sidebar follow the bar's order (Billing, Today, History, Items & rates, Dues, Wholesale, Expenses, Stock, Ask), and so do Alt+1…9.
- **Consequences** No data or rules change. Swiping between bar pages now runs Billing → Today → History → Items. Desktop Alt shortcuts change number (Alt+1 Billing, Alt+5 Dues).
- **Confirmation** `bottom-nav.test.js` (bar, More's first page, highlight), `insights-page.test.js` (party Dues ›), `keyboard-shortcuts.test.js`, e2e `app-shell.spec.js` (sidebar order, Alt keys).

### D-064 — Printed bill: Mixed language by default, like the old app
- **Status** Accepted · **Date** 2026-12-10 · **Decider** Owner (10 Dec: "Mixed (like old app) must be the DEFAULT receipt language") · **Related** D-009, [printing.md](../printing.md), [calculations.md](../calculations.md) BILL-LINES
- **Context** The old app's slip had an English header (Receipt, Bill and date, Customer, Note) and a Hindi item table and totals; Bahi printed the whole slip in English or Hindi (else the app language), cut long item names and printed "Total" twice on a purchase (lines, then payable).
- **Decision** Settings › Printing & receipts › Printed bill › Bill language offers **Mixed (like old app)** / मिला-जुला, English and Hindi. Mixed is the default: an unset language and the old "Same as the app" (`app`, removed from the list) print Mixed; a shop that chose English or Hindi keeps it. On every language the lines before labour read "Amount" / "रकम", so "Total" / "कुल" is only the payable line, and a long item name goes on to a second line instead of being cut. The party word stays "Customer" / "ग्राहक" on purchases and sales (D-009).
- **Consequences** `settings/app.receipt.lang` may be `mixed` (rules allow it; `app` stays allowed for older phones, which print a `mixed` receipt in their app language). A freshly seeded shop with no receipt saved prints Mixed with no data change. Item names on the Hindi half come from the item's `hindiName`, else its English name.
- **Confirmation** `bill-image-share.test.js` (Mixed by default, labels per part, one "कुल:", wrapping, party word), `receipt-content.test.js` (`app` and unset read as Mixed), `bill-share.test.js` ("Amount"), rules test (`mixed` accepted).

### D-065 — Money charts: Profit by month on its own card, Out | In opens on Out, Spending by month by category
- **Status** Accepted · **Date** 2026-12-09 · **Decider** Owner (9 Dec: "default should be profit", then "profit should have a separate chart"; Out first; a spending chart by category approved) · **Related** D-050, [pages/money.md](../pages/money.md), [calculations.md](../calculations.md) (M11, SP-CHART), [design-system.md](../design-system.md) (Charts)
- **Context** Money › Profit had one "By month" card with a Sales & purchases | Profit switch that opened on Sales & purchases, so the profit trend was a tap away; Money in and out by day opened on In; Spending had no trend.
- **Decision** Profit has two cards, **Profit by month** (bars, a loss below ₹0 in red) first and **Sales & purchases by month** under it, each with its own range chips, zoom, tooltip and series chips, and one Build month history prompt under both; no switch. **Money in and out by day** is **Out | In**, opening on Out (the choice is kept for the visit). Spending gets **Spending by month** under By category: stacked bars, the top 5 categories + Other, Labour, Crew pay, and for those who see them Personal and Withdrawals (outlined, outside the total); Open › opens that month on Spending.
- **Consequences** No figure changed and no new read: the spending chart uses the month summaries and month snapshots Money already has (snapshots already keep categories, M8 and M9). Opening Spending now works out the loaded months' summaries that Profit's charts reuse. Profit by month stays bars (a line was considered; not chosen).
- **Confirmation** `money-page.test.js` (the two cards and their order, Out first and kept for the visit, the spending chart adding up to the By category table, its chips, top 5 + Other, Withdrawals apart, without Personal permission), `pages-characterisation.test.js` (pinned pages).

### D-067 — Ask is Gemini only and online only: the app's own cards as tools, figures only as references, Gemini's mic and voice
- **Status** Accepted · **Date** 2026-12-10 · **Decider** Owner ("use gemini only"; "ask will only work online"; on the mic: "i want mic in ask", phone numbers must not go to Google); details by Agent after a design review, the owner may override with a new entry · **Related** D-033 (superseded in part), D-055 (superseded), D-028, #88, #415, #558, [pages/ask.md](../pages/ask.md), [ai.md](../ai.md), [calculations.md](../calculations.md) ASK-1 … ASK-9
- **Context** Ask had two engines: a word parser on the phone (offline, ASK-1 … ASK-8) and, with the owner's per-phone switch, Gemini first with the parser as fallback; D-055 added a phone mic and the phone's own voice. A review found: managers' data reached the model as the owner's; the figure check pooled every number (a note's "Sales 76543" let "Sales are ₹76543" through; "Profit is ₹-25", "मुनाफा २५ प्रतिशत है", "बिक्री एक लाख रुपये है" passed with no figures); a phone typed as a bill number and addresses in notes went out; a reset could not stop a question in flight; limits counted questions, not requests.
- **Decision** (1) **Gemini only, online only.** Every question goes to Gemini; the word parser and every offline answer are removed. Offline the box is disabled with "Ask needs the internet"; other failures say why (limit, per-minute, Google's limit, owner's switch, too slow, not checked) with Try again where it helps. (2) **Nothing lost:** ASK-1 … ASK-8 are typed tools (`todayTotal`, `dueTotals`, `partyDue`, `itemStock`, `itemReport`, `cashGap`) whose typed question the app answers itself and shows as its own card (Change, Excel / CSV, the confirm before older bills, the quick figure), under Gemini's points. (3) **Per person:** one tool registry; the owner every tool; everyone else only the app's own answers their pages show (Today, Dues, Stock; item reports for a manager with Statements, in kg, within History's days back), refused in code. Every role that may open Ask uses it; the per-phone switch is gone (Ask is on; the old switch is forgotten) and the owner's "Allow Ask on all phones" stays. (4) **Figures only as references:** tool results go out with every figure, date, period, bill number and id as a reference; the model writes references, the app renders them; any number of its own drops the sentence. (5) **Privacy:** no notes or remarks out; addresses scrubbed like phones; ids as references. (6) **Mic through Gemini:** the mic records one short clip (Web Audio, 16 kHz mono WAV, in memory; stops after a pause, when nothing is heard, or at 15 s; tap to end, tap while starting or writing to cancel), sends it to Gemini once to be written down in the app's language (Hindi, English or mixed), and drops it; the text is scrubbed of phones, e-mails, UPI ids and addresses at once, before it is shown, asked, kept on the page or read aloud. The sound itself does reach Google, so a number or address said aloud does too: the mic shows "Don't say phone numbers or addresses." The phone's recogniser (Web Speech) is not used. Clear, sign-out, leaving Ask, going offline or the owner's switch cancel the mic, also while the phone is still asking for permission. Voice billing's mic is unchanged. (7) **Speaker:** Gemini's checked spoken summary (same checks; else "The answer is on the screen."), read with Gemini's TTS (`gemini-3.8-flash-lite-tts`); a spoken question's answer is always read aloud; for typed ones Read answers aloud per phone, off at first; Listen replays the first sound. (8) **Limits:** 100 questions and 60 voice calls a day per person on a phone (writing down a spoken question and making a spoken answer each count one, so about 30 fully spoken questions); 15 Gemini requests a minute from a phone for every call together, a 429 waited out once when it fits; one 60 s deadline from submission; a run takes identity and access once and is cancelled by Clear and sign-out.
- **Consequences** Ask needs the internet and Google: no answer offline, at Google's limits or when Google is down; slower (2–4 requests a question, a few seconds; speech one more request); cost within the free tier for now, else about ₹40–85 a day at a few hundred requests (ai.md "Cost"); shop figures and names go to Google (never contact info, addresses or notes in what the app sends), and the spoken summary too; a spoken question's sound goes to Google as said, before the app can scrub it (one more request, a second or two). Console: AI Logic per-user limit 20 a minute (was 5). The Android app gets this with its next APK.
- **Confirmation** `www/js/__tests__/ask-ai.test.js` (registry per person, manager / member payloads, references and the old bypasses, scrubbing, cancellation, out-of-order answers, budget and 429, page states), `ask-voice.test.js` (mic: scrubbed before use, cancel, permission, allowance; speaker), `ask.test.js` (cards and reports through a scripted Gemini), `tests/ci/ask-ai-evals.test.js`, e2e `ask-report.spec.js` (scripted Gemini on the emulator).

### D-068 — Members and managers add their own personal expenses; they see only their own
- **Status** Accepted · **Date** 2026-12-10 · **Decider** Owner (10 Dec: "Members can add personal expenses, as they buy vegetables and so on. We don't want to capture that in business expenses.") · **Related** #98 (personal expenses in their own collection), D-067 (Expenses page switch), [role-permissions.md](../role-permissions.md) "Personal expenses", [calculations.md](../calculations.md) T5, C3
- **Context** Personal expenses could be added only by the owner and by roles the owner gave Personal expenses, which also showed them everyone's entries and notes. Members who took cash for vegetables had to enter it as a business expense or not at all, so the drawer or the profit was wrong.
- **Decision** A new Roles & access switch **Add own personal expenses** (`personalAdd`), on by default for managers and members. Today's Personal exp. card opens a sheet: amount (number keypad), note ("Vegetables"), Cash / Online (Cash first) and the date (inside the role's edit window), then the day's entries: **their own** for a manager or member, everyone's for the owner (and roles with Personal expenses, renamed "See everyone's personal expenses"). They void only their own, never edit; the owner edits, voids or deletes any. Business expenses stay behind the Expenses switch (D-067), now in the rules too (recurring-bill payments excepted).
- **Consequences** Personal expenses count nowhere in business expenses, profit, Money's Spending business total, Insights, the statements' expenses or the accountant CSV's expenses (the CSV lists them as personal); paid in cash they leave the drawer (C3) and Today's total out, from the day total (`personalExpenseDays`) on phones without the rows. One small query when a member opens the sheet. firestore.rules: `personalAddOn()` and read of own rows; room made with the `dp()` / `inC()` helpers.
- **Confirmation** `personal-expenses.test.js` ("D-068": day key, out of memory, drawer −cash part, profit unchanged), rules tests "personal expenses (D-068)" and "expenses (D-068)".

### D-069 — Bill Rate: one arrow (the app's), room for a 4-digit rate with paise
- **Status** Accepted · **Date** 2026-12-10 · **Decider** Owner (10 Dec, Android screenshot: two arrows in Rate, "60(" cut off) · **Related** [design-system.md](../design-system.md) "Number fields"
- **Context** On Android (Chrome and the APK's WebView) the Rate box of Purchase and Retail sale drew the browser's own datalist arrow beside the app's chevron, whatever the CSS hid; and Item took so much of the row that a rate like 1475.50 was cut.
- **Decision** The Rate box has no browser list (`list`): a tap opens the app's own list of the item's set rates (`ui/pick-list.js`, styled as the name suggestions), and typing keeps the number keypad and narrows the list. Item | Rate stays one row; Item is still the wider (flex 1.25 : 1) and Rate is at least 7.5rem, the same on Purchase, Retail sale, Wholesale and when a bill is edited.
- **Consequences** The datalists stay as the lists billing.js fills and voice billing reads. No data or rules change.
- **Confirmation** `billing-entry.test.js` (no `list`, one chevron, the list opens / narrows / fills, Rate's width rules), e2e `voice-billing.spec.js` (Item | Rate on one row at 360px).

### D-070 — Photo of weights: Camera or Gallery, crop before reading, photo closed to a thumbnail
- **Status** Accepted · **Date** 2026-12-09 · **Decider** Owner ("option to take it from the gallery too", "option to crop before processing, so the right area gets focussed", "the photo takes too much space") · **Related** D-015, D-033, #374, [photo-weights.md](../photo-weights.md), [calculations.md](../calculations.md) PW-4
- **Context** The web opened only the camera (the APK asked Take / Choose); the whole photo was read, so a slip received on WhatsApp or a far shot gave the model a lot that was not weights; the photo filled the check sheet and the weights needed scrolling.
- **Decision** Every device asks **Camera | Gallery** (file inputs with and without `capture`; no `@capacitor/camera`, no media permission: the WebView uses the system camera and photo picker). Then a **Crop** step: a box to drag or resize (touch and mouse), Turn 90°, Retake, Use; the box and turn are remembered per phone. Only the cropped part, at most 1600 px, is sent, as a canvas JPEG with no EXIF or location (D-033). In the check sheet the weights come first and the photo is a 56 px thumbnail beside "Photo ›", opening to at most 40% of the screen high.
- **Consequences** Web code only: the current APK gets it with the web update, no new APK. One reading has one photo, so there is no list of photos to lay out.
- **Confirmation** `photo-weights.test.js` (PW-4 maths, Camera / Gallery inputs, only the crop reaches the reader, the photo closed after a result).

### D-071 — The daily data limit is one 🔔 bell alert a day, never a banner on the page
- **Status** Accepted · **Date** 2026-12-10 · **Decider** Owner (10 Dec: "remove this data limit notification from the top"; then "show it only in the Alerts (bell) list, one alert for today") · **Related** #194 (quota guards), [notifications.md](../notifications.md), [read-budget.md](../read-budget.md)
- **Context** When Firestore refused a request because the free daily quota was used up, a yellow strip ("Daily free data limit reached. Saving works; some lists may be out of date.") sat under the app bar on every page, for every role, and pushed the pages down.
- **Decision** No banner, toast or phone notification for it. The detection stays (`isQuotaExhaustedError`, the read meter, background reads stop, telemetry). The phone that meets the limit keeps one alert for today (`aadhat.quotaAlert` in localStorage); the owner's and managers' bell lists it as one row, "Data limit reached today · Saving works; lists may be out of date until 1:30 pm" (Hindi too). One alert a day: its bell key is the local day, so a second limit the same day adds no badge. It clears at the quota reset (midnight Pacific: 13:30 IST in winter, 12:30 in summer) or at midnight, whichever is first. Saving and every other error message are unchanged. No App health line (the bell is enough).
- **Consequences** No reads or writes added (nothing goes to Firestore). Members see nothing. The `.shell-notice` style and `--shell-notice-h` offset are gone.
- **Confirmation** `quota-guards.test.js` (reset time, one alert a day, no banner), `notifications.test.js` (owner/manager row, badge once, no toast, clears).

### D-072 — A bill edit never moves money already received; the party ledger closes on the stored due; extra money is an advance
- **Status** Accepted · **Date** 2026-12-09 · **Decider** Owner (calculation review batch 1, 9 Dec: "fix H1 and H2") · **Related** D-019, D-048, [calculations.md](../calculations.md) BF-SAVE, BF-FILL, BF-ADVANCE, BILL-DUE, BILL-CLEARED, DUE-PAY, ST3, AC3
- **Context** The calculation review (Q:\aadhat\calc-review, H1, H2, M14, M15) found that editing a bill settled cash / online on the new total: a ₹1,000 cash bill edited to ₹1,200 saved ₹1,200 cash, and cutting a bill could leave cash below payments recorded later. Cleared bills stayed cleared with a new due, and a purchase edit kept the old labour. The party ledger worked out each bill as total − paid instead of reading the stored due, so it disagreed with Dues on old-app bills, counted old `amount`-only payments twice, and showed a customer in credit as "₹X to receive", also on the customer's PDF. Money received beyond a bill had nowhere to go.
- **Decision** An edit keeps cash and online as entered; only a paise remainder is settled. The payment block shows the gap as on a new bill (₹X left / extra, Rest → Due, BF-IGNORE). Cash or online below what was received (paid) later on the bill is blocked with one line. "Cleared" follows the new due: a bill that owes again is open again. A purchase edit's labour follows the heavy bags once they change, unless it was typed by hand. The party ledger and the year-end dues close each bill on its stored due, with a "Difference at the bill" row for what old figures leave unexplained. A closing below 0 reads "Advance ₹X". The ledger opened from Dues › Retail or › Wholesale reads only those bills. An old payment saved as `amount` counts on the leg that holds it. Money received (paid) beyond a bill total is kept, through Rest → Due, as the party's advance: a stored due below 0. BILL-DUE still reads it as 0, so Dues and Worth totals do not net advances yet.
- **Consequences** firestore.rules allow `payment.due` below 0 on a bill, and allow dropping `cleared` only when an edit leaves a due (docs/security.md). Old-app bills show "Difference at the bill" rows on their ledger instead of a balance Dues never showed.
- **Confirmation** `billing-calc.test.js` and `restore-saved-bill.test.js` (D-072), `bill-checks.test.js` (AC3), `statements.test.js` (D-072: one ledger rule), rules tests (D-072).

### D-073 — Withdrawals are online in the CA's file; stock added without a cost takes the average; one bank book takes online money
- **Status** Accepted · **Date** 2026-12-09 · **Decider** Owner (calculation review batch 1, 9 Dec: "fix H3, H4, H5 and M10") · **Related** D-042, [calculations.md](../calculations.md) ST1, ST6, AVG-COST, S5, BANK-4 (BANK-UPI)
- **Context** The calculation review (Q:\aadhat\calc-review) found that the Accountant CSV and the day book put withdrawals in the cash column, although D-042 says they come from the bank (H3). A stock "Add" with the cost box empty added the kg at ₹0, so stock value was too low and profit too high (H4). A "Set" card showed the whole stock's value, and "Set to" with a rate revalued all the stock (M10). Two "Bank, with UPI" accounts each counted every online movement, so net worth counted it twice (H5).
- **Decision** Withdrawals are online in the day book and the Accountant CSV, as in the bank book and Money. An Add with no cost per kg is saved at the average cost now (else the last purchase rate, else the catalogue rate), as Reverse and Stock count already do. A "Set to" with a rate values only the kg added at that rate; only Opening stock (or a set up from nothing) values all of it. A Set card shows the value of the change. Online money goes to one bank book only: the one marked for UPI / online, else the first one opened. With more than one book, Worth shows one line to choose it.
- **Consequences** The stock replay format goes to 7, so the stock checkpoint is rebuilt once. Worth accounts may carry `upi: true`, and firestore.rules allow it. Adds saved earlier with ₹0 keep their ₹0.
- **Confirmation** `statements.test.js` (H3), `stock-adjust.test.js` and `calc-stock.test.js` (H4, M10), `business-metrics-units.test.js` (BANK-UPI), rules tests (BANK-UPI).

### D-074 — Crew, recurring bills and rentals: same-month join and leave, Start again, a removed unit's dues
- **Status** Accepted · **Date** 2026-12-09 · **Decider** Owner (calculation review of 9 Dec, findings M7, M8, M9: "pays pro-rata for the days actually worked", "only months from the restart onward are due", "keeps the former tenant's dues in Outstanding") · **Related** WP-13, RB-1, RENT-9, RENT-10 in [calculations.md](../calculations.md); Q:\aadhat\calc-review\crew-A.md CA-1, CA-3, CA-4 and crew-B.md CB-1, CB-3
- **Context** A member who joined on the 16th and left on the 20th was paid days 1 … 20 of the already part start month (₹10,000 of ₹30,000 instead of ₹5,000). Start again on a stopped recurring bill brought back every stopped month at the usual amount, at once overdue with a phone alert. Removing a vacant rental unit dropped its former tenant's unpaid rent from the Rent page totals while the list still showed it.
- **Decision** A member who joins on day D and leaves on day L of the same month is paid the full monthly pay × (L − D + 1) ÷ the days in that month (₹30,000, 16–20 Sep → ₹5,000). D is read back from the start month's part pay and shown as **Started on** in Mark as left to check (no new stored field). **Start again** writes a bill of ₹0 for each period while it was stopped that has none, before it clears the stop: bills are due again from the period holding the current month. A removed unit stays in the Rent totals while any of its charges still owes, without counting as a unit and without a row of its own.
- **Consequences** No rules change. A raise set from a member's second month reads as a start day in their first month; Mark as left shows it, and the owner sets the 1st.
- **Confirmation** `tests/oracle/worker-pay.test.js` ("M7 / D-074"), `tests/oracle/recurring-bills.test.js` ("M8 / D-074"), `www/js/__tests__/rent-views.test.js` ("M9 / D-074").

### D-075 — Statements and Insights: one stock basis, business-only day-book expenses, written-off rows, season months with no sale, the leak over the loaded bills
- **Status** Accepted · **Date** 2026-12-09 · **Decider** Owner (calculation review of 9 Dec, findings M4, M6, M11, M12, M13) · **Related** I5, I9, RT-INS, ST1, ST2, ST6, ST7 in [calculations.md](../calculations.md); Q:\aadhat\calc-review\statements-A.md SA-2…SA-4, statements-B.md SB-3, insights-A.md IA-1, IA-4, IA-6, insights-B.md B-1, B-4, B-5
- **Context** The year and month statements showed purchases after the labour cut next to stock and cost of goods at line value, so the stock section was off by the labour cut. The day book's "Expenses" added personal expenses (unlike Money) and so changed with the user's role. Written-off dues had no row in the day book or the Accountant CSV. The season index left out months with no sale, so a seasonal item got no busy month. The discount leak on the 3M–All chips counted only the bills on the phone without saying so.
- **Decision** Statements show purchases at line value in the stock section, with the purchase bills (after the labour cut) and the labour cut under them, and stock corrections and the stock-check gap as their own lines, so start + purchases ± corrections − end = cost of what was sold. The day book's Expenses is business expenses (M4); personal expenses and dues written off are separate totals. A due written off is a row (`write_off` / `write_off_payable`) in the day book and the Accountant CSV. The season index counts every month since the item's first line, 0 when nothing sold. The discount leak covers the loaded bills and says "Since 1 Nov:" when the range reaches before them (the leak needs each sale line; no extra reads).
- **Consequences** The CA's trading account adds up; the day book matches Money for every role. A stock-up card waits until the busy month is within 8 weeks. Leak amounts compare in paise.
- **Confirmation** `statements.test.js` ("M11", "M12, M13"), `business-metrics-units.test.js` ("M4"), `rate-chart.test.js` ("M6").

### D-076 — Cash drawer and history: a session past midnight, closing re-reads, rebuild outdated months, net worth "since", back-dated bank rows, older bills in rate trends
- **Status** Accepted · **Date** 2026-12-09 · **Decider** Owner (calculation review of 9 Dec, findings M1, M2, M3, M5: "bills and No bill entries belong to the session they were recorded in", "closing re-reads the latest session state", "offer a one-line Rebuild history › in Money, owner only", "carry the last known count or exclude it consistently", "define the rule clearly", "updates the rate stats aggregates incrementally") · **Related** SESSION-WINDOW, C1–C8, M11, M15-SINCE, BANK-2, RT1 in [calculations.md](../calculations.md); Q:\aadhat\calc-review\today-A.md TA-2, TA-3, today-B.md TB-1, TB-2, money-A.md MA-2, MA-3, money-B.md MB-2, MB-3, insights-B.md B-2, B-3, B-7
- **Context** A cash session left open past midnight counted a bill saved at 00:15 on the next day's drawer and a "No bill" entry on neither, so its close showed a false shortage. Closing used the phone's copy of the session, missing cash added on other phones. Month snapshots built before D-038 / D-049 fed the profit bars and "vs last year" with no prompt; a net worth saved without the drawer made "since last month" jump. A back-dated online expense took its saving clock time and landed after an opening saved that day. Rate trends never saw an edit or void of a bill older than last month, nor this app's bills in the month the old app's history was carried over in.
- **Decision** A session's drawer figures cover its time: from its day's midnight (or the previous session's later close) to the next midnight, its close if later, or now while it is still open past midnight on this phone. Closing re-reads the session from the server for the count and again inside the write. Snapshots of an older calculation version show no figures; the owner gets one "Rebuild history ›" line that builds them and the carried-over rate month. W is kept only with the drawer known (with `Wd`), and "since" leaves the drawer out on both sides when it isn't known now. A back-dated expense or withdrawal counts at the start of its day. An older bill's edit or void changes its rate-trends buckets directly (min / max only widen) and the item order.
- **Consequences** Today stays on the calendar day; a session's drawer can differ from Today's figures around midnight. Comparisons with months not yet rebuilt show "—" until the owner taps Rebuild history. No rules change.
- **Confirmation** `cash-session-window.test.js`, `cash-outstanding.test.js` ("M1"), `money-page.test.js` ("M2"), `business-metrics-units.test.js` ("M3"), `rate-stats-delta.test.js` ("M5").

### D-077 — One muted colour per bill kind everywhere: Purchase blue, Retail green, Wholesale amber
- **Status** Accepted · **Date** 2026-12-09 · **Decider** Owner (9 Dec: every page the look of Insights and Items & rates; "the app has not used vibrant colours") · **Related** D-059, [design-system.md](../design-system.md) §3 Kind colours
- **Context** Wholesale was amber in the charts and on the item page, but violet in Billing, History, Today and Dues (the mode dot); Purchase was the theme's indigo in one place and a bright blue in the charts. Each theme also picked its own sale and wholesale colours.
- **Decision** One token per kind, `--kind-purchase` (blue), `--kind-retail` (green), `--kind-wholesale` (amber), muted, light and dark, the same in every theme. Every kind accent reads it: the mode dot (Billing's Purchase | Retail sale switch, History's bills and tabs, Today, Dues), the item page's and item sheet's kind dot, Billing's weights dot, Wholesale's action-bar dot, History › Sale's Retail / Wholesale tag (now a plain tag with the kind's dot; it was a green / blue badge), and the chart series (`--chart-*` are these tokens). Accents only: a dot or a line, never a fill.
- **Consequences** No figure, data or rule changes. Buttons keep their colours (the Retail sale screen's buttons stay the theme's sale green); `--mode-wholesale` is kept for the contrast tests but no longer drawn.
- **Confirmation** `billing-entry.test.js` (mode, kind and chart dots read `--kind-*`; no theme sets them; the wholesale colour is only a dot), `history-page.test.js` (the Retail / Wholesale tag).

### D-063 — The More pages look like Insights and Items & rates: one control row, one-line rows, forms in sheets, help behind ⓘ
- **Status** Accepted · **Date** 2026-12-09 · **Decider** Owner (9 Dec: every page the look and feel of the new Insights and Items & rates) · **Related** D-059, D-062, [design-system.md](../design-system.md) §3 Page control row, One-line row, Form sheet
- **Context** Crew, Recurring bills, Rentals, Settings, Stock, Expenses and Dues still had rows of big buttons (Add member, Count stock, Save / Print above the list, Change password · Switch user · Log out, Record payment · WhatsApp · Receipts · Deposit), two-line list rows, inline forms that pushed the list down, sentences under titles and a lone ⓘ on its own row.
- **Decision** One shared control row (`.page-tools`): search or the page's own control, then ⓘ, ⋯ and a compact `+`. Lists are one-line rows (`.row-1`). Forms open in a bottom sheet (`ui/form-sheet.js` or a static `.form-sheet`): Crew (add, pay, edit, left), Recurring bills (add, bill, pay, edit, stop), Expenses (the entry form behind `+`; Edit opens it filled), Stock › Adjust (`+`; Count stock in ⋯). Settings cards keep their hints behind ⓘ; Account's actions are in ⋯. Dues' party order is a compact select in the search row. A tenant's screen has one bar (WhatsApp, `+` Record payment, ⋯ with Receipts and Deposit); the tenancy's actions are in its own ⋯.
- **Consequences** No figure, calculation, rule or read changes; every action is where it was or one tap away behind ⋯. On a desktop the Expenses and Stock forms open as a dialog instead of sitting beside the list.
- **Confirmation** `workers-page.test.js`, `recurring-bills-page.test.js` (control row, one-line rows, forms in the sheet), `stock-adjust.test.js` (Adjust's row and sheet), `rent-views-page.test.js` and the rent characterisation snapshot (tenant bar and menus), `bottom-nav.test.js` (the pages' ⓘ); e2e `recurring-bills.spec.js`, `rentals-*.spec.js`.
