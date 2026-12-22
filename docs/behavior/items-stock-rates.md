# Items, stock and rates

> Part of the [behavior spec](README.md). Describes main as of 59933181 (10 Dec 2026).

Roles: **owner**, **manager**, **member** (stored as `staff`). "Rates they can see" means the Roles & access switches
Purchase · Retail · Wholesale (D-079); defaults: managers see all three, members see Retail only. "Stock value" and
"Profit" are the Roles & access switches of the same names (members: off by default).

## Items & rates: the list

### B-STK-001 Where the page is and who opens it
- **Behavior:** Items & rates (आइटम और रेट) is the 4th tab of the phone tab bar, labelled **Items** (आइटम), between History and More. Every signed-in role may open it; there is no Roles & access switch for it.
- **Who:** everyone signed in.
- **Status:** `Decided` (D-060, D-079)
- **Source:** #636, #650, `www/js/utils/page-registry.js` (`rates`), `www/templates/items.html`

### B-STK-002 One control row
- **Behavior:** Under the title there is one row: a search box ("Search items & rates…"), a **⋯** menu and a compact **+** (Add item). The ⋯ menu holds the check boxes **Show archived** (आर्काइव भी दिखाएँ) and **A–Z order** (नाम के क्रम में), then the buttons **Export** and **Import**. A small dot shows on ⋯ while Show archived or A–Z order is on.
- **Who:** everyone; Export, Import and **+** are hidden for members.
- **Status:** `Decided` (D-059, owner 9 Dec 2026)
- **Source:** #634, #587, `www/templates/items.html`, `www/js/modules/items.js` (`renderItemsTable`, `syncOptionsMenu`)

### B-STK-003 The table and its columns
- **Behavior:** A table **Item ₹/kg | Buy | Retail | Wholesale** (ख़रीद · फुटकर · थोक). The unit "₹/kg" is said once, in the Item header. The item column stays in view when the table scrolls sideways. No coloured column fills. A kind the role does not see has no figures: Wholesale's column is removed, Buy / Retail columns are hidden.
- **Who:** everyone; columns per Rates they can see.
- **Status:** `Decided` (D-059, D-079)
- **Source:** #634, #650, `items.js` (`renderItemsTable`)

### B-STK-004 A rate cell lists every preset rate
- **Behavior:** Each cell lists every preset rate of that kind, one per line, in saved order (the first one is the rate Billing fills in). Numbers only (no ₹), thousands with commas, paise only when the rate has them ("25", "25.50", "1,475.50"); "—" when the kind has no rate. Zero, negative or non-numeric stored rates are not listed. A row is as tall as its longest list.
- **Who:** everyone (kinds they see).
- **Status:** `Decided` (D-059, owner 10 Dec 2026)
- **Source:** #645, `items.js` (`rateList`), `www/js/utils/item-catalog.js` (`rateSummary`)

### B-STK-005 Item name shown and cut short
- **Behavior:** The item column shows the Hindi name when Settings › show names in Hindi is on and the item has a Hindi name, else the English name ("-" when it has neither). A long name is cut with "…" (full name in the tooltip).
- **Who:** everyone.
- **Status:** `As built`
- **Source:** `items.js` (`renderItemsTable`)

