# Web security: headers, CSP, script integrity, App Check (#89)

What the Hosting sites send, why, and what is still to do. Hosting headers apply
only to the web (`bahi-happa.web.app` and the PWA); the Android app serves `www/`
from inside the APK (Capacitor), so none of this reaches it.

## Headers (`firebase.json`)

Every site sends these on every path (the first `"source": "**"` entry):

| Header | Value | Why |
|---|---|---|
| `Strict-Transport-Security` | `max-age=31556926; includeSubDomains; preload` | HTTPS only (Hosting already sends the same value; `.app` is HSTS-preloaded anyway) |
| `X-Content-Type-Options` | `nosniff` | Files run only as their declared type |
| `X-Frame-Options` | `DENY` | No clickjacking: the app can't be put in a frame (old browsers) |
| `Content-Security-Policy` | the enforced policy below, ending in `frame-ancestors 'none'` | The same for current browsers (the redirect-only sites send `default-src 'none'; frame-ancestors 'none'; base-uri 'none'`) |
| `Referrer-Policy` | `strict-origin-when-cross-origin` | Other sites see only `https://bahi-happa.web.app`, never a path |
| `Permissions-Policy` | `camera=(self), microphone=(self), geolocation=(), payment=(), usb=(), serial=(), hid=()` | The web app uses none of these except the microphone and the camera, for its own pages only: voice billing (#81, `docs/voice-billing.md`) is off by default and asks for the microphone only when a user switches it on and taps 🎤 (the browser then asks once per site). Photo of weights (#374, `docs/photo-weights.md`) takes the photo with `<input type="file" accept="image/*" capture="environment">` (Gallery: the same without `capture`), which opens the phone's own camera app and is not a camera API this header governs (`camera` covers `getUserMedia`); `camera=(self)` only keeps a later in-page camera possible on the app's own pages. Frames and other sites get neither. The redirect-only sites and the tenant link page keep `camera=()` and `microphone=()`. Bluetooth is left alone: printing is native-only today, but a web printer would need it |

- The tenant link page (`/r/**`, `/r.html`) keeps its stricter
  `Referrer-Policy: no-referrer` (its entries come after the `**` one, and the
  page also has `<meta name="referrer" content="no-referrer">`), so the link's
  token never leaks.
- The tenant link page also sends `Permissions-Policy` with every feature off,
  microphone and camera included (its entries come after `**`, so they win there).
- **Privacy (photo of weights, #374):** only the part the user crops is made smaller on the phone (at most 1600 px, a canvas JPEG, so no EXIF or location) and sent only to Firebase AI Logic (Gemini) to be read; it is never stored in Firestore or Storage. Once its weights are added, a small copy (at most 1280 px, about 200 KB) is kept only in this phone's IndexedDB for 60 days, so the owner can check the reading in History on that phone (D-113); it is never uploaded, other phones never see it, and Settings › Billing tools can delete them all. On the free Spark plan Google may use what is sent to improve its products (owner accepted, 15 Nov 2026: the sheets carry only weights); the Settings hint asks to photograph only the weights.
- **Privacy (AI answers in Ask, D-033):** with the owner's switch on, the question and the shop data the AI's read-only tools return (bills, items, rates, amounts, party names, notes) go to Gemini on the free tier (the owner accepted it), but **never contact info**: `utils/contact-scrub.js` strips phone numbers (any format, Devanagari digits too), e-mails, UPI IDs and contact links from every payload and drops contact, account and token fields; no tool reads users, devices, push or App Check data. Record text is treated as untrusted data (prompt injection); the AI can only read; its answer is checked against the tool results before it is shown, rendered as escaped text with the app's own page buttons. Owner only, 50 a day and 5 a minute per phone, a kill switch for all phones (`settings/app.askAi.disabled`). Other new AI features still follow D-028 (synthetic data first). Guardrails, cost and quotas: [ai.md](ai.md).
- **Privacy (crash reports, #122):** in the Android app Firebase Crashlytics is always on, with no switch (owner decision, 24 Nov 2026; both `bahi-happa` and `bahi-happa-dev`). A report holds the crash, its message, the phone model, Android and app version, device state, an installation id and the signed-in Firebase uid; printer problems add `printer_*` keys and logs (step, printer Bluetooth name, Android version, permission states). Never phone numbers, MAC addresses, customer names, bills or amounts in keys or logs. Google keeps reports 90 days. Details: [error-reporting.md](error-reporting.md).
- **Privacy (voice billing):** voice audio goes to the phone's speech service
  (Google on most phones; Chrome's on the web), which turns it into text. The app keeps
  no audio and no text. The spoken readback uses only an on-device voice (`localService`),
  never a network one, so what was understood is not sent anywhere. The in-app notice is the Settings › Billing tools › Voice billing hint (en/hi).
- Redirect-only sites (`redirectHostingSites`; none today) get the same headers from
  `scripts/happa-config.js` (`REDIRECT_SECURITY_HEADERS`; `npm run apply:happa-config`
  writes them) with an enforced `default-src 'none'`, since they only answer 301s. The retired
  `happa-bfc07` sites (`myhappa`, `happaapp`, `happa-bfc07`) carry the same set from
  `ops/myhappa/firebase.json` on the `ops/myhappa-retire` branch (deployed once, #72).

## Content-Security-Policy (enforced)

The app site sends this as `Content-Security-Policy` (enforced since the inline
handlers and inline `<script>` blocks were removed; before that it was report-only):

```
default-src 'self';
script-src 'self' 'sha256-2f5RAqbDewBxXTVa1Tbp/okoq/j9aCBrpErcjx6JeBI=' https://apis.google.com https://cdn.sheetjs.com
           https://www.google.com/recaptcha/ https://www.gstatic.com/recaptcha/;
style-src 'self' 'unsafe-inline';
img-src 'self' data: blob:;
media-src 'self' blob:;
font-src 'self' data:;
connect-src 'self' https://firestore.googleapis.com https://identitytoolkit.googleapis.com
            https://securetoken.googleapis.com https://firebaseinstallations.googleapis.com
            https://fcmregistrations.googleapis.com https://script.google.com https://script.googleusercontent.com
            https://content-firebaseappcheck.googleapis.com https://firebasevertexai.googleapis.com
            https://apis.google.com https://www.google.com https://api.github.com;
worker-src 'self'; manifest-src 'self';
frame-src 'self' https://bahi-happa.firebaseapp.com https://www.google.com/recaptcha/;
object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'
```

| Source | Used by |
|---|---|
| `'self'` | the app, templates, `changelog.json`, the vendored Firebase SDK, the service worker, `/download`, `/r/`, and the small classic scripts in `www/js/boot/` that used to be inline (install-prompt capture and SW registration in `index.html`, `/download`'s language and release notes) |
| `'sha256-2f5R…'` (script) | the one inline script, `#themeBoot` at the top of `index.html`'s `<body>`: it applies the saved theme and appearance (Light / Dark / System) before first paint (#102). It is data-only: it reads `happa.theme`, `happa.appearance`, `happa.themeKind`, `happa.bar.light|dark`, `happa.themeFallback` (a saved theme this version could not show: then the kind and bar colour cached for it are ignored), the old `darkMode` and `aadhat.itemNamesFollowLang` (present on every install from before the theme engine, which keeps Light) from localStorage and sets `data-theme` / `data-appearance` / `data-mode` on `<html>` and the `theme-color` meta (only a `#rrggbb` value), so adding a theme changes neither the script nor its hash (`js/ui/theme.js` keeps it live afterwards). An external file can't promise this on a cold load (the browser may paint the body while the file downloads). Keep it on one line (so the hash doesn't depend on line endings); after any edit put its new hash in `firebase.json` (`security-headers.test.js` prints it) |
| `blob:` (media) | Ask's speaker (D-067): Gemini's spoken summary arrives as WAV and plays from a local object URL |
| `https://cdn.sheetjs.com` (script) | Excel export (`ensureXLSX()`, pinned with SRI) |
| `firestore.googleapis.com` | Firestore SDK and the tenant page's single REST read |
| `identitytoolkit.googleapis.com`, `securetoken.googleapis.com` | Firebase Auth sign-in and token refresh |
| `apis.google.com` (script, connect), `www.google.com` (connect), `bahi-happa.firebaseapp.com` (the project's authDomain) and `'self'` (frame) | Firebase Auth (compat) on **phones** (and Safari) loads Google's `gapi` loader at start-up and frames `<authDomain>/__/auth/iframe` (its popup/redirect helper), even when the person signs in with email + password. Found by the E2E phone runs. These scripts can't carry SRI; dropping them needs Auth without the popup/redirect resolver (modular SDK), a separate change. The authDomain is `<project>.firebaseapp.com` on every host (D-051, below); `'self'` is kept for a return to the same-origin helper ([google-sign-in.md](google-sign-in.md)) |
| `firebaseinstallations.googleapis.com`, `fcmregistrations.googleapis.com` | push in the browser (docs/notifications.md, stage 2): the Firebase messaging SDK gets this browser's FCM token, only when the project has a VAPID key |
| `script.google.com`, `script.googleusercontent.com` (connect) | push sender (docs/notifications.md, stage 2): after writing a bell notification the phone posts its event id to the Apps Script web app (`firebase/push-trigger.js`, no-cors, fire and forget; the Settings test panel's `requestPush` reads the answer); Google answers from the second origin |
| `content-firebaseappcheck.googleapis.com` (connect) | App Check token exchange (monitor mode, only with a site key; see "App Check" below) |
| `firebasevertexai.googleapis.com` (connect) | Firebase AI Logic (Gemini Developer API): photo of weights (#374), only when the owner has switched it on and someone takes a photo. The SDK is vendored (`vendor/firebase/13.2.0/`, `'self'`); no Gemini key is in the app |
| `www.google.com/recaptcha/`, `www.gstatic.com/recaptcha/` (script), `www.google.com/recaptcha/` (frame) | reCAPTCHA Enterprise for App Check: `enterprise.js`, its versioned `recaptcha__*.js` and the invisible widget's frame. Path-limited (`/recaptcha/` only), not the whole Google origins; nothing loads from there without a site key |
| `api.github.com` | the "Update available" check |
| `data:` / `blob:` images | receipts and bill images drawn on a canvas, the inline favicon, downloads |
| `'unsafe-inline'` (style) | ~800 `style=` attributes in 33 files and the `<style>` blocks in templates / `download.html` / the print window. Inline styles can't run code; moving them all to classes is a separate, larger change |

Not listed, on purpose:

- **No `'unsafe-inline'` / `'unsafe-eval'` in `script-src`**: every other `<script>` in `www/`
  has a `src`, and no `on<event>=` attribute is left.
- **No `www.gstatic.com` origin**: the Firebase SDK is self-hosted (`www/vendor/firebase/`), so
  nothing but App Check's reCAPTCHA (path `/recaptcha/` only) is loaded from gstatic.
- **No `firebasestorage.googleapis.com`**: the app doesn't use Cloud Storage (no Storage
  SDK; `storageBucket` is only part of the standard web config).
- **No report-only twin.** With no report collector (below), a stricter report-only policy
  would only add console noise, and the E2E fixture fails on any CSP console message.

Links the app only opens (`wa.me`, `github.com`, its own address) are
navigation, which CSP does not cover.

**Keeping it right.** `tests/ci/security-headers.test.js` fails when a site loses
a header, when `script-src` gains `'unsafe-inline'` / `'unsafe-eval'` or another origin,
when a page or template under `www/` has an inline `<script>` other than `#themeBoot` (move
the code to `www/js/boot/` or a module instead) or one whose sha256 isn't in `script-src`,
when a page, template or script has a `javascript:` URL,
or when code under `www/` names an `https://` origin that is neither in the CSP nor in
its short "only linked to" list. `www/js/__tests__/inline-handlers.test.js` fails on any
`on<event>=` attribute. The E2E static server sends the same `**` headers (plus the
emulator ports in `connect-src` / `frame-src`), and the E2E fixture fails on any CSP
violation, so every page × role is checked against the enforced policy on each PR.
`tests/e2e/csp.spec.js` also checks that the header is really enforced (an injected inline
script and an `onclick=` attribute don't run) and listens for `securitypolicyviolation`
while the app loads, signs in and opens the main pages, `/download`, `/r/` and the printer test page `/spike/serial.html`. The CI checks cover every HTML file under `www/` (`spike/`, `r.html`, templates included).
When you add a new external origin, add it to the CSP in
`firebase.json` in the same PR. `frame-src` must name the project's `authDomain`
(the test reads it from `www/firebaseConfig.js`); `npm run apply:happa-config` writes it from the project id, so a project change updates it too.

### Google sign-in authDomain (D-051)

`www/firebaseConfig.js` sets `authDomain` to `<project>.firebaseapp.com` on every host (live, dev,
preview channels, localhost). A host-based authDomain (the page's own `/__/auth/handler`) fails with
"Error 400: redirect_uri_mismatch", because each project's Web OAuth client only allows
`https://<project>.firebaseapp.com/__/auth/handler`. The cost: a redirect fallback (popup blocked)
may lose its result in browsers that partition third-party storage ([google-sign-in.md](google-sign-in.md)).

To go back to the host-based (same-origin) authDomain later:
1. The owner turns on 2-step verification on the aadhat Google account (the Cloud console needs it).
2. In each project's Google Cloud console › APIs & Services › Credentials › **Web client** (bahi-happa:
   `6046579556-1nc2…`; bahi-happa-dev: `1049470936669-81m9…`), for every site that signs in
   (`bahi-happa.web.app`, `bahi-happa-dev.web.app`; preview channels each need their own entry):
   add the authorised JavaScript origin `https://<site>` and the redirect URI
   `https://<site>/__/auth/handler`.
3. Restore the host-based `authDomainFor` in `www/firebaseConfig.js` (git history before D-051) and
   its test, then check on both sites that "Continue with Google" reaches Google's account chooser.

`tests/e2e/external-origins.spec.js` covers the two non-Firebase loads that no
page does on its own: the Excel export (real script load from `cdn.sheetjs.com`,
SRI checked) and the Android update check (`api.github.com`, answered by a route;
the CSP check runs in the browser before the request is routed).

**No field data.** The policy has no `report-uri` / `report-to`: the project is on
the Spark plan with no Cloud Functions or other server to receive reports. So
violations on real phones only show in the DevTools console of whoever is looking.
**E2E is the signal**: every page × role × language, `/download` and `/r/` run under
this exact policy on each PR. Gaps E2E can't see: browsers / WebViews other than
Chromium, flows E2E doesn't drive, and Google's own scripts changing what they load.

**Rollback.** If something is blocked in the field, rename the header key in
`firebase.json` back to `Content-Security-Policy-Report-Only` (and keep a separate
enforced `Content-Security-Policy: frame-ancestors 'none'`, which report-only ignores);
the deploy on merge ships it.

**Service worker.** Cached pages keep the headers they were fetched with, so a phone
running an older cached `index.html` (with its inline scripts) keeps that page's old
report-only header until the new worker takes over; the new `index.html` comes with the
enforced one.

### Android app (Capacitor)

The APK doesn't get any of these headers: Capacitor serves `www/` from inside the APK
(`https://localhost`, Capacitor 7's default `androidScheme`) through its local server,
which sends no CSP. So the enforced policy can't break the Android WebView, and on
Android the app runs without a CSP, as before. A CSP for the APK would be a
`<meta http-equiv="Content-Security-Policy">` in `www/index.html`; it is left for a
separate change tested on a device, because:

- Capacitor's docs: CSP in the app is set with a `<meta>` tag in `<head>`
  (capacitorjs.com/docs/guides/security).
- The plugin bridge (Capacitor runtime, plugin and Cordova plugin JS) is added with
  `WebViewCompat.addDocumentStartJavaScript` when the WebView supports it, which CSP doesn't
  affect. On older WebViews Capacitor falls back to inserting it as an **inline `<script>`**
  right after `<head>` in each HTML response. A meta policy only governs what comes after
  the tag, so that script still runs today, but only because of where Capacitor puts it;
  calls from native code (`evaluateJavascript`) aren't subject to CSP either.
- `'self'` there is `https://localhost`; the APK needs the same external hosts as the web
  (the WebView is a phone browser to Firebase Auth, so gapi and the authDomain frame too).
- A meta tag can't set `frame-ancestors`, `report-uri` or `sandbox`, and it would also
  apply on the web next to the header (both must pass) and in E2E.

Google sign-in in the APK never opens a Google page in the WebView: the native account picker
(`@capacitor-firebase/authentication`) returns an ID token and the JS SDK signs in with it
([google-sign-in.md](google-sign-in.md)).

## innerHTML audit (#89, 2 Nov 2026)

Every `innerHTML` / `insertAdjacentHTML` / `outerHTML` sink under `www/js` and `www/r`
(239 of them), plus `document.write` in `Exporter.printPage` (print / PDF of Statements and the
audit log), was traced to the markup it gets. **No unescaped user or Firestore text was
found**; what remains is numbers and amounts (computed or `parseFloat`-ed),
colours / classes / styles / icons, fragments built from escaped parts (`rowHtml`, `L(…)`,
`partyName(p)`), catalogue text without parameters, internal ids (page names, view
keys) and static templates. The conventions that keep it so:

- text: `Helpers.escapeHtml()` (pages alias it `esc` / `e`), `t()` with parameters through
  a local `L` / `tt` / `tx` / `et` (= `escapeHtml(t(key, params))`), stored two-language
  records through `loc` (`escapeHtml(pickLang(…))`);
- values inside a handler attribute: `Helpers.escapeJsAttr()` (JS-escaped, then
  HTML-escaped), for both `onclick="fn('…')"` and `data-onclick="fn('…')"`;
- a link built from data: `href="${Helpers.safeUrl(url)}"`. Escaping alone doesn't stop
  `javascript:`; `safeUrl` keeps relative, http(s), mailto, tel, sms, whatsapp and upi links,
  turns anything else into `#`, and escapes the result;
- `UIManager.showModalWithHtml` / `showCustomModal` and `Exporter.printPage` take markup the
  caller has escaped (all callers build it with the helpers above);
- `www/js/__tests__/xss-rendering.test.js` renders the main lists with hostile names, ids
  and "numbers" and checks nothing runs.

**Regression check (CI).** `npm run check:html-escape` (`scripts/html-escape-audit.js --check`,
in the *Lint, Jest, release checks* job) lists every value that reaches HTML without plain
escaping (a listed variable, call or `local.property` also shows what it was traced to:
`timeStr ← Helpers.formatTime(time)`, `d.icon ← d = describeNotification(n)`)
and fails on a line that isn't in `tests/html-escape-baseline.txt` (lines are compared
without line numbers, so moving code doesn't count). It looks at:

- each `${…}` in a template literal with markup, and each piece of a `+` chain that builds markup;
- each value given to a sink: `innerHTML` / `outerHTML` (also `['innerHTML']` and `+=`),
  `insertAdjacentHTML`, `document.write`, `showModalWithHtml`, `showCustomModal` and the `html` of
  `Exporter.printPage({ … })`.
  It follows the value through templates without tags, local variables (`=`, `+=`, `||=`,
  `x[i] =`, `.push`; other assignments make the variable unknown), `.map(…)` / `.filter(…)` /
  `.join(…)` (block bodies too), `t(key)` (a missing key comes back as is) and local functions
  to what they return (`this.m()`, or `X.m()` for a method defined on `X` in the same file);
- when a function's parameter (plain, defaulted, destructured or rest, or a `.property` of it) reaches a sink, markup or an
  `href` (`this.html(id, value)`,
  ``const cell = (v) => `<td>${v}</td>` ``), each call to it in the same file, and each list handed to it
  through `.map(cell)` / `.forEach(cell)` …, so a new caller is a new line (`… (markup via cell)`);
- each `href="${…}"` that isn't `safeUrl(…)`, in any template or `+` chain (also a tagless
  `` ` href="${…}"` `` piece added under a condition).

Names are trusted only through the reviewed list in `scripts/html-escape-allow.json` (escaping
and number helpers, `.length`), never by how they are spelled. `tests/ci/html-escape-audit.test.js`
holds 15 hostile probes the check must catch, plus the forms an independent review found. It is a
helper, not a proof: review new markup by hand too. When the check fails, escape the value; if it
is safe (a number, an internal id), check it by hand and run
`npm run check:html-escape -- --update-baseline` in the same PR. The baseline started at 451
lines, all checked by hand (555 lines of the first, looser version of the script on 2 Nov, then
the lines the wider check added: counts, colours, icons, loop indexes, internal ids passed to
local helpers, cross-file `…Html()` helpers whose own markup is checked in their file, and
static templates).

## Script integrity (SRI)

- The Firebase SDK is self-hosted (`www/vendor/firebase/10.7.1/`, byte-identical
  to gstatic) and loaded with `integrity="sha384-…"`; `load-perf.test.js`
  checks the hashes (`app-check.test.js` the lazily loaded App Check file's).
- The only CDN script, SheetJS, is loaded on demand with a pinned version,
  `integrity` and `crossorigin="anonymous"` (`www/js/utils/lazy-scripts.js`).
- Everything else the app's own code loads is same-origin, so no further SRI
  work is needed. The one exception is not ours: on phones the Firebase Auth SDK
  itself injects Google's `gapi` loader from `apis.google.com` (versioned URLs,
  no SRI possible); see the CSP table.

## App Check: monitor mode (off until a site key is set)

App Check makes Firestore and Auth accept requests only from the real app, so the
public web config can't be used from scripts (signup spam, quota burn). The code is
in place in **monitor** mode: tokens are sent and counted, nothing is refused.

**How it works.**

- `happa.config.json` → `"appCheck": { "siteKey": "" }`. Empty (today) = App Check
  is off: no SDK, no reCAPTCHA, no network call. `npm run apply:happa-config` writes the
  key into `www/firebaseConfig.js` (`appCheckSiteKey` → `window.APP_CHECK_SITE_KEY`);
  `check:happa-config` refuses a key that isn't a plain `[A-Za-z0-9_-]` string. A
  reCAPTCHA site key is public (it ships in every page), so it belongs in the config, not
  in secrets.
- `www/js/services/app-check.js` (`startAppCheck()`): with a key and online, it first
  loads reCAPTCHA Enterprise (`https://www.google.com/recaptcha/enterprise.js?render=explicit`, through
  `loadScriptOnce`, which rejects on a load error) and waits up to 5 s for
  `grecaptcha.enterprise.ready`. Only then does it load the self-hosted
  `vendor/firebase/10.7.1/firebase-app-check-compat.js` (same version as the other SDK
  files, byte-identical to gstatic/npm, SRI-pinned; not precached, not installed by the
  service worker (`RUNTIME_ONLY` in `scripts/check-sw-assets.js`), cached by its fetch
  handler on first use; not a `<script>` in `index.html`) and call
  `firebase.appCheck().activate(new ReCaptchaEnterpriseProvider(siteKey), true)` (token
  auto-refresh on). The SDK then reuses `self.grecaptcha.enterprise` instead of adding its own
  `enterprise.js` tag.
  **Why the order matters:** the SDK's own reCAPTCHA loader has no error path. If
  `enterprise.js` never loads (offline, a blocker, google.com blocked), its "initialized" promise
  never settles, every `getToken()` waits forever, and Firestore and Auth wait on it, so
  sync and sign-in would stall until a reload. So it is never activated unless reCAPTCHA
  is proven working. Offline, a load error or a timeout: nothing is activated, a warning
  is logged, and it tries again on the next `online` event or the next trigger below.
- **When**: off the critical path. `main.js` starts it when the phone is idle **after**
  the first screen is shown (signed in), or after the login screen is shown (signed out,
  so the sign-in request already carries a token). Before that, nothing changes, so the
  first screen does no extra work at all. Cost after it: reCAPTCHA Enterprise (`enterprise.js` + its
  script and an invisible frame from Google), one ~23 KB same-origin script, then one
  token exchange per token lifetime (default 1 h; cached in IndexedDB across starts).
  The widget is rendered into a hidden `div` (and `render=explicit` stops reCAPTCHA from
  rendering its own), so no reCAPTCHA badge shows.
- **Provider**: reCAPTCHA **Enterprise** (a score-based website key, invisible) on the web. App Check stopped
  accepting new reCAPTCHA v3 set-ups in Nov 2026. The key lives in the same Google Cloud project as
  the Firebase app that uses it, so each project has its own key. The **debug
  provider** (`FIREBASE_APPCHECK_DEBUG_TOKEN = true`, the SDK then logs a debug token to
  register in the console) only in a browser on `localhost` / `127.0.0.1` (the emulators,
  `?emulator=1`, run there), never in production and never in the APK (which is also
  `https://localhost`, told apart by `Capacitor.isNativePlatform()`). E2E has no key, so it
  never loads App Check.
- **CSP**: see the table above (token API in `connect-src`; reCAPTCHA's `/recaptcha/`
  paths in `script-src` and `frame-src`). `security-headers.test.js` checks they stay
  path-limited.
- Monitor coverage: requests made before activation (the first Firestore listen stream
  of a signed-in start, until it reconnects) go without a token and count as
  unverified. That is the price of keeping it off the first screen; read the metrics
  with it in mind.

**Android APK.** The APK runs this same web code in its WebView, so in monitor mode it
uses the same reCAPTCHA Enterprise provider; no native dependency is added. The WebView's origin
is `https://localhost`, so its requests verify only if `localhost` is in the reCAPTCHA
key's domains (adding it lets anyone's localhost get tokens too; leave it out while
monitoring and expect the APK to show as unverified). **Follow-up before any enforcement
that covers the APK:** a Play Integrity provider through a native Capacitor plugin (e.g.
`@capacitor-firebase/app-check`) feeding a `CustomProvider`, with the app's SHA-256
(`HAPPA_CERT_SHA256`) registered in the console; its own PR, tested on a device.

**Status (15 Nov 2026).** Firebase AI Logic enforces App Check, so photo of weights needs a token
(`PHOTO_APP_CHECK_REQUIRED`, docs/photo-weights.md). `bahi-happa-dev`: key
`6LdzmCEuAAAAAGQ_wwikq9EH6HaoI9pF62clXmXd` (domains bahi-happa-dev.web.app, bahi-happa.web.app,
localhost; the APK's WebView is `https://localhost`) registered as the Enterprise provider of its web
app, AI Logic (`firebaseml.googleapis.com`) ENFORCED, Firestore and Auth unenforced (monitor). It is
set only in the local bahi-happa-dev config branch and in `config/targets/bahi-happa-dev.json` (the "Bahi
Dev" test APK). `bahi-happa` (16 Nov 2026): its own key `6LeLOiMuAAAAAFwG1zM7ElYJWZlvqpxROKr2qpCp`
(project bahi-happa; domains bahi-happa.web.app, bahi-happa.firebaseapp.com, localhost) registered for
its web app, AI Logic ENFORCED, Firestore and Auth unenforced; set in `happa.config.json` (the web app,
since the #72 cut-over) and in `config/targets/bahi-happa.json` (the APK from rc15). The dev key is in
`config/targets/bahi-happa-dev.json`, used by `bahi-dev-deploy.yml` and the PR previews. The retired
`happa-bfc07` never had a key. The E2E harness serves App Check off against the emulators
(`tests/e2e/support/emulator-target.js`).

**403 "App attestation failed" on bahi-happa-dev (16 Nov 2026).** The token exchange (`content-firebaseappcheck.googleapis.com/.../exchangeRecaptchaEnterpriseToken`) returns 403 for scripted browsers. The set-up is right (key, domains, both APIs on, the key registered for the web app); an assessment of such a token shows it valid for `bahi-happa-dev.web.app` with score 0.1, under the app's `minValidScore` (0.5 then, 0.3 now: below), so it stays refused at 0.3 too. reCAPTCHA scores headless / automated browsers and data-centre IPs low, so review probes and E2E always see it. After a 403 the SDK waits a day before trying again in that browser. Check real phones in App Check › APIs and the key's score metrics before lowering the threshold.

**The day-long hold-back hit real phones (#731, D-128, 24 Dec 2026).** On bahi-happa real phones score
mostly 0.9 but now and then 0.1 (2 on 21 Dec, 1 on 23 Dec; 3 token exchanges refused with 403 and 372
accepted in 18–24 Dec). The SDK keeps the 403 per Firebase app for 24 hours, and photo of weights / Ask
kept their app (and asked for a limited-use token, a new reCAPTCHA check, on every call), so one low score
stopped photo reading until the app was closed. Since D-128 they use the standard token (one check an hour)
and, after an App Check failure, a fresh Firebase app with its own App Check and one more try. The minimum
score stays 0.3; Play Integrity for the APK remains the follow-up if refusals stay common.

**Minimum score 0.3 (16 Nov 2026, owner-approved trade-off).** Both web apps (bahi-happa and
bahi-happa-dev) accept reCAPTCHA Enterprise scores from **0.3** (`riskAnalysis.minValidScore`; the
default is 0.5). Real phones, the APK's WebView on `https://localhost` and a fresh install can score
under 0.5 and would get "App attestation failed" (403), so photo of weights would stop for a real user.
For a small shop that risk matters more than the extra bots a lower bar lets through: App Check only
guards AI Logic here (Firestore / Auth are not enforced), and abuse can at most use the free Gemini
quota, which then shows "limit reached". Raise it again (or add Play Integrity for the APK) if App
Check › Metrics shows unverified traffic growing.

**Firestore stays NOT enforced.** Enforcing App Check on Firestore would break the
tenant link page `/r/`: it reads Firestore over REST with no SDK (its "tiny, no SDK"
design), so it has no App Check token. It would also refuse every old APK at once.

**Plan.**

1. Owner (console, not code): create a reCAPTCHA Enterprise score key in the project's Google Cloud
   project for its site (plus the preview hosts if wanted), register the web app with the reCAPTCHA
   Enterprise provider in Firebase App Check (token TTL ~12 h so a phone needs about 2 assessments a day), and
   leave every product **unenforced**. Then put the site key in `happa.config.json`,
   run `npm run apply:happa-config`, and ship it (cache bump as usual).
2. **Monitor for 2 weeks**: App Check › APIs shows verified / unverified / outdated
   requests per product.
3. Then **enforce on AI Logic and Auth only**, when their verified share is > 95%
   (and after the Play Integrity follow-up if the APK's share matters). Firestore stays
   unenforced until `/r/` has a path that carries a token (or moves behind something
   that has one) and old APKs are gone.

Until then the Firestore rules remain the only data protection, so rules stay the
priority. Rollback: set `siteKey` back to `""` (apply + ship); while nothing is enforced,
turning it off changes nothing for users.
## Audit log and error reports (#85, #116)

- **Audit log** (`auditLogs`, owner reads in Settings and Diagnostics): every entry is
  created by an approved user **as themselves** (`userId` = caller), with the server time
  (`serverTime`) and an UPPER_CASE action code (`^[A-Z][A-Z0-9_]{0,63}$`, no free text);
  nobody edits an entry; the owner's phone deletes entries older than 90 days
  (`cleanupOldLogs`, allowed by the rules). Logged: bills (create, edit, void, delete),
  payments and write-offs, expenses (edit, delete), items (create, edit, delete, import), stock
  adjustments (before → after), withdrawals, cash day open / close (counted vs expected),
  Settings › Aadhat changes (labour, bill checks, business name: before → after), Roles &
  access, accounts (approve, reject, role change, remove, restore), rentals actions,
  Clear Data and hiding error reports. A due payment's entry (Outstanding, Wholesale ›
  Outstanding, the Cash tab, a party's "Receive payment") is created in the payment's own
  transaction (id `pay_<payment id>`): no payment without its entry, and a retry writes neither
  again (D-3). The same holds for a write-off (`wo_<entry id>`), Complete all due (`pay_<first
  entry id>`), and a bill edit, void and delete (their own transaction or batch, repos/bill-fields.js
  setAuditEntry): the change and its entry land together or not at all. The rules don't require the
  entry (it is a client record); what they do require, for every role and the owner too (OD-14), is
  the in-document trail: an edit record, a payments[] entry, or the void fields. Print / export of the log is #103. An entry's stored
  `userName` / `userRole` are whatever the phone sent (kept for history): Settings, Diagnostics
  and the anomaly flags name the **profile** behind `userId` (the owner's phone reads the
  profiles; the audit cards add the profile email, which unlike the name the person can't change; the role
  is the person's role now, "removed" once removed), and show a stored name that differs, or one with no profile, as "name as sent by
  the phone, not checked".
- **Error reports** (`telemetry`): before a report is stored, `utils/scrub.js` replaces
  emails, Indian mobile numbers, rupee amounts, tokens and keys (JWTs, `AIza…`,
  `token=` / `key=` / `oobCode=` values, long opaque strings) with placeholders, drops
  the page address's query string, and keeps only the error code of objects logged with
  `console.error` (data objects hold names and amounts). Only the owner reads reports
  (Diagnostics › Errors; managers see Number checks only). **Hide** / **Hide all** mark
  reports `hidden` (owner only, nothing else may change) instead of deleting them, and
  write a `HIDE_ERRORS` audit entry. Retention, like the audit log: once a day, when Diagnostics
  loads, the owner's phone deletes reports last seen more than 90 days ago, hidden or not (one
  query, at most 450).

## Misuse review flags (#124)

On the free plan there is no server code, so each phone reports, and the owner's daily anomaly scan
(`modules/anomalies.js`, which already reads the audit log on the owner's phone) raises the flags
on Anomalies and the Today day report. No extra reads.

- **Refused writes**: `firebase/firestore-meter.js` sees every Firestore call; a `permission-denied`
  on a write emits `firestore:denied` and `services/security-monitor.js` writes a `PERMISSION_DENIED`
  audit entry with only the collection and operation (no data), 8 s later. At most one per kind every 2
  minutes and five per 10 minutes per phone. Not recorded: refusals the app expects (a wrong phone
  clock, a bill a retry already saved: the caller marks the error), batches and transactions (they carry
  no collection, and several of the app's own are refused by design), the audit log itself, error
  reports, app health and the stock checkpoint's scan state; rentals-only people can't write the log. **Flag** `access-denied` (high): one
  person's refused changes reaching the limit in Settings › Aadhat › bill checks (default **3 within 10
  minutes**: `deniedCount`, `deniedWindowMin`).
- **New phone**: at start-up the app compares this phone's id (the App health device id) with
  `deviceLog/{uid}.devices` (up to 10 `id:YYYYMMDD` entries, added with `arrayUnion`). The rules let
  only that approved person write their own doc (`devices` only; each entry `^[a-z0-9]{1,20}:[0-9]{8}$`,
  its day not after tomorrow), and only that person and the owner read it: managers never see phones.
  A phone that already checked for this person reads nothing (kept on the phone). A new phone is
  remembered; it writes `NEW_DEVICE` only once the person's list is 14 days old, so the phones in use
  when this starts are not flagged. **Flag** `new-device` (low).
- **Old bills**: past the edit window, Edit / Void stay visible but **locked** (greyed, "🔒 Edit window
  closed" / "🔒 बदलने का समय बीत गया") for those who could act inside it. A tap only explains the window;
  for someone other than the owner it also writes `OLD_BILL_EDIT_TRY` (one per bill and action per app
  run), which is no flag by itself. **Flag** `old-bill-edit-try` (low) only when one person tries **3
  or more different** old bills in one IST day. (Edits the rules refuse are refused writes, above.)

The daily scan reads the audit log since the last scanned day in pages of 300, at most 1,000 entries
per scanned day (`loadAuditLogsSince`), so a busy day is not cut short at the first page.

These entries come from the person's own app, so a modified app can leave them out: they are review
hints. The rules remain the protection.

## Firestore rules

`firestore.rules` is the permission model; `rules-tests/test.js` pins it for the prod and
`dev_` collections. This section holds what used to be comments in the rules file. The file runs in this order (the old `// ---` section headers): bills (edit window, void, edit records, payments); expenses, withdrawals, stock adjustments; cash, items, counters, drafts, notifications; settings, money pages, worth accounts, read access; checkpoint, rates, profiles, logs, telemetry; rentals (#170); anomalies, reminders, rate/month stats, TIP health.

### Compile budget

D-119 (Merge into…) raised it from 128,000 to 129,000: the emulator compiled the 128,113-byte file in a median 2.15 s against 2.10 s for main's 127,836 (10 runs each, after a warm-up), the same within noise. D-123 (bills' Phone field) added 116 bytes to the same term (128,229): a manager's merge may also set `customerPhone`, only to a 10-digit mobile (an old "Name - Number" name's number kept on the bill); the field itself needs no rule (bill creates have no key list, and it is outside `editLoggedFields()`). Its parts: one more term in `billUpdateAs`'s editor check (a manager's name-only change, `customerName` / `editCount` / `clientVersion`, on any bill: evaluated only after the owner and edit-window tests fail, so other writes pay nothing) a `notSameParties`-only branch in `managerShopSettingsOk` for settings/app (no new function), and `from` on a `due_change` notification. The rename is a bill edit, so its edit record goes through `validEditCreate` unchanged; five renamed bills in one transaction (each bill read before and after, and its record) stay within Firestore's 20 document reads per transaction. D-114 (Dues by age, settings/app `dueGroups`) raised it from 127,000 to 128,000: the emulator compiled the 127,406-byte file in a median 2.28 s against 2.25 s for main's 126,837 (10 runs each, after a warm-up), the same within noise; its check is inline in `settingsStampsOk` (no new function). D-107 (added dues) raised the byte budget from 126,000 to 127,000: the Firestore emulator compiled the 126,851-byte file in a median 2.15 s against 2.13 s for main's 125,790 (10 runs each, after a warm-up), the same within noise. Its checks are one shallow helper (`addedDueOk`: a bill's `addedDue` shape on create, only when the bill has one; its mode kept on an edit that changes it) and two terms in `paymentMoneyOk` / `entryMatches` (an `adjust` entry, only on a purchase or an added due, moves no money and raises `payment.adjusted` by its amount). **Expression budget:** a write may evaluate at most 1,000 expressions, and a member's cash bill (`validBillCreate` with `enteredAt`) is within about 10 `1 == 1` terms of it on main (measured on the emulator by adding terms until the create is refused). D-107 kept that margin: `validBillCreate` reads its `let d` instead of `request.resource.data`, which pays for the `addedDue` test, and an added due carries no `enteredAt` (its day is the app's check), since its own checks on top of the `enteredAt` branches went over the budget.

Every rules deploy first compiles the file with the Rules API (`projects/<id>:test`), and
that call has a time limit (about 7 s; it answers 503 when it runs out). At 159 KB the rules
failed it on every try. Measured with the local emulator's compiler and the real API, the
cost is not the size in bytes (comments and whitespace are nearly free) but the work of the
type checker:

- every function costs something on every call it resolves, so fewer functions is cheaper;
- a call re-walks the whole tree under the called function, so a dispatch helper that only
  picks another helper (`canUpdateRecord`, `rentUpdateOk`, `rentUpdateAs`, …) doubles the cost
  of everything below it;
- the expensive parts are deep helper chains, not the checks themselves.

So the rules now:

- dispatch on the collection inside the `allow` expression of the shared business block, and
  give each other collection its own `match` with direct calls to its validator;
- inline a helper that is used once, keeping its `let`s (they are lazy: a `let` is evaluated
  only when used, checked against the production engine with `:test` test cases), and keep
  small shared helpers (`rentStr`, `rentLeasePath`, `isOwnerIn`, …);
- write the role checks (`isApprovedIn`, `isOwnerIn`, `isManagerIn`) without nested calls.

The rules file has no section markers (they were removed to make room, D-080). Its blocks run in this order: bills (edit window, void, edit records, payments); expenses, withdrawals, stock adjustments; cash, items, counters, drafts, notifications; settings, money pages, worth accounts, read access; checkpoint, rates, profiles, logs, telemetry; rentals (#170: the shop owner, or a user whose `rentRole` is manager or member); anomalies, reminders, rate/month stats, TIP health. A person may write only `name`, `savedRanges`, `lang` and `navBar` (their bottom bar, D-080: 1 to 4 page ids of a–z and `-`, comma separated) on their own profile. `npm run check:rules-size` (CI) keeps the file under a byte budget as a tripwire. Before
raising it, time the compile: `POST https://firebaserules.googleapis.com/v1/projects/happa-bfc07:test`
with `{"source": {"files": [{"name": "firestore.rules", "content": ...}]}}` compiles without
publishing. A faster loop is the Firestore emulator: `PUT
http://127.0.0.1:<port>/emulator/v1/projects/demo-x:securityRules` with
`{"rules": {"files": [...]}}` returns when the compile is done (the API took about 2 to 3
times as long as the emulator on this machine).

Runtime has its own limit: at most 1000 expressions per document. A wildcard
`match /{c}/{id}` block is evaluated for every write to every collection, so the rentals and
other collections have explicit `match` blocks for prod and `dev_` (only the business block
and the `edits` / `preferences` subcollections are wildcards). The heaviest rentals writes (a
change of unit with its first charge) are close to the limit.

### Where the old helpers went

The rework kept every check; these helpers were folded into the function or block named:

| Old helper | Now in |
|---|---|
| `isSignedIn`, `profilePath`, `isApproved`, `isAdmin` | written out (`request.auth != null`, the profile path, `isApprovedIn('users')`, `isOwnerIn('users')`) |
| `businessCollections`, `stockCollections`, `billCollections` | `businessAccess`, the business `match`, `canDeleteRecord` |
| `canCreateRecord`, `canUpdateRecord`, `canUpdateBill`, `clientGateOn` | the business `match /{collection}/{docId}`, `writesCurrentClient` |
| `voidFields`, `voidOk`, `editCountOk`, `canFullyEditBill` | `billUpdateAs` |
| `billTimeOk`, `noBackdatedCash` | `validBillCreate` |
| `storedDue`, `entryTimeOk` | `paymentEditOk` |
| `backfillDayOk` | `backfillTimeOk` |
| `canDeleteBill`, `canDeleteOwnRecord` | `canDeleteRecord` |
| `expenseDateOnDay` / `withinExpenseWindow` | `expenseDayInWindow` / `expenseVoidOk` |
| `wasAutoClosedUncounted` | `cashCloseOk` |
| `notificationFields` | `validNotificationCreate` |
| `roleSeesMoneyPages` | `canReadRecord` |
| `receiptOk`, `receiptLogoOk` | `settingsReceiptOk` |
| `shopSettingsFields` | `managerShopSettingsOk` |
| `staleMarkOnly` | `checkpointRules` |
| `ownerProfileGuardOk`, `savedRangesOk` | `canUpdateProfile` |
| `reminderRepeatOk` | `reminderFieldsOk` |
| `rentProfile`, `rentPrefix` | `rentReceiptCreateOk`, `rentPath` / `rentLeasePath` / `rentChargePath` |
| `validRentDoc`, `rentUnitExtrasOk` | `validRentProperty`, `validRentUnit`, `validRentTenant`, `validRentLease` |
| `rentCreateOk`, `rentUpdateOk`, `rentUpdateAs`, `rentDeleteOk` | the rentals `match` blocks, `rentLeaseCreateOk`, `rentLeaseUpdateOk`, `rentUnitUpdateOk`, `rentChargeUpdateOk` |
| `rentUnitChangeOk`, `rentDaysAgo`, `rentFirstRentOk` | `rentLeaseCreateOk` |
| `rentLeaseStateOk`, `rentAgreementOk`, `rentMovedOk` | `rentLeaseUpdateOk` |
| `rentUnitMeterOk` | `rentUnitUpdateOk` |
| `rentPaymentOk`, `rentChargeRnoOk`, `rentChargeMoveOk`, `rentAdvOutOk`, `rentChargeEditOk` | `rentChargeUpdateOk` |
| `rentAdvSrc` | `validRentChargeCreate` |
| `rentDepPaysOk` | `rentNewEntryOk` |
| `rentReceiptFields`, `rentReceiptSeqOk`, `rentReceiptWithPayment`, `rentReceiptLater`, `rentByNameOk`, `rentBalanceOk` | `rentReceiptCreateOk` |
| `rentAdvBackOk` | `rentChargeDeleteOk` |
| `rentDepEntryOk` | `rentDepNewOk` |
| `isMember`, `withinEditWindow`, `expenseEditOk` | removed (unused) |

### Notes per rule

The comments that were in `firestore.rules`, by the function or `match` they described (names
as they were before the rework; see the table above).

- `isSignedIn()`: HELPERS Production collections use the 'users' collection as the source of a caller's profile; development (dev_ prefix) collections use 'dev_users'.
- `usersCol` in the helpers is 'users' (live) or 'dev_users' (test).
- `isApprovedIn()`: Approved = has a profile whose status is not pending/rejected and whose role is known. Legacy approved profiles have status 'active', 'approved' or no status field at all.
- `businessCollections()`: Shared business data: every approved user (owner/manager/staff) can read/write.

#### bills (purchases / retail / wholesale sales)


#### bill edit window (#87; days per role in Roles & access, #84)

- `settingsAppPath()`: Clock: the bill's `createdAt`, the server time of its first save (firestore-service.js saveBill; validBillCreate requires it to equal request.time and nobody but the owner can change it). Bills without a server createdAt (saved before #87 / by old apps) are owner-only. Days: settings/app.roleAccess.<role>.editDays (int 0-30, else 2). settings/app is already read for the clientVersion gate on bill writes.
- in `canDeleteBill()`: Bills are voided, not deleted (#75): only the owner deletes, and only a bill already voided (OD-14, owner decision 2026-11-08: a voided bill for good, test data). A bill with payments can't be voided, so it is never deleted. Clear Data no longer offers bills, not even on `dev_` data. resource is null when deleting a doc that is already gone (no-op).
- OD-14 limits what the **app** can write. The computer tools that use a service account (the Admin SDK: `tools/backup/restore-firestore.js`, `tools/migrate` apply and wipe) bypass the rules entirely and leave no edit records; they are run by the owner from a computer with the project's credentials, which stay off the phones.

#### void (#75) and edit records (#121)

- `editLoggedFields()`: Changing these on a bill needs its edit record (edits/{editCount}) in the same write (firestore-service.js updateBillChecked; bill-edits.js EDIT_FIELDS), for everyone, the owner included (OD-14, owner decision 2026-11-08): a total, the items or a due changes only with an edit record, a payments[] entry (payment or write-off) or a void. The notes, `userId` (owner only) and `createdAt` (owner only) are not logged.
- `voidAwareBill()`: An app that knows voided bills (#75) writes clientVersion >= 4 (firestore-service.js CLIENT_VERSION). Older apps (rc1 has its www inside the APK) must not edit or void bills.
- `saleLabourKept()` (D-131): a retail sale holding labour (`laborCharges` > 0, D-130) may have its `total` or `laborCharges` changed only by a write stamped clientVersion >= 7 (db.js CLIENT_VERSION 7 = knows labour on a retail sale). The rc33 APK and older (clientVersion 6) work a sale's total out from its lines alone, so their edit would drop the labour (and turn what was paid for it into an advance); now it is refused. A create can't be told apart (a draft with labour finished on such a phone is saved without it): that ends with `minClientVersion: 7` once every phone has the next APK (D-116). Every other bill and every other change (payments, voids, merges, notes) is untouched: the test reads `resource.data.laborCharges` first, so a bill without labour pays three expressions. +266 bytes (128,495 of 129,000); the full rules suite stays within the 1,000-expression limit.
- `voidAwareWriter()`: Figures built from bills (stock checkpoint, month snapshots, rate stats) are written only by such an app, stamped by this very write (writtenAt = server time: a merge from an older app can't ride on the version a newer one stored). firestore-service.js voidAwareStamp().
- `reasonOk()`: An expense void's reason: 3 to 300 characters (bill-edits.js REASON_MIN / REASON_MAX). A bill delete's reason (D-082) may be absent or any string of at most 300; a bill edit's (D-102) is any string of at most 300, empty included.
- `voidOk()`: A void: only the void fields change (and openDue to false, clientVersion for the gate); by the caller, at the server time, with a reason; never with payments recorded after the bill was saved (their cash legs would be left without a bill); the owner any bill, anyone else their own bill inside the edit window (who could delete a bill before #75). A voided bill never changes again.
- `editCountOk()`: editCount only goes up by one, together with the creation of its record edits/{n}.
- `editFieldOk()`: One field of an edit record: absent, or exactly its value on the bill before and after.
- `validEditCreate()`: An edit record: append-only and immutable; by the caller at the server time, with a reason that may be empty (D-102: any string of at most 300); numbered with the bill's new editCount, which the same write raises by one. Its fields are exactly the logged fields that write changed (at least one), each with its true value before and after (the item list compared whole), so it can't be faked.
- `canFullyEditBill()`: Full edits (the owner is handled in canUpdateBill): a manager, or the bill's creator, inside the edit window; createdAt never changes.
- `bookkeepingOnly()`: Everyone else may only touch payment/due bookkeeping written by the app: payments (outstanding.js applyPaymentTransaction / applyWriteOffTransaction, which also stamp `paidAt`, the time of the payment, #163), clearing (markAsCleared, wholesale markSaleAsCleared) and the legacy backfill (openDue, clientVersion, a missing numeric timestamp, bounded like legacyBackfillOnly). `timestamp` and `id` may only be filled in, never changed.

#### money validation (#19, #65)

- `moneyOk()`: A bill write already uses much of the 1000 expressions rules evaluate per request, so these follow the shape the app writes (payment.cash / online / due, with top-level copies) rather than every legacy shape readPayment() reads. A payment amount as the app writes it (round2): a number >= 0 in whole paise (NaN fails >= 0; for Infinity the paise test is NaN, so it fails too).
- `storedDue()`: The bill's due before this write, as readPayment() reads it (nested payment.due first); null when it isn't stored as a number.
- `changedMoneyOk()`: Money on a bill created or fully edited by a non-owner: totals are finite numbers, payment amounts are money and, when any of them changes, cash + online + written off + due + `payment.ignoredDiff` is at most the bill total + Rs 1 (the bill screen's split check, money.js SPLIT_TOLERANCE: "Cash" or "Due" fills in the total rounded to the rupee). `ignoredDiff` (D-048) is the signed payment difference the shop chose to ignore ("Ignore differences under ₹5"): negative when more was paid than the total, so a bill paid ₹3,020 for ₹3,019 saves; the rules take it only as a number under 100 either way (the setting's highest amount), so it never makes room for more than ₹100 over the total and never hides more than ₹99 of a bill; the app ignores a stored value outside that range (illIgnoredDiff). The total is read as billTotal() reads it (grandTotal, amountPayable, total, then billTotal / saleTotal). Only tools/migrate writes opening records; the legacy amountPaid / due are never written, and a dueAmount must equal payment.due (#126, `dueMirrorOk()`, also in paymentEditOk and edit records: the app reads the due from payment.due only and never writes dueAmount, but an app from before #126 writes that mirror; tolerated for one release so its bills are never refused, then tightened to never set; a write may drop an older bill's copy).
- `appendsOneEntry()`: payments[] may only grow by one entry; existing entries stay unchanged and the new entry has a numeric amount >= 0 (#19).
- `paymentMoneyOk()`: Money moves only with the due (#65). A payment never changes `payment.ignoredDiff` (D-048): only a full edit does. A payment or write-off writes payment.cash, online and due as money; cash, online and written off never go down, each goes up by what the new payments[] entry (amount > 0) says (due-payments.js entryParts: a write-off, else its cash / online parts, else all cash; half a paisa for round2 of older values), and the due goes down by the same (1 paisa either way, outstanding.js PAYMENT_TOLERANCE). Without an entry no money moves and the due only drops when a due under 1 paisa is written off to 0. So a member can neither take money off a bill nor lower a due without money, and with the split check on creates and edits nobody pays more than the bill total.
- `entryTimeOk()`: A new payments[] entry carries its time (`at`, ms) within 10 minutes of the server's: payments and write-offs are transactions, so they never queue offline, and a back- or forward-dated entry would move drawer cash to another day (due-payments.js counts an entry on the day of its `at`).
- `clearOk()`: A due is cleared only when it is settled in the same write (#104: paid or written off), by the caller, and openDue goes false only with it (firestore-service.js hasDue). The due is read as BILL-PAY reads it (`payment.due` only, #126); `cleared` needs it as a number. When it is not a number (a due worked out from the total, or stored as text), openDue may go false only on a bill not already marked open, so the legacy backfill still marks bills that owe nothing but a member can't hide an old open bill from the dues query.
- `clearOk()` on an edit (D-072): a bill that owes again after an edit (`payment.due` above ₹0.01) may drop `cleared` (and `clearedBy`), so its due shows on Dues again; `cleared` can still only be set with nothing due.
- `billMoneyOk()` (D-072): `payment.due` may be below 0, an advance: money received (paid) beyond the bill total, kept for the party. Cash, online and the sum check are unchanged, so cash + online + due + ignoredDiff still adds up to the total.
- `clearFieldsOk()`: clearOk whenever `cleared`, `clearedBy` or `openDue` change, on the bookkeeping path and inside the edit window alike (#126): they are not edit-logged fields, so without it a member's own bill or a manager's edit could set `cleared: true` and outstandingDue would read 0 with no edit record.
- `paymentEditOk()`: Payment bookkeeping by someone who may not fully edit the bill: amounts are money, payments[] is append-only, money moves only with the due (paymentMoneyOk), dues are cleared only when settled (clearOk), and `paidAt` is written only with a new payments[] entry and equals that entry's `at` (outstanding.js applyPaymentTransaction / applyWriteOffTransaction; markAsCleared and wholesale markSaleAsCleared go through them). Older apps append without `paidAt`; that stays allowed.
- `canUpdateBill()`: The caller is approved (businessAccess); their role is read once and the changed keys worked out once (rules allow 1000 expressions per request). Only an owner may change userId.
- `billUpdateAs()`: A voided bill never changes (owner included); a void is voidOk; editCount moves only with its edit record; full edits that change a logged field need one (#121; the owner's too since OD-14, without the edit window) and never touch payments / paidAt (only bookkeeping appends to them, for the owner too). The owner's full edits skip changedMoneyOk (old bills may hold legacy money shapes) but never change the legacy due fields `due`, `amountPaid` or `openingBalance` and set `dueAmount` only equal to `payment.due` (#126), and `cleared` / `openDue` follow the due (clearFieldsOk) as for everyone. Before OD-14 an owner app (clientVersion >= 4) could change any field without a record, zero a due and delete an active bill.
- in `billUpdateAs()`: Ternaries keep the expensive checks off the paths that don't need them.
- in `billUpdateAs()`: A payment (payments[] / paidAt) is bookkeeping only: checked straight away, so the edit-window lookups of canFullyEditBill don't use up the 1000 expressions a payment's checks need (a manager's full settle on a bill with createdAt was refused, #229).
- `billTimeOk()`: New bills: the creator's own uid (when set), well-formed money (changedMoneyOk), no payment history, cleared state, edit count or void (the app never sends them on a new bill), and createdAt = the server time of this write (#115: every happa version, rc1 included, sends it; the edit window counts from it). The owner (restores) skips this. A bill's date (#147): `timestamp` is the time it counts at (BILL-TIME), `enteredAt` when this app entered it. Anyone but the owner may date a bill back at most the role's editDays (+ 1 day: the window is in calendar days) before it was entered, and never after (10 minutes). `enteredAt` itself is the phone's clock and is not bounded: a bill queued offline arrives later, and a phone whose clock is fast must not lose its bills. Bills without `enteredAt` (apps before #147) are not limited, as before.
- `noBackdatedCash()`: A bill dated before the day it was entered (IST) takes no cash from anyone but the owner (#147): that day's drawer may already be counted and closed, so the cash would show in no open drawer. Judged against the IST day of `enteredAt`, not the server's time, so a cash bill entered offline yesterday and synced today is kept. For cash bills `enteredAt` must be within the last 3 days (a phone that saved offline). It has no upper bound: a later `enteredAt` can't move cash onto an earlier day (`timestamp` must be on or after its day), and a phone whose clock is fast must not lose its bills. A cash bill with `enteredAt` but no numeric `timestamp` counts as dated back. Bills without `enteredAt` (apps before #147, which can't date a bill back) are not checked: refusing them would lose their offline bills; the app check and the anomaly scan cover the new app.
- `isMember()`: CASH, EXPENSES, STOCK ADJUSTMENTS, ITEMS, COUNTERS (#18) The owner may write these freely (repairs, backup restore). Everyone else is limited to the writes the app makes.
- `createdByCaller()`: Who created a record (expenses carry userId and createdBy).
- `withinEditWindow()`: Members may change their own record for 24 hours after it was made (fixing a typo); after that only an owner/manager may.
- `legacyBackfillOnly()`: Legacy backfill (firestore-service.js backfillLegacyTimestamps): fills a missing numeric timestamp (+ clientVersion on stock records), nothing else. The value is the one the app derives (stock-replay.js eventTime), never in the future: an old Firestore Timestamp's millis, else the record's `date`.
- `backfillDayOk()`: A date string the rules can read: YYYY-MM-DD[...] or DD/MM/YYYY[, time].
- `nearDay()`: Within that calendar day, give or take a day for the phone's time zone (the app reads YYYY-MM-DD as UTC midnight and DD/MM/YYYY as local time).
- `validLedgerCreate()`: Expenses / withdrawals: anyone approved records their own, with a numeric amount and a numeric `timestamp` that is not in the future (10 minutes' slack for the phone's clock): startSaveExpense sets it from the creation time, startSaveWithdrawal from the later of the creation time and the picked day (Money refuses a future day). A queued offline record arrives later, so there is no lower bound.

#### expense date and payment mode (#118)

- `expenseDayStart()`: paymentMode: 'cash' | 'online' (none = cash). day: the local (IST) day the expense counts on, YYYY-MM-DD, never in the future (1 hour for a fast phone clock).
- `expenseDateOnDay()`: A new expense by anyone but the owner that names its day may be dated back at most the role's edit window (roleAccess.<role>.editDays, as bills; the app allows exactly that), plus 3 days for a phone that saved it offline. Its `date` (what the figures read) must be on that day: "D/M/YYYY, …" as en-IN writes it, with or without leading zeros. Older apps name the day only on personal expenses (today, from the date).
- `canUpdateExpense()`: Expenses are voided, never edited or deleted in place (#99): apart from the owner (repairs), only the legacy timestamp backfill changes one. A save this phone couldn't confirm, sent again over the same id (#153, miscellaneous.js pendingExpense), lands as an update that changes nothing: its creator may write it. A change is a void plus a new expense (replacesId), in one transaction (Edit, D-032); only the owner deletes.

#### expense void (#99, as bills #75)

- `personalVoidLeavesDay()`: A voided personal expense leaves its day total in the same write (personalExpenseDays).
- `goneAfter()`: The expense at this path is voided or deleted after the write (a day-doc key may be removed).
- `withinExpenseWindow()`: The role's edit window (roleAccess.<role>.editDays, as bills) from the expense's `timestamp`, which validLedgerCreate keeps from running ahead of its creation.
- `expenseVoidOk()`: A void: only the void fields, by the caller at the server time, with a reason; the owner any expense, a manager any expense and a member their own, inside the role's edit window. A voided expense never changes again (canUpdateRecord).
- `validAdjustmentCreate()`: Stock adjustments: owner/manager record them (stock.js applyStockAdjustment; the Stock › Adjustment tab and Set opening stock are not open to members, #64).

#### cash sessions (cashManagement)

- `validCashCreate()`: cash-management.js signIn → firestore-service.js openCashSession: the day's session (#38) at cash_<date>, with the fields signIn sends and no entries yet. (Every happa version opens cash this way; the old random-id .add() is gone.)
- `cashAppendOk()`: Deposits and due-payment legs are appended one at a time (arrayUnion, or outstanding.js applyPaymentTransaction). Also allowed on a closed session: an entry queued offline must not be lost because another device closed it.
- `wasAutoClosedUncounted()`: A day the app closed automatically without a real count (#101; older apps wrote closingBalance 0 and no `counted`).
- `cashCloseOk()`: Sign-out (counted) or the automatic close of a past day (not counted). A counted sign-out may also replace an automatic close: older apps (v1.3/v1.4) sign out with a plain update and would otherwise lose the count.
- `cashLateCountOk()`: Recording the real count for a day that was closed without one (#101).

#### items: owner/manager create and edit; only the owner deletes


#### item frequency (billing.js updateItemFrequency): only itemFrequency/global,

- `itemFrequencyOk()`: { purchase|sale: { <item>: { score, count, lastUsed, effectiveScore } } }, merged in with FieldValue.increment. Only those two maps, and a write never removes an item (no replacing the doc without merge). Rules can't loop over the item keys, so the numbers inside each item are not checked.

#### bill-number counters (helpers.js _nextCounterValue): +1 per transaction

- in `counterIncrementOk()`: Not yet seeded from today's bills: may jump forward, never back.

#### per-user records: auto-save, drafts, notifications (#18 follow-up)

- `ownAutoSaveWrite()`: Nobody writes another user's records, the owner included; the owner may only delete them (Admin › Clear Data deletes auto-saves and drafts). autoSaves/{uid} (billing.js autoSaveToCloud / deleteAutoSave): that user only.
- `validDraftCreate()`: drafts (billing.js saveDraft / loadDraft / deleteDraft): own drafts only; userId never changes. A draft saved with `shared: true` (U-37) is read by any approved user, who continues it by setting only `takenBy` (own uid) and `takenAt`; it is deleted by its maker, the owner or a manager.
- `notificationFields()`: notifications: the sender's device writes one doc per recipient (firestore-service.js sendNotification / planNotificationDocs, id <eventKey>_<userId>). The only senders are item adds and rate/name edits (notifyRateChanges, notifyItemEdit), and only owners/managers edit items, so only they may create them: stamped with their own uid and server time, types rate_change and item_edit, these fields only.
- `testNoteOk()`: Settings › Notifications › Test (owner / manager): type `test`, only the stamps plus `changedBy`, to a team member (role owner / manager / staff, not pending or rejected; one `get`), and the only type that may go to its sender (the push test to their own phones). The push sender allows 5 test events a minute per sender.
- `notificationReadOnly()`: The recipient marks it read (markNotificationsRead / markAllNotificationsRead). No client sets `pushed`: only the push sender does, through the Firestore REST API with the project owner's OAuth token, which IAM authorises and rules do not see (docs/notifications.md, stage 2).
- `pushDeviceOk()`: `users/{uid}/devices/{id}` (and `dev_users`): this phone's FCM token for push while closed; only its own person reads, writes or deletes it, with these fields only and the server time. The push sender reads them and deletes stale ones as the owner, outside the rules.
- `canDeleteOwnRecord()`: Delete: the doc's own user (resource == null: already gone, a no-op), or the owner. autoSaves are keyed by uid.
- `personalOn()`: --- personal expenses (#98): their own collection, read and written only by the owner and roles with Roles & access › Personal expenses on (default on; one read of settings/app, never for the owner). personalExpenseDays/{YYYY-MM-DD} = { amounts: { <expense id>: amount }, last } holds each day's amounts (one key per expense, written with it) so the cash count and Today still add them up on phones that can't read the expenses. Members and managers may read these totals.
- `personalAddOn()`: Roles & access › Add own personal expenses (D-068, `roleAccess.<role>.personalAdd`, missing = on): a manager or member may create their own personal expenses (with their day key), read only rows with their own `userId` (`createdByCaller()` in `canReadRecord`, so a query must filter `userId ==` theirs) and void only their own. Personal expenses (see all) implies it.
- in the business `expenses` create: a manager or member needs the Expenses switch (`roleAccess.<role>.expenses`, missing = on; D-067's page switch) unless the expense is a recurring-bill payment (`recurringBillId`, checked by `rbPayOk`). Personal expenses don't need it (D-068).
- `dp(u, c, id)`: the path of doc `id` in collection `c`, with the `dev_` prefix when `u` is `dev_users`.
- `inC(c, n)`: collection `c` is `n` or its `dev_` mirror (the main match only sees business collections, so this is the same as listing both).
- `personalSwitch()`: Off unless the owner turned it on in Roles & access (#98): a stored true without personalExpensesChosen is the old default (every switch used to be saved), not a choice.
- `validPersonalCreate()`: A personal expense names the day it counts on (`day`, its personalExpenseDays doc).
- `validPersonalDay()`: A day doc write changes one key, `last` (an expense id): set to that expense's amount after this write, on its day, or removed when the expense is gone after it. So a repeated delete or a late write is harmless, and nobody can zero the map or add a key for an expense that doesn't exist. Members only touch the key of an expense written in the same batch; managers may also correct a key to the stored amount (rebuild from the rows). **Edit (2026-12-04):** a write may also name `drop`, a second key it removes, only when that expense is voided (or gone) after the write: the expense Edit voids the old personal expense and saves its replacement on the same day in one batch, and the day doc must lose the old key and gain the new one in that one write (two writes to the same doc in a batch are judged as one, so `last` alone can't do it). `drop` stays on the doc afterwards; it never lets the voided key come back (its expense stays voided).
- `personalDayKeyOk()`: `online` flags an expense paid online (#118): set exactly when the expense's paymentMode is 'online', so nobody can move a cash expense out of the drawer. A removed expense may keep a stale flag (older apps don't clear it); it counts nowhere. `same`: the write changes no key (an unchanged re-send of a save, #153), always harmless.
- `personalTagged()`: Older apps tagged personal expenses in `expenses`, where every member reads them (#98).
- in `canCreateRecord()`: legacy cashSessions (backup only) and settings: owner only (#64), but settings/accounts (#74)
- `cashStaysClosed()`: A closed cash day stays closed for everyone, owners too (#38): a queued or stale write must not reopen it. There is no reopen action.
- in `canUpdateRecord()`: settings first, on its own: the settings/app receipt check uses most of the 1,000-expression budget. settings/app is guarded in the match (appSettingsGuard / managerShopSettingsOk); other docs owner only
- in `canUpdateRecord()`: A voided expense never changes (owner included); a void is expenseVoidOk (#99)
- `appSettingsGuard()`: settings/app (minClientVersion) can lock every outdated phone out: owner only.
- `shopSettingsFields()`: Settings › Aadhat: a manager may update only these settings/app fields, and only when Roles & access allows it (roleAccess.manager.shopSettings == true).
- in `managerShopSettingsOk()`: Dues › Same person? › Not the same (D-119): a manager may update settings/app `notSameParties` alone (the app adds a pair with arrayUnion), at most 100 pairs, without the shop-settings switch; the owner already may.
- `receiptLogoOk()`: Printed bill for every phone (#107): footer, QR, language, darkness and a small 1-bit logo (at most 384 × 120 dots: 5,760 bytes, 7,680 base64 characters). No character check: a regex over 7,680 characters uses most of the 1,000-expression budget; the app ignores a logo whose bits aren't valid base64 of the right length.
- `stampAtOk()`: settings/app section stamps: <section>UpdatedAt is a time in ms (int), <section>UpdatedBy a uid (or 'unknown'), as every app version writes them. Only fields this write sets are checked, so an odd stamp already stored never blocks other saves; removing a stamp is allowed. The same function checks settings/app `dueGroups` (D-114, Dues by age) when a write sets it: a map with only `recentDays` (int 1–365), `longDays` (int, more than `recentDays`, at most 730) and `smallBelow` (int 0–100,000), the ranges `checkDueGroups()` in `utils/aging.js` enforces; a missing key fails on the read. Written inline (no new function), so a settings write that does not set it pays one `in` test.
- `stockCollections()`: Stock records: writes must come from an app version that maintains the stock checkpoint (sets clientVersion >= 3). Blocks outdated apps from creating or overwriting bills/adjustments. DEPLOY ONLY AFTER every phone runs the new app.
- `clientGateOn()`: The clientVersion gate is switched on by the owner (settings/app.enforceClientVersion = true, dev_settings/app for dev_) once every phone runs the new app, so these rules can be deployed before the old APK is retired.

#### reads (#57, #18; docs/role-permissions.md "Server-side read rules")

- `canReadRecord()`: Called after businessAccess, so the caller's profile is already read. The owner reads everything (backup, Admin). `single` = a get of one document.
- in `canReadRecord()`: settings/team: names and roles of the team (owner-written) for managers' App health and the notification fan-out of managers and members, so they never read other profiles (#87). Members read it since D-101 (2026-12-11): without it a member's phone could not send cash opened / closed or big bill notifications. It holds names, roles, a person's own Aadhat choice and the owner uids, nothing else (no email or phone).
- `roleSeesMoneyPages()`: Withdrawals are shown only on Money, Statements and Insights (roleAccess ids finance, reports, analytics; defaults: on for managers, off for members). A manager or member reads them only when one of those is on for their role: one extra read (settings/app), never for the owner.
- `moneyPageOn()`: A withdrawal is recorded only on Money (roleAccess id finance; default on for managers, off for members), so only roles with Money on may create one (#64). One extra read (settings/app), never for the owner; withdrawals are rare.
- `worthAccountOk()`: Money › Worth accounts (settings/accounts, #74): one doc shared by every phone, { accounts: { <id>: { name, balance, type, asOf? } }, updatedAt, updatedBy, changedId }; `asOf` (F1) is the balance's day, a `YYYY-MM-DD` string (`dayKeyOk`); a bank book (BANK-1…BANK-4) adds `book: true`, `at` (an int, ms) and `adj` (a list of at most 24 "adjust balance" entries `{d, b, t?}`; the rules check only the list and its size, the app writes one entry at a time with `arrayUnion`); read by the owner and managers with Money on (canReadRecord). The owner writes anything (moving one phone's accounts in one write); a manager with Money on adds, changes or removes one account per write (named in changedId), in whole rupees. **History lines (D-103):** an entry may carry `lines` (at most 100) and `have: true` (D-104: a plain amount, not a person). A manager's write either leaves them as they were, removes exactly one (`arrayRemove`: one fewer, all the rest were there before), or changes exactly one in place (D-104 amendment, a transaction: same size, `x = n.removeAll(o)` is the one new line, the old one `o.removeAll(n)[0]` has its id, and the other lines are the same and in the same order), or adds exactly one at the end (`arrayUnion`: the earlier lines unchanged; the new last line has known fields only `id, d, a, k, n, by, bn, t, f` (`f`: a merged line's old name, kept when such a line is edited), `by` = the caller, `d` a `YYYY-MM-DD` day, `a` an int, `n` at most 60 characters). A rename or **Merge into…** changes two entries in one write: the kept / new one is `changedId`, the removed one `removedId`, and it counts as such only when that entry really goes in this write (`removedId` stays on the doc afterwards and is ignored by the next ordinary write, so phones on an older app are not refused); the merged lines keep their recorders and are not re-checked one by one (rules can't loop; the app builds them in a transaction from the server's copy, and a manager could already set any amount). A manager's line for an entry that another phone removed meanwhile (queued offline) is kept as an entry with only `lines` (one new checked line), which the app lists as "Lines without a name" to merge. The owner is not checked here (as before).

#### stock checkpoint (stockCheckpoints/current)

- `staleMarkOnly()`: Fields any approved user may write to mark the checkpoint stale.
- `checkpointRules()`: Only the two docs the app uses (firestore-service.js checkpointRef / legacyScanRef).

#### item rate/name history (rateHistory, #82 / #65 phase 1)

- `validRateHistoryEntry()`: Append-only: owner/manager create entries for their own uid; nobody updates or deletes them. `index` = position in the rate list (#65); `source` = where the change was made (Items page row, edit dialog, Excel import).

#### user profile rules (shared by users and dev_users)

- in `canReadProfile()`: Own profile (pending/rejected users too, at login); only the owner reads everyone (Admin, Roles & access). Managers read names and roles from settings/team instead (#87); members never read others (#57).
- in `canCreateProfile()`: Self-registration only, always as a pending staff member, with the fields registration writes (repos/users.js createProfileIfMissing). A removed or rejected person keeps their profile, so they can't come back as pending (#84).
- `profileRoleChangeOk()` (was `ownerProfileGuardOk()`): Only an owner changes a role or status. Becoming or stopping being an active owner (role `owner`, not pending / rejected / disabled) must change `settings/team.ownerUids` in the same batch: a promotion adds the person (already approved: a pending person is approved first), a demotion or removal takes them out, and only while the list had at least 2 owners and named them. So there is always one owner left: two owners demoting each other at once both write the team doc, so the second batch sees one owner and fails. A write never leaves role `owner` on a pending, rejected or disabled profile (so no uncounted owner). An owner's only change to their own profile's role is stepping down to manager or member (same rule, so only with another listed owner); never their own status. While `settings/team.firstOwnerUid` names an active owner, only that person changes their role or status (another owner's write is refused; deleting an owner profile is refused anyway).
- `teamOwnersOk()`, `ownerAfter()` (settings/team): `ownerUids` changes by one uid per write: an added uid must be an active owner after the write (their profile in the same batch counts), a removed one must not be, the list never becomes empty and has no repeats (at most 20). Dropping the whole field is allowed (an old app's full rewrite of the directory): with no list nobody can be demoted until owners are listed again. The app lists every active owner when an owner signs in (`ensureSelfListedOwner`), when the owner's phone rebuilds the directory and right before a demotion. The first owner of a new project is still made by hand (docs/role-permissions.md, "Owners"). `firstOwnerUid` is set once (when missing or null) to an active owner in `ownerUids`; afterwards only that person changes it, to another listed active owner (hand over); it is never dropped, and `settings/team` is never deleted from the app (`canDeleteRecord`). So an old app's full rewrite of the directory is refused once it is set.
- `roleNoteOk()` (notifications, type `role_change`): an owner may write it for another user only in the batch that demotes that user from active owner (`get` = active owner, `getAfter` role = `newRole`, manager or staff); the fields are fixed.
- `cashNoteOk()` (notifications, types `cash_open` / `cash_close` / `bills_due`): any member who opens or closes the cash drawer (notifyCash) may write it, but only for an owner or manager (`get` on the recipient's profile), with `date`, `amount`, `difference` and the usual stamps only. Type `bills_due` (RB-13, 2026-12-08: a recurring bill due in 3 days or overdue, written by the first phone that loads the bills) adds `billId`, `itemName`, `stage` ('soon' | 'overdue') and `days` (int), and like `test` may go to its writer too (`validNotificationCreate`); its writer must see Recurring bills (`rbOn`) and `itemName` must be the name of the bill `billId` (one `get`), so a reminder can only name a real bill; its doc id (event + person) makes a second phone's write an update, which only the recipient may do (read state), so each reminder is written once.
- Type `big_bill` (D-087, 2026-12-10: a bill saved at or above the owner's Big bill amount) goes through `cashNoteOk()` too: any member, to an owner or manager only and never to the writer, adds `billId`, `kind` (`purchases` | `retailSales` | `wholesaleSales`), `billNo` and `party` (`date` is the bill's date); the bill `kind/billId` must exist (one `exists`), so a member cannot invent a bill, and the doc id (event + person) lets each bill notify once. `settings/app.bigBill` needs no rule: `appSettingsGuard` already keeps settings/app to the owner, and a manager's `shopSettings` list does not include it. To make room for it, `validNotificationCreate` reads its required fields directly (`d.read`, `d.eventKey`, `d.type`, …) instead of `d.get(…, null)`: a missing field is an error, which refuses the write as before.
- Type `due_change` (D-115, 2026-12-16: a due changed by someone else) goes through `cashNoteOk()` too: any approved person, to an owner or manager only (the app sends owners) and never to the writer, adds `action`, `party`, `left`, `before`, `method`, `count`, `kind` (`purchases` | `retailSales` | `wholesaleSales`), `billId` and `billNo` to `date` and `amount`; `action` must be a string (its text falls back when unknown). No `get` beyond the recipient's profile, so it costs nothing extra.
- Room for the other-money history (D-103, 2026-12-11; 125,951 → 125,751 bytes with it): required fields that are compared with the caller or the server time (`d.by == request.auth.uid`, `d.at == request.time`, …) and a few literal checks next to them are read directly (`d.f`) instead of `d.get('f', null)`, and `d.get('f', null) is T` became `d.f is T` (where the same line reads `d.f` anyway, and in a few other required-field checks). Only in positive `&&` chains (never under `!` or a `?:` condition): a missing field now errors instead of comparing false, and both refuse the write.
- Section notes moved out of the rules file (2026-12-08, room for `bills_due`): `businessCollections()` is the shared business data list that `tools/backup/backup-lib.js` reads; the owner list and first owner are explained under "Owners"; worker pay (#373) and recurring bills (#437) are `wpOk` / `rbOk` and the notes in this section; the shared business collections `match /{collection}/{docId}` serves prod and `dev_` names alike; the explicit prod and `dev_` blocks (edits, devices, …) are spelled out per prefix to keep the compile cheap (above).
- `savedRangesOk()`: Saved period ranges (#140): "a|b;a|b", at most 10 pairs of the app's period presets.
- `users/{uid}.lang` (U-86): the person may set their own app language, `en` or `hi` only (`canUpdateProfile`), so it follows them to any phone.
- `canUpdateProfile()`: Users change only their own name (Settings › account) and their saved period ranges (#140; the list of their phones is deviceLog, #124); never while removed or rejected.
- `workerRoleOk()`: A username + PIN sign-in (U-56) is only ever a Member, and keeps its email.

#### phones per person (#124): deviceLog/{uid}.devices, "deviceId:YYYYMMDD"

- `deviceEntryOk()`: Written only by that person (an approved shop user), read by them and the owner, never by managers. Entries are checked one by one (at most 10); the day may not be after tomorrow (UTC) since the phone writes its IST day.

#### audit logs (#55) and telemetry (#122): append-only

- `validAuditEntry()`: The caller's own uid; `serverTime` (FieldValue.serverTimestamp) is the trusted time. `timestamp` (client clock, used for ordering) may not be in the future and only lags when the entry was queued offline (up to 3 days); entries without serverTime (older apps) must be within 10 minutes.
- `isExpiredAuditEntry()`: Owner cleanup (audit.js cleanupOldLogs): only entries older than 90 days.
- `telemetryHideOnly()`: The owner hides a report (#116): only these fields, by the caller, at the server time.
- `validTelemetryEntry()`: One document per sync of a grouped error (telemetry.js syncToFirestore).
- `rentProfile()`: RENTALS (#170): rent_* collections (dev_rent_* in development), roles per business (#149). The shop owner owns every business; anyone else needs users/{uid}.rentRole = 'manager' | 'member' (set by the owner). A shop role alone gives no rentals access, and a rentals role alone (shop role 'none') gives no shop access. See docs/rentals-design.md.
- `rentRoleIn()`: 'owner' | 'manager' | 'member' | '' (no access). The profile is read once (rules have an expression budget per request).
- `rentRoleOf(p, u)` (D-086): the person's own `rentRole` ('manager' | 'member'); `rentRole: null` is Rentals off; with no `rentRole` field at all, the role's default `roleAccess.<role>.rentals` (manager → 'manager', member → 'member'), one settings/app read only for such a person.
- `shopOn(c)` (D-086): Aadhat on for the caller: their own `aadhat` (bool) else `roleAccess.<role>.aadhat` (default on); the owner always; settings stays readable (version check, Roles & access). Declared inside the business `match` (with `validDraftCreate`, `validNotificationCreate`): the Rules API refuses to compile a ruleset with too many functions at database level. Checked on the business `get`, `list` and `create` only: on every update of a batch (payments over many bills) it pushed requests past the 1000-expression limit, and someone without Aadhat reads no bill to update.
- `crewOn(u)` (D-086): the owner, or an approved role with `roleAccess.<role>.crew == true` (default off). It opens workers/{id} read, create and update (delete stays the owner's) and lets a Salaries expense carry `workerId` (the role's Expenses switch still applies); voiding a salary expense stays the owner's. `shopOn` puts the owner first, so an owner promoted from a person with Aadhat off keeps shop data.
- `rentUser()` (was `canWriteRent()`): Owner decision (2026-10-25): anyone with a rentals role records payments and keeps the records up to date. Deletes and Access stay owner-only; correcting a charge's amount stays owner/manager.
- `nextMonth()`: The month after 'YYYY-MM'.
- `rentThisMonth()`: This month in India (IST = UTC+5:30), as 'YYYY-MM'.
- `rentWriterOk()`: Every rentals write names its writer (audit: who recorded what).
- `rentCreationKept()`: Who/when created a record never changes.
- `validRentDoc()`: Shape of properties, units, tenants and leases.
- in `validRentDoc()`: firstRent <= rent only when the lease is created; afterwards firstRent is fixed and the rent may go down (rentLeaseUpdateOk keeps firstRent unchanged).
- `rentMobile()`: 10-digit Indian mobile (WhatsApp reminders), stored without +91.
- `rentUnitExtrasOk()`: Unit type (flat / commercial / office / godown / other), optional size (sq ft) and floor. Units saved before types existed have no type (shown as flats until set).
- `rentLeaseCreateOk()`: New leases start active, with no charges and no tenant link (except one carried over on a change of unit), and take their unit in the same write. The lease's property is its unit's, and its tenant exists. Non-owners can't back-date the start more than 2 days (IST; the app's default edit window, fixed here because Roles & access days would cost reads past this write's limit). A member's pro-rated first month is the computed one (RENT-11).
- in `rentLeaseCreateOk()`: No charges yet, or the first month's charge written in the same batch (move-in).
- in `rentLeaseCreateOk()`: A change of unit's first month is charged after (its opening advance, RENT-16, comes from the old lease).
- `rentUnitChangeOk()`: Change of unit (rent-unit.js): the same tenant's active lease (fromLeaseId) ends in this write on another unit, pointing here (movedTo), with the move month, or the month before when the move is on the 1st (that month isn't charged twice). Its tenant link moves here: only that lease's token, which it gives up in the same write.
- `rentMovedOk()`: The old lease of a change of unit points at the new lease created in the same write.
- `rentDaysAgo()`: 'YYYY-MM-DD' n days ago in India (IST).
- `rentLeaseUpdateOk()`: Lease changes (review of #10, High): - an ended lease is final: status, endMonth and chargedThrough never change again; - an active lease stays active with endMonth null, and chargedThrough moves forward exactly one month per write, to a month whose charge exists after the write and that isn't after this month (IST); - active -> ended only in the move-out write: endMonth (start..this month) = chargedThrough, its charge exists, the unit is freed in the same write. Ending before the last charged month deletes the later unpaid months and is owner/manager only, or one month back on a change of unit (movedTo; a move on the 1st within the members' 2-day start window).
- `rentAgreementOk()`: Agreement terms (#157 phase 3): the month the agreement ends (not before the start) and the notice period in months; set or changed only by the owner or a rentals manager, on a full lease edit (the app never writes them at move-in, and a new lease may not carry them: rentLeaseCreateOk).
- `rentLeaseStateOk()`: Only the lease's state changed (charging, move-out, change of unit, link): the other fields are as stored, so only these are checked (expression budget).
- `rentUnitLeaseOk()`: A unit's lease link changes only with the lease: set by a new active lease for this unit, cleared when that lease ends in the same write.
- `rentUnitMeterOk()`: lastReading / meterRate move only with a meter write on a charge of this unit (meterCharge points at it); owner/manager may also set the rate alone.
- `validRentChargeCreate()`: rent_charges/{leaseId}_{YYYY-MM}: created only in the write that moves its active lease's chargedThrough to exactly this month; amount = the lease's rent; nothing paid, no electricity yet.
- `rentAdvSrc()`: RENT-16: the month whose advance opens this one: the lease's month before (its chargedThrough before this write), or for the first month after a change of unit the old lease's last month.
- `rentChargeOpeningOk()`: A new month starts unpaid, or (advance `a` carried) paid min(a, amount) by one 'advance' payment of the writer, the rest carried on, and the month before's advance cleared in this write.
- `rentMonthRent()`: The rent of a month: a pro-rated first month (firstRent, set at move-in) or the lease rent (RENT-11).
- `rentPayAt()`: Σ amount of up to 12 payment entries (rules have no loops; a charge holds at most 12).
- `rentNewEntryOk()`: One new payment entry by the caller (amount > 0, known mode), at most 12 per charge. An entry with a receipt number (rno) needs its receipt rent_receipts/{charge}_{i} with that number created in the same write (validRentReceiptCreate).
- `rentPaymentOk()`: A payment (rent-store.js recordPayment): paid grows by exactly the new entry and never above the amount due.
- `rentPayAdvOk()`: RENT-16: more than is due, only on the active lease's latest month and only once the month is paid off: the payment's adv (> 0) is added to the month's advance, carried to the next month (rentChargeOpeningOk). Otherwise the month's advance is unchanged.
- `rentAdvOutOk()`: RENT-16: a month's advance goes to 0 only (a) in the write that creates the next month paid by it (that month's paid + advance = this advance), or (b) the lease has ended: moved out, the tenant's deposit ledger gains it in this write ('received', mode 'advance'); or changed unit, it opens the new lease's first month, created in this write.
- `rentAdvEndedOk()`: An ended lease's advance: after a change of unit it opens the new lease's first month (created in this write); after a move-out it goes into the tenant's deposit ledger.
- `rentMeterOk()`: Electricity from a sub-meter (rent-store.js recordMeter): units = current − previous, amount = units × rate rounded to the rupee (#129; within half a rupee + a paisa for floating point, like the pro-rated rents, so the paise amount older app versions write is accepted too), charge = rent + electricity (rent unchanged). Previous = the reading already on this charge, else the unit's last reading; rate = the unit's rate unless owner/manager; replacing a saved reading is owner/manager only; the unit stores the new reading in the same write.
- `rentChargeEditOk()`: Owner/manager corrections (e.g. a waived month): same lease, month and creation; payments unchanged or one new own entry; paid = Σ entries ≤ amount.
- `rentChargeUpdateOk()`: A payment, a receipt number on a payment, a meter reading, a change of unit or an advance moving out/back; the owner or a manager may also edit the payments or void one.
- `rentChargeMoveOk()`: Change of unit, pro-rated (RENT-13): in the write that ends the lease with a move (movedTo), its last month's rent goes down to the old unit's days; the amount follows (rent + electricity), never below what is paid. Members: the computed value, or (more paid than that) closed at what is paid; owner/manager: any lower amount (they correct charges anyway).
- `rentFirstRentOk()`: RENT-11: rent × days from the start date to the month's end ÷ days in that month, rounded.
- `rentMoveRentOk()`: RENT-13: rent × (days in the old unit: from the 1st, or the lease's start day when that month was pro-rated, to the day before the move) ÷ (days that charge covers), rounded to the rupee (either way on a .5). capped: closed at what is paid (more than the share): any rent from the share up.
- `rentIstYear()`: This year in India (IST = UTC+5:30): receipt numbers follow the server's clock.
- `rentChargeRnoOk()`: Receipt issued later (rent-store.js issueReceipt): entry i gains its rno and nothing else changes; i comes from this year's receipt counter, which must point at rent_receipts/{charge}_{i} created in the same write with that number.
- `rentChargeVoidOk()`: Cancelling a receipt (rent-store.js voidReceipt), owner/manager: the charge lists that payment's index in `voided` (so the tenant link drops its number) in the same write that marks rent_receipts/{charge}_{i} void.

#### Rent receipts (RENT-12): plain, non-GST, one per payment

- `rentReceiptFields()`: rent_receipts/{chargeId}_{i} is created in the payment write that adds entry i (with rno = its number) to the charge, or later for an entry i without one (rentChargeRnoOk), and moves this IST year's counter rent_counters/receipts_{YYYY} on by exactly one; the number is that counter value, so numbers are unique and gap-free per year. The header (business name, address) is not stored: the app shows it from Settings. Never edited, except cancel (void) by owner/manager.
- `rentReceiptSeqOk()`: The counter moves from seq − 1 (or nothing, for the year's first receipt) to seq, pointing at this receipt.
- `rentByNameOk()`: "Received by" is the caller's profile name (users/{uid}.name, cut to 80; the app says 'User' when it is empty).
- `rentBalanceOk()`: Balance due = the charge's after this write (a receipt issued later shows it as then).
- `rentReceiptWithPayment()`: With the payment: entry pi is new and the caller's.
- `rentReceiptLater()`: Later: entry pi existed without a number (its writer, or an owner/manager: see the match).
- `rentReceiptMatches()`: The receipt shows payment entry e and its charge exactly; createdAt is the server's time.
- `rentReceiptVoidOk()`: Cancel: void once, by owner/manager, nothing else changes; the charge marks it in the same write.
- `rentChargeDeleteOk()`: Move-out removes unpaid months after the last month, only inside the move-out write (lease active before, ended after); owner/manager, or the one month after on a change of unit (rentLeaseUpdateOk checks movedTo).
- `rentAdvBackOk()`: RENT-16: the one month right after the new last month, paid only from the advance (or just carrying it), may go when the lease ends before it: paid + its advance go back to the last month's advance.
- `rentAdvBackInOk()`: RENT-16, the other side: the last month's advance grows only by that month, deleted in this write, as the lease ends with this month.
- `rentUnitCreateLeaseOk()`: The caller's rentals role is read once per rule (rules have an expression budget). A new unit is vacant, or occupied by a lease created in the same batch (Add unit with its tenant). An opening meter reading is allowed.
- in `rentUpdateAs()`: RENT-16, only the advance changes (gated here: the expression budget of a correction).
- `validRentPublic()`: Tenant rent-history link (follow-up to #170): rent_public/{token} is a read-only snapshot anyone holding the exact token may get (no list). Written only by rentals roles while the lease points at this token (same write as the lease change, via getAfter); removed when the link is turned off/replaced.
- in `validRentPublic()`: lid is fixed, except when the link moves with a change of unit (to the lease made from the old one).
- `rentAuditOk()`: Audit entries for rentals actions from users with a rentals role (a rentals-only helper isn't approved for the shop).
- `validRentSettings()`: Settings › Rentals: defaults for NEW leases (rent_settings/default only). Rentals roles read; owner/manager write; the owner deletes.

#### Security deposit ledger (#157, RENT-14): rent_deposits/{tenantId}

- `rentDepAt()`: {tenantId, tenantName, held, entries[≤ 24]}; held = Σ received − Σ adjusted − Σ refunded, never below 0. Any rentals role appends one own entry; only the owner rewrites (edits / removes) entries, with held still their sum. An adjustment pays a month of this tenant in the same write: the charge gains a 'deposit' payment of the same amount (rentDepPaysOk checks the other side).
- `rentDepNewOk()`: The new entry (index n), held moved by it; an adjustment is this tenant's charge gaining a 'deposit' payment of the same amount in this write.

#### Property expenses (#157, RENT-17): rent_expenses/{id}

- `validRentExpense()`: Paid for a property (or one of its units): repairs, tax, maintenance, insurance, broker, other. Any rentals role adds one signed with its uid; only the owner edits or deletes. Never Aadhat cash.
- `rentDepPaysOk()`: The 'deposit' payment of charge `chargeId`: the tenant's ledger gains its adjustment in this write.
- `match /{collection}/{docId}`: PRODUCTION COLLECTIONS Business collections (production and dev_ mirrors) live under one wildcard match. Reads: see canReadRecord (own notifications/drafts/auto-save, shared drafts, settings/app only, withdrawals by role access).
Stock records need an up-to-date app (clientVersion >= 3) on create/update.
Bills: full edits by owner/manager/creator; anyone else approved may only record payment/due bookkeeping. Only an owner may change userId. Cash, expenses, stock adjustments, items, counters: see canUpdateRecord. Auto-saves and drafts: their own user only (a shared draft may be marked taken); notifications: the recipient marks them read.
Bills: only an owner deletes them, and only once voided (#75, OD-14: everyone else voids). Cash sessions, items, counters, item frequency and settings: owner only. Expenses: owner/manager, or the creator within 24 hours. Withdrawals/stock adjustments: owner/manager. Auto-saves, drafts, notifications: their own user, or the owner (Clear Data); drafts also a manager.
- `match /purchases/{billId}/edits/{editId}`: Bill edit records (#121, validEditCreate): approved users read them (opened from the bill details); created only with the bill update that raises its editCount; never changed; the owner deletes them only once their bill is gone (delete for good, Clear Data).
- `match /stockCheckpoints/{docId}`: State/lease writes: owner or manager only; anyone approved may mark it stale. legacyScan (backfill completion state): owner/manager only, so staff can't switch the backfill off; staff devices still backfill and ignore the denied state write. No other doc ids.
- `validAnomaly()`: --- anomalies (#187 / #40): found by the daily scan on owner/manager devices; only owner/manager may read them or mark them OK/fixed (#84 is still open, so other users see nothing). Only an owner may delete.

#### Manual reminders on Today (#86)

- `remIstDay()`: reminders/{id}: { title (1-120), dueDate 'YYYY-MM-DD' (India), party?, repeat? ('daily' | 'weekly' | 'monthly'), repeatDay? (monthly: 1-31), status, createdBy, createdByName?, createdAt, updatedBy/updatedByName/updatedAt, doneBy/doneByName/doneAt/nextId or cancelledBy/cancelledByName/cancelledAt, repeatOf? }. Shop-wide: every approved user reads them (Today) and may mark an open one done, for everyone. Owners and managers create them (due today or later, at most ~2 years ahead, yesterday allowed for a phone clock near midnight), edit and cancel open ones. Marking a repeating one done creates its next copy in the same batch (anyone who may mark it done): same title, party and repeat, a later date in the create range, linked both ways (nextId / repeatOf); a repeating one is never marked done without it (stop one with a change to "once" or Cancel). Done and cancelled are final. Only the owner deletes. In-app only (#58).
- `reminderNextDateOk()`: REM-6 bound: the next copy is due at most one period (+1 day of slack) after the later of its reminder's due date and today (India); a monthly period counts as 31 days.
- `validReminderNext()`: The next copy of a repeating reminder, created in the batch that marks it done.
- `reminderEditOk()`: Owner / manager edit an open reminder: title, date (a changed one in the create range), party, repeat.

#### Worker pay (#373): workers/{id}

Who: the owner, and roles with Crew on in Roles & access (`crewOn`, D-086).


- `wpOk()`: { name (1-60), startMonth 'YYYY-MM', active, pays [1-24 steps {from 'YYYY-MM', amount int 0 … 1 crore}; the first from = startMonth], entries [≤ 3,000], linked? (map entry id → expense id, the owner's "Add to Money figures" for an older entry), updatedAt = server time }. Owner only: read, create, update, delete (prod and `dev_`). Created with no entries. An update keeps the entries, adds exactly one at the end with every earlier one unchanged (the app's arrayUnion; two phones never overwrite each other), or removes exactly one (the rest unchanged: every remaining entry was already there and none is doubled, `hasAll` + `toSet().size()`). The first and the newest pay step and the newest entry are shape-checked (the rules cannot loop; the others were checked when they were added).
- `wpEntryOk()`: { id (1-40), month 'YYYY-MM' (the month's pay it counts towards), date 'YYYY-MM-DD', amount int 1 … 1 crore, kind 'pay' | 'advance', mode 'cash' | 'online', note? (≤ 120), expenseId? (the expense that counts it in Money, WP-12) }.
- Salary expenses (`expenses` with `workerId`, WP-12): only the owner creates one (anyone else's expense with `workerId` is refused) and only the owner voids one (`expenseVoidOk`), since voiding it takes the entry off the owner-only worker document in the same transaction.
- `keptEntriesOk()`: shared by worker pay and recurring bills: entries [≤ 3,000]; created with none; an update keeps them, adds exactly one at the end with every earlier one unchanged (arrayUnion), or removes exactly one (`hasAll` + `toSet().size()`); updatedAt = server time.

#### Recurring bills (#437): recurringBills/{id}

- `rbOk()`: { name (1-60), cadence int 1 | 2 | 3 | 6 | 12 (months between bills), dueDay int 0-28 (0 = the month's last day, 2026-12-08), startMonth 'YYYY-MM', expected int 0 … 1 crore (0 = no usual amount), active, endMonth? '' or 'YYYY-MM' (last bill when stopped), note? (≤ 120, a note or account / consumer number), entries, linked? (map payment id → expense id, written by the owner's "Add to Money" for a payment recorded before payments made expenses), updatedAt = server time }. Who (prod and `dev_`), `rbOn()`: the owner, and managers and members whose Roles & access switch `recurringBills` is on (on by default) read; only the owner deletes; the owner and managers create items and edit them (`rbUpdOk()`: any change keeping the entries, or one new bill amount). cadence and startMonth cannot change once there are entries (the periods of every entry would move). Entries as `keptEntriesOk()`: a bill amount is an entry too, so it is append-only like a payment (a correction is a newer bill entry for the same period; the newest counts). The first and the newest entry are shape-checked (the rules cannot loop; the others were checked when they were added). The app removes only payments; the rules allow removing any one entry, exactly as stored.
- `rbEntryOk()`: { id (1-40), kind 'bill' | 'pay', period 'YYYY-MM' (the bill it is for), date 'YYYY-MM-DD', amount int ≤ 1 crore (a bill ≥ 0, a payment ≥ 1), mode 'cash' | 'online' (payments only; a bill has none), note? (≤ 120), expenseId? (the expense that counts the payment in Money) }.
- `rbExpOk()`: a payment by anyone but the owner is added or removed only with its expense, in the same batch: added, `expenses/{expenseId}` (after the batch) carries `recurringBillId` = the item and `recurringPayId` = the payment, the same amount and `paymentMode`; cash dated before today (India) only when that expense already existed (`noBackdatedCash`, as bills); removed, the expense is voided in the same batch. Nothing else on the item changes.
- `rbPayOk()` (expenses create / update): an expense saved with `recurringBillId` by anyone but the owner, or such a link added to an existing expense (only those two fields, never re-linked), needs the item's newest entry (after the batch) to be that payment (`recurringPayId`) with `expenseId` = this expense. Voiding a linked expense removes its payment in the same transaction (the app, `voidExpense`).
- Notes moved out of the rules file: the shared business block dispatches create and update on the collection in the `allow` expression rather than in a helper (every helper layer is re-walked by the compiler); the explicit prod and `dev_` blocks exist because a wildcard block is evaluated for every write and counts towards the 1000-expression limit per document.

#### rate trends (#65): per-item-year rate stats + backfill status

- `validRateStats()`: rateStats/{itemId}_{YYYY} holds weekly (weeks: {'wYYYY-MM-DD': bucket}) and monthly (months: {'mYYYY-MM': bucket}) buckets of one item and year; rateStats/_meta is the backfill status. Owner/manager only. Bucket maps are size-capped (rules can't check every bucket; the app writes them).

#### month snapshots (redesign §7.6): monthStats/{YYYY-MM}

- `validMonthStats()`: One doc per calendar month with that month's Money figures, per-item and top-party totals, so Money / Insights compare with last year without reading old bills. Built and rolled by owner/manager devices; read by them.
- in `validMonthStats()`: Month figures include expenses: built only by an app that knows voided expenses (#99)
- `monthStaleMarkOnly()`: Saving, editing or deleting a bill, expense or withdrawal dated in an earlier month marks that month stale (firestore-service.js noteMonthWrite, a merge write): any approved user, only `stale: true` and its time; a month without a snapshot gets a stub { month, stale, staleAt }.

#### Test in Production (#217)

- `validTipHealth()`: tipHealth/{deviceId}_{YYYYMMDD}: daily per-device counters, written with set+merge and FieldValue.increment. Any approved user may create/update only their own device docs (uid, deviceId and day can't change); the per-version map is capped. tipFailures/{deviceId}_{YYYYMMDD}_{1..20}: create-only samples, so at most 20 per device per day. Owner/manager read.
- `match /users/{userId}/preferences/{prefId}`: Never used by the app (#64): readable by its user, written by nobody.
- `match /auditLogs/{logId}`: Audit logs - approved users append entries as themselves; only owners read, and only owners delete entries older than 90 days (retention cleanup).
- `match /telemetry/{docId}`: Telemetry - append-only error reports; only owners read them, and hide them (Diagnostics, #116: hidden, never deleted by the app; delete stays for repairs).
- `match /rent_public/{token}`: Tenant rent-history link: anyone with the exact token reads one doc; nobody lists.
- `match /rent_properties/{docId}`: Rentals (#170): helpers above. Deletes: owner, or move-out removing unpaid later months.
- `match /rent_receipts/{rid}`: Rent receipts and their yearly counters (helpers above): rentals roles read; created with a payment, or later for a payment without one (its writer or owner/manager); never edited except cancel (owner/manager); never deleted.
- `match /dev_users/{userId}`: DEVELOPMENT ENVIRONMENT COLLECTIONS (dev_ prefix) Same rules as production, with dev_users as the profile source.
