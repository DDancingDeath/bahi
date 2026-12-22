---
name: change-check
description: 'Bahi: map the files a change touches to the follow-ups AGENTS.md and CI require (docs en + hi, DECISIONS, i18n, help index, calculations.md IDs, pinned tests, rules budget, cache bump, APK-trigger paths) and list the Jest / E2E / rules suites to run. Use before opening or updating a PR.'
disable-model-invocation: true
---

# Change check (Bahi)

Reports what a change still owes; it fixes nothing by itself. Every row comes from
[AGENTS.md](../../../AGENTS.md) (sections 4, 5 and 7) or `.github/workflows/`. Never commit, push, merge,
tag, deploy or raise a baseline from this skill.

## 1. List the changed files

`git diff --name-only origin/main...HEAD` plus `git status --short` (uncommitted files count too;
`scripts/check-cache-bump.js` only sees commits).

## 2. Map each path to its follow-ups

| Changed | Owes |
|---|---|
| any shipped file under `www/` | the three-part cache bump: every `?v=<YYYYMMDDx>` in `www/index.html`, `BUILD_ID` in `www/js/main.js`, `CACHE_NAME` `happa-vN` in `www/service-worker.js`. Take the next free values from the latest `main` when merging; check with `node scripts/check-cache-bump.js origin/main` |
| a new `www/` file | listed in `STATIC_ASSETS` or `LAZY_ASSETS` (`npm run check:sw`) |
| `www/css/**` | `npm run build:css` and commit `www/css/app.css`; tokens only (`docs/design-system.md`) |
| user-facing text | keys in both `www/js/i18n/en.js` and `hi.js`, words from `docs/glossary.md`. Hindi weight unit is "kg" (`hindi-kg-unit.test.js`); "member" / सदस्य, never staff (`no-staff-wording.test.js`, `i18n-catalogue.test.js`); one language per string (`single-language-guard.test.js`) |
| what a page shows or does | `docs/pages/<page>.md` **and** `<page>.hi.md` (same spec IDs; `tests/ci/owner-guide.test.js` treats every capitalised ID in brackets as a `docs/calculations.md` ID, so a D-number there fails), plus the matching `B-*` entries in `docs/behavior/` |
| any `docs/**/*.md` | `node scripts/build-help-index.js`, commit `www/js/data/help-index.json` (`tests/ci/help-index.test.js`); relative links must exist (`tests/ci/docs-links.test.js`) |
| a decision the owner made | an entry and Index row in `docs/project/DECISIONS.md` with the next free `D-NNN` (re-check `main` before merging: parallel PRs take numbers); skill `.github/skills/decision-record` |
| a number on screen or its maths | its ID in `docs/calculations.md` (MONEY-ROUND, MONEY-TEXT, BF-*, C*, M*, S*, T*…), its oracle in `tests/oracle/`, `www/js/utils/metric-registry.js` |
| bill forms, Today, cash, stock pages, rentals, repositories | the pinned characterisation tests in `www/js/__tests__/`: `bill-forms-`, `today-`, `cash-`, `pages-`, `rent-`, `repositories-characterisation.test.js` (fixtures in `tests/fixtures/calculations/`, `tests/fixtures/repositories-calls.json`); a changed pin needs its reason in the PR |
| `firestore.rules` | cases in `rules-tests/test.js`, `npm run test:rules`, `npm run check:rules-size` (budget in `scripts/check-rules-size.js`); notes in `docs/security.md` |
| logic in `www/js/**` | architecture ratchet `www/js/__tests__/architecture-guard.test.js`: lower `tests/architecture-baseline.json` when a count drops, never raise it |

**APK-trigger paths** (`.github/workflows/android-release.yml`): `android/**`, `capacitor.config.json`,
`package.json`, `package-lock.json`, `www/changelog.json`, `www/js/version.js`, `scripts/release.js`,
`scripts/release-notes.js`, `scripts/happa-config.js`, `happa.config.json`, `config/targets/**`,
`tests/fixtures/google-services.dummy.json` and the workflow itself. Flag any of them: on `main` they
build an APK, so they belong in a release PR only.

## 3. Suites to run

- Always: `npm run lint` (0 errors), `npm run typecheck`, `npm run check:review`, `npm run check:sw`,
  `npm run check:release`, `npm run check:html-escape`, `npx jest` (touched suites first).
- Rules changed: `npm run test:rules` (Java and the Firestore emulator).
- App changed (`www/**`, `firestore.rules`, `firebase.json`, `tests/e2e/**`; full list in AGENTS.md "CI"):
  `npm run test:e2e`, or the specs of the touched pages; `tests/e2e/tabs-smoke.spec.js` for read budgets
  and language leftovers; `themes.spec.js` and `a11y-contrast.spec.js` for CSS.
- `www/**`, rules, `tools/migrate/**` and the other paths in `.github/workflows/migration-e2e.yml`: `npm run test:migration-e2e`.

Report a checklist: done, missing (with the file to change), not applicable.
