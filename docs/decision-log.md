# Decision log — GoKesari build & integrate batch (18 Oct 2026)

Every assumption made during the batch, so the owner can overrule any of them.
Ground rule applied throughout: **additive only** — new tables, new rules
(feature flags) and provider interfaces; existing behaviour stays the default.

Format: **ID — decision.** *Why.* (Where.)

## Run and process

- **D-001 — The batch was built in the `GoKesari` repository** (gokesari.com /
  test.gokesari.com), not in `bkesari`. *`bkesari/README.md` records that the
  two brands are deliberately separate since 8 Oct.* (repo attached to the session)
- **D-002 — Work branches from `staging`** (identical tree to `main` at the
  start) and goes `feature → staging (test.gokesari.com) → main (gokesari.com)`.
  *The repo's documented promotion path (DEPLOYMENT.md §3).*
- **D-003 — Six parallel workstreams (A–F) on reserved migration slots
  0079–0084 and marked sections in the shared registries.** *Lets each area be
  built and tested in isolation and merged cleanly.* (scaffolding commit)
- **D-004 — Every new configurable value is a rule in `src/server/config/rules.ts`**
  (admin-editable at Admin → Settings, audited), never a constant. *Ground rule 5;
  the existing mechanism already gives admin editing, validation and audit.*
- **D-005 — New provider-backed features default to OFF** (rule flag `enabled:
  false` or provider = sandbox/mock). Production stays OFF until the owner's keys
  exist; staging can switch them on through `docs/batch-2026-10/test-settings.sql`.
- **D-006 — Payment contract defined before the build:** `PaymentGateway`
  (`src/server/payments/gateway/types.ts`) and payment intents
  (`src/server/payments/intents.ts`) with state machine
  `CREATED → PENDING → AUTHORIZED → CAPTURED → PARTIALLY_REFUNDED → REFUNDED`,
  plus `FAILED`, `EXPIRED`. *Refunds (F6.2.3) and the registration fee
  (F8.4.2) depend on it.*

## F14.2.1 — empty `PROD_DATABASE_URL` (PLT-009)

