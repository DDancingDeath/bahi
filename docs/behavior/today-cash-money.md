# Today, Cash, Expenses and Money

> Part of the [behavior spec](README.md). Describes main as of 59933181 (10 Dec 2026).

Figures follow [calculations.md](../calculations.md); the spec IDs in brackets (T1, C7, M6…) point there. Examples use ₹ with Indian grouping.

## Today: the page as a whole

### B-CASH-001 Who opens on Today
- **Behavior:** The owner's app opens on Today. Managers and members open on Billing. Today is always in the app for everyone with Aadhat on; it cannot be switched off in Roles & access.
- **Who:** everyone signed in with Aadhat on.
- **Status:** `Decided` (start page per role; D-079 lists Today as always on).
- **Source:** `223b9126` (start page per role), D-079 #650, `docs/pages/today.md`, `www/js/utils/page-registry.js`.

### B-CASH-002 Two tabs: Summary and Cash
- **Behavior:** The Today page has two tabs, **Summary** (आज) and **Cash** (नकद). Summary is selected when the page opens. The Cash tab shows the cash drawer page itself (the same screen as the Cash page, B-CASH-035 onward); there is only one copy of it.
- **Who:** everyone who opens Today.
- **Status:** `As built`.
- **Source:** #96, `www/templates/day.html`, `www/js/modules/day.js` (showSubTab, loadCashManagement).

