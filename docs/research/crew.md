# Crew / staff pay: what other shop apps do

Checked on 8 Dec 2026 for the Crew audit (D-037). Only public pages; no account was opened.

| App | Staff and pay | Source |
|---|---|---|
| OkStaff (OkCredit) | Attendance per day, salary worked out with its breakup, advances and bonuses, WhatsApp alerts, salary report shared on WhatsApp. | youtube.com/watch?v=6yXcx-R68_8 ("OkStaff - Manage Salary & Attendance", read 8 Dec 2026); gobeunicorn.com/startup-ai-tools/okcredit (read 8 Dec 2026) |
| Khata Billing (staff module, paid plan) | Daily attendance (present, absent, half day, late), monthly salary from attendance, deductions and advances, advances adjusted in payroll, payslips as PDF or shared, a staff ledger. | khatabilling.com/services/staff-management (read 8 Dec 2026) |
| "Employee Attendance & Payroll" (Play Store) | Monthly and per-day wage staff, overtime rate per person, advances, loans, bonuses, payslips as PDF. | play.google.com/store/apps/details?id=app.attendance.staffpayroll (updated 18 Nov 2026) |
| Khatabook / Vyapar | Ledgers for customers and suppliers; staff pay is an expense entry (Khatabook's staff features are in its separate staff app). | khatabook.com/blog/khatabook-app-features (2020) |

**What a shop owner expects** (from the above): each person with their pay; paid / part-paid / due each month;
advances that come off the next pay; the history per person; a month's statement sent on WhatsApp; a joining
and a leaving date that count only the days worked. Bahi has all of these after D-037 (part months by days,
WP-13; Share), plus what the staff apps lack: each payment is one expense counted once in Money, Today and the
cash drawer (WP-12), never mixed with labour (मज़दूरी).

**Must-have for this shop, needs the owner** (each needs new stored fields, so a Firestore rules change, and
the rules are near their size budget):
- **Attendance** (present / absent / half day) and **daily wage**: the staff apps' main feature. A shop with
  monthly crew can work with part months (WP-13) and the month's pay changed with Edit; worth it only if some
  crew are paid by the day.

**Nice to have** (later, also rules changes): overtime, loans recovered in instalments (today an advance comes off
the next month's pay in full), a phone number and a note per member (Share would then open their chat), a push
reminder on pay day (Today's line already shows it), a printed or PDF payslip (WhatsApp text covers it).
