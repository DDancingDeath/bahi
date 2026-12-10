# Recurring bills

Part of the [owner guide](../owner-guide.md) (one file per page). Hindi: [recurring.hi.md](recurring.hi.md). The codes in brackets are spec IDs in [calculations.md](../calculations.md).

The owner, managers and members see this page (More › Money › Recurring bills, next to
Crew): Settings › Roles & access › **Recurring bills page** is on for managers and members unless the
owner turns it off. Everyone who sees it records payments; only the owner and managers add, edit and stop
bills and enter bill amounts. It is loaded only when opened: nothing is read at start, and each
opening reads every bill once (one read per bill). The ⓘ at the top of the page says in short what the
page is and how payments count in Money.

**Bills.** Add each bill that repeats: a name (Electricity, Water, Shop rent, Internet, Phone, Property
tax …), how often it comes (monthly, every 2, 3 or 6 months, yearly), the day of the month it is due
(1–28), the month the first bill is due, an optional usual amount and an optional note or account /
consumer number. From these the app works out every bill's month and due date (RB-1): electricity every
2 months from January, due on the 10th, is due on 10 Jan, 10 Mar, 10 May and so on. The day is 1–28; for a bill
due at the month's end tick **Last day of the month** under it: each bill is then due on its month's last day
(30 Nov, 31 Dec, 28 Feb, 29 Feb in a leap year). **Edit**, **Stop this bill**, **Start again** and **Delete bill** are under
the ⋯ next to **Record payment**. **Edit** changes the name, due day, usual amount and note; how often it comes
and the first month can be changed only until something is recorded. A new usual amount counts from the bill you
choose in **New usual amount from** (the first bill not due yet, unless you change it); the bills before it keep the
old amount (RB-2). **Stop this bill** ends it after the last month you choose; what is still to pay, or a credit,
stays. A bill already entered for a later month then no longer counts (it asks first). **Start again** brings a
stopped bill back; the bills since then are due again (enter 0 for a month that was skipped). The owner can
**Delete bill** only while nothing is recorded on it (a bill added by mistake).

**Bill amounts.** When a bill comes, tap **Enter bill amount** and enter the amount for its month (RB-2).
Until then the usual amount counts, if you set one; otherwise the bill shows **Amount not entered yet**.
A wrong amount is corrected by entering it again for the same month: the newest one counts. A bill more
than 3 times the last one asks you to check it, and **Yes, it's right** saves it.

**Payments.** Tap **Record payment**: the amount (the amount still to pay is filled in), which bill it is
for, the date, **Cash** or **Online** (always pick one; nothing is chosen for you) and an optional note. A
bill can be paid in parts (RB-3). Once the current bill is paid, the payment is for the next bill (paying ahead,
with the usual amount filled in); it shows at once as a credit (RB-5).

**In Money and Today (RB-12).** Each payment is one expense, counted once. **Add a new expense** (the
usual choice) saves an expense with it: Bills, the same amount, date and cash or online, the bill's name
in the remarks. **Already entered in Expenses**, when you typed it into Expenses yourself: pick that expense
(those within 3 days, the same amount first) and no new expense is added. From an expense's details,
**Link to a recurring bill** does the same. The payment then counts in Money › Spending (Bills), in
Today's business expenses and paid figures, and, **only when paid in cash**, in the cash drawer (Expected
cash goes down by it). An online payment never changes the drawer or the cash counts. A date before today
follows the expense rules (your role's edit days); cash on an earlier day only the owner can record.
**Delete** takes a wrong payment off together with its expense (voiding the expense in Expenses does the
same). Payments recorded before this have a **Not counted in Money** mark: they are in no Money figure until the
owner taps **Add to Money figures** on each one.

**Each bill** is **Paid**, **Part-paid, ₹X of ₹Y**, **₹Y due**, **Overdue** (its due date has passed and
something is still to pay, or something from an earlier bill is still unpaid, also while the new bill's amount is
not entered) or **Amount not entered yet** (RB-6, RB-7). Y is the bill plus anything still owed from before (RB-4). What is left carries to the
next bill (RB-5): "₹X still to pay" when less was paid, "Credit ₹X carried to the next bill" when more was
paid. Each row shows the bill's state (and a credit, if any) and the next due date (RB-10); tap it for its details,
right under it. **Bill by bill** lists each bill's month (its due date under it), amount, what was paid and its state;
**Bill amounts and payments** lists every entry. Stopped bills with nothing left to pay fold into one closed
**Stopped bills** row at the end.

**The cards:** **Due now**, everything still to pay on bills due this month or earlier (RB-8), **Paid
this month**, the money paid this month whatever bill it was for (RB-9), and **Credit carried** (RB-5, only
when there is a credit), with how many bills are overdue, due, part-paid, without an amount or paid (only the
states there are).

**On Today.** When a bill is due within the next 3 days or is overdue, Today shows **Bills due: N, ₹X**
(and how many have no amount entered yet), as last worked out on this phone (RB-11); **Open Recurring
bills** brings you here. It shows to everyone who sees this page, once it was opened on their phone; it
reads nothing at start and is brought up to date once a day. Saving needs the internet.

**On the phone.** The owner and the managers (when this page is on for them) also get a bell notification, and
with Phone notifications on a phone notification, when a bill is due in 3 days ("Electricity (shop) due in 3 days ·
₹3,700") and again when it is overdue ("… overdue · ₹3,700"), once each for every bill (RB-13). It is sent by the
first phone that brings the bills up to date (this page or the once-a-day Today line), so someone has to open the app
that day. Tapping it opens this page at that bill. Settings › Notifications › **Bills due** turns it off.

**Layout.** One control row at the top: the counts, ⓘ and a compact **＋** (Add bill). Each bill is one line (name, how often and when next, the state). An open bill's line: the name, ⋯ (Enter bill amount, Edit, Stop, Delete) and **＋** (Record payment). Every form opens in a bottom sheet; Cancel, Esc or a tap outside closes it.
