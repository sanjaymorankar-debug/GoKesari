/**
 * Owner brief 08-Nov-2026 (docs/shop-onboarding-identity-first-2026-11/BRIEF.md) — identity first:
 *
 *   IDENTITY  "Verify your business": the referral code and "Do you have a GST number?" on one
 *             screen. Yes → the GSTIN (its PAN is taken from it); No → the PAN. The owner goes
 *             on only once it is VERIFIED.
 *   EMAIL     only for an account with no email (mobile-only)
 *   OWNER     only when the record gave no owner name (a company's GSTIN, a firm's PAN)
 *   ADDRESS   "Confirm your shop address", pre-filled from the GST (or PAN) record
 *   PIN       "Mark your shop location on the map" — before payment now
 *   SHOP      shop name (pre-filled from the GST trade / legal name), type, phone, turnover
 *   FSSAI     a food shop's licence (the law)
 *   REVIEW → PAYMENT → WAITING; then LIVE ("Your onboarding is complete…" and Add Products),
 *   CATEGORY and PRODUCTS, DONE.
 *
 * "Upload later", the separate referral and Udyam screens and the map pin after payment are gone
 * (they reversed FLOW_2026-10-30.md and -b.md). Udyam and the Shop Act are added on Documents
 * after go-live. A registration left for a week starts again at IDENTITY (Flow 2).
 *
 * The history below is the earlier design, kept for the reasoning behind each step.
 *
 * Onboarding wizard, step 2 (docs/shop-onboarding-wizard-2026-10): everything
 * after the GSTIN / PAN step, on the owner's draft, in the brief's order (owner
 * decision 29 Oct 2026, "follow the brief"; BRIEF_REDESIGN.md) — opened, since
 * the owner's brief of 30 Oct 2026 (FLOW_2026-10-30.md, 0120), by
 *
 *   REFERRAL  the referral code (mandatory or optional by the admin's setting)
 *   EMAIL     the shop's email: the account's, or another one confirmed with an
 *             emailed code
 *   DOCS_READY "Do you have your documents handy?" Yes → the checks below
 *             (typed, or read from a photo on the device); No → "upload later":
 *             DETAILS → (FSSAI for a food shop) → REVIEW, and the shop
 *             goes live on payment with its payouts held until the GSTIN or PAN
 *             is verified (finance.ts)
 *
 *   UDYAM     "Do you have Udyam?" → government check (optional)
 *   FSSAI     "Do you have FSSAI?" — asked of every shop, mandatory for a food
 *             shop type → government check (expiry, premises PIN). A food shop
 *             type chosen later sends the owner back here.
 *   DETAILS   shop type, phone, turnover (the fee slab from the admin's rule
 *             table); name and address pre-filled from the GST record
 *   REVIEW    the fee and "Create my shop and pay": allowed once the GSTIN — or
 *             the PAN without one — is verified. The shop is created from the
 *             draft (registerShop, with its duplicate checks and fee snapshot)
 *             and, in the same transaction, every check is copied to
 *             seller_verifications with the vendor's reference
 *   PAYMENT   the existing registration-fee checkout (Cashfree). Not paid, or
 *             the payment failed: the shop is pending admin approval; the owner
 *             can still shop as a customer, and the shop gets no orders
 *   WAITING   paid, but something approval needs is not verified yet (FSSAI of
 *             a food shop, a shop-type licence, a likely duplicate)
 *   LOCATION, CATEGORY, PRODUCTS  after approval (the "ready for product
 *             upload" email has gone): the map pin, the shop's categories and
 *             the product list, saved on the shop through its own routes
 *   DONE
 *
 * The Shop Act is no longer a wizard step: it is uploaded on Documents after
 * go-live, and the 1st / 15th follow-up chases it.
 *
 * Same safeguards as step 1: format check before any paid call, explicit
 * consent, the draft row claimed under a lock, a verified number served from
 * the stored result, an identical check in flight joined, the per-draft hourly
 * limit, vendor calls outside every transaction, and a result written only if
 * no newer check claimed the row. Numbers are kept as ciphertext, masked form
 * and blind index; views carry the masked form only.
 */
import { isFeatureEnabledForShop } from "./feature-flags";
import { and, count, desc, eq, inArray } from "drizzle-orm";

import { GST_DECLARATION_VERSION, SELLER_VERIFICATION_CONSENT_VERSION } from "@/lib/kyc/consent";
import { parseSellerDocNumber, SELLER_DOC_TYPES, type SellerDocType } from "@/lib/kyc/doc-formats";
import { bestNameMatch } from "@/lib/kyc/name-match";
import { conflict, notFound, validationFailed } from "@/lib/errors";
import { decryptSecret, docBlindIndex, encryptSecret } from "@/lib/pan-crypto";
import { isPlaceholderEmail } from "@/lib/placeholder-email";
import type { TurnoverFeeRule } from "@/lib/registration-fee";
import { listJoin } from "@/lib/shop-document-rules";
import { isFoodBusinessShopType } from "@/lib/shop-types";
import { db, type DbClient } from "@/server/db";
import {
  shopCategoryMapping,
  shopOnboardingSteps,
  shopProducts,
  registrationLicenceEntries,
  shopRegistrationDraftChecks,
  shopRegistrationDrafts,
  shops,
  type DraftCheckDocType,
  type Shop,
  type ShopRegistrationDraft,
  type ShopRegistrationDraftCheck,
  users,
} from "@/server/db/schema";
import { recordShopAttributionSafely } from "@/server/dealers/attribution";
import { verifyDocument } from "@/server/kyc";
import { linkPhone, requestShopEmailOtp, verifyShopEmailOtp } from "@/server/otp/service";
import { AUDIT_ACTIONS, recordAudit } from "./audit";
import { assertRegistrationReferralCode, attributeRegistrationReferral } from "./referral-requests";
import { isReferralRequired } from "./referral-settings";
import { looksLikeShopCode } from "./shop-referrals";
import { latestRegistrationFeeAttempt, registrationFeeDue } from "./registration-fee-payment";
import { documentsDueLabel, promiseShopDocuments, shopDocumentGate } from "./shop-document-gate";
import { getCustomDocumentViews, type LegalDocView } from "./legal-documents";
import { applyDocumentChecks, type ShopFacts } from "./seller-verification-checks";
import {
  importRegistrationCheck,
  importRegistrationGstDeclaration,
  stateCodeForPincode,
  type RegistrationCheck,
} from "./seller-verification";
import { syncRegistrationReminder } from "./scheduled-notices";
import { getRule } from "./settings";
import {
  assertNoWaitingRegistration,
  assertOwnerExists,
  CAN_CONTINUE,
  auditActorOf,
  countCheck,
  findOpenDraft,
  IN_FLIGHT_WINDOW_MS,
  lockOpenDraft,
  message,
  str,
  toDraftView,
  type Actor,
  type DraftCheckView,
  type ShopRegistrationDraftView,
} from "./shop-registration-draft";
import { checkRegistrationDuplicate } from "./shop-duplicates";
import { assertShopType, listShopTypes, loadShopTypeRegistry } from "./shop-types";
import { loadDocumentRuleSet, requirementsFromRuleSet } from "./shop-document-rules";

import { autoApproveShopIfReady, registerShop } from "./shops";
import { v2ViewOf, WHOLESALE_SHOP_TYPE, type V2FeeQuote, type V2View } from "@/server/onboarding-v2/shop-view";
import type { PrepaidRegistrationFee } from "@/server/services/shops";
import { acceptSellerUndertaking } from "./seller-undertaking";

/* ---------------------------------------------------------------- types */

/** The shop details step. Name and address arrive pre-filled from the GST record; the owner may edit them. */

export interface DraftShopDetails {
  name: string;
  ownerName: string;
  phone: string;
  email: string | null;
  shopType: string;
  categoryIds: string[];
  annualTurnoverRupees: number | null;
  couponCode: string | null;
  referralCode: string | null;
  /** docs/dealer-programme: the dealer's employee who helped, if any. */
  employeeId: string | null;
  addressLine1: string;
  addressLine2: string | null;
  area: string | null;
  city: string;
  state: string | null;
  pincode: string;
  landmark: string | null;
}

/** The ADDRESS step's fields, kept in the draft's details until the SHOP step completes them. */
export interface DraftAddress {
  addressLine1: string;
  addressLine2: string | null;
  area: string | null;
  city: string;
  state: string | null;
  pincode: string;
  landmark: string | null;
}

/** What the draft holds before the SHOP step: the owner name and address, saved on their own steps. */
type PartialDetails = Partial<DraftShopDetails> & {
  addressConfirmed?: boolean;
  /** Owner, 25-Nov-2026: the licences screen (after the shop type) was answered. */
  licencesDone?: boolean;
  /** Owner, 21-Nov-2026: the optional documents screen was answered (Continue or Upload later). */
  documentsStepDone?: boolean;
  /** Owner, 02-Dec-2026: "Skip for now" on the add-products screen — the shop is live; products are added later. */
  productsSkipped?: boolean;
};

function partialOf(draft: ShopRegistrationDraft): PartialDetails {
  return (draft.details as PartialDetails | null) ?? {};
}

function addressOf(p: PartialDetails): DraftAddress | null {
  if (!p.addressLine1 || !p.city || !p.pincode) return null;
  return {
    addressLine1: p.addressLine1,
    addressLine2: p.addressLine2 ?? null,
    area: p.area ?? null,
    city: p.city,
    state: p.state ?? null,
    pincode: p.pincode,
    landmark: p.landmark ?? null,
  };
}

export const WIZARD_STEPS = [
  // Owner, 25-Nov-2026: the referral code on its own screen, then GST / PAN, then shop type and licences.
  "REFERRAL",
  "IDENTITY",
  "EMAIL",
  "OWNER",
  "TYPE",
  "LICENCES",
  "ADDRESS",
  "PIN",
  "SHOP",
  "REVIEW",
  // Owner, 21-Nov-2026: an optional documents screen once the shop exists, before payment.
  "DOCUMENTS",
  // docs/seller-agreements-2026-11 (flag seller_agreements_enabled): review and OTP-sign the personalised agreements before payment.
  "AGREEMENTS",
  "PAYMENT",
  "WAITING",
  "LIVE",
  // A shop registered before 08-Nov-2026 without a pin is still asked for it after go-live.
  "LOCATION",
  "CATEGORY",
  "PRODUCTS",
  "DONE",
  // docs/onboarding-v2-2026-11 (Flow 2, flow_version 'v2' only): identity (Terms, e-mail, mobile), the fee paid on
  // the draft, the licences' four options, and the seller agreement just before go-live.
  "V2_IDENTITY",
  "FEE",
  "V2_LICENCES",
  "SLA",
  // 0231 (v3 order, owner 28-Nov-2026): the seller agreement accepted at step 2, and the licences after go-live.
  "V3_AGREEMENT",
  "V3_LICENCES",
] as const;
export type WizardStep = (typeof WIZARD_STEPS)[number];

export interface WizardDocView {
  /** UDYAM / FSSAI: the owner's answer to "Do you have …?"; SHOP_ACT: always true. */
  has: boolean | null;
  check: (DraftCheckView & { validUntil: string | null }) | null;
  /** The step is settled: answered "no", or checked with a status that lets the owner go on. */
  done: boolean;
}

/** Owner, 25-Nov-2026: one licence on the licences screen. */
export interface WizardLicence {
  key: string;
  label: string;
  level: "MUST_HAVE" | "PROMISE";
  /** Checked here by number (FSSAI, Udyam, Shop Act); else uploaded once the shop exists. */
  checkable: boolean;
  check: (DraftCheckView & { validUntil: string | null }) | null;
  done: boolean;
}

