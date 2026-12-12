/**
 * Cases and journeys added to the plan on 08-Dec-2026 for features released 27-Nov … 08-Dec-2026 that the
 * 07-Dec register (#809) did not cover (docs/testing/manual/cases-added-2026-12-08.json). They are in the manual
 * workbook for the testing team; each is declared here as manual until it is automated. Replace a manual() line
 * with a real check (skill gokesari-qa-write-test) when you automate it. TC-PLAT-002 is automated in
 * tests/qa/guest/features-2026-12-08.spec.ts.
 */
import { manual } from "../lib/record";

// Sign-in & two-factor (Nov-Dec 2026)
manual("TC-AUTH2-003", "Code step offers 'No SMS after a minute? Use your email instead' and switches to the e-mail code", "added 08-Dec-2026 for manual testing; not automated yet");
manual("TC-AUTH2-005", "A mobile-only account verifies its e-mail by link: single use, 15 minutes, newest link only", "added 08-Dec-2026 for manual testing; not automated yet");
manual("TC-AUTH2-006", "An e-mail already used by another account cannot be added", "added 08-Dec-2026 for manual testing; not automated yet");
manual("TC-AUTH2-007", "Changing the profile mobile needs the SMS code to the new number; changing a verified number also needs the old factor", "added 08-Dec-2026 for manual testing; not automated yet");
manual("TC-AUTH2-009", "When the e-mail quota is used up, sign-in says so plainly (503), not 'Something went wrong'", "added 08-Dec-2026 for manual testing; not automated yet");

// Shop onboarding v3, fees & agreements
manual("TC-ONB3-001", "Registration v3 runs referral → identity (GST/PAN) → agreements → fee → shop type → licences → address, and the shop address becomes the default delivery address", "added 08-Dec-2026 for manual testing; not automated yet");
manual("TC-ONB3-002", "Referral code is fixed once entered: changing or removing it is refused; the pay step shows it read-only", "added 08-Dec-2026 for manual testing; not automated yet");
manual("TC-ONB3-003", "Flat registration fee ₹999 + GST is quoted on the fee step when turnover slabs are off", "added 08-Dec-2026 for manual testing; not automated yet");
manual("TC-ONB3-004", "Owner chooses 'I will pay later'; the referring dealer is told and can approve; the shop goes live owing the fee", "added 08-Dec-2026 for manual testing; not automated yet");
manual("TC-ONB3-005", "Rejected pay-later request: owner is told the reason and returns to the fee step with later steps kept", "added 08-Dec-2026 for manual testing; not automated yet");
manual("TC-ONB3-006", "Fee is recovered from the next payout: whole fee when the payout is larger, all of it when smaller; statement lists each deduction", "added 08-Dec-2026 for manual testing; not automated yet");
manual("TC-ONB3-007", "Weekly pay-later reminders (09.00 IST, EN + MR) with a Pay now link", "added 08-Dec-2026 for manual testing; not automated yet");
manual("TC-ONB3-011", "Admin → Unpaid & expiring registrations → Ask fee for a live shop that never paid", "added 08-Dec-2026 for manual testing; not automated yet");
manual("TC-RECONSENT-004", "With the flag on, a published 'must accept' Terms version blocks every page until accepted; a minor edit asks nobody", "added 08-Dec-2026 for manual testing; not automated yet");
manual("TC-ONB3-016", "A shop with two GSTINs invoices each order from the GSTIN of the delivery state", "added 08-Dec-2026 for manual testing; not automated yet");

// Checkout, pickup & delivery hours (Dec 2026)
manual("TC-CHK-001", "COD with no address is refused unless 'I will pick up the order from the shop' is ticked", "added 08-Dec-2026 for manual testing; not automated yet");
manual("TC-CHK-005", "Shop owner sets 'Deliver only at set times'; checkout refuses a delivery order outside those hours and suggests pickup", "added 08-Dec-2026 for manual testing; not automated yet");
manual("TC-CHK-006", "Shops without delivery hours deliver whenever open (no change)", "added 08-Dec-2026 for manual testing; not automated yet");

