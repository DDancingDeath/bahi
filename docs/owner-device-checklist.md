# Owner device checklist (rc14)

The code for these items is done and tested in CI. What is left needs a real phone, the shop PC or
the owner's Firebase console, so it can't be checked from here. Do them once on **v1.0.0-rc14** (or the
first release after it) and note the result in the follow-up issue "[Owner] Device checks on rc14".

| Check | From | Where | Time |
|---|---|---|---|
| 1. Cold start on the shop phone | #59 | Shop phone, Android app | 5 min |
| 2. Voice billing, Hindi and English | #81 | Shop phone, Android app | 15 min |
| 3. Thermal printer from the shop PC | #133 | Shop PC, Chrome or Edge | 10 min |
| 4. One test crash | #122 | Shop phone, Android app, after the cut-over | 5 min |
| 5. Screen edges, keyboard and Back | UX review 2026-11-15 | An Android 15 phone and an older one | 15 min |
| 6. Lock, start-up, files and sharing | UX review, PR #519 | Shop phone, Android app (two phones for drafts) | 20 min |

## 1. Cold start (#59)

**Target:** from the tap on the app icon until Billing can be used, **≤ 2.5 s** on the shop's phone
([performance-budget.md](performance-budget.md)).

1. Install rc14 and sign in once as the owner, on the shop's Wi-Fi or mobile data.
2. Close the app fully (swipe it away from the recent apps), wait a few seconds, then tap the icon.
3. Open **Settings › Diagnostics**, unfold **Technical details › ⏱ Startup timings** (ms since page
   start). The **`app-shown`** row is the cold-start time: the first screen is usable then. The other
   rows show where the time went (`sdk-and-modules-loaded`, `templates`, `auth`, `profile`,
   `listeners`, `version-check`; `stock` comes after the screen is shown and is not part of it).
4. Repeat steps 2–3 three times; also time one open with a stopwatch.

**Pass:** `app-shown` ≤ 2,500 ms in at least two of three opens, and the stopwatch agrees (within about
half a second, which is the Android splash before the page starts). **If it fails:** note the slowest
row and whether the phone was online; the same table's `profile` and `listeners` details say whether
the data came from the phone's copy (`fromCache`) or the server.

## 2. Voice billing (#81)

Switch it on first: **Settings › Billing tools › Voice billing** (per phone, on by default where the phone can listen). Details:
[voice-billing.md](voice-billing.md).

1. **Mic prompt:** tap 🎤 on the purchase form. Android asks once for the microphone: allow it. The
   check dialog opens after you speak.    (If you deny it, the app says "Microphone permission is off…" and
      nothing else breaks.)
2. **Hindi** (app language Hindi): "गेहूं 50 किलो 25 रुपये" → one line, wheat, 50 kg, ₹25. Then two
   lines in one sentence: "गेहूं 50 किलो 25 रुपये और सरसों 30 किलो 55 रुपये", and a customer: "ग्राहक
   का नाम रमेश".
3. **English** (app language English): "wheat 50 kg 25 rupees and mustard 30 kg 55 rupees",
   "customer name is Mohan".
4. **Noise:** repeat one of the above in the shop at a busy time.
5. **Offline:** turn on flight mode and try once more.
6. **Readback:** the dialog reads what it understood aloud (when the phone has an on-device voice for
   the language; otherwise the switch is hidden and nothing is read).

