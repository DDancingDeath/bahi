# Design system ("Bahi")

How the app's look is built: design tokens in layers, the component classes that read them, the
icons, the themes and how to add one, and the rules every UI change follows. The reasoning behind
it is the redesign direction (§3 design system, §4 themes); this page is what the code does now.

| What | Where |
|---|---|
| Tokens (Modern Minimal, the default theme) | `www/css/variables.css` |
| Other themes (tokens only) | `www/css/themes/<id>.css` |
| Theme registry, Appearance | `www/js/ui/themes.js`, `www/js/ui/theme.js` (ThemeManager) |
| Pre-paint theme boot | the inline `#themeBoot` script in `www/index.html` (its hash is in the CSP, `docs/security.md`) |
| Controls (buttons, fields, select, switch, segmented control, tabs, chips, tags) and the global element rules (touch, focus ring, iOS field size) | `www/css/forms.css` |
| Surfaces and feedback (panel, rows, metrics, hero, meter, notice, empty, skeleton, table, scrim, dialog, sheet, toast, tones) | `www/css/surfaces.css` |
| The app dialog and page dialogs (`.app-scrim > .app-dialog`, `.dialog-*`); the saving spinner | `www/css/charts.css`; `www/css/loading.css` |
| Icons | sprite at the top of `www/templates/navigation.html`, CSS in `www/css/icons.css` |
| Cascade order | `www/styles.css` (joined into `www/css/app.css` by `npm run build:css`): tokens and themes, then the component sheets (`icons`, `tables`, `tabs`, `toast`, then `forms`, `surfaces` and `loading` over them), then the app shell (`auth`, `hamburger`, `navigation`), then the pages, and `desktop.css` (≥1024 px layout) last. A page overrides a component in its own context; each component class is styled in one component sheet, not again in a page sheet |

## 1. Token layers

Components read only layers 1 and 2. A theme sets layer 1 and, where it is different, a few
layer-2 tokens. Nothing else changes per theme.

