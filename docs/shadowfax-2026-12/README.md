# Shadowfax courier — GoKesari integration (01-Dec-2026)

Owner brief, 01-Dec-2026: integrate Shadowfax (developer.shadowfax.in, forward logistics) on test.gokesari.com
and gokesari.com, prove pickup → delivery on the test site, then put the production key in.

Shadowfax runs through the **delivery partner hub** (docs/delivery-partner-hub-2026-11): no adapter of its own,
two ready-made setups in Admin → Delivery → Partner API setup → Add partner.

| Setup | Code | Server | Use on |
|---|---|---|---|
| Shadowfax (test server) | `SHADOWFAX_TEST` | `https://dale.staging.shadowfax.in/api` | test.gokesari.com (environment SANDBOX) |
| Shadowfax | `SHADOWFAX_FWD` | `https://dale.shadowfax.in/api` | gokesari.com (environment PRODUCTION) |

The old built-in placeholder `SHADOWFAX` (migration 0189, never integrated) stays off and unused.

## 1. What GoKesari calls

| Step | Shadowfax call | Notes |
|---|---|---|
| Price | `POST /v1/clients/rate_calculator/` | `shipping_rate` + `gst` (e.g. ₹59 + ₹10.62 = ₹69.62). Quotes any PIN pair, so it does not prove the PIN is served. |
| Book | `POST /v3/clients/orders/` (marketplace, pickup type seller, return to seller) | `client_order_id` = GoKesari order number; COD → `payment_mode cod`, `cod_amount` = order total. A failure is HTTP 200 + `message: "Failure"`; the reason (e.g. "Invalid Pickup Pincode …") is shown and the next delivery option is tried. A repeated order id returns the same AWB, so a retry after a timeout is safe. |
| Label | `POST /client/generate_label/` | PDF link (valid 2 days at Shadowfax) shown to the shop on the order. |
| Track | `GET /v4/clients/orders/<AWB>/track/` | `order_details.status` (status id). |
| Cancel | `POST /v3/clients/orders/cancel/` | Before pickup only. Shadowfax then reports `cancelled_by_seller` (not in their list; mapped to Cancelled). |
| Callbacks | Shadowfax → `POST https://<site>/api/webhooks/delivery/<slug>?token=<webhook secret>` | Shadowfax does not sign callbacks, so the secret travels in the URL (code: the delivery webhook route copies `?token=` into `x-gk-webhook-token`). Wrong / missing token → 401, logged. No retries by Shadowfax: the 5-minute tracking sweep covers a missed callback. |

Sign-in: `Authorization: Token <API token>` (SFX 360 portal), one token per server. Stored encrypted under
the partner's Credentials, never in code or in this repository.

## 2. Status table (Shadowfax `status_id` → GoKesari)

| Shadowfax | Booking | Order |
|---|---|---|
| new, assigned_for_pickup, assigned_for_seller_pickup, seller_initiated_delay, seller_not_contactable, pickup_not_attempted, pickup_on_hold | Assigned | Assigned |
| ofp | At pickup | Assigned |
| picked, received_from_client_warehouse | Picked up | Picked up |
| recd_at_rev_hub, recd_at_fwd_hub, recd_at_fwd_dc, pending_inscan, pincode_updated, assigned_for_delivery, ofd, cid, nc, na, on_hold, ewb_on_hold, reopen_ndr | In transit | Out for delivery |
| delivered, partially_delivered | Delivered | Delivered |
| cancelled, cancelled_by_customer, cancelled_by_seller | Cancelled | (next option / shop) |
| rts, rts_in_process, rts_nd, rto, rto_nd | Returning | |
| rts_d, rto_d | Returned | |
| qc_failed, lost | Failed | |

An unknown status is logged and never applied; add it to the status table in the partner's setup.

## 3. Setting it up on a site (Admin, no code)

1. Admin → Delivery → Partner API setup → **Add partner** → ready-made setup "Shadowfax (test server)" on
   test.gokesari.com, "Shadowfax" on gokesari.com. Kind COURIER.