export interface WizardView extends ShopRegistrationDraftView {
  /** docs/seller-agreements-2026-11: the Agreements step is on for this registration (no Seller Terms tick on Payment). */
  agreementsEnabled: boolean;
  /** The shop type chosen (the TYPE step), before the shop details are saved. */
  shopType: string | null;
  licences: WizardLicence[];
  /** The owner promised to upload the remaining documents (the licences screen). */
  documentsPromised: boolean;
  status: ShopRegistrationDraft["status"];
  details: DraftShopDetails | null;
  /** A food shop type: FSSAI is mandatory (approval waits for it to be verified). */
  foodShop: boolean;
  udyam: WizardDocView;
  fssai: WizardDocView & { required: boolean };
  shopAct: WizardDocView;
  location: { latitude: string; longitude: string; address: string | null } | null;
  /** 0120: the referral step — the code given (null: none) and whether the admin makes it mandatory. */
  referral: { answered: boolean; code: string | null; required: boolean; locked: boolean };
  /** 0120: the shop's email — the account's (the default) and the one confirmed for the shop. */
  email: { account: string | null; shop: string | null; confirmed: boolean };
  /**
   * Owner, 25-Nov-2026: what the account already holds (from sign-in or an earlier profile), so the
   * wizard pre-fills the owner name and mobile instead of asking for them again.
   */
  account: { name: string | null; mobile: string | null };
  /** Always false since 08-Nov-2026 ("upload later" is gone); kept for the screen's shape. */
  documentsLater: boolean | null;
  /** The owner's name: typed on OWNER, else from the record (a proprietor's PAN). Null: OWNER asks for it. */
  ownerName: string | null;
  /** The shop's address as confirmed on ADDRESS (pre-filled from the record before that). */
  address: DraftAddress | null;
  /** Owner decision 29 Oct 2026 ("follow the brief"): the fee is paid once the GSTIN or PAN is verified. */
  documents: WizardDocuments;
  /** Once the shop exists (SUBMITTED / COMPLETED). */
  shop: {
    id: string;
    name: string;
    registrationNumber: string | null;
    status: Shop["status"];
    feeDuePaise: number;
    feePaymentStatus: Shop["feePaymentStatus"];
    /** The owner's latest payment attempt failed or expired and the fee is still due. */
    lastPaymentFailed: boolean;
  } | null;
  /** The admin's fee-by-turnover slab table (Admin → Registration fees): the details step offers its slabs. */
  feeRule: TurnoverFeeRule;
  /** The fee covers this many months, then renews (rule shopMembership; owner 05-Nov-2026: yearly). */
  membershipMonths: number;
  /** After approval: what the owner has set up on the shop (map pin, categories, products). */
  setup: { location: boolean; categories: boolean; products: boolean; productsSkipped: boolean } | null;
  /** Where the wizard resumes. */
  /** Days a licence may follow after going live (rule shopDocumentFollowUp). */
  licenceGraceDays: number;
  /**
   * DF-09: the licences and admin-added documents each shop type needs (the admin's rules, FSSAI included;
   * Shop Act and Udyam are on the documents screen), for the shop-type screen's notice. Keyed by shop type.
   */
  documentNotices: Record<string, { label: string; level: "MUST_HAVE" | "PROMISE" }[]>;
  /**
   * DF-08 (owner, 21-Nov-2026 night): the documents screen once the shop exists and the fee is due.
   * FSSAI is a must-have for a food shop; the other mandatory documents may follow go-live on the
   * owner's promise (within promiseDays, reminded on the 1st / 15th, suspended after the date).
   */
  documentsStep: WizardDocumentsStep | null;
  /** docs/onboarding-v2-2026-11 (Flow 2): the v2 steps of a draft with flow_version 'v2'; null = the original wizard. */
  v2: V2View | null;
  nextStep: WizardStep;
}

export interface WizardDocumentsStep {
  /** A food shop whose FSSAI licence is not on file (nor with the team): upload it to go on. */
  fssaiNeeded: boolean;
  /** DF-09: every must-have document (the admin's rules) not on file nor with the team, FSSAI included (labels). */
  mustHave: string[];
  /** DF-09: documents an admin added for this kind of shop, uploaded on their own form (legal-documents.ts). */
  extraDocuments: LegalDocView[];
  /** Mandatory documents not given yet that may follow go-live on the promise (labels). */
  promiseCovers: string[];
  /** The promise was given: its due date ("19 Feb 2027"). */
  promisedBy: string | null;
  /** Days the promise gives (rule shopDocumentFollowUp.promiseDays). */
  promiseDays: number;
  /** The due date a promise given today would set. */
  promiseDueLabel: string;
  /** "Continue to payment" may go ahead now (FSSAI in place and nothing unpromised). */
  canContinue: boolean;
}

export interface WizardDocuments {
  verified: SellerDocType[];
  /** Needed for approval and not verified yet: the GSTIN (or PAN), FSSAI for a food shop. */
  missing: SellerDocType[];
  /** Kept for the screen's shape; nothing waits for the team before payment any more. */
  inReview: SellerDocType[];
  /** The 30-day promise is not used in the wizard (owner decision 29 Oct 2026, "follow the brief"). */
  promised: boolean;
  promiseDays: number;
  /** "Create my shop and pay" may go ahead: the GSTIN — or the PAN without one — was checked and not refused. */
  canSubmit: boolean;
  /** Something approval needs is not verified yet, so the shop will wait for an admin after payment. */
  needsTeamApproval: boolean;
}

/* ---------------------------------------------------------------- views */

const DOC_MESSAGES: Partial<Record<DraftCheckDocType, Record<string, string>>> = {
  UDYAM: { name_mismatch: "The name on the Udyam record doesn't match your shop or owner name. You can carry on — our team will check it." },
  FSSAI: { name_mismatch: "The name on the FSSAI record doesn't match your shop or owner name. You can carry on — our team will check it." },
  SHOP_ACT: {
    vendor_unsupported:
      "Shop Act numbers can't be checked online. You can carry on — after registration, upload your Shop Act certificate on Documents and our team will review it.",
    name_mismatch: "The name on the Shop Act record doesn't match your shop or owner name. You can carry on — our team will check it.",
  },
};

function checkView(docType: DraftCheckDocType, row: ShopRegistrationDraftCheck | undefined) {
  if (!row || !row.numberMasked) return null;
  const special = row.errorCode ? DOC_MESSAGES[docType]?.[row.errorCode] : undefined;
  return {
    numberMasked: row.numberMasked,
    status: row.status,
    errorCode: row.errorCode,
    message: row.status === "VERIFIED" || row.status === "PENDING" ? message(row.status, row.errorCode) : (special ?? message(row.status, row.errorCode)),
    validUntil: row.validUntil,
  };
}

const settled = (row: ShopRegistrationDraftCheck | undefined) => Boolean(row?.numberMasked && CAN_CONTINUE.includes(row.status));

function detailsOf(draft: ShopRegistrationDraft): DraftShopDetails | null {
  const d = draft.details as Partial<DraftShopDetails> | null;
  // Saved by the shop-details step (name and type together). Since 25-Nov-2026 the type alone is chosen
  // earlier, on its own step, so the name tells the two apart.
  return d && typeof d.shopType === "string" && typeof d.name === "string" ? (d as DraftShopDetails) : null;
}

async function isFoodShopType(shopType: string | undefined): Promise<boolean> {
  if (!shopType) return false;
  await loadShopTypeRegistry();
  return isFoodBusinessShopType(shopType);
}

async function loadChecks(draftId: string, client: DbClient = db): Promise<ShopRegistrationDraftCheck[]> {
  return client.select().from(shopRegistrationDraftChecks).where(eq(shopRegistrationDraftChecks.draftId, draftId));
}

/** The address the GST (or PAN) record gave, as the ADDRESS step's starting point. */
function prefillAddress(base: ShopRegistrationDraftView): DraftAddress | null {
  const p = base.prefill;
  if (!p.address) return null;
  return { addressLine1: p.address, addressLine2: null, area: null, city: p.city ?? "", state: p.state, pincode: p.pincode ?? "", landmark: null };
}

