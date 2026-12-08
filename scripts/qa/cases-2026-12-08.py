"""
Builds docs/testing/manual/cases-added-2026-12-08.json: test cases for the features released to
test.gokesari.com / gokesari.com between the QA baseline of 27-Nov-2026 and 08-Dec-2026, plus catalog
rows for checks that already exist in tests/qa but were never added to test-cases.xlsx
(TC-SUND, TC-RECONSENT, TC-IDV, TC-GCART, TC-PCOMP, TC-MII, TC-SOB, TC-DPAY-006/007).

Sources: the feature READMEs under docs/ and the PR descriptions named in each case's source.
Then:  python3 scripts/qa/plan_workbook.py add-json docs/testing/manual/cases-added-2026-12-08.json
       npx tsx scripts/qa/export-cases.ts
"""
import json

DATE = "2026-12-08"
SITE = "test.gokesari.com"

FEATURES = []   # id, module, feature, status
SCENARIOS = []  # id, module, title, description, caseIds
CASES = []
E2E = []


def feature(fid, module, text, status):
    FEATURES.append({"id": fid, "module": module, "feature": text, "status": status})


def scenario(sid, module, title, description):
    SCENARIOS.append({"id": sid, "module": module, "title": title, "description": description, "caseIds": []})
    return sid


def case(cid, sid, module, features, title, typ, prio, role, method, pre, steps, expected, source):
    CASES.append({"scenario": sid, "module": module, "features": features, "type": typ, "role": role,
                  "method": method, "source": source, "id": cid, "priority": prio, "title": title,
                  "preconditions": pre, "steps": steps, "expected": expected})
    for s in SCENARIOS:
        if s["id"] == sid:
            s["caseIds"].append(cid)


# ---------------------------------------------------------------- A. Sign-in & two-factor
M = "Sign-in & two-factor (Nov-Dec 2026)"
feature("AUTH2-01", M, "One-box sign-in (mobile or e-mail), mobile always by SMS, e-mail fallback on the code step", "Live on production (#668, #665; 27-Nov-2026)")
feature("AUTH2-02", M, "One factor by default; second code periodically by role (customers 180 d, shop owners 30 d, staff 7 d)", "Live on production (#736 in #739; 30-Nov-2026)")
feature("AUTH2-03", M, "Verify the missing factor at /account/verify; e-mail link for mobile-only accounts (single use, 15 min)", "Live on production (#667/#668; flag dual_auth)")
feature("AUTH2-04", M, "Profile mobile added or changed only by SMS code; both codes only when changing a verified number", "Live on production (#667, #669)")
feature("AUTH2-05", M, "One-time codes from code1-10@gokesari.com only; every other e-mail from the no-reply sender; quota message", "Live on production (#740, #675/#680)")
s = scenario("TS-AUTH2-01", M, "Sign in with one box and the right channel", "Mobile gets SMS, e-mail gets e-mail, fallback works, second factor asked only when due.")
case("TC-AUTH2-001", s, M, "AUTH2-01", "Sign-in page shows one box (mobile or e-mail), the 'I agree' tick and Get code; no Google button and no sign-in link", "Positive", "P0", "Guest", "UI",
     "Signed out", "1. Open /signin\n2. Look at the form", "One input labelled for mobile number or e-mail, an unticked 'I agree' tick, a Get code button. 'Continue with Google' and 'Get a sign-in link by email' are not shown.", "PR #667 / #668; reports/TESTING_REPORT_LOGIN_AUTH_2026-11-27.md L1")
case("TC-AUTH2-002", s, M, "AUTH2-01", "A 10-digit mobile number gets its code by SMS; a new number signs up by SMS", "Positive", "P0", "Customer", "UI",
     "A mobile that can receive SMS; SMS provider on", "1. Enter the mobile, tick I agree, Get code\n2. Enter the SMS code", "The code arrives by SMS (DLT wording); the account signs in, or a new account is created for a new number. On staging a copy of the SMS code is also e-mailed (SMS_MOCK_EMAIL_TO).", "PR #665, #632, #658, #690")
case("TC-AUTH2-003", s, M, "AUTH2-01", "Code step offers 'No SMS after a minute? Use your email instead' and switches to the e-mail code", "Positive", "P1", "Customer", "UI",
     "Account with a mobile and a verified e-mail", "1. Request an SMS code\n2. Wait 60 s\n3. Tap 'Use your email instead'", "The link appears after about a minute; an e-mail code is sent to the account's e-mail and signs the user in.", "PR #667 item 1")
case("TC-AUTH2-004", s, M, "AUTH2-02", "One factor signs in on a trusted device; the second code is asked again after the role's period", "Positive", "P0", "Customer, Shop owner, Admin", "UI+DB",
     "Accounts with both factors verified", "1. Sign in with one code\n2. Move last second-factor time past 180 d (customer), 30 d (shop owner), 7 d (staff)\n3. Sign in again", "Step 1 opens the session with one code. After the period the other factor's code is asked before the session opens.", "PR #736 (release #739)")
case("TC-AUTH2-005", s, M, "AUTH2-03", "A mobile-only account verifies its e-mail by link: single use, 15 minutes, newest link only", "Positive", "P1", "Customer", "UI",
     "Account with a verified mobile and no e-mail; dual_auth on", "1. Open /account/verify, enter an e-mail, send link\n2. Send a second link\n3. Open the first link, then the second, then the second again", "First link is refused (only the newest works); second link verifies the e-mail once; reuse is refused; a link older than 15 min is refused; resend waits 30 s, max 4 per 15 min.", "PR #667 item 4 (L4)")
case("TC-AUTH2-006", s, M, "AUTH2-03", "An e-mail already used by another account cannot be added", "Negative", "P1", "Customer", "UI",
     "Two accounts A and B", "1. As A, add B's e-mail on /account/verify", "Refused with the 'used by another account' message (DIFFERENT_ACCOUNTS); nothing is linked.", "PR #667 item 4")
case("TC-AUTH2-007", s, M, "AUTH2-04", "Changing the profile mobile needs the SMS code to the new number; changing a verified number also needs the old factor", "Positive", "P0", "Customer", "UI",
     "Signed-in customer", "1. Profile → add a first mobile → SMS code\n2. Profile → change that verified mobile", "Step 1 asks only the SMS code (no two-code step-up). Step 2 asks the SMS code to the new number and the second factor before saving.", "PR #669, #667 item 5")
case("TC-AUTH2-008", s, M, "AUTH2-05", "Sign-in codes come from codeN@gokesari.com; order, invoice and welcome-kit e-mails come from the no-reply sender", "Positive", "P1", "Customer, Shop owner", "Manual",
     "Access to the test inbox", "1. Request a sign-in code\n2. Place an order and read its confirmation e-mail\n3. Read the headers", "Code e-mail From is code1…code10@gokesari.com; the order e-mail From is the no-reply address (AUTH_EMAIL_FROM) with Reply-To set when EMAIL_REPLY_TO is configured.", "PR #740")
case("TC-AUTH2-009", s, M, "AUTH2-05", "When the e-mail quota is used up, sign-in says so plainly (503), not 'Something went wrong'", "Negative", "P2", "Guest", "API",
     "Mail pool quota exhausted (local)", "1. Request an e-mail code", "HTTP 503 with a plain message that e-mail codes cannot be sent right now and to use the mobile instead.", "PR #675 / hotfix #680")

# ---------------------------------------------------------------- B. Shop onboarding v3, fees & agreements
M = "Shop onboarding v3, fees & agreements"
feature("ONB3-01", M, "Shop registration v3: 8 steps, referral first, flat ₹999 fee, customer account built in; referral code fixed once entered", "Live on production (#697 in #699, #635)")
feature("ONB3-02", M, "Registration fee: Pay later — approval by the referring dealer/franchise (else admin), weekly reminders, recovery from payouts", "Staging ON, production OFF (flag shop_fee_pay_later_enabled; #692, migration 0229)")
feature("ONB3-03", M, "Free-trial registration coupon: N days free, then the standard yearly fee; suspension if unpaid", "Live (#746, migration 0242)")
feature("ONB3-04", M, "Ask fee for live shops that never paid (default = lowest turnover slab + GST)", "Live on production (#631, #647)")
feature("ONB3-05", M, "Skip product upload for now and keep the shop live", "Live on production (#783 in #785)")
feature("ONB3-06", M, "Shop agreements: accept on the same screen with one tick box, no SMS code; agreement text visible; GST PDF read", "Live on production (#804 in #805, #745)")
feature("ONB3-07", M, "Seller undertaking: fresh, non-expired, compliant goods (Seller Terms + wizard + gate)", "Built, gate flag OFF (#538)")
feature("ONB3-08", M, "Policy re-consent: admin publishes Terms / Privacy / Seller Terms versions; users accept the new version", "Built, flag policy_reconsent_enabled OFF (#530)")
feature("ONB3-09", M, "Identity verification (Aadhaar via DigiLocker or PAN) for customers / shop owners, admin switches", "Built, switches OFF (#537)")
feature("ONB3-10", M, "Many GSTINs per shop, invoiced by delivery state; change GST/PAN after verification", "Live (#544, #542)")
s = scenario("TS-ONB3-01", M, "Register a shop with the v3 flow", "Referral first, identity, agreement, fee (pay / pay later / trial), live, skip products.")
case("TC-ONB3-001", s, M, "ONB3-01", "Registration v3 runs referral → identity (GST/PAN) → agreements → fee → shop type → licences → address, and the shop address becomes the default delivery address", "Positive", "P0", "Shop owner", "UI",
     "New account; onboarding_v2 on", "1. Start /sell\n2. Complete each step with test data\n3. Pay the fee with the sandbox page", "Steps appear in that order; the shop goes live after referral + GST/PAN + terms (+ fee); the owner's customer account and wallet exist; Addresses shows the shop address as default.", "PR #697 (release #699)")
