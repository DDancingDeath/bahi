# Billing (purchase, retail sale) and Wholesale

Part of the [owner guide](../owner-guide.md) (one file per page). Hindi: [billing.hi.md](billing.hi.md). The codes in brackets are spec IDs in [calculations.md](../calculations.md).

Managers and members open the app on Billing; the owner opens on Today. A reload keeps the page you were on, so a bill being typed stays.

While a bill is being typed:

- **Customer name** (Purchase and Retail sale both say "Customer"): typing lists the names already on the bills on this phone
  (purchases on Purchase, retail sales on Retail sale), newest first, with what is open
  on them, the same amount as the "Already owes" line (PARTY). Latin and Hindi spellings
  find each other ("ramesh" finds "रमेश कुमार"). Tap a name, or pick it with ↓ ↑ and Enter
  (Esc closes the list). Nothing extra is read from the internet. After you leave the
  field, a new name close to a known one ("Seeta Devi", "Sita Devi Ji") shows "Did you mean
  Sita Devi?": **Use** takes the known name, "Yes, it's right" keeps yours. It never stops
  the bill.
- **Contact button** (next to the name): picks a name from the phone's contacts. In the Android
  app the phone asks once for the Contacts permission on the first tap; if it was refused, the
  app says where to allow it (phone Settings › Apps › this app › Permissions › Contacts). In
  Chrome on Android it opens Chrome's contact list. Elsewhere (computer, iPhone, other browsers)
  the tap says picking contacts isn't available and puts you in the name field. The name alone goes
  in the name field and the number (the first mobile number, an Indian number as 10 digits) in the
  **Phone** box, so the person is one party on Dues. Bills saved before as "Ramesh - 9876543210"
  stay as they are: the "Already owes" line falls back to the plain name's bills, marked "(older
  bills)", and Dues' "Same person?" suggests joining the two names; nothing is merged by itself.
  Hidden for roles with Phone contacts off (Settings › Roles & access).
- **Customer and Phone** sit in a card like the line card below them, so their edges line up. On a
  phone, Phone is under the name; from 600 px wide Customer (about 60%) and Phone (about 40%) share one
  row, with the 🎙 at its end, and the lines under them span the card.
- **Phone** (under or beside the name, on Purchase, Retail sale and Wholesale; optional): a 10-digit
  mobile number ("Mobile number"). Spaces, dashes and +91 are taken out. Anything else shows "Not a
  10-digit mobile number. It is saved as typed." and never stops the save. **A UPI ID goes in the bill's
  note** (Add note): typed in the Phone box it shows "UPI ID? Put it in the note." and is not saved as
  the phone. When you choose or type a known name and the box is empty, the number of that party's latest
  bill on this phone fills it; what you typed or picked is never replaced. Saved on the bill; the printed
  bill shows it under the name ("Phone: 98765 43210"), and the WhatsApp chat and the caption use it. A
  UPI ID in the note prints alone under the phone as "UPI: name@bank" on every bill (Wholesale too),
  even without Print in bill (only the ID, not the rest of the note; not twice when the note is printed),
  and ends the WhatsApp caption and text on its own line. Bills saved earlier with a UPI ID in the Phone box still print and share it
  ("UPI: name@bank"). Editing a bill, drafts and the auto-save keep the phone.
- **WhatsApp button beside Phone** (Send bill to customer on WhatsApp): a square button at the right end of the Phone
  box, the same size as the 🎤 and right under it on a phone (on a wide screen, in the same row after Phone, before the
  🎤). It is always there, so nothing moves: greyed until the Phone box holds a 10-digit mobile number (never a UPI ID or
  other text), and a tap on it then says "Enter a mobile number first". With a number, one tap turns it **ON** (filled
  WhatsApp green, a white icon and a small check; "Will send on WhatsApp after save") and the next tap **OFF**
  (outlined; "Won't send on WhatsApp"). ON, after **Save** or **Save and print** (once the printing is done or skipped)
  the saved bill's picture opens in that number's WhatsApp chat, with no text.
- **The tick row**: under Customer and Phone, starting at the fields' left edge, the group's tick and Save to contacts,
  each shown only when it applies, on one line when they fit, else wrapping; with neither the row takes no room.
