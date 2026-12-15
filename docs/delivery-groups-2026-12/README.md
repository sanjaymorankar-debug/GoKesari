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

Not built yet: shop fulfilment screen using `delivery-choices`; delivery-OTP release of rider pay is still the existing flow (rider is paid by the existing earnings engine; the new code books the shop's side); order statement / admin report lines; invoice lines; mobile app screens; rider app (unchanged — it never showed the customer fee).

## Shop fulfilment screen (added 15-Dec-2026)
`fulfilment-planner.tsx` fetches `/api/orders/[id]/delivery-choices` while the shop is choosing or changing the plan and prints the exact line under each option: "Own delivery: you receive ₹X" and "GoKesari delivery: actual ₹A − customer paid ₹X = you pay ₹S". When the wallet cannot cover ₹S the GoKesari option is greyed with the reason, and `planFulfilment` refuses it on the server too. Switching own delivery → GoKesari shows the recalculated share before the shop confirms. Orders placed before the rule show no amounts.