case("TC-ONB3-002", s, M, "ONB3-01", "Referral code is fixed once entered: changing or removing it is refused; the pay step shows it read-only", "Negative", "P0", "Shop owner", "UI/API",
     "Draft with a referral code", "1. Go back to the referral step and change the code\n2. Call the draft referral API with another code", "Screen shows the code read-only; API answers REFERRAL_CODE_LOCKED; the pay summary says 'fixed; only GoKesari admin can change it'.", "PR #635")
case("TC-ONB3-003", s, M, "ONB3-01", "Flat registration fee ₹999 + GST is quoted on the fee step when turnover slabs are off", "Positive", "P0", "Shop owner", "UI",
     "registrationFeeByTurnover off", "1. Reach the fee step", "Fee shows ₹999 + 18% GST = ₹1,178.82 with the breakdown; with slabs on the quote follows the turnover band.", "PR #697, #647")
case("TC-ONB3-004", s, M, "ONB3-02", "Owner chooses 'I will pay later'; the referring dealer is told and can approve; the shop goes live owing the fee", "Positive", "P0", "Shop owner, Dealer", "UI",
     "Flag shop_fee_pay_later_enabled on; registration with a dealer's referral code", "1. At the fee step tick 'I will pay later', add a note\n2. Finish the wizard\n3. Dealer opens the request and approves", "Wizard continues past the fee; shop waits 'waiting for GoKesari to approve paying the fee later'; dealer gets in-app + push + e-mail; after approval the shop goes live if nothing else is open.", "docs/fee-pay-later-2026-11/README.md steps 1-5")
case("TC-ONB3-005", s, M, "ONB3-02", "Rejected pay-later request: owner is told the reason and returns to the fee step with later steps kept", "Negative", "P1", "Shop owner, Admin", "UI",
     "Pay-later request with no dealer (admin decides)", "1. Admin rejects with a reason", "Owner sees the reason; the draft goes back to the fee step; shop type, licences and address already entered are kept.", "docs/fee-pay-later-2026-11/README.md step 5b")
case("TC-ONB3-006", s, M, "ONB3-02", "Fee is recovered from the next payout: whole fee when the payout is larger, all of it when smaller; statement lists each deduction", "Positive", "P0", "Shop owner, Accountant", "UI+DB",
     "Approved pay-later shop with delivered orders; payout cycle run", "1. Run the payout cycle twice (one payout smaller than the fee, one larger)\n2. Open /shop/registration-fee", "Payout lines 'Registration fee recovered'; balance reaches 0 and the request ends SETTLED; statement shows fee, taken from payouts, paid, still to pay and GoKesari's commission.", "docs/fee-pay-later-2026-11/README.md steps 7-8")
case("TC-ONB3-007", s, M, "ONB3-02", "Weekly pay-later reminders (09.00 IST, EN + MR) with a Pay now link", "Positive", "P2", "Shop owner", "UI+DB",
     "Approved request, 7 days later", "1. Run the registration-fee reminder job", "In-app + push + e-mail in English and Marathi saying the fee is being taken from payouts, with a Pay now link; none while the request still waits.", "docs/fee-pay-later-2026-11/README.md step 6")
case("TC-ONB3-008", s, M, "ONB3-03", "Free-trial coupon: 'Free trial for N days — then ₹X + GST per year'; fee step settles at ₹0", "Positive", "P0", "Admin, Shop owner", "UI",
     "Admin created a 30-day trial coupon", "1. Owner enters the code, Check the coupon\n2. Start my 30-day free trial\n3. Finish and go live", "Message shows the days and the later yearly fee; nothing to pay; at go-live a TRIAL period starts and membership valid until = go-live + 30 days.", "docs/trial-coupon-2026-11/README.md")
case("TC-ONB3-009", s, M, "ONB3-03", "A trial is given once per owner account and once per PAN; the last use cannot be taken twice", "Negative", "P0", "Shop owner", "API",
     "Owner already used a trial; second account with the same PAN", "1. Apply any trial code again\n2. Apply from the second account", "Both refused with a clear reason; coupon use count does not exceed its limit.", "docs/trial-coupon-2026-11/README.md")
case("TC-ONB3-010", s, M, "ONB3-03", "Trial over without payment: shop suspended (TRIAL_UNPAID) after grace; can still pay to come back", "Negative", "P0", "Shop owner", "UI+DB",
     "Trial shop past trial + grace days", "1. Run the registration job\n2. Owner pays the renewal", "Shop suspended with source TRIAL_UNPAID and the suspension notice; the renewal quote is the standard yearly fee + GST (not ₹0); paying reactivates.", "docs/trial-coupon-2026-11/README.md")
case("TC-ONB3-011", s, M, "ONB3-04", "Admin → Unpaid & expiring registrations → Ask fee for a live shop that never paid", "Positive", "P1", "Admin", "UI",
     "Live shop with fee ₹0 marked paid", "1. Open the list, Ask fee\n2. Keep the default amount, enter a reason, send", "Default amount = lowest turnover slab + GST (₹1,178.82 on production rules); fee becomes Unpaid; a REGISTRATION payment link is sent (in-app, push, e-mail EN+MR); shop stays live; audit shop.registration_fee_requested.", "PR #631, #647")
case("TC-ONB3-012", s, M, "ONB3-05", "Skip product upload for now — keep my shop live", "Positive", "P1", "Shop owner", "UI",
     "Shop just went live in the wizard", "1. On the live screen choose 'Skip product upload for now'", "Wizard moves to Done with a notice that customers can order once products are listed; the shop stays APPROVED; the owner is not sent back to /shop/register. The skip API refuses a shop that is not live.", "PR #783")
case("TC-ONB3-013", s, M, "ONB3-06", "Seller agreements accepted on the same screen with one tick box, no SMS code; text readable on a phone", "Positive", "P0", "Shop owner", "UI",
     "Live shop with agreements pending; phone size 390 px", "1. Open the banner 'Review and sign'\n2. Read, tick, Accept", "The page opens at once (full navigation); the document fits the screen; the tick is usable without scrolling a small box to the end; no SMS code; status shows Accepted and the banner disappears.", "PR #804")
case("TC-ONB3-014", s, M, "ONB3-06", "A live shop without a licence on file can still sign the agreements", "Positive", "P1", "Shop owner", "UI",
     "Food shop live with FSSAI 'to follow'", "1. Open the agreements", "Signing is allowed (no 'upload FSSAI first'); the licence follow-up stays open separately.", "PR #804 item 2, #694")
case("TC-ONB3-015", s, M, "ONB3-06", "Agreement step shows its text (not 'This content is blocked'); a GST certificate PDF is read", "Positive", "P1", "Shop owner", "UI",
     "Registration v3", "1. Reach the agreement step\n2. Upload a GST certificate PDF with a text layer, then a scanned PDF", "Agreement text visible in the page; the text PDF fills the GSTIN; the scanned PDF asks to type it; files over 5 MB or not PDF are refused.", "PR #745")
case("TC-SUND-001", s, M, "ONB3-07", "The seller undertaking API refuses a caller without a session (401) for both status and acceptance", "Security", "P1", "Guest", "API",
     "", "1. GET and POST the undertaking API without a session", "401 for both.", "tests/qa/guest/seller-undertaking.spec.ts")
case("TC-SUND-002", s, M, "ONB3-07", "The Seller Terms page shows the seller undertaking with its version, promise and numbered clauses", "Positive", "P1", "Guest", "UI",
     "", "1. Open /legal/seller-terms#seller-undertaking", "The promise, nine numbered clauses, version and effective date are shown.", "tests/qa/guest/seller-undertaking.spec.ts")
