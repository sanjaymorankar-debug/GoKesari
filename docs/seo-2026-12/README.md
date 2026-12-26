# Search engine basics (26-Dec-2026)

From the review of the SEO audit of 26-Dec-2026. This release covers fixes 1–3; the rest is listed below.

| What | Where | Behaviour |
|---|---|---|
| Sitemap | `/sitemap.xml` (`src/app/sitemap.ts`, `src/server/services/sitemap.ts`) | Public pages, plus every shop, product, category and grocery section with something on sale now. Same conditions as the storefront. Kept for 10 minutes. |
| robots.txt | `src/app/robots.ts` | gokesari.com names the sitemap. The test site still keeps search engines out. |
| Titles and descriptions | `src/lib/seo.ts` (`pageMeta`, `productMeta`, `shopMeta`, `categoryMeta`) | Each public page has its own. A product's price is in the title only when every shop asks the same, so no shop is ranked while price comparison is off. |
| Canonical address | `pageMeta` | One address a page, without filters: `/products/<id>?shop=…` counts as `/products/<id>`. |
| Noindex | `pageMeta({ index: false })` | Empty categories, empty grocery sections, brands with nothing on sale, goods shops with no products, `/signin`. Lifted by itself when products appear. |

New public page: export `metadata = pageMeta({ path, title, description })` and add its path to `PUBLIC_PATHS` in `sitemap.ts`.

After the production release (owner): verify gokesari.com in Google Search Console and submit `https://gokesari.com/sitemap.xml`.

Not in this release: links to every product inside large shops, structured data and sharing previews, a Kharadi page, separate Hindi and Marathi addresses.

Tests: `tests/unit/seo.test.ts`, `tests/unit/robots.test.ts`, `tests/integration/sitemap.test.ts`, TC-SEC-008 (guest QA).
