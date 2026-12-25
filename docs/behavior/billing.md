# Billing

> Part of the [behavior spec](README.md). Describes main as of 59933181 (10 Dec 2026).

Covers the Billing page (Purchase and Retail sale), the Wholesale page's bill form, saving, printing, the
printed slip, WhatsApp sharing, drafts and auto-save, editing and deleting a bill, voice billing, photo of
weights and the printer controls. Money definitions (BF-*, WS-*, BILL-*) are in
[calculations.md](../calculations.md); this file says what the user sees and what happens.

## Opening Billing

### B-BILL-001 Billing is open to every signed-in Aadhat person
- **Behavior:** The Billing page (Purchase and Retail sale) can be opened by every role; Roles & access has no switch to turn it off. Managers and members land on Billing when the app starts; the owner lands on Today. A reload keeps the page that was open, so a bill being typed stays on screen.
- **Who:** everyone signed in with Aadhat access.
- **Status:** `Decided` (D-079: Billing is always on in Roles & access).
- **Source:** `#650`, `docs/role-permissions.md` (start page table), `www/js/utils/page-registry.js`.

### B-BILL-002 Purchase | Retail sale switch
- **Behavior:** The top of Billing has a two-button switch, **Purchase** and **Retail sale** (खुदरा बिक्री), each with a small coloured dot (Purchase blue, Retail green). The pressed button shows which form is open. Opening Billing from the menu or bottom bar always starts on Purchase, unless a saved bill is open for editing (then its own form stays). Switching forms keeps what was typed in each form (each form has its own lines, weights and boxes) and auto-saves the form being left. A bill open for editing belongs to its own form: while it is open, **Save** and **Save & print** on the other form save nothing and say "Purchase bill #N is open for editing. Save it or tap Cancel edit there first." (or "Sale #N …"); the edit stays as it was (D-117).
- **Who:** everyone with Billing.
- **Status:** `Decided` (D-077 for the dot colours; D-117 an edit belongs to its form); the rest `As built`.
- **Source:** `#640`, `www/templates/billing.html`, `www/js/modules/billing.js` (startFromNav, switchMode, editOpenInOtherForm).

### B-BILL-003 Floating field labels
- **Behavior:** Each field's name (Customer, Item, Rate, Weight, Notes) sits on the top edge of its box and stays there after typing. Item and Rate share one row (Item wider, about 1.25 : 1; Rate at least 7.5 rem so a rate like 1475.50 fits); Weight, the photo button (if on) and **Add** share the next row.
- **Who:** everyone with Billing.
- **Status:** `Decided` (D-010, D-069).
- **Source:** `#500`, `#647`, `www/templates/billing.html`.

### B-BILL-004 The ⋯ menu
- **Behavior:** Beside the Purchase | Retail sale switch, a ⋯ (More) menu holds **Drafts** (with its count; only shown when there are drafts), **Save draft**, a separator and **Clear** (last, in red). A small number on ⋯ shows how many drafts there are; it is hidden at 0.
- **Who:** everyone with Billing.
- **Status:** `As built`.
- **Source:** `#514`, `#522`, `www/templates/billing.html`, `billing.js` (updateDraftCount).

### B-BILL-005 Desktop: focus starts on Item
- **Behavior:** On a computer (wide screen with a mouse), an empty new bill puts the cursor in the Item box. On a phone nothing is focused, so the keyboard does not cover the form.
- **Who:** everyone with Billing.
- **Status:** `As built`.
- **Source:** `#117`, `billing.js` (focusFirstItem).

### B-BILL-006 Keyboard shortcuts
- **Behavior:** On a computer, **Ctrl+S** presses the open bill's Save and **Ctrl+P** its Print (Purchase, Retail sale, and Wholesale when its form is shown). They do nothing while a dialog is open, with Shift held, or on a held-down key repeat. The Enter key never saves or prints.
- **Who:** everyone with Billing / Wholesale.
- **Status:** `As built`.
- **Source:** `www/js/utils/keyboard-shortcuts.js` (resolveShortcut), `www/templates/billing.html` (data-kbd).

## Customer (party) name

### B-BILL-007 Party label is "Customer" on both forms
- **Behavior:** The name box reads **Customer** (ग्राहक) on Purchase and on Retail sale (and Wholesale). The placeholder is "Name". The same word is used on the slip, the WhatsApp text and the picture.
- **Who:** everyone.
- **Status:** `Decided` (D-009).
- **Source:** `#522`, `#519`, `www/js/i18n/en.js` (`ui.billing.supplier_label`, `ui.billing.customer_label`).

### B-BILL-008 "needed if anything is due" note on the name box
- **Behavior:** Once the Due box holds more than ₹0, the name box's label adds "needed if anything is due" and the box is marked required. With Due empty or 0 the note is hidden.
- **Who:** everyone.
- **Status:** `As built`.
- **Source:** `#514` (U-34), `www/js/ui/bill-highlight.js` (markPartyNeeded).

