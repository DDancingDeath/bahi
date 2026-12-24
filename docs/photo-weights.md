# Photo of weights (#374)

Status: in the app, **on unless the owner switches it off** (D-088: an unset `settings/app.photoWeights` is on; the button still needs App Check and a device that can pick a photo) (Settings › Billing tools › Photo of
weights, saved for every phone in `settings/app.photoWeights`). It needs Firebase AI Logic
switched on in the Firebase project first (console steps below). Purchase bills only for now.

## What it does

When on, Purchase billing shows the **Photo of weights** camera button beside the weight box, for everyone:
owner, managers and members. One tap:

1. asks **Camera** or **Gallery** (one row, on every device). Camera is
   `<input type="file" accept="image/*" capture="environment">`, Gallery the same input without `capture`; each
   is clicked from the tap on the choice, so the browser allows it. In the Android app the WebView opens the system
   camera for the first and the system photo picker for the second, so **no plugin and no permission** is added
   (no `@capacitor/camera`, no `READ_MEDIA_IMAGES`; the photo picker needs none). A computer opens the file picker
   for both. Offline, the button says "No internet. Please type the weights." and puts the cursor in the weight
   box instead;
2. **Crop** (PW-4): the photo upright (EXIF orientation applied, at most 2400 px kept) with a box to drag, or to
   resize by a corner (pointer events: touch and mouse), **Turn 90°**, **Retake photo** and **Use**. The box
   starts where it was last time on this phone (`localStorage` `happa.photoWeights.crop`: box and turn, no
   image), since the sheet or the scale is usually in the same place. Only the box, turned as shown, is made a
   JPEG (at most 1600 px on the long side, 0.8) and sent to Gemini through Firebase AI Logic, with the prompt
   and answer schema of the accuracy spike (`www/js/utils/photo-weights.js`). The JPEG is drawn on a canvas, so
   it carries **no EXIF or location**; the photo file itself is never sent or kept;
3. shows a **check sheet** (the shared app sheet): the weights first, with the photo closed to a 56 px
   thumbnail beside **Photo ›** (a tap opens it, at most 40% of the screen high, with a numbered box on each
   weight; **Photo ⌄** closes it), then the weights in the same order, column by column and top to bottom.
   Unclear readings are yellow (the cursor starts on the first one); crossed-out entries
   are listed apart and left out unless put back (**Add back**). Each weight can be changed
   or removed and more added. The bag count and total are shown, and checked against a
   total or bag count written on the sheet (a mismatch warns, it never blocks). A bag over
   100 kg is flagged and asked at **Add N weights** with the same question as a typed one
   (BF-BAGCHECK);
4. **Add N weights** only puts the weights into the line's bag chips, after any already
   entered. The user still picks the item and rate, taps Add to bill and saves. The photo
   never adds a line and never saves a bill;
5. **Kept on this phone** (D-113): a small copy of the checked crop is kept so the owner can check the
   reading later (below, "Weights photo on this phone").

Spec: PW-1 in [calculations.md](calculations.md). Page doc: [Billing](pages/billing.md).

## Weights photo on this phone (D-113)

- **What is kept:** at **Add N weights**, the crop as checked (upright) is made small on the phone: at most
  1280 px on the long side, JPEG 0.7, then 0.6 / 0.5 / 0.4 (and 960 px) while it is over about 200 KB
  (`compressForKeeping`, `utils/weight-photos.js`). With it: the weights added from it and, for comparison, the
  weights as read (`read`). It is a canvas JPEG, so no EXIF or location.
- **Where:** IndexedDB `happa-weight-photos` on this phone only (`services/weight-photos.js`): store `meta`
  (bill id, bill number, weights, size, times; small, so lists never load images) and store `data` (the JPEG as an
  ArrayBuffer: a Blob in IndexedDB is not reliable in every Android WebView). Never Firestore, Storage or any
  server; no Firestore schema or rules change. Two localStorage marks (`happa.weightPhotos.kept`,
  `happa.weightPhotos.drafts`) let start-up, billing and History skip IndexedDB on a phone that keeps none.
- **Linking:** the photo is held under the id of the bill being entered (`PurchaseManager.photoDraftId()`: the
  new bill's `pendingBill.id`, which becomes the saved bill's id, or the bill being edited). The save links it
  (`saved: true`, the bill number); **Clear** drops it 8 s later, after Undo (Undo, a draft or a restored auto-save
  puts the bill back in the form and keeps it); **Keep as draft** keeps it with the draft. Several photos of one bill
  are kept, oldest first.
- **Seen:** History › a Purchase bill › **Weights photo** ("Only on this phone · N bags · X kg"), only on the phone
  that has it; other phones show nothing (no link). It opens full screen (pinch, double-tap or the wheel to zoom,
  drag to move; ‹ › between photos) with the weights added from it, and the reading when it was changed first. The
  image's object URL is revoked as soon as it has loaded.
