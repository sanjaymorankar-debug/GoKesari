/**
 * Integration-test fixtures.
 *
 * Builds real rows in the real test database so tests exercise the same
 * constraints and locking behaviour as production.
 */
import { resetSchemes } from "./schemes";
import { eq, sql } from "drizzle-orm";

import { db } from "@/server/db";
import { upsertRow } from "@/server/db/upsert";
import { clearFeatureFlagCache } from "@/server/services/feature-flags";
import { clearRuleCache, setRule } from "@/server/services/settings";
import {
  addresses,
  deliveryOrders,
  deliveryPartnerDocuments,
  deliveryPartners,
  orders,
  payments,
  productCategories,
  products,
  shopProductCategories,
  shopProducts,
  shops,
  storedImages,
  users,
  vouchers,
  wallets,
  type DeliveryPartnerStatus,
  type Department,
  type OrderStatus,
  type UserRole,
  sellerVerifications,
} from "@/server/db/schema";
import { hashDeliveryCode } from "@/server/services/delivery-otp";
import type { ShopTypeKey } from "@/lib/shop-types";
import type { VehicleTypeKey } from "@/lib/vehicle-types";

let counter = 0;
const uniq = () => `${Date.now().toString(36)}-${(counter += 1)}`;

/** Postgres deadlock_detected / lock_not_available — both are worth a retry. */
const RETRYABLE_LOCK_ERRORS = new Set(["40P01", "55P03"]);

function pgErrorCode(error: unknown): string | undefined {
  const e = error as { code?: unknown; cause?: { code?: unknown } };
  const code = e?.cause?.code ?? e?.code;
  return typeof code === "string" ? code : undefined;
}

/**
 * Wipes all business data between tests. Order is handled by CASCADE.
 *
 * Retried on deadlock: TRUNCATE takes an AccessExclusiveLock on every table
 * listed, which deadlocks against a connection from the previous test that is
 * still winding down while holding row locks. Postgres resolves it by killing
 * one side — usually this one — so a retry succeeds. Without the retry the
 * suite fails intermittently during cleanup rather than on anything a test
 * actually asserts, which masks real regressions.
 */
/** The tables resetDatabase() names; TRUNCATE … CASCADE reaches the rest through foreign keys. */
const RESET_TABLES = [
  // docs/seller-agreements-2026-11 (0213): no foreign keys; TRUNCATE is not blocked by the immutability triggers (UPDATE / DELETE only).
  "legal_acceptances",
  "legal_signed_files",
  "legal_document_snapshots",
  "legal_signing_requests",
  "legal_shop_agreement_states",
  "legal_agreement_emails",
  "legal_platform_assets",
  "legal_documents",
  // docs/rbac (0170): the approval engine has no foreign keys to users (TRUNCATE is not blocked by the
  // append-only trigger on approval_decisions, which guards UPDATE / DELETE only).
  "approval_requests",
  "fin_bank_statements",
  "fin_journal_entries",
  "fin_periods",
  "rate_change_proposals",
  // docs/tax-register (0183): no foreign keys to users.
  "tax_change_requests",
  "tax_param_approvals",
  "ca_action_items",
  "ca_action_item_notes",
  "fin_auto_postings",
  "staff_team_members",
  // Mailbox rotation (0158): per-mailbox send counts, no foreign keys.
  "email_mailbox_sends",
  // 0186: payout webhooks waiting for their payout, no foreign keys.
  "payout_webhook_parked",
  // docs/billing: GoKesari's delivery-invoice series has no foreign key for the cascade to follow.
  "platform_delivery_invoice_counters",
  // Onboarding Phase 2 (0147): scheduled notices have no foreign keys.
  "scheduled_notices",
  "statutory_filings",
  "gsp_call_log",
  "credit_note_einvoices",
  // docs/dealer-programme: not linked to users, so the users cascade does not reach them.
  "dealers",
  // docs/shop-onboarding-wizard-2026-10: owner_id has no foreign key to users either.
  "shop_registration_drafts",
  // docs/onboarding-v2-2026-11 (0215, 0217): Flow 2 licence entries and their files — no foreign keys.
  "registration_licence_entries",
  "registration_licence_files",
  // 0232: no foreign keys to users / shops (support_escalation_events cascades from support_escalations).
  "support_escalations",
  "shop_review_flags",
  // 0229 pay-later requests have no foreign keys either (shop_fee_recoveries cascades); left behind, the 0232
  // escalation job would pick up another test's requests.
  "shop_fee_pay_later",
  "onboarding_role_history",
  "grievances",
  "user_consents",
  // docs/policy-reconsent-2026-11 (0185): no foreign key to users.
  "policy_acceptances",
  "delivery_partner_earnings",
  "delivery_earnings_config",
  "delivery_orders",
  "maps_api_call_log",
  "delivery_partners",
  "audit_logs",
  "notifications",
  "domain_events",
  "price_update_requests",
  "price_update_batches",
  "excel_upload_items",
  "excel_uploads",
  "shop_payments",
  "referral_redemptions",
  "referral_codes",
  "registration_fee_coupons",
  "registration_fee_history",
  "registration_fees",
  "voucher_redemptions",
  "voucher_upload_items",
  "voucher_uploads",
  "vouchers",
  "subscription_deliveries",
  "subscription_orders",
  "subscription_daily_overrides",
  "subscriptions",
  "delivery_trips",
  "shop_wallet_transactions",
  "shop_wallets",
  "wallet_transactions",
  "wallets",
  "payments",
  "order_status_history",
  "order_items",
  "orders",
  "cart_items",
  "carts",
  "stock_alerts",
  "inventory_movements",
  "product_price_history",
  "shop_products",
  "product_images",
  "product_mrp_history",
  "products",
  "product_subcategories",
  "product_categories",
  "brands",
  "delivery_partner_change_requests",
  "delivery_slot_capacities",
  "order_groups",
  "coupon_redemptions",
  "coupons",
  "shop_offers",
  "customer_referrals",
  "customer_referral_codes",
  "status_changes",
  "seller_verification_files",
  "seller_verification_events",
  "seller_verifications",
  "shop_gst_registrations",
  "shop_classification_history",
  "shops",
  "addresses",
  "sessions",
  "accounts",
  "users",
];

