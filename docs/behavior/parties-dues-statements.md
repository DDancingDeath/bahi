# Parties, dues, payments and statements

> Part of the [behavior spec](README.md). Describes main as of 59933181 (10 Dec 2026).

Roles: **owner**, **manager**, **member** (stored as `staff`). "Sees Dues" = the Roles & access switch **Dues page**
(on by default for managers and members; the owner always). Figures follow [calculations.md](../calculations.md)
(PARTY, BILL-DUE, OVERDUE, O1–O6, DUE-PAY, DUE-CHECK, DUE-FIFO, DUE-ALL, ST3, RB-1 … RB-13, REM-1, REM-5, REM-6).

## Parties: who is the same party

### B-DUE-001 Bills match by name only
- **Behavior:** There is no party list or party record. A party is the name typed on its bills. Two bills belong to the same party when their names are equal after Unicode NFC, trimming, collapsing inner spaces and ignoring case ("test party" = "Test  Party "). Nothing else is folded: "Ramesh Ji", "R. Kumar", "रमेश", a nukta letter (क़ vs क) and "Ramesh - 9876543210" are each a different party. A merge tool, party ids, phone consent and "Possible duplicates" (docs/parties-design.md) are a proposal and are not built.
- **Who:** everyone signed in.
- **Status:** `As built` (PARTY rule, #139 phase 1).
- **Source:** `#139`, `www/js/utils/parties.js` (partyNameKey, sameParty).

### B-DUE-002 The name shown for a party on Dues
- **Behavior:** When a party's open bills use several spellings, Dues, Today's reminders and the name suggestions show the spelling used on the most bills; on a tie the one with more words starting with a capital letter; then the one seen last.
- **Who:** everyone who sees Dues.
- **Status:** `As built`.
- **Source:** `#139`, `www/js/utils/parties.js` (pickPartyName), `www/js/utils/aging.js` (buildAging).

### B-DUE-003 The name shown in the party ledger
- **Behavior:** The Party ledger's party picker and its title show the first spelling met among the loaded bills, not the most used one, so the same party can be spelt differently there and on Dues.
- **Who:** roles that open Statements.
- **Status:** `As built`.
- **Source:** `www/js/utils/statements.js` (partyLedger, partyChoices).

### B-DUE-004 Customers and suppliers are separate; someone who is both has two balances
- **Behavior:** Sale bills (retail and wholesale) make what a party owes the shop; purchase bills make what the shop owes. A person who both sells to and buys from the shop appears once under Purchases and once under Sales, with two separate balances. They are never netted against each other. On every Purchase screen the party is called **Customer** (ग्राहक), never "Supplier"; the ledger's two sides are **Sale customers** and **Purchase customers**; the purchase reminder on Today says **Pay customers**.
- **Who:** everyone signed in.
- **Status:** `Decided` (D-009; D-052 for the Insights wording).
- **Source:** `#522`, `www/js/utils/aging.js` (dueRows), `www/js/i18n/en.js` (ui.insights.customers / suppliers, ui.today.reminder_pay).

### B-DUE-005 Bills without a name
- **Behavior:** Open bills with a blank name group into one party shown as *No name* (बिना नाम) on Dues. It has no Statement ledger link (its ⋯ › Statement prints the open-bills statement, B-DUE-074).
- **Who:** everyone who sees Dues.
- **Status:** `As built`.
- **Source:** `www/js/modules/outstanding.js` (renderAging).

### B-DUE-006 The duplicate-bill warning compares names differently
- **Behavior:** The duplicate-bill check alone compares names by trimming and lower case only, without NFC or collapsing inner spaces ("Ram  Lal" and "Ram Lal" are not the same bill to it).
- **Who:** everyone who saves bills.
- **Status:** `As built` (kept as before #139).
- **Source:** `www/js/utils/parties.js` (duplicateCheckNameKey).

## Name suggestions while billing

### B-DUE-007 Where suggestions appear
- **Behavior:** Typing in the **Customer** name field of the Purchase form or the Retail sale form opens a list titled "Names used on bills" with the names on the bills of that kind already loaded on the phone (no read). Voided bills and nameless bills are left out. The Wholesale form uses its own plain name list, not this one.
- **Who:** everyone who bills.
- **Status:** `As built`.
- **Source:** `#139` (phase 1, plan P3.B2), `www/js/ui/party-suggest.js`, `www/js/utils/party-match.js` (partyEntries).

### B-DUE-008 How a typed name matches
- **Behavior:** A party is listed when every typed word starts a word of its name in a loose spelling: Latin and Devanagari match each other ("सीता" finds Sita Devi, "sit" finds Sita Devi, "devi s" finds Sita Devi); ph = f, w = v, z = j, q = k, ee = i, oo = u, doubled letters count once. At most 5 are listed, the party with the newest bill first, then the one with more bills, then by name. The party whose name is exactly what is typed is not listed. A "Name - Number" typed name matches on its name part.
- **Who:** everyone who bills.
- **Status:** `As built`.
- **Source:** `www/js/utils/party-match.js` (looseWord, matchParties), `www/js/__tests__/party-suggest.test.js`.

### B-DUE-009 What each suggestion shows
- **Behavior:** Each row shows the name and what is open on that party's loaded bills: "owes ₹X" (sales), "we owe ₹X" (purchases) or "no dues". The figure equals that party's Dues total. While a bill is being edited, that bill is left out of the figure.
- **Who:** everyone who bills.
- **Status:** `As built`.
- **Source:** `www/js/ui/party-suggest.js` (dueText).

### B-DUE-010 Picking a suggestion
- **Behavior:** A tap fills the name. With a keyboard: ↓ opens the list or moves down, ↑ moves up (both wrap), Enter fills the highlighted name, Esc closes without filling, Tab closes. While a phone keyboard is still composing a word the list follows it letter by letter, and Enter and the arrows stay the keyboard's until the composition ends. Filling a name updates the bill checks, the "Already owes" line and the auto-save as if typed.
- **Who:** everyone who bills.
- **Status:** `As built`.
- **Source:** `www/js/ui/party-suggest.js` (onKeydown, choose), commit b8f43c6b.

### B-DUE-011 "Did you mean …?"
- **Behavior:** After the name field is left, a typed name that no loaded bill uses but that is close to a known party shows "Did you mean Sita Devi?" ("Did you mean Sita Devi (owes ₹2,000)?" when that party owes) with **Use** (fills the known name) and **Yes, it's right** (keeps the typed name and stops asking for that name on that form while the app is open). Close means: the same loose spelling with honorifics (ji, bhai, bhaiya, seth, sethji, sahab, saheb, shri, sri) left out, one name starting the other with at least 4 letters, or 1 letter different (2 letters from 6 letters on). Names under 3 letters never trigger it. It is a warning only and never blocks saving. While a press is held (e.g. on Save) the line waits until the press ends so the button does not move.
- **Who:** everyone who bills.
- **Status:** `As built`.
- **Source:** `#139`, `www/js/utils/party-match.js` (closeParty), `www/js/ui/party-suggest.js` (renderNameHint), commit bf33f27b.

## "Already owes" line under the name

### B-DUE-012 The line
- **Behavior:** Under the party name on Purchase, Retail sale and Wholesale, when that party already has open dues, a line shows "📥 Already owes ₹4,500 on 3 bills (oldest 42 days)" (sales) or "📤 We owe ₹4,500 on 3 bills (oldest today)" (purchases), ending in "›". Age text: "oldest today", "oldest 1 day", "oldest N days" or "date unknown". It is hidden for a blank name or nothing owed. Its figure is exactly that party's total on the matching Dues list (Wholesale counts only bills saved from the Wholesale page). The bill being edited is left out. Information only: it never blocks saving.
- **Who:** everyone who bills.
- **Status:** `As built`.
- **Source:** `#166`, `www/js/ui/party-due-line.js`, `www/js/utils/party-due.js`.

### B-DUE-013 Colour and "updating"
- **Behavior:** The line turns amber once the party's oldest open bill is more than 30 days old. While the dues come from the phone's cache only (the server has not answered yet), it adds "· updating…".
- **Who:** everyone who bills.
- **Status:** `As built`.
- **Source:** `www/js/ui/party-due-line.js`.

### B-DUE-014 A contact name falls back to the plain name
- **Behavior:** For a name filled from a contact ("Ramesh - 9876543210") with nothing owed under that exact name, the line shows the dues under the plain name: "“Ramesh” (older bills): Already owes ₹1,200 on 1 bill (oldest 5 days)". The two are never merged. While a keyboard is still composing, only the exact name is used.
- **Who:** everyone who bills.
- **Status:** `Decided` (owner, v730).
- **Source:** `www/js/utils/party-due.js` (partyDue), commit cd302ce9.

### B-DUE-015 Tapping the line
- **Behavior:** Opens Dues on that form's list (Purchases, Retail or Wholesale) for that visit only, showing only that party's bills ("Showing only Ramesh" with **Show all**).
- **Who:** everyone who bills and sees Dues.
- **Status:** `As built`.
- **Source:** `www/js/ui/party-due-line.js`, `www/js/modules/outstanding.js` (showParty).

## Picking a name from the phone's contacts

### B-DUE-016 The 👤 button
- **Behavior:** A **Pick contact** (👤) button sits beside the name on Billing (Purchase and Retail sale) and on Wholesale. It is hidden for a role whose Roles & access switch **Pick names from phone contacts** is off (on by default for managers and members).
- **Who:** owner; managers and members with the switch on.
- **Status:** `As built` (Q52 of #111).
- **Source:** `#495`, `www/templates/billing.html`, `www/templates/wholesale-sales.html`, `www/js/utils/helpers.js` (pickContact).

### B-DUE-017 What a picked contact fills
- **Behavior:** The name alone goes in the name field and the number in that form's **Phone** box (B-BILL-123), so a person picked from contacts is the same party on Dues as one typed by hand (D-123); a contact with no number leaves the Phone box as it is, one with no name leaves the name. A contact with no number empties the Phone box (the number there was the person before's). Dues' **Add due** (no Phone box) gets the name (the number when there is no name) and saves the picked number as the due's phone while the name is unchanged. The number is the first one marked mobile, else the first Indian mobile, else the first number; an Indian number is cut to 10 digits ("+91 98765-43210" → 9876543210); others keep their digits and a leading +. The phone's contacts are never saved anywhere else. Bills saved before keep their "Name - Number" names (never rewritten): on the bill form the plain name's "Already owes" line shows their due (B-BILL-011), and Dues' "Same person?" suggests joining them with the plain name (D-119; the merge keeps the number as the bill's phone).
- **Who:** as B-DUE-016.
- **Status:** `Decided` (D-123; was "Name - Number", owner, v730).
- **Source:** `www/js/utils/helpers.js` (pickContact), `www/js/utils/contact-picker.js` (firstMobile, normalisePhone).

### B-DUE-018 Permission and unsupported devices
- **Behavior:** In the Android app the first tap asks for the Contacts permission. Refused: "Contacts permission is off. To pick a contact, allow it in the phone's Settings › Apps › this app › Permissions › Contacts. Or type the name." and the app does not ask again while it stays open (nor after Android's "don't ask again"). Chrome on Android uses the browser's contact picker. Elsewhere (desktop, iOS, Firefox, an old APK without the plugin) the tap shows "Picking contacts isn't available on this device. Type the name instead." and puts the cursor in the name field. Closing the picker is silent; any other failure says "Couldn't open your contacts. Try again, or type the name."
- **Who:** as B-DUE-016.
- **Status:** `As built`.
- **Source:** `#495`, `www/js/utils/contact-picker.js`, `www/js/__tests__/contact-picker.test.js`.

### B-DUE-019 A contact-filled name is its own party
- **Behavior:** "Ramesh - 9876543210" groups separately from "Ramesh" on Dues, statements and Insights (B-DUE-001); only the suggestions and the "Already owes" line point to the plain name's older bills.
- **Who:** everyone.
- **Status:** `As built`.
- **Source:** `www/js/utils/parties.js` (nameWithoutPhone), `www/js/__tests__/party-suggest.test.js`.

## Contact details never go to AI

### B-DUE-020 Contact scrubbing for Ask
- **Behavior:** Everything Ask sends to Gemini has contact details removed first: phone numbers in any form (+91, spaces, dashes, dots, brackets, Devanagari digits, any run of 7+ digits), e-mail addresses, UPI ids (name@bank), tel:/mailto:/wa.me links and addresses (house / flat / plot / shop numbers, PIN codes, road or lane names, village / post office / district / tehsil / thana and their Hindi words). Fields named like phone, mobile, email, address, contact, UPI, GSTIN, PAN, Aadhaar, ids and tokens are dropped whole. A name with a number glued on ("Maahi - 8298681024") keeps the name. Bill numbers like P20261124-085 and dates are kept.
- **Who:** everyone who uses Ask.
- **Status:** `Decided` (D-033, D-067).
- **Source:** `www/js/utils/contact-scrub.js`, `www/js/__tests__/ask-ai.test.js`.

## Dues page: getting there and what it lists

### B-DUE-021 Where Dues is
- **Behavior:** **Dues** (बकाया; the page title also says Dues) is the first page in More. Other doors: Today › Reminders (Open dues), Money › Worth (To receive / To pay), Insights › a party › Dues ›, Wholesale › Wholesale dues, and the "Already owes" line on a bill.
- **Who:** everyone who sees Dues.
- **Status:** `Decided` (D-060, D-011 for the word "Dues").
- **Source:** `www/templates/due.html`, docs/pages/outstanding.md.

### B-DUE-022 Who sees Dues
- **Behavior:** The owner always; managers and members while their **Dues page** switch is on (default on). The wholesale dues need the **Wholesale page** switch as well (managers on, members off).
- **Who:** as stated.
- **Status:** `Decided` (D-079, #125).
- **Source:** `docs/role-permissions.md`, `www/js/modules/outstanding.js` (seesWholesale).

### B-DUE-023 No reads; cached figures
- **Behavior:** Dues reads nothing of its own: every bill with an open due is already on the phone, however old. Until the server answers, the page shows "Updating… these figures may change when the latest entries arrive." The page redraws by itself when bills change.
- **Who:** everyone who sees Dues.
- **Status:** `As built` (#59, #66).
- **Source:** `www/templates/due.html`, `www/js/modules/outstanding.js`.

### B-DUE-024 Which bills are listed
- **Behavior:** Each list holds the bills whose due (BILL-DUE) is more than ₹0.005. Voided (deleted), cleared, written-off and demo (SAMPLE) bills owe nothing and are not listed. An advance (a stored due below 0) is not listed and does not lower the totals. Old-app opening records are listed with an **Old app** chip and the line "From the old app: bill total ₹X, paid before the move ₹Y".
- **Who:** everyone who sees Dues.
- **Status:** `Decided` (D-019, D-006, D-072, D-049).
- **Source:** `www/js/utils/aging.js` (dueRows), `www/js/utils/money.js` (outstandingDue).

### B-DUE-025 Purchases | Sales with their totals
- **Behavior:** Two buttons at the top: **Purchases** and **Sales**, each with its total due beside it (nothing when ₹0). The Sales total follows the All / Retail / Wholesale chip, so it always matches the list below.
- **Who:** everyone who sees Dues.
- **Status:** `As built` (U-69, NEW-01).
- **Source:** `#512`, `www/js/modules/outstanding.js` (renderSegTotals).

### B-DUE-026 All / Retail / Wholesale under Sales
- **Behavior:** Under Sales, chips **All** (सभी), **Retail** (खुदरा) and **Wholesale** (थोक). All = retail and wholesale together, and each bill then carries a Retail / Wholesale tag. A role without the Wholesale switch sees no chips and Sales is retail only. Purchases shows no chips.
- **Who:** everyone who sees Dues.
- **Status:** `Decided` (owner decision #125).
- **Source:** `www/js/modules/outstanding.js` (syncFilterButtons), `www/js/utils/aging.js` (DUE_FILTERS).

### B-DUE-027 Which list opens
- **Behavior:** The first visit opens Sales › All. Afterwards a plain visit opens the list last picked on the page while the app stays open (not kept after a restart). A link that chooses a list (Wholesale dues, Today's Collect / Pay, the "Already owes" line, the Dues summary notification) shows it for that visit only and does not change the remembered list. Changing the list clears the search, the age group and the party filter.
- **Who:** everyone who sees Dues.
- **Status:** `As built` (U-69, NEW-01).
- **Source:** `www/js/modules/outstanding.js` (homeFilter, filterDue, open).

### B-DUE-028 Layout of the control row
- **Behavior:** One row holds the search box, a compact select for the parties' order (**Amount** / **Oldest**), the **Filters** button (as History: aria-expanded, a badge with how many filters are on) and ＋ Add due; there is no separate Sort switch. Filters opens a panel, closed at first, with Type (All / Retail / Wholesale, Sales only, for roles that see wholesale) and Age (B-DUE-128), and **Clear filters** while one is on. The search placeholder is "Search by customer name or ID…" on Sales and "Search name or bill no." on Purchases.
- **Who:** everyone who sees Dues.
- **Status:** `Decided` (D-078).
- **Source:** `#641`, `www/templates/due.html`.

## Dues by age

### B-DUE-029 The hero
- **Behavior:** Above the parties: the title ("To receive, by age", "Retail: to receive, by age", "Wholesale: to receive, by age" or "To pay, by age"), the list's total due in large figures, "Overdue (> 30 days) ₹X" under it, and a bar split by age: up to 30 days grey, 31–60 amber, 61–90 orange, 90+ red. Nothing is drawn when the list has no due.
- **Who:** everyone who sees Dues.
- **Status:** `Decided` (D-018; docs/pages/outstanding.md).
- **Source:** `#46`, `www/js/modules/outstanding.js` (renderAging).

### B-DUE-030 How old a bill is
- **Behavior:** Age = whole local (IST) calendar days from the bill's date (its timestamp, else its date, else when it was created) to today; the time of day never matters; a future-dated bill is 0 days. Shown as "today", "1 day", "N days". A bill with no usable date shows "date unknown", counts in 90+ and is overdue.
- **Who:** everyone who sees Dues.
- **Status:** `Decided` (D-018).
- **Source:** `www/js/utils/aging.js` (ageInDays, bucketIndex), `www/js/__tests__/outstanding-aging.test.js`.

### B-DUE-031 Overdue means more than 30 days
- **Behavior:** A bill is overdue when it still owes and is more than 30 days old: 31 days is overdue, 30 is not. The overdue amount is the due on overdue bills only. The same rule and the same ₹ are used by Dues, Today's reminders and Insights.
- **Who:** everyone.
- **Status:** `Decided` (D-018, OD-08).
- **Source:** `#389`, `www/js/utils/aging.js` (OVERDUE_DAYS).

### B-DUE-032 Age groups
- **Behavior:** Four buttons: "0–30 days", "31–60 days", "61–90 days", "90+ days" (90+ means 91 days and older), each with its ₹ and "N bills"; an empty group is dimmed and not coloured. Tapping a group shows only its bills and only the parties with a bill in it, with "Showing one age group — tap it again to show all."; tapping it again shows all.
- **Who:** everyone who sees Dues.
- **Status:** `As built`.
- **Source:** `#46`, `www/js/utils/aging.js` (AGING_BUCKETS, filterBillsByBucket).

### B-DUE-033 Colour of a due
- **Behavior:** An age or due is ink up to 30 days, amber after 30 days and red after 90 days. ₹0 or an unknown age is ink.
- **Who:** everyone.
- **Status:** `As built` (DIRECTION 3.1).
- **Source:** `www/js/utils/aging.js` (dueTone).

## Who to chase first

### B-DUE-034 The chase row
- **Behavior:** On Sales lists only (never Purchases): one closed row "Who to chase first (N)" (पहले किससे वसूली करें) showing the top party and "₹Y overdue". Opening it lists the parties with an overdue bill: the oldest age group first, then the biggest total, then the older due; at most 5. Each line: name — total · "₹Y overdue" and "oldest N days". No row when nobody is overdue. It hides while searching.
- **Who:** everyone who sees Dues.
- **Status:** `Decided` (owner, 4 Dec 2026).
- **Source:** `www/js/utils/aging.js` (chaseFirst), `www/js/modules/outstanding.js` (renderAging).

### B-DUE-035 Tapping a chase line
- **Behavior:** When the person may receive payments and the party's bills are all on one list (Retail or Wholesale), the tap opens that party's **Receive or clear** sheet on Record payment at once (B-DUE-126); otherwise it shows that party's bills.
- **Who:** everyone who sees Dues.
- **Status:** `As built` (U-20).
- **Source:** `#512`, `www/js/modules/outstanding.js` (chaseTap).

## Parties on Dues

### B-DUE-036 The parties list
- **Behavior:** "By party (N)", open by default (its open/closed state is kept while the page is open). Each row: a round avatar with up to two initials (a person icon for No name), the name, a red **Over 90 days** badge when the party's oldest due is more than 90 days old (or undated), "N bills · oldest N days · ₹Y overdue" (the overdue part only when above ₹0), and the party's total on the right.
- **Who:** everyone who sees Dues.
- **Status:** `Decided` (D-018 for "total and, separately, the overdue part").
- **Source:** `#46`, `www/js/modules/outstanding.js` (renderAging).

### B-DUE-037 Order of the parties
- **Behavior:** **Amount** (default): biggest total first, then the oldest due, then name. **Oldest**: oldest due first (undated counts as oldest), then the biggest total, then name. The choice is kept while the app is open.
- **Who:** everyone who sees Dues.
- **Status:** `As built`.
- **Source:** `www/js/utils/aging.js` (sortParties), `www/js/modules/outstanding.js` (setAgingSort).

### B-DUE-038 Tapping a party
- **Behavior:** Shows only that party's bills (the bills list opens and scrolls into view) with a note "Showing only Ramesh" and **Show all**.
- **Who:** everyone who sees Dues.
- **Status:** `As built` (U-19).
- **Source:** `#512`, `www/js/modules/outstanding.js` (openParty, renderPartyFilterNote).

### B-DUE-039 A party row's actions
- **Behavior:** **Receive or clear** (पैसा लें या चुकता करें; Purchases: **Pay or clear**) when the person may receive payments: it opens the party's Receive or clear sheet (B-DUE-126), also for a party with both retail and wholesale dues in Sales › All. A 📞 **Call** button only when a phone is stored on the party's bills. A ⋯ menu with **Remind** (Sales only) and **Statement**.
- **Who:** everyone who sees Dues (Receive or clear: B-DUE-060).
- **Status:** `Decided` (D-109 for the one button; #77, U-20).
- **Source:** `#512`, `www/js/modules/outstanding.js` (renderAging).

### B-DUE-040 The party's phone
- **Behavior:** The phone used by Call and Remind is the one stored on the party's newest open bill that has one (`customerPhone`, `phone` or `mobile`: the Phone box of new bills, D-123, and old-app opening records; a UPI ID is never used). A number inside a "Name - Number" name is not used here. Call opens the dialler with +91 and the number; without a phone it says "No phone number on this party's bills".
- **Who:** everyone who sees Dues.
- **Status:** `As built`.
- **Source:** `www/js/utils/aging.js` (billPhone), `www/js/modules/outstanding.js` (callParty).

## The bills on Dues

### B-DUE-041 Bills folded under the parties
- **Behavior:** Below the parties, "Bills (N)" is a toggle. The bills stay folded until the toggle is tapped or a party, an age group or a search is chosen. Closing the toggle also clears the party and age-group filters.
- **Who:** everyone who sees Dues.
- **Status:** `As built` (U-19).
- **Source:** `#512`, `www/js/modules/outstanding.js` (billsShown, toggleBills).

### B-DUE-042 A bill row
- **Behavior:** Bills are listed newest first. Each row: "#bill no." (a link that opens the bill's details; wholesale bills open in the Wholesale bill view), the Old app chip, the Retail / Wholesale tag (Sales › All only), the party name, "Due ₹X" on the right; under it the date, "by <name who saved it>" and the age tag (amber after 30 days, red after 90).
- **Who:** everyone who sees Dues.
- **Status:** `As built` (F19).
- **Source:** `www/js/modules/outstanding.js` (renderDue, showDetails).

### B-DUE-043 Receive or clear on a bill
- **Behavior:** Each bill has one **Receive or clear** button (Purchases: **Pay or clear**), and **Change** next to it on a due added on Dues. It opens the bill's Receive or clear sheet (B-DUE-126): at the top the bill number (or "Due added" / "Old app"), the party, "Total to receive" / "Total to pay", "Received" / "Paid" so far and "Due"; then the tabs Record payment and Clear due. (It replaced the bill's folded "Receive or clear this bill" part with its Cash ₹ / Online ₹ boxes, Record, Mark as cleared… and Write off as bad debt.)
- **Who:** everyone who sees Dues.
- **Status:** `Decided` (D-109, D-110).
- **Source:** `www/js/modules/outstanding.js` (renderDue, clearBill).

### B-DUE-044 Search
- **Behavior:** The search matches any text on the party rows and bill rows (name, bill number, amounts, dates), any case. While searching, the hero and the chase row are hidden, the bills show, and a search that matches nothing says "Nothing matches “abc”" with **Clear search**; the ✕ in the box clears it.
- **Who:** everyone who sees Dues.
- **Status:** `As built` (#46, U-72).
- **Source:** `#512`, `www/js/modules/outstanding.js` (searchOutstanding, clearSearch).

### B-DUE-045 Empty states
- **Behavior:** With nothing to show the list says, as fits: "No purchase dues", "No sale dues", "No retail sale dues", "No wholesale dues", "Nothing due for this party" (party filter) or "No bills in this age group".
- **Who:** everyone who sees Dues.
- **Status:** `As built`.
- **Source:** `www/js/modules/outstanding.js` (renderDue).

## Recording a payment on one bill

### B-DUE-046 Amounts
- **Behavior:** In the bill's sheet (B-DUE-126) the amount is typed with **All in cash**, **All online** or **Part cash, part online** (the cash typed; the rest online), saved as the cash and online parts. Each part is saved in whole rupees, rounded half up. Only when an old bill's due has paise (saved before whole rupees) and the payment is exactly that due, the paise go into one part (the one typed with paise, else the larger) so the due reaches ₹0. Negative or empty: "Please enter a valid payment amount". More than the bill's due (+ ₹0.01): "Payment is more than the due" (said under the amount, the sheet stays open). On success the sheet closes and the toast says "✓ Payment of ₹X recorded".
- **Who:** everyone who sees Dues.
- **Status:** `As built` (DUE-CHECK, #129).
- **Source:** `www/js/utils/calc/billing.js` (validateDuePayment), `www/js/modules/outstanding.js` (recordPayment).

### B-DUE-047 Needs the internet
- **Behavior:** A payment is saved only online, as one server transaction (it never waits in an offline queue). Offline: "Internet required to record payment". The server re-reads the bill; if the due is now lower than the payment: "Payment is more than the due (₹X)" and the list redraws.
- **Who:** everyone who sees Dues.
- **Status:** `As built` (#70, #98).
- **Source:** `www/js/modules/outstanding.js` (_recordDuePayment, applyPaymentTransaction).

### B-DUE-048 Recorded at most once
- **Behavior:** A double tap records one payment; the Receive or clear buttons are disabled while one is saving. When the server's answer is lost the app says "No answer from the server. Checking whether the payment was recorded…", looks at the bill (this phone's copy, then the server) and then says it was recorded, "The payment of ₹X was not recorded. Please try again.", or "Could not confirm the payment of ₹X: no answer from the server. Check this bill before entering it again; the same amount entered again is never recorded twice." The same payment (same bill, cash, online and action) tried again is never recorded twice.
- **Who:** everyone who sees Dues.
- **Status:** `Decided` (D-1 of #70; docs/pages/outstanding.md DUE-PAY).
- **Source:** `#70`, `www/js/services/payment-intents.js`, `www/js/modules/outstanding.js` (afterPaymentFailure).

### B-DUE-049 The same amount again
- **Behavior:** Once a lost payment shows on the bill, entering the same amount on that bill within 10 minutes is reported as "✓ This payment of ₹X was already recorded. It was not recorded again." Later the app asks "Record it again?" ("₹X on this bill was already recorded at 5 Dec, 3:05 pm … Record another ₹X now?") with **Record again**.
- **Who:** everyone who sees Dues.
- **Status:** `Decided` (D-1 of #70).
- **Source:** `www/js/modules/outstanding.js` (landedBeforeSend).

### B-DUE-050 Refused payments
- **Behavior:** Another phone's payment on the same bill at the same moment: "Not recorded: another payment on this bill was recorded at the same moment. Due now ₹X. Check before entering ₹Y again." and the bill shows the server's due. A phone clock 10 minutes or more off: "Your phone's time is wrong. Fix the date and time to record payments." A deleted bill: "This bill was deleted, so nothing can be recorded on it." Any other refusal: "Not recorded: the server refused this change. Check the bill and try again." The raw error is never shown.
- **Who:** everyone who sees Dues.
- **Status:** `Decided` (D-2 of #70, #184).
- **Source:** `www/js/modules/outstanding.js` (afterPaymentFailure, paymentRefusedText).

### B-DUE-051 Where a payment counts
- **Behavior:** A payment counts on the day it is made, not on the bill's day (Today, the cash drawer, Money). When today's cash session is open, the payment is also added to it as a drawer leg in the same save; cash moves the drawer, online does not. Dues, Wholesale, Today and the Cash page redraw at once.
- **Who:** everyone who sees Dues.
- **Status:** `As built` (#98, #107).
- **Source:** `www/js/modules/outstanding.js` (applyPaymentTransaction, refreshAfterPayment), `www/js/utils/due-payments.js`.

### B-DUE-052 Anyone who sees Dues may record, any time
- **Behavior:** Recording a payment, clearing or writing off a due is bookkeeping, not an edit: it is not limited by the role's edit days and works on any open bill, for every role. Each payment writes an audit entry in the same save.
- **Who:** owner, manager, member.
- **Status:** `Decided` (OD-14; docs/role-permissions.md).
- **Source:** `firestore.rules` (paymentMoneyOk), `www/js/modules/outstanding.js` (paymentAudit).

## Mark as cleared and write-offs

### B-DUE-053 Clear due asks how
- **Behavior:** **Clear due** (बकाया चुकता करें), the second tab of the Receive or clear sheet (B-DUE-126), settles the whole due and asks "How was it settled?": "Received in cash (₹X)" / "Received online (₹X)" (purchases: "Paid in cash" / "Paid online", nothing else), or on sales "Not received: write off as loss (₹X)" (B-DUE-056). The button reads "Clear ₹X", or a red "Write off ₹X" for the write-off. No choice: "Choose how the due was settled" under the choices; the sheet stays open. A bill with nothing due: "Nothing is due on this bill". (Before D-110: Mark as cleared, with a note box for every choice and the write-off also a separate tab.)
- **Who:** everyone who sees Dues, for a bill or a person (D-115).
- **Status:** `Decided` (#104, F52; D-110).
- **Source:** `www/js/modules/outstanding.js` (markAsCleared, clearPanelHtml, markClearedValidate, clearMethodChanged).

### B-DUE-054 Cleared by cash or online
- **Behavior:** Records one payment of the whole remaining due and marks the bill cleared, with the same checks and messages as a payment. Toast: "✓ Due cleared: ₹X in cash" / "✓ Due cleared: ₹X online".
- **Who:** everyone who sees Dues.
- **Status:** `As built` (#104).
- **Source:** `www/js/modules/outstanding.js` (markAsCleared, recordedText).

### B-DUE-055 A due never just disappears
- **Behavior:** A due goes down only by a payment, a write-off with a reason, or a recorded bill edit, for the owner too. There is no way to zero a due silently.
- **Who:** everyone, the owner included.
- **Status:** `Decided` (owner, 8 Nov 2026, OD-13 / OD-14).
- **Source:** commit 47cb3ebb, `firestore.rules` (clearOk), docs/pages/outstanding.md.

### B-DUE-056 Write off as loss
- **Behavior:** On sale bills (retail and wholesale) and people with dues to receive, Clear due's **Not received: write off as loss** (नहीं मिला: नुकसान मानकर माफ़ करें) shows, only when picked, "₹X will not be received. It stays on the bill and in the customer's history, and Money counts it as a loss under Dues written off." with **Reason (optional)** filled in as "Not paid for a long time" (बहुत समय से नहीं दिया); the red button reads **Write off ₹X**. Left empty, the filled-in reason is saved; 1–2 letters: "Please write a reason for the write-off" under the box. Toast: "✓ Due written off". Not on Purchases.
- **Who:** everyone who sees Dues (D-115).
- **Status:** `Decided` (OD-13, D-109, D-110, D-118: every write-off, an old-app balance's too, counts as a loss; docs/pages/outstanding.md).
- **Source:** `www/js/modules/outstanding.js` (writeOffDue, clearPanelHtml, writeOffValidate, confirmWriteOff).

### B-DUE-057 What a write-off does
- **Behavior:** The bill's due becomes ₹0 and the bill is cleared; a write-off entry with the amount, reason, who and when stays on the bill. It is never money: no cash or online, nothing in the drawer. A written-off sale due counts as a bad debt in Money (M5) and lowers profit, and is a "Written off" row in the party ledger, the day book and the CA's file. A purchase due written off (through Mark as cleared) is "Written off (to pay)" and is not a bad debt. Writing off an old-app opening record is a bad debt too (D-118: every write-off is a loss). Needs the internet: "Internet required to clear a due".
- **Who:** everyone who sees Dues.
- **Status:** `Decided` (OD-13, D-075).
- **Source:** `www/js/modules/outstanding.js` (applyWriteOffTransaction), `docs/calculations.md` (M5, ST1, ST6).

### B-DUE-058 The owner hears of others' write-offs
See B-INS-079.

### B-DUE-126 One Receive or clear sheet for a person or a bill, two tabs
- **Behavior:** A party row's and a bill's **Receive or clear** (Purchases: **Pay or clear**) open the same sheet, titled "Receive or clear" / "Pay or clear": at the top the person and "Total due ₹X" (a bill: as B-DUE-043), then two tabs: **Record payment** (part or all; B-DUE-061 for a person, B-DUE-046 for a bill; Pay wording on Purchases) | **Clear due** (the whole due, B-DUE-053: a person's listed dues settled in one save, as Complete all due, each its own settling entry, cleared, "✓ N dues cleared: ₹X"; on sales the write-off, B-DUE-056 / B-DUE-127). In Sales › All a person with both retail and wholesale dues is told to pick Retail or Wholesale above for Record payment and a cash / online clear; the write-off takes both. Money is saved exactly as before.
- **Who:** everyone who sees Dues may record payments (B-DUE-060) and clear a bill or a whole person (D-115; owner / manager only from D-110 until D-115); the owners are told of each change (B-DUE-129).
- **Status:** `Decided` (D-109, D-110, D-115).
- **Source:** `www/js/modules/outstanding.js` (clearBill, clearParty, openClearSheet, submitClearSheet), `www/js/__tests__/dues-clear-sheet.test.js`, `tests/e2e/dues-clear-sheet.spec.js`.

### B-DUE-127 Write off all of a person's dues as a loss
- **Behavior:** In a person's sheet, Clear due › **Not received: write off as loss** says "N dues, ₹X in all, will not be received. Each is written off as a loss: it stays on its bill and in their statement, and Money counts it under Dues written off." with "Show the N dues" (folded: date, bill no. / Due added / Old app, due) and the reason filled in as for one bill. The red **Write off ₹X** writes off every open due to receive of theirs on the list shown (bills, old-app openings, dues added on Dues "They owe us"), each exactly as one Write off, all in one save (up to 200 dues; more go 200 at a time). Toast "✓ N dues written off: ₹X"; the person leaves Dues. A due changed on another phone meanwhile: nothing is written off ("A due changed meanwhile; nothing was written off. Check and try again"). A later batch that fails: "N of M dues written off (₹X); the rest were not. Try again for the rest." Trying again writes off only what is still due. Needs the internet.
- **Who:** everyone who sees Dues (D-115); the owners are told (B-DUE-129).
- **Status:** `Decided` (D-109, D-110).
- **Source:** `www/js/modules/outstanding.js` (writeOffParty, writeOffBills, writeOffFields), `www/js/utils/due-payments.js` (writeOffStep), `docs/calculations.md` (DUE-WRITEOFF-ALL).

## Receive payment from a party (one amount over many bills)


### B-DUE-129 The owners hear of every due change
- **Behavior:** When someone other than that owner changes a due, each owner gets one **Dues changes** (बकाया में बदलाव) notification for that action: a payment, part ("Ravi received ₹2,000 from Ramesh (cash) · ₹500 still due"; Purchases "Ravi paid Ramesh ₹2,000 (cash) · …") or the last of it ("· cleared"); a clear of a bill or a whole person ("Ravi cleared Ramesh's due ₹1,595 (cash) · 4 dues"); a write-off ("Ravi wrote off Ramesh's ₹2,000 as loss"); Complete all due; an added due added, changed ("₹1,500 → ₹2,000") or deleted; an advance adjusted on a purchase bill; a bill edit that changed its due ("due ₹2,500 → ₹2,000"); a bill with a due deleted. A whole person or a batch is one notification with the total and the number of dues. Never to the person who did it; a new bill saved with a due is not one. A tap opens Dues on that party. Each its own stacking tag (D-111); its own switch, **Dues changes**, in Settings › Notifications (owners, on by default).
- **Who:** sent by anyone who changes a due; received by the owners.
- **Status:** `Decided` (D-115).
- **Source:** `www/js/utils/due-change.js`, `www/js/firebase/repos/notifications.js` (notifyDueChange), `www/js/modules/outstanding.js` (notifyDue), `www/js/firebase/repos/bill-edit.js`, `www/js/firebase/repos/added-dues.js`, `push-sender/Core.js`, `firestore.rules` (cashNoteOk).

### B-DUE-059 Where
- **Behavior:** **Record payment** (भुगतान लिखें), the first tab of a party row's Receive or clear sheet (B-DUE-126; Pay wording on Purchases), or a tap on a chase line. It works on one list's bills: Retail, Wholesale (only the bills saved from the Wholesale page) or Purchases. Nothing open: "Nothing is due for this party". Offline: "Internet required to record payment".
- **Who:** see B-DUE-060.
- **Status:** `As built` (#152).
- **Source:** PR `#247`, `www/js/modules/outstanding.js` (receiveFromParty, partyPayList).

### B-DUE-060 Who may use it
- **Behavior:** The owner, managers and members (any role that sees Dues). The server checks each bill's write as an ordinary payment.
- **Who:** owner, manager, member.
- **Status:** `As built` (U-20: "every role may record a payment").
- **Source:** `#512`, `www/js/modules/outstanding.js` (canReceiveFromParty), `www/js/__tests__/party-payment-fifo.test.js` ("members can use it").

### B-DUE-061 The dialog
- **Behavior:** In the sheet titled "Receive or clear" / "Pay or clear" (B-DUE-126) under the party name and its total due: "N bills due, ₹X in all"; with more than 100 open bills "Only the oldest 100 of N bills are listed; receive or pay again for the rest."; an **Amount received** / **Amount paid** box (required); chips **Full ₹X** (every due) and, with more than one bill, **Oldest bill ₹Y** (whole rupees, rounded up); "How?" with **All in cash**, **All online**, **Part cash, part online**; the note "The amount fills the oldest bills first. You can change any bill's part."; a table Bill (date and bill no.) · Due · This payment; and the running "Total: ₹X". Amounts show paise only when an old due has them. The button is **Record payment**.
- **Who:** as B-DUE-060.
- **Status:** `As built` (#152, U-68; D-109 for the sheet).
- **Source:** `www/js/modules/outstanding.js` (receiveFromParty, receivePanelHtml).

### B-DUE-062 Oldest bills first
- **Behavior:** Typing the amount fills the bills oldest first (by saved time, else bill date, then document id): each bill reached in full gets its whole due, the last bill reached gets the whole rupees left and is the only part-paid one, later bills get nothing. Any part can be changed by hand, from 0 up to that bill's due; a part is saved in whole rupees unless it pays that bill's whole old paise due.
- **Who:** as B-DUE-060.
- **Status:** `As built` (DUE-FIFO).
- **Source:** `www/js/utils/calc/billing.js` (allocateOldestFirst, partAsSaved), `www/js/utils/due-payments.js` (billAgeOrder).

### B-DUE-063 The parts must add up
- **Behavior:** The parts must equal the amount, else nothing is saved and the dialog says "The parts add up to ₹X: ₹D more/less than the amount ₹A. Change the parts or the amount." Only two exceptions: an amount above all the dues with every bill paid in full, shown as "₹X more than the dues is not recorded"; and an old paise due paid in full, shown as "₹0.50 (paise of an old due) is not recorded". No amount: "Enter the amount". No method: "Choose how the due was settled". Errors show under their field and the dialog stays open.
- **Who:** as B-DUE-060.
- **Status:** `As built` (DUE-FIFO).
- **Source:** `www/js/utils/calc/billing.js` (checkAllocation), `www/js/modules/outstanding.js` (partyPayValidate, partyPaySum).

### B-DUE-064 Part cash, part online
- **Behavior:** A **Cash part** box appears; the rest is shown as "Online: ₹X". The cash fills the bills oldest first and each bill's remainder is online. Cash above the total (or not a number): "The cash part is more than the amount".
- **Who:** as B-DUE-060.
- **Status:** `As built` (U-68).
- **Source:** `www/js/utils/due-split.js` (splitCash, splitCashOldestFirst).

### B-DUE-065 Saved all or nothing
- **Behavior:** Every bill with a part is written in one server transaction, each with its own payment entry at the same moment. If any bill's due went below its part meanwhile, or a bill was cleared or deleted, nothing is saved: "A bill's due changed meanwhile. Nothing was recorded; please try again." Success: "✓ ₹X recorded on N bills" (or "on 1 bill"). The payment is not added to the open cash session as a leg; the drawer counts it from the bills. One audit entry is written.
- **Who:** as B-DUE-060.
- **Status:** `As built` (#152).
- **Source:** `www/js/modules/outstanding.js` (receivePartyPayment, _receiveFromParty).

### B-DUE-066 A party payment is recorded once
- **Behavior:** The same party, list, method and total tried again after a lost answer is never recorded twice, even if the parts would now fall on other bills; within 10 minutes it is reported as already recorded, later the app asks "A payment of ₹X for Ramesh was already recorded at … Record another ₹X now?".
- **Who:** as B-DUE-060.
- **Status:** `Decided` (D-1 of #70).
- **Source:** `www/js/modules/outstanding.js` (partyPayKey, partyLandedBeforeSend).

## Complete all due (wholesale)

### B-DUE-067 Where and who
- **Behavior:** On Dues › Sales › Wholesale with one party shown ("Showing only …"), a **Complete all due** button sits in the note. Only the owner and managers see it; others pressing it get "Access denied".
- **Who:** owner, manager.
- **Status:** `As built` (#150, Q36; F14 moved it here from the Wholesale page).
- **Source:** `www/js/modules/outstanding.js` (renderPartyFilterNote), `www/js/modules/wholesale-sales.js` (completeAllDue).

### B-DUE-068 What it settles
- **Behavior:** The dialog shows the party and "N bills due, ₹X in all" (at most the oldest 100: "The oldest 100 of N bills are settled now; do it again for the rest") and "How was it received?" **All in cash** / **All online** (one must be picked: "Choose how the due was settled"). Each bill's whole due is re-read on the server and paid in full, and the bill is cleared, all in one transaction. A bill paid meanwhile is skipped; one whose due went up meanwhile stops it all: "A bill's due changed meanwhile; nothing saved. Check and try again". Done: "N bills settled, ₹X received"; nothing left due: "Already settled: nothing is due on these bills now. Nothing was recorded again". Needs the internet. No drawer leg is written; the drawer counts the bill entries.
- **Who:** owner, manager.
- **Status:** `As built` (DUE-ALL).
- **Source:** `www/js/modules/outstanding.js` (settleAllDues), `www/js/modules/wholesale-sales.js` (_completeAllDue).

## WhatsApp reminder and the open-bills statement

### B-DUE-069 Remind
- **Behavior:** ⋯ › **Remind** (याद दिलाएँ) on a Sales party opens WhatsApp with a polite reminder in the app language: the shop name in bold (when set), "Namaste Ramesh ji 🙏" ("Namaste 🙏" without a name), "This is a gentle reminder about your pending payment.", "Open bills:" with up to 20 lines "1. #R20261204-012 · 04/12/2026 · ₹1,200" oldest first, "…and N more bills" beyond 20, "Total due: ₹X" in bold (all bills), "Please pay by cash or online (UPI) at your convenience.", "UPI: <id>" when the shop's UPI id is set, and "Thank you". Names cannot add lines or WhatsApp bold/strike marks.
- **Who:** everyone who sees Dues (not on Purchases).
- **Status:** `As built` (#77).
- **Source:** `www/js/utils/due-reminder.js` (buildReminderText), `www/js/modules/outstanding.js` (sendReminder).

### B-DUE-070 Where the reminder goes
- **Behavior:** With a stored phone (B-DUE-040) WhatsApp opens that chat. Without one the phone's share sheet opens; closing it is silent; without a share sheet WhatsApp opens and asks whom to send it to. If WhatsApp cannot open: "Could not open WhatsApp".
- **Who:** everyone who sees Dues.
- **Status:** `As built` (#77).
- **Source:** `www/js/modules/outstanding.js` (sendReminder), `www/js/utils/due-reminder.js` (whatsAppReminderUrl).

### B-DUE-071 Which numbers are usable
- **Behavior:** A stored phone is used when it is a 10-digit Indian mobile (6–9 first), the same with a leading 0 or 91, or an international number written with 00. Anything else counts as no phone.
- **Who:** everyone.
- **Status:** `As built`.
- **Source:** `www/js/utils/due-reminder.js` (normalizePhone).

### B-DUE-072 Reminders cover the list shown
- **Behavior:** Remind and the open-bills statement cover the party's bills on the list shown: on Sales › All they cover both its retail and wholesale dues.
- **Who:** everyone who sees Dues.
- **Status:** `As built` (#125).
- **Source:** `www/js/modules/outstanding.js` (findParty).

### B-DUE-073 Statement in the ⋯ menu
- **Behavior:** ⋯ › **Statement** (खाता-विवरण) opens the party's Party ledger (B-DUE-077) when the person may open Statements and the party has a name; Back returns to Dues.
- **Who:** roles that may open Statements (owner; managers by default).
- **Status:** `Decided` (D-039, ST-5).
- **Source:** `#611`, `www/js/modules/outstanding.js` (openLedger).

### B-DUE-074 The open-bills statement
- **Behavior:** For a person who may not open Statements, or a party with no name, ⋯ › Statement prints (or shows as a picture) a read-only "Statement": shop name, party (or "No name"), the date, each open bill (bill no., DD/MM/YYYY, days, due), "Total due" (purchases: "Total due" too) and the footer "Open bills only". Nothing open: "Nothing is due for this party".
- **Who:** everyone who sees Dues.
- **Status:** `As built` (#77).
- **Source:** `www/js/utils/due-reminder.js` (buildStatement), `www/js/modules/outstanding.js` (printStatement).

## Today: dues reminders

### B-DUE-075 Collect dues, Collect wholesale dues, Pay customers
- **Behavior:** Today › Reminders shows up to three blocks: **Collect dues** (बकाया वसूलें; retail sales), **Collect wholesale dues** (Wholesale page bills) and **Pay customers** (purchases). A block appears only when a party on that list has an overdue bill. It lists only those parties in the chase order (B-DUE-034): the headline is the sum of their whole dues, "of which overdue (> 30 days): ₹Y" under it, up to 3 parties (name, whole due, "₹Y overdue · N days"), "+N more", and **Open dues**, which opens that Dues list for the visit (Wholesale opens Dues › Wholesale). The closed Reminders card shows chips "Dues ₹X", "Wholesale dues ₹X", "To pay ₹X" and marks something overdue. No reads.
- **Who:** Collect dues and Pay customers: everyone who sees Dues; Collect wholesale dues: roles that may open Wholesale.
- **Status:** `Decided` (D-018 for the meaning; D-052 for dues staying on Today).
- **Source:** `#86`, `www/js/modules/day.js` (renderReminders), `www/js/utils/reminders.js` (overdueReminder).

## Phone notifications for dues and reminders

### B-DUE-076 Dues summary and To do on the phone
- **Behavior:** With Phone notifications on, **Dues summary** comes once a day at the **Daily summary time** (default 9:30 am): "Dues to collect", "₹X to collect" or "₹X to collect, N overdue" (N = parties with an overdue bill, counted per list), over the retail and (for those who see Wholesale) wholesale dues; tapping it opens Dues › Retail. **To do reminders** come at each manual reminder's date and time (9:00 am without a time), titled "To do" with the reminder and its party. Each kind has its own switch in Settings › Notifications. In a browser they only fire while the app is open, for the next 24 hours.
- **Who:** Dues summary: owner and managers; To do: everyone.
- **Status:** `As built` (gm/v735).
- **Source:** `www/js/utils/phone-reminders.js` (allowedTypes, planReminders), `www/js/modules/phone-notify.js` (plan).

## Manual reminders (To do)

### B-DUE-077 Who does what
- **Behavior:** Reminders are shop-wide. The owner and managers add (**＋ Add reminder**), change (**Change**) and cancel (**Cancel**) them; everyone marks one **Done**, for everyone. Cancel asks "Cancel this reminder for everyone?" with **Cancel reminder**.
- **Who:** add / change / cancel: owner, manager; Done: everyone signed in.
- **Status:** `As built` (#86).
- **Source:** `www/js/ui/manual-reminders.js`, `firestore.rules` (validReminderCreate, reminderAckOk).

### B-DUE-078 The form
- **Behavior:** Fields: the reminder ("What to do, e.g. Collect from Ramesh", required, up to 120 letters), Date (default today, not in the past, at most 2 years ahead), Time (optional; "Phone notification at this time; 9:00 am if empty"), Party (optional, up to 80 letters), Repeat (**Once**, **Every day**, **Every week**, **Every month**). Messages: "Write what is to be done.", "Keep it under 120 letters.", "The party name is too long.", "Pick a date.", "The date can't be in the past.", "Pick a date within 2 years.", "Pick a time like 4:30 pm." A change may keep a date that has passed meanwhile. What is typed survives Today's redraws.
- **Who:** owner, manager.
- **Status:** `As built` (#86).
- **Source:** `www/js/utils/manual-reminders.js` (checkReminder), `www/js/ui/manual-reminders.js` (formHtml).

### B-DUE-079 How they are listed
- **Behavior:** In Today's "To do" (करना है) block: due ones (today or earlier) first, most days late first, then the next 7 days soonest first; later ones only as "+N later". Each line: title · party, "today 4:30 pm" / "N days late" / "on 12 Dec 4:30 pm", the repeat, Done (and Change / Cancel for owners and managers). "N due" in the heading. With nothing due or coming up the block is hidden, unless an owner or manager has the add form open (then it says "Nothing to do now."). The phone keeps the 50 soonest open reminders: "Showing the 50 soonest open reminders."
- **Who:** everyone signed in.
- **Status:** `As built` (REM-5).
- **Source:** `www/js/utils/manual-reminders.js` (groupReminders), `www/js/ui/manual-reminders.js` (html).

### B-DUE-080 A repeating reminder marked Done
- **Behavior:** Done on a repeating reminder closes it and makes the next copy in the same save: one period after its date (a day, 7 days, or the next month on the same day of the month, the month's last day when shorter; a 31st reminder keeps the 31st), stepped on until it is today or later, so a late Done makes one new reminder. Toast: "Done. The next one is on 12 Dec."
- **Who:** everyone signed in.
- **Status:** `As built` (REM-6).
- **Source:** `www/js/utils/manual-reminders.js` (nextDueDate), `tests/oracle/reminders.test.js`.

### B-DUE-081 Saving reminders and the internet
- **Behavior:** Offline: "Reminders need the internet." When the server does not answer within 10 seconds the save stays queued: "Saved on this phone; it reaches the other phones when the internet works." Saved: "Reminder saved." / "Reminder changed."; failed: "Could not save. Try again." Changing a reminder that was done or cancelled on another phone meanwhile: "This reminder was done or cancelled on another phone." Done or Cancel on one already closed elsewhere is silent.
- **Who:** everyone signed in.
- **Status:** `As built` (#86).
- **Source:** `www/js/ui/manual-reminders.js` (save, closeReminder).

## Party ledger (Statement of a party)

### B-DUE-082 Opening it and who may
- **Behavior:** The Party ledger (पार्टी खाता) opens from Dues › a party's ⋯ › Statement or from Insights › Parties; it has no tile of its own on Statements. **Back** returns to the page it came from (Dues by default). Opened from a party, only the party and the period show (no Sale / Purchase customers switch).
- **Who:** the owner; managers (Statements switch on by default); members only when the owner turns Statements on.
- **Status:** `Decided` (D-044, D-039).
- **Source:** `#616`, `#611`, `www/js/modules/statements.js` (selectParty, back, renderControls).

### B-DUE-083 Party and period
- **Behavior:** One row: the party (parties of the loaded bills, most bills first) and the period: **This month** (default) and **This FY** up to today, **Last month** (whole), **Choose dates…** (two days, both included, either order, never past today; it starts on the days of the period shown; a pair that is not two dates falls back to This month).
- **Who:** as B-DUE-082.
- **Status:** `Decided` (D-039, ST3-RANGE).
- **Source:** `www/js/utils/statements.js` (ledgerRange, partyChoices), `www/js/modules/statements.js`.

### B-DUE-084 Rows
- **Behavior:** First row **Opening balance** (everything before the period), last row **Closing balance** (opening + the period's rows). Between them, by time: **Bill** (+, the bill total less any difference ignored at the save), **Paid with the bill** (−), **Payment** (−), **Written off** (−), **Marked cleared** (closes what a cleared bill still had), **Difference at the bill**, **Old app balance** (+). Columns: Date · What (with the bill no.) · **Sold** (purchases: **Bought**) · **Paid** · **Balance**. Dates carry the year only when the period spans two years. On a phone each row is one line: date · what · +sold or −paid · balance. Tapping a row with a bill opens that bill.
- **Who:** as B-DUE-082.
- **Status:** `Decided` (D-039, D-046, D-048).
- **Source:** `www/js/utils/statements.js` (billEntries, partyLedger), `www/js/modules/statements.js` (renderParty).

### B-DUE-085 Each bill closes on the due Dues shows
- **Behavior:** Every bill ends on its stored due, as Dues reads it. What an old bill's figures leave unexplained (saved short or over) is one "Difference at the bill" (बिल पर अंतर) row on its day, so the closing is on the same basis as Dues.
- **Who:** as B-DUE-082.
- **Status:** `Decided` (D-072).
- **Source:** `#635`, `www/js/utils/statements.js` (billEntries).

### B-DUE-086 Closing words
- **Behavior:** The closing balance reads "₹X to receive" (customers) or "₹X to pay" (purchase customers); below ₹0 it reads "Advance ₹X" (एडवांस ₹X), never "to receive" or "to pay", on the page, the PDF, Print and the share text. It is shown large at the top: "Closing balance · 1 Dec 2026 – 10 Dec 2026".
- **Who:** as B-DUE-082.
- **Status:** `Decided` (D-072).
- **Source:** `www/js/modules/statements.js` (renderParty).

### B-DUE-087 The Dues check
- **Behavior:** Only when the period reaches today and only on screen: a small ✓ ("Matches Dues") beside the caption when the closing equals the party's Dues total less its advances within ₹1; otherwise a warning "Dues shows ₹X: some bill has a payment that doesn't add up".
- **Who:** as B-DUE-082.
- **Status:** `Decided` (D-039, D-072).
- **Source:** `www/js/modules/statements.js` (renderParty).

### B-DUE-088 Retail or wholesale only
- **Behavior:** Opened from Dues › Retail or › Wholesale, the ledger reads only those bills; from All, Purchases or Insights it reads all of the party's bills on that side. A role without the Wholesale switch sees retail bills only.
- **Who:** as B-DUE-082.
- **Status:** `Decided` (D-072, DA-4).
- **Source:** `www/js/modules/statements.js` (ledgerScope).

### B-DUE-089 Bills not on the phone
- **Behavior:** When the period starts before the bills loaded on the phone: "Bills of 1 Apr 2026 – 10 Dec 2026 are not loaded on this device." with **Load older bills**. Otherwise, while not every bill is loaded, an ⓘ says "The opening balance counts the bills on this phone. WhatsApp, Print and CSV load every bill first, so the customer's copy is exact." with **Load older bills**. No party: "No bills in this period."
- **Who:** as B-DUE-082.
- **Status:** `Decided` (D-039, ST3-OPEN).
- **Source:** `www/js/modules/statements.js` (renderParty, notLoaded, completeParty).

### B-DUE-090 WhatsApp: the customer's PDF
- **Behavior:** **WhatsApp** first loads every bill (once a session; if they cannot be loaded: "Couldn't load older bills. Check the internet and try again." and nothing is sent), then confirms "Export names and amounts?", then makes an A4 PDF: shop name, "Party ledger · Name", the period, the closing balance, the rows, "Page n of m"; never the Dues check or the export stamp. It goes to the number on the party's newest bill that has one (a stored phone, or the number in a "Name - Number" name). Android app: WhatsApp opens that chat with the PDF (an older APK, or no WhatsApp: the share sheet). Browser with a number: the PDF downloads and WhatsApp opens that chat; without a number: the share sheet with the file, else a download. If the PDF cannot be made: "Could not make the PDF; sending the statement as text." The number is used only for that link on the phone.
- **Who:** owner only.
- **Status:** `Decided` (D-039, ST3-SHARE).
- **Source:** `#611`, `www/js/modules/statements.js` (shareParty), `www/js/services/statement-share.js`.

### B-DUE-091 Print and CSV of the ledger
- **Behavior:** **Print / PDF** loads every bill first and prints the customer's copy: shop name on top, the title, the closing balance and the rows; no stamp, no Dues check. **CSV** loads every bill first and has Date (04-Dec-2026) · What · Bill no. · Sold/Bought · Paid · Balance, in the app language or English ("CSV in English (for the accountant)", shown in Hindi only).
- **Who:** owner only.
- **Status:** `Decided` (D-039, D-040).
- **Source:** `www/js/modules/statements.js` (print, printDoc, downloadCsv).

## Statements page

### B-DUE-092 What Statements holds
- **Behavior:** Statements (बही-खाता) has three tiles: **Month statement** ("Profit, money and spending of a month"), **Year statement (FY)** ("April–March profit, for the CA") and **Export** ("Bill lines, or the CA's file", owner only). The day book prints from History, the party ledger opens from the party, an item's stock history is on the item. Old links `statements-day` and `statements-item` open History and Items & rates.
- **Who:** owner; managers (Statements switch on by default); members when turned on.
- **Status:** `Decided` (D-044).
- **Source:** `#616`, `www/templates/statements.html`.

### B-DUE-093 Only the owner shares and exports
- **Behavior:** The **WhatsApp**, **Print / PDF** and **CSV** buttons and the Export tile show only for the owner; Export opened by anyone else goes back to the tiles. Every export of a file with names asks "Export names and amounts?" ("This file has customer names and amounts. Share it only with people you trust. The export is written in the audit log."), carries the shop, period and export time (not who exported) and writes the audit log. Export has no WhatsApp button.
- **Who:** owner.
- **Status:** `Decided` (#103, D-044).
- **Source:** `www/js/services/exporter.js`, `www/js/modules/statements.js` (showOwnerParts, exportJob).

### B-DUE-094 Month statement
- **Behavior:** ‹ month › with a calendar menu over the last 24 months (opens on Money's month when Money shows one, else this month). Lines: Sales, − cost of goods, = gross, − business expenses, + labour cut from bills, − bad debts, (+ payment differences), = Profit ("Profit (estimate)" while some kg sold has no cost), personal expenses, withdrawals, kept, money in, money out, net, bought, then the stock lines (start + bought ± corrections ± sold before it was bought − cost of what was sold = stock at the end). Lines a role may not see (profit, personal expenses, stock value) are left out of the screen and every export. A month with nothing in it is one line "No activity in Oct 2026". Warnings sit in one closed row on screen and are written out in print.
- **Who:** as B-DUE-092.
- **Status:** `Decided` (D-044, D-075).
- **Source:** `www/js/modules/statements.js` (renderMonth).

### B-DUE-095 Year statement (FY)
- **Behavior:** ‹ FY 2026-27 › over this year and the 7 before (opens on Last FY when Money shows it, else this FY). 1 April – 31 March, this year up to today. Sections: Sales and stock; Expenses and profit (categories, Labour as profit counts it with paid and cut under it, dues written off, payment differences, total expenses, "= Net profit" or "(estimate)"); Taken out (not expenses): withdrawals, personal expenses; **Dues at the year end** (or **Dues today** for this year: Dues' own totals). A past year's dues without all bills loaded carry "Dues at the year end count only the bills on this phone. Load all bills for the exact figure." Money › Print on a financial year opens it. Print shows the dates.
- **Who:** as B-DUE-092.
- **Status:** `Decided` (D-040, D-075).
- **Source:** `#609`, `www/js/modules/statements.js` (renderFy), `www/js/utils/statements.js` (yearStatement, duesAt).

### B-DUE-096 Export
- **Behavior:** **Bill lines** (one row per bill line; "N lines from M bills are ready. Tap CSV to download.") or **For the CA** (one row per bill, due payment, expense, withdrawal and due written off, English headers always; "3 bills, 1 withdrawal ready." naming only the kinds there are), for one period From – To (default the 1st of this month to today). Bill lines leave out the rate and line amounts of a bill kind whose rates the role may not see. Print prints the CSV's own columns, totals per type first, landscape.
- **Who:** owner.
- **Status:** `Decided` (D-044, D-073, #103).
- **Source:** `www/js/modules/statements.js` (renderCsv, renderAccountant).

## Recurring bills

### B-DUE-097 Where and who
- **Behavior:** **Recurring bills** (नियमित बिल) is in More › Money, next to Crew. The owner always sees it; managers and members while Roles & access › **Recurring bills page** is on (default on for both). Everyone who sees it records payments; only the owner and managers add, edit, stop and start bills and enter bill amounts; only the owner deletes a bill. Without access: "Your role can't see this page. The owner can turn it on in Roles & access." An ⓘ at the top explains the page.
- **Who:** as stated.
- **Status:** `Decided` (D-025, D-034).
- **Source:** `#437`, `www/js/modules/recurring-bills.js` (canSee, canManage), `docs/role-permissions.md`.

### B-DUE-098 Loading and saving
- **Behavior:** Nothing is read at app start. Each opening reads every bill once (a skeleton "Loading…" meanwhile); failure: "Could not load the bills. Check the internet and open the page again." Every save needs the internet ("Saving a bill needs the internet."), one tap = one write; failure: "Not saved. Check the internet and try again."
- **Who:** everyone who sees the page.
- **Status:** `As built` (#437).
- **Source:** `www/js/modules/recurring-bills.js` (init, save).

### B-DUE-099 Adding a bill
- **Behavior:** **＋** (Add bill) opens a sheet: **Name** (suggestions Electricity, Water, Shop rent, Internet, Phone, Property tax; up to 60 letters; required: "Enter the bill's name."), **Comes every** (Monthly, Every 2 months, Every 3 months, Every 6 months, Yearly), **Due on day of the month (1–28)** (default 10; "Enter a due day from 1 to 28.") with a **Last day of the month** tick under it, **First bill due in** (a month, default this month, at most a year ahead), **Usual amount (₹, optional)** (whole rupees; blank or 0 = none), **Note or account / consumer number (optional)** (up to 120 letters). Saved: "Electricity added", and the bill opens.
- **Who:** owner, manager.
- **Status:** `Decided` (D-034, D-035).
- **Source:** `www/js/modules/recurring-bills.js` (renderItemForm, saveItem), `www/js/utils/recurring-bills.js` (checkItem).

### B-DUE-100 Due dates of each bill
- **Behavior:** The first bill is due in the first month, then every cadence months; each is due on the chosen day of its month (electricity every 2 months from January on the 10th: 10 Jan, 10 Mar, 10 May …). With Last day of the month, each is due on its month's last day (30 Nov, 31 Dec, 28 Feb, 29 Feb in a leap year); the day box is empty and off while ticked. Local (IST) dates. A bill counts from its month: bills due after this month are not counted yet.
- **Who:** everyone who sees the page.
- **Status:** `Decided` (D-035; RB-1).
- **Source:** `www/js/utils/recurring-bills.js` (periodsUpTo, dueDateOf).

### B-DUE-101 Editing a bill
- **Behavior:** ⋯ › **Edit** changes the name, due day, usual amount and note. How often it comes and the first month can be changed only until something is recorded; after that they are off with the ⓘ "Payments are recorded, so how often it comes and the first month stay as they are. For a new schedule, stop this bill and add it again." Saved: "Saved".
- **Who:** owner, manager.
- **Status:** `Decided` (D-034).
- **Source:** `www/js/modules/recurring-bills.js` (saveEdit).

### B-DUE-102 A new usual amount keeps the past
- **Behavior:** When a bill already had a usual amount and some bills are past, Edit shows **New usual amount from** (default: the first bill not due yet). Each earlier bill that used the old usual amount gets it written as an entered bill amount (dated today) before the change, so earlier balances and states never change. With no usual amount before, the new one stands in for every bill without an amount.
- **Who:** owner, manager.
- **Status:** `Decided` (D-034; RB-2).
- **Source:** `#437`, `www/js/utils/recurring-bills.js` (usualAmountKeeps, usualAmountFrom).

### B-DUE-103 Entering a bill amount
- **Behavior:** ⋯ › **Enter bill amount** (बिल की रकम लिखें): **Bill of** (a month with its due date: the 24 newest bills so far and the next one, newest first; default the current bill, or the next one when the current already has an amount) and **Bill amount** (whole rupees, 0 allowed for a skipped month; "Enter the bill amount in whole rupees."). A wrong amount is corrected by entering it again for the same month: the newest counts. An amount more than 3 times the last bill (the newest entered for an earlier month, else the usual amount) shows "This is more than 3 times the last bill (₹X). Check the amount." with **Yes, it's right**, which saves it; it never blocks. Saved: "Electricity: bill of Dec 2026 is ₹3,700".
- **Who:** owner, manager.
- **Status:** `Decided` (D-034; RB-2).
- **Source:** `www/js/modules/recurring-bills.js` (renderBillForm, saveBill), `www/js/utils/recurring-bills.js` (unusualBill).

### B-DUE-104 Until an amount is entered
- **Behavior:** A bill without an entered amount takes the usual amount (shown "(usual)" in Bill by bill); with no usual amount it is "Amount not entered yet" and counts as ₹0 in the balance.
- **Who:** everyone who sees the page.
- **Status:** `Decided` (RB-2, D-034).
- **Source:** `www/js/utils/recurring-bills.js` (billLedger).

### B-DUE-105 Recording a payment
- **Behavior:** **＋** (Record payment, भुगतान दर्ज करें) on the open bill: **Amount paid** (whole rupees above 0; filled with what is still to pay, or with the usual amount when paying ahead), **Bill of** (default the current bill; once it is paid, the next one), **Date paid** (default today, never in the future), **Expense entry** (**Add a new expense** or **Already entered in Expenses**), **Paid by** **Cash** / **Online** (nothing picked for you: "Choose Cash or Online."), **Note (optional)**. A bill can be paid in parts. Saved: "₹3,700 paid for Electricity".
- **Who:** everyone who sees the page.
- **Status:** `Decided` (D-025; RB-3).
- **Source:** `www/js/modules/recurring-bills.js` (renderPayForm, savePay).

### B-DUE-106 A payment is one expense
- **Behavior:** **Add a new expense** saves, in the same write, one business expense of type **Bills** with the same amount, date and cash or online and the bill's name and note in its remarks. **Already entered in Expenses** lists the active, unlinked business expenses within 3 days of the payment date, the same amount first (up to 12; none: "No expense within 3 days of this date. Choose Add a new expense."); the picked one is used ("Pick the expense this payment is.") and its amount, day and mode become the payment's; no new expense is added. Either way the payment counts once: in Money › Spending (Bills), Today's business expenses and paid figures, and only when cash, in the cash drawer.
- **Who:** everyone who sees the page.
- **Status:** `Decided` (D-025; RB-12).
- **Source:** `www/js/utils/linked-expense.js` (billExpense, linkCandidates), `tests/oracle/recurring-in-money.test.js`.

### B-DUE-107 Payment date rules
- **Behavior:** A date before today follows the expense rules: back at most the role's edit days (the owner any day). Cash on an earlier day only the owner can record: "Only the owner can record cash on an earlier day. Choose Online, or today's date." A picked expense keeps its own day.
- **Who:** everyone who sees the page.
- **Status:** `Decided` (D-025; RB-12).
- **Source:** `www/js/modules/recurring-bills.js` (savePay), `www/js/utils/expense-entry.js`, `www/js/utils/bill-date.js` (backdatedCash).

### B-DUE-108 Link from an expense
- **Behavior:** From an expense's details, **Link to a recurring bill** opens Recurring bills with "Open the bill that the ₹X expense of 5 Dec paid."; opening a bill then opens its payment form with that expense picked.
- **Who:** everyone who sees the page.
- **Status:** `Decided` (D-025).
- **Source:** `www/js/modules/recurring-bills.js` (linkFrom, open).

### B-DUE-109 Deleting a payment
- **Behavior:** A payment counted in Money has **Delete**: it asks "Delete this payment?" ("Its expense is deleted too, so it leaves Money, Today and the cash drawer. The bill shows as owed again.") with a reason, and deletes the expense and the payment together (deleting that expense in Expenses does the same). Only those who may delete that expense see it (owner any; manager any and member their own, within the edit days; a manager when the expense is not on the phone); refused: "You can't delete this payment. Ask the owner or a manager." Needs the internet. Toast "Payment deleted".
- **Who:** as stated.
- **Status:** `Decided` (D-025, VOID-EXP).
- **Source:** `www/js/modules/recurring-bills.js` (mayRemove, removeEntry).

### B-DUE-110 Older payments not counted in Money
- **Behavior:** Payments recorded before payments became expenses carry a **Not counted in Money** tag and count in no Money figure until the owner taps **Add to Money figures** on each ("₹X added to Money"). Such a payment can be removed only by the owner (**Remove**: "Remove the payment of ₹X for Electricity? The bill it paid shows as owed again.").
- **Who:** owner.
- **Status:** `Decided` (D-025).
- **Source:** `www/js/modules/recurring-bills.js` (addToMoney, removeEntry).

### B-DUE-111 Carry-over and paying ahead
- **Behavior:** What is left of a bill carries to the next: "₹X still to pay" when less was paid, "Credit ₹X carried to the next bill" when more was paid; a credit pays the next bill first. A payment for a bill whose month has not come yet is a credit at once; while an earlier bill is still owed, that bill stays due or overdue and the payment shows beside it as a credit.
- **Who:** everyone who sees the page.
- **Status:** `Decided` (D-034; RB-4, RB-5).
- **Source:** `www/js/utils/recurring-bills.js` (billLedger, creditOf).

### B-DUE-112 Each bill's state
- **Behavior:** The current bill (the newest due this month or earlier) is **Paid**, **Part-paid, ₹X of ₹Y**, **₹Y due**, **Overdue, ₹B** or **Amount not entered yet**, where Y = the bill plus anything still owed from before. Overdue = something is still owed and either the due date has passed or what was carried from an earlier bill is not paid off; Overdue outranks Amount not entered yet. Colours: Paid green, Part-paid and due amber, Overdue red, not entered blue.
- **Who:** everyone who sees the page.
- **Status:** `Decided` (D-034; RB-6, RB-7).
- **Source:** `www/js/modules/recurring-bills.js` (stateText), `www/js/utils/recurring-bills.js`.

### B-DUE-113 The page layout
- **Behavior:** One control row: the counts of the states there are ("1 overdue · 2 due · 1 part-paid · 1 amount not entered · 3 paid"), ⓘ and **＋** (owner and managers). Cards: **Due now** (everything unpaid on bills due this month or earlier), **Paid this month** (money paid this month whatever bill it was for) and **Credit carried** (only when above ₹0). Each bill is one line: name, "Monthly · Stopped · Due 10 Dec" (or "First due …"), the state tag and a credit if any. Active bills first, then by next due date, then name. Stopped bills with nothing left either way fold into one closed **Stopped bills** row at the end. No bills: "No recurring bills yet. Add electricity, water, rent and the others." Forms open in a bottom sheet; Cancel, Esc or a tap outside closes it.
- **Who:** everyone who sees the page.
- **Status:** `Decided` (D-034, D-078; RB-8 … RB-10).
- **Source:** `#641`, `www/js/modules/recurring-bills.js` (render, renderSummary, renderRow).

### B-DUE-114 A bill's details
- **Behavior:** Tapping a bill opens its details right under its row (tap again to close): the name, ⋯ (Enter bill amount, Edit, Stop this bill / Start again, Delete bill) and ＋ (Record payment); the note; the balance line with the next due; **Bill by bill** (the last 24 bills, newest first: month with its due date under it, Bill, Paid, State in a word with "Credit ₹X" under it); **Bill amounts and payments** (every entry, newest first: "Bill ₹X · bill of Dec 2026 · entered 5 Dec", "Paid ₹X · for the bill of Dec 2026 · paid 5 Dec · Cash · note"). Members see no ⋯.
- **Who:** everyone who sees the page.
- **Status:** `Decided` (D-034).
- **Source:** `www/js/modules/recurring-bills.js` (renderDetail, renderPeriods, renderEntries).

### B-DUE-115 Stopping a bill
- **Behavior:** ⋯ › **Stop this bill**: **Last bill due in** (a month, not before the first; default the current bill). No bill is due after it; what is still to pay, or a credit, stays. If a bill amount was already entered for a later month it asks "A bill is already entered for Feb 2027, after Jan 2027. Once stopped, it no longer counts. Stop anyway?". A payment for a later month counts towards the last bill. Toast "Electricity stopped".
- **Who:** owner, manager.
- **Status:** `Decided` (D-034; RB-1).
- **Source:** `www/js/modules/recurring-bills.js` (saveStop).

### B-DUE-116 Start again
- **Behavior:** On a stopped bill, ⋯ › **Start again** asks "Start Electricity again? Bills are due again from this month's bill; the months it was stopped are entered as ₹0." Each bill while it was stopped that has no amount gets ₹0 before the stop is cleared, so those months are never due and send no overdue alert. Toast "Electricity started again".
- **Who:** owner, manager.
- **Status:** `Decided` (D-034, D-074).
- **Source:** `#635`, `www/js/utils/recurring-bills.js` (restartSkips).

### B-DUE-117 Deleting a bill
- **Behavior:** ⋯ › **Delete bill** shows only while nothing is recorded on the bill (no bill amount, no payment, nothing in Money): "Delete Electricity? Nothing is recorded on it." Toast "Electricity deleted".
- **Who:** owner.
- **Status:** `Decided` (D-034).
- **Source:** `www/js/modules/recurring-bills.js` (deleteItem).

### B-DUE-118 Bills due on Today
- **Behavior:** When a bill is due within the next 3 days or is overdue, Today › Reminders shows "Bills due: N, ₹X", "Amount not entered yet: K" when some have no amount, "As worked out on 5 Dec, 3:05 pm" and **Open Recurring bills**; chip "Bills N". It is worked out on this phone when the page loads or saves, kept for today and the next 6 days, and refreshed once a day (about 20 seconds after the first screen, online and idle) only on a phone where the page was opened before. Nothing is read at start.
- **Who:** everyone who sees Recurring bills.
- **Status:** `Decided` (D-025; RB-11).
- **Source:** `www/js/utils/pay-reminder.js` (saveBillsDue, billsDueReminder), `www/js/modules/day.js`, `www/js/modules/recurring-bills.js` (refreshBillsDue).

### B-DUE-119 Bell and phone notification for bills due
- **Behavior:** A bill due in 3 days or less ("Electricity (shop) due in 3 days · ₹3,700"; no amount when none is entered) and again once overdue ("… overdue · ₹3,700") becomes a bell notification, once per bill, bill month and stage, for the owners and the managers who see Recurring bills (the writer included). It is written by the first phone of anyone who sees the page that loads the bills that day; a second phone's write is refused, and each phone remembers what it sent for 60 days. With Phone notifications on, it reaches the phone (switch **Bills due**, Settings › Notifications, on by default). A tap opens Recurring bills at that bill.
- **Who:** receive: owners, managers with the page on; write: anyone who sees the page.
- **Status:** `Decided` (D-036; RB-13).
- **Source:** `www/js/utils/recurring-bills.js` (billReminders), `www/js/modules/recurring-bills.js` (sendReminders), `www/js/utils/pay-reminder.js` (billsNotified).

## Billing: a line typed but not added (pending line)

### B-DUE-120 Save with a complete line still typed
- **Behavior:** Save or Print with a complete line in the entry boxes (item, rate and kg) opens a sheet "Line not added to the bill": "Mahua 25 kg × ₹40/kg = ₹1,000 is typed but not on the bill." with **Add & save** (primary) and **Save without it**; the × goes back to the form with the cursor on the kg box. The line is never dropped without a word.
- **Who:** everyone who bills.
- **Status:** `As built` (BF-PENDING, NEW-08).
- **Source:** `www/js/ui/pending-line.js` (askPendingLine, settlePendingLine).

### B-DUE-121 Save with an incomplete line typed
- **Behavior:** When the typed line misses its item, rate or kg, the save waits and says which ("A line is typed but not on the bill: pick its item and tap Add to Bill, or clear it." / "Mahua is not on the bill yet: type its rate …" / "… type its weight …") and puts the cursor in the missing box.
- **Who:** everyone who bills.
- **Status:** `As built` (BF-PENDING).
- **Source:** `www/js/ui/pending-line.js` (settlePendingLine).

## Adding a due by hand (Dues › ＋ Add due)

### B-DUE-122 Add a due
- **Behavior:** ＋ at the end of Dues' control row opens "Add due": name (Billing's Customer field, ui/party-suggest.js kind `dues`: the purchase and sale parties on this phone's bills suggested as on Billing, each with "owes ₹X" and/or "we owe ₹Y", "Did you mean" after leaving the box, and the 📇 contact button (`Helpers.pickContact`, "Name - Number", hidden when the role's Phone contacts is off); read-only with no 📇 when changing a due; or a new one), **They owe us** (chosen at first) / **We owe them**, amount (whole ₹, more than 0), date (today; an earlier day within the role's bill window), an optional note (up to 200 characters) and **Cash / Online / No money moved** (nothing chosen at first: "Choose how the money moved: Cash, Online or No money moved"). Saved online only ("Internet needed to save a due"); cash on an earlier day as for a bill (members refused, the owner asked when that day's drawer is closed). Toast "Due added: ₹X, name"; Dues shows the list it is on. A save that gets no answer (it may have been saved) keeps the sheet as sent, its fields locked, with "Sent, but not known yet whether it was saved. Tap Save to check."; the next Save (also after closing and opening the sheet again) sends exactly that due again under the same id, and the toast then names what the server holds; a different due under that id is never reported as saved; one saved and since changed or deleted on Dues closes the sheet with "This due for name was saved before, and changed or deleted on Dues since. Check it there." (no second due). A refusal (not saved) unlocks the fields and a new Save is a new due.
- **Who:** everyone who may record a payment on Dues (owner, manager, member).
- **Status:** `Decided` (D-107).
- **Source:** `www/js/ui/added-due-sheet.js` (saveNew, pending), `www/js/utils/added-dues.js` (validateAddedDue, addedDueRecord, sameAddedDue), `www/js/firebase/repos/added-dues.js` (createAddedDue); the retry: parity review (16 Dec 2026).

### B-DUE-123 Where an added due shows and counts
- **Behavior:** They owe us is on Sales (All and Retail), We owe them on Purchases, with a "Due added" tag instead of a bill number and its note and how the money moved under the date; aged from its date; in reminders, statements and the party ledger (a "Due added" row with its note; in a supplier's ledger an advance nets against his purchases). Record payment, Receive / Pay, Mark as cleared and Write off work on it as on a bill. The money it moved counts on its day in the drawer, Today's cash and online and Money in and out; never as income, an expense or profit. Not in History. Today › Dues today lists the day's under "Added today".
- **Who:** everyone who sees Dues (Today's list: roles that may open Dues).
- **Status:** `Decided` (D-107; DUE-ADD, DUE-ADD-MONEY, T20, C11).
- **Source:** `www/js/modules/outstanding.js` (renderDue), `www/js/modules/day.js` (renderSettle), `www/js/utils/calc/cash.js`, `www/js/utils/calc/today.js`, `www/js/utils/business-metrics.js`, `www/js/utils/statements.js`.

### B-DUE-124 Change or delete an added due
- **Behavior:** "Due added" (or Change under the row's Receive / clear) opens it: the amount, the date and the note can change (the name, the direction and how the money moved can't); an amount below what is already settled is refused ("₹X of it is already settled: the amount can't be less than that"). Delete asks "Delete the due of ₹X for name?", needs no reason and is refused while payments are recorded on it. Each add, change and delete is in the audit log.
- **Who:** as a bill edit / delete: the owner; a manager (change) and the person who added it, within the role's edit window.
- **Status:** `Decided` (D-107, D-082, D-102).
- **Source:** `www/js/ui/added-due-sheet.js` (saveEdit, remove), `www/js/utils/added-dues.js` (addedDueEdit).

### B-DUE-125 Adjust an advance on the purchase bill
- **Behavior:** On a new purchase, "Adjust ₹X advance" shows under Due only when that name has an open They owe us added due; it is unticked at first. Ticked with nothing in Due, the rest of the bill goes to Due; the line under it says how much will be settled. After the bill is saved, that much of its due is settled against the advances (oldest first) in one save, with no money moving; the toast adds "₹X adjusted from the advance". Offline or refused, the bill stays saved with its due and the toast says the advance was not adjusted. **Save & print** with it ticked prints once the advance is adjusted, so the slip, the shared picture and the WhatsApp text (and the Last saved strip and every reprint) show "From advance ₹X" and the due left. Such a bill can't be edited ("An advance was adjusted on this bill, so it can't be edited.") or deleted (it has a payment entry); the check is made on the server's copy too: History › Edit after the latest copy is read, an unsaved edit restored on its bill, and the save itself (in its transaction), so an advance adjusted on another phone after this one opened the edit stops it.
- **Who:** everyone who saves purchase bills.
- **Status:** `Decided` (D-107; DUE-ADJUST).
- **Source:** `www/js/ui/advance-adjust.js`, `www/js/modules/purchase.js` (advanceAdjustTicked, adjustAfterSave, _saveBill), `www/js/firebase/repos/added-dues.js` (adjustAdvance), `www/js/firebase/repos/bill-edit.js` (updateBillChecked: code `adjusted`), `www/js/modules/billing.js` (editBill, stillLatestBeforeSave, editToRestore); print and server-copy checks: parity review (16 Dec 2026).

## Groups by age (Dues chips)

### B-DUE-128 Dues groups by the oldest due, and Small
- **Behavior:** In Dues' Filters panel (Sales and Purchases; B-DUE-028), Age chips **All · Long pending · 1–3 months · Recent · Small**, each with the number of parties in it on the list shown (O7). A party's group is the age of its oldest open due (a due added on Dues counts from its date; no date counts as Long pending): Recent up to "Recent up to (days)" (30), 1–3 months up to "Long pending after (days)" (90), Long pending after that; Small = the party's whole due under "Small due under (₹)" (₹500), at any age, so it overlaps the three. Each party row has a left strip and its "oldest N days" in the group colour (Recent green `--positive`, 1–3 months amber `--warning`, Long pending red `--negative`) and a grey **Small** tag; the chips carry the words, the dots only repeat the colour. A chip shows only its parties and their bills; the total at the top is theirs, titled with the chip's name (O8); the age buckets, overdue, Who to chase first, sort and search work inside it. All shows everyone; switching Purchases / Sales or All / Retail / Wholesale goes back to All (not remembered). No chips when nothing is due. Amounts, sorting, search, Receive or clear, reminders and statements are unchanged.
- **Who:** everyone who sees Dues; the three numbers are in Settings › Aadhat settings › Dues by age, for everyone, changed by the owner or a manager allowed in Roles & access (whole numbers: Recent 1–365, Long pending more than Recent up to 730, Small 0–1,00,000; else refused with a message and the saved values come back). firestore.rules check the same shape and ranges on settings/app `dueGroups`.
- **Status:** `Decided` (D-114; DUE-GROUP, O7, O8).
- **Source:** `www/js/utils/aging.js` (dueGroupOf, groupDueParties, dueGroupBills, checkDueGroups, normalizeDueGroups), `www/js/modules/outstanding.js` (renderDueGroups, setDueGroup, renderAging), `www/js/modules/settings.js` (renderDueGroups, saveDueGroups), `www/js/__tests__/dues-groups.test.js`, `tests/oracle/dues-groups.test.js`, `tests/e2e/dues-groups.spec.js`.

## Two names for one person (Merge into…)

### B-DUE-131 Merge one party into another
- **Behavior:** A party row's ⋯ on Dues (Sales or Purchases) has **Merge into…** for the owner and managers. It opens a sheet "Merge A into…" with a search box and the other parties of the same list (Purchases; Sales with All / Retail / Wholesale as chosen), settled ones too, the names most like A first with a **Looks alike** tag, then by name, each with its due on that list (or "No due"). Picking B looks up every bill stored under A's spellings on the server (purchases, retail and wholesale, open and settled, dues added on Dues, bills with an adjusted advance; deleted bills left out) and asks "Move N bills (₹X) from A to B?" (₹X = A's due on the list) with a note that amounts, payments and dates stay. Merge renames them to B's exact name, five bills per save, each as a bill edit with its edit record (Party: A → B, reason "Merged into B") and one PARTY_MERGE audit entry per save; nothing else on a bill changes, except that a picked contact's old name "A - 9876543210" keeps its number as the bill's phone (`customerPhone`) when the bill has none (D-123). Done: "✓ N bills moved from A to B" and Dues shows one row for B with both dues added up; the party's bills, the party ledger, reports and the name suggestions on Billing and ＋ Add due then know only B. A save that fails stops there: "D of N bills moved; L couldn't be moved. Try again: only the rest is moved." (a bill already under B, or deleted meanwhile, is skipped). Offline: "Merging names needs the internet." and nothing is looked up.
- **Who:** owner and managers (the rules allow a manager this name-only change on any bill, past the edit days too); members don't see it.
- **Status:** `Decided` (D-119; PARTY; the kept number D-123).
- **Source:** `www/js/modules/outstanding.js` (mergeParty, mergeParties, mergeListParties), `www/js/ui/party-merge-sheet.js` (pick), `www/js/utils/party-merge.js`, `www/js/firebase/repos/party-merge.js` (findPartyBills, renamePartyBills), `firestore.rules` (billUpdateAs), `www/js/__tests__/party-merge.test.js`, `tests/e2e/dues-merge.spec.js`.

### B-DUE-132 "Same person?" suggestion
- **Behavior:** For the owner and managers, the top of the Dues list shows at most one card "Same person? A / B" with **Merge** and **Not the same**, when two parties on the list look alike (`partySimilarity`: the same loose spelling, Hindi or English, spacing and honorifics ignored; one name's words inside the other's with the same first word, e.g. "Anil bhaiya" / "Anil Bhaiya Aadhat"; or one slip apart from 4 letters, e.g. "vishnu bhaiya" / "Vishun bhaiya"; "Raju bhaiya" / "Nirdos bhaiya" never). The closest pair shows first, the one with more due named first. Merge asks which name stays ("Keep A" / "Keep B") and then confirms as Merge into…. Not the same hides the card at once and adds the pair to settings/app `notSameParties` (every phone of the shop; at most 100 pairs), so it is never suggested again; the next pair, if any, shows. Nothing is merged by itself. Not shown while one party's bills are open.
- **Who:** owner and managers.
- **Status:** `Decided` (D-119).
- **Source:** `www/js/utils/party-match.js` (partySimilarity, likelyDuplicatePair, partyPairKey), `www/js/ui/party-merge-sheet.js` (cardHtml), `www/js/modules/outstanding.js` (renderAging, mergeSuggested, notSameParty), `www/js/modules/settings.js` (applySharedSettings).

## History of dues (a person's History, Dues › Activity)

### B-DUE-133 A person's History
- **Behavior:** With one person open on Dues (their row, a "Same person?" or Today link, an Activity line), two tabs show above their bills: **Bills (N)** (their open bills, as before) and **History**. History lists every change to their dues on the list shown, newest first, one row each: the Dues changes notification's sentence without who did it ("Received ₹2,000 from Ramesh (cash) · ₹500 still due", "· cleared" when that payment ended the bill's due; "Cleared … (cash)" for Mark as cleared / Clear due / Complete all due; "Wrote off … as loss"; "Added a due: …"; "Opening balance: …" for an old-app balance; "Adjusted ₹X of …'s advance on a purchase bill"; "Edited …'s bill N: due ₹A → ₹B"; "Deleted …'s bill N with ₹X due"; "Merged A into B (N bills)"), and under it when ("Today, 3:05 pm", else the day), #bill, "By {name}" when recorded, and the write-off / edit / delete reason, an added due's money and note, or the purchase bill an advance went to. Each line names the person as their row does, whatever spelling the bill has (D-125 amended); with a person open the tabs replace the old "Bills (N)" line. A tap opens the bill (not a deleted one). Built from the bills on the phone (DUE-HIST); **Load older** at the end while the loaded window starts after their oldest open due (or, with none and nothing found, while older bills exist); **Show bill edits (N bills)** reads their edited bills' edit records on that tap only; "Showing from {date}" while older bills are not loaded. Empty: "No changes to these dues in the bills on this phone".
- **Who:** everyone who may open Dues.
- **Status:** `Decided` (D-125).
- **Source:** `www/js/utils/dues-history.js`, `www/js/ui/dues-history-view.js`, `www/js/modules/outstanding.js` (setPartyView, renderPersonHistory, loadHistoryOlder, loadHistoryEdits), `www/js/__tests__/dues-history.test.js`, `www/js/__tests__/dues-history-page.test.js`, `tests/e2e/dues-history.spec.js`.

### B-DUE-134 Dues › Activity
- **Behavior:** An **Activity** icon button next to Filters (the same style; pressed while shown) puts, in place of the hero, parties and bills, "Dues activity · Sales" (or Purchases) with **Close**, the period chips **Today** (first) · **This week** · **This month**, the filter chips **All** · **Received** (Sales) or **Paid** (Purchases) · **Cleared** · **Written off** · **Added** · **Edited** · **New due**, and for a filter that adds up "N entries · ₹X". The rows are B-DUE-133's for everyone on the list shown (Purchases; Sales with All / Retail / Wholesale; wholesale only for a role with the switch, others get the wholesale money received and new wholesale dues as one nameless line each, so the sums match Today), each with the person's name in the sentence and a person button ("Show {name}'s dues") that opens them on Dues with History. New due lists the bills saved in the period that still owe (only under its chip). On Today, payments the cash drawer recorded on bills not on the phone are rows without a bill. The search filters the rows. Switching Purchases / Sales keeps Activity (Received ↔ Paid). A plain visit to Dues starts without it. Empty: "Nothing today" / "Nothing in this period".
- **Who:** everyone who may open Dues.
- **Status:** `Decided` (D-125).
- **Source:** `www/js/modules/outstanding.js` (toggleActivity, openActivity, activityLines, renderActivity, openPersonFromActivity), `www/templates/due.html` (Activity button `dueActivityBtn`), `www/js/ui/dues-history-view.js`, `www/js/__tests__/dues-history-page.test.js`.