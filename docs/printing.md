# Printing

Receipts are drawn on a canvas, packed into a 1-bit raster and sent as one ESC/POS
`GS v 0` image (`www/js/services/printer.js`). The owner wants raster printing only:
no printer fonts or code pages, so Hindi prints the same as English.

## Android: Bluetooth plugin

The APK talks to the printer through **`cordova-plugin-bluetooth-serial`** (Bluetooth
Classic, SPP/RFCOMM), wrapped by `cordovaTransport()` in `www/js/services/printer-link.js`.
`cordova-plugin-android-permissions` asks for Nearby devices on Android 12+: `BLUETOOTH_CONNECT`
and `BLUETOOTH_SCAN` (one dialog; SCAN is `neverForLocation`, so no location prompt). Both are
needed before any connect: the plugin's connect thread calls `cancelDiscovery()`, which throws
without SCAN and closes the app. `PrinterLink.canConnect` refuses the link until both are granted.
Capacitor runs Cordova plugins as they are.

Reports: `services/printer-telemetry.js` adds the step (scan, connect, print), the printer's
Bluetooth name, Android version and both permission states to Crashlytics (custom keys, logs, a
non-fatal report on each caught failure; crash reports are always on in the APK). A connect is marked on the
phone while it runs; if the app closes during it, the next start sends "App closed during printer
connect" to the `telemetry` collection (Diagnostics) too. No MAC address.

The website has no Bluetooth path (no Web Bluetooth / Web Serial transport): Settings says
"Printing works in the Android app", and Billing's printer button is not shown.

### One-tap Print (D-081)

Every Print (Billing's save and print, History's Reprint, the last saved bill, statements, expenses,
rent receipts) goes through `PrinterService.ensurePrinter()`: the printer in use; else the last saved
one, even after Disconnect or with the switch off (Disconnect is cleared and the switch turned on); else,
when Nearby devices is already allowed (Android 12+) and Bluetooth is on, the phone's only paired device,
which is then saved as the printer in use. Nothing is asked and there is no preview first. Only with no
printer known does Billing ask **Save only** / Cancel, and other prints show the picture. A failed print keeps
the bill saved and shows its picture with Print to try again. Plain JavaScript over the plugin's `list()`:
no native change.

### Billing's printer button

`www/js/ui/printer-shortcut.js`: a button in the app bar next to the bell, on Billing and
Wholesale, only where `PrinterService.isAvailable()` (the plugin is there). Its dot is
`data-state` connected / connecting / saved / none, redrawn on `PRINTER_CHANGED`
(`utils/events.js`, emitted by `PrinterService.updateStatus()`). A tap puts the Settings page in
(`TemplateLoader.ensurePage('settings')`) and moves its `#printerPanel` into the `#printerSheet`
sheet; closing (✕, scrim, Esc, Back, or leaving the page) moves it back. One copy of the
panel, the same handlers, and the bill on the form is never touched.

### Check the printer (test page and photo)

