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
| Tables | migration `0254_delivery_groups.sql` (rollback `scripts/rollback-0254-delivery-groups.sql`) |

Defaults taken (change on request): platform fee **per order**; the group fee replaces the shop's own fee and free-above threshold for new orders; pickup at the shop pays no delivery fee; platform fee and delivery margin are kept in `order_delivery_fees` (the finance ledger has no platform-fee entry type yet).

**Android and iPhone app:** nothing native to build. The app shows the website's own pages (mobile/README.md), so these screens are in it as soon as the site has them, with no app update. Cashfree's in-app payment uses the session the server creates, whose amount includes the platform fee. The rider's screen never shows the customer's fee.

**Needs the rule `fulfilmentOptions` on:** the shop's amounts per delivery option, and the wallet check, live in the plan form shown while an order is PREPARING. With that rule off, a shop uses the plain "Find rider now" / "Out for delivery" buttons and sees the amounts only afterwards, in Finance.

## How the money is booked (at DELIVERED, after the delivery code)

| Case | Shop | GoKesari |
|---|---|---|
| Shop delivers, online or COD | customer's delivery fee as a pending `SHOP_ADJUSTMENT` (on COD the whole cash amount is recovered, so this credit lets the shop keep the fee) | commission + platform fee |
| GoKesari rider or courier | pays max(0, actual − customer fee): from the shop wallet for COD when the wallet collects that order's commission, else a negative `SHOP_ADJUSTMENT` | commission + platform fee + any fee above the cost |
| Courier trip with no fee on record | no credit, no share; the actual cost stays empty | the customer's fee |

Both the weekly settlement and the payout cycle pay `SHOP_ADJUSTMENT` rows. `order_financials.shop_payable_paise` stays goods − commission. The rider is credited inside this step (idempotent), because the order turns DELIVERED before the delivery code credits the rider.

## Where the amounts are shown

* Shop → Finance: under each recent order, who delivered, the share sum and the platform fee (English, Hindi, Marathi).
* Admin → Finance: platform fees, shops' delivery share, delivery fees to shops, delivery margin, courier cost; all included in the platform net. The tiles appear only when there is something to show.
* Invoice (page and PDF): the platform fee on its own line, marked as GoKesari's and not part of the shop's invoice.

## Shop fulfilment screen (added 15-Dec-2026)
`fulfilment-planner.tsx` fetches `/api/orders/[id]/delivery-choices` while the shop is choosing or changing the plan and prints the exact line under each option: "Own delivery: you receive ₹X" and "GoKesari delivery: actual ₹A − customer paid ₹X = you pay ₹S". When the wallet cannot cover ₹S the GoKesari option is greyed with the reason, and `planFulfilment` refuses it on the server too. Switching own delivery → GoKesari shows the recalculated share before the shop confirms. Orders placed before the rule show no amounts.
