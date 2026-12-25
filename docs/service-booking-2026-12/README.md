# Appointments for service shops (24-Dec-2026)

Flag `service_booking_enabled` (migration 0264; ON on test.gokesari.com and,
since 20.15 IST 24-Dec-2026, on gokesari.com) together with rule
`consultBooking`. Released in #925. Built on the consultant booking engine
(`docs/consult-booking-2026-11`).

- Service shops (mobile repair, printing / photocopy, tent house, event
  management) and consultants show **Book an appointment** on the shop page —
  `src/server/consult/shop-booking.ts`, `src/components/consult/shop-booking-card.tsx`.
- Owners without a live booking page see "Take bookings online → Set up
  appointments" on Seller Central — `src/app/shop/page.tsx`.
- Four booking categories added with default SAC codes 998714, 998912,
  997329, 998596 — to be confirmed by the CA (owner decision D14).

Decisions and the code check: `docs/releases-2026-12-24/DECISIONS.md` (P49,
P50). Test cases TC-CON-027…029.
