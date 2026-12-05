# Grocery & Supermarket sections (owner, 05-Dec-2026)

Source: the owner's list `Supermarket Grocery Items English-1 Hindi Marathi.xlsx` (in this folder):
**550 items in 33 categories**, each with its English, Hindi and Marathi name, unit, common
Indian pack sizes, packaging, popular brands, veg / non-veg mark and labelling rule.
`grocery-supermarket-items.json` is the same list as JSON (one object per row of "All Items").

## What it does

| Who | What |
|---|---|
| Shop owners (grocery / supermarket) | The 33 sections are product categories, and the 550 items are master products (no price; each shop sets its own, packs through "Sell in packs"). Every grocery and supermarket shop carries all 33 sections at once, so the items show in its product picker. Hindi and Marathi names go into `product_local_names`; pack sizes, packaging, brands, veg mark and labelling rule into `product_catalogue_attrs` (catalogue `GROCERY_SUPERMARKET`, HSN / GST "to verify"). |
| Customers (`/grocery`, flag `grocery_sections_enabled`) | One page for grocery and supermarket shopping: the 33 sections in six store zones (Staples · Fresh · Snacks & drinks · Personal care · Home · Pooja, pets & more), each tile with emoji, name in the chosen language, example items and "N items" from shops that deliver to the customer ("Coming soon" when none). A section shows its products; a horizontal section bar switches between sections. One search box finds items by English, Hindi or Marathi name, brand, or everyday Roman-letter words (chawal, atta, kanda, doodh → rice, atta, onion, milk), suggests matching sections, and shows the results section by section. `/category/GROCERY_KIRANA` and `/category/SUPERMARKET` open `/grocery`. |
| Customers on a grocery / supermarket shop page | Section tabs with emoji and the section name in the chosen language, and a "Search this shop" box. |

Design choices: sections follow the owner's sheet exactly (names, order, translations); zones
group them the way a shopper walks a supermarket, so 33 tiles read as six short groups; counts
tell the shopper where there is something to buy before they tap; everything works without
JavaScript (links and GET forms) and on a 375 px phone (two tiles a row, 44 px+ targets).

## Files

- `scripts/grocery/build-catalogue.mjs` — writes `drizzle/0247_grocery_supermarket_catalogue.sql` from the JSON (a unit test checks the committed SQL is up to date).
- `src/lib/grocery/sections.ts` — sections, zones, emoji, examples, Roman-letter words, section matching.
- `src/server/grocery/storefront.ts` — section → category, counts, section / search listings.
- `src/app/grocery/page.tsx` — the storefront; `src/app/shops/[slug]/page.tsx` — shop page sections and search.
- Tests: `tests/unit/grocery-sections.test.ts`, `tests/integration/grocery-storefront.test.ts`.

## Migration 0247

Idempotent; never overwrites admin edits. A section whose name an active category already has
("Fruits", "Bakery") reuses that category; a clash with an inactive one is named "… (Grocery)".
Food sections sit under department `GROCERY_KIRANA`; non-food ones under the closest non-food type
(Personal / Oral / Hair care → Cosmetics, Cleaning / Laundry / Kitchen / Health → General trading,
Pooja → Puja Samagri, Pet → Pet store, Stationery → Stationery), so a non-food shop that adds them
is not treated as a food business. Flag `grocery_sections_enabled`: **ON on staging, OFF on
production** until the owner says. Rollback: `scripts/rollback-0247-grocery-supermarket-catalogue.sql`
(retires the products and sections, drops the flag row).

## Checked locally (05-Dec-2026)

Fresh PostgreSQL 18, every migration: 33 sections, 550 products, 550 local-name rows, 550
attribute rows, flag on for `gokesari_test`; a second run of 0247 adds nothing. `/grocery` in
English, Hindi and Marathi on desktop and phone; searches "चुरमुरे", "bajra", "dal" (suggests
Pulses & Lentils); shop page section tabs and "murmura" search; flag off → `/grocery` 404, old
category and shop pages unchanged.