### B-STK-006 Default order: most used first
- **Behavior:** Items are ordered by how many bill lines use them in the bills loaded on this phone (purchases, wholesale and retail, deleted, SAMPLE and old-app opening records left out), most used first; ties A–Z by English name. A line counts for an item by item id, else by its English or Hindi name.
- **Who:** everyone.
- **Status:** `As built` (#75)
- **Source:** `item-catalog.js` (`itemUsageFrequency`, `sortItemsByUsage`)

### B-STK-007 A–Z order, kept on this phone
- **Behavior:** Ticking **A–Z order** sorts by the name shown (Hindi or English as above), case-insensitive. The choice is kept on this phone across app starts (default: most used first).
- **Who:** everyone.
- **Status:** `Decided` (Q48 of #111)
- **Source:** `items.js` (`setSortAz`, key `happa.itemsSort`), `item-catalog.js` (`sortItemsByName`)

### B-STK-008 Search by English or Hindi name
- **Behavior:** Typing filters as you type. An item matches when its English **or** Hindi name contains the text, ignoring case, extra spaces and Unicode form. A clear (×) button appears while text is typed. No match: "Nothing matches “x”" with **Clear search**; an empty list with no search: "No items found".
- **Who:** everyone.
- **Status:** `Decided` (#585; U-72 for the empty answer)
- **Source:** #585, `item-catalog.js` (`itemMatchesSearch`), `items.js` (`renderItemsTable`, `clearSearch`)

### B-STK-009 Archived items hidden unless asked
- **Behavior:** Archived items are not listed. With **Show archived** on they are listed greyed with an **Archived** (आर्काइव) tag. The Show archived choice is not kept (off again on the next app start).
- **Who:** everyone.
- **Status:** `As built` (#123)
- **Source:** `items.js` (`toggleArchived`, `showArchived`), `item-catalog.js` (`visibleItems`)

### B-STK-010 A tap opens the item sheet (rates one tap away)
- **Behavior:** For owners and managers, tapping a row (or Enter / Space on a focused row) opens the item sheet ("Edit item") straight away, with **Item details ›** at its top that closes the sheet and opens the item's page (Insights › item; ‹ returns to Items & rates).
- **Who:** owner, manager.
- **Status:** `Decided` (D-059, owner 10 Dec 2026: "rate edit is two clicks away; make it one")
- **Source:** #645, `items.js` (`openItem`, `openDetails`)

### B-STK-011 Members' rows do nothing
- **Behavior:** For a member a row is not clickable: the edit sheet never opens, and the item page needs the rate chart's owner/manager rule, so nothing opens.
- **Who:** member.
- **Status:** `As built` (see suspects: help page and D-059 say members go to the item page)
- **Source:** `items.js` (`openItem`, `mayOpenItemPage`), `www/js/utils/role-access.js` (`SECTION_TABS['insights:item']`), `module-pages.test.js`

## Items & rates: the item sheet

### B-STK-012 Add item opens an empty sheet
- **Behavior:** **+** opens the sheet titled "Add item" (आइटम जोड़ें) with empty fields: **Item name (English)**, **Hindi name** (placeholder "Hindi name (optional)"), the line **Rates (₹/kg)**, then three groups **Purchase**, **Retail**, **Wholesale** (each with a small kind dot and a **+** to add a rate box), and **Notes**. No Archive button, no history, no Item details link.
- **Who:** owner, manager.
- **Status:** `Decided` (owner 2026-12-04 and 9 Dec 2026)
- **Source:** #599, #634, `www/templates/modals.html` (`itemEditOverlay`), `items.js` (`openAddModal`)

### B-STK-013 Rate boxes hold only the number
- **Behavior:** Each rate is its own plain number box (number keypad) with an × to remove it. The unit is said once in "Rates (₹/kg)"; a screen reader names each box e.g. "Purchase rate 1, ₹ per kg". Empty or zero boxes are dropped on Save; the remaining rates keep their order (the first is Billing's default).
- **Who:** owner, manager.
- **Status:** `Decided` (owner 2026-12-04)
- **Source:** `items.js` (`renderModalRates`, `saveItemFromModal`)

### B-STK-014 Hidden kinds are not shown or changed in the sheet
- **Behavior:** A kind whose rates the role does not see has no boxes and its + does nothing; Save keeps that kind's rates exactly as stored.
- **Who:** owner, manager (per Rates they can see).
- **Status:** `Decided` (D-079)
- **Source:** #650, `items.js` (`renderModalRates`, `addModalRate`)

### B-STK-015 Notes field
- **Behavior:** **Notes** (नोट) is a two-line text box, optional, at most 500 characters. It replaced "Usually bought from"; what was typed there shows as the note.
- **Who:** owner, manager.
- **Status:** `Decided` (owner, 2026-12-04)
- **Source:** #599, `modals.html` (`itemModalContactPerson`)

### B-STK-016 Edit item opens the sheet filled
- **Behavior:** Opening an existing item shows "Edit item" (आइटम बदलें) with its names, rates, notes, an **Archive item** / **Unarchive item** button (owner and manager), the **Change history** block (owner and manager) and the **Stock history** block (roles that may open Statements). Opened from the item page's **Edit rate ›**, the sheet has no Item details link.
- **Who:** owner, manager.
- **Status:** `Decided` (D-059, D-044)
- **Source:** `items.js` (`openEditModal`)

### B-STK-017 Name required, and names are unique across both languages
- **Behavior:** Save with an empty English name shows "Please enter item name". A name (English or Hindi, ignoring case, spaces and Unicode form) that is already any other item's English or Hindi name is refused: ""Wheat" already exists — use a different name."; if that item is archived: ""Wheat" already exists as an archived item. Turn on "Show archived" and unarchive it."
- **Who:** owner, manager.
- **Status:** `As built`
- **Source:** `item-catalog.js` (`findDuplicateItem`, `duplicateItemMessage`), `items.js` (`saveItemFromModal`)

### B-STK-018 Confirm a rename and a big rate change
- **Behavior:** Before saving an existing item, a dialog "Confirm changes" (button **Save changes**) appears when the English or Hindi name that had a value changed ("Rename: old → new", note "Old bills keep the old name. Stock stays with this item.") and/or any rate moved more than 2× up or down against the rate in the same place ("Big rate change (more than 2×)", "Purchase rate: ₹24 → ₹60", "Please check the rate is correct."). A new item never asks about its names. Cancel saves nothing.
- **Who:** owner, manager.
- **Status:** `As built` (#82)
- **Source:** `www/js/utils/rate-history.js` (`changeWarnings`, `RATE_SANITY_FACTOR` 2), `items.js` (`confirmRiskyChanges`)

### B-STK-019 Item writes need the internet
- **Behavior:** Saving the sheet, archiving / unarchiving and setting a low-stock level are refused offline: "Changing items needs the internet. Connect and try again." (low-stock: "Changing an item needs the internet."). Nothing is queued.
- **Who:** owner, manager.
- **Status:** `As built` (#113, #143)
- **Source:** `items.js` (`saveItemFromModal`, `setArchived`), `www/js/modules/stock.js` (`editLowStock`)

### B-STK-020 Changed on another phone meanwhile
- **Behavior:** If the item was saved (or imported) from another phone after this sheet was opened, Save writes nothing and says "This item was changed on another phone meanwhile, so nothing was saved. Close it, open it again and redo your change." Fields the sheet does not edit (archive state, low-stock level) are never overwritten by a save.
- **Who:** owner, manager.
- **Status:** `As built` (#113, #123, #146)
- **Source:** `www/js/firebase/repos/items.js` (`saveItem`, `ITEM_OWN_FIELDS`)

### B-STK-021 Save result
- **Behavior:** A successful save closes the sheet, refreshes the list and shows "Item added" or "Item updated". Any other failure: "Failed to save item" (or the shared write-error message). Cancel / Esc / Back closes without saving.
- **Who:** owner, manager.
- **Status:** `As built`
- **Source:** `items.js` (`saveItemFromModal`, `closeItemModal`)

### B-STK-022 Notifications after an item change
- **Behavior:** After a saved edit, rate changes are sent as a notification (wholesale rate changes to owners and managers only, others to everyone); name or notes changes and new items are sent to owners. A notification failure never fails the save.
- **Who:** sent by owner/manager edits.
- **Status:** `As built`
- **Source:** `items.js` (`notifyModalEdit`, `notifyItemAdded`)

## Items & rates: Hindi / English name autofill

### B-STK-023 Typing one name suggests the other
- **Behavior:** In the item sheet, typing the English name fills the Hindi name with a suggestion, and typing the Hindi name fills the English name, offline. A suggested value is styled as a suggestion. The other field is filled only while it is empty or still holds an earlier suggestion; a value typed by the user or already saved is never replaced. Tapping into a suggested field keeps it as the user's own.
- **Who:** owner, manager.
- **Status:** `As built` (#134)
- **Source:** `items.js` (`onModalNameInput`, `acceptNameSuggestion`), `www/js/utils/item-name-autofill.js` (`autofillValue`)

### B-STK-024 English → Hindi suggestion rules
- **Behavior:** Word by word: a word in the built-in list of common grain/produce names is translated (wheat/gehu → गेहूं, chana/gram → चना, moong → मूंग, …); known two-word trade names win ("black gram" → उड़द, "green gram" → मूंग); other words are spelt in Devanagari ("ramtil" → रामतिल). Numbers, punctuation, units and codes stay as typed ("Sugar 50kg" → "चीनी 50kg"); kilo / kilogram becomes "kg" (never the Hindi word); "gram", "litre", "quintal" after a number stay as typed. No suggestion when the text has Devanagari or no Latin letters.
- **Who:** owner, manager.
- **Status:** `As built` (#134; D-008 for "kg")
- **Source:** `item-name-autofill.js` (`suggestHindiName`)

### B-STK-025 Hindi → English suggestion rules
- **Behavior:** When every Hindi word is in the list, each is translated (गेहूं → Wheat, चना → Chana); otherwise every word is spelt in Latin letters, capitalised (never half translated). Devanagari digits become 0–9; Hindi kilo forms (including the abbreviations) become "kg", ग्राम → g, लीटर → L, क्विंटल → qtl. No suggestion when the text has no Devanagari.
- **Who:** owner, manager.
- **Status:** `As built` (#134)
- **Source:** `item-name-autofill.js` (`suggestEnglishName`)

## Items & rates: archive

### B-STK-026 Archive an item
- **Behavior:** **Archive item** asks "Archive "Wheat"? It stays in old bills, stock and statements, but new bills won't offer it. You can unarchive it later." plus "It still has 12.5 kg in stock." when it has stock. On confirm (needs the internet) the sheet closes and "Item archived" shows. Items are never deleted from the app.
- **Who:** owner, manager. A member trying gets "Only the owner or a manager can archive items".
- **Status:** `As built` (#123)
- **Source:** `items.js` (`archiveItem`, `setArchived`), `www/js/utils/record-permissions.js` (`canArchiveItem`), `firestore.rules` (items: owner/manager writes)

### B-STK-027 Unarchive an item
- **Behavior:** For an archived item the button reads **Unarchive item** (आइटम वापस लाएँ); it needs no confirm and says "Item is back in the list". Archive and unarchive record who and when.
- **Who:** owner, manager.
- **Status:** `As built` (#123)
- **Source:** `items.js` (`unarchiveItem`), `repos/items.js` (`setItemArchived`)

### B-STK-028 Where an archived item still appears
- **Behavior:** An archived item stays in old bills, stock, statements, rate history and the item's figures; Stock › Adjust lists it (marked "(Archived)") only while it still holds stock; Stock count leaves it out; Billing refuses it with ""Wheat" is archived. Unarchive it on Items & rates to keep using it."
- **Who:** everyone.
- **Status:** `As built` (#123)
- **Source:** `stock.js` (`loadAdjustItemsDropdown`, `openStockCount`), `en.js` `msg.items.archived_item_billed`

## Items & rates: rate history

### B-STK-029 Every name and rate change is recorded
- **Behavior:** Each saved change of the English name, Hindi name or any purchase / retail / wholesale rate is kept as an entry (old → new, the list position, who, when, how: sheet or Excel import). Typing 4 → 45 is one change from the value when the sheet opened. Entries are never changed or deleted. A failed history write never fails the item save.
- **Who:** written only for owner and manager edits; readable by owner and manager.
- **Status:** `As built` (#82, #65)
- **Source:** `rate-history.js` (`diffItemSnapshots`, `buildHistoryEntries`), `items.js` (`recordHistory`), `firestore.rules` (`validRateHistoryEntry`)

### B-STK-030 History flags
- **Behavior:** An entry whose rate moved more than 2× either way carries "more than 2× change"; a second change of the same field of the same item within 60 seconds in one session carries "changed twice within 60 s". Both show in amber under the entry.
- **Who:** owner, manager.
- **Status:** `As built` (#82)
- **Source:** `rate-history.js` (`QUICK_REPEAT_MS`, `isRateOutOfBand`), `items.js` (`historyListHtml`)

### B-STK-031 Last change line in the sheet
- **Behavior:** Under **Change history** (बदलाव का इतिहास), opening an item reads its newest entry once and shows "Last changed 12 Nov: Purchase rate ₹24 → ₹26" (not when the entry's kind is hidden for the role). Nothing is shown when there is none or it fails.
- **Who:** owner, manager.
- **Status:** `As built` (U-95)
- **Source:** `items.js` (`showLastChange`)

### B-STK-032 Show rate & name changes
- **Behavior:** The button **Show rate & name changes** loads (on tap only) up to the 30 newest entries, newest first: "Purchase rate: ₹24 → ₹26", date and time • who, flags. Kinds the role does not see are left out. None: "No changes recorded yet"; failure: "Could not load history - check internet". While loading: "Loading…".
- **Who:** owner, manager.
- **Status:** `As built` (#82; D-079 for hidden kinds)
- **Source:** `items.js` (`loadModalHistory`, `historyListHtml`), `repos/items.js` (`loadRateHistory`)

## Items & rates: stock history on the item

### B-STK-033 Stock history in the item sheet
- **Behavior:** **Stock history** (स्टॉक का हिसाब) › **Show stock in and out** lists every purchase, sale and correction of the item with the stock after it and the average cost, flagging a sale below cost or before stock was bought (the old Statements › Item ledger, ST4). It first loads every bill ("Loading…"; on failure "could not load"). The owner also gets **Print**.
- **Who:** roles that may open Statements; the average cost only with purchase rates; Print owner only.
- **Status:** `Decided` (D-044, owner 8 Dec 2026)
- **Source:** #616, `items.js` (`showStockHistory`), `www/js/modules/statements.js` (`itemHistory`, `printItem`)

## Items & rates: Excel export and import

### B-STK-034 Export
- **Behavior:** ⋯ › **Export** downloads `items_YYYY-MM-DD.xlsx`, sheet "Items", one row per item (archived ones included) with columns ID, Item Name, Hindi Name, Notes, Purchase Rates, Retail-Sale Rates, Wholesale Rates; several rates as "41, 42". Toast "Items exported successfully!" or "Failed to export items".
- **Who:** owner, manager; refused with "Not allowed: some rates are hidden for your role." when any kind is hidden.
- **Status:** `As built` (D-079 for the refusal)
- **Source:** `items.js` (`exportToExcel`, `downloadItemsWorkbook`), `item-catalog.js` (`ITEM_SHEET_COLUMNS`, `itemToSheetRow`)

### B-STK-035 Import is a merge with a preview
- **Behavior:** ⋯ › **Import** takes an .xlsx, .xls or .csv. A preview lists Update / New / Unchanged / Rows with errors (not imported) counts, up to 20 error rows ("Row 5: …", then "… N more"), "Empty rows skipped: N", and "Items not in the sheet are kept. Nothing is deleted. A backup Excel of the current items downloads first." With nothing to change the preview shows under "Nothing to import". **Import** first downloads `items_backup_before_import_YYYY-MM-DD.xlsx`, then writes; toast "Import complete: 3 updated, 2 new" (", 1 rows skipped" when rows had errors).
- **Who:** owner, manager; refused when any kind is hidden (D-079).
- **Status:** `As built` (#67)
- **Source:** `items.js` (`importFromExcel`, `importPreviewHtml`), `repos/items.js` (`importItems`)

### B-STK-036 How import rows are matched and checked
- **Behavior:** A row with an ID updates that item ("ID "x" not found in the app" if unknown); without an ID it matches an item by English or Hindi name, else it is a new item. Only columns present in the sheet change; a blank cell clears that field. Errors: empty Item Name; a rate part not a positive number ("Invalid purchase rate "abc""); a name belonging to another item; the same item or name twice in the sheet. "Notes" or the old "Contact Person" column; retail rates also from "Retail Sale Rates" / "Sale Rates". Rate changes from an import are kept in the rate history.
- **Who:** owner, manager.
- **Status:** `As built` (#67, #65)
- **Source:** `item-catalog.js` (`planItemImport`, `parseRateCell`)

## Stock: the page

### B-STK-037 Who opens Stock
- **Behavior:** Stock (स्टॉक) is in More (group Daily) and opens for every role whose Roles & access › Stock switch is on (default on for managers and members). Every role sees the real kg; ₹ value only with Stock value on; the average cost per kg only with Profit on.
- **Who:** owner; managers and members with the Stock switch.
- **Status:** `Decided` (D-079; U-09)
- **Source:** #650, `page-registry.js` (`stock`), `stock.js` (`data-perm="profit"`, `data-perm="stockValue"`)

### B-STK-038 Tabs Stock | Adjust | Not selling
- **Behavior:** Short tabs **Stock** · **Adjust** (सुधार) · **Not selling** (नहीं बिक रहा). Members do not see Adjust; Not selling shows only to owners and managers who also have Profit and Stock value on. When only one tab is left the tab row is hidden.
- **Who:** see Behavior.
- **Status:** `Decided` (D-027; U-87 for the lone tab)
- **Source:** #581, `stock.js` (`hideAdjustmentTabForStaff`, `filterStockTab`, `canSeeDeadStock`)

### B-STK-039 Stock still being worked out
- **Behavior:** While stock is being worked out (startup, or another phone is rebuilding the stock record) the list shows "Stock updating…" and no summary line; it fills in by itself when ready. A count, "Set to", a capped remove or Reverse tried meanwhile is refused: "Stock is still updating — please try again in a moment".
- **Who:** everyone.
- **Status:** `As built` (#59, #194)
- **Source:** `stock.js` (`renderStock`, `stockNotFinal`), `www/js/firebase/core/stock.js` (`prepareStock`, `calculateStock`)

### B-STK-040 Approximate stock on a member's phone
- **Behavior:** When the shared stock record is out of date and the phone may not rebuild it (a member), stock is worked out from the last record plus the loaded bills and a closed warning row "Stock is approximate" (स्टॉक अनुमानित है) shows above the search row; opened: "≈ approximate stock (updated 9 Dec, 4:10 pm) — exact once the owner or a manager opens the app."
- **Who:** members (owners and managers rebuild instead).
- **Status:** `As built` (#129)
- **Source:** `stock.js` (`stockApproxNoteHtml`), `www/js/utils/stock-check.js` (`approxStockNote`), `core/stock.js`

### B-STK-041 No stock yet
- **Behavior:** With no stock at all: "No stock yet", and for owners/managers "Set the opening stock of each item (kg and cost per kg) so stock, stock value and profit come out right." with a **Set opening stock** button; members read "The owner or a manager sets the opening stock." A load error shows "Failed to load stock data".
- **Who:** everyone.
- **Status:** `As built` (F15)
- **Source:** `stock.js` (`emptyStockHtml`, `renderStock`)

### B-STK-042 Summary line
- **Behavior:** One line under the tabs: "37 items · 1,77,340.7 kg · ≈₹86,54,892" — items with quantity above 0 (an unmatched row included), their total kg at exactly one decimal, and the total stock value (S4) with an ⓘ "≈ value: each item's kg × its average cost, added up." The value and ⓘ only with Stock value on. Hidden when nothing is in stock.
- **Who:** everyone; value per Stock value.
- **Status:** `Decided` (D-027)
- **Source:** #581, `stock.js` (`renderSummary`), `www/js/utils/calc/stock.js` (`stockSummary`, `stockValue`)

### B-STK-043 The list rows
- **Behavior:** Two lines per item: the name (and its alert bell) with kg at one decimal on the right; under it the average cost per kg ("₹19.3/kg", at most one decimal) on the left and "≈₹2,345" (whole rupees) on the right. Kg is plain ink, amber below the item's low-stock level, red below zero (with "Low stock" / "Below zero" for screen readers). Below-zero rows show no ≈₹.
- **Who:** everyone; ₹/kg per Profit, ≈₹ per Stock value.
- **Status:** `Decided` (D-027, D-059, D-091)
- **Source:** `stock.js` (`renderStock`), WEIGHT-TEXT, MONEY-TEXT `avgRate`

### B-STK-044 Which items are listed and in what order
- **Behavior:** Catalogue items with stock above 0, plus items below zero (below −0.001 kg) listed first; then A–Z by English name; then "Unmatched" rows last. Items at exactly 0 are not listed. Stock kept under an old name merges into the catalogue item whose id or trimmed, any-case English or Hindi name matches, with one weighted average cost.
- **Who:** everyone.
- **Status:** `As built` (U-12)
- **Source:** `calc/stock.js` (`stockRows`)

### B-STK-045 Unmatched stock rows
- **Behavior:** Stock under a name that matches no catalogue item stays visible as its own row with "⚠ Unmatched — no catalogue item with this id/name" (amber, red when below zero), shown when its quantity is not 0.
- **Who:** everyone.
- **Status:** `As built`
- **Source:** `calc/stock.js` (`stockRows`), `stock.js` (`renderStock`)

### B-STK-046 Stock search
- **Behavior:** The search box ("Search items…") hides rows whose visible text (the shown name, kg and ₹ figures) does not contain the typed text, ignoring case; nothing found: "No items found".
- **Who:** everyone.
- **Status:** `As built`
- **Source:** `stock.js` (`searchStock`)

## Stock: how it is computed

### B-STK-047 Quantity is a replay in time order
- **Behavior:** Each item's kg = purchases added, wholesale and retail sales taken out, and stock adjustments applied, in time order (bill time = its timestamp, else its date; records with no time go last; on equal times purchases, then wholesale, then retail, then adjustments). Retail sales reduce stock like wholesale. Deleted (voided) bills, SAMPLE records and old-app opening records count nowhere.
- **Who:** everyone.
- **Status:** `Decided` (#33 owner decision 2026-10-25; D-049; VOID #75)
- **Source:** `www/js/utils/stock-replay.js` (`collectEvents`, `replayEvents`), calculations.md S1, AVG-COST

### B-STK-048 Lines match an item by id, else by name
- **Behavior:** A bill line counts for the catalogue item with its item id; a line without one (or whose item no longer exists) counts for the first item whose English or Hindi name equals the line's name, trimmed and in any case; else it stays under its own name (an Unmatched row).
- **Who:** everyone.
- **Status:** `As built`
- **Source:** `stock-replay.js` (`createItemKeyResolver`)

### B-STK-049 Average cost
- **Behavior:** A purchase adds its kg at the saved line amount (whole rupees on the bill, so 12.4 kg × ₹33.50 adds ₹415); a sale removes kg at the average cost of that moment; a line saved at ₹0 adds its kg at ₹0 and lowers the average. Average cost = stock value ÷ kg, 0 when kg ≤ 0. Labour is not part of the stock cost.
- **Who:** everyone.
- **Status:** `Decided` (#129 owner decision 2026-11-01; owner decision 2026-10-26 on labour)
- **Source:** `stock-replay.js` (`purchaseLineValue`, `replayEvents`), calculations.md AVG-COST, MONEY-ROUND

### B-STK-050 Selling below zero
- **Behavior:** A sale may take kg below zero; the item's value is then 0. A later purchase that lifts it above zero values only the kg above zero, at that purchase's rate (the shortfall is written off). Value per item = kg × average cost only when kg > 0.
- **Who:** everyone.
- **Status:** `As built` (#215)
- **Source:** `stock-replay.js` (`replayEvents`), `calc/stock.js` (`itemValue`)

### B-STK-051 Retail oversell only warns
- **Behavior:** Selling more than the recorded stock of an item (all lines of the item on the bill added up) gives the warning "Wheat: selling 30 kg, only 12 kg in stock (short 18 kg)"; it does not block retail sales. Items whose stock was never set (no purchase, no add / set adjustment, no stock on hand) are not warned. With approximate or not yet server-confirmed stock the warning adds that note and never blocks.
- **Who:** everyone making bills.
- **Status:** `Decided` (D-022)
- **Source:** #421, `www/js/utils/bill-checks.js` (`oversellIssues`), `stock-check.js` (`computeShortfallsFrom`, `stockedItemKeys`)

### B-STK-052 Wholesale oversell beyond 5 kg is refused
- **Behavior:** In Wholesale, adding a line that leaves the item short by more than 5 kg (Settings › checks `oversellBlockKg`) is refused at Add with "Insufficient stock! Available: 12kg", unless the stock is approximate / unconfirmed (then a warning toast). At Save the same shortfall is a block that only an owner or manager can save past (stored as "Saved past a block"). Up to 5 kg short only warns.
- **Who:** everyone making wholesale sales.
- **Status:** `As built` (Q18 / Q57 of #37) — see suspects (D-022)
- **Source:** `www/js/modules/wholesale-sales.js` (add line), `bill-checks.js` (`oversellIssues`, `oversellCanBlock`, `canOverride`)

### B-STK-053 Stock record (checkpoint) keeps start-up light
- **Behavior:** Stock figures are the same on every phone and equal to working every bill and adjustment out from the start, but opening the app does not read the whole history: an owner's or manager's phone keeps a shared stock record up to date (rebuilt when an older bill or adjustment changes, or at least every 7 days, one phone at a time) and members' phones use it. While it is being worked out, Stock says so (B-STK-039).
- **Who:** owner, manager rebuild; members read it.
- **Status:** `As built` (#13, #194, #129)
- **Source:** `www/js/firebase/core/stock-checkpoint.js` (`FORCED_REBUILD_AGE_MS`, `REBUILD_LEASE_MS`), `core/stock.js` (`calculateStock`)

## Stock: Needs attention and low-stock alerts

### B-STK-054 Needs attention chip
- **Behavior:** At the end of the search row a small chip "⚠ N ▾" shows only when something needs attention (N = low / below-zero items + doubtful-rate bills); red when any item is below zero, else amber. Tapping it opens or closes the panel below the row; closed at first; the phone remembers the choice. Screen reader: "Needs attention, N items".
- **Who:** everyone (doubtful-rate part: owner, manager).
- **Status:** `Decided` (D-027; owner 2026-12-04)
- **Source:** #581, `stock.js` (`renderAttention`, `toggleAttention`, key `stock-attention`)

### B-STK-055 Panel contents and order
- **Behavior:** First the doubtful-rate line (B-STK-057), then a "Low stock" (कम स्टॉक) heading with ⓘ "Alert below 10 kg. Red: below zero; amber: low. Change an item's alert with the bell on its row." (the level most rows share), then one row per item: name, "alert below 25 kg" when its level differs from the shared one, and kg at one decimal (red below zero, amber low). Most negative first, then by name.
- **Who:** everyone.
- **Status:** `Decided` (D-027)
- **Source:** `stock.js` (`renderAttention`), `stock-check.js` (`attentionStockRows`, `lowStockCommonLevel`)

### B-STK-056 Which items are low
- **Behavior:** An item is low when its stock has been set at some point (a purchase, an add / set adjustment above 0, or stock / cost on hand) and its kg (id and old-name stock together) is below its level: its own level, else 10 kg. Level 0 means never alert. Every catalogue item below zero is listed too, low level or not.
- **Who:** everyone.
- **Status:** `As built` (#146, Q26; U-12)
- **Source:** `stock-check.js` (`lowStockItems`, `lowStockLevel`, `DEFAULT_LOW_STOCK_KG`)

### B-STK-057 Doubtful rate line
- **Behavior:** When a loaded, not deleted purchase bill has a line at least 5× (or at most ⅕ of) the item's rate on Items & rates (confirmed or not), the panel's first line reads "⚠ 4 bills: doubtful rate" with ⓘ "4 bills have a doubtful rate and change these numbers. Rice: ₹2,400/kg, Items & rates says ₹24/kg." and **Open ›**, which opens the first such bill to correct (Edit) or keep. Nothing is changed by itself.
- **Who:** owner, manager; the ⓘ detail only with purchase rates.
- **Status:** `As built` (BF-USUAL, U-01)
- **Source:** `www/js/ui/doubtful-rates.js` (`doubtfulBills`), `www/js/utils/calc/billing.js` (`doubtfulRateBills`), `stock.js` (`renderAttention`)

### B-STK-058 Setting an item's low-stock level
- **Behavior:** The bell on a row (title "Alert below 10 kg" / "No low-stock alert") opens "Low-stock alert: Rice" with a kg box: "Alert when stock is below. Blank = 10 kg, 0 = never." **Save** stores it (needs the internet) and says "Low-stock alert saved"; a negative or non-number says "Enter 0 or more kg, or leave it blank"; failure: "Could not save the alert. Check the internet and try again."
- **Who:** owner, manager (no bell for members or Unmatched rows).
- **Status:** `As built` (#146)
- **Source:** `stock.js` (`editLowStock`), `repos/items.js` (`setItemLowStock`)

## Stock: Adjust

### B-STK-059 Adjust tab layout
- **Behavior:** A **Count stock** (स्टॉक गिनें) button at the top right, then the "Manual stock adjustment" form on the page, then **Adjustment history** and its list. On wide screens (1024 px and up) the form is on the left and the history on the right.
- **Who:** owner, manager. A member who reaches it gets "You do not have permission to access stock adjustments".
- **Status:** `Decided` (D-091, superseding D-078 for Stock)
- **Source:** `www/templates/stock.html`, `stock.js` (`filterStockTab`)

### B-STK-060 The adjustment form
- **Behavior:** "Manual stock adjustment" (हाथ से स्टॉक सुधार): **Select item** (items A–Z by the shown name; archived only while they hold stock, "(Archived)"); once picked, **Current stock** (kg, up to 3 decimals) and **Avg purchase rate** (when known, Profit on); **Adjustment type**: Add stock (default) / Remove stock / Set stock (placeholder "Quantity to add" / "Quantity to remove" / "New stock quantity"); **Quantity** kg; **Rate (optional)** ₹/kg with placeholder "Average cost if empty"; **Reason and note**; **Apply adjustment**.
- **Who:** owner, manager.
- **Status:** `As built`
- **Source:** `stock.html`, `stock.js` (`loadAdjustItemsDropdown`, `loadAdjustItemStock`, `updateAdjustmentPlaceholder`)

### B-STK-061 Reason dropdown and note on one row
- **Behavior:** A **Reason** dropdown — Physical count (गिनती), Damaged (खराब), Theft or loss (चोरी या गुम), Opening stock (शुरुआती स्टॉक), Other (अन्य); nothing chosen at first — and the note beside it (one under the other only on the narrowest phones). A reason is required ("Please choose a reason"); Other needs a note ("Please write the reason"). A refused Apply marks and focuses the field to fix; choosing a reason or typing a note clears the mark.
- **Who:** owner, manager.
- **Status:** `Decided` (owner, 2026-12-04; U-77)
- **Source:** #586, `stock.js` (`setReason`, `markReasonError`), `www/js/utils/stock-adjust.js` (`planStockAdjustment`)

### B-STK-062 Quantity rules
- **Behavior:** Add and Remove need a quantity above 0; Set accepts 0 ("set stock to 0"); a blank box is never read as 0: "Please enter a valid quantity". No item: "Please select an item". Saved quantities are rounded to the gram.
- **Who:** owner, manager.
- **Status:** `As built` (#72)
- **Source:** `stock-adjust.js` (`planStockAdjustment`)

### B-STK-063 Removing more than the stock
- **Behavior:** A Remove larger than the stock on hand asks "Remove more than stock?" — "Only 12 kg in stock. Remove 12 kg (stock becomes 0)?" with **Remove**; it removes only what is there. With nothing in stock: "There is no stock to remove". A remove never takes stock below zero.
- **Who:** owner, manager.
- **Status:** `As built` (#72)
- **Source:** `stock-adjust.js` (`planStockAdjustment`), `stock.js` (`applyStockAdjustment`), `stock-replay.js` (remove)

### B-STK-064 Opening stock needs its cost
- **Behavior:** With the reason Opening stock, an Add or Set above 0 needs the cost per kg typed: "Enter the cost per kg of the opening stock, so profit can be worked out". Opening stock (and a Set up from nothing) values all its kg at that cost, so it also corrects a wrong average cost.
- **Who:** owner, manager.
- **Status:** `Decided` (D-073; S1)
- **Source:** #635, `stock-adjust.js`, `stock-replay.js` (`set`)

### B-STK-065 Set opening stock shortcut
- **Behavior:** **Set opening stock** (on the empty Stock list) opens the Adjust tab with type Set stock, reason Opening stock, the rate box empty and the item list focused.
- **Who:** owner, manager.
- **Status:** `As built` (F15)
- **Source:** `stock.js` (`startOpeningStock`)

### B-STK-066 Kg added without a cost
- **Behavior:** An Add (or a Set that raises the stock) with the rate box empty is saved at the average cost now, else the item's last purchase rate in the loaded bills, else its first purchase rate on Items & rates, else ₹0 — never ₹0 when any of these is known. Adds saved earlier at ₹0 keep their ₹0.
- **Who:** owner, manager.
- **Status:** `Decided` (D-073, H4)
- **Source:** #635, `stock.js` (`applyStockAdjustment`, `restockRate`), `stock-adjust.js` (`restockCost`, `lastPurchaseRate`)

### B-STK-067 "Set to" with a rate
- **Behavior:** A Set with a rate (not Opening stock, stock already above 0) values only the kg added at that rate and keeps the rest at the average cost; a Set down keeps the average cost.
- **Who:** owner, manager.
- **Status:** `Decided` (D-073, M10)
- **Source:** `stock-replay.js` (`set`)

### B-STK-068 Saving an adjustment, also offline
- **Behavior:** Apply saves at once on the phone; the quantity, rate, note and reason are cleared. Toast: "Stock adjustment applied successfully", or offline "Saved on this phone, will sync". If the server later refuses it, "Failed to apply adjustment" shows and the stock is worked out again. "Set to" and a capped remove wait while stock is not final (B-STK-039).
- **Who:** owner, manager.
- **Status:** `As built`
- **Source:** `stock.js` (`applyStockAdjustment`, `_saveAdjustment`)

### B-STK-069 Large adjustments are flagged
- **Behavior:** An adjustment that changes stock by more than 20 kg (Settings › checks `stockAdjustFlagKg`) is saved with a flag "Large stock adjustment: 35 kg (more than 20 kg)", which shows as an anomaly. An adjustment with no reason (older records) is the low anomaly "Stock adjusted without reason".
- **Who:** flags seen by owner, manager.
- **Status:** `As built` (Q17 of #37)
- **Source:** `bill-checks.js` (`evaluateStockAdjustment`), `stock.js` (`_saveAdjustment`), `www/js/utils/anomalies.js`

### B-STK-070 Adjustment history cards
- **Behavior:** Newest first. Each card: item name (app language); "Added 25 kg" (green) / "Removed 5 kg" (red) / "Set to 40 kg" (blue); date and time • by Name; "Rate ₹24/kg • Value: ₹600"; "12 kg → 37 kg"; "(asked 20 kg, capped at stock)" when capped; the reason in the app language ("Damaged: Rats damaged 2 bags"; "No reason provided" when none); "↺ Takes back an earlier adjustment" on a reversal. Empty: "No adjustments yet", or "No adjustments since 1 Nov" when older ones are not loaded; older adjustments load a month at a time as you scroll.
- **Who:** owner, manager; the rate / value line per Stock value.
- **Status:** `As built`
- **Source:** `stock.js` (`renderAdjustmentHistory`), `stock-adjust.js` (`adjustReasonText`)

### B-STK-071 Adjustment value on a card
- **Behavior:** Value = the kg it changed × its own rate, else × the item's average cost now; for a Set the kg is new − previous stock (the change, never the whole stock, can be negative); rounded to the rupee; not shown without a rate or a recorded change.
- **Who:** owner, manager with Stock value.
- **Status:** `Decided` (D-073, S5)
- **Source:** `calc/stock.js` (`adjustmentValue`)

### B-STK-072 Reverse an adjustment
- **Behavior:** **Reverse** (वापस लें) on a card asks "Take back this adjustment? Stock of Rice: 37 kg → 12 kg." (plus "Only 10 kg is in stock now, so 10 of the 25 kg is taken back." when capped) with a red **Reverse**. It saves the opposite change from today's stock as an Add or Remove (reason "Reversal"), never by setting the old number; kg put back get a cost as in B-STK-066. Toast "Adjustment reversed". The original stays; its card then shows a **Reversed** tag.
- **Who:** owner, manager.
- **Status:** `As built` (#146, S-ADJ-REV)
- **Source:** `stock.js` (`reverseAdjustment`, `reverseControlHtml`), `stock-adjust.js` (`reversalPlan`, `canReverseAdjustment`)

### B-STK-073 What cannot be reversed
- **Behavior:** No Reverse on a reversal, on an adjustment already reversed (also from another phone: one reversal per adjustment), on one that changed nothing, or when its item no longer exists. Trying anyway: "This adjustment can't be reversed (already reversed, or it changed nothing)."; nothing left to remove: "There is no stock to remove".
- **Who:** owner, manager.
- **Status:** `As built` (#146)
- **Source:** `stock-adjust.js` (`canReverseAdjustment`), `stock.js` (`reverseAdjustment`, id `rev_<id>`)

### B-STK-074 Stock count
- **Behavior:** **Count stock** opens "Stock count": "Write the kg you counted. Items left blank are not changed. Each change is saved as an adjustment with the reason Physical count." and one box per non-archived item, A–Z, with "Now: 12.5 kg". **Continue** checks the boxes ("A count must be 0 or more kg"; nothing differs: "Nothing to change: the counts match the stock"), then asks "Set the stock of 3 items to the counted kg?" (**Save count**). Each changed item gets a Set adjustment with reason Physical count; an item counted up from zero or below gets a cost as in B-STK-066. Toast "Stock count saved: 3 items".
- **Who:** owner, manager.
- **Status:** `As built` (#146)
- **Source:** `stock.js` (`openStockCount`), `stock-adjust.js` (`stockCountPlan`)

## Stock: Not selling (dead stock)

### B-STK-075 Not selling list
- **Behavior:** Items with stock above 0 and no sale (wholesale or retail) in the chosen days. "No sale in" 30 / 60 / 90 days (default 30, kept on this phone). Items never sold whose stock all came in less than that many days ago are left out (too new). Only bills already on the phone are used (no extra reads).
- **Who:** owner, manager with Profit and Stock value on ("Only owner or manager can see this" otherwise).
- **Status:** `As built` (#48)
- **Source:** `www/js/utils/dead-stock.js` (`findDeadStock`, `DEAD_STOCK_DAY_OPTIONS`), `stock.js` (`renderDeadStock`)

### B-STK-076 Not selling order
- **Behavior:** Last sale oldest first (no sale in the loaded bills first), then last purchase oldest first (none first), then the higher ≈₹ value, then the name.
- **Who:** owner, manager.
- **Status:** `Decided` (D-030)
- **Source:** #584, `dead-stock.js` (`byOldestSale`)

### B-STK-077 Not selling rows and summary
- **Behavior:** Summary: "5 items · ≈ ₹42,300 in stock" and "Using bills since 1 Nov (39 days). "> 39 days" = no sale in that time." (or "Using all bills."). Each row: name; "Last sale: 45 days" / "today" / "> 39 days" / "never"; "Last purchase: …" the same way; kg at one decimal in red; "≈ ₹12,000"; "avg ₹24.3/kg". A "*" after the last sale with the note "Loaded bills cover only 20 days, so a sale up to 30 days ago may not be counted." when the window is shorter than the days chosen. None: "Every item in stock sold in the last 30 days". Error: "Failed to load".
- **Who:** owner, manager.
- **Status:** `As built` (#48; S6)
- **Source:** `stock.js` (`renderDeadStock`), `dead-stock.js` (`daysSinceLabel`)

## Rate chart (item page and Rate trends)

### B-STK-078 Who sees the rate chart
- **Behavior:** The rate chart is part of an item's page (Insights › item, opened from Items & rates › Item details ›, Insights › Items or old Rate trends links). Only owners and managers see it; an item not on Items & rates (old bills only) has none. Every old Rate trends / Product traffic route opens the item page.
- **Who:** owner, manager.
- **Status:** `Decided` (D-052, D-059)
- **Source:** #624, `www/js/modules/insights.js` (`renderItem`), `www/js/ui/navigation.js`, `role-access.js` (`SECTION_TABS`)

### B-STK-079 Two lines per rate: from bills and your rate
- **Behavior:** For Purchase, Retail and Wholesale: a thick solid line "From bills" (बिल से) = the kg-weighted average rate of the bill lines (Σ kg × rate ÷ Σ kg) per period, for the whole range; a period without bills is a gap, never 0. A thin step line "Your rate" (आपका रेट) = the first rate in the item's list on Items & rates, rebuilt from the rate history, drawn only from when recording began (the cutoff). The line under the legend explains which style is which (not a toggle).
- **Who:** owner, manager (kinds they see).
- **Status:** `Decided` (D-043, D-050)
- **Source:** #614, `www/js/ui/rate-chart-view.js` (`drawRate`), `www/js/utils/rate-chart.js` (`chartPoints`, `setRateFor`), RT1, RT2

### B-STK-080 "Your rate now" line
- **Behavior:** Above the chart: "Your rate now: Purchase ₹20 · Retail ₹24 · Wholesale ₹21.8" — only kinds with a rate that the role sees; whole rupees without decimals, else one decimal. Hidden when none.
- **Who:** owner, manager.
- **Status:** `Decided` (D-050)
- **Source:** `www/js/modules/rate-trends.js` (`renderCurrentRates`), `rate-chart.js` (`rateNow`)

### B-STK-081 Days, weeks or months
- **Behavior:** Days when the shown range is ≤ 95 days and some of it is covered by bills on the phone (weeks for the part before them, e.g. before a carried history's cutoff); weeks up to 3 years; months beyond. Weeks run Monday to Sunday (IST).
- **Who:** owner, manager.
- **Status:** `Decided` (D-043, RT-DAY)
- **Source:** `rate-chart.js` (`pickGranularity`, `mixedPoints`)

### B-STK-082 Margin band and below-cost mark
- **Behavior:** While all three kinds are shown, the band between the actual buy line and the actual sell rate (retail + wholesale, kg-weighted) is shaded green, red where sold below cost; a period sold below cost gets a small red triangle at the foot of the plot. Hidden when any kind is switched off or hidden for the role.
- **Who:** owner, manager seeing all three kinds.
- **Status:** `Decided` (D-043, RT3)
- **Source:** `rate-chart-view.js` (`drawRate`)

### B-STK-083 Kg bought and sold chart
- **Behavior:** Under the rate chart, on the same time axis: "Kg bought and sold (from bills)" as bars per period (Bought, Sold side by side). Big numbers on the axis use lakh ("1.2 L"). With no kg: "No data", or before the history from bills is built "Kg by month shows once the history from bills is built. Insights › Items has the kg of the bills loaded now."
- **Who:** owner, manager.
- **Status:** `Decided` (D-043)
- **Source:** `rate-chart-view.js` (`drawKg`), `rate-trends.js` (`drawCharts`)

### B-STK-084 Series chips
- **Behavior:** Legend chips Purchase · Retail · Wholesale and Bought · Sold show or hide a series; at least one of each group stays on; the axes rescale and the tooltip follows. The choice lasts for the visit only. A kind the role does not see has no chip.
- **Who:** owner, manager.
- **Status:** `Decided` (D-050, D-079)
- **Source:** `www/js/ui/chart-series.js`, `rate-chart-view.js` (`toggleSeries`, `syncSeries`)

### B-STK-085 Range chips and Reset
- **Behavior:** Chips **1M · 3M · 6M · 1Y · All**, each ending today; 6M on a phone, 1Y on a computer (≥ 1024 px) by default. After a zoom or pan a **Reset** chip appears and returns to the chip's range.
- **Who:** owner, manager.
- **Status:** `Decided` (D-043)
- **Source:** `rate-chart.js` (`defaultChip`), `www/js/utils/chart-window.js` (`chipWindow`), `rate-chart-view.js` (`applyChip`, `reset`)

### B-STK-086 Chart gestures
- **Behavior:** Phone: tap shows the values at that point (tap the same point again to hide), hold and slide scrubs, sideways drag pans, two-finger pinch zooms, a vertical swipe still scrolls the page. Computer: hover shows values, click pins, drag across selects a range to zoom, Ctrl / ⌘ + wheel (or trackpad pinch) zooms, sideways scroll pans, double-click resets; keys ← → step points, + / − zoom, Esc hides. A tap outside the chart unpins. Zoom never goes below 5 days (day view) or 14 days, nor beyond the data. ⓘ: "Tap, or hold and slide, to see the values. Pinch or drag sideways to zoom and move. On a computer, drag across the chart or use Ctrl + scroll."
- **Who:** owner, manager (also Money's charts).
- **Status:** `Decided` (D-043, D-050)
- **Source:** #614, #622, `www/js/ui/chart-gestures.js`, `rate-chart-view.js` (`MIN_SPAN`)

### B-STK-087 Shared tooltip
- **Behavior:** One tooltip and crosshair for both charts: the date (DD-Mon-YYYY, a month name for month points), then per shown kind "Purchase: bills ₹26.7 · your rate ₹28.0", "Margin ₹3.2/kg" (all kinds shown), and "Bought 1,234.5 kg · Sold 980.0 kg". Rates to one decimal.
- **Who:** owner, manager.
- **Status:** `Decided` (D-043, D-050)
- **Source:** `rate-chart.js` (`tipModel`, `rateTip`, `kgTip`), `rate-chart-view.js` (`renderTip`)

### B-STK-088 Insight callouts
- **Behavior:** Above the chart at most three one-line callouts for the shown range, largest ₹ effect first: **Margin** "Margin ₹3.2/kg" (or "Margin: retail ₹4.1 · wholesale ₹1.8 /kg" when they differ by ≥ ₹2) with "▲₹0.4 vs last month / previous 3 months / previous 6 months / previous year" when it moved ≥ ₹0.05 (not for All or a zoomed range); **Discount leak** "Sold ₹1.5/kg below your rate on 820.0 kg = ₹1,230" (lowest preset rate in effect; lines ≥ ₹0.10/kg under it; from ₹100; "Since 1 Nov: …" when the range reaches before the loaded bills); **Stale rate** "Buying ₹2.0/kg dearer since you last changed Retail (12 Nov)" with **Update rate ›** (≥ 3 % and ≥ ₹1/kg, ≥ 7 days after the change, against the 28 days before); **Season** "Usually cheapest in Mar–Apr (₹21.4 avg)" (≥ 12 months of purchases, ≥ 3 % below average; not on the item page). Each needs at least 3 bills on each side. Margin and stale rate only when all kinds are visible to the role.
- **Who:** owner, manager.
- **Status:** `Decided` (D-043, D-075 for "Since", RT-INS)
- **Source:** `rate-chart.js` (`INSIGHT_RULES`, `rangeMargin`, `discountLeak`, `discountLeakLoaded`, `staleRate`, `seasonTip`, `rankInsights`), `rate-trends.js` (`renderInsights`)

### B-STK-089 Tapping a callout
- **Behavior:** Stale rate's **Update rate ›** opens the item sheet over the page; a leak jumps the chart to its worst line and shows the values there; a margin callout shows the latest point; a season callout scrolls to the same-months chart.
- **Who:** owner, manager.
- **Status:** `Decided` (D-043)
- **Source:** `rate-trends.js` (`insightTap`, `openItemRates`)

### B-STK-090 Rate history from bills: build and roll forward
- **Behavior:** The chart's history from bills is built once over all bills. Before it is built, the owner sees "Rate trends need a one-time history built from all your past bills." with "Build history from all bills — uses about N reads once", "Reads per day for this" 5,000 / 10,000 (default) / 20,000, and "The free limit is 50,000 reads a day…"; the confirm says how many reads and days it takes. It pauses at the day's reads or a quota stop ("Paused: today's share of reads is used. Tap Continue tomorrow.") and resumes with **Continue**. Others read "Rate history hasn't been built yet. Ask the owner to open this page and build it once." Afterwards owner/manager phones keep the current and previous month (and an older bill's edit or delete) up to date from loaded bills, at most every 6 hours, online only. A history carried from the old app cannot be rebuilt ("This history was carried from the old app. Rebuilding would erase it, so it is off.").
- **Who:** build owner only; roll-forward owner and manager phones.
- **Status:** `Decided` (D-043, D-076)
- **Source:** `rate-trends.js` (`renderStatus`, `startBackfill`, `runBackfill`, `rollForward`), `www/js/utils/rate-trends.js` (`READ_BUDGET_OPTIONS`)

### B-STK-091 Item picker order on the standalone chart
- **Behavior:** When the chart opens without an item (old Reports switch), an Item picker lists items by usage, with items flagged ⚠ (a discount leak in the last month) or ▲ / ▼ (a stale rate) first, worked out from loaded bills and rate changes kept on the phone (no reads). That view also has Weekly / Monthly, Chart / Table, "Next weeks (estimate)" and "Same months in earlier years".
- **Who:** owner, manager.
- **Status:** `Decided` (D-043)
- **Source:** `rate-trends.js` (`fillItemPicker`, `itemFlag`), `www/templates/rate-trends.html`

### B-STK-092 Same months in earlier years
- **Behavior:** A chart of the monthly rate (Purchase, or Sale = retail + wholesale) of up to 5 most recent years over Jan–Dec, this year drawn thicker; hover / tap a month to see each year's rate.
- **Who:** owner, manager (Sale only when both retail and wholesale are visible).
- **Status:** `As built` (#65)
- **Source:** `rate-trends.js` (`drawYearChart`, `yearKind`)

### B-STK-093 Next weeks estimate
- **Behavior:** For 4 / 6 / 8 weeks (default 6): per kind "▲ Purchase: Usually goes UP at this time of year" (DOWN / about the same within ±2 %), with High / Medium / Low confidence and "N years of data"; needs at least 2 years; else "Not enough history yet to show rate trends". Note: "Estimate from your own past bills and the rates on Items & rates — not a guarantee."
- **Who:** owner, manager.
- **Status:** `As built` (RT5)
- **Source:** `rate-trends.js` (`renderOutlook`), `utils/rate-trends.js` (`seasonalOutlookCombined`)

## Period compare (Money and Insights)

### B-STK-094 Compare with a second period
- **Behavior:** Under the period row, "Compare with…" offers Off, Last month, This month, Last year, This year, Last FY, This FY, Last 30 days, and "Choose dates…" (two date boxes up to today and **Show**; "Pick both days, up to today." when one is missing). On a phone these controls sit behind a closed "Compare & share" button; on a computer they always show. Where period B counts: on Money only Profit's ▲▼ (B-CASH-092, B-CASH-093); on Insights only the Items tab (B-INS-051).
- **Who:** people who may open Money or Insights.
- **Status:** `Decided` (#140, CMP-AB)
- **Source:** `www/js/ui/period-compare.js` (`compareBarHtml`, `COMPARE_PRESETS`, `applyDates`, `toggleCompareBar`)

### B-STK-095 Saved ranges follow the person
See B-INS-052.

### B-STK-096 Comparison table and period summary
- **Behavior:** Money has no comparison table or A-vs-B card (D-050): a chosen period B only becomes the baseline of Profit's ▲▼ (B-CASH-092). The comparison reaches the period summary, which goes to WhatsApp ("*Summary: Nov 2026*", "vs Oct 2026", one line per figure: Sales, Purchases, Business expenses, Profit (earned), Money in − out, with the ₹ change and % "▲ 12%", "＝" about the same, "—" when unknown) or prints as a receipt image (B-CASH-093).
- **Who:** Money users; Profit row per Profit switch.
- **Status:** `Decided` (CMP-AB, D-050)
- **Source:** `period-compare.js` (`summaryLines`, `summaryText`, `summaryCanvas`), `www/js/modules/money.js` (`renderCompare` always called without a period B)

## Anomalies

### B-STK-097 Who sees anomalies
- **Behavior:** Anomalies (गड़बड़ियाँ) is a page in More › Manage, and the Day report card on Today. Only owners and managers see them; anyone else reaching the page reads "Only the owner or a manager can see this page."
- **Who:** owner, manager.
- **Status:** `Decided` (D-079)
- **Source:** `page-registry.js` (`anomalies`), `www/js/modules/anomalies.js` (`init`, `canSee`), `firestore.rules` (`anomalies` read: managers)

### B-STK-098 What is flagged and how serious
- **Behavior:** High: Extreme rate confirmed, Bag over 100 kg confirmed, Zero rate, Zero weight/quantity, Payment does not match total, No payment recorded, Due without a name, Saved past a block, Big cash difference, Bill deleted permanently, Changes refused again and again, Number check: bill split / payments / due not stored on the bill / cash drawer. Medium: Rate far above / below usual, Sold below cost, Sold with cost not known, Sold more than stock, Possible duplicate bill, Bill dated in the future, Backdated bill, Cash count differs, Expected cash below ₹0, Cash not counted at close, Due written off, Large stock adjustment, Old bill edited, Bill edited after payment, Bill deleted, Expense deleted (permanently or not), Number check: stock value / bill dates / stock below zero. Low: Round-number line, Stock adjusted without reason, Night-time entry, Sign-in from a new phone, Tried to change several old bills.
- **Who:** owner, manager.
- **Status:** `As built` (#187, #37, #124, #160)
- **Source:** `www/js/utils/anomalies.js` (`ANOMALY_TYPES`)

### B-STK-099 Stock and rate rules in the scan
- **Behavior:** A scan re-checks saved bills with the save-time rules (rates against the usual rate of the last 30 days, zero rate / weight, payment split, due without name, duplicates, dates) and adds: rate / bag confirms stored on lines; "Round-number line" (a line total of ₹1,000 or more, a multiple of ₹100, with a rate that is not a quarter-rupee); a "Night-time entry" between 22:00 and 05:00 IST; an edit more than 1 day after entry; an edit after a due payment; due write-offs; cash closes; stock adjustments over 20 kg or without a reason. Oversell comes only from the flag saved with the bill (today's stock says nothing about the past). Below cost is not taken from the saved flag (its average may be one an oversold item can't back): it comes from Today's replay (B-STK-109, D-127); an open one stored from a saved flag (an older app) is not shown. "Sold more than stock" is dropped for an item whose stock was never set before that sale.
- **Who:** owner, manager.
- **Status:** `As built` (#187, F15); below cost `Decided` (D-127)
- **Source:** `anomalies.js` (`detectAnomalies`, `recheckBill`, `roundLines`, `ANOMALY_DEFAULTS`, `withoutUnstockedOversell`)

### B-STK-100 Deletes and back-dating by people other than owners
- **Behavior:** A bill or expense deleted (voided) by anyone except an owner is flagged medium with who, the amount and the reason; an owner's delete is not flagged. A bill entered on a later day than its date is "Backdated bill" from 1 day back for anyone but an owner (owners follow the shop's back-date limit). Until a phone knows who the owners are it flags no void.
- **Who:** owner, manager.
- **Status:** `Decided` for deletes (owner, 1 Nov: no approval, but flagged; docs/role-permissions.md); back-dating `As built` (#147)
- **Source:** `anomalies.js` (`detectAnomalies`, `billTime`, `voidedByOthers`)

### B-STK-101 When scans run
- **Behavior:** Once per IST day per person and phone, a few seconds after start, an owner's or manager's phone scans from its last scanned day (at most 7 days back) to today over the bills already loaded, and stores new findings; only the owner's scan reads the audit log. Today's card shows live findings at once and rechecks stored reviews at most every 30 minutes (2 minutes for the page). Nothing is written when the stored records cannot be read (so a review is never overwritten).
- **Who:** owner, manager phones.
- **Status:** `As built` (#187)
- **Source:** `anomalies.js` (`dailyScan`, `scheduleDailyScan`, `refreshDayReport`, `REPORT_TTL_MS`, `STORED_TTL_MS`), `planAnomalyWrites`

### B-STK-102 What is left out of the list
- **Behavior:** The checks of a deleted bill leave the Day report and the list (the record of the delete stays). Checks of a bill kind whose rates the role does not see are not shown. Old-app opening records, SAMPLE and deleted bills are never scanned as activity.
- **Who:** owner, manager.
- **Status:** `Decided` (U-28; D-079; D-049)
- **Source:** `anomalies.js` (`withoutVoidedBillChecks`, `mergeVisible`)

### B-STK-103 Day report on Today
- **Behavior:** A one-line card "Day report" (आज की रिपोर्ट), closed every time the app opens (a tap opens it until the app closes). Closed it shows severity tags for today ("High 2", "Medium 1") and "Review N" when anything is open (today's or older), else "No issues", with "Something to review" when there is an open one or a High. Open: at most 3 open findings of today, "Nothing to review" / "No issues today", and **All anomalies (N) ›** to the page. A share icon offers "WhatsApp (text)" and "Share as image". App health is not on it.
- **Who:** owner, manager.
- **Status:** `Decided` (D-058)
- **Source:** `anomalies.js` (`drawDayReport`, `DAY_REPORT_KEY`, `shareDayReport`, `shareDayReportImage`)

### B-STK-104 Day report text
- **Behavior:** "*Day report* — 10 Dec 2026", shop name, Sales / Purchases with counts, Expenses, labour deducted and to pay (when any), "Money in · Money out", "Due received · Due paid", then "Anomalies: none" or "Anomalies: 5 (High 1, Medium 3, Low 1)", one bullet per type with its count, "Top items", "Top parties". The image is the same text, black on white.
- **Who:** owner, manager.
- **Status:** `As built` (#187)
- **Source:** `anomalies.js` (`buildDayReportText`), `modules/anomalies.js` (`dayReportCanvas`)

### B-STK-105 A finding's row
- **Behavior:** Each row: a severity dot and the type label (a status tag once reviewed), the reason ("Wheat: ₹25/kg is 2.1× the usual ₹12/kg"), then bill number, party, item, who, amount, date and time. Tapping it (or **Open**) opens the bill (History's sheet; "This bill is not loaded (older or deleted)" when not on the phone), the cash screen or Stock. Order: High first, then newest.
- **Who:** owner, manager.
- **Status:** `As built`
- **Source:** `modules/anomalies.js` (`rowHtml`, `openRef`), `utils/anomalies.js` (`sortAnomalies`)

### B-STK-106 Reviewing a finding
- **Behavior:** An open row has **Looks right** (सही है) and, in ⋯, **Open**, **Correct rate on this bill** (rate findings: opens the bill in its form to edit, within the edit window) and **I corrected it** (मैंने सुधारा). Looks right / I corrected it ask for an optional note (up to 300 characters) and save who and when; toast "✓ Saved". A reviewed row offers **Reopen** ("Reopened"). A review needs the server ("Not saved. …" on failure). Findings are never deleted from the app; a reviewed one stays reviewed when found again.
- **Who:** owner, manager.
- **Status:** `As built` (#187, #40; U-01 for Correct rate)
- **Source:** `modules/anomalies.js` (`review`, `correctRate`), `utils/anomalies.js` (`planAnomalyWrites`, `mergeAnomalies`)

### B-STK-107 Anomalies page filters
- **Behavior:** One "Filters" chip ("Filters · Last 7 days", "Filters (2) · Last 7 days") opens: Dates (Today, Yesterday, Last 7 days [default], Last 30 days, Last 90 days), Type (All types, grouped: Rates and weights, Stock, Payments and dues, Changes and deletes, Cash, Log ins and timing), Severity, Status (Open [default], Looks right, Corrected, All), User (those in the loaded range), Item (contains). Only a dates change reads again; 200 records a read with **Load more**. Summary: "12 shown · 4 Dec – 10 Dec · High 2 · Medium 7 · Low 3". None: "No anomalies for these filters".
- **Who:** owner, manager.
- **Status:** `As built` (U-74)
- **Source:** `www/templates/anomalies.html`, `modules/anomalies.js` (`renderFilterChip`, `applyFilters`, `loadPage`, `PAGE_SIZE`)

### B-STK-108 Patterns tab
- **Behavior:** **Patterns** shows, for the filtered list: Per day by type (stacked bars, up to 120 days), Item × type (top 10 items, darker = more), By user (total, high, most common type), By hour of day (IST), and Repeat offenders (items, users, parties seen on 2+ different days, top 10, "6× on 3 days").
- **Who:** owner, manager.
- **Status:** `As built` (#187)
- **Source:** `utils/anomalies.js` (`anomalyPatterns`), `modules/anomalies.js` (`renderPatterns`, `drawTrend`)

### B-STK-109 Data problems from Today
- **Behavior:** Today hands over today's data problems: each bill of today (and yesterday, for the Day report only) sold below a known cost as "Sold below cost" ("Mahua Naya: sold below cost, −₹18", amount = ₹ lost, opens the bill; the same record as Today's Needs attention line, D-127), and items that look sold below cost while their cost is in doubt (a doubtful purchase rate, stock added without a rate, sold beyond stock, or the item sold beyond stock this month) as "Sold with cost not known" ("Cost uncertain for Rice: …"), one per doubtful purchase bill (else per item, opening Stock), dated by the sale; in the Day report and the list. Both are stored only once reviewed; yesterday's "Sold below cost" (worked out again) still counts in "Review N". An open "Sold below cost" record of yesterday or today that the replay no longer finds is left out.
- **Who:** owner, manager.
- **Status:** `Decided` (D-052, D-127, I8-DOUBT)
- **Source:** `utils/anomalies.js` (`costDoubtAnomalies`, `belowCostAnomalies`, `withoutUnownedBelowCost`), `modules/anomalies.js` (`setDataProblems`, `mergeVisible`)

## Number checks

### B-STK-110 Number checks on Diagnostics
- **Behavior:** Diagnostics › **Number checks** (आँकड़ों की जाँच): "Checks that the numbers in the app add up, using the bills already loaded on this phone." **Run checks** runs AC1 stock value adds up, AC8 no item below zero, AC2 bill total = cash + online + due, AC3 paid at billing + later payments, AC4 every bill has a readable date, AC5 each bill's due is stored, AC6 today's cash drawer. Each card: "All correct", "N to fix" with a table (Bill / item · Should be · Found · Difference, 20 rows then "…and N more"), or "Not checked" (AC1 / AC8 need the full history: "Needs the full history. Open Statements and tap “Load older bills”, then run again."; AC6 "No cash session today."). Gaps up to ₹1 pass. Nothing is read from the server. Above the cards one box names each failed check by its id with its first difference in words and both numbers, e.g. "AC8 Teel is at −20 kg: sold more than bought. Enter the missing purchase or count the stock. (+2 more)" or "AC2 Retail · R-12 · … — Bill total = cash + online + due: expected ₹500, found ₹400"; with none failed "All checks that ran are correct." (D-100). An item sold beyond stock is listed by AC8 while it is below zero; AC1 counts its kg sold beyond stock at ₹0 and leaves the refilled shortfall out of the value (F8), so it no longer fails for good once the item is back above zero (D-100).
- **Who:** owner, manager.
- **Status:** `As built` (#216)
- **Source:** `www/js/modules/diagnostics.js` (`runNumberChecks`, `renderNumberChecks`), `www/js/utils/number-checks.js` (`NUMBER_CHECK_TOLERANCE`, `MAX_ROWS`)

### B-STK-112 Stock check under Number checks
- **Behavior:** Under Number checks (only on that tab), a **Stock check** card for the period chosen on Money ("For 1–10 Dec 2026, the period chosen on Money"): Stock at the start, + Purchases (at line rate), − Cost of what was sold, ± Stock corrections, = Stock at the end, each opening its breakdown; then "✓ Stock adds up", "Off by ₹X: goods sold beyond stock (see ⓘ by Profit)." when the Profit ⓘ explains it (D-099), else "Stock doesn't add up by ₹X: …" (more than ₹1; opens why); then **Purchases** (after labour, ⓘ). Before the loaded bills: "Older bills are not loaded…". The sold-beyond-stock note in Money › Profit's ⓘ links here (**Stock check ›**) when the gap shows. Figures are Money's (its summary); nothing is read.
- **Who:** owner; manager with Stock ₹ value.
- **Status:** `Decided` (D-096; was Money › Profit's Stock check, B-CASH-112).
- **Source:** `www/templates/diagnostics.html` (diagStockCheck), `www/js/modules/diagnostics.js` (renderStockCheck, openStockCheck), `www/js/modules/money.js` (stockCheckHtml).

### B-STK-111 Daily number checks become flags
- **Behavior:** Once a day, when an owner's or manager's phone is idle (at least 30 s after start), online and the stock and data are confirmed by the server, the checks run by themselves; each mismatch row becomes one anomaly "Number check: …" filed under its bill (opens it), item (opens Stock) or cash day, e.g. "Rice is at −25 kg: sold more than bought. Enter the missing purchase or count the stock." AC2, AC3, AC5, AC6 are high, the rest medium. A mismatch already stored is not written again (its review is kept); at most 50 new flags a run, high first.
- **Who:** owner, manager phones.
- **Status:** `As built` (#160, #161)
- **Source:** `www/js/main.js` (`scheduleTipNumberChecks`), `www/js/utils/number-check-flags.js` (`numberCheckFlags`), `modules/anomalies.js` (`recordNumberChecks`)
