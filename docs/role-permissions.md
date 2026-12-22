# Roles & access: what each role may see and do (#84)

Owner decision on #84: *"Give owners access to control this from the app itself. Role wise."*
Owner decision on #87: *non-owner users may edit or delete a bill for 2 days.* Since #75 bills are
**voided** instead of deleted (same people, same window; see "Void and edit records").

The owner sets, per role, which pages and numbers managers and members see, how far back
History goes and for how many days bills can be changed. Screen: **Settings › Team › Roles & access**
(owner only, English and Hindi; route `settings-team`, old `settings-roles`). The same card lists **People**: each
approved user's Aadhat role (approved and changed in Settings › Team) and Rentals role (`users/{uid}.rentRole`,
changed right there; this replaced the old Rentals › Access page, whose route now opens this card).

The app has two businesses: **Aadhat** (आढ़त; stored and coded as `shop`, e.g. the switcher key, the
`role` field and `settings/app`) and **Rentals**. Only the name on screen is Aadhat; ids, collections and
permission ids keep `shop`.

## Roles

| Stored value | Shown as | Configurable | Notes |
|---|---|---|---|
| `owner` | Owner / मालिक | no | Always sees and does everything; no edit window. Every change still keeps its record, enforced by the rules (OD-14, see "The owner's own changes"). There may be several owners, never none (see "Owners"). |
| `manager` | Manager / मैनेजर | yes | The spec's "admin". The name stays `manager`. |
| `staff` | Member / सदस्य | yes | The stored value stays `staff` (rules, profiles); the UI never says "staff". |

No new roles, no custom role names and no custom claims (custom claims need Cloud Functions,
which the Spark plan does not have). Role templates and time-limited roles stay in #167.

## Permission list

"Client" = the app hides it (nav, page, section, action). "Rules" = `firestore.rules` also
refuses it. Defaults are today's behaviour plus the #87 edit window; they apply whenever the
setting is missing or invalid.

