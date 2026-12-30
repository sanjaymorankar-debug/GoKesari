/**
 * Shop service (requirements §8–§10, §15–§16).
 *
 * Two invariants are enforced here and nowhere else:
 *   - A shop is publicly visible only when APPROVED.
 *   - Kesari/Green classification is writable only by OPERATOR/ADMIN, and every
 *     change is recorded with who/when/why.
 */
import { uxAuditFlags } from "@/server/ux-audit/flags";
import { buyableItemCountSql } from "@/server/ux-audit/visibility";
import { cache } from "react";
import { and, asc, desc, eq, gte, ilike, inArray, isNull, lte, or, sql } from "drizzle-orm";

import { parseSellerFssai } from "@/lib/kyc/doc-formats";
import { likePattern } from "@/lib/like-pattern";
import { AppError, conflict, forbidden, notFound, validationFailed } from "@/lib/errors";
import { formatPaise } from "@/lib/money";
import { panBlindIndex } from "@/lib/pan-crypto";
import { MAX_ANNUAL_TURNOVER_RUPEES, registrationCouponDiscount, registrationFeeBreakdown } from "@/lib/registration-fee";
import { GSTIN_PAN_MISMATCH_MESSAGE, gstinPan, parseGstin } from "@/lib/shop-identity";
import {
  MAX_DELIVERY_FEE_PAISE,
  MAX_FREE_DELIVERY_ABOVE_PAISE,
  MAX_MIN_ORDER_PAISE,
  MAX_PREPARATION_MINUTES,
  MIN_PREPARATION_MINUTES,
} from "@/lib/shop-settings";
import type { ShopTypeKey } from "@/lib/shop-types";
import { deliversFor, type ShopDeliveryChoice } from "@/lib/shop-delivery-choice";
import { runOrDefer, type Defer } from "@/server/api/defer";
import { db, type DbClient } from "@/server/db";
import {
  notificationDeliveries,
  notifications,
  referralCodes,
  shopClassificationHistory,
  shopDocumentWaivers,
  shopRegistrationDrafts,
  shops,
  users,
  type Classification,
  type FeePaymentStatus,
  type Shop,
  type ShopStatus,
  type UserRole,
} from "@/server/db/schema";
import { AUDIT_ACTIONS, recordAudit } from "./audit";
import { grantRole } from "./roles";
import { uniqueSlug } from "./catalogue";
import { resolveLocationVerification } from "./geocoding";
import { NOTIFICATION_TYPES, notify } from "./notifications";
import { getChannelProvider, smsChannel } from "@/server/notifications/channels";
import { attributeShopToCode } from "./referrals";
import { looksLikeShopCode, normalizeShopCode, recordShopReferral, resolveShopReferralCode, shopReferralDiscount, shopReferralRule } from "./shop-referrals";
import { applyShopCategories, ensureShopTypeCategory } from "./shop-categories";
import { baseRegistrationFee, lockRegistrationFeeCoupon, registrationFeeGstRateBp } from "./registration-fee-coupons";
import { assertShopType, isKnownShopType } from "./shop-types";
import { isFeatureEnabled } from "./feature-flags";
import { getRule } from "./settings";
import { getShopOnboarding, isV2RegisteredShop, isWizardRegisteredShop, missingMandatoryDocuments, onboardingApprovalBlocker } from "./shop-onboarding";
import { documentsDueLabel } from "./shop-document-gate";
import { formatDisplayDate, todayIn } from "@/lib/dates";
import { licenceGraceMessage } from "@/lib/shop-licences";
import { getEnv } from "@/lib/env";
import { decideGovAutoApproval, govAutoApprovalApplies, logGovDecision } from "./gov-auto-approval";
import { sendLicenceGraceNoticeIfMissing, sendReadyForProductUpload } from "./shop-ready-email";
import { queueShopWelcomeKit } from "@/server/shop-banner/welcome-kit";
import { assertFssaiAllowsApproval, fssaiStatus } from "./document-uploads";
import { shopSellsFood } from "./seller-verification";
import { activeFssaiWaiver, recordFssaiWaiver } from "./fssai-waiver";
import { missingMustHaveDocuments } from "./shop-document-rules";
import { listJoin } from "@/lib/shop-document-rules";
import { assertLegalDocsAllowApproval } from "./legal-documents";
import { assertOwnerIdentityAllowsGoLive } from "./identity-verification";
import { emitEvent } from "@/server/events/emit";
import {
  duplicateShopError,
  findRegistrationMatches,
  isShopActUniqueViolation,
  lockRegistrationKeys,
  maskedIdentifiers,
  parseShopIdentifiers,
  recordDuplicateBlocked,
  shopIdentityColumns,
  type DuplicateMatch,
  type DuplicateMatchReason,
  type RegistrationCandidate,
} from "./shop-duplicates";
import { checkCommissionMilestonesSafely } from "@/server/dealers/commission";
import { registrationListed } from "./shop-membership";
import { mayRegisterWhileWaiting } from "@/server/users/shared-mobile";

export interface RegisterShopInput {
  name: string;
  ownerName: string;
  phone: string;
  email?: string | null;
  addressLine1: string;
  addressLine2?: string | null;
  area?: string | null;
  city: string;
  state?: string | null;
  pincode: string;
  latitude?: string | null;
  longitude?: string | null;
  /** Pickup point, if it differs from the main location (e.g. a mall unit vs. its service entrance). */
  pickupLatitude?: string | null;
  pickupLongitude?: string | null;
  pickupInstructions?: string | null;
  landmark?: string | null;
  shopType: ShopTypeKey;
  /** Shop categories chosen by the owner (many per shop). POST /api/shops requires at least one. */
  categoryIds?: string[];
  logoUrl?: string | null;
  photos?: string[];
  openingHours?: { day: number; open: string; close: string; closed?: boolean }[];
  deliveryAvailable?: boolean;
  deliveryFeePaise?: number;
  freeDeliveryAbovePaise?: number | null;
  description?: string | null;
  /**
   * Declared annual turnover in whole rupees. With rule registrationFeeByTurnover
   * on, it sets the registration fee (unless an operator overrides the fee).
   * POST /api/shops requires it for a self-service registration.
   */
  annualTurnoverRupees?: number | null;
  /**
   * A registration-fee coupon (services/registration-fee-coupons.ts): reduces
   * the base fee before GST. Ignored when an operator sets the fee.
   */
  couponCode?: string | null;

  /* --------------------------- business identifiers (shop-duplicates.ts).
   * Each optional here; POST /api/shops requires at least one. Checked
   * against every existing registration before a new one is created. */
  /** Shop Act / Gumasta licence number. */
  shopActNumber?: string | null;
  /** Encrypted at rest; compared only through its blind index. */
  panNumber?: string | null;
  /** Name on the PAN card — required with panNumber, as on the /shop PAN form. */
  panHolderName?: string | null;
  /** Udyam number, or an old Udyog Aadhaar number. */
  udyamNumber?: string | null;
  /** GSTIN, self-declared at registration — queued for GST verification like the /shop GST form. */
  gstin?: string | null;

  /* ------------------------------------------- operator-only fields (§4.1) */
  /**
   * Register the shop on behalf of this user instead of the caller. Honoured
   * only when `privileged` is set — a customer registering their own shop can
   * never populate it, which is what stops a shop being planted on someone else.
   */
  ownerId?: string;
  /** Overrides the fee snapshot taken from the active schedule. */
  registrationFeePaise?: number;
  referralCode?: string | null;
  registrationDate?: string | null;
}

/**
 * A registration result. `resubmitted` is true when the account's own
 * REJECTED registration of the same shop was updated and sent back for
 * review, instead of a new shop being created.
 */
export type RegisterShopResult = Shop & { resubmitted: boolean };

/** docs/onboarding-v2-2026-11: a registration fee already paid on the draft (registerShop's prepaidFee). */
export interface PrepaidRegistrationFee {
  basePaise: number;
  gstPaise: number;
  gstRateBp: number;
  totalPaise: number;
  discountPaise?: number;
  /** The part of discountPaise given for another shop's referral code (recorded on the referral). */
  referralDiscountPaise?: number;
  couponId?: string | null;
  couponCode?: string | null;
  /** 0242: a free-trial coupon's days (the fee is then ₹0). */
  trialDays?: number | null;
}

/**
 * Columns a shop row carries for the platform's own use: the PAN ciphertext
 * and its blind index, the Shop Act matching key, and staff and internal ids.
 * No API response sends them, not even to the shop's owner or staff — their
 * screens show the masked PAN (`panLast4`) and the statuses instead.
 */
const INTERNAL_SHOP_KEYS = [
  "panNumberEncrypted",
  "panHash",
  "shopActKey",
  "approvedBy",
  "gstVerifiedBy",
  "panVerifiedBy",
  "statusActorId",
  "registrationFeeId",
  "referralCodeId",
] as const;
const INTERNAL_SHOP_KEY_SET: ReadonlySet<string> = new Set(INTERNAL_SHOP_KEYS);

/** A shop as its owner and staff receive it from the API. */
export type ShopView<T extends Shop = Shop> = Omit<T, (typeof INTERNAL_SHOP_KEYS)[number]>;

/** Every route that returns a shop row to its owner or staff maps it through this. */
export function toShopView<T extends Shop>(shop: T): ShopView<T> {
  return Object.fromEntries(
    Object.entries(shop).filter(([key]) => !INTERNAL_SHOP_KEY_SET.has(key)),
  ) as ShopView<T>;
}

/**
 * What anyone may see of a shop: the fields a shop card shows. Public
 * listings select only these, so the owner's contact details, address, fee
 * and tax details never leave the database for a storefront page or the
 * public API.
 */
const publicShopColumns = {
  id: shops.id,
  slug: shops.slug,
  name: shops.name,
  logoUrl: shops.logoUrl,
  ownerName: shops.ownerName,
  area: shops.area,
  city: shops.city,
  pincode: shops.pincode,
  shopType: shops.shopType,
  classification: shops.classification,
  deliveryAvailable: shops.deliveryAvailable,
  openingHours: shops.openingHours,
  deliveryHours: shops.deliveryHours,
  ratingAvgX100: shops.ratingAvgX100,
  ratingCount: shops.ratingCount,
};

export type PublicShop = Pick<Shop, keyof typeof publicShopColumns>;

/**
 * Submits a shop registration. Always lands in PENDING_APPROVAL — the caller
 * cannot choose a status, and classification is left null for an operator to
 * assign at approval time (§8, §10).
 *
 * The same shop cannot be registered twice (see shop-duplicates.ts): a live
 * registration with the same Shop Act licence — or the same PAN or Udyam
 * number at the same place, or the same account's shop of the same name at
 * the same PIN code — refuses the submission with a 409. The account's own
 * REJECTED registration of the shop is updated and resubmitted instead of a
 * new row being created.
 */