export async function resetDatabase(): Promise<void> {
  const maxAttempts = 5;

  for (let attempt = 1; ; attempt += 1) {
    try {
      await db.execute(sql.raw(`TRUNCATE TABLE ${RESET_TABLES.join(", ")} RESTART IDENTITY CASCADE`));
      // docs/document-upload-2026-10: the FSSAI-for-food rule ships on. Tests written
      // before it approve dairy shops without a licence, so they run with it off;
      // tests/integration/document-uploads.test.ts switches it on for its own cases.
      await db.execute(sql`
        INSERT INTO platform_settings (key, value) VALUES ('documentUpload', '{"fssaiMandatoryForFood": false}'::jsonb)
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
      `);
      // Owner, 27-Nov-2026 (rule dealerApplication): only a live shop's owner may apply to be a dealer. Tests written
      // before it apply without a shop, so they run with it off; tests/integration/onboarding-v2-franchise.test.ts
      // switches it on for its own cases.
      await db.execute(sql`
        INSERT INTO platform_settings (key, value) VALUES ('dealerApplication', '{"requireLiveShop": false}'::jsonb)
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
      `);
      // Owner, 28-Nov-2026: the turnover fee slabs are off by default (flat ₹999; rule registrationFeeByTurnover).
      // Tests written before it charge by turnover slab, so they run with the slabs on;
      // tests/integration/turnover-fee-switch.test.ts removes this row to test the default.
      await db.execute(sql`
        INSERT INTO platform_settings (key, value) VALUES ('registrationFeeByTurnover', '{"enabled": true}'::jsonb)
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
      `);
      // DF-09 (0163, 0165): the shop document rules back to the seeded ones (they reference no user, so the
      // TRUNCATE above leaves a test's own rules and documents behind). Without the migration's
      // "live shops: 90 days from the release" date on the licence rows, so tests on fixed dates
      // do not move with the clock; tests of that date set it themselves.
      await db.execute(sql`DELETE FROM shop_document_rules`);
      await db.execute(sql`DELETE FROM shop_document_types`);
      await db.execute(sql`
        INSERT INTO shop_document_rules (doc_key, scope, level) VALUES
          ('FSSAI', 'FOOD', 'MUST_HAVE'),
          ('SHOP_ACT', 'ALL', 'PROMISE'),
          ('UDYAM', 'ALL', 'OPTIONAL'),
          ('DRUG_LICENCE', 'TYPE:PHARMACY', 'PROMISE'),
          ('MEDICAL_REGISTRATION', 'TYPE:DOCTOR_CLINIC', 'PROMISE'),
          ('MEDICAL_REGISTRATION', 'TYPE:SUPER_SPECIALITY_CLINIC', 'PROMISE'),
          ('MEDICAL_REGISTRATION', 'TYPE:PROFESSIONAL_OFFICE', 'PROMISE'),
          ('MEDICAL_REGISTRATION', 'DOCTOR', 'PROMISE')
      `);
      // docs/dealer-platform: Free Dealership v1 (the existing commission models) for new dealers, as before 0179;
      // scheme tests call resetSchemes() for the production state.
      await resetSchemes(["FREE"], { freeVersion: 1 });
      clearRuleCache();
      // TRUNCATE users … CASCADE also empties feature_flags (updated_by references users).
      clearFeatureFlagCache();
      return;
    } catch (error) {
      const code = pgErrorCode(error);
      if (!code || !RETRYABLE_LOCK_ERRORS.has(code) || attempt >= maxAttempts) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, attempt * 150));
    }
  }
}

