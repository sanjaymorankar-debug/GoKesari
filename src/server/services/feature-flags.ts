/**
 * Feature flags (docs/dealer-programme, step 1): the admin switches for the
 * dealer programme.
 *
 *   dealer_programme_enabled                dealers, codes, leads, commission (per district)
 *   gov_verification_auto_approval_enabled  instant shop approval on GST/PAN + payment
 *   dealer_rating_bonus_enabled             rating-linked commission bonus
 *   paid_support_services_enabled           the paid Support Services page
 *
 * Stored in `feature_flags` (seeded OFF by migration 0102). Reads are cached
 * for CACHE_MS per process, like `platform_settings` (settings.ts): a change
 * made through `setFeatureFlag` clears this process's cache, so it takes effect
 * on its next request; other processes see it within CACHE_MS. With every
 * flag off the site behaves exactly as before: new routes answer "not
 * available" (`requireFeature`) and no existing path changes.
 *
 * A flag can be limited to districts (geo_areas codes): `districtCodes` NULL
 * means every district. `isFeatureEnabled(key, { districtCode })` is true only
 * when the flag is on and covers that district; without a district it asks
 * "is it on anywhere".
 *
 * Only an ADMIN may change a flag (checked here, not only in the route), a
 * reason is required, and every change is written to `feature_flag_changes`
 * and the audit log.
 */
import { stateCodeOfArea } from "@/lib/indian-states";
import { desc, eq, sql } from "drizzle-orm";

import { AppError, forbidden, validationFailed } from "@/lib/errors";
import { db } from "@/server/db";
import {
  FEATURE_FLAG_KEYS,
  featureFlagChanges,
  featureFlags,
  shops,
  type FeatureFlagKey,
  type UserRole,
} from "@/server/db/schema";
import { AUDIT_ACTIONS, recordAudit } from "./audit";
import { districtCodeForPincode, listDistricts, listStates } from "./geo-areas";

/**
 * Flags no longer switched from Admin → Feature flags (owner brief 08-Nov-2026: one shop
 * registration flow). The wizard is the only way to register a shop and instant approval
 * always applies; the keys stay in the schema so old rows and the change log still read.
 */
export const RETIRED_FEATURE_FLAGS: readonly FeatureFlagKey[] = ["shop_onboarding_wizard_enabled", "gov_verification_auto_approval_enabled"];

export const FEATURE_FLAG_LABELS: Record<FeatureFlagKey, string> = {
  dealer_programme_enabled: "Dealer programme",
  gov_verification_auto_approval_enabled: "Instant approval on GST/PAN verification + payment",
  dealer_rating_bonus_enabled: "Dealer rating bonus",
  paid_support_services_enabled: "Paid support services",
  shop_onboarding_wizard_enabled: "Shop onboarding wizard",
  rider_bank_account_enabled: "Rider bank account",
  rider_withdrawal_enabled: "Rider withdrawals to bank",
  rider_monthly_payout_enabled: "Rider monthly payout (5th)",
  billing_v2: "Billing v2: tax engine and money flow",
  tcs_engine: "GST TCS (s.52) engine and GSTR-8",
  tds_engine: "Income-tax TDS (s.393) engine",
  delivery_9_5: "GST on delivery fees under s.9(5)",
  gsp_live: "Live GST portal connection (GSP)",
  einvoice: "E-invoicing (IRN) through the GSP",
  ewaybill: "E-way bills through the GSP",
  tally_connector: "TallyPrime connector",
  zoho_connector: "Zoho Books connector",
  odoo_connector: "Odoo connector",
  evital_connector: "eVitalRx connector (pharmacies)",
  petpooja_connector: "Petpooja POS connector (restaurants)",
  ondc_mode: "ONDC seller-side mode",
  society_rider_join_requests_enabled: "Riders ask to join a society",
  shop_logo_upload_enabled: "Shop logo upload (shop owners)",
  shop_welcome_kit_admin_send_enabled: "Send welcome kit to existing shops",
  smart_list_scan_enabled: "Scan my shopping list (photo → wishlist → compare shops)",
  shop_photo_listing_enabled: "Add product by photo + voice (shop owners)",
  whatsapp_shop_orders_enabled: "New orders on the shop owner's WhatsApp",
  voice_price_assistant_enabled: "Change prices and offers by voice (shop owners)",
  rbac_v2_staff_roles: "Staff roles: CA, Accountant, Support and Operations boards",
  rbac_v2_four_eye_admin: "Two-admin approval for user, role, suspension and flag changes",
  rbac_v2_accounting: "Accounting: journal entries, period close, rate proposals",
  tax_register: "Tax register: Accountant proposes, CA approves tax settings",
  payout_deductions: "TDS / TCS withheld on every payout (riders, referrals, services)",
  auto_journals: "GoKesari's books: paid payouts queue journal postings for the Accountant",
  rbac_v2_support: "Support desk: manager queue and Support Users",
  rbac_v2_shop_change_requests: "Support-proposed shop changes approved by the shop owner",
  rbac_v2_operations: "Operations: tasks, zones, onboarding reports",
  dealer_platform_four_eye: "Dealer schemes: second approver for publishing, scheme changes and refunds",
  shop_staff_roles_enabled: "Shop staff roles and permissions",
  whatsapp_customer_enabled: "Customer updates and shopping on WhatsApp",
  brand_barcode_favourites_enabled: "Customers: brand search, barcode search and favourites",
  onboarding_referral_by_pin_enabled: "Shop registration: find a referral code by PIN code",
  onboarding_assisted_mode_enabled: "Shop registration: dealer / operator fills in the wizard for the owner",
  onboarding_scan_first_enabled: "Shop registration: open the document scan first on phones",
  policy_reconsent_enabled: "Ask signed-in users to accept a new policy version",
  guest_cart_enabled: "Guests can fill a cart; sign-in only at Place order",
  hdms_enabled: "Delivery management: allocation engine and delivery partners (Shadowfax, Pidge, Porter, Borzo)",
  guest_checkout_enabled: "Guest checkout: order with a one-time code, track without signing in",
  account_self_deletion_enabled: "Self-service account deletion from My Profile",
  payment_settlement_states: "Online payments: reconciled and chargeback states",
  local_price_comparison_enabled: "Price comparison between local shops",
  sms_otp_signin_customers_enabled: "Customers: email + SMS code at sign-in",
  sms_otp_signin_shop_owners_enabled: "Shop owners: email + SMS code at sign-in",
  identity_verification_customers_enabled: "Customers: verify identity before first checkout",
  identity_verification_shop_owners_enabled: "Shop owners: verify identity before going live / accepting orders",
  seller_undertaking_gate_enabled: "Shop owners must accept the fresh-goods undertaking",
  seller_agreements_enabled: "Shop owners sign the personalised Seller SLA (OTP e-signature)",
  flow_f2: "Flows v3 F2: no referral code before the first order, explicit Online / COD choice",
  flow_f20: "Flows v3 F20: offer to cancel the rest of a multi-shop order when one shop declines",
  flow_f3: "Flows v3 F3: mark packed straight from accepted, 2% commission when no rate is set",
  flow_f19: "Flows v3 F19: 10-minute shop acceptance, rider search timings, no-rider and pickup no-show handling",
  flow_f16: "Flows v3 F16: cancel until packing, shop-agreed cancel after packing, return rules, failed-delivery refund",
  flow_f13: "Flows v3 F13: category adds items at stock 100, duplicate choice, own product types, product-upload e-mail",
  onboarding_v2: "Onboarding v2: sign-in at checkout, shop / franchise / team onboarding",
  dual_auth: "Dual authentication: verified mobile AND e-mail for every account",
  flow_f1: "Flows v3 F1: rider verification gate, sign-up Terms record, referral link to sign-up",
  flow_f14: "Flows v3 F14: shop wallet created with the shop, wallet ledger download",
  flow_f17: "Flows v3 F17: support auto-assign, area dealer, system tickets, working-hours SLA, recovery form",
  flow_f4: "Flows v3 F4: WhatsApp + payment QR at registration, agreement e-mailed on acceptance",
  flow_f5: "Flows v3 F5: licences given at registration count in the shop's register, promises marked given",
  flow_f6: "Flows v3 F6: first subscription year from go-live, expiry reminders and online renewal on",
  flow_f11: "Flows v3 F11: rider photo, rider mobile and e-mail from the verified account",
  flow_f15: "Flows v3 F15: society authorised person, proof document, gate hours, rider suspension",
  flow_f18: "Flows v3 F18: recovery of a lost mobile or e-mail, code to a new mobile, closure codes to both",
  flow_f7: "Flows v3 F7: a live shop for every paid franchise booking; renewal without PAN for onboarding v2 franchisees",
  flow_f8: "Flows v3 F8: downgrading a team lead moves his agents instead of refusing",
  flow_f9: "Flows v3 F9: recurring on the franchisee's own shops in any area; the zone's first franchise keeps the other shops",
  flow_f10: "Flows v3 F10: commission after a franchise lapses stops 3 years after its first start",
  flow_f12: "Flows v3 F12: every account's customer and shop referral codes made when its codes are listed",
  flow_f21: "Flows v3 F21: one zone hold per dealer, released after 15 minutes, lost slot refunded automatically",
  flow_f22: "Flows v3 F22: commission payable 3 days after it is earned; GST and invoice for GST-registered dealers",
  delivery_partner_picoxpress_enabled: "Pico Xpress: gokesari.com delivery partner (booking, tracking, cancel)",
  delivery_options_compare_enabled: "Delivery options: compare own riders, shop riders and every delivery partner by price",
  shop_order_board_enabled: "Shop order board: stage tabs, order cards with OTP and rider, one next-step button",
  grocery_sections_enabled: "Grocery & Supermarket sections: /grocery storefront and section bar on shop pages",
  pico_live_location_enabled: "Pico Xpress live rider location webhook (paid add-on)",
  shop_fee_pay_later_enabled: "Shop registration fee: Pay later (admin approval, recovered from payouts)",
  shop_order_choice_enabled: "Shop page: slim header; cart: Now (within 1 hour) or Schedule (shop delivers / pick up) with a time",
  service_booking_enabled: "Service and consultant shops: Book an appointment on the shop page; set-up prompt for their owners",
  close_old_orders_enabled: "Old orders (over 1 day): customer and shop may mark them Completed (no money moves) or Rejected (normal refund)",
};

