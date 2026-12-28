# Testing report — Rider App v2 + Rider Pay Plans (25-Nov-2026)

PR: https://github.com/sanjaymorankar-debug/GoKesari/pull/568 · Branch `feat/rider-app-v2-2026-11-25` · Migration 0212

## Run 1 — local (gk_rider_v2 test database, all migrations to 0212), 25-Nov-2026 14.55–15.15 IST

| Suite | Cases | Pass | Fail |
|---|---|---|---|
| Unit: pay formula (`rider-pay-plan.test.ts`) — worked examples ₹55 / ₹30, slab edges 2/4/7/10 km, first-mile cap, long-distance edge, extra drop, surge stacking, cap, rounding, quote lock, reroute tolerance, wait pay, plan checks, ledger balance | 42* | 42 | 0 |
| Unit: admin format helpers, rider safety, rider growth, earnings week, rider privacy key scan | 61 | 61 | 0 |
| Integration: pay plans + job board (RV2-001…014: flags off unchanged, migrated plan pays same, offer quote = locked quote, publish never changes a locked quote, publish needs simulation + note, rain surge on/off, job board off, privacy scan, **two riders accept at once → exactly one wins**, pass hides job, offline sees nothing) | 11 | 11 | 0 |
| Integration: rider safety (SOS raise / one-open / ack / close, insurance eligibility, nominee) | 4 | 4 | 0 |
| Integration: rider growth (referral qualify + reward once, tier, slot booking capacity race 5→2, reminders) | 8 | 8 | 0 |
| Regression: whole unit suite + delivery / rider / broadcast / payouts / cron integration (after merging staging) | 2,036 | 2,036 | 0 |
| Full integration suite (before merging staging) | 3,036 | 3,032 | 4 |

\* includes the earnings-calc suite run with it.

### Defects found and fixed
| # | Defect | Fix | Retest |
|---|---|---|---|
| RV2-D1 | Surge / quote-kit queries passed a JS Date into raw SQL (postgres-js bind error) | Use `gt()` column comparisons | Pass |
| RV2-D2 | `cron-safety-net` expected the old timeout-sweep keys | Added `riderSlotReminders` to the expected list | Pass |
| RV2-D3 | SOS "close" audited as "acknowledged" | New audit action `rider_sos.closed` | Pass |
| RV2-D4 | Migration number 0201 taken by #529 on staging | Renumbered to 0202, journal merged | Pass (fresh DB migrate) |

Open: `migrate-on-build.test.ts` (3 cases) timed out connecting to the local test server (CONNECT_TIMEOUT) — environment; decided by CI's own database in the staging queue.

## Run 1b — local, switches ON by default + staging merged (#582), 26-Nov-2026 10.25–11.20 IST

Owner decision 26-Nov-2026 01.50 IST: all eight rider switches ON by default (staging and production). Code defaults changed; tests that needed a switch off now switch it off themselves.

| Suite | Cases | Pass | Fail |
|---|---|---|---|
| RV2-000: all eight switches on by default (no saved setting) | 1 | 1 | 0 |
| Rider pay plans / growth / safety integration (with explicit "admin switches it off" cases) | 24 | 24 | 0 |
| Whole unit suite | 1,830 | 1,830 | 0 |
| Typecheck (`npm run typecheck`) | — | clean | — |
| Full integration suite (commit 4f2f4de5, after merging staging with #582) | 3,151 | 3,149 | 2 |

The 2 failures were `hdms-delivery-routes.test.ts` (HDMS access control), failing in `resetDatabase` under full-suite load. The file passes 6/6 run alone; not rider code.
Merge with #582: approved riders get the v2 frame and its bottom bar; everyone else on /delivery-partner gets #582's tab bar; never both.

## Run 2 — test.gokesari.com (staging)
Staging queue (batch #606 with #599, #602): CI, migration 0212, server deploy, post-deploy check and guest QA all passed; **staging-verified 26-Nov-2026 12.15 IST**. Manual rider / admin walk-through still open (tracker action item 1).

## Run 3 — gokesari.com (production)
Released in #611 (merged 26-Nov-2026 12.19 IST). Production database workflow (migration 0212) passed; /sw.js serves main head d8b3e8b3; **Post-deploy check passed 12.28 IST**. All eight rider switches ON by default (owner). Smoke test with a real rider account still open (tracker action item 2).

## Not covered yet
- Screens not yet seen in a browser / Expo WebView / 360 px phone — checked on staging in Run 2.
- Android / iOS store builds (1.14.0): owner's store login needed.
- Performance target (job list ≤ 1 s for 200 open jobs): the list reads one query + a batched quote kit; to be measured on staging.
