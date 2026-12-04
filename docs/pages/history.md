# History

Part of the [owner guide](../owner-guide.md) (one file per page). Hindi: [history.hi.md](history.hi.md). The codes in brackets are spec IDs in [calculations.md](../calculations.md).

Every saved bill, newest first, with its total, paid and due. Two tabs: **Purchase** and **Sale**. Sale lists retail and
wholesale bills together, each with a Retail / Wholesale tag (wholesale only for a role that
may open Wholesale). Under the tabs is one row: **Search** (what it finds, bill number, party or item, is behind its ⓘ)
and the **Filters** button, which opens a panel with the **Date** (period), on Sale the **Type** (All, Retail,
Wholesale; only for a role that may open Wholesale) and **Show voided bills (count)** (only when there are some).
The button shows how many filters are not at their default. With Type Retail or Wholesale the rows have no tag.
The Wholesale page's **Wholesale bills** link opens Sale with Type Wholesale
for that visit only (the Wholesale page has no History tab of its own any more); the tab bar or menu opens History on the tab and Type you last picked.
The line under the search gives the number of bills, their ₹ total and the due ("12 bills · ₹4,500 · Due ₹300";
H-TOTAL; for you, the same as Money's sales or purchases for
that period; a role without Wholesale or with a history limit sees fewer bills); a period other than All dates leads it. Tap anywhere on a row to open the bill. Bill details name the party once (under the bill number), show a note as a plain row and
the lines, labour and payable, how it was paid, later payments, write-offs and
every edit (who, when, why). A bill can be **voided** (with a reason) within the
role's edit window; only the owner deletes, and only a voided bill. A void needs no
owner approval, but one by anyone except an owner shows on the owner's Today (Day report,
medium) with who voided it and the reason, and stays in the audit log.
A bill that stored no total shows **—** instead of ₹0, and a date the app can't
read shows **Date?** next to it.
**Edit** first reads the bill again from the server: if it was changed on another
phone (a payment, an edit or a void) the app asks before loading the latest copy.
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
