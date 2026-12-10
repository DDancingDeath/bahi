# Stocks

Part of the [owner guide](../owner-guide.md) (one file per page). Hindi: [stock.hi.md](stock.hi.md). The codes in brackets are spec IDs in [calculations.md](../calculations.md).

| On screen | How it is worked out |
|---|---|
| Quantity (S1) | All purchases added, sales taken out, corrections applied, in time order. Opening stock is a correction with its cost per kg. |
| Average rate (S2) | The average cost after all of that, shown to at most one decimal ("Avg cost ₹19.3/kg"). |
| Value per item, total value (S3, S4) | Quantity × average rate; the total is their sum. |
| Adjustment value (S5) | The kg a correction changed × its rate (or today's average rate); a "Set to" shows the value of the change, not of the whole stock. An Add with no cost per kg is saved at the average cost now. |
| Adjust: reason and note (2026-12-04) | One row: a **Reason** dropdown (Physical count, Damaged, Theft or loss, Opening stock, Other) and the note beside it (one under the other only on the narrowest phones). A reason is required (nothing chosen at first; "Set opening stock" chooses Opening stock); Other needs a note. A refused save marks and focuses the field to fix. |
| "A bill has a doubtful rate" (BF-USUAL; owner and managers) | A loaded purchase with a line at least 5× (or at most ⅕ of) the item's rate on Items & rates, e.g. ₹2,400/kg against ₹24/kg. Such a bill moves the average rate and the value. One line in **Needs attention** ("⚠ 4 bills: doubtful rate"); ⓘ shows the item and both rates, **Open ›** shows the newest such bill to correct (Edit) or keep. |
| Dead stock value (S6) | Value of items with stock and no sale in the chosen days. The Not selling list shows the oldest last sale first (no sale in the loaded bills first), then the oldest last purchase, then the higher value. |
| Summary line (S7, S4) | One line under the tabs: items in stock, their total kg (one decimal) and ≈ the stock value (S4; ⓘ says how it is worked out). Members see the value only with Stock value on. |
| Needs attention (S-LOW) | A small chip "⚠ N ▾" at the end of the search row (red when an item is below zero, else amber), shown only when something needs it. Tapping it opens the panel below the row (closed at first; the phone remembers the choice): the doubtful-rate line and the items below their low-stock level or below zero, most negative first, kg at one decimal (red below zero, amber low). The alert level is said once behind ⓘ; owners and managers change an item's level with the bell on its row. |
| The list | Each item: name and average cost per kg on the left; kg (one decimal: plain, amber when low, red below zero) and ≈ value on the right. Tabs: Stock, Adjust, Not selling. |

**Layout.** Each item is one line: name (and its alert bell), ₹/kg, kg and ≈₹. Adjust: one row with the title, ⋯ (Count stock) and a compact **＋** that opens the adjustment form in a bottom sheet; Apply (or ×) closes it, and Set opening stock opens it ready.
