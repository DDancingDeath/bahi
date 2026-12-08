# Items & rates

Part of the [owner guide](../owner-guide.md) (one file per page). Hindi: [rates.hi.md](rates.hi.md). The codes in brackets are spec IDs in [calculations.md](../calculations.md).

The item list with purchase, sale and wholesale rates in ₹ per kg ("25", "25.50"; "—" when there is none). Every change is kept in the
rate history (also Excel imports). The most used items come first; tick **A–Z order** to sort
by name (kept on this phone). Renaming an item asks first and is kept in the rate history.

**Layout (owner decision, 2026-12-04).** One table on every screen: **Item | Buy | Retail | Wholesale**, each rate column
tinted in its colour (the same as the History dots). The header row stays in place.

**Fits the phone (owner decision, 2026-12-04).** The table fits a 360 px phone without sideways scrolling: fixed
columns (Item about a third, each rate column about a fifth), the unit said once as **₹/kg** under **Item**, the rate cells
show numbers only (thousands with commas, paise only when the rate has them), and several rates stand one per line in the
cell (a single rate is one line). A long item name wraps to at most two lines. Only on a screen narrower than about
340 px does the table scroll sideways inside its box (touch, trackpad or Shift + mouse wheel), never the page. Tap a row (or focus it and press Enter) to edit the item. Search finds
an item by its English or Hindi name. **Show archived** and **A–Z order** sit in the **⋯** at the right of the search box
(a dot on ⋯ while either is on); archived items show greyed with an **Archived** tag.

**Item dialog (owner decision, 2026-12-04).** Adding or editing an item shows the rates' unit once, in a small
**Rates (₹/kg)** line above the three groups **Purchase**, **Wholesale** and **Retail** (each in its colour); a rate box
holds only the number (a screen reader still says "Purchase rate 1, ₹ per kg"). The last box, **Notes**, is a short
note of up to two lines (optional, up to 500 characters). It used to be "Usually bought from"; what was typed there now shows
as the note. The Excel export calls the column **Notes**; an import reads **Notes** or the old **Contact Person**.
**Stock history** (the old Statements › Item ledger, ST4; owner decision 8 Dec 2026) in an item's dialog shows, on tap, every stock in and out
with the stock after it and the average cost, and the owner can Print it. It loads every bill first so the average cost is right.
Shown to the roles that may open Statements; the average cost only with purchase rates.