export async function toWizardView(draft: ShopRegistrationDraft): Promise<WizardView> {
  const base = toDraftView(draft);
  const checks = await loadChecks(draft.id);
  const row = (t: DraftCheckDocType) => checks.find((c) => c.docType === t);
  const details = detailsOf(draft);
  // Owner, 25-Nov-2026: the shop type is chosen right after GST / PAN, before the shop details.
  const shopTypeNow = details?.shopType ?? partialOf(draft).shopType ?? null;
  const foodShop = await isFoodShopType(shopTypeNow ?? undefined);

  // Not a wizard step since 08-Nov-2026: Udyam is added on Documents after go-live.
  const udyam: WizardDocView = { has: draft.hasUdyam, check: checkView("UDYAM", row("UDYAM")), done: true };
  // A food shop must give its FSSAI number (the brief: legal documents by shop type are enforced in the flow).
  // Since 08-Nov-2026 only a food shop is asked (after the shop step); any other shop never waits on it.
  const fssaiDone = !foodShop || settled(row("FSSAI"));
  const fssai = { has: draft.hasFssai, check: checkView("FSSAI", row("FSSAI")), done: fssaiDone, required: foodShop };
  const shopAct: WizardDocView = {
    has: draft.hasShopAct ?? null,
    check: checkView("SHOP_ACT", row("SHOP_ACT")),
    done: draft.hasShopAct === false || settled(row("SHOP_ACT")),
  };
  const licences = shopTypeNow ? await draftLicences(shopTypeNow, foodShop, row) : [];
  const location = draft.latitude && draft.longitude && draft.locationConfirmedAt ? { latitude: draft.latitude, longitude: draft.longitude, address: draft.locationAddress } : null;

  let shop: WizardView["shop"] = null;
  let setup: WizardView["setup"] = null;
  let documentsStep: WizardDocumentsStep | null = null;
  if (draft.shopId) {
    const [s] = await db.select().from(shops).where(eq(shops.id, draft.shopId));
    if (s) {
      const attempt = registrationFeeDue(s) > 0 ? await latestRegistrationFeeAttempt(s.id, draft.ownerId) : null;
      shop = {
        id: s.id,
        name: s.name,
        registrationNumber: s.registrationNumber,
        status: s.status,
        feeDuePaise: registrationFeeDue(s),
        feePaymentStatus: s.feePaymentStatus,
        lastPaymentFailed: attempt?.status === "FAILED" || attempt?.status === "EXPIRED",
      };
      if (s.status === "APPROVED") setup = await shopSetup(s, partialOf(draft).productsSkipped === true);
      if (s.status === "PENDING_APPROVAL" && registrationFeeDue(s) > 0) documentsStep = await documentsStepOf(s);
    }
  }

  // The code is asked on the identity screen, sent before the number; a draft with a GSTIN / PAN or
  // details is past it (a required code is checked again when the shop is created).
  const started = draft.route !== null || detailsOf(draft) !== null;
  // Owner brief 08-Nov-2026: no "upload later" — every registration verifies its GSTIN or PAN first.
  const documentsLater = false;
  const referral = {
    answered: draft.referralAnsweredAt !== null || started,
    code: draft.referralCode,
    required: await isReferralRequired("shop"),
    // Owner, 26-Nov-2026: once a referral code is entered it is fixed; only an admin can change it
    // (Admin → referral code move). A registration answered with no code may still add one.
    locked: draft.referralCode !== null,
    employeeId: str(partialOf(draft).employeeId),
  };
  // Owner, 05-Nov-2026 (D3): the shop email stays required but is one pre-filled line — the
  // account's email (already proven by the sign-in) unless the owner changes it. Only a
  // mobile-only account, with no email, gets the email screen.
  const account = await accountEmail(draft.ownerId);
  const accountDetails = await accountProfile(draft.ownerId);
  const email = {
    account,
    shop: draft.shopEmail ?? account,
    confirmed: draft.shopEmailConfirmedAt !== null || started || account !== null,
  };

  const partial = partialOf(draft);
  const ownerName = str(partial.ownerName) ?? base.prefill.ownerName;
  const savedAddress = addressOf(partial);
  const address = savedAddress ?? prefillAddress(base);
  const addressConfirmed = savedAddress !== null && (partial.addressConfirmed === true || details !== null);

  // Owner brief 08-Nov-2026: verify (GSTIN or PAN, with the referral code) → owner name if the record
  // gave none → address → map pin → shop name → FSSAI for a food shop → pay → live → products.
  const agreements =
    draft.status === "SUBMITTED" && shop?.status === "PENDING_APPROVAL" && shop.feeDuePaise > 0 && draft.shopId
      ? await (await import("@/server/legal-agreements/requirements")).getAgreementStatus(draft.shopId).catch(() => null)
      : null;
  const agreementsEnabled = await isFeatureEnabledForShop("seller_agreements_enabled", { pincode: address?.pincode ?? null });
  let nextStep: WizardStep;
  if (shop?.status === "APPROVED" && setup) {
    nextStep = !setup.location ? "LOCATION" : !setup.products ? "LIVE" : "DONE";
  } else if (draft.status === "COMPLETED") nextStep = "DONE";
  // Owner, 21-Nov-2026: once the shop exists, a screen to upload FSSAI, the Shop Act, Udyam and licences
  // (the owner's own Upload documents panel) before payment. DF-08 (the same night): FSSAI must be there for a
  // food shop, and the rest uploaded or promised — the screen comes back until that holds.
  else if (
    draft.status === "SUBMITTED" &&
    shop?.status === "PENDING_APPROVAL" &&
    shop.feeDuePaise > 0 &&
    (partialOf(draft).documentsStepDone !== true || (documentsStep !== null && !documentsStep.canContinue))
  ) {
    nextStep = "DOCUMENTS";
  }
  // docs/seller-agreements-2026-11: after shop details and licences, before the fee — the owner signs the agreements.
  else if (draft.status === "SUBMITTED" && shop?.status === "PENDING_APPROVAL" && shop.feeDuePaise > 0 && agreements?.required) {
    nextStep = "AGREEMENTS";
  }
  else if (draft.status === "SUBMITTED") nextStep = shop && shop.feeDuePaise > 0 ? "PAYMENT" : "WAITING";
  // Owner, 25-Nov-2026: sign in → referral code → GST / PAN → (email) → owner name → shop type →
  // licences → address → map pin → shop details → review → pay. A registration that already has its
  // shop details (started before this order) is not sent back to the new screens.
  else if (!referral.answered) nextStep = "REFERRAL";
  else if (!base.canContinue) nextStep = "IDENTITY";
  else if (!email.confirmed) nextStep = "EMAIL";
  else if (!ownerName) nextStep = "OWNER";
  // A registration already past its address (started before this order) is not sent back; a shop type
  // changed later asks its licences again (licencesDone false).
  else if (!details && !addressConfirmed && !partial.shopType) nextStep = "TYPE";
  else if (partial.licencesDone === false || (!details && !addressConfirmed && partial.licencesDone !== true)) nextStep = "LICENCES";
  else if (!addressConfirmed) nextStep = "ADDRESS";
  else if (!location) nextStep = "PIN";
  else if (!details) nextStep = "SHOP";
  else nextStep = "REVIEW";

  // docs/onboarding-v2-2026-11 (Flow 2): a v2 draft follows its own order; the original wizard is untouched.
  let v2: V2View | null = null;
  if (draft.flowVersion === "v2") {
    const agreementsRequired =
      draft.shopId && shop?.status === "PENDING_APPROVAL"
        ? Boolean((await (await import("@/server/legal-agreements/requirements")).getAgreementStatus(draft.shopId).catch(() => null))?.required)
        : false;
    v2 = await v2ViewOf(draft, { licences, prefillShopName: base.prefill.shopName, ownerName, agreementsEnabled, agreementsRequired });
    nextStep = v2NextStep({
      draft,
      v2,
      shop,
      setup,
      referralAnswered: referral.answered,
      canContinue: base.canContinue,
      ownerName,
      shopType: shopTypeNow,
      addressConfirmed,
      location: location !== null,
    });
  }

  // The onboarding funnel (Phase B, B3): when this registration first reached its current step.
  await recordStepReached(draft.id, nextStep);
  // Phase 2 (WP4): a registration before go-live is reminded 24 h after its last step; else cancelled.
  await syncRegistrationReminder(draft, nextStep);
  const documents = await draftDocuments(draft, checks, details);
  const feeRule = await getRule("registrationFeeByTurnover");
  const membershipMonths = (await getRule("shopMembership")).periodMonths;
  return {
    ...base,
    status: draft.status,
    details,
    foodShop,
    udyam,
    fssai,
    shopAct,
    location,
    referral,
    email,
    account: accountDetails,
    documentsLater,
    ownerName,
    address,
    documents,
    shop,
    feeRule,
    membershipMonths,
    licenceGraceDays: (await getRule("shopDocumentFollowUp")).graceDays,
    documentNotices: await documentNoticesByShopType(),
    shopType: shopTypeNow,
    licences,
    documentsPromised: draft.documentsPromisedAt !== null,
    documentsStep,
    setup,
    agreementsEnabled,
    v2,
    nextStep,
  };
}

/** Flow 2: where a v2 registration resumes (docs/onboarding-v2-2026-11, "v2 order"). */
function v2NextStep(i: {
  draft: ShopRegistrationDraft;
  v2: V2View;
  shop: WizardView["shop"];
  setup: WizardView["setup"];
  referralAnswered: boolean;
  canContinue: boolean;
  ownerName: string | null;
  shopType: string | null;
  addressConfirmed: boolean;
  location: boolean;
}): WizardStep {
  const v3 = i.v2.order === "v3";
  if (i.shop?.status === "APPROVED" && i.setup) {
    if (!i.setup.location) return "LOCATION";
    // 0231 (v3): the licences after go-live — upload now or later (the documents follow-up chases them).
    if (v3 && i.v2.postLive && !i.v2.postLive.licencesAnswered && i.v2.postLive.promisedLicences.length > 0) return "V3_LICENCES";
    return !i.setup.products ? "LIVE" : "DONE";
  }
  if (i.draft.status === "COMPLETED") return "DONE";
  // The shop row exists (created at the agreement step, PENDING): the agreement, then the team's review if needed.
  if (i.draft.status === "SUBMITTED") return i.draft.slaAcceptedAt === null ? "SLA" : "WAITING";
  // 0231 (owner, 28-Nov-2026), v3: referral → identity (the login sheet; skipped when verified) → the seller agreement
  // accepted early → GST / PAN → owner → fee → type → address → pin → the shop is created and goes live; no licences
  // before go-live.
  if (v3) {
    if (!i.referralAnswered) return "REFERRAL";
    if (!i.v2.identity.done) return "V2_IDENTITY";
    if (!i.v2.early?.accepted) return "V3_AGREEMENT";
    if (!i.canContinue) return "IDENTITY";
    if (!i.ownerName) return "OWNER";
    if (!i.v2.fee.paid && !i.draft.feeDeferredAt) return "FEE";
    if (!i.shopType) return "TYPE";
    if (!i.addressConfirmed) return "ADDRESS";
    if (!i.location) return "PIN";
    return "SLA";
  }
  if (!i.v2.identity.done) return "V2_IDENTITY";
  if (!i.referralAnswered) return "REFERRAL";
  if (!i.canContinue) return "IDENTITY";
  if (!i.ownerName) return "OWNER";
  // Pending payment: the owner resumes here and can use GoKesari as a customer meanwhile.
  // 0229 (docs/fee-pay-later-2026-11): "Pay later" asked (or approved) also passes the fee step.
  if (!i.v2.fee.paid && !i.draft.feeDeferredAt) return "FEE";
  if (!i.shopType) return "TYPE";
  if (i.v2.licences.some((l) => !l.done)) return "V2_LICENCES";
  if (!i.addressConfirmed) return "ADDRESS";
  if (!i.location) return "PIN";
  return "SLA";
}

/** Licences checked by number on the draft (the government source or the reader); the rest are uploaded once the shop exists. */
const CHECKABLE_LICENCES = new Set<DraftCheckDocType>(["FSSAI", "UDYAM", "SHOP_ACT"]);

/**
 * Owner, 25-Nov-2026: the licences screen after the shop type — what Admin → Shop document rules ask of
 * this type (not "optional"). FSSAI, Udyam and the Shop Act are checked here by number; the others are
 * uploaded on the documents screen before payment, or promised.
 */
async function draftLicences(
  shopType: string,
  foodShop: boolean,
  row: (t: DraftCheckDocType) => ShopRegistrationDraftCheck | undefined,
): Promise<WizardLicence[]> {
  const set = await loadDocumentRuleSet();
  return requirementsFromRuleSet(set, shopType, foodShop)
    .filter((r) => r.level !== "OPTIONAL")
    .map((r) => {
      const checkable = CHECKABLE_LICENCES.has(r.key as DraftCheckDocType);
      const key = r.key as DraftCheckDocType;
      return {
        key: r.key,
        label: r.label,
        level: r.level as "MUST_HAVE" | "PROMISE",
        checkable,
        check: checkable ? checkView(key, row(key)) : null,
        // A licence that needs a file is settled on the documents screen once the shop exists.
        done: checkable ? settled(row(key)) : false,
      };
    });
}

/** DF-09: the shop-type screen's licence notice for every active shop type, from the admin's rules. */
async function documentNoticesByShopType(): Promise<WizardView["documentNotices"]> {
  const [set, types] = await Promise.all([loadDocumentRuleSet(), listShopTypes()]);
  const out: WizardView["documentNotices"] = {};
  for (const type of types) {
    // Not the "Doctors" rule (H-52): shop categories are picked after payment, so it is chased from then.
    const notices = requirementsFromRuleSet(set, type.key, type.isFood)
      .filter((r) => (r.kind !== "seller" || r.key === "FSSAI") && r.level !== "OPTIONAL")
      .map((r) => ({ label: r.label, level: r.level as "MUST_HAVE" | "PROMISE" }));
    if (notices.length > 0) out[type.key] = notices;
  }
  return out;
}

/** DF-08: what the documents screen needs from the shop's own documents gate (shop-document-gate.ts). */
async function documentsStepOf(shop: Shop): Promise<WizardDocumentsStep> {
  const gate = await shopDocumentGate(shop);
  const { promiseDays } = await getRule("shopDocumentFollowUp");
  return {
    fssaiNeeded: gate.fssaiNeeded,
    mustHave: gate.mustHave,
    extraDocuments: await getCustomDocumentViews(shop),
    promiseCovers: gate.promisedAt ? [] : gate.promiseCovers,
    promisedBy: gate.dueAt ? documentsDueLabel(gate.dueAt) : null,
    promiseDays,
    promiseDueLabel: documentsDueLabel(new Date(Date.now() + promiseDays * 86_400_000)),
    canContinue: gate.canPay,
  };
}

