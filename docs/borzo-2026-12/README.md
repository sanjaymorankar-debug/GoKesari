# Borzo (WeFast) riders — 14-Dec-2026

Owner request (14-Dec-2026): "configure Borzo API". Borzo opened GoKesari's prepaid ("non-cash") business account
the same morning (account login ceo@gokesari.com; balance topped up by NEFT, a GST invoice per transaction).

Built as two ready-made setups for the universal delivery-partner connector
(`docs/delivery-partner-hub-2026-11/`): **Borzo (WeFast) riders** (live, `BORZO_API`) and **Borzo (test server)**
(`BORZO_TEST`, for test.gokesari.com). No new tables, no migration, no engine change. The old placeholder row
`BORZO` (not integrated) stays as it is.

## Calls (Borzo Business API 1.8)

Checked on 14-Dec-2026 against Borzo's API 1.8 documentation (borzodelivery.com/in/business-api/doc, read after
the owner signed in). Formats Borzo asks for: phone numbers as `"91XXXXXXXXXX"`, money as strings with two decimals
(`"270.00"`), coordinates as strings, `total_weight_kg` a whole number, `matter` (parcel contents) required, and
`cancel-order` takes the numeric `order_id`. **One test booking on Borzo's test server is still needed before the
live setup is switched on.**

| Step | Borzo call | GoKesari |
|---|---|---|
| Auth | header `X-DV-Auth-Token: <API token>` | Token from the Borzo business account → API |
| Hosts | live `robot-in.borzodelivery.com/api/business/1.8`, test `robotapitest-in.borzodelivery.com/api/business/1.8` | One setup each |
| Price | `POST /calculate-order`, 2 points (shop, customer) with address + map point; reply `order.payment_amount` (₹) | `is_successful: false` = not serviceable |
| Order | `POST /create-order`, `vehicle_type_id` 8 (2-wheeler); customer point carries `client_order_id` (our order number) and `taking_amount` (cash to collect) | Must say `is_successful: true`; Borzo's `order_id` is the booking reference; the customer point's `tracking_url` is kept |
| Status | `GET /orders?order_id=…` (`orders[0].status`, `courier`) | Fallback poll |
| Callback | POST JSON, `X-DV-Signature` = HMAC-SHA256 (hex) of the raw body with the callback key; `order_changed` / `delivery_changed` | Delivery status read first (finer) |
| Cancel | `POST /cancel-order` with `order_id` | ₹40 penalty once a rider is assigned |

Status table (Borzo's "Status model"): new / available / reactivated / planned → Searching; courier_assigned /
active / courier_departed → Assigned; courier_at_pickup → At pickup; parcel_picked_up → Picked up; courier_arrived
→ On the way; finished / completed → Delivered; return_planned / return_courier_… → Returning; return_finished →
Returned; canceled → Cancelled. `delayed`, `draft`, `invalid`, `deleted` and `reattempt_…` are reported, never applied.

Confirmed from the docs: vehicle type 8 is Borzo's default "Motorbike (up to 20 kg)"; the callback key is the
"Callback Secret Key" in the Borzo account, and callbacks are sent for order changes and, when "delivery callback"
is switched on in the account, for delivery changes too. Switch both on.

## Price (Borzo tariff plan, Pune, 2-wheeler)

₹54 for the first 2 km, ₹10 per extra km, ₹15 per extra drop; dynamic surge (rain, peak, weekend); weight up to
10 kg free; ₹40 for a cancel after assignment; ₹1 SMS; 18% GST on the total. Borzo states the rates are dynamic.

## Owner steps

Borzo's own process (API 1.8 docs): the test server is a **separate sign-up** at `apitest.borzodelivery.com`;
production API access is switched on by Borzo only after the test works and you e-mail `api.in@borzodelivery.com`.

1. Borzo business account (borzodelivery.com): sign in, **change the default password**, top up the balance by NEFT.
2. Register a test client at **apitest.borzodelivery.com** (if the SMS code does not arrive, ask
   api.in@borzodelivery.com with the phone number). In its API settings copy the **test** token and the callback
   secret key; set the callback URL to the BORZO_TEST partner's webhook URL (shown in Admin) and switch on the
   delivery callback.
3. test.gokesari.com Admin → Delivery → Partners → Add partner → **Borzo (test server)**: enter the token and
   callback key; a second admin approves; test console → Get price, then one test booking.
4. E-mail api.in@borzodelivery.com that the test integration works and ask them to enable the production
   Business API for the GoKesari account.
5. Then the same on gokesari.com with **Borzo (WeFast) riders**: the live token and callback key from the main
   account's API settings.

## Tests

`tests/unit/delivery-borzo.test.ts` — 13 tests of the setup against Borzo-shaped replies.