let mobileCounter = 0;
/** A unique, valid Indian mobile number per call (buyers need one to check out). */
export function uniqueMobile(): string {
  mobileCounter += 1;
  return `9${String(Date.now() % 1e5).padStart(5, "0")}${String(mobileCounter % 1e4).padStart(4, "0")}`;
}

export async function createUser(
  overrides: { email?: string; role?: UserRole; name?: string; mobile?: string | null } = {},
) {
  const mobile = overrides.mobile === undefined ? uniqueMobile() : overrides.mobile;
  const [user] = await db
    .insert(users)
    .values({
      email: overrides.email ?? `user-${uniq()}@test.local`,
      name: overrides.name ?? "Test User",
      role: overrides.role ?? "CUSTOMER",
      phoneE164: mobile ? `+91${mobile}` : null,
      phone: mobile,
    })
    .returning();
  return user;
}

/**
 * The user's default delivery address, created on first use. PIN 411001 is the
 * test shops' own PIN, so every fixture shop delivers to it. Personal orders
 * from a shop that delivers need an address (checkout refuses without one).
 */
export async function deliveryAddressId(userId: string): Promise<string> {
  const [existing] = await db
    .select({ id: addresses.id })
    .from(addresses)
    .where(sql`${addresses.userId} = ${userId} AND ${addresses.isDefault} AND ${addresses.deletedAt} IS NULL`)
    .limit(1);
  if (existing) return existing.id;
  const [address] = await db
    .insert(addresses)
    .values({ userId, line1: "2 Test Lane", city: "Pune", pincode: "411001", isDefault: true, addressType: "HOME" })
    .returning({ id: addresses.id });
  return address.id;
}

export async function createUserWithWallet(
  overrides: { email?: string; role?: UserRole; balancePaise?: number; mobile?: string | null } = {},
) {
  const user = await createUser(overrides);
  const [wallet] = await db
    .insert(wallets)
    .values({ userId: user.id, balancePaise: overrides.balancePaise ?? 0 })
    .returning();
  return { user, wallet };
}

export async function createCategory(
  overrides: { department?: Department; name?: string } = {},
) {
  const name = overrides.name ?? "Milk";
  // Category names are unique (ignoring case) among live categories, so a
  // second call with the same name reuses the first category.
  const [existing] = await db
    .select()
    .from(productCategories)
    .where(sql`lower(${productCategories.name}) = ${name.toLowerCase()} AND ${productCategories.deletedAt} IS NULL`);
  if (existing) return existing;
  const [category] = await db
    .insert(productCategories)
    .values({
      department: overrides.department ?? "DAIRY",
      name,
      slug: `${name.toLowerCase().replace(/\s+/g, "-")}-${uniq()}`,
    })
    .returning();
  return category;
}

export async function createProduct(
  categoryId: string,
  overrides: { name?: string; unit?: string; subscribable?: boolean; kind?: "PACKAGED" | "LOOSE"; unitSizeMilli?: number } = {},
) {
  const name = overrides.name ?? "Cow Milk";
  const [product] = await db
    .insert(products)
    .values({
      categoryId,
      name,
      slug: `${name.toLowerCase().replace(/\s+/g, "-")}-${uniq()}`,
      unit: overrides.unit ?? "L",
      unitSizeMilli: overrides.unitSizeMilli ?? 1000,
      subscribable: overrides.subscribable ?? true,
      ...(overrides.kind ? { kind: overrides.kind } : {}),
    })
    .returning();
  return product;
}

