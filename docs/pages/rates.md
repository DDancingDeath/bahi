# Items & rates

Part of the [owner guide](../owner-guide.md) (one file per page). Hindi: [rates.hi.md](rates.hi.md). The codes in brackets are spec IDs in [calculations.md](../calculations.md).

The item list with purchase, sale and wholesale rates in ₹ per kg ("25", "25.50"; "—" when there is none). Every change is kept in the
rate history (also Excel imports). The most used items come first; tick **A–Z order** to sort
by name (kept on this phone). Renaming an item asks first and is kept in the rate history.

**Layout (owner decision, 9 Dec 2026).** It looks and works like Insights › Items. One control row: search, **⋯** with **Show archived**,
**A–Z order**, **Export** and **Import** (a dot on ⋯ while an option is on), and **+** to add an item. Then
Insights' table: **Item ₹/kg | Buy | Retail | Wholesale**, one line a row, no coloured columns, the item column stays in view
when the table scrolls sideways. A cell shows the first preset rate (the one Billing fills in) and **+N** for the others
(all of them on the item page); numbers only, thousands with commas, paise only when the rate has them, "—" when there is
none. A long name is cut short with "…". Archived items show greyed with an **Archived** tag. Search finds an item by its
English or Hindi name.

**One item page (owner decision, 9 Dec 2026).** Tapping an item, or Enter on it, opens its page, the same page as Insights › Items › item: the
figures of the period, then **Rates (₹/kg)** with every preset of Buy, Retail and Wholesale (a small dot in the rate chart's
colour), **Edit rate ›**, then the rate chart, profit by month, buyers and suppliers, Stock history and Bills. ‹ goes back to
Items & rates. **Edit rate** and **Stock history** open the item sheet over the page. A role that may not open the item page
gets the sheet straight away.
**Item sheet (owner decision, 2026-12-04 and 9 Dec 2026).** Adding or editing an item shows the rates' unit once, in a small
**Rates (₹/kg)** line above the three groups **Purchase**, **Retail** and **Wholesale** (a small dot each; the boxes are plain fields); a rate box
holds only the number (a screen reader still says "Purchase rate 1, ₹ per kg"). The last box, **Notes**, is a short
note of up to two lines (optional, up to 500 characters). It used to be "Usually bought from"; what was typed there now shows
as the note. The Excel export calls the column **Notes**; an import reads **Notes** or the old **Contact Person**.
**Stock history** (the old Statements › Item ledger, ST4; owner decision 8 Dec 2026) in an item's dialog shows, on tap, every stock in and out
with the stock after it and the average cost, and the owner can Print it. It loads every bill first so the average cost is right.
Shown to the roles that may open Statements; the average cost only with purchase rates.
