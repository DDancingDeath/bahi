# Ask: item reports with Excel export (design)

_Written 9 Nov 2026 on `main` at 9a4278a. Design only. No code was changed._

**Owner's question:** "How can I add these kind of ask capability in our app? Should we use vector database?"

**Example:** "What kinds of Lah were bought, how much, and at what average rate, till today? Give an Excel sheet with bill number, date, weight, rate and total, plus totals, one page per kind."

---

## 1. Short answer

- **No vector database.** This question is a filter, a group and a sum over bills. The app already has every number it needs, and the functions to add them up.
- **Build it in steps:**
  1. Teach the existing Ask (rules, offline, no AI) a new question type: the **item report**.
  2. The answer is a small, typed **report spec**. A local executor runs it with the same calculation functions the pages use, so the figures match History and Money.
  3. Excel export: one sheet per item kind, with a totals row. Owner only.
  4. Later, and only if the rules miss too many questions: an **optional AI fallback** (Gemini through Firebase AI Logic). It turns the question into the same spec. It never sees bills, amounts or names from the database.

Until this is built, Statements › CSV (ST5) already gives one row per bill line for a period. Filtering it on "Lah" in Excel gives the same answer by hand.

---

## 2. Vector database: why not

**What a vector DB is for:** it stores "embeddings", which are lists of numbers that capture the meaning of a piece of text. It finds the texts that are **most similar in meaning** to a question. That suits unstructured text such as manuals, chats, emails and notes, where the answer is a paragraph somewhere and the words may differ.

**What this question needs:**

| Step | What it is | What the app already has |
|---|---|---|
| Filter | purchase bills, item is a kind of Lah, date up to today, not voided, not an opening record | `activityBills()`, the bill dates in `utils/dates.js` |
| Group | one group per item kind | `createItemKeyResolver()` (stock, AVG-COST) |
| Sum | kg, ₹, and the average ₹/kg as Σ ₹ ÷ Σ kg | `readLineItem()`, `billTotal()`, `billLabour()`, `exportLines()` (ST5) |

A similarity search gives "the 10 closest" results. It does not give **all** matching lines and an exact total. Totals have to be exact and must match History and Money to the rupee. Only a structured query does that.

**Where embeddings could help:** fuzzy names, such as "lah" vs "लाह" vs "laah", or "Ramesh ji" vs "रमेश".

