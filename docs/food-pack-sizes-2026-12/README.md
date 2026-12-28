# Food pack sizes (02-Dec-2026)

Owner request, 02-Dec-2026: food items in sweet shops, grocery, supermarkets and
restaurants/hotels can be sold in **250 g / 500 g / 1 kg** packs, listed before
the shop has set prices, with a simple **In stock / Out of stock** switch per pack.
For restaurants and hotels the packs are for items sold by weight (sweets, farsan,
dry items); dishes stay per piece (owner agreed).

## What customers see
- A product card with pack buttons (250 g · 500 g · 1 kg). The price shown is the
  chosen pack's; **"Price coming soon"** while the shop has not set it, and the
  Add button is off. An out-of-stock pack is struck through and cannot be added.
- The cart, checkout, order, invoice and packing slip show the pack in the name:
  "Besan Ladoo (500 g)". Shop offers apply to the pack price as to any price.

## What the shop sees (My products)
- A food shop's product shows "Sell in 250 g / 500 g / 1 kg packs". The pack box
  has, per pack: tick to sell it, price (blank = price later), In stock / Out of
  stock. "Sell as one item instead" turns packs off.
- Bulk upload: a **Pack Size** cell listing two or more weights
  (`250 g, 500 g, 1 kg`) makes the row a pack product. MRP, Selling Price and
  Stock Qty are not needed. A re-upload keeps the prices already set; Stock Qty 0
  marks new packs Out of stock. Non-food shops get the row as one item.

## How it is stored
- `shop_products.pack_options` jsonb: `[{key, label, grams, pricePaise|null, inStock}]`;
  null = an ordinary listing (nothing changes for it). One writer:
  `src/server/services/listing-packs.ts`, which keeps the listing's own price /
  sale / availability columns as a summary (lowest set price; on sale while a pack
  is priced; available while a pack is in stock) and sets `track_inventory = false`.
- `cart_items.pack_key` (unique key is now cart + listing + pack); `order_items.pack_key`
  and `pack_label`. Migration `drizzle/0245_food_pack_sizes.sql`, rollback
  `scripts/rollback-0245-food-pack-sizes.sql`.
- Every price and purchasability check goes through `listingForPack()`
  (`src/server/services/catalogue.ts`), so the cart, checkout and card agree.
- Apps and other callers that add without a pack get the first pack that can be
  bought (`resolvePack`).

## Tests
`tests/unit/pack-options.test.ts`, `tests/integration/food-pack-sizes.test.ts`.

## All products, not only 250 g / 500 g / 1 kg (23-Dec-2026)
Owner request: one product with every size to pick from, each with its own price.
- Sizes can be weights, volumes (`200 ml, 1 L`) or pieces (`100 pcs`), up to 12, one kind per
  product. Stored packs gain optional `unit` ("ml" / "pcs"; absent = grams) and `mrpPaise`. No migration.
- The card shows the chosen pack's MRP and "% off"; the order records that MRP. The size filter of
  the shop page finds a product by any of its packs. My products has an MRP box per pack.
- Bulk upload: a pack may carry its price and MRP, `1 kg @ 75 MRP 90, 5 kg @ 375 MRP 445`. A given
  price replaces the stored one; a pack without one keeps what the shop set.

## A photo for each pack (24-Dec-2026)
Owner request (Sarvottam camphor: the 500 g jar's photo for 500 g, the 100 g pouch for 100 g).
- A pack (size or named option) may name one of the listing's photos: stored pack gains optional
  `photo` (1 = the first photo the product page shows, up to 10). No migration.
- The card switches to that photo when the customer taps the pack; a pack without one, or a number past
  the last photo, shows the listing's main photo. The server fills in `imageUrl` on each pack
  (`src/server/services/pack-photos.ts`, called by `listStorefrontProducts`); it is never stored.
- Bulk upload: end a pack with its photo number, `100 g @ 50 MRP 50 photo 1, 500 g @ 1300 MRP 1300 photo 2`
  (also in the Options column: `Gulab @ 150 photo 3`). A row without photo numbers keeps the stored ones.
- My products: each pack row has a **Photo** box (Main, 1–5).
