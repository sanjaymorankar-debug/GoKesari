# GoKesari delivery charges policy

Version 23-Dec-2026 (owner). Replaces the 16-Dec policy (₹40 flat above ₹199, free above ₹1,000 / ₹500).
Switch: rule `deliveryFees` (**OFF** on gokesari.com until the owner turns it on). Code: `src/lib/delivery-fee-calc.ts`, migration `0259_delivery_fee_shop_cap.sql`.

## The rule

The delivery charge is **dynamic**: it is the actual cost of the trip from the shop to the customer's address, worked out from the distance (km) before the customer pays.

| Order value (items, one shop) | Grocery and other shops | Food shops, restaurants, cloud kitchens |
|---|---|---|
| **Below ₹200** | Customer pays the actual delivery cost. Shop pays ₹0. | Same |
| **₹200 and above** | Shop pays the delivery cost **up to 5% of the order value**; customer pays the rest | Shop pays **up to 15%**; customer pays the rest |
| **Platform fee, every order** | **₹5 or 2% of the order value, whichever is higher** | Same |

* Order value = the items in that shop's order, before any coupon. Delivery and platform fee are not part of it.
* "Food" is the delivery group Food & Cloud Kitchens: restaurants, fast food, cafés, sweet shops, bakeries.
* Speciality Retail (gifts, cosmetics, electronics and other shops) follows the grocery rule (5%) until the owner sets another figure.
* Pickup at the shop: no delivery charge; the platform fee still applies.
* The commission (2% + GST) stays on item value only.

## How the trip cost is worked out

1. The customer's address (map point) and the shop's location give the distance.
2. Price, in this order: the live quote of the delivery partner that would be booked (Shiprocket Quick first on gokesari.com); if none answers, GoKesari's rider pay for that distance.
3. The price is shown in the cart and locked for 15 minutes for that address. A different address is priced again.
4. If the trip cannot be priced (no map point), ₹40 is used.
5. When GST on delivery is recovered (setting `recoverDeliveryGst`, off until the CA confirms), the GST is part of the trip cost.

## Worked examples (trip cost ₹60)

| Shop | Items | Shop's limit | Customer delivery | Shop pays | Platform fee | Customer total |
|---|---|---|---|---|---|---|
| Grocery | ₹150 | — | ₹60 | ₹0 | ₹5 | ₹215 |
| Grocery | ₹500 | 5% = ₹25 | ₹35 | ₹25 | ₹10 | ₹545 |
| Grocery | ₹2,000 | 5% = ₹100 | ₹0 | ₹60 | ₹40 | ₹2,040 |
| Food | ₹150 | — | ₹60 | ₹0 | ₹5 | ₹215 |
| Food | ₹300 | 15% = ₹45 | ₹15 | ₹45 | ₹6 | ₹321 |
| Food | ₹400 | 15% = ₹60 | ₹0 | ₹60 | ₹8 | ₹408 |

## After delivery

* The rider or partner is paid the final trip cost.
* Shop pays: final cost − what the customer paid for delivery, never below ₹0 and never above its limit (5% / 15%). From settlement for online orders, from the shop wallet for cash orders when the wallet collects commission.
* If the final cost is higher than quoted and the shop's limit is reached, **GoKesari pays the difference**. If it is lower, the shop pays less.
* Shop delivers the order itself: the shop keeps the delivery charge the customer paid.
* Below ₹200 the shop never pays; GoKesari bears or keeps any difference from the quoted price.

## Flowchart

```mermaid
flowchart TD
  A[Customer adds items from one shop] --> B{Pickup at shop?}
  B -- Yes --> P[Delivery ₹0]
  B -- No --> C[Trip cost by distance:<br/>partner quote, else rider pay;<br/>no map point → ₹40]
  C --> D{Order value below ₹200?}
  D -- Yes --> E[Customer pays the full trip cost<br/>Shop pays ₹0]
  D -- No --> F{Shop group}
  F -- Grocery / other --> G[Shop limit = 5% of order value]
  F -- Food / restaurant / cloud kitchen --> H[Shop limit = 15% of order value]
  G --> I[Customer delivery = trip cost − shop limit, not below ₹0]
  H --> I
  E --> J[Platform fee = higher of ₹5 and 2% of order value]
  I --> J
  P --> J
  J --> K[Customer pays items + delivery + platform fee<br/>price locked 15 minutes]
  K --> L[Order delivered]
  L --> M[Shop pays final cost − customer delivery,<br/>0 to its limit; GoKesari bears any excess]
```

## Admin

Admin → Settings → more → Delivery groups, per group: actual-cost limit (₹199.99), shop pays up to (%), fallback fee (₹40), free above (empty = off). Platform fee minimum and % : Business rules → `deliveryFees` (`platformFeePaise` 500, `platformFeeBp` 200). Every change is logged with who and when.

## Before switching on gokesari.com

1. Full order test on test.gokesari.com (grocery and food, below and above ₹200, online and cash, pickup).
2. CA: GST on delivery and on the platform fee; invoice wording.
3. Tell shops (English, Hindi, Marathi), especially the 5% / 15% share.
4. Rule `fulfilmentOptions` on, so shops see their share before choosing GoKesari delivery.
