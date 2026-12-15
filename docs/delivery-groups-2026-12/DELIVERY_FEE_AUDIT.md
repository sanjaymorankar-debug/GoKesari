# Delivery fee audit — 15-Dec-2026 (IST)

Brief: delivery groups, shop share of the actual delivery cost, ₹5 platform fee. Audit of `origin/staging` @ `69db5034`.

## 1. How it works today

| Area | Today | Where |
|---|---|---|
| Customer delivery fee | One flat fee **per shop** (`shops.delivery_fee_paise`), free above `shops.free_delivery_above_paise`, 0 when the shop has no delivery | `computeDeliveryFee` in `src/server/services/cart.ts` (cart view + checkout + smart-list compare) |
| Cart / checkout totals | Per shop group: subtotal + delivery fee + tax (0; prices include GST) | `getCart` in `cart.ts`; UI `src/components/cart-view.tsx`, `guest-cart/guest-cart-view.tsx`; the server re-prices inside the checkout transaction in `src/server/services/orders.ts` (~line 700) |
| Order record | `orders.subtotal_paise`, `delivery_fee_paise`, `tax_paise`, `discount_paise`, `total_paise`; one order **per shop**, grouped by `order_group_id` | `src/server/db/schema.ts` (`orders`) |
| Invoice | Items + delivery fee lines; delivery invoice for partner deliveries | `src/server/services/invoices.ts`, `src/server/tax/delivery-invoice.ts`, `src/app/invoices/[id]/page.tsx` |
| Shop types | `src/lib/shop-types.ts` (built-in list, ~53 keys) + `shop_types` table (custom types); `shops.shop_type` | `schema.ts` |
| Fulfilment choice | Shop picks per order: pickup / own delivery (`SHOP_DELIVERY`, own staff) / `GOKESARI_PARTNER`; since the delivery hub, a ranked option list (own rider, GoKesari rider, partner quotes) | `src/server/services/fulfilment-options.ts` (`planFulfilment`, `savePlan`), `src/server/delivery/options.ts`, UI `src/components/fulfilment-planner.tsx`, `order-fulfilment-card.tsx`, `shop-order-manager.tsx` |
| Customer fee vs option | **Never changes with the option** (stated in `delivery/options.ts`) | — |
| HDMS pricing engine | Pricing rules with commercial models (CUSTOMER_PAYS, SHOP_PAYS, SHARED, GOKESARI_SPONSORED, FREE_ABOVE_BASKET); used for partner bookings and `/api/delivery/quote`; **not** used for the checkout fee | `src/server/delivery/pricing.ts`, `charges.ts` (`quoteDeliveryFee`) |
| Rider pay | Admin rider pay plans (per-km etc., versioned, surges); quote locked on accept | `src/server/services/rider-pay-plans.ts`, admin `src/app/admin/rider-pay-plans` |
| Courier quotes | Shiprocket / Shadowfax / Borzo / Pico via `gatherPartnerQuotes` | `src/server/delivery/allocation.ts`, `providers/` |
| Shop wallet | Prepaid wallet; at DELIVERED, commission and (GoKesari-rider) delivery charge are debited as separate ledger entries; below the minimum balance the shop cannot accept orders | `src/server/services/shop-wallet.ts` (`chargeShopWalletForDeliveredOrder`), rule `shopWallet` |
| Settlement / commission | `order_financials` snapshot at delivery: goods, delivery fee (platform revenue today), commission (flat rate from `commission_rates`), shop payable; weekly `shop_settlements` | `src/server/services/finance.ts`, `schema.ts` (`order_financials`) |
| Cashfree | Order amount = unpaid orders' `total_paise` summed per payment intent | `src/server/payments/order-payments.ts` |
| Refund / cancel | `src/server/aftercare/refunds.ts` and the cancel paths in `orders.ts`; policy refunds whole total before packing | — |
| Admin config | JSON "rules" with zod schemas in `src/server/config/rules.ts` (read with `getRule`), feature flags, admin pages under `src/app/admin/*` | — |
| Mobile | One Expo app in `mobile/` (iOS and Android from the same code) | `mobile/` |

## 2. Gaps against the brief

1. The delivery fee is per shop, not per group. No group, mapping or override exists.
2. No platform fee anywhere (`grep platform_fee` finds only invoices/statutory code).
3. The shop's share of a GoKesari delivery exists only as the HDMS `shopPaise` for partner bookings and the flat/per-km `shopWallet` delivery charge — not `max(0, actual − customer fee)`.
4. No 15-minute locked quote; the cart re-prices at checkout each time.
5. Commission is on goods already (`order_financials.commission_paise` on `goods_paise`), which matches "item value only". Delivery fee is booked as platform revenue today; under the new rules it belongs to the shop (own delivery) or the rider (GoKesari delivery).

## 3. Plan (reuse, additive)

* **Config, not code:** new rule `deliveryFees` (default **OFF**): `enabled`, `platformFeePaise` (500), `quoteLockMinutes` (15). Admin edits through the existing rules screen.
* **Tables (migration 0254):** `delivery_groups` (3 seeded), `delivery_group_shop_types`, `delivery_group_shop_overrides`, `order_delivery_fees` (per-order ledger). No existing table is altered; existing orders have no row and are never recalculated.
* **Pure rules:** `src/lib/delivery-fee-calc.ts` (customer lines, quote lock, shop share, fulfilment choice labels, order ledger, cancellation, fallback), unit-tested in `tests/unit/delivery-fee-calc.test.ts`.
* **Next (not built yet):** group resolver service + admin page + audit log; wire `cart.ts`/`orders.ts` (fee from the group, `platform_fee`, locked quote, Cashfree total); wire `fulfilment-options.ts` to show the choice amounts; wire delivery-OTP completion to `order_delivery_fees` + wallet/settlement; invoice and order screens; mobile screens.

## 4. Decisions taken by default (change on request)

* The platform fee is charged **per order** (one per shop in a multi-shop cart), because orders are per shop. A once-per-checkout fee needs a decision.
* Free-delivery-above and the old per-shop fee are ignored for orders under the new rules (the group fee wins).
* The group fee is a flat fee; the old per-shop `delivery_fee_paise` stays for orders while the rule is off.