- **Cleanup:** at app start (when idle) photos older than 60 days (local days) are deleted, and the oldest while
  all of them pass 150 MB; when the phone's storage is full, the oldest fifth of the saved ones go once to make
  room. Settings › Billing tools › Photo of weights shows "Weights photos kept on this phone: N (X MB)" with
  **Delete all** (asks first). Failures are logged and never stop the billing.
- **Files:** `www/js/utils/weight-photos.js` (pure rules), `www/js/services/weight-photos.js` (IndexedDB and
  compression), `www/js/ui/weight-photo-view.js` (the row, the viewer, the Settings line), all imported with
  `import()` only (service worker `LAZY_ASSETS`); the marks and hooks are in `www/js/ui/photo-weights.js`
  (`WeightPhotoDrafts`). Tests: `weight-photos.test.js`, e2e `weight-photos.spec.js`.

## Messages (en / hi, `msg.photo_weights.*`)

| Case | What the user sees | Then |
|---|---|---|
| Offline | "No internet. Please type the weights." | Cursor in the weight box |
| Gemini busy (HTTP 500 "high demand" / 503 `UNAVAILABLE`) | "Busy, trying again…" (`ui.photo_weights.busy`) in place of "Reading the weights…" | Tried again by itself after 1.5 s, then 4 s (`OVERLOAD_RETRY_DELAYS_MS`, 2 retries, inside the 25 s timeout); Cancel or the timeout stops it and nothing more is sent. Still busy → "Couldn't read the photo…" |
| Free daily limit used up (HTTP 429 that names a per-day quota, e.g. `GenerateRequestsPerDayPerProjectPerModel-FreeTier`) | "Photo reading limit reached for today — please type the weights." | **Type the weights**; no retry |
| Too many requests in a minute, or Google busy (any other 429 / `RESOURCE_EXHAUSTED`) (D-128) | "Too many requests to Google just now. Wait a minute, then tap Try again — or type the weights." | **Try again** (the same crop, no new photo) or **Type the weights** |
| App Check refused (401 "App Check token is invalid", or the SDK's `appCheck/throttled` / `initial-throttle` after a 403 "App attestation failed") (D-128) | "Google couldn't check this app just now. Tap Try again, or type the weights." Shown only when a fresh App Check, tried once by itself at once, failed too | **Try again** or **Type the weights** |
| AI Logic not switched on, App Check could not start (no key, reCAPTCHA not loading), model gone (403 / 404) | "Reading photos is not working right now. Please type the weights." | **Type the weights** |
| No weights found | "No weights found in the photo. Take it closer, or type the weights." | **Retake photo** or **Type the weights** |
| Other failure or 25 s timeout | "Couldn't read the photo. Take it again or type the weights." | **Retake photo** or **Type the weights** |

There is no daily cap of our own (owner, 15 Nov 2026: about 10 photos a day expected); the
free tier's own limit is the cap. **The free limits (bahi-happa, Service Usage, 24 Dec 2026):**
`gemini-3.5-flash-lite` 15 requests a minute and **500 a day** for the project, shared with Ask (2–4 a
question, and the spoken question); Ask's voice `gemini-3.8-flash-lite-tts` 3 a minute, 10 a day. Use
18–24 Dec 2026: at most 8 Gemini requests a day, 14 in the week; "quota exceeded" never in 30 days.

Every photo that is not read is reported to **Diagnostics › Errors** as a warning, like Ask's (D-098):
"Photo of weights: not read (reason, status)" with the SDK code, Google's reason and the start of the
message (no photo, no weights; `photoFailureReport`). The Prod admin workflow's read-only
`ai-diagnostics` task (`tools/admin/README.md`) counts them per day, with Google's own numbers (calls by
HTTP code, quota use, App Check refusals, reCAPTCHA scores).

### Why photos stopped after one or two a day (#731, D-128)

AI Logic needs an App Check token. Up to D-128 the app asked for a **limited-use** token on every photo:
a new reCAPTCHA check each time. Real phones mostly score 0.9, but now and then one scores 0.1 (bahi-happa:
2 on 21 Dec, 1 on 23 Dec), under the minimum 0.3, and the token exchange answers 403 "App attestation
failed". After one 403 the Firebase App Check SDK refuses that app's tokens **for a day** (`setBackoff`:
403 → 24 h), without asking Google again, and the photo reader kept that app for as long as the app was
open. Every later photo failed at once (`appCheck/throttled`, nothing sent) until the app was closed:
"works for one or two photos a day". Reproduced on bahi-happa-dev: one 403, then 4 photos failing in
1–3 ms; with a valid check, 5 photos in a row all read. Since D-128: the standard token (refreshed by the
SDK, one reCAPTCHA check an hour), and after an App Check failure the reader drops that Firebase app
(`deleteApp`) and starts a new one (`photo-weights-1`, `-2`, …: the SDK names reCAPTCHA's hidden box after
the app) and tries once more at once. Ask (`firebase/ask-ai.js`) does the same.