/** Best-effort: the funnel never stops a registration. One row per (registration, step). */
async function recordStepReached(draftId: string, step: WizardStep): Promise<void> {
  try {
    await db.insert(shopOnboardingSteps).values({ draftId, step }).onConflictDoNothing();
  } catch (error) {
    console.error("[onboarding-funnel] could not record a step", draftId, step, error instanceof Error ? error.message : error);
  }
}

/** The account's own email (core database), unless it is a placeholder for a mobile-only account. */
async function accountEmail(ownerId: string): Promise<string | null> {
  const owner = await db.query.users.findFirst({ where: eq(users.id, ownerId), columns: { email: true } });
  return owner?.email && !isPlaceholderEmail(owner.email) ? owner.email : null;
}

/** The account's name and 10-digit mobile (from sign-in or the profile form), for the wizard to pre-fill. */
async function accountProfile(ownerId: string): Promise<{ name: string | null; mobile: string | null }> {
  const owner = await db.query.users.findFirst({ where: eq(users.id, ownerId), columns: { name: true, phoneE164: true } });
  const mobile = owner?.phoneE164?.startsWith("+91") ? owner.phoneE164.slice(3) : null;
  return { name: str(owner?.name ?? null), mobile };
}

/**
 * Owner, 25-Nov-2026: the shop registration also completes the owner's GoKesari account, so the
 * "Welcome" details form and the "add your mobile" popup do not ask for the same data again.
 * Only empty account fields are filled: an account name stays as it is, and a sign-in mobile is
 * never replaced (owner: a number changed on the shop form is the shop's contact only). A mobile
 * already on another account is left to the shop. Never blocks the registration.
 */
async function completeAccountFromShop(actor: Actor, ownerName: string, phone: string): Promise<void> {
  try {
    const owner = await db.query.users.findFirst({ where: eq(users.id, actor.id), columns: { name: true, phoneE164: true, profileCompletedAt: true } });
    if (!owner) return;
    if (!owner.phoneE164 && phone) {
      await linkPhone(actor.id, actor.role, { mobile: phone }).catch((error) =>
        console.warn("[registration-wizard] shop mobile not linked to the account", error instanceof Error ? error.message : error),
      );
    }
    const patch: Partial<typeof users.$inferInsert> = {};
    if (!str(owner.name ?? null) && ownerName.trim()) patch.name = ownerName.trim().slice(0, 100);
    if (!owner.profileCompletedAt) patch.profileCompletedAt = new Date();
    if (Object.keys(patch).length > 0) await db.update(users).set({ ...patch, updatedAt: new Date() }).where(eq(users.id, actor.id));
  } catch (error) {
    console.error("[registration-wizard] could not complete the account from the shop", actor.id, error instanceof Error ? error.message : error);
  }
}

/** What an approved shop has set up after registration: the map pin, categories and products. */
async function shopSetup(shop: Shop, skipped = false): Promise<NonNullable<WizardView["setup"]>> {
  const [categories] = await db
    .select({ n: count() })
    .from(shopCategoryMapping)
    .where(eq(shopCategoryMapping.shopId, shop.id));
  const [products] = await db
    .select({ n: count() })
    .from(shopProducts)
    .where(eq(shopProducts.shopId, shop.id));
  return {
    location: shop.latitude != null && shop.longitude != null,
    categories: Number(categories?.n ?? 0) > 0,
    // "Skip for now" counts as answered: the wizard ends (DONE) and stops sending the owner back here.
    products: Number(products?.n ?? 0) > 0 || skipped,
    productsSkipped: Number(products?.n ?? 0) === 0 && skipped,
  };
}

/** Statuses of a GSTIN / PAN check that let the owner pay (the identity step's own "may continue"). */
const CHECKED = new Set(["VERIFIED", "PENDING", "MANUAL_REVIEW"]);

/** The documents rule on a draft: the same mandatory list as the shop will have (shop-document-gate.ts). */
async function draftDocuments(
  draft: ShopRegistrationDraft,
  checks: ShopRegistrationDraftCheck[],
  details: DraftShopDetails | null,
): Promise<WizardDocuments> {
  // Exactly what the shop will receive (registrationChecks): a PAN whose name does not match on
  // the no-GSTIN route goes to review, and a number answered "I don't have it now" is dropped.
  const { nameMatchAutoApprove } = await getRule("sellerVerification");
  const imported = details ? registrationChecks(draft, checks, details, nameMatchAutoApprove) : [];
  const verified = SELLER_DOC_TYPES.filter((d) => imported.some((c) => c.docType === d && c.status === "VERIFIED"));
  // Owner decision 29 Oct 2026 ("follow the brief"; 0118): the GSTIN — or the PAN on the no-GSTIN
  // route — opens the payment; approval needs FSSAI too for a food shop. Same list as the shop's.
  const identity: SellerDocType = draft.route === "PAN_ONLY" ? "PAN" : "GSTIN";
  // 0120: "upload later" — only FSSAI for a food shop before go-live; the GSTIN / PAN after it.
  // "Upload later" is gone (owner brief 08-Nov-2026): a draft that chose it verifies its GSTIN / PAN like any other.
  const later = false;
  const required: SellerDocType[] = later ? [] : [identity];
  const missing = required.filter((d) => !verified.includes(d));
  const { promiseDays } = await getRule("shopDocumentFollowUp");
  return {
    verified,
    missing,
    inReview: [],
    promised: false,
    promiseDays,
    // Checked and not refused (verified, still being checked, or with the team): the owner may pay; only a
    // verified one is approved automatically — anything else waits for an admin after payment.
    canSubmit: later || imported.some((c) => c.docType === identity && CHECKED.has(c.status)),
    needsTeamApproval: missing.length > 0,
  };
}

/**
 * The owner's registration in the wizard: the OPEN draft, else the latest one
 * already turned into a shop (to show payment, waiting or done), else null.
 */
export async function getWizardDraft(actor: Pick<Actor, "id">): Promise<WizardView | null> {
  const open = await findOpenDraft(actor.id);
  if (open) return toWizardView(open);
  const [latest] = await db
    .select()
    .from(shopRegistrationDrafts)
    .where(and(eq(shopRegistrationDrafts.ownerId, actor.id), inArray(shopRegistrationDrafts.status, ["SUBMITTED", "COMPLETED"])))
    .orderBy(desc(shopRegistrationDrafts.updatedAt))
    .limit(1);
  return latest ? toWizardView(latest) : null;
}

/**
 * Back from the gateway (onboarding Phase B, G13): a shop registered through the wizard
 * continues in the wizard — waiting for approval, or the pin, categories and products —
 * instead of stopping on the fee page. Null when the shop has no wizard draft or its
 * set-up is complete.
 */
export async function wizardContinuePath(ownerId: string, shopId: string): Promise<string | null> {
  const [draft] = await db
    .select()
    .from(shopRegistrationDrafts)
    .where(and(eq(shopRegistrationDrafts.ownerId, ownerId), eq(shopRegistrationDrafts.shopId, shopId)))
    .limit(1);
  if (!draft) return null;
  const view = await toWizardView(draft);
  // Still owing the fee (the optional documents screen or the payment): the fee page is right.
  return view.nextStep === "DONE" || view.nextStep === "PAYMENT" || view.nextStep === "DOCUMENTS" ? null : "/shop/register";
}

/* --------------------------------------------------------------- guards */

/** The owner's OPEN draft past the GSTIN / PAN step (or on "upload later", 0120), locked for this transaction. */
async function lockReadyDraft(tx: DbClient, ownerId: string): Promise<ShopRegistrationDraft> {
  const [draft] = await tx
    .select()
    .from(shopRegistrationDrafts)
    .where(and(eq(shopRegistrationDrafts.ownerId, ownerId), eq(shopRegistrationDrafts.status, "OPEN")))
    .for("update");
  if (!draft) throw notFound("Registration in progress");
  if (!toDraftView(draft).canContinue) {
    throw conflict("Please finish the GSTIN or PAN step first.", { reason: "IDENTITY_STEP_OPEN" });
  }
  return draft;
}

/* ------------------------------------------- 0120: referral, email, documents */

/** Step "Referral code": checked now (a code the platform requires, or one that is not valid, is refused here). */
export async function answerDraftReferral(input: { actor: Actor; referralCode: string | null; employeeId?: string | null }): Promise<WizardView> {
  const code = await assertRegistrationReferralCode(input.referralCode);
  await assertOwnerExists(input.actor.id);
  await assertNoWaitingRegistration(input.actor.id);
  const draft = await db.transaction(async (tx) => {
    const locked = await lockOpenDraft(tx, input.actor.id);
    // Onboarding WP7 (0187): a helper's code is locked onto an assisted draft (set only while onboarding_assisted_mode_enabled is on).
    if (locked.assistedByUserId && locked.referralCode && locked.referralCode !== code) {
      throw conflict(`This registration is assisted with referral code ${locked.referralCode}; it cannot be changed.`, {
        reason: "REFERRAL_CODE_LOCKED",
        fields: { referralCode: "The helper's code is kept." },
      });
    }
    // Owner, 26-Nov-2026: the first code entered is fixed for every registration (before, only while
    // rule shopReferrals was on). Only an admin can change it, after registration.
    if (locked.referralCode && locked.referralCode !== code) {
      throw conflict(`You already entered referral code ${locked.referralCode}. It cannot be changed here; only a GoKesari admin can change it.`, {
        reason: "REFERRAL_CODE_LOCKED",
        fields: { referralCode: "The first code entered is kept." },
      });
    }
    const [updated] = await tx
      .update(shopRegistrationDrafts)
      .set({
        referralCode: code,
        referralAnsweredAt: new Date(),
        updatedAt: new Date(),
        // The optional Employee ID / name is asked on this screen; the shop step picks it up.
        ...(input.employeeId !== undefined ? { details: { ...partialOf(locked), employeeId: input.employeeId } } : {}),
      })
      .where(eq(shopRegistrationDrafts.id, locked.id))
      .returning();
    return updated;
  });
  return toWizardView(draft);
}

async function setDraftEmail(ownerId: string, email: string): Promise<WizardView> {
  const draft = await db.transaction(async (tx) => {
    const locked = await lockOpenDraft(tx, ownerId);
    if (locked.referralAnsweredAt === null && locked.route === null) {
      throw conflict("Please answer the referral code step first.", { reason: "REFERRAL_STEP_OPEN" });
    }
    const [updated] = await tx
      .update(shopRegistrationDrafts)
      .set({ shopEmail: email, shopEmailConfirmedAt: new Date(), updatedAt: new Date() })
      .where(eq(shopRegistrationDrafts.id, locked.id))
      .returning();
    return updated;
  });
  return toWizardView(draft);
}

/** Step "Shop email": "Continue with my account's email" — already proven by the sign-in. */
export async function chooseAccountEmailForShop(input: { actor: Actor }): Promise<WizardView> {
  const email = await accountEmail(input.actor.id);
  if (!email) throw validationFailed("Your account has no email yet. Enter the email for your shop.", { fields: { email: "Enter an email." } });
  return setDraftEmail(input.actor.id, email);
}

