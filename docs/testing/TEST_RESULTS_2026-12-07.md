# GoKesari test results: features released 28-Nov to 07-Dec-2026

Stamped 07-Dec-2026, 10.45 IST. Staging (test.gokesari.com) serves build `89bed8b4`.

## What was done

- **Existing records added to the register.** The test records kept outside the register were turned into run files in `docs/testing/qa-runs/` and are now in the master register:
  - UX audit (29-Nov)
  - Delivery partner hub
  - Shop staff duty switch
  - Shop software import (30-Nov hand run)
  - Dealer platform (30-Nov local run)
  - Shadowfax (01-Dec)
  - Test-site sign-in relax (#803 / #806)
- **New automated checks.** Released features that had no record got new checks in `tests/qa/`:
  - The checks run on staging as the signed-in test accounts.
  - The guest checks also ran on gokesari.com (read-only).
  - Where a case can be proven only with the code itself, the local test run (vitest on a fresh database, staging code `89bed8b4`, 378/378 + 27/27 passed) is recorded as a local result.
- **Register and catalogue updated.** 252 new cases are in `test-cases.xlsx`, `tests/qa/catalog/cases.json` and `docs/testing/GOKESARI_MASTER_TEST_REGISTER.xlsx` (source: `docs/testing/manual/cases-added-2026-12-07.json`).

## Totals for the 252 new and recorded cases

| Site | Pass | Pass (partial) | Fail | Blocked | Manual | Not run |
|---|---|---|---|---|---|---|
| Staging | 120 | 13 | 5 | 7 | 23 | 84 |
| Production (guest, read-only) | 14 | 1 | 1 | 2 | 0 | 234 |
| Local (vitest / recorded) | 99 | 9 | 0 | 0 | 0 | 144 |
| **Overall** | **213** | **19** | **5** | **5** | **4** | **6** |

New automated runs today:

| Run | Pass | Fail | Blocked | Rows (case IDs) |
|---|---|---|---|---|
| Staging | 61 | 1 | 29 | 91 (88) |
| Production | 16 | 0 | 3 | 19 (12) |

In the staging run, "blocked" covers both the checks marked manual (not automated, with the reason) and missing preconditions.

## Per feature (overall status)

| Feature | Cases | Result | Not passed |
|---|---|---|---|
| UX audit (29-Nov) | 14 | 12 pass (2 partial) | UXA-011 Fail (D-177); UXA-012 Fail (D-178) |
| Delivery partner hub | 25 | 22 pass | DHUB-016 Fail on 29-Nov (D-179, fixed in #716 and staging-verified then); DHUB-018/019 Not run |
| Shop staff duty | 19 | 19 pass | none |
| Shop software import | 28 | 26 pass (1 partial) | SSI-019 Fail on 30-Nov (D-173, re-test pending); SSI-015 Blocked (E-45) |
| Dealer platform | 25 | 25 pass (2 partial) | none |
| Shadowfax | 45 | 43 pass | SFX-044/045 Not run (staging / production bookings with Shadowfax credentials) |
| Test-site sign-in relax | 11 | 9 pass | RELAX-007/011 Not run |
| Pickup and pay at shop | 10 | 9 pass | PICK-006 Fail (D-182) |
| Sign-in: e-mail first, one factor | 7 | 6 pass | LGN-006 Manual |
| Registration: free trial, tick-box agreements, skip products | 15 | 13 pass (2 partial) | REG3-009 Blocked (E-47); REG3-015 Manual |
| Franchise EMI | 8 | 7 pass (1 partial) | FEMI-004 Blocked |
| Dealer statements and earnings | 11 | 10 pass (4 partial) | DSTM-011 Manual (E-49) |
| Grocery sections | 7 | 5 pass | GROC-004 Blocked; GROC-006 Blocked |
| Products: origin, packs, delete / restore | 10 | 9 pass (1 partial) | PRD-007 Manual (phone camera) |
| Made in India filter | 3 | 3 pass | none |
| Shop order board | 3 | 3 pass | none |
| Shop software: Tally / Shoper / purchase prices | 4 | 4 pass (2 partial) | none |
| Riders and Shadowfax Hyperlocal | 4 | 4 pass (3 partial) | none |
| Admin fixes | 3 | 3 pass (1 partial) | none |

Notes on individual results:

- **Shop software import re-tests on staging, 07-Dec:**
  - D-175 passed (TC-SSI-016).
  - D-173 passed for its main case (TC-SSI-007).
  - D-174 passed (TC-SSI-023).
  - All three were fixed in PR #730.
- **Pass on staging from the local run only.** On staging, LGN-005/007, REG3-006/007/008/011, FEMI-005 to 008, DSTM-002 to 004, PRD-008 to 010, RDR9-002/004 and ADM10-003 are Manual: they need mail, SMS, an ageing schedule, a new registration or a live courier. Each one passes in the local integration run.
- **Big-order checkout code (TC-LGN-004).** On staging this check is blocked, which is correct for the site's settings. The rule `otp.smsEnabled` is off there, so by design no checkout code is asked (E-50). The check placed one ₹10,225 wallet order, which it cancelled and refunded straight away. The local run proves the rule (TC-SMS2FA-024/026).

## Defects

| ID | Severity | Title | Case | Status |
|---|---|---|---|---|
| D-173 | High | Shop software import: a new item from the software got no stock (untracked) | TC-SSI-007, TC-SSI-019 | Fixed in #730. TC-SSI-007 re-test passed; TC-SSI-019 re-test pending |
| D-174 | Low | Re-import of a deleted item did not show "You deleted this product…" at once | TC-SSI-023 | Fixed in #730, re-test passed |
| D-175 | Medium | Staff saw purchase prices in an upload's sample rows without showCost | TC-SSI-016 | Fixed in #730, re-test passed |
| D-176 | Medium | Dealer schemes: an operator cannot compare scheme versions (was D-173 in the main checkout) | TC-DPLT-036/059 | Re-test pending (operator session expired) |
| D-177 | Low | Some icons are off the size scale and some tap targets are under 44 px | TC-UXA-011 | Open |
| D-178 | Low | The add-products summary undercounts items that went live at once | TC-UXA-012 | Open |
| D-179 | Medium | The delivery options list was bookable during a running rider search | TC-DHUB-016 | Fixed in #716, staging-verified |
| D-180 | Low | A new partner's setup page said "Approved —." before any approval | TC-DHUB-004 | Fixed in #718, re-test pending |
| D-181 | Medium | Relax rule: an order without a mobile was still refused | TC-RELAX-004 | Fixed in #806, re-test passed |
| D-182 | Low | Pickup cash order button says "pay cash on delivery" | TC-PICK-006 | Open |
| E-45 | Info | The staging admin account sees the seller undertaking gate on /shop pages | TC-SSI-015 | Test-account state |
| E-46 | Medium | QA suite: TC-SUP-008 can leave staging shop A not delivering (was E-45 in the main checkout) | TC-SUP-008 and others | As before |
| E-47 | Info | No seller agreement documents are published on staging | TC-REG3-009/010 | Open |
| E-48 | Info | The Cashfree sandbox offers UPI only as a QR code | TC-UXA-004 | Not a defect |
| E-49 | Info | Staging sessions expired (ops, rider, customer2, oplim), and Gmail was not available to renew them | TC-DSTM-011, TC-RDR9-002/004 | Open |
| E-50 | Info | The checkout code is not in force on staging because SMS is off | TC-LGN-004 | Not a defect |

## Not run, and why

- **Expired sessions (E-49).** These checks need the operator, rider, second customer or limited operator sessions:
  - D-176 re-test
  - DSTM-011 (referral move)
  - RDR9-002 rider documents page
  - the Delivery hub re-tests
- **Seller agreements (E-47).** No seller agreement documents are published on staging, which blocks REG3-009/010 there. The local run proves REG3-010.
- **FEMI-004 (EMI booking screen).** Reaching the screen means starting a paid franchise for the test account (`POST /api/franchise/start`), which rewrites its dealer record. It was not done on staging.
- **Grocery (GROC-004, GROC-006).** No grocery or supermarket shop is listed on either site.
- **Manual cases.** These need things this session does not have:
  - LGN-006: a readable mailbox.
  - REG3-015: the v3 agreement frame, which needs a new registration.
  - PRD-007: a phone camera and barcode.
- **Production.** Only the guest checks ran there (sign-in e-mail first, grocery, Made in India). Nothing was signed in, ordered or changed.
- **Shadowfax.** The staging and production bookings (SFX-044/045) need Shadowfax credentials and a live courier.

## Staging changes made by the checks

- **No feature flags or business rules were changed.**
- **Settings changed and restored.**
  - Shop A's delivery and cash settings were switched for each check and put back: delivery on, cash off.
  - A product's origin was set and cleared again.
  - Pack sizes were set and cleared again.
  - A listing was deleted and restored.
  - The import connection was connected and disconnected.
  - The QA import listings were deleted (255 listings, as before).
- **Test orders placed and cancelled.** DB-20261207-BMTQQV, CP4MNK, HO3NJK, 2SEK46 and B6O6AP (wallet, refunded).
- **Test data left on staging.**
  - Three QATRIAL… coupons, switched off.
  - Two QA-IMP catalogue products in the approval queue.
  - The test customer's registration draft is marked "products skipped".

## Files

- **Runs:** `docs/testing/qa-runs/2026-11-29-*`, `2026-11-30-*`, `2026-12-01-local-shadowfax-recorded.json`, `2026-12-07-*`, and `2026-11-27-staging-flows-v3-8cc91cc9.json`.
- **Checks:** `tests/qa/guest/*-2026-12.spec.ts` and `tests/qa/signed-in/*-2026-12.spec.ts`.
- **Register:** `docs/testing/GOKESARI_MASTER_TEST_REGISTER.xlsx`.
- **Plan:** `test-cases.xlsx`.
- **Defects:** `docs/testing/qa-defects.json`.