- **WhatsApp to group (Family)**: shows only once your group's name is set in Settings › Billing tools › **WhatsApp
  group** (on each phone; empty hides it). Ticked, after the save WhatsApp opens with the same picture and you
  pick the group: no app can open a WhatsApp group by itself, so pin the group in WhatsApp to have it on top. With both
  ticked, the customer's chat opens first and the group follows when you come back to Bahi.
- For both, you still tap **Send** in WhatsApp: no app can send a WhatsApp message by itself. A new bill starts with the
  last choices made on this phone (off the first time); a bill opened to edit starts with both off (you can still
  turn them on). Never for a draft
  or a save that failed; a bill saved on this phone only (offline) is sent too. Without WhatsApp, the phone's share sheet
  opens. In a browser, a share must follow a tap closely: after a slow save or print, or for the second of the two, the app
  says to tap WhatsApp on the saved bill instead.
- **Save to contacts**: the third tick of the row
  (Android app only, for roles with Phone contacts on) shows for a mobile number that isn't in the phone's
  contacts; without the Contacts permission the app can't look, so it shows, and the phone asks for the
  permission only when you save with it ticked. A new bill starts with the last choice made on this
  phone (on the first time); a bill opened to edit starts with it off. Ticked, the save adds the bill's
  name and the number to the phone's contacts (skipped if the number is there by then); if that fails,
  a short message says so and the bill stays saved. If you refuse the permission, the tick turns off and
  stays off on this phone, so later saves don't ask again until you tick it.
- **A number already known**: when the Phone box gets a mobile number (typed or filled in) that a
  party on this phone's bills, or a phone contact (Android app, only when the Contacts permission is
  already on), has under another name, a short line under the box asks "98765 43210 is saved as Anil
  Bhaiya Aadhat. Use this name?" with **Use** and **Keep mine**. **Use** puts that name in the name box
  (the name on the bills first, so Dues keeps one person; the contact's name, when it is another one,
  is offered on a second line); **Keep mine** hides it for this bill. With no name typed yet, the
  known name is filled in without asking. Never for a UPI ID, and not on a bill opened to edit unless
  its phone is changed. Nothing stops the save.
- **Line amount** (BF-LINE) = kg × rate, rounded to the rupee.
- **Bill total** (BF-TOTAL) = the sum of the lines.
- **Labour** (BF-LAB) = labour rate × heavy packets (above 30 kg by default),
  unless typed by hand. **Payable** (BF-PAYABLE) = bill total − labour.
- **Labour on a retail sale** (BF-SALE-LAB): type the amount in **Labour**; it is 0 on every new bill and nothing is
  worked out for you. It is **added** to what the customer pays: **Total receivable** (BF-RECEIVABLE) = the lines + labour, so
  10 kg × ₹30 with ₹20 labour is ₹320. The printed bill, WhatsApp and History show a Labour line only when there is some. It counts
  in your sales, dues, money received and profit, never in an item's rate, sales or stock, and not in Today's Labour card
  (that is purchases). Paying the workers is still a Labour expense. Wholesale has no Labour box. Leaving the box shows
  the amount as it is saved (12.5 → 13). An app version from before labour on retail sales cannot change the total or the
  labour of a sale that has labour: its save is refused, so the labour is never dropped; payments still work.
- **Cash / Online / Due** (BF-SPLIT): must add up to the payable (purchase) or
  total (sale) within ₹1, or the bill is not saved. A difference under ₹5 (BF-IGNORE, Settings › Billing tools)
  is let through silently: the bill saves and prints, and the due stays as typed. Ticking a row's box puts what the
  other rows leave unpaid in it (the whole bill when they are empty; nothing when it is all paid),
  unticking it puts 0 there; a row with an amount is ticked. "Rest → Due" puts what is left in Due; when more than
  the total was paid, the extra stays as the party's **advance**: Due below 0, shown as "₹500 advance".