function shopEmailMessage(code: string, expiryMinutes: number) {
  return {
    subject: `${code} — confirm this email for your shop on GoKesari`,
    text:
      `You asked to use this email for your shop on GoKesari.\n\n` +
      `Your code: ${code}\n\nIt works once and expires in ${expiryMinutes} minutes. If you did not ask for this, ignore this email.\n`,
    html:
      `<p>You asked to use this email for your shop on GoKesari.</p><p>Your code:</p>` +
      `<p style="font-size:28px;letter-spacing:6px;font-weight:600">${code}</p>` +
      `<p style="color:#666;font-size:12px">It works once and expires in ${expiryMinutes} minutes. If you did not ask for this, ignore this email.</p>`,
  };
}

/** Step "Shop email", another address: a code is emailed to it (outside every transaction). */
export async function requestDraftEmailCode(input: { actor: Actor; email: string; ip?: string | null }) {
  return requestShopEmailOtp({ email: input.email, userId: input.actor.id, ip: input.ip ?? null, render: shopEmailMessage });
}

/** Step "Shop email", another address: the emailed code confirms it. */
export async function confirmDraftEmailCode(input: { actor: Actor; email: string; code: string; ip?: string | null }): Promise<WizardView> {
  const email = await verifyShopEmailOtp({ email: input.email, code: input.code, userId: input.actor.id, ip: input.ip ?? null });
  return setDraftEmail(input.actor.id, email);
}

/** Step "Do you have your documents handy?" — false: check them now; true: upload them after go-live. */
export async function answerDocumentsReady(input: { actor: Actor; later: boolean }): Promise<WizardView> {
  if (input.later) {
    throw conflict("Please verify your GSTIN or PAN to register — it fills in your shop's details.", { reason: "IDENTITY_STEP_OPEN" });
  }
  const draft = await db.transaction(async (tx) => {
    const locked = await lockOpenDraft(tx, input.actor.id);
    const [updated] = await tx
      .update(shopRegistrationDrafts)
      .set({ documentsLater: input.later, updatedAt: new Date() })
      .where(eq(shopRegistrationDrafts.id, locked.id))
      .returning();
    return updated;
  });
  return toWizardView(draft);
}

/**
 * Owner, 21-Nov-2026: the documents screen is answered with "Continue to payment". DF-08 (the same
 * night): a food shop's FSSAI licence must be on file (or with GoKesari's team) first, and any other
 * mandatory document not uploaded is promised — `promise: true` is the owner's tick, "I will upload
 * them within <promiseDays> days"; the 1st / 15th follow-up then chases them and suspends the shop
 * after that date. Whatever was uploaded stays.
 */
export async function finishDraftDocumentsStep(input: { actor: Actor; promise?: boolean }): Promise<WizardView> {
  const [pending] = await db
    .select({ shopId: shopRegistrationDrafts.shopId })
    .from(shopRegistrationDrafts)
    .where(and(eq(shopRegistrationDrafts.ownerId, input.actor.id), eq(shopRegistrationDrafts.status, "SUBMITTED")))
    .orderBy(desc(shopRegistrationDrafts.updatedAt))
    .limit(1);
  if (!pending?.shopId) throw notFound("Registration in progress");
  const [shopRow] = await db.select().from(shops).where(eq(shops.id, pending.shopId));
  if (shopRow && shopRow.status === "PENDING_APPROVAL" && registrationFeeDue(shopRow) > 0) {
    let gate = await shopDocumentGate(shopRow);
    if (gate.fssaiNeeded && gate.mustHave.length === 1) {
      throw conflict("Your shop sells food, so an FSSAI licence is required by law. Please upload your FSSAI licence to continue.", {
        reason: "FSSAI_REQUIRED",
        fields: { fssai: "Upload your FSSAI licence." },
      });
    }
    // DF-09: whatever else the admin made a must-have for this kind of shop.
    if (gate.mustHave.length > 0) {
      throw conflict(`${listJoin(gate.mustHave)} ${gate.mustHave.length > 1 ? "are" : "is"} required by law for your type of shop. Please upload ${gate.mustHave.length > 1 ? "them" : "it"} to continue.`, {
        reason: "DOCUMENTS_REQUIRED",
        missing: gate.mustHave,
      });
    }
    if (!gate.canPay && gate.canPromise) {
      if (input.promise !== true) {
        const { promiseDays } = await getRule("shopDocumentFollowUp");
        throw conflict(
          `Please upload ${gate.promiseCovers.join(", ")}, or tick that you will upload ${gate.promiseCovers.length > 1 ? "them" : "it"} within ${promiseDays} days.`,
          { reason: "DOCUMENTS_PROMISE_NEEDED", missing: gate.promiseCovers, fields: { promise: "Tick to promise the documents." } },
        );
      }
      gate = await promiseShopDocuments(shopRow.id, { id: input.actor.id, role: input.actor.role }, "SIGNUP_WIZARD");
    }
    if (!gate.canPay) {
      throw conflict("A valid PAN or GST is required to register. Please get your GSTIN or PAN verified before paying the registration fee.", {
        reason: "IDENTITY_NOT_VERIFIED",
      });
    }
  }
  const draft = await db.transaction(async (tx) => {
    const [latest] = await tx
      .select()
      .from(shopRegistrationDrafts)
      .where(and(eq(shopRegistrationDrafts.ownerId, input.actor.id), eq(shopRegistrationDrafts.status, "SUBMITTED")))
      .orderBy(desc(shopRegistrationDrafts.updatedAt))
      .limit(1)
      .for("update");
    if (!latest) throw notFound("Registration in progress");
    const [updated] = await tx
      .update(shopRegistrationDrafts)
      .set({ details: { ...((latest.details as PartialDetails | null) ?? {}), documentsStepDone: true }, updatedAt: new Date() })
      .where(eq(shopRegistrationDrafts.id, latest.id))
      .returning();
    return updated;
  });
  return toWizardView(draft);
}

/* ----------------------------------------------------------- shop details */

/** The SHOP step's input: the owner name and address come from their own steps unless given here. */
export type DraftShopInput = Omit<DraftShopDetails, "ownerName" | keyof DraftAddress> & { ownerName?: string | null } & { [K in keyof DraftAddress]?: DraftAddress[K] | null };

/** Saves part of the details on the owner's draft past the identity step, merged with what is there. */
async function mergeDraftDetails(ownerId: string, patch: PartialDetails, extra: Partial<ShopRegistrationDraft> = {}): Promise<WizardView> {
  const draft = await db.transaction(async (tx) => {
    const locked = await lockReadyDraft(tx, ownerId);
    const [updated] = await tx
      .update(shopRegistrationDrafts)
      .set({ details: { ...partialOf(locked), ...patch }, ...extra, updatedAt: new Date() })
      .where(eq(shopRegistrationDrafts.id, locked.id))
      .returning();
    return updated;
  });
  return toWizardView(draft);
}

/** Step OWNER: the record named no owner (a company's GSTIN, a firm's PAN) — the owner types it. */
export async function saveDraftOwner(input: { actor: Actor; ownerName: string }): Promise<WizardView> {
  const ownerName = input.ownerName.trim();
  if (ownerName.length < 2) throw validationFailed("Please check the highlighted fields.", { fields: { ownerName: "Enter the owner's name." } });
  return mergeDraftDetails(input.actor.id, { ownerName });
}

/** Step TYPE (owner, 25-Nov-2026): the shop type, right after GST / PAN — it decides which licences are asked. */
export async function saveDraftShopType(input: { actor: Actor; shopType: string }): Promise<WizardView> {
  const shopType = input.shopType.trim();
  await assertShopType(shopType);
  const draft = await findOpenDraft(input.actor.id);
  const old = draft ? partialOf(draft) : {};
  // docs/onboarding-v2-2026-11 (Flow 2): the fee is paid before the type. Owner, 27-Nov-2026: the fee is the original
  // turnover slab for every shop — wholesale stores pay the same and pick Wholesale store here. Only a draft that paid
  // the earlier fee by kind (fee_kind set, before that decision) keeps the type its fee fixed.
  if (draft?.flowVersion === "v2") {
    if (draft.feePaidAt === null && draft.feeDeferredAt === null) throw conflict("Please pay the registration fee first.", { reason: "STEP_OPEN", nextStep: "FEE" });
    if (draft.feeKind === "WHOLESALE" && shopType !== WHOLESALE_SHOP_TYPE) {
      throw conflict("You paid the wholesale shop fee, so your shop category is Wholesale store.", { reason: "SHOP_TYPE_FIXED_BY_FEE", fields: { shopType: "Wholesale store" } });
    }
    if (draft.feeKind === "SHOP" && shopType === WHOLESALE_SHOP_TYPE) {
      throw conflict("A wholesale store pays the wholesale fee. Please choose another shop type, or contact support to change the fee.", {
        reason: "SHOP_TYPE_FIXED_BY_FEE",
        fields: { shopType: "Choose a retail shop category." },
      });
    }
  }
  // Another type may ask for other licences: that screen is answered again.
  return mergeDraftDetails(input.actor.id, { shopType, ...(old.shopType && old.shopType !== shopType ? { licencesDone: false } : {}) });
}

/**
 * Step LICENCES (owner, 25-Nov-2026): the licences this shop type needs are checked by number (or read
 * from a photo) on their own calls; this answers the screen. `promise`: "I will upload the rest within
 * the promised days — my shop can be suspended if I don't". A must-have licence (Admin → Shop document
 * rules) that is not checked yet stops it.
 */
export async function finishDraftLicences(input: { actor: Actor; promise: boolean }): Promise<WizardView> {
  const draft = await findOpenDraft(input.actor.id);
  if (!draft) throw notFound("Registration");
  const view = await toWizardView(draft);
  // A must-have that needs a file (a drug licence …) is asked on the documents screen before payment.
  const blocked = view.licences.filter((l) => l.level === "MUST_HAVE" && l.checkable && !l.done);
  if (blocked.length > 0) {
    throw conflict(`${blocked.map((l) => l.label).join(", ")} must be checked before you go on.`, { reason: "LICENCE_REQUIRED", fields: { licences: blocked.map((l) => l.key).join(",") } });
  }
  const open = view.licences.filter((l) => l.level === "PROMISE" && !l.done);
  // Shown in the audit / admin view: which ones the owner promised.
  if (open.length > 0 && !input.promise) {
    throw validationFailed("Tick the promise to upload the remaining documents later, or check them now.", { fields: { promise: "Required to go on without them." } });
  }
  return mergeDraftDetails(input.actor.id, { licencesDone: true }, open.length > 0 ? { documentsPromisedAt: new Date() } : {});
}

/** Step ADDRESS: the shop's address, pre-filled from the record — confirmed or corrected. */
export async function saveDraftAddress(input: { actor: Actor; address: DraftAddress }): Promise<WizardView> {
  return mergeDraftDetails(input.actor.id, { ...input.address, addressConfirmed: true });
}