## How it is built

| File | Role |
|---|---|
| `www/js/ui/photo-weights.js` | The button and the owner's switch (start-up code, small). Opens the camera from the tap itself. `PHOTO_FORMS` lists the forms: add Retail / Wholesale there later |
| `www/js/modules/photo-weights.js` | Imported on the first photo: loads it (`loadPhoto`), the crop step (`showCrop`, `cropPhoto`), calls the reader, the check sheet, the hand-off to `PurchaseManager.addWeights` (`TARGETS` per form) |
| `www/js/utils/photo-weights.js` | Pure: the model name (`PHOTO_WEIGHTS_MODEL`), prompt, schema, reading the answer (PW-1), count / total / sheet check, box rotation, the crop maths (PW-4: `cropRegion`, `dragCropBox`, `turnCropBox`, `croppedSize`), the message for an error |
| `www/js/firebase/photo-weights-ai.js` | Firebase AI Logic: imports the vendored modular SDK (`vendor/firebase/13.2.0`, the compat SDK has no AI) on the first photo, starts it as a second Firebase app **with the running app's own config** (no project id in the code), App Check when a site key is set, `getAI(…, GoogleAIBackend)` and `generateContent` with JSON output |

- **Model:** `gemini-3.5-flash-lite` (the current stable Flash-Lite on Firebase AI Logic,
  billing not required). The spike used the `gemini-flash-lite-latest` alias, which Firebase
  advises against in production. Change the one constant when Google retires the model.
- **Photos are never uploaded:** not to Firestore or Storage. The full photo is dropped as soon as
  it is loaded; the crop lives in memory while the sheet is open, and a small copy of it is kept only on
  this phone for 60 days once its weights are added (D-113, above). What is sent to be read is a canvas
  JPEG of the crop only: no EXIF, no location (D-033 privacy). Only the weights the user adds end up in
  the bill, as when typed.
- **App Check (required):** AI Logic enforces App Check (since 2 Nov 2026), so
  `PHOTO_APP_CHECK_REQUIRED` is true: without `appCheck.siteKey` in `happa.config.json`, or when
  reCAPTCHA can't start, Gemini is never called. Without a key the button is not shown at all and
  Settings › Billing tools says App Check must be set up first (`photoReadingReady()` in
  `ui/photo-weights.js`); when reCAPTCHA can't start the photo button says "not working right
  now"; nothing else in the app changes. With a key the photo app gets App Check with
  `ReCaptchaEnterpriseProvider` (the same reCAPTCHA Enterprise key as `js/services/app-check.js`,
  which loads `enterprise.js` first) and token auto-refresh, and `getAI(…, { useLimitedUseAppCheckTokens: false })`
  sends the standard App Check token, which the SDK keeps and refreshes (token life 1 hour); D-128 replaced
  the limited-use token per call (above). After an App Check failure the next try uses a fresh Firebase app
  and App Check. bahi-happa-dev and bahi-happa (and so the APK from
  rc15) have a key (docs/security.md, "App Check"); myhappa (happa-bfc07) can't read photos until
  it has one.
- **Headers (web only; the APK gets none):** `connect-src` has
  `https://firebasevertexai.googleapis.com`. `Permissions-Policy` is `camera=(self)` on the
  app site (frames, the tenant page and the redirect sites keep `camera=()`). A file input
  with `capture` opens the phone's own camera app and is not governed by the `camera`
  feature (that covers `getUserMedia`), so `camera=()` would most likely not have blocked
  it; `(self)` keeps an in-page camera possible later. Check on a real phone.
- **Android app:** Capacitor opens the system camera (`ACTION_IMAGE_CAPTURE`) for the Camera input
  and the system picker for the Gallery input (`accept` must be exactly `image/*`). No CAMERA or
  media permission is needed or added, so Camera | Gallery and the crop work in the APK as it is
  (web code only).
- **Usage counters (on the phone only):** `photo_weights.read`, `photo_weights.added`,
  `photo_weights.edited` (Settings › Help & about › Usage on this phone): how often a reading needed a change.

## Console steps for the owner (we don't do these)

Do them on the **current dev project `bahi-happa-dev` first**, test, then `bahi-happa`
(live today). These are also the cut-over targets (#72), so nothing needs repeating there: the code
follows whichever project the build's Firebase config points at. (The earlier pair `happa-bahi` /
`happa-bahi-dev` was retired on 15 Nov 2026.)

