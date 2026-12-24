# Settings, Admin, App health

Part of the [owner guide](../owner-guide.md) (one file per page). Hindi: [settings.hi.md](settings.hi.md). The codes in brackets are spec IDs in [calculations.md](../calculations.md).

- **Settings** is a short list: **Language** (English or Hindi; saved for the person, so it follows them to any
  phone, with this phone's choice as the fallback), **Account** (your name with Save, email, Change password, Switch user, Log out; Switch user checks for changes
  not sent yet like Log out, then shows an empty login card for the next person),
  for the owner and managers **Lock this phone** (off until a 4–6 digit lock number is set; after 2–30 minutes without use
  the app asks for it, also after the app is closed and opened again; it stays on this phone as a salted hash; forgetting
  it means logging out; while it is on, the Android app hides its screen from recent apps and screenshots), then one row per group. A row opens its group on its own page; **Back** (or the phone's
  back gesture) returns to the list. Rows you may not open are not shown.
- **Settings › Appearance** (everyone): Light, Dark or System (follows the device; saved on this device) and the
  **theme**: Modern Minimal (the default), Vintage, Classic, Nordic, Glass, Material, Fluent, Nature, Premium, Aadhat (the old Aadhat app's look), Mist, Calm, Dark, Midnight, Cyberpunk or Navy. Vintage, Classic
  and Premium use serif titles and figures for English; Hindi stays in the usual Devanagari letters. Each card shows a small Billing in its theme, and on a computer a larger live preview sits beside the gallery. Tapping a theme previews it across the app;
  **Apply** saves it on this device and **Cancel** (or leaving Appearance) goes back. Dark, Midnight, Cyberpunk and Navy are always dark.
  **Reset to default** goes back to Modern Minimal and System. Printed bills look the same in every theme. Also item names
  in Hindi and, on phones, swiping between pages.
- **Settings › Bottom bar** (anyone in the Aadhat): the 4 pages on the phone's bottom bar and their order. Drag a page by its handle, or use ▲▼; ✕ removes it; **Add page** opens a list of the pages you may open. **More** stays last; pages not on the bar are in More. Saved for you, so it follows you to any phone. **Reset to default** goes back to the shop default (else Billing · Today · History · Items). The owner's **Set as shop default** makes this list the bar of everyone who has not chosen their own. A page you may no longer open leaves the bar and another takes its place. On a computer the sidebar lists the same pages first.
- **Settings › Notifications** (everyone; its own row next to Bottom bar, no longer under Help & about): this
  phone only. **Phone notifications** is **on by default**: the first start after sign-in asks the phone once and then
  registers it for push (Android app from rc27); refused, the switch shows off with an ⓘ and the app doesn't ask again; an
  off you chose stays off. Then **Updates from others** (Rate changes, Item edits, Cash opened, Cash closed, Bills due (owner,
  managers: a recurring bill due in 3 days or overdue, RB-13), Big bills (owner, managers), Dues changes (owner: someone else's payment, clear, write-off, added due, adjustment, or a bill edit / delete that changed a due); all on by default; for
  the owner also the shop's Big bill amount and switch), **Reminders** (To do, Udhaar summary (owner,
  managers), Rent due (Rentals), Backup check (owner); all on), the **Daily summary time** (9:30 am) and **Send test
  notification** (owner and managers: the **Test notifications** panel instead: this phone now / in 15 s / by push in ~30 s,
  other phones, and this phone's status; docs/notifications.md "How to test"). Help is behind ⓘ. In the Android app reminders
  come at their time even with the app closed; in the browser only while the app is open (docs/notifications.md).
- **Settings › Updates** (everyone): only the app's updates: **Version** (in the Android app the installed app's
  version and build), **Web** (the web build), the update offer when a newer app is out, **What's new** (the release notes,
  the same `changelog.json` as /download), **Get the latest app ›** (this project's /download page), **Share on WhatsApp** /
  **Share app** (the link and the latest changes). The web app updates itself when it opens (service worker).
- **Settings › Printing & receipts** (everyone): Bluetooth printer (switch, on by default on each phone (Bluetooth is asked only when scanning or printing), status,
  saved and found printers, Scan, Test print, Disconnect, and **Check the printer**: the connection check, Print a test
  page, Print a photo; [printing.md](../printing.md)) and **Printed bill**: the bottom line, the bill's QR code,
  the bill language (Mixed by default: English header, Hindi items and totals), print darkness and logo are the same on every phone (the logo prints centred at the top, cleaned up when it is picked: white edges cut off, sharp black and white; a logo picked before 19 Dec 2026 looks sharper when picked again; [printing.md](../printing.md)); with no shop logo the app's own logo prints in its place, unless **Print app logo when no shop logo** is switched off (on by default, set on each phone; an uploaded shop logo always prints instead); the owner, or a manager allowed in Roles &
  access, changes them (others see them). The printer and paper width stay on each phone. A saved printer that is
  in use but not connected (after the app restarts) has **Connect**. The same Bluetooth printer controls open from
  the printer button next to the bell on Billing ([billing.md](billing.md)).
- **Settings › Billing tools** (everyone): **Ignore differences under ₹[5]** (BF-IGNORE; on by default; whole
  rupees 1–100; the owner, or a manager allowed in Roles & access, changes it for everyone; off = Cash + Online + Due must
  match the bill), Voice billing (per device; on by default where the device can listen; the microphone is asked at the first use) and Beep after listening (per device), and **Photo of weights**
  (on or off for everyone, on by default; only the owner switches it; the camera opens only from a tap), with the line
  "Weights photos kept on this phone", their number and size, and **Delete all** (asks first; each phone keeps its own photos
  for 60 days, the bills do not change). **WhatsApp group** is the name in the "WhatsApp to group (name)" tick under Customer | Phone on each bill (each phone has its own,
  30 characters at most; empty hides the tick); it is only a label: WhatsApp asks which group when you send ([billing.md](billing.md)). The owner also sees
  **Ask** (ASK-9, owner): Allow Ask on all phones (on at first; off stops Ask on every phone at once). Ask has no switch per phone any more: it works whenever the phone is online; see [Ask](ask.md).
- **Settings › Aadhat** (owner and managers; a manager changes them only when Roles & access allows): business name
  and details, UPI ID (name@handle, checked by the app and the rules), labour rate and package weight, bill checks, **Dues by age** (owner decision, 16 Dec 2026: "Recent up to (days)" 30, "Long pending after (days)" 90 and "Small due under (₹)" 500 by default, whole numbers: Recent 1–365, Long pending more than Recent up to 730, Small 0–1,00,000 with 0 = no Small; anything else is refused and the saved values come back; the groups and colours on Dues, O7), bill numbers and this phone's code, opening stock.
  Each change saves for everyone when you leave the box ("Saved for everyone at …" under the title); the UPI ID in
  WhatsApp payment reminders is the shop's, the same on every phone (a UPI ID typed on one phone before is moved there
  once). Only "Enable automatic labour charges by default" stays on each phone.