2. **Credentials**: API token. **Webhook secret**: a long random value (e.g. `openssl rand -hex 24`).
3. A **second admin approves** the setup.
4. Delivery providers & API: environment SANDBOX (test site) / PRODUCTION (live site), priority, **switch on**.
   Coverage: PIN code prefixes Shadowfax serves for seller pickup (e.g. `411045` was served on the staging
   server on 01-Dec, `411001` was not).
5. Send Shadowfax the callback URL shown on the setup page with `?token=<webhook secret>` added, and ask for
   these fields in the callback: `awb_number`, `status_id`, `remarks`, `rider_name`, `rider_contact`.

## 4. Live check script

`SHADOWFAX_API_TOKEN=… npx tsx scripts/delivery/shadowfax-live-check.ts` runs the ready-made setup through the
real connector against the staging server (price, prepaid + COD booking with label, repeat booking, unserved
PIN, tracking, cancel). `--prod --quote-only` only asks a price on production (never books).

## 5. Open with Shadowfax

- Shadowfax's staging server cannot move a shipment to picked up / delivered (no simulator); the journey is
  proved with callbacks in the format Shadowfax documents. Ask the Shadowfax POC to push one staging AWB through
  picked → delivered to confirm their real callback body.
- Callback field names are configured per client by Shadowfax: confirm they send the fields in §3.5.
- Webhook registration: account manager or SFX 360 portal (the docs say both).
- Numeric API rate limits (not published).
- Return pickups: the staging server refuses to cancel a return pickup ("Order is being processed. Please try
  cancelling after sometime", still after 45 minutes), and accepted a pickup from 411001, which its own
  serviceability lists as not served. Confirm both on production.

## 6. Return pickups (reverse logistics, owner 01-Dec-2026)

An approved return whose goods must be collected can be collected by Shadowfax instead of a GoKesari rider.
Same partner, same token, same webhook URL; the setup's `reverse` section holds the return calls and their own
status table (code: `src/server/delivery/return-courier.ts`, migration `0244_return_pickup_courier`, rollback
`scripts/rollback-0244-return-pickup-courier.sql`).

| Step | Shadowfax call | GoKesari |
|---|---|---|
| Price | `POST /v1/clients/rate_calculator/` service `reverse` (₹79 + ₹14.22 GST on staging) | Shop / admin: return → **Book courier pickup** lists every partner with return pickups and its price |
| Book | `POST /v1/clients/pickup/orders/` — customer = pickup, shop = return to seller, `client_order_id` = return number, `qc_required: false` (the shop inspects) | Pickup booked (no rider is offered it), return **Pickup assigned**, customer and shop told the AWB. A repeat gives the same AWB. If GoKesari cannot save the booking it cancels it at Shadowfax. |
| Track | `GET /v4/clients/requests/<AWB>` (display names, e.g. "Out For Pickup") | Every 5 minutes for pickups without a recent callback |
| Cancel | `POST /v2/clients/requests/mark_cancel` | **Cancel courier pickup** (before collection), and automatically when the return is cancelled. A refusal leaves the pickup booked and says so. |

| Shadowfax (callback `status_id` / tracking name) | Return |
|---|---|
| new, assigned_for_pickup, cid, nc, na, on_hold, reopen | Pickup assigned (Shadowfax retries failed attempts) |
| ofp / Out For Pickup | Rider on the way |
| picked | **Pickup completed** (customer and shop told) |
| recd_at_rev_hub, recd_at_dc, rts_in_process, bag / hub scans | Pickup completed; courier "on the way to the shop" |
| rts_d, rto_d / Returned To Client | Pickup completed; courier "delivered to the shop" — the shop is asked to press **Goods received** and inspect |
| cancelled… before collection | Pickup failed, return back to **Approved** (book again, a rider, or customer drop-off) |
| qc_failed, lost | Before collection as above; after collection the shop is told and support follows up |

The customer sees the courier and the AWB (no handover code, no time picker — Shadowfax sets the pickup time);
the shop and staff also see the charge. Nothing changes for returns collected by GoKesari riders.

Test results: [TEST_REPORT.md](TEST_REPORT.md).

## 7. Hyperlocal (shop → customer, no hub)

Owner, 02-Dec-2026: same-city deliveries should not go through a hub. That is Shadowfax's separate Hyperlocal
product (own servers and credentials): [HYPERLOCAL.md](HYPERLOCAL.md).