export const FEATURE_FLAG_HINTS: Record<FeatureFlagKey, string> = {
  dealer_programme_enabled:
    "Dealer applications, dealer and salesperson codes, leads, dealer-assisted registration and dealer commission. Limit it to the pilot districts.",
  gov_verification_auto_approval_enabled:
    "A shop is approved without an admin step when its GSTIN or PAN is verified with the government source, the name matches and the gateway confirms the registration fee. Otherwise it waits for admin approval as today.",
  dealer_rating_bonus_enabled:
    "Each 0.5 of a dealer's rating above 5.0 adds 0.5% to their commission, from the next accrual. Off: every dealer earns the base rate.",
  paid_support_services_enabled:
    "The Support Services page for shop owners: general support, product upload and price update, with the charges set by an admin.",
  shop_onboarding_wizard_enabled:
    "Add my shop opens the step-by-step wizard (owner brief 08-Nov-2026: verify GST or PAN with the referral code → owner name if the record has none → confirm address → map pin → shop name → pay → live → Add Products). Nothing goes on until the GSTIN or PAN is verified; a verified shop goes live right after payment in every district. Off: the long form for everyone, and the wizard's steps are refused; only an admin can open the wizard, at /shop/register?wizard=1, for testing.",
  rider_bank_account_enabled:
    "Delivery partners add and verify their bank account under My wallet (the same personal account customers use for refunds). Changing or removing a verified account needs an emailed code.",
  rider_withdrawal_enabled:
    "Delivery partners withdraw unpaid earnings to their verified bank account, with an emailed code each time; limits, fee and TDS from rule riderPayouts. Needs the rider bank account flag.",
  rider_monthly_payout_enabled:
    "On the 5th at 09:00 IST every eligible delivery partner (approved, verified bank account, above the minimum) is paid what is still unpaid for the previous month. Weekly payouts carry on as before.",
  billing_v2:
    "Each delivered order records how the customer paid, how it reached them and who received the money (rule billing), with the TCS / TDS / delivery-GST decision for that day (docs/billing). Off: nothing is recorded and billing works as before.",
  tcs_engine:
    "GST TCS under s.52 worked out from the money-flow record (net of returns), the per-shop TCS ledger and GSTR-8. Needs billing_v2. Off: payouts keep today's TCS lines.",
  tds_engine:
    "Income-tax TDS under s.393(1) (ex-194O) from the money-flow record, with the quarterly statement data. Needs billing_v2. Off: payouts keep today's TDS lines.",
  delivery_9_5:
    "GoKesari pays GST under s.9(5) on delivery fees of unregistered GoKesari delivery partners, at the dated rate (Admin → Statutory, GST_S95_LOCAL_DELIVERY: 18% to 31 Oct 2026, 5% from 1 Nov 2026). Needs billing_v2. Keep off until the CA confirms.",
  gsp_live:
    "Shops connect their GSTIN through the licensed GST Suvidha Provider and GoKesari talks to the real GST portal. Needs GSP credentials. Off: the in-process mock / manual JSON fallback.",
  einvoice: "IRNs for B2B invoices of shops above the e-invoice turnover, through the GSP. Needs gsp_live.",
  ewaybill: "E-way bills for consignments above the threshold, through the GSP. Needs gsp_live.",
  tally_connector: "Two-way sync with TallyPrime (files for every shop; the GoKesari Tally Connector app for live sync).",
  zoho_connector: "Two-way sync with Zoho Books over its API (OAuth per shop).",
  odoo_connector: "Two-way sync with Odoo over its API.",
  evital_connector: "Pharmacies on eVitalRx: stock, MRP, selling price (and with the reports key the private purchase cost, GST, HSN) every 30 minutes over eVitalRx's API. Item sync only.",
  petpooja_connector:
    "Restaurants on the Petpooja POS: the menu comes in from Petpooja, each GoKesari order goes to the restaurant's Petpooja screen, and Petpooja sends back accept / food ready / dispatched / cancelled, items out of stock and store on / off.",
  ondc_mode: "GoKesari as the seller-side app on ONDC: TCS when GoKesari releases the payment (Circular 194/06/2023).",
  society_rider_join_requests_enabled:
    "docs/delta CF-006: an approved rider asks to join a verified society's authorised rider list (Delivery partner → Societies); the society admin approves or declines on the society page. Approval lists the rider exactly as adding them by mobile number does. Checked by the society's district. Off: no page or list, the API answers 404; riders already listed stay listed.",
  shop_logo_upload_enabled:
    "docs/delta CF-011 (D-144): shop owners upload or remove their shop logo (JPEG, PNG or WebP) under My Shop → Open or close the shop, hours and contact. The logo shows on the shop card. Off: no upload box; a logo set before stays.",
  shop_welcome_kit_admin_send_enabled:
    "Admin → Shops → Send welcome kit: e-mail the welcome kit (the shop's two printable QR banners) to shops that went live before it existed — one shop, or every live shop of a city or district (preview first). Each shop gets it once, ever. New shops get it automatically whether this is on or off. Tell the owner before a bulk run on gokesari.com.",
  smart_list_scan_enabled:
    "Customers photograph a handwritten or printed shopping list; AI reads it (any Indian language), the customer checks the wishlist, compares nearby shops' prices and orders from one shop. Provider, radius and photo retention: rule smartShopping. Needs an AI key on the server.",
  shop_photo_listing_enabled:
    "Shop owners add a product from 1–4 photos plus price/stock by voice or typing; AI fills the details, the master catalogue is checked first (no duplicates) and new products go to admin review as today.",
  whatsapp_shop_orders_enabled:
    "Each new order is sent to the shop's verified WhatsApp numbers with Accept / Reject buttons; the first action wins. Needs the Meta WhatsApp Cloud API keys and approved templates (rule whatsappShopOrders). Each shop also switches it on in its WhatsApp settings.",
  voice_price_assistant_enabled:
    "Shop owners say or type a product (or scan its barcode) and the new price or offer, in any Indian language; GoKesari shows what it understood and publishes only after the owner says yes. Default offer length: rule voicePriceAssistant. AI (rule smartShopping) is used only when the built-in reader cannot follow the sentence.",
  rbac_v2_staff_roles:
    "docs/rbac: the staff board at /staff for the CA, Accountant, Support Manager, Support User, Operations Manager and Operations User roles. Off: those roles see the site as a customer (the CA keeps its statutory pages). Limit it to some roles with the role scope.",
  rbac_v2_four_eye_admin:
    "docs/rbac: role changes, suspensions, reactivations and flag changes made by one admin wait for a different admin to approve (Admin → Approvals). While fewer than two admins are active, the Super Admin may approve alone; each such approval is marked and e-mailed. Emergency suspension still applies at once and must be confirmed within 24 hours. Off: every admin acts alone, as today.",
  rbac_v2_accounting: "docs/rbac Phase 3: Accountant drafts → CA approves journal entries; periods; Accountant → CA → Admin rate changes. Existing rate screens are unchanged.",
  tax_register:
    "docs/tax-register: the Accountant proposes changes to tax settings (statutory TCS / TDS rows, TDS on commission, GST rules, HSN rates, product GST, tax fields of the settings) and answers questions for the CA; the CA approves (never their own) and the change is applied. On: those settings are changed only through the register (direct edits on the admin screens are refused). Off: the register screens work, and the admin screens edit directly as today.",
  payout_deductions:
    "docs/tax-register/PAYOUT_DEDUCTIONS.md: weekly rider payouts deduct TDS s.194C (rule riderPayouts), referral commissions deduct TDS s.194H (statutory row IT_TDS_194H) when paid, and the payout cycle deducts TDS s.194-O (and TCS where the CA's row covers services) on appointment, rental and prescription earnings. Shops are then paid only through the payout cycle (the weekly shop settlement refuses). On gokesari.com a deduction whose rate the CA has not approved holds the payout. Off: as before.",
  auto_journals:
    "docs/tax-register/BOOKS.md: every payout that is paid (shops, riders, dealers, referrals) queues a balanced posting — payables, bank, commission income, TCS / TDS payable by section, GST output. The Accountant turns it into a journal draft on Accounting → Auto postings (the CA approves it) or dismisses it. Off: nothing is queued.",
  rbac_v2_support: "docs/rbac Phase 4: the Support Manager's queue and the Support User's assigned work.",
  rbac_v2_shop_change_requests: "docs/rbac Phase 5: changes proposed by Support wait for the shop owner's approval item by item; nothing is applied until approved.",
  rbac_v2_operations: "docs/rbac Phase 6–7: Operations tasks, zones, customer assists, onboarding reports and the handover to Support.",
  dealer_platform_four_eye: "docs/dealer-platform Phase 6: publishing a scheme version, changing a scheme's status, moving a dealer to another scheme and refunding a franchise booking wait for a second approver in Admin → Approvals (never the requester).",
  shop_staff_roles_enabled:
    "docs/shop-staff-roles-2026-11: shop owners invite staff with a role (manager, orders, billing, stock, delivery, support, catalogue or custom) and the server checks each permission on orders, stock, catalogue, billing, delivery, reports and settings. Off: staff can only edit product photos and descriptions, as before.",
  whatsapp_customer_enabled:
    "docs/customer-whatsapp-2026-11: customers opt in to WhatsApp updates on My Profile (or by sending START; STOP opts out). Order placed / accepted, payment received, status changes, out for delivery, delivered, cancelled, refund issued and subscription renewal reminders go out as the approved templates named in rule whatsappCustomer (which must also be enabled). Customers can also search, pick, set a quantity and get a signed checkout link by chat. Needs the Meta keys (WHATSAPP_PROVIDER=meta); on the test site WHATSAPP_PROVIDER=mock writes every message to Admin → Test messages instead. Off: nothing changes.",
  brand_barcode_favourites_enabled:
    "docs/search-brand-barcode-favourites-2026-11: search finds products by brand name, the search box suggests brands and each brand has a page (/brand/…); customers scan or type a product barcode in the search box; customers save products with a heart and see them, with the lowest price nearby, on /favourites (guests' hearts stay in the browser and move to the account at sign-in). Off: none of it shows and its APIs answer 404.",
  onboarding_referral_by_pin_enabled:
    "docs/onboarding-waves-2-3-2026-11 (WP6): on the wizard's first screen an owner without a referral code types the shop's PIN code and sees the approved dealers who cover that area (closest area first), with their active code to tap and use; the dealer's phone is shown only to a signed-in user. Rate-limited. Off: the panel is hidden and GET /api/referral-codes/by-pincode answers 404.",
  onboarding_assisted_mode_enabled:
    "docs/onboarding-waves-2-3-2026-11 (WP7): a dealer, dealer employee or operator who holds a valid owner-consent session (the owner's one-time code) fills in the registration wizard for the owner. The draft records who helped, the helper's referral code is locked onto it and the owner pays the fee by a link / QR on their own phone. Every assisted step is in the audit log. Off: the wizard is the owner's alone, as today; the dealer and operator flat forms are unchanged either way.",
  onboarding_scan_first_enabled:
    "docs/onboarding-waves-2-3-2026-11 (WP10): on a phone the wizard's Verify screen opens the GST / PAN photo scan first and loads the reading model in the background. Typing the number stays one tap away. Off: the scan stays folded as today.",
  policy_reconsent_enabled:
    "docs/policy-reconsent-2026-11: when an admin publishes a new Terms, Privacy Policy or Seller Terms version that needs acceptance (Admin → Policy versions), signed-in users who accepted an older one see a short page with the change summary and a link, and must accept before going on. Every acceptance is recorded with its version, time and channel. Off: nobody is asked; the admin page still reports.",
  guest_cart_enabled:
    "docs/guest-cart-2026-11 (owner, 23-Nov-2026): a shopper who is not signed in can tap Add to cart and open the cart. The guest cart is kept only in their browser (up to 50 items, 7 days); nothing is saved on the server. Place order asks them to sign in, then moves the items into their account cart (quantities added, capped at stock) and returns to checkout. Off: Add to cart asks for sign-in first, as before.",
  hdms_enabled:
    "docs/hdms-2026-11: when no shop rider or GoKesari rider takes a ready order, the allocation engine books an enabled delivery partner (Admin → Delivery management). Off: dispatch works exactly as before; the admin pages stay readable.",
  guest_checkout_enabled:
    "docs/guest-checkout-2026-11: needs guest_cart_enabled ON too. A guest checks out from the cart with name, mobile, e-mail and address and a one-time code (e-mail; plus a mobile code where SMS is set up — mock on the test site). That makes a normal customer account (marked guest-created), signs them in and continues to the usual payment choice. Adds: tracking links without sign-in (/track), the combined timeline on multi-shop orders, the \"Best shop for this cart\" panel and Admin → Payments → Order-group reconciliation. Off: the site behaves as before.",
  account_self_deletion_enabled: "docs/account-deletion-2026-11: a signed-in person deletes their own account (My Profile → Delete my account) after the checks pass and an emailed code. The account is hidden at once (signed out everywhere, not shown to anyone else; admins see it \"Under cooling period\" with the reason) and anonymised after the cooling-off period (rule accountDeletion.coolingOffDays, 90 days) by the daily job; signing in again with an emailed code during that time offers to restore it. Orders, invoices, payments and ledgers are kept for legal retention (rule accountDeletion.retentionYears). Off: the section is hidden and the APIs answer 404; accounts already in their cooling-off period can still be restored and are still purged when due.",
  payment_settlement_states:
    "docs/payment-settlement-states-2026-11.md (PAY-SM): the payments job asks the gateway about each paid online payment and marks it Reconciled when the gateway confirms the same amount; a dispute / chargeback webhook marks the payment Chargeback, records the amount, reason and respond-by date in Admin → Payments → Chargebacks and alerts the admins. Timing: rule paymentSettlement. Off: nothing is marked and dispute webhooks are only logged, as before.",
  local_price_comparison_enabled:
    "docs/price-comparison-off-2026-11 (owner decision 24-Nov-2026: off). On: product cards show \"Compare N prices\", /search/compare and its menu entries are open, the home page shows the comparison block (rule homePriceComparison) and the product page ranks shops by price with a \"Lowest price\" tag. Off: none of these; /search/compare answers 404 and the product page lists shops nearest-first. The smart shopping list keeps its own flag (smart_list_scan_enabled).",
  sms_otp_signin_customers_enabled:
    "docs/sms-2fa-2026-11 (Admin → Sign-in security): after the emailed code, a CUSTOMER account also enters a code sent by SMS to its mobile; an account without a verified mobile adds and verifies one then. Google and the emailed link ask for it too. Works only while SMS codes can be sent (SMS_PROVIDER=msg91 with the DLT keys, or mock on the test site, and rule otp.smsEnabled); otherwise sign-in stays email-only, so nobody is locked out. Off: email only at once; verified numbers stay verified. Keep OFF on gokesari.com until MSG91 and DLT are live.",
  sms_otp_signin_shop_owners_enabled:
    "docs/sms-2fa-2026-11 (Admin → Sign-in security): the same SMS sign-in code for SHOP_OWNER accounts. Works only while SMS codes can be sent; otherwise email-only. Off: email only at once; verified numbers stay verified.",
  identity_verification_customers_enabled:
    "docs/identity-verification-2026-11 (Admin → Identity verification): customers verify their identity once, before their first order — Aadhaar shared from DigiLocker through the licensed KYC provider, or PAN instead (Aadhaar is voluntary). Only the last four digits, the verified name, the method and the provider reference are kept. Legal advice is pending: keep off on gokesari.com until it is given. On test.gokesari.com the mock provider is always used. Off: no customer is asked or blocked; verifications already done are kept.",
  identity_verification_shop_owners_enabled:
    "docs/identity-verification-2026-11 (Admin → Identity verification): a new shop goes live only once its owner's identity is verified; an existing owner is asked at sign-in and has rule identityVerification.sellerGraceDays from the first time they are asked after this was switched on, then their shops take no new orders until they verify (orders already accepted are unaffected). Legal advice is pending. Off: no shop owner is asked or blocked, no banner; verifications already done are kept.",
  seller_undertaking_gate_enabled:
    "docs/seller-undertaking-2026-11: a shop owner who has not accepted the current seller undertaking (fresh, non-expired, compliant goods only; expiry / best-before date always shared) and the current Seller Terms sees a full-page acknowledgement instead of Seller Central, and their shops cannot accept new orders until they accept. Orders already accepted carry on as normal. Bumping the undertaking or Seller Terms version asks every owner again. Off: nobody is asked (new registrations still accept both).",
  seller_agreements_enabled:
    "docs/seller-agreements-2026-11 (Admin → Agreements): registration gets an Agreements step before the fee payment — the owner reads the Seller SLA (and, for medical shops, the Merchant Onboarding Agreement) filled in with their own shop and licence details, in English / मराठी / हिंदी, ticks each one and signs with their name, designation and an SMS code; signed PDFs are e-mailed (copy to ceo@gokesari.com). Existing shops see a blocking screen after sign-in and take no new orders once the grace period (rule sellerAgreements.graceDays) has passed. Replaces the Seller Terms tick on the registration Payment step. Needs at least one published Seller SLA version. Off: nobody is asked; registration keeps the Seller Terms tick.",
  flow_f2:
    "docs/flows-v3/wave2.md (F2): no referral code is asked or required before the first order (the admin setting MANDATORY does not block checkout); the customer may give one after paying their first order (order page). Checkout asks the customer to choose Online or cash on delivery explicitly — nothing is preselected. Off: unchanged.",
  flow_f20:
    "docs/flows-v3/wave2.md (F20): when one shop of a multi-shop checkout declines or cancels its part, the customer is told and offered to cancel the other parts still cancellable (full refund each). Delivery fees stay the shop's own, shown per shop before payment. Off: unchanged.",
  flow_f3:
    "docs/flows-v3/wave2.md (F3): \"Mark packed\" works straight from Accepted (picking starts automatically); the commission is 2% (rule orderFlowsV3.defaultCommissionBps) where Admin → Finance has no rate. Off: unchanged.",
  flow_f19:
    "docs/flows-v3/wave2.md (F19, rule orderFlowsV3): shops accept within 10 minutes (reminder at half time in the app and, where shop WhatsApp is on, on WhatsApp); a silent shop's order is cancelled with a full refund and the customer is pointed to a nearby shop with the same items. The rider search widens every 5 minutes and stops after 20; if the shop has not switched to its own delivery or pickup within the set wait, the order is cancelled with a full refund. A pickup not collected 60 minutes after its slot may be cancelled by the shop. Off: unchanged.",
  flow_f16:
    "docs/flows-v3/wave2.md (F16, rule orderFlowsV3): customers may cancel until the order is packed (full refund, delivery fee included); after packing they can ask the shop, which agrees or declines (no charge). Returns within 2 days; food and medicine categories are not returnable (admin list) except for defects; a photo is needed only for damaged or wrong items; a declined return can be taken to a dispute; the shop is told when a return is refunded; a failed delivery is refunded automatically. Off: unchanged.",
  flow_f13:
    "docs/flows-v3/wave2.md (F13, rule orderFlowsV3): choosing a category lists every master product in it at stock 100; products picked from the master list start at stock 100; an exact name match asks the owner to use the existing product or add a new one; every shop type can create its own product type (sent for review); a shop going live by any approval path gets a \"ready for product upload\" e-mail. Off: unchanged.",
  onboarding_v2:
    "docs/onboarding-v2-2026-11 (owner brief 26-Nov-2026): guests browse and fill a cart with no sign-in anywhere; \"Place order\" opens a sign-in sheet (Terms tick, e-mail by Google or link, mobile code) and returns to the cart; the delivery address is asked after payment. Shop registration: identity → referral → GST/PAN → fee → shop type → licences (enter / upload / scan / later) → Seller SLA → address + pin → live. Franchise needs a live shop; free dealers go live at once; paid zones pay a plan up front and go live on payment (no 30-day KYC refund rule). Dealers build \"My team\" by inviting customers, who must accept. Off: every flow behaves exactly as before.",
  dual_auth:
    "docs/dual-auth-2026-11 (owner brief 26-Nov-2026 23.28 IST): an account counts only with a verified mobile (SMS code) and a verified e-mail (code, link or Google). One-factor accounts can browse but must verify the missing factor before ordering, shop / dealer / admin work or withdrawals. Sign-in on a new device asks both factors; a device that finished both is trusted 30 days (customers, shops, dealers, riders: one factor there; staff always both). Changing mobile / e-mail, bank or payout details, withdrawals, team roles and ownership changes always ask a code by SMS AND by e-mail. In force only where SMS codes can be sent.",
  flow_f1:
    "docs/flows-v3/wave1.md (F1): with dual_auth also in force, rider application and rider pages ask for a verified mobile AND e-mail first; a Google or e-mail-link sign-up keeps a server-side record of the Terms & Privacy tick (signed, time-stamped); a referral link opened by a signed-out visitor goes to sign-up with the code kept. Off: every flow behaves exactly as before.",
  flow_f14:
    "docs/flows-v3/wave1.md (F14): a shop registered through onboarding v2 gets its prepaid shop wallet at once (zero balance), and /shop/wallet offers the monthly ledger as a CSV download (without needing billing v2). Off: the wallet appears on first use and the download stays on the billing v2 statements page only.",
  flow_f11:
    "docs/flows-v3/wave5.md (F11): a new rider application needs a profile photo (uploaded in the form) and is checked for it again at approval; the application's mobile must be the account's verified mobile (SMS code) and its e-mail the account's verified e-mail; approved riders without a photo see a reminder on rider pages. Off: the application works exactly as before.",
  flow_f15:
    "docs/flows-v3/wave5.md (F15): a society application asks for the authorised person (name and role), the number of flats (optional) and a proof document (registration certificate or committee letter: number plus an uploaded or scanned photo), which operations must see before verifying it; the society sets delivery hours at the gate, can pause a rider for some days instead of removing them, and a society that applies while this is on lets only its approved riders deliver there once it has any. Existing societies are unchanged. Off: everything as before.",
  flow_f18:
    "docs/flows-v3/wave5.md (F18): /account/recover offers \"lost my mobile\" and \"lost my e-mail\": a code to the one still working (shop owners also confirm a GSTIN or PAN of their shop), then a code to the new mobile or e-mail, after which the account is signed out on every device and the old contact is told. Linking or changing a mobile needs a code sent to the new number. Account closure (with account_self_deletion_enabled) asks a code by e-mail and by SMS, hides the owner's shops itself, checks dealer / franchise balances for anyone with a dealer record, and removes role grants at the final deletion. Off: everything as before.",
  flow_f17:
    "docs/flows-v3/wave1.md (F17): new tickets are assigned automatically by category and the shop's district (Admin → Support → Routing; least-loaded person; no match = manual queue); the shop's area dealer is copied (read-only); the system opens tickets for failed GST/PAN or document checks, identity reviews, payment mismatches, disputes, delivery-code locks and society applications; first response due within working hours (rule supportFlows); reopen within 7 days, closed tickets too; a public form at /account/recover for people who lost both mobile and e-mail. Off: the help desk behaves exactly as before.",
  flow_f4:
    "docs/flows-v3/wave3.md (F4, rule shopFlowsV3): the onboarding v2 agreement step offers the shop's WhatsApp number and its payment QR, both optional (saved to the shop's settings; the QR is used on the welcome-kit banner); the seller agreement accepted at registration (no OTP) is e-mailed at once in English, Marathi and Hindi — the signed PDFs when the agreements engine made them, otherwise an e-mail with links to the terms. The fee stays the turnover slabs. Off: unchanged.",
  flow_f5:
    "docs/flows-v3/wave3.md (F5, rule shopFlowsV3): a licence entered, uploaded or scanned at an onboarding v2 registration is copied into the shop's licence register (submitted; approved once GoKesari's team or the online check verified it; rejected when the team rejects it) at shop creation and on the team's decision, and the daily documents follow-up back-fills older shops — so no register, reminder or suspension asks again for a licence already given. A licence promised at registration and given later is marked given in the registration-licences queue. Off: unchanged.",
  flow_f6:
    "docs/flows-v3/wave3.md (F6, rule shopFlowsV3): a new shop's first 12-month registration period starts the day it goes live (not the day the fee was paid); shops already live keep their dates. Expiry reminders (in-app, push, e-mail, payment link) and online renewal run even if rule shopMembership has them off. Off: unchanged.",
  flow_f7:
    "docs/flows-v3/wave4.md (F7): every paid franchise booking needs a live registered shop of the buyer, with or without a subscription plan (\"no shop, no franchise\"), at reserve and at payment; a franchisee who bought on a plan (onboarding v2) may renew before giving a PAN (PAN + bank are still needed before the first payout), and the renewal runs for the plan's own term. Off: unchanged.",
  flow_f8:
    "docs/flows-v3/wave4.md (F8): changing a team lead to an agent moves his active agents to the team lead chosen (or to the dealer) in the same step, instead of refusing until they are moved by hand. Off: unchanged.",
  flow_f9:
    "docs/flows-v3/wave4.md (F9): a paid franchise earns its recurring share on the owner's own shops (registered with his codes) in any area — outside his zones through his earliest franchise — and on the other shops of his zone; when a second franchise is bought in the zone the other shops stay with the first one (no 50/50 split) and the new owner earns only on the shops he registers himself; franchises sold after the first 25 get the launch recurring rate (20% + bonus up to 5%). Off: unchanged (shops of the zone shared between its franchises).",
  flow_f10:
    "docs/flows-v3/wave4.md (F10, rule franchiseFlowsV3.tailCapYears): the commission tail after a paid franchise lapses ends at most 3 years after the franchise first started — a renewal does not start a new 3 years (while the franchise is paid up it keeps earning). Free dealers: one-time commission for 12 months, no tail (unchanged). Off: tail = 2 years after the last expiry.",
  flow_f12:
    "docs/flows-v3/wave4.md (F12): the account's referral codes are completed whenever they are listed (Refer and share pages): a customer code for every account and a shop code for each live shop (while shop referrals are on), next to the dealer, team and franchise codes made at approval, so there is always a code to share by WhatsApp / SMS / e-mail. Off: customer and shop codes are made on first use of their own page only.",
  flow_f21:
    "docs/flows-v3/wave4.md (F21, rule franchiseFlowsV3): a dealer may hold one booking at a time; the hold is 15 minutes with a live countdown, and the slot is released 2 minutes after it even while the payment page is open (the gateway order ends with the hold, at the gateway's minimum); held slots show \"on hold\" to others. A payment that arrives later takes a slot that is still free (either slot of the zone), else the money for the lost zone(s) is refunded in full automatically through the payment gateway, and the admins are alerted. Off: unchanged.",
  flow_f22:
    "docs/flows-v3/wave4.md (F22, rule franchiseFlowsV3): a commission entry becomes payable 3 days after it is earned (return window + 1 day) — the month close leaves newer entries for the next month; a full refund of a shop fee through the payment gateway takes back the commission of everyone in the chain; a GST-registered dealer's payout adds GST (rate set by the admin, confirmed by the CA) with a commission invoice, and the statement shows gross, reversals, TDS, GST and net. Payouts on the 5th stay drafts for an admin. Off: unchanged.",
  delivery_partner_picoxpress_enabled:
    "docs/pico-xpress-2026-11: on a ready delivery order the shop can choose \"gokesari.com delivery partner (Pico Xpress)\" when Pico says the address is serviceable. The booking takes an AWB from the pool, sends the order to Pico with the customer's 6-digit delivery code and a pickup code for the shop, and Pico's tracking webhook moves the order on (rider details, map, ETA in IST). The shop, the customer and operations can cancel before pickup. Settings: rule picoXpress (bill-to, pickup types, weights, AWB pool, PAN-only shops). Off: the choice is hidden and the webhooks answer 404; existing bookings stay readable.",
  delivery_options_compare_enabled:
    "docs/delivery-partner-hub-2026-11 (needs hdms_enabled): when a delivery order is ready the shop sees one list of every available way to deliver it — GoKesari's own riders (cost = rider pay), the shop's own riders on duty, and every switched-on delivery partner (live quotes; each Shiprocket courier separately) — with price, time and a \"Best\" tag chosen by rule deliveryChoice. The shop taps one, or the best is booked automatically after the wait; if a booking fails the next option is tried. The shop sees the live map / courier timeline and label. Off: delivery works exactly as before (the fixed order shop rider → GoKesari rider → partner).",
  shop_order_board_enabled:
    "docs/shop-order-board-2026-12: Seller Central → Orders becomes a board for every shop type — tabs New, Preparing, Ready, Out for delivery, Scheduled, Completed with live counts and an empty message; an \"Enter order no. to find it\" search; one card per order (number, time, customer's first name and area, amount, ONLINE/COD, home delivery or pickup, the rider's pickup OTP, rider or courier name, phone and status, order instructions) and one big button for the next step (Accept → Start preparing → Ready / Food is ready → Find rider or Dispatched → Delivered), with a call button and More actions for everything else. Uses the existing order statuses and APIs; the page refreshes every 30 seconds. Off: the order list works exactly as before.",
  grocery_sections_enabled:
    "docs/grocery-supermarket-2026-12: customers get a Grocery & Supermarket page (/grocery) — 33 sections (Grains, Flours, Dals, Spices, Oils, Vegetables, Fruits, Dairy, Snacks, Personal care, Cleaning, Pooja…) in six zones with emoji tiles and names in English, Hindi and Marathi, each tile showing how many items grocery and supermarket shops that deliver to the customer list; a section shows its products; one search box finds items by English, Hindi or Marathi name, brand, or everyday Roman-letter words (chawal, atta, kanda) and groups the results by section. Grocery and supermarket shop pages show the same section names with emoji and a search inside the shop. /category/GROCERY_KIRANA and /category/SUPERMARKET open /grocery. Off: /grocery says \"not available\" and the old pages are unchanged.",
  pico_live_location_enabled:
    "docs/pico-xpress-2026-11: store Pico's live rider location pushes (POST /api/webhooks/picoxpress/location) and show them on the customer's map. Pico charges per push, so keep it off until the add-on is agreed. Off: pushes are acknowledged and dropped.",
  shop_fee_pay_later_enabled:
    "docs/fee-pay-later-2026-11: on the registration fee step (and on Pay registration fee for a shop that owes it) the owner can choose \"Pay later\". The request goes to Admin → Shops → Pay-later requests; once an administrator approves it the fee no longer holds the shop back (it goes live as soon as nothing else does), the owner gets the weekly fee reminder with a Pay now link, and the fee is taken out of the shop's payouts (payout cycle or weekly settlement) until it is paid in full — all of a payout when the payout is smaller. The owner's Registration fee page shows the fee, every deduction, what is left and GoKesari's commission so far. Off: the choice is hidden; approved requests already running keep being recovered from payouts.",
  shop_order_choice_enabled:
    "docs/shop-order-choice-2026-12: shops that sell goods (food, grocery and every other delivering shop; not services or consultants) get a one-line shop header — name, area, open / delivery time, minimum order, Call and Shop info — so the products start on the first screen; hours, address, directions, message, payment methods, seller details and reviews open under Shop info, and the delivery fee is shown in the cart. In the cart the customer chooses Now (delivered within 1 hour) or Schedule; Schedule asks Shop delivers or I'll pick up, then the day and time. Only when every shop in the cart sells goods and delivers. Off: the shop page and the cart work exactly as before.",
  service_booking_enabled:
    "docs/service-booking-2026-12: service shops (repairs, printing, tent house, events) and consultants (doctors, clinics, consultants, professional offices) use the existing appointment booking (docs/consult-booking-2026-11, rule consultBooking). Their shop page shows Book an appointment at the top — each service with its time and fee and a Book button that opens the time-slot booking — or Call / WhatsApp to book while the shop has not set up appointments. Their owners see Take bookings online on Seller Central until the booking page is live. The finder is called Book a consultant or service. Off: shop pages and Seller Central are as before; /consult works as before.",
  close_old_orders_enabled:
    "docs/close-old-orders-2026-12: an order placed more than 24 hours ago that is still open (not delivered, cancelled or refunded, and no rider holding it) can be closed by its customer (My orders) or its shop (Seller Central order page). Completed marks it delivered with no money step — no cash-on-delivery collection, no shop payout or commission, no referral reward, no invoice. Rejected cancels it the normal way, so an order paid online or by wallet gets its full refund. Whoever closes first decides; the other side is told and can raise a dispute. Each closing is in the order history and the audit log. Off: the buttons are hidden and the API refuses.",
};