- **Adjust ₹X advance** (purchase, DUE-ADJUST): shown under Due only when the supplier has an advance
  added on Dues (They owe us) still open, and never on an edit; unticked at first, so nothing changes unless you
  tick it. Ticked with nothing in Due, the rest of the bill goes to Due. When the bill is saved, as much of its due
  as the advance covers (oldest advance first) is settled: the bill and the advance both show "Adjusted from
  advance" and no money moves. Without internet the bill is saved with its due and the advance is not adjusted
  (the message says so). A bill with an adjusted advance can't be edited.
- **Editing a saved bill**: cash and online stay as entered; a new total shows ₹X left / extra as on a new
  bill. Cash or online below what was received later on the bill is refused. A cleared bill that owes again is open again.
  **Cancel edit** on the "Editing #…" notice, **Clear** or **Keep as draft** leave the edit without saving: the saved
  bill stays as it was and the form is an empty new bill of the same kind (**Undo**, for a few seconds, opens the edit again).
- **Wholesale profit** (WS-PROFIT) = total − cost (kg × the item's current
  average cost) − expenses. Shown as "—" when an item's cost is not known (never
  bought, no opening stock).
- **A line typed but not added** (BF-PENDING): Save or Print never drops it. A
  complete line (item, rate, weight) asks "Add this line and save" or "Discard
  line and save"; a half-typed one is named and the bill waits.
- **A very different rate** (BF-RATECHECK): a rate at least 5× today's rate of the
  item on Items & rates, or at most ⅕ of it, asks before the line is added and shows
  the money: "15 kg × ₹260.00 = ₹3,900. Today's rate ₹26.00 would give ₹390."
  **Fix rate** is the default; "Yes, ₹260.00 is right" adds the line and records who
  confirmed it. The owner sees every confirmed rate on Today's Day report and in Anomalies.
- **A very heavy bag** (BF-BAGCHECK): one bag (purchase) or packet (retail) weight above
  100 kg asks when it is added: "Bag weight 485 kg — usually under 100 kg. Did you mean
  48.5?" **Fix weight** is the default; "Yes, 485 kg" adds it and records who confirmed
  it. A retail weight typed without packets is the line's total and wholesale kg are
  totals: they are not asked. The owner sees every confirmed bag on Today's Day report and in Anomalies.
- **The usual rate** (BF-USUAL): at Save a rate more than 2× (or under ½ of) the usual rate
  warns, always with the unit: "Wheat: ₹50/kg is 2.1× the usual ₹24/kg". The usual rate is the
  item's rate on Items & rates; only with none there, the middle rate of its last 10 bills (at
  least 3, leaving out voided bills and bills that already carry a rate warning), so one wrong bill
  never becomes "usual". The warnings of all lines show as one "Check rates" message.
- **A per-quintal rate** (BF-UNITSLIP): a rate 50–200× the usual one says "₹2,400/kg looks like a
  per-quintal rate — usually ₹24/kg" and offers **Use ₹24/kg** (at Add to bill it puts the rate in
  the box; on a bill line it changes that line). The bill's rate column says "Rate ₹/kg".