export async function createShop(
  ownerId: string,
  overrides: {
    status?: "PENDING_APPROVAL" | "APPROVED" | "REJECTED" | "SUSPENDED" | "INACTIVE";
    shopType?: ShopTypeKey;
    classification?: "KESARI" | "GREEN" | null;
    name?: string;
    deliveryAvailable?: boolean;
    deliveryFeePaise?: number;
    freeDeliveryAbovePaise?: number | null;
    registrationFeePaise?: number | null;
    latitude?: number | null;
    longitude?: number | null;
    preparationTimeMinutes?: number;
  } = {},
) {
  const name = overrides.name ?? "Test Dairy";
  const [shop] = await db
    .insert(shops)
    .values({
      ownerId,
      name,
      slug: `${name.toLowerCase().replace(/\s+/g, "-")}-${uniq()}`,
      ownerName: "Owner",
      phone: "9999999999",
      addressLine1: "1 Test Road",
      city: "Pune",
      pincode: "411001",
      shopType: overrides.shopType ?? "DAIRY",
      status: overrides.status ?? "APPROVED",
      classification: overrides.classification ?? "KESARI",
      deliveryAvailable: overrides.deliveryAvailable ?? true,
      deliveryFeePaise: overrides.deliveryFeePaise ?? 0,
      freeDeliveryAbovePaise: overrides.freeDeliveryAbovePaise ?? null,
      registrationFeePaise:
        overrides.registrationFeePaise !== undefined
          ? overrides.registrationFeePaise
          : 500_000, // ₹5,000 — the fee used throughout the brief's examples
      latitude: overrides.latitude != null ? String(overrides.latitude) : null,
      longitude: overrides.longitude != null ? String(overrides.longitude) : null,
      preparationTimeMinutes: overrides.preparationTimeMinutes ?? 15,
    })
    .returning();
  return shop;
}

/**
 * Inserts an order row directly, bypassing checkout() — for tests that need a
 * specific status (e.g. WALLET_INSUFFICIENT) that only the subscription
 * engine normally produces, without exercising that whole engine to get
 * there. Money fields default to a simple ₹70 order with no delivery fee.
 */
export async function createOrder(
  userId: string,
  shopId: string,
  overrides: {
    status?: OrderStatus;
    subtotalPaise?: number;
    deliveryFeePaise?: number;
    taxPaise?: number;
    totalPaise?: number;
    paidAt?: Date | null;
    source?: "DIRECT" | "SUBSCRIPTION";
  } = {},
) {
  const subtotalPaise = overrides.subtotalPaise ?? 7000;
  const deliveryFeePaise = overrides.deliveryFeePaise ?? 0;
  const taxPaise = overrides.taxPaise ?? 0;
  const [order] = await db
    .insert(orders)
    .values({
      orderNumber: `TEST-${uniq()}`,
      userId,
      shopId,
      status: overrides.status ?? "PENDING",
      source: overrides.source ?? "DIRECT",
      subtotalPaise,
      deliveryFeePaise,
      taxPaise,
      totalPaise: overrides.totalPaise ?? subtotalPaise + deliveryFeePaise + taxPaise,
      paidAt: overrides.paidAt !== undefined ? overrides.paidAt : null,
    })
    .returning();
  return order;
}

/**
 * Inserts a delivery partner directly (bypassing registerDeliveryPartner's
 * geocoding call) so assignment/earnings tests can set up an approved,
 * positioned partner in one step.
 */
export async function createDeliveryPartner(
  userId: string,
  overrides: {
    status?: DeliveryPartnerStatus;
    vehicleType?: VehicleTypeKey;
    isOnline?: boolean;
    latitude?: number | null;
    longitude?: number | null;
    operatingRadiusKm?: number;
  } = {},
) {
  const [partner] = await db
    .insert(deliveryPartners)
    .values({
      userId,
      fullName: "Test Rider",
      mobile: "9876543210",
      // Owner, 07-Dec-2026: going Active / Ready needs an emergency contact (every rider registered before had one).
      emergencyContactName: "Sunita Kumar",
      emergencyContactMobile: "9822012345",
      vehicleType: overrides.vehicleType ?? "MOTORCYCLE",
      status: overrides.status ?? "APPROVED",
      isOnline: overrides.isOnline ?? false,
      // Gig worker flow: an online rider in these fixtures is Ready (gets offers).
      availability: overrides.isOnline ? "READY" : "OFFLINE",
      operatingRadiusKm: overrides.operatingRadiusKm ?? 5,
      lastLocationLatitude: overrides.latitude != null ? String(overrides.latitude) : null,
      lastLocationLongitude: overrides.longitude != null ? String(overrides.longitude) : null,
      lastLocationAt: overrides.latitude != null ? new Date() : null,
    })
    .returning();
  return partner;
}