export interface FeatureFlagView {
  key: FeatureFlagKey;
  enabled: boolean;
  /** NULL = every district. */
  districtCodes: string[] | null;
  /** docs/rbac: NULL = every role. */
  roleScope?: string[] | null;
  updatedAt: Date | null;
}

export interface FeatureFlagChangeView {
  id: string;
  flagKey: FeatureFlagKey;
  oldValue: { enabled: boolean; districtCodes: string[] | null };
  newValue: { enabled: boolean; districtCodes: string[] | null };
  reason: string;
  changedByEmail: string | null;
  changedByRole: string | null;
  changedAt: Date;
}

const OFF = (key: FeatureFlagKey): FeatureFlagView => ({ key, enabled: false, districtCodes: null, updatedAt: null });

type FlagMap = Record<FeatureFlagKey, FeatureFlagView>;

const CACHE_MS = 15_000;
let cache: { at: number; flags: FlagMap } | null = null;
/** The one read in progress, shared by everyone who missed the cache. */
let inflight: Promise<FlagMap> | null = null;
/** Bumped by every write, so a read that started before it cannot cache the old value. */
let generation = 0;

/** Every flag. A missing row, or a table that cannot be read, counts as OFF. */
export async function getFeatureFlags(): Promise<FlagMap> {
  if (cache && Date.now() - cache.at < CACHE_MS) return { ...cache.flags };
  if (!inflight) inflight = readFlags().finally(() => (inflight = null));
  return { ...(await inflight) };
}

