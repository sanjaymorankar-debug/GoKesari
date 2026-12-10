# Delivery partner hub — plug-and-play partners, one price comparison (29-Nov-2026)

Owner brief, 29-Nov-2026: integrate Shiprocket (apidocs.shiprocket.in), but as a general adapter — add any number
of delivery partners without a code change, and on every order compare GoKesari's own delivery boys, the shop's
own riders, Shiprocket's couriers and every other partner on availability and price; the shop owner sees the
options in the GoKesari app and follows the rider on the map. Everything is managed on gokesari.com.

Migration `0236_delivery_partner_hub` (rollback `scripts/rollback-0236-delivery-partner-hub.sql`). Flag
**`delivery_options_compare_enabled`** (needs `hdms_enabled`): ON on the staging database, OFF on production.
Rules **`deliveryChoice`** and **`deliveryPartnerSetup`** (Admin → Settings).

## 1. What changed

| Part | Before | Now |
|---|---|---|
| Adding a partner | A code adapter per partner (Shadowfax, Pidge, Porter, Borzo were placeholders) | **Admin → Delivery → Partner API setup → Add partner.** The universal connector (`src/server/delivery/connector/`) runs the partner from its setup: base URL, sign-in, the calls for price / booking / tracking / cancel / pickup point, the partner's status names and its webhook. No code. |
| Approval | — | A changed setup waits until **a second admin approves** it (rule `deliveryPartnerSetup.requireSecondAdmin`, default on). The live setup gets a new version; tokens are renewed. |
| Coverage | Distance / weight only | Per partner: PIN code prefixes served / excluded, cash on delivery yes/no, max order value, IST working hours and days. Kind **HYPERLOCAL** (zone + distance limits) or **COURIER** (PIN to PIN, no zone needed, never perishables). |
| Shiprocket | — | Ready-made setup: sign-in (10-day token, renewed after 9 days or a 401), serviceability (every courier is its own priced option), pickup location once per shop, create order → AWB → pickup → label, track by AWB, cancel by AWB, webhook with `x-api-key`. |
| Choosing how to deliver | Fixed order: shop rider → GoKesari rider → partners (only partners compared on price) | With the flag on: **one list** for each ready order — the shop's rider on duty, GoKesari rider (cost = rider pay plan for the trip), every partner's live quote (each Shiprocket courier separately), Pico Xpress (contract price). **Best** by rule `deliveryChoice`. The shop taps one; if nobody chooses, Best is booked after 3 minutes. A refused booking tries the next partner. |
| Shop owner's app | Pico choice and rider search | The options list on the order card (EN / HI / MR), then the booking, the **shipping label** (couriers), the courier's tracking page and the **live Google map** (riders) — also while the order is out for delivery. Shop staff with order access see the map too. |
| Webhooks | `/api/webhooks/delivery/<code>` | Partners added in Admin get `/api/webhooks/delivery/<slug>` (random; Shiprocket refuses URLs containing "shiprocket", "sr" or "kr"). Built-in partners keep their URLs. |

## 2. How a new partner is added (no code)

1. Admin → Delivery → **Partner API setup** → Add partner: pick a ready-made setup (Shiprocket, or the
   on-demand rider template) or blank; code, name, kind.
2. Open its setup: paste / edit the API setup (JSON), **Save for approval**. The server checks it and lists every
   problem with its place.
3. Enter the **credentials** the setup asks for and the **webhook secret**; give the partner the webhook URL shown.
4. **Test console**: Sign in, Get price and Track are real read-only calls; booking and cancel are only shown
   (never sent — a test booking would be real at partners without a sandbox).
5. A **second admin approves** the setup.
6. Delivery providers & API: choose the environment (SANDBOX partners run only on test.gokesari.com, PRODUCTION
   only on gokesari.com), priority, reliability, and **switch it on**. Set coverage on the setup page.