/**
 * D-57: puts an identity document (SUBMITTED, as a rider's upload leaves it) on file
 * for a rider, so the application can be approved.
 */
export async function addRiderIdentityDocument(
  deliveryPartnerId: string,
  docType: "AADHAAR" | "PAN" | "DRIVING_LICENCE" | "OTHER" = "DRIVING_LICENCE",
) {
  const [image] = await db
    .insert(storedImages)
    .values({
      purpose: "RIDER_KYC_DOC",
      contentType: "image/webp",
      sizeBytes: 4,
      width: 1,
      height: 1,
      sha256: `test-${deliveryPartnerId}-${docType}`,
      data: Buffer.from("test"),
    })
    .returning({ id: storedImages.id });
  const [doc] = await db
    .insert(deliveryPartnerDocuments)
    .values({ deliveryPartnerId, docType, storedImageId: image.id })
    .returning();
  return doc;
}

/**
 * SM-002: marks a shop's seller documents VERIFIED (default: every document a
 * food shop needs), so a PENDING_APPROVAL shop reaches PAYMENT_PENDING /
 * VERIFIED and can be approved.
 */
export async function verifySellerDocuments(
  shopId: string,
  docTypes: ("PAN" | "GSTIN" | "UDYAM" | "FSSAI" | "SHOP_ACT")[] = ["PAN", "GSTIN", "SHOP_ACT", "FSSAI"],
) {
  for (const docType of docTypes) {
    await upsertRow(db, sellerVerifications, {
      keys: [sellerVerifications.shopId, sellerVerifications.docType],
      values: { shopId, docType, status: "VERIFIED", verifiedAt: new Date() },
      set: { status: "VERIFIED", verifiedAt: new Date() },
    });
  }
}

export async function createShopProduct(
  shopId: string,
  productId: string,
  overrides: {
    onlinePricePaise?: number | null;
    offlinePricePaise?: number | null;
    onlineSaleEnabled?: boolean;
    offlineSaleEnabled?: boolean;
    onlineStock?: number;
    trackInventory?: boolean;
    isActive?: boolean;
    isAvailable?: boolean;
  } = {},
) {
  const onlineEnabled = overrides.onlineSaleEnabled ?? true;
  // A listing is on sale only while the shop carries the product's category
  // (as migration 0038 backfilled for every existing listing).
  const [product] = await db.select({ categoryId: products.categoryId }).from(products).where(eq(products.id, productId));
  if (product) {
    await db.insert(shopProductCategories).values({ shopId, categoryId: product.categoryId }).onConflictDoNothing();
  }
  const [shopProduct] = await db
    .insert(shopProducts)
    .values({
      shopId,
      productId,
      onlineSaleEnabled: onlineEnabled,
      onlinePricePaise:
        overrides.onlinePricePaise !== undefined
          ? overrides.onlinePricePaise
          : onlineEnabled
            ? 7000
            : null,
      offlineSaleEnabled: overrides.offlineSaleEnabled ?? false,
      offlinePricePaise:
        overrides.offlinePricePaise !== undefined
          ? overrides.offlinePricePaise
          : (overrides.offlineSaleEnabled ?? false)
            ? 6500
            : null,
      onlineStock: overrides.onlineStock ?? 100,
      trackInventory: overrides.trackInventory ?? true,
      isActive: overrides.isActive ?? true,
      isAvailable: overrides.isAvailable ?? true,
    })
    .returning();
  return shopProduct;
}

/** Convenience: an approved dairy shop selling 1 L cow milk online at ₹70. */
export async function createStandardMilkSetup(
  options: { customerBalancePaise?: number } = {},
) {
  const { user: customer, wallet } = await createUserWithWallet({
    balancePaise: options.customerBalancePaise ?? 500_000,
  });
  const owner = await createUser({ role: "SHOP_OWNER" });
  const category = await createCategory({ department: "DAIRY", name: "Milk" });
  const product = await createProduct(category.id, {
    name: "Cow Milk",
    unit: "L",
    subscribable: true,
  });
  const shop = await createShop(owner.id, { status: "APPROVED" });
  const shopProduct = await createShopProduct(shop.id, product.id, {
    onlinePricePaise: 7000,
    offlinePricePaise: 6500,
    onlineSaleEnabled: true,
    offlineSaleEnabled: true,
    onlineStock: 1000,
  });
  return { customer, wallet, owner, category, product, shop, shopProduct };
}

