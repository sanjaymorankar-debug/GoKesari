# GoKesari delivery charges policy

Version 23-Dec-2026, second brief (owner). Replaces the first 23-Dec version (platform fee "₹5 or 2%") and the 16-Dec policy (₹40 flat above ₹199, free above ₹1,000 / ₹500).
Switch: rule `deliveryFees` (**OFF** on gokesari.com until the owner turns it on); the shop's daily e-mail has its own switch, `deliveryFees.shopDailyEmail` (off by default).
Code: `src/lib/delivery-fee-calc.ts`, `src/server/services/delivery-groups.ts`, `src/server/services/shop-daily-statement.ts`, migration `0259_delivery_fee_shop_cap.sql`.

## 1. What the customer pays

**Product price + delivery charges (by distance, worked out live) + ₹5 platform fee (flat) + applicable taxes.**

* **Products:** the shop's prices. They already include GST, so no tax is added on top of them.
* **Platform fee:** ₹5 flat on every order, delivery or pickup. GoKesari's revenue; never shared with the shop.
* **Delivery charges:** the actual trip cost from the shop to the customer's address, split between the customer and the shop (section 3).
* The customer never sees the shop's platform charges (section 2).

## 2. What the shop pays GoKesari

**Platform charges = 2% of the order value (products only; never on delivery charges or the customer's ₹5).**

* This is the shop's commission (Admin → Finance → Commission; 2% by default). It is deducted when the shop is paid, and it is shown to the shop only: Finance, the payout statement ("Platform charges (commission on products)") and the daily e-mail.
* GST on GoKesari's fees and statutory deductions (TCS / TDS) are shown separately on the payout statement, as today.

## 3. Delivery charges are always shared between the customer and the shop

| Order value (products, one shop) | Grocery and other shops | Food shops, restaurants, cloud kitchens |
|---|---|---|
| **Below ₹200** | Customer pays the actual delivery cost. Shop pays ₹0. | Same |
| **₹200 and above** | Shop pays the delivery cost **up to 5% of the order value**; customer pays the rest | Shop pays **up to 15%**; customer pays the rest |
| **Platform fee (customer)** | **₹5 flat** | **₹5 flat** |
| **Platform charges (shop)** | **2% of order value** | **2% of order value** |

* Order value = the products in that shop's order, before any coupon.
* "Food" is the delivery group Food & Cloud Kitchens: restaurants, fast food, cafés, sweet shops, bakeries.
* Speciality Retail (gifts, cosmetics, electronics and other shops) follows the grocery rule (5%) until the owner sets another figure.
* Pickup at the shop: no delivery charge; the ₹5 platform fee still applies.

### How the trip cost is worked out (delivery configuration)

1. The customer's address (map point) and the shop's location give the distance in km.
2. Price, in this order: the live quote of the delivery partner that would be booked (Shiprocket Quick first on gokesari.com); if none answers, GoKesari's rider pay for that distance.
3. The price is shown in the cart and locked for 15 minutes for that address. A different address is priced again.
4. A delivery address without a map point is never guessed (owner, 23-Dec-2026): the order is not placed until the customer edits the address and sets its location on the map (GPS or pin), or chooses pickup at the shop. Pickup needs no location.
5. When GST on delivery is recovered (setting `recoverDeliveryGst`, off until the CA confirms), that GST is part of the trip cost.

## 4. What the shop sees on each order

* The list of products the customer ordered, the order total, and **"Products ₹X · delivery collected ₹Y"**: the delivery charges the customer paid.
* **Own delivery = delivery charges refunded (owner, 23-Dec-2026).** The cart and the order page say next to the delivery charges: *"If the shop delivers your order itself, these delivery charges are refunded to you (only the delivery charges you paid)."* When the shop delivers the order itself, the moment it is marked delivered GoKesari refunds the customer **only the delivery charges the customer paid** (not the ₹5 platform fee, not the shop's part of the trip): cash orders to the GoKesari wallet, online orders to the original payment or wallet. The same amount comes off the shop's payout, so for its own delivery the shop keeps goods − platform charges. Nothing is refunded when a GoKesari rider or courier delivered. Switch: `deliveryFees.refundOwnDelivery` (on by default). If it is switched off, the shop has a **"Return delivery fee ₹X to customer"** button on the delivered order instead (same money flow, asks once). The order card, Finance, the payout statement ("Adjustment: Delivery charges refunded…") and that day's e-mail show the refund.
* Before choosing GoKesari delivery, the shop sees its share of the trip and its limit ("your limit ₹45").

## 5. When the shop is paid

For every delivered order: **order value − platform charges (2%) + delivery charges it keeps − delivery share it pays = what it receives.**

* **Shop delivers itself:** it keeps the delivery charges the customer paid.
* **GoKesari delivers:** the rider / partner is paid the final trip cost; the shop pays final cost − what the customer paid for delivery, never below ₹0 and never above its limit (5% / 15%). If the final cost is higher than quoted and the limit is reached, **GoKesari pays the difference**.
* The customer's delivery charge is fixed at checkout and never changes afterwards. **If the trip costs more than quoted, the shop pays the extra** (owner, 23-Dec-2026), even above its 5% / 15% share; if it costs less, the shop pays less. Below ₹200 the shop normally pays nothing (the customer paid the quoted trip); only a dearer trip's extra is the shop's, and a cheaper trip's saving stays with GoKesari.
* The deductions show on the shop's Finance page ("you receive ₹…" on each order), on the payout statement (PDF and CSV, e-mailed with each payout) and on GoKesari's invoice for its fees.
* Cash-on-delivery orders: the cash the shop collected at the door is counted against what it is owed.

## 6. Daily e-mail to every shop owner

Every morning at 05:00 IST, each shop owner whose shop **delivered at least one order the day before** gets one e-mail:

| Order no. | Order value | Delivery collected | Delivery you get | Delivery you pay | Platform charges | You receive |
|---|---|---|---|---|---|---|
| one row per order, then a total row | | | | | | |

* "Delivery collected" is what the customer paid for delivery. Delivery charges refunded that day for the shop's own deliveries are listed and taken off "You receive". A day without orders still sends no e-mail; a return on such a day shows in Finance and the payout statement.
* **No order that day → no e-mail.**
* Sent once per shop and day (a repeated run sends nothing new). Switch: `deliveryFees.shopDailyEmail`.

## 7. Worked examples (trip cost ₹60)

| Shop | Products | Customer pays (products + delivery + ₹5) | Shop's delivery share | Shop's platform charges (2%) | Shop receives |
|---|---|---|---|---|---|
| Grocery | ₹150 | ₹150 + ₹60 + ₹5 = **₹215** | ₹0 | ₹3 | ₹147 |
| Grocery | ₹500 | ₹500 + ₹35 + ₹5 = **₹540** | ₹25 (5%) | ₹10 | ₹465 |
| Grocery | ₹1,000 | ₹1,000 + ₹10 + ₹5 = **₹1,015** | ₹50 (5%) | ₹20 | ₹930 |
| Grocery | ₹2,000 | ₹2,000 + ₹0 + ₹5 = **₹2,005** | ₹60 | ₹40 | ₹1,900 |
| Food | ₹300 | ₹300 + ₹15 + ₹5 = **₹320** | ₹45 (15%) | ₹6 | ₹249 |
| Food | ₹400 | ₹400 + ₹0 + ₹5 = **₹405** | ₹60 | ₹8 | ₹332 |
| Grocery, shop delivers itself | ₹500 | ₹500 + ₹35 + ₹5 = **₹540** | gets ₹35 | ₹10 | ₹525 |

## 8. Flowchart

```mermaid
flowchart TD
  A[Customer adds products from one shop] --> B{Pickup at shop?}
  B -- Yes --> P[Delivery ₹0]
  B -- No --> C[Trip cost by distance, live:<br/>partner quote, else rider pay;<br/>no map point → order asks for the location]
  C --> D{Order value below ₹200?}
  D -- Yes --> E[Customer pays the full trip cost<br/>Shop pays ₹0]
  D -- No --> F{Shop group}
  F -- Grocery / other --> G[Shop limit = 5% of order value]
  F -- Food / restaurant / cloud kitchen --> H[Shop limit = 15% of order value]
  G --> I[Customer delivery = trip cost − shop limit, not below ₹0]
  H --> I
  E --> J[Customer pays products + delivery + ₹5 platform fee<br/>taxes included; price locked 15 minutes]
  I --> J
  P --> J
  J --> K[Shop gets the order: products, total,<br/>delivery collected - own delivery: customer's<br/>delivery charges refunded, taken from its payout]
  K --> L[Order delivered]
  L --> M{Who delivered?}
  M -- Shop itself --> N[Shop keeps the delivery collected]
  M -- GoKesari rider / partner --> O[Shop pays trip − delivery collected,<br/>its share, plus any extra if the trip<br/>costs more than quoted]
  N --> Q[Shop receives: order value − 2% platform charges<br/>+ delivery kept − delivery share]
  O --> Q
  Q --> R[Payout statement and invoice show the deductions]
  Q --> S[Next morning 05:00 IST: daily e-mail<br/>only if the shop had orders]
```

## 9. Admin

* Admin → Settings → more → Delivery groups, per group: actual-cost limit (₹199.99), shop pays up to (%), fallback fee (₹40), free above (empty = off). Every change is logged with who and when.
* Business rules → `deliveryFees`: `platformFeePaise` 500 (the customer's ₹5), `platformFeeBp` 0 (if set above 0 the customer pays the higher of ₹5 and that %), `shopDailyEmail`.
* Admin → Finance → Commission: the shop's platform charges (2%).

## 10. Before switching on gokesari.com

1. Full order test on test.gokesari.com (grocery and food, below and above ₹200, online and cash, pickup, shop's own delivery), and the next morning's shop e-mail.
2. CA: GST on delivery and on the ₹5 platform fee; invoice wording; the Seller SLA wording "2% of the order value" (products only).
3. Tell shops (English, Hindi, Marathi): the 5% / 15% delivery share, the 2% platform charges, the daily e-mail.
4. Rule `fulfilmentOptions` on, so shops see their share before choosing GoKesari delivery.
