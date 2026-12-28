# Test report — Shop category replaces shop type (PR #885)

| | |
|---|---|
| Release | [PR #885](https://github.com/sanjaymorankar-debug/GoKesari/pull/885): one field (shop category) for shops, one list for admins, owner/admin edit the shop description |
| Migration | `0257_shop_category_replaces_type` |
| Production | merged 19-Dec-2026 00:32 IST as `a178ed8`; post-deploy check passed; labelled `live-on-production` |
| Report date | 19-Dec-2026 (production re-checked 23:14 IST on build `2616c65`, which contains #885) |
| Overall result | **PASS** — 2 defects found during testing, both fixed before release; open items listed in §7 |

## 1. Summary

| Stage | What ran | Result |
|---|---|---|
| Local (developer) | 22 shop-category integration tests, 1,017 related integration tests, 2,281 unit tests, typecheck, lint, migration on a fresh and an existing database | ✅ pass (1 unrelated cross-test leftover, see §2.2) |
| Staging (test.gokesari.com) | Staging queue: CI, test-database migration, deploy, post-deploy check, guest QA tier | ✅ verified twice: `9a33f18` (15:56 IST) and final `3ace6db` (18:35 IST) |
| Production database | `prod-db` check: restore point + snapshot, then migrate | ✅ 0257 applied 18-Dec 15:57 IST; final head reports "nothing to do" |
| Production site (gokesari.com) | Post-deploy check + manual spot checks | ✅ pass |

## 2. Local tests

### 2.1 Feature tests — `tests/integration/shop-categories.test.ts` (22/22 pass)

| # | Test | Covers | Result |
|---|---|---|---|
| 1 | Seeded categories exist and are listed for pickers without sign-in | Category list | ✅ |
| 2 | Professional and office categories under their group headings | Category list | ✅ |
| 3 | Operations set and change a category's group | Admin list | ✅ |
| 4 | Filter by search text | Category list | ✅ |
| 5 | A shop has several categories and needs at least one | Shop categories | ✅ |
| 6 | Another customer cannot edit someone else's shop categories | Access | ✅ |
| 7 | Admin assigns categories to any shop and sees the shop under each | Admin edit | ✅ |
| 8 | Products untouched when categories change | Data safety | ✅ |
| 9 | Create, rename, deactivate; customers cannot | Admin list, access | ✅ |
| 10 | A retired category may stay on a shop | Data safety | ✅ |
| 11 | Shops with no category flagged until one is assigned | Admin list | ✅ |
| 12 | Search by category name and by category filter | Search | ✅ |
| 13 | Search by PIN code | Search | ✅ |
| 14 | **New:** every built-in type linked to one category (incl. Tent House, Event Management, Firecracker Shop, Doctor's Clinic) | Migration | ✅ |
| 15 | **New:** a shop registered with only a type gets that type's category (backfill) | Migration — older shops | ✅ |
| 16 | **New:** the internal type stays while its category is ticked, follows the categories when unticked | One field | ✅ |
| 17 | **New:** admin changes another shop's category; changing the type directly swaps the category | Admin edit | ✅ |
| 18 | **New:** a shop type added by staff gets its own category | One list | ✅ |
| 19 | **New:** description written and cleared by the owner and by an admin, refused for another owner (403) | Description | ✅ |
| 20 | **New:** every category linked to a type after the migration | One list | ✅ |
| 21 | **New:** category and type created together; usable at registration; one save edits name, food (FSSAI) rule, goods, status | One list | ✅ |
| 22 | **New:** a built-in category's food rule cannot be changed (422) | One list | ✅ |

### 2.2 Regression

| Suite | Result | Note |
|---|---|---|
| Related integration tests (72 files: shops, registration, onboarding, categories, documents, commission, delivery groups, consult, health, puja, finance) | 1,016 / 1,017 pass | The 1 failure (`seller-agreements`, an OTP message left by another file) passes 12/12 on its own; not related |
| `onboarding-wizard-step2` | ✅ pass | One expectation updated on purpose: a wizard shop now already has its category after approval |
| Unit tests (179 files) | 2,281 / 2,281 pass | |
| Typecheck, lint | ✅ clean | |
| Migration 0257 | ✅ applies on a fresh database and on an existing one, and re-runs safely | |
| Guest access, local server | ✅ `/admin/shop-types`, `/admin/shop-categories`, `/shop/manage/shop-types`, `/admin/shops/{id}/categories` → 307 to `/signin` | Before the fix `/admin/shop-types` redirected to `/admin/shop-categories` (defect D-1) |

## 3. Staging (test.gokesari.com)

| Run | Commit | Result | Detail |
|---|---|---|---|
| 18-Dec 10:10–13:14 IST (×4) | `a5f5aaa` / `40a2c67` | ⛔ blocked | "git could not merge it" — a staging-queue fault, not the PR (fixed by #893: queue now uses full clones) |
| 18-Dec 12:10 IST | `40a2c67` | ⛔ blocked | Real conflict in the delivery-groups page header (defect D-2) |
| [50257319660](https://github.com/sanjaymorankar-debug/GoKesari/actions/runs/50257319660), 14:00–14:45 IST | `40a2c67` → staging `7c0d8b1` | ❌ failed | CI ✅, migration ✅, deploy ✅; guest QA: **TC-RBAC-002** failed (defect D-1) |
| [50268900304](https://github.com/sanjaymorankar-debug/GoKesari/actions/runs/50268900304), 15:14–15:56 IST | `9a33f18` → staging `7bac870` | ✅ verified | CI ✅, migration ✅, deploy ✅, post-deploy ✅, guest QA 158 passed |
| [50286580056](https://github.com/sanjaymorankar-debug/GoKesari/actions/runs/50286580056), 18:02–18:35 IST | `3ace6db` (merged with `main`) → staging `308a447` | ✅ verified (final) | CI ✅, migration ✅, deploy ✅, post-deploy ✅, guest QA 158 passed |

The guest QA tier skips 152 signed-in checks in this run (they need the staging test accounts); see §7.

## 4. Production database

| Check | Result |
|---|---|
| [Run 50275961424](https://github.com/sanjaymorankar-debug/GoKesari/actions/runs/50275961424), 18-Dec 15:57 IST | ✅ restore point `prod-db-migrate-2026-12-18-1027-run591` and snapshot taken, then "applied 1 new migration(s); 257 recorded" |
| Duplicate run started at the same moment (+ 2 re-runs) | ❌ "No WireGuard handshake … stopping before any change" — VPN peer, not the release; nothing changed |
| Fresh run on `9a33f18`, 17:00 IST | ✅ "Production already has every migration of PR 885. Nothing to do" |
| Final head `3ace6db`, after staging verification | ✅ ×2 "Nothing to do" |
| `prod-db` on `main` after the merge | ✅ |

## 5. Production site (gokesari.com)

| # | Check | Expected | Result |
|---|---|---|---|
| P-1 | Post-deploy check after merge `a178ed8` | build live, site answers | ✅ pass; `live-on-production` |
| P-2 | `/sw.js` version | contains #885 | ✅ `2616c65` (contains `a178ed8`) |
| P-3 | `/`, `/shops` as guest | 200 | ✅ 200 |
| P-4 | `/admin/shop-types` as guest | sign-in | ✅ 307 → `/signin` |
| P-5 | `/admin/shop-categories`, `/admin/shops/{id}/categories` as guest | sign-in | ✅ 307 → `/signin` |
| P-6 | `/shop/manage/shop-types` (owner: "Shop category and description") as guest | sign-in | ✅ 307 → `/signin` |
| P-7 | `GET /api/shop-categories` | categories from the migration present | ✅ 105 active, incl. Tent House, Event Management, Firecracker Shop, Dairy Shop, Chartered Accountant (CA), Puja Samagri |
| P-8 | `PATCH /api/shops/{id}` (description) as guest | refused | ✅ 401 |
| P-9 | `PUT /api/shops/{id}/categories` as guest | refused | ✅ 401 |

## 6. Defects

| ID | Found | Defect | Severity | Fix | Status |
|---|---|---|---|---|---|
| D-1 | Staging guest QA, TC-RBAC-002 | `/admin/shop-types` (retired screen) redirected a guest to `/admin/shop-categories` instead of sign-in. That page still refused the guest, so nothing was exposed | Medium | `9a33f18`: check sign-in and role first | ✅ Fixed, verified on staging and production |
| D-2 | Staging queue merge | Conflict with #881 / #888 in the delivery-groups page header (wording only) | Low | `40a2c67`: header left as on `main` | ✅ Fixed |
| — | Staging queue | Merge failures with no conflicting file | — | Queue fault, fixed by PR #893 (full clones) | ✅ Fixed (not this release) |
| — | Production database | Duplicate `prod-db` run failed the VPN handshake | — | Infrastructure; the run that ran applied the migration | Noted (see §7) |

## 7. Not tested / open items

1. **Signed-in screens in a browser.** The owner's "Shop category and description" page, Admin → shop → "Category and description", and Admin → Shop categories (FSSAI rule, standard goods) are covered by API and integration tests, not by a signed-in browser run on staging or production. Suggested manual checks:
   - an owner unticks their main category: the "Main category" line changes;
   - an owner saves a description and it shows on the public shop page;
   - an admin adds a category with "Food business" ticked;
   - registration shows "Shop category".
2. **Production data counts.** How many categories and shop links 0257 added on production was not counted. Read-only SQL is in [README.md](README.md), "Rollout".
3. **New professional types** (Dentist, CA, …) have no document rules or commission rate of their own and fall back to the general ones. Set any needed rules in Admin → Shop document rules / Finance.
4. **VPN peer `gh-prod-db`** failed handshakes on re-runs at 15:59–17:00 IST while fresh runs connected. Worth a look on the server (`gk-peer list`) if it recurs.

## 8. Rollback

`scripts/rollback-0257-shop-category-replaces-type.sql` takes out exactly the categories, links and unused types 0257 added (tracked in `backup_0256_*`). Production restore point from before the migration: `prod-db-migrate-2026-12-18-1027-run591`. Use only with the previous app release, and with the owner's OK.
