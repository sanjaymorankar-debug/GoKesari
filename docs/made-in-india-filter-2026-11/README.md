# "Made in India" search filter (30-Nov-2026)

Owner request: a filter every user can switch on to see only goods made in India.

## What the customer sees

- **/search** has a **🇮🇳 Made in India** chip under the results heading (English, Hindi,
  Marathi). Tapping it adds `?india=1`; tapping it again removes it. The other filters
  (All near me / Delivers to me / All shops, brand) keep it.
- With the filter on: products only (no Shops tab), a line "Showing only products whose pack
  says Country of origin: India", and a Made-in-India-specific empty message.
- With the filter on and no words (`/search?q=&india=1`): every Made in India product near
  the customer. The search start page has a **Browse Made in India products** button for it.
- Open to everyone, guests included. No feature flag: it is a read-only filter.

## The rule

A product counts as made in India when its catalogue **country of origin**
(`products.country_of_origin`, the pack's Legal Metrology label) is India in any of the
spellings imports and staff edits leave: `India`, `IN`, `IND`, `Bharat`, `Republic of India`,
`भारत`, `Made in India`, `Manufactured in India.`, `Produced in India`, `Product of India`,
`Country of origin: India`, `Gujarat, India`. Not counted: blank / unknown,
`Assembled in India`, `Packed in India`, any other country.

Code: `madeInIndiaOrigin` and the `madeInIndia` option in
`src/server/services/catalogue.ts`; the page is `src/app/search/page.tsx`; wording in
`src/lib/made-in-india-i18n.ts`.

## Data caveat

The filter is only as good as the country of origin on each product. Products from the
product master (PMD) and from bulk imports carry it. Products a shop owner added by hand
before 30-Nov-2026 usually do not, and stay out until catalogue staff fill it in
(staff master-data editor, field "countryOfOrigin").

**Shop owners (30-Nov-2026, follow-up PR):** the "Create New Product" form
(`src/components/add-product-panel.tsx`) has an optional **Country of origin** choice —
Not stated / 🇮🇳 India (Made in India) / Another country (typed). `POST /api/products` takes
`countryOfOrigin`; it is stored normalised (`normalizeCountry`: "Made in India" → "India",
"made in sweden" → "Sweden"). Owners set it only on products they create: shared catalogue
products stay staff-edited. Test: `tests/integration/made-in-india-origin.test.ts`.

**My products (30-Nov-2026, second follow-up):** production had 649 products and none with a
country of origin, so shop owners can now set it on products they already sell. On
**My products** (`/shop/my-products`, `src/components/shop-setup/stock-editor.tsx`) each row
shows "🇮🇳 Made in India", "Made in …" or "Country of origin not set" with **Set / Change**, and
the bulk tools for selected rows have **🇮🇳 Mark as Made in India**.
`PATCH /api/shops/{id}/product-setup/listings/origin`, `setListingOrigin` in
`src/server/services/shop-listing-tools.ts`, audited as `product.origin_changed`. The product is
shared, so a shop may change it only when it is empty, when the shop owner created the
product, or when no other shop sells it; otherwise catalogue staff change it.

**Same price in shop as online (owner, same day):** rows whose in-shop price is missing, off or
different show "In shop: ₹… — Use online price in shop"; a banner offers **Use online price in
shop for all N**, and the bulk tools have **Same price in shop as online**.
`POST /api/shops/{id}/product-setup/listings/same-price`, `matchInShopPrices`, audited as
`shop.prices_matched`. The older product editor has a **Same as online price** button under the
in-shop price. Test: `tests/integration/shop-listing-tools.test.ts`.

## Tests

- SQL rule checked in Postgres against 24 spellings (all India forms true; China, Indonesia,
  "Made in China", "Assembled in India", "Packed in India", blank false).
- Local run on a seeded copy: "milk" 7 → 3 products (China and untagged milk dropped);
  no words → 4 products; "pizza" → Made in India empty message.
- QA: `tests/qa/guest/made-in-india-filter.spec.ts` (TC-MII-001..003, production-safe).
