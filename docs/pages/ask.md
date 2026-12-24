# Ask

Part of the [owner guide](../owner-guide.md) (one file per page). Hindi: [ask.hi.md](ask.hi.md). The codes in brackets are spec IDs in [calculations.md](../calculations.md).

**Ask works only online, through Google's Gemini (ASK-9).** Type a question in English, Hinglish or Hindi:
"how is my business doing?", "aaj ki bikri", "Ramesh ka baaki", "chawal ka stock", "which items gave the most
profit last month?", "how do I record a due payment?". Gemini looks up the shop's own figures on this phone
(the same as Money, Dues, Stock and Insights) and the owner guide, and answers in a few short points with buttons
to the page. Every ₹, kg, % and date in its points is the app's own figure: Gemini can only point to a figure the
app gave it, it can't write one of its own; anything else is left out. A small "AI" mark with ⓘ shows on its
points. It never changes anything. Phone numbers, addresses and other contact details are never sent, and bill
notes and remarks are not sent either. Offline the box is greyed out and says that Ask needs the internet; the
rest of the app works as always. When it can't answer (a limit, Google's free limit, too slow, figures it
couldn't check) it says why, with **Try again** where that helps.

**The app's own answers.** For today's sales, purchases or business expenses (ASK-1), one party's due (ASK-2),
the total to receive and to pay (ASK-3), one item's stock (ASK-4), item reports (ASK-5, ASK-6, ASK-7) and why the
cash is short (ASK-8), the app shows its own answer under Gemini's points, with the same figures as its page.
When a name matches more than one party or item, it lists them instead.

**Item purchases and sales (ASK-5, ASK-6, #415).** Ask which kinds of an item were bought or sold, how
much and at what average rate: "lah kitna kharida ab tak", "pichle mahine chawal ki kharid",
"लाह की किस्में कितनी खरीदीं". Every item whose name has that word counts (Lah Kusmi, Rangeeni
Lah, लाह, लाख कदकी, old archived items and names typed on bills too; "lah" and "lakh" / "लाख" are
the same word here); a name that only starts the same ("Lahsun") is listed as not counted. The period is today,
this or last month, year or financial year, from the start of last month or year till today, or all time. Sales
work the same way, retail and wholesale or only one. Name a party to see only its bills ("Ramesh se lah kitna
kharida", "Ramesh ko kya kya becha"). Group by party ("lah kisko becha") or by month ("mahine wise"). Under each
report, the **Bills**, **Period** and **Group by** choices change it, and the kind buttons turn kinds on or off.
Each kind shows its kg, average rate (total amount ÷ total kg) and amount, plus the total after labour, the same
figures as Insights › Items, adding up to Money's purchases. **Excel** saves a Summary sheet and one sheet per
kind (bill no., date, kg, rate, amount, labour, after labour, and a totals row); **CSV** saves the same sheets in
one file; Excel is made on the phone. When the period goes back before the bills on this phone, Ask says how many
bills it would read and loads them only when you confirm (once per session; the free limit is 50,000 reads a day
for the whole shop). Meanwhile it shows a **quick figure** for the kinds asked about (ASK-7): kg, average rate and
amount per kind from Insights › Seasons' stats, at once and with no bills read. It is kg × rate before labour, so
it can differ a little from the bill-by-bill figure; it is not shown for one party's bills or for a report by
party or month. Changing a report by hand removes Gemini's points above it (they were about the report as it was).

**Why is the cash short? (ASK-8, #558, owner only).** Ask "aaj cash kam kyon", "why is today's cash
short?" or "कल का कैश क्यों नहीं मिला" after the cash is closed with a count. Ask shows the day's
expected cash, the count and the difference, then the bills that could explain it, most likely first:
a bill whose money is not all marked as cash, online or due, a bill cancelled with cash on it and not
entered again, a bill saved twice, and bills or expenses that changed after the close. Each one says what the
difference would become if it were the cause, and its bill number opens that bill, as in History. Then the best
explanation, one question per bill to ask the worker, and an expense that looks like paying a bill's due while the
bill still shows the due. A difference under ₹50 is normal. It checks today, yesterday or the day before, from what
is already on this phone (no data read); when this phone has no copy of that day it says so (open Cash). For an
older day open Cash.

**Read answers aloud.** The **Read answers aloud** switch under the box (per phone, off at first) reads each new
answer's short summary aloud with Gemini's voice, in Hindi or English. Each answer has **Listen** (it is made once,
then replayed with no new request) and **Stop**. Only the summary is sent to make the voice, and it gets the same
checks as the points (no figure of its own, no contact details); when nothing in it can be checked it says "The
answer is on the screen." Leaving Ask, a new question or signing out stops it.

**Speak a question.** Tap the **mic** next to the box and speak (Hindi, English or both); it stops by itself when you
pause, or tap it again when done: while it listens it is a **Send** button (at most 15 seconds). "Writing down your question…" shows while Gemini writes it
down; then it is asked and its answer is read aloud (whatever the switch). **Don't say phone numbers or addresses:**
the sound of your question goes to Google to be written down. It is not kept, and the app removes any phone number,
e-mail, UPI id or address from the written question before it is shown, asked or read aloud. The mic needs the
internet and Ask allowed; the first time, the phone asks to allow the mic.

**When it can't answer** it says why: no internet, today's questions used up, Google's Gemini busy (try again in a
minute), Google's limit used up, Ask not set up for the shop, turned off by the owner, too slow, or figures that
couldn't be checked. The owner sees the details of each failure in Diagnostics › Errors. The mic says why it can't
start too: not allowed, no mic, the mic busy with a call or another app, or (in an Android app built before this fix)
that the next app update fixes it.

**Limits on this phone, per person.** 100 questions a day (the count shows when fewer than 15 are left), 60 voice
calls a day (writing down a spoken question and reading an answer aloud each count one), and at most 15 requests to Gemini a minute from this phone for everything together (a question is
2 to 4, a spoken question 1 more, a spoken answer 1). "Allow Ask on all phones" (owner, Settings › Billing tools) turns Ask off on every phone
at once; Ask then says the owner turned it off.

**Who sees what.** The owner can ask anything. Others get the answers their pages show them: today's totals with
Today, dues with Dues, stock with Stock (members see "available" above 100 kg), and a manager with Statements the
item reports in kg and bill counts only (no amounts, rates or Excel), from the bills on their phone within the days
back History allows; a longer period needs the owner. Gemini is never given any other tool for them.

**The Ask button** in the bar at the top of every page (left of the bell) opens Ask with the box ready; opened from
Stock, the box says "Ask about stock…". The suggestions under the box are one row you can swipe; they hide once
there are answers and come back after **Clear**.