async function readFlags(): Promise<FlagMap> {
  const startedAt = generation;
  const out = Object.fromEntries(FEATURE_FLAG_KEYS.map((key) => [key, OFF(key)])) as FlagMap;
  try {
    const rows = await db.select().from(featureFlags);
    for (const row of rows) {
      if ((FEATURE_FLAG_KEYS as readonly string[]).includes(row.key)) {
        out[row.key] = { key: row.key, enabled: row.enabled, districtCodes: row.districtCodes ?? null, roleScope: row.roleScope ?? null, updatedAt: row.updatedAt };
      }
    }
  } catch (error) {
    // Not cached: the next request tries the table again.
    console.error("[feature-flags] read failed, treating every flag as off", error);
    return out;
  }
  if (generation === startedAt) cache = { at: Date.now(), flags: out };
  return out;
}

/** Forget cached flags (after a write; tests that write `feature_flags` directly call it too). */
export function clearFeatureFlagCache(): void {
  cache = null;
  inflight = null;
  generation += 1;
}

export async function getFeatureFlag(key: FeatureFlagKey): Promise<FeatureFlagView> {
  return (await getFeatureFlags())[key];
}

/** Keys of the flags that are on anywhere (for menus: an entry of a feature that is off is hidden). */
export async function enabledFeatureKeys(): Promise<FeatureFlagKey[]> {
  return Object.values(await getFeatureFlags())
    .filter((f) => f.enabled)
    .map((f) => f.key);
}