- **Share draft (not saved)**: the WhatsApp button between the total and **Save** in the action bar (the one place:
  the ⋯ menu and Wholesale's links have no second copy); with no lines yet it
  says "No items in bill". It sends the bill on the form without saving it, as its receipt picture
  (the printed layout) marked "DRAFT, not saved", to the customer's WhatsApp chat when the Phone box
  (or an old "Name - Number" name) holds a number. Its caption is the bill line, then "Pay online: ₹X"
  (purchase) or "Paid online: ₹X" (sale) when part is paid online, "Customer: name", the number alone, then the note's UPI ID alone on the last line.
  Press and hold it to send the text instead (it ends with the same lines). Save first to
  record it. Both say "Customer". See [printing.md](../printing.md) › WhatsApp.
- **Print** (the filled, right-most button, with the printer icon: it saves the bill, then prints it; its name for screen readers and its tooltip say "Save and print"; the most used; **Save** beside it is outlined, both the same
  width; the desktop shortcuts stay on their buttons; the Enter key never saves or prints: in the Weight box it adds the weight, elsewhere
  the phone keyboard's key goes to the next box) saves the bill, then prints it straight away: on the printer in
  use, else the last saved printer (even after Disconnect), else the phone's only paired device, which is then remembered.
  Only in the Android app with no printer known at all it asks first: **Save only**, or Cancel to connect the printer in
  Settings. A print that fails after the save keeps the bill saved and shows the picture with Print to try again.
- **How it was paid, on the bill**: the printed bill, its picture and the WhatsApp text show under the total
  Cash, Online and Due, each on its own line and only when it is not ₹0; "Total paid / received" only when
  both cash and online were paid. A bill paid fully online always says Online.
- **Back-dated**: a bill for another day than today shows "Back-dated: 12 Nov" beside the total
  (and on the date line), day and month always.
- **Numbers typed in Hindi**: digits typed on a Hindi keyboard (१२३) go into the boxes as 123.
  Cash, Online and Due show commas the Indian way (1,25,000) once you leave the box.
- **Last saved**: after Save one line at the end of the form, above the action bar, shows the bill number and
  "₹total · Paid" (or "Due ₹…"; "saved on phone, not sent yet" offline); tap it to open the bill, with **Print**,
  **WhatsApp** and ×, until the next save on that form. Purchase, Retail sale and Wholesale have the same strip
  (Wholesale keeps it above its form).
- **Undo**: removing a bill line (×), a weight chip or a draft, and **Clear**, show "Removed … · Undo"
  for about 6 seconds. Clear says what goes ("3 lines, ₹16,191 will be removed") and offers **Keep as
  draft**; it is last in the ⋯ menu, after a line, in red.
- **One message per problem**: a problem shows once, at its field or bill line (no toast over the
  form, no "2 problems" banner unless the problem has no field). Save then reads **Fix 2** in red and
  takes you to the first problem; it never looks disabled. Once anything is in Due, the name box
  (just "Name" until then) says "needed if anything is due" beside its label.
- **Weights**: the chips are a dense grid of equal cells (4 a row on a 360 px phone, more when wider), each weight at
  one decimal (45.0, 23.5) right-aligned in tabular figures, a small × on each; the total is at one decimal too.
- **Each line once**: a line's bag / packet weights are one small line under the item ("3 packets:
  52.5 · 48.0 · 50.5"); tap the line to change it. Cash, Online, "Total paid / received" and Due
  always show, each with a tick box; Retail's "Sale total" (the lines alone) shows only when labour is added.
  Labour reads "7 bags × ₹6 = ₹42" once; tapping it opens the amount box, with the rule ("bags over 30 kg") behind
  an ⓘ (the bill and the slip keep "6 × 7"). Only lines already added to the bill count.
- **Rate far from usual**: one short amber line "⚠️ ₹25 · usual ₹55"; the full sentence is behind its ⓘ.
- **Drafts**: this form's drafts first, each with its lines and amount (or "1 weight, no lines yet")
  and the Customer; drafts with nothing in them are not listed. Drafts belong
  to the one who saved them.
- **Wholesale** uses the same form as Billing: the field names on the fields, Weight in kg, a tap on
  a line to change it, Notes behind **Add note** and the day behind **Change date**; Expenses and the
  profit are folded under **Expenses and profit**; the recent bills show only when there are some.
- **Share draft (not saved)**: sends the bill on the form to WhatsApp without
  saving it, as its receipt picture marked "DRAFT, not saved" (hold for text). Save first to record it.
- **Print** saves the bill, then prints it. With no printer connected the
  receipt is only shown as a picture, and the message says "Not printed".
- **Printer button** (top bar, next to the bell; Billing and Wholesale, Android app only): a dot shows the
  Bluetooth printer (green connected, amber connecting, grey saved but not connected, none when no printer is saved).
  A tap opens the printer controls of Settings › Printing & receipts in a sheet over the bill: switch on, status,
  saved printers (**Connect** with one tap), Scan, Test print, Disconnect. Closing the sheet leaves the bill as it was.
  The website has no Bluetooth printing, so the button is not shown there.
- "Save draft" keeps an unfinished bill; an unsaved bill is offered back at the
  next start. If that bill was saved meanwhile, Restore (or loading the draft)
  offers to open the saved bill instead of saving it again; an unsaved edit goes
  back on its bill, and if the bill changed since (a payment or an edit) the app
  first asks, showing both totals (BF-RESTORE).
- **A short form**: the bill's lines and "Total packets" show once a line is added; "Not split yet"
  shows only while Cash + Online + Due do not add up to the bill; Labour shows its working and amount only when
  switched on. Notes and "Print in bill" are behind **Add note** (open by themselves when the bill has a note);
  "Notes" sits on the box's top edge like the other fields, with "Print in bill" a small tick row under it.
  The bill is for today ("Today"); the owner can tap **Change date** to pick another day ("Back-dated: 12 Nov"). Save draft and Clear
  (which asks first when the bill has lines) are in the ⋯ menu beside Purchase / Retail sale; **Drafts** is there too, with
  its count, only when there are drafts (a number on ⋯ shows how many). Each field's name (Customer, Item, Rate,
  Weight, Notes) sits on the field's top edge and stays there after typing. A name can be typed with the phone
  keyboard's own 🎤 (voice typing): the name suggestions follow letter by letter as with typing, and the "Already owes"
  line's match under the plain name of a "Name - Number" waits until the keyboard has put the words in. On a phone the "Next bill no." hint is left out, and Save and Print are the same width. On every
  screen the Save / Print row starts with the bill's total: a short label (Payable / Receivable, 14 px) over the amount in large bold figures.
- **Voice** (VB-1, #498; off until switched on in Settings › Billing tools › Voice billing): one 🎤 for the whole
  page, a square button right of the Customer box (the box takes the whole row while voice is off). **Tap** it
  and speak: it turns into a **Send** button and keeps listening through pauses (a minute at most); tap **Send** when done.
  Holding it while you speak and letting go works too. Leaving the page switches the mic off. Say the bill in any order, in one
  go or several: the party ("Ramesh se", "customer Ramesh", "Ramesh ko"), lines ("gehun 10 kilo 25,
  chawal 5 kilo 30"), bag weights ("wheat bags 23, 24.5, 22 at 25"), "rate 26", the payment ("cash 500",
  "online 300", "baaki udhaar", "pura cash"), labour ("labour 60", "labour band"), "note …" and, for the
  owner, the day ("kal"). A **check sheet** shows everything understood, marks what is unclear, lets each
  part be changed or unticked, and **Speak to add more** adds to it. Only **Fill bill** puts it on the page,
  as typing would; voice never saves. A party is picked only when exactly one known party fits; otherwise
  the sheet asks. Saying only a name ("Ramesh se", or a known party's name alone) lists the closest parties
  (any script: "रमेश" ~ "Ramesh Bhai"), "Use … as said" and "Pick from phone contacts". A heard
  line can be corrected in the sheet (**Correct**: item, kg, rate); what was heard stays in a line under
  🎤; **Undo voice** (or saying "undo") takes back the last voice change; Settings can add a short beep
  after listening. In the Android app the first tap asks for the microphone. See
  [voice-billing.md](../voice-billing.md).
- **Photo of weights** (PW-1; Purchase only; hidden until the owner switches it on in
  Settings › Billing tools › Photo of weights): tap the camera button beside the weight box,
  pick **Camera** or **Gallery**, then **Crop** to the weights (drag the box or a corner,
  Turn 90°; the box is remembered on the phone) and **Use**. Only that part is read. The
  weights are shown for checking, with the photo as a small thumbnail ("Photo ›" opens it,
  with a numbered box on each weight), then the weights in the same order. Yellow ones were not clear; crossed-out ones are listed apart and left out.
  Each weight can be changed or removed and more can be added; the bag count and total
  are shown, and checked against a total or bag count written on the sheet. A bag over
  100 kg is asked as when typed (BF-BAGCHECK). **Add N weights** only puts them into the
  bag weights of the line: pick the item and rate, tap Add to bill and save as usual.
  The photo never saves anything to the bill. A small copy of it is kept only on the phone that
  took it, held with the bill until it is saved (a cleared bill drops it), so the reading can be checked
  later: History › the bill › **Weights photo**. It is never uploaded and is deleted after 60 days.
  Offline, or when the day's
  free photo reading is used up, the app says so: type the weights. When Google gets too many requests
  in a minute, or can't check the app just then (App Check), the app says which and offers **Try again**
  (the same photo is sent again). See
  [photo-weights.md](../photo-weights.md).