In the printer panel (Settings › Printing & receipts, and so also in Billing's printer sheet),
`www/js/ui/printer-test.js`, imported on first use (service worker `LAZY_ASSETS`):

- **Connection check** (a list, refreshed with the printer status and after each test; **Check
  connection** asks again): printer chosen (name, paper width), Bluetooth on/off, Nearby devices
  (`BLUETOOTH_CONNECT` + `BLUETOOTH_SCAN`; "not needed" below Android 12), connected now, and the
  last print's time and result (this phone, `localStorage.printerLastTest`, or a newer print this session).
- **Print a test page**: one line in the printer's own font (`Printer font: OK …`, ASCII only),
  then a picture: shop name, date and time, app version and build, printer and paper width, a line
  of English and one of Hindi, a 1 mm ruler numbered every 10 mm, a QR code, "Test OK". Printer
  fonts have no Devanagari, so Hindi only prints in image mode (as every bill does); the font line
  shows whether text mode works at all.
- **Print a photo**: Take photo / Choose photo in the app (file inputs, as photo of weights; no
  camera plugin). The preview is what prints: fitted to the paper width (384 dots for 58 mm, 576
  for 80 mm; the printer's width, changeable here), at most 1,200 dots tall (a taller photo is made
  smaller), dithered to black and white (Atkinson, or Floyd–Steinberg) with brightness and contrast.
  **Print** shows a progress line and **Stop printing**.

Bytes (`www/js/utils/escpos-image.js`, pure, `__tests__/escpos-image.test.js`): `ESC @ ESC a 1`,
then `GS v 0` bands of whole rows of at most 1 KB each, then `ESC d 3 GS V A 3`. `PrinterLink.sendChunks`
writes the chunks one at a time with 60 ms between them (cheap printers have small buffers), as one
job in the print queue; Stop between chunks sends only `ESC d 3` (feed), so the printer is never left
inside an image. Each chunk is its own `Uint8Array`: the plugin's `write` sends `data.buffer`, so a
view into a bigger buffer would send all of it. Every failure (no printer, permission, Bluetooth off,
connect, write, unreadable photo) shows a message and sends a Crashlytics non-fatal through
`PrinterTelemetry.error(step)` with the `printer_*` keys (`test_page`, `test_photo`, `test_page_draw`,
`test_photo_pick`, `test_photo_load`, `test_photo_render`, `test_check`).

The two Capacitor printer plugins (`@capacitor-community/bluetooth-le`,
`capacitor-thermal-printer`) and the `escpos-buffer` package were never used by the app
and were removed (#135). `android/app/capacitor.build.gradle` and
`android/capacitor.settings.gradle` are generated by `npx cap sync android`; commit them
whenever a plugin is added or removed, so a sync leaves no diff.

### WhatsApp: the bill as its receipt picture

Every WhatsApp button on a bill (Billing and Sales "Share draft", Wholesale, History › bill ›
Share, the "Last saved" strip) sends the **receipt picture**, not text
(`services/bill-image-share.js`). So do a bill form's after-save sends (D-126, D-129, D-131, D-133): after a successful Save or Save and print, once
the printing is done or skipped, the saved bill's picture (no COPY mark) goes to the Phone field's chat with no caption
or text at all (the WhatsApp toggle at the end of the Phone row, ON; enabled only for a mobile number), and to
WhatsApp's own list with the caption, where the person picks the group ("WhatsApp to group (name)" in the tick row
under Customer | Phone, shown only with a group name set). The person taps Send in WhatsApp. The action bar's WhatsApp button is
Share draft (not saved), as before D-129.
- **One layout:** the picture is drawn by the printer's own receipt drawing
  (`receipt-drawing.js` `_renderBillCanvas` → `_drawBill`, with the same `receiptOptions()`: footer,
  QR, receipt language, logo). A change to the slip changes the picture too; a test pins the same
  lines at the same places for the same bill. It is the 58 mm layout drawn at 2× (768 px plus a
  white margin), in grey, not turned into printer dots. Hindi uses the same font path as the print.
  A draft carries the "DRAFT, not saved" mark; a reprint carries COPY.
- **Caption** with the picture: at most four short lines in the app language, the same for a sale
  and a purchase (no bill title, D-120, D-123). First `Bill #123 · ₹25,496 · Due ₹5,496`
  (`बिल #123 · ₹25,496 · बकाया ₹5,496`): no `#N` without a bill number; a draft reads
  `Bill (draft) · ₹4,500`, a reprint `Bill #123 (COPY) · …`; the due only when some is owed. Then, each
  only with its data (`paymentContactLines`): on a purchase `Pay online: ₹20,000` (`ऑनलाइन भुगतान: ₹20,000`), on a
  retail or wholesale sale `Paid online: ₹20,000` (`ऑनलाइन मिला: ₹20,000`, received already), when the
  bill has an online part (D-112's Online); the party, `Customer: Anil bhaiya` (`ग्राहक: …`), when
  there is a number, a UPI ID, an online part or a due; the number (10 digits, no spaces) alone, then
  the UPI ID alone (the first one in the bill's note, owner 24 Dec; an old bill's `customerUpi`), each on
  its own line so a long-press copies exactly it; at most five lines. No online part but a due: no second amount line
  (the first line says Due). A bill paid in cash with no number keeps the one line. The text-only
  message ends with the same lines. The printed bill shows the phone under the name (Party phone, below).

  ```
  Bill #P20261220-004 · ₹25,496 · Due ₹5,496
  Pay online: ₹20,000
  Customer: Anil bhaiya
  9876543210
  ```
- **Android app:** the PNG goes to the app's cache (`@capacitor/filesystem`, `bill-share/`), then
  `AppShell.shareToWhatsApp` (`AppShellPlugin.java`) sends it with `ACTION_SEND` to WhatsApp, or
  WhatsApp Business (Android asks which when both are installed). With the customer's number
  (`billPhone`: the bill's Phone box, `customerPhone`, first; never a UPI ID; else an old stored phone
  or an old picked contact's "Name - Number") it adds `jid` = `<91…>@s.whatsapp.net`,
  so WhatsApp opens that chat with the picture attached; without a number WhatsApp asks whom to
  send it to. `jid` is not a documented WhatsApp API: when WhatsApp ignores it, it still asks whom.
  WhatsApp not installed, or an APK before rc22: Android's share sheet (`@capacitor/share`).
- **Browser:** Web Share with the file; without it, the picture is downloaded and WhatsApp opens
  with the text.
- **Share as text:** press and hold (right-click on a computer) any of these WhatsApp buttons. If
  the picture can't be made or shared, the text goes by itself with a toast ("The bill picture could
  not be shared, so the bill went as text."); closing the share sheet sends nothing. The text goes
  to the customer's chat (`wa.me/<number>`) when the bill has the number. Text format: dates
  "25 Nov 2026, 12:14 am", lines "₹55.00 × 20 kg = ₹1,100" (rate with paise, whole-rupee
  amounts, MONEY-TEXT).
- **Item names (owner decision 2026-12-04):** the slip, the picture and the text name each line by
  its item id in the catalogue (`lineItemIdentity`), so they show the item's current name: Hindi on
  a Hindi or Mixed receipt and in the Hindi text (`hindiName`, else the English name), else English. A
  line that matches no item keeps the name it was saved with. A name too long for its column goes on
  to more lines; it is never cut.
- **Receipt language (D-064):** Settings › Printing & receipts › Printed bill › Bill language:
  **Mixed (like old app)** (the default, and what an unset or old "same as the app" choice prints),
  English or Hindi. Mixed prints the header in English (Receipt, Bill and date, Customer, Note) and
  the item table and totals in Hindi, like the old app's slip (`receiptTextLang` in
  `utils/printer-settings.js`). The party reads "Customer" / "ग्राहक" on purchases and sales (D-009).
- **Old slip layout and wording (D-083):** the item columns start where the old app's did on the
  58 mm slip (Item 2, Rate 100, Qty 190, Total 320 of 384 dots), figures left-aligned under their
  headers; a column moves left only as far as its widest cell needs to stay on the paper and 10 dots
  clear of the next. The labels are the old slip's: वस्तु · दर(₹) · मात्रा(kg) · कुल(₹), then
  "कुल:" (the lines before labour), "मजदूरी:" (also on a retail sale with labour added, D-130: the amount alone) with the working as rate × bags ("6 × 36"), the bold
  "कुल:" payable, then the payment lines (English: Total, Labour, Total, then Cash, Online, Total paid / Total
  received, From advance, Due). Every slip and shared picture ends with a small centred **"by happa"**
  (#109), in English in every receipt language.
- **Party phone (D-123, amended 24 Dec):** under "Customer: <name>", in the same font and the header language,
  the party's mobile number on its own line, grouped 5 + 5 ("Phone: 98765 43210", "फ़ोन: 98765 43210"), and the UPI ID
  on the next line ("UPI: name@bank", "यूपीआई: …"); either only when the bill has it, so a bill without one prints as before.
  The UPI ID is the first one in the bill's note (owner, 24 Dec; an old bill's `customerUpi` first), printed alone on every
  bill kind, Wholesale included, even without Print in bill (never the rest of the note); it is left out when the printed
  note (Print in bill) already shows it, so it never prints twice.
  The number is `customerPhone` (or an old bill's `phone` / `mobile`), else the number in an old picked-contact name
  "Name - Number": then the name prints without it and the number goes on the Phone line, so it never prints twice
  (a different stored number keeps the name whole, as it tells two people apart). Free text in `customerContact` is not
  printed. `receiptPartyLines()` in `utils/bill-share.js` (pure); every bill kind, reprints, copies, drafts, the
  shared picture and Test Print / the Settings preview (its sample bill carries a made-up 98765 43210).
- **Payment lines (D-112):** under the bold payable, each line only when its amount is above ₹0,
  label left and amount in the totals' column (58 and 80 mm):
  ```
  कुल:          ₹1,200   (bold payable)
  नकद:            ₹500   Cash
  ऑनलाइन:         ₹500   Online
  कुल भुगतान:     ₹1,000  Total paid / कुल प्राप्त: Total received; only when both cash and online are above ₹0
  एडवांस से:       ₹100   From advance: an advance adjusted on the bill (D-107)
  बकाया:          ₹100   Due (bold)
  ```
  All cash prints only "नकद:", all online only "ऑनलाइन:" (online money always has its own Online
  line, never only a total, never "UPI"), unpaid only "बकाया:". Amounts are what the bill holds
  (`receiptPaymentLines()` in `utils/bill-share.js`: BILL-PAY, BILL-DUE), so a reprint after a later
  payment shows the bill as it stands. The shared picture, desktop printing and the WhatsApp text
  print the same lines (the text in the app language: Cash / Online / Due). A difference ignored at
  the save prints nothing (BF-IGNORE).

- **Header, section lines and logo (D-122):** the logo (if set) prints centred on its own line at the top,
  at most 72 dots tall (about 9 mm) and 240 wide on 58 mm paper, aspect kept, never enlarged (`LOGO_PRINT_MAX` /
  `LOGO_PRINT_MAX_H` in `utils/printer-settings.js`, one place to change it; D-124 amended 24 Dec, the owner wanted it
  smaller), scaled with the slip on 80 mm (× 1.5) and in the WhatsApp picture (× 2). A stored logo bigger than that is
  brought down with the 1-bit block downscale (a dot is black when at least 40% of its block is, so thin strokes stay;
  kept for the next slip), then drawn dot for dot. 8 dots of paper are left before the business name; the name (bold) and the details line are centred below it
  and wrap onto more lines when too long (they never run off the paper). The packet weights list (each line
  with more than one bag) comes next, under the shop's block and before the title (amended 20 Dec); with no
  logo, name or details it starts the slip. Then the slip has lines **between sections only** (option C), every
  one 1 dot thick (the owner wanted them lighter; a thermal printer has no grey): under the shop's block (none
  when the shop has none of it), after the weights list, after the Bill / date / Customer block, under the item
  heading row, after the last item, after the bold Total when payment lines follow, and after the payment lines
  (or the Total), before the note and the footer. Between two items' weight blocks the line is dotted (1 dot
  on, 3 off), so it reads lighter than a section line. No line above the first block, none between item rows or
  between payment rows, and never two lines together; with no weights the slip is as before. The title
  "Receipt" / "रसीद" is underlined (2 dots, so it stands out; as wide as the word, centred just under it; COPY
  and DRAFT marks are not). Lines and the underline are pure black, snapped to whole pixels of the canvas as
  drawn (58 mm × 1, 80 mm × 1.5 so a 1-dot line is 2 printer rows there, the shared picture × 2): no grey edge, so a 1-dot line prints at every
  darkness (light, normal and dark were checked on 58 and 80 mm) and the WhatsApp picture shows what the printer
  prints. Every bill drawn by `receipt-drawing.js` has them: sales, wholesale, purchases, drafts, copies,
  reprints, Test Print, the Settings preview and the WhatsApp picture. Positions come from
  `utils/receipt-layout.js` (pure: text heights, `wrapWords`, `titleUnderline`, `dottedRuleDots`).
- **Logo clean-up (D-122):** `PrinterService.makeLogo()` reads the picture (at most 1,200 px on its longer
  side), cuts the near-white margins (a pixel darker than 235 is ink), scales it into 384 × 120 dots with
  high-quality smoothing (from the picture itself), then makes it black and white: a flat logo (at most 25%
  mid-grey pixels outside its four main grey levels, so a plain colour fill counts as flat) by Otsu's
  threshold, worked out up to 4× larger and brought down with a block downscale (a dot is black when at least
  40% of its block is), so thin lines stay; a photo-like logo by Floyd–Steinberg dithering. A blank picture
  is refused ("could not use the picture"). The image maths is
  pure, in `utils/logo-image.js` (`__tests__/logo-image.test.js`). The stored logo keeps its form
  (`{ width, height, bits }`, at most 384 × 120, `LOGO_BITS_MAX`), so the rules did not change; a logo saved
  before keeps printing as it was until it is picked again. The slip draws the logo dot for dot (no
  smoothing), so it stays crisp on 80 mm paper and in the shared picture; the rules start on even rows, so on
  80 mm (× 1.5) they start on whole printer rows. Below a rule the gap allows for Hindi vowel signs.
- **The app's logo when the shop has none (D-124):** with no shop logo (`receipt().logo` is null) the slip prints
  the app's own icon in the same place and size as an uploaded logo (centred at the top, at most 72 dots tall;
  the Bahi icon prints as a 72 × 72 dark rounded square with a white "B", converted straight at that size from the icon
  for crispness, not downscaled from a bigger copy; `APP_LOGO_VERSION` 2 makes phones convert it again). The icon is the running build's own:
  the biggest plain PNG in its `manifest.webmanifest` (`appIconSrc()` in `utils/app-logo.js`; today
  `icons/icon-512.png`), so another brand built from `config/targets` prints its own icon, never Bahi's. It is
  converted on the phone by the same `makeLogo()` as an uploaded logo (trim, Otsu, block downscale, D-122), once:
  kept in memory and in localStorage `receiptAppLogo` under the app's package, a conversion version, the icon's
  path and a hash of its bytes (`appLogoCacheKey()`): once a session the icon file is read again (a local, cached
  file) and a changed icon is converted again; bump `APP_LOGO_VERSION` only when `makeLogo()` changes. Nothing is
  written to Firestore. `PrinterService.ensureAppLogo()` runs when the phone is idle after the first screen and before a
  print, a preview or the WhatsApp picture (waiting at most 2.5 s the first time); `receiptOptions()` then gives
  the drawing the shop's logo, else the app's (`printLogo()`). An uploaded shop logo always wins. Settings ›
  Printed bill › **Print app logo when no shop logo** (दुकान का लोगो न हो तो ऐप का लोगो छापें), on by default,
  is kept **on each phone** (`printerSettings.appLogo`): `settings/app.receipt` only accepts its five keys
  (`settingsReceiptOk()` in `firestore.rules`), so sharing it would need a rules change. It applies to every bill
  slip, Test Print, the Settings preview and the WhatsApp picture.

