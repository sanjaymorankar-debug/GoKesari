# Shop delivery staff: On duty / Off duty switch (29-Nov-2026)

The owner asked how to tell whether a shop's own delivery people are available. GoKesari riders
already have an Online / Offline switch with live location (Rider App v2, rule `riderZoning`); a
shop's own delivery staff (`shop_delivery_staff`) had only the owner's "Mark on duty" button, so
allocation trusted a flag that could be hours old.

## What it does (rule `shopStaffDuty`)

| Who | What |
|---|---|
| Delivery person | Signs in with the mobile the shop saved (code by SMS) and opens **/delivery-staff/duty**: a big On duty / Off duty pill (EN / HI / MR, same design as the rider header). Going on duty needs the phone's location; while on duty the page sends it about once a minute. One switch covers every shop that saved that mobile. |
| Cron (every minute, `timeout-sweep` → `shop-staff-duty`) | Takes off duty anyone on duty whose last location is older than `maxLocationAgeMinutes` (default 15) or who never sent one. |
| Allocation (`SHOP_RIDER`) and the delivery options list | Count only staff on duty **with a fresh location** (database clock). |
| Shop owner, Delivery staff page | "On duty now: n of m", and per person: On duty since hh:mm · location x min ago / On duty — location stopped / Off duty (taken off duty: location stopped). The owner can take someone off duty but not put them on (that needs the person's phone). |

Rule off (production default): nothing changes — no page (404), the API refuses, the sweep does nothing,
and the owner's On / Off duty buttons work as before.

Rule fields: `enabled` (default `false`), `maxLocationAgeMinutes` (1–240, default 15). Admin → Rules.

## Database (migration 0237, additive)

`shop_delivery_staff` gets `last_latitude`, `last_longitude`, `last_location_at`, `on_duty_since`,
`duty_changed_by` (STAFF / OWNER / AUTO) and `linked_user_id` (the account that used the switch; cleared
when the shop changes the person's mobile). Two indexes. The rule is seeded ON only where
`current_database() = 'gokesari_test'`. Rollback: `scripts/rollback-0237-shop-staff-duty.sql`.

## Who is "the staff member"

The signed-in account's **verified** mobile (`users.phone_e164` with `phone_verified_at`) matched to
active staff rows with the same mobile. A row already linked to another account is not followed.

## Turning it on at gokesari.com

Owner decision (flags: test on, prod off until the owner says). Before switching on, tell shops that
their delivery people must use the page: staff marked on duty by the owner without a location go off
duty within a minute of the switch.

## Tests

- `tests/unit/shop-staff-duty.test.ts` — freshness and duty state.
- `tests/integration/shop-staff-duty.test.ts` — API (sign-in, verified mobile, on / location / off),
  sweep through `timeoutSweep`, allocation ignoring stale staff, owner limits, re-linked mobiles.
