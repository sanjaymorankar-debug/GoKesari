# Testing report — delivery groups, shop share, platform fee

Environment: **local** (PostgreSQL 18 on the developer Mac, database `gk_delivery_groups_test`, all migrations 0001–0254 applied).
Run: 15-Dec-2026, 17.00–18.45 IST. Branch `feat/delivery-groups-fees` (from `origin/staging` 69db5034).

**Not run:** test.gokesari.com (staging) and gokesari.com (production). Nothing is deployed. Sections "Staging" and "Production" below are empty on purpose.

## Local results

| Suite | Cases | Result |
|---|---|---|
| `tests/unit/delivery-fee-calc.test.ts` (pure rules) | 28 | all pass |
| `tests/integration/delivery-groups-fees.test.ts` (real database) | 25 | all pass |
| Regression: 34 existing cart / checkout / finance / wallet / refund / cancellation / invoice / fulfilment files | 343 | all pass (rule off; run before the 15-Dec evening settlement changes — the full suite runs again in CI on PR #868) |
| `tsc --noEmit` | — | no errors from changed files (only the pre-existing missing-package errors of this checkout) |
| ESLint on new files | — | clean |

### Brief's required cases → where covered
| Case | Test |
|---|---|
| Each group fee (₹40 / ₹25 / ₹30) | unit + integration (GROCERY_KIRANA, BAKERY, GIFT_SHOP) |
| Pickup = ₹0 delivery, platform fee kept | unit; integration `pickupAtShop` |
| Actual > fee / = fee / < fee | unit `shopShare`; integration (rider ₹70 and ₹30 vs fee ₹40) |
| Wallet too low disables GoKesari delivery with a reason | unit `fulfilmentChoices` |
| COD vs online | unit `orderLedger`; integration through `markDelivered` / `updateOrderStatus` (COD by rider with the shop wallet on and off, COD by the shop) |
| Cancellation before packing = full refund incl. both fees, no shop share | unit; existing `cancellation-before-packing` suite still passes (refund = order total, which now includes the platform fee) |
| Fallback own → GoKesari delivery | unit `fallbackToGokesari` |
| Fee change inside the 15-minute lock | integration (cart and checkout keep ₹40 + ₹5; after expiry the new ₹60 + ₹7 apply) |
| Commission on item value only | unit + integration (payable = goods − commission; the fee is a separate credit) |
| ₹5 platform fee, per order | integration (two shops pay it twice) |
| Admin: mapping, override, unmapped list, audit (who, old → new) | integration |
| Orders placed before the rule are not recalculated | integration (no fee row, settlement unchanged) |

## Defects found and fixed during this run
1. Integration test isolation: a shop-type mapping created by one test survived the database reset → test now cleans it. (Test-only.)
2. Rider deliveries were booked as the shop's own delivery, because the rider is credited after the order turns DELIVERED: the shop got the fee and paid no share. Earlier tests missed it by inserting the rider's pay first. Fixed; now tested through the real delivery call.
3. COD delivered by the shop: the whole cash amount was recovered, so the shop lost its delivery fee. Fixed.
4. COD by a rider with the shop wallet off: the share was recorded but never taken. Fixed.
5. Payout cycle with wallet-collected commission ignored the fee and the share. Fixed: both are now `SHOP_ADJUSTMENT` rows. (The cycle itself was not run with such an order.)
6. A courier trip with no fee on record credited the shop with the fee. Fixed.
7. CI: "Delivery groups" was an eighth entry in the admin Settings menu (limit seven). Moved to Settings → more.

All seven were found before any deployment; the rule has never been on outside the local tests.

## Phone-size check (local, 15-Dec-2026, 18.28–18.50 IST)
Chromium at 360×740 (Android) and 390×844 (iPhone) with the app's user agent (`GoKesariApp/1.16.0`), local site, rule on, seeded orders.

| Screen | Result |
|---|---|
| Cart | Delivery ₹40, Platform fee ₹5, Grand total ₹645 for ₹600 goods |
| Customer order | Items ₹600, Delivery fee ₹40, Platform fee ₹5, total ₹645 |
| Invoice | both fees named as outside the shop's invoice |
| Shop → Orders, plan form | own ₹40; GoKesari ₹46 − ₹40 = ₹6, refused with an empty wallet (360 px only) |
| Shop → Finance | rider order: share ₹20; own COD order: ₹40 kept |
| Admin → Finance | platform net ₹10 = 80 + 10 + 20 − 40 − 60 |
| Admin → Delivery groups | fee edit saved and logged |
| Rider home | own pay only (₹60); no customer fee |

No page was wider than the screen and no page raised a script error. Fixed: the shop Finance intro still said delivery fees go to the platform; the group form had no visible labels; the change log showed raw JSON.

## Open / not covered
* Not tested: the payout cycle end to end with these orders; a real courier (Shiprocket / Shadowfax) final fee; the installed app on a real phone (below: the same pages at phone size with the app's user agent).
* Staging: 3 groups × 3 options × online/COD end-to-end, and production smoke — **pending**.

## Delivery fee by order value (16-Dec-2026, local)

`tests/integration/delivery-groups-fees.test.ts` (15 new cases, 40 in all) and `tests/unit/delivery-fee-calc.test.ts`:

| Checked | Result |
|---|---|
| Both edges of every slab, Daily Needs, Speciality and Food: ₹199.01, ₹1,000 / ₹500 → ₹40; ₹1,000.01 / ₹500.01 → free; ₹5 platform fee on each | pass |
| ₹199: "set by your address" until a place is known, then the trip price; checkout charges exactly that | pass |
| Partner-first: the simulated partner's live quote is used, kept while the partner is down, and charged | pass |
| Another address is priced again; no map point → ₹40 | pass |
| The fee follows the cart within the 15-minute quote, by the slabs locked then | pass |
| A total different from the customer's screen is refused and nothing is ordered | pass |
| At delivery: small order shop ₹0; ₹300 order, ₹55 trip → shop ₹15; ₹1,200 order → shop ₹55 | pass |
| Admin: free-delivery limit must be above the actual-cost limit; a step can be switched off | pass |

In a local browser (390 px): ₹150 cart ₹36 near, ₹56 at a farther address, ₹300 → ₹40, ₹1,050 → Free; a ₹211 order was charged ₹211; no sideways overflow; the shop page names the three steps; a change in the admin page is saved and logged.

Not tested yet: test.gokesari.com, a real delivery partner's quote before the order, an installed app on a phone.

## GST on delivery, paid by the shop (17-Dec-2026, local)

60 related test files: 1,013 tests, all passing (three of the new tests first failed on their own setup and were corrected; the code did not change). New: 9 integration cases and the unit cases in `delivery-fee-calc.test.ts`.

| Checked | Result |
|---|---|
| ₹500 order, ₹70 trip: customer ₹40, shop ₹30 + ₹1.90; every paisa accounted for | pass |
| Setting off, or `billing_v2` / `delivery_9_5` off: nothing taken | pass |
| GST-registered rider, own delivery, pickup, free delivery: nothing taken | pass |
| Small order: ₹36 trip → customer ₹37.80, shop ₹0 | pass |
| COD from the shop wallet: share and GST leave once | pass |
| Admin platform net leaves the GST out | pass |
| The shop sees the GST, and the wallet must cover it, before it chooses | pass |

Not tested yet: the screens in a browser, test.gokesari.com, a weekly settlement end to end.

## Delivery by distance with a shop share (23-Dec-2026, local)

New cases in `delivery-groups-fees.test.ts` and `delivery-fee-calc.test.ts`: ₹199.99 → actual cost, ₹200 → shared, for grocery, supermarket, speciality (5%) and restaurant / bakery (15%); platform fee ₹5 below ₹250 and 2% above (₹1,000 → ₹20, ₹3,000 → ₹60), pickup included; at delivery the shop pays final cost − customer part, 0 to its limit, with a dearer and two cheaper trips; the shop's choice screen shows its limit; admin refuses a share above 100% and logs the change. All pass.
