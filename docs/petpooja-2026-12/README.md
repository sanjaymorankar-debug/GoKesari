# Petpooja POS connector (10-Dec-2026)

Restaurants that run **Petpooja** can take GoKesari orders on their Petpooja screen. Built from
Petpooja's *Online Ordering APIs v2.1.0* (Apiary, last updated 15-Oct-2025). GoKesari is the
"online ordering aggregator"; the restaurant is the Petpooja outlet.

Flag: **`petpooja_connector`** — ON on test.gokesari.com (migration 0254, which test.gokesari.com ran as 0250), OFF on gokesari.com until the
owner says.

## What it does

| Petpooja API (§ in their doc) | Direction | What GoKesari does |
|---|---|---|
| 01 Push Menu | Petpooja → GoKesari `/api/webhooks/petpooja/pushmenu` | Stores the menu, runs the item sync: each item (and each **variation** as its own item, e.g. "Garlic Bread (3Pieces)") becomes a GoKesari product on the shop, priced **including GST**; `markup_price` above the price becomes the MRP. Dine-in-only items are left out. |
| 02 Fetch Menu | GoKesari → Petpooja | Same, when the shop connects, on "Sync now", and every 6 hours as a safety net. |
| 03 Save Order | GoKesari → Petpooja | Every new GoKesari order (`order.placed`) is sent at once; it waits on the Petpooja screen for Accept / Reject. Retries 1, 2, 4 … 60 min (8 tries). |
| 04 Callback | Petpooja → GoKesari `/api/webhooks/petpooja/callback` | `1/2/3` → **Accepted**; `5` food ready → **Ready**; `4` dispatched → Out for delivery (restaurant's own rider) or Ready (GoKesari rider); `10` delivered → Delivered (own rider / pickup only — a GoKesari rider still needs the customer's code); `-1` → **Cancelled** with the restaurant's reason (customer refunded as usual). `is_modified` is logged for the shop. |
| 05 Update Order Status | GoKesari → Petpooja | A GoKesari cancellation is sent as status `-1` (not when Petpooja cancelled it itself; nothing at all if the order never reached Petpooja). |
| 06 Rider Information | GoKesari → Petpooja | GoKesari rider assigned / picked up / delivered, with the rider's name and mobile. |
| 07/08 Item In / Out of stock | Petpooja → GoKesari `/api/webhooks/petpooja/item_stock` | Switches the listing available / not available (an item id covers all its variations). A custom turn-on time switches it back on by itself. Add-on ids are remembered. |
| 09 Get Store Status | Petpooja → GoKesari `/api/webhooks/petpooja/get_store_status` | `1` when the shop is approved and not paused. |
| 10 Update Store Status | Petpooja → GoKesari `/api/webhooks/petpooja/update_store_status` | Store off = the shop's "pause orders" switch; with `turn_on_time` it comes back on by itself. |

Everything shows in the shop's **Shop settings → Integrations** log. Every Petpooja call to us is kept in
`petpooja_webhook_events`; every call to Petpooja in `petpooja_outbox` (keys never stored).

## Setting it up

**1. Petpooja developer account** (owner) — https://developerapi.petpooja.com/. Petpooja issues GoKesari's
aggregator keys (app key 32 chars, app secret 40, access token 40) for staging and for production, and the
**production** API addresses (the staging/DEV addresses are in their document and built in).

**2. Server settings** (owner, `gk-site env set <site> …`, then restart):

| Variable | test.gokesari.com | gokesari.com |
|---|---|---|
| `PETPOOJA_APP_KEY`, `PETPOOJA_APP_SECRET`, `PETPOOJA_ACCESS_TOKEN` | staging keys | production keys |
| `PETPOOJA_WEBHOOK_SECRET` | `openssl rand -hex 24` | a **different** `openssl rand -hex 24` |
| `PETPOOJA_SAVE_ORDER_URL`, `PETPOOJA_FETCH_MENU_URL`, `PETPOOJA_UPDATE_ORDER_STATUS_URL`, `PETPOOJA_RIDER_STATUS_URL` | not needed (sandbox connections use the DEV URLs) | Petpooja's live URLs |

**3. Give Petpooja our endpoints** (replace `<secret>` with that site's `PETPOOJA_WEBHOOK_SECRET`):

```
https://<site>/api/webhooks/petpooja/pushmenu?token=<secret>
https://<site>/api/webhooks/petpooja/item_stock?token=<secret>        (item on AND item off)
https://<site>/api/webhooks/petpooja/get_store_status?token=<secret>
https://<site>/api/webhooks/petpooja/update_store_status?token=<secret>
```
The order callback URL is sent by GoKesari inside every Save Order (`callback_url`); nothing to configure.

**4. Each restaurant** — Petpooja maps the outlet to GoKesari and gives its **restID**. The shop owner (or
support) opens **Shop settings → Integrations → Petpooja (restaurant POS)**, enters the restID, chooses who
delivers (GoKesari rider / own delivery boy) and the Petpooja system (live / test), and saves. The menu comes
in at once. "Menu only" keeps orders on GoKesari only. Per-outlet keys are optional (GoKesari's are used).

## Decisions and assumptions (to confirm with Petpooja on the staging test)

1. **`in_stock`**: Petpooja's examples show only `"2"`; GoKesari treats `"2"` (or missing) as in stock and
   `"0"` / `"1"` as out of stock.
2. **Add-ons** are not offered on GoKesari yet (no add-on choice in the GoKesari cart); add-on stock
   toggles are stored only.
3. **Photos** are not taken from the menu: Petpooja's image URLs expire 24 h after the push.
4. **Categories**: new dishes go into the shop's main category (Petpooja categories are not mapped yet).
5. **GST**: GoKesari prices include GST; every Save Order line goes `tax_inclusive: true` with the GST split
   over the item's Petpooja tax ids. GST liability follows GoKesari billing (`order_money_flows.food_gst_liable`
   = `GOKESARI_S95` → `vendor`, else `restaurant`); Petpooja's `total` excludes GST GoKesari keeps.
6. A Petpooja **store off** sets the shop's own pause switch; a Petpooja **store on** clears it.
7. Petpooja signs nothing, so each URL carries the secret (`?token=`), as for Shadowfax.

## Code

- `src/server/integrations/adapters/petpooja.ts` — menu parsing, Fetch Menu, Petpooja replies, availability.
- `src/server/petpooja/` — `connection.ts` (restID ↔ shop), `save-order.ts` (order → Save Order),
  `outbox.ts` (queue from order events + sending), `webhooks.ts` (everything Petpooja calls).
- `src/app/api/webhooks/petpooja/[action]/route.ts` — the HTTP endpoints.
- `drizzle/0254_petpooja_connector.sql` — `petpooja_stores`, `petpooja_order_relays`, `petpooja_outbox`,
  `petpooja_webhook_events`; flag ON on the test site only.
- Every-minute cron job `petpooja`: sends anything still waiting, turns stores / items back on when due.
- Tests: `tests/unit/petpooja.test.ts`, `tests/integration/petpooja.test.ts` (results: [TEST_REPORT.md](TEST_REPORT.md)).
