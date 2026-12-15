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
| Shop pickup point | `POST /v1/external/settings/company/addpickup` with `lat`, `long`, `is_hyperlocal: 1` | Once per shop, named `GK-<shop code>` |
| Order | `POST /v1/external/orders/create/adhoc` with `shipping_method: "HL"`, drop `latitude`/`longitude`, `category_name` per item | Order id = our order number (`-2`, `-3` after a cancel); category from the shop type (`parcel-category.ts`: Groceries, Food, Medicines…, else Others) |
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

- The setup itself (preset `SHIPROCKET_QUICK`, the COD limit `maxCodValuePaise`, parcel category by shop type)
  came to staging with PR #828. PR #829 built the same thing in parallel; on merging staging it kept #828's code
  and adds only this note and the tests.
- `tests/unit/delivery-shiprocket-quick.test.ts`: 16 tests of #828's setup against the documented request and
  reply shapes (none existed before).

## Testing

Shiprocket has **no test system**: every call with real credentials changes the real account and charges the
wallet. So test.gokesari.com proves the setup with Shiprocket-shaped replies (unit tests) and the Admin screens;
the first real booking can only happen on gokesari.com, with the owner's Shiprocket account.

## Owner steps on gokesari.com (after release)

1. Shiprocket: Settings → API → **Add New API User** (an e-mail different from the main login). Ask the Shiprocket
   account manager to switch **Shiprocket Quick / Hyperlocal** on for the account.
2. GoKesari Admin → Delivery → Partners → **Add partner** → **Shiprocket Quick (hyperlocal riders)**. Under Credentials
   enter the API user e-mail and password; generate a webhook secret and enter it. Set environment
   **PRODUCTION**. A second admin approves the setup.
3. Shiprocket: Settings → API → **Webhooks** → paste the partner's webhook URL (shown in Admin), turn it on, and
   set the security token to the same webhook secret.
4. Recharge the Shiprocket wallet.
5. In Admin: Test console → **Sign in**, then **Get price** for a real shop and customer address. Check
   *Max distance (km)*, then switch the partner **on**.
6. Place one small prepaid test order and watch it go Searching → Assigned → Picked up → Delivered.

The Shiprocket account has only one webhook URL. Do not run this setup and the Shiprocket courier setup on the
same Shiprocket account at the same time.

## To confirm with Shiprocket

- `pickup_location` in the order: the nickname we registered (`GK-…`), or the returned `pickup_code`?
- Status check for a hyperlocal shipment: `GET /v1/external/courier/track/shipment/{shipment_id}` (not in the
  document). Works: seen on the first live delivery, 15-Dec-2026. The rider is in
  `shipment_track[0].courier_agent_details` (`rider_name`, `rider_contact`, `rider_lat`, `rider_long`), and an empty
  arrival date comes as `0001-01-01 01:00:00`. A site whose setup was approved before this was added must load the
  ready-made setup again (Admin → Delivery → partner setup), save it, and have a second admin approve it.
- Cancel: the document marks both `ids` and `awb_codes` as required but its example sends only `ids`.
- Should GoKesari pass its own customer delivery code as `drop_otp` (4 digits)?
