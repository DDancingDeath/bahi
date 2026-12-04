# Expenses

Part of the [owner guide](../owner-guide.md) (one file per page). Hindi: [expenses.hi.md](expenses.hi.md). The codes in brackets are spec IDs in [calculations.md](../calculations.md).

Business and personal expenses, each with a date (today by default, never in the
future) and cash or online. Only the owner and roles allowed in Roles & access see
the personal **entries** (off for managers and members until the owner turns it on); everyone who opens Today still sees the day's personal
total and count (T5), and the cash drawer counts them (C3).

The form shows Expense type, Person name and Amount, then one closed row with the date, how it
was paid and any remarks ("Today · Cash"); tap it to change them. It opens by itself when the date
or mode needs fixing, or when a re-entered expense has another day, Online or remarks, and closes
again after a save. **Quick fill** is one dropdown above the form (the newest entries as
"Type · Name · ₹amount"): picking one fills type, name and amount, nothing is saved.
Owner decision 2026-12-04: Quick fill is a dropdown, not chips, and the date / paid by / remarks
stay collapsed until needed.

Each history (business and personal) starts with today's and this month's totals, then one row:
the search box and a **Filters** button. Filters opens a panel under the row with the expense
**Type** (All types by default) and **Show voided (n)** (off by default); the button's badge counts
the filters that are not at their default. Owner decision 2026-12-04: search and Filters on one row,
as on History.
