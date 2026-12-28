# Delivery groups, shop share and platform fee (owner brief 15-Dec-2026)

Audit: [DELIVERY_FEE_AUDIT.md](DELIVERY_FEE_AUDIT.md). Tests: [TESTING_REPORT_DELIVERY_FEES.md](TESTING_REPORT_DELIVERY_FEES.md).

**Switch:** rule `deliveryFees` (Admin → Settings → Rules), default **OFF**: `enabled`, `platformFeePaise` (500), `quoteLockMinutes` (15). Off = nothing changes.

| Piece | Where |
|---|---|
| Money rules (pure) | `src/lib/delivery-fee-calc.ts` |
| Groups, mapping, override, locked quote, audit | `src/server/services/delivery-groups.ts`; admin page `/admin/delivery-groups`, API `/api/admin/delivery-groups` |
| Cart + checkout | `cart.ts` (`priceLines`), `orders.ts` (`checkout`): group fee, platform fee, 15-minute quote (`cart_fee_quotes`), fee row `order_delivery_fees` |
| Delivery money at DELIVERED | `delivery-fee-settlement.ts`, called from `recordOrderFinancials` |
| Shop's choice amounts | `delivery-fee-choices.ts`, API `GET /api/orders/[id]/delivery-choices` |
| Tables | migration `0254_delivery_groups.sql` (rollback `scripts/rollback-0254-delivery-groups.sql`), `0255_delivery_fee_slabs.sql` (rollback `scripts/rollback-0255-delivery-fee-slabs.sql`), `0256_delivery_gst_from_shop.sql` (rollback `scripts/rollback-0256-delivery-gst-from-shop.sql`) |

Defaults taken (change on request): platform fee **per order**; the group's fee by order value replaces the shop's own fee and free-above threshold for new orders (the shop page shows it); pickup at the shop pays no delivery fee; platform fee and delivery margin are kept in `order_delivery_fees` (the finance ledger has no platform-fee entry type yet).

**Android and iPhone app:** nothing native to build. The app shows the website's own pages (mobile/README.md), so these screens are in it as soon as the site has them, with no app update. Cashfree's in-app payment uses the session the server creates, whose amount includes the platform fee. The rider's screen never shows the customer's fee.

**Needs the rule `fulfilmentOptions` on:** the shop's amounts per delivery option, and the wallet check, live in the plan form shown while an order is PREPARING. With that rule off, a shop uses the plain "Find rider now" / "Out for delivery" buttons and sees the amounts only afterwards, in Finance.

## Current policy: delivery by distance with a shop share (owner, 23-Dec-2026)

See [DELIVERY_CHARGES_POLICY.md](DELIVERY_CHARGES_POLICY.md): below ₹200 the customer pays the actual trip cost; from ₹200 the shop pays the trip up to 5% of the order (food 15%) and the customer the rest; customer's platform fee ₹5 flat (second brief, 23-Dec-2026; `platformFeeBp` 0); the shop's platform charges are its 2% commission on products, shown to the shop only (order screen, Finance "you receive", payout statement, daily e-mail `deliveryFees.shopDailyEmail`, `src/server/services/shop-daily-statement.ts`). Migration `0259_delivery_fee_shop_cap.sql` (slab `SHARED`, `delivery_groups.shop_cap_bp`, `order_delivery_fees.shop_cap_paise`, rule `deliveryFees.platformFeeBp`). The section below describes the 16-Dec policy it replaces; its mechanics (quote lock, pricing before the order, total check) are unchanged.

## Delivery fee by order value (owner, 16-Dec-2026) — replaced 23-Dec-2026

Replaces the one flat fee per group (₹40 / ₹25 / ₹30). By the value of the items in one shop's order, before any coupon:

| Items | Customer pays for delivery | Shop pays |
|---|---|---|
| up to ₹199 | the actual delivery cost | nothing |
| above ₹199, up to ₹1,000 (food: ₹500) | ₹40 | actual cost − ₹40 |
| above ₹1,000 (food: ₹500) | nothing | the whole cost |

Plus the ₹5 platform fee on every order. Exactly ₹199, ₹1,000 and ₹500 belong to the lower row. "Food" is the group Food & Cloud Kitchens (restaurants, fast food, cafes, sweets, bakery). Each amount is edited per group in Admin → Delivery groups; an empty amount switches that step off. Migration `0255_delivery_fee_slabs.sql`.

