# Shop page: every product on one page (16-Dec-2026)

Owner's request, with a screen recording of the agarbatti shop: "All products should be listed on
one page", with filters by product, a search inside the shop, and a list view next to the icons.

## What the recording showed

| Problem | Now |
|---|---|
| 36 products over 6 pages; each Next jumped back above the shop's banner | One list; the next products load before the end is reached |
| No search inside the shop (grocery shops only) | "Search in this shop", for every shop, results as you type |
| All products in one category ("General"), so categories could not narrow them | Filters read from the product names: kind (Agarbatti, Dhoop…) and pack size (33 g, 100 g) |
| Cards repeated the shop's name, the category and "Compare prices at other shops" | Left out on the shop's own page: shorter cards, full product names |
| Icons only | Icon / list switch, remembered (cookie `gk_product_view`) |

Also: sort (price, discount, name), price / in stock / on offer filters, Back from a product returns
to the same place, English / Hindi / Marathi.

## How it works

- `src/lib/shop-browse.ts` — filters ⇄ address, filtering, sorting, filter choices (pure, unit-tested).
- `src/server/services/shop-browse.ts` — reads a light index of the shop's live listings, applies the
  filters, loads the cards of one chunk (48).
- `GET /api/shops/[id]/browse?…&offset=` — the next chunk. Public, live shops only, no stock counts.
- `src/components/shop-browse/shop-browser.tsx` — toolbar, filter sheet, list.
- The in-shop search matches the product, its category, local names and brand — not the shop's name
  ("agarbatti" in "Sarvottam Agarbatti" would match everything).

`/search`, `/category/…` and `/brand/…` show their results as one list too (at most 100 products).
`/grocery` and `/puja` keep their pages of 24.

No migration, no flag.
