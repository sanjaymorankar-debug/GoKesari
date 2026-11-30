# Free-trial registration coupon (30-Nov-2026)

Owner request, 30-Nov-2026: a shop-registration coupon that gives a free trial of a set number of days (30, 50,
60, 90…). After the trial the shop owner **must** pay the normal yearly registration fee. If they don't, the shop is
suspended. Migration `0242_registration_trial_coupon`.

## Admin

Admin console → Registration fee → **Registration fee coupons** → New coupon → Type **Free trial (days)**.

- Enter any number of days from 1 to 366, or use the quick buttons (30 / 50 / 60 / 90 days).
- Same limits as the other coupons: start / expiry, total uses, uses per owner, on / off. Every save is audited
  (`registration_fee_coupon.saved`).
- **Cannot be reused.** Each code is unique (unique index). A free trial is given **once per shop-owner account and
  once per business (PAN)**, whichever trial code is used. Closed shops count too. The same GSTIN cannot be
  registered by a second account in any case. A registration counts as a use from the moment its fee step is settled,
  even before its shop exists, so two owners can never both take a coupon's last use. The ₹0 fee step is settled
  under the coupon's row lock.

## Owner (onboarding v2 / v3 fee step)

1. On the fee step, under "Coupon code (optional)", the owner types the code and presses **Check the coupon**.
2. The screen says plainly: *"Free trial for N days — then ₹<standard fee> + GST per year. Nothing to pay now."*
   The button becomes **Start my N-day free trial**.
3. The fee step is done at ₹0 (audit `registration_fee_coupon.trial_applied`). The registration carries on as
   usual. The go-live rules are unchanged: GST / PAN verified, licences as today, and the seller agreement.
4. At go-live the shop's registration runs from that moment for N days: a `TRIAL` membership period with fee 0, and
   `membership_valid_until` = go-live + N days (audit `shop.registration_trial_started`). The registration summary
   shows "Free trial for N days — then ₹X + GST per year".

The original wizard (`registerShop` with a coupon code) applies a trial coupon the same way.

## After the trial

The existing registration-subscription machinery handles it:

- The shop shows as due for renewal (expiring soon, then grace). It gets the existing renewal reminders and pays
  online (My shop → Registration). A suspended shop can still pay.
- **Price:** the standard yearly fee *as it is then*. That is Admin → Registration fee (or the turnover band) plus
  GST, never the ₹0 it registered with. A per-shop, per-shop-type or rule renewal fee still takes priority, as for
  every shop (renewal quote source `STANDARD_FEE`).
- **Mandatory payment:** a live shop whose trial and grace days (rule `shopMembership.graceDays`, or the shop's own
  grace) are over without a paid fee is **suspended** by the registration job every 15 minutes. The suspension source
  is `TRIAL_UNPAID` and the owner gets the usual mandatory suspension notice. This applies even while the general
  lapse rule (`shopMembership.enabled`) is off.
- Once the fee is paid (online, or Mark as paid by staff) the shop is **live again automatically** (only a
  `TRIAL_UNPAID` suspension is lifted). The paid year starts where the trial ends. After the first paid year the
  normal renewal rules apply.
- A refund never takes the trial period back (like LEGACY periods).

## Commission

- Nothing is earned on a ₹0 trial: no dealer, franchise, scheme or super-franchisee commission at go-live.
- The **first fee paid after a trial counts as the shop's registration fee** for commission. It is accrued when that
  payment is recorded and is based on the fee paid (before GST). Renewal commission is "No" by default
  (`shopRegistrationSubscription.payCommissionOnRenewals`), so without this rule the dealer would never be paid for
  a trial shop. That payment never also earns a renewal commission. Later renewals follow the renewal-commission
  rule as before.

## Production

Nothing is switched on. The coupon type exists after the release; a trial starts only when an admin creates a TRIAL
coupon and an owner uses it. Online renewal (`shopMembership.renewalCheckoutEnabled`) must be on for owners to pay
online. It is on in production since 27-Nov-2026.

## Code

- `src/server/services/registration-trial.ts`: trial start at go-live, commission view, suspension and reinstatement.
- `src/server/services/registration-fee-coupons.ts`: TRIAL type, limits, one trial per owner / PAN.
- `src/server/onboarding-v2/shop-flow.ts`: ₹0 fee step under the coupon lock.
- `src/server/services/shop-membership.ts`: TRIAL period, standard-fee renewal quote.
- Tests: `tests/integration/registration-trial-coupon.test.ts`, `tests/unit/registration-trial.test.ts`, and the
  trial case in `tests/integration/dealer-base-commission.test.ts`.
