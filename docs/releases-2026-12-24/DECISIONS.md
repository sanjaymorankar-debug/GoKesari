# Decisions of 24-Dec-2026 — releases #925, #929, #930

Every owner decision and built default from 24-Dec-2026, with the code that
carries it on `main` (checked 25-Dec-2026 on `dfc4406`, the build live on
gokesari.com since 22.35 IST 24-Dec). Policy refs P46–P58 are the same as in
the product flows v2026.12.24 and the policy register
(`POLICY_REGISTER.md` in this folder).

Kind: **Owner** = the owner said it; **Default** = built that way, owner may
overrule; **Process** = how releases are run.

## Releases

| Release | Content | Test site | gokesari.com |
|---|---|---|---|
| [#925](https://github.com/sanjaymorankar-debug/GoKesari/pull/925) | Slim shop header, Now / Schedule delivery choice, service-shop appointments, close old orders, old test records | staging-verified 19.21 IST | merged 19.33, live 19.51 IST (`98f5997a`) |
| [#929](https://github.com/sanjaymorankar-debug/GoKesari/pull/929) | Open defects: 14 fixed, 6 already fixed, 1 not a defect | staging-verified | merged 20.03, live 20.18 IST (`551b8af1`) |
| [#930](https://github.com/sanjaymorankar-debug/GoKesari/pull/930) | Defect list: the 14 fixes recorded | staging-verified | merged 22.19, live 22.35 IST (`dfc4406`) |

Switches turned ON for all of India on gokesari.com, 20.14–20.15 IST, by the
owner's word (reason recorded in Admin → Feature flags):
`shop_order_choice_enabled`, `service_booking_enabled`,
`close_old_orders_enabled`. All three arrive ON on test.gokesari.com and OFF
on a fresh production database (`current_database() = 'gokesari_test'` in
migrations 0263–0265).

## Shop page and delivery choice (flag `shop_order_choice_enabled`)

| Ref | Kind | Decision | Verified in code |
|---|---|---|---|
| P46 | Owner | Food and goods shops open with a slim header: logo, name, open / closed, "Delivery within 1 hour" (or "Delivery from …" / "Pickup only"), minimum order, rating, Call icon. Hours, delivery hours, payments, WhatsApp / Message, Directions, fees, reviews and address go under **Shop info**. Products start on the first screen. | `src/app/shops/[slug]/page.tsx` — `compact = categoryGroupOf(shopType) === "SHOPPING" && flag`; `data-testid="shop-header-compact"`, `shop-info` details. ✅ |
| P47 | Owner | Cart: **Now** = delivered within the next hour; **Schedule** = the shop delivers at a booked time, or the customer picks up at a chosen time. Shown only when every shop in the cart delivers. | `src/app/cart/page.tsx` — `orderChoice` (all shops `deliveryAvailable` + SHOPPING + flag); `src/components/cart-view.tsx` — Now → `STANDARD_60` / `EXPRESS_30`, Schedule + deliver → `SCHEDULED` + slot (or a time chip sent as "Deliver: …" when slots are off). ✅ |
| P48 | Default | Pickup: no address, no delivery fee, wallet not offered; pay online (when rule `uxAudit2026.checkoutPayments` is ON) or cash at the shop; time sent as "Pickup: …". | `cart-view.tsx` — `pickupSavingPaise`, "Pick-up orders are paid online or in cash at the shop.", `payingOnline` needs `checkoutPayments` for pickup. ✅ |
| P49 | Owner | Applies to food shops and goods shops only — not to services or consultants, who get appointment booking. | `categoryGroupOf()` in `src/lib/shop-types.ts` (SHOPPING / SERVICES / CONSULTANCY) gates both the header and the cart choice. ✅ |

## Appointments for service shops (flag `service_booking_enabled`)

| Ref | Kind | Decision | Verified in code |
|---|---|---|---|
| P50 | Owner | Service shops (mobile repair, printing / photocopy, tent house, event management) and consultants take appointments, using the consultant booking engine (rule `consultBooking`). Shop page shows **Book an appointment** (services, duration, fee incl. deposit, modes); Book opens free times for that service; no live booking page → Call / WhatsApp. Owners see "Take bookings online → Set up appointments". | `src/server/consult/shop-booking.ts` (`serviceBookingOn` = not SHOPPING + flag + `consultEnabled`; `shopBookingSummary` LIVE / DRAFT / NONE); `src/components/consult/shop-booking-card.tsx`; work-list alert in `src/app/shop/page.tsx`. ✅ |
| P50 | Default | Four new booking categories with default SAC codes: Mobile Phone Repair 998714, Printing / Photocopy 998912, Tent House / Decoration 997329, Event Management 998596. **To be confirmed by the CA** (owner decision D14). | `drizzle/0264_service_booking.sql`. ✅ |

## Closing old orders (flag `close_old_orders_enabled`)

| Ref | Kind | Decision | Verified in code |
|---|---|---|---|
| P51 | Owner | An order placed more than 1 day ago and still open may be closed by its customer or its shop as **Completed** or **Rejected**. "Open" = Pending, Confirmed, Accepted, Preparing, Ready, Assigned, Out for delivery, Failed. Shop side = owner, staff with `orders.edit`, or operations. | `src/server/services/old-orders.ts` — `OLD_ORDER_AGE_MS` = 24 h, `OLD_ORDER_OPEN_STATUSES`, `sideOf()` (`requireShopPermission(…, "orders.edit", ORDER_UPDATE_STATUS_ANY)`); `POST /api/orders/[id]/close-old`; buyer buttons on `/orders/[id]`; "Old open orders" card on `/shop/orders`. ✅ |
| P52 | Owner | **Completed** moves no money: no payment, no COD record, no shop payout, no commission, no shop-wallet charge, no referral or dealer reward, no invoice. The other side is told and can raise a dispute. | `closeOldOrder` COMPLETE branch sets DELIVERED + `closed_as_old_*` directly, never through `updateOrderStatus`, so none of its money steps run; test TC-OLD-004 checks no `order_financials` row. ✅ |
| P53 | Owner ("Paid ones refund") | **Rejected** goes through the normal shop / operator cancel: anything paid online or by wallet is refunded in full; stock restored. | REJECT branch calls `cancelOrder(…, { onlyIfStatus })` without `selfService` → privileged full refund (`src/server/services/orders.ts`); TC-OLD-005. ✅ |
| P54 | Owner ("First one is final") | Whoever closes first decides; the other side cannot change it. | Row lock + open-status check (`assertClosable`) and `onlyIfStatus` on the cancel; TC-OLD-006. ✅ |
| P55 | Default | Not while a delivery partner holds the order (offered / accepted / picked up); operations close it from Help. | `assertClosable` — `delivery_orders` in OFFERED / ACCEPTED / PICKED_UP → 409. ✅ |

Tests: `tests/integration/close-old-orders.test.ts` (TC-OLD-001…007, all
passed locally 24-Dec). Catalogue cases TC-OLD-001…007, TC-CART-032…037 and
TC-CON-027…029 added to `tests/qa/catalog/cases.json` on 25-Dec; they show
"Not run" in the master test register until a QA-suite run records them.

## Release 2 (#929) outcomes

| Defect | Outcome |
|---|---|
| D-130, D-141, D-154, D-155, D-156, D-157, D-158, D-161, D-171, D-177, D-178, D-183, D-185, D-186 | Fixed, live 20.18 IST — "Fixed (re-test pending)" in `docs/testing/qa-defects.json` (#930). |
| D-159, D-166, D-167, D-168, D-176 | Already fixed before 24-Dec (code checked 25-Dec) — "Fixed (re-test pending)". |
| D-169 | Already fixed behind flag `flow_f21` (`releaseHeldPaymentSlots`); takes effect only where `flow_f21` is ON. |
| D-184 | Not a defect: with `flow_f8` ON, downgrading a team lead moves their agents by design (F8). |
| D-137 | Owner decision (D15): keep the suite's 0.01 CLS target? Now 0.0108 (Google "good" ≤ 0.1). |
| D-138 | Not fixed: needs a measured performance pass (D16). |
| E-02, E-30, E-34, D-143, D-153, D-136, D-144 | Skipped as briefed — owner / design decisions or not built (D17). |

## Process

| Ref | Kind | Decision |
|---|---|---|
| — | Owner | Both sessions' work (shop header + delivery choice + service booking + old orders + another session's old test records) shipped as one PR (#925); the open defects as a second release (#929). |
| P56 | Owner | "Push to prod ASAP once staging is completed" / "Yes, release both": #925 and #929 went live the same evening, one at a time, outside the 23.00 window. |
| P57 | Owner | The three switches ON on gokesari.com after #925 passed on test.gokesari.com. |
| P58 | Process | Add `ready-for-staging` only after the PR's own CI checks are green (labelling while they run gets `staging-blocked`). Only "Production database" (`prod-db`) is required to merge; the `staging-queue` status may stay pending — merge when `prod-db` is green and GitHub shows the PR mergeable. (CLAUDE.md updated.) |

## Open owner decisions (product flows v2026.12.24)

D1–D13 unchanged from v2026.12.23. New: **D14** confirm the four SAC codes
with the CA; **D15** D-137 CLS target; **D16** start the home-page speed
pass (D-138); **D17** which of E-02, E-30, E-34, D-143, D-153, D-136, D-144
to build next.