/** Step SHOP: shop name, type, phone and turnover — completing the details the shop is created from. */
export async function saveDraftDetails(input: { actor: Actor; details: DraftShopInput }): Promise<WizardView> {
  const { actor } = input;
  const given = input.details;
  await assertShopType(given.shopType);
  if (given.annualTurnoverRupees == null && (await getRule("registrationFeeByTurnover")).enabled) {
    throw validationFailed("Please check the highlighted fields.", {
      fields: { annualTurnover: "Enter your annual turnover — it sets the registration fee." },
    });
  }
  const open = await findOpenDraft(actor.id);
  const saved = open ? partialOf(open) : {};
  const view = open ? toDraftView(open) : null;
  const address = addressOf({ ...saved, ...(stripNulls(pickAddress(given)) as Partial<DraftAddress>) });
  const ownerName = str(given.ownerName) ?? str(saved.ownerName) ?? view?.prefill.ownerName ?? null;
  if (!address) throw conflict("Please confirm your shop address first.", { reason: "STEP_OPEN", nextStep: "ADDRESS" });
  if (!ownerName) throw conflict("Please enter the owner's name first.", { reason: "STEP_OPEN", nextStep: "OWNER" });
  // 0120: the referral code and email come from their own steps when the form leaves them out.
  const details: DraftShopDetails = {
    ...given,
    ...address,
    ownerName,
    referralCode: given.referralCode ?? open?.referralCode ?? null,
    employeeId: given.employeeId ?? str(saved.employeeId),
    email: given.email ?? open?.shopEmail ?? (await accountEmail(actor.id)),
  };
  // A referral code the platform requires (or one that is not valid) is caught here, not at payment.
  await assertRegistrationReferralCode(details.referralCode);
  // 0157 franchise (docs/franchise): a franchise code is closed for new shops once its franchise has ended.
  await (await import("@/server/franchise/codes")).assertFranchiseCodeOpen(details.referralCode);
  // The name and PIN are both known now: the same rules as registerShop(), told here and not at "Create my shop and pay".
  const duplicate = await checkRegistrationDuplicate(
    { panNumber: open?.panEncrypted ? decryptSecret(open.panEncrypted) : null, name: details.name, addressLine1: details.addressLine1, pincode: details.pincode },
    actor,
  );
  if (duplicate.status === "DUPLICATE") {
    throw conflict(duplicate.message, {
      reason: "DUPLICATE_SHOP",
      matchedOn: duplicate.matchedOn,
      shopStatus: duplicate.shopStatus,
      fields: { [duplicate.field]: duplicate.fieldMessage },
    });
  }
  const foodShop = await isFoodShopType(details.shopType);
  // A food shop type answers the FSSAI question by itself.
  // Owner, 25-Nov-2026: another shop type than the one whose licences were answered asks them again.
  const typeChanged = saved.licencesDone === true && saved.shopType !== undefined && saved.shopType !== details.shopType;
  return mergeDraftDetails(actor.id, { ...details, addressConfirmed: true, ...(typeChanged ? { licencesDone: false } : {}) }, foodShop ? { hasFssai: true } : {});
}

function pickAddress(d: DraftShopInput): Record<string, string | null | undefined> {
  const { addressLine1, addressLine2, area, city, state, pincode, landmark } = d;
  return { addressLine1, addressLine2, area, city, state, pincode, landmark };
}

function stripNulls<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== "")) as Partial<T>;
}

/* ----------------------------------------------- Udyam, FSSAI, Shop Act */

/**
 * "I don't have Udyam / FSSAI / the Shop Act now." Owner decision 29 Oct 2026: a mandatory
 * document (Shop Act, FSSAI for a food shop) may be left for later; it is then promised at
 * "Create my shop and pay", and the shop waits for GoKesari's team (a food shop is approved
 * only once its FSSAI is on file).
 */
export async function answerDraftDocument(input: { actor: Actor; docType: "UDYAM" | "FSSAI" | "SHOP_ACT"; has: boolean }): Promise<WizardView> {
  const draft = await db.transaction(async (tx) => {
    const locked = await lockReadyDraft(tx, input.actor.id);
    const answer =
      input.docType === "UDYAM" ? { hasUdyam: input.has } : input.docType === "FSSAI" ? { hasFssai: input.has } : { hasShopAct: input.has };
    const [updated] = await tx
      .update(shopRegistrationDrafts)
      .set({ ...answer, updatedAt: new Date() })
      .where(eq(shopRegistrationDrafts.id, locked.id))
      .returning();
    return updated;
  });
  return toWizardView(draft);
}

/** The draft as the document rules see a shop: names from the GST / PAN records and the details step. */
function draftFacts(draft: ShopRegistrationDraft, foodShop: boolean): ShopFacts {
  const details = detailsOf(draft);
  const pincode = details?.pincode ?? str(draft.gstRecord?.pincode);
  return {
    ownerName: details?.ownerName ?? str(draft.panRecord?.name),
    legalBusinessName: str(draft.gstRecord?.legalName),
    shopName: details?.name ?? str(draft.gstRecord?.tradeName) ?? "",
    pincode,
    stateCode: stateCodeForPincode(pincode),
    isFoodBusiness: foodShop,
  };
}

export interface SubmitDraftDocumentInput {
  actor: Actor;
  docType: DraftCheckDocType;
  number: string;
  /** Must be true: the owner agreed to the government check. */
  consentGiven: boolean;
  ipAddress?: string | null;
}

/** Checks a Udyam, FSSAI or Shop Act number with the government source and keeps the result on the draft. */
export async function submitDraftDocument(input: SubmitDraftDocumentInput): Promise<WizardView> {
  const { actor, docType } = input;
  const parsed = parseSellerDocNumber(docType, input.number);
  if (!parsed.ok) throw validationFailed("Please check the highlighted fields.", { fields: { number: parsed.error } });
  if (!input.consentGiven) throw validationFailed("Please agree to the verification consent before we check this number.");
  const doc = parsed.value;
  await assertOwnerExists(actor.id);
  const numberHash = docBlindIndex(docType, doc.normalized);
  const now = new Date();

  type Claim = { kind: "done"; draftId: string } | { kind: "call"; draftId: string; key: string };
  const claim = await db.transaction(async (tx): Promise<Claim> => {
    const draft = await lockReadyDraft(tx, actor.id);
    // Locked through the draft: the check row's only unique key is its primary key.
    await tx.insert(shopRegistrationDraftChecks).values({ draftId: draft.id, docType }).onConflictDoNothing();
    const [row] = await tx
      .select()
      .from(shopRegistrationDraftChecks)
      .where(and(eq(shopRegistrationDraftChecks.draftId, draft.id), eq(shopRegistrationDraftChecks.docType, docType)));
    const answered = docType === "UDYAM" ? { hasUdyam: true } : docType === "FSSAI" ? { hasFssai: true } : { hasShopAct: true };
    const sameNumber = row.numberHash === numberHash;
    const stillValid = !row.validUntil || row.validUntil >= now.toISOString().slice(0, 10);
    if (sameNumber && row.status === "VERIFIED" && stillValid) {
      await tx.update(shopRegistrationDrafts).set({ ...answered, updatedAt: now }).where(eq(shopRegistrationDrafts.id, draft.id));
      return { kind: "done", draftId: draft.id };
    }
    if (sameNumber && row.status === "PENDING" && row.checkedAt && now.getTime() - row.checkedAt.getTime() < IN_FLIGHT_WINDOW_MS) {
      return { kind: "done", draftId: draft.id };
    }
    const counted = await countCheck(tx, draft, now);
    await tx.update(shopRegistrationDrafts).set({ ...counted, ...answered, updatedAt: now }).where(eq(shopRegistrationDrafts.id, draft.id));
    const key = `${draft.id}:${docType.toLowerCase()}:${now.getTime()}`;
    await tx
      .update(shopRegistrationDraftChecks)
      .set({
        numberEncrypted: encryptSecret(doc.normalized),
        numberMasked: doc.masked,
        numberHash,
        status: "PENDING",
        errorCode: null,
        idempotencyKey: key,
        checkedAt: now,
        consentGivenAt: now,
        consentVersion: SELLER_VERIFICATION_CONSENT_VERSION,
        // A new number invalidates everything learned about the old one. The form as typed (a Shop Act
        // number's slashes) is kept for the shop's record — as ciphertext, like the number.
        ...(sameNumber
          ? {}
          : {
              record: { displayEncrypted: encryptSecret(input.number.trim().toUpperCase().replace(/\s+/g, " ")) },
              validUntil: null,
              verifiedAt: null,
              providerId: null,
              providerRef: null,
            }),
        updatedAt: now,
      })
      .where(and(eq(shopRegistrationDraftChecks.draftId, draft.id), eq(shopRegistrationDraftChecks.docType, docType)));
    return { kind: "call", draftId: draft.id, key };
  });

  if (claim.kind === "call") {
    const [draft] = await db.select().from(shopRegistrationDrafts).where(eq(shopRegistrationDrafts.id, claim.draftId));
    const facts = draftFacts(draft, await isFoodShopType(detailsOf(draft)?.shopType));
    const rule = await getRule("sellerVerification");
    const result = await verifyDocument(
      docType,
      doc.normalized,
      {
        nameToMatch: facts.legalBusinessName ?? facts.ownerName ?? facts.shopName,
        stateCode: facts.stateCode,
        city: detailsOf(draft)?.city ?? undefined,
      },
      claim.key,
    );
    const judged = applyDocumentChecks({ docType, vendorStatus: result.status, record: result.record, shop: facts, nameMatchAutoApprove: rule.nameMatchAutoApprove });
    const checkedAt = new Date();
    const [current] = await db
      .select({ record: shopRegistrationDraftChecks.record })
      .from(shopRegistrationDraftChecks)
      .where(and(eq(shopRegistrationDraftChecks.draftId, claim.draftId), eq(shopRegistrationDraftChecks.docType, docType)));
    await db
      .update(shopRegistrationDraftChecks)
      .set({
        status: judged.status,
        errorCode: judged.errorCode ?? result.errorCode,
        record: {
          displayEncrypted: current?.record?.displayEncrypted ?? null,
          ...(result.record
            ? {
                docStatus: result.record.docStatus,
                name: result.record.name ?? null,
                tradeName: result.record.tradeName ?? null,
                ownerName: result.record.ownerName ?? null,
                category: result.record.category ?? null,
                stateCode: result.record.stateCode ?? null,
                pincode: result.record.pincode ?? null,
              }
            : {}),
          nameScore: judged.checks.nameScore,
          pincodeMatch: judged.checks.pincodeMatch,
          matchedShopName: judged.checks.matchedShopName,
        },
        validUntil: result.validUntil,
        providerId: result.providerId,
        providerRef: result.rawRef,
        verifiedAt: judged.status === "VERIFIED" ? checkedAt : null,
        updatedAt: checkedAt,
      })
      // Only if no newer check claimed the row while the vendor was answering.
      .where(and(eq(shopRegistrationDraftChecks.draftId, claim.draftId), eq(shopRegistrationDraftChecks.docType, docType), eq(shopRegistrationDraftChecks.idempotencyKey, claim.key)));
  }

  const [final] = await db.select().from(shopRegistrationDrafts).where(eq(shopRegistrationDrafts.id, claim.draftId));
  if (claim.kind === "call") {
    const [row] = await loadChecks(final.id).then((rows) => rows.filter((r) => r.docType === docType));
    await recordAudit({
      ...auditActorOf(actor),
      action: AUDIT_ACTIONS.SHOP_REGISTRATION_DRAFT_CHECKED,
      entityType: "shop_registration_draft",
      entityId: final.id,
      ipAddress: input.ipAddress ?? null,
      newValue: { docType, number: row?.numberMasked ?? doc.masked, status: row?.status ?? "PENDING" },
    });
  }
  return toWizardView(final);
}

/* ---------------------------------------------------------------- the map */

/** Franchise brief 21-Nov-2026 §5.1: the owner confirms the shop's area (suggested from its PIN code and pin). */
export async function saveDraftArea(input: { actor: Actor; areaId: string }): Promise<WizardView> {
  const { areaById } = await import("@/server/franchise/zones");
  const area = await areaById(input.areaId);
  const draft = await db.transaction(async (tx) => {
    const locked = await lockReadyDraft(tx, input.actor.id);
    const [updated] = await tx
      .update(shopRegistrationDrafts)
      .set({ details: { ...(locked.details ?? {}), franchiseAreaId: area.id, franchiseAreaName: area.name }, updatedAt: new Date() })
      .where(eq(shopRegistrationDrafts.id, locked.id))
      .returning();
    return updated;
  });
  return toWizardView(draft);
}