export async function registerShop(
  input: RegisterShopInput,
  actor: { id: string; role: UserRole },
  /**
   * Set when the caller holds SHOP_REGISTRATION_MANAGE. Only then are the
   * operator-only fields (owner, fee override, referral code) honoured; for a
   * self-service registration they are ignored entirely rather than rejected,
   * so a crafted request body cannot escalate.
   */
  options: {
    privileged?: boolean;
    /**
     * Onboarding wizard (docs/shop-onboarding-wizard-2026-10): runs inside the
     * registration's transaction once the shop row is written (new or
     * resubmitted), so the draft's checks are copied with it or not at all.
     */
    onSaved?: (tx: DbClient, shop: Shop) => Promise<void>;
    /**
     * docs/onboarding-v2-2026-11 (Flow 2): the fee the owner already paid on the registration draft (owner,
     * 27-Nov-2026: the original turnover slab / flat fee, with any coupon applied on the fee screen). Set only by
     * server code (shop-registration-wizard.ts), never from a request body: the shop's fee snapshot is this.
     */
    prepaidFee?: PrepaidRegistrationFee;
  } = {},
): Promise<RegisterShopResult> {
  if (!/^[1-9]\d{5}$/.test(input.pincode)) {
    throw validationFailed("PIN code must be 6 digits and not start with 0.");
  }
  // Test site only (rule testSiteAuthRelax): "" = no phone (the owner skipped the optional mobile).
  const noPhoneAllowed = input.phone === "" && (await (await import("@/server/otp/test-auth-relax")).testAuthRelaxed());
  if (!noPhoneAllowed && !/^[6-9]\d{9}$/.test(input.phone)) {
    throw validationFailed("Enter a valid 10-digit Indian mobile number.");
  }

  // An invalid identifier is a field error, never silently dropped — and it
  // is caught before anything slow (geocoding) runs.
  const identity = parseShopIdentifiers(input);
  let gstin: string | null = null;
  if (input.gstin?.trim()) {
    const parsed = parseGstin(input.gstin);
    if (!parsed.ok) {
      throw validationFailed("Please check the highlighted fields.", {
        fields: { gstin: parsed.error },
      });
    }
    gstin = parsed.value;
    // TC-FLD-043: characters 3–12 of a GSTIN are the business's PAN.
    if (identity.pan && gstinPan(gstin) !== identity.pan.normalized) {
      throw validationFailed("Please check the highlighted fields.", {
        fields: { gstin: GSTIN_PAN_MISMATCH_MESSAGE },
      });
    }
  }
  // Stored as submitGstin() stores an owner's GSTIN: self-declared, awaiting
  // verification. Absent, nothing is written, so a resubmission keeps what is on file.
  const gstColumns = gstin
    ? {
        gstin,
        gstStatus: "PENDING_VERIFICATION" as const,
        gstVerificationSource: "SELF_DECLARED" as const,
        gstVerifiedAt: null,
      }
    : {};
  const panHolderName = input.panHolderName?.trim() ?? "";
  if (identity.pan && !panHolderName) {
    throw validationFailed("Please check the highlighted fields.", {
      fields: { panHolderName: "Enter the name on the PAN card." },
    });
  }

  // Never trust a caller-supplied "verified" flag — status is always
  // computed here from whether Google actually confirmed the pin.
  const { locationVerified, locationVerifiedAt, locationSource } =
    await resolveLocationVerification(
      input.latitude != null ? Number(input.latitude) : null,
      input.longitude != null ? Number(input.longitude) : null,
      "shop_registration",
      "shop",
    );

  const privileged = options.privileged === true;
  const ownerId = privileged && input.ownerId ? input.ownerId : actor.id;

  if (privileged && input.ownerId) {
    const owner = await db.query.users.findFirst({
      where: eq(users.id, input.ownerId),
      columns: { id: true },
    });
    if (!owner) throw notFound("Owner");
  }

  const turnover = input.annualTurnoverRupees ?? null;
  if (turnover !== null && (!Number.isSafeInteger(turnover) || turnover < 0 || turnover > MAX_ANNUAL_TURNOVER_RUPEES)) {
    throw validationFailed("Please check the highlighted fields.", {
      fields: { annualTurnover: "Enter the annual turnover in whole rupees." },
    });
  }

  await assertShopType(input.shopType);

  // The fee is SNAPSHOTTED here (§12): a later change to the schedule must
  // never alter what this shop was charged. Owner, 27 Oct 2026: the base fee
  // (flat, or by turnover when that rule is on), less a coupon, plus GST — the
  // total is registration_fee_paise. An operator's fee is taken as the total.
  const prepaid = options.prepaidFee ?? null;
  const override = privileged && input.registrationFeePaise !== undefined ? input.registrationFeePaise : prepaid ? prepaid.totalPaise : null;
  if (override !== null && (override < 0 || !Number.isInteger(override))) {
    throw validationFailed("Registration fee must be a whole number of paise.");
  }
  const [base, gstRateBp] =
    override === null ? await Promise.all([baseRegistrationFee(turnover), registrationFeeGstRateBp()]) : [null, 0];
  const couponCode = override === null ? input.couponCode?.trim() || null : null;
  // Shop-refers-shop (0137, rule shopReferrals): the code typed may be another shop's — one code only.
  const shopReferralCode = (override === null || prepaid !== null) && looksLikeShopCode(input.referralCode) ? normalizeShopCode(input.referralCode) : null;
  const shopReferral = shopReferralCode ? await shopReferralRule() : null;
  if (shopReferral?.enabled) await resolveShopReferralCode(shopReferralCode!);

  // What the owner typed — shared by a new registration and a resubmission.
  // Text is stored without its outer spaces; spaces alone are no value (TC-FLD-037).
  const text = (value: string | null | undefined) => value?.trim() || null;
  const addressLine1 = input.addressLine1.trim();
  const city = input.city.trim();
  if (addressLine1.length < 3 || city.length < 2) {
    throw validationFailed("Please check the highlighted fields.", {
      fields: {
        ...(addressLine1.length < 3 ? { addressLine1: "Enter the shop's address." } : {}),
        ...(city.length < 2 ? { city: "Enter the city." } : {}),
      },
    });
  }
  const details = {
    name: input.name.trim(),
    ownerName: input.ownerName.trim(),
    phone: input.phone,
    email: text(input.email),
    addressLine1,
    addressLine2: text(input.addressLine2),
    area: text(input.area),
    city,
    state: text(input.state),
    pincode: input.pincode,
    latitude: input.latitude ?? null,
    longitude: input.longitude ?? null,
    pickupLatitude: input.pickupLatitude ?? null,
    pickupLongitude: input.pickupLongitude ?? null,
    pickupInstructions: text(input.pickupInstructions),
    landmark: text(input.landmark),
    locationVerified,
    locationVerifiedAt,
    locationSource,
    shopType: input.shopType,
    logoUrl: input.logoUrl ?? null,
    photos: input.photos ?? [],
    openingHours: input.openingHours ?? [],
    deliveryAvailable: input.deliveryAvailable ?? false,
    deliveryFeePaise: input.deliveryFeePaise ?? 0,
    freeDeliveryAbovePaise: input.freeDeliveryAbovePaise ?? null,
    description: text(input.description),
  };

  const candidate: RegistrationCandidate = {
    ownerId,
    name: details.name,
    addressLine1: details.addressLine1,
    pincode: details.pincode,
    identity,
  };
  // Registering a shop promotes a plain customer to SHOP_OWNER — whether they
  // registered it themselves or an operator registered it for them. Operators
  // and admins keep their higher role.
  // GS-003: SHOP_OWNER is granted alongside any role the owner already holds
  // (a rider or society admin can also run a shop and switch between them).
  const roleGrant = {
    source: "SHOP_REGISTRATION" as const,
    grantedBy: actor.id,
    activateIfCustomer: true,
  };

  type Outcome =
    | { kind: "blocked"; match: DuplicateMatch }
    | { kind: "waiting"; shop: { id: string; name: string } }
    | { kind: "created"; shop: Shop }
    | { kind: "resubmitted"; shop: Shop; previous: Shop; matchedOn: DuplicateMatchReason };

  let outcome: Outcome;
  const exemptFromWaiting = await mayRegisterWhileWaiting(ownerId);
  try {
    outcome = await db.transaction(async (tx): Promise<Outcome> => {
      // The owner lock serialises two self-service submissions of different
      // shops by one owner (the check after the duplicate match below). Taken
      // before the shop keys, always in this order.
      if (!privileged) {
        await tx.execute(
          sql`SELECT pg_advisory_xact_lock(hashtextextended(${`shop-registration-owner:${ownerId}`}, 0))`,
        );
      }
      // Lock, then look: a simultaneous second submission of the same shop
      // (a double-click, a second tab) waits here, then sees this one.
      await lockRegistrationKeys(tx, candidate);
      const { blocking, rejectedOwn } = await findRegistrationMatches(tx, candidate);
      if (blocking) return { kind: "blocked", match: blocking };

      // One registration under review per owner (owner request, 26 Oct 2026):
      // while one waits for approval, Submit stays off on the form and a crafted
      // request for another shop is refused here. Operators registering on
      // someone's behalf are exempt.
      if (!privileged && !exemptFromWaiting) {
        const [waiting] = await tx
          .select({ id: shops.id, name: shops.name })
          .from(shops)
          .where(
            and(
              eq(shops.ownerId, ownerId),
              eq(shops.status, "PENDING_APPROVAL"),
              isNull(shops.deletedAt),
            ),
          )
          .limit(1);
        if (waiting) return { kind: "waiting", shop: waiting };
      }

      if (rejectedOwn) {
        const [previous] = await tx
          .select()
          .from(shops)
          .where(eq(shops.id, rejectedOwn.shop.id))
          .for("update");
        // Re-sending the PAN already on file must not reset its verification.
        const samePan = identity.pan !== null && previous.panHash === identity.pan.hash;
        const [shop] = await tx
          .update(shops)
          .set({
            ...details,
            ...shopIdentityColumns(samePan ? { ...identity, pan: null } : identity, panHolderName),
            // Likewise the GSTIN already on file keeps its verification.
            ...(previous.gstin === gstin ? {} : gstColumns),
            // Registration number, fee snapshot, payments and slug stay as
            // they were: this is the same registration going back for review.
            status: "PENDING_APPROVAL",
            statusActorId: ownerId,
            rejectionReason: null,
            updatedAt: new Date(),
          })
          .where(eq(shops.id, previous.id))
          .returning();
        await grantRole(ownerId, "SHOP_OWNER", roleGrant, tx);
        if (input.categoryIds) await applyShopCategories(tx, shop.id, input.categoryIds);
        // 0256: the category matching the chosen type, even when the form sent none (wizard).
        await ensureShopTypeCategory(tx, shop.id, shop.shopType, previous.shopType);
        if (options.onSaved) await options.onSaved(tx, shop);
        return { kind: "resubmitted", shop, previous, matchedOn: rejectedOwn.reason };
      }

      // The coupon is locked and its limits checked again here, so two
      // registrations can never both take its last use.
      const coupon = couponCode ? await lockRegistrationFeeCoupon(tx, couponCode, ownerId) : null;
      const couponDiscount = base && coupon ? registrationCouponDiscount(coupon, base.basePaise) : 0;
      // The referred shop's discount (DISCOUNT mode) is on the fee left after any coupon.
      const referralDiscount = base && shopReferral?.enabled ? shopReferralDiscount(base.basePaise - couponDiscount, shopReferral) : 0;
      const fee = base ? registrationFeeBreakdown(base.basePaise, couponDiscount + referralDiscount, gstRateBp) : null;
      const registrationFeePaise = fee ? fee.totalPaise : override!;

      const [shop] = await tx
        .insert(shops)
        .values({
          ownerId,
          // Today in IST, not UTC: a shop registered at 02.14 IST is dated that day (P2-D6).
          registrationDate:
            (privileged ? input.registrationDate : null) ??
            todayIn(getEnv().APP_TIMEZONE),
          registrationFeePaise,
          // Provenance: the schedule row only when the base came from it.
          registrationFeeId: base?.feeId ?? null,
          registrationFeeBasePaise: fee?.basePaise ?? prepaid?.basePaise ?? null,
          registrationFeeDiscountPaise: fee?.discountPaise ?? (prepaid ? (prepaid.discountPaise ?? 0) : null),
          registrationFeeGstPaise: fee?.gstPaise ?? prepaid?.gstPaise ?? null,
          registrationFeeGstRateBp: fee?.gstRateBp ?? prepaid?.gstRateBp ?? null,
          registrationFeeCouponId: coupon?.id ?? prepaid?.couponId ?? null,
          registrationFeeCouponCode: coupon?.code ?? prepaid?.couponCode ?? null,
          // 0242: a free-trial coupon — the trial starts at the first go-live (services/registration-trial.ts).
          registrationTrialDays: coupon ? (coupon.discountType === "TRIAL" ? coupon.trialDays : null) : (prepaid?.trialDays ?? null),
          annualTurnoverRupees: turnover,
          feePaymentStatus: registrationFeePaise > 0 ? "PENDING" : "PAID",
          slug: uniqueSlug(input.name),
          ...details,
          ...shopIdentityColumns(identity, panHolderName),
          ...gstColumns,
          // Status and classification are deliberately NOT taken from input.
          status: "PENDING_APPROVAL",
          statusActorId: ownerId,
          classification: null,
        })
        .returning();
      await grantRole(ownerId, "SHOP_OWNER", roleGrant, tx);
      if (input.categoryIds) await applyShopCategories(tx, shop.id, input.categoryIds);
      // 0256: the category matching the chosen type, even when the form sent none (wizard).
      await ensureShopTypeCategory(tx, shop.id, shop.shopType);
      if (shopReferral?.enabled) await recordShopReferral(tx, { referredShop: shop, code: shopReferralCode!, discountPaise: prepaid ? (prepaid.referralDiscountPaise ?? 0) : referralDiscount, actor });
      if (options.onSaved) await options.onSaved(tx, shop);
      return { kind: "created", shop };
    });
  } catch (error) {
    // Unreachable for two registrations racing each other — the lock
    // serialises them. Kept for a write that bypassed the lock, e.g. an
    // operator re-approving a rejected shop with the same licence meanwhile.
    if (!isShopActUniqueViolation(error)) throw error;
    const { blocking } = await findRegistrationMatches(db, candidate);
    if (!blocking) {
      throw conflict("This Shop Act licence number is already registered to another shop.");
    }
    outcome = { kind: "blocked", match: blocking };
  }

  if (outcome.kind === "waiting") {
    throw conflict(
      `${outcome.shop.name} is already waiting for approval. You'll be notified once it's reviewed — you can add another shop after that.`,
      { reason: "REGISTRATION_PENDING", shopId: outcome.shop.id },
    );
  }

  if (outcome.kind === "blocked") {
    await recordDuplicateBlocked(outcome.match, identity, actor, {
      kind: "registration",
      ownerId,
    });
    throw duplicateShopError(outcome.match, identity, { privileged });
  }

  if (outcome.kind === "resubmitted") {
    await recordAudit({
      actorId: actor.id,
      actorRole: actor.role,
      action: AUDIT_ACTIONS.SHOP_RESUBMITTED,
      entityType: "shop",
      entityId: outcome.shop.id,
      previousValue: {
        status: outcome.previous.status,
        rejectionReason: outcome.previous.rejectionReason,
      },
      newValue: {
        status: outcome.shop.status,
        matchedOn: outcome.matchedOn,
        onBehalf: ownerId !== actor.id,
        identifiers: maskedIdentifiers(identity),
      },
    });
    return { ...outcome.shop, resubmitted: true };
  }

  const shop = outcome.shop;
  if (privileged && input.referralCode && !shopReferralCode) {
    await attributeShopToCode(shop.id, input.referralCode, actor);
  }

  await recordAudit({
    actorId: actor.id,
    actorRole: actor.role,
    action: AUDIT_ACTIONS.SHOP_REGISTERED,
    entityType: "shop",
    entityId: shop.id,
    newValue: {
      name: shop.name,
      shopType: shop.shopType,
      ownerId,
      registrationNumber: shop.registrationNumber,
      registrationFeePaise: shop.registrationFeePaise,
      onBehalf: ownerId !== actor.id,
      identifiers: maskedIdentifiers(identity),
    },
  });
  return { ...shop, resubmitted: false };
}

