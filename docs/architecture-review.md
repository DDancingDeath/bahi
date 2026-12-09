# Architecture Review Board report: happa (DDancingDeath/bahi)

| | |
|---|---|
| **System** | happa / "Bahi": shop billing, stock, cash drawer and udhaar (credit) app, plus a Rentals section |
| **Commit reviewed** | `ce2207f` (`origin/main`, "Merge pull request #570 … release/rc23-notes") |
| **Review type** | Independent, code-only, read-only. No Firebase console, production data, GCP IAM or Apps Script console access |
| **Inputs** | Six specialist lane reviews: architecture (ARCH-n), data (DATA-n), security (SEC-n), reliability (REL-n), DevOps (OPS-n), performance (PERF-n), consolidated and deduplicated here |
| **Date** | 26 Nov 2026 |
| **Revalidation** | Revalidated against main 84d60b1 on 2026-12-09; see §20. |
| **Finding IDs** | `F-01` … `F-57`. Each one lists its source lane IDs under **Sources** |
| **Severity scale** | P0 = stop the line (confirmed catastrophic loss or exposure) · P1 = high, fix in weeks · P2 = significant, fix this quarter · P3 = moderate, plan it · P4 = low, preference or future |
| **Finding types** | **Defect** (wrong today), **Architectural risk** (a design that makes failures likely), **Scale limit** (fine now, breaks with growth), **Future consideration**, **Preference** |

---

## 1. Executive Summary

### Verdict

happa is a **well-engineered, client-only, offline-first monolith** that fits a single shop with a handful of devices. The money paths are unusually rigorous for this size of app:

- Bills are self-contained ledger documents, and every balance (stock, party dues, expected cash) is *derived*, never stored, so nothing can drift.
- Payment, edit and void are atomic transactions, and the 2.4k-line security rules also validate them.
- Bill and payment writes are idempotent.
- About 250 unit-test files, oracle tests, rules tests, E2E, mutation tests and an architecture ratchet back all of this.

The main weaknesses are not in the code structure. They come from **the operating envelope the project has chosen**:

- the Firebase **Spark (free) plan**, whose 50k reads/day cap is shared by every device, job and tool;
- **unguarded production governance**: an unprotected `main` that deploys about 7–10 times a day, about half during assumed shop hours (U33);
- a few **silent-failure paths** where data or signals vanish without anyone being told.

**Totals: P0 0 · P1 2 · P2 15 · P3 30 · P4 10 (57 findings).** **No P0 finding.** No lane found confirmed catastrophic data loss or exposure. **Two P1 findings** (F-01 quota failure domain, F-03 silent loss of refused offline bills) need action within weeks. Several P2 and P3 items are also in the "Now" roadmap because their fixes are small: F-02 push-sender caps, F-04 branch protection, F-05 SW install, the rules fixes F-09/F-11, and the P3 items F-21 (client edit-conflict fix) and F-17 (document the release rollback lever).

**Overall maturity: 3 / 5 ("defined, partly managed").** The engineering practice is ahead of the operational envelope (§17).

### The most important risks

| # | Risk | Finding | Type |
|---|---|---|---|
| 1 | The Spark read quota is **one shared failure domain** for all phones, the backup, TIP and the push sender. Reads per cold app open grow with every unpaid bill ever made, at about 1,600 reads per open at 3 years of data. The old app's project already ran out of reads once (21 Oct 2026). With plausible usage one shop reaches the cap in about year 3, and 10× is impossible on Spark. | F-01 (P1) | Architectural risk / scale limit |
| 2 | **Offline writes that the rules refuse at replay disappear silently.** Example: a non-owner's cash bill synced more than 72 h late. The receipt is already printed, but the bill never exists on the server. | F-03 (P1) | Defect (data loss path) |
| 3 | An **anonymous Apps Script endpoint**, running as the owner, can be called 60 times/min. Each call costs at least one Firestore read and one UrlFetch. The sender account is documented as consumer Gmail (`docs/notifications.md:131-132`), whose ~20k/day UrlFetch limit caps the flood at ~20k extra reads/day, enough to kill push for the day and add quota pressure. | F-02 (P2) | Architectural risk (abuse) |
| 4 | **`main` is unprotected.** Hosting deploys on any push, gated only by Jest; lint, typecheck, E2E and a staging promotion are not required. E2E has failed on `main` while production deploys of the same period succeeded. | F-04 (P2) | Architectural risk (governance) |
| 5 | **Service-worker updates are not atomic and force a reload.** A failed precache still activates, the page can run a mixed-version module graph, and an unconditional reload can interrupt a bill mid-entry. This applies to most of the ~7–10 deploys a day; ~51 of 96 prod deploy runs (14–24 Nov) started 09:00–21:59 IST (assumed shop hours, U33). A `beforeunload` guard prompts when a bill has lines: confirming can lose a bill that isn't auto-saved (wholesale has none; purchase and retail auto-save and restore), and cancelling leaves the page on old code under the new SW. | F-05 | Defect risk |
| 6 | **Background jobs read the entire history**: the weekly forced stock rebuild, any old stock edit, the nightly backup and fallbacks. Past a workload-dependent size (estimated around 4× the 3-year bench data), the rebuild can repeatedly fail to complete within its 24 h resume window. If it fails, owner and manager devices fall back to a full-history read each session (members use a stale checkpoint where one covers their window). | F-06, F-07 | Scale limit |
| 7 | **Authorization and concurrency gaps.** Any member can write off any customer's due, and the attribution inside the payment entry comes from the client. Members can read the whole ledger, so most role switches are UI-only. Concurrent same-total edits of a bill (party name, date) are lost silently. | F-09, F-10, F-21 | Architectural risk / defect |
| 8 | **Recovery and detection weaken as the data grows.** Backup RPO degrades from 1 day to 7 days to none. The only copy sits in a public repo's artifacts. A real restore has never been timed. No out-of-band alerting or heartbeats exist. CI holds a long-lived Admin SDK key. | F-12, F-13, F-14 | Architectural risk |

### Top recommendation

**Make the plan decision with data, then remove the free-tier failure mode.**