export async function saveDraftLocation(input: { actor: Actor; latitude: number; longitude: number; address?: string | null }): Promise<WizardView> {
  const { latitude, longitude } = input;
  // India's bounding box: a pin anywhere else is a slip of the finger.
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || latitude < 6 || latitude > 37.5 || longitude < 68 || longitude > 97.5) {
    throw validationFailed("Please place the pin on your shop in India.", { fields: { location: "Place the pin on your shop." } });
  }
  const draft = await db.transaction(async (tx) => {
    const locked = await lockReadyDraft(tx, input.actor.id);
    const [updated] = await tx
      .update(shopRegistrationDrafts)
      .set({
        latitude: latitude.toFixed(7),
        longitude: longitude.toFixed(7),
        locationAddress: input.address?.trim().slice(0, 300) || null,
        locationConfirmedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(shopRegistrationDrafts.id, locked.id))
      .returning();
    return updated;
  });
  return toWizardView(draft);
}

/* -------------------------------------------------------- draft → shop */

/** Every check on the draft as the shop's seller verification. */
function registrationChecks(draft: ShopRegistrationDraft, checks: ShopRegistrationDraftCheck[], details: DraftShopDetails, threshold: number): RegistrationCheck[] {
  const out: RegistrationCheck[] = [];
  const gst = draft.gstRecord ?? {};
  // 0232 (owner, 28-Nov-2026 ~12.00 IST): a v2 / v3 registration goes live on a GST or PAN number the government
  // source verified. A weak name match, a name the source did not return, or a GSTIN whose linked PAN is not the one
  // inside it keeps the number VERIFIED and is recorded for review after go-live (details.reviewFlag, read by
  // gov-auto-approval.ts → shop_review_flags), never a hold. The original wizard (v1) is unchanged.
  const v2 = draft.flowVersion === "v2";
  const V2_GST_REVIEW: Record<string, string> = { gstin_pan_mismatch: "PAN_NOT_IN_GSTIN", name_not_returned: "NAME_NOT_RETURNED" };
  const gstReview = v2 && draft.gstStatus === "MANUAL_REVIEW" && draft.gstErrorCode && draft.gstProviderId ? (V2_GST_REVIEW[draft.gstErrorCode] ?? null) : null;
  if (draft.route === "GSTIN" && draft.gstinEncrypted && draft.gstinMasked && draft.gstinHash) {
    out.push({
      docType: "GSTIN",
      status: gstReview ? "VERIFIED" : draft.gstStatus,
      numberEncrypted: draft.gstinEncrypted,
      numberMasked: draft.gstinMasked,
      numberHash: draft.gstinHash,
      normalized: decryptSecret(draft.gstinEncrypted),
      verifiedName: str(gst.legalName),
      nameMatchScore: null,
      validUntil: null,
      details: {
        docStatus: gst.docStatus ?? null,
        recordName: gst.legalName ?? null,
        tradeName: gst.tradeName ?? null,
        entityType: gst.constitution ?? null,
        stateCode: gst.stateCode ?? null,
        pincode: gst.pincode ?? null,
        address: gst.address ?? null,
        panLinked: gst.panLinked ?? null,
        ...(draft.panHash ? { embeddedPanHash: draft.panHash } : {}),
        ...(gstReview ? { reviewFlag: gstReview, reviewReason: draft.gstErrorCode } : {}),
      },
      providerId: draft.gstProviderId,
      providerRef: draft.gstProviderRef,
      errorCode: gstReview ? null : draft.gstErrorCode,
      idempotencyKey: draft.gstIdempotencyKey,
      consentGivenAt: draft.consentGivenAt,
      consentVersion: draft.consentVersion,
      checkedAt: draft.gstCheckedAt,
      verifiedAt: gstReview ? (draft.gstVerifiedAt ?? draft.gstCheckedAt) : draft.gstVerifiedAt,
    });
  }
  if (draft.panEncrypted && draft.panMasked && draft.panHash) {
    const pan = draft.panRecord ?? {};
    let status = draft.panStatus;
    let errorCode = draft.panErrorCode;
    let score = draft.panNameMatchScore;
    let reviewFlag: string | null = null;
    // No GST record to compare with: the PAN holder must be the owner (or the business) named on the shop.
    if (draft.route === "PAN_ONLY" && status === "VERIFIED" && str(pan.name)) {
      score = bestNameMatch([str(pan.name)], [details.ownerName, details.name]).score;
      if (score < threshold) {
        // 0232: v2 / v3 — verified number, weak name: live, flagged for review after go-live.
        if (v2) reviewFlag = "NAME_MATCH_LOW";
        else {
          status = "MANUAL_REVIEW";
          errorCode = "name_mismatch";
        }
      }
    }
    // 0232: v2 / v3 — the source verified the PAN but its name did not match the GST names or was not returned.
    if (v2 && status === "MANUAL_REVIEW" && draft.panProviderId && (errorCode === "name_mismatch" || errorCode === "name_not_returned")) {
      reviewFlag = errorCode === "name_mismatch" ? "NAME_MATCH_LOW" : "NAME_NOT_RETURNED";
      status = "VERIFIED";
      errorCode = null;
    }
    out.push({
      docType: "PAN",
      status,
      numberEncrypted: draft.panEncrypted,
      numberMasked: draft.panMasked,
      numberHash: draft.panHash,
      normalized: decryptSecret(draft.panEncrypted),
      verifiedName: str(pan.name),
      nameMatchScore: score,
      validUntil: null,
      details: { docStatus: pan.docStatus ?? null, recordName: pan.name ?? null, holderType: pan.holderType ?? null, ...(reviewFlag ? { reviewFlag } : {}) },
      providerId: draft.panProviderId,
      providerRef: draft.panProviderRef,
      errorCode,
      idempotencyKey: draft.panIdempotencyKey,
      consentGivenAt: draft.consentGivenAt,
      consentVersion: draft.consentVersion,
      checkedAt: draft.panCheckedAt,
      verifiedAt: status === "VERIFIED" ? (draft.panVerifiedAt ?? (reviewFlag ? draft.panCheckedAt : null)) : null,
    });
  }
  for (const row of checks) {
    if (!row.numberEncrypted || !row.numberMasked || !row.numberHash || row.status === "NOT_SUBMITTED") continue;
    if (row.docType === "UDYAM" && draft.hasUdyam !== true) continue;
    if (row.docType === "FSSAI" && draft.hasFssai !== true) continue;
    if (row.docType === "SHOP_ACT" && draft.hasShopAct === false) continue;
    const record = row.record ?? {};
    out.push({
      docType: row.docType,
      status: row.status,
      numberEncrypted: row.numberEncrypted,
      numberMasked: row.numberMasked,
      numberHash: row.numberHash,
      normalized: decryptSecret(row.numberEncrypted),
      verifiedName: str(record.name) ?? str(record.tradeName) ?? str(record.ownerName),
      nameMatchScore: typeof record.nameScore === "number" ? record.nameScore : null,
      validUntil: row.validUntil,
      details: {
        docStatus: record.docStatus ?? null,
        recordName: record.name ?? null,
        tradeName: record.tradeName ?? null,
        ownerName: record.ownerName ?? null,
        category: record.category ?? null,
        stateCode: record.stateCode ?? null,
        pincode: record.pincode ?? null,
        pincodeMatch: record.pincodeMatch ?? null,
        matchedShopName: record.matchedShopName ?? null,
      },
      providerId: row.providerId,
      providerRef: row.providerRef,
      errorCode: row.errorCode,
      idempotencyKey: row.idempotencyKey,
      consentGivenAt: row.consentGivenAt,
      consentVersion: row.consentVersion,
      checkedAt: row.checkedAt,
      verifiedAt: row.verifiedAt,
    });
  }
  return out;
}

const plain = (row: ShopRegistrationDraftCheck | undefined, include = true): string | null => {
  if (!include || !row?.numberEncrypted) return null;
  const typed = str(row.record?.displayEncrypted);
  return typed ? decryptSecret(typed) : decryptSecret(row.numberEncrypted);
};

/**
 * "Create my shop and pay": the shop is created from the draft — the same
 * registration as Add my shop (duplicate checks, fee snapshot, referral code,
 * role) — and every government check is copied to seller_verifications in the
 * same transaction. Returns the wizard at its payment step. Idempotent: a
 * draft already turned into a shop is returned as it is.
 */