1. **Turn on AI Logic.** Firebase console › the project › AI Services › **AI Logic** ›
   Get started › **Gemini Developer API**. It enables the Firebase AI Logic API
   (`firebasevertexai.googleapis.com`) and the Gemini API, and allows AI Logic on the web
   API key. Do **not** create or add a Gemini API key to the app.
2. **App Check (required: AI Logic enforces it).** Google Cloud console › the project ›
   Security › reCAPTCHA › create a **score** website key (domains: the app's `*.web.app` site and
   `localhost`, which the APK's WebView uses). Firebase console › Security › App Check › the web app ›
   **reCAPTCHA Enterprise** › that site key (v3 is no longer accepted). Put the site key in that
   build's config (`appCheck.siteKey`; for the APK, `config/targets/<target>.json`). Never enforce
   Firestore here (#89 is separate). Done on bahi-happa-dev (15 Nov 2026) and bahi-happa (16 Nov 2026).

**Done by API instead of the console (16 Nov 2026)**, with an editor's token (firebase CLI login), for
the record and for happa-bfc07 later:

| Step | API call |
|---|---|
| APIs on | `serviceusage` `services:batchEnable` firebasevertexai, generativelanguage, firebaseappcheck, recaptchaenterprise |
| AI Logic "genai config" (= Get started › Gemini Developer API) | `PATCH firebasevertexai.googleapis.com/v1beta/projects/<p>/locations/global/config?updateMask=generativeLanguageConfig` body `{"generativeLanguageConfig":{}}`. No Gemini API key: AI Logic no longer needs one (the `apiKey` field is deprecated). Without this config every call fails with "Firebase AI Logic genai config not found". |
| reCAPTCHA key | `POST recaptchaenterprise.googleapis.com/v1/projects/<p>/keys` (`webSettings.integrationType` SCORE, `allowedDomains` the sites + `localhost`) |
| App Check provider | `PATCH firebaseappcheck.googleapis.com/v1/projects/<p>/apps/<webAppId>/recaptchaEnterpriseConfig?updateMask=siteKey,tokenTtl` (`tokenTtl` 3600s); `?updateMask=riskAnalysis.minValidScore` body `{"riskAnalysis":{"minValidScore":0.3}}` (0.3 since 16 Nov 2026, docs/security.md) |
| Enforce | `PATCH firebaseappcheck.googleapis.com/v1beta/projects/<p>/services/firebaseml.googleapis.com?updateMask=enforcementMode` `ENFORCED` (`firebasevertexai.googleapis.com` is not an App Check service id) |

bahi-happa: key `6LeLOiMuAAAAAFwG1zM7ElYJWZlvqpxROKr2qpCp` (display name "Bahi"; bahi-happa.web.app,
bahi-happa.firebaseapp.com, localhost). Neither project has a Gemini API key; their Firebase browser /
Android keys don't list `generativelanguage.googleapis.com`, so they can't call Gemini directly. If a
Gemini key is ever made, restrict it to `generativelanguage.googleapis.com` and never put it in the app.

**Headless checks:** reCAPTCHA scores a headless browser low (0.3 on bahi-happa-dev's key; under the
minimum score → "App attestation failed", 403). To test the AI path there, register a short-lived App Check
debug token (`apps/<id>/debugTokens`), set `self.FIREBASE_APPCHECK_DEBUG_TOKEN` before the page loads,
and delete the token afterwards.
3. **Check the free limit.** AI Studio (signed in as the owner) › the project › rate limits:
   note the requests per day for `gemini-3.5-flash-lite` (500 a day and 15 a minute on bahi-happa, 24 Dec
   2026; also printed by the Prod admin `ai-diagnostics` task).
4. **Then in the app** (as owner): Settings › Billing tools › Photo of weights › on. Test a few
   real sheets on the dev site before switching it on for the live shop.

## Still to do

- Accuracy: 3 sample sheets read with no edit (spike, 15 Nov 2026); the go rule is ≥95% of
  sheets with no edit on 30+ more real photos. The usage counter `photo_weights.edited`
  measures it in the shop.
- A test on real phones: the camera opening in the Android app and in Chrome, rotation,
  the free limit message.
- After D-128 has been live a week: run the Prod admin `ai-diagnostics` task and check that photo
  failures in Diagnostics are rare and not `app-check`. If App Check refusals stay common, the next step is
  a native Play Integrity provider for the APK (below), not a lower reCAPTCHA minimum.
- Retail and Wholesale (add them to `PHOTO_FORMS` and `TARGETS`).
- Optional: a native Play Integrity provider for the APK (it uses the web reCAPTCHA key on `localhost` today).