/** True when the flag's district list covers this district (NULL list = every district). */
export function flagCoversDistrict(flag: Pick<FeatureFlagView, "enabled" | "districtCodes">, districtCode: string | null | undefined): boolean {
  if (!flag.enabled) return false;
  if (flag.districtCodes === null) return true;
  if (districtCode == null) return false;
  // The list may name whole states ("KA") as well as districts ("MH-PUN").
  const state = stateCodeOfArea(districtCode);
  return flag.districtCodes.includes(districtCode) || (state != null && flag.districtCodes.includes(state));
}

/**
 * Is the feature on? With `districtCode` (or `null` for "a shop whose district
 * is unknown"): on for that district. Without the option: on anywhere.
 */
export async function isFeatureEnabled(key: FeatureFlagKey, options: { districtCode?: string | null } = {}): Promise<boolean> {
  const flag = await getFeatureFlag(key);
  if (!("districtCode" in options)) return flag.enabled;
  return flagCoversDistrict(flag, options.districtCode);
}

/**
 * Is the feature on for this shop? The district of its PIN code decides (QA D-110: a flag limited
 * to pilot districts must not reach every shop). The shop is read only when the flag is on and
 * limited, so a flag that is off or on everywhere costs nothing more. A shop that cannot be found,
 * or whose PIN is not mapped, counts as outside every listed district.
 */
