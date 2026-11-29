# UX audit fixes — phase 1 (owner brief 29 Nov 2026 12:16 PM IST)

Branch `feat/ux-audit-phase1`. Migration `0234_ux_audit` (rollback `scripts/rollback-0234-ux-audit.sql`).

## Switches

Everything new sits behind **rule `uxAudit2026`** (Admin → Settings → Business rules), so each part can be
switched off on gokesari.com without a deploy. Migration 0234 turns every switch ON on the test site
(`gokesari_test`) only; gokesari.com keeps the code defaults (all OFF) until the owner switches them on
(owner rule 25-Nov-2026: flags on the test site, production off until the owner says).

| Switch | What it does | Part |
|---|---|---|
| `shopVisibility` + `minVisibleItems` (10) | Shops near you, the Shops page, search and the home counts list a shop only with ≥ N items a customer can add. The rest show under "N more shops are setting up" with **Notify me**. The shop's own page and QR keep working. | A1 |
| `showOutOfStock` | Out-of-stock items appear greyed after the buyable ones on the shop page, with **Notify me**. | A2 |
| `stockSwitch` | Items added without a quantity start **in stock** (quantity not tracked) on the pick-from-list, create-product, bulk-upload and catalogue paths; typing a quantity tracks it again. Seller Central home and My products show "N items are hidden (stock 0) — Mark all in stock" and "N items need a price"; nothing changes without the owner's tap, and **Undo** puts it back for 24 hours (audit log keeps old → new). A missing MRP no longer blocks going live in My products. | B |
| `checkoutPayments` | Pickup-only carts show "Pick up from <shop>", the address, **Directions** and pickup-time chips (As soon as it is ready + the next hours), no delivery address, no delivery charge row, no "ring the bell" hint. Online payment may be used for pickup. Nearby pickup-only shops count as sellers on the product page (no more "No shop can deliver this"). | A3, A4 |
| `noIdentityBeforeFirstOrder` | A customer's first order needs only the verified mobile, not the Aadhaar / PAN check (the shop-owner check is unchanged). | A3 |
| `searchAllShops` | Search covers every shop near me by default with chips All near me · Delivers to me · All shops; Hindi / Marathi words and spellings (toor / tur / arhar / तूर डाळ, doodh, mithai, dawai …) and shop kinds ("milk" → dairies); no result shows suggestions and the nearest matching shops within 8 km. | A5 |
| `homeCategoryCounts` | Home category tiles show only shop types with a visible shop nearby, each with "N shops"; Grocery = kirana + supermarket + convenience; Household = supermarket + convenience + general trading + hardware; Pharmacy includes medical equipment; "All" stays last. `/shops?type=` accepts several types. | A6 |
| `hideUnavailableBanners` | "Scan my shopping list" (tile and banners) is hidden while no photo-reading provider is configured; banners that open `/shops?type=X` are hidden while no such shop is near. | A7 |
| `hideInternalLabels` | No Kesari / Green grade badge on the shop page or cart, no owner's personal name heading product cards, no draft Social Welfare Policy link in the footer. | A8 |
| `hoursNotSet` | A shop without opening hours shows "Hours not set" (cards and shop page) instead of "Open". | A10 |
| `cartInBottomNav` | Phone bottom navigation: Home · Categories · **Cart** (with count) · Orders · Account. | A9 |

**Notify me:** table `notify_requests`; `POST /api/notify-me`; hourly job `notify-me-sweep` sends one in-app
notice when the shop is listed or the item is back, and closes requests after 90 days.

## Part D — icons and tap targets (not switched; visual only)

- The shared `<Icon>` (`src/components/board/icons.tsx`, Lucide paths, 2 px stroke, `currentColor`) now
  snaps every size to **16 / 20 / 24 / 32** (and 48 / 64 / 96 for illustrations): 14 → 16, 18 → 20,
  22 → 24, 28 / 30 → 32, 36 → 32. Tokens `xs sm md lg` and CSS variables `--icon-xs…--icon-lg`.
- Small buttons are 44 px tall (were 40); the product card's −/+/Add, location picker, shop-grid,
  add-to-list and guest-cart hit areas are 44 px (were 36 / 40); Seller Central side-menu rows and header
  controls are 44 px (were 40). Bottom-navigation icons are 24 px.
- Audit: `npx playwright test -c playwright.ux-audit.config.ts` (375 × 812, 768 × 1024, 1366 × 768;
  customer pages, and seller pages with a saved shop-owner session). Findings go to
  `test-results/ux-audit/<host>.json`; `UX_AUDIT_STRICT=1` makes any finding fail.

## Decisions made (own judgement, per the brief's "keep going" rule)

1. **One rule, not eleven feature flags.** The switches live in rule `uxAudit2026` (admin-visible,
   audited, no migration per change, read by the server and passed to the pages, so the Android / iOS
   apps follow them too).
2. **Production stays OFF** until the owner says (standing owner rule 25-Nov-2026); the code ships to
   gokesari.com in the 23.00 IST release window (owner rule 20-Nov-2026).
3. **Mobile apps:** the Android and iOS apps are a WebView of the website (`mobile/README.md`), so every
   change here reaches them with the website deploy. No store build is needed for phase 1; the app's
   version check is untouched.
4. **"In stock" = quantity not tracked** (`track_inventory = false`) rather than a new column: the
   storefront, cart and order code already treat an untracked listing as always available, so no read path
   changes. Typing a quantity turns tracking back on.