/**
 * Updates the administrative registration fields the owner may read but never
 * write (§2.5). Requires SHOP_REGISTRATION_MANAGE.
 *
 * The fee is intentionally editable here — an operator correcting a
 * mis-recorded fee is legitimate — but every change is audited, and it never
 * rewrites payments already recorded against the shop.
 */
export async function updateShopRegistration(
  shopId: string,
  patch: {
    registrationFeePaise?: number;
    registrationDate?: string | null;
    feePaymentStatus?: FeePaymentStatus;
    referralCode?: string | null;
  },
  actor: { id: string; role: UserRole },
): Promise<Shop> {
  const current = await db.query.shops.findFirst({
    where: and(eq(shops.id, shopId), isNull(shops.deletedAt)),
  });
  if (!current) throw notFound("Shop");

  if (
    patch.registrationFeePaise !== undefined &&
    (!Number.isInteger(patch.registrationFeePaise) ||
      patch.registrationFeePaise < 0)
  ) {
    throw validationFailed("Registration fee must be a whole number of paise.");
  }

  const [updated] = await db
    .update(shops)
    .set({
      ...(patch.registrationFeePaise !== undefined
        ? { registrationFeePaise: patch.registrationFeePaise }
        : {}),
      ...(patch.registrationDate !== undefined
        ? { registrationDate: patch.registrationDate }
        : {}),
      ...(patch.feePaymentStatus !== undefined
        ? { feePaymentStatus: patch.feePaymentStatus }
        : {}),
      updatedAt: new Date(),
    })
    .where(eq(shops.id, shopId))
    .returning();

  if (patch.referralCode) {
    await attributeShopToCode(shopId, patch.referralCode, actor);
  }

  await recordAudit({
    actorId: actor.id,
    actorRole: actor.role,
    action: AUDIT_ACTIONS.SHOP_REGISTRATION_UPDATED,
    entityType: "shop",
    entityId: shopId,
    previousValue: {
      registrationFeePaise: current.registrationFeePaise,
      registrationDate: current.registrationDate,
      feePaymentStatus: current.feePaymentStatus,
    },
    newValue: {
      registrationFeePaise: updated.registrationFeePaise,
      registrationDate: updated.registrationDate,
      feePaymentStatus: updated.feePaymentStatus,
      referralCode: patch.referralCode ?? null,
    },
  });
  return updated;
}

/**
 * Sets a shop's seller-transparency and food-compliance fields (Part 58 —
 * Consumer Protection (E-Commerce) Rules 2020, and FSSAI licensing for
 * food-category shops).
 *
 * Deliberately admin/operator-only (SHOP_COMPLIANCE_MANAGE), not owner-
 * editable: a GSTIN or FSSAI number is a verifiable regulatory credential,
 * not a free-text profile field, so it goes through the same review-gated
 * path as classification (§10) rather than the owner's own shop-settings
 * form.
 */
export async function updateShopCompliance(
  shopId: string,
  patch: {
    legalBusinessName?: string | null;
    gstin?: string | null;
    fssaiLicenseNumber?: string | null;
    returnPolicyText?: string | null;
  },
  actor: { id: string; role: UserRole },
): Promise<Shop> {
  const current = await db.query.shops.findFirst({
    where: and(eq(shops.id, shopId), isNull(shops.deletedAt)),
  });
  if (!current) throw notFound("Shop");

  // The same GSTIN and FSSAI rules as the owner's own entries (TC-FLD-043, TC-FLD-044).
  if (patch.gstin) {
    const parsed = parseGstin(patch.gstin);
    if (!parsed.ok) throw validationFailed(parsed.error, { fields: { gstin: parsed.error } });
    if (current.panHash && panBlindIndex(gstinPan(parsed.value)) !== current.panHash) {
      throw validationFailed(GSTIN_PAN_MISMATCH_MESSAGE, { fields: { gstin: GSTIN_PAN_MISMATCH_MESSAGE } });
    }
    patch = { ...patch, gstin: parsed.value };
  }
  if (patch.fssaiLicenseNumber) {
    const parsed = parseSellerFssai(patch.fssaiLicenseNumber);
    if (!parsed.ok) throw validationFailed(parsed.error, { fields: { fssaiLicenseNumber: parsed.error } });
    patch = { ...patch, fssaiLicenseNumber: parsed.value.normalized };
  }

  const [updated] = await db
    .update(shops)
    .set({
      ...(patch.legalBusinessName !== undefined
        ? { legalBusinessName: patch.legalBusinessName }
        : {}),
      ...(patch.gstin !== undefined ? { gstin: patch.gstin } : {}),
      ...(patch.fssaiLicenseNumber !== undefined
        ? { fssaiLicenseNumber: patch.fssaiLicenseNumber }
        : {}),
      ...(patch.returnPolicyText !== undefined
        ? { returnPolicyText: patch.returnPolicyText }
        : {}),
      updatedAt: new Date(),
    })
    .where(eq(shops.id, shopId))
    .returning();

  await recordAudit({
    actorId: actor.id,
    actorRole: actor.role,
    action: AUDIT_ACTIONS.SHOP_COMPLIANCE_UPDATED,
    entityType: "shop",
    entityId: shopId,
    previousValue: {
      legalBusinessName: current.legalBusinessName,
      gstin: current.gstin,
      fssaiLicenseNumber: current.fssaiLicenseNumber,
    },
    newValue: {
      legalBusinessName: updated.legalBusinessName,
      gstin: updated.gstin,
      fssaiLicenseNumber: updated.fssaiLicenseNumber,
    },
  });
  return updated;
}

/* ------------------------------------------------------------- approval */

