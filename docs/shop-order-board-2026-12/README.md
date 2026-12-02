# Shop order board (02-Dec-2026)

Owner's request (02-Dec-2026, with screenshots of a food-delivery partner app used by Shidori / RV Foods):
the same simple order flow in GoKesari Seller Central, for **every shop type and every product**, in
GoKesari's own look.

Flag **`shop_order_board_enabled`** (migration 0246): **ON on test.gokesari.com, OFF on gokesari.com**
until the owner says. Off = Seller Central → Orders works exactly as before.

## What the shop owner sees (Seller Central → Orders)

**Search box** — "Enter order no. to find it". Type any part of the order number (`#`, spaces and
capitals don't matter); matching orders from every tab are listed.

**Tabs** (each with a live count; a message when empty):

| Tab | Orders in it (existing statuses) |
|---|---|
| **New** | Paid, waiting for the shop to accept (`CONFIRMED`). Stays here even for a later delivery: it must be accepted in time. |
| **Preparing** | Accepted / being packed (`ACCEPTED`, `PREPARING`). Empty: "No orders are currently being prepared!" |
| **Ready** | Packed, waiting for the rider or courier (`READY`, `ASSIGNED`). |
| **Out for delivery** | With the rider (`PICKED_UP`, `OUT_FOR_DELIVERY`), plus failed / returned deliveries that still need the shop (`FAILED`, `RETURNED`). |
| **Scheduled** | Accepted orders for later: the customer's slot starts more than 2 hours from now, or the delivery day is after today (IST). They move to Preparing / Ready by themselves 2 hours before the slot. |
| **Completed** | Delivered, cancelled, refunded, disputed. |

The page refreshes itself every 30 seconds while it is open.

**Each order card:** order number, time and date (IST), status, Home delivery or Pickup from shop,
the customer's **first name and area** (as on the packing slip) and **phone number, with a Call
customer button** while the order is open (not after it is delivered or cancelled), amount and **ONLINE / COD**, the
**pickup OTP** the shop tells the rider at handover (while a rider is assigned), the rider's or
courier's **name, phone (tap to call) and status** (assigned / picked up / delivered; a courier such
as Shadowfax shows its own status, masked phone and a Track link), and **Order instructions** (the
customer's note and delivery instructions) behind a link.

**One big button** — the next step, using the same order actions as before:

| Order is | Button | What it does |
|---|---|---|
| New | **Accept order** | Accepts (reject is under More actions) |
| Accepted | **Start preparing** | Starts packing (with flow F3 on: **Ready** straight away) |
| Preparing | **Ready** — food shops: **Food is ready** | Marks packed and ready |
| Ready, shop uses GoKesari delivery | **Find rider** | Starts the rider / delivery-partner search |
| Ready, shop delivers itself | **Dispatched** | Out for delivery |
| Out for delivery, own delivery | **Delivered** | Marks delivered |
| A rider / courier has it | grey/blue state ("Rider is coming", "Out with rider") | Nothing to press — the rider completes it with the customer's code |
| Delivered | green **Delivered ✓** | — |

Next to it: **Call customer**, **Rider** (calls the rider, once one is assigned) and **More actions**, which opens the full order panel
as before: reject, substitutes, remove an item, delivery options, the fulfilment planner, packing slip
and pickup QR, retry or return a failed delivery, cancel & refund, invoice and delivery photo.

Nothing new is allowed: every button calls the existing order API, which still checks who may do what
(the shop's owner, or shop staff on duty) and which status may follow which.

## Decisions for the owner

1. **No new order statuses were added.** "Ready" already existed; "Scheduled" is a view (accepted
   orders whose slot / day is later), not a status. A partner app's "Scheduled" is the same idea.
2. **The OTP on the card is the pickup OTP** (the shop gives it to the rider). The customer's
   delivery OTP is never shown to the shop — it is what proves the customer received the order.
3. **Calling the customer — decided by the owner 02-Dec-2026: yes.** The card shows the customer's
   number and a Call customer button while the order is open; it disappears once the order is
   delivered, cancelled or refunded.
4. **Production:** switch `shop_order_board_enabled` ON at Admin → Feature flags when you are happy
   with it on test.gokesari.com (it can be limited to some districts).
