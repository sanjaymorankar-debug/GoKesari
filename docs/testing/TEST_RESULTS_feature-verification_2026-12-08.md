# Feature verification against the development and testing trackers — 08-Dec-2026

Owner request, 08-Dec-2026 10.37 IST: check gokesari.com and verify every feature and function using the
development tracker and the testing tracker, and update the testing tracker with all test cases and feature details.
All times IST (UTC + 5:30).

| Item | Value |
|---|---|
| Production | gokesari.com, release #818 (`4a7e71fd`), `/sw.js` VERSION checked 12.40 IST |
| Staging | test.gokesari.com, same commit |
| Development tracker | `docs/gokesari-audit/GOKESARI_FEATURE_STATUS_REPORT_2026-12-08.xlsx` (new; previous 20-Nov-2026) |
| Testing tracker | `test-cases.xlsx` (statuses written back), `docs/testing/GOKESARI_MASTER_TEST_REGISTER.xlsx`, manual workbook `docs/testing/manual/GOKESARI_MANUAL_TEST_WORKBOOK_2026-12-08.xlsx` (version 3.0) |
| Runs | `docs/testing/qa-runs/2026-12-08-production-feature-verification-guest.json`, `docs/testing/qa-runs/2026-12-08-staging-feature-verification.json` |

## 1. Development tracker vs testing tracker

- 91 releases were merged into `main` between 20-Nov and 08-Dec-2026 (sheet *Releases since 20-Nov* of the
  feature status report).
- The 07-Dec register (#809, `cases-added-2026-12-07.json`, 252 cases) already covered most of them. What it did
  not cover got **55 cases, 7 scenarios and 4 journeys (SC-65 … SC-68)** today for 30 features:
  sign-in e-mail link and profile mobile, shop registration v3 (referral fixed, flat ₹999 fee), fee pay later,
  Ask fee, many GSTINs, seller undertaking, policy re-consent, identity verification, COD needs an address,
  delivery hours (#816), guest cart, price comparison off, order board flow, Rider App v2 and 12-item sign-up,
  dealer promotion, super franchisee, referral-moves switch, dealer payout bank, flows v3 waves 1–5,
  tax register, seller SLA — `docs/testing/manual/cases-added-2026-12-08.json`
  (built by `scripts/qa/cases-2026-12-08.py` from the feature READMEs and PR descriptions).
- 17 checks were already automated in `tests/qa` but missing from the plan (TC-SUND, TC-RECONSENT, TC-IDV,
  TC-GCART, TC-PCOMP, TC-DPAY-006/007): now in the plan.
- 354 cases added since 23-Nov had no test scenario in the manual workbook: grouped into 29 scenarios.
- Plan now: **2,033 cases, 68 journeys, 415 scenarios**; all 2,101 declared in the suite (TC-PLAT-002 automated,
  the rest of today's cases declared manual in `tests/qa/signed-in/features-2026-12-08.spec.ts`).
- Feature Status: 130 rows (the 20-Nov owner-level features, module rows for the features of 21-Nov … 07-Dec,
  and today's 30). Verdicts: 32 Good, 13 Partial, 26 Attention (failing on staging / production), 25 failing on
  the local server only, 30 manual only (not automated yet), 2 planned, 1 not built, 1 gap (G10 rider tile board).

## 2. Production — gokesari.com (guest tier, 10.41–11.05 IST, re-run 12.40 IST)

| Result | Checks |
|---|---|
| Pass | 173 rows (140 Playwright tests) |
| Fail | 1 — TC-RGR-004 |
| Blocked | 31 (features not built: R3 / R4 / R5; welcome-kit checks need shop A) |

- **TC-RGR-004** (D-137, Nearby shops layout shift): CLS 0.0108 on both sites — fixed from 0.33, inside Google's
  "good" 0.1, but over the suite's 0.01 target. Reopened Low; owner to confirm the target.
- **TC-SREF-002** failed at first: the check expected `/signin` for a guest's `/r/` link, but since onboarding v2
  a guest goes to the home page. Check corrected (E-53); re-run: pass.
- New check TC-PLAT-002 (smoke after Next.js 16.4.5): pass. Also checked and passed on desktop and phone: the one-box
  sign-in page and /grocery (live on production, 34 section links).

## 3. Staging — test.gokesari.com (guest + signed-in, 10.51–13.01 IST, stopped early by the tester)

8 staging accounts signed in with their e-mailed codes (customer, customer2, shop, rider, admin, admin2, ops,
oplim). shopB and rider2 use a mailbox that is not the owner's: their checks are blocked.

| Result | Rows |
|---|---|
| Pass | 473 |
| Fail | 27 |
| Blocked | 641 (manual / not automated, 38 waiting for a rider offer, the rest test data or a missing account) |
| Skipped by rule (local tier) | 692 |

**Stopped early.** The test rider cannot go Ready since #807 asks for an emergency contact (E-51), so every check
that needs a rider offer waits 75 s and is blocked. orders-returns, orders-support and the signed-in specs after
`purchase-lists` (alphabetical) were not completed in this pass; their latest earlier results stay in the register.

### Failures and what they are

| Cases | What happened | Defect | Kind |
|---|---|---|---|
| TC-RBAC-003/004/005 | New write routes check the body before the role / shop: 422 instead of 403 (regional admins, product delete / restore / origin, hidden items). No data exposed or changed. | **D-183** (new, Low) | App |
| TC-RBAC-005 | /admin/health answers 200 with a 403 page to a shop owner | D-171 (open) | App |
| TC-OV2-065 | Team lead downgraded to agent while an agent still reported to him (200, expected 409) | **D-184** (new, Medium, needs confirmation) | App |
| TC-ORD-008 | Cancelled order kept its delivery assignment | **D-185** (new, Medium, needs confirmation) | App |
| TC-FLD-126 | Address dialog's PIN box not found by label | **D-186** (new, Low, review screenshot) | App or check |
| TC-RGR-004 | CLS 0.0108 vs 0.01 target | D-137 (reopened, Low) | App |
| TC-OV2-017 | Order waiting for address: "No delivery partner is currently available" instead of the waiting message | D-166 (open) | App |
| TC-RPAY-001 | Bank check falls back to ₹1 on staging | D-152 (open) | Environment |
| TC-AUTH-024 | Profile mobile change with flow_f18: SMS code step not shown | E-42 (open) | Check / data |
| TC-FUL-001…013, TC-FLD-084, TC-SPI-008 | Checks open the old order list; the shop order board is ON on staging | **E-52** (new) | Check out of date |
| TC-VPA-015/019, TC-STAFF-061, TC-PUJA-017 | Voice price: no "Bread" candidate in the test shop; staff proposal timed out; Puja categories 16 vs 15 expected | — (review) | Data or check |

## 4. Defects logged today (`docs/testing/qa-defects.json`)

D-183, D-184, D-185, D-186 (app), E-51, E-52 (environment / suite, open), E-53 (suite, fixed and passed);
D-137 reopened with the 08-Dec measurement.

## 5. Next steps

1. Staging test rider: add an emergency contact (and KYC if missing), then re-run `orders-*`, `scenarios/` and the
   remaining signed-in specs (`gokesari-qa-run`).
2. Update the fulfilment checks for the shop order board (E-52).
3. Fix D-183 (move role / shop checks before `parseBody`), confirm D-184 and D-185.
4. Testing team: the new manual cases (Not run) in the manual workbook, version 3.0 (2,033 cases, 415 scenarios).
5. Owner: decide the CLS target for TC-RGR-004 (0.01 or Google's 0.1).