| Layer | What | Tokens | Set by |
|---|---|---|---|
| **1. Semantic** | Colours by meaning, elevation, focus | `--bg`, `--surface`, `--surface-2`, `--surface-3`, `--line`, `--line-strong`, `--line-control` (field, button and chip edges, 3:1), `--ink`, `--ink-2`, `--ink-3`, `--ink-placeholder`, `--scrim`; `--accent`, `--accent-hover`, `--accent-strong`, `--accent-text`, `--accent-soft`, `--accent-line`; `--mode-sale`, `--mode-wholesale`, `--mode-rentals` (+ `-soft`); `--positive`, `--negative`, `--warning`, `--info` (+ `-soft`, `-line`), `--negative-fill`, `--warning-dot`, `--caution-soft`; the **inks** `--on-accent`, `--on-accent-strong`, `--on-mode-sale`, `--on-mode-wholesale`, `--on-caution-soft`; `--e1`…`--e3`, `--highlight`, `--focus`, `--state-hover` | every theme (a light block, and a dark block unless it is always dark) |
| **2. Component** | Shape and type roles (declared beside layer 1, on `:root, [data-theme]`); materials and button inks derived from layer 1 (on `:root, [data-theme], [data-mode]`) | `--r-2xs`, `--r-xs`, `--r-sm`, `--r-control`, `--r-md` (control + 2px), `--r-panel`, `--r-lg` (panel + 2px), `--r-chip`, `--r-sheet`, `--r-full`, `--r-round` (50%), `--rule-style`; `--font-ui`, `--font-display`, `--font-num`, `--font-hero`, `--w-regular`, `--w-strong`, `--w-display`, `--tracking-display`, `--title-style`, `--hero-nums`; `--page-bg`, `--panel-bg`, `--panel-border`, `--panel-shadow`, `--input-bg`, `--input-border`, `--bar-bg`, `--bar-border`, `--nav-icon-bg`, `--nav-on-bg` / `--nav-on-icon` / `--nav-on-ink` (the phone tab bar), `--appbar-bg` / `--appbar-ink` / `--appbar-ink-2`, `--status-bar`, `--btn-primary-image`, `--seg-on-image`, `--seg-on-fill-ink`, `--tab-on-image` (D-106), `--seg-track`, `--seg-on`, `--seg-on-line` / `--seg-on-ink` / `--seg-on-ring` (the chosen segment's 2 px edge and ink), `--focus-ring` (the colour of `--focus`), `--table-rule`, `--btn-primary-bg`, `--btn-primary-ink`, `--btn-primary-shadow`, `--btn-sale-bg`, `--btn-sale-ink`, `--btn-danger-bg`, `--btn-danger-ink`, `--toast-bg`, `--toast-ink`, `--toast-pos/-neg/-warn/-info`, `--preview-apply-line`, `--mode-purchase` | defaults in `variables.css`; a theme overrides only what makes it different |
| **3. Components** | `.btn`, `.field`, `.seg`, `.panel`, `.row`, `.notice` … (§3) | read tokens, never raw colours | base CSS only |

**Not per theme** (on `:root`): the type scale `--fs-caption|sm|body|lead|title|display|hero` (plus `--fs-input`, a fixed 16px for text fields so iOS does not zoom on focus, and `--fs-label`, 14px for floating field labels, the #68 minimum),
`--lh-body`, `--w-label`, spacing `--sp-1…10`, `--gutter`,
`--section-gap`, `--row-h`, `--control-h(-sm)`, `--tap-min` (the least tap size: 48 px on phones, Android's 48 dp; every button, field, tab and segment), `--switch-hit`, motion `--ease`, `--dur-1…3`, layers `--z-*` (below), edge stripes `--stripe` / `--stripe-sm` (`box-shadow: var(--stripe) <colour>`) and the validation rings `--ring-danger` / `--ring-warning`. Layouts are therefore
identical in every theme. Desktop (≥1024 px, `desktop.css`) sets `--control-h` 36, `--tap-min` 44, `--row-h` 44 and the desktop type scale (body 14, lead 16,
title 18, display 26, hero 30). **Reading text is 14 px or more** (`--fs-sm`, U-15); `--fs-caption` (13 px) is only for short labels: dates, tags, tab names. Hindi (`html[lang="hi"]`) raises `--fs-caption` / `--fs-body` and `--lh-body`,
makes `--w-label` 400, and turns off a theme's italic titles and display tracking (`--title-style`, `--tracking-display`); the Android app (`html.platform-android`) uses weight 500.

**Layers (`--z-*`), low to high.** Use a token; a step inside a band is a `calc()` offset of the band's token, so
the stacking order stays exact. `ds-guard` counts any numeric `z-index`.

| Token | Value | Used by |
|---|---|---|
| `--z-base` | 1 | a control drawn over its label |
| `--z-raised` | 2 | desktop Billing summary's sticky totals and actions |
| `--z-sticky` (`--z-menu`) | 5 | sticky page heads (Insights), the bill-check notice, a page's pop-up menu |
| `--z-popover` | 30 | the party name suggestions |
| `--z-nav` | 900 | desktop sidebar; the phone's canvas band under the app bar |
| `--z-appbar` | 950 | app bar (desktop), bottom tab bar; −10 Billing's action bar, +10 pull-to-refresh, +40 the phone app bar |
| `--z-drawer` (`--z-bell`) | 1000 | the old `.modal`, the bell; −1 the menu scrim (`.overlay`), +1 the phone side menu and the sync pill, +2 / +3 the notifications scrim / sheet |
| `--z-sheet` | 9000 | floating notices (printer permission, theme preview bar); +1 the clock notice |
| `--z-dialog` (`--z-auth`) | 10000 | page dialogs (`.app-scrim.page-sheet`, + `--sheet-layer`, the stack depth), the sign-in screen, Rentals sheets |
| `--z-busy` | 15000 | the saving spinner: above any stack of page dialogs, below the confirms |
| `--z-modal` | 20000 | confirms and alerts (`.app-scrim`, + `--sheet-layer`) over any of the above |
| `--z-toast` | 100000 | toasts |
| `--z-max` | 2147483647 | reserved: nothing may sit above it |

**One name per token.** The old aliases (`--primary-color`, `--card-bg`, `--text-secondary`, `--border-color`,
`--shadow-md`, `--radius`, `--space-*`, `--transition*`, …) are gone: every stylesheet and script uses the
names above (`--accent-text`, `--panel-bg`, `--ink-2`, `--line`, `--e2`, `--r-control`, `--sp-*`,
`var(--dur-2) var(--ease)`). Don't bring an old name back.

**Why the third selector.** The materials and inks derived with `var()` from layer-1 colours sit in a block on
`:root, [data-theme], [data-mode]`, so they are recomputed on each themed element. That is what lets a
gallery card (`<span data-theme="nature" data-mode="dark">`) render another theme in place. A new
derived colour token goes in that block too.

### Modes and themes

- `<html>` carries `data-theme` (the theme id), `data-appearance` (the choice: light, dark or
  system) and `data-mode` (the effective light or dark, which CSS keys on). There is no
  `body.dark-mode` class and no `[style*=…]` bridge: inline colours don't follow the mode, so use a class or token.
- The dark values live in `@media screen { [data-mode="dark"] { … } }`. **All theme colours are
  screen-only**, so printing from any theme or mode gives Modern light: black on white. Receipts
  are drawn on a canvas with their own colours and never read tokens.
- A theme of `kind: 'dark'` (Dark, Midnight, Cyberpunk, Navy) is always dark, whatever the Appearance choice.
- **Page and tab bar (D-105).** The page (`body` and each `.tab`) paints `--page-bg` (default `var(--bg)`), so a theme may set a
  gradient there (Mist, Navy); `--bg` stays a solid hex (the browser bar, sticky bars). `theme-contrast.test.js` checks the page's text
  on every gradient stop. The phone tab bar reads `--nav-icon-bg` (the round behind each icon, default transparent),
  `--nav-on-bg` / `--nav-on-icon` / `--nav-on-ink` (the chosen page's round, icon and label; defaults `--accent-soft` and
  `--accent-text`): Calm draws a black round with a white icon on white rounds, Navy a white round with a navy icon.
- **The D-105 themes.** Aadhat is the old Aadhat Management App's look (indigo `#667eea` / purple `#764ba2`, gray page, white cards
  with a soft shadow, its dark mode), darkened where white text needs 4.5:1. Mist (after Orbix Studio's Zenvest), Calm (after Orbix
  Studio's Personal Finance app) and Navy (after Koushik Sarkar's Fintech app) take only colours and corner sizes from those designs,
  no artwork. Themes have no blur (tokens only), so frosted panels are solid colours.
- **Gradient fills (D-106).** A theme may paint gradients through tokens whose defaults change nothing: `--appbar-bg` /
  `--appbar-ink` / `--appbar-ink-2` (the phone app bar; defaults `--bg`, `--ink`, `--ink-3`), `--btn-primary-image` (over
  `--btn-primary-bg`, kept under the hover veil; Retail sale's green button drops it), `--seg-on-image` with `--seg-on-fill-ink`
  (the chosen segment; default `none` and `--seg-on-ink`) and `--tab-on-image` (a `border-image` for the chosen tab's underline).
  `--status-bar` (default `--bg`, a `#rrggbb` hex) is the browser / Android status bar colour. Aadhat uses them for the old app's
  indigo to purple: `#5a67d8` to `#764ba2` in light (the old `#667eea` start is 3.7:1 with white text, so it starts at its own
  darker `#5a67d8`, 4.8:1), `#3b4199` to `#4c2d72` in dark; its chosen segment shows by the gradient fill (4.6:1 on the track),
  so it has no edge (`--seg-on-ring: 0 0 #0000`). `theme-contrast.test.js` checks the ink on every colour of each gradient.
- **Type roles.** Page, section and sheet titles read `--font-display` (section titles also `--title-style`);
  Billing's total and the action-bar figure read `--font-hero` and `--w-display` (figures keep lining digits; only Vintage's hero total takes old-style, `--hero-nums`); bill-table rows, list rows
  and payment rows read `--rule-style`; table headers `--table-rule`. Vintage, Classic and Premium set a serif
  `--font-display` (Vintage italic section titles and dashed rules, Classic navy header rules, Premium a light
  400 weight). Material sets a Roboto-first `--font-ui`, Fluent a Segoe UI Variable Display `--font-display` and
  Cyberpunk mono figures (`--font-num`, `--font-hero`). All these stacks keep `"Nirmala UI", "Noto Sans Devanagari"` before the generic `serif`, so Hindi
  text stays Devanagari sans; only Latin text and digits take the serif.
- The choice is per device (`happa.theme`, `happa.appearance`, `happa.themeKind`,
  `happa.bar.light|dark` in localStorage). No Firestore reads or writes. A saved theme this version doesn't know (after a rollback) is shown as Modern but kept, with its kind and bar colours; `happa.themeFallback` names it, so the boot script uses the Appearance choice instead of that stale kind.
- The browser bar (`theme-color`) takes the theme's `--status-bar` (default `--bg`), so both must be a `#rrggbb` hex.

### Ink on fills

Text on a coloured fill uses that fill's ink token, never white. The dark themes have **light**
fills (a pale accent, a light green sale fill), so white text there is unreadable.

| Fill | Text |
|---|---|
| `--btn-primary-bg` / `--accent` | `--btn-primary-ink` (`--on-accent`) |
| `--btn-sale-bg` / `--mode-sale` | `--btn-sale-ink` (`--on-mode-sale`) |
| `--mode-wholesale` | `--on-mode-wholesale` |
| `--btn-danger-bg` / `--negative-fill` | `--btn-danger-ink` |
| `--accent-strong` (hero cards, menu header) | `--on-accent-strong` |
| `--caution-soft` | `--on-caution-soft` |
| `--toast-bg` | `--toast-ink` |

## 2. Contrast

Every text token keeps WCAG AA (4.5:1) on the surfaces it is used on, in every theme and mode:
`--ink` on `--bg` / `--surface`, `--ink-2` / `--ink-3` and accent text also on `--surface-2`, the
placeholder on `--input-bg`, a floating field label (`--ink-2`, `--accent-text`) on `--input-bg` and `--panel-bg`, each ink on its fill, status colours on surfaces and on their `-soft`
fills, the toast.

- `tests/ci/theme-contrast.test.js` checks those pairs from the CSS (resolving `var()` chains and
  compositing translucent fills) for every theme × mode. A theme can't merge with a failing pair.
- **Non-text contrast (WCAG 1.4.11, U-16)**: the same test holds what shows a control at **3:1** in every theme × mode:
  `--line-control` / `--input-border` on the page, panels and fields, the chosen segment's edge (`--seg-on-line`) on the
  track and on its fill, and the outer colour of `--focus` on every surface. A card stands out from the page by its edge
  or fill at 1.3:1 (or a shadow). A theme sets `--line-control` (not `--input-border`) when the default grey misses.
- `tests/e2e/themes.spec.js` runs axe `color-contrast` on Billing, Today, Dues, Money, Insights and Statements for every
  theme × mode, and `tests/e2e/a11y-contrast.spec.js` covers the main pages in Modern, en and hi, phone and desktop.

## 3. Components

Class names and states are in the first lines of `forms.css` and `surfaces.css`. The legacy
component classes are gone (K2): a hook that JS or a test needs is a `data-*` attribute (`[data-history-item]`, `[data-bill-row]`, `[data-stock-item]`, …),
and page layout uses page-scoped classes (`.bill-form-field`, `.pay-line`, …).

- **Buttons** `.btn` + `-primary` / `-tonal` / `-ghost` / `-danger` / `-danger-outline` / `-success`, `-sm`, `-icon`,
  `-block` (`-danger-outline`: a risky choice that is not the main action, e.g. Discard the line, Save anyway at a rate check). One primary button per screen. Hover is a veil over the button's own colour; a busy
  save sets `aria-busy` (the `runExclusive` lock). Every button, `-sm` too, and the payment actions
  (`[data-record-payment]`, `[data-mark-cleared]`), fields, segments and tabs are at least `--tap-min` tall (48 px on phones). A chip draws 40 px with a 48 px tap area (`::after`); a switch draws 36 × 22 inside a clear 48 px border; a check box is 24 px and a `label` holding one is a 48 px row; a bill-number link (`.due-bill-link`) has an invisible 48 px tap area. No page has a button class with its own
  look (C2): Billing and Wholesale use Print `-primary` (`.bill-print`, with its printer icon; it saves, then prints, so its `aria-label` / `title` are "Save and print"), Save (`.bill-save`)
  the default (the bill's action row is the total, the WhatsApp Share draft icon button (`.bill-share`, 48 px), Save, Print: Print, the most used, is the row's
  one primary and right-most, in DOM and tab order too; Save and Print share the rest of the
  row in equal widths; no check box in the action row (D-131); Ctrl S / Ctrl P stay on their buttons, and Enter in a field never saves or prints; a bill with a red
  problem turns Save into "Fix 2" in the danger colour), Add to bill and
  Rest → due `-tonal`, the bill menu (⋯ `.bill-menu`, a `<details>` like `.rent-menu` whose `.panel` list floats; `ui/menus.js` closes it on a pick, a tap elsewhere, Esc or Tab out, moves through it with Up / Down and keeps it in the window, also for the Anomalies rows' ⋯; at the end of the Purchase / Retail sale
  row `.bill-mode-row`: Drafts with its count only when there are some, Save draft, Clear; `.bill-menu-badge` on ⋯ counts the
  drafts) and the contact picker `-ghost`; inside `.bill-sale` (Retail sale) and
  `.ws-entry` (Wholesale) the primary and tonal buttons take the mode's colour. `[data-add-line]` and
  `[data-add-weight]` are the E2E hooks. Bill details: the `.dialog-head` title "Bill #P…" with the party under it
  and the × (Close, `[data-dismiss]`); the footer has Void and Delete permanently (`-danger-outline`, left), Reprint and Share
  (tonal) and Edit (the one primary, right); on the phone sheet the others are one compact row with Edit full width under them.
  Its payment amounts are in ink (a due older than 30 / 90 days is a `.tag` toned by `dueTone`). Small × and + inside a row
  (weight chips, bill lines, rate chips) are `-ghost -icon` / `-tonal -icon` with the sprite icon; period steppers are `-icon`.
  Inline text links inside a sentence (`.due-bill-link`, `.bill-edits__view`) stay links.
- **Fields** `.field > label + .input`, label above, `₹` / `kg` in `.adorn`; native `<select>`
  styled as an input; checkbox and switch; **radio rows** `fieldset.radio-rows > legend + label > input[type=radio]` (the legend asks the question, one 48 px row per choice, hairlines between; Mark as cleared); every `button`, `input`, `select` and `textarea` inherits the app font (`variables.css`), never the browser's Arial; `.kbd` hints (desktop). **Search** `.search-field > .i + .input`: the
  sprite search icon inside the field (decorative, `aria-hidden`), the input keeps its own `aria-label`. A field
  error is `showFieldError(inputId, text)` (`ui/bill-highlight.js`): a `.bill-check-msg` line under the field
  (`role="alert"`), `aria-invalid` and `aria-describedby` on the input, cleared on its next edit (Billing and
  Wholesale's "Please enter a valid rate"). A required field has no `*`: it takes `aria-required="true"`, and optional
  fields say "(optional)".
- **Number fields** open the phone's number keypad, never the letter keyboard: an amount, rate, weight, meter
  reading, cash count or percentage takes `inputmode="decimal"`; a whole number (days, months, counts, whole-rupee
  pay, a PIN) `inputmode="numeric" pattern="[0-9]*"` (the pattern is what gives iOS the keypad); a phone number
  `type="tel" inputmode="tel" autocomplete="tel"`. Every number field also has `autocomplete="off"` (no suggestion
  bar), no `autocapitalize`, and `enterkeyhint="next"` / `"done"` where a form goes on to the next field. Prefer
  `type="text"` with the inputmode where the reader already refuses bad text (`parseCashAmount()`, `Number()` checked
  before use: Cash, Expenses, Money withdrawals, Dues payments, Stock count and low-stock alert). A field whose reader
  would take "1,5" or "12abc" as a number (`parseFloat`, `toMoney`, `Helpers.getInputNumber`, or `Number()` saved
  unchecked: Billing and Wholesale rate and weight, Stock adjust, labour settings, item rates, voice, rentals) stays
  `type="number"`, where the browser hands it an empty value instead.
  `ui/number-input.js` makes `type="number"` ignore `e` / `+` and a mouse wheel. Text that may hold numbers (search,
  bill number, meter number, floor) stays a text field. `tests/ci/number-keyboard.test.js` checks every `<input>` in
  `www/templates/` and `www/js/`, and a list of the known number fields. A number field with presets (the bill's Rate)
  never takes `list=` (Android draws its own arrow beside the chevron): it names its datalist in
  `data-pick-list="<id>"`, and `ui/pick-list.js` shows the presets in the app's own list on a tap (D-069).
- **Floating-label field** `.field-float > label[for] + control` (the control is an `.input`, an `.adorn`, or a wrapper
  holding one, like Billing's `.bill-party` with its contact button): a compact field whose label sits on the
  control's top border and **stays there**, with or without a value, so no extra row is spent on labels. It is a real
  `<label for>` (never a placeholder as label; a placeholder may add a hint such as "Name (optional)" or "Pick"). The
  label is `--fs-label` (14 px, the #68 minimum; nothing smaller), `--ink-2` (`--accent-text` while the field has focus;
  the focus ring is `--focus-inset`, inside the border, so the label's notch cuts it and it never crosses the label, NEW-20),
  one line with an ellipsis; its lower half takes `--input-bg` to cut the border and its upper half is clear, so it
  needs no knowledge of the surface behind it (page, panel or sheet, any theme or mode). Leave about `--sp-3` free above
  the field for the label's upper half. A field error or a party line goes after the `.field-float`
  (`bill-highlight.js`, `party-due-line.js` and `party-suggest.js` look for it, as for `.bill-form-field`). Used by
  Purchase, Retail sale and Wholesale (name, the line's Item, Rate and Weight, and Notes, with "Print in bill" a check row
  under the field, never in its label), Expenses and Today › Cash (NEW-10: one
  field style for the app's entry forms); Settings and dialogs keep `.field` (label above) for now.
  ```html
  <div class="field-float">
      <label for="billRate" data-i18n="ui.common.rate">Rate</label>
      <div class="adorn"><span class="adorn-pre" aria-hidden="true">₹</span><input type="number" class="input" id="billRate" placeholder="Pick"/></div>
  </div>
  ```
- **Billing line entry (option C)**: `.bill-head`: Customer | 🎙 `[data-voice-mic]` (the one whole-page voice
  mic: a tap starts, it turns into a filled Send button, the next tap sends; holding works too; only with Voice billing on; 48 px wide and stretched to the height of the fields on its row; nothing else is a mic, the name field has only its contact button and
  takes the keyboard's own voice typing). At the end of the Phone row, the customer's WhatsApp toggle `.bill-wa-send`
  `[data-send-wa]` (D-133): a `.btn.btn-icon` with `aria-pressed`, the 🎙's size (48 px wide, stretched to the fields'
  height) and under it on a phone (same x), after Phone and before the 🎙 from 600 px; never hidden. OFF outlined
  (`--line-control`, a `--ink-3` icon), ON filled `--wa-fill` with an `--on-wa-fill` icon and a check badge
  `.bill-wa-check`; disabled is `aria-disabled="true"` (greyed by `.btn[aria-disabled]`, still tappable: the toast says
  why). Under the fields, after the Phone's hint and known-number line, the after-save tick row `.bill-send-ticks`
  (D-131): `.checkbox-label` rows of `--tap-min` from the fields' left edge (WhatsApp to group (name), Save to contacts),
  each `hidden` unless it applies, the row `hidden` (no room) when none does; never a tick beside the 🎙 or in the
  action bar. No "New line" heading (the card is `role="group"` named by `ui.billing.new_line`);
  `.bill-entry-row`s: Item (wider, flex 1.6) | Rate (flex 1, ₹ in the field), then Weight (kg) | 📷 `[data-photo-weights]`
  (Purchase, only with Photo of weights on) | Add. The 🎙 and 📷 are 48 px `-tonal -icon` squares (`.bill-entry-tool`) with
  an `aria-label` and a `title`; a hidden one leaves its room to the fields. What voice heard, and Undo voice, show right
  under Customer | 🎙. Packets · Total and Add to bill share
  the last row. Wholesale's entry uses the same floating-label fields (Item | Rate, then Weight).
- **One rule for switches (C3)**: page sections are **Tabs** `.tabs` (underline; `role="tablist"`, each
  button `role="tab"` with `aria-selected`); filters and modes are a **Segmented control** `.seg`
  (`role="group"`, each button `aria-pressed`; a `.mode-dot` span for purchase / sale); on / off is a **chip**
  `.chip` (`aria-pressed`) or a `.switch`. **Tags** `.tag` (`.pos/.neg/.warn/.info`). The old `.filter-buttons`,
  `.filter-btn`, `.sub-tabs`, `.sub-tab` and the bespoke `*-toggle-chip`s are gone (action buttons that used
  `.filter-btn` are `.btn .btn-sm`). **One chosen look (U-61)**: the chosen segment, chip and tab all show `--seg-on-ink` with a
  `--seg-on-line` edge (2 px on a segment, 1 px ring + soft accent fill on a chip, the underline on a tab), never a black fill.
  **Period control** `.period` (Money, Insights and Statements keep `.ins-period` beside it as a hook; `.wp-month` is an old hook): ‹ `-icon` stepper, the period label (`.period-label`),
  › stepper and a preset `<select>` drawn as a chip (`.period-preset` / `.ins-preset`); Money, Insights and Crew use it.
- **Tab keyboard** (`www/js/ui/seg.js`, installed once on the document): every `role="tablist"` has a roving
  tabindex (only the selected tab is a Tab stop) and Left / Right / Home / End select a tab through its own
  click handler, also for tablists drawn later.
- **Money direction** `.tone-pos` in (green, with ↙ `arrIn`), `.tone-out` out (indigo `--accent-text`, with ↗ `arrOut`), `.tone-warn` a due (amber), `.tone-neg` short (red): always beside an arrow, a sign or a word, never colour alone.
- **Mode dot** `.mode-dot` (`.sale`, `.wholesale`): 8 px identity dot beside a purchase / sale / wholesale label, never a status; its colour is the kind's `--kind-*` token (blue / green / amber, D-077).
- **Panel with a legend** `.panel.panel-float > .panel-legend` (`surfaces.css`): the panel's title sits on its top
  border like a `.field-float` label (14 px `--fs-label`, `--ink-2`, its lower half `--panel-bg` cuts the border), so the
  title needs no row of its own; leave about `--sp-3` above. Used by Today › Labour.
- **Panel and rows** `.panel`, `.row` (`.row-main`, `.row-title`, `.row-meta`, `.row-trail`,
  `.row-amt`, `.lead-icon`). **Metrics** `.metrics > .metric` (each figure draws its own top and left hairline, so hidden figures leave no broken lines; an odd last figure takes `.metric-span`), `.hero-num`, `.display-num`, `.meter` (shares as `style="--w: …"` flex weights: Dues' age groups, Today's in / out).
- **⋯ menu** `details.menu` > `summary.btn-icon` + `.panel.menu-list` (`ui/menus.js`): the list floats over what is below, anchored to ⋯, so the row never moves; a pick, a tap elsewhere, Esc or Tab out closes it, Up / Down move through it, and it opens upwards above the phone tab bar. Anomalies and Dues rows and Today's Day report share use it (Billing's `.bill-menu` is wired the same way).
  `.panel-tap` is a panel that opens something (hover and focus ring).
- **Disclosure** `.disclosure` (`www/js/ui/disclosure.js`): a card closed to **one row** that opens to its full content,
  for what should be noticed but not take the screen (Today's Reminders and Day report). Draw it with
  `disclosureHtml({ key, id, title, summary, lead, alert, tools, body })` inside a `.panel`; the row is
  `<h3 class="disclosure-heading"><button class="disclosure-toggle" aria-expanded aria-controls>` (at least 44 px; Enter /
  Space work as on any button) holding an optional `.lead-icon`, the title, a `.disclosure-summary` line (one line that ends in "…" when it doesn't fit; short chips: plain
  words, or `.tag`s in a severity tone when something needs attention) and the `chevD` chevron, which turns when open.
  `alert` adds an amber `.disclosure-dot` after the title (overdue / late) with its words in `.sr-only`. Small tools go
  after the heading in `.disclosure-head` (a 44 px `-ghost -icon` button, e.g. Reminders' ＋). The body is
  `.disclosure-body` with `hidden` when closed. `data-onclick="disclosure.toggle('<key>')"` (`toggleDisclosure`) opens
  or closes every disclosure with that key and keeps the choice per device (`happa.open.<key>` through `safeSetItem`);
  a redraw reads it back, and the default is **closed**. Leave out empty parts in both states (no "nothing here" blocks):
  when there is nothing at all, show nothing, or one small link.
  **One-line row** `.disclosure-line` (`disclosureHtml({ …, line: true })`, Today's groups): a 52 px row (`--tap-min` +
  `--sp-1`) with the title (and its dot) at the left, the one key figure at the right in tabular figures (a `.tag` reads as
  toned words, a `<strong>` is ink), the chevron, then any 44 px tool (＋, or the share `details.menu`). Several rows share
  one `.panel` with a hairline between them; a plain link row in the same panel (`button.row`) keeps the height. No lead
  icon: numbers and colours carry the meaning.
  ```html
  <div class="panel"><div class="disclosure" data-disclosure="day-report">
      <div class="disclosure-head"><h3 class="disclosure-heading"><button type="button" class="disclosure-toggle" id="dayReportToggle"
          aria-expanded="false" aria-controls="dayReportBody" data-onclick="disclosure.toggle('day-report')">…title, summary, chevron…</button></h3></div>
      <div class="disclosure-body" id="dayReportBody" hidden>…</div>
  </div></div>
  ```
- **Warnings** `.page-warning` (`warningHtml({ key, id, summary, body, tone, cls })` / `warningNotesHtml(key, id, notes)` in
  `www/js/ui/disclosure.js`; owner, 2026-12-04): **a page warning is a collapsed one-line summary by default; the details are
  behind the expand; blocking errors stay visible.** The row is a one-line Disclosure on a tint, amber (`warn`) or red (`neg`),
  "⚠ 2 days not counted ▾" (`aria-expanded`, kept per device as `happa.open.warn-<key>`, closed by default); the body holds the
  sentence, the links or the notices as before (their own tint dropped). Nothing to show: no row. `warningNotesHtml` folds
  several notices about the same figures into one "⚠ 2 notes on these figures ▾" row (Money, Insights). Attention / priority
  lists (Today's and Stock's Needs attention, Dues › Who to chase first) are closed one-line Disclosures the same way. **Stay
  visible**: what blocks a save or needs an answer now (Billing's payment and bill-check notices, required fields, the voice
  sheet's checks, Recurring bills' unusual amount, the auto-saved bill, destructive confirms such as Admin's "cannot be
  undone"), load / sync / quota failures and the clock warning, a check result just asked for (Backup), the cash day's
  record-the-count form, one-line status buttons that open their details (Money / Insights checks, the stock gap), and printed
  report content (Statements' caveats).
- **Info tip** `details.menu.info-tip` (`www/js/ui/info-tip.js`, `infoTipHtml(text)` / `infoTipEl(text)`): the one way to put an
  explanation behind a tap. A 32 px ghost ⓘ (`i-info`, `aria-label` "More info") after a short line opens a small floating
  `.panel.menu-list.info-pop` (the ⋯ menu's float, so `ui/menus.js` closes it on a tap elsewhere, Esc or Tab out). Used by the
  rate warning ("⚠️ ₹25 · usual ₹55" ⓘ the full sentence), the Billing labour rule, the voice strip (only what was heard, ⓘ what was
  filled and the next step), a page's own explanation (in the page's control row on Recurring bills and Crew, D-078) and a
  Settings card's hint (beside its title in a `.set-head`). A whole block of details (the printer status) is a closed **Disclosure** instead.
- **Page control row** `.page-tools` (`surfaces.css`, D-078, 9 Dec 2026): every page's controls on **one line**, as Insights and
  Items & rates: a search (`.search-field`, `.history-search`, `.due-search`) or the page's own main control (`.page-tools-main`:
  Crew's ‹ month ›, Recurring bills' counts) takes the room, then ⓘ, a `details.menu` ⋯ for the less used
  actions and a compact tonal `+` (`.btn-tonal.btn-icon` with an `aria-label`: Add member, Add bill, Record payment). Never a row of big buttons. The list's counts or totals are one muted `.page-sum` line.
- **One-line row** `.row.row-1` (`surfaces.css`, D-078): a list row on one line, the `.row-title` and its muted `.row-meta` side by
  side (each ends in "…" when it doesn't fit), the `.row-trail` (tag, amount) at the right; 48 px tall. Crew, Recurring bills
  and the Settings groups use it (Stock keeps its two-line rows, D-091; Expenses its taller rows, D-092; Today › Items uses Stock's two lines: name ×N | total, then kg | ₹/kg, D-094); tables stay Insights' `.table.ins-tbl`.
- **Form sheet** `.form-sheet` (`ui/form-sheet.js`, D-078): a page's form opens in a bottom sheet (a dialog from 600 px) on the
  shared controller (`openSheet` / `closeSheet`): Crew's and Recurring bills' forms are drawn by the page and moved into the sheet
  by `sheetForm(key, form)` (ids and handlers unchanged),
  with a `.sheet-head` (title and ×). Cancel / × carry `data-dismiss`, so Esc, Back and a tap outside close it; a save closes it.
  The sheet strips the form's own card frame; fields are the standard `.field` / `.field-float` inputs.
- **About help** `details.page-help` (`surfaces.css`): a `-ghost -sm` button-summary ("About" in a Settings card) over the longer text, so the screen keeps a one- or two-line hint and the rest is one tap away (Settings › Billing tools,
  Roles & access). A `summary.btn` never draws the disclosure marker (`forms.css`).
- **Hero figure** `.hero` (C1): the page's one big figure, plain on the page with no fill: a caption
  `.hero-cap` (or `.metric-label`) above a `.hero-num` (or a `.display-num` `.hero-fig`), then its
  in / out or compare line. Money, Statements and Today use it (Today has no caption, owner 2026-12-04: the
  figure comes first with no top gap and the `.hero` carries an `aria-label`); `ins-hero`, `today-hero` and the
  bespoke card classes of the legacy registry are gone (theme tiles keep their previews in a panel frame).
- **Money figure** `.money` with the sign in `<span class="cur">₹</span>` (smaller, `--fs-cur`, and muted
  `ink-3`; plain in print): `<strong class="money"><span class="cur">₹</span><span id="…">0</span></strong>`.
  Billing's totals and action bar use it; the digits keep their own id. Scripts write a figure with
  `moneyHtml(amount, opts)` (`www/js/ui/components.js`, on the `check:html-escape` allow list): `<span class="money">`,
  the true minus outside `.cur` (−₹500), `—` when missing; its text is exactly `moneyText(amount, opts)`. `opts` is a
  named preset (`MONEY_PRESETS` in `utils/money.js`: `exact`, `rate`, `signed`, …), and plain screen text uses
  `moneyText(amount, preset)`; no page defines its own money formatter (F0). Billing's totals are grouped (₹6,28,782).
- **Page head** `<div class="page-head"><h2>…</h2></div>` (a div, not a `header`: inside the page it is not a second banner landmark, N-03) (optionally with `<div class="page-head-actions">` for the page's mode and actions): the page's title, in every page template, with the app bar's key (`pageTitleKey()` in `ui/bottom-nav.js`, or the page's own `title` key) and no emoji. It is the only page-title pattern. Below 1024 px it is not drawn (the app bar `h1` is the title) but its `h2` stays for screen readers, so headings run `h1` (app bar) > `h2` (page) > `h3` (sections); dialog titles are `h2` (U-47); on desktop (4.2) the h2 is for screen readers, since the header bar shows the same title, and the row shows only when it has actions (an h2-only head takes no space). It is not a second banner landmark. `.sr-only` hides any other text that only screen readers need (Money keeps
  its ⚠ / ✓ status words that way beside the sprite icon).
- **Money, Insights, Statements (5.7)**: plain hero figures (`.hero-num`), section titles above panels of `.row`s,
  Cash in / out as `.metrics`, `.tabs` for the sections and `.seg` for sub-views, `.notice` caveats and checks,
  `.empty`, `.table`; `.ins-line` is the hook (oracle, number audit, statement print). Money (owner, 2026-12-04): the
  period is one row at 360 px (`.period.period-compact`: ‹ label › with the label on one line, the period menu as a calendar
  icon over its `<select>` (`.period-menu`), Compare & share as a sliders icon button); captions that only explain a figure
  (profit, cash drawer, accounts, the labour notes, a takeaway that only restates its headline, `restates`) are behind an
  **Info tip**; goods sold beyond the recorded stock (enough to make profit an estimate) are said at the start of the Profit headline's ⓘ, with **Fix on Stock ›** (D-099; `infoTipHtml(text, { lead })`), not as a warning row; labour
  day by day has no tab: it opens from Today › Labour (a ‹ bar on top) in Today's order (Deducted · Estimated pay · Paid);
  money in / out use Today's words (Total in, Total out) and sit on their own tab, **In & out**, behind a tap on its
  headline Money in − out; the profit steps open under Profit's headline when it is tapped (the headline button carries
  `data-toggle` + `aria-expanded` and a chevron; its Info tip ends with a link, `data-reveal`, to the same block; D-096);
  Spending's takeaways are an Info tip on "By category" (8 Dec 2026). The tabs are Worth · Profit · Spending · In & out.
- **Billing (3.5)**: the totals are a plain panel (the payable is the big ink figure, Total paid a plain row);
  each payment row has a plain tick box (`.pay-fill > #cashCheckbox` …, a 44 px label, no visible word; named
  "Rest in cash" …): ticking puts what the other rows leave unpaid there, unticking puts 0, and it is ticked whenever the row
  has an amount (D-031, 4 Dec 2026; it was a "Fill" / "Filled ✓" text button from 3.5); the bill lines are a row list in a panel below 1024 px (the same `#billTable`
  cells; desktop keeps the table); Notes and Date sit side by side.
- **Dues (5.3)**: one control row (search, and the parties' order Amount / Oldest as a compact `<select>` `#dueSort`, D-078); the owed total is the hero figure, with a `.meter` and its legend (the age groups,
  still buttons that filter). Age colours: up to 30 days `--ink-3`, 31–60 `--warning-dot`, 61–90
  `--on-caution-soft`, 90+ `--negative`; dues themselves stay in ink, and ages are `.tag` (`.warn` after 30
  days, `.neg` after 90). The rule is `dueTone(days, amount)` in `utils/aging.js` (History's Due tag and Crew's dues use it too): ₹0 is never coloured, so an empty age group shows a muted dot and amount. Party rows are `.row`s in a panel with an initials avatar drawn from
  `data-initials` (CSS, so the row's text is unchanged). **Dues groups (D-114)**: Type (a `.seg.history-kind-filter`, Sales only) and Age (a `.due-chips` row) sit in a `.history-filters` panel behind the search row's `.history-filters-open` button with its `.history-filter-count` badge (`ui/filter-panel.js`, as History and Expenses), with a ghost **Clear filters** while one is on; Age is `.chip`s (All · Long pending · 1–3 months · Recent · Small, `aria-pressed`, each with its count; a `.due-group-dot` repeats the colour, the word carries it) under the control row; each party row has a `--stripe` box-shadow strip and its "oldest N days" in the group tone (Recent `.tone-pos` / `--positive`, 1–3 months `.tone-warn` / `--warning`, Long pending `.tone-neg` / `--negative`; `theme-contrast.test.js` keeps them 4.5:1 on the panel in every theme), Small a plain `.tag` in `--ink-2`; the bills are one `.panel.due-bills` of `.due-bill` rows with hairlines (bill no. in accent without underline, the due right-aligned, the Received / Pay label above its Cash / Online pair).
- **Today › Cash (5.2a)**: no hero: a `.metrics` panel (Opening | Cash in / Cash out | Expected cash, the last `[data-emphasis]`: accent tint and a bolder figure; a count line `.cash-count` under it once counted) (each figure draws its
  own hairlines, so the grid holds whichever ones show); Open, Record and Close are panels of `.field-float`s with ₹ as an `.adorn-pre`,
  one primary button each (Record is tonal while Close shows); the Difference figure takes a tone class. The script's markup
  (5.2b): the count check is a `.notice` with an icon per line; each history day is a `.row` with its figures in two columns and
  a `.tag` status; "not counted" and duplicate days are notices; a day's details are `.metrics`, in / out sums and entry lines.
  Every figure is `moneyHtml()`.
- **Wholesale (5.5)**: Billing's components (customer field, line panel, row-list bill lines, totals panel with "Fill", Notes |
  Date, the phone action bar) on the page's `.bill-page` class: Billing's `#billing` rules read `:is(#billing, .bill-page)`,
  so it looks like Purchase: indigo Save, accent Fill and Change date, Cash / Online / Total / Due always shown (owner), the line entry
  in floating-label fields. Its amber (`--kind-wholesale`) is only the wholesale dot (beside the action bar's total; NEW-04, decision 3; D-077).
  Its bills and dues open History and Dues on their Wholesale filter; stock and average rate are `.metrics`.
  `moneyInText(text, amounts, opts)` (`components.js`) draws the figure (or an array of figures, found in order) inside a
  translated sentence with `moneyHtml` (`opts` as `formatRupees`, e.g. the preset `'rate'`; a missing amount
  leaves its text as it is).
- **Rates and Stock (5.6)**: Items & rates looks and works like Insights › Items (D-059, 9 Dec 2026): one control row
  (`.search-field`, a `details.menu` ⋯ with Show archived, A–Z order, Export and Import, a dot on ⋯ while an option is on,
  and a tonal `+` icon button for Add item; no row of big buttons), then Insights' own table (`.table.ins-tbl` in a panel;
  `.rates-page` shares the `.ins-tbl` rules in `insights.css`): one line a row, no column fills, the item column sticky
  (`.rates-name`), numbers only with "₹/kg" once beside Item (`.rates-unit-cap`); a rate cell lists every preset rate
  one per `.rate-line` (block, tight line height) in saved order, the first being Billing's default (owner, 10 Dec; cells top-aligned, a row grows only as needed), "—" for none; archived
  items a `.tag` (row greyed, `.is-archived`); rows focusable with Enter. A tap opens the item sheet at once (rates one tap away, owner 10 Dec;
  `ItemsManager.openItem`), whose `#itemModalDetailsLink` **Item details ›** opens the item's one page (Insights › item,
  `insights.openItem(id, 'rates')`; ‹ returns to Items & rates); staff, who can't edit rates, go straight to that page. The
  page's Rates panel lists every preset per kind in a `.table.ins-mini` with **Edit rate ›**, which, like Stock history,
  opens the same sheet over the page (without the details link). The sheet's rate boxes are plain input-coloured fields (`.rate-group`: `--input-bg`,
  `--input-border`, focus ring); only the label carries the kind's dot.
  **Kind colours (one source, D-077).** Purchase / Retail / Wholesale have one muted colour each, the same on every screen
  and in every theme: `--kind-purchase` (blue), `--kind-retail` (green), `--kind-wholesale` (amber) in `variables.css`
  (light and dark; themes don't set them). The rate chart's and Money / Insights charts' `--chart-purchase` /
  `--chart-retail` / `--chart-wholesale` are those tokens, and so are Billing's, History's, Today's and Dues' `.mode-dot`,
  the item page's and item sheet's `.kind-dot`, Billing's weights title dot and Wholesale's action-bar dot. They are small
  accents only: a dot or a chart line, never a column, cell, panel or tab fill. The per-theme `--mode-sale` /
  `--mode-purchase` stay the Retail sale screen's button fill and the `-soft` tints of a selected mode; `--mode-wholesale`
  is no longer drawn.
  Stock: Stock | Adjust | Not selling is a `.seg` (short names, one line at 320 px); then one summary line (items · kg ·
  ≈₹, ⓘ for how the value is worked out), one row with the `.search-field` and a compact ghost chip "⚠ N ▾" (only when
  N > 0; red with an item below zero, else amber; `aria-expanded` / `aria-controls`, as History's search + Filters) that
  opens the Needs attention panel full width below the row, closed by default (the doubtful-rate line with ⓘ and Open ›,
  then the low / below-zero items with kg right-aligned, the alert level once behind ⓘ), then the list; items and dead stock are `.row`s in a panel (`[data-stock-item]` is the hook; name and ₹/kg
  left, kg at one decimal in ink / amber when low / red below zero and ≈₹ right; an unmatched bucket takes a tone on its
  note and kg; two lines, D-091); Adjust: a tonal Count stock button, then the adjustment form on the page (D-091; beside the history from 1024 px), a panel of `.field`s with kg and ₹ … /kg as `.adorn`, the reason a `<select>` on one row with the note, current stock and average
  rate as `.metrics`; adjustments are panels (`[data-history-item]` hook). Sections switch with `hidden`.
- **History (5.4a, C4)**: a bill is a `.row` (`[data-history-item][data-bill-row]` is the hook, also on Wholesale's recent bills); consecutive rows join into one panel with hairlines. The bill number has its `.mode-dot` (no side stripe), number and amount in ink; online / cash / due are `.tag`s (the Due tag ages with `dueTone`); on Sale with Type All, Retail / Wholesale is a plain `.tag.bill-type-tag` with the kind's dot (D-077), never a coloured badge. Table View and the other desktop lists (Day labour, Rate trends, Recurring bills, Crew) are `.table`s. Bill details are one `.panel`: the head (party, total, then Paid / Due as plain `--ink-2` text, never tinted chips), then weights, items, totals (Labour in ink) and payment as `.bill-view-sec` sections under hairlines; item names follow the item-name language (`lineItemIdentity`), and a weight never wraps inside its number.
- **Expenses (5.4b)** (D-092: the layout from before D-078 / D-085): Business | Personal is a `.seg`; each form is on the
  page, a `.panel` of `.field`s (₹ as an `.adorn`): type, name,
  amount, then Date / Paid by / Remarks closed in one `.disclosure` row (`.exp-details`, summary "Today · Cash", not
  remembered per device; opens itself for a day / mode error or a re-entry that isn't today and cash or has remarks;
  owner decision 2026-12-04), with a primary
  Save and a tonal Print; Edit fills this form on the page. Under it the history heading (`.exp-title`), the totals line and
  one row of search with Filters (`.history-controls`); a section's list is a `.panel` of `.row`s of a few lines (person,
  type with its tags, remarks, when · mode · by; amount in `.row-trail`; voided rows `.is-voided` with a
  `.tag`), "Show voided" is a `.switch` and Quick fill is one native `<select>` above the form (owner decision 2026-12-04:
  a dropdown, not chips). Expense details: the amount as a
  `.display-num`, then a `.panel` of label | value `.row`s with sprite icons and the remarks as a `.notice`.
- **Settings, App health and Anomalies (5.8a)**: Settings is a short list (Language and Account panels, each title with its ⓘ in a
  `.set-head`, Account's ⋯ holding Change password, Switch user and Log out (D-078), then a `.panel` of one-line
  `.row-1`s with a lead icon, title, `.row-meta` hint and a chevron, `.set-groups`); each row opens its group, a sub-page
  with a `.set-bar` (Back `-icon` button and the group title, as Statements' `.st-bar`), the same flow on desktop. Each Settings card is a `.panel` (`.set-panel`: its title, `.field`s,
  `.set-toggle` lines with a `.switch` on the right, `.set-kv` label | value lines and `.set-actions` button rows stacked
  with one gap); Language, Appearance (Light / Dark / System with the sun, moon and auto icons) and the Usage range are
  `.seg`s; the theme gallery's tiles show the preview flush on top and a check on the chosen theme ("Always dark" is a
  `.tag`). Units are `.adorn`s, never "(₹)" / "(kg)" in a field label (labour kg and ₹, the bill-check limits, the Rentals
  rent, deposit, amount and electricity rate, Crew and Recurring bills amounts, the low-stock alert, voice Correct boxes); in the Item
  dialog the rates' unit is said once, in a small "Rates (₹/kg)" line above the Purchase / Wholesale / Retail groups
  (`.rates-unit-head`); a rate chip holds only the number (its accessible name says "₹ per kg"). `.settings-card` and `.danger-btn` are
  deleted (Admin no longer uses them). The card hooks `#notifSettingsCard` (Settings › Notifications), `#installAppCard`, `#roleAccessCard`, the printer buttons and the
  native share button start `hidden`; their scripts set `hidden` with `style.display`. App health: sections are panels,
  tables `.table`, pass rates tinted cells, and Today's below-target banner a `.notice.neg`. Anomalies: filters are
  `.field`s in a panel with a `.search-field`, List | Patterns are `.tabs`, rows (also on Today's Day report) are `.row`s
  with a severity dot (no stripe), `.tag` status, one `.btn-sm.btn-tonal` review button ("Looks right", or "Reopen") and the
  rest (Open, Correct rate, "I corrected it") as ghost buttons in a ⋯ menu `<details class="anom-overflow">` whose `.panel`
  list floats over the rows below like Billing's ⋯ (NEW-19: opening it moves nothing), so a row never wraps on a phone; amounts `moneyHtml()`; the heat map and the
  by-hour bars draw from `--a` / `--h` custom properties and the trend chart's axis text from the theme's muted ink.
- **Admin (5.8b)**: Users | Data are `.tabs` (Aadhat settings is a ghost button beside them); each list of people is a `.panel`
  of `.row`s (name, email, a `.tag` for the role or status) with small `.btn`s below; the activity range is a `.seg` and the
  report a `.table` (bill total via `moneyHtml`); storage is `.metrics` and a row list; Data sections are panels with tonal
  actions and one danger button; the backup check answers in a `.notice`; Clear data's dialogs use `admin-clear*` classes.
- **Diagnostics (5.8b)**: Errors | Audit logs | Status | Number checks are `.tabs`; error counts are `.metrics`; errors, audit
  entries, number checks and the error-report test are panels (`.diag-card`) whose type / result is a `.tag` (audit actions a
  tinted `.lead-icon`), not a coloured stripe; timings, reads, status and differences are `.table`s (differences via `moneyHtml`);
  controls are `.btn`s (refresh an icon button). Copied / shared status text and the error report are unchanged plain text.
- **Sign-in, notifications, /download (5.10)**: Login | Register is a `.tabs` (`data-auth-tab` is the hook, `.on` and
  `aria-selected` mark the open card); each card is `.field`s with `.input`s, one `.btn-primary` (Forgot password and Not now are
  `.btn-ghost`), the show-password eye a `.btn-icon`, and "Continue with Google" a `.btn.btn-google` in Google's own colours. The
  result above the button (also "pending approval") is a `.notice`: `showMessage` adds `.neg` / `.pos` / `.info` beside its
  `error` / `success` / `info` hook. The bell's inbox is a `.sheet` over a `.scrim` with `.row`s (`.notif-item`, a sprite
  `.lead-icon` per type, unread rows tinted `--info-soft` with an `--info` edge) and an `.empty`; its close button has
  `data-dismiss`. `/download` is standalone (`variables.css` pins `html` / `body` for the app shell), so its `<style>` copies the
  tokens it uses (a plain head, the indigo primary download button, English | हिंदी as a `.seg`, the release day as `formatDay` writes it); `tests/ci/download-tokens.test.js` keeps them equal to `variables.css` and its rules free of raw colours.
- **Rentals (5.9a)**: one view for everyone (the Simple / Advanced switch is gone). This month | Tenants | Properties | Reports
  are `.tabs`; Rentals settings and (owner) Roles & access sit in the page's ⋯ menu (`#rentSettingsLinks`). This month's
  View by (Who owes | Property | Unit, `data-rent-by`) is a `.seg`; Tenants' filters and sort are `.chip`s in a sheet behind
  **Filter**; folded extras (moved-out balances, Moved out (N)) are `details.rent-more`. Lists are `.panel`s of `.row`s:
  a row with several lines (a tenant, unit or property) is a `.row.rent-entry` (title and figure on top, then details, `.tag`
  statuses with `data-rent-status`, and small `.btn`s); totals are `.metrics`; the yearly-increase note a `.notice.info`; the ⋯ (`details.rent-menu`, the shared floating menu of `ui/menus.js`)
  menu, Back, Add, Receipts, Deposit, Meter reading and the phone number use sprite icons; a tenant's screen is one bar (‹ Tenants,
  WhatsApp and a compact `+` Record payment while rent is owed, ⋯ with Receipts and Deposit first) and the tenancy's actions sit in
  its own ⋯ (`.rent-lease-menu`, D-078) (the ⚡ electricity tags stay text,
  as the characterisation snapshot pins them). Hooks for tests: `data-lease`, `data-unit`, `data-tenant`, `data-property`,
  `.rent-entry`. `rentals.css` loads after `app.css`, so its desktop rules in `desktop.css` are one step more specific
  (`.tab .rent-head`).
- **Rentals dialogs (5.9b)**: the form dialog is a `.sheet` (`#rentDialog`, with a grabber) over a `.scrim`
  (`#rentDialogScrim`), a centred dialog on desktop; Cancel (`#rentDialogCancel`, ghost, `data-dismiss`) on the left and
  Save (`#rentDialogSave`, primary) on the right. Esc and Back close it like any modal `.sheet[aria-modal="true"]`
  (`closeTopDialog`), Tab stays inside, and focus returns to the opener. Deposit, expense, yearly report, meter, link,
  unit and receipt-list dialogs use `.metrics`, `.table`, `.field`s, `.btn`s, `.tag` and `.notice`, with `moneyHtml()`
  figures; the receipt itself, its title and its share text are unchanged. The tenant's `/r/<token>` page is standalone
  like `/download`: `www/r/rent-history.css` copies the tokens it uses into `:root` (same test).
- **Notices and empty states (C4b)**: the old banners are notices: unsaved bill `.autosave-notice` (warn), live bill checks `.bill-check-notice` (neg / warn, solid, sticky), wrong clock `.clock-notice` and printer permission `.printer-perm-notice` (float), the Android update `.app-update` (info, in the page at the top of Today), a voided bill `.bill-voided-notice`, the bill being edited `#billEditNotice` (info, "Editing #P12" on Billing until it is saved) and History's older-bills line `.history-range-note` (info, warn on error). Every page's empty list is an `emptyState()`.
- **Feedback** `.notice` (`.pos/.neg/.warn/.info`; `.solid` puts the tint on an opaque surface for a notice that sticks or floats, `.float` pins it to the top of the screen, `.notice-actions` holds its buttons; `[hidden]` always hides it), `.empty` (write it with `emptyState({ icon, title, text, action, tone })` from `ui/components.js`: the icon tile, a title, an optional line and an optional button; error lines stay a plain `<p class="empty">`), `.skel` (a page's first load is `skeleton({ label, rows, panel })` from `ui/components.js`: shimmering bars in a panel, the label for screen readers, not a "Loading…" line), `.toast` (near-black; light in the
  Dark theme), `.dialog` / `.sheet` / `.scrim` (old `.modal-overlay > .modal-box`), `.spinner` (blocking
  saves only). Dialog buttons: Cancel (ghost) on the left, one primary on the right, labelled with a verb; a destructive
  confirm (Void bill) passes `{ confirmLabel, danger: true }` to `UIManager.showModal` / `showModalWithHtml` (`.btn-danger` instead of `.btn-primary`; Cancel is `.btn-ghost`).
  Every confirm with Cancel passes a `confirmLabel` ("Reload", "Print again", "Cancel reminder"; `tests/ci/confirm-verbs.test.js`, F50).
  Bill-check warnings at Save are listed once, bulleted, in a `.notice.warn` (`warningsNoticeHtml`, ui/bill-highlight.js) while the bill's
  banner hides; an edit shows them in its one "Save changes" sheet above the reason (`askEditReason`, modules/billing.js, F51/F53).
  A native date box shows its day as `formatDay` writes it ("21 Nov 2026", never the device's "11/21/2026", F54):
  `ui/date-field.js` wraps every `input[type=date]` (not `[data-native-date]`) in a `.date-field` and draws a `.date-field-text`
  over the box's own hidden text. The input stays the control (its `<label for>`, the phone's picker, scripts); a click opens
  the picker on a desktop (`showPicker()`), Enter or Space from the keyboard, and typed digits show the native fields.
  **The app dialog (C5a)**: `showModal`, `showModalWithHtml` and `showCustomModal` share one controller (`ui/ui-manager.js`)
  and one template (`#modalOverlay.scrim.app-scrim > #modalBox.app-dialog` with `.dialog-title`, `.dialog-body` and `.dialog-actions`): a `.dialog` from 600 px, a bottom `.sheet` with a grabber
  below. It takes focus, keeps Tab inside (`trapFocus`, shared with the More and Rentals sheets) and gives focus back; Esc,
  Back and a scrim tap answer it as Cancel (`closeTopDialog`; an alert as OK, a custom modal through its `[data-dismiss]`).
  A dialog replaced before it was answered resolves as dismissed. The ids and the `AppState.modalResolve` promise are kept.
  **Other dialogs (C5b)** use the same controller and markup: `buildSheet()` makes it in JS, `openSheet(overlay, { focus })` opens it (focus, Tab trap, 350 ms touch guard) and
  `closeSheet(overlay)` gives focus back. Esc (at any width: the controller's own listener, which keyboard-shortcuts.js then skips), Back and a scrim tap press the top dialog's `[data-dismiss]`; dialogs stack in
  the order they open (`--z-modal` + `--sheet-layer`). The bill-save questions (unadded line, extreme rate, heavy bag) are
  built this way with their ids, `data-choice` and the focused default (Add, Fix) unchanged; the reason and voice-check
  dialogs are app dialogs with `.field` content. The page dialogs are `.app-scrim.page-sheet` (a band under the confirms
  they open, `--z-dialog`): bill details (`#billDetailsOverlay`, History and Wholesale), drafts (`#draftsOverlay`), the
  Item dialog (`#itemEditOverlay`), expense details (`#expenseDetailsOverlay`), the Money breakdown
  (`#financeBreakdownSheet`, a wide dialog on desktop, no longer a side panel) and What's new (`#whatsNewSheet`); the
  desktop keyboard help (`#kbdHelpOverlay`) is a dialog. `.dialog-head` is a title row with its own Back / Close
  buttons, `.dialog-wide` a `--dialog-wide` dialog (560 px; desktop.css sets 680 px). A Settings panel shown in an app dialog
  (Billing's printer sheet) has no card of its own (`.app-dialog .set-panel`).
- **App shell (phone and tablet, <1024 px)**: the tab bar is 4 pages and **More** (fixed last). By default **Billing · Today · History · Items** (`BAR_TABS` in `ui/bottom-nav.js`; Items opens Items & rates with `#i-tag`, D-060); each person may choose their own pages and order in Settings › Bottom bar, and the owner may set the shop default (D-080: `utils/nav-bar.js` picks them from the page list, `ui/nav-bar.js` draws the bar from the side menu's icons, puts the same pages first in the menu and runs the setting: one list with handles, ▲▼, ✕, Add page in a sheet). With the default bar, Dues is the first page in More, and More is the marked item while it is open. `header.app-bar` (`hamburger.css`) holds the open page's title (`#appBarTitle`, the menu name `t('ui.nav.*')` set by `ui/bottom-nav.js` on `aadhat:tabshown`), the sync pill (`#syncStatus`) and the bell; pages scroll under it (`--appbar-h`, `--tab-top`). Every page (`.tab`) ends with `padding-bottom: var(--tab-end)` (tab bar `--bottomnav-h` + `env(safe-area-inset-bottom)` + a gap) so its last line clears the tab bar; a page never sets its own `padding-bottom` below that (`tests/e2e/bottom-clearance.spec.js` checks every page). The tab bar hides (`body.typing`, `trackTyping()` in `ui/bottom-nav.js`) only while an on-screen keyboard is up for a focused text field: `window.visualViewport` shorter than the page's height with no field focused by more than 150 px and a fifth (`keyboardUp()`; the Android app shrinks the whole WebView, a browser only the visual viewport). Only a touch screen (`(pointer: coarse)`) hides it: a mouse means a real keyboard, so a desktop browser keeps the bar while a field has focus; without `visualViewport` a touch screen hides it while a text field has focus. It comes back a task after the field loses focus. Forms that put the cursor in their first field on open (Recurring bills, reminders) do so only with a mouse (`coarsePointer()`), so a phone's keyboard waits for a tap; Billing keeps its own focus rules. Rentals uses the same tab bar with its own pages (This month, Tenants, Properties, Reports; `data-rent-bar`, marked by `rentals.js`) and the same More (U-65); the menu button is not shown. **More** opens `#sideNav` as a modal bottom sheet (the bar's pages come first in the Daily group, in the bar's order, then the rest where the template has them: by default Billing, Today, History, Items & rates, then Dues, Wholesale, Expenses, Stock, Ask; the desktop sidebar keeps that order, Alt+1…9 keep their pages) (`navigation.css`), one scroll for the whole sheet with Settings as the last tile, headed by the Bahi mark (`.nav-mark`) and the shop name (`#navShopName`, U-63, U-90): the business switch and the pages not on the tab bar (`data-bar` links are hidden there) in groups (`.nav-group`). The pages and their groups come from one list (`utils/page-registry.js`, D-079); every role sees the group headings, and a group goes only when none of its pages is left for the role; it takes focus, keeps Tab inside, closes on Esc, Back or a swipe down and gives focus back. The open page is the `main` landmark (`role="main"`, set by `showTab`).
- **Desktop shell (≥1024 px, 4.2, `desktop.css`)**: the same `header.app-bar` becomes the 60 px page header beside the sidebar (`--desktop-header-h`): the page title (the same `#appBarTitle`), the sync pill and the bell; pages scroll under it. The sidebar is the same `#sideNav` on `--surface-2`: the Bahi mark (`.nav-mark`: the `i-bahi` symbol, white B with the sage corner on the charcoal `--brand-tile`, fixed in every theme; docs/brand), the name and role, the business switch, the same `.nav-group`s as the More sheet (a group shows only when the role may open one of its pages; links a role may not open carry `hidden`), Alt+1…9 hints (`.nav-kbd`, from `TAB_SHORTCUTS` in `keyboard-shortcuts.js`, which also sets `aria-keyshortcuts`), Settings and Shortcuts. At 1024–1279 px it is a 64 px icon rail (names stay for screen readers and show as tooltips). Density: `--control-h` 36, `--row-h` 44. Tab order: header, sidebar, page.
- **Charts (D-050)**: one rule for which chart: **bars for an amount per period** (profit per month, money in − out per
  day; green above ₹0, red below; day bars become week bars when the window is longer than 90 days, `BAR_DAYS_MAX`), **a line
  for a balance over time** (net worth). Money's charts and Rate trends share the time window, zoom and axis maths
  (`utils/chart-window.js`) and the gestures (`ui/chart-gestures.js`): range chips (only the ones shorter than the data, then
  All) and Reset on one line, pinch / sideways drag / Ctrl+wheel / drag-select to zoom and pan, a vertical swipe still scrolls
  the page (`touch-action: pan-y`). A tap shows a tooltip with the date and the figures, never a sentence; on a bar it ends
  with **Open ›**, which opens that month or day. Money's charts are `createTimeChart()` (`ui/time-chart.js`, classes
  `.tc-*`), drawn on canvas from theme tokens; a chart with no figures in its window says so in one muted line.
  **Series chips on every chart** (`ui/chart-series.js`, shared with Rate trends): the legend is a row of `.chip.tc-key`s, one a
  series with its swatch (`.tc-sw-<colour>`); a tap shows or hides it (one always stays on, `aria-pressed`), the value axis
  rescales to the series shown, the tooltip names only them, and the choice is kept per chart for the visit. Several
  amounts of one period are bars side by side (Sales | Purchases) or stacked when they add up (Cash | Online; the tooltip
  adds the total). Two views of one card are a `.seg` switch beside its title (Out | In); a figure the owner reads on its own
  gets its own card instead (Profit by month, Sales & purchases, D-065). A chart whose bars change with the zoom names
  them in its title (`titleId` / `titleKeys`: "by month", "by day", "by week"), and month bars get month ticks (D-096). A stack with many parts (Spending by
  month) shows the top 5 + Other as chips; a series that is not part of the total (`apart`, Withdrawals) is listed after the tooltip's Total; Withdrawals are drawn
  outlined (`outline`, only the look) on every chart, also on What changed it where they are in the total. A series may carry its own `label` (a category name) instead of a `labelKey`. A part keeps one colour on every Money chart, from tokens no theme re-colours: profit `sign` (green above ₹0, red below), Personal `--chart-personal` (fuchsia), Withdrawals `--chart-withdrawal` (slate, outlined), and on What changed it (D-121) Other money `--chart-crew` (blue) and Other changes `--chart-other` (grey); the themes' `c1`–`c5` are only for Spending's categories. A `dashed` line series is an estimate (open dots, a dashed legend swatch).
- **Tones** for text written by scripts: `.tone-pos`, `.tone-neg`, `.tone-warn`, `.tone-info`,
  `.tone-muted`, instead of inline colours.

Money and weight figures use `tabular-nums`. New CSS adds no uppercase and no letter-spacing that
can reach Hindi text (a few older table headers still do; they go with their screens).

**Start-up screen** (`#bootSplash`, D-097): inline in `index.html`, painted before `app.css`, so its
`<style>` uses tokens with fallbacks (`var(--bg, Canvas)`, `var(--brand-corner, var(--bs-corner))`;
hex only in its own `--bs-*` properties). The logo is the favicon drawn inline: a pale page turns
over the B (`.boot-splash-sheet`, `scaleX` 1 → −1) while the green corner folds (`.boot-splash-corner`),
2.4 s; a 3 px `.boot-splash-bar` fills toward 90 % over 14 s and the screen is simply removed when the
app is drawn. CSS only, no images or libraries; `prefers-reduced-motion` stops both and hides the bar.
Its text (the step, a changing line, the slow / offline / failed note, Try again) comes from
`js/boot/boot-splash.js` in the saved language.

## 4. Icons

Line icons on a 24 grid, 1.75 stroke, `currentColor`, from the sprite at the top of
`templates/navigation.html` (no extra request):

```html
<svg class="i" aria-hidden="true" focusable="false"><use href="#i-receipt"/></svg>
```

Sizes: `.i-sm` 16, `.i` 20, `.i-lg` 24. An icon next to text is `aria-hidden`; an icon-only
button has an `aria-label` (through `data-i18n-aria-label`). A new icon is a new `<symbol id="i-…">`
in the sprite. `tests/ci/icon-sprite.test.js` checks that every `href="#i-…"` (double quotes) in `index.html`,
templates, scripts and CSS (not `__tests__`) has a symbol, and that the sprite stays small.

Scripts that draw an icon call `icon(name, size)` from `www/js/ui/icons.js` (Today, the Day report),
which returns that markup; `icon` is on the `check:html-escape` allow list. Pass a constant name, never
one built from data: `icon-sprite.test.js` checks every name passed to `icon()`.

Emoji stay only where they are content: WhatsApp share text, receipts and print, and text people
type.

## 5. Adding a theme

1. **Tokens.** Create `www/css/themes/<id>.css` with only custom properties (and `color-scheme`):
   - a block `[data-theme="<id>"]` for what is the same in both modes (shape, faces, materials);
   - for `kind: 'both'`, `[data-theme="<id>"]:not([data-mode="dark"])` (light) and
     `[data-theme="<id>"][data-mode="dark"]` (dark); for `kind: 'dark'`, one block;
   - every colour, face and rule style inside `@media screen { … }`, so print stays black on white in the Modern type;
   - set the layer-1 colours, and every ink whose fill turns light (`--on-accent`,
     `--on-mode-sale`, `--on-mode-wholesale`); keep `--accent-strong` deep enough for white text;
   - `--bg` as a `#rrggbb` hex (it becomes the browser bar colour).
2. **Wire it.** Add `@import url('css/themes/<id>.css');` to `www/styles.css` after `variables.css`,
   then `npm run build:css`. Add `{ id: '<id>', kind: 'both' | 'dark' }` to `THEMES` in
   `www/js/ui/themes.js` (the order is the gallery order).
3. **Words.** Add `ui.settings.theme_<id>` and `ui.settings.theme_<id>_desc` to `www/js/i18n/en.js` and
   `www/js/i18n/hi.js`.
4. **Test.** In `tests/e2e/themes.spec.js`, add the theme × mode rows to `COMBOS`, add the id to
   `DARK_KIND` if it is always dark, and raise the gallery's card count (`toHaveCount`). The Jest tests pick
   the theme up from the registry: `tests/ci/themes.test.js` (file ↔ registry ↔ styles.css ↔ i18n,
   tokens only, screen-only colours, **≤1.5 KB gzip**) and `tests/ci/theme-contrast.test.js` (every
   pair at 4.5:1).
5. Bump the cache (`?v=`, `BUILD_ID`, `CACHE_NAME`) and take screenshots of Billing, Today,
   Dues and Settings › Appearance in each mode, phone and desktop.

No screen, component, ThemeManager or `#themeBoot` change is needed (the boot script is data-only,
so its CSP hash never changes for a new theme). A theme ships no images or fonts: the CSP has no
font origin, and stacks must keep `"Nirmala UI", "Noto Sans Devanagari"` before the generic family
so Hindi stays a legible sans.

A theme file sets only custom properties and `color-scheme` (`themes.test.js` fails on anything else).
If one component needs a different value in one theme, scope a token to it in the theme file
(`[data-theme="<id>"] .input { --input-border: … }`); it must not change any box size or layout, and it
counts toward the 1.5 KB. A look that tokens can't express needs a new token in `variables.css` first.

## 6. Do and don't

| Do | Don't |
|---|---|
| Use tokens for every colour, size, weight, radius and shadow | Write a hex, `rgb()` or colour name in `www/css`, a template `style=` / `<style>` or `www/js` (`colour-guard`) |
| Put text on a fill in that fill's ink token | Put `color: white` / `#fff` on an accent, sale or wholesale fill (`themes.test.js` fails); only the danger fill and `--accent-strong` take white, through their ink tokens |
| Keep theme differences in `css/themes/<id>.css` | Add `[data-theme=…]`, `[data-mode=…]` or `.dark-mode` selectors in page CSS: a token already switches with the mode |
| Use a new token in `variables.css` when nothing fits, with a value for light and dark | Add a page-local custom property holding a colour |
| Use the type scale `--fs-*` and `--w-*` | Write a raw `font-size` / `font-weight` (`type-guard`), use 500, uppercase or letter-spacing on Hindi |
| Use the component classes (§3) and keep the old classes and every id as hooks | Rename or drop a class or id that JS or E2E uses |
| Mark state with tone classes (`.tone-neg`, `.tag.warn`) from scripts | Write inline colours from JS (`el.style.color = …`) |
| Use sprite icons (§4) | Use emoji in navigation, titles or buttons |
| Put desktop-only rules in `desktop.css` | Put `@media (min-width: 1024px)` rules in page CSS |
| Move things with `transform` and `opacity` only (colour and shadow transitions on hover are fine); respect reduced motion | Use `backdrop-filter` on phone layouts |
| Keep a screen to one short line per thing: numbers and colours carry the meaning; put help, rules and the long sentence behind an ⓘ (info tip) or a closed disclosure | Add a second line of explanation under a control, or repeat a figure that is already on the row |
| List weights with `formatWeight()` (one decimal, "45.0") in equal right-aligned tabular cells | Mix "45" and "23.5" in one list, or let chips size to their text |
| Leave print and receipts alone | Let a theme colour reach `@media print`, `printer.js`, `receipt-drawing.js` or `rent-receipt.css` |

## 7. Guards

| Test | Fails on |
|---|---|
| `tests/ci/colour-guard.test.js` | a hard-coded colour outside the allowlist (see "Strict guards" below) |
| `tests/ci/type-guard.test.js` | a raw `font-size` / `font-weight` outside the allowlist |
| `www/js/__tests__/billing-entry.test.js`, `tests/e2e/billing-entry.spec.js` | `.field-float`: a field without its own `<label for>`, a label hidden or moved by whether the field has a value, `--fs-label` under 14 px, an outer focus ring over the label (NEW-20); Billing's 🎙 / 📷 shown without their setting |
| `tests/ci/ds-guard.test.js` | raw spacing, radius, shadow or z-index, `!important`, an `#id` or `.dark-mode` / `[data-theme]` selector, an inline style, an emoji, a Title Case label or a legacy component class outside the allowlist; an allowlist entry without a known list or a reason; a selector written in a second stylesheet or a new component-family root (`tests/ds-components.json`) |
| `tests/ci/themes.test.js` | a theme missing from the registry, `styles.css` or i18n; a non-token rule or a colour outside `@media screen` in a theme file; a theme over 1.5 KB gzip; a rule in `www/css` or a template `<style>` that sets an accent, sale, wholesale, positive or negative fill and white text together |
| `tests/ci/theme-contrast.test.js` | a text / background pair under 4.5:1, or a control edge, chosen segment or focus ring under 3:1, in any theme × mode |
| `tests/ci/icon-sprite.test.js` | a missing `#i-*` symbol, or the sprite growing too large |
| `www/js/__tests__/theme-manager.test.js`, `theme-boot.test.js` | Appearance, System, preview and the pre-paint boot |
| `tests/e2e/themes.spec.js` | axe contrast on Billing, Today, Dues, Cash, Money, Insights, Statements and the open More sheet per theme × mode; the gallery preview, Cancel, Apply |
| `tests/e2e/app-shell.spec.js` | the phone app bar title (en, hi), one `main`, the More sheet's focus, Tab, Esc and Back; the desktop page header title per page (en, hi), one banner / nav / main, the grouped sidebar per role, Tab order, Alt+1…9 and the 1024 px rail |
| `tests/e2e/a11y-contrast.spec.js`, `billing-fold.spec.js` | contrast on the main pages (en, hi); Save / Print above the fold |

### Strict guards

Why: the app looked inconsistent because every screen grew its own spacing, radii, shadows, inline styles, emoji icons, Title Case labels and
component classes. The guards started as ratchets (counts could only fall); since K4 (Nov 2026) they are strict: every metric is 0 in every
file, except for the entries in `tests/ds-allowlist.json`. CI fails when:

* a file has a count but no entry, or more than its entry (use the token, class or icon the message names);
* a file's count is **below** its entry. Lower the entry in the same PR, so the fix can't be spent on new drift later;
* an entry names an unknown metric or list, has no reason, or is listed twice;
* the allowlist is looser than on the PR base (`git show origin/<base>:tests/ds-allowlist.json`, or `ARCH_BASE_REF`): an entry's
  count rises, a metric's total rises, or a new entry appears. Skipped with a message when the base ref isn't available
  (local runs), unless `ARCH_REQUIRE_BASE=1` (CI on pull requests).

| Guard (metric) | Allowlist | Counts, per file |
|---|---|---|
| `colour-guard` (`colour`) | `tests/ds-allowlist.json` | hex / `rgb()` / `hsl()` / colour names |
| `type-guard` (`type`) | 〃 | raw `font-size` / `font-weight` |
| `ds-guard` `spacing` | 〃 | `margin` / `padding` / `gap` with a non-zero px / rem / em (use `--sp-*`) |
| `ds-guard` `radius`, `shadow`, `zIndex` | 〃 | raw `border-radius` (`--r-*`), `box-shadow` / `text-shadow` (`--e1`…`--e3`), numeric `z-index` |
| `ds-guard` `important`, `idSelector`, `themeSelector` | 〃 | `!important`; selectors with `#id`; `.dark-mode` / `[data-theme]` / `[data-mode]` outside `variables.css` and `themes/` |
| `ds-guard` `inlineStyle` | 〃 | template `style="…"`, `style="…"` in JS strings, `.style.x =` writes other than `display`, `setAttribute('style')`. A style holding only custom properties (`style="--w:42%"`) is allowed |
| `ds-guard` `emoji` | 〃 | emoji in templates; `ui.*` keys with an emoji in `en.js` / `hi.js`, one row per area (`www/js/i18n/en.js#ui.cash`) |
| `ds-guard` `titleCase` | 〃 | Title Case `ui.*` labels (2–7 words) in `en.js`, one row per area |
| `ds-guard` `legacyClass` | 〃 + `tests/ds-legacy-classes.json` | uses of a legacy component class (registry: old class → its replacement) in `class="…"`, `className` and `classList.add/toggle` |

Scope: `www/css` (not `app.css`, `variables.css` or `themes/`), `www/index.html`, `www/templates`, `www/js`. `@media print` and the receipt files
(`rent-receipt.css`, `printer.js`, `receipt-drawing.js`, `rent-receipt.js`) stay out.

The lists (`"lists"` in the file) say which kinds of exception are legitimate:

| List | For |
|---|---|
| `print` | thermal-printer and printable-image canvases (black on white), like `@media print` and the receipt files the guards skip |
| `canvas` | chart colours drawn on `<canvas>` and the legend swatches that key them |
| `share-text` | text that leaves the app (WhatsApp day report, due reminders) where an emoji is part of the message |
| `standalone` | output that can't load `app.css` tokens: the exported HTML file, DevTools console styles |
| `js-state` | a template's initial `style="display:…"` that JS and tests read through `element.style` (the remaining test hooks) |
| `proper-noun` | Title Case that names a page or a theme |
| `off-scale` | a raw value with no exact token: a nearer token would change the look, so it waits for the page PR that owns the screen |
| `cascade` | an `!important` or `#id` selector that decides which rule wins today (the `#billing` layer); removing it needs its own cascade-checked PR |
| `visible-fix` | drift whose fix is a visible change (an emoji to swap for a sprite icon), left for the page PR |

Adding an entry is the exception, not the fix: first use the token, class or icon. Drift in a file that already exists on the base can't be
allowlisted at all: an existing entry may only go down, and a new entry for an existing file fails. Only a file that is **new in the PR**
(a new theme file, a new canvas chart) may get an entry, and it must say when it was added:

```
{"metric":"colour","file":"www/js/ui/new-chart.js","count":4,"list":"canvas","reason":"series colours drawn on the canvas","added":"#490"}
```

* `metric` is a ds-guard metric, `colour` or `type`; `file` is the path the failure message prints (i18n rows are `www/js/i18n/en.js#ui.<area>`,
  so a new i18n row is never new-file);
* `count` is the file's exact count, from the failure message;
* `list` is one of the lists above. A new kind of exception adds a list with a description, in the same reviewed PR;
* `reason` (20+ characters) says why this file needs it: which values, which output, why no token fits;
* `added` is the PR number (`#490`) or the date (`2026-11-14`). A justified new entry doesn't count towards its metric's total.

Reviewers treat a new entry like new drift that needs a justification. After you remove drift, lower the entries (an entry at 0 is dropped):

```
DS_ALLOWLIST=lower npx jest -i ds-guard colour-guard type-guard
```

Commit the lowered JSON in the same PR. Moving rules from an existing stylesheet into another existing one raises the destination's entry,
which the base check refuses: fix the moved drift in the same PR instead.

### One home per selector, no new family variants (NEW-07)

`ds-guard` also holds two counts of the audit's architect scanner in `tests/ds-components.json` (`tests/ci/ds-components.js`):

* `dupSelectors`: the selectors written in more than one stylesheet (each part of a selector list counts). Give a rule one home: the
  page's own file, or a token that `desktop.css` sets in its `:root` (as `--dialog-wide`). `desktop.css` keeps its desktop overrides
  of a page's base rule; nothing else may repeat a selector.
* `roots`: per component family (button, panel, hero / metric, tabs / seg, row / table, empty, dialog / sheet, toast, notice), the
  root names of the classes styled for it. New UI uses the shared component (`.app-dialog` / `.sheet`, `.notice`, `.seg`, `.row`,
  `.tag`, `.hero`, …) instead of its own `-sheet`, `-notice`, `-toggle`, `-row` or `-summary` class.

A name that is not listed fails; a listed name that is gone fails until `DS_ALLOWLIST=lower npx jest -i ds-guard` drops it. Against the PR
base the lists may only shrink: a new name needs an entry in `"exceptions"` (`"<selector>"` or `"<family>:<root>"`: a `reason` and
`added`, as above). NEW-07 took the duplicates from 88 back to 73 (72 before lane A added `.shell-notice`) and the dialog roots from 23 to 17 (18 with lane C's `dialog-actions-stack` and `printer-sheet-receipt`). Its second half (v761) moved hero / tabs / rows onto the shared components: hero roots 18 → 16 (Today › Cash has no hero of its own, `.cash-metrics` is the shared `.metrics`), tabs 20 → 14 (Today and Anomalies tabs are plain `.tabs` placed by their page, the theme preview draws the real `.seg`, History's Table view is a plain `.btn`), rows 40 → 38 (bill details rows are `.row`s), panels 23 → 22.
