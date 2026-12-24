# History, Insights, Ask and attention

> Part of the [behavior spec](README.md). Describes main as of 59933181 (10 Dec 2026).

## History: tabs, search row and filters

### B-INS-001 Who can open History
- **Behavior:** History is in the tab bar / More for every role; Roles & access cannot turn it off. What a person sees inside it is narrowed by their role (wholesale bills, "days back", rates; see below).
- **Who:** everyone signed in.
- **Status:** `Decided` (D-079, D-060).
- **Source:** `#650`, `#636`, `docs/role-permissions.md` (Billing, Today, History, Items & rates, Settings always on).

### B-INS-002 Two tabs: Purchase | Sale
- **Behavior:** The page has two tabs, **Purchase** and **Sale** (खरीद | बिक्री). Sale lists retail and wholesale bills together. There is no Wholesale tab. The default tab on a new device is Purchase.
- **Who:** everyone signed in.
- **Status:** `Decided` (owner, 2026-12-04 "no Wholesale tab", docs/pages/history.md).
- **Source:** commit 91819788, `www/templates/history.html`, `www/js/utils/history-filters.js` (`DEFAULT_HISTORY_FILTER`, `normalizeHistoryTab`).

### B-INS-003 Wholesale bills only for a role that may open Wholesale
- **Behavior:** On Sale, wholesale bills are included only when the role may open the Wholesale page. A role without it sees retail bills only on Sale, gets no **Type** filter, and the totals cover retail only.
- **Who:** roles without Wholesale access.
- **Status:** `Decided` (V2 O-9, D-079).
- **Source:** `www/js/modules/history.js` (`canSeeWholesale`, `renderHistory`), test `history-page.test.js` "a member without Wholesale sees retail bills only in Sale".

