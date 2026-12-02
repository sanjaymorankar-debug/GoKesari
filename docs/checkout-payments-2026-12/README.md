# Checkout payments: pickup cash wording and online payments on (01–02 Dec 2026)

Owner's report, 01-Dec-2026 evening: on RV FOODS (Shidori) checkout no payment
mode was usable — no cash, no wallet top-up, no "Pay online".

## What was done

| When (IST) | What | Where |
|---|---|---|
| 01-Dec-2026 23.54 | Rule `onlinePayments` switched **ON** on gokesari.com (owner: "Yes, both"). Methods UPI, card, net banking, wallet; intent expiry 15 min; reconcile after 10 min, 48 attempts; `allowSandboxInProduction` false. | Admin → Settings (audited) |
| 01-Dec-2026 23.54 | RV FOODS / Shidori: cash payments **ON** (`codEnabled = true`). Shops approved after 30-Nov start with cash off and need this switch. | Admin → Shops |
| 02-Dec-2026 07.46 | PR #769 merged into staging, `staging-verified`. | test.gokesari.com |
| 02-Dec-2026 08.36 | Release PR #771 merged into `main` (main `0ed0f41`); live on gokesari.com, Post-deploy check passed 08.45. | gokesari.com |

## "Pay cash at the shop" (PR #769, owner 02-Dec-2026: "Yes, rename it")

A cart where **every** shop is pickup-only (no delivery) pays cash at the
shop's counter, so the cash option no longer says "Cash on delivery":

| Cart | Cash option | Shop does not take cash |
|---|---|---|
| Any shop delivers | Cash on delivery / कैश ऑन डिलीवरी / कॅश ऑन डिलिव्हरी | "{shop} does not accept cash on delivery." |
| Pickup only | **Pay cash at the shop** / दुकान पर नकद भुगतान करें / दुकानात रोख पैसे द्या | "{shop} does not accept cash at the shop." |

- Code: `src/components/cart-view.tsx` (`codAtShop`, chosen when `pickupOnly`),
  `src/app/cart/page.tsx` (`noCodPickup`). Wording only: the payment method
  stored on the order is still `COD`; invoices, shop and admin screens are unchanged.
- No migration, no new switch. `pickupOnly` needs the `checkoutPayments` UX rule.
- QA: the signed-in specs accept either name
  (`/^(Cash on delivery|Pay cash at the shop)$/`) — `money-cod`, `money-online`,
  `p0-puja-voice-logo-2026-11-23`, `onboarding-v2-customer`,
  `lib/onboarding-v2-helpers.ts`.

## Still open

- No real online payment and no real pickup cash order seen on gokesari.com
  yet; the first one should be checked (order, payment intent, shop payout).
