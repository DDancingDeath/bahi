# Rentals

> Part of the [behavior spec](README.md). Describes main as of 59933181 (10 Dec 2026).

Rentals is the second business in the app, next to Aadhat. Number definitions (RENT-*, REM-*) are in
[calculations.md](../calculations.md); the user help page is [docs/pages/rentals.md](../pages/rentals.md); the
design is [rentals-design.md](../rentals-design.md). Places are written as the app writes them, e.g. "Flat 2B,
Gupta Bhawan". Roles below: **owner** (the Aadhat owner is the owner of Rentals too), **Rentals manager**,
**Rentals member**; "every rentals role" means all three.

## Who can open Rentals and switching to it

### B-RENT-001 Rentals is a separate business; its money never reaches Aadhat
- **Behavior:** Rent, deposits, advances and property expenses are kept apart from Aadhat. They never appear in the Aadhat cash drawer, Money, Statements, Insights, Aadhat Expenses or Aadhat dues, and nothing done in Rentals changes an Aadhat figure. Screens say so where money is typed ("It is not cash in the Aadhat drawer", "It is not from the Aadhat cash drawer and not an Aadhat expense").
- **Who:** everyone.
- **Status:** `Decided` — owner, 25 Oct 2026 (#149, #170; rentals-design §0, §6 item 4).
- **Source:** #10; `www/js/rentals/*` (no import of cash or Aadhat expense code); `docs/pages/rentals.md`.

### B-RENT-002 Each person has Rentals on or off; the role gives the default
- **Behavior:** Whether a person can use Rentals is their own setting: a Rentals role (manager or member) or off. A person without their own choice follows their Aadhat role's default in Roles & access (**Rentals** row, default off for managers and members). The Rentals level follows the Aadhat role: an Aadhat Manager gets **Rentals manager**, a Member gets **Rentals member**. The owner always has Rentals (as owner). People still waiting for approval or rejected have no Rentals access.
- **Who:** owner sets it; applies to everyone signed in.
- **Status:** `Decided` — D-086.
- **Source:** #660; `www/js/utils/role-access.js` (personAreas, rentRoleFor); `firestore.rules` (rentRoleOf).

### B-RENT-003 Turning Rentals on or off for a person (Settings › Team)
- **Behavior:** Settings › Team shows **Aadhat and Rentals** (आढ़त / किराया): one row per approved person with an **Aadhat** and a **Rentals** switch, saved at once ("Saved for {name}."). The owner's own row shows ✓ in both (fixed). A Rentals-only person (no Aadhat role) shows "—" for Aadhat. Turning Rentals on keeps a Rentals role the person already had, else gives the level of their Aadhat role (a Rentals-only person gets member). Turning both off is refused with "Keep Aadhat or Rentals on for each person." and the switch goes back. The change is written to the audit log.
- **Who:** owner only.
- **Status:** `Decided` — D-086.
- **Source:** #660; `www/js/modules/roles-access.js` (renderPeople, setArea).

### B-RENT-004 Approving a new person sets Rentals together with the role
- **Behavior:** A waiting person's card has the role pick (Member / Manager), an **Aadhat** switch and a **Rentals** switch, both filled from that role's defaults and refilled when the role pick changes. Approving with both off is refused ("Keep Aadhat or Rentals on for each person."). Approving with Rentals on gives the Rentals level of the chosen role.
- **Who:** owner.
- **Status:** `Decided` — D-086.
- **Source:** #660; `www/js/modules/admin.js` (pendingRoleChanged, approveUser).

### B-RENT-005 Changing a person's Aadhat role moves their Rentals level with it
- **Behavior:** When the owner changes someone's Aadhat role between Manager and Member and that person already has a Rentals role, the Rentals role follows (Manager → Rentals manager, Member → Rentals member). It does not apply to the owner's own row.
- **Who:** owner.
- **Status:** `Decided` — D-086 ("Rentals' level follows the Aadhat role").
- **Source:** #660; `www/js/modules/admin.js` (showChangeRole, rentFollows).

### B-RENT-006 The Aadhat | Rentals switch at the top of the side menu
- **Behavior:** Under the user name in the side menu: `🌾 Aadhat | 🏠 Rentals` (आढ़त | किराया). It is shown only to people who have both Aadhat and Rentals on. Tapping Rentals opens Rentals at This month and closes the menu; tapping Aadhat opens Billing. In Rentals the menu shows only **This month**, **Tenants**, **Properties** (plus Settings); the bottom bar shows **This month**, **Tenants**, **Properties** and **Reports**.
- **Who:** people with both areas on.
- **Status:** `Decided` — #149 (rentals-design §2), D-086.
- **Source:** #10, #521; `www/js/ui/business-switcher.js`; `www/templates/navigation.html`.

### B-RENT-007 The app always starts on Aadhat; Rentals loads only when opened
- **Behavior:** For a person with Aadhat on, the app never opens Rentals by itself at start-up and reads no Rentals data until someone taps Rentals. A link (`#route`) can never open Rentals.
- **Who:** everyone with Aadhat on.
- **Status:** `Decided` — owner rule "make sure it doesn't make the whole app slow" (#149, rentals-design §0, §2, §4).
- **Source:** #10; `www/js/ui/business-switcher.js` (init); `www/js/ui/navigation.js`; `rentals-startup.test.js`, `rentals-cold-start.test.js`.

### B-RENT-008 A person with Aadhat off lands in Rentals
- **Behavior:** When Aadhat is off for a person who has a Rentals role, there is no business switch; after sign-in the app opens Rentals (This month) by itself, and only Rentals and Settings are in the menu. Any other page goes to Settings.
- **Who:** people with Aadhat off and Rentals on (incl. Rentals-only people).
- **Status:** `Decided` — D-086.
- **Source:** #660; `www/js/ui/business-switcher.js` (init), `www/js/ui/person-areas.js` (aadhatBlocks).

### B-RENT-009 Rentals off: no Rentals anywhere
- **Behavior:** A person whose Rentals is off sees no switch, no Rentals pages, no Rentals reminders in the bell or phone notifications, and the server refuses every Rentals read and write for them.
- **Who:** people with Rentals off.
- **Status:** `Decided` — D-086.
- **Source:** #660; `firestore.rules` (rentUser on every `rent_*` match); `www/js/modules/notifications.js` (rentItems).

### B-RENT-010 Rentals data is the happa data and survives migration
- **Behavior:** Rentals data and Rentals roles already entered are kept as they are by any migration or wipe; the old app never writes Rentals data.
- **Who:** —
- **Status:** `Decided` — D-007.
- **Source:** `migrate-plan.test.js`, `migrate-apply.test.js`.

### B-RENT-011 What each Rentals role can do (summary)
- **Behavior:** Every rentals role: see everything in Rentals, add and edit properties, units and tenants, start tenancies, change rent, record payments, meter readings, deposit entries and expenses, move tenants out, change units, remove (archive) properties, units and tenants, open Reports (Deposits held, expenses). Owner and Rentals managers also: change Settings › Rentals, the tenant link, agreements, the yearly report, cancel receipts, issue a receipt for anyone's payment, back-date a move-out, replace a meter reading, change a member's locked meter rate, type their own change-of-unit amounts. Owner only: edit or remove deposit entries and expenses, download the yearly CSV, Roles & access, start a tenancy more than 2 days back, delete records outright (server).
- **Who:** as stated.
- **Status:** `Decided` — owner, 25 Oct 2026 ("anyone with a rentals role adds … records payments … updates records", rentals-design §2, §6); D-086.
- **Source:** `www/js/rentals/rentals.js` (canWrite, isManager, isOwner); `firestore.rules` `rent_*` matches.

## The Rentals page (common)

### B-RENT-012 One view for everyone
- **Behavior:** Rentals has one layout for everyone; there is no Simple / Advanced switch. An old choice saved on the phone is ignored and removed each time Rentals opens. Old links land on the new equivalents (Advanced → This month › View by Property; its unit view → View by Unit; Access → Settings › Roles & access for the owner, nothing for others).
- **Who:** every rentals role.
- **Status:** `Decided` — D-023.
- **Source:** #361, #369, #548; `www/js/rentals/rentals.js` (forgetOldMode, OLD_PAGES, setMode, setView).

### B-RENT-013 Page tabs and the page ⋯ menu
- **Behavior:** The page title is **Rentals** (किराया) with tabs **This month** (इस महीने), **Tenants** (किरायेदार), **Properties** (संपत्तियाँ) and **Reports** (रिपोर्ट). The **⋯** next to the tabs has **Rentals settings** (opens Settings › Rentals) and, for the owner only, **Roles & access**.
- **Who:** every rentals role; Roles & access link owner only.
- **Status:** `Decided` — D-023.
- **Source:** #548; `www/templates/rentals.html`; `rentals.js` (render).

### B-RENT-014 A visit starts at This month › Who owes, for the month it was opened
- **Behavior:** Opening Rentals (from the switch, menu or bar) starts at This month with View by **Who owes**, the Late filter off. The month shown is the calendar month on the phone when Rentals was opened; it stays that month until Rentals is left and opened again. Leaving Rentals (any other page, business or sign-out) stops its live updates.
- **Who:** every rentals role.
- **Status:** `Decided` — D-023 ("A new visit starts at Who owes").
- **Source:** #361, #548; `rentals.js` (enter, leave).

### B-RENT-015 Loading, load errors and the size limit notice
- **Behavior:** Until all of properties, units, tenants, tenancies, open and this month's rent and this month's expenses have loaded, the page shows a "Loading…" skeleton. If any of them fails, a bar says "Some rentals data could not be loaded. Check the internet and your access." If a list reached its limit, it says "Showing the first records only: the rentals limit (100 properties, 20 units each) is reached." A Tenants/Properties/View-by screen that cannot load shows the same "could not be loaded" text once and tries again next visit.
- **Who:** every rentals role.
- **Status:** `As built`.
- **Source:** #10, #360; `rentals.js` (render, onData); `rent-store.js` (LISTEN_LIMITS).

### B-RENT-016 Limits: 100 properties, 20 units each, 24 months back
- **Behavior:** **Add property** is refused at 100 properties ("You can add up to 100 properties"); **Add unit** at 20 units in one property ("You can add up to 20 units in one property"). A tenancy can start at most 24 months back and at most next month ("The start month must be within the last 24 months").
- **Who:** every rentals role.
- **Status:** `Decided` — owner, 25 Oct 2026 (rentals-design §6 item 1).
- **Source:** #10; `rent-math.js` (MAX_PROPERTIES, MAX_UNITS_PER_PROPERTY, MAX_BACKFILL_MONTHS, leaseError).

### B-RENT-017 Monthly rent is added when someone opens Rentals
- **Behavior:** Each tenancy has one rent charge per month from its start month. Missing months are created (oldest first, one at a time, at most 24) when anyone with a rentals role opens Rentals; a month is never created twice, even from two phones. A month's charge = the tenancy's rent (or the first month's rent, B-RENT-064); electricity is added later (B-RENT-071). A ₹0 month is created already settled. A tenancy that just moved in is charged only after it reached the server.
- **Who:** every rentals role (any visit creates them for everyone).
- **Status:** `Decided` — #170 (rentals-design §1 "one charge per lease per month … created once even from two phones").
- **Source:** #10; `rentals.js` (maybeCharge); `rent-store.js` (chargeLease); `rent-math.js` (monthsToCharge, newCharge).

### B-RENT-018 Every screen and message in one language
- **Behavior:** Every Rentals screen, the WhatsApp reminder, receipts, the CSV and the tenant page are in one language at a time (English or Hindi), never both in one text.
- **Who:** everyone.
- **Status:** `Decided` — owner text rule, 25 Oct 2026 (rentals-design §6).
- **Source:** `rent-math.js` (REMINDER_TEXT); `rent-receipt.js`; `rentals-language.test.js`, `rent-receipt.test.js`.

### B-RENT-019 Forms open as a bottom sheet
- **Behavior:** Every Rentals form opens in one bottom sheet with **Cancel** and **Save**; information sheets (receipts, ledgers, lists) have only **Close**. Esc and the phone's Back close the sheet without saving; closing a form with Back keeps the tenant or property screen open under it.
- **Who:** every rentals role.
- **Status:** `As built`.
- **Source:** #460, #461; `rentals.js` (dialog, openDetail popstate).

## This month › Who owes

### B-RENT-020 Month heading and the View by switch
- **Behavior:** This month shows the month ("Dec 2026" / "दिसंबर 2026") and **View by:** **Who owes** (किसका बाकी) | **Property** | **Unit**. Switching changes the view in place.
- **Who:** every rentals role.
- **Status:** `Decided` — D-023.
- **Source:** #361, #548; `rentals.js` (viewBy, viewByPick).

### B-RENT-021 No properties yet
- **Behavior:** With no property, This month shows "Start by adding a property and its units." and an **Add property** button that opens Properties.
- **Who:** every rentals role.
- **Status:** `As built`.
- **Source:** #361; `rentals.js` (renderMonth).

### B-RENT-022 This month's rent paid, as a bar
- **Behavior:** A card shows "This month's rent: ₹X paid of ₹Y" (RENT-2 of RENT-1) and, when Y > 0, a bar with "{pct}% of this month's rent paid" (whole %, 0–100). Payments for older months do not count here.
- **Who:** every rentals role.
- **Status:** `Decided` — owner finding O-5 (calculations RENT-2), U-31 (bar).
- **Source:** #361, #391; `rentals.js` (renderMonth, progressBar); `rent-views.js` (collectedPct).

### B-RENT-023 Received this month
- **Behavior:** Under the bar: "Received this month: ₹Z" with the note "Includes old dues and advances paid this month, so it can be more than this month's rent." Z = all rent money whose payment date is in this month, for any month (RENT-20); a month paid from an advance or from the deposit is not counted; a receipt cancelled later still counts. It shows "—" until its data has arrived, or when that data failed or hit its limit; that alone never shows the page error bar.
- **Who:** every rentals role.
- **Status:** `Decided` — OD-07 (8 Nov 2026).
- **Source:** #391; `rentals.js` (received, receivedText); `rent-math.js` (receivedIn).

### B-RENT-024 Total due (all months)
- **Behavior:** The card ends with "Total due (all months): ₹W" — what every month up to now still owes, tenants who moved out included (RENT-4), and a removed unit's former tenant's dues too (B-RENT-047).
- **Who:** every rentals role.
- **Status:** `Decided` — #170; D-074 for removed units.
- **Source:** `rentals.js` (renderMonth); `rent-views.js` (summarize).

### B-RENT-025 Needs attention
- **Behavior:** At the top under the month, **Needs attention** (ध्यान दें) lists, in this order: **Rent due** (REM-2: amount, "N units owe rent · L late"), **Meter readings: N to enter** (REM-7), then the agreement and rent-increase reminders (REM-4: "place · tenant" with "agreement ends Mar 2027 · notice by Jan 2027", "agreement ends this month (…)", "agreement ended …" or "rent increase due: 5% → ₹10,500"). At most 4 rows are shown, then "+N more". The section is hidden when there is nothing.
- **Who:** every rentals role.
- **Status:** `Decided` — D-023 (Needs attention); REM-2/REM-4 moved here from Aadhat's Today (#554).
- **Source:** #361, #368, #554; `rentals.js` (attentionHtml).

### B-RENT-026 Tapping a Needs attention row
- **Behavior:** **Rent due** is tappable only when something is late: it then shows only the late tenants in To collect. **Meter readings** opens the meter sheet (B-RENT-072). A rent-increase row opens **Change rent** for that tenancy. An agreement row opens **Agreement** for the owner and managers; for members it is not tappable.
- **Who:** every rentals role; Agreement owner and Rentals managers.
- **Status:** `Decided` — D-023.
- **Source:** #361; `rentals.js` (attentionHtml, api.onlyLate).

### B-RENT-027 Rent due and lease reminders are as this page last saw them
- **Behavior:** The Rent due amount and the lease reminders are saved on the phone, for this person and month, each time This month renders with complete data (no load error, nothing cut at a limit). Nothing is saved from incomplete data. They are shown on this page, in the 🔔 bell and in the phone notification. Lease reminders: agreements ending this month or within the next 2 months, or already ended (soonest first), then rent increases due; at most 20 kept, the rest counted.
- **Who:** every rentals role.
- **Status:** `Decided` — #86, #157 (REM-2, REM-4).
- **Source:** #243, #293; `www/js/utils/reminders.js` (noteRent, saveLeaseReminders); `rent-math-report.js` (leaseReminders).

### B-RENT-028 Record payment button and the tenant pick
- **Behavior:** Under the summary, a filled **Record payment** (भुगतान लिखें) button appears when someone owes. With one tenant owing it opens their payment directly; with several it first asks **Tenant** from a list "Name · place · ₹due" in the To collect order.
- **Who:** every rentals role.
- **Status:** `Decided` — D-023 ("Record payment at the bottom asks which tenant").
- **Source:** #361; `rentals.js` (payAny).

### B-RENT-029 To collect list
- **Behavior:** **To collect (N)** (लेना है) lists every tenant who owes: each active tenancy, plus each moved-out tenancy that still owes (once). Order: late first, then the oldest unpaid month, then the most due, then the name. Each row: name, place, the amount owed, the unpaid months ("Oct, Nov" — with the year when not this year), badges (Moved out; Part paid or Due; Late), the RENT-21 line, "Advance for next month: ₹X" when this month carries one, and buttons **Collect** (पैसे लें) and **WhatsApp**. A tenancy billed by our meter whose month has no reading also gets **Meter reading**.
- **Who:** every rentals role.
- **Status:** `Decided` — D-023.
- **Source:** #361; `rentals.js` (collectRow); `rent-views.js` (tenantRows).

### B-RENT-030 A tenant's month line (RENT-21)
- **Behavior:** Under each active tenant: "This month: paid", "This month: part paid, ₹X of ₹Y" or "This month: ₹Y due" for this month's charge. No line when the tenancy has no charge this month or the tenant moved out.
- **Who:** every rentals role.
- **Status:** `Decided` — OD-07.
- **Source:** #391; `rentals.js` (monthStateLine); `rent-math.js` (monthState).

### B-RENT-031 Late filter chip
- **Behavior:** When someone is late, the To collect heading has a **Late** chip; on, it shows only late tenants. It turns off on every new visit.
- **Who:** every rentals role.
- **Status:** `As built`.
- **Source:** #361; `rentals.js` (renderMonth, onlyLate).

### B-RENT-032 Paid this month, vacant units, nobody owing
- **Behavior:** **Paid this month (N)** is a folded list of active tenants who owe nothing. A button "N vacant units" / "1 vacant unit" opens Properties. When nobody owes: "Everyone has paid for {month}."
- **Who:** every rentals role.
- **Status:** `Decided` — D-023.
- **Source:** #361; `rentals.js` (renderMonth).

### B-RENT-033 Status words: Paid, Part paid, Due, Late
- **Behavior:** A month is **Paid** when nothing is due, **Part paid** (कुछ चुकाया) when something but not all is paid, else **Due**. It is also **Late** (देर) from the day after its due day (default the 10th; Late on the 11th), worked out with the phone's date.
- **Who:** everyone.
- **Status:** `Decided` — owner, 25 Oct 2026 (due day 10th, rentals-design §6 item 7).
- **Source:** `rent-math.js` (chargeStatus, dueDate).

## This month › View by Property / Unit

### B-RENT-034 View by Property: page cards
- **Behavior:** Cards: **Rent this month**, **This month's rent paid**, **Received this month** ("—" until loaded), **Still due this month**, **Total due (all months)**, **Expenses this month**, **Net this month** (paid − expenses; can be below 0). The page cards equal the sum of the property cards.
- **Who:** every rentals role.
- **Status:** `Decided` — #170 owner ("property-wise or unit-wise", rentals-design §9), #157 (RENT-17/18), OD-07.
- **Source:** #30, #268, #391; `rent-advanced.js` (renderPropertyView, totalsCards).

### B-RENT-035 View by Property: one card per property
- **Behavior:** Properties A–Z. Each card: name; units by type ("6 flats · 3 commercial", or "No units yet."); "{occupied} occupied · {vacant} vacant" and "N late"; on the right "Still due this month" amount; below "This month: ₹X rent, ₹Y paid" and "expenses ₹Z" when it has expenses this month.
- **Who:** every rentals role.
- **Status:** `Decided` — rentals-design §9.
- **Source:** #30; `rent-advanced.js`; `rent-views.js` (propertySummaries).

### B-RENT-036 View by Property: a property's units
- **Behavior:** Tapping a card shows **‹ All properties**, the property's name, type counts and occupancy, the same cards for that property (without Received this month), and its units grouped by type in the order Flat, Commercial / shop space, Office, Godown, Other ("Flat (3)"), each A–Z.
- **Who:** every rentals role.
- **Status:** `Decided` — rentals-design §9.
- **Source:** #30; `rent-advanced.js` (renderPropertyDetail); `rent-views.js` (groupByType).

### B-RENT-037 A unit row (property and unit views)
- **Behavior:** Each unit: "Flat 2B" (with ", Property" in the unit view); tenant · "₹X/month, due on day D" · ⚡ tag · "Since dd/mm/yyyy", or "Vacant · ₹rent"; floor and size; a status badge (Vacant / Paid / Late / Part paid / Due) and the amount due; the unpaid months with "incl. electricity ₹A (U units)"; "Advance for next month: ₹X"; the increase notice with **Change rent** when due; buttons **Record payment**, **WhatsApp reminder** (when owed), **Meter reading** (meter tenancies with this month charged, when not yet entered or for owner/managers), **Receipts**; a vacant unit has **Add tenant**.
- **Who:** every rentals role.
- **Status:** `Decided` — rentals-design §9.
- **Source:** #30; `rent-advanced.js` (unitRowHtml, rowBadge).

### B-RENT-038 Unit status rules (RENT-10)
- **Behavior:** Vacant = no active tenancy. Otherwise: Late when the current tenant has an unpaid month past its due day; Paid when the current tenant owes nothing and this month is charged; Part paid when they owe and this month is partly paid; else Due. An occupied unit whose tenant owes nothing but has no charge this month (e.g. the tenancy starts next month) shows **Due** with ₹0. The amount due on a unit includes a former tenant's unpaid months on it; Late / Paid / Part paid describe only the tenant living there now.
- **Who:** every rentals role.
- **Status:** `As built` (current-tenant rule from the review of #30).
- **Source:** #30; `rent-views.js` (unitRows).

### B-RENT-039 View by Unit: filters, search, sort
- **Behavior:** Filters **All properties** / one property, **All types** / a type, status **All** / Occupied / Vacant / Late / Rent due; a search "Search unit or tenant" (matches unit, tenant and property names); a button **Most due first** ⇄ **Least due first** (default most due; ties by property then unit). Cards above show the totals of the shown rows (without expenses, net or Received). None match: "No units match." Typing keeps the focus in the search box.
- **Who:** every rentals role.
- **Status:** `Decided` — rentals-design §9.
- **Source:** #30; `rent-advanced.js` (renderUnitView, filterUnits); `rent-views.js` (filterRows).

### B-RENT-040 Moved-out tenants who still owe are listed once
- **Behavior:** In View by Property (the list, not a property's detail) and View by Unit, tenants who moved out owing are under a folded **More: moved out, rent still due (N)**, each with name, place · Moved out, amount, unpaid months, **Record payment** and **WhatsApp reminder**. They are not repeated under each property.
- **Who:** every rentals role.
- **Status:** `Decided` — D-023.
- **Source:** #548; `rent-advanced.js` (renderMovedOut).

### B-RENT-041 Opening This month at one property
- **Behavior:** A property screen's ⋯ › **This month** opens This month › View by Property already open at that property.
- **Who:** every rentals role.
- **Status:** `Decided` — D-023.
- **Source:** #366, #548; `rentals.js` (propertyMonth).

## Properties and units

### B-RENT-042 Properties list
- **Behavior:** Properties tab: **+ Add property** (filled) and one row per property A–Z: name; "N units · M let" ("1 unit · M let", or "No units yet."); "₹X owed" — what tenants of its units owe over all months, moved-out tenants included; and **Late** when one of them is late. Tap opens the property. Empty: "Start by adding a property and its units."
- **Who:** every rentals role.
- **Status:** `Decided` — D-023.
- **Source:** #366; `rent-pages.js` (renderProperties, propertyRows).

### B-RENT-043 Add or edit a property
- **Behavior:** Form: **Property name** (required, ≤ 80), **Address** (≤ 200), **Type**: House, Shop, Flat, Plot, Godown, Other (House preselected on Add). Empty name: "Enter a name"; too long: "Text is too long". Save shows "✓ Saved". A rename also updates the tenant pages of its tenants. Works offline.
- **Who:** every rentals role.
- **Status:** `Decided` — #170 scope (property kinds).
- **Source:** #10; `rent-pages.js` (addProperty, editProperty); `rent-math.js` (propertyError).

### B-RENT-044 A property's screen
- **Behavior:** Bar: **‹ Properties** and ⋯. Title, then "address · kind". **Units** with **+ Add unit**. Each unit A–Z: "Flat 2B", tenant name (or "Vacant") · "Floor: G" · "450 sq ft", the rent (tenancy rent, or the unit's rent when vacant), a Late or Due badge when the tenant owes. An occupied unit opens its tenant; a vacant one has **Let out** (किराये पर दें). Each unit's ⋯: **Edit** and, only when nobody lives there, **Remove**. Empty: "No units yet." Back from a tenant opened here returns to the property.
- **Who:** every rentals role.
- **Status:** `Decided` — D-023.
- **Source:** #366; `rent-pages.js` (renderProperty).

### B-RENT-045 A property's ⋯ menu
- **Behavior:** **This month** (B-RENT-041), **Expenses** (B-RENT-097), **Edit**, and **Remove** only when none of its units is occupied.
- **Who:** every rentals role.
- **Status:** `Decided` — D-023.
- **Source:** #366; `rent-pages.js` (renderProperty).

### B-RENT-046 Add or edit a unit
- **Behavior:** Form: **Unit name (e.g. Ground floor, Shop 2)** (required, ≤ 60), **Unit type**: Flat, Commercial / shop space, Office, Godown, Other (Flat preselected), **Monthly rent** (₹, ≥ 0, default 0), under **More: size, floor**: **Size in sq ft (optional)** (> 0, ≤ 10,00,000) and **Floor (optional)** (≤ 20). Errors: "Enter a name", "Enter a valid amount", "Size must be a number above 0 (sq ft)", "Text is too long". The unit's rent is the default for new tenancies; it does not change an existing tenancy's rent. Units saved before types existed count as Flat. Add unit also offers the tenant (B-RENT-061).
- **Who:** every rentals role.
- **Status:** `Decided` — owner, 26 Oct 2026 (rentals-design §9).
- **Source:** #30; `rent-pages.js` (unitDialog, addUnit, editUnit); `rent-views.js` (unitExtraError).

### B-RENT-047 Remove a property or a unit
- **Behavior:** **Remove** asks "Remove {name} and its units? Payments, receipts and expenses stay." or "Remove {unit} from {property}? Payments and receipts stay." (red **Remove**). Removing hides it (archived), never deletes money. A property with an occupied unit is refused: "A tenant still lives here. Move them out first." A removed unit whose former tenant still owes keeps counting in the totals and Outstanding, but is not counted as a unit and has no row.
- **Who:** every rentals role (the app and the server allow it; see suspects).
- **Status:** `Decided` — D-074 (removed unit's dues); removal itself `As built`.
- **Source:** #366; `rent-pages.js` (archiveProperty, archiveUnit); `rent-views.js` (unitRows); `firestore.rules` (validRentProperty).

### B-RENT-048 How places are named
- **Behavior:** Places read "Flat 2B, Gupta Bhawan" / "Shop 3, Gupta Bhawan": the type word is skipped when the unit name already starts with it. When a unit has no type, the property kind gives it (flat → Flat, shop → Shop, godown → Godown); in a house or plot no type word is guessed. Type words in Hindi on a Hindi screen.
- **Who:** everyone.
- **Status:** `Decided` — owner, 26 Oct 2026 (rentals-design §9).
- **Source:** #30; `rentals.js` (placeOf, knownType); `rent-views.js` (typedPlace).

## Tenants

### B-RENT-049 Tenants list
- **Behavior:** One row per tenant (moved-out and removed tenants are not in it): name, place (or "Not living in a unit"), the amount owed and Late / Part paid / Due when they owe. A search box "Search name, phone or unit" appears when there are more than 8 tenants (matches name, both phones and place). Default order: name A–Z. **+ Add tenant** for writers. Empty: "No tenants yet. Let out a vacant unit to add one."; no match: "No tenant matches."
- **Who:** every rentals role.
- **Status:** `Decided` — D-023.
- **Source:** #365; `rent-tenants.js` (renderTenants, listRows).

### B-RENT-050 Tenants Filter sheet
- **Behavior:** **Filter** opens a sheet: **Show** All / Owes / Late / Not in a unit, **Sort by** Name / Most due / Newest (newest start date first). A pick applies at once; the button reads "Filter ({n})" with how many are not default.
- **Who:** every rentals role.
- **Status:** `Decided` — D-023.
- **Source:** #365; `rent-tenants.js` (tenantFilters, tenantList).

### B-RENT-051 Moved out, link still on
- **Behavior:** A folded **Moved out (N)** lists moved-out tenancies whose tenant link is still on: name, "Moved out, link still on · Nov 2026" and a **Tenant link** button to turn it off.
- **Who:** owner and Rentals managers.
- **Status:** `Decided` — D-023, #170 (rentals-design §7).
- **Source:** #24, #365; `rent-tenants.js` (renderTenants).

### B-RENT-052 Add tenant
- **Behavior:** Form: **Tenant name** (required, ≤ 80), **Mobile number (10 digits)** (required), **Second number (optional)**, **Notes** (≤ 500), **Unit**: "No unit" then the vacant units grouped by property. A mobile is a 10-digit Indian number starting 6–9; "+91", a leading 0 and spaces are accepted and stored as 10 digits; else "Enter a 10-digit mobile number". With a unit picked, the start-a-tenancy form follows (B-RENT-060); with "No unit" the tenant is saved alone ("✓ Saved").
- **Who:** every rentals role.
- **Status:** `Decided` — owner, 26 and 30 Oct 2026 (rentals-design §10, §12).
- **Source:** #30, #50; `rent-tenants.js` (addTenant); `rent-math.js` (mobile10, tenantError).

### B-RENT-053 A tenant's screen
- **Behavior:** Bar: **‹ Tenants**, a WhatsApp icon and a compact **＋** (Record payment, writers) while they owe, and ⋯. Title, phones · place, notes. A box: "Owes ₹X" with status and the unpaid months oldest first ("Oct 2026: ₹8,000 Part paid Late", with "incl. electricity …"; with several tenancies, each month names its place), or "No rent due."; "Advance for next month: ₹X"; "Collect · {place}" buttons for other tenancies that owe. Then the **Tenancy** box (B-RENT-055). Back returns to the list.
- **Who:** every rentals role.
- **Status:** `Decided` — D-023 (tenant's own screen), #157 UX redesign.
- **Source:** #365, #524; `rent-tenants.js` (renderTenant); `rent-views.js` (tenantDues).

### B-RENT-054 A tenant's ⋯ menu
- **Behavior:** **Receipts**, **Deposit** (everyone); **Edit** (writers); **Agreement** (with a tenancy; owner and managers); **Tenant link** / **Make tenant link** (owner and managers; also for a moved-out tenancy with a link); **Change unit** (with a tenancy); **Remove** (only without a tenancy).
- **Who:** as stated.
- **Status:** `Decided` — D-023.
- **Source:** #365, #548; `rent-tenants.js` (renderTenant).

### B-RENT-055 The Tenancy box
- **Behavior:** "₹X/month, due on day D" with the electricity tag (⚡ meter / ⚡ included / ⚡ own meter), "Since dd/mm/yyyy", "agreement till Mar 2027", and "Rent increase due: 5% → ₹X" when due. Its ⋯: **Change rent**, **Meter reading** (meter tenancies whose month is charged, when not yet entered or for owner/managers), **Move out**. A tenant without a tenancy shows "Not living in a unit." and **Let out a unit**.
- **Who:** every rentals role.
- **Status:** `Decided` — #157 UX redesign (D-023).
- **Source:** #365; `rent-tenants.js` (renderTenant).

### B-RENT-056 Edit a tenant changes only name, phones and notes
- **Behavior:** Edit has name, mobile, second number and notes only; moving is **Change unit**, leaving is **Move out**. A changed name updates the tenant page. Same checks as Add.
- **Who:** every rentals role.
- **Status:** `Decided` — owner decision in the #157 UX redesign (rentals-design §17).
- **Source:** #365; `rent-tenants.js` (editTenant).

### B-RENT-057 Remove a tenant
- **Behavior:** Only for a tenant not in a unit. Asks "Remove {name}? Their payments, receipts and deposit stay." Removing hides them; their money stays; a moved-out tenant who still owes stays in To collect under the name saved on their months.
- **Who:** every rentals role.
- **Status:** `As built`.
- **Source:** #365; `rent-tenants.js` (archiveTenant).

### B-RENT-058 WhatsApp rent reminder
- **Behavior:** **WhatsApp** opens WhatsApp with one-language text: "Namaste {name} ji 🙏", "This is a gentle reminder about your rent.", "🏠 {place}", "Tenant since dd/mm/yyyy", "*Rent due:*", numbered months oldest first "1. Oct 2026 · ₹8,000" (a moved-out tenant only up to their last month), "*Total due: ₹X*", "Please pay by cash or online (UPI) at your convenience.", "See your rent history: {link}" when the link is on, "Thank you". On the tenant screen it covers every tenancy (an old unit after a change too). Without a saved phone: "No phone number saved for this tenant: choose the chat in WhatsApp", then WhatsApp opens to pick a chat.
- **Who:** every rentals role.
- **Status:** `Decided` — #170 scope ("one tap: a bilingual text"), owner text rule.
- **Source:** #10, #24; `rent-math.js` (buildRentReminderText); `rentals.js` (remind); `rent-tenants.js` (remindTenant).

## Starting a tenancy

### B-RENT-059 Where a tenancy starts
- **Behavior:** A tenancy starts from **Let out** on a vacant unit (title "Add tenant: Flat 2B, …", tenant picked or new), **Add unit** with "Occupied — add tenant now", **Add tenant** with a unit, or **Let out a unit** on a tenant without one (title "Move in", the first vacant unit preselected in a **Unit** list). No vacant unit: "No vacant unit. Add a unit under Properties first."
- **Who:** every rentals role.
- **Status:** `Decided` — owner, 26 and 30 Oct 2026 (rentals-design §10, §12).
- **Source:** #30, #50; `rent-unit.js` (toUnit); `rent-views.js` (moveTarget).

### B-RENT-060 Start-a-tenancy form
- **Behavior:** **Tenant**: "New tenant" or a tenant without a tenancy (A–Z); new: **Tenant name** and **Mobile number (10 digits)**. **Monthly rent** (filled with the unit's rent), **Start date** (today), **Security deposit** (₹, default 0) with "The agreed amount. Record the money received with Deposit on the Tenants page. It is not cash in the Aadhat drawer." Under **More: second phone, due day, yearly increase, electricity**: Second number, **Pro-rate first month (charge only the days from the start date)** (off), **Rent due on day (1–28)** and **Yearly increase (%)** (from Settings › Rentals, else 10 and 5), **Electricity** (B-RENT-069). A wrong field shows its message under it, opens More when needed and keeps the form open with what was typed.
- **Who:** every rentals role.
- **Status:** `Decided` — #157 redesign 6/8 (rentals-design §17), owner 26 Oct 2026 (§10).
- **Source:** #367; `rent-pages.js` (tenantSectionHtml, readTenantSection, checkTenantSection).

### B-RENT-061 Add unit with its tenant
- **Behavior:** Add unit has **Occupied — add tenant now**; ticked, the start-a-tenancy section appears and one Save creates the unit, the tenant, the tenancy and its first month, all or nothing. The tenant rent follows the unit rent while it is 0. For a new unit billed by meter: **Opening meter reading (optional)** and **Rate per unit** (from Settings › Rentals). Unticked, only the vacant unit is saved.
- **Who:** every rentals role.
- **Status:** `Decided` — owner, 26 Oct 2026 ("while adding the unit, we should be adding the tenant").
- **Source:** #30, #367; `rent-pages.js` (unitDialog, tenantCheck, addUnit); `rent-store.js` (moveIn).

### B-RENT-062 Start date limits
- **Behavior:** The start date must be a real date. A start more than 2 days back (India time) is refused for everyone but the owner: "A start date more than 2 days back needs the owner." The start month must be within the last 24 months and not after next month.
- **Who:** start older than 2 days: owner only (managers too are refused).
- **Status:** `Decided` — rentals-design §12 ("non-owners can't set a start date more than 2 days back").
- **Source:** #50; `rent-pages.js` (EDIT_DAYS); `rent-math.js` (moveInError); `firestore.rules` (rentLeaseCreateOk).

### B-RENT-063 Saved tenancy and the toast
- **Behavior:** Saving shows "✓ Tenant added. First month's rent: ₹X" when the start month has begun, else "✓ Tenant added. Rent starts from the start date." A unit taken meanwhile: "This unit is no longer vacant (another tenant was just moved in). Pick another unit."; a tenant moved meanwhile: "This tenant's unit was just changed on another phone. Check the list and try again." A new tenant into a vacant unit works offline; an existing tenant needs the internet: "No internet. Moving in a tenant who is already listed, or changing a unit, needs a connection: try again when online." A tenant has at most one active tenancy.
- **Who:** every rentals role.
- **Status:** `Decided` — rentals-design §12.
- **Source:** #50, #54; `rent-pages.js` (saveMoveIn); `rent-store.js` (moveIn).

### B-RENT-064 First month's rent (RENT-11)
- **Behavior:** The first charged month is the start date's month. Default: the full monthly rent, even after the due day. With "Pro-rate first month": rent × (days from the start date to month end, both included) ÷ days in the month, rounded to the rupee (₹9,000 from 16 Nov (30 days) → ₹4,500). Later months: full rent. Late follows its due day.
- **Who:** every rentals role.
- **Status:** `Decided` — owner, 26 Oct 2026 (rentals-design §10: "First month full by default, optional pro-rating").
- **Source:** #30; `rent-math.js` (firstMonthRent).

### B-RENT-065 Tenant link made automatically for new tenancies
- **Behavior:** When Settings › Rentals "Make a tenant link for new leases" is on, a tenancy started by the owner or a manager gets its tenant link right away (a failure never blocks the move-in). A member's move-in makes no link.
- **Who:** owner and Rentals managers.
- **Status:** `As built` — rentals-design §8 (no owner record for this detail).
- **Source:** #29; `rent-link.js` (linkNewLease); `rent-settings.test.js`.

## Rent changes, meter and electricity

### B-RENT-066 Change rent
- **Behavior:** Tenancy ⋯ › **Change rent**: **Monthly rent** (filled with the increased rent when an increase is due, with the notice above), **Rent due on day (1–28)**, **Yearly increase (%)**, **Electricity** (and meter number for own meter), and "The yearly increase is only a reminder. Change the rent here after agreeing with the tenant; it applies from next month's rent." The new rent applies to months not yet charged (from next month when this month is already charged). Errors: "Enter a valid amount", "Due day must be between 1 and 28", "The yearly increase must be between 0 and 100%". Saved: "✓ Saved".
- **Who:** every rentals role.
- **Status:** `Decided` — owner, 25 Oct 2026 (rentals-design §6 item 5).
- **Source:** #10; `rent-tenants.js` (editLease).

### B-RENT-067 Yearly increase reminder (RENT-6)
- **Behavior:** One year after the start date (or 12 months after the month a changed rent applied from), "Rent increase due: 5% → ₹10,500" shows on the tenancy, the unit row and Needs attention; new rent = round(rent × (1 + %/100)), % per tenancy (default 5). It is never applied automatically; saving Change rent (with or without a new amount) restarts the year. 0% never reminds; moved-out tenancies never remind.
- **Who:** every rentals role.
- **Status:** `Decided` — owner, 25 Oct 2026 (rentals-design §6 item 5).
- **Source:** #10, #30; `rent-math.js` (increaseDue).

### B-RENT-068 Agreement terms
- **Behavior:** Tenant ⋯ › **Agreement** ("Rent agreement"): "Started Apr 2026 · yearly increase 5%", **Agreement ends (month)** (not before the start; empty = no end) and **Notice period (months)** (0–12 whole). Errors: "The agreement can't end before it starts.", "Notice period: 0 to 12 whole months." The tenancy shows "agreement till Mar 2027"; notice by = end month − notice months.
- **Who:** owner and Rentals managers (a member's edit keeps them as stored).
- **Status:** `As built` — #157 phase 3 (rentals-design §16; no owner record for this detail).
- **Source:** #293; `rent-report.js` (editAgreement); `rent-math-report.js` (agreementError, noticeBy).

### B-RENT-069 Electricity modes
- **Behavior:** Per tenancy: **Included in rent**, **Meter, billed by us** or **Own meter (tenant pays directly)** (with an optional **Meter / consumer number**, ≤ 40). On a new tenancy it defaults to Meter when a rate is known (the unit's or Settings), else Included. Tenancies saved before modes existed bill by meter. Only Meter has readings.
- **Who:** every rentals role.
- **Status:** `Decided` — owner, 26 Oct 2026 ("also if electricity is paid separately", rentals-design §10).
- **Source:** #30; `rent-pages.js` (elecFieldsHtml); `rent-math.js` (elecMode).

### B-RENT-070 One meter reading
- **Behavior:** **Meter reading: Dec 2026** on this month's charge only: **Previous reading** (the unit's last reading, locked once known), **Current reading**, **Rate per unit** (₹; the unit's rate, else Settings; locked for members once the unit has one), and "Electricity = (current − previous) × rate, added to this month's rent. Saving again replaces it." Not meter: "Electricity isn't billed by meter for this tenant". A blank field is refused, never read as 0: "Check the meter readings: current must be at least the previous reading, and the rate 0 or more". Saved: "✓ Electricity ₹904 (123 units) added to this month's rent". A reading that would make the month less than already paid: "More than this is already paid for the month; the electricity can't lower it below that".
- **Who:** every rentals role; replacing an entered reading owner and managers only ("This month's reading is saved. Only the owner or a manager can change it.").
- **Status:** `Decided` — owner, 25 Oct 2026 (rentals-design §6 item 6); blank-field rule #386.
- **Source:** #10, #386; `rent-tenants.js` (meter); `rent-math.js` (meterBill, applyMeter).

### B-RENT-071 Electricity amount (RENT-7)
- **Behavior:** units = current − previous (2 decimals); amount = units × rate, whole rupees half-up (123 × ₹7.35 = ₹904.05 → ₹904). The month's amount becomes rent + electricity; saving again replaces it. A meter bill added after an advance does not take from that advance.
- **Who:** —
- **Status:** `Decided` — MONEY-ROUND (#129, owner 1 Nov 2026).
- **Source:** `rent-math.js` (meterBill); `utils/calc/billing.js` (meterAmount).

### B-RENT-072 Meter readings to enter (REM-7) and the sheet
- **Behavior:** Needs attention shows "Meter readings: N to enter" for active meter tenancies whose month is charged without electricity. Tapping opens **Meter readings · Dec 2026** with "Enter this month's readings. Empty rows are skipped; each reading is saved on its own." One row per tenancy ("place · name"): "Previous reading 1,234" (or a field when unknown), **Current reading**, the rate folded as "Rate ₹7.35/unit" (a field when unknown), and a live "123 units × ₹7.35 = ₹904". Nothing to enter: "Every meter reading for this month is entered."
- **Who:** every rentals role (same locks as one reading).
- **Status:** `Decided` — #157 redesign 7/8 (rentals-design §17).
- **Source:** #368; `rent-meter.js`; `rent-views.js` (meterPending).

### B-RENT-073 Saving the meter sheet
- **Behavior:** Save checks every filled row first; a bad row keeps the sheet open at it; no reading at all: "Enter at least one reading.". Then each row is saved on its own. A reading entered meanwhile on another phone is kept ("Entered on another phone meanwhile; not changed"), even for a manager. All saved: "✓ Meter readings saved: N. Electricity ₹X added"; some failed: "{saved} saved, {failed} not saved." and a ✓/✗ list by place.
- **Who:** every rentals role.
- **Status:** `Decided` — #157 redesign 7/8.
- **Source:** #368, #386; `rent-meter.js` (check, showMeters).

## Record payment

### B-RENT-074 Record payment form
- **Behavior:** Title "Record payment · {name}". **Amount** (₹) filled with the oldest unpaid month's due; chips **Oldest month ₹X** and, with more than one unpaid month, **All due ₹Y** (both also select the oldest month). **Paid by**: **Cash** (default), **UPI**, **Bank transfer**, **Cheque**. Folded **More: month, reference, date**: **Month** (unpaid months "Oct 2026 · ₹8,000"; choosing one fills its due), **Reference (optional)** (≤ 60), **Date** (today). More opens by itself when a non-default value is in it.
- **Who:** every rentals role.
- **Status:** `Decided` — D-023 / #157 redesign 3/8.
- **Source:** #363; `rentals.js` (pay, fillAmount, fillDue, payMode).

### B-RENT-075 Payment amount rules
- **Behavior:** The amount is rounded to whole rupees, half-up, except exactly a due with paise, which is paid as it is. Zero, negative or not a number: "Enter a valid amount". A month takes at most 12 payments: "This month already has 12 payments; ask a manager to correct it". A refused amount keeps the form open with the message under the amount and saves nothing.
- **Who:** every rentals role.
- **Status:** `Decided` — MONEY-ROUND (#129).
- **Source:** #363; `rent-math.js` (applyPayment); `rentals.js` (pay, again).

### B-RENT-076 Paying more than the month's due pays oldest first
- **Behavior:** When the amount is more than the chosen month's due, the note "More than the month's due pays the unpaid months oldest first; only what is left after the latest month is carried to next month as an advance." shows, and Save first asks "That is more than the month's due. It will pay the unpaid months oldest first: Oct 2026: ₹8,000 · Nov 2026: ₹2,000 · Advance for next month: ₹500. Save?" (**Record payment** / Cancel; Cancel saves nothing). Each month gets its own payment and receipt.
- **Who:** every rentals role.
- **Status:** `As built` — #157 (orchestrator choice 1 Nov 2026, not the owner; RENT-5/RENT-16). The advance itself is B-RENT-077.
- **Source:** #264; `rent-math.js` (payOldestFirst); `rentals.js` (pay).

### B-RENT-077 Advance carried forward (RENT-16)
- **Behavior:** What is left after every unpaid month becomes an advance only when the last month paid is the active tenancy's latest charged month; otherwise more than all unpaid months is refused: "The amount is more than all unpaid months (an advance needs the latest month to be unpaid)". There is no paying ahead when nothing is due. When next month is charged it starts paid from the advance (at most its amount, no receipt) and any rest carries on. Shown as "Advance for next month: ₹X" on rows, the receipt and the tenant page.
- **Who:** every rentals role.
- **Status:** `Decided` — owner, 1 Nov 2026 ("an overpayment on a month becomes an advance applied to the next month's charge automatically", #157).
- **Source:** #264; `rent-math.js` (applyPayment, withAdvance); `rent-store.js` (chargeLease).

### B-RENT-078 After saving a payment
- **Behavior:** One payment: "✓ Payment of ₹X saved" (+ "(₹Y carried to next month as an advance)") and its receipt opens. Several months: "✓ N payments saved" and the tenant's Receipts list opens. A second tap while saving is ignored. Failure: "Payment not saved. It needs the internet; try again."; a part failing midway: "Only {n} of the payments were saved. Check the months and record the rest again."
- **Who:** every rentals role.
- **Status:** `As built` (#95 for the double tap).
- **Source:** #363, #47; `rentals.js` (savePayment).

### B-RENT-079 Payment saved without a receipt
- **Behavior:** If the receipt cannot be issued, the payment is still saved; the toast is a warning "Payment saved, but no receipt was issued — tap Issue receipt" (or "{n} payments saved, but some have no receipt yet — tap Issue receipt") and the tenant's Receipts list opens with that payment under **Payments without a receipt**.
- **Who:** every rentals role.
- **Status:** `Decided` — rentals-design §11 ("a receipt problem never blocks a payment").
- **Source:** #47, #52; `rent-store.js` (recordPayment); `rentals.js` (savePayment).

## Receipts

### B-RENT-080 One receipt per payment, numbered R-year-number
- **Behavior:** Every payment recorded with Record payment gets its receipt in the same save: number "R-2026-0001", one series per year (India time, by the server's clock), unique and without gaps; two people paying at once both get numbers. Months paid from an advance or from the deposit get no receipt and are never listed as missing one.
- **Who:** every rentals role.
- **Status:** `Decided` — owner, 30 Oct 2026 (rentals-design §11), RENT-12.
- **Source:** #47, #52; `rent-store.js` (recordPaymentOnce, putReceipt, receiptRetry); `rent-math.js` (receiptNo).

### B-RENT-081 What a receipt shows
- **Behavior:** Plain, non-GST. Header: Settings › Rentals header (else the business name) and address — always the current settings, not stored; "Rent receipt R-…", "Date: dd/mm/yyyy", "Tenant: {name}", the place. Lines: Month, Rent, (meter months only) Meter reading "prev to curr", Units "U × ₹rate per unit", Electricity; **Total**; Paid earlier (when > 0); **Paid now**; Advance for next month and **Total received** (when there is an advance); Paid by (Cash / Online (UPI) / Online (bank) / Cheque); Ref (only when there is one); **Balance due**. Then "Received by: {name}" and "Thank you". Amounts with paise when there are any.
- **Who:** everyone who sees it.
- **Status:** `Decided` — owner, 25 and 30 Oct 2026 (non-GST, rentals-design §6 item 3, §11).
- **Source:** #47, #264; `rent-receipt.js` (receiptRows, headLines).

### B-RENT-082 Receipt screen and sharing
- **Behavior:** The receipt opens with a preview and **WhatsApp** (sends the text to the tenant's number, with "See your rent history: {link}" when the link is on). **More options**: **Print** (the 58 mm printer, else the image preview), **Image** (PNG), **PDF** (one page), and **Cancel receipt** for owner and managers on a receipt not yet cancelled.
- **Who:** every rentals role; Cancel owner and Rentals managers.
- **Status:** `Decided` — rentals-design §11; #157 redesign 3/8 (WhatsApp first).
- **Source:** #47, #363; `rent-receipt.js` (showReceipt, action).

### B-RENT-083 Cancel a receipt
- **Behavior:** "Cancel receipt R-…?" with "The receipt stays in the list, marked cancelled. The payment is not changed." and **Reason (required)** (≤ 200); Save stays off until a reason is typed. Done: "Receipt R-… cancelled". The receipt keeps its number and shows "CANCELLED" (text, image, dialog with the reason); the payment and all totals are unchanged; the tenant page drops that receipt number. A receipt is never edited or deleted.
- **Who:** owner and Rentals managers.
- **Status:** `Decided` — rentals-design §11.
- **Source:** #47, #52; `rent-receipt.js` (voidReceipt); `rent-receipt-store.js` (voidReceipt).

### B-RENT-084 A tenant's Receipts list and Issue receipt
- **Behavior:** **Receipts: {name}** lists the newest 60 receipts, newest first ("R-… [CANCELLED] / date · month · amount" with **View**), and above them **Payments without a receipt** (open months, this month and the last 12 months of each current tenancy) with **Issue receipt**, then "Newest first. A payment saved without a receipt is listed above with Issue receipt." Issuing takes the next number, shows "Receipt R-… issued" and opens it; "Received by" stays the person who took the money. None: "No receipts yet."
- **Who:** every rentals role; members see and issue only for their own payments, owner and managers for anyone's.
- **Status:** `Decided` — rentals-design §11.
- **Source:** #52; `rent-receipt.js` (showHistory, issue); `rent-receipt-store.js` (withoutReceipt, issueReceipt).

## Moving out and changing unit

### B-RENT-085 Move out
- **Behavior:** Tenancy ⋯ › **Move out** asks "Move {name} out of {place}" with "Rent stops after the last month (this month or earlier). Unpaid months up to it stay due; unpaid later months are removed." and **Last month of rent** (this month by default, not later than this month, not before the start). Missing months up to it are charged first. A later month with a payment stops it: "A month after the last month already has a payment. Choose a later last month." Saved: "✓ Saved"; the unit becomes vacant; unpaid months stay due and the tenant stays in To collect as Moved out.
- **Who:** every rentals role; ending before the last charged month owner and managers only ("Only the owner or a manager can end the rent before the last charged month").
- **Status:** `Decided` — #170 (rentals-design §3.3, §12).
- **Source:** #10; `rent-tenants.js` (moveOut); `rent-store.js` (endLease, endInTx).

### B-RENT-086 Advance at move-out goes to the deposit
- **Behavior:** Right after a move-out, an advance left on the last month (plus a later month paid only from the advance, given back) is added to the tenant's deposit as *received, From advance*: "The advance of ₹X was added to the deposit." Then, if a deposit is held, the deposit ledger opens to adjust or refund it. If that step failed (offline), Deposits held lists it under "Advance not used (moved out)" with **Add to deposit**.
- **Who:** every rentals role.
- **Status:** `Decided` — #157 (rentals-design §14).
- **Source:** #264; `rent-deposit.js` (afterMoveOut, advanceAction); `rent-deposit-store.js` (advanceToDeposit).

### B-RENT-087 Change unit: the form
- **Behavior:** Tenant ⋯ › **Change unit**: "Change unit" with the vacant units (current unit shown "(now)"), rent (new unit's), start date (= move date), deposit; due day, yearly % , deposit and electricity mode kept from the old tenancy; the first-month pro-rate box is hidden. **Pro-rate move month** (ticked) shows "Old unit, Oct 2026 (till 15/10/2026)" and "New unit, Oct 2026 (from 16/10/2026)" amounts, refilled when date or rent change, with "Worked out from the days in each unit. Only an owner or manager can change the amounts." (or "Moving on the 1st: nothing is charged for the old unit in Oct 2026.").
- **Who:** every rentals role; the amounts are editable for owner and managers only (0 … that month's rent: else "Enter amounts from 0 up to that month's rent.").
- **Status:** `Decided` — lead's default 30 Oct 2026 and owner (rentals-design §12, RENT-13).
- **Source:** #50, #54; `rent-unit.js` (toUnit, fillSplit, splitHtml).

### B-RENT-088 Change unit: the move month amounts (RENT-13)
- **Behavior:** Move on day D (not the 1st): old unit = round(R × (D − 1) ÷ days in month) (from its own start day when that month was its pro-rated first month) + that month's electricity; new unit = round(new rent × (days − D + 1) ÷ days). Example: ₹6,000 both, move 16 Oct (31 days): old ₹2,903, new ₹3,097. Move on the 1st: the old tenancy ends with the month before and the new unit pays the full month. Unticked: both units the full month ("Both units are charged the full rent for {month}."). Already paid more than the old share: the month closes at what is paid; fully paid: left as it is.
- **Who:** every rentals role.
- **Status:** `Decided` — rentals-design §12 (RENT-13).
- **Source:** #50, #54; `rent-math-ledger.js` (moveMonthRent, oldMonth, moveMonthSplit, changeUnitPlan).

### B-RENT-089 Change unit: confirm and result
- **Behavior:** A confirm names the tenant, both units and date: "Move {name} from {from} to {to} on {date}? The rent for {from} ends with {month}: its months stay in the records and its unpaid rent (₹…) is still due …", plus the split, "already paid" or "closed at" sentence, and "The advance of ₹X pays the new unit's first month." when there is one. Saved: "✓ Unit changed. First month's rent in the new unit: ₹X" (+ "The tenant link now shows the new unit, with the old unit's months.", "The old unit's month was already paid, …" / "… was closed at the ₹X already paid."). A member cannot move back into a month already charged for the old unit: "Moving back into a month already charged for the old unit needs the owner or a manager."; bad date: "The move date must be in or after the tenant's start month and not after this month". Needs the internet.
- **Who:** every rentals role.
- **Status:** `Decided` — rentals-design §12, §14.
- **Source:** #50, #264, #364; `rent-unit.js` (changeDialog, changeUnit).

### B-RENT-090 Change unit keeps the tenant's history, link and deposit
- **Behavior:** The old tenancy's months stay (its unpaid months stay due and collectable); the tenant screen lists dues of both units. The deposit stays with the tenant. A tenant link moves to the new unit (same link), keeping the old unit's months tagged with that place, receipt numbers and the original "since" date.
- **Who:** every rentals role.
- **Status:** `Decided` — rentals-design §12, §13.
- **Source:** #50; `rent-unit.js` (movedSnapshot).

## Security deposit

### B-RENT-091 Deposit ledger screen
- **Behavior:** Tenant ⋯ › **Deposit** (जमानत), for any tenant (also moved out): "Security deposit: {name}", cards **Agreed deposit** (the tenancy's agreed amount, when there is a tenancy) and **Deposit held**, "Money held for the tenant until they leave. It is not cash in the Aadhat drawer.", the entries newest first ("dd/mm/yyyy · Received · Cash: ₹10,000 · note · by"), and buttons **Deposit received**, **Adjust against dues** (when something is held and the tenant has an unpaid month), **Refund deposit** (when something is held). Empty: "Nothing recorded yet."
- **Who:** every rentals role.
- **Status:** `Decided` — owner, 1 Nov 2026 (#157, rentals-design §13).
- **Source:** #261; `rent-deposit.js` (showDeposit).

### B-RENT-092 Deposit held (RENT-14)
- **Behavior:** Held = received − adjusted − refunded, never below 0. The agreed deposit on the tenancy is only a note, not money.
- **Who:** —
- **Status:** `Decided` — #157.
- **Source:** `rent-math-ledger.js` (depositHeld).

### B-RENT-093 Adding a deposit entry
- **Behavior:** Form shows "Deposit held: ₹X", **Amount**, **Paid by** (Cash/UPI/Bank transfer/Cheque; not for an adjustment), **Date** (today; an invalid date becomes today), **Notes** (≤ 200); an adjustment also picks the **Month**. Filled in: received = the agreed deposit while nothing is held (else empty); refund = all held; adjust = the month's due when held covers it, else held in whole rupees. Whole rupees (except exactly a due or held with paise). Over the limit: "That is more than the deposit held (or more than the month's due)." Saved: "✓ Saved ₹X. Deposit held: ₹Y" and the ledger reopens. At most 24 entries: "This tenant's deposit record is full. Ask the owner to remove an old entry." Needs the internet.
- **Who:** every rentals role (signed with their name).
- **Status:** `Decided` — #157 (rentals-design §13).
- **Source:** #261; `rent-deposit.js` (action); `rent-math-ledger.js` (depositEntry, depositFill).

### B-RENT-094 Adjusting the deposit pays the month
- **Behavior:** **Adjust against dues** pays the chosen month from the deposit in the same save: the month's paid, due and status include it (mode *deposit*), with no receipt, and it is not new money in Received this month.
- **Who:** every rentals role.
- **Status:** `Decided` — owner, 1 Nov 2026 ("adjustments against dues at move-out").
- **Source:** #261; `rent-deposit-store.js` (addDepositEntry).

### B-RENT-095 Owner edits or removes a deposit entry
- **Behavior:** Received and refunded entries (not adjustments, not ones from an advance) have **Edit** (amount, date, notes) and **Remove** (asks "Remove this? It will no longer be shown."). An entry added meanwhile on another phone is kept; a changed entry: "This entry was changed on another phone. Open the deposit again."; held can never go below 0. An adjustment is corrected on its month instead.
- **Who:** owner only.
- **Status:** `Decided` — #157 (rentals-design §13).
- **Source:** #261; `rent-deposit.js` (ownerChange); `rent-deposit-store.js` (changeDepositEntry).

### B-RENT-096 Deposits held (RENT-15)
- **Behavior:** Reports › **Deposits held**: **Total deposits held** and every tenant with a deposit held, A–Z, "Name: ₹X" with **Deposit**; none: "No deposit is held." Below, **Advance not used (moved out)** with **Add to deposit** for advances left on ended tenancies of tenants with no active tenancy.
- **Who:** every rentals role.
- **Status:** `Decided` — #157; D-023 (moved to Reports).
- **Source:** #261, #264, #369; `rent-deposit.js` (showHeld, advLeftHtml).

## Property expenses

### B-RENT-097 Expenses of a property
- **Behavior:** Property ⋯ › **Expenses** (or a property in Reports): "Expenses: {name}", **Expenses this month · Dec 2026** total, "Money spent on the property. It is not from the Aadhat cash drawer and not an Aadhat expense.", **Add expense**, then the newest 60 by date: "date · category · unit or Whole property (or Removed unit) · mode: ₹X · note · by". Empty: "No expenses recorded yet."
- **Who:** every rentals role.
- **Status:** `Decided` — owner, 1 Nov 2026 (#157, rentals-design §15).
- **Source:** #268; `rent-expense.js` (showExpenses).

### B-RENT-098 Add an expense
- **Behavior:** **Category**: Repairs (default), Property tax, Maintenance / society, Insurance, Broker, Other; **Unit**: Whole property (default) or one of its units; **Amount** (whole rupees, > 0, at most ₹10,00,00,000); **Date** (today); **Paid by** (Cash default); **Notes** (≤ 200). Bad amount: "Enter a valid amount"; bad date: "Choose a valid start date". Saved: "✓ Expense of ₹X saved"; the list reopens. Works offline.
- **Who:** every rentals role.
- **Status:** `Decided` — #157.
- **Source:** #268; `rent-expense.js` (action); `rent-math-ledger.js` (expenseError); `firestore.rules` (validRentExpense).

### B-RENT-099 Owner edits or removes an expense
- **Behavior:** Each expense has **Edit** and **Remove** (asks "Remove this? It will no longer be shown."). An expense on a unit removed since stays on it ("Removed unit") when edited.
- **Who:** owner only.
- **Status:** `Decided` — #157.
- **Source:** #268, `512583e4`; `rent-expense.js` (action).

### B-RENT-100 Expenses this month and net (RENT-17, RENT-18)
- **Behavior:** Expenses count in the month of their date. Net this month = this month's rent paid (RENT-2) − expenses; it can be negative and is not a profit figure.
- **Who:** —
- **Status:** `Decided` — #157.
- **Source:** `rent-math.js` (expenseTotals, netOf).

## Reports

### B-RENT-101 Reports tab
- **Behavior:** **Reports**: **Yearly report** ("Rent, collected, due, expenses and net for each property and month"; owner and managers only), **Deposits held** ("Every deposit held and advance left, with the total"), then **Expenses this month · Dec 2026** with each property A–Z and its amount (tap opens its expenses). No properties: "No properties yet."
- **Who:** every rentals role; Yearly report owner and Rentals managers.
- **Status:** `Decided` — D-023 (Reports always a tab; deviation: for every rentals role).
- **Source:** #369, #548; `rentals.js` (renderReports).

### B-RENT-102 Yearly report (RENT-19)
- **Behavior:** "Yearly report · FY 2026-27": a year pick (this year and the 3 before), **Show calendar year** / **Show financial year** (switching resets to the current year), cards **Collected**, **Expenses**, **Net**, the help "Each month counts its own rent: collected = paid on that month's rent (also later), expenses by their date. Net = collected − expenses. For the CA: rent received and property tax.", and per property (A–Z) a table of the 12 months (April–March, or Jan–Dec) and **Year total**, columns Rent, Collected, Due, Expenses, of which property tax, Net. A property removed during the year keeps its name. More than 3,000 charges or expenses: "Totals not complete" warning. No properties: "No rent or expenses in this year." A year read is reused for 10 minutes.
- **Who:** owner and Rentals managers.
- **Status:** `As built` — #157 phase 3 (rentals-design §16).
- **Source:** #293; `rent-report.js` (showYearReport, reportHtml); `rent-math-report.js` (yearReport, reportMonths).

### B-RENT-103 Yearly report CSV
- **Behavior:** **Download CSV**: one row per property and month ('YYYY-MM'), then that property's total; headers in the CSV language (English when "CSV in English" is on); file `{app}_rent_fy_2026.csv` or `_rent_year_2026.csv`. The download is written in the audit log.
- **Who:** owner only.
- **Status:** `As built` — #157 (rentals-design §16).
- **Source:** #293; `rent-report.js` (downloadCsv).

## Tenant link (public page)

### B-RENT-104 Making, sharing and turning off a tenant link
- **Behavior:** Tenant ⋯ › **Make tenant link** / **Tenant link**: "Tenant's rent-history link" with "A read-only page with only this tenant's months: rent, electricity, paid and due. No login. Anyone with the link can see it, so send it only to the tenant." No link: **Make tenant link** ("✓ Link ready"). With a link: the address, **Send on WhatsApp** ("Your rent history: {url}" to the tenant), **Copy link** ("✓ Link copied", or the link in a toast if copying fails), **New link** (asks "Make a new link? The old link stops working." / **Make new link**), **Turn off link** (asks "Turn off the link? The tenant will no longer be able to open it."; "✓ Link turned off"). Needs the internet; a moved-out tenant's link keeps working until turned off.
- **Who:** owner and Rentals managers.
- **Status:** `Decided` — owner, 25 Oct 2026 ("a link to see the history of the rents, but only for their property", rentals-design §7).
- **Source:** #24; `rent-link.js` (shareLink, linkAction).

### B-RENT-105 The tenant's page
- **Behavior:** `/r/<token>` opens without login: business name, "Rent history: {tenant}", the place, "Tenant since …", the electricity note ("Electricity is included in the rent." / "Electricity: your own meter, paid by you to the board."), a "Moved out. Last month: …" banner, cards Rent, Due on day, Total due, Paid (shown months), Deposit held (only when > 0), then up to 36 months newest first: Rent, Electricity (U units), Total, Paid, **Due**, Advance for next month, "Paid on: date · ₹amount · Receipt R-…", and the status (Paid / Part paid / Due / Late, worked out when the page opens). Language from the browser with a हिंदी / English toggle (remembered), **Print**. No phone numbers, other tenants or names of staff. Unknown or turned-off: "This link is not available. It may have been turned off. Please ask for a new link."; failure: "Could not load. Check the internet and try again."
- **Who:** anyone with the link.
- **Status:** `Decided` — owner, 25 Oct 2026 (rentals-design §7).
- **Source:** #24, #47, #261; `www/r/rent-history.js`; `rent-public.js`.

### B-RENT-106 The tenant page is kept current
- **Behavior:** Every charge, payment, meter reading, rent change, receipt issue or cancel, deposit entry, move-out and rename updates the tenant page in the same save. A cancelled receipt's number disappears from it.
- **Who:** —
- **Status:** `Decided` — rentals-design §7.
- **Source:** #24; `rent-store.js` (readPublic, withMonth users).

## Settings › Rentals

### B-RENT-107 Settings › Rentals: defaults for new tenancies
- **Behavior:** **Defaults for new leases** ("Filled in when a tenant moves in. Existing leases keep their own values."): **Rent due on day (1–28)** (10), **Yearly increase reminder (%)** (5), **Electricity rate per unit** (₹, blank = "Not set"), **Make a tenant link for new leases** (off; "The tenant can see their own rent history, read-only. You can turn it off any time."). **Receipts and tenant pages**: **Header** (≤ 80, placeholder "Business name"), **Address on receipts** (≤ 200), "Shown at the top of rent receipts and the tenant's rent history. Blank = the business name." **Save** shows "✓ Saved". An invalid number is saved as the default (e.g. due day 31 → 10). Unreadable settings: the built-in defaults are used and move-ins still work.
- **Who:** visible to every rentals role; editable by owner and Rentals managers (others see the fields disabled and "Only the owner or a rentals manager can change these.").
- **Status:** `As built` — rentals-design §8.
- **Source:** #29; `rent-settings.js`; `rent-math.js` (normalizeRentSettings); `utils/settings-sections.js` (settingsView).

## Reminders outside the page

### B-RENT-108 Rent reminders in the 🔔 bell
- **Behavior:** People with a rentals role see, above the notifications, "Rent due ₹X" ("N units owe rent · L late · As the Rent page showed it on …") and each lease reminder ("place · tenant: agreement ends …"). The badge counts the ones not seen on this phone; the rent item comes back each month and again once something is late. Tapping opens This month (rent) or Tenants (lease items). Nothing shows when Rentals wasn't opened this month on this phone.
- **Who:** every rentals role.
- **Status:** `As built` — #157 (rentals-design §16, REM-2/REM-4).
- **Source:** #358; `www/js/modules/notifications.js` (rentRowsHtml); `utils/reminders.js` (rentBellItems).

### B-RENT-109 Rent reminders are not on Aadhat's Today
- **Behavior:** Aadhat's Today shows no rent due and no agreement / increase reminders; they are on Rentals › This month › Needs attention, the bell and the phone notification.
- **Who:** —
- **Status:** `As built` (#554).
- **Source:** #554 (`2031034a`); `www/js/modules/day.js` (renderReminders comment).

### B-RENT-110 Rent due phone notification
- **Behavior:** When the Rent notification type is on, rentals roles get "Rent due" / "₹X due from N units" on each due day of the tenancies that owe, at the summary time, from what the Rent page last saw this month.
- **Who:** every rentals role.
- **Status:** `As built` (see the notifications spec).
- **Source:** `www/js/utils/phone-reminders.js` (planReminders); `www/js/modules/phone-notify.js`.

## Records

### B-RENT-111 Who wrote what is recorded
- **Behavior:** Every Rentals record carries who changed it last; payments, deposit and expense entries carry the writer's name. The audit log gets RENT_PAYMENT, RENT_METER, RENT_CHANGE, RENT_MOVE_IN, RENT_MOVE_OUT, RENT_UNIT_CHANGE, RENT_LINK_ON/OFF, RENT_RECEIPT_ISSUE/VOID, RENT_DEPOSIT(_EDIT), RENT_ADVANCE_TO_DEPOSIT, RENT_EXPENSE(_EDIT/_DELETE), RENT_SETTINGS and RENT_REPORT_CSV; a failed audit entry never stops the save.
- **Who:** every rentals role.
- **Status:** `Decided` — #170 scope ("Audit: every create/edit/delete of lease, payment, deposit").
- **Source:** `rentals.js`, `rent-*.js` (AuditService.log); `firestore.rules` (rentWriterOk, rentAuditOk).

### B-RENT-112 Correcting a month's amount has no screen
- **Behavior:** There is no screen to correct a month's amount or a payment; a wrong payment is answered by cancelling its receipt and recording correctly, a wrong deposit adjustment by a new entry. (The server would allow an owner or manager to correct a month.)
- **Who:** —
- **Status:** `As built`.
- **Source:** `rentals.js`, `rent-tenants.js` (no such action); `firestore.rules` (rentChargeUpdateOk, mgr branch).