| id | English | हिंदी | Manager default | Member default | Enforced |
|---|---|---|---|---|---|
| `aadhat` | Aadhat (D-086): the shop's pages; the role's default for new people (each person's own `users/{uid}.aadhat` wins) | आढ़त | on | on | client + **rules** (`shopOn`: business get, list, create) |
| `rentals` | Rentals (D-086): the role's default for new people (each person's own `users/{uid}.rentRole` wins; `null` = off) | किराया | off | off | client + **rules** (`rentRoleOf`) |
| `crew` | Crew page (D-086): see the crew, add and edit members, record pay with its Salaries expense; deleting a member and voiding a salary expense stay the owner's | दल पेज | off | off | client + **rules** (`crewOn`) |
| `dues` | Dues page (D-079) | बकाया पेज | on | on | client |
| `expenses` | Expenses page (D-079) | खर्च पेज | on | on | client |
| `stock` | Stock page (D-079) | स्टॉक पेज | on | on | client |
| `ask` | Ask page (D-079) | पूछें पेज | on | on | client |
| `finance` | Money page (the stored id kept the old Finance page's name) | हिसाब पेज | on | off | client; **rules** for withdrawals |
| `reports` | Statements page (stored id of the old Reports page); for managers also Ask's item reports, in kg and bill counts only (calculations.md ASK-5, ASK-6) | बही-खाता पेज | on | off | client; **rules** for withdrawals |
| `analytics` | Insights page (stored id of the old Analytics page; its Seasons section hosts Rate trends and Product traffic, so it also keeps their owner/manager rule, and `reports` opens Seasons too; to-do cards with ₹ lost or ₹ per ₹100 need `profit`) | कारोबार पेज | on | off | client; **rules** for withdrawals |
| `wholesale` | Wholesale page, and the wholesale dues on Outstanding › Sales (All / Wholesale, #125) | थोक पेज | on | off | client |
| `recurringBills` | Recurring bills page (#437): see the bills and record payments (each with its expense); managers also add, edit and stop bills and enter bill amounts; Today's Bills due line | नियमित बिल पेज | on | **on** | client + **rules** (`rbOn`, `rbUpdOk`, `rbExpOk`; docs/security.md) |
| `personalExpenses` | See everyone's personal expenses | सबके निजी खर्च देखें | **off** | **off** | client + **rules** (#98, see "Personal expenses"; on only when the owner turned it on) |
| `personalAdd` | Add own personal expenses (Today › Personal exp.; they see only their own entries of the day) | अपने निजी खर्च जोड़ें | on | on | client + **rules** (D-068, see "Personal expenses") |
| `profit` | Profit and average cost | मुनाफा और औसत लागत | on | **off** (U-09) | client |
| `stockValue` | Stock ₹ value (Stock shows every role the real kg; the ₹ value only with this on, U-09) | स्टॉक की ₹ कीमत | on | **off** (U-09) | client |
| `oldCashSessions` | Past cash days | पिछले दिनों का कैश | on | **off** (U-09) | client (rules: phase 2) |
| `purchaseRates` | Rates they can see › Purchase (D-079; off also turns `profit` and `stockValue` off) | खरीद | on | **off** (U-09) | client |
| `retailRates` | Rates they can see › Retail (D-079) | खुदरा | on | on | client |
| `wholesaleRates` | Rates they can see › Wholesale (D-079) | थोक | on | **off** | client |
| `purchaseRatesChosen`, `retailRatesChosen`, `wholesaleRatesChosen` | (not switches) set when the owner changes that kind's switch for the role; until then Billing and bills show that kind's rates, as before | – | false | false | client |
| `contacts` | Pick names from phone contacts (Q52 of #111) | फ़ोन के संपर्कों से नाम चुनें | on | on | client (the three 👤 pick-contact buttons on Billing and Wholesale and the "Save to contacts" tick under the Phone field, D-126; the phone's contacts never reach the database; the Android app asks for the Contacts permission on the first tap, #495) |
| `shopSettings` | Change Aadhat settings (labour, bill checks, business name, printed bill) | आढ़त की सेटिंग बदलें | off | – (managers only) | **client + rules** |
| `historyDays` | History: days back (0 = all) | इतिहास: कितने दिन पीछे तक (0 = सभी) | 0 | 0 | client only (see "Server-side read rules") |
| `editDays` | Edit/void bills for (days) | बिल बदलने/हटाने के दिन | 2 | 2 | **client + rules** |

- `editDays`: whole days, 0–30; 0 = never. Managers may edit any bill and void their own;
  members edit and void only their own bills. Recording a payment, clearing or writing off
  a due is **not** limited (it is bookkeeping, not an edit). The owner has no limit.
  The same days limit how far back a new bill may be dated on its form (#147; `utils/bill-date.js`,
  rules `billTimeOk`: `timestamp` at most `editDays` + 1 day before `enteredAt` and never after it;
  `enteredAt` (the phone's clock) is not bounded; bills from apps without `enteredAt` are not limited; the owner back to
  the 1st of last month, in the app only). A bill dated before today (IST) takes no cash from anyone but the
  owner (rules `noBackdatedCash`: `timestamp` before the IST day of `enteredAt`, so a cash bill entered offline and synced after midnight is kept; for cash bills `enteredAt` must be at most 3 days old (no upper bound: a fast phone clock keeps its bills); bills without `enteredAt`, from older apps that can't date a bill back, are not checked):
  online or due only.
  Outstanding › Wholesale **"Complete all due"** (settle every open bill of a party at once,
  #150, Q36) is shown to the owner and managers only (app); the rules check each bill's write
  like any payment (its own `payments[]` entry with `at` = now, #184), so it adds no new right.
  **"Receive or clear"** on Dues (D-109, D-110: one sheet for a person or a bill with Record payment and Clear due)
  adds no right: Record payment and a bill's Clear due are what each bill already allowed (any role that may record a
  payment, U-20). **A person's Clear due** (all their dues at once, in cash, online or written off as a loss) is for
  **everyone who may record a payment**, as a bill's (owner, D-115; it was owner / manager in D-110). The rules check
  every bill's write as before (one transaction of ordinary settling / write-off entries, each with its audit entry).
  Instead, **the owners are told**: every due change by anyone else (a payment, a clear, a write-off, Complete all due,
  an added due added / changed / deleted, an advance adjusted, a bill edit or delete that changed a due) writes one
  "Dues changes" notification to each owner (D-115; rules: `cashNoteOk`, type `due_change`). Complete all due on the
  Wholesale page stays owner / manager (#150).
  **"＋ Add due"** on Dues (D-107: a due with no bill, such as an advance) is for everyone who may record
  a payment there; for the rules it is a new bill (the creator's own, `createdAt` = now) whose `addedDue`
  must have its shape, for the owner too. Changing or deleting one follows the bill edit and void rules.
  **"Adjust ₹X advance"** on a purchase bill writes an ordinary `payments[]` entry of kind `adjust` on the
  bill and the advance: the rules let it move no cash or online and raise `payment.adjusted` by its amount.
  **"Merge into…"** and the **"Same person?"** card on Dues (D-119) are for the **owner and managers** (app and
  rules). A merge renames each of the party's bills as a bill edit with its edit record (`customerName` before → after,
  reason "Merged into B"); the rules let a manager make that name-only change on any bill, also past the edit days
  (only `customerName`, `editCount` and `clientVersion` change, plus `customerPhone` as a 10-digit mobile when an old
  "Name - Number" name's number is kept, D-123; the name is not empty, and the edit record must match),
  while a member's renames stay limited to their own bills inside the window, as any edit. Amounts, payments and dates
  can't change in it. A deleted bill never changes. **Not the same** adds the pair to `settings/app.notSameParties`
  (a list of at most 100; the owner, or a manager changing only that list).
  A person's **History** and **Activity** on Dues (D-125) are for everyone who may open Dues: they only read what the
  phone already holds (and, on **Show bill edits**, the bills' edit records, which every approved person may read);
  nothing new is written and no rule changed.
  The same days limit how far back a new expense may be dated (#118): 2 = today, yesterday
  and the day before; 0 = today only (`utils/expense-entry.js`; the rules check it with 3
  more days for a phone that saved offline, `expenseDayInWindow`, on every non-owner expense
  that names its `day`, and require its `date` to be on that day).
- `historyDays`: whole days, 0–3650; 0 = all bills.
- `shopSettings`: managers only (members never see Settings › Aadhat; the client forces it off for
  them). When on, a manager may update only the Aadhat fields of `settings/app`: `laborRate`,
  `heavyWeightThreshold`, `labourPackageKg`, `checkThresholds`, `dueGroups` (D-114), `businessName`, `businessDetails`, `receipt` and their
  `…UpdatedAt` / `…UpdatedBy` stamps (`managerShopSettingsOk`). Never `roleAccess`,
  `minClientVersion`, `enforceClientVersion` or TIP settings, and never create or delete the doc.
  For everyone, the owner included, each section stamp a write sets (`labour`, `checks`, `business`,
  `receipt`, `tip`, `roleAccess` + `UpdatedAt` / `UpdatedBy`) must be an int (ms) and a string of at
  most 128 characters (`settingsStampsOk`); stamps already stored are not re-checked.
- **One page list (D-079).** `www/js/utils/page-registry.js` lists every page with its More group and rule (a switch above, fixed roles, Rentals' per-person role, or everyone). `TAB_PERMISSIONS` / `TAB_ROLES`, More's link hiding (`applyRoleBasedRestrictions`) and the Roles & access table read it; `page-registry.test.js` fails when a page element or menu link is missing from it. Roles & access shows every page: fixed ones locked (Crew owner; Admin owner; Anomalies, App health, Diagnostics owner and manager), Rentals as "Per person" (the Rentals roles below), Billing, Today, History, Items & rates and Settings always on.
- Pages that read owner/manager-only collections (Admin, Crew / Salaries, Diagnostics, Anomalies, Insights › Seasons (Trends and Product traffic),
  App health) and the stock adjustment / item edit actions are not in the list: their rules are
  fixed and the setting could not open them. `TAB_ROLES` in `role-access.js` lists them (Admin and
  Crew / Salaries: owner; the others: owner and manager); `canOpenTab()` refuses them for other roles, and
  `NavigationManager` shows Today with a message instead. Trends and Product traffic are views of
  Insights › Seasons with the extra permission id `rate-trends` (routes `insights-seasons`,
  `insights-trends`, `insights-traffic`; old `reports-trends`, `reports-traffic`, `rate-trends`,
  `rates-trends`, `rates-traffic` redirect there). They need the Insights switch (`analytics`) OR, for back-compat, the
  Reports switch (`reports`; they were Reports tabs before phase 5): a manager with only Reports
  on still sees Insights in the menu, with Seasons as its only section (`SECTION_ALSO_ALLOWED`,
  `canOpenPage()` / `canOpenSection()` in `role-access.js`). Members do not see them, and opening one shows Insights (or Today, if Insights is off for that
  role) instead.
- Old page ids redirect (redesign phase 5): `finance*` → Money, `reports*` → Statements,
  `analytics*` → Insights, with the same switches (`finance`, `reports`, `analytics`), so every
  role keeps what it had.
- **Rates they can see** (`purchaseRates`, `retailRates`, `wholesaleRates`, D-079; folded in the table): a hidden kind's
  rates are not shown or editable in Items & rates (column, edit sheet, rate history; the Excel export/import is refused
  while any kind is hidden), item pages, Rate trends (series, table, outlook, callouts, year chart; the margin needs all
  three), Statements (rate columns, CSV), Anomalies (bill checks of that kind) and, once the owner has chosen the
  kind for the role (`…RatesChosen`), Billing (quick rates, usual rate, today's rate in the rate check) and bills (History's
  rate and line amount columns, its table view, Reprint, Print again and Share). Without Purchase, profit and stock
  ₹ value go too: average cost, margins, below cost, Money and Insights profit, stock value on Stock and Money.
  **This is hiding in the app only**: rates are fields of `items` and bill documents that every approved user reads,
  and Firestore rules cannot hide a field. Proposal (not built): keep purchase rates in a separate
  `itemCosts/{itemId}` document (owner and managers with purchase rates read it; rules about 300 bytes, which need
  room found first), write them there from the item sheet, and stop writing `items.rates`. Purchase bills keep their
  rates (the bill is the record), so History stays a leak for roles that may open purchase bills.
- Old wording of `purchaseRates`: hides the Purchase rates column on the Rates page and the purchase-rate
  fields of the item form. Billing keeps showing purchase rates because members need them to
  make purchase bills; they also stay readable in the data.
- #154 asked for "narrow only". The owner's later decision is per-role control, so the owner can
  also turn a page *on* for members. Almost everything in the list is data members can already
  read (client-only gating). The exception is withdrawals: the rules let a role read them only
  while Money, Statements or Insights is on for it, so turning one of those on also opens
  withdrawals in the rules (see "Server-side read rules").

## Aadhat and Rentals per person (D-086)

- Each person has Aadhat on or off and Rentals on or off: chosen when the owner approves them (Settings › Team: Role, Aadhat, Rentals, filled from the role's defaults) and changed on their row in Settings › Team › Aadhat and Rentals, saved at once. One of the two stays on. The role-level switches at the top of Roles & access are the defaults for people without their own choice.
- Stored on the profile: `aadhat` (bool) and `rentRole` ('manager' | 'member' at the Aadhat role's level, or `null` = off). A profile with no `rentRole` field follows the role's Rentals default.
- Aadhat off: the app reads no shop data and opens Rentals (no shop listeners, stock, drafts or auto-save, shop notifications, To do, anomaly scan, Salaries / Bills due or rate roll-forward; the bell keeps this phone's rent rows; e2e `areas-reads.spec.js` records every read); only Rentals and Settings are in the menu; any other route goes to Settings (`ui/person-areas.js`, `navigation.js` refusal). The rules refuse business reads and creates (`shopOn`). Rentals off: no business switch and no Rentals pages; the rules refuse rent_* (`rentRoleOf`).

## Where it is stored

`settings/app.roleAccess` (and `dev_settings/app.roleAccess` for `dev_` previews):

```js
roleAccess: {
  manager: { dues: true, expenses: true, stock: true, ask: true, retailRates: true, wholesaleRates: true,
             finance: true, reports: true, analytics: true, wholesale: true, recurringBills: true,
             personalExpenses: false, personalExpensesChosen: true, personalAdd: true, profit: true, stockValue: true,
             oldCashSessions: true, purchaseRates: true, contacts: true, shopSettings: false,
             historyDays: 0, editDays: 2 },
  staff:   { dues: true, expenses: true, stock: true, ask: true, retailRates: true, wholesaleRates: false,
             finance: false, reports: false, analytics: false, wholesale: false, recurringBills: true,
             personalExpenses: false, personalExpensesChosen: true, personalAdd: true, profit: false, stockValue: false,
             oldCashSessions: false, purchaseRates: false, contacts: true, shopSettings: false,
             historyDays: 0, editDays: 2 }
},
roleAccessUpdatedAt: <ms>, roleAccessUpdatedBy: <uid>
```

Why `settings/app` and not a separate `settings/permissions` doc:

- **Owner-write only already**: `appSettingsGuard` lets only the owner write `settings/app`
  (it also holds `minClientVersion`), except the Aadhat fields a manager may update when
  `shopSettings` is on. Every approved user can read it.
- **No extra client read**: every app start already reads `settings/app` once
  (`FirebaseService.loadAppSettings`, shared with the version check, labour rate and bill-check
  limits). A separate doc would cost one more read per app start on every phone.
- **No extra rules read on bill updates**: bill writes already `get()` `settings/app` for the
  clientVersion gate (`clientGateOn`). Rules bill a document once per request however often it is
  read, so the edit window adds nothing there.

The owner's save writes the whole normalized map (`set(..., { merge: true })`) and adds a
`CHANGE_ROLE_ACCESS` audit row listing the changed values.

## How the client applies it

Code: `www/js/utils/role-access.js` (pure: defaults, `normalizeRoleAccess`, `accessFor`,
`canOpenTab`, `canEditBillWith`, `canVoidBillWith`, `canDeleteBillWith`, `historyCutoff`,
`hiddenPermissionClasses`) and `www/js/modules/roles-access.js` (the Settings screen).

- **Nav and pages**: `AuthManager.applyRoleBasedRestrictions()` (the existing role gating,
  tested in `auth-gate.test.js`) now asks `canOpenTab()` for Money, Insights, Statements and
  Sales (wholesale). `NavigationManager.showTab()` refuses a page that is off for the role
  (direct navigation, keyboard shortcuts, links from other pages) and shows Billing with a
  message.
- **Sections and numbers**: elements carry `data-perm="profit"` (or `stockValue`,
  `personalExpenses`, …; several = space-separated). `applyRoleBasedRestrictions()` puts
  `no-perm-<id>` classes on `<body>` and `css/settings.css` hides the matching elements, which
  also covers templates and rows rendered later. Marked: Money profit / cost of goods sold /
  personal expenses, net worth terms; Insights profit cards and to-do ₹ lost; Statements profit,
  personal expenses, stock value and purchase rate lines (also left out of WhatsApp, CSV and PDF; and
  only the owner exports at all, #103: Statements' WhatsApp / Print / CSV buttons, the CSV and accountant CSV
  statements, the audit log and error report exports, each confirmed when it names parties, stamped and
  written in the audit log as `EXPORT` (started before the file goes out, then done / cancelled / failed); client-side, a page's data is already on the phone); wholesale
  profit rows; Stock page rate (average cost) and ₹ value; the Personal expenses tab.
- **Actions and lists**: Expenses refuses the Personal tab and draws no personal rows; Stock
  "Not selling" also needs `profit` and `stockValue`; Cash history without `oldCashSessions`
  lists only today and days still waiting for a count (so a late count is still possible);
  History drops bills older than `historyDays`.
- **Edit window**: `canEditBill()` (billing) and the bill details' Edit / Void buttons and the
  void check use `canEditBillWith` / `canVoidBillWith`, the same conditions as the rules. A refused
  edit says the window has closed (with the number of days).

### Start page

Code: `www/js/utils/start-page.js` (`chooseStartPage`), used by `initializeUserData()` in
`www/js/main.js` after every sign-in and app open (browser, installed web app, Android app).

| Role | Opens on |
|---|---|
| Owner | Today (`day`) |
| Manager | Billing |
| Member (`staff`) | Billing |
| Rentals-only (`none` + `rentRole`) and anything else | Billing, as before, also after a reload (the app always starts on Aadhat; Rentals opens from the switch) |

- **Order:** a launch link, else the page this browser tab showed before a reload, else the
  role's page. If the role may not open its page, the first it may open of Billing, Today,
  History, Outstanding, Settings (`START_FALLBACKS`). Today and Billing have no Roles & access
  switch today, so this only matters if one is added.
- **Launch links win:** a home-screen shortcut (`?shortcut=sale|purchase|history`, #151) or a
  `#route` hash naming a page or route (`#history`, `#settings-printing`, `#money-cash`, …). The
  link is removed from the URL once read. An unknown hash (e.g. `#main`) is ignored; a page
  the role may not open is refused with the usual message and fallback. Rentals is never opened
  from a link. In-app links (notifications, Settings group links, a page's links) are unchanged.
- **Reload vs. new launch:** `history.state.happaTab` survives a reload of the same browser tab
  but not a new launch (new tab, home-screen icon, the Android app started again), so a reload
  mid-bill stays on Billing and a fresh launch opens the role's page. Sign-out forgets it
  (`NavigationManager.forgetRoute()`), so the next sign-in opens the role's page. A bill left
  unsaved is never lost either way: the auto-save banner waits on Billing (Restore / Discard), and
  typing a new bill first moves it to Drafts.
- **Back:** the role's page is home (`NavigationManager.homeTab`): the Android Back button leaves
  the app from there; for the owner, Back on Billing returns to Today.

## How the rules enforce it

`firestore.rules`:

```
function billEditDaysFor(usersCol, role) {   // roleAccess.<role>.editDays, int 0–30, else 2
  ...get(settingsAppPath(usersCol))...
}
function withinBillWindowFor(usersCol, role) {
  let c = resource.data.get('createdAt', null);
  c is timestamp && request.time < c + duration.value(billEditDaysFor(usersCol, role), 'd')
}
canFullyEditBill = (manager || creator) && withinBillWindowFor && createdAt unchanged
voidOk           = owner || (creator && withinBillWindowFor)   // + the void shape (#75)
canDeleteBill    = owner && voided   // OD-14: void first, for everyone
```

- The clock is the bill's **server** `createdAt` (from #226 / #87): `saveBill()` writes
  `FieldValue.serverTimestamp()` on the first save, `validBillCreate` requires it to equal
  `request.time`, and nobody but the owner can change or add it later (full edits must keep it;
  payment bookkeeping may not touch it). Only the number of days comes from `roleAccess`.
- The client-written `timestamp` is never used for the window, so a future timestamp, a wrong
  phone clock or a late offline sync can neither open nor stretch it. (A bill queued offline gets
  its `createdAt` when it reaches the server.)
- Bills without a server `createdAt` (saved before #87 or by old apps) can be fully edited or
  deleted only by the owner. Backfilling a legacy `timestamp` (still allowed for ordering) does not
  unlock them, and nobody but the owner can add a `createdAt`.
- Payment bookkeeping (`bookkeepingOnly` + `paymentEditOk`) is not time-limited.
- Money on bills (#65), for everyone but the owner (since OD-14 the payment, write-off and clearing
  checks below hold for the owner too; only the split check on creates and full edits does not):
  - **Creates and full edits** (`changedMoneyOk`): payment amounts (`payment.cash|online|due|writtenOff|total`,
    `cashPayment`, `onlinePayment`) are numbers ≥ 0 in whole paise (no NaN or Infinity),
    totals are finite numbers, and cash + online + written off + due is at most the bill total + ₹1
    (the bill screen's own split check, `SPLIT_TOLERANCE`; "Cash"/"Due" fill in the total rounded to
    the rupee). The total is read as `billTotal()` reads it (`grandTotal`, `amountPayable`, `total`,
    `billTotal`, `saleTotal`). Only `tools/migrate` writes opening records (`openingBalance`); the
    legacy `amountPaid` / top-level `due` are refused, and a `dueAmount` must equal `payment.due` (#126: an app from before it still writes that mirror; tolerated for one release, nothing reads it; dropping it is allowed).
  - **Payments and write-offs** (`paymentMoneyOk`): the write sets `payment.cash`, `online` and `due`
    (as `applyPaymentTransaction` / `applyWriteOffTransaction` do); cash, online and written off never
    go down, each goes up by what the new `payments[]` entry (amount > 0) says (`entryParts`), and the
    due goes down by the same, within 1 paisa (`PAYMENT_TOLERANCE`). No entry, no money: the due then
    drops only when a due under 1 paisa is written off to 0. So nobody pays
    more than the due, and with the split check above, never more than the bill total (+ ₹1 rounding).
    Opening records are capped by their carried amount the same way. The new entry's time (`at`, which
    puts the money on a day in the drawer and Today) must be within 10 minutes of the server's: payments
    and write-offs are transactions, so they never wait offline, and a back-dated entry would hide
    drawer cash on another day. (A phone whose clock is more than 10 minutes off can't record payments;
    the app then says the phone's time is wrong, measured from a freshly issued sign-in token,
    `utils/clock-skew.js`.)
  - **New bills** never carry `payments`, `paidAt` or `cleared` (the app doesn't send them; they come only
    with payments).
  - **Clearing** (`clearOk`, through `clearFieldsOk`): `cleared` only becomes true with the due settled
    (≤ 1 paisa, read as `payment.due` only, #126; a bill without it as a
    number is not cleared, and `openDue` on it goes false only if it wasn't true) in the same write,
    `clearedBy` is the caller, and `openDue` goes false only when cleared or
    settled. This holds inside the edit window too: `cleared` / `openDue` are not edit-logged fields, so a
    member's own bill or a manager's edit can't zero a due with them.
  - Limits: bills with no due field at all (very old shapes) take no member payments; the owner
    corrects them. The checks follow the app's write shape because a bill write already uses most
    of the 1,000 expressions rules may evaluate per request (the bill update reads the caller's role
    once, `billUpdateAs`); no extra document reads.
- `settings/app` writes stay owner-only (`appSettingsGuard`), apart from the Aadhat fields a
  manager with `shopSettings` may update (`managerShopSettingsOk`; reads `roleAccess` from the
  current doc, so it costs no extra read).

**Per-request limits and read cost** (Spark: rules `get()`/`exists()` are billed as reads; a
document is billed once per request; limit 10 docs per single write, 20 per batch/transaction):

| Request | Docs the rules read | Change |
|---|---|---|
| Bill create / payment / clear | profile, `settings/app` (clientVersion gate) | none |
| Non-owner full bill edit | profile, `settings/app` (+ its edit record, created in the same batch, #121) | the edit record write: 1 more write, rules check it with `getAfter` on the bill (same doc) |
| Non-owner bill void | profile, `settings/app` | none (one update, like an edit) |
| Bill delete (owner only since #75, voided bills only since OD-14) | profile | none (`voided` is on the bill being deleted) |
| Owner bill writes | profile, `settings/app` (clientVersion gate) | the same record checks as everyone (OD-14), without the edit-window lookup |
| Owner writes elsewhere | profile | none (owner short-circuits) |
| Reads | profile (+ `settings/app` for withdrawals) | see "Server-side read rules" |

The edit-window lookup (`withinBillWindowFor`) is skipped for the owner, so the owner never pays for it.

## Voided expenses (#99)

Expenses are voided like bills, never edited or deleted in place. The expense details show **Void**
and **Edit** (D-032: the form opens filled with the expense; nothing changes until Save, which voids
it with reason "Edited" and saves the corrected one with `replacesId` in one transaction,
`FirebaseService.replaceExpense`; same people as Void; off for a recurring-bill payment or a worker's
pay, changed on their pages). A void sets `voided: true`, `voidedAt` (server time),
`voidedBy`, `voidedByName` and a required `voidReason` (3–300 characters) in one transaction
(`FirebaseService.voidExpense`; a personal expense also leaves `personalExpenseDays`). It needs the
internet. The list shows voided expenses behind "Show voided", struck through; they count in no figure
(VOID-EXP in docs/calculations.md).

- **Who** (default chosen until the owner answers #112): the owner any expense; a manager any expense
  and a member only their own, inside the role's `editDays` (as bills) from the expense's save time.
  Rules: `expenseVoidOk`; app: `canVoidExpenseWith`.
- **Cash:** a voided cash expense's money is back in its day's expected drawer while that day's cash
  is open (the void dialog says so); a day whose cash is already closed keeps the count it was closed with
  (the Cash page's status card, the history and the day details all show the closed day's stored figures).
- **Flagged, as bill voids:** a void by anyone except an owner is a **medium** `expense-voided` anomaly on
  the owner's Today (Day report) and in Anomalies, with who, the amount and the reason. It comes from the
  voided expenses the listeners already hold (`voidedExpenses()`; `voidedBy` / `voidedAt` set by the rules,
  no extra read) and, for an expense outside the loaded history, from the `VOID_EXPENSE` audit entry
  (`details.expenseId`, `details.reason`) in the owner's daily scan; both give the same flag id. The owners
  are known the same way as for bill voids (read once a session, only when someone else voided). A personal
  expense's flag leaves out its type and name (managers read flags).
- **Final.** A voided expense never changes again, the owner included; only the owner deletes one
  (not offered in the app). Older apps can no longer edit or delete expenses (refused by the rules).

## Void and edit records (#75, #121)

**Void instead of delete.** The bill details show **Delete** (हटाएँ; labelled Void until D-082). A void
keeps the bill and sets `voided: true`, `voidedAt` (server time), `voidedBy` (the caller's uid),
`voidedByName` and an optional `voidReason` (up to 300 characters, '' when none: D-082), and turns `openDue` off, in one
transaction (`FirebaseService.voidBill`). From then on the bill counts in no figure (VOID in
docs/calculations.md); History hides it behind "Show deleted bills (N)",
greyed with a "Deleted" chip and the reason, and its details show who voided it, when and why.

- **Who:** the people who could delete a bill before: the owner any bill; anyone else only their
  own bill inside the role's `editDays` (managers too: a manager may *edit* any bill in the window
  but void only their own). Rules: `voidOk`. No owner approval (owner's decision, 1 Nov), but every
  void by anyone except an owner is flagged: a **medium** `bill-voided` anomaly on the owner's Today
  (Day report) and in Anomalies, with who and the reason. It comes from the voided bills the listeners
  already hold (`voidedBy` / `voidedAt` are set by the rules, so no extra read) and, for a bill outside
  the loaded history, from the `VOID_BILL` audit entry (`details.reason`, `details.billId`) in the
  owner's daily scan; both give the same flag id. Telling an owner's void apart needs the owners: the
  owner's own phone knows itself; otherwise they are read once a session (profiles / team list) and only
  when someone else voided a loaded bill in the scanned days.
- **Not with later payments.** A bill with entries in `payments[]` (payments or write-offs recorded
  after it was saved, owner included) can't be voided: each such payment is also a cash-session leg,
  real money counted in the drawer on its own day, and a void never moves money. The app says so; the
  owner decides what to do (the app has no "reverse a payment" yet). Paid-at-save money is part of the
  bill and goes with the void (that day's drawer total drops, as it did for a delete).
- **Final.** A voided bill never changes again, for anyone, the owner included: no un-void, edit,
  payment or second void (rules: the first check of `billUpdateAs`; the app's edit and payment
  transactions refuse it too). A mistaken void is fixed by entering the bill again.
- **Delete for good: owner only, voided bills only.** Rules allow only the owner to delete a bill, and
  only once it is voided (OD-14, owner decision 8 Nov 2026), so a bill with payments (which can't be
  voided) is never deleted. Admin › Clear Data never offers bills, not even on `dev_` data ("Bills can't be
  deleted here. Void a wrong bill…"); on the live data it offers only drafts, auto-saves and item
  frequency (an allow-list, `LIVE_CLEARABLE_COLLECTIONS`: a new collection is never offered),
  never bills, cash, expenses, stock adjustments, withdrawals, items or users. It deletes
  nothing until its JSON backup download (or share) was started and the owner ticked
  "I have saved the backup file" and tapped OK; the app can't check the file itself. The audit entry
  records `backupOffered` and `ownerConfirmedBackup` (#63);
  the app offers "Delete permanently" only on a voided bill (test data), together with its edit
  records. Members and managers can no longer delete bills; a delete the rules refuse shows "Bills
  can't be deleted; void it instead". An older app (rc1: its web code is inside the APK) can't be
  changed: its Delete button now ends in its own "Failed to delete bill", and so do its Edit (the
  manager's and member's, which have no edit record) and its owner's edits (clientVersion 3). The
  testers update; see docs/happa-go-live.md "lock out rc1".
- Every void is in the audit log (`VOID_BILL`, with the reason) and is flagged as an anomaly
  ("Bill voided", medium).

**Edit records.** Every change to a bill's items, totals, payment, party, date or time asks why
(optional, D-102: `reason` is `''` when none is given)
and stores what changed: `<bills>/{id}/edits/{n}` with `n`, `at` (server time), `by` (uid),
`byName`, `reason` and `fields`: each changed field (bill-edits `EDIT_FIELDS` = rules
`editLoggedFields()`: `items`, `customerName`, the totals, `laborCharges`, `payment`,
`cashPayment`, `onlinePayment`, `date`, `timestamp`; no `dueAmount` since #126) as `{before, after}`, the item
list whole (the screen diffs it line by line, `editLines`). The notes (`comments`,
`printComments`) are not recorded: a notes-only change asks nothing and writes no record. The
bill's `editCount` goes up by one in the same transaction (`updateBillChecked`). The bill details
show "Edited 2× · View changes"; the records are read only when tapped (one read each), never with
the bill lists.

- Rules (`validEditCreate`, `editFieldOk`, `editCountOk`): created only with the bill update that
  raises `editCount` to its number (`getAfter` on the bill), by the caller at the server time with an
  optional reason (D-102), from an app with `clientVersion` ≥ 4. The record can't be faked: its `fields` are exactly
  logged fields, at least one of them really changed, every changed one is there, and each `before`
  / `after` equals the bill's stored value before and after the write (the item list compared whole,
  line for line; a record with no real change, a made-up "before" or a hidden date change is
  refused). Never updated; deleted only by the owner once the bill is gone. A change to a
  logged field without its record is refused, the owner's too (OD-14), so every such edit has one. A full edit never touches `payments` / `paidAt` (those
  change only as bookkeeping, one appended entry at a time), so nobody can empty `payments[]` to get
  round the void check. Approved users read the records (same as bills). `by` is the verified
  editor; `byName` is the display name the phone sends, like a bill's `createdByName`.
- A retried new bill whose first, unconfirmed save already reached the server and that was changed
  since is recorded as an edit too, with the reason "Changed before the first save was confirmed".

**The owner's own changes (OD-13, OD-14; owner decisions 8 Nov 2026).** The rules hold the owner to
the same records as everyone, only without the edit window: a total, the items, a party, a date or a
due changes only with its edit record; a due goes down only by a recorded payment (a `payments[]`
entry), an explicit **Write off as loss** (a write-off entry with a reason: Money counts it as a bad
debt, M5, and it stays on the bill and in the customer's statement) or a recorded bill edit; `cleared` /
`openDue` follow the due (`clearFieldsOk`); `payments[]` is append-only; a bill is deleted only once
voided. The owner may still change the notes, a bill's creator (`userId`) and `createdAt` without a
record, and the owner's full edits skip the split check (old bills keep legacy money shapes) but never
change the legacy `due`, `amountPaid` or `openingBalance`, or set a `dueAmount` other than `payment.due`. Each app path writes its audit entry in
the same transaction or batch as the change (D-3): edit (`EDIT_BILL` / `EDIT_SALE`), void, delete,
payment, write-off (`CLEAR_DUE`, id `wo_<entry id>`) and Complete all due. A refused edit says so
plainly ("Not saved: the server refused this change…", or "Your phone's time is wrong…" when the
audit entry's phone time is over 10 minutes ahead), never the raw error. Every app version that
can edit bills (`clientVersion` ≥ 4) already writes these records, so no app version needed a bump.

**Write off as loss** (D-109; was "Write off as bad debt"; Dues' Receive or clear sheet, on dues to receive,
for one bill or, for the owner and managers, all of a person's dues at once): "Not received: write off as loss",
a choice of **Clear due** (D-110), shows the amount ("Write off ₹495": it will not be received, stays on the bill
and the customer's history, and Money counts it as a loss) with the reason filled in ("Not paid for a long time";
kept when emptied, so every write-off still has a reason of 3+ letters). Purchases' Clear due has Paid in cash /
Paid online only.
Everyone who records payments may do it (it is bookkeeping, as before); a write-off by anyone is in the
audit log and the anomaly scan's write-off rule.
- Old apps (#75): a void, an edit and every write of a figure built from bills (stock checkpoint
  and its rebuild lease, `monthStats`, `rateStats`) need `clientVersion` ≥ 4 (`voidAwareBill`); the
  figures also carry `writtenAt` = the server time of that write (`voidAwareWriter`), so a merge
  from an older app can't ride on a version a newer one stored. Older apps still save bills and
  record payments, and may still mark the checkpoint or a month stale (that only makes a newer phone
  rebuild). `STOCK_REPLAY_FORMAT` 4 and `SNAPSHOT_VERSION` 2 make the new app ignore and rebuild
  what an older one wrote (once).
- Size: one small document per edit (only the changed fields; the item list only when it
  changed), so the bill itself never grows; edits are rare.
- Backups include them (`SUBCOLLECTIONS`: `purchases/edits`, `retailSales/edits`,
  `wholesaleSales/edits`, one collection-group query for all three).

## Server-side read rules (#57, #18)

Until this change the rules limited only writes: every approved user could read every business
collection and every user profile. Now each role reads what its screens need. Code:
`canReadRecord` / `roleSeesMoneyPages` / `canReadProfile` in `firestore.rules`; tests: the
"read matrix" in `rules-tests/test.js` (every role × collection, `get` and `list`, prod and `dev_`).

Roles below: **Owner**; **Manager**; **Member** (stored `staff`, also legacy profiles without
`status`); **Rentals-only** (`role` not owner/manager/staff, with a `rentRole`); **Pending** /
rejected / no profile / unknown role.

### What the app reads (inventory of `www/js`)

`dev_` collections are read the same way with `dev_users` / `dev_settings/app`.

| Collection | Reads in the app | Member needs it |
|---|---|---|
| `purchases`, `retailSales`, `wholesaleSales` | window listeners (`timestamp >= liveFrom`), due listeners (`openDue == true`, `timestamp < liveFrom`; pinned ids), one-shot older history, oldest-timestamp probe, re-read after a due is paid, bill-number seed (`helpers.js`), Rates trends paging (owner/manager) | **yes, all ages**: stock = checkpoint + bills since its `asOf` (up to ~3 months back for members), Outstanding needs old bills with a due, History within `historyDays`, billing checks |
| `items`, `itemFrequency/global`, `counters`, `stockCheckpoints` (`current`, `legacyScan`) | listeners / gets at start-up, billing transaction | yes |
| `expenses` | window/older-history queries (business rows; personal rows saved before #98) | yes (Expenses, Today, cash count) |
| `personalExpenses` (#98) | window/older-history queries, only when `canReadPersonalExpenses(role, roleAccess)` | only with `personalExpenses` (default off) |
| `personalExpenseDays/{YYYY-MM-DD}` (#98) | one get of a day (Today, the cash count, auto-closing a past day), only on phones that can't read `personalExpenses`; reused for a minute | yes, the day's total and count only |
| `stockAdjustments` | history queries (stock) | yes |
| `cashManagement` | Cash page (latest page, last counted day, open past days, uncounted days, by date, between dates), Today, Outstanding (cash leg), Money, Anomalies | today, the last counted day (carry-forward, any age) and uncounted days; other past days only with `oldCashSessions` |
| `withdrawals` | history queries; shown only on Money, Statements, Insights | only with `finance`, `reports` or `analytics` (default off) |
| `cashSessions` (legacy) | none (backup only) | no |
| `settings/app` | one get per app start (version gate, Roles & access, labour, bill checks, business name, TIP policy) | yes; no other `settings` doc is read |
| `notifications` | own only (`where('userId', '==', uid)`) | own |
| `drafts` | own (`where('userId', '==', uid)`) and shop-shared ones (`where('shared', '==', true)`, U-37), get by id | own and shared |
| `autoSaves/{uid}` | own doc | own |
| `users` | own profile at start-up / login / registration; full list: Admin and Roles & access › People (owner only) | **own only**. Names shown on bills, payments and audit rows are stored on those records |
| `settings/team` (#87) | names and roles of the approved people, plus `ownerUids` (the active owners, see "Owners"), written by the owner's phone whenever it reads the profiles (Admin, App health, notification fan-out; and once a day 3 minutes after start-up, one read per profile + the doc; it writes only when a name or role differs) and by `tools/migrate`; one get for managers' App health device names and for the notification fan-out of managers and members (members since D-101: cash opened / closed, big bills); a person's own Aadhat choice is kept as `aadhat` so the fan-out can leave them out | no (approved shop people) |
| `settings/accounts` (#74) | Money › Worth's bank, lent, owed and other money (D-095), shared by every phone: one get each time Money opens on Worth (the page's own saves update it on the phone); owner and managers with Money only | no (bank balances are private; a member's M15 leaves them out and says so) |
| `users/{uid}/preferences` | own | own |
| `auditLogs`, `telemetry` | append by everyone; read in Settings/Diagnostics and the anomaly scan by the owner only | no |
| `deviceLog/{uid}` (#124) | own doc at start-up, once per person per phone (then remembered on the phone) | own only |
| `tipHealth`, `tipFailures`, `anomalies`, `rateStats`, `rateHistory`, `monthStats` | App health, Anomalies, Rates history, Insights › Seasons, Money snapshots (the app loads them for owner/manager only) | no |
| `rent_*` | Rentals (`js/rentals/rent-store.js`), loaded only when Rentals opens | rentals roles only |
| `rent_public/{token}` | tenant page, get by token | anyone with the link |
| `workers` (#373) | Workers / Salaries (`firebase/repos/workers.js`), one query each time the page opens (one read per worker) | no (owner only) |
| `recurringBills` (#437) | Recurring bills (`firebase/repos/recurring-bills.js`), one query each time the page opens (one read per bill item) | Roles & access `recurringBills` (on for managers and members) |

### Read matrix: before → after

G = get one document, L = list/query. ✓ allowed, ✗ refused. Pending covers rejected users,
signed-in users without a profile and unknown roles; signed-out users are refused everywhere
except `rent_public` get.

| Collection | Owner | Manager | Member | Rentals-only | Pending |
|---|---|---|---|---|---|
| bills, `items`, `expenses`, `stockAdjustments`, `cashManagement`, `itemFrequency`, `counters`, `stockCheckpoints` | ✓ → ✓ | ✓ → ✓ | ✓ → ✓ | ✗ → ✗ | ✗ → ✗ |
| `withdrawals` | ✓ → ✓ | ✓ → ✓ while Money, Statements or Insights is on for managers (default) | ✓ → ✗; ✓ while one of them is on for members | ✗ → ✗ | ✗ → ✗ |
| `personalExpenses` (#98; were in `expenses`) | ✓ | ✓ only while the owner has Personal expenses on for managers (default off) | ✓ only while it is on for members (default off) | ✗ | ✗ |
| `personalExpenseDays` (#98) | ✓ | ✓ | ✓ | ✗ | ✗ |
| `cashSessions` (legacy) | ✓ → ✓ | ✓ → ✓ | ✓ → ✗ | ✗ → ✗ | ✗ → ✗ |
| `settings/app` (G) | ✓ → ✓ | ✓ → ✓ | ✓ → ✓ | ✗ → ✗ | ✗ → ✗ |
| other `settings` docs, `settings` (L) | ✓ → ✓ | ✓ → ✗ | ✓ → ✗ | ✗ → ✗ | ✗ → ✗ |
| `notifications`, `drafts`: own | ✓ → ✓ | ✓ → ✓ | ✓ → ✓ | ✗ → ✗ | ✗ → ✗ |
| `drafts`: shared (`shared: true`, U-37) | ✓ → ✓ | ✓ → ✓ | ✓ → ✓ | ✗ → ✗ | ✗ → ✗ |
| `notifications`, `drafts`: other users' (G, unfiltered L) | ✓ → ✓ | ✓ → ✗ | ✓ → ✗ | ✗ → ✗ | ✗ → ✗ |
| `autoSaves`: own / other users' | ✓ / ✓ | ✓ / ✓ → ✗ | ✓ / ✓ → ✗ | ✗ | ✗ |
| `users`: own profile | ✓ → ✓ | ✓ → ✓ | ✓ → ✓ | ✓ → ✓ | ✓ → ✓ |
| `users`: other profiles (G, L) | ✓ → ✓ | ✓ → **✗** (#87) | ✓ → **✗** | ✗ → ✗ | ✗ → ✗ |
| `settings/team` (G, #87; members D-101) | ✓ | ✓ | ✓ | ✗ | ✗ |
| `settings/accounts` (G, #74) | ✓ | ✓ with Money (`finance`, default on) | ✗ (even with Money on) | ✗ | ✗ |
| `users/{uid}/preferences` | own only (unchanged) | own | own | ✗ | ✗ |
| `auditLogs`, `telemetry` | ✓ → ✓ | ✗ → ✗ | ✗ → ✗ | ✗ → ✗ | ✗ → ✗ |
| `deviceLog` (#124): own / other people's | ✓ / ✓ | ✓ / ✗ | ✓ / ✗ | ✗ | ✗ |
| `tipHealth`, `tipFailures`, `anomalies`, `rateStats`, `rateHistory`, `monthStats` | ✓ → ✓ | ✓ → ✓ | ✗ → ✗ | ✗ → ✗ | ✗ → ✗ |
| `rent_*` (incl. `rent_settings`, `rent_receipts`, `rent_counters`, `rent_deposits`, `rent_expenses`) | ✓ → ✓ | ✗ without a `rentRole` | ✗ without a `rentRole` | ✓ → ✓ | ✗ → ✗ |
| `rent_public` | G ✓, L ✗ for everyone, signed out too (unchanged) | | | | |
| `workers` (#373, new) | ✓ | ✗ | ✗ | ✗ | ✗ |
| `recurringBills` (#437, new) | ✓ | ✗ | ✗ | ✗ | ✗ |

Rentals were already scoped and are unchanged; the matrix tests now check them for every role
(a shop role alone reads no `rent_*`, a rentals role alone reads no shop data).

### How the app's queries satisfy the rules

- `notifications` and `drafts` queries already filter `where('userId', '==', uid)` (shared drafts:
  `where('shared', '==', true)`); a get of a
  missing draft is allowed (nothing to leak). Auto-save reads only `autoSaves/<own uid>`.
- Withdrawals: `FirebaseService` reads them (listener, older history, refresh, oldest probe,
  legacy scan) only when `canReadWithdrawals(role, roleAccess)` (`utils/role-access.js`) says the
  rules allow it; otherwise `AppState.withdrawalsHistory` stays empty and no query is sent. It
  uses the last known Roles & access (saved on the device), so when the owner turns Money,
  Statements or Insights on for members, their withdrawals load from the next app start after the
  phone has seen the change. Tests: `realtime-listeners.test.js`.
- No other query changed: members still read bills, items, expenses, stock adjustments, cash days
  and counters exactly as before, so billing, History (within `historyDays`), Rates and
  Outstanding work as they did.
- `monthStats` writes: owners and managers write whole snapshots; any approved user may only
  mark a month stale (`{ month, stale: true, staleAt }`, a merge; a missing month gets that stub)
  when they save a record of an earlier month. Members still cannot read them.

### Read cost

Rules `get()`/`exists()` are billed once per request per document; for a listener they are
billed when it starts, on every change to its results and after a reconnect. The caller's
profile was already read for every business read; `isOwnerIn` / `isManagerIn` reuse it.

| Read | Docs the rules read before → after | Change |
|---|---|---|
| Own profile (every app start, login) | profile → none (own uid is checked first) | **−1 read** per start |
| Profile list (owner) | profile → profile | none |
| Team directory `settings/team` (managers, #87; members, D-101) | profile | replaces the managers' profile list: **1 read** instead of one per profile; the owner's phone reads it once a session (when it reads the profiles) and rewrites it only when a name or role changed |
| Business collections, notifications, drafts, auto-save, settings | profile → profile | none |
| Worth accounts `settings/accounts` (#74), owner | profile | **+1 read** each time Money opens on Worth (this phone kept them in localStorage before) |
| Worth accounts, manager with Money on | profile + `settings/app` | **+2 reads** (the doc, and `settings/app` in the rules) each time Money opens on Worth |
| Worth accounts, member | not sent | none |
| Withdrawals, owner | profile → profile | none |
| Withdrawals, manager or member allowed by Roles & access | profile → profile + `settings/app` | **+1 read** per listener start, per change to the withdrawals it shows and per reconnect; +1 per older-history query |
| Withdrawals, member without Money/Statements/Insights | listener + queries → not sent | **saves** the whole withdrawals window and older-history reads |
| Personal expenses (#98), owner | profile | none (new collection; the rows used to come with `expenses`) |
| Personal expenses, manager or member with the switch on | profile + `settings/app` | **+1 read** per listener start, per change and per reconnect; +1 per older-history query; an empty listener costs 1 read |
| Personal expenses, switch off | not sent; one `personalExpenseDays` get per day shown (Today, cash count), reused for a minute | **saves** the personal rows; +1 read per day total |

At most two documents are read by any read rule (profile, `settings/app`), well inside the limit
of 10. Members keep reading bills with no extra rule read, which is why `historyDays` stays
client-only (below).

### Not enforced in the rules (phase 2), and why

1. **Personal expenses**: enforced since #98, see "Personal expenses" below.
2. **History age** (`historyDays`). The bills behind stock (back to the checkpoint's `asOf`) and
   Outstanding (any age while a due is open; some are listened to by id) are older than a short
   history window, so the rules can't refuse old bills without breaking stock and dues. Checking
   it would also add a `settings/app` read to every evaluation of the busiest listeners (every
   bill change on every phone). Stays client-only; a server-side window needs stock and due
   summaries that don't depend on reading old bills.
3. **Past cash days** (`oldCashSessions`). The carry-forward reads the last counted day whatever
   its age, and the review list reads uncounted days (older days may have no `counted` field), so
   the queries can't carry a date bound the rules could check. Needs a carry-forward summary on
   today's session first.
4. **Profit, stock ₹ value, purchase rates**: client-only by design; they come from purchase
   rates and the stock checkpoint that members need for billing and stock.
5. `settings/app` stays readable by every approved user: each phone needs `minClientVersion`,
   `roleAccess`, labour, bill checks and TIP policy at start-up; a separate owner-only doc would
   cost one more read per app start for everyone.
6. Write side of per-user records (#18 follow-up), **now enforced**: `autoSaves/{uid}` is
   written and deleted only by that user (`docId == uid`, `userId` = own uid); drafts are
   created and changed only by their own user with `userId` = own uid, never changed (a shared draft
   may be marked taken by any approved user: only `takenBy` = own uid and `takenAt`, U-37); a
   notification is created for another user (a test or Bills due one may be for oneself) with
   `changedByUserId` = own uid, server `timestamp`, `read: false`, id `<eventKey>_<userId>` and only the
   fields of its type: `cash_open`, `cash_close`, `bills_due`, `big_bill` and `due_change` (D-115) by any approved user (what
   a member does reaches the owners and managers too, D-101), `rate_change`, `item_edit`, `role_change`
   and `test` by owners and managers. Only the recipient updates a notification, and only `read` /
   `readAt`. Drafts and notifications are deleted by their own user (drafts also by a manager), auto-saves by theirs; the
   owner may delete any of them (Admin › Clear Data) but not write them. Still not checked:
   who a notification goes to (the app picks the recipients and each person's switches decide;
   see the table below) — that would cost one profile read per recipient. No extra rule reads
   (the sender's profile is already read). Tests: "per-user records" in `rules-tests/test.js`.

### Enforced in the app only

The rules allow these; only the app stops them (a phone on an old or changed app could do them):

| What | The app | The rules |
|---|---|---|
| Write off a due **we owe** (a purchase or a We owe them due) | Clear due offers no Write off on Purchases | a `writeOff` entry is checked like on any bill |
| Edit a bill with an advance adjusted on it (D-107) | refused in History › Edit, on save and in the save's transaction | the edit is checked like any bill edit |
| The day of a due added on Dues (D-107) | inside the role's bill window (`validateBillDay`), cash on an earlier day as for a bill | not checked (the record has no `enteredAt`) |
| Dues and Wholesale pages (Roles & access) | the page is hidden and its route refused | the bills behind it stay readable (Billing, stock and Today need them) |
| Who gets a notification | the owners and managers, by each person's switches | not checked (one profile read per recipient) |
| Outstanding › Wholesale **Complete all due** (owner and managers) | the button is shown only to them | each bill's write is an ordinary payment |
## Personal expenses (#98)

- **Where**: new personal expenses are saved in `personalExpenses` (+ `dev_`) with the `day` they
  count on. `personalExpenseDays/{YYYY-MM-DD}` = `{ amounts: { <expense id>: amount }, last }` (no names
  or notes) gets that expense's key in the same batch (also offline): set on create and edit, removed
  on delete. The day's total is the sum of the map, so a repeated delete, a late queued write or two
  phones editing at once can't make it drift. Business expenses stay in `expenses`.
- **Default off**: managers and members see personal entries only after the owner turns the switch
  on. Roles & access used to save every switch, so a stored `personalExpenses: true` can be the old
  default rather than a choice; it counts only together with `personalExpensesChosen: true`, which
  every save from Roles & access now writes (`PERSONAL_CHOSEN` in `utils/role-access.js`, the same
  pair in `firestore.rules`). So shops that never touched the switch get the new default, and an
  owner's choice saved from now on is kept. (A shop whose owner turned it off and on again before
  this change is back to off and has to turn it on once more.)
- **Rules**: `personalExpenses` is read and written only by the owner and by roles whose
  `roleAccess.<role>.personalExpenses` is true with `personalExpensesChosen` (default off; one read
  of `settings/app`, never for the owner). Creates: own `userId`, numeric amount, `category: 'personal'`; edits and deletes follow
  the expense rules (creator for 24 hours, managers any, owner anything); `day` never changes.
  `personalExpenseDays` is readable by every approved user and written only by those who may write
  personal expenses: one key per write (`last`), set to that expense's amount after the write on
  its `day`, or removed when the expense is gone. Members only touch the key of an expense written
  in the same batch; managers may also correct a key to the stored amount. Nobody but the owner can
  zero the map, add a key for an expense that doesn't exist or delete the doc.
- **Add own (D-068)**: `personalAdd` (Roles & access › Add own personal expenses, **on** by default for
  managers and members; missing = on in the rules) lets a role without Personal expenses add its own:
  Today › Personal exp. opens a sheet (amount, note, Cash / Online with Cash first, date inside the edit
  window) listing **their own** entries of the day (one query: `userId ==` theirs and `day ==` today; the
  rules let them read only rows with their own `userId`). They void only their own (inside `editDays`) and
  never edit; the owner edits, voids or deletes any. Their save goes to `personalExpenses` with its day key in
  one batch and stays out of `AppState.expensesHistory` (`startSaveOwnPersonal`), so Today and the drawer
  count it once, from the day total. Business expenses need the Expenses switch (`expenses`, D-067) in the
  rules too, except recurring-bill payments.
- **Rebuild**: owner/manager phones that have the rows compare the last 7 days' docs with them once
  a session, when idle (one read per day; one write per wrong key, none when right).
- **Who sees the totals (accepted)**: a role with the switch off can't read the entries or their
  notes, but still sees personal expense *totals*: the day total in the cash drawer and on Today, and
  the month total in the shared month snapshots (`monthStats`, M8). The drawer needs them to add up,
  and the month total is the sum of the days anyway. The Roles & access screen says so next to the
  switch.
- **App**: `FirebaseService` starts the `personalExpenses` listener only when
  `canReadPersonalExpenses()` says the rules allow it (last known Roles & access, like withdrawals)
  and merges it into `AppState.expensesHistory`, so Money, Statements, Insights, Today, the cash
  count and the Expenses page read it as before. Whether a phone *has* the rows is
  `personalRowsLoaded()`: the listener started and delivered its first snapshot (not what Roles &
  access says now). Without them, Today (T5) and the cash count (C3/C7) add the day total instead,
  so the drawer still adds up; auto-closing a past day skips (retries later) a day whose total
  couldn't be loaded rather than store a guess; Money / Statements / Insights leave personal
  expenses out (their personal lines are hidden for that role anyway), and the phone never writes
  the shared month snapshots (`monthStats`).
- **Old rows**: personal expenses saved before #98 stay in `expenses` and are still read with it.
  The rules refuse *new* `expenses` rows tagged personal (`category`, trimmed, any case) and edits
  that tag one personal, so older app versions can't put personal rows where members read them
  (they get a save error). happa's data is test data that is wiped at go-live; `tools/migrate`
  (`--mode full`) writes the old app's personal expenses (`category: 'personal'`) into
  `personalExpenses` with their `day`, a numeric `timestamp` from their date and their day docs,
  built the same way as the rebuild (idempotent: same ids and values). The default fresh start
  copies no expenses.

## Caching (≤ 1 read per app start)

- Startup: `RolesAccessManager.applyShared()` runs on the existing `settings/app` read
  → **0 extra reads**.
- `AppState.settings.roleAccess` is saved with the other settings in `localStorage`
  (`settings`), so the next start (and offline use) applies the last known values before the
  read returns.
- The owner's save applies on the owner's phone at once. Other phones pick it up on their next
  app start (no listener, to keep the cost at zero). The rules always use the live value.

## Safe defaults

- No `settings/app`, no `roleAccess`, a missing role or a bad value → the defaults above
  (today's behaviour + 2-day edit window). The client normalizes; the rules fall back to 2 for a
  missing/non-integer/out-of-range `editDays`.
- An unknown role gets member access in the client (the rules already refuse unknown roles).

## App Check (not enabled, #89)

Today only these rules protect the data: anyone with the public web config can call Firestore
and Auth from a script, so every check above must stay in the rules, not only in the client.
App Check (reCAPTCHA Enterprise for the web, Play Integrity for the APK) would also refuse
calls that don't come from the real app. It is assessed but not enabled; the costs, the
tenant-link-page and old-APK blockers and the rollout order are in
[security.md](security.md#app-check-monitor-mode-off-until-a-site-key-is-set).

## Migration and old APKs

- No data migration. Nothing is written until the owner saves Roles & access.
- Deploying the rules switches on the 2-day window for everyone at once (#87). Old APKs
  (≤ v1.6.1) still show Edit/Delete on older bills; the server refuses the write and the app shows
  its usual "failed" message. Old APKs do not read `roleAccess`, so their page/section hiding
  stays today's hard-coded behaviour (members: no Finance/Reports/Analytics/Sales). Raise
  `minClientVersion` after the update has reached every phone if that matters.
- Managers lose full edits of bills without a server `createdAt` (owner only now). Bills saved
  by old APKs carry no `createdAt`, so they are owner-only for edits/deletes from the start.
- Built on PR #226 (`feat/edit-window-87`): it adds the server `createdAt` and a fixed 2-day
  window. This PR keeps its clock and takes the days from `settings/app.roleAccess` (default 2),
  replacing #226's fixed client helper and "2 days" message. Merge order: #226, then this PR.

## Phase 2 (not in the first PR)

1. **Personal expenses in rules**: done in #98 (see "Personal expenses").
2. **Profit / average cost and stock ₹ value**: client-only by design. Both come from purchase
   rates that members need for billing and stock; hiding them in rules would need owner-only copies
   of purchase rates.
3. **History age and past cash days in rules**: see "Server-side read rules" (stock, dues and the
   cash carry-forward read older records; needs summaries first).
4. History "own bills only" for members (Q31).
5. Expense/withdrawal edit window from `roleAccess` (today a fixed 24 h, #18).
6. Live update via a `settings/app` listener if the owner wants changes to apply without a restart.
7. Rules validation of the whole `roleAccess` shape on write (today: owner-only write, client
   normalization, rules fallback for `editDays`).

## Writes to shared records (#18, #64)

The owner may write any of these (repairs, backup restore). Everyone else:

| Collection | Create | Update | Delete |
|---|---|---|---|
| `expenses`, `withdrawals` | approved user, own `userId`, numeric amount, numeric `timestamp` at most 10 minutes ahead of the server (no future-dated records; Money refuses a future withdrawal date); withdrawals only by roles with **Money** (`finance`) on, the only page that records them (#64; managers by default, members not; +1 read of `settings/app`) | expenses: **void only** (#99, "Voided expenses"), never edited in place (an unconfirmed save sent again unchanged over its id, #153, is a no-op update its creator may write); withdrawals: managers with **Money** on (#64) | expenses: owner only (#99); withdrawals: managers with **Money** on (#64) |
| `stockAdjustments` | **owner/manager** (#64; members never see Stock › Adjustment) | managers (anyone: legacy timestamp backfill, see below) | managers |
| `cashManagement` | approved user, own day `cash_<date>` only, with the fields sign-in sends and no entries | append entries, close, late count; a closed day stays closed | owner |
| `cashSessions` (legacy, backup only) | **owner** (#64) | **owner** (#64) | owner |
| `items` | managers | managers (the app archives and unarchives with `archived`, never deletes, #123) | owner (no app path) |
| `counters` | approved user (bill numbers) | +1 per bill | owner |
| `itemFrequency` | approved user, `global` only (billing ranks items) | approved user: merges into `global.purchase` / `global.sale`, never removing an item | **owner** (#64) |
| `stockCheckpoints` | `current`: managers (anyone approved: the stale mark); `legacyScan`: managers; no other ids, owner included | same | managers |
| `settings/app` | owner | owner; managers only the Aadhat fields with `shopSettings` | owner |
| `settings/accounts` (#74, Money › Worth accounts) | owner; managers with **Money** on: one account per write (`changedId`), `name` 1–40 characters, `balance` a whole number of rupees 0–10,000,000,000, `type` asset or liability, `updatedBy` = self, `updatedAt` = server time, at most 30 accounts (`worthAccountsWriteOk`); an entry's history `lines` (D-103): at most 100, added one at a time (the earlier lines unchanged; the new one with `by` = self, a `YYYY-MM-DD` day `d`, a whole amount `a`, a note `n` of at most 60 characters, known fields only) or removed one at a time, or one line changed in place (same id, the earlier and later lines unchanged, checked like a new line; D-104 amendment); a rename or Merge into… changes two entries in one write, the new one named in `changedId` and the removed one in `removedId` | same | **owner** |
| other `settings` docs (none in use) | **owner** (#64) | **owner** (#64) | **owner** (#64) |
| `users/{uid}/preferences` (never used by the app) | nobody (#64) | nobody | nobody |
| `users/{uid}.savedRanges` (#140, saved period ranges) | the person themself (`savedRangesOk`: "a\|b;a\|b", at most 10 pairs of the app's period presets, ≤ 600 characters); the owner as for any profile | same | owner (with the profile) |
| `users/{uid}.lang` (U-86, app language) | the person themself (`en` or `hi`); the owner as for any profile | same | owner (with the profile) |
| bills (`purchases`, `retailSales`, `wholesaleSales`) | approved user, own `userId`, and `createdAt` = the server time (#115: every happa version sends it; the edit window counts from it) | see "Bill edit window" | owner |

Legacy timestamp backfill (`expenses`, `withdrawals`, `stockAdjustments`, `personalExpenses`, and bills
through payment bookkeeping; anyone
approved): only fills a missing numeric `timestamp` (+ `clientVersion`), with the value the app derives
(`eventTime`): never after the server's time, equal to an old Firestore Timestamp in `timestamp` or
`date`, and within a day of the record's `YYYY-MM-DD` or `DD/MM/YYYY` date. `itemFrequency` items are
not checked one by one (rules can't loop over map keys), so a member can still change an item's numbers.

## People: remove, reject, restore (#84)

- **Remove** (Settings › Team › Remove from shop) clears the role and keeps the profile as `status: 'disabled'`;
  **Reject** (a pending registration) keeps it as `status: 'rejected'`. Neither deletes the profile, and
  registration may only *create* a missing profile, so the person can't come back as a pending request.
  The rules refuse them everything but reading their own profile; the app signs them out with "removed" /
  "rejected, contact the owner". They can't change their profile either.
- **Restore** (Settings › Team › Removed and rejected) puts the person back as a pending registration; the
  owner approves them with a role like any new registration. Every approve, reject, role change, remove
  and restore writes an audit entry (`APPROVE_USER`, `REJECT_USER`, `CHANGE_USER_ROLE`, `REMOVE_USER`,
  `RESTORE_USER`).
- **Own profile writes**: registration writes only `name`, `email` (the signed-in account's own, any case), `role: 'staff'`, `status: 'pending'`
  and the server `createdAt`; afterwards a person changes only their `name` (Settings › account). Their
  phones (#124) are in `deviceLog/{uid}`, which only they write and only they and the owner read.
- **Google sign-in** (off until set up, [google-sign-in.md](google-sign-in.md)): a new Google account gets the same
  pending profile as a registration (Google's name and email) and waits for the owner; nothing is approved by
  the app. An email that already has a password stays the same account (same uid, profile and role).
- **Lost phone**: Settings › Team › Reset password (a Google-only person has no password: Remove, then Restore). Changing the password ends every other sign-in of that
  account within an hour (Firebase revokes its sessions). To stop the lost phone at once, Remove the person
  first, then Restore and approve them after the reset.
- Admin › Clear Data › Users still deletes profiles (a fresh start); those people can register again.

### First owner on a fresh Firebase project

**Cut-over checklist item (#72, `bahi-happa` / `bahi-happa-dev`).** On a new, empty project nobody can
approve anyone: the rules let a sign-up create only its own **pending staff** profile (`role: 'staff'`,
`status: 'pending'`), and only an owner may change `role` or `status`. So the first owner is set outside the
app, once per project, by one of:

- **Firestore console** (signed in as a project Owner): the person registers in the app first (so the Auth
  account and `users/{uid}` exist), then in `users/{uid}` (`dev_users/{uid}` for `dev_` collections) set
  `role` to `'owner'` and `status` to `'active'`. The uid is in Authentication › Users.
- **The migration tool** (`tools/migrate/README.md`): `apply` copies the profiles with their roles and the
  same uids, and `auth:import` the logins, so the old owner arrives as owner.

Then sign in as that owner and approve everyone else in Settings › Team as usual. That first owner can make
others owner from the app (see "Owners" below); the console is needed only once. On their first sign-in
the app lists them in `settings/team.ownerUids` (about 3 minutes after start-up, or sooner when they open Settings › Team or Admin).

## Owners: more than one, never none

A shop can have any number of owners. Every owner has every owner power (all checks are `role == 'owner'`;
notifications, the anomaly scan and Rentals already treat each owner the same), and nothing in the app names
"the" owner.

- **Who changes roles:** only an owner, in **Settings › Team › Edit role**: a choice of **Member / Manager /
  Owner** (the current one marked "(now)"). Managers and members never see Admin or the choice, and the rules
  refuse them any role or status change (their own included) and any write to `settings/team`.
- **Making someone owner** needs a confirmation (en + hi): "*Ramesh will get full control: money, settings,
  people, deleting bills. Make owner?*". Only an **approved** person can be made owner: a pending
  registration is approved as Member or Manager first (the approve list never offers Owner), then made owner
  with Edit role. Two deliberate steps, so an unknown sign-up is never one tap away from full control.
- **Taking it away:** an owner can demote or remove (Delete) another owner, with a strong, red confirmation
  that says they lose full control. An owner can **step down** (their own row has Edit role) to Manager or
  Member; the app then restarts in the new role.
- **Never the last owner:** demoting, removing or stepping down is refused, in the app and in the rules, unless
  another active owner remains. An owner can never remove (disable) themselves or change their own status.
- **The owner list, `settings/team.ownerUids`:** the rules can't count profiles, so the uids of the active
  owners are kept in the team directory, changed **in the same batch** as each role change (an owner added
  on promotion, taken off on demotion or removal). The rules check that a demotion only happens while the list
  has 2+ owners and names that person, that every uid added is an active owner after the write, that a
  listed owner is never taken off without losing the role, and that the list never empties. Two owners
  demoting each other at the same moment both write the list, so the second fails.
- **Backfill (projects from before multi-owner):** each owner's phone lists that owner when they sign in
  (`ensureSelfListedOwner`, about 3 minutes after start-up so it stays out of the first screens' reads, one read, once per phone), the owner's phone lists
  any owner it sees in the profiles when it rebuilds the team directory, and Admin lists every active owner
  right before a demotion or removal. Until an owner is listed, nobody can demote anyone on the strength of
  them (the list may under-count, never over-count). An older app that rewrites the whole directory drops
  the list; the next owner sign-in or Admin visit lists the owners again.
- **The first owner ("Founder" / "पहला मालिक"), `settings/team.firstOwnerUid`:** the shop's founding owner.
  While they are an active owner, **no other owner can demote, remove (Delete) or disable them**: in Settings ›
  Team their row has the Founder tag and, for other owners, no Edit role or Remove from shop (a note says "Only the
  founder can change their own role or remove themselves."); the rules refuse it too. They can **step down**
  like any owner (only with another active owner; the confirmation warns that they then lose the
  protection), and are then an ordinary person whom owners may change again. The tag is also in Settings ›
  Team › People.
  - **Set once:** the owner's phone records it during the owner-list backfill (when it reads the profiles:
    Admin visit, the daily directory check) if it is missing: the earliest-created active owner (`createdAt`;
    a profile without one counts as earliest; ties by uid). The rules accept it only once, only an active
    owner who is in `ownerUids`; after that nobody changes or drops it (nor deletes `settings/team`), except:
  - **Hand over (transfer):** only the first owner, after a confirmation ("*Ramesh becomes the
    founder… Make founder?*"), on another active owner's row: **Make founder**. Audit `CHANGE_USER_ROLE`
    `to: 'founder'`. Use it before stepping down to keep a protected founder.
- **The demoted owner is told:** when an owner demotes another owner, the same save writes a notification
  for that person (`notifications`, type `role_change`, `newRole`): their bell (and the phone's status bar,
  docs/notifications.md) says "*Me changed your role to Manager*" / "*Me ने आपकी भूमिका बदलकर मैनेजर कर
  दी*". The rules allow that notification only from an owner, only in the batch that takes the owner role
  off that same person, with the role they now have. A step down or a removal sends none.
- **Audit:** every change writes `CHANGE_USER_ROLE` with who (the entry's `userId` / `userName`), whom
  (`details.targetUserId`, `targetName`) and `from` → `to` (removing an owner: `to: 'removed'`, besides
  `REMOVE_USER`; handing over the first owner: `to: 'founder'`).
- Rules: `profileRoleChangeOk()`, `teamOwnersOk()`, `roleNoteOk()` (docs/security.md, "user profile rules").

## Manual reminders on Today (#86)

Shop-wide to-dos ("Collect from Ramesh on Friday") in `reminders/{id}` (+ `dev_`), in-app only (#58: no push).
Default chosen (the owner can ask for another): **reminders belong to the shop, not to one person**.

| | Owner | Manager | Member |
|---|---|---|---|
| See open reminders on Today (due, next 7 days, later counted) | ✓ | ✓ | ✓ |
| Add a reminder (title, date today or later, optional party, repeat: once / every day / week / month) | ✓ | ✓ | – |
| Change an open one (title, date, party, repeat), any of them | ✓ | ✓ | – |
| Mark one done (it goes for everyone; a repeating one makes its next copy, REM-6) | ✓ | ✓ | ✓ |
| Cancel one | ✓ | ✓ | – |
| Delete (cleanup) | ✓ | – | – |

The rules check the shape (title 1–120 letters, `dueDate` 'YYYY-MM-DD' not before yesterday in India, at most
about two years ahead, party ≤ 80, `repeat` 'daily' / 'weekly' / 'monthly' with `repeatDay` 1–31 for monthly
only), that the writer names themself with the server time (`createdBy` / `createdAt`, `updatedBy` /
`updatedAt`, `doneBy` / `doneAt`, `cancelledBy` / `cancelledAt`), and that done and cancelled are
final. A change (owner / manager) touches only title, date, party and repeat of an open reminder; a changed
date is checked like a new one, an unchanged one may have passed. The next copy of a repeating reminder is
written in the same batch as its Done (`nextId` on the done one, `repeatOf` on the copy), so a member may
create it: the rules require the reminder it copies to be open and repeating before the batch and done with
that `nextId` after it, the same title, party, repeat and `repeatDay`, and a later date in the create range
(the exact date, REM-6, is the app's). A repeating reminder is never marked done without its copy (an older
app's plain Done is refused, so a series can't end by accident); to stop one, change it to "Once" or cancel it. Whose
reminders a manager may change is the shop-wide default (any); Q61–Q64 of #111 are still open. Today listens to the open ones only (`status == 'open'`, soonest
due first, at most 50, index `status` + `dueDate`; one listener per sign-in: 1 read when there are none, then only changes).

## Settings sections (who sees what)

Settings shows **Common** to everyone, plus the section of the business open in the switcher, with a
small button to view the other business's section when the user may see it
(`utils/settings-sections.js`, `settingsView()`):

| Section | Sees | Edits | Stored in |
|---|---|---|---|
| Common: language, account (name, change password, sign out), notifications, printer, install, What's new / About | everyone | own device / own profile | device, `users/{uid}.name` (and `users/{uid}.savedRanges`, Money / Insights saved ranges, #140) |
| Common: Printed bill (bottom line, bill QR, bill language, print darkness, logo; #107) | everyone | owner; managers with `shopSettings` | `settings/app.receipt` (read at start-up, no extra read; the rules check its shape and keep the 1-bit logo to 384 × 120 dots, at most 7,680 base64 characters). Printers and paper width stay on each phone. A phone with its own older choices offers them once to the owner / an allowed manager ("Use this phone's choices for all phones") while none are shared |
| Common: Roles & access (+ People) | owner | owner | `settings/app.roleAccess`, `users/{uid}.rentRole` |
| Aadhat: business name and details, UPI ID, labour, bill checks, bill numbers, opening stock link | Aadhat owner and managers | owner; managers with `shopSettings` (UPI ID: this device) | `settings/app` (read at start-up, no extra read); UPI ID on the device |
| Rentals: defaults for new leases (due day, yearly %, electricity rate, tenant link), business name and address on rent receipts and tenant pages | Rentals owner and managers | owner and Rentals managers | `rent_settings/default` (+ `dev_`), read only when this section is shown, a tenant moves in or a payment is recorded |

Rent receipts (`rent_receipts`, numbered by `rent_counters/receipts_<year>`): issued by anyone with a
rentals role with the payment they record; a payment saved without one gets it later from its writer or
from the owner / a Rentals manager (Issue receipt); never edited or deleted; only the owner and Rentals
managers cancel one (void, with a required reason and an audit entry).

Security deposits (`rent_deposits/{tenantId}`, #157): anyone with a rentals role records an entry
(received, adjusted against a month's rent, refunded), signed with their uid; the balance can never go
below 0 and an adjustment must pay that month in the same write (rules). Only the owner edits or
removes an entry or deletes a ledger. Deposits are never Aadhat cash.

Property expenses (`rent_expenses`, #157): anyone with a rentals role adds one (for a property or one of
its units), signed with their uid; only the owner edits or deletes one. They are never Aadhat expenses or
Aadhat cash.

Settings is a short list (language, account, then one row per group); each group is a sub-page with Back
(the phone's back gesture returns to the list too). Everyone sees Appearance, Notifications, Updates (D-088), Printing & receipts, Billing tools
(the Photo of weights switch stays owner-only) and Help & about; Settings › Aadhat shows for the Aadhat owner and
managers (edits per `shopSettings`), Settings › Rentals for the Rentals owner and managers, Settings › Team (Roles &
access, People) for the owner only. Routes: `settings` (the list), `settings-appearance`, `settings-notifications`, `settings-updates`, `settings-printing`,
`settings-billing`, `settings-shop`, `settings-rentals`, `settings-team`, `settings-help`; old ones keep working:
`settings-common` (→ the list), `settings-roles` (→ Team), `admin-configure` and `settings-aadhat` (→ Aadhat), `settings-notify` (→ Notifications), `settings-app-updates` (→ Updates), and
Admin's old Configure tab opens Settings › Aadhat. A group the role may not see opens the list instead.