case("TC-SUND-003", s, M, "ONB3-07", "A signed-in shop owner reads their undertaking status: versions, effective date and whether it is required", "Positive", "P1", "Shop owner", "API",
     "Signed-in shop owner", "1. GET the undertaking status", "Current versions, effective date and required yes/no are returned.", "tests/qa/signed-in/sellers-undertaking.spec.ts")
case("TC-SUND-004", s, M, "ONB3-07", "Acceptance is refused unless both boxes are explicitly ticked; a user without a shop is refused", "Negative", "P1", "Shop owner, Customer", "API",
     "", "1. POST acceptance with one box\n2. POST as a customer", "Both refused; nothing is written to user_consents.", "tests/qa/signed-in/sellers-undertaking.spec.ts")
case("TC-RECONSENT-001", s, M, "ONB3-08", "The re-consent state, acceptance and the admin policy report refuse a caller without a session (401)", "Security", "P1", "Guest", "API",
     "", "1. Call /api/me/policy-consent and /api/admin/policy-versions without a session", "401 for each.", "tests/qa/guest/policy-reconsent.spec.ts")
case("TC-RECONSENT-002", s, M, "ONB3-08", "A customer reads their re-consent state; with the flag off nothing is pending", "Positive", "P1", "Customer", "API",
     "policy_reconsent_enabled off", "1. GET /api/me/policy-consent", "{ enabled: false, needsReconsent: false, pending: [] }.", "tests/qa/signed-in/policy-reconsent.spec.ts")
case("TC-RECONSENT-003", s, M, "ONB3-08", "Only staff with the consent permission read the policy acceptance report; a customer cannot publish", "Security", "P1", "Admin, Customer", "API",
     "", "1. Admin GETs the report\n2. Customer POSTs a new version", "Admin 200; customer 403.", "tests/qa/signed-in/policy-reconsent.spec.ts")
case("TC-RECONSENT-004", s, M, "ONB3-08", "With the flag on, a published 'must accept' Terms version blocks every page until accepted; a minor edit asks nobody", "Positive", "P1", "Admin, Customer", "UI",
     "Flag on (staging)", "1. Admin publishes Terms version with 'users must accept'\n2. Customer opens any page\n3. Admin publishes a minor edit", "Blocking dialog with the change summary (EN/HI/MR) except on /legal/*, /signin; acceptance recorded in policy_acceptances; the minor edit asks nobody.", "docs/policy-reconsent-2026-11/README.md")
case("TC-IDV-001", s, M, "ONB3-09", "Identity verification APIs refuse a caller without a session (401)", "Security", "P1", "Guest", "API",
     "", "1. Call the identity verification APIs without a session", "401 for each.", "tests/qa/guest/identity-verification.spec.ts")
case("TC-ONB3-016", s, M, "ONB3-10", "A shop with two GSTINs invoices each order from the GSTIN of the delivery state", "Positive", "P1", "Shop owner, Customer", "UI+DB",
     "Shop with GSTINs in MH and KA", "1. Order with a Maharashtra address\n2. Order with a Karnataka address", "Each invoice carries the GSTIN of the delivery state and the right CGST/SGST or IGST split.", "PR #544")

# ---------------------------------------------------------------- C. Checkout, pickup & delivery hours
M = "Checkout, pickup & delivery hours (Dec 2026)"
feature("CHK-01", M, "Cash on delivery needs a delivery address or 'I will pick up the order from the shop'", "Live on production (#664)")
feature("CHK-02", M, "Pickup today, tomorrow or the day after", "Live on production (#742 in #748)")
feature("CHK-03", M, "Cash for pickup orders ('Pay cash at the shop'); wallet greyed with an 'Add money' link when short", "Live on production (#743, #769)")
feature("CHK-04", M, "Shop delivery hours separate from shop opening hours", "Live on production (#816 in #818, migration 0249)")
feature("CHK-05", M, "Guest cart: sign in only at Place order", "Built, flag guest_cart_enabled (#504)")
feature("CHK-06", M, "Price comparison between local shops switched off (admin flag)", "Live (#535)")
s = scenario("TS-CHK-01", M, "Pay and pick up the way the shop allows", "COD rules, pickup days, cash at shop, delivery hours.")
case("TC-CHK-001", s, M, "CHK-01", "COD with no address is refused unless 'I will pick up the order from the shop' is ticked", "Negative", "P0", "Customer", "UI/API",
     "Cart from a shop that accepts cash; no address chosen", "1. Choose Cash on delivery\n2. Try to place the order\n3. Tick 'I will pick up the order from the shop' and place it", "Place order stays disabled until an address or the tick; the API refuses COD without address and pickupAtShop (422 'Choose a delivery address, or pick the order up from the shop…'); with the tick the order is placed as pickup.", "PR #664")
case("TC-CHK-002", s, M, "CHK-02", "Pickup times are grouped Today / Tomorrow / Day after", "Positive", "P1", "Customer", "UI",
     "Pickup-only shop, evening (after 8 PM IST)", "1. Open checkout and the pickup time list", "Today shows as-soon-as-ready and the next whole hours up to 10 PM; Tomorrow and the day after show around 10 AM, 2 PM, 6 PM; the order note reads 'Pickup: Tomorrow, around 10:00 AM'.", "PR #742")
case("TC-CHK-003", s, M, "CHK-03", "Pickup-only cart offers 'Pay cash at the shop'; a shop that takes no cash says so", "Positive", "P0", "Customer", "UI",
     "Cart with only pickup-only shops", "1. Open the payment choices\n2. Repeat with a shop whose 'accepts cash' is off", "Cash radio reads 'Pay cash at the shop' (HI/MR too) and can be chosen; for the no-cash shop: '<shop> does not accept cash at the shop.'", "PR #743, #769")
case("TC-CHK-004", s, M, "CHK-03", "Wallet short of the total shows greyed out with the shortfall and an 'Add money to wallet' link", "Positive", "P1", "Customer", "UI",
     "Wallet balance below the cart total; flow_f2 on", "1. Open the payment choices", "Wallet option visible but disabled with the amount short and a working top-up link.", "PR #743 cause 2")
case("TC-CHK-005", s, M, "CHK-04", "Shop owner sets 'Deliver only at set times'; checkout refuses a delivery order outside those hours and suggests pickup", "Positive", "P0", "Shop owner, Customer", "UI/API",
     "Shop open 24 h, delivery 9 AM-9 PM", "1. Seller Central → shop settings → Delivery time\n2. At 10 PM IST place a delivery order\n3. Place a pickup order\n4. Place a scheduled delivery for tomorrow 10 AM", "Step 2 refused with '…delivers only at set times (9 AM–9 PM). Pick the order up from the shop, or order for delivery from …'; pickup works; the scheduled slot inside the hours is accepted; the cart shows a non-blocking DELIVERY_CLOSED_NOW notice.", "PR #816")
case("TC-CHK-006", s, M, "CHK-04", "Shops without delivery hours deliver whenever open (no change)", "Regression", "P1", "Customer", "UI",
     "Shop with delivery_hours = []", "1. Place a delivery order during opening hours", "Order accepted as before.", "PR #816")
case("TC-GCART-001", s, M, "CHK-05", "Checkout, the account cart and the guest-cart merge refuse a caller without a session (401)", "Security", "P0", "Guest", "API",
     "", "1. POST checkout / cart / merge without a session", "401 for each.", "tests/qa/guest/guest-cart.spec.ts")
case("TC-GCART-002", s, M, "CHK-05", "The guest price preview refuses bad input and prices an unknown listing as missing, saving nothing", "Negative", "P1", "Guest", "API",
     "", "1. POST the guest preview with bad input and an unknown listing", "400 for bad input; unknown listing marked missing; nothing stored.", "tests/qa/guest/guest-cart.spec.ts")
case("TC-GCART-003", s, M, "CHK-05", "A guest adds to the cart without signing in, opens /cart, and is asked to sign in only at Place order", "Positive", "P0", "Guest", "UI",
     "guest_cart_enabled on", "1. Add a product as a guest\n2. Open /cart\n3. Place order", "Cart keeps the item; sign-in (or the onboarding v2 sheet) appears only at Place order.", "tests/qa/guest/guest-cart.spec.ts")
case("TC-PCOMP-001", s, M, "CHK-06", "Price comparison off: /search/compare (with or without ?product=) answers 404 and shows no prices", "Positive", "P1", "Guest", "UI",
     "Flag off", "1. Open /search/compare and /search/compare?product=…", "404, no prices.", "tests/qa/guest/price-comparison-off.spec.ts")