- **D-010 — Diagnosis from the run logs, not assumed.** Run #7 (13 Oct): the
  secret was empty. Run #8 (15 Oct): the secret was visible (masked `***`), but
  `vars.PROD_DATABASE_HOST` / `vars.PROD_DATABASE_NAME` were empty. Meanwhile
  "Database split" — whose job declares `environment: production` — saw every
  production secret (runs #19, #20 succeeded). Conclusion: checklist item (a) —
  the values are kept on the **production environment**, and `prod-db.yml`'s job
  had no `environment:`. Items (b)–(g) checked and ruled out (see
  `scripts/prod-db/preflight.sh` header).
- **D-011 — Fix: the job declares `environment: production`** (repository-level
  values remain visible; environment values override them) and a new
  **preflight** step reports which required secrets/variables are visible
  (`set` / `EMPTY`, never the value) with the checklist, failing fast before the
  guard. The guard's host/database checks are unchanged.
- **D-012 — The production migration itself runs after the release reaches
  `main`** ("Production database" → `migrate`, confirm `MIGRATE PRODUCTION`),
  because the workflow only runs from `main` by design.

## F14.2.4 — seller / customer split (PLT-015)

- **D-015 — Split secrets are visible to Actions** (production environment;
  run #19 PASS: 190 tables, 486/486 rows, checksums equal, no broken links).
- **D-016 — The cut-over (`DB_SPLIT_MODE=split` on gokesari.com) was NOT done.**
  *README §5 phases 2 (replication) and 3 (moving service areas) are separate
  releases; switching now would let the seller copy go stale. It is an
  irreversible production change in a Hostinger setting this environment can't
  reach.* Runbook: `docs/db-split-2026-10/CUTOVER_2026-10-18.md`.

## Statutory rates (looked up 18 Oct 2026 — CA must confirm before production)

- **D-020 — GST TCS (s.52 CGST Act): 0.5%** of net taxable supplies
  (CGST 0.25% + SGST/UTGST 0.25%, or IGST 0.5%), Notification 15/2024-Central
  Tax dated 10 Jul 2024 (was 1% under Notification 52/2018).
  Source: https://gstcouncil.gov.in/sites/default/files/2024-09/central-tax-15-2024-11072024.pdf
- **D-021 — Income-tax TDS on e-commerce participants (old s.194-O): 0.1%** of
  gross sales from 1 Oct 2024 (Finance (No. 2) Act 2024; was 1%); 5% without
  PAN/Aadhaar; individual/HUF participants ≤ ₹5 lakh a year with PAN/Aadhaar
  exempt. From 1 Apr 2026 the Income-tax Act, 2025 consolidates TDS in
  **s.393** (194-O maps to s.393(1)). Secondary sources only
  (e.g. https://taxguru.in/income-tax/section-194-o-amendment-lower-tds-rate-e-commerce-payments.html ,
  https://blog.tdsman.com/2026/07/tds-on-e-commerce-transactions-section-3931-194o/);
  the label is configurable.
- **D-022 — GST on restaurant services through an ECO (s.9(5)): 5%** paid by
  the ECO — disabled until food-service shops are onboarded.
- **D-023 — Local delivery services through an ECO by unregistered suppliers
  (s.9(5)) at 18% from 22 Sep 2025** (Notifications 15/2025 and 17/2025-Central
  Tax (Rate)) — added as a dated setting, **disabled**, CA to confirm whether
  GoKesari's delivery model falls under it.
  Source: https://www.ey.com/en_in/technical/alerts-hub/2025/09/cbic-issues-notifications-giving-effect-to-the-recommendations-made
- **D-024 — All statutory rows are seeded with `confirmedByCa = false`**, shown
  prominently in Admin.

## Consumer protection

- **D-030 — Help-desk SLAs: acknowledge within 48 hours, resolve within one
  month** — Consumer Protection (E-Commerce) Rules, 2020, Rule 4 (grievance
  officer; acknowledgement within 48 hours; redressal within one month of
  receipt). Configurable. Secondary-source check:
  https://mondaq.com/india/dodd-frank-consumer-protection-act/985606/the-consumer-protection-e-commerce-rules-2020 —
  counsel to confirm against the gazette text.

## Testing

- **D-040 — Integration tests run on a local PostgreSQL 16** (one database per
  workstream), the same engine CI uses. Each new case is named
  `TC-B26-<WS>-NNN` and counted in the test report.
- **D-041 — Signed-in journeys on test.gokesari.com use the existing staging
  test accounts** (`sanjaymorankar+gk-lc14` customer, `gk-shop`, `gk-rider`,
  `gk-admin`, `gk-ops`), signed in through the normal email code read from the
  owner's mailbox — **with the owner's go-ahead (18 Oct)**. Sessions are saved
  only in the git-ignored `.e2e-auth/` of the build machine and expire in 30
  days. Production uses no real payments.
- **D-042 — The 798-case plan is executed by the automated QA suite** (owner, 24 Oct 2026; `tests/qa`, Claude QA agent `.claude/agents/gokesari-qa.md`). Every case is a Playwright UI / API check tagged with its TC ID, or declared not automatable with the reason. Production (gokesari.com) runs only the production-safe tier — public pages and requests the server must refuse; nothing signs in, writes or pays there. test.gokesari.com runs the production-safe and signed-in tiers; the local server built from the release runs every tier. Results per site go to `docs/testing/qa-runs/` and the master register `docs/testing/GOKESARI_MASTER_TEST_REGISTER.xlsx`.
- **D-043 — D-041 renewed for the QA suite** (owner, 24 Oct 2026): the signed-in tier on test.gokesari.com signs the staging test accounts in with their emailed codes, read from the owner's Gmail (only GoKesari sign-in codes to the `sanjaymorankar+gk-*` addresses). Resolves Blockers & Decisions #68 for the test site; production stays production-safe only.
- **D-044 — Releases from a feature branch may go to `main` directly while staging holds another session's unreleased PRs** (24 Oct 2026, as #216 did): staging carried #225 / #226 (location detection, waiting for the owner's look on the test site), so the QA release went to gokesari.com from its own branch, keeping #225 / #226 off production until the owner releases them.
- **D-045 — The QA round-2 release goes the normal way again, and carries #229** (24 Oct 2026): #225 / #226 reached gokesari.com with release #227, so D-044's reason is gone. The QA branch then had two merge bases with staging (dba620f via #228, #226's merge via #227) and GitHub reported conflicts; staging was merged into the branch. That brings #229 (Privacy Policy section 2 and the Cookie Policy describing the location data, policy version 2026-10-24) to production with this release — the live policy still said the site collects no location, which it has done since #227. Existing users are not re-prompted by the new version (consents.ts); new sign-ups record 2026-10-24.
- **D-046 — A shop not taking orders stays in the shop lists, with a notice** (owner, 24 Oct 2026; TC-DISC-002). Shops paused by the owner, below the wallet minimum or missing a legal document stay listed among nearby shops by distance. Their card shows "Not taking orders online right now" (src/components/shop-grid-view.tsx), and the shop's page shows a banner, "This shop is not taking orders online right now". The cart and checkout already refuse their products. This supersedes the case's "only delivering shops"; TC-DISC-002 leaves such shops out of its "delivering first" order check.

<!-- Workstream decisions (A–F) are appended below. -->

## WS-B — rider broadcast offers, QR pickup, navigation (F3.3.2, F4.1.3, F4.2.2)

- **D-B01 — Broadcast starts after the shorter of `dispatchBroadcast.singleOfferSeconds` and `dispatch.offerTtlSeconds`**; the single offer's row goes OFFERED → REJECTED and that rider joins the broadcast (not counted against the per-step cap). Radii 2 → 4 → 6 km by default, `stepSeconds` 60.
- **D-B02 — First accept wins by a conditional UPDATE of the broadcast row OPEN → TAKEN** inside the winner's transaction; losers' recipient rows become TAKEN_BY_OTHER and they get "Offer taken". Proven by a concurrent two-rider test.
- **D-B03 — After the last step the broadcast expires and the normal search continues**; society-exclusive rules, the busy-rider fallback and each rider's own radius still apply. Batched trip offers keep the single-offer flow.
- **D-B04 — With `dispatchBroadcast.enabled` off the rider text and behaviour are byte-identical to before.**
- **D-B05 — Pickup QR = order + token id + HMAC-SHA256 (128-bit), secret `PICKUP_QR_SECRET`** (falls back to `AUTH_SECRET` outside production). Only a hash of the nonce is stored; the QR is valid only for READY/ASSIGNED orders and only for the rider holding the accepted delivery; it is spent inside the pickup transaction, so a failed pickup does not burn it. Every scan is logged with GPS.
- **D-B06 — QR drawn server-side as SVG (`qrcode`, moved to dependencies); scanned in the browser with `jsQR`** (works in the app's WebView once camera permission is granted — WS-F).
- **D-B07 — Navigation providers: mock (default), Google (Routes, existing server key), OSRM** (own server recommended; the public demo is rate-limited). Without a Google key the map is a plain SVG route drawing (OSM tiles are blocked by the site's CSP `img-src`). Provider failure → straight-line route. Leg 2 (to the customer) is shown only after pickup.
- **D-B08 — No new npm dependency.** The legacy `delivery-dispatch` cron (kept for rollback) does not run the broadcast step; `timeout-sweep` does.
- **D-B09 — F4.2.6 signature capture not built** (DEFERRED-PHASE-2).

## WS-E — invoices, payouts, platform invoice, statutory (F9.2.6, F10.2.4, F10.2.5)

- **D-E01 — Statutory values live in a dated table `statutory_rates`**; payout maths uses the row in force on each supply's date. Seeded (all `confirmedByCa = false`): TCS 1% → 0.5% from 2024-07-10; TDS 194-O 1% → 0.1% from 2024-10-01, label s.393 from 2026-04-01, 5% without PAN, individual/HUF ≤ ₹5 lakh/FY exempt (TDS from the order that crosses it); s.9(5) restaurant and local-delivery rows disabled; unregistered sellers: no TCS, TDS applies; GST on GoKesari fees 18%.
- **D-E02 — TCS base = the tax invoice's taxable value** (gross where no invoice); returns reverse it. TDS base excludes GST (configurable). A shop with a GSTIN counts as GST-registered.
- **D-E03 — Commission is the taxable value; 18% GST is added on top.** GST on fees is deducted from a payout only when platform invoicing is on and the tax profile is complete. Registration fees are invoiced as GST-inclusive, already paid.
- **D-E04 — Commission already taken from the shop wallet shows as a zero line**; "± wallet entries" is an optional top-up of the shop wallet from the payout (`payouts.walletTopUpTargetPaise`, default 0).
- **D-E05 — Shops with no verified bank account, net ≤ 0 or below `minPayoutPaise` are held and carried to the next cycle.** A success webhook without a UTR stays in progress for finance.
- **D-E06 — Default payout provider is BANK_FILE** (generic NEFT/RTGS CSV + "mark paid with UTR"); the bank's exact template must be confirmed. RTGS from ₹2 lakh.
- **D-E07 — With `payouts.enabled` on, the weekly shop settlement is refused** (both the cron and the function) so a shop can never be paid twice; rider payouts stay weekly.
- **D-E08 — Place of supply = delivery-address state, then a PIN-code prefix lookup (unclear prefixes → unknown), then the shop's state with a note on the invoice.**
- **D-E09 — B2C invoice QR is a key:value text payload** (invoice no., date, GSTINs, value, tax) because the shop's UPI ID is not held; the e-invoice signed QR is drawn when present.
- **D-E10 — Credit note for a cancellation/reversal is issued when an order reaches REFUNDED** (flag `invoiceDelivery.creditNoteOnCancellation`), capped at what earlier refund notes have not already credited (no double credit).
- **D-E11 — Platform invoice series `GKP/<FY>/<n>`, credit `GKC`, debit `GKD`** (≤ 16 characters, unique per FY); SAC codes per fee type are defaults for the CA to confirm. PANs are masked in the TDS report.
- **D-E12 — RazorpayX / Cashfree Payouts request formats are coded from public docs and marked unverified** (no keys or network here). GSTR-8 and the TDS return are summaries, not portal-upload files.

## WS-D — Operator-Limited, product data sources, ingestion (F8.4.2, F9.1.2, F9.1.4, F9.2.6 inventory part)

- **D-D01 — `OPERATOR_LIMITED` is a real role** (enum value, own permission array, label), not a scoped grant: it reuses the role switcher, Admin → privileges and the permission matrix, and every existing `"OPERATOR"` check denies it by default.
- **D-D02 — Scope = `shops.onboarded_by_user_id`.** An Operator-Limited user sees only shops they onboarded; another operator's shop returns 404 and writes an audit row. Duplicate-shop errors are scrubbed of the other shop's id/number.
- **D-D03 — Owner consent by email OTP** (new OTP purpose `SHOP_ONBOARDING_CONSENT`, same hashing/limits; valid `operatorLimited.consentValidMinutes` = 60). The operator never sets the fee or registration date. An owner email with no account gets one, marked verified (the OTP proved it).
- **D-D04 — Registration fee through the payment-intent contract** (link emailed, expiry 72 h, or pay in session). The capture handler writes the fee ledger row (method `ONLINE`) inside the capture transaction; auto-approval runs just after commit (inside it would deadlock on the shop row), with a cron sweep as the safety net. Not paid / expired → the shop stays pending admin approval.
- **D-D05 — Operator-Limited has no finance, payout, settings or other-operators' access**; every action is audited (`OPLTD_*`).
- **D-D06 — Manufacturer portal = public-schema tables in the seller DB**, one source `mfr_<slug>` per account; API keys stored hashed, shown once, revocable, rate-limited and audited.
- **D-D07 — GS1 DataKart = mock** (source `gs1_datakart_mock`, never runs in production) until an agreement; **Open Food Facts behind a flag, off**, with ODbL attribution stored per record.
- **D-D08 — Staging = `pmd.product_master` records not yet linked to the catalogue; master = promoted.** Browser promotion uses `minQuality` 0 because a person chose the record. Bulk-edit MRP goes through the existing master-MRP service (shop-level MRP edits still apply to that shop only).
- **D-D09 — Ingestion: input staged once as rows, then batches through the existing pipeline with a checkpoint per batch**, driven by a cron worker plus a kick on creation. A crash re-runs at most one batch (idempotent). Benchmark (local): 100k rows staged in 16.8 s; full load 749 s (~133 rows/s; slower for one huge single-brand file because of fuzzy matching — matcher unchanged).
- **D-D10 — Images: SSRF-safe fetch + `sharp` resize into an `ObjectStore` interface** — existing DB/local blob store by default, S3-compatible adapter behind `objectStore.s3Enabled` (off, unverified against a real bucket).
- **D-D11 — Inventory sync descoped: rule `inventorySync.enabled` defaults OFF** and stops the sync cron, auto-dispatch, connector routes and the connect screen; no code deleted. (On gokesari.com it only ever ran on mock providers.) The one existing accounting test switches it on explicitly.

## WS-F — notifications, push, broadcasts, deep links, mobile (F13.1.2, F3.3.2 broadcast part, F15.2.3)

- **D-F01 — Push goes through the existing outbox** (`notification_deliveries`) with one Expo ticket per device: Expo busy/unreachable → retry (attempts logged); any device accepted → SENT; every device unregistered → SKIPPED and those tokens deactivated; receipts checked by the `push-receipts` cron.
- **D-F02 — Rule `push.enabled` defaults OFF** (PUSH deliveries skipped exactly as before); provider `mock` (writes to Admin → Test messages, refused on gokesari.com) or `expo`. Push defaults on only for people with an active device and only in the rule's categories; a person's own setting always wins.
- **D-F03 — Broadcasts: everyone gets the in-app notification; push and email follow each person's new "Announcements" category** (email off unless they switch it on). "Send now" writes the first chunks in the request, the `broadcast-dispatch` cron the rest; re-runs never send twice.
- **D-F04 — Audiences:** customers (incl. society admins and customer grants), shop owners, riders (anyone with a rider profile); city/PIN from saved addresses (customers, riders) or shop location (owners). Expired broadcasts are hidden from the centre and unread count, not deleted.
- **D-F05 — `.well-known` files are now always served**, host-aware (gokesari.com → `com.gokesari.app`, test.gokesari.com → `com.gokesari.app.preview`), with the literal placeholders `REPLACE_WITH_SHA256_SIGNING_FINGERPRINT` / `REPLACE_WITH_APPLE_TEAM_ID` until the env is set — verification simply fails until then, links still open the web page.
- **D-F06 — Mobile app 1.2.0:** `expo-notifications` / `expo-device` added at SDK 57 versions with npm (`expo install` could not reach Expo); push token requested by the site after sign-in; notification taps open their page; camera allowed inside the WebView for QR (Android `CAMERA`; iOS auto-granted for the site's own pages — Android cannot restrict it to our pages, the system prompt still applies); Cashfree/Razorpay/PhonePe stay in-app; incoming links routed in-app only for the site's own pages.
- **D-F07 — Signing out does not unregister the device immediately**; pushes stop when someone else signs in on it or Expo reports the app removed.
- **D-F08 — WhatsApp and SMS: Phase-2 stub adapters only** (existing mock/none), no vendor.

## WS-C — after-packing cancellation, refunds, help desk (F6.1.3, F6.2.3, F6.3.3)

- **D-C01 — After pickup (PICKED_UP / OUT_FOR_DELIVERY) the D10 goods-only refund is unchanged**; the after-packing fee applies only to READY / ASSIGNED and is never stacked on the retained delivery fee.
- **D-C02 — The fee is taken only from money actually paid** (an unpaid COD order is charged nothing). A percentage fee is a share of the goods, capped; a lower admin cap set later applies at quote time to existing shop overrides. Defaults: ₹20 flat, 10% capped at ₹50, shop override allowed up to ₹100 / 20%.
- **D-C03 — The fee goes to the shop**, recorded in `order_charges` and the finance ledger as an ADJUSTMENT, paid to the shop in the next settlement as a pending SHOP_ADJUSTMENT. **GST on this fee is not computed** — CA to advise.
- **D-C04 — `cancelOrder` takes the new refund path only when the fee applies, the customer chose a refund method, or the order was paid ONLINE**; every other cancellation runs the original wallet refund unchanged (verified in review: `planCancellationRefund` returns null).
- **D-C05 — An order counts as paid online when it has no wallet debit and has a captured payment intent.** Original-method refunds are sent to the gateway after the cancel commits; the hourly `aftercare` job retries; after the last attempt, or a gateway failure, the money goes to the wallet (`refundChoice.fallbackToWallet`).
- **D-C06 — Wallet- and COD-paid orders always refund to the wallet** (no choice shown); the wallet refund is instant.
- **D-C07 — Ticket SLA clocks do not pause** while awaiting the customer or the shop; any move out of OPEN or an assignment counts as the acknowledgement; CLOSED only follows RESOLVED. Defaults 48 h / 30 days are also the maximum the setting allows (Rule 4); auto-close resolved tickets after 7 days, reopen within 14.
- **D-C08 — A shop owner sees a ticket only while it awaits the shop**; internal notes and staff-only files are support-only; anyone without access gets "not found".
- **D-C09 — A new grievance also opens a linked support ticket** (`helpdesk.ticketForGrievances`); the ticket status is mirrored onto the grievance; `GRV-` numbers are unchanged. The Grievance Redressal page keeps its IT Rules 2021 24 h / 15-day wording and adds the Rule 4 48 h / one-month commitment.
- **D-C10 — Grievance Officer details are a rule (`grievanceOfficer`)** defaulting to today's `LEGAL_ENTITY` values; an empty field falls back to the constant.
- **D-C11 — Ticket attachments (photos/PDF, 5 MB, 10 per ticket) are stored in the database row** — the existing blob store only accepts webp/zip/csv.

## WS-A — OTP, reference prices, online payment (F1.1.2, F1.4.3, F1.7.3, F1.8.4)

- **D-A01 — OTP defaults: 6 digits, 5-minute expiry (was 10), 5 attempts, 60 s resend cooldown**, limits per email, per user and per IP counted in the database (shared across instances) on top of the in-process limiter; codes HMAC-hashed; every request/verify/failure audited; expired codes purged hourly (`auth-housekeeping`, rule `otpHousekeeping`).
- **D-A02 — Every code goes through the `OtpProvider` for its channel.** Email is the active channel. SMS needs both the `SMS_PROVIDER` environment and the new `otp.smsEnabled` rule; that rule defaults **on** so the existing SMS sign-in for mobile-only shops (mock on the test site) keeps working — it can now be switched off. A `SmsOtpProvider` Phase-2 stub documents where a real vendor plugs in.
- **D-A03 — Online reference prices are dropped by a code constant** (`src/lib/price-references-drop.ts`), deliberately not an admin setting, so they cannot be switched back on by mistake: no customer/shop display, public API answers 404, admin menu entry removed (page explains the drop), the offline Open Prices CLI refuses to run without `--i-understand-dropped`. PR #23 code kept, isolated, no runtime external calls.
- **D-A04 — Provider chosen by `PAYMENT_GATEWAY` (SANDBOX default | CASHFREE | RAZORPAY | PHONEPE)**; card data never reaches GoKesari (hosted checkout / SDK session only). Razorpay and PhonePe are scaffolds with their unverified parts marked; Cashfree reuses the existing keys.
- **D-A05 — The sandbox keeps its state in the database**, so several staging instances agree; it is refused on production unless explicitly allowed (`onlinePayments.allowSandboxInProduction`, default false).
- **D-A06 — Payment state machine** `CREATED → PENDING → AUTHORIZED → CAPTURED → PARTIALLY_REFUNDED → REFUNDED`, plus `FAILED`, `EXPIRED`, enforced for every move. Webhooks: signature checked (401 and recorded when wrong), deduplicated by (gateway, event id), then the gateway's own order status is fetched before anything changes, under a row lock.
- **D-A07 — An order paid online is created PENDING and becomes CONFIRMED ("placed/paid") only on CAPTURED**; FAILED/EXPIRED → PAYMENT_FAILED with the stock put back. The attempt's key derives from the order's checkout key (`pay:<checkoutKey>:<n>`), so a retry or double click can never charge twice. WALLET and COD checkout are unchanged.
- **D-A08 — A multi-shop online cart always gets an order group and one ORDER_GROUP payment** (even with `parentOrders` off). Online payment is for personal orders only (B2B stays wallet).
- **D-A09 — Stuck attempts are reconciled every 5 minutes** (`payments-reconcile`) after `reconcileAfterMinutes` (10), up to 48 checks. A Cashfree order whose latest attempt failed is treated as FAILED; if the customer pays it later anyway, support is alerted (`payment.attention`) rather than refunding automatically.
- **D-A10 — `cancelOrder` refuses while a payment attempt is still open.**

## Integration of the six workstreams (lead)

- **D-I01 — One refund path for online-paid orders.** A and C each added one; C's runs first and owns the customer's refund record and timeline, and calls A's gateway refund. The original method is offered whenever `onlinePayments` is on and is the default for gateway money; the wallet is the customer's alternative. A's path remains only as a fallback C never reaches for paid orders.
- **D-I02 — The refund is sent to the gateway as soon as the cancellation commits, for every caller** (shop, operator, customer); the 5-minute payments job also runs C's refund sweep, so the order and timeline follow the gateway within minutes. Both sides move an order REFUND_PENDING → REFUNDED only from REFUND_PENDING, so they cannot double-transition.
- **D-I03 — Multi-shop online orders are refunded from their ORDER_GROUP payment** (partial refunds of the group payment); test TC-B26-C-057.
- **D-I04 — D's shop-owner consent OTP keeps its own email wording through A's provider** (`OtpMessage.rendered`).
- **D-I05 — Shared-list merge conflicts (env, audit actions, permissions, state machines, event subjects, mobile link paths) were resolved as unions** — every workstream's entries kept.
- **D-I06 — Rollback scripts `scripts/rollback-0079 … 0084.sql`** were generated from the migrations and verified on a migrated database, in reverse order.

## Release and production testing (lead)

- **D-R01 — Production migrations run through `MIGRATE_ON_BUILD=true` on gokesari.com** (set by the owner on 9 Oct): the release merge into `main` applies 0079–0084 before the new code goes live. All six are additive, so the running code is unaffected. Restore point: the UTC time of the release merge is recorded in the test report; Neon can restore to it. The "Production database" workflow's read-only `verify` then confirms the state — and is the first run of the F14.2.1 fix, which only takes effect once it is on `main`.
- **D-R02 — The production order lifecycle was not run.** On 14 Oct the owner chose a full production order with a real payment and will provide a production shop with delivery on, its owner's sign-in, an approved rider and confirmation of the live Cashfree keys. Placing an order at a real shop would notify a real shop owner. Production testing is therefore the production-safe subset that needs none of that: public smoke and read-only pages, every new screen refusing a signed-out visitor, webhooks and crons refusing unauthenticated calls, deep-link files, and the Production database `verify`.
- **D-R03 — Staging found one defect in the batch (fixed in #192):** test.gokesari.com runs a production build, so `NODE_ENV` checks treated it as gokesari.com and refused the sandbox gateway, its webhook secret, the GS1 mock and the default pickup-QR key. Now decided by the site's host (`AUTH_URL`), like the existing bank-account and push checks, failing safe on gokesari.com.
- **D-R04 — A barcode look-up no longer holds the request until its import finishes (S-035, 504 on staging).** The GS1 look-up on test.gokesari.com answered "504 Gateway Time-out" although its import succeeded minutes later. The look-up now waits for its import job up to 20 seconds (`LOOKUP_WAIT_MS`); a longer job carries on in the background like any import, and the reply carries its progress and a link to it. The GS1 mock no longer lists image addresses on a host that does not exist, so it never makes the server try to download them.
- **D-R05 — Production released and checked (18 Oct, release #194, merge `fc70223` at 20:45:32 UTC = restore point).** The new build went live on gokesari.com about 11 minutes later; `MIGRATE_ON_BUILD` stops a build whose migration fails, so the live build means 0079–0084 were applied. The production-safe remote checks pass 12/12. Two checks were too strict and were corrected, not the site: the payout webhook refuses with 503 "Payout provider not configured" (fail closed, as the payment webhook already does), and the sandbox payment page on gokesari.com answers with its "only runs on the test site" notice and no pay controls.
- **D-R06 — The Production database `verify` (run 39165658144) stopped at its preflight, before touching production.** The F14.2.1 fix is proven for the secret: `PROD_DATABASE_URL` is now visible to the run (it was empty on 15 Oct). The variables `PROD_DATABASE_HOST` and `PROD_DATABASE_NAME` are still empty on the **production** environment, so the workflow refuses to run — by design. F14.2.1 stays BLOCKED-OWNER-INPUT until the owner adds them (Owner inputs §13); then `verify` is one click.
- **D-R07 — Production database verify passed (19 Oct, run 39211030047).** The two variables had been saved on an environment named `PROD`, which no workflow reads; the production workflows (Production database, shop copy, database split) all use `production`. The owner added `PROD_DATABASE_HOST` (the pooled Neon host) and `PROD_DATABASE_NAME` = `neondb` there. The guard confirmed the target, and production holds 86 migrations, newest 0084 — the same as the release, none missing. F14.2.1 is DONE. The Neon project also holds the two split databases (customer, seller); they are used only at the cut-over, through their own secrets.

## Owner inputs (19 Oct 2026)

- **D-O01 — Shop payouts are weekly, every Saturday morning.** Rule `payouts` defaults to `cycleDays` 7 from `anchorDate` 2026-10-17 (a Saturday); the payout-cycle job (06:10 IST) closes the Saturday-to-Saturday week and drafts its batch. Approval stays with an administrator (maker-checker).
- **D-O02 — GoKesari GSTIN 27ABCCA8318D1ZV** (Maharashtra; check digit verified). `platformTaxProfile` defaults now carry it, the PAN (ABCCA8318D, characters 3-12), the legal name and registered address from `src/lib/legal-docs.ts`, and state code MH. Fee invoicing (`platformInvoicing`) stays off until the CA confirms the SAC codes and rates.
- **D-O03 — Grievance e-mail grievance@gokesari.com** — already the value on the site and in the `grievanceOfficer` defaults; no change.
- **D-O04 — Event-based first, as agreed on 8 Oct.** Every action and notification is triggered by its event; scheduled jobs exist only for what no event can trigger (a deadline passing, a retry after a failed send, a gateway webhook that never arrived, a timed send, the Saturday payout). On the owner's go-ahead the whole schedule became three crontab lines (`docs/crontab.txt`): `every-minute`, `hourly` and `daily` (05:00 IST), each running its jobs at their own cadence (`src/server/cron/schedule.ts`, `docs/cron-schedule.md`); the per-job routes stay for manual runs and rollback.


## Shop registration redesign (29 Oct 2026, owner: "follow the brief")

Design and tests: [docs/shop-onboarding-wizard-2026-10/BRIEF_REDESIGN.md](shop-onboarding-wizard-2026-10/BRIEF_REDESIGN.md).

- **D-B01 — A wizard shop is approved automatically when its GSTIN (or, with no GSTIN, its PAN) is VERIFIED by the government source and the fee is paid through the gateway**, in every district. This replaces, for the onboarding wizard only, the 29 Oct documents gate (docs/shop-documents-2026-10: "at least one document verified, the rest promised within 30 days, then an admin approves"). Shops registered on the long form or by staff keep that gate. *The owner chose the brief over the 29 Oct rule.* (`shop_kyc_complete` in migration 0118, `missingMandatoryDocuments`, `shopDocumentGate`, `decideGovAutoApproval`)
- **D-B02 — FSSAI stays mandatory for food shops, and shop-type licences (drug licence, clinic) still gate approval.** *The brief: "legal documents are required by shop type … enforce this in the flow".* A food shop type sends the owner back to the FSSAI step; approval waits until FSSAI is VERIFIED.
- **D-B03 — The Shop Act is no longer a wizard step.** It is uploaded on Documents after go-live, and the existing 1st / 15th follow-up (shop-document-follow-up.ts) chases it and suspends after the third reminder. *The brief's ten steps do not include it; Maharashtra has no online Shop Act check, so asking it before payment only held shops back. Needs the same lawyer / CA sign-off as 0113 (docs/seller-verification/COMPLIANCE.md).*
- **D-B04 — The owner may pay once the GSTIN / PAN has been checked and not refused** (VERIFIED, still being checked, or with the team for a name mismatch). Only a VERIFIED one approves automatically; otherwise the paid shop shows "pending admin approval". *The brief: "on failure or no payment, mark the shop as pending admin approval".* Not paid, or the payment failed: the same pending message on the payment step; the owner can browse as a customer and the shop receives no orders (only APPROVED shops are listed).
- **D-B05 — Step order is the brief's:** GST → (no GST) PAN → Udyam → FSSAI → shop details & turnover slab → payment → approval email → map pin → category → product list. The map pin and categories moved after approval and are saved on the shop through its existing routes (`PATCH /api/shops/[id]`, `PUT /api/shops/[id]/categories`); the product list links to Product import. *The brief's order.*
- **D-B06 — The turnover is chosen as a slab** from the admin's table (rule `registrationFeeByTurnover`, Admin → Registration fees → Fee by turnover). No amount is hard-coded; the brief's reference figures (₹1,000 shop, ₹2,500 wholesale) are for the admin to enter there — the current defaults are ₹999 / ₹4,999 / ₹9,999 by turnover, unchanged.
- **D-B07 — No PAN and no GST: the wizard stops with "A valid PAN or GST is required to register"** and the note that PAN-only and GST + PAN registrations are allowed for shops, professionals (advocates, doctors, CAs), companies, industries and startups.
- **D-B08 — Already in place, checked, not changed:** referral code mandatory / optional per audience (customer, shop), admin only, default optional (Admin → Referral settings); dealer commission by amount and/or percentage, admin only (Admin → Dealers → Commission); the ₹1 bank-account check by UPI or card (`/api/bank-account/verification`); registration on behalf of an owner by admin or operator (`/operator/onboard`, `registerShop` with an owner id); orders refused for any shop not APPROVED (`orders.ts`, `cart-validation.ts`).
- **D-B09 — No native mobile change.** The Android and iOS apps (`mobile/`) are WebView shells around the site, so they show the new wizard as soon as the site is released.

## Shop registration flow (30 Oct 2026, owner brief)

Design and tests: [docs/shop-onboarding-wizard-2026-10/FLOW_2026-10-30.md](shop-onboarding-wizard-2026-10/FLOW_2026-10-30.md).

- **D-F01 — The wizard opens with sign-in, the referral code, the shop's email and "Do you have your documents handy?"** A signed-in customer registers the shop on the same account; a signed-out visitor signs in on the registration page itself. *The owner's brief.*
- **D-F02 — Sign-in codes go by email while SMS is not set up.** A mobile number with no account is asked for an email to send the code to (the existing sign-in, `src/server/otp/service.ts`). `/shop/join` (SMS only) sends everyone to the wizard whenever the wizard is on or SMS is not configured. *The owner: "for mobile OTP ask for email ID to get OTP over email".*
- **D-F03 — A different shop email is confirmed with an emailed code** (`login_otps` purpose `SHOP_EMAIL`, bound to the owner's account); the account's own email needs no code. *Chosen by Claude as the recommended default (the owner did not pick from the options offered).*
- **D-F04 — Documents: type the numbers or scan / upload copies.** Photos are read on the owner's device (no upload, nothing leaves the phone); the owner checks every number before it is verified online. *The owner's brief.*
- **D-F05 — "Upload later": shop name, address and map pin, pay, and the shop goes live** — no GSTIN or PAN before go-live (migration 0120, `shop_kyc_complete`). This reverses D-B07 for this route only. FSSAI is still required before go-live for a food shop (FSS Act; D-B02 unchanged). *The owner's brief: "once payment is done make the shop active and live".*
- **D-F06 — A "documents later" shop's payouts are held until its GSTIN or PAN is VERIFIED** (or an admin waives its documents); settlements cannot be approved, processed or paid before (`payoutHoldReason`, `finance.ts`). The 1st / 15th follow-up chases the missing documents and suspends after the third reminder, as for every live shop. *Chosen by Claude as the recommended safeguard; **confirmed by the owner on 05-Nov-2026 (keep it)**.*
- **D-F07 — The map pin is placed before payment** (it was after approval in D-B05), so the shop is live with its location. *The owner's brief: "update shop details, address and geo location … and go for payment".*

## Shop registration: single flow and document window (30 Oct 2026, owner brief, evening)

Design: [FLOW_2026-10-30-b.md](shop-onboarding-wizard-2026-10/FLOW_2026-10-30-b.md).

- **D-F09 — One registration process.** Seller Central and "Sell on GoKesari" show one card that opens `/shop/register`; the "Quick registration" card (`/shop/join`) is gone and `/shop/join` only forwards to `/shop/register`, keeping a distributor's or dealer's code. Registrations already started there are still followed on `/shop/join/{token}`. *The owner's brief.*
- **D-F10 — Screen 2: the tile board is the only checklist, then "Enter Referral Code" and "Request Referral Code", then the documents to keep ready.** *The owner's brief.*
- **D-F11 — Document window: GSTIN, PAN, Shop Act, FSSAI (optional), Udyam (optional), each with its own Validate button**, after a Yes / No "Do you have your documents now?". GSTIN or PAN must validate to go on; a verified GSTIN fills the PAN, shop name and owner name. Shop Act is validated if entered, otherwise uploaded after go-live; FSSAI stays mandatory for a food shop. *The owner's brief; the owner chose "keep both" for the shop email step (D-F03 stays) and Udyam (a fifth, optional line), and "GSTIN or PAN" as the mandatory rule.*
- **D-F12 — The map pin moves after payment (reverses D-F07).** The order is now: confirm the retrieved shop and owner name → pay → address and map pin. The address is still given before payment (the shop needs one when it is created: duplicate and district checks, NOT NULL); the location step after payment shows it again to correct, with the pin. *The owner chose "pin after pay" over moving the whole address after payment (that needs a seller-database migration).*

## TIERED dealer commission and shop-refers-shop (02-Nov-2026, owner brief 21.21 IST)

Guide: [docs/dealer-programme/TIERED_COMMISSION.md](dealer-programme/TIERED_COMMISSION.md). Migrations 0136 / 0137 (seller database), rollbacks `scripts/rollback-0136.sql`, `scripts/rollback-0137.sql`. Rules `dealerTieredCommission`, `dealerPayoutTds`, `shopReferrals` — all off by default.

- **DT-01 — Team members are payees of their own.** A team lead or agent is paid directly by GoKesari to their own verified bank account under their own PAN, with their own agent agreement and their own payout and statement (`dealer_payout_batches.member_id`, ledger `payee_member_id`). *The brief asks for PAN + verified bank before every payout, a per-payee TDS threshold and an agreement per member — all per person.* Chosen by Claude; the owner may prefer paying the main dealer for the whole team.
- **DT-02 — The model is per dealer (`dealers.commission_model` STANDARD / TIERED); STANDARD means the global model (BASE_PERCENT).** With rule `dealerTieredCommission` off nobody can be moved to TIERED, and a TIERED dealer's new shops earn under the standard model. *Keeps "off" meaning "as before".* Owner to confirm.
- **DT-03 — The existing per-shop cap covers every level of the registration commission** (DIRECT_1, DIRECT_2, both overrides); renewal, development and target bonuses are outside it. The part above it waits PENDING for an admin override, as today. *"Keep the existing per-shop cap."* Note: the default ₹999 cap is lower than 28% of the ₹4,999 and ₹9,999 slabs.
- **DT-04 — Who earns what is frozen per shop at activation** (`dealer_tier_shop_plans`): the direct earner, the lead, the main override, a development bonus, the rates and the TRADING target. A later promotion or rate change never alters a shop already activated. *"Commission already accrued is never recalculated."*
- **DT-05 — Development bonus:** the former lead earns `developmentBp` of the fee on each shop the promoted lead's team (his own and his agents') activates within `developmentMonths`, paid at TRADING with the overrides. When the promoted agent reported straight to the main dealer there is no former lead and nothing is paid (a missing level). Owner to confirm.
- **DT-06 — A promoted agent takes the agents he recruited** (`recruited_by_id`, set when an admin approves his sub-agent request), and the agents they recruited. Recruits are placed beside the agent (under his lead) until then — never a 4th level.
- **DT-07 — TRADING counts orders delivered** (cash on delivery or prepaid, from the order's status history) between activation and the deadline; checked on every delivery (inside the delivery's transaction, under a savepoint) and daily for lapses. A lapse is a zero ledger entry with the note, which also stops any later accrual of that part.
- **DT-08 — Renewal commission is on the renewal payment before GST** (backed out at the registration-fee GST rate of the payment date), once per payment, only for a shop with a TIERED plan that is approved and still attributed.
- **DT-09 — TDS (rule `dealerPayoutTds`, off):** per payee and financial year (April–March, by the payout's commission month); the payout that passes the threshold deducts on the whole year so far (catch-up), later ones on themselves. Section and rate wait for the CA.
- **DT-10 — The agent agreement holds, never forfeits:** entries of a payee without the current agreement are ON_HOLD with a note and released on acceptance. The main dealer accepts the same agreement for TIERED.
- **DT-11 — Monthly target bonuses:** an agent counts the shops he signed, a lead his team's, the main dealer the whole network (shops activated in the month, not reversed); the highest target reached is paid once per person and month at the month's close, dated inside the month.
- **DT-12 — Shop codes are `SHOP` + 5 letters/digits** (never the 8-character dealer / customer codes) and the link is the existing `/r/CODE`, which sends a shop code to Add my shop with `?ref=`. */r was customer-only; one link format is simpler to share.*
- **DT-13 — One code:** the registration has one code field; while `shopReferrals` is on, the wizard keeps the first code entered and refuses another. A shop that is attributed to a dealer anyway (a dealer's lead or assisted registration) gets no shop-referral reward.
- **DT-14 — The referred shop's discount is taken at registration, on the fee left after any coupon;** a welcome credit (WALLET_CREDIT mode) is credited with the referrer's reward.
- **DT-15 — Promotional shop-wallet credit** is tracked on the wallet (`promo_balance_paise`), spent first on commission and delivery charges, and refused for every other debit (support-service charges, an admin's refund to a bank). A reversal takes back only the unspent promotional part, never below zero.
- **DT-16 — The yearly cap is 12 rolling months;** a referral beyond it is decided REWARDED with no reward and the note, so it is never rewarded later. A membership extension runs from the current end (or today when it has passed); a reversal takes the months off again, never before the end it had.
- **DT-17 — Members use the same dealer portal (`/dealer`)** once an admin links their GoKesari account (by email; they get the DEALER role): their code, team (leads), earnings by type and level, TRADING progress, statements with gross / TDS / net, the agreement and their payment details.

## Dealer commission structure (05-Nov-2026, owner)

Guide: [docs/dealer-programme/TIERED_COMMISSION.md](dealer-programme/TIERED_COMMISSION.md). Migration 0144.

- **DT-13 — TIERED rates 20% / 4% / 2%** (rule `dealerTieredCommission`: directBp 2000, leadOverrideBp 400, mainOverrideBp 200). The agent (or whoever signs) earns 20%; a team lead 4% on all his agents' shops plus 20% on shops he signs himself (never 4% on his own); the main dealer 2% on every shop his team leads and their agents sign, plus 20% on shops he signs himself. The model stays per dealer (DT-02). *Owner's structure, 05-Nov-2026: "20% to agent, 4% to team lead and 2% to dealer".*
- **DT-14 — Everything is earned when the shop pays and is registered, and paid on the 5th of the next month** (firstPartBp 10000, tradingOrders 0: no TRADING wait, nothing lapses). Shops registered up to the last day of a month are paid on the 5th of the next. *"Commission to be distributed 100% on next shops registers on or before last day of each month on 5th of next month."* The trading condition stays in the rule (tradingOrders above 0) but is off.
- **DT-15 — No per-shop cap, in both models** (replaces DT-03). A fee the shop owner paid earns its full commission at every level; the cap setting and the "approve above cap (override)" button are gone. Commission held above the old cap is released by migration 0144 (PENDING → EARNED, paid at the next month close). *"There should not be any cap, if shop owner is paid the fees it should be approved, amount does not matter."*
- **DT-16 — Development bonus only in a month the new team reaches 100 shops** (replaces DT-05's timing; rule `developmentMinShopsPerMonth` 100). For 6 months after a promotion, the former lead earns 1% on each shop the new team (the new lead and his agents) registers in a calendar month in which that team registers at least 100 shops; a month below 100 pays nothing for that month (a zero ledger entry says so). Settled at the month close and paid on the 5th. A promotion mid-month counts from that day. *"Every month Suresh and his team should achieve goal of 100 shops then Ramesh will get old team lead bonus 1% for that month; this will be active for 6 months."* Counting shops **registered (paid and approved) in the month**, not the team's running total, is Claude's reading of that message.
- **DT-18 — Renewal commission: 10% / 2% / 1% for 3 years** (owner, 05-Nov-2026, later the same day; rule `renewalBp` 1000, `renewalLeadBp` 200, `renewalMainBp` 100, `renewalYears` 3). When a shop that is still approved and attributed pays its renewal, whoever signed it earns 10% of the renewal fee before GST, the agent's team lead 2% and the main dealer 1% — only after the renewal payment is received, a missing level not paid, the people frozen on the shop's plan. Only renewals paid within `renewalYears` of the shop's activation earn; the window is configurable. Replaces DT-08's "direct earner only, no end". *"The team lead and the dealer also should get 2% or 1% on renewals … How long: 3 years, to be default value, it should be configurable."* Read as lead 2%, dealer 1% (the message says "should get no 2% or 1%", taken as a leftover of the earlier text).
- **DT-19 — Monthly target: 50 shops, bonus 10% of the month's commission, for every role, counted afresh each month** (rule `targets` with the new `bonusBp`; `targetBonusesEnabled` on by default). An agent counts the shops he signed, a team lead his team's (his own and his agents'), the main dealer the whole network — Claude's recommendation, accepted ("rest all as you have recommended"). The bonus is 10% of the direct and override commission that person earned in the month (not renewals, development or other bonuses); paid with the month's payout on the 5th. A fixed ₹ amount (`bonusPaise`) can still be added. Targets saved before this read as `bonusBp` 0.
- **DT-20 — Promotion to team lead needs 50 shops and 3 ready agents** (rule `promotionMinShops` 50, new `promotionMinAgents` 3). "Ready" = an active agent he recruited (`recruited_by_id`, set when an admin approves his sub-agent request) who has accepted the agent agreement. Shops = his own activated shops, all time. An admin still promotes (the screen shows the progress and offers "Promote" only when both are met; "Promote anyway (override)" with a reason stays). Automatic promotion was not built — the owner's "then he will be promoted" is met by the admin's click; ask if it should be automatic.
- **DT-21 — Live earnings dashboard and team performance** (owner, 05-Nov-2026). Every person in a TIERED network sees on `/dealer` what they earned this month so far (updated from the ledger as each shop pays and is approved; the card refreshes itself every 30 s), all-time earned and paid, the monthly-target progress, and — the main dealer for everyone, a lead for his team — each person's registrations started, shops registered and commission side by side, grouped main dealer → team lead → agent; with Yesterday / Last week views and a CSV (Excel) download. The admin has the same per dealer (Admin → Dealers → Commission → TIERED model).
- **DT-22 — Daily and weekly team reports** (cron 05:00 IST: yesterday's every day, last Monday–Sunday's on Mondays): in-app and e-mail to the main dealer (whole network), each team lead with an account (his team) and one summary to the admins. Sent only when something happened; once per person and period. Agents see their own figures on the dashboard (no e-mail).
- **DT-23 — The main dealer's share is 3%, not 2%** (owner, 20-Nov-2026: "Yes, make it 3%"; replaces DT-13's 2%). Rule `dealerTieredCommission` `mainOverrideBp` 300 (code default), so the structure is 20% / 4% / 3% — at most 27% of the fee a shop (28% with a development bonus). Migration 0150 moves a saved `mainOverrideBp` of 200 to 300 (logged as `setting.changed`); any other saved value and every per-dealer rate stay as an admin set them. Shops activated before the release keep 2% (plans are frozen at activation; earned commission is never recalculated). Renewal shares (10% / 2% / 1%, DT-18) are unchanged.
- **DT-28 — A team lead adds agents himself** (owner, 20-Nov-2026: "Yes, let leads add"; replaces "sub-agents only by request" for leads). From his own dealer page a team lead adds an agent under himself at once — no admin approval; the agent gets his own code and the main dealer is notified. Agents still ask and an admin decides. Nothing is paid for recruiting. Linking the new agent's sign-in account stays with an admin.
- **DT-29 — The main dealer promotes an agent** (owner, 20-Nov-2026: "team dealer should have option to promote a agent to team lead"). On his dealer page each agent shows his promotion progress and, once he meets the rule (DT-20: 50 activated shops and 3 ready agents), *Promote to team lead*. It works exactly like an admin's promotion (his recruits move with him; the former lead's development bonus). Promoting earlier stays an admin's override. *Claude's reading of the message: the main dealer, within the existing rule.*
- **D-F06 confirmed (05-Nov-2026):** the owner keeps the payout hold for "documents later" shops — settlements wait until the GSTIN or PAN is verified (or an admin waives the documents).

## Franchise — Model A (free) and Model B (Pune PMR paid areas) (20/21-Nov-2026, owner brief)

Decisions D1–D9 as built and the defaults chosen while building (F-01 … F-12): [docs/franchise/DECISIONS.md](franchise/DECISIONS.md). The brief supersedes the territory-dealer design below (pincode exclusivity); rule `territoryDealer` stays off.

## Territory dealers (20-Nov-2026, owner)

Guide: [docs/dealer-programme/TERRITORY_DEALER.md](dealer-programme/TERRITORY_DEALER.md). Migration 0151; rule `territoryDealer` (off by default).

- **DT-24 — A second dealer type: the territory dealer.** He pays for an exclusive territory and keeps the same three-level TIERED team and registration commission (20% / 4% / 3%, DT-23). In addition he earns **20% of GoKesari's commission charged on each order** delivered by a shop in his territory, rising to **25%** with his performance on shop onboarding and support to shop owners in product upload. *Owner, 20-Nov-2026: "he will get 20% of 2% gokesari.com commission charged per order and it can increase up to 25%… as per dealers performance on shop onbording and support to shop owner in product upload".*
- **DT-25 — Defaults the owner accepted ("Yes, use defaults", 20-Nov-2026):** a territory is a set of pincodes, one territory dealer per pincode (the database refuses a second), with a yearly fee (GST included) set by an admin; every approved shop in the territory counts, including shops registered before he took it; "the 2%" is GoKesari's commission actually charged on each order (recorded per delivered order); the order income stays with the territory dealer (his team earns registration commission only); a plain dealer who signs a shop in someone's territory keeps the registration commission and the territory dealer gets the order income; cancelled and refunded goods do not count; paid with the other dealer commission on the payout day (the 5th).
- **DT-26 — How the rating is worked out (Claude's design, to confirm):** 5 + up to 2.5 points for shop onboarding (the dealer's own rating — the admin-set slabs by activated shops — above 5, halved) + up to 2.5 points for product-upload support (the share of approved shops in the territory with at least 10 active products × 2.5). Share = 20% + 1% per point above 5, at most 25% (`baseShareBp` 2000, `stepBp` 100, `maxShareBp` 2500, `productWeightBp` 5000, `liveMinProducts` 10). Worked out every morning; a day's orders use that day's rating.
- **DT-27 — Fee and lapse (Claude's defaults, to confirm):** the dealer pays the fee online on his dealer page, or an admin records a bank transfer / cheque with its reference; each fee covers 12 months (from the paid-up date when renewed early — renewal opens 30 days before); orders count only while a paid fee covers the delivery day; unpaid, the territory expires and keeps its pincodes for 30 days (`graceDays`), then releases them. A GST tax invoice for the fee is not issued yet (CA to confirm).

## Gap report build (03-Nov-2026, owner brief 02-Nov-2026 21.33 IST)

Gap report: [docs/referrals-dealer-2026-11/GAP_REPORT.md](referrals-dealer-2026-11/GAP_REPORT.md). Guides in the same folder. Migrations 0138–0142 with rollbacks.

- **DG-01 — Part 0 fixes P0-1…P0-5 were made** after the owner said "restart development" (02/03-Nov-2026) while the decision question was open: a reversal takes back only unspent promotional credit (the rest is unrecovered), the admin page needs WALLET_ADJUST like the API, a reversal flags both customers (risk rule REFERRAL_REVERSED, D-25), the referrer row is locked before the cap is counted, and the address guard also matches line 1 + line 2 together and pins within 30 m. *Owner may ask for any to be undone.*
- **DG-02 — Commission follows the team on the shop's registration date** (gap report A9), from `dealer_team_mapping_history`; this replaces DT-04's "frozen at activation" for who is placed where (the amounts are still frozen at activation).
- **DG-03 — Every agent-agreement acceptance is kept** (`dealer_agreement_acceptances`: version, SHA-256 of the text, time, IP, device).
- **DG-04 — One payout per PAN per month** (`dealer_payout_batches.payee_pan_hash`); TDS is summed per PAN. A batch is drafted for the first payee and holds every role's entries; each role's statement shows it.
- **DG-05 — Payee checks** (PAN, verified bank, TIERED agreement) always apply to team members and apply to dealers only with `dealerPayouts.enforcePayeeChecks` (off) — so today's dealers are drafted and paid as before until the owner switches it on. Minimum payout `minPayoutPaise` 0 (off).
- **DG-06 — Automatic transfer (`dealerAutoPayout`, off) is maker-checker**: the drafter (or the monthly job) cannot approve; the provider's webhook settles; a failure is retried `maxRetries` times then flagged; the bank file and paying by hand stay.
- **DG-07 — TDS by dated rows** (`commission_tds_rates`, core), seeded unconfirmed with the brief's starting values; only the CA role confirms; an unconfirmed or missing row blocks approving / paying unless an admin overrides with a reason (kept on the payout). The flat fields of rule `dealerPayoutTds` are no longer read.
- **DG-08 — A certificate's rate applies up to its limit and the normal rate above it, without catch-up** on certified money.
- **DG-09 — A reversal of commission paid in an earlier financial year is flagged REVERSAL_PRIOR_FY** for the CA; nothing is adjusted across years automatically.
- **DG-10 — The CA role** (0140) gets statutory, commission TDS and read-only dealer payouts; it works from the customer board and opens `/admin/tds-commission` by link (the approved board menus are unchanged).
- **DG-11 — Module 3 `referral_commissions` are NOT moved into the dealer ledger** until the owner confirms (risk of paying twice; REUSE_GAP_ANALYSIS kept them apart).
- **DG-12 — The monthly statement email carries the statement CSV** (document outbox type DEALER_STATEMENT, one per payout).
- **DG-13 — Fixes from the release #332 code check (03-Nov-2026, DP-1…DP-6; owner: "Yes, all of them").**
  DP-1: a shop that already earned on the standard model (a BASE accrual) stays on it when its dealer moves to TIERED — no TIERED plan, no second payment; the per-shop cap also counts BASE.
  DP-2: a team member cannot enter a PAN already held by another dealer or member (unless both records are linked to the same account; an admin may set it); payees sharing a PAN are paid together only into one bank account, otherwise all are held for an admin ("PAN check by an admin").
  DP-3: a payout whose outcome is unknown is left out of the bank file and cannot be cancelled; each new attempt clears the last provider reference, and a webhook matches our payout id only while the outcome is unknown (an attempt still being sent answers 409 so the provider retries).
  DP-4: TDS on a payout an admin made by hand (no period month) belongs to the IST month it was made in, so it appears in the deductions, 26Q and Form 16A.
  DP-5: the shop-referral yearly cap is decided under a lock on the referrer's code row (touched, for the two-database layout).
  DP-6: a commission reversal takes the dealer (touched) and plan locks first, in the TRADING settlement's order.
  Open for the owner: from the 5-Dec month close every dealer with a payout gets the statement e-mail with its CSV (no flag controls it).

## Seller / customer split removed (04-Nov-2026)

- **DS-01 — Both sites run on one database.** Owner: "move production to single database now and stop the split database" (04-Nov-2026). test.gokesari.com was cut over on 02-Nov (docs/db-fdw-removal-2026-11/TEST_RESULTS_TEST_2026-11-03.md), gokesari.com on 04-Nov 09.14–09.17 IST (PROD_RESULTS_2026-11-04.md): the seller tables were copied into `neondb`, 181/181 tables and every row matched, and the postgres_fdw link was retired. This reverses the 19 Oct 2026 two-database decision.
- **DS-02 — The split code is removed** (owner, 04-Nov-2026): `src/server/db/split/*`, `scripts/db-split/*`, `scripts/split-migrate.mjs`, the `test-split` CI job, `db-split.yml`, `DB_SPLIT_MODE`, `SELLER_DATABASE_URL`, `CUSTOMER_DATABASE_URL`, the 40001 transaction re-run, the touched gate rows and the product master's second pool. A rollback to two databases now needs this change reverted as well as the database restored.
- **DS-03 — Kept:** `upsertRow` (its callers rely on it), no foreign keys between seller and customer tables (explicit checks and deletes stay), `isRetryableTransactionError` (a deadlock aborts the transaction; catches inside it rethrow).
- **DS-04 — Old databases are kept until 11-Nov-2026** for rollback (`PROD_SELLER_DATABASE_URL`, `gokesari_seller`, the parked `fdw_old_*` schemas and the `pre-fdw-removal-*` Neon branches), then removed by the owner.

## Bulk product upload: mandatory columns and row errors (08-Nov-2026, owner brief 11.11 IST)

- **PU-01 — Every row needs Product Name, Category, MRP (not for a loose item) and Stock Qty**, or it is rejected with "Row N: <column> missing". *Owner chose "mandatory on every row" over "mandatory for new products only"*, knowing a stock-only file (SKU + Qty) must now carry all four; "Download my current products" carries them. This replaces the 15-Oct rule "ALL COLUMNS ARE OPTIONAL" (docs/product-import-2026-10 §10).
- **PU-02 — A wrong value rejects the row** (owner): Selling or Sale Price above MRP, a price of 0, an MRP / price / GST % / Stock Qty that is not a number or is negative, a GST rate that is not a slab, and a Category not in the category master. Before, these were warnings and the row went in without the price. The file's other rows still import (partial import); the preview counts the errors and offers the rejected rows as an Excel file with an Error column.
- **PU-03 — An Action = Delete row needs only its SKU** (Claude's call, reported to the owner): it only hides a product.
- **PU-04 — Amazon files keep their category fallback**: a row whose category comes only from Amazon's browse nodes / product type, with no Category column, still goes to "General" when nothing matches; only a Category cell that names no GoKesari category is an error.
- **PU-05 — A file never renames an SKU** (unchanged): a row matched by the hidden GoKesari Product ID with a new SKU keeps the saved SKU and says so.

## Shop onboarding: identity first (08-Nov-2026)

Owner brief 08-Nov-2026, "Shop (Seller) Onboarding Workflow Correction" — [docs/shop-onboarding-identity-first-2026-11/BRIEF.md](shop-onboarding-identity-first-2026-11/BRIEF.md).

- **DI-01 — Order:** sign-in → "Verify your business" (referral code + "Do you have a GST number?") → owner name only when the record has none → "Confirm your shop address" → "Mark your shop location on the map" → shop name → (FSSAI for a food shop) → pay → live with "Add Products". The referral code is on the first screen with the GST / PAN number (owner, 08-Nov-2026).
- **DI-02 — Nothing goes on until the GSTIN, or the PAN without one, is VERIFIED.** A vendor outage or a review keeps the owner on the screen to try again. Reverses "upload later" (FLOW_2026-10-30.md) and "may continue while PENDING". The GSTIN's own PAN is checked in the background; only a refused (inactive) PAN stops the owner.
- **DI-03 — The map pin is placed before payment.** Reverses "pin after pay" (FLOW_2026-10-30-b.md, 30 Oct).
- **DI-04 — Udyam and the Shop Act are not wizard steps**; they are added on Documents after go-live. FSSAI stays mandatory for food shops, asked after the shop step.
- **DI-05 — A GSTIN or PAN held by another account's live shop is refused before any paid check, with that shop's status.** The same owner may still open another branch.
- **DI-06 — Flow 2: a registration with no step for 7 days is discarded (ABANDONED)** and the owner starts again at the GST / PAN screen. Seven days, not less, so the 24 h and 72 h reminders still bring the owner back to the same registration. *Claude's default — owner may change it.*
- **DI-07 — Fee:** the current yearly turnover slabs (₹999 / ₹4,999 / ₹9,999 + GST, owner 06-Nov-2026), read as the brief's "existing fee rules"; the brief's ₹1,000 / ₹2,500 is not used. *Claude's default — owner did not pick.*
- **DI-08 — Shop email** is one pre-filled line on the shop-name screen (the sign-in email); the email screen appears only for an account with no email. *Claude's default.*
- **DI-09 — Android and iOS:** the apps show the website's /shop/register in their WebView, so the same screens and wording reach them with the web release; no store build is needed.
- **DI-10 — gokesari.com had `shop_onboarding_wizard_enabled` off on 08-Nov-2026**, so sellers there got the old one-page form (shop name → address → map → PAN / GST last) — the order the brief complains about. Switching it on is part of the production release, with the owner's approval.
- **DI-12 — Step order, owner 08-Nov-2026 (brief 17.52 IST, corrected 18.20 IST: "on first screen it should show only referral code and GST / PAN number"):** sign in → referral code and GST / PAN on one screen (a link's code applied automatically) → owner name if missing → address, map, contact. The last screen of the address step also keeps shop name (pre-filled), shop type and turnover, because the shop record and the fee need them.
- **DI-14 — Licences never block go-live (owner, 08-Nov-2026):** food (FSSAI), pharmacy (drug licence), doctor / clinic (medical registration) and professional office (Bar Council, ICAI or ICSI). The owner sees the mandatory-licence message when choosing the shop type and gets the same by e-mail. Reminders stay on the 1st and 15th; a wizard shop has rule shopDocumentFollowUp.graceDays (90) from going live, then is suspended automatically and the owner, admins and operators are e-mailed. A suspended shop's public page says it is suspended.
- **DI-13 — Verified and paid means live (owner, 08-Nov-2026):** a wizard shop is no longer held for a similar name nearby or a shared mobile (still recorded in the approval log); another shop with the same GSTIN or PAN still holds it. FSSAI for a food shop still applies. After going live the owner chooses Add products manually or Upload using template, with the template download link.
- **DI-11 — One registration flow (owner, 08-Nov-2026 17.50 IST: "only today developed shop onboarding flows should be there").** The step-by-step wizard is the only way to register a shop: the old one-page form (`shop-register-form.tsx`, `/shop/register?form=1`) is removed, and the two switches `shop_onboarding_wizard_enabled` and `gov_verification_auto_approval_enabled` are retired — hidden from Admin → Feature flags and refused if set. Instant approval (GST / PAN verified with the source + fee through the gateway) applies in every district; anything it cannot confirm waits for an admin as before. The keys stay in the schema so old rows and the change log still read. `POST /api/shops` stays (dealer-assisted / operator registration and older tests use it); no page links to it for owners, and a shop created there cannot go live without the same verification and gateway payment.

## Databases and website code moved to our own server (16/17-Nov-2026, owner)

Plan, runbook and records: [docs/neon-to-vps-2026-11/](neon-to-vps-2026-11/) (databases) and [docs/app-to-vps-2026-11/](app-to-vps-2026-11/) (website code). Times IST.

- **DV-01 — Both sites' databases moved off Neon to our own server `gk-db-1`** (Hostinger KVM 4, Mumbai, 189.72.155.162; PostgreSQL 18.7) on 17-Nov-2026: test.gokesari.com at **05.52**, gokesari.com at **06.06**. Production: port 5432, database `gokesari`, app role `gokesari_app`, read-only role `gokesari_ro`. Staging: port 5433, database `gokesari_test`, `gokesari_test_app` / `gokesari_test_ro`. Public names `db.gokesari.com` / `db-test.gokesari.com` (Let's Encrypt). *Replaces the Neon cost cut of 16-Nov ([docs/neon-cost-cut-2026-11/](neon-cost-cut-2026-11/README.md)).*
- **DV-02 — The website code moved onto the same server** on 17-Nov-2026: test.gokesari.com at **08.18**, gokesari.com at **08.34**, by a DNS change with no downtime and no read-only time. The apps reach their database over the local Unix socket; builds and deploys run on the server (`scripts/vps-app/`). ([RECORD_2026-11-17.md](app-to-vps-2026-11/RECORD_2026-11-17.md))
- **DV-03 — Owner's decisions for the database move (16/17-Nov-2026):**
  - D1 Hostinger KVM 4 in Mumbai (bought 16-Nov 21.16; the plan had KVM 2).
  - D2 staging on the same server, as a separate PostgreSQL instance.
  - D3 backups on the server only: pgBackRest (WAL archiving, point-in-time restore) and a nightly age-encrypted `pg_dump` that the owner's Mac pulls; no off-site Cloudflare R2 for now (changed at about 22.00 on 16-Nov). *Accepted risk: if the server is lost, up to 7 days of data can be lost.*
  - D4 WireGuard for GitHub's workflows and the owner's Mac (server 10.66.0.1); SSH only through it.
  - D5 alerts by e-mail through healthchecks.io (23.08 on 16-Nov).
  - D6 database names `gokesari` / `gokesari_test`.
  - D7 staging's cron back to every minute (about 04.30 on 17-Nov).
  - D8 production switch "today, as soon as possible", right after staging; the plan's 7-day staging watch skipped (about 04.30 on 17-Nov).
  - D9 keep Neon 14 days after each switch (about 04.30 on 17-Nov).
- **DV-04 — Owner's decisions for the code move (17-Nov-2026, about 06.20):** no CDN; keep the Hostinger web hosting plan, because the e-mail lives on it; builds on the server, not in GitHub Actions; an outside uptime monitor as soon as possible (the owner creates the account). Site settings were piped once per site from the running Hostinger app into the server, never shown (owner's change at about 06.34).
- **DV-05 — Neon is retired, not yet deleted.** Both Neon projects are frozen read-only as the fallback until **1-Dec-2026**, then deleted with the owner's OK at the time (D9). The Neon secrets in GitHub stay until then. The idle Hostinger Node.js apps are kept as the code fallback for the same 14 days.
- **DV-06 — Restores:** [RUNBOOK.md, "Restores"](neon-to-vps-2026-11/RUNBOOK.md#restores); a destructive restore needs the owner's OK. Every database workflow takes a snapshot and a restore point on the server before a change (no rows leave the server). Restore drill (`gk-db-restore-drill`) monthly, first Monday 11.00.

## Approve without FSSAI; GoKesari uploads for the owner (21-Nov-2026, owner request)

- **DF-01 — An admin may approve a food shop without its FSSAI licence** (owner, 21-Nov-2026: "admin should have access to approve / over ride"). "Approve without FSSAI" on the shop's card in the approval queue, with a written reason (10+ characters), admin only. Recorded in `shop_fssai_waivers` (0159), audited `shop.approved_without_fssai`. Kept apart from `shop_document_waivers`, which would make the shop KYC-complete and lift the "documents later" payout hold. A shop whose only unverified seller document is FSSAI is covered by the same override; any other missing document still needs "Approve without documents".
- **DF-02 — The owner has one month to upload it** (owner: "upload license by shop owner in one month"): rule `documentUpload.fssaiWaiverDays`, default 30. The owner is e-mailed the due date at approval, reminded on the 1st and 15th, and the shop is suspended automatically at the first follow-up run after the due date unless a valid licence is on file (the approval gate's own test). The legal-documents register (rule `legalDocuments`, off by default) gets the same deadline.
- **DF-03 — GoKesari can upload a document for the owner** (owner: "shop owner can send document to gokesari admin and he should have access to upload it"): `/admin/shops/{id}/documents`, linked from the approval card ("Upload FSSAI for owner" / "Upload documents for owner") and from Missing documents. Same panel, routes and checks as the owner's Upload documents page; admins and operators (`shop-gst-pan:verify`); recorded under the uploader's name.
- **DF-04 — Owner upload fixes found while checking access:** a licence or Shop Act file over `uploads.sellerDocumentMaxBytes` (5 MB) is refused when it is uploaded, not after Verify & Approve (the read allowed 10 MB and the submit then failed half-way); FSSAI reminders and the shop-ready e-mail link to Upload documents (the Verification page takes numbers only); the Verification page links to Upload documents; the FSSAI message names the real menu path (My Shop → Upload documents).
- **DF-05 — DI-14 applies to FSSAI too (owner, 21-Nov-2026: "check what was earlier decision for this and implement the same").** A shop registered through the self-signup wizard goes live without its FSSAI licence, like the other licences: the approval's FSSAI check skips wizard shops, so the instant approval completes on payment, and a shop held before this fix goes live on a plain Approve. The owner gets the 90-day licence notice however the shop went live (shopDocumentFollowUp.graceDays), is reminded on the 1st and 15th, and is suspended automatically if it is still missing. Supersedes DI-13's "FSSAI for a food shop still applies" and fixes defect D-151. The 30-day "Approve without FSSAI" (DF-01) is for shops not registered through the wizard; it is not recorded for a wizard shop.
- **DF-06 — One "Approve without documents" button (owner, 21-Nov-2026: "with justification I was able to approve the flow … that is also missing").** The card showed "Record fee payment" / "Waive fee" only while a fee is due, and "Approve without documents" only while seller documents are unverified (KYC pending), so a paid, verified food shop held only for FSSAI had no skip button. "Approve without documents" (admin, reason of 10+ characters) now also appears when FSSAI is what holds the shop, and covers it (the 30 days of DF-01); the separate "Approve without FSSAI" button is gone.
- **DF-07 — Optional documents screen in the signup wizard (owner, 21-Nov-2026: "after PAN and GST … it should ask for FSSAI and other documents"; chose optional, after shop details).** Once "Create my shop" has made the shop, and while the fee is still due, the wizard shows "Upload your documents (optional)": the owner's own Upload documents cards (FSSAI for food shops, Shop Act, Udyam, the shop type's licence and More licences), with "Continue to payment" and "Upload later". Nothing is required (DI-14 stands); the choice is kept on the registration (`details.documentsStepDone`), so it is asked once. `POST /api/shops/registration-draft/documents-step`. An owner who stops there still gets the 24-hour registration reminder. Reverses DI-04's "not wizard steps" only in that the documents are offered before payment.
- **DF-08 — Must-have documents and the owner's promise (owner, 21-Nov-2026 ~23.30 IST, after the approval-flow comparison report: "PAN / GST and if applicable FSSAI is must to have; rest all documents if they are not uploaded, shop can go live with promise acceptance from shop owner that he will upload later; use the agreed timeline with periodic automatic reminders over email; and suspend after end of period").** Supersedes DF-05 and DI-14 *for FSSAI*, and turns DF-07's optional screen into a required one. In the self-signup wizard:
  - **Must-have before go-live:** a checked GSTIN or PAN (either one; a PAN-only shop is never chased for a GSTIN), and for a food shop the FSSAI licence on file (verified, or sent and waiting for the team — then the paid shop waits for an admin). "Continue to payment" and the fee checkout refuse without it (`FSSAI_REQUIRED`); approval refuses it as for any other shop (`assertFssaiAllowsApproval` no longer skips wizard shops). The admin's "Approve without documents" (DF-06) stays the only exception: 30 days (`documentUpload.fssaiWaiverDays`).
  - **Everything else** (Shop Act; a pharmacy's drug licence; a clinic's or professional's registration) may follow go-live on the owner's promise: the documents screen lists what is not uploaded and the owner ticks "I will upload … within 90 days (by <date>) … my shop will be suspended if not uploaded by then". Without the tick neither the screen nor the checkout goes on (`DOCUMENTS_PROMISE_NEEDED`). The promise is `shops.documents_promised_at / documents_due_at` (rule `shopDocumentFollowUp.promiseDays`, 90 — "the agreed timeline" of 29-Oct), audited `shop.documents_promised` with source `SIGNUP_WIZARD`.
  - **Reminders and suspension:** the existing 1st / 15th e-mail follow-up (sent even with shop e-mails off) names the promise and its due date; at the first run after it, a shop still missing them is suspended automatically and admins / operators are told. The "go live now, 90 days to upload" licence e-mail is no longer sent for FSSAI.
  - *Owner, 22-Nov-2026 08.36 IST ("Keep as promise"):* the drug licence and the medical / professional registrations stay "rest" (on the owner's promise), not must-have. *Claude's default, not picked by the owner:* the admin's FSSAI waiver kept as the exception.

- **DF-09 — The admin sets which documents each kind of shop needs (owner, 22-Nov-2026, after DF-08: "all these licences and legal documents — give admin access to make it mandatory or optional; admin should have access to add additional documents as and when required as per law").** Admin → Shops → **Document rules** (`/admin/shop-documents`, migration 0163, `shop-document-rules.ts`).
  - **Per document, per scope:** every licence and legal document (Shop Act, Udyam, FSSAI, drug licence, medical / professional registration, trade licence, legal metrology, fire NOC, seeds / fertiliser / pesticide licence, and any the admin adds) gets a rule for *all shops*, *shops that sell food*, or *one shop type* (the most specific wins; no rule = not asked): **Must-have before go-live** (uploaded before the fee is paid; approval refuses without it), **Upload later on the owner's promise** (DF-08's tick, 1st / 15th reminders, suspension after the date), or **Optional** (offered, never chased).
  - **Add a document:** name (Hindi / Marathi optional), the law or reason, and whether the form asks for a number, an expiry date and the issuing authority. Shops upload it on Legal documents (and on the signup documents screen); it is reviewed in the existing legal-documents queue. An added document can be switched off (no longer asked; uploads kept), never renamed in its key.
  - **Seeded with DF-08's rules:** FSSAI must-have for food shops; Shop Act on the promise for all shops; Udyam optional; drug licence (pharmacy) and medical / professional registration (clinics, professional offices) on the promise.
  - *Owner, 22-Nov-2026 14.08 IST ("Keep 90 days"):* **shops already live** when a document becomes needed get the days the admin gives (default 90, `shopDocumentFollowUp.promiseDays`) before the follow-up may suspend them for it; they are reminded on the 1st / 15th meanwhile. For the seeded licence rules that is 90 days from the release, so pharmacies and clinics registered before the wizard (not chased for their licence until now) are not suspended before then.
  - *Claude's defaults, not picked by the owner:*
    - **GSTIN or PAN** stays a fixed must-have outside these rules (DF-08; payouts and instant approval depend on it).
    - **Admin only** changes the rules (operators see them); every change is audited (`shop_document_rule.*`, `shop_document_type.*`). No second-admin approval.
    - **"Approve without documents"** (DF-06) covers every must-have, not only FSSAI, with the same 30 days (`documentUpload.fssaiWaiverDays`).
    - The `documentUpload.fssaiMandatoryForFood` switch stays: off, an FSSAI must-have becomes "on the promise".
    - Not changed: the approval gate and KYC check of shops registered before the wizard for PAN / GSTIN / Shop Act (`missingMandatoryDocuments`, `shop_kyc_complete()`), and the legalDocuments rule's own order block when that rule is on.
  - **Doctors scope (owner, 22-Nov-2026, H-52: "Yes, after #467" — require the medical registration for every doctor category with the legalDocuments rule off too).** A fourth scope, **Doctors (shops in a Health doctor category)** — a shop with any shop category in General & family, Specialists, Women & child, Dental, Eye & ENT, Mind, AYUSH or Animal care; not Therapy or Diagnostics (`src/lib/health/specialties.ts`). Order: shop type, then Doctors, then food shops, then all shops. Migration 0165 seeds *medical registration — Doctors — on the promise* (owner, 08.36: "Keep as promise"), with 90 days from the release for shops already live; the admin may change or remove it, or give the scope other documents. Wizard shops pick categories after payment, so the doctor rule is chased from then (1st / 15th reminders, then suspension), not shown on the shop-type screen.

## Onboarding v2: licences on the grace period, FSSAI included (27-Nov-2026, owner)

- *Owner, 27-Nov-2026 ~00.15 IST:* "all documents there should be grace period as per the earlier defined policy, if documents are not submitted as per policy, shop should be suspended, it will be activated post documents are provided, If other documents are not provided still shop should be live no additional admin approval is required for any of the scenarios."
- *Owner, 27-Nov-2026 00.30 IST:* "Yes, FSSAI can be uploaded later" — **reverses the 21-Nov-2026 23.30 IST DF-08 rule (FSSAI must-have before live) for shops registered through onboarding v2** (flag `onboarding_v2`). Every licence may be uploaded later within `shopDocumentFollowUp`'s period; suspension at the deadline (`source = DOCUMENT_FOLLOW_UP`), automatic reactivation once the documents are provided; no operator gate. GSTIN / PAN verified online stays the only before-live check. PR #642, migration 0220. The original wizard (flag off) keeps DF-08.
- *Same session:* fee by the existing turnover slabs (₹999 / ₹4,999 / ₹9,999 + GST); Seller SLA accepted without OTP at registration, OTP kept for later review; free dealers live at once; paid franchise live on payment without the 30-day KYC rule; production flag stays off until SMSFortius (#632) is live.

## Becoming a franchisee: request, then admin approval (27-Nov-2026, owner)

- *Owner, 27-Nov-2026:* "for free franchise shop owner should request to become franchisee and admin will approve his request, once admin approves it he will be promoted as dealer and he will get dealer code." **Replaces onboarding v2 DEFAULT #15 (free dealer live at once).**
- Built: "Become a franchisee" → "Request to become a free franchisee" (live shop required) → dealer row PENDING, source `SHOP_REQUEST` (migration 0227) → the shop owner and the admins are told → an admin approves in Admin → Dealers → Pending approval on the shop's verified details (no documents, mobile call or bank check; PAN and payout bank before the first payout) → GKD code issued, DEALER role, role history `dealer_free`, e-mail with the code. Rejecting works as for any application.
- The full dealer application (`/dealer/apply`) also needs a live shop now: rule `dealerApplication.requireLiveShop` (default on).


## Checkout: "Pay cash at the shop" for pickup carts; online payments on (01/02-Dec-2026, owner)

- *Owner, 01-Dec-2026 23.50 IST ("Yes, both"):* rule `onlinePayments` ON on gokesari.com and cash ON for RV FOODS / Shidori, after checkout there showed no usable payment mode.
- *Owner, 02-Dec-2026 ("Yes, rename it"):* a pickup-only cart shows the cash option as **"Pay cash at the shop"** (Hindi / Marathi too), and a shop without cash says "does not accept cash at the shop". Wording only; the order's method stays `COD`. PR #769, live via #771 at 08.36 IST. Record: [checkout-payments-2026-12/](checkout-payments-2026-12/README.md).