Template syntax: `{{order.reference}}`, `{{pickup.pincode}}`, `{{drop.phone10}}`, `{{order.weightKg}}`,
`{{order.cod}}`, `{{service.id}}`, `{{vars.<value from an earlier step>}}`, `{{booking.ref}}`,
`{{credentials.<field>}}`, `{{const.<value>}}`; `{{a ?? b}}` falls back; `{"$each": "items", "$item": {...}}`
repeats per item. Reply paths: `data.list[0].rate`. Full list: `src/server/delivery/connector/config.ts`.

What still needs a code change (once, then the partner works through the screens): a partner whose sign-in or
signature is unusual (request signing other than a header token / HMAC-SHA256 of the body, OAuth client
credentials, SOAP / XML APIs).

## 3. Shiprocket — to do at Shiprocket's end

- Settings → API → **Add New API User** (an e-mail different from the main login); enter that e-mail and password
  as the partner's credentials.
- Settings → API → **Webhooks**: paste the partner's webhook URL, turn it on, security token = the webhook secret.
- Recharge the **Shiprocket wallet** (bookings are charged to it). COD money comes back from Shiprocket and is
  matched in Delivery → Settlements & reconciliation.
- Shiprocket has **no sandbox**: the partner row is PRODUCTION-only and is never booked on test.gokesari.com.
  Staging tests the whole flow with the sandbox simulator and the on-demand template partner.
- **Status names to confirm with Shiprocket.** The webhook sample shows MANIFEST GENERATED, PICKED UP, SHIPPED and
  IN TRANSIT; the table also has Shiprocket's usual statuses (DELIVERED, CANCELED, RTO INITIATED, RTO DELIVERED,
  LOST…). An unknown status is reported in the API logs and never applied — add it to the status table.
- Box size defaults 20 × 15 × 10 cm (setup `constants`); weight from the products' delivery attributes.
- A booking is four calls. If a later call fails (e.g. the AWB), the booking is not repeated automatically: the
  error names the Shiprocket order / shipment ids so operations can finish or cancel it in Shiprocket; the
  engine moves on to the next option. After a cancel the next booking of the same order gets a new Shiprocket
  order id (`GK-1234-2`).

## 4. Best (rule `deliveryChoice`, defaults)

| Setting | Default | Meaning |
|---|---|---|
| mode | BALANCED | Price + time + reliability with the `deliveryAllocation` weights (40/40/20). CHEAPEST or FASTEST alone. |
| preferOwnRiders | on | A free GoKesari rider is Best unless a partner is cheaper by more than **₹10 and 20 %**. |
| preferShopRiders | on | When the shop delivers with its own staff and one is on duty, that is Best. |
| autoPickMinutes | 3 | Best is booked if the shop does not choose (0 = never automatically). |
| shopCanChoose | on | Off: Best is booked at once, no list. |
| quoteValidMinutes | 10 | Prices are asked again after this. |

The customer's delivery fee never depends on the option: it comes from the delivery pricing rules as before.

## 5. Map

Google Maps is GoKesari's only map (OpenStreetMap is used only to turn addresses into points). Live movement:
GoKesari riders (rider app GPS) and partners whose setup maps rider latitude / longitude
(`track.result.lat/lng`, `webhook.lat/lng`). The shop's own rider: status only — the private delivery link does not
share GPS today (a later addition). Courier companies
(Shiprocket) share scans, not van GPS: the shop and customer see the status timeline and the courier's tracking page.

## 6. Files

- `src/server/delivery/connector/` — `config.ts` (setup schema), `template.ts`, `engine.ts` (the connector),
  `presets.ts` (Shiprocket, on-demand template).
- `src/server/delivery/partner-setup.ts` — add / save / approve / coverage / remove / test console.
- `src/server/delivery/options.ts` — the options list, Best, choice, auto-pick, dispatch hold.
- `src/server/delivery/allocation.ts` — per-service quotes, coverage, courier kind, pickup registration, bookings.
- `src/app/admin/delivery/partner-setup`, `src/app/admin/delivery/setup/[code]`, `src/components/delivery-partner-setup.tsx`.
- `src/components/delivery-options-panel.tsx` (shop), `src/app/api/orders/[id]/delivery-options`.
- Tests: `tests/unit/delivery-partner-hub.test.ts`, `tests/integration/delivery-partner-hub.test.ts`.

