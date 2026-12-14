# Borzo (WeFast) riders — 14-Dec-2026

Owner request (14-Dec-2026): "configure Borzo API". Borzo opened GoKesari's prepaid ("non-cash") business account
the same morning (account login ceo@gokesari.com; balance topped up by NEFT, a GST invoice per transaction).

Built as two ready-made setups for the universal delivery-partner connector
(`docs/delivery-partner-hub-2026-11/`): **Borzo (WeFast) riders** (live, `BORZO_API`) and **Borzo (test server)**
(`BORZO_TEST`, for test.gokesari.com). No new tables, no migration, no engine change. The old placeholder row
`BORZO` (not integrated) stays as it is.

## Calls (Borzo Business API v1.6)

Borzo's API page (borzodelivery.com/in/business-api/doc) is behind a "not a robot" check, so the setup follows
Borzo's published v1.6 call shapes. **Confirm each point below against the API section of the Borzo business
account, on the test server, before the live setup is switched on.**

| Step | Borzo call | GoKesari |
|---|---|---|
| Auth | header `X-DV-Auth-Token: <API token>` | Token from the Borzo business account → API |
| Hosts | live `robot-in.borzodelivery.com/api/business/1.6`, test `robotapitest-in.borzodelivery.com/api/business/1.6` | One setup each |
| Price | `POST /calculate-order`, 2 points (shop, customer) with address + map point; reply `order.payment_amount` (₹) | `is_successful: false` = not serviceable |
| Order | `POST /create-order`, `vehicle_type_id` 8 (2-wheeler); customer point carries `client_order_id` (our order number) and `taking_amount` (cash to collect) | Must say `is_successful: true`; Borzo's `order_id` is the booking reference; the customer point's `tracking_url` is kept |
| Status | `GET /orders?order_id=…` (`orders[0].status`, `courier`) | Fallback poll |
| Callback | POST JSON, `X-DV-Signature` = HMAC-SHA256 (hex) of the raw body with the callback key; `order_changed` / `delivery_changed` | Delivery status read first (finer) |
| Cancel | `POST /cancel-order` with `order_id` | ₹40 penalty once a rider is assigned |

Status table: new / available / reactivated / planned → Searching; courier_assigned / active / courier_departed
→ Assigned; parcel_picked_up → Picked up; courier_arrived → On the way; finished / completed → Delivered;
failed → Failed; canceled → Cancelled. `delayed` and `draft` are reported, never applied.

To confirm with Borzo: the vehicle type id for a 2-wheeler in India (8 assumed), the phone format
(10 digits sent), whether `total_weight_kg` is accepted, and the callback key's name in the account.

## Price (Borzo tariff plan, Pune, 2-wheeler)

₹54 for the first 2 km, ₹10 per extra km, ₹15 per extra drop; dynamic surge (rain, peak, weekend); weight up to
10 kg free; ₹40 for a cancel after assignment; ₹1 SMS; 18% GST on the total. Borzo states the rates are dynamic.

## Owner steps

1. Borzo business account: sign in, **change the default password**, top up the balance by NEFT.
2. Account → API: copy the **test** token; set the callback URL to the BORZO_TEST partner's webhook URL
   (shown in Admin) and copy the callback key.
3. test.gokesari.com Admin → Delivery → Partners → Add partner → **Borzo (test server)**: enter token and
   callback key; a second admin approves; test console → Get price, then one test booking.
4. Same on gokesari.com with **Borzo (WeFast) riders** and the live token, after the test passes.

## Tests

`tests/unit/delivery-borzo.test.ts` — 13 tests of the setup against Borzo-shaped replies.