1. Within 2 weeks, measure real reads per day on `bahi-happa`.
2. Start the durable bill journal (F-03), cap the anonymous push endpoint (F-02) and protect `main` (F-04).
3. Make the Spark-vs-Blaze decision in writing, with the measured numbers.
4. Then **move production to Blaze with budget alerts**. The estimated read cost is about US$0–0.3/month at 3-year-bench scale (today's real usage is unmeasured). At 10×, it is about US$1.6–7/month for 10× devices *or* 10× data alone, and about US$20–67/month for both together if open dues are not reduced first (§5.2, §12.1). These figures assume asia-south1 (Mumbai) pricing, reads ≈US$0.035 per 100k; the region is that of the predecessor project and is unverified for `bahi-happa` (U9). This removes the hard outage mode, enables Cloud Functions, managed backups and PITR, and opens a path to retire part of the ~2.2k client lines (~2.8k with the ~575-line Apps Script sender) that exist mainly to stay under the quota over time (F-01, §12). Blaze has **no guaranteed spending cap**: alerts and any automated shutdown are delayed, best-effort mitigations, and the owner must accept the residual cost exposure.

If the owner rules Blaze out, the fallback is an open-dues digest (maintained by an online protocol, with offline bills reconciled after sync) plus monthly stock checkpoints (F-01, F-06). That costs more engineering and still leaves the cap in place.

Everything else in this report is incremental. **No redesign of the architecture style is warranted.** No microservices, Kubernetes, sharding, Kafka or multi-region (§15F).

---

## 2. Application Understanding and Assumptions

### 2.1 What the system is

- **Product.** A shop ledger for a small wholesale and retail business (a "mandi" style produce shop) in India. It covers purchases, retail sales, wholesale sales, expenses, stock by weight, the daily cash drawer, customer and supplier dues (udhaar) with payments and write-offs, rate history, reports (Money, Insights, Statements), Bluetooth receipt printing, voice and photo entry, and a separate **Rentals** section (properties, units, tenants, leases, charges, receipts).
- **Users.** The owner (or several), managers and members ("staff"). Workers use username-and-PIN logins, which are email/password accounts on `*.bahi.invalid`. There are a few devices per shop: Android phones running the APK, plus browsers running the PWA.
- **Runtime.**
  - A vanilla-JS ES-module single-page app in `www/`, with no framework and no bundler (D-001).
  - It talks directly to Firestore and Firebase Auth through the vendored **compat SDK 10.7.1**, with offline persistence in IndexedDB.
  - Firebase Hosting serves the PWA. **Capacitor 7** wraps the same `www/` into an Android APK, distributed through GitHub Releases.
  - A **Google Apps Script** web app (`push-sender/`) sends FCM pushes, because Cloud Functions need the Blaze plan.
  - **GitHub Actions** (16 workflows) handles CI, deploys, the nightly encrypted backup, the monthly restore drill, the daily TIP health-issue job, the nightly bench and weekly mutation testing.
- **Tenancy.** One Firebase project per shop (`bahi-happa` is prod, `bahi-happa-dev` is test). No tenant key exists in the data. A legacy `dev_` collection prefix still exists inside the prod project.

### 2.2 Scale assumptions (for this report)

| Quantity | 1× (assumed today) | 10× | Basis |
|---|---|---|---|
| Bills/day | ≈8 (bench) to 60 (DevOps assumption) | 80–600 | `tests/bench/global-setup.js:4`; `docs/parties-design.md:313` |
| Devices | 3–5 | 10× devices in one shop, or 10 shops | lane assumptions |
| Cold app opens/day | 12–40 | 120–400 | **Unmeasured.** `docs/read-budget.md` says "still to measure" |
| History docs after 3 years | ≈8.3k | ≈83k | bench dataset (`docs/read-budget.md`) |
| Open (unpaid) old bills after 3 years | ≈1,350 | ≈13.5k | bench; no write-off policy assumed |
| Parties | ≈300 | ≈3,000 | parties design |

All capacity numbers in this report are **estimates** built on these assumptions, unless they are marked as measured by the project's own bench or docs.

### 2.3 Evidence base and limits

**Review method and verification.**
- Six specialist lanes (architecture, data, security, reliability, DevOps, performance) were synthesized here.
- An independent critic reviewed the synthesis.
- Three rounds of false-positive verification (11 verifier passes) re-checked it against the code at `ce2207f`.
- Notable corrections:
  - F-57 and F-21 were overstated and were downgraded.
  - F-17, F-19 and F-23 were downgraded.
  - Six recommendations already existed or would have been harmful, and were rewritten (F-07, F-14 `init()`, F-41 screenshots, F-35, F-37, F-48). Details are in §14.6.
- Revalidated against main 84d60b1 on 2026-12-09; see §20.

- **Code at `ce2207f`**, read in a local checkout. `file:line` references point at that commit.
- **Read-only GitHub API** (DevOps lane): Actions run history for 14–26 Nov 2026 (~2,000 runs), branch protection (`main` → `protected: false`, rulesets `[]`, re-verified for this report), and secret *names*.
- **The project's own measurements**: `docs/read-budget.md`, `docs/startup-cached-first.md`, `docs/performance-budget.md`, and the bench trend branch (`appShownMs`, `startupReads`, `historyReads`).
- **Not available**: the Firebase or GCP console (billing plan, App Check enforcement, IAM roles, Firestore region, real usage), the Apps Script console (deployed version, trigger state), and production data. §19 lists these unknowns.
- **Spot-check.** At least 20 of the highest-severity evidence references were re-opened at `ce2207f` for this report (§14.6).

---

## 3. Current Architecture Assessment

### 3.1 Reconstructed architecture

**Style.** A **layered monolith that runs entirely in the client**, with no backend of its own. The Firestore client SDK's offline cache *is* the offline store and the write queue. The security rules *are* the server-side authorization and validation layer. The only server code is the Apps Script push sender.

| Layer | What is really there | Evidence |
|---|---|---|
| Shell and boot | `index.html` loads the compat Firebase scripts (deferred), `firebaseConfig.js` (environment detection, `dev_` prefix, persistence), `boot/sw-register.js`, then `main.js` as a module. There are 25–29 HTML templates, loaded lazily per page | `www/index.html:36-38,82-88`; `www/firebaseConfig.js:20-61,214` |
| Composition root | `main.js` (1,777 lines) imports 65 modules and publishes a ~690-line `window.app` object. Templates bind events through 384 `data-on*` attributes interpreted by `ui/actions.js`, which keeps it CSP-safe | `main.js:1088-1775` |
| Pages | `modules/*.js` (31 files, 27.3k lines) and `rentals/*.js`. Pages read the DOM, validate, **build the Firestore document**, pick the save protocol and call `FirebaseService` | `modules/purchase.js:666-772` |
| Calculation | `utils/` (117 files), including the pure `utils/calc/*`, rent maths, money and dates. These are tested against an oracle, but about 32 utils files touch the DOM, storage or state | ARCH §0 metrics |
| Data layer | `firebase/firestore-service.js` is a facade that spreads 23 method objects (~198 methods) from `firebase/core/*` (listeners, history window, stock checkpoint with a lease, rebuild, legacy scan, target-heal, write-settle) and `firebase/repos/*`. A ratchet enforces **zero Firestore calls outside the repositories** | `firestore-service.js:51-127` (spreads at :70-126) |
| Cross-cutting | A global mutable `AppState` (~1,000 references in ~87 non-test files, 71 baselined writes), an event bus (`refresh:<view>`), i18n, TIP telemetry, a read meter that patches SDK prototypes | `utils/state.js:27-80`; `firestore-meter.js:224-240` |
| Outside the browser | Apps Script push sender (owner OAuth, a sweep every 5 min, `PROJECTS` hard-coded); GitHub Actions | `push-sender/Core.js:9`; `.github/workflows/*` |

### 3.2 Current architecture diagram

```mermaid
flowchart TB
  subgraph Client["Phone / PC: browser PWA or Capacitor APK (same www/)"]
    SW["service-worker.js<br/>precache 353 files, skipWaiting, forced reload"]
    SHELL["index.html + templates<br/>data-on* to window.app"]
    MAIN["main.js composition root<br/>window.app ~690 lines"]
    PAGES["Page managers modules/*, rentals/*<br/>DOM + validation + doc building + save protocol"]
    CALC["utils/calc, money, dates<br/>pure, oracle-tested"]
    STATE[("AppState global")]
    DL["FirebaseService facade<br/>core/* listeners, history window,<br/>stock checkpoint + lease, rebuild, target-heal<br/>repos/* per collection"]
    SDK[("Firestore compat SDK 10.7.1<br/>IndexedDB cache + mutation queue")]
    LS[("localStorage<br/>payment intents, offline bill seq, TIP buffers")]
    PRN["Bluetooth ESC/POS printer"]
  end
  subgraph Google["Google Cloud: Firebase project per shop (Spark plan)"]
    FS[("Cloud Firestore<br/>50k reads / 20k writes per day per project")]
    RULES{{"firestore.rules 2,449 lines<br/>only server-side authz + validation"}}
    AUTH["Firebase Auth"]
    HOST["Firebase Hosting + CSP headers"]
    AI["Firebase AI Logic (photo weights)"]
  end
  subgraph Owner["Owner Google account"]
    GAS["Apps Script push sender<br/>ANYONE_ANONYMOUS, executeAs owner<br/>5-min sweep"]
  end
  FCM["FCM v1 / Web Push"]
  subgraph GH["GitHub (public repo)"]
    CI["Actions: CI, E2E, deploy, backup, drill, TIP, bench"]
    REL["Releases: APK, 'latest'"]
    ART[("Encrypted backup artifacts, 60 days")]
  end
  HOST --> SW --> SHELL --> MAIN --> PAGES
  PAGES --> CALC
  PAGES <--> STATE
  PAGES --> DL --> SDK
  DL --> STATE
  PAGES --> LS
  PAGES --> PRN
  SDK <--> RULES --> FS
  SDK <--> AUTH
  PAGES -- "POST eventId (anonymous)" --> GAS
  GAS -- "REST with owner OAuth, bypasses rules" --> FS
  GAS --> FCM --> SW
  PAGES --> AI
  CI -- "rules + hosting deploy, Admin SDK key" --> FS
  CI --> HOST
  CI -- "nightly full export" --> ART
  CI --> REL -- "sideload + update banner" --> Client
```

### 3.3 What is sound (keep)

- **The data-layer boundary is real and enforced.** The ratchet allows zero Firestore calls outside the repositories.
- **Ledger design: derived balances, append-only payment logs, void instead of delete, edit records.** Money invariants are atomic and checked twice (client transaction plus rules). DATA §2 covers I1–I6 and I10–I15.
- **Write idempotency.** Bill ids are created on the client, the first online save of purchase and retail bills is a create-only transaction (wholesale uses a plain `set()`, F-19), and payment intent ids are persisted (`repos/bill-save.js:180-336`, `payment-intents.js`).
- **Rules deploy before Hosting**, the live ruleset and `BUILD_ID` are verified after deploy, and a stale-run guard prevents redeploying old commits (`firebase-hosting-merge.yml:11-25`, `tools/ci/current-head.sh`).
- **Web hardening.** Enforced CSP without `unsafe-inline`; the only inline script is the hash-pinned theme boot (`index.html:65`; `firebase.json:54`). SRI on vendored SDKs, HSTS, an innerHTML audit in CI (`firebase.json:24-54`). On the APK: `allowBackup=false` and WebView debugging off.
- **Test depth.** 251 Jest test files in `www/js/__tests__` (~313 across all Jest roots), 2,028 rules assertions, 35 E2E specs, a read-budget bench, mutation testing, and monthly restore drills.

### 3.4 Docs vs implementation discrepancies

| # | Doc claim | Reality at `ce2207f` | Impact |
|---|---|---|---|
| D1 | docs/project/ARCHITECTURE.md: "297 inline `onclick="window.app.*"` handlers" (`docs/project/ARCHITECTURE.md:16,264`) | 0 inline handlers; 384 `data-on*` bindings | Describes a state that no longer exists |
| D2 | docs/project/ARCHITECTURE.md header "Status: Phase 0 … 31 Oct 2026" (`:3`) | Phases 2a–2i, 4 and 5 are reported done further down | Current state can't be told apart from history |
| D3/D4 | Module and AppState metrics ("24 modules, ~19k lines"; "83 writes"; moneyMath "45") | 31 modules / 27.3k lines; `appStateWrite` 71; moneyMath 11 (`tests/architecture-baseline.json`) | Stale. The doc understates progress |
| D5 | "Dependencies point down only; calc imports nothing but calc" | Several upward edges and 3 import cycles (ARCH lane scan); several impure `utils/` files (F-37) | The rule is stated but never checked |
| D6 | Target `services/bills.js`, `payments.js` … (use cases) | None exist. `services/` holds adapters (printer, telemetry) (F-19) | Phase 3 has not started; the folder name collides with the target concept |
| D7/D8 | AGENTS.md: "inline `<script>` + `window.app` globals are deliberate"; "inline onclick … by exact string" (`AGENTS.md:88-91`) | The CSP forbids inline script; no inline handlers remain | Stale rules for the AI agents that do most of the work |
| D9 | AGENTS.md: "API keys belong in Firebase Functions config" (`:113-114`) | No Functions on Spark (D-016) | Points to a mechanism the project can't use |
| D10 | README/AGENTS: "localhost uses `dev_`"; D-004: "testing on `bahi-happa-dev`" | Both are live. `dev_` collections exist **inside prod** (`firebaseConfig.js:20-21`); `ENVIRONMENT_SETUP.md:5-7` documents the old scheme | Two environment mechanisms (F-18) |
| D11 | README: `HISTORY_COLLECTIONS` in `firestore-service.js`; `clientVersion: 3`; "staff" role (`README.md:101-106`) | `core/records.js:14`; `CLIENT_VERSION = 5` (`db.js:38`); the role is now "member" | Stale pointers |
| D13 | DECISIONS index lists D-001…D-023 | D-024 (Apps Script push sender) exists in the body only | Hard to find |
| D14 | PRD §6: "No … server code (Cloud Functions)" | `push-sender/` is server code running as the owner | A non-goal is partly broken, and the PRD doesn't mention the push sender |
| D15 | RULES.md layer order "calc → services → repositories → UI" | AGENTS/ARCHITECTURE describe UI → services → calc/repos | Inconsistent |
| D17 | D-001: "files under `www/` are served as written" | True, and that includes `www/js/__tests__` (258 files, 3.5 MB) and `www/spike/` on public Hosting and in the APK (F-41) | Bloat; public test fixtures |
| D18 | `docs/startup-cached-first.md`: "design only, nothing built yet" | Option A is built (`listeners.js:256-262`) | Stale |
| D19 | `e2e.yml:4-8`: "required check" | No required checks; `main` is unprotected (F-04) | False assurance |
| D20 | `docs/release-checklist.md`: "merge after shop hours" | Every merge deploys; ~51 of 96 prod deploy runs (14–24 Nov) started 09:00–21:59 IST, assumed shop hours (U33) (F-05) | The process doesn't match the pipeline |

---

## 4. Architecture and Technology Choices

### 4.1 Technology assessment

| Technology | Role | Fit | Main risks / costs | Alternative (trade-off) | Verdict |
|---|---|---|---|---|---|
| Vanilla ES modules, no framework or bundler (D-001) | All UI and logic | Acceptable for one shop and a solo/AI-agent workflow: no toolchain churn, debuggable on the phone | A manual three-place cache bump on every release, which conflicts across parallel PRs. A hand-kept 353-entry precache list. 2.4 MB of unminified eager JS. Tests ship | Add a **stamp-only** build step (hash, generate precache, copy `www/` minus tests), with optional per-file minification. Not a framework rewrite | **Keep**; automate stamping (F-41, F-42) |
| Cloud Firestore + client offline persistence | System of record, offline queue, realtime sync | **Good** for offline-first, multi-device entry on patchy networks | All aggregation runs client-side over raw history, so reads grow with years × devices. No relational constraints. `enablePersistence` is the legacy API | Postgres/Supabase would need a custom offline-sync layer: 2–4 months and high regression risk (§6.4) | **Keep** |
| Spark (free) plan (D-016) | Billing envelope | Fine at 1× while usage is low | A project-wide hard cap shared by all devices and jobs. Genuinely Blaze-gated: Cloud Functions, PITR, managed backups/exports, budgets and programmatic Cloud Monitoring alerting. (Console usage dashboards exist on Spark; custom claims only need a trusted Admin SDK environment.) About 2.2k client lines (~2.8k with the ~575-line Apps Script sender) exist mainly to stay under it | Blaze plus a budget alert (~US$0–1/month at 1×) | **Revisit now** (F-01, §12) |
| Firebase Auth (email/password; PIN workers on `*.bahi.invalid`) | Identity | Fits | Public sign-up must stay open because the client creates worker accounts; email verification is never checked (F-27). Roles come from `get()` lookups, not claims | Custom claims set from a trusted Admin SDK environment. One already exists outside the client (the CI backup job), so Blaze is not required; a Function is just a convenient host | **Keep** |
| Firestore security rules | AuthZ and validation (the only server check) | Strong: field-level money validation, edit records | 2,449 lines; 124,328 B = 98.7% of the repo's own conservative source-size budget (compiled headroom unknown); a REST fallback exists because Rules API compiles timed out at ~159 KB (F-18) | Move complex validation to Functions (Blaze) | **Keep, stop growing**; split off `dev_` |
| Firebase Hosting | PWA hosting, CSP headers, preview channels | Good, free | `public: www` ships tests and spikes | — | **Keep**; fix the ignore list |
| Capacitor 7 (Android) | APK wrapper: native auth, FCM, Bluetooth printer, contacts, speech | Good: reuses `www/`, provides Bluetooth and native push | Bundled `www/` means fixes reach APKs only through a new APK, and web and APK trains drift. No staged rollout (F-17). Wildcard `allowNavigation` (F-29) | TWA (loses Bluetooth serial); `server.url` (loses offline boot) | **Keep** |
| Google Apps Script push sender (D-024) | FCM for closed apps without Blaze | A clever free-plan workaround | Anonymous endpoint, owner's personal OAuth, hard-coded projects, manual deploy (CI deploy is a no-op), no heartbeat (F-02, F-14, F-45) | A Firestore-trigger Cloud Function (Blaze, cents per month) | **Harden now; replace on Blaze** |
| Hand-written service worker | Offline shell, precache, push display | Needed | Non-atomic install, forced reload, full re-download per deploy (F-05) | Workbox-style generated manifest through the stamp step | **Keep; harden** |
| Vendored Firebase compat 10.7.1 + modular 13.2.0 | SDK | Vendoring is right for offline use and the CSP | About 3 years old; workarounds depend on SDK internals (`target-heal.js`, `firestore-meter.js`); two majors ship (F-38) | Upgrade compat, then move the repos to the modular SDK | **Keep vendoring; schedule an upgrade** |
| `data-on*` interpreter | CSP-safe declarative handlers | Sound | Entrenches the string-typed `window.app`; bindings are already statically checked by `window-app-registry.test.js` (F-36) | Per-page `addEventListener` | **Keep** |
| Jest + Playwright + Stryker + ratchet + review rules | Quality gates | Strong; rare at this scale | Not enforced (no required checks, F-04); mutation testing is non-blocking and weakest on `billing.js` (F-43) | — | **Keep; make them gate** |
| TypeScript `checkJs` through JSDoc | Opt-in type safety | Reasonable without a build | Only 124 of 305 files have `@ts-check`; `window.app` is untyped | Ratchet coverage, `firebase/` and `utils/calc` first | **Keep** |

### 4.2 Style and modularity analysis

**What works.**
- The repository boundary and the pure calculation layer are cohesive, tested and enforced.
- Rarely used features are lazy-loaded: admin, diagnostics, rentals, Ask, photo.
- The ratchet records its exceptions with issue numbers, so tech debt is visible.

**What doesn't.**

| Concern | Evidence | Finding |
|---|---|---|
| No application/use-case layer; each page builds its own documents and picks its save protocol (wholesale intentionally has no `createOnly`) | `purchase.js:735,772`, `retail-sale.js:628`, `wholesale-sales.js:774` | F-19 |
| Global mutable state with no owner: ~1,000 `AppState` references in ~87 files; the data layer and the pages both write it | `tests/architecture-baseline.json` (`appStateWrite: 71`) | F-20 |
| String-typed global API (`window.app`) with dead references, e.g. `window.app.finance.calculateOverview()` for a retired page | `modules/billing.js:2209` | F-36 |
| Several upward imports and 3 cycles, including a 12-file cycle through the facade (guarded against load-time use by `__tests__/data-layer-load-order.test.js`) | `core/listeners.js:15,37`, `repos/bill-save.js:16`, `utils/helpers.js` → `repos/counters.js` | F-37 |
| Page god-modules of ~1k–2.3k lines (`retail-sale.js` 985 … `billing.js` 2,294, `outstanding.js` 1,720) | ARCH §0 | F-19 |
| ~2.2k client lines of distributed-systems machinery (lease, checkpoint, legacy scan, target-heal, meter; ~2.8k with the ~575-line Apps Script sender) that exist **mainly** to stay under the Spark quota | `core/history-window.js` 630, `core/stock-checkpoint.js` 596, … | F-01, §12 |

**Over-engineered relative to scale:** the Spark-driven checkpoint, lease and rebuild machinery, read metering by patching SDK prototypes, and 46 KB of architecture prose plus an 882-line AGENTS.md (808 non-blank).

**Under-engineered:** the use-case layer, state ownership, the import-direction check, asset versioning, and an atomic SW install.

---

## 5. Scalability and Capacity Assessment

### 5.1 Read-quota model

The binding constraint is **the Spark free tier combined with read patterns that grow with history**. Firestore's own technical limits are not the constraint.

Per **cold** open (more than ~30 min since the last listen, so the SDK re-bills the result sets), the cost is roughly:

```
reads/open ≈ 25 (singletons) + W (window: ~1.5 months of history docs) + D (all old unpaid bills, 3 collections)
```

- **Measured by the project** on the 3-year bench shop: ≈1,600 reads per cold open, of which ≈1,350 are D (`docs/read-budget.md` "What one app start reads"; bench `startupReads` 1,559–1,741, 12–26 Nov).
- **D only grows.** `openDue == true && timestamp < liveFrom` is listened to in full on every open (`www/js/firebase/core/listeners.js:394-396`). There is no archive, and write-off is manual.

Daily reads also include jobs that are O(total history):

| Read consumer | Cost driver | Evidence |
|---|---|---|
| Cold opens | 25 + W + D per open × opens/day | `listeners.js:372-405` |
| Nightly backup (GitHub Action) | every document (weekly incl. audit/telemetry) | `tools/backup/export-firestore.js:123,138`; `firestore-backup.yml` |
| Weekly forced stock rebuild + any old stock edit | every history document | `core/stock-checkpoint.js:40,143-197,496` |
| Owner/manager fallback when no usable checkpoint (members only when no stale checkpoint covers the window) | every history document, per device | `core/stock.js:116-118`; `utils/rebuild-lease.js:21,32-35,65` |
| All-time History / Statements / Money build | every history document, serially, unpaged | `core/history-window.js:363-375` |
| Legacy scan (owner, background) | whole collections, but only until the scan completes, or within 14 days of an old-client write, at most once per 6 h | `core/legacy-scan.js:35-38,53-59` |
| Push sender | ≥1 read per `doPost`, plus a sweep every 5 min | `push-sender/Core.js:425-427`; `Main.js:93-112` |
| Rules `get()` lookups | ≈1–3 billed reads per request | `firestore.rules:9-13,41-46` |

### 5.2 Capacity estimates (assumptions explicit)

**Assumptions (estimates):**
- 1×: 3–5 devices with 12–40 cold opens/day in total. This is unmeasured; it is the main uncertainty.
- 10× devices: 120–400 cold opens/day (10× the 1× range).
- About 450 new open dues per year at 1×; about 2,800 history docs per year at 1×.
- Per cold open ≈ 25 + W + D (§5.1): ~1,600 at 1× year 3 (measured on the bench); ~15.7k at 10× data year 3 (25 + W 2.2k + D 13.5k, extrapolated).
- The backup reads every document nightly; forced rebuilds average total docs / 7 per day.
- Reads/day ≈ opens × reads per open + total docs (backup) + total docs / 7 (rebuild).
- Blaze read price: `bahi-happa` is **assumed** to be in asia-south1 (Mumbai), like its predecessor project `happa-bfc07` (`docs/happa-go-live.md:8,51`); unverified (U9). Mumbai standard-edition reads ≈US$0.035 per 100k beyond 50k/day free (US$0.06 is the nam5 multi-region price; verify the current list price). Monthly cost ≈ (reads/day − 50k) × 30 × 0.035 / 100k.

The data lane and the DevOps lane reached different 1× ranges (29–48k vs 28–76k reads/day at year 3) because they assumed different numbers of opens/day; the 12–40 range below covers both.

| Scenario (year 3 unless stated) | Total docs | Reads / cold open | Cold opens/day | ≈ Reads/day (est.) | % of Spark 50k | ≈ Blaze read cost (est.) |
|---|---|---|---|---|---|---|
| 1×, year 1 | 2.8k | ~700 | 12–40 | 11–31k | 23–63% | $0 |
| **1× (year-3 bench size; today's count unknown, U3)** | 8.3k | ~1,600 | 12–40 | **29–74k** (rebuild days +8k) | **58–150%** | ~US$0–0.3/mo |
| 1×, year 5 | 14k | ~2,500 | 12–40 | 46–116k | **92–232%** | ~US$0–0.7/mo |
| **10× devices only** (1× data) | 8.3k | ~1,600 | 120–400 | **~200–650k** | 400–1,300% | **~US$1.6–6/mo** |
| **10× data only** (1× devices) | 83k | ~15.7k | 12–40 | **~285–725k** | 570–1,450% | **~US$2.5–7/mo** |
| **10× devices and 10× data** | 83k | ~15.7k | 120–400 | **~2.0–6.4M** | 4,000–12,800% | **~US$20–67/mo** |
| 10× both, *with* the F-01 open-dues digest (D → ~10 docs) | 83k | ~2.2k | 120–400 | ~0.36–0.98M | 720–1,950% | ~US$3–10/mo |
| 10 shops, one project each (current topology) | per project as 1× | — | — | same as 1× per project | same cap risk, isolated per shop | per project as 1× |
| 100× (hypothetical) | 830k | ~157k | 120+ | ≥19M | — | unusable on phones long before cost matters |

**The simplest framing (PERF):** 50,000 / ~1,650 ≈ **30 cold opens per day for the whole project**, before any History, Money, backup or rebuild reads. Every 10× scenario is impossible on Spark. On Blaze, single-dimension growth costs single-digit to low-double-digit dollars a month, but combined growth without the dues digest pushes reads per open (~15.7k) past what phones can handle well before cost matters.

**Other limits (estimates):**

| Resource | 1× | 10× | Limit |
|---|---|---|---|
| Writes/day | ~0.1–1k (≈4–12 writes per bill incl. audit, counter, itemFrequency, auto-save) | ~1–10k | 20k/day on Spark: fine |
| Storage | 50–100 MB with indexes | 0.5–1 GiB (10× data) | **1 GiB on Spark**, reached at 10× data after ~5 years |
| Hosting transfer | ~70 MB/day (7 deploys × 5 devices × ~2 MB gz) | ~700 MB/day (10× web devices) | **360 MB/day on Spark**, exceeded at 10× web devices (F-05) |
| Hot documents (`counters/X{date}`, `itemFrequency/global`, `stockCheckpoints/current`) | ≪ 1 write/s | ~0.02 writes/s average (600 bills / 10 h; bursts higher) | ~1 sustained write/s per document: reached only at several hundred × average load |
| Document size | Checkpoint guarded at 900 KB (`stock-checkpoint.js:311`); `monthStats` capped at the top 50 parties | — | 1 MiB per document |
| Transaction size | "Complete all due" / party receive is one transaction, capped at 100 bills by the callers (`outstanding.js:53,1288`; `wholesale-sales.js:63,988`); the repo function itself is uncapped (`repos/bill-payments.js:85-99`) | ≤100 bills (not benchmarked) | Firestore removed the fixed 500-write limit for commits and transactions (2023-03-29). The real constraints are request size (10 MiB), transaction duration, contention, and the rules document-access limit per request (`get()`/`exists()` calls; repeated lookups of the same document count once). Whether 100 bills fit on the pinned compat SDK and rules access limits is **unbenchmarked** (F-25) |
| Offline cache | ~8–16 MB est. | 80–160 MB est. | 40 MB default LRU (`firebaseConfig.js:214`), F-26 |

### 5.3 Scale-cliff table

| Dimension | Current handling | Breaks at (estimate) | Mitigation | When to act | Finding |
|---|---|---|---|---|---|
| Daily read quota | Window + dues listeners, session caps, kill switch, CI read baselines | ~30 cold opens/day at 3-year data; 10× devices never fit | Blaze + budget alert; then an open-dues digest | **Now** (decision) | F-01 |
| Accumulated open dues | All old unpaid bills listened to on every open | Startup reads hit the 2,500 TIP limit at ~1.6× the bench's dues; +~1.2 ms per due to startup (measured ratio) | Per-party dues digest; lazy Outstanding list | Before open dues reach ~2,200 in total (~1.6× the bench's 1,350) | F-01, F-08 |
| Weekly forced rebuild | Full read every 7 days, paged by 500, resumable for 24 h | Workload-dependent (estimated ~30–40k docs, ~4× the 3-year bench): the rebuild **can repeatedly fail** when the remaining daily read headroom, the resume timing (progress older than 24 h, or with a changed `staleCount` or window start, which changes monthly, is discarded; `rebuild-progress.js:45-49`) or cache retention of already-read pages is insufficient | Monthly checkpoints; longer resume validity; a simulated quota-reset/resume test; Blaze | Before ~3× data | F-06 |
| Checkpoint failure | Lease, single builder; members use a stale checkpoint and widen their window up to 92 days | Persistent rebuild failure: owner and manager devices read full history each session; members only when no stale checkpoint covers the window | Make the existing TIP StockCheckpoint failure page the owner immediately; add a TIP event for the full-history fallback | Now (S) | F-07 |
| Checkpoint doc size | Guarded at 900 KB, returns `too-large`; the TIP StockCheckpoint scenario already fails on `too_large` (`tip/scenarios/stock-checkpoint.js:15,28`) | Unknown distance from the limit; on `too-large`, owner/manager devices keep using full history | Page the owner immediately on that existing failure; split state | Monitor | F-06, F-07 |
| All-time history reads | Unpaged, serial `get()` per collection | 10× data ≈ 72k reads (more than a day's quota), est. 70–120 s | Server aggregates (`monthStats` exist), per-party statement queries | Before 3–4× | F-06 |
| Offline cache | Default 40 MB | Real cache above 40 MB: GC breaks rebuild resume and heal | Measure; set `cacheSizeBytes` | When the cache is above 25 MB | F-26 |
| Outstanding DOM | Every due rendered, rebuilt on every change | ~14k rows at 10× | Page like History | Before 3× dues | F-08 |
| Deploy churn | Full 353-file re-download per deploy | 10× web devices exceed Spark Hosting's 360 MB/day | Batch releases; content-hashed precache | Now (cheap) | F-05 |
| Backup | Full export nightly; weekly above 15k docs; none above 40k | ~15k docs (RPO 7 days), 40k (no backup) | Blaze managed backups/PITR; on Spark keep full exports (incremental only with a server-side change cursor and tombstones, F-13) | Before 15k docs | F-13 |
| Rules size | 124,328 B = 98.7% of the repo's own 126,000 B source-size budget (`scripts/check-rules-size.js:14`); compiled headroom unknown; compiles timed out around 159 KB | Unknown; growing rules risk renewed compile timeouts | Remove the `dev_` mirror | Now | F-18 |
| Shops (tenants) | One project per shop, manual onboarding | ~10 shops: ops toil and serial push sweeps | Scripted onboarding; per-project push | At 10+ shops | F-39 |

### 5.4 Is sharding, read replicas, load balancing or a caching tier needed?

Firestore is a **fully managed, auto-scaling, multi-tenant** database. Hosting is a managed global CDN. That decides most of these questions.

| Pattern | Applies? | Reasoning |
|---|---|---|
| **Database sharding** | **No** | Firestore partitions automatically, and per-document write limits (~1/s) are 100× above the busiest document's load. Tenancy is already "sharded" by project (one project per shop), which also gives each shop its own free quota. Sharding inside one shop's data would add complexity and fix nothing. |
| **Read replicas** | **No** | There is nothing to configure in Firestore; reads are served from replicated storage. The problem is the **number of reads billed**, not read throughput, and replicas don't change billing. |
| **Load balancing** | **No** | There are no servers. Hosting is CDN-fronted, Firestore is a managed endpoint, and the Apps Script runs on Google's infrastructure. |
| **Caching tier (Redis/Memcached/CDN for data)** | **No as a separate tier. Yes as better use of the caches that already exist** | The Firestore SDK's IndexedDB cache already *is* the client cache, and the app relies on it (cache-first startup, option A). Adding a server-side cache would mean building a backend. The right "caching" moves are: (a) stored **aggregates** (an open-dues digest, monthly stock checkpoints, `monthStats`), so phones read O(summary) instead of O(history) (F-01, F-06); (b) a deliberately sized SDK cache (F-26); (c) content-hashed precache for static assets (F-05). |
| **Server-side aggregation / materialized views** | **Yes, eventually** | This is the real scalability lever. On Spark it is written from phones today (the current checkpoint and `monthStats`). A scheduled Admin-SDK job outside Firebase (like the CI backup) could write it too, but it would spend the same shared quota. On Blaze, a scheduled or triggered Cloud Function can maintain the checkpoint, the dues digest and the push, which removes the most complex client code. |
| **Pagination** | **Yes, in two places** | Outstanding (F-08) and all-time history loads (F-06). History is already paged. |

---

## 6. Database and Data Architecture Assessment

### 6.1 Data model

- **Scoping.** One Firebase project per business. Collections are top-level with **no tenant key**. Every collection also exists with a `dev_` prefix in the prod project (`www/firebaseConfig.js:61,99`). Membership is `users/{uid}.role` (owner/manager/staff, i.e. member) plus `rentRole`. The rules `get()` it on each request (`firestore.rules:9-29`).
- **Ledger documents** (`purchases`, `retailSales`, `wholesaleSales`). Each one holds:
  - embedded `items[]` and a `payment{cash,online,due,writtenOff}` summary;
  - an append-only `payments[]` log;
  - denormalized query keys `timestamp`, `openDue`, `paidAt`;
  - `editCount`, with an `edits/{n}` subcollection;
  - `voided*` fields and `clientVersion`.
- **Derived, never stored:** stock, party dues (udhaar) and the drawer's expected cash.
- **Stored caches:** `stockCheckpoints/current` (global weighted-average stock state up to `asOf`, with a lease), `monthStats/{YYYY-MM}`, `rateStats/{item}_{yyyy}`, `itemFrequency/global` and `personalExpenseDays/{day}`.
- **Parties** (customers and suppliers) are keyed by **normalized free-text name** (`utils/parties.js:30-43`). A design for stable `parties/{id}` exists but is not built (F-15).
- **Rentals** use stable ids (tenant, lease) and a gapless receipt counter inside the payment transaction (`rentals/rent-store.js:456-487`).

### 6.2 ERD

```mermaid
erDiagram
    USERS ||--o{ BILL : "userId creator"
    ITEMS ||--o{ BILL_LINE : "itemId, else name match"
    BILL ||--|{ BILL_LINE : "items[] embedded"
    BILL ||--o{ PAYMENT_ENTRY : "payments[] embedded, append-only"
    BILL ||--o{ EDIT_RECORD : "edits/{n} subcollection"
    PARTY_BY_NAME ||..o{ BILL : "customerName normalized text, no FK"
    COUNTERS ||..o{ BILL : "billNumber, NOT atomic with bill"
    CASH_DAY ||--o{ CASH_LEG : "duePayments[] / cashDeposits[] arrayUnion"
    CASH_DAY ||..o{ BILL : "expected cash derived from day's bills"
    AUDIT_LOG }o..|| PAYMENT_ENTRY : "same transaction"
    ITEMS ||--o{ STOCK_ADJUSTMENT : itemId
    ITEMS ||--o{ RATE_HISTORY : "itemId prefix"
    STOCK_CHECKPOINT ||..o{ BILL : "replay up to asOf + pinned ids (cache)"
    MONTH_STATS ||..o{ BILL : "derived per month (cache)"
    EXPENSES }o..o| PERSONAL_EXPENSE_DAYS : "batch"
    RENT_PROPERTIES ||--o{ RENT_UNITS : propertyId
    RENT_TENANTS ||--o{ RENT_LEASES : tenantId
    RENT_UNITS ||--o| RENT_LEASES : "current lease"
    RENT_LEASES ||--o{ RENT_CHARGES : "leaseId_YYYY-MM"
    RENT_CHARGES ||--o{ RENT_RECEIPTS : "same transaction"
    RENT_COUNTERS ||--o{ RENT_RECEIPTS : "gapless seq, same transaction"
```

`BILL` stands for the three bill collections. Solid lines are embedded documents or real id references. Dotted lines are derived, name-based or cache relationships that no constraint enforces.

### 6.3 Invariants and transactions

| # | Invariant | Mechanism | Atomic? | Gap | Finding |
|---|---|---|---|---|---|
| I1 | Payment parts ≤ total + ₹1.01 | Single document plus rules `billMoneyOk` | Yes | Item lines × rate = total is **not** checked by the rules | F-28 |
| I2 | A new bill is created once and never overwrites another phone's bill | Create-only transaction online (purchase and retail; wholesale is a plain `set()`, F-19); queued `set()` on a fresh client id offline | Yes | A queued `set()` over an existing id goes through the update rule: different content is refused (then F-03). For an **owner**, an identical copy passes and re-stamps metadata (`createdAt`, `billNumber`, `userId`, `enteredAt`); a non-owner's copy is refused because its `serverTimestamp` `createdAt` differs (`firestore.rules:269`) | F-57 |
| I3 | Payment = `payments[]` +1 entry, `payment.*` delta, audit entry, drawer leg | `runTransaction` + rules `paymentMoneyOk`/`entryMatches` (`firestore.rules:184-205`) | Yes | **No role check** on write-offs; `recordedById` inside the entry is not tied to `auth.uid` (`firestore.rules:173-182,264`) | F-09 |
| I4 | Bulk "complete all due" | One transaction (`repos/bill-payments.js:85-99`) | Yes | Capped at 100 bills by callers; not benchmarked against request size, duration and rules document-access limits (no 500-write limit since 2023); chunking would make it non-atomic | F-25 |
| I5 | An edit is recorded as `editCount+1` with `edits/{n}` | Transaction + rules `existsAfter` (`firestore.rules:259-262`) | Yes | The conflict check compares the payment signature (incl. total; `repos/bill-edit.js:47`, `core/records.js:64-73`); concurrent same-total edits (name, date, same-total lines): last writer wins | F-21 |
| I6 | Void only without payments; a voided bill is immutable | Transaction + rules | Yes | — | — |
| I7 | Bill number unique per type/day | Online: counter transaction *before and separate from* the bill. Offline (or counter timeout): device-scoped number (`utils/helpers.js:328-341`) | **No** | Gaps; duplicates only detected; device-local date; offline number is 17 characters. Fix is two protocols (F-22), not an online-only allocation | F-22 |
| I8 | Stock = replay of all stock events | Derived; the checkpoint is marked stale by a separate write | No (eventual) | Full-history rebuilds | F-06 |
| I9 | Party due = Σ due of that party's bills | Derived | n/a (cannot drift) | Name-keyed identity splits balances | F-15 |
| I10–I12 | Drawer day opened once; legs append-only; personal expense + day total | Transaction / `arrayUnion` + rules / batch | Yes | Close totals go stale when late offline legs land | F-35 |
| I13 | Item edit not over another phone's edit | `rev` check in a transaction | Yes | — | — |
| I14 | Rent payment + receipt + gapless number | One transaction | **Yes** | Model for the *online* protocol of I7 (rentals has no offline path) | — |
| I16/I17 | Snapshots; side effects of a new bill | Independent writes, `stale` marks | No | Advisory only; acceptable | — |
| — | `payment.due > 0.0101 ⇒ openDue` | Client-computed (`prepareStockRecord`, `core/history-window.js:341-345`); repaired by full reads | n/a | Rules check it only partially (`firestore.rules:212-221`) | F-23 |

**Net.** The money-critical invariants are atomic *and* enforced server-side, which is unusually rigorous for a client-only Firestore app. The non-atomic invariants are caches or identifiers, and each has a detection or rebuild path. I7 (bill numbering) is the only one that could matter legally, and only if GST tax-invoice serials apply (§19; then P2). Two gaps let a bill be silently wrong without breaking atomicity: concurrent same-total edits (F-21) and an `openDue` flag that the rules don't tie to the due amount (F-23).

### 6.4 Firestore vs relational verdict

| Concern | Firestore here | Postgres / Supabase |
|---|---|---|
| Offline-first multi-device entry (the core requirement) | **Built in**: persistent cache, queued writes, listeners | Not built in. Needs PowerSync/ElectricSQL/RxDB or custom sync: the largest cost and risk |
| Multi-document atomicity | Transactions (online only), used correctly | Native ACID; server checks are also online-only |
| Constraints (unique bill number, party FK, `CHECK openDue`) | Emulated with rules, transactions and detection | Native: would directly fix F-15, F-22, F-23 |
| Aggregation (dues by party, stock, month figures) | Client replay, hence read amplification | `GROUP BY` / materialized views |
| AuthZ | 2.4k-line rules | RLS + functions (similar effort to re-express) |
| Cost at 1×–10× | US$0–20/month on Blaze | Free tier (pauses) or ~US$25/month |
| Migration cost | — | **L: 2–4 developer-months**, rewriting ~45 data-layer files, the rules and their tests, the tooling, plus a sync layer, with high regression risk on money paths |

**Verdict: stay on Firestore.** The domain is ledger-shaped, so SQL would make constraints and aggregation natural. But offline-first entry on patchy networks is the deciding requirement, and the design already keeps balances derived. Fix F-01, F-06 and F-15, which address the actual pain. Re-evaluate only if server-side reporting, GST filing or accountant-grade reporting across many tenants becomes a requirement.

---

## 7. Distributed Systems Assessment

### 7.1 Offline multi-device sync

Every phone is a replica with a local write queue, which makes this a distributed system. How it behaves:

```mermaid
sequenceDiagram
  participant P as Phone A (offline)
  participant Q as SDK mutation queue (IndexedDB)
  participant R as firestore.rules (evaluated at replay)
  participant F as Firestore
  participant B as Phone B
  P->>Q: set(bill, clientId) -- "released" after local store (write-settle)
  P->>P: print receipt at onWriteIssued
  Note over P: app restarted, days pass
  Q->>R: replay on reconnect
  alt rules still accept
    R->>F: commit
    F-->>B: listener delivers bill
  else rules refuse (non-owner cash bill >72h, rule tightened, user disabled)
    R-->>Q: permission-denied
    Q->>P: mutation dropped, cache reverted
    Note over P: toast only if the same JS session is alive -> otherwise SILENT (F-03)
  end
```

| Concern | How it is handled | Assessment |
|---|---|---|
| Write ordering per device | The SDK applies one device's writes in order | Fine |
| Cross-device conflicts | Bills: unique client ids, so no conflict. Payments: transaction plus `arrayUnion`. Item catalogue: a `rev` check. Edits: payment signature incl. total, so same-total edits can be lost (F-21). Cash close: field-level last writer wins (F-35) | Mostly good |
| Idempotency on retry or timeout | Create-only transaction (purchase/retail), client ids (all bills), `sentBillAttempts`, persisted payment intents, server re-read on unknown outcome | **Strong** |
| Replay against changed rules | `clientVersion` gates, `minClientVersion` kill switch (manual) | **Refused replays are silent** (F-03) |
| Clock and timezone | Device clock and timezone set the bill time and day; the rules check payment entries against `request.time` (±10 min), but bills have no upper bound | F-33 |
| Leader election | Stock-rebuild lease (10 min); `LockService` in the push sweep | Appropriate |
| Derived state convergence | Checkpoint `stale` / `staleCount` compare-and-set; weekly forced rebuild | Converges, at O(history) cost (F-06) |
| Partition for days | Offline mode works; transactions (payments, edits, void, opening the cash day) are unavailable by design | Acceptable; warn after 48 h offline (F-03) |
| Device loss with unsynced writes | Lost; the owner can't see which device has unsynced work | F-16 |

### 7.2 Pattern applicability

| Pattern | Needed? | Why / where | Current state |
|---|---|---|---|
| Idempotency keys | **Yes**, central | Bill create, payments, notifications (`eventId+recipient`), audit entry id from the payment id | **Strong. Keep** |
| Outbox / durable local journal | **Yes** | The SDK queue is an outbox, but it reports nothing about refusals after a restart. The journal must be durable *before* the form is released or the receipt printed | **Missing** (F-03) |
| Reconciliation (local journal vs server; offline bills vs aggregates) | **Yes** | Closes F-03 at a cost of a few reads per open, and lets offline-created bills be folded into numbers and aggregates idempotently after sync (F-01, F-22) | Missing |
| Retries with backoff | Yes | SDK for writes and streams; app-level for checkpoint and printer | Adequate. Listener resubscribe missing (F-34) |
| Timeouts | Yes | 3 s create-only, 2.5 s counter, per-step printer timeouts | Good and explicit |
| Circuit breaker | Lightweight | Create-only skip window, quota kill switch; push sender needs a daily cap | Partly present (F-02) |
| Rate limiting | **Yes** at the anonymous endpoint | Apps Script `doPost` | 60/min global, no daily cap (F-02) |
| Locks / leases / leader election | Narrowly | Checkpoint rebuild, push sweep | Present |
| Optimistic concurrency | Yes | Items `rev`; bill edits compare the payment signature (incl. total) and should also compare `editCount` | Partial (F-21) |
| Sagas / compensations | **No** | Multi-document changes are single transactions or batches; best-effort side effects are tolerable | Fine |
| Event sourcing | Already, in effect | Stock is a replay of bill events; payments are an append-only log | Fine |
| CRDTs | **No** | Append-only arrays + transactions cover the merge cases | — |
| Message queue / Kafka | **No** | ~10k docs, a few devices, one consumer (push) | — |
| Microservices | **No** | One product, one developer plus agents, no backend | — |
| Distributed cache | **No** | The SDK cache is the cache | — |
| Multi-region / active-active | **No** | A single-shop app tolerates an hour-long regional outage offline | — |

---

## 8. Availability and Fault Tolerance

### 8.1 Dependency failure modes

| Component | When it fails hard | When slow / flaky | Blast radius | Evidence | Verdict |
|---|---|---|---|---|---|
| **Cloud Firestore** | Phones run from the IndexedDB cache; plain `set()` writes queue. Transactions fail: payments, edits, voids, cash-day open, and the counter (which falls back to a device number) | Create-only save waits 3 s, then queues | All devices, but degraded, not down | `bill-save.js:90-93,227`; `write-settle.js:16-18`; `cash-days.js:82-90` | Good degradation |
| **Spark daily quota** | **Reads stop for every device** until the reset at midnight Pacific (12:30/13:30 IST, likely mid-shop-day, U33). Writes queue | n/a | **Whole shop**, for hours | `docs/read-budget.md:9-12` (21 Oct 2026 incident in the old app's project); D-016 | **Single shared failure domain** (F-01, F-02, F-11) |
| **Firebase Auth** | Signed-in devices keep working offline; token refresh fails, so sync pauses; no new sign-ins | 5 s clock-check timeout | New sign-ins | `clock-skew.js:52-70` | Acceptable |
| **Hosting / CDN** | PWA shell from the SW cache; APK unaffected (bundled); first installs fail | `index.html` is network-first with no timeout | New installs | `service-worker.js:516-541` | Acceptable. Spark Hosting quota at 10× (F-05) |
| **Service-worker cache** | A failed precache is swallowed, the SW activates and deletes the old cache, and the missing module 404s offline | Mixed-version graph during an update | One device, app won't boot offline | `service-worker.js:383-388,452-465` | **F-05** |
| **Apps Script push sender** | Pushes stop; the in-app bell still works (Firestore-based); **nobody is alerted** | `doPost` can sleep up to 60 s and wait up to 20 s to acquire the script lock | Push only | `push-sender/Main.js:68-87` | F-02, F-14 |
| **FCM / Web Push** | Docs are marked `pushed` even when the send failed (at-most-once) | One retry after 1 s | Single notification | `Core.js:403-420` | Acceptable (F-56) |
| **GitHub Actions** | No backup, drill, TIP or smoke run. Alerts fire only if a run happens and fails; **no dead-man's switch** | Cron delay | Backups, detection | `tools/backup/alert.js:54-66` | F-13, F-14 |
| **GitHub account / repo** | All backups (artifacts), CI, APK distribution and the update banner are lost | — | DR and release | `firestore-backup.yml` (`retention-days: 60`) | F-13 |
| **Owner's Google account** | Push sender stops (OAuth). No CI token today (`CLASPRC_JSON` unset); if set, the owner's clasp refresh token would live in CI | — | Push; CI push deploy | `push-sender/appsscript.json` | F-02 |
| **Bluetooth printer** | Translated error; reprint asks for confirmation | Per-step timeouts, reconnect | One sale | `printer.js:195-215,510-557` | Good |
| **The device** | Lost/wiped: unsynced writes are gone. PWA storage is "best effort" (no `storage.persist()`) | Low storage is reported | That device's unsynced work | no `storage.persist` in `www/js` | F-16 |
| **Device clock** | Payment entries off by more than 10 min are refused (banner explains). Bills have no upper bound | — | Wrong-day bills | payments `firestore.rules:228-232`; bills `:280-290` | F-33 |

### 8.2 Cascading failures

1. **Anonymous push flood → push outage, plus quota pressure.** `doPost` with random `eventId`s at 60/min runs one UrlFetch `runQuery` per call. The sender is documented as a consumer Gmail account (`docs/notifications.md:131-132`), so the UrlFetch limit (~20k/day) stops it after ~20k extra Firestore reads. That also kills push and the 5-min sweep for the day (the sweep also skips while a flood holds the script lock), and 20k reads on top of a 29–74k normal day can still exhaust the quota (F-02).
2. **Checkpoint failure → read storm.** If the owner's rebuild keeps failing (offline, killed, `too-large`, permission), owner and manager devices fall back to a full-history read each session (`core/stock.js:116-118`). Members use a stale checkpoint and widen their window by up to 92 days, unless no stale checkpoint covers it (`utils/rebuild-lease.js:21,32-35,65`). The number of managing devices multiplies the reads (F-07).
3. **Bad deploy → whole fleet in minutes.** With no required checks (F-04), a red build deploys. The SW forces a reload on every open device (F-05). RCs are published as `latest` to every APK (F-17). Recovery is fix-forward.
4. **Rules tightened → queued old writes refused silently.** A rules or `clientVersion` change makes replays from old APKs or offline devices fail with no record (F-03, G5).
5. **Data growth → backup cadence drops → RPO grows**, and once a backup exceeds the remaining daily write capacity a restore spans multiple quota days, all on the same quota (F-13).
6. **Quota exhaustion at 11:00 IST → the 13:45 IST backup spends part of the new day's quota** (S7).

### 8.3 Backup, DR, RPO and RTO

**Current state.**
- A nightly Admin-SDK export, gzipped and encrypted (AES-256-CBC, PBKDF2 200k iterations), kept 60 days as a GitHub artifact in a **public** repo.
- The export is verified offline in a separate job.
- A monthly restore drill restores into the **emulator**.
- An `ops` issue opens after two bad nights.

| Metric | Today (≤15k docs) | 15k–40k docs | >40k docs | Notes |
|---|---|---|---|---|
| **RPO, server data** | 24 h | **7 days** (weekly only) | **Unbounded** (no scheduled backup) | `tools/backup/backup-lib.js:181-190`. The weekly alert also flaps above 15k docs (`alert.js:54-66`) |
| **RPO, unsynced device data** | Time since the device last synced | same | same | Lost if the device is lost or evicted (F-16) |
| **RTO, full restore** | Unmeasured. A bench-size (year-3) 8.3k-doc backup fits in one run of the Node Admin-SDK restore script (400-doc batches, `tools/backup/restore-firestore.js:89-105`) if that day's write quota remains | One run if the remaining daily writes cover the backup; otherwise split across quota days | Multi-day only when the backup exceeds the available daily write capacity (20k/day minus the shop's own writes) | Spark 20k writes/day (`tools/backup/README.md` §3–4). Elapsed time never timed |
| **RTO, bad client migration** | Restore only; no PITR | same | same | — |
| **Copies** | 1 (GitHub), one passphrase secret | same | none | Passphrase escrow unverified |
| **Auth users** | Not backed up | — | — | — |
| **Point-in-time consistency** | No (paginated export) | — | — | G7 |

**Target:** Blaze with Firestore PITR (7 days) and scheduled managed backups, giving an RPO of minutes and an RTO of hours. Keep the encrypted export as a second, offline copy outside GitHub (F-13).

---

## 9. Security Assessment

### 9.1 Trust boundaries

```mermaid
flowchart LR
  subgraph Internet["Untrusted internet"]
    ANON["Anonymous client<br/>public apiKey + push URL in repo"]
    SELF["Self-registered Auth user<br/>unverified email, status=pending"]
    TEN["Rent tenant with share link"]
  end
  subgraph Devices["Shop devices (semi-trusted)"]
    PWA["PWA on Hosting<br/>CSP + SRI + HSTS"]
    APK["Capacitor APK<br/>no CSP, wildcard allowNavigation"]
    CACHE[("IndexedDB cache + localStorage<br/>survive logout")]
  end
  subgraph FB["Firebase project bahi-happa (Spark)"]
    AUTH["Firebase Auth<br/>open email/password sign-up"]
    RULES{{"firestore.rules<br/>ONLY server-side authz"}}
    FS[("Firestore<br/>+ dev_* mirror in prod")]
    AC["App Check: MONITOR only<br/>(repo-documented; console unverified)"]
  end
  subgraph OWN["Owner Google account (root of trust)"]
    GAS["Apps Script push sender<br/>ANYONE_ANONYMOUS, executeAs owner<br/>datastore scope"]
  end
  subgraph CI["GitHub Actions (public repo, main unprotected)"]
    GHA["Admin SDK SA key JSON<br/>owner OAuth refresh token (unset)<br/>keystore, BACKUP_PASSPHRASE"]
    ART[("Encrypted backups<br/>downloadable by any GitHub user")]
  end
  ANON -- "REST, no App Check enforcement" --> RULES
  ANON -- "POST eventId" --> GAS
  SELF -- "sign up, write users/{uid}/devices" --> AUTH
  SELF --> RULES
  TEN -- "get rent_public/{token}" --> RULES
  PWA --> AUTH
  APK --> AUTH
  PWA -- "client computes totals, audit entries" --> RULES
  APK --> RULES
  RULES --> FS
  PWA --> CACHE
  APK --> CACHE
  GAS -- "owner OAuth, bypasses rules" --> FS
  GHA -- "Admin SDK, bypasses rules" --> FS
  GHA --> ART
```

**Boundaries that matter.**
1. **Internet → rules.** The rules are the only server-side check (no Functions).
2. **Internet → the Apps Script.** An anonymous caller reaches code that runs with owner privileges.
3. **CI → Firestore.** An Admin key bypasses the rules.
4. **Device → cache.** Offline reads are never re-checked.

### 9.2 Authorization model

- **Identity.** Firebase Auth email/password. Workers are `*.bahi.invalid` accounts. Google sign-in is wired up but off. There are **no custom claims**: the role comes from `users/{uid}.role` via `get()` in every rule.
- **Onboarding.** A self-registered profile is forced to `{role:'staff', status:'pending'}` (`firestore.rules:822-833`). Only owners change roles, and at least one owner must remain. **`email_verified` is never checked** (F-27).
- **Tenancy.** Isolation comes from project boundaries only.

| Capability | Owner | Manager | Member | Enforced by rules? | UI-only gap |
|---|---|---|---|---|---|
| Read all bills, items (incl. purchase rates), expenses, cash days, counters | ✓ | ✓ | **✓** | Yes. `canReadRecord` falls through to `: true` (`firestore.rules:746-760`); `settings/app` is get-only (`:755`, `single`) | `historyDays`, `profit`, `purchaseRates`, `stockValue`, `wholesale` are **display-only** (F-10) |
| Read audit logs, telemetry, all profiles | ✓ | ✗ | ✗ | Yes | — |
| Create bill | ✓ **no validation beyond the `clientVersion` gate** (`firestore.rules:1784-1785` `writesCurrentClient && (isOwnerIn ‖ validBillCreate)`) | validated | validated | Number formats, payment ≤ total, backdating. **Not** Σ items = total | F-28, F-30 |
| Edit money fields / items | any time, with an edit record | within `editDays` | own bills, within `editDays` | Yes (`firestore.rules:243-275`) | Fields outside `editLoggedFields`, notably `billNumber` (F-54); `customerName` is logged |
| Record payment / **write off a due** | ✓ | ✓ | **✓ on any bill, any time** | Arithmetic only, through the `payments` branch (`firestore.rules:264`). `recordedById` is not tied to `auth.uid` (`:173-182`) | F-09 |
| Cash day open/close | ✓ | ✓ | ✓ | Shape only; `expectedBalance` / `difference` come from the client | F-28 |
| Roles, approvals, settings | ✓ | partial | ✗ | Yes | — |
| `users/{uid}/devices` | self | self | self **incl. pending** | Shape only; no approval check; `kinds` map unbounded (`firestore.rules:2098-2107`) | F-11 |

### 9.3 Attack surface

| # | Surface | Reachable by | Control | Gap / finding |
|---|---|---|---|---|
| A1 | Firestore REST/gRPC | Anyone with the public config | Rules; App Check monitor-only (repo-documented, console verification pending) | Possible quota pressure from denied requests, if they bill a minimum read (unverified); anonymous requests short-circuit on `request.auth != null` (`firestore.rules:11`) and trigger no dependent `get()` (F-11) |
| A2 | Auth sign-up | Anyone | Pending-profile approval | No email verification (F-27); quota abuse (F-11) |
| A3 | `rent_public/{token}` | Anyone | 22–64 character random token, `allow get: if true` | Minimum-data review (F-31) |
| A4 | `users/{uid}/devices` | Any signed-in uid | Shape check | Unbounded writes by pending users (F-11) |
| A5 | Push sender web app | Anyone (URL at `happa.config.json:8`) | Project allowlist, `eventId` regex, global 60/min | Quota pressure (UrlFetch-limited on consumer accounts), push outage; owner-scope blast radius (F-02) |
| A6 | Hosting | Anyone | CSP without script `unsafe-inline`, SRI, HSTS | `style-src 'unsafe-inline'`; tests and spikes served (F-41) |
| A7 | APK WebView | Device user / navigation | `allowMixedContent:false`, debugging off | No CSP; `allowNavigation` wildcards `*.firebaseapp.com`, `*.googleapis.com`, `*.gstatic.com` (`capacitor.config.json:7-11`) (F-29) |
| A8 | CI/CD | Repo writers, dependencies, actions | Fork PRs get no secrets | Admin SDK key (role per repo docs; IAM verification pending), tag-pinned actions, `firebase-tools@latest`, no environments, unprotected `main` (F-04, F-12) |
| A9 | Backup artifacts | Any GitHub user (public repo) | AES-256-CBC + PBKDF2, one passphrase | No MAC; passphrase strength and escrow unknown (F-13) |
| A10 | Old project `aadhat-management` | Old credential holders | Manual disable step (#101) | Unverified (F-32) |
| A11 | Shared devices | Next user of the device | App lock (UI cover) | Cache survives logout (F-55) |

**Checked and sound.** No secrets in the repo. Fork PRs don't get secrets (`firebase-hosting-pull-request.yml:24`). APK hardening is in place. The SW never caches cross-origin or Firebase responses. Self-escalation of roles is blocked by the rules.

---

## 10. Performance Assessment

### 10.1 Payload and startup (measured by the lanes unless marked)

| Item | Raw | gz (est.) | Source |
|---|---|---|---|
| App JS `www/js/**` excluding tests (305 files) | 4.75 MB | 1.36 MB | PERF §1.1 (measured) |
| Eager static module graph from `main.js` (210 modules, depth ≤3, 19 modulepreload hints) | 2.38 MB | — | measured |
| Firebase compat 10.7.1 (app + auth + firestore, deferred) | 505 KB | 149 KB | `index.html:36-38` |
| i18n catalogue at startup: only the chosen language (`en.js` 267 KB default, or **`hi.js` 427 KB** for Hindi); the other loads at idle after the app is shown | 267 / **427 KB** | — | `i18n/index.js:15`; `main.js:72,803-805` |
| `css/app.css` | 312 KB | 65 KB | measured |
| **SW install / every deploy (353 files)** | **6.2 MB** | **~1.76 MB** | `service-worker.js:9,331,383-386` |
| `www/js/__tests__` (deployed, never loaded) | 3.4–3.5 MB | — | `firebase.json:8-13` |
| Lab FCP (4× CPU, no SW) | 784–816 ms | — | `docs/performance-budget.md` |
| `appShownMs`, 7 nightly runs 16–22 Nov (emulator, no network latency) | **2,058–3,680 ms** vs a 2.5 s budget | — | bench trend (measured) |
| `startupReads` | 1,559–1,741 (12–26 Nov; 1,741 at `ce2207f`) | — | bench trend |
| Serial cache answers for 14 listeners | ~2.4 s, of which 1.13 s for 939 retail `openDue` docs | — | `docs/startup-cached-first.md` |
| `historyLoadMs` / `historyReads` (all-time load) | 6.8–11.5 s / ~7.2k | — | bench trend |
| Reference-phone and real-network numbers | **unmeasured** (#59) | — | — |

### 10.2 Bottlenecks

| # | Bottleneck | Grows with | Impact | Finding |
|---|---|---|---|---|
| 1 | All old open dues are listened to and answered serially from the cache at every start | open dues (~1.2 ms/doc on 4× CPU) | Startup over budget; ~10 s at 10× dues (est.) | F-08 (and the read cost in F-01) |
| 2 | Unpaged, serial all-time history loads | total history | 7–12 s now, est. 70–120 s at 10×; memory | F-06 |
| 3 | Full precache re-download and forced reload on ~7–10 deploys/day | deploys × devices | ~1.76 MB gz per device per deploy (est. up to ~17 MB/day); a cold restart mid-session | F-05 |
| 4 | 2.4 MB of unminified eager JS plus the chosen language catalogue (427 KB if Hindi) parsed on low-end CPUs | code size | est. a few hundred ms of compile (unmeasured) | F-42 |
| 5 | The Outstanding page renders every due row and rebuilds on each change | open dues | Jank at ~14k rows (est.) | F-08 |
| 6 | Photo-of-weights decodes a full-resolution bitmap before downscaling | camera MP | ~190 MB bitmap for 48 MP (est.); OOM on 2–3 GB phones | F-47 |
| 7 | Offline cache capped at the default 40 MB | total docs | GC evictions defeat rebuild resume and heal, so reads rise | F-26 |

**Not bottlenecks (checked):**
- Hot-document writes.
- Index fan-out: 21 composite indexes plus `dev_` twins.
- Listener refresh: debounced at 150 ms, only the active tab re-renders (`realtime.js:105-175`).
- History list: paged at 50.
- Reports: they use `monthStats` and `rateStats`.
- PDF: native print.

### 10.3 How to validate

1. **Field:** add `deviceMemory`, long-task count and `navigator.storage.estimate()` to the existing TIP `AppStart` props (F-14). Record real `startupReads` per role.
2. **Reference phone:** a Chrome trace (V8.Compile / ParseLazy, long tasks) of a cold start on a 2–3 GB Android phone with a Fast-3G profile (#59).
3. **Bench:** `BENCH_YEARS` / `BENCH_ACTIVITY` already exist (`tests/bench/global-setup.js:4,15-16`; `dataset.js:36`); expose them as `bench.yml` inputs and add a weekly 10× run (report-only). Add heap, long-task and network throttling. Use realistic item counts (~45) and document sizes. Pin `firebase-tools` (F-48).
4. **Before and after each fix:** F-01/F-08 (dues digest) should drop `startupReads` by about 1,350 and `appShownMs` by about 1 s; verify both on the bench.

---

## 11. Infrastructure and DevOps Assessment

### 11.1 Topology and pipeline

```mermaid
flowchart LR
  subgraph GH["GitHub: DDancingDeath/bahi (public; main NOT protected)"]
    PR["PR branch"] --> CI["ci.yml: lint, tsc, Jest, rules tests"]
    PR --> E2E["e2e.yml: Playwright x3 shards, emulators"]
    PR --> PREV["PR preview on bahi-happa-dev"]
    PR -. "merge: NO required checks" .-> MAIN[("main")]
    MAIN --> PLAN["merge: deploy plan"]
    PLAN --> RULES["rules + indexes deploy<br/>retry, REST fallback, live verify"]
    RULES --> HOST["Jest only, then hosting deploy<br/>action-hosting-deploy@v0, BUILD_ID check"]
    PLAN --> HOST
    MAIN -- "parallel, not a gate" --> DEV["bahi-dev-deploy.yml"]
    TAG["tag v* / v*-rcN"] --> APK["android-release.yml<br/>signed APK, cert check"]
    APK -- "every RC marked latest" --> RELS["GitHub Releases"]
    CRON["cron"] --> BK["nightly backup: full read, AES, 60-day artifact"]
    CRON --> DRILL["monthly restore drill (emulator)"]
    CRON --> TIP["daily TIP to tip-auto issues"]
    CRON --> SMOKE["03:00 prod smoke (no alert)"]
  end
  subgraph PROD["bahi-happa (Spark)"]
    FS[("Firestore + dev_* collections")]
    HS["Hosting"]
  end
  subgraph DEVP["bahi-happa-dev (Spark)"]
    FSD[("Firestore")]
    HSD["Hosting + preview channels"]
  end
  GAS["Apps Script push sender<br/>hand-deployed (CI deploy is a no-op)"]
  RULES --> FS
  HOST --> HS
  DEV --> FSD
  DEV --> HSD
  PREV --> HSD
  BK -- "Admin SDK key (backup SA unset)" --> FS
  TIP --> FS
  GAS --> FS
  GAS --> FSD
  HS -- "SW skipWaiting + forced reload" --> PWA["PWA devices"]
  RELS -- "sideload, update banner" --> PHONES["APK devices"]
```

### 11.2 Workflow inventory (condensed; runs measured 14–26 Nov 2026)

| Workflow | Trigger | Purpose | Runs / fail | Main issue | Keep? |
|---|---|---|---|---|---|
| `ci.yml` | PR, push, nightly | Lint, typecheck, checks, Jest, rules tests, prod smoke | 380 / 65 | Not required; prod-smoke has no alert (`ci.yml:85-110`) | Keep; make required |
| `e2e.yml` | PR, nightly | Playwright, 3 shards, read budgets | 292 / 29 | Claims to be required; `retries:1`; `serviceWorkers:'block'` | Keep; make required |
| `firebase-hosting-merge.yml` | push `main` | **Prod deploy** | ~96 / 0 | Only Jest gates it (`:99-101`); `@v0` tag (`:111`); any hour | Keep; gate + schedule |
| `firestore-rules-deploy.yml` | called by merge | Rules + indexes with retry and REST fallback | (in merge) | `firebase-tools@latest` with the prod key; SA lacks Index Admin | Keep; pin; scope SA |
| `bahi-dev-deploy.yml` | push `main` | Dev project deploy | 41 / 0 | Parallel to prod, not a staging gate | Keep; make it a gate |
| `firebase-hosting-pull-request.yml` | PR | Jest + preview | 385 / 20 | Re-runs Jest; preview uses main's dev rules | Keep; `needs` CI |
| `android-release.yml` | tags, paths | Signed APK, verification, release | 132 / 6 | RCs marked `latest` (by design: the shop installs RCs) | Keep; channel file before prerelease RCs |
| `firestore-backup.yml` | nightly | Encrypted export | 13 / 0 | Admin-key fallback (`:68,81`); public artifacts; O(N) reads | Keep; see F-13 |
| `backup-restore-drill.yml` | monthly + PR | Emulator restore | 14 / 0 | Never times a real restore | Keep; add RTO timing |
| `bench.yml` | nightly | 3-year synthetic bench | 12 / 1 | One data size | Keep; add 10× |
| `migration-e2e.yml` | PR, nightly | Old-app → migrate → app | 288 / 7 | The migration finished 16 Nov | **Nightly/manual only** |
| `mutation.yml` | weekly | Stryker | 2 / 0 | Non-blocking | Keep; add a break threshold |
| `push-sender-deploy.yml` | paths | clasp deploy | 2 / 0 | **No-op**: secrets unset, so the live script drifts | Fix or delete |
| `tip-autobugs.yml` | daily | `tip-auto` issues | 12 / 0 | Admin-key fallback | Keep; read-only SA |
| `review-rules.yml` | PR | Regex rules | 279 / 0 | Separate workflow | Fold into CI |
| `plan-page.yml` | issues, daily | Roadmap issue | 58 / 0 (37 cancelled) | Not delivery | Optional |

**Volume.** About 160 runs/day. **$0** because the repo is public. An estimated **~US$250–300/month** if it were made private (estimate; job-minutes not measured).

### 11.3 Observability gaps

| Signal | What exists | Gap | Severity | Finding |
|---|---|---|---|---|
| Project read/write usage | In-app per-session meter, quota banner, CI read baselines; the Firebase console usage dashboard (Spark included) | Nobody records it; no automated project-wide alert (programmatic Cloud Monitoring alerting needs billing); "a normal day" never measured | P1 (part of F-01) | F-01 |
| Web JS errors | `error`/`unhandledrejection` → `telemetry`, viewed in Diagnostics | Error-type toasts and global error/rejection handlers are reported (`ui/ui-manager.js:399-402`; `main.js:388-415`); console-only errors are not; pre-sign-in errors stay in memory and are sent only if another error follows after sign-in; pull-only | P2 | F-14 |
| APK crashes | Crashlytics plugin on | Console enablement unconfirmed (#122 open); WebView renderer death/OOM invisible | P2 | F-14 |
| Business-flow health (TIP) | BillSave, payment, cash close, AppStart, SessionReads checks | Daily granularity; quota-blocked sessions may never report | P3 | F-14 |
| Uptime / synthetic | Prod smoke at 03:00 IST | Once a day; **no alert job**; no external probe | P2 | F-14 |
| Job liveness (backup, sweep, drill) | Alerts on failed runs | **No dead-man's switch** for "never ran" | P2 | F-14 |
| Push delivery | Stackdriver logs | No alert, no TIP check, no heartbeat | P3 | F-14 |
| Release adoption | `deviceLog`, per-version health | No "% of devices on version X", which is needed before raising `minClientVersion` | P3 | F-17 |
| Per-device unsynced age | Header pill on the device itself | The owner can't see stale devices | P2 | F-16 |
| Cost / budget | n/a on Spark | Needed on day one of Blaze | P3 → P1 on Blaze | F-01 |

---

## 12. Cost and Engineering Trade-offs

### 12.1 Cost model (estimates; Blaze list prices, region unverified)

**Prices:**
- Price basis: `bahi-happa` is **assumed** single-region asia-south1 (Mumbai), like its predecessor `happa-bfc07` (`docs/happa-go-live.md:8,51`); unverified (U9). Mumbai prices: reads ≈ US$0.035 per 100k, writes ≈ US$0.104 per 100k, storage ≈ US$0.10 per GiB-month (US$0.06/100k reads is the nam5 multi-region price). Hosting: 360 MB/day free, then ≈ US$0.15/GB. List prices; verify before deciding.
- The Spark free tier still applies on Blaze.

| Driver | 1× (year-3 bench) on Spark | 1× (year-3 bench) on Blaze | 10× devices only (Blaze) | 10× data only (Blaze) | 10× devices + data (Blaze) | 10 shops (one project each) |
|---|---|---|---|---|---|---|
| Reads/day (§5.2) | 29–74k: **58–150% of the cap** | same | ~200–650k | ~285–725k | ~2.0–6.4M (~0.36–0.98M with the dues digest) | Same as 1× per project |
| Read cost | $0 (outage when exceeded) | ≈ **US$0–0.3/mo** | ≈ **US$1.6–6/mo** | ≈ **US$2.5–7/mo** | ≈ **US$20–67/mo** (≈ US$3–10/mo with the digest) | per project as 1× |
| Writes | ~1k/day | free | ~10k/day, free | ~1k/day, free | ~10k/day, free | free |
| Storage | 50–100 MB | $0, within the 1 GiB free tier | $0 | 0.5–1 GiB: $0 within the 1 GiB free tier (≈US$0.10/GiB-month beyond it) | same | $0 |
| Hosting (web devices) | ~70 MB/day | free | ~700 MB/day; the excess over 360 MB/day free ≈ **US$1.5–2/mo** | free | ≈ US$1.5–2/mo | free |
| Backups | Free, but ~1 read per doc: ~17% of the quota at 8.3k docs, up to 30% at 15k; stops at 40k docs | Managed backups/PITR, priced on storage: cents | cents | cents to ~US$1 | cents to ~US$1 | per project |
| GitHub Actions | $0 (public) | $0 | $0 | $0 | $0 | $0; ops toil grows linearly |
| **Total (est.)** | **$0, and the risk is an outage** | **≈ US$0–1/month** | **≈ US$3–8/month** | **≈ US$2.5–7/month** | **≈ US$22–69/month** (≈ US$5–12 with the digest) | $0 × 10 + ops toil |
| Runaway listener bug (1,350-doc query/min × 5 devices × 10 h) | 6,750 reads/min: quota gone in ~7 min (~40 min for one device); outage | ≈ US$42/month until noticed | same | same | same | per project |
| Malicious denied-request flood at 100 req/s (App Check not enforced) | Outage, **if** denied requests bill a minimum read (unverified; anonymous requests short-circuit on `request.auth != null`, `firestore.rules:11`) | If billed: ≈ US$3/day (~US$90/mo). Budget alerts are delayed notifications, **not a cap** | same | same | same | per project |

All figures are estimates on the §5.2 assumptions. The 10× scenarios are year 3 with 120–400 cold opens/day for 10× devices and 12–40 for 1× devices. Combined growth is dominated by the open-dues term, which is why the digest matters more than the plan.

### 12.2 Spark vs Blaze trade-off

| | Stay on Spark | Move to Blaze + budget alerts |
|---|---|---|
| Cash cost | $0 guaranteed | ~US$0–1/mo at 1×; ~US$1.6–7/mo (reads) for 10× devices *or* 10× data; ~US$20–67/mo for both without the dues digest (§12.1; assumed asia-south1 pricing). **No guaranteed spending cap**: budget alerts only notify, and an automated shutdown (budget → Pub/Sub → disable billing or set the kill switch) is delayed and best-effort, and has its own availability consequences. The owner must accept the residual exposure |
| Failure mode | **Outage** (hard cap, shared by everyone, resets mid-day IST) | **Bill** (open-ended; mitigated, not bounded, by delayed alerts and an optional best-effort automated shutdown) |
| Unlocks (genuinely Blaze-gated) | — | Cloud Functions: push (F-02), checkpoint/digest maintenance (F-01, F-06), server finalisation of money values (F-28); Firestore PITR and managed backups/exports (F-13); budgets and programmatic usage alerting (F-14). *Not* Blaze-gated: custom claims (any trusted Admin SDK environment) and the console usage dashboard |
| Engineering | Keep and extend ~2.2k client lines of quota machinery (~2.8k with the ~575-line Apps Script sender); build the dues digest and monthly checkpoints on phones | Keep the guards as cost guards; *stop adding* quota machinery; optionally retire legacy scan / target-heal over time |
| Growth ceiling | 1× at ~year 3; 10× impossible | No quota ceiling at 10×. Cost grows with reads per open, so combined 10× growth still needs the dues digest |
| Principle conflict | — | Breaks D-016 and a PRD non-goal; needs an owner decision and a billing account |

**Recommendation.** Move to Blaze once usage is measured, with budget alerts at $5 and $20, the existing in-app kill switch kept, and optionally a best-effort automated shutdown. The owner must explicitly accept that none of these is a guaranteed cap. If the owner rejects Blaze, record that decision (D-0xx) together with its accepted growth ceiling, then do F-01 option 3 and F-06 first.

### 12.3 Complexity that exists only because of Spark

| Component | Lines (approx.) | Why it exists | On Blaze |
|---|---|---|---|
| `core/history-window.js` (recent window, extend-on-demand) | 630 | Avoid loading full history | Keep (still good for latency) |
| `core/stock-checkpoint.js` + `rebuild-progress.js` (shared checkpoint, lease, paged resumable rebuild) | 596 + 209 | Avoid each device replaying full history | Replace the *maintenance* with a scheduled or triggered Function; phones only read the checkpoint |
| `core/legacy-scan.js` | 318 | Client-run backfill without Admin SDK | Replace with a one-off Admin script, then delete (F-24) |
| `core/target-heal.js` | 192 | Cheap re-subscription that leans on SDK cache internals | Re-evaluate; likely simplify |
| `firestore-meter.js` (patches SDK prototypes) | 293 | Count reads per session on the client; Spark has a console usage dashboard but no programmatic alerting (the Cloud Monitoring API needs billing, `docs/read-budget.md`) | Keep as a cheap guard; add Cloud Monitoring alerts |
| Session read cap, `pauseBackgroundReads` kill switch, CI read baselines | — | Hard-cap protection | Keep as cost guards |
| Apps Script push sender + its deploy workflow | ~575 + workflow | No Functions | Replace with a Firestore-trigger Function |
| Backup cadence logic (weekly above 15k, none above 40k) | — | The read quota | Replace with managed backups |
| Rules-only server validation near the repo's rules size budget | 2,449 | No server code | Move heavy validation (bill finalisation) to a callable |

---

## 13. Missing Scenarios and Failure Analysis

This table merges the generic scenarios (G) with the app-specific ones (S) from the reliability lane, adding scenarios from the other lanes. Priority uses the scale in the header.

| # | Scenario | Current behavior | Acceptable? | What can fail | What to implement | Priority |
|---|---|---|---|---|---|---|
| 1 | **10× traffic** (devices, opens, data) | ~1,600 reads per cold open; backup and rebuilds read all history | **No** | Read quota exhausted daily: whole-shop outage | Measure; Blaze + budget; dues digest; monthly checkpoints (F-01, F-06) | P1 |
| 2 | **Read quota exhausted at 11:00 IST** | Quota banner; writes queue; nothing new loads on any device until ~13:30 IST; the 13:45 backup then eats into the new day | **No** | Hours of stale stock, dues and cash across devices | F-01; move backup off the shared quota (F-13) | P1 |
| 3 | **Anonymous push-sender flood** | 60/min global limit, no daily cap; each call = 1 UrlFetch + ≥1 read | **No** | Consumer account: UrlFetch (~20k/day) exhausted after ~20k extra reads, so push and sweep are dead for the day and the read quota is under pressure. Workspace (~100k/day): up to ~86k reads/day, enough alone to exhaust the read quota | Daily cap, lower per-minute cap, ID-token check (F-02); verify the account type (U19) | P2 (fix in Now) |
| 4 | **Non-owner phone offline 3+ days, then syncs a cash bill** | Rules refuse a non-owner cash bill whose `enteredAt` is older than 72 h (owners bypass `validBillCreate`); the SDK drops it; a toast appears only if the same session is alive | **No** | Bill lost on the server; receipt in the customer's hand; drawer short | Journal durable before release/print; reason-aware recovery (retry transient failures; expired or unauthorized bills go through an audited owner reconciliation that keeps the original business time); warn after 48 h (F-03) | P1 |
| 5 | **Bad commit pushed / red PR merged** | Hosting deploys to prod gated only by Jest; rules changes additionally pass the rules-test/deploy workflow | **No** | Live billing regression, including read-budget regressions | Ruleset with required lint, typecheck, Jest, rules tests and E2E; dev-deploy promotion gate (F-04) | P2 (fix in Now) |
| 6 | **Breaking rule/schema change while old clients have queued writes** | Rules deploy before Hosting; `clientVersion` gate; manual `minClientVersion` | Partly | Queued old-schema writes silently refused | F-03 journal; release-checklist step (F-17) | P2 |
| 7 | **SW update lands mid-bill** | New SW: `skipWaiting` → `controllerchange` → unconditional `location.reload()` (`sw-register.js:6-11`) | Partly | Half-typed bill reverts to its last auto-save; in-memory idempotency maps lost | Defer the reload while a bill is dirty or saving; "Update ready" chip (F-05) | P2 |
| 8 | **Precache fails for one file during an update on a flaky network** | Error swallowed; SW activates; old cache deleted | **No** | App won't boot offline until the network returns | Atomic `STATIC_ASSETS` install (F-05) | P2 |
| 9 | **First load after a deploy (old SW in control)** | `main.js?v=new` from the network; its imports come from the old cache | **No** | Mixed module graph: SyntaxError, blank app until reload | One versioning scheme; shell served from the SW cache (F-05) | P2 |
| 10 | **Cache stampede: ~7–10 deploys/day × every PWA device** | Full 353-file re-download each time | OK at 1×; no at 10× | Spark Hosting 360 MB/day exceeded; first loads fail | Batch releases; hashed precache (F-05) | P3 |
| 11 | **Stock rebuild keeps failing** (owner offline, `too-large`, killed) | Owner and manager devices do a full-history read every session; members use a stale checkpoint (window widened up to 92 days) unless none covers it. The TIP `StockCheckpoint` scenario fails, surfacing as a next-day `tip-auto` issue | **No** | Read storm, then quota exhaustion | Page the owner immediately on that existing failure; add a TIP event for the full-history fallback (F-07) | P2 |
| 12 | **Data grows past a workload-dependent size (est. ~30–40k docs)** | The weekly forced rebuild can repeatedly fail when daily read headroom, resume timing (24 h expiry, `staleCount` change) or cache retention is insufficient | **No** at growth | Stock repeatedly approximate or stale | Monthly checkpoints; longer resume validity; a simulated quota-reset/resume test (F-06) | P2 |
| 13 | **Backup job skipped / GitHub outage / artifacts expire** | Two bad nights open an issue; above 15k docs the issue flaps weekly; above 40k no backup | No at growth | RPO 7 days → unbounded; one copy | Count "skipped by design" as good; second copy; Blaze PITR (F-13) | P2 |
| 14 | **Full production restore needed** | Node Admin-SDK script (`tools/backup/restore-firestore.js`, 400-doc batches) bounded by the day's remaining write quota; elapsed time never measured | Partly | A bench-size (year-3) ~8.3k-doc backup fits in one run if quota remains (today's count unknown, U3); multi-day only for backups larger than the available daily write capacity | Timed restore into the dev project; Blaze managed restore (F-13) | P2 |
| 15 | **Restore abandoned halfway** | Per-document upsert; never deletes | Partly | Mix of old and new data | "Restore in progress" flag in `settings/app` that blocks apps (F-13) | P3 |
| 16 | **Backup export during writes** | Paginated; not point-in-time | Partly | Inconsistent pairs (bill vs audit) | Document it; PITR on Blaze (F-13) | P3 |
| 17 | **Apps Script quota exhausted / trigger dead / owner OAuth revoked** | `busy`/failed; logs only; no heartbeat | Partly | Owner misses due/payment alerts for days | Sweep writes `lastSweepAt`; an independently delivered stale-heartbeat alert (scheduled GitHub job or external dead-man's-switch ping, not only the Firestore-backed Health page) (F-14) | P2 |
| 18 | **Field errors on a device** | Uncaught errors and error toasts go to `telemetry` (pull); console-only errors are unreported; Crashlytics unconfirmed | No | Days to detect | Report console-only errors via one helper; prod-smoke alert; confirm Crashlytics (F-14) | P2 |
| 19 | **Web PWA storage evicted, or phone lost/stolen with unsynced writes** | No `storage.persist()`; the owner can't see per-device unsynced age | No | Silent loss of unsynced bills | Request persistent storage; report oldest-pending age in TIP (F-16) | P2 |
| 20 | **Bad APK release** | Every RC is marked `latest` and offered to all devices; each phone sideloads by hand; "latest" can be re-pointed at once; installed phones can't downgrade; manual `minClientVersion` | Partly | Breakage on phones that installed; fix-forward only | Document the re-point lever; version-adoption view; channel file (then prerelease RCs) (F-17) | P3 |
| 21 | **Insider member writes off a friend's due, or attributes a payment to someone else** | Allowed by the rules; UI shows write-off to anyone on Outstanding | No | Loss of receivables, detectable after the fact (append-only `payments[]`, anomaly scan) but not prevented, and attributable to a spoofed `recordedById` | Rules: write-off requires manager; `recordedById == auth.uid`; reason required (F-09) | P2 |
| 22 | **Member exports the whole ledger from the console** | `canReadRecord` → `true` for business collections | No | Customer list, purchase rates and dues exfiltrated; DPDP exposure | Label the switches display-only now; then design authorized query shapes (incl. `openDue`/`paidAt` history) and restricted projections, test them under member rules, and only then enforce (F-10) | P2 |
| 23 | **Scripted sign-ups write unbounded device docs, or spam denied reads** | Pending users can write `devices`; App Check monitor-only | No | Quota/storage DoS | Require approval; bound `kinds`; enforce App Check (F-11) | P2 |
| 24 | **Compromised dependency/action, or a malicious push to `main`** | Admin SDK key in CI; tag-pinned actions; `firebase-tools@latest` | No | Full data compromise | SHA pinning; scoped SAs; WIF; protected environment (F-12, F-04) | P2 |
| 25 | **Two phones edit the same bill's items** | Conflict check on payment signature only | No | Silent lost update of same-total edits (party name, date, same-total lines); total/split changes already conflict | Compare `editCount` too (F-21) | P3 |
| 26 | **Two users settle the same due** | Transaction re-reads the bill; append-only payments | Yes | — | — | — |
| 27 | **Timeout then retry** (bill, payment) | Client id + create-only; persisted payment intents; server re-read | Yes | Counter gaps (cosmetic) | Accept, or allocate the number inside the bill transaction (F-22) | P4 |
| 28 | **Late offline cash leg lands on a closed drawer day** | `arrayUnion` merges; close totals not recomputed | Partly | Stale close summary | Recompute and flag the close when a late entry arrives (F-35) | P3 |
| 29 | **Midnight rollover / phone not on IST / wrong clock offline** | Device-local day keys; no upper bound on `enteredAt` | Partly | Bills on the wrong day or in the future | Asia/Kolkata day helper; `enteredAt <= request.time + 1d` (F-33) | P3 |
| 30 | **A listener fails after startup** | `live.failed = true`; never resubscribed (`listeners.js:277,311`) | Partly | Stale figures all day | Resubscribe with backoff on non-permission errors (F-34) | P3 |
| 31 | **Party "Complete all due" with many open bills** | One transaction, capped at 100 bills by the callers with a "settle in parts" message (`outstanding.js:53,1288,1328`; `wholesale-sales.js:63,988`) | Probably | The 100-bill transaction could still hit request-size, duration or rules document-access limits (unbenchmarked) | Benchmark the existing 100 cap on the pinned SDK and rules limits; keep the cap. Chunking only with a resumable, idempotent partial-settle design (F-25) | P3 |
| 32 | **Index change deployed** | SA lacks Index Admin, so the job fails and Hosting is blocked; index build not awaited | Partly | Manual steps; `FAILED_PRECONDITION` during the build | Grant the role; poll until READY (F-44) | P3 |
| 33 | **Rules need a rollback while new clients are live** | No runbook | No | Recreates #196 (writes refused) | Layered rollback runbook; deploy-freeze switch (F-46) | P3 |
| 34 | **48 MP photo on a 2 GB phone** | Full-resolution decode | No | OOM / renderer kill mid-bill | Resize at decode (F-47) | P3 |
| 35 | **Shared browser after logout** | Cache and localStorage remain | Partly | Next user sees cached data | `clearPersistence()` on explicit logout (F-55) | P4 |
| 36 | **Owner's offline `set()` over a restored auto-save id** | Goes through the update rule: different content is refused (then an F-03 case); an identical copy passes and re-stamps `createdAt`, `billNumber`, `userId` and `enteredAt` | Mostly | Metadata drift on an identical bill | Fix `docs/project/ARCHITECTURE.md:275`; optionally make those fields immutable after create (F-57) | P4 |
| 37 | **Firestore regional outage** | Offline mode; transactions unavailable | Yes | No cross-device visibility for the duration | Nothing (single region fits) | P4 |
| 38 | **Printer drops mid-job** | Timeouts, reconnect, confirmed reprint | Yes | Partial receipt | — | — |
| 39 | **Rules deploy fails mid-pipeline** | Hosting skipped; `ops` issue; stale re-run refused | Yes | — | — | — |
| 40 | **Second shop onboarded** | ~6–8 manual edits (project, target, secrets, Apps Script `PROJECTS`, APK, download page) | Partly | Mis-targeted builds (guarded), drift | Scripted onboarding (F-39) | P3 |
| 41 | **Buggy or old client creates a due bill with `openDue` false or missing** | Accepted by the rules on create; hidden from other phones' Outstanding after it leaves the window, until the next full read repairs it (≤~7 days while an owner/manager device is active) | Partly | Delayed collection | One-way rule `!(d.payment.due > 0.0101) \|\| d.openDue == true`, outside the owner bypass (F-23) | P3 |

---

## 14. Findings Ranked by Severity

### 14.1 Summary of all consolidated findings

**Totals: P0 0 · P1 2 · P2 15 · P3 30 · P4 10 = 57 findings**, consolidated from 86 lane findings (ARCH 15, DATA 14, SEC 16, REL 12, OPS 16, PERF 13) plus lane scenario rows. Revised after an independent critic review (F-02 and F-04 moved from P1 to P2; F-23 raised to P2) and two verification rounds (round 1: F-21 back to P3, F-57 to P4, F-07/F-25/F-35 corrected; round 2: F-17, F-19 and F-23 to P3). The 2026-12-09 revalidation (§20) moved F-36 from P3 to P4 as a false positive.

"Immediate?" = Y means start within 0–2 weeks (§18 "Now").

| ID | Sev | Category | Component | Title | Immediate? |
|---|---|---|---|---|---|
| F-01 | **P1** | Availability / scale limit | Spark plan; `core/listeners.js` | Spark daily read quota is a single shared failure domain, and reads per open grow with unpaid history | Y |
| F-03 | **P1** | Reliability / data loss | `core/write-settle.js`, `repos/bill-save.js`, rules | Offline writes refused at replay vanish silently; receipts print before acknowledgement | Y (durable journal in Now) |
| F-02 | P2 | Availability / abuse | `push-sender/` | Anonymous push-sender endpoint, running as the owner, can add quota load and kill push (UrlFetch limit; account type unverified) | Y |
| F-04 | P2 | Deployment governance | GitHub settings, `firebase-hosting-merge.yml` | `main` is unprotected; Hosting deploys gated only by Jest; lint, typecheck, E2E and promotion checks not required | Y |
| F-05 | P2 | Deploy safety / offline | `service-worker.js`, `sw-register.js`, deploy cadence | Service-worker update: non-atomic install, mixed-version graph, forced reload mid-bill, full re-download | Y |
| F-06 | P2 | Scale limit | `core/stock-checkpoint.js`, `history-window.js`, backup | Full-history jobs are O(all data); weekly rebuild has a 24 h resume cliff | N |
| F-07 | P2 | Failure amplification | `core/stock.js` | A rebuild failure makes owner and manager devices read full history every session; failure surfaces only next day | Y |
| F-08 | P2 | Performance | `core/listeners.js`, `modules/outstanding.js` | Startup time and the Outstanding DOM grow with every open due | N |
| F-09 | P2 | AuthZ / financial integrity | `firestore.rules` payments path | Any member can write off any due; payment attribution is client-supplied | Y |
| F-10 | P2 | AuthZ / confidentiality | `firestore.rules` `canReadRecord` | Member read access is project-wide; role switches are display-only | Y (label) / N (enforce) |
| F-11 | P2 | Abuse / availability | Auth, `users/{uid}/devices`, App Check | Unapproved and anonymous identities can burn quota; App Check is monitor-only | Y (rules) |
| F-12 | P2 | Supply chain / secrets | `.github/workflows/*`, secrets | CI holds a long-lived Admin SDK key; tooling unpinned; no environments | Y |
| F-13 | P2 | Disaster recovery | `tools/backup/*`, backup workflows | Backup RPO degrades with growth; single copy in a public repo; restore never timed | Y (flapping, copy) |
| F-14 | P2 | Observability | telemetry, prod-smoke, push sender, TIP | No out-of-band alerting or heartbeats; console-only errors unreported | Y |
| F-15 | P2 | Data integrity | `utils/parties.js`, bills | Customers and suppliers have no stable id; dues keyed by free text | N (Next, X4) |
| F-16 | P2 | Reliability / data loss | `firebaseConfig.js`, sync status | Web storage not persistent; per-device unsynced work invisible to the owner | Y |
| F-18 | P2 | Environments / limits | `firebaseConfig.js`, `firestore.rules` | `dev_` mirror lives in prod; rules at 98.7% of the repo's source-size budget (compiled headroom unknown) | N |
| F-17 | P3 | Release | `android-release.yml`, update banner | APK releases go to every phone as "latest"; no staged channel; no downgrade | Y (document rollback lever, N14) |
| F-19 | P3 | Modularity / correctness | `modules/*` save paths | No use-case layer; bill-save orchestration assembled per page | N (Next, X8) |
| F-20 | P3 | State management | `utils/state.js` | Global mutable AppState written by both the data layer and the pages | N |
| F-21 | P3 | Concurrency defect | `repos/bill-edit.js` | Concurrent same-total edits (party name, date, same-total lines): last writer silently wins | Y (client fix) |
| F-22 | P3 | Data integrity | `repos/counters.js`, `utils/helpers.js` | Bill numbers not allocated atomically with the bill; device-local date | N (Y if GST) |
| F-23 | P3 | Data integrity | rules, `core/history-window.js` | `openDue` client-computed and only partly rule-checked; repaired by the next full read (≤~7 days) | N (Next, X14) |
| F-24 | P3 | Schema evolution | money readers, legacy scan | No per-document schema version; legacy-shape tolerance everywhere | N |
| F-25 | P3 | Platform limits | `repos/bill-payments.js`, indexes | Bulk settle capped at 100 bills by callers but not benchmarked; repo function uncapped; no `fieldOverrides` on large maps | N |
| F-26 | P3 | Client storage | `firebaseConfig.js` | Offline cache size unmanaged (40 MB default) | N |
| F-27 | P3 | AuthN | `canCreateProfile`, auth UI | Self-registration with unverified email can impersonate in the approval queue | N |
| F-28 | P3 | Data integrity | rules `validBillCreate`, `cashCloseOk` | Client trusted for computed money values | N |
| F-29 | P3 | Mobile | `capacitor.config.json` | `allowNavigation` wildcards cover attacker-hostable origins; APK has no CSP | N |
| F-30 | P3 | Audit | `auditLogs`, rules `:1785` | Audit trail client-authored and deletable; owners bypass bill validation | N |
| F-31 | P3 | Privacy / compliance | whole system | No DPDP Act notice, retention schedule or breach procedure | N |
| F-32 | P3 (P2 if live) | Identity lifecycle | old project `aadhat-management` | Shared write-capable login in the old project is unverified (#101) | Y (one console check) |
| F-33 | P3 | Clock / consistency | `utils/helpers.js`, rules | Day keys from device clock and timezone; no upper bound on bill time | N |
| F-34 | P3 | Fault tolerance | `core/listeners.js` | Listeners that fail after startup are never resubscribed | N |
| F-35 | P3 | Consistency | cash days | Close-time drawer figures shown by design; AC6 mismatch check covers only today's session | N |
| F-37 | P3 | Layering | `firebase/*`, `utils/*` | Import direction unchecked: several upward edges, 3 cycles; `utils/` exempt by folder | N |
| F-38 | P3 | Tech currency | `www/vendor/firebase` | Firebase SDK pinned at 10.7.1 compat, workarounds coupled to internals | N |
| F-39 | P3 | Multi-tenancy ops | targets, push sender, workflows | Project-per-shop is implicit; onboarding manual and hard-coded | N |
| F-40 | P3 | Documentation | `docs/*`, `AGENTS.md`, `README.md` | Architecture, performance and agent docs have drifted from the code | Y |
| F-41 | P3 | Build hygiene | `firebase.json`, Capacitor, cache bump | No stamp step; tests and spikes ship to Hosting and APK; manual three-place cache bump | Y (ignore list) |
| F-42 | P3 | Performance | `main.js` graph, i18n | 2.4 MB unminified eager JS; main pages not code-split | N |
| F-43 | P3 | Testing | Stryker, Jest, Playwright | Money-critical modules have the weakest mutation scores; gates not enforced | N |
| F-44 | P3 | Deploy | `firestore-rules-deploy.yml` | Index deploys not sequenced to READY; CI SA reportedly lacks Index Admin (U16) | N |
| F-45 | P3 | CI | `.github/workflows/*` | CI sprawl; push-sender deploy is a no-op, so the live script drifts | N |
| F-46 | P3 | Rollback | release checklist | Rollback runbooks asymmetric; no deploy-freeze switch | N |
| F-47 | P3 | Memory | `modules/photo-weights.js` | Photo-of-weights decodes the full-resolution image first | N |
| F-48 | P3 | Validation gap | `tests/bench/*` | Bench covers one data size on a co-located emulator; no 10×, memory or network | Y |
| F-36 | P4 | Coupling | `modules/billing.js`, `main.js` | Dead, typeof-guarded `window.app.finance` calls and sideways page-to-page `window.app` calls (registry test exists) | N |
| F-49 | P4 | Interface design | `firestore-service.js` | Wide mixin facade (~198 methods), silent key-override risk | N |
| F-50 | P4 | Process | `AGENTS.md`, docs | Process and documentation weight out of proportion | N |
| F-51 | P4 | Dead code | `repos/cash-days.js` | Unused whole-collection read and whole-document overwrite APIs | N |
| F-52 | P4 | Preference | `utils/money.js` | Money as JS float rupees with `round2` (acceptable) | N |
| F-53 | P4 | Future | ledger collections | No retention or close-of-books for ledger data | N |
| F-54 | P4 | Integrity | rules `billUpdateAs` | `billNumber` changes within the edit window without an edit record | N |
| F-55 | P4 | Device security | `firebaseConfig.js`, auth | Firestore cache and localStorage survive logout | N |
| F-56 | P4 | Reliability | `push-sender/Core.js` | Push delivery is at-most-once | N |
| F-57 | P4 | Concurrency (documented) | `repos/bill-save.js` | Owner's queued `set()` of an identical restored copy re-stamps `createdAt`/`billNumber`/`userId`/`enteredAt`; different content is refused | Y (doc fix) |

### 14.2 Severity reconciliation (where lanes disagreed)

| Topic | Lane severities | Chosen | Justification |
|---|---|---|---|
| Push-sender endpoint | REL-2 P1, SEC-7 P3, OPS-2 P1 (part) | **P2** (F-02); fix stays in Now | Verified: each anonymous `doPost` runs a UrlFetch `runQuery` (`Core.js:425-427`), and 60/min × 1,440 ≈ 86k calls/day. The sender account is documented as a consumer Gmail account (`docs/notifications.md:131-132,196`), so UrlFetchApp allows ~20k calls/day. The flood self-limits at ~20k extra reads: push and the sweep die for the day (the sweep can also skip on the busy script lock) and the quota is under pressure, but whole-shop exhaustion is not proven by the endpoint alone. Confirm the account is still current (U19). SEC-7's owner-scope concern is folded in. |
| Spark quota | DATA-1 P1, PERF-1 P1, REL-3 P1, OPS-2 P1, ARCH-5 P2 | **P1** (F-01) | It has already happened once in the old app's project (21 Oct 2026, `docs/read-budget.md:9-12`), and the estimates reach the cap at 1× within about 3 years. This is an architectural risk, not a defect today. |
| `main` unprotected | OPS-1 P1 | **P2** (F-04); branch protection stays in Now | Verified with `gh api …/branches/main` (`protected: false`). It is a governance risk, not a demonstrated incident: Hosting still runs Jest, and rules changes go through the rules-test/deploy workflow (`firebase-hosting-merge.yml:64-71`). The missing gates are lint, typecheck, E2E and promotion. |
| SW update path | ARCH-11 P2, REL-5 P2, OPS-3 P2, PERF-4 P2, REL-7 P3, OPS-16 P4 | **P2** (F-05) | One root cause: the update strategy. Impact is per device and recoverable, so P2. The bandwidth aspect (P3/P4 alone) is folded in. |
| `dev_` in prod / rules size | ARCH-9 P3, OPS-4 P2, OPS-5 P2, SEC-15 P4, SEC-16 P3, DATA-5 P3 | **P2** (F-18) | Driven by rules size headroom (98.7% of the repo's own conservative source-size budget; compiled headroom unknown; historical compile timeouts around 159 KB) and quota sharing. The security aspect alone would be P4. The "no staging promotion" part of OPS-4 moves to F-04. |
| Full-history jobs | DATA-2 P2, PERF-2 P2 (P1 at 3–4×) | **P2** (F-06) | A scale limit, not yet reached. It escalates to P1 if production docs exceed ~20k before it is fixed. |
| Use-case layer / APK rollout | ARCH-1 P2, OPS-9 P2 | **P3** (F-19, F-17; lowered in round 2) | F-19: the wholesale difference is intentional scope, so there is no evidenced drift. F-17: installs are manual sideloads, "latest" can be re-pointed at once (`gh release edit <prev> --latest`), so the blast radius is limited to phones that installed. |
| AppState | ARCH-2 P2 | **P3** (F-20) | **Downgraded.** No defect is evidenced; this is a maintainability risk. F-19 (the per-page save orchestration) covers the related modularity risk at P3. |
| Old-project login | SEC-11 P2 if live, else P4 | **P3** with a one-step immediate check (F-32) | Can't be verified from code. Escalate to P2 if the old project still holds live PII. |
| Bill numbering | DATA-7 P3 (P1 if GST) | **P3**, P2 if GST serials apply (F-22) | GST applicability is unknown (§19). CGST Rule 46(b) allows multiple series, so a compliant per-device offline series fixes it. P2 rather than P1. |
| Edit concurrency | REL G4 "optimistic `editCount` concurrency, acceptable"; DATA-6 P3 defect | **P3 defect** (F-21; briefly raised to P2, then lowered after verification) | `paymentSignature` includes `payment.total`, due, cash and online (`core/records.js:64-73`), so total- or split-changing edits already conflict. Only same-total, same-split edits (party name, date, line swaps) are lost: `nextEditNumber(stored)` (`bill-edit.js:58`) lets the stale editor pass the `editCount+1` rule. REL's "optimistic `editCount`" claim is still overstated. |
| Observability | OPS-8 P2, REL-9 P2, OPS §3 "usage metric P1" | **P2** (F-14); the usage-metric gap goes into F-01 | Unrecorded, unalerted project usage is inseparable from the quota risk. (A console dashboard exists on Spark; automated alerting does not.) |
| Derived `openDue` key | DATA-8 P3 | **P3** (F-23; briefly P2, lowered in round 2) | Any fresh full-history read repairs a mismatched `openDue` (`history-window.js:397` → `legacy-scan.js:99-104`), so a due is hidden for at most ~7 days while an owner/manager device is active. |
| Owner offline overwrite | REL S8 "accept" (P4) | **P4** (F-57; briefly raised to P2, then corrected after verification) | A `set()` on an existing bill goes through the update rule `billUpdateAs` (`firestore.rules:1814-1819`), not the create bypass (`:1785`). Different content is refused for owners too (`:259-273`; `rules-tests/test.js:490,612-615`). Only an identical copy passes, re-stamping metadata. `docs/project/ARCHITECTURE.md:275` (c) contradicts the rules tests. |
| Cost efficiency score | OPS 4/5 | **3/5** (§17) | $0 cash is bought with an availability cliff and ~2.2k client lines of quota machinery (~2.8k with the ~575-line Apps Script sender; ARCH-5). |

### 14.3 Detailed P1 findings

#### F-01: The Spark daily read quota is a single shared failure domain, and reads per open grow with unpaid history

- **Finding ID:** F-01
- **Severity:** P1
- **Type:** Architectural risk / scale limit (not a defect today; it already happened once, in the old app's project)
- **Sources:** DATA-1, PERF-1, REL-3, OPS-2 (capacity and usage-visibility parts), ARCH-5; scenarios G1, S7; OPS §3 usage-metric gap
- **Category:** Availability / scalability / cost
- **Affected component:** Firebase plan (D-016); `www/js/firebase/core/listeners.js`; `tools/backup`; `core/stock-checkpoint.js`
- **Current design:**
  - One Spark project per shop allows **50k reads/day for everything**: every device's listeners, the nightly full backup, weekly rebuilds, TIP, the push sweep and rules `get()`s.
  - Every app start listens to the recent window *plus* `openDue == true && timestamp < liveFrom` on all three bill collections, so every unpaid bill ever made is on every phone.
  - A cold reopen (more than ~30 min since the last listen) re-bills every result set.
  - In-app guards exist: a per-session meter, a session cap, the `pauseBackgroundReads` kill switch and CI read baselines.
  - The Firebase console has a usage dashboard on Spark, but nobody records it. Automated project-wide alerting (programmatic Cloud Monitoring) needs billing.
- **Problem:**
  - Old open dues (D) only grow: there is no archive and write-off is manual.
  - Measured on the 3-year bench: ≈1,559–1,741 reads per cold open, ≈1,350 of them D. That allows ~30 cold opens/day per project before any other reads.
  - Estimated 1× use at year 3 is 29–74k reads/day (58–150% of the cap). No 10× scenario fits (§5.2).
  - "A normal day's reads" has never been measured.
  - Exhaustion stops new reads for **every device** until midnight Pacific (12:30/13:30 IST, likely mid-shop-day, U33).
- **Evidence:**
  - `www/js/firebase/core/listeners.js:394-396` (unbounded `openDue` query; verified) and `:372-374` (window query).
  - `docs/read-budget.md` ("What one app start reads"; "What happened on 2026-10-21"; "Still to measure").
  - `docs/project/DECISIONS.md:153-159` (D-016); `docs/project/MEMORY.md:18`.
  - `tools/backup/backup-lib.js:171-190` (the backup's own quota guard; verified).
  - Bench trend `startupReads` 1,559–1,741 (12–26 Nov; 1,741 at `ce2207f`).
- **Why problematic:** This is the most likely real outage. During it, bills queue offline but cross-device stock, dues and cash diverge for hours. Nobody watches usage, so the first warning is the outage. The risk grows every year with no code change.
- **Impact:** A whole-shop partial outage (stale or blank data) on busy days. It becomes routine by year 3–5 at 1×, and it is a hard ceiling on growth.
- **Recommended solution:**
  1. **Measure now:** read the console usage dashboard for 2–4 weeks; record cold opens/day per role (TIP `SessionReads`).
  2. **Decide on Blaze** with budget alerts ($5, $20). Estimated read cost (§5.2, §12.1):
     - ≈US$0–1/month at 1×;
     - ≈US$1.6–7/month for 10× devices *or* 10× data;
     - ≈US$20–67/month for both together without step 3 (assumed asia-south1 read price ≈US$0.035 per 100k; region unverified, U9).

     Blaze has **no guaranteed spending cap**. Alerts are delayed notifications. An automated shutdown (budget → Pub/Sub → disable billing or set the existing kill switch) is a delayed, best-effort mitigation that itself causes an outage when it fires. The owner must accept the residual exposure. Keep the meter, caps and kill switch as cost guards.
  3. **Reduce D regardless** (it is also a latency issue, F-08): an **open-dues digest**, one document per bill collection (or per party once F-15 lands), holding `{billId: [partyKey, due, date, number]}`. It needs **two protocols**:
     - **Online saves and payments** update the digest atomically in the same transaction as the bill or payment. Payments are already online-only transactions; online bill creates already use a create-only transaction.
     - **Offline bill creates** keep the existing durable queued `set()` and device-scoped receipt numbers (`utils/helpers.js:328-341`, `repos/bill-save.js:217-237`). They are **not** made to depend on a transaction. After sync, the bill is folded into the digest **idempotently**, keyed by bill id, by the first online device that sees it (from the journal, F-03) or by a periodic sweep comparing recent bills against the digest.
     - The oracle audit compares the digest with Σ open bills, and the digest is rebuildable from bills.
     - **Shard it.** A single document with ~1,350 entries is ~100 KB, so at ~10× data it would pass the 1 MiB document limit. Shard per party or per month, and validate digest writes in the rules (mind the F-18 budget).
     - Online digest updates for wholesale first need its create-only transactional save (F-19, X8).

     Phones then read a handful of documents instead of D bills, and fetch a bill only when it is opened.
  4. Move the backup off the shared quota (Blaze managed backups, F-13) and make full-history jobs cheaper (monthly checkpoints, F-06).
- **Alternatives:**
  - Stay on Spark and do only step 3, plus "close of books" archiving (F-53). This delays the cliff but doesn't remove it.
  - Firestore `count()`/`sum()` aggregation queries for totals: not available in the compat SDK 10.7.1, so they need the modular SDK (F-38); the Outstanding list still needs rows.
  - Write off dues older than N years into an opening balance per party.
- **Complexity:** S (measure, plan switch) / M (dues digest with both protocols)
- **Immediate action required:** **Yes**: measure, plus an owner decision record (D-0xx).

#### F-03: Offline writes refused at replay vanish silently; receipts print before acknowledgement

- **Finding ID:** F-03
- **Severity:** P1
- **Type:** Defect (data-loss path)
- **Sources:** REL-1, REL-8; scenarios S1, S2, G5
- **Category:** Reliability / data loss
- **Affected component:** `www/js/firebase/core/write-settle.js`, `repos/bill-save.js`, `ui/sync-status.js`, `modules/retail-sale.js` (and purchase, wholesale), `firestore.rules` `validBillCreate`
- **Current design:**
  - A save is "released" (the UI moves on, the receipt prints) once the SDK has stored the write locally.
  - If the server later refuses the write, the only reaction is `console.error` plus a toast, and only within the same JS session.
  - Idempotency and attempt state live in in-memory Maps.
  - The SDK drops a refused mutation and reverts the cache.
- **Problem:** Three concrete triggers make a queued write fail at replay:
  - (a) A **non-owner's cash bill whose `enteredAt` is more than 72 h old** when it replays (`firestore.rules:285-290`). Owners bypass `validBillCreate` entirely (`firestore.rules:1782-1785`), so this trigger applies to members and managers only.
  - (b) Rules or `clientVersion` tightened after the write was queued (an old APK).
  - (c) The user was disabled or had their role changed while offline.

  If the app restarted in between, nobody is told. The receipt is already printed at `onWriteIssued`.
- **Evidence (verified):**
  - `write-settle.js:78-97` (post-release error → `console.error` + toast only).
  - `firestore.rules:285-290` (`d.enteredAt >= now - 259200000` for cash bills) and `:1782-1785` (`isOwnerIn(...) || validBillCreate(...)`).
  - `modules/retail-sale.js:842` (`onWriteIssued: (sale) => { printPromise = PrinterService.printBill(...) }`); `purchase.js:642`; `wholesale-sales.js:853`.
  - `bill-save.js:26-49` (in-memory state).
  - `sync-status.js:369-380` (a refusal is counted as "done").
  - No outbox or journal anywhere in `www/js` (REL lane grep).
- **Why problematic:** This is a cash business whose core promise is offline-first billing. A refused replay means a bill that the customer holds and the drawer counted does not exist on the server, and there is no trace.
- **Impact:** Lost revenue records, a cash drawer that won't reconcile, and disputes with no evidence. Low frequency, high severity, invisible.
- **Recommended solution:**
  1. **Durable local journal, written first.** On every new-bill save, persist `{coll, id, billNumber, total, enteredAt, savedAt, json}` to IndexedDB **before** the form is released or the receipt printed. If the journal write fails, do not release the form or print, and say why.
  2. **Reconcile.** On each online start, after `waitForPendingWrites`, do one `get({source:'server'})` per journal entry (a few reads). Drop the confirmed entries.
  3. **Reason-aware recovery** for the missing ones, never a blind re-save:
     - *Transient failures* (network, quota, `unavailable`): retry automatically with backoff, reusing the same id.
     - *Expired or unauthorized* bills (the 72 h cash rule, a tightened rule, a disabled user): route them to an explicit, **audited owner reconciliation** queue. The owner reviews each bill and accepts it with its **original business time** (`enteredAt`, `timestamp`, original number). The acceptance is recorded with an audit entry and reason, or the bill is rejected.
     - Send a TIP failure and show "N bills didn't reach the server" on the device and on the owner's Health page.
  4. Warn after **48 h offline** that cash bills must sync within 3 days (preferred). Relaxing the 72 h rule to the configured edit window is possible, but it changes `rules-tests/test.js:799` and weakens the back-dating guard.
  5. Optionally mark receipts "saved on phone" while the write is unacknowledged.
  6. Release checklist: before tightening a rule, check whether clients may hold queued old-schema writes.
- **Alternatives:** Drop the 72 h rule (doesn't cover b or c). Rely on TIP `Sync not_flushed` (fires only while the session is alive).
- **Complexity:** M (journal + transient retry: S–M; owner reconciliation UI and audit: M)
- **Immediate action required:** **Yes**. The durable journal and its pre-release write are in roadmap "Now" (N19); the owner reconciliation flow follows in "Next".

### 14.4 Detailed P2 findings

#### F-02: Anonymous push-sender endpoint, running as the owner, can add quota load and kill push

- **Finding ID:** F-02
- **Severity:** P2 (the sender account is documented as consumer Gmail, so the ~20k/day UrlFetch limit applies); the fix stays in "Now"
- **Type:** Architectural risk (abuse path)
- **Sources:** REL-2, SEC-7, OPS-2 (push part), ARCH-15; scenarios G8, S6
- **Category:** Availability / abuse / least privilege
- **Affected component:** `push-sender/Main.js`, `push-sender/Core.js`, `push-sender/appsscript.json`
- **Current design:**
  - An Apps Script web app with `access: ANYONE_ANONYMOUS` and `executeAs: USER_DEPLOYING` (the owner's personal account), holding the `datastore` and `firebase.messaging` scopes.
  - `doPost({project, eventId})` validates the project against a hard-coded allowlist and the `eventId` against `/^[\w-]{1,120}$/`, then dedupes per `eventId` for 10 min.
  - A **global** 60 calls/min counter in `CacheService` (non-atomic), with no daily cap.
  - It then runs `runQuery(notifications where eventKey == eventId)` through `UrlFetchApp` REST with the owner's OAuth token, which bypasses the rules.
  - The URL is public in the repo and the bundle.
- **Problem:**
  - Any random `eventId` passes validation. Each accepted call costs one UrlFetch and at least one billed Firestore read, even with zero results.
  - 60/min × 1,440 ≈ 86,400 calls/day are allowed by the script's own limiter.
  - Apps Script's **UrlFetchApp daily quota** caps this first: ~20,000 calls/day for consumer (gmail.com) accounts, ~100,000/day for Google Workspace. The account is documented as consumer Gmail `aadhat2025@gmail.com` (`docs/notifications.md:131-132,196`); confirm it is still current (U19).
    - **Consumer:** the flood stops after ~20k calls, which is ~20k extra reads (40% of the quota, on top of a 29–74k normal day, §5.2). UrlFetch is exhausted, so **push and the 5-min sweep are dead for the rest of the day**.
    - **If it were Workspace** (not the documented case): up to ~86k reads/day, which alone would exceed the 50k read quota.
  - `doPost` holds the global script lock (`Main.js:77-78`). The sweep gives up if it can't get the lock within 1 s (`Main.js:95-96`), so a flood can make sweeps skip even before UrlFetch runs out.
  - The `datastore` scope covers every Firestore database the owner can reach, so any bug or code change in the script runs with owner-level data access. The CI deploy is a no-op, so the live script may differ from the repo (F-45).
  - If the owner's account loses access or revokes the grant, pushes stop silently (bus factor).
- **Evidence (verified):**
  - `push-sender/appsscript.json` (`ANYONE_ANONYMOUS`, `USER_DEPLOYING`, `datastore` scope).
  - `push-sender/Main.js:12` (`CALLS_PER_MINUTE = 60`), `:53-87` (`doPost`: dedupe, minute counter, lock, `handleEvent`).
  - `push-sender/Core.js:9` (`PROJECTS`), `:12` (`EVENT_RE`), `:308-334` (`eventQuery`/`runQuery` via `req` → UrlFetch), `:425-427` (`handleEvent` → `runQuery`).
  - `happa.config.json:8` (`pushUrl`).
  - Apps Script quotas (Google documentation; UrlFetch calls/day by account type).
- **Why problematic:** An unauthenticated caller with nothing but the public repo can silence push for a day, and depending on account type and normal load, contribute to or cause a whole-shop read outage.
- **Impact:**
  - Certain: a push outage for the day.
  - Plausible: quota exhaustion (Workspace account, or a heavy normal day on a consumer account).
  - If the script is ever compromised, the blast radius is the owner's whole Firestore estate.
- **Severity rationale:** P1 would require a whole-shop outage to follow from the endpoint alone. With the documented consumer account, the flood self-limits at ~20k reads/day, so it is P2. It stays in "Now" because the fix is S and the push outage is certain.
- **Recommended solution (S first):**
  1. Add a **daily cap** in `PropertiesService` well below the UrlFetch quota (e.g. 1,500/day). Above it, return `busy` and let the sweep deliver.
  2. Lower `CALLS_PER_MINUTE` to ~15.
  3. **Require the caller's Firebase ID token**, but keep the daily and per-minute caps **before** any token check. Verifying through `accounts:lookup` itself spends a UrlFetch, and Apps Script has no built-in RS256 verification. Cache verified uids (`CacheService`) to avoid repeat lookups, then rate-limit per uid.
  4. Move projects to Script Properties and run the script as a **dedicated account** with IAM access only to the two projects.
  5. Make the sweep write a heartbeat with an independent stale alert (F-14).
  6. **On Blaze:** replace the sender with a Firestore-trigger Cloud Function, which removes the public endpoint entirely.
- **Alternatives:** Drop `doPost` and rely on the 5-min sweep only (5 min latency, no exposure). A Cloudflare Worker with per-IP limits and a service account.
- **Complexity:** S (caps) / M (token verification, dedicated account)
- **Immediate action required:** **Yes** (caps this week; verify the account type).

#### F-04: `main` is unprotected; Hosting deploys gated only by Jest; lint, typecheck, E2E and promotion checks not required

- **Finding ID:** F-04
- **Severity:** P2 (branch protection remains a "Now" item)
- **Type:** Architectural risk (governance)
- **Sources:** OPS-1, OPS-4 (promotion part); D19
- **Category:** Deployment safety / CI governance
- **Affected component:** GitHub repo settings; `.github/workflows/firebase-hosting-merge.yml`, `firestore-rules-deploy.yml`, `bahi-dev-deploy.yml`, `ci.yml`, `e2e.yml`
- **Current design:**
  - Every push to `main` runs `firebase-hosting-merge.yml`:
    - A `plan` job decides whether rules or indexes changed.
    - If they did, the reusable `firestore-rules-deploy.yml` runs **its own rules tests** (Firestore emulator) before deploying rules and indexes (`firebase-hosting-merge.yml:64-71`; `firestore-rules-deploy.yml:82-84`).
    - The Hosting job then runs only `npm ci` + `npm test` (Jest) and deploys with `action-hosting-deploy@v0` (`firebase-hosting-merge.yml:96-114`).
  - The dev project deploys **in parallel** from the same push, not as a gate.
  - `e2e.yml` says it is a "required check".
  - One admin plus AI agents push branches; ~7–10 prod deploys/day.
- **Problem:** No branch protection, rulesets, required status checks or environments exist. The gates that **do not** block a Hosting deploy are:
  - **lint** and **typecheck** (`ci.yml` job "Lint, Jest, release checks": `npm run lint`, `npm run typecheck`, `check:sw`, `check:release`, `check:html-escape`, `check:rules-size`, cache-bump);
  - **E2E** (`e2e.yml`, including the read budgets);
  - **rules tests for non-rules merges** (`ci.yml` "Firestore rules tests"). Rules-changing merges are covered by the rules-deploy workflow;
  - a **promotion check**: dev deploy plus smoke on `bahi-happa-dev` before prod.

  A red PR, or a direct push by a human or an agent, can reach the live billing app within minutes as long as Jest passes. That includes read-budget regressions, which on Spark can exhaust the day's quota (F-01).
- **Evidence:**
  - `gh api repos/DDancingDeath/bahi/branches/main` → `protected: false`, and rulesets `[]` (re-verified for this report).
  - `firebase-hosting-merge.yml:64-71` (rules via the reusable workflow), `:96-114` (Hosting: Jest only, then deploy) (verified).
  - `firestore-rules-deploy.yml:82-84` (rules tests before deploy).
  - `ci.yml:25-66` (lint, typecheck, checks, Jest); `e2e.yml:4-8`.
  - Run 45005235443: E2E failed on `main` (page over read budget). All ~96 prod deploy runs in the window succeeded.
  - Run 45013412613: CI Jest failed on `fbfdd90` while the prod deploy of the same SHA passed (flaky).
  - `bahi-dev-deploy.yml:12-17` (parallel).
- **Why problematic:** Most of the project's strongest asset, its test suite, does not protect production Hosting.
- **Impact:** Production regressions in money paths and read budgets; fleet-wide exposure through forced SW reloads (F-05).
- **Severity rationale:** A governance gap rather than a demonstrated production incident. Jest and (for rules) the rules tests do gate deploys. Hence P2, with a "Now" fix because it is S.
- **Recommended solution:**
  1. Add a **ruleset on `main`**: require PRs and the status checks `Lint, Jest, release checks`, `Firestore rules tests` and `Playwright E2E (emulators)`; block force-push. Consider a merge queue.
  2. Put prod deploy secrets in a `production` **Environment** restricted to `main` (F-12).
  3. Make the prod Hosting job `needs:` the dev deploy plus a smoke run against `bahi-happa-dev` (a real promotion gate).
  4. Optionally run prod Hosting on a **release train** after shop hours (F-05), keeping `workflow_dispatch` for hotfixes.
- **Alternatives:** A `workflow_run` dependency on CI success. Calling CI as a reusable workflow from the deploy.
- **Complexity:** S
- **Immediate action required:** **Yes** (ruleset)

#### F-05: Service-worker update path: non-atomic install, mixed-version graph, forced reload mid-bill, full re-download

- **Finding ID:** F-05
- **Severity:** P2
- **Type:** Defect risk + scale limit (bandwidth)
- **Sources:** ARCH-11, REL-5, OPS-3, PERF-4, REL-7, OPS-16; scenarios S9, G9; D20
- **Category:** Deploy safety / offline reliability / performance
- **Affected component:** `www/service-worker.js`, `www/js/boot/sw-register.js`, `www/index.html`, `firebase-hosting-merge.yml` cadence
- **Current design:**
  - Every deploy bumps `CACHE_NAME` (`happa-v780`).
  - On install, the SW precaches all 353 files one by one with `cache:'reload'`, **swallows per-file failures**, then calls `skipWaiting()`.
  - On activate, it deletes every other cache and claims the clients.
  - The page posts `SKIP_WAITING` as soon as a new worker is installed, and on `controllerchange` it calls `window.location.reload()` **unconditionally**.
  - `index.html` is network-first and references `main.js?v=<build>`. Nested modules are cache-first by exact URL with no version.
  - Prod deploys on every merge (~7–10/day; ~51 of 96 prod deploy runs, 14–24 Nov, started 09:00–21:59 IST, assumed shop hours, U33).
- **Problem:**
  1. **Incomplete cache.** A failed core module still activates the new version, which deletes the last complete cache. The next offline start 404s on that module and the app won't boot.
  2. **Mixed module graph.** On the first load after a deploy, `main.js?v=new` comes from the network while its imports come from the old precache. A new export missing from an old module throws, giving a blank app.
  3. **Forced reload mid-bill.** `controllerchange` reloads unconditionally. A `beforeunload` guard exists (`main.js:425-430`, `billInProgress`; `billing.js:2284`; `wholesale-sales.js:1264`). When a bill has lines, the browser shows "Leave site?": confirming can lose a bill that isn't auto-saved (purchase and retail auto-save and restore, `main.js:433-447`; wholesale has none), and cancelling leaves the page on old code under the new SW with no retry of the reload. Forms with no lines, or with a save in flight, reload without a prompt.
  4. **Bandwidth.** Each deploy re-downloads ~6.2 MB raw / ~1.76 MB gz per PWA device (est. up to ~17 MB/day). At 10× web devices this exceeds Spark Hosting's 360 MB/day.
- **Evidence (verified):**
  - `service-worker.js:6` (`CACHE_NAME`), `:379-386` (per-file `.catch` with the comment "so one failing URL can't abort the whole precache"), `:388` (`skipWaiting`), `:452-465` (activate deletes other caches, `clients.claim`).
  - `sw-register.js:6-11` (unconditional reload), `sw-register.js:24-28` (update check on every `visibilitychange`), `sw-register.js:31-39` (`SKIP_WAITING`); `main.js:425-430` (beforeunload guard), `main.js:433-447` (auto-save).
  - `firebase-hosting-merge.yml:1,28-30`.
  - `docs/release-checklist.md:14` ("merge after shop hours").
  - `git log --first-parent … -- www/service-worker.js` = 315 commits in 30 days (PERF).
- **Why problematic:** Billing at the counter is the main job. An app that won't open offline, goes blank or reloads mid-bill is a user-visible failure, and frequent daytime deploys (09:00–21:59 IST, assumed shop hours, U33) make it likely. Auto-save covers most typing but has documented edge cases (`docs/project/ARCHITECTURE.md:275`). Wholesale has no auto-save (ARCH unknowns).
- **Impact:** Intermittent broken or blank app after deploys; lost half-typed bills; mobile-data cost; Hosting quota at growth. **PWA only.** The APK bundles `www/`; whether its WebView registers the SW is unknown (§19).
- **Recommended solution:**
  1. **Atomic core install:** if any `STATIC_ASSETS` entry fails, reject `install` so the old worker and cache remain. `LAZY_ASSETS` stay best-effort. Before deleting old caches, verify the new one is complete.
  2. **No forced reload:** show an "Update ready" chip, and reload only when idle with no dirty or pending bill, or on the next cold start.
  3. **One versioning scheme:** serve the shell from the active SW's cache too, so old and new are swapped atomically, or version every module URL through a generated import map.
  4. **Release train:** deploy prod Hosting nightly after shop hours (keep dispatch for hotfixes). `main` keeps deploying to dev.
  5. Later: a content-hashed manifest that copies unchanged entries from the old cache (Workbox-style), generated by the F-41 stamp step.
  6. Add one E2E spec with service workers enabled (F-43). Remove the dead `sync` handler stub (`service-worker.js:587-600`).
- **Alternatives:** Workbox precaching through a CLI step. Keep auto-reload but defer it while `billInProgress()`.
- **Complexity:** S (1, 2, 4) / M (3, 5)
- **Immediate action required:** **Yes** (1, 2, 4)

#### F-06: Full-history jobs are O(all data); the weekly rebuild can repeatedly fail at growth

- **Finding ID:** F-06
- **Severity:** P2 (escalates to P1 at ~20k+ docs if unfixed)
- **Type:** Scale limit
- **Sources:** DATA-2, PERF-2
- **Category:** Scalability / cost
- **Affected component:** `firebase/core/stock-checkpoint.js`, `rebuild-progress.js`, `history-window.js`, `legacy-scan.js`; `tools/backup`
- **Current design:**
  - One global checkpoint (`stockCheckpoints/current`). Any stock-affecting edit older than `asOf` marks it stale, and an owner/manager phone then re-reads **all** history to rebuild.
  - A forced full rebuild runs every **7 days**. It is paged by 500 and resumable, but **progress is discarded after 24 h**.
  - `ensureHistoryFrom(null)` (History "all", Statements, Money build, the stock fallback) does one unpaged `get()` per collection, **serially**.
  - The nightly backup and the legacy scan also read everything.
- **Problem:**
  - Every event costs O(total history), not O(change). Weighted-average cost depends on order, so a single global snapshot cannot be patched.
  - Past a **workload-dependent** size (estimated ~30–40k docs, ≈4× the 3-year bench), the weekly rebuild **can repeatedly fail** to complete. That happens when the remaining daily read headroom is too small for the rest of the read, or when the resume is too late. Stored progress is discarded when it is older than 24 h or when `staleCount` changed (`rebuild-progress.js:45-49`). It also happens when pages already read are no longer in the phone's cache (the resume re-reads from cache, `stock-checkpoint.js:489-496`). Exactly where this starts depends on daily usage, edit frequency, rebuild timing and cache size.
  - All docs are held in phone memory during the rebuild.
- **Evidence:**
  - `stock-checkpoint.js:40` (`FORCED_REBUILD_AGE_MS = 7 * DAY_MS`; verified), `:143-197` (stale → `requestRebuild`), `:496` (full read), `:623-624`.
  - `rebuild-progress.js:24` (page size 500), `:34` (`PROGRESS_MAX_AGE_MS = 86400000`; verified), `:45-49` (`usableProgress`: version, `staleCount`, window and age checks), `:72-90` (progress persisted in localStorage; dropped when storage is full).
  - `history-window.js:363-375`.
  - Callers: `money.js:1252`, `statements.js:281`, `history.js:497`, `stock.js:118`.
  - Bench `historyReads` ~7.1–7.3k and `historyLoadMs` 6.8–11.8 s.
- **Why problematic:** Growth comes from years of normal use, not from new users, so the shop reaches the cliff just by being used. A single owner correction to a 2-month-old purchase costs a full-history read.
- **Impact:** Read spikes, battery and memory load. When the *forced weekly* rebuild fails, the old checkpoint stays usable (`stock-checkpoint.js:618-626`), so the cost is repeated full-read attempts. Stale or approximate stock follows only when an old edit invalidated the checkpoint *and* the rebuild then fails. Owner reports stall at growth.
- **Recommended solution:**
  1. **Monthly checkpoints** `stockCheckpoints/{YYYY-MM}` (closing state per month). An old edit invalidates months ≥ M, and the rebuild replays from M−1. Cost becomes O(edit age).
  2. Make the forced rebuild monthly or on demand. Its stated reason, "deletes by outdated apps", is now largely closed by the rules: active bills can't be deleted (`firestore.rules:637-639`), and the `enforceClientVersion` gate exists. **But** the weekly full read also repairs `openDue`/`timestamp` (`history-window.js:397` → `legacy-scan.js:99-104`). Don't reduce it until the F-23 rule ships, or keep a weekly `openDue` check.
  3. Extend resume validity while `staleCount` is unchanged. Add a **simulated quota-reset/resume test** (a bench or emulator run that cuts the rebuild at a quota boundary, advances the clock past the reset, and checks that it completes within N days).
  4. Run the 7 collection reads in parallel.
  5. Use per-party queries for Statements; no `where('customerName' …)` query exists today.
  6. Backups: managed export on Blaze. On Spark keep full exports; incremental export is not a simple option here (F-13).
  7. **On Blaze:** maintain the checkpoints in a scheduled Function.
- **Alternatives:** Monthly "replay anchors" inside the one checkpoint document (bounded by the 900 KB guard). Verify against a sample instead of a full rebuild.
- **Complexity:** M
- **Immediate action required:** No (after the F-01 decision; within 1–2 months)

#### F-07: A rebuild failure makes owner and manager devices read full history every session

- **Finding ID:** F-07
- **Severity:** P2
- **Type:** Architectural risk (failure amplification)
- **Sources:** DATA-4; cascade §8.2(2)
- **Category:** Availability / cascading failure
- **Affected component:** `www/js/firebase/core/stock.js`
- **Current design:** When no checkpoint is usable and the lease wait cap has passed, `calculateStock` calls `ensureHistoryFrom(null)`, a full-history read *on that device*, and retries later. Members first fall back to **approximate stock** from a stale checkpoint and widen their window by up to 92 days (`utils/rebuild-lease.js:21,32-35,65`; `stock-checkpoint.js:109-117`). The TIP `StockCheckpoint` scenario already fails on `too_large`, `not_built` and `rebuild_error`, and the daily TIP job opens a `tip-auto` issue (`tip/scenarios/stock-checkpoint.js:15,22-31`).
- **Problem:** If the rebuild keeps failing (owner offline, app killed, `too-large`, permission), **owner and manager** devices read all history in every session. Members do so only when no stale checkpoint covers their window. The failure surfaces only as a next-day GitHub issue, and the full-history fallback itself has no TIP event.
- **Evidence:** `core/stock.js:97-118` (fallback to `ensureHistoryFrom(null)` at :118; verified); `core/stock-checkpoint.js:523-526` (`too-large` keeps "using full history"); `utils/rebuild-lease.js:21,32-35,65`; `tip/scenarios/stock-checkpoint.js:15,22-31` (verified); `docs/project/MEMORY.md:18`.
- **Why problematic:** A failure in one component multiplies quota use across the managing devices and can turn a stale-stock problem into a quota outage. Detection is daily, not immediate.
- **Impact:** Quota exhaustion on the day the checkpoint breaks.
- **Recommended solution:**
  - Make the **existing** TIP `StockCheckpoint` failure (`too_large`, `not_built`, `rebuild_error`) page the owner immediately (push/heartbeat channel, F-14) instead of only a next-day issue.
  - Add a TIP event for the full-history fallback in `calculateStock`.
  - Optionally cap owner/manager full-history fallbacks at one per device per day (a persisted marker).
- **Alternatives:** Approximate stock for owner/manager devices too (they are the rebuilders, so it may mask a rebuild failure); block stock views until a rebuild succeeds.
- **Complexity:** S
- **Immediate action required:** **Yes**

#### F-08: Startup time and the Outstanding DOM grow with every open due

- **Finding ID:** F-08
- **Severity:** P2
- **Type:** Scale limit (performance)
- **Sources:** PERF-3, PERF-7
- **Category:** Performance (critical path, main thread)
- **Affected component:** `firebase/core/listeners.js`, `main.js` startup, `modules/outstanding.js`
- **Current design:**
  - Cache-first startup (option A) is built. However, the SDK answers the 14 listener cache queries **one after another**, and `openDue` loads every old unpaid bill.
  - Outstanding builds a heavy `innerHTML` row for every due bill, even when folded, and rebuilds the list on every live refresh. It has no paging, unlike History.
- **Problem:**
  - ~2.4 s of serial cache answers on CI, of which 1.13 s is the 939-doc retail `openDue` query (~1.2 ms/doc on 4× CPU).
  - `appShownMs` over 7 nights was 2.06–3.68 s against a 2.5 s budget, on an emulator with no network latency.
  - ~1,380 rows render now; ~14k at 10×.
- **Evidence:** `listeners.js:256-262,394-396`; `docs/startup-cached-first.md` (per-listener table); bench trend 16–22 Nov; `outstanding.js:243-308` (sort at 259-264, row loop at 293+); compare `history.js:113,296-375`.
- **Why problematic:** Every open due slows every start, and old dues accumulate. Startup is already over budget on some nights.
- **Impact:** Estimated 10+ s starts and long tasks on mid-range phones at 10× dues.
- **Recommended solution:**
  - The F-01 dues digest (option C) for Outstanding totals and "already owes", with the full `openDue` list loaded lazily when Outstanding opens.
  - Page the Outstanding list like History (50 rows + IntersectionObserver), skip building rows while folded, and precompute sort keys.
- **Alternatives:** Option B (keep `openDue` off the Billing path only); `content-visibility:auto`; write off very old dues.
- **Complexity:** M–L (touches money calculations) / S (paging)
- **Immediate action required:** No (paging is a quick win in "Next")

#### F-09: Any member can write off any due; payment attribution is client-supplied

- **Finding ID:** F-09
- **Severity:** P2
- **Type:** Architectural risk (authorization)
- **Sources:** SEC-2; scenario 21
- **Category:** Authorization / financial integrity
- **Affected component:** `firestore.rules` `billUpdateAs`, `appendsOneEntry`, `entryMatches`; `modules/outstanding.js`
- **Current design:**
  - Any update touching `payments` or `paidAt` takes the bookkeeping branch. That branch checks arithmetic and nothing about role or edit window.
  - A `kind:'writeOff'` entry raises `payment.writtenOff` and sets `due` to 0.
  - `appendsOneEntry` checks only `amount`, so `recordedById` / `recordedBy` inside the entry are not tied to `request.auth.uid`.
  - `clearedBy` is tied to the caller, but only when it changes.
  - The UI offers write-off to anyone who can open Outstanding.
- **Problem:** A member (the default role) can forgive any customer's debt on any old bill, or record a fake collection attributed to someone else. The rules carefully guard edits (window plus edit records) but leave this equivalent value transfer open.
- **Evidence (verified):**
  - `firestore.rules:264` (`changed.hasAny(['payments','paidAt']) ? bookkeepingOnly(...) && paymentEditOk(changed)`, with no role check).
  - `:173-182` (`appendsOneEntry` checks `amount` only).
  - `:196-205` (`writeOff` arithmetic).
  - `:212-214` (`clearedBy` only when changed).
  - `modules/outstanding.js:1150-1180,1645-1690`.
  - `docs/role-permissions.md` ("bookkeeping, not limited").
- **Why problematic:** Write-offs are the classic insider-fraud lever in shop ledgers.
- **Impact:** Loss of receivables that is **detectable after the fact but not prevented**: `payments[]` is append-only (`firestore.rules:178`), the anomaly scan flags write-offs (`utils/anomalies.js:654-658`), a `CLEAR_DUE` audit entry is written by the client (`modules/outstanding.js:1678-1688`, not enforced by the rules), and the owner is alerted when someone else writes off a due (`utils/owner-alerts.js:54`). It is attributable to a spoofed `recordedById`.
- **Recommended solution:** In the rules:
  - `kind == 'writeOff'` ⇒ `isManagerIn(...)`, or a `writeOff` roleAccess switch checked like `editDays`;
  - the new entry's `recordedById == request.auth.uid`;
  - a non-empty `reason` for write-offs.

  Keep ordinary payments open to members.
  - Update the rules tests where a member write-off becomes `assertFails`: `rules-tests/test.js:2149-2160`, `:2408-2424` and `:2524-2553`.
  - Require `recordedById == request.auth.uid` only when `clientVersion >= N`, because older APKs don't send it. Add `recordedById` to the payment fixtures.
  - Hide the write-off action for members in `modules/outstanding.js`.
- **Alternatives:** Allow member write-offs only below a threshold amount.
- **Complexity:** S
- **Immediate action required:** **Yes**

#### F-10: Member read access is project-wide; role switches are display-only

- **Finding ID:** F-10
- **Severity:** P2
- **Type:** Architectural risk (confidentiality / PII)
- **Sources:** SEC-4; scenario 22
- **Category:** Authorization / privacy
- **Affected component:** `firestore.rules` `canReadRecord`; Roles & access UI
- **Current design:** Every approved member can `list`/`get` all purchases, sales, items (including purchase rates), expenses, cash days and counters, and `get` (not list) `settings/app` (`firestore.rules:755`, `single`), because `canReadRecord` falls through to `: true`. The `historyDays`, `profit`, `purchaseRates`, `stockValue`, `oldCashSessions` and `wholesale` switches are enforced only by the client.
- **Problem:** Anyone with a member login and a browser console (or REST with the public config) can export years of customer names, dues, purchase rates and cash history. The owner-facing UI implies these are hidden.
- **Evidence (verified):** `firestore.rules:746-760`; `rules-tests/test.js:95`; `docs/role-permissions.md` ("client-only gating").
- **Why problematic:** Insider exfiltration of the customer and supplier list is the realistic threat in a small shop. Under the DPDP Act, access should match purpose (F-31).
- **Impact:** Confidentiality loss; competitive harm; compliance exposure.
- **Recommended solution:**
  1. **Now:** label these switches "display only" in the Roles screen.
  2. **Next: design authorized query shapes before enforcing anything.** Firestore rules are not filters. A query is rejected *as a whole* if any document it could return is not allowed, so a date predicate in the rules breaks every member query that doesn't carry the same constraint. Today's startup queries per bill collection are:
     - the window (`timestamp >= liveFrom`);
     - **historical unpaid bills** (`openDue == true && timestamp < liveFrom`);
     - **recent payments on old bills** (`paidAt >= liveFrom`);
     - pinned ids (`listeners.js:372-405`).

     The `openDue` and `paidAt` queries deliberately reach back beyond any history window, and Outstanding depends on them. So:
     - (a) Enumerate every member query (startup, Outstanding, History, Statements, Day, search).
     - (b) Decide which old data members legitimately need. For example, old unpaid bills need party, due and number, but not purchase rates.
     - (c) Serve that through **separate restricted projections** (e.g. a members' dues projection or the F-01 digest, and purchase rate and profit fields split into manager-only documents) rather than through rule predicates on the full bills.
     - (d) Run the **startup and Outstanding flows under member rules** in the emulator and E2E before deploying any read restriction.
- **Alternatives:** Accept and document the trust model ("members are trusted with the whole ledger"). Enforce only the purchase-rate/profit split (projection) and leave history open.
- **Complexity:** S (label) / M–L (query inventory, projections, member-rule tests)
- **Immediate action required:** Yes (label); No (enforce)

#### F-11: Unapproved and anonymous identities can burn quota; App Check is monitor-only

- **Finding ID:** F-11
- **Severity:** P2
- **Type:** Architectural risk (abuse)
- **Sources:** SEC-1, SEC-12 (App Check residual), OPS-2 (denied-read amplification); scenario 23
- **Category:** Abuse / availability
- **Affected component:** Firebase Auth sign-up; `firestore.rules` `users/{uid}/devices`, `rent_public`; `services/app-check.js`
- **Current design:**
  - Email/password sign-up is open; it must be, because the client creates worker accounts.
  - A **pending** user may create and update unlimited `users/{uid}/devices/{id}` docs. The `kinds` map has no size bound.
  - `rent_public/{token}` allows anonymous `get`.
  - App Check runs in **monitor mode** for Firestore and Auth. This is **repository-documented** (`docs/security.md`, `services/app-check.js` comment); the console state is unverified (U10). The reCAPTCHA key allows `localhost` (also per repo docs).
- **Problem:** Nothing limits volume per identity. A script can create accounts, write devices docs of up to ~1 MiB each, or hammer requests (whether denied requests bill a minimum read is unverified; anonymous ones short-circuit on `request.auth != null`, `firestore.rules:11`). Each of these consumes the project-wide daily quota or the 1 GiB storage cap. On Spark, that means an outage.
- **Evidence (verified):** `firestore.rules:2098-2107` (no approval check; `d.kinds is map`); `rules-tests/test.js:3710-3716` (pending user succeeds); `firestore.rules:2205` (`rent_public` `allow get: if true`); `services/app-check.js:1-10`; `docs/security.md:224-228,290-300`.
- **Why problematic:** Combined with F-01, it is a second unauthenticated route to a whole-shop outage.
- **Impact:** Full-day sync and read outage.
- **Recommended solution:**
  1. Rules: require `isApprovedIn('users')` for device **create/update only** (keep read/delete open to the uid owner), and `kinds.size() <= 32` (9 kinds are written today: `NOTIFY_TYPES` 4 in `utils/phone-reminders.js:20` + `UPDATE_KINDS` 5 in `utils/notification-format.js:17`), with a rules test that 9 kinds pass. Update `rules-tests/test.js:3710` (the `pending1` case).
  2. Enforce App Check on Firestore for the web once the metrics are clean; ship Play Integrity for the APK. Remove `localhost` from the prod reCAPTCHA key **only after** the APK ships Play Integrity, because the APK WebView runs at `https://localhost` with the web key (`docs/security.md:291,297`).
  3. Longer term: owner-created worker accounts through a trusted Admin SDK environment (a small CI-side or local admin tool works on Spark; a callable Function on Blaze), then disable public sign-up (F-27).
- **Alternatives:** Blaze turns the DoS into open-ended cost exposure. Budget alerts are delayed, not a cap (§12.2).
- **Complexity:** S (rules) / M (App Check + Play Integrity)
- **Immediate action required:** **Yes** (rules)

#### F-12: CI holds a long-lived Admin SDK key; tooling unpinned; no environments

- **Finding ID:** F-12
- **Severity:** P2
- **Type:** Architectural risk (supply chain)
- **Sources:** SEC-6, OPS-6; scenario 24
- **Category:** Secrets / supply chain
- **Affected component:** `.github/workflows/*` (merge, rules deploy, dev deploy, backup, TIP, push-sender deploy); repo secrets
- **Current design:**
  - `FIREBASE_SERVICE_ACCOUNT_BAHI_HAPPA` is described in the repo as the **Firebase Admin SDK** service-account key JSON (`firestore-rules-deploy.yml` header, `docs/happa-go-live.md`). Full data read and write is inferred from that; **IAM roles are repository-documented/inferred, console verification pending** (U16).
  - It deploys rules and Hosting. **Backup and TIP fall back to it** because `FIREBASE_BACKUP_SERVICE_ACCOUNT_HAPPA` is not set.
  - Jobs holding it run `npm ci`, `npx firebase-tools@latest` and the tag-pinned `FirebaseExtended/action-hosting-deploy@v0`.
  - Actions policy: `allowed_actions: all`, no SHA pinning, no Environments.
  - The retired `FIREBASE_SERVICE_ACCOUNT_HAPPA` key still exists.
  - The push-sender workflow is designed around the owner's OAuth refresh token (`CLASPRC_JSON`, currently unset).
- **Problem:** A compromised dependency, action tag or `firebase-tools` release, or any workflow edit on a same-repo branch (with `main` unprotected, F-04), gets full Firestore and Auth admin. Keys never expire. Backup and TIP only need read access.
- **Evidence:**
  - `firestore-backup.yml:68,81` (`secrets.FIREBASE_BACKUP_SERVICE_ACCOUNT_HAPPA || secrets.FIREBASE_SERVICE_ACCOUNT_BAHI_HAPPA`; verified).
  - `firebase-hosting-merge.yml:106,114` (secrets; verified), `:111` (unpinned action).
  - `firestore-rules-deploy.yml:28-35,124,160`.
  - `bahi-dev-deploy.yml:80,85` (unpinned `firebase-tools`; this workflow holds the **dev**-project key, `:51,56`).
  - `tip-autobugs.yml:49,54`.
  - `push-sender-deploy.yml:1-5,52-60`.
  - `gh secret list`; `gh api …/actions/permissions`.
  - `docs/happa-go-live.md:135-145` (the intended scoped SAs).
- **Why problematic:** The blast radius is total data compromise or destruction of the shop's financial records and PII.
- **Impact:** Confidentiality and integrity of all shop data.
- **Recommended solution:**
  1. **Now:** pin actions to commit SHAs and `firebase-tools` to an exact version. Create a read-only backup/TIP SA with **`roles/datastore.viewer`** (enough for the Admin-SDK document reads that the export and TIP do; if the TIP job also prunes documents, give that job its own narrowly scoped write role) and set its secret. Keep restore/import privileges (`datastore.user` for document writes, or `datastore.importExportAdmin` for managed import/export) in a **separate** SA used only by a manually triggered restore. Delete `FIREBASE_SERVICE_ACCOUNT_HAPPA`.
  2. **Next:** replace the Admin key with the scoped `github-deploy` SA (Hosting Admin, API Keys Viewer, Rules Admin, Index Admin, Service Usage Consumer; `docs/happa-go-live.md:136-139`). Move to **Workload Identity Federation** (no keys). Put prod secrets behind a `production` Environment limited to `main`. Add Dependabot and CODEOWNERS for `.github/` and `firestore.rules`.
  3. Never store the owner's personal OAuth token in CI; use a dedicated account (F-02).
- **Alternatives:** Keep the keys but rotate them every 90 days.
- **Complexity:** S (1) / M (2)
- **Immediate action required:** **Yes**

#### F-13: Backup RPO degrades with growth; single copy in a public repo; restore never timed

- **Finding ID:** F-13
- **Severity:** P2
- **Type:** Architectural risk (DR)
- **Sources:** REL-4, OPS-7; scenarios S11, G7, 13–16
- **Category:** Disaster recovery / data protection
- **Affected component:** `tools/backup/*`, `firestore-backup.yml`, `backup-restore-drill.yml`, `tools/backup/alert.js`
- **Current design:**
  - Nightly Admin-SDK full export (audit and telemetry weekly), gzipped, AES-256-CBC with PBKDF2, kept 60 days as a GitHub artifact, verified offline.
  - Monthly drill into the **emulator**.
  - `ops` issue after two bad scheduled nights.
  - Restore is a **Node Admin-SDK script** (`tools/backup/restore-firestore.js`) writing 400-document batches (`:89-105`), refusing production targets without `--confirm-project` (`:83-85`).
- **Problem:**
  1. Above 15k docs, scheduled runs go weekly (RPO 7 days). Above 40k, nothing runs unless forced. The bench 3-year shop is already 8.3k.
  2. Weekday "skipped" runs count as bad, so above 15k docs the alert **flaps weekly**.
  3. **One copy**, in a **public** repo, protected by one passphrase (strength and escrow unknown) and unauthenticated CBC.
  4. Auth users are not backed up.
  5. The export is not point-in-time.
  6. A real restore's elapsed time (RTO) has never been measured. On Spark it is bounded by the remaining daily write quota (20k/day minus the shop's own writes). Today's ~8.3k docs fit in one run if that quota remains; only a backup larger than the available daily write capacity needs multiple quota days. There is no "restore in progress" block.
  7. No PITR for bad client-side migrations.
- **Evidence:**
  - `tools/backup/backup-lib.js:171-190` (verified: `hardMax`, `weeklyAbove`).
  - `export-firestore.js:96-104,118-138`.
  - `alert.js:54-66`.
  - `firestore-backup.yml:102,113-119` (`retention-days: 60`).
  - `tools/backup/README.md` §3–4.
  - `backup-restore-drill.yml:3-6`.
- **Why problematic:** RPO quietly degrades exactly as the data becomes more valuable. Indian books must be kept for 6–8 years. The backup also competes for the shared read quota (F-01).
- **Impact:** Up to a week of lost bills after corruption or a bad migration (at >15k docs); an unmeasured RTO that becomes multi-day once backups exceed daily write capacity; total backup loss if the GitHub account or passphrase is lost.
- **Recommended solution:**
  - **Now:**
    - Treat "skipped by design" as good: have the export emit `skipped_reason=weekly` and count only that reason as good in `runWasGood`. Update `tests/backup/backup-verify.test.js:214`.
    - Escrow the passphrase in the owner's password manager.
    - Keep a monthly artifact copy outside GitHub (owner's Drive).
    - Time a real restore into `bahi-happa-dev`, and record its duration and doc count.
  - **Next:**
    - Encrypted `auth:export` weekly.
    - A "restore in progress" flag in `settings/app` that blocks apps.
    - Make `restore-firestore.js` resumable (skip existing docs or persist a cursor) before any multi-day restore. Today a quota hit mid-restore means starting again from the beginning.
    - Switch to authenticated encryption (AES-GCM, or add an HMAC).
  - **On Blaze:** Firestore **PITR (7 days) + scheduled managed backups** (priced on storage, no reads). Keep the encrypted export as an offline second copy.
  - **On Spark:** keep **full** exports. Incremental export is *not* a simple alternative here:
    - not every writer maintains `updatedAt`. Write-offs and payments update bills in transactions without it (`modules/outstanding.js:1645-1692`; `repos/bill-payments.js:45-59`);
    - deletes (voided-bill deletion, retention prunes) leave no trace.

    Consider incremental only if (a) every writer maintains a server-side change cursor (a `serverTimestamp()` field enforced by the rules), (b) deletions leave retained tombstones, and (c) the export is checkpointed with an overlapping window and validated by periodically reconstructing a full snapshot and comparing it with a full export.
- **Alternatives:** Move artifacts to a private repo or bucket. Weekly full export on Sundays only, accepting a 7-day RPO.
- **Complexity:** S–M
- **Immediate action required:** **Yes** (flapping fix, escrow, second copy, timed restore)

#### F-14: No out-of-band alerting or heartbeats; console-only errors unreported

- **Finding ID:** F-14
- **Severity:** P2
- **Type:** Architectural risk (detection)
- **Sources:** REL-9, OPS-8, PERF-11; scenarios S6, 17, 18
- **Category:** Observability / monitoring
- **Affected component:** `services/telemetry.js`, `main.js`, Crashlytics, `ci.yml` prod-smoke, `push-sender/`, `tip-autobugs.yml`, `tools/backup/alert.js`
- **Current design:**
  - `error`/`unhandledrejection` events are written to the `telemetry` collection and are viewable in Diagnostics (pull only).
  - TIP business-flow checks file `tip-auto` GitHub issues daily.
  - Backup and deploy failures open `ops` issues.
  - Prod smoke runs at 03:00 IST (`ci.yml:92-114`) with **no alert job**; GitHub's default failed-scheduled-run email to the workflow author is its only notification.
  - Push-sweep errors go to Stackdriver logs only.
  - The `backup_failure` push is "planned".
  - Crashlytics enablement is an open owner step (#122).
- **Problem:**
  - Error-type toasts **are** reported (`ui/ui-manager.js:399-402` → `services/telemetry.js:476-477`, ~82 call sites), and `main.js:388-415` installs global `error`/`unhandledrejection` handlers that call `captureError`. Errors that only reach `console.error` are lost. Errors before sign-in stay in memory and are sent only if another error follows after sign-in in the same session.
  - There is no dead-man's switch for jobs that never run (Actions outage, disabled schedule, revoked Apps Script trigger or OAuth).
  - Field performance (long tasks, memory) is local only.
  - The shop owner may not watch GitHub.
- **Evidence:** `docs/error-reporting.md:10,27-31,42-43,107-111`; `main.js:388,404` (no `TelemetryService.init(` call); `ui/ui-manager.js:399-402`; `ci.yml:92-114`; `push-sender/Main.js:82,107`; `docs/notifications.md:118-119`; `alert.js:28-43` (three kinds only), `:54-66`, `:124` (unknown kind → `backup`; verified); `utils/perf-probe.js:126-136`.
- **Why problematic:** The first signal of a field failure is usually the shop calling. Silent multi-day loss of backups or push is possible.
- **Impact:** MTTD measured in days.
- **Recommended solution:**
  1. **Prod-smoke alerting.** `tools/backup/alert.js` supports only the `backup`, `drill` and `deploy` kinds, and an unknown `ALERT_KIND` silently falls back to `backup` (`alert.js:28-43,124`). So add a dedicated **`smoke`** kind with:
     - its own workflow lookup (`workflow: 'ci.yml'`, filtered to the scheduled prod-smoke job);
     - its own issue marker (e.g. `<!-- smoke-alert:prod -->`) and title.

     Make unknown kinds an error instead of a fallback. Then add the alert job to prod-smoke and run it hourly during shop hours.
  2. **Heartbeats with an independent stale alert.** The backup, the drill and the push sweep each record a heartbeat (`lastBackupAt`, `lastDrillAt`, `lastSweepAt`). The owner's Health/Today page shows them, but a Firestore-backed page is **not out-of-band**: it fails exactly when Firestore, the quota or the app is down, and only when someone opens it. So also deliver an **independent stale-heartbeat alert**:
     - a scheduled GitHub Actions job (separate from the jobs it watches) that checks heartbeat ages and opens or updates an `ops` issue with its own marker;
     - and/or an external dead-man's-switch service (e.g. healthchecks.io) that each job pings on success and that emails or SMSes the owner when a ping is missed. No business data leaves the system.

     Deliver the planned `backup_failure` push as an additional channel.
  3. Route console-only failures through one `reportError()` helper (toasts and global handlers are already reported). Do **not** call `TelemetryService.init()`: it would install duplicate global handlers (`telemetry.js:165-201`) and double-report. Delete it instead. Flush buffered pre-sign-in errors right after sign-in.
  4. Confirm Crashlytics with a test crash.
  5. Add long-task count, `deviceMemory`, storage estimate and oldest-pending-write age to TIP `AppStart`.
  6. On Blaze: Cloud Monitoring alerts on Firestore usage.
- **Alternatives:** Sentry free tier (needs a CSP origin and PII scrubbing).
- **Complexity:** S–M
- **Immediate action required:** **Yes** (1, 2, 4)

#### F-15: Customers and suppliers have no stable id; dues keyed by free text

- **Finding ID:** F-15
- **Severity:** P2
- **Type:** Architectural risk (data integrity)
- **Sources:** DATA-3
- **Category:** Data model / integrity
- **Affected component:** bill `customerName`; `utils/parties.js`; `monthStats.customers[].k`
- **Current design:**
  - A party is `partyNameKey(name)`: NFC + trim + collapse spaces + lowercase. Purchases store the supplier in `customerName`.
  - The design for `parties/{partyId}` + `partyIndex/main` + `mergedInto` is written (`docs/parties-design.md`) but not implemented.
- **Problem:**
  - Spelling variants ("Ramesh Ji", "रमेश", typos) split udhaar balances.
  - Renaming a party splits it; two different people with the same name merge.
  - Month snapshots persist name keys.
  - A merge can only be simulated by retyping.
- **Evidence:** `www/js/utils/parties.js:1-43`; `docs/parties-design.md:26-45,49-110`; `docs/parties-migration-plan.md:1-10` (status: proposal); `firestore.rules:104`.
- **Why problematic:** Dues are the core money-at-risk figure. A split balance means under-collection and wrong reminders. Each month adds name-only bills, which makes the later resolver more complex.
- **Impact:** Business (collections) and reporting accuracy.
- **Recommended solution:**
  - Phase 1 and the typo warnings are shipped (`utils/party-match.js`, `ui/party-suggest.js`). Next: phases 2, 3 and 4 (`partyId` on **new** bills, the directory document), then phase 7 (merge Option A, `mergedInto`, no bill rewrites).
  - Once live, require `partyId` in the rules for bills with `payment.due > 0`.
  - Add `fieldOverrides` for `partyIndex` (F-25).
- **Alternatives:** Option B (backfill `partyId` onto bills), rightly rejected for write cost.
- **Complexity:** M
- **Immediate action required:** No (Next, X4; start phase 2 there)

#### F-16: Web storage not persistent; per-device unsynced work invisible to the owner

- **Finding ID:** F-16
- **Severity:** P2
- **Type:** Architectural risk (data loss)
- **Sources:** REL-6; scenarios S3, S14, 19
- **Category:** Reliability / data loss
- **Affected component:** `www/firebaseConfig.js` persistence; `ui/sync-status.js`; TIP
- **Current design:** IndexedDB persistence with `synchronizeTabs`. The header pill shows a pending count on the device itself. There is no `navigator.storage.persist()`.
- **Problem:**
  - On the **PWA**, the origin is "best effort", so under disk pressure the browser can evict it, mutation queue included. The APK WebView's storage is app-private and less exposed to eviction; WebView eviction behaviour is unverified (U40).
  - A lost or broken phone (PWA or APK) takes its unsynced writes with it.
  - The owner can't see which device has been unsynced, or for how long.
- **Evidence:** `firebaseConfig.js:212-222` (verified); no `storage.persist` in `www/js`; `sync-status.js:45-53` (pending text).
- **Why problematic:** Multi-day offline is an expected mode for this app.
- **Impact:** Silent loss of unsynced bills on eviction, loss or theft.
- **Recommended solution:**
  - Request persistent storage after sign-in and show the result in Diagnostics.
  - Report "oldest pending write age" in each device's TIP flush, so the owner's Health page lists devices with pending writes older than 24 h.
  - Combine with the F-03 journal.
- **Alternatives:** Ship the APK only, which avoids browser eviction but not device loss. Rely on the F-03 journal alone, which detects loss on the same device but not on a lost device. Periodic "sync now" nudges when the pending count is above 0 for more than N hours.
- **Complexity:** S
- **Immediate action required:** **Yes**

#### F-18: `dev_` mirror lives in prod; rules at 98.7% of the repo's source-size budget

- **Finding ID:** F-18
- **Severity:** P2
- **Type:** Architectural risk / scale limit (rules)
- **Sources:** ARCH-9, OPS-4 (environment part), OPS-5, SEC-15, SEC-16, DATA-5; D10
- **Category:** Environments / platform limits / attack surface
- **Affected component:** `www/firebaseConfig.js`, `firestore.rules`, `firestore.indexes.json`, `scripts/check-rules-size.js`, `ENVIRONMENT_SETUP.md`, collection-routing helpers
- **Current design:**
  - A separate dev project exists (D-004). On top of it, the prod client still switches to `dev_` collections **in the prod project** on localhost, on preview hosts, with `?env=development`, or with `localStorage.appEnv`.
  - Prod rules carry `dev_*` match blocks (≈180 lines: `firestore.rules:2109-2130,2290-2449`; `2131-2289` is prod) plus `dev_` lists in helpers (`:493-497,732-738`), `dev_` on 172 lines (219 occurrences) in all. Almost every index has a `dev_` twin (notifications has none).
  - Collection names are routed by 5 different helpers.
  - The repo's own CI budget (`scripts/check-rules-size.js:14`, a conservative **source-size** budget, not a Firebase limit) is 126,000 B. The committed file is **124,328 B = 98.7% of that budget**. Firebase's compiled-rules headroom is **unknown**. Historically the Rules API `:test` compile timed out around ~159 KB, which is why the budget and a REST fallback exist.
- **Problem:**
  - Two environment mechanisms exist, and `dev_` traffic counts against the prod quota.
  - A prod user can be left on dev data by a stale `localStorage` setting.
  - An unattended `dev_users` directory lives in prod.
  - Little headroom remains under the repo's own budget, so each new rules feature means raising the budget (with a compile measurement, as the script requires) or freeing space. Spending ≈180 lines plus helper lists on a dead environment makes that harder.
- **Evidence:**
  - `www/firebaseConfig.js:20-21` (verified: "dev_ collections still live in the production project and count against its quota"), `:36-61`.
  - `firestore.rules:2109-2449`, `:493-497,734-736`.
  - `scripts/check-rules-size.js:3-5,14` (verified).
  - `git cat-file -s HEAD:firestore.rules` = 124,328 (verified).
  - `firestore-rules-deploy.yml:17-27,113-129`.
  - `ENVIRONMENT_SETUP.md:5-14`.
  - Issue #72 open.
- **Why problematic:** The cheapest rules headroom available is being spent on a dead environment. Security-critical logic sits close to known operational limits (historical compile timeouts, document-access calls per request).
- **Impact:** Slower rules work and a risk of renewed compile timeouts if the budget is raised without measurement. Extra attack and complexity surface; quota sharing.
- **Recommended solution:**
  1. Point localhost and previews at `bahi-happa-dev` (or the emulator). Ignore `?env`/`appEnv` on prod hosts. Keep the `isNative`/`capacitor:` exception (`firebaseConfig.js:42-43`) so the APK stays on prod. Update `quota-guards.test.js:277-288` in the same change.
  2. Generate per-project rules and indexes (drop `dev_` from the prod build). Move E2E (`tests/e2e` uses `dev_` on the emulator) and the rules tests (`defineSuite('dev_')`) off the `dev_` prefix, or keep the `dev_` rules in emulator/dev builds only. Verify `dev_*` is empty in prod, back it up, then delete it.
  3. Route every path through `db.js col()`.
  4. Rewrite `ENVIRONMENT_SETUP.md`; close #72.
  5. Track rules **compile time**, not only bytes.
  6. Treat "needs server logic" as the trigger for Blaze + Functions instead of growing the rules.
- **Alternatives:** Keep the prefix but deploy the `dev_` rules only to the dev project.
- **Complexity:** M
- **Immediate action required:** No (Next)

### 14.5 P3 and P4 findings

Each entry carries all nine fields: Current design · Problem · Evidence · Why · Impact · Recommendation · Alternatives · Complexity · Immediate action.

#### F-17 · P3 · APK releases go to every phone as "latest"; no staged channel; installed phones can't downgrade (OPS-9; lowered from P2 after verification)
- **Current design:**
  - Every `vX.Y.Z-rcN` tag is published as a GitHub release marked **latest**, and the in-app banner and `/download` offer it. By design, the shop installs RCs (`android-release.yml:10-13`).
  - Each phone installs **by hand** (sideload), so adoption is gradual.
  - The owner can stop new installs at once with `gh release edit <previous-tag> --latest`.
  - Installed phones can't downgrade (Android). The only remote lever on installed phones is a manual `minClientVersion`. The APK bundles `www/`, so a Hosting rollback doesn't fix APK users.
- **Problem:** No staged rollout or pause beyond re-pointing "latest". There is no version-adoption view to decide when raising `minClientVersion` is safe. Recovery on phones that already installed is fix-forward only.
- **Evidence:** `android-release.yml:10-13,152-153,618-640`; `docs/release-checklist.md:16-19,101-104,121-123`; `android/app/build.gradle:48`; `capacitor.config.json:4`.
- **Why:** The APK is the primary shop client; a bad build reaches whoever installs it before the owner notices.
- **Impact:** Breakage on the phones that installed a bad build, fixed only by a new build plus a manual install.
- **Recommendation:**
  - Document the `gh release edit <prev> --latest` rollback lever in the release checklist (Now).
  - Show "% of devices per version" on the Health page.
  - Tie "raise `minClientVersion`" to rule changes (F-03).
  - Later, a channel file on Hosting (`/release.json` `{latest, rolloutPct, paused}`) read by the banner. Mark RCs as GitHub prereleases **only together with** that channel file, because the documented flow has the shop install RCs.
- **Alternatives:** Play Store internal/closed tracks (staged rollout, Android vitals).
- **Complexity:** S (document) / M (channel file) · **Immediate action:** **Yes** (document the rollback lever, N14)

#### F-19 · P3 · No use-case layer; bill-save orchestration is assembled per page (ARCH-1, D6; lowered from P2 after verification)
- **Current design:** Each page reads the DOM, validates, builds the Firestore document, chooses the save protocol (`retry`, `createOnly`, `strict`) and calls `FirebaseService`. `docs/project/ARCHITECTURE.md` phase 3 ("services/use cases") has not started.
- **Problem:**
  - The same operation ("save a bill") is put together three times. Wholesale uses `saveWholesaleSale(saleData, { retry })` without `createOnly`; this matches its documented scope (no drafts or auto-save), so it is intentional, not drift.
  - Pages are ~1k–2.3k lines (`retail-sale.js` 985 … `billing.js` 2,294).
  - Money-critical orchestration (create-only first save #93, payment split, offline numbering) is spread across UI files.
- **Evidence:** `modules/purchase.js:666-772` (bill built at :735; `createOnly` at :772); `retail-sale.js:628`; `wholesale-sales.js:774`; `docs/project/ARCHITECTURE.md:275`.
- **Why:** A protocol change must land in several places. The orchestration can only be exercised through jsdom page tests.
- **Impact:** Slower, riskier change in the money paths as the forms evolve.
- **Recommendation:** `www/js/app/` plain-function use cases (e.g. `saveNewBill(...) → {bill, writePromise}`), starting with purchase and retail, then wholesale. Give wholesale a create-only transactional save, which X3's online digest path needs. Add a ratchet so pages can't build `payment`/`billNumber` objects. Put the F-03 journal and the F-22 numbering here.
- **Alternatives:** Characterisation tests only; a framework rewrite (not justified).
- **Complexity:** M per operation (L overall) · **Immediate action:** No (Next, X8)

#### F-20 · P3 · Global mutable AppState written by both the data layer and the pages (ARCH-2; downgraded from P2)
- **Current design:** One exported mutable `AppState` holds collections, filters, the current bill, stock and the role. Pages also keep module-level `let` state. The only change signal is `refresh:<view>`.
- **Problem:** No ownership: ~1,000 `AppState.` uses in ~87 non-test files (recount; the lane's 864/78 didn't reproduce); 71 baselined writes from both the data layer (`core/history-window.js` 7, `core/listeners.js` 6, `core/stock.js` 6) and pages (`settings.js` 15).
- **Evidence:** `utils/state.js:27-80`; `tests/architecture-baseline.json` (`appStateWrite: 71`); docs/project/ARCHITECTURE.md §5 phase 6 (not started).
- **Why:** Ordering hazards (a listener replaces an array while a page iterates it) and stale role or settings reads. Tests need global resets.
- **Impact:** Intermittent UI and number inconsistencies; slower refactors. No defect is evidenced today, hence P3.
- **Recommendation:** A minimal store API: `store.set/update` emitting `state:<key>`. The data layer becomes the only writer of collection arrays; arrays are frozen in tests; the baseline is lowered file by file.
- **Alternatives:** A signals library (adds a dependency); Redux-like (overkill); leave it as is.
- **Complexity:** M · **Immediate action:** No (Later, L3)

#### F-21 · P3 · Concurrent same-total edits of a bill: last writer silently wins (DATA-6; REL G4 corrected; downgraded from P2 after verification)
- **Current design:** An edit runs in a transaction and rejects only when the stored **payment signature** differs from the loaded one. The signature includes `payment.due`, `cash`, `online` and `total`, plus the last payments entry and the cleared flag (`core/records.js:64-73`). `payment.total` equals the bill total (`utils/calc/billing.js:682-683`). The next edit number comes from the *stored* document, and the whole record is written with `tx.set`.
- **Problem:** Concurrent edits that change the total or the payment split already conflict (`repos/bill-edit.js:47`). Only edits that keep the same total and the same split are lost silently: a party-name change, a date change, or line swaps with the same total. The rules' `editCount+1` check passes for the stale editor because `n` is derived from the stored document.
- **Evidence:** `repos/bill-edit.js:37,47,58-60` (verified); `core/records.js:64-73` (verified); `utils/calc/billing.js:682-683` (verified); `firestore.rules:259-262`.
- **Why:** A silent lost update on a ledger document (party attribution, date or line detail), though not on the money totals.
- **Impact:** Rare (edit window ~2 days, few editors, same-total edits only). The edit record shows both edits to whoever reads it.
- **Recommendation:** Capture the loaded `editCount` with the form. In the transaction, throw `conflict` when `stored.editCount !== loadedEditCount`. Add a Jest test with two stale editors. This is a one-line client fix.
- **Alternatives:** Field-level merge of non-overlapping edits; accept, given the totals are protected.
- **Complexity:** S · **Immediate action:** **Yes** (N12)

#### F-22 · P3 (P2 if GST serials apply) · Bill numbers not allocated atomically with the bill (DATA-7, REL G3)
- **Current design:**
  - Online, `generateBillNumber` increments `counters/{P|S|W}{YYYYMMDD}` in a transaction *before and separate from* the bill write.
  - Offline, or when the counter transaction times out, it issues a device-scoped number `{prefix}{date}-{device}-{seq}`.
  - The date is device-local.
- **Problem:** Gaps when a save fails after the counter commits (or a timed-out counter commits late). Two formats. Duplicates are only *detected* (`warnDuplicateBillNumbers`). Device timezone errors shift the date part.
- **Evidence:** `repos/counters.js:33-56` (transaction); `utils/helpers.js:314-345` (`:328-341` online-or-fallback), `:379-390`; `core/history-window.js:167`; D-021.
- **Why:** Fine for internal receipts. If GST tax invoices apply, CGST Rule 46(b) allows multiple series, but each must be consecutive, unique per financial year and at most 16 characters. The current offline number (`S20261126-XYZ-001`, `utils/helpers.js:397`) is 17 characters.
- **Impact:** Possible compliance issue or customer confusion. No money impact.
- **Recommendation: two protocols; online availability must never be a prerequisite for issuing an offline bill.**
  - **Online protocol:** allocate the number **inside** the create-only bill transaction (as Rentals does for receipts, `rentals/rent-store.js:456-487`), with an Asia/Kolkata date and a per-FY counter if GST applies.
  - **Offline protocol:** keep the durable queued creation, but issue numbers from a **durable per-device, per-financial-year series** of at most 16 characters (e.g. `S2611-XYZ-0001`) that is a valid series in its own right. **Never renumber after sync**, because the printed receipt is the invoice.
- **Alternatives:** Keep the current scheme and document "numbers are not a gapless serial". A per-device range reservation (blocks of numbers leased online for offline use).
- **Complexity:** S–M · **Immediate action:** No (Y if GST applies; Later, L5)

#### F-23 · P3 · `openDue` is client-computed and only partly rule-checked; repaired by full reads (DATA-8; lowered back to P3 after verification)
- **Current design:**
  - Clients set `openDue` in `prepareStockRecord` (`core/history-window.js:341-345`, `hasDue`).
  - On updates that touch `openDue`, the rules forbid setting it false while the due is above ₹0.01 (`clearOk`, `firestore.rules:212-221`).
  - Any fresh full-history read (the weekly forced rebuild, History "all", Statements) re-sets a mismatched `openDue` (`history-window.js:397` → `legacy-scan.js:99-104`). The rules allow this as bookkeeping (`bookkeepingOnly`, `clearOk:215`).
  - On create, the `timestamp` type is enforced only when `enteredAt` is present (`firestore.rules:282`).
- **Problem:** A buggy, old or modified client can create a due bill with `openDue` false or missing. Once the bill leaves the ~1.5-month window, it is hidden from other phones' Outstanding until the next full read repairs it: at most ~7 days while an owner/manager device is active.
- **Evidence:** `core/history-window.js:341-345,397`; `core/legacy-scan.js:99-104`; `firestore.rules:212-221,277-296`; `core/listeners.js:394-396` (verified).
- **Why:** A due that is temporarily invisible is hard to notice; dues are the main money-at-risk figure.
- **Impact:** Delayed collection of a debt for up to about a week; low probability given the `clientVersion` gate.
- **Recommendation:** A **one-way** rules clause on create and on updates that change `payment`: `!(d.payment.due > 0.0101) || d.openDue == true`. Equality would refuse normal saves. Apply it **outside** the owner bypass (`firestore.rules:1785`) and add rules tests. Keep the weekly full read (or a weekly `openDue` check) until this ships (F-06).
- **Alternatives:** The oracle audit flags `openDue` mismatches in backups (detection only).
- **Complexity:** S (mind the F-18 rules budget) · **Immediate action:** No (Next, X14)

#### F-24 · P3 · No per-document schema version; legacy-shape tolerance everywhere (DATA-9)
- **Current design:** Readers accept every historical shape: five total fields, a `dueAmount` mirror, top-level vs nested payments, many `date` formats, numeric legacy ids. Global version constants exist; there is no per-document `schemaVersion`. Backfills run from owner phones.
- **Problem:** The new project started fresh (D-006), so much of this tolerance may be dead weight. It still adds code paths, rules expressions and figure disagreements.
- **Evidence:** `utils/money.js:286`; `firestore.rules:104-107,296-312`; `repos/expenses.js:111-122`; `core/legacy-scan.js:1-58`; `docs/project/ARCHITECTURE.md:237-250`.
- **Why:** Every new feature must handle N shapes, and migrations spend Spark reads on phones.
- **Impact:** Maintainability and correctness drift.
- **Recommendation:** Audit the latest backup for legacy shapes (`tools/audit`). Normalize them with an Admin script (`tools/migrate`). Add a rules-required `schemaVersion`. Delete the legacy scan and the tolerant branches.
- **Alternatives:** Keep tolerance and freeze it (no new shapes); a lazy upgrade-on-edit.
- **Complexity:** M · **Immediate action:** No (Later, L4)

#### F-25 · P3 · Bulk-settle transaction capped at 100 by callers but not benchmarked; no `fieldOverrides` on large maps (DATA-10)
- **Current design:**
  - (a) `updateBillsInTransaction` reads and updates every selected bill plus one audit entry in **one** transaction. The repo function is uncapped, but its callers cap a settle at **100 bills** (`PARTY_PAY_MAX`, `outstanding.js:53,1288`, with a "settle in parts" message at `:1328`; `COMPLETE_ALL_MAX`, `wholesale-sales.js:63,988`).
  - (b) `firestore.indexes.json` has no `fieldOverrides`.
- **Problem:**
  - (a) The 100-bill cap has never been benchmarked against the real constraints: the 10 MiB request size, transaction duration and contention, and the rules **document-access limit per request** (`get()`/`exists()`/`getAfter()` calls; repeated lookups of the same document count once). There is no fixed 500-write limit since 2023-03-29.
  - (b) Large never-queried map fields (`itemFrequency/global`, `monthStats.items/days/m`, `personalExpenseDays.amounts`) are auto-indexed per leaf, which adds index-write amplification.
- **Evidence:** `repos/bill-payments.js:85-99` (verified); `modules/outstanding.js:53,1288,1328`, `wholesale-sales.js:63,988` (caps; verified); `firestore.indexes.json` (no `fieldOverrides`); `repos/bill-drafts.js:126-138`.
- **Why:** If 100 bills exceed a limit, a large settle fails outright with an opaque error. Index amplification slowly raises write cost and latency.
- **Impact:** A rare hard failure of a money operation; gradual cost creep.
- **Recommendation:**
  - (a) **Benchmark the existing 100-bill cap** on the pinned SDK and against the rules access limits (emulator and dev project); lower it if needed.
  - Add a cap inside `updateBillsInTransaction` too, so future callers can't bypass it.
  - Do *not* silently chunk. Chunking makes "complete all due" non-atomic, which would leave a party partly settled on failure. Chunk only with a designed **resumable, idempotent partial settle** (per-chunk audit, a persisted settle id, safe retry).
  - (b) Add `fieldOverrides` disabling indexing for those map fields.
- **Alternatives:** Settle from the dues digest (F-01) with one summary entry per party (a larger redesign).
- **Complexity:** S (benchmark, cap, overrides) / M (resumable settle) · **Immediate action:** No (Next, X17)

#### F-26 · P3 · Offline cache size unmanaged (DATA-11, PERF-8)
- **Current design:** `enablePersistence({synchronizeTabs:true})` with the default ~40 MB LRU cache; no `cacheSizeBytes` anywhere.
- **Problem:** Full-history loads fill the cache. GC eviction defeats the rebuild resume (which needs earlier pages in the cache) and the listener heal, which raises reads.
- **Evidence:** `firebaseConfig.js:214-222`; `core/rebuild-progress.js` (resume reads cached pages); no `cacheSizeBytes` in `www/`.
- **Why:** A silent read-cost regression once real data crosses ~40 MB.
- **Impact:** Estimated at multi-year 1× or 10× data; magnitude unmeasured (U4).
- **Recommendation:** Diagnostics already reports `storage.estimate()` (`utils/perf-probe.js:169-181`); add it to the TIP flush; set `cacheSizeBytes` deliberately (e.g. 100 MB) once real sizes are known; keep full history in memory only transiently.
- **Alternatives:** `CACHE_SIZE_UNLIMITED` (risk of filling the device); rely on F-06 to remove most full-history loads.
- **Complexity:** S · **Immediate action:** No (Next, X17)

#### F-27 · P3 · Self-registration with unverified email can impersonate in the approval queue (SEC-3)
- **Current design:** `canCreateProfile` requires the profile email to equal the token email but never checks `email_verified`. The client registers with `createUserWithEmailAndPassword` and never reads `emailVerified`. Owners approve from name and email.
- **Problem:** Anyone can register with an employee's or co-owner's address (if unused) and appear as that person in the pending list.
- **Evidence:** `firestore.rules:822-834` (verified); `auth/authentication.js:241-246,583-595`.
- **Why:** Approval is a human decision based on spoofable data.
- **Impact:** A stranger gets member-level read access to the whole ledger (F-10) if approved by mistake.
- **Recommendation:** Require `request.auth.token.email_verified == true` for non-`bahi.invalid` accounts, or show "unverified" prominently in the approval UI. Longer term: owner-created worker accounts plus Google sign-in, then disable public sign-up.
- **Alternatives:** An out-of-band confirmation code given by the owner in person.
- **Complexity:** S–M · **Immediate action:** No (Later, L6)

#### F-28 · P3 · Client trusted for computed money values (SEC-5)
- **Current design:** The rules check number formats, non-negativity, payment parts ≤ total and backdating, but not Σ(items × rate) + labour = total. Cash close accepts any client `expectedBalance`/`difference`.
- **Problem:** A modified client, or REST with a member token, can store internally inconsistent bills and cash differences that hide a shortage.
- **Evidence:** `firestore.rules:157-171,277-296,400-447`.
- **Why:** Without server code, the rules are the only server check, and array sums are hard to express there.
- **Impact:** Integrity of reports and cash reconciliation depends on trusted clients.
- **Recommendation:** Reports should recompute and never trust the stored `difference` (to verify, U22). Schedule the existing `audit:numbers` oracle to flag `grandTotal ≠ Σ items`. On Blaze, finalise bills in a callable.
- **Alternatives:** Accept and document it.
- **Complexity:** S (audit) / L (server finalisation) · **Immediate action:** No

#### F-29 · P3 · Capacitor `allowNavigation` wildcards; APK has no CSP (SEC-8)
- **Current design:** `server.allowNavigation: ["*.firebaseapp.com", "*.googleapis.com", "*.gstatic.com"]`; no CSP in the APK.
- **Problem:** These wildcards include attacker-hostable origins (any Firebase Hosting site, public GCS buckets). If any navigation reaches them, a third-party page gets the Capacitor bridge.
- **Evidence:** `capacitor.config.json:7-11` (verified); AndroidManifest (contacts, audio permissions).
- **Why:** Native plugins (contacts, files, printer) become reachable from foreign content.
- **Impact:** Conditional on a navigation primitive (U23); if triggered, contact exfiltration.
- **Recommendation:** Narrow to the exact authDomain and the hosts actually needed; add a meta CSP for the APK.
- **Alternatives:** Intercept navigation in the native shell and open foreign URLs in the system browser.
- **Complexity:** S · **Immediate action:** No (Next, X18)

#### F-30 · P3 · Audit trail client-authored and deletable; owners bypass bill validation (SEC-9)
- **Current design:**
  - `auditLogs` are create-only with self-attribution, but written at the client's discretion (`details` is any map).
  - Owners may delete audit entries older than 90 days.
  - Owners create bills without `validBillCreate` and can void → delete.
  - Backups are kept 60 days.
- **Problem:** No append-only, externally anchored evidence. With up to 20 owners, one owner can fabricate or erase history the others rely on.
- **Evidence:** `firestore.rules:931-950,2196`; `:1785` (verified owner bypass); `:637-640`; `firestore-backup.yml:118`.
- **Why:** Weak non-repudiation for disputes or tax scrutiny (books are kept 6–8 years).
- **Impact:** Audit value limited to honest actors.
- **Recommendation:** Apply `validBillCreate` to owners (or only behind a migration flag); retain audit entries ≥1 year (statutory period to confirm, U37); keep long-term encrypted backups; an optional hash chain verified by the backup job.
- **Alternatives:** Export audit logs to an owner-controlled, append-only store.
- **Complexity:** S–M · **Immediate action:** No (Next, X14 for the rules parts)

#### F-31 · P3 · No DPDP Act notice, retention schedule or breach procedure (SEC-13)
- **Current design:** The app stores customer, tenant and staff names, tenant mobile numbers, telemetry (URL, UA, stack), Crashlytics data, and public tenant pages. Backups are encrypted.
- **Problem:** The docs have partial privacy and retention notes (`docs/security.md:26-28`, `docs/error-reporting.md:67-72`). The gap is the in-app notice, consent, erasure and a breach procedure.
- **Evidence:** `firestore.rules` `validRentTenant` (`rentMobile`), `:964-985` (telemetry); AndroidManifest (Crashlytics); no privacy/consent strings in the HTML.
- **Why:** Under DPDP the business is a Data Fiduciary for customer, tenant and employee data. The DPDP Rules 2025 were notified on 13 Nov 2025; notice and consent duties apply from **13 May 2027**, which is the deadline.
- **Impact:** Compliance exposure; breach handling would be improvised.
- **Recommendation:** An in-app notice (EN/HI), a retention table, a breach-response note, minimal `rent_public` content, no phone numbers in telemetry.
- **Alternatives:** A notice outside the app (a printed notice at the shop) plus the internal docs.
- **Complexity:** S–M · **Immediate action:** No (Next, X19)

#### F-32 · P3 (P2 if live PII) · Shared write-capable login in the old project unverified (#101) (SEC-11)
- **Current design:** The migration tool denylists `staging-readonly@`/`staging-owner@aadhat.local` and removes them from the new project. Disabling them in `aadhat-management` is a manual owner step.
- **Problem:** The old project's state can't be seen from code. `staging-readonly@` is "an approved member with write access"; `staging-owner@` has the owner role.
- **Evidence:** `tools/migrate/lib/service-accounts.js:5-17`; `docs/happa-go-live.md:270-275`; `AGENTS.md:745-748`.
- **Why:** A forgotten credential to a project that may still hold real customer data.
- **Impact:** Possible exposure of historical PII.
- **Recommendation:** The owner confirms in the old console and closes #101 with evidence; lock down or delete the old project once it is no longer the backup source.
- **Alternatives:** Delete the old project outright after a final export.
- **Complexity:** S · **Immediate action:** **Yes** (N15)

#### F-33 · P3 · Day keys from device clock and timezone; no upper bound on bill time (REL-10)
- **Current design:** Bill numbers and "today" use the device-local `new Date()`. The rules bound `timestamp` relative to `enteredAt` (both client-supplied) and, for non-owner cash bills, `enteredAt ≥ now − 3 d`, but set no upper bound.
- **Problem:** The daily startup clock check (#115, `utils/clock-skew.js:110-130`) warns about a wrong clock, but nothing covers a wrong timezone, and nothing blocks saving. A phone with a wrong clock or a non-IST timezone can file bills on the wrong day or in the future. Omitting `enteredAt` skips all bill-time checks (`firestore.rules:281,285`).
- **Evidence:** `utils/helpers.js:314-321`; `firestore.rules:280-290` (verified); `:1045,1136` (some IST maths); `utils/clock-skew.js:118-135`.
- **Why:** Day totals and the cash drawer are keyed by day.
- **Impact:** Wrong-day bills and drawer mismatches; rare.
- **Recommendation:** Rules clause `enteredAt <= request.time.toMillis() + 86400000`; one Asia/Kolkata day helper; an anomaly flag on a large `createdAt` vs `enteredAt` skew.
- **Alternatives:** Block saving when the last online clock check failed (hurts offline use).
- **Complexity:** S · **Immediate action:** No (Next, X14)

#### F-34 · P3 · Listeners that fail after startup are never resubscribed (REL-11)
- **Current design:** `onError` sets `live.failed = true`; heal skips failed listeners.
- **Problem:** Any terminal listener error leaves that data stale until the app restarts.
- **Evidence:** `core/listeners.js:275-300` (`:277`), `:309-311` (verified).
- **Why:** The app is often left open all day.
- **Impact:** Stale figures without an obvious reason.
- **Recommendation:** On non-permission errors, resubscribe with backoff (30 s, 2 min, 10 min); show "not updated" on the freshness pill meanwhile.
- **Alternatives:** Prompt the user to reload after N minutes of failure.
- **Complexity:** S · **Immediate action:** No (Next, X16)

#### F-35 · P3 · Late changes to a closed cash day are flagged only for today's session (REL G4; overstated, corrected)
- **Current design:** Closing a cash day writes close fields (last writer wins). Due-payment and deposit legs are appended with `arrayUnion` and can arrive later from offline devices.
- **Problem:** Showing close-time figures for a closed day is **by design** (`utils/calc/cash.js:195-200`). The AC6 number check already flags a mismatch between the stored expected cash and a recomputation, but only for **today's** session (`utils/number-checks.js:202-220`). A late leg or bill change on a past closed day is not flagged.
- **Evidence:** `repos/cash-sessions.js:80-84`; `firestore.rules:415-447`; `utils/calc/cash.js:195-200`; `utils/number-checks.js:202-220` (verified).
- **Why:** The owner reviewing cash history can't tell that a past day changed after close.
- **Impact:** Confusing or misleading cash figures; no data loss.
- **Recommendation:** Extend AC6 to past closed days, and flag "changed after close" in cash history.
- **Alternatives:** Refuse legs on closed days for non-owners (pushes the problem into F-03 recovery); accept as is.
- **Complexity:** S · **Immediate action:** No (Next, X16)

#### F-37 · P3 · Import direction unchecked: several upward edges and 3 cycles; `utils/` exempt by folder (ARCH-4, ARCH-13)
- **Current design:** The architecture guard counts Firestore calls and money/date maths per file, but not import direction. `__tests__/data-layer-load-order.test.js` (acorn) already guards the 12-file facade cycle against load-time (TDZ) use. `utils/**` is exempt from the moneyMath/dateMath checks by folder.
- **Problem:**
  - Upward edges, e.g. `core/history-window.js:22`, `core/listeners.js:15`, `repos/bill-save.js:16` → `ui/sync-status.js`, and `utils/helpers.js` → `repos/counters.js`.
  - A 12-file cycle through the facade and two more cycles.
  - Several impure `utils/` files (DOM, storage, state) pass the guard.
- **Evidence:** `firestore-service.js:11-35`; `www/js/__tests__/data-layer-load-order.test.js`; ARCH lane §0 scan (counts not re-verified); docs/project/ARCHITECTURE.md §6 exemption table.
- **Why:** Upward edges couple the data layer to UI. The load-order test protects startup, but not dependency direction. The main money/date guard is weakened by the folder exemption.
- **Impact:** Fragile startup order; coupling grows quietly.
- **Recommendation:** `sync:*` events instead of UI imports; repos stop importing the facade; extend the existing acorn load-order test to check import direction (with a baseline); exempt by list or `@pure` marker, not by folder.
- **Alternatives:** dependency-cruiser (one more dev dependency).
- **Complexity:** S–M · **Immediate action:** No (Later, L3)

#### F-38 · P3 · Firebase SDK pinned at 10.7.1 compat, with workarounds coupled to internals (ARCH-6)
- **Current design:** Vendored compat 10.7.1 (Dec 2023) plus modular 13.2.0 for AI; the meter patches compat prototypes; target-heal relies on local-store behaviour; legacy `enablePersistence`.
- **Problem:** Each upgrade must re-check the prototype patches and cache behaviour. The longer the pin, the bigger the jump. Two majors ship.
- **Evidence:** `firestore-meter.js:224-240`; `core/target-heal.js:1-20`; `firebaseConfig.js:212-214`; `www/vendor/README.md`.
- **Why:** Missed persistence and security fixes; a possible forced migration if compat is removed.
- **Impact:** Rising upgrade cost.
- **Recommendation:** A time-boxed upgrade spike on `bahi-happa-dev` with E2E and the bench; meter tests that fail loudly when the prototypes change; a yearly cadence in D-002.
- **Alternatives:** Move straight to the modular SDK (bigger bang, smaller bundle).
- **Complexity:** M · **Immediate action:** No (Later, L2)

#### F-39 · P3 · Project-per-shop tenancy is implicit; onboarding manual and hard-coded (ARCH-7, OPS-15, PERF-12, DATA-5 tenancy part)
- **Current design:** No tenant key. One Firebase project per shop, chosen at build time. The APK is baked to one project. The push sender has `PROJECTS` hard-coded and sweeps all projects serially under one lock. Workflows name per-project secrets.
- **Problem:** A new shop needs ~6–8 manual edits (project, target JSON, secrets, Apps Script, APK, workflows, download page).
- **Evidence:** `push-sender/Core.js:9` (verified); `Main.js:93-112`; `android-release.yml:393-394`; `firebase-hosting-merge.yml:106,114`; `scripts/happa-config.js:33-60`.
- **Why:** Ops toil and drift grow linearly with shops.
- **Impact:** Low today (one shop); significant at ~10 shops.
- **Recommendation:** Record silo-per-shop as a decision; `scripts/new-shop.js`; a workflow matrix over `config/targets/*`; projects in Script Properties; per-project push at 10+ shops. Don't move to shared-schema multi-tenancy below ~20 shops.
- **Alternatives:** A shared project with a `shopId` prefix (one quota, big rewrite, shared blast radius).
- **Complexity:** M · **Immediate action:** No, trigger: a second shop is planned (L8)

#### F-40 · P3 · Architecture, performance and agent docs have drifted from the code (ARCH-8, PERF-13)
- **Current design:** A 46 KB docs/project/ARCHITECTURE.md mixes current state, a review log and plans; AGENTS.md (882 lines, 808 non-blank) gives rules to AI agents.
- **Problem:** About 20 contradictions with the code (§3.4, D1–D20).
- **Evidence:** `docs/project/ARCHITECTURE.md:3,16,20,74`; `AGENTS.md:88-91,113-114`; `README.md:101-106`; DECISIONS index missing D-024; `docs/startup-cached-first.md`.
- **Why:** The main contributors follow these docs as rules.
- **Impact:** Wrong changes; wasted review cycles.
- **Recommendation:** A 1–2 page "current architecture" with generated metrics; archive the review log; fix AGENTS rules 3, 4 and 7; a CI check for references to missing files.
- **Alternatives:** Delete stale sections without replacement.
- **Complexity:** S · **Immediate action:** **Yes** (N16)

#### F-41 · P3 · No stamp step; tests and spikes ship; manual three-place cache bump (ARCH-10, OPS-10, PERF-6)
- **Current design:** Hosting serves all of `www/` (ignore list: `firebase.json`, dotfiles, `node_modules`); Capacitor copies all of `www/`. Every release bumps `?v=`, `BUILD_ID` and `CACHE_NAME` by hand; the 353-entry precache list is hand-kept.
- **Problem:** `www/js/__tests__` (258 files, 3.46 MB committed) and `www/spike/` are public and in the APK (`www/screenshots/` is legitimately used by the PWA manifest). Parallel PRs conflict on the version lines.
- **Evidence:** `firebase.json:8-13` (verified); `capacitor.config.json:4`; `android/app/build.gradle:21`; `android-release.yml:283`; `AGENTS.md:262-276`.
- **Why:** Bigger APK and uploads; public test fixtures; merge churn.
- **Impact:** Low runtime impact; real developer friction.
- **Recommendation:** Now: add `**/__tests__/**` and `spike/**` to the Hosting `ignore` (**not** `screenshots/`: `manifest.webmanifest:26-28` uses it for PWA install), and add `<dir>__tests__:<dir>spike` (aapt syntax) to `ignoreAssetsPattern` (`android/app/build.gradle:21`). Next: a deploy-time stamp script (content hash into the three places, generated precache manifest).
- **Alternatives:** Move tests out of `www/`; full Vite bundling (contradicts D-001).
- **Complexity:** S / M · **Immediate action:** **Yes** (ignore list, N13)

#### F-42 · P3 · 2.4 MB of unminified eager JS; main pages not code-split (PERF-5)
- **Current design:** Native ES modules, no minifier. Billing, Outstanding, Cash, Settings, History, Items, Printer and Day are statically imported. Only the chosen language's catalogue loads before the first screen (`en` default, 427 KB if Hindi); the other loads at idle after the app is shown (`i18n/index.js:15`; `main.js:72,803-805`).
- **Problem:** 210 modules / 2.38 MB in the eager graph, plus the 505 KB SDK, parsed on low-end CPUs.
- **Evidence:** PERF §1.1 measurements; `index.html:36-43`; `i18n/lang-catalogues.js:16`; `i18n/hi.js` 427,229 B (verified).
- **Why:** Compile cost scales with bytes.
- **Impact:** Estimated a few hundred ms on a cold start on low-end phones (unmeasured, U5).
- **Recommendation:** Per-file `esbuild --minify` (no bundling) in deploy and `cap sync`; lazy page imports via `TemplateLoader.ensurePage`; validate with a reference-phone trace.
- **Alternatives:** Strip comments only at deploy time.
- **Complexity:** M · **Immediate action:** No (Next, X10)

#### F-43 · P3 · Money-critical modules have the weakest mutation scores; gates not enforced (OPS-11)
- **Current design:** Strong test layers, but coverage thresholds are never run in CI, Stryker is non-blocking, and E2E blocks service workers and retries once.
- **Problem:** Mutation scores (run 45102870611 on `deab691`, 23 Nov; not re-run at `ce2207f`): `utils/calc/billing.js` 63% (190 no-coverage), `utils/money.js` 75.6%, `rent-math.js` 79.6%. The SW update path is untested; flakes are hidden by retries.
- **Evidence:** Run 45102870611; `ci.yml:65`; `jest.config.js:46-90`; `stryker.config.json:13-28,34`; `playwright.config.js`.
- **Why:** False confidence on exactly the code that computes bills.
- **Impact:** Silent arithmetic regressions are possible.
- **Recommendation:** A Stryker `break` threshold at the current score, ratcheted up; `--coverage` in CI or delete the dead thresholds; one SW-enabled E2E spec; report flaky retries.
- **Alternatives:** More oracle/property tests targeted at the surviving mutants.
- **Complexity:** S–M · **Immediate action:** No (Next, X15)

#### F-44 · P3 · Index deploys not sequenced to READY; CI SA reportedly lacks Index Admin (OPS-12)
- **Current design:** Rules and indexes deploy before Hosting; `firebase deploy` returns once index creation starts.
- **Problem:** Per the workflow comments, the prod key reportedly lacks Index Admin (repository-documented; IAM verification pending, U16), so index changes fail and block Hosting. New queries can fail while indexes build.
- **Evidence:** `firestore-rules-deploy.yml:30-35,113-129`; `docs/release-checklist.md:151-152`.
- **Why:** Manual steps and `FAILED_PRECONDITION` windows.
- **Impact:** Deploy friction; brief query failures after index changes.
- **Recommendation:** Grant Index Admin + Service Usage Consumer to the scoped deploy SA; poll `tools/ci/indexes-live.js` until READY before Hosting.
- **Alternatives:** Deploy indexes in a separate, earlier PR.
- **Complexity:** S · **Immediate action:** No (Next, X6)

#### F-45 · P3 · CI sprawl; push-sender deploy is a no-op, so the live script drifts (OPS-13)
- **Current design:** 16 workflows, ~160 runs/day.
- **Problem:** Jest runs 3–4× per change; `migration-e2e` still runs on nearly every PR; `review-rules` is separate; `push-sender-deploy` does nothing (secrets unset), so the live Apps Script can differ from `push-sender/`; `firebase-tools@latest`.
- **Evidence:** §11.2 inventory; run statistics; `push-sender-deploy.yml`; `firebase-tools` resolved at run time: `e2e.yml:92`, `firestore-rules-deploy.yml:124,160`.
- **Why:** Maintenance load for one person; drift in a privileged component.
- **Impact:** $0 while public; ~US$250–300/mo if the repo goes private (estimate; job-minutes not measured).
- **Recommendation:** Fold `review-rules` into CI; preview `needs` CI; `migration-e2e` nightly/manual; fix or delete the push-sender deploy and document the manual path; pin versions.
- **Alternatives:** Leave as is while the repo stays public.
- **Complexity:** S · **Immediate action:** No (Next, X20)

#### F-46 · P3 · Rollback runbooks asymmetric; no deploy-freeze switch (OPS-14)
- **Current design:** Hosting: console rollback or a revert PR. Rules: no runbook. Data: restore only. APK: fix forward. CI refuses to redeploy old SHAs.
- **Problem:** A console Hosting rollback is undone by the next merge; rolling rules back alone can recreate #196 (writes refused).
- **Evidence:** `tools/ci/current-head.sh:1-20`; `firebase-hosting-merge.yml:11-25`; `docs/release-checklist.md:3-6,154-163`.
- **Why:** Rollback under pressure without a runbook risks a second incident.
- **Impact:** Longer and riskier incidents.
- **Recommendation:** A one-page layered runbook (Hosting first, then rules, never rules alone); a repo-variable deploy freeze checked by the merge workflow.
- **Alternatives:** Revert-PR-only policy.
- **Complexity:** S · **Immediate action:** No (Next, X20)

#### F-47 · P3 · Photo-of-weights decodes the full-resolution image first (PERF-9)
- **Current design:** `createImageBitmap(file)` at full size, then a canvas of at most 1600 px, sent to Firebase AI Logic.
- **Problem:** A 48 MP photo decodes to a ~190 MB bitmap (estimate).
- **Evidence:** `modules/photo-weights.js:55-61`; `utils/photo-weights.js:12-18`.
- **Why:** OOM or renderer kill on 2–3 GB phones.
- **Impact:** A crash or reload mid-bill (auto-save mitigates part of it).
- **Recommendation:** `createImageBitmap(file, {resizeWidth, resizeHeight, resizeQuality:'medium'})`, or a lower capture resolution from the Camera plugin.
- **Alternatives:** Decode in a worker with `OffscreenCanvas`.
- **Complexity:** S · **Immediate action:** No (Later, L10)

#### F-48 · P3 · Bench covers one data size on a co-located emulator (PERF-10)
- **Current design:** A nightly 3-year synthetic shop (5 items, ~380 B docs), 4× CPU, no network throttling, SW blocked; budgets ~3× the product budget; `firebase-tools@latest`.
- **Problem:** The nightly run uses one size (the size knobs exist but aren't exposed in the workflow); no memory, long-task or network metrics.
- **Evidence:** `tests/bench/dataset.js:36-60`; `tools/bench/budgets.json`; `playwright.bench.config.js:24-41`; `bench.yml:52-54`.
- **Why:** None of the §5.3 cliffs would be seen before users hit them.
- **Impact:** Late discovery of scale regressions.
- **Recommendation:** `BENCH_YEARS`/`BENCH_ACTIVITY` already exist (`tests/bench/global-setup.js:4,15-16`; `dataset.js:36`): expose them as `bench.yml` inputs and add a weekly 10× run (report-only); add memory, long tasks and Fast-3G; tighten `firstTodayMs` toward 4 s; pin versions; add the quota-reset/resume simulation from F-06.
- **Alternatives:** A manual quarterly scale test.
- **Complexity:** S–M · **Immediate action:** **Yes** (N17)

#### F-36 · P4 · Dead, typeof-guarded `window.app.finance` calls and sideways page-to-page `window.app` calls (registry test exists) (ARCH-3; corrected from P3 at the §20 revalidation: false positive)
- **Current design:** ~690 lines of `window.app` wrappers; 384 `data-on*` bindings plus JS-generated ones; ~120–130 `window.app` accesses outside `main.js` and tests (131 raw matches including comments); rentals mutates the global later. `www/js/__tests__/window-app-registry.test.js` (added in `0a48a6b5`, #89, an ancestor of `ce2207f`) already statically checks that every `onclick`/`data-on*` binding names a registered `window.app` method; `inline-handlers.test.js` checks that bindings parse, and an unresolved binding is reported at runtime via `reportError`.
- **Problem:** The original claim (no static resolution check) was a **false positive**. What remains is minor: dead `window.app.finance` calls for a retired page, which are `typeof`-guarded no-ops, and pages calling each other sideways through `window.app` instead of imports or events.
- **Evidence:** `modules/billing.js:2209` (`window.app.finance.calculateOverview()`, `typeof`-guarded); `www/js/__tests__/window-app-registry.test.js` (the existing static registry check).
- **Why:** Dead calls mislead readers; sideways calls hide page-to-page coupling behind the global.
- **Impact:** Low: no broken buttons (the registry test catches renames); some maintainability cost.
- **Recommendation:** Delete the dead `window.app.finance` calls; replace sideways page-to-page calls with imports or events (Later, L3). No new test is needed.
- **Alternatives:** Per-page `addEventListener` binding.
- **Complexity:** S (dead calls) / M (sideways calls) · **Immediate action:** No (Later, L3)

#### F-49 · P4 · Wide mixin facade (ARCH-12)
- **Current design:** 23 method objects are spread into one `FirebaseService` (~198 methods, 125 used outside `firebase/`).
- **Problem:** A later key silently overrides an earlier one; no test guards it. The facade is also the cause of the import cycle.
- **Evidence:** `firestore-service.js:51-127` (spreads at :70-126).
- **Why:** It hides dependencies; a collision would be a silent behaviour change.
- **Impact:** Low (no collisions today).
- **Recommendation:** A test asserting unique keys; new code imports the specific repo.
- **Alternatives:** None justified beyond the test.
- **Complexity:** S · **Immediate action:** No (Later, L10)

#### F-50 · P4 · Process and documentation weight out of proportion (ARCH-14; preference)
- **Current design:** AGENTS.md is 882 lines (808 non-blank); docs/project/ARCHITECTURE.md is 46 KB; extensive prose guardrails.
- **Problem:** Prose competes with the code as the source of truth and drives F-40.
- **Evidence:** File sizes; D1–D20 (§3.4).
- **Why:** Maintenance cost of the docs themselves.
- **Impact:** Indirect (drift).
- **Recommendation:** Keep the executable guards; trim AGENTS.md to ~300 lines of rules plus links; generate metrics.
- **Alternatives:** Leave as is (preference).
- **Complexity:** S · **Immediate action:** No (Later, L9)

#### F-51 · P4 · Unused whole-collection read and whole-document overwrite APIs (DATA-12)
- **Current design:** `loadCashSessions()` reads every cash day; `updateCashSession()` does a whole-document `set()`.
- **Problem:** The second would clobber `arrayUnion` legs from other phones. The rules limit non-owners to append/close/late count (`firestore.rules:1842-1850`), so only an owner call could overwrite legs. Neither has a caller.
- **Evidence:** `repos/cash-days.js:23-26,116-122`; no callers outside the file.
- **Why:** A defect-in-waiting for the next person who finds them.
- **Impact:** None today.
- **Recommendation:** Delete both; add them to the guard list.
- **Alternatives:** None justified.
- **Complexity:** S · **Immediate action:** No (Later, L10)

#### F-52 · P4 · Money as JS float rupees with `round2` (DATA-13; preference/future)
- **Current design:** Amounts are numbers in rupees; new amounts are whole rupees; `round2` with an EPSILON nudge; rules tolerances ±0.0101.
- **Problem:** Float error in long sums, mitigated by rounding at each figure.
- **Evidence:** `utils/money.js:16-23,263-274`; `utils/calc/billing.js:10-32`; `firestore.rules:199-216` (tolerances), `:131-161` (paise checks).
- **Why:** Acceptable at these magnitudes, with oracle checks.
- **Impact:** None observed.
- **Recommendation:** Keep. If GST/paise tax or multi-currency arrive, store integer paise for new docs behind `schemaVersion`.
- **Alternatives:** A decimal library (adds weight).
- **Complexity:** M (if ever) · **Immediate action:** No, trigger: GST/paise tax

#### F-53 · P4 · No ledger retention or close-of-books (DATA-14)
- **Current design:** Bills, expenses and edits are kept forever (D-017); retention exists only for audit, telemetry and notifications.
- **Problem:** Every O(history) path scales with all-time data. At 10× data × 5 years, Spark's 1 GiB storage is reached.
- **Evidence:** `repos/audit-logs.js:58-67`; `repos/telemetry.js:35-42`; `repos/notifications.js:264-282`.
- **Why:** Read paths, not storage cost, are the issue.
- **Impact:** Future only.
- **Recommendation:** Prefer fixing access patterns (F-01, F-06). Optionally a yearly FY close (closing stock, dues carried as opening records) so old FYs leave phone queries while the bills remain.
- **Alternatives:** Delete old data (rejected: audit needs).
- **Complexity:** M · **Immediate action:** No, trigger: docs > ~50k or startup regressions despite the digest

#### F-54 · P4 · `billNumber` changes within the edit window without an edit record (SEC-10, corrected)
- **Current design:** Edit records are required only when `editLoggedFields` change (`items`, `customerName`, totals, `payment`, `date`, `timestamp`, …).
- **Problem:** `billNumber` (and other fields outside the list, such as notes) can be changed by the author or a manager inside the window with no edit record and no allowlist of editable keys. **Correction:** the earlier `partyName` claim is withdrawn. `partyName` is only a field of the in-memory validation draft (`wholesale-sales.js:619-633`), and the persisted `customerName` **is** in `editLoggedFields`.
- **Evidence:** `firestore.rules:58-60` (verified list), `:270`.
- **Why:** A changed bill number can confuse reconciliation and disputes.
- **Impact:** Minor.
- **Recommendation:** Add an allowlist of editable keys to the edit branch, and either make `billNumber` immutable after create or add it to `editLoggedFields` (together with F-57's `userId`/`enteredAt`/`createdAt`).
- **Alternatives:** Detect `billNumber` changes in the oracle audit.
- **Complexity:** S · **Immediate action:** No (Later, L10)

#### F-55 · P4 · Firestore cache and localStorage survive logout (SEC-14)
- **Current design:** Persistent cache enabled; no `clearPersistence()` anywhere; the app lock is a UI cover with a PIN hash.
- **Problem:** On a shared browser, the next person sees the previous user's cached documents offline.
- **Evidence:** `firebaseConfig.js:214`; no `clearPersistence` in `www/js`; `app-lock.js:1-60`.
- **Why:** Offline cache reads are not re-checked against the rules.
- **Impact:** Low for dedicated shop phones; real on shared PCs.
- **Recommendation:** On explicit logout, after pending writes flush, `terminate()` + `clearPersistence()`.
- **Alternatives:** Document "don't use shared browsers".
- **Complexity:** S · **Immediate action:** No (Later, L10)

#### F-56 · P4 · Push delivery is at-most-once (REL-12)
- **Current design:** After the sends, every todo doc is marked `pushed`, including failed ones.
- **Problem:** An FCM failure after one retry is never retried.
- **Evidence:** `push-sender/Core.js:403-420` (verified).
- **Why:** An occasional missed push.
- **Impact:** Low; the in-app bell is the source of truth.
- **Recommendation:** Mark only succeeded or stale sends; let the sweep retry the others up to N times.
- **Alternatives:** Accept.
- **Complexity:** S · **Immediate action:** No (Later, L10)

#### F-57 · P4 · An owner's queued `set()` of a restored copy can re-stamp an identical bill's metadata (REL S8 / #93 residual; corrected and downgraded from P2 after verification)
- **Current design:**
  - A restored auto-save copy reuses the bill id. Online first saves are create-only transactions; offline, or after no answer, the bill is queued as a plain `set()`.
  - A `set()` on an existing document is evaluated by the **update** rule `billUpdateAs` (`firestore.rules:1814-1819`), not by the create-time owner bypass (`:1785`).
- **Problem:**
  - An overwrite with **different content** is refused even for owners. Owners still need `editCount+1` plus an edit record when edit-logged fields change (`firestore.rules:58-60,259-262,270,273`), and a `payments[]` change must append exactly one entry (`:173-182,231,264`). Rules tests confirm both (`rules-tests/test.js:490,612-615`). Such a refusal is then an F-03 case (a refused queued write).
  - Only an **owner's** copy whose edit-logged fields and payments are **identical** gets through. A non-owner's copy is refused, because its `serverTimestamp` `createdAt` differs and `firestore.rules:269` requires an equal `createdAt` for non-owners. That write silently re-stamps `createdAt`, `billNumber`, `userId` and `enteredAt`, which are not edit-logged and are owner-changeable.
  - The "saved on two phones" toast is shown via `lateCreateOutcome` after a refusal, and also via `watchLateCreate` when an abandoned create-only transaction resolves (`repos/bill-save.js:319-349`).
  - `docs/project/ARCHITECTURE.md:275` (item c) states that an owner's restored copy "replaces the bill". That contradicts the rules tests and should be corrected.
- **Evidence:** `firestore.rules:1785,1814-1819,58-60,173-182,231,259-273` (verified); `rules-tests/test.js:490,612-615,645` (verified; :645 owner `payments[]` append-only); `repos/bill-save.js:236-242,319-349` (verified); `docs/project/ARCHITECTURE.md:275`.
- **Why:** Metadata drift (bill number, creator, entry time) on an otherwise identical bill. There is no money or line change.
- **Impact:** Low: confusing audit metadata in a rare case.
- **Recommendation:** Fix the doc (`docs/project/ARCHITECTURE.md:275`). Optionally make `billNumber`, `userId` and `enteredAt` immutable after create in the rules (with F-54), and let the F-03 journal detect refused restored copies.
- **Alternatives:** Accept.
- **Complexity:** S · **Immediate action:** **Yes** (doc fix, N20)

### 14.6 Evidence spot-check

The following references were re-opened at `ce2207f` for this report:

| # | Reference | Claim | Result |
|---|---|---|---|
| 1 | `push-sender/appsscript.json` | `ANYONE_ANONYMOUS`, `USER_DEPLOYING`, `datastore` scope | ✅ Holds |
| 2 | `push-sender/Main.js:12,53-87` | 60/min global cap, no daily cap, dedupe, then `handleEvent` | ✅ Holds |
| 3 | `push-sender/Core.js:12,308-334,425-427` | Any `[\w-]{1,120}` `eventId`; each call runs `runQuery` | ✅ Holds |
| 4 | `happa.config.json` push URL | Public in the repo | ✅ Holds. The line is **8**, not 7 as one lane cited (corrected) |
| 5 | `firestore.rules:285-290`, `:1782-1785` | Non-owner cash bills need `enteredAt >= now - 259200000` (72 h); owners bypass `validBillCreate` | ✅ Holds when `enteredAt` is present (omitting it skips the check, F-33); owner bypass added after the critic's review |
| 6 | `write-settle.js:78-97` | Post-release failure → `console.error` + toast only | ✅ Holds |
| 7 | `retail-sale.js:842` | Print starts at `onWriteIssued` | ✅ Holds |
| 8 | `sw-register.js:6-11` | Unconditional `location.reload()` on `controllerchange` | ✅ Holds |
| 9 | `service-worker.js:379-388,452-465` | Per-file catch, `skipWaiting`, old caches deleted | ✅ Holds. Lanes cited ranges 378-392 / 383-389; exact lines used here |
| 10 | `listeners.js:394-396` | Unbounded `openDue` query on every start | ✅ Holds |
| 11 | `firestore.rules:173-182,196-205,264` | Payment branch checks arithmetic only; entry attribution unchecked | ✅ Holds |
| 12 | `firestore.rules:746-760` | `canReadRecord` falls through to `true` | ✅ Holds |
| 13 | `firestore.rules:2098-2107` | Devices: no approval check; `kinds` unbounded | ✅ Holds |
| 14 | `firestore.rules:1785` | Owner bill create bypasses `validBillCreate` | ✅ Holds |
| 15 | `firestore.rules:822-834` | No `email_verified` check | ✅ Holds |
| 16 | `firebase.json:8-13` | Hosting ignore lacks `__tests__` | ✅ Holds; `www/js/__tests__` = 258 files / 3.46 MB committed |
| 17 | `firestore-backup.yml:68,81` | Backup falls back to the deploy (Admin) key | ✅ Holds |
| 18 | `firebase-hosting-merge.yml:99-114` | Only `npm test` before `action-hosting-deploy@v0` | ✅ Holds |
| 19 | GitHub `branches/main` | Unprotected | ✅ Holds (`protected: false`; rulesets `[]`) |
| 20 | `stock-checkpoint.js:40`; `rebuild-progress.js:34` | 7-day forced rebuild; 24 h progress expiry | ✅ Holds |
| 21 | `core/stock.js:116-118` | Fallback `ensureHistoryFrom(null)` | ✅ Holds |
| 22 | `repos/bill-edit.js:47,58` | Conflict check on payment signature only | ✅ Holds. Contradicts REL G4's "optimistic `editCount`" claim (corrected in F-21) |
| 23 | `repos/bill-payments.js:85-99` | Unchunked bulk transaction | ✅ Holds |
| 24 | `backup-lib.js:181-190` | Weekly above `weeklyAbove`, none above `hardMax` | ✅ Holds |
| 25 | `scripts/check-rules-size.js:14`; rules size | 126,000 B budget; 124,328 B committed | ✅ Holds. The Windows working copy reads 126,777 B because of CRLF conversion; the committed blob is 124,328 B |
| 26 | `firebaseConfig.js:20-21,214` | `dev_` in the prod project; default persistence | ✅ Holds |
| 27 | `capacitor.config.json:7-11` | Wildcard `allowNavigation` | ✅ Holds |
| 28 | `listeners.js:277,309-311` | `live.failed`; heal skips failed listeners | ✅ Holds |
| 29 | `i18n/hi.js` size | 427,229 B | ✅ Holds |

**Corrections:** two line references were adjusted (rows 4 and 9), and one cross-lane claim was overturned (row 22). Nothing was dropped.

**Re-verification after the critic review.** Each critic item was re-checked against the code before the report changed:
- `repos/bill-save.js:209-263,325-349`: the toast paths (F-57). *Superseded in the false-positive round:* the toast is also reached via `watchLateCreate` (`:319-349`), and an owner's overwrite goes through the update rule, so F-57 was corrected to P4.
- `firestore.rules:285-290` vs `:1782-1785`: the owner bypass (F-03).
- `utils/helpers.js:323-341`: the offline device-number fallback (F-22).
- `firestore.rules:58-60` and `wholesale-sales.js:619-633`: `partyName` is a draft field and `customerName` is logged (F-54 corrected).
- `firebase-hosting-merge.yml:64-71,96-114` and `firestore-rules-deploy.yml:82-84`: rules tests run before rules deploys (F-04).
- `tools/backup/alert.js:28-43,124`: three kinds, and an unknown kind falls back to `backup` (F-14).
- `tools/backup/restore-firestore.js:63-105`: a Node Admin-SDK restore in 400-doc batches (F-13).
- `rebuild-progress.js:45-49,72-90` and `stock-checkpoint.js:489-496`: resume conditions (F-06).
- `modules/outstanding.js:1645-1692` and `repos/bill-payments.js:45-59`: write-offs set no `updatedAt` (F-13).

The removal of the 500-write limit (2023-03-29), the rules access limits and the UrlFetch quotas come from Google documentation and were not re-checked against a console.

**False-positive verification round (five verifiers).** Each item was re-checked against the code before the report changed:
- F-57 (update rule, `firestore.rules:1814-1819,259-273`; `rules-tests/test.js:490,612-615`): now P4.
- F-21 (`core/records.js:64-73` includes the total): now P3.
- F-25 (100-bill caller caps).
- F-07 (member approximate fallback, `utils/rebuild-lease.js`; the existing TIP `StockCheckpoint` scenario).
- F-05 (`beforeunload` guard, `main.js:425-430`).
- F-06 (`stock-checkpoint.js:618-626`).
- F-35 (AC6, `utils/number-checks.js:202-220`).
- F-37 (`data-layer-load-order.test.js` exists).
- F-48 (`BENCH_YEARS`/`BENCH_ACTIVITY`, `tests/bench/global-setup.js:4,15-16`).
- F-14 (toasts are reported, `ui/ui-manager.js:399-402`).
- F-11 (APK WebView runs at `https://localhost`, `docs/security.md:291`).
- Pricing basis: asia-south1 (`docs/happa-go-live.md:8,51`). *Round 2: that doc describes the predecessor project, so the region is now marked assumed (U9).*
- The 21 Oct incident was in the old project (`docs/read-budget.md:9-12`).
- Line references corrected (R1/R2).

Recounts: `AppState.` uses reproduced (1,037 in 87 non-test files); `window.app` outside `main.js` gives 131 raw matches (incl. comments) vs the verifier's ~120, reported as ~120–130.

**Round-2 verification (four verifiers).** Re-checked against the code before changing the report:
- `history-window.js:341-345,397` and `legacy-scan.js:99-104`: F-23 repair path, so F-23 is P3.
- `main.js:388-415` and `telemetry.js:165-201`: F-14, so don't call `init()`.
- `manifest.webmanifest:26-28`: F-41, keep `screenshots/`.
- `push-sender/Main.js:77-78,95-96`: the lock contention in F-02.
- `docs/notifications.md:131-132,196`: the consumer sender account.
- `firestore.rules:9-12`: anonymous requests short-circuit.
- `firestore.rules:1842-1850`: F-51.
- `index.html:65` and `firebase.json:54`: the CSP.
- `main.js:433-447`: auto-save.
- `clock-skew.js:110-130`: F-33.
- `rules-tests/test.js:645`: owner `payments[]` append-only.
- `rebuild-progress.js:47`: window start invalidates resume.
- `release-checklist.md:154-163`.
- `firestore.rules:2205`: `rent_public`.

---

## 15. Recommended Target Architecture

The target is **the same architecture style, hardened and right-sized**: a client-only offline-first monolith on managed Firebase, with a thin server-side helper layer *only if and when* Blaze is adopted.

### A. Keep unchanged

| Element | Why |
|---|---|
| Client-only offline-first SPA on Firestore with SDK persistence | Fits the core requirement (offline entry on patchy networks); no backend to run |
| Ledger model: self-contained bills, append-only `payments[]`, derived balances, void-not-delete, edit records | The strongest part of the design; nothing can drift |
| Transactions + rules double enforcement for payment, edit, void, cash legs | Correct and tested |
| Idempotent writes (client ids, create-only, payment intents) | Strong |
| Repository boundary with zero Firestore calls outside repos (ratchet) | Real and enforced |
| Pure calc layer with oracle tests; rules tests; E2E with read budgets | Rare and valuable |
| Project-per-shop isolation | Best isolation; free quota per shop; keep and make it explicit |
| Rules-before-Hosting deploy order, live-ruleset and `BUILD_ID` verification, stale-run guard | Careful automation |
| Vendored SDKs, CSP without inline script, SRI | Right for offline and security |
| Capacitor APK for Bluetooth printing and native push | Needed |

### B. Improve

| Item | Change | Findings |
|---|---|---|
| Service worker | Atomic core install, no forced reload, single versioning scheme, generated manifest | F-05, F-41 |
| Deploy pipeline | Required checks, staging gate, release train after shop hours, pinned tooling, scoped credentials, environments | F-04, F-12, F-44, F-45, F-46 |
| Write path | Durable local bill journal written before release/print; reason-aware recovery (retry transient failures; audited owner reconciliation for expired/unauthorized bills, keeping the original business time); persistent storage; per-device unsynced age | F-03, F-16 |
| Rules | Write-off role check; `recordedById == auth.uid`; device-doc approval and bounds; `openDue` consistency; `enteredAt` upper bound; owners validated on create **except** through a dedicated, audited reconciliation shape (e.g. `reconciledFrom` + audit id) that the rules allow only for owners, so X1 can accept an expired bill with its original business time (`validBillCreate` refuses it, `firestore.rules:280,287-290`), and only once N19 and X1 are live; `billNumber`, `userId`, `enteredAt` immutable or logged | F-09, F-11, F-23, F-30, F-33, F-54, F-57 |
| Bill edits | Client compares the loaded `editCount` in the edit transaction | F-21 |
| Member read model | Label display-only switches; then design authorized query shapes (incl. `openDue`/`paidAt` history) and restricted projections, tested under member rules before enforcement | F-10 |
| Stock checkpoint | Monthly checkpoints; approximate fallback for all roles; cheaper forced rebuild | F-06, F-07 |
| Observability | Heartbeats with an independent stale alert; a dedicated `smoke` alert kind; console-only error reporting; field perf signals | F-14 |
| Backups | Second copy, escrow, timed restore, Auth export; keep full exports on Spark (incremental only with change cursors + tombstones) | F-13 |
| APK release | Documented "latest" re-point lever; version-adoption view; channel file with rollout % and pause, then prerelease RCs | F-17 |
| Push sender | Daily cap, ID-token auth, dedicated account, heartbeat | F-02 |
| Docs | Short generated "current architecture"; fixed agent rules | F-40 |

### C. Redesign (targeted)

| Item | From → To | Findings |
|---|---|---|
| Open dues on every start | All old unpaid bills listened to on every phone → **open-dues digest** (per collection, then per party). **Online** saves and payments update it atomically in their transaction (wholesale first needs a create-only transactional save; today `wholesale-sales.js:774` is a plain queued `set()`, F-19/X8); **offline** bills keep durable queued creation and are folded in idempotently (keyed by bill id) after sync; the digest is rebuildable and oracle-audited. Full list loaded lazily on Outstanding | F-01, F-08 |
| Party identity | Free-text name key → `parties/{id}` + `partyIndex` + `mergedInto` (existing design) | F-15 |
| Save orchestration | Page-built documents and protocols → `www/js/app/` use-case functions (bill save first) owning journal and numbering | F-19, F-22, F-03 |
| Environments | `dev_` prefix inside prod + dev project → dev project/emulator only; per-project generated rules | F-18 |
| Bill numbering | Separate counter transaction → **two protocols**: online saves allocate inside the create-only bill transaction (IST, per FY if GST); offline saves use a durable per-device, per-FY series of ≤16 characters, never renumbered after sync | F-22 |

### D. Remove

| Remove | Why | Findings |
|---|---|---|
| `dev_*` rules, indexes, collections and the `?env`/`appEnv` switch in prod | Rules headroom, attack surface, quota sharing | F-18 |
| Tests and spikes from Hosting and the APK (keep `screenshots/`, used by the PWA manifest) | Size and exposure | F-41 |
| Dead APIs (`loadCashSessions`, `updateCashSession`), dead `window.app.finance` calls, dead SW `sync` stub | Defect-in-waiting | F-51, F-36, F-05 |
| `migration-e2e` on every PR; the no-op push-sender deploy (or fix it) | CI noise and drift | F-45 |
| Legacy-shape tolerance and the client legacy scan (after the backup audit) | Code paths and rules expressions | F-24 |
| Owner bypass of `validBillCreate` (replaced by an owner-only, audited reconciliation shape); 90-day audit deletion | Tamper evidence | F-30 |

### E. Introduce

| Introduce | Why | Findings |
|---|---|---|
| **Blaze plan with budget alerts** (+ optional best-effort budget → Pub/Sub → kill-switch automation; delayed, not a cap) | Removes the shared hard outage; unlocks Functions, PITR and managed backups | F-01 |
| Firestore **PITR + scheduled managed backups** (on Blaze) | RPO minutes, RTO hours | F-13 |
| A small **Cloud Functions** set (on Blaze): Firestore-trigger push; scheduled checkpoint/digest/monthStats maintenance; optional callable bill finalisation | Replaces the anonymous endpoint and the riskiest client machinery | F-02, F-06, F-28 |
| Workload Identity Federation + per-job least-privilege SAs (`datastore.viewer` for export/TIP reads; restore privileges in a separate SA) | No long-lived keys | F-12 |
| Branch ruleset + `production` Environment | Enforced gates | F-04 |
| App Check enforcement (web) + Play Integrity (APK) | Abuse resistance | F-11 |
| Heartbeats + an independently delivered stale alert (scheduled job or external dead-man's switch), shown also on the owner Health page | Out-of-band detection (the Firestore-backed page alone is not out-of-band) | F-14 |
| Release channel file (`/release.json`) | Staged APK rollout | F-17 |
| Stamp-only build step (hash, manifest, minify per file, prune) | Removes manual cache bumps and merge conflicts | F-41, F-42 |
| Import-direction / cycle check | Keeps the layering honest | F-37 |
| Privacy notice + retention table | DPDP | F-31 |

### F. Defer until scale requires (explicitly not recommended now)

| Not recommended | Why not | Revisit when |
|---|---|---|
| **Microservices** | One product, one developer plus AI agents, no backend today. Splitting would add network failure modes, deploy coordination and cost with no isolation benefit. A handful of Cloud Functions (E) is the most server-side code justified | Never for this product shape. Revisit only for a multi-team SaaS |
| **Kubernetes / containers** | Nothing to orchestrate; Firebase is fully managed. K8s would add a 24×7 ops burden larger than the whole app | If a stateful custom backend ever becomes necessary (not foreseen) |
| **Database sharding** | Firestore auto-partitions; the busiest document gets ≪1 write/s; tenancy is already split per project | >100× a single shop's write rate on one document |
| **Read replicas / separate caching tier** | The constraint is billed reads, not throughput. The SDK cache plus stored aggregates are the right caching | Not applicable to Firestore |
| **Kafka / message queues** | One consumer (push), tiny volume; Firestore triggers (on Blaze) are the queue | Multiple independent consumers at high volume |
| **Multi-region / active-active** | A shop already works offline through a regional outage; multi-region Firestore costs more and complicates PITR | Many shops with contractual uptime |
| **Shared-schema multi-tenancy (`shops/{id}/…`)** | Big rules and repository rewrite; shared blast radius and quota | >~20 shops or a single login needing several shops |
| **Relational migration (Postgres/Supabase)** | 2–4 months plus an offline-sync layer; high money-path risk | Server-side reporting or GST filing becomes a core requirement |
| **Framework/bundler rewrite (React, Vite)** | Contradicts D-001 for limited gain; stamping and per-file minify capture most of the benefit | Team growth or a UI rewrite |

### 15.1 Target architecture diagram

```mermaid
flowchart TB
  subgraph Client["Phone / PC: PWA or APK (same www/, stamped build)"]
    SW2["Service worker<br/>atomic core precache, hashed manifest,<br/>'Update ready' (no forced reload)"]
    UI2["Pages: render + input only"]
    APP2["www/js/app use cases<br/>saveNewBill, recordPayment, ...<br/>+ local bill journal + reconcile"]
    CALC2["Pure calc (oracle-tested)"]
    DL2["Data layer: repos + listeners<br/>reads digest + monthly checkpoints"]
    SDK2[("Firestore SDK (upgraded)<br/>persistent storage, sized cache")]
    TIP2["TIP + telemetry<br/>errors, perf, oldest-pending age"]
  end
  subgraph Firebase["Firebase project per shop: BLAZE + budget alerts"]
    FS2[("Firestore<br/>bills + parties + dues digest<br/>+ monthly stock checkpoints")]
    R2{{"Rules (prod-only, no dev_ mirror)<br/>write-off role, attribution, openDue consistency"}}
    AC2["App Check enforced<br/>(reCAPTCHA / Play Integrity)"]
    FN["Cloud Functions (small set)<br/>onCreate notification -> FCM<br/>scheduled: checkpoint, digest, monthStats<br/>optional: bill finalisation"]
    PITR[("PITR 7 days + scheduled backups")]
    MON["Cloud Monitoring: usage + budget alerts"]
    HOST2["Hosting + /release.json channel"]
  end
  subgraph GH2["GitHub"]
    RS["Ruleset: required CI, rules tests, E2E"]
    PIPE["Deploy: dev -> smoke -> nightly prod train<br/>WIF, pinned tools, production environment"]
    HB["Heartbeat checker + offsite encrypted copy"]
  end
  UI2 --> APP2 --> CALC2
  APP2 --> DL2 --> SDK2 --> AC2 --> R2 --> FS2
  FS2 --> FN
  FN --> FS2
  FN --> FCM2["FCM"] --> SW2
  FS2 --> PITR
  FS2 --> MON
  TIP2 --> FS2
  RS --> PIPE --> HOST2 --> SW2
  PIPE --> R2
  HB --> FS2
```

### 15.2 Trade-offs of the major recommendations

| Recommendation | Benefit | Cost / risk | Mitigation |
|---|---|---|---|
| Move to Blaze | Removes the hard outage; Functions, PITR, managed backups, budgets and programmatic alerting; stops further quota machinery | Breaks D-016 and a PRD non-goal; a billing account; **no guaranteed spending cap**, so cost under abuse or bugs is open-ended | Budget alerts and an optional automated shutdown are delayed, best-effort mitigations that themselves cause an outage when they fire. Keep the in-app caps and App Check. The owner must explicitly accept the residual exposure |
| Open-dues digest | ~1,350 fewer reads and ~1–1.6 s less startup per open at 3 years | Reintroduces a stored aggregate that can drift; offline bills are not reflected until synced and folded in | Online writes update it transactionally; offline bills are folded in idempotently after sync (never an online prerequisite); oracle audit compares it with Σ bills; rebuildable |
| Monthly checkpoints | Rebuild cost O(edit age) instead of O(history) | More documents and invalidation logic | Keep the replay oracle; on Blaze, maintain them server-side |
| Validate owner bill creates | Owners can't fabricate arbitrary bills | Would block X1's reconciliation of expired bills, and owners' >72 h offline cash bills would be refused | An owner-only, audited reconciliation shape (`reconciledFrom` + audit id) exempt from `validBillCreate`; ship after N19 and X1 |
| Durable journal + reconciliation | Closes silent bill loss | A few reads per open; a blocking IndexedDB write before print; owner workload for expired/unauthorized bills | Only unconfirmed entries; bounded journal; automatic retry for transient failures; audited owner reconciliation keeps the original business time |
| Required checks + release train | Prod is protected; deploys after hours | Slower hotfix path; flaky tests block merges | `workflow_dispatch` hotfix lane; fix flakes (F-43) |
| No forced SW reload | No mid-bill interruption | Devices stay on the old version longer | "Update ready" chip; reload on idle or cold start; `minClientVersion` for must-updates |
| Use-case layer | One home for money orchestration | Refactor risk in the money paths | Characterisation tests first; one operation at a time |
| Party ids | Correct udhaar balances | Migration complexity | The existing design: new bills only, `mergedInto`, no rewrites |
| Removing `dev_` from prod | Rules headroom, smaller surface | Local dev must use the dev project or emulator | Already exists (D-004) |
| Write-off/read rules tightening | Insider-fraud resistance | Friction for members. Read restrictions can **reject whole queries** (startup, Outstanding) if the query shapes don't match | A roleAccess switch per shop; design query shapes and restricted projections first; test startup and Outstanding under member rules before enforcing |

---

## 16. Current vs Target Architecture

| Dimension | Current | Target | Findings |
|---|---|---|---|
| Architecture style | Client-only offline-first monolith | **Same**, plus a small Functions set if on Blaze | — |
| Billing plan | Spark: a shared hard cap | Blaze + budget alerts + best-effort automated shutdown; residual cost exposure accepted by the owner | F-01 |
| Startup reads | ~1,600 per cold open at 3 years (≈1,350 old dues) | ~250 (window + digest + singles) | F-01, F-08 |
| Stock derivation | Global checkpoint; weekly full rebuild; full-read fallbacks | Monthly checkpoints; approximate fallback; server-maintained on Blaze | F-06, F-07 |
| Party identity | Normalized name | `partyId` + directory + merges | F-15 |
| Save orchestration | Per page, three protocols | `app/` use cases | F-19 |
| Offline write assurance | In-memory; refusal after restart is silent | Journal durable before release/print + server reconciliation + reason-aware recovery (retry / audited owner reconciliation) + per-device unsynced age | F-03, F-16 |
| Bill numbers | Separate counter; gaps; device date | Two protocols: online, allocated inside the create-only bill transaction (IST; per FY if GST); offline, a durable per-device, per-FY series (≤16 characters), never renumbered | F-22 |
| Rules | 98.7% of the repo's source-size budget incl. `dev_` mirror; write-off open to members; `openDue` only partly checked | Prod-only, headroom; write-off role-checked; attribution enforced; `openDue` tied to due | F-09, F-18, F-23 |
| Bill edit concurrency | Payment-signature check (incl. total); same-total edits: last writer wins | `editCount` compared; conflict surfaced | F-21 |
| AuthZ reads | Members read everything | Explicitly labelled now; later restricted projections and authorized query shapes, tested under member rules | F-10 |
| Abuse resistance | App Check monitor; anonymous push endpoint; open device writes | App Check enforced; token-verified push or Functions; approval-gated devices | F-02, F-11 |
| CI credentials | Admin SDK key JSON; tag-pinned; `@latest` | WIF; scoped SAs; SHA-pinned; environments | F-12 |
| Branch governance | Unprotected `main`; Jest-only deploy gate | Ruleset with required checks; dev smoke gate | F-04 |
| Deploy cadence | Every merge (~7–10/day, about half during assumed shop hours) | Nightly release train + hotfix lane | F-05 |
| SW update | Non-atomic, forced reload, full re-download | Atomic core, user-chosen reload, hashed delta | F-05 |
| Asset versioning | Manual three-place bump; hand-kept manifest | Stamp step generates everything; tests pruned | F-41 |
| APK rollout | RC = `latest` to every phone (manual sideload); no downgrade | Documented re-point lever; adoption view; channel file with % and pause, then prerelease RCs | F-17 |
| Backups / DR | Nightly → weekly → none; 1 copy in a public repo; restore time never measured | PITR + managed backups; offsite encrypted copy; timed drills | F-13 |
| Alerting | GitHub issues; pull-based Diagnostics | Heartbeats with an independent stale alert + `smoke` alert kind + Health page + Cloud Monitoring (on Blaze) | F-14 |
| Environments | Dev project + `dev_` in prod, parallel deploys | Dev project as a staging gate; no `dev_` in prod | F-04, F-18 |
| Tenancy | Implicit project per shop, manual onboarding | Explicit decision + scripted onboarding | F-39 |
| Docs | Drifted in ~20 places | Generated metrics; short current-state doc | F-40 |

---

## 17. Architecture Maturity Scorecard

Scale: 1 = ad hoc · 2 = repeatable but fragile · 3 = defined, partly managed · 4 = managed and measured · 5 = optimised.

| # | Dimension | Score | Reasoning | Key evidence | Source / reconciliation |
|---|---|---|---|---|---|
| 1 | Architecture & modularity | **3** | The repository boundary is enforced and calc is pure. But there is no use-case layer, page god-modules, global AppState, the string `window.app`, several upward edges and 3 cycles | `firestore-service.js:51-127`; `main.js:1088-1775`; F-19, F-20, F-37 | ARCH 3 |
| 2 | Scalability | **2** | Read-awareness is deliberate, but O(open dues) per start and O(history) jobs sit under a free cap reachable at 1× in ~3 years; a workload-dependent point (est. ~4×) where the forced rebuild can repeatedly fail; nothing tested beyond 1× | `listeners.js:394-396`; `rebuild-progress.js:34`; F-01, F-06, F-48 | PERF 2 |
| 3 | Availability | **3** | Offline-first survives Firestore, Auth and Hosting outages. But one shared quota domain that an anonymous endpoint can add load to (and silence push), plus self-inflicted SW reloads | F-01, F-02, F-05 | REL 3 |
| 4 | Reliability | **3** | Idempotency and concurrency control are well above average. Silent loss of refused replays, lost same-total concurrent edits, evictable web storage and no out-of-band signal hold it back | `bill-save.js`; `write-settle.js:78-97`; F-03, F-16, F-21 | REL 3 |
| 5 | Database design | **3** | Atomic, rules-enforced money invariants; derived balances. But name-keyed parties, O(history) reads, no schema version, non-atomic numbering | DATA §2; F-15, F-22, F-24 | DATA 3 |
| 6 | Security | **3** | Field-level money rules, 2k rules assertions, CSP/SRI, encrypted backups. But write-off open to members, member read-all, App Check monitor-only (repo-documented), Admin key in CI (roles inferred), anonymous owner-scoped endpoint | `firestore.rules:264,746-760`; F-09–F-12 | SEC 3 |
| 7 | Performance | **3** | Budgets, nightly bench, lazy rare features, cache-first start. But 2–3.7 s start on a latency-free emulator against a 2.5 s budget, unminified 2.4 MB eager JS, full precache refetch, unpaged Outstanding | bench trend; F-05, F-08, F-42 | PERF 3 |
| 8 | Observability | **2** | TIP, read meter and `ops` issues show deliberate effort. But everything is pull-based or daily; usage is never recorded or alerted on; there is only a daily, unalerted smoke probe and no heartbeats; console-only errors unreported | `ci.yml:92-114`; `main.js:388-415`; F-14 | OPS 2 |
| 9 | Deployment | **3** | Careful automation (rules first, retries, live verify, stale-run guard, cert checks). Governance is missing: unprotected `main`, no staging gate, daytime deploys (assumed shop hours, U33) with forced reload, over-privileged keys, no APK staging channel. *The low end of 3* | F-04, F-05, F-12, F-17 | OPS 3 |
| 10 | Disaster recovery | **3** (→ 2 at growth) | Encrypted nightly backups, offline verification, a monthly emulator drill, runbooks. But one copy in a public repo, RPO degrading to none, restores bounded by the write quota and never timed, no Auth backup, no PITR | `backup-lib.js:181-190`; F-13 | REL 3 (2 at 10×); OPS concurs |
| 11 | Cost efficiency | **3** | $0 cash spend and strong read-budget engineering. But the $0 is bought with an availability cliff and ~2.2k client lines of quota machinery (~2.8k with the ~575-line Apps Script sender), and CI is redundant (free only while public). *Reconciled down from OPS's 4* using ARCH-5's engineering-cost view | §12.3; F-01, F-45 | OPS 4 → **3** |
| 12 | Maintainability | **3** | Excellent safety nets (unit, oracle, rules, E2E, mutation, ratchet). Expensive change: large pages, duplicated orchestration, manual cache bumps, a pinned SDK coupled to internals, `@ts-check` on 124 of 305 files, ~20 doc contradictions | F-19, F-38, F-40, F-41 | ARCH 3 |
| | **Overall** | **≈2.8 (mean 34/12 = 2.83) → 3 / 5** | Engineering practice ahead of the operational envelope | | |

**To reach 4 across the board:** Blaze + PITR + heartbeats (Availability, DR, Observability), required checks + staging + WIF (Deployment, Security), dues digest + monthly checkpoints (Scalability, Performance), party ids + use-case layer (Database, Modularity).

---

## 18. Prioritized Remediation Roadmap

Effort: **S** ≤ 2 days · **M** ≤ 2 weeks · **L** > 2 weeks (one developer plus agents).

### Now (0–2 weeks)

| # | Action | Findings | Effort |
|---|---|---|---|
| N1 | Measure real daily reads, writes and storage (console) and cold opens per role (TIP) for 2–4 weeks; record them in `read-budget.md` | F-01 | S |
| N2 | Push sender: daily cap well below the ~20k/day consumer UrlFetch quota, `CALLS_PER_MINUTE` ≈ 15, both enforced before any token check; log the sweep's read count; confirm the documented consumer account is current (U19); start ID-token verification with cached uids | F-02 | S (M for the token) |
| N3 | Ruleset on `main`: require PRs and the status checks `Lint, Jest, release checks` (lint, typecheck, sw/release/html-escape/rules-size checks, cache bump, Jest), `Firestore rules tests` and `Playwright E2E (emulators)`; block force-push | F-04 | S |
| N4 | SW: atomic `STATIC_ASSETS` install; replace the forced reload with "Update ready"; remove the `sync` stub | F-05 | S |
| N5 | Prod Hosting on a nightly release train (+ `workflow_dispatch` hotfix lane) | F-05, F-04 | S |
| N6 | Rules: write-off ⇒ manager; `recordedById == auth.uid`; write-off reason; devices need approval and bounded `kinds`; label member role switches "display only" | F-09, F-10, F-11 | S |
| N7 | Pin actions to SHAs and `firebase-tools` to an exact version; create and set a read-only backup/TIP SA with `roles/datastore.viewer` (restore privileges in a separate, manually used SA); verify the current SA's IAM roles in the console; delete the stale `FIREBASE_SERVICE_ACCOUNT_HAPPA` | F-12 | S |
| N8 | Stock fallback: page the owner immediately on the existing TIP `StockCheckpoint` failures; add a TIP event for the full-history fallback; optionally one full read per owner/manager device per day | F-07 | S |
| N9 | Backups: fix the "skipped = bad" flapping (export emits `skipped_reason=weekly`, only that counts as good; update `backup-verify.test.js:214`); escrow the passphrase; monthly offsite copy; one timed restore into `bahi-happa-dev` with the Node Admin-SDK script, recording elapsed time and doc count | F-13 | S |
| N10 | Alerts: add a dedicated `smoke` kind to `tools/backup/alert.js` (own workflow lookup and issue marker; unknown kinds become an error, not a `backup` fallback) and run the alert on prod-smoke hourly in shop hours; confirm Crashlytics; backup/drill/sweep heartbeats with an **independently delivered** stale alert (separate scheduled job and/or external dead-man's switch), also shown on the Health page | F-14 | S–M |
| N11 | `navigator.storage.persist()`; oldest-pending-write age in TIP | F-16 | S |
| N12 | Bill edit conflict: compare `editCount` | F-21 | S |
| N13 | Hosting `ignore`: `**/__tests__/**`, `spike/**` (keep `screenshots/`, used by the PWA manifest); APK `ignoreAssetsPattern` in aapt syntax: `<dir>__tests__:<dir>spike` | F-41 | S |
| N14 | Release checklist: document the rollback lever `gh release edit <previous-tag> --latest` (stops new installs at once) | F-17 | S |
| N15 | Owner confirms #101 in the old project console | F-32 | S |
| N16 | Fix AGENTS.md rules 3/4/7 and the DECISIONS index | F-40 | S |
| N17 | Bench: expose the existing `BENCH_YEARS`/`BENCH_ACTIVITY` as `bench.yml` inputs; start a weekly 10× report; pin `firebase-tools` | F-48 | S |
| N18 | **Owner decision record: Spark vs Blaze** (using N1 data), including explicit acceptance that Blaze budgets do not cap spending | F-01 | S |
| N19 | **Durable bill journal**: persist each new bill to IndexedDB *before* releasing the form or printing; reconcile against the server on online start; automatic retry (same id) for transient failures; "not reached the server" list + TIP failure; 48 h-offline warning | F-03, F-16 | M |
| N20 | Doc fix: correct `docs/project/ARCHITECTURE.md:275` (c) to match the rules tests (an owner's restored copy with different content is refused) | F-57 | S |

### Next (1–2 months)

| # | Action | Findings | Effort |
|---|---|---|---|
| X1 | Audited **owner reconciliation** flow for expired/unauthorized journal entries (accept with original business time + audit entry + reason, or reject); release-checklist step for rule tightening | F-03 | M |
| X2 | **If Blaze:** switch plan with budget alerts and best-effort automated shutdown (owner signs off the residual exposure); enable PITR and scheduled backups; Cloud Monitoring alerts | F-01, F-13, F-14 | S–M |
| X3 | Open-dues digest (per collection): online writes update it transactionally (after X8 gives wholesale a create-only transactional save); offline bills folded in idempotently after sync; oracle audit; Outstanding loads the full list lazily; page the Outstanding DOM | F-01, F-08 | M |
| X4 | Party ids: phases 2, 3, 4 (new bills, directory), then 7 (merge Option A, `mergedInto`) | F-15 | M |
| X5 | Staging gate: prod `needs` the dev deploy plus a dev smoke; `production` Environment | F-04 | S |
| X6 | WIF + scoped `github-deploy` SA with Index Admin; poll indexes to READY | F-12, F-44 | M |
| X7 | Remove the `dev_` mirror from prod config, rules and indexes; per-project rules; close #72 | F-18 | M |
| X8 | Use-case layer for bill save (purchase + retail, then wholesale); journal and numbering inside it | F-19, F-03, F-22 | M |
| X9 | Monthly stock checkpoints; cheaper forced rebuild; parallel collection reads | F-06 | M |
| X10 | Stamp step (hash, manifest, prune) and per-file minify; lazy page imports | F-41, F-42, F-05 | M |
| X11 | App Check enforcement (web) + Play Integrity (APK); then (only after Play Integrity ships) remove `localhost` from the prod key | F-11 | M |
| X12 | Console-only error reporting via one helper (delete the unused `TelemetryService.init()`); flush pre-sign-in errors after sign-in; field perf props | F-14 | S |
| X13 | Version-adoption view; APK channel file with rollout % and pause, then prerelease RCs | F-17 | M |
| X14 | Rules: one-way `openDue` clause outside the owner bypass; `enteredAt` upper bound; audit retention ≥1 year; owners validated on create except via an owner-only, audited reconciliation shape (`reconciledFrom` + audit id), only after N19 and X1 are live | F-23, F-33, F-30 | S |
| X15 | Stryker break thresholds on `billing.js`/`money.js`; SW-enabled E2E spec | F-43 | S–M |
| X16 | Listener resubscribe with backoff; extend AC6 to past closed days and flag in cash history | F-34, F-35 | S |
| X17 | Benchmark the existing 100-bill settle cap on the pinned SDK and rules limits; add the cap in the repo function (no silent chunking); `fieldOverrides`; set `cacheSizeBytes` after measuring | F-25, F-26 | S |
| X18 | Narrow `allowNavigation`; APK meta CSP | F-29 | S |
| X19 | Privacy notice + retention table + breach note | F-31 | S–M |
| X20 | CI cleanup (fold review-rules; preview `needs` CI; migration-e2e nightly; fix/delete the push deploy); layered rollback runbook + deploy freeze | F-45, F-46 | S |

### Later (quarter+)

| # | Action | Findings | Effort |
|---|---|---|---|
| L1 | **If Blaze:** Firestore-trigger push Function (retire the Apps Script); scheduled Function maintaining checkpoints, digest and `monthStats`; optionally a bill-finalisation callable | F-02, F-06, F-28 | M–L |
| L2 | Firebase SDK upgrade spike, then modular migration of the repos | F-38 | M–L |
| L3 | AppState store API; import-direction and cycle checks; remove sideways `window.app` calls | F-20, F-37, F-36 | M |
| L4 | Schema audit of backups; normalize; `schemaVersion`; retire the legacy scan and tolerant readers | F-24 | M |
| L5 | Bill numbering, two protocols: online, inside the create-only bill transaction; offline, a durable per-device, per-FY series of ≤16 characters, never renumbered after sync (sooner if GST applies) | F-22 | S–M |
| L6 | Owner-created worker accounts; email verification; disable public sign-up | F-27, F-11 | M |
| L7 | Member read model: inventory member queries (incl. `openDue`/`paidAt` history), design authorized query shapes and restricted projections (e.g. manager-only purchase-rate/profit docs), test startup and Outstanding under member rules in the emulator/E2E, then enforce | F-10 | M–L |
| L8 | Scripted shop onboarding, if a second shop is real | F-39 | M |
| L9 | Docs: generated "current architecture"; trim AGENTS.md | F-40, F-50 | S |
| L10 | Minor: photo resize-at-decode; logout cache clear; push at-least-once; editable-key allowlist / immutable `billNumber`, `userId`, `enteredAt`; facade key test; dead API removal | F-47, F-55, F-56, F-54, F-57, F-49, F-51 | S each |

### Deferred (only if triggered)

| Item | Trigger | Findings |
|---|---|---|
| Yearly close-of-books archiving | Docs > ~50k or startup regressions despite the digest | F-53 |
| Integer paise money | GST/paise tax or multi-currency | F-52 |
| Shared-schema multi-tenancy | >~20 shops or a single multi-shop login | F-39 |
| Relational migration | Server-side reporting or GST filing required | §6.4 |
| Microservices, Kubernetes, sharding, Kafka, multi-region | Not foreseen (§15F) | — |

---

## 19. Open Questions and Unknowns

These are deduplicated across all six lanes. **Owner** = the shop owner or repo admin; **Console** = Firebase/GCP console; **Apps Script** = the script console; **Test** = can be answered by an emulator or bench experiment.

### 19.1 Usage and capacity

| # | Question | Why it matters | Who can answer |
|---|---|---|---|
| U1 | Actual daily reads, writes and storage on `bahi-happa`; cold opens per day per role | Drives the F-01 urgency and every capacity number | Console (Usage tab) + TIP `SessionReads` |
| U2 | Real bills/day, devices, users, items (~45?), document sizes, open-due ratio and write-off practice | Calibrates §5 (bench uses 5 items, ~380 B docs) | Owner + backup audit (`tools/audit`) |
| U3 | Current production doc count | When the 15k/40k backup thresholds and the ~30–40k rebuild cliff hit | Console / latest backup manifest |
| U4 | Offline-cache size on owner phones; whether LRU has evicted; checkpoint document size vs 900 KB; has `too-large` ever happened | F-06, F-26 | Diagnostics on the owner's phone |
| U5 | Real cold-start time on the reference phone and mobile network (#59); parse/compile of the eager graph | F-08, F-42 | Test (reference phone trace) |
| U6 | Auto-save write frequency per bill | Write budget | Test |
| U7 | Hosting compression (Brotli/gzip) and the Spark Hosting limit in force; version retention | F-05 bandwidth estimates | Console |

### 19.2 Platform and configuration

| # | Question | Why it matters | Who can answer |
|---|---|---|---|
| U8 | Billing plan of each project (Spark inferred); any billing account or budget alerts | F-01, §12 | Console |
| U9 | Firestore database region of `bahi-happa` (assumed asia-south1 like the predecessor `happa-bfc07`) | Pricing, latency from India, data residency (DPDP) | Console |
| U10 | App Check enforcement state and verified-traffic share | F-11 | Console |
| U11 | Auth settings: sign-up enabled, email-enumeration protection, per-IP sign-up quotas, API-key restrictions | F-11, F-27 | Console |
| U12 | Crashlytics enabled and receiving (#122) | F-14 | Console |
| U13 | PITR / TTL policies configured | F-13 | Console |
| U14 | Whether the compat 10.7.1 SDK supports `sum()` aggregation queries | F-01 alternative | Test |
| U15 | Firebase compat SDK deprecation timeline | F-38 | Firebase release notes |

### 19.3 Security and identity

| # | Question | Why it matters | Who can answer |
|---|---|---|---|
| U16 | IAM roles of `FIREBASE_SERVICE_ACCOUNT_BAHI_HAPPA` (and dev); whether a backup SA exists | F-12 | Console (IAM) |
| U17 | Who has write access to the repo; any org-level rulesets or merge queue | F-04 | Owner / GitHub settings |
| U18 | `BACKUP_PASSPHRASE` strength and escrow outside GitHub; who has downloaded artifacts | F-13 | Owner |
| U19 | Scopes inside the intended `CLASPRC_JSON`; the sender account is documented as consumer Gmail `aadhat2025@gmail.com` (`docs/notifications.md:131-132,196`): confirm it is still current, since it sets the UrlFetchApp limit (~20k/day; ~100k on Workspace would make F-02 P1) | F-02, F-12 | Owner / Apps Script |
| U20 | #101: are `staging-readonly@`/`staging-owner@` disabled in `aadhat-management`, and does it still hold live PII? | F-32 severity | Owner / old console |
| U21 | Do `dev_*` collections (especially `dev_users`) in prod hold any approved accounts or real data? | F-18, F-11 | Console |
| U22 | Do reports or cash screens trust the stored `difference`/`expectedBalance` or recompute? | F-28 severity | Test / code owner |
| U23 | Can any in-app navigation load an `allowNavigation` host in the main WebView? | F-29 exploitability | Test (APK) |
| U24 | Does a DPDP privacy notice exist outside the repo? | F-31 | Owner |

### 19.4 Behaviour and operations

| # | Question | Why it matters | Who can answer |
|---|---|---|---|
| U25 | Does the Capacitor Android WebView register and run the service worker? | Whether F-05 and F-16 affect APK users and APK push | Test (APK) |
| U26 | Share of devices on PWA vs APK | Sizes F-05, F-16 | TIP `deviceLog` |
| U27 | Does compat 10.7.1 surface anything for a mutation refused at replay after a restart? | Confirms the F-03 mechanism | Test (emulator) |
| U28 | Does a programmatic reload trigger the `beforeunload` guard (`main.js:425-430`) in Android Chrome and the WebView? Is the wholesale form (no auto-save) lost on update? | F-05 impact | Test |
| U29 | Confirm that wholesale's plain `set()` (documented scope) is still intended before X3/X8 | F-19 | Code owner |
| U30 | Does the live Apps Script match `push-sender/`? Trigger state and error rate | F-02, F-45 | Apps Script |
| U31 | Has the monthly restore drill run green recently? How long would a production restore take? | F-13 RTO | GitHub Actions history + test |
| U32 | Does the owner watch GitHub issues and notifications? | Whether existing alerts reach a human (F-14) | Owner |
| U40 | Can Android evict the Capacitor WebView's IndexedDB (and its Firestore mutation queue) under storage pressure? | F-16 scope | Test (APK) |
| U33 | Shop hours | Release-train window (F-05) | Owner |
| U38 | Whether the existing 100-bill settle cap fits on compat 10.7.1 (request size, duration, rules document-access calls) | F-25 cap value | Test (emulator + dev project) |
| U39 | Does the forced stock rebuild complete across a simulated quota reset and resume at 2×, 4× and 8× data? | F-06 threshold | Test (bench) |

### 19.5 Business and compliance

| # | Question | Why it matters | Who can answer |
|---|---|---|---|
| U34 | Must bills be GST-compliant tax invoices (consecutive serial per FY)? | F-22 goes to P2 | Owner / accountant |
| U35 | Will the owner accept Blaze, knowing budgets alert but do not cap spending? | The F-01 path | Owner |
| U36 | How many shops or tenants are planned? | F-39 urgency | Owner |
| U37 | Required retention for books and audit trails (6–8 years under Indian law, to confirm) | F-13, F-30, F-31 | Owner / accountant |

---

## 20. Revalidation at 84d60b1 (2026-12-09)

**Method:** five independent agents re-checked every finding's evidence against current `main` (`84d60b1`, 164 commits after `ce2207f`).
**Result:** 56 findings are still open, 0 are fixed, and 1 is corrected (F-36, a false positive at review time, now P4).
**Totals after revalidation:** P0 0 · P1 2 · P2 15 · P3 30 · P4 10 (57).

| ID | Sev | Status | Note |
|---|---|---|---|
| F-01 | P1 | STILL OPEN | Still Spark; unbounded `openDue` query at `listeners.js:395` |
| F-02 | P2 | STILL OPEN | No relevant change since `ce2207f` |
| F-03 | P1 | STILL OPEN | No journal; receipt still prints before acknowledgement |
| F-04 | P2 | STILL OPEN | `main` still unprotected (no ruleset or environments) |
| F-05 | P2 | STILL OPEN | SW cache v780→v834 during the window, so deploys are still frequent |
| F-06 | P2 | STILL OPEN | No relevant change since `ce2207f` |
| F-07 | P2 | STILL OPEN | No relevant change since `ce2207f` |
| F-08 | P2 | STILL OPEN | No relevant change since `ce2207f` |
| F-09 | P2 | STILL OPEN | Rules commits #621/#613 added no role check |
| F-10 | P2 | STILL OPEN | Only `settings/accounts`, `withdrawals`, `personalExpenses` and `cashSessions` gated |
| F-11 | P2 | STILL OPEN | Rules unchanged; App Check still monitor-only |
| F-12 | P2 | STILL OPEN | No workflow changes; the retired key is still present |
| F-13 | P2 | STILL OPEN | `tools/backup` unchanged |
| F-14 | P2 | STILL OPEN | No relevant change since `ce2207f` |
| F-15 | P2 | STILL OPEN | No relevant change since `ce2207f` |
| F-16 | P2 | STILL OPEN | No relevant change since `ce2207f` |
| F-17 | P3 | STILL OPEN | No relevant change since `ce2207f` |
| F-18 | P2 | STILL OPEN | **Worse:** rules 125,981 B = 99.98% of the 126,000 B budget (19 B headroom); `dev_` on 174 lines |
| F-19 | P3 | STILL OPEN | No relevant change since `ce2207f` |
| F-20 | P3 | STILL OPEN | No relevant change since `ce2207f` |
| F-21 | P3 | STILL OPEN | No relevant change since `ce2207f` |
| F-22 | P3 | STILL OPEN | No relevant change since `ce2207f` |
| F-23 | P3 | STILL OPEN | No relevant change since `ce2207f` |
| F-24 | P3 | STILL OPEN | No relevant change since `ce2207f` |
| F-25 | P3 | STILL OPEN | No relevant change since `ce2207f` |
| F-26 | P3 | STILL OPEN | No relevant change since `ce2207f` |
| F-27 | P3 | STILL OPEN | Google sign-in added (#575), but email/password sign-up is still unverified |
| F-28 | P3 | STILL OPEN | D-048 (#621) adds a client-set `ignoredDiff` (<100), slightly widening client-controlled cash values |
| F-29 | P3 | STILL OPEN | D-051 (#625) moved `authDomain` to `firebaseapp.com`, so the wildcard stays relevant |
| F-30 | P3 | STILL OPEN | The UI now labels unverified names (display only) |
| F-31 | P3 | STILL OPEN | Nothing implemented; DPDP deadline 13 May 2027 |
| F-32 | P3 | STILL OPEN | #101 still open, unverified |
| F-33 | P3 | STILL OPEN | No relevant change since `ce2207f` |
| F-34 | P3 | STILL OPEN | No relevant change since `ce2207f` |
| F-35 | P3 | STILL OPEN | No relevant change since `ce2207f` |
| F-36 | P4 | CORRECTED → P4 | False positive: `window-app-registry.test.js` (`0a48a6b5`, #89) already checked bindings at `ce2207f`; only dead and sideways calls remain |
| F-37 | P3 | STILL OPEN | No relevant change since `ce2207f` |
| F-38 | P3 | STILL OPEN | No relevant change since `ce2207f` |
| F-39 | P3 | STILL OPEN | No relevant change since `ce2207f` |
| F-40 | P3 | STILL OPEN | Docs grew (AGENTS.md 886 lines, ARCHITECTURE.md 48 KB) |
| F-41 | P3 | STILL OPEN | No relevant change since `ce2207f` |
| F-42 | P3 | STILL OPEN | Non-test JS now 5.2 MB |
| F-43 | P3 | STILL OPEN | No relevant change since `ce2207f` |
| F-44 | P3 | STILL OPEN | No relevant change since `ce2207f` |
| F-45 | P3 | STILL OPEN | No relevant change since `ce2207f` |
| F-46 | P3 | STILL OPEN | No relevant change since `ce2207f` |
| F-47 | P3 | STILL OPEN | No relevant change since `ce2207f` |
| F-48 | P3 | STILL OPEN | No relevant change since `ce2207f` |
| F-49 | P4 | STILL OPEN | No relevant change since `ce2207f` |
| F-50 | P4 | STILL OPEN | Docs grew (AGENTS.md 886 lines, ARCHITECTURE.md 48 KB) |
| F-51 | P4 | STILL OPEN | No relevant change since `ce2207f` |
| F-52 | P4 | STILL OPEN | No relevant change since `ce2207f` |
| F-53 | P4 | STILL OPEN | No relevant change since `ce2207f` |
| F-54 | P4 | STILL OPEN | No relevant change since `ce2207f` |
| F-55 | P4 | STILL OPEN | No relevant change since `ce2207f` |
| F-56 | P4 | STILL OPEN | #437 added recurring-bill pushes with the same at-most-once logic |
| F-57 | P4 | STILL OPEN | Doc fix N20 not done (`docs/project/ARCHITECTURE.md:277`) |