### Cordova or Capacitor for Bluetooth? (decision, #135)

**Stay on the Cordova plugin for now.**

| | Cordova `bluetooth-serial` (current) | Capacitor options |
|---|---|---|
| Printer type | Classic SPP: what the cheap 58/80 mm shop printers speak | `bluetooth-le` is BLE only; most of these printers have no BLE, or a vendor-specific BLE service with 20–512 byte writes (slow, per-model) |
| Works today | Yes: connect, write, list, isConnected, drop callback | `capacitor-thermal-printer` (0.2.x) is young, little used, and would replace our raster path with its own |
| Maintenance | Unmaintained since 2017, but small and stable; Android 12+ permissions are asked by the app | Maintained |
| Cost to switch | — | A custom Capacitor plugin (`BluetoothSocket` RFCOMM: list / connect / write / isConnected, about 150 lines of Java) plus a new transport in `printer-link.js` |

The switch is not trivial and buys nothing today. Revisit it when one of these happens:
- a Capacitor upgrade drops Cordova plugin support;
- a newer Android or `targetSdk` breaks connect or write on the shop's phones;
- the shop moves to a BLE-only printer.

Then write the small RFCOMM plugin under `android/` and add a transport with the same
shape as `cordovaTransport()` (`available`, `canCheck`, `connect(id, onDrop)`, `disconnect`,
`isConnected`, `write(bytes)`, `list`); `PrinterLink` and everything above it stay as they are.