5. **"Open or opening today"** is not enforced in the visibility rule yet: most live shops have no hours
   (see A10), so it would hide them all. Hours-not-set is shown instead.
6. **Cash at pickup stays unavailable** for pickup-only shops: the cash-on-delivery flow records cash at
   delivery by a rider; pickup customers pay online. The disabled option keeps its reason.
7. **Pickup time** goes to the shop in the order note ("Pickup: Around 6:00 PM"); there is no pickup-slot
   column yet.
8. **Owner / Proprietor line** stays inside the shop page's "Shop info" section: the Consumer Protection
   (E-Commerce) Rules 2020 require the seller's name to be shown; it is removed only as a card heading.
9. **The staging queue is not blocked by the icon audit**: it runs from its own config so existing
   site-wide findings are reported, not failing every PR.

## Phase 2 (branch `feat/ux-audit-phase2`, migration `0235_data_fix_queue`)

| Switch / part | Change |
|---|---|
| **Admin → Fix data** (`/admin/fix-data`, operators + admins) | A daily check (job `fix-data-scan`, or "Check again now") proposes: shop name casing, known misspellings (Neurotherphy, Distrirbuter, Pube…), the address inside a shop name, the city from the PIN code's district ("Pube 412207" → Pune), the shop type against the name (dental clinic typed as Pharmacy → Doctor / clinic; caterer as Bookstore → Restaurant); product master: impossible "1 g" packs (operator types the real size), duplicates (same name + brand + pack: merged, the shops' listings move to the older entry), placeholders ("bakery items", "bread", "pizzas", "sandwiches", "pastries" … taken off the master list), brand casing ("parle" → Parle, "BRITANNIA" → Britannia). **Nothing changes until an operator applies a fix**; each proposal keeps the old value (the backup) and **Undo** puts it back; a rejected value is not proposed again. Table `data_fix_proposals`, rollback `scripts/rollback-0235-data-fix-queue.sql`. |
| `oneProductsScreen` | Manage → Products opens **My products**; Inventory and Catalogue say "prices are changed in My products". **One 12-column Excel**: GoKesari Product ID · Your SKU · Product Name · Brand · Pack Size · Unit · Category · MRP · Online Price · In-shop Price · In Stock (Y/N) · Quantity, pre-filled, first three columns frozen. Upload: unchanged rows skipped, every changed column old → new (PR #705's preview with the left–right scrollbar), **In Stock Y/N**, **"Quantity is the stock" or "Add Quantity to the stock"**, and **download the rows with errors** (CSV with an Error column). The 42-column importer stays as the advanced import. |
| `stockSwitch` (more) | My products bulk bar: **Same price for selected · Mark in stock · Pause** (next to Same stock and Discount off MRP). An MRP the owner enters for a packaged item without a master MRP is kept for that shop and **sent to Admin → MRP**; it never blocks going live (also in the setup step). The product importer starts rows without a quantity in stock. |
| `onboardingSevenSteps` | One 7-step list on "Sell on GoKesari" and Seller Central (mobile + e-mail, GST / PAN, fee, shop type + licences, address + pin + hours + photo, **first products**, live; tagline "Live once your first products are added"). Seller Central's first card **"Add your first products — step 6 of 7"** shows N of 10 with Pick from the list · Snap a product · Upload Excel until customers can see the shop. |
| `shopPageActions` | Shop page: three tiles (hours, pickup / delivery time, how to pay) and **Call · WhatsApp · Directions** (only the numbers the shopkeeper entered for customers). |
| `compactShopList` | On phones the Shops list opens as compact rows (about five shops on the first screen) and the filter bar stays on one swipeable row. |
| Voice price (not switched) | Each choice shows brand + name + pack; the same brand + name + pack + price appears once; equal labels at different prices show "now ₹X". |
| Part D (not switched) | Home category tiles use stroke icons (32 px in a 64 px tile) instead of emoji; every `<Icon size>` in the code is on the scale; ESLint warns on off-scale `<Icon size>` and on raw `<svg width/height>`. |

Migration 0235 also turns `oneProductsScreen`, `onboardingSevenSteps`, `shopPageActions` and `compactShopList` on for the test site only.

### Phase 2 decisions

10. **"SKU" column is "Your SKU", read-only on upload**: the parser already reads a column called SKU as the product id; a second id column would fight it.
11. **Add to stock skips untouched cells**: the download pre-fills today's stock, so in "add" mode a cell still equal to today's stock adds nothing.
12. **In Stock N with an unchanged quantity** sets stock to 0 (out of stock); a changed Quantity wins over the Y/N column.
13. **Fix data needs operations' permissions** (shop fixes: shop update; product / brand fixes: product approval). Shop owners cannot apply them.
14. **Shop type vs licence** is checked against the name only: licences are often "upload later", so the operator checks them before applying.
15. **MRP from manufacturer / GS1 data is not filled**: GoKesari has no GS1 feed connected; owner-entered MRPs go to the existing Admin → MRP queue instead (blocked item).
16. **Price history** keeps using the existing price history (user, old → new, reason) and stock ledger; the 24-hour undo is for the owner's "mark in stock" taps.

## Still open

The full visual redesigns of the eight screens (C1–C8) beyond the pieces above (compact shop rows, 2-column product grids with − 1 +, sticky category tabs, Seller Central order cards), infinite scroll on My products, and a native (non-WebView) app check.