**Pass:** each sentence shows the right item, kg and rate (and customer) in the check dialog before
anything is filled; OK fills or adds the lines and nothing is saved until you tap Save. In noise or
offline it may hear less, but it must never fill a wrong line without the dialog showing it; offline
it either works (the phone's offline speech pack) or says "Voice needs the internet here". Note the phone model and anything misheard.

## 3. Thermal printer from the shop PC (#133)

Full steps: [desktop-printing.md](desktop-printing.md) › "Owner checklist".

1. Windows Settings › Bluetooth & devices: pair the shop's thermal printer.
2. In **Chrome or Edge**, open https://bahi-happa.web.app/spike/serial.html. Step 1 should say the browser
   can talk to the printer directly.
3. **Choose printer** (listed by name or as "Standard Serial over Bluetooth link (COMx)"), then
   **Print test slip**; click it again once.
4. Switch the printer off and click **Print test slip**.

**Pass:** a test slip comes out, sharp, full width, with readable Hindi; the second click prints once,
quickly; with the printer off the log shows a failure within about 10–25 s and nothing prints later.
Note the Windows and Chrome/Edge versions and copy the page's log. If step 3 prints nothing, try
**Print with Windows** (paper 58 mm, margins none) and note that result instead; it decides whether a
desktop app shell is needed (#144).

## 4. One test crash (#122)

Only after the cut-over to **bahi-happa**, once the `GOOGLE_SERVICES_JSON` secret holds that project's
`google-services.json` and an APK has been built with it ([error-reporting.md](error-reporting.md) ›
"Set-up"). Crash reports are always on (no switch); until then Diagnostics says they are not set up.

1. Sign in.
2. **Settings › Diagnostics › Status › Test error reports › Send a test crash (closes the app)**,
   confirm. The app closes.
3. Open the app again (the report is sent then).
4. Firebase console › Crashlytics (bahi-happa project) › Crashes.

**Pass:** the "Test crash sent by the owner from Diagnostics" report shows within a few minutes. Also
tap **Send a test error**: it shows under Diagnostics › Errors and as a non-fatal in Crashlytics.

## 5. Screen edges, keyboard and Back (UX review 2026-11-15)

Do it on an **Android 15** phone (both **gesture** and **3-button** navigation: Settings › Display ›
Navigation) and once on an Android 11–14 phone, in Light and in Dark (Settings › Appearance).

1. **Bars:** on Billing, the page title is below the clock and battery, and the tab bar and the
   Total / Save / Print row sit above the Back / Home buttons (or the gesture line). The phone's top bar
   has the app bar's colour and the bottom bar the tab bar's, with readable icons, also after switching
   Light / Dark or the theme.
2. **Keyboard:** tap Weight, Rate and Cash: the number pad opens (Gboard and the Samsung keyboard). Type a
   Hindi supplier name: the letters land where the cursor is and the list filters. Fill a partly paid bill:
   Due and Notes stay visible above the keyboard, and Next moves to the next field.
3. **Back:** open the ⋯ bill menu, press Back: only the menu closes. On an empty Billing, Back shows
   "Press Back again…", a second Back leaves; opening the app again is quick. With a line on the bill,
   Back asks first; after leaving, the bill is still there.
4. **On its side:** turn the phone: Save stays at the bottom above a lower tab bar.
5. **No prompts at start:** a fresh install asks nothing before sign-in (no notifications prompt).
6. **Vibration:** adding a weight gives a short buzz (when the phone's touch vibration is on).

**Pass:** all of the above; note the phone model, Android version and the keyboard used.

## 6. Lock, start-up, files and sharing (UX review, PR #519)

On the shop phone with the APK built from #519 (or the first release with it), Light and Dark.

1. **Start-up:** close the app fully and open it: the Bahi splash stays until the "Loading…" screen
   shows, with no white or blank screen between them (also in Dark). While it opens, a page turns over
   the logo. Only when the start is really stuck (12 s and no progress) does the screen say
   "Slow internet…" and offer Try again; a start that failed reloads once by itself.
2. **Phone lock:** Settings › Lock this phone, set a PIN and 2 minutes. Leave the app for 3 minutes and
   come back: the lock shows. Swipe the app away and open it again: the lock still shows. While it is
   locked, the recent apps view shows no amounts and screenshots are blocked. Five wrong PINs make it
   wait, also after reopening the app.
3. **Switch user:** Settings › Account › Switch user: it asks first (and warns when changes are not
   sent yet), then shows the login card with username and PIN empty.
4. **Worker without email:** Settings › Team › Add a worker without email: the role is Member only;
   the PIN must be 8 to 12 digits; the worker can sign in with the username and PIN on another phone.
5. **Shared drafts:** a worker keeps a bill as a draft; on another phone a second worker opens Drafts,
   sees "by <name>" and continues it; the draft is gone from both lists. Only the maker, owner or
   manager sees Delete.
6. **Files and links:** Print/PDF and Download (statements, CSV) open the share/save sheet; WhatsApp
   share and UPI links open the app, and a missing app shows a message instead of nothing.
7. **Printer setup:** pairing asks only for Nearby devices (no Location prompt on Android 12+); a
   refusal shows a Hindi/English message in the app language.
8. **Write-off note (U-08, by design):** when a Member writes off or clears a due, the owner gets a
   notification.

**Pass:** all of the above; note the phone model and Android version.

## Closure notes

### Owner questionnaire (#111): final values

No answers came back, so **the defaults in #111 are accepted as built**, with one change:

- **Q23 (clock tolerance):** built as **warn at 9 min, refuse at 10 min**, not 5 / 15. The rules refuse
  a payment or write-off whose time is 10 minutes or more from the server's   (the payment `at` check in
    `firestore.rules`, ±600,000 ms), and 10 min is the tested safe limit; the app calls the clock wrong a minute
  earlier, at 9 min, and shows the clock banner (`PAYMENT_CLOCK_LIMIT_MS` and `CLOCK_WRONG_MS` in
  `www/js/utils/clock-skew.js`, `ui/clock-banner.js`).

### Firestore reads (#159)

Root cause and guards: [read-budget.md](read-budget.md) › "Status". A normal day's reads are measured in
week 1 after the cut-over to bahi-happa.

### Ask (online only, D-067)

1. **Online:** ask "aaj ki bikri": Gemini's short points, then the app's own Today's sales line. Turn the internet
   off: the box greys out with "Ask needs the internet"; the rest of the app works.
2. **Speaker:** switch on Read answers aloud, ask again: the summary is read in the app's language; Listen replays
   it, Stop stops it, leaving Ask stops it.
3. **Mic:** tap the mic, say "aaj ki bikri", pause: "Writing down your question…", then it is asked and read aloud
   (with the switch off too). Say a phone number in a question: it shows as removed. In the Android app the first tap
   asks to allow the mic; it needs an APK built with `MODIFY_AUDIO_SETTINGS` (D-098), an older one says the next
   update fixes it.
4. **A manager's phone:** ask "lah kitna kharida is mahine": kg and bill counts only, no ₹, no Excel.
4. **Owner's switch:** Settings › Billing tools › Allow Ask on all phones off: Ask on another phone says the owner
   turned it off. Switch it back on.

See [calculations.md](calculations.md) › Ask and [ai.md](ai.md).
