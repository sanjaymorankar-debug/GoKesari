# Search engine basics (26-Dec-2026)

From the review of the SEO audit of 26-Dec-2026. Fixes 1–3 are PR #934; structured data, sharing previews and photo access are the PR after it. The rest is listed below.

| What | Where | Behaviour |
|---|---|---|
| Sitemap | `/sitemap.xml` (`src/app/sitemap.ts`, `src/server/services/sitemap.ts`) | Public pages, plus every shop, product, category and grocery section with something on sale now. Same conditions as the storefront. Kept for 10 minutes. |
| robots.txt | `src/app/robots.ts` | gokesari.com names the sitemap. The test site still keeps search engines out. |
| Titles and descriptions | `src/lib/seo.ts` (`pageMeta`, `productMeta`, `shopMeta`, `categoryMeta`) | Each public page has its own. A product's price is in the title only when every shop asks the same, so no shop is ranked while price comparison is off. |
| Canonical address | `pageMeta` | One address a page, without filters: `/products/<id>?shop=…` counts as `/products/<id>`. |
| Noindex | `pageMeta({ index: false })` | Empty categories, empty grocery sections, brands with nothing on sale, goods shops with no products, `/signin`. Lifted by itself when products appear. |
| Structured data | `src/lib/structured-data.ts`, `<JsonLd>` | Home: Organization, WebSite. Shop: its kind of shop, address, hours, the phone number the page shows (rule shopContact), rating. Product: photos, GTIN, each shop's price and stock. Shop, product and category: breadcrumb. Only what the page shows; no lowest price (price comparison is off) and no SearchAction (Google dropped it in 2024). |
| Sharing previews | `shareMeta` in `src/lib/seo.ts` | WhatsApp, Facebook and others show the page's title, description and picture: the product's photo, the shop's logo, else `public/brand/share.png`. |
| Photos | `src/app/robots.ts` | Search engines may read `/api/images/` (they were kept out with the rest of `/api/`). Private pictures there still need a signed-in user. |
| Every product linked | `/shops/<slug>/products` (`src/lib/product-list-pages.ts`) | A shop with more than 48 products links a plain list of all of them, 250 a page. The shop page stays one list without pages for customers (docs/shop-one-page-2026-12). |
| Area page | `/shops-in/kharadi-pune` (`src/lib/places.ts`, `src/server/services/places.ts`) | The listed shops within 2.2 km of Kharadi's centre, then those within 10 km, what they sell and how to order. Linked from the footer and from those shops' pages; in the sitemap while Kharadi has a listed shop. Add another area only where there are real shops. |

New public page: export `metadata = pageMeta({ path, title, description })` and add its path to `PUBLIC_PATHS` in `sitemap.ts`.

After the production release (owner): verify gokesari.com in Google Search Console and submit `https://gokesari.com/sitemap.xml`. Check one shop and one product in Google's Rich Results Test.

Not in this release: separate Hindi and Marathi addresses.

Tests: `tests/unit/seo.test.ts`, `tests/unit/structured-data.test.ts`, `tests/unit/robots.test.ts`, `tests/integration/sitemap.test.ts`, `tests/unit/product-list-pages.test.ts`, `tests/integration/shop-product-links.test.ts`, `tests/integration/places.test.ts`, TC-SEC-008 (guest QA).