**Actual cost before the order exists** (`delivery-cost-estimate.ts`): with partners first, the live quote of the partner that would be booked (lowest priority number); otherwise, or when none answers, GoKesari's rider pay for the distance. It is asked once per delivery place and kept in the customer's 15-minute quote. The partner is sent the two places, not the customer's name or number. When nothing can price the trip (no map point), the group's flat fee is charged.

Defaults taken (change on request):
* The customer pays the price shown at checkout. If the trip later costs more or less, GoKesari bears or keeps the difference; the shop still pays nothing. `gokesari_delivery_margin_paise` can therefore be negative for these orders.
* The quote keeps its slabs for 15 minutes, and the fee follows the cart's value by them.
* The cart sends the total on the customer's screen. If the server's total differs (the delivery price or the cart changed), nothing is ordered and the new total is shown.
* Shop delivers a small order itself: it receives the fee the customer paid, as in the other slabs.

## GST on delivery, paid by the shop (owner, 17-Dec-2026)

The customer pays a plain ₹40 with GST inside. The GST GoKesari owes on it is recovered **from the shop**, on top of its share. Setting `deliveryFees.recoverDeliveryGst` (Admin → Settings → Rules), default **OFF**.

* **Amount:** what billing v2 records as GoKesari's s.9(5) GST on the fee (`order_money_flows`), so the shop is never charged a GST that GoKesari does not owe. It needs the flags `billing_v2` and `delivery_9_5`. The rate is the dated row `GST_S95_LOCAL_DELIVERY` (Admin → Statutory): 5% from 1-Nov-2026, not yet confirmed by the CA.
* **Shop pays** max(0, trip cost + GST − customer's fee). Example: ₹70 + ₹1.90 − ₹40 = ₹31.90. When the customer's fee already covers the trip and the GST, the shop pays nothing.
* **Small orders** (customer pays the actual cost): the GST is added to the customer's price, ₹70 → ₹73.50, and the shop pays nothing. With no trip price the flat ₹40 stays as it is.
* **None is taken** when the shop delivers, on pickup, on free delivery (there is no fee to tax) or when a GST-registered rider delivered.
* Stored in `order_delivery_fees.delivery_gst_paise` and `shop_delivery_gst_paise` (migration `0256`). It is the government's money, so Admin → Finance shows it on its own and keeps it out of the platform net.

**For the CA before it is switched on:** the 5% rate; whether the GST may be recovered from the shop and how to show it on an invoice to the shop; whether GST is also due on the shop's share (₹30 in the example; nothing is charged on it today); deliveries by a company such as Borzo, which billing v2 treats like an unregistered rider.

## How the money is booked (at DELIVERED, after the delivery code)

| Case | Shop | GoKesari |
|---|---|---|
| Shop delivers, online or COD | customer's delivery fee as a pending `SHOP_ADJUSTMENT` (on COD the whole cash amount is recovered, so this credit lets the shop keep the fee) | commission + platform fee |
| GoKesari rider or courier | small order (actual-cost slab): nothing. Otherwise pays max(0, actual − customer fee): from the shop wallet for COD when the wallet collects that order's commission, else a negative `SHOP_ADJUSTMENT` | commission + platform fee + any fee above the cost |
| Courier trip with no fee on record | no credit, no share; the actual cost stays empty | the customer's fee |

Both the weekly settlement and the payout cycle pay `SHOP_ADJUSTMENT` rows. `order_financials.shop_payable_paise` stays goods − commission. The rider is credited inside this step (idempotent), because the order turns DELIVERED before the delivery code credits the rider.

## Where the amounts are shown

* Shop → Finance: under each recent order, who delivered, the share sum and the platform fee (English, Hindi, Marathi).
* Admin → Finance: platform fees, shops' delivery share, delivery fees to shops, delivery margin, courier cost; all included in the platform net. The tiles appear only when there is something to show.
* Invoice (page and PDF): the platform fee on its own line, marked as GoKesari's and not part of the shop's invoice.

## Shop fulfilment screen (added 15-Dec-2026)
`fulfilment-planner.tsx` fetches `/api/orders/[id]/delivery-choices` while the shop is choosing or changing the plan and prints the exact line under each option: "Own delivery: you receive ₹X" and "GoKesari delivery: actual ₹A − customer paid ₹X = you pay ₹S". When the wallet cannot cover ₹S the GoKesari option is greyed with the reason, and `planFulfilment` refuses it on the server too. Switching own delivery → GoKesari shows the recalculated share before the shop confirms. Orders placed before the rule show no amounts.