**A cheaper way already in the app:** the name matcher, which runs on the phone, offline and free.
- `partyNameKey()` (`utils/parties.js`, #139) ignores case, extra spaces and Unicode form.
- `latinToDevanagari` / `devanagariToLatin` and the item-name table (`utils/item-name-autofill.js`, #134) map "chawal" = चावल = Rice. Ask already uses them for "Rice stock".
- The list to match against is small: the shop's item catalogue and party names, a few hundred entries.
- A new item name needs one line in the table, not a re-embedding job.

**An embedding would also cost more:**
- a model call per question, so it needs the network;
- a stored index that has to be kept up to date;
- Blaze, or a third-party service.

It would also be **less safe** here. In meaning, "Lah" sits close to "Lahsun" (garlic). The report must never quietly mix them (see §4.1).

---

## 3. Architecture options

| | (A) Rules: extend Ask | (B) LLM writes the spec | (C) Hybrid: rules first, LLM fallback |
|---|---|---|---|
| How | New intent `item_report`, using word lists like today's Ask (English, Hinglish, Hindi). Parses the item, the bill type, the date range and "Excel" | Gemini (Flash-Lite) through Firebase AI Logic gets only the question and a JSON schema. It returns a spec, which the app validates and runs on the phone | (A); when the rules can't parse the question, (B) is offered with one tap |
| Data sent out | Nothing | Only the question text. **No bills, amounts or catalogue.** The item word ("lah") is resolved on the phone. Party names typed in the question would be sent, so they are replaced with placeholders before sending | As (B), only for the fallback |
| Privacy (free tier) | Best | On the Spark free tier, Google may use the prompts to improve its products, and people may review them (#374 §5.8). This needs an owner decision | As (B), and rarely used |
| Cost | ₹0 | Spark: ₹0 within the unpublished free quota (about 500 requests a day for Flash-Lite). Blaze: about ₹0.05 per question (≈ 800 tokens in, 150 out) | ≈ ₹0 |
| Spark vs Blaze | No difference | Works on Spark, but **needs App Check**, which AI Logic has required since 2 Nov 2026. That means reCAPTCHA Enterprise on the web and Play Integrity in the APK: the same setup as #374. It also adds ~195 KB of lazily loaded SDK and new CSP `connect-src` entries | As (B) |
| Offline | Works, from the data on the phone | Not available. The rules (if any) still answer | Rules answer; the fallback button is hidden |
| Wrong answer risk | Can't parse: it says so and shows examples | It can pick the wrong range or type, so the app **always shows the spec in words** ("Purchases · Lah (3 kinds) · all time"), and the user can change it | Low |
| Effort | M | M, plus App Check (the hard part, shared with #374) | A, then B |

**Recommendation: (C), built A-first.**
- Phases 1–3 are pure (A). They answer the owner's question and its variations, offline, for ₹0.
- The AI fallback (phase 4) reuses #374's App Check and provider work. It stays **off by default** and is turned on only after the owner accepts the data terms.
- Usage counters for "not understood" questions tell us whether phase 4 is worth it.

---

## 4. Design

### 4.1 Understanding the question (rules)

- **New intent `item_report`.** It is checked before today's `today_only` fallback. Today "chawal kitna becha" and any "last month" question get no figure; this intent will answer them.
- **What starts it:**
  - a buy or sell word that is already in the lists (`kharida`, `bought`, `खरीदा`, `bikri`, …);
  - plus a report or "how much / rate" word: `report`, `excel`, `sheet`, `list`, `average`, `avg`, `rate`, `bhav`, `भाव`, `औसत`, `kitna`, …;
  - or a kinds word: `kinds`, `types`, `kism`, `prakar`, `tarah`, `किस्म`, `प्रकार`.
- **Range words:**

  | Words | Range |
  |---|---|
  | "till today", "ab tak", "abhi tak", "aaj tak", "all", "sab" | all time |
  | "is mahine" | this month |
  | "pichle mahine" | last month |
  | "is saal" | this year (calendar, PERIOD) |
  | "FY" | financial year (PERIOD-FY) |
  | two dates | custom |

  The default is this month. The answer always names the range.
- **Item kinds (the "family" match):**
  - Every catalogue item (and every "Unmatched" bill-line name) with a **whole word** equal to the typed word, in English, in Hindi, or through the transliteration and the #134 table. For example "Lah Kusmi", "Lah Rangeeni" and "लाह".
  - A prefix match ("lah…" would also catch **Lahsun**) is **never** added silently. It shows only as "Did you mean …?".
  - The answer lists the kinds it included, so the owner can see exactly what was summed.
- `"excel"`, `"sheet"` or `"download"` in the question means: show the answer **and** an Excel button. The file is never saved without a tap.

### 4.2 The report spec (one shape for rules and AI)

```js
/** @typedef {Object} ReportSpec  (utils/ask-report.js, version 1)
 * @property {1} v
 * @property {'purchase'|'sale'|'retail'|'wholesale'} billType
 * @property {{text: string, mode: 'family'|'exact'}|null} item  typed word; resolved on the phone
 * @property {{text: string}|null} party
 * @property {{preset: 'today'|'this-month'|'last-month'|'this-year'|'this-fy'|'last-fy'|'all'}
 *           |{from: string, to: string}} range                  YYYY-MM-DD, IST (dates.js)
 * @property {'item'|'party'|'month'|'none'} groupBy
 * @property {Array<'kg'|'amount'|'avgRate'|'bills'|'labour'|'net'>} measures
 * @property {'answer'|'xlsx'|'csv'} output
 */
```

- `validateSpec(spec)` keeps only the known keys and values, and drops anything else. It is the same gate for the rules and the AI. The AI can't ask for a field, a collection or a role that the spec doesn't have.
- The role check happens **after** validation (§6). A spec can never widen what the role can see.

### 4.3 The executor (pure, reuses the page functions)

`runReport(spec, src, {role, items, today})` in `utils/ask-report.js` (pure: no DOM, no AppState, no Firestore):

1. **Lines:** `exportLines(src, items, range)` from Statements (ST5). It returns one row per bill line, with the bill number, the date, `qty`, `rate`, `lineAmount` (`readLineItem`), the labour share, and `amount` after labour. Voided bills and opening records are already left out (`activityBills`). One small change: it also returns the line's item key (`createItemKeyResolver`).
2. **Filter** by bill type and by the resolved item keys (or party).
3. **Group** by item. Rows are sorted by date, then bill number.
4. **Totals per group:**
   - total kg = Σ `qty`;
   - total cost = Σ `lineAmount` (the bill's own line amounts, as AVG-COST counts them);
   - **weighted average ₹/kg = total cost ÷ total kg**, not the mean of the rates;
   - bills = the count of distinct bills;
   - labour share and the amount after labour as two extra columns.
5. **Why the numbers match the pages:**
   - Σ `amount` over all items for a period = **M16** (Money › Purchases) and the History Purchase total (H-TOTAL) for the same dates.
   - Σ labour = **M7**.
   - The line amounts are AVG-COST's purchase line values.
   - New spec ID **ASK-5** in docs/calculations.md, with an oracle test.

### 4.4 Excel export

| Option | Size | CSP / offline | Verdict |
|---|---|---|---|
| **SheetJS**, already used by Items import/export (`ensureXLSX()`, pinned 0.20.1, SRI) | 944 KB (≈ 330 KB gzipped), loaded only when Excel is tapped | `cdn.sheetjs.com` is already in `script-src`, so no CSP change. **Not precached** (the service worker skips cross-origin files), so the first export of a session needs the network | **Phase 1** |
| Vendor `xlsx.mini.min.js` into `www/vendor/` and list it in `LAZY_ASSETS` | 276 KB | `'self'`, works offline after install | Phase 3, if offline export is wanted |
| A hand-written minimal .xlsx writer (store-only zip + CRC32 + sheet XML) | ~5 KB | `'self'`, precached, works offline | Possible later; it is more code to own |
| SpreadsheetML 2003 (.xml or .xls) | ~1 KB | — | No: Excel warns that the extension is wrong, and Sheets and phones open it poorly |
| CSV | 0 KB | works offline | **Fallback**: one file, a block per kind, through `toCsv()` (it already escapes formulas, #67) |

**What the workbook contains:**
- A **Summary** sheet: one row per kind with kg, average ₹/kg, cost and bills, plus a grand total. The export stamp (shop, period, time, user) is on top.
- **One sheet per kind**, with these columns: Bill no · Date · Weight (kg) · Rate (₹/kg) · Amount (₹) · Labour share · After labour.
- A **Totals** row at the bottom of each sheet: total kg, weighted average ₹/kg, total ₹.
- Totals are written as **values** computed by the executor, not formulas, so the file equals the screen.
- Sheet names are cleaned up:
  - at most 31 characters;
  - no `[]:*?/\`;
  - made unique (Devanagari is fine).
- Text cells are typed as text, so a name can never run as a formula.
- Headers are in the app language, or in English with the "CSV in English" setting.

**How the file is saved:**
- Through `Exporter.run()`, which checks the owner, asks to confirm when party names are in the file, and writes an EXPORT audit row with `kind: 'ask-report'`.
- Then `XLSX.write(wb, {type: 'array'})` → Blob → `Exporter.saveBlob()`. **Not** `XLSX.writeFile`: the APK's WebView drops downloads, and `saveBlob` falls back to the native share sheet.

---

## 5. Read cost ("all time" without using up the quota)

**The facts (docs/read-budget.md):**
- The Spark free tier allows 50,000 reads a day for the whole project.
- A phone keeps the window from the 1st of last month onwards, plus older bills that still have a due.
- TIP fails a session above 3,000 reads.
- In the 3-year benchmark shop, **all purchases** are about 1,400 documents. `ensureHistoryFrom(null)` would read **every** history collection, about 8,300 reads. **The report must not use it.**

**Plan:**

1. **Inside the loaded window: 0 reads.** "This month", "last month" and recent custom ranges are answered at once from AppState.
2. **Older ranges or all time: a bounded, owner-only read of the needed collection only.**
   - New `FirebaseService.readReportRange(collKey, from, to)`: purchases only for a purchase report, read in pages of 500, ordered by `timestamp`.
   - **Before reading**, it shows an estimate and asks "Load about 1,400 older purchase bills?". The estimate comes from the item's `rateStats` bill counts (one read per item-year, already owner/manager readable) or the oldest timestamp.
   - It is refused after a quota error or past the session cap (`quota-guard.js`).
   - The result is kept **in memory for the session**. It is not merged into the live AppState window. The answer says "older bills as of 13:52"; asking again re-uses it, and Refresh reads again.
   - Pages are taken from the phone's Firestore cache when complete, as `rebuild-progress.js` does, so a repeat after a recent stock rebuild costs little.
   - The meter labels these reads `askReport`. TIP reports them separately from startup reads, so an owner-requested report is not mistaken for a heavy-session bug.
3. **Instant summary without the bill rows:** `rateStats/{itemId}_{YYYY}` already holds kg, amount and bills per item, per type, per year. An all-time summary for 3 Lah kinds over 3 years costs about 9 reads.
   - Use it for the estimate and the quick figure.
   - Its amount is Σ kg × rate, so it can differ from the line amounts by paise. The Excel file always uses the bills.
4. **Later, only if shops grow a lot:** a server-side aggregate.
   - Either a Cloud Function (needs Blaze), or a small client-maintained `itemMonths/{YYYY-MM}` document per month (kg, ₹ and bills per item), written with each bill, like `monthStats`.
   - Only worth it if all-time reports become a daily habit.

---

## 6. Roles

| Role | May ask | Sees | Excel |
|---|---|---|---|
| Owner | All item reports, any range | kg, bills, rate, cost, labour, average ₹/kg | Yes (`Exporter`, audit row) |
| Manager | Item reports only when Roles & access › `reports` (Statements) is on; the range is limited by `historyDays` | kg and bill counts. **₹, rate and average cost are hidden in v1.** A later owner switch (e.g. reuse `purchaseRates`) can open them | No |
| Member | Today, dues and stock, as now | No history reports | No |
| Profit / margin (later sales reports) | Owner, and roles with `profit` | — | Owner |

- The hiding is done in the executor's output (the role check after `validateSpec`) and again in the renderer.
- The Firestore rules still limit what each role can read at all. Nothing in this feature widens a rule.
- Answers stay per user: `AskManager.mine()` already clears them on sign-out.

---

## 7. Phased PR plan

| PR | What | Size | Risk | Tests |
|---|---|---|---|---|
| **1. The owner's Lah question, end to end** | Intent `item_report` for purchases (family item match, Lahsun excluded, range words incl. "till today"); `ReportSpec`, `validateSpec`, `runReport` reusing `exportLines` (and adding the item key to it); answer card (kinds included, per-kind kg / average ₹/kg / ₹ / bills, the range named); bounded owner-only `readReportRange('purchases', …)` with estimate and confirm; Excel via SheetJS (Summary sheet + one sheet per kind + totals row) through `Exporter`; CSV fallback; owner only; en + hi strings; ASK-5 in calculations.md | L (~700 lines with tests) | Medium: a new read path. Mitigated by owner-only, estimate + confirm, purchases only, the quota guard and the `askReport` meter label | Unit: parse ("Lah kitna kharida ab tak excel", "लाह की किस्में", "lahsun" not matched); executor vs `tests/oracle` (ASK-5); property test Σ groups = M16 and Σ labour = M7 on `shop-month.json`; weighted average ≠ mean of rates; voided/opening excluded; workbook shape (sheets, totals, cleaned names) with SheetJS in Jest; role test (manager gets no ₹, member refused); E2E: the read baseline is unchanged for the Ask page when nothing older is loaded |
| 2. More questions on the same spec | Sales by item (retail / wholesale / both), by party ("Ramesh ko kya kya becha"), by month; manager kg-only view; a "Change" chip row to edit the parsed spec (type, range, kinds) | M | Low: same executor | Parse table tests in en / Hinglish / hi; oracle per measure; role matrix |
| 3. Offline Excel and a quick all-time summary | Vendor `xlsx.mini.min.js` (276 KB, `LAZY_ASSETS`, SRI) or a ~5 KB own writer; `rateStats` instant summary before the bill rows load | S–M | Low | Service-worker asset test; export works offline in E2E; summary vs bills within ₹1 |
| 4. Optional AI fallback (after #374's App Check) | "Didn't understand: ask AI?" button; Gemini Flash-Lite through Firebase AI Logic, schema output = `ReportSpec`; party names replaced with placeholders before sending; owner setting default **off**; daily cap; CSP entries | M (plus App Check, shared with #374) | Medium: privacy terms on the free tier; App Check in the APK | Mocked provider; `validateSpec` fuzz (unknown keys, collections, roles dropped); no bill data in the request (the request body is checked); offline hides the button |
| 5. (Only if needed) Server-side monthly item aggregate | `itemMonths/{YYYY-MM}`, or a Cloud Function on Blaze | M | Medium: a write path and rules | Rules tests; aggregate = bills (oracle) |

**Not planned:** a vector DB, embeddings, or sending bill data to any AI.