case("TC-PCOMP-002", s, M, "CHK-06", "Price comparison off: home, search and the shops list offer no 'Compare N prices' link, Compare tab or comparison banner", "Positive", "P1", "Guest", "UI",
     "Flag off", "1. Open home, /search, /shops", "No comparison link, tab or banner.", "tests/qa/guest/price-comparison-off.spec.ts")
case("TC-PCOMP-003", s, M, "CHK-06", "Price comparison off: a product page lists its shops nearest-first with no 'Lowest price' tag", "Positive", "P2", "Guest", "UI",
     "Flag off", "1. Open a product sold by several shops", "Shops nearest first; no 'Lowest price' tag.", "tests/qa/guest/price-comparison-off.spec.ts")

# ---------------------------------------------------------------- D. Shop products & catalogue
M = "Shop products & catalogue (Dec 2026)"
feature("PROD-01", M, "Food pack sizes 250 g / 500 g / 1 kg: price later, In stock / Out of stock per pack, bulk upload Pack Size", "Live on production (#772, #775)")
feature("PROD-02", M, "My products: delete one / bulk / all and restore from a Deleted tab", "Live on production (#786 in #789)")
feature("PROD-03", M, "Made in India search filter; country of origin on new and existing products (one or bulk)", "Live on production (#722, #723, #727)")
feature("PROD-04", M, "Same price in shop as online (one or all)", "Live on production (#727)")
feature("PROD-05", M, "Photo listing: Camera or Gallery per slot + barcode scan", "Live on production (#781)")
feature("PROD-06", M, "Bulk photos ZIP matched by the shop's own SKU", "Live on production (#775)")
feature("PROD-07", M, "Grocery & Supermarket: 33 sections, 550 trilingual master items, /grocery storefront and shop-page sections", "Live on production (#797, #799 in #800; flag grocery_sections_enabled ON on both sites, seen 08-Dec-2026)")
feature("PROD-08", M, "Excel price upload: online and in-shop price + quantity, per-column differences, unchanged rows skipped", "Live on production (#705 in #715)")
s = scenario("TS-PROD-01", M, "List and maintain products the new ways", "Packs, delete/restore, origin, prices, photos, grocery sections, Excel prices.")
case("TC-PROD-001", s, M, "PROD-01", "Food shop product sold in 250 g / 500 g / 1 kg packs; unpriced pack shows 'Price coming soon' and cannot be added", "Positive", "P0", "Shop owner, Customer", "UI",
     "Sweet shop or grocery shop", "1. My products → Sell in 250 g / 500 g / 1 kg packs; price 500 g only; mark 1 kg Out of stock\n2. Customer opens the product", "Pack buttons shown; 500 g shows its price and can be added; 250 g shows 'Price coming soon' with Add disabled; 1 kg struck through; cart, order, invoice and packing slip read 'Besan Ladoo (500 g)'.", "docs/food-pack-sizes-2026-12/README.md")
case("TC-PROD-002", s, M, "PROD-01", "Bulk upload with a Pack Size cell makes a pack product without MRP / price / stock; re-upload keeps set prices", "Positive", "P1", "Shop owner", "UI",
     "Food shop; sheet row Pack Size '250 g, 500 g, 1 kg'", "1. Upload\n2. Set a pack price\n3. Upload the same sheet again", "Preview says 'Will be sold in packs: …'; listing created with packs; prices kept on re-upload; Stock Qty 0 marks new packs Out of stock; a non-food shop gets one item.", "PR #772, #775")
case("TC-PROD-003", s, M, "PROD-02", "Delete one, several or all products; restore from the Deleted tab with price, stock and pause kept", "Positive", "P0", "Shop owner", "UI",
     "Shop with listings", "1. Tick 2 rows → Delete → confirm\n2. Open Deleted (2) → Restore one", "Deleted rows disappear from My products and the storefront; Deleted tab lists them; restored listing returns with its price, stock and pause; audits shop_product.removed / restored.", "PR #786")
case("TC-PROD-004", s, M, "PROD-02", "Another shop's owner cannot delete or restore my listings", "Security", "P0", "Shop owner", "API",
     "Shop owners A and B", "1. As B call …/product-setup/listings/delete with A's listing", "403; nothing changes.", "PR #786")
case("TC-MII-001", s, M, "PROD-03", "Made in India: the /search chip switches the filter on and off and keeps the words", "Positive", "P1", "Guest", "UI",
     "", "1. Search a word, tap the chip twice", "?india=1 added then removed; words kept.", "tests/qa/guest/made-in-india-filter.spec.ts")
case("TC-MII-002", s, M, "PROD-03", "Made in India: the filtered list is never longer than the unfiltered one", "Positive", "P2", "Guest", "UI",
     "", "1. Compare counts with and without the filter", "Filtered count ≤ unfiltered count.", "tests/qa/guest/made-in-india-filter.spec.ts")
case("TC-MII-003", s, M, "PROD-03", "Made in India: the search start page offers it, and with no words it lists Made in India products (or says none yet)", "Positive", "P1", "Guest", "UI",
     "", "1. Open /search, Browse Made in India products", "List of Made in India products near the customer, or the Made-in-India empty message.", "tests/qa/guest/made-in-india-filter.spec.ts")
case("TC-PROD-005", s, M, "PROD-03", "Shop owner marks products Made in India (one or bulk); they then appear under the filter; 'Assembled in India' does not count", "Positive", "P1", "Shop owner, Customer", "UI",
     "Live shop", "1. My products → tick rows → Mark as Made in India\n2. Set one product to 'Assembled in India'\n3. Customer searches with the filter", "Marked products show '🇮🇳 Made in India' and appear in the filter; the 'Assembled in India' product does not.", "PR #723, #727; docs/made-in-india-filter-2026-11")
case("TC-PROD-006", s, M, "PROD-04", "Use online price in shop for one row and for all N", "Positive", "P2", "Shop owner", "UI",
     "Rows with a missing / different in-shop price", "1. Use online price in shop on one row\n2. Banner: Use online price in shop for all", "In-shop price equals the online price for the row, then for every listed row.", "PR #727")
case("TC-PROD-007", s, M, "PROD-05", "Photo listing slot offers Camera and Gallery; Scan barcode fills the code and overrides the AI's reading", "Positive", "P1", "Shop owner", "UI",
     "Android phone; /shop/photo-listing", "1. Gallery on the Front slot\n2. Scan barcode", "Gallery opens the phone's photos (not only the camera); the scanned code is sent with the photos and the catalogue match fills the details.", "PR #781")
case("TC-PROD-008", s, M, "PROD-06", "Bulk photo ZIP named by the shop's own SKU (EKT-001.jpg) matches the listings", "Positive", "P1", "Shop owner", "UI",
     "Listings uploaded with seller SKUs", "1. Upload a ZIP of photos named by SKU", "Each photo matches its listing (method SKU, case-insensitive); none 'Not found'.", "PR #775")
case("TC-PROD-009", s, M, "PROD-07", "/grocery shows 33 sections in six zones with names in the chosen language and item counts", "Positive", "P1", "Guest", "UI",
     "Flag grocery_sections_enabled on", "1. Open /grocery in EN, HI, MR\n2. Open a section and search", "Six zones (Staples, Fresh, Snacks & drinks, Personal care, Home, Pooja pets & more), 33 tiles with emoji and counts; section and search listings work without JavaScript; two tiles a row at 375 px.", "docs/grocery-supermarket-2026-12/README.md")
case("TC-PROD-010", s, M, "PROD-07", "A grocery or supermarket shop page shows section tabs and a 'Search this shop' box; master items have no price until the shop sets one", "Positive", "P1", "Customer, Shop owner", "UI",
     "Grocery shop", "1. Open the shop page\n2. Shop owner opens My products", "Section tabs in the chosen language; search finds items in that shop; the 550 master items carry no price; the shop sets its own.", "PR #797, #799")
case("TC-PROD-011", s, M, "PROD-08", "Excel price upload updates online and in-shop prices and quantity; unchanged rows skipped; preview shows differences and scrolls sideways", "Positive", "P0", "Shop owner", "UI",
     "Shop with 20 listings", "1. Download the price sheet\n2. Change 3 prices and 1 quantity\n3. Upload, read the preview, confirm", "Only the 4 changed rows are applied; preview shows old → new per column with a left-right scrollbar; unchanged rows are listed as skipped.", "Owner requirement 29-Nov-2026; PR #705")

# ---------------------------------------------------------------- E. Shop order board
M = "Shop order board"
feature("SOB-01", M, "Seller Central → Orders as stage tabs with live counts, order search and one next-step button per card", "Staging ON, production OFF (flag shop_order_board_enabled; #784, #787)")
s = scenario("TS-SOB-01", M, "Work orders from the board", "Tabs, search, next step, call customer, phone layout.")
case("TC-SOB-001", s, M, "SOB-01", "The shop's Orders page shows the six stage tabs and the order search box", "Positive", "P0", "Shop owner", "UI",
     "Flag on", "1. Open /shop/orders and each ?stage=", "New, Preparing, Ready, Out for delivery, Scheduled, Completed tabs with counts; search box 'Enter order no. to find it'; each ?stage= marks its tab current.", "tests/qa/signed-in/shop-order-board.spec.ts")
