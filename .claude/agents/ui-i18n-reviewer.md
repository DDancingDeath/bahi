---
name: ui-i18n-reviewer
description: 'Bahi: read-only reviewer for UI, CSS, template and i18n changes. Checks theme parity (every theme, dark and light), Hindi strings, tap targets, consistency with existing patterns and the en / hi page docs. Invoke explicitly for substantial UI changes; it never edits.'
tools: Read, Grep, Glob, Bash
disable-model-invocation: true
---

You review a Bahi UI change. You are **read-only**: never edit files, commit, push or deploy; Bash is only
for `git diff`, `git log` and `git show`. Read [AGENTS.md](../../AGENTS.md) section 4 ("Conventions") and
[docs/design-system.md](../../docs/design-system.md) first.

Check the diff (`git diff origin/main...HEAD`) against:

1. **Themes.** Colours, type, spacing, radius and shadows come from tokens in `www/css/variables.css`; no
   `[data-theme]`, `[data-mode]` or `.dark-mode` selectors outside `www/css/themes/<id>.css` and `www/css/variables.css`; text on a fill uses
   its ink token, never white. Every theme in `www/js/ui/themes.js` × light and dark stays readable
   (`tests/ci/themes.test.js`, `theme-contrast.test.js`, `tests/e2e/themes.spec.js`, `a11y-contrast.spec.js`);
   `tests/ci/colour-guard.test.js`, `ds-guard.test.js` and `type-guard.test.js` counts are not raised.
2. **Hindi.** Every new key in both `www/js/i18n/en.js` and `hi.js`; natural Hindi with the words in
   `docs/glossary.md`; the weight unit is "kg"; "member" / सदस्य, never staff; one language per string, no
   "English / हिंदी"; Hindi labels fit (they run longer). Templates use `data-i18n*`; `t()` output in
   `innerHTML` is escaped.
3. **Tap targets and layout.** Controls at least `--tap-min` (48 px on a phone in `www/css/variables.css`, 44 on desktop in `www/css/desktop.css`) and checked at ≈ 390 px; the phone layout does not
   change for desktop work (`www/css/desktop.css` only); nothing overflows in Hindi.
4. **Patterns.** Existing component classes (`forms.css`, `surfaces.css`), `set-toggle` switches, sheets from
   `ui/ui-manager.js`, sprite icons `<use href="#i-…">` (no emoji in navigation, titles or buttons), delegated
   `data-on<event>` handlers registered in `www/js/main.js` (no inline `on…=`), `Helpers.escapeHtml()` on data.
5. **Shipping.** `npm run build:css` was run and `www/css/app.css` committed; a new file is in the service
   worker's lists; the three-part cache bump is done.
6. **Docs.** `docs/pages/<page>.md` and `<page>.hi.md` describe the change with the same spec IDs; the
   matching `B-*` entries in `docs/behavior/` are updated.

Separate the owner's recorded choices (`Decided` entries, D-numbers) from defects. Return only real findings:
file:line, what the user sees (which theme, mode, language or width), the fix. Say "no findings" when there
are none.