- **Settings › Rentals** (Rentals owner and managers): defaults for new leases and the tenant page header. (The Simple / Advanced
  switch for the Rentals page is gone: Rentals has one view for everyone.)
- **Settings › Team** (owner only), the one place for people: **People** (Show people: Waiting to join with a role
  picker and Approve / Reject, everyone's role (**Edit role** offers Member / Manager / Owner: an owner can make an approved
  person owner after a confirmation, demote another owner or step down, but there is always at least one owner;
  a pending person is approved first), Reset password, Remove from shop and Restore) and **Add a worker
  without email** (name, username and an 8–12 digit pin as the password; such an account is always a Member, the rules refuse another role: the worker signs in with the username; the account's
  email is made up under a reserved domain no mail reaches, so a forgotten pin means removing the account and making a
  new one), **Roles & access** (pick Manager or Member, then one row per permission; edit window in days; Save for
  everyone; members don't see profit, stock value, purchase rates or past cash days unless the owner turns them on)
  and **Rentals roles**.
- **Settings › Help & about** (everyone): install the app, About and Usage on this phone (Notifications and App updates
  have their own rows). Crash reports have no switch: in the Android app they are always on
  (owner decision, 24 Nov 2026; docs/error-reporting.md says exactly what is sent).
- **Admin › Users**: counts, a link to Settings › Team (where approving, roles, password resets and
  **Remove from shop** now are; Restore brings a removed person back as a pending registration) and Activity by person.
- **Admin › Data › Bill dues: stored in one place** (owner): **Check bills** reads every bill once
  and says how many older bills keep their due in an old place; **Store the due** writes it in the one
  place the app uses. No amount on any screen changes (BILL-PAY); check that a recent backup is good first.
- **Anomalies**: bills that look wrong (a possible duplicate bill, a rate far off,
  a big cash gap…) and each mismatch the daily number checks found ("Number check: …", on
  its bill, item or cash day); tap "Looks right" on each, or ⋯ for Open, Correct rate and "I corrected it".
- **Diagnostics › Number checks**: the always-true checks run on this phone's data
  (bill split, payments, dates, dues, drawer, stock); a box at the top names each check that
  fails with its first difference and both numbers (screenshot it). An item below zero (AC8) is
  fixed by entering its missing purchase or counting its stock. Under the checks, the **Stock check** (M17) for the period
  chosen on Money (you, and managers who see stock value; it was on Money › Profit until 10 Dec 2026).
- **Diagnostics › Audit logs**: CSV (in English) or Print / PDF of the entries listed;
  **Errors**: Export report (the errors with names, numbers and secrets removed, plus this
  phone's status) to send to whoever fixes the app. Both are written in the audit log.
- **Diagnostics › Status › Test error reports** (owner only): **Send a test error** records a test error
  through the app's error reports; it shows under Diagnostics › Errors. In the Android app it also goes to
  Crashlytics (an error that did not close the app), and **Send a test crash**
  closes the app on purpose after a confirm. With crash reports not set up in that version of the app,
  it says so and offers no test crash (docs/error-reporting.md, "Check that reports arrive").

**Layout.** Each card's title has its ⓘ (Language, Account, Lock this phone) instead of a sentence under it; Account's ⋯ holds Change password, Switch user and Log out. The groups are one line each (title and a short hint).