// Shop order board
manual("TC-SOB-004", "A new paid order appears under New; the one next-step button moves it New → Preparing → Ready", "added 08-Dec-2026 for manual testing; not automated yet");
manual("TC-SOB-005", "An accepted order for a slot more than 2 hours away sits in Scheduled and moves by itself 2 hours before", "added 08-Dec-2026 for manual testing; not automated yet");
manual("TC-SOB-006", "Card shows customer first name, area, phone with Call customer while open; no phone after delivered or cancelled", "added 08-Dec-2026 for manual testing; not automated yet");

// Riders (Nov-Dec 2026)
manual("TC-RDR-001", "Sign-up asks the 12 items in 2 steps; mobile filled from sign-in and locked; e-mail optional; no address lines", "added 08-Dec-2026 for manual testing; not automated yet");
manual("TC-RDR-002", "Emergency contact is asked after approval, before the first Active / Ready", "added 08-Dec-2026 for manual testing; not automated yet");
manual("TC-RDR-005", "Online rider sees available jobs with the locked ₹ pay; two riders accepting at once → exactly one wins", "added 08-Dec-2026 for manual testing; not automated yet");
manual("TC-RDR-006", "Admin publishes a new pay plan only after a simulation and a note; existing locked quotes never change", "added 08-Dec-2026 for manual testing; not automated yet");
manual("TC-RDR-007", "Rider raises SOS; only one open SOS; admin acknowledges and closes (audited as closed)", "added 08-Dec-2026 for manual testing; not automated yet");

// Dealers & franchise (late Nov-Dec 2026)
manual("TC-DLR-001", "Admin searches a live shop's owner in Promote and makes him a dealer; a different admin / operator confirms", "added 08-Dec-2026 for manual testing; not automated yet");
manual("TC-DLR-002", "A dealer requests super dealer; one admin or operator (not the requester) approves", "added 08-Dec-2026 for manual testing; not automated yet");
manual("TC-DLR-003", "referralMoves.enabled = false: no new move request and no waiting one can be approved; reject / cancel still work", "added 08-Dec-2026 for manual testing; not automated yet");
manual("TC-DLR-004", "Super franchisee earns 3% of a team dealer's shop fee (before GST, after coupons) and nothing on a waived fee", "added 08-Dec-2026 for manual testing; not automated yet");
manual("TC-DLR-005", "A dealer is in at most one team; moving him ends the old link; every change needs a reason (audited)", "added 08-Dec-2026 for manual testing; not automated yet");

// Platform, flows v3 & finance (Nov-Dec 2026)
manual("TC-FLOW-001", "flow_f17: a support ticket is routed by category and district to the configured user and the dealer is copied", "added 08-Dec-2026 for manual testing; not automated yet");
manual("TC-FLOW-002", "flow_f19: an uncollected pickup order times out per the rule and the customer is told", "added 08-Dec-2026 for manual testing; not automated yet");
manual("TC-FLOW-003", "flow_f6: the 1-year registration subscription starts from go-live, not from payment", "added 08-Dec-2026 for manual testing; not automated yet");
manual("TC-FLOW-004", "Zone hold: a paid franchise zone is held for 15 minutes while the dealer pays, then released", "added 08-Dec-2026 for manual testing; not automated yet");
manual("TC-FLOW-005", "Account closure: user asks to close the account; open orders / wallet balance are handled first; the account cannot sign in afterwards", "added 08-Dec-2026 for manual testing; not automated yet");
manual("TC-FIN-040", "Accountant proposes a tax setting; it applies only after the CA approves", "added 08-Dec-2026 for manual testing; not automated yet");
manual("TC-FIN-041", "Seller SLA is personalised with the shop name, licences and the shop's own registration fee, in EN / MR / HI, and the signed copy is in the welcome e-mail", "added 08-Dec-2026 for manual testing; not automated yet");

// Journeys
manual("SC-65", "New shop on the v3 flow with a free-trial coupon → agreements by tick box → skip products → live", "journey added 08-Dec-2026 for manual testing; not automated yet");
manual("SC-66", "Pickup-only shop: order for tomorrow, pay cash at the shop, shop works it on the order board", "journey added 08-Dec-2026 for manual testing; not automated yet");
manual("SC-67", "Delivery order inside the shop's delivery hours → options list → shop staff on duty delivers", "journey added 08-Dec-2026 for manual testing; not automated yet");
manual("SC-68", "Shop owner → dealer → super dealer → earnings report and weekly statement with CEO copy", "journey added 08-Dec-2026 for manual testing; not automated yet");
