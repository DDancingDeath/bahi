# Online payments to suppliers

> **Status:** Proposal, not built; waiting on the owner's decisions below (10 Dec 2026)

## The problem

When a bill is to be paid online, a worker posts a photo of it in the family WhatsApp group with the
payee's UPI ID, QR or bank details. Any family member may pay it, so the same bill is sometimes paid
twice, and nobody has one reliable list of what is still to pay.

## What the owner wants

1. **Capture:** when a bill has an Online amount to pay, the worker fills in *how* to pay it: UPI ID,
   a photo of the QR (the app reads the UPI ID from it), or bank account + IFSC. The app remembers this
   per party, so next time it is filled in already.
2. **One list to pay:** every online payment to make is in one list: payee, amount, bill, who added it,
   when. Its states are **To pay → Being paid by X → Paid (UTR) → Checked**.
3. **Pay in one tap:** the person paying taps the item and their UPI app opens with the payee and
   amount filled in (or the bank details are shown, ready to copy).
4. **Never pay twice:** before paying, the person **claims** the item; everyone else sees "Being paid
   by (name), 10:42" and can't claim it. After paying, they enter or paste the UTR and it becomes Paid.
   An abandoned claim doesn't unlock by itself; the owner reviews it.
5. **Reminders:** while anything is To pay, the payers get a reminder every 30 min (in shop hours,
   adjustable) with what is waiting and the total. Reminders stop as soon as it is claimed or paid.
6. **WhatsApp:** the list to pay, and "paid ✓" updates, reach the family's WhatsApp, and people can ask
   "what's pending?" and get the list back.
7. **Check-off:** the owner marks Paid items as Checked against the bank statement (or the app does it
   by itself in the full version).

## What isn't possible as asked, and why

- **A "Netflix-style" request to my GPay can't pay a supplier.** A UPI collect request asks someone to
  pay the *requester*; Netflix uses an AutoPay mandate for its own charge. NPCI stopped person-to-person
  collect on 1 Oct 2025 and largely deprecated merchant collect from 28 Feb 2026. The usual replacement
  is a **UPI pay link or QR** (`upi://pay?pa=…&am=…&tn=Bill 123`) that opens the payer's UPI app filled
  in. Some apps may ignore the amount for personal UPI IDs, so typing it stays as the fallback.
- **A bot can't sit in the existing family WhatsApp group.** The official WhatsApp API can't read or
  post in a normal group. Unofficial bots (WhatsApp Web scripts) risk a number ban, so they are not for
  money. Official options: 1:1 chats with a business number (a bot with buttons), or Meta's Groups API
  (a group the business creates, at most 8 people, no buttons in groups). Meta also forbids full bank
  account numbers in messages, so send a Bahi link instead of the details.
- **Proof of payment:** a UPI app's "success" or a typed UTR is the payer's word. Real proof is the bank
  statement or a payout provider's confirmation.

## How to build it, in stages

### Stage 1: in the app, no new accounts, no cost (suggested first)

- A new **To pay online** list (a Today card and its own page). Bills with an Online amount go here.
- A party gets **payment details** (UPI ID, or bank + IFSC); **scan QR from photo** fills the UPI ID.
  These are contact data: never sent to Ask (the existing contact-scrub rule).
- **Claim** is a Firestore transaction. It works only online, so two phones can't both claim.
- **Pay** opens the UPI app with the `upi://pay` link, the amount and the bill reference. Bank details
  show with Copy buttons.
- **Mark paid** asks for the UTR (paste it from the UPI app). A repeated UTR, or a second payment on
  the same bill, is refused.
- **Reminders** use the app's existing phone notifications, every 30 min in shop hours, to the people
  allowed to pay. They stop on claim.
- **WhatsApp** for now: a **Share list to pay** button posts a text with a link into the family group,
  and each Paid can post "✓ Paid ₹12,500 to X, UTR …" to the group with one tap.
- The owner's **Checked** tick against the bank statement.

### Stage 2: WhatsApp bot (small monthly cost)

- A WhatsApp Business number through a provider (AiSensy, Interakt, WATI: about ₹1,500–2,800 a month
  plus about ₹0.12–0.15 a message), or Meta's Cloud API directly.
- A 1:1 bot per family member (they opt in): "Pending" gives the list with **Claim** and **Paid**
  buttons that link back to Bahi. Reminders are utility templates.
- Or a group the business creates (at most 8, Groups API) where the bot posts the list and updates.
- Needs a server piece (Cloud Function or Apps Script) for the webhook. A reminder every 30 min is about
  20 a day per person, roughly ₹70–90 a month per person at current rates; batch them into one message.

### Stage 3: automatic payouts (needs a business current account)

- A payout provider (RazorpayX, Cashfree Payouts) pays the supplier's UPI ID or bank account from the
  shop's account. Fees are typically ₹4–15 a payout plus GST; some plans add a monthly fee.
- One idempotency key per bill makes a double payment impossible on the provider's side. An approval
  step means the worker asks and the owner approves. Status, UTR and webhooks are real proof, so no
  manual check-off is needed.
- Needs KYC and onboarding, keys kept on a server, and careful testing. This is the closest to
  "Netflix-like".

Stages 2 and 3 need server code and paid services, which the current non-goals rule out
([PRD.md §6](../project/PRD.md#6-non-goals), D-001, D-016); they would need a new decision.

## Decisions needed from the owner

1. Start with **Stage 1** (free, in the app, stops double payment), then decide on Stage 2 or 3?
2. **Who may pay:** the owner and chosen family members only (a new "Pay online" switch in Roles &
   access)?
3. **Reminders:** every 30 min, 9:00–20:00, to the people allowed to pay?
4. **Purchases only**, or also refunds and advances to customers?
5. May a worker add bank details, or only the owner and managers?

**Sources:** research of 10 Dec 2026: NPCI circular 220; PayU's collect deprecation note; Meta's Groups
API and pricing docs; WhatsApp Business policy; RazorpayX and Cashfree payout docs and pricing.
