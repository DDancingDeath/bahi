# Crew / Salaries

Part of the [owner guide](../owner-guide.md) (one file per page). Hindi: [workers.hi.md](workers.hi.md). The codes in brackets are spec IDs in [calculations.md](../calculations.md).

Only the owner sees this page (More › Money › Crew); managers and members never see it
or its data. It is loaded only when opened: nothing is read at start, and each opening reads every
member once (one read per member).

The ⓘ at the top of the page says in short what the page is and how pay counts in Money.

**Name (decided 2026-12-04).** The page was called Workers; it is **Crew** in English and **दल** in Hindi, and each
person on it is a **member** (on the page) or a **crew member** (elsewhere: Today, Money, Expenses). Only the
words changed: the route stays `#workers` and the stored names (`workers`, `workerId`, `workerPayId`, the
Salaries expense type) are unchanged. Labour on Today and Money (मज़दूरी, paid to labourers) is a different
thing and keeps its name.

**Members.** Tap **Add member** for each person on monthly pay with a name, the monthly pay in whole rupees and the month
the pay starts from. **Edit** changes the name, the start month or the pay: a new pay counts from the
month you choose, and earlier months keep the old pay (WP-1). **Mark as left** stops the pay after the
last month you choose; what is still owed, or an advance, stays. **Working again** restarts the last
pay from this month.

**Recording pay.** Open a member and tap **Record pay or advance**: the amount, Pay or Advance, the
month's pay it counts towards (this month by default), the date it was given, **Cash** or **Online** (always pick one; nothing is chosen for you) and an optional note. A month can
have several entries (an advance mid-month, a part, the rest); each counts towards its month (WP-2).

**In Money and Today (WP-12).** Each pay or advance is one expense, counted once. **Add a new expense**
(the usual choice) saves an expense with it: Salaries, the member's name, the same amount, date and cash
or online. **Already entered in Expenses**, when you typed it into Expenses yourself: pick that expense
(those within 3 days, the same amount first) and no new expense is added. It then counts in Money ›
Spending (Salaries), in Today's business expenses and paid figures, and, **only when paid in cash**, in
the cash drawer (Expected cash goes down by it). Online pay never changes the drawer or the cash counts.
**Void** takes a wrong entry off together with its expense (voiding the expense in Expenses does the
same; only the owner can void a salary expense). Entries recorded before this have a **Not counted in
Money** mark: they are in no Money figure until you tap **Add to Money figures** on each one. Salary
expenses are listed in Expenses like any other business expense.

**Each month** a member is **Paid**, **Part-paid, ₹X of ₹Y** or **₹Y due** (WP-6). Y is the month's
pay plus anything still owed from earlier months (WP-3), and X what is covered: paid this month plus
any advance carried in (WP-4). What is left carries to the next month (WP-5): "₹X still to pay" when
less was paid, "Advance ₹X carried to next month" when more was paid; that advance pays the next
month's pay first. **Month by month** lists each month's pay, what was paid, the advance used, the
state and the balance carried on; **Payments and advances** lists every entry.

**The cards** for the month shown (‹ › change the month): pay for the month (WP-7), paid out in the month,
the money given in the month whatever month it was for (WP-8), still to pay (WP-9) and advances
carried (WP-10), and how many members are paid, part-paid and due.

**On Today.** A month's pay counts as due from the 1st of that month: from then on, while someone is
still to be paid, Today shows **Salaries due** with the total and how many crew members (WP-11), and
**Open Crew** brings you here.

Saving needs the internet.
