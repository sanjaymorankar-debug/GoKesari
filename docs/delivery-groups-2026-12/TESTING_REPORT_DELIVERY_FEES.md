# Testing report — delivery groups, shop share, platform fee

Environment: **local** (PostgreSQL 18 on the developer Mac, database `gk_delivery_groups_test`, all migrations 0001–0254 applied).
Run: 15-Dec-2026, 17.00–17.20 IST. Branch `feat/delivery-groups-fees` (from `origin/staging` 69db5034).

**Not run:** test.gokesari.com (staging) and gokesari.com (production). Nothing is deployed. Sections "Staging" and "Production" below are empty on purpose.

## Local results

| Suite | Cases | Result |
|---|---|---|
| `tests/unit/delivery-fee-calc.test.ts` (pure rules) | 28 | all pass |
| `tests/integration/delivery-groups-fees.test.ts` (real database) | 14 | all pass |
| Regression: 34 existing cart / checkout / finance / wallet / refund / cancellation / invoice / fulfilment files | 343 | all pass (rule off) |
| `tsc --noEmit` | — | no errors from changed files (only the pre-existing missing-package errors of this checkout) |
| ESLint on new files | — | clean |

### Brief's required cases → where covered
| Case | Test |
|---|---|
| Each group fee (₹40 / ₹25 / ₹30) | unit + integration (GROCERY_KIRANA, BAKERY, GIFT_SHOP) |
| Pickup = ₹0 delivery, platform fee kept | unit; integration `pickupAtShop` |
| Actual > fee / = fee / < fee | unit `shopShare`; integration (rider ₹70 and ₹30 vs fee ₹40) |
| Wallet too low disables GoKesari delivery with a reason | unit `fulfilmentChoices` |
| COD vs online | unit `orderLedger` (cash vs settlement vs wallet) |
| Cancellation before packing = full refund incl. both fees, no shop share | unit; existing `cancellation-before-packing` suite still passes (refund = order total, which now includes the platform fee) |
| Fallback own → GoKesari delivery | unit `fallbackToGokesari` |
| Fee change inside the 15-minute lock | integration (cart and checkout keep ₹40 + ₹5; after expiry the new ₹60 + ₹7 apply) |
| Commission on item value only | unit + integration (payable = goods − commission + fee) |
| ₹5 platform fee, per order | integration (two shops pay it twice) |
| Admin: mapping, override, unmapped list, audit (who, old → new) | integration |
| Orders placed before the rule are not recalculated | integration (no fee row, settlement unchanged) |

## Defects found and fixed during this run
1. Integration test isolation: a shop-type mapping created by one test survived the database reset → test now cleans it. (Test-only.)

## Open / not covered
* Not tested: the GoKesari-delivery **COD** share-from-wallet path end to end (unit-tested only); courier (Shiprocket/Shadowfax) actual cost; the shop's choice screen (API exists, UI not built); mobile apps.
* Staging: 3 groups × 3 options × online/COD end-to-end, and production smoke — **pending**.