### B-INS-004 The role's "days back" limit
- **Behavior:** Bills older than the role's History "days back" (`historyDays`, 0 = all, default 0 for manager and member) are never listed, never counted in the totals, and their months are never loaded, even for a custom range that asks for them (the range is loaded from the cutoff at the earliest).
- **Who:** roles with `historyDays` > 0; the owner has no limit.
- **Status:** `Decided` (role-permissions, #154 per-role control).
- **Source:** `www/js/utils/role-access.js` (`historyCutoff`), `history.js` (`renderHistory`, `confirmOlderLoad`).

### B-INS-005 One control row
- **Behavior:** Under the tabs is one row: a full-width search box (placeholder "Search", clear ✕ when it has text), an ⓘ that says "Finds bills by bill number, party or item.", the **Table view** icon button, the **Filters** icon button and, for the owner only, the **Print or share** icon (last).
- **Who:** everyone; Print or share only the owner.
- **Status:** `Decided` (owner, 2026-12-04 "search and filters"; D-044 for Print or share).
- **Source:** commit 91819788, `#616`, `www/templates/history.html`.

### B-INS-006 Search: bill number, party or item, in both languages
- **Behavior:** Search is case-insensitive and matches as you type. It finds a bill by its bill number (or the first 8 characters of its id when it has no number), its party name, or any line's item. An item line matches by its stored name and by the catalogue item's current English name, Hindi name and aliases (looked up by item id; a line without id by its stored name). Spaces are collapsed and the nukta is ignored (ज़ = ज), so "चावल", "chaval" and "Chaval" find the same bills in either app language, and a renamed item is found by its new and old names.
- **Who:** everyone signed in.
- **Status:** `Decided` (owner, 2026-12-04 "items found in both languages").
- **Source:** commit 66171e7e, `www/js/utils/history-filters.js` (`matchesHistorySearch`, `itemSearchIndex`, `normalizeItemSearch`).

### B-INS-007 Filters panel
- **Behavior:** The Filters button (`aria-expanded`) opens a panel under the row with: **Date** (All dates, Today, Yesterday, This week, This month, Last month, Custom); on Sale, for a role with Wholesale, **Type** (All · Retail · Wholesale); and the switch **Show deleted bills (N)**, shown only when the current list has deleted bills. A badge on the button counts the filters not at their default: a period other than All dates, a Type other than All, and deleted bills shown.
- **Who:** everyone; Type only for roles with Wholesale.
- **Status:** `Decided` (owner, 2026-12-04; D-082 for the "deleted" wording).
- **Source:** `history.js` (`syncFilterBadge`, `syncFilterUi`), `history-filters.js` (`historyFilterCount`).

### B-INS-008 Sale Type filter
- **Behavior:** Type = Retail lists only retail bills, Wholesale only wholesale bills; the summary line and group totals follow it. With Type All each Sale row (and the table's Type column) carries a **Retail** / **Wholesale** tag; with Retail or Wholesale rows carry no tag and the table has no Type column. On Purchase there is no Type.
- **Who:** roles with Wholesale.
- **Status:** `Decided` (owner, 2026-12-04).
- **Source:** `history.js` (`setSaleKind`, `buildHistoryCard`, `renderHistoryTable`), test "Type = Wholesale lists only wholesale bills (no type tag)".

### B-INS-009 What is remembered, and where
- **Behavior:** The tab and the Sale Type are remembered on the device (survive a restart). The Date choice and custom dates are remembered for the browser session only. Cards / Table view is remembered on the device. The search text, the deleted-bills switch and the old-app dues toggle are not remembered (off on each start). An old remembered "Wholesale" tab or old saved filter opens Sale with Type Wholesale; old "retail" opens Sale and "all" opens Purchase.
- **Who:** everyone, per device.
- **Status:** `Decided` (owner, 2026-12-04; #160).
- **Source:** `history-filters.js` (`HISTORY_TAB_KEY`, `HISTORY_KIND_KEY`, `HISTORY_FILTER_KEY`, `HISTORY_VIEW_KEY`, `normalizeHistoryFilter`), `history.js` (`getFilter`, `setFilter`).

### B-INS-010 Links that open History for one visit
- **Behavior:** The Wholesale page's **Wholesale bills** link opens Sale with Type Wholesale for that visit only; Today's "Today's bills" row opens History on Today for that visit only. The next plain visit (tab bar or menu) is back on the tab, Type and dates the person picked. Tapping a tab during such a visit starts from the person's own Type.
- **Who:** everyone.
- **Status:** `As built` (NEW-01, UX audit).
- **Source:** commit f463b4f9, `history.js` (`open`, `filterHistory`, `homeTab`, `homeDates`), test "NEW-01: Wholesale bills shows Sale with Type = Wholesale for that visit only".

### B-INS-011 Date presets
- **Behavior:** All dates = no date limit. Today / Yesterday = local (IST) calendar day. This week = Monday 00:00 to the end of today. This month / Last month = calendar months. Ranges are half-open local days. A bill with no readable date shows only under All dates.
- **Who:** everyone.
- **Status:** `As built` (#160).
- **Source:** `history-filters.js` (`resolveHistoryRange`, `isBillInRange`).

### B-INS-012 Custom range: only Apply applies
- **Behavior:** Choosing Custom shows From and To date boxes (minimum 1 Jan 2020) and **Apply**; when no dates were set both start as today. Typing in the boxes changes nothing; only Apply checks and applies them. Either side may be empty (open-ended); reversed dates are swapped. Errors under the boxes: "Pick a From or To date" (both empty), "Enter a valid date", "Dates before 2020 are not allowed", "Date is in the future" (after tomorrow). Nothing is saved or loaded unless it passes.
- **Who:** everyone.
- **Status:** `As built` (#199 review, quota guard).
- **Source:** `history.js` (`setDatePreset`, `applyCustomRange`, `showRangeHint`), `history-filters.js` (`validateCustomRange`, `MIN_HISTORY_DATE`), test "the date inputs have no change/input handler: only Apply applies".

### B-INS-013 Loading older bills for a date range
- **Behavior:** The phone holds bills from the 1st of the previous month (plus older bills that still have a due). A range that starts before that loads the missing months on demand: the list is blurred under "Loading older bills…"; on failure the notice says "Couldn't load older bills. Showing bills since {date}." with **Retry**. When more than 3 months older than the loaded window would be read, the app first asks "This will load {months} months of older bills and use more data. Continue?" (**Load bills**); declining loads and saves nothing. A wide range restored from the session waits for "Load older" plus the confirm. A To-only range before the window shows "Bills before {date} aren't loaded." with **Load older** (loads back to the To month, confirming if wide, or one more month).
- **Who:** everyone (within their days back).
- **Status:** `Decided` (#199 quota guard, D-016 read budget).
- **Source:** `history.js` (`renderHistory`, `confirmOlderLoad`, `renderRangeGap`, `loadRangeGap`), `history-filters.js` (`WIDE_LOAD_MONTHS = 3`), `utils/history-window.js` (`applyRangeState`).

### B-INS-014 "All dates" says how far back the phone has bills
- **Behavior:** While not every bill is on the phone, the "All dates" option reads "Since {date}" (e.g. "Since 1 Nov 2026"); once everything is loaded it reads "All dates".
- **Who:** everyone.
- **Status:** `As built` (U-92).
- **Source:** `utils/history-window.js` (`syncAllDatesLabel`).

## History: the list

### B-INS-015 Newest first
- **Behavior:** Bills are sorted by their date (bill `timestamp`, else `date`, else `createdAt`) newest first; a bill with no readable date sorts last.
- **Who:** everyone.
- **Status:** `As built`.
- **Source:** `history-filters.js` (`filterHistoryBills`, `billDateOf`).

### B-INS-016 Summary line (H-TOTAL)
- **Behavior:** Under the row: "12 bills · ₹4,500 · Due ₹300". The ₹ total is Σ bill totals of the counted bills listed (deleted bills and old-app carried dues are never in it); bills with no stored amount are left out and named: "₹4,500 (2 without an amount)". "Due …" shows only when > 0. When the period is not All dates, the period leads: "1 Oct 2026 – 22 Oct 2026 · 12 bills · ₹4,500". The bill count includes deleted / old-app rows while their toggle shows them. An empty list with no search shows no line; a search with no match shows "0 bills".
- **Who:** everyone.
- **Status:** `Decided` (owner, 2026-12-04; H-TOTAL).
- **Source:** `history.js` (`updateRangeLabel`), `history-filters.js` (`historyListTotal`, `formatHistoryRange`).

### B-INS-017 Date groups
- **Behavior:** Both views group bills under headers, newest first: **Today**, **Yesterday**, **This week** (from Monday, without today and yesterday), **This month** (without this week), then each earlier month of this year ("Nov 2026") and each earlier year ("2025"); a bill with no date is under **Date?**. Empty groups are not shown. Each header gives the group's count, ₹ total and due ("Today 3 bills · ₹1,200 · Due ₹200", due only when > 0), worked out on the whole group even before Show more reveals all of it. In the table a group is a header row across all columns.
- **Who:** everyone.
- **Status:** `Decided` (owner, 2026-12-04 "grouping would have helped").
- **Source:** commit 9270b150, `history-filters.js` (`historyGrouper`, `historyGroupTotals`), `history.js` (`appendGroupedCards`, `groupHead`).

### B-INS-018 Show more (50 at a time)
- **Behavior:** Only the first 50 bills of the filtered list are drawn; a **Show more (N more)** button adds the next 50, and it also triggers by itself when it scrolls within 300 px of the screen. A group carried on by Show more gets no second header. A live update keeps how many are shown; a new tab, Type, period, search, view or toggle starts over at 50.
- **Who:** everyone.
- **Status:** `As built` (#24).
- **Source:** `history.js` (`PAGE_SIZE`, `showMoreHistory`, `renderShowMore`).

### B-INS-019 Infinite scroll loads one older month
- **Behavior:** Under All dates, with no search, once every loaded bill is on screen, scrolling to the end loads one older month of history ("Loading older bills…"). It loads automatically at most once per scroll to the bottom; if the list didn't grow it shows a **Load older bills** button. When nothing older exists it says "No older bills". A failure shows "Couldn't load older bills." and a **Retry** button. It is off for any other date range and while searching.
- **Who:** everyone.
- **Status:** `As built`.
- **Source:** `www/js/ui/infinite-scroll.js` (`attachOlderHistoryScroll`, `maxAutoLoads: 1`), `history.js` (`updateOlderHistoryUi`).

### B-INS-020 Search older bills
- **Behavior:** While a search is typed, under All dates, and not every bill is on the phone, a footer says "Showing matches from bills since {date}." with **Search older bills**; tapping it loads the full history (button reads "Searching older bills…") and re-runs the search. On failure: toast "Couldn't load older bills".
- **Who:** everyone.
- **Status:** `As built`.
- **Source:** `history.js` (`updateOlderHistoryUi`, `searchOlderBills`).

### B-INS-021 Older bills are not live
- **Behavior:** When bills older than the live window are on screen, a hint says "Bills older than {date} aren't updated live. Refresh to see recent changes." with **Refresh** ("Refreshing…"; on failure "Couldn't refresh older bills (no connection?)." and Retry). It is hidden when no such bill is shown.
- **Who:** everyone.
- **Status:** `As built` (#132).
- **Source:** `utils/history-window.js` (`renderStaleHistoryHint`).

### B-INS-022 Empty list messages
- **Behavior:** Search with no match: "No results found for "{term}"" with **Clear search**. A range not loaded: "Bills before {date} aren't loaded — tap "Load older"". A date range with none: "No purchase bills / sale bills / wholesale bills in this period". All dates with a partial window: "No … since {date}". Everything loaded and none: "No … yet".
- **Who:** everyone.
- **Status:** `As built` (U-92).
- **Source:** `history.js` (`emptyMessage`).

### B-INS-023 Bill row
- **Behavior:** A row shows the kind's colour dot and #bill number (never wraps), the party (bold, or "—"), the amount, the date (with "Date?" when unreadable) and "• {who saved it}", the items, and chips: Retail/Wholesale tag (Type All), "Old app", the sync state, "Deleted" with its reason, the print status from this phone ("Printed", "Print failed", "May have printed", "Printed by hand") and payment chips "Online ₹…", "Cash ₹…", "Due ₹…". The Due tag is amber, orange-amber after 30 days and red after 90. A bill with no stored total shows "—", not ₹0. Tapping anywhere on the row opens the bill.
- **Who:** everyone.
- **Status:** `Decided` (#80, U-73, NEW-14, D-077).
- **Source:** `www/js/ui/bill-row.js` (`buildBillRow`), test "the Due tag is amber…", "the whole row opens the bill".

### B-INS-024 Item names follow the language
- **Behavior:** A line's item name in rows, the table and the bill details is the catalogue item's name in the language item names are shown in (Hindi name for a line stored in English when Hindi is chosen), found by the line's item id.
- **Who:** everyone.
- **Status:** `As built` (F58).
- **Source:** `history.js` (`lineName`), test "History item names in the app language (by itemId)".

### B-INS-025 Table view
- **Behavior:** The **Table view** icon button (pressed state while the table shows) switches cards ⇄ table on every screen size and is remembered on the device. On a phone the table keeps every column, scrolls sideways in its panel, and keeps the bill number fixed on the left. Same filters, groups, Show more and toggles as the cards.
- **Who:** everyone.
- **Status:** `Decided` (owner, 2026-12-04 "why we removed tableview?").
- **Source:** commit 9270b150, `history.js` (`toggleView`, `renderHistoryTable`), `bill-row.js` (`billTableHtml`).

### B-INS-026 Old-app carried dues
- **Behavior:** Opening dues carried over from the old app are hidden. When the current tab, dates and search match some, a toggle **Show dues carried from old app (N)** / **Hide …** shows them as a separate group "Dues carried from the old app" with an "Old app" chip. They never count in the totals. The toggle is per tab and off on each start.
- **Who:** everyone.
- **Status:** `Decided` (D-006).
- **Source:** `history.js` (`toggleOpenings`), `bill-row.js` (`addOpeningToggle`, `buildOpeningGroup`).

### B-INS-027 Deleted bills view
- **Behavior:** Deleted (voided) bills are hidden. **Show deleted bills (N)** in Filters (only when N > 0) shows them as a group "Deleted bills (not counted anywhere)", greyed, with the **Deleted** chip and reason. They never count in any total. The switch is per tab, off on each start.
- **Who:** everyone signed in who may see the bills.
- **Status:** `Decided` (#75, D-017, D-082).
- **Source:** `history.js` (`toggleVoided`, `billPool`), test `history-void.test.js` "hidden by default behind the "Show deleted bills (N)" switch".

### B-INS-028 SAMPLE bills are listed
- **Behavior:** Demo bills (`sample: true`, numbers like `R20261204-S01`) are listed in History like any bill.
- **Who:** everyone.
- **Status:** `Decided` (D-049).
- **Source:** `docs/calculations.md` SAMPLE; `history.js` uses `isActiveBill`, not `countsInFigures`.

### B-INS-029 Live updates
- **Behavior:** A bill saved, edited, paid or deleted on any phone redraws History when the data changes; a change of print status redraws only an open History.
- **Who:** everyone.
- **Status:** `As built`.
- **Source:** `history.js` (`on(REFRESH.history)`, `on(PRINT_STATUS_CHANGED)`).

## History: Print or share (day book)

### B-INS-030 Day book of the days shown
- **Behavior:** The owner's **Print or share** menu is headed "Day book · {day}" or "Day book · {first} – {last}" and offers **WhatsApp**, **Print / PDF** and **CSV**. It covers the days of the current date filter, never past today; All dates (or a range without a start) is one day: today, or the range's last day. The document is the Statements day book (every bill, expense, withdrawal and payment). The menu is hidden for everyone else.
- **Who:** owner only.
- **Status:** `Decided` (D-044).
- **Source:** `#616`, `history.js` (`syncExportMenu`, `exportDayBook`), `history-filters.js` (`dayBookSpan`).

## History: opening a bill

### B-INS-031 Bill details sheet
- **Behavior:** A tap opens a sheet titled "Bill #{number}" with the party under it (once). It shows the total large, "Paid ₹… · Due ₹…" when either is > 0, the date (with "Date?" when unreadable), the bill's note as a plain "Comments" row, the **Weight breakdown** for lines with 2+ packets ("{n} packets, {kg}kg"), the lines table (Item · Rate (₹) · Qty (kg) · Total (₹)), Total packets, then Purchase total, Labour (when > 0) and Total payable for a purchase, or Sale total for a sale.
- **Who:** everyone who can see the bill.
- **Status:** `As built` (NEW-13, F53).
- **Source:** `history.js` (`viewBill`), `ui/bill-status.js` (`billNoteHtml`, `setBillDetailsTitle`).

### B-INS-032 Rates hidden per role
- **Behavior:** For a bill kind whose rates the role may not see, the details show item and kg only (no Rate or Total columns), and **Reprint** and **Share** are hidden; a tap that still reaches them says "Not allowed: some rates are hidden for your role."
- **Who:** roles without that kind's rates.
- **Status:** `Decided` (D-079).
- **Source:** `history.js` (`viewBill` `showRates`, `ratesHidden`).

### B-INS-033 Payment details
- **Behavior:** "Payment details" lists Online and Cash paid at save (labelled "Online at save" / "Cash at save" when later payments or write-offs exist), **Paid later** with "cash ₹… · online ₹…", **Written off**, and **Due** (a toned tag when the due is over 30 / 90 days old). They add up to the total. A wholesale bill also lists each later payment ("Payment history": date, by whom, "written off" with reason). A deleted bill still shows what was paid at save (it may need refunding) and no due.
- **Who:** everyone who can see the bill.
- **Status:** `As built` (T18, F14).
- **Source:** `history.js` (`viewBill`), `utils/due-payments.js` (`paymentBreakdown`).

### B-INS-034 Edits record
- **Behavior:** An edited bill shows "Edited N× · View changes". The changes are read from the server only when tapped (once per bill), then **Hide changes** folds them. Each shows who and when, "Reason: …" and what changed (party, total, labour, cash, online, due, date, lines added/removed/changed). Loading: "Loading changes…"; failure: "Couldn't load the changes. Check the internet and try again."; none: "No changes recorded." A never-edited bill shows nothing.
- **Who:** everyone who can see the bill.
- **Status:** `Decided` (#121, D-017).
- **Source:** `history.js` (`showEdits`), `ui/bill-status.js` (`editsRowHtml`, `renderEditsList`).

### B-INS-035 Record details
- **Behavior:** A folded section "Details: bill no., who saved it, times" holds Bill no, Created by, "Entered on the phone" and "Saved on the server" times, a note when the two are far apart ("this phone's clock was wrong, or the bill was saved offline and sent later"), and the **Trace id** (kind letter + document id, no name or amount) with **Copy** (toast "✓ Trace id … copied"; without a clipboard it is shown in a dialog).
- **Who:** everyone who can see the bill.
- **Status:** `As built` (#115, #119).
- **Source:** `history.js` (`billTimesHtml`, `copyTraceId`).

### B-INS-036 Print status on the bill
- **Behavior:** For a counted bill the sheet ends with this phone's print line ("Printed on this phone, {time}", "Print failed, {time}: …", "May have printed, {time}: check the paper before printing again", "Marked printed by hand, {time}", or "Not printed from this phone"). After a failed or uncertain print there is **Print again** (no COPY mark); until printed there is **Mark printed by hand** (toast "Marked as printed").
- **Who:** everyone; Print again only with the kind's rates.
- **Status:** `As built` (#132).
- **Source:** `history.js` (`renderPrintStatus`, `retryPrint`, `markPrintedByHand`).

### B-INS-037 Reprint and Share
- **Behavior:** **Reprint** prints a copy with the bill's own date and a "COPY / प्रति" mark through the normal print path (works offline from cached bills; never changes the bill). **Share** sends the receipt picture to WhatsApp; holding it shares the text instead. Both are hidden for a deleted bill.
- **Who:** everyone who sees the kind's rates.
- **Status:** `As built`.
- **Source:** `history.js` (`reprintBill`, `shareBill`), `www/templates/modals.html`.

### B-INS-038 Which action buttons show
- **Behavior:** **Edit**: owner any counted bill; manager any bill and a member only their own, inside the role's edit window (`editDays`, default 2). **Delete**: owner any counted bill; anyone else only their own bill inside the window. **Delete permanently**: owner, only on a deleted bill. Past the window the Edit (manager / own bill) and Delete (own bill) buttons stay visible but greyed "🔒 Edit window closed"; a tap only explains. With `editDays` 0 they are hidden. A non-owner viewing a counted bill past the window also sees the note "Bills can be changed or deleted only for {days} days after saving. Ask the owner."
- **Who:** as stated.
- **Status:** `Decided` (#87, #124, D-017).
- **Source:** `ui/bill-status.js` (`setBillActions`), `utils/role-access.js` (`canEditBillWith`, `canVoidBillWith`, `canDeleteBillWith`, `withinBillEditWindow`).

### B-INS-039 Edit from History
- **Behavior:** **Edit** opens the bill in Billing (a wholesale bill on the Wholesale page, with **Cancel edit**). The help page says it first re-reads the bill from the server and asks before loading a newer copy. (Edit flow itself: see the Billing area.)
- **Who:** per B-INS-038.
- **Status:** `As built`.
- **Source:** `www/js/main.js` (`editBillDetails` → `BillingManager.editBill`), `docs/pages/history.md`.

### B-INS-040 Delete a bill (soft delete)
See B-BILL-105 (the confirm and its optional reason) and B-BILL-106 (what a delete does). Who may delete: B-INS-038.

### B-INS-041 Delete refusals
- **Behavior:** A bill with payments recorded after it was saved can't be deleted: "This bill has payments recorded after it was saved, so it can't be deleted: that money is already in the cash book. Ask the owner." (for everyone, the owner too). Offline: "Deleting a bill needs the internet." Already deleted: "This bill is already deleted." Someone else's bill: "Only the person who created this bill or an owner can delete it". Own bill past the window: the edit-window message. A wrong phone clock: the clock message. Other failures: "Couldn't delete the bill. Try again."
- **Who:** everyone.
- **Status:** `As built` (#75).
- **Source:** `history.js` (`confirmVoidBill`, `voidBill`), `utils/bill-edits.js` (`voidBlocker`).

### B-INS-042 Deleted bill details
See B-BILL-108.

### B-INS-043 Delete permanently
See B-BILL-109.

### B-INS-044 A non-owner's delete is reported to the owner
See B-BILL-110.

## Insights: page and period

### B-INS-045 Insights is for looking things up
- **Behavior:** Insights (कारोबार) has two tabs, **Items** (first, default) and **Parties**, under one period row. A row tap opens the item's or the party's page, with ‹ Back and the name as the title (tabs hidden there). Actions live on Today › Needs attention, documents in Statements. There are no takeaway sentences, To do, Seasons, Rate trends or Product traffic tabs.
- **Who:** roles with the Insights switch (`analytics`; owner and manager on by default).
- **Status:** `Decided` (D-052).
- **Source:** `#624`, `www/templates/insights.html`, `www/js/modules/insights.js`.

### B-INS-046 Old links
- **Behavior:** Old routes To do and Seasons open Items; Rate trends and Product traffic open the item page when an item is chosen, else Items. A role with only the old Reports switch (no Insights switch) opens the item page alone (Rate trends with its own item picker).
- **Who:** everyone with access.
- **Status:** `Decided` (D-052).
- **Source:** `insights.js` (`OLD_SECTIONS`, `init`, `mayOpen`), test "old sections: To do and Seasons open Items".

### B-INS-047 Period row (shared with Money)
- **Behavior:** The row is ‹ {period} › with a 📅 menu: This week, This month, Last month, This year, Last year, This financial year, Last financial year, Last 30 days, Choose dates…. Default This month. This month reads "1–8 Dec 2026" (on the 1st just the day). There is no Today choice; a remembered Today opens This month. The period is shared with Money and Statements and kept for the session.
- **Who:** Insights users.
- **Status:** `Decided` (D-041, owner 8 Dec 2026 "Today has one home").
- **Source:** `#610`, `insights.js` (`periodLabel`, `setPreset`), `utils/insights-context.js`.

### B-INS-048 Stepping ‹ ›
- **Behavior:** ‹ › step a month for a month period (never past the current month), a week or a day for a week or a day (never past today), and toggle This/Last year and This/Last financial year.
- **Who:** Insights users.
- **Status:** `As built` (PERIOD).
- **Source:** `insights.js` (`step`), `business-metrics.js` (`stepDayOrWeek`).

### B-INS-049 Choose dates
- **Behavior:** "Choose dates…" opens From – To boxes (max today) and **Show**; a missing day or a first day after today says "Pick both days, up to today."
- **Who:** Insights users.
- **Status:** `As built` (PERIOD-CUSTOM).
- **Source:** `ui/period-compare.js` (`applyDates`), `business-metrics.js` (`customRangePreset`).

### B-INS-050 Period not on the phone
- **Behavior:** When the period starts before the bills on the phone, Items, Parties and the item / party page say "Bills of {period} are not loaded on this device." and show no figures. Insights does not load older bills itself.
- **Who:** Insights users.
- **Status:** `As built`.
- **Source:** `insights.js` (`covered`, `notLoadedHtml`).

### B-INS-051 Compare with period B (Items only)
- **Behavior:** The compare icon (sliders) shows only on Items. Its bar has "Compare with…" (off), Last month, This month, Last year, This year, Last financial year, This financial year, Last 30 days, Choose dates…. With B chosen, Items' ▲▼ compare with B; otherwise with the period before (CMP: a calendar month vs the same days of the month before, a week vs the same days of the week before, others the same length just before). On a phone the bar is closed until the icon is tapped.
- **Who:** Insights users.
- **Status:** `Decided` (D-041, CMP-AB #140).
- **Source:** `insights.js` (`render`, `baseline`), `ui/period-compare.js` (`compareBarHtml`, `toggleCompareBar`).

### B-INS-052 Saved ranges
- **Behavior:** In the compare bar, **+** (Save range) saves the current period and B (toast "Range saved on this phone."); **✕** (Remove saved range) shows instead when the pair is already saved. A **Saved ranges** menu (shown when there are some) reapplies one, labelled "This month vs Last year" etc. At most 10, newest first; saving the same pair moves it to the top; an 11th drops the oldest. Relative periods stay relative. Today and This week can't be saved. The list belongs to the person: kept on this phone per person and on their profile, so their other phones get it at the next sign-in; offline the change waits and is sent later.
- **Who:** each signed-in person with Money or Insights.
- **Status:** `As built` (#140).
- **Source:** `utils/saved-ranges.js` (`MAX_SAVED_RANGES`, `withSavedRange`, `syncSavedRangesOnSignIn`), `ui/period-compare.js` (`saveCurrentRange`, `removeCurrentRange`, `pushSaved`).

### B-INS-053 The "add up" warning
- **Behavior:** On Items and Parties, when item sales or party totals don't add up to Money's sales (within ₹1), a closed warning "Some numbers don't add up. Open Number checks" shows; it opens Diagnostics. When they add up, nothing shows.
- **Who:** Insights users.
- **Status:** `Decided` (D-052).
- **Source:** `insights.js` (`renderChecks`), `business-metrics.js` (`addsUp`).

## Insights: Items

### B-INS-054 Items headline
- **Behavior:** Three tiles: **Sales** (Money's sales, or its retail / wholesale part with that chip), **Profit** (Money's profit on goods; with a Retail/Wholesale chip the Σ item profit of that type) and **Kg sold**, each with ▲▼N% against the baseline; no ▲▼ when the baseline's bills are not on the phone or it is 0. Under 2% reads "＝". Tapping Profit opens Money › Profit.
- **Who:** Insights users; Profit only with the `profit` permission.
- **Status:** `Decided` (D-052, I2).
- **Source:** `insights.js` (`headline`), `business-metrics.js` (`change`).

### B-INS-055 Items table
- **Behavior:** Columns Item · kg · Sales · Profit · ₹/kg (sales ÷ kg, at most one decimal) · ▲▼ (sales change vs the baseline; the column is left out when the baseline is not on the phone). What a bill's total holds beyond its lines (labour added on a retail sale, D-130; an old discount) shows as one row, "Labour, bill adjustments". Minus amounts use the true minus (−₹500). Empty period: "No sales in this period."; no match: "Nothing matches."
- **Who:** Insights users; Profit column only with `profit`.
- **Status:** `Decided` (D-052, I1, I13).
- **Source:** `insights.js` (`renderItemsTable`).

### B-INS-056 Cost not known
- **Behavior:** An item with any kg sold beyond its recorded stock shows **Cost not known** instead of a profit, however few kg. A notice above the table says how many kg were sold before being bought and that profit may be about ₹… too high.
- **Who:** roles with `profit`.
- **Status:** `Decided` (D-049).
- **Source:** `insights.js` (`profitCell`, `renderItems` caveat).

### B-INS-057 ⚠ marks
- **Behavior:** ⚠ before an item name means "Sold below cost" this period (I8, roles with profit), else, from Rate trends' copies already on the phone (no reads), "Sold below your rate" or "Rate may be out of date" (only for a role that sees all three kinds' rates).
- **Who:** Insights users.
- **Status:** `Decided` (D-052, RT-INS).
- **Source:** `insights.js` (`itemFlag`).

### B-INS-058 Search and sort
- **Behavior:** Search filters by the English or Hindi item name. Sort: Profit (default), kg, Sales, Margin (profit per ₹100), always largest first, unknown values last. Without `profit`, Profit and Margin are not offered and a remembered one sorts by Sales.
- **Who:** Insights users.
- **Status:** `Decided` (D-052).
- **Source:** `insights.js` (`setSearch`, `setSort`, `renderItemsTable`).

### B-INS-059 Chips
- **Behavior:** One chip at a time (tap again to turn off): **Retail** / **Wholesale** (table and headline for that type), **Losing** (items with a loss or a sale below cost; only with `profit`), **Not selling** (items in stock with no sale for 30 days, as on Stock; table shows kg in stock and "—"; empty: "Every item in stock sold in the last 30 days.").
- **Who:** Insights users.
- **Status:** `Decided` (D-052).
- **Source:** `insights.js` (`setChip`, `deadRows`), `utils/dead-stock.js`.

### B-INS-060 Not selling: days since sale
- **Behavior:** Under Not selling, the last column shows the days since the item's last sale ("45 d", or "> 30 d" when no sale is on the phone), but only while the ▲▼ column is shown (a baseline on the phone).
- **Who:** Insights users.
- **Status:** `As built`.
- **Source:** `insights.js` (`renderItemsTable` dead branch).

## Insights: item page

### B-INS-061 Item page headline
- **Behavior:** A tap on an item (in Items, a party page, Needs attention or Items & rates) opens its page: **Profit** (or Cost not known), **Margin/kg**, **Kg sold** for the period; a role without `profit` sees Kg sold and Sales.
- **Who:** roles that may see Rate trends (item page rule).
- **Status:** `Decided` (D-052, I13).
- **Source:** `insights.js` (`openItem`, `renderItem`, `mayItem`).

### B-INS-062 Rates card
- **Behavior:** "Rates (₹/kg)" lists every preset Buy / Retail / Wholesale rate from Items & rates, only the kinds the role may see ("—" when none), with **Edit rate ›** that opens the item's sheet over the page. Members don't get Edit rate.
- **Who:** Insights users; Edit rate not for members.
- **Status:** `Decided` (D-052, D-079).
- **Source:** `insights.js` (`renderItemRates`, `editRates`).

### B-INS-063 Rate chart
- **Behavior:** The item's rate chart (bills vs your rate, kinds, Bought/Sold, zoom, tap values, up to three callouts, kg bought and sold) is embedded, only for an item still in the catalogue. (Chart behaviour: see the Items & rates area.)
- **Who:** roles that may see Rate trends.
- **Status:** `Decided` (D-043, D-052).
- **Source:** `insights.js` (`renderItem` → `RateTrendsManager.mount`).

### B-INS-064 Busy and cheapest months
- **Behavior:** "Busy: Apr–May · Cheapest: Mar" shows only when the item has 12+ whole months of history (last 24 whole months; the running month is left out): at most the 3 busiest months (season index ≥ 1.5) and the two cheapest months from the rate tip; runs of months are joined with "–".
- **Who:** roles that may see Rate trends.
- **Status:** `Decided` (D-052, D-041, D-075, I5).
- **Source:** `insights.js` (`renderBusy`), `business-metrics.js` (`seasonIndex`, `seasonWindow`, `busyMonths`).

### B-INS-065 Profit by month
- **Behavior:** Bars for the last 13 months: months on the phone from the bills, older ones from the month summaries already read (no extra reads); a month with no figure has no bar. The card is hidden when every month is empty or 0, and for roles without `profit`.
- **Who:** roles with `profit`.
- **Status:** `Decided` (D-052, I13).
- **Source:** `insights.js` (`renderItemProfit`).

### B-INS-066 Sold to / Bought from
- **Behavior:** The top 3 parties for the period: **Sold to** (kg, ₹) and **Bought from** (kg; ₹ only with purchase-rate access). A tap opens that party's page. The card hides when both are empty.
- **Who:** Insights users.
- **Status:** `Decided` (D-052).
- **Source:** `insights.js` (`renderItemParties`).

### B-INS-067 Item links
- **Behavior:** **Stock history ›** (the item's dialog, roles that may open Statements) and **Bills ›** (History with the search box filled with the item's English name).
- **Who:** Insights users.
- **Status:** `Decided` (D-052, D-044).
- **Source:** `insights.js` (`renderItemLinks`, `itemLink`).

### B-INS-068 Back
- **Behavior:** ‹ on an item or party page goes back to where it was opened from (a list, the other page, or Items & rates), using the browser's Back when opened from another Insights screen.
- **Who:** Insights users.
- **Status:** `As built`.
- **Source:** `insights.js` (`back`, `remember`).

## Insights: Parties and party page

### B-INS-069 Parties table
- **Behavior:** **Sales** (people you sell to) | **Purchases** (people you buy from; no "Suppliers" word). Columns Party · Bills · kg · Amount · Profit (Sales only, with `profit`) · Due (what they owe now, as on Dues; "—" when 0) · Last bill (day without year). Unnamed bills are one row "Walk-in (no name)". Search by name; sort Amount (default), Profit, Due, Last bill (newest first). On Purchases a Profit sort falls back to Amount. Empty: "No bills in this period."
- **Who:** Insights users.
- **Status:** `Decided` (D-052, D-046, I3, I4, I14).
- **Source:** `insights.js` (`partyRows`, `renderPartiesTable`).

### B-INS-070 Party page
- **Behavior:** Tiles Amount, Bills, Profit (customers, with `profit`), Due ("—" when 0) and "Pays in N d" (average days from a bill to the payment that cleared it, over loaded bills left with a due and later paid, write-offs not counted; tooltip "Average over N bills paid later"; hidden with none). Then "Items they buy" / "Items they sell" (kg; ₹ for customers or with purchase-rate access).
- **Who:** Insights users.
- **Status:** `Decided` (D-052, I14).
- **Source:** `insights.js` (`renderParty`), `business-metrics.js` (`averageDaysToPay`).

### B-INS-071 Party links
- **Behavior:** **Ledger ›** opens the party ledger in Statements (roles with Statements); **Share statement ›** (owner) draws that ledger and shares it on WhatsApp; **Dues ›** (party with a due, roles with Dues) opens Dues on that party. Back from the ledger returns to the party page.
- **Who:** as stated.
- **Status:** `Decided` (D-044, D-052, D-060).
- **Source:** `insights.js` (`partyLink`).

## Today › Needs attention

### B-INS-072 What it lists
- **Behavior:** On Today › Summary, in Needs attention above the Day report, one line each with ›, worked out from the bills on the phone, in order: today's sales below cost, one per bill of today sold below a known cost ("{item}: sold below cost, −₹…", the ₹ lost on that bill, with **Looks right**; B-INS-132), then from this month's bills low profit ("{item}: only ₹{x} profit per ₹100", sales ≥ ₹5,000 and under ₹3 per ₹100) or a loss ("{item}: sold at a loss (₹{x} per ₹100)"), stock up before the season ("{item} season in {n} weeks: stock up") and "{n} items not selling for 30 days". It is hidden when there is nothing.
- **Who:** roles that may open Insights; ₹ lines only with `profit`; below-cost lines only for the owner and managers (they review the Day report); stock-up only for roles that may see Rate trends.
- **Status:** `Decided` (D-052, D-127, I7, I8, I9).
- **Source:** `www/js/modules/needs-attention.js` (`compute`), `www/js/modules/day.js` (`scheduleAttention`).

### B-INS-073 Top 3 and "+N more"
- **Behavior:** The first 3 lines show; "+N more" reveals the rest and becomes "Show less".
- **Who:** as B-INS-072.
- **Status:** `Decided` (D-052).
- **Source:** `needs-attention.js` (`ATTENTION_TOP`), `day.js` (`renderAttention`, `toggleAttention`).

### B-INS-074 A line's ›
- **Behavior:** A sale below cost opens that bill (History's bill sheet, as the Day report's Open; D-127). A line with an item opens that item's page in Insights; "not selling" opens Insights › Items with Not selling on; without the item page it opens Items with Losing.
- **Who:** as B-INS-072.
- **Status:** `Decided` (D-052).
- **Source:** `day.js` (`openAttention`).

### B-INS-075 Stock-up timing
- **Behavior:** An item is listed when its busy month starts within the next 8 weeks and its stock covers fewer weeks than it takes to get there + 4. Weekly kg = kg sold in the last 8 weeks ÷ weeks of bills loaded (none under 2 loaded weeks). The season data is read at most once a month per phone (retried after 10 minutes on failure) and only once the rate history is built.
- **Who:** roles that may see Rate trends.
- **Status:** `Decided` (D-052, D-075, I9).
- **Source:** `needs-attention.js` (`stockUpRows`, `loadSeasons`, `weeklySoldKg`).

### B-INS-076 Cost in doubt goes to Anomalies
- **Behavior:** A sale that only looks below cost because its cost is not exact is not a line here; it is listed with the Anomalies as "Sold with cost not known", dated by the sale. Not exact includes an item with any kg sold beyond its stock this month, as Insights' "Cost not known" (D-127: no loss is claimed from a cost the stock record can't back).
- **Who:** owner and manager see the anomaly.
- **Status:** `Decided` (D-052, D-127, I8-DOUBT).
- **Source:** `needs-attention.js` (`compute` → `costDoubtAnomalies`), `day.js` (`renderAttention`).

### B-INS-132 A sale below cost is today's, reviewed once
- **Behavior:** Only today's bills give a below-cost line: a sale of an earlier day never shows (no undated or carried-over line). Each line is the Day report's own "Sold below cost" record for that bill (same item, amount, day, text and tap). **Looks right** at its right is the Day report's review (optional note; stored, so on every phone; it reads the stored reviews from the server first, so one already marked on another phone is not marked again); once marked Looks right or I corrected it, here or in the Day report, the line goes (from another phone: after a pull to refresh, or within 30 minutes). "Today" is the bill's date, as Today's tiles.
- **Who:** owner, manager (with `profit`).
- **Status:** `Decided` (D-127, owner report 23 Dec).
- **Source:** `needs-attention.js` (`compute`), `utils/anomalies.js` (`belowCostAnomalies`), `day.js` (`drawAttention`, `reviewAttention`), `modules/anomalies.js` (`setDataProblems`, `statusOf`).

### B-INS-077 Worked out when idle
- **Behavior:** The lines are worked out after Today has drawn, when the phone is idle, and drawn again once the season data arrives.
- **Who:** as B-INS-072.
- **Status:** `As built`.
- **Source:** `day.js` (`scheduleAttention`).

## Owner alerts

### B-INS-078 People waiting to join
See B-ACC-040.

### B-INS-079 Dues written off by someone else
- **Behavior:** Write-offs recorded by anyone other than the owner looking, in the last 7 days, show on Today ("{n} dues written off this week by others", up to 3 rows "#bill party ₹… by {name}", **Open the bill** opens the newest) and in the bell (up to 5: "₹… written off: #bill party", "by {name} · {time}").
- **Who:** owner.
- **Status:** `As built` (U-08).
- **Source:** `owner-alerts.js` (`writeOffsByOthers`, `WRITE_OFF_ALERT_DAYS = 7`), `day.js`, `notifications.js`.

### B-INS-080 Daily data limit alert
See B-APP-071.

## Ask: availability and the box

### B-INS-081 Who can use Ask
- **Behavior:** Every role that may open the Ask page (`ask` switch, on by default for manager and member) uses Ask; there is no per-phone switch. It works only on the live and test Bahi builds with an App Check key; otherwise it says "Ask isn't available in this app."
- **Who:** roles with Ask.
- **Status:** `Decided` (D-067).
- **Source:** `#646`, `ui/ask-ai-setting.js` (`askAiAvailable`), `utils/ask-ai-gate.js` (`aiAvailable`).

### B-INS-082 Online only, Gemini only
- **Behavior:** Every question goes to Google's Gemini; there is no offline answer. Offline the box, the Ask button and the chips are disabled, the mic and the speaker switch are hidden, and a line says "Ask needs the internet. Connect, and it works again." Going online or offline redraws the page at once.
- **Who:** Ask users.
- **Status:** `Decided` (D-067).
- **Source:** `modules/ask.js` (`applyState`), `utils/ask-ai-gate.js` (`askState`).

### B-INS-083 Owner's switch for all phones
- **Behavior:** Settings › Billing tools › Ask has **Allow Ask on all phones** (owner only; hint: "Owner only. Ask works only online…"). Turning it off stops Ask on every phone at its next question: the box is disabled with "The owner has turned Ask off for all phones." Each phone re-reads the switch at most once a minute while asking, and on opening Ask while it is off, so a phone sees it turned back on. Saving says the setting is saved for everyone, or fails and reverts.
- **Who:** owner sets it; affects everyone.
- **Status:** `Decided` (D-033, D-067).
- **Source:** `modules/settings.js` (`saveAskAiAll`), `services/ask.js` (`refreshKillSwitch`), `www/templates/settings.html` (`askAiCard`).

### B-INS-084 Ask button in the app bar
- **Behavior:** A 💬 button in the top bar, left of the bell, on every page except Ask, opens Ask with the box focused (phones too). Opened from a page the placeholder hints at it: "Ask about today…", "Ask about bills…", "Ask about dues…", "Ask about stock…", "Ask about money…", "Ask about your business…", "Ask about expenses…", "Ask about rates…"; otherwise "Ask anything…". The page name is also sent to Gemini as a hint (never data).
- **Who:** roles with Ask.
- **Status:** `Decided` (D-052, D-067).
- **Source:** `ui/ask-shortcut.js` (`ASK_HINTS`, `open`), `modules/ask.js` (`focus`, `setPlaceholder`).

### B-INS-085 The box and its info
- **Behavior:** A text box (max 500 characters, Enter sends), the mic, **Ask**, and an ⓘ "How Ask works": "Ask needs the internet: Google's Gemini answers from this phone's data, never phone numbers, addresses or other contact details. A spoken question's sound goes to Google to be written down, then the app removes any contact details from the text." On a computer the box gets focus on open.
- **Who:** Ask users.
- **Status:** `Decided` (D-067).
- **Source:** `www/templates/ask.html`, `modules/ask.js` (`init`, `submit`).

### B-INS-086 Suggestion chips
- **Behavior:** One swipeable row of 5 generic chips: Today's sales, Total due, Today's expenses, Business summary, Stock alerts (never a party or item name). They hide while there are answers and come back after **Clear**.
- **Who:** Ask users.
- **Status:** `As built`.
- **Source:** `modules/ask.js` (`CHIPS`, `renderChips`).

## Ask: answers

### B-INS-087 Answer list
- **Behavior:** A question shows at once with "Thinking…"; answers are newest first, at most 10 kept; **Clear** removes them and cancels any question in flight. Answers belong to the person signed in on the phone: another sign-in never sees them, and sign-out clears them. Nothing is saved to the server or kept after the session.
- **Who:** Ask users.
- **Status:** `Decided` (D-067).
- **Source:** `modules/ask.js` (`ask`, `clear`, `reset`, `mine`, `MAX_ANSWERS`).

### B-INS-088 Gemini's points
- **Behavior:** Gemini answers in at most 6 short points (each up to 280 characters), with an "AI" tag and ⓘ ("Figures are checked against your data; AI can still be wrong.") and up to 3 buttons to app pages (Today, Cash, Money, Dues, Stock, Insights, Statements, History). It answers in the question's language: Hindi (Devanagari), Hinglish or English. Links, markdown and images it writes are ignored.
- **Who:** Ask users.
- **Status:** `Decided` (D-067, ASK-9).
- **Source:** `utils/ask-ai.js` (`systemPrompt`, `groundAskReply`), `modules/ask.js` (`pointsHtml`, `AI_LINKS`).

### B-INS-089 Every figure is the app's
- **Behavior:** Gemini only sees figures, dates, periods, bill numbers and ids as references and writes the reference; the app puts its own figure there. A sentence with a number of its own (digits, number words, lakh / thousand / percent / rupees / kg), an unknown reference, contact info, or a claim to have changed, saved, deleted or sent anything is dropped. If nothing is left and there is no app card, the answer is "The answer's figures couldn't be checked, so it isn't shown. Try asking another way." with Try again.
- **Who:** Ask users.
- **Status:** `Decided` (D-067).
- **Source:** `utils/ask-grounding.js` (`checkText`), `utils/ask-ai.js` (`groundAskReply`).

### B-INS-090 Tax, legal or investment questions
- **Behavior:** For such a question the answer adds "For tax, legal or investment decisions, ask your accountant." and Gemini is told to give shop figures only.
- **Who:** Ask users.
- **Status:** `Decided` (D-033).
- **Source:** `utils/ask-ai.js` (`isAdviceQuestion`), `modules/ask.js` (`pointsHtml`).

### B-INS-091 Ask never changes anything
- **Behavior:** Ask can only read. It has no tool that writes, and a sentence claiming a change is dropped.
- **Who:** Ask users.
- **Status:** `Decided` (D-033, D-067).
- **Source:** `utils/ask-tools.js` (`TOOLS`), `utils/ask-grounding.js` (`CHANGED`).

### B-INS-092 The app's own cards
- **Behavior:** When Gemini used one of the app's answers, the app shows its own card under the points, with the same figures as the page and a button to it: today's sales / purchases / expenses (ASK-1), one party's due (ASK-2), total to receive and to pay (ASK-3), one item's stock (ASK-4), item reports (ASK-5/6/7), why the cash is short (ASK-8). When a name matches several parties or items it lists up to 5 ("Did you mean …", "and N more"). If Gemini asked for more than one card, the last one is shown.
- **Who:** per B-INS-096.
- **Status:** `Decided` (D-067).
- **Source:** `modules/ask.js` (`run`, `cardAnswer`, `answerHtml`), `utils/ask.js` (`ASK_MATCH_LIMIT`).

### B-INS-093 Stock card for members
- **Behavior:** An item's stock for a member above 100 kg reads only "available"; at or below it gives kg; none reads as none. While stock is updating or failed, the card says so.
- **Who:** members (staff); others see kg.
- **Status:** `As built` (ASK-4).
- **Source:** `utils/ask.js` (`MEMBER_STOCK_LIMIT_KG = 100`), `modules/ask.js` (`item_stock`).

### B-INS-094 Why it couldn't answer
- **Behavior:** A failed answer says why: no internet ("No internet: this wasn't answered…"), today's limit ("Today's questions on this phone are used up. Ask again tomorrow."), per-minute ("Too many questions just now. Wait a minute and try again."), Google's free limit, owner's switch, not available, too slow ("That took too long. Try again."), the app's security check, figures not checked, or "Couldn't answer this time. Try again.". **Try again** shows except for the daily limit, the owner's switch and not available.
- **Who:** Ask users.
- **Status:** `Decided` (D-067).
- **Source:** `modules/ask.js` (`FAIL_KEYS`, `RETRY`, `aiHtml`, `retry`).

### B-INS-095 One deadline
- **Behavior:** A question has 60 seconds from the moment it is asked; at most 8 tool calls and 6 turns; two turns in a row with only failed tools end it. Clear and sign-out cancel it; a reply that arrives after it was cancelled, or for another person, is dropped.
- **Who:** Ask users.
- **Status:** `Decided` (D-067).
- **Source:** `services/ask.js` (`createRun`, `runQuestion`), `utils/ask-ai.js` (`runAskLoop`, `MAX_TOOL_CALLS`, `MAX_TURNS`).

## Ask: who sees what, and what is sent

### B-INS-096 Per-person tools
- **Behavior:** The owner can ask anything (money for a period, comparisons, top items, an item, dues, stock alerts, a cash day, cash-gap checks, bills, a party ledger, expenses, the guide). Everyone else gets only what their pages show: today's totals with Today, dues totals and one party's due with Dues, an item's stock with Stock, item reports for a manager with Statements, and the owner guide. A tool not allowed is never offered to Gemini and refused in code.
- **Who:** as stated.
- **Status:** `Decided` (D-067).
- **Source:** `utils/ask-tools.js` (`TOOLS`, `toolsFor`, `runAskTool`), `services/ask-data.js` (`askIdentity`, `scopedData`).

### B-INS-097 What a non-owner's data holds
- **Behavior:** For a non-owner the data Gemini's tools read holds no wholesale bills without Wholesale, no expenses unless they have Today, no stock unless they have Stock, no withdrawals, stock adjustments, cash days or settings, and only bills within History's days back. The identity and access are taken once when the question is asked.
- **Who:** managers and members.
- **Status:** `Decided` (D-067).
- **Source:** `services/ask-data.js` (`scopedData`, `askContext`).

### B-INS-098 Contact info is never sent
- **Behavior:** Phone numbers (any form, 7+ digits in a row), e-mails, UPI ids, contact links and addresses (house / flat / plot / shop numbers, PIN codes, roads / lanes / gali, village, post office, district, tehsil, thana; Hindi too) are removed from the question and from every tool result before anything goes to Gemini; fields named phone, mobile, address, email, contact, WhatsApp, UPI, GSTIN, PAN, Aadhaar, user / device ids and tokens are dropped whole. A name with a number glued on keeps the name.
- **Who:** Ask users.
- **Status:** `Decided` (D-033, D-067).
- **Source:** `utils/contact-scrub.js` (`scrubText`, `CONTACT_FIELD`), `utils/ask-grounding.js` (`toEvidence`).

### B-INS-099 Notes and remarks are not sent
- **Behavior:** Bill notes, remarks, comments and descriptions are left out of everything sent to Gemini. Shop figures, item names, party names and dates are sent (as references and names).
- **Who:** Ask users.
- **Status:** `Decided` (D-067; D-033 accepted shop data on the free tier).
- **Source:** `utils/ask-grounding.js` (`DROP_KEY`), `docs/ai.md` "Privacy".

### B-INS-100 Results are capped
- **Behavior:** A tool returns at most 50 rows and 12,000 characters; longer lists are shortened with a "more" count.
- **Who:** Ask users.
- **Status:** `As built` (D-033 size caps).
- **Source:** `utils/ask-tools.js` (`ROWS_MAX`, `RESULT_MAX_CHARS`, `capResult`).

## Ask: limits

### B-INS-101 Daily and per-minute limits
- **Behavior:** Per person on a phone: 100 questions a day (charged when asked; given back if the owner's switch refused it) and 60 voice calls a day (writing down a spoken question and making a spoken answer each count 1; a replay is free). Per phone: at most 15 Gemini requests a minute for everything together (a question is 2–4); the app waits for a free slot within the deadline, else "Too many questions just now…". A Google 429 with a short retry delay is waited out once. Days are local days.
- **Who:** Ask users.
- **Status:** `Decided` (D-067).
- **Source:** `utils/ask-ai-gate.js` (`DAILY_AI_CAP`, `DAILY_VOICE_CAP`, `REQ_PER_MINUTE`, `perMinute`), `services/ask.js` (`useAllowance`, `scheduled`).

### B-INS-102 Questions left
- **Behavior:** Under an answer, "{n} questions left today" ("1 question left today") shows only when fewer than 15 are left.
- **Who:** Ask users.
- **Status:** `Decided` (D-067).
- **Source:** `modules/ask.js` (`leftHtml`), `ask-ai-gate.js` (`SHOW_LEFT_BELOW = 15`).

## Ask: item reports

### B-INS-103 Who gets item reports
- **Behavior:** The owner gets full item reports. A manager with Statements on gets them in kg and bill counts only (no amounts, rates or Excel), from the bills on the phone within History's days back; a longer period says "This needs bills from before {date}. Only the owner can load older bills, so pick a shorter period." Anyone else: "Item reports are for the owner, and for managers with Statements on."
- **Who:** owner; managers with Statements.
- **Status:** `Decided` (D-067, ASK-5, ASK-6, #415).
- **Source:** `utils/ask-tools.js` (`itemReport` allow), `modules/ask.js` (`reportHtml`, `reportAnswer`).

### B-INS-104 Report content
- **Behavior:** Head "{Purchases|Sales|Retail sales|Wholesale sales} · {period}", the party when one was named, the kinds counted ("Kinds: …"), names that only start the same listed as not counted ("Lahsun"), then per kind "{name}: {kg} kg · average ₹{rate}/kg · ₹{amount} ({n} bills)", a total row for 2+ kinds, "After labour: …" for purchases and "Bills total, with discounts and rounding: …". "lah" = "lakh" = "लाख". A role without Wholesale gets "Retail sales only: Wholesale is not open for you."
- **Who:** per B-INS-103.
- **Status:** `Decided` (#415).
- **Source:** `modules/ask.js` (`reportHtml`), `utils/ask-report.js` (`ITEM_WORD_SYNONYMS`, `itemReport`).

### B-INS-105 Change a report
- **Behavior:** Under each report: **Bills** (Purchases, Sales, Retail sales, Wholesale sales; Wholesale only with access), **Period** (today, this or last month, year or FY, since the start of last month / year / FY till today, all time) and **Group by** (Item kind, Party, Month), plus kind chips to turn kinds on or off. Changing it by hand removes Gemini's points above it (they were about the old report). "No kind picked. Pick at least one below." when all are off.
- **Who:** per B-INS-103.
- **Status:** `Decided` (#415, D-067).
- **Source:** `modules/ask.js` (`controlsHtml`, `changeReport`, `toggleKind`, `forgetAi`), `utils/ask-report.js` (`REPORT_PRESETS`, `REPORT_GROUPS`).

### B-INS-106 Older bills for a report
- **Behavior:** When the period reaches before the bills on the phone, the owner sees "This needs bills from before {date}, which are not on this phone." and **Load older bills**, which asks "Load about {n} bills from the server? It uses about {n} of the 50,000 free reads the whole shop has each day." (or a version without a count) with **Load bills**. Bills read are kept for the session (no second read). Past today's data limit: "Today's free data limit is used up, or this session has already read a lot. Ask again after the daily reset." On failure: "Older bills could not be loaded. Check the internet and try again." After loading, "Older bills as read at {time}".
- **Who:** owner.
- **Status:** `Decided` (#415, D-016).
- **Source:** `modules/ask.js` (`loadOlder`, `estimate`, `reportAnswer`).

### B-INS-107 Quick figure
- **Behavior:** While waiting for the owner's confirm, a quick figure per kind (kg, average rate, amount) from the item stats shows at once with no bills read: "Quick figure from Insights › Seasons (kg × rate, before labour; no bills read):" and "The bill-by-bill figures can differ a little. Load the older bills for them and for Excel." Not shown for one party's bills, a report by party or month, more than 20 kinds, or past the data limit.
- **Who:** owner.
- **Status:** `As built` (ASK-7).
- **Source:** `modules/ask.js` (`quickFigure`, `quickHtml`, `QUICK_MAX_KINDS`).

### B-INS-108 Excel and CSV
- **Behavior:** **Excel** saves a Summary sheet and one sheet per group (bill no., date, kg, rate, amount, labour, after labour, totals row), made on the phone; **CSV** the same sheets in one file. Both go through the owner export (B-INS-125), with the names confirm when party names are in the file (grouped by party or month, or one party). If Excel can't be made: "Excel could not be made on this phone. Saving as CSV instead."
- **Who:** owner (not for kg-only reports).
- **Status:** `Decided` (#415, #103).
- **Source:** `modules/ask.js` (`download`), `utils/ask-report.js` (`reportSheets`, `reportCsv`).

## Ask: cash gap

### B-INS-109 Why is the cash short
- **Behavior:** The owner asks why today's, yesterday's or the day before's cash is short or over. The card gives expected, counted and the difference, then the bills that could explain it, most likely first (a bill whose money isn't all marked, a bill cancelled with cash on it, a bill saved twice, bills or expenses changed after the close), each with what the difference would become and a bill button that opens it as in History; then the best explanation, one question per bill to ask the worker, and an expense that looks like paying a due while the bill still shows it. A difference under ₹50 is "Nothing unusual…". It ends "Found by the app's own checks, with no AI. Ask before changing any bill." and **Open Today**.
- **Who:** owner only ("Only the owner can ask why the cash is short or over.").
- **Status:** `Decided` (D-029, D-033, D-067, ASK-8).
- **Source:** `modules/ask.js` (`gapHtml`), `utils/cash-gap.js` (`GAP_NORMAL_BELOW`).

### B-INS-110 Cash days from the phone only
- **Behavior:** Only the last 3 days are looked at, from memory or the phone's offline copy, never the server. No copy: "{day}: this phone has no copy of this day's cash. Open Cash to see it." Other states: no cash day, still open, closed without a count.
- **Who:** owner.
- **Status:** `Decided` (D-067).
- **Source:** `services/ask-data.js` (`cashDays`, `CASH_GAP_DAYS = 3`).

## Ask: voice

### B-INS-111 Speak a question
- **Behavior:** The mic (shown only when Ask can answer and the device has a mic) records one short clip: it stops after a pause (1.6 s of quiet after speech), after 6 s with nothing heard, or at 15 s; a tap while listening ends it, a tap while starting or writing cancels. Lines: "Starting the mic…", "Listening… speak your question, then tap send." (the mic is a Send button while it listens, D-129), "Writing down your question…". The clip goes to Gemini once to be written down in Hindi, English or mixed, then is dropped. The text is scrubbed of phones, e-mails, UPI ids and addresses before it is shown, asked or read aloud, then asked at once. Under the box: "Don't say phone numbers or addresses."
- **Who:** Ask users.
- **Status:** `Decided` (D-067).
- **Source:** `modules/ask.js` (`mic`, `setMic`), `services/ask-voice.js` (`MIC_LIMITS`, `record`), `utils/ask-ai.js` (`cleanTranscript`).

### B-INS-112 Mic messages and cancels
- **Behavior:** Mic refused: "The mic isn't allowed. Allow it in the phone's settings, or type your question." Not available: "Speaking a question isn't available on this device. Type it instead." Nothing heard: "Didn't hear a question. Tap the mic and try again." Voice allowance used: "Today's voice on this phone is used up. Type your question instead." No questions left: the daily-limit line. Clear, sign-out, leaving Ask, going offline or the owner's switch cancel the mic, also while asking for permission.
- **Who:** Ask users.
- **Status:** `Decided` (D-067).
- **Source:** `modules/ask.js` (`mic`, `cancelMic`, `aadhat:tabshown` listener).

### B-INS-113 Read answers aloud
- **Behavior:** **Read answers aloud** (per phone, off at first) reads each new answer's short summary with Gemini's voice (Hindi for Devanagari text or the Hindi app, else English). A spoken question's answer is always read aloud. Only the newest answer is said, only while Ask is open. Each answer has **Listen** / **Stop**; the sound is made once and replayed without a new request. Only the checked summary (at most 2 sentences, 280 characters, same checks as the points) is sent; with nothing checkable it says "The answer is on the screen." Leaving Ask, a new question, Clear or sign-out stops it. Failure: "Couldn't read the answer aloud. Try Listen again."
- **Who:** Ask users.
- **Status:** `Decided` (D-067).
- **Source:** `modules/ask.js` (`speak`, `toggleSpeaker`, `run`), `utils/ask-speech.js`, `utils/ask-ai.js` (`groundSpoken`).

### B-INS-114 Ask telemetry
- **Behavior:** Ask counts only events on this phone (asked, answered, parts dropped, couldn't answer and why, slow > 15 s, read aloud, spoken question, cash gap); never the question, the answer or a figure.
- **Who:** Ask users.
- **Status:** `Decided` (D-033, D-067).
- **Source:** `utils/usage-stats.js` (`USAGE_EVENTS`), `modules/ask.js` (`track`).

## App health (Settings › App health)

### B-INS-115 Who sees App health
- **Behavior:** The page shows live checks from every phone. Others see "Only the owner or a manager can see this page." It is not on Today.
- **Who:** owner and managers.
- **Status:** `Decided` (D-058).
- **Source:** `#631`, `www/js/modules/health.js` (`canSee`, `init`).

### B-INS-116 What it reads and when
- **Behavior:** It reads the last 14 days of reports (at most 300) and the latest 30 failures, kept for 30 minutes; **Refresh** reads again. Status line: "Updated {time} · {n} reports". On failure: "App health did not load. {message}". No data: "No reports yet."
- **Who:** owner and managers.
- **Status:** `As built` (#217).
- **Source:** `health.js` (`DAYS`, `HEALTH_LIMIT`, `FAILURE_LIMIT`, `PAGE_TTL_MS`, `refresh`).

### B-INS-117 Pass-rate sections
- **Behavior:** "Pass rate by check": one row per check (App opening, Saving a bill, Recording a payment, Closing cash, Data reads, Printing, Changes reaching the server, Stock checkpoint rebuild, Daily number checks, Screen not frozen) with Today, 7 days and 14 days chips and "Target {t}% · failed on {x} of {y} phones" (default target 95%). Green at or above target, amber within 5 points, red below, "–" with no runs. Then "By day" (last 7 days, DD/MM), "By app version", "Top failure reasons" (top 10), "How long it took" (Usually p50, Slow ones p90), "Phones and computers" (up to 30: person's name or role, #last 4 of device id, platform, version, last seen, failed X of Y) and "Latest failures".
- **Who:** owner and managers.
- **Status:** `As built` (#217, U-70, F34).
- **Source:** `health.js` (`render`, `rateCell`, `rateChip`, `deviceLabel`).

### B-INS-118 Automatic rollback rules
- **Behavior:** "Automatic rollback" shows each rule's state on this device ("report only" / "switches to safe mode"; "tripped on this device (pass rate N%)" or "fine on this device (N recent runs)"). The owner can edit the rules as JSON and **Save rules** ("✓ Rollback rules saved (N)"; invalid JSON: "Rules are not valid JSON. Nothing saved."); managers see them read-only.
- **Who:** owner edits; managers read.
- **Status:** `As built` (#217).
- **Source:** `health.js` (`renderPolicyCard`, `savePolicies`).

## Diagnostics

### B-INS-119 Tabs by role
- **Behavior:** The owner sees **Errors** (first), **Audit logs**, **Status** and **Number checks**, plus a folded "Technical details" (startup timings, data reads with top sources and any daily-limit hit). A manager sees only Number checks ("Number checks on the data loaded on this phone"). Anyone else is refused ("access denied").
- **Who:** owner; manager (Number checks only).
- **Status:** `As built` (F24, #216).
- **Source:** `www/js/modules/diagnostics.js` (`init`, `renderTabs`, `showTab`).

### B-INS-120 Number checks
- **Behavior:** "Run checks" runs the accounting checks on the data on this phone (nothing read). Each check shows Passed, Skipped or "N failed", how many were checked, and a table What · Expected · Found · Difference, with "+N more" beyond the rows shown.
- **Who:** owner and managers.
- **Status:** `As built` (#216).
- **Source:** `diagnostics.js` (`runNumberChecks`, `renderNumberChecks`).

### B-INS-121 Errors tab
- **Behavior:** Counts (unique errors, total occurrences, uncaught, console), a type filter, Refresh, **Export report** and a "hide all" ✕. Each error card shows its type, count, message, source line, first and last seen, the stack and the last 5 occurrences (time, who). Hiding one or all asks first, keeps them in the database and writes the audit log.
- **Who:** owner.
- **Status:** `As built` (#116, #83).
- **Source:** `diagnostics.js` (`renderErrors`, `deleteError`, `clearAll`).

### B-INS-122 Error report export
- **Behavior:** **Export report** saves the listed errors as a JSON file with this phone's status, with people's names scrubbed, through the owner export (stamped, audited). With nothing listed: "Nothing to export."
- **Who:** owner.
- **Status:** `As built` (#83, #103).
- **Source:** `diagnostics.js` (`exportErrorReport`).

### B-INS-123 Audit logs tab
- **Behavior:** The latest 100 audit entries (action, time, who: the profile's name over the stored one), an action filter, Refresh, **CSV** (always English) and **Print** (app language), both through the owner export with the names confirm.
- **Who:** owner.
- **Status:** `As built` (#85).
- **Source:** `diagnostics.js` (`loadAuditLogs`, `exportAuditCsv`, `printAudit`).

### B-INS-124 Status tab
- **Behavior:** "This phone right now. Nothing here is read from the server.": version, build, device, online, pending changes, last sync, printer, reads, writes, errors. **Speed check** (local probes, no reads), **Copy** and **Share** (when the phone can share), and a test of error reports (send a test error; a test crash only where Crashlytics is set up, after a confirm).
- **Who:** owner.
- **Status:** `As built` (#119, #83, #122).
- **Source:** `diagnostics.js` (`renderStatus`, `runSpeedCheck`, `copyStatus`, `sendTestError`, `sendTestCrash`).

## Exports, backups and usage

### B-INS-125 Only the owner exports
- **Behavior:** Every file or shared text that carries shop data (Statements, History's day book, Ask's Excel / CSV, the audit log, the error report) goes through one path: owner only (others get "Only the owner can export."); a confirm "Export names and amounts?" / "This file has customer names and amounts. Share it only with people you trust. The export is written in the audit log." (**Export**) when the file has party names; an EXPORT audit row "started" before the file leaves the app and a second one "done", "cancelled" or "failed".
- **Who:** owner.
- **Status:** `Decided` (#103, D-044).
- **Source:** `www/js/services/exporter.js` (`allowed`, `run`).

### B-INS-126 Export stamp and file name
- **Behavior:** Every exported file carries Shop, Period and "Exported {DD-Mon-YYYY}, {HH:mm}" at the top (CSV rows, or a line on a printed page); who exported it is only in the audit row. File names are `shop_kind_period_YYYYMMDD-HHmm.ext` (letters of any script kept). CSVs are UTF-8 with a BOM, RFC 4180 quoting and formulas neutralised.
- **Who:** owner.
- **Status:** `Decided` (#103).
- **Source:** `www/js/utils/export-stamp.js` (`stampPairs`, `exportFilename`, `stampedCsv`).

### B-INS-127 How a file is saved
- **Behavior:** Where the phone can share files, the share sheet opens (so it can go to Drive or WhatsApp); otherwise it downloads. In the Android app files go through Android's share sheet; an old APK without that says "This version of the app can't save files. Update the app, or export from the website ({site}) in a browser." Print / PDF opens the print page (Android's print screen in the app); a blocked pop-up says so.
- **Who:** owner.
- **Status:** `As built`.
- **Source:** `exporter.js` (`saveBlob`, `shareNative`, `printPage`, `printInApp`).

### B-INS-128 Statement PDFs
- **Behavior:** A shared statement or rent receipt is a PDF of page pictures (one JPEG per page) made on the phone with no library.
- **Who:** per the sharing page.
- **Status:** `As built` (D-039).
- **Source:** `www/js/utils/pdf.js` (`pdfFromJpegs`), `services/statement-share.js`.

### B-INS-129 Clear Data backup
- **Behavior:** Before Clear Data deletes anything (owner, Admin), the records are read and offered as a JSON backup file (`aadhat-backup-v1`); the owner must tick that the file was saved, else "nothing deleted". On the live data only drafts, auto-saves and item frequency can be cleared; bills never.
- **Who:** owner.
- **Status:** `Decided` (#63, D-017).
- **Source:** `www/js/modules/admin.js` (`clearAllData`), `www/js/utils/data-export.js` (`buildBackup`, `LIVE_CLEARABLE_COLLECTIONS`).

### B-INS-130 Check a backup file
- **Behavior:** The owner can pick a backup file (.json or .json.gz; an encrypted .enc is refused) and the phone checks it read-only: every record has an id and data, values are well formed, counts match the manifest. Good: "Backup looks complete" with record counts, when it was saved, the newest bill, and a warning when it is more than 2 days old; the check is recorded on this phone (restore drill) and in the audit log. Bad: "This file is not a good backup" with up to 20 problems.
- **Who:** owner.
- **Status:** `As built` (#63).
- **Source:** `admin.js` (`checkBackupFile`, `backupResultHtml`), `www/js/utils/backup-verify.js`.

### B-INS-131 Usage on this phone
- **Behavior:** Settings › "Usage on this phone" ("What is used most on this phone. Kept only on this phone; nothing is sent.") lists the top 10 features for Today, Last 7 days (default) or Last 30 days, most used first. **Copy** copies the list; **Clear** asks first and wipes the counts. Counts are kept 90 days and only named events are counted (pages opened, bills saved, payments, prints, shares, voice, photo of weights, Ask events), never names or amounts.
- **Who:** everyone signed in (per phone).
- **Status:** `As built` (#136, USE-1).
- **Source:** `www/js/ui/usage-view.js`, `www/js/utils/usage-stats.js` (`USAGE_EVENTS`, `USAGE_KEEP_DAYS`), `www/templates/settings.html` (`usageCard`).