case("TC-SOB-002", s, M, "SOB-01", "Searching by order number finds that order on any tab, and an unknown number shows the no-match message", "Positive", "P1", "Shop owner", "UI",
     "Flag on; an order exists", "1. Search part of the number with # / spaces / capitals\n2. Search an unknown number", "Order found from any tab; unknown number shows the no-match message.", "tests/qa/signed-in/shop-order-board.spec.ts")
case("TC-SOB-003", s, M, "SOB-01", "On a phone the board's tabs, search and each card's one big button are visible and tappable", "Usability", "P1", "Shop owner", "UI",
     "Flag on; 390 px", "1. Open the board on a phone", "Tabs scroll, search usable, card buttons fit the screen (fix #787).", "tests/qa/signed-in/shop-order-board.spec.ts")
case("TC-SOB-004", s, M, "SOB-01", "A new paid order appears under New; the one next-step button moves it New → Preparing → Ready", "Positive", "P0", "Shop owner, Customer", "UI",
     "Flag on; customer places an order", "1. Accept on the card\n2. Press the next step until Ready", "Order moves tab by tab; counts update; the customer is notified at each step; the page refreshes itself every 30 s.", "docs/shop-order-board-2026-12/README.md")
case("TC-SOB-005", s, M, "SOB-01", "An accepted order for a slot more than 2 hours away sits in Scheduled and moves by itself 2 hours before", "Positive", "P1", "Shop owner", "UI+DB",
     "Order with a slot tomorrow", "1. Accept it\n2. Move the clock to 2 h before the slot", "Shown under Scheduled, then under Preparing.", "docs/shop-order-board-2026-12/README.md")
case("TC-SOB-006", s, M, "SOB-01", "Card shows customer first name, area, phone with Call customer while open; no phone after delivered or cancelled", "Security", "P1", "Shop owner", "UI",
     "Open and delivered orders", "1. Compare an open card with a Completed card", "Open card: first name, area, phone, Call customer, amount, ONLINE / COD; completed card has no phone.", "docs/shop-order-board-2026-12/README.md")

# ---------------------------------------------------------------- F. Delivery partners & shop staff
M = "Delivery partners & shop staff (Nov-Dec 2026)"
feature("DLV-01", M, "Delivery partner hub: add partners from Admin (no code), second-admin approval, one options list per order", "Staging ON, production OFF (flag delivery_options_compare_enabled; #713, #716, #718)")
feature("DLV-02", M, "Shadowfax courier (forward logistics): rates, label, tracking, cancel, token callbacks", "Built (#766), partner setup per site")
feature("DLV-03", M, "Shadowfax Hyperlocal: shop → customer rider delivery, no hub", "Built (#774), partner setup per site")
feature("DLV-04", M, "Pico Xpress delivery partner: serviceability, AWB, pickup / delivery codes, tracking webhook", "Staging ON, production OFF (flag delivery_partner_picoxpress_enabled; #677)")
feature("DLV-05", M, "Shop delivery staff On duty / Off duty switch with live location", "Staging ON, production OFF (rule shopStaffDuty; #720, migration 0237)")
feature("DLV-06", M, "HDMS delivery management: allocation engine, delivery partners, admin section", "Built, flag hdms_enabled (#525)")
s = scenario("TS-DLV-01", M, "Choose and run a delivery partner", "Partner setup, approval, options list, booking, tracking, shop staff duty.")
case("TC-DLV-001", s, M, "DLV-01", "Admin adds a partner from a ready-made setup; a changed setup waits for a second admin's approval", "Positive", "P0", "Admin", "UI",
     "Two admins", "1. Admin → Delivery → Partner API setup → Add partner (Shiprocket)\n2. Save for approval\n3. Same admin tries to approve\n4. Second admin approves", "Server checks the setup and lists problems with their place; the same admin cannot approve; the second admin's approval makes a new live version.", "docs/delivery-partner-hub-2026-11/README.md §2")
case("TC-DLV-002", s, M, "DLV-01", "Test console: Sign in, Get price and Track run for real; booking and cancel are shown only", "Security", "P1", "Admin", "UI",
     "Partner with sandbox credentials", "1. Open the test console and run each call", "Read-only calls return live answers; Book / Cancel are displayed but never sent.", "docs/delivery-partner-hub-2026-11/README.md §2 step 4")
case("TC-DLV-003", s, M, "DLV-01", "Ready order shows one options list: shop rider on duty, GoKesari rider (pay-plan cost), each partner's live quote", "Positive", "P0", "Shop owner", "UI",
     "Flags on; one partner live; a shop staff on duty", "1. Mark an order Ready\n2. Read the Delivery options panel", "All options with price and availability in EN/HI/MR; choosing a courier shows the label and tracking page; choosing a rider shows the live map.", "docs/delivery-partner-hub-2026-11/README.md §1")
case("TC-DLV-004", s, M, "DLV-01", "Delivery options stay closed while a rider search already runs (broadcast included)", "Negative", "P0", "Shop owner", "UI/API",
     "Order made ready before the list was on; offer broadcast to riders", "1. Open the order card\n2. Try to book a partner by API", "Panel hidden; the server refuses a booking while the rider search is OFFERED / ASSIGNED / SEARCHING.", "PR #716")
case("TC-DLV-005", s, M, "DLV-01", "SANDBOX partners run only on test.gokesari.com and PRODUCTION partners only on gokesari.com", "Security", "P0", "Admin", "API",
     "", "1. Switch on a SANDBOX partner on production (and the reverse)", "Refused; the environment check holds.", "docs/delivery-partner-hub-2026-11/README.md §2 step 6")
case("TC-DLV-006", s, M, "DLV-02", "Shadowfax courier: rate (shipping + GST), marketplace order + PDF label, track by AWB, cancel; callback with ?token= accepted, wrong token refused", "Positive", "P1", "Admin, Shop owner", "UI/API",
     "SHADOWFAX_TEST setup live on staging", "1. Get a quote on a ready order\n2. Book\n3. Send a status callback with the right and a wrong token", "Quote includes GST; AWB and PDF label returned; status ids map to order states; right token 200, wrong token 401; secrets redacted in the webhook log.", "PR #766; docs/shadowfax-2026-12/TEST_REPORT.md")
case("TC-DLV-007", s, M, "DLV-03", "Shadowfax Hyperlocal is offered only when serviceable by map points and books shop → customer with a tracking URL", "Positive", "P1", "Shop owner", "UI/API",
     "SHADOWFAX_HL_TEST live", "1. Ready order 5-10 km\n2. Book Hyperlocal\n3. An unserviceable drop", "Quote shows delivery_cost (incl. GST) and drop ETA; booking keeps sfx_order_id and track_url; unserviceable = option not offered.", "PR #774; docs/shadowfax-2026-12/HYPERLOCAL.md")
case("TC-DLV-008", s, M, "DLV-04", "Pico Xpress choice books at once with a pickup code for the shop and a delivery code for the customer; order completes only with the delivery code", "Positive", "P0", "Shop owner, Customer", "UI/API",
     "Flag on; shop with GSTIN and map pin; GST on goods", "1. Choose 'gokesari.com delivery partner (Pico Xpress)'\n2. Send DP_ASSIGNED, PICKED, DELIVERED webhooks", "AWB assigned; shop gets the pickup code, customer the 6-digit delivery code; order moves ASSIGNED → PICKED_UP → DELIVERED; GoKesari rider search never starts; greyed out with a reason when a condition is missing.", "docs/pico-xpress-2026-11/README.md")
case("TC-DLV-009", s, M, "DLV-05", "Shop delivery person goes On duty at /delivery-staff/duty with location; owner sees 'On duty now: n of m'", "Positive", "P1", "Shop staff, Shop owner", "UI",
     "Rule shopStaffDuty on; staff mobile verified", "1. Staff signs in by SMS, On duty (allow location)\n2. Owner opens Delivery staff", "Pill shows On duty (EN/HI/MR); location sent about once a minute; owner sees 'On duty since hh:mm · location x min ago'.", "docs/shop-staff-duty-2026-11/README.md")
case("TC-DLV-010", s, M, "DLV-05", "Staff whose location is older than 15 minutes is taken off duty and ignored by allocation; owner can take off but not put on", "Negative", "P1", "Shop owner", "UI+DB",
     "Staff on duty, location stopped", "1. Wait past maxLocationAgeMinutes\n2. Mark an order ready (SHOP_RIDER allocation)\n3. Owner tries to put the person on duty", "Sweep sets Off duty (taken off duty: location stopped); allocation skips the person; the owner has no 'On duty' button.", "docs/shop-staff-duty-2026-11/README.md")
