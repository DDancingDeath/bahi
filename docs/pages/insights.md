# Insights (To do, Items, Parties, Seasons)

Part of the [owner guide](../owner-guide.md) (one file per page). Hindi: [insights.hi.md](insights.hi.md). The codes in brackets are spec IDs in [calculations.md](../calculations.md).

The **To do** list is headed with the chosen period ("To do: 1–8 Dec 2026"): its low-profit and
sold-below-cost cards are for that period; overdue dues and stock-up are for now. It shows grey rows
until stock, month snapshots and the season calendar have loaded, so no card changes after it opens.
The period row matches Money's (‹ period › 📅); it is hidden on Seasons › Calendar and Rate trends,
where it does nothing. "Compare with…" and saved ranges sit behind the ⚙ button, on Items only.

| On screen | How it is worked out |
|---|---|
| Item sales and profit (I1, I2) | Per item: sales, cost, profit, profit per ₹100 (at most one decimal, ₹8.9); split retail / wholesale. On a phone the "vs last year" column is left out so the table fits. An item with any kg sold beyond its stock shows **Cost not known** instead of a profit, and "—" per ₹100. |
| Sales by customer, purchases by customer ("Purchase customers") (I3, I4) | Per party: totals, bills, last bill. "Stopped coming": bought in each of the same 3 months last year, and no bill for 60 days. |
| Season index (I5) | Kg sold in a month ÷ the item's average monthly kg, over the last 24 whole months (the running month is left out); 1.5 or more is busy. |
| Low-profit items (I7) | Sales of ₹5,000 or more with under ₹3 profit per ₹100, or a loss. |
| Sold below cost (I8) | Sales whose value was below their cost. When the cost may be mistyped (a purchase rate 5× the Rates page or more, stock added without a rate, or sold beyond stock), no loss is shown: one card says "Cost uncertain for …" with a button to the doubtful bill or to Stock (2026-12-04). |
| Stock up before the season (I9) | Busy month within 8 weeks and stock that won't last until then + 4 weeks. |
| Purchases by item (I11) | Under Parties › Purchase customers, **By item** (your decision, 8 Dec 2026: purchases in one place; Items is sales only): per item, kg and **Purchases**, the purchase value after labour, paid or not. The Purchase customers table uses the same "Purchases", the one name for it on Money, Insights and Statements. |
| Overdue parties (I10) | Parties with bills **more than 30 days old** still owing, and the ₹ on those bills only (OVERDUE, owner decision, 8 Nov 2026); the same ₹ as "Overdue (> 30 days)" on Dues. |
| Top-5 share (I12) | The five biggest parties' share of the period's total. |
| Trends, Product traffic (RT, PT) | The actual rate from bills (solid line) and the rate set on Items & rates (thin line), with kg bought and sold, per day, week or month. Tap, or hover, for the values; range chips 1M–All, pinch or drag to zoom. Up to three one-line callouts: margin per kg, sold below your rate, buying rate moved since the rate was set, cheapest months (RT1–RT4, RT-INS). Product traffic compares the running month on the same days ("vs 1–8 Nov"), as on Money; a column is left out when that month's bills are not on the phone. |
