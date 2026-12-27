# Crew, notifications and the app on the phone

> Part of the [behavior spec](README.md). Describes main as of 59933181 (10 Dec 2026).

## Crew page: who and how it opens

### B-APP-001 Page name and route
- **Behavior:** The page is **Crew** (Hindi **दल**), in More › Money. Each person on it is a **member** (सदस्य) on the page and a **crew member** elsewhere (Today, Money, Expenses). The route stays `#workers`. Labour (मज़दूरी, paid to labourers on purchases) is a different thing and keeps its name.
- **Who:** Everyone who can open Crew.
- **Status:** `Decided` (owner, 4 Dec 2026, rename; D-037)
- **Source:** #598, `www/js/i18n/en.js` (`ui.workers.title`, `ui.nav.workers`), `docs/pages/workers.md`.

### B-APP-002 Crew is a Roles & access switch
- **Behavior:** The owner always has Crew. Managers and members have it only when the owner turns **Crew** on for their role in Settings › Team › Roles & access (off by default for both). With it on they see the crew, add and edit members, and record pay with its Salaries expense. One switch, not two levels.
- **Who:** Owner sets it; applies per role.
- **Status:** `Decided` (D-086)
- **Source:** #660, `www/js/modules/workers.js` (`mayUse`), `firestore.rules` (`crewOn`, `match /workers`), `docs/role-permissions.md`.

### B-APP-003 Crew off for the role
- **Behavior:** Crew is not in More, and opening it (link, Back, shortcut) is refused like any page switched off for the role (B-ACC-058). If the page is drawn anyway it shows only "Crew is off for your role. The owner can turn it on in Settings › Team." and reads nothing.
- **Who:** Managers and members without Crew.
- **Status:** `Decided` (D-086)
- **Source:** #660, `workers.js` (`render`), `ui.workers.owner_only`.

### B-APP-004 Owner-only actions inside Crew
- **Behavior:** **Delete member** and **Delete** of a pay that is in Money (voiding its Salaries expense) appear only for the owner. A manager or member with Crew can add, edit, mark as left, bring back, record pay, **Add to Money figures** and **Remove** an older entry that is not in Money.
- **Who:** Owner for the two deletes; Crew roles for the rest.
- **Status:** `Decided` (D-086, D-026)
- **Source:** #660, `workers.js` (`renderDetail`, `renderEntries`), `firestore.rules` (`allow delete: if isOwnerIn`).

### B-APP-005 Loading the page
- **Behavior:** Nothing about Crew is read at app start. Each time the page opens it reads every member once (one read per member) and shows a skeleton "Loading…" meanwhile. If the read fails: "Could not load the crew. Check the internet and open the page again."
- **Who:** Everyone with Crew.
- **Status:** `As built`
- **Source:** #434 (#373), `workers.js` (`init`), `msg.workers.not_loaded`.

### B-APP-006 Page layout
- **Behavior:** One control row: ‹ month ›, ⓘ and a compact **＋** (Add member). Then four cards, a counts line, and the member list, one line per member. The month starts at the current month; › is disabled on the current month (no future months). An empty crew shows "No members yet. Add the people on monthly pay." Forms (add, pay, edit, left) open in a bottom sheet; Cancel, Esc or a tap outside closes it.
- **Who:** Everyone with Crew.
- **Status:** `Decided` (D-037, D-078)
- **Source:** #606, `workers.js` (`renderSummary`, `render`, `step`).

### B-APP-007 The page's ⓘ text
- **Behavior:** The ⓘ says: "Monthly pay per member: paid, part-paid or due. Advances count toward their month; the rest carries over. Each payment is one Salaries expense, counted once in Money, Today and (cash) the cash drawer. Already in Expenses? Pick Already entered in Expenses. Only the owner sees this page."
- **Who:** Everyone with Crew.
- **Status:** `As built` (the last sentence predates D-086; see suspects)
- **Source:** `ui.workers.info`.

## Crew: members

### B-APP-008 Member list order and row
- **Behavior:** Members still working come first, then those who left, each group by name (A–Z). A row shows the name, "₹X a month" (or "Left"), and one state tag for the month shown: **Paid**, **Part-paid, ₹X of ₹Y** or **₹Y due**. An advance carried shows "Advance ₹X" beside the tag; with no state and no advance the row says "Nothing left to pay". In the start month of a member who joined mid-month, "₹X a month" shows the full pay, not the part month.
- **Who:** Everyone with Crew.
- **Status:** `Decided` (D-037)
- **Source:** #606, #623, `workers.js` (`renderRow`, `stateTag`), `worker-pay.js` (`monthlyPay`, `monthView`).

### B-APP-009 Members who left fold away
- **Behavior:** Members who left with nothing owed either way (balance exactly ₹0) fold into one closed row **Members who left** (काम छोड़ चुके सदस्य) with their count. A member who left still owing, or with an advance, stays in the main list.
- **Who:** Everyone with Crew.
- **Status:** `Decided` (D-037)
- **Source:** #606, `workers.js` (`render`, `ended`).

### B-APP-010 Opening a member
- **Behavior:** Tapping a row opens that member's details right under their row (tap again to close). The details show the name, **⋯** (Share, Edit, Mark as left or Working again, Delete member) and a compact **＋** (Record pay or advance), then the balance line, **Month by month** and **Payments and advances**.
- **Who:** Everyone with Crew.
- **Status:** `Decided` (D-037)
- **Source:** #606, `workers.js` (`open`, `renderDetail`).

### B-APP-011 Add member
- **Behavior:** **Add member** asks Name (up to 60 characters), Monthly pay (whole rupees, ₹1 to ₹1,00,00,000) and **Started on** (a date; default the 1st of this month; at most the last day of next month). Errors: "Enter the member's name.", "Enter the monthly pay in whole rupees.", "Choose a month, not a future one." On save: toast "{name} added" and the new member opens.
- **Who:** Everyone with Crew.
- **Status:** `As built`
- **Source:** #434, `workers.js` (`renderAddForm`, `saveWorker`), `worker-pay.js` (`checkWorker`, `MAX_NAME`, `MAX_AMOUNT`).

### B-APP-012 Part first month (started after the 1st)
- **Behavior:** Started after the 1st, the first month pays only its days from that date: pay × days worked ÷ days in the month, whole rupees (half up); the full pay from the next month. Example: ₹30,000, started 16 Sep (30 days) → Sep ₹15,000, Oct ₹30,000. The start day is not stored on its own.
- **Who:** Everyone with Crew.
- **Status:** `Decided` (D-037, WP-13)
- **Source:** #606, `worker-pay.js` (`joinPays`, `partMonthPay`).

### B-APP-013 Edit a member
- **Behavior:** ⋯ › **Edit** asks Name, **Pay from month** (the start month, a month field), Monthly pay and **New pay counts from** (a month, not before the start month; ⓘ "A changed pay counts from that month on; months before keep the old pay."). It starts at this month (or the start month when that is later; in a part start month with a pay already set from the next month, it starts at the next month). Saving an unchanged pay keeps the pay steps as saved. Toast "Saved".
- **Who:** Everyone with Crew.
- **Status:** `Decided` (D-037, WP-1)
- **Source:** #606, `workers.js` (`renderEditForm`, `saveEdit`), `worker-pay.js` (`withPay`, `withStart`).

### B-APP-014 A raise keeps the past
- **Behavior:** A new pay counts from the month chosen; earlier months keep the old pay (a month already paid at the old pay stays Paid).
- **Who:** Everyone with Crew.
- **Status:** `Decided` (D-037, WP-1)
- **Source:** `worker-pay.js` (`payFor`), test "a raise from this month keeps last month paid at the old pay".

### B-APP-015 At most 24 pay changes
- **Behavior:** A member can have at most 24 pay steps; one more is refused with "Too many pay changes for one member (at most 24)."
- **Who:** Everyone with Crew.
- **Status:** `As built`
- **Source:** #434, `worker-pay.js` (`MAX_PAY_STEPS`).

### B-APP-016 Mark as left
- **Behavior:** ⋯ › **Mark as left** (काम छोड़ दिया) asks **Last day worked** (default the last day of this month; not before the start month; ⓘ "No pay after this day; that month's pay counts only the days up to it. What is still owed, or an advance, stays."). That month pays pay × days up to it ÷ days in month (whole rupees); the last day of the month pays the whole month; no pay after. A wrong day: "Choose the last day worked, in or after the start month." Toast "{name} marked as left". The row then says "Left".
- **Who:** Everyone with Crew.
- **Status:** `Decided` (D-037, WP-13)
- **Source:** #606, `workers.js` (`renderLeftForm`, `saveLeft`), `worker-pay.js` (`leavePays`).

