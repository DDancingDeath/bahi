# Ask

Part of the [owner guide](../owner-guide.md) (one file per page). Hindi: [ask.hi.md](ask.hi.md). The codes in brackets are spec IDs in [calculations.md](../calculations.md).

Type a short question, in English, Hinglish or Hindi: "aaj ki bikri", "Ramesh ka
baaki", "kul baaki", "chawal ka stock". The answer comes from the data already on
this phone (it works offline and needs no internet or online service) and always
equals the page it links to: today's sales, purchases or business expenses
(ASK-1), what one party owes or is owed (ASK-2), the total to receive and to pay
(ASK-3), and one item's stock (ASK-4). When a name matches more than one party or
item, Ask lists them instead.

**Item purchases and sales (ASK-5, ASK-6, #415).** Ask which kinds of an item were bought or sold, how
much and at what average rate: "lah kitna kharida ab tak", "pichle mahine chawal ki kharid",
"लाह की किस्में कितनी खरीदीं". Every item whose name has that word counts (Lah Kusmi, Rangeeni
Lah, लाह, लाख कदकी, old archived items and names typed on bills too; "lah" and "lakh" / "लाख" are
the same word here); a name that only starts the
same ("Lahsun") is listed as not counted. The period is today, this or last month, year or
financial year, from the start of last month or year till today ("pichle saal se ab tak"), or
all time ("ab tak", "till today"); without one it is this month. Sales work the same way:
"chawal kitna becha is mahine", "thok me chawal kitna becha" (wholesale only), "khudra" (retail
only). Name a party to see only its bills: "Ramesh se lah kitna kharida", "Ramesh ko kya kya
becha" (every item Ramesh bought). Group by party ("lah kisko becha", "party wise") or by month
("mahine wise", "har mahine"). Under each answer, the **Bills**, **Period** and **Group by** choices change it, and
the kind buttons turn kinds on or off (for example add one listed as not counted). Each
kind shows its kg, average rate (total amount ÷ total kg) and amount, plus the total after
labour, the same figures as Insights › Items, adding up to Money's purchases. **Excel**
saves a Summary sheet and one sheet per kind (bill no., date, kg, rate, amount, labour,
after labour, and a totals row); **CSV** saves the same sheets in one file. Excel works offline
too: the app keeps its own copy of the Excel writer on the phone. When the period goes back before the bills
on this phone, Ask says how many bills it would read and loads them only when you confirm
(once per session; the free limit is 50,000 reads a day for the whole shop). Meanwhile it shows
a **quick figure** for the kinds asked about (ASK-7): kg, average rate and amount per kind from
Insights › Seasons' stats, at once and with no bills read (a few reads, about one per kind and year).
It is kg × rate before labour, so it can differ a little from the bill-by-bill figure; it is not
shown for one party's bills or for a report by party or month.

**Why is the cash short? (ASK-8, #558, owner only).** Ask "aaj cash kam kyon", "why is today's cash
short?" or "कल का कैश क्यों नहीं मिला" after the cash is closed with a count. Ask shows the day's
expected cash, the count and the difference, then the bills that could explain it, most likely first:
a bill whose money is not all marked as cash, online or due, a bill cancelled with cash on it and not
entered again (a cancelled bill that was entered again is fine and not shown), a bill saved twice, and
bills or expenses that changed after the close. Each one says what the difference would become if it
were the cause, and its bill number opens that bill, as in History. Then the best explanation, one
question per bill to ask the worker, and an expense that looks like paying a bill's due while the bill
still shows the due (open Dues to record it there). A difference under ₹50 is normal: Ask says nothing
unusual. It checks today, yesterday or the day before, from what is already on this phone (no internet
needed, no data read); for an older day open Cash. These are the app's own checks, with no AI.

**AI answers (ASK-9, owner).** Turn on Settings › Billing tools › **AI answers on this phone** (off at first). Then,
online, every question goes to Google's Gemini first: "how is my business doing?", "which items gave the most
profit last month?", "how do I record a due payment?", in English, Hinglish or Hindi. It looks up the shop's own
figures (the same as Money, Dues, Stock and Insights) and the owner guide, and answers in a few short points with
buttons to the page. Every ₹, kg and % it writes is checked against those figures; anything else is left out. A
small "AI" mark with ⓘ shows on its answers. It never changes anything. Phone numbers and other contact details
are never sent. At most 50 a day on this phone (the count shows when fewer than 10 are left). Offline, at the
limit or when it can't answer, Ask answers by itself as before, or says "Couldn't answer offline." with a few
suggestions. "Allow AI on all phones" (owner) turns it off on every phone at once.

**The Ask button** in the bar at the top of every page (left of the bell) opens Ask with the box ready; opened from
Stock, the box says "Ask about stock…". The suggestions under the box are one row you can swipe; they hide once
there are answers and come back after **Clear**.

**Ask by voice, hear the answer.** Tap the 🎤 next to the box and say your question (in the app's language:
Hindi or English, Hinglish works in English); it is written in the box as you speak, then asked when you pause (tap
🎤 again to stop sooner). An answer to a spoken question is read aloud: a short summary, one or two sentences of what
the answer shows (never a table, list of figures or contact details). **Read answers aloud** under the box (per
phone, off at first) reads typed answers too. Each answer has **Listen** (say it again) and **Stop**. The mic shows only
where the phone can listen (the Android app asks for the microphone once); the voice uses only a voice installed on
the phone, so nothing is sent to read it, and **Read answers aloud** and **Listen** are hidden when the phone has none
(often in the Android app). In the browser the mic may need the internet.

**Managers** with Statements on see the same reports in kg and bill counts only (no amounts or
rates, no Excel), from the bills on their phone; a longer period needs the owner.
