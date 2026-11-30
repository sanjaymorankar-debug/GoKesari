# Franchise fee: pay in full or in instalments (EMI)

Owner's request, 30-Nov-2026: offer the franchise zone fee upfront (card, UPI, net
banking or any method the payment page shows), or as a 25% advance with the rest
in monthly instalments. Both the zone amount and the instalment choices are
admin settings, and the owner asked for 3 and 6 instalments.

## What the buyer sees

At checkout (`/franchise/book`), below the price, the buyer picks one of these:

- **Pay in full now:** the total with GST, as before.
- **₹X advance now + 3 monthly instalments of ₹Y**
- **₹X advance now + 6 monthly instalments of ₹Y**

There is no extra charge: the instalments add up to the same total. The last
instalment absorbs any rounding.

Once the advance is paid, the zones go live exactly as they do after a full
payment. `/franchise/my` then shows the schedule and a **Pay instalment n**
button. Each instalment is its own gateway payment, and the buyer can use any
method.

## Settings (Admin → Franchise → Settings)

Every save is a new config version with a reason, and it is audited.

| Setting | Default |
|---|---|
| Launch-offer zone fee for every zone (blank = each zone's own fee) | ₹1,50,000 |
| Offer payment in instalments | **Yes** on test.gokesari.com and gokesari.com (migration 0239; owner, 30-Nov-2026). Code default **No** elsewhere |
| Advance (% of the total with GST) | 25% |
| Instalment choices after the advance | 3, 6 |
| Days between instalments | 30 |
| Days late before the franchise is suspended | 7 |
| Days late before the zone is released | 30 |

A booking keeps the schedule it was made with. Changing a setting affects new
bookings only.

## Rules

These are the defaults I chose. The owner can change each one.

1. **Commission:** the owner's commission is earned as usual while instalments
   are due, but it is not paid out. The monthly payout carries it forward with
   the reason "held: franchise fee instalments still due" and pays it with the
   first payout after the last instalment.
2. **Reminders:** one reminder 3 days before each due date, then one a day from
   the due date.
3. **Suspension:** 7 days late, the franchise is **suspended**. Paying the
   overdue instalment makes it active again automatically.
4. **Release:** 30 days late, the zone is **released**. The franchise is
   terminated, its codes are closed, the remaining instalments are cancelled,
   and the money already paid is kept. The booking screen says this before the
   buyer pays.
5. **Refunds:** an admin refund of the booking cancels the instalments still due.
6. **Lost zones:** a late advance that loses a zone gets a proportional refund
   of the advance, and the remaining instalments shrink to match.
7. **Renewals** are always paid in full.

## Technical

- **Migration** `drizzle/0239_franchise_instalments.sql`:
  - new columns `franchise_bookings.instalment_count` and `fully_paid_at`;
  - new table `franchise_booking_instalments` (seq 0 is the advance).
  - Rollback: `scripts/rollback-0239-franchise-instalments.sql`.
- **Service** `src/server/franchise/instalments.ts`; the split is in
  `src/lib/franchise-instalments.ts`.
- **Payments:** every payment, the advance included, is a `FRANCHISE_FEE` intent
  on the booking. The capture handler tells a later instalment from the advance
  by the intent id stored on the schedule row.
  - An amount that does not match, or money for a cancelled instalment, is never
    applied silently. It is flagged for support.
- **APIs:**
  - `POST /api/franchise/bookings/:id/pay {instalments?: 3|6|null}`
  - `POST /api/franchise/bookings/:id/instalment`
- **Scheduled job:** the 5-minute franchise job runs `sweepInstalments`.
- **Tests:** `tests/integration/franchise-instalments.test.ts`.

## For the CA

Each instalment is a separate receipt of money. GST on an advance for a service
is due when it is received, so every instalment needs its own tax document. The
owner switched EMI on for gokesari.com on 30-Nov-2026; the CA should still
confirm how the instalment receipts are invoiced.
