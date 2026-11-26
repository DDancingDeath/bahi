# Low-Level Design (LLD)

Implementation blueprint of **Bahi** by happa (repo `DDancingDeath/bahi`): shop billing, stock, cash and
finance. Web app in [`www/`](../www/), Android through Capacitor, data in Firebase (Firestore, Auth, Hosting,
AI Logic), push through an Apps Script sender. The high-level view (layers, target architecture, calculation
map, refactor plan, ratchet) is [ARCHITECTURE.md](project/ARCHITECTURE.md); this page does not repeat it.

> **Last verified against commit `ce2207f8`** (`main`, 26 Nov 2026).

## Table of contents

1. [Document Overview](#1-document-overview)
2. [Application and Module Overview](#2-application-and-module-overview)
3. [Module and Component Design](#3-module-and-component-design)
4. [Class and Interface Design](#4-class-and-interface-design)
5. [API and Contract Design](#5-api-and-contract-design)
6. [Sequence and Execution Flows](#6-sequence-and-execution-flows)
7. [Database and Data Design](#7-database-and-data-design)
8. [State Management and Lifecycle](#8-state-management-and-lifecycle)
9. [Asynchronous Processing and Concurrency](#9-asynchronous-processing-and-concurrency)
10. [Error Handling and Resilience](#10-error-handling-and-resilience)
11. [Security Design](#11-security-design)
12. [Performance and Non-Functional Design](#12-performance-and-non-functional-design)
13. [Testing Design](#13-testing-design)
14. [Design Patterns and Implementation Decisions](#14-design-patterns-and-implementation-decisions)
15. [Known Gaps, Assumptions and Technical Risks](#15-known-gaps-assumptions-and-technical-risks)
16. [Source Code Reference Index](#16-source-code-reference-index)

---

## 1. Document Overview

**Purpose:** how the app is built, at the level needed to change it safely. **Scope:** the `www/` app,
Firestore rules and indexes as the server contract, `push-sender/`, AI Logic calls, and the Android shell and
CI where they shape runtime behaviour. Product goals: [PRD](project/PRD.md); number definitions:
[calculations.md](calculations.md); rentals product: [rentals-design.md](rentals-design.md) (historical,
mixed status — see [§15.3](#153-documentation-drift)).

**Authority.** Normative rules (what code *must* do) live in [AGENTS.md](../AGENTS.md) and
[ARCHITECTURE.md](project/ARCHITECTURE.md); they win over this page. This page is **descriptive** (what the
code *does* at the verified commit); when it disagrees with code, re-read the code. Docs listed in
[§15.3](#153-documentation-drift) are known to drift and are not implementation authority.

**Reading routes.** Onboarding: [§2](#2-application-and-module-overview) → [§3.2](#32-module-dependency-structure)
→ [§4](#4-class-and-interface-design) → [§6.1](#61-app-boot-cached-first) → [§7](#7-database-and-data-design).
Feature work: module ([§3.5](#35-domain-modules)) → contract ([§5](#5-api-and-contract-design)) → data and rules
([§7.2](#72-collections) incl. the bill field impact map, [§11.2](#112-authorization)) → tests ([§13.3](#133-critical-money-path-tests))
→ [§1.1](#11-maintaining-this-document).

| I need to… | Read |
|---|---|
| Change how a bill is saved or retried | [§6.3](#63-create-and-save-a-bill), [§9.2](#92-exclusion-and-idempotency) |
| Explain a missing or doubled payment | triage list in [§6.4](#64-dues-payment-transaction), [§10.2](#102-failure-matrix), [R26](#151-risks) |
| Explain wrong or "updating" stock | [§6.5](#65-stock-via-checkpoint-and-replay), [§7.4](#74-aggregate-documents) |
| Fix "access denied" or a permission | [§11.2](#112-authorization), [§5.5](#55-firestore-rules-as-the-server-contract) |
| Debug offline, deploy or stale-app issues | [§8.6](#86-service-worker-lifecycle), [§10.2](#102-failure-matrix) |
| Debug a push that never arrived | [§6.9](#69-push-notification-send), [R23](#151-risks) |

| Tag / term | Meaning |
|---|---|
| **Implemented** | In `main` at the verified commit, read in code (the default for untagged text) |
| **Proposed** | Design doc only, no code (e.g. parties) |
| **Unverified:** | From docs or runtime-only behaviour; not confirmed by reading code |
| tx | Firestore transaction (`runTransaction`): reads fresh server data, needs the internet |
| ack | the server's acknowledgement of a write (vs stored only in the phone's offline cache) |
| session leg | an entry in a cash day's `duePayments[]` recording a due payment taken into the drawer |
| TIP | Test in Production: scenario counters and failure samples from real devices (`tip/`) |
| FCM, CSP, SRI, TTL | Firebase Cloud Messaging (push); Content Security Policy (allowed script/connect origins); Subresource Integrity (hash-pinned scripts); time to live (expiry) |

Roles: the stored value `staff` is shown as **Member** ([glossary.md](glossary.md)). References use `path` +
function; line numbers appear only where re-checked at `ce2207f8`.

### 1.1 Maintaining this document

On every **significant** change (new module, collection, field, rule, flow, external call, or changed
concurrency/error behaviour):

- Map the changed files to sections with [§16](#16-source-code-reference-index).
- Re-check class/module relationships ([§3.2](#32-module-dependency-structure), [§4](#4-class-and-interface-design)) and contracts ([§5](#5-api-and-contract-design)).
- Re-check the data model, rules and indexes ([§7](#7-database-and-data-design), [§5.5](#55-firestore-rules-as-the-server-contract)).
- Update the sequence and state diagrams of the touched flows, including error branches ([§6](#6-sequence-and-execution-flows), [§8](#8-state-management-and-lifecycle)).
- Update only the affected sections; each fact has one owning section, others link to it.
- Keep `path` + function references accurate; re-check any line number kept.
- Keep Implemented / Proposed / Unverified honest; add or close risks in [§15](#15-known-gaps-assumptions-and-technical-risks).
- Every significant PR lists the LLD sections it changed, **or** states "No LLD impact because …"; trivial changes (copy, CSS, test-only, contract-neutral fixes) need neither.
- Separately, after a full re-verification pass, bump "Last verified against commit" in the header.

---

## 2. Application and Module Overview

### 2.1 Repository structure

| Path | Purpose |
|---|---|
| [`www/`](../www/) | The app: unbundled JavaScript served as written; `css/app.css` is generated separately (`npm run build:css`); Hosting `public` and Capacitor `webDir` |
| [`www/index.html`](../www/index.html), [`www/firebaseConfig.js`](../www/firebaseConfig.js) | SPA shell and classic boot script ([§3.3](#33-boot-config-and-composition-root)) |
| [`www/service-worker.js`](../www/service-worker.js) | PWA cache, fetch strategy, web push display ([§8.6](#86-service-worker-lifecycle)) |
| [`www/js/`](../www/js/) | ES modules: `main.js`, `firebase/` (data layer), `modules/` (pages), `rentals/`, `ui/`, `services/`, `utils/`, `i18n/`, `tip/` ([§3.1](#31-module-catalogue)) |
| [`www/templates/`](../www/templates/) | HTML fragments injected at runtime |
| [`android/`](../android/) | Capacitor Android shell |
| [`push-sender/`](../push-sender/) | Apps Script push sender ([§5.1](#51-push-sender-web-app)) |
| [`firestore.rules`](../firestore.rules), [`firestore.indexes.json`](../firestore.indexes.json) | Server contract ([§5.5](#55-firestore-rules-as-the-server-contract), [§7.6](#76-indexes)) |
| [`happa.config.json`](../happa.config.json), [`config/targets/`](../config/targets/) | App identity and per-project overrides (`scripts/happa-config.js apply`) |
| [`rules-tests/`](../rules-tests/), [`tests/`](../tests/), `www/js/__tests__/` | Tests ([§13](#13-testing-design)) |
| [`tools/`](../tools/), [`scripts/`](../scripts/), [`.github/workflows/`](../.github/workflows/) | Backup, migration, bench, CI helpers, release |

### 2.2 Runtime topology and trust boundaries

```mermaid
flowchart LR
    subgraph Untrusted["Untrusted - user devices"]
        WEB["Browser or PWA"]
        APK["Android APK - Capacitor WebView"]
        TEN["Tenant browser on /r/"]
        SW["Service worker and Cache Storage"]
        IDB["Firestore offline cache - IndexedDB"]
        BT["Bluetooth printer"]
    end
    subgraph Google["Firebase project - trusted"]
        HOST["Hosting with CSP"]
        AUTH["Firebase Auth"]
        RULES["Security Rules - only server-side guard"]
        FS["Cloud Firestore"]
        AIL["AI Logic - Gemini, App Check enforced"]
        FCM["FCM v1"]
    end
    subgraph Owner["Owner-privileged - bypasses rules"]
        PUSH["Apps Script push-sender - anonymous HTTP"]
        CI["GitHub Actions - Admin SDK keys"]
    end
    WEB -->|"GET shell"| HOST
    WEB --- SW
    WEB --> IDB
    APK --> IDB
    WEB -->|"ID token"| RULES
    APK -->|"ID token"| RULES
    WEB --> AUTH
    APK --> AUTH
    TEN -->|"REST get, token in URL"| RULES
    RULES --> FS
    WEB -->|"photo of weights"| AIL
    APK -->|"photo of weights"| AIL
    APK --> BT
    WEB -->|"POST eventId"| PUSH
    APK -->|"POST eventId"| PUSH
    PUSH -->|"owner OAuth REST"| FS
    PUSH --> FCM
    FCM -->|"notification payload"| APK
    FCM -.->|"data payload, web push off today"| SW
    CI -->|"deploy, backup"| FS
    CI --> HOST
```

| Boundary | Protocol | Auth | Notes |
|---|---|---|---|
| App → Firestore | compat SDK 10.7.1 | ID token + rules | only `firebase/**` and rentals stores call it |
| App → AI Logic | modular SDK 13.2.0 | App Check (enforced) | nothing stored ([§5.2](#52-firebase-ai-logic)) |
| App → push-sender | `fetch` POST, `no-cors`, `keepalive` | **none** | prod collection prefix only ([§5.1](#51-push-sender-web-app)) |
| push-sender → Firestore, FCM | REST, `ScriptApp.getOAuthToken()` | deploying owner's Google account | not subject to rules |
| `/r/` page → Firestore | REST `get` | none; capability token | `rent_public`: `allow get: if true` |
| APK vs web | same `www/` files | — | APK has no Hosting CSP headers; Bluetooth printing and FCM notification pushes are APK-only |

---

## 3. Module and Component Design

### 3.1 Module catalogue

| Module | Key files | Purpose | Loaded |
|---|---|---|---|
| Boot and config | `firebaseConfig.js`, `js/boot/*.js` | environment, Firebase init, SW registration | classic scripts |
| Composition root | `js/main.js` | lazy loaders, boot, auth gate, `window.app` | module entry |
| Router | `ui/navigation.js`, `utils/template-loader.js`, `utils/start-page.js`, `ui/actions.js` | routes, permissions, lazy pages, CSP-safe actions | eager |
| Sync and freshness | `ui/sync-status.js`, `utils/data-freshness.js`, `utils/events.js` | sync pill, cache→server state, event bus | eager |
| Data layer | `firebase/firestore-service.js`, `db.js`, `firestore-meter.js`, `core/*`, `repos/*` | all Firestore access ([§3.4](#34-data-layer)) | eager |
| Calc | `utils/calc/*`, `money.js`, `stock-replay.js`, `due-payments.js`, `cash-session.js`, `business-metrics.js` | pure maths ([§3.6](#36-calc-invariants)) | as imported |
| Billing | `modules/billing.js`, `purchase.js`, `retail-sale.js`, `ui/bill-highlight.js` | bill forms, drafts, edit | eager |
| History, Dues, Cash, Today | `modules/history.js`, `outstanding.js`, `cash-management.js`, `day.js` | bill list/void, udhaar, drawer | eager |
| Items, Settings, Roles | `modules/items.js`, `settings.js`, `roles-access.js` | catalogue/rates, settings, permissions ([§3.5](#35-domain-modules)) | eager |
| Stock, Wholesale, Expenses | `modules/stock.js`, `wholesale-sales.js`, `miscellaneous.js` | stock, wholesale sales, expenses | lazy (`onDemand`), preloaded when idle |
| Reports | `modules/money.js`, `insights.js`, `statements.js`, `rate-trends.js` | Money, Insights, Statements | lazy |
| Voice, Photo of weights | `ui/voice-mic.js` → `modules/voice-billing.js`; `ui/photo-weights.js` → `modules/photo-weights.js` → `firebase/photo-weights-ai.js` | fill the bill form | `ui/` controls eager; flows by `import()` from those controls; AI helper imports the modular SDK by `import()` |
| Printing | `services/printer.js`, `printer-link.js`, `receipt-drawing.js` | Bluetooth raster printing | printer eager; drawing lazy |
| Notifications | `modules/notifications.js`, `phone-notify.js`, `push-notify.js`, `repos/notifications.js`, `firebase/push-trigger.js` | bell, reminders, push | eager |
| Auth | `auth/authentication.js`; `auth/google-signin.js` | sign-in, approval, logout | eager; Google module via `loadGoogle()` `import()` |
| Services | `services/{telemetry,audit,security-monitor,usage,app-check,payment-intents,crash-reports}.js`, `tip/*` | cross-cutting ([§3.7](#37-cross-cutting-services)) | mixed |
| Admin, Diagnostics, Health, Ask, Workers, Recurring | `modules/*.js` | owner tools | lazy |
| Rentals | `rentals/*.js` | second business | lazy via `ui/business-switcher.js` |
| i18n | `i18n/*.js` | `t()`, en/hi catalogues | current language at boot |

### 3.2 Module dependency structure

```mermaid
flowchart TD
    HTML["templates - data-on attributes"] -.->|"markup dispatch"| ACT["ui/actions.js"]
    ACT -.->|"global call"| WAPP["window.app in main.js"]
    BOOT["firebaseConfig.js"] -.->|"globals db, getCollection"| DB["firebase/db.js"]
    MAIN["main.js"] --> MODS["modules - pages"]
    MAIN --> UI["ui"]
    MAIN --> FSV["FirebaseService facade"]
    MAIN ==>|"import()"| LAZY["lazy pages - stock, wholesale, expenses, reports, admin"]
    UI ==>|"import() from business switcher, voice mic, photo control"| FLOWS["rentals, voice flow, photo flow"]
    FLOWS ==>|"photo-weights-ai imports modular SDK"| AISDK["Firebase AI SDK"]
    WAPP -.-> MODS
    UI -.->|"window.app page calls"| MODS
    MODS --> FSV
    MODS --> REPOS["standalone repos"]
    MODS --> CALC["calc - utils"]
    MODS --> STATE["AppState"]
    FSV --> CORE["firebase/core"]
    FSV --> REPOS2["spread repos"]
    CORE -->|"CYCLE"| FSV
    REPOS -->|"CYCLE bill-payments, cash-sessions"| FSV
    CORE --> DB
    REPOS2 --> DB
    REPOS --> DB
    CORE --> STATE
    CORE -->|"emit refresh:view"| EVT(["utils/events.js"])
    EVT -->|"on() subscription"| MODS
    CORE -->|"BACK-EDGE"| UI
    REPOS2 -->|"BACK-EDGE"| UI
    CORE -->|"BACK-EDGE"| TIP["tip, services"]
    HELP["utils/helpers.js"] -->|"BACK-EDGE"| REPOS
```

Edges: solid = static import; dotted = global, markup or `window.app` dispatch; thick = dynamic `import()`;
edges touching the rounded node = event bus. Enforced today: no Firestore call outside the data layer, no
`window.app` in `firebase/`, ratcheted maths and `AppState` writes ([§13.4](#134-architecture-guards)).
Import direction is **not** guarded:

| Cycle / back-edge | Evidence |
|---|---|
| facade ⇄ `core/{listeners,realtime,stock-checkpoint,legacy-scan}`, `repos/{bill-payments,cash-sessions}` | `import { FirebaseService } from '../firestore-service.js'`; safe because used only inside functions |
| data layer → `ui/sync-status.js`, dynamic `ui/ui-manager.js` | `core/listeners.js`, `core/history-window.js`, `core/write-settle.js`, `repos/bill-save.js`, `repos/cash-sessions.js` |
| data layer → `tip/`, `services/` | `core/stock-checkpoint.js`, `repos/bill-save.js`, `repos/tip-health.js`, `photo-weights-ai.js` → `app-check.js`, `firestore-meter.js` → `telemetry.js` |
| `utils/` → data or ui | `utils/helpers.js` → `repos/counters.js`; `keyboard-shortcuts.js`, `open-external.js`, `quota-guard.js` → `ui/*` |
| `auth/` → page; UI → pages | `authentication.js` → `modules/push-notify.js`; `navigation.js` calls `window.app.<page>.init` |

### 3.3 Boot, config and composition root

| Part | Design |
|---|---|
| Environment | `firebaseConfig.js` `getEnvironment`: `?env=` → preview host with `?prod=1` → `localStorage.appEnv` → localhost or preview channel ⇒ development → else production (APK is production) |
| Collection prefix | `COLLECTION_PREFIX` is `''` or `'dev_'`; `window.getCollection(name)` and `db.js` `col(name)` both read it |
| Offline cache | `enablePersistence({ synchronizeTabs: true })`; failure only warns |
| SDK self-heal | compat SDK missing → purge `/vendor/firebase/` caches and reload once, else static error |
| Identity | `<happa-config>` block generated from `happa.config.json` |
| `main.js` | `onDemand(load)` memoises one `import()` and forgets it on failure; `loadUserDataAndInitialize()` shares one in-flight boot; `initializeUserData()` is the boot body ([§6.1](#61-app-boot-cached-first)); `blockOutdatedApp()`; `window.app` registry |

### 3.4 Data layer

| Part | Responsibility | Key contract |
|---|---|---|
| `firestore-service.js` | one facade built by spreading method objects; installs the read meter at import | [§4.1](#41-firebaseservice-composition) |
| `db.js` | shared helpers | `getDb()`, `col(name)`, `CLIENT_VERSION = 5`, `serverCreatedAt()`, `voidAwareStamp()` |
| `core/listeners.js`, `realtime.js` | session listeners, readiness, snapshot diffing, coalesced view refresh | `setupRealtimeListeners()`, `cleanup()`, `markDirty(views, affectsStock)` |
| `core/history-window.js` | in-memory history window; older history on demand; optimistic creates | `ensureHistoryFrom(from)`, `startCreate` |
| `core/stock*.js`, `rebuild-progress.js` | stock = checkpoint + replay; leased rebuild | [§6.5](#65-stock-via-checkpoint-and-replay) |
| `core/write-settle.js`, `reads.js` | when a write counts as saved; one-shot reads that cannot hang | [§6.3](#63-create-and-save-a-bill), [§9.4](#94-timeouts-and-retries) |
| `core/target-heal.js`, `legacy-scan.js` | re-subscribe cached targets (#59); backfill legacy fields | — |
| `repos/*` | one per collection family: names, queries, transactions | [§5.4](#54-internal-interfaces) |

### 3.5 Domain modules

Entry functions per module: [§16](#16-source-code-reference-index).

| Module | Inputs | Outputs / side effects |
|---|---|---|
| `BillingManager` | form edits, saved drafts/auto-saves, a bill opened for edit | 2 s draft auto-save to `drafts`/`autoSaves`; restore offer; checked edit via `updateBillChecked` |
| `PurchaseManager`, `RetailSaleManager` | form lines, payment split, chosen day | owns module-level `pendingBill` (id, number, attempted, restored); bill write ([§6.3](#63-create-and-save-a-bill)); `counters` tx; audit, item frequency, draft delete in background |
| `WholesaleSalesManager` | sale form, stock costs | `wholesaleSales` write (not create-only), Complete all due |
| `OutstandingManager` | open bills (`AppState`), typed amounts, intent store | payment / party payment / write-off tx on bills, session leg, audit ([§6.4](#64-dues-payment-transaction)) |
| `CashManagementManager` | today's session, loaded bills/expenses, counted amount | `cashManagement` open tx, close update, late count, auto-close ([§6.6](#66-cash-day-open-and-close), [§8.8](#88-cash-day-states)) |
| `StockManager` | stock from `getStock`, typed adjustment | optimistic `stockAdjustments` create (reversal id `rev_<id>`), local stock update |
| `ExpensesManager`, Money page | typed expense / withdrawal / account move | `startSaveExpense` → `{record, committed, stored}` (`stored` clears the form offline); a correction voids the old expense and saves a new one with `replacesId` (two operations); `withdrawals`, `settings/accounts` |
| `ItemsManager` | catalogue (`AppState.items`), dialog edits, Excel file | `items` (dialog: `saveItem(item, {expectedRev})`; inline: plain merge), `rateHistory`, rate-change `notifications` |
| `SettingsManager` | device choices, shared `settings/app` | localStorage `settings`/`printerSettings`, theme, printer link; stamp-checked `settings/app` sections (labour, checks, business, UPI: owner or shopSettings manager; photo weights: owner only); receipt: a transaction that merges the patch into the current receipt, no stamp check; own name and password |
| `RolesAccessManager` | `settings/app.roleAccess`, approved users | `AppState.settings.roleAccess` at boot; owner saves switches; `users/{uid}.rentRole` |
| Reports (Money, Insights, Statements) | `AppState` windows, checkpoint state, `monthStats`, `ensureHistoryFrom` | read-only figures from `utils/business-metrics.js` with caveats |
| `VoiceBilling` | speech alternatives, items, parties | fills the form, undo steps, draft auto-save ([§6.7](#67-voice-billing-fill)) |
| `PhotoWeightsFlow` | one photo, purchase form only | downscaled JPEG → Gemini ([§5.2](#52-firebase-ai-logic)) → normalised, editable review; cancel aborts; adds bag-weight chips only; nothing stored |
| `RentalsModule` | `rent_*` listeners, rentals role | rentals writes ([§7.5](#75-rentals-data-contract)); its money never feeds the shop drawer or Money |
### 3.6 Calc invariants

| Invariant | Owner |
|---|---|
| One rounding policy per figure: **new** money amounts in whole rupees half-up, rates and kg unrounded (`ROUNDING`, MONEY-ROUND #129); legacy bills keep paise on unchanged money fields, and a partial payment of an old paise due leaves a paise remainder | `utils/calc/billing.js` (`editKeepsMoney`, `validateDuePayment`) |
| A bill's one stored due is `payment.due`; legacy `dueAmount` is never written; read via `readPayment` / `outstandingDue` | `utils/money.js`, `repos/bill-due.js` `withCanonicalDue` |
| A due payment appends one `payments[]` entry; party payments allocate oldest-first (`allocateOldestFirst`) | `utils/due-payments.js`, `utils/calc/billing.js` |
| Stock is replayed from bills and adjustments at weighted average cost, never stored per bill | `utils/stock-replay.js` |
| The cash drawer is recomputed from the day's bills, expenses and due events; bills never write to the session | `utils/calc/cash.js` `drawerDay`, `utils/cash-session.js` |

Every figure and its spec ID: [calculations.md](calculations.md), [ARCHITECTURE §3](project/ARCHITECTURE.md#3-calculation-map-every-spec-id-and-its-owner).

### 3.7 Cross-cutting services

| Service | Inputs → outputs / side effects |
|---|---|
| `PrinterService` / `PrinterLink` | bill data → raster bytes over Bluetooth, one job at a time; outcome `printed` / `failed` / `uncertain`, print status on the phone ([§6.8](#68-print-a-bill)) |
| `payment-intents` | payment kind, bill, amounts → stable entry ids in localStorage (TTL 24 h, retry window 10 min) |
| `TelemetryService` | captured errors, error toasts → grouped, scrubbed `telemetry` docs; `init()` is never called ([R3](#151-risks)) |
| `AuditService` | actions → `auditLogs`; payment audits are written inside the payment transaction |
| App Check | site key → reCAPTCHA token when idle; enforced only by AI Logic |
| TIP | scenario runs → `tipHealth` counters, `tipFailures` samples |

---

## 4. Class and Interface Design

Most "classes" are module objects (`const X = {…}`) or classes with only `static` members, used as
singletons. Two UML views matter; signatures live in [§5.4](#54-internal-interfaces).

### 4.1 FirebaseService composition

```mermaid
classDiagram
    class FirebaseService {
        <<facade singleton>>
        +settleWrite(writePromise, label)
    }
    class coreMethods {
        <<core: listeners, stock, checkpoint, history>>
        +setupRealtimeListeners()
        +calculateStock()
    }
    class repoMethods {
        <<repos: bill-save, bill-edit, items, settings, cash-days, ...>>
        +savePurchase(bill, opts)
    }
    class standaloneRepos {
        <<bill-payments, cash-sessions, users, counters, ...>>
    }
    class db {
        <<firebase/db.js>>
        +col(name)
    }
    FirebaseService *-- coreMethods
    FirebaseService *-- repoMethods
    coreMethods ..> FirebaseService : cycle import
    standaloneRepos ..> FirebaseService : cycle import
    FirebaseService ..> db
    standaloneRepos ..> db
```

Method objects are spread into one object, so inside a method `this` is `FirebaseService` and a test spy on
the facade intercepts internal calls too. Standalone repos are imported directly by pages and services.

### 4.2 Bill persistence collaboration

```mermaid
classDiagram
    class PurchaseManager {
        -pendingBill
        +saveBillToHistory(options)
    }
    class Helpers {
        <<static>>
        +runExclusive(key, buttons, fn)
    }
    class bill_save {
        <<repos/bill-save.js>>
        +saveBill(collKey, record, label, opts)
        outcome WeakSets
    }
    class write_settle {
        <<core/write-settle.js>>
        +settleWrite(writePromise, label)
    }
    class stock_checkpoint {
        +noteStockWrite(collKey, old, new, opts)
    }
    class PrinterService {
        +printBill(billData, report)
    }
    PurchaseManager --> Helpers
    PurchaseManager ..> bill_save : via FirebaseService
    PurchaseManager ..> PrinterService : onWriteIssued
    bill_save ..> write_settle
    bill_save ..> stock_checkpoint
```
| Object | State / lifecycle |
|---|---|
| `FirebaseService` | created at first import; per-session state lives in `S` ([§8.2](#82-session-object-and-cancellation)); never destroyed |
| `PurchaseManager`, `RetailSaleManager` | own module-level `pendingBill` (`id`, `billNumber`, `attempted`, `restored`); cleared after a confirmed save or form clear |
| `bill-save.js` | `WeakSet` outcome flags read by `savedText` / `saveUnconfirmed`; attempt `Map`s live for the module (Unverified: pruning, [A2](#152-assumptions)) |
| `Helpers` | `inFlightLocks` set, per tab |
| Injected factories | `createSyncStatus({win, doc, storage, freshness})`, `createQuotaGuard(env)`, `PrinterLink({transport, timeouts, sleep, now})` — tests build their own |
| Gemini model (`photo-weights-ai.js`) | built on first photo; reset only if building it fails |

---

## 5. API and Contract Design

The app has **no HTTP API of its own**. Server contracts: the push-sender web app, Firebase AI Logic,
Firestore rules, and two read-only GitHub URLs.

In this section: [5.1 push sender](#51-push-sender-web-app) · [5.2 AI Logic](#52-firebase-ai-logic) · [5.4 internal interfaces](#54-internal-interfaces) · [5.5 rules](#55-firestore-rules-as-the-server-contract) · [5.6 events](#56-event-bus-contract) · [5.7 actions](#57-action-grammar)

### 5.1 Push-sender web app

[`push-sender/Main.js`](../push-sender/Main.js) (entry points, limits), [`push-sender/Core.js`](../push-sender/Core.js)
(pure logic, Node-tested), [`appsscript.json`](../push-sender/appsscript.json).

| Item | Contract |
|---|---|
| Deployment | `executeAs: USER_DEPLOYING`, `access: ANYONE_ANONYMOUS` |
| `POST` body | `{project, eventId, delay?}`; `project` ∈ `bahi-happa`, `bahi-happa-dev`; `eventId` `^[\w-]{1,120}$`; `delay` ≤ 60 s (test panel) |
| `POST` result | `bad request`; `{repeat: true}` within 600 s; `busy` (over 60 calls/min, 10 delayed/min, or 20 s lock); `failed`; `{ok, docs, targets, sent, stale, failed, limited}` |
| `GET` | `{ok: true, app: 'bahi-push'}` |
| `sweep()` | every 5 min per project from a cursor (2 min overlap, 2 days max age); recovers **missed trigger calls only** |
| Processing | best effort: sends existing un-pushed docs for the event to the recipients' devices, then marks them `pushed` whatever the outcome — steps in [§6.9](#69-push-notification-send), limits in [R23](#151-risks) |
| Payload | Android: `notification` + data, channel "Bahi"; web: data only, shown by the service worker |
| Client | `triggerPush(eventId) → bool` (fire and forget); `requestPush(eventId, {delay})` (test panel); both no-op unless `col('notifications') === 'notifications'` |

### 5.2 Firebase AI Logic

| Item | Contract (`firebase/photo-weights-ai.js`, `utils/photo-weights.js`) |
|---|---|
| Call | `readWeightsPhoto(blob, {signal, deps, onRetry}) → Promise<Object>` (JSON parsed, then `normaliseReading`) |
| Model | `gemini-3.5-flash-lite`, `temperature: 0`, JSON response schema, `GoogleAIBackend`, limited-use App Check tokens |
| Failures | `{code: 'app-check'}` when App Check cannot start; overload retries and timeout in [§9.4](#94-timeouts-and-retries) |
| Data | nothing stored; the user reviews and the form is filled |

### 5.3 Other external reads

`app-identity.js` `latestReleaseApi` (GitHub `releases/latest`, update banner in `modules/app-updates.js`) and
`apkDownloadUrl` (link only).

### 5.4 Internal interfaces

| Interface | Returns | Throws / codes | Implementer |
|---|---|---|---|
| `saveBill(collKey, record, label, {retry, createOnly, strict})` | `record`; outcome in `unconfirmedBills` / `savedOnPhoneBills` / `keptServerPaymentBills` | `already-saved` (`.bill`), `voided`, `deadline-exceeded`; `error.nothingQueued` | `repos/bill-save.js` ([§6.3](#63-create-and-save-a-bill)) |
| `updateBillChecked(collKey, record, {reason, audit})` | record | `voided`, `conflict` (payment recorded elsewhere), `reason-required`; caller adds `edit-timeout` after 20 s | `repos/bill-edit.js`, `BillingManager.saveEditedBill` |
| `voidBillDoc(collKey, bill, reason, {audit})` | voided record | `reason-required`, `not-found`, `already-voided`, `has-payments` | `repos/bill-edit.js` |
| `updateBillInTransaction(collKey, billId, sessionId, change)` | `change(fresh, session) → {result, bill?, session?, audit?}` result | `not-found` (after one legacy `id` lookup) | `repos/bill-payments.js` ([§6.4](#64-dues-payment-transaction)) |
| `updateBillsInTransaction(collKey, billIds, change)` | result, all or nothing | `not-found` with `ids` | `repos/bill-payments.js` |
| `readBillFromServer(collKey, billId, timeoutMs = 6000)` | data, `false` (no bill) or `null` (no answer) | never | `repos/bill-payments.js` |
| `dayCounter({prefix, dateStr, billsCollection, dayStart, dayEnd})` | `{transactional, next()}` | tx errors | `repos/counters.js` |
| `openCashSession(session)` | `{session, joined}` | `cash/needs-internet` | `repos/cash-days.js` ([§6.6](#66-cash-day-open-and-close)) |
| `updateSessionChecked(id, fieldsFor)` | updated session, or `null` (missing or nothing to write); tx | network | `repos/cash-sessions.js` |
| `updateSession(id, fields)`, `addSessionEntry(id, field, entry)` | server-ack promise (queued at once; field update / `arrayUnion`) | rules | `repos/cash-sessions.js` |
| `startSaveStockAdjustment(adj, {id})` | `{record, committed}` (optimistic) | via `committed` | `repos/stock-records.js` |
| `startSaveExpense(expense, {id})` | `{record, committed, stored: Promise<boolean or null>}`; `stored` lets the form clear offline | via `committed` | `repos/expenses.js` |
| `saveItem(item, {expectedRev})` | item | `changed-elsewhere`, `needs-internet` (only with `expectedRev`; else plain merge) | `repos/items.js` |
| `calculateStock()` | `{[itemKey]: {quantity, rate}}`; does not publish | logs | `core/stock.js` |
| `getStock()` | same; publishes `AppState.stock`, `stockReady`, `stockApprox`; caches ready stock per data version | logs | `core/stock.js` |
| `userProfile(uid).read({source})` | `{exists, data, fromCache}`; no option = SDK default `get()` | SDK errors | `repos/users.js` |
| `loadAppSettings({refresh})` | cached promise: data, or `null` when the doc is missing | **rejects** when it cannot be read | `repos/settings.js` |
| Checked settings-section saves (`saveSharedLabourSettings`, `saveRoleAccess`, …) | Promise; tx on `<section>UpdatedAt`; `{checked: false}` = plain merge that works offline | `changed-elsewhere`, `needs-internet` | `repos/settings.js` |
| `isClientVersionSupported()` | `Promise<bool>`; **fails open** (`true`) on read error | never | `repos/settings.js` |
| `changeUserRole(userId, fields, ownerChange, {notifyRole})` | Promise; online-only batch | `needs-internet`, rules | `repos/user-profiles.js` |
| `getWithRetry(query or factory, label, {attempts, timeoutMs})` | snapshot | last error | `core/reads.js` |
| `settleWrite(writePromise, label)` | `{pending, stored}` | rejects if refused before release | `core/write-settle.js` |
| `Helpers.generateBillNumber(prefix, coll)` | counter number or device-scoped number | never | `utils/helpers.js` |

### 5.5 Firestore rules as the server contract

`firestore.rules` is the **only** server-side authorization and validation (no Cloud Functions). Role helpers
are at the top; most business collections share the wildcard `match /{collection}/{docId}` (line 1777), where
owners skip some per-collection validators (named in [§11.3](#113-enforcement-exceptions)).

| Validator | Line | Enforces |
|---|---|---|
| `isApprovedIn`, `isOwnerIn`, `isManagerIn` | 9, 15, 21 | profile exists, status not `pending`/`rejected`, role in set (disable relies on `role` being deleted, [R11](#151-risks)) |
| `businessAccess` | 741 | approved in the matching users collection; unknown collections denied |
| `roleAccessOf`, `billEditDaysFor` | 41, 48 | `settings/app.roleAccess`; `editDays` 0–30, default 2 |
| `validBillCreate` | 277 | non-owner: own `userId`, `createdAt == request.time`; if `enteredAt` present, `timestamp` within editDays+1 days before it and cash only on the same IST day |
| `billUpdateAs` | 243 | owner any time; manager (any bill) and Member (own bill) only within `editDays` of server `createdAt`; logged fields need `editCount + 1` and `edits/{n}`; payments via bookkeeping-only updates; void by owner, or creator within the window, never with payments |
| `appendsOneEntry`, `paymentMoneyOk`, `billMoneyOk`, `clearOk`, `dueMirrorOk` | 173, 184, 157, 212, 144 | `payments[]` grows by one; money delta equals the entry; paid ≤ total + ₹1.01; `cleared` only at due ≈ 0; `dueAmount` mirror equals `payment.due` |
| `expenseDayInWindow`, `canUpdateExpense`, `expenseVoidOk` | 350, 358, 376 | non-owner expense create: `day` optional, if present within editDays+4; non-owner updates only legacy backfill or no-op; void via `expenseVoidOk` |
| `validCashCreate`, `cashAppendOk`, `cashCloseOk`, `cashLateCountOk`, `cashStaysClosed` | 400, 415, 422, 438, 632 | non-owners: own `cash_<date>`, one entry, close once, late count; nobody reopens a closed day |
| `validCounterCreate`, `counterIncrementOk` | 477, 482 | non-owners: initialised counter +1 exactly; uninitialised may jump forward |
| `voidAwareWriter`, `writesCurrentClient` | 67, 716 | `writtenAt == request.time`, `clientVersion` ≥ 4; ≥ 3 when `enforceClientVersion` |
| `checkpointRules` | 794 | `current`: owner/manager full writes (void-aware); any approved user only `stale*` keys (may create it as a stale stub); `legacyScan`: owner/manager |
| `validNotificationCreate`, `notificationReadOnly` | 521, 571 | allowed types per role; recipient sets only `read`/`readAt` |
| `pushDeviceOk` | 2103 | device fields; prod `users` only (no `dev_users/{uid}/devices` match, [R9](#151-risks)) |
| `validAuditEntry`, `isExpiredAuditEntry`, `validTelemetryEntry` | 931, 947, 964 | own uid, action regex, delete after 90 days; telemetry whitelist |
| `canCreateProfile`, `profileRoleChangeOk`, `teamOwnersOk`, `workerRoleOk` | 822, 852, 874, 837 | self-created pending Member; never zero owners; worker accounts pinned to Member |
| `canDeleteRecord` | 637 | bills: owner, voided only; expenses: owner; withdrawals: finance manager; `settings/team`: never |
| `validRentPublic`, `rentRoleOf`, `canManageRent` | 1601, 993, 1004 | rentals (rental roles are separate from shop roles) |

Size: 124,328 bytes (LF) against the project's own guard `BUDGET_BYTES = 126000` in
`scripts/check-rules-size.js` ([R5](#151-risks)). Rule docs: [security.md](security.md) (partly stale, [§15.3](#153-documentation-drift)), [role-permissions.md](role-permissions.md).

### 5.6 Event bus contract

`utils/events.js`: `on(name, fn) → unsubscribe`, `off`, `emit(name, ...args) → handlers run`.

| Event | Payload | Emitter → subscribers |
|---|---|---|
| `refresh:<view>` (`REFRESH.*`: items, dropdowns, history, due, stock, expenses, money, insights, statements, today) | none | `core/realtime.js` flush → page modules; lazy pages via `main.js` |
| `itemFrequency:changed` | `itemFrequency/global` doc data | `core/listeners.js` → billing dropdowns |
| `data:freshness` | `null`, `'cache'`, `'server'` | `utils/data-freshness.js` → `SyncStatus` |
| `reads:alert` | `{kind, reads}` | read meter → TIP `SessionReads` |
| `toast:error` | one `{message, ref}` object | `UIManager.showToast` → telemetry |
| `firestore:denied` | `(sourceLabel, error)` | read meter → `SecurityMonitor` |
| `printStatus:changed`, `printer:changed`, `reminders:changed`, `todos:changed`, `bill:cleared` | varies | services/pages |

DOM events: `aadhat:tabshown` `{detail: {tabId, section}}`, `aadhat:langchange`. `data-events.test.js` checks
every `REFRESH` event has a subscriber and that `firebase/` never touches `window.app`.

### 5.7 Action grammar

`ui/actions.js`: `data-on<type>="ns.fn(args)"` resolved under `window.app` only (`__proto__`, `constructor`,
`prototype` refused; no `eval`). Types: `click`, `change`, `input`, `submit`, `keydown`, `keyup`, `focus`
(DOM `focusin`), `blur` (DOM `focusout`), `toggle`, `enter` (Enter keydown); `focus`, `blur`, `toggle` act
only on the element itself. `data-onhold` runs on a 550 ms press or a right-click (`contextmenu`) and swallows the click that ends the hold. Args: literals, `event`, `this`, `this.value|checked|open|dataset.x`. Inline
`on*=` attributes are banned (`inline-handlers.test.js`).

### 5.8 Error codes

Coded errors are listed beside their owning contract: bill save, edit, payments, cash, items and settings in [§5.4](#54-internal-interfaces); `exceeds-due` in [§6.4](#64-dues-payment-transaction); `app-check` in [§5.2](#52-firebase-ai-logic). User-facing text: [§10.1](#101-strategy).

---

## 6. Sequence and Execution Flows

In this section: [6.1 boot](#61-app-boot-cached-first) · [6.2 approval](#62-approval-role-resolution-and-logout) · [6.3 bill save](#63-create-and-save-a-bill) · [6.4 payment](#64-dues-payment-transaction) · [6.5 stock](#65-stock-via-checkpoint-and-replay) · [6.6 cash day](#66-cash-day-open-and-close) · [6.7 voice](#67-voice-billing-fill) · [6.8 print](#68-print-a-bill) · [6.9 push](#69-push-notification-send) · [6.10 navigation](#610-navigate-to-a-lazy-page)

### 6.1 App boot (cached-first)

Script order (`www/index.html`): install-prompt capture → compat SDK (`defer`, SRI) → `modulepreload` hints →
inline `#themeBoot` (only inline script, hashed in CSP) → boot splash → `firebaseConfig.js` → `sw-register.js`
→ `js/main.js` (module).

```mermaid
sequenceDiagram
    autonumber
    participant C as "firebaseConfig.js"
    participant M as "main.js"
    participant A as "Firebase Auth"
    participant U as "repos/users.js"
    participant ST as "repos/settings.js"
    participant L as "core/listeners.js"
    participant F as "Firestore SDK and cache"
    C->>F: init app, enablePersistence
    M->>M: language catalogue, shell templates, eager pages in background
    M->>A: onAuthStateChanged
    A-->>M: user
    M->>U: profile read with SDK default get
    alt missing or pending
        U->>F: read again from server
    end
    Note over M,U: approval branches in 6.2
    M->>ST: loadAppSettings and isClientVersionSupported in parallel
    M->>L: setupRealtimeListeners
    L->>F: items listener, checkpoint listener
    alt cached checkpoint covers the window, or server answer, or offline
        F-->>L: checkpoint gate passes at once
    else cached checkpoint does not cover the window
        F-->>L: after 2.5 s proceed with the cached checkpoint, server answer adopted later
    else no cached checkpoint
        F-->>L: after 10 s proceed
    end
    loop each history and dues listener, started after the checkpoint gate
        L->>F: onSnapshot with metadata changes
        alt warm cache has docs
            F-->>L: cache snapshot, ready by cache
        else cold cache online
            F-->>L: server snapshot, or ready by cache-timeout after 10 s
        else offline
            F-->>L: cache snapshot, ready by offline-cache
        end
    end
    break required listener fails before ready
        L-->>M: reject, cleanup, toast, TIP loadFailed, boot stops
    end
    L-->>M: ready, sealFreshness
    M->>M: race version check against 1.5 s
    break minClientVersion above CLIENT_VERSION, now or later
        M->>M: blockOutdatedApp and cleanup, app stays blocked
    end
    M->>M: choose start page, show first screen
    par after first screen
        M->>M: prepareStock defer, SyncStatus.start, idle preloads
    end
    F-->>L: server snapshots later, freshness becomes server
```

The `itemFrequency/global` listener does not gate startup. Until every listener hears the server, figures show "Updating…" ([§8.3](#83-data-freshness)).

### 6.2 Approval, role resolution and logout

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant AM as "AuthManager"
    participant FA as "Firebase Auth"
    participant M as "main.js boot gate"
    User->>AM: email and password, or worker username and PIN
    AM->>FA: signIn, local backoff after wrong passwords
    AM->>AM: completeSignIn
    break no profile during sign-in or register
        AM->>AM: createPendingProfile, waiting card
    end
    FA-->>M: onAuthStateChanged, ignored while authFlowInProgress
    break profile missing at boot
        M->>FA: signOut, account not found notice
    end
    break status pending
        M-->>User: waiting card with Check again
    end
    break status rejected or disabled
        M->>FA: signOut, notice
    end
    M->>M: approved, AppState.userRole, rentRole, userName, lang, device check
    Note over User,M: later, logout
    User->>AM: Log out
    opt unsent writes on this phone
        loop until all sent, forced logout, or Cancel
            AM-->>User: Cancel, Wait and sync, or Log out anyway
            break Cancel
                AM-->>User: stays signed in, session and queued writes kept
            end
            alt Wait and sync, offline or still unsent after the wait
                AM-->>User: warning toast, show the choice again
            else Wait and sync, all sent
                AM->>AM: leave the loop
            else Log out anyway, not confirmed
                AM-->>User: show the choice again
            else Log out anyway, confirmed
                AM->>AM: audit LOGOUT_WITH_UNSENT, leave the loop, unsent writes left behind
            end
        end
    end
    AM->>FA: PushNotify.forget, signOut
    FA-->>M: user null, FirebaseService.cleanup and module resets
```

Rules re-check the role on every request; client gating is UX only ([§11.3](#113-enforcement-exceptions)).

### 6.3 Create and save a bill

Owner of the bill-save design. Trace: `PurchaseManager.saveBillToHistory` → `Helpers.runExclusive('purchase')`
→ `_saveBill` → `FirebaseService.savePurchase(bill, {retry, createOnly: restored or not retry, strict when
restored})` → `repos/bill-save.js` `saveBill`. Retail is the same; wholesale passes `{retry}` only.

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant PM as "PurchaseManager"
    participant BS as "repos/bill-save.js"
    participant F as "Firestore SDK"
    participant WS as "write-settle"
    User->>PM: Save
    PM->>PM: lock, checks, bill number, pendingBill id
    alt restored copy while offline
        PM->>PM: clear restored flag, plain first save
    end
    PM->>BS: savePurchase
    PM-->>PM: print callback right after starting the save, restored copies wait for it
    alt offline retry
        BS->>WS: offlineRetryOutcome on the first attempt
        Note right of BS: stored same content, or unknown, means no new write
    else online retry
        BS->>F: retryBillSave transaction
        break bill voided on the server
            BS-->>PM: throw voided
        end
        Note right of BS: payments meanwhile means merge non-money fields only
    else online first save, createOnly
        BS->>F: create-only transaction, 3 s wait
        break id exists and not this phone
            BS-->>PM: throw already-saved, offer the saved bill
        end
        break no answer and strict
            BS-->>PM: throw, nothingQueued
        end
        Note right of BS: no answer and not strict means fall back to the queued set below
    else offline first save, resend or fallback
        BS->>F: docRef.set with server createdAt
        BS->>WS: settleWrite
        break refused before release
            BS-->>PM: throw nothingQueued, local copy forgotten
        end
    end
    BS->>BS: noteStockWrite, noteMonthWrite on written paths
    BS-->>PM: record with outcome flags
    PM-->>User: savedText or not confirmed
```

| Outcome | Shown | Record state |
|---|---|---|
| Server ack within 1.5 s, or stored locally while online | "Saved" (write keeps syncing) | `pending` false or true, no flag |
| Stored locally, still pending, browser offline | "Saved on this phone" (`savedOnPhoneOnly`) | `savedOnPhoneBills` |
| Online retry found payments recorded meanwhile | server payment kept | `keptServerPaymentBills` |
| Not stored locally in 10 s, or offline retry with unknown outcome | "Not confirmed"; form kept | `unconfirmedBills`; retry reuses the id |
| Write refused after release | late error toast `msg.sync.save_failed_on_server` | `console.error` |
| Same id saved by another phone | saved-bill offer | `already-saved` |

Print: the `onWriteIssued` callback runs right after the save starts, possibly before a create transaction
writes ([R13](#151-risks)). Create-only is **attempted** only when reachable: after a create-tx timeout an
ordinary first save falls back to a queued `set()`, and later first saves skip the tx for up to 2 min (until a
write is acked) even while `navigator.onLine`; strict restored saves reject instead. A timed-out create tx is
not cancelled: late-create tracking (`watchLateCreate`, `lateCreateOutcome`) reconciles it if it lands, finds
a foreign bill, or the queued write is refused. An offline restored copy becomes a plain first save
([R25](#151-risks)). After the write, the listener snapshot triggers `markDirty` → 150 ms flush → `getStock`.
State view: [§8.7](#87-bill-save-states).

### 6.4 Dues payment transaction

Owner of payment atomicity. Trace: `OutstandingManager.recordDuePayment` → `_recordDuePayment` →
`applyPaymentTransaction` → `repos/bill-payments.js` `updateBillInTransaction`.

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant OM as "OutstandingManager"
    participant PI as "payment-intents"
    participant BP as "repos/bill-payments.js"
    participant F as "Firestore transaction"
    User->>OM: Record cash and online
    break this phone's earlier try already landed
        OM-->>User: already recorded, or ask Record again after 10 min
    end
    OM->>OM: lock, validateDuePayment, online check
    break invalid amount or offline
        OM-->>User: message, nothing sent
    end
    OM->>PI: paymentIntentIds gives stable entry id
    OM->>BP: updateBillInTransaction bill, today's open session
    BP->>F: get bill, get session
    F-->>OM: change with fresh data
    break bill voided
        OM-->>User: voided, nothing written
    end
    alt entry id already in payments
        OM-->>BP: idempotent success, result only, no write
    else new entry
        break total above due plus tolerance
            OM-->>User: exceeds-due, nothing written
        end
        OM-->>BP: bill fields, session leg if today's session is open, audit pay id
        BP->>F: update bill, update session, set auditLogs pay id
    end
    alt committed
        F-->>OM: settlePaymentIntent, refresh views
    else error after sending, outcome unknown
        OM->>BP: readBillFromServer 6 s
        OM-->>User: recorded, not recorded, unconfirmed, changed elsewhere, or clock wrong
    end
```

Invariants: one server transaction on fresh data; checks in order voided → existing entry id → exceeds due;
entry id from the intent key; audit doc `pay_<entryId>` in the same commit; a missing doc is retried once via
the legacy `where('id', '==', billId)`. Party payments are **one** `updateBillsInTransaction` over all the
party's bills (oldest-first, one audit doc covering them) and write no drawer leg (intentional,
[§14.2](#142-key-decisions)). Write-off sets `payment.due = 0`, adds `writtenOff`, appends a `writeOff` entry.

**Payment seems missing — triage:**
1. This phone: the intent and entry id in `aadhat.paymentIntents` (another phone has its own, [R26](#151-risks)).
2. The bill as the server has it (`readBillFromServer`): is the entry id in `payments[]`?
3. The audit doc, written in the same commit: single payment `auditLogs/pay_<entryId>`; party payment one doc `pay_<first intent entry id>` covering all allocated bills.
4. Drawer: due events come from bill `payments[]`, deduped with session legs by id; party payments have no leg by design ([§14.2](#142-key-decisions)).

### 6.5 Stock via checkpoint and replay

Owner of the checkpoint rebuild. `calculateStock()` (`core/stock.js`): no window yet → replay all; usable
checkpoint → `computeStockFrom(state, asOf, …)`; otherwise `decideStockRebuild` → `approximate` (Member with a
stale checkpoint), `wait` (other user's lease, ≤ 45 s), `join`, `rebuild`, or `full-read`.

```mermaid
sequenceDiagram
    autonumber
    participant SK as "core/stock.js"
    participant CP as "stock-checkpoint"
    participant RP as "rebuild-progress"
    participant F as "Firestore"
    SK->>CP: rebuildStockCheckpoint
    CP->>F: lease transaction on stockCheckpoints current
    alt fresh, matches items, under 7 days
        F-->>CP: fresh
        CP-->>SK: return fresh, wait briefly for the listener copy
    else other user's unexpired lease
        F-->>CP: leased
        CP-->>SK: return leased, wait for their checkpoint
    else free or own lease
        F-->>CP: acquired, rebuildingUntil plus 10 min, token
        loop pages of 500 per history collection
            RP->>RP: wait up to 15 s for pending writes
            RP->>F: getWithRetry page by document id
            RP->>RP: re-read page if a delete happened meanwhile, save progress
        end
        alt cancelled, offline, backfill failed, or too large
            CP-->>SK: terminal status, no commit
        else state built
            CP->>F: commit only if token and staleCount unchanged
            alt token or staleCount changed
                F-->>CP: conflict
            else committed
                CP->>CP: adoptCheckpoint, markDirty stockView
            end
        end
        CP->>F: cleanup, release the lease unless built
    end
    SK->>SK: computeStockFrom the checkpoint, or full read
```

Every bill/adjustment write calls `noteStockWrite`; a write before `asOf` marks the checkpoint stale. Resume:
stored progress is reused only for the same UID, environment, window start and stale count, at most 1 day
old, and only if localStorage works. The same user may take over their own unexpired lease
([R24](#151-risks)). `STOCK_REPLAY_FORMAT = 5`; payload cap 900 KiB.

### 6.6 Cash day open and close

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant CM as "CashManagementManager"
    participant CD as "repos/cash-days.js"
    participant CS as "repos/cash-sessions.js"
    participant F as "Firestore"
    User->>CM: Open with opening amount
    CM->>CM: openingCheck vs last counted close, confirm if above 1 rupee
    CM->>CD: openCashSession
    break offline or unavailable
        CD-->>CM: cash/needs-internet, nothing written
    end
    CD->>F: server query of sessions for the date
    alt any session exists, incl legacy random id
        CD-->>CM: joined
    else
        CD->>F: transaction on cash_date, join or set
    end
    Note over CM,F: bills never write to the session, drawerDay recomputes the day
    User->>CM: Close with counted amount
    alt offline
        CM->>CM: saveOfflineCount on this phone and return, finish online later
    else online
        CM->>CM: confirm if this phone has unsent writes
        CM->>CM: expected from sessionTotals and drawerDay, closeCheck
        CM->>CS: updateSession closing fields, plain update
        Note over CS,F: non-owners close once, owners may overwrite R22
        CM->>CM: notifyCash close, audit
    end
```

Next open: `autoSignOutPreviousDays` closes stale days via `updateSessionChecked` with `counted: false`.
State view: [§8.8](#88-cash-day-states).

### 6.7 Voice billing fill

| Step | Guard / outcome |
|---|---|
| Hold the mic (`ui/voice-mic.js`), flow loaded by `import()` | native app without mic permission → message; slide off cancels; short tap listens to the first pause |
| Heard alternatives → `pickWholeBill`, `rankPartyMatches` | nothing understood → "Not understood"; "undo" undoes the last step |
| Check sheet; hold again to merge more speech | form save lock busy → "finish saving first" |
| Fill bill: `applySheet` sets party, lines, rate, labour, payment, day; pushes an undo step | calls `BillingManager.triggerAutoSave` → normal draft auto-save |
| No completed bill is saved | the user still taps Save ([§6.3](#63-create-and-save-a-bill)) |

### 6.8 Print a bill

```mermaid
sequenceDiagram
    participant PS as "PrinterService"
    participant PL as "PrinterLink queue"
    participant BT as "bluetoothSerial"
    break cannot print, web or no printer
        PS->>PS: image preview to save or share
    end
    PS->>PL: send raster bytes, quick mode, one job at a time
    opt key marked may-have-printed within 24 h
        PL->>PS: confirmReprint
        break reprint declined
            PL-->>PS: cancelled, no connect and no write
        end
    end
    PL->>BT: check, else one quick connect attempt
    break connect fails, nothing sent
        PL-->>PS: failed, job ends
        PS-->>PS: toast, preview with a Print button for the user, up to 3 tries in total
    end
    PL->>BT: write with timeout
    alt error or drop after bytes may have left
        PL-->>PS: uncertain, mark may-have-printed 24 h
    else
        PL-->>PS: printed
    end
```

Automatic connect retries happen only in full mode (Test print, manual connect). Receipts are 1-bit canvas
rasters (`GS v 0`), so Hindi prints like English. Timeouts in [§9.4](#94-timeouts-and-retries).

### 6.9 Push notification send

```mermaid
sequenceDiagram
    autonumber
    participant NR as "repos/notifications.js"
    participant F as "Firestore"
    participant PS as "push-sender"
    participant FCM as "FCM v1"
    participant D as "Device"
    NR->>F: batch set notifications eventKey_uid, durable bell docs
    NR->>PS: triggerPush eventId, fire and forget, prod prefix only
    alt call lost or busy
        Note over PS: the 5 min sweep picks the docs up later
    end
    PS->>F: query notifications by eventKey, or by timestamp for the sweep, limit 200
    PS->>PS: filter pending locally, drop pushed or read docs
    PS->>F: list recipients' devices
    PS->>FCM: one message per device, retry once if retryable
    alt token unregistered
        PS->>F: delete device doc
    end
    PS->>F: mark every pending doc pushed, even failed ones
    alt Android
        FCM-->>D: notification payload, system shows it, FirebaseMessaging listeners
    else web, inactive while vapidKey is empty
        FCM-->>D: data payload, service worker shows it if no visible client
    end
```

Delivery is best effort: no exactly-once, no time guarantee, failed sends are not retried, and the 200-doc
limit applies before the pending filter, so already pushed or read docs use up the limit ([R23](#151-risks)). The bell (Firestore docs) is the
durable channel.

### 6.10 Navigate to a lazy page

| Step | Guard / outcome |
|---|---|
| `data-onclick="nav.showTab(...)"` → `NavigationManager.showTabFromNav` | `resolveRoute` + `refusal` from `roleAccess`: refused → toast and fallback tab |
| Stock, Wholesale, Expenses | `TemplateLoader.ensurePage` loads the template **and** the page code (`TemplateLoader.pageCode`) in parallel |
| Other lazy pages (Money, Insights, Statements …) | template first; the delayed `window.app.<page>.init()` wrapper (100 ms) imports the module |
| Navigation moved on meanwhile | `navSeq` drops the stale template continuation only |
| Shown | `showTab` records history, sets the active tab, dispatches `aadhat:tabshown` (flushes pending refreshes for that tab) |

---

## 7. Database and Data Design

In this section: [7.2 collections](#72-collections) · [7.3 ER](#73-shop-entity-relationships) · [7.4 aggregates](#74-aggregate-documents) · [7.5 rentals](#75-rentals-data-contract) · [7.6 indexes](#76-indexes) · [7.8 transactions](#78-transactions-and-batches) · [7.9 migrations](#79-migrations-versioning-and-backups)

### 7.1 Conventions

| Topic | Rule |
|---|---|
| Projects | `bahi-happa` (prod) and `bahi-happa-dev` (test), one Firestore database each |
| Prefix | dev/preview use `dev_<name>` in the same project ([§3.3](#33-boot-config-and-composition-root)); approval per prefix (`users` vs `dev_users`, rules `baseName` / `usersOf`) |
| Bill ids | forms make the id once with `Helpers.generateId()` (base-36 time + `Math.random`) and store it as field `id` too; `doc().id` only as a repo fallback; legacy bills may have a numeric `id` field and a random doc id |
| Other ids | expenses and adjustments: phone-made `doc().id`, **no** `id` field in the stored data (`startCreate`); see [§7.2](#72-collections) for deterministic ids |
| Times | `timestamp` (ms, windows and ordering), `enteredAt` (phone clock), `createdAt` (server `Timestamp`, edit window), `date` (string: ISO for purchase/retail, `en-IN` locale for wholesale, [R18](#151-risks)) |
| Money | new amounts in whole rupees (legacy paise kept); `payment.due` is the only stored due ([§3.6](#36-calc-invariants)) |
| Stamps | `clientVersion`, `writtenAt == request.time` on void-aware writes (`voidAwareStamp()`) |

### 7.2 Collections

| Collection | Doc id | Key fields |
|---|---|---|
| `purchases`, `retailSales`, `wholesaleSales` | form id | `billNumber`, `userId`, `customerName`, times, `items[]`, totals, `laborCharges`, `payment{cash, online, due, writtenOff, total}`, `payments[]`, `paidAt`, `openDue`, `cleared*`, `editCount`, `voided*`, `clientVersion` |
| `<bill>/edits/{n}` | `n` = 1, 2 … | `by`, `at`, `reason`, `fields{k: {before, after}}` |
| `items` | auto | names, `rates[]`, `saleRates[]`, `wholesaleRates[]`, `archived`, `rev` |
| `rateHistory` | `historyDocId(itemId, at, seq)`, sorts newest first within an item (id-range reads, no composite index) | `itemId`, `field`, `old`, `new`, `by`, `at` (append-only) |
| `counters` | `{P,S,W}{YYYYMMDD}` | `next`, `initialized` |
| `expenses`, `personalExpenses`, `personalExpenseDays` | phone id; day `YYYY-MM-DD` | amount, category, mode, `day`; day doc `amounts{expId}` |
| `stockAdjustments`, `withdrawals` | phone id; reversals `rev_<id>` | `itemId`, `adjustType`, `quantity`; `amount` |
| `cashManagement` | `cash_<YYYY-MM-DD>` (legacy: random ids) | `openingBalance`, `signedOut`, `duePayments[]`, `cashDeposits[]`, `closingBalance`, `expectedBalance`, `difference`, `counted` |
| `settings` | `app`, `team`, `accounts` | `app`: `roleAccess`, `minClientVersion`, `pauseBackgroundReads`, shared sections + `<section>UpdatedAt`; `team`: `people`, `ownerUids`; `accounts`: balances |
| `users` (+ `devices` subcollection) | auth uid; device: hash of FCM token | `role`, `status`, `rentRole`, `lang`; device `token`, `platform`, `on`, `kinds` |
| `notifications` | `<eventKey>_<recipientUid>` | `type`, `userId`, `eventKey`, `read`, `timestamp`, `pushed` (sender only) |
| `drafts`, `autoSaves` | phone id; uid | draft bill state |
| `stockCheckpoints`, `monthStats`, `rateStats` | `current` / `legacyScan`; `YYYY-MM`; `<itemId>_<YYYY>` | aggregates ([§7.4](#74-aggregate-documents)) |
| `auditLogs` | auto, or `pay_<entryId>` / `wo_<entryId>` | `action`, `userId`, `details`, `timestamp`, `serverTime` |
| Peripheral | — | `itemFrequency/global`, `anomalies`, `reminders`, `telemetry`, `deviceLog`, `tipHealth`, `tipFailures`, `workers`, `recurringBills`, legacy `cashSessions` |
| Rentals | — | `rent_*` ([§7.5](#75-rentals-data-contract)) |

**Proposed only:** `parties` / `partyIndex` ([parties-design.md](parties-design.md)); today a party is the
free-text `customerName` grouped by `utils/parties.js` `partyNameKey`.

**Bill shapes and field impact.** Shapes: `types/happa.d.ts` (`Bill`, `BillLine`, `Payment`; all optional
because records span app versions). A purchase/retail line stores `{itemId, name, qty, rate, total, weights[], …}`;
wholesale lines (create and edit) store `quantity` (= the form's `qty`) — current, not legacy; very old bills use
`item`/`amount`. Read lines only through `readLineItem`; a `payments[]` entry is `{id, amount, cash, online, at, date, recordedBy,
note?, settlesDue?}` or a write-off `{kind: 'writeOff', amount, reason, …}`. Adding a bill field touches:

| Touchpoint | Where |
|---|---|
| Create, retry merge, money split | `repos/bill-save.js` `saveBill` / `retryBillSave`; `repos/bill-fields.js` `BILL_MONEY_FIELDS` |
| Edit record and checked edit | `utils/bill-edits.js` `EDIT_FIELDS` (client list of logged fields), `repos/bill-edit.js`, rules `editLoggedFields` (same list) |
| Rules | `validBillCreate`, `billUpdateAs`, `changedMoneyOk` ([§5.5](#55-firestore-rules-as-the-server-contract)) |
| Legacy readers | `utils/money.js` (`readPayment`, `readLineItem`, `billTotal`) |
| Consumers | calc (`utils/calc/*`, `stock-replay.js`, `business-metrics.js`), receipt drawing, exports, oracle tests |
### 7.3 Shop entity relationships

```mermaid
erDiagram
    USERS ||--o{ BILL : "creator userId"
    USERS ||--o{ NOTIFICATIONS : "recipient userId"
    SETTINGS_TEAM }o--o{ USERS : "ownerUids"
    BILL ||--o{ BILL_EDIT : "edits n"
    BILL }o--o{ ITEMS : "items itemId"
    BILL }o--o{ AUDITLOGS : "pay and wo ids, party audit covers many bills"
    CASHMANAGEMENT }o--o{ BILL : "optional duePayments legs"
    ITEMS ||--o{ RATEHISTORY : "itemId"
    ITEMS ||--o{ STOCKADJUSTMENTS : "itemId"
    COUNTERS |o..o{ BILL : "billNumber when online, else device-scoped"
    STOCKCHECKPOINTS ||..o{ BILL : "aggregate to asOf"
    BILL {
        string id PK
        string userId FK
        number timestamp
        timestamp createdAt
        map payment
        list payments
        bool openDue
        int editCount
        bool voided
    }
    CASHMANAGEMENT {
        string id PK "cash_YYYY-MM-DD"
        list duePayments
        bool signedOut
        bool counted
    }
    STOCKCHECKPOINTS {
        string id PK "current"
        number asOf
        int staleCount
        number rebuildingUntil
        string rebuildingBy
    }
    COUNTERS {
        string id PK "prefix plus YYYYMMDD"
        int next
    }
```

`BILL` = each of `purchases`, `retailSales`, `wholesaleSales`. A due payment appears as a bill `payments[]`
entry, optionally a session `duePayments` leg (single payments with today's session open), and an audit doc;
party payments write no leg.

### 7.4 Aggregate documents

| Doc | Purpose | Built / invalidated by |
|---|---|---|
| `stockCheckpoints/current` | running stock as of `asOf` | owner/manager under a lease ([§6.5](#65-stock-via-checkpoint-and-replay)); stale mark by any approved user |
| `monthStats/{YYYY-MM}` | month snapshot for Money/Insights | owner/manager; stale mark by any approved user |
| `rateStats/{item}_{year}` | rate trends | owner/manager backfill and roll-forward |
| `personalExpenseDays/{day}` | day totals for roles that cannot read personal rows | same batch as the expense |
| `settings/team` | name/role directory (managers never read other profiles) | `ownerUids` changed in the role-change batch; `people` rebuilt separately from owner-side profile reads, so it can lag |

### 7.5 Rentals data contract

Product background: [rentals-design.md](rentals-design.md) — historical, mixed status; the code below is current.

| Collection | Doc id | Links / key fields |
|---|---|---|
| `rent_properties`, `rent_units`, `rent_tenants` | auto | property 0–n units; unit `leaseId` (active lease or null), meter fields; `archived` |
| `rent_leases` | auto | `unitId`, `tenantId`, `propertyId`, `rent`, `deposit`, `dueDay`, `startMonth`, `chargedThrough`, `status` (active/ended), `shareToken`, `fromLeaseId`/`movedTo` |
| `rent_charges` | `{leaseId}_{YYYY-MM}` | `amount`, `paid`, `open`, `payments[]` (≤ 12, entry `{amount, mode, at, by, rno?}`), `adv` (overpay carried); a future-start lease has 0 charges |
| `rent_receipts`, `rent_counters` | `{chargeId}_{paymentIndex}`; `receipts_{year}` | receipt `R-{year}-{seq}`, gap-free from the counter |
| `rent_deposits`, `rent_expenses`, `rent_settings` | tenant id; auto; `default` | deposit ledger; property expenses; defaults |
| `rent_public` | share token | tenant-facing snapshot, `get` for anyone |

| Operation | Atomic group |
|---|---|
| Move in (`moveIn`) | tenant + lease + unit, plus an optional first charge |
| Payment (`recordPayment`) | charge update + optional receipt + counter + public snapshot in one tx; if the receipt part is refused, the payment is saved without it and returns `noReceipt` / `receiptError` (receipt can be issued later) |
| Back-charging (`chargeLease`) | one tx per month, ≤ 24 months |

Rentals roles use `users.rentRole` (manager/member, separate from shop roles; owner always). Rentals money is
isolated: it never feeds the shop drawer, Today or Money.
### 7.6 Indexes

[`firestore.indexes.json`](../firestore.indexes.json): 21 composite indexes, all with `dev_` twins except
`notifications`.

| Collection | Fields | Query |
|---|---|---|
| `notifications` | `userId`, `read`, `timestamp` ↓ | unread bell (`repos/notifications.js`) |
| bills ×3 | `openDue`, `timestamp` | dues listener below the window (`core/listeners.js`) |
| `cashManagement` ×3 | `signedOut, counted, date↓`; `signedOut, date`; `counted, date↓` | last counted, open past, uncounted days (`repos/cash-days.js`) |
| `reminders` | `status`, `dueDate` | open reminders |
| `rent_charges`, `rent_receipts`, `rent_expenses` | `leaseId, month↓`; `tenantId, createdAt↓`; `propertyId, date↓` | rentals |

Missing: `dev_notifications` and `auditLogs (userId or action, timestamp↓)` ([R6](#151-risks)).

### 7.7 Important queries

| Query | Where |
|---|---|
| history window `timestamp >= liveFrom` desc, `liveFrom = min(1st of last month, checkpoint.asOf)` | `core/listeners.js` |
| dues outside the window: `openDue == true AND timestamp < liveFrom`; `paidAt >= liveFrom` | `core/listeners.js` |
| pinned due ids `documentId in` chunks of 30, ≤ 300 ids | `core/listeners.js`, `core/stock-checkpoint.js` |
| rebuild pages `orderBy(documentId())`, 500 per page | `core/rebuild-progress.js` |

### 7.8 Transactions and batches

| Where | Kind | Why |
|---|---|---|
| `bill-payments.js` | tx | payment/write-off on fresh data + session leg + audit ([§6.4](#64-dues-payment-transaction)) |
| `bill-save.js` `retryBillSave` | tx | create-only first save; retry keeps server money ([§6.3](#63-create-and-save-a-bill)) |
| `bill-edit.js` | tx / batch | edit + `edits/{n}` + audit; void; delete voided |
| `counters.js`, `cash-days.js`, `cash-sessions.js` `updateSessionChecked` | tx | bill number +1; open day once; auto-close, late count |
| `items.js` (with `expectedRev`), `settings.js` (checked sections) | tx | `changed-elsewhere` detection ([§9.3](#93-optimistic-checks-and-leases)) |
| `user-profiles.js` `changeUserRole` | online-only batch | profile + `settings/team.ownerUids` + optional notification; rules check invariants with `getAfter` |
| `stock-checkpoint.js` | tx | lease, commit, release, roll-forward |
| `expenses.js`, `notifications.js` (≤ 450) | batch | expense + day doc; fan-out |
| `cash-sessions.js` `addSessionEntry`, `bill-drafts.js` | `arrayUnion`, `increment` | deposits; item frequency |

Rule ([AGENTS.md](../AGENTS.md) rule 6): multi-device updates use tx, `arrayUnion` or `increment`. Exceptions:
cash close is a plain update ([R22](#151-risks)); `updateCashSession` does a whole-doc `set` (no caller, [R7](#151-risks)).

### 7.9 Migrations, versioning and backups

| Mechanism | Detail |
|---|---|
| Client version | `CLIENT_VERSION = 5` on derived writes; `settings/app.minClientVersion` blocks older apps |
| Formats | `STOCK_REPLAY_FORMAT = 5` (mismatch ⇒ rebuild); `monthStats.v = 3` |
| Lazy migrations | legacy `timestamp`/`openDue` backfill (`core/legacy-scan.js`); due backfill to `payment.due` (#126) |
| Bulk migration | [`tools/migrate/`](../tools/migrate/) `plan`/`apply`/`convert`/`wipe`/`auth:import`, dry-run default |
| Backups | `firestore-backup.yml` nightly encrypted export (60-day artifact, verify job, ops issue); monthly restore drill into an emulator; `tests/backup/backup-collections.test.js` keeps the list in step with rules |

---

## 8. State Management and Lifecycle

### 8.1 State ownership, persistence and reset

| State | Writer | Persistence | Reset |
|---|---|---|---|
| `AppState` (`utils/state.js`) | data layer (items, histories, stock, window markers); `main.js`/`auth` (user, role); pages (ratcheted, 71 writes) | `settings`, `printerSettings` seeded from localStorage at import ([R21](#151-risks)) | `cleanup()` resets stock approx and window markers only ([A4](#152-assumptions)) |
| `S` (`core/session.js`) | data layer | memory | `cleanup()` ([§8.2](#82-session-object-and-cancellation)) |
| Firestore cache | SDK | IndexedDB (`synchronizeTabs`); memory if persistence fails | SDK; `target-heal` re-subscribes stale targets |
| `settings/app` | `loadAppSettings` cached promise | memory | `{refresh: true}`, read failure, `forgetAppSettings()` in `cleanup()` |
| Freshness | `utils/data-freshness.js` | memory | `resetFreshness()` ([§8.3](#83-data-freshness)) |
| `SyncStatus` | `ui/sync-status.js` | `happa.serverDataAt`, `happa.confirmedDataAt` | `clearListeners()` |
| Event subscriptions | pages at module end | memory | never ([A5](#152-assumptions)) |
| Route, language, theme | navigation, i18n, theme | `history.state.happaTab`; `aadhat.lang` (profile wins); `happa.theme…` | sign-out forgets route |
| Payment intents, print status | services | localStorage (24 h; 60 days, ≤ 1000) | TTL |
| Usage counters | `services/usage.js` | own IndexedDB, never uploaded | — |
| App shell cache | service worker | Cache Storage | `CACHE_NAME` bump ([§8.6](#86-service-worker-lifecycle)) |

Legacy duplicates: `window.currentBillId/Type/Index`, `window.currentExpenseId` next to `AppState.currentBill*`.

### 8.2 Session object and cancellation

`S` groups: listener registry (`listenSeq`, `warmCache`), window state, checkpoint and rebuild state
(`checkpointDoc`, `rebuildPromise`, lease wait), report caches, and `sessionGen`. `cleanup()`
(`core/listeners.js` line 96) unsubscribes all, resets heal and freshness, resolves pending first-snapshot
waiters, clears the flush timer, increments `S.sessionGen` and `AppState.dataVersion`, and drops checkpoint,
window, report and settings caches. Callers: start of `setupRealtimeListeners`, sign-out, outdated block,
listener-setup failure, `beforeunload` ([R1](#151-risks)).

`sessionGen` is a **convention on specific paths** (listener callbacks, rebuild `alive()`, heal, delayed
retries): they capture `gen` and drop results when it changed. Not every path checks it — `getStock()` writes
`AppState.stock` after `await calculateStock()` without a generation check.

### 8.3 Data freshness

```mermaid
stateDiagram-v2
    [*] --> None
    None --> Cache : startFreshness
    Cache --> Cache : expectServer and heardServer per listener
    Cache --> Server : sealed and every listener heard the server or failed
    Server --> None : resetFreshness
    Cache --> None : resetFreshness, waiters get false
```

`whenServerConfirmed()` gates work that must not run on cache-only data (number checks, anomaly scan, legacy
scan, pinned fetch). `awaitingServer()` is true while `cache`, online and under 60 s (oversell only warns).

### 8.4 Sync pill

The pill is not a stored state machine: `render()` derives what to show from current inputs, by priority.

| Priority | Shown when | Text |
|---|---|---|
| 1 | browser offline (from any state) | "Offline", with unsent count and "as of" time |
| 2 | unsent writes, after a 1.5 s delay unless the pill is already showing (e.g. right after reconnect) | "N not sent" |
| 3 | the pill was showing (pending or offline), nothing is pending, and the SDK confirms its queue drained | "Synced" for 2.5 s, then falls through; a quickly acknowledged online write never flashes it |
| 4 | freshness `cache` and online | "Updating…", after 15 s "Not updated since …" |
| 5 | otherwise | idle |

Reconnecting renders from the current inputs: pending shows at once if writes wait, and "Synced" may appear without a pending count first. Text comes
from `syncStatusText({online, pending, synced, asOf, updating, stale})`; the pill makes no reads.

### 8.5 Listener lifecycle

Subscription, readiness and teardown: [§6.1](#61-app-boot-cached-first), [§8.2](#82-session-object-and-cancellation). Failure behaviour:

| When | Optional listener | Required listener |
|---|---|---|
| Before ready | empty data, startup continues | startup rejects ([§6.1](#61-app-boot-cached-first)) |
| After ready | clears its records and publishes the cleared state | keeps stale data |
| Recovery | none; neither resubscribes ([R2](#151-risks)) | none |

### 8.6 Service worker lifecycle

| Event | Behaviour |
|---|---|
| `install` | `Promise.all` of `cache.add(new Request(url, {cache: 'reload'}))` over static and lazy assets, each failure only warned; `skipWaiting()` |
| Update, `activate` | page posts `SKIP_WAITING`; `controllerchange` → one reload ([R15](#151-risks)); activate deletes other caches, `clients.claim()` |
| `fetch` | bypass `/r/*`, `/__/*`, non-GET, cross-origin, Firebase hosts; navigation and `changelog.json` network-first; assets cache-first; offline match `ignoreSearch` |
| `push`, `notificationclick` | post `HAPPA_PUSH` / `HAPPA_NOTIFICATION`; show a notification only with no visible client |
| `sync` | stub (`syncOfflineData` logs); real offline sync is the Firestore queue |

Unverified: whether the service worker registers inside the Capacitor WebView ([A1](#152-assumptions)).

### 8.7 Bill save states

Execution and outcome table: [§6.3](#63-create-and-save-a-bill).

```mermaid
stateDiagram-v2
    [*] --> Editing
    Editing --> Saving : Save, lock free, checks passed
    Saving --> Confirmed : server ack within 1.5 s
    Saving --> Released : stored locally, online, still pending, shown as Saved
    Released --> Confirmed : later server ack
    Released --> LateRefused : server refuses later
    LateRefused --> [*] : late error toast
    Saving --> SavedOnPhone : stored, pending, browser offline
    SavedOnPhone --> LateRefused : server refuses later
    Saving --> Unconfirmed : not stored in 10 s, or offline retry unknown
    Saving --> Refused : rejected before release, nothingQueued
    Saving --> AlreadySaved : create-only finds another phone's bill
    Saving --> Editing : strict restored save gets no answer, rejected
    Unconfirmed --> Saving : retry with the same id
    SavedOnPhone --> Confirmed : later server ack
    Refused --> Editing : error toast
    AlreadySaved --> Editing : offer the saved bill
    Confirmed --> [*]
```

### 8.8 Cash day states

Execution: [§6.6](#66-cash-day-open-and-close).

```mermaid
stateDiagram-v2
    [*] --> Absent
    Absent --> Open : open online, tx or join
    Open --> OfflineCountPending : close while offline, count kept on phone
    OfflineCountPending --> ClosedCounted : close finished online
    Open --> ClosedCounted : close online with a count
    Open --> ClosedUncounted : auto-close on a later day
    ClosedUncounted --> ClosedCounted : late count
    ClosedCounted --> ClosedCounted : owner overwrite, last writer wins R22
```

No transition reopens a closed day (`cashStaysClosed`, all roles).

---

## 9. Asynchronous Processing and Concurrency

### 9.1 Model

| Aspect | Design |
|---|---|
| Runtime | one JS thread per tab, `async/await`; only the service worker runs elsewhere |
| Data delivery | `onSnapshot` → `AppState` → `markDirty` → one 150 ms window starting at the first change (not reset) → `emit(refresh:<view>)` for the visible tab and for views with no tab (`tab: null`); hidden tabs flush on `aadhat:tabshown` |
| Cancellation | `S.sessionGen` ([§8.2](#82-session-object-and-cancellation)) |
| Fire and forget | money writes awaited with toast; background work ends in `.catch(console.warn)`; `Helpers.runInBackground` uses `Promise.allSettled`; guarded by `floating-promises.test.js` ([async-audit.md](async-audit.md)) |
| Idle work | `whenIdle(fn, {minDelayMs, timeoutMs})` for App Check, catalogues, preloads, owner jobs, scans gated on `whenServerConfirmed()` |

### 9.2 Exclusion and idempotency

`Helpers.runExclusive(key, buttonSelector, fn)` (`utils/helpers.js` line 474) returns `undefined` when `key`
is in the per-tab `inFlightLocks` set, else disables the buttons, runs `fn`, and restores in `finally`;
`isBusy(key)` is checked before confirm dialogs. Across tabs and phones, ids and transactions take over:

| Write | Idempotency key |
|---|---|
| New bill | form id from `generateId()` (non-crypto), reused for every retry; create-only tx **attempted** when reachable ([§6.3](#63-create-and-save-a-bill)); offline restored copies become plain first saves ([R25](#151-risks)) |
| Due payment | `paymentIntentKey` → entry ids, stored **on this phone only**; existing entry ⇒ no write; audit `pay_<entryId>` |
| Bill number | `counters/{P,S,W}{YYYYMMDD}` tx, else device-scoped number |
| Stock reversal, cash day | `rev_<id>`; `cash_<YYYY-MM-DD>` |
| Notification | `<eventKey>_<uid>`; `pushed` flag only stops re-sends, it is not delivery proof ([R23](#151-risks)) |
| Telemetry | create-only `<fingerprint>-<ts36><rand>`; content immutable, owner may only set hide fields |

### 9.3 Optimistic checks and leases

| Mechanism | Check | Failure |
|---|---|---|
| Item **dialog** save (`saveItem(item, {expectedRev})`) | tx compares `rev` | `changed-elsewhere`; other item saves are plain merges (`rev` increment), new items `add` |
| **Checked** settings section save | tx compares `<section>UpdatedAt` | `changed-elsewhere`; `{checked: false}` is a plain merge that works offline (owner's first-start seed); receipt settings are merged in a tx without a stamp check, so no `changed-elsewhere` |
| Bill edit | tx compares the loaded payment signature | `conflict` |
| Checkpoint rebuild | lease `rebuildingUntil = now + 10 min`, token `<uid>:<ms>:<rand>`; commit only if token and `staleCount` unchanged | `leased`, `conflict`; same UID may take over its own lease ([R24](#151-risks)); writer's clock ([R17](#151-risks)) |

### 9.4 Timeouts and retries

Owner of timeout and retry constants.

| Operation | Timeout | Retry / fallback |
|---|---|---|
| `getWithRetry` | 15 s × 2^attempt | 4 attempts on `deadline-exceeded`/`unavailable`; a fresh equivalent query only when the caller passes an attempt-dependent factory (e.g. `limit(N + a)`), else the same query again |
| `settings/app` read | 8 s, then 16 s (2 attempts) | reject |
| First snapshot, cold cache | 10 s | ready from cache |
| Cached checkpoint not covering the window | 2.5 s | proceed with the cached checkpoint; the server listener continues |
| Write ack window / local store | 1.5 s / 10 s | saved once stored locally / `stored: false` |
| Bill create-only tx | 3 s | queued `set()` unless `strict` |
| Bill counter tx | 2.5 s | device-scoped number |
| Bill edit tx | 20 s | `edit-timeout` |
| Payment server check | 6 s | outcome unknown |
| Boot version check | 1.5 s | continue, block later if outdated |
| Rebuild pending-writes wait | 15 s | stop for now |
| Checkpoint lease / waiters | 10 min / 45 s (local clock) | full read |
| Printer | check 3 s, connect 8 s (quick 3.5 s), write 8 s + 250 ms/KB | connect/test 3 tries; never resend once bytes may have left |
| Photo of weights | 25 s abort | overload (500/503) after 1.5 s, 4 s; 429 not retried |
| Telemetry sync | 5 s debounce | backoff 60 s doubling to 1 h |
| Target heal | at least 3 s, when idle | 30 s × 4; relisten 15 s |
| Push sender | waits up to 20 s to acquire the script lock (processing itself unbounded) | one FCM retry |

### 9.5 Races

Residual races only; guards are described in the linked flows.

| Hazard | Residual |
|---|---|
| Same bill on two phones ([§6.3](#63-create-and-save-a-bill)) | create-tx timeout fallback (up to 2 min), offline restored copy, wholesale not create-only ([A3](#152-assumptions), [R25](#151-risks)) |
| Same payment typed on two phones ([§6.4](#64-dues-payment-transaction)) | intents are device-local, so each phone makes its own entry id; recorded twice while due remains ([R26](#151-risks)) |
| Two closes of one day ([§8.8](#88-cash-day-states)) | owners overwrite, last writer wins ([R22](#151-risks)) |
| Two checkpoint rebuilds ([§6.5](#65-stock-via-checkpoint-and-replay)) | 45 s waiter cap, same-UID takeover ([R24](#151-risks)) |
| Late async results ([§8.2](#82-session-object-and-cancellation)) | paths without a `sessionGen` check |

---

## 10. Error Handling and Resilience

### 10.1 Strategy

| Principle | Implementation |
|---|---|
| Never report a write as saved unless acked or stored on the phone | `settleWrite` ([§6.3](#63-create-and-save-a-bill)) |
| Money writes use fresh server data | payments, write-offs, cash open: online-only transactions; role changes: online-only batch checked by rules |
| Unknown outcome is a first-class state | payments `afterPaymentFailure` + `readBillFromServer`; printing `uncertain` |
| Errors carry a `code` | repos throw coded errors ([§5.4](#54-internal-interfaces)); pages toast `friendlyError(err)` (`utils/friendly-error.js`, maps SDK and app codes to `msg.error.*`) and return |
| Background work never breaks foreground work | `runInBackground`, `.catch`, TIP wrapped in try/catch |

```mermaid
flowchart LR
    SDK["Firestore error with code"] --> REPO["repo adds code, e.g. already-saved"]
    REPO --> PAGE["page catch"]
    PAGE -->|"friendlyError"| TOAST["error toast with ref"]
    TOAST -->|"toast:error"| TEL["TelemetryService.captureError"]
    SDK -->|"meter onError"| METER["firestore-meter"]
    METER -->|"firestore:denied"| SEC["SecurityMonitor"]
    METER -->|"quota"| QG["quota banner, background reads stop"]
    WIN["window error and unhandledrejection"] --> TEL
    TEL -->|"grouped, scrubbed, backoff"| TCOL["telemetry collection"]
```

### 10.2 Failure matrix

| Failure | Detection | Recovery | Where to debug |
|---|---|---|---|
| Offline save / unconfirmed / refused / already saved | `settleWrite`, create-only tx | outcomes in [§6.3](#63-create-and-save-a-bill) | sync pill, TIP `BillSave` |
| Payment answer lost | error after send | server check, intent ids ([§6.4](#64-dues-payment-transaction)) | Outstanding toast, audit log |
| Print fails or may have printed | `PrinterLinkError` | `failed` retry vs `uncertain` confirm ([§6.8](#68-print-a-bill)) | print status, Crashlytics breadcrumbs |
| Read hangs | per-attempt timeout | `getWithRetry` ([§9.4](#94-timeouts-and-retries)) | console |
| Listener error | `onSnapshot` error | before ready: startup fails, or optional empties; after ready: optional clears and publishes empty, required keeps stale data; no auto-recovery ([R2](#151-risks)) | Diagnostics startup timings |
| Checkpoint rebuild aborted, partial or conflicted | status `cancelled`, `offline`, `backfill-failed`, `too-large`, `conflict` | lease released; stock stays approximate/updating or does a full read; retried later ([§6.5](#65-stock-via-checkpoint-and-replay)) | TIP `StockCheckpoint` |
| Corrupt `settings` / `printerSettings` in localStorage | `JSON.parse` throws while `utils/state.js` loads | none: boot stops until storage is cleared ([R21](#151-risks)) | console |
| FCM send fails after a successful trigger | sender stats `failed` | doc still marked `pushed`; the bell shows it, no re-send ([R23](#151-risks)) | Apps Script logs |
| Cash day closed elsewhere while an offline count waits | `offlineCountFor` finds the session signed out or another day | kept count dropped; a non-owner second close is refused by rules; an owner close overwrites ([R22](#151-risks)) | Cash page, audit |
| Quota exhausted (Spark daily reads) | `isQuotaExhaustedError` | banner once, background reads stop, writes stay queued | read meter in Diagnostics |
| Heavy session / cap / kill switch | > 3,000 / 10,000 reads; `settings/app.pauseBackgroundReads` | warn + TIP failure / stop optional background reads | Diagnostics, App health |
| Permission denied | code | "ask the owner"; `SecurityMonitor` audits unexpected denials | audit log |
| Concurrent checked edit | `rev` / `UpdatedAt` / signature | `changed-elsewhere` / `conflict` | — |
| Online-only write offline | pre-check | `needs-internet` | — |
| Clock skew | `utils/clock-skew.js` | banner at 9 min, before the rules' 10-min payment limit | clock banner |
| AI read fails | `app-check`, overload, abort | message, retries ([§5.2](#52-firebase-ai-logic)) | — |
| Push call fails | `fetch` rejects | warn only; sweep covers missed calls ([§6.9](#69-push-notification-send)) | Apps Script logs |
| SDK failed to load | `typeof firebase` | purge vendor cache, reload once | static message |
| Persistence unavailable | `enablePersistence` rejects | in-page memory cache and queued writes still work; no durable offline across reload or app kill; heal off | console |
| New deploy | `controllerchange` | one reload ([R15](#151-risks)) | build id in console |
| Outdated client | `minClientVersion` | `blockOutdatedApp()` | — |
| Uncaught error / rejection | `window` handlers | toast raw message (errors only, [R14](#151-risks)) + `captureError` | Diagnostics › Errors |
| App killed mid-save / mid-rebuild | next start | Firestore queue resends; drafts restore; rebuild resumes from saved progress | TIP abandoned runs |
| Stale cash day | next open | auto-close as **not counted** | Cash page |

### 10.3 Observability

| Channel | Content | Viewer |
|---|---|---|
| `telemetry` collection | errors grouped by fingerprint, scrubbed, ≤ 50 buffered; quota errors dropped; reports older than 90 days deleted opportunistically when the owner opens Diagnostics (≤ 450, once a day per phone; no server TTL) | Diagnostics › Errors |
| Error toasts | `error_ref`, `role=alert`, `toast:error` → telemetry (works without `init()`, [R3](#151-risks)) | — |
| TIP | scenarios (`AppStart`, `BillSave`, `PaymentRecord`, `SessionReads`, `Print`, `StockCheckpoint` …) → `tipHealth`, `tipFailures` | App health; daily `tip-autobugs.yml` issues |
| Read meter, startup marks | reads/writes/errors per source; `performance.mark('aadhat:<step>')` | Diagnostics; E2E read budgets |
| Audit log, Crashlytics | `AuditService.log`; native crashes and printer breadcrumbs (APK) | Admin; Firebase console |

---

## 11. Security Design

### 11.1 Authentication

| Method | Status |
|---|---|
| Email + password | Implemented; register creates a pending profile; local backoff after wrong passwords |
| Worker username + PIN | Implemented; owner creates the Auth user in a secondary Firebase app with a synthetic email; rules pin it to Member (`workerRoleOk`) |
| Google sign-in | built, **off** (`happa.config.json` `googleSignIn`) |
| Session, role | SDK default persistence; no custom claims; role read from `users/{uid}` |
| App lock | local only (`ui/app-lock.js`); Unverified: details not traced |

### 11.2 Authorization

Shop roles: `owner`, `manager`, `staff` (Member), `none` (rentals-only). Rentals roles (`users.rentRole`
manager/member) are separate. Configurable switches live in `settings/app.roleAccess`
(`utils/role-access.js` `ROLE_ACCESS_DEFAULTS`); finance, reports, analytics, personalExpenses, shopSettings
and editDays are enforced by rules; wholesale, profit, stockValue, oldCashSessions, purchaseRates, contacts
and historyDays are client-only.

O owner, M manager, S Member. Owner exemptions are named in [§11.3](#113-enforcement-exceptions).

| Resource | Read | Create | Delete |
|---|---|---|---|
| Bills | O M S | O; M S own `userId`, server `createdAt`, and if `enteredAt` present: `timestamp` ≤ editDays+1 days before it, cash only on the same IST day (all: current client version) | O, voided only |
| Expenses | O M S | category placement + field checks for all; M S own, `day` optional, if present within editDays+4 | O |
| Withdrawals | O; M S with finance/reports/analytics | O; M S with finance | O; M with finance |
| `cashManagement` | O M S | O; M S own `cash_<date>` | O |
| `counters` | O M S | approved | O |
| `settings/app` | approved | O | O |
| `users/{uid}` | self; O all | self, pending Member | O, not an owner |
| `auditLogs` | O | approved, own uid; rentals users `RENT_*` | O after 90 days |
| `stockCheckpoints` | approved | `current`: O M void-aware, any approved a stale stub; `legacyScan`: O M | O M |
| `rent_public` | **anyone (get)** | rentRole | O, or rental manager on token replace |

| Resource | Update / void conditions |
|---|---|
| Bills: any update | voided bills are immutable for all roles |
| Bills: edit | logged fields need `editCount + 1` and `edits/{n}` for all; O any time; M any bill and S own bill within editDays of server `createdAt` |
| Bills: payment | bookkeeping-only update by any approved user, entry time within ±10 min of the server |
| Bills: void | O, or the creator within the window; never with payments |
| Expenses | shared field checks and void immutability for all; O ordinary updates; void: M any expense, S own, within editDays of the expense's numeric `timestamp`; plus legacy backfill and creator-only no-op resend |
| Withdrawals | O; M with finance; any approved: legacy backfill only |
| `cashManagement` | nobody reopens; O any field; M S one entry / close once / late count |
| `counters` | O any; M S +1 when initialised, uninitialised may jump forward |
| `settings/app` | O; M shop fields with shopSettings (not photo weights) |
| `users/{uid}` | O with owner invariants; self name/lang/ranges, refused while status is `disabled` or `rejected` |
| `stockCheckpoints`, `rent_public` | as create; any approved only `stale*` fields on the checkpoint |

Full matrix: [role-permissions.md](role-permissions.md).

### 11.3 Enforcement exceptions

| Exception | Consequence |
|---|---|
| Owner skips | `validBillCreate`, non-owner expense windows, `validCashCreate` / `cashAppendOk` / `cashCloseOk`, `counterIncrementOk`, withdrawal checks |
| Owner still needs | current client version on bills; edit records on logged bill fields; expense field and category checks; no change to voided records; no cash-day reopen |
| Client-only permissions | an approved Member can read every bill, cash day and purchase rate through the SDK ([R12](#151-risks)) |
| Public tenant access | `rent_public/{token}` readable by anyone holding the token |
| Disabled users | business data denied because `role` is deleted, not by status ([R11](#151-risks)); their own profile edits are refused by status |
| Push sender | bypasses rules with owner credentials ([§11.6](#116-push-sender-exposure)) |
### 11.4 App Check, headers and validation

| Control | Status |
|---|---|
| App Check | reCAPTCHA Enterprise, monitor mode; **enforced only for AI Logic**; not on Firestore/Auth (would break `/r/` and old APKs) |
| Hosting headers | enforced CSP (`script-src 'self'` + one hash + listed origins, `frame-ancestors 'none'`), HSTS, `nosniff`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`; tested by `security-headers.test.js` and E2E `csp.spec.js` |
| APK | no Hosting headers in the WebView |
| SRI | vendored SDK scripts; `.gitattributes` keeps their bytes |
| Validation | client: `utils/validator.js`, `bill-checks.js`, calc validators, HTML-escape audit; server: [§5.5](#55-firestore-rules-as-the-server-contract); push sender: allow-list, regex, rate limits |

### 11.5 Credentials

| Class | Where |
|---|---|
| Public by design | Firebase web config, App Check site key, push sender URL (generated from `happa.config.json`) |
| CI deploy/read | Firebase Admin service-account keys per project, as GitHub secrets |
| Backup | encryption passphrase and optional backup service account, GitHub secrets |
| Android release | keystore and passwords, `google-services.json` per target, GitHub secrets; cert fingerprint as a variable |
| Push sender | clasp credentials and script/deployment ids (GitHub secrets); runtime token of the deploying owner account |

No secret values belong in the repo or this page. [AGENTS.md](../AGENTS.md) rule 7's "Firebase Functions
config" advice is stale (no Functions).

### 11.6 Push-sender exposure

Anonymous `POST` can only ask the sender to process **existing** un-pushed notification docs for an event id;
it cannot create docs or choose recipients. Limits: 60 calls/min (global), 10 delayed/min, 5 test events/min
per uid, 600 s de-dup, 20 s lock. A flood can exhaust the global limit ([R4](#151-risks)); the credential has
Firestore-wide owner access.

---

## 12. Performance and Non-Functional Design

### 12.1 Budgets

Numeric targets live in [performance-budget.md](performance-budget.md) and [read-budget.md](read-budget.md).

| Gate | Design consequence |
|---|---|
| CI read budgets per page | limit = min(300, baseline + max(floor(baseline × 0.25), min slack)) from `tests/e2e/read-baselines.json`; only a breach of that limit fails E2E |
| TIP field checks | `AppStart` duration; `BillSave` checks totals and server acknowledgement within a 5-min expiry (not latency); `SessionReads` fails on heavy startup, heavy session (> 3,000) or quota |
| Start-up graph | `startup-weight.test.js`, `rentals-startup.test.js`, `load-perf.test.js` (one stylesheet before login) |
| Nightly bench | `tools/bench/budgets.json`; fails when a metric exceeds 1.5 × budget, or 1.5 × the median of the previous 7 runs when ≥ 5 valid rows exist, on two consecutive runs of the same metric |
| Rules size | project guard `BUDGET_BYTES = 126000` (source bytes, not a Firebase limit), file at 124,328 LF bytes ([R5](#151-risks)) |

### 12.2 Design consequences

| Mechanism | Effect |
|---|---|
| History window from the 1st of last month + dues listeners | ~1,600 reads per reopen in a 3-year bench shop instead of all history |
| Stock checkpoint + roll-forward; leased, resumable rebuild | stock without reading all history; resumed rebuilds reuse only eligible cached pages, else re-read ([§6.5](#65-stock-via-checkpoint-and-replay)) |
| `monthStats`, `rateStats`, `settings/app` once per open | reports and settings without repeated reads |
| Role-aware listeners | no listeners on collections the role cannot read |
| Cached-first start, coalesced refresh, render memo, History pages of 50 | fast first screen; no redraw storms |
| Memory | `AppState` holds the loaded window (all history after "All time" or a full read); bounded local stores (telemetry 50, print status 1000, intents 50) |

---

## 13. Testing Design

### 13.1 Layers

| Layer | Tooling | Backend |
|---|---|---|
| Unit, characterisation, guards | Jest + jsdom (`jest.config.js`, `TZ=Asia/Kolkata`), `www/js/__tests__/` | fakes and injected deps ([§4.2](#42-bill-persistence-collaboration)) |
| Oracle, property | `tests/oracle/` (independent re-implementation of every on-screen number), `tests/property/` (fast-check) | pure |
| Rules | `rules-tests/test.js`, every case for prod and `dev_` prefixes except prod-only push-device tests | emulator |
| E2E | Playwright, phone + desktop, 3 CI shards, service workers blocked | emulator |
| Prod smoke, bench, migration | `playwright.prod.config.js`, `playwright.bench.config.js`, `tests/migration-e2e/` | live site / emulator |
| Mutation | Stryker on money and calc files, weekly, non-blocking | pure |
| Push sender | `tests/push-sender/` (Node, `Core.js`) | fakes |

### 13.2 Fakes vs emulator

| Asset | Role |
|---|---|
| `www/js/__tests__/__mocks__/fake-firestore.js` | in-memory compat Firestore: queries, `onSnapshot` with `docChanges`, batches, transactions, read counting, device-cache model |
| `www/js/__tests__/__mocks__/recording-firestore.js` + `tests/fixtures/repositories-calls.json` | pins every repository call chain |
| `tests/fixtures/generator.js` | multi-year synthetic histories |

### 13.3 Critical money-path tests

| Component | Tests |
|---|---|
| Bill save (`bill-save.js`) | `bill-retry`, `restore-saved-bill`, `offline-sync`, `billing-safety`, `money-paths`; E2E `bill-flow`, `billing-safety`, `edit-bill` |
| Payments | `payment-intents`, `party-payment-fifo`, `complete-all-due`, property `payment-retry`; E2E `payment-retry` |
| Stock checkpoint | `rebuild-resume`, `calculateStock*`, `stock-replay` |
| Listeners and freshness | `realtime-listeners` (required-listener startup rejection, optional failure), `data-freshness`; E2E `cached-first` |
| Cash day lifecycle | `cash-outstanding` (open/close notes, auto-close not counted, late count, one due-payment path), `cash-reads`, `double-tap-locks` |
| Cash and money arithmetic | `cash-characterisation`, `money`, `billing-calc`, `rounding`, oracle |
| Rentals receipts and money | `rent-receipt-store`, `rent-receipt-flow`, `rent-math`; E2E `rentals-money`, `rentals-tenancy` |
| Rentals public boundary | `rent-public`, `rent-link-store` |
| Role enforcement | `rules-tests/test.js` read matrix (every role × collection) and per-collection suites |
| Printer | `printer-link`, `printer-raster`, `print-status` |

### 13.4 Architecture guards

| Guard | Enforces |
|---|---|
| `architecture-guard.test.js` + `tests/architecture-baseline.json` | per-file counts of Firestore calls (0 outside repos), money maths, DOM numbers, `AppState` writes, date maths; counts go down, increases need an explicit `exceptions` record |
| `data-events.test.js` | every `REFRESH` event has a subscriber; no `window.app` in `firebase/` |
| `floating-promises`, `inline-handlers`, `firebase-app-shadow`, `static-guards` | async, CSP and global-naming rules |
| `i18n-catalogue`, `single-language-guard`, `no-staff-wording` | language rules |
| `tests/ci/docs-links.test.js` | every relative link in every `.md` resolves |

### 13.5 CI workflows

All workflows except `firebase-hosting-merge`, `firebase-hosting-pull-request` and `review-rules` also run on manual dispatch. Deploy workflows (`firebase-hosting-merge`, `firestore-rules-deploy`) skip the deploy unless the run's commit is still the head of `main` (`tools/ci/current-head.sh`).

| Workflow | Triggers | Gate / purpose |
|---|---|---|
| `ci.yml` | PR, push `main`: `unit` + `rules`; nightly: `prod-smoke` only | lint, typecheck, SW/release/escape/rules-size/cache-bump checks, Jest; rules tests; read-only live smoke |
| `review-rules.yml` | PR | regex review registry |
| `e2e.yml` | PR (app changes or label), nightly | 3 Playwright shards on emulators; required |
| `firebase-hosting-merge.yml` | push `main` | deploy plan → rules → Hosting → verify → ops alert |
| `firestore-rules-deploy.yml` | called | rules tests, deploy with retry and REST fallback, indexes if not live, live verify |
| `bahi-dev-deploy.yml`, `firebase-hosting-pull-request.yml` | push `main`; PR open/sync/close | dev project deploy; preview channel created, deleted on close |
| `android-release.yml` | Android-path PR/push, tags `v*` | PR/push: unsigned debug APK (+ Crashlytics dummy build on PRs); tag: signed APK, cert check, GitHub Release; dispatch with dev target: signed dev pre-release |
| `bench.yml`, `mutation.yml`, `migration-e2e.yml` | nightly; weekly; PR paths + nightly | perf gate; non-blocking mutation; migration tool |
| `firestore-backup.yml`, `backup-restore-drill.yml` | daily; monthly + backup-tool PRs | encrypted backup and verify; restore drill (synthetic round trip on PRs) |
| `tip-autobugs.yml`, `push-sender-deploy.yml`, `plan-page.yml` | daily; push `main` on push-sender paths; issues + daily | TIP issues; Core tests and clasp deploy (skips cleanly without secrets); plan issue |

### 13.6 Gaps

| Gap | Note |
|---|---|
| Listener failure **after** readiness and recovery | startup rejection and optional failure are tested; post-ready behaviour is not ([R2](#151-risks)) |
| `core/write-settle.js`, `core/reads.js` | no direct unit test of the store barrier or retry escalation |
| Global error handlers, `beforeunload` cleanup | untested ([R1](#151-risks)) |
| Service worker update/offline paths | SW blocked in every Playwright config |
| Coverage thresholds | only `helpers.js`, `validator.js`, `money.js`, `state.js` gated |

---

## 14. Design Patterns and Implementation Decisions

### 14.1 Patterns present

| Pattern | Where | Why |
|---|---|---|
| Facade by mixin spread | `FirebaseService` | one API for callers and spies |
| Repository | `firebase/repos/*`, `rentals/rent-*-store.js` | collection names, queries and transactions in one place |
| Functional core, imperative shell | `utils/calc/*`, `money.js`, `stock-replay.js` vs pages | testable maths, oracle |
| Derived state + snapshot | stock replay on a checkpoint; drawer recompute; `monthStats` | derived from bills; exact only with a valid checkpoint and loaded, server-confirmed data (else approximate/updating) |
| Observer / event bus | `utils/events.js`, listeners → `markDirty` | data layer never calls pages |
| Idempotency keys | form bill ids, payment intents, `rev_<id>`, `cash_<date>`, `<eventKey>_<uid>` | idempotent when the same operation id is kept (same phone, same form); not across phones ([R26](#151-risks)); bill exceptions in [§9.5](#95-races) |
| Optimistic UI with rollback | `startCreate` → `{record, committed}` | offline-friendly creates |
| Lease | stock checkpoint rebuild | reduces duplicate rebuild reads; the bounded 45 s wait and same-UID takeover permit overlap |
| Serial queue, injected transport | `PrinterLink` | one print job at a time; testable |
| Command registry | `window.app` + `ui/actions.js` | CSP-safe markup without a framework |

### 14.2 Key decisions

Decision records: [DECISIONS.md](project/DECISIONS.md).

| Problem | Chosen | Rationale | Trade-off | Alternatives (recorded) |
|---|---|---|---|---|
| Small team, APK and web from one tree | no build step; ES modules + `window.app` | debuggable in the field ([AGENTS.md](../AGENTS.md) rule 3) | manual cache bump; no minify | bundler + framework, Vite/React (D-001) |
| Spark plan | no Cloud Functions; rules as the only backend | free plan; nothing to run | rules near the size guard; some permissions client-only | Functions need the Blaze plan (D-016) |
| Counters drift across offline phones | stock and drawer derived from bills | edits and voids just work | checkpoint, lease and invalidation complexity | not recorded |
| Shops lose signal | offline-first bill saves with form ids and layered outcomes; per-device offline bill numbers | billing never blocks | duplicates across phones need create-only tx | numbers: pre-issued number blocks (D-021); saves: not recorded |
| Two phones pay one due | online-only server tx, intent ids, audit in the same commit | no lost payment and no double from a retry on the same phone | needs internet and a sane clock; cross-phone duplicates possible ([R26](#151-risks)) | not recorded |
| Party payment across many bills | one multi-bill transaction, **no drawer leg**; drawer counts bill `payments[]` and dedupes legs by id | avoids a second document per bill; totals stay correct | older app versions that count only legs see less | not recorded |
| Bytes may print after a timeout | `uncertain` outcome, confirm reprint for 24 h | no silent duplicate slips | extra prompt | not recorded |
| Push while the app is closed | anonymous Apps Script + 5-min sweep, as the owner | free, no key anywhere | unauthenticated entry; best-effort delivery ([R23](#151-risks)) | Cloudflare Worker; Cloud Functions trigger on Blaze (D-024) |
| Audit trail for money | void, never delete; owner deletes only voided bills; expenses: owner deletes; withdrawals: owner or finance-enabled manager | traceable money changes (D-017) | voided docs stay in reads | not recorded |

---

## 15. Known Gaps, Assumptions and Technical Risks

### 15.1 Risks

| # | Risk | Evidence | Severity |
|---|---|---|---|
| R1 | `beforeunload` always runs `FirebaseService.cleanup()`, even when the bill-in-progress prompt keeps the page open; the page then has no listeners until reload (Unverified at runtime) | `main.js` lines 425–430, 917–919 | High (browser) |
| R2 | A required listener failing after ready is never resubscribed; its view stays stale | `core/listeners.js` `onError` | Medium |
| R3 | `TelemetryService.init()` is never called; `console.error`-only failures never reach Diagnostics | `services/telemetry.js` `init` | Medium |
| R4 | Anonymous push endpoint with owner credentials; a flood can use the global 60/min; a `busy` event is cached as seen before the limit check | `push-sender/Main.js` `doPost` | Medium |
| R5 | Rules at 98.7 % of the project's source-size guard (a proxy for Rules API compile time, not a Firebase limit); the guard counts disk bytes, so a CRLF checkout (126,777) fails locally while CI passes | `scripts/check-rules-size.js` | Medium |
| R6 | Missing indexes: `dev_notifications (userId, read, timestamp↓)` breaks the dev bell; `auditLogs (userId or action, timestamp↓)` for uncalled `getLogsByUser` / `getLogsByAction` | `firestore.indexes.json`; `repos/audit-logs.js` `recentAuditLogs` | Medium (dev) / Low |
| R7 | `updateCashSession` whole-doc `set`, against rule 6; no caller today | `repos/cash-days.js` | Low |
| R8 | Unpinned `firebase-tools@latest` in scripts and workflows | `package.json`, `.github/workflows/*.yml` | Low–Medium |
| R9 | No `dev_users/{uid}/devices` rule; dev push-device writes denied (push is prod-only) | `firestore.rules` | Low |
| R10 | Import cycles and back-edges unguarded ([§3.2](#32-module-dependency-structure)) | — | Low |
| R11 | `isApprovedIn` ignores `status == 'disabled'`; relies on `role` being deleted | `firestore.rules` line 9; `disableUserProfile` | Low |
| R12 | Client-only permissions; Members can read the underlying data via SDK | [role-permissions.md](role-permissions.md) | Medium (accepted) |
| R13 | Print callback runs right after the save starts; a refused or foreign bill may already be printed | `modules/purchase.js` `_saveBill` | Low (accepted) |
| R14 | Global `error` handler toasts the raw message | `main.js` `window` `error` handler | Low |
| R15 | `controllerchange` auto-reload can interrupt billing | `boot/sw-register.js` | Medium |
| R16 | SW `sync` handler is a stub | `service-worker.js` | Info |
| R17 | Lease expiry uses the writer's wall clock (45 s local cap) | `core/stock-checkpoint.js` | Low |
| R18 | Wholesale stores `date` as a locale string | `modules/wholesale-sales.js` | Low |
| R19 | (Withdrawn) party payments without drawer legs are intentional ([§14.2](#142-key-decisions)) | `modules/outstanding.js`, `utils/calc/cash.js` | Info |
| R20 | Data core and SW lack direct tests ([§13.6](#136-gaps)) | `jest.config.js` | Medium |
| R21 | `AppState` `JSON.parse(localStorage…)` at import without try/catch; corrupt value stops boot | `utils/state.js` lines 108, 117 | Low |
| R22 | Cash close is a plain update; owners skip `cashCloseOk` and can overwrite a closed day's figures — last writer wins | `firestore.rules` `cashStaysClosed`, wildcard update; `repos/cash-sessions.js` `updateSession` | Medium |
| R23 | Push is best effort: one FCM retry, then every pending doc is marked `pushed` even after failures (lost); FCM success followed by a failed `pushed` write re-sends (duplicate); the event and sweep queries take 200 docs **before** filtering out pushed/read ones and do not page, so newer pending docs can be left for later sweeps; no time guarantee | `push-sender/Core.js` `pushDocs`, `markPushed` | Medium |
| R24 | The same UID may take over its own unexpired rebuild lease, so two phones on one account can both run full rebuild reads; the token protects only the commit | `core/stock-checkpoint.js` `rebuildCheckpointNow` | Low |
| R25 | An offline restored copy (auto-save/draft) becomes a plain first save; a clash with another phone's bill is decided by rules at reconnect (non-owners refused; Unverified: owner outcome) | `modules/purchase.js`, `retail-sale.js`; `repos/bill-save.js` `lateCreateOutcome` | Low |
| R26 | Payment intents are stored per phone; the same intended payment typed on another phone gets a different entry id, and the transaction dedupes only entry ids, so it can be recorded twice while due remains | `services/payment-intents.js` (localStorage); `OutstandingManager.applyPaymentTransaction` | Medium |

### 15.2 Assumptions

| # | Assumption (unverified) |
|---|---|
| A1 | The service worker registers and works inside the Capacitor WebView |
| A2 | Attempt maps in `repos/bill-save.js` stay small in long sessions |
| A3 | Wholesale has no auto-save restore path, so its non-create-only first save is safe |
| A4 | Boot awaits listeners before showing data, so a second user on a device never sees the previous user's arrays |
| A5 | No page subscribes to the event bus per session without `off` |
| A6 | Live indexes match `firestore.indexes.json` |

### 15.3 Documentation drift

| Doc | Says | Code |
|---|---|---|
| [startup-cached-first.md](startup-cached-first.md) | design only | implemented ([§6.1](#61-app-boot-cached-first)) |
| [rentals-design.md](rentals-design.md) | phase 1 in progress, `happa-bfc07` | shipped; `happa-bfc07` retired |
| [insights-redesign.md](insights-redesign.md) | design only | implemented |
| [ARCHITECTURE.md](project/ARCHITECTURE.md) §1, §6 | 297 inline onclick; AppState 83 writes; moneyMath 45/42 | 0 inline (`data-on*`); baseline 71 and 11 |
| [security.md](security.md) | pre-rename helper names; 24 h Member edit window | rename table exists; window is `editDays` (default 2 days) |
| [`www/js/README.md`](../www/js/README.md) | facade = "CRUD"; modules imported in `main.js` | facade over core + repos; many pages lazy |
| [AGENTS.md](../AGENTS.md) rule 7 | keys in Functions config | no Functions |
| `utils/state.js` JSDoc | labour per kg; `paperWidth` in characters | labour × heavy bags; width in mm |

### 15.4 Proposed

Parties ([parties-design.md](parties-design.md), [parties-migration-plan.md](parties-migration-plan.md));
services layer and `AppState` store ([ARCHITECTURE §5](project/ARCHITECTURE.md#5-migration-plan)); Web Serial
desktop printing ([desktop-printing.md](desktop-printing.md)); App Check enforcement on Firestore/Auth.

---

## 16. Source Code Reference Index

| Area | Read first |
|---|---|
| Boot | [`www/index.html`](../www/index.html), [`www/firebaseConfig.js`](../www/firebaseConfig.js) `getEnvironment` |
| Composition root | [`www/js/main.js`](../www/js/main.js) `initializeUserData`, `window.app` |
| Routing | [`ui/navigation.js`](../www/js/ui/navigation.js) `showTabFromNav`, [`utils/template-loader.js`](../www/js/utils/template-loader.js) `ensurePage`, [`ui/actions.js`](../www/js/ui/actions.js) `parseAction` |
| State | [`utils/state.js`](../www/js/utils/state.js), [`firebase/core/session.js`](../www/js/firebase/core/session.js) |
| Data facade | [`firebase/firestore-service.js`](../www/js/firebase/firestore-service.js), [`firebase/db.js`](../www/js/firebase/db.js) |
| Listeners, freshness | [`core/listeners.js`](../www/js/firebase/core/listeners.js) `setupRealtimeListeners`, `cleanup`; [`core/realtime.js`](../www/js/firebase/core/realtime.js) `markDirty`; [`utils/data-freshness.js`](../www/js/utils/data-freshness.js) |
| Bill save | [`repos/bill-save.js`](../www/js/firebase/repos/bill-save.js) `saveBill`, `retryBillSave`; [`core/write-settle.js`](../www/js/firebase/core/write-settle.js); [`modules/purchase.js`](../www/js/modules/purchase.js) `_saveBill` |
| Bill edit, void | [`repos/bill-edit.js`](../www/js/firebase/repos/bill-edit.js) `updateBillChecked`; [`modules/billing.js`](../www/js/modules/billing.js) `saveEditedBill` |
| Dues | [`modules/outstanding.js`](../www/js/modules/outstanding.js) `_recordDuePayment`; [`repos/bill-payments.js`](../www/js/firebase/repos/bill-payments.js); [`services/payment-intents.js`](../www/js/services/payment-intents.js) |
| Cash | [`modules/cash-management.js`](../www/js/modules/cash-management.js) `signIn`, `_closeSession`; [`repos/cash-days.js`](../www/js/firebase/repos/cash-days.js); [`utils/calc/cash.js`](../www/js/utils/calc/cash.js) `drawerDay` |
| Stock | [`core/stock.js`](../www/js/firebase/core/stock.js) `calculateStock`; [`core/stock-checkpoint.js`](../www/js/firebase/core/stock-checkpoint.js) `rebuildCheckpointNow`; [`utils/stock-replay.js`](../www/js/utils/stock-replay.js) |
| Money calc | [`utils/calc/billing.js`](../www/js/utils/calc/billing.js) `ROUNDING`; [`utils/money.js`](../www/js/utils/money.js) `readPayment` |
| Items, Settings, Roles | [`modules/items.js`](../www/js/modules/items.js) `saveItemFromModal`; [`modules/settings.js`](../www/js/modules/settings.js) `applySharedSettings`; [`modules/roles-access.js`](../www/js/modules/roles-access.js) `applyShared`; [`repos/settings.js`](../www/js/firebase/repos/settings.js) |
| Voice, photo | [`modules/voice-billing.js`](../www/js/modules/voice-billing.js) `handleHeard`; [`firebase/photo-weights-ai.js`](../www/js/firebase/photo-weights-ai.js) |
| Printing | [`services/printer.js`](../www/js/services/printer.js) `printBill`; [`services/printer-link.js`](../www/js/services/printer-link.js) `send` |
| Push | [`repos/notifications.js`](../www/js/firebase/repos/notifications.js); [`firebase/push-trigger.js`](../www/js/firebase/push-trigger.js); [`modules/push-notify.js`](../www/js/modules/push-notify.js); [`push-sender/Core.js`](../push-sender/Core.js) `pushDocs` |
| Auth, roles | [`auth/authentication.js`](../www/js/auth/authentication.js) `completeSignIn`; [`utils/role-access.js`](../www/js/utils/role-access.js) |
| Rules | [`firestore.rules`](../firestore.rules) (role helpers at top, wildcard match), [`rules-tests/test.js`](../rules-tests/test.js) |
| Errors, sync UI | [`utils/friendly-error.js`](../www/js/utils/friendly-error.js); [`services/telemetry.js`](../www/js/services/telemetry.js); [`ui/sync-status.js`](../www/js/ui/sync-status.js) |
| Read budget | [`firebase/firestore-meter.js`](../www/js/firebase/firestore-meter.js); [`utils/quota-guard.js`](../www/js/utils/quota-guard.js) |
| Service worker | [`www/service-worker.js`](../www/service-worker.js); [`js/boot/sw-register.js`](../www/js/boot/sw-register.js) |
| Rentals | [`rentals/rentals.js`](../www/js/rentals/rentals.js); [`rentals/rent-store.js`](../www/js/rentals/rent-store.js) |
| Guards, CI | [`architecture-guard.test.js`](../www/js/__tests__/architecture-guard.test.js); [`.github/workflows/`](../.github/workflows/) |
