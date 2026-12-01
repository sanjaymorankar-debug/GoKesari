# Shadowfax integration — test report

Prepared 01-Dec-2026, 22.38 IST; return pickups added 23.41 IST. Deliveries: PR
[#766](https://github.com/sanjaymorankar-debug/GoKesari/pull/766) (staging-verified 01-Dec). Return pickups: the
follow-up PR (branch `feat/shadowfax-returns`). Setup and design: [README.md](README.md).

| Part | Where | Result |
|---|---|---|
| A. Shadowfax API, direct calls | Shadowfax staging server (dale.staging.shadowfax.in), owner's test token | **15/15 as expected** |
| B. GoKesari connector, live | Same server, GoKesari's real connector + ready-made setup | **9/9 as expected** (after 2 fixes) |
| C. Unit tests | Local | **14/14 pass** |
| D. Database tests, full journey through the real webhook route | Local PostgreSQL | **3/3 pass** (after 1 fix); all delivery tests 93/93 |
| E. On test.gokesari.com (admin setup, real order, callbacks) | Staging | **Pending**: #766 is live on staging; the partner still has to be added there by two admins |
| F. Production | gokesari.com | Not started: needs the production token and the owner's OK |
| G. Return pickups (reverse logistics) | Shadowfax staging + local | API **8/8 as expected**; connector live **5/5**; unit **6/6**; database **5/5**; all return + delivery tests **148/148** |

## A. Shadowfax API, direct calls (01-Dec-2026, ~22.10–22.25 IST)

| # | Check | Result |
|---|---|---|
| A1 | Test token accepted (`Authorization: Token …`) | HTTP 200 |
| A2 | Serviceability, customer delivery | 400001, 400050, 560001, 560034, 411045, 110001 served; **411001 and 411038 not served** on the staging server |
| A3 | Serviceability, seller pickup | 411045, 560034, 110001 (Marketplace); 400001 (Connect/Large/Surface only) |
| A4 | Rate calculator 400001 → 400050, 1 kg | ₹59.00 + GST ₹10.62 = ₹69.62 (zone CD) |
| A5 | Rate calculator 411001 → 411038 | Also ₹59 + ₹10.62: **the rate calculator quotes PINs Shadowfax does not serve** (see F-1) |
| A6 | Create prepaid marketplace order 411045 → 411045 | Success, AWB **SF19000592134**, hub PNQ_GokhaleNagar |
| A7 | Shipping label (PDF) | Success, Google Cloud storage link |
| A8 | Track | `new` / "New", one tracking event |
| A9 | Same order id again | "Failure … already created with AWB SF19000592134" + `AWB` key: no duplicate shipment |
| A10 | Pickup PIN 411001 | HTTP 200 "Failure": "Invalid Pickup Pincode. Pickup pincode 411001 is not serviceable" |
| A11 | COD order (₹499) | Success, AWB SF19000592295 |
| A12 | Cancel COD order | "Pickup request is cancelled successfully" |
| A13 | Cancel again | "Pickup request is already cancelled" (HTTP 200) |
| A14 | Track after cancel | status **`cancelled_by_seller`**: not in Shadowfax's documented list (see F-2) |
| A15 | Unknown AWB / wrong token / move status to "picked" by API | 400 "Invalid AWB Number" / 401 / 400 "Invalid status provided": **staging cannot be moved to picked or delivered by API** |

## B. GoKesari connector, live against Shadowfax staging

`scripts/delivery/shadowfax-live-check.ts`, ready-made setup "Shadowfax (test server)", run 2 (22.35 IST):

| # | Step | Result |
|---|---|---|
| B1 | Price | Serviceable, **₹69.62** (shipping + GST) |
| B2 | Book prepaid | AWB SF19000592378 + label link, status Assigned |
| B3 | Book again with the same order id (retry after a timeout) | Same AWB SF19000592378: no second shipment |
| B4 | Book COD | AWB SF19000592386 + label, `payment_mode cod`, `cod_amount 499` |
| B5 | Book with unserved pickup PIN 411001 | Refused with Shadowfax's own reason (next option is tried) |
| B6 | Track | Assigned (`new`). One call 1 s after booking got 400 "Please try again"; a second later it answered normally (Shadowfax staging glitch; the tracking sweep repeats) |
| B7 | Cancel COD | Cancelled |
| B8 | Cancel again | Cancelled (no error) |
| B9 | Track unknown AWB | Refused, "Invalid AWB Number" |

Fixed during B: (1) a refusal read only "Failure."; now Shadowfax's reason is shown. (2) `cancelled_by_seller` added to
the status table.

## C. Unit tests (`tests/unit/delivery-shadowfax.test.ts`, replies recorded from Shadowfax staging)

Both setups valid; price = shipping + GST; "rate not available" = not serviceable; COD and prepaid order bodies
field by field (marketplace, seller pickup, return to seller, 10-digit phones, items with HSN); label call;
repeat booking takes the existing AWB; unserved PIN refused with reason and no label call; tracking maps
`new` → Assigned and `ofd` → In transit with rider; cancel and repeat cancel; callback token accepted only when
exactly right (wrong, missing, or no secret set → refused); full status journey, failed attempts, returns,
cancel, loss; unknown status reported, never applied; rider and reason kept. **14/14 pass.**

## D. Database tests (`tests/integration/delivery-shadowfax.test.ts`)

Partner added from the ready-made setup, approved by a second admin, token and webhook secret stored
encrypted, switched on. Then:

| # | Scenario | Result |
|---|---|---|
| D1 | Ready order booked with Shadowfax (AWB + label saved), then callbacks on the **real route** with `?token=`: assigned → out for pickup → **picked** → at forward hub → **out for delivery** → **delivered** | Booking and order follow every step: order Assigned → Picked up → Out for delivery → **Delivered**. Wrong token 401, no token 401 (both logged as rejected). Same callback twice: applied once. |
| D2 | Shadowfax refuses the PIN at booking | Order not left with a live Shadowfax booking |
| D3 | Picked → hub → not contactable → return to seller → returned | Booking ends **Returned** |

Fixed during D: the webhook log stored Shadowfax's `rider_contact` (a phone number); `contact` and `signature`
fields are now hidden in the log like phone, name and address.

All delivery tests (partner hub, HDMS engine and delivery, Shadowfax): **93/93 pass**. Lint clean; type check
clean for the changed files.

## E. On test.gokesari.com — to run after the staging deploy

1. Admin adds "Shadowfax (test server)", enters the test token and a webhook secret; a second admin approves;
   SANDBOX, switched on, coverage 411045 (and other served PINs).
2. Admin test console: sign in, price, track.
3. A real test order in a Pune 411045 test shop: shop marks it ready, picks Shadowfax in the options list →
   real booking on Shadowfax staging (AWB, label shown to the shop).
4. Callbacks to `https://test.gokesari.com/api/webhooks/delivery/<slug>?token=…` in Shadowfax's format move it
   picked → in transit → delivered; customer, shop and admin screens checked at each step.
5. Cancel, unserved PIN and return-to-seller cases.

## F. Findings for the owner / Shadowfax

| # | Finding | Effect | Action |
|---|---|---|---|
| F-1 | The rate calculator prices any PIN pair, even ones Shadowfax does not serve | Shadowfax can appear in the shop's options list for a PIN it then refuses; GoKesari then books the next option automatically | Set the partner's PIN coverage in Admin to Shadowfax's served PINs |
| F-2 | `cancelled_by_seller` is not in Shadowfax's documented status list | Handled (mapped to Cancelled) | Ask Shadowfax for the complete status list |
| F-3 | Staging cannot move a shipment past "new" (no simulator, update API refuses) | Real pickup → delivered callbacks from Shadowfax are not yet seen | Ask the Shadowfax POC to push one staging AWB through picked → delivered with callbacks to the test-site URL |
| F-4 | Callbacks are unsigned and not retried by Shadowfax | Secret in the URL; missed callbacks are caught by tracking every 5 minutes | Confirm the callback field names (awb_number, status_id, remarks, rider_name, rider_contact) |
| F-5 | Pune 411001 / 411038 not served on Shadowfax staging | Shops there cannot use Shadowfax (on staging at least) | Confirm production coverage for GoKesari's areas |

## G. Return pickups (reverse logistics) — 01-Dec-2026, 23.00–23.40 IST

### G1. Shadowfax return API, direct calls (staging server)

| # | Check | Result |
|---|---|---|
| G1.1 | Serviceability, customer pickup | 411045, 400001, 560034 served; 411001 and 411038 not |
| G1.2 | Serviceability, delivery back to the seller | 411045 and 400001 (RTS) |
| G1.3 | Return rate 411045 → 411045, 0.5 kg | ₹79.00 + GST ₹14.22 = **₹93.22** |
| G1.4 | Place return pickup (return to seller, no door QC) | Success, AWB **R10757424713** |
| G1.5 | Same return number again | Same AWB (no duplicate) |
| G1.6 | Pickup from 411001 (listed as not served) | **Accepted** on staging, AWB R10757424721 (see G5-1) |
| G1.7 | Track | "New"; unknown AWB → 400 "Invalid AWB Number" |
| G1.8 | Cancel | **Refused** "Order is being processed. Please try cancelling after sometime", still 45 minutes later (see G5-2) |

### G2. GoKesari connector, live (`scripts/delivery/shadowfax-live-check.ts`, 23.37 IST)

Return price ₹93.22 · booking AWB R10757424768 · repeat booking → same AWB · track → Assigned ("New") · cancel →
not cancelled (Shadowfax "being processed"), reported as such. Forward steps re-run in the same pass: all as in B.

### G3. Unit tests (`tests/unit/delivery-shadowfax.test.ts`, return part)

Reverse section present; return price with `service: reverse` + GST; pickup body (customer → shop, return to
seller, return number, item return reason, `qc_required: false`, no label call); tracking by display name
("Out For Pickup" → at pickup); cancel by AWB; refused cancel = not cancelled; return callbacks use their own
table (`rts_d` = delivered to the shop) while deliveries keep theirs (`rts_d` = returned). **6/6 pass** (20/20 in the file).

### G4. Database tests (`tests/integration/delivery-shadowfax-returns.test.ts`)

| # | Scenario | Result |
|---|---|---|
| G4.1 | Shop sees Shadowfax with ₹93.22, books it; customer can neither list nor book couriers; second booking refused. Customer sees courier + AWB, no handover code, no fee, no time picker. Wrong token 401. Callbacks: assigned → **out for pickup** (Rider on the way) → **picked** (Pickup completed) → hub → **rts_d** (courier "delivered to the shop"); the shop then gets Goods received / Inspect. Repeat callback applied once. | Pass |
| G4.2 | Shop cancels before collection: first Shadowfax refuses (pickup stays booked, message to try again), then cancels → return back to Approved, can be booked again | Pass |
| G4.3 | Shadowfax cancels after "out for pickup" → pickup failed, return back to Approved | Pass |
| G4.4 | Customer cancels the return → the pickup is cancelled at Shadowfax too | Pass |
| G4.5 | Callbacks missed → the 5-minute tracking finds "Picked" and completes the pickup | Pass |

All return, delivery and Shadowfax tests: **148/148 pass** (one existing test updated: the return detail now
also has an empty `courier` field). Type check and lint clean.

### G5. Findings for Shadowfax

| # | Finding | Effect | Action |
|---|---|---|---|
| G5-1 | Staging accepted a return pickup from 411001, which its serviceability says it does not serve | GoKesari also checks the partner's coverage list before booking | Set coverage in Admin; confirm production rejects unserved pickup PINs |
| G5-2 | Return pickups cannot be cancelled on staging ("being processed", 45+ minutes) | GoKesari keeps the pickup booked and tells the shop to try later | Ask Shadowfax when a return pickup becomes cancellable |
| G5-3 | Return callbacks: Shadowfax sets up return callbacks separately from delivery callbacks | Same GoKesari webhook URL works for both | Ask Shadowfax to enable return callbacks to the same URL with `?token=` |