/** A minimal real payments row — voucher_redemptions.payment_id is a real FK. */
export async function createPayment(
  userId: string,
  overrides: { amountPaise?: number; status?: "CREATED" | "SUCCESS" } = {},
) {
  const [payment] = await db
    .insert(payments)
    .values({
      userId,
      gatewayOrderId: `mock_order_${uniq()}`,
      amountPaise: overrides.amountPaise ?? 100_000,
      status: overrides.status ?? "SUCCESS",
    })
    .returning();
  return payment;
}

export async function createVoucher(
  overrides: {
    name?: string;
    code?: string;
    bonusPercent?: number;
    minimumTopupPaise?: number;
    maximumBonusPaise?: number | null;
    startDate?: string;
    endDate?: string;
    usageLimit?: number | null;
    perCustomerLimit?: number;
    totalBudgetPaise?: number | null;
    status?: "DRAFT" | "ACTIVE" | "PAUSED" | "EXPIRED" | "BUDGET_EXHAUSTED";
    createdBy?: string | null;
  } = {},
) {
  const [voucher] = await db
    .insert(vouchers)
    .values({
      name: overrides.name ?? "Test Voucher",
      code: overrides.code ?? `TEST${uniq().toUpperCase().replace(/[^A-Z0-9]/g, "")}`,
      applyMode: "CODE",
      bonusPercent: overrides.bonusPercent ?? 10,
      minimumTopupPaise: overrides.minimumTopupPaise ?? 0,
      maximumBonusPaise: overrides.maximumBonusPaise ?? null,
      startDate: overrides.startDate ?? "2020-01-01",
      endDate: overrides.endDate ?? "2099-12-31",
      usageLimit: overrides.usageLimit ?? null,
      perCustomerLimit: overrides.perCustomerLimit ?? 1,
      totalBudgetPaise: overrides.totalBudgetPaise ?? null,
      status: overrides.status ?? "ACTIVE",
      createdBy: overrides.createdBy ?? null,
    })
    .returning();
  return voucher;
}

/** The shop carries this product category, so it sees (and may sell) the category's products. */
export async function linkShopCategory(shopId: string, categoryId: string) {
  await db.insert(shopProductCategories).values({ shopId, categoryId }).onConflictDoNothing();
}

/**
 * Delivery codes are stored only as a hash and emailed to the customer, so a
 * test cannot read one back. This replaces a started drop's code with a known
 * one (hashed exactly as the service does) and returns it.
 */
export async function setDeliveryCode(deliveryOrderId: string, code = "2468"): Promise<string> {
  await db
    .update(deliveryOrders)
    .set({ deliveryOtpHash: hashDeliveryCode(deliveryOrderId, code), deliveryOtp: null })
    .where(eq(deliveryOrders.id, deliveryOrderId));
  return code;
}

/**
 * Gig worker flow: tests about something else than the verification gate let
 * approved riders go Active / Ready without KYC and police verification.
 */
export async function openRiderAvailabilityGate(): Promise<void> {
  const admin = await createUser({ role: "ADMIN" });
  await setRule("riderVerification", { gateAvailability: false }, { id: admin.id, role: "ADMIN" });
}

/** Gig worker flow: tests about something else than zoning use the shop-only radius of before. */
export async function turnRiderZoningOff(): Promise<void> {
  const admin = await createUser({ role: "ADMIN" });
  await setRule("riderZoning", { enabled: false }, { id: admin.id, role: "ADMIN" });
}

/** Every detail the registration API asks for (gig worker flow, features 1 and 4). */
export const FULL_RIDER_REGISTRATION = {
  email: "rider@example.test",
  dateOfBirth: "1995-04-12",
  gender: "MALE" as const,
  addressLine: "Flat 4, Shivaji Nagar, Near Bus Stand",
  addressCity: "Pune",
  addressPincode: "411005",
  vehicleRegistrationNumber: "MH12 AB 1234",
  emergencyContactName: "Sunita Kumar",
  emergencyContactMobile: "9822012345",
  latitude: 18.53,
  longitude: 73.85,
};
