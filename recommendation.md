# #92 Simpler Stock, Finance and Reports screens: sign-off recommendation

_Read-only review of `main` at `4a4b480` (6 Nov 2026). CI, E2E and Migration E2E pass on this commit. No comments, labels or PRs were changed._

## Verdict

**Stock: sign off now. Money and Insights: sign off after 6 small fixes.**

The maths is in good shape. Every figure on these screens has a spec ID in `docs/calculations.md`, and a test fails if any Money or Insights figure has no oracle test. The wording mostly avoids accounting terms, and the Hindi is correct ("kg" everywhere, no "staff"). The remaining problems are layout and wording on a phone:

- On Money and Insights, the sticky header takes up over half of a phone screen.
- The Worth tab, which shows where things stand now, still sits under a period picker. That breaks AC 1.
- You can't see today's profit in one tap.
- Insights › To do is headed "This week", but its cards use the period picker.

Each fix is small, and none of them is about colours or spacing.

## What #92 asked for, and what `main` does

Finance, Reports and Analytics were replaced by **Money** (Profit / Cash / Spending / Worth), **Insights** (To do / Items / Parties / Seasons) and **Statements** (PR #25 design, #33, #34, #41). Stock was simplified in PR #278 (`Refs #92`). Later work: #140, #250, #279, #308, #322, #324, #339, #340, #347, #348.

| # | Acceptance criterion | Status | Evidence |
|---|---|---|---|
| 1 | Finance shows where things stand now (no period selector); Reports shows a period's performance | **Partly** | Scope changed: Money has the period tabs (Profit, Cash, Spending) plus a "where things stand now" tab (Worth). But Worth still shows the period picker, the ‹ › arrows and the compare bar. If you pick a period whose bills are not loaded, the whole page, Worth included, is replaced by "Bills of {period} are not loaded" (`money.js` `render()` → `renderNotLoaded`, which hides `#moneyBody`). → Fix 1 |
| 2 | Numbers checked by oracle tests | **Met** | `metric-registry.test.js` fails if any M*/I* figure has no spec row or no test in `tests/oracle/business-metrics.test.js`. `tests/oracle/screens.test.js` checks the Stock rows and the S7/S4 summary card, Money (M1–M16, Worth terms = S4/O3/O4, accounts) and the Insights I2/I12 shares. Mutation scores: finance-calc 89 %, business-metrics 92 % / 91 % |
| 3 | Each screen ships separately with owner sign-off | **Pending** | That is this decision |
| 4 | Both profit figures shown, each with a caption | **Mostly** | Profit (M6, from sales made) is on Money › Profit. Net money in (M14, cash) is on Money › Cash, where a takeaway explains the gap: "Money in is below profit because ₹X … is still owed to you". The Profit tab has no such caption. → Nice-to-have 8 |
| 5 | Every screen has empty, loading, error and stale states | **Mostly** | **Stock:** all four ("Stock updating…", "No stock yet" + "Set opening stock", "Failed to load stock data", the approximate-stock note). **Insights:** no sales/bills/purchases, seasons loading/unavailable, older bills not loaded. **Money:** not loaded, stale months, accounts loading/error. Gaps on Money: no "No sales yet" state (the design asks for one, `insights-redesign.md` §5.2), and while the drawer cash is loading or has failed it shows ₹0. → Fix 5, Nice-to-have 8 |
| 6 | Predictions moved below actuals | **Met** | To do order: overdue dues → sold below cost → low profit → stock up (forecast) → links. The old "Today's Cash Prediction" is gone |
| 7 | "Labour" stat renamed to Business expenses | **Met** | M4 "Business expenses / दुकान के खर्च". Labour is a separate line: "Labour on purchases (not in cost)" |
| 8 | Simpler Stock | **Met** | #278: a summary card (items, kg, value) and compact rows with the kg in large green text |

## Screen by screen

Screenshots: `Q:\aadhat\review-92\shots\*.png` (393 × 727, the Pixel 5 size Playwright uses). **These are layout renders, not the live app.** I couldn't run the repo's E2E harness because it needs the Firestore emulator, which needs Java 21, and Java is not installed on this host. Instead, `shots\mk.js` loads the real `main` templates and `css/app.css` in Chromium, fills in sample figures by hand, and measures the layout (`shots\measurements.json`). In the real app the top bar sits above all of this, so the real screens are slightly worse than these renders.

| Check | Stock | Money | Insights |
|---|---|---|---|
| (b) Key question answered in ≤ 1 tap / 5 s | ✅ "How much of each item": kg is the big green number on each row, with totals in the card at the top (`stock-phone.png`) | ⚠ This month's profit: yes, but the hero starts **478 px down a 727 px screen**. Today's profit: **no.** There is no Today/This week choice, so it takes Choose dates… → From → To → Show (4+ taps), and the Today page has no profit figure. Net worth / cash: 1 tap (Worth), hero at 478 px | ⚠ "Who owes me": first card, about 420 px down. The "This week" heading contradicts the "This month" period shown just above it |
| (c) Numbers / sections on first view | 3 in the card, 1 low-stock line, about 2½ rows × 3 numbers (about 11). Fine | 4 tabs, the period row and 4 compare/share controls, then the hero (profit, 2 % changes, profit repeated in the takeaway). The "How we got here" breakdown (7 numbers, profit shown a 3rd time) is below the fold. **The sticky header is 398 px (55 % of the screen)**, so after scrolling only about 330 px of figures is visible | 4 tabs, the period row, the compare bar and "Save range". **The sticky header is 348 px.** Up to 7 cards follow |
| (d) Jargon EN / HI | EN fine. HI fine, uses kg. "आइटम" here vs "माल" on Insights. The Not selling list prints the English word **"avg"** in Hindi | EN: "Cost of goods sold", "Gross profit", "Bad debts", "Stock movement (check line)" are accountant words (HI is plain: "बेचे माल की लागत", "माल पर मुनाफ़ा", "डूबा उधार"). No "staff" anywhere, no "किलो" | EN "₹ lost: ₹1,260" (double ₹). Otherwise plain |
| (e) Money format | One formatter (`formatRupees`/`formatAmount`/`formatRate`/`formatKg`, guard rule `inline-rupee-format`). Value shown as "≈ ₹…" (approximate) | Consistent Indian grouping, takeaways included. Worth "To pay" uses a hyphen "-₹" but account debts use "−" | "What you bought" kg uses `roundTo`, not `formatKg` (no 1,000s commas) |
| (f) Empty / loading / error / stale | ✅ all four | ⚠ No "no sales yet" state. Drawer term shows ₹0 while loading or after a failed load | ✅ |
| (g) Wrong or confusing figures | None. S1–S5, S7 have oracle tests | **Worth under a period picker** (changing the period changes nothing, or blanks Worth). **Drawer ₹0** is counted into net worth when the drawer sessions are loading, failed, or the last count was more than 30 days ago (`drawerSessions()` reads 30 days). Label: "not counted lately" | **To do: "This week"** heading, but I7/I8 use the chosen period (this month, last year, …) |
| (h) Hidden things the owner likely needs | — | Today's / this week's profit (above) | — |

## Fixes

### Must fix before sign-off (6, all small)

| # | Screen | What | Why | Size |
|---|---|---|---|---|
| 1 | Money › Worth | On Worth, hide the period row and the compare bar, and always draw Worth, even when the chosen period's bills are not loaded. Title it "Today" / "आज की स्थिति" | AC 1 ("position, no period selector"). Today, changing the period changes nothing or blanks net worth | S |
| 2 | Money + Insights (phone) | Make only the tabs and period row sticky. Put "Also compare with / Save range / WhatsApp / Print" behind one closed **"Compare & share ▾"** button | The sticky header is 398 px of a 727 px screen (348 on Insights). Profit, net worth and the dues cards start below half the screen, and while scrolling only about 330 px shows figures. This is layout, not colour/spacing, but tell the visual-refresh PR because it touches the same header CSS | S–M |
| 3 | Money (and the shared period menu) | Add **Today** and **This week** (Monday start, decision #76) presets, each compared with the previous day/week. Add them to the PERIOD spec with tests | "Today's profit" is one of the owner's key questions. Now it takes 4+ taps through Choose dates…, and the Today page has no profit figure | S–M |
| 4 | Insights › To do | Either fix the To do figures to a stated window and hide the period row on that tab, or drop the "This week" heading and add "in {period}" to the below-cost and low-profit lines | A "This week" heading under "November 2026 · This month" contradicts the cards | S |
| 5 | Money › Worth | While the drawer cash is loading, failed to load, or has no count in 30 days, show "—" with "loading" / "couldn't load" / "not counted in 30 days", and leave it out of net worth with a caveat, as accounts already do | Today ₹0 is shown and added, so net worth can quietly be too low. It is the "cash position" answer | S |
| 6 | Stock › Not selling | Translate the hard-coded "avg {rate}/kg" (`stock.js:604`) with an i18n key | English text in the Hindi UI | S |

### Nice to have (can follow sign-off)

| # | Screen | What | Size |
|---|---|---|---|
| 7 | Money / Insights (EN), Stock + Insights (HI) | Plain-word batch: "Cost of goods sold" → "Cost of what was sold", "Gross profit" → "Profit on goods", "Bad debts" → "Dues written off", "Stock movement (check line)" → "Stock check", "₹ lost: ₹X" → "lost ₹X". Use one Hindi word for item ("माल" or "आइटम") on Stock and Insights | S |
| 8 | Money › Profit, Insights › Items | One caption under Profit: "Counts sales made, also on credit. Cash that came in → Cash". A "No sales in {month} yet" empty state (§5.2). "What you bought" kg through `formatKg`. One minus sign on Worth | S |

## Owner questions to answer when signing off (not code)

- **Labour in cost** (`insights-redesign.md` §11 Q2): profit currently leaves out labour on purchases and shows it on its own line under Spending. Confirm, or ask for it to be counted in cost.
- Stock's member view shows "Available" above 100 kg and hides value, as decided earlier. Confirm this is still wanted.
