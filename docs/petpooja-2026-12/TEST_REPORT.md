# Petpooja POS connector — test report

**Run:** 10-Dec-2026, 18.25 IST · local, branch `feat/petpooja-connector` (from `staging` f4b53b1b) ·
PostgreSQL 18 test database with all migrations to 0250 · Petpooja mocked (no Petpooja call made).

## Automated — 24 / 24 pass

| # | Case | Result |
|---|---|---|
| U1 | Petpooja registered as API connector, orders not invoices | Pass |
| U2 | Menu index: items + each variation under Save Order id, inactive marked | Pass |
| U3 | Prices incl. GST (tax-exclusive + inclusive), markup → MRP, dine-in-only left out | Pass |
| U4 | Restaurant ids found in a pushed menu | Pass |
| U5 | Line GST split over the item's Petpooja tax ids | Pass |
| U6 | Checkout tax snapshot wins; CGST/SGST halves when the rate differs | Pass |
| U7 | IST dates both ways | Pass |
| U8 | Every callback status mapped (−1, 1–3, 4, 5, 10, unknown) | Pass |
| U9 | Only legal forward steps; none while a rider holds the order | Pass |
| U10 | One outbox call per order event, stable dedupe keys | Pass |
| U11 | Backoff 1 → 60 min | Pass |
| U12 | Replies: success "1" and rider code "200" accepted | Pass |
| U13 | Sandbox URLs; keys never logged | Pass |
| U14 | Webhook token check | Pass |
| U15 | Refusal (SO_105) → not retried; HTTP 5xx → retried; "invalid access token" → error | Pass |
| I1 | Push Menu → 5 GoKesari items linked, ₹105 incl. GST, inactive item unavailable, no stock count | Pass |
| I2 | Wrong / missing token → 401; unknown restaurant → 404 | Pass |
| I3 | Order → Save Order (restID, customer, variation id/name, ₹147 incl. GST, tax ids, callback URL) → callback 1 = Accepted, 5 = Ready; repeat ignored; unknown order 404 | Pass |
| I4 | Petpooja cancel (−1) → GoKesari order cancelled, not echoed back | Pass |
| I5 | GoKesari cancel → Update Order Status −1 with reason | Pass |
| I6 | Cancel before the order reached Petpooja (save failing) → nothing sent at all | Pass |
| I7 | "Menu only" connection → no order sent | Pass |
| I8 | Item Off (item id covers variations) / On, custom turn-on time comes back by itself, add-on toggle accepted | Pass |
| I9 | Store off (turn_on_time) / on, Get Store Status 1/0, auto back on, unknown restID 404 | Pass |

## Regression — 95 / 95 pass

Petpooja (24) + eVitalRx adapter, accounting integration, integration cost access, WhatsApp shop orders,
checkout, order status route. Typecheck clean (`tsc --noEmit`); ESLint clean on changed files.

## Not yet tested (needs Petpooja)

- Real Petpooja sandbox: Save Order, Fetch Menu, Update Order Status and Rider status with GoKesari's
  staging keys; Petpooja's own Push Menu / callbacks reaching test.gokesari.com.
- Assumptions to confirm with Petpooja: `in_stock` values, GST liability fields (see README §Decisions).
