# Dues

Part of the [owner guide](../owner-guide.md) (one file per page). Hindi: [outstanding.hi.md](outstanding.hi.md). The codes in brackets are spec IDs in [calculations.md](../calculations.md).

**Where it is (owner decision, 9 Dec 2026):** More › **Dues** (the first page in More; the tab bar has Items in its place), Today › Reminders (Dues ₹…), Money › Worth (To receive / To pay) and Insights › a party with a due › **Dues ›** (that party's bills).

The page opens with the total owed (O3 or O4) in large figures, the overdue part (O5) under it and a bar split by age: up to 30 days in grey, 31–60 amber, 61–90 orange and 90+ red. Tap an age group under the bar to show only its bills and parties. Then come who to chase first (sales; one closed row "Who to chase first (3)" with the top party and its overdue, the list one tap away, owner 4 Dec 2026; no row when no one is overdue), the parties with their initials, total and age, and the bills. A party's ⋯ › **Statement** opens its Party ledger (ST3: a period, opening and closing balance; Back returns here) when you may open Statements; otherwise it prints the open bills.

**Groups by age (owner decision, 16 Dec 2026).** The **Filters** button in the search row (as on History and Expenses; closed at first) opens **Type** (All / Retail / Wholesale, on Sales when you may see wholesale) and **Age**: **All · Long pending · 1–3 months · Recent · Small**, each with how many people are in it (O7). While a Type or Age other than All is chosen, the button shows how many are on and **Clear filters** puts both back to All. A person's group is the age of their oldest due: **Recent** up to 30 days, **1–3 months** 31 to 90 days, **Long pending** more than 90 days (or a due with no date); a due added on Dues counts from its date. **Small** marks anyone who owes less than ₹500 in all, at any age (a grey **Small** tag on their row), so they are also in one of the other three. Each row has a strip on its left and its "oldest N days" in the group's colour: green, amber or red; the words say the same, so the colour is never the only sign. Tap a chip to show only its people and their bills: the total at the top is that group's, under its name (O8), and the order (Amount / Oldest) and the search work inside it. Tap All for everyone; switching Purchases / Sales (or All / Retail / Wholesale) goes back to All. Purchases (what we owe) have the same groups and colours. The owner, or a manager allowed in Roles & access, changes the 30, 90 and ₹500 in Settings › Aadhat settings › Dues by age.

| On screen | How it is worked out |
|---|---|
| Purchase dues per party (O1) | Sum of the due on that customer's purchases. |
| Sale dues per party (O2) | Sum of the due on that customer's sales. Sales shows **All** (retail and wholesale), **Retail** or **Wholesale** (Filters › Type); in All each bill has a Retail / Wholesale tag. The Wholesale page has no list of its own any more: its **Wholesale dues** link opens this page on Wholesale for that visit only; opened from the tab bar or menu, the page shows the list you last picked here (Sales › All at first). The total on the Sales button follows the All / Retail / Wholesale chip, so it always matches the list. With one wholesale party picked, owners and managers also get **Complete all due** (DUE-ALL). |
| Payables / receivables totals (O3, O4) | Sum over all parties. The All total is the same as "To receive" on Money › Worth. |
| Overdue (> 30 days) (O5) | The part of that total on bills **more than 30 days old** (the 31–60, 61–90 and 90+ groups; a bill with no date counts). One meaning everywhere (OVERDUE, owner decision, 8 Nov 2026): Sales › All is the same ₹ as Insights "owe you … overdue", Purchases as "You owe … overdue" and Today's Pay customers "of which overdue", Retail as Today's Collect udhaar "of which overdue" (Collect wholesale dues follows the Wholesale page's own list). |
| "₹Y overdue" on a party (O6) | That party's part on overdue bills, next to its whole due. "Over 90 days" marks a party whose oldest due is more than 90 days old. |

Recording a payment (DUE-CHECK): cash and online in whole rupees, never more than
the due. Names match with case and extra spaces ignored (PARTY).

A payment is recorded once (DUE-PAY). If the phone gets no answer, it checks the bill and says
whether the payment was recorded; it does not ask to enter it again while it may be saved. The
same amount entered again on that bill is never recorded twice (after 10 minutes the app asks
whether it is another payment). If another phone recorded a
payment on the bill at the same moment, this one is not recorded: the message shows the due now.

**Receive or clear (one sheet, owner decisions 14 and 15 Dec 2026).** Each party row and each bill has one **Receive
or clear** button (**Pay or clear** on Purchases). Both open the same sheet: the person and their total due (or the
bill with its total, what was received and its due) at the top, then two tabs:

- **Record payment** (part or all; Pay wording on Purchases): the amount, **Full ₹X**, all in cash, all online, or part
  cash part online. For a person the amount fills the oldest bills first and each bill's part can be changed
  (DUE-FIFO); for a bill it is that bill's payment, as before (DUE-CHECK).
- **Clear due**: the whole due in one go (the person's listed dues, or the bill), as **Received in cash**, **Received
  online** or, on sales only, **Not received: write off as loss**. The button says what it does: **Clear ₹X**, or a red
  **Write off ₹X**. Purchases have **Paid in cash** / **Paid online** only. Everyone who may record a payment may
  clear a bill or a whole person (owner decision, 16 Dec 2026); the owners are told (below).
  - The write-off takes, for a person, every open due of theirs on the list shown (bills, old-app openings and dues
    added on Dues) at once; for a bill, that bill (DUE-WRITEOFF-ALL). Its reason shows only for it, filled in as "Not
    paid for a long time": change it or leave it (emptied, it is kept). Each due gets its own write-off on its bill:
    the person leaves Dues, their statement keeps each due as written off, and Money counts them under Dues written
    off, a loss that lowers the profit (M5), an old-app opening's too. If they
    cannot all be saved at once (more than 200 dues), the message says how many were written off: do it again for the
    rest.

**The owners hear of every due change (owner decision, 16 Dec 2026).** Whenever someone other than that owner records a payment (part:
"Ravi received ₹2,000 from Ramesh (cash) · ₹500 still due"; or the last of it: "· cleared"; Purchases: "Ravi paid
Ramesh ₹2,000 …"), clears a due or a whole person ("Ravi cleared Ramesh's due ₹1,595 (cash) · 4 dues"), writes off
("Ravi wrote off Ramesh's ₹2,000 as loss"), uses Complete all due, adds, changes or deletes an added due, adjusts an
advance on a purchase bill, edits a bill so its due changes ("due ₹2,500 → ₹2,000") or deletes a bill that had a due,
each owner gets one **Dues changes** notification for that action (a whole person: one, with the total and the
number of dues). A tap opens Dues on that party. A new bill saved with a due is not one (normal billing; Big bill covers
large ones). Each owner can switch Dues changes off in Settings › Notifications.

A due never just disappears: it goes down only by a payment, a write-off or a recorded bill edit, for the owner too
(owner decision, 8 Nov 2026).

**Add a due (＋).** The ＋ at the end of the search row adds a due that has no bill: an advance given to a supplier or a farmer, money someone took from the shop, money the shop owes someone, or a balance carried over. The sheet asks for the **name** (the same box as Billing's Customer: the names on the purchase and sale bills come up as you type, each with what they owe us and what we owe them; 📇 picks a phone contact as on Billing; or type a new one), **They owe us** (chosen at first) or **We owe them**, the **amount** in whole ₹, the **date** (today; an earlier day as for a bill), an optional **note**, and how the money moved: **Cash**, **Online** or **No money moved**.

- They owe us is on Sales (All and Retail) with a **Due added** tag, also for a supplier; We owe them is on Purchases. Its age counts from its date; reminders, the party ledger (with its note) and Receive or clear (Record payment, Clear due, Write off as a loss) work on it as on a bill (DUE-ADD).
- Cash leaves (they owe us) or enters (we owe them) the cash drawer that day; Online leaves or enters the bank. Both count in Today's cash and online and in Money in and out, never as income, an expense or profit; net worth stays the same. No money moved moves no cash and no online: only the due is added, so the dues to receive (they owe us) or to pay (we owe them) go up by it, and net worth with them (DUE-ADD-MONEY).
- **Due added** (or **Change**, next to Receive or clear) opens it to change the amount, the date or the note, or to **Delete** it (no reason asked; not while payments are recorded on it). Who may: as for a bill edit. Each add, change and delete is in the audit log (DUE-ADD-EDIT).
- On the supplier's next purchase bill, **Adjust ₹X advance** settles the bill's due against it (see Billing, DUE-ADJUST).

Added dues are not listed in History (it lists bills); Today › Dues today shows the day's under **Added today**.

**Two names for the same person: Merge into… (owner decision, 16 Dec 2026).** When one person was entered under two names ("Anil Bhaiya Aadhat" and "Anil bhaiya"), the owner or a manager opens the row's ⋯ › **Merge into…**: a list of the other people on the same list (Purchases, or Sales with All / Retail / Wholesale), the names most like this one first and marked **Looks alike**, each with its due, and a search box. Pick the name to keep and confirm, for example "Move 3 bills (₹2,400) from Anil bhaiya to Anil Bhaiya Aadhat?", where ₹2,400 is what Anil bhaiya owes on this list. Every bill and due of A, open or already paid, purchases and sales, dues added on Dues and bills with an advance adjusted, then carries B's exact name, so Dues shows one row with both dues added up, and the statement, reports and the name suggestions on Billing and ＋ Add due know only B (PARTY). Only the name changes: amounts, payments, dates, profit and stock stay as they are, and each bill keeps the change in its history, with the old and new name, the reason "Merged into B", who and when, and in the audit log. Deleted bills keep the old name. It needs the internet; a few bills are saved at a time, so if the internet drops partway the message says how many were moved: do it again and only the rest is moved. The owners get a **Dues changes** notification ("Ravi merged Anil bhaiya into Anil Bhaiya Aadhat (3 bills, ₹2,400)"). Nothing is ever merged by itself.

**Same person?** At the top of the list, the owner and managers see at most one card when two names on it look alike (the same name in Hindi and English or with other spacing, one name inside the other such as "Anil bhaiya" and "Anil Bhaiya Aadhat", or one slip apart such as "vishnu bhaiya" and "Vishun bhaiya"): **Merge** asks which name stays, then the same confirm; **Not the same** hides the pair for good on every phone of the shop.

**History of a person's dues (owner decision, 22 Dec 2026).** Open a person (tap their row) and two tabs show above their bills: **Bills (2)** and **History**. History lists every change to their dues on the list shown, newest first, one line each: when (the time when it was today), what happened with the amount and cash / online, the bill number and who did it (left out when the app did not record a name). The lines read as the owners' Dues changes notifications, without who did it in front (DUE-HIST):

- **Received ₹2,000 from Ramesh (cash) · ₹500 still due**, or **· cleared** when that payment brought the bill to ₹0 (Purchases: **Paid Ramesh ₹2,000 …**);
- **Cleared Ramesh's due ₹1,595 (cash)**: Mark as cleared, Clear due and Complete all due (one line per bill);
- **Wrote off Ramesh's ₹2,000 as loss**, with its reason;
- **Added a due: Ramesh owes ₹3,000** (or **the shop owes …**) with how the money moved and its note; an old-app balance reads **Opening balance**;
- **Adjusted ₹2,000 of Hari's advance on a purchase bill**, with the purchase bill's number on the advance's line;
- **Edited Ramesh's bill R-12: due ₹2,500 → ₹2,000**, **Changed Hari's added due …**, **Deleted Ramesh's bill R-12 with ₹500 due**, and **Merged Anil bhaiya into Anil Bhaiya Aadhat (3 bills)**.

Each line names the person as their row does, whichever spelling one bill has (so does the owners' notification and the Statement). A tap on a line opens that bill (a deleted bill does not open). With a person open, the tabs replace the old "Bills (2)" line above their bills. History is built from the bills already on the phone, with no extra reads. While the bills on the phone don't go back as far as the person's oldest open due, **Load older** at the end loads the older bills, as History's own date filters do. A bill edit and a merge are kept in the bill's own edit history: **Show bill edits (3 bills)** at the end reads those of this person's edited bills once (one read per edit), and only the edits that changed the due (and the merges) become lines.

**Dues activity.** The **Activity** button in the search row (next to Filters, the same style) shows, in place of the people and bills, the same lines for everyone on the list shown (Purchases, or Sales with All / Retail / Wholesale), each with the person's name. Choose **Today**, **This week** (from Monday) or **This month**, and **All**, **Received** (Sales) or **Paid** (Purchases), **Cleared**, **Written off**, **Added**, **Edited** or **New due** (the bills saved in the period that still have a due; only under its own chip). For Received, Paid, Cleared, Written off, Added and New due the head shows how many lines and their total. A tap opens the bill; the person button at the end of a line opens that person on Dues with their History. On Today, the payments of bills not on the phone that the cash drawer recorded are lines too (without a bill to open), so Received and Paid add up to Today's Collected and Paid off; if you may not see wholesale, the day's wholesale money and new wholesale dues show as one line each, without names. A payment made before the bill was later edited says neither "still due" nor "cleared" until its edits are shown. Tap Activity again, or **Close**, for the dues. Everyone who may open Dues sees it.

**Layout.** Search, the parties' order (Amount or Oldest, a compact select), **Filters** and ＋ Add due share one row (owner, 16 Dec 2026: Type and Age behind Filters, as History); there is no separate Sort switch above the parties.