### B-APP-017 Joined and left in the same month
- **Behavior:** When the member started after the 1st of a recent month (this month or last), Mark as left also shows **Started on** (read back from the part pay) to check. Leaving in the start month pays only the days from the start day to the last day: ₹30,000, 16–20 Sep → ₹5,000. A last day before the start day is refused.
- **Who:** Everyone with Crew.
- **Status:** `Decided` (D-074)
- **Source:** `worker-pay.js` (`startDayOf`, `leavePays`), `workers.js` (`renderLeftForm`).

### B-APP-018 Editing a member who left
- **Behavior:** Edit of a member who left shows only Name and the start month (no pay fields); the start month must be before the month pay stopped, else "The start month must be before the month they stopped being paid." So they can always work again.
- **Who:** Everyone with Crew.
- **Status:** `As built`
- **Source:** #434, `workers.js` (`saveEdit`).

### B-APP-019 Working again
- **Behavior:** ⋯ › **Working again** (फिर से काम पर) opens the edit form titled "Working again" with the pay before leaving filled in (passing over a last month paid only in part) and **New pay counts from** this month. Saving makes them active again. Toast "{name} working again at ₹X a month". With no earlier pay it asks for the pay.
- **Who:** Everyone with Crew.
- **Status:** `Decided` (D-037)
- **Source:** #606, `workers.js` (`rejoin`, `saveEdit`), `worker-pay.js` (`payBeforeLeaving`).

### B-APP-020 Delete member
- **Behavior:** ⋯ › **Delete member** is offered only while nothing is recorded for the member (no entries, no linked expenses). It asks "Delete {name}? Nothing is recorded for them." (red Delete member); then toast "{name} deleted".
- **Who:** Owner only.
- **Status:** `Decided` (D-037, D-086)
- **Source:** #606, `workers.js` (`deleteMember`).

### B-APP-021 Crew saves need the internet
- **Behavior:** Every Crew save (add, edit, left, pay, add to Money, remove, delete) is refused offline with the toast "Saving pay needs the internet." A failed save: "Not saved. Check the internet and try again." A second tap while one save runs does nothing.
- **Who:** Everyone with Crew.
- **Status:** `As built`
- **Source:** `workers.js` (`save`), `msg.workers.needs_internet`.

## Crew: recording pay

### B-APP-022 Record pay or advance form
- **Behavior:** **＋** on an open member opens "Record pay: {name}" with: Amount (₹, whole rupees, starts at what is still to pay, else empty), Type (**Pay** / **Advance**, default Pay), For month's pay (default the month shown, not a future month), Date given (default today, not a future date), Expense entry (**Add a new expense** / **Already entered in Expenses**), Paid by (**Cash** / **Online**, only with Add a new expense) and Note (optional, up to 120 characters). Typed values survive a redraw.
- **Who:** Everyone with Crew.
- **Status:** `Decided` (D-037, D-026)
- **Source:** #573, #606, `workers.js` (`renderPayForm`, `keep`).

### B-APP-023 Pay starts at Cash
- **Behavior:** Paid by starts at **Cash** for a pay and an advance alike; Online is one tap and stays chosen through a redraw. A saved payment's mode never changes.
- **Who:** Everyone with Crew.
- **Status:** `Decided` (D-037, owner 9 Dec)
- **Source:** #623, `workers.js` (`state.pay.mode`).

### B-APP-024 Pay form checks
- **Behavior:** Amount must be a whole number above 0 ("Enter a whole number of rupees above 0."); the month not in the future ("Choose a month, not a future one."); the date not in the future and not past this month ("Choose the date it was given, not a future one."). A new expense also follows the expense back-dating limit of the role.
- **Who:** Everyone with Crew.
- **Status:** `As built`
- **Source:** `worker-pay.js` (`checkEntry`), `utils/expense-entry.js` (`validateExpenseEntry`).

### B-APP-025 Each pay is one Salaries expense
- **Behavior:** With **Add a new expense**, the pay and a business expense are saved together in one batch: type **Salaries**, person = member's name, same amount, date and cash or online, remarks "month · Advance · note". Toast "₹X recorded for {name}". ⓘ: "Saved as one expense (Salaries) with the same amount, date and cash or online. Cash also leaves the cash drawer; online never does."
- **Who:** Everyone with Crew.
- **Status:** `Decided` (D-026, WP-12)
- **Source:** #573, `workers.js` (`savePay`), `utils/linked-expense.js` (`salaryExpense`).

### B-APP-026 Already entered in Expenses
- **Behavior:** **Already entered in Expenses** lists up to 12 business expenses within 3 days of the date given that are whole rupees, not personal and not already linked, the same amount first, then the nearest day. Each row: "₹amount · person/type", "day · Cash/Online · remarks". The picked expense's amount, day and mode are used; no new expense is added. None: "No expense within 3 days of this date. Choose Add a new expense." Nothing picked: "Pick the expense this pay is."
- **Who:** Everyone with Crew.
- **Status:** `Decided` (D-026)
- **Source:** #573, `workers.js` (`expenseChoices`), `linked-expense.js` (`linkCandidates`).

### B-APP-027 Pay counts in Money, Today and the drawer
- **Behavior:** Each pay or advance counts once, through its expense: in Money › Spending (Salaries), in Today's business expenses and paid figures, and only when Cash in the cash drawer (Expected cash goes down). Online pay never changes the drawer. Crew pay is never Labour. The drawer and Today refresh at once after a save or delete.
- **Who:** Everyone who sees those pages.
- **Status:** `Decided` (D-026, WP-12)
- **Source:** #573, `workers.js` (`refreshCash`), `docs/calculations.md` WP-12.

### B-APP-028 Several entries a month
- **Behavior:** A month can have several entries (an advance mid-month, a part, the rest); each counts towards the month it is for.
- **Who:** Everyone with Crew.
- **Status:** `As built` (WP-2)
- **Source:** `worker-pay.js` (`workerLedger`).

### B-APP-029 Payments and advances list
- **Behavior:** Lists every entry, newest date first: "₹amount · Pay/Advance", then "for {month} · given {date} · Cash/Online · note". Empty: "Nothing recorded yet."
- **Who:** Everyone with Crew.
- **Status:** `As built`
- **Source:** `workers.js` (`renderEntries`).

### B-APP-030 Older entries: Not counted in Money
- **Behavior:** An entry recorded before pay made expenses shows the amber tag **Not counted in Money** (हिसाब में नहीं गिना) and a button **Add to Money figures**; tapping it saves one Salaries expense for it (toast "₹X added to Money"). There is no automatic backfill.
- **Who:** Everyone with Crew.
- **Status:** `Decided` (D-026)
- **Source:** #573, `workers.js` (`addToMoney`).

### B-APP-031 Delete a pay that is in Money
- **Behavior:** **Delete** on an entry in Money asks "Delete this pay?" ("Its expense is deleted too, so it leaves Money, Today and the cash drawer. The month shows as owed again.") with a reason, then voids the expense and the entry goes with it. Toast "Pay deleted". Offline: "Saving pay needs the internet." Refused: the Expenses void-failed message.
- **Who:** Owner only.
- **Status:** `Decided` (D-026, D-082 wording "Delete")
- **Source:** #573, `workers.js` (`removeEntry`).

### B-APP-032 Remove an older entry
- **Behavior:** **Remove** on an entry not in Money asks "Remove ₹X for {name}? The month it paid shows as owed again." Toast "Removed".
- **Who:** Everyone with Crew.
- **Status:** `As built`
- **Source:** #434, `workers.js` (`removeEntry`).

### B-APP-033 Voiding a salary expense in Expenses
- **Behavior:** Deleting a Salaries expense in Expenses takes its pay entry off the member at once: the Crew page and Today's salaries line follow without a reload. With Crew not loaded on this phone, it reads the members once, only when this phone keeps the salaries line. In Expenses such an expense says "To change it, edit the pay from Crew."; only the owner can delete it.
- **Who:** Owner (delete); everyone with Crew sees the result.
- **Status:** `Decided` (D-037, D-026)
- **Source:** #606, `workers.js` (`payVoided`), `ui.expenses.edit_linked_salary`, `ui.expenses.linked_salary`.

## Crew: months, states and cards

### B-APP-034 State of a month
- **Behavior:** Each month a member is **Paid**, **Part-paid, ₹X of ₹Y** or **₹Y due**. Owed carries to the next month; paying more carries an advance that pays the next month first. A month with no pay and nothing owed has no state.
- **Who:** Everyone with Crew.
- **Status:** `Decided` (WP-3 … WP-6, D-037)
- **Source:** `worker-pay.js` (`workerLedger`, `monthState`).

### B-APP-035 Oldest unpaid month first (display)
- **Behavior:** Month by month, the row tag and the counts settle what was paid against the oldest unpaid month first. ₹24,000 paid in Dec for Nov and Dec (₹12,000 each) shows Nov ₹12,000 Paid "in Dec" and Dec ₹12,000 Paid. Part-paid means only the last month is partly unpaid; otherwise it is due with everything owed. No total changes.
- **Who:** Everyone with Crew.
- **Status:** `Decided` (D-037 9 Dec, WP-14, CB-2)
- **Source:** #623, `worker-pay.js` (`allocateOldestFirst`, `monthView`).