/**
 * Approving a REJECTED shop puts it back among live registrations, where its
 * Shop Act licence must still be unique (shops_shop_act_key_active_unique).
 */
const SHOP_ACT_TAKEN_MESSAGE =
  "Another live shop already has this Shop Act licence number. Resolve the duplicate first.";

/**
 * GS-008: a shop cannot go live until its registration fee is settled.
 *
 * `feePaymentStatus` is the single verified signal — it is derived from the
 * `shop_payments` ledger by `recomputeShopSettlement`, never set by hand, and a
 * waived fee (snapshot of 0) is already written as PAID at registration. So the
 * gate is one equality check, and waiving a fee stays the way to let a shop
 * through without money changing hands.
 *
 * Only the PENDING_APPROVAL -> APPROVED transition is gated. Shops approved
 * before this gate existed keep their status; nothing is retroactively revoked.
 */
function assertRegistrationFeeSettled(shop: Shop): void {
  if (shop.feePaymentStatus === "PAID") return;

  const fee = shop.registrationFeePaise ?? 0;
  const outstanding = Math.max(0, fee - shop.amountPaidPaise);
  const detail =
    shop.feePaymentStatus === "CANCELLED"
      ? "This registration was cancelled."
      : shop.feePaymentStatus === "REFUNDED"
        ? "The registration fee was refunded."
        : `${formatPaise(shop.amountPaidPaise)} of ${formatPaise(fee)} collected — ${formatPaise(outstanding)} outstanding.`;

  throw conflict(
    `${shop.name} cannot be approved until its registration fee is settled. ${detail} Record the payment first, or have an admin waive the fee (both from the approval queue).`,
    { feePaymentStatus: shop.feePaymentStatus, registrationFeePaise: fee, amountPaidPaise: shop.amountPaidPaise },
  );
}

export async function approveShop(
  shopId: string,
  input: { classification: Classification },
  actor: { id: string; role: UserRole },
  /**
   * The route passes `after`: the owner's notice and the commission milestone
   * run once the answer is sent (the audit is in the transaction). Without it
   * they run before returning.
   */
  options: {
    defer?: Defer;
    waiveDocuments?: { reason: string };
    /**
     * Owner decision 29 Oct 2026: the owner promised the missing documents within 30 days
     * (shop-document-gate.ts). An admin or operator who approves the shop inspected it; the
     * missing documents are then chased on the 1st and 15th (shop-document-follow-up.ts).
     */
    acceptDocumentsPromise?: boolean;
    /**
     * Owner request 21-Nov-2026 (fssai-waiver.ts): an admin approves a food shop without its FSSAI
     * licence, with a reason; the owner must upload it within rule documentUpload.fssaiWaiverDays.
     */
    waiveFssai?: { reason: string };
  } = {},
): Promise<Shop> {
  let approved: Shop;
  try {
    approved = await approveShopTransaction(
      shopId,
      input,
      actor,
      options.waiveDocuments ?? (options.acceptDocumentsPromise ? { promise: true } : undefined),
      options.waiveFssai,
    );
  } catch (error) {
    if (isShopActUniqueViolation(error)) throw conflict(SHOP_ACT_TAKEN_MESSAGE);
    throw error;
  }

  const followUp = async () => {
    // The duplicate-registration message promises the owner a notification.
    await notify({
      userId: approved.ownerId,
      type: NOTIFICATION_TYPES.SHOP_APPROVED,
      title: "Your shop is approved",
      body: `${approved.name} is now live on GoKesari.`,
      actionUrl: "/shop",
    });
    // docs/dealer-programme: an approved shop is the ACTIVATED commission milestone.
    await checkCommissionMilestonesSafely(shopId, actor);
    // Approved without its FSSAI licence: the owner is told the date it is due (fssai-waiver.ts).
    if (options.waiveFssai) await sendFssaiWaiverNotice(approved);
    // DI-14: a wizard shop live without its licence gets the 90-day grace notice, however it went live.
    await sendLicenceGraceNoticeIfMissing(approved);
  };
  // The approval is saved: a follow-up that fails is logged, never turned into a failed answer.
  const runFollowUp = () => followUp().catch((error) => console.error("[shops] approval follow-up failed", shopId, error));
  await runOrDefer(runFollowUp, options.defer);
  return approved;
}

/** The owner of a shop an admin approved without its FSSAI licence: upload it by the due date. */
async function sendFssaiWaiverNotice(shop: Shop): Promise<void> {
  const waiver = await activeFssaiWaiver(shop.id);
  if (!waiver) return;
  const days = Math.round((waiver.dueAt.getTime() - waiver.createdAt.getTime()) / 86_400_000);
  await notify({
    userId: shop.ownerId,
    type: NOTIFICATION_TYPES.SHOP_LICENCE_GRACE_NOTICE,
    vars: {
      shopName: shop.name,
      graceDays: days,
      message: licenceGraceMessage("FSSAI licence", days).en,
      dueDate: formatDisplayDate(todayIn(getEnv().APP_TIMEZONE, waiver.dueAt)),
    },
    actionUrl: `/shop/documents?shop=${shop.id}`,
    dedupeKey: `shop-fssai-waiver:${waiver.id}`,
    mandatory: true,
  });
}

/**
 * Operations nudge a pending shop's owner to upload the seller documents still
 * missing (in-app and e-mail, plus SMS where an SMS provider is set up). At most
 * once a day per shop: a second press the same day sends nothing and says so.
 * `channels` names what was actually written or queued, for the confirmation.
 */
export async function remindShopDocuments(
  shopId: string,
  actor: { id: string; role: UserRole },
): Promise<{ sent: boolean; documents: string[]; channels: ReminderChannel[] }> {
  const shop = await db.query.shops.findFirst({ where: eq(shops.id, shopId) });
  if (!shop || shop.deletedAt) throw notFound("Shop");
  if (shop.status !== "PENDING_APPROVAL") throw conflict("Only a shop waiting for approval can be reminded.");
  const facts = (await getShopOnboarding([shopId])).get(shopId);
  // Documents sent and waiting for a check are ours to review, not the owner's to send.
  const documents = facts ? [...(facts.notUploadedDocuments ?? []), ...(facts.sendAgainDocuments ?? [])] : [];
  if (documents.length === 0) throw conflict(`${shop.name} has nothing left to upload.`);

  const dedupeKey = `shop-documents-reminder:${shopId}:${todayIn(getEnv().APP_TIMEZONE)}`;
  const [already] = await db
    .select({ id: notifications.id })
    .from(notifications)
    .where(eq(notifications.dedupeKey, dedupeKey))
    .limit(1);
  if (already) return { sent: false, documents, channels: [] };

  await notify({
    userId: shop.ownerId,
    type: NOTIFICATION_TYPES.SHOP_DOCUMENTS_REMINDER,
    vars: { shopName: shop.name, documents: documents.join(", ") },
    actionUrl: "/shop/verification",
    // Only ask for SMS where it can go out: otherwise it is a skipped delivery, not a message.
    channels: smsChannel.isAvailable() ? ["SMS"] : [],
    dedupeKey,
    metadata: { shopId, documents },
  });
  const channels = await reminderChannels(dedupeKey, shop.ownerId);
  await recordAudit({
    actorId: actor.id,
    actorRole: actor.role,
    action: AUDIT_ACTIONS.SHOP_DOCUMENTS_REMINDED,
    entityType: "shop",
    entityId: shopId,
    newValue: { documents, channels },
  });
  return { sent: true, documents, channels };
}

export type ReminderChannel = "IN_APP" | "EMAIL" | "SMS" | "PUSH" | "WHATSAPP";

/**
 * The in-app notice, if written, and the outbound deliveries queued with it that can
 * go out: not skipped, the channel set up on this server, and an address for the owner.
 */
async function reminderChannels(dedupeKey: string, ownerId: string): Promise<ReminderChannel[]> {
  const [row] = await db
    .select({ id: notifications.id })
    .from(notifications)
    .where(eq(notifications.dedupeKey, dedupeKey))
    .limit(1);
  if (!row) return [];
  const queued = await db
    .select({ channel: notificationDeliveries.channel })
    .from(notificationDeliveries)
    .where(and(eq(notificationDeliveries.notificationId, row.id), sql`${notificationDeliveries.status} <> 'SKIPPED'`));
  const [owner] = await db.select({ email: users.email, phoneE164: users.phoneE164 }).from(users).where(eq(users.id, ownerId));
  const deliverable = queued.filter(({ channel }) => {
    const provider = channel === "IN_APP" ? null : getChannelProvider(channel);
    return provider !== null && provider.isAvailable() && Boolean(owner && provider.addressFor(owner));
  });
  return ["IN_APP", ...new Set(deliverable.map((q) => q.channel as ReminderChannel))];
}

/**
 * Event layer: approves a pending shop without a person the moment nothing
 * blocks it — every mandatory seller document VERIFIED and the registration
 * fee settled — when rule sellerVerification.autoApproveShop is on. Called
 * after a document is verified and after a fee payment. Returns false, and
 * changes nothing, when the rule is off or anything is still outstanding.
 */
export async function autoApproveShopIfReady(shopId: string): Promise<boolean> {
  // docs/dealer-programme (GKS-CM-001): called after a fee payment and a document check — milestones may be reached.
  await checkCommissionMilestonesSafely(shopId);
  const approvedNow = await autoApproveShopIfReadyInner(shopId);
  if (approvedNow) await checkCommissionMilestonesSafely(shopId);
  return approvedNow;
}

