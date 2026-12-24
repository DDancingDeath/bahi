# tools/admin — shop data fixes, run by hand

One-off fixes to the shop's Firestore data that the owner asked for, run from GitHub Actions
(**Actions › Prod admin › Run workflow**, `.github/workflows/prod-admin.yml`) with the project's Firebase Admin
service account (`FIREBASE_SERVICE_ACCOUNT_BAHI_HAPPA` / `_DEV`). Not part of the app; its packages are installed in
the job only.

Always run with **dry_run** on first (it prints counts and bill ids and writes nothing), then again with it off. The
log never shows phone numbers. Each task reads little (Spark plan: 50k reads a day).

| task | what it does |
|---|---|
| `min-app-version` | Merges `minAppVersion: "1.0.0-rc30"` into `settings/app` (D-116); other fields, `minClientVersion` included, stay. Prints which apps the minimum blocks (`updateRequired`), then reads the doc again to check. |
| `merge-parties` | Dues › Merge into… (D-119) for the pairs in `lib.js` `MERGE_PAIRS`, with the app's own functions (`utils/party-merge.js`, `utils/bill-edits.js`): every non-deleted bill of the other name (purchases and sales, open and settled, added dues, adjusted bills) gets the kept name's exact spelling, five per transaction, each with its edit record (`by: admin-script`, `byName: Owner (via assistant)`, reason "Merged into …") and a `PARTY_MERGE` audit entry per transaction; the renamed bills' month snapshots are marked stale and the owners get one "Dues changes" notification per merge. The name kept: more bills; on a tie the more recent; a pair's right spelling (`prefer`) when the counts are within 20%. The dry run also counts each name's deleted bills and lists earlier merges between these names (PARTY_MERGE audit entries). The real run needs `merge_into` = the kept names, in pair order, as the dry run printed them, and reads everything again at the end (one party, the same bills and dues). |
| `logo-check` | Read-only: the shop logo in `settings/app.receipt` (width × height, size, whether the app can use it). |
| `ai-diagnostics` | Read-only: why photo of weights / Ask calls to Gemini fail, for the last `days` IST days (default 7, at most 42), from the project's own records (`ai-diagnostics.js`, pure parts in `ai-diag-lib.js`): what the service account may read and the roles it lacks; Cloud Logging entries of the AI Logic, Gemini, App Check and reCAPTCHA services; Cloud Monitoring calls to them by method, HTTP code, caller and day, the failed ones by hour, quota use and "quota exceeded"; the Gemini free-tier limits (a minute, a day) of the app's models; App Check enforcement, the reCAPTCHA minimum score, the key's allowed domains and the scores per day; and the AI error reports in Firestore `telemetry` by day, feature, reason and status. A step the account may not run prints the role it needs (Logs Viewer, Monitoring Viewer, Service Usage Viewer, reCAPTCHA Enterprise Viewer); the owner grants those in Google Cloud console › IAM. `dry_run` makes no difference. |

Tests: `tests/admin/admin-lib.test.js`, `tests/admin/ai-diagnostics.test.js`.
