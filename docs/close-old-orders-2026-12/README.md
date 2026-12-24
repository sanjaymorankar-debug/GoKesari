# Closing old orders (24-Dec-2026)

Flag `close_old_orders_enabled` (migration 0265 also adds
`orders.closed_as_old_at / _by / _outcome`; ON on test.gokesari.com and, since
20.15 IST 24-Dec-2026, on gokesari.com). Released in #925.

- An open order placed more than 1 day ago may be closed by its customer or its
  shop as **Completed** (no money moves at all) or **Rejected** (normal cancel,
  full refund of anything paid). First one is final. Not while a delivery
  partner holds the order.
- Code: `src/server/services/old-orders.ts`,
  `src/app/api/orders/[id]/close-old/route.ts`,
  `src/components/close-old-order.tsx`, `src/components/old-open-orders.tsx`.
- Tests: `tests/integration/close-old-orders.test.ts` (TC-OLD-001…007).

Owner decisions (24-Dec-2026): "Paid ones refund", "First one is final".
Details and the code check: `docs/releases-2026-12-24/DECISIONS.md` (P51–P55).