async function autoApproveShopIfReadyInner(shopId: string): Promise<boolean> {
  // docs/onboarding-v2-2026-11 (Flow 2): a v2 registration pays its fee before the shop exists and signs the
  // seller agreement after; it never goes live before that agreement is accepted (shop-registration-wizard.ts).
  if (await (await import("@/server/onboarding-v2/shop-view")).v2SlaPendingForShop(shopId)) return false;
  // Flow 2: the fee paid on the registration draft is on the shop's ledger before any approval check (retried here).
  await (await import("@/server/onboarding-v2/shop-flow")).ensureV2FeeOnLedger(shopId).catch((error: unknown) => console.error("[onboarding-v2] fee ledger retry failed", shopId, error));
  // docs/dealer-programme (GKS-SH-004): instant approval on government GST/PAN verification + online payment,
  // where that flag is on. When it cannot approve, the existing rule below decides exactly as before.
  if (await approveOnGovVerification(shopId)) return true;
  // 0232 (owner, 28-Nov-2026): for a v2 / v3 registration the instant approval above IS the go-live rule and is always
  // on (rule sellerVerification.autoApproveShop does not apply): what it refused is a duplicate GSTIN / PAN of another
  // owner (the SHOP_REVIEW escalation), or the fee / GST / PAN still missing — never approved here around it.
  if (await isV2RegisteredShop(shopId)) return false;
  const rule = await getRule("sellerVerification");
  if (!rule.autoApproveShop) return false;
  const shop = await db.query.shops.findFirst({ where: eq(shops.id, shopId) });
  if (!shop || shop.status !== "PENDING_APPROVAL") return false;
  // 0229 (docs/fee-pay-later-2026-11): a fee an administrator approved to pay later does not hold the shop back.
  if (shop.feePaymentStatus !== "PAID" && !(await (await import("./fee-pay-later")).feeDeferredByApproval(shop.id))) return false;
  if ((await missingMandatoryDocuments(shop, db, { countDeferred: true })).length > 0) return false;

  let approved: Shop;
  try {
    approved = await approveShopTransaction(
      shopId,
      { classification: shop.classification ?? rule.autoApproveClassification },
      { id: null, role: null },
    );
  } catch (error) {
    // Approved by someone else meanwhile, or a blocker appeared: leave it to a person.
    if (error instanceof AppError && error.code === "CONFLICT") return false;
    throw error;
  }
  await recordAudit({
    action: AUDIT_ACTIONS.SHOP_AUTO_APPROVED,
    entityType: "shop",
    entityId: shopId,
    newValue: { classification: approved.classification },
  });
  await notify({
    userId: approved.ownerId,
    type: NOTIFICATION_TYPES.SHOP_APPROVED,
    title: "Your shop is approved",
    body: `${approved.name} is now live on GoKesari.`,
    actionUrl: "/shop",
  });
  await sendLicenceGraceNoticeIfMissing(approved);
  await emitEvent({
    type: "shop.auto_approved",
    subjectId: shopId,
    payload: { shopName: approved.name },
    idempotencyKey: `shop-auto-approved:${shopId}:${approved.approvedAt?.toISOString()}`,
  });
  return true;
}

/**
 * The instant approval (services/gov-auto-approval.ts): logs the decision with
 * its evidence; on approval sends the owner the "ready for product upload"
 * email and tells the attributed dealer. False when the flag is off for the
 * shop's district or anything is outstanding (the shop stays pending).
 */
async function approveOnGovVerification(shopId: string): Promise<boolean> {
  const shop = await db.query.shops.findFirst({ where: eq(shops.id, shopId) });
  if (!shop || shop.status !== "PENDING_APPROVAL" || shop.deletedAt) return false;
  if (!(await govAutoApprovalApplies())) return false;
  const decision = await decideGovAutoApproval(shop);
  // 0232 (v2 / v3): a weak name match or a PAN that is not the one inside the GSTIN is looked at after go-live.
  if (decision.reviewFlags?.length) {
    await (await import("./support-escalations")).recordReviewFlags(shopId, decision.reviewFlags).catch((error: unknown) => console.error("[shops] review flags not recorded", shopId, error));
  }
  if (!decision.approve) {
    await logGovDecision(shopId, "PENDING", decision.reasons, decision.evidence);
    // 0232: held only for another owner's shop with the same GSTIN / PAN — the franchisee behind the shop's referral
    // code reviews it first (support escalation SHOP_REVIEW: 7 days → operators, 10 days → admins).
    if (decision.v2 && decision.duplicateOfOtherOwner && decision.reasons.length === 1) {
      await (await import("./support-escalations"))
        .openShopReview(shop, decision.duplicateOfOtherOwner)
        .catch((error: unknown) => console.error("[shops] shop review escalation not opened", shopId, error));
    }
    return false;
  }
  const rule = await getRule("sellerVerification");
  let approved: Shop;
  try {
    approved = await approveShopTransaction(
      shopId,
      { classification: shop.classification ?? rule.autoApproveClassification },
      { id: null, role: null },
    );
  } catch (error) {
    // A shop-type document (FSSAI, licence) missing, or approved meanwhile: the admin path decides.
    if (error instanceof AppError && error.code === "CONFLICT") {
      await logGovDecision(shopId, "PENDING", [error.message], decision.evidence);
      return false;
    }
    throw error;
  }
  await logGovDecision(shopId, "APPROVED", [], decision.evidence);
  await recordAudit({
    action: AUDIT_ACTIONS.SHOP_AUTO_APPROVED,
    entityType: "shop",
    entityId: shopId,
    newValue: { classification: approved.classification, rule: "GOV_VERIFICATION", evidence: decision.evidence },
  });
  await sendReadyForProductUpload(approved);
  await emitEvent({
    type: "shop.auto_approved",
    subjectId: shopId,
    payload: { shopName: approved.name },
    idempotencyKey: `shop-auto-approved:${shopId}:${approved.approvedAt?.toISOString()}`,
  });
  return true;
}

/** docs/dual-auth-2026-11: CONFLICT (reason OWNER_NOT_DUAL_VERIFIED) while the owner lacks a verified mobile or e-mail. */
async function assertOwnerDualVerifiedForGoLive(ownerId: string): Promise<void> {
  const { dualAuthInForce, factorState } = await import("@/server/dual-auth/policy");
  if (!(await dualAuthInForce())) return;
  const [owner] = await db.select().from(users).where(eq(users.id, ownerId));
  if (!owner) return;
  const state = await factorState(owner);
  if (state.missing.length === 0) return;
  const what = state.missing.length === 2 ? "mobile number and e-mail" : state.missing[0] === "MOBILE" ? "mobile number" : "e-mail";
  throw conflict(`The shop owner has not verified their ${what} yet. The shop goes live once they do (codes are sent to them).`, {
    reason: "OWNER_NOT_DUAL_VERIFIED",
    missing: state.missing,
  });
}

/**
 * docs/dual-auth-2026-11: the owner just verified both factors — each of their shops still waiting for approval is
 * tried again by the normal automatic approval (documents, fee and every other rule still apply). Best-effort.
 */
export async function releaseShopsHeldForDualAuth(ownerId: string): Promise<number> {
  const pending = await db
    .select({ id: shops.id })
    .from(shops)
    .where(and(eq(shops.ownerId, ownerId), eq(shops.status, "PENDING_APPROVAL"), isNull(shops.deletedAt)));
  let approved = 0;
  for (const { id } of pending) {
    if (await autoApproveShopIfReady(id).catch((e) => (console.error("[dual-auth] release shop", id, e), false))) approved += 1;
  }
  return approved;
}

