# History

Part of the [owner guide](../owner-guide.md) (one file per page). Hindi: [history.hi.md](history.hi.md). The codes in brackets are spec IDs in [calculations.md](../calculations.md).

Every saved bill, newest first, with its total, paid and due. Two tabs: **Purchase** and **Sale**. Sale lists retail and
wholesale bills together, each with a Retail / Wholesale tag (wholesale only for a role that
may open Wholesale). Under the tabs is one row: **Search** (what it finds, bill number, party or item, is behind its ⓘ),
the **Table view** icon button (cards ⇄ table, remembered on the phone) and the **Filters** button, which opens a panel with the **Date** (period), on Sale the **Type** (All, Retail,
Wholesale; only for a role that may open Wholesale) and **Show deleted bills (count)** (only when there are some).
The button shows how many filters are not at their default. With Type Retail or Wholesale the rows have no tag.
For the owner, the **Print or share** icon (last in the row) makes the **day book** (ST1) of the days shown: every bill,
expense, withdrawal and payment, by WhatsApp, Print / PDF or CSV (All dates: today). It used to be a Statements tile.
The Wholesale page's **Wholesale bills** link opens Sale with Type Wholesale
for that visit only (the Wholesale page has no History tab of its own any more); the tab bar or menu opens History on the tab and Type you last picked.
The line under the search gives the number of bills, their ₹ total and the due ("12 bills · ₹4,500 · Due ₹300";
H-TOTAL; for you, the same as Money's sales or purchases for
that period; a role without Wholesale or with a history limit sees fewer bills); a period other than All dates leads it.
The bills are in date groups, newest first: **Today**, **Yesterday**, **This week** (from Monday), **This month**, then each
earlier month of this year ("Nov 2026") and each earlier year ("2025"); each group's header gives its bill count, ₹ total and
due ("Today 3 bills · ₹1,200 · Due ₹200"; H-TOTAL of the group's counted bills, all of them even before Show more). Tap anywhere on a row to open the bill. Bill details name the party once (under the bill number), show a note as a plain row and
the lines, labour and payable, how it was paid, later payments, write-offs and
every edit (who, when, and why when a reason was given: an edit's reason is optional). On the phone that read a
photo of weights for a Purchase bill, a **Weights photo** row ("Only on this phone · 12 bags · 540 kg") opens
the photo full screen (pinch or double-tap to zoom) with the weights added from it, and the reading when it was
changed before adding; several photos of one bill step with ‹ ›. Other phones show nothing. A bill can be **deleted** (**Delete**; a reason chip or note is
optional) within the role's edit window: it stays under **Show deleted bills** and counts nowhere.
Only the owner can then **Delete permanently**. A delete needs no owner approval, but one by anyone
except an owner shows on the owner's Today (Day report, medium) with who deleted it and the reason
(— when none), and stays in the audit log.
A bill that stored no total shows **—** instead of ₹0, and a date the app can't
read shows **Date?** next to it.
**Edit** first reads the bill again from the server: if it was changed on another
phone (a payment, an edit or a void) the app asks before loading the latest copy.
A Purchase or Retail bill opens in Billing with "Editing #…" and **Cancel edit** (the form is a new bill again, the bill unchanged).
Wholesale bills are edited the same way (same window, same record of the change): Edit opens
the bill on the Wholesale page, with **Cancel edit** to leave it unchanged.

## Decisions

- **2026-12-04, items found in both languages (owner).** A bill line keeps the item's id and English name. Search also finds a
  line by its item's current English and Hindi names (looked up by id; a line without an id by its stored name), so
  "चावल", "chaval" and "Chaval" find the same bills in either app language, and a renamed item is found by its new and old
  names. Case, spaces and the nukta (ज़ = ज) don't matter. Party and bill number search are unchanged.
- **2026-12-04, search and filters (owner: "there should be search and filter option right? this could have been simpler").**
  The top was four lines (period chip, a search field whose long placeholder was cut off, the summary line, and
  "Show voided bills"). Now: one row with a full-width search (placeholder "Search"; what it finds behind the shared ⓘ)
  and a Filters icon button (`i-sliders`, `aria-expanded`, a count badge of the filters not at their default) that opens a panel
  under the row with the existing period choice and "Show voided bills (count)" as a switch. No new kind of filter, same defaults
  and remembering. The summary is "N bills · ₹total · Due ₹due", with the period first only when it is not All dates.
- **2026-12-04, no Wholesale tab.** Sale already lists retail and wholesale bills with a tag, so the Wholesale tab was a
  second way to the same bills. Tabs are Purchase | Sale; the Filters panel has **Type** (All, Retail, Wholesale) on Sale for
  a role that may open Wholesale (none for others), counted in the badge when not All, and the summary totals follow it.
  Rows carry the Retail / Wholesale tag only with Type All. An old remembered Wholesale tab, an old saved filter and the
  Wholesale bills link open Sale with Type Wholesale. The Type is remembered on the device like the tab.
- **2026-12-04, table view back and date groups (owner: "why we removed tableview? this had it and was useful"; "grouping would have helped: today, this week, this month, this year").**
  The Table view button was still in the page but a phone rule from U-70 (#517) hid it under 600 px, and the table hid its date,
  items and payment columns there. Now Cards ⇄ Table is an icon button (`i-grid`, `aria-pressed`, label "Table view") in the search
  row between the ⓘ and Filters on every screen, remembered on the device (`aadhat.historyView`). On a phone the table keeps every column
  and scrolls sideways in its panel with the bill number fixed on the left; on Sale with Type All it has a Type column (Retail /
  Wholesale), with Type Retail or Wholesale none. Both views group the bills by date (Today, Yesterday, This week without those two,
  This month without the week, earlier months of this year, earlier years; local IST days, weeks from Monday as the This week period);
  empty groups are not shown, a group carried on by Show more gets no second header, and in the table a group is a header row over all
  columns. Search, filters, period and voided bills work as before; the groups follow them.
