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

**Members.** Tap **Add member** for each person on monthly pay with a name, the monthly pay in whole rupees and the day
they **started on**: started after the 1st, the first month pays only its days from then (WP-13; a wrong day or pay: delete the member and add them again
while nothing is recorded). Open a member
and tap **⋯** for **Edit** (name, start month or pay: a new pay counts from the month you choose, and earlier months
keep the old pay, WP-1), **Mark as left** (the **last day worked**: that month pays its days up to it, then no pay;
what is still owed, or an advance, stays), **Working again** (the pay before leaving, from the month you choose) and
**Delete member** (only while nothing is recorded, for someone added by mistake). Members who left with nothing owed
either way fold into one closed **Members who left** row. The open member's details sit right under their row.

**Recording pay.** Open a member and tap **Record pay or advance**: the amount (what is still to pay, to start with), Pay or Advance, the
month's pay it counts towards (this month by default), the date it was given, **Cash** or **Online** (Cash to start with: the crew are paid in cash) and an optional note. A month can
have several entries (an advance mid-month, a part, the rest); each counts towards its month (WP-2).

**In Money and Today (WP-12).** Each pay or advance is one expense, counted once. **Add a new expense**
(the usual choice) saves an expense with it: Salaries, the member's name, the same amount, date and cash
or online. **Already entered in Expenses**, when you typed it into Expenses yourself: pick that expense
(those within 3 days, the same amount first) and no new expense is added. It then counts in Money ›
Spending (Salaries), in Today's business expenses and paid figures, and, **only when paid in cash**, in
the cash drawer (Expected cash goes down by it). Online pay never changes the drawer or the cash counts.
**Delete** takes a wrong entry off together with its expense (voiding the expense in Expenses does the
same; only the owner can void a salary expense). Entries recorded before this have a **Not counted in
Money** mark: they are in no Money figure until you tap **Add to Money figures** on each one. Salary
expenses are listed in Expenses like any other business expense; voiding one there updates this page and
Today at once. Crew pay is never Labour (मज़दूरी): it is the Salaries row of Money, not Labour paid.

**Each month** a member is **Paid**, **Part-paid, ₹X of ₹Y** or **₹Y due** (WP-6). Y is the month's
pay plus anything still owed from earlier months (WP-3), and X what is covered: paid this month plus
any advance carried in (WP-4). What is left carries to the next month (WP-5): "₹X still to pay" when
less was paid, "Advance ₹X carried to next month" when more was paid; that advance pays the next
month's pay first. **Month by month** lists each month's pay, what was paid towards it and the state in a word,
with what is left under it; what was paid settles the oldest unpaid month first (WP-14, display only): ₹24,000
paid in Dec for Nov and Dec shows Nov ₹12,000 Paid "in Dec" and Dec ₹12,000 Paid, and anything beyond shows as Advance on the latest month; **Payments and advances** lists every entry. The
state's colour: green paid; amber or red when the oldest unpaid month is over 30 or 90 days old (WP-6). The member's row
and the counts follow the same oldest-first view, so they agree with Month by month.

**Share** sends the month shown as WhatsApp text: the pay, anything owed from before or taken from an advance,
each payment with its date, and what is left or carried on.

**The cards** for the month shown (‹ › change the month): pay for the month (WP-7), paid out in the month,
the money given in the month whatever month it was for (WP-8), still to pay (WP-9) and the advance
(WP-10, ₹0 too, so the four cards stay two by two), and how many members are due, part-paid and paid (only the states there are).

**On Today.** A month's pay counts as due from the 1st of that month: from then on, while someone is
still to be paid, Today shows **Salaries due** with the total and how many crew members (WP-11), and
**Open Crew** brings you here.

Saving needs the internet.

**Layout.** One control row at the top: ‹ month ›, ⓘ and a compact **＋** (Add member). Each member is one line (name, pay a month, the month's state). An open member's line: the name, ⋯ (Share month, Edit, Mark as left, Delete) and **＋** (Record payment). Add, pay, edit and left open in a bottom sheet; Cancel, Esc or a tap outside closes it.