export async function isFeatureEnabledForShop(key: FeatureFlagKey, shop: string | { pincode: string | null }): Promise<boolean> {
  return flagCoversShop(await getFeatureFlag(key), shop);
}

/** `isFeatureEnabledForShop` for a flag already read (one read for many shops). */
export async function flagCoversShop(flag: Pick<FeatureFlagView, "enabled" | "districtCodes">, shop: string | { pincode: string | null }): Promise<boolean> {
  if (!flag.enabled) return false;
  if (flag.districtCodes === null) return true;
  const pincode = typeof shop === "string" ? (await db.select({ pincode: shops.pincode }).from(shops).where(eq(shops.id, shop)))[0]?.pincode : shop.pincode;
  return flagCoversDistrict(flag, await districtCodeForPincode(pincode));
}

/** Throws "not available" unless the flag is on for this shop's district. */
export async function requireFeatureForShop(key: FeatureFlagKey, shop: string | { pincode: string | null }): Promise<void> {
  if (!(await isFeatureEnabledForShop(key, shop))) throw featureNotAvailable(key);
}

/** Keys of the flags that are on for this shop's district (the shop's menus and tiles). */
export async function enabledFeatureKeysForShop(shop: string | { pincode: string | null }): Promise<FeatureFlagKey[]> {
  const flags = Object.values(await getFeatureFlags());
  const on = await Promise.all(flags.map((f) => flagCoversShop(f, shop)));
  return flags.filter((_, i) => on[i]).map((f) => f.key);
}

