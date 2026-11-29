# GoKesari UX audit fixes — testing report

**Brief:** owner brief 29 Nov 2026 12:16 PM IST (customer fixes, unified product & price flows, icon-size standard).
**Report written:** 29 Nov 2026 IST (Test part 04:45 PM IST; Prod part 09:30 PM IST).

| | Test — test.gokesari.com | Prod — gokesari.com |
|---|---|---|
| Build / commit | `489f286` (staging: #705, #703, #707, #710, #708) | `80f23db6` (release #715: also #712, #713) |
| Phase 1 (#707 + QA fix #710) | merged 02:03 PM IST, verified 03:46 PM IST | merged 09:08 PM IST (#715), live 09:18 PM IST |
| Phase 2 (#708) | merged 04:05 PM IST, verified 04:41 PM IST | merged 09:08 PM IST (#715), live 09:18 PM IST |
| Switches (rule `uxAudit2026`) | all ON (migration 0234 / 0235, test database only) | all ON since 09:33 PM IST, `minVisibleItems` = 3 (owner: "Yes, min 3 items") |
| Testing started / ended | 12:40 PM IST (baseline) / 04:45 PM IST | 09:18 PM IST / 09:25 PM IST |
| Staging queue / release | CI 4/4 shards, build, migrations, deploy, post-deploy check, guest QA tier: **pass** (#708) | Production database check: 3 migrations applied (0234, 0235, 0236), 237 recorded — **pass**; post-deploy check 5/5 rounds — **pass** (09:22 PM IST) |

## Automated tests (local, PostgreSQL 18)

- Full suite on the phase 2 branch: **5,626 passed**; 3 failures in `migrate-on-build.test.ts` were caused by a second test run using the same database at the same time — re-run alone: **7/7 pass**.
- New tests: `ux-audit-2026-11` (6), `ux-audit-fix-data` (3), `ux-audit-excel-roundtrip` (2), unit `ux-audit-search-terms` (4), `ux-audit-icon-sizes` (2), `ux-audit-data-fix-rules` (6) — all pass.
- Type check and ESLint (0 errors) clean.

## Before → after on Test (same checks, guest, Pune location)

| Check | Before (12:40 PM IST, staging 102cccf) | After (04:20 PM IST, staging 489f286) |
|---|---|---|
| Search "milk", "dal", "sweets", "तूर डाळ", a shop name | 2 / 5 useful | **5 / 5** (results, or suggestions + nearest matching shops) |
| Home category tiles leading to an empty page | 6 of 9 | **0** (only tiles with shops nearby, with counts) |
| Shops listed near Pune | 19 (most with 0 items) | **2** listed; the rest under "N more shops are setting up" |
| Off-scale icons, phone customer pages | 120 | **6** |
| Tap targets < 44 px, phone customer pages | 25 | **14** |

## Must-pass checks — status on Test

| Brief check | Result |
|---|---|
| Every shop in Shops near you opens to ≥ 10 items a customer can add | **Pass** — enforced by rule `shopVisibility` (≥ 10 buyable items); shops below it are "Coming soon" |
| New customer: search → paid order with UPI (test mode) in < 2 min | **Pass with a caveat** — order DB-20261129-85I06S, search to payment page 4.8 s, paid with UPI `testsuccess@gocash` through the Sandbox payment workflow (~45 s) → CONFIRMED, then cancelled (refund to source). It is a **delivery** order: no pickup-only shop near Pune takes orders on Test, so the pickup panel could not be exercised end to end (it is covered by the code review and the integration suite). Cashfree's sandbox checkout offers phone UPI only as a QR code (defect D-3). |
| "milk", "dal", "sweets", "तूर डाळ", a shop name → results or a useful suggestion | **Pass** (5/5) |
| No home tile, banner or category leads to an empty page | **Pass** (tiles); banners for features without a backend / supply are hidden |
| New owner adds 10 priced items in < 5 min on a phone (pick from the list) | **Pass — 74.7 s** (9 went live at once at MRP; 1 without MRP priced by hand). On Test before #708 a missing MRP blocked save (D-2, fixed in #708) |
| Same item and price accepted by every path (list, photo, Excel, voice, edit) | **Pass (code)** — all add paths default to in stock; one price rule (`listingValueProblem`, price ≤ MRP); missing MRP never blocks; covered by the integration suite |
| Owner's price change on the customer page within 10 s | **Pass — 0.7 s / 1.6 s** (two runs) |
| Excel round trip: 3 rows changed → preview shows only those 3 with old → new and a horizontal scrollbar → apply | **Pass** (integration test on the 12-column sheet; preview scrollbar from #705) |
| No item left at stock 0 / Needs price without a prompt on Seller Central | **Pass** — "44 items need a price before customers can see them" on the test shop |
| Master list: no "1 g" packs, duplicates or placeholders | **Ready, operator to apply** — Admin → Fix data proposes them; nothing changes without an operator (brief: approval queue) |
| Icon / tap-target test on all pages at three sizes | **Improved, not yet zero** — see the audit table; remaining findings listed below |
| Old seller URLs redirect; nothing broken (regression) | **Pass** — Manage → Products → My products; staging queue guest QA tier passed; local suite passed |

## Defects

| ID | Severity | Defect | Status |
|---|---|---|---|
| D-1 | Medium | Cart wider than a 390 px phone when a shop that is not taking orders is in the cart | Fixed in #708 |
| D-2 | Medium | A missing MRP blocked "Save and go live" in the add-products step | Fixed in #708 (rule `stockSwitch`) |
| D-3 | Low (external) | Cashfree sandbox checkout offers phone UPI only as QR; a UPI ID cannot be typed | Cashfree's page; tests pay through the Sandbox payment workflow |
| D-4 | Low | After saving, the add-products step's summary counts only the items it saved (not the ones that went live at once) | Open |
| D-5 | Low | TC-PRE-001 strict "Cart" locator failed with the new Cart tab | Fixed (#710) |
| D-6 | Low | Remaining off-scale icons / small targets (desktop seller side menu, footer on wide screens) | Open — listed in the audit section |

## Test — test.gokesari.com

### Must-pass guest checks — run 2026-11-29T10:47:46.902Z (UTC)

| Check | Result | Detail |
|---|---|---|
| search "milk" | PASS | results |
| search "dal" | PASS | 5 suggestions / nearby shops |
| search "sweets" | PASS | 5 suggestions / nearby shops |
| search "तूर डाळ" | PASS | 5 suggestions / nearby shops |
| search "E2E Four Features Bakery" | PASS | results |
| tile bakery → /shops?type=BAKERY | PASS | has content |
| tile puja → /puja | PASS | has content |
| tile all → /categories | PASS | has content |
| shop /shops/e2e-four-features-bakery-d31pf | PASS | 6 buyable on the first page |
| shop /shops/qa-d-108-retest-tie4rh-5hq6i | PASS | 6 buyable on the first page |
| shops listed near Pune | PASS | 2 |

### Seller checks (signed in, Test only) — run 2026-11-29T10:47:19.591Z (UTC)

| Check | Result | Detail |
|---|---|---|
| Seller Central opens (signed in) | PASS | hidden-items prompt 1, first-products card 0 |
| price change reaches the shop page within 10 s | PASS | Banana Walnut Cake: ₹90 → ₹91, seen after 0.7 s |

### Timed flows (Test only) — run 29-Nov-2026 15.06 IST (UTC)

| Check | Result | Detail |
|---|---|---|
| A customer goes from search to a paid pickup order in < 2 minutes with UPI (test mode) | FAIL | BLOCKED at payment. (1) No pickup-only shop near Pune 411005 is taking orders: Asmy test2 (the only one with an online item, Bread Rs 45) shows 'not taking new orders right now' in the cart, and every other pickup-only shop nearby has the same notice or no products; so per the brief the listed shop E2E Four Features Bakery (delivers; no pickup option for online pay) was used. (2) Search 'Bread' -> Add to cart -> /cart -> delivery slot Sun 29 Nov 4-6 pm -> Pay online -> Pay online button -> 'You already have an open order' warning (10 old open orders of this account on shop A) -> Ignore and continue -> Cashfree SANDBOX hosted checkout reached at 4.8 s (no SMS step this time; once-per-hours code already verified in an earlier attempt). (3) Cashfree's sandbox checkout offers UPI only as 'Click to see QR' (plus Card / Wallets / Net Banking); there is no UPI ID field (checked at 390 px and 1280 px), so testsuccess@gocash cannot be entered and a QR cannot be scanned by automation. The app's built-in sandbox page is not used: staging's PAYMENT_GATEWAY sends orders to Cashfree sandbox. Not worked around (no card used). Order left unpaid; customer 'Cancel order' is not offered for unpaid orders by design (src/lib/order-cancellation.ts UNPAID_ORDER_STATUSES) - the payment expires after 15 min and the order becomes PAYMENT_FAILED. |
| A new owner adds 10 priced items in < 5 minutes on a phone using only 'pick from the list' | PASS | 74.7 s — PASS, 74.7 s wall clock (includes about 60 s of a fixed script wait after Save that timed out on a too-broad text match; the app steps themselves took roughly 15 s). Shop A, /shop/product-categories (resumed at step 3) -> Back -> Select products on screen -> ticked 10 not-yet-carried items -> Continue with 10 selected -> step 3. 9 of 10 (packaged, master MRP) went Live straight away at MRP with no quantity (uxAudit2026.stockSwitch), so they never appear in step 3 to be priced; 1 (Hem Agarbatti, no master MRP) needed a price: typed Rs 50, but 'Enter the MRP to go live.' blocked Save until an MRP (Rs 50) was typed too -> Save and go live -> My products > Live shows all 10. Note: the deployed staging page (ef2d3bc) does not pass mrpOptional to the step-3 editor, so a missing MRP still blocks going live there (fixed on feat/ux-audit-phase2). The result card then says '1 live, 50 need stock or price' - the 9 auto-live items are not counted. |
| search → paid order with UPI test mode (delivery: no pickup-only shop near Pune takes orders on Test) | PASS | DB-20261129-85I06S: search + add + checkout 4.8 s in the browser (QA agent), payment by the Sandbox payment workflow (UPI testsuccess@gocash, ~45 s) → CONFIRMED; then cancelled by the customer (free, before packing) → refund to the original method |

### Icon and tap-target audit (375 × 812, 768 × 1024, 1366 × 768)

| Size · area | Off-scale icons | Targets < 44 px |
|---|---|---|
| phone-375:customer | 6 | 14 |
| phone-375:seller | 5 | 3 |
| tablet-768:customer | 6 | 14 |
| tablet-768:seller | 5 | 3 |
| desktop-1366:customer | 6 | 25 |
| desktop-1366:seller | 0 | 95 |

Most frequent remaining findings:

- tap-target · `/` · button[product-tile-add] "Add" (64×40 px) ×8
- icon-size · `/search?q=milk` · button[favourite-heart] "Add to favourites: Amul Spiced Buttermil" (18×18 px) ×3
- icon-size · `/search?q=milk` · button[favourite-heart] "Add to favourites: Badam Flavoured Milk" (18×18 px) ×3
- icon-size · `/search?q=milk` · button[favourite-heart] "Add to favourites: Badam Milk" (18×18 px) ×3
- icon-size · `/search?q=milk` · button[favourite-heart] "Add to favourites: Boost milk shake" (18×18 px) ×3
- icon-size · `/search?q=milk` · button[favourite-heart] "Add to favourites: Buffalo Milk" (18×18 px) ×3
- icon-size · `/search?q=milk` · button[favourite-heart] "Add to favourites: Buffalo milk A2 milk" (18×18 px) ×3
- tap-target · `/search?q=milk` · a[search-brand-chip] "Milky Mist" (94×36 px) ×3
- tap-target · `/search?q=milk` · a[search-brand-chip] "Dairy Milk" (93×36 px) ×3
- tap-target · `/search?q=milk` · a "Amul Spiced Buttermilk" (159×17 px) ×3

### Screenshots

![test.gokesari.com-C3-shop-page.png](screenshots/test.gokesari.com-C3-shop-page.png)
![test.gokesari.com-C6-seller-central.png](screenshots/test.gokesari.com-C6-seller-central.png)
![test.gokesari.com-C7-my-products.png](screenshots/test.gokesari.com-C7-my-products.png)
![test.gokesari.com-timed-1-search.png](screenshots/test.gokesari.com-timed-1-search.png)
![test.gokesari.com-timed-10-my-products-live.png](screenshots/test.gokesari.com-timed-10-my-products-live.png)
![test.gokesari.com-timed-11-cleanup-paused.png](screenshots/test.gokesari.com-timed-11-cleanup-paused.png)
![test.gokesari.com-timed-1a-search-near-me.png](screenshots/test.gokesari.com-timed-1a-search-near-me.png)
![test.gokesari.com-timed-1x-cart-closed-shop.png](screenshots/test.gokesari.com-timed-1x-cart-closed-shop.png)
![test.gokesari.com-timed-2-cart-full.png](screenshots/test.gokesari.com-timed-2-cart-full.png)
![test.gokesari.com-timed-2-cart.png](screenshots/test.gokesari.com-timed-2-cart.png)
![test.gokesari.com-timed-2a-open-orders.png](screenshots/test.gokesari.com-timed-2a-open-orders.png)
![test.gokesari.com-timed-2b-stepup.png](screenshots/test.gokesari.com-timed-2b-stepup.png)
![test.gokesari.com-timed-3-cashfree-upi.png](screenshots/test.gokesari.com-timed-3-cashfree-upi.png)
![test.gokesari.com-timed-3b-cashfree-qr.png](screenshots/test.gokesari.com-timed-3b-cashfree-qr.png)
![test.gokesari.com-timed-5-cancel-0J5GU2.png](screenshots/test.gokesari.com-timed-5-cancel-0J5GU2.png)
![test.gokesari.com-timed-5-cancel-AE6I21.png](screenshots/test.gokesari.com-timed-5-cancel-AE6I21.png)
![test.gokesari.com-timed-6-setup-start.png](screenshots/test.gokesari.com-timed-6-setup-start.png)
![test.gokesari.com-timed-7-picker.png](screenshots/test.gokesari.com-timed-7-picker.png)
![test.gokesari.com-timed-8-prices.png](screenshots/test.gokesari.com-timed-8-prices.png)
![test.gokesari.com-timed-8b-mrp-blocks-save.png](screenshots/test.gokesari.com-timed-8b-mrp-blocks-save.png)
![test.gokesari.com-timed-9-saved.png](screenshots/test.gokesari.com-timed-9-saved.png)

## Prod — gokesari.com

Release PR #715 (staging → main) was opened at 08:47 PM IST on the owner's instruction ("once it is done on staging move to prod"). It was merged at 09:08 PM IST. gokesari.com served `80f23db6` from 09:18 PM IST. Only guest checks were run, as the rules require: no sign-in and no payment on production.

**Switch state:** rule `uxAudit2026` is **OFF** on production. The customer-side behaviour (shop visibility, search words, category counts, Cart tab, stock switch and the rest) is therefore unchanged. The results below are the before-switch state on production. What is already live: the icon scale, the 44 px tap targets, the Admin → Fix data queue (proposals only, nothing applied), the seller My products tools and the notify-me API.

| Check (guest) | Result |
|---|---|
| Post-deploy check (`/`, `/shops`, `/robots.txt`, 5 rounds) | pass |
| `/api/notify-me` without sign-in | 401 (correct) |
| `/admin/fix-data` without sign-in | 307 to sign-in (correct) |
| Phone 375 / tablet 768, customer pages: off-scale icons / targets < 44 px | **0 / 0** |
| Desktop 1366, customer pages | 0 off-scale icons; 11 targets < 44 px (the "Add" buttons on home product tiles are 40 px tall; 3 filter controls on `/shops`). Listed under D-6. |
| Search milk / dal / sweets / तूर डाळ, Pune location | 0 results. Production has no live shops near the Pune test location, and `searchAllShops` is off. |
| Home tiles, Pune location | 7 of 9 open "no shops" pages: no live shops near Pune. This is what `homeCategoryCounts` hides once it is switched on. |
| Shops listed near Pune | 0 |

**Next step for production (owner):** switch on `uxAudit2026` in Admin → Settings. Expected effect: 10 of the 11 live shops have fewer than 10 buyable items, so they move to "Coming soon" until their owners add items. A lower `minVisibleItems` (for example 3) can be set first.

### Switch on — 09:33 PM IST

The owner answered "Yes, min 3 items". The rule `uxAudit2026` was written to the production database at 09:33 PM IST: all 16 switches on, `minVisibleItems` = 3, together with a `setting.changed` audit row. The site reads rules within 15 s.

**To undo:** Admin → Settings → `uxAudit2026` → reset, or delete the row `platform_settings` key `uxAudit2026`.

| Check (guest, after the switch) | Result |
|---|---|
| Approved shops with ≥ 3 buyable items | 2 of 11 are listed (both in Pune); 9 show as "Coming soon" until their owners add items |
| Search milk / dal / sweets / तूर डाळ / a shop name, Pune location | **5 / 5** return results or suggestions (was 0 / 5 before the switch) |
| Home category tiles leading to an empty page | **0** (was 7). Tiles without nearby shops are hidden. |
| Phone / tablet customer pages: off-scale icons / targets < 44 px | 0 / 0 |
| Shops that deliver to Pune 411001 | 0. The 2 listed shops do not deliver to that PIN; the page offers "Show all shops" |

![gokesari.com-switch-on-home.png](screenshots/gokesari.com-switch-on-home.png)
![gokesari.com-switch-on-shops.png](screenshots/gokesari.com-switch-on-shops.png)