function approveShopTransaction(
  shopId: string,
  input: { classification: Classification },
  /** `id: null` — approved automatically (autoApproveShopIfReady). */
  actor: { id: string | null; role: UserRole | null },
  /**
   * An admin approves without the seller documents (0109), with a written reason; or an admin
   * or operator approves a shop whose owner promised them (`promise`, 29 Oct 2026).
   */
  waiveDocuments?: { reason: string } | { promise: true },
  /** Owner request 21-Nov-2026: an admin approves a food shop without its FSSAI licence (fssai-waiver.ts). */
  waiveFssai?: { reason: string },
): Promise<Shop> {
  return db.transaction(async (tx) => {
    let [shop] = await tx
      .select()
      .from(shops)
      .where(eq(shops.id, shopId))
      .for("update");
    if (!shop) throw notFound("Shop");
    // A closed shop stays closed: approval would put it back on the marketplace (TC-ONB-043).
    if (shop.deletedAt) {
      throw conflict("This shop is closed and cannot be approved.");
    }
    if (shop.status === "APPROVED") {
      throw conflict("This shop is already approved.");
    }
    // 0232 (owner, 28-Nov-2026 ~12.00 IST): a v2 / v3 registration goes live on its referral code, GST / PAN verified,
    // the terms accepted and the fee — the owner's identity and mobile / e-mail checks below do not hold it (sign-in
    // rules are unchanged; new orders still wait for the identity check after its grace period).
    const v2Registration = await isV2RegisteredShop(shop.id, tx);
    // docs/identity-verification-2026-11 (flag on): a shop goes live only once its owner's identity is verified.
    // DEFAULT – confirm with Sanjay: not a go-live hold for a v2 / v3 registration either ("only these are required").
    if (!v2Registration) await assertOwnerIdentityAllowsGoLive(shop.ownerId);
    // docs/dual-auth-2026-11 (flag dual_auth): a shop — also one registered by an admin, operator, dealer or another
    // shop owner on the owner's behalf — goes live only once its owner has verified both mobile and e-mail. It goes
    // live by itself when the owner finishes (dual-auth/verify.ts → releaseShopsHeldForDualAuth).
    if (!v2Registration) await assertOwnerDualVerifiedForGoLive(shop.ownerId);
    // Approve without FSSAI (admin only): recorded only when the shop sells food and no valid
    // licence is on file; with one on file the approval goes ahead as usual.
    if (waiveFssai && (actor.role !== "ADMIN" || !actor.id)) {
      throw forbidden("Only an admin can approve a shop without its must-have documents.");
    }
    // DF-08 (owner, 21-Nov-2026 night): FSSAI is a must-have for a wizard shop too, so the admin's waiver
    // (due in documentUpload.fssaiWaiverDays) is the only way such a shop goes live without it.
    const fssaiMissing = waiveFssai ? (await shopSellsFood(shop)) && !(await fssaiStatus(shop, tx)).onFile : false;
    // DF-09 (owner, 22-Nov-2026): the same waiver covers whatever else the admin made must-have for this kind of shop.
    const mustHaveMissing = waiveFssai ? await missingMustHaveDocuments(shop, tx) : [];
    let documentsWaiver = waiveDocuments;
    // A shop whose only unverified seller document is its FSSAI licence waits in KYC_PENDING (FSSAI
    // is a seller document there): the FSSAI waiver covers that too, as "Approve without documents"
    // would, naming FSSAI alone. Any other missing document still needs its own waiver.
    if (waiveFssai && fssaiMissing && !documentsWaiver) {
      const missing = await missingMandatoryDocuments(shop, tx, { countDeferred: true });
      if (missing.length === 1 && missing[0] === "FSSAI") {
        documentsWaiver = { reason: `Approved without the FSSAI licence: ${waiveFssai.reason.trim()}` };
      }
    }
    if (documentsWaiver) {
      const waiveDocuments = documentsWaiver;
      let reason: string;
      if ("promise" in waiveDocuments) {
        // The route already asked for SHOP_APPROVE; a person, never the automatic approval.
        if (!actor.id || (actor.role !== "ADMIN" && actor.role !== "OPERATOR")) {
          throw forbidden("Only an admin or operator can approve a shop on its owner's documents promise.");
        }
        if (!shop.documentsPromisedAt) throw conflict("This shop's owner has not promised the missing documents.");
        reason = `Owner promised the documents by ${documentsDueLabel(shop.documentsDueAt ?? shop.documentsPromisedAt)}; approved after inspection.`;
      } else {
        if (actor.role !== "ADMIN" || !actor.id) throw forbidden("Only an admin can approve a shop without its documents.");
        reason = waiveDocuments.reason;
      }
      const missing = await missingMandatoryDocuments(shop, tx);
      if (missing.length > 0) {
        await tx.insert(shopDocumentWaivers).values({
          shopId,
          missingDocTypes: missing,
          reason,
          waivedBy: actor.id,
        });
        // The waiver makes the shop KYC-complete: touch it so the trigger moves it out of
        // KYC_PENDING first (only VERIFIED may go ACTIVE).
        [shop] = await tx
          .update(shops)
          .set({ statusActorId: actor.id, updatedAt: new Date() })
          .where(eq(shops.id, shopId))
          .returning();
        await recordAudit(
          {
            actorId: actor.id,
            actorRole: actor.role,
            action: AUDIT_ACTIONS.SHOP_APPROVED_WITHOUT_DOCUMENTS,
            entityType: "shop",
            entityId: shopId,
            previousValue: { lifecycleStatus: "KYC_PENDING" },
            newValue: { waivedDocuments: missing, reason, documentsPromise: "promise" in waiveDocuments, dueAt: shop.documentsDueAt },
          },
          tx,
        );
      }
    }
    // SM-002: documents, then fee — the order of the onboarding stages.
    const blocker = await onboardingApprovalBlocker(shop, tx);
    if (blocker) throw conflict(blocker, { lifecycleStatus: shop.lifecycleStatus });
    // 0229 (docs/fee-pay-later-2026-11): an administrator approved paying the fee later — recovered from payouts.
    if (!(await (await import("./fee-pay-later")).feeDeferredByApproval(shop.id, tx))) assertRegistrationFeeSettled(shop);
    if (waiveFssai && (fssaiMissing || mustHaveMissing.length > 0)) {
      await recordFssaiWaiver(tx, shop, waiveFssai.reason, actor, new Date(), { fssai: fssaiMissing });
    }
    // An FSSAI waiver still running (this approval's or an earlier one): its due date follows instead.
    const fssaiWaived = (await activeFssaiWaiver(shop.id, tx)) !== null;
    // Onboarding v2 (owner, 27-Nov-2026): a v2 registration's licences — must-have and FSSAI included — follow
    // go-live within the documents follow-up's period; the follow-up suspends and reinstates the shop. No licence,
    // and no operator's check, holds its go-live.
    // Owner, 30-Nov-2026 (Ekta Foods: "after the payment the shop should be live and upload products; FSSAI follows our
    // document upload policy"): with the new onboarding on (flag onboarding_v2), a registration begun on the original
    // form goes live the same way — its licences, FSSAI included, follow on the owner's promise (shopDocumentFollowUp:
    // reminders on the 1st / 15th, suspension after them and not before the promised date, reinstated once given).
    const wizardLicencesLater =
      !v2Registration && (await isWizardRegisteredShop(shop.id, tx)) && (await isFeatureEnabled("onboarding_v2").catch(() => false));
    const licencesFollowGoLive = v2Registration || wizardLicencesLater;
    // DF-09: the admin's other must-have documents for this kind of shop are on file, or waived as above.
    if (!fssaiWaived && !licencesFollowGoLive) {
      const missingMust = await missingMustHaveDocuments(shop, tx);
      if (missingMust.length > 0) {
        throw conflict(
          `This shop needs its ${listJoin(missingMust)} uploaded before it can go live. An admin can still approve it with "Approve without documents".`,
          { mustHaveDocuments: missingMust },
        );
      }
    }
    // Mandatory legal documents (FSSAI / drug licence / medical registration) are submitted.
    await assertLegalDocsAllowApproval(shop, tx, { waived: fssaiWaived ? ["FSSAI"] : [] });
    // Task 3 (docs/document-upload-2026-10): a food shop needs a valid FSSAI licence on file (not a v2 registration).
    if (!licencesFollowGoLive) await assertFssaiAllowsApproval(shop, tx);

    const [updated] = await tx
      .update(shops)
      .set({
        status: "APPROVED",
        statusActorId: actor.id,
        classification: input.classification,
        approvedAt: new Date(),
        approvedBy: actor.id,
        rejectionReason: null,
        updatedAt: new Date(),
      })
      .where(eq(shops.id, shopId))
      .returning();
    // The promise the follow-up chases (wizardLicencesLater above): kept if the owner already gave one, else from today.
    if (wizardLicencesLater && !fssaiWaived && (((await shopSellsFood(shop)) && !(await fssaiStatus(shop, tx)).onFile) || (await missingMustHaveDocuments(shop, tx)).length > 0)) {
      const { promiseDays } = await getRule("shopDocumentFollowUp");
      const promisedAt = shop.documentsPromisedAt ?? new Date();
      const dueAt = shop.documentsDueAt ?? new Date(promisedAt.getTime() + promiseDays * 86_400_000);
      await tx.update(shops).set({ documentsPromisedAt: promisedAt, documentsDueAt: dueAt }).where(eq(shops.id, shopId));
      updated.documentsPromisedAt = promisedAt;
      updated.documentsDueAt = dueAt;
    }
    // docs/flows-v3/wave3.md (flag flow_f6): on a first go-live the 1-year subscription starts today, not at payment.
    await (await import("@/server/flows/f6-subscription")).anchorSubscriptionAtGoLive(tx, shop, updated.approvedAt ?? new Date());
    // 0242 (owner, 30-Nov-2026): registered with a free-trial coupon — the registration runs N days from go-live.
    await (await import("./registration-trial")).startRegistrationTrialAtGoLive(tx, shop, updated.approvedAt ?? new Date());

    // An automatic approval has nobody to record as the changer; its audit row says what was assigned.
    if (actor.id) {
      await tx.insert(shopClassificationHistory).values({
        shopId,
        previousValue: shop.classification,
        newValue: input.classification,
        changedBy: actor.id,
        reason: "Assigned at approval",
      });
    }

    await recordAudit(
      {
        actorId: actor.id,
        actorRole: actor.role,
        action: AUDIT_ACTIONS.SHOP_APPROVED,
        entityType: "shop",
        entityId: shopId,
        previousValue: { status: shop.status },
        newValue: { status: "APPROVED", classification: input.classification },
      },
      tx,
    );
    // 0232: a v2 / v3 shop held for review (duplicate GSTIN / PAN of another owner) is no longer held.
    await (await import("./support-escalations")).resolveEscalationFor("SHOP_REVIEW", shopId, "APPROVED", actor, null, tx);
    // Onboarding wizard: the owner's registration is complete once the shop is live.
    await tx
      .update(shopRegistrationDrafts)
      .set({ status: "COMPLETED", completedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(shopRegistrationDrafts.shopId, shopId), eq(shopRegistrationDrafts.status, "SUBMITTED")));
    // docs/shop-welcome-kit-2026-11: the welcome e-mail with the shop's two printable banners
    // (English + local language), queued with the approval and sent after commit; once per shop.
    await queueShopWelcomeKit(updated, tx);
    return updated;
  });
}

export async function rejectShop(
  shopId: string,
  reason: string,
  actor: { id: string; role: UserRole },
): Promise<Shop> {
  // Stored without its outer spaces (TC-FLD-121).
  const trimmed = reason.trim();
  if (!trimmed) {
    throw validationFailed("A rejection reason is required.");
  }
  // Only a registration awaiting approval can be rejected. An approved, suspended
  // or closed shop is not "a registration that wasn't approved": rejecting it
  // used to turn a suspension or a trading shop into REJECTED (TC-ONB-038, TC-FLD-121).
  const [updated] = await db
    .update(shops)
    .set({ status: "REJECTED", rejectionReason: trimmed, statusActorId: actor.id, updatedAt: new Date() })
    .where(and(eq(shops.id, shopId), eq(shops.status, "PENDING_APPROVAL"), isNull(shops.deletedAt)))
    .returning();
  if (!updated) {
    const existing = await db.query.shops.findFirst({
      where: eq(shops.id, shopId),
      columns: { status: true, deletedAt: true },
    });
    if (!existing) throw notFound("Shop");
    throw conflict(
      existing.deletedAt
        ? "This shop is closed and cannot be rejected."
        : existing.status === "REJECTED"
          ? "This shop's registration is already rejected."
          : "Only a shop awaiting approval can be rejected. Suspend an approved shop instead.",
      { status: existing.status },
    );
  }

  await recordAudit({
    actorId: actor.id,
    actorRole: actor.role,
    action: AUDIT_ACTIONS.SHOP_REJECTED,
    entityType: "shop",
    entityId: shopId,
    previousValue: { status: "PENDING_APPROVAL" },
    newValue: { status: "REJECTED", reason: trimmed },
  });
  // 0232: a shop held for review is closed with the rejection.
  await (await import("./support-escalations"))
    .resolveEscalationFor("SHOP_REVIEW", shopId, "REJECTED", actor, trimmed)
    .catch((error: unknown) => console.error("[shops] review escalation not closed (the hourly job closes it)", shopId, error));

  await notify({
    userId: updated.ownerId,
    type: NOTIFICATION_TYPES.SHOP_REJECTED,
    title: "Your shop registration wasn't approved",
    body: `${trimmed.replace(/[.\s]+$/, "")}. You can correct the details and resubmit from My Shop.`,
    actionUrl: "/shop",
  });
  return updated;
}

export async function setShopStatus(
  shopId: string,
  status: ShopStatus,
  actor: { id: string; role: UserRole },
  reason?: string,
): Promise<Shop> {
  let updated: Shop | undefined;
  try {
    [updated] = await db
      .update(shops)
      .set({ status, statusActorId: actor.id, updatedAt: new Date() })
      .where(eq(shops.id, shopId))
      .returning();
  } catch (error) {
    if (isShopActUniqueViolation(error)) throw conflict(SHOP_ACT_TAKEN_MESSAGE);
    throw error;
  }
  if (!updated) throw notFound("Shop");

  await recordAudit({
    actorId: actor.id,
    actorRole: actor.role,
    action: AUDIT_ACTIONS.SHOP_SUSPENDED,
    entityType: "shop",
    entityId: shopId,
    newValue: { status, reason },
  });
  return updated;
}

/**
 * Suspends an approved shop. Delegates to the suspension policy service
 * (open orders are judged by status, the owner is notified). Imported lazily:
 * that service uses orders.ts, which already depends on this module.
 */
export async function suspendShop(
  shopId: string,
  reason: string,
  actor: { id: string; role: UserRole },
): Promise<Shop> {
  const { suspendShopWithPolicy } = await import("./shop-suspension");
  return (await suspendShopWithPolicy(shopId, { reason }, actor)).shop;
}

/**
 * Editable subset of a shop's own details — name/contact/address, shop type,
 * opening hours ("shop time"), delivery settings. Status and classification
 * are deliberately excluded: those stay operator/admin-only (§8, §10).
 */