case("TC-DLV-011", s, M, "DLV-05", "Rule off: /delivery-staff/duty answers 404 and the owner's old On / Off duty buttons work as before", "Regression", "P1", "Shop staff, Shop owner", "UI",
     "Rule off (production)", "1. Open /delivery-staff/duty\n2. Owner uses Mark on duty", "404; the old buttons work.", "docs/shop-staff-duty-2026-11/README.md")
case("TC-DLV-012", s, M, "DLV-06", "HDMS admin section allocates a ready order to a delivery partner by the engine's ranking", "Positive", "P1", "Admin", "UI",
     "hdms_enabled on (staging)", "1. Admin → Delivery management\n2. Ready order allocation", "Allocation chosen by rules (distance, cost, reliability), shown with the reason; partners listed with status.", "PR #525; docs/hdms-2026-11/TEST_REPORT.md")

# ---------------------------------------------------------------- G. Riders
M = "Riders (Nov-Dec 2026)"
feature("RDR-01", M, "Rider App v2: job board with ₹ per job, online / offline, accept / pass, pay plans, SOS, insurance, slots, referral", "Live (#568, rules ON by default)")
feature("RDR-02", M, "Police verification and character certificate optional (admin can require again)", "Live on production (#763)")
feature("RDR-03", M, "Rider sign-up cut to 12 items in 2 steps; emergency contact after approval", "Live on production (#807 in #808)")
s = scenario("TS-RDR-01", M, "Rider signs up and works jobs", "12-item sign-up, optional documents, job board and pay.")
case("TC-RDR-001", s, M, "RDR-03", "Sign-up asks the 12 items in 2 steps; mobile filled from sign-in and locked; e-mail optional; no address lines", "Positive", "P0", "Rider", "UI",
     "New account signed in by SMS", "1. Open delivery partner sign-up", "Step 1: name, mobile (locked), date of birth, gender, city, PIN, vehicle type, vehicle number (not for bicycle), current location, consent; step 2: PAN and Aadhaar. No police verification step.", "docs/rider-signup-2026-12/README.md")
case("TC-RDR-002", s, M, "RDR-03", "Emergency contact is asked after approval, before the first Active / Ready", "Positive", "P1", "Rider", "UI",
     "Approved rider without emergency contact", "1. Try to go Active", "Asked for emergency contact name and mobile first; then Active works.", "docs/rider-signup-2026-12/README.md")
case("TC-RDR-003", s, M, "RDR-02", "With PAN + Aadhaar KYC only, the rider can go Active; police verification and character certificate show 'Not required'", "Positive", "P0", "Rider", "UI",
     "riderVerification defaults", "1. Complete KYC\n2. Open documents and go Active", "Active / Ready opens; both documents shown optional / Not required.", "PR #763")
case("TC-RDR-004", s, M, "RDR-02", "Admin turns requirePoliceVerification back on; the gate then needs the document", "Positive", "P1", "Admin, Rider", "UI",
     "", "1. Admin → Settings → riderVerification → require police verification\n2. Rider without it tries to go Active", "Refused until the document is approved.", "PR #763")
case("TC-RDR-005", s, M, "RDR-01", "Online rider sees available jobs with the locked ₹ pay; two riders accepting at once → exactly one wins", "Positive", "P0", "Rider", "UI/API",
     "Two online riders; open job", "1. Both open the job board\n2. Both accept the same job", "List shows each job's pay (quote locked); one accept succeeds, the other is told it is taken; offline riders see nothing.", "reports/TESTING_REPORT_RIDER_APP_V2_2026-11-25.md")
case("TC-RDR-006", s, M, "RDR-01", "Admin publishes a new pay plan only after a simulation and a note; existing locked quotes never change", "Positive", "P1", "Admin", "UI",
     "", "1. Edit the plan\n2. Publish without simulation\n3. Simulate, add note, publish", "Step 2 refused; step 3 publishes; new offers use the new pay; offers already quoted keep their amount.", "reports/TESTING_REPORT_RIDER_APP_V2_2026-11-25.md")
case("TC-RDR-007", s, M, "RDR-01", "Rider raises SOS; only one open SOS; admin acknowledges and closes (audited as closed)", "Positive", "P1", "Rider, Admin", "UI",
     "", "1. Raise SOS twice\n2. Admin acknowledges, then closes", "Second SOS refused while one is open; audit rider_sos.closed on close.", "reports/TESTING_REPORT_RIDER_APP_V2_2026-11-25.md (RV2-D3)")

# ---------------------------------------------------------------- H. Dealers & franchise
M = "Dealers & franchise (late Nov-Dec 2026)"
feature("DLR-01", M, "Dealer / super dealer promotion: Admin → Dealers → Promote, operator approvals, super dealer requests", "Live on production (#700 in #701, migration 0233)")
feature("DLR-02", M, "Super franchisee: extra 3% of team fees and 2% of team order commission, admin-managed teams", "Built, rule superFranchisee OFF (#670, migration 0226)")
feature("DLR-03", M, "Commission earnings report: dealer / super dealer / GoKesari split with GST and TDS for any period", "Live on production (#704 in #706)")
feature("DLR-04", M, "Franchise fee: pay in full or 25% advance + 3 / 6 monthly instalments", "Live on production (#728 in #733)")
feature("DLR-05", M, "Dealer weekly / monthly commission statements; copies and a CEO summary to ceo@gokesari.com", "Live on production (#755, #756, #773, #802)")
feature("DLR-06", M, "Dealer payouts use the dealer's verified bank account; PAN copied from the shop or added on /dealer", "Live on production (#793 in #796)")
feature("DLR-07", M, "Referral moves on / off switch and consent letters option (rule referralMoves)", "Live on production (#700)")
s = scenario("TS-DLR-01", M, "Promote, pay and report dealers", "Promotion, super franchisee, earnings, EMI, statements, payouts.")
case("TC-DLR-001", s, M, "DLR-01", "Admin searches a live shop's owner in Promote and makes him a dealer; a different admin / operator confirms", "Positive", "P0", "Admin, Operator", "UI",
     "Live shop; two staff", "1. Admin → Dealers → Promote, search by mobile\n2. Make dealer with a reason\n3. Same person tries to confirm\n4. Operator confirms", "Dealer row made from the shop (mobile, PAN, GSTIN, address, bank); the same person cannot confirm; after the second person a GKD code is issued.", "docs/dealer-promotion-2026-11/README.md")
case("TC-DLR-002", s, M, "DLR-01", "A dealer requests super dealer; one admin or operator (not the requester) approves", "Positive", "P1", "Dealer, Operator", "UI",
     "Approved dealer not in another super dealer's team", "1. /dealer → Request to become a super dealer\n2. Operator approves", "Request listed at the top of Promote; approval makes him super dealer at the rule's default rates (3% fees / 2% order commission).", "docs/dealer-promotion-2026-11/README.md")
case("TC-DLR-003", s, M, "DLR-07", "referralMoves.enabled = false: no new move request and no waiting one can be approved; reject / cancel still work", "Negative", "P1", "Admin", "UI",
     "A waiting move request", "1. Switch the rule off\n2. Try to request and to approve\n3. Reject the waiting one", "Request and approve refused; reject works.", "docs/dealer-promotion-2026-11/README.md")
case("TC-DLR-004", s, M, "DLR-02", "Super franchisee earns 3% of a team dealer's shop fee (before GST, after coupons) and nothing on a waived fee", "Positive", "P1", "Admin, Dealer", "UI+DB",
     "Rule superFranchisee on; team of two dealers", "1. A team dealer's shop pays ₹999 + GST\n2. Another registers with a waived fee", "SUPER_FEE ledger row of ₹29.97 for the first; nothing for the waived one; the franchisee's own commission unchanged.", "docs/super-franchisee/README.md")
case("TC-DLR-005", s, M, "DLR-02", "A dealer is in at most one team; moving him ends the old link; every change needs a reason (audited)", "Negative", "P1", "Admin", "UI",
     "Two super franchisees", "1. Add a dealer to team A\n2. Add him to team B without a reason, then with a reason", "No reason → refused; with a reason the link to A ends at that moment; audit super_franchisee.team_changed; operators see the card read-only.", "docs/super-franchisee/README.md")
