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

## Grocery and Puja (same list, 16-Dec-2026)

`/grocery` and `/puja` use the same list, toolbar and icon / list switch over many shops:

- Products first: the 33 grocery sections are chips over the list (those with products) and a
  closed "All 33 sections" panel above it; `?section=…` links still open a section.
  Near a customer no shop serves yet, a section still opens with its name, the other sections and why it is empty;
  a search names the matching sections.
- Puja adds festival and loose / packed filters; its old links (`cat=<slug>`, `min`, `max`) still work.
  Items without a price sit in their category with "Ask price". A live festival's kits come first.
- Shops that deliver to the customer, or every shop with "Show all shops" (`all=1`).
- `GET /api/grocery/browse` and `GET /api/puja/browse` give the next chunk.
- At most 5,000 listings are read per list; beyond that the search still finds the rest.

No migration, no flag.