### B-CASH-003 Four groups, top to bottom
- **Behavior:** Summary shows, in order: the money-now block (net figure, Total in / Total out, the bar), the **Cash in drawer** row, the four tiles; then **Needs attention** (ध्यान दें); then **Settle today** (आज का हिसाब: Labour, Dues today); then **Details** (Items, Today's bills). There is no **New bill** button and no caption above the net figure.
- **Who:** everyone.
- **Status:** `Decided` (owner 2026-12-04: no New bill button, no caption).
- **Source:** #557, #574, #578, `www/templates/day.html`, `docs/pages/today.md`.

### B-CASH-004 One-line rows that open and close
- **Behavior:** Every line below the tiles is one row: title at the left, key number at the right, then a tool if it has one. Reminders, the Day report, Labour, Dues today and Items start **closed**; a tap opens a row and another tap closes it. This phone remembers each row's open/closed state, except the Day report, which is closed again every time the app opens (B-CASH-017).
- **Who:** everyone.
- **Status:** `Decided` (D-058 for the Day report; owner 4 Dec 2026 warnings collapsed by default).
- **Source:** #506, #557, #631, `www/js/modules/day.js` (TODAY_LABOUR_KEY, TODAY_DUES_KEY, TODAY_ITEMS_KEY), `www/js/ui/disclosure.js`.

### B-CASH-005 Wide screen (1280 px and more): two columns
- **Behavior:** At 1280 px wide or more the page has two columns. Left: the net block, the four tiles in one row, Items (the tables always open, titled **Items**) and Today's bills. Right: Cash in drawer (moved to the top of the right column), Needs attention, Labour and Dues today as always-open panels with their title on the top edge, and a **Cash and online** panel (Cash in, Online in, Cash out, Online out). Narrower, the drawer row sits between the net block and the tiles and Cash and online is not on the page (it opens from Total in / out).
- **Who:** everyone.
- **Status:** `As built`.
- **Source:** #557, `www/js/modules/day.js` (placeDayDetails, renderSettle, renderCashOnline, renderDetails).

### B-CASH-006 Refresh
- **Behavior:** On a phone, pulling down redraws the day's figures and, for the owner and managers, scans the Day report again. On a wide screen there is no pull; a refresh button sits left of the bell. Bills or expenses changing (another phone, a delete) redraw Today by themselves while it is shown.
- **Who:** everyone; the Day report rescan only owner and managers.
- **Status:** `As built`.
- **Source:** `www/js/modules/day.js` (refresh, `on(REFRESH.today)`).

### B-CASH-007 "Updating…" note
- **Behavior:** While the figures come from the phone's cache and the server has not answered yet, a note shows at the top: "Updating… these figures may change when the latest entries arrive."
- **Who:** everyone.
- **Status:** `As built`.
- **Source:** #59, `www/templates/day.html` (`ui.sync.figures_updating`).

### B-CASH-008 What "today" means on Today
- **Behavior:** Today's figures cover the local (IST) calendar day, midnight to midnight. A bill counts by its numeric time (its Date box day), else its date; an expense by its date. Deleted (voided) bills and expenses, SAMPLE records and old-app opening records count in no Today figure. A cash session left open past midnight still has its after-midnight due payments counted on today's Today.
- **Who:** everyone.
- **Status:** `Decided` (D-049 SAMPLE; D-076 session window; DAY is ❓ open in #99 whether Today should follow the cash session).
- **Source:** #147, #620, #635, `www/js/utils/calc/today.js` (todaySummary), `docs/calculations.md` DAY, VOID, SAMPLE, OPENING.

## Today: money now

### B-CASH-009 The net figure
- **Behavior:** The big figure is the day's net: Total in − Total out (T12), shown **without a sign** (₹831 whether more came in or went out); the direction is told by Total in / Total out and the bar. Screen readers hear the block as "Net today ₹5,194" or "Net today −₹831". With nothing today it reads ₹0.
- **Who:** everyone.
- **Status:** `Decided` (owner 2026-12-04: no caption above the net figure).
- **Source:** #578, `www/js/modules/day.js` (loadTodayData: `netAmount`, aria-label `ui.today.net_today`), `www/js/utils/calc/today.js`.

### B-CASH-010 Total in and Total out
- **Behavior:** Under the net figure: **Total in** (green ↙) = cash received + online received (T10 = T6 + T7) and **Total out** (indigo ↗) = cash paid + online paid (T11 = T8 + T9). Under them a bar shows in and out as two shares of one bar; the bar is hidden while both are ₹0 and a side that is ₹0 has no segment. Tapping Total in or Total out opens a sheet **Cash and online** with four rows: Cash in, Online in, Cash out, Online out.
- **Who:** everyone.
- **Status:** `As built`.
- **Source:** #557, `www/js/modules/day.js` (renderMeter, showInOut, cashOnlineRows).

### B-CASH-011 Cash and online received / paid (T6–T9)
- **Behavior:** Cash (online) received = the cash (online) paid at save on today's retail and wholesale sales + the cash (online) part of due payments received today (on any bill, also older bills, and "No bill" drawer entries; each payment counted once). Cash (online) paid = the cash (online) paid at save on today's purchases + today's cash (online) expenses, business and personal + the cash (online) part of due payments made today. An expense with no mode counts as cash. Money paid on a bill later counts on the day it was paid, never on the bill's day.
- **Who:** everyone.
- **Status:** `As built` (EXP-MODE #118).
- **Source:** `www/js/utils/calc/today.js`, `docs/calculations.md` T6–T9, BILL-AT-SAVE, DUE-PAY.

### B-CASH-012 Cash in drawer row
- **Behavior:** One row under the net block, drawn from today's cash session already on the phone (no read of its own), shown once today's sessions are known:
  - No session today: **Drawer not open** with an **Open cash** button (opens Today › Cash).
  - Open: **Cash in drawer** · "since 8:45 am" and the expected cash now (C7, as Today › Cash shows it) with ›.
  - Closed: **Cash in drawer** · **Counted** and the count against expected in colour: "₹62 short" (red), "₹40 extra" (amber) or "✓ Matches" (green, within ₹1), with ›.
  Tapping an open or closed row opens Today › Cash.
- **Who:** everyone.
- **Status:** `Decided` (Today layout, owner Nov 2026).
- **Source:** #557, `www/js/modules/day.js` (renderDrawer), `www/js/utils/calc/cash.js` (closedCount, drawerStatus).

### B-CASH-013 The four tiles
- **Behavior:** Four tiles, the count on the label line: **Purchases · N ›** (T1: Σ today's purchase bill totals, after labour), **Sales · N ›** (T2: Σ today's retail + wholesale sale totals), **Business exp. · N ›** (T4: today's business expenses, cash and online, untagged ones included; a recurring-bill payment or crew pay counts here through its expense) and **Personal exp. · N ＋** (T5: today's personal expenses, cash and online). Old-app opening records are not counted as bills.
- **Who:** everyone; the Personal exp. tile only for roles that may add personal expenses (B-CASH-030).
- **Status:** `As built`.
- **Source:** #441, #557, `www/templates/day.html`, `www/js/utils/calc/today.js`.

### B-CASH-014 Personal total for roles that can't read the entries
- **Behavior:** On a phone whose role can't read the personal expense entries, the Personal exp. tile, Total out, Cash out and the drawer still include today's personal expenses, taken from the day's stored total and count (and its online part), so the figures add up for everyone.
- **Who:** managers and members without "See everyone's personal expenses".
- **Status:** `Decided` (#98 "Who sees the totals (accepted)"; D-068).
- **Source:** #98, #648, `www/js/modules/day.js` (loadPersonalDay), `www/js/utils/personal-expenses.js` (personalForDay), `docs/role-permissions.md` "Personal expenses".

### B-CASH-015 Purchases / Sales split sheet
- **Behavior:** Tapping **Purchases** opens "Purchases by payment"; tapping **Sales** opens "Sales by payment" with two blocks, Retail sale and Wholesale sale. Each block heads with the type, "N bills" and the total, then rows **Cash**, **Online** (paid at save), **Paid later today**, **Due** (still open), then **Written off** (only when more than ₹0) and **Small differences** (only when not ₹0, D-048). The rows add up to the block's total. A note under says: "Cash and Online are what was paid when each bill was saved. Payment breakdown counts all cash and online money of the day (dues and expenses too)."
- **Who:** everyone; the Wholesale block only for roles that may open the Wholesale page.
- **Status:** `Decided` (D-048 for Small differences).
- **Source:** #557, #621, `www/js/modules/day.js` (showSplit), `www/js/utils/calc/today.js` (channelSplit), `docs/calculations.md` T18.

### B-CASH-016 Business exp. tile opens Expenses
- **Behavior:** Tapping **Business exp.** opens the Expenses page (its own rules apply; a role without it is refused there). Tapping **Personal exp.** opens the personal expense sheet (B-CASH-030), not the Expenses page.
- **Who:** everyone who sees the tile.
- **Status:** `Decided` (D-068 for Personal exp.).
- **Source:** #648, `www/templates/day.html`, `www/js/modules/day.js` (openPersonal).

## Today: needs attention

### B-CASH-017 Day report row
See B-STK-103 (the row, closed at every app open) and B-STK-104 to B-STK-106 (its text and findings).

### B-CASH-018 Item lines (what was Insights › To do)
See B-INS-072 to B-INS-077.

### B-CASH-019 Reminders row
- **Behavior:** One line **Reminders** with a short chip per reminder ("To do 2 · Dues ₹265 · Backup"), an amber dot when something is overdue or late, and **＋** at the right for those who add reminders. With nothing to remind, owner and managers see only "Reminders ＋"; others see nothing. Kinds and rules (REM-1 … REM-6, WP-11, RB-11, owner-only lines) are specified with Reminders.
- **Who:** everyone (chips per kind as their own rules say).
- **Status:** `Decided` (D-018 overdue; #86).
- **Source:** #86, `www/js/modules/day.js` (renderReminders), `docs/pages/today.md`.

## Today: settle today

### B-CASH-020 Labour line
- **Behavior:** Closed line: **Labour** "Deducted ₹252 · Est. pay ₹366". Opened (or always on a wide screen): three rows **Deducted** (T-LAB-1), **Estimated pay** (T-LAB-2) and **Paid** (T-LAB-4), then **History ›** and **Details ›**. No line says which is more; there is no mismatch line.
- **Who:** everyone; **History ›** only for the owner and managers who see Money.
- **Status:** `Decided` (Today layout, owner Nov 2026; OD-03 step 1 for Paid).
- **Source:** #395, #551, #557, `www/js/modules/day.js` (renderSettle).

### B-CASH-021 Labour details sheet
- **Behavior:** **Details ›** opens "Labour today": a table Bill | kg | Packets | Deducted, one row per today's purchase bill ("#R… Name"), a Total row (total kg, packets, deducted), then "To pay labour (estimate) ₹150 = deducted ₹60 + light packets 500 kg ÷ 35 kg = 15 × ₹6" (D-108), "A part package counts as a full one." and a note explaining Deducted, Paid and the estimate. With no purchase today the table says "No purchases today".
- **Who:** everyone.
- **Status:** `As built`.
- **Source:** `www/js/modules/day.js` (showLabourBreakdown), `www/js/utils/labour.js` (labourCalcText).

### B-CASH-022 Labour › History
- **Behavior:** **History ›** opens the labour day by day on Money (B-CASH-117) with a ‹ back button that returns to Today. Money has no Labour tab.
- **Who:** owner and managers who see Money.
- **Status:** `Decided` (D-045).
- **Source:** #551, #617, `www/js/modules/money.js` (labourBack).

### B-CASH-023 Dues today line
- **Behavior:** Closed line: **Dues today** "Get ₹4,320 · Pay ₹34,436" (both amber): new dues made today by today's sales (T15) and purchases (T16), not the all-time totals. Opened: **Collected** (green ↙, T13: due payments received today), **Paid off** (indigo ↗, T14: due payments made today), **New to collect** and **New to pay** (amber), then **Open dues ›**. Each of the four is a row with a **›** (D-125): Collected opens Dues › Activity on Today with Received (Sales), Paid off with Paid (Purchases), New to collect / New to pay with New due (today's bills still owing, Sales / Purchases), whose lines add up to the figure; at ₹0 it opens to "Nothing today".
- **Who:** everyone; **Open dues ›** and the rows' links only for roles that may open Dues (others see plain rows).
- **Status:** `As built`; the rows' links `Decided` (D-125).
- **Source:** #554, `www/js/modules/day.js` (renderSettle), `docs/calculations.md` T13–T16, DUE-HIST, `www/js/__tests__/dues-history-page.test.js`.

## Today: details

### B-CASH-024 Details hidden on a day without bills
- **Behavior:** The Details group (Items and Today's bills) shows only when today has at least one bill the role may see.
- **Who:** everyone.
- **Status:** `As built`.
- **Source:** `www/js/modules/day.js` (renderDetails).

### B-CASH-025 Items lists
- **Behavior:** Closed line: **Items** "10 bought · 6 sold" (distinct items on purchases · distinct items on sales). Opened: one list per bill type that has lines (Purchase, Retail sale, Wholesale sale), each headed with its number of bills, two lines per item like Stock (D-094): the name (and ×N) with the total on the right, then the kg with the ₹/kg on the right; no column header; highest total first. An item is one row however its lines were named (found by its id, else its English or Hindi name), named in the app's item language; unknown names read "Unknown". ₹/kg = value ÷ kg (paise only when there are some; blank with no kg). A small **×N** shows when the item is on N > 1 bills of that type. A long name ends in "…". No total row (lines are before labour, so they don't add up to the tiles).
- **Who:** everyone; the Wholesale list only for roles that may open Wholesale. A role without a bill type's rates (`purchaseRates` / `retailRates` / `wholesaleRates`) sees that list's names and kg, not the total or ₹/kg.
- **Status:** `Decided` (owner 2026-12-04: one row per item, app item language; owner 2026-12-10: two lines like Stock, D-094).
- **Source:** #557, `www/js/utils/calc/today.js` (itemRows), `www/js/modules/day.js` (itemsTableHtml).

### B-CASH-026 Today's bills row
- **Behavior:** One row **Today's bills · N ›** at the bottom: N = today's bills (wholesale counted only for roles that may open Wholesale). It opens History on Today for that visit, where the bills are listed.
- **Who:** everyone.
- **Status:** `As built`.
- **Source:** #557, `www/js/modules/day.js` (renderDetails), `docs/calculations.md` T19.

## Labour figures

### B-CASH-027 Deducted (T-LAB-1)
- **Behavior:** Deducted = Σ labour on the day's purchase bills (the bill's labour; ₹0 when Labour was unticked). On a bill it is heavy packets × labour rate unless typed by hand. The number of bills is those with labour above ₹0.
- **Who:** everyone.
- **Status:** `As built`.
- **Source:** `www/js/utils/labour.js` (labourDeducted), `docs/calculations.md` T-LAB-1.

### B-CASH-028 Estimated pay (T-LAB-2)
- **Behavior:** Estimated pay = the labour deducted on the day's purchase bills (T-LAB-1, typed amounts included) + ⌈kg of the light packets (at or below the heavy packet weight, default 30 kg) on the bills with Labour ticked ÷ package weight⌉ × labour rate (D-108; until then every line's kg, with or without Labour ticked). Bills with Labour unticked add nothing. A bill counts as ticked when it has labour or a saved working ("6 × 0"); older lines without packet weights are light only when their average packet is at or below the heavy weight. The package weight is Settings › Aadhat "Package weight for labour (kg)", default 35, allowed 1–200 (anything else is 35). The rate is the labour rate per heavy packet, default ₹6 (blank, 0 or invalid is ₹6). A part package is paid as a full one (₹60 deducted + 500 kg light ÷ 35 = 14.29 → 15 packages × ₹6 = ₹150); 0 kg → nothing added. Over a period each day is rounded up on its own, then summed.
- **Who:** everyone.
- **Status:** `Decided` (owner decision on #20: rate 6; OD-03 step 1; D-108: deducted + light packets).
- **Source:** `www/js/utils/labour.js` (labourToPay, labourTicked, billLightKg, labourPackages, labourToPayByDay), `www/js/utils/money.js` (normalizeLabourSettings).

### B-CASH-029 Paid (T-LAB-4) and the labour expense types
- **Behavior:** Paid = Σ today's business expenses whose type starts with the word Labour, Labor, Labours, Labourer(s), Laborer(s), मजदूरी / मज़दूरी or लेबर (any case, extra spaces ignored): "Labor", "LABOUR charges", "Labour-loading", "लेबर चार्ज" count; "Laboratory", "Salary", "Tea" don't. Personal expenses never count. Display only: these expenses are already in business expenses. Paid − Deducted is the shop's own labour cost (T-LAB-5), not shown on Today.
- **Who:** everyone.
- **Status:** `Decided` (OD-03 step 1, owner 8 Nov 2026; D-038 for profit).
- **Source:** #395, `www/js/utils/labour.js` (isLabourExpense, labourPaid), `docs/calculations.md` LABOUR-EXP.

## Today › Personal exp. sheet

### B-CASH-030 Who sees the Personal exp. tile
- **Behavior:** The Personal exp. tile is shown to the owner, to roles with "See everyone's personal expenses" and to roles with "Add own personal expenses" (on by default for managers and members). Without either switch the tile is hidden.
- **Who:** as stated.
- **Status:** `Decided` (D-068).
- **Source:** #648, `www/js/utils/personal-expenses.js` (canAddPersonalExpenses), `www/js/modules/day.js`.

### B-CASH-031 The sheet's form
- **Behavior:** A bottom sheet "Personal expense" (निजी खर्च) with an ⓘ ("Money taken for yourself, not the shop (vegetables and so on). Paid in cash it leaves the drawer; it never counts as a business expense or in profit.") and ×. Fields: amount (number pad, placeholder ₹, focused when the sheet opens), note (placeholder "Vegetables", up to 80 characters), **Cash | Online** (Cash first and selected) and the date (today; earliest allowed is the role's edit window, never after today). **Save**; Enter in the note also saves. A tap outside closes the sheet.
- **Who:** roles that see the tile.
- **Status:** `Decided` (D-068).
- **Source:** #648, `www/js/ui/personal-expense-sheet.js` (open).

### B-CASH-032 Saving a personal expense from the sheet
- **Behavior:** The amount is rounded to whole rupees; 0 or empty says "Please enter a valid amount". The date is checked like any expense (B-CASH-068). The expense is saved as personal with the note as its type ("Personal" when empty), works offline (shown at once), and toasts "✓ Personal expense saved"; the amount and note clear and the mode goes back to Cash, so another can be typed. If this phone can't confirm the save in a few seconds it says "Saving… not confirmed on this phone yet. Check the expense list before entering it again." and a second Save reuses the same expense (never a duplicate).
- **Who:** roles that see the tile.
- **Status:** `Decided` (D-068; #153 for no duplicate).
- **Source:** #648, `www/js/ui/personal-expense-sheet.js` (_save, personalExpenseFrom), `www/js/firebase/repos/expenses.js` (startSaveExpense, startSaveOwnPersonal).

### B-CASH-033 The sheet's list of today's entries
- **Behavior:** Under the form: **Today** with everyone's personal entries of today (each with who entered it) for the owner and roles that see everyone's, or **Yours today** with only the user's own (one small query) for the others. Each row: the note, an "Online" tag when paid online, the amount. Empty: "None today"; a failed load: "Could not load today's entries". The list always shows today's entries, even when the date picked was another day. For roles that see everyone's (and may open Expenses) an **All personal expenses ›** link opens Expenses › Personal.
- **Who:** as stated.
- **Status:** `Decided` (D-068).
- **Source:** #648, `www/js/ui/personal-expense-sheet.js` (todayRows, renderList), `www/js/firebase/repos/expenses.js` (myPersonalExpenses).

### B-CASH-034 No edit or delete in the sheet
- **Behavior:** The sheet has no Edit or Delete. A member or manager who may only add their own does not see the personal list on Expenses either, so the app gives them no way to delete their own personal expense.
- **Who:** managers and members with "Add own personal expenses" only.
- **Status:** `As built` (D-068 says they may delete their own; see suspects).
- **Source:** `www/js/ui/personal-expense-sheet.js`, `www/templates/expenses.html` (`data-perm="personalExpenses"`).

## Cash drawer (Today › Cash)

### B-CASH-035 One cash session per day
- **Behavior:** Cash is kept per day in one cash session. Opening cash on a second phone the same day joins the session already open ("Cash for today is already open (Ramesh, ₹2,000). Joined that session.") instead of making a second one. Older days from before this rule may have more than one; the app then uses the one with the per-day id, else the earliest opened.
- **Who:** everyone.
- **Status:** `As built` (#38).
- **Source:** #38, `www/js/utils/cash-session.js` (cashSessionDocId, sessionForDate), `www/js/modules/cash-management.js` (signIn).

### B-CASH-036 Status grid with no session
- **Behavior:** Before cash is opened today the grid shows Opening balance, Cash in, Cash out and Expected cash, all ₹0, with the **Open cash** panel under it.
- **Who:** everyone.
- **Status:** `As built`.
- **Source:** `www/js/modules/cash-management.js` (fillStatusCard, updateUI).

### B-CASH-037 Open cash form
- **Behavior:** **Open cash** (नकद खोलें) panel: **Opening cash** (₹, placeholder "0 if empty"), **Opening note (optional)** (up to 200 characters, placeholder "e.g., Counted by Ramesh") and **Open cash for today**. The opening is pre-filled with the last real count, with a hint "Suggested from the last count (2026-12-09): ₹9,250. Change it if the drawer has a different amount."; it never overwrites what was typed. Days closed without a count are skipped for the suggestion.
- **Who:** everyone.
- **Status:** `As built` (#101).
- **Source:** #101, `www/templates/cash-management.html`, `www/js/modules/cash-management.js` (prefillOpeningAmount).

### B-CASH-038 Opening amount rules
- **Behavior:** ₹0 is a valid opening (empty drawer). Empty, negative or non-numeric input says "Please enter a valid opening amount". The amount keeps paise (a count of coins and notes). When it is more than ₹1 away from the last real count, a confirm "Cash Mismatch Warning" asks first: "Last counted closing (2026-12-09) was ₹9,250, but you're opening with ₹9,000. Difference: ₹250.00 Do you want to continue?" with **Open cash**.
- **Who:** everyone.
- **Status:** `As built` (#66, #101).
- **Source:** `www/js/utils/cash-session.js` (parseCashAmount), `www/js/utils/calc/cash.js` (openingCheck), `www/js/modules/cash-management.js` (signIn).

### B-CASH-039 Opening needs the internet
- **Behavior:** Opening cash is never queued offline. Offline it says "Open cash needs internet. Connect and try again." On success: "✓ Cash opened for today", the fields clear, the Record cash transaction and Close cash panels appear. The owner and managers get a cash-opened notification.
- **Who:** everyone; notification to owner and managers.
- **Status:** `As built` (#38, #550).
- **Source:** #550, `www/js/modules/cash-management.js` (signIn), `www/js/firebase/repos/notifications.js` (notifyCash).

### B-CASH-040 Status grid of an open day
- **Behavior:** A 2×2 grid: **Opening balance**, **Cash in** (cash sales + due received in cash: the same money as Today's Cash in on a day with one session; never the opening or cash added), **Cash out** (cash purchases + due paid in cash + cash expenses, business and personal) and **Expected cash** (अनुमानित नकद; tinted and bold) = opening + cash added + cash in − cash out (C7). **Cash added** shows as its own figure only when there is some; then Expected cash takes the whole last row. Amounts keep paise when they have them.
- **Who:** everyone.
- **Status:** `As built` (V2 O-11).
- **Source:** #550, `www/js/utils/calc/cash.js` (drawerStatus), `www/js/modules/cash-management.js` (fillStatusCard, spanOddMetric), `docs/calculations.md` C7.

### B-CASH-041 What the drawer counts (C1–C6)
- **Behavior:** Only cash counts. Cash sales / purchases = cash paid at save on the session's bills; expenses = that day's **cash** expenses, business and personal (online ones never leave the drawer; no mode = cash; a recurring-bill payment or crew pay paid in cash is one of them); due received / paid = the cash part of due payments of that day (on bills and "No bill" entries, each payment once); cash added = the session's deposits. Deleted bills and expenses and SAMPLE records count nowhere.
- **Who:** everyone.
- **Status:** `Decided` (D-025, D-026 for linked expenses; D-049 SAMPLE).
- **Source:** `www/js/utils/calc/cash.js` (drawerDay), `docs/calculations.md` C1–C6.

### B-CASH-042 A session's time window around midnight
- **Behavior:** A session's figures cover its day from midnight, but start at the previous session's close when that came after midnight, and end at its own close when it closed after the next midnight. A session still open past midnight on this phone runs to now: a bill or "No bill" entry saved at 00:15 while yesterday's drawer is still open belongs to yesterday's drawer, once. Today's Today figures stay on the calendar day, so around midnight the drawer can differ from Today.
- **Who:** everyone.
- **Status:** `Decided` (D-076).
- **Source:** #635, `www/js/utils/calc/cash.js` (sessionWindow), `www/js/modules/cash-management.js` (calculateTransactionsForDate).

### B-CASH-043 Long-open warning (C10)
- **Behavior:** When today's cash has been open 14 hours or more, the Close cash panel says "The cash has been open for 15 hours (since 8:30 am). Count it and close it." Hours are whole, rounded down. Not shown for a closed session or an unknown open time.
- **Who:** everyone.
- **Status:** `Decided` (Q25 of #111, owner questionnaire defaults).
- **Source:** #111, `www/js/utils/cash-session.js` (openHours, LONG_SESSION_HOURS), `www/js/modules/cash-management.js` (renderLongOpen).

### B-CASH-044 Record cash transaction: kinds
- **Behavior:** While today's cash is open, a panel **Record cash transaction** offers **Transaction type**: **Cash added** (default), **(+) Due received**, **(-) Due paid**. Cash added asks **Amount added** and **Reason (optional)**; the due kinds ask **Amount received** / **Amount paid**, **Customer name** (with suggestions from the bills' names), **Bill** and **Notes (optional)**. Button **Record transaction**. It is hidden once the day is closed. Recording while no session is open says "Open cash for today first".
- **Who:** everyone.
- **Status:** `As built`.
- **Source:** `www/templates/cash-management.html`, `www/js/modules/cash-management.js` (updateTransactionForm, _recordTransaction).

### B-CASH-045 Cash added (deposit)
- **Behavior:** The amount is saved in whole rupees (rounded half-up); ₹0 or less says "Please enter a valid amount". It is saved at once, also offline, and toasts "✓ Added ₹500 to cash drawer"; if the server later refuses it, it is taken off again with "Cash not added. …". It raises Expected cash. What a deposit means is ❓ open (#103).
- **Who:** everyone.
- **Status:** `As built`.
- **Source:** #129, `www/js/modules/cash-management.js` (_recordTransaction), `docs/calculations.md` C6.

### B-CASH-046 Due received / paid: picking the bill
- **Behavior:** The Bill list stays empty ("Type the full customer name to see their open bills") until a name is typed; then it lists that party's open bills (exact name, case and spaces ignored): sales for Due received, purchases for Due paid, oldest due first, at most 50, as "#R123 · 14/11/2026 · Due ₹1,200", plus **No bill — an old due not in the app**. Nothing is pre-selected: the user must pick a bill or "No bill", else "Choose a bill, or "No bill"". A name with no open bill says "No open bill for this exact name". The chosen bill shows "Ramesh · 14/11/2026 · Due now ₹1,200 — this bill's due goes down".
- **Who:** everyone.
- **Status:** `As built` (#98).
- **Source:** `www/js/modules/cash-management.js` (populateDueBills, showDueBillDetails).

### B-CASH-047 Due payment on a bill from Cash
- **Behavior:** With a bill chosen, the amount is recorded as a **cash** due payment on that bill (the bill's due goes down and the drawer gets the leg in one write), the same path as Dues. A bill that no longer matches the kind says "Bill not found — choose again"; a bill of another party says "This bill is for X, not Y".
- **Who:** everyone.
- **Status:** `As built`.
- **Source:** `www/js/modules/cash-management.js` (_recordTransaction → OutstandingManager.recordDuePayment).

### B-CASH-048 "No bill" entry
- **Behavior:** With **No bill**, the amount is saved in whole rupees as a cash-only entry in today's drawer that changes no bill's due ("Recorded in today's cash only; no bill's due changes."). It is saved at once, also offline, and toasts "✓ Recorded ₹500 received from Ramesh" / "✓ Recorded ₹500 paid to Ramesh". A name left empty is saved as "N/A".
- **Who:** everyone.
- **Status:** `As built`.
- **Source:** `www/js/utils/calc/cash.js` (noBillLeg), `www/js/modules/cash-management.js`.

### B-CASH-049 Close cash panel
- **Behavior:** **Close cash** (नकद बंद करें) shows **Today's transactions**: Opening balance, Cash added, Cash sales, Due received, **Opening + added + cash in** (total), then Cash purchases, Due paid, Business expenses, Personal expenses, **Total cash out**, then **Expected cash** large. Then **Cash in hand** (₹, "0 if empty"), the check line, **Closing note (optional)** (up to 200, "e.g., Took ₹2,000 home") and **Close cash & end day**.
- **Who:** everyone.
- **Status:** `As built`.
- **Source:** `www/templates/cash-management.html`, `www/js/modules/cash-management.js` (updateSignOutSummary), `www/js/utils/calc/cash.js` (signOutSummary).

### B-CASH-050 Check line while counting
- **Behavior:** As the count is typed a line appears under it: "Cash matches expected amount!" (green, within ₹1), "Extra ₹40.00 — please verify" (amber) or "Short ₹62.00 — please verify" (red), the difference in paise. Extra lines: "Cash is ₹350.00 short — big difference, count again" when the gap is more than the big-difference amount (Settings, default ₹200), and "Expected cash is −₹120.00 — the drawer cannot be below ₹0; check today's entries" when expected is below ₹0. For the owner and managers a line sums today's anomalies.
- **Who:** everyone; the anomaly line owner and managers.
- **Status:** `As built` (Q19 bands, #37).
- **Source:** `www/js/utils/calc/cash.js` (countCheck), `www/js/utils/bill-checks.js` (evaluateCashCount), `www/js/modules/cash-management.js` (validateSignOut).

### B-CASH-051 Closing the day
- **Behavior:** Empty count says "Please enter the actual cash amount" (₹0 is valid). When this phone has changes not yet on the server it asks first ("1 change saved on this phone hasn't reached the server yet, so other phones don't see it. Close cash anyway?"). The app then re-reads the session from the server (deposits and "No bill" entries from other phones) and works out Expected cash again; if the count is more than ₹1 off it asks "You are SHORT by ₹62.00. Expected: ₹9,312 Actual: ₹9,250 Close cash anyway?" (or EXTRA). Inside the save it reads the session once more so a last-moment entry still counts. On success: "✓ Cash closed", the fields clear and the owner and managers get a cash-closed notification. Waiting more than 8 seconds shows "Still closing cash: waiting for the internet…".
- **Who:** everyone.
- **Status:** `Decided` (D-076: closing re-reads).
- **Source:** #635, `www/js/modules/cash-management.js` (signOut, _checkAndClose, _closeSession, closingFieldsFor).

### B-CASH-052 What a close saves
- **Behavior:** A counted close keeps the count (paise), the expected cash, the difference (count − expected, in paise), the day's C1–C6 figures, the time, who closed it, the note and any count flags (big difference, negative expected). From then on the day always shows those stored figures, never live ones: a later deleted expense or bill doesn't change a closed count.
- **Who:** everyone.
- **Status:** `Decided` (VOID-EXP, #99).
- **Source:** `www/js/modules/cash-management.js` (closingFieldsFor), `www/js/utils/calc/cash.js` (drawerStatus).

### B-CASH-053 Closing needs the internet; offline count kept
- **Behavior:** Offline, **Close cash** keeps the count and note on this phone and says "No internet: your count is saved on this phone. When the internet is back, open Cash and tap Close cash to finish." A notice above the panel says "Counted ₹9,250 at 7:40 pm, saved on this phone. Cash closes when the internet is back: then tap Close cash." Once online it reads "… The internet is back: check the amount and tap Close cash to finish." and puts the count back in the fields, so one tap finishes the day. The saved count applies only to the same open session of today.
- **Who:** everyone.
- **Status:** `As built` (U-32).
- **Source:** #508, `www/js/utils/cash-session.js` (offlineCountFor), `www/js/modules/cash-management.js` (saveOfflineCount, renderOfflineCount).

### B-CASH-054 Closed elsewhere
- **Behavior:** When another phone closed the day meanwhile, this phone writes nothing and says "This cash day was already closed on another phone."; it then shows the closed day.
- **Who:** everyone.
- **Status:** `Decided` (D-076).
- **Source:** `www/js/modules/cash-management.js` (_checkAndClose, _closeSession).

### B-CASH-055 A closed day can't be reopened
- **Behavior:** Once closed, today's cash can't be opened again; the Open, Record and Close panels are hidden and only the grid and history show.
- **Who:** everyone.
- **Status:** `As built`.
- **Source:** `www/js/modules/cash-management.js` (updateUI), `firestore.rules` (cashStaysClosed).

### B-CASH-056 Status grid of a closed day
- **Behavior:** A closed day's grid shows Opening balance, Cash added, **Purchases** (cash), **Sales** (cash), **Expenses & others** (cash expenses + due paid) and **Expected cash**, with one line under it once counted: "Counted ₹9,250 · ₹62 short" (red), "· ₹40 extra" (amber) or "· matches" (green, within ₹1). There is no line before a count.
- **Who:** everyone.
- **Status:** `As built`.
- **Source:** `www/js/modules/cash-management.js` (fillStatusCard, fillCountLine).

### B-CASH-057 Auto-close of a forgotten day
- **Behavior:** When Cash opens and a session of an earlier day is still open, the app closes it as **not counted**: it keeps the expected cash and the day's figures, stores no count and no difference (never a fake shortage), and toasts "Auto-closed 1 previous session". It skips (and retries later) a day whose bills are not loaded or whose personal total could not be read, and a day another phone changed meanwhile.
- **Who:** everyone (whoever opens Cash first).
- **Status:** `As built` (#101).
- **Source:** #101, `www/js/modules/cash-management.js` (autoSignOutPreviousDays), `www/js/utils/cash-session.js` (autoCloseFields).

### B-CASH-058 Late count of a not-counted day
- **Behavior:** A day closed without a count shows **Not counted**. Its details say "This day was closed by the app without a cash count. If you know how much cash was in the drawer, record it:" with a box and **Save count**; the count is saved (with its difference) only if the day still has none ("This day already has a count" otherwise) and toasts "✓ Count of ₹9,250 saved". Empty says "Please enter the cash amount counted".
- **Who:** everyone who may open that day.
- **Status:** `As built` (#101).
- **Source:** `www/js/modules/cash-management.js` (recordLateCount, showSessionDetails).

### B-CASH-059 Cash history list
- **Behavior:** **Cash history** lists days newest first. Each row: the day ("Wed, 9 Dec"), a sync chip ("Not sent yet" → "Saved"), the status (**Active**, **Not counted** in amber, or ✓ **Closed**), Opening, and for a closed day Closing, Added (when some), Expected and Diff ("Matched" within ₹1, else +₹40.00 / −₹62.00 coloured: under ₹50 green, under ₹500 amber, else red); an open day says "In progress…". "N due payments recorded" when the day has any. Tap a row for its details. It loads the latest two days first; **Load older days** adds 30 more at a time. Empty: "No cash management history".
- **Who:** everyone; past days see B-CASH-061.
- **Status:** `As built` (#34).
- **Source:** `www/js/modules/cash-management.js` (renderSessionList, loadOlderSessions).

### B-CASH-060 Warnings above the history
- **Behavior:** Days closed without a count are one closed amber row "⚠ 2 days not counted ▾"; opened it says "Tap a day to record the real count:" and the day links. For the owner only, days of the last 31 with more than one session are a closed red row "1 day has more than one cash session". With no such day there is no row.
- **Who:** everyone; the duplicate row owner only.
- **Status:** `Decided` (owner 4 Dec 2026: warnings collapsed by default).
- **Source:** #589, `www/js/modules/cash-management.js` (renderSessionList, loadDuplicateDays).

### B-CASH-061 Past cash days switch
- **Behavior:** Without Roles & access › "Past cash days" a role sees only today and days still waiting for a count in the history, has no Load older, and opening another past day says "This is turned off for your role. Ask the owner."
- **Who:** members by default (switch off); owner and managers see all.
- **Status:** `Decided` (U-09 defaults, #84).
- **Source:** `docs/role-permissions.md` (`oldCashSessions`), `www/js/modules/cash-management.js` (renderSessionList, showSessionDetails).

### B-CASH-062 Day details sheet
- **Behavior:** "Cash Session Details": for an open day a grid Opening balance, Cash in, Cash out, Expected cash; for a closed day Expenses & others, Expected cash, Counted (or Not counted) and Difference. Then **Into the drawer** (Opening balance, Cash added, Cash sales, Due received, total "Opening + added + cash in"), **Cash out** (Cash purchases, Due paid, Business expenses, Personal expenses, Total cash out), **Cash added (N)** with each reason, amount and "Added by …", **Due payments (N)** ("Received from X +₹500" / "Paid to X −₹500", method and notes or "No notes"), and **Notes** (Opening note, Closing note). A closed day uses its stored figures.
- **Who:** everyone who may open that day.
- **Status:** `As built`.
- **Source:** `www/js/modules/cash-management.js` (showSessionDetails), `www/js/utils/calc/cash.js` (sessionDetail).

### B-CASH-063 Money's links into the drawer
- **Behavior:** Money's **Cash drawer › Open** and the › on Worth's drawer row open Today › Cash. Tapping a day bar of Money in and out by day and then **Open ›** opens Money for that day (B-CASH-109).
- **Who:** roles with Money.
- **Status:** `Decided` (D-045: the cash drawer lives in Today › Cash).
- **Source:** #617, `www/templates/money.html`, `www/js/modules/money.js` (openCashDay).

### B-CASH-064 Cash-gap checks are in Ask
- **Behavior:** Why a closed day's count is short or extra is answered in Ask (owner only): checks over the data already on the phone rank bills that could explain the difference; a difference under ₹50 is treated as normal counting and no cause is offered. There is no cash-gap button on the Cash page. What Ask shows: B-INS-109, B-INS-110.
- **Who:** owner.
- **Status:** `Decided` (D-029, superseded by D-033).
- **Source:** #558 (#582), `www/js/utils/cash-gap.js` (GAP_NORMAL_BELOW).

## Expenses page

### B-CASH-065 Who sees Expenses and its sections
- **Behavior:** The Expenses page follows the Roles & access switch **Expenses** (on for managers and members by default). It has two buttons, **Business expenses** | **Personal expenses**; Business is shown first. **Personal expenses** is shown only to roles that may add personal expenses (owner, "See everyone's personal expenses", or "Add own personal expenses"); tapping it otherwise says "This is turned off for your role. Ask the owner." The personal **list** (search, totals, entries) needs "See everyone's personal expenses"; a role that may only add its own gets the Personal form without the list.
- **Who:** as stated; the rules also refuse a business expense from a role with Expenses off (recurring-bill payments excepted).
- **Status:** `Decided` (D-079, D-068, D-085, kept by D-092).
- **Source:** #650, #648, #659, `www/templates/expenses.html`, `www/js/modules/miscellaneous.js` (applyAddRoles, filterExpenseTab, renderPersonalExpenseHistory).

### B-CASH-066 The add form on the page
- **Behavior:** Each section's add form is on the page, above its history: **Quick fill** (only when there are templates), then **Expense type**, **Person name (optional)** and **Amount** (₹, number pad), one under the other; then one closed row with the date, how it was paid and any remarks ("Today · Cash"; another day shows as "3 Dec", remarks are added) that a tap opens to **Date**, **Paid by** (Cash / Online) and **Remarks (optional)**. It opens by itself when the date or mode needs fixing, and closes again after a save. Then **Save expense** and **Print expense**. There is no ＋.
- **Who:** roles with the section.
- **Status:** `Decided` (D-092: the layout from before D-078; owner 2026-12-04 for the closed row).
- **Source:** #641 and #659 undone, `www/templates/expenses.html`, `www/js/modules/miscellaneous.js` (detailsSummary, setDetailsOpen).

### B-CASH-067 Expense type suggestions
- **Behavior:** Expense type is free text with suggestions. Business: Labor, Salary, Weighing Machine, Electricity, Rent, Maintenance, Transportation. Personal: Newspaper, Bike Servicing, Phone Bill, Personal Shopping, Medical, Entertainment. Person name suggests every name used on an expense before.
- **Who:** roles with the section.
- **Status:** `As built`.
- **Source:** `www/templates/expenses.html`, `www/js/modules/miscellaneous.js` (updateExpensePersonOptions).

### B-CASH-068 Form checks
- **Behavior:** Expense type empty: "Please enter expense type". Amount is rounded to whole rupees (₹0.40 is not an amount); 0 or less: "Please enter a valid amount". Date after today: "The date can't be in the future". Before the role's window: "You can enter an expense only up to 2 days back" (edit window 2 = today, yesterday and the day before), or "You can enter only today's expenses" when the window is 0. The owner may pick any earlier day. The date box offers only the allowed days. A form left open over midnight saves on the new today unless a day was picked.
- **Who:** everyone who adds expenses; owner unlimited back.
- **Status:** `As built` (#118, MONEY-ROUND #129).
- **Source:** #118, `www/js/utils/expense-entry.js` (expenseDayRange, validateExpenseEntry, expenseDateFields), `www/js/modules/miscellaneous.js` (expenseFromForm, prepareExpenseForms).

### B-CASH-069 Saving an expense
- **Behavior:** **Save expense** saves at once (also offline) and toasts "✓ Business expense saved" / "✓ Personal expense saved"; the form clears and goes back to today and Cash. A back-dated **cash** expense on a day whose cash is already closed adds "That day's cash is already closed; its figures won't change". If this phone can't confirm the save within a few seconds, the form stays with "Saving… not confirmed on this phone yet. Check the expense list before entering it again." and the next Save reuses the same expense, never a duplicate. A refused save is taken off the list with "Expense not saved. …" (or "Your phone's time is wrong…").
- **Who:** roles with the section.
- **Status:** `As built` (#89, #153).
- **Source:** `www/js/modules/miscellaneous.js` (persistExpense, showSavedToast, cashDayClosed).

### B-CASH-070 Print
- **Behavior:** The Print icon saves the expense the same way and then prints it on the receipt printer at once (D-081: the remembered printer, no preview); a print failure says "Expense saved, but printing failed".
- **Who:** roles with the section.
- **Status:** `Decided` (D-081 print at once).
- **Source:** `www/js/modules/miscellaneous.js` (saveAndPrintBusiness, saveAndPrintPersonal).

### B-CASH-071 Quick fill
- **Behavior:** **Quick fill** (जल्दी भरें) is one dropdown above the form listing the section's newest 6 distinct entries as "Type · Name · ₹amount" (deleted ones never). Picking one fills type, name and amount, focuses the amount and the dropdown shows "Quick fill" again; nothing is saved, the user checks the day and mode and saves.
- **Who:** roles with the section.
- **Status:** `Decided` (owner 2026-12-04: a dropdown, not chips).
- **Source:** #90, #574, `www/js/utils/expense-list.js` (expenseTemplates), `www/js/modules/miscellaneous.js` (applyTemplate).

### B-CASH-072 Search, Filters and totals row
- **Behavior:** Under the form: the heading **Business expense history** / **Personal expense history**, the totals "Today ₹X · This month ₹Y" (this month "since 5 Nov" when the loaded history starts later); while searching also "· N shown ₹Z"; then one row with **Search expenses** and a **Filters** button. Filters opens a panel with **Expense type** (All types by default; case and spaces ignored) and **Show deleted (n)** (off); the button's badge counts filters not at their default. Search matches every word in the type, name, remarks, amount or date. Deleted rows never add to a total.
- **Who:** roles that see the section's list.
- **Status:** `Decided` (owner 2026-12-04: search and Filters on one row; D-092 heading and totals above it).
- **Source:** #90, #590, `www/js/modules/miscellaneous.js` (renderSectionTools, onSearch), `www/js/utils/expense-list.js` (expenseTotals, filterExpenses).

### B-CASH-073 The list
- **Behavior:** Each expense is a row of a few lines: the person's name (when any); the type (the stored "Bills" / "Salaries" shown in the app's language) with an **Edited** or **Deleted** chip and the sync chip; the remarks (when any); the date and time ("14 Nov, 3:05 pm") • Cash / Online • by who entered it; the amount at the right (paise only when stored with paise). Newest date first. Older expenses load a month at a time as the list scrolls. Empty: "No business expenses recorded yet" (or "No business expenses since 5 Nov" when older ones are not loaded); a search with nothing: "No expenses match this search"; the first load shows grey rows.
- **Who:** roles that see the list.
- **Status:** `Decided` (D-092: the rows from before D-078).
- **Source:** #641 undone, `www/js/modules/miscellaneous.js` (renderExpenseList, listedExpenses).

### B-CASH-074 Expense details
- **Behavior:** Tapping a row opens "Expense details": the amount large, then Type, Category (Business / Personal expenses), Date, Paid by, Person name (when any), Created by (when known), Remarks (when any), a note for a linked expense, and buttons **Close | Edit | Delete**. Edit and Delete show only to those who may delete it (B-CASH-076).
- **Who:** roles that see the list.
- **Status:** `Decided` (owner 2026-12-04: Close | Edit | Delete).
- **Source:** #592, `www/js/modules/miscellaneous.js` (viewExpenseDetails).

### B-CASH-075 Deleting an expense
- **Behavior:** **Delete** asks "Delete this expense?" with what happens: "It stays in the list, struck through, and counts in no total." (cash on an open day adds "Its cash goes back into that day's drawer."; a closed day "That day's cash is already closed: its count stays as it was."). A **Reason (required)** of at least 3 letters ("Write a reason (at least 3 letters).") and **Delete expense**. Needs the internet ("Deleting an expense needs the internet."). Done: "✓ Expense deleted: it counts in no total now". Already deleted elsewhere: "This expense was already deleted." The expense stays behind Show deleted, struck through with who, when and why. A delete never changes again; only the owner could remove one for good (not offered in the app).
- **Who:** see B-CASH-076.
- **Status:** `Decided` (D-017, D-082 kept the reason for expenses; #99).
- **Source:** #99, #654, `www/js/modules/miscellaneous.js` (voidExpenseFromModal), `www/js/ui/bill-status.js` (askReason), `www/js/utils/bill-edits.js` (REASON_MIN).

### B-CASH-076 Who may delete or edit an expense
- **Behavior:** The owner: any expense, any time. A manager: any expense, a member: only their own, both only within the role's edit days from the save time (default 2 days). A crew member's pay (Salaries) only the owner. Otherwise the buttons are hidden; a refused try says "Only the owner can delete this expense now (managers: any expense, members: their own, within the edit window in Roles & access)".
- **Who:** as stated.
- **Status:** `Decided` (#112 default chosen; D-026; D-086).
- **Source:** `www/js/utils/role-access.js` (canVoidExpenseWith), `firestore.rules` (expenseVoidOk), `docs/role-permissions.md` "Voided expenses".

### B-CASH-077 A delete by someone else is flagged
- **Behavior:** An expense deleted by anyone but an owner is a medium "expense deleted" check on the owner's Day report and in Anomalies, with who, the amount and the reason; a personal expense's check leaves out its type and name.
- **Who:** owner (and managers who read Anomalies).
- **Status:** `As built` (#99).
- **Source:** `docs/role-permissions.md` "Voided expenses", `www/js/modules/anomalies.js`.

### B-CASH-078 Edit fills the form on the page
- **Behavior:** **Edit** opens the expense's section with its form on the page filled with the expense: type, name, amount, remarks, its mode and its day, and the amount focused. The Date / Paid by / Remarks row opens when they differ from today and Cash, or there are remarks. A notice above the form says "Editing expense. Save replaces it; nothing changes until then." with **Cancel**. Cancel, switching section or leaving the page cancels the edit and empties the form (today, Cash). Opened from another page (Ask) it goes to Expenses first.
- **Who:** those who may delete it (B-CASH-076), with the internet.
- **Status:** `Decided` (D-032, D-092).
- **Source:** #592, `www/js/modules/miscellaneous.js` (editExpenseFromModal, startEdit, cancelExpenseEdit).

### B-CASH-079 Saving an edit
- **Behavior:** Save deletes the old entry (reason "Edited") and saves the corrected one in one write, so either both happen or nothing does; it needs the internet. The new entry shows an **Edited** chip and, in its details, "Edited: this entry replaces an earlier one." with **See earlier entry**; the old one is behind Show deleted marked **Edited** ("This is the old entry: it was edited and counts in no total.", "Edited by Ramesh, 9 Dec, 3:05 pm", **See new entry**). An edit stays in its section ("An edit stays in its section (business or personal). Delete this one and enter it in the other section."). A failure changes nothing: "Could not save the change. Nothing was changed: check the internet and try again." A cash expense edited on a day whose cash is closed: that day keeps its count.
- **Who:** as B-CASH-078.
- **Status:** `Decided` (D-032).
- **Source:** #592, `www/js/modules/miscellaneous.js` (persistEdit, editedBannerHtml), `www/js/firebase/repos/expenses.js` (replaceExpense).

### B-CASH-080 When Edit is off
- **Behavior:** Edit is shown but off, with the reason above the buttons, for a recurring-bill payment ("To change it, edit the payment from Recurring bills."), a crew member's pay ("To change it, edit the pay from Crew.") and an expense whose day is older than the role may enter now ("This expense's day is older than you can enter now, so it can't be edited. You can still delete it.").
- **Who:** those who may delete it.
- **Status:** `Decided` (D-032).
- **Source:** `www/js/modules/miscellaneous.js` (editBlockedKey).

### B-CASH-081 Linked expenses (recurring bills, crew pay)
- **Behavior:** A recurring-bill payment and a crew member's pay or advance each save exactly one business expense (type **Bills** or **Salaries**, the worker as person) with the payment's own Cash / Online and day; it counts once in business expenses, Today and, only when cash, the drawer. Its details say "A recurring-bill payment: deleting this expense takes the payment off too." / "A crew member's pay: deleting this expense takes the pay entry off too. Only the owner can delete it." Deleting it removes the payment in the same write.
- **Who:** everyone who sees Expenses; deleting crew pay owner only.
- **Status:** `Decided` (D-025, D-026).
- **Source:** #571, #573, `www/js/utils/linked-expense.js` (billExpense, salaryExpense), `www/js/firebase/repos/expenses.js` (voidExpense).

### B-CASH-082 Link to a recurring bill
- **Behavior:** An active business expense not linked yet, with a whole-rupee amount, shows **Link to a recurring bill** in its details for roles that see Recurring bills; the link is made on that page. The "Already in Expenses" list there offers business expenses within 3 days of the payment's day, the same amount first.
- **Who:** roles that see Recurring bills.
- **Status:** `Decided` (D-025).
- **Source:** #571, `www/js/modules/miscellaneous.js` (mayLinkBill), `www/js/utils/linked-expense.js` (linkCandidates, LINK_DAYS).

### B-CASH-083 Business or personal
- **Behavior:** An expense is personal only when it was saved in the Personal section (category "personal"; for an old one with no category, a type "personal"). Everything else, including old untagged expenses, is business. Personal expenses never count in business expenses, profit, Money's Spending total, Insights or the statements' expenses; paid in cash they leave the drawer and count in Today's total out.
- **Who:** everyone.
- **Status:** `Decided` (owner #36; D-068).
- **Source:** `www/js/utils/money.js` (isPersonalExpense), `docs/calculations.md` EXP-KIND.

### B-CASH-084 Cash or online
- **Behavior:** Each expense is Cash or Online, Cash by default. Only cash expenses leave the drawer and count in Cash out; online ones count in Online out and the bank book. Every expense saved before modes existed counts as cash. A wrong mode is corrected with Edit.
- **Who:** everyone.
- **Status:** `As built` (#118; D-032 for Edit).
- **Source:** #118, `www/js/utils/money.js` (expenseMode), `docs/calculations.md` EXP-MODE.

### B-CASH-085 Personal entries are private
- **Behavior:** Personal expense entries and their notes can be read only by the owner and roles with "See everyone's personal expenses" (off for managers and members until the owner turns it on); a role with "Add own" reads only its own. Everyone who opens Today or Cash still sees the day's personal **total** (tile, drawer), and the month total is in the shared month snapshots.
- **Who:** as stated.
- **Status:** `Decided` (#98 accepted; D-068).
- **Source:** #98, `docs/role-permissions.md` "Personal expenses", `firestore.rules` (personalOn, personalAddOn).

## Money: page and periods

### B-CASH-086 Who sees Money
- **Behavior:** Money follows Roles & access › Money (on for managers, off for members by default). Inside it: the profit headline, Profit by month, cost of goods and Kept in business need **Profit and average cost**; the net worth headline, its "since" line and Net worth over time need **Stock ₹ value** (the Stock check is in Number checks since D-096, B-STK-112); the In & out tab needs nothing more than Money; personal expenses, withdrawals and the Personal / Withdrawals chart series need **See everyone's personal expenses**; bank balances need owner or manager with Money.
- **Who:** as stated.
- **Status:** `Decided` (U-09 defaults; #74).
- **Source:** `docs/role-permissions.md`, `www/templates/money.html` (`data-perm`), `www/js/utils/role-access.js` (canReadWorthAccounts).

### B-CASH-087 Tabs Worth · Profit · Spending · In & out
- **Behavior:** The tabs are **Worth · Profit · Spending · In & out** (कुल पूंजी · मुनाफ़ा · खर्च · आया-गया) and Money opens on Worth. The tab last opened stays open until the app is closed (nothing stored). Links such as Money › Profit, › Spending, › In & out (`money-inout`), › Cash (`money-cash`: opens In & out with Money in and out open) still open their own tab; an old Money › Labour link opens the labour day by day, or Worth for a role that can't see it. Profit, Spending and In & out share one period.
- **Who:** roles with Money.
- **Status:** `Decided` (D-047, D-096).
- **Source:** #619, `www/js/modules/money.js` (init, setSection, showSection).

### B-CASH-088 One headline a tab, sentences behind ⓘ
- **Behavior:** Each tab has one headline figure, then a few rows, then details one tap away. No sentences on the page: notes that explain a figure ("Profit ₹x in this period", "Most was spent on Rent", "You are worth ₹x") are behind an ⓘ next to the headline; warnings are closed rows.
- **Who:** roles with Money.
- **Status:** `Decided` (D-050).
- **Source:** #622, `www/js/modules/money-view.js` (takeawayTipHtml), `www/js/utils/takeaways.js`.

### B-CASH-089 The period row
- **Behavior:** Profit and Spending have one period row that never wraps: ‹, the period label, ›, the period menu (calendar icon) and **Compare & share** (sliders icon). Worth has no period: it shows "As of today, 10 Dec". The menu offers This week, This month, Last month, This year, Last year, This financial year, Last financial year, Last 30 days and Choose dates…; there is no Today. The period opens on This month and is the same period row as Insights (B-INS-047): one period shared by Money and Insights (Statements starts from it), kept until the app is closed; a remembered "Today" opens on this month.
- **Who:** roles with Money.
- **Status:** `Decided` (D-045: no Today period).
- **Source:** #617, `www/templates/money.html`, `www/js/utils/insights-context.js`, `www/js/modules/money.js` (periodLabel).

### B-CASH-090 Period labels and stepping
- **Behavior:** This month reads "1–10 Dec 2026" (on the 1st, "1 Dec 2026"); another month "Nov 2026"; a year "2026"; a financial year "FY 2026-27"; This week "This week, 7 Dec – 10 Dec". ‹ › step a month for months (never past this month), a day or a week for a day / This week / a chosen Monday–Sunday (never past today), and between this and last year (or financial year) for those presets. Choose dates… picks any days up to today ("Pick both days, up to today.").
- **Who:** roles with Money.
- **Status:** `As built` (PERIOD, PERIOD-FY, PERIOD-CUSTOM).
- **Source:** #140, `www/js/modules/money.js` (step, periodLabel), `docs/calculations.md` PERIOD.

### B-CASH-091 Period not loaded
- **Behavior:** When the period starts before the bills loaded on this phone, the figures hide behind "Bills of Oct 2025 are not loaded on this device." and **Load older bills**; a failure says "Couldn't load older bills. Check the internet and try again."
- **Who:** roles with Money.
- **Status:** `As built`.
- **Source:** `www/js/modules/money.js` (renderNotLoaded, loadOlder).

### B-CASH-092 What Profit compares with
- **Behavior:** Profit's ▲▼ compare with a chosen period B; else the same period last year once last year has figures; else the previous period (the same days of last month for this month so far, "yesterday" for a day, "last week" for a week). A comparison period with no bill and no expense has no figures: no ▲▼ at all, never ₹0. Comparisons are on Profit only; Spending and Worth show none.
- **Who:** roles with Money.
- **Status:** `Decided` (D-050 CMP-BASE; D-049 CMP-EMPTY).
- **Source:** #622, #620, `www/js/modules/money.js` (baseline, figuresFor), `www/js/utils/business-metrics.js` (compareDelta, periodHasRecords).

### B-CASH-093 Compare & share
- **Behavior:** On a phone **Compare & share** opens a bar (closed at first): Choose dates…, **Compare with…** (a period B: last month, last year, a financial year or chosen days) and three icons: ＋ Save range (kept on the person's profile, at most 10, under "Saved ranges"; not for This week), and either **Month statement ›** / **Year statement ›** (owner, for a month or financial year, opening Statements) or **WhatsApp summary** and **Print summary** (while a period B is compared, and for managers), which send or print both periods' Sales, Purchases, Business expenses, Profit (earned) and Money in − out. The bar is hidden on Worth and on the labour day by day.
- **Who:** roles with Money; statements owner.
- **Status:** `Decided` (D-045; #140).
- **Source:** #140, #617, `www/js/modules/money.js` (statementDoc, shareSummary, printSummary), `www/js/ui/period-compare.js`.

## Money › Worth

### B-CASH-094 Net worth headline
- **Behavior:** **Net worth** = stock value + to receive + other money (bank, lent, owed and other amounts) + drawer cash − to pay (M15), each due counted once, with "▲ ₹5,000 since 1 Dec" under it (B-CASH-103). It is "—" until the stock value and the other money are known.
- **Who:** roles with Money and Stock ₹ value.
- **Status:** `Decided` (owner #39).
- **Source:** `www/js/utils/business-metrics.js` (netWorth), `www/js/modules/money-worth-accounts.js` (renderWorth).

### B-CASH-095 Worth rows
- **Behavior:** Rows in order: **Stock value** › (Stock), **To receive** › (Dues), **Cash in drawer** › (Today › Cash), **Other money** › (opens the list; reads "Bank / UPI" when every entry is a Bank, with UPI book, D-095) and **To pay** shown negative (−₹34,436) › (Dues).
- **Who:** roles with Money; Stock value with Stock ₹ value; Other money owner and managers.
- **Status:** `Decided` (D-050; wording D-095).
- **Source:** #622, `www/js/modules/money-worth-accounts.js` (renderWorth).

### B-CASH-096 Drawer cash in net worth
- **Behavior:** While today's drawer is open (and today's personal total is known), the owner and managers see **Cash in drawer** = expected cash now (C7) with "now · last count 9 Dec" under it. Otherwise it is the last count of the last 30 days ("Cash in drawer (last count)"). With no count in 30 days, while loading or when it couldn't load, it shows "—" with "not counted in the last 30 days" / "still loading" / "couldn't load", and a closed warning says "Net worth leaves out the drawer cash: …".
- **Who:** roles with Money; the open-drawer figure owner and managers (members get the last count).
- **Status:** `Decided` (D-042; #92).
- **Source:** #608, #613, `www/js/utils/business-metrics.js` (drawerTerm, DRAWER_MAX_AGE_DAYS), `www/js/modules/money.js` (drawerNow, openDrawerExpected).

### B-CASH-097 Bank balances private to owner and managers
- **Behavior:** Members never read bank balances: their net worth leaves the accounts out and the list's area says "Bank and other money: owner and managers only (not in this net worth)".
- **Who:** members.
- **Status:** `Decided` (#74).
- **Source:** `www/js/utils/role-access.js` (canReadWorthAccounts), `firestore.rules` (settings/accounts).

### B-CASH-098 Bank, lent, owed and other money
- **Behavior:** **Bank, lent, owed and other money**, a card open by default (closed by a tap; this phone remembers it, D-103) (ⓘ: the same on all phones, whole rupees; tap a name for its history; how a Bank, with UPI book works). An entry is a person, seen from the business, or a plain amount the business has. Each entry: icon, name, for a person "owes business ₹X" / "lent to business ₹X" / "settled", for a plain amount "as of 7 Dec" ("date not known" for old ones), and its balance (below 0 with −). **Add amount** opens a form: Name (1–40; hint "e.g. Ramesh, SBI, Gold"), Amount (whole rupees, 0 or more), **Owes business / Lent to business / Bank, savings, gold / Bank, with UPI** (D-104; entries saved before as "Have or lent" are people, "Owe" ones too), **Amount as of** (today by default, not after today), Save. Tapping an entry opens its history (B-CASH-122). The same name (any case) is the same entry: saving it again from **Add amount** opens that entry ("… is already in the list. Add to its history here.") and writes nothing; renaming onto another entry's name says "Another amount has this name."; at most 30 ("At most 30 amounts."). A save shows at once on this phone; a failure: "Amount not saved. Check the internet and try again." Empty: "Nothing added yet. Add bank balances, money lent or owed, and other money below."
- **Who:** owner and managers with Money.
- **Status:** `Decided` (#74; D-042 for "as of"; wording D-095, D-104; history and the card open D-103).
- **Source:** #74, #608, `www/js/modules/money-worth-accounts.js` (saveAccount, editAccount, removeAccount, applyAccountsBoxChoice), `www/js/utils/business-metrics.js` (accountEntry, MAX_WORTH_ACCOUNTS).

### B-CASH-099 Old balances nudge
- **Behavior:** An amount more than 7 days old, or with no date, gets one closed warning row above the list ("Amount is 12 days old", "2 amounts are old (oldest 12 days)"); opened: "Tap the amount to update it." (editors) or "Ask the owner to update it.". Saving it again with today's date (or Update amount) clears it. Bank books and a person's entries (lent or owed, D-103) are never nudged.
- **Who:** owner and managers with Money.
- **Status:** `Decided` (D-042 ACC-ASOF).
- **Source:** #608, `www/js/utils/business-metrics.js` (oldAccounts, ACCOUNT_OLD_DAYS).

### B-CASH-122 Other money: one entry per person, with its history
- **Behavior:** Tapping an entry that is not a Bank, with UPI book opens a sheet with its name and the balance large. **A person** (D-104): "owes business ₹X" (> 0) / "lent to business ₹X" (< 0) / "settled", and only two buttons, always the same: **Took** (they took money from the business; the line is +) and **Gave** (they gave money to the business; −), then **Edit** (✎ "Edit" / "बदलें", D-104 amendment: the entry's form with its name, Type and opening amount and day, the history kept; a new name moves it in one write that needs the internet; Bank, with UPI can't be chosen once there are lines; a person entry of Owes business shows "A bank, savings or gold amount? Pick Bank, savings, gold as its Type. The amount and its history stay."), then ⋯ with **Merge into…** and **Remove**. **A plain amount** (Bank, savings, gold): "as of <day>", **Update amount** (the amount now, without a sign; kept as an "Updated" line with the difference), **Edit** and the same ⋯. **A tap on a line** (the Opening too, D-104 amendment) opens the same small form with its amount (without a sign), date and note (none for the Opening): Save changes it in place (the line keeps its sign and id; the editor becomes "by"), written with an audit entry (Edit line (other money)), no reason asked; a line edit needs the internet and is refused ("Changed on another phone meanwhile…") when that line changed elsewhere; unchanged: "That is the amount already.". The 🗑 on a line still deletes it. The table Entry | ± | Balance is newest first: each line's label (**Took**, **Gave**, **Opening**, **Updated**, "From <old name>" for an opening merged in), note, date, "from <old name>" (another merged line), "by <name>" (who recorded it), its signed amount (+₹1,50,000 / −₹6,50,000) and the balance after it; lines saved before D-104 read as Took (lent, paid back: +) or Gave (got back, borrowed: −) by their sign, unchanged. The oldest row is **Opening** (the amount before D-103, on its "as of" day; shown while it is not 0 or there is no line). A button opens a small form: amount (whole rupees above 0), date (today; not after today: "Pick a day up to today."), note (optional, up to 60 characters), Save; the line counts at once on this phone (offline too) and is added on its own (two phones never drop each other's). Each line's 🗑 asks "Delete … ? The balance changes by it." and is written to the audit log (Delete line (other money)); no reason is asked (D-082, D-102). **Merge into…**: pick another entry, confirm "Move all of A's history into B? A will be removed. Net worth stays the same.": A's opening and lines move into B's history and A goes, in one write that needs the internet, logged as Merge amounts (other money); never automatic. **Remove** asks first: "Remove A and its history? Net worth changes by ₹X.". At most 100 lines an entry ("At most 100 lines in one amount.") and 30 entries. A line saved offline for an entry another phone removed meanwhile shows as **Lines without a name (merge them)**. Members see no sheet (they don't read other money).
- **Who:** viewing owner and managers with Money; lines, delete, rename, merge, remove the same.
- **Status:** `Decided` (D-103, D-104).
- **Source:** `www/js/modules/money-worth-accounts.js` (openAccount, startLine, saveLine, deleteLine, renameAccount, mergeAccount, confirmRemoveAccount), `www/js/utils/other-money.js`, `www/js/firebase/repos/worth-accounts.js` (addWorthLine, deleteWorthLine, moveWorthAccount), `firestore.rules` (worthAccountsWriteOk).

### B-CASH-100 Bank, with UPI: the running book
- **Behavior:** A **Bank, with UPI** account keeps a running balance: its opening balance on its day (saved for today = the balance at that moment; an earlier day = that day's closing), plus online sales and dues received, minus online purchases, dues paid, online expenses (business, personal, salaries, recurring bills) and every withdrawal since then. Cash never counts; Rentals are not in it. The row shows "UPI · from 1 Dec" and the balance ("—" while the bills since the opening load). A back-dated expense or withdrawal counts at the start of its day.
- **Who:** owner and managers with Money.
- **Status:** `Decided` (D-042, D-076).
- **Source:** #613, #635, `www/js/utils/business-metrics.js` (bankBook, bookBoundary), `www/js/modules/money-worth-accounts.js` (bookOf).

### B-CASH-101 Bank book sheet and Adjust balance
- **Behavior:** Tapping a book opens its name: the balance large, **Adjust balance** and **Edit** (editors), and a table Entry | ± | Balance, newest first, the opening last; each entry names the party or note and "8 Dec · Sale"; a bill row opens the bill. **Adjust balance** asks only a balance (may be below ₹0) and its day, which must come after the opening ("Pick a day after the opening balance."); it adds a dated "Balance adjusted" entry with the difference and never overwrites the opening. The last 24 adjustments are kept.
- **Who:** viewing owner and managers with Money; adjusting the same.
- **Status:** `Decided` (D-042).
- **Source:** #613, `www/js/modules/money-worth-accounts.js` (openBook, adjustBook, saveAdjustment), `www/js/utils/business-metrics.js` (bookAdjustment, MAX_BANK_ADJUSTMENTS).

### B-CASH-102 Online money goes to one book
- **Behavior:** With two or more Bank, with UPI accounts, online money goes to one only, so nothing counts twice: the one chosen, else the one opened first. A line **Online money goes to** [account] lets editors pick it (amber with "—" until one is chosen); the other books keep their opening and adjustments only.
- **Who:** owner and managers with Money.
- **Status:** `Decided` (D-073).
- **Source:** #635, `www/js/utils/business-metrics.js` (upiBook), `www/js/modules/money-worth-accounts.js` (setUpiAccount).

### B-CASH-103 Net worth since last month and over time
- **Behavior:** Under the headline: "▲ ₹5,000 since 1 Dec" (▼ when down, ＝ when the same) = net worth now − the net worth kept with last month's snapshot; when the drawer is not known now, both sides leave it out. **Net worth over time** is a line through each week's kept net worth (from the first save by D-121's app), each month's and today's; months before net worth was saved are a dashed **Net worth (estimated)** part (only with Profit and Personal expenses), shown once there are two points. It is Money's chart: range chips 3m · 6m · 1y · All (only those shorter than the data, 1y first), zoom and Reset, a tap shows the figures, legend chips hide a series (one stays), Open › opens that month in What changed it (B-CASH-123).
- **Who:** owner and managers who see the accounts and stock value.
- **Status:** `Decided` (D-042, D-050, D-076, D-121).
- **Source:** #613, #622, `www/js/utils/month-snapshots.js` (worthSince, worthSeries, keptWeeks), `www/js/utils/worth-trend.js`, `www/js/modules/money-worth-accounts.js`.

### B-CASH-123 What changed net worth
- **Behavior:** Under Net worth over time, **What changed it** (closed until tapped): a stacked bar a month (Profit, Personal, Withdrawals, Other money (took, gave), Other changes; the tooltip's Total is the month's change; Open › opens that month below), **Compare** (From and To months: the same lines for the span) and the months newest first, this month "so far". A month opens to: Net worth at start, + Profit, − Personal expenses, − Withdrawals, ± Other money (took, gave) (as net worth counts them: Took +, Gave −; the cash that went with them is in Other changes), ± Other changes (ⓘ: what the other lines don't explain), = Net worth at end; they add up exactly in whole rupees. A month whose start or end is estimated says "Estimated". For a month whose bills are loaded, Profit opens Money › Profit for that month with its working, Personal expenses and Withdrawals their sheet for that month; Other money (took, gave) opens the Other money list. Nothing is read or saved for it.
- **Who:** owner and managers with Money who see the bank balances, profit and personal expenses.
- **Status:** `Decided` (D-121).
- **Source:** `www/js/utils/worth-trend.js`, `www/js/modules/money-worth-accounts.js` (renderWorthWhy, worthOpen).

### B-CASH-104 Moving old phone accounts
- **Behavior:** Accounts saved only on one phone before the shared list don't count. While the shared list is empty, the owner sees "This phone has 2 accounts saved only here. Your other phones don't see them." with **Use this phone's accounts for all phones**; names differing only in case become one account; ones that can't be moved stay on the phone and the owner is told.
- **Who:** owner.
- **Status:** `As built` (#74).
- **Source:** `www/js/modules/money-worth-accounts.js` (useThisPhonesAccounts).

## Money › Profit

### B-CASH-105 Profit headline
- **Behavior:** **Profit (earned)** (मुनाफ़ा (कमाया)) = profit on goods − business expenses + labour cut from bills − dues written off ± payment differences (M6). It reads **Profit (earned, estimate)** while more than a little was sold beyond the recorded stock (more than ₹1,000 or 5% of the period's sales); then the ⓘ by the headline (no warning, D-099) starts with "3 items were sold beyond stock (Gehu, Chaval, Dal), so profit may be about ₹X too high.", how many kg, why the Stock check is off by another amount when it is, and **Fix on Stock ›** (Stock › Current stock, Needs attention open), then its usual takeaways. Under the headline: "▲ ₹42,000 (+15%) vs Nov" (green up, red down; no % across a sign change; nothing without a baseline). Tapping the figure opens (and closes) how profit is worked out right under it (B-CASH-108); after the note and the takeaways the ⓘ says "Profit counts all sales made, credit sales too…" and ends with **How profit is worked out ›**, which opens the same. When the Stock check is off too and the person may open it, the note has **Stock check ›** (Number checks, B-STK-112).
- **Who:** roles with Money and Profit.
- **Status:** `Decided` (D-038, D-048, D-049, D-050, D-099, D-096).
- **Source:** #612, #620, #622, `www/js/modules/money.js` (renderProfit, uncostedTipHtml, fixOnStock), `www/js/utils/finance-calc.js` (profitOf).

### B-CASH-106 Labour counts once in profit
- **Behavior:** Goods are costed at the bill line rate (before labour) and wages paid to labourers are a business expense, so the labour cut from the purchase bills is added back: profit's labour cost is paid − cut, counted once.
- **Who:** roles with Profit.
- **Status:** `Decided` (D-038).
- **Source:** #612, `www/js/utils/finance-calc.js` (profitOf), `docs/calculations.md` M6, M7.

### B-CASH-107 Profit rows
- **Behavior:** Under the headline, rows **Sales**, **Purchases** (after labour; ⓘ "Purchase bill totals, after the labour cut from them.") and **Business expenses**, each with its ▲▼ against the baseline: the % change, else the ₹ change when a % means nothing; green when better for the shop (expenses up is red, purchases neutral). Sales and Business expenses open their breakdown. Money in − out moved to In & out (B-CASH-121). Then **Profit by month** is the tab's only chart.
- **Who:** roles with Money.
- **Status:** `Decided` (D-050, D-096).
- **Source:** #622, `www/js/modules/money.js` (renderProfitRows), `www/js/modules/money-view.js` (deltaPillHtml).

### B-CASH-108 How profit is worked out (was "How we got here")
- **Behavior:** No card of its own (D-096): hidden until the profit headline (or **How profit is worked out ›** in its ⓘ) is tapped, then shown right under the headline, above the rows; a tap on the headline closes it. Without Profit (no headline to tap) it stays open with the rows that role may see. Rows: Sales ("N bills" and **Retail and wholesale split ›** to Insights › Items), − Cost of what was sold, = Profit on goods ("₹12 per ₹100 sold"), − Business expenses, + Labour cut from bills, − Dues written off, ± Payment differences (only when not ₹0), = Profit (or = Profit (estimate)). Each row (except payment differences) opens its breakdown.
- **Who:** roles with Money; cost, profit on goods and = Profit need Profit.
- **Status:** `Decided` (D-045, D-038, D-048, D-096).
- **Source:** #617, `www/templates/money.html` (moneyLadder), `www/js/modules/money.js` (showBlock).

### B-CASH-109 Money in and out
- **Behavior:** On **In & out** (D-096; was a closed card on Profit), hidden until the Money in − out headline (or **Money in and out ›** in its ⓘ) is tapped: **Money in** (cash X · online Y; received at the sale + dues received), **Money out** (paid at the purchase + dues paid + all expenses, business and personal, by their mode) and **Cash drawer** (ⓘ "Open, add and close the cash in Today › Cash") with **Open ›**, then **= Money in − out** (opens its breakdown). The chart **Money in and out by day** (on In & out, under the headline) has **Out | In** (Out first; the choice kept for the visit): a bar a day (a week beyond 90 days), cash and online stacked, total in the tooltip, **Open ›** opens Money for that day. Withdrawals are not in it.
- **Who:** roles with Money.
- **Status:** `Decided` (D-045, D-050, D-065, D-096).
- **Source:** #617, #622, #637, `www/js/modules/money.js` (renderInOut, setView).

### B-CASH-110 Profit by month (Profit) and Sales & purchases (In & out)
- **Behavior:** **Profit by month** on Profit (a bar a month, a loss below ₹0 in red, last year's month beside it) and **Sales & purchases** on In & out, last (a pair a month; zoomed into the period, a day each). A chart's title names the bars drawn: "… by month", "… by day" zoomed into the period, "… by week" beyond 90 days (also Money in and out by day and Spending by month); under month bars the axis shows month names, never weekly dates. Each has range chips 3m · 6m · 1y · All (1y first), zoom, Reset, tooltip with **Open ›** and series chips (tap to hide or show; one always stays; kept for the visit). Months come from the loaded bills and the month snapshots (two years back), starting at the first month with a figure. A month whose snapshot is stale or from an older calculation has no bar.
- **Who:** roles with Money; Profit by month needs Profit.
- **Status:** `Decided` (D-065, D-050, D-096).
- **Source:** #637, `www/js/modules/money.js` (renderTrendCharts, chart), `www/js/ui/time-chart.js` (syncTitle, barGran), `www/js/utils/chart-window.js` (timeTicks).

### B-CASH-111 Build / Rebuild month history
- **Behavior:** Under Profit by month and under Sales & purchases (the same prompt in both tabs), when older months are missing or stale: an ⓘ and **Build month history** (reads every bill once and saves one summary per month; "Month history saved for N months"). When months were saved by an older calculation the owner instead sees **Rebuild history ›** (ⓘ says why), which also rebuilds the rate history's carried-over month. While running the button says "Building…".
- **Who:** owner and managers whose phone has the personal rows; Rebuild owner only.
- **Status:** `Decided` (D-076).
- **Source:** #635, `www/js/modules/money-month-snapshots.js` (buildHistory, rebuildStale).

### B-CASH-112 Stock check
- **Behavior:** `Removed` from Money (D-096): it is in Settings › Number checks (B-STK-112), with the same rows and note ("see ⓘ by Profit" when the Profit ⓘ explains the gap). Was: closed by default: Stock at the start, + Purchases (at line rate), − Cost of what was sold, ± Stock corrections, = Stock at the end, each opening its breakdown; then "✓ Stock adds up", or the gap: "Off by ₹X: goods sold beyond stock (see ⓘ by Profit)." when the Profit ⓘ explains it (D-099), else "Stock doesn't add up by ₹X: …" (more than ₹1). Then **Purchases** (after labour; ⓘ "Purchase bill totals, after the labour cut from them.").
- **Who:** roles with Money and Stock ₹ value.
- **Status:** `Removed` (D-096).
- **Source:** `www/js/modules/money.js` (stockCheckHtml, stockNoteHtml, used by Number checks).

## Money › In & out

### B-CASH-121 In & out tab
- **Behavior:** Fourth Money tab **In & out** (आया-गया), with the same period row as Profit and Spending. Headline **Money in − out** (M14; "cash + bank" under it), its ▲▼ line against Profit's baseline (CMP-BASE), and an ⓘ (money actually received − actually paid, cash and online; withdrawals not in it; Profit (earned) is different) ending with **Money in and out ›**. A tap on the figure opens Money in and out under it (B-CASH-109). Then **Money in and out by day** (Out | In) and **Sales & purchases** with Build month history (B-CASH-110, B-CASH-111). No extra permission beyond Money.
- **Who:** roles with Money.
- **Status:** `Decided` (D-096).
- **Source:** `www/templates/money.html` (moneyInOut), `www/js/modules/money.js` (renderInOut).

## Money › Spending

### B-CASH-113 Spending headline and categories
- **Behavior:** **Business expenses** headline (tap: its breakdown; ⓘ with the takeaways, among them "Business expenses were ₹12 for every ₹100 of sales, more than ₹10." only above ₹10). Then **By category**: a table Category | Amount | %, biggest first; the category is the expense's type as typed ("No type" for untagged, "Other", Bills and Salaries in the app's language); tapping a row opens only that category's expenses. Empty: "No business expenses in this period." There is no Labour row and no comparison.
- **Who:** roles with Money.
- **Status:** `Decided` (D-050 FB-CAT; D-038 no Labour row).
- **Source:** #622, `www/js/modules/money.js` (renderSpending, openCategory), `www/js/utils/business-metrics.js` (expenseCategories).

### B-CASH-114 Spending by month
- **Behavior:** A stacked bar a month (a day each when zoomed into the period): the 5 biggest categories, Other, Labour (labour wage types), Crew pay (Salaries) and, for those who see them, Personal and Withdrawals (outlined, not in the tooltip's total). A month's business parts add up to its By category table; **Open ›** opens that month here. Chips 3m · 6m · 1y · All.
- **Who:** roles with Money; Personal and Withdrawals series need "See everyone's personal expenses".
- **Status:** `Decided` (D-065).
- **Source:** #637, `www/js/utils/spending-chart.js` (spendingSplit), `www/js/modules/money.js` (renderSpendChart).

### B-CASH-115 Personal expenses and Kept in business
- **Behavior:** **Personal expenses** (M8) and **Kept in business** = profit − personal − withdrawals (M10), each opening its breakdown.
- **Who:** "See everyone's personal expenses"; Kept in business also Profit.
- **Status:** `As built`.
- **Source:** `www/templates/money.html`, `docs/calculations.md` M8, M10.

### B-CASH-116 Withdrawals
- **Behavior:** **Withdrawals** on their own: **Record withdrawal** toggles a form: Amount (whole rupees), **Who took it?** (suggests earlier names), Purpose, Date (today, not after today), **Save withdrawal**. Errors: "Please enter a valid amount", "Please enter who withdrew the money", "Please select a date", "A withdrawal can't be dated in the future". It saves at once (also offline: "Saved on this phone, will sync"; else "Withdrawal recorded successfully"). **Total taken out** and the list ("Ramesh · Personal use", date, amount; empty "No withdrawals in this period."). A withdrawal saved with no purpose shows "Personal use" in the app language. Withdrawals come from the bank (the bank book), never the drawer, and are not spending or money out.
- **Who:** roles that see the block ("See everyone's personal expenses"); the rules let a role with Money record one.
- **Status:** `Decided` (D-042, D-073, D-050).
- **Source:** `www/js/modules/money-withdrawals.js`, `www/templates/money.html`.

## Money › Labour day by day

### B-CASH-117 Labour day by day
- **Behavior:** Opened from Today › Labour › History (no tab): a bar "‹ Labour", totals **Deducted · Estimated pay · Paid** for Money's period, **Balance** +₹X (amber, still owed to labour) / −₹Y (green, paid extra) / ₹0 (within 50 paise), an ⓘ with the notes, and a table Date | Deducted | Est. pay | Paid | ± (Est. pay − Paid, signed), one row per day with purchases or labour payments, newest first. Each day's figures equal that day's Today › Labour card. Tap a day: its totals and balance, **Bills** (customer with bill no., packets, deducted) and **Paid to labourers** (type, remarks, amount). Empty: "No purchases or labour payments in this period". Nothing is stored.
- **Who:** owner and managers who see Money.
- **Status:** `Decided` (D-045; owner 23 Nov 2026 numbers only).
- **Source:** #551, #555, `www/js/modules/money-labour.js`, `www/js/utils/calc/labour-days.js` (labourDays, labourBalance).

## Money: breakdowns, checks, snapshots

### B-CASH-118 Breakdown sheet
- **Behavior:** Tapping a Money figure opens a sheet with the period, its formula (each term opens its own breakdown, Back returns) and the rows behind it: **Search bill no, name, item…**, **Group** (No groups, By item, By party, By day, By part of the sum), **Sort** (Biggest first by default, Newest first, Oldest first), 50 rows at a time with "Show N more", and a count line "Total of 168 lines in 136 bills" when every row is a bill line, else "Total of N entries". Esc closes it.
- **Who:** roles with Money.
- **Status:** `As built` (#215, FB-COUNT).
- **Source:** #215, `www/js/ui/finance-breakdown-sheet.js`, `www/js/utils/finance-breakdown.js` (CARDS, PAGE_SIZE).

### B-CASH-119 Check line
- **Behavior:** `Removed` (D-096): Money has no check line; Number checks keeps its own status. Was: at the bottom of Money: "✓ Numbers match Dues, the cash drawer and Stock" or "⚠ Some numbers don't add up. Open Number checks" (opens Diagnostics), the same answer as Number checks with the same ₹1 allowance, plus items adding up to sales.
- **Who:** roles with Money.
- **Status:** `Removed` (D-096).
- **Source:** `www/js/modules/money.js`.

### B-CASH-120 Doubtful rate notice
- **Behavior:** A loaded bill with a line 5× or ⅕ of the item's usual rate shows a notice with **Open bill** on Profit (any bill type the role may see) and Worth (purchases).
- **Who:** roles with Money.
- **Status:** `As built` (BF-USUAL).
- **Source:** `www/js/ui/doubtful-rates.js`, `www/js/modules/money.js`, `www/js/modules/money-worth-accounts.js`.

### B-CASH-121 Month snapshots
- **Behavior:** Money's month history (Profit by month, Spending by month, net worth over time and "since") comes from monthly summaries kept for the shop, two years back. An owner's or manager's phone updates this month and last month at most every 6 hours, and only when it has every expense and server-confirmed bills; net worth is stored only when every part (drawer included) is known, and a finished month keeps its last net worth. A change to an older month marks it out of date until it is rebuilt (B-CASH-111). Members' phones neither read nor update them.
- **Who:** owner and managers.
- **Status:** `Decided` (D-042, D-076).
- **Source:** `www/js/modules/money-month-snapshots.js` (loadSnapshots, rollNow, keepWorth, writesSnapshots).
