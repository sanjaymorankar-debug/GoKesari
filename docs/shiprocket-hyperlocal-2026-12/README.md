# Shiprocket Quick (Hyperlocal) — 09-Dec-2026

Owner request (08-Dec-2026): configure Shiprocket's Hyperlocal delivery API on gokesari.com from Shiprocket's
"Shiprocket Hyperlocal External API Technical Document" (Google Doc shared with the owner; read 09-Dec-2026).

A Shiprocket rider (Shiprocket's partners: Borzo, Porter, Rapido and others) picks up at the shop and delivers
straight to the customer the same day. Built as a ready-made setup for the universal delivery-partner connector
(`docs/delivery-partner-hub-2026-11/`); no new tables or migration.

## What the document gives, and how GoKesari uses it

| Step | Shiprocket call | GoKesari |
|---|---|---|
| Sign in | `POST /v1/external/auth/login` (API user e-mail + password, token 10 days) | Same as the courier setup; renewed after 9 days or any 401 |
| Price | `GET /v1/external/courier/serviceability` with `is_new_hyperlocal=1`, PIN codes and both map points; reply `data[].rates` (₹), `distance` | Fee compared with our own riders and other partners; no delivery time is given |
| Shop pickup point | `POST /v1/external/settings/company/addpickup` with `lat`, `long`, `is_hyperlocal: 1` | Once per shop, named `GKQ-<shop code>` (separate from the courier's `GK-…`) |
| Order | `POST /v1/external/orders/create/adhoc` with `shipping_method: "HL"`, drop `latitude`/`longitude`, `category_name` per item | Order id = our order number (`-2`, `-3` after a cancel); category from the setup's `itemCategory` (default Groceries) |
| Rider | `POST /v1/external/courier/assign/awb` with only `shipment_id` | Booking starts as "Searching"; the rider and AWB come by webhook |
| Webhook | POST JSON, token in `x-api-key`; `shipment_id`, `current_status`, `rider_data` | Matched by shipment id; rider name, phone and live position shown |
| Cancel | `POST /v1/external/orders/cancel` with `ids: [Shiprocket order id]` | Shiprocket order id kept on the booking |

Status table (document → GoKesari): NEW / SEARCHING FOR RIDER → Searching; RIDER ASSIGNED / OUT FOR PICKUP →
Assigned; RIDER REACHED (AT) PICKUP → At pickup; PICKED UP → Picked up; OUT FOR DELIVERY / RIDER REACHED DROP →
On the way; DELIVERED → Delivered; RTO OFD / RTO IN TRANSIT → Returning; RTO DELIVERED → Returned;
CANCELED / CANCELLED → Cancelled. An unknown status is reported, never applied.

Limits from the document:
- Cash on delivery only up to ₹2,000 order value. New partner setting **Max cash-on-delivery order (₹)**
  (`coverage.maxCodValuePaise`, any partner); the Shiprocket Quick setup starts at ₹2,000.
- Map points are required for every price and order; shops and customers without a map point are not offered.
- The webhook URL must not contain `shiprocket`, `kartrocket`, `sr`, `kr` or `localhost`. GoKesari's URL
  (`https://gokesari.com/api/webhooks/delivery/p-<hex>`) contains none of them.

## Code changes

- `src/server/delivery/connector/presets.ts`: new setup **Shiprocket Quick (Hyperlocal)**, code `SHIPROCKET_QUICK`.
- `maxCodValuePaise` in partner coverage: `hdms-schema.ts` (type), `allocation.ts` (check), the admin API and the
  partner form (`delivery-partner-setup.tsx`).
- `tests/unit/delivery-shiprocket-quick.test.ts`: 16 tests on the documented request and reply shapes.

## Testing

Shiprocket has **no test system**: every call with real credentials changes the real account and charges the
wallet. So test.gokesari.com proves the setup with Shiprocket-shaped replies (unit tests) and the Admin screens;
the first real booking can only happen on gokesari.com, with the owner's Shiprocket account.

## Owner steps on gokesari.com (after release)

1. Shiprocket: Settings → API → **Add New API User** (an e-mail different from the main login). Ask the Shiprocket
   account manager to switch **Shiprocket Quick / Hyperlocal** on for the account.
2. GoKesari Admin → Delivery → Partners → **Add partner** → **Shiprocket Quick (Hyperlocal)**. Under Credentials
   enter the API user e-mail and password; generate a webhook secret and enter it. Set environment
   **PRODUCTION**. A second admin approves the setup.
3. Shiprocket: Settings → API → **Webhooks** → paste the partner's webhook URL (shown in Admin), turn it on, and
   set the security token to the same webhook secret.
4. Recharge the Shiprocket wallet.
5. In Admin: Test console → **Sign in**, then **Get price** for a real shop and customer address. Check
   *Max distance (km)* and the item category (Groceries / Food / Medicines…), then switch the partner **on**.
6. Place one small prepaid test order and watch it go Searching → Assigned → Picked up → Delivered.

The Shiprocket account has only one webhook URL. Do not run this setup and the Shiprocket courier setup on the
same Shiprocket account at the same time.

## To confirm with Shiprocket

- `pickup_location` in the order: the nickname we registered (`GKQ-…`), or the returned `pickup_code`?
- Status check for a hyperlocal shipment: `GET /v1/external/courier/track/shipment/{shipment_id}` (not in the
  document; webhooks are the main source).
- Cancel: the document marks both `ids` and `awb_codes` as required but its example sends only `ids`.
- Should GoKesari pass its own customer delivery code as `drop_otp` (4 digits)?