export interface UpdateShopInput {
  name?: string;
  ownerName?: string;
  phone?: string;
  email?: string | null;
  /** C1: the shop's customer contact number and WhatsApp number (null clears). */
  contactPhone?: string | null;
  whatsappNumber?: string | null;
  addressLine1?: string;
  addressLine2?: string | null;
  area?: string | null;
  city?: string;
  state?: string | null;
  pincode?: string;
  latitude?: string | null;
  longitude?: string | null;
  pickupLatitude?: string | null;
  pickupLongitude?: string | null;
  pickupInstructions?: string | null;
  landmark?: string | null;
  shopType?: ShopTypeKey;
  logoUrl?: string | null;
  photos?: string[];
  openingHours?: { day: number; open: string; close: string; closed?: boolean }[];
  /** Owner 08-Dec-2026: delivery time, separate from shop time; [] = deliver whenever open. */
  deliveryHours?: { day: number; open: string; close: string; closed?: boolean }[];
  deliveryAvailable?: boolean;
  /** Onboarding Phase 2 "How you deliver": sets delivery on (own staff / partners) or off (pickup only). */
  deliveryChoice?: ShopDeliveryChoice;
  deliveryFeePaise?: number;
  freeDeliveryAbovePaise?: number | null;
  /** GS-010 delivery zone, km from the shop pin (1-50). */
  serviceRadiusKm?: number;
  /** Extra PIN codes the shop delivers to, on top of its radius. */
  deliveryPincodes?: string[];
  /** Minimum order subtotal in paise (0 = none). */
  minOrderPaise?: number;
  /** TC-FLD-054: minutes the shop needs to prepare an order (5–240). */
  preparationTimeMinutes?: number;
  /** Pause new orders without leaving the marketplace. */
  ordersPaused?: boolean;
  /** GS-030: accept cash on delivery (within the platform's COD limits). */
  codEnabled?: boolean;
  description?: string | null;
}

/** Updates a shop's own editable details, e.g. opening hours (§9 shop time). */
export async function updateShop(
  shopId: string,
  input: UpdateShopInput,
  actor: { id: string; role: UserRole },
): Promise<Shop> {
  if (input.shopType && !(await isKnownShopType(input.shopType))) {
    throw validationFailed("Shop category: choose a valid shop category.");
  }
  if (input.pincode && !/^[1-9]\d{5}$/.test(input.pincode)) {
    throw validationFailed("PIN code must be 6 digits and not start with 0.");
  }
  if (input.phone && !/^[6-9]\d{9}$/.test(input.phone)) {
    throw validationFailed("Enter a valid 10-digit Indian mobile number.");
  }
  if (input.contactPhone && !/^[6-9]\d{9}$/.test(input.contactPhone)) {
    throw validationFailed("Enter a valid 10-digit Indian mobile number for the shop's contact phone.");
  }
  if (input.whatsappNumber && !/^[6-9]\d{9}$/.test(input.whatsappNumber)) {
    throw validationFailed("Enter a valid 10-digit Indian mobile number for WhatsApp.");
  }
  if (
    input.serviceRadiusKm !== undefined &&
    (!Number.isInteger(input.serviceRadiusKm) || input.serviceRadiusKm < 1 || input.serviceRadiusKm > 50)
  ) {
    throw validationFailed("Delivery radius must be a whole number of km between 1 and 50.");
  }
  if (input.deliveryPincodes) {
    if (input.deliveryPincodes.length > 50 || input.deliveryPincodes.some((p) => !/^[1-9]\d{5}$/.test(p))) {
      throw validationFailed("Delivery zones must be up to 50 six-digit PIN codes.");
    }
    input.deliveryPincodes = [...new Set(input.deliveryPincodes)];
  }
  if (input.minOrderPaise !== undefined && (!Number.isInteger(input.minOrderPaise) || input.minOrderPaise < 0)) {
    throw validationFailed("Minimum order must be a whole, non-negative amount.");
  }
  // The same bounds as the settings API (lib/shop-settings.ts; TC-FLD-051/053/054).
  for (const [value, max, message] of [
    [input.minOrderPaise, MAX_MIN_ORDER_PAISE, "Minimum order can be at most ₹1,00,000."],
    [input.deliveryFeePaise, MAX_DELIVERY_FEE_PAISE, "Delivery fee must be between ₹0 and ₹5,000."],
    [input.freeDeliveryAbovePaise, MAX_FREE_DELIVERY_ABOVE_PAISE, "Free delivery can start at most at ₹1,00,000."],
  ] as const) {
    if (value != null && (!Number.isInteger(value) || value < 0 || value > max)) throw validationFailed(message);
  }
  if (
    input.preparationTimeMinutes !== undefined &&
    (!Number.isInteger(input.preparationTimeMinutes) ||
      input.preparationTimeMinutes < MIN_PREPARATION_MINUTES ||
      input.preparationTimeMinutes > MAX_PREPARATION_MINUTES)
  ) {
    throw validationFailed(`Preparation time must be ${MIN_PREPARATION_MINUTES}–${MAX_PREPARATION_MINUTES} minutes.`);
  }

  const [current] = await db
    .select()
    .from(shops)
    .where(and(eq(shops.id, shopId), isNull(shops.deletedAt)));
  if (!current) throw notFound("Shop");

  // Only re-verify (and only touch the verification columns) when the main
  // coordinates actually moved — per the "the old location must not continue
  // to be used" rule, this is the one path that can flip locationVerified
  // back to false: a changed pin that fails/skips re-verification means the
  // shop is no longer using a confirmed location for new orders.
  const coordinatesChanged =
    input.latitude !== undefined &&
    input.longitude !== undefined &&
    (input.latitude !== current.latitude || input.longitude !== current.longitude);
  const verification = coordinatesChanged
    ? await resolveLocationVerification(
        input.latitude != null ? Number(input.latitude) : null,
        input.longitude != null ? Number(input.longitude) : null,
        "shop_location_update",
        "shop",
        shopId,
      )
    : null;

  // "How you deliver" decides whether the shop delivers at all; it wins over a separate toggle.
  if (input.deliveryChoice !== undefined) input = { ...input, deliveryAvailable: deliversFor(input.deliveryChoice) };

  const [updated] = await db
    .update(shops)
    .set({
      ...input,
      ...(verification ?? {}),
      statusActorId: actor.id,
      updatedAt: new Date(),
    })
    .where(eq(shops.id, shopId))
    .returning();
  // 0256: the type is shown as a category — swap the old type's category for the new one's.
  if (updated.shopType !== current.shopType) await ensureShopTypeCategory(db, shopId, updated.shopType, current.shopType);

  await recordAudit({
    actorId: actor.id,
    actorRole: actor.role,
    action: AUDIT_ACTIONS.SHOP_UPDATED,
    entityType: "shop",
    entityId: shopId,
    previousValue: {
      openingHours: current.openingHours,
      ...(input.deliveryHours !== undefined ? { deliveryHours: current.deliveryHours } : {}),
      shopType: current.shopType,
      serviceRadiusKm: current.serviceRadiusKm,
      deliveryPincodes: current.deliveryPincodes,
      minOrderPaise: current.minOrderPaise,
      preparationTimeMinutes: current.preparationTimeMinutes,
      ordersPaused: current.ordersPaused,
      codEnabled: current.codEnabled,
      ...(input.contactPhone !== undefined ? { contactPhone: current.contactPhone } : {}),
      ...(input.description !== undefined ? { description: current.description } : {}),
      ...(input.whatsappNumber !== undefined ? { whatsappNumber: current.whatsappNumber } : {}),
      ...(coordinatesChanged
        ? { latitude: current.latitude, longitude: current.longitude, locationVerified: current.locationVerified }
        : {}),
    },
    newValue: {
      openingHours: updated.openingHours,
      ...(input.deliveryHours !== undefined ? { deliveryHours: updated.deliveryHours } : {}),
      shopType: updated.shopType,
      serviceRadiusKm: updated.serviceRadiusKm,
      deliveryPincodes: updated.deliveryPincodes,
      minOrderPaise: updated.minOrderPaise,
      preparationTimeMinutes: updated.preparationTimeMinutes,
      ordersPaused: updated.ordersPaused,
      codEnabled: updated.codEnabled,
      ...(input.contactPhone !== undefined ? { contactPhone: updated.contactPhone } : {}),
      ...(input.description !== undefined ? { description: updated.description } : {}),
      ...(input.whatsappNumber !== undefined ? { whatsappNumber: updated.whatsappNumber } : {}),
      ...(input.deliveryChoice !== undefined
        ? { deliveryChoice: updated.deliveryChoice, deliveryAvailable: updated.deliveryAvailable, previousDeliveryChoice: current.deliveryChoice }
        : {}),
      ...(coordinatesChanged
        ? { latitude: updated.latitude, longitude: updated.longitude, locationVerified: updated.locationVerified }
        : {}),
    },
  });
  return updated;
}

/* ------------------------------------------------------ classification */

/**
 * Changes Kesari/Green (§10).
 *
 * The capability check lives in the route guard, but this function refuses a
 * SHOP_OWNER outright as defence in depth — a mis-wired route must not be able
 * to let an owner reclassify their own shop.
 */
export async function changeClassification(
  shopId: string,
  newValue: Classification,
  reason: string,
  actor: { id: string; role: UserRole },
): Promise<Shop> {
  if (actor.role !== "OPERATOR" && actor.role !== "ADMIN") {
    throw forbidden("Only an operator or administrator can change this.");
  }
  // Stored without its outer spaces (TC-FLD-121).
  const trimmedReason = reason.trim();
  if (!trimmedReason) {
    throw validationFailed("A reason is required when changing classification.");
  }

  return db.transaction(async (tx) => {
    const [shop] = await tx
      .select()
      .from(shops)
      .where(eq(shops.id, shopId))
      .for("update");
    if (!shop) throw notFound("Shop");
    if (shop.classification === newValue) {
      throw conflict(`This shop is already classified as ${newValue}.`);
    }

    const [updated] = await tx
      .update(shops)
      .set({ classification: newValue, updatedAt: new Date() })
      .where(eq(shops.id, shopId))
      .returning();

    await tx.insert(shopClassificationHistory).values({
      shopId,
      previousValue: shop.classification,
      newValue,
      changedBy: actor.id,
      reason: trimmedReason,
    });

    await recordAudit(
      {
        actorId: actor.id,
        actorRole: actor.role,
        action: AUDIT_ACTIONS.SHOP_CLASSIFICATION_CHANGED,
        entityType: "shop",
        entityId: shopId,
        previousValue: { classification: shop.classification },
        newValue: { classification: newValue, reason: trimmedReason },
      },
      tx,
    );
    return updated;
  });
}

export async function getClassificationHistory(shopId: string) {
  return db
    .select({
      id: shopClassificationHistory.id,
      previousValue: shopClassificationHistory.previousValue,
      newValue: shopClassificationHistory.newValue,
      reason: shopClassificationHistory.reason,
      createdAt: shopClassificationHistory.createdAt,
      changedByName: users.name,
      changedByEmail: users.email,
    })
    .from(shopClassificationHistory)
    .innerJoin(users, eq(shopClassificationHistory.changedBy, users.id))
    .where(eq(shopClassificationHistory.shopId, shopId))
    .orderBy(desc(shopClassificationHistory.createdAt));
}

/* ----------------------------------------------------------- retrieval */

export async function getShopById(shopId: string): Promise<Shop | undefined> {
  return db.query.shops.findFirst({
    where: and(eq(shops.id, shopId), isNull(shops.deletedAt)),
  });
}