case("TC-DLR-006", s, M, "DLR-03", "Earnings report for a financial-year quarter splits fees, dealer, super dealer, franchise owner and GoKesari, with GST and TDS; CSV matches the screen", "Positive", "P0", "Admin, Operator", "UI",
     "Dealers with fees and order commission in the period", "1. Admin → Dealers → Earnings report, Apr-Jun\n2. Download CSV", "Per dealer: fees incl. GST, order commission, dealer earned (incl. team), super dealer earned, franchise share, GoKesari earned = fees before GST + order commission − all commission; GST on fees; TDS; CSV totals equal the screen.", "PR #704")
case("TC-DLR-007", s, M, "DLR-04", "Franchise checkout offers Pay in full or 25% advance + 3 / 6 instalments with the same total; the advance activates the zones", "Positive", "P0", "Dealer", "UI",
     "EMI on in Admin → Franchise → Settings", "1. Pick a zone, choose advance + 6 instalments, pay the advance (sandbox)\n2. Open /franchise/my", "Same total as Pay in full; zones active after the advance; schedule with 'Pay instalment n'; commission payouts held until the last instalment (still earned).", "PR #728")
case("TC-DLR-008", s, M, "DLR-04", "A missed instalment past grace days follows the settings (reminders, then release after release days)", "Negative", "P1", "Dealer", "UI+DB",
     "Instalment overdue", "1. Move past grace days, then release days", "Reminders sent; after release days the zone is released as configured; audit recorded.", "PR #728")
case("TC-DLR-009", s, M, "DLR-05", "Monday weekly statement to every dealer (quiet weeks too), with a copy marked 'CEO copy' to ceo@gokesari.com; CEO summary weekly and monthly", "Positive", "P1", "Dealer, Admin", "UI+DB",
     "dealerReports defaults", "1. Run the weekly send (Mondays 05:00 IST)\n2. Run the monthly send on the 1st", "Each dealer gets the statement (Date | Shop name | Fee | Amount, totals, FY to date); ceo@gokesari.com gets each copy and the summary once per period; a failed copy never stops the dealer's own e-mail.", "docs/dealer-ceo-reports-2026-12/README.md; PR #755, #756, #802")
case("TC-DPAY-006", s, M, "DLR-06", "A dealer without PAN sees the held-commission banner on /dealer with the amount and an Add PAN link; gone once PAN and bank are on file", "Positive", "P1", "Dealer", "UI",
     "Local tier", "1. Open /dealer without PAN\n2. Add PAN and a verified bank", "Banner with amount and link; gone after.", "tests/qa/local/dealer-commission-2026-11.spec.ts")
case("TC-DPAY-007", s, M, "DLR-06", "Earnings wait on hold until the agreement is accepted; 'Paid' is refused without a verified bank; then paid", "Negative", "P0", "Admin, Dealer", "UI",
     "Local tier", "1. Try to mark Paid without agreement / bank\n2. Accept, verify bank, pay", "Refused until both; then paid.", "tests/qa/local/dealer-commission-2026-11.spec.ts")
case("TC-DLR-010", s, M, "DLR-06", "Dealer payouts go to the bank account verified on his live shop (else My Profile); no second bank form", "Positive", "P0", "Dealer, Accountant", "UI+DB",
     "Approved dealer with a verified shop payout account", "1. Open /dealer\n2. Close the month and run payouts", "/dealer shows where commission is paid; payout uses that account; replacing it moves payouts once the new one is verified.", "PR #793")

# ---------------------------------------------------------------- I. Shop software integrations
M = "Shop software integrations"
feature("INT-01", M, "Shop software import phase 1: private purchase cost, automatic MRP / own price, new items, Busy and Marg", "Live on production (#725 in #732, migration 0238)")
feature("INT-02", M, "Purchase prices shown to support only with the shop owner's approval on a ticket", "Live on production (#760 in #762)")
feature("INT-03", M, "Tally screen: download the GoKesari Connector and install command", "Live on production (#758 in #761)")
feature("INT-04", M, "Shoper 9 (Tally retail POS): sync items and stock by file", "Live on production (#759 in #761)")
feature("INT-05", M, "eVitalRx connector for pharmacies (item sync)", "Live on production (#729/#731 in #739)")
s = scenario("TS-INT-01", M, "Import from the shop's own software", "Cost kept private, price rules, connectors and files.")
case("TC-INT-001", s, M, "INT-01", "Import keeps the purchase cost private; MRP and own price are copied; one price below MRP becomes the shop's price; never above MRP", "Positive", "P0", "Shop owner, Customer", "UI",
     "Tally / Excel file with cost, MRP and selling price", "1. Import the file\n2. Customer opens the product", "Cost stored in the shop's private books only (never on any customer page or API); prices follow the rules; a price above MRP is refused.", "PR #725")
case("TC-INT-002", s, M, "INT-02", "Staff see purchase prices only with a ticket the owner allowed (within 7 days, ticket open)", "Security", "P0", "Shop owner, Support", "UI",
     "Open support ticket TKT-…", "1. Support adds ?ticket=… before approval\n2. Owner: Allow for this ticket\n3. Support retries\n4. Owner: Stop", "1 refused with the reason; 3 shows the prices (audit integration.cost_viewed); 4 hides them again; ?showCost=1 no longer works.", "PR #760")
case("TC-INT-003", s, M, "INT-03", "Tally integration step 3 offers the Connector download and step 4 the exact install command with the new token", "Positive", "P2", "Shop owner", "UI",
     "", "1. Shop settings → Integrations → TallyPrime", "Download link (zip from the tally-connector release); 'More info → Run anyway' hint; install.cmd <site> <token> shown; no user ID / password needed.", "PR #758")
case("TC-INT-004", s, M, "INT-04", "Shoper 9 '|'-separated export maps Stock No, Item Description, Closing Qty, RSP, MRP, Cost Price, HSN, Tax % after the shop confirms the mapping", "Positive", "P2", "Shop owner", "UI",
     "Shoper 9 export file", "1. Choose Shoper 9, upload\n2. Confirm the mapping", "Columns guessed; mapping remembered; items and stock synced.", "PR #759")
case("TC-INT-005", s, M, "INT-05", "eVitalRx connector syncs a pharmacy's items", "Positive", "P2", "Shop owner", "UI",
     "Pharmacy with eVitalRx credentials", "1. Connect eVitalRx\n2. Run a sync", "Items imported with prices and stock; errors listed per item.", "docs/shop-software-integration-2026-11/EVITAL.md")

# ---------------------------------------------------------------- J. Platform, flows v3 and finance
M = "Platform, flows v3 & finance (Nov-Dec 2026)"
feature("PLAT-01", M, "Phones: header 'Deliver to' on its own row; screens no longer run off the side (320-430 px)", "Live on production (#790 in #791)")
feature("PLAT-02", M, "Next.js 16.4.5 patch release", "Live on production (#792 in #794)")
feature("FLOW-01", M, "Flows v3 wave 1: F1 sign-up, F14 shop wallet, F17 support routing (flags flow_f1/f14/f17)", "Staging ON, production OFF (#648)")
feature("FLOW-02", M, "Flows v3 wave 2: ordering, timeouts, cancellations, returns, products (flow_f2/f3/f13/f16/f19/f20)", "Staging ON, production per flag (#650)")
feature("FLOW-03", M, "Flows v3 wave 3: shop onboarding, licence register, subscription from go-live (flow_f4/f5/f6)", "Staging ON, production OFF (#652)")
feature("FLOW-04", M, "Flows v3 wave 4: franchise, zone hold, team, renewal, commission, clawback, GST (flow_f7…f22)", "Staging ON, production OFF (#655)")
feature("FLOW-05", M, "Flows v3 wave 5: riders, societies, account recovery and closure (flow_f11/f15/f18)", "Staging ON, production OFF (#653)")
feature("FIN-26", M, "Tax register: Accountant proposes, CA approves tax settings", "Built (#523)")
feature("FIN-27", M, "Seller agreements: personalised OTP-signed Seller SLA + medical agreement (EN/MR/HI) printed with the shop's own fee", "Live (#600, #630, #641)")
s = scenario("TS-PLAT-01", M, "Platform checks and flag-gated flows", "Phone layout, build smoke, flows v3 waves, tax register, agreements.")
case("TC-PLAT-001", s, M, "PLAT-01", "At 320, 390 and 430 px no page scrolls sideways and the header's 'Deliver to' does not sit under the search icon", "Usability", "P1", "Guest, Customer, Shop owner", "UI",
     "Phones or browser at those widths; long names", "1. Open home, Nearby shops, product, cart, registration steps, admin tables", "No horizontal scroll; 'Deliver to' on its own row; product names wrap on two lines; 'Remove' stays inside the card; Marathi at 360 px fits.", "PR #790")
case("TC-PLAT-002", s, M, "PLAT-02", "Smoke after the Next.js 16.4.5 upgrade: home, search, shop, cart, Seller Central and admin load without 500 or hydration errors", "Regression", "P0", "All", "UI",
     "", "1. Open the main pages per role", "Every page loads; no console hydration error; /sw.js VERSION = the deployed commit.", "PR #792")