export async function submitDraftForPayment(input: {
  actor: Actor;
  ipAddress?: string | null;
  userAgent?: string | null;
  /** Ignored: no promise in the wizard any more. */
  promiseDocuments?: boolean;
  /** docs/seller-undertaking-2026-11: both must be true (ticked by the owner) or nothing is created. */
  acceptSellerTerms?: boolean;
  acceptUndertaking?: boolean;
}): Promise<WizardView> {
  const { actor } = input;
  const open = await findOpenDraft(actor.id);
  if (!open) {
    const current = await getWizardDraft(actor);
    if (current?.shop) return current;
    throw notFound("Registration in progress");
  }
  const view = await toWizardView(open);
  // docs/onboarding-v2-2026-11 (Flow 2): a v2 draft is turned into its shop at the agreement step (fee already paid
  // on the draft); the Seller Terms and undertaking are accepted on that step, after the shop exists.
  const v2 = open.flowVersion === "v2";
  if (v2 ? view.nextStep !== "SLA" : view.nextStep !== "REVIEW") {
    throw conflict("Please finish every step before payment.", { reason: "STEP_OPEN", nextStep: view.nextStep });
  }
  const v2Shop = v2 ? await v2ShopDetails(open, view) : null;
  const checksNow = v2 ? await loadChecks(open.id) : [];
  const v2Threshold = v2 ? (await getRule("sellerVerification")).nameMatchAutoApprove : 0;
  const v2Identity: SellerDocType = open.route === "PAN_ONLY" ? "PAN" : "GSTIN";
  const canSubmit = v2
    ? registrationChecks(open, checksNow, v2Shop!, v2Threshold).some((c) => c.docType === v2Identity && CHECKED.has(c.status))
    : view.documents.canSubmit;
  // Owner decision 29 Oct 2026 ("follow the brief"): a checked GSTIN, or PAN without one, before payment.
  if (!canSubmit) {
    throw conflict("A valid PAN or GST is required to register. Please get your GSTIN or PAN verified before paying the registration fee.", {
      reason: "IDENTITY_NOT_VERIFIED",
    });
  }
  // docs/seller-agreements-2026-11: with the Agreements step on, the Seller Terms are accepted there (OTP-signed), not ticked here.
  const termsInAgreements = view.agreementsEnabled;
  if (!v2 && ((input.acceptSellerTerms !== true && !termsInAgreements) || input.acceptUndertaking !== true)) {
    throw validationFailed("Tick both boxes to accept the Seller Terms and the seller undertaking (fresh, non-expired, compliant goods) before payment.", {
      reason: "SELLER_ACCEPTANCE_REQUIRED",
      acceptSellerTerms: input.acceptSellerTerms === true,
      acceptUndertaking: input.acceptUndertaking === true,
    });
  }
  const details = v2Shop ?? view.details!;
  const checks = await loadChecks(open.id);
  const row = (t: DraftCheckDocType) => checks.find((c) => c.docType === t);
  const referralCode = await assertRegistrationReferralCode(details.referralCode);
  // 0157 franchise: the main guard — before any shop exists or any fee is paid.
  await (await import("@/server/franchise/codes")).assertFranchiseCodeOpen(referralCode);
  const rule = await getRule("sellerVerification");
  // 0120: on "upload later" a number tried and refused before the owner switched is not carried over.
  const later = false;
  const imports = registrationChecks(open, checks, details, rule.nameMatchAutoApprove).filter((c) => !later || CHECKED.has(c.status));
  const panRecordName = str(open.panRecord?.name);
  const stamp = open.updatedAt.getTime();

  const onSaved = async (tx: DbClient, shop: Shop) => {
    const [draft] = await tx.select().from(shopRegistrationDrafts).where(eq(shopRegistrationDrafts.id, open.id)).for("update");
    // Changed in another tab after this submission read it: nothing is created.
    if (!draft || draft.status !== "OPEN" || draft.updatedAt.getTime() !== stamp) {
      throw conflict("Your registration changed while it was being submitted. Please check it and try again.", { reason: "DRAFT_CHANGED" });
    }
    // No promise and no deferral: approval reads the wizard rule (0118) — GSTIN or PAN, FSSAI for food.
    for (const check of imports) await importRegistrationCheck(tx, shop.id, check, actor, draft.id);
    if (draft.route === "PAN_ONLY" && pan) {
      await importRegistrationGstDeclaration(
        tx,
        shop.id,
        { declaredAt: draft.noGstDeclaredAt ?? new Date(), version: draft.noGstDeclarationVersion ?? GST_DECLARATION_VERSION },
        actor,
        draft.id,
      );
    }
    await tx
      .update(shopRegistrationDrafts)
      .set({
        status: "SUBMITTED",
        shopId: shop.id,
        submittedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(shopRegistrationDrafts.id, draft.id));
    // docs/seller-undertaking-2026-11: the owner ticked both boxes; recorded with the shop, in the same transaction.
    // Flow 2: accepted on the agreement step instead, once the shop exists.
    if (!v2) {
      await acceptSellerUndertaking({ userId: actor.id, shopIds: [shop.id], ip: input.ipAddress ?? null, userAgent: input.userAgent ?? null, actorRole: actor.role, client: tx, includeTerms: !termsInAgreements });
    } else {
      // Flow 2: the licence entries now belong to the shop (no foreign key; checked here).
      await tx.update(registrationLicenceEntries).set({ shopId: shop.id, updatedAt: new Date() }).where(eq(registrationLicenceEntries.draftId, draft.id));
    }
  };

  const gstin = open.route === "GSTIN" && open.gstinEncrypted && (!later || CHECKED.has(open.gstStatus)) ? decryptSecret(open.gstinEncrypted) : null;
  const pan = open.panEncrypted && (!later || CHECKED.has(open.panStatus)) ? decryptSecret(open.panEncrypted) : null;
  let shop: Awaited<ReturnType<typeof registerShop>>;
  try {
    shop = await registerShop(
      {
        name: details.name,
        ownerName: details.ownerName,
        phone: details.phone,
        email: details.email,
        addressLine1: details.addressLine1,
        addressLine2: details.addressLine2,
        area: details.area,
        city: details.city,
        state: details.state,
        pincode: details.pincode,
        landmark: details.landmark,
        latitude: open.latitude,
        longitude: open.longitude,
        shopType: details.shopType,
        // Chosen after approval (CATEGORY step) when not given here.
        categoryIds: details.categoryIds?.length ? details.categoryIds : undefined,
        annualTurnoverRupees: details.annualTurnoverRupees,
        couponCode: details.couponCode,
        // A shop's referral code (0137) gives its discount and is recorded with the shop; a dealer code is attributed after.
        referralCode: looksLikeShopCode(referralCode) ? referralCode : undefined,
        gstin,
        panNumber: pan,
        panHolderName: panRecordName ?? details.ownerName,
        udyamNumber: plain(row("UDYAM"), open.hasUdyam === true),
        shopActNumber: plain(row("SHOP_ACT"), open.hasShopAct !== false),
      },
      actor,
      { onSaved, ...(v2 ? { prepaidFee: v2PrepaidFee(open) } : {}) },
    );
  } catch (error) {
    // A second tap (another tab) while the first created the shop: the owner lock made it wait, and
    // registerShop then refuses it as "already waiting". The first one's result is the answer.
    const current = await getWizardDraft(actor);
    if (current?.shop && current.status !== "OPEN") return current;
    throw error;
  }

  await completeAccountFromShop(actor, details.ownerName, details.phone);
  // Franchise brief 21-Nov-2026 §5.1: the area confirmed at the location step (else suggested) decides the zone.
  await (await import("@/server/franchise/zones")).assignAreaAtRegistration(shop.id, { areaId: typeof open.details?.franchiseAreaId === "string" ? open.details.franchiseAreaId : null, latitude: open.latitude, longitude: open.longitude, pincode: details.pincode }, actor);
  // After the commit, as POST /api/shops does: referral code and dealer attribution never block the registration.
  if (referralCode) await attributeRegistrationReferral(shop, referralCode, actor);
  await recordShopAttributionSafely(shop.id, actor, { employeeText: details.employeeId ?? null });
  await recordAudit({
    ...auditActorOf(actor),
    action: AUDIT_ACTIONS.SHOP_REGISTRATION_DRAFT_SUBMITTED,
    entityType: "shop_registration_draft",
    entityId: open.id,
    ipAddress: input.ipAddress ?? null,
    newValue: {
      shopId: shop.id,
      route: open.route,
      documentsLater: later,
      documents: imports.map((c) => ({ docType: c.docType, number: c.numberMasked, status: c.status })),
    },
  });
  // Owner, 25-Nov-2026: the promise given on the licences screen is the shop's documents promise.
  if (open.documentsPromisedAt) {
    await promiseShopDocuments(shop.id, { id: actor.id, role: actor.role }, "SIGNUP_WIZARD").catch((error) =>
      console.error("[registration-wizard] licences promise not carried to the shop", shop.id, error instanceof Error ? error.message : error),
    );
  }
  // Flow 2: the fee paid on the draft goes on the shop's ledger; wallet, role history. Go-live waits for the agreement.
  if (v2) await (await import("@/server/onboarding-v2/shop-flow")).afterV2ShopCreated(shop, actor);
  // Nothing to pay (a full coupon): the approval runs now instead of on the payment webhook.
  else if (registrationFeeDue(shop) === 0) {
    await autoApproveShopIfReady(shop.id).catch((error) => console.error("[registration-wizard] auto-approval check failed", shop.id, error));
  }
  const [final] = await db.select().from(shopRegistrationDrafts).where(eq(shopRegistrationDrafts.id, open.id));
  return toWizardView(final);
}

/* ------------------------------------------------ Flow 2 (onboarding v2) */

/**
 * docs/onboarding-v2-2026-11 (Flow 2): the shop's details from a v2 draft — the names confirmed on the fee
 * screen (pre-filled from GST / PAN), the type chosen after the fee, the address and pin, and the account's
 * mobile (verified on the identity screen) as the shop's phone, and the turnover band of the fee screen.
 */
async function v2ShopDetails(open: ShopRegistrationDraft, view: WizardView): Promise<DraftShopDetails> {
  const partial = partialOf(open);
  const v2 = view.v2;
  const address = view.address;
  const name = v2?.names.shopName ?? view.prefill.shopName;
  const ownerName = view.ownerName;
  // Test site only (rule testSiteAuthRelax): an owner without a mobile registers the shop with no phone.
  const { testAuthRelaxed } = await import("@/server/otp/test-auth-relax");
  const phone = view.account.mobile ?? ((await testAuthRelaxed()) ? "" : null);
  const shopType = view.shopType;
  if (!address || !name || !ownerName || !shopType) {
    throw conflict("Please finish every step first.", { reason: "STEP_OPEN", nextStep: view.nextStep });
  }
  if (phone === null) throw conflict("Please add your mobile number first.", { reason: "STEP_OPEN", nextStep: "V2_IDENTITY" });
  return {
    name,
    ownerName,
    phone,
    email: open.shopEmail ?? (await accountEmail(open.ownerId)),
    shopType,
    categoryIds: [],
    // Owner, 27-Nov-2026: the turnover band chosen on the fee screen is recorded as the original wizard records it.
    annualTurnoverRupees: (partial as { v2Fee?: { turnoverRupees?: number | null } }).v2Fee?.turnoverRupees ?? null,
    couponCode: null,
    referralCode: open.referralCode,
    employeeId: str(partial.employeeId),
    ...address,
  };
}

/** The fee the owner paid on the draft, as the shop's fee snapshot (registerShop's prepaidFee). */
function v2PrepaidFee(open: ShopRegistrationDraft): PrepaidRegistrationFee {
  const quote = (partialOf(open) as { v2Fee?: Partial<V2FeeQuote> & { basePaise: number; gstPaise: number; gstRateBp: number; totalPaise: number } }).v2Fee;
  // 0229: "Pay later" — the fee is the shop's snapshot all the same, owed until it is paid (or taken from payouts).
  if (!quote || (open.feePaidAt === null && open.feeDeferredAt === null)) throw conflict("Please pay the registration fee first.", { reason: "STEP_OPEN", nextStep: "FEE" });
  return {
    basePaise: quote.basePaise,
    gstPaise: quote.gstPaise,
    gstRateBp: quote.gstRateBp,
    totalPaise: quote.totalPaise,
    // A registration-fee coupon used on the fee screen counts as a use on the shop, as in the original flow.
    // DEFAULT – confirm with Sanjay: its limits are checked when the fee is quoted (before payment), not again under
    // the coupon's lock at shop creation — two owners paying at the same moment could both take a coupon's last use.
    // 0242: a ₹0 fee step (a free-trial or 100% coupon) is settled under the coupon's lock (onboarding-v2/shop-flow.ts),
    // and a settled draft counts as a use from then on, so a free coupon's last use cannot be taken twice.
    discountPaise: quote.discountPaise ?? 0,
    referralDiscountPaise: quote.referralDiscountPaise ?? 0,
    couponId: quote.couponId ?? null,
    couponCode: quote.couponCode ?? null,
    trialDays: quote.trialDays ?? null,
  };
}

/**
 * Owner, 02-Dec-2026: after go-live, "Skip for now" on the add-products screen. The shop is already live
 * (APPROVED); the wizard finishes and the owner adds products later from My shop → Products.
 */
export async function skipProductsForNow(actor: Pick<Actor, "id">): Promise<WizardView> {
  const [draft] = await db
    .select()
    .from(shopRegistrationDrafts)
    .where(and(eq(shopRegistrationDrafts.ownerId, actor.id), inArray(shopRegistrationDrafts.status, ["SUBMITTED", "COMPLETED"])))
    .orderBy(desc(shopRegistrationDrafts.updatedAt))
    .limit(1);
  if (!draft?.shopId) throw notFound("Registration");
  const [shop] = await db.select({ status: shops.status }).from(shops).where(eq(shops.id, draft.shopId));
  if (shop?.status !== "APPROVED") throw notFound("Live shop");
  const [updated] = await db
    .update(shopRegistrationDrafts)
    .set({ details: { ...partialOf(draft), productsSkipped: true }, updatedAt: new Date() })
    .where(eq(shopRegistrationDrafts.id, draft.id))
    .returning();
  return toWizardView(updated);
}
