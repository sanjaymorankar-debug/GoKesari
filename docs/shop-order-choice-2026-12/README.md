# Slim shop header + Now / Schedule delivery choice (24-Dec-2026)

Flag `shop_order_choice_enabled` (migration 0263; ON on test.gokesari.com and,
since 20.14 IST 24-Dec-2026, on gokesari.com). Released in #925.

- Food and goods shops (`categoryGroupOf(shopType) === "SHOPPING"`) open with a
  slim header; hours, payments, contact, directions and address are under
  **Shop info** — `src/app/shops/[slug]/page.tsx`.
- Cart: **Now** (delivered within 1 hour) or **Schedule** → **Shop delivers**
  (booked slot) or **Pick up** (chosen time, no delivery fee) —
  `src/components/cart-view.tsx`, `src/app/cart/page.tsx`.
- Services and consultants are excluded; they get appointments
  (`docs/service-booking-2026-12`).

Decisions and the code check: `docs/releases-2026-12-24/DECISIONS.md`
(P46–P49). Test cases TC-CART-032…037.