### B-BILL-009 Name suggestions while typing
- **Behavior:** Typing in the name box lists up to 5 names already used on the bills loaded on this phone (purchases on Purchase, retail sales on Retail sale), with what is open on each: "owes ₹200" (retail), "we owe ₹200" (purchase) or "no dues". Latin and Devanagari spellings find each other ("ramesh" finds "रमेश कुमार"). Tap a name, or pick with ↓ ↑ and Enter; Esc or Tab closes the list. Nothing extra is read from the internet. With a phone keyboard (or its own 🎤) the list follows letter by letter.
- **Who:** everyone.
- **Status:** `As built`.
- **Source:** `#425` (#139), `www/js/ui/party-suggest.js` (showSuggestions).

### B-BILL-123 Phone under the name
- **Behavior:** Purchase, Retail sale and Wholesale have an optional **Phone** box (फ़ोन) in the party card (a `.panel.panel-pad` like the line card, so their field edges line up; on a phone under the name, after the name's own lines: the existing due, "Did you mean"; from 600 px Customer ≈ 60% | Phone ≈ 40% | 🎙 on one row, the lines under them across the card; tab order Name → Phone → 🎙 → Item): a 10-digit mobile number ("Mobile number"). Spaces, dashes and +91 / 0 are taken out ("+91 98765-43210" → 9876543210). A UPI ID goes in the bill's note (owner, 24 Dec): typed here it shows "UPI ID? Put it in the note." (यूपीआई आईडी? नोट में लिखें।) and is kept as typed in `customerContact`, never as `customerPhone` or `customerUpi` (no new `customerUpi` is written). Anything else shows "Not a 10-digit mobile number. It is saved as typed." when the box is left; it never stops the save. A number is saved on the bill as `customerPhone`, anything else as typed in `customerContact` (used by nothing but the edit, never printed); the printed bill shows the number under the name as "Phone: 98765 43210". An old bill's `customerUpi` is kept on an edit. The printed bill shows the UPI ID (an old bill's `customerUpi`, else the first in the note) alone under the phone as "UPI: name@bank" (यूपीआई: …) on every bill kind, Wholesale included, even without Print in bill (never the rest of the note), unless the note printed on the bill already has it (D-123 amended 24 Dec, B-BILL-078). When a name is chosen or typed and the box is empty, the latest loaded bill of that party (the same party, or an old "Name - Number" bill under that name) with a mobile number fills it (never a UPI ID), unless that party's bills carry two different ones; it never replaces what was typed or picked, a filled number goes again when the name changes to a party with none, and Save, Print and Share work it out again for the name on the form (Ctrl+S in the name box, a draft put back). Nothing is read from the internet for it. Editing a bill shows its phone; drafts and the auto-save keep it. Old bills are never rewritten.
- **Who:** everyone.
- **Status:** `Decided` (D-123).
- **Source:** `www/templates/billing.html`, `www/templates/wholesale-sales.html`, `www/js/utils/party-contact.js`, `www/js/ui/party-phone.js`.

### B-BILL-124 The WhatsApp toggle beside Phone, WhatsApp to group and Save to contacts after a save
- **Behavior:** **The customer's WhatsApp toggle** (D-133) on Purchase, Retail sale and Wholesale: a button at the end of the Phone row, labelled "Send bill to customer on WhatsApp" (ग्राहक को WhatsApp पर बिल भेजें; `aria-label`, tooltip, `aria-pressed`), the 🎤's size (48 px wide, as tall as the fields) and, on a phone, right under it (same x); from 600 px in the fields' row after Phone, before the 🎤 (Wholesale has no 🎤: the toggle ends the row). Always shown, never hidden, so the layout doesn't move: enabled only while the Phone box holds a valid 10-digit mobile number (never a UPI ID or other text), else greyed and off (`aria-disabled`), and a tap shows "Enter a mobile number first" (पहले मोबाइल नंबर डालें) and changes nothing. Enabled, one tap switches it ON (WhatsApp green, a white icon, a check badge; "Will send on WhatsApp after save") or OFF (outlined, a muted icon; "Won't send on WhatsApp"), at once. A number taken away greys it and sends nothing; the choice comes back with the number. One tick row under the Customer | Phone row, from the fields' left edge, after the Phone's hint and known-number line (D-131): **WhatsApp to group (name)** and **Save to contacts**, each shown only when it applies, on one line when they fit, else wrapping, each a labelled 44 px row; with neither shown the row is hidden and takes no room. The 🎤 stays beside the name, as tall as the fields. ON, after **Save** or **Save and print** succeeds, the saved bill's picture opens in that number's chat **with no text**; if the picture can't be sent, no text goes instead ("The bill picture could not be sent. The bill is saved."). Nothing when the saved number is not the one switched on for. **The group's** (WhatsApp ग्रुप में) reads "WhatsApp to group (Family)" with the group's name, and shows only while a name is set in Settings › Billing tools › **WhatsApp group** (`bahi.waGroupName`, per phone); with no name it is hidden and sends nothing. Ticked, WhatsApp opens with the same picture (and its caption, B-BILL-085) and asks whom: the person picks the group, as no app can open a WhatsApp group; "In WhatsApp, pick {name} and tap Send." shows. With both ticked in the Android app the customer's chat opens first and the group follows when the person is back in Bahi; away for more than 10 minutes (or WhatsApp not seen opening within a minute), it is not opened and, once back, "Not sent to the group yet: tap WhatsApp on the saved bill to send it." shows. Both are sent after the printing finishes or is skipped, also for a bill saved on this phone only; never a draft, never marked COPY, never for a save that failed or was not confirmed. A new bill, a draft or auto-save put back, and the first bill after the app opens start with the last choices on this phone (`bahi.sendWhatsApp`, `bahi.sendWaGroup`, off the first time; a tap on the toggle is remembered there too); a saved bill opened to edit (or an unsaved edit put back) starts with both off, and they can still be switched on. Android's share sheet without WhatsApp, the browser's share or download elsewhere. A browser allows a share only right after a tap: when that has passed (a slow save or print, or the second of two), nothing is shared and "Saved. To send it on WhatsApp, tap WhatsApp on the saved bill." shows. Two saves in a row share one after the other. The person still taps Send in WhatsApp (an app can't send it). **Save to contacts** (फ़ोन के संपर्क में सेव करें) shows only in the Android app, for roles with Phone contacts on, for a mobile number not in the phone's contacts: with the Contacts permission granted the contacts are read to check (cached a minute); without it nothing is read or asked and the tick shows. A new bill and every new number start with the last choice on this phone (`bahi.saveContact`, on the first time); a saved bill opened to edit (or an unsaved edit put back) starts with it off. A refused permission turns the tick off and remembers that, so later saves don't ask again until it is ticked again (#729). Ticked, after the save (before the WhatsApp share) the phone asks for the permission if needed, then adds a contact on the phone (no Google account) with the bill's name and the number (+91, mobile); a number there by then is skipped silently; a contact saved shows no message of its own; a refusal or failure shows a short message and never touches the bill; a bill with no name is not saved to contacts. The number goes only to the phone's contacts and WhatsApp: never to Ask, usage counters, logs or analytics.
- **Who:** everyone (Save to contacts: roles with the `contacts` permission).
- **Status:** `Decided` (D-126, D-129, D-131, D-133).
- **Known number:** a mobile number in the Phone box (typed or filled in) that a party on the loaded bills (`partyForPhone`: the latest bill with that `customerPhone` or old "Name - Number", no reads) or a phone contact (Android app, roles with Phone contacts on, only with the permission already granted) has under a name that isn't the form's (PARTY) shows a line under the box: "98765 43210 is saved as **Anil Bhaiya Aadhat**. Use this name?" (Hindi "यह नंबर 98765 43210, **…** नाम से सेव है। यही नाम लें?") with **Use** / **Keep mine** (यही लें / मेरा रखें). The bills' name comes first; a contact name that differs is a second line "In the phone's contacts: **…**" with **Use this**. Use puts the name in the name box; Keep mine hides it for that number on this bill. With the name box empty, a number just entered fills the known name without asking. Never for a UPI ID or an unknown number, never a modal; on a saved bill opened to edit only once its phone is changed. Save to contacts stays hidden for a number in the contacts.
- **Source:** `www/js/ui/bill-send-ticks.js`, `www/js/services/phone-contacts.js`, `www/js/utils/bill-send.js`, `www/js/modules/purchase.js`, `retail-sale.js`, `wholesale-sales.js`.

### B-BILL-010 "Did you mean …?"
- **Behavior:** After leaving the name box, a new name that no loaded bill uses but that is close to a known party shows "Did you mean Sita Devi?" (with the due when there is one: "Did you mean Sita Devi (owes ₹500)?"). **Use** puts the known name in; **Yes, it's right** hides it for that name for the rest of the session. It never stops the save. A line appearing under a finger still pressing (e.g. Save) waits until the press ends. The bill being edited is left out of the comparison.
- **Who:** everyone.
- **Status:** `As built`.
- **Source:** `#425`, `party-suggest.js` (renderNameHint).

### B-BILL-011 "Already owes" line
- **Behavior:** Under the name, a tappable line shows the party's open dues on the loaded bills of that kind: "📥 Already owes ₹X on N bills (oldest …)" on sales, "📤 We owe ₹X on N bills (…)" on purchases; amber once the oldest bill is past 30 days. A tap opens Dues filtered to that party ("Open in Dues"). A "Name - Number" with no bills under it falls back to the plain name's bills and says "“Ramesh” (older bills): …"; a plain name with nothing owed under it shows its older "Ramesh - 9876543210" bills the same way (when one number owes, or the one in the Phone box, D-123). The bill being edited is left out. It is information only, never blocks. While data comes only from the phone's cache it adds "· updating".
- **Who:** everyone.
- **Status:** `As built`.
- **Source:** `#166`, `www/js/ui/party-due-line.js`.

### B-BILL-012 Pick from phone contacts
- **Behavior:** The 👤 button beside the name picks a contact. The field gets **Name - Number** (first mobile number, Indian numbers as 10 digits; just the name or just the number when the other is missing), and that is the name saved on the bill. Android app: asks for Contacts permission on first tap; refused → says where to allow it. Chrome on Android: Chrome's contact list. Elsewhere: says picking contacts isn't available and focuses the name box.
- **Who:** roles with Roles & access › Phone contacts on (default on for managers and members).
- **Status:** `As built`.
- **Source:** `#495`, `docs/role-permissions.md` (`contacts`), `docs/pages/billing.md`.

## Item and rate

### B-BILL-013 Item picker order and archived items
- **Behavior:** The Item list is ordered by how often and how much each item was billed on that kind (shared by all phones; an item unused for 90 days keeps 10% of its score). Names show in Hindi when the app shows Hindi item names and the item has one. Archived items are left out, except for a bill line being edited or while weights are entered for that item. Adding an archived item's line shows "“X” is archived. Unarchive it on Items & rates to keep using it."
- **Who:** everyone.
- **Status:** `As built`.
- **Source:** `#123`, `billing.js` (loadItemsDropdown, getItemFrequency, keepSelection).

### B-BILL-014 Rate box and its pick list
- **Behavior:** Choosing an item empties the Rate box (placeholder "Pick"). A tap on Rate opens the app's own list of that item's set rates (Items & rates: purchase rates on Purchase, sale rates on Retail sale) with one chevron; typing keeps the number keypad and narrows the list; ↓ Enter picks, Esc closes. There is no browser datalist arrow. A role that may not see that kind's rates gets no list.
- **Who:** everyone; the list only for roles that see that kind's rates (D-079).
- **Status:** `Decided` (D-069, D-079).
- **Source:** `#647`, `#650`, `www/js/ui/pick-list.js`, `billing.js` (loadRates), `www/js/ui/rate-access.js` (billingRates).

### B-BILL-015 Number boxes accept Hindi digits
- **Behavior:** Digits typed on a Hindi keyboard (०–९) go into number boxes as 0–9. A number box ignores "e" and "+", and a mouse wheel over a focused number box leaves the box instead of changing the number.
- **Who:** everyone.
- **Status:** `As built`.
- **Source:** `#511` (U-84), `www/js/ui/number-input.js`.

## Weights, bags and packets

### B-BILL-016 Adding a bag / packet weight
- **Behavior:** Type a weight in **Weight** (kg) and tap **Add**: it becomes a chip and the box empties and keeps focus. A blank, zero or negative weight shows "Please enter a valid weight". Under the chips: "Packets N" and "Total X kg".
- **Who:** everyone.
- **Status:** `As built`.
- **Source:** `www/js/modules/purchase.js` (addWeight), `www/js/modules/retail-sale.js` (addSaleWeight).

### B-BILL-017 Enter in the Weight box
- **Behavior:** **Retail sale:** Enter adds the typed weight as a packet chip (as Add). **Purchase:** Enter adds the weight as a bag chip, and when that is the line's first and only bag it also runs **Add to bill** at once (so the line goes on the bill with that one bag, if an item and rate are set; otherwise the rate / item message shows).
- **Who:** everyone.
- **Status:** `As built` (see suspects).
- **Source:** `www/templates/billing.html` (data-onenter `billing.addWeight(true)` vs `billing.addSaleWeight()`), `purchase.js` (addWeight autoAddToBill).

### B-BILL-018 Weight chips look
- **Behavior:** Chips are a dense grid of equal cells (4 a row on a 360 px phone, more when wider), each weight at one decimal (45.0, 23.5) right-aligned, with a small × on each. The running total is at one decimal.
- **Who:** everyone.
- **Status:** `As built`.
- **Source:** `b44d1753`, `www/css/billing.css`, `purchase.js` (renderWeights).

### B-BILL-019 Removing a weight chip, with Undo
- **Behavior:** × on a chip removes it and shows "Removed 45.0 kg · Undo" for about 6 seconds. Undo puts it back (with its heavy-bag confirm).
- **Who:** everyone.
- **Status:** `As built`.
- **Source:** `#514` (U-06), `purchase.js` (removeWeight), `www/js/ui/undo-bar.js`.

### B-BILL-020 Heavy bag / packet confirm (over 100 kg)
- **Behavior:** Adding one bag (Purchase) or packet (Retail) weight above 100 kg (100.000 kg is fine; 100.001 kg asks) asks "Bag weight 485 kg — usually under 100 kg. Did you mean 48.5?" (title "Check the bag weight"; on Retail "Packet weight …", "Check the packet weight"). **Fix weight** is the default (Esc, Back and a tap outside also mean Fix): nothing is added and the weight stays selected in its box. **Yes, 485 kg** adds it and records who confirmed and when on the line. A retail weight typed with no packets (a line total) and wholesale kg are never asked. A heavy bag without a confirm (e.g. a restored bill) is asked at Add to bill. The owner sees each confirmed bag as "Bag over 100 kg confirmed" on the Day report and in Anomalies.
- **Who:** everyone; owner sees the anomaly.
- **Status:** `Decided` (owner, 8 Nov 2026; BF-BAGCHECK).
- **Source:** `#377`, `www/js/ui/rate-check.js` (checkBagWeight, confirmLineBags), `www/js/utils/calc/billing.js` (heavyBag).

## Add to bill and bill lines

### B-BILL-021 Add to bill (Purchase)
- **Behavior:** **Add to bill** needs an item ("Please select an item"), a rate above 0 ("Please enter a valid rate", shown at the Rate box) and at least one bag (a weight still typed in the box is added first; with none: "Please add at least one weight"). The line's kg is the sum of its bags, its packets the bag count, its amount kg × rate rounded to the rupee. After adding, the chips clear, the **item and rate stay** for the next line, the cursor goes to Weight and a toast says "Added Wheat to bill".
- **Who:** everyone.
- **Status:** `Decided` (#129 MONEY-ROUND: line amount to the rupee, half-up).
- **Source:** `purchase.js` (addToBill), `calc/billing.js` (computeLine).

### B-BILL-022 Add to bill (Retail sale)
- **Behavior:** Needs an item, a rate above 0 and either packet chips or a typed weight ("Please add weights or enter a quantity"). A weight typed with no chips is the line's total kg (one entry); typed with chips it is one more packet. After adding, the chips and rate clear, **the item picker goes back to the first item** and gets the focus; toast "Added Rice to sale".
- **Who:** everyone.
- **Status:** `As built`.
- **Source:** `retail-sale.js` (addToSalesBill).

### B-BILL-023 Extreme-rate confirm at Add to bill
- **Behavior:** When the rate is at least 5× the highest, or at most ⅕ of the lowest, of the item's rates on Items & rates for that kind (compared in whole paise; no set rate → no check), Add to bill stops with "Check the rate": "Wheat 15 kg × ₹260 = ₹3,900. Today's rate ₹26 would give ₹390." **Fix rate** (default; Esc) adds nothing and selects the Rate box. **Yes, ₹260 is right** adds the line and records who confirmed (`rateCheck`); that line is then not warned again as "far from usual". A role that may not see that kind's rates gets "… This rate is far from the usual rate." without today's rate. The owner sees each confirm as "Extreme rate confirmed" on the Day report and Anomalies. A line taken back unchanged, or an edited bill's existing line with the same item and rate, is not asked again.
- **Who:** everyone (members too); owner sees the anomaly.
- **Status:** `Decided` (OD-02).
- **Source:** `#377`, `rate-check.js` (checkLineRate, askRateCheck), `calc/billing.js` (extremeRate).

### B-BILL-024 Per-quintal rate typed as per kg
- **Behavior:** A rate 50× to 200× the usual (both included) reads as a per-quintal rate. At Add to bill the rate check adds "₹2,400/kg looks like a per-quintal rate. Usual rate ₹24/kg." and a primary **Use ₹24/kg** button, which puts rate ÷ 100 in the Rate box and adds nothing. On a bill line, the warning offers **Use ₹24/kg**, which changes that line's rate (kg kept, amount recomputed, old confirm dropped). Nothing changes without the tap.
- **Who:** everyone.
- **Status:** `As built` (BF-UNITSLIP).
- **Source:** `#511` (U-01), `rate-check.js`, `www/js/ui/bill-highlight.js` (rateFixButton), `calc/billing.js` (unitSlip).

### B-BILL-025 The bill's lines
- **Behavior:** "On this bill" appears once a line is added (hidden when empty). Columns: Item · Rate ₹/kg · Qty · Total · ×. Each line once: its bag / packet weights show as one small line under the item ("3 packets: 52.5 · 48.0 · 50.5"). Under the table: "Total packets N" (a retail line without packets counts 1 here).
- **Who:** everyone.
- **Status:** `As built`.
- **Source:** `#514` (U-18), `purchase.js` (renderBill), `www/js/ui/bill-line.js`.

### B-BILL-026 Tap a line to change it
- **Behavior:** Tapping a bill line takes it off the bill and puts its item, rate and weights back in the entry boxes ("Item loaded for editing"), keeping its heavy-bag confirms. If a complete line is already typed in the boxes, it is added first; if that add is stopped (e.g. Fix rate), the tapped line is not opened. A retail line saved without its weights gets its kg split evenly over its packets, else one entry.
- **Who:** everyone.
- **Status:** `As built`.
- **Source:** `purchase.js` (editBillItem), `retail-sale.js` (editSaleItem), `calc/billing.js` (weightsForEdit).

### B-BILL-027 Remove a line, with Undo
- **Behavior:** × on a line removes it and shows "Removed Wheat 151 kg · Undo" for about 6 s; Undo puts it back in its place. Only one Undo bar at a time; a new removal replaces it. Saving, clearing or switching the form hides it, and an Undo does nothing once the form holds another bill.
- **Who:** everyone.
- **Status:** `As built`.
- **Source:** `#514` (U-06), `purchase.js` (deleteBillItem), `undo-bar.js`.

## Totals and labour

### B-BILL-028 Purchase totals
- **Behavior:** **Purchase total** = sum of the line amounts (whole rupees). **Total payable** = Purchase total − labour. Both shown as whole rupees. The bottom action bar repeats the payable: a small "Payable" label over the amount in large bold figures.
- **Who:** everyone.
- **Status:** `Decided` (#129 MONEY-ROUND).
- **Source:** `purchase.js` (updateTotals), `calc/billing.js` (computePurchaseTotals, payableOnScreen).

### B-BILL-029 Retail totals
- **Behavior:** **Total receivable** = sum of the line amounts + the labour typed (B-BILL-031). "Sale total" (the lines alone) shows above it only while labour is above 0; without labour the two are the same and only Total receivable shows. The action bar shows "Receivable" over the amount.
- **Who:** everyone.
- **Status:** `Decided` (D-130: labour is added); hiding Sale total `As built` (U-59).
- **Source:** `retail-sale.js` (updateSaleTotals), `www/templates/billing.html`.

### B-BILL-030 Labour on a purchase
- **Behavior:** **Labour** is a switch, on by default. On: labour = the shop's labour rate (default ₹6) × heavy bags (bags above the heavy weight, default 30 kg; strictly above) on lines already added, in whole rupees. One line shows "7 bags × ₹6 = ₹42" (or "1 bag × …"); tapping it opens the amount box (shown as "−₹") with the rule "7 bags over 30 kg × ₹6 = ₹42" behind an ⓘ. A typed amount stays as typed and the line then reads "₹50 (changed)". Off: labour is 0 and its line and box hide. The saved labour is whole rupees, half-up (₹12.50 → ₹13).
- **Who:** everyone; the labour rate and heavy weight are set in Settings › Aadhat by the owner (or a manager with Aadhat settings).
- **Status:** `As built` (BF-LAB; rounding `Decided` #129).
- **Source:** `#522` (N-07), `purchase.js` (updateTotals, toggleLabourDetail), `calc/billing.js` (autoLabour).

### B-BILL-031 Labour on a retail sale
- **Behavior:** The Retail sale form has a **Labour** row above Total receivable: only an amount box (shown as "+₹"), **0 on every new bill**. Nothing fills it: no rate, no heavy-bag count, no switch, no working. The amount (whole rupees, half-up; blank is 0) is **added** to what the customer owes: Total receivable, the ticks, Rest → due, "₹X left", the small-difference rule, the saved total and the due all use it. A negative amount or text shows "Labour must be 0 or more. Leave it at 0 when there is none." at the box and stops Save, Print and Share draft for everyone. Labour alone is no bill (a line is still needed). Edit, drafts, the auto-save, Clear's Undo and Cancel edit's Undo keep it; Clear and a save put it back to 0. Changing it on a saved bill is in the edit record ("Labour: ₹20 → ₹50"). Older bills have none and read as before. Slip, picture, WhatsApp text and History show Labour only when above 0. It counts in sales, dues, money in and profit, never in an item's sales, rate or profit, stock, or Today's Labour (purchases). A voice "labour …" on a retail sale is not used ("Voice fills labour only on purchase bills, so it was not used."). Wholesale has no Labour row. Leaving the box shows the amount as saved (12.5 → 13). An app from before D-130 (clientVersion below 7: the rc33 APK and older) may not change the total or the labour of a sale that has labour: firestore.rules refuse it (D-131), so its "Save failed" leaves the bill as it was and the labour is never dropped; payments, voids and merges still work from any app.
- **Who:** everyone.
- **Status:** `Decided` (D-130, D-131); the refusal message, "+₹" and the voice line `As built`.
- **Source:** `retail-sale.js` (typedLabour, setLabour, tidyLabour, computeTotals), `firestore.rules` (saleLabourKept), `calc/billing.js` (readSaleLabour, computeRetailTotals), `utils/money.js` (saleLabour), `www/templates/billing.html`.

## Payment: Cash, Online, Due

### B-BILL-032 Payment rows always shown
- **Behavior:** Under "Payment": **Online**, **Cash**, "Total paid" (purchase) / "Total received" (sale), and **Due**, always shown, each amount row with a tick box. The action bar is the total, WhatsApp (Share draft), Save and Print (D-131).
- **Who:** everyone.
- **Status:** `Decided` (D-014).
- **Source:** `#534`, `www/templates/billing.html`.

### B-BILL-033 Tick boxes put the rest in a row
- **Behavior:** Ticking Online ("Rest by online"), Cash ("Rest in cash") or Due ("Rest as due") puts total − the other two rows (never below 0, whole rupees) in that row and leaves the others; with nothing left the box stays unticked and nothing changes. Unticking puts 0 in that row only. A row is shown ticked whenever it holds an amount above 0 (typed, Rest → due, a draft, an edited bill, voice). Hindi: बाकी नकद / ऑनलाइन / उधार.
- **Who:** everyone.
- **Status:** `Decided` (D-031).
- **Source:** `#579`, `www/js/utils/helpers.js` (applyPaymentTick), `calc/billing.js` (tickRest).

### B-BILL-034 "Not split yet" and Rest → due
- **Behavior:** While Cash + Online + Due does not add up to the bill (Total payable on a purchase, Total receivable on a sale) a row shows "Not split yet ₹X left" or "₹X extra" and a **Rest → due** button. Rest → due puts total − cash − online in Due (whole rupees) and ticks Due when not 0. When the split adds up the row hides, except when an advance is kept (B-BILL-035).
- **Who:** everyone.
- **Status:** `As built` (BF-SPLIT, BF-FILL).
- **Source:** `helpers.js` (showSplitRemaining), `calc/billing.js` (restInDue).

### B-BILL-035 Paid more than the bill: an advance
- **Behavior:** When cash + online is more than the bill, Rest → due puts the extra in Due as a negative amount, and the row reads "₹500 advance". The bill saves with a due below 0: the party's advance. A name is required for an advance, as for a due.
- **Who:** everyone.
- **Status:** `Decided` (D-072).
- **Source:** `#635`, `calc/billing.js` (restInDue), `www/js/utils/money.js` (dueNeedsName).

### B-BILL-036 Split must add up within ₹1
- **Behavior:** At Save / Print, Cash + Online + Due must equal the bill total within ₹1 (₹1 itself is fine). Otherwise the save stops with "Cash + Online + Due is ₹X less than the bill total. Add ₹X to Cash, Online or Due." (or "… ₹X more … Reduce it by ₹X."), shown at the payment rows. Nobody can save past it.
- **Who:** everyone (owner included).
- **Status:** `As built` (BF-SPLIT).
- **Source:** `www/js/utils/bill-checks.js` (paymentIssues, HARD_RULES), `calc/billing.js` (validatePaymentSplit).

### B-BILL-037 Small differences are ignored silently
- **Behavior:** A difference of less than the shop's amount (default ₹5; strictly less: ₹5 is not ignored) between the bill total and Cash + Online + Due is accepted with no message, on purchase, retail and wholesale: the bill saves and prints, Due stays as typed, and nothing about it appears on screen, slip or WhatsApp. The signed difference is stored on the bill (a rupee or more). Settings › Billing tools › **Ignore differences under ₹[5]** has a switch (on by default) and the amount (whole rupees 1–100; "Enter whole rupees from 1 to 100"). Off: the ₹1 rule alone. An edit that keeps the bill's total and split keeps its stored difference whatever the setting is now.
- **Who:** everyone billing; the setting by the owner or a manager allowed in Roles & access.
- **Status:** `Decided` (D-048).
- **Source:** `#621`, `calc/billing.js` (ignoreDiffUnder, editIgnoreUnder, buildPaymentSplit).

### B-BILL-038 A bill needs at least one payment row
- **Behavior:** A new bill with Cash, Online and Due all 0 stops at Save with "Please enter at least one payment method (Cash, Online, or Due)". Not checked on an edit.
- **Who:** everyone.
- **Status:** `As built`.
- **Source:** `bill-checks.js` (paymentIssues, `payment-none`).

### B-BILL-039 Name needed for a due or an advance
- **Behavior:** A bill with a Due other than 0 and an empty name stops with "Enter the name — a bill with Due needs a customer name." at the name box. Nobody can save past it.
- **Who:** everyone.
- **Status:** `As built` (#68).
- **Source:** `money.js` (dueNeedsName), `bill-checks.js` (`party-required`).

### B-BILL-040 Indian grouping in amount boxes
- **Behavior:** Cash, Online and Due show commas the Indian way (1,25,000) once the box is left, and plain digits while typing in it.
- **Who:** everyone.
- **Status:** `As built`.
- **Source:** `#511` (U-29), `number-input.js` (showAmount).

## Notes and the bill's date

### B-BILL-041 Notes behind "Add note"
- **Behavior:** Notes and **Print in bill** (बिल में छापें) are folded behind **Add note** (नोट जोड़ें). They open by themselves when the bill has a note (a draft, a restored or edited bill). Placeholder: "GPay name, number etc. (optional)".
- **Who:** everyone.
- **Status:** `As built`.
- **Source:** `#514`, `billing.js` (syncBillNotes).

### B-BILL-042 "Print in bill" remembered per phone
- **Behavior:** The note prints on the slip only when **Print in bill** is ticked. A new bill starts with the last choice made on this phone (off until first ticked). An edited, restored or drafted bill keeps its own choice. A saved bill's WhatsApp text includes the note only when it is ticked.
- **Who:** everyone.
- **Status:** `Decided` (owner, v760).
- **Source:** `#547`, `www/js/utils/print-note.js`, `www/js/services/receipt-drawing.js` (_drawTotalsSection).

### B-BILL-043 Bill date line: Today / Back-dated
- **Behavior:** Under the totals a line reads "Today · 10 Dec". For another day it reads "Back-dated: 12 Nov" (day and month; the year only when not this year), and the same tag shows beside the total in the action bar. A form left open over midnight saves on the new day.
- **Who:** everyone.
- **Status:** `As built` (U-78).
- **Source:** `#511`, `www/js/ui/bill-date-input.js` (renderBillDateLine, pickedBillDay).

### B-BILL-044 Change date (owner only on Billing)
- **Behavior:** Only the owner sees **Change date** on Purchase and Retail sale. It opens chips "Today · 10 Dec", "Yesterday · 9 Dec" and a date box. The owner may pick any day from the 1st of last month to today; never a future day. Everyone else's Billing bills are always for today. (On Wholesale, see B-BILL-099.)
- **Who:** owner.
- **Status:** `As built` (#147, U-78).
- **Source:** `bill-date-input.js` (canChangeBillDate, revealBillDate), `www/js/utils/bill-date.js` (billDayRange).

### B-BILL-045 Date checks at save
- **Behavior:** At save, a day not allowed stops the save: "Please choose the date of the bill", "The bill date can't be in the future", "You can enter only today's bills", "You can date a bill only up to N days back", "A bill can be dated back only to the 1st of last month". A back-dated bill is saved with that day at the current time of day; when it was entered is kept separately.
- **Who:** everyone.
- **Status:** `As built`.
- **Source:** `bill-date.js` (validateBillDay, billTimeFor).

### B-BILL-046 No cash on a back-dated bill (except the owner)
- **Behavior:** A bill dated before today with Cash above 0 is refused for everyone but the owner: "A bill dated before today can't take cash: that day's cash drawer is counted. Use Online or Due, or ask the owner". The owner may; if that day's cash is already closed the owner is asked "That day's cash is already closed; its figures won't change. Save this bill's cash on that day anyway?" (**Save anyway**).
- **Who:** owner may; others refused (also by the server rules).
- **Status:** `As built` (#147).
- **Source:** `bill-date-input.js` (allowBackdatedCash), `bill-date.js` (backdatedCash), `docs/role-permissions.md`.

### B-BILL-047 The day is fixed after the first save attempt
- **Behavior:** Once a save was tried, the bill's day and time are fixed: the date box shows that day, locked, and a retry is written with the same time. Clearing the bill frees it again.
- **Who:** everyone.
- **Status:** `As built`.
- **Source:** `bill-date-input.js` (lockBillDate, resetBillDate).

## Checks while billing and at Save

### B-BILL-048 One message per problem, live
- **Behavior:** While typing, problems are checked about ¼ second after the last key. Each problem shows once at its own field or bill line (⛔ red for a block, ⚠️ amber for a warning), with the field or row marked. A banner at the top ("2 problems — check before saving", tappable to go to the first) appears only for problems with no place on the form. Nothing pops up while typing.
- **Who:** everyone.
- **Status:** `As built` (U-33).
- **Source:** `#514`, `bill-highlight.js` (renderIssues, renderBanner).

### B-BILL-049 Save reads "Fix N" when blocked
- **Behavior:** While a problem blocks the save, the Save button reads **Fix 2** in red (tooltip "Fix the red problems first") and never looks disabled; tapping it goes to the first problem (field focused, scrolled to the middle). For an owner / manager facing only blocks they may override, the tooltip says "Save anyway — a reason is needed".
- **Who:** everyone.
- **Status:** `As built` (U-33).
- **Source:** `bill-highlight.js` (renderSaveButtons, focusIssue).

### B-BILL-050 Hard blocks nobody can override
- **Behavior:** No payment, name missing for a due, split not adding up, a weight / quantity of 0 or less, a rate of 0 or less: these always stop the save, for every role.
- **Who:** everyone.
- **Status:** `As built`.
- **Source:** `bill-checks.js` (HARD_RULES).

### B-BILL-051 Owner / manager "Save anyway" with a reason
- **Behavior:** Other blocks (e.g. a wholesale oversell beyond the limit) stop members. The owner or a manager gets "Save anyway?" listing the blocks and a "Reason to save anyway" box; an empty reason refuses ("Write a reason to save anyway"). The override (rule, reason, who, when) is stored on the bill and in the audit log.
- **Who:** owner, manager.
- **Status:** `As built` (#37).
- **Source:** `bill-highlight.js` (askOverrideReason, confirmSave), `bill-checks.js` (canOverride).

### B-BILL-052 Warnings confirmed once at Save
- **Behavior:** Warnings never block. At Save they are listed in one "Check before saving" dialog (bullets) with **Save anyway**; Cancel returns to the form. Confirmed warnings are stored on the bill as flags (who, when).
- **Who:** everyone.
- **Status:** `As built`.
- **Source:** `bill-highlight.js` (confirmSave), `bill-checks.js` (toFlags).

### B-BILL-053 Rate far from the usual rate
- **Behavior:** A line rate more than 2× (or under ½ of) the usual rate warns, short on the line: "⚠️ ₹25 · usual ₹55", the full sentence behind an ⓘ ("Wheat: ₹50/kg is 2.1× the usual ₹24/kg"). The usual rate is the item's rate on Items & rates for that kind (a rate inside a range of set rates is its own usual); only with none there, the median of its last 10 saved rates of that kind (at least 3; leaving out deleted bills, the bill being edited, bills already carrying a rate warning or a confirmed extreme rate). Two or more such lines show as one "Check rates" message with a row each. A role that may not see that kind's rates is told only "₹X/kg is far from the usual rate". The multiple (2×) is a shop setting.
- **Who:** everyone.
- **Status:** `As built` (Q15, BF-USUAL, U-01).
- **Source:** `bill-checks.js` (rateIssues, combineRateWarnings), `calc/billing.js` (usualRateFor, billRateIndex).

### B-BILL-054 Extreme rate not yet confirmed is asked at Save
- **Behavior:** A line still at an extreme rate without a confirm for that rate (e.g. from a restored bill) is asked at Save with the same "Check the rate" dialog. Fix rate stops the save and scrolls to that line; **Use ₹X/kg** changes the line's rate and stops the save with "Wheat: rate changed to ₹24/kg. Check and save."
- **Who:** everyone.
- **Status:** `Decided` (OD-02).
- **Source:** `rate-check.js` (confirmLineRates), `bill-highlight.js` (confirmSave).

### B-BILL-055 Selling below average cost
- **Behavior:** On retail and wholesale, a rate below the item's average cost warns. The owner / a manager who sees purchase rates reads "Selling below average cost ₹X"; others read "Selling below cost — check the rate".
- **Who:** everyone; the cost figure only for owner / managers with purchase rates.
- **Status:** `As built` (#84, D-079).
- **Source:** `bill-checks.js` (belowCost).

### B-BILL-056 Selling more than stock
- **Behavior:** A retail or wholesale line taking more kg than in stock warns "Rice: selling 60 kg, only 50 kg in stock (short 10 kg)". On retail it only warns. On wholesale it blocks beyond the shop's limit (default 5 kg short) unless stock is approximate or not yet confirmed by the server (then warn only, with a note). An item never stocked (no purchase, no opening stock) is not checked.
- **Who:** everyone; owner / manager may override a block (B-BILL-051).
- **Status:** `Decided` (D-022: oversell warns, #33 retail); the wholesale limit `As built` (Q18).
- **Source:** `bill-checks.js` (oversellIssues).

### B-BILL-057 Possible duplicate bill
- **Behavior:** A new bill with the same party, the same lines (item, kg, rate) and the same total as a bill saved within the last 120 seconds warns "Same bill was saved 45 s ago (P20261210-004) — is this a duplicate?". Not checked on an edit.
- **Who:** everyone.
- **Status:** `As built` (Q21).
- **Source:** `bill-checks.js` (duplicateIssue).

### B-BILL-058 Odd bill dates warn
- **Behavior:** A bill dated more than 60 minutes ahead of when it is entered warns "Bill date is in the future — check the phone date/time". A back-dated bill warns "Bill is dated N days back": for the owner beyond the shop's limit (default 1 day), for anyone else from 1 day back.
- **Who:** everyone.
- **Status:** `As built` (Q14, Q20).
- **Source:** `bill-checks.js` (dateIssues).

### B-BILL-059 Bill check limits are a shop setting
- **Behavior:** Settings has "Bill checks": oversell block beyond (kg), rate far from usual (×), same bill again within (seconds), bill date ahead (minutes), bill date back (days), and others; "They apply to everyone; blank = default". Defaults: 5 kg, 2×, 120 s, 60 min, 1 day.
- **Who:** set by the owner (or a manager with Aadhat settings); apply to everyone.
- **Status:** `As built` (#106).
- **Source:** `bill-checks.js` (DEFAULT_THRESHOLDS, normalizeThresholds).

### B-BILL-060 A line typed but not added is never dropped
- **Behavior:** At Save or Print with a weight still typed or chips not added: a complete line (item, rate > 0, kg > 0) opens "Line not added to the bill": "Wheat 15 kg × ₹26 = ₹390 is typed but not on the bill." with **Add & save** (default) and **Save without it**; × goes back to the Weight box. An incomplete one says what is missing ("Wheat is not on the bill yet: type its rate and tap Add to Bill, or clear it.") and focuses it; the bill is not saved.
- **Who:** everyone.
- **Status:** `As built` (BF-PENDING).
- **Source:** `www/js/ui/pending-line.js`, `calc/billing.js` (pendingLine).

## Saving a bill

### B-BILL-061 Save button and double taps
- **Behavior:** **Save** (outlined) saves the bill. While a save runs, Save and Print are disabled and a second tap is ignored. Save and Print are the same width.
- **Who:** everyone.
- **Status:** `As built`.
- **Source:** `purchase.js` (saveBillToHistory), `helpers.js` (runExclusive).

### B-BILL-062 Bill numbers
- **Behavior:** A bill gets its number at its first save: Purchase **P**, Retail **S**, Wholesale **W**, then the entry day and a 3-digit count: P20261210-004. Online the number comes from a shared counter per day. Offline (or when the counter does not answer within 2.5 s) the number carries a code of this phone: P20261210-<code>-001, which never equals another phone's. Retries keep the number. Above Save (not on a phone) a hint says "Next bill no. (given on save) P20261210-005" (one more than the highest of today's loaded bills; the real number may be higher), or "Bill no. …" once the bill has one.
- **Who:** everyone.
- **Status:** `Decided` (D-021).
- **Source:** `helpers.js` (generateBillNumber, nextOfflineBillNumber), `billing.js` (renderBillNumber), `calc/billing.js` (nextBillNumberHint).

### B-BILL-063 What happens after a save
- **Behavior:** The form empties (name, payments, the Labour box back to 0 with the Labour switch left as it was, note, date back to Today; "Print in bill" back to this phone's choice), the Undo bar hides, a toast says "Bill saved successfully!" (purchase) or "Sale completed successfully!" (retail), and the "Last saved" strip shows the bill. The auto-save is deleted.
- **Who:** everyone.
- **Status:** `As built`.
- **Source:** `purchase.js` (_saveBill, resetForm), `retail-sale.js` (_completeSale).

### B-BILL-064 Saving offline
- **Behavior:** A new bill saves offline. The toast says "Saved on this phone, will sync" once the phone has stored it; the Last saved strip says "On phone, not sent yet". If even the phone has not confirmed within 10 s, the form stays as it is and the toast says "Saving… not confirmed on this phone yet. Check History before entering this bill again."; a retry reuses the same bill id, so it never becomes two bills.
- **Who:** everyone.
- **Status:** `As built` (#70, #153).
- **Source:** `purchase.js` (_saveBill), `www/js/utils/storage-full.js`, `AGENTS.md`.

### B-BILL-065 A retry never makes a second bill
- **Behavior:** Every save attempt of one bill uses the same bill id and number; a save that failed or timed out can simply be tapped again. If a payment was recorded on that bill meanwhile, the retry keeps it and says "Bill was already saved; a payment recorded since was kept."
- **Who:** everyone.
- **Status:** `As built` (#70).
- **Source:** `purchase.js` (pendingBill, savedText), `money.js` (KEPT_SERVER_PAYMENT_KEY).

### B-BILL-066 Already saved on another phone
- **Behavior:** A restored copy (from an auto-save or a draft) whose bill is already saved is never saved again. Online, its first save only creates the bill if its id is free; if another phone already saved it, "Already saved": "This bill was already saved on another phone (P…), so this copy wasn't saved … Saved bill: ₹A. This copy: ₹B. Open the saved bill?" (**Open saved bill**). Saving such a copy again says "This bill is already saved, so this copy can't be saved. Open it from History, or Clear to start a new bill." Offline, while not yet checked: "This bill is still being checked with the server. Save it again when online."
- **Who:** everyone.
- **Status:** `As built` (#93).
- **Source:** `#317`, `purchase.js` (_saveBill), `billing.js` (offerSavedBill).

### B-BILL-067 Save failure message
- **Behavior:** A save that fails shows "Bill not saved. <reason>" (purchase) or "Sale not saved. <reason>" (retail); with the phone's storage full, "Save failed — storage full". The form keeps everything.
- **Who:** everyone.
- **Status:** `As built`.
- **Source:** `purchase.js`, `retail-sale.js`, `storage-full.js` (saveFailedText).

### B-BILL-068 Last saved strip
- **Behavior:** After a save, one line at the end of the form (above the action bar) shows "#P20261210-004 ₹1,940 · Paid" (or "Due ₹500"; "On phone, not sent yet" first when offline). Tapping it opens the bill. Beside it: **Print** (prints the bill; an already printed bill prints as a COPY), **WhatsApp** (sends its picture without a COPY mark; hold for text) and × (hides it). It stays until the next save on that form or ×, for this session. Purchase, Retail sale and Wholesale each have their own.
- **Who:** everyone.
- **Status:** `As built` (U-05, N-08).
- **Source:** `#514`, `#522`, `www/js/ui/last-saved.js`.

## Print (save and print)

### B-BILL-069 Print = save, then print
- **Behavior:** **Print** (प्रिंट; filled, right-most, printer icon; its tooltip and screen-reader name "Save and print") runs the same checks as Save and saves once, then prints that exact bill. It is locked while running; a second tap does nothing. With no lines and nothing typed: "No items in bill".
- **Who:** everyone.
- **Status:** `Decided` (D-081).
- **Source:** `#653`, `purchase.js` (printBill), `retail-sale.js` (printSale).

### B-BILL-070 Which printer Print uses (one tap)
- **Behavior:** Print prints at once, with no preview and no question: on the printer in use; else the last saved printer, even after Disconnect or with the printer switch off (Disconnect is cleared and the switch turned on); else, when Nearby devices is already allowed and Bluetooth is on, the phone's only paired Bluetooth device, which is then remembered. Several paired devices are not guessed.
- **Who:** everyone (Android app).
- **Status:** `Decided` (D-081).
- **Source:** `#653`, `www/js/services/printer.js` (ensurePrinter, _onlyPairedPrinter).

### B-BILL-071 No printer known: Save only / Cancel
- **Behavior:** Only in the Android app with no printer known at all, Print asks first, "Printer not connected": "No printer is connected. Save the bill without printing, or cancel and connect the printer in Settings first." **Save only** saves without printing; Cancel saves nothing.
- **Who:** everyone (Android app).
- **Status:** `Decided` (D-081).
- **Source:** `printer.js` (beforeSavePrint).

### B-BILL-072 Print on the website: the picture
- **Behavior:** The website has no Bluetooth printing. Print saves the bill and shows the slip as a picture ("Before printing") with **Download** and Close; the toast says "<saved text> · Not printed: no printer connected." With no shop name set, the picture adds "Add your shop name in Settings › Aadhat so it prints on every slip."
- **Who:** everyone on the website.
- **Status:** `As built`.
- **Source:** `printer.js` (_printBillNow, showImagePreview, showSavePrintStatus), `docs/printing.md`.

### B-BILL-073 Print failure keeps the bill saved
- **Behavior:** A print that fails after the save keeps the bill saved. The toast says "Print failed: <reason>" and the picture opens with **Print** to try again (up to 3 tries; the last says "Print failed after 3 tries: <reason>. Use the picture, or print it again later from History."). The final status reads "<saved text> · Not printed: <reason>". Reasons include "the printer did not connect in time", "the printer did not finish in time", "the printer connection was lost", "Bluetooth permission needed: allow Nearby devices for this app".
- **Who:** everyone.
- **Status:** `Decided` (D-081).
- **Source:** `printer.js` (_printBillNow, BILL_PRINT_TRIES = 3).

### B-BILL-074 "May have printed"
- **Behavior:** When the printer does not confirm, "May have printed": "The printer did not confirm this print. It may have printed: check the paper before printing again." Printing the same bill again within 24 hours first asks "This may have printed already. Check the paper. Print it again?" (**Print again**).
- **Who:** everyone.
- **Status:** `As built`.
- **Source:** `printer.js` (runJob, uncertainJobs).

### B-BILL-075 Print success messages
- **Behavior:** A printed bill shows "✓ Printed successfully", then "Bill saved and printed!" (purchase) / "Sale saved and printed!" (retail, wholesale); offline "Saved on this phone, will sync". An edited bill uses "✓ Bill updated successfully!" / "✓ Sale updated successfully!" as its saved text.
- **Who:** everyone.
- **Status:** `As built` (S-12).
- **Source:** `printer.js` (showSavePrintStatus), `purchase.js` (printBill).

### B-BILL-076 Print status on this phone
- **Behavior:** Each print outcome (Printed, Print failed, May have printed, Printed by hand) is kept on this phone only, for 60 days (newest 1,000). History shows it ("Printed on this phone, 10:42 am", "Not printed from this phone") with **Print again** and **Mark printed by hand**.
- **Who:** everyone, per phone.
- **Status:** `As built` (#132).
- **Source:** `www/js/utils/print-status.js`, `www/js/i18n/en.js` (`ui.print_status.*`).

## The printed slip

### B-BILL-077 One layout for slip, picture and preview
- **Behavior:** The slip is drawn as a picture and sent as raster (no printer fonts), so Hindi prints like English. The WhatsApp picture and the preview are the same drawing (58 mm layout; the share picture at 2× with a white margin, in grey). 80 mm paper prints the 58 mm layout scaled up.
- **Who:** everyone.
- **Status:** `As built` (owner: raster only).
- **Source:** `docs/printing.md`, `receipt-drawing.js` (_renderBillCanvas).

### B-BILL-078 Slip order
- **Behavior:** Top to bottom: the logo (if set, centred, at most 72 dots tall and 240 wide on 58 mm with 8 dots under it, D-124 amended; with no shop logo the app's own logo in the same place, unless switched off on the phone, D-124); shop name and one line of details (Settings › Aadhat, if set; centred, wrapping onto more lines when too long); for each line with more than one bag, its name with "N packets, X kg" and its weights in a grid (under the shop's block, or first on the slip when the shop has none of it; D-122 amended 20 Dec); "Receipt" (रसीद), underlined (2 dots) as wide as the word; "COPY" on a reprint or "DRAFT, not saved" on a draft share; "Bill: P20261210-004" left and the bill's own date/time ("10/12/2026 10:42 am") right; "Customer: name" (only with a name); "Phone: 98765 43210" (फ़ोन; 10 digits grouped 5 + 5) and "UPI: name@bank" (यूपीआई) on their own lines when the bill has them, in the header language (D-123 amended; an old "Name - Number" name prints without the number, which goes on the Phone line); the item table; totals; the note (if Print in bill); the footer line and bill QR (if set); "by happa". Lines between sections only (D-122, option C), each 1 dot, pure black: under the shop's block (when it has a logo, name or details), after the weights list, after the bill / customer lines, under the item heading row, after the last item, after the bold Total when payment lines follow, and after the payment lines (or the Total); a dotted line (1 dot on, 3 off) between two items' weight blocks; none above the first block, none between item rows or payment rows, never two together.
- **Who:** everyone.
- **Status:** `As built`; "by happa" `Decided` (D-083, #109); the section lines, the title underline and the logo on top `Decided` (D-122); the phone / UPI lines `Decided` (D-123 amended).
- **Source:** `receipt-drawing.js` (_drawBill, _drawReceiptHeader, _drawCustomerInfo, _drawTitle, _drawDivider, _drawWeightsBreakdown), `utils/receipt-layout.js`, `utils/bill-share.js` (receiptPartyLines).

### B-BILL-079 Item table columns (old slip)
- **Behavior:** Columns Item · Rate · Qty · Total start where the old app's did on 58 mm paper (2 / 100 / 190 / 320 of 384 dots), figures left-aligned under their headers; a column moves left only as far as its widest cell needs to stay on the paper and 10 dots clear of the next. Headers: वस्तु · दर(₹) · मात्रा(kg) · कुल(₹) (English Item · Rate(₹) · Qty(kg) · Total(₹)). Rate as stored, kg, amount in whole rupees. A long item name wraps to more lines; it is never cut.
- **Who:** everyone.
- **Status:** `Decided` (D-083, D-064 for wrapping).
- **Source:** `#655`, `receipt-drawing.js` (_drawItemsTable).

### B-BILL-080 Item names on the slip
- **Behavior:** Each line shows its item's current name from Items & rates (by item id): the Hindi name on a Hindi or Mixed slip (else the English name), the English name on an English slip. A line matching no item keeps the name it was saved with.
- **Who:** everyone.
- **Status:** `Decided` (owner, 4 Dec 2026).
- **Source:** `receipt-drawing.js` (_itemName), `docs/printing.md`.

### B-BILL-081 Totals block wording
- **Behavior:** "कुल:" (Total:) for the lines before labour, printed only when a labour line follows or it differs from the payable; "मजदूरी:" (Labour:, taken off on a purchase, added on a retail sale: B-BILL-031) with the amount right and, on a purchase, the working as rate × bags ("6 × 36") in the middle (only while it still gives the saved labour); bold "कुल:" (Total:) for the payable / sale total; then, each only when above ₹0: "नकद:" (Cash), "ऑनलाइन:" (Online; always its own line when anything was paid online), "कुल भुगतान:" (Total paid, purchase) or "कुल प्राप्त:" (Total received, sale) only when both cash and online are above ₹0, "एडवांस से:" (From advance, D-107), bold "बकाया:" (Due). The shared picture and the WhatsApp text show the same lines.
- **Who:** everyone.
- **Status:** `Decided` (D-083, D-112).
- **Source:** `#655`, `receipt-drawing.js` (_drawTotalsSection, _labourWords), `utils/bill-share.js` (receiptPaymentLines).

### B-BILL-082 Receipt language: Mixed by default
- **Behavior:** Settings › Printing & receipts › Printed bill › Bill language: **Mixed (like old app)** (मिला-जुला; default; also what an unset or old "same as the app" choice prints), English or Hindi. Mixed prints the header (Receipt, Bill and date, Customer, Note) in English and the item table and totals in Hindi. "by happa" is English in every language.
- **Who:** everyone sees it; set by the owner or a manager with Aadhat settings; shared by all phones.
- **Status:** `Decided` (D-064, D-083).
- **Source:** `#643`, `www/js/utils/printer-settings.js` (normalizeReceiptOptions, receiptTextLang).

### B-BILL-083 Receipt options
- **Behavior:** Printed bill options shared by all phones: a footer line (up to 80 characters, wrapped and centred), a bill QR (bill number, date/time and the payable as printed; only for a bill with a number), a logo (stored at most 384 × 120 dots, printed at most 72 dots tall and 240 wide on 58 mm, D-124 amended; when picked, its white margins are cut and it is made black and white by Otsu's threshold, or dithered when photo-like, D-122), print darkness (light / normal / dark) and the language. There is no UPI payment QR on bills.
- **Who:** set by the owner or a manager with Aadhat settings.
- **Status:** `As built` (#107); the logo clean-up `Decided` (D-122); the app's logo when the shop has none `Decided` (D-124: on by default, the switch "Print app logo when no shop logo" kept on each phone, an uploaded logo always wins).
- **Source:** `printer-settings.js`, `receipt-drawing.js` (_drawReceiptFooter), `www/js/utils/bill-share.js` (billQrText), `printer.js` (makeLogo, ensureAppLogo), `utils/logo-image.js`, `utils/app-logo.js`.

## WhatsApp sharing

### B-BILL-084 Share draft (not saved)
- **Behavior:** **Share draft (not saved)** (ड्राफ़्ट भेजें) is the WhatsApp icon button between the total and Save in the action bar of Purchase, Retail sale and Wholesale (as before D-129; D-131), its name and tooltip "Share draft (not saved)"; the ⋯ menu and Wholesale's links have no second copy. It sends the bill on the form without saving it, as its slip picture marked "DRAFT, not saved". With no lines: "No items in bill" ("No items in sale" on retail). Save first to record it.
- **Who:** everyone.
- **Status:** `Decided` (D-131: back in the action bar); `As built` otherwise.
- **Source:** `#567`, `purchase.js` (shareWhatsApp), `retail-sale.js` (shareSaleWhatsApp), `wholesale-sales.js` (shareViaWhatsApp), `www/js/services/bill-image-share.js`.

### B-BILL-085 Where the picture goes
- **Behavior:** Android app: the picture goes straight to WhatsApp (or WhatsApp Business; Android asks which when both are installed), to the customer's chat when the bill has a number: the Phone box's (`customerPhone`, never a UPI ID), else an old stored phone, else the one in an old "Name - Number" name; otherwise WhatsApp asks whom. WhatsApp missing: Android's share sheet. Browser: the system share with the file; without it, the picture downloads and WhatsApp opens with the text. A caption goes with it, at most five short lines with no Sale / Purchase title: first "Bill #123 · ₹25,496 · Due ₹5,496" (Hindi "बिल #123 · ₹25,496 · बकाया ₹5,496"); no "#N" without a bill number, "Bill (draft)" on a draft and "(COPY)" on a reprint, the due only when some is owed. Then, each only with its data: "Pay online: ₹20,000" (ऑनलाइन भुगतान) on a purchase, "Paid online: ₹20,000" (ऑनलाइन मिला) on a retail or wholesale sale (received already), when the bill has an online part; "Customer: Anil bhaiya" when there is a number, a UPI ID, an online part or a due (an old "Name - Number" without the number); the number (10 digits, no spaces) alone, then the UPI ID alone (the first in the bill's note, or an old bill's `customerUpi`), each on its own line so a long-press copies exactly it. A bill with no online part but a due gets no second amount line.
- **Who:** everyone.
- **Status:** `Decided` (D-120, the first line; D-123, the payment lines); `As built` otherwise.
- **Source:** `#567`, D-120, D-123, `bill-image-share.js`, `bill-share.js` (billPhone, buildBillShareCaption, paymentContactLines).

### B-BILL-086 Press and hold for text
- **Behavior:** Pressing and holding (right-click on a computer) any WhatsApp button sends the bill as text instead. If the picture can't be made or shared, the text goes by itself with "The bill picture could not be shared, so the bill went as text." Closing the share sheet sends nothing. Text: title (with COPY / DRAFT mark), "Bill: #…", "Date: 25 Nov 2026, 12:14 am", "Customer: …", the note when Print in bill is on, items as "  ₹55.00 × 20 kg = ₹1,100", "Total", labour and "Payable" on a bill with labour, "Paid" / "Received", "Due" or the advance, then (after a blank line) the caption's Pay online, party and number / UPI ID lines (B-BILL-085, D-123). Saved-bill text never includes expenses, profit or who made it.
- **Who:** everyone.
- **Status:** `As built`; the last lines `Decided` (D-123).
- **Source:** `bill-share.js` (buildBillShareText, buildDraftShareText), `www/js/ui/actions.js` (onHold).

## Drafts and auto-save

### B-BILL-087 Auto-save every 2 seconds
- **Behavior:** About 2 s after any change (a weight, a line, removing one) both forms are saved for the signed-in user (lines, chips, the typed weight, item, rate, name, phone, labour, note, "Print in bill"); switching forms saves too. Clearing or saving the bill deletes it. With nothing typed, the auto-save is removed.
- **Who:** everyone signed in.
- **Status:** `As built`.
- **Source:** `billing.js` (triggerAutoSave, autoSaveToCloud), `www/js/utils/constants.js` (AUTO_SAVE_DELAY = 2000).

### B-BILL-088 Unsaved bill banner at start
- **Behavior:** If an auto-save is found at start, a banner on Billing says "Unsaved purchase bill from <when> · Items: N · ₹X" (or "… sale bill …") with **Restore** and **Discard**; it never blocks the app. Restore needs empty forms ("Save or clear the bill on screen first, then restore"); then it puts the bill back ("✓ Bill recovered successfully!"). Discard deletes it. Typing a new bill (or saving / clearing one) before choosing moves it to Drafts: "The unsaved bill was kept in Drafts".
- **Who:** the user whose auto-save it is.
- **Status:** `As built` (#117, #59).
- **Source:** `billing.js` (checkAutoSave, resolveRecovery, keepRecoveryAsDrafts).

### B-BILL-089 Restore of a bill already saved
- **Behavior:** Restore (or loading a draft) whose bill is already saved does not save it again: "Already saved": "This bill is already saved (P…, ₹X), so it won't be saved again. Open the saved bill?"; when the copy's lines differ, both totals are shown. Not checkable (offline, not on this phone): "Couldn't check whether this bill was already saved on another phone. Save it when online to have it checked." and the copy comes back marked so its first online save only creates it if free.
- **Who:** everyone.
- **Status:** `As built` (#93, BF-RESTORE).
- **Source:** `#317`, `billing.js` (planRestore, askOpenSaved).

### B-BILL-090 Restore of an unsaved edit
- **Behavior:** An unsaved edit goes back on its bill (the server copy is read). If the bill changed since (a payment, an edit or a delete): "Bill changed since": "Saved bill: ₹A. Your unsaved edit: ₹B. Put your unsaved edit on the latest bill?" (**Apply my edit**). Offline: "Connect to the internet to restore this unsaved edit." A deleted bill, one past its edit window, or an unknown one is left out with a message.
- **Who:** everyone.
- **Status:** `As built` (#93).
- **Source:** `billing.js` (editToRestore).

### B-BILL-091 Save draft
- **Behavior:** ⋯ › **Save draft** keeps the open form as a draft (a weight still typed is added as a chip first), empties the form and says "✓ Draft saved to cloud!" (offline "Saved on this phone, will sync"). With no lines and no weights: "No items or weights to save as draft". A draft keeps lines, weights, name, phone (D-123), note, "Print in bill" and (purchase) labour; it does not keep the Cash / Online / Due amounts. A draft of an edit loads back as that edit, never as a second bill; saving it ends the edit on the form (B-BILL-122).
- **Who:** everyone signed in.
- **Status:** `As built`.
- **Source:** `billing.js` (_saveDraft).

### B-BILL-092 Drafts list
- **Behavior:** ⋯ › **Drafts** lists drafts with something in them, this form's first, newest first: "Purchase draft" / "Retail sale draft" with "N lines · ₹X" (or "N weights, no lines yet"), date and time, the customer, and "by <name>" for someone else's. Each has **Load**, and **Delete** when allowed. Empty: "No saved drafts". A draft with no lines older than 24 hours is removed when the list opens.
- **Who:** every worker sees the shop's shared drafts and their own.
- **Status:** `As built` (U-37).
- **Source:** `#523`, `billing.js` (showDrafts), `www/js/firebase/repos/bill-drafts.js` (listDrafts).

### B-BILL-093 Loading and deleting drafts
- **Behavior:** **Load** puts the draft in its form ("✓ Draft loaded!") and removes it; loading another worker's draft (when you may not delete it) marks it taken so nobody else continues it ("Someone else is already finishing this draft."). Delete is allowed for its maker, the owner and managers; "Draft deleted" with Undo for one's own draft.
- **Who:** load: everyone; delete: maker, owner, manager.
- **Status:** `As built` (U-37, U-06).
- **Source:** `billing.js` (loadDraft, finishDraft, deleteDraft, mayDeleteDraft).

## Clear and Undo

### B-BILL-094 Clear asks first and can be undone
- **Behavior:** ⋯ › **Clear** with lines or weights asks "Clear this bill?" with "3 lines, ₹16,191 will be removed." (or "4 weights will be removed."): **Keep as draft** (default, saves a draft), **Clear** (red), Cancel (also Esc / Back). After Clear, "Form cleared · Undo" for about 6 s puts it back (without the payment amounts). An empty form clears at once. On a bill being edited it adds "The saved bill stays as it was." and Clear ends the edit (B-BILL-122).
- **Who:** everyone.
- **Status:** `As built` (U-06).
- **Source:** `#514`, `billing.js` (confirmClear, askClearBill, formSnapshot).

## Editing a saved bill

### B-BILL-095 Who may edit, and the edit window
- **Behavior:** History › bill › **Edit**. The owner may edit any bill at any time. A manager may edit any bill, a member only their own, both only within the role's edit window (Roles & access, default 2 days, 0–30; 0 = never) counted from the server's save time. Past the window, Edit stays visible but greyed "🔒 Edit window closed" for those who could edit inside it (with 0 days it is hidden; the buttons are listed in B-INS-038), and a tap says "Bills can be changed or deleted only for N days after saving. Ask the owner." (the try is noted for the owner's review). Others: "Only the person who created this bill, a manager or an owner can edit it". A deleted bill can't be edited.
- **Who:** as stated.
- **Status:** `Decided` (#87 "non-owner users may edit or delete a bill for 2 days", D-017; the greyed button #124).
- **Source:** `www/js/utils/role-access.js` (canEditBillWith), `www/js/ui/bill-status.js` (setBillActions), `billing.js` (editBill).

### B-BILL-096 Edit opens the latest copy on the form
- **Behavior:** Edit reads the bill's server copy first; if it changed on another phone: "Changed on another phone": "… Load the latest copy and edit that?" (**Reload**). Offline it edits the phone's copy ("Couldn't check for changes from other phones — editing this phone's copy."). The bill opens in its Billing form with its lines, name, phone (B-BILL-123), note, labour (switch on when it had labour) and Cash / Online / Due ticked where not 0. A notice above says "Editing #P20261210-004. Save to update this bill." with **Cancel edit** (B-BILL-122). The date shows the bill's own day, locked. Wholesale bills open on the Wholesale page.
- **Who:** those allowed (B-BILL-095).
- **Status:** `As built` (#127).
- **Source:** `billing.js` (latestCopyForEdit, openEditor, renderEditNotice).

### B-BILL-097 Saving an edit
- **Behavior:** Saving an edit needs the internet ("Internet required to edit a bill"). Just before saving, a bill changed elsewhere asks "Save your changes anyway? If a payment was recorded there, the save is refused and nothing is lost." (**Save anyway**). When the edit changes a recorded field (party, lines, totals, labour, payments, date) one "Save changes" sheet lists any warnings and has "Reason (optional)" (up to 300; "The change is kept with the bill, and the reason if you write one."); **Save changes** works with the box empty (stored as `''`, D-102); a change to only the note or Print in bill saves at once. Success: "✓ Bill updated successfully!" / "✓ Sale updated successfully!" and the form empties. Conflicts or a slow server keep the editor open ("This bill was changed on another device — reopen it and try again", "Saving the edit is taking too long — …").
- **Who:** those allowed.
- **Status:** `Decided` (D-017: every edit keeps a record; D-102: its reason is optional).
- **Source:** `billing.js` (saveEditedBill, askEditReason, commitBillEdit), `www/js/utils/bill-edits.js`.

### B-BILL-098 Edit money rules
- **Behavior:** An edit that changes no money keeps every stored money figure exactly. Otherwise cash and online stay as entered (only a paise remainder is settled) and the payment rows show the gap as on a new bill ("₹200 left", Rest → due). Cash or online below what was received later on the bill is blocked: "Cash can't be below ₹X: that much was received (paid) on this bill later." A cleared bill that owes again is open again. A purchase edit keeps its labour until the heavy bags change, then follows the rule, unless the labour was typed by hand. The edit window is not reset by an edit. Leaving an edit without saving: B-BILL-122.
- **Who:** those allowed.
- **Status:** `Decided` (D-072).
- **Source:** `#635`, `calc/billing.js` (editKeepsMoney, editSplitFor, editBelowLaterPayments, withClearedFromDue).

### B-BILL-122 Leaving an edit without saving
- **Behavior:** **Cancel edit** on the "Editing #…" notice, ⋯ › **Clear** (after its question, at once when no lines are left) and **Keep as draft** / **Save draft** end the edit without saving: the saved bill stays as it was, the notice goes and the form is an empty new bill of the same kind (Purchase or Retail sale) on today, with the payment rows empty and labour as on a new bill; nothing of the edit is auto-saved, so a reload offers nothing. "Edit cancelled. The saved bill is unchanged." (or "Form cleared") has **Undo** for about 6 s: it opens the edit again as it was (lines, name, note, payment rows), unless another bill is in that form by then. Clear on the other form leaves the edit open. Weights photos already linked to the bill stay; one taken during the edit goes once Undo has passed, as on Clear (B-BILL-121). Leaving Billing and coming back keeps an edit open. Wholesale: **Cancel edit** (B-BILL-102).
- **Who:** those allowed to edit (B-BILL-095).
- **Status:** `Decided` (owner, 16 Dec 2026, #702: cancelling or discarding an edit returns to an empty new bill).
- **Source:** `billing.js` (cancelEdit, exitEdit, resumeEdit, confirmClear, saveDraft), `www/templates/billing.html` (`#billCancelEditBtn`).

## Wholesale bill form

### B-BILL-099 Wholesale page form
- **Behavior:** Wholesale uses the same look as Billing: Customer (with contacts), Item (only items with stock above 0; "Select item (stock updating…)" while stock loads), Rate (pre-filled with the item's first wholesale rate), Weight in kg (the line's total kg; no bags), **Add to bill**. Once an item is picked: "Available stock" and "Avg purchase rate" (the average only for roles that see purchase rates). Notes behind **Add note**; the day behind **Change date**, which anyone whose role may pick another day has here. "Expenses and profit" is folded. The recent 5 wholesale bills show only when there are some ("See all in History"). No drafts or auto-save on Wholesale.
- **Who:** roles with the Wholesale page (owner always; managers on by default; members off by default).
- **Status:** `As built` (U-59, U-36).
- **Source:** `#514`, `www/templates/wholesale-sales.html`, `www/js/modules/wholesale-sales.js`.

### B-BILL-100 Wholesale lines and stock
- **Behavior:** Add to bill needs an item, a rate > 0 and a quantity > 0 ("Please enter a valid quantity"); while stock is still updating: "Stock is still updating — please try again in a moment". Taking more than stock by more than the limit (default 5 kg) stops: "Insufficient stock! Available: 40kg" (approximate stock only warns: "⚠️ Rice: only ~40kg in stock (…)"). The extreme-rate check applies. Tap a line to change it, × to remove (with Undo).
- **Who:** as B-BILL-099.
- **Status:** `As built` (Q18, Q57).
- **Source:** `wholesale-sales.js` (addToWholesaleBill).

### B-BILL-101 Wholesale profit
- **Behavior:** Profit = total − cost − expenses (cost = kg × the item's current average cost); Profit % to one decimal. When any line's cost is unknown (never bought, no opening stock, or stock loading), profit and % show "—" and the bill saves without a profit after the user confirms the warning "…: average cost not known (no stock) — this bill is saved without a profit". A loss shows with a minus.
- **Who:** as B-BILL-099.
- **Status:** `As built` (WS-PROFIT, #102, Q58).
- **Source:** `wholesale-sales.js` (updateProfitCalculation), `bill-checks.js` (costUnknownIssues).

### B-BILL-102 Wholesale save, print, edit
- **Behavior:** Save and Print work as on Billing (same checks, split, ignore-difference, last saved strip; toast "✓ Sale completed successfully"). A print without a customer name prints "Walk-in customer". Editing a wholesale bill opens it here with "Editing bill W…. Save keeps a record of the change." and a **Cancel edit** button; the date stays the bill's own.
- **Who:** as B-BILL-099; edit as B-BILL-095.
- **Status:** `As built` (U-30).
- **Source:** `wholesale-sales.js` (_completeSale, printWholesaleSale, openEditor, _saveEdit), `printer.js` (printWholesaleSale).

### B-BILL-103 Complete all due (wholesale)
- **Behavior:** "Complete all due of <party>" settles every open wholesale bill of the party, oldest first, at most 100 at once: a dialog with "N bills due, ₹X in all", "How was it received?" **All in cash** / **All online**. All bills settle in one go or none; "N bills settled, ₹X received". Needs the internet. If an earlier try went through: "Already settled: nothing is due on these bills now. Nothing was recorded again".
- **Who:** owner and managers.
- **Status:** `As built` (#150, Q36).
- **Source:** `wholesale-sales.js` (completeAllDue, settleEntryIds).

### B-BILL-104 A payment is recorded at most once
- **Behavior:** A due payment (and Complete all due) keeps one id per intended payment (same bill, amounts and action) on the phone for up to a day; a retry after a lost answer is found on the server and reported as done, never recorded twice. The same amount again within 10 minutes of the last try counts as that retry; later the user is asked.
- **Who:** everyone recording payments.
- **Status:** `As built` (D-1, #70).
- **Source:** `www/js/services/payment-intents.js`, `docs/calculations.md` (DUE-PAY).

## Deleting a bill

### B-BILL-105 Delete with an optional reason
- **Behavior:** Bill details › **Delete** (हटाएँ) opens "Delete this bill?" (यह बिल हटाएँ?): "It stays in History under Deleted and stops counting in stock, dues, cash and every report. This can't be undone." with optional one-tap reasons **Wrong entry · Duplicate · Cancelled · Other** and an optional "Note (optional)". **Delete bill** (red) works at once, with or without a reason. The reason is stored as "Duplicate · typed twice", or empty. Toast "Bill deleted".
- **Who:** the owner any bill; anyone else only their own bill within the edit window (managers too).
- **Status:** `Decided` (D-082, D-017).
- **Source:** `#654`, `bill-status.js` (askVoidReason), `www/js/modules/history.js` (confirmVoidBill).

### B-BILL-106 Delete is a soft delete
- **Behavior:** A deleted bill is kept (marked deleted with who, when and the reason) and counts in no figure: stock, dues, Today, cash drawer, labour, Money, Insights, Statements, rate trends, anomaly scans. It cannot be edited ("This bill was deleted, so it can't be changed.") and no payment can be recorded on it.
- **Who:** everyone (effect).
- **Status:** `Decided` (D-017, D-082).
- **Source:** `docs/calculations.md` (VOID), `www/js/utils/money.js` (isActiveBill).

### B-BILL-107 Delete refused cases
See B-INS-041.

### B-BILL-108 Deleted bills in History
- **Behavior:** History hides deleted bills behind **Show deleted bills (N)** (shown only when there are some); they appear in a group "Deleted bills (not counted anywhere)", greyed with a **Deleted** chip and the reason. Their details show a banner: Deleted chip, "Reason: …" ("Reason: —" when none) and "Deleted by <name>, <when>". Edit, Reprint and Share are hidden on a deleted bill.
- **Who:** anyone who can see the bill in History.
- **Status:** `Decided` (D-082).
- **Source:** `history.js` (renderHistory), `bill-status.js` (voidedBannerHtml, setBillActions), `www/js/ui/bill-row.js`.

### B-BILL-109 Delete permanently (owner, deleted bills only)
- **Behavior:** On a deleted bill the owner sees **Delete permanently** (हमेशा के लिए मिटाएँ): "Delete this bill permanently? It disappears from History and can't be brought back." Done: "Bill deleted permanently". Anyone else, or an active bill: refused ("Bills can't be deleted permanently; use Delete instead").
- **Who:** owner.
- **Status:** `Decided` (D-017, D-082).
- **Source:** `history.js` (confirmDeleteBill), `role-access.js` (canDeleteBillWith).

### B-BILL-110 Deletes by others are flagged to the owner
- **Behavior:** A delete needs no approval, but every delete by anyone but an owner is a medium "Bill deleted" anomaly on the owner's Day report and in Anomalies, with who and the reason ("—" when none). Every delete is also in the audit log (VOID_BILL).
- **Who:** owner sees it.
- **Status:** `Decided` (owner, 1 Nov: no approval, but every delete by others flagged; docs/role-permissions.md "Void and edit records").
- **Source:** `docs/role-permissions.md` (Void and edit records).

## Voice billing

### B-BILL-111 Voice billing switch and mic
- **Behavior:** On by default where the device can listen (has a speech engine); with none it is off, quietly, and no mic shows. An off chosen on the phone is kept (Settings › Billing tools › Voice billing, per phone, B-ACC-114). When on, a square 🎤 ("Speak the bill") sits right of the Customer box on Purchase and Retail sale (with voice off the name box takes the whole row). One tap starts listening and the 🎤 turns into a filled **Send** button (भेजें); it keeps listening through pauses (at most a minute) and the next tap uses what was said (D-129). Hold, speak and let go works too; letting go off the mic: "Let go off the mic: nothing used." Opening another page, switching Purchase / Retail sale, closing the check sheet or leaving the app switches the mic off and uses nothing. First use in the Android app asks for the microphone ("Microphone allowed. Now tap the mic and speak."); refused, or no recogniser, or offline each have their own message.
- **Who:** everyone, per phone.
- **Status:** `Decided` (D-088 / #663 on by default); tap to start, tap to send (D-129).
- **Source:** #663, `docs/voice-billing.md`, `www/js/ui/voice-mic.js` (isOn), `www/js/modules/voice-billing.js`, `voice-billing.test.js`.

### B-BILL-112 What voice understands
- **Behavior:** In any order, Hindi or English: party ("Ramesh se", "customer Ramesh"), lines ("gehun 10 kilo 25"), bag weights ("wheat bags 23, 24.5, 22 at 25"), "rate 26", payment ("cash 500", "online 300", "udhaar 200"), the rest ("baaki udhaar", "baaki cash"), whole bill ("pura cash"), labour on purchases ("labour 60", "labour 6 per bag", "labour band"), "note …", and for the owner on a new bill the day ("kal"). Others saying a day get "Date not changed (…): only the owner can change a bill's date, and not on an edited bill."
- **Who:** everyone; day by the owner only.
- **Status:** `As built` (#498, VB-1).
- **Source:** `docs/voice-billing.md`, `www/js/utils/voice-bill-parse.js`.

### B-BILL-113 Voice check sheet and Fill bill
- **Behavior:** Everything heard shows in "Check what was heard": each part can be unticked or changed (**Correct** for a line's item, kg, rate); unclear parts are marked; **Speak to add more** (the same tap, then **Send**) adds to the sheet. A party is used only when exactly one known party fits; otherwise the sheet asks. Only **Fill bill** puts it on the page as typing would (ticked lines through Add to bill with its checks). Voice never saves. "Read aloud" uses only an on-phone voice.
- **Who:** everyone.
- **Status:** `As built` (#498, #81).
- **Source:** `docs/voice-billing.md`, `voice-billing.js`.

### B-BILL-114 Undo voice
- **Behavior:** **Undo voice** under the 🎤 (or saying "undo" / "wapas") takes back the last voice change (up to the last 10): lines it added and boxes it filled, only where nothing changed since ("Undone where nothing changed since; lines or boxes changed after voice were kept."). Saving or clearing the bill ends its voice changes. Nothing to undo: "Nothing to undo."
- **Who:** everyone.
- **Status:** `As built` (#131).
- **Source:** `#436`, `www/js/utils/voice-undo.js`, `voice-billing.js`.

## Photo of weights

### B-BILL-115 Photo of weights switch and button
- **Behavior:** Purchase only. Shown unless the owner switched it off (Settings › Billing tools › Photo of weights, for every phone; on by default, B-ACC-115), when the build has App Check and the device can pick a photo. A camera button beside Weight asks **Camera** or **Gallery** (the camera opens only from that tap), then **Crop** (drag / resize the box, **Turn 90°**, **Retake**, **Use**; the box is remembered on the phone). Only the cropped part is read. Offline: "No internet. Please type the weights." and the cursor goes to Weight.
- **Who:** switch: owner; button: everyone when on.
- **Status:** `Decided` (D-070; D-088 / #663 on unless the owner switches it off, replacing D-015's off until switched on).
- **Source:** `#638`, #663, `docs/photo-weights.md`, `www/js/ui/photo-weights.js` (photoWeightsOn), `photo-weights.test.js`.

### B-BILL-116 Checking and adding photo weights
- **Behavior:** "Check the weights" lists the weights first with the photo as a small thumbnail ("Photo ›" opens it with numbered boxes). Unclear ones are yellow; crossed-out ones are listed apart ("Add back"). Each can be changed or removed, more added; "N bags · X kg" shown and checked against a total or count written on the sheet (a mismatch warns only). A bag over 100 kg is asked as when typed. **Add N weights** only adds the chips ("N weights added. Pick the item and rate, then tap Add to bill."); it never adds a line or saves. A small copy of the photo is kept on this phone only (B-BILL-121). Limit used up for the day (Google names a per-day quota): "Photo reading limit reached for today — please type the weights." Too many requests in a minute, or Google busy (any other 429): "Too many requests to Google just now. Wait a minute, then tap Try again — or type the weights." App Check refused (the app first tries once more by itself with a fresh check): "Google couldn't check this app just now. Tap Try again, or type the weights." **Try again** sends the same crop again, no new photo. Every photo not read is reported to Diagnostics › Errors ("Photo of weights: not read (reason, status)"; no photo, no weights).
- **Who:** everyone when on.
- **Status:** `Decided` (D-070; the copy kept on the phone: D-113; the messages, Try again and the fresh App Check: D-128).
- **Source:** `docs/photo-weights.md`, `www/js/modules/photo-weights.js`, `purchase.js` (addWeights).

### B-BILL-121 Weights photo kept on the phone that took it
- **Behavior:** At **Add N weights** a small copy of the checked photo (at most 1280 px, about 200 KB) is kept on this phone only, with the weights added from it and the weights as read. It waits with the bill being entered and is linked to the bill when it is saved (also an edited bill); **Clear** drops it once Undo has passed (Undo keeps it), **Keep as draft** keeps it. History › that Purchase bill shows **Weights photo** ("Only on this phone · N bags · X kg"; "Weights photos (N)" when several), which opens the photo full screen (pinch or double-tap to zoom, ‹ › between photos) with the weights beside it, and the reading when it was changed before adding. Other phones show nothing. Never uploaded; deleted after 60 days (at app start).
- **Who:** everyone, on their own phone.
- **Status:** `Decided` (D-113).
- **Source:** `docs/photo-weights.md`, `www/js/services/weight-photos.js`, `www/js/ui/weight-photo-view.js`, `www/js/ui/photo-weights.js` (WeightPhotoDrafts), `weight-photos.test.js`.

## Doubtful rates notice

### B-BILL-117 Doubtful-rate notice on Stock and Money
- **Behavior:** While a loaded, not deleted bill has a line at least 5× (or at most ⅕ of) today's Items & rates rate of its item, confirmed or not, Stock and Money › Worth (purchases) and Money › Profit (all kinds) show "1 bill has a doubtful rate and changes these numbers. Wheat: ₹260/kg, Items & rates says ₹26/kg." with **Open bill P…** for the newest such bill. Nothing is changed by it.
- **Who:** whoever sees those pages.
- **Status:** `As built` (U-01, REC-01).
- **Source:** `www/js/ui/doubtful-rates.js`, `calc/billing.js` (doubtfulRateBills).

## Printer setup and test print

### B-BILL-118 Printer button in the top bar
- **Behavior:** On Billing and Wholesale, in the Android app only, a printer button next to the bell shows a dot: green connected, amber connecting, grey saved but not connected, none when no printer is saved. A tap opens the printer controls of Settings › Printing & receipts in a sheet over the bill (switch, status, saved printers with **Connect**, Scan, Test print, Disconnect). Closing it leaves the bill as it was. The website has no button ("Printing works in the Android app.").
- **Who:** everyone in the Android app.
- **Status:** `As built` (#501).
- **Source:** `#503`, `www/js/ui/printer-shortcut.js`, `docs/printing.md`.

### B-BILL-119 Saved printers and Nearby devices
- **Behavior:** The printer switch is on by default on each phone (B-ACC-112), and Bluetooth is asked only when scanning or printing. Up to 5 printers are saved on the phone, each with its paper width (58 mm or 80 mm). Android 12+ needs Nearby devices before any connect; a banner "The printer needs Bluetooth permission (Nearby devices)." offers **Allow**; refused: "Android did not allow it. Open Android Settings › Apps › this app › Permissions and allow Nearby devices." Disconnect only drops the link until the next Print.
- **Who:** everyone (per phone).
- **Status:** `Decided` (D-081 for Disconnect; D-088 / #663 switch on by default, Bluetooth asked only when scanning or printing); `As built` otherwise.
- **Source:** #663, `printer-settings.js` (MAX_SAVED_PRINTERS, normalizePrinterSettings), `printer.js` (bluetoothPermission, rememberPrinter), `printer-setup.test.js`.

### B-BILL-120 Check the printer
- **Behavior:** In the printer panel: a connection check list (printer and paper width, Bluetooth on/off, Nearby devices, connected now, last print time and result; **Check connection** refreshes it). **Print a test page**: one line in the printer's own font, then a picture with shop name, date and time, app version, printer and paper width, an English and a Hindi line, a 1 mm ruler, a QR code and "Test OK" ("Test page sent to the printer. Check the paper."). **Print a photo**: Take photo / Choose photo, fitted to the paper (384 dots at 58 mm, 576 at 80 mm), at most 1,200 dots tall, black-and-white pattern (Atkinson or Floyd–Steinberg), brightness and contrast; **Print** shows "Printing… N%" and **Stop printing**.
- **Who:** everyone in the Android app.
- **Status:** `As built`.
- **Source:** `#564`, `www/js/ui/printer-test.js`, `docs/printing.md`.