## Shiprocket Quick (hyperlocal riders) — added 09-Dec-2026

From Shiprocket's "Shiprocket Quick API Technical Document" (shared by Shiprocket, read 09-Dec-2026). A ready-made
setup **Shiprocket Quick (hyperlocal riders)** (`shiprocket-quick`, code `SHIPROCKET_QUICK`, kind HYPERLOCAL) sits
next to the Shiprocket courier setup. Same Shiprocket API user; Shiprocket must switch Quick on for the account.

| Document section | What the setup does |
|---|---|
| 1. Authentication | Sign in with the API user's e-mail and password; token kept 9 days (valid 10), renewed after a 401. |
| 2. Serviceability | `GET /v1/external/courier/serviceability` with both PIN codes, `lat_from/long_from/lat_to/long_to` and `is_new_hyperlocal=1`; each entry of `data` is priced by `rates` (₹). Empty list = not serviceable. |
| 3. Pickup address | `addpickup` with the shop's `lat`/`long` and `is_hyperlocal: 1`; name `GK-<shop code>`; Shiprocket's `pickup_id` is kept. |
| 4. Order creation | `orders/create/adhoc` with `shipping_method: "HL"`, the customer's `latitude`/`longitude`, and `category_name` on every item (from the shop type: Groceries, Food, Medicines, Electronics, Clothes, Documents, else Others). |
| 5. Assignment | `courier/assign/awb` with `shipment_id` only (a `courier_id` is refused for hyperlocal). The reply must say `success: true` (a low wallet or no rider fails the booking). Booking starts as SEARCHING. |
| 6. Webhooks | Keyed by `shipment_id`; status from `current_status` (else `shipment_status`); rider name, phone and live location from `rider_data`; token in `x-api-key`. Every status in the document's table is mapped. Our webhook URLs never contain shiprocket / kartrocket / sr / kr / localhost. |
| 7. Cancel | `orders/cancel` with Shiprocket's order id (`ids`). |

Cash on delivery only up to ₹2,000 order value: new coverage field **Max cash-on-delivery order** (`maxCodValuePaise`,
preset ₹2,000); prepaid orders are not limited. The document has no tracking call, so the fallback poll uses
Shiprocket's general track-by-shipment call; webhooks are the main source. Not used yet: pickup/drop OTPs,
`search_rider_for`, scheduled pickups, 3/4-wheelers (`vehicle_type`), multi-drop (SPMD). Shiprocket has no sandbox:
never book it on test.gokesari.com.
A new Shiprocket Quick (or Shiprocket courier) setup starts in **Production**, since Shiprocket has no sandbox (10-Dec-2026).
Every other new setup starts in Sandbox, and gokesari.com never books a Sandbox partner.


## Partner first: every ready order goes to a delivery partner (11-Dec-2026)

Owner, 11-Dec-2026: "all orders by default should be to Shiprocket unless the shop owner mentions self delivery".
Rule `deliveryAllocation.channelOrder` now defaults to `SHOP_RIDER, EXTERNAL` (GoKesari riders left out). With that
(and flag `hdms_enabled`), when a shop marks an order ready:

| Order | Who delivers |
|---|---|
| Shop chose its own delivery (`OWN_STAFF`) or pickup only, or the customer chose shop delivery / pickup at checkout | The shop, as before |
| Slot order (customer chose a delivery time) | The shop (owner, 10-Dec-2026: slot orders stay with the shop) |
| Every other delivery order | Booked at once with the best switched-on partner (today Shiprocket Quick) |
| No partner can take it (out of area, no rider, wallet empty, COD over the limit…) | The shop is told once: "Please deliver this order yourself"; the sweep asks the partners again every 5 minutes, 3 tries in all; "Find rider now" asks again at once |

GoKesari riders are never offered these orders and are not listed in the delivery options. To use them again, add
`GOKESARI_RIDER` back to `channelOrder` in Admin → Rules (the old order was `SHOP_RIDER, GOKESARI_RIDER, EXTERNAL`).
Code: `partnerFirstMode` / `bookPartnerFirst` in `src/server/delivery/allocation.ts`, called from `dispatchReadyOrder`.