### B-APP-036 State colours
- **Behavior:** Paid is green. Owed takes the colour of its oldest unpaid month's age, counted from the 1st of the month after: grey under 30 days, amber over 30, red over 90 (Outstanding's aging).
- **Who:** Everyone with Crew.
- **Status:** `Decided` (D-037, WP-6)
- **Source:** #606, `workers.js` (`toneOf`, `monthAgeDays`).

### B-APP-037 Balance line
- **Behavior:** Under an open member: "₹X still to pay", or "Advance ₹X carried to next month", or "Nothing left to pay".
- **Who:** Everyone with Crew.
- **Status:** `As built` (WP-5)
- **Source:** `workers.js` (`balanceLine`).

### B-APP-038 Month by month table
- **Behavior:** Columns Month · Pay · Paid · State, newest first, at most 24 months, only months with pay or a payment (and the last month when it carries an advance). Paid shows "in Dec" (or "₹X in Dec" per source) when it came from another month. State is one word (Paid / Part-paid / Due) with "₹X left" under a part-paid month and "Advance ₹X" on the last month. Months not in this year show the year.
- **Who:** Everyone with Crew.
- **Status:** `Decided` (D-037, WP-14)
- **Source:** #606, #623, `workers.js` (`renderMonths`).

### B-APP-039 The four cards
- **Behavior:** For the month shown: **Pay for the month** (WP-7), **Paid out in the month** (money given in the month whatever month it was for, WP-8), **Still to pay** (WP-9) and **Advance** (WP-10), always four, ₹0 included, two by two.
- **Who:** Everyone with Crew.
- **Status:** `Decided` (D-037 9 Dec)
- **Source:** #623, `workers.js` (`renderSummary`), `worker-pay.js` (`paySummary`).

### B-APP-040 Counts line
- **Behavior:** Under the cards: "N due · N part-paid · N paid", only for the states there are (no line when none).
- **Who:** Everyone with Crew.
- **Status:** `Decided` (D-037)
- **Source:** `workers.js` (`COUNT_KEYS`).

### B-APP-041 Share the month on WhatsApp
- **Behavior:** ⋯ › **Share** (shown when the member has a row for the month) opens WhatsApp with text in the app language: "{name} · {month}", "Pay: ₹X", "Owed from before: ₹X" (if any), "₹X from advance" (if any), one line per payment for the month "5 Dec · ₹5,000 · Pay · Cash", and the closing line (still to pay / advance carried / nothing left). The owner picks the chat (no number).
- **Who:** Everyone with Crew.
- **Status:** `Decided` (D-037)
- **Source:** #606, `workers.js` (`statementText`, `share`).

## Crew: Today's salaries line

