/**
 * Database schema — Everything for Everyone, Everywhere.
 *
 * Conventions enforced across every table:
 *  - Money is ALWAYS integer paise (bigint). ₹70.00 → 7000. Never a float.
 *  - Quantity is ALWAYS integer milli-units (thousandths). 2 L → 2000, 0.5 L → 500.
 *  - Financial rows (wallet_transactions, order_items) are immutable once written.
 */
import type { PackOption } from "@/lib/pack-options";
import { sql } from "drizzle-orm";
import {
  DISPUTE_LEVELS,
  DISPUTE_OUTCOMES,
  DISPUTE_REASONS,
  DISPUTE_STATUSES,
  ESCALATION_TRIGGERS,
} from "@/lib/dispute-states";
import { RETURN_CONDITIONS, RETURN_REASONS, RETURN_STATUSES, PICKUP_STATUSES } from "@/lib/return-states";
import { SELLER_DOC_TYPES, SELLER_VERIFICATION_STATUSES } from "@/lib/kyc/doc-formats";
import {
  RIDER_LIFECYCLE_STATUSES,
  SHOP_LIFECYCLE_STATUSES,
  SUBSCRIPTION_LIFECYCLE_STATUSES,
} from "@/lib/status-models";
import {
  BOOK_ACCOUNTS,
  CAPTURE_KINDS,
  CAPTURE_SOURCES,
  CAPTURE_STATUSES,
  EXPENSE_CATEGORIES,
  EXTRACTION_ENGINES,
  FILING_FREQUENCIES,
  GST_LINK_STATUSES,
  ITC_STATUSES,
  PARTY_KINDS,
  PAYMENT_MODES,
  PORTAL_IMPORT_SOURCES,
  PORTAL_RETURN_TYPES,
  RECON_STATUSES,
  STOCK_MOVEMENT_TYPES,
  STOCK_SOURCE_TYPES,
  VALUATION_METHODS,
  VOUCHER_TYPES,
} from "@/lib/accounts/constants";
import type { ShopTypeKey } from "@/lib/shop-types";
import { SCHEME_ASSIGNMENT_SOURCES, SCHEME_ASSIGNMENT_STATUSES, SCHEME_CATEGORIES, SCHEME_STATUSES, SCHEME_VERSION_STATUSES, type SchemeTerms } from "@/lib/dealer-schemes";
import { DEALER_BANK_STATUSES, DEALER_CODE_KINDS, DEALER_CODE_STATUSES, DEALER_DOC_TYPES, DEALER_STATUSES, DEALER_TYPES } from "@/lib/dealers";
import { TERRITORY_FEE_METHODS, TERRITORY_FEE_STATUSES, TERRITORY_STATUSES } from "@/lib/territory-dealers";
import {
  COMMISSION_ENTRY_TYPES,
  DEALER_COMMISSION_MODELS,
  SHOP_REFERRAL_STATUSES,
  TEAM_REQUEST_STATUSES,
  TEAM_ROLES,
  TIER_PLAN_STATUSES,
} from "@/lib/dealer-tiers";
import {
  IMPORT_JOB_STATUSES,
  IMPORT_MATCH_TYPES,
  IMPORT_ROW_ACTIONS,
  IMPORT_ROW_STATUSES,
  IMPORT_SOURCE_FORMATS,
  INVENTORY_MODES,
  type ImportCounts,
  type ImportRowPlan,
} from "@/lib/product-import";
import { SUBSCRIPTION_DELIVERY_STATUSES } from "@/lib/subscription-deliveries";
import { PERIODICAL_KINDS, PERIODICAL_PUBLICATIONS } from "@/lib/periodicals";
import { PLAN_KINDS, PLAN_SLOTS } from "@/lib/subscription-plans";
import {
  CONSULT_BOOKING_KINDS,
  CONSULT_BOOKING_STATUSES,
  CONSULT_DOC_STATUSES,
  CONSULT_FEE_TYPES,
  CONSULT_MODES,
  CONSULT_OFFLINE_METHODS,
  CONSULT_PAYMENT_MODES,
  CONSULT_PAYMENT_STATUSES,
  CONSULT_PROFILE_STATUSES,
  CONSULT_REFUND_STATUSES,
  CONSULT_REQUIRED_DOCS,
  CONSULT_TIME_OFF_KINDS,
  CONSULT_VERIFICATION_STATUSES,
  type ConsultMode,
} from "@/lib/consult/constants";
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  customType,
  date,
  doublePrecision,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  serial,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

/**
 * A stock figure in sellable units with three decimals (D-95): whole for
 * packaged goods, up to 0.001 for loose ones (src/lib/stock-quantity.ts). Read
 * as a number; the stock ledger holds the same figure ×1000 as qty_milli.
 */
const stockUnits = (name: string) => numeric(name, { precision: 14, scale: 3, mode: "number" });

/* ------------------------------------------------------------------ enums */

export const userRoleEnum = pgEnum("user_role", [
  "CUSTOMER",
  "SHOP_OWNER",
  "OPERATOR",
  "ADMIN",
  "DELIVERY_PARTNER",
  /** Wave 1 skeleton (GS-002): customer capabilities only until the society
   * entity and its scoped permissions land (Wave 8, decision D5). */
  "SOCIETY_ADMIN",
  "OPERATOR_LIMITED", // batch-2026-10 WS-D (F8.4.2: onboards shops for their owners; own shops only)
  "DEALER", // docs/dealer-programme (0101): authorised dealers and their salespeople; own records only
  "CA", // gap report D4 (0140): the Chartered Accountant — TDS settings and reports, read-only payouts
  // docs/rbac (0170, RBAC v2): internal staff roles. Additive enum values; each area is behind an rbac_v2_* flag.
  "ACCOUNTANT", // maker for journal entries and rate proposals; the CA is the checker
  "SUPPORT_MANAGER", // owns the support queue and the Support team
  "SUPPORT_USER", // works assigned tickets and shops; proposes changes the shop owner approves
  "OPERATIONS_MANAGER", // owns shop / customer onboarding and the Operations team
  "OPERATIONS_USER", // field and digital onboarding (OPERATOR_LIMITED's work plus tasks, zones, customer assists)
  // docs/dealer-platform (0181): dealership & franchise staff roles (owner decision D9; assigned by an admin).
  "BUSINESS_ADMIN", // schemes, dealers, territories, commission rules
  "DEALERSHIP_MANAGER", // dealer approvals, territory allocation, scheme drafts
  "FINANCE_ADMIN", // payouts, settlements, refunds, commission adjustments
  "REGIONAL_ADMIN", // dealer approvals and suspensions in his own states / districts
  "AUDITOR", // reads everything dealer-related, the audit log included
  "READ_ONLY", // reads the dealer platform's screens
]);

/**
 * Lifecycle summaries (feature F1, lib/status-models.ts). Derived from the
 * detailed status columns by a database trigger (migration 0042) — never
 * written by application code.
 */
export const shopLifecycleStatusEnum = pgEnum("shop_lifecycle_status", SHOP_LIFECYCLE_STATUSES);
export const riderLifecycleStatusEnum = pgEnum("rider_lifecycle_status", RIDER_LIFECYCLE_STATUSES);
export const subscriptionLifecycleStatusEnum = pgEnum("subscription_lifecycle_status", SUBSCRIPTION_LIFECYCLE_STATUSES);

export const userStatusEnum = pgEnum("user_status", [
  "ACTIVE",
  "SUSPENDED",
  "DELETED",
  // docs/account-deletion-2026-11 (0199): the person asked to delete the account; hidden during the
  // cooling-off period (rule accountDeletion.coolingOffDays), then anonymised to DELETED.
  "PENDING_DELETION",
]);

export const shopStatusEnum = pgEnum("shop_status", [
  "PENDING_APPROVAL",
  "APPROVED",
  "REJECTED",
  "SUSPENDED",
  "INACTIVE",
]);

/**
 * Shop types are plain text keys, not a database enum, so staff can add a type
 * from the admin screen without a migration (migration 0097). The built-in
 * types live in `src/lib/shop-types.ts`; types staff add are rows of
 * `shop_types`. A key is valid when it is one of those two.
 */
export const shopTypeColumn = (name: string) => text(name).$type<ShopTypeKey>();

/** Operator/Admin-controlled quality classification. Shop owners cannot change this. */
export const classificationEnum = pgEnum("shop_classification", [
  "KESARI",
  "GREEN",
]);

/**
 * GST registration status (marketplace GST-readiness follow-up). Not every
 * shop is GST-registered, and GST registration itself is never assumed or
 * invented — a shop starts UNKNOWN until the owner actively says one way or
 * the other. PENDING_VERIFICATION means a GSTIN was submitted but no
 * verification provider is configured yet, so an admin confirms it by hand
 * (see gst-pan-verification.ts) — this is never silently treated as
 * REGISTERED.
 */
export const gstStatusEnum = pgEnum("gst_status", [
  "UNKNOWN",
  "NOT_REGISTERED",
  "PENDING_VERIFICATION",
  "REGISTERED",
  "COMPOSITION",
  "VERIFICATION_FAILED",
]);

/** Mirrors gstStatusEnum's verification states for PAN — a separate credential, verified independently. */
export const panStatusEnum = pgEnum("pan_status", [
  "UNKNOWN",
  "PENDING_VERIFICATION",
  "VERIFIED",
  "VERIFICATION_FAILED",
]);

/** Provenance for a GST/PAN status — same shape as shops.locationSource, for the same audit reason. */
export const identityVerificationSourceEnum = pgEnum("identity_verification_source", [
  "PROVIDER_VERIFIED",
  "SELF_DECLARED",
  "ADMIN_VERIFIED",
]);

/**
 * Which shop type a product category belongs to (a shop type key, text like
 * `shops.shop_type`): a catalogue category is always scoped to one shop type
 * (e.g. "Milk" → DAIRY, "Rice" → GROCERY_KIRANA).
 */
export type Department = ShopTypeKey;

/**
 * Order lifecycle. Mapping to the approved state machine (workbook "State
 * Machines", decision D8 — extended additively, never renamed):
 *   DRAFT            = the cart (no order row exists yet)
 *   PAYMENT_PENDING  = PENDING / WALLET_INSUFFICIENT / PAYMENT_FAILED
 *   PAID+SHOP_PENDING= CONFIRMED (paid, waiting for the shop to accept)
 *   ACCEPTED → PREPARING (pick & pack) → READY → ASSIGNED (rider accepted)
 *   → PICKED_UP → OUT_FOR_DELIVERY → DELIVERED
 *   exceptions: CANCELLED, FAILED (delivery failed), RETURNED (back at the
 *   shop), REFUND_PENDING/REFUNDED, DISPUTED.
 * Transitions live in lib/state-machines.ts ORDER_TRANSITIONS; values added
 * after the first release are appended at the end (Postgres enum order).
 */
export const orderStatusEnum = pgEnum("order_status", [
  "PENDING",
  "CONFIRMED",
  "PREPARING",
  "READY",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "CANCELLED",
  "PAYMENT_FAILED",
  "WALLET_INSUFFICIENT",
  "REFUND_PENDING",
  "REFUNDED",
  "ACCEPTED",
  "ASSIGNED",
  "PICKED_UP",
  "FAILED",
  "RETURNED",
  "DISPUTED",
]);

/**
 * Per-line fulfilment (Slice 3, GS-035/036): picking, and substitution when
 * the shop cannot supply a line. SUBSTITUTION_PROPOSED waits for the
 * customer; REMOVED lines are refunded to the wallet.
 */
export const orderItemFulfilmentEnum = pgEnum("order_item_fulfilment", [
  "PENDING",
  "PICKED",
  "SUBSTITUTION_PROPOSED",
  "SUBSTITUTED",
  "REMOVED",
]);

export const orderSourceEnum = pgEnum("order_source", [
  "DIRECT",
  "SUBSCRIPTION",
]);

/**
 * Who the order is for (Wave 1, RBAC-002 decision): a person buying for
 * themselves, or an approved shop buying for its business. Kept as separate
 * flows — B2B needs ORDER_PLACE_B2B and a `buyerShopId`, and is listed apart
 * from personal orders.
 */
export const orderTypeEnum = pgEnum("order_type", ["PERSONAL", "B2B"]);

/**
 * How an order is paid (GS-030). WALLET is charged at checkout; COD is
 * collected in cash at the door (by the rider, or the shop when it delivers
 * itself) and only then counts as paid.
 */
export const paymentMethodEnum = pgEnum("payment_method", [
  "WALLET",
  "COD",
  /** batch-2026-10 WS-A (F1.7.3): paid at a payment gateway (UPI / card / netbanking); rule onlinePayments. */
  "ONLINE",
]);

/* -------------------------------------------------------- delivery windows
 * (delivery-system Part 58 follow-up, Slice C). Fixed set for Phase 1 per
 * the brief ("initially support 30/60/scheduled") — true admin-defined
 * custom windows are Phase 2/3. Nullable on `orders`: existing orders and
 * any checkout that doesn't pick a window are unaffected. */
export const deliveryWindowEnum = pgEnum("delivery_window", [
  "EXPRESS_30",
  "STANDARD_60",
  "SCHEDULED",
]);

export const paymentStatusEnum = pgEnum("payment_status", [
  "CREATED",
  "PENDING",
  "SUCCESS",
  "FAILED",
  "REFUNDED",
]);

export const walletTxnTypeEnum = pgEnum("wallet_txn_type", [
  "TOP_UP",
  "PRODUCT_PURCHASE",
  "SUBSCRIPTION_DEDUCTION",
  "REFUND",
  "PROMOTIONAL_CREDIT",
  "MANUAL_CREDIT",
  "MANUAL_DEBIT",
  "REVERSAL",
]);

export const walletTxnStatusEnum = pgEnum("wallet_txn_status", [
  "COMPLETED",
  "REVERSED",
]);

export const subscriptionStatusEnum = pgEnum("subscription_status", [
  "ACTIVE",
  "PAUSED",
  "CANCELLED",
  "COMPLETED",
  "PAYMENT_PENDING",
  /** SM-004: saved but not started — nothing generated or charged. */
  "DRAFT",
  /** SM-004: term about to end, or the wallet will not cover the next delivery. */
  "RENEWAL_PENDING",
]);

/** SM-004 per-delivery status: SCHEDULED / SKIPPED, then the day's order status (lib/subscription-deliveries.ts). */
export const subscriptionDeliveryStatusEnum = pgEnum("subscription_delivery_status", SUBSCRIPTION_DELIVERY_STATUSES);

export const subscriptionFrequencyEnum = pgEnum("subscription_frequency", [
  "DAILY",
  "WEEKLY",
  /** On chosen days of the month (`month_days`, 1–28): monthly and fortnightly periodicals (migration 0152). */
  "MONTHLY",
]);

/** A per-date deviation from the standing subscription quantity. */
export const overrideTypeEnum = pgEnum("override_type", ["QUANTITY", "SKIP"]);

export const notificationChannelEnum = pgEnum("notification_channel", [
  "IN_APP",
  "EMAIL",
  "SMS",
  "PUSH",
  "WHATSAPP",
]);

/* ------------------------------------- registration, fees & price approval */

/**
 * Lifecycle of a proposed price change. A request is only ever created for a
 * change that needs someone else's consent — an owner editing their own price
 * writes straight through and never lands here.
 */
export const priceRequestStatusEnum = pgEnum("price_request_status", [
  "PENDING",
  "APPROVED",
  "REJECTED",
  /** A newer request for the same product superseded this one before decision. */
  "SUPERSEDED",
  "CANCELLED",
]);

/** Who originated a price change, for audit and for the owner's review screen. */
export const priceRequestSourceEnum = pgEnum("price_request_source", [
  "SHOP_OWNER",
  "OPERATOR",
  "ADMIN",
]);

export const excelUploadTypeEnum = pgEnum("excel_upload_type", [
  "GOODS",
  "PRICES",
]);

/**
 * An upload is VALIDATED (parsed, previewed, nothing written) before it can be
 * APPLIED. This two-step is what stops a bad sheet corrupting live prices (§21).
 */
export const excelUploadStatusEnum = pgEnum("excel_upload_status", [
  "VALIDATED",
  "APPLIED",
  "CANCELLED",
  "FAILED",
]);

/** Per-row verdict from Excel validation. Only VALID/NO_CHANGE rows are applied. */
export const excelRowStatusEnum = pgEnum("excel_row_status", [
  "VALID",
  "NO_CHANGE",
  "INVALID_PRICE",
  "DUPLICATE",
  "NOT_FOUND",
  "MISSING_FIELD",
  /** GOODS upload only: no code/name match anywhere — a new product will be created. */
  "NEW_PRODUCT",
]);

/** Registration-fee settlement state for one shop (§4.2). */
export const feePaymentStatusEnum = pgEnum("fee_payment_status", [
  "PENDING",
  "PARTIALLY_PAID",
  "PAID",
  "REFUNDED",
  "CANCELLED",
]);

export const shopPaymentTypeEnum = pgEnum("shop_payment_type", [
  "REGISTRATION_FEE",
  "RENEWAL",
  "ADJUSTMENT",
  "REFUND",
  "REVERSAL",
]);

export const shopPaymentMethodEnum = pgEnum("shop_payment_method", [
  "CASH",
  "UPI",
  "BANK_TRANSFER",
  "CARD",
  "CHEQUE",
  "RAZORPAY",
  "OTHER",
  /** Module 3: the fee paid online at self-registration (Cashfree, webhook-confirmed). */
  "CASHFREE",
  "ONLINE", // batch-2026-10 WS-D: a fee captured through the payment-intent gateway (F1.7.3)
  "PAYOUT_DEDUCTION", // 0229 (docs/fee-pay-later-2026-11): a "pay later" fee taken out of the shop's payout
]);

export const referralStatusEnum = pgEnum("referral_status", [
  "ACTIVE",
  "INACTIVE",
  "EXPIRED",
]);

/**
 * Central-catalogue visibility for a product a SHOP_OWNER created (§ product
 * management brief). ACTIVE/INACTIVE already exist via `products.isActive` and
 * soft-delete, so this enum covers only the approval dimension — mirrors the
 * PENDING_APPROVAL/APPROVED/REJECTED vocabulary `shops.status` already uses.
 */
export const productApprovalStatusEnum = pgEnum("product_approval_status", [
  "PENDING_APPROVAL",
  "APPROVED",
  "REJECTED",
]);

/* ------------------------------------------- product master (marketplace
 * Product Master / Inventory brief). A kirana genuinely sells both packaged
 * FMCG (branded, GTIN-carrying, printed MRP) and loose goods (rice by the
 * kilo, vegetables) that have none of those. `kind` is what makes the
 * difference explicit rather than leaving every identity field
 * mysteriously null: LOOSE legitimately has no GTIN, brand or MRP, so the
 * service layer only demands an MRP for PACKAGED. */
export const productKindEnum = pgEnum("product_kind", ["PACKAGED", "LOOSE"]);

/** Where a master MRP came from. Provenance matters because §13 forbids a shop owner silently overwriting a verified value. */
export const mrpSourceEnum = pgEnum("mrp_source", [
  "GS1",
  "BRAND",
  "ADMIN",
  "IMPORT",
  "API",
  "SELLER_SUBMITTED",
]);

export const mrpVerificationStatusEnum = pgEnum("mrp_verification_status", [
  "UNVERIFIED",
  "PENDING_VERIFICATION",
  "VERIFIED",
  "DISPUTED",
]);

/** Raised against a shop_product when stock crosses its own configured threshold. */
export const stockAlertTypeEnum = pgEnum("stock_alert_type", [
  "LOW_STOCK",
  "OUT_OF_STOCK",
  "REORDER",
]);

export const stockAlertStatusEnum = pgEnum("stock_alert_status", [
  "OPEN",
  "ACKNOWLEDGED",
  "RESOLVED",
]);

/**
 * Voucher lifecycle (§21). EXPIRED and BUDGET_EXHAUSTED are computed states —
 * nothing ever writes them directly except the redemption engine flipping
 * BUDGET_EXHAUSTED the moment a redemption exhausts the budget; expiry is
 * derived from `end_date` at read time so a voucher is never "deleted",
 * matching §21's "maintain historical records".
 */
export const voucherStatusEnum = pgEnum("voucher_status", [
  "DRAFT",
  "ACTIVE",
  "PAUSED",
  "EXPIRED",
  "BUDGET_EXHAUSTED",
]);

export const voucherApplyModeEnum = pgEnum("voucher_apply_mode", [
  "CODE",
  "AUTO_APPLY",
]);

export const voucherRedemptionStatusEnum = pgEnum("voucher_redemption_status", [
  "PENDING",
  "APPLIED",
  "REVERSED",
  "REJECTED",
]);

export const voucherUploadStatusEnum = pgEnum("voucher_upload_status", [
  "VALIDATED",
  "APPLIED",
  "CANCELLED",
]);

export const voucherUploadRowStatusEnum = pgEnum("voucher_upload_row_status", [
  "VALID",
  "DUPLICATE_IN_FILE",
  "DUPLICATE_EXISTING",
  "INVALID",
]);

/**
 * Grievance redressal (Part 58 — Information Technology Rules 2021, Rule
 * 3(2): an intermediary must acknowledge a complaint within 24 hours and
 * dispose of it within 15 days). Deliberately a plain status ladder, not a
 * generic support-ticket system — this table's whole purpose is to be the
 * thing a Grievance Officer can point to as their compliance record.
 */
export const grievanceStatusEnum = pgEnum("grievance_status", [
  "OPEN",
  "IN_PROGRESS",
  "RESOLVED",
  "CLOSED",
]);

export const grievanceCategoryEnum = pgEnum("grievance_category", [
  "PAYMENT",
  "WALLET",
  "ORDER",
  "SUBSCRIPTION",
  "SELLER",
  "PRODUCT",
  "PRIVACY",
  "OTHER",
]);

/** What a user consented to, and to which version — the DPDPA-relevant trail. */
export const consentTypeEnum = pgEnum("consent_type", [
  "TERMS_AND_PRIVACY",
  "MARKETING_COMMUNICATIONS",
  // docs/customer-whatsapp-2026-11 (0193): order, payment and delivery updates on WhatsApp (opt-in, STOP / START).
  "WHATSAPP_NOTIFICATIONS",
  // docs/seller-undertaking-2026-11 (0209): a shop owner's undertaking to supply only fresh, non-expired,
  // compliant goods, and their acceptance of the Seller Terms — each with its own version.
  "SELLER_GOODS_UNDERTAKING",
  "SELLER_TERMS",
]);

/* ------------------------------------------------- auth (Auth.js managed) */

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name"),
    email: text("email").notNull(),
    emailVerified: timestamp("email_verified", { withTimezone: true }),
    image: text("image"),
    phone: text("phone"),
    /**
     * Normalised E.164 number ("+919876543210") used for mobile login lookup.
     * `phoneVerifiedAt` is set only when possession of the number is proven
     * (an SMS code); an email-OTP login never sets it.
     */
    phoneE164: text("phone_e164"),
    phoneVerifiedAt: timestamp("phone_verified_at", { withTimezone: true }),
    gender: text("gender", { enum: ["MALE", "FEMALE", "OTHER"] }),
    /** Set when the user saves the first-time details form; until then they are prompted after each sign-in. */
    profileCompletedAt: timestamp("profile_completed_at", { withTimezone: true }),
    /**
     * Module 3: the account was created at shop self-registration from a
     * mobile number alone, so `email` is a placeholder no mail can reach
     * (sign-in codes go by SMS instead) until the owner adds a real one.
     */
    emailPlaceholder: boolean("email_placeholder").notNull().default(false),
    /**
     * docs/guest-checkout-2026-11 (0192): the account was created by guest
     * checkout (contact + one-time code at the cart, no sign-up form). It is a
     * normal customer account in every other way; the flag only adds the
     * "track without signing in" link to its order e-mails.
     */
    guestCreated: boolean("guest_created").notNull().default(false),
    /**
     * docs/dual-auth-2026-11 (0219, flag dual_auth): the account has only one verified factor (mobile by SMS code,
     * or a real e-mail by code / link / Google). It can browse; orders, shop / dealer features and withdrawals ask
     * for the missing factor first. Cleared as soon as both are verified.
     */
    needsSecondFactor: boolean("needs_second_factor").notNull().default(false),
    needsSecondFactorSince: timestamp("needs_second_factor_since", { withTimezone: true }),
    /** 0219: last reminder (in-app + SMS) to a mobile-only shop owner to add and verify an e-mail. */
    secondFactorRemindedAt: timestamp("second_factor_reminded_at", { withTimezone: true }),
    /**
     * docs/flows-v3/wave5.md (0224, flag flow_f18): sessions signed in before this time are ended on their next
     * request (sign out on all devices after an account recovery). Null = no marker.
     */
    sessionsValidAfter: timestamp("sessions_valid_after", { withTimezone: true }),
    /**
     * Module 6 (migration 0194): language last chosen on the EN / हिं / मरा
     * switch — "en", "hi" or "mr"; null = never chosen (English). The gk_lang
     * cookie wins; this is the fallback on a new device and the language of
     * the person's in-app / e-mail notifications.
     */
    preferredLang: text("preferred_lang"),
    /** 0267: a further account on a listed shared mobile. Set by a database trigger, never by the application. */
    phoneShared: boolean("phone_shared").notNull().default(false),
    // Role is server-owned. It is never read from a request body.
    role: userRoleEnum("role").notNull().default("CUSTOMER"),
    status: userStatusEnum("status").notNull().default("ACTIVE"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("users_email_unique").on(t.email),
    uniqueIndex("users_phone_e164_unique")
      .on(t.phoneE164)
      .where(sql`${t.phoneE164} IS NOT NULL AND ${t.deletedAt} IS NULL AND NOT ${t.phoneShared}`),
  ],
);

/**
 * Admin-tunable business rules (OTP limits, matching retries, earnings slots,
 * return windows, suspension policy...). One JSON document per key; the code
 * carries the defaults, so an absent row simply means "use the default".
 * Every change is audited (services/settings.ts).
 */
export const platformSettings = pgTable("platform_settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").$type<unknown>().notNull(),
  updatedBy: uuid("updated_by").references(() => users.id),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * One-time codes for mobile login. Only a salted HMAC of the code is stored.
 * `userId` is null when the number matched no account: the request still
 * behaves identically from the outside (no account enumeration) but nothing
 * is ever sent for it.
 */
export const loginOtps = pgTable(
  "login_otps",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
    /** Mobile number the code was requested with, if any. */
    phoneE164: text("phone_e164"),
    /** Address the code was sent to; codes are looked up by it. Null only on rows from before email login. */
    email: text("email"),
    purpose: text("purpose", { enum: ["LOGIN", "EMAIL_CHANGE", "SHOP_REGISTRATION", "SHOP_ONBOARDING_CONSENT" /* batch-2026-10 WS-D */, "SHOP_EMAIL" /* 0120: a shop email other than the account's */, "RIDER_BANK_CHANGE", "RIDER_WITHDRAWAL" /* 0124 */, "GUEST_MOBILE", "ORDER_TRACK" /* 0184 guest checkout */, "ACCOUNT_DELETE" /* 0183 */, "LOGIN_SMS", "CHECKOUT" /* 0205: SMS second factor, checkout step-up */, "LEGAL_ESIGN" /* 0212: seller agreements e-signature */, "LOGIN_EMAIL", "STEP_UP_SMS", "STEP_UP_EMAIL", "DUAL_VERIFY_SMS", "DUAL_VERIFY_EMAIL" /* 0219 dual_auth */, "RECOVERY_EMAIL", "RECOVERY_SMS", "RECOVERY_NEW_EMAIL", "RECOVERY_NEW_SMS", "PHONE_LINK", "ACCOUNT_DELETE_SMS" /* 0222 flow_f18 */, "DUAL_VERIFY_EMAIL_LINK" /* login & auth 27-Nov-2026: e-mail verified by link, no migration (text column) */] }).notNull().default("LOGIN"),
    channel: text("channel", { enum: ["EMAIL", "SMS"] }).notNull(),
    codeHash: text("code_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull(),
    /** Set when the code was used, or when a newer code replaced it. */
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
    supersededAt: timestamp("superseded_at", { withTimezone: true }),
    /**
     * 0205 (docs/sms-2fa-2026-11): a verified CHECKOUT code is a one-time pass for one order;
     * the checkout request that used it. A retry of the same request may use it again.
     */
    stepUpRequestId: text("step_up_request_id"),
    ipAddress: text("ip_address"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("login_otps_phone_created_idx").on(t.phoneE164, t.createdAt),
    index("login_otps_email_created_idx").on(t.email, t.createdAt),
    index("login_otps_user_idx").on(t.userId),
    check("login_otps_identifier_present", sql`${t.phoneE164} IS NOT NULL OR ${t.email} IS NOT NULL`),
  ],
);

/**
 * Mailbox rotation (drizzle/0158_email_mailbox_sends.sql; src/server/email/mailbox-pool.ts):
 * one row per e-mail a pool mailbox sent (SENT) or Hostinger refused for it
 * (REFUSED: sending limit, or a wrong password). Counted over the last 24
 * hours to pick the mailbox; rows older than two days are deleted hourly.
 * Holds no recipient and no message content.
 */
export const emailMailboxSends = pgTable(
  "email_mailbox_sends",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** The sending mailbox's address. */
    mailbox: text("mailbox").notNull(),
    outcome: text("outcome", { enum: ["SENT", "REFUSED"] }).notNull(),
    /** For REFUSED: the server's reply, shortened. */
    detail: text("detail"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("email_mailbox_sends_mailbox_created_idx").on(t.mailbox, t.createdAt),
    index("email_mailbox_sends_created_idx").on(t.createdAt),
    check("email_mailbox_sends_outcome", sql`${t.outcome} IN ('SENT', 'REFUSED')`),
  ],
);

export const accounts = pgTable(
  "accounts",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    provider: text("provider").notNull(),
    providerAccountId: text("provider_account_id").notNull(),
    refresh_token: text("refresh_token"),
    access_token: text("access_token"),
    expires_at: integer("expires_at"),
    token_type: text("token_type"),
    scope: text("scope"),
    id_token: text("id_token"),
    session_state: text("session_state"),
  },
  (t) => [
    primaryKey({ columns: [t.provider, t.providerAccountId] }),
    index("accounts_user_idx").on(t.userId),
  ],
);

export const sessions = pgTable(
  "sessions",
  {
    sessionToken: text("session_token").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expires: timestamp("expires", { withTimezone: true }).notNull(),
  },
  (t) => [index("sessions_user_idx").on(t.userId)],
);

export const verificationTokens = pgTable(
  "verification_tokens",
  {
    identifier: text("identifier").notNull(),
    token: text("token").notNull(),
    expires: timestamp("expires", { withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.identifier, t.token] })],
);

/**
 * Sessions ended by Sign out (TC-AUTH-034). Sessions are stateless Auth.js
 * JWTs, so a copy of the cookie taken before signing out would otherwise keep
 * working until it expires; every request refuses a token whose session id is
 * listed here (src/server/auth-sessions.ts). A row is kept until every copy of
 * that token has expired, then the auth-housekeeping job deletes it.
 */
export const revokedSessions = pgTable(
  "revoked_sessions",
  {
    /** The token's `sid` (or, for a token issued before session ids, its `jti`). */
    sessionId: text("session_id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (t) => [index("revoked_sessions_expires_idx").on(t.expiresAt)],
);

/* -------------------------------------------------- roles & permissions */
/**
 * The capability matrix lives in code (authz/permissions.ts) for fast, typed checks.
 * These tables mirror it so permissions are inspectable/reportable from the database
 * and so future per-user grants can be layered on without a schema change.
 */

export const roles = pgTable("roles", {
  key: userRoleEnum("key").primaryKey(),
  label: text("label").notNull(),
  description: text("description"),
});

export const permissions = pgTable("permissions", {
  key: text("key").primaryKey(),
  description: text("description").notNull(),
});

export const rolePermissions = pgTable(
  "role_permissions",
  {
    roleKey: userRoleEnum("role_key")
      .notNull()
      .references(() => roles.key, { onDelete: "cascade" }),
    permissionKey: text("permission_key")
      .notNull()
      .references(() => permissions.key, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.roleKey, t.permissionKey] })],
);

/* ------------------------------------------------------------ addresses */

export const addresses = pgTable(
  "addresses",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    label: text("label"),
    /** Who receives the delivery, when not the account holder. */
    recipientName: text("recipient_name"),
    recipientPhone: text("recipient_phone"),
    addressType: text("address_type", { enum: ["HOME", "WORK", "OTHER"] })
      .notNull()
      .default("OTHER"),
    line1: text("line1").notNull(),
    line2: text("line2"),
    area: text("area"),
    city: text("city").notNull(),
    state: text("state"),
    pincode: text("pincode").notNull(),
    latitude: text("latitude"),
    longitude: text("longitude"),
    landmark: text("landmark"),
    deliveryInstructions: text("delivery_instructions"),
    /** Set when the address is inside a verified society the user belongs to (GS-005). */
    societyId: uuid("society_id").references(() => societies.id, { onDelete: "set null" }),
    isDefault: boolean("is_default").notNull().default(false),
    /** Same provenance/verification pattern as shops — see schema.ts's shops table comment. */
    locationVerified: boolean("location_verified").notNull().default(false),
    locationVerifiedAt: timestamp("location_verified_at", { withTimezone: true }),
    locationSource: text("location_source", {
      enum: ["GOOGLE_VERIFIED", "MANUAL_ENTRY"],
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [
    index("addresses_user_idx").on(t.userId),
    index("addresses_pincode_idx").on(t.pincode),
  ],
);

/* ---------------------------------------------------------------- shops */

export const shops = pgTable(
  "shops",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    ownerName: text("owner_name").notNull(),
    /** Registration / owner contact. Rule shopContact: shown to customers when the shop has no contactPhone (default). */
    phone: text("phone").notNull(),
    email: text("email"),
    /** C1: the shop's own customer contact number, entered by the shopkeeper for customers to see. */
    contactPhone: text("contact_phone"),
    /** C1: the shop's WhatsApp number for customers (shown with a wa.me link). */
    whatsappNumber: text("whatsapp_number"),
    addressLine1: text("address_line1").notNull(),
    addressLine2: text("address_line2"),
    area: text("area"),
    city: text("city").notNull(),
    state: text("state"),
    pincode: text("pincode").notNull(),
    latitude: text("latitude"),
    longitude: text("longitude"),
    shopType: shopTypeColumn("shop_type").notNull(),
    status: shopStatusEnum("status").notNull().default("PENDING_APPROVAL"),
    // Only OPERATOR/ADMIN may write this column (enforced in the service layer).
    classification: classificationEnum("classification"),
    logoUrl: text("logo_url"),
    photos: jsonb("photos").$type<string[]>().notNull().default([]),
    /** [{ day: 0-6, open: "06:00", close: "22:00", closed?: boolean }] */
    openingHours: jsonb("opening_hours")
      .$type<
        { day: number; open: string; close: string; closed?: boolean }[]
      >()
      .notNull()
      .default([]),
    /**
     * Owner 08-Dec-2026: delivery time, separate from shop time. Same shape as
     * `openingHours`; empty = the shop delivers whenever it is open. Outside
     * these hours a delivery order is refused (pickup still works) and
     * scheduled delivery slots stay inside them (lib/shop-hours.ts).
     */
    deliveryHours: jsonb("delivery_hours")
      .$type<
        { day: number; open: string; close: string; closed?: boolean }[]
      >()
      .notNull()
      .default([]),
    deliveryAvailable: boolean("delivery_available").notNull().default(false),
    /** The shop accepts cash on delivery (GS-030) — on by default since 14-Dec-2026 (owner), within the platform's COD limits. */
    codEnabled: boolean("cod_enabled").notNull().default(true),
    /**
     * GS-010 delivery zone: straight-line km from the shop's pin within which
     * it delivers (see services/serviceability.ts). A radius, not a polygon,
     * on purpose for Phase 1 — it needs no map drawing and matches how the
     * delivery partner's `operatingRadiusKm` already works.
     */
    serviceRadiusKm: integer("service_radius_km").notNull().default(5),
    /**
     * Onboarding Phase 2 (WP3, migration 0146): the owner's answer to "How you deliver" —
     * OWN_STAFF, GOKESARI_PARTNER or PICKUP_ONLY (lib/shop-delivery-choice.ts). Null until asked;
     * the set-up checklist's delivery line is done once it is set.
     */
    deliveryChoice: text("delivery_choice", { enum: ["OWN_STAFF", "GOKESARI_PARTNER", "PICKUP_ONLY"] }),
    /**
     * Extra delivery zones: PIN codes the shop delivers to in addition to its
     * radius (e.g. a neighbouring locality just outside it).
     */
    deliveryPincodes: jsonb("delivery_pincodes").$type<string[]>().notNull().default([]),
    /**
     * Stock-alert defaults for every listing of this shop that does not set its
     * own (see services/inventory-alerts.ts resolveThresholds). 0 / null = none.
     */
    defaultLowStockThreshold: integer("default_low_stock_threshold").notNull().default(0),
    defaultReorderLevel: integer("default_reorder_level"),
    defaultReorderQuantity: integer("default_reorder_quantity"),
    /** Orders below this subtotal are refused at checkout; 0 = no minimum. */
    minOrderPaise: bigint("min_order_paise", { mode: "number" }).notNull().default(0),
    /** Owner switch: the shop keeps its listing but takes no new orders for now. */
    ordersPaused: boolean("orders_paused").notNull().default(false),
    /**
     * D-69: end of the paid membership, set from the registration / renewal payments.
     * Past it (plus rule shopMembership.graceDays) the shop is not online. Null: no end date.
     */
    membershipValidUntil: timestamp("membership_valid_until", { withTimezone: true }),
    /**
     * 0197 (docs/shop-membership-renewal-2026-11): an admin exempted this shop from the yearly membership —
     * never closed for a lapsed membership and not reminded. Audited (shop.membership_exemption_changed).
     */
    membershipExempt: boolean("membership_exempt").notNull().default(false),
    membershipExemptReason: text("membership_exempt_reason"),
    /** No foreign key: users are customer-side. */
    membershipExemptSetBy: uuid("membership_exempt_set_by"),
    membershipExemptSetAt: timestamp("membership_exempt_set_at", { withTimezone: true }),
    /**
     * 0210 shop registration subscription (docs/shop-registration-subscription-2026-11). The expiry is
     * membershipValidUntil; the fee is registrationFeePaise. Status is kept current by every payment, admin
     * change and the reminder job (services/shop-registration-subscription.ts recomputes it on read too).
     */
    registrationStatus: text("registration_status", { enum: ["UNPAID", "ACTIVE", "EXPIRING_SOON", "GRACE", "EXPIRED", "EXEMPT"] })
      .notNull()
      .default("UNPAID"),
    registrationStartDate: timestamp("registration_start_date", { withTimezone: true }),
    /** Per-shop renewal fee before GST; null = the shop type's (rule shopRegistrationSubscription), else the shop's registration base fee. */
    renewalFeePaise: bigint("renewal_fee_paise", { mode: "number" }),
    /** Per-shop grace days; null = rule shopMembership.graceDays. 0 after "Expire now". */
    registrationGraceDays: integer("registration_grace_days"),
    /** Grace given until this moment (the 0210 migration, or an admin); the shop stays online until then. */
    registrationGraceUntil: timestamp("registration_grace_until", { withTimezone: true }),
    registrationRemindersEnabled: boolean("registration_reminders_enabled").notNull().default(true),
    /** No foreign key, as the other payment links on shops. */
    lastRegistrationPaymentId: uuid("last_registration_payment_id"),
    lastRegistrationPaymentAt: timestamp("last_registration_payment_at", { withTimezone: true }),
    registrationStatusAt: timestamp("registration_status_at", { withTimezone: true }),
    /** What the 0210 migration did to this shop: END_DATE_SET, GRACE_GIVEN, or both. */
    registrationBackfill: text("registration_backfill"),
    /** D-69: the owner closed the shop permanently (status INACTIVE). No foreign key: users are customer-side. */
    closedAt: timestamp("closed_at", { withTimezone: true }),
    closedBy: uuid("closed_by"),
    closureReason: text("closure_reason"),
    /**
     * Owner decision 29 Oct 2026 (0115): the owner ticked "I will provide all relevant documents
     * within 30 days" instead of verified documents before paying. Not approved automatically.
     */
    documentsPromisedAt: timestamp("documents_promised_at", { withTimezone: true }),
    documentsDueAt: timestamp("documents_due_at", { withTimezone: true }),
    /** Rating aggregate (GS-059), maintained from visible order_ratings. Average × 100. */
    ratingAvgX100: integer("rating_avg_x100").notNull().default(0),
    ratingCount: integer("rating_count").notNull().default(0),
    deliveryFeePaise: bigint("delivery_fee_paise", { mode: "number" })
      .notNull()
      .default(0),
    /** Orders below this value incur the delivery fee; at/above it delivery is free. */
    freeDeliveryAbovePaise: bigint("free_delivery_above_paise", {
      mode: "number",
    }),
    /** Feeds the delivery-window feasibility check (Part 58 §14) — never
     * promise a 30-minute delivery without accounting for how long this shop
     * actually takes to prepare an order. */
    preparationTimeMinutes: integer("preparation_time_minutes")
      .notNull()
      .default(15),
    description: text("description"),
    rejectionReason: text("rejection_reason"),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    approvedBy: uuid("approved_by").references(() => users.id),

    /* --------------------------------------------- registration & fee (§4.1) */
    /**
     * Human-readable registration id shown to the owner, e.g. BKS-000123.
     * Allocated by a sequence so concurrent registrations cannot collide.
     */
    registrationNumber: text("registration_number")
      .notNull()
      .default(sql`'BKS-' || lpad(nextval('shop_registration_seq')::text, 6, '0')`),
    registrationDate: date("registration_date"),
    /**
     * SNAPSHOT of the fee that applied when this shop registered (§12).
     * Deliberately a copy, not a join: changing the current registration fee
     * must never rewrite what an existing shop was charged.
     */
    registrationFeePaise: bigint("registration_fee_paise", { mode: "number" }),
    /** Which fee row was in force at registration — provenance for the snapshot. */
    registrationFeeId: uuid("registration_fee_id"),
    /**
     * Annual turnover the owner declared on Add my shop, in whole rupees. The
     * registration fee above was set from it (rule registrationFeeByTurnover,
     * src/lib/registration-fee.ts). Null for shops registered before it was asked.
     */
    annualTurnoverRupees: bigint("annual_turnover_rupees", { mode: "number" }),
    /**
     * How registrationFeePaise was made up (owner, 27 Oct 2026): the base fee,
     * less a registration-fee coupon, plus GST at the rate in force (Admin →
     * Statutory, PLATFORM_FEE_GST) — registrationFeePaise is the total payable.
     * Null for shops registered before the breakdown was kept.
     */
    registrationFeeBasePaise: bigint("registration_fee_base_paise", { mode: "number" }),
    registrationFeeDiscountPaise: bigint("registration_fee_discount_paise", { mode: "number" }),
    registrationFeeGstPaise: bigint("registration_fee_gst_paise", { mode: "number" }),
    registrationFeeGstRateBp: integer("registration_fee_gst_rate_bp"),
    /** The registration-fee coupon applied, if any (registration_fee_coupons). */
    registrationFeeCouponId: uuid("registration_fee_coupon_id"),
    registrationFeeCouponCode: text("registration_fee_coupon_code"),
    /**
     * 0242: registered with a free-trial coupon — its days, snapshotted. At the first go-live the registration runs
     * from that day for these days (a TRIAL period, fee 0); the standard fee is then due as a renewal.
     */
    registrationTrialDays: integer("registration_trial_days"),
    referralCodeId: uuid("referral_code_id"),
    /**
     * Module 3 (docs/three-modules-2026-10): how the shop came in. SELF_SERVICE
     * shops registered at /shop/join with a referral code and paid online;
     * they are approved by the payment webhook and complete their profile after.
     */
    onboardingChannel: text("onboarding_channel", { enum: ["MANUAL", "SELF_SERVICE"] }).notNull().default("MANUAL"),
    shopRegistrationId: uuid("shop_registration_id").references((): AnyPgColumn => shopRegistrations.id, { onDelete: "set null" }),
    registrationTierId: uuid("registration_tier_id").references((): AnyPgColumn => registrationFeeTiers.id, { onDelete: "set null" }),
    autoApprovedAt: timestamp("auto_approved_at", { withTimezone: true }),
    /** Owner details, address and shop type filled in after self-registration. */
    profileCompletedAt: timestamp("profile_completed_at", { withTimezone: true }),
    feePaymentStatus: feePaymentStatusEnum("fee_payment_status")
      .notNull()
      .default("PENDING"),
    /**
     * Running total of settled payments, maintained in the same transaction that
     * writes shop_payments — same pattern as wallets.balance_paise. Denormalised
     * so §13's "amount paid < registration fee" filter stays indexable.
     */
    amountPaidPaise: bigint("amount_paid_paise", { mode: "number" })
      .notNull()
      .default(0),

    /* ------------------------------- seller & compliance transparency (Part
     * 58: Consumer Protection (E-Commerce) Rules 2020 require the seller's
     * legal identity, not just a storefront display name, to be available to
     * a buyer before purchase. All nullable — not every shop is a registered
     * legal entity distinct from its owner, and only food-category shops need
     * an FSSAI number, so nothing here is force-collected at registration. */
    /** Registered legal/business name, if different from the storefront `name`. */
    legalBusinessName: text("legal_business_name"),
    /** GST Identification Number, where the seller is GST-registered. */
    gstin: text("gstin"),
    /** FSSAI licence/registration number — relevant for food-category shop types. */
    fssaiLicenseNumber: text("fssai_license_number"),
    /**
     * Module 2: e-invoicing applies to this shop (its aggregate turnover is
     * above the threshold in gst_rules). Declared by the shop or its CA —
     * GoKesari sees only its own share of the shop's sales.
     */
    einvoiceApplicable: boolean("einvoice_applicable").notNull().default(false),
    declaredTurnoverBand: text("declared_turnover_band"),
    turnoverDeclaredAt: timestamp("turnover_declared_at", { withTimezone: true }),
    turnoverDeclaredBy: uuid("turnover_declared_by").references((): AnyPgColumn => users.id, { onDelete: "set null" }),

    /* ---------------------------------------------------- GST/PAN self-service
     * verification (marketplace GST-readiness follow-up). Distinct from the
     * admin-only `legalBusinessName`/`gstin` pair above: those are the
     * platform's own compliance-review edit path (Part 58), while these
     * columns back the shop owner's own self-service submission and its
     * verification state. A successful verification still writes through to
     * `legalBusinessName`/`gstin` above, so there's one source of truth for
     * what's actually displayed to buyers. */
    gstStatus: gstStatusEnum("gst_status").notNull().default("UNKNOWN"),
    gstTradeName: text("gst_trade_name"),
    gstVerificationSource: identityVerificationSourceEnum("gst_verification_source"),
    gstVerifiedAt: timestamp("gst_verified_at", { withTimezone: true }),
    gstVerifiedBy: uuid("gst_verified_by").references(() => users.id),
    /**
     * Billing v2 (0125, docs/billing): how the shop is registered under GST —
     * REGULAR, COMPOSITION, ENROLMENT_ID (unregistered supplier of goods
     * through an ECO, Notification 34/2023), PAN_ONLY_SERVICE or UNREGISTERED.
     * Backfilled from gst_status; read by the tax engine (src/server/tax).
     */
    gstRegistrationType: text("gst_registration_type", {
      enum: ["REGULAR", "COMPOSITION", "ENROLMENT_ID", "PAN_ONLY_SERVICE", "UNREGISTERED"],
    })
      .notNull()
      .default("UNREGISTERED"),
    /** The GST Enrolment ID of an ENROLMENT_ID shop (15 characters). */
    gstEnrolmentId: text("gst_enrolment_id"),
    /** The GSTIN's status on the GST portal at the last check; anything but ACTIVE pauses new orders. */
    gstPortalStatus: text("gst_portal_status", { enum: ["ACTIVE", "CANCELLED", "SUSPENDED"] }),
    /** Two-letter state (MH, KA, …) of the GST registration — the supplier's state for place-of-supply. */
    gstStateCode: text("gst_state_code"),
    /** Last time the GSTIN was checked against the GST portal (monthly, and on every return sync). */
    gstPortalCheckedAt: timestamp("gst_portal_checked_at", { withTimezone: true }),

    panStatus: panStatusEnum("pan_status").notNull().default("UNKNOWN"),
    /** AES-256-GCM ciphertext, base64 — see gst-pan-verification.ts. Never stored or logged in plaintext. */
    panNumberEncrypted: text("pan_number_encrypted"),
    /** Last 4 characters only, plaintext — enough for a masked "XXXXXX1234F" display without decrypting. */
    panLast4: text("pan_last4"),
    panHolderName: text("pan_holder_name"),
    panVerificationSource: identityVerificationSourceEnum("pan_verification_source"),
    panVerifiedAt: timestamp("pan_verified_at", { withTimezone: true }),
    panVerifiedBy: uuid("pan_verified_by").references(() => users.id),
    /**
     * HMAC-SHA256 blind index of the normalised PAN (lib/pan-crypto.ts
     * panBlindIndex) — lets the duplicate-registration check find the same
     * PAN on another shop without the PAN ever being stored in plaintext.
     */
    panHash: text("pan_hash"),

    /* ---------------------------------------- duplicate-registration guard.
     * Business identifiers checked before a shop is registered, so the same
     * shop cannot be registered twice (services/shop-duplicates.ts). Stored
     * normalised (lib/shop-identity.ts) so every check compares like with
     * like. At least one of Shop Act / PAN / Udyam is required by the
     * registration API; shops registered before this existed have none. */
    /** Shop Act / Gumasta licence number as entered — trimmed, uppercased — for display. */
    shopActNumber: text("shop_act_number"),
    /** shopActNumber reduced to letters and digits: the matching key. */
    shopActKey: text("shop_act_key"),
    /** Udyam number as UDYAM-XX-00-0000000, or an old Udyog Aadhaar number (MH26A0012345). */
    udyamNumber: text("udyam_number"),
    /**
     * Shop-specific return/refund terms shown to buyers before purchase. Null
     * means the platform default (Refund & Cancellation Policy) applies.
     */
    returnPolicyText: text("return_policy_text"),

    /* ------------------------------------------------- delivery location.
     * `latitude`/`longitude` above are the shop's main location. Pickup can
     * differ (e.g. a mall unit vs. its service entrance), so it gets its own
     * pair rather than overloading the main one. Google Geocoding is called
     * exactly once, when the merchant clicks "Confirm location" — everything
     * downstream (search, maps, delivery distance) reads these stored
     * columns, never re-geocodes. See src/server/services/geocoding.ts. */
    pickupLatitude: text("pickup_latitude"),
    pickupLongitude: text("pickup_longitude"),
    pickupInstructions: text("pickup_instructions"),
    landmark: text("landmark"),
    locationVerified: boolean("location_verified").notNull().default(false),
    locationVerifiedAt: timestamp("location_verified_at", { withTimezone: true }),
    /** How `latitude`/`longitude` were obtained — provenance for the compliance/audit trail. */
    locationSource: text("location_source", {
      enum: ["GOOGLE_VERIFIED", "MANUAL_ENTRY"],
    }),

    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    /** Derived by trigger from status + ordersPaused + deletedAt (F1), and while awaiting approval from seller documents + fee (SM-002). */
    lifecycleStatus: shopLifecycleStatusEnum("lifecycle_status").notNull().default("KYC_PENDING"),
    /** Who is making this status change — read once by the trigger for status_changes, then cleared. */
    statusActorId: uuid("status_actor_id"),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    /** batch-2026-10 WS-D (F8.4.2): the operator who onboarded the shop for its owner. Users live in the platform DB: no FK. */
    onboardedByUserId: uuid("onboarded_by_user_id"),
  },
  (t) => [
    uniqueIndex("shops_slug_unique").on(t.slug),
    uniqueIndex("shops_registration_number_unique").on(t.registrationNumber),
    index("shops_owner_idx").on(t.ownerId),
    index("shops_status_idx").on(t.status),
    index("shops_city_idx").on(t.city),
    index("shops_pincode_idx").on(t.pincode),
    index("shops_fee_status_idx").on(t.feePaymentStatus),
    index("shops_referral_idx").on(t.referralCodeId),
    // A Shop Act licence belongs to exactly one establishment, so it is a
    // hard duplicate key across every live registration — the safety net
    // behind the service-level check if two submissions race. REJECTED rows
    // are excluded so a rejected applicant's record never blocks the real
    // owner. PAN and Udyam are deliberately NOT unique: one owner's PAN or
    // one enterprise's Udyam number legitimately covers several branches.
    uniqueIndex("shops_shop_act_key_active_unique")
      .on(t.shopActKey)
      .where(
        sql`${t.shopActKey} IS NOT NULL AND ${t.deletedAt} IS NULL AND ${t.status} <> 'REJECTED'`,
      ),
    index("shops_pan_hash_idx")
      .on(t.panHash)
      .where(sql`${t.panHash} IS NOT NULL`),
    index("shops_udyam_number_idx")
      .on(t.udyamNumber)
      .where(sql`${t.udyamNumber} IS NOT NULL`),
    check(
      "shops_shop_act_key_with_number",
      sql`(${t.shopActNumber} IS NULL) = (${t.shopActKey} IS NULL)`,
    ),
    check(
      "shops_delivery_fee_non_negative",
      sql`${t.deliveryFeePaise} >= 0`,
    ),
    check("shops_min_order_non_negative", sql`${t.minOrderPaise} >= 0`),
    check(
      "shops_service_radius_range",
      sql`${t.serviceRadiusKm} BETWEEN 1 AND 50`,
    ),
    check(
      "shops_registration_amounts_non_negative",
      sql`(${t.registrationFeePaise} IS NULL OR ${t.registrationFeePaise} >= 0)
          AND ${t.amountPaidPaise} >= 0`,
    ),
  ],
);

/**
 * Shop categories — what kind of business a shop runs, chosen by the owner
 * (many per shop) and managed centrally by staff. Since 0256 this is the only
 * "kind of shop" field owners and staff see. NOT the same as:
 *   - `shops.shop_type`, the internal type (licences, FSSAI, commission, product
 *     suggestions); it follows the categories through `shop_type_key`;
 *   - `product_categories`, which classify the products a shop sells;
 *   - `shops.classification` (Kesari / Green), set by staff.
 * Customers do not browse by these; search and reporting use them internally.
 */
export const shopCategories = pgTable(
  "shop_categories",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    description: text("description"),
    /** Heading the category is listed under in the picker ("Medical — doctors and clinics"); null → "Other". */
    groupName: text("group_name"),
    status: text("status", { enum: ["ACTIVE", "INACTIVE"] }).notNull().default("ACTIVE"),
    /**
     * 0256 (owner 17-Dec-2026, one field): the `shops.shop_type` this category stands for. Owners and staff
     * only choose categories; the shop's internal type follows them (services/shop-categories.ts). At most
     * one category per type.
     */
    shopTypeKey: text("shop_type_key"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("shop_categories_slug_unique").on(t.slug),
    uniqueIndex("shop_categories_name_unique").on(sql`lower(${t.name})`),
    uniqueIndex("shop_categories_shop_type_key_unique").on(t.shopTypeKey).where(sql`${t.shopTypeKey} IS NOT NULL`),
  ],
);

/**
 * Shop types staff added from the admin screen, on top of the built-in ones in
 * `src/lib/shop-types.ts`. `key` is the value stored in `shops.shop_type`;
 * never rename it. `created_by` has no foreign key (users are in the customer
 * database on the split layout).
 */
export const shopTypes = pgTable(
  "shop_types",
  {
    key: text("key").primaryKey(),
    label: text("label").notNull(),
    standardGoods: text("standard_goods").array().notNull().default(sql`'{}'::text[]`),
    /** Needs an FSSAI licence, like the built-in food types. */
    isFood: boolean("is_food").notNull().default(false),
    status: text("status", { enum: ["ACTIVE", "INACTIVE"] }).notNull().default("ACTIVE"),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("shop_types_label_unique").on(sql`lower(${t.label})`)],
);

/** Many-to-many: one shop, many categories; one category, many shops. */
export const shopCategoryMapping = pgTable(
  "shop_category_mapping",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "cascade" }),
    categoryId: uuid("category_id")
      .notNull()
      .references(() => shopCategories.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("shop_category_mapping_unique").on(t.shopId, t.categoryId),
    index("shop_category_mapping_category_idx").on(t.categoryId),
  ],
);

/**
 * Which product categories a shop carries (many-to-many). A shop sees every
 * product in its categories, including ones added to a category later — the
 * visibility is computed from this table at query time, never copied. Removing
 * a link hides those products from the shop's catalogue picker and pauses the
 * shop's listings in that category on the storefront; it never deletes
 * listings, orders or history, and re-adding the link restores them.
 * Every add/remove is also written to audit_logs.
 */
export const shopProductCategories = pgTable(
  "shop_product_categories",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "cascade" }),
    categoryId: uuid("category_id")
      .notNull()
      .references(() => productCategories.id, { onDelete: "restrict" }),
    /** Null for links created by a migration or backfill. */
    addedBy: uuid("added_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("shop_product_categories_unique").on(t.shopId, t.categoryId),
    index("shop_product_categories_category_idx").on(t.categoryId),
  ],
);

/** Immutable audit trail of Kesari/Green changes (requirement §10). */
export const shopClassificationHistory = pgTable(
  "shop_classification_history",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "cascade" }),
    previousValue: classificationEnum("previous_value"),
    newValue: classificationEnum("new_value").notNull(),
    changedBy: uuid("changed_by")
      .notNull()
      .references(() => users.id),
    reason: text("reason"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("shop_class_hist_shop_idx").on(t.shopId)],
);

/* ------------------------------------------------------- delivery partners
 * (delivery-system Part 58 follow-up, Slice B — registration + verification
 * only. No online/offline status, no assignment, no earnings yet — those are
 * Slice C, once deliveryOrders/deliveryPartnerEarnings exist to attach them
 * to. Mirrors the shop registration/approval pattern: self-service create,
 * admin-gated status transitions, every transition audited. */

export const deliveryPartnerStatusEnum = pgEnum("delivery_partner_status", [
  "REGISTERED",
  "UNDER_REVIEW",
  "APPROVED",
  "REJECTED",
  "SUSPENDED",
  "DEACTIVATED",
]);

export const deliveryPartners = pgTable(
  "delivery_partners",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),

    /* ------------------------------------------------------- personal info */
    fullName: text("full_name").notNull(),
    mobile: text("mobile").notNull(),
    /**
     * Billing v2 (0126): a GST-registered partner pays the GST on their own
     * delivery service; otherwise GoKesari pays it under s.9(5). Default: not
     * registered (CA question 2).
     */
    gstRegistered: boolean("gst_registered").notNull().default(false),
    gstin: text("gstin"),
    email: text("email"),
    dateOfBirth: date("date_of_birth"),
    profilePhotoUrl: text("profile_photo_url"),
    /* Gig worker flow (0121, feature 1): asked at registration from 31 Oct 2026; null on older rows. */
    /** One of RIDER_GENDERS in src/lib/gig/registration.ts. */
    gender: text("gender"),
    addressLine: text("address_line"),
    addressCity: text("address_city"),
    addressPincode: text("address_pincode"),
    emergencyContactName: text("emergency_contact_name"),
    emergencyContactMobile: text("emergency_contact_mobile"),
    emergencyContactRelation: text("emergency_contact_relation"),

    /* --------------------------------------------------- KYC — deliberately
     * minimal and all nullable; a partner can register and be reviewed
     * before supplying bank details, and nothing here is collected that
     * isn't named in the brief's own field list.
     *
     * SEC-02: the six `*Encrypted` columns are the source of truth
     * (AES-256-GCM, base64 iv||tag||ciphertext — src/lib/pan-crypto.ts,
     * src/server/services/delivery-partner-kyc.ts). The same-named plain
     * columns are LEGACY: no longer written, kept only so rows created
     * before this change can be backfilled (expand-then-contract — see
     * DEPLOYMENT.md), then dropped in a later release. Neither set is ever
     * returned by the service layer. */
    governmentIdType: text("government_id_type"),
    /** @deprecated legacy plaintext — see the SEC-02 note above. */
    panNumber: text("pan_number"),
    /** @deprecated legacy plaintext — see the SEC-02 note above. */
    governmentIdNumber: text("government_id_number"),
    /** @deprecated legacy plaintext — see the SEC-02 note above. */
    bankAccountHolderName: text("bank_account_holder_name"),
    /** @deprecated legacy plaintext — see the SEC-02 note above. */
    bankAccountNumber: text("bank_account_number"),
    /** @deprecated legacy plaintext — see the SEC-02 note above. */
    bankIfsc: text("bank_ifsc"),
    panNumberEncrypted: text("pan_number_encrypted"),
    governmentIdNumberEncrypted: text("government_id_number_encrypted"),
    bankAccountHolderNameEncrypted: text("bank_account_holder_name_encrypted"),
    bankAccountNumberEncrypted: text("bank_account_number_encrypted"),
    bankIfscEncrypted: text("bank_ifsc_encrypted"),
    drivingLicenceNumberEncrypted: text("driving_licence_number_encrypted"),

    /* ---------------------------------------------------------- vehicle */
    /** One of VEHICLE_TYPES in src/lib/vehicle-types.ts — app-level list, not a DB enum, so adding a type is a code change, not a migration. */
    vehicleType: text("vehicle_type").notNull(),
    vehicleRegistrationNumber: text("vehicle_registration_number"),
    /** @deprecated legacy plaintext — see the SEC-02 note in the KYC block above. */
    drivingLicenceNumber: text("driving_licence_number"),

    /* -------------------------------------------------- operating area —
     * same stored-coordinates discipline as shops/addresses (see
     * geocoding.ts): verified once, reused thereafter, never re-geocoded on
     * routine reads. */
    latitude: text("latitude"),
    longitude: text("longitude"),
    operatingRadiusKm: integer("operating_radius_km").notNull().default(5),
    /** Rider App v2 (0212, rule riderReferral): this rider's own code, and who referred them. */
    referralCode: text("referral_code"),
    referredByPartnerId: uuid("referred_by_partner_id"),
    /** Rating aggregate (GS-060), maintained from visible order_ratings. Average × 100. */
    ratingAvgX100: integer("rating_avg_x100").notNull().default(0),
    ratingCount: integer("rating_count").notNull().default(0),
    locationVerified: boolean("location_verified").notNull().default(false),
    locationVerifiedAt: timestamp("location_verified_at", { withTimezone: true }),
    locationSource: text("location_source", {
      enum: ["GOOGLE_VERIFIED", "MANUAL_ENTRY"],
    }),

    /* ------------------------------------------------------- verification */
    status: deliveryPartnerStatusEnum("status").notNull().default("REGISTERED"),
    reviewNotes: text("review_notes"),
    rejectionReason: text("rejection_reason"),
    reviewedBy: uuid("reviewed_by").references(() => users.id),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),

    /* --------------------------------------------------- online status (Slice
     * C). Written only while online, from the browser's native geolocation —
     * never a Google Maps Platform call (see haversine.ts). Never polled or
     * updated while offline, per the brief's own privacy requirement. */
    isOnline: boolean("is_online").notNull().default(false),
    lastLocationLatitude: text("last_location_latitude"),
    lastLocationLongitude: text("last_location_longitude"),
    lastLocationAt: timestamp("last_location_at", { withTimezone: true }),
    /** When the device location was shared at registration (0121, feature 4). */
    registrationLocationAt: timestamp("registration_location_at", { withTimezone: true }),

    /* ------------------------------------------- availability (0121, feature 5).
     * OFFLINE / ACTIVE (on duty, location shared, no new orders) / READY (gets
     * new offers). `isOnline` is kept equal to availability <> OFFLINE so the
     * lifecycle trigger and older readers are unchanged. */
    availability: text("availability", { enum: ["OFFLINE", "ACTIVE", "READY"] }).notNull().default("OFFLINE"),
    /** Admin override of the KYC / police-verification gate on the toggle. */
    availabilityOverrideAt: timestamp("availability_override_at", { withTimezone: true }),
    availabilityOverrideBy: uuid("availability_override_by"),
    availabilityOverrideReason: text("availability_override_reason"),

    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    /** Derived by trigger from status + isOnline + live delivery (F1). */
    lifecycleStatus: riderLifecycleStatusEnum("lifecycle_status").notNull().default("ONBOARDING"),
    statusActorId: uuid("status_actor_id"),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [
    // One delivery-partner profile per user account.
    uniqueIndex("delivery_partners_user_id_unique").on(t.userId),
    index("delivery_partners_status_idx").on(t.status),
    index("delivery_partners_mobile_idx").on(t.mobile),
  ],
);

/* ---------------------------------------------------- catalogue (master) */

/**
 * Manufacturer brand ("Amul", "Britannia"). Optional on a product: loose
 * goods and generic staples have no brand, and forcing one would mean
 * inventing fake brands for half a kirana's catalogue.
 */
export const brands = pgTable(
  "brands",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    description: text("description"),
    logoUrl: text("logo_url"),
    isActive: boolean("is_active").notNull().default(true),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("brands_slug_unique").on(t.slug), index("brands_name_idx").on(t.name)],
);

/**
 * The category master: every product sits in exactly one of these, and shops
 * see the products of the categories assigned to them (shop_product_categories).
 *
 * `department` is the customer-facing aisle the category's products appear
 * under (/dairy, /category/[type]); it no longer limits which shops see them.
 * The one `is_system` row is "General" — the fallback every unclassified
 * product lands in. A database trigger stops it being deleted, renamed or
 * deactivated (migration 0038). Removal is a soft delete (`deleted_at`).
 */
export const productCategories = pgTable(
  "product_categories",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    department: shopTypeColumn("department").notNull(),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    description: text("description"),
    imageUrl: text("image_url"),
    sortOrder: integer("sort_order").notNull().default(0),
    isActive: boolean("is_active").notNull().default(true),
    /** True only for "General". */
    isSystem: boolean("is_system").notNull().default(false),
    /** Null for seeded/migrated rows. */
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("product_categories_slug_unique").on(t.slug),
    index("product_categories_dept_idx").on(t.department),
    // Names are unique ignoring case among live categories; a removed
    // category's name may be reused.
    uniqueIndex("product_categories_name_live_unique")
      .on(sql`lower(${t.name})`)
      .where(sql`${t.deletedAt} IS NULL`),
    uniqueIndex("product_categories_one_system")
      .on(t.isSystem)
      .where(sql`${t.isSystem}`),
  ],
);

/**
 * Second level of the category tree (Dairy → Milk, Curd, Paneer). Replaces
 * the freeform `products.subCategory` text column, which stays in place
 * untouched so nothing reading it breaks; new code should use this FK.
 */
export const productSubcategories = pgTable(
  "product_subcategories",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    categoryId: uuid("category_id")
      .notNull()
      .references(() => productCategories.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    /* Product types (docs/puja-samagri-2026-11, 0153). Every older row: APPROVED, no owner. */
    nameHi: text("name_hi"),
    nameMr: text("name_mr"),
    /** A type a shop owner created: visible to that shop at once, to every shop once approved. */
    ownerShopId: uuid("owner_shop_id").references((): AnyPgColumn => shops.id, { onDelete: "set null" }),
    createdBy: uuid("created_by").references((): AnyPgColumn => users.id, { onDelete: "set null" }),
    approvalStatus: text("approval_status", { enum: ["PENDING_APPROVAL", "APPROVED", "REJECTED", "MERGED"] })
      .notNull()
      .default("APPROVED"),
    defaultUnit: text("default_unit"),
    variantAttributes: text("variant_attributes").array().notNull().default(sql`'{}'::text[]`),
    isLoose: boolean("is_loose").notNull().default(false),
    isPerishable: boolean("is_perishable").notNull().default(false),
    isEdible: boolean("is_edible").notNull().default(false),
    reviewedBy: uuid("reviewed_by").references((): AnyPgColumn => users.id, { onDelete: "set null" }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    reviewNote: text("review_note"),
    mergedIntoId: uuid("merged_into_id").references((): AnyPgColumn => productSubcategories.id, { onDelete: "set null" }),
  },
  (t) => [
    uniqueIndex("product_subcategories_slug_unique").on(t.slug),
    index("product_subcategories_category_idx").on(t.categoryId),
  ],
);

/**
 * Master catalogue entry (e.g. "Cow Milk 1 L"). Shops attach to these via
 * shop_products, so the same product is comparable across shops.
 */
export const products = pgTable(
  "products",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    categoryId: uuid("category_id")
      .notNull()
      .references(() => productCategories.id, { onDelete: "restrict" }),
    /**
     * Stable human-readable SKU (P00001…). This — not the uuid — is what the
     * "Product ID" column of an uploaded sheet is matched against, so operators
     * can hand-edit spreadsheets without pasting uuids.
     *
     * Allocated by a database sequence so callers never have to supply one and
     * two concurrent inserts cannot collide.
     */
    code: text("code")
      .notNull()
      .default(sql`'P' || lpad(nextval('product_code_seq')::text, 5, '0')`),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    description: text("description"),
    /** Structured spec sheet (bullet points), distinct from prose description. */
    specifications: text("specifications"),
    /** @deprecated Legacy freeform text. Prefer `subcategoryId`; kept so existing rows/readers are untouched. */
    subCategory: text("sub_category"),
    subcategoryId: uuid("subcategory_id").references(() => productSubcategories.id),
    brandId: uuid("brand_id").references(() => brands.id),
    imageUrl: text("image_url"),

    /* ------------------------------------------- product identity (Product
     * Master brief §3). PACKAGED goods carry a GTIN and a printed MRP;
     * LOOSE goods (rice by the kilo) carry neither, which is why every
     * field here is nullable and `kind` records which case applies. */
    kind: productKindEnum("kind").notNull().default("PACKAGED"),
    /**
     * Canonical GTIN, digits only. EAN-13 and UPC-A *are* GTINs, so they
     * normalize into this one column rather than getting near-duplicate
     * `ean`/`upc` columns that would inevitably drift apart. Unique when
     * present — see the partial index below.
     */
    gtin: text("gtin"),
    /** Shop-local or legacy barcode that is NOT a GTIN. Deliberately not unique. */
    barcode: text("barcode"),
    /** Distinguishes otherwise-identical products (§11's duplicate key). Covers flavour/colour/size. */
    variant: text("variant"),

    /* ------------------------------------------------------ MRP (§12, §13).
     * Owned by the master, never by a shop: `shop_products` holds the
     * selling price. Nullable because LOOSE goods have no printed MRP —
     * the service layer requires one for PACKAGED products instead of a
     * NOT NULL constraint that would make loose goods unrepresentable. */
    mrpPaise: bigint("mrp_paise", { mode: "number" }),
    mrpSource: mrpSourceEnum("mrp_source"),
    mrpEffectiveFrom: date("mrp_effective_from"),
    mrpVerificationStatus: mrpVerificationStatusEnum("mrp_verification_status")
      .notNull()
      .default("UNVERIFIED"),
    mrpUpdatedAt: timestamp("mrp_updated_at", { withTimezone: true }),

    /* ---------------------------------------------------- tax (§3, GST-ready).
     * Rate in basis points (18% → 1800), matching this schema's integer-only
     * money/quantity discipline — no floats anywhere near tax maths. */
    hsnCode: text("hsn_code"),
    gstRateBp: integer("gst_rate_bp"),

    /* Stock-alert defaults for this product in every shop, set by catalogue
     * staff (a milk packet needs a higher mark than a slow-moving line).
     * Outranked by a listing's own values, outranks the shop default. */
    defaultLowStockThreshold: integer("default_low_stock_threshold"),
    defaultReorderLevel: integer("default_reorder_level"),
    defaultReorderQuantity: integer("default_reorder_quantity"),

    /* ------------------------------------------- manufacturer & packaging */
    manufacturerName: text("manufacturer_name"),
    manufacturerAddress: text("manufacturer_address"),
    countryOfOrigin: text("country_of_origin"),
    /** Printed net quantity, e.g. 500 with `netQuantityUnit` = "g". Distinct from unitSizeMilli, which drives subscription maths. */
    netQuantity: integer("net_quantity"),
    netQuantityUnit: text("net_quantity_unit"),
    /** Display unit: L, ml, kg, g, piece, pack. */
    unit: text("unit").notNull(),
    /** Size of one sellable unit in milli-units (1 L → 1000). */
    unitSizeMilli: integer("unit_size_milli").notNull().default(1000),
    /** Whether this product can be sold as a recurring daily subscription. */
    subscribable: boolean("subscribable").notNull().default(false),
    isActive: boolean("is_active").notNull().default(true),
    /**
     * Central-catalogue visibility. Defaults APPROVED so every seeded/reference
     * product behaves exactly as before. Only a product a SHOP_OWNER creates
     * themselves starts PENDING_APPROVAL — it is immediately usable in their own
     * shop via shop_products regardless of this value; this column only gates
     * whether OTHER shops can discover it through search/suggestions.
     */
    approvalStatus: productApprovalStatusEnum("approval_status")
      .notNull()
      .default("APPROVED"),
    /** Who created this product row. Null for seeded/reference catalogue rows. */
    createdBy: uuid("created_by").references(() => users.id),
    approvedBy: uuid("approved_by").references(() => users.id),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    rejectionReason: text("rejection_reason"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("products_slug_unique").on(t.slug),
    uniqueIndex("products_code_unique").on(t.code),
    index("products_category_idx").on(t.categoryId),
    index("products_approval_status_idx").on(t.approvalStatus),
    // Partial unique: one master row per GTIN (§11's primary duplicate key),
    // while any number of LOOSE/generic products legitimately have none.
    uniqueIndex("products_gtin_unique")
      .on(t.gtin)
      .where(sql`${t.gtin} IS NOT NULL`),
    index("products_barcode_idx").on(t.barcode),
    index("products_brand_idx").on(t.brandId),
    index("products_subcategory_idx").on(t.subcategoryId),
    index("products_name_idx").on(t.name),
    check(
      "products_mrp_non_negative",
      sql`${t.mrpPaise} IS NULL OR ${t.mrpPaise} >= 0`,
    ),
    check(
      "products_gst_rate_sane",
      sql`${t.gstRateBp} IS NULL OR (${t.gstRateBp} >= 0 AND ${t.gstRateBp} <= 10000)`,
    ),
  ],
);

/**
 * Immutable MRP trail (§12). Separate from product_price_history, which
 * tracks a *shop's* selling price — this one tracks the master MRP and is
 * never deleted, so a disputed price can always be traced to its source.
 */
export const productMrpHistory = pgTable(
  "product_mrp_history",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    previousMrpPaise: bigint("previous_mrp_paise", { mode: "number" }),
    newMrpPaise: bigint("new_mrp_paise", { mode: "number" }).notNull(),
    source: mrpSourceEnum("source").notNull(),
    effectiveFrom: date("effective_from"),
    reason: text("reason"),
    changedBy: uuid("changed_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("product_mrp_history_product_idx").on(t.productId)],
);

/**
 * Product photos. `shopProductId` null = a photo of the product itself (every
 * shop sees it); set = a photo of that one shop's listing (SKU), which takes
 * precedence for that shop. One primary per scope; its URL is mirrored onto
 * `products.image_url` / `shop_products.image_url` so existing readers keep
 * working. New images point at `stored_images` (services/product-images.ts);
 * older rows may carry only an external `url`.
 */
export const productImages = pgTable(
  "product_images",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    shopProductId: uuid("shop_product_id").references(() => shopProducts.id, { onDelete: "cascade" }),
    storedImageId: uuid("stored_image_id").references(() => storedImages.id, { onDelete: "set null" }),
    url: text("url").notNull(),
    altText: text("alt_text"),
    isPrimary: boolean("is_primary").notNull().default(false),
    sortOrder: integer("sort_order").notNull().default(0),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    /** F10: shop owners' uploads wait for admin approval before anyone else
     * sees them. Every photo that existed before F10 is APPROVED (stays live). */
    moderationStatus: text("moderation_status", { enum: ["PENDING", "APPROVED", "REJECTED"] }).notNull().default("APPROVED"),
    rejectionReason: text("rejection_reason"),
    moderatedBy: uuid("moderated_by").references(() => users.id),
    moderatedAt: timestamp("moderated_at", { withTimezone: true }),
  },
  (t) => [
    index("product_images_product_idx").on(t.productId),
    index("product_images_moderation_idx").on(t.moderationStatus, t.createdAt),
    index("product_images_shop_product_idx").on(t.shopProductId),
    uniqueIndex("product_images_one_primary_product")
      .on(t.productId)
      .where(sql`${t.isPrimary} AND ${t.shopProductId} IS NULL`),
    uniqueIndex("product_images_one_primary_listing")
      .on(t.shopProductId)
      .where(sql`${t.isPrimary} AND ${t.shopProductId} IS NOT NULL`),
  ],
);

/**
 * A shop's offering of a master product: independent online/offline
 * availability, pricing and stock (requirements §11–§14).
 */
export const shopProducts = pgTable(
  "shop_products",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "cascade" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "restrict" }),
    description: text("description"),
    imageUrl: text("image_url"),
    /**
     * Module 1 (docs/three-modules-2026-10): the shop's own short and long
     * description of this product. NULL = show the master product's
     * description. The older `description` column above is not shown anywhere
     * and is left as it was.
     */
    shortDescription: text("short_description"),
    longDescription: text("long_description"),
    /** Who last changed this listing's photos or descriptions, and when. */
    contentUpdatedAt: timestamp("content_updated_at", { withTimezone: true }),
    contentUpdatedBy: uuid("content_updated_by").references((): AnyPgColumn => users.id, { onDelete: "set null" }),
    /**
     * Module 2 (docs/three-modules-2026-10): the shop's own tax classification
     * of this product, pulled from its accounting software (the shop is the
     * supplier). NULL = the master product's HSN / rate. Used on this shop's
     * invoices only.
     */
    hsnCode: text("hsn_code"),
    gstRateBp: integer("gst_rate_bp"),
    cessBp: integer("cess_bp"),
    /** Last time the shop's accounting software updated this listing. */
    externalSyncedAt: timestamp("external_synced_at", { withTimezone: true }),
    onlinePricePaise: bigint("online_price_paise", { mode: "number" }),
    offlinePricePaise: bigint("offline_price_paise", { mode: "number" }),
    // Both channels default OFF: a shop must explicitly enable each one and
    // supply its price, so a product is never accidentally sellable.
    onlineSaleEnabled: boolean("online_sale_enabled").notNull().default(false),
    offlineSaleEnabled: boolean("offline_sale_enabled")
      .notNull()
      .default(false),
    trackInventory: boolean("track_inventory").notNull().default(true),
    /** Sellable units; three decimals for loose goods (D-95). */
    onlineStock: stockUnits("online_stock").notNull().default(0),
    offlineStock: stockUnits("offline_stock").notNull().default(0),
    /** Added without a quantity: shows as Needs Stock until a quantity (even a typed 0) is saved. */
    stockPending: boolean("stock_pending").notNull().default(false),
    /** The owner paused this listing. Restocking does not end it, unlike `isAvailable`, which follows the stock. */
    ownerPaused: boolean("owner_paused").notNull().default(false),

    /* ------------------------------------------ per-shop stock thresholds
     * (Product Master / Inventory brief §15–§18). Deliberately per-shop,
     * never global: a shop selling 200 packets of milk a day and one
     * selling 5 need completely different "low" marks. 0 disables the
     * alert entirely for shops that don't want to be nagged. */
    lowStockThreshold: integer("low_stock_threshold").notNull().default(0),
    reorderLevel: integer("reorder_level"),
    reorderQuantity: integer("reorder_quantity"),
    minimumOrderQuantity: integer("minimum_order_quantity").notNull().default(1),
    maximumOrderQuantity: integer("maximum_order_quantity"),
    /** The owner opted this listing out of every stock alert (explicit, unlike a 0 threshold that just inherits). */
    stockAlertsDisabled: boolean("stock_alerts_disabled").notNull().default(false),
    isActive: boolean("is_active").notNull().default(true),
    /** Temporary availability toggle (e.g. sold out today) distinct from isActive. */
    isAvailable: boolean("is_available").notNull().default(true),
    /**
     * docs/food-pack-sizes-2026-12: the packs this listing sells in (250 g / 500 g / 1 kg), each
     * with its own price (null = "Price coming soon") and In stock flag; null = an ordinary
     * listing. While set, the price, sale and availability columns summarise the packs
     * (src/lib/pack-options.ts packSummary) and stock is not counted (trackInventory false).
     */
    packOptions: jsonb("pack_options").$type<PackOption[]>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("shop_products_shop_product_unique").on(t.shopId, t.productId),
    index("shop_products_shop_idx").on(t.shopId),
    index("shop_products_product_idx").on(t.productId),
    // §13: selling online without a price is structurally impossible.
    check(
      "shop_products_online_requires_price",
      sql`(${t.onlineSaleEnabled} = false) OR (${t.onlinePricePaise} IS NOT NULL)`,
    ),
    check(
      "shop_products_offline_requires_price",
      sql`(${t.offlineSaleEnabled} = false) OR (${t.offlinePricePaise} IS NOT NULL)`,
    ),
    check(
      "shop_products_prices_non_negative",
      sql`(${t.onlinePricePaise} IS NULL OR ${t.onlinePricePaise} >= 0)
          AND (${t.offlinePricePaise} IS NULL OR ${t.offlinePricePaise} >= 0)`,
    ),
    check(
      "shop_products_stock_non_negative",
      sql`${t.onlineStock} >= 0 AND ${t.offlineStock} >= 0`,
    ),
    check(
      "shop_products_thresholds_non_negative",
      sql`${t.lowStockThreshold} >= 0
          AND (${t.reorderLevel} IS NULL OR ${t.reorderLevel} >= 0)
          AND (${t.reorderQuantity} IS NULL OR ${t.reorderQuantity} > 0)
          AND ${t.minimumOrderQuantity} > 0
          AND (${t.maximumOrderQuantity} IS NULL OR ${t.maximumOrderQuantity} >= ${t.minimumOrderQuantity})`,
    ),
    // §22's dashboard filters and the alert sweep both scan by stock level.
    index("shop_products_stock_idx").on(t.onlineStock),
  ],
);

/**
 * Raised when a shop's stock crosses that shop's own configured threshold
 * (§16–§18). Rows are kept after resolution rather than deleted, so a shop
 * can see how often a line actually runs dry.
 */
export const stockAlerts = pgTable(
  "stock_alerts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopProductId: uuid("shop_product_id")
      .notNull()
      .references(() => shopProducts.id, { onDelete: "cascade" }),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "cascade" }),
    alertType: stockAlertTypeEnum("alert_type").notNull(),
    status: stockAlertStatusEnum("status").notNull().default("OPEN"),
    stockAtAlert: stockUnits("stock_at_alert").notNull(),
    thresholdAtAlert: integer("threshold_at_alert").notNull(),
    acknowledgedBy: uuid("acknowledged_by").references(() => users.id),
    acknowledgedAt: timestamp("acknowledged_at", { withTimezone: true }),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("stock_alerts_shop_status_idx").on(t.shopId, t.status),
    index("stock_alerts_shop_product_idx").on(t.shopProductId),
    // At most one OPEN alert of a given type per shop-product, so a stock
    // change that stays below the threshold doesn't pile up duplicates.
    uniqueIndex("stock_alerts_open_unique")
      .on(t.shopProductId, t.alertType)
      .where(sql`${t.status} = 'OPEN'`),
  ],
);

/** Immutable price-change trail (§13). */
export const productPriceHistory = pgTable(
  "product_price_history",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopProductId: uuid("shop_product_id")
      .notNull()
      .references(() => shopProducts.id, { onDelete: "cascade" }),
    priceType: text("price_type", { enum: ["ONLINE", "OFFLINE"] }).notNull(),
    previousPricePaise: bigint("previous_price_paise", { mode: "number" }),
    newPricePaise: bigint("new_price_paise", { mode: "number" }).notNull(),
    changedBy: uuid("changed_by")
      .notNull()
      .references(() => users.id),
    reason: text("reason"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("price_history_shop_product_idx").on(t.shopProductId)],
);

/** Append-only stock ledger; shop_products holds the running balance. */
export const inventoryMovements = pgTable(
  "inventory_movements",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopProductId: uuid("shop_product_id")
      .notNull()
      .references(() => shopProducts.id, { onDelete: "cascade" }),
    channel: text("channel", { enum: ["ONLINE", "OFFLINE"] }).notNull(),
    /** Negative for consumption, positive for restock. */
    deltaUnits: stockUnits("delta_units").notNull(),
    previousUnits: stockUnits("previous_units").notNull(),
    newUnits: stockUnits("new_units").notNull(),
    reason: text("reason").notNull(),
    orderId: uuid("order_id"),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    /**
     * Bulk product upload (docs/product-import-2026-10): what wrote this movement
     * (`bulk_upload`) and the import job. Null on every movement written before
     * migration 0077 and by every other flow.
     */
    source: text("source"),
    importJobId: uuid("import_job_id"),
  },
  (t) => [index("inventory_movements_sp_idx").on(t.shopProductId)],
);

/* ----------------------------------------------------------------- cart */

export const carts = pgTable(
  "carts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [uniqueIndex("carts_user_unique").on(t.userId)],
);

export const cartItems = pgTable(
  "cart_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    cartId: uuid("cart_id")
      .notNull()
      .references(() => carts.id, { onDelete: "cascade" }),
    shopProductId: uuid("shop_product_id")
      .notNull()
      .references(() => shopProducts.id, { onDelete: "cascade" }),
    /** Sellable units (not milli-units): whole for packaged goods, up to three decimals for loose ones (D-95). */
    quantity: numeric("quantity", { precision: 10, scale: 3, mode: "number" }).notNull(),
    /** The chosen pack (shop_products.pack_options key, e.g. "500g"); "" = no pack / the default pack. */
    packKey: text("pack_key").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("cart_items_cart_product_pack_unique").on(t.cartId, t.shopProductId, t.packKey),
    index("cart_items_cart_idx").on(t.cartId),
    check("cart_items_quantity_positive", sql`${t.quantity} > 0`),
  ],
);

/* --------------------------------------------------------------- orders */

export const orders = pgTable(
  "orders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orderNumber: text("order_number").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "restrict" }),
    addressId: uuid("address_id").references(() => addresses.id),
    /** Address is snapshotted so later edits never rewrite delivery history. */
    deliveryAddressSnapshot: jsonb("delivery_address_snapshot").$type<{
      line1: string;
      line2?: string | null;
      area?: string | null;
      city: string;
      pincode: string;
      /** Carried forward from the address at order time — delivery-assignment
       * (Slice C) needs the customer's coordinates without re-geocoding. */
      latitude?: string | null;
      longitude?: string | null;
      /** For the rider on an active job (GS-047). */
      landmark?: string | null;
      deliveryInstructions?: string | null;
    } | null>(),
    /**
     * 0216, onboarding v2 (docs/onboarding-v2-2026-11, flag onboarding_v2): a delivery order placed before the
     * customer gave the address (asked right after payment). While set, rider dispatch does not start; setting
     * the address clears it. NULL on every other order.
     */
    addressPendingSince: timestamp("address_pending_since", { withTimezone: true }),
    status: orderStatusEnum("status").notNull().default("PENDING"),
    source: orderSourceEnum("source").notNull().default("DIRECT"),
    orderType: orderTypeEnum("order_type").notNull().default("PERSONAL"),
    paymentMethod: paymentMethodEnum("payment_method").notNull().default("WALLET"),
    /**
     * `checkout:<userId>:<requestId>:<shopId>` — the per-shop idempotency key of
     * the checkout that created the order. Replays of a COD checkout (which has
     * no wallet debit to find) are recognised through it. Null for older and
     * subscription orders.
     */
    checkoutKey: text("checkout_key"),
    /** COD: when the cash was collected (the order counts as paid from then). */
    codCollectedAt: timestamp("cod_collected_at", { withTimezone: true }),
    /** Placed after the customer confirmed the shop was closed: processed once it opens. */
    placedWhileClosed: boolean("placed_while_closed").notNull().default(false),
    /** When the shop was expected to open, at the time of ordering (informational). */
    expectedOpenAt: timestamp("expected_open_at", { withTimezone: true }),
    /** Set when the "shop is open, orders are waiting" alert has been sent (one alert only). */
    shopOpenAlertSentAt: timestamp("shop_open_alert_sent_at", { withTimezone: true }),
    /** Society of the delivery address (society rider rules, security, society visibility). */
    societyId: uuid("society_id").references(() => societies.id, { onDelete: "set null" }),
    /** 0121 (feature 11): the delivered order was confirmed complete; status stays DELIVERED. */
    completedAt: timestamp("completed_at", { withTimezone: true }),
    /**
     * docs/close-old-orders-2026-12 (0265): an order over a day old closed by its customer or its shop.
     * COMPLETE = marked delivered with no money step (no cash-on-delivery collection, shop payout, commission,
     * referral reward or invoice); REJECT = cancelled through the normal cancel (a paid order is refunded).
     * Null for every other order.
     */
    closedAsOldAt: timestamp("closed_as_old_at", { withTimezone: true }),
    closedAsOldBy: uuid("closed_as_old_by").references(() => users.id, { onDelete: "set null" }),
    closedAsOldOutcome: text("closed_as_old_outcome", { enum: ["COMPLETE", "REJECT"] }),
    /** B2B only: the approved shop buying for its business. Null for PERSONAL. */
    buyerShopId: uuid("buyer_shop_id").references(() => shops.id, { onDelete: "restrict" }),
    /**
     * Billing v2 (0127): a customer's own GSTIN entered at checkout, which
     * makes the shop's invoice B2B. VERIFIED when the GST check found it
     * active; UNVERIFIED when the check was unavailable (format and check
     * digit are always valid).
     */
    buyerGstin: text("buyer_gstin"),
    buyerLegalName: text("buyer_legal_name"),
    buyerGstinStatus: text("buyer_gstin_status", { enum: ["VERIFIED", "UNVERIFIED"] }),
    subtotalPaise: bigint("subtotal_paise", { mode: "number" }).notNull(),
    deliveryFeePaise: bigint("delivery_fee_paise", { mode: "number" })
      .notNull()
      .default(0),
    /**
     * Tax charged ON TOP of the item prices. Always 0: GoKesari prices already
     * include GST, so adding tax here would charge it twice. The GST included in
     * the prices is taxIncludedPaise (informational, never part of the total).
     */
    taxPaise: bigint("tax_paise", { mode: "number" }).notNull().default(0),
    totalPaise: bigint("total_paise", { mode: "number" }).notNull(),
    /**
     * GST (and cess) INCLUDED in the goods' prices, summed from the lines'
     * taxPaise at checkout (migration 0185). Never added to totalPaise. Null
     * when not recorded (orders before 0183, or a line with no known rate).
     */
    taxIncludedPaise: bigint("tax_included_paise", { mode: "number" }),
    /** Set once the wallet deduction has actually completed. */
    paidAt: timestamp("paid_at", { withTimezone: true }),
    deliveryDate: date("delivery_date"),
    notes: text("notes"),
    cancellationReason: text("cancellation_reason"),
    /** Chosen at checkout, when set — see delivery-feasibility.ts. Null for
     * orders placed before this existed, or where no window was offered. */
    deliveryWindow: deliveryWindowEnum("delivery_window"),
    /** The deadline promised for `deliveryWindow`. Never set unless the
     * system determined it was actually achievable at checkout time. */
    promisedByAt: timestamp("promised_by_at", { withTimezone: true }),
    /** F5: the capacity slot this order was booked into ("2026-10-05T14" for
     * an hour, "2026-10-05" for a scheduled day, IST). Null when slot capacity
     * was off or the order has no delivery window. */
    deliverySlotKey: text("delivery_slot_key"),
    /**
     * GS-027: the time slot the customer chose for a SCHEDULED delivery
     * (delivery_slot_key is then "YYYY-MM-DD@HH:MM"). Null for "deliver now"
     * and for scheduled orders placed without a time.
     */
    scheduledSlotStart: timestamp("scheduled_slot_start", { withTimezone: true }),
    scheduledSlotEnd: timestamp("scheduled_slot_end", { withTimezone: true }),
    /**
     * NEW-007: the shop must accept by this time or the order is cancelled
     * with a full refund (rule shopAcceptance). Set at checkout for direct
     * orders while the rule is on; null otherwise.
     */
    acceptByAt: timestamp("accept_by_at", { withTimezone: true }),
    acceptReminderSentAt: timestamp("accept_reminder_sent_at", { withTimezone: true }),
    /**
     * Event layer: with rule shopAcceptance.onTimeout = ESCALATE, when support
     * was alerted that the shop let the accept-by time pass (the order is then
     * left for an operator instead of being cancelled). Stamped once.
     */
    acceptEscalatedAt: timestamp("accept_escalated_at", { withTimezone: true }),
    /** F6: the parent order (one reference for a multi-shop checkout). Null
     * for single-shop orders and for every order placed before F6. */
    /** F7: order-level coupon discount on this order (its share of a
     * multi-shop discount). totalPaise is already net of it. 0 = none. */
    discountPaise: bigint("discount_paise", { mode: "number" }).notNull().default(0),
    couponCode: text("coupon_code"),
    orderGroupId: uuid("order_group_id").references((): AnyPgColumn => orderGroups.id, { onDelete: "set null" }),
    /** When the shop accepted the order (CONFIRMED → ACCEPTED). */
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    /** When the shop finished packing (→ READY). */
    packedAt: timestamp("packed_at", { withTimezone: true }),
    /**
     * Paise already refunded while the order continued (removed or cheaper
     * substituted lines). `totalPaise` is reduced by the same amount, so a
     * later cancellation refunds only what is still held.
     */
    refundedPaise: bigint("refunded_paise", { mode: "number" }).notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("orders_number_unique").on(t.orderNumber),
    index("orders_user_idx").on(t.userId),
    index("orders_shop_idx").on(t.shopId),
    index("orders_status_idx").on(t.status),
    index("orders_created_idx").on(t.createdAt),
    index("orders_buyer_shop_idx").on(t.buyerShopId),
    index("orders_society_idx").on(t.societyId),
    index("orders_delivery_slot_idx").on(t.shopId, t.deliveryWindow, t.deliverySlotKey),
    index("orders_order_group_idx").on(t.orderGroupId),
    index("orders_open_alert_pending_idx")
      .on(t.shopId)
      .where(sql`${t.placedWhileClosed} AND ${t.shopOpenAlertSentAt} IS NULL`),
    uniqueIndex("orders_checkout_key_unique").on(t.checkoutKey),
    index("orders_address_pending_idx").on(t.userId).where(sql`${t.addressPendingSince} IS NOT NULL`),
    check(
      "orders_totals_non_negative",
      sql`${t.subtotalPaise} >= 0 AND ${t.totalPaise} >= 0`,
    ),
    check(
      "orders_buyer_shop_matches_type",
      sql`(${t.orderType} = 'B2B') = (${t.buyerShopId} IS NOT NULL)`,
    ),
  ],
);

/**
 * Immutable line items. Price and product name are snapshotted at order time so a
 * later price change can never rewrite the value of a completed order (§13, §34).
 */
export const orderItems = pgTable(
  "order_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    shopProductId: uuid("shop_product_id")
      .notNull()
      .references(() => shopProducts.id, { onDelete: "restrict" }),
    productNameSnapshot: text("product_name_snapshot").notNull(),
    unitSnapshot: text("unit_snapshot").notNull(),
    /** docs/food-pack-sizes-2026-12: the pack bought (key and label); the label is also in the name snapshot. */
    packKey: text("pack_key"),
    packLabel: text("pack_label"),
    unitPricePaise: bigint("unit_price_paise", { mode: "number" }).notNull(),
    /** Milli-units, so 2.5 L is exactly 2500. */
    quantityMilli: integer("quantity_milli").notNull(),
    lineTotalPaise: bigint("line_total_paise", { mode: "number" }).notNull(),
    /** D-91: the product's MRP when it was sold (products.mrp_paise); null when it had none (loose goods). */
    mrpPaise: bigint("mrp_paise", { mode: "number" }),
    /*
     * Tax snapshot at checkout (migration 0185; null on older orders). The line's
     * classification when it was ordered (listing → master product → dated HSN
     * table) and the GST + cess INCLUDED in lineTotalPaise: taxable + tax = line
     * total. A shop that charges no GST records taxable = line total, tax = 0.
     * gstRateBp null = no rate was known (taxable / tax null too).
     */
    hsnCode: text("hsn_code"),
    gstRateBp: integer("gst_rate_bp"),
    cessBp: integer("cess_bp"),
    taxablePaise: bigint("taxable_paise", { mode: "number" }),
    taxPaise: bigint("tax_paise", { mode: "number" }),
    /* ------------------------------------------ fulfilment (Slice 3) —
     * the original snapshot above is never rewritten; a substitute is
     * recorded alongside it so the order keeps its history. */
    fulfilmentStatus: orderItemFulfilmentEnum("fulfilment_status").notNull().default("PENDING"),
    substituteShopProductId: uuid("substitute_shop_product_id").references(() => shopProducts.id, {
      onDelete: "restrict",
    }),
    substituteNameSnapshot: text("substitute_name_snapshot"),
    substituteUnitSnapshot: text("substitute_unit_snapshot"),
    substituteQuantityMilli: integer("substitute_quantity_milli"),
    /** What the customer pays for the substitute — never more than the original line. */
    substituteLineTotalPaise: bigint("substitute_line_total_paise", { mode: "number" }),
    /** D-91: the substitute's MRP when it was proposed. */
    substituteMrpPaise: bigint("substitute_mrp_paise", { mode: "number" }),
    fulfilmentNote: text("fulfilment_note"),
    fulfilmentUpdatedAt: timestamp("fulfilment_updated_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("order_items_order_idx").on(t.orderId),
    check("order_items_quantity_positive", sql`${t.quantityMilli} > 0`),
    check(
      "order_items_amounts_non_negative",
      sql`${t.unitPricePaise} >= 0 AND ${t.lineTotalPaise} >= 0`,
    ),
    check(
      "order_items_mrp_non_negative",
      sql`(${t.mrpPaise} IS NULL OR ${t.mrpPaise} >= 0) AND (${t.substituteMrpPaise} IS NULL OR ${t.substituteMrpPaise} >= 0)`,
    ),
  ],
);

export const orderStatusHistory = pgTable(
  "order_status_history",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    previousStatus: orderStatusEnum("previous_status"),
    newStatus: orderStatusEnum("new_status").notNull(),
    changedBy: uuid("changed_by").references(() => users.id),
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("order_status_history_order_idx").on(t.orderId)],
);

/* ---------------------------------------------------- delivery assignment
 * (delivery-system Part 58 follow-up, Slice C). One row per order for now —
 * multi-order batching (Phase 2) would attach several deliveryOrders to a
 * shared route/batch, not change this table's shape. */

export const deliveryOrderStatusEnum = pgEnum("delivery_order_status", [
  "OFFERED",
  "ACCEPTED",
  "REJECTED",
  "PICKED_UP",
  "DELIVERED",
  "CANCELLED",
  /** Rider could not complete the drop (customer unavailable, etc.). */
  "FAILED",
]);

export const deliveryOrders = pgTable(
  "delivery_orders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "restrict" }),
    deliveryPartnerId: uuid("delivery_partner_id")
      .notNull()
      .references(() => deliveryPartners.id, { onDelete: "restrict" }),
    status: deliveryOrderStatusEnum("status").notNull().default("OFFERED"),
    /** Haversine straight-line distance, shop → customer, at assignment time — not a road-distance API call (see haversine.ts). */
    distanceKm: text("distance_km"),
    /** F4: "ROAD" when distanceKm and the durations came from a routing service, "STRAIGHT_LINE" for the fallback; null before F4. */
    routeSource: text("route_source", { enum: ["ROAD", "STRAIGHT_LINE"] }),
    /** F4: expected shop → customer travel time, seconds. */
    legDurationSeconds: integer("leg_duration_seconds"),
    /** F4: expected rider → shop travel time when the offer was made, seconds. */
    pickupDurationSeconds: integer("pickup_duration_seconds"),
    offeredAt: timestamp("offered_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    pickedUpAt: timestamp("picked_up_at", { withTimezone: true }),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancellationReason: text("cancellation_reason"),
    /* ---------------------------------------- handover (Slice 4, GS-041/043) */
    /** 4-digit code the shop reads to the rider at pickup; set when the rider accepts. */
    pickupCode: text("pickup_code"),
    /**
     * Legacy: the plain-text customer code written before migration 0059. No
     * longer written; still accepted for a drop that was under way when 0059
     * was applied, and cleared once used. Dropped in a later release.
     */
    deliveryOtp: text("delivery_otp"),
    deliveryOtpAttempts: integer("delivery_otp_attempts").notNull().default(0),
    /**
     * The customer's 4-digit delivery code, as a salted HMAC (services/delivery-otp.ts) —
     * never stored in plain text. Set when the rider starts the drop or the
     * customer asks for a new code; cleared when the code is used.
     */
    deliveryOtpHash: text("delivery_otp_hash"),
    /** When the current code was sent to the customer (resend cooldown). */
    deliveryOtpSentAt: timestamp("delivery_otp_sent_at", { withTimezone: true }),
    /** New codes the customer asked for on this delivery (limit: rule deliveryOtp.maxResends). */
    deliveryOtpResends: integer("delivery_otp_resends").notNull().default(0),
    /** When the code was used to confirm the drop; a used code never works again. */
    deliveryOtpUsedAt: timestamp("delivery_otp_used_at", { withTimezone: true }),
    /** Set once wrong codes reach rule deliveryOtp.maxAttempts: only operations can confirm the drop. */
    deliveryOtpLockedAt: timestamp("delivery_otp_locked_at", { withTimezone: true }),
    /** The support ticket (grievance) raised by the lockout. */
    deliveryOtpTicketId: uuid("delivery_otp_ticket_id").references((): AnyPgColumn => grievances.id, {
      onDelete: "set null",
    }),
    outForDeliveryAt: timestamp("out_for_delivery_at", { withTimezone: true }),
    /** Rider checkpoints (no status change): reached the shop / reached the customer's door or gate. */
    arrivedAtShopAt: timestamp("arrived_at_shop_at", { withTimezone: true }),
    arrivedAtCustomerAt: timestamp("arrived_at_customer_at", { withTimezone: true }),
    failedAt: timestamp("failed_at", { withTimezone: true }),
    failureReason: text("failure_reason"),
    /** 0196 (Module 4, rule deliveryProof.failureReasons): the reason picked from the fixed list; null for free text. */
    failureReasonCode: text("failure_reason_code", {
      enum: ["CUSTOMER_NOT_AVAILABLE", "WRONG_ADDRESS", "REFUSED", "PHONE_UNREACHABLE", "OTHER"],
    }),
    /** 0196 (Module 4, rule deliveryProof.captureGps): the rider's position when marking delivered / failed. Operations only. */
    deliveredLatitude: doublePrecision("delivered_latitude"),
    deliveredLongitude: doublePrecision("delivered_longitude"),
    deliveredAccuracyM: integer("delivered_accuracy_m"),
    failedLatitude: doublePrecision("failed_latitude"),
    failedLongitude: doublePrecision("failed_longitude"),
    /** How delivery was confirmed: CUSTOMER_OTP, or OPERATOR_OVERRIDE (proof note required). */
    deliveryConfirmation: text("delivery_confirmation"),
    proofNote: text("proof_note"),
    /** Riders who declined or let this order's offer expire — never re-offered it (GA-009 fallback). */
    rejectedPartnerIds: uuid("rejected_partner_ids").array().notNull().default(sql`'{}'::uuid[]`),
    /** GA-005: the trip this delivery is batched into with the rider's other orders; null = carried alone. */
    tripId: uuid("trip_id").references((): AnyPgColumn => deliveryTrips.id, { onDelete: "set null" }),
    /* Rider App v2 (0212, rule riderPayPlans): the pay quoted to the rider, locked when they accept. */
    quotePaise: integer("quote_paise"),
    quoteBreakdown: jsonb("quote_breakdown").$type<import("@/lib/rider-pay-plan").PayQuote>(),
    payPlanId: uuid("pay_plan_id"),
    quotedAt: timestamp("quoted_at", { withTimezone: true }),
    /** 0212: the reason picked when the rider turned the offer down (TOO_FAR, VEHICLE, ENDING_SHIFT, OTHER). */
    rejectReasonCode: text("reject_reason_code"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    // One active delivery assignment per order, pre-batching.
    uniqueIndex("delivery_orders_order_id_unique").on(t.orderId),
    index("delivery_orders_partner_idx").on(t.deliveryPartnerId),
    index("delivery_orders_status_idx").on(t.status),
    index("delivery_orders_trip_idx").on(t.tripId),
  ],
);

/** NEW-007: a shop's acceptance-timeout record — reminders sent and orders missed (30-day miss rate). */
export const shopSlaEvents = pgTable(
  "shop_sla_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "cascade" }),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["REMINDER", "MISSED"] }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("shop_sla_events_shop_idx").on(t.shopId, t.createdAt),
    uniqueIndex("shop_sla_events_order_kind_unique").on(t.orderId, t.kind),
  ],
);

/** NEW-007: the rider's photo at the door, stored in stored_images (purpose DELIVERY_PROOF). */
export const deliveryProofs = pgTable(
  "delivery_proofs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    deliveryOrderId: uuid("delivery_order_id")
      .notNull()
      .references(() => deliveryOrders.id, { onDelete: "cascade" }),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    storedImageId: uuid("stored_image_id")
      .notNull()
      .references(() => storedImages.id, { onDelete: "restrict" }),
    /** 0121 (feature 9): the optional photo at pickup, or the photo at the door; 0196 (Module 4): the customer's signature. */
    kind: text("kind", { enum: ["PICKUP", "DELIVERY", "SIGNATURE"] }).notNull().default("DELIVERY"),
    /** 0188: who signed (optional, SIGNATURE only). */
    signerName: text("signer_name"),
    /** 0188 (rule deliveryProof.captureGps): where the photo / signature was taken. Operations only. */
    latitude: doublePrecision("latitude"),
    longitude: doublePrecision("longitude"),
    uploadedBy: uuid("uploaded_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("delivery_proofs_delivery_idx").on(t.deliveryOrderId), index("delivery_proofs_order_idx").on(t.orderId)],
);

/**
 * NEW-007: the shop's tax invoice (or bill of supply, for a shop without a
 * verified GSTIN) for one delivered order. Immutable: `snapshot` holds
 * everything printed. Numbered per shop per financial year without gaps
 * (invoice_counters, row-locked).
 */
export const taxInvoices = pgTable(
  "tax_invoices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "restrict" }),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "restrict" }),
    invoiceNumber: text("invoice_number").notNull(),
    /** "2026-27" (April–March). */
    financialYear: text("financial_year").notNull(),
    sequence: integer("sequence").notNull(),
    kind: text("kind", { enum: ["TAX_INVOICE", "BILL_OF_SUPPLY"] }).notNull(),
    supplyType: text("supply_type", { enum: ["INTRA", "INTER"] }).notNull(),
    taxablePaise: bigint("taxable_paise", { mode: "number" }).notNull(),
    cgstPaise: bigint("cgst_paise", { mode: "number" }).notNull(),
    sgstPaise: bigint("sgst_paise", { mode: "number" }).notNull(),
    igstPaise: bigint("igst_paise", { mode: "number" }).notNull(),
    totalPaise: bigint("total_paise", { mode: "number" }).notNull(),
    snapshot: jsonb("snapshot").$type<Record<string, unknown>>().notNull(),
    issuedAt: timestamp("issued_at", { withTimezone: true }).notNull().defaultNow(),
    /**
     * Billing v2 (0127): an issued invoice is never renumbered, changed or
     * deleted (trigger); a cancellation only marks it CANCELLED, with who,
     * when and why — the number stays used.
     */
    status: text("status", { enum: ["ISSUED", "CANCELLED"] }).notNull().default("ISSUED"),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelledBy: uuid("cancelled_by"),
    cancelReason: text("cancel_reason"),
  },
  (t) => [
    uniqueIndex("tax_invoices_order_unique").on(t.orderId),
    // Module 2: unique per supplier (shop), as GST requires — the 16-character
    // GST numbering (GK2627-000001) repeats across shops by design.
    uniqueIndex("tax_invoices_shop_number_unique").on(t.shopId, t.invoiceNumber),
    uniqueIndex("tax_invoices_shop_seq_unique").on(t.shopId, t.financialYear, t.sequence),
  ],
);

/* ================================================== Module 2: GST compliance
 * docs/three-modules-2026-10/MODULE2_ACCOUNTING_INTEGRATION.md §GST.
 */

/**
 * GST thresholds and rules as data, dated: the row in force on a document's
 * date applies (thresholds change — e.g. the B2CL limit). Never hard-coded.
 */
export const gstRules = pgTable(
  "gst_rules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    key: text("key").notNull(),
    value: jsonb("value").$type<unknown>().notNull(),
    effectiveFrom: date("effective_from").notNull(),
    effectiveTo: date("effective_to"),
    note: text("note"),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("gst_rules_key_from_unique").on(t.key, t.effectiveFrom)],
);

/** Fallback GST rate by HSN prefix, dated — for products with no rate on record. Filled by the CA, not seeded. */
export const hsnTaxRates = pgTable(
  "hsn_tax_rates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    hsnPrefix: text("hsn_prefix").notNull(),
    rateBp: integer("rate_bp").notNull(),
    cessBp: integer("cess_bp").notNull().default(0),
    description: text("description"),
    effectiveFrom: date("effective_from").notNull(),
    effectiveTo: date("effective_to"),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("hsn_tax_rates_prefix_from_unique").on(t.hsnPrefix, t.effectiveFrom),
    check("hsn_tax_rates_rate_range", sql`${t.rateBp} BETWEEN 0 AND 10000 AND ${t.cessBp} BETWEEN 0 AND 100000`),
  ],
);

/**
 * GST credit note issued by the shop when money is refunded on an order it
 * has invoiced (refund, return). Its own series per shop per financial year.
 * `source_ref` (the refund adjustment) is unique: one note per refund, ever.
 */
export const creditNotes = pgTable(
  "credit_notes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "restrict" }),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "restrict" }),
    taxInvoiceId: uuid("tax_invoice_id")
      .notNull()
      .references(() => taxInvoices.id, { onDelete: "restrict" }),
    creditNoteNumber: text("credit_note_number").notNull(),
    financialYear: text("financial_year").notNull(),
    sequence: integer("sequence").notNull(),
    reason: text("reason", { enum: ["REFUND", "RETURN", "CANCELLATION"] }).notNull(),
    /** Goods came back to the shop (a return): the shop software's stock goes up. */
    restock: boolean("restock").notNull().default(false),
    sourceRef: text("source_ref").notNull(),
    taxablePaise: bigint("taxable_paise", { mode: "number" }).notNull(),
    cgstPaise: bigint("cgst_paise", { mode: "number" }).notNull(),
    sgstPaise: bigint("sgst_paise", { mode: "number" }).notNull(),
    igstPaise: bigint("igst_paise", { mode: "number" }).notNull(),
    totalPaise: bigint("total_paise", { mode: "number" }).notNull(),
    snapshot: jsonb("snapshot").$type<Record<string, unknown>>().notNull(),
    issuedAt: timestamp("issued_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("credit_notes_source_unique").on(t.sourceRef),
    uniqueIndex("credit_notes_shop_number_unique").on(t.shopId, t.creditNoteNumber),
    uniqueIndex("credit_notes_shop_seq_unique").on(t.shopId, t.financialYear, t.sequence),
    index("credit_notes_invoice_idx").on(t.taxInvoiceId),
    check("credit_notes_total_positive", sql`${t.totalPaise} > 0`),
  ],
);

export const creditNoteCounters = pgTable(
  "credit_note_counters",
  {
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "cascade" }),
    financialYear: text("financial_year").notNull(),
    lastNumber: integer("last_number").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.shopId, t.financialYear] })],
);

/** E-invoice (IRN + signed QR) obtained through the GSP for a B2B tax invoice. */
export const einvoiceRecords = pgTable(
  "einvoice_records",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    taxInvoiceId: uuid("tax_invoice_id")
      .notNull()
      .references(() => taxInvoices.id, { onDelete: "restrict" }),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "restrict" }),
    gsp: text("gsp").notNull(),
    /** Sent to the GSP so a retried request returns the same IRN. */
    requestId: text("request_id").notNull(),
    status: text("status", { enum: ["PENDING", "GENERATED", "FAILED", "CANCELLED"] }).notNull().default("PENDING"),
    irn: text("irn"),
    ackNo: text("ack_no"),
    ackDate: timestamp("ack_date", { withTimezone: true }),
    signedInvoice: text("signed_invoice"),
    signedQr: text("signed_qr"),
    errorCode: text("error_code"),
    errorMessage: text("error_message"),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelReason: text("cancel_reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("einvoice_records_invoice_unique").on(t.taxInvoiceId),
    uniqueIndex("einvoice_records_request_unique").on(t.requestId),
    uniqueIndex("einvoice_records_irn_unique").on(t.irn),
  ],
);

/** E-way bill through the GSP, when the value and state rules require one. */
export const ewayBills = pgTable(
  "eway_bills",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    taxInvoiceId: uuid("tax_invoice_id")
      .notNull()
      .references(() => taxInvoices.id, { onDelete: "restrict" }),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "restrict" }),
    gsp: text("gsp").notNull(),
    status: text("status", { enum: ["PENDING", "GENERATED", "FAILED", "CANCELLED"] }).notNull().default("PENDING"),
    ewbNo: text("ewb_no"),
    validUpto: timestamp("valid_upto", { withTimezone: true }),
    distanceKm: integer("distance_km"),
    vehicleNo: text("vehicle_no"),
    errorMessage: text("error_message"),
    /** Billing v2 (0132, §9.8): Part B updates, validity extensions and cancellation. */
    partBUpdatedAt: timestamp("part_b_updated_at", { withTimezone: true }),
    extensions: integer("extensions").notNull().default(0),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelReason: text("cancel_reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("eway_bills_invoice_unique").on(t.taxInvoiceId)],
);

/** GSTIN look-ups through the GSP (cached; also the evidence of what the portal said). */
export const gstinLookups = pgTable(
  "gstin_lookups",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    gstin: text("gstin").notNull(),
    provider: text("provider").notNull(),
    found: boolean("found").notNull(),
    legalName: text("legal_name"),
    tradeName: text("trade_name"),
    status: text("status"),
    stateCode: text("state_code"),
    taxpayerType: text("taxpayer_type"),
    registrationDate: date("registration_date"),
    address: text("address"),
    raw: jsonb("raw").$type<Record<string, unknown>>(),
    lookedUpBy: uuid("looked_up_by").references(() => users.id, { onDelete: "set null" }),
    lookedUpAt: timestamp("looked_up_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("gstin_lookups_gstin_idx").on(t.gstin, t.lookedUpAt)],
);

/** Who downloaded which shop's GSTR-1-ready export, and what it contained. */
export const gstReturnExports = pgTable(
  "gst_return_exports",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "cascade" }),
    period: text("period").notNull(),
    format: text("format", { enum: ["JSON", "XLSX"] }).notNull(),
    counts: jsonb("counts").$type<Record<string, number>>().notNull().default({}),
    checksum: text("checksum").notNull(),
    generatedBy: uuid("generated_by").references(() => users.id, { onDelete: "set null" }),
    generatedAt: timestamp("generated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("gst_return_exports_shop_idx").on(t.shopId, t.period)],
);

export type CreditNote = typeof creditNotes.$inferSelect;
export type EinvoiceRecord = typeof einvoiceRecords.$inferSelect;

export const invoiceCounters = pgTable(
  "invoice_counters",
  {
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "cascade" }),
    financialYear: text("financial_year").notNull(),
    lastNumber: integer("last_number").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.shopId, t.financialYear] })],
);

/**
 * GA-005: a rider's trip carrying several orders. Only membership is stored
 * (delivery_orders.trip_id); the pickup-and-drop sequence and arrival
 * estimates are worked out from the members' current statuses whenever they
 * are read (delivery-trips.ts), so they can never go stale.
 */
export const deliveryTrips = pgTable(
  "delivery_trips",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    deliveryPartnerId: uuid("delivery_partner_id")
      .notNull()
      .references(() => deliveryPartners.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("delivery_trips_partner_idx").on(t.deliveryPartnerId)],
);
export type DeliveryTrip = typeof deliveryTrips.$inferSelect;
export type DeliveryProof = typeof deliveryProofs.$inferSelect;
export type TaxInvoice = typeof taxInvoices.$inferSelect;

/**
 * "Find rider" search state, one row per order (see delivery-assignment.ts).
 * Tracks how long and how often the platform has tried to match a rider so
 * retries are bounded by configurable rules rather than looping forever.
 */
export const riderSearches = pgTable(
  "rider_searches",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    status: text("status", { enum: ["SEARCHING", "ASSIGNED", "STOPPED"] }).notNull().default("SEARCHING"),
    stopReason: text("stop_reason", {
      enum: [
        "RIDER_ACCEPTED",
        "ORDER_CANCELLED",
        "ORDER_NOT_READY",
        "WINDOW_EXPIRED",
        "RETRY_LIMIT",
        "TIME_LIMIT",
        "STOPPED_BY_SHOP",
      ],
    }),
    attempts: integer("attempts").notNull().default(0),
    /** Rule values in force when the search (re)started, so a later rule change never moves the goalposts. */
    maxAttempts: integer("max_attempts").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    lastAttemptAt: timestamp("last_attempt_at", { withTimezone: true }),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }),
    stoppedAt: timestamp("stopped_at", { withTimezone: true }),
    /** Event layer: when support was told no rider had accepted within rule dispatch.alertSupportAfterMinutes. Once per search. */
    supportAlertedAt: timestamp("support_alerted_at", { withTimezone: true }),
    startedBy: uuid("started_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("rider_searches_order_unique").on(t.orderId),
    index("rider_searches_status_next_idx").on(t.status, t.nextAttemptAt),
  ],
);

/** One row per matching attempt — who triggered it, and what came of it. */
export const dispatchAttempts = pgTable(
  "dispatch_attempts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    searchId: uuid("search_id").references(() => riderSearches.id, { onDelete: "set null" }),
    attemptNo: integer("attempt_no").notNull(),
    trigger: text("trigger", { enum: ["SHOP_MANUAL", "AUTO_READY", "SWEEP", "REOFFER"] }).notNull(),
    outcome: text("outcome", { enum: ["OFFERED", "NO_RIDER", "STOPPED", "ERROR"] }).notNull(),
    deliveryOrderId: uuid("delivery_order_id").references(() => deliveryOrders.id, { onDelete: "set null" }),
    deliveryPartnerId: uuid("delivery_partner_id").references(() => deliveryPartners.id, { onDelete: "set null" }),
    detail: text("detail"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("dispatch_attempts_order_idx").on(t.orderId, t.createdAt)],
);

/**
 * Admin-configurable earnings rates (Part 58 §11) — same "one active row"
 * pattern as registrationFees. Changes are audited via recordAudit(), not a
 * dedicated history table: lower-stakes than the registration fee, which
 * has direct legal/billing weight.
 */
export const deliveryEarningsConfig = pgTable(
  "delivery_earnings_config",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    baseFeePaise: bigint("base_fee_paise", { mode: "number" }).notNull(),
    perKmFeePaise: bigint("per_km_fee_paise", { mode: "number" }).notNull(),
    isActive: boolean("is_active").notNull().default(true),
    note: text("note"),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check("delivery_earnings_config_non_negative", sql`${t.baseFeePaise} >= 0 AND ${t.perKmFeePaise} >= 0`),
  ],
);

/** One row per completed delivery — the "transparent, delivery-wise earnings statement" the brief calls for. Idempotent on deliveryOrderId. */
export const deliveryPartnerEarnings = pgTable(
  "delivery_partner_earnings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    deliveryPartnerId: uuid("delivery_partner_id")
      .notNull()
      .references(() => deliveryPartners.id, { onDelete: "restrict" }),
    /** Null for a return-pickup earning (see returnPickupId). */
    deliveryOrderId: uuid("delivery_order_id").references(() => deliveryOrders.id, { onDelete: "restrict" }),
    /** Set for the flat fee a rider earns for collecting a customer return. */
    returnPickupId: uuid("return_pickup_id"),
    basePaise: bigint("base_paise", { mode: "number" }).notNull(),
    distancePaise: bigint("distance_paise", { mode: "number" }).notNull(),
    /* Breakdown added with the slot/incentive engine. `totalPaise` is the net
     * the rider is paid: base + distance + order component + slot incentive +
     * minimum top-up + order incentive + other incentive − deductions. */
    orderComponentPaise: bigint("order_component_paise", { mode: "number" }).notNull().default(0),
    slotIncentivePaise: bigint("slot_incentive_paise", { mode: "number" }).notNull().default(0),
    minTopUpPaise: bigint("min_top_up_paise", { mode: "number" }).notNull().default(0),
    orderIncentivePaise: bigint("order_incentive_paise", { mode: "number" }).notNull().default(0),
    otherIncentivePaise: bigint("other_incentive_paise", { mode: "number" }).notNull().default(0),
    deductionsPaise: bigint("deductions_paise", { mode: "number" }).notNull().default(0),
    /** The slot whose rates applied (null when none matched and the default rates were used). */
    slotId: uuid("slot_id"),
    totalPaise: bigint("total_paise", { mode: "number" }).notNull(),
    /** Set when this earning is included in a rider payout batch (GS-064). */
    payoutId: uuid("payout_id"),
    /* Rider App v2 (0212): the locked quote and the pay plan the earning was worked out on (null = flat rate). */
    quotePaise: integer("quote_paise"),
    payPlanId: uuid("pay_plan_id"),
    planBreakdown: jsonb("plan_breakdown").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("delivery_partner_earnings_order_unique").on(t.deliveryOrderId),
    uniqueIndex("delivery_partner_earnings_return_unique").on(t.returnPickupId),
    index("delivery_partner_earnings_payout_idx").on(t.payoutId),
    index("delivery_partner_earnings_partner_idx").on(t.deliveryPartnerId),
  ],
);

/* ------------------------------------------------------ shop suspensions
 * One row per suspension, with what the policy did to each open order at that
 * moment, so operations can see the impact and resolve the orders that need a
 * decision (services/shop-suspension.ts).
 */
export const shopSuspensions = pgTable(
  "shop_suspensions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "cascade" }),
    reason: text("reason").notNull(),
    /** What the owner is expected to do (shown in the notice), e.g. "Upload a valid FSSAI licence". */
    expectedAction: text("expected_action").notNull(),
    suspendedBy: uuid("suspended_by").references(() => users.id),
    effectiveAt: timestamp("effective_at", { withTimezone: true }).notNull().defaultNow(),
    status: text("status", { enum: ["ACTIVE", "LIFTED"] }).notNull().default("ACTIVE"),
    liftedAt: timestamp("lifted_at", { withTimezone: true }),
    liftedBy: uuid("lifted_by").references(() => users.id),
    liftNote: text("lift_note"),
    /** Policy in force and the counts it produced — a snapshot, not a live view. */
    policy: jsonb("policy").$type<Record<string, string>>().notNull().default({}),
    impact: jsonb("impact").$type<Record<string, number>>().notNull().default({}),
    /** 0220: what suspended the shop — DOCUMENT_FOLLOW_UP (reinstated automatically with onboarding_v2), else null. */
    /** 0242: TRIAL_UNPAID — a free trial ended and the standard fee was not paid within the grace days. */
    source: text("source", { enum: ["DOCUMENT_FOLLOW_UP", "TRIAL_UNPAID"] }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("shop_suspensions_shop_idx").on(t.shopId, t.createdAt),
    uniqueIndex("shop_suspensions_one_active").on(t.shopId).where(sql`${t.status} = 'ACTIVE'`),
  ],
);

export const shopSuspensionOrders = pgTable(
  "shop_suspension_orders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    suspensionId: uuid("suspension_id")
      .notNull()
      .references(() => shopSuspensions.id, { onDelete: "cascade" }),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    statusAtSuspension: text("status_at_suspension").notNull(),
    plannedAction: text("planned_action", { enum: ["CANCEL_REFUND", "CONTINUE", "REVIEW"] }).notNull(),
    /** CANCELLED: refunded and closed. CONTINUING: the shop finishes it. AWAITING_REVIEW: an operator decides. FAILED: the automatic action could not run — an operator must act. */
    outcome: text("outcome", { enum: ["CANCELLED", "CONTINUING", "AWAITING_REVIEW", "FAILED"] }).notNull(),
    note: text("note"),
    resolvedBy: uuid("resolved_by").references(() => users.id),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("shop_suspension_orders_unique").on(t.suspensionId, t.orderId),
    index("shop_suspension_orders_order_idx").on(t.orderId),
    index("shop_suspension_orders_outcome_idx").on(t.outcome),
  ],
);

/* ------------------------------------------- external price references
 * A reference price seen OUTSIDE Gokesari (a mandi, a manufacturer list, a
 * survey). It is information — never the shop's selling price and never the
 * MRP, and nothing here writes to either (services/price-references.ts).
 * Changes are appended to the history table.
 */
export const externalPriceReferences = pgTable(
  "external_price_references",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    pricePaise: bigint("price_paise", { mode: "number" }).notNull(),
    /** What the price is for, e.g. "per 500 g pack" or "per kg, loose". */
    unitBasis: text("unit_basis"),
    sourceType: text("source_type", {
      enum: ["MARKET_SURVEY", "MANUFACTURER", "GOVT_MANDI", "PARTNER_FEED", "PMD_IMPORT", "OTHER"],
    }).notNull(),
    sourceName: text("source_name").notNull(),
    /** The source's own identifier for the listing or record, where it has one. */
    sourceIdentifier: text("source_identifier"),
    referenceUrl: text("reference_url"),
    /** Where the price applies: market / city / locality. */
    marketLocation: text("market_location"),
    pincode: text("pincode"),
    /** When the price was observed at the source (not when it was entered). */
    referencedAt: timestamp("referenced_at", { withTimezone: true }).notNull(),
    verificationStatus: text("verification_status", { enum: ["UNVERIFIED", "VERIFIED", "REJECTED"] })
      .notNull()
      .default("UNVERIFIED"),
    verifiedBy: uuid("verified_by").references(() => users.id),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    verificationNote: text("verification_note"),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("external_price_refs_product_idx").on(t.productId, t.referencedAt),
    check("external_price_refs_price_positive", sql`${t.pricePaise} > 0`),
  ],
);

export const externalPriceReferenceHistory = pgTable(
  "external_price_reference_history",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    referenceId: uuid("reference_id")
      .notNull()
      .references(() => externalPriceReferences.id, { onDelete: "cascade" }),
    action: text("action", { enum: ["CREATED", "EDITED", "VERIFIED", "REJECTED", "REOPENED"] }).notNull(),
    previous: jsonb("previous").$type<Record<string, unknown> | null>(),
    next: jsonb("next").$type<Record<string, unknown>>().notNull(),
    note: text("note"),
    actorId: uuid("actor_id").references(() => users.id),
    actorRole: text("actor_role"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("external_price_ref_history_idx").on(t.referenceId, t.createdAt)],
);

/**
 * A shop owner's claim that the master MRP is wrong. The claimed figure lives
 * here until an operator decides; it never reaches products.mrp_paise on its own.
 */
export const mrpCorrections = pgTable(
  "mrp_corrections",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    shopId: uuid("shop_id").references(() => shops.id, { onDelete: "set null" }),
    claimedMrpPaise: bigint("claimed_mrp_paise", { mode: "number" }).notNull(),
    note: text("note"),
    submittedBy: uuid("submitted_by")
      .notNull()
      .references(() => users.id),
    status: text("status", { enum: ["PENDING", "ACCEPTED", "REJECTED"] }).notNull().default("PENDING"),
    /** The product's verification status before the dispute, restored if the claim is rejected. */
    previousVerificationStatus: text("previous_verification_status"),
    decidedBy: uuid("decided_by").references(() => users.id),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    decisionNote: text("decision_note"),
    appliedMrpPaise: bigint("applied_mrp_paise", { mode: "number" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("mrp_corrections_status_idx").on(t.status, t.createdAt),
    index("mrp_corrections_product_idx").on(t.productId),
    check("mrp_corrections_claim_non_negative", sql`${t.claimedMrpPaise} >= 0`),
  ],
);

/* ------------------------------------------------------- stored images
 * Uploaded images (product photos, return evidence). Kept in the database so
 * they survive redeploys on hosts with an ephemeral filesystem; the browser
 * shrinks them before upload (components/image-uploader.tsx) and the server
 * re-validates type, size and dimensions (services/image-store.ts).
 */
const bytea = customType<{ data: Buffer; default: false }>({
  dataType() {
    return "bytea";
  },
});

export const storedImages = pgTable(
  "stored_images",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id").references(() => users.id, { onDelete: "set null" }),
    /** DELIVERY_PROOF (NEW-007): the rider's photo at the door — private to the order's people. */
    /** RIDER_KYC_DOC (C5): a rider's identity document — served to admins only. */
    /** DISPUTE_EVIDENCE (event layer): a photo on a dispute case — its customer, shop and support only. */
    purpose: text("purpose", {
      enum: ["PRODUCT", "RETURN_EVIDENCE", "PROFILE_PHOTO", "DELIVERY_PROOF", "RIDER_KYC_DOC", "DISPUTE_EVIDENCE", "SOCIETY_PROOF" /* 0222 flow_f15 */],
    }).notNull(),
    contentType: text("content_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    width: integer("width").notNull(),
    height: integer("height").notNull(),
    sha256: text("sha256").notNull(),
    /**
     * Where the bytes are (Module 1). DB: in `data`, as before. DISK: a file
     * under MEDIA_DIR (outside the web root) named by `storage_key`, a random
     * name — never a path a user chose. Served only through /api/images/{id}.
     */
    storage: text("storage", { enum: ["DB", "DISK"] }).notNull().default("DB"),
    storageKey: text("storage_key"),
    data: bytea("data"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("stored_images_owner_idx").on(t.ownerId),
    index("stored_images_sha_idx").on(t.sha256),
    check(
      "stored_images_bytes_present",
      sql`(${t.storage} = 'DB' AND ${t.data} IS NOT NULL) OR (${t.storage} = 'DISK' AND ${t.storageKey} IS NOT NULL)`,
    ),
  ],
);

/**
 * Module 1: smaller copies of a processed product photo. The stored_images row
 * itself is the LARGE WebP; THUMB and MEDIUM live here, stored the same way.
 * GET /api/images/{id}?size=thumb|medium serves them (falls back to the
 * stored_images row when a photo has no variants, e.g. older uploads).
 */
export const storedImageVariants = pgTable(
  "stored_image_variants",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storedImageId: uuid("stored_image_id")
      .notNull()
      .references(() => storedImages.id, { onDelete: "cascade" }),
    variant: text("variant", { enum: ["THUMB", "MEDIUM"] }).notNull(),
    contentType: text("content_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    width: integer("width").notNull(),
    height: integer("height").notNull(),
    storage: text("storage", { enum: ["DB", "DISK"] }).notNull().default("DB"),
    storageKey: text("storage_key"),
    data: bytea("data"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("stored_image_variants_unique").on(t.storedImageId, t.variant),
    check(
      "stored_image_variants_bytes_present",
      sql`(${t.storage} = 'DB' AND ${t.data} IS NOT NULL) OR (${t.storage} = 'DISK' AND ${t.storageKey} IS NOT NULL)`,
    ),
  ],
);

export type StoredImageVariant = typeof storedImageVariants.$inferSelect;

/**
 * C5: a rider's identity document (Aadhaar, PAN, driving licence, vehicle RC)
 * as an image in stored_images (purpose RIDER_KYC_DOC). Only an admin can open
 * the file; the rider sees the type, date and review status. A new upload of
 * the same type replaces the previous one (`replacedAt`), kept for the audit.
 */
export const deliveryPartnerDocuments = pgTable(
  "delivery_partner_documents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    deliveryPartnerId: uuid("delivery_partner_id")
      .notNull()
      .references(() => deliveryPartners.id, { onDelete: "cascade" }),
    docType: text("doc_type", { enum: ["AADHAAR", "PAN", "DRIVING_LICENCE", "VEHICLE_RC", "OTHER"] }).notNull(),
    storedImageId: uuid("stored_image_id")
      .notNull()
      .references(() => storedImages.id, { onDelete: "restrict" }),
    status: text("status", { enum: ["SUBMITTED", "ACCEPTED", "REJECTED"] }).notNull().default("SUBMITTED"),
    rejectionReason: text("rejection_reason"),
    uploadedBy: uuid("uploaded_by").references(() => users.id, { onDelete: "set null" }),
    reviewedBy: uuid("reviewed_by").references(() => users.id, { onDelete: "set null" }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    replacedAt: timestamp("replaced_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("delivery_partner_documents_partner_idx").on(t.deliveryPartnerId),
    index("delivery_partner_documents_image_idx").on(t.storedImageId),
  ],
);
export type DeliveryPartnerDocument = typeof deliveryPartnerDocuments.$inferSelect;

/**
 * Gig worker flow (0121, feature 2): the partner's PAN and Aadhaar checked
 * with the KYC provider after recorded consent. One row per document type.
 * The Aadhaar number is never stored — only `numberMasked` and a keyed token
 * (`numberToken`, HMAC under PAN_ENCRYPTION_KEY); the PAN is AES-256-GCM
 * ciphertext in `numberEncrypted`. A database check refuses an Aadhaar row
 * with a stored number.
 */
export const deliveryPartnerKycChecks = pgTable(
  "delivery_partner_kyc_checks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    deliveryPartnerId: uuid("delivery_partner_id")
      .notNull()
      .references(() => deliveryPartners.id, { onDelete: "cascade" }),
    docType: text("doc_type", { enum: ["PAN", "AADHAAR"] }).notNull(),
    status: text("status", { enum: ["PENDING", "VERIFIED", "FAILED"] }).notNull().default("PENDING"),
    numberMasked: text("number_masked").notNull(),
    numberToken: text("number_token").notNull(),
    numberEncrypted: text("number_encrypted"),
    nameOnRecord: text("name_on_record"),
    nameMatchScore: integer("name_match_score"),
    provider: text("provider").notNull(),
    providerRef: text("provider_ref"),
    /** Aadhaar: the provider's reference for the OTP sent to the Aadhaar-linked mobile. */
    otpReference: text("otp_reference"),
    otpRequestedAt: timestamp("otp_requested_at", { withTimezone: true }),
    otpAttempts: integer("otp_attempts").notNull().default(0),
    /**
     * 0123: how the Aadhaar was checked — DigiLocker, the legacy OTP (offline e-KYC, which Sandbox
     * stopped) or by hand. Null on rows from before 0123 (all OTP).
     */
    method: text("method", { enum: ["digilocker", "okyc_legacy", "manual"] }),
    /** 0123: DigiLocker session — Sandbox's id, last known status, the link, its expiry, our return key. */
    sessionId: text("session_id"),
    sessionStatus: text("session_status"),
    sessionUrl: text("session_url"),
    sessionExpiresAt: timestamp("session_expires_at", { withTimezone: true }),
    sessionReturnKey: text("session_return_key"),
    errorCode: text("error_code"),
    consentVersion: text("consent_version").notNull(),
    consentGivenAt: timestamp("consent_given_at", { withTimezone: true }).notNull(),
    consentIp: text("consent_ip"),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    reviewedBy: uuid("reviewed_by").references(() => users.id, { onDelete: "set null" }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    reviewNote: text("review_note"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("delivery_partner_kyc_checks_partner_doc_unique").on(t.deliveryPartnerId, t.docType),
    index("delivery_partner_kyc_checks_token_idx").on(t.docType, t.numberToken),
    index("delivery_partner_kyc_checks_status_idx").on(t.status),
    index("delivery_partner_kyc_checks_session_idx").on(t.sessionId),
  ],
);
export type DeliveryPartnerKycCheck = typeof deliveryPartnerKycChecks.$inferSelect;

/**
 * docs/identity-verification-2026-11 (0208): one-time identity verification
 * of customers and shop owners — Aadhaar through DigiLocker by default, PAN as
 * the always-offered alternative. One row per attempt; at most one VERIFIED
 * row and one open (PENDING) row per user (partial unique indexes).
 *
 * NEVER stored: the Aadhaar number, OTP, e-KYC XML, photo, date of birth or
 * address. `maskedId` keeps the last four characters only (a database check
 * refuses five or more digits in a row); `idToken` is a keyed blind index
 * (lib/pan-crypto.ts docBlindIndex) of the DigiLocker account id or the PAN,
 * which finds the same identity on another account without holding it.
 */
export const IDENTITY_VERIFICATION_METHODS = ["AADHAAR_DIGILOCKER", "PAN", "DRIVING_LICENCE", "VOTER_ID"] as const;
export type IdentityVerificationMethod = (typeof IDENTITY_VERIFICATION_METHODS)[number];
export const IDENTITY_VERIFICATION_STATUSES = ["PENDING", "VERIFIED", "NAME_MISMATCH_REVIEW", "REJECTED", "FAILED"] as const;
export type IdentityVerificationStatus = (typeof IDENTITY_VERIFICATION_STATUSES)[number];

export const identityVerifications = pgTable(
  "identity_verifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** Whose gate the attempt was started for: the customer checkout or the shop owner. */
    subject: text("subject", { enum: ["CUSTOMER", "SHOP_OWNER"] }).notNull(),
    method: text("method", { enum: IDENTITY_VERIFICATION_METHODS }).notNull(),
    status: text("status", { enum: IDENTITY_VERIFICATION_STATUSES }).notNull().default("PENDING"),
    /** "XXXX XXXX 1234" (Aadhaar) or "XXXXXX234F" (PAN): last four only. */
    maskedId: text("masked_id").notNull(),
    /** Keyed blind index of the DigiLocker account id / PAN. Never reversible. */
    idToken: text("id_token"),
    provider: text("provider").notNull(),
    providerRef: text("provider_ref"),
    verifiedName: text("verified_name"),
    /** The account / shop name the verified name was compared with. */
    comparedName: text("compared_name"),
    nameMatchScore: integer("name_match_score"),
    nameMatchResult: text("name_match_result", { enum: ["MATCH", "MISMATCH", "NO_NAME"] }),
    errorCode: text("error_code"),
    consentAt: timestamp("consent_at", { withTimezone: true }).notNull(),
    consentVersion: text("consent_version").notNull(),
    consentIp: text("consent_ip"),
    consentUserAgent: text("consent_user_agent"),
    /** DigiLocker only: the provider session (shared return link / webhook, server/kyc/digilocker-session.ts). */
    sessionId: text("session_id"),
    sessionStatus: text("session_status", { enum: ["created", "succeeded", "failed", "expired"] }),
    sessionUrl: text("session_url"),
    sessionExpiresAt: timestamp("session_expires_at", { withTimezone: true }),
    sessionReturnKey: text("session_return_key"),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    reviewedBy: uuid("reviewed_by").references(() => users.id, { onDelete: "set null" }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    reviewNote: text("review_note"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("identity_verifications_user_idx").on(t.userId, t.createdAt),
    uniqueIndex("identity_verifications_one_verified").on(t.userId).where(sql`${t.status} = 'VERIFIED'`),
    uniqueIndex("identity_verifications_one_open").on(t.userId).where(sql`${t.status} = 'PENDING'`),
    index("identity_verifications_status_idx").on(t.status),
    index("identity_verifications_session_idx").on(t.sessionId),
    uniqueIndex("identity_verifications_return_key_unique").on(t.sessionReturnKey),
    index("identity_verifications_token_idx").on(t.method, t.idToken),
    check("identity_verifications_masked_id_no_number", sql`length(regexp_replace(${t.maskedId}, '[^0-9]', '', 'g')) <= 4`),
  ],
);
export type IdentityVerification = typeof identityVerifications.$inferSelect;

/**
 * When a shop owner was first asked to verify (seller grace period, rule
 * identityVerification.sellerGraceDays). One row per user, written once.
 */
export const identityVerificationPrompts = pgTable("identity_verification_prompts", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  firstPromptedAt: timestamp("first_prompted_at", { withTimezone: true }).notNull().defaultNow(),
});
export type IdentityVerificationPrompt = typeof identityVerificationPrompts.$inferSelect;

/**
 * Gig worker flow (0121, feature 3): police verification form and character
 * certificate. The file is encrypted (lib/pan-crypto.ts encryptBytes) in the
 * row — private storage, opened only by an admin, every opening audited.
 * A new upload of the same type replaces the current one (`replacedAt`).
 */
export const deliveryPartnerBackgroundDocs = pgTable(
  "delivery_partner_background_docs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    deliveryPartnerId: uuid("delivery_partner_id")
      .notNull()
      .references(() => deliveryPartners.id, { onDelete: "cascade" }),
    docType: text("doc_type", { enum: ["POLICE_VERIFICATION", "CHARACTER_CERTIFICATE"] }).notNull(),
    status: text("status", { enum: ["UPLOADED", "UNDER_REVIEW", "APPROVED", "REJECTED"] }).notNull().default("UPLOADED"),
    rejectionReason: text("rejection_reason"),
    contentType: text("content_type", { enum: ["application/pdf", "image/jpeg", "image/png"] }).notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    sha256: text("sha256").notNull(),
    dataEncrypted: bytea("data_encrypted").notNull(),
    uploadedBy: uuid("uploaded_by").references(() => users.id, { onDelete: "set null" }),
    reviewedBy: uuid("reviewed_by").references(() => users.id, { onDelete: "set null" }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    replacedAt: timestamp("replaced_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("delivery_partner_background_docs_partner_idx").on(t.deliveryPartnerId),
    uniqueIndex("delivery_partner_background_docs_current_unique")
      .on(t.deliveryPartnerId, t.docType)
      .where(sql`${t.replacedAt} IS NULL`),
  ],
);
export type DeliveryPartnerBackgroundDoc = typeof deliveryPartnerBackgroundDocs.$inferSelect;

/* ------------------------------------------------------------- returns
 * Request → validation → approval → pickup → inspection → refund
 * (lib/return-states.ts has the state machine; services/returns.ts drives it).
 */
export const returnRequests = pgTable(
  "return_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    returnNumber: text("return_number").notNull(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "restrict" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "restrict" }),
    status: text("status", { enum: RETURN_STATUSES }).notNull().default("RETURN_REQUESTED"),
    reason: text("reason", { enum: RETURN_REASONS }).notNull(),
    comment: text("comment"),
    /** Goods-only value of the requested items, worked out at request time. */
    refundAmountPaise: bigint("refund_amount_paise", { mode: "number" }).notNull(),
    /** Who bears the refund, decided by the reason's policy when the request is made. */
    chargeTo: text("charge_to", { enum: ["SHOP", "PLATFORM"] }).notNull(),
    /** True when a rider collects the goods; false when the customer hands them to the shop. */
    pickupRequired: boolean("pickup_required").notNull().default(true),
    pickupAddress: jsonb("pickup_address").$type<Record<string, unknown>>(),
    /** Set once the refund has actually been paid; the amount may be lower than requested after inspection. */
    refundedPaise: bigint("refunded_paise", { mode: "number" }),
    refundAdjustmentId: uuid("refund_adjustment_id"),
    decidedBy: uuid("decided_by").references(() => users.id),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    decisionNote: text("decision_note"),
    inspectedBy: uuid("inspected_by").references(() => users.id),
    inspectedAt: timestamp("inspected_at", { withTimezone: true }),
    inspectionNote: text("inspection_note"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("return_requests_number_unique").on(t.returnNumber),
    index("return_requests_order_idx").on(t.orderId),
    index("return_requests_user_idx").on(t.userId, t.createdAt),
    index("return_requests_shop_status_idx").on(t.shopId, t.status),
    check("return_requests_refund_non_negative", sql`${t.refundAmountPaise} >= 0`),
  ],
);

export const returnItems = pgTable(
  "return_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    returnId: uuid("return_id")
      .notNull()
      .references(() => returnRequests.id, { onDelete: "cascade" }),
    orderItemId: uuid("order_item_id")
      .notNull()
      .references(() => orderItems.id, { onDelete: "restrict" }),
    /** Milli-units being returned (same scale as order_items.quantity_milli). */
    quantityMilli: integer("quantity_milli").notNull(),
    condition: text("condition", { enum: RETURN_CONDITIONS }).notNull(),
    comment: text("comment"),
    /** stored_images ids showing the item. */
    imageIds: jsonb("image_ids").$type<string[]>().notNull().default([]),
    refundPaise: bigint("refund_paise", { mode: "number" }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("return_items_return_idx").on(t.returnId),
    index("return_items_order_item_idx").on(t.orderItemId),
    check("return_items_quantity_positive", sql`${t.quantityMilli} > 0`),
  ],
);

export const returnStatusHistory = pgTable(
  "return_status_history",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    returnId: uuid("return_id")
      .notNull()
      .references(() => returnRequests.id, { onDelete: "cascade" }),
    fromStatus: text("from_status", { enum: RETURN_STATUSES }),
    toStatus: text("to_status", { enum: RETURN_STATUSES }).notNull(),
    changedBy: uuid("changed_by").references(() => users.id),
    changedByRole: text("changed_by_role"),
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("return_status_history_return_idx").on(t.returnId, t.createdAt)],
);

/** A rider's collection of returned goods from the customer, back to the shop. */
export const returnPickups = pgTable(
  "return_pickups",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    returnId: uuid("return_id")
      .notNull()
      .references(() => returnRequests.id, { onDelete: "cascade" }),
    deliveryPartnerId: uuid("delivery_partner_id").references(() => deliveryPartners.id, { onDelete: "restrict" }),
    status: text("status", { enum: PICKUP_STATUSES }).notNull().default("PENDING"),
    /** Window the customer is asked to be ready in (start); the rider sees it. */
    scheduledFor: timestamp("scheduled_for", { withTimezone: true }),
    /** Read out by the customer at handover; the rider must enter it. Never sent to the rider. */
    handoverCode: text("handover_code").notNull(),
    handoverAttempts: integer("handover_attempts").notNull().default(0),
    offeredAt: timestamp("offered_at", { withTimezone: true }),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    enRouteAt: timestamp("en_route_at", { withTimezone: true }),
    pickedUpAt: timestamp("picked_up_at", { withTimezone: true }),
    failedAt: timestamp("failed_at", { withTimezone: true }),
    failureReason: text("failure_reason"),
    /** Riders who declined or let the offer lapse — never re-offered this pickup. */
    rejectedPartnerIds: uuid("rejected_partner_ids").array().notNull().default(sql`'{}'::uuid[]`),
    attempts: integer("attempts").notNull().default(0),
    /**
     * docs/shadowfax-2026-12 (0244): a courier partner collects instead of a rider. Set → no rider is offered
     * this pickup; the partner's callbacks / tracking move it. courier_status is the partner's status in
     * GoKesari terms (BookingStatus; DELIVERED = handed to the shop).
     */
    courierProviderCode: text("courier_provider_code"),
    courierRef: text("courier_ref"),
    courierStatus: text("courier_status"),
    courierFeePaise: integer("courier_fee_paise"),
    courierLabelUrl: text("courier_label_url"),
    courierTrackingUrl: text("courier_tracking_url"),
    courierData: jsonb("courier_data").$type<Record<string, unknown>>(),
    courierNote: text("courier_note"),
    courierUpdatedAt: timestamp("courier_updated_at", { withTimezone: true }),
    courierPolledAt: timestamp("courier_polled_at", { withTimezone: true }),
    courierDeliveredAt: timestamp("courier_delivered_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("return_pickups_return_idx").on(t.returnId),
    uniqueIndex("return_pickups_courier_ref_unique").on(t.courierProviderCode, t.courierRef).where(sql`${t.courierRef} IS NOT NULL`),
    index("return_pickups_partner_idx").on(t.deliveryPartnerId, t.status),
    // One live pickup per return.
    uniqueIndex("return_pickups_one_live")
      .on(t.returnId)
      .where(sql`${t.status} IN ('PENDING','OFFERED','ACCEPTED','EN_ROUTE')`),
  ],
);

/* ------------------------------------------------- rider earnings engine
 * Configurable slots (Morning / Evening / custom range), each with its own
 * rates, plus incentive rules. Every completed delivery's earning is computed
 * from these (services/delivery-earnings.ts) and written as a breakdown on
 * delivery_partner_earnings plus append-only lines in rider_earnings_ledger.
 */

/** Local-time window (APP_TIMEZONE) with its own earning rates. NULL rates fall back to the default config. */
export const riderEarningSlots = pgTable(
  "rider_earning_slots",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    /** "HH:MM" local start (inclusive) and end (exclusive); end < start means the window crosses midnight. */
    startTime: text("start_time").notNull(),
    endTime: text("end_time").notNull(),
    /** Weekdays (0 = Sunday .. 6) the slot applies to; empty = every day. */
    daysOfWeek: jsonb("days_of_week").$type<number[]>().notNull().default([]),
    baseFeePaise: bigint("base_fee_paise", { mode: "number" }),
    perKmFeePaise: bigint("per_km_fee_paise", { mode: "number" }),
    /** Floor for one order's earning in this slot (before incentives). */
    minEarningPaise: bigint("min_earning_paise", { mode: "number" }),
    /** Order-based component: flat amount plus a share of the order subtotal (basis points). */
    orderFeePaise: bigint("order_fee_paise", { mode: "number" }).notNull().default(0),
    orderPercentBp: integer("order_percent_bp").notNull().default(0),
    /** Peak-period component paid on top in this slot. */
    peakBonusPaise: bigint("peak_bonus_paise", { mode: "number" }).notNull().default(0),
    isPeak: boolean("is_peak").notNull().default(false),
    /** Rider App v2 (0212): pay-plan surge in this slot, basis points (12000 = ×1.2); null = none. */
    surgeMultiplierBp: integer("surge_multiplier_bp"),
    /** 0212 (rule riderSlotBooking): riders may book this slot ahead; capacity null = no limit. */
    bookable: boolean("bookable").notNull().default(false),
    bookingCapacity: integer("booking_capacity"),
    /** The highest-priority active slot containing the delivery time wins. */
    priority: integer("priority").notNull().default(0),
    validFrom: date("valid_from"),
    validTo: date("valid_to"),
    isActive: boolean("is_active").notNull().default(true),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("rider_slots_percent_range", sql`${t.orderPercentBp} BETWEEN 0 AND 10000`),
    check(
      "rider_slots_amounts_non_negative",
      sql`${t.orderFeePaise} >= 0 AND ${t.peakBonusPaise} >= 0
          AND (${t.baseFeePaise} IS NULL OR ${t.baseFeePaise} >= 0)
          AND (${t.perKmFeePaise} IS NULL OR ${t.perKmFeePaise} >= 0)
          AND (${t.minEarningPaise} IS NULL OR ${t.minEarningPaise} >= 0)`,
    ),
  ],
);

/**
 * Incentive rules. `thresholdValue` is in orders for ORDER_COUNT / DAILY_TARGET /
 * WEEKLY_TARGET and in metres for DISTANCE.
 *  ORDER_COUNT   — `rewardPaise` on every delivery beyond the Nth in the period
 *  DAILY_TARGET  — one-off reward on the delivery that reaches N in a day
 *  WEEKLY_TARGET — one-off reward on the delivery that reaches N in a week
 *  DISTANCE      — reward on a delivery whose leg is at least the threshold
 *  PEAK_HOUR     — reward on a delivery inside the rule's own time window
 *  CAMPAIGN      — reward on every delivery while the campaign window is live
 */
export const riderIncentiveRules = pgTable(
  "rider_incentive_rules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    description: text("description"),
    type: text("type", {
      enum: ["ORDER_COUNT", "DAILY_TARGET", "WEEKLY_TARGET", "DISTANCE", "PEAK_HOUR", "CAMPAIGN"],
    }).notNull(),
    thresholdValue: integer("threshold_value").notNull().default(0),
    rewardPaise: bigint("reward_paise", { mode: "number" }).notNull(),
    /** ORDER_COUNT counts deliveries per DAY or per WEEK. */
    period: text("period", { enum: ["DAY", "WEEK"] }).notNull().default("DAY"),
    startTime: text("start_time"),
    endTime: text("end_time"),
    daysOfWeek: jsonb("days_of_week").$type<number[]>().notNull().default([]),
    validFrom: date("valid_from"),
    validTo: date("valid_to"),
    isActive: boolean("is_active").notNull().default(true),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check("rider_incentive_reward_positive", sql`${t.rewardPaise} > 0`)],
);

/** One row per incentive actually paid; the unique key stops a target being paid twice for the same period. */
export const riderIncentiveAwards = pgTable(
  "rider_incentive_awards",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ruleId: uuid("rule_id")
      .notNull()
      .references(() => riderIncentiveRules.id, { onDelete: "restrict" }),
    deliveryPartnerId: uuid("delivery_partner_id")
      .notNull()
      .references(() => deliveryPartners.id, { onDelete: "restrict" }),
    earningId: uuid("earning_id").references(() => deliveryPartnerEarnings.id, { onDelete: "set null" }),
    /** Day key, ISO-week key, or the delivery order id for per-order rewards. */
    periodKey: text("period_key").notNull(),
    amountPaise: bigint("amount_paise", { mode: "number" }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("rider_incentive_awards_unique").on(t.ruleId, t.deliveryPartnerId, t.periodKey)],
);

/** Append-only audit lines behind every earning: the components sum to the earning's net total. */
export const riderEarningsLedger = pgTable(
  "rider_earnings_ledger",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    deliveryPartnerId: uuid("delivery_partner_id")
      .notNull()
      .references(() => deliveryPartners.id, { onDelete: "restrict" }),
    earningId: uuid("earning_id")
      .notNull()
      .references(() => deliveryPartnerEarnings.id, { onDelete: "cascade" }),
    deliveryOrderId: uuid("delivery_order_id").references(() => deliveryOrders.id, { onDelete: "set null" }),
    component: text("component", {
      enum: [
        "BASE",
        "DISTANCE",
        "ORDER_COMPONENT",
        "SLOT_INCENTIVE",
        "MIN_TOP_UP",
        "ORDER_INCENTIVE",
        "OTHER_INCENTIVE",
        "DEDUCTION",
      ],
    }).notNull(),
    /** Signed: deductions are negative. */
    amountPaise: bigint("amount_paise", { mode: "number" }).notNull(),
    description: text("description").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("rider_earnings_ledger_earning_idx").on(t.earningId), index("rider_earnings_ledger_partner_idx").on(t.deliveryPartnerId, t.createdAt)],
);

/* ------------------------------------------------------------- payments */

export const payments = pgTable(
  "payments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    gateway: text("gateway").notNull().default("CASHFREE"),
    /** Cashfree order id — unique so one intent cannot be created twice. */
    gatewayOrderId: text("gateway_order_id").notNull(),
    /** Cashfree payment id (cf_payment_id) — UNIQUE, which is what blocks replayed callbacks. */
    gatewayPaymentId: text("gateway_payment_id"),
    gatewaySignature: text("gateway_signature"),
    amountPaise: bigint("amount_paise", { mode: "number" }).notNull(),
    currency: text("currency").notNull().default("INR"),
    status: paymentStatusEnum("status").notNull().default("CREATED"),
    /** WALLET_TOPUP: a customer's wallet. SHOP_WALLET_TOPUP: a shop's prepaid wallet (`shopId`). */
    purpose: text("purpose", { enum: ["WALLET_TOPUP", "SHOP_WALLET_TOPUP"] })
      .notNull()
      .default("WALLET_TOPUP"),
    /** The shop whose prepaid wallet a SHOP_WALLET_TOPUP credits; null for a customer top-up. */
    shopId: uuid("shop_id").references((): AnyPgColumn => shops.id, { onDelete: "restrict" }),
    failureReason: text("failure_reason"),
    rawPayload: jsonb("raw_payload"),
    /**
     * The voucher code committed to at order-creation time (§19, §32) — read
     * back at verification rather than re-accepted from the client, so a
     * caller cannot swap in a better voucher after the price/amount was
     * already fixed. Null when no voucher was applied.
     */
    voucherCode: text("voucher_code"),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("payments_gateway_order_unique").on(t.gatewayOrderId),
    uniqueIndex("payments_gateway_payment_unique").on(t.gatewayPaymentId),
    index("payments_user_idx").on(t.userId),
    index("payments_shop_idx").on(t.shopId),
    check("payments_amount_positive", sql`${t.amountPaise} > 0`),
    check("payments_shop_topup_has_shop", sql`(${t.purpose} = 'SHOP_WALLET_TOPUP') = (${t.shopId} IS NOT NULL)`),
  ],
);

/* --------------------------------------------------------------- wallet */

export const wallets = pgTable(
  "wallets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    balancePaise: bigint("balance_paise", { mode: "number" })
      .notNull()
      .default(0),
    /**
     * The promotional/voucher-funded SLICE of balancePaise — not a second
     * balance. balancePaise is always customer-funded + promotional; this
     * column exists so spending priority (§28, promotional-first) and refund
     * source-preservation (§29) can be computed without re-scanning the
     * ledger on every purchase. It is maintained atomically alongside
     * balancePaise inside the same wallet-mutation transaction, so the two
     * can never drift.
     */
    promotionalBalancePaise: bigint("promotional_balance_paise", {
      mode: "number",
    })
      .notNull()
      .default(0),
    currency: text("currency").notNull().default("INR"),
    lowBalanceThresholdPaise: bigint("low_balance_threshold_paise", {
      mode: "number",
    })
      .notNull()
      .default(50000), // ₹500
    autoRechargeEnabled: boolean("auto_recharge_enabled")
      .notNull()
      .default(false),
    autoRechargeTriggerPaise: bigint("auto_recharge_trigger_paise", {
      mode: "number",
    }),
    autoRechargeAmountPaise: bigint("auto_recharge_amount_paise", {
      mode: "number",
    }),
    status: text("status", { enum: ["ACTIVE", "FROZEN"] })
      .notNull()
      .default("ACTIVE"),
    lowBalanceNotifiedAt: timestamp("low_balance_notified_at", {
      withTimezone: true,
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("wallets_user_unique").on(t.userId),
    // Last line of defence: a negative balance cannot be persisted, ever.
    check("wallets_balance_non_negative", sql`${t.balancePaise} >= 0`),
    check(
      "wallets_promotional_balance_bounded",
      sql`${t.promotionalBalancePaise} >= 0 AND ${t.promotionalBalancePaise} <= ${t.balancePaise}`,
    ),
  ],
);

/**
 * Immutable ledger. Never UPDATE or DELETE a row here — corrections are written
 * as a new REVERSAL entry.
 */
export const walletTransactions = pgTable(
  "wallet_transactions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    walletId: uuid("wallet_id")
      .notNull()
      .references(() => wallets.id, { onDelete: "restrict" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    type: walletTxnTypeEnum("type").notNull(),
    status: walletTxnStatusEnum("status").notNull().default("COMPLETED"),
    /** Signed: positive credits, negative debits. */
    amountPaise: bigint("amount_paise", { mode: "number" }).notNull(),
    previousBalancePaise: bigint("previous_balance_paise", {
      mode: "number",
    }).notNull(),
    newBalancePaise: bigint("new_balance_paise", { mode: "number" }).notNull(),
    /**
     * Signed slice of `amountPaise` that moved the PROMOTIONAL balance (§27,
     * §28, §29). Zero for a plain TOP_UP. Equal to `amountPaise` for a
     * VOUCHER_BONUS credit. For a debit, the (negative) amount promotional
     * funds covered — read back on refund so the original customer-funded /
     * promotional split is restored rather than refunded as one lump sum.
     */
    promotionalAmountPaise: bigint("promotional_amount_paise", {
      mode: "number",
    })
      .notNull()
      .default(0),
    orderId: uuid("order_id").references(() => orders.id),
    subscriptionId: uuid("subscription_id"),
    paymentId: uuid("payment_id").references(() => payments.id),
    reversalOfId: uuid("reversal_of_id"),
    /**
     * voucher_redemptions.id — a plain uuid rather than .references() because
     * voucher_redemptions is declared later in this file (same rationale as
     * shops.registration_fee_id above); the FK constraint is added via raw
     * SQL in the migration once that table exists.
     */
    voucherRedemptionId: uuid("voucher_redemption_id"),
    /**
     * UNIQUE. This single index is what makes every wallet mutation safely
     * retryable: a duplicate attempt collides here instead of double-charging.
     */
    idempotencyKey: text("idempotency_key").notNull(),
    description: text("description").notNull(),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("wallet_txn_idempotency_unique").on(t.idempotencyKey),
    index("wallet_txn_wallet_idx").on(t.walletId),
    index("wallet_txn_user_idx").on(t.userId),
    index("wallet_txn_created_idx").on(t.createdAt),
    check("wallet_txn_amount_non_zero", sql`${t.amountPaise} <> 0`),
    check(
      "wallet_txn_balances_non_negative",
      sql`${t.previousBalancePaise} >= 0 AND ${t.newBalancePaise} >= 0`,
    ),
    // The ledger must be arithmetically self-consistent.
    check(
      "wallet_txn_arithmetic",
      sql`${t.newBalancePaise} = ${t.previousBalancePaise} + ${t.amountPaise}`,
    ),
    // The promotional slice can never exceed, or point the opposite direction
    // from, the transaction it is a slice of.
    check(
      "wallet_txn_promotional_within_amount",
      sql`(${t.amountPaise} >= 0 AND ${t.promotionalAmountPaise} >= 0 AND ${t.promotionalAmountPaise} <= ${t.amountPaise})
          OR (${t.amountPaise} < 0 AND ${t.promotionalAmountPaise} <= 0 AND ${t.promotionalAmountPaise} >= ${t.amountPaise})`,
    ),
  ],
);

/* ---------------------------------------------------------- vouchers */

/**
 * A promotional top-up bonus rule (Part B of the wallet/voucher brief).
 *
 * A voucher never touches money the customer paid — it only ever describes
 * how big a PROMOTIONAL_CREDIT to add alongside a verified TOP_UP. The
 * percentage/limits here are advisory to the UI; the redemption engine
 * (services/vouchers.ts) recomputes everything server-side and never trusts a
 * client-supplied bonus amount (§32).
 */
export const vouchers = pgTable(
  "vouchers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    /** Stored upper-cased; NULL when applyMode is AUTO_APPLY. */
    code: text("code"),
    description: text("description"),
    termsAndConditions: text("terms_and_conditions"),
    applyMode: voucherApplyModeEnum("apply_mode").notNull().default("CODE"),
    /** Basis points would overcomplicate this; whole/fractional percent as numeric. */
    bonusPercent: bigint("bonus_percent", { mode: "number" }).notNull(),
    minimumTopupPaise: bigint("minimum_topup_paise", { mode: "number" })
      .notNull()
      .default(0),
    maximumBonusPaise: bigint("maximum_bonus_paise", { mode: "number" }),
    startDate: date("start_date").notNull(),
    endDate: date("end_date").notNull(),
    /** NULL = unlimited. */
    usageLimit: integer("usage_limit"),
    perCustomerLimit: integer("per_customer_limit").notNull().default(1),
    /** NULL = unlimited promotional liability. */
    totalBudgetPaise: bigint("total_budget_paise", { mode: "number" }),
    /** Running total of bonus paise issued — maintained atomically with every redemption. */
    budgetUsedPaise: bigint("budget_used_paise", { mode: "number" })
      .notNull()
      .default(0),
    redemptionCount: integer("redemption_count").notNull().default(0),
    status: voucherStatusEnum("status").notNull().default("DRAFT"),
    /** Free-text scope hook for §26 (category/shop restriction) — unused by
     *  the engine in this first implementation, which applies vouchers to any
     *  eligible top-up per the brief's explicit "for the first implementation" scope. */
    applicableScope: text("applicable_scope"),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("vouchers_code_unique").on(t.code),
    index("vouchers_status_idx").on(t.status),
    index("vouchers_dates_idx").on(t.startDate, t.endDate),
    // Upper bound is a sanity ceiling, not the "configured maximum" of §17 —
    // that is enforced (and can be tightened) in the service layer; this is
    // the backstop that makes a triple-zero typo impossible to persist.
    check(
      "vouchers_bonus_percent_range",
      sql`${t.bonusPercent} > 0 AND ${t.bonusPercent} <= 100`,
    ),
    check("vouchers_minimum_topup_non_negative", sql`${t.minimumTopupPaise} >= 0`),
    check(
      "vouchers_maximum_bonus_non_negative",
      sql`${t.maximumBonusPaise} IS NULL OR ${t.maximumBonusPaise} >= 0`,
    ),
    check("vouchers_dates_valid", sql`${t.endDate} >= ${t.startDate}`),
    check(
      "vouchers_usage_limit_positive",
      sql`${t.usageLimit} IS NULL OR ${t.usageLimit} > 0`,
    ),
    check("vouchers_per_customer_limit_positive", sql`${t.perCustomerLimit} > 0`),
    check(
      "vouchers_budget_non_negative",
      sql`(${t.totalBudgetPaise} IS NULL OR ${t.totalBudgetPaise} >= 0) AND ${t.budgetUsedPaise} >= 0`,
    ),
  ],
);

/**
 * One application of a voucher to one top-up (§24). This is the audit trail
 * AND the enforcement mechanism: the UNIQUE index on (voucher, customer) when
 * per_customer_limit = 1 — and more generally the row-count check under lock
 * in the redemption engine — is what makes "prevent duplicate use even under
 * concurrent requests" (§22) true rather than aspirational.
 */
export const voucherRedemptions = pgTable(
  "voucher_redemptions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    voucherId: uuid("voucher_id")
      .notNull()
      .references(() => vouchers.id, { onDelete: "restrict" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    walletId: uuid("wallet_id")
      .notNull()
      .references(() => wallets.id, { onDelete: "restrict" }),
    paymentId: uuid("payment_id").references(() => payments.id),
    topupAmountPaise: bigint("topup_amount_paise", { mode: "number" }).notNull(),
    bonusPercent: bigint("bonus_percent", { mode: "number" }).notNull(),
    bonusAmountPaise: bigint("bonus_amount_paise", { mode: "number" }).notNull(),
    status: voucherRedemptionStatusEnum("status").notNull().default("PENDING"),
    /**
     * Idempotency anchor: one redemption per payment. A retried/duplicate
     * verify call for the same payment can never double-apply the bonus.
     */
    idempotencyKey: text("idempotency_key").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("voucher_redemptions_idempotency_unique").on(t.idempotencyKey),
    index("voucher_redemptions_voucher_idx").on(t.voucherId),
    index("voucher_redemptions_user_idx").on(t.userId),
    check("voucher_redemptions_amounts_non_negative", sql`${t.topupAmountPaise} >= 0 AND ${t.bonusAmountPaise} >= 0`),
  ],
);

/** One uploaded voucher spreadsheet (§16), mirroring excel_uploads' two-phase shape. */
export const voucherUploads = pgTable(
  "voucher_uploads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    uploadedBy: uuid("uploaded_by")
      .notNull()
      .references(() => users.id),
    fileName: text("file_name").notNull(),
    status: voucherUploadStatusEnum("status").notNull().default("VALIDATED"),
    totalRecords: integer("total_records").notNull().default(0),
    successfulRecords: integer("successful_records").notNull().default(0),
    failedRecords: integer("failed_records").notNull().default(0),
    summary: jsonb("summary").$type<Record<string, unknown>>(),
    appliedAt: timestamp("applied_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("voucher_uploads_uploader_idx").on(t.uploadedBy)],
);

export const voucherUploadItems = pgTable(
  "voucher_upload_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    uploadId: uuid("upload_id")
      .notNull()
      .references(() => voucherUploads.id, { onDelete: "cascade" }),
    rowNumber: integer("row_number").notNull(),
    rawData: jsonb("raw_data").$type<Record<string, unknown>>(),
    voucherName: text("voucher_name"),
    voucherCode: text("voucher_code"),
    status: voucherUploadRowStatusEnum("status").notNull(),
    errorMessage: text("error_message"),
    createdVoucherId: uuid("created_voucher_id").references(() => vouchers.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("voucher_upload_items_row_unique").on(t.uploadId, t.rowNumber),
    index("voucher_upload_items_upload_idx").on(t.uploadId),
  ],
);

/* ------------------------------------------------- subscription plans */

/**
 * A shop's offer to deliver one of its products on repeat (docs/subscription-plans-2026-11):
 * a tiffin kitchen's "Veg lunch thali", a dairy's "Morning milk 1 L", a paper
 * agent's "Times of India". Kind and slot help customers find it; serving
 * days, allowed frequencies, fixed terms and lead days bound what a customer
 * may choose; an optional subscriber price replaces the listing's online
 * price for plan subscriptions. Soft-deleted (`deleted_at`): subscriptions
 * keep pointing at it.
 */
export const subscriptionPlans = pgTable(
  "subscription_plans",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "cascade" }),
    shopProductId: uuid("shop_product_id")
      .notNull()
      .references(() => shopProducts.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    description: text("description"),
    kind: text("kind", { enum: PLAN_KINDS }).notNull().default("OTHER"),
    slot: text("slot", { enum: PLAN_SLOTS }).notNull().default("ANYTIME"),
    /** The shop's own window, e.g. "12:30–2 pm"; null = the slot's usual window. */
    slotWindow: text("slot_window"),
    /** ISO weekdays the plan is delivered (1 Mon … 7 Sun). */
    serviceDays: jsonb("service_days").$type<number[]>().notNull().default([1, 2, 3, 4, 5, 6, 7]),
    /** Which schedules a customer may choose: DAILY, WEEKLY, MONTHLY. */
    allowedFrequencies: jsonb("allowed_frequencies").$type<("DAILY" | "WEEKLY" | "MONTHLY")[]>().notNull().default(["DAILY", "WEEKLY"]),
    /** Subscriber price per unit; null = the listing's online price. */
    pricePaise: bigint("price_paise", { mode: "number" }),
    /** Fixed lengths in days the customer picks from; empty = open-ended. */
    termDays: jsonb("term_days").$type<number[]>().notNull().default([]),
    /** Earliest first delivery = today + lead days. */
    leadDays: integer("lead_days").notNull().default(1),
    isActive: boolean("is_active").notNull().default(true),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [
    index("subscription_plans_shop_idx").on(t.shopId),
    index("subscription_plans_kind_idx").on(t.kind),
    uniqueIndex("subscription_plans_shop_name_live_unique")
      .on(t.shopId, sql`lower(${t.name})`)
      .where(sql`${t.deletedAt} IS NULL`),
    check("subscription_plans_price_positive", sql`${t.pricePaise} IS NULL OR ${t.pricePaise} > 0`),
    check("subscription_plans_lead_days", sql`${t.leadDays} BETWEEN 0 AND 30`),
  ],
);

/* --------------------------------------------------------- subscriptions */

export const subscriptions = pgTable(
  "subscriptions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "restrict" }),
    shopProductId: uuid("shop_product_id")
      .notNull()
      .references(() => shopProducts.id, { onDelete: "restrict" }),
    addressId: uuid("address_id").references(() => addresses.id),
    /** Standing quantity per delivery, in milli-units (2 L/day → 2000). */
    quantityMilli: integer("quantity_milli").notNull(),
    frequency: subscriptionFrequencyEnum("frequency").notNull().default("DAILY"),
    /** For WEEKLY: ISO weekdays 1-7 the delivery occurs on. */
    weekdays: jsonb("weekdays").$type<number[]>().notNull().default([]),
    /** For MONTHLY: days of the month 1-28 the delivery occurs on ([1] monthly, [1, 15] fortnightly). */
    monthDays: jsonb("month_days").$type<number[]>().notNull().default([]),
    /**
     * Subscriptions the customer submitted together (several newspapers from
     * one vendor in one go). Null for a subscription made on its own.
     */
    bundleId: uuid("bundle_id"),
    /**
     * The shop's plan this subscription was taken on (docs/subscription-plans-2026-11);
     * null for a catalogue "subscribable" product taken the old way. No foreign
     * key (seller and customer tables are linked in the service, CLAUDE.md).
     */
    planId: uuid("plan_id"),
    startDate: date("start_date").notNull(),
    endDate: date("end_date"),
    nextDeliveryDate: date("next_delivery_date"),
    status: subscriptionStatusEnum("status").notNull().default("ACTIVE"),
    pauseFrom: date("pause_from"),
    pauseUntil: date("pause_until"),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancellationReason: text("cancellation_reason"),
    /**
     * SM-004: why the subscription is RENEWAL_PENDING — TERM_END (the end date
     * is within the notice period) or PAYMENT_DUE (the wallet will not cover
     * the next delivery). Null otherwise.
     */
    renewalReason: text("renewal_reason", { enum: ["TERM_END", "PAYMENT_DUE"] }),
    /** SM-004: the date renewal is due — the end date, or the first delivery the wallet cannot cover. */
    renewalDueDate: date("renewal_due_date"),
    /** Derived by trigger from status + pause window (F1). */
    lifecycleStatus: subscriptionLifecycleStatusEnum("lifecycle_status").notNull().default("ACTIVE"),
    statusActorId: uuid("status_actor_id"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("subscriptions_user_idx").on(t.userId),
    index("subscriptions_shop_idx").on(t.shopId),
    index("subscriptions_status_idx").on(t.status),
    index("subscriptions_next_delivery_idx").on(t.nextDeliveryDate),
    index("subscriptions_bundle_idx").on(t.bundleId),
    index("subscriptions_plan_idx").on(t.planId),
    check("subscriptions_quantity_positive", sql`${t.quantityMilli} > 0`),
    check(
      "subscriptions_pause_window_valid",
      sql`(${t.pauseFrom} IS NULL AND ${t.pauseUntil} IS NULL)
          OR (${t.pauseFrom} IS NOT NULL AND ${t.pauseUntil} IS NOT NULL AND ${t.pauseUntil} >= ${t.pauseFrom})`,
    ),
  ],
);

/**
 * Per-date deviation (§28–§30). Because a row is scoped to exactly one date, the
 * schedule reverts to the standing quantity automatically the following day.
 */
export const subscriptionDailyOverrides = pgTable(
  "subscription_daily_overrides",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    subscriptionId: uuid("subscription_id")
      .notNull()
      .references(() => subscriptions.id, { onDelete: "cascade" }),
    deliveryDate: date("delivery_date").notNull(),
    type: overrideTypeEnum("type").notNull(),
    /** NULL when type = SKIP. */
    quantityMilli: integer("quantity_milli"),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("sub_override_sub_date_unique").on(
      t.subscriptionId,
      t.deliveryDate,
    ),
    check(
      "sub_override_quantity_matches_type",
      sql`(${t.type} = 'SKIP' AND ${t.quantityMilli} IS NULL)
          OR (${t.type} = 'QUANTITY' AND ${t.quantityMilli} IS NOT NULL AND ${t.quantityMilli} > 0)`,
    ),
  ],
);

/**
 * One materialised delivery for one date. The UNIQUE(subscription_id, delivery_date)
 * index is the mechanism that makes the daily generation job idempotent (§33).
 */
export const subscriptionOrders = pgTable(
  "subscription_orders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    subscriptionId: uuid("subscription_id")
      .notNull()
      .references(() => subscriptions.id, { onDelete: "cascade" }),
    orderId: uuid("order_id").references(() => orders.id),
    deliveryDate: date("delivery_date").notNull(),
    quantityMilli: integer("quantity_milli").notNull(),
    unitPricePaise: bigint("unit_price_paise", { mode: "number" }).notNull(),
    totalPaise: bigint("total_paise", { mode: "number" }).notNull(),
    status: orderStatusEnum("status").notNull().default("PENDING"),
    failureReason: text("failure_reason"),
    generatedAt: timestamp("generated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    // Running the daily job twice cannot create a second delivery for a date.
    uniqueIndex("subscription_orders_sub_date_unique").on(
      t.subscriptionId,
      t.deliveryDate,
    ),
    index("subscription_orders_date_idx").on(t.deliveryDate),
    index("subscription_orders_status_idx").on(t.status),
  ],
);

/**
 * SM-004: one row per delivery date of a subscription, carrying that
 * delivery's own status. SCHEDULED/SKIPPED rows are kept for the next few
 * days by the schedule sync (subscription-schedule.ts); once the day's order
 * exists the row follows it — a trigger copies subscription_orders (and,
 * through it, orders) status here. subscription_orders stays the money/order
 * record and the idempotency claim; this table is the per-delivery timeline.
 */
export const subscriptionDeliveries = pgTable(
  "subscription_deliveries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    subscriptionId: uuid("subscription_id")
      .notNull()
      .references(() => subscriptions.id, { onDelete: "cascade" }),
    deliveryDate: date("delivery_date").notNull(),
    status: subscriptionDeliveryStatusEnum("status").notNull().default("SCHEDULED"),
    /** Planned quantity (milli-units); the order's quantity once generated. */
    quantityMilli: integer("quantity_milli"),
    /** SKIPPED_BY_CUSTOMER / PAUSED / UNAVAILABLE (lib/subscription-deliveries.ts). */
    reason: text("reason"),
    subscriptionOrderId: uuid("subscription_order_id").references(() => subscriptionOrders.id, { onDelete: "set null" }),
    orderId: uuid("order_id").references(() => orders.id, { onDelete: "set null" }),
    statusChangedAt: timestamp("status_changed_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("subscription_deliveries_sub_date_unique").on(t.subscriptionId, t.deliveryDate),
    index("subscription_deliveries_date_idx").on(t.deliveryDate),
    index("subscription_deliveries_order_idx").on(t.orderId),
  ],
);

/* ------------------------------------------- newspapers and periodicals */

/**
 * What a newspaper or periodical catalogue product is and when it comes out
 * (docs/newspaper-subscriptions-2026-11). One row per title; the product row
 * stays the sellable item (sold by the copy, `subscribable`). The publication
 * schedule pre-fills a new subscription — the subscription's own schedule is
 * what deliveries follow.
 */
export const periodicalTitles = pgTable(
  "periodical_titles",
  {
    productId: uuid("product_id")
      .primaryKey()
      .references(() => products.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: PERIODICAL_KINDS }).notNull(),
    language: text("language").notNull(),
    publisher: text("publisher"),
    publication: text("publication", { enum: PERIODICAL_PUBLICATIONS }).notNull().default("DAILY"),
    /** WEEKLY: the ISO weekday (1 Mon … 7 Sun) the issue comes out. */
    issueWeekday: integer("issue_weekday"),
    /** FORTNIGHTLY / MONTHLY: the days of the month (1–28) the issue comes out. */
    issueMonthDays: jsonb("issue_month_days").$type<number[]>().notNull().default([]),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("periodical_titles_kind_idx").on(t.kind),
    check("periodical_titles_issue_weekday", sql`${t.issueWeekday} IS NULL OR ${t.issueWeekday} BETWEEN 1 AND 7`),
  ],
);

/* -------------------------------------------------------- notifications */

export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    channel: notificationChannelEnum("channel").notNull().default("IN_APP"),
    title: text("title").notNull(),
    body: text("body").notNull(),
    /** Deep link into the app, e.g. /wallet or /subscriptions/:id. */
    actionUrl: text("action_url"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>(),
    readAt: timestamp("read_at", { withTimezone: true }),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    /** Set for notifications that must not repeat (e.g. one low-balance alert). */
    dedupeKey: text("dedupe_key"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("notifications_user_idx").on(t.userId),
    index("notifications_read_idx").on(t.userId, t.readAt),
    uniqueIndex("notifications_dedupe_unique").on(t.dedupeKey),
  ],
);

/**
 * A user's choice per notification category and channel. No row = the
 * template's default applies. Security notices ignore these (always sent).
 */
export const notificationPreferences = pgTable(
  "notification_preferences",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    category: text("category").notNull(),
    channel: notificationChannelEnum("channel").notNull(),
    enabled: boolean("enabled").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("notification_preferences_unique").on(t.userId, t.category, t.channel)],
);

/**
 * Outbound (non in-app) delivery queue and log: one row per notification per
 * channel. PENDING/FAILED rows are retried with backoff until `maxAttempts`,
 * then marked DEAD; SKIPPED means the channel had nowhere to send (no provider,
 * no address). The in-app inbox stays in `notifications`.
 */
export const notificationDeliveries = pgTable(
  "notification_deliveries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    notificationId: uuid("notification_id").references(() => notifications.id, { onDelete: "set null" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    category: text("category").notNull(),
    channel: notificationChannelEnum("channel").notNull(),
    status: text("status", { enum: ["PENDING", "SENDING", "SENT", "FAILED", "SKIPPED", "DEAD"] })
      .notNull()
      .default("PENDING"),
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(4),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
    lastError: text("last_error"),
    providerRef: text("provider_ref"),
    toAddress: text("to_address"),
    subject: text("subject").notNull(),
    body: text("body").notNull(),
    html: text("html"),
    actionUrl: text("action_url"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("notification_deliveries_due_idx").on(t.status, t.nextAttemptAt),
    index("notification_deliveries_user_idx").on(t.userId, t.createdAt),
  ],
);

/* --------------------------------------------------- registration fees */

/**
 * The registration fee schedule (§12). Rows are append-only: changing the fee
 * inserts a new row and deactivates the previous one, so the amount in force on
 * any past date stays recoverable.
 */
export const registrationFees = pgTable(
  "registration_fees",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    amountPaise: bigint("amount_paise", { mode: "number" }).notNull(),
    currency: text("currency").notNull().default("INR"),
    effectiveFrom: date("effective_from").notNull(),
    /** Exactly one row is active at a time; enforced by a partial unique index. */
    isActive: boolean("is_active").notNull().default(true),
    note: text("note"),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("registration_fees_effective_idx").on(t.effectiveFrom),
    check("registration_fees_amount_non_negative", sql`${t.amountPaise} >= 0`),
  ],
);

/** Immutable trail of fee changes (§12). Never updated, never deleted. */
export const registrationFeeHistory = pgTable(
  "registration_fee_history",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    registrationFeeId: uuid("registration_fee_id")
      .notNull()
      .references(() => registrationFees.id, { onDelete: "restrict" }),
    previousAmountPaise: bigint("previous_amount_paise", { mode: "number" }),
    newAmountPaise: bigint("new_amount_paise", { mode: "number" }).notNull(),
    effectiveFrom: date("effective_from").notNull(),
    changedBy: uuid("changed_by")
      .notNull()
      .references(() => users.id),
    reason: text("reason"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("registration_fee_history_created_idx").on(t.createdAt)],
);

/**
 * Coupon codes that reduce the one-time registration fee on Add my shop (owner,
 * 27 Oct 2026). Admin only. GST is charged on the fee after the discount. A use
 * is a shop registered with the code (shops.registration_fee_coupon_id).
 */
export const registrationFeeCoupons = pgTable(
  "registration_fee_coupons",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Stored upper-case; matched case-insensitively. */
    code: text("code").notNull(),
    description: text("description"),
    discountType: text("discount_type", { enum: ["FLAT", "PERCENT", "TRIAL"] }).notNull(),
    /**
     * TRIAL (0242, owner 30-Nov-2026): nothing to pay at registration; the shop's registration is valid for this
     * many days from go-live, then the standard yearly fee is due as a renewal.
     */
    trialDays: integer("trial_days"),
    /** FLAT: paise off the base fee. */
    flatPaise: bigint("flat_paise", { mode: "number" }),
    /** PERCENT: whole percent off the base fee (1–100), optionally capped. */
    percent: integer("percent"),
    maxDiscountPaise: bigint("max_discount_paise", { mode: "number" }),
    startsAt: timestamp("starts_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    /** Shops that may register with it in all (null = unlimited). */
    usageLimit: integer("usage_limit"),
    /** Shops one owner may register with it (null = unlimited). */
    perOwnerLimit: integer("per_owner_limit").default(1),
    active: boolean("active").notNull().default(true),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("registration_fee_coupons_code_uq").on(t.code),
    check(
      "registration_fee_coupons_amount_valid",
      sql`(${t.discountType} = 'FLAT' AND ${t.flatPaise} > 0) OR (${t.discountType} = 'PERCENT' AND ${t.percent} BETWEEN 1 AND 100) OR (${t.discountType} = 'TRIAL' AND ${t.trialDays} BETWEEN 1 AND 366)`,
    ),
  ],
);
export type RegistrationFeeCoupon = typeof registrationFeeCoupons.$inferSelect;

/* -------------------------------------------------------- referral codes */

export const referralCodes = pgTable(
  "referral_codes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Stored upper-cased; matching is case-insensitive at the service layer. */
    code: text("code").notNull(),
    label: text("label"),
    /** Optional: the person or partner the referral is credited to. */
    referrerName: text("referrer_name"),
    referrerUserId: uuid("referrer_user_id").references(() => users.id),
    status: referralStatusEnum("status").notNull().default("ACTIVE"),
    expiresAt: date("expires_at"),
    /** Module 3: the distributor this code credits (commission at self-registration). */
    distributorId: uuid("distributor_id").references((): AnyPgColumn => distributors.id, { onDelete: "set null" }),
    /** Module 3: shops that may register with this code; null = unlimited. Pending payments hold a slot for a while. */
    maxUses: integer("max_uses"),
    note: text("note"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("referral_codes_code_unique").on(t.code),
    index("referral_codes_status_idx").on(t.status),
    check("referral_codes_max_uses_positive", sql`${t.maxUses} IS NULL OR ${t.maxUses} > 0`),
  ],
);

/** One row per shop that registered under a referral code. */
export const referralRedemptions = pgTable(
  "referral_redemptions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    referralCodeId: uuid("referral_code_id")
      .notNull()
      .references(() => referralCodes.id, { onDelete: "restrict" }),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "cascade" }),
    registrationFeePaise: bigint("registration_fee_paise", { mode: "number" }),
    redeemedBy: uuid("redeemed_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    // A shop is attributed to at most one referral code.
    uniqueIndex("referral_redemptions_shop_unique").on(t.shopId),
    index("referral_redemptions_code_idx").on(t.referralCodeId),
  ],
);

/* --------------------------------------------------------- shop payments */

/**
 * Registration-fee and renewal payments (§3, §15). Immutable: a correction is a
 * new REVERSAL/REFUND row pointing at the original, never an UPDATE or DELETE —
 * the same discipline wallet_transactions uses.
 */
export const shopPayments = pgTable(
  "shop_payments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Human-readable receipt id shown to the owner, e.g. PAY-2026-000045. */
    reference: text("reference").notNull(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "restrict" }),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    paymentType: shopPaymentTypeEnum("payment_type").notNull(),
    /** Signed: positive for receipts, negative for refunds/reversals. */
    amountPaise: bigint("amount_paise", { mode: "number" }).notNull(),
    currency: text("currency").notNull().default("INR"),
    method: shopPaymentMethodEnum("method").notNull().default("CASH"),
    /** Bank/UPI/gateway reference supplied by the operator. */
    transactionId: text("transaction_id"),
    /** The fee this payment was settling — snapshot for reconciliation. */
    feeSnapshotPaise: bigint("fee_snapshot_paise", { mode: "number" }),
    paidAt: timestamp("paid_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    note: text("note"),
    receiptUrl: text("receipt_url"),
    /** Set on a REVERSAL/REFUND row to point at the payment being corrected. */
    reversalOfId: uuid("reversal_of_id"),
    recordedBy: uuid("recorded_by")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("shop_payments_reference_unique").on(t.reference),
    index("shop_payments_shop_idx").on(t.shopId),
    index("shop_payments_owner_idx").on(t.ownerId),
    index("shop_payments_paid_idx").on(t.paidAt),
    check("shop_payments_amount_non_zero", sql`${t.amountPaise} <> 0`),
  ],
);

/**
 * 0197 (docs/shop-membership-renewal-2026-11): one row each time a fully paid fee (registration or renewal)
 * extended a shop's membership — the renewal history, and what a refund or reversal rolls back (voided_at).
 * LEGACY: what an existing shop had paid when this table was added (never rolled back).
 */
export const shopMembershipPeriods = pgTable(
  "shop_membership_periods",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id),
    /** TRIAL (0242): a free-trial coupon's period from go-live, fee 0; the first paid fee after it is a RENEWAL. */
    kind: text("kind", { enum: ["REGISTRATION", "RENEWAL", "LEGACY", "TRIAL"] }).notNull(),
    periodStart: timestamp("period_start", { withTimezone: true }).notNull(),
    periodEnd: timestamp("period_end", { withTimezone: true }).notNull(),
    /** shops.membership_valid_until before this period: restored when the period is rolled back while it is the latest. */
    previousValidUntil: timestamp("previous_valid_until", { withTimezone: true }),
    /** The fee this period consumed from the shop's fee payments (GST included). */
    feePaise: bigint("fee_paise", { mode: "number" }).notNull().default(0),
    basePaise: bigint("base_paise", { mode: "number" }),
    gstRateBp: integer("gst_rate_bp"),
    gstPaise: bigint("gst_paise", { mode: "number" }),
    /** The payment that completed the fee. */
    shopPaymentId: uuid("shop_payment_id").references(() => shopPayments.id),
    paymentIntentId: uuid("payment_intent_id"),
    voidedAt: timestamp("voided_at", { withTimezone: true }),
    voidReason: text("void_reason"),
    voidedByPaymentId: uuid("voided_by_payment_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("shop_membership_periods_shop_idx").on(t.shopId, t.createdAt),
    uniqueIndex("shop_membership_periods_payment_uq").on(t.shopPaymentId).where(sql`${t.voidedAt} IS NULL AND ${t.shopPaymentId} IS NOT NULL`),
    check("shop_membership_periods_kind", sql`${t.kind} IN ('REGISTRATION', 'RENEWAL', 'LEGACY')`),
    check("shop_membership_periods_fee", sql`${t.feePaise} >= 0`),
    check("shop_membership_periods_dates", sql`${t.periodEnd} >= ${t.periodStart}`),
  ],
);
export type ShopMembershipPeriod = typeof shopMembershipPeriods.$inferSelect;

/**
 * 0210 (docs/shop-registration-subscription-2026-11): a registration / renewal payment link sent to a shop
 * owner (by an admin, or by the reminder job). One ACTIVE link per shop; a new one cancels the old.
 */
export const shopRegistrationLinks = pgTable(
  "shop_registration_links",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id),
    paymentIntentId: uuid("payment_intent_id").notNull(),
    kind: text("kind", { enum: ["REGISTRATION", "RENEWAL"] }).notNull(),
    status: text("status", { enum: ["ACTIVE", "CANCELLED", "EXPIRED", "PAID"] }).notNull().default("ACTIVE"),
    amountPaise: bigint("amount_paise", { mode: "number" }).notNull(),
    linkUrl: text("link_url"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdBy: uuid("created_by"),
    createdVia: text("created_via", { enum: ["ADMIN", "REMINDER"] }).notNull().default("ADMIN"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    endReason: text("end_reason"),
  },
  (t) => [
    uniqueIndex("shop_registration_links_one_active").on(t.shopId).where(sql`${t.status} = 'ACTIVE'`),
    uniqueIndex("shop_registration_links_intent_uq").on(t.paymentIntentId),
    index("shop_registration_links_shop_idx").on(t.shopId, t.createdAt),
  ],
);
export type ShopRegistrationLink = typeof shopRegistrationLinks.$inferSelect;

/** 0210: every registration reminder sent — automatic ones once per shop, stage and day (sent_by null); staff ones always. */
export const shopRegistrationReminders = pgTable(
  "shop_registration_reminders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id),
    kind: text("kind", { enum: ["UNPAID", "RENEWAL"] }).notNull(),
    stage: text("stage").notNull(),
    dueOn: date("due_on").notNull(),
    channels: text("channels").notNull().default("IN_APP,PUSH,EMAIL"),
    linkId: uuid("link_id"),
    sentBy: uuid("sent_by"),
    status: text("status", { enum: ["SENT", "FAILED", "SKIPPED"] }).notNull().default("SENT"),
    detail: text("detail"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("shop_registration_reminders_once").on(t.shopId, t.stage, t.dueOn).where(sql`${t.sentBy} IS NULL`),
    index("shop_registration_reminders_shop_idx").on(t.shopId, t.createdAt),
  ],
);
export type ShopRegistrationReminder = typeof shopRegistrationReminders.$inferSelect;

/** 0210: one row per day the expiry digest went to the CC list (claimed before sending). */
export const shopRegistrationDigests = pgTable("shop_registration_digests", {
  day: date("day").primaryKey(),
  sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
  detail: text("detail"),
});

/** 0210: the migration report — counts per registration status when the migration ran. */
export const shopRegistrationMigrationReports = pgTable("shop_registration_migration_reports", {
  id: uuid("id").primaryKey().defaultRandom(),
  ranAt: timestamp("ran_at", { withTimezone: true }).notNull().defaultNow(),
  counts: jsonb("counts").$type<Record<string, number>>().notNull(),
  backfilled: integer("backfilled").notNull().default(0),
  graced: integer("graced").notNull().default(0),
});

/* -------------------------------------------------- excel bulk uploads */

/**
 * One uploaded spreadsheet. Rows land in excel_upload_items first and nothing
 * touches live prices until the upload is explicitly applied (§8, §24).
 */
export const excelUploads = pgTable(
  "excel_uploads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "cascade" }),
    uploadedBy: uuid("uploaded_by")
      .notNull()
      .references(() => users.id),
    uploadType: excelUploadTypeEnum("upload_type").notNull().default("PRICES"),
    status: excelUploadStatusEnum("status").notNull().default("VALIDATED"),
    fileName: text("file_name").notNull(),
    fileSizeBytes: integer("file_size_bytes").notNull().default(0),
    totalRows: integer("total_rows").notNull().default(0),
    validRows: integer("valid_rows").notNull().default(0),
    invalidRows: integer("invalid_rows").notNull().default(0),
    unchangedRows: integer("unchanged_rows").notNull().default(0),
    duplicateRows: integer("duplicate_rows").notNull().default(0),
    notFoundRows: integer("not_found_rows").notNull().default(0),
    /** Counts and headline diffs, rendered on the preview screen. */
    summary: jsonb("summary").$type<Record<string, unknown>>(),
    errorMessage: text("error_message"),
    appliedAt: timestamp("applied_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("excel_uploads_shop_idx").on(t.shopId),
    index("excel_uploads_uploader_idx").on(t.uploadedBy),
    index("excel_uploads_created_idx").on(t.createdAt),
  ],
);

/** One parsed spreadsheet row, with its validation verdict. */
export const excelUploadItems = pgTable(
  "excel_upload_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    uploadId: uuid("upload_id")
      .notNull()
      .references(() => excelUploads.id, { onDelete: "cascade" }),
    rowNumber: integer("row_number").notNull(),
    /** Verbatim cell values, so an operator can see exactly what they sent. */
    rawData: jsonb("raw_data").$type<Record<string, unknown>>(),
    productCode: text("product_code"),
    productName: text("product_name"),
    unit: text("unit"),
    parsedPricePaise: bigint("parsed_price_paise", { mode: "number" }),
    previousPricePaise: bigint("previous_price_paise", { mode: "number" }),
    matchedShopProductId: uuid("matched_shop_product_id").references(
      () => shopProducts.id,
      { onDelete: "set null" },
    ),
    /**
     * GOODS upload only: the row matched a product in the CENTRAL catalogue
     * that this shop does not yet carry — apply() attaches it via
     * createShopProduct rather than creating a new products row.
     */
    matchedProductId: uuid("matched_product_id").references(() => products.id, {
      onDelete: "set null",
    }),
    /**
     * GOODS upload only: set when a NEW_PRODUCT row's name is close to an
     * existing product, so the preview can warn "this looks like X" without
     * blocking the row (§ "flag it for review").
     */
    possibleDuplicateProductId: uuid("possible_duplicate_product_id").references(
      () => products.id,
      { onDelete: "set null" },
    ),
    status: excelRowStatusEnum("status").notNull(),
    errorMessage: text("error_message"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("excel_upload_items_row_unique").on(t.uploadId, t.rowNumber),
    index("excel_upload_items_upload_idx").on(t.uploadId),
  ],
);

/* ------------------------------------------------ Module 1: shop staff
 * People a shop owner lets edit the shop's product photos and descriptions
 * (scope CATALOGUE). A staff member keeps their own account and role; this
 * row is the only thing that grants them access, and only to this shop.
 * Revoked rows are kept for the audit trail.
 */
export const shopStaff = pgTable(
  "shop_staff",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "cascade" }),
    // Null only for an invitation to an e-mail address with no account yet (Module 10, 0198).
    userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
    scope: text("scope", { enum: ["CATALOGUE"] }).notNull().default("CATALOGUE"),
    // Module 10 (0198): INVITED and SUSPENDED added; only ACTIVE grants anything.
    status: text("status", { enum: ["INVITED", "ACTIVE", "SUSPENDED", "REVOKED"] }).notNull().default("ACTIVE"),
    addedBy: uuid("added_by").references(() => users.id, { onDelete: "set null" }),
    addedAt: timestamp("added_at", { withTimezone: true }).notNull().defaultNow(),
    revokedBy: uuid("revoked_by").references(() => users.id, { onDelete: "set null" }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    /* Module 10 (0198, docs/shop-staff-roles-2026-11): role + extra permissions (src/lib/shop-staff/permissions.ts). */
    role: text("role").notNull().default("CATALOGUE_MANAGER"),
    permissions: text("permissions").array().notNull().default(sql`'{}'::text[]`),
    inviteEmail: text("invite_email"),
    inviteTokenHash: text("invite_token_hash"),
    inviteExpiresAt: timestamp("invite_expires_at", { withTimezone: true }),
    invitedBy: uuid("invited_by").references(() => users.id, { onDelete: "set null" }),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    suspendedAt: timestamp("suspended_at", { withTimezone: true }),
    suspendedBy: uuid("suspended_by").references(() => users.id, { onDelete: "set null" }),
    roleChangedAt: timestamp("role_changed_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("shop_staff_one_active").on(t.shopId, t.userId).where(sql`${t.status} = 'ACTIVE'`),
    uniqueIndex("shop_staff_one_open")
      .on(t.shopId, t.userId)
      .where(sql`${t.status} IN ('INVITED', 'ACTIVE', 'SUSPENDED') AND ${t.userId} IS NOT NULL`),
    uniqueIndex("shop_staff_one_open_email")
      .on(t.shopId, sql`lower(${t.inviteEmail})`)
      .where(sql`${t.status} = 'INVITED' AND ${t.userId} IS NULL`),
    uniqueIndex("shop_staff_invite_token_idx").on(t.inviteTokenHash).where(sql`${t.inviteTokenHash} IS NOT NULL`),
    index("shop_staff_user_idx").on(t.userId),
  ],
);

/* ------------------------------------- Module 1: bulk photo/description upload
 * A ZIP of photos named by SKU or barcode and/or a CSV of descriptions.
 * Two phases like Excel uploads: the upload is checked and matched (nothing
 * live changes), then applied. The archive is kept only until it is applied
 * or cancelled.
 */
export const shopMediaImports = pgTable(
  "shop_media_imports",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "cascade" }),
    uploadedBy: uuid("uploaded_by").references(() => users.id, { onDelete: "set null" }),
    status: text("status", { enum: ["VALIDATED", "APPLYING", "APPLIED", "PARTIAL", "CANCELLED", "FAILED"] })
      .notNull()
      .default("VALIDATED"),
    /** REPLACE: the ZIP's photos become the listing's photos. ADD: appended, up to the limit. */
    photoMode: text("photo_mode", { enum: ["REPLACE", "ADD"] }).notNull().default("REPLACE"),
    archiveName: text("archive_name"),
    archiveBytes: integer("archive_bytes"),
    archiveStorage: text("archive_storage", { enum: ["DB", "DISK"] }),
    archiveKey: text("archive_key"),
    archiveData: bytea("archive_data"),
    csvName: text("csv_name"),
    totals: jsonb("totals").$type<Record<string, number>>().notNull().default({}),
    lastProgressAt: timestamp("last_progress_at", { withTimezone: true }),
    appliedAt: timestamp("applied_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("shop_media_imports_shop_idx").on(t.shopId, t.createdAt)],
);

export const shopMediaImportItems = pgTable(
  "shop_media_import_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    importId: uuid("import_id")
      .notNull()
      .references(() => shopMediaImports.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["PHOTO", "DESCRIPTION"] }).notNull(),
    /** The ZIP entry name, or "row N" of the CSV. */
    sourceName: text("source_name").notNull(),
    matchKey: text("match_key"),
    matchMethod: text("match_method", { enum: ["SKU", "GTIN", "BARCODE"] }),
    shopProductId: uuid("shop_product_id").references(() => shopProducts.id, { onDelete: "set null" }),
    /** PHOTO: 1–5 when the file name gave one (KEY_2.jpg), else null (in name order). */
    position: integer("position"),
    status: text("status", {
      enum: ["MATCHED", "UNMATCHED", "INVALID", "DUPLICATE", "APPLIED", "FAILED", "SKIPPED"],
    }).notNull(),
    message: text("message"),
    productImageId: uuid("product_image_id"),
    /** DESCRIPTION: { shortDescription?, longDescription? } */
    payload: jsonb("payload").$type<Record<string, string | null>>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("shop_media_import_items_import_idx").on(t.importId, t.status)],
);

/* ------------------------------------------------- price update workflow */

/**
 * A group of proposed price changes submitted together (§2.4, §7). Batching is
 * what makes "Approve all" / "Reject all" a single decision.
 */
export const priceUpdateBatches = pgTable(
  "price_update_batches",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "cascade" }),
    source: priceRequestSourceEnum("source").notNull(),
    submittedBy: uuid("submitted_by")
      .notNull()
      .references(() => users.id),
    excelUploadId: uuid("excel_upload_id").references(() => excelUploads.id, {
      onDelete: "set null",
    }),
    status: priceRequestStatusEnum("status").notNull().default("PENDING"),
    note: text("note"),
    decidedBy: uuid("decided_by").references(() => users.id),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("price_update_batches_shop_idx").on(t.shopId),
    index("price_update_batches_status_idx").on(t.status),
  ],
);

/**
 * One proposed price for one channel of one shop product. The live price in
 * shop_products is untouched until this row reaches APPROVED (§10).
 */
export const priceUpdateRequests = pgTable(
  "price_update_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    batchId: uuid("batch_id")
      .notNull()
      .references(() => priceUpdateBatches.id, { onDelete: "cascade" }),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "cascade" }),
    shopProductId: uuid("shop_product_id")
      .notNull()
      .references(() => shopProducts.id, { onDelete: "cascade" }),
    priceType: text("price_type", { enum: ["ONLINE", "OFFLINE"] }).notNull(),
    previousPricePaise: bigint("previous_price_paise", { mode: "number" }),
    proposedPricePaise: bigint("proposed_price_paise", {
      mode: "number",
    }).notNull(),
    status: priceRequestStatusEnum("status").notNull().default("PENDING"),
    source: priceRequestSourceEnum("source").notNull(),
    submittedBy: uuid("submitted_by")
      .notNull()
      .references(() => users.id),
    decidedBy: uuid("decided_by").references(() => users.id),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    rejectionReason: text("rejection_reason"),
    appliedAt: timestamp("applied_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("price_update_requests_batch_idx").on(t.batchId),
    index("price_update_requests_shop_idx").on(t.shopId),
    index("price_update_requests_status_idx").on(t.status),
    index("price_update_requests_sp_idx").on(t.shopProductId),
    check(
      "price_update_requests_price_non_negative",
      sql`${t.proposedPricePaise} >= 0`,
    ),
  ],
);

/* -------------------------------------------------- grievance redressal */

/**
 * A complaint filed through the grievance mechanism required by IT Rules
 * 2021 Rule 3(2). Deliberately open to unauthenticated submitters
 * (`submittedByUserId` nullable, `email` always required) — a grievance
 * about being unable to sign in must not itself require signing in.
 */
export const grievances = pgTable(
  "grievances",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Human-readable reference, e.g. GRV-000123 — what the complainant quotes back. */
    ticketNumber: text("ticket_number")
      .notNull()
      .default(sql`'GRV-' || lpad(nextval('grievance_ticket_seq')::text, 6, '0')`),
    submittedByUserId: uuid("submitted_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    /** The order a customer reported a problem with (GS-056 / WF-007). */
    orderId: uuid("order_id").references(() => orders.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    email: text("email").notNull(),
    phone: text("phone"),
    category: grievanceCategoryEnum("category").notNull().default("OTHER"),
    subject: text("subject").notNull(),
    description: text("description").notNull(),
    status: grievanceStatusEnum("status").notNull().default("OPEN"),
    assignedToUserId: uuid("assigned_to_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    resolutionNotes: text("resolution_notes"),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("grievances_ticket_number_unique").on(t.ticketNumber),
    index("grievances_status_idx").on(t.status),
    index("grievances_email_idx").on(t.email),
    index("grievances_submitted_by_idx").on(t.submittedByUserId),
  ],
);

/* --------------------------------------------------------- disputes (GS-058)
 * A dispute is the CASE about a delivered order, with its own lifecycle and a
 * second line of review. It is deliberately not the same row as a grievance:
 * `grievances` is the statutory redressal record (IT Rules 2021 Rule 3(2)),
 * kept as a plain ladder on purpose, and a dispute references the grievance
 * that started it rather than colonising it.
 *
 * Money never moves from here. Resolving a case with a refund calls the
 * existing finance refund, and the adjustment it returns is recorded on the
 * row — so "what did this dispute cost" is answerable without trusting a
 * number typed into the case.
 */
export const orderDisputes = pgTable(
  "order_disputes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Human-readable reference, e.g. DSP-000123 — what the customer quotes back. */
    caseNumber: text("case_number")
      .notNull()
      .default(sql`'DSP-' || lpad(nextval('dispute_case_seq')::text, 6, '0')`),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "restrict" }),
    /** Denormalised from the order so the operations queue can filter by shop without a join. */
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "restrict" }),
    raisedByUserId: uuid("raised_by_user_id").references(() => users.id, { onDelete: "set null" }),
    /** The complaint this case came from, when it came from one. */
    grievanceId: uuid("grievance_id").references(() => grievances.id, { onDelete: "set null" }),
    /** docs/flows-v3/wave2.md (0222, flag flow_f16): the declined return this case was opened from. Nullable. */
    returnRequestId: uuid("return_request_id"),

    status: text("status", { enum: DISPUTE_STATUSES }).notNull().default("OPEN"),
    level: text("level", { enum: DISPUTE_LEVELS }).notNull().default("L1"),
    reason: text("reason", { enum: DISPUTE_REASONS }).notNull(),
    description: text("description").notNull(),
    assignedToUserId: uuid("assigned_to_user_id").references(() => users.id, { onDelete: "set null" }),

    /** What the customer is disputing, in money. Never more than the order total. */
    disputedAmountPaise: bigint("disputed_amount_paise", { mode: "number" }).notNull(),

    /* ----------------------------------------------- the payment under dispute
     * Snapshotted at open, not joined at read time: how the order was paid is a
     * fact about the moment the case was raised, and a later COD collection or
     * refund must not rewrite what the case was about. */
    paymentMethodSnapshot: paymentMethodEnum("payment_method_snapshot").notNull(),
    orderTotalPaise: bigint("order_total_paise", { mode: "number" }).notNull(),
    /** When the order was paid, at open: null means it was not paid yet. */
    orderPaidAt: timestamp("order_paid_at", { withTimezone: true }),

    /* ------------------------------------------------------------- escalation */
    escalatedAt: timestamp("escalated_at", { withTimezone: true }),
    escalationTrigger: text("escalation_trigger", { enum: ESCALATION_TRIGGERS }),
    escalationNote: text("escalation_note"),

    /* --------------------------------------------------- response SLA (event layer)
     * Set when the case opens and whenever the customer writes; cleared when the
     * shop or support replies or moves the case. A live L1 case whose clock is
     * older than rule disputes.responseSlaHours is escalated by the hourly
     * SLA check. Null = nobody is waiting for an answer. */
    awaitingResponseSince: timestamp("awaiting_response_since", { withTimezone: true }),
    lastResponseAt: timestamp("last_response_at", { withTimezone: true }),

    /* -------------------------------------------------------------- outcome */
    outcome: text("outcome", { enum: DISPUTE_OUTCOMES }),
    /** What was actually refunded, from the finance adjustment — not what was asked for. */
    refundedPaise: bigint("refunded_paise", { mode: "number" }),
    /** The financial_adjustments row the refund created, so the money is traceable. */
    refundAdjustmentId: uuid("refund_adjustment_id"),
    resolutionNotes: text("resolution_notes"),
    resolvedBy: uuid("resolved_by").references(() => users.id, { onDelete: "set null" }),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),

    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("order_disputes_case_number_unique").on(t.caseNumber),
    index("order_disputes_order_idx").on(t.orderId),
    index("order_disputes_shop_status_idx").on(t.shopId, t.status),
    index("order_disputes_raised_by_idx").on(t.raisedByUserId, t.createdAt),
    /** The escalation sweep's working set: live cases, oldest first. */
    index("order_disputes_status_created_idx").on(t.status, t.createdAt),
    check("order_disputes_amount_positive", sql`${t.disputedAmountPaise} > 0`),
    check(
      "order_disputes_amount_within_order",
      sql`${t.disputedAmountPaise} <= ${t.orderTotalPaise}`,
    ),
    check(
      "order_disputes_refund_non_negative",
      sql`${t.refundedPaise} IS NULL OR ${t.refundedPaise} >= 0`,
    ),
  ],
);

/**
 * Event layer: the conversation on a dispute case — the customer, the shop and
 * support each write here. Append-only. `clientRequestId` makes a double-tapped
 * "Send" one comment, not two. `internal` notes are written by support for
 * support and are never shown to the customer or the shop.
 */
export const disputeComments = pgTable(
  "dispute_comments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    disputeId: uuid("dispute_id")
      .notNull()
      .references(() => orderDisputes.id, { onDelete: "cascade" }),
    authorId: uuid("author_id").references(() => users.id, { onDelete: "set null" }),
    /** Which side wrote it, fixed at the time of writing. */
    authorParty: text("author_party", { enum: ["CUSTOMER", "SHOP", "SUPPORT"] }).notNull(),
    body: text("body").notNull(),
    internal: boolean("internal").notNull().default(false),
    clientRequestId: text("client_request_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("dispute_comments_dispute_idx").on(t.disputeId, t.createdAt),
    uniqueIndex("dispute_comments_request_unique").on(t.disputeId, t.clientRequestId),
  ],
);

/** Event layer: a photo on a dispute case (stored_images, purpose DISPUTE_EVIDENCE), optionally on one comment. */
export const disputeAttachments = pgTable(
  "dispute_attachments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    disputeId: uuid("dispute_id")
      .notNull()
      .references(() => orderDisputes.id, { onDelete: "cascade" }),
    commentId: uuid("comment_id").references(() => disputeComments.id, { onDelete: "set null" }),
    storedImageId: uuid("stored_image_id")
      .notNull()
      .references(() => storedImages.id, { onDelete: "restrict" }),
    uploadedBy: uuid("uploaded_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("dispute_attachments_dispute_idx").on(t.disputeId),
    uniqueIndex("dispute_attachments_image_unique").on(t.storedImageId),
  ],
);

/** Append-only. Every status or level change on a case, including the automatic ones. */
export const disputeEvents = pgTable(
  "dispute_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    disputeId: uuid("dispute_id")
      .notNull()
      .references(() => orderDisputes.id, { onDelete: "cascade" }),
    fromStatus: text("from_status", { enum: DISPUTE_STATUSES }),
    toStatus: text("to_status", { enum: DISPUTE_STATUSES }).notNull(),
    fromLevel: text("from_level", { enum: DISPUTE_LEVELS }),
    toLevel: text("to_level", { enum: DISPUTE_LEVELS }).notNull(),
    /** Null for a move the escalation sweep made: nobody decided it. */
    actorId: uuid("actor_id").references(() => users.id, { onDelete: "set null" }),
    actorRole: userRoleEnum("actor_role"),
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("dispute_events_dispute_idx").on(t.disputeId, t.createdAt)],
);

/** Append-only — a consent is never edited or deleted, only superseded by a newer row. */
export const userConsents = pgTable(
  "user_consents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    consentType: consentTypeEnum("consent_type").notNull(),
    /** The policy version consented to, e.g. "2026-08-21" — matches the policy page's "Last updated" date. */
    version: text("version").notNull(),
    /** false = a withdrawal (DPDPA §6(4)). Every existing row was a grant. */
    granted: boolean("granted").notNull().default(true),
    ipAddress: text("ip_address"),
    /** docs/customer-whatsapp-2026-11 (0193): where the choice was made (PROFILE, WHATSAPP_KEYWORD, ...). NULL on older rows. */
    source: text("source"),
    /** 0209: the shop the consent was given for (seller consents); null for every other consent. No FK (kept on shop deletion as evidence). */
    shopId: uuid("shop_id"),
    /** 0209: the browser / app that recorded the consent, as evidence of the act; null on older rows. */
    userAgent: text("user_agent"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("user_consents_user_idx").on(t.userId),
    index("user_consents_type_idx").on(t.consentType),
    // 0209: "latest consent of this type for this user" (seller undertaking gate, read on every Seller Central page).
    index("user_consents_user_type_created_idx").on(t.userId, t.consentType, t.createdAt),
  ],
);

/**
 * docs/account-deletion-2026-11 (0191): a person asking to delete their own
 * account. REQUESTED when the code is sent, BLOCKED when a check refused it
 * (`blockers` lists why), COMPLETED once the account was anonymised. Kept after
 * the account is gone as the record that the request was honoured. No foreign
 * key to users: the row outlives the account's personal data.
 *
 * 0191 (owner 23-Nov-2026): confirming no longer anonymises at once. The request
 * is COOLING_OFF until `purgeAfter` (rule accountDeletion.coolingOffDays, 90),
 * the account is hidden (users.status PENDING_DELETION); the daily job then
 * anonymises it (COMPLETED) or, if a blocker appeared, marks it BLOCKED. A
 * restore (the person, or an admin) marks it CANCELLED.
 */
export const ACCOUNT_DELETION_STATUSES = ["REQUESTED", "BLOCKED", "COOLING_OFF", "COMPLETED", "CANCELLED"] as const;
export type AccountDeletionStatus = (typeof ACCOUNT_DELETION_STATUSES)[number];

export const accountDeletionRequests = pgTable(
  "account_deletion_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull(),
    status: text("status", { enum: ACCOUNT_DELETION_STATUSES }).notNull().default("REQUESTED"),
    /** What stood in the way at the last check: [{ code, message, count?, href? }]. */
    blockers: jsonb("blockers").$type<{ code: string; message: string; count?: number; href?: string }[]>().notNull().default([]),
    reason: text("reason"),
    requestedAt: timestamp("requested_at", { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    /** 0191: the reason picked from the list (ACCOUNT_DELETION_REASONS); `reason` holds the words. */
    reasonCode: text("reason_code"),
    /** 0191: when the account was hidden (the cooling-off began). */
    coolingStartedAt: timestamp("cooling_started_at", { withTimezone: true }),
    /** 0191: when the daily job anonymises the account. */
    purgeAfter: timestamp("purge_after", { withTimezone: true }),
    /** 0191: what was switched off when the account was hidden, switched back on a restore. */
    hiddenState: jsonb("hidden_state").$type<{ riderStatuses?: { id: string; status: string }[]; /** 0222 flow_f18: shops hidden with the account. */ shops?: { id: string; status: string; ordersPaused: boolean }[] }>().notNull().default({}),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    /** The person themselves (restore at sign-in) or the admin who cancelled it. */
    cancelledBy: uuid("cancelled_by"),
    cancelNote: text("cancel_note"),
  },
  (t) => [
    index("account_deletion_requests_user_idx").on(t.userId, t.requestedAt),
    index("account_deletion_requests_status_idx").on(t.status, t.requestedAt),
    index("account_deletion_requests_purge_idx").on(t.status, t.purgeAfter),
    check("account_deletion_requests_status_check", sql`${t.status} IN ('REQUESTED', 'BLOCKED', 'COOLING_OFF', 'COMPLETED', 'CANCELLED')`),
  ],
);
export type AccountDeletionRequest = typeof accountDeletionRequests.$inferSelect;
/* --------------------------------------------- policy re-consent (0201) */
/** Policy documents a user accepts (docs/policy-reconsent-2026-11). Slugs match /legal/<slug>. */
export const POLICY_DOCS = ["terms", "privacy-policy", "seller-terms"] as const;
export type PolicyDoc = (typeof POLICY_DOCS)[number];

/** Where an acceptance was given. */
export const POLICY_ACCEPTANCE_CHANNELS = [
  "WEB",
  "APP",
  "SHOP_PORTAL",
  "RIDER_PORTAL",
  "DEALER_PORTAL",
  "SIGNUP",
  "SHOP_REGISTRATION",
  "API",
] as const;
export type PolicyAcceptanceChannel = (typeof POLICY_ACCEPTANCE_CHANNELS)[number];

/** A change summary in the site's languages; English is required, Hindi / Marathi fall back to it. */
export type PolicySummary = { en: string; hi?: string; mr?: string };

/**
 * One published version of a policy document. The newest row with requires_acceptance is the version
 * signed-in users must have accepted; a minor edit (requires_acceptance false) asks nobody again.
 */
export const policyVersions = pgTable(
  "policy_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    doc: text("doc", { enum: POLICY_DOCS }).notNull(),
    /** e.g. "2026-12-01" — matches the policy page's "Last updated" date. */
    version: text("version").notNull(),
    summary: jsonb("summary").$type<PolicySummary>().notNull().default({ en: "" }),
    requiresAcceptance: boolean("requires_acceptance").notNull().default(true),
    publishedAt: timestamp("published_at", { withTimezone: true }).notNull().defaultNow(),
    /** No foreign key: kept when the admin's account is deleted. */
    publishedBy: uuid("published_by"),
    reason: text("reason"),
  },
  (t) => [
    uniqueIndex("policy_versions_doc_version_uq").on(t.doc, t.version),
    index("policy_versions_doc_published_idx").on(t.doc, t.publishedAt),
  ],
);
export type PolicyVersion = typeof policyVersions.$inferSelect;

/** Append-only: who accepted which version of which document, when and where. */
export const policyAcceptances = pgTable(
  "policy_acceptances",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull(),
    doc: text("doc", { enum: POLICY_DOCS }).notNull(),
    version: text("version").notNull(),
    channel: text("channel", { enum: POLICY_ACCEPTANCE_CHANNELS }).notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("policy_acceptances_user_doc_idx").on(t.userId, t.doc),
    index("policy_acceptances_doc_version_idx").on(t.doc, t.version),
  ],
);
export type PolicyAcceptance = typeof policyAcceptances.$inferSelect;

/* ----------------------------------------------------------- audit logs */

export const auditLogs = pgTable(
  "audit_logs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    actorId: uuid("actor_id").references(() => users.id),
    actorRole: userRoleEnum("actor_role"),
    action: text("action").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id"),
    previousValue: jsonb("previous_value"),
    newValue: jsonb("new_value"),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("audit_logs_actor_idx").on(t.actorId),
    index("audit_logs_entity_idx").on(t.entityType, t.entityId),
    index("audit_logs_created_idx").on(t.createdAt),
  ],
);

/* ------------------------------------------------------- domain events
 * Event layer (docs/event-driven-2026-10): one append-only row per business
 * event — an order, delivery, seller document or dispute changing status, or a
 * timeout firing — written by emitEvent() in the same transaction as the
 * change itself. `idempotencyKey`, when given, makes the event (and so its
 * notifications) happen at most once: a retried sweep or a repeated request
 * finds the row and stops. No foreign keys: the log outlives what it records. */
export const domainEvents = pgTable(
  "domain_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    type: text("type").notNull(),
    subjectType: text("subject_type").notNull(),
    subjectId: text("subject_id").notNull(),
    orderId: uuid("order_id"),
    fromStatus: text("from_status"),
    toStatus: text("to_status"),
    actorId: uuid("actor_id"),
    actorRole: userRoleEnum("actor_role"),
    payload: jsonb("payload").notNull().default(sql`'{}'::jsonb`),
    idempotencyKey: text("idempotency_key"),
    /** How many people the event notified (in-app rows written). */
    notified: integer("notified").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("domain_events_idempotency_unique").on(t.idempotencyKey),
    index("domain_events_subject_idx").on(t.subjectType, t.subjectId, t.createdAt),
    index("domain_events_order_idx").on(t.orderId, t.createdAt),
    index("domain_events_type_idx").on(t.type, t.createdAt),
  ],
);

/* ------------------------------------------------ rider self-edit (F2)
 * A rider's change to identity or bank details waits here for an admin: the
 * new values are one AES-256-GCM blob (pan-crypto encryptSecret of a JSON
 * object) and are copied into delivery_partners only on approval. Only the
 * field names and a masked tail are readable. One PENDING request per rider;
 * a newer request supersedes it. */
export const deliveryPartnerChangeRequests = pgTable(
  "delivery_partner_change_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    deliveryPartnerId: uuid("delivery_partner_id")
      .notNull()
      .references(() => deliveryPartners.id, { onDelete: "cascade" }),
    fields: text("fields").array().notNull(),
    payloadEncrypted: text("payload_encrypted").notNull(),
    /** field → "…1234" for the reviewer; never the full value. */
    masked: jsonb("masked").notNull().default({}),
    status: text("status", { enum: ["PENDING", "APPROVED", "REJECTED", "SUPERSEDED"] }).notNull().default("PENDING"),
    rejectionReason: text("rejection_reason"),
    requestedBy: uuid("requested_by").references(() => users.id),
    reviewedBy: uuid("reviewed_by").references(() => users.id),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("delivery_partner_change_requests_one_pending")
      .on(t.deliveryPartnerId)
      .where(sql`${t.status} = 'PENDING'`),
    index("delivery_partner_change_requests_status_idx").on(t.status, t.createdAt),
  ],
);

/* ------------------------------------------------ lifecycle status log (F1)
 * One row per lifecycle change of a shop, rider or subscription, written by
 * the database trigger that derives the status (migration 0042), so every
 * code path is logged. actor_id is null for system / automatic changes. */
export const statusChanges = pgTable(
  "status_changes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    entityType: text("entity_type", { enum: ["SHOP", "RIDER", "SUBSCRIPTION"] }).notNull(),
    entityId: uuid("entity_id").notNull(),
    fromStatus: text("from_status"),
    toStatus: text("to_status").notNull(),
    actorId: uuid("actor_id"),
    /** Detailed fields behind the change, e.g. {"status":"APPROVED","orders_paused":true}. */
    detail: jsonb("detail").notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("status_changes_entity_idx").on(t.entityType, t.entityId, t.createdAt), index("status_changes_created_idx").on(t.createdAt)],
);

/** Allowed lifecycle transitions, seeded from lib/status-models.ts; the trigger refuses anything else. */
export const statusTransitionRules = pgTable(
  "status_transition_rules",
  {
    entityType: text("entity_type").notNull(),
    fromStatus: text("from_status").notNull(),
    toStatus: text("to_status").notNull(),
  },
  (t) => [primaryKey({ columns: [t.entityType, t.fromStatus, t.toStatus] })],
);

/* ------------------------------------------------ seller verification
 * Legal verification of a shop's PAN, GSTIN, Udyam, FSSAI and Shop Act
 * documents through a KYC vendor (src/server/kyc) or, where no vendor can
 * check a document, by an admin. One row per shop per document holds its
 * current state; seller_verification_events is the history behind it.
 *
 * The full document number is stored only as AES-256-GCM ciphertext
 * (lib/pan-crypto.ts encryptSecret, PAN_ENCRYPTION_KEY) plus a keyed blind
 * index for duplicate/cache lookups. Only `number_masked` is ever shown or
 * logged. The vendor's raw response is never stored — only the normalised
 * fields in `details`. */

export const sellerDocTypeEnum = pgEnum("seller_doc_type", SELLER_DOC_TYPES);
export const sellerVerificationStatusEnum = pgEnum("seller_verification_status", SELLER_VERIFICATION_STATUSES);

export const sellerVerifications = pgTable(
  "seller_verifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "cascade" }),
    docType: sellerDocTypeEnum("doc_type").notNull(),
    status: sellerVerificationStatusEnum("status").notNull().default("NOT_SUBMITTED"),

    /** base64(iv || tag || ciphertext). Never logged, never returned by an API. */
    numberEncrypted: text("number_encrypted"),
    /** Display form, e.g. "XXXXXX234F". */
    numberMasked: text("number_masked"),
    /** HMAC blind index of the normalised number (pan-crypto docBlindIndex). */
    numberHash: text("number_hash"),

    /** Name on the government record. */
    verifiedName: text("verified_name"),
    /** 0–100 fuzzy match of verifiedName against the shop's owner / business name (Part 3). */
    nameMatchScore: integer("name_match_score"),
    /** Normalised source fields (status, trade name, state, pincode, licence type …) — no raw response. */
    details: jsonb("details").notNull().default({}),
    /** Last day the document is valid, for documents that expire. */
    validUntil: date("valid_until"),

    providerId: text("provider_id"),
    /** Vendor's request/reference id for this check. */
    providerRef: text("provider_ref"),
    /** Paid vendor calls made for this document, across re-submissions. */
    attemptCount: integer("attempt_count").notNull().default(0),
    lastAttemptAt: timestamp("last_attempt_at", { withTimezone: true }),
    /** Short machine code for why the status is not VERIFIED (e.g. vendor_timeout, not_found_at_source). */
    lastErrorCode: text("last_error_code"),
    /** Key of the current submission; sent to the vendor so a retry is not billed twice. */
    idempotencyKey: text("idempotency_key"),

    /** DPDP Act 2023: the seller's explicit consent to this check, with the notice version shown. */
    consentGivenAt: timestamp("consent_given_at", { withTimezone: true }),
    consentVersion: text("consent_version"),

    submittedBy: uuid("submitted_by").references(() => users.id),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    /** Admin who last approved/rejected by hand, and why. */
    reviewerId: uuid("reviewer_id").references(() => users.id),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    reviewNote: text("review_note"),

    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("seller_verifications_shop_doc_unique").on(t.shopId, t.docType),
    index("seller_verifications_status_idx").on(t.status, t.updatedAt),
    index("seller_verifications_valid_until_idx")
      .on(t.validUntil)
      .where(sql`${t.validUntil} IS NOT NULL`),
    index("seller_verifications_number_hash_idx")
      .on(t.docType, t.numberHash)
      .where(sql`${t.numberHash} IS NOT NULL`),
    check("seller_verifications_attempts_non_negative", sql`${t.attemptCount} >= 0`),
    check(
      "seller_verifications_number_all_or_none",
      sql`(${t.numberEncrypted} IS NULL) = (${t.numberMasked} IS NULL) AND (${t.numberEncrypted} IS NULL) = (${t.numberHash} IS NULL)`,
    ),
    check(
      "seller_verifications_submitted_has_consent",
      sql`${t.status} = 'NOT_SUBMITTED' OR ${t.numberEncrypted} IS NULL OR ${t.consentGivenAt} IS NOT NULL`,
    ),
    check(
      "seller_verifications_name_match_range",
      sql`${t.nameMatchScore} IS NULL OR ${t.nameMatchScore} BETWEEN 0 AND 100`,
    ),
  ],
);

/**
 * Append-only history of every seller_verifications change: submission,
 * consent, vendor result, admin decision, re-check, expiry. UPDATE is refused
 * by a trigger (migration 0040); DELETE is allowed only so the retention job
 * and a shop's deletion can erase it, as the DPDP Act requires. `details`
 * holds masked values only.
 */
export const sellerVerificationEvents = pgTable(
  "seller_verification_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    verificationId: uuid("verification_id")
      .notNull()
      .references(() => sellerVerifications.id, { onDelete: "cascade" }),
    shopId: uuid("shop_id").notNull(),
    docType: sellerDocTypeEnum("doc_type").notNull(),
    eventType: text("event_type", {
      enum: [
        "CONSENT_GIVEN",
        "SUBMITTED",
        "CACHE_HIT",
        "VENDOR_RESULT",
        "ADMIN_APPROVED",
        "ADMIN_REJECTED",
        "RECHECK_REQUESTED",
        "EXPIRED",
        "DECLARED_NOT_APPLICABLE",
        "FILE_UPLOADED",
        "CHECKS_APPLIED",
        "EXPIRY_WARNING",
        "SHOP_SUSPENDED",
      ],
    }).notNull(),
    fromStatus: sellerVerificationStatusEnum("from_status"),
    toStatus: sellerVerificationStatusEnum("to_status"),
    actorId: uuid("actor_id").references(() => users.id),
    actorRole: userRoleEnum("actor_role"),
    providerId: text("provider_id"),
    providerRef: text("provider_ref"),
    errorCode: text("error_code"),
    note: text("note"),
    details: jsonb("details").notNull().default({}),
    ipAddress: text("ip_address"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("seller_verification_events_verification_idx").on(t.verificationId, t.createdAt),
    index("seller_verification_events_shop_idx").on(t.shopId, t.createdAt),
  ],
);

/**
 * Certificates a seller uploads where no vendor can check the document — in
 * practice the Maharashtra Shop Act certificate or Form G intimation receipt.
 * Bytes are AES-256-GCM encrypted (pan-crypto encryptBytes) because a
 * certificate carries personal details; only the owner and reviewers can
 * fetch one, and every reviewer view is audited. Deleted with the
 * verification row.
 */
export const sellerVerificationFiles = pgTable(
  "seller_verification_files",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    verificationId: uuid("verification_id")
      .notNull()
      .references(() => sellerVerifications.id, { onDelete: "cascade" }),
    shopId: uuid("shop_id").notNull(),
    contentType: text("content_type", { enum: ["application/pdf", "image/jpeg", "image/png", "image/webp"] }).notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    /** Of the plaintext, to spot the same certificate uploaded for two shops. */
    sha256: text("sha256").notNull(),
    dataEncrypted: bytea("data_encrypted").notNull(),
    uploadedBy: uuid("uploaded_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("seller_verification_files_verification_idx").on(t.verificationId, t.createdAt),
    index("seller_verification_files_sha_idx").on(t.sha256),
    check("seller_verification_files_size", sql`${t.sizeBytes} > 0 AND ${t.sizeBytes} <= 5000000`),
  ],
);

/**
 * SKU-usage log for Google Maps Platform calls (delivery-system Part 58
 * follow-up — cost-optimization architecture). Written exactly once per
 * server-side Geocoding call, never per client-side Autocomplete keystroke
 * or map render — those never touch the server. Lets an admin see whether
 * "call Google exactly once per location" is actually being honoured.
 */
export const mapsApiCallLog = pgTable(
  "maps_api_call_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    service: text("service", { enum: ["GEOCODING", "ROUTES"] }).notNull(),
    purpose: text("purpose").notNull(),
    entityType: text("entity_type"),
    entityId: text("entity_id"),
    success: boolean("success").notNull(),
    responseTimeMs: integer("response_time_ms"),
    errorMessage: text("error_message"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("maps_api_call_log_service_idx").on(t.service),
    index("maps_api_call_log_created_idx").on(t.createdAt),
    index("maps_api_call_log_entity_idx").on(t.entityType, t.entityId),
  ],
);

/* ------------------------------------------------------------ inference */


/* ============================================================ society (Phase 2)
 * GS-005, GS-044..047, GA-001/002. A society is a verified residential
 * community. Roles are SCOPED to a society through society_members
 * (ADMIN / OPERATOR / RESIDENT) rather than being global user roles, so a
 * user can be a resident of one society and an admin of another without
 * gaining powers anywhere else. The global SOCIETY_ADMIN user role is only a
 * navigation hint for people who administer at least one society.
 */

export const societyStatusEnum = pgEnum("society_status", ["APPLIED", "VERIFIED", "REJECTED", "SUSPENDED"]);
export const societyMemberRoleEnum = pgEnum("society_member_role", ["ADMIN", "OPERATOR", "RESIDENT"]);
export const societyMemberStatusEnum = pgEnum("society_member_status", ["PENDING", "ACTIVE", "REMOVED"]);
export const societyLinkStatusEnum = pgEnum("society_link_status", ["ACTIVE", "REVOKED"]);

export const societies = pgTable(
  "societies",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    addressLine1: text("address_line1").notNull(),
    area: text("area"),
    city: text("city").notNull(),
    pincode: text("pincode").notNull(),
    latitude: text("latitude"),
    longitude: text("longitude"),
    /** Addresses within this distance of the society pin are treated as inside it. */
    boundaryRadiusMeters: integer("boundary_radius_meters").notNull().default(300),
    status: societyStatusEnum("status").notNull().default("APPLIED"),
    /** Gate / parking / access notes shown only to the rider on an active job (GS-047). */
    deliveryInstructions: text("delivery_instructions"),
    /** Notify society admins/operators when a rider is assigned to a society order (GS-046). */
    securityNotifyEnabled: boolean("security_notify_enabled").notNull().default(false),
    /**
     * Gate-access workflow. OPEN: riders walk in. CALL_RESIDENT: the gate calls
     * the resident before letting the rider in. PRE_APPROVAL: the resident
     * approves the rider ahead of arrival. DROP_AT_GATE: goods are handed over
     * at the gate.
     */
    gateEntryMode: text("gate_entry_mode", {
      enum: ["OPEN", "CALL_RESIDENT", "PRE_APPROVAL", "DROP_AT_GATE"],
    })
      .notNull()
      .default("OPEN"),
    /** Security desk contact; shown to a rider only when `shareGateContactWithRider` is on. */
    gateContactName: text("gate_contact_name"),
    gateContactPhone: text("gate_contact_phone"),
    shareGateContactWithRider: boolean("share_gate_contact_with_rider").notNull().default(false),
    /** Tell the customer when the rider reaches the gate, with what the gate will ask of them. */
    notifyCustomerAtGate: boolean("notify_customer_at_gate").notNull().default(true),
    /** GA-001: when true and the rider list is non-empty, only listed riders may deliver here. */
    exclusiveRiders: boolean("exclusive_riders").notNull().default(false),
    /*
     * docs/flows-v3/wave5.md (0224, flag flow_f15): the application's authorised person, number of flats and proof
     * document (REGISTRATION_CERTIFICATE / COMMITTEE_LETTER: its number and an uploaded or scanned image), and the
     * gate's delivery hours ("HH:MM", India time). requires_proof: applied while the flag was on, so verifying it
     * needs the proof; false for every society from before.
     */
    authorisedPersonName: text("authorised_person_name"),
    authorisedPersonRole: text("authorised_person_role"),
    flatCount: integer("flat_count"),
    proofType: text("proof_type", { enum: ["REGISTRATION_CERTIFICATE", "COMMITTEE_LETTER"] }),
    proofNumber: text("proof_number"),
    proofImageUrl: text("proof_image_url"),
    requiresProof: boolean("requires_proof").notNull().default(false),
    deliveryHoursStart: text("delivery_hours_start"),
    deliveryHoursEnd: text("delivery_hours_end"),
    registeredBy: uuid("registered_by").references(() => users.id),
    verifiedBy: uuid("verified_by").references(() => users.id),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    rejectionReason: text("rejection_reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("societies_slug_unique").on(t.slug),
    index("societies_status_idx").on(t.status),
    index("societies_pincode_idx").on(t.pincode),
    check("societies_boundary_range", sql`${t.boundaryRadiusMeters} BETWEEN 50 AND 3000`),
  ],
);

export const societyMembers = pgTable(
  "society_members",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    societyId: uuid("society_id")
      .notNull()
      .references(() => societies.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: societyMemberRoleEnum("role").notNull().default("RESIDENT"),
    status: societyMemberStatusEnum("status").notNull().default("PENDING"),
    /** Flat / house / tower label as the resident gave it, e.g. "B-1204". */
    unitLabel: text("unit_label"),
    approvedBy: uuid("approved_by").references(() => users.id),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("society_members_unique").on(t.societyId, t.userId),
    index("society_members_user_idx").on(t.userId),
  ],
);

/** GS-045 authorised rider list; `preferred` = GA-002 preferred partner. */
export const societyRiders = pgTable(
  "society_riders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    societyId: uuid("society_id")
      .notNull()
      .references(() => societies.id, { onDelete: "cascade" }),
    deliveryPartnerId: uuid("delivery_partner_id")
      .notNull()
      .references(() => deliveryPartners.id, { onDelete: "cascade" }),
    status: societyLinkStatusEnum("status").notNull().default("ACTIVE"),
    preferred: boolean("preferred").notNull().default(false),
    addedBy: uuid("added_by").references(() => users.id),
    revokedBy: uuid("revoked_by").references(() => users.id),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    /** docs/flows-v3/wave5.md (0224, flag flow_f15): paused by the society until this time (null = not paused). */
    suspendedUntil: timestamp("suspended_until", { withTimezone: true }),
    suspendedReason: text("suspended_reason"),
    suspendedBy: uuid("suspended_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("society_riders_unique").on(t.societyId, t.deliveryPartnerId),
    index("society_riders_partner_idx").on(t.deliveryPartnerId),
  ],
);

/**
 * Gig worker flow (0121, features 7 and 8): GoKesari admin's per-society
 * decision about a delivery partner. AUTHORISED counts as listed for the
 * society (as society_riders ACTIVE does); BLOCKED keeps the partner off that
 * society's orders and hides their identity from the shop on any such order.
 */
export const societyPartnerAccess = pgTable(
  "society_partner_access",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    societyId: uuid("society_id")
      .notNull()
      .references(() => societies.id, { onDelete: "cascade" }),
    deliveryPartnerId: uuid("delivery_partner_id")
      .notNull()
      .references(() => deliveryPartners.id, { onDelete: "cascade" }),
    access: text("access", { enum: ["AUTHORISED", "BLOCKED"] }).notNull(),
    reason: text("reason"),
    decidedBy: uuid("decided_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("society_partner_access_unique").on(t.societyId, t.deliveryPartnerId),
    index("society_partner_access_partner_idx").on(t.deliveryPartnerId, t.access),
  ],
);
export type SocietyPartnerAccess = typeof societyPartnerAccess.$inferSelect;

/** Shops a society lists for its residents (society-aware discovery). */
export const societyShops = pgTable(
  "society_shops",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    societyId: uuid("society_id")
      .notNull()
      .references(() => societies.id, { onDelete: "cascade" }),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "cascade" }),
    status: societyLinkStatusEnum("status").notNull().default("ACTIVE"),
    addedBy: uuid("added_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("society_shops_unique").on(t.societyId, t.shopId)],
);

/**
 * docs/delta CF-006: a rider asks to join a society's authorised rider list; the society ADMIN
 * approves (approval lists the rider through the existing addSocietyRider) or declines. Behind the
 * flag society_rider_join_requests_enabled. One PENDING request per society and rider.
 */
export const societyJoinRequests = pgTable(
  "society_join_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    societyId: uuid("society_id")
      .notNull()
      .references(() => societies.id, { onDelete: "cascade" }),
    deliveryPartnerId: uuid("delivery_partner_id")
      .notNull()
      .references(() => deliveryPartners.id, { onDelete: "cascade" }),
    status: text("status", { enum: ["PENDING", "APPROVED", "DECLINED", "WITHDRAWN"] }).notNull().default("PENDING"),
    /** The rider's note to the society, e.g. "I deliver in this area every evening". */
    message: text("message"),
    decidedBy: uuid("decided_by").references(() => users.id, { onDelete: "set null" }),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    decisionNote: text("decision_note"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("society_join_requests_one_pending")
      .on(t.societyId, t.deliveryPartnerId)
      .where(sql`${t.status} = 'PENDING'`),
    index("society_join_requests_society_idx").on(t.societyId, t.status),
    index("society_join_requests_partner_idx").on(t.deliveryPartnerId),
  ],
);
export type SocietyJoinRequest = typeof societyJoinRequests.$inferSelect;

/* ============================================================ ratings (Phase 2)
 * GS-059 shop rating, GS-060 rider rating. One row per (order, target): a
 * customer rates the shop and, when a platform rider delivered, the rider —
 * only after DELIVERED, only their own order, only once. Aggregates live on
 * shops / delivery_partners and are recomputed from VISIBLE rows.
 */

export const ratingTargetEnum = pgEnum("rating_target", ["SHOP", "DELIVERY_PARTNER"]);
export const ratingStatusEnum = pgEnum("rating_status", ["VISIBLE", "HIDDEN"]);

export const orderRatings = pgTable(
  "order_ratings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    targetType: ratingTargetEnum("target_type").notNull(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "cascade" }),
    deliveryPartnerId: uuid("delivery_partner_id").references(() => deliveryPartners.id, { onDelete: "cascade" }),
    score: integer("score").notNull(),
    comment: text("comment"),
    status: ratingStatusEnum("status").notNull().default("VISIBLE"),
    moderatedBy: uuid("moderated_by").references(() => users.id),
    moderatedAt: timestamp("moderated_at", { withTimezone: true }),
    moderationReason: text("moderation_reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("order_ratings_order_target_unique").on(t.orderId, t.targetType),
    index("order_ratings_shop_idx").on(t.shopId),
    index("order_ratings_partner_idx").on(t.deliveryPartnerId),
    check("order_ratings_score_range", sql`${t.score} BETWEEN 1 AND 5`),
    check(
      "order_ratings_target_partner",
      sql`(${t.targetType} = 'DELIVERY_PARTNER') = (${t.deliveryPartnerId} IS NOT NULL)`,
    ),
  ],
);

/* ================================================ subscription history (Phase 2) */

/** Append-only lifecycle history of a subscription (created, paused, resumed, skipped, cancelled, payment failed). */
export const subscriptionEvents = pgTable(
  "subscription_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    subscriptionId: uuid("subscription_id")
      .notNull()
      .references(() => subscriptions.id, { onDelete: "cascade" }),
    action: text("action").notNull(),
    fromStatus: subscriptionStatusEnum("from_status"),
    toStatus: subscriptionStatusEnum("to_status"),
    note: text("note"),
    actorId: uuid("actor_id").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("subscription_events_subscription_idx").on(t.subscriptionId)],
);

/* =========================================================== finance (Slice 6)
 * GS-061/062/063/064/031, WF-010. Built on the existing money records, not a
 * second payment system: customers pay through the wallet ledger
 * (wallet_transactions, linked by order_id — the order's payment record),
 * gateway top-ups live in `payments`, rider accruals in
 * `delivery_partner_earnings`. Added here, marketplace side only:
 *  - commission_rates        — % by default / shop type / shop (decision D6)
 *  - order_financials        — one snapshot per DELIVERED order (GMV, discount,
 *                              commission, shop payable)
 *  - financial_adjustments   — refunds after delivery and shop / rider /
 *                              delivery / marketplace corrections
 *  - shop_settlements, rider_payouts — weekly batches through PAYOUT_STATUS
 *  - finance_ledger_entries  — double-entry-style journal of every marketplace
 *                              money event (credit/debit per shop, rider, platform)
 *  - reconciliation_records  — persisted reconciliation results + resolution
 * Money never moves from here: PAID records a bank reference an admin entered
 * after paying outside the system. Delivery fee is platform revenue; rider
 * earnings are a platform cost (D6).
 */

export const commissionScopeEnum = pgEnum("commission_scope", ["DEFAULT", "SHOP_TYPE", "SHOP"]);

export const commissionRates = pgTable(
  "commission_rates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    scope: commissionScopeEnum("scope").notNull(),
    /** Set for SHOP_TYPE. */
    shopType: shopTypeColumn("shop_type"),
    /** Set for SHOP. */
    shopId: uuid("shop_id").references(() => shops.id, { onDelete: "restrict" }),
    /** Basis points: 500 = 5.00%. */
    rateBp: integer("rate_bp").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    note: text("note"),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("commission_rates_lookup_idx").on(t.scope, t.shopType, t.shopId),
    check("commission_rates_range", sql`${t.rateBp} BETWEEN 0 AND 5000`),
    check(
      "commission_rates_scope_target",
      sql`(${t.scope} = 'DEFAULT' AND ${t.shopType} IS NULL AND ${t.shopId} IS NULL)
          OR (${t.scope} = 'SHOP_TYPE' AND ${t.shopType} IS NOT NULL AND ${t.shopId} IS NULL)
          OR (${t.scope} = 'SHOP' AND ${t.shopId} IS NOT NULL)`,
    ),
  ],
);

/**
 * Lifecycle of a shop settlement or rider payout (Part F):
 * PENDING (prepared) → ELIGIBLE (approved) → PROCESSING (sent to the bank)
 * → PAID (reference recorded) | FAILED (bank rejected; can be re-sent).
 * PAID → REVERSED (returned by the bank; items become payable again).
 * PENDING/ELIGIBLE → CANCELLED (items released to the next batch).
 */
export const payoutStatusEnum = pgEnum("payout_status", [
  "PENDING",
  "ELIGIBLE",
  "PROCESSING",
  "PAID",
  "FAILED",
  "REVERSED",
  "CANCELLED",
]);

const payoutLifecycleColumns = () => ({
  status: payoutStatusEnum("status").notNull().default("PENDING"),
  /** Bank/UTR reference entered when marked PAID. */
  paymentReference: text("payment_reference"),
  /** Why the bank rejected or reversed it. */
  failureReason: text("failure_reason"),
  approvedBy: uuid("approved_by").references(() => users.id),
  approvedAt: timestamp("approved_at", { withTimezone: true }),
  processingAt: timestamp("processing_at", { withTimezone: true }),
  paidBy: uuid("paid_by").references(() => users.id),
  paidAt: timestamp("paid_at", { withTimezone: true }),
  failedAt: timestamp("failed_at", { withTimezone: true }),
  reversedAt: timestamp("reversed_at", { withTimezone: true }),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const shopSettlements = pgTable(
  "shop_settlements",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "restrict" }),
    /** Inclusive start / exclusive end of the settlement week (app-time-zone dates). */
    periodStart: date("period_start").notNull(),
    periodEnd: date("period_end").notNull(),
    orderCount: integer("order_count").notNull(),
    /** Gross goods value of the settled orders. */
    goodsPaise: bigint("goods_paise", { mode: "number" }).notNull(),
    commissionPaise: bigint("commission_paise", { mode: "number" }).notNull(),
    /** Shop's share of after-delivery refunds (negative). */
    refundsPaise: bigint("refunds_paise", { mode: "number" }).notNull(),
    /** Other shop adjustments (± ). */
    adjustmentsPaise: bigint("adjustments_paise", { mode: "number" }).notNull(),
    /** goods − commission + refunds + adjustments. */
    netPayablePaise: bigint("net_payable_paise", { mode: "number" }).notNull(),
    ...payoutLifecycleColumns(),
  },
  (t) => [
    index("shop_settlements_shop_idx").on(t.shopId),
    index("shop_settlements_status_idx").on(t.status),
    check("shop_settlements_period", sql`${t.periodEnd} > ${t.periodStart}`),
  ],
);

export const riderPayouts = pgTable(
  "rider_payouts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    deliveryPartnerId: uuid("delivery_partner_id")
      .notNull()
      .references(() => deliveryPartners.id, { onDelete: "restrict" }),
    periodStart: date("period_start").notNull(),
    periodEnd: date("period_end").notNull(),
    earningsCount: integer("earnings_count").notNull(),
    /** Sum of the batched earnings. */
    grossPaise: bigint("gross_paise", { mode: "number" }).notNull(),
    /** Rider / delivery adjustments (±). */
    adjustmentsPaise: bigint("adjustments_paise", { mode: "number" }).notNull(),
    /** gross + adjustments — what is paid. */
    amountPaise: bigint("amount_paise", { mode: "number" }).notNull(),
    /** docs/tax-register (0188): TDS s.194C withheld from this payout (amountPaise is what is paid, after it). */
    tdsPaise: bigint("tds_paise", { mode: "number" }).notNull().default(0),
    tdsRateBp: integer("tds_rate_bp"),
    ...payoutLifecycleColumns(),
  },
  (t) => [
    index("rider_payouts_partner_idx").on(t.deliveryPartnerId),
    index("rider_payouts_status_idx").on(t.status),
  ],
);

export const orderFinancials = pgTable(
  "order_financials",
  {
    orderId: uuid("order_id")
      .primaryKey()
      .references(() => orders.id, { onDelete: "restrict" }),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "restrict" }),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    /** The customer's wallet debit that paid for the order (Part A payment link). */
    paymentTransactionId: uuid("payment_transaction_id"),
    /** Goods actually sold (order subtotal after removed/substituted lines). */
    goodsPaise: bigint("goods_paise", { mode: "number" }).notNull(),
    /** Part of the payment funded by promotional wallet credit — a platform-funded discount. */
    discountPaise: bigint("discount_paise", { mode: "number" }).notNull().default(0),
    /** Delivery fee the customer paid — platform revenue (D6). */
    deliveryFeePaise: bigint("delivery_fee_paise", { mode: "number" }).notNull(),
    /** GMV of this order: goods + delivery fee as delivered. */
    gmvPaise: bigint("gmv_paise", { mode: "number" }).notNull(),
    /** Rate applied, snapshotted — later rate changes never rewrite it. */
    commissionRateBp: integer("commission_rate_bp").notNull(),
    commissionRateId: uuid("commission_rate_id").references(() => commissionRates.id),
    commissionPaise: bigint("commission_paise", { mode: "number" }).notNull(),
    /** What the shop is owed for this order before refunds/adjustments: goods − commission, or goods when the commission was paid from the shop wallet. */
    shopPayablePaise: bigint("shop_payable_paise", { mode: "number" }).notNull(),
    /**
     * How the commission is collected. SETTLEMENT: withheld from the weekly
     * settlement (the original model). SHOP_WALLET: debited from the shop's
     * prepaid wallet at delivery (rule shopWallet), so settlement pays the
     * goods in full.
     */
    commissionCollection: text("commission_collection", { enum: ["SETTLEMENT", "SHOP_WALLET"] })
      .notNull()
      .default("SETTLEMENT"),
    /** Delivery charge debited from the shop wallet for this order (rule shopWallet); 0 otherwise. */
    shopDeliveryChargePaise: bigint("shop_delivery_charge_paise", { mode: "number" }).notNull().default(0),
    /**
     * Shop-to-customer distance the delivery charge was priced on, in metres
     * (rounded to 0.1 km); null when no charge or the distance was not known.
     */
    shopDeliveryDistanceM: integer("shop_delivery_distance_m"),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }).notNull(),
    settlementId: uuid("settlement_id").references(() => shopSettlements.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("order_financials_shop_idx").on(t.shopId),
    index("order_financials_settlement_idx").on(t.settlementId),
    index("order_financials_delivered_idx").on(t.deliveredAt),
  ],
);

/**
 * Billing v2 money-flow record (0126, docs/billing §5.1): for each delivered
 * order, how the customer paid, how it reached them and who received the
 * money — the fact TCS (s.52) and TDS (s.393) depend on — plus the s.9(5)
 * decision on its delivery fee. Written next to order_financials while the
 * billing_v2 flag is on; never rewritten (a later rule change applies to
 * later orders only). shop_id is a seller-database id: no foreign key.
 */
export const orderMoneyFlows = pgTable(
  "order_money_flows",
  {
    orderId: uuid("order_id")
      .primaryKey()
      .references(() => orders.id, { onDelete: "cascade" }),
    shopId: uuid("shop_id").notNull(),
    paymentMethod: text("payment_method", { enum: ["WALLET", "ONLINE", "COD"] }).notNull(),
    fulfilment: text("fulfilment", { enum: ["PICKUP", "SHOP_DELIVERY", "GOKESARI_PARTNER"] }).notNull(),
    mode: text("mode", { enum: ["ONLINE_PREPAID", "WALLET_PREPAID", "COD_PLATFORM_RIDER", "COD_SHOP", "PICKUP_PAID_AT_SHOP"] }).notNull(),
    collectedBy: text("collected_by", { enum: ["PLATFORM", "SHOP"] }).notNull(),
    /** Will GoKesari collect TCS / deduct TDS on this order (collector + the CA switches at the time)? */
    tcsApplicable: boolean("tcs_applicable").notNull(),
    tdsApplicable: boolean("tds_applicable").notNull(),
    /** Delivery fee GST: GOKESARI_S95 (GoKesari pays), RIDER, SHOP or NONE. */
    deliveryGstLiable: text("delivery_gst_liable", { enum: ["GOKESARI_S95", "RIDER", "SHOP", "NONE"] }).notNull(),
    deliveryGstRateBp: integer("delivery_gst_rate_bp"),
    deliveryGstPaise: bigint("delivery_gst_paise", { mode: "number" }).notNull().default(0),
    /** GST on the food (0135, §5.3): SHOP, or GOKESARI_S95 — a restaurant's supply on which GoKesari pays under s.9(5). */
    foodGstLiable: text("food_gst_liable", { enum: ["SHOP", "GOKESARI_S95"] }).notNull().default("SHOP"),
    foodGstRateBp: integer("food_gst_rate_bp"),
    foodGstPaise: bigint("food_gst_paise", { mode: "number" }).notNull().default(0),
    /** UNSETTLED until the shop's payout that carries the order is paid. */
    settlementStatus: text("settlement_status", { enum: ["UNSETTLED", "SETTLED", "REVERSED"] })
      .notNull()
      .default("UNSETTLED"),
    /** The billing rule as it was when recorded (audit). */
    ruleSnapshot: jsonb("rule_snapshot").$type<Record<string, unknown>>().notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("order_money_flows_shop_idx").on(t.shopId, t.recordedAt)],
);
export type OrderMoneyFlow = typeof orderMoneyFlows.$inferSelect;

/**
 * Billing v2 (0127, §5.2): GoKesari's own tax invoice to the customer for the
 * delivery fee, when GoKesari pays its GST under s.9(5) (an unregistered
 * GoKesari delivery partner delivered) — and, kind RESTAURANT (0135, §5.3),
 * for a restaurant's food on which GoKesari pays. GoKesari's GSTIN, one series per
 * financial year ("GKS/2627/000001", at most 16 characters), gapless — the
 * counter row is taken in the issuing transaction. Never changed after issue
 * (trigger); a cancellation only marks it.
 */
export const platformDeliveryInvoices = pgTable(
  "platform_delivery_invoices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "restrict" }),
    customerId: uuid("customer_id").notNull(),
    /** DELIVERY: the delivery fee (§5.2); RESTAURANT: the food, GoKesari as deemed supplier (0135, §5.3). */
    kind: text("kind", { enum: ["DELIVERY", "RESTAURANT"] }).notNull().default("DELIVERY"),
    invoiceNumber: text("invoice_number").notNull(),
    financialYear: text("financial_year").notNull(),
    sequence: integer("sequence").notNull(),
    supplyType: text("supply_type", { enum: ["INTRA", "INTER"] }).notNull(),
    placeOfSupply: text("place_of_supply"),
    rateBp: integer("rate_bp").notNull(),
    /** The amount the customer paid for the supply (the fee, or the food), tax included. */
    feePaise: bigint("fee_paise", { mode: "number" }).notNull(),
    taxablePaise: bigint("taxable_paise", { mode: "number" }).notNull(),
    cgstPaise: bigint("cgst_paise", { mode: "number" }).notNull(),
    sgstPaise: bigint("sgst_paise", { mode: "number" }).notNull(),
    igstPaise: bigint("igst_paise", { mode: "number" }).notNull(),
    status: text("status", { enum: ["ISSUED", "CANCELLED"] }).notNull().default("ISSUED"),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelReason: text("cancel_reason"),
    snapshot: jsonb("snapshot").$type<Record<string, unknown>>().notNull(),
    issuedAt: timestamp("issued_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("platform_delivery_invoices_order_kind_uq").on(t.orderId, t.kind),
    uniqueIndex("platform_delivery_invoices_number_uq").on(t.invoiceNumber),
    uniqueIndex("platform_delivery_invoices_seq_uq").on(t.financialYear, t.sequence),
    index("platform_delivery_invoices_customer_idx").on(t.customerId),
    index("platform_delivery_invoices_issued_idx").on(t.issuedAt),
  ],
);
export type PlatformDeliveryInvoice = typeof platformDeliveryInvoices.$inferSelect;

/**
 * Billing v2 (0132, docs/billing §9.10, §10): every call made to the GSP —
 * operation, shop, who asked, request id, outcome, time taken and a short
 * answer (never tokens or personal data) — kept for the audit trail.
 */
export const gspCallLog = pgTable(
  "gsp_call_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id"),
    operation: text("operation").notNull(),
    provider: text("provider").notNull(),
    requestId: text("request_id").notNull(),
    actorId: uuid("actor_id"),
    outcome: text("outcome", { enum: ["OK", "ERROR"] }).notNull(),
    errorCode: text("error_code"),
    message: text("message"),
    attempts: integer("attempts").notNull().default(1),
    durationMs: integer("duration_ms").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("gsp_call_log_shop_idx").on(t.shopId, t.createdAt), index("gsp_call_log_created_idx").on(t.createdAt)],
);
export type GspCall = typeof gspCallLog.$inferSelect;

/**
 * Billing v2 (0133, docs/billing §8 "Generic" live path): GoKesari's public
 * REST API for other software — OAuth2 client credentials. A shop owner makes
 * a client with scopes; the software trades its id and secret for a one-hour
 * bearer token bound to that shop and those scopes. Only hashes are stored.
 */
export const PUBLIC_API_SCOPES = ["books:read", "books:write", "invoices:read", "stock:read", "stock:write", "parties:read"] as const;
export type PublicApiScope = (typeof PUBLIC_API_SCOPES)[number];

export const publicApiClients = pgTable(
  "public_api_clients",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id").notNull(),
    name: text("name").notNull(),
    clientId: text("client_id").notNull(),
    secretHash: text("secret_hash").notNull(),
    scopes: text("scopes").array().notNull(),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("public_api_clients_client_uq").on(t.clientId), index("public_api_clients_shop_idx").on(t.shopId)],
);
export type PublicApiClient = typeof publicApiClients.$inferSelect;

export const publicApiTokens = pgTable(
  "public_api_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => publicApiClients.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    scopes: text("scopes").array().notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("public_api_tokens_hash_uq").on(t.tokenHash), index("public_api_tokens_client_idx").on(t.clientId)],
);

/** Billing v2 (0132, §9.7): the e-invoice (IRN) of a credit note on a B2B invoice of an e-invoicing shop. */
export const creditNoteEinvoices = pgTable(
  "credit_note_einvoices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    creditNoteId: uuid("credit_note_id").notNull(),
    shopId: uuid("shop_id").notNull(),
    status: text("status", { enum: ["PENDING", "GENERATED", "FAILED", "CANCELLED"] }).notNull().default("PENDING"),
    irn: text("irn"),
    ackNo: text("ack_no"),
    ackDate: timestamp("ack_date", { withTimezone: true }),
    signedQr: text("signed_qr"),
    errorMessage: text("error_message"),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("credit_note_einvoices_note_uq").on(t.creditNoteId)],
);

export const platformDeliveryInvoiceCounters = pgTable("platform_delivery_invoice_counters", {
  financialYear: text("financial_year").primaryKey(),
  lastNumber: integer("last_number").notNull(),
});

export const financialPartyEnum = pgEnum("financial_party", ["SHOP", "RIDER", "PLATFORM"]);

export const adjustmentTypeEnum = pgEnum("financial_adjustment_type", [
  /** Refund to the customer after delivery; the shop bears its share. */
  "REFUND_SHOP",
  /** Refund to the customer after delivery; the platform bears it. */
  "REFUND_PLATFORM",
  /** Correction to what a shop is owed. */
  "SHOP_ADJUSTMENT",
  /** Correction to what a rider is owed (e.g. wrong earning). */
  "RIDER_ADJUSTMENT",
  /** Delivery-related correction to a rider (extra distance, waiting time). */
  "DELIVERY_ADJUSTMENT",
  /** Platform-only correction (write-off, goodwill credit). */
  "MARKETPLACE_ADJUSTMENT",
  /** COD cash the rider/shop collected for the platform (−, recovered in the next batch). */
  "COD_CASH_COLLECTED",
  /** That cash handed over to the platform (+, cancels the collection). */
  "COD_CASH_DEPOSITED",
]);

export const adjustmentStatusEnum = pgEnum("financial_adjustment_status", [
  /** Waiting for the next settlement/payout batch. */
  "PENDING",
  /** Included in a batch. */
  "SETTLED",
  /** Platform-only; nothing to pay out. */
  "RECORDED",
]);

export const financialAdjustments = pgTable(
  "financial_adjustments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    type: adjustmentTypeEnum("type").notNull(),
    party: financialPartyEnum("party").notNull(),
    status: adjustmentStatusEnum("status").notNull().default("PENDING"),
    shopId: uuid("shop_id").references(() => shops.id, { onDelete: "restrict" }),
    deliveryPartnerId: uuid("delivery_partner_id").references(() => deliveryPartners.id, {
      onDelete: "restrict",
    }),
    orderId: uuid("order_id").references(() => orders.id, { onDelete: "restrict" }),
    /** The wallet ledger row of a customer refund (the refund's payment reference). */
    walletTransactionId: uuid("wallet_transaction_id"),
    /** Effect on the party: + owed to it, − recovered from it. */
    amountPaise: bigint("amount_paise", { mode: "number" }).notNull(),
    /** What the customer got back (refunds), for reporting and reconciliation. */
    customerRefundPaise: bigint("customer_refund_paise", { mode: "number" }).notNull().default(0),
    reason: text("reason").notNull(),
    settlementId: uuid("settlement_id").references(() => shopSettlements.id),
    payoutId: uuid("payout_id").references(() => riderPayouts.id),
    idempotencyKey: text("idempotency_key").notNull(),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("financial_adjustments_idempotency_unique").on(t.idempotencyKey),
    index("financial_adjustments_shop_idx").on(t.shopId),
    index("financial_adjustments_partner_idx").on(t.deliveryPartnerId),
    index("financial_adjustments_order_idx").on(t.orderId),
    check(
      "financial_adjustments_party_target",
      sql`(${t.party} = 'SHOP' AND ${t.shopId} IS NOT NULL)
          OR (${t.party} = 'RIDER' AND ${t.deliveryPartnerId} IS NOT NULL)
          OR ${t.party} = 'PLATFORM'`,
    ),
  ],
);

export const ledgerEntryTypeEnum = pgEnum("ledger_entry_type", [
  "GOODS_SALE",
  "COMMISSION",
  "DELIVERY_FEE",
  "PROMOTIONAL_DISCOUNT",
  "RIDER_EARNING",
  "REFUND",
  "ADJUSTMENT",
  "SHOP_SETTLEMENT",
  "RIDER_PAYOUT",
  "REVERSAL",
  /** Cash on delivery collected / deposited (GS-030). */
  "COD_CASH",
]);

export const ledgerDirectionEnum = pgEnum("ledger_direction", ["CREDIT", "DEBIT"]);

/**
 * Append-only marketplace journal (Part I). CREDIT = the entity is owed /
 * earns; DEBIT = it pays / is paid out. One business event posts one or more
 * entries under the same idempotency prefix. Customer money stays in the
 * wallet ledger — referenced here, never duplicated.
 */
export const financeLedgerEntries = pgTable(
  "finance_ledger_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orderId: uuid("order_id").references(() => orders.id, { onDelete: "restrict" }),
    entityType: financialPartyEnum("entity_type").notNull(),
    /** Shop id, delivery partner id, or null for the platform. */
    entityId: uuid("entity_id"),
    entryType: ledgerEntryTypeEnum("entry_type").notNull(),
    direction: ledgerDirectionEnum("direction").notNull(),
    amountPaise: bigint("amount_paise", { mode: "number" }).notNull(),
    currency: text("currency").notNull().default("INR"),
    /** The record this entry came from: order_financials, adjustment, settlement, payout, earning. */
    sourceType: text("source_type").notNull(),
    sourceId: text("source_id").notNull(),
    /** Payment/bank reference where one exists. */
    reference: text("reference"),
    status: text("status").notNull().default("POSTED"),
    idempotencyKey: text("idempotency_key").notNull(),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("finance_ledger_idempotency_unique").on(t.idempotencyKey),
    index("finance_ledger_order_idx").on(t.orderId),
    index("finance_ledger_entity_idx").on(t.entityType, t.entityId),
    index("finance_ledger_created_idx").on(t.createdAt),
    check("finance_ledger_amount_positive", sql`${t.amountPaise} > 0`),
  ],
);

export const reconciliationEntityEnum = pgEnum("reconciliation_entity", [
  "PAYMENT",
  "ORDER",
  "SHOP",
  "RIDER",
  "SETTLEMENT",
  "PAYOUT",
]);

export const reconciliationStatusEnum = pgEnum("reconciliation_status", [
  "UNMATCHED",
  "MATCHED",
  "PARTIAL",
  "EXCEPTION",
  "RECONCILED",
]);

/** Latest reconciliation result per entity (Part H); RECONCILED once a person resolves it. */
export const reconciliationRecords = pgTable(
  "reconciliation_records",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    entityType: reconciliationEntityEnum("entity_type").notNull(),
    entityId: text("entity_id").notNull(),
    /** Human reference: order number, gateway order id, settlement id. */
    reference: text("reference").notNull(),
    checkType: text("check_type").notNull(),
    expectedPaise: bigint("expected_paise", { mode: "number" }),
    actualPaise: bigint("actual_paise", { mode: "number" }),
    status: reconciliationStatusEnum("status").notNull(),
    detail: text("detail"),
    lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }).notNull().defaultNow(),
    resolvedBy: uuid("resolved_by").references(() => users.id),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    resolutionNote: text("resolution_note"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("reconciliation_entity_check_unique").on(t.entityType, t.entityId, t.checkType),
    index("reconciliation_status_idx").on(t.status),
  ],
);

/* ------------------------------------------------------- shop wallet
 * A shop's prepaid wallet (rule shopWallet). The platform's commission and
 * delivery charge are debited from it when an order is delivered; the owner
 * tops it up through the payment gateway. Same discipline as the customer
 * wallet, enforced by the database as well (migration 0059):
 *  - the balance moves only by inserting a shop_wallet_transactions row — a
 *    trigger checks the row against the locked wallet and applies it, and any
 *    other UPDATE of balance_paise is refused;
 *  - ledger rows are immutable (UPDATE / DELETE refused);
 *  - one COMMISSION and one DELIVERY_CHARGE per order, ever (unique index).
 * The balance may go below zero: a delivered order is always charged, and the
 * shop then cannot accept new orders until it recharges (rule minBalancePaise).
 */
export const shopWalletEntryTypeEnum = pgEnum("shop_wallet_entry_type", [
  "TOP_UP",
  "COMMISSION",
  "DELIVERY_CHARGE",
  "MANUAL_CREDIT",
  "MANUAL_DEBIT",
  /** Commission on refunded goods, returned when the shop bears a refund after delivery. */
  "COMMISSION_REFUND",
]);

export const shopWallets = pgTable(
  "shop_wallets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "restrict" }),
    /** Maintained by the ledger trigger only. */
    balancePaise: bigint("balance_paise", { mode: "number" }).notNull().default(0),
    /**
     * 0137: the part of the balance that is promotional credit (shop-refers-shop
     * reward). Spent first on commission and delivery charges; never refunded
     * to a bank or used for anything else. Moved by applyShopWalletEntry.
     */
    promoBalancePaise: bigint("promo_balance_paise", { mode: "number" }).notNull().default(0),
    currency: text("currency").notNull().default("INR"),
    /** Set when the low-balance alert is sent; cleared when the balance is back above the threshold. */
    lowBalanceNotifiedAt: timestamp("low_balance_notified_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("shop_wallets_shop_unique").on(t.shopId), check("shop_wallets_promo", sql`${t.promoBalancePaise} >= 0`)],
);

/** Immutable ledger of a shop wallet. Each row carries the balance before and after it. */
export const shopWalletTransactions = pgTable(
  "shop_wallet_transactions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Insertion order — several rows written in one transaction share a created_at. */
    seq: bigint("seq", { mode: "number" }).generatedAlwaysAsIdentity(),
    walletId: uuid("wallet_id")
      .notNull()
      .references(() => shopWallets.id, { onDelete: "restrict" }),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "restrict" }),
    type: shopWalletEntryTypeEnum("type").notNull(),
    direction: ledgerDirectionEnum("direction").notNull(),
    /** Always positive; `direction` says which way it moved. */
    amountPaise: bigint("amount_paise", { mode: "number" }).notNull(),
    balanceBeforePaise: bigint("balance_before_paise", { mode: "number" }).notNull(),
    balanceAfterPaise: bigint("balance_after_paise", { mode: "number" }).notNull(),
    orderId: uuid("order_id").references(() => orders.id, { onDelete: "restrict" }),
    paymentId: uuid("payment_id").references(() => payments.id, { onDelete: "restrict" }),
    reason: text("reason").notNull(),
    /** UNIQUE: a retried operation finds its row instead of moving money twice. */
    idempotencyKey: text("idempotency_key").notNull(),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("shop_wallet_txn_idempotency_unique").on(t.idempotencyKey),
    // The double-charge guard: an order is charged commission and delivery once.
    uniqueIndex("shop_wallet_txn_order_charge_unique")
      .on(t.orderId, t.type)
      .where(sql`${t.orderId} IS NOT NULL AND ${t.type} IN ('COMMISSION', 'DELIVERY_CHARGE')`),
    index("shop_wallet_txn_shop_idx").on(t.shopId, t.seq),
    index("shop_wallet_txn_order_idx").on(t.orderId),
    check("shop_wallet_txn_amount_positive", sql`${t.amountPaise} > 0`),
    check(
      "shop_wallet_txn_arithmetic",
      sql`${t.balanceAfterPaise} = ${t.balanceBeforePaise} + CASE WHEN ${t.direction} = 'CREDIT' THEN ${t.amountPaise} ELSE -${t.amountPaise} END`,
    ),
    check(
      "shop_wallet_txn_direction_matches_type",
      // Compared as text: 0060 adds COMMISSION_REFUND in the same transaction.
      sql`(${t.type}::text IN ('TOP_UP', 'MANUAL_CREDIT', 'COMMISSION_REFUND')) = (${t.direction} = 'CREDIT')`,
    ),
    check(
      "shop_wallet_txn_order_charge_has_order",
      sql`${t.type} NOT IN ('COMMISSION', 'DELIVERY_CHARGE') OR ${t.orderId} IS NOT NULL`,
    ),
  ],
);

/* ============================================================ Phase 3 */
/* Multi-role accounts (GS-003), rider online sessions (KPI-013), customer
 * segments and shop campaigns (GS-052/053, WF-009, KPI-015), fraud / risk
 * rules (GS-068). */

export const roleGrantStatusEnum = pgEnum("role_grant_status", ["ACTIVE", "REVOKED"]);

/**
 * Roles a user holds (GS-003). `users.role` is the ACTIVE role — the one the
 * session and every permission check use; a user switches between the roles
 * granted here. CUSTOMER is implicit for everyone. Business approval stays
 * with each role's own flow (shop approval, rider KYC, society verification).
 */
export const userRoleGrants = pgTable(
  "user_role_grants",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: userRoleEnum("role").notNull(),
    status: roleGrantStatusEnum("status").notNull().default("ACTIVE"),
    /** SHOP_REGISTRATION, DELIVERY_PARTNER_APPLICATION, SOCIETY, ADMIN, BOOTSTRAP, BACKFILL. */
    source: text("source").notNull(),
    grantedBy: uuid("granted_by").references(() => users.id),
    grantedAt: timestamp("granted_at", { withTimezone: true }).notNull().defaultNow(),
    revokedBy: uuid("revoked_by").references(() => users.id),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("user_role_grants_user_role_unique").on(t.userId, t.role),
    index("user_role_grants_user_idx").on(t.userId),
  ],
);

/** One row per online stretch of a rider (KPI-013 utilisation). */
export const deliveryPartnerSessions = pgTable(
  "delivery_partner_sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    deliveryPartnerId: uuid("delivery_partner_id")
      .notNull()
      .references(() => deliveryPartners.id, { onDelete: "cascade" }),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    /** Null while online. */
    endedAt: timestamp("ended_at", { withTimezone: true }),
  },
  (t) => [
    index("delivery_partner_sessions_partner_idx").on(t.deliveryPartnerId),
    index("delivery_partner_sessions_started_idx").on(t.startedAt),
  ],
);

/**
 * Rules of a customer segment (GS-052). Every rule is optional; all given
 * rules must hold. Marketing consent is always required and is not a rule.
 */
export interface SegmentRules {
  /** Delivery PIN codes of the customer's orders with the shop. */
  pincodes?: string[];
  /** Societies of those orders. */
  societyIds?: string[];
  /** At least this many delivered orders with the shop. */
  minOrders?: number;
  /** Ordered from the shop within the last N days. */
  orderedWithinDays?: number;
  /** Has NOT ordered from the shop in the last N days (lapsed customers). */
  lapsedForDays?: number;
  /** Spent at least this much with the shop (delivered orders). */
  minSpendPaise?: number;
}

export const customerSegments = pgTable(
  "customer_segments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    rules: jsonb("rules").$type<SegmentRules>().notNull(),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [index("customer_segments_shop_idx").on(t.shopId)],
);

export const campaignStatusEnum = pgEnum("campaign_status", [
  "DRAFT",
  "SUBMITTED",
  "APPROVED",
  "REJECTED",
  "SENT",
  "CANCELLED",
]);

/**
 * A shop's promotional message to one of its segments (GS-053, WF-009):
 * DRAFT → SUBMITTED → APPROVED (operations) → SENT, or REJECTED / CANCELLED.
 * `maxRecipients` is the campaign's budget; frequency caps protect customers.
 */
export const marketingCampaigns = pgTable(
  "marketing_campaigns",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "cascade" }),
    segmentId: uuid("segment_id")
      .notNull()
      .references(() => customerSegments.id, { onDelete: "restrict" }),
    title: text("title").notNull(),
    message: text("message").notNull(),
    /** Optional offer line shown with the message (e.g. "10% off vegetables this week"). */
    offerText: text("offer_text"),
    maxRecipients: integer("max_recipients").notNull(),
    /** Days after sending during which a recipient's order counts as a conversion. */
    attributionDays: integer("attribution_days").notNull().default(7),
    status: campaignStatusEnum("status").notNull().default("DRAFT"),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    decidedBy: uuid("decided_by").references(() => users.id),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    rejectionReason: text("rejection_reason"),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    sentCount: integer("sent_count").notNull().default(0),
    /** Matched but skipped by the frequency caps or the budget. */
    suppressedCount: integer("suppressed_count").notNull().default(0),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("marketing_campaigns_shop_idx").on(t.shopId),
    index("marketing_campaigns_status_idx").on(t.status),
    check("marketing_campaigns_max_recipients", sql`${t.maxRecipients} BETWEEN 1 AND 5000`),
    check("marketing_campaigns_attribution_days", sql`${t.attributionDays} BETWEEN 1 AND 30`),
  ],
);

export const campaignRecipients = pgTable(
  "campaign_recipients",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => marketingCampaigns.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** The in-app notification's dedupe key — its read_at is the "opened" signal. */
    notificationKey: text("notification_key").notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("campaign_recipients_unique").on(t.campaignId, t.userId),
    index("campaign_recipients_user_idx").on(t.userId, t.sentAt),
  ],
);

export const riskSubjectEnum = pgEnum("risk_subject", ["USER", "SHOP", "DELIVERY_PARTNER"]);
export const riskSeverityEnum = pgEnum("risk_severity", ["LOW", "MEDIUM", "HIGH"]);
export const riskFlagStatusEnum = pgEnum("risk_flag_status", ["OPEN", "DISMISSED", "ACTIONED"]);

/**
 * A fraud / risk rule hit awaiting review (GS-068). One OPEN flag per
 * subject and rule; a re-detection updates it. An OPEN HIGH flag on a
 * customer blocks cash on delivery.
 */
export const riskFlags = pgTable(
  "risk_flags",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    subjectType: riskSubjectEnum("subject_type").notNull(),
    subjectId: uuid("subject_id").notNull(),
    ruleCode: text("rule_code").notNull(),
    severity: riskSeverityEnum("severity").notNull(),
    status: riskFlagStatusEnum("status").notNull().default("OPEN"),
    summary: text("summary").notNull(),
    details: jsonb("details").$type<Record<string, unknown>>(),
    occurrences: integer("occurrences").notNull().default(1),
    firstDetectedAt: timestamp("first_detected_at", { withTimezone: true }).notNull().defaultNow(),
    lastDetectedAt: timestamp("last_detected_at", { withTimezone: true }).notNull().defaultNow(),
    reviewedBy: uuid("reviewed_by").references(() => users.id),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    reviewNote: text("review_note"),
  },
  (t) => [
    uniqueIndex("risk_flags_open_unique")
      .on(t.subjectType, t.subjectId, t.ruleCode)
      .where(sql`${t.status} = 'OPEN'`),
    index("risk_flags_status_idx").on(t.status, t.severity),
    index("risk_flags_subject_idx").on(t.subjectType, t.subjectId),
  ],
);

export type User = typeof users.$inferSelect;
export type Shop = typeof shops.$inferSelect;
export type SellerVerification = typeof sellerVerifications.$inferSelect;
export type StatusChange = typeof statusChanges.$inferSelect;
export type DeliveryPartnerChangeRequest = typeof deliveryPartnerChangeRequests.$inferSelect;
export type SellerVerificationEvent = typeof sellerVerificationEvents.$inferSelect;
export type SellerVerificationFile = typeof sellerVerificationFiles.$inferSelect;
export type GstStatus = (typeof gstStatusEnum.enumValues)[number];
export type PanStatus = (typeof panStatusEnum.enumValues)[number];
export type IdentityVerificationSource = (typeof identityVerificationSourceEnum.enumValues)[number];
export type ProductCategory = typeof productCategories.$inferSelect;
export type ShopProductCategory = typeof shopProductCategories.$inferSelect;
export type Product = typeof products.$inferSelect;
export type Brand = typeof brands.$inferSelect;
export type ProductSubcategory = typeof productSubcategories.$inferSelect;
export type ProductMrpHistoryRow = typeof productMrpHistory.$inferSelect;
export type ProductImage = typeof productImages.$inferSelect;
export type StockAlert = typeof stockAlerts.$inferSelect;
export type ProductKind = (typeof productKindEnum.enumValues)[number];
export type MrpSource = (typeof mrpSourceEnum.enumValues)[number];
export type MrpVerificationStatus = (typeof mrpVerificationStatusEnum.enumValues)[number];
export type StockAlertType = (typeof stockAlertTypeEnum.enumValues)[number];
export type StockAlertStatus = (typeof stockAlertStatusEnum.enumValues)[number];
export type ShopProduct = typeof shopProducts.$inferSelect;
export type Order = typeof orders.$inferSelect;
export type OrderItem = typeof orderItems.$inferSelect;
export type Wallet = typeof wallets.$inferSelect;
export type WalletTransaction = typeof walletTransactions.$inferSelect;
export type Voucher = typeof vouchers.$inferSelect;
export type VoucherRedemption = typeof voucherRedemptions.$inferSelect;
export type VoucherUpload = typeof voucherUploads.$inferSelect;
export type VoucherUploadItem = typeof voucherUploadItems.$inferSelect;
export type VoucherStatus = (typeof voucherStatusEnum.enumValues)[number];
export type VoucherApplyMode = (typeof voucherApplyModeEnum.enumValues)[number];
export type VoucherRedemptionStatus =
  (typeof voucherRedemptionStatusEnum.enumValues)[number];
export type Grievance = typeof grievances.$inferSelect;
export type GrievanceStatus = (typeof grievanceStatusEnum.enumValues)[number];
export type GrievanceCategory = (typeof grievanceCategoryEnum.enumValues)[number];
export type UserConsent = typeof userConsents.$inferSelect;
export type ConsentType = (typeof consentTypeEnum.enumValues)[number];
export type Subscription = typeof subscriptions.$inferSelect;
export type SubscriptionDailyOverride =
  typeof subscriptionDailyOverrides.$inferSelect;
export type SubscriptionOrder = typeof subscriptionOrders.$inferSelect;
export type SubscriptionDelivery = typeof subscriptionDeliveries.$inferSelect;
export type PeriodicalTitle = typeof periodicalTitles.$inferSelect;
export type SubscriptionPlan = typeof subscriptionPlans.$inferSelect;
export type Payment = typeof payments.$inferSelect;
export type Address = typeof addresses.$inferSelect;
export type DeliveryPartner = typeof deliveryPartners.$inferSelect;
export type DeliveryPartnerStatus = (typeof deliveryPartnerStatusEnum.enumValues)[number];
export type DeliveryOrder = typeof deliveryOrders.$inferSelect;
export type DeliveryOrderStatus = (typeof deliveryOrderStatusEnum.enumValues)[number];
export type DeliveryWindow = (typeof deliveryWindowEnum.enumValues)[number];
export type DeliveryEarningsConfig = typeof deliveryEarningsConfig.$inferSelect;
export type DeliveryPartnerEarning = typeof deliveryPartnerEarnings.$inferSelect;
export type MapsApiCallLog = typeof mapsApiCallLog.$inferSelect;
export type Notification = typeof notifications.$inferSelect;
export type RegistrationFee = typeof registrationFees.$inferSelect;
export type ReferralCode = typeof referralCodes.$inferSelect;
export type ShopPayment = typeof shopPayments.$inferSelect;
export type ExcelUpload = typeof excelUploads.$inferSelect;
export type ExcelUploadItem = typeof excelUploadItems.$inferSelect;
/* =========================================== Module 2: accounting integration
 * One integration layer, one adapter per accounting / inventory software
 * (docs/three-modules-2026-10/MODULE2_ACCOUNTING_INTEGRATION.md). A shop has at
 * most one live connection. Credentials are stored encrypted (AES-256-GCM,
 * INTEGRATION_ENCRYPTION_KEY) and never returned by the API.
 */
export const INTEGRATION_PROVIDERS = ["TALLY", "ODOO", "ZOHO_BOOKS", "MYBILLBOOK", "VYAPAR", "BUSY", "MARG", "SHOPER", "EVITAL", "PETPOOJA", "GENERIC_FILE"] as const;
export type IntegrationProvider = (typeof INTEGRATION_PROVIDERS)[number];

export const shopIntegrations = pgTable(
  "shop_integrations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "cascade" }),
    provider: text("provider", { enum: INTEGRATION_PROVIDERS }).notNull(),
    status: text("status", { enum: ["ACTIVE", "PAUSED", "ERROR", "DISCONNECTED"] }).notNull().default("ACTIVE"),
    /** Non-secret settings: URLs, company/organisation, ledger names, what to sync. */
    config: jsonb("config").$type<Record<string, unknown>>().notNull().default({}),
    /** AES-256-GCM ciphertext of the secret settings (API key, OAuth tokens). */
    credentialsEncrypted: text("credentials_encrypted"),
    keyVersion: integer("key_version"),
    /** sha256 of the secret a software's webhook must present (Odoo/Zoho change notices). */
    webhookSecretHash: text("webhook_secret_hash"),
    lastPullAt: timestamp("last_pull_at", { withTimezone: true }),
    lastPushAt: timestamp("last_push_at", { withTimezone: true }),
    lastErrorCode: text("last_error_code"),
    lastErrorAt: timestamp("last_error_at", { withTimezone: true }),
    /** Last time the Tally connector called in. */
    connectorSeenAt: timestamp("connector_seen_at", { withTimezone: true }),
    connectedBy: uuid("connected_by").references(() => users.id, { onDelete: "set null" }),
    connectedAt: timestamp("connected_at", { withTimezone: true }).notNull().defaultNow(),
    disconnectedAt: timestamp("disconnected_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("shop_integrations_one_live").on(t.shopId).where(sql`${t.status} <> 'DISCONNECTED'`),
    index("shop_integrations_shop_idx").on(t.shopId),
  ],
);

/** Tokens the Tally connector signs in with: shown once, stored as a hash, revocable. */
export const integrationConnectorTokens = pgTable(
  "integration_connector_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    integrationId: uuid("integration_id")
      .notNull()
      .references(() => shopIntegrations.id, { onDelete: "cascade" }),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    /** First characters, to tell tokens apart on screen. */
    prefix: text("prefix").notNull(),
    label: text("label"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    lastUsedIp: text("last_used_ip"),
    lastConnectorVersion: text("last_connector_version"),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("integration_connector_tokens_hash_unique").on(t.tokenHash), index("integration_connector_tokens_integration_idx").on(t.integrationId)],
);

/** A shop-software item and the GoKesari product it is matched to (the mapping screen). */
export const integrationItemLinks = pgTable(
  "integration_item_links",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    integrationId: uuid("integration_id")
      .notNull()
      .references(() => shopIntegrations.id, { onDelete: "cascade" }),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "cascade" }),
    externalId: text("external_id").notNull(),
    externalName: text("external_name").notNull(),
    externalSku: text("external_sku"),
    externalBarcode: text("external_barcode"),
    externalUnit: text("external_unit"),
    productId: uuid("product_id").references(() => products.id, { onDelete: "set null" }),
    shopProductId: uuid("shop_product_id").references(() => shopProducts.id, { onDelete: "set null" }),
    matchMethod: text("match_method", { enum: ["BARCODE", "SKU", "NAME", "MANUAL"] }),
    matchStatus: text("match_status", { enum: ["MATCHED", "SUGGESTED", "UNMATCHED", "IGNORED"] }).notNull().default("UNMATCHED"),
    /** Name-match candidates for the mapping screen: [{ productId, name, score }]. */
    suggestions: jsonb("suggestions").$type<{ productId: string; name: string; score: number }[]>().notNull().default([]),
    /** The item as the software last sent it (canonical form). */
    lastSeen: jsonb("last_seen").$type<Record<string, unknown>>().notNull().default({}),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
    lastAppliedAt: timestamp("last_applied_at", { withTimezone: true }),
    /** Why the last values were not applied (e.g. price above MRP), for the error screen. */
    lastIssue: text("last_issue"),
    /** 0238: a tip for the owner that is not a problem (e.g. "one price only: set your selling price below MRP"). */
    lastNote: text("last_note"),
    confirmedBy: uuid("confirmed_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("integration_item_links_external_unique").on(t.integrationId, t.externalId),
    index("integration_item_links_shop_status_idx").on(t.shopId, t.matchStatus),
    index("integration_item_links_shop_product_idx").on(t.shopProductId),
  ],
);

/**
 * The sync outbox: one row per thing to send to (or fetch from) a shop's
 * software. `idempotency_key` is unique, so enqueuing the same invoice twice is
 * a no-op; every push is also check-then-create in the target, so a retry after
 * a lost reply never makes a second document. Claimed with a lease.
 */
export const integrationJobs = pgTable(
  "integration_jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "cascade" }),
    integrationId: uuid("integration_id")
      .notNull()
      .references(() => shopIntegrations.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["PUSH_INVOICE", "PUSH_CREDIT_NOTE", "PULL_ITEMS", "TEST_CONNECTION"] }).notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    subjectType: text("subject_type"),
    subjectId: text("subject_id"),
    /** The canonical document or request. */
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
    /** Adapter progress between steps (e.g. Tally: checked → creating). */
    state: jsonb("state").$type<Record<string, unknown>>().notNull().default({}),
    status: text("status", { enum: ["PENDING", "CLAIMED", "SUCCEEDED", "FAILED", "DEAD", "CANCELLED"] })
      .notNull()
      .default("PENDING"),
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(8),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
    leaseUntil: timestamp("lease_until", { withTimezone: true }),
    /** "server", or the connector token id that holds it. */
    claimedBy: text("claimed_by"),
    /** The document's id/number in the shop's software once created or found. */
    externalRef: text("external_ref"),
    errorCode: text("error_code"),
    /** Plain-language reason for the shop owner. */
    errorMessage: text("error_message"),
    /** Technical detail for support. */
    errorDetail: text("error_detail"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("integration_jobs_idempotency_unique").on(t.idempotencyKey),
    index("integration_jobs_due_idx").on(t.status, t.nextAttemptAt),
    index("integration_jobs_integration_idx").on(t.integrationId, t.status),
    index("integration_jobs_shop_idx").on(t.shopId, t.createdAt),
  ],
);

/** Per-shop sync log: what happened, in words the shop owner can read. */
export const integrationSyncLog = pgTable(
  "integration_sync_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "cascade" }),
    integrationId: uuid("integration_id")
      .notNull()
      .references(() => shopIntegrations.id, { onDelete: "cascade" }),
    jobId: uuid("job_id").references(() => integrationJobs.id, { onDelete: "set null" }),
    level: text("level", { enum: ["INFO", "WARN", "ERROR"] }).notNull(),
    event: text("event").notNull(),
    message: text("message").notNull(),
    detail: jsonb("detail").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("integration_sync_log_shop_idx").on(t.shopId, t.createdAt)],
);

/** File adapters (myBillBook, Vyapar, generic): an uploaded item export and its column mapping. */
export const integrationImports = pgTable(
  "integration_imports",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "cascade" }),
    integrationId: uuid("integration_id")
      .notNull()
      .references(() => shopIntegrations.id, { onDelete: "cascade" }),
    uploadedBy: uuid("uploaded_by").references(() => users.id, { onDelete: "set null" }),
    fileName: text("file_name").notNull(),
    fileType: text("file_type", { enum: ["CSV", "XLSX"] }).notNull(),
    status: text("status", { enum: ["UPLOADED", "APPLIED", "CANCELLED"] }).notNull().default("UPLOADED"),
    headers: jsonb("headers").$type<string[]>().notNull().default([]),
    sampleRows: jsonb("sample_rows").$type<string[][]>().notNull().default([]),
    rowCount: integer("row_count").notNull().default(0),
    /** canonical field → column header */
    mapping: jsonb("mapping").$type<Record<string, string>>(),
    fileStorage: text("file_storage", { enum: ["DB", "DISK"] }),
    fileKey: text("file_key"),
    fileData: bytea("file_data"),
    summary: jsonb("summary").$type<Record<string, number>>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    appliedAt: timestamp("applied_at", { withTimezone: true }),
  },
  (t) => [index("integration_imports_shop_idx").on(t.shopId, t.createdAt)],
);

/** The column mapping a shop last used for a file layout, offered again next time. */
/*
 * Owner 01-Dec-2026: a shop's purchase prices (from its software) are shown to GoKesari support only
 * for a support ticket the shop owner approved (0243). Ends when the owner stops it, after 7 days,
 * or when the ticket is resolved / closed. shop_id: no foreign key (seller and customer tables).
 */
export const integrationCostAccess = pgTable(
  "integration_cost_access",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id").notNull(),
    ticketId: uuid("ticket_id")
      .notNull()
      .references(() => supportTickets.id, { onDelete: "cascade" }),
    approvedBy: uuid("approved_by").references(() => users.id, { onDelete: "set null" }),
    approvedAt: timestamp("approved_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("integration_cost_access_shop_ticket_unique").on(t.shopId, t.ticketId)],
);
export type IntegrationCostAccess = typeof integrationCostAccess.$inferSelect;

export const integrationColumnMappings = pgTable(
  "integration_column_mappings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "cascade" }),
    provider: text("provider", { enum: INTEGRATION_PROVIDERS }).notNull(),
    kind: text("kind", { enum: ["ITEMS"] }).notNull().default("ITEMS"),
    mapping: jsonb("mapping").$type<Record<string, string>>().notNull(),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("integration_column_mappings_unique").on(t.shopId, t.provider, t.kind)],
);

export type ShopIntegration = typeof shopIntegrations.$inferSelect;
export type IntegrationJob = typeof integrationJobs.$inferSelect;
export type IntegrationItemLink = typeof integrationItemLinks.$inferSelect;


/* ============================================== Module 3: shop self-registration
 * docs/three-modules-2026-10/MODULE3_SELF_REGISTRATION.md. A shop registers at
 * /shop/join with its name, an OTP-verified mobile and a referral code, picks a
 * fee tier and pays online. The payment webhook — never the browser — approves
 * it, in one transaction, after checking the signature and that the amount is
 * exactly the fee.
 */

/** The fee tiers an applicant chooses from (Basic … Industry). Amounts are set by an admin; a tier is offered only while active. */
export const registrationFeeTiers = pgTable(
  "registration_fee_tiers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    code: text("code").notNull(),
    label: text("label").notNull(),
    description: text("description"),
    amountPaise: bigint("amount_paise", { mode: "number" }).notNull().default(0),
    isActive: boolean("is_active").notNull().default(false),
    sortOrder: integer("sort_order").notNull().default(0),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("registration_fee_tiers_code_unique").on(t.code),
    check("registration_fee_tiers_amount", sql`${t.amountPaise} >= 0 AND (NOT ${t.isActive} OR ${t.amountPaise} > 0)`),
  ],
);

export const COMMISSION_TYPES = ["FLAT", "PERCENT"] as const;

/** Kinds of distributor, each with a default commission: FLAT in paise, PERCENT in basis points of the fee. */
export const distributorTypes = pgTable(
  "distributor_types",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    code: text("code").notNull(),
    name: text("name").notNull(),
    commissionType: text("commission_type", { enum: COMMISSION_TYPES }).notNull(),
    commissionValue: integer("commission_value").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("distributor_types_code_unique").on(t.code),
    check("distributor_types_commission", sql`${t.commissionValue} >= 0 AND (${t.commissionType} <> 'PERCENT' OR ${t.commissionValue} <= 10000)`),
  ],
);

/** A distributor; its own commission (both columns set) overrides its type's default. */
export const distributors = pgTable(
  "distributors",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    distributorTypeId: uuid("distributor_type_id")
      .notNull()
      .references(() => distributorTypes.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    phoneE164: text("phone_e164"),
    email: text("email"),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    district: text("district"),
    state: text("state"),
    status: text("status", { enum: ["ACTIVE", "INACTIVE"] }).notNull().default("ACTIVE"),
    commissionType: text("commission_type", { enum: COMMISSION_TYPES }),
    commissionValue: integer("commission_value"),
    note: text("note"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("distributors_type_idx").on(t.distributorTypeId),
    check("distributors_commission_pair", sql`(${t.commissionType} IS NULL) = (${t.commissionValue} IS NULL)`),
    check(
      "distributors_commission",
      sql`${t.commissionValue} IS NULL OR (${t.commissionValue} >= 0 AND (${t.commissionType} <> 'PERCENT' OR ${t.commissionValue} <= 10000))`,
    ),
  ],
);

/**
 * One self-registration. The private link /shop/join/{token} (token stored
 * hashed) shows its status and lets the applicant pay or pay again.
 * PENDING_PAYMENT holds a slot on the referral code's usage limit until
 * `hold_expires_at`; a valid payment approves it even after that.
 */
export const shopRegistrations = pgTable(
  "shop_registrations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tokenHash: text("token_hash").notNull(),
    status: text("status", { enum: ["PENDING_PAYMENT", "APPROVED", "EXPIRED", "CANCELLED"] }).notNull().default("PENDING_PAYMENT"),
    shopName: text("shop_name").notNull(),
    mobileE164: text("mobile_e164").notNull(),
    mobileVerifiedAt: timestamp("mobile_verified_at", { withTimezone: true }).notNull(),
    /** Null when the shop registered without a code while referral_required_shop was OPTIONAL (migration 0074). */
    referralCodeId: uuid("referral_code_id").references(() => referralCodes.id, { onDelete: "restrict" }),
    distributorId: uuid("distributor_id").references(() => distributors.id, { onDelete: "set null" }),
    feeTierId: uuid("fee_tier_id")
      .notNull()
      .references(() => registrationFeeTiers.id, { onDelete: "restrict" }),
    /** The fee as offered when the registration was made; the payment must equal it. */
    feePaise: bigint("fee_paise", { mode: "number" }).notNull(),
    holdExpiresAt: timestamp("hold_expires_at", { withTimezone: true }).notNull(),
    ownerUserId: uuid("owner_user_id").references(() => users.id, { onDelete: "set null" }),
    shopId: uuid("shop_id").references((): AnyPgColumn => shops.id, { onDelete: "set null" }),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    lastLinkSentAt: timestamp("last_link_sent_at", { withTimezone: true }),
    ipAddress: text("ip_address"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("shop_registrations_token_unique").on(t.tokenHash),
    uniqueIndex("shop_registrations_shop_unique").on(t.shopId),
    index("shop_registrations_code_status_idx").on(t.referralCodeId, t.status),
    index("shop_registrations_mobile_idx").on(t.mobileE164, t.createdAt),
    index("shop_registrations_status_idx").on(t.status, t.createdAt),
    check("shop_registrations_fee_positive", sql`${t.feePaise} > 0`),
  ],
);

/** Gateway orders for a registration's fee (separate from wallet payments). One row per attempt. */
export const registrationPayments = pgTable(
  "registration_payments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopRegistrationId: uuid("shop_registration_id")
      .notNull()
      .references(() => shopRegistrations.id, { onDelete: "cascade" }),
    gateway: text("gateway", { enum: ["CASHFREE", "MOCK"] }).notNull(),
    gatewayOrderId: text("gateway_order_id").notNull(),
    gatewayPaymentId: text("gateway_payment_id"),
    paymentSessionId: text("payment_session_id"),
    amountPaise: bigint("amount_paise", { mode: "number" }).notNull(),
    currency: text("currency").notNull().default("INR"),
    status: text("status", { enum: ["CREATED", "SUCCESS", "FAILED", "MISMATCH"] }).notNull().default("CREATED"),
    failureReason: text("failure_reason"),
    /** The verified webhook body that settled it (support evidence). */
    webhookPayload: jsonb("webhook_payload").$type<Record<string, unknown>>(),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("registration_payments_order_unique").on(t.gatewayOrderId),
    uniqueIndex("registration_payments_payment_unique").on(t.gatewayPaymentId),
    index("registration_payments_registration_idx").on(t.shopRegistrationId),
  ],
);

/** The distributor's commission on a self-registration: recorded (ACCRUED) at approval, once. Nothing is paid out by the system. */
export const referralCommissions = pgTable(
  "referral_commissions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopRegistrationId: uuid("shop_registration_id")
      .notNull()
      .references(() => shopRegistrations.id, { onDelete: "restrict" }),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "restrict" }),
    referralCodeId: uuid("referral_code_id")
      .notNull()
      .references(() => referralCodes.id, { onDelete: "restrict" }),
    distributorId: uuid("distributor_id").references(() => distributors.id, { onDelete: "set null" }),
    referrerUserId: uuid("referrer_user_id").references(() => users.id, { onDelete: "set null" }),
    basePaise: bigint("base_paise", { mode: "number" }).notNull(),
    commissionType: text("commission_type", { enum: COMMISSION_TYPES }).notNull(),
    commissionValue: integer("commission_value").notNull(),
    amountPaise: bigint("amount_paise", { mode: "number" }).notNull(),
    /** docs/tax-register (0188): TDS s.194H withheld when paid; netPaise is what is paid. */
    tdsPaise: bigint("tds_paise", { mode: "number" }).notNull().default(0),
    tdsRateBp: integer("tds_rate_bp"),
    netPaise: bigint("net_paise", { mode: "number" }),
    status: text("status", { enum: ["ACCRUED", "APPROVED", "PAID", "REVERSED"] }).notNull().default("ACCRUED"),
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("referral_commissions_registration_unique").on(t.shopRegistrationId),
    index("referral_commissions_distributor_idx").on(t.distributorId, t.createdAt),
    check("referral_commissions_amount", sql`${t.amountPaise} >= 0`),
  ],
);

/**
 * SMS / WhatsApp sent through the MOCK provider (test site, development):
 * what would have been sent, so testers can read OTPs and links at
 * /admin/test-messages. The mock is refused on the production site.
 */
export const outboundTestMessages = pgTable(
  "outbound_test_messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    channel: text("channel", { enum: ["SMS", "WHATSAPP"] }).notNull(),
    toAddress: text("to_address").notNull(),
    body: text("body").notNull(),
    purpose: text("purpose"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("outbound_test_messages_created_idx").on(t.createdAt), index("outbound_test_messages_to_idx").on(t.toAddress, t.createdAt)],
);

export type RegistrationFeeTier = typeof registrationFeeTiers.$inferSelect;
export type DistributorType = typeof distributorTypes.$inferSelect;
export type Distributor = typeof distributors.$inferSelect;
export type ShopRegistration = typeof shopRegistrations.$inferSelect;
export type RegistrationPayment = typeof registrationPayments.$inferSelect;
export type ReferralCommission = typeof referralCommissions.$inferSelect;

export type ShopStaff = typeof shopStaff.$inferSelect;
export type ShopMediaImport = typeof shopMediaImports.$inferSelect;
export type ShopMediaImportItem = typeof shopMediaImportItems.$inferSelect;
export type PriceUpdateBatch = typeof priceUpdateBatches.$inferSelect;
export type PriceUpdateRequest = typeof priceUpdateRequests.$inferSelect;
export type UserRole = (typeof userRoleEnum.enumValues)[number];
export type PriceRequestStatus =
  (typeof priceRequestStatusEnum.enumValues)[number];
export type PriceRequestSource =
  (typeof priceRequestSourceEnum.enumValues)[number];
export type FeePaymentStatus = (typeof feePaymentStatusEnum.enumValues)[number];
export type ShopPaymentType = (typeof shopPaymentTypeEnum.enumValues)[number];
export type ShopPaymentMethod =
  (typeof shopPaymentMethodEnum.enumValues)[number];
export type ExcelRowStatus = (typeof excelRowStatusEnum.enumValues)[number];
export type ExcelUploadType = (typeof excelUploadTypeEnum.enumValues)[number];
export type ReferralStatus = (typeof referralStatusEnum.enumValues)[number];
export type ProductApprovalStatus =
  (typeof productApprovalStatusEnum.enumValues)[number];
export type OrderStatus = (typeof orderStatusEnum.enumValues)[number];
export type OrderType = (typeof orderTypeEnum.enumValues)[number];
export type Society = typeof societies.$inferSelect;
export type SocietyMember = typeof societyMembers.$inferSelect;
export type SocietyMemberRole = (typeof societyMemberRoleEnum.enumValues)[number];
export type SocietyStatus = (typeof societyStatusEnum.enumValues)[number];
export type OrderRating = typeof orderRatings.$inferSelect;
export type RatingTarget = (typeof ratingTargetEnum.enumValues)[number];
export type SubscriptionEvent = typeof subscriptionEvents.$inferSelect;
export type CommissionScope = (typeof commissionScopeEnum.enumValues)[number];
export type PayoutStatus = (typeof payoutStatusEnum.enumValues)[number];
export type AdjustmentType = (typeof adjustmentTypeEnum.enumValues)[number];
export type FinancialParty = (typeof financialPartyEnum.enumValues)[number];
export type LedgerEntryType = (typeof ledgerEntryTypeEnum.enumValues)[number];
export type ReconciliationStatus = (typeof reconciliationStatusEnum.enumValues)[number];
export type ReconciliationEntity = (typeof reconciliationEntityEnum.enumValues)[number];
export type CommissionRate = typeof commissionRates.$inferSelect;
export type ShopSettlement = typeof shopSettlements.$inferSelect;
export type RiderPayout = typeof riderPayouts.$inferSelect;
export type OrderFinancial = typeof orderFinancials.$inferSelect;
export type ShopWallet = typeof shopWallets.$inferSelect;
export type ShopWalletTransaction = typeof shopWalletTransactions.$inferSelect;
export type ShopWalletEntryType = (typeof shopWalletEntryTypeEnum.enumValues)[number];
export type FinancialAdjustment = typeof financialAdjustments.$inferSelect;
export type FinanceLedgerEntry = typeof financeLedgerEntries.$inferSelect;
export type ReconciliationRecord = typeof reconciliationRecords.$inferSelect;
export type OrderItemFulfilment = (typeof orderItemFulfilmentEnum.enumValues)[number];
export type ShopStatus = (typeof shopStatusEnum.enumValues)[number];
export type Classification = (typeof classificationEnum.enumValues)[number];
export type PaymentMethod = (typeof paymentMethodEnum.enumValues)[number];
export type UserRoleGrant = typeof userRoleGrants.$inferSelect;
export type CustomerSegment = typeof customerSegments.$inferSelect;
export type MarketingCampaign = typeof marketingCampaigns.$inferSelect;
export type CampaignStatus = (typeof campaignStatusEnum.enumValues)[number];
export type RiskFlag = typeof riskFlags.$inferSelect;
export type RiskSeverity = (typeof riskSeverityEnum.enumValues)[number];
export type RiskSubject = (typeof riskSubjectEnum.enumValues)[number];
export type RiskFlagStatus = (typeof riskFlagStatusEnum.enumValues)[number];
export type RiderSearch = typeof riderSearches.$inferSelect;
export type DispatchAttempt = typeof dispatchAttempts.$inferSelect;
export type RiderEarningSlot = typeof riderEarningSlots.$inferSelect;
export type RiderIncentiveRule = typeof riderIncentiveRules.$inferSelect;
export type RiderIncentiveAward = typeof riderIncentiveAwards.$inferSelect;
export type RiderEarningsLedgerLine = typeof riderEarningsLedger.$inferSelect;
export type StoredImage = typeof storedImages.$inferSelect;
export type ReturnRequest = typeof returnRequests.$inferSelect;
export type ReturnItem = typeof returnItems.$inferSelect;
export type ReturnStatusHistoryRow = typeof returnStatusHistory.$inferSelect;
export type OrderDispute = typeof orderDisputes.$inferSelect;
export type DisputeEvent = typeof disputeEvents.$inferSelect;
export type DisputeComment = typeof disputeComments.$inferSelect;
export type DisputeAttachment = typeof disputeAttachments.$inferSelect;
export type DomainEvent = typeof domainEvents.$inferSelect;
export type ReturnPickup = typeof returnPickups.$inferSelect;
export type NotificationPreference = typeof notificationPreferences.$inferSelect;
export type NotificationDelivery = typeof notificationDeliveries.$inferSelect;
export type ShopSuspension = typeof shopSuspensions.$inferSelect;
export type ShopSuspensionOrder = typeof shopSuspensionOrders.$inferSelect;
export type ExternalPriceReference = typeof externalPriceReferences.$inferSelect;
export type ExternalPriceReferenceHistoryRow = typeof externalPriceReferenceHistory.$inferSelect;
export type MrpCorrection = typeof mrpCorrections.$inferSelect;
export type ShopCategory = typeof shopCategories.$inferSelect;
export type ShopTypeRow = typeof shopTypes.$inferSelect;
export type ShopCategoryMapping = typeof shopCategoryMapping.$inferSelect;

/* ------------------------------------------------ delivery slot capacity (F5)
 * Maximum orders per delivery slot, for one shop or one area (PIN code).
 * A shop row wins over its area's row, which wins over the platform default
 * (rule "deliverySlots"). A null limit means unlimited. */
export const deliverySlotCapacities = pgTable(
  "delivery_slot_capacities",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id").references(() => shops.id, { onDelete: "cascade" }),
    pincode: text("pincode"),
    /** Express (30 min) orders per hour. */
    expressPerHour: integer("express_per_hour"),
    /** Standard (60 min) orders per hour. */
    standardPerHour: integer("standard_per_hour"),
    /** Scheduled orders per day. */
    scheduledPerDay: integer("scheduled_per_day"),
    /** GS-027: scheduled orders per customer-chosen time slot (null = only the day limit). */
    scheduledPerSlot: integer("scheduled_per_slot"),
    updatedBy: uuid("updated_by").references(() => users.id),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("delivery_slot_capacities_shop_uq").on(t.shopId).where(sql`${t.shopId} IS NOT NULL`),
    uniqueIndex("delivery_slot_capacities_pincode_uq").on(t.pincode).where(sql`${t.pincode} IS NOT NULL`),
    check("delivery_slot_capacities_one_scope", sql`(${t.shopId} IS NULL) <> (${t.pincode} IS NULL)`),
  ],
);
export type DeliverySlotCapacity = typeof deliverySlotCapacities.$inferSelect;

/* ------------------------------------------------ parent orders (F6)
 * One customer-facing reference for a checkout that spans several shops. Each
 * shop's order (orders.order_group_id) is still its own sub-order, managed by
 * that shop exactly as before. One group per checkout request. */
export const orderGroups = pgTable(
  "order_groups",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** "GK-20261005-AB12CD" — distinct from the per-shop "DB-…" order numbers. */
    reference: text("reference").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** The checkout request id, so a retried checkout reuses its group. */
    requestId: text("request_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("order_groups_reference_uq").on(t.reference),
    uniqueIndex("order_groups_request_uq").on(t.userId, t.requestId),
  ],
);
export type OrderGroup = typeof orderGroups.$inferSelect;

/* ------------------------------------------------ order-level coupons (F7)
 * A code taking a flat amount or a percentage off the whole order's goods.
 * Platform-funded: the shop is paid on its full goods value. */
export const coupons = pgTable(
  "coupons",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Stored upper-case; matched case-insensitively. */
    code: text("code").notNull(),
    description: text("description"),
    discountType: text("discount_type", { enum: ["FLAT", "PERCENT"] }).notNull(),
    /** FLAT: paise off. */
    flatPaise: bigint("flat_paise", { mode: "number" }),
    /** PERCENT: whole percent off (1–100), optionally capped. */
    percent: integer("percent"),
    maxDiscountPaise: bigint("max_discount_paise", { mode: "number" }),
    minOrderPaise: bigint("min_order_paise", { mode: "number" }).notNull().default(0),
    startsAt: timestamp("starts_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    /** Total checkouts allowed (null = unlimited). */
    usageLimit: integer("usage_limit"),
    /** Checkouts allowed per customer (null = unlimited). */
    perCustomerLimit: integer("per_customer_limit").default(1),
    active: boolean("active").notNull().default(true),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("coupons_code_uq").on(t.code),
    check(
      "coupons_amount_valid",
      sql`(${t.discountType} = 'FLAT' AND ${t.flatPaise} > 0) OR (${t.discountType} = 'PERCENT' AND ${t.percent} BETWEEN 1 AND 100)`,
    ),
  ],
);
export type Coupon = typeof coupons.$inferSelect;

/** One row per order a coupon was applied to; a multi-shop checkout has one per sub-order, same request id. */
export const couponRedemptions = pgTable(
  "coupon_redemptions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    couponId: uuid("coupon_id")
      .notNull()
      .references(() => coupons.id, { onDelete: "restrict" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    /** The checkout request — one "use" of the coupon, however many shops. */
    requestId: text("request_id").notNull(),
    discountPaise: bigint("discount_paise", { mode: "number" }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("coupon_redemptions_order_uq").on(t.orderId),
    index("coupon_redemptions_coupon_user_idx").on(t.couponId, t.userId),
  ],
);

/* ------------------------------------------------ shop offers (F8)
 * A shop's own discount on one of its products or on a whole category,
 * between two dates. Shown on the shop page and applied to the unit price in
 * the cart and at checkout. Shop-funded: the order is priced at the offer
 * price. Loose goods with no price are never discounted. */
export const shopOffers = pgTable(
  "shop_offers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    targetType: text("target_type", { enum: ["PRODUCT", "CATEGORY"] }).notNull(),
    shopProductId: uuid("shop_product_id").references(() => shopProducts.id, { onDelete: "cascade" }),
    categoryId: uuid("category_id").references(() => productCategories.id, { onDelete: "cascade" }),
    discountType: text("discount_type", { enum: ["PERCENT", "FLAT"] }).notNull(),
    /** PERCENT: whole percent off the unit price (1–90). */
    percent: integer("percent"),
    /** FLAT: paise off each unit. */
    flatPaise: bigint("flat_paise", { mode: "number" }),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    active: boolean("active").notNull().default(true),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("shop_offers_shop_idx").on(t.shopId, t.endsAt),
    check(
      "shop_offers_target_valid",
      sql`(${t.targetType} = 'PRODUCT' AND ${t.shopProductId} IS NOT NULL) OR (${t.targetType} = 'CATEGORY' AND ${t.categoryId} IS NOT NULL)`,
    ),
    check(
      "shop_offers_amount_valid",
      sql`(${t.discountType} = 'PERCENT' AND ${t.percent} BETWEEN 1 AND 90) OR (${t.discountType} = 'FLAT' AND ${t.flatPaise} > 0)`,
    ),
    check("shop_offers_dates_valid", sql`${t.endsAt} > ${t.startsAt}`),
  ],
);
export type ShopOffer = typeof shopOffers.$inferSelect;

/* ------------------------------------------------ customer referrals (F11)
 * Every customer's own code / link. A friend who signs up with it and whose
 * first order is delivered earns both of them a promotional wallet credit.
 * (referral_codes above are admin-issued codes attributing shop sign-ups —
 * a different flow.) */
export const customerReferralCodes = pgTable(
  "customer_referral_codes",
  {
    userId: uuid("user_id")
      .primaryKey()
      .references(() => users.id, { onDelete: "cascade" }),
    code: text("code").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("customer_referral_codes_code_uq").on(t.code)],
);

export const customerReferrals = pgTable(
  "customer_referrals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    referrerUserId: uuid("referrer_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    refereeUserId: uuid("referee_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    code: text("code").notNull(),
    /**
     * PENDING until the friend's first delivered order; then REWARDED, or REJECTED with a reason.
     * REVERSED (D-25): a reward later found fraudulent, taken back from the wallets.
     */
    status: text("status", { enum: ["PENDING", "REWARDED", "REJECTED", "REVERSED"] }).notNull().default("PENDING"),
    rejectionReason: text("rejection_reason"),
    qualifyingOrderId: uuid("qualifying_order_id").references(() => orders.id, { onDelete: "set null" }),
    referrerRewardPaise: bigint("referrer_reward_paise", { mode: "number" }),
    refereeRewardPaise: bigint("referee_reward_paise", { mode: "number" }),
    /** The friend's mobile when rewarded — one reward per mobile number. */
    refereePhoneE164: text("referee_phone_e164"),
    rewardedAt: timestamp("rewarded_at", { withTimezone: true }),
    reversedAt: timestamp("reversed_at", { withTimezone: true }),
    reversedBy: uuid("reversed_by").references(() => users.id, { onDelete: "set null" }),
    reversalReason: text("reversal_reason"),
    /** What the reversal took back from each wallet; less than the reward when the credit was already spent. */
    referrerRecoveredPaise: bigint("referrer_recovered_paise", { mode: "number" }),
    refereeRecoveredPaise: bigint("referee_recovered_paise", { mode: "number" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // A customer can be referred once.
    uniqueIndex("customer_referrals_referee_uq").on(t.refereeUserId),
    index("customer_referrals_referrer_idx").on(t.referrerUserId),
    uniqueIndex("customer_referrals_rewarded_phone_uq")
      .on(t.refereePhoneE164)
      .where(sql`${t.status} IN ('REWARDED', 'REVERSED') AND ${t.refereePhoneE164} IS NOT NULL`),
    check("customer_referrals_not_self", sql`${t.referrerUserId} <> ${t.refereeUserId}`),
  ],
);
export type CustomerReferral = typeof customerReferrals.$inferSelect;

/* ===================================================================
 * Fulfilment options and scheduling (docs/four-features-2026-10, feature 1)
 * Additive: migration 0061, rollback scripts/rollback-0061.sql.
 * =================================================================== */

/**
 * A shop's own delivery people (name and mobile). They have no GoKesari
 * account: an order assigned to one of them gets a private delivery link the
 * shop shares with them (services/fulfilment-options.ts). Deactivated, never
 * deleted, so past orders keep their delivery person.
 */
export const shopDeliveryStaff = pgTable(
  "shop_delivery_staff",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** "+91XXXXXXXXXX". */
    phoneE164: text("phone_e164").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    deactivatedAt: timestamp("deactivated_at", { withTimezone: true }),
    /** docs/hdms-2026-11 (0189): on duty today; ID proof (last 4 digits only, image in stored_images). */
    isAvailable: boolean("is_available").notNull().default(true),
    vehicleType: text("vehicle_type"),
    idDocumentType: text("id_document_type"),
    idDocumentLast4: text("id_document_last4"),
    idDocumentImageId: uuid("id_document_image_id"),
    kycStatus: text("kyc_status").$type<"NOT_SUBMITTED" | "SUBMITTED" | "VERIFIED" | "REJECTED">().notNull().default("NOT_SUBMITTED"),
    /**
     * docs/shop-staff-duty-2026-11 (0237, rule shopStaffDuty): the staff member's own On duty switch.
     * Last phone location and its time (going on duty needs one; with the rule on, allocation counts
     * only staff whose location is fresh, and the cron takes stale staff off duty), when this duty
     * started, who changed it last, and the account that signed in with this mobile.
     */
    lastLatitude: doublePrecision("last_latitude"),
    lastLongitude: doublePrecision("last_longitude"),
    lastLocationAt: timestamp("last_location_at", { withTimezone: true }),
    onDutySince: timestamp("on_duty_since", { withTimezone: true }),
    dutyChangedBy: text("duty_changed_by").$type<"STAFF" | "OWNER" | "AUTO">(),
    linkedUserId: uuid("linked_user_id").references(() => users.id, { onDelete: "set null" }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("shop_delivery_staff_shop_phone_uq").on(t.shopId, t.phoneE164),
    index("shop_delivery_staff_shop_idx").on(t.shopId),
  ],
);
export type ShopDeliveryStaff = typeof shopDeliveryStaff.$inferSelect;

export const FULFILMENT_OPTIONS = ["PICKUP", "SHOP_DELIVERY", "GOKESARI_PARTNER"] as const;
export type FulfilmentOption = (typeof FULFILMENT_OPTIONS)[number];

/**
 * How a READY order reaches the customer, chosen by the shop when it marks the
 * order ready: customer pickup, the shop's own delivery person, or a GoKesari
 * delivery partner (the existing rider dispatch). One row per order, changed in
 * place until the order is collected / out for delivery; every change is a
 * domain event (domain_events) and an audit row.
 *
 * Codes: a pickup code is derived from `code_nonce` with the server secret
 * (HMAC), so it can be shown to the customer at any time without being stored;
 * an own-delivery code is stored only as a salted HMAC (`code_hash`), exactly
 * like a rider delivery code. The delivery link for the shop's own delivery
 * person is likewise derived from `staff_link_nonce` — never stored.
 */
export const orderFulfilmentArrangements = pgTable(
  "order_fulfilment_arrangements",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "cascade" }),
    option: text("option", { enum: FULFILMENT_OPTIONS }).notNull(),
    /** 0228 (docs/pico-xpress-2026-11): "PICO" when the GoKesari-partner delivery is booked with Pico Xpress (no GoKesari rider search). */
    externalPartner: text("external_partner").$type<"PICO">(),
    scheduledStart: timestamp("scheduled_start", { withTimezone: true }).notNull(),
    scheduledEnd: timestamp("scheduled_end", { withTimezone: true }).notNull(),
    staffId: uuid("staff_id").references(() => shopDeliveryStaff.id, { onDelete: "set null" }),
    staffLinkNonce: text("staff_link_nonce"),
    /** PICKUP: the code is HMAC(secret, id + nonce); a new nonce = a new code. */
    codeNonce: text("code_nonce"),
    /** SHOP_DELIVERY: salted HMAC of the delivery code sent when the order goes out. */
    codeHash: text("code_hash"),
    codeSentAt: timestamp("code_sent_at", { withTimezone: true }),
    codeResends: integer("code_resends").notNull().default(0),
    codeAttempts: integer("code_attempts").notNull().default(0),
    codeLockedAt: timestamp("code_locked_at", { withTimezone: true }),
    outForDeliveryAt: timestamp("out_for_delivery_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    completedVia: text("completed_via", { enum: ["PICKUP_CODE", "DELIVERY_CODE", "OPERATOR"] }),
    /**
     * PICKUP: the customer's delivery fee given back, once, when the shop chose
     * pickup (rule fulfilmentOptions.refundDeliveryFeeOnPickup). Migration 0065.
     */
    deliveryFeeRefundedPaise: bigint("delivery_fee_refunded_paise", { mode: "number" }),
    deliveryFeeRefundedAt: timestamp("delivery_fee_refunded_at", { withTimezone: true }),
    /** 1 when first set; +1 on every change (shown as "updated"). */
    version: integer("version").notNull().default(1),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("order_fulfilment_arrangements_order_uq").on(t.orderId),
    index("order_fulfilment_arrangements_shop_idx").on(t.shopId),
    index("order_fulfilment_arrangements_staff_idx").on(t.staffId),
    check("order_fulfilment_arrangements_window", sql`${t.scheduledEnd} > ${t.scheduledStart}`),
    check(
      "order_fulfilment_arrangements_staff",
      sql`${t.option} <> 'SHOP_DELIVERY' OR ${t.staffId} IS NOT NULL OR ${t.completedAt} IS NOT NULL`,
    ),
    check("order_fulfilment_arrangements_attempts", sql`${t.codeAttempts} >= 0 AND ${t.codeResends} >= 0`),
  ],
);
export type OrderFulfilmentArrangement = typeof orderFulfilmentArrangements.$inferSelect;

/* ===================================================================
 * Mandatory legal documents by shop category (docs/four-features-2026-10, feature 2)
 * Additive: migration 0062, rollback scripts/rollback-0062.sql.
 * =================================================================== */

export const LEGAL_DOC_TYPES = [
  "FSSAI",
  "DRUG_LICENCE",
  "MEDICAL_REGISTRATION",
  // Optional licences (migration 0112, docs/document-upload-2026-10 "More licences").
  "TRADE_LICENCE",
  "LEGAL_METROLOGY",
  "FIRE_NOC",
  "AGRI_INPUT_LICENCE",
  "OTHER_LICENCE",
] as const;
export type LegalDocType = (typeof LEGAL_DOC_TYPES)[number];
export const LEGAL_DOC_STATUSES = ["NOT_SUBMITTED", "SUBMITTED", "APPROVED", "REJECTED"] as const;
export type LegalDocStatus = (typeof LEGAL_DOC_STATUSES)[number];

/**
 * A licence a shop must hold for what it sells (services/legal-documents.ts):
 * FSSAI for food, a drug licence for a pharmacy, a medical registration for a
 * doctor / clinic. One row per shop and document, created when the requirement
 * is first seen. A shop that was already live then gets `grace_until` to
 * upload before it stops accepting orders; a new shop gets none (it cannot be
 * approved without the document). The number is stored encrypted, like a PAN.
 */
export const shopLegalDocuments = pgTable(
  "shop_legal_documents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "cascade" }),
    docType: text("doc_type", { enum: LEGAL_DOC_TYPES }).notNull(),
    status: text("status", { enum: LEGAL_DOC_STATUSES }).notNull().default("NOT_SUBMITTED"),
    numberEncrypted: text("number_encrypted"),
    numberLast4: text("number_last4"),
    /** MEDICAL_REGISTRATION: the council that issued it. The optional licences: the issuing authority, if given. */
    issuingCouncil: text("issuing_council"),
    /** OTHER_LICENCE: the licence's name as the owner typed it. */
    licenceName: text("licence_name"),
    /** '' for every type but OTHER_LICENCE, where it is the upper-cased name — one row per named licence. */
    licenceKey: text("licence_key").notNull().default(""),
    /** FSSAI and DRUG_LICENCE: the licence's expiry date. */
    expiryDate: date("expiry_date"),
    /** A shop already live when the requirement applied: may trade without it until then. */
    graceUntil: timestamp("grace_until", { withTimezone: true }),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    submittedBy: uuid("submitted_by").references(() => users.id, { onDelete: "set null" }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    reviewedBy: uuid("reviewed_by").references(() => users.id, { onDelete: "set null" }),
    rejectionReason: text("rejection_reason"),
    /** The expiry date the 30-days-ahead reminder was last sent for (one reminder per date). */
    expiryReminderSentFor: date("expiry_reminder_sent_for"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("shop_legal_documents_shop_type_key_uq").on(t.shopId, t.docType, t.licenceKey),
    index("shop_legal_documents_status_idx").on(t.status, t.submittedAt),
  ],
);
export type ShopLegalDocument = typeof shopLegalDocuments.$inferSelect;

/** The uploaded copy of a legal document; bytes encrypted by the app (as seller_verification_files). */
export const shopLegalDocumentFiles = pgTable(
  "shop_legal_document_files",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    documentId: uuid("document_id")
      .notNull()
      .references(() => shopLegalDocuments.id, { onDelete: "cascade" }),
    shopId: uuid("shop_id").notNull(),
    contentType: text("content_type", { enum: ["application/pdf", "image/jpeg", "image/png", "image/webp"] }).notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    sha256: text("sha256").notNull(),
    dataEncrypted: bytea("data_encrypted").notNull(),
    uploadedBy: uuid("uploaded_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("shop_legal_document_files_document_idx").on(t.documentId, t.createdAt),
    check("shop_legal_document_files_size", sql`${t.sizeBytes} > 0 AND ${t.sizeBytes} <= 5000000`),
  ],
);
export type ShopLegalDocumentFile = typeof shopLegalDocumentFiles.$inferSelect;

/* ===================================================================
 * Bank accounts and ₹1 verification (docs/four-features-2026-10, feature 3)
 * Additive: migration 0063, rollback scripts/rollback-0063.sql.
 * =================================================================== */

export const BANK_ACCOUNT_STATUSES = ["PENDING", "VERIFIED", "FAILED"] as const;
export type BankAccountStatus = (typeof BANK_ACCOUNT_STATUSES)[number];

/**
 * Where a customer's refunds or a shop's payouts go: a bank account (holder
 * name, account number, IFSC) or a UPI ID, verified with a ₹1 payment through
 * the payment gateway that is refunded straight away (services/bank-accounts.ts).
 * The account number and UPI ID are encrypted (PAN_ENCRYPTION_KEY); only the
 * last 4 digits / a masked UPI ID are kept in clear for display. Changing the
 * details creates a new row (the old one stops being current), so a change
 * always needs a fresh verification. No card number is ever stored: card
 * details stay inside the gateway's checkout.
 */
export const bankAccounts = pgTable(
  "bank_accounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** Set for a shop's payout account; null for a customer's refund account. */
    shopId: uuid("shop_id").references(() => shops.id, { onDelete: "cascade" }),
    holderType: text("holder_type", { enum: ["CUSTOMER", "SHOP"] }).notNull(),
    method: text("method", { enum: ["BANK_ACCOUNT", "UPI"] }).notNull(),
    accountHolderName: text("account_holder_name").notNull(),
    accountNumberEncrypted: text("account_number_encrypted"),
    accountNumberLast4: text("account_number_last4"),
    ifsc: text("ifsc"),
    upiIdEncrypted: text("upi_id_encrypted"),
    upiIdMasked: text("upi_id_masked"),
    status: text("status", { enum: BANK_ACCOUNT_STATUSES }).notNull().default("PENDING"),
    /** The name the verification matched (the gateway's payer name, or the declared name when the gateway gives none). */
    matchedAccountHolderName: text("matched_account_holder_name"),
    nameMatchScore: integer("name_match_score"),
    /** How the match was made: GATEWAY_NAME, GATEWAY_ACCOUNT, GATEWAY_UPI, PAYMENT_ONLY. */
    matchMethod: text("match_method"),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    /** UPI, DEBIT_CARD, CREDIT_CARD, NET_BANKING (how the ₹1 was paid). */
    verificationPaymentMethod: text("verification_payment_method"),
    /** The gateway's payment id for the ₹1 payment that decided the status. */
    gatewayReference: text("gateway_reference"),
    failureReason: text("failure_reason"),
    isCurrent: boolean("is_current").notNull().default(true),
    supersededAt: timestamp("superseded_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("bank_accounts_customer_current_uq").on(t.userId).where(sql`${t.shopId} IS NULL AND ${t.isCurrent}`),
    uniqueIndex("bank_accounts_shop_current_uq").on(t.shopId).where(sql`${t.shopId} IS NOT NULL AND ${t.isCurrent}`),
    index("bank_accounts_status_idx").on(t.status, t.updatedAt),
    check(
      "bank_accounts_details",
      sql`(${t.method} = 'BANK_ACCOUNT' AND ${t.accountNumberEncrypted} IS NOT NULL AND ${t.ifsc} IS NOT NULL) OR (${t.method} = 'UPI' AND ${t.upiIdEncrypted} IS NOT NULL)`,
    ),
  ],
);
export type BankAccount = typeof bankAccounts.$inferSelect;

/** One ₹1 verification payment for a bank account, and its automatic refund. */
export const bankVerificationAttempts = pgTable(
  "bank_verification_attempts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    bankAccountId: uuid("bank_account_id")
      .notNull()
      .references(() => bankAccounts.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    gateway: text("gateway", { enum: ["CASHFREE", "SIMULATOR"] }).notNull(),
    gatewayOrderId: text("gateway_order_id").notNull(),
    amountPaise: integer("amount_paise").notNull(),
    status: text("status", { enum: ["CREATED", "SUCCESS", "FAILED"] }).notNull().default("CREATED"),
    paymentMethod: text("payment_method"),
    gatewayPaymentId: text("gateway_payment_id"),
    /** What the gateway said about the payer, masked (name, UPI ID, account last 4, IFSC, card network and bank). */
    payerDetails: jsonb("payer_details").$type<Record<string, string | null>>(),
    failureReason: text("failure_reason"),
    refundStatus: text("refund_status", { enum: ["NOT_REQUIRED", "PENDING", "REFUNDED", "FAILED"] }).notNull().default("NOT_REQUIRED"),
    refundReference: text("refund_reference"),
    refundedAt: timestamp("refunded_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("bank_verification_attempts_order_uq").on(t.gatewayOrderId),
    uniqueIndex("bank_verification_attempts_payment_uq").on(t.gatewayPaymentId),
    index("bank_verification_attempts_account_idx").on(t.bankAccountId, t.createdAt),
    index("bank_verification_attempts_user_idx").on(t.userId, t.createdAt),
    check("bank_verification_attempts_amount", sql`${t.amountPaise} > 0 AND ${t.amountPaise} <= 1000`),
  ],
);
export type BankVerificationAttempt = typeof bankVerificationAttempts.$inferSelect;

/* ===================================================================
 * Shop referral-code requests (docs/four-features-2026-10, feature 4)
 * Additive: migration 0064, rollback scripts/rollback-0064.sql.
 * =================================================================== */

export const REFERRAL_REQUEST_STATUSES = ["NEW", "CODE_ISSUED", "REJECTED"] as const;
export type ReferralRequestStatus = (typeof REFERRAL_REQUEST_STATUSES)[number];

/**
 * "Request a referral code" from the shop registration form
 * (services/referral-requests.ts): who is asking, where (browser location
 * when the person allowed it — otherwise just the address they typed), and
 * what happened to the request. Emailed to the referrals team on arrival.
 */
export const referralCodeRequests = pgTable(
  "referral_code_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Signed-in requester, if any (the request also works signed out). */
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    mobileE164: text("mobile_e164").notNull(),
    /** A shop type key (lib/shop-types.ts). */
    shopType: text("shop_type").notNull(),
    area: text("area").notNull(),
    city: text("city").notNull(),
    pincode: text("pincode").notNull(),
    latitude: text("latitude"),
    longitude: text("longitude"),
    locationAccuracyM: integer("location_accuracy_m"),
    mapsUrl: text("maps_url"),
    locationStatus: text("location_status", { enum: ["SHARED", "NOT_SHARED"] }).notNull(),
    status: text("status", { enum: REFERRAL_REQUEST_STATUSES }).notNull().default("NEW"),
    issuedCodeId: uuid("issued_code_id").references(() => referralCodes.id, { onDelete: "set null" }),
    issuedCode: text("issued_code"),
    decisionNote: text("decision_note"),
    decidedBy: uuid("decided_by").references(() => users.id, { onDelete: "set null" }),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    emailStatus: text("email_status", { enum: ["SENT", "FAILED", "NOT_CONFIGURED"] }),
    emailError: text("email_error"),
    emailSentAt: timestamp("email_sent_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("referral_code_requests_mobile_idx").on(t.mobileE164, t.createdAt),
    index("referral_code_requests_status_idx").on(t.status, t.createdAt),
    check("referral_code_requests_pincode", sql`${t.pincode} ~ '^[1-9][0-9]{5}$'`),
  ],
);
export type ReferralCodeRequest = typeof referralCodeRequests.$inferSelect;

/* ===================================================================
 * Refunds to a customer's bank (docs/four-features-2026-10, decided by the
 * owner on 9 Oct 2026). Additive: migration 0066, rollback
 * scripts/rollback-0066.sql.
 * =================================================================== */

export const BANK_REFUND_STATUSES = ["REQUESTED", "PROCESSING", "PAID", "FAILED", "CANCELLED"] as const;
export type BankRefundStatus = (typeof BANK_REFUND_STATUSES)[number];

/**
 * A refund the customer asked to receive in their verified bank account
 * instead of keeping it in the wallet (services/bank-refunds.ts, rule
 * bankRefunds). One per refund credit: the amount leaves the wallet when it
 * is asked for (customer-funded money only, never promotional credit) and
 * goes back to the wallet if the transfer fails or is cancelled. Finance
 * sends it from the bank and records the bank's reference (UTR), as for
 * shop settlements. The account is a masked snapshot; the full number stays
 * encrypted in bank_accounts.
 */
export const bankRefundRequests = pgTable(
  "bank_refund_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** The wallet REFUND credit being sent to the bank. */
    refundTransactionId: uuid("refund_transaction_id")
      .notNull()
      .references(() => walletTransactions.id, { onDelete: "restrict" }),
    orderId: uuid("order_id").references(() => orders.id, { onDelete: "set null" }),
    bankAccountId: uuid("bank_account_id")
      .notNull()
      .references(() => bankAccounts.id, { onDelete: "restrict" }),
    amountPaise: bigint("amount_paise", { mode: "number" }).notNull(),
    status: text("status", { enum: BANK_REFUND_STATUSES }).notNull().default("REQUESTED"),
    /** "HDFC0000123 ••••6789" or "as•••••@okhdfc", as the customer saw it. */
    accountLabel: text("account_label").notNull(),
    accountHolderName: text("account_holder_name").notNull(),
    /** The wallet debit taken when it was asked for, and the credit when it came back. */
    debitTransactionId: uuid("debit_transaction_id").references(() => walletTransactions.id, { onDelete: "restrict" }),
    returnTransactionId: uuid("return_transaction_id").references(() => walletTransactions.id, { onDelete: "restrict" }),
    /** The bank's reference (UTR) for the transfer. */
    payoutReference: text("payout_reference"),
    failureReason: text("failure_reason"),
    processingAt: timestamp("processing_at", { withTimezone: true }),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    failedAt: timestamp("failed_at", { withTimezone: true }),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    decidedBy: uuid("decided_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("bank_refund_requests_refund_uq").on(t.refundTransactionId),
    index("bank_refund_requests_user_idx").on(t.userId, t.createdAt),
    index("bank_refund_requests_status_idx").on(t.status, t.createdAt),
    check("bank_refund_requests_amount", sql`${t.amountPaise} > 0`),
  ],
);
export type BankRefundRequest = typeof bankRefundRequests.$inferSelect;

/* ===================================================================
 * Referral code at customer registration (docs/four-features-2026-10,
 * decided by the owner on 9 Oct 2026). Additive: migration 0067, rollback
 * scripts/rollback-0067.sql.
 * =================================================================== */

/**
 * The referral code a customer gave when they joined (first-time setup,
 * services/customer-signup-referrals.ts, rule customerSignupReferral): a
 * code GoKesari issued (referral_codes — the same codes shop registration
 * checks) or a friend's code (customer_referral_codes, which also starts the
 * existing friend reward in customer_referrals). One per customer.
 */
export const customerSignupReferrals = pgTable(
  "customer_signup_referrals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["GOKESARI", "FRIEND"] }).notNull(),
    /** GOKESARI: the issued code. */
    referralCodeId: uuid("referral_code_id").references(() => referralCodes.id, { onDelete: "restrict" }),
    /** The code as GoKesari issued it, or the friend's code. */
    code: text("code").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("customer_signup_referrals_user_uq").on(t.userId),
    index("customer_signup_referrals_code_idx").on(t.referralCodeId, t.createdAt),
    check("customer_signup_referrals_kind", sql`${t.kind} <> 'GOKESARI' OR ${t.referralCodeId} IS NOT NULL`),
  ],
);
export type CustomerSignupReferral = typeof customerSignupReferrals.$inferSelect;

/**
 * A customer asking for a referral code (docs/four-features-2026-10, the
 * owner's decision of 9 Oct 2026: a code is mandatory for customers, and one
 * without a code can ask for it): contact number, city, PIN code and, when
 * shared, their location (latitude, longitude, Google Maps link). Emailed to
 * the referrals team (rule shopReferral.notifyEmails). Operations send
 * someone, or issue a code (an ordinary referral code), or decline.
 * Migration 0072, rollback scripts/rollback-0072.sql.
 */
export const customerReferralRequests = pgTable(
  "customer_referral_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    mobileE164: text("mobile_e164").notNull(),
    city: text("city").notNull(),
    pincode: text("pincode").notNull(),
    latitude: text("latitude"),
    longitude: text("longitude"),
    locationAccuracyM: integer("location_accuracy_m"),
    mapsUrl: text("maps_url"),
    locationStatus: text("location_status", { enum: ["SHARED", "NOT_SHARED"] }).notNull(),
    status: text("status", { enum: REFERRAL_REQUEST_STATUSES }).notNull().default("NEW"),
    issuedCodeId: uuid("issued_code_id").references(() => referralCodes.id, { onDelete: "set null" }),
    issuedCode: text("issued_code"),
    decisionNote: text("decision_note"),
    decidedBy: uuid("decided_by").references(() => users.id, { onDelete: "set null" }),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    emailStatus: text("email_status", { enum: ["SENT", "FAILED", "NOT_CONFIGURED"] }),
    emailError: text("email_error"),
    emailSentAt: timestamp("email_sent_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("customer_referral_requests_user_idx").on(t.userId, t.createdAt),
    index("customer_referral_requests_mobile_idx").on(t.mobileE164, t.createdAt),
    index("customer_referral_requests_status_idx").on(t.status, t.createdAt),
    check("customer_referral_requests_pincode", sql`${t.pincode} ~ '^[1-9][0-9]{5}$'`),
  ],
);
export type CustomerReferralRequest = typeof customerReferralRequests.$inferSelect;

/* ------------------------------------------------------------------ */
/* Bank account check with Cashfree Verification Suite                 */
/* ------------------------------------------------------------------ */

/**
 * One check of a bank account with the bank, through Cashfree's Verification
 * Suite (docs/four-features-2026-10, the owner's decision O-7). The bank says
 * whether the account is valid and whose name it is in; a good name match
 * verifies the account without the ₹1 payment, which stays as the fallback.
 * Every call is kept, errors included, so finance can see what the bank said.
 * Additive: migration 0073, rollback scripts/rollback-0073.sql.
 */
export const BANK_ACCOUNT_CHECK_RESULTS = ["VALID", "INVALID", "ERROR", "NOT_CONFIGURED"] as const;
export type BankAccountCheckResult = (typeof BANK_ACCOUNT_CHECK_RESULTS)[number];

export const bankAccountChecks = pgTable(
  "bank_account_checks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    bankAccountId: uuid("bank_account_id")
      .notNull()
      .references(() => bankAccounts.id, { onDelete: "cascade" }),
    /** Who triggered it (the holder saving the account, or pressing "check again"). */
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    provider: text("provider").notNull().default("CASHFREE_BAV"),
    result: text("result", { enum: BANK_ACCOUNT_CHECK_RESULTS }).notNull(),
    /** Cashfree's account_status_code, e.g. ACCOUNT_IS_VALID, INVALID_ACCOUNT_FAIL, INVALID_IFSC_FAIL. */
    statusCode: text("status_code"),
    referenceId: text("reference_id"),
    nameAtBank: text("name_at_bank"),
    bankName: text("bank_name"),
    branch: text("branch"),
    city: text("city"),
    /** Cashfree's name match (0–100) and its band (DIRECT_MATCH … NO_MATCH). */
    nameMatchScore: integer("name_match_score"),
    nameMatchResult: text("name_match_result"),
    /** True when this check verified the account. */
    verified: boolean("verified").notNull().default(false),
    httpStatus: integer("http_status"),
    errorMessage: text("error_message"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("bank_account_checks_account_idx").on(t.bankAccountId, t.createdAt),
    index("bank_account_checks_user_idx").on(t.userId, t.createdAt),
  ],
);
export type BankAccountCheck = typeof bankAccountChecks.$inferSelect;

/* =====================================================================
 * Referral settings (docs/nearby-referral-2026-10, feature 2): whether a
 * referral code is Mandatory or Optional at customer registration and at shop
 * registration. Admin-only (Admin → Referral settings); every change is kept
 * in referral_setting_changes. Additive: migration 0074, rollback
 * scripts/rollback-0074.sql.
 * =================================================================== */

export const REFERRAL_SETTING_KEYS = ["referral_required_customer", "referral_required_shop"] as const;
export type ReferralSettingKey = (typeof REFERRAL_SETTING_KEYS)[number];
export const REFERRAL_REQUIREMENTS = ["MANDATORY", "OPTIONAL"] as const;
export type ReferralRequirement = (typeof REFERRAL_REQUIREMENTS)[number];

/** One row per setting; seeded OPTIONAL by the migration. */
export const referralSettings = pgTable(
  "referral_settings",
  {
    key: text("key", { enum: REFERRAL_SETTING_KEYS }).primaryKey(),
    value: text("value", { enum: REFERRAL_REQUIREMENTS }).notNull().default("OPTIONAL"),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check("referral_settings_value", sql`${t.value} in ('MANDATORY', 'OPTIONAL')`)],
);
export type ReferralSetting = typeof referralSettings.$inferSelect;

/** Who changed a referral setting, from what to what, and when. Append-only. */
export const referralSettingChanges = pgTable(
  "referral_setting_changes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    settingKey: text("setting_key", { enum: REFERRAL_SETTING_KEYS }).notNull(),
    oldValue: text("old_value", { enum: REFERRAL_REQUIREMENTS }).notNull(),
    newValue: text("new_value", { enum: REFERRAL_REQUIREMENTS }).notNull(),
    changedBy: uuid("changed_by").references(() => users.id, { onDelete: "set null" }),
    /** Copied at the time of the change, so the log still reads if the account goes. */
    changedByEmail: text("changed_by_email"),
    changedByRole: text("changed_by_role"),
    changedAt: timestamp("changed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("referral_setting_changes_key_idx").on(t.settingKey, t.changedAt)],
);
export type ReferralSettingChange = typeof referralSettingChanges.$inferSelect;

/**
 * docs/document-upload-2026-10 (Task 2): each photo or file a shop owner
 * uploads on "Upload your documents", with what the reader pulled out of it
 * and, once confirmed, what the owner submitted. Read fields are personal
 * data and kept only encrypted; `flags` hold codes and messages, no content.
 * Seller-owned (docs/db-split-2026-10).
 */
export const SELLER_DOCUMENT_UPLOAD_TYPES = [
  "PAN",
  "GSTIN",
  "UDYAM",
  "FSSAI",
  "SHOP_ACT",
  "DRUG_LICENCE",
  "MEDICAL_REGISTRATION",
  "TRADE_LICENCE",
  "LEGAL_METROLOGY",
  "FIRE_NOC",
  "AGRI_INPUT_LICENCE",
  "OTHER_LICENCE",
] as const;
export const SELLER_DOCUMENT_UPLOAD_STATUSES = ["EXTRACTED", "CONFIRMED", "DISCARDED"] as const;

export const sellerDocumentUploads = pgTable(
  "seller_document_uploads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "cascade" }),
    docType: text("doc_type", { enum: SELLER_DOCUMENT_UPLOAD_TYPES }).notNull(),
    status: text("status", { enum: SELLER_DOCUMENT_UPLOAD_STATUSES }).notNull().default("EXTRACTED"),
    /** FILE: chosen from the device; CAMERA: taken in the app/browser. */
    source: text("source", { enum: ["FILE", "CAMERA"] }).notNull().default("FILE"),
    contentType: text("content_type", { enum: ["application/pdf", "image/jpeg", "image/png", "image/webp"] }).notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    sha256: text("sha256").notNull(),
    /** Null once the file has moved to the verification / legal-document file table, or was discarded. */
    dataEncrypted: bytea("data_encrypted"),
    readerEngine: text("reader_engine").notNull(),
    readerConfidence: integer("reader_confidence"),
    /** encryptSecret(JSON of ExtractedFields). */
    extractedEncrypted: text("extracted_encrypted"),
    detectedType: text("detected_type"),
    flags: jsonb("flags").$type<{ code: string; severity: "block" | "warn"; message: string }[]>().notNull().default([]),
    blocking: boolean("blocking").notNull().default(false),
    /** encryptSecret(JSON of the fields the owner confirmed). */
    confirmedEncrypted: text("confirmed_encrypted"),
    numberLast4: text("number_last4"),
    validUntil: date("valid_until"),
    /** Fields the owner changed from what was read — a review signal for admins. */
    fieldsCorrected: text("fields_corrected").array().notNull().default(sql`'{}'::text[]`),
    verificationId: uuid("verification_id").references(() => sellerVerifications.id, { onDelete: "set null" }),
    legalDocumentId: uuid("legal_document_id").references(() => shopLegalDocuments.id, { onDelete: "set null" }),
    uploadedBy: uuid("uploaded_by").references(() => users.id, { onDelete: "set null" }),
    confirmedBy: uuid("confirmed_by").references(() => users.id, { onDelete: "set null" }),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("seller_document_uploads_shop_idx").on(t.shopId, t.docType, t.createdAt),
    index("seller_document_uploads_status_idx").on(t.status, t.createdAt),
  ],
);
export type SellerDocumentUpload = typeof sellerDocumentUploads.$inferSelect;

/* ================================================================
 * Inventory & Accounting (docs/inventory-accounting-2026-10).
 * Every table belongs to the SELLER database in the seller/customer split
 * and every row carries shop_id: services filter by it on every read, so
 * one shop never sees another's books. People columns (created_by …) are
 * plain uuids — users live in the core database, so no foreign key.
 * ================================================================ */

/** One row per shop that uses the books: its choices. */
export const invSettings = pgTable(
  "inv_settings",
  {
    shopId: uuid("shop_id").primaryKey().references(() => shops.id, { onDelete: "cascade" }),
    valuationMethod: text("valuation_method", { enum: VALUATION_METHODS }).notNull().default("FIFO"),
    /** Which of the listing's two stock counts a purchase adds to. */
    purchaseChannel: text("purchase_channel", { enum: ["ONLINE", "OFFLINE"] }).notNull().default("ONLINE"),
    filingFrequency: text("filing_frequency", { enum: FILING_FREQUENCIES }).notNull().default("MONTHLY"),
    /** Prefix for the shop's own sales invoices (counter sales), e.g. "INV". */
    salesInvoicePrefix: text("sales_invoice_prefix").notNull().default("S"),
    /** Billing v2 (0128): the shop's UPI id, printed as a payment QR on counter bills (receipts). */
    upiVpa: text("upi_vpa"),
    /**
     * 0214 (docs/shop-welcome-kit-2026-11, 26-Nov-2026): the text of a payment QR the owner uploaded for the shop
     * banner's "Pay here (UPI)" panel (checked by parseUpiQr: upi://pay, valid payee, no fixed amount). Wins over
     * upi_vpa on the banner only; counter bills keep using upi_vpa.
     */
    bannerUpiQr: text("banner_upi_qr"),
    /** Days before a GST due date the owner is reminded. */
    reminderDaysBefore: integer("reminder_days_before").notNull().default(3),
    expiryAlertDays: integer("expiry_alert_days").notNull().default(30),
    updatedBy: uuid("updated_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("inv_settings_days_sane", sql`${t.reminderDaysBefore} BETWEEN 0 AND 30 AND ${t.expiryAlertDays} BETWEEN 0 AND 365`),
  ],
);
export type InvSettings = typeof invSettings.$inferSelect;

/** Per listing: batch/expiry tracking and the last purchase cost. */
export const invProductSettings = pgTable(
  "inv_product_settings",
  {
    shopProductId: uuid("shop_product_id").primaryKey().references(() => shopProducts.id, { onDelete: "cascade" }),
    shopId: uuid("shop_id").notNull().references(() => shops.id, { onDelete: "cascade" }),
    trackBatches: boolean("track_batches").notNull().default(false),
    /** Cost of one sellable unit on the latest confirmed purchase (taxable value, before GST). */
    lastPurchaseRatePaise: bigint("last_purchase_rate_paise", { mode: "number" }),
    lastPurchaseAt: timestamp("last_purchase_at", { withTimezone: true }),
    lastSupplierId: uuid("last_supplier_id"),
    /**
     * 0238 (docs/shop-software-integration-2026-11): cost of one sellable unit as the shop's own
     * software keeps it (Tally standard cost / closing rate, Zoho purchase rate, Odoo cost, a
     * "purchase price" column). Private to the shop; the fallback cost when no purchase is entered.
     */
    softwareCostPaise: bigint("software_cost_paise", { mode: "number" }),
    softwareCostAt: timestamp("software_cost_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("inv_product_settings_shop_idx").on(t.shopId)],
);

/** Batches (lot number, expiry) received on purchases. */
export const invBatches = pgTable(
  "inv_batches",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id").notNull().references(() => shops.id, { onDelete: "cascade" }),
    shopProductId: uuid("shop_product_id").notNull().references(() => shopProducts.id, { onDelete: "cascade" }),
    batchNo: text("batch_no").notNull(),
    mfgDate: date("mfg_date"),
    expiryDate: date("expiry_date"),
    mrpPaise: bigint("mrp_paise", { mode: "number" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("inv_batches_unique").on(t.shopProductId, t.batchNo),
    index("inv_batches_expiry_idx").on(t.shopId, t.expiryDate),
  ],
);
export type InvBatch = typeof invBatches.$inferSelect;

/**
 * The stock ledger. Every movement is a row; a listing's stock is the sum of
 * its rows (qty in milli sellable units: 1 pack = 1000, 2.5 kg of a 1 kg
 * listing = 2500). Rows are never updated or deleted — a correction adds a
 * REVERSAL row and a new row. Movements made by the existing order and
 * catalogue code reach this table through database triggers (migration 0076),
 * in the same transaction, so an online order reduces stock here the moment
 * it is placed.
 */
export const invStockLedger = pgTable(
  "inv_stock_ledger",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id").notNull().references(() => shops.id, { onDelete: "cascade" }),
    shopProductId: uuid("shop_product_id").notNull().references(() => shopProducts.id, { onDelete: "cascade" }),
    channel: text("channel", { enum: ["ONLINE", "OFFLINE"] }).notNull(),
    movementType: text("movement_type", { enum: STOCK_MOVEMENT_TYPES }).notNull(),
    /** Signed: positive in, negative out. */
    qtyMilli: bigint("qty_milli", { mode: "number" }).notNull(),
    /** Inbound: cost of one sellable unit (taxable value, before GST). Null when unknown (opening stock). */
    unitCostPaise: bigint("unit_cost_paise", { mode: "number" }),
    /** Outbound sales: selling price of one unit, when known. */
    unitPricePaise: bigint("unit_price_paise", { mode: "number" }),
    batchId: uuid("batch_id").references(() => invBatches.id, { onDelete: "set null" }),
    sourceType: text("source_type", { enum: STOCK_SOURCE_TYPES }).notNull(),
    sourceId: uuid("source_id"),
    sourceLineId: uuid("source_line_id"),
    /** Human reference: invoice / order number. */
    docRef: text("doc_ref"),
    orderId: uuid("order_id"),
    inventoryMovementId: uuid("inventory_movement_id"),
    /** The entry this one undoes (REVERSAL). */
    reversesId: uuid("reverses_id").references((): AnyPgColumn => invStockLedger.id, { onDelete: "set null" }),
    /** Transaction id that wrote the row — lets the movement trigger find the stock change it describes. */
    txid: bigint("txid", { mode: "number" }),
    entryDate: date("entry_date").notNull().default(sql`(now() AT TIME ZONE 'Asia/Kolkata')::date`),
    note: text("note"),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("inv_stock_ledger_sp_idx").on(t.shopProductId, t.createdAt),
    index("inv_stock_ledger_shop_date_idx").on(t.shopId, t.entryDate),
    index("inv_stock_ledger_source_idx").on(t.sourceType, t.sourceId),
    index("inv_stock_ledger_txid_idx").on(t.txid),
    check("inv_stock_ledger_qty_nonzero", sql`${t.qtyMilli} <> 0`),
  ],
);
export type InvStockLedgerEntry = typeof invStockLedger.$inferSelect;

const xid8 = customType<{ data: string; default: false }>({ dataType: () => "xid8" });

/**
 * Seller / customer split (migration 0085): a row here marks a transaction in
 * which the inventory module writes the stock ledger itself, so the ledger
 * triggers stay out of it. A trigger stamps `xact` with the transaction id of
 * the database the row lands in, which is how the mark reaches the seller
 * database's triggers through postgres_fdw (a session setting cannot).
 */
export const invLedgerMarks = pgTable(
  "inv_ledger_marks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    xact: xid8("xact"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("inv_ledger_marks_xact_idx").on(t.xact)],
);

/**
 * Unit conversions: how many milli sellable units one `unit` of a bill is
 * (a "case" of 24 packs → 24000; a 25 kg "bag" of a 1 kg listing → 25000).
 * shop_product_id null = the shop's default for that unit word.
 */
export const invUnitConversions = pgTable(
  "inv_unit_conversions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id").notNull().references(() => shops.id, { onDelete: "cascade" }),
    shopProductId: uuid("shop_product_id").references(() => shopProducts.id, { onDelete: "cascade" }),
    unit: text("unit").notNull(),
    milliPerUnit: bigint("milli_per_unit", { mode: "number" }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("inv_unit_conversions_unique").on(t.shopId, sql`coalesce(${t.shopProductId}, '00000000-0000-0000-0000-000000000000'::uuid)`, t.unit),
    check("inv_unit_conversions_positive", sql`${t.milliPerUnit} > 0`),
  ],
);

/**
 * What the owner taught the reader: this supplier's line text (or item
 * code) is this listing, in this unit. Used first when matching the next bill.
 */
export const invSupplierItemMaps = pgTable(
  "inv_supplier_item_maps",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id").notNull().references(() => shops.id, { onDelete: "cascade" }),
    /** Supplier GSTIN, or "name:<normalised name>" for an unregistered supplier. */
    supplierKey: text("supplier_key").notNull(),
    /** Normalised line description or supplier item code. */
    itemKey: text("item_key").notNull(),
    shopProductId: uuid("shop_product_id").notNull().references(() => shopProducts.id, { onDelete: "cascade" }),
    unit: text("unit"),
    milliPerUnit: bigint("milli_per_unit", { mode: "number" }),
    timesUsed: integer("times_used").notNull().default(1),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("inv_supplier_item_maps_unique").on(t.shopId, t.supplierKey, t.itemKey)],
);

/** Suppliers and customers of the shop (its own parties, not GoKesari users). */
export const accParties = pgTable(
  "acc_parties",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id").notNull().references(() => shops.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: PARTY_KINDS }).notNull(),
    name: text("name").notNull(),
    gstin: text("gstin"),
    stateCode: text("state_code"),
    phone: text("phone"),
    email: text("email"),
    address: text("address"),
    /** Days of credit the supplier gives / the shop gives the customer (due dates, ageing). */
    creditDays: integer("credit_days").notNull().default(0),
    /** Positive = the shop owes the party (payable); negative = the party owes the shop. */
    openingBalancePaise: bigint("opening_balance_paise", { mode: "number" }).notNull().default(0),
    isActive: boolean("is_active").notNull().default(true),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("acc_parties_shop_idx").on(t.shopId, t.kind),
    uniqueIndex("acc_parties_gstin_unique").on(t.shopId, t.gstin).where(sql`${t.gstin} IS NOT NULL`),
  ],
);
export type AccParty = typeof accParties.$inferSelect;

/** Files the owner uploaded (bills, portal downloads), per shop. */
export const accFiles = pgTable(
  "acc_files",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id").notNull().references(() => shops.id, { onDelete: "cascade" }),
    purpose: text("purpose", { enum: ["BILL", "PORTAL_RETURN", "EXPENSE_RECEIPT"] }).notNull(),
    originalName: text("original_name"),
    contentType: text("content_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    sha256: text("sha256").notNull(),
    /** DB: bytes in `data`; DISK: under MEDIA_DIR; S3: an S3-compatible bucket. */
    storage: text("storage", { enum: ["DB", "DISK", "S3"] }).notNull(),
    storageKey: text("storage_key"),
    /** Encrypted at rest when `encrypted` (AES-256-GCM, INTEGRATION_ENCRYPTION_KEY). */
    data: bytea("data"),
    encrypted: boolean("encrypted").notNull().default(false),
    pageNo: integer("page_no"),
    uploadedBy: uuid("uploaded_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("acc_files_shop_idx").on(t.shopId, t.createdAt), index("acc_files_sha_idx").on(t.shopId, t.sha256)],
);
export type AccFile = typeof accFiles.$inferSelect;

/**
 * A supplier bill being read: the job (queued → processing → ready), the
 * draft the reader produced with per-field confidence, and the purchase it
 * became once the owner confirmed. Nothing here touches stock.
 */
export const invBillCaptures = pgTable(
  "inv_bill_captures",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id").notNull().references(() => shops.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: CAPTURE_KINDS }).notNull(),
    source: text("source", { enum: CAPTURE_SOURCES }).notNull(),
    status: text("status", { enum: CAPTURE_STATUSES }).notNull().default("QUEUED"),
    /** 0–100 and a short stage name, for the progress bar. */
    progress: integer("progress").notNull().default(0),
    stage: text("stage"),
    engine: text("engine", { enum: EXTRACTION_ENGINES }),
    fileIds: uuid("file_ids").array().notNull(),
    /** The draft (BillDraft in src/lib/accounts/bill-draft.ts). */
    draft: jsonb("draft").$type<Record<string, unknown>>(),
    /** Validation issues of the latest draft. */
    issues: jsonb("issues").$type<{ code: string; severity: "error" | "warn"; field?: string; line?: number; message: string }[]>().notNull().default([]),
    error: text("error"),
    attempts: integer("attempts").notNull().default(0),
    lockedAt: timestamp("locked_at", { withTimezone: true }),
    purchaseInvoiceId: uuid("purchase_invoice_id"),
    createdBy: uuid("created_by"),
    confirmedBy: uuid("confirmed_by"),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("inv_bill_captures_shop_idx").on(t.shopId, t.status, t.createdAt),
    index("inv_bill_captures_queue_idx").on(t.status, t.createdAt),
  ],
);
export type InvBillCapture = typeof invBillCaptures.$inferSelect;

/** A supplier's bill in the books (the purchase register). */
export const accPurchaseInvoices = pgTable(
  "acc_purchase_invoices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id").notNull().references(() => shops.id, { onDelete: "cascade" }),
    partyId: uuid("party_id").notNull().references(() => accParties.id, { onDelete: "restrict" }),
    /** Supplier GSTIN, or "name:<normalised name>": with invoice_no, the duplicate check. */
    supplierKey: text("supplier_key").notNull(),
    supplierGstin: text("supplier_gstin"),
    supplierName: text("supplier_name").notNull(),
    invoiceNo: text("invoice_no").notNull(),
    invoiceDate: date("invoice_date").notNull(),
    dueDate: date("due_date"),
    placeOfSupply: text("place_of_supply"),
    interState: boolean("inter_state").notNull().default(false),
    reverseCharge: boolean("reverse_charge").notNull().default(false),
    irn: text("irn"),
    taxablePaise: bigint("taxable_paise", { mode: "number" }).notNull(),
    cgstPaise: bigint("cgst_paise", { mode: "number" }).notNull().default(0),
    sgstPaise: bigint("sgst_paise", { mode: "number" }).notNull().default(0),
    igstPaise: bigint("igst_paise", { mode: "number" }).notNull().default(0),
    cessPaise: bigint("cess_paise", { mode: "number" }).notNull().default(0),
    otherChargesPaise: bigint("other_charges_paise", { mode: "number" }).notNull().default(0),
    roundOffPaise: bigint("round_off_paise", { mode: "number" }).notNull().default(0),
    totalPaise: bigint("total_paise", { mode: "number" }).notNull(),
    itcEligible: boolean("itc_eligible").notNull().default(true),
    status: text("status", { enum: ["CONFIRMED", "CANCELLED"] }).notNull().default("CONFIRMED"),
    /** 1 on confirm; +1 on every correction. */
    version: integer("version").notNull().default(1),
    captureId: uuid("capture_id"),
    fileIds: uuid("file_ids").array().notNull().default(sql`'{}'::uuid[]`),
    engine: text("engine", { enum: EXTRACTION_ENGINES }).notNull().default("MANUAL"),
    note: text("note"),
    createdBy: uuid("created_by"),
    updatedBy: uuid("updated_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("acc_purchase_invoices_dup_unique")
      .on(t.shopId, t.supplierKey, sql`upper(${t.invoiceNo})`)
      .where(sql`${t.status} = 'CONFIRMED'`),
    index("acc_purchase_invoices_shop_date_idx").on(t.shopId, t.invoiceDate),
    index("acc_purchase_invoices_party_idx").on(t.partyId),
    check("acc_purchase_invoices_amounts", sql`${t.taxablePaise} >= 0 AND ${t.cgstPaise} >= 0 AND ${t.sgstPaise} >= 0 AND ${t.igstPaise} >= 0 AND ${t.cessPaise} >= 0 AND ${t.totalPaise} >= 0`),
  ],
);
export type AccPurchaseInvoice = typeof accPurchaseInvoices.$inferSelect;

/** Lines of the current version of a purchase (replaced as a whole on correction; history in acc_change_log). */
export const accPurchaseLines = pgTable(
  "acc_purchase_lines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    purchaseId: uuid("purchase_id").notNull().references(() => accPurchaseInvoices.id, { onDelete: "cascade" }),
    shopId: uuid("shop_id").notNull().references(() => shops.id, { onDelete: "cascade" }),
    lineNo: integer("line_no").notNull(),
    shopProductId: uuid("shop_product_id").references(() => shopProducts.id, { onDelete: "set null" }),
    description: text("description").notNull(),
    hsn: text("hsn"),
    /** As billed: quantity ×1000 in the bill's unit. */
    qtyMilli: bigint("qty_milli", { mode: "number" }).notNull(),
    unit: text("unit"),
    /** The same quantity in the listing's sellable units ×1000 (what stock moves by). */
    stockQtyMilli: bigint("stock_qty_milli", { mode: "number" }),
    ratePaise: bigint("rate_paise", { mode: "number" }).notNull(),
    discountPaise: bigint("discount_paise", { mode: "number" }).notNull().default(0),
    taxablePaise: bigint("taxable_paise", { mode: "number" }).notNull(),
    gstRateBp: integer("gst_rate_bp").notNull().default(0),
    cgstPaise: bigint("cgst_paise", { mode: "number" }).notNull().default(0),
    sgstPaise: bigint("sgst_paise", { mode: "number" }).notNull().default(0),
    igstPaise: bigint("igst_paise", { mode: "number" }).notNull().default(0),
    cessPaise: bigint("cess_paise", { mode: "number" }).notNull().default(0),
    totalPaise: bigint("total_paise", { mode: "number" }).notNull(),
    batchNo: text("batch_no"),
    expiryDate: date("expiry_date"),
    mrpPaise: bigint("mrp_paise", { mode: "number" }),
  },
  (t) => [index("acc_purchase_lines_purchase_idx").on(t.purchaseId), index("acc_purchase_lines_sp_idx").on(t.shopProductId)],
);
export type AccPurchaseLine = typeof accPurchaseLines.$inferSelect;

/** The shop's own GST sales invoices (counter / B2B sales outside GoKesari orders): the sales register. */
export const accSalesInvoices = pgTable(
  "acc_sales_invoices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id").notNull().references(() => shops.id, { onDelete: "cascade" }),
    partyId: uuid("party_id").references(() => accParties.id, { onDelete: "restrict" }),
    invoiceNo: text("invoice_no").notNull(),
    invoiceDate: date("invoice_date").notNull(),
    dueDate: date("due_date"),
    buyerName: text("buyer_name"),
    buyerGstin: text("buyer_gstin"),
    /** State code of the place of supply; differs from the shop's state → IGST. */
    placeOfSupply: text("place_of_supply").notNull(),
    sellerStateCode: text("seller_state_code").notNull(),
    interState: boolean("inter_state").notNull(),
    paymentMode: text("payment_mode", { enum: PAYMENT_MODES }).notNull(),
    taxablePaise: bigint("taxable_paise", { mode: "number" }).notNull(),
    cgstPaise: bigint("cgst_paise", { mode: "number" }).notNull().default(0),
    sgstPaise: bigint("sgst_paise", { mode: "number" }).notNull().default(0),
    igstPaise: bigint("igst_paise", { mode: "number" }).notNull().default(0),
    cessPaise: bigint("cess_paise", { mode: "number" }).notNull().default(0),
    roundOffPaise: bigint("round_off_paise", { mode: "number" }).notNull().default(0),
    totalPaise: bigint("total_paise", { mode: "number" }).notNull(),
    status: text("status", { enum: ["ISSUED", "CANCELLED"] }).notNull().default("ISSUED"),
    cancelReason: text("cancel_reason"),
    note: text("note"),
    /**
     * Billing v2 (0134, §4.7): the device's own id of a bill made offline at the
     * counter (POS). Sending it again returns the invoice already issued — no
     * duplicate, and the number is given at sync so the series has no gaps.
     */
    clientRef: text("client_ref"),
    /**
     * Release #332 check B-1 (0143): the document the bill was issued as, fixed at issue so a
     * later change in the shop's GST status does not retitle it. NULL only on a bill issued by
     * the release before 0143 while the migration ran ahead of the deploy: it reads as the shop
     * is now (salesBillKind).
     */
    kind: text("kind", { enum: ["TAX_INVOICE", "BILL_OF_SUPPLY"] }),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("acc_sales_invoices_no_unique").on(t.shopId, t.invoiceNo),
    check("acc_sales_invoices_kind", sql`${t.kind} IS NULL OR ${t.kind} IN ('TAX_INVOICE', 'BILL_OF_SUPPLY')`),
    uniqueIndex("acc_sales_invoices_client_ref_uq").on(t.shopId, t.clientRef).where(sql`${t.clientRef} IS NOT NULL`),
    index("acc_sales_invoices_shop_date_idx").on(t.shopId, t.invoiceDate),
  ],
);
export type AccSalesInvoice = typeof accSalesInvoices.$inferSelect;

export const accSalesLines = pgTable(
  "acc_sales_lines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    salesId: uuid("sales_id").notNull().references(() => accSalesInvoices.id, { onDelete: "cascade" }),
    shopId: uuid("shop_id").notNull().references(() => shops.id, { onDelete: "cascade" }),
    lineNo: integer("line_no").notNull(),
    shopProductId: uuid("shop_product_id").references(() => shopProducts.id, { onDelete: "set null" }),
    description: text("description").notNull(),
    hsn: text("hsn"),
    qtyMilli: bigint("qty_milli", { mode: "number" }).notNull(),
    unit: text("unit"),
    /** Price of one unit before GST. */
    ratePaise: bigint("rate_paise", { mode: "number" }).notNull(),
    discountPaise: bigint("discount_paise", { mode: "number" }).notNull().default(0),
    taxablePaise: bigint("taxable_paise", { mode: "number" }).notNull(),
    gstRateBp: integer("gst_rate_bp").notNull().default(0),
    cgstPaise: bigint("cgst_paise", { mode: "number" }).notNull().default(0),
    sgstPaise: bigint("sgst_paise", { mode: "number" }).notNull().default(0),
    igstPaise: bigint("igst_paise", { mode: "number" }).notNull().default(0),
    cessPaise: bigint("cess_paise", { mode: "number" }).notNull().default(0),
    totalPaise: bigint("total_paise", { mode: "number" }).notNull(),
  },
  (t) => [index("acc_sales_lines_sales_idx").on(t.salesId)],
);
export type AccSalesLine = typeof accSalesLines.$inferSelect;

/**
 * Billing v2 (0128, §4.1): the shop's other GST documents, each in its own
 * series per financial year (acc_counters kind = the document kind): credit
 * note and debit note against a counter-sale invoice, receipt voucher for an
 * advance, refund voucher returning one, delivery challan, estimate /
 * quotation. Numbers ("DN2627-000001") are never changed after issue
 * (trigger); a cancellation only marks the document.
 */
export const ACC_DOCUMENT_KINDS = ["CREDIT_NOTE", "DEBIT_NOTE", "RECEIPT_VOUCHER", "REFUND_VOUCHER", "DELIVERY_CHALLAN", "ESTIMATE"] as const;
export type AccDocumentKind = (typeof ACC_DOCUMENT_KINDS)[number];

export interface AccDocumentLine {
  shopProductId?: string | null;
  description: string;
  hsn?: string | null;
  qtyMilli: number;
  unit?: string | null;
  uqc?: string | null;
  ratePaise: number;
  taxablePaise: number;
  gstRateBp: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  cessPaise: number;
  totalPaise: number;
}

export const accDocuments = pgTable(
  "acc_documents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id").notNull().references(() => shops.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ACC_DOCUMENT_KINDS }).notNull(),
    docNo: text("doc_no").notNull(),
    fy: text("fy").notNull(),
    sequence: integer("sequence").notNull(),
    docDate: date("doc_date").notNull(),
    partyId: uuid("party_id").references(() => accParties.id, { onDelete: "restrict" }),
    buyerName: text("buyer_name"),
    buyerGstin: text("buyer_gstin"),
    placeOfSupply: text("place_of_supply").notNull(),
    sellerStateCode: text("seller_state_code").notNull(),
    interState: boolean("inter_state").notNull(),
    /** Credit / debit note: the counter-sale invoice it amends. Refund voucher: the receipt voucher it returns. */
    againstSalesId: uuid("against_sales_id").references(() => accSalesInvoices.id, { onDelete: "restrict" }),
    againstDocumentId: uuid("against_document_id"),
    reason: text("reason"),
    /** Credit note: the goods came back into stock. */
    restock: boolean("restock").notNull().default(false),
    paymentMode: text("payment_mode", { enum: PAYMENT_MODES }),
    taxablePaise: bigint("taxable_paise", { mode: "number" }).notNull(),
    cgstPaise: bigint("cgst_paise", { mode: "number" }).notNull().default(0),
    sgstPaise: bigint("sgst_paise", { mode: "number" }).notNull().default(0),
    igstPaise: bigint("igst_paise", { mode: "number" }).notNull().default(0),
    cessPaise: bigint("cess_paise", { mode: "number" }).notNull().default(0),
    totalPaise: bigint("total_paise", { mode: "number" }).notNull(),
    lines: jsonb("lines").$type<AccDocumentLine[]>().notNull(),
    status: text("status", { enum: ["ISSUED", "CANCELLED"] }).notNull().default("ISSUED"),
    cancelReason: text("cancel_reason"),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    note: text("note"),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("acc_documents_no_unique").on(t.shopId, t.kind, t.docNo),
    uniqueIndex("acc_documents_seq_unique").on(t.shopId, t.kind, t.fy, t.sequence),
    index("acc_documents_shop_date_idx").on(t.shopId, t.docDate),
    index("acc_documents_against_sales_idx").on(t.againstSalesId),
  ],
);
export type AccDocument = typeof accDocuments.$inferSelect;

/* ============================================ billing v2: sync (0130, §7)
 * docs/billing §7: every record exchanged with the shop's accounting software
 * (files or live), keyed by that software's own key, with the hash of what
 * was exchanged last, so a re-export updates instead of duplicating and an
 * import that meets a local change is held for the shop to decide.
 */
export const SYNC_SYSTEMS = ["TALLY", "BUSY", "MARG", "VYAPAR", "MYBILLBOOK", "ZOHO", "ODOO", "GENERIC"] as const;
export type SyncSystem = (typeof SYNC_SYSTEMS)[number];
export const SYNC_ENTITIES = ["COMPANY", "LEDGER_GROUP", "LEDGER", "PARTY", "STOCK_GROUP", "UNIT", "GODOWN", "STOCK_ITEM", "BATCH", "OPENING", "VOUCHER"] as const;
export type SyncEntity = (typeof SYNC_ENTITIES)[number];

export const syncRecords = pgTable(
  "sync_records",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id").notNull().references(() => shops.id, { onDelete: "cascade" }),
    system: text("system", { enum: SYNC_SYSTEMS }).notNull(),
    entityType: text("entity_type", { enum: SYNC_ENTITIES }).notNull(),
    /** GoKesari's id of the record (a uuid, or a ledger code). */
    gokesariId: text("gokesari_id"),
    /** The other software's key: Tally voucher type + date + number, a ledger / item name, Zoho id… */
    externalKey: text("external_key").notNull(),
    /** sha256 of the record's canonical form when it was last exchanged. */
    lastHash: text("last_hash").notNull(),
    direction: text("direction", { enum: ["OUT", "IN"] }).notNull(),
    status: text("status", { enum: ["SYNCED", "FAILED", "CONFLICT"] }).notNull().default("SYNCED"),
    error: text("error"),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("sync_records_key_uq").on(t.shopId, t.system, t.entityType, t.externalKey),
    index("sync_records_shop_idx").on(t.shopId, t.system, t.lastSyncedAt),
  ],
);
export type SyncRecord = typeof syncRecords.$inferSelect;

export const syncConflicts = pgTable(
  "sync_conflicts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id").notNull().references(() => shops.id, { onDelete: "cascade" }),
    system: text("system", { enum: SYNC_SYSTEMS }).notNull(),
    entityType: text("entity_type", { enum: SYNC_ENTITIES }).notNull(),
    externalKey: text("external_key").notNull(),
    gokesariId: text("gokesari_id"),
    localSnapshot: jsonb("local_snapshot").$type<Record<string, unknown>>().notNull(),
    incomingSnapshot: jsonb("incoming_snapshot").$type<Record<string, unknown>>().notNull(),
    status: text("status", { enum: ["OPEN", "KEPT_LOCAL", "TOOK_INCOMING"] }).notNull().default("OPEN"),
    resolvedBy: uuid("resolved_by"),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("sync_conflicts_open_uq").on(t.shopId, t.system, t.entityType, t.externalKey).where(sql`${t.status} = 'OPEN'`),
    index("sync_conflicts_shop_idx").on(t.shopId, t.status),
  ],
);
export type SyncConflict = typeof syncConflicts.$inferSelect;

/** §2.3: the shop's own words for units ("pkt", "dozen") mapped to GST unit codes (UQC). */
export const invUnitUqc = pgTable(
  "inv_unit_uqc",
  {
    shopId: uuid("shop_id").notNull().references(() => shops.id, { onDelete: "cascade" }),
    /** Lower-case, trimmed. */
    unit: text("unit").notNull(),
    uqc: text("uqc").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.shopId, t.unit] })],
);

/* ====================================== billing v2: GST filing (0131, §9)
 * docs/billing §9: each of the shop's returns per period — prepared from the
 * books, saved to the GST portal through the GSP, compared with the portal's
 * summary, filed with the owner's EVC — and the owner's IMS decision on each
 * inward invoice.
 */
export const GST_FILING_TYPES = ["GSTR1", "IFF", "GSTR3B", "CMP08", "GSTR4"] as const;
export type GstFilingType = (typeof GST_FILING_TYPES)[number];

export const gstFilings = pgTable(
  "gst_filings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id").notNull().references(() => shops.id, { onDelete: "cascade" }),
    returnType: text("return_type", { enum: GST_FILING_TYPES }).notNull(),
    /** "2026-10" (month), "2026-27-Q3" (quarter) or "2026-27" (year). */
    period: text("period").notNull(),
    status: text("status", { enum: ["PREPARED", "SAVED", "FILED", "ERROR"] }).notNull().default("PREPARED"),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    checksum: text("checksum").notNull(),
    /** GoKesari's totals and the portal's, side by side. */
    ourSummary: jsonb("our_summary").$type<Record<string, unknown>>(),
    portalSummary: jsonb("portal_summary").$type<Record<string, unknown>>(),
    referenceId: text("reference_id"),
    arn: text("arn"),
    error: text("error"),
    preparedAt: timestamp("prepared_at", { withTimezone: true }).notNull().defaultNow(),
    savedAt: timestamp("saved_at", { withTimezone: true }),
    filedAt: timestamp("filed_at", { withTimezone: true }),
    filedBy: uuid("filed_by"),
  },
  (t) => [uniqueIndex("gst_filings_period_uq").on(t.shopId, t.returnType, t.period)],
);
export type GstFiling = typeof gstFilings.$inferSelect;

export const imsActions = pgTable(
  "ims_actions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id").notNull().references(() => shops.id, { onDelete: "cascade" }),
    period: text("period").notNull(),
    supplierGstin: text("supplier_gstin").notNull(),
    docType: text("doc_type").notNull(),
    docNumber: text("doc_number").notNull(),
    docDate: date("doc_date"),
    totalPaise: bigint("total_paise", { mode: "number" }).notNull().default(0),
    action: text("action", { enum: ["ACCEPTED", "REJECTED", "PENDING"] }).notNull(),
    reason: text("reason"),
    /** Sent to the portal (IMS) through the GSP? */
    pushed: text("pushed", { enum: ["NOT_SENT", "SENT", "FAILED"] }).notNull().default("NOT_SENT"),
    decidedBy: uuid("decided_by"),
    decidedAt: timestamp("decided_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("ims_actions_doc_uq").on(t.shopId, t.supplierGstin, t.docType, t.docNumber), index("ims_actions_period_idx").on(t.shopId, t.period)],
);
export type ImsAction = typeof imsActions.$inferSelect;

/** Next number of the shop's own documents, per financial year. */
export const accCounters = pgTable(
  "acc_counters",
  {
    shopId: uuid("shop_id").notNull().references(() => shops.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    fy: text("fy").notNull(),
    next: integer("next").notNull().default(1),
  },
  (t) => [primaryKey({ columns: [t.shopId, t.kind, t.fy] })],
);

/** Payments to suppliers and receipts from customers. */
export const accPayments = pgTable(
  "acc_payments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id").notNull().references(() => shops.id, { onDelete: "cascade" }),
    partyId: uuid("party_id").notNull().references(() => accParties.id, { onDelete: "restrict" }),
    direction: text("direction", { enum: ["PAID", "RECEIVED"] }).notNull(),
    mode: text("mode", { enum: ["CASH", "BANK", "UPI", "CARD"] }).notNull(),
    amountPaise: bigint("amount_paise", { mode: "number" }).notNull(),
    paymentDate: date("payment_date").notNull(),
    /** Optional: the bill / invoice this settles (otherwise applied oldest first). */
    purchaseInvoiceId: uuid("purchase_invoice_id").references(() => accPurchaseInvoices.id, { onDelete: "set null" }),
    salesInvoiceId: uuid("sales_invoice_id").references(() => accSalesInvoices.id, { onDelete: "set null" }),
    reference: text("reference"),
    note: text("note"),
    status: text("status", { enum: ["ACTIVE", "CANCELLED"] }).notNull().default("ACTIVE"),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("acc_payments_shop_idx").on(t.shopId, t.paymentDate), index("acc_payments_party_idx").on(t.partyId), check("acc_payments_positive", sql`${t.amountPaise} > 0`)],
);
export type AccPayment = typeof accPayments.$inferSelect;

export const accExpenses = pgTable(
  "acc_expenses",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id").notNull().references(() => shops.id, { onDelete: "cascade" }),
    category: text("category", { enum: EXPENSE_CATEGORIES }).notNull(),
    description: text("description"),
    expenseDate: date("expense_date").notNull(),
    mode: text("mode", { enum: PAYMENT_MODES }).notNull(),
    partyId: uuid("party_id").references(() => accParties.id, { onDelete: "set null" }),
    amountPaise: bigint("amount_paise", { mode: "number" }).notNull(),
    /** GST on the expense the shop may claim (optional). Included in amount. */
    gstPaise: bigint("gst_paise", { mode: "number" }).notNull().default(0),
    fileId: uuid("file_id").references(() => accFiles.id, { onDelete: "set null" }),
    status: text("status", { enum: ["ACTIVE", "CANCELLED"] }).notNull().default("ACTIVE"),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("acc_expenses_shop_idx").on(t.shopId, t.expenseDate), check("acc_expenses_amounts", sql`${t.amountPaise} > 0 AND ${t.gstPaise} >= 0 AND ${t.gstPaise} <= ${t.amountPaise}`)],
);
export type AccExpense = typeof accExpenses.$inferSelect;

/**
 * The books: one row per leg of a voucher (debits = credits per voucher).
 * Append-only — a correction posts a REVERSAL voucher, never an edit.
 */
export const accLedgerEntries = pgTable(
  "acc_ledger_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id").notNull().references(() => shops.id, { onDelete: "cascade" }),
    voucherId: uuid("voucher_id").notNull(),
    voucherType: text("voucher_type", { enum: VOUCHER_TYPES }).notNull(),
    entryDate: date("entry_date").notNull(),
    account: text("account", { enum: BOOK_ACCOUNTS }).notNull(),
    partyId: uuid("party_id").references(() => accParties.id, { onDelete: "restrict" }),
    /** Expense category for EXPENSE legs. */
    subAccount: text("sub_account"),
    debitPaise: bigint("debit_paise", { mode: "number" }).notNull().default(0),
    creditPaise: bigint("credit_paise", { mode: "number" }).notNull().default(0),
    sourceType: text("source_type", { enum: ["PURCHASE", "SALE", "PAYMENT", "EXPENSE", "WRITE_OFF", "PARTY_OPENING", "SHOP_DOCUMENT", "ORDER", "SETTLEMENT", "WALLET", "JOURNAL"] }).notNull(),
    sourceId: uuid("source_id").notNull(),
    docRef: text("doc_ref"),
    narration: text("narration"),
    /** The voucher this one reverses. */
    reversesVoucherId: uuid("reverses_voucher_id"),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("acc_ledger_entries_shop_date_idx").on(t.shopId, t.entryDate),
    index("acc_ledger_entries_voucher_idx").on(t.voucherId),
    index("acc_ledger_entries_party_idx").on(t.partyId, t.entryDate),
    index("acc_ledger_entries_source_idx").on(t.sourceType, t.sourceId),
    check("acc_ledger_entries_one_side", sql`(${t.debitPaise} >= 0 AND ${t.creditPaise} >= 0) AND (${t.debitPaise} = 0 OR ${t.creditPaise} = 0)`),
  ],
);
export type AccLedgerEntry = typeof accLedgerEntries.$inferSelect;

/** Input tax credit per purchase (one current row per purchase; corrections supersede). */
export const gstItcRecords = pgTable(
  "gst_itc_records",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id").notNull().references(() => shops.id, { onDelete: "cascade" }),
    purchaseInvoiceId: uuid("purchase_invoice_id").notNull().references(() => accPurchaseInvoices.id, { onDelete: "cascade" }),
    purchaseVersion: integer("purchase_version").notNull(),
    /** YYYY-MM of the invoice date. */
    period: text("period").notNull(),
    supplierGstin: text("supplier_gstin"),
    invoiceNo: text("invoice_no").notNull(),
    invoiceDate: date("invoice_date").notNull(),
    taxablePaise: bigint("taxable_paise", { mode: "number" }).notNull(),
    cgstPaise: bigint("cgst_paise", { mode: "number" }).notNull().default(0),
    sgstPaise: bigint("sgst_paise", { mode: "number" }).notNull().default(0),
    igstPaise: bigint("igst_paise", { mode: "number" }).notNull().default(0),
    cessPaise: bigint("cess_paise", { mode: "number" }).notNull().default(0),
    status: text("status", { enum: ITC_STATUSES }).notNull().default("PENDING_RECON"),
    portalInvoiceId: uuid("portal_invoice_id"),
    supersededAt: timestamp("superseded_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("gst_itc_records_shop_period_idx").on(t.shopId, t.period),
    uniqueIndex("gst_itc_records_current_unique").on(t.purchaseInvoiceId).where(sql`${t.supersededAt} IS NULL`),
  ],
);
export type GstItcRecord = typeof gstItcRecords.$inferSelect;

/** The shop's link to the GST portal through the GSP (one per shop). Tokens encrypted. */
export const gstPortalLinks = pgTable(
  "gst_portal_links",
  {
    shopId: uuid("shop_id").primaryKey().references(() => shops.id, { onDelete: "cascade" }),
    gstin: text("gstin").notNull(),
    portalUsername: text("portal_username").notNull(),
    provider: text("provider").notNull(),
    status: text("status", { enum: GST_LINK_STATUSES }).notNull(),
    consentText: text("consent_text").notNull(),
    consentAt: timestamp("consent_at", { withTimezone: true }).notNull(),
    /** encryptCredentials({ requestId / authToken / sek … }) — never plain text. */
    credentialsEncrypted: text("credentials_encrypted"),
    tokenExpiresAt: timestamp("token_expires_at", { withTimezone: true }),
    lastSyncAt: timestamp("last_sync_at", { withTimezone: true }),
    lastError: text("last_error"),
    linkedBy: uuid("linked_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
);
export type GstPortalLink = typeof gstPortalLinks.$inferSelect;

/** One pull from the portal (API) or one uploaded portal file. */
export const gstPortalImports = pgTable(
  "gst_portal_imports",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id").notNull().references(() => shops.id, { onDelete: "cascade" }),
    returnType: text("return_type", { enum: PORTAL_RETURN_TYPES }).notNull(),
    period: text("period").notNull(),
    source: text("source", { enum: PORTAL_IMPORT_SOURCES }).notNull(),
    fileId: uuid("file_id").references(() => accFiles.id, { onDelete: "set null" }),
    gstinInFile: text("gstin_in_file"),
    invoiceCount: integer("invoice_count").notNull().default(0),
    warnings: jsonb("warnings").$type<string[]>().notNull().default([]),
    importedBy: uuid("imported_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("gst_portal_imports_shop_idx").on(t.shopId, t.returnType, t.period)],
);

/** Invoices as the portal reports them (latest import per return/period wins). */
export const gstPortalInvoices = pgTable(
  "gst_portal_invoices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id").notNull().references(() => shops.id, { onDelete: "cascade" }),
    importId: uuid("import_id").notNull().references(() => gstPortalImports.id, { onDelete: "cascade" }),
    returnType: text("return_type", { enum: PORTAL_RETURN_TYPES }).notNull(),
    period: text("period").notNull(),
    section: text("section").notNull(),
    docType: text("doc_type", { enum: ["INV", "CRN", "DBN"] }).notNull().default("INV"),
    counterpartyGstin: text("counterparty_gstin").notNull(),
    counterpartyName: text("counterparty_name"),
    invoiceNo: text("invoice_no").notNull(),
    invoiceDate: date("invoice_date").notNull(),
    placeOfSupply: text("place_of_supply"),
    reverseCharge: boolean("reverse_charge").notNull().default(false),
    taxablePaise: bigint("taxable_paise", { mode: "number" }).notNull(),
    cgstPaise: bigint("cgst_paise", { mode: "number" }).notNull().default(0),
    sgstPaise: bigint("sgst_paise", { mode: "number" }).notNull().default(0),
    igstPaise: bigint("igst_paise", { mode: "number" }).notNull().default(0),
    cessPaise: bigint("cess_paise", { mode: "number" }).notNull().default(0),
    totalPaise: bigint("total_paise", { mode: "number" }).notNull(),
    itcAvailable: boolean("itc_available"),
    irn: text("irn"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("gst_portal_invoices_unique").on(t.shopId, t.returnType, t.period, t.counterpartyGstin, t.docType, sql`upper(${t.invoiceNo})`),
    index("gst_portal_invoices_lookup_idx").on(t.shopId, t.counterpartyGstin),
  ],
);
export type GstPortalInvoice = typeof gstPortalInvoices.$inferSelect;

/** Latest reconciliation per shop and period: one row per invoice on either side. */
export const gstReconItems = pgTable(
  "gst_recon_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id").notNull().references(() => shops.id, { onDelete: "cascade" }),
    period: text("period").notNull(),
    status: text("status", { enum: RECON_STATUSES }).notNull(),
    portalInvoiceId: uuid("portal_invoice_id").references(() => gstPortalInvoices.id, { onDelete: "cascade" }),
    purchaseInvoiceId: uuid("purchase_invoice_id").references(() => accPurchaseInvoices.id, { onDelete: "cascade" }),
    supplierGstin: text("supplier_gstin"),
    invoiceNo: text("invoice_no").notNull(),
    invoiceDate: date("invoice_date"),
    booksTotalPaise: bigint("books_total_paise", { mode: "number" }),
    portalTotalPaise: bigint("portal_total_paise", { mode: "number" }),
    booksTaxPaise: bigint("books_tax_paise", { mode: "number" }),
    portalTaxPaise: bigint("portal_tax_paise", { mode: "number" }),
    note: text("note"),
    runAt: timestamp("run_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("gst_recon_items_shop_period_idx").on(t.shopId, t.period, t.status)],
);
export type GstReconItem = typeof gstReconItems.$inferSelect;

/** Who changed what in the books: old and new value, never a silent overwrite. */
export const accChangeLog = pgTable(
  "acc_change_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id").notNull().references(() => shops.id, { onDelete: "cascade" }),
    entityType: text("entity_type").notNull(),
    entityId: uuid("entity_id").notNull(),
    action: text("action").notNull(),
    /** Field-level differences: { field, old, new }[] (lines as "lines[3].qty"). */
    changes: jsonb("changes").$type<{ field: string; old: unknown; new: unknown }[]>().notNull().default([]),
    snapshot: jsonb("snapshot").$type<Record<string, unknown>>(),
    reason: text("reason"),
    actorId: uuid("actor_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("acc_change_log_entity_idx").on(t.entityType, t.entityId, t.createdAt), index("acc_change_log_shop_idx").on(t.shopId, t.createdAt)],
);

/** GST due-date reminders already sent (one per shop, return, period and kind). */
export const gstReminders = pgTable(
  "gst_reminders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id").notNull().references(() => shops.id, { onDelete: "cascade" }),
    returnType: text("return_type").notNull(),
    period: text("period").notNull(),
    dueDate: date("due_date").notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("gst_reminders_unique").on(t.shopId, t.returnType, t.period)],
);

/* ------------------------------------------- bulk product upload (0077)
 * docs/product-import-2026-10. A shop owner (or an operator/admin for any
 * shop) uploads one spreadsheet — an Amazon Seller Central inventory template,
 * the GoKesari simple template or a CSV — and the rows create or update the
 * shop's listings and set its stock. Additive only: every existing flow
 * (manual add, add-by-category, the Excel price upload) is untouched.
 */
export const productImportJobs = pgTable(
  "product_import_jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "cascade" }),
    /** Who uploaded (an owner, operator or admin). */
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    actorRole: userRoleEnum("actor_role"),
    fileName: text("file_name").notNull(),
    /** sha256 of the file — an identical re-upload is flagged "already imported on …". */
    fileHash: text("file_hash").notNull(),
    fileSizeBytes: integer("file_size_bytes").notNull(),
    /** Where the file is kept when not in `file_data` (reserved; files are kept in the row today). */
    filePath: text("file_path"),
    /** The uploaded file, until it is purged after the retention period. */
    fileData: bytea("file_data"),
    sourceFormat: text("source_format", { enum: IMPORT_SOURCE_FORMATS }),
    /** The sheet the rows were read from, and its header (in order) for the result report. */
    sheetName: text("sheet_name"),
    columns: jsonb("columns").$type<{ label: string; key: string | null }[]>().notNull().default([]),
    inventoryMode: text("inventory_mode", { enum: INVENTORY_MODES }).notNull().default("SET"),
    status: text("status", { enum: IMPORT_JOB_STATUSES }).notNull().default("uploaded"),
    counts: jsonb("counts").$type<ImportCounts>().notNull().default(sql`'{}'::jsonb`),
    /** File-level notes (sheet chosen, header rows found, rows over the limit…). */
    messages: text("messages").array().notNull().default(sql`'{}'::text[]`),
    errorMessage: text("error_message"),
    /** Image downloads after the commit: queued → running → done. */
    imagesStatus: text("images_status", { enum: ["none", "queued", "running", "done"] }).notNull().default("none"),
    lastProgressAt: timestamp("last_progress_at", { withTimezone: true }),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    /** Set when the file and staged rows were deleted after the retention period. */
    purgedAt: timestamp("purged_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("product_import_jobs_shop_idx").on(t.shopId, t.createdAt),
    index("product_import_jobs_hash_idx").on(t.shopId, t.fileHash),
    index("product_import_jobs_status_idx").on(t.status, t.createdAt),
  ],
);
export type ProductImportJob = typeof productImportJobs.$inferSelect;

/** One data row of an uploaded file: verbatim cells, what was read from them, the plan and the outcome. */
export const productImportRows = pgTable(
  "product_import_rows",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    jobId: uuid("job_id")
      .notNull()
      .references(() => productImportJobs.id, { onDelete: "cascade" }),
    /** The row number in the sheet (1-based, as Excel shows it). */
    rowNumber: integer("row_number").notNull(),
    sku: text("sku"),
    /** Every cell of the row, keyed by column — nothing in the file is lost. */
    rawJson: jsonb("raw_json").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    /** Normalised fields and the grouped attributes. */
    parsedJson: jsonb("parsed_json").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    action: text("action", { enum: IMPORT_ROW_ACTIONS }).notNull().default("UPSERT"),
    matchType: text("match_type", { enum: IMPORT_MATCH_TYPES }),
    productId: uuid("product_id").references(() => products.id, { onDelete: "set null" }),
    listingId: uuid("listing_id").references(() => shopProducts.id, { onDelete: "set null" }),
    plan: jsonb("plan").$type<ImportRowPlan>(),
    status: text("status", { enum: IMPORT_ROW_STATUSES }).notNull().default("ready"),
    /** Warnings and, for a failed row, the reason. */
    messages: text("messages").array().notNull().default(sql`'{}'::text[]`),
    /** Rows merged into this one (same SKU earlier in the file). */
    mergedRows: integer("merged_rows").array().notNull().default(sql`'{}'::integer[]`),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("product_import_rows_row_unique").on(t.jobId, t.rowNumber),
    index("product_import_rows_status_idx").on(t.jobId, t.status),
  ],
);
export type ProductImportRow = typeof productImportRows.$inferSelect;

/**
 * A shop's photo gallery (owner, 13-Dec-2026): the photos shown on the shop's page (event decoration, the shop
 * front, past work). `url` is an uploaded image (/api/images/<id>) or a file shipped with the app.
 */
export const shopGalleryPhotos = pgTable(
  "shop_gallery_photos",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    caption: text("caption"),
    sortOrder: integer("sort_order").notNull().default(0),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("shop_gallery_photos_shop_idx").on(t.shopId, t.sortOrder)],
);
export type ShopGalleryPhoto = typeof shopGalleryPhotos.$inferSelect;

/**
 * Per-listing data a spreadsheet carries that shop_products has no column for:
 * the shop's own SKU, the MRP for this shop (never written to the master), a
 * scheduled sale, lead time, condition, gift options and every other cell of
 * the row (attributes). One row per listing, written by the bulk upload.
 */
export const shopListingDetails = pgTable(
  "shop_listing_details",
  {
    shopProductId: uuid("shop_product_id")
      .primaryKey()
      .references(() => shopProducts.id, { onDelete: "cascade" }),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "cascade" }),
    sellerSku: text("seller_sku"),
    mrpPaise: bigint("mrp_paise", { mode: "number" }),
    salePricePaise: bigint("sale_price_paise", { mode: "number" }),
    saleStartsOn: date("sale_starts_on"),
    saleEndsOn: date("sale_ends_on"),
    handlingDays: integer("handling_days"),
    restockOn: date("restock_on"),
    alwaysAvailable: boolean("always_available"),
    itemCondition: text("item_condition"),
    conditionNote: text("condition_note"),
    giftWrap: boolean("gift_wrap"),
    giftMessage: boolean("gift_message"),
    attributes: jsonb("attributes").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    lastImportJobId: uuid("last_import_job_id").references(() => productImportJobs.id, { onDelete: "set null" }),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // One listing per SKU in a shop (case-insensitive).
    uniqueIndex("shop_listing_details_sku_unique")
      .on(t.shopId, sql`lower(${t.sellerSku})`)
      .where(sql`${t.sellerSku} IS NOT NULL`),
    check(
      "shop_listing_details_money_non_negative",
      sql`(${t.mrpPaise} IS NULL OR ${t.mrpPaise} >= 0) AND (${t.salePricePaise} IS NULL OR ${t.salePricePaise} >= 0)`,
    ),
  ],
);
export type ShopListingDetails = typeof shopListingDetails.$inferSelect;

/** Where an owner is in "Set up your shop's products", so they can leave and resume. */
export const shopProductSetup = pgTable(
  "shop_product_setup",
  {
    shopId: uuid("shop_id")
      .primaryKey()
      .references(() => shops.id, { onDelete: "cascade" }),
    step: smallint("step").notNull().default(1),
    /** Products added to the master after this are shown as "New products available". */
    newProductsSeenAt: timestamp("new_products_seen_at", { withTimezone: true }),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check("shop_product_setup_step_range", sql`${t.step} BETWEEN 1 AND 3`)],
);

/** One Excel / CSV upload of the setup flow: checked first, applied only after the owner confirms. */
export const shopBulkUploads = pgTable(
  "shop_bulk_uploads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "cascade" }),
    uploadedBy: uuid("uploaded_by").references(() => users.id, { onDelete: "set null" }),
    fileName: text("file_name").notNull(),
    fileSha256: text("file_sha256").notNull(),
    /** Kept only until the file has been read. */
    fileData: bytea("file_data"),
    status: text("status").$type<"CHECKING" | "READY" | "REJECTED" | "APPLYING" | "DONE" | "CANCELLED" | "FAILED">().notNull().default("CHECKING"),
    counts: jsonb("counts").$type<Record<string, number>>().notNull().default(sql`'{}'::jsonb`),
    /** The rows to apply; cleared once applied. */
    plan: jsonb("plan").$type<unknown[]>(),
    errors: jsonb("errors").$type<unknown[]>().notNull().default(sql`'[]'::jsonb`),
    headers: jsonb("headers").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    failure: text("failure"),
    pauseConfirmed: boolean("pause_confirmed").notNull().default(false),
    totalRows: integer("total_rows").notNull().default(0),
    appliedRows: integer("applied_rows").notNull().default(0),
    result: jsonb("result").$type<Record<string, number>>(),
    lastProgressAt: timestamp("last_progress_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [
    index("shop_bulk_uploads_shop_idx").on(t.shopId, t.createdAt.desc()),
    index("shop_bulk_uploads_hash_idx").on(t.shopId, t.fileSha256),
    check("shop_bulk_uploads_status_known", sql`${t.status} IN ('CHECKING', 'READY', 'REJECTED', 'APPLYING', 'DONE', 'CANCELLED', 'FAILED')`),
  ],
);
export type ShopBulkUpload = typeof shopBulkUploads.$inferSelect;

/**
 * Lossless product attributes from a bulk upload, one row per master product:
 * brand, model, dimensions, compliance and every other column, grouped by the
 * template's section headers. Written when an upload creates the product;
 * never changes a master field.
 */
export const productAttributes = pgTable("product_attributes", {
  productId: uuid("product_id")
    .primaryKey()
    .references(() => products.id, { onDelete: "cascade" }),
  attributes: jsonb("attributes").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
  sourceImportJobId: uuid("source_import_job_id").references(() => productImportJobs.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
export type ProductAttributes = typeof productAttributes.$inferSelect;


/* >>> batch-2026-10 WS-A (payments, OTP, reference prices) — tables below this line only */

/*
 * Direct online payment (F1.7.3 / F1.8.4, docs/payments-gateway-2026-10.md).
 * Status / purpose / gateway values mirror src/lib/payment-intent-states.ts
 * (kept inline so this file gains no new import). All customer-owned.
 */

/** One gateway payment for one purpose (an order, an order group, a shop's registration fee). */
export const paymentIntents = pgTable(
  "payment_intents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    purpose: text("purpose", { enum: ["ORDER", "ORDER_GROUP", "SHOP_REGISTRATION_FEE", "SUPPORT_SERVICE", "TERRITORY_FEE", "CONSULT_BOOKING", "HEALTH_RX_ORDER", "HEALTH_RENTAL", "HEALTH_PRIME", "FRANCHISE_FEE", "DEALER_JOINING_FEE", "SHOP_MEMBERSHIP_RENEWAL", "WALLET_TOPUP", "SHOP_WALLET_TOPUP" /* 0203 PAY-2 */, "SHOP_REGISTRATION_DRAFT_FEE" /* 0217 onboarding v2 */] }).notNull(),
    /** The order id, order-group id or shop id — a plain UUID (no FK: the purposes point at different tables). */
    referenceId: uuid("reference_id").notNull(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    amountPaise: bigint("amount_paise", { mode: "number" }).notNull(),
    /** Sum of SUCCESS refunds. */
    refundedPaise: bigint("refunded_paise", { mode: "number" }).notNull().default(0),
    currency: text("currency").notNull().default("INR"),
    status: text("status", {
      enum: ["CREATED", "PENDING", "AUTHORIZED", "CAPTURED", "PARTIALLY_REFUNDED", "REFUNDED", "FAILED", "EXPIRED"],
    })
      .notNull()
      .default("CREATED"),
    gateway: text("gateway", { enum: ["SANDBOX", "CASHFREE", "RAZORPAY", "PHONEPE", "HDFC"] }).notNull(),
    mode: text("mode", { enum: ["CHECKOUT", "LINK"] }).notNull().default("CHECKOUT"),
    /** Our id for the attempt at the gateway (its "order id"); derived from this row's id. */
    merchantOrderId: text("merchant_order_id").notNull(),
    gatewayOrderId: text("gateway_order_id"),
    gatewayPaymentId: text("gateway_payment_id"),
    /** Same key → same intent: a customer can never be charged twice for one order. */
    idempotencyKey: text("idempotency_key").notNull(),
    checkoutKind: text("checkout_kind", { enum: ["HOSTED_URL", "SDK_SESSION"] }),
    checkoutUrl: text("checkout_url"),
    /** SDK session token (Cashfree payment_session_id, Razorpay order id). Never card data. */
    checkoutToken: text("checkout_token"),
    linkUrl: text("link_url"),
    method: text("method", { enum: ["UPI", "CARD", "NETBANKING", "WALLET"] }),
    description: text("description").notNull(),
    returnPath: text("return_path"),
    failureReason: text("failure_reason"),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    capturedAt: timestamp("captured_at", { withTimezone: true }),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    lastReconciledAt: timestamp("last_reconciled_at", { withTimezone: true }),
    reconcileAttempts: integer("reconcile_attempts").notNull().default(0),
    /**
     * PAY-SM (0201, docs/payment-settlement-states-2026-11.md): after the money is taken. NULL = not yet
     * confirmed; RECONCILED = the gateway's status check confirmed the capture; CHARGEBACK = disputed by the
     * customer's bank (payment_chargebacks). Apart from `status`, which refunds and reports read.
     */
    settlementState: text("settlement_state", { enum: ["RECONCILED", "CHARGEBACK"] }),
    reconciledAt: timestamp("reconciled_at", { withTimezone: true }),
    settlementCheckedAt: timestamp("settlement_checked_at", { withTimezone: true }),
    settlementChecks: integer("settlement_checks").notNull().default(0),
    metadata: jsonb("metadata").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("payment_intents_idempotency_key_uq").on(t.idempotencyKey),
    uniqueIndex("payment_intents_merchant_order_uq").on(t.merchantOrderId),
    index("payment_intents_reference_idx").on(t.purpose, t.referenceId, t.createdAt),
    index("payment_intents_status_idx").on(t.status, t.createdAt),
    index("payment_intents_gateway_order_idx").on(t.gateway, t.gatewayOrderId),
    index("payment_intents_user_idx").on(t.userId, t.createdAt),
    check("payment_intents_amount_positive", sql`${t.amountPaise} > 0`),
    check("payment_intents_refund_within_amount", sql`${t.refundedPaise} >= 0 AND ${t.refundedPaise} <= ${t.amountPaise}`),
  ],
);
export type PaymentIntentRow = typeof paymentIntents.$inferSelect;

/** Status history of an intent — one row per move, with what caused it. */
export const paymentIntentEvents = pgTable(
  "payment_intent_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    intentId: uuid("intent_id")
      .notNull()
      .references(() => paymentIntents.id, { onDelete: "cascade" }),
    fromStatus: text("from_status"),
    toStatus: text("to_status").notNull(),
    /** API (our call), WEBHOOK, RECONCILE (job), REFUND, SYSTEM. */
    source: text("source").notNull(),
    note: text("note"),
    webhookEventId: uuid("webhook_event_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("payment_intent_events_intent_idx").on(t.intentId, t.createdAt)],
);

/** Every webhook delivery, verified or not. (gateway, event_id) is the processing idempotency key. */
export const paymentWebhookEvents = pgTable(
  "payment_webhook_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    gateway: text("gateway").notNull(),
    eventId: text("event_id").notNull(),
    kind: text("kind"),
    signatureOk: boolean("signature_ok").notNull(),
    intentId: uuid("intent_id").references(() => paymentIntents.id, { onDelete: "set null" }),
    processedAt: timestamp("processed_at", { withTimezone: true }),
    /** PROCESSED, DUPLICATE, BAD_SIGNATURE, UNKNOWN_INTENT, NO_CHANGE, AMOUNT_MISMATCH, ERROR, ... */
    outcome: text("outcome"),
    error: text("error"),
    rawPayload: jsonb("raw_payload").$type<unknown>(),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("payment_webhook_events_gateway_event_uq").on(t.gateway, t.eventId),
    index("payment_webhook_events_intent_idx").on(t.intentId),
    index("payment_webhook_events_received_idx").on(t.receivedAt),
  ],
);

/** Refunds to the original payment method, through the gateway. */
export const paymentRefunds = pgTable(
  "payment_refunds",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    intentId: uuid("intent_id")
      .notNull()
      .references(() => paymentIntents.id, { onDelete: "cascade" }),
    /** Our refund id at the gateway (its idempotency key). */
    merchantRefundId: text("merchant_refund_id").notNull(),
    /** The caller's key: one refund per key. */
    idempotencyKey: text("idempotency_key").notNull(),
    amountPaise: bigint("amount_paise", { mode: "number" }).notNull(),
    status: text("status", { enum: ["PENDING", "SUCCESS", "FAILED"] }).notNull().default("PENDING"),
    gatewayRefundId: text("gateway_refund_id"),
    reason: text("reason").notNull(),
    /** The order this refund is for, when the intent paid several (order group). Plain UUID. */
    orderId: uuid("order_id"),
    /** When the refund was sent to the gateway. Null: queued (asked for inside another transaction); the reconciliation job sends it. */
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    failureReason: text("failure_reason"),
    pollAttempts: integer("poll_attempts").notNull().default(0),
    settledAt: timestamp("settled_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("payment_refunds_merchant_refund_uq").on(t.merchantRefundId),
    uniqueIndex("payment_refunds_idempotency_key_uq").on(t.idempotencyKey),
    index("payment_refunds_intent_idx").on(t.intentId),
    index("payment_refunds_status_idx").on(t.status, t.createdAt),
    check("payment_refunds_amount_positive", sql`${t.amountPaise} > 0`),
  ],
);
export type PaymentRefundRow = typeof paymentRefunds.$inferSelect;

/** PAY-SM (0201): one row per gateway dispute / chargeback, kept current from the gateway's webhooks. */
export const paymentChargebacks = pgTable(
  "payment_chargebacks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    gateway: text("gateway").notNull(),
    gatewayDisputeId: text("gateway_dispute_id").notNull(),
    /** Null when the disputed payment is not one of our payment intents (e.g. a wallet top-up). */
    intentId: uuid("intent_id").references(() => paymentIntents.id, { onDelete: "set null" }),
    gatewayOrderId: text("gateway_order_id"),
    gatewayPaymentId: text("gateway_payment_id"),
    /** The gateway's kind: DISPUTE, CHARGEBACK, RETRIEVAL, PRE_ARBITRATION, ARBITRATION … */
    disputeType: text("dispute_type"),
    /** The gateway's own status word, as last received. */
    gatewayStatus: text("gateway_status").notNull(),
    outcome: text("outcome", { enum: ["OPEN", "WON", "LOST", "CLOSED"] }).notNull().default("OPEN"),
    amountPaise: bigint("amount_paise", { mode: "number" }).notNull(),
    reasonCode: text("reason_code"),
    reason: text("reason"),
    /** The deadline to send evidence to the gateway. */
    respondBy: timestamp("respond_by", { withTimezone: true }),
    openedAt: timestamp("opened_at", { withTimezone: true }),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    /** The gateway's time of the newest event applied (older redeliveries do not overwrite it). */
    lastEventAt: timestamp("last_event_at", { withTimezone: true }).notNull(),
    lastWebhookEventId: uuid("last_webhook_event_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("payment_chargebacks_gateway_dispute_uq").on(t.gateway, t.gatewayDisputeId),
    index("payment_chargebacks_intent_idx").on(t.intentId),
    index("payment_chargebacks_open_idx").on(t.outcome, t.respondBy),
    check("payment_chargebacks_amount_check", sql`${t.amountPaise} >= 0`),
  ],
);
export type PaymentChargebackRow = typeof paymentChargebacks.$inferSelect;

/**
 * The sandbox gateway's own ledger (tests and staging only): what a real
 * gateway would hold on its side. Kept in the database so a staging site with
 * several instances, or a restart, sees the same sandbox state.
 */
export const paymentSandboxOrders = pgTable("payment_sandbox_orders", {
  gatewayOrderId: text("gateway_order_id").primaryKey(),
  merchantOrderId: text("merchant_order_id").notNull().unique(),
  kind: text("kind", { enum: ["ORDER", "LINK"] }).notNull().default("ORDER"),
  amountPaise: bigint("amount_paise", { mode: "number" }).notNull(),
  status: text("status", { enum: ["CREATED", "PENDING", "AUTHORIZED", "CAPTURED", "FAILED", "EXPIRED"] })
    .notNull()
    .default("CREATED"),
  paymentId: text("payment_id"),
  method: text("method"),
  failureReason: text("failure_reason"),
  /** [{ merchantRefundId, gatewayRefundId, amountPaise, status }] */
  refunds: jsonb("refunds")
    .$type<{ merchantRefundId: string; gatewayRefundId: string; amountPaise: number; status: "PENDING" | "SUCCESS" | "FAILED" }[]>()
    .notNull()
    .default(sql`'[]'::jsonb`),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
export type PaymentSandboxOrder = typeof paymentSandboxOrders.$inferSelect;

/* <<< end WS-A */

/* >>> batch-2026-10 WS-B (dispatch, QR pickup, navigation) — tables below this line only */

/**
 * F3.3.2 (GAP-004): a single rider offer nobody accepted in
 * `dispatchBroadcast.singleOfferSeconds` is broadcast to every eligible rider
 * within a radius that widens step by step (rule dispatchBroadcast). One OPEN
 * broadcast per order; the first rider to accept wins it (a conditional
 * UPDATE on this row is the lock), everyone else's recipient row becomes
 * TAKEN_BY_OTHER. Customer database, with the order and its delivery row.
 */
export const deliveryOfferBroadcasts = pgTable(
  "delivery_offer_broadcasts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    deliveryOrderId: uuid("delivery_order_id")
      .notNull()
      .references(() => deliveryOrders.id, { onDelete: "cascade" }),
    status: text("status", { enum: ["OPEN", "TAKEN", "EXPIRED", "CANCELLED"] }).notNull().default("OPEN"),
    /** Index into the rule's radii in force for this step (0 = first radius). */
    step: integer("step").notNull().default(0),
    /** The current broadcast radius around the shop, metres. */
    radiusM: integer("radius_m").notNull(),
    /** The rider who held the single offer before the broadcast (platform delivery_partners id). */
    originalPartnerId: uuid("original_partner_id").references(() => deliveryPartners.id, { onDelete: "set null" }),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    /** When the sweep widens the radius next (or, on the last step, expires the broadcast). */
    nextStepAt: timestamp("next_step_at", { withTimezone: true }).notNull(),
    winnerPartnerId: uuid("winner_partner_id").references(() => deliveryPartners.id, { onDelete: "set null" }),
    takenAt: timestamp("taken_at", { withTimezone: true }),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    closeReason: text("close_reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("delivery_offer_broadcasts_open_order_unique").on(t.orderId).where(sql`${t.status} = 'OPEN'`),
    index("delivery_offer_broadcasts_status_next_idx").on(t.status, t.nextStepAt),
    index("delivery_offer_broadcasts_delivery_idx").on(t.deliveryOrderId),
  ],
);
export type DeliveryOfferBroadcast = typeof deliveryOfferBroadcasts.$inferSelect;

/** F3.3.2: each rider a broadcast reached, at which radius step, and how it ended for them. */
export const deliveryOfferRecipients = pgTable(
  "delivery_offer_recipients",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    broadcastId: uuid("broadcast_id")
      .notNull()
      .references(() => deliveryOfferBroadcasts.id, { onDelete: "cascade" }),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    deliveryOrderId: uuid("delivery_order_id")
      .notNull()
      .references(() => deliveryOrders.id, { onDelete: "cascade" }),
    deliveryPartnerId: uuid("delivery_partner_id")
      .notNull()
      .references(() => deliveryPartners.id, { onDelete: "cascade" }),
    radiusStep: integer("radius_step").notNull(),
    /** Rider → shop, straight line, when the offer went out. */
    distanceToShopKm: text("distance_to_shop_km"),
    offeredAt: timestamp("offered_at", { withTimezone: true }).notNull().defaultNow(),
    /** First time the rider's dashboard showed the offer. */
    seenAt: timestamp("seen_at", { withTimezone: true }),
    outcome: text("outcome", { enum: ["OFFERED", "TAKEN_BY_OTHER", "ACCEPTED", "EXPIRED", "DECLINED"] })
      .notNull()
      .default("OFFERED"),
    outcomeAt: timestamp("outcome_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("delivery_offer_recipients_broadcast_partner_unique").on(t.broadcastId, t.deliveryPartnerId),
    index("delivery_offer_recipients_partner_idx").on(t.deliveryPartnerId, t.outcome),
  ],
);
export type DeliveryOfferRecipient = typeof deliveryOfferRecipients.$inferSelect;

/**
 * F4.1.3 (GAP-001): the signed pickup QR shown on the shop's order and packing
 * slip. Only a hash of the nonce is stored (the nonce itself is re-derived
 * from the row id with the server secret to redraw the QR); single-use —
 * consumed_at is set in the pickup transaction, a second scan is refused.
 */
export const deliveryPickupTokens = pgTable(
  "delivery_pickup_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    nonceHash: text("nonce_hash").notNull(),
    issuedAt: timestamp("issued_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
    consumedByPartnerId: uuid("consumed_by_partner_id").references(() => deliveryPartners.id, { onDelete: "set null" }),
    consumedDeliveryOrderId: uuid("consumed_delivery_order_id").references(() => deliveryOrders.id, { onDelete: "set null" }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("delivery_pickup_tokens_live_order_unique")
      .on(t.orderId)
      .where(sql`${t.consumedAt} IS NULL AND ${t.revokedAt} IS NULL`),
    uniqueIndex("delivery_pickup_tokens_nonce_unique").on(t.nonceHash),
  ],
);
export type DeliveryPickupToken = typeof deliveryPickupTokens.$inferSelect;

/** F4.1.3: every pickup scan (and code fallback after a failed scan) — when, where, by whom, with what result. */
export const deliveryPickupScans = pgTable(
  "delivery_pickup_scans",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Null when the scanned text was not a readable GoKesari pickup QR. */
    orderId: uuid("order_id").references(() => orders.id, { onDelete: "cascade" }),
    deliveryOrderId: uuid("delivery_order_id").references(() => deliveryOrders.id, { onDelete: "set null" }),
    deliveryPartnerId: uuid("delivery_partner_id").references(() => deliveryPartners.id, { onDelete: "set null" }),
    tokenId: uuid("token_id").references(() => deliveryPickupTokens.id, { onDelete: "set null" }),
    method: text("method", { enum: ["QR"] }).notNull().default("QR"),
    outcome: text("outcome", {
      enum: ["SUCCESS", "MALFORMED", "BAD_SIGNATURE", "EXPIRED", "ALREADY_USED", "WRONG_RIDER", "WRONG_ORDER", "NOT_READY", "DISABLED", "NO_GPS"],
    }).notNull(),
    latitude: text("latitude"),
    longitude: text("longitude"),
    accuracyM: integer("accuracy_m"),
    scannedAt: timestamp("scanned_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("delivery_pickup_scans_delivery_idx").on(t.deliveryOrderId), index("delivery_pickup_scans_order_idx").on(t.orderId)],
);
export type DeliveryPickupScan = typeof deliveryPickupScans.$inferSelect;

/* <<< end WS-B */

/* >>> batch-2026-10 WS-C (cancellation fee, refunds, help desk) — tables below this line only */

/*
 * F6.1.3 (NEW-006, D10): a shop's own after-packing cancellation fee, within
 * the admin's limits (rule afterPackingCancellation). Seller database: it is a
 * shop setting. One row per shop; no row = the platform default.
 */
export const shopCancellationFeeSettings = pgTable(
  "shop_cancellation_fee_settings",
  {
    shopId: uuid("shop_id")
      .primaryKey()
      .references(() => shops.id, { onDelete: "cascade" }),
    /** The shop charges the fee (false = never charge it for this shop). */
    enabled: boolean("enabled").notNull().default(true),
    feeType: text("fee_type").$type<"FLAT" | "PERCENT">().notNull().default("FLAT"),
    feePaise: bigint("fee_paise", { mode: "number" }).notNull().default(0),
    /** Basis points of the goods subtotal (1000 = 10%), for PERCENT. */
    feeBp: integer("fee_bp").notNull().default(0),
    /** Most the fee may be, whatever the percentage gives (null = the admin's maximum). */
    capPaise: bigint("cap_paise", { mode: "number" }),
    /** Platform user id (cross-database: no foreign key). */
    updatedBy: uuid("updated_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("shop_cancellation_fee_type_valid", sql`${t.feeType} IN ('FLAT', 'PERCENT')`),
    check(
      "shop_cancellation_fee_non_negative",
      sql`${t.feePaise} >= 0 AND ${t.feeBp} >= 0 AND ${t.feeBp} <= 10000 AND (${t.capPaise} IS NULL OR ${t.capPaise} >= 0)`,
    ),
  ],
);
export type ShopCancellationFeeSetting = typeof shopCancellationFeeSettings.$inferSelect;

/**
 * Charges kept from an order's refund (the order ledger of deductions): today
 * the after-packing cancellation fee. Each charge is also journaled in
 * finance_ledger_entries. Customer database (everything after an order).
 */
export const orderCharges = pgTable(
  "order_charges",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    kind: text("kind").$type<"AFTER_PACKING_CANCELLATION_FEE">().notNull(),
    amountPaise: bigint("amount_paise", { mode: "number" }).notNull(),
    /** Who the charge is for: the shop (paid in its next settlement) or the platform. */
    beneficiary: text("beneficiary").$type<"SHOP" | "PLATFORM">().notNull(),
    /** How it was worked out (fee type, rate, cap, source), as shown to the customer. */
    basis: jsonb("basis").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    financialAdjustmentId: uuid("financial_adjustment_id"),
    idempotencyKey: text("idempotency_key").notNull(),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("order_charges_idempotency_unique").on(t.idempotencyKey),
    index("order_charges_order_idx").on(t.orderId),
    check("order_charges_amount_positive", sql`${t.amountPaise} > 0`),
    check("order_charges_beneficiary_valid", sql`${t.beneficiary} IN ('SHOP', 'PLATFORM')`),
  ],
);
export type OrderCharge = typeof orderCharges.$inferSelect;

/**
 * F6.2.3 (GS-073): one refund of an order — how much, where it goes (the
 * GoKesari wallet, instant; or the original payment method through the
 * gateway), the itemised deductions, and its status.
 *   REQUESTED → PROCESSING → SUCCESS | FAILED
 */
export const orderRefunds = pgTable(
  "order_refunds",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    method: text("method").$type<"WALLET" | "ORIGINAL">().notNull(),
    /** How the order was paid: WALLET, ONLINE (gateway) or COD. */
    paymentChannel: text("payment_channel").$type<"WALLET" | "ONLINE" | "COD">().notNull(),
    status: text("status").$type<"REQUESTED" | "PROCESSING" | "SUCCESS" | "FAILED">().notNull().default("REQUESTED"),
    paidPaise: bigint("paid_paise", { mode: "number" }).notNull(),
    deductionsPaise: bigint("deductions_paise", { mode: "number" }).notNull().default(0),
    amountPaise: bigint("amount_paise", { mode: "number" }).notNull(),
    /** The itemised breakdown the customer was shown. */
    breakdown: jsonb("breakdown").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    reason: text("reason"),
    gatewayIntentId: text("gateway_intent_id"),
    gatewayRefundRef: text("gateway_refund_ref"),
    walletTransactionId: uuid("wallet_transaction_id"),
    /** Gateway attempts so far (ORIGINAL). */
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error"),
    /** The gateway refund failed and the amount went to the wallet instead. */
    fellBackToWallet: boolean("fell_back_to_wallet").notNull().default(false),
    idempotencyKey: text("idempotency_key").notNull(),
    requestedBy: uuid("requested_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("order_refunds_idempotency_unique").on(t.idempotencyKey),
    index("order_refunds_order_idx").on(t.orderId),
    index("order_refunds_status_idx").on(t.status),
    check("order_refunds_method_valid", sql`${t.method} IN ('WALLET', 'ORIGINAL')`),
    check("order_refunds_channel_valid", sql`${t.paymentChannel} IN ('WALLET', 'ONLINE', 'COD')`),
    check("order_refunds_status_valid", sql`${t.status} IN ('REQUESTED', 'PROCESSING', 'SUCCESS', 'FAILED')`),
    check("order_refunds_amounts_valid", sql`${t.amountPaise} >= 0 AND ${t.deductionsPaise} >= 0 AND ${t.paidPaise} >= 0`),
  ],
);
export type OrderRefund = typeof orderRefunds.$inferSelect;

/** The refund timeline shown to the customer: one row per status reached. */
export const orderRefundEvents = pgTable(
  "order_refund_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    refundId: uuid("refund_id")
      .notNull()
      .references(() => orderRefunds.id, { onDelete: "cascade" }),
    orderId: uuid("order_id").notNull(),
    status: text("status").$type<"REQUESTED" | "PROCESSING" | "SUCCESS" | "FAILED">().notNull(),
    note: text("note"),
    actorId: uuid("actor_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("order_refund_events_refund_idx").on(t.refundId, t.createdAt)],
);
export type OrderRefundEvent = typeof orderRefundEvents.$inferSelect;

/*
 * F6.3.3 (SM-006): help desk. One unified ticket for customers and shop
 * owners, raised from an order or the /support portal; worked by support at
 * /admin/support. Customer database (tickets follow orders). The statutory
 * grievance register (grievances) is kept; a new grievance also opens a
 * linked ticket (rule helpdesk.ticketForGrievances).
 */
export const supportTickets = pgTable(
  "support_tickets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** TKT-000123 — what the requester quotes back. */
    ticketNumber: text("ticket_number")
      .notNull()
      .default(sql`'TKT-' || lpad(nextval('support_ticket_seq')::text, 6, '0')`),
    /** Null only for a ticket opened from an anonymous grievance. */
    requesterId: uuid("requester_id").references(() => users.id, { onDelete: "set null" }),
    requesterRole: text("requester_role").notNull().default("CUSTOMER"),
    requesterName: text("requester_name"),
    requesterEmail: text("requester_email"),
    orderId: uuid("order_id").references(() => orders.id, { onDelete: "set null" }),
    /** The shop the ticket is about (seller database: no foreign key). */
    shopId: uuid("shop_id"),
    disputeId: uuid("dispute_id").references(() => orderDisputes.id, { onDelete: "set null" }),
    grievanceId: uuid("grievance_id").references(() => grievances.id, { onDelete: "set null" }),
    category: text("category").notNull(),
    subject: text("subject").notNull(),
    description: text("description").notNull(),
    status: text("status").notNull().default("OPEN"),
    priority: text("priority").notNull().default("NORMAL"),
    assignedToUserId: uuid("assigned_to_user_id").references(() => users.id, { onDelete: "set null" }),
    escalationLevel: integer("escalation_level").notNull().default(0),
    escalatedAt: timestamp("escalated_at", { withTimezone: true }),
    /** SLA clock (rule helpdesk), fixed when the ticket is received. */
    acknowledgeBy: timestamp("acknowledge_by", { withTimezone: true }).notNull(),
    resolveBy: timestamp("resolve_by", { withTimezone: true }).notNull(),
    acknowledgedAt: timestamp("acknowledged_at", { withTimezone: true }),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    ackBreachedAt: timestamp("ack_breached_at", { withTimezone: true }),
    resolveBreachedAt: timestamp("resolve_breached_at", { withTimezone: true }),
    reopenCount: integer("reopen_count").notNull().default(0),
    resolutionNote: text("resolution_note"),
    /* docs/rbac (0172): the Support Manager who owns the ticket, the brief's side statuses (the status CHECK is
     * unchanged), and the traceability links (change request, Operations task). All nullable. */
    managerUserId: uuid("manager_user_id"),
    subStatus: text("sub_status", { enum: ["PENDING_INFORMATION", "ON_HOLD", "REJECTED"] }),
    changeRequestId: uuid("change_request_id"),
    opsTaskId: uuid("ops_task_id"),
    raisedByStaff: boolean("raised_by_staff"),
    /* docs/flows-v3 (0221, flag flow_f17): a ticket the system opened for an event elsewhere — one per
     * (source, source_ref) — and the area dealer copied on a shop's ticket (read-only). All nullable. */
    source: text("source"),
    sourceRef: text("source_ref"),
    ccDealerUserId: uuid("cc_dealer_user_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("support_tickets_number_unique").on(t.ticketNumber),
    uniqueIndex("support_tickets_source_ref_unique").on(t.source, t.sourceRef).where(sql`${t.source} IS NOT NULL`),
    index("support_tickets_cc_dealer_idx").on(t.ccDealerUserId).where(sql`${t.ccDealerUserId} IS NOT NULL`),
    index("support_tickets_status_idx").on(t.status),
    index("support_tickets_requester_idx").on(t.requesterId),
    index("support_tickets_shop_idx").on(t.shopId),
    index("support_tickets_order_idx").on(t.orderId),
    index("support_tickets_assignee_idx").on(t.assignedToUserId),
    check(
      "support_tickets_status_valid",
      sql`${t.status} IN ('OPEN','ACKNOWLEDGED','IN_PROGRESS','AWAITING_CUSTOMER','AWAITING_SHOP','RESOLVED','CLOSED','REOPENED','ESCALATED')`,
    ),
    check("support_tickets_priority_valid", sql`${t.priority} IN ('LOW','NORMAL','HIGH','URGENT')`),
  ],
);
export type SupportTicket = typeof supportTickets.$inferSelect;

/** Replies (public) and internal notes (support only). */
export const supportTicketMessages = pgTable(
  "support_ticket_messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ticketId: uuid("ticket_id")
      .notNull()
      .references(() => supportTickets.id, { onDelete: "cascade" }),
    authorId: uuid("author_id").references(() => users.id, { onDelete: "set null" }),
    /** REQUESTER, SHOP or STAFF. */
    authorKind: text("author_kind").notNull(),
    body: text("body").notNull(),
    internal: boolean("internal").notNull().default(false),
    cannedReplyId: uuid("canned_reply_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("support_ticket_messages_ticket_idx").on(t.ticketId, t.createdAt)],
);
export type SupportTicketMessage = typeof supportTicketMessages.$inferSelect;

/** Files on a ticket (photo or PDF). Bytes are kept in the row (blob store "DB" mode). */
export const supportTicketAttachments = pgTable(
  "support_ticket_attachments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ticketId: uuid("ticket_id")
      .notNull()
      .references(() => supportTickets.id, { onDelete: "cascade" }),
    messageId: uuid("message_id").references(() => supportTicketMessages.id, { onDelete: "set null" }),
    uploadedBy: uuid("uploaded_by").references(() => users.id, { onDelete: "set null" }),
    fileName: text("file_name").notNull(),
    contentType: text("content_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    sha256: text("sha256").notNull(),
    /** Staff-only file (attached to an internal note). */
    internal: boolean("internal").notNull().default(false),
    data: bytea("data").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("support_ticket_attachments_ticket_idx").on(t.ticketId)],
);
export type SupportTicketAttachment = typeof supportTicketAttachments.$inferSelect;

/** Everything that happened to a ticket (status moves, assignment, escalation, SLA breaches). */
export const supportTicketEvents = pgTable(
  "support_ticket_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ticketId: uuid("ticket_id")
      .notNull()
      .references(() => supportTickets.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    fromStatus: text("from_status"),
    toStatus: text("to_status"),
    actorId: uuid("actor_id"),
    actorRole: text("actor_role"),
    note: text("note"),
    /** Shown to the requester (false for internal steps such as assignment). */
    public: boolean("public").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("support_ticket_events_ticket_idx").on(t.ticketId, t.createdAt)],
);
export type SupportTicketEvent = typeof supportTicketEvents.$inferSelect;

/** Ready-made replies support can insert (admin keeps the list). */
export const supportCannedReplies = pgTable(
  "support_canned_replies",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    category: text("category"),
    active: boolean("active").notNull().default(true),
    createdBy: uuid("created_by"),
    updatedBy: uuid("updated_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("support_canned_replies_active_idx").on(t.active)],
);
export type SupportCannedReply = typeof supportCannedReplies.$inferSelect;

/** Customer satisfaction, once per ticket, after it is closed. */
export const supportTicketCsat = pgTable(
  "support_ticket_csat",
  {
    ticketId: uuid("ticket_id")
      .primaryKey()
      .references(() => supportTickets.id, { onDelete: "cascade" }),
    rating: integer("rating").notNull(),
    comment: text("comment"),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check("support_ticket_csat_rating_range", sql`${t.rating} BETWEEN 1 AND 5`)],
);
export type SupportTicketCsat = typeof supportTicketCsat.$inferSelect;

/* <<< end WS-C */

/* >>> batch-2026-10 WS-D (operator-limited, product master data) — tables below this line only */

/**
 * F8.4.2 — an Operator-Limited onboarding: the owner's email-OTP consent, the
 * shop it produced and the registration-fee payment (link or in-session).
 * Seller DB; operator/owner ids and the payment intent live elsewhere (no FK).
 */
export const shopOnboardingSessions = pgTable(
  "shop_onboarding_sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    operatorId: uuid("operator_id").notNull(),
    ownerEmail: text("owner_email").notNull(),
    ownerUserId: uuid("owner_user_id"),
    status: text("status", {
      enum: ["OTP_SENT", "OWNER_VERIFIED", "SHOP_SUBMITTED", "FEE_PENDING", "FEE_PAID", "PENDING_ADMIN", "COMPLETED", "CANCELLED"],
    })
      .notNull()
      .default("OTP_SENT"),
    otpSentAt: timestamp("otp_sent_at", { withTimezone: true }).notNull().defaultNow(),
    otpVerifiedAt: timestamp("otp_verified_at", { withTimezone: true }),
    /** The owner's consent (a verified code) is good for submitting until then. */
    consentExpiresAt: timestamp("consent_expires_at", { withTimezone: true }),
    shopId: uuid("shop_id").references(() => shops.id, { onDelete: "set null" }),
    referralCode: text("referral_code"),
    feeMode: text("fee_mode", { enum: ["LINK", "CHECKOUT"] }),
    feeStatus: text("fee_status", { enum: ["NONE", "PENDING", "PAID", "FAILED", "EXPIRED", "WAIVED"] })
      .notNull()
      .default("NONE"),
    feeAmountPaise: bigint("fee_amount_paise", { mode: "number" }),
    feeIntentId: text("fee_intent_id"),
    feeLinkUrl: text("fee_link_url"),
    feeExpiresAt: timestamp("fee_expires_at", { withTimezone: true }),
    feeFailureReason: text("fee_failure_reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("shop_onboarding_sessions_operator_idx").on(t.operatorId, t.createdAt),
    uniqueIndex("shop_onboarding_sessions_shop_unique").on(t.shopId).where(sql`${t.shopId} IS NOT NULL`),
    index("shop_onboarding_sessions_fee_idx").on(t.feeStatus, t.feeExpiresAt),
  ],
);
export type ShopOnboardingSession = typeof shopOnboardingSessions.$inferSelect;

/** F9.1.2 — a manufacturer (brand owner) that uploads its own catalogue. Its records feed source `source_key` (mfr_<slug>). */
export const pmdManufacturerAccounts = pgTable(
  "pmd_manufacturer_accounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    brandNames: text("brand_names").array().notNull().default(sql`'{}'::text[]`),
    contactEmail: text("contact_email"),
    status: text("status", { enum: ["ACTIVE", "SUSPENDED"] }).notNull().default("ACTIVE"),
    sourceKey: text("source_key").notNull(),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("pmd_manufacturer_accounts_slug_unique").on(t.slug),
    uniqueIndex("pmd_manufacturer_accounts_source_unique").on(t.sourceKey),
  ],
);
export type PmdManufacturerAccount = typeof pmdManufacturerAccounts.$inferSelect;

/** Who may use a manufacturer's portal (/manufacturer). Users are platform rows: no FK. */
export const pmdManufacturerMembers = pgTable(
  "pmd_manufacturer_members",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => pmdManufacturerAccounts.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull(),
    role: text("role", { enum: ["OWNER", "UPLOADER"] }).notNull().default("UPLOADER"),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("pmd_manufacturer_members_unique").on(t.accountId, t.userId),
    index("pmd_manufacturer_members_user_idx").on(t.userId),
  ],
);

/** Bulk-upload API keys: only a SHA-256 hash is stored; the key is shown once. */
export const pmdManufacturerApiKeys = pgTable(
  "pmd_manufacturer_api_keys",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => pmdManufacturerAccounts.id, { onDelete: "cascade" }),
    label: text("label"),
    keyPrefix: text("key_prefix").notNull(),
    keyHash: text("key_hash").notNull(),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    useCount: integer("use_count").notNull().default(0),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokedBy: uuid("revoked_by"),
  },
  (t) => [
    uniqueIndex("pmd_manufacturer_api_keys_hash_unique").on(t.keyHash),
    index("pmd_manufacturer_api_keys_account_idx").on(t.accountId),
  ],
);
export type PmdManufacturerApiKey = typeof pmdManufacturerApiKeys.$inferSelect;

export const PMD_INGEST_JOB_KINDS = ["MANUFACTURER_UPLOAD", "MANUFACTURER_API", "GS1_DATAKART", "OPEN_FOOD_FACTS", "FEED"] as const;
export const PMD_INGEST_JOB_STATUSES = ["QUEUED", "RUNNING", "SUCCEEDED", "PARTIAL", "FAILED", "CANCELLED"] as const;

/** F9.1.4 — a batched, resumable import. `cursor` = last row number whose batch committed. */
export const pmdIngestJobs = pgTable(
  "pmd_ingest_jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    kind: text("kind", { enum: PMD_INGEST_JOB_KINDS }).notNull(),
    sourceKey: text("source_key").notNull(),
    manufacturerAccountId: uuid("manufacturer_account_id").references(() => pmdManufacturerAccounts.id, { onDelete: "set null" }),
    fileName: text("file_name"),
    status: text("status", { enum: PMD_INGEST_JOB_STATUSES }).notNull().default("QUEUED"),
    totalRows: integer("total_rows").notNull().default(0),
    validRows: integer("valid_rows").notNull().default(0),
    invalidRows: integer("invalid_rows").notNull().default(0),
    cursor: integer("cursor").notNull().default(0),
    batchSize: integer("batch_size").notNull().default(1000),
    processedRows: integer("processed_rows").notNull().default(0),
    stagedRows: integer("staged_rows").notNull().default(0),
    failedRows: integer("failed_rows").notNull().default(0),
    imagesStored: integer("images_stored").notNull().default(0),
    imagesFailed: integer("images_failed").notNull().default(0),
    batchesDone: integer("batches_done").notNull().default(0),
    runIds: bigint("run_ids", { mode: "number" }).array().notNull().default(sql`'{}'::bigint[]`),
    leaseOwner: text("lease_owner"),
    leaseUntil: timestamp("lease_until", { withTimezone: true }),
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error"),
    report: jsonb("report").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    createdBy: uuid("created_by"),
    createdVia: text("created_via").notNull().default("PORTAL"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("pmd_ingest_jobs_status_idx").on(t.status, t.createdAt),
    index("pmd_ingest_jobs_account_idx").on(t.manufacturerAccountId, t.createdAt),
  ],
);
export type PmdIngestJob = typeof pmdIngestJobs.$inferSelect;

/** The job's input, staged once: one row per file row, with its validation outcome. */
export const pmdIngestJobRows = pgTable(
  "pmd_ingest_job_rows",
  {
    jobId: uuid("job_id")
      .notNull()
      .references(() => pmdIngestJobs.id, { onDelete: "cascade" }),
    rowNumber: integer("row_number").notNull(),
    sourceProductId: text("source_product_id"),
    gtin14: text("gtin14"),
    /** The StagedProduct the pipeline receives (null for an invalid row). */
    payload: jsonb("payload").$type<Record<string, unknown>>(),
    /** The row as the file had it (for the error file). */
    raw: jsonb("raw").$type<Record<string, string>>(),
    status: text("status", { enum: ["VALID", "INVALID", "DUPLICATE", "STAGED", "FAILED"] }).notNull().default("VALID"),
    errorCode: text("error_code"),
    errorMessage: text("error_message"),
  },
  (t) => [primaryKey({ columns: [t.jobId, t.rowNumber] }), index("pmd_ingest_job_rows_status_idx").on(t.jobId, t.status)],
);

/** ObjectStore default adapter: bytes in the row (or on disk under MEDIA_DIR). */
export const pmdObjectBlobs = pgTable(
  "pmd_object_blobs",
  {
    key: text("key").primaryKey(),
    contentType: text("content_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    storage: text("storage", { enum: ["DB", "DISK"] }).notNull().default("DB"),
    storageKey: text("storage_key"),
    data: bytea("data"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check(
      "pmd_object_blobs_bytes_present",
      sql`(${t.storage} = 'DB' AND ${t.data} IS NOT NULL) OR (${t.storage} = 'DISK' AND ${t.storageKey} IS NOT NULL)`,
    ),
  ],
);

/** A product image fetched from a source URL, resized and kept in the object store. */
export const pmdImageAssets = pgTable(
  "pmd_image_assets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    gtin14: text("gtin14"),
    sourceProductId: text("source_product_id"),
    sourceKey: text("source_key"),
    sourceUrl: text("source_url").notNull(),
    objectStore: text("object_store"),
    objectKey: text("object_key"),
    width: integer("width"),
    height: integer("height"),
    sizeBytes: integer("size_bytes"),
    status: text("status", { enum: ["STORED", "FAILED"] }).notNull(),
    error: text("error"),
    jobId: uuid("job_id").references(() => pmdIngestJobs.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("pmd_image_assets_unique").on(t.sourceKey, t.sourceProductId, t.sourceUrl),
    index("pmd_image_assets_gtin_idx").on(t.gtin14),
  ],
);
export type PmdImageAsset = typeof pmdImageAssets.$inferSelect;

/** Licence attribution stored with each imported record (e.g. Open Food Facts, ODbL 1.0). */
export const pmdRecordAttributions = pgTable(
  "pmd_record_attributions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sourceKey: text("source_key").notNull(),
    sourceProductId: text("source_product_id").notNull(),
    gtin14: text("gtin14"),
    attribution: text("attribution").notNull(),
    licenceName: text("licence_name"),
    licenceUrl: text("licence_url"),
    recordUrl: text("record_url"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("pmd_record_attributions_unique").on(t.sourceKey, t.sourceProductId),
    index("pmd_record_attributions_gtin_idx").on(t.gtin14),
  ],
);

/* <<< end WS-D */

/* >>> batch-2026-10 WS-E (invoicing, payouts, statutory) — tables below this line only */

/*
 * F10.2.4 automated payouts (seller database). A payout cycle (every
 * payouts.cycleDays days) is itemised per shop in payout_cycle_lines; one
 * payout batch per cycle carries one payout item (transfer) per shop. The
 * order / adjustment / wallet ids in a line are plain UUIDs (they live in the
 * customer database), so no SQL foreign key crosses the split.
 */
export const PAYOUT_CYCLE_STATUSES = ["CLOSED", "BATCHED"] as const;
export const payoutCycles = pgTable(
  "payout_cycles",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** First day of the cycle (IST), inclusive. */
    cycleStart: date("cycle_start").notNull(),
    /** Day after the last day of the cycle (IST), exclusive. */
    cycleEnd: date("cycle_end").notNull(),
    cycleDays: integer("cycle_days").notNull(),
    status: text("status", { enum: PAYOUT_CYCLE_STATUSES }).notNull().default("CLOSED"),
    shopCount: integer("shop_count").notNull().default(0),
    netPayablePaise: bigint("net_payable_paise", { mode: "number" }).notNull().default(0),
    /** Things the close could not do (e.g. platform invoicing switched on without GoKesari's GSTIN). */
    warnings: jsonb("warnings").$type<string[]>().notNull().default([]),
    /** users.id (platform) — no SQL FK across the split; null when the scheduled job closed it. */
    closedBy: uuid("closed_by"),
    closedAt: timestamp("closed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("payout_cycles_start_unique").on(t.cycleStart)],
);
export type PayoutCycle = typeof payoutCycles.$inferSelect;

export const PAYOUT_LINE_TYPES = [
  "GOODS",
  "COMMISSION",
  "DELIVERY_CHARGE",
  "FEE_GST",
  "TCS",
  "TDS",
  "REFUND",
  "ADJUSTMENT",
  "PLATFORM_FEE",
  "PLATFORM_NOTE",
  "REGISTRATION_FEE",
  "WALLET_TOPUP",
  "CARRY_FORWARD",
  "SEC95_GST",
  /** 0229 (docs/fee-pay-later-2026-11): a "pay later" registration fee taken out of the payout. */
  "REGISTRATION_FEE_RECOVERY",
] as const;
export type PayoutLineType = (typeof PAYOUT_LINE_TYPES)[number];

/** One component of a shop's payout: + owed to the shop, − deducted. Informational lines carry 0. */
export const payoutCycleLines = pgTable(
  "payout_cycle_lines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    cycleId: uuid("cycle_id")
      .notNull()
      .references(() => payoutCycles.id, { onDelete: "cascade" }),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "cascade" }),
    lineType: text("line_type", { enum: PAYOUT_LINE_TYPES }).notNull(),
    /** order_financials, financial_adjustments, shop_wallet_transactions, payout_items, platform_invoices, statutory. */
    sourceType: text("source_type").notNull(),
    sourceId: text("source_id").notNull(),
    description: text("description").notNull(),
    /** Signed effect on the payout. */
    amountPaise: bigint("amount_paise", { mode: "number" }).notNull(),
    /** What a rate was applied to, and the rate (basis points), for statutory and fee lines. */
    basePaise: bigint("base_paise", { mode: "number" }),
    rateBp: integer("rate_bp"),
    /** Day the underlying supply / entry happened (IST) — the month of the TCS / TDS reports. */
    occurredOn: date("occurred_on").notNull(),
    meta: jsonb("meta").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // An order, refund or carried amount is counted in exactly one cycle.
    uniqueIndex("payout_cycle_lines_source_unique").on(t.lineType, t.sourceType, t.sourceId),
    index("payout_cycle_lines_cycle_shop_idx").on(t.cycleId, t.shopId),
    index("payout_cycle_lines_occurred_idx").on(t.lineType, t.occurredOn),
  ],
);
export type PayoutCycleLine = typeof payoutCycleLines.$inferSelect;

export const PAYOUT_BATCH_STATUSES = ["DRAFT", "APPROVED", "PROCESSING", "COMPLETED", "PARTIAL", "FAILED", "CANCELLED"] as const;
export type PayoutBatchStatus = (typeof PAYOUT_BATCH_STATUSES)[number];

export const payoutBatches = pgTable(
  "payout_batches",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    cycleId: uuid("cycle_id")
      .notNull()
      .references(() => payoutCycles.id, { onDelete: "cascade" }),
    status: text("status", { enum: PAYOUT_BATCH_STATUSES }).notNull().default("DRAFT"),
    /** BANK_FILE, SANDBOX, RAZORPAYX, CASHFREE — fixed when the batch is executed or its file exported. */
    provider: text("provider"),
    itemCount: integer("item_count").notNull().default(0),
    totalPaise: bigint("total_paise", { mode: "number" }).notNull().default(0),
    createdBy: uuid("created_by"),
    approvedBy: uuid("approved_by"),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    processingAt: timestamp("processing_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    fileExportedAt: timestamp("file_exported_at", { withTimezone: true }),
    fileChecksum: text("file_checksum"),
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("payout_batches_cycle_unique").on(t.cycleId).where(sql`${t.status} <> 'CANCELLED'`)],
);
export type PayoutBatch = typeof payoutBatches.$inferSelect;

export const PAYOUT_ITEM_STATUSES = ["PENDING", "ON_HOLD", "PROCESSING", "PAID", "FAILED", "REVERSED", "CARRIED_FORWARD"] as const;
export type PayoutItemStatus = (typeof PAYOUT_ITEM_STATUSES)[number];

export const payoutItems = pgTable(
  "payout_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    batchId: uuid("batch_id")
      .notNull()
      .references(() => payoutBatches.id, { onDelete: "cascade" }),
    cycleId: uuid("cycle_id")
      .notNull()
      .references(() => payoutCycles.id, { onDelete: "cascade" }),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "cascade" }),
    /** bank_accounts.id (platform) at the time the batch was drafted — no SQL FK across the split. */
    bankAccountId: uuid("bank_account_id"),
    amountPaise: bigint("amount_paise", { mode: "number" }).notNull(),
    /** Totals by line type, for the statement and the admin screen. */
    breakdown: jsonb("breakdown").$type<Record<string, number>>().notNull().default({}),
    status: text("status", { enum: PAYOUT_ITEM_STATUSES }).notNull().default("PENDING"),
    /** BANK_NOT_VERIFIED, BELOW_MINIMUM, NOT_POSITIVE. */
    holdReason: text("hold_reason"),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }),
    provider: text("provider"),
    providerRef: text("provider_ref"),
    /** 0186: the id the provider knows the current attempt by, saved before the request is sent. */
    providerTransferId: text("provider_transfer_id"),
    /** Bank reference of the transfer — recorded for every payment. */
    utr: text("utr"),
    /** Sent to the provider so a retried request never pays twice. */
    idempotencyKey: text("idempotency_key").notNull(),
    failureReason: text("failure_reason"),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    /** users.id of whoever marked it paid / failed by hand; null for a provider webhook. */
    markedBy: uuid("marked_by"),
    /** The cycle a held or reversed amount was carried into. */
    carriedIntoCycleId: uuid("carried_into_cycle_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("payout_items_batch_shop_unique").on(t.batchId, t.shopId),
    uniqueIndex("payout_items_idempotency_unique").on(t.idempotencyKey),
    uniqueIndex("payout_items_utr_unique").on(t.utr).where(sql`${t.utr} IS NOT NULL`),
    uniqueIndex("payout_items_provider_transfer_id_unique").on(t.providerTransferId).where(sql`${t.providerTransferId} IS NOT NULL`),
    index("payout_items_shop_idx").on(t.shopId, t.createdAt),
    index("payout_items_status_idx").on(t.status, t.nextAttemptAt),
  ],
);
export type PayoutItem = typeof payoutItems.$inferSelect;

/** Everything that happened to a batch or item, including every provider webhook (deduplicated by its event id). */
export const payoutEvents = pgTable(
  "payout_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    batchId: uuid("batch_id").references(() => payoutBatches.id, { onDelete: "cascade" }),
    itemId: uuid("item_id").references(() => payoutItems.id, { onDelete: "cascade" }),
    /** SYSTEM for our own steps, else the provider (SANDBOX, RAZORPAYX, CASHFREE). */
    source: text("source").notNull(),
    /** The provider's event id (webhooks), or our own key. */
    eventId: text("event_id").notNull(),
    type: text("type").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
    actorId: uuid("actor_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("payout_events_source_event_unique").on(t.source, t.eventId),
    index("payout_events_item_idx").on(t.itemId, t.createdAt),
  ],
);
export type PayoutEvent = typeof payoutEvents.$inferSelect;

/**
 * 0186: a correctly signed payout webhook that matched no payout yet (shop item, rider transfer or dealer
 * payout). It is answered 409 so the provider delivers it again; matched_at is set once it is applied.
 */
export const payoutWebhookParked = pgTable(
  "payout_webhook_parked",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    source: text("source").notNull(),
    eventId: text("event_id").notNull(),
    providerRef: text("provider_ref"),
    transferId: text("transfer_id"),
    status: text("status").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
    deliveries: integer("deliveries").notNull().default(1),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
    matchedAt: timestamp("matched_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("payout_webhook_parked_source_event_unique").on(t.source, t.eventId),
    index("payout_webhook_parked_open_idx").on(t.firstSeenAt).where(sql`${t.matchedAt} IS NULL`),
  ],
);
export type PayoutWebhookParked = typeof payoutWebhookParked.$inferSelect;

/*
 * F10.2.5 GoKesari's tax invoices to shops for its own fees (seller database:
 * GoKesari → shop finance documents, next to settlements and payouts).
 */
export const platformInvoiceCounters = pgTable(
  "platform_invoice_counters",
  {
    /** INVOICE, CREDIT_NOTE, DEBIT_NOTE. */
    series: text("series").notNull(),
    financialYear: text("financial_year").notNull(),
    lastNumber: integer("last_number").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.series, t.financialYear] })],
);

export const platformInvoices = pgTable(
  "platform_invoices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "restrict" }),
    cycleId: uuid("cycle_id").references(() => payoutCycles.id, { onDelete: "set null" }),
    invoiceNumber: text("invoice_number").notNull(),
    financialYear: text("financial_year").notNull(),
    sequence: integer("sequence").notNull(),
    supplyType: text("supply_type", { enum: ["INTRA", "INTER"] }).notNull(),
    recipientGstin: text("recipient_gstin"),
    /** Two-letter state code of the place of supply (the shop's state). */
    placeOfSupply: text("place_of_supply"),
    taxablePaise: bigint("taxable_paise", { mode: "number" }).notNull(),
    cgstPaise: bigint("cgst_paise", { mode: "number" }).notNull(),
    sgstPaise: bigint("sgst_paise", { mode: "number" }).notNull(),
    igstPaise: bigint("igst_paise", { mode: "number" }).notNull(),
    totalPaise: bigint("total_paise", { mode: "number" }).notNull(),
    /** GST that is deducted from the shop's payout (fees already paid directly carry their GST inside). */
    gstDeductedPaise: bigint("gst_deducted_paise", { mode: "number" }).notNull().default(0),
    snapshot: jsonb("snapshot").$type<Record<string, unknown>>().notNull(),
    issuedAt: timestamp("issued_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("platform_invoices_number_unique").on(t.invoiceNumber),
    uniqueIndex("platform_invoices_seq_unique").on(t.financialYear, t.sequence),
    uniqueIndex("platform_invoices_shop_cycle_unique").on(t.shopId, t.cycleId),
    index("platform_invoices_issued_idx").on(t.issuedAt),
  ],
);
export type PlatformInvoice = typeof platformInvoices.$inferSelect;

export const PLATFORM_FEE_TYPES = ["COMMISSION", "DELIVERY_CHARGE", "PLATFORM_FEE", "REGISTRATION_FEE", "BILLING_MANAGEMENT"] as const;
export type PlatformFeeType = (typeof PLATFORM_FEE_TYPES)[number];

export const platformInvoiceLines = pgTable(
  "platform_invoice_lines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    invoiceId: uuid("invoice_id")
      .notNull()
      .references(() => platformInvoices.id, { onDelete: "cascade" }),
    lineNo: integer("line_no").notNull(),
    feeType: text("fee_type", { enum: PLATFORM_FEE_TYPES }).notNull(),
    description: text("description").notNull(),
    sac: text("sac").notNull(),
    rateBp: integer("rate_bp").notNull(),
    taxablePaise: bigint("taxable_paise", { mode: "number" }).notNull(),
    cgstPaise: bigint("cgst_paise", { mode: "number" }).notNull(),
    sgstPaise: bigint("sgst_paise", { mode: "number" }).notNull(),
    igstPaise: bigint("igst_paise", { mode: "number" }).notNull(),
    totalPaise: bigint("total_paise", { mode: "number" }).notNull(),
    /** PAYOUT (deducted from the payout), SHOP_WALLET (already debited, GST via payout), PAID_DIRECTLY (GST inside what was paid). */
    collectedVia: text("collected_via", { enum: ["PAYOUT", "SHOP_WALLET", "PAID_DIRECTLY"] }).notNull(),
  },
  (t) => [uniqueIndex("platform_invoice_lines_no_unique").on(t.invoiceId, t.lineNo)],
);
export type PlatformInvoiceLine = typeof platformInvoiceLines.$inferSelect;

/** Credit notes (fees reduced or reversed) and debit notes (fees under-billed) against a platform invoice. */
export const platformCreditDebitNotes = pgTable(
  "platform_credit_debit_notes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    invoiceId: uuid("invoice_id")
      .notNull()
      .references(() => platformInvoices.id, { onDelete: "restrict" }),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "restrict" }),
    kind: text("kind", { enum: ["CREDIT", "DEBIT"] }).notNull(),
    noteNumber: text("note_number").notNull(),
    financialYear: text("financial_year").notNull(),
    sequence: integer("sequence").notNull(),
    reason: text("reason").notNull(),
    /** One note per source event, ever (a refund adjustment id, or the admin's request id). */
    sourceRef: text("source_ref").notNull(),
    taxablePaise: bigint("taxable_paise", { mode: "number" }).notNull(),
    cgstPaise: bigint("cgst_paise", { mode: "number" }).notNull(),
    sgstPaise: bigint("sgst_paise", { mode: "number" }).notNull(),
    igstPaise: bigint("igst_paise", { mode: "number" }).notNull(),
    totalPaise: bigint("total_paise", { mode: "number" }).notNull(),
    /** The payout cycle whose maths took this note into account (null until one does). */
    appliedInCycleId: uuid("applied_in_cycle_id"),
    snapshot: jsonb("snapshot").$type<Record<string, unknown>>().notNull(),
    createdBy: uuid("created_by"),
    issuedAt: timestamp("issued_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("platform_cd_notes_number_unique").on(t.noteNumber),
    uniqueIndex("platform_cd_notes_source_unique").on(t.sourceRef),
    index("platform_cd_notes_invoice_idx").on(t.invoiceId),
    check("platform_cd_notes_total_positive", sql`${t.totalPaise} > 0`),
  ],
);
export type PlatformCreditDebitNote = typeof platformCreditDebitNotes.$inferSelect;

/*
 * Statutory settings with effective dates (platform): GST TCS (s.52), income-tax
 * TDS on e-commerce (s.194-O / s.393 ITA 2025), s.9(5) ECO liabilities, rules
 * for unregistered sellers, GST rates on GoKesari's fees. The row in force on
 * a supply's date applies. Seeded unconfirmed: the admin screen shows
 * "not confirmed by CA" until the owner's CA confirms each row.
 */
export const statutoryRates = pgTable(
  "statutory_rates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    key: text("key").notNull(),
    label: text("label").notNull(),
    enabled: boolean("enabled").notNull().default(true),
    rateBp: integer("rate_bp"),
    params: jsonb("params").$type<Record<string, unknown>>().notNull().default({}),
    effectiveFrom: date("effective_from").notNull(),
    effectiveTo: date("effective_to"),
    legalReference: text("legal_reference"),
    sourceUrl: text("source_url"),
    note: text("note"),
    confirmedByCa: boolean("confirmed_by_ca").notNull().default(false),
    /** users.id — plain UUIDs (no FK): the settings outlive any account. */
    confirmedBy: uuid("confirmed_by"),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    updatedBy: uuid("updated_by"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("statutory_rates_key_from_unique").on(t.key, t.effectiveFrom),
    check("statutory_rates_rate_range", sql`${t.rateBp} IS NULL OR ${t.rateBp} BETWEEN 0 AND 10000`),
  ],
);
export type StatutoryRate = typeof statutoryRates.$inferSelect;

/**
 * Gap report D1 (0141): dated "TDS on commission" rows — by payee type and PAN
 * status: rate, annual threshold, mode, the section as free text (it changed
 * under the Income-tax Act 2025; the CA gives it), effective dates and the CA's
 * confirmation. Adding a row closes the previous one of the same payee type
 * and PAN status; editing withdraws the confirmation. While rule
 * dealerPayoutTds is on, a payout whose row is not CA-confirmed is blocked
 * unless an admin overrides it with a reason.
 */
export const commissionTdsRates = pgTable(
  "commission_tds_rates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    payeeType: text("payee_type", { enum: ["INDIVIDUAL", "FIRM", "COMPANY", "ANY"] }).notNull(),
    panStatus: text("pan_status", { enum: ["PAN_OK", "NO_PAN"] }).notNull(),
    rateBp: integer("rate_bp").notNull(),
    /** Commission paid to one PAN in the financial year below which nothing is deducted. */
    thresholdPaise: bigint("threshold_paise", { mode: "number" }).notNull(),
    /** CATCH_UP: once past the threshold, the whole year is taxed (less TDS already deducted). EXCESS_ONLY: only the part above it. */
    mode: text("mode", { enum: ["CATCH_UP", "EXCESS_ONLY"] }).notNull().default("CATCH_UP"),
    section: text("section").notNull(),
    effectiveFrom: date("effective_from").notNull(),
    effectiveTo: date("effective_to"),
    note: text("note"),
    confirmedByCa: boolean("confirmed_by_ca").notNull().default(false),
    confirmedBy: uuid("confirmed_by"),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    updatedBy: uuid("updated_by"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("commission_tds_rates_from_unique").on(t.payeeType, t.panStatus, t.effectiveFrom),
    check("commission_tds_rates_rate", sql`${t.rateBp} BETWEEN 0 AND 10000 AND ${t.thresholdPaise} >= 0`),
    check("commission_tds_rates_dates", sql`${t.effectiveTo} IS NULL OR ${t.effectiveTo} >= ${t.effectiveFrom}`),
  ],
);
export type CommissionTdsRate = typeof commissionTdsRates.$inferSelect;

/** Gap report D2 (0141): a payee's lower / nil deduction certificate — its rate, validity and the amount it covers. */
export const commissionTdsCertificates = pgTable(
  "commission_tds_certificates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** The payee's PAN blind index (dealers / dealer_salespeople.pan_hash); PAN itself is never stored here. */
    panHash: text("pan_hash").notNull(),
    payeeLabel: text("payee_label").notNull(),
    certificateNumber: text("certificate_number").notNull(),
    rateBp: integer("rate_bp").notNull(),
    validFrom: date("valid_from").notNull(),
    validTo: date("valid_to").notNull(),
    /** The commission the certificate covers; above it the normal row applies. Null: no limit. */
    limitPaise: bigint("limit_paise", { mode: "number" }),
    note: text("note"),
    status: text("status", { enum: ["ACTIVE", "WITHDRAWN"] }).notNull().default("ACTIVE"),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("commission_tds_certificates_pan_idx").on(t.panHash, t.validFrom),
    check("commission_tds_certificates_rate", sql`${t.rateBp} BETWEEN 0 AND 10000`),
    check("commission_tds_certificates_dates", sql`${t.validTo} >= ${t.validFrom}`),
  ],
);
export type CommissionTdsCertificate = typeof commissionTdsCertificates.$inferSelect;

/** Gap report D5 (0141): the challan that deposited a month's commission TDS (for 26Q). */
export const commissionTdsChallans = pgTable(
  "commission_tds_challans",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** The month the TDS was deducted ("2026-11"). */
    periodMonth: text("period_month").notNull(),
    section: text("section").notNull(),
    amountPaise: bigint("amount_paise", { mode: "number" }).notNull(),
    bsrCode: text("bsr_code").notNull(),
    challanSerial: text("challan_serial").notNull(),
    depositedOn: date("deposited_on").notNull(),
    note: text("note"),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("commission_tds_challans_unique").on(t.bsrCode, t.challanSerial, t.depositedOn), index("commission_tds_challans_month_idx").on(t.periodMonth)],
);
export type CommissionTdsChallan = typeof commissionTdsChallans.$inferSelect;

/** Gap report D5 (0141): a payee's Form 16A for one quarter — the PDF the CA uploads, shown on the payee's dealer page. */
export const commissionTdsForms16a = pgTable(
  "commission_tds_forms16a",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    panHash: text("pan_hash").notNull(),
    payeeLabel: text("payee_label").notNull(),
    /** "2026-27". */
    financialYear: text("financial_year").notNull(),
    quarter: smallint("quarter").notNull(),
    certificateNumber: text("certificate_number").notNull(),
    fileName: text("file_name").notNull(),
    /** AES-GCM (src/lib/pan-crypto.ts encryptBytes). */
    dataEncrypted: bytea("data_encrypted").notNull(),
    uploadedBy: uuid("uploaded_by"),
    uploadedAt: timestamp("uploaded_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("commission_tds_forms16a_unique").on(t.panHash, t.financialYear, t.quarter), check("commission_tds_forms16a_quarter", sql`${t.quarter} BETWEEN 1 AND 4`)],
);
export type CommissionTdsForm16a = typeof commissionTdsForms16a.$inferSelect;

/**
 * Billing v2 (0129, docs/billing §5.4, §5.5, §5.7): GoKesari's own statutory
 * returns per period — GSTR-8 (TCS), GSTR-1 and GSTR-3B for its own fees and
 * s.9(5) supplies, the quarterly TDS statement — with what was generated (the
 * payload and its checksum), and when and how it was filed (ARN / token).
 * A FILED period is never regenerated; a correction is an amendment.
 */
export const STATUTORY_RETURN_TYPES = ["GSTR8", "GSTR1", "GSTR3B", "TDS_STATEMENT"] as const;
export type StatutoryReturnType = (typeof STATUTORY_RETURN_TYPES)[number];

export const statutoryFilings = pgTable(
  "statutory_filings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    returnType: text("return_type", { enum: STATUTORY_RETURN_TYPES }).notNull(),
    /** "2026-10" (month) or "2026-27-Q3" (quarter). */
    period: text("period").notNull(),
    /** The GoKesari GSTIN (or TAN for TDS) the return is for. */
    registration: text("registration").notNull(),
    status: text("status", { enum: ["GENERATED", "SUBMITTED", "FILED"] }).notNull().default("GENERATED"),
    dueDate: date("due_date").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    checksum: text("checksum").notNull(),
    rows: integer("rows").notNull().default(0),
    generatedAt: timestamp("generated_at", { withTimezone: true }).notNull().defaultNow(),
    generatedBy: uuid("generated_by"),
    filedAt: timestamp("filed_at", { withTimezone: true }),
    filedBy: uuid("filed_by"),
    /** ARN (GST) or token / provisional receipt number (TDS) from the portal. */
    acknowledgement: text("acknowledgement"),
    note: text("note"),
  },
  (t) => [uniqueIndex("statutory_filings_period_uq").on(t.returnType, t.period, t.registration)],
);
export type StatutoryFiling = typeof statutoryFilings.$inferSelect;

/**
 * Emails that carry a document (invoice PDF, payout statement PDF + CSV) —
 * the notification outbox holds text only, so documents get their own small
 * outbox with the same retry discipline. The document is rendered again at
 * send time from its stored snapshot (doc ids are plain UUIDs: the document
 * may live in the seller or the customer database).
 */
export const documentEmails = pgTable(
  "document_emails",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** TAX_INVOICE, CREDIT_NOTE, PAYOUT_STATEMENT, PLATFORM_INVOICE. */
    docType: text("doc_type").notNull(),
    docId: uuid("doc_id").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** CUSTOMER, SHOP_OWNER (the shop owner's copy). */
    recipientRole: text("recipient_role").notNull(),
    subject: text("subject").notNull(),
    body: text("body").notNull(),
    status: text("status", { enum: ["PENDING", "SENDING", "SENT", "FAILED", "SKIPPED", "DEAD"] }).notNull().default("PENDING"),
    /** 0213: the SMTP Message-ID of the sent e-mail, and who it was copied to (signed agreements: ceo@gokesari.com). */
    messageId: text("message_id"),
    ccAddresses: text("cc_addresses").array(),
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(5),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
    toAddress: text("to_address"),
    lastError: text("last_error"),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("document_emails_doc_user_unique").on(t.docType, t.docId, t.userId),
    index("document_emails_due_idx").on(t.status, t.nextAttemptAt),
  ],
);
export type DocumentEmail = typeof documentEmails.$inferSelect;

/* <<< end WS-E */

/* >>> batch-2026-10 WS-F (notifications, push, broadcasts, mobile) — tables below this line only */

/**
 * F13.1.2: Expo push tokens of the GoKesari app installs (mobile/). The app
 * hands its token to the website after sign-in (bridge "push.getToken") and
 * the site registers it (POST /api/push-tokens). One token belongs to one
 * user at a time: a token registered by someone else moves to them. A token
 * Expo reports as DeviceNotRegistered is deactivated, never deleted (audit
 * trail of what was sent where stays readable).
 */
export const pushTokens = pgTable(
  "push_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** ExponentPushToken[…] / ExpoPushToken[…]. */
    token: text("token").notNull(),
    platform: text("platform", { enum: ["android", "ios"] }).notNull(),
    /** Which app build: production (gokesari.com) or preview (test.gokesari.com). */
    appVariant: text("app_variant", { enum: ["production", "preview"] }).notNull().default("production"),
    deviceId: text("device_id"),
    deviceName: text("device_name"),
    active: boolean("active").notNull().default(true),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
    deactivatedAt: timestamp("deactivated_at", { withTimezone: true }),
    deactivatedReason: text("deactivated_reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("push_tokens_token_unique").on(t.token),
    index("push_tokens_user_active_idx").on(t.userId, t.active),
  ],
);
export type PushToken = typeof pushTokens.$inferSelect;

/**
 * F13.1.2: one Expo push ticket per device a PUSH delivery went to. The
 * delivery itself (attempts, retries, errors) stays in notification_deliveries;
 * this keeps the per-device outcome and the receipt check that follows
 * (cron push-receipts). Mock sends get "mock-…" tickets.
 */
export const pushTickets = pgTable(
  "push_tickets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    deliveryId: uuid("delivery_id").references(() => notificationDeliveries.id, { onDelete: "set null" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    pushTokenId: uuid("push_token_id")
      .notNull()
      .references(() => pushTokens.id, { onDelete: "cascade" }),
    provider: text("provider", { enum: ["mock", "expo"] }).notNull(),
    /** Expo's ticket id; null when the send was refused for this device. */
    ticketId: text("ticket_id"),
    status: text("status", { enum: ["PENDING_RECEIPT", "DELIVERED", "ERROR"] }).notNull(),
    /** Expo's error code (DeviceNotRegistered, MessageTooBig, …) and message. */
    errorCode: text("error_code"),
    errorMessage: text("error_message"),
    checkedAt: timestamp("checked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("push_tickets_pending_idx").on(t.status, t.createdAt),
    index("push_tickets_delivery_idx").on(t.deliveryId),
  ],
);
export type PushTicket = typeof pushTickets.$inferSelect;

/**
 * docs/app-install-2026-10: the "install the GoKesari app" prompt, per signed-in
 * person. The prompt shows on every visit until the app is installed; this keeps
 * the account's record so it holds across devices: how often they pressed
 * "Not now" (never used to stop prompting) and the platforms they installed on
 * (the prompt stops on that platform). One row per person.
 */
export const appInstallStates = pgTable("app_install_states", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  declineCount: integer("decline_count").notNull().default(0),
  lastDeclinedAt: timestamp("last_declined_at", { withTimezone: true }),
  /** Platforms with an install recorded: "android", "ios", "desktop". */
  installedPlatforms: text("installed_platforms").array().notNull().default(sql`'{}'::text[]`),
  lastInstalledAt: timestamp("last_installed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
export type AppInstallState = typeof appInstallStates.$inferSelect;

/** Who a broadcast goes to: roles, optionally narrowed to cities and/or PIN codes (either matches). */
export interface BroadcastAudience {
  roles: ("CUSTOMER" | "SHOP_OWNER" | "DELIVERY_PARTNER")[];
  cities?: string[];
  pincodes?: string[];
}

export const BROADCAST_STATUSES = ["DRAFT", "SCHEDULED", "SENDING", "SENT", "CANCELLED", "EXPIRED"] as const;

/**
 * F3.3.2: an announcement composed by an admin or operator. Sent in chunks
 * (cursor = the last user id written) by "Send now" and the broadcast-dispatch
 * job; every recipient gets an in-app notification (type broadcast.announcement,
 * category ANNOUNCEMENTS) plus push / email where their settings allow.
 */
export const broadcasts = pgTable(
  "broadcasts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    title: text("title").notNull(),
    message: text("message").notNull(),
    /** /api/images/<id> (uploaded through the image store) or an https URL. */
    imageUrl: text("image_url"),
    /** Where tapping it goes: an in-site path ("/offers") or an https URL. */
    linkUrl: text("link_url"),
    audience: jsonb("audience").$type<BroadcastAudience>().notNull(),
    status: text("status", { enum: BROADCAST_STATUSES }).notNull().default("DRAFT"),
    scheduleAt: timestamp("schedule_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    sentBy: uuid("sent_by").references(() => users.id, { onDelete: "set null" }),
    cancelledBy: uuid("cancelled_by").references(() => users.id, { onDelete: "set null" }),
    /** Audience size when sending started (estimate; the final number is recipientCount). */
    audienceEstimate: integer("audience_estimate"),
    recipientCount: integer("recipient_count").notNull().default(0),
    /** Chunk cursor: recipients are processed in user-id order after this id. */
    cursorUserId: uuid("cursor_user_id"),
    /** A dispatcher holds the broadcast until this time (overlapping runs skip it). */
    leaseUntil: timestamp("lease_until", { withTimezone: true }),
    lastError: text("last_error"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("broadcasts_status_idx").on(t.status, t.scheduleAt), index("broadcasts_created_idx").on(t.createdAt)],
);
export type Broadcast = typeof broadcasts.$inferSelect;

/** F3.3.2: one row per person a broadcast reached — makes a re-run idempotent and gives the read count. */
export const broadcastRecipients = pgTable(
  "broadcast_recipients",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    broadcastId: uuid("broadcast_id")
      .notNull()
      .references(() => broadcasts.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** The in-app notification; null when the person switched in-app announcements off. */
    notificationId: uuid("notification_id").references(() => notifications.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("broadcast_recipients_unique").on(t.broadcastId, t.userId),
    index("broadcast_recipients_notification_idx").on(t.notificationId),
  ],
);
export type BroadcastRecipient = typeof broadcastRecipients.$inferSelect;

/* <<< end WS-F */

/* >>> Homepage UI/UX upgrade (docs/homepage-uiux-2026-10) — add entries below this line only */

export const HOME_BANNER_KINDS = ["DEAL", "SEASONAL", "NEW_SHOPS", "GENERAL"] as const;
export type HomeBannerKind = (typeof HOME_BANNER_KINDS)[number];

/**
 * F1: the home page's hero carousel. Admins and operators (HOME_BANNER_MANAGE)
 * create, schedule (starts/ends), reorder and switch banners on or off; a
 * banner may target one city or one PIN code. With none live, the page shows
 * its built-in default banner.
 */
export const homeBanners = pgTable(
  "home_banners",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    title: text("title").notNull(),
    subtitle: text("subtitle"),
    /** /api/images/<id> (uploaded through the image store), a /public path or an https URL. */
    imageUrl: text("image_url"),
    ctaLabel: text("cta_label"),
    /** An in-site path ("/shops?open=1") or an https URL. */
    ctaHref: text("cta_href").notNull().default("/shops"),
    kind: text("kind", { enum: HOME_BANNER_KINDS }).notNull().default("GENERAL"),
    /** Targeting: null = everywhere. Matched case-insensitively against the visitor's location. */
    city: text("city"),
    pincode: text("pincode"),
    startsAt: timestamp("starts_at", { withTimezone: true }),
    endsAt: timestamp("ends_at", { withTimezone: true }),
    sortOrder: integer("sort_order").notNull().default(0),
    active: boolean("active").notNull().default(true),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("home_banners_live_idx").on(t.active, t.sortOrder)],
);
export type HomeBanner = typeof homeBanners.$inferSelect;

/**
 * F2: searches typed into the header search. A signed-in customer's own rows
 * are their "Recent searches"; every row (guests' anonymously, user_id null)
 * feeds "Trending". Only the normalised text is kept — nothing else about the
 * visitor.
 */
export const searchQueries = pgTable(
  "search_queries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
    query: text("query").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("search_queries_user_idx").on(t.userId, t.createdAt), index("search_queries_created_idx").on(t.createdAt)],
);
export type SearchQuery = typeof searchQueries.$inferSelect;

/* <<< end homepage UI/UX upgrade */

/* >>> purchase lists (docs/purchase-lists-2026-10) */

export const PURCHASE_LIST_KINDS = ["SHOPPING", "MEDICINE"] as const;
export type PurchaseListKind = (typeof PURCHASE_LIST_KINDS)[number];
export const PURCHASE_LIST_FREQUENCIES = ["WEEKLY", "MONTHLY"] as const;
export type PurchaseListFrequency = (typeof PURCHASE_LIST_FREQUENCIES)[number];

/**
 * A customer's own named list of things they buy every week or every month
 * ("Monthly groceries", "Papa's BP medicines"). Each period they adjust the
 * quantities, check the live total and send it to the cart to order. Customer
 * database, next to carts.
 */
export const purchaseLists = pgTable(
  "purchase_lists",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    kind: text("kind", { enum: PURCHASE_LIST_KINDS }).notNull().default("SHOPPING"),
    frequency: text("frequency", { enum: PURCHASE_LIST_FREQUENCIES }).notNull().default("MONTHLY"),
    /** An in-app reminder when the list is due again (weekly / monthly after it was last ordered). */
    remind: boolean("remind").notNull().default(true),
    /** When the list was last sent to the cart to order. */
    lastOrderedAt: timestamp("last_ordered_at", { withTimezone: true }),
    lastRemindedAt: timestamp("last_reminded_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("purchase_lists_user_name_unique").on(t.userId, sql`lower(${t.name})`),
    index("purchase_lists_user_idx").on(t.userId),
    check("purchase_lists_name_length", sql`char_length(${t.name}) BETWEEN 1 AND 60`),
    check("purchase_lists_kind_valid", sql`${t.kind} IN ('SHOPPING','MEDICINE')`),
    check("purchase_lists_frequency_valid", sql`${t.frequency} IN ('WEEKLY','MONTHLY')`),
  ],
);
export type PurchaseList = typeof purchaseLists.$inferSelect;

/**
 * One product on a list: a shop's product (as in the cart) and how many.
 * shop_product_id has no foreign key (it was in the seller database until
 * Nov 2026) — the service checks it exists before writing and shows a line
 * whose product is gone as "no longer sold".
 */
export const purchaseListItems = pgTable(
  "purchase_list_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    listId: uuid("list_id")
      .notNull()
      .references(() => purchaseLists.id, { onDelete: "cascade" }),
    /** shop_products.id (seller database: no foreign key). */
    shopProductId: uuid("shop_product_id").notNull(),
    /** Whole sellable units, as in the cart (up to 99). 0 = skip it this time but keep it on the list. */
    quantity: integer("quantity").notNull(),
    /** The customer's own note: a dosage, who it is for, a brand preference. */
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("purchase_list_items_list_product_unique").on(t.listId, t.shopProductId),
    index("purchase_list_items_list_idx").on(t.listId),
    check("purchase_list_items_quantity_range", sql`${t.quantity} BETWEEN 0 AND 99`),
    check("purchase_list_items_note_length", sql`${t.note} IS NULL OR char_length(${t.note}) <= 120`),
  ],
);
export type PurchaseListItem = typeof purchaseListItems.$inferSelect;

/* <<< end purchase lists */

/* >>> favourites (docs/search-brand-barcode-favourites-2026-11, 0190) */

/**
 * A customer's saved catalogue products (the heart on a product card). Not the smart-list "wishlist".
 * product_id points at `products` with no foreign key (catalogue side): the service checks it exists.
 */
export const favourites = pgTable(
  "favourites",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** products.id (no foreign key). */
    productId: uuid("product_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: "favourites_pkey", columns: [t.userId, t.productId] }),
    index("favourites_user_created_idx").on(t.userId, t.createdAt),
    index("favourites_product_idx").on(t.productId),
  ],
);
export type Favourite = typeof favourites.$inferSelect;

/* <<< end favourites */

/* >>> dealer programme (docs/dealer-programme) */

/** Admin-controlled feature flags (0102). Seeded OFF; read live by services/feature-flags.ts. */
export const FEATURE_FLAG_KEYS = [
  "dealer_programme_enabled",
  "gov_verification_auto_approval_enabled",
  "dealer_rating_bonus_enabled",
  "paid_support_services_enabled",
  "shop_onboarding_wizard_enabled",
  // docs/gig-bank-payouts-2026-10 (0124): rider bank account, withdrawals, monthly payout on the 5th.
  "rider_bank_account_enabled",
  "rider_withdrawal_enabled",
  "rider_monthly_payout_enabled",
  // docs/billing (0126): billing, GST, accounting and sync module — seeded off.
  "billing_v2",
  "tcs_engine",
  "tds_engine",
  "delivery_9_5",
  "gsp_live",
  "einvoice",
  "ewaybill",
  "tally_connector",
  "zoho_connector",
  "odoo_connector",
  // docs/shop-software-integration-2026-11/EVITAL.md (0240): eVitalRx pharmacy software, item sync over its API.
  "evital_connector",
  // docs/petpooja-2026-12 (0250): restaurants on the Petpooja POS — menu in, orders out, status / stock / store on-off back.
  "petpooja_connector",
  "ondc_mode",
  // docs/delta CF-006: riders ask to join a society's rider list; the society admin approves. Off: no page, API answers 404.
  "society_rider_join_requests_enabled",
  // docs/delta CF-011 (D-144): shop owners upload a logo file on their shop pages. No migration: a missing row is OFF.
  "shop_logo_upload_enabled",
  // docs/shop-welcome-kit-2026-11: admins send the welcome kit to shops that were live before it (one shop or by city / district). No migration: a missing row is OFF.
  "shop_welcome_kit_admin_send_enabled",
  // docs/smart-shopping-2026-11 (0167–0169): photo shopping list, add product by photo, WhatsApp orders. Missing row = OFF.
  "smart_list_scan_enabled",
  "shop_photo_listing_enabled",
  "whatsapp_shop_orders_enabled",
  // docs/smart-shopping-2026-11 FEATURE4: shop owner changes prices and offers by voice. Missing row = OFF.
  "voice_price_assistant_enabled",
  // docs/rbac (0170): RBAC v2, one switch per area; a flag's role_scope limits it to some roles. Missing row = OFF.
  "rbac_v2_staff_roles",
  "rbac_v2_four_eye_admin",
  "rbac_v2_accounting",
  "rbac_v2_support",
  "rbac_v2_shop_change_requests",
  "rbac_v2_operations",
  // docs/dealer-platform (0181): second approver for scheme publishing / status, dealer scheme changes, franchise refunds.
  "dealer_platform_four_eye",
  // docs/shop-staff-roles-2026-11 (0198): shop staff roles, permissions and invitations. Off: staff stay catalogue-only.
  "shop_staff_roles_enabled",
  // docs/customer-whatsapp-2026-11 (0193): customer updates and shopping on WhatsApp (Meta Cloud API, or the mock outbox).
  "whatsapp_customer_enabled",
  // docs/search-brand-barcode-favourites-2026-11 (0190): brand search, customer barcode search, favourites.
  "brand_barcode_favourites_enabled",
  // docs/onboarding-waves-2-3-2026-11 (0195): onboarding Phase 2 Waves 2–3 (WP6, WP7, WP10). Seeded OFF.
  "onboarding_referral_by_pin_enabled",
  "onboarding_assisted_mode_enabled",
  "onboarding_scan_first_enabled",
  // docs/guest-cart-2026-11: guests fill a cart kept in their browser; sign-in only at "Place order". Missing row = OFF.
  "guest_cart_enabled",
  // docs/tax-register (0187): tax settings change only through Accountant proposal → CA approval. Missing row = OFF.
  "tax_register",
  // docs/tax-register (0188): TDS / TCS withheld on every payout path. Missing row = OFF.
  "payout_deductions",
  // docs/hdms-2026-11 (0189): delivery allocation engine + external delivery partners. Missing row = OFF.
  "hdms_enabled",
  // docs/guest-checkout-2026-11 (0192): checkout as a guest (contact + code), tracking links, best-shop panel,
  // group timeline and the admin order-group reconciliation. Needs guest_cart_enabled ON too. Seeded OFF.
  "guest_checkout_enabled",
  // docs/account-deletion-2026-11 (0191): customers delete their own account from My Profile. Off: no section, APIs answer 404.
  "account_self_deletion_enabled",
  // docs/tax-register (0200): paid payouts queue balanced postings for the Accountant. Missing row = OFF.
  "auto_journals",
  "payment_settlement_states", // PAY-SM (0201)
  // docs/policy-reconsent-2026-11 (0202): signed-in users accept a new terms / privacy / seller-terms version. Missing row = OFF.
  "policy_reconsent_enabled",
  // docs/price-comparison-off-2026-11 (owner decision 24-Nov-2026: off): "Compare N prices", /search/compare,
  // "Lowest price" and price-first sorting between local shops. Seeded OFF by its own migration (0204 at the time of writing).
  "local_price_comparison_enabled",
  // docs/sms-2fa-2026-11 (0205): sign-in needs an SMS code after the emailed one — one switch per audience
  // (Admin → Sign-in security). Seeded OFF.
  "sms_otp_signin_customers_enabled",
  "sms_otp_signin_shop_owners_enabled",
  // docs/identity-verification-2026-11 (0208): one-time identity check (Aadhaar by DigiLocker or PAN), switched
  // separately for customers (first checkout) and shop owners (go-live, order acceptance, grace). Both seeded OFF.
  "identity_verification_customers_enabled",
  "identity_verification_shop_owners_enabled",
  // docs/seller-undertaking-2026-11 (0209): shop owners accept the fresh-goods undertaking before using Seller Central / accepting new orders. Seeded OFF.
  "seller_undertaking_gate_enabled",
  // docs/seller-agreements-2026-11 (0213): personalised, OTP-signed Seller SLA (+ medical agreement) at registration and for
  // existing shops (blocking screen; no new orders after the grace period). Seeded OFF.
  "seller_agreements_enabled",
  // docs/flows-v3/wave2.md (0222): flow spec v3 wave 2. F2 customer order, F20 multi-shop cart, F3 order fulfilment,
  // F19 order timeouts, F16 cancellations / refunds / returns, F13 product and inventory setup.
  // Seeded ON on the staging database (gokesari_test), OFF on production.
  "flow_f2",
  "flow_f20",
  "flow_f3",
  "flow_f19",
  "flow_f16",
  "flow_f13",
  // docs/onboarding-v2-2026-11 (0215): rebuilt customer / shop / franchise / team onboarding (owner brief 26-Nov-2026).
  // Seeded ON on the staging database (gokesari_test) and OFF on production until the production test pass.
  "onboarding_v2",
  // docs/dual-auth-2026-11 (0219): every account needs a verified mobile AND e-mail; device trust; two codes for
  // sensitive actions. Seeded ON on the staging database (gokesari_test), OFF on production until its test pass.
  "dual_auth",
  // docs/flows-v3 (0221): flow spec v3 wave 1. F1 sign-up and verification (rider gate, Terms record for Google /
  // e-mail-link sign-ups, referral link to sign-up); F14 shop wallet (created with the shop, ledger download); F17
  // support (auto-assign, area dealer copied, system tickets, working-hours SLA, reopen, account recovery).
  // Seeded ON on the staging database (gokesari_test), OFF on production.
  "flow_f1",
  "flow_f14",
  "flow_f17",
  // docs/flows-v3/wave3.md (0223): flow spec v3 wave 3. F4 shop onboarding (WhatsApp + payment QR at registration,
  // agreement e-mailed on acceptance), F5 licence reminders (registration licences in the shop's register), F6 shop
  // subscription (first year from go-live; reminders and online renewal on). Seeded ON on staging, OFF on production.
  "flow_f4",
  "flow_f5",
  "flow_f6",
  // docs/flows-v3/wave5.md (0224): F11 delivery partner (photo, verified mobile / e-mail), F15 society onboarding
  // (authorised person, proof, gate hours, rider suspension, approved riders only for new societies), F18 account
  // recovery and closure. Seeded ON on the staging database (gokesari_test), OFF on production.
  "flow_f11",
  "flow_f15",
  "flow_f18",
  // docs/flows-v3/wave4.md (0225): flow spec v3 wave 4. F7 franchise (live shop for every paid booking, renewal
  // without PAN), F8 team (downgrade moves the agents), F9 recurring commission (own shops anywhere, the zone's first
  // franchise keeps the others), F10 renewal (3-year cap on the tail), F12 referral codes for every dealer, shop and
  // customer, F21 zone hold (one hold per dealer, 15 minutes, refund of a lost slot), F22 commission (held 3 days,
  // GST on commission and its invoice). Seeded ON on the staging database (gokesari_test), OFF on production.
  "flow_f7",
  "flow_f8",
  "flow_f9",
  "flow_f10",
  "flow_f12",
  "flow_f21",
  "flow_f22",
  // docs/pico-xpress-2026-11 (0228): Pico Xpress as the "gokesari.com delivery partner" — serviceability, booking,
  // tracking webhooks, cancel. Seeded ON on the staging database (gokesari_test), OFF on production until its prod test.
  "delivery_partner_picoxpress_enabled",
  // Pico's live-location webhook is a paid add-on (charged per push): built, seeded OFF on both sites.
  "pico_live_location_enabled",
  // docs/fee-pay-later-2026-11 (0229): the owner may ask to pay the registration fee later (admin approves; recovered from payouts).
  "shop_fee_pay_later_enabled",
  // docs/delivery-partner-hub-2026-11 (0236)
  "delivery_options_compare_enabled",
  // docs/shop-order-board-2026-12 (0246): Seller Central order board — stage tabs, order cards, one next-step button.
  "shop_order_board_enabled",
  // docs/grocery-supermarket-2026-12 (0247): the /grocery storefront (33 sections in six zones, search in English,
  // Hindi, Marathi and Roman-letter words) and the section bar on grocery / supermarket shop pages.
  "grocery_sections_enabled",
  "shop_order_choice_enabled",
  "service_booking_enabled",
  "close_old_orders_enabled",
] as const;
export type FeatureFlagKey = (typeof FEATURE_FLAG_KEYS)[number];

export const featureFlags = pgTable("feature_flags", {
  key: text("key", { enum: FEATURE_FLAG_KEYS }).primaryKey(),
  enabled: boolean("enabled").notNull().default(false),
  /** geo_areas codes of DISTRICT rows (seller database: no foreign key). NULL = every district. */
  districtCodes: text("district_codes").array(),
  /** docs/rbac (0170): roles the flag is on for. NULL = every role. */
  roleScope: text("role_scope").array(),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
export type FeatureFlag = typeof featureFlags.$inferSelect;

/** Who changed a flag, from what to what, why and when. Append-only. */
export const featureFlagChanges = pgTable(
  "feature_flag_changes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    flagKey: text("flag_key", { enum: FEATURE_FLAG_KEYS }).notNull(),
    oldValue: jsonb("old_value").$type<{ enabled: boolean; districtCodes: string[] | null }>().notNull(),
    newValue: jsonb("new_value").$type<{ enabled: boolean; districtCodes: string[] | null }>().notNull(),
    reason: text("reason").notNull(),
    changedBy: uuid("changed_by").references(() => users.id, { onDelete: "set null" }),
    changedByEmail: text("changed_by_email"),
    changedByRole: text("changed_by_role"),
    changedAt: timestamp("changed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("feature_flag_changes_key_idx").on(t.flagKey, t.changedAt)],
);
export type FeatureFlagChange = typeof featureFlagChanges.$inferSelect;

/** Maharashtra → Region → District → Taluka/City → Locality (0103). */
export const GEO_LEVELS = ["STATE", "REGION", "DISTRICT", "TALUKA", "LOCALITY"] as const;
export type GeoLevel = (typeof GEO_LEVELS)[number];

export const geoAreas = pgTable(
  "geo_areas",
  {
    code: text("code").primaryKey(),
    name: text("name").notNull(),
    level: text("level", { enum: GEO_LEVELS }).notNull(),
    parentCode: text("parent_code").references((): AnyPgColumn => geoAreas.code, { onDelete: "restrict" }),
    /** Districts: the region part of a dealer code (GKS-MH-PUN-…). */
    shortCode: text("short_code"),
    status: text("status", { enum: ["ACTIVE", "INACTIVE"] }).notNull().default("ACTIVE"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("geo_areas_parent_idx").on(t.parentCode),
    uniqueIndex("geo_areas_district_short_code_unique").on(t.shortCode).where(sql`${t.level} = 'DISTRICT'`),
    check("geo_areas_level", sql`${t.level} in ('STATE', 'REGION', 'DISTRICT', 'TALUKA', 'LOCALITY')`),
    check("geo_areas_status", sql`${t.status} in ('ACTIVE', 'INACTIVE')`),
    check("geo_areas_parent", sql`(${t.level} = 'STATE') = (${t.parentCode} IS NULL)`),
    check("geo_areas_short_code", sql`${t.shortCode} IS NULL OR ${t.shortCode} ~ '^[A-Z]{2,4}$'`),
  ],
);
export type GeoArea = typeof geoAreas.$inferSelect;

/** How many shops GoKesari aims to have in an area — "target vs registered" on the coverage map (GKS-GEO-001). Admin-set. */
export const geoAreaTargets = pgTable(
  "geo_area_targets",
  {
    areaCode: text("area_code")
      .primaryKey()
      .references(() => geoAreas.code, { onDelete: "restrict" }),
    targetShops: integer("target_shops").notNull(),
    note: text("note"),
    /** A user on the customer side: no foreign key (two-database layout). */
    updatedBy: uuid("updated_by"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check("geo_area_targets_target", sql`${t.targetShops} >= 0 AND ${t.targetShops} <= 100000`)],
);
export type GeoAreaTarget = typeof geoAreaTargets.$inferSelect;

/** A PIN code belongs to the area with the longest matching prefix. */
export const geoAreaPincodes = pgTable(
  "geo_area_pincodes",
  {
    pincodePrefix: text("pincode_prefix").notNull(),
    areaCode: text("area_code")
      .notNull()
      .references(() => geoAreas.code, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: "geo_area_pincodes_pk", columns: [t.pincodePrefix, t.areaCode] }),
    index("geo_area_pincodes_prefix_idx").on(t.pincodePrefix),
    check("geo_area_pincodes_prefix", sql`${t.pincodePrefix} ~ '^[1-9][0-9]{0,5}$'`),
  ],
);
export type GeoAreaPincode = typeof geoAreaPincodes.$inferSelect;

/** Authorised dealers (0104). Approval, codes and commission go through src/server/dealers. */
export const dealers = pgTable(
  "dealers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** The dealer's GoKesari account (users is a core table: no foreign key). */
    userId: uuid("user_id"),
    legalName: text("legal_name").notNull(),
    contactName: text("contact_name").notNull(),
    dealerType: text("dealer_type", { enum: DEALER_TYPES }).notNull(),
    mobileE164: text("mobile_e164"),
    mobileVerifiedAt: timestamp("mobile_verified_at", { withTimezone: true }),
    mobileVerificationMethod: text("mobile_verification_method", { enum: ["OTP", "ADMIN_CALL", "LEGACY"] }),
    email: text("email"),
    emailVerifiedAt: timestamp("email_verified_at", { withTimezone: true }),
    /** AES-GCM (src/lib/pan-crypto.ts); shown masked, revealed to admins with an audit entry. */
    panEnc: text("pan_enc"),
    panHash: text("pan_hash"),
    panLast4: text("pan_last4"),
    gstin: text("gstin"),
    shopActNumber: text("shop_act_number"),
    addressLine1: text("address_line1"),
    addressLine2: text("address_line2"),
    city: text("city"),
    pincode: text("pincode"),
    state: text("state"),
    bankHolderName: text("bank_holder_name"),
    bankAccountEnc: text("bank_account_enc"),
    bankAccountLast4: text("bank_account_last4"),
    bankIfsc: text("bank_ifsc"),
    bankStatus: text("bank_status", { enum: DEALER_BANK_STATUSES }).notNull().default("NOT_PROVIDED"),
    bankStatusReason: text("bank_status_reason"),
    bankVerifiedAt: timestamp("bank_verified_at", { withTimezone: true }),
    bankCheckRef: text("bank_check_ref"),
    agreementVersion: text("agreement_version"),
    agreementAcceptedAt: timestamp("agreement_accepted_at", { withTimezone: true }),
    agreementStart: date("agreement_start"),
    agreementEnd: date("agreement_end"),
    status: text("status", { enum: DEALER_STATUSES }).notNull().default("DRAFT"),
    statusReason: text("status_reason"),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    decidedBy: uuid("decided_by"),
    /** GoKesari Direct: holds codes that had no distributor; earns no commission. */
    isInternal: boolean("is_internal").notNull().default(false),
    legacyDistributorId: uuid("legacy_distributor_id").references(() => distributors.id, { onDelete: "set null" }),
    source: text("source", { enum: ["APPLICATION", "LEGACY_MIGRATION", "ADMIN", "SHOP_REQUEST"] }).notNull().default("APPLICATION"),
    /** 0233 (owner, 28-Nov-2026): "also make me / him a super dealer" asked before the dealer was approved; acted on at approval. */
    wantsSuperAt: timestamp("wants_super_at", { withTimezone: true }),
    wantsSuperBy: uuid("wants_super_by"),
    /** 0107: onboarding rating (0–10, steps of 0.5). start_rating is the floor an admin may set; rating_override a manual downgrade until the next slab. */
    startRating: numeric("start_rating", { precision: 3, scale: 1, mode: "number" }).notNull().default(5),
    rating: numeric("rating", { precision: 3, scale: 1, mode: "number" }).notNull().default(5),
    ratingOverride: numeric("rating_override", { precision: 3, scale: 1, mode: "number" }),
    ratingOverrideUntilShops: integer("rating_override_until_shops"),
    activatedShops: integer("activated_shops").notNull().default(0),
    /**
     * 0117 (owner, 29 Oct 2026): this dealer's own base commission, % of the
     * registration fee paid in basis points, and own change per rating point
     * (basis points per 1.0 of rating above or below 5.0). Null: the default in
     * dealer_commission_settings.
     */
    commissionPercentBp: integer("commission_percent_bp"),
    ratingStepBp: integer("rating_step_bp"),
    /**
     * 0136 (owner brief, 2 Nov 2026): STANDARD — the commission model in
     * dealer_commission_settings (BASE_PERCENT today); TIERED — the 3-level
     * network model (rule dealerTieredCommission). Existing dealers stay
     * STANDARD until an admin moves each one.
     */
    commissionModel: text("commission_model", { enum: DEALER_COMMISSION_MODELS }).notNull().default("STANDARD"),
    /** TIERED: this dealer's own %s (basis points of the fee); null = the rule's defaults. */
    tierDirectBp: integer("tier_direct_bp"),
    tierLeadOverrideBp: integer("tier_lead_override_bp"),
    tierMainOverrideBp: integer("tier_main_override_bp"),
    /** The agent agreement (src/lib/dealer-tiers.ts) the main dealer accepted for TIERED earnings. */
    tierAgreementVersion: text("tier_agreement_version"),
    tierAgreementAcceptedAt: timestamp("tier_agreement_accepted_at", { withTimezone: true }),
    /** A free dealer's working zone, chosen on Book a franchise zone (22-Nov-2026); no ownership. */
    preferredZoneId: text("preferred_zone_id"),
    /** 0177: the dealer's own logo (uploaded through /api/dealer/logo; CF-011 reuse). */
    logoUrl: text("logo_url"),
    /** 0178: the scheme version chosen on the application (assigned on approval). */
    requestedVersionId: uuid("requested_version_id"),
    /** 0180: answers to the scheme's custom fields (field key → value). */
    customValues: jsonb("custom_values").$type<Record<string, string | number | boolean | string[] | null>>().notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("dealers_user_unique").on(t.userId).where(sql`${t.userId} IS NOT NULL`),
    uniqueIndex("dealers_legacy_distributor_unique").on(t.legacyDistributorId).where(sql`${t.legacyDistributorId} IS NOT NULL`),
    uniqueIndex("dealers_internal_unique").on(t.isInternal).where(sql`${t.isInternal}`),
    uniqueIndex("dealers_pan_unique").on(t.panHash).where(sql`${t.panHash} IS NOT NULL AND ${t.status} <> 'REJECTED'`),
    index("dealers_status_idx").on(t.status),
    check("dealers_type", sql`${t.dealerType} in ('INDIVIDUAL', 'PROPRIETORSHIP', 'PARTNERSHIP', 'COMPANY')`),
    check("dealers_status", sql`${t.status} in ('DRAFT', 'PENDING', 'APPROVED', 'SUSPENDED', 'REJECTED', 'TERMINATED')`),
    check("dealers_bank_status", sql`${t.bankStatus} in ('NOT_PROVIDED', 'PENDING', 'VERIFIED', 'FAILED')`),
    check("dealers_mobile_method", sql`${t.mobileVerificationMethod} IS NULL OR ${t.mobileVerificationMethod} in ('OTP', 'ADMIN_CALL', 'LEGACY')`),
    check("dealers_source", sql`${t.source} in ('APPLICATION', 'LEGACY_MIGRATION', 'ADMIN', 'SHOP_REQUEST')`),
    check("dealers_agreement_dates", sql`${t.agreementEnd} IS NULL OR ${t.agreementStart} IS NULL OR ${t.agreementEnd} >= ${t.agreementStart}`),
    check("dealers_commission_percent", sql`${t.commissionPercentBp} IS NULL OR ${t.commissionPercentBp} BETWEEN 0 AND 10000`),
    check("dealers_rating_step", sql`${t.ratingStepBp} IS NULL OR ${t.ratingStepBp} BETWEEN 0 AND 1000`),
    check("dealers_commission_model", sql`${t.commissionModel} in ('STANDARD', 'TIERED')`),
    check(
      "dealers_tier_percents",
      sql`(${t.tierDirectBp} IS NULL OR ${t.tierDirectBp} BETWEEN 0 AND 10000) AND (${t.tierLeadOverrideBp} IS NULL OR ${t.tierLeadOverrideBp} BETWEEN 0 AND 10000) AND (${t.tierMainOverrideBp} IS NULL OR ${t.tierMainOverrideBp} BETWEEN 0 AND 10000)`,
    ),
  ],
);
export type Dealer = typeof dealers.$inferSelect;

/** Which documents each dealer type must upload (admin-editable). */
export const dealerDocumentRequirements = pgTable(
  "dealer_document_requirements",
  {
    dealerType: text("dealer_type", { enum: DEALER_TYPES }).notNull(),
    docType: text("doc_type", { enum: DEALER_DOC_TYPES }).notNull(),
    required: boolean("required").notNull(),
    updatedBy: uuid("updated_by"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ name: "dealer_document_requirements_pk", columns: [t.dealerType, t.docType] })],
);

/** A dealer's uploaded document; the file is encrypted (encryptBytes). */
export const dealerDocuments = pgTable(
  "dealer_documents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    dealerId: uuid("dealer_id")
      .notNull()
      .references(() => dealers.id, { onDelete: "cascade" }),
    docType: text("doc_type", { enum: DEALER_DOC_TYPES }).notNull(),
    fileName: text("file_name").notNull(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    content: bytea("content").notNull(),
    status: text("status", { enum: ["SUBMITTED", "ACCEPTED", "REJECTED"] }).notNull().default("SUBMITTED"),
    reviewNote: text("review_note"),
    reviewedBy: uuid("reviewed_by"),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    uploadedBy: uuid("uploaded_by"),
    uploadedAt: timestamp("uploaded_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("dealer_documents_dealer_idx").on(t.dealerId, t.docType)],
);
export type DealerDocument = typeof dealerDocuments.$inferSelect;

/**
 * A dealer document checked online (drizzle/0166, 22-Nov-2026): the latest check per document type. number_key
 * is the PAN blind index or the GSTIN, so a check counts only while the dealer keeps that number.
 */
export const dealerVerifications = pgTable(
  "dealer_verifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    dealerId: uuid("dealer_id")
      .notNull()
      .references(() => dealers.id, { onDelete: "cascade" }),
    docType: text("doc_type", { enum: ["PAN", "GSTIN"] }).notNull(),
    numberKey: text("number_key").notNull(),
    status: text("status", { enum: ["VERIFIED", "NAME_MISMATCH", "FAILED", "PENDING"] }).notNull(),
    matchedName: text("matched_name"),
    nameScore: smallint("name_score"),
    errorCode: text("error_code"),
    provider: text("provider").notNull(),
    providerRef: text("provider_ref"),
    details: jsonb("details").$type<{ address?: string | null; stateCode?: string | null; pincode?: string | null; docStatus?: string | null }>().notNull().default({}),
    checkedBy: uuid("checked_by"),
    checkedAt: timestamp("checked_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("dealer_verifications_dealer_doc_uq").on(t.dealerId, t.docType)],
);
export type DealerVerification = typeof dealerVerifications.$inferSelect;

/**
 * Dealership & Franchise Platform phase 1 (0177; docs/dealer-platform/): commercial schemes, their versioned terms
 * (src/lib/dealer-schemes.ts) and each dealer's scheme over time. Published terms and assignment history are
 * protected by database triggers; new dealers and franchise payments are assigned by triggers too.
 */
export const dealerSchemes = pgTable("dealer_schemes", {
  id: uuid("id").primaryKey().defaultRandom(),
  code: text("code").notNull(),
  name: text("name").notNull(),
  category: text("category", { enum: SCHEME_CATEGORIES }).notNull(),
  status: text("status", { enum: SCHEME_STATUSES }).notNull().default("DRAFT"),
  sortOrder: integer("sort_order").notNull().default(100),
  launchAt: timestamp("launch_at", { withTimezone: true }),
  createdBy: uuid("created_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("dealer_schemes_code_uq").on(t.code)]);
export type DealerScheme = typeof dealerSchemes.$inferSelect;

export const dealerSchemeVersions = pgTable("dealer_scheme_versions", {
  id: uuid("id").primaryKey().defaultRandom(),
  schemeId: uuid("scheme_id").notNull().references(() => dealerSchemes.id),
  version: integer("version").notNull(),
  status: text("status", { enum: SCHEME_VERSION_STATUSES }).notNull().default("DRAFT"),
  label: text("label"),
  terms: jsonb("terms").$type<SchemeTerms>().notNull(),
  /** SHA-256 of the stored terms (set by the database). */
  termsHash: text("terms_hash").notNull().default(""),
  changeReason: text("change_reason"),
  effectiveFrom: timestamp("effective_from", { withTimezone: true }),
  publishedAt: timestamp("published_at", { withTimezone: true }),
  publishedBy: uuid("published_by"),
  createdBy: uuid("created_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("dealer_scheme_versions_scheme_version_uq").on(t.schemeId, t.version),
  uniqueIndex("dealer_scheme_versions_one_published_uq").on(t.schemeId).where(sql`${t.status} = 'PUBLISHED'`),
]);
export type DealerSchemeVersion = typeof dealerSchemeVersions.$inferSelect;

export const dealerSchemeAssignments = pgTable("dealer_scheme_assignments", {
  id: uuid("id").primaryKey().defaultRandom(),
  dealerId: uuid("dealer_id").notNull().references(() => dealers.id),
  schemeId: uuid("scheme_id").notNull().references(() => dealerSchemes.id),
  versionId: uuid("version_id").notNull().references(() => dealerSchemeVersions.id),
  status: text("status", { enum: SCHEME_ASSIGNMENT_STATUSES }).notNull().default("ACTIVE"),
  source: text("source", { enum: SCHEME_ASSIGNMENT_SOURCES }).notNull(),
  startsAt: timestamp("starts_at", { withTimezone: true }).notNull().defaultNow(),
  endsAt: timestamp("ends_at", { withTimezone: true }),
  endReason: text("end_reason"),
  /** A copy of the version's terms when the dealer was put on it. */
  acceptedTerms: jsonb("accepted_terms").$type<SchemeTerms>().notNull(),
  termsHash: text("terms_hash").notNull().default(""),
  acceptedAt: timestamp("accepted_at", { withTimezone: true }),
  acceptedIp: text("accepted_ip"),
  acceptedUserAgent: text("accepted_user_agent"),
  previousAssignmentId: uuid("previous_assignment_id"),
  reason: text("reason"),
  createdBy: uuid("created_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("dealer_scheme_assignments_one_active_uq").on(t.dealerId).where(sql`${t.status} = 'ACTIVE'`),
  index("dealer_scheme_assignments_dealer_idx").on(t.dealerId, t.startsAt),
  index("dealer_scheme_assignments_version_idx").on(t.versionId),
]);
export type DealerSchemeAssignment = typeof dealerSchemeAssignments.$inferSelect;

/** 0178: each acceptance of a scheme version's terms (append-only). */
export const dealerSchemeAcceptances = pgTable("dealer_scheme_acceptances", {
  id: uuid("id").primaryKey().defaultRandom(),
  dealerId: uuid("dealer_id").notNull().references(() => dealers.id),
  versionId: uuid("version_id").notNull().references(() => dealerSchemeVersions.id),
  termsHash: text("terms_hash").notNull(),
  context: text("context", { enum: ["APPLICATION", "UPGRADE", "DOWNGRADE", "CHANGE"] }).notNull(),
  acceptedBy: uuid("accepted_by"),
  acceptedAt: timestamp("accepted_at", { withTimezone: true }).notNull().defaultNow(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
}, (t) => [index("dealer_scheme_acceptances_dealer_idx").on(t.dealerId, t.acceptedAt)]);
export type DealerSchemeAcceptance = typeof dealerSchemeAcceptances.$inferSelect;

/** 0178: the joining charge of a paid scheme, paid online (purpose DEALER_JOINING_FEE). */
export const dealerJoiningPayments = pgTable("dealer_joining_payments", {
  id: uuid("id").primaryKey().defaultRandom(),
  dealerId: uuid("dealer_id").notNull().references(() => dealers.id),
  versionId: uuid("version_id").notNull().references(() => dealerSchemeVersions.id),
  basePaise: bigint("base_paise", { mode: "number" }).notNull(),
  gstRateBp: integer("gst_rate_bp").notNull(),
  gstPaise: bigint("gst_paise", { mode: "number" }).notNull(),
  totalPaise: bigint("total_paise", { mode: "number" }).notNull(),
  status: text("status", { enum: ["PENDING", "PAID", "CANCELLED", "REFUND_PENDING", "REFUNDED"] }).notNull().default("PENDING"),
  paymentIntentId: uuid("payment_intent_id"),
  paidAt: timestamp("paid_at", { withTimezone: true }),
  refundId: uuid("refund_id"),
  refundReason: text("refund_reason"),
  refundedAt: timestamp("refunded_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("dealer_joining_payments_open_uq").on(t.dealerId, t.versionId).where(sql`${t.status} IN ('PENDING', 'PAID')`),
  uniqueIndex("dealer_joining_payments_intent_uq").on(t.paymentIntentId).where(sql`${t.paymentIntentId} IS NOT NULL`),
]);
export type DealerJoiningPayment = typeof dealerJoiningPayments.$inferSelect;

/** 0180: files for FILE-type custom fields (encrypted like dealer documents; the latest per field counts). */
export const dealerCustomFiles = pgTable("dealer_custom_files", {
  id: uuid("id").primaryKey().defaultRandom(),
  dealerId: uuid("dealer_id").notNull().references(() => dealers.id, { onDelete: "cascade" }),
  fieldKey: text("field_key").notNull(),
  fileName: text("file_name").notNull(),
  mimeType: text("mime_type").notNull(),
  sizeBytes: integer("size_bytes").notNull(),
  content: bytea("content").notNull(),
  uploadedBy: uuid("uploaded_by"),
  uploadedAt: timestamp("uploaded_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("dealer_custom_files_dealer_idx").on(t.dealerId, t.fieldKey, t.uploadedAt)]);
export type DealerCustomFile = typeof dealerCustomFiles.$inferSelect;

/** 0181: the states / districts (geo_areas codes) a Regional Admin works in. */
export const staffRegionScopes = pgTable("staff_region_scopes", {
  userId: uuid("user_id").primaryKey(),
  areaCodes: text("area_codes").array().notNull().default(sql`'{}'::text[]`),
  updatedBy: uuid("updated_by"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Areas a dealer works in. Never exclusive: several dealers may share a locality. */
export const dealerTerritories = pgTable(
  "dealer_territories",
  {
    dealerId: uuid("dealer_id")
      .notNull()
      .references(() => dealers.id, { onDelete: "cascade" }),
    areaCode: text("area_code")
      .notNull()
      .references(() => geoAreas.code, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ name: "dealer_territories_pk", columns: [t.dealerId, t.areaCode] }), index("dealer_territories_area_idx").on(t.areaCode)],
);

/** A dealer's employee (salesperson), told apart by the dealer's own Employee ID. */
export const dealerSalespeople = pgTable(
  "dealer_salespeople",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    dealerId: uuid("dealer_id")
      .notNull()
      .references(() => dealers.id, { onDelete: "cascade" }),
    employeeId: text("employee_id").notNull(),
    name: text("name").notNull(),
    mobileE164: text("mobile_e164"),
    userId: uuid("user_id"),
    status: text("status", { enum: ["ACTIVE", "INACTIVE"] }).notNull().default("ACTIVE"),
    source: text("source", { enum: ["DEALER", "ADMIN", "LEGACY_MIGRATION"] }).notNull().default("DEALER"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    deactivatedAt: timestamp("deactivated_at", { withTimezone: true }),
    /**
     * 0136, TIERED network (max 3 levels; the main dealer is level 1). depth 2
     * reports to the main dealer, depth 3 to a TEAM_LEAD of the same dealer.
     * The composite foreign key below, with the checks, makes a fourth level
     * impossible in the database: a parent must be a TEAM_LEAD at depth − 1,
     * and depth is 2 or 3. Existing employees are AGENTs at depth 2.
     */
    teamRole: text("team_role", { enum: TEAM_ROLES }).notNull().default("AGENT"),
    depth: smallint("depth").notNull().default(2),
    parentId: uuid("parent_id"),
    parentDepth: smallint("parent_depth"),
    parentRole: text("parent_role", { enum: TEAM_ROLES }),
    /** Who brought this member in (an agent's approved request); moves with them on a promotion. Not a level. */
    recruitedById: uuid("recruited_by_id"),
    promotedAt: timestamp("promoted_at", { withTimezone: true }),
    /** Payee details (TIERED members are paid directly). AES-GCM as on dealers. */
    panEnc: text("pan_enc"),
    panHash: text("pan_hash"),
    panLast4: text("pan_last4"),
    bankHolderName: text("bank_holder_name"),
    bankAccountEnc: text("bank_account_enc"),
    bankAccountLast4: text("bank_account_last4"),
    bankIfsc: text("bank_ifsc"),
    bankStatus: text("bank_status", { enum: DEALER_BANK_STATUSES }).notNull().default("NOT_PROVIDED"),
    bankStatusReason: text("bank_status_reason"),
    bankVerifiedAt: timestamp("bank_verified_at", { withTimezone: true }),
    bankCheckRef: text("bank_check_ref"),
    agreementVersion: text("agreement_version"),
    agreementAcceptedAt: timestamp("agreement_accepted_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("dealer_salespeople_employee_unique").on(t.dealerId, sql`lower(${t.employeeId})`),
    uniqueIndex("dealer_salespeople_level_key").on(t.dealerId, t.id, t.depth, t.teamRole),
    uniqueIndex("dealer_salespeople_dealer_key").on(t.dealerId, t.id),
    index("dealer_salespeople_parent_idx").on(t.parentId).where(sql`${t.parentId} IS NOT NULL`),
    index("dealer_salespeople_user_idx").on(t.userId).where(sql`${t.userId} IS NOT NULL`),
    foreignKey({
      name: "dealer_salespeople_parent_fk",
      columns: [t.dealerId, t.parentId, t.parentDepth, t.parentRole],
      foreignColumns: [t.dealerId, t.id, t.depth, t.teamRole],
    }),
    foreignKey({ name: "dealer_salespeople_recruiter_fk", columns: [t.dealerId, t.recruitedById], foreignColumns: [t.dealerId, t.id] }),
    check("dealer_salespeople_role", sql`${t.teamRole} in ('TEAM_LEAD', 'AGENT')`),
    check("dealer_salespeople_depth", sql`${t.depth} in (2, 3)`),
    check(
      "dealer_salespeople_parent_shape",
      sql`(${t.parentId} IS NULL AND ${t.parentDepth} IS NULL AND ${t.parentRole} IS NULL AND ${t.depth} = 2) OR (${t.parentId} IS NOT NULL AND ${t.parentDepth} = ${t.depth} - 1 AND ${t.parentRole} = 'TEAM_LEAD' AND ${t.depth} = 3)`,
    ),
    check("dealer_salespeople_lead_depth", sql`${t.teamRole} <> 'TEAM_LEAD' OR ${t.depth} = 2`),
    check("dealer_salespeople_bank_status", sql`${t.bankStatus} in ('NOT_PROVIDED', 'PENDING', 'VERIFIED', 'FAILED')`),
  ],
);
export type DealerSalesperson = typeof dealerSalespeople.$inferSelect;

/**
 * Links a referral code to its dealer (and employee). The referral_codes row
 * stays the code everyone validates; its status is kept in step with this one.
 */
export const dealerCodes = pgTable(
  "dealer_codes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    referralCodeId: uuid("referral_code_id")
      .notNull()
      .references(() => referralCodes.id, { onDelete: "cascade" }),
    dealerId: uuid("dealer_id")
      .notNull()
      .references(() => dealers.id, { onDelete: "cascade" }),
    salespersonId: uuid("salesperson_id").references(() => dealerSalespeople.id, { onDelete: "set null" }),
    kind: text("kind", { enum: DEALER_CODE_KINDS }).notNull(),
    status: text("status", { enum: DEALER_CODE_STATUSES }).notNull().default("ACTIVE"),
    replacedById: uuid("replaced_by_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("dealer_codes_referral_code_unique").on(t.referralCodeId),
    index("dealer_codes_dealer_idx").on(t.dealerId, t.status),
    index("dealer_codes_salesperson_idx").on(t.salespersonId).where(sql`${t.salespersonId} IS NOT NULL`),
  ],
);
export type DealerCode = typeof dealerCodes.$inferSelect;

/**
 * 0226 super franchisee (owner, 27-Nov-2026; docs/super-franchisee/): a dealer an admin made the head of a team
 * of other dealers. GoKesari pays him extra (rule superFranchisee) on his own team's fees and order commission.
 * Null rates = the rule's. Removing him keeps the row (REMOVED) so the history and his earned lines stay.
 */
export const superFranchisees = pgTable(
  "super_franchisees",
  {
    dealerId: uuid("dealer_id")
      .primaryKey()
      .references(() => dealers.id, { onDelete: "cascade" }),
    status: text("status", { enum: ["ACTIVE", "REMOVED"] }).notNull().default("ACTIVE"),
    feeShareBp: integer("fee_share_bp"),
    orderShareBp: integer("order_share_bp"),
    reason: text("reason").notNull(),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    removedAt: timestamp("removed_at", { withTimezone: true }),
    removedBy: uuid("removed_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("super_franchisees_fee_bp", sql`${t.feeShareBp} IS NULL OR (${t.feeShareBp} >= 0 AND ${t.feeShareBp} <= 10000)`),
    check("super_franchisees_order_bp", sql`${t.orderShareBp} IS NULL OR (${t.orderShareBp} >= 0 AND ${t.orderShareBp} <= 10000)`),
  ],
);
export type SuperFranchisee = typeof superFranchisees.$inferSelect;

/** 0226: which super franchisee's team a dealer is in, and since when. One open row (ends_at null) per dealer. */
export const superFranchiseeMembers = pgTable(
  "super_franchisee_members",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    superDealerId: uuid("super_dealer_id")
      .notNull()
      .references(() => dealers.id, { onDelete: "cascade" }),
    memberDealerId: uuid("member_dealer_id")
      .notNull()
      .references(() => dealers.id, { onDelete: "cascade" }),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull().defaultNow(),
    endsAt: timestamp("ends_at", { withTimezone: true }),
    reason: text("reason").notNull(),
    assignedBy: uuid("assigned_by").references(() => users.id, { onDelete: "set null" }),
    endReason: text("end_reason"),
    endedBy: uuid("ended_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("super_franchisee_members_open_unique").on(t.memberDealerId).where(sql`${t.endsAt} IS NULL`),
    index("super_franchisee_members_super_idx").on(t.superDealerId, t.startsAt),
    check("super_franchisee_members_not_self", sql`${t.superDealerId} <> ${t.memberDealerId}`),
  ],
);
export type SuperFranchiseeMember = typeof superFranchiseeMembers.$inferSelect;

/** A dealer's documented lead (0105): reserves the shop for the attribution window, with the owner's consent. */
export const dealerLeads = pgTable(
  "dealer_leads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    dealerId: uuid("dealer_id")
      .notNull()
      .references(() => dealers.id, { onDelete: "cascade" }),
    salespersonId: uuid("salesperson_id").references(() => dealerSalespeople.id, { onDelete: "set null" }),
    shopName: text("shop_name").notNull(),
    ownerName: text("owner_name"),
    phoneE164: text("phone_e164").notNull(),
    gstin: text("gstin"),
    pincode: text("pincode"),
    latitude: text("latitude"),
    longitude: text("longitude"),
    consentAt: timestamp("consent_at", { withTimezone: true }).notNull(),
    consentNote: text("consent_note"),
    status: text("status", { enum: ["OPEN", "CONVERTED", "EXPIRED", "CLOSED"] }).notNull().default("OPEN"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    closedReason: text("closed_reason"),
    convertedShopId: uuid("converted_shop_id"),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("dealer_leads_open_unique").on(t.dealerId, t.phoneE164).where(sql`${t.status} = 'OPEN'`),
    index("dealer_leads_phone_idx").on(t.phoneE164, t.status),
    index("dealer_leads_dealer_idx").on(t.dealerId, t.status, t.createdAt),
    check("dealer_leads_status", sql`${t.status} in ('OPEN', 'CONVERTED', 'EXPIRED', 'CLOSED')`),
    check("dealer_leads_phone", sql`${t.phoneE164} ~ '^\\+91[6-9][0-9]{9}$'`),
  ],
);
export type DealerLead = typeof dealerLeads.$inferSelect;

export const ATTRIBUTION_SOURCES = ["CODE_AT_REGISTRATION", "DEALER_ASSISTED", "LEAD", "ADMIN"] as const;
export type AttributionSource = (typeof ATTRIBUTION_SOURCES)[number];

/** Which dealer (and employee) brought a shop (0105). One row per shop; written after registration. */
export const shopAttributions = pgTable(
  "shop_attributions",
  {
    shopId: uuid("shop_id")
      .primaryKey()
      .references(() => shops.id, { onDelete: "cascade" }),
    dealerId: uuid("dealer_id")
      .notNull()
      .references(() => dealers.id, { onDelete: "restrict" }),
    salespersonId: uuid("salesperson_id").references(() => dealerSalespeople.id, { onDelete: "set null" }),
    referralCodeId: uuid("referral_code_id").references(() => referralCodes.id, { onDelete: "set null" }),
    leadId: uuid("lead_id").references(() => dealerLeads.id, { onDelete: "set null" }),
    source: text("source", { enum: ATTRIBUTION_SOURCES }).notNull(),
    /** What was typed in the optional Employee ID / name field. */
    employeeText: text("employee_text"),
    /** DUPLICATE: the shop already looks registered; BRANCH: another shop of the same owner. */
    matchKind: text("match_kind", { enum: ["NONE", "DUPLICATE", "BRANCH"] }).notNull().default("NONE"),
    matchedShopId: uuid("matched_shop_id"),
    matchReasons: text("match_reasons").array().notNull().default(sql`'{}'::text[]`),
    status: text("status", { enum: ["ACTIVE", "REVERSED"] }).notNull().default("ACTIVE"),
    note: text("note"),
    /** 0107: when the shop reached the ACTIVATED milestone (counted for the dealer's rating). */
    activatedAt: timestamp("activated_at", { withTimezone: true }),
    /** Referral move (owner, 22-Nov-2026): the moment the shop joined this team by an approved admin move — who earns
     * is worked out at this time instead of the shop's registration date. Null: not moved. */
    placementAt: timestamp("placement_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("shop_attributions_dealer_idx").on(t.dealerId, t.createdAt),
    index("shop_attributions_salesperson_idx").on(t.salespersonId).where(sql`${t.salespersonId} IS NOT NULL`),
    check("shop_attributions_source", sql`${t.source} in ('CODE_AT_REGISTRATION', 'DEALER_ASSISTED', 'LEAD', 'ADMIN')`),
    check("shop_attributions_match", sql`${t.matchKind} in ('NONE', 'DUPLICATE', 'BRANCH')`),
    check("shop_attributions_status", sql`${t.status} in ('ACTIVE', 'REVERSED')`),
  ],
);
export type ShopAttribution = typeof shopAttributions.$inferSelect;

/** A dealer registering a shop for its owner (0105): the owner's code first, then the shop. */
export const dealerAssistedSessions = pgTable(
  "dealer_assisted_sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    dealerId: uuid("dealer_id")
      .notNull()
      .references(() => dealers.id, { onDelete: "cascade" }),
    salespersonId: uuid("salesperson_id").references(() => dealerSalespeople.id, { onDelete: "set null" }),
    ownerName: text("owner_name").notNull(),
    ownerMobileE164: text("owner_mobile_e164").notNull(),
    ownerEmail: text("owner_email").notNull(),
    ownerUserId: uuid("owner_user_id"),
    otpChannel: text("otp_channel", { enum: ["SMS", "EMAIL"] }).notNull(),
    status: text("status", { enum: ["OTP_SENT", "OWNER_VERIFIED", "SHOP_SUBMITTED", "CANCELLED"] }).notNull().default("OTP_SENT"),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    consentExpiresAt: timestamp("consent_expires_at", { withTimezone: true }),
    shopId: uuid("shop_id"),
    createdBy: uuid("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("dealer_assisted_sessions_dealer_idx").on(t.dealerId, t.createdAt),
    check("dealer_assisted_sessions_channel", sql`${t.otpChannel} in ('SMS', 'EMAIL')`),
    check("dealer_assisted_sessions_status", sql`${t.status} in ('OTP_SENT', 'OWNER_VERIFIED', 'SHOP_SUBMITTED', 'CANCELLED')`),
  ],
);
export type DealerAssistedSession = typeof dealerAssistedSessions.$inferSelect;

/** A dealer's claim that a shop is theirs (0105); an admin upholds or rejects it. */
export const dealerAttributionDisputes = pgTable(
  "dealer_attribution_disputes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    dealerId: uuid("dealer_id")
      .notNull()
      .references(() => dealers.id, { onDelete: "cascade" }),
    shopId: uuid("shop_id").references(() => shops.id, { onDelete: "set null" }),
    leadId: uuid("lead_id").references(() => dealerLeads.id, { onDelete: "set null" }),
    claimedPhoneE164: text("claimed_phone_e164").notNull(),
    note: text("note").notNull(),
    /** support_tickets.id (core table: no foreign key). */
    ticketId: uuid("ticket_id"),
    status: text("status", { enum: ["OPEN", "UPHELD", "REJECTED"] }).notNull().default("OPEN"),
    resolutionNote: text("resolution_note"),
    resolvedBy: uuid("resolved_by"),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    createdBy: uuid("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("dealer_attribution_disputes_status_idx").on(t.status, t.createdAt),
    check("dealer_attribution_disputes_status", sql`${t.status} in ('OPEN', 'UPHELD', 'REJECTED')`),
  ],
);
export type DealerAttributionDispute = typeof dealerAttributionDisputes.$inferSelect;

/** Instant approval on GST/PAN verification + online payment (0106): every decision, with its evidence. Append-only. */
export const shopAutoApprovalLog = pgTable(
  "shop_auto_approval_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "cascade" }),
    rule: text("rule", { enum: ["GOV_VERIFICATION"] }).notNull().default("GOV_VERIFICATION"),
    outcome: text("outcome", { enum: ["APPROVED", "PENDING"] }).notNull(),
    reasons: text("reasons").array().notNull().default(sql`'{}'::text[]`),
    evidence: jsonb("evidence").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("shop_auto_approval_log_shop_idx").on(t.shopId, t.createdAt),
    index("shop_auto_approval_log_outcome_idx").on(t.outcome, t.createdAt),
    check("shop_auto_approval_log_outcome", sql`${t.outcome} in ('APPROVED', 'PENDING')`),
    check("shop_auto_approval_log_rule", sql`${t.rule} in ('GOV_VERIFICATION')`),
  ],
);
export type ShopAutoApprovalLog = typeof shopAutoApprovalLog.$inferSelect;

/**
 * Approval without seller documents (0109): an admin's written override for a shop whose
 * mandatory documents are not verified. Append-only; any row makes the shop KYC-complete
 * for its onboarding stage (shop_kyc_complete). waived_by is a customer-side user: no foreign key.
 */
export const shopDocumentWaivers = pgTable(
  "shop_document_waivers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "cascade" }),
    missingDocTypes: text("missing_doc_types").array().notNull().default(sql`'{}'::text[]`),
    reason: text("reason").notNull(),
    waivedBy: uuid("waived_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("shop_document_waivers_shop_idx").on(t.shopId, t.createdAt)],
);
export type ShopDocumentWaiver = typeof shopDocumentWaivers.$inferSelect;

/**
 * Approval without the FSSAI licence (0159, owner request 21-Nov-2026): an admin's written
 * override for a food shop with no valid FSSAI licence on file. The owner must upload it by
 * due_at (rule documentUpload.fssaiWaiverDays after the waiver); the document follow-up
 * suspends the shop after that. Append-only. Unlike shop_document_waivers it does not make the
 * shop KYC-complete. waived_by is a customer-side user: no foreign key.
 */
export const shopFssaiWaivers = pgTable(
  "shop_fssai_waivers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "cascade" }),
    reason: text("reason").notNull(),
    waivedBy: uuid("waived_by").notNull(),
    dueAt: timestamp("due_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("shop_fssai_waivers_shop_idx").on(t.shopId, t.createdAt)],
);
export type ShopFssaiWaiver = typeof shopFssaiWaivers.$inferSelect;

/**
 * Shop document rules (owner, 22-Nov-2026, DF-09; migration 0163): documents an admin added because
 * the law requires them ("Pollution control NOC", …), on top of the built-in ones. A shop uploads one
 * as an "Other licence" in shop_legal_documents with licence_key = this key (`DOC:…`, never renamed).
 * created_by is a platform user: no foreign key (seller and customer tables have none between them).
 */
export const shopDocumentTypes = pgTable(
  "shop_document_types",
  {
    key: text("key").primaryKey(),
    label: text("label").notNull(),
    labelHi: text("label_hi"),
    labelMr: text("label_mr"),
    /** The law or reason, shown to the owner and to reviewers. */
    lawNote: text("law_note").notNull(),
    needsNumber: boolean("needs_number").notNull().default(true),
    needsExpiry: boolean("needs_expiry").notNull().default(false),
    needsAuthority: boolean("needs_authority").notNull().default(false),
    status: text("status", { enum: ["ACTIVE", "INACTIVE"] }).notNull().default("ACTIVE"),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("shop_document_types_label_uq").on(sql`lower(${t.label})`)],
);
export type ShopDocumentType = typeof shopDocumentTypes.$inferSelect;

/**
 * Which documents each kind of shop needs, and how (src/lib/shop-document-rules.ts): one row per
 * document and scope (ALL, FOOD, DOCTOR — migration 0165 — or TYPE:<shop type>). No row for a shop: the document is not asked.
 * live_shops_due_at: set when an admin makes a document needed (or raises it from optional) — a shop
 * already live is not suspended for it before then. updated_by: no foreign key, as above.
 */
export const shopDocumentRules = pgTable(
  "shop_document_rules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    docKey: text("doc_key").notNull(),
    scope: text("scope").notNull(),
    level: text("level", { enum: ["MUST_HAVE", "PROMISE", "OPTIONAL"] }).notNull(),
    liveShopsDueAt: timestamp("live_shops_due_at", { withTimezone: true }),
    note: text("note"),
    updatedBy: uuid("updated_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("shop_document_rules_doc_scope_uq").on(t.docKey, t.scope)],
);
export type ShopDocumentRule = typeof shopDocumentRules.$inferSelect;

export const DRAFT_CHECK_STATUSES = ["NOT_SUBMITTED", "PENDING", "VERIFIED", "FAILED", "EXPIRED", "MANUAL_REVIEW"] as const;
export type DraftCheckStatus = (typeof DRAFT_CHECK_STATUSES)[number];

/**
 * Onboarding wizard (0108, docs/shop-onboarding-wizard-2026-10): a registration
 * in progress, before its shop row exists. GSTIN first — its government record
 * fills the shop's name and address, and the PAN inside it is checked in the
 * background; or PAN alone with the "not GST-registered" declaration. Numbers
 * are stored like seller_verifications: ciphertext, masked form and blind index.
 * One OPEN draft per owner. owner_id is a platform user: no foreign key (seller
 * database), checked in the service.
 */
export const shopRegistrationDrafts = pgTable(
  "shop_registration_drafts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id").notNull(),
    /** docs/onboarding-v2-2026-11 (0215): "v2" when the draft follows the onboarding_v2 order; null = the original wizard. */
    flowVersion: text("flow_version"),
    /**
     * 0231 (owner, 28-Nov-2026): "v3" — a v2 draft started after the new order (referral → identity → seller agreement
     * accepted early → GST / PAN → fee → type → address + pin → live → licences after go-live). Null: the v2 order.
     */
    flowOrder: text("flow_order", { enum: ["v3"] }),
    /** 0231: the seller agreement accepted at step 2 (template text; ticks + typed name), applied when the shop is created. */
    earlyAgreementAcceptedAt: timestamp("early_agreement_accepted_at", { withTimezone: true }),
    earlyAgreementName: text("early_agreement_name"),
    earlyAgreementIp: text("early_agreement_ip"),
    earlyAgreementUserAgent: text("early_agreement_user_agent"),
    /** The published texts shown and the ticks given (see onboarding-v2/early-agreement.ts EarlyAgreementRecord). */
    earlyAgreementDocuments: jsonb("early_agreement_documents").$type<Record<string, unknown>>(),
    earlyAgreementAppliedAt: timestamp("early_agreement_applied_at", { withTimezone: true }),
    identityVerifiedAt: timestamp("identity_verified_at", { withTimezone: true }),
    /** SHOP or WHOLESALE: picks the v2 registration fee (rule onboardingV2). */
    feeKind: text("fee_kind", { enum: ["SHOP", "WHOLESALE"] }),
    feePaise: integer("fee_paise"),
    feePaymentIntentId: uuid("fee_payment_intent_id"),
    feePaidAt: timestamp("fee_paid_at", { withTimezone: true }),
    /** 0229 (docs/fee-pay-later-2026-11): the owner chose "Pay later" on the fee step (a shop_fee_pay_later request). */
    feeDeferredAt: timestamp("fee_deferred_at", { withTimezone: true }),
    slaAcceptedAt: timestamp("sla_accepted_at", { withTimezone: true }),
    /** OPEN while the owner fills it in; SUBMITTED once the shop exists (payment next); COMPLETED once the shop is live (0113). */
    status: text("status", { enum: ["OPEN", "SUBMITTED", "COMPLETED", "ABANDONED"] }).notNull().default("OPEN"),
    /** GSTIN: the GST record leads. PAN_ONLY: no GSTIN, PAN + declaration. */
    route: text("route", { enum: ["GSTIN", "PAN_ONLY"] }),

    gstinEncrypted: text("gstin_encrypted"),
    gstinMasked: text("gstin_masked"),
    gstinHash: text("gstin_hash"),
    gstStatus: text("gst_status", { enum: DRAFT_CHECK_STATUSES }).notNull().default("NOT_SUBMITTED"),
    /** Normalised source fields (legal and trade name, address, state, PIN, constitution) — never the raw response. */
    gstRecord: jsonb("gst_record").$type<Record<string, unknown>>().notNull().default({}),
    gstProviderId: text("gst_provider_id"),
    gstProviderRef: text("gst_provider_ref"),
    gstErrorCode: text("gst_error_code"),
    gstIdempotencyKey: text("gst_idempotency_key"),
    gstCheckedAt: timestamp("gst_checked_at", { withTimezone: true }),
    gstVerifiedAt: timestamp("gst_verified_at", { withTimezone: true }),

    panEncrypted: text("pan_encrypted"),
    panMasked: text("pan_masked"),
    panHash: text("pan_hash"),
    panStatus: text("pan_status", { enum: DRAFT_CHECK_STATUSES }).notNull().default("NOT_SUBMITTED"),
    panRecord: jsonb("pan_record").$type<Record<string, unknown>>().notNull().default({}),
    /** 0–100: the PAN holder's name against the GST legal / trade name (GSTIN route only). */
    panNameMatchScore: integer("pan_name_match_score"),
    panProviderId: text("pan_provider_id"),
    panProviderRef: text("pan_provider_ref"),
    panErrorCode: text("pan_error_code"),
    panIdempotencyKey: text("pan_idempotency_key"),
    panCheckedAt: timestamp("pan_checked_at", { withTimezone: true }),
    panVerifiedAt: timestamp("pan_verified_at", { withTimezone: true }),

    /** PAN_ONLY: the "this shop is not GST-registered" declaration, reviewed by an admin once the shop exists. */
    noGstDeclaredAt: timestamp("no_gst_declared_at", { withTimezone: true }),
    noGstDeclarationVersion: text("no_gst_declaration_version"),

    /** DPDP Act 2023: consent to the government checks, with the notice version shown. */
    consentGivenAt: timestamp("consent_given_at", { withTimezone: true }),
    consentVersion: text("consent_version"),
    /** Paid-check limit: owner submissions in the current one-hour window. */
    checkWindowStartedAt: timestamp("check_window_started_at", { withTimezone: true }),
    checksInWindow: integer("checks_in_window").notNull().default(0),

    /** Step 2 (0113): the shop details step — see DraftShopDetails in services/shop-registration-draft.ts. */
    details: jsonb("details").$type<Record<string, unknown>>().notNull().default({}),
    /** "Do you have Udyam / FSSAI?" — null until answered. */
    hasUdyam: boolean("has_udyam"),
    hasFssai: boolean("has_fssai"),
    /** 0115: "I don't have the Shop Act now" — then the documents promise is needed before payment. */
    hasShopAct: boolean("has_shop_act"),
    /** 0115: the owner ticked "I will provide all relevant documents within 30 days". */
    documentsPromisedAt: timestamp("documents_promised_at", { withTimezone: true }),
    /** The map pin the owner confirmed. */
    latitude: text("latitude"),
    longitude: text("longitude"),
    locationAddress: text("location_address"),
    locationConfirmedAt: timestamp("location_confirmed_at", { withTimezone: true }),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),

    /** 0120: the referral code given on the first step (null: none), and when that step was answered. */
    referralCode: text("referral_code"),
    referralAnsweredAt: timestamp("referral_answered_at", { withTimezone: true }),
    /** 0120: the shop's email — the account's, or another one confirmed with an emailed code. */
    shopEmail: text("shop_email"),
    shopEmailConfirmedAt: timestamp("shop_email_confirmed_at", { withTimezone: true }),
    /** 0120: "Do you have your documents handy?" — false: checked now; true: uploaded after go-live; null: not asked. */
    documentsLater: boolean("documents_later"),

    /**
     * 0187 (onboarding WP7, one assisted mode): the dealer, dealer employee or operator who fills in the
     * wizard for the owner under a valid owner-consent session (dealer_assisted_sessions or
     * shop_onboarding_sessions, `assisted_session_id`). Null: the owner registers alone. Core tables:
     * no foreign keys; checked in services/assisted-onboarding.ts.
     */
    assistedByUserId: uuid("assisted_by_user_id"),
    assistedRole: text("assisted_role", { enum: ["DEALER", "DEALER_EMPLOYEE", "OPERATOR"] }),
    assistedSessionId: uuid("assisted_session_id"),

    /** Set when the wizard creates the shop from this draft. */
    shopId: uuid("shop_id").references((): AnyPgColumn => shops.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("shop_registration_drafts_open_owner_unique").on(t.ownerId).where(sql`${t.status} = 'OPEN'`),
    index("shop_registration_drafts_gstin_hash_idx").on(t.gstinHash).where(sql`${t.gstinHash} IS NOT NULL`),
    index("shop_registration_drafts_status_idx").on(t.status, t.updatedAt),
    index("shop_registration_drafts_shop_idx").on(t.shopId).where(sql`${t.shopId} IS NOT NULL`),
    index("shop_registration_drafts_assisted_idx").on(t.assistedByUserId, t.updatedAt).where(sql`${t.assistedByUserId} IS NOT NULL`),
    check("shop_registration_drafts_assisted_role", sql`${t.assistedRole} IS NULL OR ${t.assistedRole} in ('DEALER', 'DEALER_EMPLOYEE', 'OPERATOR')`),
    check("shop_registration_drafts_status", sql`${t.status} in ('OPEN', 'SUBMITTED', 'COMPLETED', 'ABANDONED')`),
    check("shop_registration_drafts_route", sql`${t.route} IS NULL OR ${t.route} in ('GSTIN', 'PAN_ONLY')`),
    check("shop_registration_drafts_flow_order", sql`${t.flowOrder} IS NULL OR ${t.flowOrder} in ('v3')`),
  ],
);

/**
 * Onboarding Phase B (B3, drizzle/0145): when each shop registration first reached each wizard step —
 * the onboarding funnel's time-per-step and drop-off. Written once per (draft, step).
 */
export const shopOnboardingSteps = pgTable(
  "shop_onboarding_steps",
  {
    draftId: uuid("draft_id")
      .notNull()
      .references(() => shopRegistrationDrafts.id, { onDelete: "cascade" }),
    step: text("step").notNull(),
    reachedAt: timestamp("reached_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ name: "shop_onboarding_steps_pk", columns: [t.draftId, t.step] }), index("shop_onboarding_steps_reached_idx").on(t.reachedAt)],
);
export type ShopRegistrationDraft = typeof shopRegistrationDrafts.$inferSelect;

/**
 * Onboarding Phase 2 (WP4, migration 0147): notices due later — written and moved on by the user's
 * own actions (a saved registration step sets its reminder 24 h ahead), sent by the every-minute
 * notification job when due (services/scheduled-notices.ts). `key` makes one row per subject.
 */
export const scheduledNotices = pgTable(
  "scheduled_notices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    kind: text("kind").notNull(),
    key: text("key").notNull(),
    stage: integer("stage").notNull().default(1),
    dueAt: timestamp("due_at", { withTimezone: true }).notNull(),
    payload: jsonb("payload").$type<Record<string, string | null>>().notNull().default({}),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("scheduled_notices_key_unique").on(t.key),
    index("scheduled_notices_due_idx").on(t.dueAt).where(sql`${t.sentAt} IS NULL AND ${t.cancelledAt} IS NULL`),
  ],
);
export type ScheduledNotice = typeof scheduledNotices.$inferSelect;

export const DRAFT_CHECK_DOC_TYPES = ["UDYAM", "FSSAI", "SHOP_ACT"] as const;
export type DraftCheckDocType = (typeof DRAFT_CHECK_DOC_TYPES)[number];

/**
 * Onboarding wizard step 2 (0113): the draft's Udyam, FSSAI and Shop Act checks,
 * one row per document, stored like seller_verifications (ciphertext, masked form,
 * blind index). Copied to seller_verifications when the shop is created.
 */
export const shopRegistrationDraftChecks = pgTable(
  "shop_registration_draft_checks",
  {
    draftId: uuid("draft_id")
      .notNull()
      .references(() => shopRegistrationDrafts.id, { onDelete: "cascade" }),
    docType: text("doc_type", { enum: DRAFT_CHECK_DOC_TYPES }).notNull(),
    numberEncrypted: text("number_encrypted"),
    numberMasked: text("number_masked"),
    numberHash: text("number_hash"),
    status: text("status", { enum: DRAFT_CHECK_STATUSES }).notNull().default("NOT_SUBMITTED"),
    /** Normalised source fields (name, status, PIN, …) — never the raw response. */
    record: jsonb("record").$type<Record<string, unknown>>().notNull().default({}),
    validUntil: date("valid_until"),
    providerId: text("provider_id"),
    providerRef: text("provider_ref"),
    errorCode: text("error_code"),
    idempotencyKey: text("idempotency_key"),
    consentGivenAt: timestamp("consent_given_at", { withTimezone: true }),
    consentVersion: text("consent_version"),
    checkedAt: timestamp("checked_at", { withTimezone: true }),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.draftId, t.docType] }),
    check("shop_registration_draft_checks_doc_type", sql`${t.docType} in ('UDYAM', 'FSSAI', 'SHOP_ACT')`),
  ],
);
export type ShopRegistrationDraftCheck = typeof shopRegistrationDraftChecks.$inferSelect;

/**
 * Owner decision B (0113, docs/shop-onboarding-wizard-2026-10): a mandatory seller
 * document a shop may go live with while an admin still reviews it (Shop Act; the
 * no-GSTIN declaration). shop_kyc_complete counts it while PENDING / MANUAL_REVIEW.
 */
export const shopDeferredDocumentReviews = pgTable(
  "shop_deferred_document_reviews",
  {
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "cascade" }),
    docType: text("doc_type", { enum: ["GSTIN", "SHOP_ACT"] }).notNull(),
    source: text("source").notNull().default("ONBOARDING_WIZARD"),
    reason: text("reason").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.shopId, t.docType] })],
);

/**
 * 0115: reminders to a live shop missing a mandatory document, sent on the 1st and 15th
 * (rule shopDocumentFollowUp). The shop is suspended after the last one; the rows are
 * cleared once its documents are complete or it is suspended, so a reactivated shop starts again.
 */
export const shopDocumentReminders = pgTable(
  "shop_document_reminders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "cascade" }),
    sentOn: date("sent_on", { mode: "string" }).notNull(),
    reminderNo: integer("reminder_no").notNull(),
    missingDocTypes: text("missing_doc_types").array().notNull().default(sql`'{}'::text[]`),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("shop_document_reminders_shop_day_uq").on(t.shopId, t.sentOn),
    check("shop_document_reminders_no_positive", sql`${t.reminderNo} > 0`),
  ],
);
export type ShopDocumentReminder = typeof shopDocumentReminders.$inferSelect;

export const COMMISSION_MILESTONES = ["REGISTERED", "VERIFIED_CATALOGUE", "ACTIVATED"] as const;
/** Ledger milestones: the three above, and for TIERED (0136) TRADING, RENEWAL and MONTHLY (target bonuses). */
export const LEDGER_MILESTONES = [...COMMISSION_MILESTONES, "TRADING", "RENEWAL", "MONTHLY"] as const;
export type LedgerMilestone = (typeof LEDGER_MILESTONES)[number];
export type CommissionMilestone = (typeof COMMISSION_MILESTONES)[number];
export const COMMISSION_STATUSES = ["EARNED", "PENDING", "APPROVED", "PAID", "REVERSED", "ON_HOLD"] as const;
export type CommissionStatus = (typeof COMMISSION_STATUSES)[number];

/** Commission rules (0107): versioned — an edit adds a new version; accruals keep the version they were earned under. ADMIN only. */
export const dealerCommissionRules = pgTable(
  "dealer_commission_rules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ruleKey: uuid("rule_key").notNull(),
    version: integer("version").notNull(),
    shopScope: text("shop_scope", { enum: ["STANDARD", "WHOLESALE", "ALL"] }).notNull().default("STANDARD"),
    /** geo_areas DISTRICT code; NULL = every district. */
    districtCode: text("district_code"),
    milestone: text("milestone", { enum: COMMISSION_MILESTONES }).notNull(),
    fixedPaise: integer("fixed_paise").notNull().default(0),
    /** Basis points of the registration fee actually paid (before GST). */
    percentBp: integer("percent_bp").notNull().default(0),
    effectiveFrom: date("effective_from").notNull(),
    effectiveTo: date("effective_to"),
    status: text("status", { enum: ["ACTIVE", "SUPERSEDED", "DISABLED"] }).notNull().default("ACTIVE"),
    changeReason: text("change_reason").notNull(),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("dealer_commission_rules_version_unique").on(t.ruleKey, t.version),
    index("dealer_commission_rules_lookup_idx").on(t.milestone, t.status),
  ],
);
export type DealerCommissionRule = typeof dealerCommissionRules.$inferSelect;

/** One row: the per-shop cap, how a fixed rule's bonus is figured, the catalogue size, branch eligibility. ADMIN only. */
export const dealerCommissionSettings = pgTable("dealer_commission_settings", {
  id: text("id").primaryKey().default("default"),
  capPaise: integer("cap_paise").notNull().default(99900),
  fixedBonusBase: text("fixed_bonus_base", { enum: ["FEE", "BASE_AMOUNT"] }).notNull().default("FEE"),
  catalogueMinProducts: integer("catalogue_min_products").notNull().default(10),
  branchEligible: boolean("branch_eligible").notNull().default(false),
  /**
   * 0117 (owner, 29 Oct 2026). BASE_PERCENT: a dealer earns one base % of the
   * registration fee paid (before GST, after any coupon), all when the shop is
   * approved; each rating point above or below 5.0 moves it by ratingStepBp.
   * MILESTONE_RULES: the earlier fixed / % rules per milestone.
   */
  commissionModel: text("commission_model", { enum: ["BASE_PERCENT", "MILESTONE_RULES"] }).notNull().default("BASE_PERCENT"),
  /** Default base commission, basis points of the fee (4000 = 40%); a dealer may have their own. */
  basePercentBp: integer("base_percent_bp").notNull().default(4000),
  /** Default change per 1.0 of rating above or below 5.0, basis points (100 = 1 percentage point). */
  ratingStepBp: integer("rating_step_bp").notNull().default(100),
  /** Monthly payout (0116): the day (1–28, IST) the previous month is closed and its payouts drafted. */
  payoutDayOfMonth: integer("payout_day_of_month").notNull().default(5),
  /** At the month's close, approve EARNED entries of that month first (an admin still pays). On by default (owner, 29 Oct 2026). */
  autoApproveAtMonthEnd: boolean("auto_approve_at_month_end").notNull().default(true),
  updatedBy: uuid("updated_by"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
export type DealerCommissionSettings = typeof dealerCommissionSettings.$inferSelect;

/** Rating slabs (0107): cumulative activated shops → rating. ADMIN only. */
export const dealerRatingSlabs = pgTable(
  "dealer_rating_slabs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    minShops: integer("min_shops").notNull(),
    rating: numeric("rating", { precision: 3, scale: 1, mode: "number" }).notNull(),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("dealer_rating_slabs_min_unique").on(t.minShops)],
);
export type DealerRatingSlab = typeof dealerRatingSlabs.$inferSelect;

export const dealerRatingHistory = pgTable(
  "dealer_rating_history",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    dealerId: uuid("dealer_id")
      .notNull()
      .references(() => dealers.id, { onDelete: "cascade" }),
    oldRating: numeric("old_rating", { precision: 3, scale: 1, mode: "number" }).notNull(),
    newRating: numeric("new_rating", { precision: 3, scale: 1, mode: "number" }).notNull(),
    kind: text("kind", { enum: ["AUTO", "START", "MANUAL"] }).notNull(),
    activatedShops: integer("activated_shops").notNull(),
    reason: text("reason").notNull(),
    changedBy: uuid("changed_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("dealer_rating_history_dealer_idx").on(t.dealerId, t.createdAt)],
);
export type DealerRatingHistory = typeof dealerRatingHistory.$inferSelect;

/** A payout to one dealer (0107): the bank transfer is made outside GoKesari; its reference is recorded here. */
export const dealerPayoutBatches = pgTable(
  "dealer_payout_batches",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    dealerId: uuid("dealer_id")
      .notNull()
      .references(() => dealers.id, { onDelete: "restrict" }),
    /**
     * 0139: DRAFT → APPROVED (a second admin, maker-checker) → PROCESSING (sent to the payout
     * provider, rule dealerAutoPayout) → PAID with the UTR; FAILED waits for a retry or for finance
     * (needs_review). An admin can still pay by hand from DRAFT, APPROVED or FAILED.
     */
    status: text("status", { enum: ["DRAFT", "APPROVED", "PROCESSING", "FAILED", "PAID", "CANCELLED"] }).notNull().default("DRAFT"),
    totalPaise: integer("total_paise").notNull(),
    paymentReference: text("payment_reference"),
    note: text("note"),
    /** 0136: the team member this payout is for (TIERED, paid directly); null = the dealer itself. */
    memberId: uuid("member_id").references(() => dealerSalespeople.id, { onDelete: "restrict" }),
    /** 0136: income-tax TDS (rule dealerPayoutTds) — total_paise is the gross; net = gross − TDS. */
    tdsPaise: integer("tds_paise").notNull().default(0),
    tdsRateBp: integer("tds_rate_bp").notNull().default(0),
    /** 0139 (gap report C1 / D3): the payee's PAN (blind index) — one payout per PAN per month. */
    payeePanHash: text("payee_pan_hash"),
    /** 0142 (gap report D3): the dated TDS row (commission_tds_rates, core: no FK), section and certificate applied. */
    tdsRateId: uuid("tds_rate_id"),
    tdsSection: text("tds_section"),
    tdsCertificateId: uuid("tds_certificate_id"),
    /** UNCONFIRMED_RATE / NO_RATE (blocks paying until overridden), REVERSAL_PRIOR_FY (for the CA). */
    tdsFlag: text("tds_flag"),
    tdsOverrideReason: text("tds_override_reason"),
    tdsOverrideBy: uuid("tds_override_by"),
    approvedBy: uuid("approved_by"),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    provider: text("provider"),
    providerRef: text("provider_ref"),
    /** 0186: the id the provider knows the current attempt by, saved before the request is sent. */
    providerTransferId: text("provider_transfer_id"),
    /** 0186: when the current attempt was sent. */
    sentAt: timestamp("sent_at", { withTimezone: true }),
    attempts: integer("attempts").notNull().default(0),
    nextRetryAt: timestamp("next_retry_at", { withTimezone: true }),
    needsReview: boolean("needs_review").notNull().default(false),
    failureReason: text("failure_reason"),
    /** Monthly payout (0116): the month closed into this payout ("2026-10"); null for one made by hand. */
    periodMonth: text("period_month"),
    /** Null for a payout the monthly job drafted (0116). */
    createdBy: uuid("created_by"),
    paidBy: uuid("paid_by"),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    /** 0225 (docs/flows-v3/wave4.md, flag flow_f22): GST added for a GST-registered dealer; net = gross + GST − TDS. */
    gstPaise: integer("gst_paise").notNull().default(0),
    gstRateBp: integer("gst_rate_bp").notNull().default(0),
    /** 0222: the commission invoice (dealer_commission_invoices) issued for this payout. */
    gstInvoiceId: uuid("gst_invoice_id"),
  },
  (t) => [
    index("dealer_payout_batches_dealer_idx").on(t.dealerId, t.createdAt),
    index("dealer_payout_batches_member_idx").on(t.memberId).where(sql`${t.memberId} IS NOT NULL`),
    index("dealer_payout_batches_pan_idx").on(t.payeePanHash, t.periodMonth).where(sql`${t.payeePanHash} IS NOT NULL`),
    index("dealer_payout_batches_retry_idx").on(t.status, t.nextRetryAt),
    index("dealer_payout_batches_provider_ref_idx").on(t.providerRef).where(sql`${t.providerRef} IS NOT NULL`),
    uniqueIndex("dealer_payout_batches_provider_transfer_id_unique").on(t.providerTransferId).where(sql`${t.providerTransferId} IS NOT NULL`),
    check("dealer_payout_batches_status", sql`${t.status} in ('DRAFT', 'APPROVED', 'PROCESSING', 'FAILED', 'PAID', 'CANCELLED')`),
    check("dealer_payout_batches_tds", sql`${t.tdsPaise} >= 0 AND ${t.tdsPaise} <= greatest(${t.totalPaise}, 0) AND ${t.tdsRateBp} BETWEEN 0 AND 10000`),
  ],
);
export type DealerPayoutBatch = typeof dealerPayoutBatches.$inferSelect;

/** 0258 (docs/dealer-sbi-payout-2026-12): one payment file of dealer payouts given to GoKesari's own bank (SBI). */
export const dealerBankRuns = pgTable("dealer_bank_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  runNumber: serial("run_number").notNull().unique(),
  status: text("status", { enum: ["WITH_BANK", "DONE", "CANCELLED"] }).notNull().default("WITH_BANK"),
  payDate: date("pay_date").notNull(),
  itemCount: integer("item_count").notNull(),
  totalPaise: bigint("total_paise", { mode: "number" }).notNull(),
  createdBy: uuid("created_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  cancelledBy: uuid("cancelled_by"),
  cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  cancelReason: text("cancel_reason"),
});
export type DealerBankRun = typeof dealerBankRuns.$inferSelect;

/** 0258: a payout in a payment file. The unique index keeps a payout out of a second file while one may still pay it. */
export const dealerBankRunItems = pgTable(
  "dealer_bank_run_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    runId: uuid("run_id")
      .notNull()
      .references(() => dealerBankRuns.id, { onDelete: "restrict" }),
    payoutId: uuid("payout_id")
      .notNull()
      .references(() => dealerPayoutBatches.id, { onDelete: "restrict" }),
    /** Short reference printed in the file ("GKC00012003"): finds the payout again in the bank's result file. */
    reference: text("reference").notNull().unique(),
    amountPaise: bigint("amount_paise", { mode: "number" }).notNull(),
    /** Encrypted JSON {name, accountNumber, ifsc} as it went to the bank. */
    bankLineEnc: text("bank_line_enc").notNull(),
    /** Fingerprint of account + IFSC: tells an account already paid before from a new beneficiary. */
    bankKey: text("bank_key").notNull(),
    accountLast4: text("account_last4").notNull(),
    payeeName: text("payee_name").notNull(),
    status: text("status", { enum: ["WITH_BANK", "PAID", "REJECTED", "CANCELLED"] }).notNull().default("WITH_BANK"),
    utr: text("utr"),
    failureReason: text("failure_reason"),
    settledBy: uuid("settled_by"),
    settledAt: timestamp("settled_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("dealer_bank_run_items_payout_open").on(t.payoutId).where(sql`${t.status} IN ('WITH_BANK', 'PAID')`),
    index("dealer_bank_run_items_run_idx").on(t.runId),
    index("dealer_bank_run_items_bank_key_idx").on(t.bankKey).where(sql`${t.status} = 'PAID'`),
  ],
);
export type DealerBankRunItem = typeof dealerBankRunItems.$inferSelect;

/** Monthly payout (0116): one row per closed month — the guard that makes a close run once. */
export const dealerCommissionMonths = pgTable("dealer_commission_months", {
  periodMonth: text("period_month").primaryKey(),
  closedAt: timestamp("closed_at", { withTimezone: true }).notNull().defaultNow(),
  /** Null when the scheduled job closed it. */
  closedBy: uuid("closed_by"),
  autoApproved: integer("auto_approved").notNull().default(0),
  payouts: integer("payouts").notNull().default(0),
  totalPaise: integer("total_paise").notNull().default(0),
  summary: jsonb("summary").$type<Record<string, unknown>>().notNull().default({}),
});
export type DealerCommissionMonth = typeof dealerCommissionMonths.$inferSelect;

/** The commission ledger (0107): accruals per milestone, reversals (negative) and adjustments. */
export const dealerCommissionLedger = pgTable(
  "dealer_commission_ledger",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    dealerId: uuid("dealer_id")
      .notNull()
      .references(() => dealers.id, { onDelete: "restrict" }),
    salespersonId: uuid("salesperson_id").references(() => dealerSalespeople.id, { onDelete: "set null" }),
    /** Null only for a monthly target bonus (BONUS) or territory order income (TERRITORY), which belong to no one shop. */
    shopId: uuid("shop_id").references(() => shops.id, { onDelete: "restrict" }),
    milestone: text("milestone", { enum: LEDGER_MILESTONES }).notNull(),
    kind: text("kind", { enum: ["ACCRUAL", "REVERSAL", "ADJUSTMENT"] }).notNull().default("ACCRUAL"),
    /** 0136: what the entry is for (one statement line per type). BASE: the standard model. */
    entryType: text("entry_type", { enum: COMMISSION_ENTRY_TYPES }).notNull().default("BASE"),
    /** 0179: the scheme assignment and component this line was calculated from (scheme calculator). */
    schemeAssignmentId: uuid("scheme_assignment_id"),
    schemeComponentId: text("scheme_component_id"),
    /** 0136: who is paid — a team member; null = the dealer (main dealer) itself. */
    payeeMemberId: uuid("payee_member_id").references(() => dealerSalespeople.id, { onDelete: "restrict" }),
    /** 0136: the payee's level in the network (1 main dealer, 2, 3); null for BASE entries. */
    level: smallint("level"),
    /**
     * 0136: one accrual per key (with above_cap) — "D1:<shop>", "RN:<payment>",
     * "BN:<dealer>:<payee>:<month>"… Null on BASE accruals, which keep the old
     * key (shop, milestone).
     */
    accrualKey: text("accrual_key"),
    ruleId: uuid("rule_id").references(() => dealerCommissionRules.id, { onDelete: "restrict" }),
    ruleVersion: integer("rule_version"),
    feePaise: integer("fee_paise").notNull().default(0),
    basePaise: integer("base_paise").notNull().default(0),
    rating: numeric("rating", { precision: 3, scale: 1, mode: "number" }),
    bonusBp: integer("bonus_bp").notNull().default(0),
    bonusPaise: integer("bonus_paise").notNull().default(0),
    amountPaise: integer("amount_paise").notNull(),
    status: text("status", { enum: COMMISSION_STATUSES }).notNull().default("EARNED"),
    /** ON_HOLD rows remember the status they were held from. */
    heldFromStatus: text("held_from_status", { enum: COMMISSION_STATUSES }),
    /** The part of a milestone above the per-shop cap: PENDING until an admin overrides. */
    aboveCap: boolean("above_cap").notNull().default(false),
    reversesId: uuid("reverses_id").references((): AnyPgColumn => dealerCommissionLedger.id, { onDelete: "restrict" }),
    payoutBatchId: uuid("payout_batch_id").references(() => dealerPayoutBatches.id, { onDelete: "set null" }),
    approvedBy: uuid("approved_by"),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    note: text("note"),
    /** 0157 franchise (docs/franchise): the allocation, zone, config version and calculation run behind the entry. */
    franchiseAllocationId: uuid("franchise_allocation_id"),
    franchiseZoneId: text("franchise_zone_id"),
    configVersion: integer("config_version"),
    calcRunId: text("calc_run_id"),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("dealer_commission_ledger_accrual_key_unique")
      .on(sql`coalesce(${t.accrualKey}, 'BASE:' || ${t.shopId}::text || ':' || ${t.milestone})`, t.aboveCap)
      .where(sql`${t.kind} = 'ACCRUAL'`),
    index("dealer_commission_ledger_payee_idx").on(t.payeeMemberId).where(sql`${t.payeeMemberId} IS NOT NULL`),
    check("dealer_commission_ledger_shop", sql`${t.shopId} IS NOT NULL OR ${t.entryType} IN ('BONUS', 'TERRITORY')`),
    index("dealer_commission_ledger_dealer_idx").on(t.dealerId, t.status, t.createdAt),
    index("dealer_commission_ledger_shop_idx").on(t.shopId),
    index("dealer_commission_ledger_batch_idx").on(t.payoutBatchId).where(sql`${t.payoutBatchId} IS NOT NULL`),
  ],
);
export type DealerCommissionEntry = typeof dealerCommissionLedger.$inferSelect;

/**
 * TIERED (0136): one row per shop of a TIERED dealer, written when the shop is
 * ACTIVATED. It freezes who earns what on the shop — the direct earner, the
 * lead and main-dealer overrides and any development bonus — so a later
 * promotion or rate change never alters it, and it tracks the TRADING
 * milestone (N delivered orders within D days of activation) or its lapse.
 */
export const dealerTierShopPlans = pgTable(
  "dealer_tier_shop_plans",
  {
    shopId: uuid("shop_id")
      .primaryKey()
      .references(() => shops.id, { onDelete: "restrict" }),
    dealerId: uuid("dealer_id")
      .notNull()
      .references(() => dealers.id, { onDelete: "restrict" }),
    /** Who signed the shop; null = the main dealer itself. */
    directMemberId: uuid("direct_member_id").references(() => dealerSalespeople.id, { onDelete: "restrict" }),
    directLevel: smallint("direct_level").notNull(),
    /** The team lead earning the override; null when there is none (or the lead signed it). */
    leadMemberId: uuid("lead_member_id").references(() => dealerSalespeople.id, { onDelete: "restrict" }),
    /** Main-dealer override paid (false when the main dealer signed the shop itself). */
    mainOverride: boolean("main_override").notNull(),
    developmentId: uuid("development_id"),
    developmentMemberId: uuid("development_member_id").references(() => dealerSalespeople.id, { onDelete: "restrict" }),
    feePaise: integer("fee_paise").notNull(),
    directBp: integer("direct_bp").notNull(),
    ratingAdjustmentBp: integer("rating_adjustment_bp").notNull().default(0),
    firstPartBp: integer("first_part_bp").notNull(),
    leadOverrideBp: integer("lead_override_bp").notNull(),
    mainOverrideBp: integer("main_override_bp").notNull(),
    /** Franchise brief 21-Nov-2026 §3: A = free dealership, B = paid franchise; the case A1–A4 / B1–B4; for B the franchise. */
    model: text("model", { enum: ["A", "B"] }).notNull().default("A"),
    caseCode: text("case_code"),
    franchiseAllocationId: uuid("franchise_allocation_id"),
    franchiseZoneId: text("franchise_zone_id"),
    developmentBp: integer("development_bp").notNull().default(0),
    tradingOrders: integer("trading_orders").notNull(),
    activatedAt: timestamp("activated_at", { withTimezone: true }).notNull(),
    tradingDeadline: timestamp("trading_deadline", { withTimezone: true }).notNull(),
    status: text("status", { enum: TIER_PLAN_STATUSES }).notNull().default("PENDING"),
    deliveredOrders: integer("delivered_orders").notNull().default(0),
    tradingAt: timestamp("trading_at", { withTimezone: true }),
    lapsedAt: timestamp("lapsed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("dealer_tier_shop_plans_dealer_idx").on(t.dealerId, t.status),
    index("dealer_tier_shop_plans_deadline_idx").on(t.tradingDeadline).where(sql`${t.status} = 'PENDING'`),
    check("dealer_tier_shop_plans_status", sql`${t.status} in ('PENDING', 'TRADING', 'LAPSED', 'REVERSED')`),
    check("dealer_tier_shop_plans_level", sql`${t.directLevel} in (1, 2, 3)`),
  ],
);
export type DealerTierShopPlan = typeof dealerTierShopPlans.$inferSelect;

/**
 * TIERED (0136): an agent promoted to TEAM_LEAD leaves his former lead a
 * development bonus (bp of the fee) on the shops his new team activates
 * between starts_at and ends_at.
 */
export const dealerTeamDevelopments = pgTable(
  "dealer_team_developments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    dealerId: uuid("dealer_id")
      .notNull()
      .references(() => dealers.id, { onDelete: "restrict" }),
    beneficiaryMemberId: uuid("beneficiary_member_id")
      .notNull()
      .references(() => dealerSalespeople.id, { onDelete: "restrict" }),
    teamLeadMemberId: uuid("team_lead_member_id")
      .notNull()
      .references(() => dealerSalespeople.id, { onDelete: "restrict" }),
    bp: integer("bp").notNull(),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    reason: text("reason").notNull(),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("dealer_team_developments_lead_idx").on(t.teamLeadMemberId, t.endsAt),
    check("dealer_team_developments_bp", sql`${t.bp} BETWEEN 0 AND 10000`),
    check("dealer_team_developments_window", sql`${t.endsAt} > ${t.startsAt}`),
    check("dealer_team_developments_people", sql`${t.beneficiaryMemberId} <> ${t.teamLeadMemberId}`),
  ],
);
export type DealerTeamDevelopment = typeof dealerTeamDevelopments.$inferSelect;

/**
 * 0151 (owner, 20-Nov-2026; docs/dealer-programme/TERRITORY_DEALER.md): an
 * exclusive territory a TIERED dealer holds for a yearly fee. ACTIVE while the
 * fee is paid (paid_until in the future); EXPIRED once it lapses (the pincodes
 * stay his for the grace days, then are released); CANCELLED by an admin.
 */
export const dealerExclusiveTerritories = pgTable(
  "dealer_exclusive_territories",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    dealerId: uuid("dealer_id")
      .notNull()
      .references(() => dealers.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    status: text("status", { enum: TERRITORY_STATUSES }).notNull().default("AWAITING_FEE"),
    /** The yearly fee, GST included. */
    feePaise: integer("fee_paise").notNull(),
    /** Paid up to (exclusive); null until the first fee is paid. */
    paidUntil: timestamp("paid_until", { withTimezone: true }),
    activatedAt: timestamp("activated_at", { withTimezone: true }),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    endReason: text("end_reason"),
    /** The latest performance rating and share (daily job), shown on the screens. */
    rating: numeric("rating", { precision: 3, scale: 1, mode: "number" }).notNull().default(5),
    shareBp: integer("share_bp").notNull().default(2000),
    ratedAt: timestamp("rated_at", { withTimezone: true }),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("dealer_exclusive_territories_dealer_idx").on(t.dealerId),
    check("dealer_exclusive_territories_status", sql`${t.status} IN ('AWAITING_FEE', 'ACTIVE', 'EXPIRED', 'CANCELLED')`),
    check("dealer_exclusive_territories_fee", sql`${t.feePaise} > 0`),
    check("dealer_exclusive_territories_share", sql`${t.shareBp} BETWEEN 0 AND 10000`),
  ],
);
export type DealerExclusiveTerritory = typeof dealerExclusiveTerritories.$inferSelect;

/**
 * 0151: the pincodes of a territory. A pincode is held by at most one
 * territory at a time (unique while not released) — the exclusivity.
 */
export const dealerTerritoryPincodes = pgTable(
  "dealer_territory_pincodes",
  {
    territoryId: uuid("territory_id")
      .notNull()
      .references(() => dealerExclusiveTerritories.id, { onDelete: "restrict" }),
    pincode: text("pincode").notNull(),
    heldFrom: timestamp("held_from", { withTimezone: true }).notNull().defaultNow(),
    releasedAt: timestamp("released_at", { withTimezone: true }),
  },
  (t) => [
    primaryKey({ name: "dealer_territory_pincodes_pk", columns: [t.territoryId, t.pincode, t.heldFrom] }),
    uniqueIndex("dealer_territory_pincodes_held_unique").on(t.pincode).where(sql`${t.releasedAt} IS NULL`),
    check("dealer_territory_pincodes_pincode", sql`${t.pincode} ~ '^[1-9][0-9]{5}$'`),
  ],
);
export type DealerTerritoryPincode = typeof dealerTerritoryPincodes.$inferSelect;

/** 0151: each yearly fee of a territory — paid online (payment intent TERRITORY_FEE) or recorded by an admin. */
export const dealerTerritoryFees = pgTable(
  "dealer_territory_fees",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    territoryId: uuid("territory_id")
      .notNull()
      .references(() => dealerExclusiveTerritories.id, { onDelete: "restrict" }),
    amountPaise: integer("amount_paise").notNull(),
    status: text("status", { enum: TERRITORY_FEE_STATUSES }).notNull().default("AWAITING_PAYMENT"),
    method: text("method", { enum: TERRITORY_FEE_METHODS }),
    paymentIntentId: uuid("payment_intent_id"),
    /** OFFLINE: the bank / cheque reference the admin recorded. */
    reference: text("reference"),
    periodStart: timestamp("period_start", { withTimezone: true }),
    periodEnd: timestamp("period_end", { withTimezone: true }),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    recordedBy: uuid("recorded_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("dealer_territory_fees_territory_idx").on(t.territoryId, t.createdAt),
    uniqueIndex("dealer_territory_fees_open_unique").on(t.territoryId).where(sql`${t.status} = 'AWAITING_PAYMENT'`),
    check("dealer_territory_fees_status", sql`${t.status} IN ('AWAITING_PAYMENT', 'PAID', 'CANCELLED')`),
    check("dealer_territory_fees_method", sql`${t.method} IS NULL OR ${t.method} IN ('ONLINE', 'OFFLINE')`),
    check("dealer_territory_fees_amount", sql`${t.amountPaise} > 0`),
    check("dealer_territory_fees_period", sql`${t.status} <> 'PAID' OR (${t.periodStart} IS NOT NULL AND ${t.periodEnd} > ${t.periodStart})`),
  ],
);
export type DealerTerritoryFee = typeof dealerTerritoryFees.$inferSelect;

/** 0151: the territory's performance rating and share, one row per day (daily job); a day's orders use that day's row. */
export const dealerTerritoryRatings = pgTable(
  "dealer_territory_ratings",
  {
    territoryId: uuid("territory_id")
      .notNull()
      .references(() => dealerExclusiveTerritories.id, { onDelete: "restrict" }),
    /** The IST date. */
    day: date("day", { mode: "string" }).notNull(),
    onboardingRating: numeric("onboarding_rating", { precision: 3, scale: 1, mode: "number" }).notNull(),
    shopsTotal: integer("shops_total").notNull(),
    shopsLive: integer("shops_live").notNull(),
    onboardingPoints: numeric("onboarding_points", { precision: 3, scale: 1, mode: "number" }).notNull(),
    productPoints: numeric("product_points", { precision: 3, scale: 1, mode: "number" }).notNull(),
    rating: numeric("rating", { precision: 3, scale: 1, mode: "number" }).notNull(),
    shareBp: integer("share_bp").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ name: "dealer_territory_ratings_pk", columns: [t.territoryId, t.day] })],
);
export type DealerTerritoryRating = typeof dealerTerritoryRatings.$inferSelect;

/**
 * 0151: the territory dealer's part of each delivered order, written when the
 * month closes (one per order). A refund recorded after that is taken back at
 * a later close (refunded_commission_paise grows, amount_paise shrinks).
 */
export const dealerTerritoryOrderShares = pgTable(
  "dealer_territory_order_shares",
  {
    orderId: uuid("order_id")
      .primaryKey()
      .references(() => orders.id, { onDelete: "restrict" }),
    territoryId: uuid("territory_id")
      .notNull()
      .references(() => dealerExclusiveTerritories.id, { onDelete: "restrict" }),
    dealerId: uuid("dealer_id")
      .notNull()
      .references(() => dealers.id, { onDelete: "restrict" }),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "restrict" }),
    /** YYYY-MM of the delivery (IST). */
    month: text("month").notNull(),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }).notNull(),
    commissionPaise: bigint("commission_paise", { mode: "number" }).notNull(),
    refundedCommissionPaise: bigint("refunded_commission_paise", { mode: "number" }).notNull().default(0),
    shareBp: integer("share_bp").notNull(),
    amountPaise: integer("amount_paise").notNull(),
    ledgerEntryId: uuid("ledger_entry_id").references(() => dealerCommissionLedger.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("dealer_territory_order_shares_territory_idx").on(t.territoryId, t.month),
    index("dealer_territory_order_shares_dealer_idx").on(t.dealerId, t.month),
  ],
);
export type DealerTerritoryOrderShare = typeof dealerTerritoryOrderShares.$inferSelect;

/**
 * 0138 (gap report A9): every place a team member has held — role, level and
 * lead, from when to when (valid_to null = now). Commission follows the place
 * the signer held on the shop's registration date. Written by every change.
 */
export const dealerTeamMappingHistory = pgTable(
  "dealer_team_mapping_history",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    dealerId: uuid("dealer_id")
      .notNull()
      .references(() => dealers.id, { onDelete: "restrict" }),
    memberId: uuid("member_id")
      .notNull()
      .references(() => dealerSalespeople.id, { onDelete: "restrict" }),
    teamRole: text("team_role", { enum: TEAM_ROLES }).notNull(),
    depth: smallint("depth").notNull(),
    parentId: uuid("parent_id").references(() => dealerSalespeople.id, { onDelete: "restrict" }),
    validFrom: timestamp("valid_from", { withTimezone: true }).notNull(),
    validTo: timestamp("valid_to", { withTimezone: true }),
    reason: text("reason").notNull(),
    changedBy: uuid("changed_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("dealer_team_mapping_history_member_idx").on(t.memberId, t.validFrom),
    index("dealer_team_mapping_history_dealer_idx").on(t.dealerId, t.validFrom),
    uniqueIndex("dealer_team_mapping_history_open_unique").on(t.memberId).where(sql`${t.validTo} IS NULL`),
    check("dealer_team_mapping_history_window", sql`${t.validTo} IS NULL OR ${t.validTo} >= ${t.validFrom}`),
  ],
);
export type DealerTeamMapping = typeof dealerTeamMappingHistory.$inferSelect;

/** 0138 (gap report A8): every acceptance of the agent agreement — version, text hash, time, device. */
export const dealerAgreementAcceptances = pgTable(
  "dealer_agreement_acceptances",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    dealerId: uuid("dealer_id")
      .notNull()
      .references(() => dealers.id, { onDelete: "restrict" }),
    /** Null: the main dealer accepted. */
    memberId: uuid("member_id").references(() => dealerSalespeople.id, { onDelete: "restrict" }),
    /** users is a core table: no foreign key. */
    userId: uuid("user_id").notNull(),
    version: text("version").notNull(),
    textSha256: text("text_sha256").notNull(),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }).notNull().defaultNow(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
  },
  (t) => [index("dealer_agreement_acceptances_payee_idx").on(t.dealerId, t.memberId, t.acceptedAt)],
);
export type DealerAgreementAcceptance = typeof dealerAgreementAcceptances.$inferSelect;

/**
 * Referral moves (owner, 22-Nov-2026; src/server/dealers/referral-moves.ts). An admin asks to add / move a shop's
 * referral code (SHOPS) or to move a team member with his code and his shops to another dealer's team (MEMBER), with
 * signed consent letters; a different admin approves. Commission earned before the move stays where it was earned.
 */
export const REFERRAL_MOVE_KINDS = ["SHOPS", "MEMBER"] as const;
export const REFERRAL_MOVE_STATUSES = ["PENDING", "APPROVED", "REJECTED", "CANCELLED"] as const;
export const REFERRAL_MOVE_DOC_KINDS = ["SHOP_OWNER_CONSENT", "FROM_DEALER_CONSENT", "TO_DEALER_CONSENT", "MEMBER_CONSENT", "OTHER"] as const;
export const referralMoveRequests = pgTable(
  "referral_move_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    kind: text("kind", { enum: REFERRAL_MOVE_KINDS }).notNull(),
    shopIds: jsonb("shop_ids").$type<string[]>().notNull().default([]),
    memberId: uuid("member_id").references(() => dealerSalespeople.id, { onDelete: "restrict" }),
    /** SHOPS: the dealer(s) the shops were with when asked, per shop (null = no referral code yet). */
    fromDealers: jsonb("from_dealers").$type<Record<string, string | null>>().notNull().default({}),
    fromDealerId: uuid("from_dealer_id").references(() => dealers.id, { onDelete: "restrict" }),
    toDealerId: uuid("to_dealer_id")
      .notNull()
      .references(() => dealers.id, { onDelete: "restrict" }),
    /** SHOPS: whose code the shops get (null = the new dealer's own code). MEMBER: the team lead he joins under (null = reports to the dealer). */
    toMemberId: uuid("to_member_id").references(() => dealerSalespeople.id, { onDelete: "restrict" }),
    reason: text("reason").notNull(),
    status: text("status", { enum: REFERRAL_MOVE_STATUSES }).notNull().default("PENDING"),
    requestedBy: uuid("requested_by")
      .notNull()
      .references(() => users.id),
    requestedAt: timestamp("requested_at", { withTimezone: true }).notNull().defaultNow(),
    decidedBy: uuid("decided_by").references(() => users.id),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    decisionNote: text("decision_note"),
    /** What the approval changed (shops moved, new member id, codes). */
    result: jsonb("result").$type<Record<string, unknown>>(),
  },
  (t) => [index("referral_move_requests_status_idx").on(t.status, t.requestedAt)],
);
export type ReferralMoveRequest = typeof referralMoveRequests.$inferSelect;

export const referralMoveDocuments = pgTable(
  "referral_move_documents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    requestId: uuid("request_id")
      .notNull()
      .references(() => referralMoveRequests.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: REFERRAL_MOVE_DOC_KINDS }).notNull(),
    /** SHOP_OWNER_CONSENT: the shop it is for. */
    shopId: uuid("shop_id"),
    fileName: text("file_name").notNull(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    /** Encrypted like dealer documents (pan-crypto encryptBytes). */
    content: bytea("content").notNull(),
    uploadedBy: uuid("uploaded_by")
      .notNull()
      .references(() => users.id),
    uploadedAt: timestamp("uploaded_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("referral_move_documents_request_idx").on(t.requestId)],
);
export type ReferralMoveDocument = typeof referralMoveDocuments.$inferSelect;

/** TIERED (0136): a team member asks for a sub-agent; only an admin approves (agents never appoint one themselves). */
export const dealerTeamRequests = pgTable(
  "dealer_team_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    dealerId: uuid("dealer_id")
      .notNull()
      .references(() => dealers.id, { onDelete: "restrict" }),
    requestedByMemberId: uuid("requested_by_member_id")
      .notNull()
      .references(() => dealerSalespeople.id, { onDelete: "restrict" }),
    employeeId: text("employee_id").notNull(),
    name: text("name").notNull(),
    mobileE164: text("mobile_e164"),
    note: text("note"),
    status: text("status", { enum: TEAM_REQUEST_STATUSES }).notNull().default("PENDING"),
    decidedBy: uuid("decided_by"),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    decisionNote: text("decision_note"),
    createdMemberId: uuid("created_member_id").references(() => dealerSalespeople.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("dealer_team_requests_status_idx").on(t.status, t.createdAt),
    check("dealer_team_requests_status", sql`${t.status} in ('PENDING', 'APPROVED', 'REJECTED')`),
  ],
);
export type DealerTeamRequest = typeof dealerTeamRequests.$inferSelect;

/** Shop-refers-shop (0137): every approved shop's own code ("SHOP" + 5), created on first use. */
export const shopReferralCodes = pgTable(
  "shop_referral_codes",
  {
    shopId: uuid("shop_id")
      .primaryKey()
      .references(() => shops.id, { onDelete: "cascade" }),
    code: text("code").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("shop_referral_codes_code_unique").on(t.code), check("shop_referral_codes_format", sql`${t.code} ~ '^SHOP[A-HJ-NP-Z2-9]{5}$'`)],
);
export type ShopReferralCode = typeof shopReferralCodes.$inferSelect;

/**
 * Shop-refers-shop (0137, rule shopReferrals): one row per referred shop,
 * written at registration with the code it entered (the only code — a dealer
 * code and a shop code never both). Decided once, when the referred shop is
 * ACTIVATED and its first order is DELIVERED; reversible by an admin.
 */
export const shopReferrals = pgTable(
  "shop_referrals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    referrerShopId: uuid("referrer_shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "restrict" }),
    referredShopId: uuid("referred_shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "restrict" }),
    code: text("code").notNull(),
    status: text("status", { enum: SHOP_REFERRAL_STATUSES }).notNull().default("PENDING"),
    /** What the referred shop gets: a fee discount (taken at registration) or a welcome wallet credit (at the reward). */
    referredMode: text("referred_mode", { enum: ["DISCOUNT", "WALLET_CREDIT"] }).notNull(),
    discountPaise: integer("discount_paise").notNull().default(0),
    referredRewardPaise: integer("referred_reward_paise").notNull().default(0),
    /** What the referring shop gets: promotional wallet credit or a membership extension. */
    referrerRewardKind: text("referrer_reward_kind", { enum: ["WALLET_CREDIT", "MEMBERSHIP_EXTENSION"] }),
    referrerRewardPaise: integer("referrer_reward_paise").notNull().default(0),
    referrerExtensionMonths: integer("referrer_extension_months").notNull().default(0),
    /** The referrer's membership end before and after the extension (for a reversal). */
    membershipBefore: timestamp("membership_before", { withTimezone: true }),
    membershipAfter: timestamp("membership_after", { withTimezone: true }),
    rejectionReason: text("rejection_reason"),
    /** orders is a customer table: no foreign key. */
    qualifyingOrderId: uuid("qualifying_order_id"),
    rewardedAt: timestamp("rewarded_at", { withTimezone: true }),
    reversedAt: timestamp("reversed_at", { withTimezone: true }),
    reversedBy: uuid("reversed_by"),
    reversalReason: text("reversal_reason"),
    referrerRecoveredPaise: integer("referrer_recovered_paise"),
    referredRecoveredPaise: integer("referred_recovered_paise"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("shop_referrals_referred_unique").on(t.referredShopId),
    index("shop_referrals_referrer_idx").on(t.referrerShopId, t.status),
    check("shop_referrals_not_self", sql`${t.referrerShopId} <> ${t.referredShopId}`),
    check("shop_referrals_status", sql`${t.status} in ('PENDING', 'REWARDED', 'REJECTED', 'REVERSED')`),
    check(
      "shop_referrals_mode",
      sql`${t.referredMode} in ('DISCOUNT', 'WALLET_CREDIT') AND (${t.referrerRewardKind} IS NULL OR ${t.referrerRewardKind} in ('WALLET_CREDIT', 'MEMBERSHIP_EXTENSION'))`,
    ),
    check("shop_referrals_amounts", sql`${t.discountPaise} >= 0 AND ${t.referredRewardPaise} >= 0 AND ${t.referrerRewardPaise} >= 0 AND ${t.referrerExtensionMonths} >= 0`),
  ],
);
export type ShopReferral = typeof shopReferrals.$inferSelect;

export const SUPPORT_CHARGE_MODELS = ["FREE", "PER_REQUEST", "PER_ITEM", "PER_BATCH"] as const;
export type SupportChargeModel = (typeof SUPPORT_CHARGE_MODELS)[number];

/** Support services offered to shops (0108): general support, product upload, price update. */
export const supportServiceTypes = pgTable("support_service_types", {
  key: text("key").primaryKey(),
  label: text("label").notNull(),
  description: text("description").notNull(),
  /** What the quantity counts ("products"); null when the service is one request. */
  unitLabel: text("unit_label"),
  sortOrder: integer("sort_order").notNull().default(0),
  status: text("status", { enum: ["ACTIVE", "INACTIVE"] }).notNull().default("ACTIVE"),
});
export type SupportServiceType = typeof supportServiceTypes.$inferSelect;

/** A service's charge (0108): versioned, ADMIN only. Requests keep the version they were priced with. */
export const supportServiceCharges = pgTable(
  "support_service_charges",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    serviceKey: text("service_key")
      .notNull()
      .references(() => supportServiceTypes.key, { onDelete: "restrict" }),
    version: integer("version").notNull(),
    chargeModel: text("charge_model", { enum: SUPPORT_CHARGE_MODELS }).notNull(),
    amountPaise: integer("amount_paise").notNull().default(0),
    /** PER_BATCH: items per batch (e.g. 50). */
    batchSize: integer("batch_size"),
    gstApplicable: boolean("gst_applicable").notNull().default(true),
    gstRateBp: integer("gst_rate_bp").notNull().default(1800),
    freeQuotaPerMonth: integer("free_quota_per_month").notNull().default(0),
    effectiveFrom: date("effective_from").notNull(),
    effectiveTo: date("effective_to"),
    status: text("status", { enum: ["ACTIVE", "SUPERSEDED"] }).notNull().default("ACTIVE"),
    changeReason: text("change_reason").notNull(),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("support_service_charges_version_unique").on(t.serviceKey, t.version)],
);
export type SupportServiceCharge = typeof supportServiceCharges.$inferSelect;

export const supportServiceSettings = pgTable("support_service_settings", {
  id: text("id").primaryKey().default("default"),
  refundPercentBeforeWork: integer("refund_percent_before_work").notNull().default(100),
  freeForManagedBilling: boolean("free_for_managed_billing").notNull().default(true),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
export type SupportServiceSettings = typeof supportServiceSettings.$inferSelect;

/** One shop's request for a support service (0108): priced, paid (or free), then a help-desk ticket. */
export const supportServiceRequests = pgTable(
  "support_service_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    receiptNumber: text("receipt_number").notNull(),
    /** shops.id (seller database: no foreign key; checked by the service). */
    shopId: uuid("shop_id").notNull(),
    requestedBy: uuid("requested_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    /** Set when a dealer raised it for a shop they brought (seller database: no foreign key). */
    dealerId: uuid("dealer_id"),
    serviceKey: text("service_key")
      .notNull()
      .references(() => supportServiceTypes.key, { onDelete: "restrict" }),
    chargeId: uuid("charge_id")
      .notNull()
      .references(() => supportServiceCharges.id, { onDelete: "restrict" }),
    quantity: integer("quantity").notNull().default(1),
    description: text("description").notNull(),
    basePaise: integer("base_paise").notNull().default(0),
    gstPaise: integer("gst_paise").notNull().default(0),
    totalPaise: integer("total_paise").notNull().default(0),
    freeReason: text("free_reason", { enum: ["FREE_SERVICE", "MONTHLY_QUOTA", "MANAGED_BILLING"] }),
    status: text("status", { enum: ["AWAITING_PAYMENT", "PAID", "CANCELLED", "REFUNDED"] }).notNull().default("AWAITING_PAYMENT"),
    paymentMethod: text("payment_method", { enum: ["WALLET", "ONLINE", "FREE"] }),
    paymentIntentId: uuid("payment_intent_id").references(() => paymentIntents.id, { onDelete: "set null" }),
    walletReference: text("wallet_reference"),
    ticketId: uuid("ticket_id").references(() => supportTickets.id, { onDelete: "set null" }),
    refundPaise: integer("refund_paise").notNull().default(0),
    refundReason: text("refund_reason"),
    refundedAt: timestamp("refunded_at", { withTimezone: true }),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("support_service_requests_receipt_unique").on(t.receiptNumber),
    index("support_service_requests_shop_idx").on(t.shopId, t.createdAt),
    index("support_service_requests_status_idx").on(t.status, t.createdAt),
  ],
);
export type SupportServiceRequest = typeof supportServiceRequests.$inferSelect;

export const supportServiceFiles = pgTable(
  "support_service_files",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    requestId: uuid("request_id")
      .notNull()
      .references(() => supportServiceRequests.id, { onDelete: "cascade" }),
    fileName: text("file_name").notNull(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    content: bytea("content").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("support_service_files_request_idx").on(t.requestId)],
);

/* <<< end dealer programme */

/* >>> rider bank payouts (docs/gig-bank-payouts-2026-10, migration 0124) */

/**
 * One row per paid month: inserting it is the guard that makes the monthly
 * rider payout (the 5th, 09:00 IST) run once. Its id is the payout batch id.
 */
export const riderPayoutRuns = pgTable(
  "rider_payout_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** YYYY-MM: the month whose earnings are paid. */
    periodMonth: text("period_month").notNull(),
    status: text("status", { enum: ["RUNNING", "COMPLETED", "COMPLETED_WITH_FAILURES"] }).notNull().default("RUNNING"),
    /** How many times the run was started (an interrupted run is resumed, never repeated). */
    runs: integer("runs").notNull().default(1),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    startedBy: uuid("started_by").references(() => users.id, { onDelete: "set null" }),
    eligible: integer("eligible").notNull().default(0),
    paid: integer("paid").notNull().default(0),
    failed: integer("failed").notNull().default(0),
    skipped: integer("skipped").notNull().default(0),
    grossPaise: bigint("gross_paise", { mode: "number" }).notNull().default(0),
    tdsPaise: bigint("tds_paise", { mode: "number" }).notNull().default(0),
    netPaise: bigint("net_paise", { mode: "number" }).notNull().default(0),
    /** { skipped: [{ deliveryPartnerId, name, reason, amountPaise }] } */
    summary: jsonb("summary").$type<Record<string, unknown>>().notNull().default({}),
  },
  (t) => [uniqueIndex("rider_payout_runs_period_unique").on(t.periodMonth)],
);
export type RiderPayoutRun = typeof riderPayoutRuns.$inferSelect;

export const RIDER_TRANSFER_STATUSES = ["PENDING", "PROCESSING", "SUCCESS", "FAILED", "REVERSED", "RELEASED"] as const;
export type RiderTransferStatus = (typeof RIDER_TRANSFER_STATUSES)[number];

/**
 * The bank transfer behind one rider payment (a rider_payouts row): a
 * withdrawal the rider asked for, or their share of a monthly run. Account
 * details are never copied here — only which bank_accounts row was paid.
 * RELEASED: the transfer failed and the amount went back to the rider's
 * balance (the payout is CANCELLED and its earnings unclaimed again).
 */
export const riderBankTransfers = pgTable(
  "rider_bank_transfers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    deliveryPartnerId: uuid("delivery_partner_id")
      .notNull()
      .references(() => deliveryPartners.id, { onDelete: "restrict" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    payoutId: uuid("payout_id")
      .notNull()
      .references(() => riderPayouts.id, { onDelete: "restrict" }),
    kind: text("kind", { enum: ["WITHDRAWAL", "MONTHLY"] }).notNull(),
    runId: uuid("run_id").references(() => riderPayoutRuns.id, { onDelete: "restrict" }),
    bankAccountId: uuid("bank_account_id")
      .notNull()
      .references(() => bankAccounts.id, { onDelete: "restrict" }),
    method: text("method", { enum: ["BANK_ACCOUNT", "UPI"] }).notNull(),
    mode: text("mode", { enum: ["IMPS", "NEFT", "UPI"] }).notNull(),
    provider: text("provider").notNull(),
    grossPaise: bigint("gross_paise", { mode: "number" }).notNull(),
    tdsPaise: bigint("tds_paise", { mode: "number" }).notNull().default(0),
    tdsRateBp: integer("tds_rate_bp").notNull().default(0),
    feePaise: bigint("fee_paise", { mode: "number" }).notNull().default(0),
    /** gross − TDS − fee: what reaches the bank account. */
    netPaise: bigint("net_paise", { mode: "number" }).notNull(),
    status: text("status", { enum: RIDER_TRANSFER_STATUSES }).notNull().default("PENDING"),
    attempts: integer("attempts").notNull().default(0),
    retryCount: integer("retry_count").notNull().default(0),
    nextRetryAt: timestamp("next_retry_at", { withTimezone: true }),
    /** Retries used up (or the bank returned it): finance decides — retry or release. */
    needsReview: boolean("needs_review").notNull().default(false),
    providerRef: text("provider_ref"),
    /** 0186: the id the provider knows the current attempt by, saved before the request is sent. */
    providerTransferId: text("provider_transfer_id"),
    utr: text("utr"),
    failureReason: text("failure_reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("rider_bank_transfers_payout_unique").on(t.payoutId),
    uniqueIndex("rider_bank_transfers_run_partner_unique").on(t.runId, t.deliveryPartnerId).where(sql`${t.runId} IS NOT NULL`),
    index("rider_bank_transfers_partner_idx").on(t.deliveryPartnerId, t.createdAt),
    index("rider_bank_transfers_status_idx").on(t.status, t.nextRetryAt),
    index("rider_bank_transfers_provider_ref_idx").on(t.providerRef).where(sql`${t.providerRef} IS NOT NULL`),
    uniqueIndex("rider_bank_transfers_provider_transfer_id_unique").on(t.providerTransferId).where(sql`${t.providerTransferId} IS NOT NULL`),
    check(
      "rider_bank_transfers_amounts",
      sql`${t.grossPaise} > 0 AND ${t.tdsPaise} >= 0 AND ${t.feePaise} >= 0 AND ${t.netPaise} = ${t.grossPaise} - ${t.tdsPaise} - ${t.feePaise} AND ${t.netPaise} > 0`,
    ),
    check("rider_bank_transfers_run", sql`(${t.kind} = 'MONTHLY') = (${t.runId} IS NOT NULL)`),
  ],
);
export type RiderBankTransfer = typeof riderBankTransfers.$inferSelect;

/** History of a transfer: our own steps and the provider's webhooks (each event applied once). */
export const riderTransferEvents = pgTable(
  "rider_transfer_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    transferId: uuid("transfer_id")
      .notNull()
      .references(() => riderBankTransfers.id, { onDelete: "cascade" }),
    /** SYSTEM for our own steps, else the provider. */
    source: text("source").notNull(),
    eventId: text("event_id").notNull(),
    type: text("type").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
    actorId: uuid("actor_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("rider_transfer_events_source_event_unique").on(t.source, t.eventId),
    index("rider_transfer_events_transfer_idx").on(t.transferId, t.createdAt),
  ],
);

/** A rider re-authenticated (emailed code) to change or remove their bank account; short-lived, used once. */
export const riderSecurityGrants = pgTable(
  "rider_security_grants",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    purpose: text("purpose", { enum: ["BANK_ACCOUNT_CHANGE"] }).notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("rider_security_grants_user_idx").on(t.userId, t.purpose, t.expiresAt)],
);

/* <<< rider bank payouts */

/* ------------------------------------------------------------------------------------------
 * Puja Samagri & Temple Supplies (docs/puja-samagri-2026-11, migration 0154). Generic tables:
 * any catalogue can use them; the puja catalogue is the first.
 * ---------------------------------------------------------------------------------------- */

/** Hindi / Marathi names and search synonyms of a master product. */
export const productLocalNames = pgTable("product_local_names", {
  productId: uuid("product_id")
    .primaryKey()
    .references(() => products.id, { onDelete: "cascade" }),
  nameHi: text("name_hi"),
  nameMr: text("name_mr"),
  synonyms: text("synonyms").array().notNull().default(sql`'{}'::text[]`),
  /** Lower-cased names (en/hi/mr), product type names and synonyms — one ILIKE / trigram match. */
  searchText: text("search_text").notNull().default(""),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Catalogue facts products does not carry (flags, festivals, variant attributes, tax-to-verify, merges). */
export const productCatalogueAttrs = pgTable("product_catalogue_attrs", {
  productId: uuid("product_id")
    .primaryKey()
    .references(() => products.id, { onDelete: "cascade" }),
  /** Which seeded catalogue the product belongs to ('PUJA_SAMAGRI'), or 'GENERAL'. */
  catalogue: text("catalogue").notNull().default("GENERAL"),
  /** The unit as the catalogue states it: pcs, pack, box, dozen, g, kg, ml, L. */
  sellUnit: text("sell_unit"),
  isPerishable: boolean("is_perishable").notNull().default(false),
  isEdible: boolean("is_edible").notNull().default(false),
  festivals: text("festivals").array().notNull().default(sql`'{}'::text[]`),
  variantAttrs: jsonb("variant_attrs").$type<Record<string, string>>().notNull().default(sql`'{}'::jsonb`),
  /** HSN / GST not yet confirmed by the CA: the admin view flags it. */
  taxToVerify: boolean("tax_to_verify").notNull().default(false),
  /** Set when staff merged this duplicate into another master product (this one is retired). */
  mergedIntoProductId: uuid("merged_into_product_id").references((): AnyPgColumn => products.id, { onDelete: "set null" }),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** A shop that carries another type's range on top of its own shops.shop_type. */
export const shopAddedTypes = pgTable(
  "shop_added_types",
  {
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "cascade" }),
    shopTypeKey: text("shop_type_key").notNull(),
    addedBy: uuid("added_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.shopId, t.shopTypeKey] }), index("shop_added_types_type_idx").on(t.shopTypeKey)],
);

/** "Price on confirmation": a customer asks a shop to price a listing that has no price yet. */
export const listingPriceRequests = pgTable(
  "listing_price_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopProductId: uuid("shop_product_id")
      .notNull()
      .references(() => shopProducts.id, { onDelete: "cascade" }),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "cascade" }),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    quantity: numeric("quantity", { precision: 12, scale: 3, mode: "number" }),
    note: text("note"),
    status: text("status", { enum: ["OPEN", "ANSWERED", "DECLINED", "CANCELLED"] }).notNull().default("OPEN"),
    pricePaise: bigint("price_paise", { mode: "number" }),
    answeredBy: uuid("answered_by").references(() => users.id, { onDelete: "set null" }),
    answeredAt: timestamp("answered_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("listing_price_requests_shop_idx").on(t.shopId, t.status, t.createdAt),
    index("listing_price_requests_customer_idx").on(t.customerId, t.createdAt),
  ],
);

/** A festival's banner and kit promotion, scheduled by date range (entered and shown in IST). */
export const festivalCollections = pgTable("festival_collections", {
  id: uuid("id").primaryKey().defaultRandom(),
  shopTypeKey: text("shop_type_key").notNull().default("PUJA_SAMAGRI"),
  festivalKey: text("festival_key").notNull(),
  title: text("title").notNull(),
  titleHi: text("title_hi"),
  titleMr: text("title_mr"),
  subtitle: text("subtitle"),
  startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
  endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
  active: boolean("active").notNull().default(true),
  /** The home_banners row created alongside it (shown on the home page for the same dates). */
  homeBannerId: uuid("home_banner_id"),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/* >>> consultant appointments (0153, docs/consult-booking-2026-11) */

/**
 * Consultant categories (admin-managed): what a consultant practises, the
 * professional registration each consultant in it must upload, the modes it
 * usually offers, its SAC code for tax invoices and GoKesari's commission on
 * its bookings (null: rule consultBooking.defaultCommissionBp).
 */
export const consultCategories = pgTable(
  "consult_categories",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    groupName: text("group_name").notNull().default("Other services"),
    description: text("description"),
    requiredDoc: text("required_doc", { enum: CONSULT_REQUIRED_DOCS }).notNull().default("NONE"),
    requiredDocLabel: text("required_doc_label"),
    defaultModes: text("default_modes").array().$type<ConsultMode[]>().notNull().default(sql`'{IN_PERSON}'::text[]`),
    commissionBp: integer("commission_bp"),
    sacCode: text("sac_code"),
    /** Medical / legal: notes and files get the strictest handling (shown to the customer, the firm and authorised staff only). */
    sensitive: boolean("sensitive").notNull().default(false),
    status: text("status", { enum: ["ACTIVE", "INACTIVE"] }).notNull().default("ACTIVE"),
    sortOrder: integer("sort_order").notNull().default(100),
    updatedBy: uuid("updated_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("consult_categories_slug_uq").on(t.slug), uniqueIndex("consult_categories_name_uq").on(sql`lower(${t.name})`)],
);
export type ConsultCategory = typeof consultCategories.$inferSelect;

/** Cancellation policy templates staff offer to consultants (copied onto a profile when chosen). */
export const consultPolicyTemplates = pgTable(
  "consult_policy_templates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    description: text("description"),
    freeCancelHours: integer("free_cancel_hours").notNull().default(24),
    lateCancelRefundPct: integer("late_cancel_refund_pct").notNull().default(50),
    noShowRefundPct: integer("no_show_refund_pct").notNull().default(0),
    rescheduleMinHours: integer("reschedule_min_hours").notNull().default(4),
    maxReschedules: integer("max_reschedules").notNull().default(2),
    status: text("status", { enum: ["ACTIVE", "INACTIVE"] }).notNull().default("ACTIVE"),
    isDefault: boolean("is_default").notNull().default(false),
    updatedBy: uuid("updated_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("consult_policy_templates_name_uq").on(sql`lower(${t.name})`)],
);
export type ConsultPolicyTemplate = typeof consultPolicyTemplates.$inferSelect;

/** A shop's booking profile — one per shop (the firm or one-person practice). */
export const consultProfiles = pgTable(
  "consult_profiles",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "restrict" }),
    kind: text("kind", { enum: ["INDIVIDUAL", "FIRM"] }).notNull().default("INDIVIDUAL"),
    displayName: text("display_name").notNull(),
    headline: text("headline"),
    about: text("about"),
    photoUrl: text("photo_url"),
    /** Office address and map pin; null → the shop's own address and pin. */
    addressLine: text("address_line"),
    latitude: doublePrecision("latitude"),
    longitude: doublePrecision("longitude"),
    policyTemplateId: uuid("policy_template_id").references(() => consultPolicyTemplates.id, { onDelete: "set null" }),
    freeCancelHours: integer("free_cancel_hours").notNull().default(24),
    lateCancelRefundPct: integer("late_cancel_refund_pct").notNull().default(50),
    noShowRefundPct: integer("no_show_refund_pct").notNull().default(0),
    rescheduleMinHours: integer("reschedule_min_hours").notNull().default(4),
    maxReschedules: integer("max_reschedules").notNull().default(2),
    policyNote: text("policy_note"),
    manualApproval: boolean("manual_approval").notNull().default(false),
    bookingWindowDays: integer("booking_window_days").notNull().default(30),
    minNoticeMinutes: integer("min_notice_minutes").notNull().default(60),
    completionOtp: boolean("completion_otp").notNull().default(true),
    status: text("status", { enum: CONSULT_PROFILE_STATUSES }).notNull().default("DRAFT"),
    verification: text("verification", { enum: CONSULT_VERIFICATION_STATUSES }).notNull().default("PENDING"),
    verificationNote: text("verification_note"),
    verifiedBy: uuid("verified_by"),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    ratingAvgX100: integer("rating_avg_x100").notNull().default(0),
    ratingCount: integer("rating_count").notNull().default(0),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("consult_profiles_shop_uq").on(t.shopId), index("consult_profiles_status_idx").on(t.status)],
);
export type ConsultProfile = typeof consultProfiles.$inferSelect;

/** A consultant (the practitioner, or one member of a firm's team); each has a calendar. */
export const consultMembers = pgTable(
  "consult_members",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    profileId: uuid("profile_id")
      .notNull()
      .references(() => consultProfiles.id, { onDelete: "cascade" }),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "restrict" }),
    /** The member's own GoKesari account, when linked: they see and run their own calendar. */
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    title: text("title"),
    photoUrl: text("photo_url"),
    qualifications: text("qualifications"),
    experienceYears: integer("experience_years"),
    languages: text("languages").array().notNull().default(sql`'{}'::text[]`),
    bio: text("bio"),
    registrationNumber: text("registration_number"),
    registrationBody: text("registration_body"),
    docStatus: text("doc_status", { enum: CONSULT_DOC_STATUSES }).notNull().default("NOT_REQUIRED"),
    docNote: text("doc_note"),
    slotMinutes: integer("slot_minutes").notNull().default(30),
    bufferMinutes: integer("buffer_minutes").notNull().default(0),
    maxPerSlot: integer("max_per_slot").notNull().default(1),
    color: text("color").notNull().default("#c2410c"),
    isOwner: boolean("is_owner").notNull().default(false),
    status: text("status", { enum: ["ACTIVE", "INACTIVE"] }).notNull().default("ACTIVE"),
    sortOrder: integer("sort_order").notNull().default(100),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("consult_members_profile_idx").on(t.profileId, t.sortOrder)],
);
export type ConsultMember = typeof consultMembers.$inferSelect;

export const consultMemberCategories = pgTable(
  "consult_member_categories",
  {
    memberId: uuid("member_id")
      .notNull()
      .references(() => consultMembers.id, { onDelete: "cascade" }),
    categoryId: uuid("category_id")
      .notNull()
      .references(() => consultCategories.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.memberId, t.categoryId] }), index("consult_member_categories_category_idx").on(t.categoryId)],
);

/** A member's registration certificate — AES-GCM encrypted bytes (lib/pan-crypto). */
export const consultMemberDocuments = pgTable(
  "consult_member_documents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    memberId: uuid("member_id")
      .notNull()
      .references(() => consultMembers.id, { onDelete: "cascade" }),
    fileName: text("file_name").notNull(),
    contentType: text("content_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    data: bytea("data").notNull(),
    uploadedBy: uuid("uploaded_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("consult_member_documents_member_idx").on(t.memberId, t.createdAt)],
);

export const consultServices = pgTable(
  "consult_services",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    profileId: uuid("profile_id")
      .notNull()
      .references(() => consultProfiles.id, { onDelete: "cascade" }),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "restrict" }),
    categoryId: uuid("category_id").references(() => consultCategories.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    description: text("description"),
    durationMinutes: integer("duration_minutes").notNull().default(30),
    feeType: text("fee_type", { enum: CONSULT_FEE_TYPES }).notNull().default("FIXED"),
    feePaise: bigint("fee_paise", { mode: "number" }).notNull().default(0),
    depositPaise: bigint("deposit_paise", { mode: "number" }).notNull().default(0),
    modes: text("modes").array().$type<ConsultMode[]>().notNull().default(sql`'{IN_PERSON}'::text[]`),
    bookingKind: text("booking_kind", { enum: CONSULT_BOOKING_KINDS }).notNull().default("INDIVIDUAL"),
    /** GROUP: attendees per session. */
    capacity: integer("capacity").notNull().default(1),
    /** TEAM: how many members the appointment needs together. */
    requiredMembers: integer("required_members").notNull().default(1),
    /** Members who offer it; empty → every active member. */
    memberIds: uuid("member_ids").array().notNull().default(sql`'{}'::uuid[]`),
    payOnline: boolean("pay_online").notNull().default(true),
    payAtVisit: boolean("pay_at_visit").notNull().default(true),
    /** GST in the fee (fees are GST-inclusive); used only when the firm is GST-registered. */
    gstRateBp: integer("gst_rate_bp").notNull().default(0),
    status: text("status", { enum: ["ACTIVE", "INACTIVE"] }).notNull().default("ACTIVE"),
    sortOrder: integer("sort_order").notNull().default(100),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("consult_services_profile_idx").on(t.profileId, t.sortOrder)],
);
export type ConsultService = typeof consultServices.$inferSelect;

/** Weekly working hours, minutes after midnight IST; several sessions a day allowed. */
export const consultWeeklyHours = pgTable(
  "consult_weekly_hours",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    memberId: uuid("member_id")
      .notNull()
      .references(() => consultMembers.id, { onDelete: "cascade" }),
    weekday: integer("weekday").notNull(),
    startMinute: integer("start_minute").notNull(),
    endMinute: integer("end_minute").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("consult_weekly_hours_member_idx").on(t.memberId, t.weekday)],
);
export type ConsultWeeklyHour = typeof consultWeeklyHours.$inferSelect;

/** Leave, holidays (member null: the whole firm), blocked time and one-off extra hours. */
export const consultTimeOff = pgTable(
  "consult_time_off",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    profileId: uuid("profile_id")
      .notNull()
      .references(() => consultProfiles.id, { onDelete: "cascade" }),
    memberId: uuid("member_id").references(() => consultMembers.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: CONSULT_TIME_OFF_KINDS }).notNull(),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    reason: text("reason"),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("consult_time_off_profile_idx").on(t.profileId, t.startsAt)],
);
export type ConsultTimeOff = typeof consultTimeOff.$inferSelect;

/** The policy in force when a booking was made (copied, so later edits never change it). */
export interface ConsultPolicySnapshot {
  freeCancelHours: number;
  lateCancelRefundPct: number;
  noShowRefundPct: number;
  rescheduleMinHours: number;
  maxReschedules: number;
  note?: string | null;
}

export const consultBookings = pgTable(
  "consult_bookings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    bookingNumber: text("booking_number").notNull(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "restrict" }),
    profileId: uuid("profile_id")
      .notNull()
      .references(() => consultProfiles.id, { onDelete: "restrict" }),
    serviceId: uuid("service_id")
      .notNull()
      .references(() => consultServices.id, { onDelete: "restrict" }),
    categoryId: uuid("category_id").references(() => consultCategories.id, { onDelete: "set null" }),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    /** An operator or staff member who booked for the customer; null when the customer booked. */
    bookedBy: uuid("booked_by"),
    bookingKind: text("booking_kind", { enum: CONSULT_BOOKING_KINDS }).notNull(),
    mode: text("mode", { enum: CONSULT_MODES }).notNull(),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    status: text("status", { enum: CONSULT_BOOKING_STATUSES }).notNull(),
    attendees: integer("attendees").notNull().default(1),
    anyMember: boolean("any_member").notNull().default(false),
    visitorName: text("visitor_name").notNull(),
    visitorPhone: text("visitor_phone"),
    visitorEmail: text("visitor_email"),
    visitorAge: integer("visitor_age"),
    customerNote: text("customer_note"),
    /** The consultant's private note — never shown to the customer. */
    privateNote: text("private_note"),
    visitAddress: text("visit_address"),
    visitLatitude: doublePrecision("visit_latitude"),
    visitLongitude: doublePrecision("visit_longitude"),
    meetingUrl: text("meeting_url"),
    serviceName: text("service_name").notNull(),
    durationMinutes: integer("duration_minutes").notNull(),
    feeType: text("fee_type", { enum: CONSULT_FEE_TYPES }).notNull(),
    feePaise: bigint("fee_paise", { mode: "number" }).notNull().default(0),
    /** What is charged online at booking (the fee, or the advance). */
    onlineDuePaise: bigint("online_due_paise", { mode: "number" }).notNull().default(0),
    gstRateBp: integer("gst_rate_bp").notNull().default(0),
    paymentMode: text("payment_mode", { enum: CONSULT_PAYMENT_MODES }).notNull(),
    paymentStatus: text("payment_status", { enum: CONSULT_PAYMENT_STATUSES }).notNull(),
    paymentIntentId: uuid("payment_intent_id"),
    balanceIntentId: uuid("balance_intent_id"),
    paidOnlinePaise: bigint("paid_online_paise", { mode: "number" }).notNull().default(0),
    paidOfflinePaise: bigint("paid_offline_paise", { mode: "number" }).notNull().default(0),
    offlineMethod: text("offline_method", { enum: CONSULT_OFFLINE_METHODS }),
    offlineMarkedBy: uuid("offline_marked_by"),
    offlineMarkedAt: timestamp("offline_marked_at", { withTimezone: true }),
    refundPaise: bigint("refund_paise", { mode: "number" }).notNull().default(0),
    refundStatus: text("refund_status", { enum: CONSULT_REFUND_STATUSES }).notNull().default("NONE"),
    receiptNumber: text("receipt_number"),
    receiptIssuedAt: timestamp("receipt_issued_at", { withTimezone: true }),
    commissionBp: integer("commission_bp").notNull().default(0),
    commissionPaise: bigint("commission_paise", { mode: "number" }).notNull().default(0),
    settledAt: timestamp("settled_at", { withTimezone: true }),
    policy: jsonb("policy").$type<ConsultPolicySnapshot>().notNull().default(sql`'{}'::jsonb`),
    holdExpiresAt: timestamp("hold_expires_at", { withTimezone: true }),
    /** Per-booking salt of the completion code (the code itself is never stored; lib consult/otp). */
    otpSalt: text("otp_salt"),
    otpAttempts: integer("otp_attempts").notNull().default(0),
    rescheduleCount: integer("reschedule_count").notNull().default(0),
    rescheduledFrom: timestamp("rescheduled_from", { withTimezone: true }),
    arrivedAt: timestamp("arrived_at", { withTimezone: true }),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelledBy: text("cancelled_by", { enum: ["CUSTOMER", "CONSULTANT", "ADMIN", "SYSTEM"] }),
    cancelReason: text("cancel_reason"),
    consentAt: timestamp("consent_at", { withTimezone: true }),
    consentVersion: text("consent_version"),
    ticketId: uuid("ticket_id"),
    rating: integer("rating"),
    review: text("review"),
    ratedAt: timestamp("rated_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("consult_bookings_number_uq").on(t.bookingNumber),
    index("consult_bookings_shop_time_idx").on(t.shopId, t.startsAt),
    index("consult_bookings_customer_idx").on(t.customerId, t.startsAt),
    index("consult_bookings_status_idx").on(t.status, t.startsAt),
  ],
);
export type ConsultBooking = typeof consultBookings.$inferSelect;

/**
 * Calendar time a booking takes from each member assigned to it. The
 * migration adds the generated `slot` range and the exclusion constraint
 * consult_booking_members_no_overlap (same member, overlapping slot, different
 * share key, while active) — the database-level guard against double booking.
 */
export const consultBookingMembers = pgTable(
  "consult_booking_members",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    bookingId: uuid("booking_id")
      .notNull()
      .references(() => consultBookings.id, { onDelete: "cascade" }),
    memberId: uuid("member_id")
      .notNull()
      .references(() => consultMembers.id, { onDelete: "restrict" }),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    /** End of the appointment plus the member's buffer. */
    blocksUntil: timestamp("blocks_until", { withTimezone: true }).notNull(),
    shareKey: text("share_key").notNull(),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("consult_booking_members_booking_idx").on(t.bookingId)],
);
export type ConsultBookingMember = typeof consultBookingMembers.$inferSelect;

export const consultBookingEvents = pgTable(
  "consult_booking_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    bookingId: uuid("booking_id")
      .notNull()
      .references(() => consultBookings.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    fromStatus: text("from_status"),
    toStatus: text("to_status"),
    actorId: uuid("actor_id"),
    actorRole: text("actor_role"),
    note: text("note"),
    meta: jsonb("meta").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("consult_booking_events_booking_idx").on(t.bookingId, t.createdAt)],
);
export type ConsultBookingEvent = typeof consultBookingEvents.$inferSelect;

export const consultBookingFiles = pgTable(
  "consult_booking_files",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    bookingId: uuid("booking_id")
      .notNull()
      .references(() => consultBookings.id, { onDelete: "cascade" }),
    uploadedBy: uuid("uploaded_by").notNull(),
    uploaderSide: text("uploader_side", { enum: ["CUSTOMER", "CONSULTANT"] }).notNull(),
    fileName: text("file_name").notNull(),
    contentType: text("content_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    data: bytea("data").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("consult_booking_files_booking_idx").on(t.bookingId, t.createdAt)],
);

export const consultAccessLogs = pgTable(
  "consult_access_logs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    bookingId: uuid("booking_id"),
    fileId: uuid("file_id"),
    memberDocumentId: uuid("member_document_id"),
    userId: uuid("user_id").notNull(),
    role: text("role").notNull(),
    action: text("action").notNull(),
    ipAddress: text("ip_address"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("consult_access_logs_booking_idx").on(t.bookingId, t.createdAt)],
);

export const consultReceiptCounters = pgTable(
  "consult_receipt_counters",
  {
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "restrict" }),
    fy: text("fy").notNull(),
    nextNo: integer("next_no").notNull().default(1),
  },
  (t) => [primaryKey({ columns: [t.shopId, t.fy] })],
);

/* <<< consultant appointments */

/* >>> GoKesari Health (docs/health/; drizzle/0153_health.sql) */
export * from "./health-schema";
export * from "./franchise-schema";
export * from "./smart-shopping-schema";
export * from "./shop-photo-listing-schema";
export * from "./whatsapp-shop-orders-schema";
export * from "./whatsapp-customer-schema";
export * from "./rbac-schema"; // docs/rbac (0170)
export * from "./tax-register-schema"; // docs/tax-register (0187)
export * from "./hdms-schema"; // docs/hdms-2026-11 (0189)
export * from "./pico-schema"; // docs/pico-xpress-2026-11 (0228)
export * from "./petpooja-schema"; // docs/petpooja-2026-12 (0250)
export * from "./shop-gst-registrations-schema"; // many GSTINs per shop (0202)
export * from "./referral-link-schema"; // docs/referral-sharing-2026-11 (0211)
export * from "./rider-v2-schema"; // docs/rider-app-v2-2026-11 (0212)
export * from "./legal-agreements-schema"; // docs/seller-agreements-2026-11 (0213)
export * from "./flows-v3-wave2-schema"; // docs/flows-v3/wave2.md (0222)
export * from "./onboarding-v2-schema"; // docs/onboarding-v2-2026-11 (0215)
export * from "./dual-auth-schema"; // docs/dual-auth-2026-11 (0219)
export * from "./flows-v3-schema"; // docs/flows-v3 (0221)
export * from "./flows-v3-wave4-schema"; // docs/flows-v3/wave4.md (0225)
/* <<< GoKesari Health */

/* >>> docs/fee-pay-later-2026-11 (0229): the registration fee paid later, out of the shop's payouts. */
export const SHOP_FEE_PAY_LATER_STATUSES = ["REQUESTED", "APPROVED", "REJECTED", "CANCELLED", "SETTLED"] as const;
export type ShopFeePayLaterStatus = (typeof SHOP_FEE_PAY_LATER_STATUSES)[number];

/** The owner asked to pay the registration fee later; an administrator approves or rejects. */
export const shopFeePayLater = pgTable(
  "shop_fee_pay_later",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id").notNull(),
    /** The onboarding-v2 draft it was asked on (the shop is created later), or null when asked for an existing shop. */
    draftId: uuid("draft_id"),
    shopId: uuid("shop_id"),
    /** The fee owed when it was asked for (GST included). */
    amountPaise: bigint("amount_paise", { mode: "number" }).notNull(),
    status: text("status", { enum: SHOP_FEE_PAY_LATER_STATUSES }).notNull().default("REQUESTED"),
    ownerNote: text("owner_note"),
    /**
     * Who decides (owner, 28-Nov-2026): the dealer / franchise whose referral code the shop registered with (their
     * account); null → GoKesari's administrators. Also the administrators when that dealer is no longer active.
     */
    referralCode: text("referral_code"),
    approverDealerId: uuid("approver_dealer_id"),
    approverUserId: uuid("approver_user_id"),
    requestedAt: timestamp("requested_at", { withTimezone: true }).notNull().defaultNow(),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    decidedBy: uuid("decided_by"),
    decisionNote: text("decision_note"),
    settledAt: timestamp("settled_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("shop_fee_pay_later_open_draft_uq").on(t.draftId).where(sql`${t.status} IN ('REQUESTED','APPROVED') AND ${t.draftId} IS NOT NULL`),
    uniqueIndex("shop_fee_pay_later_open_shop_uq").on(t.shopId).where(sql`${t.status} IN ('REQUESTED','APPROVED') AND ${t.shopId} IS NOT NULL`),
    index("shop_fee_pay_later_status_idx").on(t.status, t.requestedAt),
    index("shop_fee_pay_later_approver_idx").on(t.approverUserId, t.status).where(sql`${t.approverUserId} IS NOT NULL`),
  ],
);
export type ShopFeePayLater = typeof shopFeePayLater.$inferSelect;

/** An amount taken out of a payout (payout cycle or weekly settlement) for a pay-later fee. */
export const shopFeeRecoveries = pgTable(
  "shop_fee_recoveries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    payLaterId: uuid("pay_later_id")
      .notNull()
      .references(() => shopFeePayLater.id, { onDelete: "restrict" }),
    shopId: uuid("shop_id").notNull(),
    amountPaise: bigint("amount_paise", { mode: "number" }).notNull(),
    /** The payout before the deduction (for the owner's statement). */
    payoutBeforePaise: bigint("payout_before_paise", { mode: "number" }).notNull(),
    sourceType: text("source_type", { enum: ["PAYOUT_CYCLE", "SHOP_SETTLEMENT"] }).notNull(),
    sourceId: uuid("source_id").notNull(),
    shopPaymentId: uuid("shop_payment_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("shop_fee_recoveries_source_type_source_id_shop_id_key").on(t.sourceType, t.sourceId, t.shopId), index("shop_fee_recoveries_shop_idx").on(t.shopId, t.createdAt)],
);
export type ShopFeeRecovery = typeof shopFeeRecoveries.$inferSelect;
/* <<< docs/fee-pay-later-2026-11 */

/* >>> 0232 (owner, 28-Nov-2026): v2 / v3 go-live rule + one support escalation ladder (docs/onboarding-v2-2026-11). */
export const SUPPORT_ESCALATION_KINDS = ["SHOP_REVIEW", "FEE_PAY_LATER", "NO_PRODUCTS_OR_SALES"] as const;
export type SupportEscalationKind = (typeof SUPPORT_ESCALATION_KINDS)[number];
export const SUPPORT_ESCALATION_LEVELS = ["FRANCHISEE", "OPERATOR", "ADMIN"] as const;
export type SupportEscalationLevel = (typeof SUPPORT_ESCALATION_LEVELS)[number];
export const SUPPORT_ESCALATION_RESOLUTIONS = ["APPROVED", "REJECTED", "RESOLVED", "CLOSED"] as const;
export type SupportEscalationResolution = (typeof SUPPORT_ESCALATION_RESOLUTIONS)[number];

/**
 * One item on the ladder franchisee → operator (franchiseeDays) → admin (adminDays). Open while resolved_at is null;
 * one open row per (kind, subject). No foreign keys to the seller / customer tables: the service checks the links.
 */
export const supportEscalations = pgTable(
  "support_escalations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    kind: text("kind", { enum: SUPPORT_ESCALATION_KINDS }).notNull(),
    /** SHOP_REVIEW / NO_PRODUCTS_OR_SALES: the shop; FEE_PAY_LATER: the shop_fee_pay_later row. */
    subjectId: uuid("subject_id").notNull(),
    shopId: uuid("shop_id"),
    ownerId: uuid("owner_id"),
    level: text("level", { enum: SUPPORT_ESCALATION_LEVELS }).notNull(),
    franchiseeDealerId: uuid("franchisee_dealer_id"),
    franchiseeUserId: uuid("franchisee_user_id"),
    reason: text("reason"),
    details: jsonb("details").$type<Record<string, unknown>>().notNull().default({}),
    openedAt: timestamp("opened_at", { withTimezone: true }).notNull().defaultNow(),
    levelChangedAt: timestamp("level_changed_at", { withTimezone: true }).notNull().defaultNow(),
    lastRemindedAt: timestamp("last_reminded_at", { withTimezone: true }),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    resolvedBy: uuid("resolved_by"),
    resolution: text("resolution", { enum: SUPPORT_ESCALATION_RESOLUTIONS }),
    resolutionNote: text("resolution_note"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("support_escalations_open_uq").on(t.kind, t.subjectId).where(sql`${t.resolvedAt} IS NULL`),
    index("support_escalations_level_idx").on(t.level, t.openedAt).where(sql`${t.resolvedAt} IS NULL`),
    index("support_escalations_franchisee_idx").on(t.franchiseeUserId).where(sql`${t.resolvedAt} IS NULL`),
    index("support_escalations_shop_idx").on(t.shopId, t.kind),
  ],
);
export type SupportEscalation = typeof supportEscalations.$inferSelect;

/** Every hand-over of an escalation: opened, escalated a level, reminded, resolved (who, when, from / to). */
export const supportEscalationEvents = pgTable(
  "support_escalation_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    escalationId: uuid("escalation_id")
      .notNull()
      .references(() => supportEscalations.id, { onDelete: "cascade" }),
    event: text("event", { enum: ["OPENED", "ESCALATED", "REMINDED", "RESOLVED"] }).notNull(),
    fromLevel: text("from_level", { enum: SUPPORT_ESCALATION_LEVELS }),
    toLevel: text("to_level", { enum: SUPPORT_ESCALATION_LEVELS }),
    actorId: uuid("actor_id"),
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("support_escalation_events_escalation_idx").on(t.escalationId, t.createdAt)],
);
export type SupportEscalationEvent = typeof supportEscalationEvents.$inferSelect;

export const SHOP_REVIEW_FLAGS = ["NAME_MATCH_LOW", "NAME_NOT_RETURNED", "PAN_NOT_IN_GSTIN"] as const;
export type ShopReviewFlagType = (typeof SHOP_REVIEW_FLAGS)[number];

/** A v2 / v3 shop went live with something to look at afterwards (never a hold). */
export const shopReviewFlags = pgTable(
  "shop_review_flags",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id").notNull(),
    flag: text("flag", { enum: SHOP_REVIEW_FLAGS }).notNull(),
    details: jsonb("details").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    resolvedBy: uuid("resolved_by"),
    resolutionNote: text("resolution_note"),
  },
  (t) => [
    uniqueIndex("shop_review_flags_open_uq").on(t.shopId, t.flag).where(sql`${t.resolvedAt} IS NULL`),
    index("shop_review_flags_open_idx").on(t.createdAt).where(sql`${t.resolvedAt} IS NULL`),
  ],
);
export type ShopReviewFlag = typeof shopReviewFlags.$inferSelect;
/* <<< 0232 */

/* >>> docs/ux-audit-2026-11 (0234): "Notify me" on a shop still setting up, or on an out-of-stock item. */
export const notifyRequests = pgTable(
  "notify_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    shopId: uuid("shop_id").references(() => shops.id, { onDelete: "cascade" }),
    shopProductId: uuid("shop_product_id").references(() => shopProducts.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    notifiedAt: timestamp("notified_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("notify_requests_open_shop_uq").on(t.userId, t.shopId).where(sql`${t.notifiedAt} IS NULL AND ${t.shopId} IS NOT NULL`),
    uniqueIndex("notify_requests_open_item_uq").on(t.userId, t.shopProductId).where(sql`${t.notifiedAt} IS NULL AND ${t.shopProductId} IS NOT NULL`),
    index("notify_requests_open_idx").on(t.createdAt).where(sql`${t.notifiedAt} IS NULL`),
    check("notify_requests_one_target", sql`(${t.shopId} IS NULL) <> (${t.shopProductId} IS NULL)`),
  ],
);
export type NotifyRequest = typeof notifyRequests.$inferSelect;
/* <<< docs/ux-audit-2026-11 */

/* >>> docs/ux-audit-2026-11 (0235): the admin "Fix data" queue — proposed corrections, applied by an operator, reversible. */
export const DATA_FIX_KINDS = [
  "SHOP_NAME_CASE",
  "SHOP_NAME_SPELLING",
  "SHOP_NAME_ADDRESS",
  "SHOP_CITY",
  "SHOP_TYPE",
  "PRODUCT_PACK_SIZE",
  "PRODUCT_DUPLICATE",
  "PRODUCT_PLACEHOLDER",
  "BRAND_CASE",
] as const;
export type DataFixKind = (typeof DATA_FIX_KINDS)[number];
export const dataFixProposals = pgTable(
  "data_fix_proposals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    kind: text("kind").$type<DataFixKind>().notNull(),
    entityType: text("entity_type").$type<"shop" | "product" | "brand">().notNull(),
    entityId: uuid("entity_id").notNull(),
    field: text("field").notNull(),
    oldValue: jsonb("old_value").$type<unknown>(),
    newValue: jsonb("new_value").$type<unknown>(),
    reason: text("reason").notNull(),
    status: text("status").$type<"OPEN" | "APPLIED" | "REJECTED" | "REVERTED">().notNull().default("OPEN"),
    /** What applying changed beyond the field itself (a merge's moved listings), so undo can put it back. */
    detail: jsonb("detail").$type<Record<string, unknown> | null>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    decidedBy: uuid("decided_by").references(() => users.id, { onDelete: "set null" }),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    revertedAt: timestamp("reverted_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("data_fix_proposals_open_uq").on(t.kind, t.entityId, t.field).where(sql`${t.status} = 'OPEN'`),
    index("data_fix_proposals_status_idx").on(t.status, t.createdAt),
    check("data_fix_proposals_status_valid", sql`${t.status} IN ('OPEN','APPLIED','REJECTED','REVERTED')`),
    check("data_fix_proposals_entity_valid", sql`${t.entityType} IN ('shop','product','brand')`),
  ],
);
export type DataFixProposal = typeof dataFixProposals.$inferSelect;
/* <<< docs/ux-audit-2026-11 (0235) */

/* >>> docs/delivery-groups-2026-12 (0254) — delivery groups, per-shop override, per-order delivery ledger */
/** Exactly three groups (seeded); admin renames and changes the customer flat fee. Fees in paise. */
export const deliveryGroups = pgTable("delivery_groups", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  customerFlatFeePaise: bigint("customer_flat_fee_paise", { mode: "number" }).notNull(),
  /** 0255: items up to this pay the actual delivery cost (null = no such slab). */
  smallOrderMaxPaise: bigint("small_order_max_paise", { mode: "number" }),
  /** 0255: items above this are delivered free to the customer, the shop pays the whole cost (null = never free). */
  freeAbovePaise: bigint("free_above_paise", { mode: "number" }),
  /** 0259: above the small-order limit the shop pays the trip up to this share of the items (500 = 5%); null = off. */
  shopCapBp: integer("shop_cap_bp"),
  isActive: boolean("is_active").notNull().default(true),
  createdBy: uuid("created_by"),
  updatedBy: uuid("updated_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** The shop-type default: every shop type maps to one group. A type with no row falls back to the first group. */
export const deliveryGroupShopTypes = pgTable("delivery_group_shop_types", {
  shopType: text("shop_type").primaryKey(),
  groupId: text("group_id").notNull().references(() => deliveryGroups.id, { onDelete: "restrict" }),
  updatedBy: uuid("updated_by"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Admin override for one shop; beats the shop-type default. */
export const deliveryGroupShopOverrides = pgTable("delivery_group_shop_overrides", {
  shopId: uuid("shop_id").primaryKey().references(() => shops.id, { onDelete: "cascade" }),
  groupId: text("group_id").notNull().references(() => deliveryGroups.id, { onDelete: "restrict" }),
  updatedBy: uuid("updated_by"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * One row per order placed under the delivery-groups rules (orders before release have none and are never
 * recalculated). Written at checkout (customer lines, locked quote) and completed at delivery (the money lines).
 */
export const orderDeliveryFees = pgTable(
  "order_delivery_fees",
  {
    orderId: uuid("order_id").primaryKey().references(() => orders.id, { onDelete: "restrict" }),
    shopId: uuid("shop_id").notNull().references(() => shops.id, { onDelete: "restrict" }),
    groupId: text("group_id").references(() => deliveryGroups.id, { onDelete: "restrict" }),
    itemValuePaise: bigint("item_value_paise", { mode: "number" }).notNull(),
    customerDeliveryFeePaise: bigint("customer_delivery_fee_paise", { mode: "number" }).notNull(),
    platformFeePaise: bigint("platform_fee_paise", { mode: "number" }).notNull(),
    /** 0255: which slab set the customer's fee (null on pickup), and the trip price it was based on (ACTUAL). */
    feeSlab: text("fee_slab", { enum: ["ACTUAL", "FLAT", "FREE", "SHARED"] }),
    quotedCostPaise: bigint("quoted_cost_paise", { mode: "number" }),
    /** 0259, slab SHARED: the most the shop pays towards the trip (its % of the items at checkout). */
    shopCapPaise: bigint("shop_cap_paise", { mode: "number" }),
    quoteLockedAt: timestamp("quote_locked_at", { withTimezone: true }).notNull(),
    quoteExpiresAt: timestamp("quote_expires_at", { withTimezone: true }).notNull(),
    // Set when the shop picks how the order is delivered, and at delivery.
    fulfilmentOption: text("fulfilment_option", { enum: ["PICKUP", "SHOP_DELIVERY", "GOKESARI_DELIVERY"] }),
    commissionPaise: bigint("commission_paise", { mode: "number" }),
    actualDeliveryCostPaise: bigint("actual_delivery_cost_paise", { mode: "number" }),
    shopSharePaise: bigint("shop_share_paise", { mode: "number" }),
    gokesariDeliveryMarginPaise: bigint("gokesari_delivery_margin_paise", { mode: "number" }),
    /** 0256: GST GoKesari owes on the customer's fee, and the part of it the shop pays (null: not recovered). */
    deliveryGstPaise: bigint("delivery_gst_paise", { mode: "number" }),
    shopDeliveryGstPaise: bigint("shop_delivery_gst_paise", { mode: "number" }),
    deliveredBy: text("delivered_by", { enum: ["NONE", "SHOP", "GOKESARI_RIDER", "COURIER"] }),
    settledAt: timestamp("settled_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("order_delivery_fees_shop_idx").on(t.shopId), index("order_delivery_fees_group_idx").on(t.groupId)],
);
/** The customer's locked fees per shop for `quoteLockMinutes` (rule deliveryFees). */
export const cartFeeQuotes = pgTable(
  "cart_fee_quotes",
  {
    userId: uuid("user_id").notNull(),
    shopId: uuid("shop_id").notNull().references(() => shops.id, { onDelete: "cascade" }),
    groupId: text("group_id").notNull().references(() => deliveryGroups.id, { onDelete: "restrict" }),
    deliveryFeePaise: bigint("delivery_fee_paise", { mode: "number" }).notNull(),
    platformFeePaise: bigint("platform_fee_paise", { mode: "number" }).notNull(),
    /** 0255: the slabs in force when locked; the fee follows the cart's value by these until the quote ends. */
    rates: jsonb("rates").$type<{ flatFeePaise: number; smallOrderMaxPaise: number | null; freeAbovePaise: number | null; shopCapBp?: number | null; platformFeeBp?: number } | null>(),
    /** 0255: the trip price asked for the place `dropKey`. */
    actualCostPaise: bigint("actual_cost_paise", { mode: "number" }),
    dropKey: text("drop_key"),
    lockedAt: timestamp("locked_at", { withTimezone: true }).notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.shopId] })],
);
export type DeliveryGroup = typeof deliveryGroups.$inferSelect;
export type OrderDeliveryFee = typeof orderDeliveryFees.$inferSelect;
/* <<< docs/delivery-groups-2026-12 (0254) */