/** An APPROVED shop's public columns — what GET /api/shops/[id] shows anyone. */
export async function getPublicShopById(shopId: string): Promise<PublicShop | undefined> {
  const [shop] = await db
    .select(publicShopColumns)
    .from(shops)
    .where(and(eq(shops.id, shopId), eq(shops.status, "APPROVED"), isNull(shops.deletedAt), registrationListed))
    .limit(1);
  return shop;
}

/**
 * C1 (rule shopContact): the phone numbers a customer may see for a shop.
 * CONTACT_OR_REGISTERED (default): the contact phone the shopkeeper entered
 * for customers, else the shop's registration mobile. SHOP_CONTACT: only the
 * entered contact phone / WhatsApp number — never the registration phone; with
 * neither entered, `usePlatformCare` asks the page to show GoKesari customer
 * care instead. REGISTERED_PHONE: the original behaviour.
 */
export async function shopCustomerContact(
  shop: Pick<Shop, "phone" | "contactPhone" | "whatsappNumber">,
): Promise<{ phone: string | null; whatsapp: string | null; usePlatformCare: boolean }> {
  const { customerVisible } = await getRule("shopContact");
  if (customerVisible === "REGISTERED_PHONE") {
    return { phone: shop.phone, whatsapp: null, usePlatformCare: false };
  }
  const phone = shop.contactPhone || (customerVisible === "CONTACT_OR_REGISTERED" ? shop.phone : null) || null;
  const whatsapp = shop.whatsappNumber || null;
  return { phone, whatsapp, usePlatformCare: !phone && !whatsapp };
}

export async function getPublicShopBySlug(
  slug: string,
): Promise<Shop | undefined> {
  return db.query.shops.findFirst({
    where: and(
      eq(shops.slug, slug),
      eq(shops.status, "APPROVED"),
      isNull(shops.deletedAt),
      registrationListed, // 0210: an expired registration hides the shop / QR page
    ),
  });
}

/** A suspended shop's name for its public page, which says so instead of "not found". */
export async function getSuspendedShopNameBySlug(slug: string): Promise<string | null> {
  const [row] = await db
    .select({ name: shops.name })
    .from(shops)
    .where(and(eq(shops.slug, slug), eq(shops.status, "SUSPENDED"), isNull(shops.deletedAt)))
    .limit(1);
  return row?.name ?? null;
}

async function listShopsForOwnerUncached(ownerId: string): Promise<Shop[]> {
  return db
    .select()
    .from(shops)
    .where(and(eq(shops.ownerId, ownerId), isNull(shops.deletedAt)))
    .orderBy(desc(shops.createdAt));
}

/**
 * Memoised for one server render: the Seller Central layout and the page under
 * it both ask for the owner's shops; API routes and actions call straight through.
 */
export const listShopsForOwner = cache(listShopsForOwnerUncached);

export interface ShopSearchFilters {
  /** docs/ux-audit-2026-11: also return shops below the visible-items threshold (admin / partner pages). */
  includeComingSoon?: boolean;
  query?: string;
  city?: string;
  area?: string;
  pincode?: string;
  shopType?: ShopTypeKey;
  classification?: Classification;
  deliveryOnly?: boolean;
  /** Internal filter: shops tagged with this shop category (not shown to customers as browsing). */
  categoryId?: string;
  /** Only these shops — e.g. the ones that deliver to the customer (serviceability.ts). */
  ids?: readonly string[];
  limit?: number;
  offset?: number;
}

/**
 * Public shop search (§15). Only APPROVED shops are ever returned, and only
 * their public columns. Staff screens that need more use searchShopsAdmin.
 */
export async function searchShops(
  filters: ShopSearchFilters = {},
): Promise<PublicShop[]> {
  if (filters.ids && filters.ids.length === 0) return [];
  const conditions = [
    eq(shops.status, "APPROVED"),
    isNull(shops.deletedAt),
    registrationListed, // 0210: expired registrations are not found
  ];
  if (filters.ids) conditions.push(inArray(shops.id, [...filters.ids]));

  if (filters.query) {
    const term = likePattern(filters.query);
    conditions.push(
      or(
        ilike(shops.name, term),
        ilike(shops.area, term),
        ilike(shops.city, term),
        // A PIN typed in the search box finds the shops at that PIN (TC-DISC-004).
        ilike(shops.pincode, term),
        ilike(shops.description, term),
        // A shop's categories also make it findable ("dairy" finds a shop tagged Dairy).
        sql`exists (select 1 from shop_category_mapping m join shop_categories c on c.id = m.category_id
          where m.shop_id = ${shops.id} and c.status = 'ACTIVE' and c.name ilike ${term})`,
        // GAP-011: a shop that sells a matching product is found too ("milk" finds the dairies
        // selling milk), on the same terms the storefront lists a product.
        sql`exists (select 1 from shop_products sp_q
          join products p_q on p_q.id = sp_q.product_id
          join product_categories pc_q on pc_q.id = p_q.category_id
          where sp_q.shop_id = ${shops.id} and sp_q.is_active and sp_q.deleted_at is null and p_q.is_active
            and (p_q.name ilike ${term} or pc_q.name ilike ${term})
            and exists (select 1 from shop_product_categories spc_q
              where spc_q.shop_id = sp_q.shop_id and spc_q.category_id = p_q.category_id))`,
      )!,
    );
  }
  if (filters.categoryId) {
    conditions.push(
      sql`exists (select 1 from shop_category_mapping m where m.shop_id = ${shops.id} and m.category_id = ${filters.categoryId})`,
    );
  }
  if (filters.city) conditions.push(ilike(shops.city, likePattern(filters.city)));
  if (filters.area) conditions.push(ilike(shops.area, likePattern(filters.area)));
  if (filters.pincode) conditions.push(eq(shops.pincode, filters.pincode));
  if (filters.classification) {
    conditions.push(eq(shops.classification, filters.classification));
  }
  if (filters.deliveryOnly) {
    conditions.push(eq(shops.deliveryAvailable, true));
  }
  if (filters.shopType) {
    conditions.push(eq(shops.shopType, filters.shopType));
  }
  // docs/ux-audit-2026-11 (A1): below the item threshold a shop is "Coming soon", not listed.
  if (!filters.includeComingSoon) {
    const ux = await uxAuditFlags();
    if (ux.shopVisibility) conditions.push(sql`${buyableItemCountSql(shops.id)} >= ${ux.minVisibleItems}`);
  }

  return db
    .select(publicShopColumns)
    .from(shops)
    .where(and(...conditions))
    .orderBy(asc(shops.name))
    .limit(Math.min(filters.limit ?? 24, 100))
    .offset(filters.offset ?? 0);
}

export interface AdminShopFilters {
  query?: string;
  status?: ShopStatus;
  /** SM-002: lifecycle status, e.g. KYC_PENDING / PAYMENT_PENDING / VERIFIED. */
  lifecycleStatus?: Shop["lifecycleStatus"];
  shopType?: ShopTypeKey;
  classification?: Classification;
  feePaymentStatus?: FeePaymentStatus;
  /** Exact registration fee, e.g. "shops where fee = ₹5,000" (§13). */
  registrationFeePaise?: number;
  registrationFeeMinPaise?: number;
  registrationFeeMaxPaise?: number;
  /** "shops where amount paid < registration fee" (§13). */
  underpaidOnly?: boolean;
  referralCode?: string;
  registeredFrom?: string;
  registeredTo?: string;
  limit?: number;
  offset?: number;
}

/**
 * Administrative shop search (§13).
 *
 * Distinct from `searchShops` on purpose: that one is the *public* storefront
 * search and must only ever return APPROVED shops. This one spans every status
 * and exposes financial columns, so it is reachable only behind
 * REPORT_VIEW_OPERATIONAL / SHOP_REGISTRATION_MANAGE.
 */
export async function searchShopsAdmin(filters: AdminShopFilters = {}): Promise<
  (Shop & { referralCode: string | null })[]
> {
  const conditions = [isNull(shops.deletedAt)];

  if (filters.query) {
    const term = `%${filters.query}%`;
    conditions.push(
      or(
        ilike(shops.name, term),
        ilike(shops.ownerName, term),
        ilike(shops.phone, term),
        ilike(shops.registrationNumber, term),
        ilike(shops.city, term),
      )!,
    );
  }
  if (filters.status) conditions.push(eq(shops.status, filters.status));
  if (filters.lifecycleStatus) conditions.push(eq(shops.lifecycleStatus, filters.lifecycleStatus));
  if (filters.shopType) conditions.push(eq(shops.shopType, filters.shopType));
  if (filters.classification) {
    conditions.push(eq(shops.classification, filters.classification));
  }
  if (filters.feePaymentStatus) {
    conditions.push(eq(shops.feePaymentStatus, filters.feePaymentStatus));
  }
  if (filters.registrationFeePaise !== undefined) {
    conditions.push(eq(shops.registrationFeePaise, filters.registrationFeePaise));
  }
  if (filters.registrationFeeMinPaise !== undefined) {
    conditions.push(
      gte(shops.registrationFeePaise, filters.registrationFeeMinPaise),
    );
  }
  if (filters.registrationFeeMaxPaise !== undefined) {
    conditions.push(
      lte(shops.registrationFeePaise, filters.registrationFeeMaxPaise),
    );
  }
  if (filters.underpaidOnly) {
    conditions.push(
      sql`${shops.amountPaidPaise} < COALESCE(${shops.registrationFeePaise}, 0)`,
    );
  }
  if (filters.registeredFrom) {
    conditions.push(gte(shops.registrationDate, filters.registeredFrom));
  }
  if (filters.registeredTo) {
    conditions.push(lte(shops.registrationDate, filters.registeredTo));
  }
  if (filters.referralCode) {
    conditions.push(ilike(referralCodes.code, filters.referralCode));
  }

  const rows = await db
    .select({ shop: shops, referralCode: referralCodes.code })
    .from(shops)
    .leftJoin(referralCodes, eq(referralCodes.id, shops.referralCodeId))
    .where(and(...conditions))
    .orderBy(desc(shops.createdAt))
    .limit(Math.min(filters.limit ?? 100, 500))
    .offset(filters.offset ?? 0);

  return rows.map((r) => ({ ...r.shop, referralCode: r.referralCode }));
}

export async function listShopsByStatus(status: ShopStatus): Promise<Shop[]> {
  return db
    .select()
    .from(shops)
    .where(and(eq(shops.status, status), isNull(shops.deletedAt)))
    .orderBy(desc(shops.createdAt));
}

/** Whether the shop is open right now, per its configured opening hours. */
export { isShopOpenNow } from "@/lib/shop-hours";

export async function countShopsByStatus(): Promise<Record<string, number>> {
  const rows = await db
    .select({ status: shops.status, count: sql<number>`count(*)::int` })
    .from(shops)
    .where(isNull(shops.deletedAt))
    .groupBy(shops.status);
  return Object.fromEntries(rows.map((r) => [r.status, r.count]));
}