/** Error for a route of a feature that is switched off: 404, so the site looks as it did before. */
export function featureNotAvailable(key: FeatureFlagKey): AppError {
  return new AppError("NOT_FOUND", "This feature is not available.", { reason: "FEATURE_NOT_AVAILABLE", feature: key });
}

/** docs/rbac: is the flag on for this role? Off, or on with a role scope that does not name the role → false. */
export function flagCoversRole(flag: Pick<FeatureFlagView, "enabled" | "roleScope">, role: UserRole): boolean {
  if (!flag.enabled) return false;
  if (flag.roleScope == null) return true;
  return flag.roleScope.includes(role);
}

export async function isFeatureEnabledForRole(key: FeatureFlagKey, role: UserRole): Promise<boolean> {
  return flagCoversRole(await getFeatureFlag(key), role);
}

/** Throws "not available" unless the flag is on for this role. */
export async function requireFeatureForRole(key: FeatureFlagKey, role: UserRole): Promise<void> {
  if (!(await isFeatureEnabledForRole(key, role))) throw featureNotAvailable(key);
}

/**
 * docs/rbac: limit a flag to some roles (NULL = every role). ADMIN only, reason required, logged in
 * feature_flag_changes and the audit log like any other flag change.
 */
export async function setFeatureFlagRoleScope(
  key: FeatureFlagKey,
  roleScope: UserRole[] | null,
  reason: string,
  actor: { id: string; role: UserRole; email?: string | null },
): Promise<{ changed: boolean }> {
  if (actor.role !== "ADMIN") throw forbidden("Only an admin can change feature flags.");
  if (!(FEATURE_FLAG_KEYS as readonly string[]).includes(key)) throw validationFailed("Unknown feature flag.");
  const why = reason.trim();
  if (why.length < 5) throw validationFailed("Say why you are changing this flag.", { fields: { reason: "Give a reason (at least 5 characters)." } });
  const next = roleScope === null ? null : [...new Set(roleScope)].sort();
  if (next !== null && next.length === 0) throw validationFailed("Choose at least one role, or every role.");
  const changed = await db.transaction(async (tx) => {
    await tx.insert(featureFlags).values({ key, enabled: false }).onConflictDoNothing();
    const [current] = await tx.select().from(featureFlags).where(eq(featureFlags.key, key)).for("update");
    const before = current.roleScope ?? null;
    if (JSON.stringify(before) === JSON.stringify(next)) return false;
    const now = new Date();
    await tx.update(featureFlags).set({ roleScope: next, updatedBy: actor.id, updatedAt: now }).where(eq(featureFlags.key, key));
    const state = { enabled: current.enabled, districtCodes: current.districtCodes ?? null };
    await tx.insert(featureFlagChanges).values({
      flagKey: key,
      oldValue: { ...state, roleScope: before } as typeof state,
      newValue: { ...state, roleScope: next } as typeof state,
      reason: why,
      changedBy: actor.id,
      changedByEmail: actor.email ?? null,
      changedByRole: actor.role,
      changedAt: now,
    });
    await recordAudit(
      {
        actorId: actor.id,
        actorRole: actor.role,
        action: AUDIT_ACTIONS.FEATURE_FLAG_CHANGED,
        entityType: "feature_flag",
        entityId: key,
        previousValue: { roleScope: before },
        newValue: { roleScope: next, reason: why },
      },
      tx,
    );
    return true;
  });
  if (changed) clearFeatureFlagCache();
  return { changed };
}

