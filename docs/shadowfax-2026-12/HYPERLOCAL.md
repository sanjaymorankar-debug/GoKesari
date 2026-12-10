# Shadowfax Hyperlocal — shop to customer, no hub (02-Dec-2026)

Owner, 02-Dec-2026: deliveries of about 5–10 km should go **from the shop straight to the customer**, never
through a Shadowfax hub. The Shadowfax courier setup ([README.md](README.md), forward logistics) books
PIN-to-PIN parcels through hubs, so this is a second Shadowfax product: **Hyperlocal – Marketplace**
(developer.shadowfax.in → Hyperlocal → Marketplace, read 02-Dec-2026).

It runs through the delivery partner hub like the courier setup: two ready-made setups, no adapter of its own.

| Setup | Code | Server | Use on |
|---|---|---|---|
| Shadowfax Hyperlocal (test server) | `SHADOWFAX_HL_TEST` | `https://hlbackend.staging.shadowfax.in` | test.gokesari.com (SANDBOX) |
| Shadowfax Hyperlocal | `SHADOWFAX_HL` | `https://api.shadowfax.in` | gokesari.com (PRODUCTION) |

Kind **HYPERLOCAL**: offered next to GoKesari riders inside the delivery zones, with a price and a delivery
time in minutes; perishable goods are allowed (a rider in minutes, not a parcel network).

## 1. What Shadowfax must give (not in the SFX 360 portal)

Ask the Shadowfax account manager for:

1. Activation of **Hyperlocal – Marketplace** for the GoKesari account.
2. **Staging** Hyperlocal API token + **client code** (merchant code), then the **production** ones. They come
   by e-mail. The SFX 360 courier token does **not** work on the Hyperlocal servers.
3. **IP whitelisting** of GoKesari's server for production: `189.72.155.162` (gk-db-1, all outgoing calls).
4. The order status callback set to this partner's webhook URL (below), method POST.
5. **RTS (return to source)** switched on for the account, so a refused order comes back to the shop.

## 2. What GoKesari calls

| Step | Shadowfax call | Notes |
|---|---|---|
| Price + time | `PUT /api/v1/order-serviceability/` | Shop and customer map points, `paid` "true"/"false" (false = cash on delivery), `order_value`, `COID`. Reply: `delivery_cost` (incl. GST) and `drop_eta` (minutes). `serviceable: false` (e.g. no free rider) or HTTP 400 "non-serviceable area" = not offered. |
| Book | `POST /api/v2/orders/` | `client_code`, order (`client_order_id` = GoKesari order number, value, paid, distance), pickup (shop name, phone, address, city, lat/lng), drop (customer), items; addresses cut to Shadowfax's 255-character limit. `allow_undelivered` + `rts_required` = true (08-Dec-2026), so a refused order returns to the shop. Keeps `sfx_order_id`, `track_url`, `delivery_cost`. Not repeated blindly after a timeout (no documented duplicate protection). |
| Track | `GET /api/v2/orders/<sfx_order_id>/status/` | Every 5 minutes for bookings without a recent callback. |
| Cancel | `PUT /api/v2/orders/<sfx_order_id>/cancel/` | `{"reason": …, "user": "Seller"}`. |
| Callbacks | Shadowfax → `POST https://<site>/api/webhooks/delivery/<slug>?token=<webhook secret>` | No signature from Shadowfax: the secret travels in the URL (or a custom header `x-gk-webhook-token` if Shadowfax adds one). Wrong / missing secret → 401. Shadowfax retries every 5 min up to 7 times; a repeat of the same status is answered 200 and applied once. |

Sign-in: `Authorization: Token <Hyperlocal API token>` (setup "Shadowfax Hyperlocal"), or OAuth2 (setup
"Shadowfax Hyperlocal – OAuth sign-in", 09-Dec-2026): client ID + client secret → `POST /oauth/token/` (form,
`grant_type=client_credentials`) → `Authorization: Bearer <access_token>`, valid 24 h, renewed after 23 h or at
once after a 401. Use whichever Shadowfax e-mails. Credentials are stored encrypted under the partner's
Credentials (API token + client code), never in code or this repository.

Not used (yet): scheduled orders, pickup / delivery OTPs, tips, the separate rider-location callback (the
status callbacks already carry the rider's position), "dispatch ready" and the post-delivery remarks call.

## 3. Status table (`order_status` → GoKesari booking)

| Shadowfax | Meaning | GoKesari |
|---|---|---|
| ACCEPTED | Looking for a rider | Searching |
| ALLOTTED | Rider assigned | Assigned |
| ARRIVED | Rider at the shop | At pickup |
| DISPATCHED | Picked up | Picked up |
| ARRIVED_CUSTOMER_DOORSTEP | Rider at the customer | In transit (out for delivery) |
| DELIVERED | Delivered | Delivered |
| CANCELLED | Cancelled before pickup | Cancelled (next option / shop) |
| CANCELLED_BY_CUSTOMER | Refused after pickup / at the door | Returning to the shop |
| RETURNED_TO_SELLER | Goods (and cash) back at the shop | Returned |

The callback's rider name, phone, position and drop ETA are shown on the order; the cancel reason text is kept (`cancel_reason_text` on CANCELLED, `reason_text` on CANCELLED_BY_CUSTOMER).

## 4. Setting it up (Admin, no code)

1. Admin → Delivery → **Partner API setup** → Add a partner → Start from **"Shadowfax Hyperlocal (test
   server…)"** on test.gokesari.com, **"Shadowfax Hyperlocal"** on gokesari.com → Add partner.
2. **3. Credentials and webhook**: Hyperlocal API token, client code, a new webhook secret
   (`openssl rand -hex 24`, run in the Terminal app). Save. Copy the webhook URL.
3. A **second admin** approves (1. Status → Approve and make live).
4. **5. Test console**: Get price (e.g. a Baner shop to an Aundh address).
5. Delivery providers & API: environment SANDBOX (test site) / PRODUCTION (live site), **Max distance (km)**
   = the radius wanted (owner: about 10), priority, **switch on**.
6. Give Shadowfax the webhook URL + `?token=<secret>` as the order status callback.

**Existing partners and setup changes:** a partner keeps the setup it was added with. After a change to the
ready-made setup (e.g. 08-Dec-2026: returns, reason, address limit), load the new setup in **2. API setup**
(or re-save it through the admin API), save, and have a second admin approve it.

The old courier setup on gokesari.com (the built-in `SHADOWFAX` row) is a separate partner; switch it off if
only hyperlocal deliveries are wanted.

## 5. Testing on the test site

Shadowfax's staging server has sandbox calls that move an order through the journey (allot a rider → arrived
→ collected → at the door → delivered, or customer return / return to seller); an order can be allotted only
4 minutes after it is placed. Each step sends the real callback to the staging webhook, which proves the
callback body and the secret end to end. Unit checks: `tests/unit/delivery-shadowfax-hyperlocal.test.ts`.
