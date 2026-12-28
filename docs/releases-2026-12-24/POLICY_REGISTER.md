# GoKesari policy register — 24-Dec-2026

Every owner decision the product flows follow, newest first: P01–P58. Same
register as the product flows v2026.12.24 (section "Policy register") and the
tracker workbook GOKESARI_USER_STORIES_AND_FLOWS_2026-12-24.xlsx (sheet
"Policies"). P46–P58 were added on 24-Dec-2026; the code behind each is
listed in [DECISIONS.md](DECISIONS.md). Stage refs (F2.5 …) point to the flows.

| Ref | Date | Policy | Switch / where | Stages |
|---|---|---|---|---|
| P58 | 24-Dec-2026 | Release queue: add 'ready-for-staging' only after the PR's own CI checks are green (labelling while they run gets 'staging-blocked'). Only 'Production database' (prod-db) is required to merge; the 'staging-queue' status may stay pending. | CLAUDE.md, staging queue | F12.1, F12.4 |
| P57 | 24-Dec-2026 | The three new switches went ON for all of India on gokesari.com on the owner's word, after release #925 passed on test.gokesari.com; each change recorded with its reason in Admin → Feature flags. | Admin → Feature flags | F12.7 |
| P56 | 24-Dec-2026 | Owner may say 'release now': #925 and #929 went to gokesari.com the same evening as soon as staging passed, one at a time, outside the 23.00 window. | release process | F12.5 |
| P55 | 24-Dec-2026 | An old order that a delivery partner still holds (offered, accepted or picked up) cannot be closed this way; operations close it from Help. | close_old_orders_enabled (built default) | F2.9, F4.5 |
| P54 | 24-Dec-2026 | First one is final: whoever closes an old order first decides; the other side cannot change it afterwards (owner). | close_old_orders_enabled | F2.9, F4.5 |
| P53 | 24-Dec-2026 | An old order closed as Rejected goes through the normal shop / operator cancel: anything paid online or by wallet is refunded in full and stock is restored (owner: 'Paid ones refund'). | close_old_orders_enabled; cancelOrder | F2.9, F4.5, F11.5 |
| P52 | 24-Dec-2026 | An old order closed as Completed moves no money: no payment, no cash-on-delivery record, no shop payout, no commission, no shop-wallet charge, no referral or dealer reward, no invoice. The other side is told and can raise a dispute. | close_old_orders_enabled; orders.closed_as_old_* | F2.9, F4.5, F11.5 |
| P51 | 24-Dec-2026 | An order placed more than 1 day ago and still open (Pending … Out for delivery, Failed) may be closed by its customer or its shop (owner, staff with orders.edit, operations) as Completed or Rejected. Shops see an 'Old open orders' card on Seller Central → Orders. | flag close_old_orders_enabled (ON on gokesari.com since 20:15 IST 24-Dec) | F2.9, F4.5 |
| P50 | 24-Dec-2026 | Service shops take appointments through the consultant booking engine: 'Book an appointment' on the shop page (services, duration, fee incl. deposit, modes; Book opens the free times for that service); shops without a live booking page show Call / WhatsApp to book; owners are prompted 'Take bookings online → Set up appointments'. Four booking categories added (SAC 998714, 998912, 997329, 998596 — to be confirmed by the CA). | flag service_booking_enabled (ON on gokesari.com since 20:15 IST 24-Dec) + rule consultBooking | F17.5 |
| P49 | 24-Dec-2026 | The slim header and the delivery choice apply only to food and goods shops. Service shops (mobile repair, printing / photocopy, tent house, event management) and consultants get appointment booking instead. | categoryGroupOf(shopType) = SHOPPING | F2.2, F2.5, F17.5 |
| P48 | 24-Dec-2026 | Pickup: no delivery address and no delivery fee; the wallet is not offered; pay online (when rule uxAudit2026.checkoutPayments is ON) or in cash at the shop; the pickup time reaches the shop as 'Pickup: …'. | flag shop_order_choice_enabled | F2.5, F2.6 |
| P47 | 24-Dec-2026 | Cart delivery choice for food and goods shops: 'Now' = delivered within the next hour; 'Schedule' = the shop delivers at a booked time, or the customer picks up at the store at a chosen time. Shown only when every shop in the cart delivers. | flag shop_order_choice_enabled | F2.5 |
| P46 | 24-Dec-2026 | Food and goods shops (shopping group) open with a slim shop header: logo, name, open / closed, 'Delivery within 1 hour' (or 'Delivery from …' / 'Pickup only'), minimum order, rating and a Call icon. Hours, delivery hours, payments, WhatsApp / Message, Directions, fees, reviews and address move under 'Shop info'. Products start on the first screen. | flag shop_order_choice_enabled (ON on gokesari.com since 20:14 IST 24-Dec) | F2.2 |
| P01 | 22-Dec-2026 | Orders can be placed while a shop is closed; an order never expires unless the shop or an admin rejects it. | rule shopAcceptance stays OFF | F2.4, F4.5 |
| P02 | 10-Dec-2026 | Every commission and TDS deduction is kept in the database; monthly statement shows both; the CA files 26Q / Form 16A. | tax/commission-tds | F7.6, F11.7, F11.8, F13.3 |
| P03 | 10 & 20-Dec-2026 | Dealer commission is paid monthly from GoKesari's own SBI account by bulk file: close on the 1st, owner approves in the app, bank checker approves, paid on the 5th. No Cashfree Payouts or RazorpayX for commission. | rule dealerBankRun (OFF) | F7.6, F9.4, F11.7 |
| P04 | 22-Dec-2026 | Admin may bulk-import a shop's POS list; SKUs keep the shop's POS code; non-products are left out with reasons. | /admin/product-import | F4.2, F10.7 |
| P05 | 23-Dec-2026 (replaces 16 & 17-Dec) | Delivery fee by distance: order below ₹200, the customer pays the actual trip cost; ₹200 and above, the shop pays up to 5% of the order (food shops, restaurants, cloud kitchens 15%) and the customer the rest; platform fee ₹5 flat on every order; the shop pays 2% platform charges on products, hidden from the customer, and gets a daily e-mail (none on a day without orders); GST on delivery recovered from the shop. Policy: GOKESARI_DELIVERY_CHARGES_POLICY_2026-12-23. | rules deliveryFees, recoverDeliveryGst (OFF) | F2.5, F11.4 |
| P06 | 17-Dec-2026 | The 2% commission (+GST) is charged on item value only, not on delivery or platform fee. Owner wants Cashfree split at source. | order_financials | F3.3, F4.7, F11.2, F11.3, F17.4 |
| P07 | 12-Dec-2026 | PAN, GSTIN, Udyam and FSSAI checks move to Cashfree (pay per use); FSSAI release held until Cashfree activates. | rule sellerVerification.cashfreeDocTypes | F3.4, F8.2, F10.6 |
| P08 | 13-Dec-2026 | Puja Samagri is a shop category, not a menu item; Event Management has its own advert page. | #858, #860 | F2.1, F18.4 |
| P09 | 11-Dec-2026 | Partner first: ready orders go to delivery partners unless the shop chose its own delivery; GoKesari riders are not offered orders by default; 3 tries then the shop delivers. | rule deliveryAllocation.channelOrder | F4.6, F5.1, F5.2, F5.4, F6.3 |
| P10 | 15 & 16-Dec-2026 | Menus show 'Invite friends' (customer code); dealers, franchisees and super franchisees also get 'Invite shop' that opens shop registration with their code. | #867, #873 | F1.7, F2.10, F3.1, F7.3, F8.4 |
| P11 | 15-Dec-2026 | Shop referrals: new shop 10% off the fee, referring shop ₹200 wallet credit, max 20 a year. | rule shopReferrals (check) | F3.1, F3.7, F4.10 |
| P12 | 09 & 16-Dec-2026 | Photos are saved even if the AI fails; customers swipe and zoom photos; seller screens should match or beat the best seller dashboards. | #822, #877, #878 | F2.2, F2.5, F4.2, F4.4 |
| P13 | 16-Dec-2026 | All of a shop's products on one page with in-shop search and filters; no pagers on customer product lists. | #875, #876 | F2.2 |
| P14 | 08 & 11 & 14-Dec-2026 | Each shop sets delivery hours separate from opening hours; a day may have two opening windows; closed-for-delivery shops take booked-time orders. | shops.delivery_hours; #842, #863 | F2.5, F4.1 |
| P15 | 13-Dec-2026 | Shops can add a single own product; Excel rows with unknown Product IDs become own products. | #858 | F3.9, F4.2 |
| P16 | 14-Dec-2026 | Cash on delivery and advance booking are on for every shop (COD up to ₹2,000). | #864 | F2.5, F2.6 |
| P17 | 10-Dec-2026 | Restaurants on Petpooja receive GoKesari orders in their POS; ON on staging only; prod on the owner's word. | #833 | F4.3, F10.6 |
| P18 | 11-Dec-2026 | Pilot area is Kharadi, Pune; Maharashtra later; partner coverage is checked for Kharadi pins first. | — | F2.1 |
| P19 | 14-Dec-2026 | Adloggs on hold (3 days); Borzo added as connector, live token after two test orders. | #866 | F5.3, F10.6 |
| P20 | 11-Dec-2026 | Partner priority decides: Shiprocket Quick first (10), the rest fallback. | delivery_providers.priority | F5.3, F5.4, F10.6 |
| P21 | 07-Dec-2026 | Rider sign-up: 12 items in 2 steps; police verification off; emergency contact after approval. | #808 | F6.1, F6.2 |
| P22 | 06-Dec-2026 | Agreements accepted with one tick and a typed name on the same screen; no SMS code. | — | F3.3 |
| P23 | 25-Nov & 06-Dec-2026 | Switches: test ON, prod OFF until the owner says; test site has relaxed sign-in. | platform_settings + four-eye | F1.2, F10.5, F12.7 |
| P24 | 27 & 30-Nov-2026 | One-factor sign-in by default; periodic second check by role; staff every time; big-order code. | flag dual_auth ON | F1.2, F1.3, F1.5, F3.2 |
| P25 | 29-Nov-2026 | Identity verification switched OFF on gokesari.com (owner). | identity verification switch | F3.4 |
| P26 | 21-Nov-2026 | Wizard food shops can go live without FSSAI for 90 days; admin may give a 30-day override. | DI-14 | F3.5, F4.8 |
| P27 | 19-Nov & 01-Dec-2026 | Production gateway is Cashfree; online payments ON. | PAYMENT_GATEWAY=CASHFREE | F2.6, F11.1 |
| P28 | 21 & 22-Nov-2026 | Must-have before live: GST or PAN, FSSAI for food; admin sets must-have / promise / optional per shop type. | /admin document rules | F3.5, F4.8, F10.5 |
| P29 | 28-Nov-2026 | Registration fee can be paid later, approved by the code's dealer (admin fallback). | pay later (OFF) | F3.7 |
| P30 | 20–27-Nov-2026 | Free dealer 20% one-time (no monthly); franchise 25% own / 4% / 3% team + 20% of GoKesari's 2% in zone; super dealer extra 3% team fees + 2% of commission. | dealer scheme engine | F4.9, F7.1, F7.4, F8.1, F8.5, F9.1, F9.3, F11.2, F13.1, F13.5 |
| P31 | 27-Nov-2026 | Sign-in is one mobile/e-mail box + I agree + Get code; no Google or link. | /signin | F1.1 |
| P32 | 01-Dec-2026 | Dealer statements every Monday (even ₹0) and on the 1st with FY-to-date; copies to ceo@gokesari.com. | cron | F7.5, F11.6 |
| P33 | 05-Dec-2026 | Grocery supermarket sections: 33 sections at /grocery. | #797 | F2.1 |
| P34 | 30-Nov-2026 | Franchise fee in full or 25% + 3/6 EMIs; 7 days late suspended, 30 days zone released. | #728 | F8.3, F8.6 |
| P35 | 23-Nov-2026 | Guests build a browser cart; sign-in only at Place order. | #504 | F2.3 |
| P36 | Oct-2026 | Rider cash-out ₹100–₹10,000, weekly or monthly, no fee; TDS 194C. | gig payouts | F6.6, F11.7 |
| P37 | Nov-2026 | Finished PRs go through the staging queue; never merge into staging by hand. | ready-for-staging | F12.1, F12.2 |
| P38 | 12-Dec-2026 | The same PR number carries a change from CI to production. | #850 | F12.3 |
| P39 | 25-Nov & 17-Dec-2026 | Production database check migrates before merge; post-deploy check compares the exact commit served. | prod-db, #883, #900 | F12.4, F12.6 |
| P40 | 20-Nov-2026 | Production releases once a day at 23.00 IST unless the owner says release now. | — | F12.5 |
| P41 | 27-Nov-2026 | Returns within 2 days; food and medicines not returnable; ₹0 cancellation charge after packing; commission held until the return window + 1 day and reversed on refund (clawback). | spec v3 F16, F22 | F2.9, F11.8 |
| P42 | 27-Nov-2026 | Free dealer scheme valid 12 months, no tail; paid franchise 1 year + 2-year tail; a second buyer of a zone inherits no shops; buyers after the first 25 get the same recurring rate. | spec v3 S8, S9, Q6 | F7.4, F8.1, F8.5, F8.6 |
| P43 | 23 & 27-Nov-2026 | No society fee; account deletion after 90 days; tax records kept 8 years, the rest anonymised. | spec v3 S11, S12; #518 | F14.1, F16.3, F16.4 |
| P44 | 27-Nov-2026 | First support reply within 4 working hours; fee for paid support services decided later (switch OFF). | spec v3 S7, Q12 | F15.3, F15.5 |
| P45 | 20-Nov-2026 | GoKesari Health ON in production at launch; Prime listing free (₹999 + 2% later); medical shops pay the same 2%. | Health module | F17.1, F17.2, F17.3, F17.4 |