/** Throws "not available" unless the flag is on (for the district, when given). */
export async function requireFeature(key: FeatureFlagKey, options: { districtCode?: string | null } = {}): Promise<void> {
  if (!(await isFeatureEnabled(key, options))) throw featureNotAvailable(key);
}

/**
 * Changes one flag. ADMIN only, a reason of at least 5 characters, and area
 * codes that are active STATE or DISTRICT rows of geo_areas — a whole state
 * ("KA") or a district ("MH-PUN") — (an empty list is refused —
 * switch the flag off instead). Saving the value it already has changes and
 * logs nothing.
 */
export async function setFeatureFlag(
  key: FeatureFlagKey,
  value: { enabled: boolean; districtCodes: string[] | null },
  reason: string,
  actor: { id: string; role: UserRole; email?: string | null },
): Promise<{ flag: FeatureFlagView; changed: boolean }> {
  if (actor.role !== "ADMIN") throw forbidden("Only an admin can change feature flags.");
  if (!(FEATURE_FLAG_KEYS as readonly string[]).includes(key)) throw validationFailed("Unknown feature flag.");
  if (RETIRED_FEATURE_FLAGS.includes(key)) throw validationFailed("This flag is retired: shop registration has one flow, always on.");
  const why = reason.trim();
  if (why.length < 5) throw validationFailed("Say why you are changing this flag.", { fields: { reason: "Give a reason (at least 5 characters)." } });

  let districtCodes: string[] | null = null;
  if (value.districtCodes !== null) {
    const wanted = [...new Set(value.districtCodes.map((c) => c.trim().toUpperCase()).filter(Boolean))].sort();
    if (wanted.length === 0) {
      throw validationFailed("Choose at least one state or district, or all of India.", { fields: { districtCodes: "Choose at least one state or district." } });
    }
    const known = new Set([...(await listStates()), ...(await listDistricts())].filter((d) => d.status === "ACTIVE").map((d) => d.code));
    const unknown = wanted.filter((c) => !known.has(c));
    if (unknown.length) {
      throw validationFailed(`Unknown state or district: ${unknown.join(", ")}.`, { fields: { districtCodes: "Choose states or districts from the list." } });
    }
    districtCodes = wanted;
  }
  const next = { enabled: value.enabled, districtCodes };

  const result = await db.transaction(async (tx) => {
    // Locked so two admins switching at once log two clean changes.
    await tx.insert(featureFlags).values({ key, enabled: false }).onConflictDoNothing();
    const [current] = await tx.select().from(featureFlags).where(eq(featureFlags.key, key)).for("update");
    const old = { enabled: current.enabled, districtCodes: current.districtCodes ?? null };
    if (old.enabled === next.enabled && JSON.stringify(old.districtCodes) === JSON.stringify(next.districtCodes)) {
      return { flag: { key, ...old, updatedAt: current.updatedAt }, changed: false };
    }
    const now = new Date();
    await tx
      .update(featureFlags)
      .set({ enabled: next.enabled, districtCodes: next.districtCodes, updatedBy: actor.id, updatedAt: now })
      .where(eq(featureFlags.key, key));
    await tx.insert(featureFlagChanges).values({
      flagKey: key,
      oldValue: old,
      newValue: next,
      reason: why,
      changedBy: actor.id,
      changedByEmail: actor.email ?? null,
      changedByRole: actor.role,
      changedAt: now,
    });
    await recordAudit(
      {
        actorId: actor.id,
        actorRole: actor.role,
        action: AUDIT_ACTIONS.FEATURE_FLAG_CHANGED,
        entityType: "feature_flag",
        entityId: key,
        previousValue: old,
        newValue: { ...next, reason: why },
      },
      tx,
    );
    return { flag: { key, ...next, updatedAt: now }, changed: true };
  });
  // After the commit, so the next read in this process sees the new value.
  if (result.changed) clearFeatureFlagCache();
  return result;
}

/** The most recent changes, newest first (all flags, or one). */
export async function listFeatureFlagChanges(options: { key?: FeatureFlagKey; limit?: number } = {}): Promise<FeatureFlagChangeView[]> {
  const rows = await db
    .select()
    .from(featureFlagChanges)
    .where(options.key ? eq(featureFlagChanges.flagKey, options.key) : sql`true`)
    .orderBy(desc(featureFlagChanges.changedAt))
    .limit(Math.min(options.limit ?? 20, 200));
  return rows.map((r) => ({
    id: r.id,
    flagKey: r.flagKey,
    oldValue: r.oldValue,
    newValue: r.newValue,
    reason: r.reason,
    changedByEmail: r.changedByEmail,
    changedByRole: r.changedByRole,
    changedAt: r.changedAt,
  }));
}
