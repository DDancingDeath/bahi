# Expenses

Part of the [owner guide](../owner-guide.md) (one file per page). Hindi: [expenses.hi.md](expenses.hi.md). The codes in brackets are spec IDs in [calculations.md](../calculations.md).

Business and personal expenses, each with a date (today by default, never in the
future) and cash or online. Only the owner and roles allowed in Roles & access see
the personal **entries** (off for managers and members until the owner turns it on); everyone who opens Today still sees the day's personal
total and count (T5), and the cash drawer counts them (C3). Managers and members add their own personal
expenses from Today › Personal exp. or from Expenses › Personal, and see only their own on Today.

The form shows Expense type, Person name and Amount, then one closed row with the date, how it
was paid and any remarks ("Today · Cash"); tap it to change them. It opens by itself when the date
or mode needs fixing, or when an expense being edited has another day, Online or remarks, and closes
again after a save. **Quick fill** is one dropdown above the form (the newest entries as
"Type · Name · ₹amount"): picking one fills type, name and amount, nothing is saved.
Owner decision 2026-12-04: Quick fill is a dropdown, not chips, and the date / paid by / remarks
stay collapsed until needed.

**Edit** (an expense's details: Close | Edit | Delete; owner decision 2026-12-04): the expense's section opens
with the form filled in (type, name, amount, date, paid by, remarks) under "Editing expense" with
**Cancel**. Nothing changes until **Save**: the save voids the old entry and saves the corrected one in
one write (VOID-EXP), so leaving or cancelling loses nothing. The same people as Void (the owner any
expense, a manager any, a member their own, inside the role's edit days; a salary expense the owner
only), with the internet. Edit is off, with the reason, for a recurring-bill payment (edit it from
Recurring bills), a crew member's pay (from Crew) and a day older than the role may enter now (Void still
works). The old entry stays behind **Show deleted** marked "Edited" (who and when, and **See new
entry**); the new one shows a small "Edited" mark and **See earlier entry**. A cash expense edited on
a day whose cash is closed: that day keeps its count (C3).

Each history (business and personal) starts with today's and this month's totals, then one row:
the search box and a **Filters** button. Filters opens a panel under the row with the expense
**Type** (All types by default) and **Show deleted (n)** (off by default); the button's badge counts
the filters that are not at their default. Owner decision 2026-12-04: search and Filters on one row,
as on History.

**Layout.** Business | Personal, then the section's add form on the page (Quick fill, Expense type,
Person name, Amount, the closed "Today · Cash" row, **Save expense** and **Print expense**). Under it the
heading "Business expense history" (or "Personal expense history"), the totals, the search and Filters row,
and the list. Each expense is a row of a few lines: the person's name, the type (with its Edited / Deleted
mark), the remarks, then when, how it was paid and who entered it; the amount at the right. **Edit** fills
this same form on the page. Personal shows for anyone who may add their own personal expenses; its history
only for those who may see personal expenses. Owner decision 2026-12-11: the layout from before the 9 Dec
changes.