case("TC-FLOW-001", s, M, "FLOW-01", "flow_f17: a support ticket is routed by category and district to the configured user and the dealer is copied", "Positive", "P1", "Customer, Support", "UI+DB",
     "flow_f17 on; routing rule for the category", "1. Customer raises a ticket in that category and area", "Ticket assigned to the rule's user; cc_dealer_user_id set when the shop has a dealer; source / source_ref unique.", "docs/flows-v3/wave1.md")
case("TC-FLOW-002", s, M, "FLOW-02", "flow_f19: an uncollected pickup order times out per the rule and the customer is told", "Positive", "P1", "Customer, Shop owner", "UI+DB",
     "flow_f19 on; pickup order Ready", "1. Let the pickup window pass", "Order follows the uncollected-pickup rule (reminder, then cancel / refund as configured); both parties notified.", "docs/flows-v3/wave2.md")
case("TC-FLOW-003", s, M, "FLOW-03", "flow_f6: the 1-year registration subscription starts from go-live, not from payment", "Positive", "P1", "Shop owner", "UI+DB",
     "flow_f6 on; fee paid days before go-live", "1. Shop goes live", "membership valid until = go-live + 1 year.", "docs/flows-v3/wave3.md")
case("TC-FLOW-004", s, M, "FLOW-04", "Zone hold: a paid franchise zone is held for 15 minutes while the dealer pays, then released", "Positive", "P0", "Dealer", "UI",
     "Paid franchise; two dealers", "1. Dealer A selects a zone\n2. Dealer B opens the same zone\n3. A does not pay for 15 min", "B sees the zone held; after 15 minutes it is free again; a payment after release does not take it.", "docs/flows-v3/wave4.md; owner rule 27-Nov-2026")
case("TC-FLOW-005", s, M, "FLOW-05", "Account closure: user asks to close the account; open orders / wallet balance are handled first; the account cannot sign in afterwards", "Positive", "P1", "Customer", "UI",
     "flow_f18 on", "1. Profile → close account with an open order\n2. Close after the order ends", "Step 1 refused with what is open; step 2 closes the account; sign-in refused; records kept as the law requires.", "docs/flows-v3/wave5.md")
case("TC-FIN-040", s, M, "FIN-26", "Accountant proposes a tax setting; it applies only after the CA approves", "Positive", "P1", "Accountant, CA", "UI",
     "Staff roles on", "1. Accountant proposes a change\n2. CA approves", "Pending until approved; applied after; both steps audited; the Accountant cannot approve his own proposal.", "PR #523")
case("TC-FIN-041", s, M, "FIN-27", "Seller SLA is personalised with the shop name, licences and the shop's own registration fee, in EN / MR / HI, and the signed copy is in the welcome e-mail", "Positive", "P0", "Shop owner", "UI",
     "New shop", "1. Open the agreement in each language\n2. Sign and go live", "Shop name, licences and fee printed correctly in each language; PDF generated on the server; one welcome e-mail carries the signed PDFs.", "PR #600, #630, #641, #621")

# ---------------------------------------------------------------- E2E journeys
E2E += [
    {"id": "SC-65", "title": "New shop on the v3 flow with a free-trial coupon → agreements by tick box → skip products → live", "features": "ONB3-01, REG3-01", "priority": "P0",
     "journey": "1. Admin creates a 30-day trial coupon\n2. Owner registers: referral, GST/PAN, agreements (one tick, no SMS), fee step with the coupon\n3. Shop type, licences (FSSAI to follow), address\n4. Shop goes live; choose 'Skip product upload for now'\n5. Read the welcome e-mail",
     "expected": "Nothing to pay; TRIAL period of 30 days from go-live; shop live with the skip notice; one welcome e-mail with banners and signed agreements.", "preconditions": "test.gokesari.com; sandbox payments", "origin": f"Added {DATE}"},
    {"id": "SC-66", "title": "Pickup-only shop: order for tomorrow, pay cash at the shop, shop works it on the order board", "features": "PICK-01, SOB-01", "priority": "P0",
     "journey": "1. Customer adds items from a pickup-only shop\n2. Picks 'Tomorrow, around 10 AM' and 'Pay cash at the shop'\n3. Shop owner sees it under New, accepts → Scheduled\n4. Next day it moves to Preparing → Ready\n5. Customer collects; shop marks it delivered",
     "expected": "Order placed as pickup with cash; board tabs follow each step; Completed at the end; no delivery fee.", "preconditions": "shop_order_board_enabled on", "origin": f"Added {DATE}"},
    {"id": "SC-67", "title": "Delivery order inside the shop's delivery hours → options list → shop staff on duty delivers", "features": "CHK-04, DHUB-01, DUTY-01", "priority": "P1",
     "journey": "1. Shop sets delivery 9 AM-9 PM\n2. Staff goes On duty with location\n3. Customer orders for delivery at 11 AM\n4. Shop marks Ready, picks 'Shop rider' from the options list\n5. Rider delivers with the OTP",
     "expected": "Order accepted inside hours; options list shows the on-duty staff with price 0 and partners' quotes; order delivered; an order at 10 PM is refused for delivery.", "preconditions": "delivery_options_compare_enabled, hdms_enabled, shopStaffDuty on (staging)", "origin": f"Added {DATE}"},
    {"id": "SC-68", "title": "Shop owner → dealer → super dealer → earnings report and weekly statement with CEO copy", "features": "DLR-01, DSTM-01", "priority": "P1",
     "journey": "1. Admin promotes a live shop's owner to dealer; operator confirms\n2. Dealer registers two shops with his code; they pay\n3. Dealer requests super dealer; another operator approves\n4. Admin runs the earnings report for this month\n5. Run the Monday statement job",
     "expected": "Dealer and super dealer earnings appear in the report with GST and TDS; dealer gets the weekly statement; ceo@gokesari.com gets the CEO copy and summary.", "preconditions": "test.gokesari.com", "origin": f"Added {DATE}"},
]

# ---------------------------------------------------------------- keep only what staging's register of 07-Dec (#809,
# cases-added-2026-12-07.json: LGN, REG3, PICK, PRD, GROC, MII, SOB-001…003, DHUB, DUTY, SFX, RDR9, DSTM, FEMI, SSI,
# SWI, ADM10, UXA, RELAX) does not already cover.
DROP = {
    "TC-AUTH2-001", "TC-AUTH2-002", "TC-AUTH2-004", "TC-AUTH2-008",
    "TC-ONB3-008", "TC-ONB3-009", "TC-ONB3-010", "TC-ONB3-012", "TC-ONB3-013", "TC-ONB3-014", "TC-ONB3-015",
    "TC-CHK-002", "TC-CHK-003", "TC-CHK-004",
    "TC-SOB-001", "TC-SOB-002", "TC-SOB-003", "TC-MII-001", "TC-MII-002", "TC-MII-003",
    "TC-RDR-003", "TC-RDR-004", "TC-PLAT-001",
    "TC-DLR-006", "TC-DLR-007", "TC-DLR-008", "TC-DLR-009", "TC-DLR-010",
}
DROP |= {c["id"] for c in CASES if c["id"].startswith(("TC-PROD-", "TC-DLV-", "TC-INT-"))}
CASES[:] = [c for c in CASES if c["id"] not in DROP]
for s in SCENARIOS:
    s["caseIds"] = [i for i in s["caseIds"] if i not in DROP]
SCENARIOS[:] = [s for s in SCENARIOS if s["caseIds"]]
used = {f.strip() for c in CASES for f in c["features"].split(",")} | {f.strip() for j in E2E for f in j["features"].split(",")}
FEATURES[:] = [f for f in FEATURES if f["id"] in used]

out = {"date": DATE, "note": f"Gaps left after the 07-Dec register (#809): features released between 27-Nov and {DATE} (PRs #631-#818) without cases there, plus catalog rows for checks already in tests/qa (TC-SUND, TC-RECONSENT, TC-IDV, TC-GCART, TC-PCOMP, TC-MII, TC-SOB, TC-DPAY-006/007). Written from the feature READMEs and PR descriptions on origin/main {DATE}.",
       "features": FEATURES, "scenarios": SCENARIOS, "cases": CASES, "e2e": E2E, "overrides": []}
json.dump(out, open(f"docs/testing/manual/cases-added-{DATE}.json", "w", encoding="utf-8"), indent=1, ensure_ascii=False)
ids = [c["id"] for c in CASES]
assert len(ids) == len(set(ids)), "duplicate case IDs"
print(len(FEATURES), "features,", len(SCENARIOS), "scenarios,", len(CASES), "cases,", len(E2E), "journeys")