### B-APP-042 Salaries due on Today
- **Behavior:** A month's pay counts as due from the 1st of that month. While someone is still to be paid, Today's reminders show **Salaries due** (वेतन बाकी) ₹total, "N crew members still to be paid", "As worked out on {time}" and **Open Crew**; the closed reminders row shows a chip "Salaries ₹X".
- **Who:** Owner only (Today's line).
- **Status:** `As built` (#373; WP-11)
- **Source:** `www/js/modules/day.js`, `utils/pay-reminder.js` (`payDueReminder`).

### B-APP-043 Where the salaries figure comes from
- **Behavior:** The figure is kept on the phone each time Crew loads or saves (this month and the next two), with no extra read. Once a session, about 20 s after the first screen, online, the owner's phone reads the members again only when the kept figure is from an earlier day; a phone that never opened Crew reads nothing and shows no line. Skipped after a quota error or past the session read cap.
- **Who:** Owner.
- **Status:** `As built`
- **Source:** #373, `main.js` (`scheduleOwnerRefresh`), `workers.js` (`refreshPayDue`, `noteDue`).

## Crew: what is not built, and Labour

### B-APP-044 No attendance, daily wage or loans
- **Behavior:** Crew has no attendance (present / absent / half day), daily wage, overtime, instalment loans, phone number or note per member, payslip PDF, or pay-day push reminder. A part month is handled by Started on / Last day worked and Edit.
- **Who:** —
- **Status:** `Decided` (D-037 "Not done", owner to decide)
- **Source:** `docs/research/crew.md`.

### B-APP-045 Labour is separate from crew pay
- **Behavior:** Labour (मज़दूरी) is worked out from purchase bills: labour deducted from farmers on the bills, and labour to pay = the labour deducted + the light packets' kg on the bills with Labour ticked ÷ package weight (default 35 kg, 1–200), rounded up (a part package pays as one), × labour rate (D-108); a longer period rounds each day on its own and adds them. To pay and deducted "match" within 50 paise. Crew pay never counts as Labour paid.
- **Who:** Whoever sees Today's / Money's labour.
- **Status:** `As built` (T-LAB-1 … T-LAB-3; Crew pay kept out of Labour per D-026)
- **Source:** `www/js/utils/labour.js`, `docs/calculations.md`.

## Worker sign-in accounts (no email)

### B-APP-046 Add a worker without email
See B-ACC-037.

### B-APP-047 Worker accounts are always Member
See B-ACC-038.

### B-APP-048 Worker account errors
See B-ACC-037.

### B-APP-049 Signing in with a username
See B-ACC-004 (log in) and B-ACC-008 (forgot password).

## Notifications: the bell and the inbox

### B-APP-050 The bell
- **Behavior:** The 🔔 in the app bar shows only while signed in. Its badge counts unread notifications whose kind is switched on here plus unseen rows worked out on the phone (rent, the data limit, owner alerts); at 20 or more it shows "20+". No badge when 0. Its accessible name says "Notifications: N unread".
- **Who:** Everyone signed in.
- **Status:** `As built` (#12)
- **Source:** `www/js/modules/notifications.js` (`renderBadge`), `utils/notification-format.js` (`badgeText`, `UNREAD_LIMIT`).

### B-APP-051 Toast at sign-in
- **Behavior:** After sign-in, when the server's first answer holds unread notifications that alert here, one toast: "🔔 N new notification(s) — tap the bell" (5 s). Not from the offline copy.
- **Who:** Everyone signed in.
- **Status:** `As built`
- **Source:** `notifications.js` (`onUnread`).

### B-APP-052 Toast for a new notification
- **Behavior:** A notification arriving while the app runs shows a 5-second toast "{icon} {text} — {who}"; several at once show the newest with "(+N)". Only kinds switched on here toast. Older unread ones sliding into view (when others are marked read) do not toast.
- **Who:** Everyone signed in.
- **Status:** `As built`
- **Source:** `notifications.js` (`onUnread`), `notification-format.js` (`notificationText`, `newArrivals`).

### B-APP-053 Opening the inbox
- **Behavior:** Tapping the bell opens the Notifications sheet: title, ×, **Mark all read** (सब पढ़ लिया), then rows: phone-worked rows first (data limit, owner alerts, rent), then notifications newest first, 30 a page with **Show more** (और देखें). Empty: "No notifications yet"; while loading "Loading…". Esc / × / tap outside closes it and focus returns to the bell.
- **Who:** Everyone signed in.
- **Status:** `As built`
- **Source:** `notifications.js` (`openInbox`, `renderPanel`), `www/templates/navigation.html`.

### B-APP-054 When a notification counts as read
- **Behavior:** Read state changes only when the inbox is opened (every row shown is marked read; rows stay highlighted as new until it closes), a row is tapped, or **Mark all read** (every unread one on the server, not only those loaded). Never because a toast or phone notification was shown.
- **Who:** Everyone signed in.
- **Status:** `As built`
- **Source:** `notification-format.js` (`idsToMarkRead`), `notifications.js` (`markAllRead`).

### B-APP-055 Row tap goes to the thing
- **Behavior:** A rate change or item edit opens Items & rates searched for that item; cash opened/closed opens Today › Cash; a bill due opens Recurring bills at that bill; a big bill opens that bill (B-APP-137); an edit opens its list; a role change and a test only close the sheet.
- **Who:** Everyone signed in.
- **Status:** `As built`; the big bill tap `Decided` (D-087 / #662)
- **Source:** #662, `notifications.js` (`openNotification`), `notification-format.js` (`describeNotification`).

### B-APP-056 Row time
- **Behavior:** Each row shows who (when known) and a relative time: "just now", "N min ago", "N h ago", "yesterday", "N days ago" (Hindi अभी, N मिनट पहले…); holding/hovering shows the IST date and time.
- **Who:** Everyone signed in.
- **Status:** `As built`
- **Source:** `notification-format.js` (`formatWhen`).

### B-APP-057 30 days kept
- **Behavior:** Notifications older than 30 days are hidden. About 30 s after start, at most once a day per phone, the person's notifications older than 30 days are deleted (up to 100).
- **Who:** Everyone signed in.
- **Status:** `As built`
- **Source:** `notifications.js` (`cleanupOld`), `RETENTION_DAYS`.

### B-APP-058 One notification per event
- **Behavior:** The same event never notifies a person twice; a repeated event is shown once.
- **Who:** Everyone signed in.
- **Status:** `As built`
- **Source:** `notification-format.js` (`notificationDocId`, `prepareList`).

### B-APP-059 Never for your own changes
- **Behavior:** A change notifies everyone concerned except the person who made it (their other phones get nothing either). Exceptions: a bill-due reminder also goes to the phone's own person, and a push test goes to the sender's phones.
- **Who:** Everyone signed in.
- **Status:** `As built`
- **Source:** `notification-format.js` (`planNotificationDocs`, `billDueDocs`, `testNotificationDocs`), `firestore.rules` (`validNotificationCreate`).

### B-APP-060 Bell errors
- **Behavior:** If the bell's listener fails, the bell gets an error mark and one toast: "🔔 Notifications could not load — check internet", or "🔔 No permission to read notifications", or "🔔 Notifications need a database index — tell the owner". An inbox page that fails to load shows the same toast.
- **Who:** Everyone signed in.
- **Status:** `As built`
- **Source:** `notifications.js` (`notificationErrorMessage`).

## Notifications: kinds and wording

### B-APP-061 Rate change
- **Behavior:** "{item}: {Purchase/Retail/Wholesale} rate 40 → 45" (Hindi item name and खरीद/फुटकर/थोक रेट in Hindi), old value = the value when editing started. Goes to the owners and to the managers and members with Aadhat on who see that kind's rates (Roles & access › Rates they can see; by default members see retail only), never the changer.
- **Who:** Sent by owners/managers (who edit items; members can't).
- **Status:** `Decided` (D-101 recipients); the text `As built`
- **Source:** `notification-format.js` (`describeNotification`, `createRateEditTracker`), `docs/notifications.md`.

### B-APP-062 Item added or edited
- **Behavior:** "New item added: {item}" or "Item updated: {item} (name, Hindi name, notes)". To owners only.
- **Who:** Owners receive.
- **Status:** `As built`
- **Source:** `notification-format.js`.

### B-APP-063 Cash opened / closed
- **Behavior:** "Cash opened by {name} · ₹X opening"; "Cash closed by {name} · counted ₹X" with "· short ₹Y" or "· extra ₹Y" when not zero. To the owners and the managers with Aadhat on, never the person who did it; a member's phone sends it too (it reads the team list, D-101). Not when a phone joins an already open day; auto-closed past days don't notify.
- **Who:** Owners and managers receive; anyone may send.
- **Status:** `Decided` (D-101 recipients); otherwise `As built`
- **Source:** #550, `notification-format.js`, `cashEventId`.

### B-APP-064 Bills due (recurring)
- **Behavior:** "Electricity (shop) due in 3 days · ₹3,700", "… due tomorrow", "… due today", "… overdue · ₹3,700" (no amount when unknown). Once per bill, period and stage (soon / overdue), written by the first phone that loads the bills; goes to owners and managers who see Recurring bills, the writer included. Tap opens Recurring bills at that bill.
- **Who:** Owners and managers with Recurring bills.
- **Status:** `Decided` (D-036, RB-13)
- **Source:** #607, `notification-format.js` (`billDueText`, `billDueDocs`).

### B-APP-065 Role changed
- **Behavior:** When an owner demotes another owner: "{name} changed your role to Manager" / Member ("Me ने आपकी भूमिका बदलकर मैनेजर कर दी"). Always shown, cannot be switched off.
- **Who:** The demoted person.
- **Status:** `As built`
- **Source:** `notification-format.js`, `ALWAYS_ON_KINDS`, `docs/role-permissions.md`.

### B-APP-066 Test and unknown kinds
- **Behavior:** A test reads "Test notification: it reached this phone." Any other or future kind shows its own message (English + Hindi) or "New update" / "नई सूचना".
- **Who:** Everyone signed in.
- **Status:** `As built`
- **Source:** `notification-format.js`.

### B-APP-137 Big bill
- **Behavior:** When a purchase, retail or wholesale bill is saved at or above the owner's Big bill amount (B-APP-138), new or by an edit that takes it from under the amount to at or above it, the owners and the managers with Aadhat on who see that kind's rates (D-101) get "Big bill: {bill no.} · {first name or Walk-in} · ₹{total}" (Hindi "बड़ा बिल: … · सीधा ग्राहक · ₹…"), never the person who saved it. Only the party's first name, and never a word with 3 or more digits or an @. Once per bill: a later edit, a second phone or a re-crossing after a delete and restore never notifies again; an edit that makes the bill smaller doesn't check. The phone that saves reads the shop's amount again at that save, so a changed amount applies to the next bill on every phone (offline: the value read at start-up). Each owner and manager has their own **Big bills** switch under "Updates from others" (on by default, D-101). Tap (bell, phone or push) opens that bill; the Android app before rc27 only opens the app.
- **Who:** Sent by anyone who saves a bill (a member's phone too, D-101); owners and managers receive.
- **Status:** `Decided` (D-087 / #662; recipients and the switch D-101)
- **Source:** #662, `www/js/utils/big-bill.js` (`crossesBigBill`, `bigBillDocs`, `bigBillText`, `partyFirstName`), `firebase/repos/notifications.js`, `repos/bill-save.js`, `repos/bill-edit.js`, `push-sender/Core.js`, `firestore.rules` (`cashNoteOk`), `docs/notifications.md`.

## Notifications: owner alerts and the data limit

### B-APP-067 People waiting to join
See B-ACC-040.

### B-APP-068 Dues written off by others
See B-INS-079.

### B-APP-069 Rent rows in the bell
- **Behavior:** Rentals roles see rent due (and lease reminders) as bell rows as of when Rentals last worked them out; tap opens Rentals › Rent (or Tenants).
- **Who:** Rentals roles.
- **Status:** `As built`
- **Source:** `notifications.js` (`rentRowsHtml`), `utils/reminders.js`.

### B-APP-070 Phone-worked rows: seen
- **Behavior:** Rows worked out on the phone count in the badge until the inbox is opened (or Mark all read); they are then remembered as seen per person on this phone.
- **Who:** Everyone signed in.
- **Status:** `As built`
- **Source:** `notifications.js` (`unseenRentCount`, `markRentSeen`).

### B-APP-071 Data limit: one bell row a day
- **Behavior:** When this phone meets the Firestore daily limit, the owner's and managers' bell lists one row "Data limit reached today" (आज की डेटा सीमा पूरी हो गई), "Saving works; lists may be out of date until 1:30 pm" ("… until tomorrow" when it lasts to midnight). One alert a day: a second limit the same day adds no badge. No banner, toast or phone notification. Tapping it only closes the sheet. It clears by itself at the quota reset (13:30 IST winter, 12:30 summer) or at midnight, whichever is first.
- **Who:** Owner and managers; members see nothing.
- **Status:** `Decided` (D-071)
- **Source:** #644, `notifications.js` (`quotaItems`), `utils/quota-guard.js` (`recordQuotaAlert`, `quotaAlertUntil`).

## Quota and the daily read limit

### B-APP-072 Past the limit the app keeps working
See B-ACC-018.

### B-APP-073 Writes past the limit
- **Behavior:** Saving keeps working past the limit: writes stay queued on the phone. A failed action caused by the limit says "The app's daily limit is used up. Try again later or tomorrow."
- **Who:** Everyone.
- **Status:** `Decided` (D-071 "Saving works")
- **Source:** `utils/friendly-error.js`, `quota-guard.js`.

### B-APP-074 Background reads stop
- **Behavior:** After the daily limit was hit, after about 10,000 data reads in one session, or while the owner's "pause background reads" switch is on, the app stops its optional background work for the rest of the session: fixing old bills' times, rate-trends updates, the daily salaries and bills-due refresh, and Ask's big reports. Nothing on screen says so; pages and saving work as usual.
- **Who:** Everyone.
- **Status:** `Decided` (D-016)
- **Source:** #159, `quota-guard.js` (`SESSION_READ_CAP`, `HEAVY_SESSION_READS`, `backgroundAllowed`), `docs/read-budget.md`.

### B-APP-075 Read meter
- **Behavior:** Diagnostics shows "Data reads this session" by source (an estimate of billed reads; cached answers and the phone's own writes are free).
- **Who:** Who can open Diagnostics.
- **Status:** `As built`
- **Source:** `firebase/firestore-meter.js`, `quota-guard.js` (`createReadCounter`).

## Phone notifications: Settings

### B-APP-076 Where the settings live
- **Behavior:** Settings › **Notifications**, its own row right after Appearance and Bottom bar, for everyone (the kinds inside follow the role; B-ACC-126). It was a card in Help & about; old links to it open the new page (B-ACC-130). All choices are for this phone only. Help sits behind ⓘ: the one beside the page title is the platform note (B-APP-082), and each group's ⓘ its hint ("In the bell and on the phone. Switched off: still listed in the bell, without a pop-up or count. Role changes always come."; Reminders: "Udhaar summary, rent due and backup check come at this time.").
- **Who:** Everyone signed in.
- **Status:** `Decided` (D-088 / #663)
- **Source:** #663, `www/templates/settings.html` (`settingsNotifications`, `notifSettingsCard`), `www/js/modules/phone-notify.js` (`renderSettings`), `www/js/utils/settings-sections.js`.

### B-APP-077 Phone notifications switch
- **Behavior:** **Phone notifications** (फ़ोन पर सूचनाएं) is the master switch. It is shown only where the phone/browser can show notifications. Unset, it is **on** on every phone and browser once the phone allows notifications (B-APP-136); an off chosen on this phone is kept. Switching it on asks the phone's permission; allowed: toast "Phone notifications on" (Android) or "Notifications on (while the app is open)" (browser).
- **Who:** Everyone signed in.
- **Status:** `Decided` (D-088 / #663 on by default)
- **Source:** #518, #663, `phone-notify.js` (`setOn`, `prefs`), `utils/phone-reminders.js` (`notifyPrefs`), `phone-notify.test.js`.

### B-APP-078 Permission asked only on a tap
- **Status:** Removed (D-088 / #663)
- Replaced by B-APP-136: the phone is now asked once by itself at the first start after sign-in.

### B-APP-079 Updates from others switches
- **Behavior:** **Updates from others** (दूसरों के बदलाव): **Rate changes** (everyone), **Item edits** (owner), **Cash opened**, **Cash closed**, **Bills due**, **Big bills** (owner and managers). On by default (a kind never switched, a new kind too, is on). Each decides that kind's toast, badge and phone notification; a switched-off kind is still listed in the inbox (marked read when it opens) but doesn't pop up, count or reach the status bar. They work even with Phone notifications off. Role changes always come. A kind the role can't get is not shown.
- **Who:** Per role as listed.
- **Status:** `Decided` (D-036 for Bills due; D-101 for Big bills; the other kinds #550; on by default D-088 / #663)
- **Source:** #550, #663, `notification-format.js` (`updateKindsFor`, `wantsUpdate`), `phone-notify.js` (`setUpdate`).

### B-APP-138 Big bill setting
- **Behavior:** Below the Updates from others switches, for the owner only: "Big bill at or above ₹[50000]" (बड़ा बिल, इतने या ज़्यादा का) with an ⓘ ("A purchase, retail or wholesale bill saved at or above this amount, for the whole shop: the owners and the managers who see that kind's rates get a notification, not the person who made the bill. Once per bill. Each person can switch Big bills off for themselves.") and its switch, **on** by default at ₹50,000. The "Big bill: managers too" switch is gone (D-101): managers who see that kind's rates always get it and have their own Big bills switch. Whole rupees, ₹1,000 or more (up to ₹10,00,00,000); anything else gives the toast "Enter whole rupees, ₹1,000 or more." and keeps the old amount. The amount is greyed while the switch is off. It is one setting for the whole shop, not this phone: a change saves for everyone ("Settings saved for everyone"; when the save fails "Not saved for everyone — check the internet and try again" and the old value comes back) and applies to the next bill. Others don't see it.
- **Who:** Owner.
- **Status:** `Decided` (D-087 / #662; "managers too" removed D-101)
- **Source:** #662, `www/templates/settings.html` (`bigBillSetting`), `www/js/ui/big-bill-setting.js`, `www/js/modules/settings.js` (`saveBigBill`), `utils/big-bill.js` (`BIG_BILL_DEFAULT`, `BIG_BILL_MIN`, `parseBigBillAmount`).

### B-APP-080 Reminder switches
- **Behavior:** **Reminders** (only where phone notifications work): **To do reminders** (everyone), **Dues summary** (बकाया का सार; owner and managers), **Rent due** (Rentals roles), **Backup check** (owner). On by default (unset = on); greyed while Phone notifications is off. A kind the person can't see in the app is not offered.
- **Who:** Per role as listed.
- **Status:** `Decided` (D-088 / #663 on by default)
- **Source:** #663, `phone-reminders.js` (`allowedTypes`, `notifyPrefs`), `phone-notify.js` (`setType`).

### B-APP-081 Daily summary time
- **Behavior:** **Daily summary time**, default 9:30 am, is when Dues summary, Rent due and Backup check come. It is a row in the Reminders list, its hint behind the Reminders ⓘ. Shown only when one of those is offered; greyed while Phone notifications is off.
- **Who:** Owner, managers, Rentals roles.
- **Status:** `Decided` (D-088 / #663 its row and ⓘ); the 9:30 default `As built`
- **Source:** #663, `phone-reminders.js` (`DEFAULT_SUMMARY_TIME`), `phone-notify.js` (`setTime`).

### B-APP-082 Platform note
- **Behavior:** Behind the ⓘ beside the Notifications title (shown only where notifications work), by platform: Android with push "Bell updates come even when the app is closed. Reminders come at their time (Android may bring them a few minutes late). A To do without a time comes at 9:00 am."; Android without push "Bell updates come while the app is in the background. …"; browser with push "Bell updates come even when the browser is closed. Reminders at their time with the app closed need the Android app."; browser without push "In the browser, notifications come only while the app is open (also in another tab or in the background). …"
- **Who:** Everyone signed in.
- **Status:** `Decided` (D-088 / #663 behind ⓘ); the wording `As built`
- **Source:** #663, `phone-notify.js` (`renderSettings`: `notifPlatformTip`), `ui.notify.note_*`.

### B-APP-083 Send test notification (members)
- **Behavior:** People without the test panel get one button **Send test notification**. It shows "Test: notifications work on this phone." now; in the Android app a second "Test (10 seconds later): this one also comes with the app closed." comes 10 s later. Toasts: "Sent. Close the app or lock the phone: another one comes in about 10 seconds." (Android) / "Sent. Look in the notification area." (browser); "Notifications aren't available on this device."; "The test notification couldn't be shown."
- **Who:** Members (and anyone without the test panel).
- **Status:** `As built`
- **Source:** #518, `phone-notify.js` (`sendTest`).

### B-APP-136 Permission asked once at the first start
- **Behavior:** The first time the app starts after sign-in on a phone where the person never switched Phone notifications on or off and the phone hasn't answered yet, the phone asks to allow notifications once by itself (the app goes on starting meanwhile). It is remembered on this phone and never asked again by itself; the Android app needs rc27 or later for this. Allowed: the phone registers for push at once (B-APP-095), reminders are scheduled and the switch shows on. After that the permission is asked only when Phone notifications is switched on or a test is sent. Refused (now or later): the switch shows off with an ⓘ beside it saying where to allow them (Android: phone settings › Apps › this app › Notifications; browser: the site settings by the lock), and nothing asks again by itself; switching it on then gives the toast "Notifications are blocked. Allow them for this app in the phone's settings, then try again."
- **Who:** Everyone signed in.
- **Status:** `Decided` (D-088 / #663)
- **Source:** #518, #663, `phone-notify.js` (`askOnce`, `askNotifyPermission`, `setOn`; `asked` in `happa.notify`), `ui.notify.denied_app`, `ui.notify.denied_web`, `phone-notify.test.js`.

## Phone notifications: what comes when

### B-APP-084 Bell update in the status bar
- **Behavior:** A new bell item whose kind is on shows a phone notification only when the app is not on screen (on screen: toast + badge only). Title "Bahi", body the bell text "— who"; each one is its own notification, so they stack and swiping one away leaves the others; more than 5 at once: the newest 4 and one "Bahi: N more" (Hindi "Bahi: N और") for the rest. Each opens its own page (B-APP-091). Reading one in the bell (inbox opened, row tapped) takes it off the status bar; Mark all read takes them all off: every bell notification still in the status bar, also ones older than the inbox page the phone loaded and their pushes (Android: the delivered list; a browser: the service worker's list); reminders and test notifications stay. Needs Phone notifications on. In the Android app, once this phone is registered for push, the app no longer shows its own bell notification: the push does, so one change never gives two.
- **Who:** Everyone signed in.
- **Status:** `Decided` (D-111 stacking); otherwise `As built`
- **Source:** #518, #552, `phone-notify.js` (`bell`, `clearDelivered`), `utils/phone-reminders.js` (`bellNotifyId`, `bellTag`, `isBellDelivered`), `push-notify.js` (`handlesBell`); the whole tray on Mark all read: parity review (16 Dec 2026).

### B-APP-085 To do reminders
- **Behavior:** Each open To do with a future date comes at its time, or 9:00 am without a time; title "To do", body "title · party"; at most 50, soonest first. Done or cancelled ones never fire.
- **Who:** Everyone with To do reminders on.
- **Status:** `As built`
- **Source:** `phone-reminders.js` (`planReminders`).

### B-APP-086 Dues summary
- **Behavior:** At the summary time, when there is something to collect: "Dues to collect" — "₹X to collect" or "₹X to collect, N overdue" (N customers with a bill older than 30 days). Retail dues when the person can open Dues; wholesale dues when they can open Wholesale. Amounts as of the last time the app was open. Nothing when ₹0.
- **Who:** Owner and managers.
- **Status:** `Decided` (D-018 for overdue)
- **Source:** `phone-reminders.js` (`udhaarSummary`, `planReminders`), `phone-notify.js` (`plan`).

### B-APP-087 Rent due reminder
- **Behavior:** On each rent due day still to come this month, at the summary time: "Rent due" — "₹X due from N units" (at most 5 days). Needs the Rent page opened this month on this phone.
- **Who:** Rentals roles.
- **Status:** `As built`
- **Source:** `phone-reminders.js` (`planReminders`).

### B-APP-088 Backup check reminder
- **Behavior:** 30 days after the last backup check on this phone (at once if never), at the summary time: "Check a backup" — "Check a backup file every 30 days. It's time for the next one."
- **Who:** Owner.
- **Status:** `As built` (REM-3)
- **Source:** `phone-reminders.js` (`BACKUP_EVERY_DAYS`).

### B-APP-089 Reminders with the app closed
- **Behavior:** In the Android app reminders are scheduled with the phone's alarms, so they come with the app closed or after a restart; Android may bring them a few minutes late (no exact-alarm permission). In a browser they come only while the app is open (a toast on screen, a notification otherwise), for the next 24 hours.
- **Who:** Everyone with reminders.
- **Status:** `As built`
- **Source:** `phone-notify.js` (`apply`, `webTimersFor`), `phone-reminders.js` (`webTimers`).

### B-APP-090 When reminders are planned again
- **Behavior:** The plan is redone 8 s after sign-in, when the app goes to the background or comes back, and on a change of To dos, dues, Today, History, language or any setting. When the plan changed, every scheduled reminder is cancelled and the new plan scheduled, so a moved or finished reminder never fires. Sign-out cancels them all.
- **Who:** Everyone signed in.
- **Status:** `As built`
- **Source:** `phone-notify.js` (`start`, `reschedule`, `stop`).

### B-APP-091 Tapping a phone notification
- **Behavior:** Opens the app on: the bell (bell updates), Today › Cash (a single cash opened/closed), Recurring bills at that bill (a single bill due), that bill (a single big bill, B-APP-137), Today with Reminders open (To do), Outstanding retail (Dues summary), Rentals › Rent (Rent due), the backup check (Backup check). From a cold start it goes there once signed in. In a browser the open tab is focused, else `/?notify=<page>` opens.
- **Who:** Everyone signed in.
- **Status:** `As built`; the big bill tap `Decided` (D-087 / #662)
- **Source:** #662, `phone-notify.js` (`route`), `www/service-worker.js` (`notificationclick`).

### B-APP-092 Android notification look
- **Behavior:** Two channels, "Bahi" (bell updates, tests) and "Reminders" ("To do, dues, rent and backup reminders"), both high importance; small icon the Bahi mark in white.
- **Who:** Android app users.
- **Status:** `As built`
- **Source:** `phone-notify.js` (`start`), `docs/notifications.md`.

## Push while the app is closed

### B-APP-093 Bell updates reach a closed app
- **Behavior:** Bell updates reach an Android phone with the app swiped away or after a restart, and a browser with no Bahi tab (when the project has a browser push key). The writing phone triggers the push at once; a phone that wrote offline is covered by a sweep every 5 minutes. Free (Apps Script + FCM).
- **Who:** Everyone with Phone notifications on and that kind on.
- **Status:** `Decided` (D-024, D-016)
- **Source:** #552, #559, `www/js/firebase/push-trigger.js`, `push-sender/`.

### B-APP-094 Who gets a push
- **Behavior:** Each of the recipient's registered phones, only with Phone notifications on and that kind's switch not off (a test needs only Phone notifications). Each comes as its own notification (they stack, D-111); more than 5 at once: the newest 4 and one "Bahi: N more" for the rest. The text is the bell's own words in the phone's language, then "— who". With the app on screen Android shows nothing (toast + badge instead); a browser with a Bahi tab visible shows nothing.
- **Who:** Recipients.
- **Status:** `Decided` (D-024; stacking D-111)
- **Source:** #552, `utils/push-device.js` (`pushDeviceDoc`), `service-worker.js` (`push`), `push-sender/Core.js` (`planSends`, `tagOf`).

### B-APP-095 Push registration of this phone
- **Behavior:** A phone registers for push at sign-in, right after the phone allows notifications at the first start (B-APP-136), when a switch or the language changes, and at least once a week; once a day at start it also looks on the server whether its registration is still there and registers again when it went (the push sender drops a token FCM refused; D-101, one read a day). Switching Phone notifications off unregisters it; signing out unregisters it first (waits at most 3 s), so a shared phone gets nothing for the last person. Needs an APK built with the sender URL (rc19 or later).
- **Who:** Everyone signed in.
- **Status:** `Decided` (D-088 / #663 for the first-start registration; D-101 the daily check); otherwise `As built`
- **Source:** #552, #663, `www/js/modules/push-notify.js` (`sync`, `forget`), `push-device.js` (`PUSH_REFRESH_MS`, `PUSH_CHECK_MS`), `phone-notify.js` (`askOnce` then `syncPush`).

### B-APP-096 No push on test data
- **Behavior:** On localhost and previews (the `dev_` test data) push is off: no registration and no trigger.
- **Who:** Developers / testers.
- **Status:** `As built`
- **Source:** `push-notify.js` (`kind`), `push-trigger.js`.

### B-APP-097 Push tap
- **Behavior:** Tapping a push opens its own page: Recurring bills at that bill for a bill due, that bill for a big bill (the Android app before rc27 just opens the app), Today › Cash for cash opened / closed (D-111), else the bell; "Bahi: N more" opens the bell; also from a cold start.
- **Who:** Recipients.
- **Status:** `As built`; the big bill tap `Decided` (D-087 / #662)
- **Source:** #662, `push-notify.js` (`init`), `push-sender/Core.js` (`routeOf`), `docs/notifications.md`.

## Test notifications panel

### B-APP-098 The panel
- **Behavior:** Settings › Notifications › **Test notifications** (सूचनाओं की जाँच), closed at first: "Try each kind and see whether it arrives. At most 5 tests a minute." Opening it reads the team for the picker and this phone's status (Settings itself reads nothing more). Each button shows its result line under it.
- **Who:** Owner and managers (they don't get the single test button).
- **Status:** `As built`
- **Source:** #565, `www/js/modules/notify-tests.js`.

### B-APP-099 Five tests a minute
- **Behavior:** At most 5 tests a minute per person on this phone; over that: "Failed: at most 5 tests a minute. Try again in N s." The push sender also limits tests (5 a minute per sender): "The push sender skipped it: too many tests this minute."
- **Who:** Owner and managers.
- **Status:** `As built`
- **Source:** `utils/notify-test.js` (`takeTestSlot`, `pushResult`).

### B-APP-100 This phone, now / in 15 s
- **Behavior:** **This phone, now** shows a notification at once ("Shown. Not in the notification area? Check this app's notification settings."). **This phone, in 15 s** schedules one ("Scheduled. Press Home now: it should come in 15 seconds."), text "Test (15 seconds later): it came while the app was in the background." Failures: blocked, unsupported, "the phone didn't show it."
- **Who:** Owner and managers.
- **Status:** `As built`
- **Source:** `notify-tests.js` (`local`).

### B-APP-101 This phone by push, in about 30 s
- **Behavior:** Writes a test for yourself and asks the sender to wait 30 s ("Sent to the push sender. Swipe the app away now: it should arrive in about 30 seconds."). Results: "Pushed: S of T of your phones accepted it.", "The push sender found no phone of yours with Phone notifications on.", "Sent. The push sender's answer couldn't be read; the 5-minute check sends it anyway.", "Already pushed by the 5-minute check." No toast for it on the sending phone. Refused before sending: push not available, Phone notifications off, or "this phone isn't registered for push yet. Switch Phone notifications off and on, then try again."
- **Who:** Owner and managers.
- **Status:** `As built`
- **Source:** `notify-tests.js` (`pushSelf`).

### B-APP-102 Send to other phones
- **Behavior:** **Send to** picks a person or **Everyone on the team** (active owners, managers and members, never yourself, by name; the button is disabled when there is nobody). A test goes into their bell: a toast if their app is open, a phone notification otherwise. Result: "Sent to N people's bells. Push: T phones targeted, S accepted." or "… None of their phones is registered for push, so it shows when their app is open."
- **Who:** Owner and managers.
- **Status:** `As built`
- **Source:** `notify-tests.js` (`others`, `loadPeople`).

### B-APP-103 This phone's status
- **Behavior:** Lines: push registered (with when last updated), missing on the server, not registered, or not available; "Phone notifications: on/off"; "Permission: allowed / blocked / not asked yet / not available"; "Last push seen by the app: …" (or none yet); on Android the battery hint (Apps › Bahi › Battery › Unrestricted). Read at most once a minute, or on **Check again**. A test push arriving with the app open shows the toast "Test push arrived while the app was open."
- **Who:** Owner and managers.
- **Status:** `As built`
- **Source:** `notify-tests.js` (`renderStatus`), `phone-notify.js` (`init`).

## Offline, sync and saving

### B-APP-104 Works offline
- **Behavior:** Bills, sales, expenses, cash and stock changes save on the phone offline and are sent by themselves when the internet is back. Items & rates, settings, profile/people changes and Crew need the internet.
- **Who:** Everyone.
- **Status:** `As built` (#70, #113)
- **Source:** `firebase/core/write-settle.js`, `utils/write-conflict.js`, `workers.js`.

### B-APP-105 Saved on the phone
- **Behavior:** A bill or other change saved offline says "Saved on this phone, will sync" (इस फ़ोन में सेव हो गया, इंटरनेट आने पर सिंक होगा) instead of "Saved". Online, a save waits at most 1.5 s for the server; once the phone has stored it, it is reported saved and keeps syncing.
- **Who:** Everyone.
- **Status:** `As built`
- **Source:** `write-settle.js` (`settleWrite`), `utils/storage-full.js` (`SAVED_ON_PHONE_KEY`).

### B-APP-106 Save not confirmed
- **Behavior:** When the phone can't confirm it stored a bill within 10 s (an expense within 4 s), it is not reported saved: "Saving… not confirmed on this phone yet. Check History before entering this bill again." (expenses: "… Check the expense list before entering it again.").
- **Who:** Everyone.
- **Status:** `As built` (#153)
- **Source:** `write-settle.js` (`LOCAL_STORE_WAIT_MS`, `EXPENSE_STORE_WAIT_MS`).

### B-APP-107 Refused later by the server
- **Behavior:** A change saved on the phone but refused by the server later shows "⚠️ Not saved on the server. {reason}" (the reason in plain words). Not for the daily-limit refusal and not for a bill already saved on another phone (which has its own notice).
- **Who:** Everyone.
- **Status:** `As built`
- **Source:** `write-settle.js` (`settleWrite`).

### B-APP-108 Sync pill
- **Behavior:** A small pill in the header: offline "Offline" or "Offline · data as of {time}" (time of day; with the day when not today); offline with changes waiting "N not sent · Offline"; online with changes waiting "N not sent" ("1 not sent"), shown only after a change stayed unsent 1.5 s, and "N not sent · Can't reach server" (सर्वर नहीं मिल रहा) once the app had to reconnect (B-APP-139); when the last one is sent and the SDK confirms nothing is queued, "Synced" for 2.5 s, then nothing. It never reads from the server.
- **Who:** Everyone signed in.
- **Status:** `As built` (#70, U-04, D-134)
- **Source:** #508, `www/js/ui/sync-status.js` (`syncStatusText`, `render`, `recheckOnline`, `setStuck`).

### B-APP-109 Updating… and Not updated since
- **Behavior:** While the figures on screen come only from the phone's copy, the pill says "Updating…" and pages mark figures "updating…"; after 15 s online without the server answering it becomes "Not updated since {time}" (when every figure was last confirmed) or "Not updated yet".
- **Who:** Everyone signed in.
- **Status:** `As built` (#59)
- **Source:** `sync-status.js` (`setFreshness`, `NOT_UPDATED_AFTER_MS`).

### B-APP-110 Sync sheet
- **Behavior:** Tapping the pill when changes wait (or offline) opens **Waiting to be sent** · N not sent: one line per change (Purchase bill, Sale bill, Wholesale bill, Expense, Cash drawer, Other change) with "#no · party · ₹amount" when the phone holds it, then "These are saved on this phone and are sent by themselves when the internet is on. Don't log out or clear the app's data until they are sent."; or "Nothing is waiting. Everything is sent." Then "Internet: on/off", "Last sent to the server: {time}", "Data on this phone as of {time}", and **Close**. While the pill says Can't reach server, the sheet first says "The internet is on, but these are not reaching the server. Tap Reconnect: …" and has **Reconnect** (फिर से जोड़ें) beside Close (B-APP-139). No reads.
- **Who:** Everyone signed in.
- **Status:** `As built` (U-04)
- **Source:** #508, `www/js/ui/sync-sheet.js`; Reconnect D-134.

### B-APP-139 Sending again without closing the app
- **Behavior:** While changes wait, the phone is online and none reached the server for 30 s, the app refreshes the sign-in token and reconnects (Firestore's network off and on), then again 2 and 4 minutes later and every 5 minutes after that. The pill then says "N not sent · Can't reach server" and the sync sheet has **Reconnect** (a reconnect now; after two that didn't help, the app starts again). Still stuck after 3 minutes and two reconnects, the app starts again by itself the next time it comes back to the front, when no bill is being entered and no save is running, at most once in 2 hours (a phone online without real internet would restart on every return); the waiting changes stay on the phone and are sent first. When the connection code failed inside (its internal error seen), it starts again at once under the same conditions, even with nothing waiting. Never without the phone's store of waiting changes (Firestore offline storage off): then only reconnects. While today's data limit is reached (D-071) nothing is repaired and the pill does not say Can't reach server; the checks start again after the reset. It checks when the app comes back, when the internet comes back and every 10 s while changes wait; a missed "online" event no longer leaves "Offline" on the pill. A transaction that hits a sign-in error fails at once as "no connection" (the bill is saved on the phone) instead of never answering. Each reconnect and restart is counted in Diagnostics › Status (**Sync repairs**) and reported once in Diagnostics › Errors (counts and codes only). No reads of its own.
- **Who:** Everyone signed in.
- **Status:** `As built` (D-134)
- **Source:** `www/js/services/sync-heal.js`, `www/js/firebase/core/network.js`, `firestore-meter.js` (`guardTransactionError`), `main.js`.

### B-APP-111 Row chips
- **Behavior:** Rows this phone saved show "Not sent yet" until the server has them, then "Saved" for the rest of the session (up to 500 rows remembered). Used on cash days and withdrawals.
- **Who:** Everyone signed in.
- **Status:** `As built` (#70)
- **Source:** #299, `sync-status.js` (`syncChipHtml`, `fillSyncChips`).

### B-APP-112 Log out with changes not sent
- **Behavior:** Log out (and Switch user) first checks for unsent changes (waits up to 1.5 s). None: the normal "Log out on this phone?" confirm. Some: "N changes not sent yet" (or "Some changes are not sent yet"), "Connect to the internet and wait until they are sent. If you log out now, they stay on this phone and are sent only when you sign in on this phone again." with Cancel, **Log out anyway** and **Wait and sync** (waits up to 60 s: "Everything is sent" or "Still not sent. Check the internet and try again."; offline: "No internet. Turn on the internet, then tap Wait and sync again."). Log out anyway asks once more and is recorded in the audit log.
- **Who:** Everyone signed in.
- **Status:** `As built` (U-03)
- **Source:** #508, `www/js/auth/authentication.js` (`confirmLogoutWithUnsent`).

### B-APP-113 Changed on another phone
- **Behavior:** An item or a settings section saved over a newer version from another phone is refused: "Changed on another phone meanwhile, so nothing was saved. Open it again to see the latest, then redo your change." Item, settings and people changes offline: "This change needs the internet. Connect and try again."
- **Who:** Whoever edits items, settings or people.
- **Status:** `As built` (#113)
- **Source:** `utils/write-conflict.js`, `firebase/repos/items.js`, `firebase/repos/settings.js`, `firebase/repos/user-profiles.js`.

### B-APP-114 Same bill on two phones
- **Behavior:** Offline bill numbers are per phone (`{prefix}{YYYYMMDD}-{device}-{seq}`). A bill saved on another phone under the same id: "Bill {number} was also saved on another phone under the same id. Check it in History." Duplicate bill numbers: "⚠️ Same bill number used twice: {numbers} — check History".
- **Who:** Everyone billing.
- **Status:** `Decided` (D-021)
- **Source:** `msg.sync.bill_saved_on_two_phones`, `msg.sync.same_bill_number_used_twice`.

### B-APP-115 Last saved strip
See B-BILL-068.

### B-APP-116 Undo bar
- **Behavior:** Removing a bill line, a weight, a draft or the whole bill shows "Removed Wheat 151 kg · Undo" (वापस लाएँ) for about 6 s. Undo puts it back. One bar at a time: a new removal replaces it and the earlier removal stays. Saving, clearing or switching the bill hides it; an Undo does nothing once its form holds another bill.
- **Who:** Everyone billing.
- **Status:** `As built` (U-06)
- **Source:** #514, `www/js/ui/undo-bar.js`.

### B-APP-117 Start-up screen
See B-ACC-001.

## Wrong phone clock

### B-APP-118 Clock check at start-up
- **Behavior:** About 10 s after the first screen the phone's clock is compared with the server's (one sign-in token refresh, no data read), at most once a day; a clock found wrong is checked again at every start. Offline nothing is kept and it tries again next start.
- **Who:** Everyone signed in.
- **Status:** `As built` (#115)
- **Source:** #286, `www/js/ui/clock-banner.js` (`startClockCheck`), `utils/clock-skew.js` (`dailyClockSkew`).

### B-APP-119 Clock banner
- **Behavior:** When the clock is off by 9 minutes or more, a red banner: "This phone's clock is about N min behind (ahead). Set the date and time to automatic in Android settings, or bills get the wrong time and payments are refused." (N whole minutes, at least 1) with **Check again** and ×. Check again: right now → banner goes and toast "The phone's clock is right now."; offline → "Couldn't check the clock: no internet."
- **Who:** Everyone signed in.
- **Status:** `As built` (#115)
- **Source:** `clock-banner.js` (`renderClockBanner`), `clock-skew.js` (`CLOCK_WRONG_MS`).

### B-APP-120 A save refused for the clock
- **Behavior:** Payments and write-offs carry the phone's time and the server refuses them 10 minutes or more off. When a save is refused and the clock is wrong: "Your phone's time is wrong. Fix the date and time, then save again." (payments: "… Fix the date and time to record payments."). Such refusals are not counted as misuse.
- **Who:** Everyone.
- **Status:** `As built` (#184)
- **Source:** `clock-skew.js` (`refusedForClock`), `billing.js`, `history.js`, `outstanding.js`, `miscellaneous.js`.

## Storage full and error messages

### B-APP-121 Storage full
- **Behavior:** When the phone refuses to store a save for lack of space (browser storage or the offline copy), the save is not reported as saved: "Save failed — storage full. Free some space on this phone and try again." Small settings that can't be stored are skipped quietly.
- **Who:** Everyone.
- **Status:** `As built` (#153)
- **Source:** `utils/storage-full.js` (`isStorageFullError`, `saveFailedText`, `safeSetItem`).

### B-APP-122 Friendly error sentences
- **Behavior:** A failed action shows one plain, translated next step instead of the server's text: no access "You don't have access to this. Ask the owner."; signed out "You were logged out. Log in again and retry."; network "Check the internet and try again."; daily limit "The app's daily limit is used up. Try again later or tomorrow."; gone "It is no longer there. Refresh the page and check."; already saved "This was already saved. Check the list before adding it again."; precondition "Close and reopen the app, then try again."; else "Something went wrong. Try again; if it keeps happening, tell the owner." Storage full and changed-elsewhere use their own messages. The raw text goes to Diagnostics.
- **Who:** Everyone.
- **Status:** `As built` (U-51)
- **Source:** #510, `www/js/utils/friendly-error.js`.

### B-APP-123 Uncaught errors
- **Behavior:** A script error nobody handled shows a toast "An error occurred: {message}" (the raw message) and is logged to telemetry; an unhandled promise failure is only logged (no toast).
- **Who:** Everyone.
- **Status:** `As built`
- **Source:** `www/js/main.js` (global `error` / `unhandledrejection` handlers).

## App updates

### B-APP-124 What's new on first open of a version
- **Behavior:** About 0.8 s after the app is ready, the first time a version runs and it has notes, a **What's new** sheet (क्या नया है) shows "Version X" and the notes in the app language (the other language with a note when missing), with **OK** (ठीक है). OK marks the version seen; it doesn't show again for that version. It follows a language change while open.
- **Who:** Everyone.
- **Status:** `As built`
- **Source:** `www/js/modules/app-updates.js` (`maybeShowWhatsNew`, `renderWhatsNew`), `utils/release-info.js` (`whatsNewToShow`, `whatsNewContent`).

### B-APP-125 Settings › Updates
- **Behavior:** Settings › **Updates** (its own row for everyone; it was App updates in Help & about, B-ACC-131) holds only the app's updates: **Version** (the APK's own version in the app, e.g. "1.0.0-rc26 (856)"; the web version in the browser), **Web** (the web build, e.g. "20261210z"; "-" when unknown), the update offer line when one is offered, and buttons **What's new** (the running version's notes, else the latest; "Could not load release notes"), **Get the latest app ›** (opens the download page), **Share on WhatsApp**, **Share app** (only where the phone can share). The ⓘ beside the title: "The web app updates itself when it opens. The phone app: Get the latest app opens the download page. Share sends the link and the latest changes."
- **Who:** Everyone signed in.
- **Status:** `Decided` (D-088 / #663)
- **Source:** #663, `app-updates.js` (`renderSettings`), `www/templates/settings.html` (`settingsUpdates`, `appUpdatesCard`), `settings-sections.test.js`.

### B-APP-126 Share the app
- **Behavior:** The share text: "Bahi app vX", "What's new:" with "• note" lines, then "Download the app:" and the download page link, in the app language. Share app uses the phone's share sheet; if it isn't there, WhatsApp. A failed share: "Share failed".
- **Who:** Everyone signed in.
- **Status:** `As built`
- **Source:** `release-info.js` (`buildShareMessage`), `app-updates.js` (`shareNative`).

### B-APP-127 Android update card
- **Behavior:** In the Android app only, the latest release is checked on GitHub at most every 12 hours. When it is newer than the installed APK (a final release ranks above its rcs), a card at the top of Today (never on Billing) says "Update available: v{version}" (नया वर्ज़न … उपलब्ध है) with **Download** (opens the download page), **Later** (hides it for 24 hours) and × (skips this version). Settings › Updates shows the offer too.
- **Who:** Android app users.
- **Status:** `Decided` (D-003: updates reach phones via the in-app card; placement off Billing U-39; the offer in Settings › Updates D-088 / #663)
- **Source:** #509, #663, `app-updates.js` (`checkForAndroidUpdate`, `renderUpdateBanner`), `release-info.js` (`updateToOffer`, `UPDATE_CHECK_INTERVAL_MS`).

### B-APP-128 Outdated app is blocked
See B-ACC-002.

### B-APP-129 Web app updates itself
- **Behavior:** In the browser and installed web app, a new version is looked for each time the app comes back on screen; when it is installed it takes over at once and the page reloads by itself with the new code. Pages and changelog are fetched network-first, with the cached copy offline.
- **Who:** Web users.
- **Status:** `As built`
- **Source:** `www/js/boot/sw-register.js`, `www/service-worker.js` (`install` skipWaiting, `fetch`).

## Install and the Android app

### B-APP-130 Install app card
- **Behavior:** Settings › Help & about › **Install app**: in a browser that offers installing, a button **Install app on this device** (it opens the browser's prompt once); otherwise the hint "Chrome/Edge: address bar → Install icon. iPhone/iPad Safari: Share → Add to Home Screen." Hidden in the Android app and in an installed app.
- **Who:** Web users.
- **Status:** `As built`
- **Source:** `www/js/services/install-prompt.js`, `www/js/boot/capture-install-prompt.js`.

### B-APP-131 Android app source
- **Behavior:** The Android app is a signed APK (`bahi.apk`) from tagged GitHub releases (rc tags too, published as latest), not a store. The download page links the latest APK.
- **Who:** Android users.
- **Status:** `Decided` (D-003)
- **Source:** #384, `android-release.yml`.

### B-APP-132 Download page language and version
- **Behavior:** `/download` opens in the saved app language, else Hindi when the browser is Hindi, else English; English / हिंदी buttons switch and remember it. It shows the latest version from the published release tag (e.g. v1.0.0-rc26), and "What's new" notes from the changelog (the other language when missing; hidden when none).
- **Who:** Anyone.
- **Status:** `As built`
- **Source:** #509, `www/js/boot/download-lang.js`, `www/js/boot/download-page.js`.

### B-APP-133 Download page build date
- **Behavior:** Next to the version the page shows the day the offered APK was built, from the APK file's upload time in India time, as "(15 Nov 2026)" (Hindi month names in Hindi); the release's first publish date only when no APK time is known.
- **Who:** Anyone.
- **Status:** `As built`
- **Source:** #652, `download-page.js` (`buildDay`, `showDay`).

### B-APP-134 Download page install steps
- **Behavior:** "How to install (Android 11 and newer)" in 5 steps: download; open `bahi.apk`; allow "from this source" if asked; Install or Update; Play Protect: More details › Install anyway. It says no uninstall is needed (data kept), and only on "App not installed" to uninstall and install again ("only bills not yet saved on this phone are lost"). "Use on a computer": open the site in Chrome or Edge.
- **Who:** Anyone.
- **Status:** `As built` (U-44)
- **Source:** #509, `www/download.html`.

### B-APP-135 Bahi Dev test app download
- **Behavior:** For the test app (pre-release `dev-latest`), the download page shows the test build's version from the release name and its notes from the release body instead of the changelog.
- **Who:** Testers.
- **Status:** `As built`
- **Source:** #499, `download-page.js`.
