---
name: regression-case
description: 'Bahi: turn a bug report into one focused failing test first (Jest unit / oracle, rules test or Playwright E2E), using the repo''s layout and helpers, before any fix. Use when starting on a [Bug] issue or a reported wrong number.'
disable-model-invocation: true
---

# Regression case (Bahi)

Write the test **before** the fix and see it fail for the reported reason (AGENTS.md section 5,
"I want to fix a bug"). Synthetic data only: real shop data never goes into the repo, CI, an issue or a PR.

## 1. Pin the report

Issue number, steps, what was expected and what showed. Check the issue body's "Additional findings" and
that the problem still exists on `main`. If the behavior matches a `Decided` entry in `docs/behavior/`,
it is a question for the owner, not a bug.

## 2. Pick the smallest layer that shows it

| The bug is in | Test goes in | Helpers |
|---|---|---|
| a pure calculation (`www/js/utils/**`, `utils/calc/*.js`) | `www/js/__tests__/<area>.test.js` | call the function directly; cite its `docs/calculations.md` ID |
| a number on a screen | `tests/oracle/<area>.test.js` | `tests/oracle/oracle.js`; a known-wrong figure goes in `BUGS` in `tests/oracle/screens.test.js` or `test.skip` with `// BUG: see #N` |
| totals over long histories | `tests/property/` | `tests/fixtures/generator.js` (fast-check, fixed seed) |
| a real-data shape | `tests/fixtures/calculations/` + `tests/oracle/real-shapes.test.js` | anonymise; give it a cause in `tools/audit/causes.js` |
| reads, writes, transactions, offline | `www/js/__tests__/` | `__mocks__/fake-firestore.js` (`createFakeFirestore`) |
| who may write what | `rules-tests/test.js` | run `npm run test:rules` |
| a page, flow, language or theme | `tests/e2e/<page>.spec.js` | `support/app.js` (`test`, `login`, `showTab`, `expectToast`), `support/emulator.js` (`listDocs`, `deleteAll`), `support/seed.js` |

## 3. Time and day

Anything about "today", dues age or midnight: use `tests/e2e/support/clock.js`:
`test.use({ timezoneId: SHOP_TZ })`, one `shopNow()` for the seed, `pinShopClock(page, now)` before
`login`. Replay with `E2E_NOW=2026-12-20T18:40:00Z` (just after IST midnight). In Jest, use
`utils/dates.js` (`todayLocalISO`, `parseAnyBillDate`), never `new Date('YYYY-MM-DD')`.

## 4. Cover the usual edges

Voided and SAMPLE bills (`isActiveBill`, `countsInFigures`), OPENING / added dues, a retry of the same
save (the client id stays), offline then online, paise on old records (MONEY-ROUND), Hindi and English.

## 5. Name and prove it

Name the test after the behavior, with the issue: `test('… (#N)')`. Run only it (`npx jest <file> -t "<name>"`
or `npx playwright test <spec> -g "<name>"`) and confirm it fails without the fix and passes with it.
