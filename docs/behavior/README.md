# Behavior spec

> **Status:** Living spec · **Owner:** Hitesh (owner) · **Describes:** main as of 59933181 (10 Dec 2026) · **Decision:** D-089

**What this is:** the list of how Bahi is **supposed to behave today**, one numbered entry per
behavior: what the user sees, what happens when they do something, who can do it, the defaults,
limits, wording, ordering and rounding. It is for agents (and people) who change or review the app.

**What it is not:** architecture or code design (see [ARCHITECTURE.md](../project/ARCHITECTURE.md)),
the reasons behind decisions (see [DECISIONS.md](../project/DECISIONS.md)), how numbers are
calculated (see [calculations.md](../calculations.md), which wins for the formula), or the shop's
help pages (see [pages/](../pages/), written for the owner in English and Hindi).

## Files

| File | Area | IDs |
|---|---|---|
| [access-and-settings.md](access-and-settings.md) | Sign-in, team, roles & access, Settings, nav, app shell | `B-ACC-*` |
| [billing.md](billing.md) | Sale, retail and purchase bills, drafts, print, receipt, edit, delete, voice, photo weights | `B-BILL-*` |
| [today-cash-money.md](today-cash-money.md) | Today, cash day, Expenses, Money, labour | `B-CASH-*` |
| [parties-dues-statements.md](parties-dues-statements.md) | Parties, Outstanding, payments, statements, reminders, recurring bills | `B-DUE-*` |
| [items-stock-rates.md](items-stock-rates.md) | Items, stock, stock checks, rates, rate trends, anomalies | `B-STK-*` |
| [history-insights-ask.md](history-insights-ask.md) | History, Insights, Ask, Needs attention, health, exports | `B-INS-*` |
| [rentals.md](rentals.md) | Rentals: units, tenants, rent, meters, deposits, receipts, reports | `B-RENT-*` |
| [crew-notifications-offline.md](crew-notifications-offline.md) | Crew, notifications, offline and sync, read limit, updates, install, errors | `B-APP-*` |

Possible bugs found while writing the spec: [suspects.md](suspects.md).

## Entry format

```
### B-<AREA>-NNN <short name>
- **Behavior:** what the user does and what happens; exact labels, defaults, limits, edge cases.
- **Who:** which roles or people.
- **Status:** `Decided` (owner decision: D-NNN, PR or issue) or `As built` (no recorded decision).
- **Source:** PR(s) and the main file(s).
```

- **Behavior** says what the user sees and what happens, not how the code does it; file paths,
  functions and stored fields go only in **Source**.
- **`Decided`**: the owner chose this. It is the expected behavior.
- **`As built`**: this is how the app behaves and is the expected behavior until someone changes
  it, but nobody recorded a choice. It is open to a suggestion, not a bug report.
- IDs are never reused or renumbered. A removed behavior keeps its heading with
  `**Status:** Removed (D-NNN / #PR)` and one line on what replaced it.
- One behavior is written down once. Another area that needs it names its B-id instead of
  describing it again; an entry folded into another keeps its heading and only
  "See B-XXX-NNN.".
- `Decided` needs a record of the owner's choice: a D-number, an issue or PR where he asked for or
  approved it, or his words quoted in a doc (e.g. a page doc's "owner decision 2026-12-04"). A PR or
  spec ID alone (a formula ID, a UX-audit item) is not one: that entry is `As built`.

## Rules for agents

1. **Changing behavior.** A PR that changes what the user sees or what happens (not only a code
   refactor) updates the matching entries here **in the same PR**: edit the entry, add a new one
   for a new behavior, or mark a dropped one `Removed`. Cite the PR in `Source`. Set `Status` to
   `Decided` (with the D-number, issue or PR) only when the owner asked for or approved the change
   (an issue, a PR comment or his message quoted in the DECISIONS entry); otherwise it is `As built`.
2. **Before changing behavior,** read the entries for the area. If the change contradicts a
   `Decided` entry, say so to the owner first; don't quietly undo his decision.
3. **Reviewing the app or a PR.** Don't report a behavior that matches a `Decided` entry as a bug
   or a finding. If you think the decision is wrong, you may raise it once as a **question**,
   citing the B-id, and only when it risks money, data loss, security or the law. An `As built`
   behavior may be raised as a suggestion (cite the B-id), not as a defect. A behavior that
   **differs** from this spec is a real finding: the code or the spec is wrong.
4. **Bugs aren't blessed by being written down.** If the spec describes something that loses
   money or data, breaks a permission or contradicts [calculations.md](../calculations.md) or
   [firestore.rules](../../firestore.rules), report it as a bug.
5. **Precedence.** For a number's formula, [calculations.md](../calculations.md) wins; for who may
   read or write what, [firestore.rules](../../firestore.rules) wins; for the reason, DECISIONS.md.
   This spec must agree with them; when it doesn't, fix the spec in the same PR.
