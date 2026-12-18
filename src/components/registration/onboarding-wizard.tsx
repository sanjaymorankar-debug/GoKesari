"use client";

import { AgreementsSigner } from "@/components/agreements/agreements-signer";
import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";

import { AreaPicker } from "@/components/franchise/area-picker";
import { MapPicker, type MapPickerResult } from "@/components/map-picker";
import { PujaCatalogueSetup } from "@/components/puja/puja-shop-manager";
import { ReferralRequestDialog } from "@/components/referral-request-dialog";
import { RegistrationFeePayButton } from "@/components/registration-fee-pay-button";
import { ShopCategoryPicker, type PickerCategory } from "@/components/shop-category-picker";
import { Alert, Badge, Button, Card, Field, inputClass } from "@/components/ui";
import { useShopTypes } from "@/components/use-shop-types";
import { tr, type Lang } from "@/lib/board/i18n";
import { documentNoticeMessage, licenceNoticeMessage, mandatoryLicenceFor } from "@/lib/shop-licences";
import { PUJA_SHOP_TYPE_KEY } from "@/lib/puja";
import { GST_DECLARATION_TEXT, SELLER_VERIFICATION_CONSENT_TEXT } from "@/lib/kyc/consent";
import { SellerUndertakingClauses } from "@/components/legal/seller-undertaking-clauses";
import { SELLER_TERMS_ACCEPT_TEXT, SELLER_UNDERTAKING_PROMISE, SELLER_UNDERTAKING_TITLE, SELLER_UNDERTAKING_VERSION } from "@/lib/legal/seller-undertaking";
import { SELLER_DOC_LABELS, type SellerDocType } from "@/lib/kyc/doc-formats";
import { formatRupeesIndian, turnoverSlab, turnoverSlabLabel, type TurnoverFeeRule } from "@/lib/registration-fee";
import { DocumentUploadPanel, type PanelItem } from "@/components/document-upload-panel";
import { LegalDocumentsPanel, type LegalDocCard } from "@/components/legal-documents-panel";
import { DocumentScan } from "./document-scan";
import { ReferralByPin } from "./referral-by-pin";
import { StarterShelf } from "./starter-shelf";
import { FeeStep, ReturnToLink, SlaStep, V2IdentityStep, V2LicencesStep, V2WaitingStep, V3AgreementStep, V3LicencesStep, type V2State } from "./onboarding-v2-steps";

/**
 * Shop onboarding wizard — owner brief 08-Nov-2026 (docs/shop-onboarding-identity-first-2026-11):
 * identity first, and what the government record says fills the rest.
 *
 *   1 Sign in  (the page's sign-in card; a signed-in customer starts at 2)
 *   2 Verify   only the referral code and the GSTIN — or "I don't have GST, use PAN". Nothing else
 *              is asked until they are verified; the owner name only when the record gave none
 *   3 Address  address, map pin, then contact number, shop name, type and turnover
 *   4 Pay      the registration fee
 *   5 Live     the completion message and Add products
 *   7 Products categories, then products
 *
 * Every answer from the server is the whole wizard (services/shop-registration-wizard.ts), so the
 * screen always shows the step the server says comes next, and a returning owner resumes where
 * they left off. Numbers are shown masked; the server never sends them back in full. The Android
 * and iOS apps show this same page.
 */

type CheckStatus = "NOT_SUBMITTED" | "PENDING" | "VERIFIED" | "FAILED" | "EXPIRED" | "MANUAL_REVIEW";
type Step =
  | "REFERRAL"
  | "IDENTITY"
  | "EMAIL"
  | "OWNER"
  | "TYPE"
  | "LICENCES"
  | "ADDRESS"
  | "PIN"
  | "SHOP"
  | "REVIEW"
  | "DOCUMENTS"
  | "AGREEMENTS"
  | "PAYMENT"
  | "WAITING"
  | "LIVE"
  | "LOCATION"
  | "CATEGORY"
  | "PRODUCTS"
  | "DONE"
  // docs/onboarding-v2-2026-11 (Flow 2, flag onboarding_v2): the v2 order's own screens.
  | "V2_IDENTITY"
  | "FEE"
  | "V2_LICENCES"
  | "SLA"
  // 0231 (v3 order): the seller agreement at step 2 and the licences after go-live.
  | "V3_AGREEMENT"
  | "V3_LICENCES";

interface CheckView {
  numberMasked: string | null;
  status: CheckStatus;
  errorCode: string | null;
  message: string | null;
  validUntil?: string | null;
}

interface DocView {
  has: boolean | null;
  check: CheckView | null;
  done: boolean;
}

interface Address {
  addressLine1: string;
  addressLine2: string | null;
  area: string | null;
  city: string;
  state: string | null;
  pincode: string;
  landmark: string | null;
}

interface Details extends Address {
  name: string;
  ownerName: string;
  phone: string;
  email: string | null;
  shopType: string;
  categoryIds: string[];
  annualTurnoverRupees: number | null;
  couponCode: string | null;
  referralCode: string | null;
  employeeId: string | null;
}

/** Owner, 25-Nov-2026: one licence the shop type needs (Admin → Shop document rules). */
interface Licence {
  key: string;
  label: string;
  level: "MUST_HAVE" | "PROMISE";
  /** Checked here by number (FSSAI, Udyam, Shop Act); the others are uploaded before payment. */
  checkable: boolean;
  check: CheckView | null;
  done: boolean;
}

export interface WizardState {
  status: "OPEN" | "SUBMITTED" | "COMPLETED" | "ABANDONED";
  route: "GSTIN" | "PAN_ONLY" | null;
  gstin: CheckView | null;
  pan: (CheckView & { holderType: string | null }) | null;
  noGstDeclared: boolean;
  prefill: {
    shopName: string | null;
    legalName: string | null;
    tradeName: string | null;
    ownerName: string | null;
    constitution: string | null;
    address: string | null;
    stateCode: string | null;
    state: string | null;
    city: string | null;
    pincode: string | null;
  };
  canContinue: boolean;
  details: Details | null;
  /** Owner, 25-Nov-2026: the shop type chosen right after GST / PAN. */
  shopType?: string | null;
  licences?: Licence[];
  documentsPromised?: boolean;
  ownerName: string | null;
  address: Address | null;
  foodShop: boolean;
  udyam: DocView;
  fssai: DocView & { required: boolean };
  shopAct: DocView;
  location: { latitude: string; longitude: string; address: string | null } | null;
  referral: { answered: boolean; code: string | null; required: boolean; locked: boolean; employeeId: string | null };
  email: { account: string | null; shop: string | null; confirmed: boolean };
  /** Owner, 25-Nov-2026: the account's name and mobile, pre-filled instead of asked again. */
  account?: { name: string | null; mobile: string | null };
  documentsLater: boolean | null;
  documents: {
    verified: string[];
    missing: string[];
    inReview: string[];
    promised: boolean;
    promiseDays: number;
    canSubmit: boolean;
    needsTeamApproval: boolean;
  };
  shop: { id: string; name: string; registrationNumber: string | null; status: string; feeDuePaise: number; lastPaymentFailed: boolean } | null;
  feeRule: TurnoverFeeRule;
  /** The fee covers this many months and then renews (rule shopMembership). */
  membershipMonths: number;
  setup: { location: boolean; categories: boolean; products: boolean; productsSkipped?: boolean } | null;
  licenceGraceDays: number;
  /** DF-09: the documents each shop type needs, from the admin's rules (shop-type screen notice). */
  documentNotices?: Record<string, { label: string; level: "MUST_HAVE" | "PROMISE" }[]>;
  /** DF-08: the documents screen (FSSAI must-have, the rest on the owner's promise). */
  documentsStep: DocumentsStepState | null;
  /** docs/seller-agreements-2026-11: the Agreements step is on (no Seller Terms tick on Payment). */
  agreementsEnabled?: boolean;
  /** docs/onboarding-v2-2026-11 (Flow 2): set for a v2 registration; null / missing = the original wizard. */
  v2?: V2State | null;
  nextStep: Step;
}

interface DocumentsStepState {
  fssaiNeeded: boolean;
  /** DF-09: every must-have document not on file (labels), FSSAI included. */
  mustHave?: string[];
  /** DF-09: documents an admin added for this kind of shop. */
  extraDocuments?: LegalDocCard[];
  promiseCovers: string[];
  promisedBy: string | null;
  promiseDays: number;
  promiseDueLabel: string;
  canContinue: boolean;
}

/**
 * The registration's steps, always shown at the top of the page (Theme 1 Tile Board) — the one
 * checklist on the screen.
 */
const TILES = [
  { n: 1, label: { en: "Sign in", hi: "साइन इन", mr: "साइन इन" }, icon: "🔐" },
  { n: 2, label: { en: "Verify", hi: "सत्यापन", mr: "पडताळणी" }, icon: "🛡️" },
  { n: 3, label: { en: "Address", hi: "पता", mr: "पत्ता" }, icon: "📍" },
  { n: 4, label: { en: "Pay", hi: "भुगतान", mr: "पेमेंट" }, icon: "💳" },
  { n: 5, label: { en: "Live", hi: "लाइव", mr: "लाइव्ह" }, icon: "🚀" },
] as const;

/** Flow 2 (onboarding v2): identity, verify, pay, licences, address, live — the fee comes before the shop type. */
const V2_TILES = [
  { n: 1, label: { en: "Sign in", hi: "साइन इन", mr: "साइन इन" }, icon: "🔐" },
  { n: 2, label: { en: "Verify", hi: "सत्यापन", mr: "पडताळणी" }, icon: "🛡️" },
  { n: 3, label: { en: "Pay", hi: "भुगतान", mr: "पेमेंट" }, icon: "💳" },
  { n: 4, label: { en: "Licences", hi: "लाइसेंस", mr: "परवाने" }, icon: "📄" },
  { n: 5, label: { en: "Address", hi: "पता", mr: "पत्ता" }, icon: "📍" },
  { n: 6, label: { en: "Live", hi: "लाइव", mr: "लाइव्ह" }, icon: "🚀" },
] as const;

/** 0231 (owner, 28-Nov-2026), v3: referral + identity + agreement, verify, pay, shop, live. */
const V3_TILES = [
  { n: 1, label: { en: "Sign in", hi: "साइन इन", mr: "साइन इन" }, icon: "🔐" },
  { n: 2, label: { en: "Agreement", hi: "अनुबंध", mr: "करार" }, icon: "✍️" },
  { n: 3, label: { en: "Verify", hi: "सत्यापन", mr: "पडताळणी" }, icon: "🛡️" },
  { n: 4, label: { en: "Pay", hi: "भुगतान", mr: "पेमेंट" }, icon: "💳" },
  { n: 5, label: { en: "Shop", hi: "दुकान", mr: "दुकान" }, icon: "📍" },
  { n: 6, label: { en: "Live", hi: "लाइव", mr: "लाइव्ह" }, icon: "🚀" },
] as const;

function v3TileOf(step: Step): number {
  switch (step) {
    case "REFERRAL":
    case "V2_IDENTITY":
      return 1;
    case "V3_AGREEMENT":
      return 2;
    case "IDENTITY":
    case "EMAIL":
    case "OWNER":
      return 3;
    case "FEE":
      return 4;
    case "TYPE":
    case "ADDRESS":
    case "PIN":
      return 5;
    case "SLA":
    case "WAITING":
    case "LIVE":
    case "LOCATION":
    case "V3_LICENCES":
      return 6;
    case "CATEGORY":
    case "PRODUCTS":
      return 7;
    default:
      return 8;
  }
}

function v2TileOf(step: Step): number {
  switch (step) {
    case "V2_IDENTITY":
      return 1;
    case "REFERRAL":
    case "IDENTITY":
    case "EMAIL":
    case "OWNER":
      return 2;
    case "FEE":
      return 3;
    case "TYPE":
    case "V2_LICENCES":
    case "LICENCES":
      return 4;
    case "ADDRESS":
    case "PIN":
      return 5;
    case "SLA":
    case "WAITING":
    case "LIVE":
    case "LOCATION":
      return 6;
    case "CATEGORY":
    case "PRODUCTS":
      return 7;
    default:
      return 8;
  }
}

/** The tile a wizard step belongs to. */
function tileOf(step: Step): number {
  switch (step) {
    case "REFERRAL":
    case "TYPE":
    case "LICENCES":
    case "IDENTITY":
    // Only a mobile-only account (no email) or an owner changing it sees the email screen.
    case "EMAIL":
    case "OWNER":
      return 2;
    case "ADDRESS":
    case "PIN":
    case "SHOP":
      return 3;
    case "REVIEW":
    case "DOCUMENTS":
    case "AGREEMENTS":
    case "PAYMENT":
      return 4;
    case "WAITING":
    case "LIVE":
    case "LOCATION":
      return 5;
    case "CATEGORY":
    case "PRODUCTS":
      return 6;
    case "DONE":
      return 7;
    case "V2_IDENTITY":
      return 1;
    case "FEE":
      return 4;
    case "V2_LICENCES":
      return 2;
    case "SLA":
      return 5;
    case "V3_AGREEMENT":
      return 1;
    case "V3_LICENCES":
      return 5;
  }
}

/** Steps the owner may open again from a tile (finished ones on the current side of the shop's creation). */
function stepForTile(n: number, state: WizardState): Step | null {
  const open = state.status === "OPEN";
  const approved = state.shop?.status === "APPROVED";
  const verified = state.canContinue && state.referral.answered;
  if (open && n === 2) return "IDENTITY";
  if (open && n === 3 && verified && state.ownerName) return "ADDRESS";
  // Owner, 25-Nov-2026: every finished step can be opened again, back and forward, until payment.
  if (open && n === 4 && state.nextStep === "REVIEW") return "REVIEW";
  if (approved && n === 5) return "LIVE";
  return null;
}

const STATUS_BADGE: Record<CheckStatus, { label: string; tone: "success" | "warning" | "danger" | "neutral" }> = {
  VERIFIED: { label: "Verified", tone: "success" },
  PENDING: { label: "Not verified yet", tone: "warning" },
  MANUAL_REVIEW: { label: "Not verified", tone: "warning" },
  FAILED: { label: "Not verified", tone: "danger" },
  EXPIRED: { label: "Expired", tone: "danger" },
  NOT_SUBMITTED: { label: "Not entered", tone: "neutral" },
};

/** "Verified from GST" / "Verified from PAN" (owner brief 08-Nov-2026), next to a field the record filled. */
function VerifiedFrom({ state }: { state: WizardState }) {
  return (
    <span className="ml-1 inline-flex items-center rounded-full bg-leaf-50 px-2 py-0.5 text-[0.6875rem] font-semibold text-leaf-700" data-testid="verified-from">
      ✓ Verified from {state.route === "PAN_ONLY" ? "PAN" : "GST"}
    </span>
  );
}

/**
 * Owner, 25-Nov-2026: what the verified GST record says about the business — legal name, trade name,
 * type and address — shown as soon as the GSTIN is verified, so the owner sees what was fetched.
 */
function VerifiedBusiness({ state }: { state: WizardState | null }) {
  if (!state || state.route !== "GSTIN" || state.gstin?.status !== "VERIFIED") return null;
  const p = state.prefill;
  if (!p.legalName && !p.tradeName) return null;
  const rows: [string, string | null][] = [
    ["Business (legal) name", p.legalName],
    ["Trade name", p.tradeName && p.tradeName !== p.legalName ? p.tradeName : null],
    ["Business type", p.constitution],
    ["Owner", p.ownerName],
    ["Registered address", p.address],
  ];
  return (
    <div className="rounded-lg border border-leaf-200 bg-leaf-50 p-3 text-sm" data-testid="verified-business">
      <p className="mb-2 font-semibold text-leaf-800">✓ From your GST record</p>
      <dl className="grid grid-cols-1 gap-x-3 gap-y-1 sm:grid-cols-[auto_1fr]">
        {rows
          .filter(([, value]) => value)
          .map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-ink-500">{label}</dt>
              <dd className="font-medium text-ink-900" data-testid={`verified-business-${label.split(" ")[0].toLowerCase()}`}>
                {value}
              </dd>
            </div>
          ))}
      </dl>
    </div>
  );
}

const GSTIN_PATTERN =/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const PAN_PATTERN = /^[A-Z]{5}\d{4}[A-Z]$/;

/**
 * Owner, 25-Nov-2026: on the staff page (Admin → Unfinished registrations) the wizard works on the
 * owner's draft: every call to the wizard's routes names it in this header. Null on the owner's page.
 */
const STAFF_PAGE = /^\/admin\/shop-registrations\/unfinished\/([0-9a-f-]{36})\/?$/i;

/** The draft staff are continuing, read from the staff page's address; null on the owner's page. */
function staffDraftOnPage(): string | null {
  if (typeof window === "undefined") return null;
  return STAFF_PAGE.exec(window.location.pathname)?.[1] ?? null;
}

function wizardFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const draftId = staffDraftOnPage();
  if (!draftId || !path.startsWith("/api/shops/registration-draft")) return fetch(path, init);
  const headers = new Headers(init.headers);
  headers.set("x-gk-registration-draft", draftId);
  return fetch(path, { ...init, headers });
}

/**
 * Sends one step. The wizard's own routes answer with the whole wizard; a shop route (map pin,
 * categories — saved on the approved shop) answers with something else, so the wizard is read again.
 */
async function post(
  path: string,
  body?: unknown,
  method: "POST" | "PUT" | "PATCH" = "POST",
): Promise<{ ok: true; data: WizardState } | { ok: false; error: string; fields?: Record<string, string> }> {
  const response = await wizardFetch(path, {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).catch(() => null);
  if (!response) return { ok: false, error: "Could not reach the server. Check your connection and try again." };
  const payload = await response.json().catch(() => null);
  if (response.ok && payload && !path.startsWith("/api/shops/registration-draft")) {
    const again = await wizardFetch("/api/shops/registration-draft").catch(() => null);
    const next = again?.ok ? await again.json().catch(() => null) : null;
    if (next) return { ok: true, data: next as WizardState };
    return { ok: false, error: "Saved. Reload the page to see the next step." };
  }
  if (response.ok && payload) return { ok: true, data: payload as WizardState };
  return {
    ok: false,
    error: payload?.error?.message ?? "Something went wrong. Please try again.",
    fields: payload?.error?.details?.fields,
  };
}

function StatusLine({ check }: { check: CheckView | null }) {
  if (!check) return null;
  const badge = STATUS_BADGE[check.status];
  const tone = check.status === "VERIFIED" ? "success" : check.status === "FAILED" || check.status === "EXPIRED" ? "danger" : "warning";
  return (
    <div className="space-y-2">
      <p className="flex flex-wrap items-center gap-2 text-sm text-ink-700">
        <span className="font-mono">{check.numberMasked}</span>
        <Badge tone={badge.tone}>{badge.label}</Badge>
        {check.validUntil ? <span className="text-xs text-ink-500">valid until {check.validUntil}</span> : null}
      </p>
      {check.message ? <Alert tone={tone}>{check.message}</Alert> : null}
    </div>
  );
}

function Consent({ checked, onChange, text = SELLER_VERIFICATION_CONSENT_TEXT, short }: { checked: boolean; onChange: (v: boolean) => void; text?: string; short?: string }) {
  // The verify screen fits a phone (owner brief 08-Nov-2026): one line, the full text a tap away.
  if (short) {
    return (
      <div className="text-sm text-ink-700">
        <label className="flex items-start gap-3">
          <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0" checked={checked} onChange={(e) => onChange(e.target.checked)} />
          <span>{short}</span>
        </label>
        <details className="ml-8 text-xs text-ink-600">
          <summary className="cursor-pointer underline">Read in full</summary>
          <p className="mt-1">{text}</p>
        </details>
      </div>
    );
  }
  return (
    <label className="flex items-start gap-3 text-sm text-ink-700">
      <input type="checkbox" className="mt-1 h-5 w-5 shrink-0" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>{text}</span>
    </label>
  );
}

/** The shop's document checklist as the upload panel's cards (GET /api/shops/{id}/documents, dates as text). */
interface ChecklistJson {
  enabled: boolean;
  fssaiRequired: boolean;
  fssaiOnFile: boolean;
  items: (Omit<PanelItem, "latest"> & { latest: (Omit<NonNullable<PanelItem["latest"]>, "confirmedAt"> & { confirmedAt: string | null }) | null })[];
}

/**
 * Owner, 21-Nov-2026: after "Create my shop", the screen to upload FSSAI (food shops), the Shop Act,
 * Udyam and any licence — the same cards as My Shop → Upload documents. DF-08 (owner, the same night):
 * "PAN / GST and, if applicable, FSSAI are must-have; for the rest, the shop can go live with the
 * owner's promise to upload them later". So a food shop uploads FSSAI here before paying, and any other
 * mandatory document not uploaded is promised with the tick below (reminded on the 1st / 15th by e-mail,
 * the shop suspended if they are still missing on the promised date).
 */
function DocumentsStep({
  shopId,
  step,
  busy,
  send,
  refresh,
}: {
  shopId: string;
  step: DocumentsStepState | null;
  busy: boolean;
  send: (path: string, body?: unknown) => Promise<boolean>;
  refresh: () => Promise<void>;
}) {
  const [checklist, setChecklist] = useState<ChecklistJson | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [version, setVersion] = useState(0);
  const [promise, setPromise] = useState(false);
  useEffect(() => {
    let live = true;
    fetch(`/api/shops/${shopId}/documents`)
      .then((r) => (r.ok ? (r.json() as Promise<ChecklistJson>) : Promise.reject(new Error(String(r.status)))))
      .then((data) => {
        if (live) setChecklist(data);
      })
      .catch(() => {
        if (live) setLoadFailed(true);
      });
    return () => {
      live = false;
    };
  }, [shopId, version]);
  const items: PanelItem[] = (checklist?.items ?? []).map((item) => ({ ...item, latest: item.latest ? { ...item.latest } : null }));
  const fssaiNeeded = step?.fssaiNeeded ?? false;
  // DF-09: the admin's must-haves for this kind of shop (FSSAI for food by default).
  const mustHave = step?.mustHave ?? (fssaiNeeded ? ["FSSAI licence"] : []);
  const otherMustHave = mustHave.filter((label) => !/FSSAI/i.test(label));
  const blocked = fssaiNeeded || mustHave.length > 0;
  const covers = step?.promiseCovers ?? [];
  const needsPromise = !blocked && covers.length > 0 && !step?.promisedBy;
  const canContinue = !blocked && (step?.canContinue === true || (needsPromise && promise));
  const list = covers.join(", ");
  const extra = step?.extraDocuments ?? [];
  return (
    <StepCard
      title="Upload your documents"
      intro="Add your FSSAI licence, Shop Act certificate, Udyam and any other licence — a photo or PDF, read for you. A valid PAN or GST is already checked."
    >
      {fssaiNeeded ? (
        <Alert tone="warning" title="FSSAI licence required">
          Your shop sells food, so an FSSAI licence or registration is required by law. Please upload it below to continue — your shop goes
          live only once it is on file.
        </Alert>
      ) : null}
      {otherMustHave.length > 0 ? (
        <Alert tone="warning" title="Required before you pay" data-testid="documents-must-have">
          {otherMustHave.join(", ")} {otherMustHave.length > 1 ? "are" : "is"} required by law for your type of shop. Please upload{" "}
          {otherMustHave.length > 1 ? "them" : "it"} below to continue.
        </Alert>
      ) : null}
      {loadFailed ? <Alert tone="info">Your documents could not be loaded just now. Please reload the page and try again.</Alert> : null}
      {checklist && !checklist.enabled ? <Alert tone="info">Document upload is not available just now. Please try again in a little while.</Alert> : null}
      {checklist?.enabled ? (
        <DocumentUploadPanel
          shopId={shopId}
          items={items}
          onChanged={() => {
            setVersion((v) => v + 1);
            void refresh();
          }}
        />
      ) : null}
      {!checklist && !loadFailed ? <p className="text-sm text-ink-500">Loading your documents…</p> : null}
      {extra.length > 0 ? (
        <div className="space-y-2" data-testid="documents-extra">
          <h3 className="text-sm font-semibold text-ink-900">More documents for your type of shop</h3>
          <LegalDocumentsPanel shopId={shopId} documents={extra} onSubmitted={() => void refresh()} />
        </div>
      ) : null}
      {step?.promisedBy ? (
        <p className="text-sm text-ink-700" data-testid="documents-promised">
          You promised to upload your remaining documents by <strong>{step.promisedBy}</strong>. We will remind you by e-mail on the 1st and 15th
          of each month; if they are still missing on that date, your shop will be suspended.
        </p>
      ) : null}
      {needsPromise ? (
        <div className="space-y-1 rounded-lg border border-[var(--gk-line)] bg-white p-3" data-testid="documents-promise">
          <p className="text-sm text-ink-700">
            Not uploaded yet: <strong>{list}</strong>. Your shop can go live without {covers.length > 1 ? "them" : "it"} if you promise to upload{" "}
            {covers.length > 1 ? "them" : "it"} later.
          </p>
          <label className="flex items-start gap-3 text-sm text-ink-700">
            <input
              type="checkbox"
              className="mt-1 h-5 w-5 shrink-0"
              checked={promise}
              onChange={(e) => setPromise(e.target.checked)}
              data-testid="documents-promise-tick"
            />
            <span>
              I will upload {list} within {step?.promiseDays ?? 90} days (by {step?.promiseDueLabel}). I understand GoKesari will remind me by e-mail
              and my shop will be suspended if {covers.length > 1 ? "they are" : "it is"} not uploaded by then.
            </span>
          </label>
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2" data-testid="documents-step-actions">
        <Button
          type="button"
          disabled={busy || !canContinue}
          onClick={() => void send("/api/shops/registration-draft/documents-step", needsPromise ? { promise } : {})}
          data-testid="documents-step-continue"
        >
          Continue to payment
        </Button>
      </div>
    </StepCard>
  );
}

function StepCard({ title, intro, children }: { title: string; intro?: ReactNode; children: ReactNode }) {
  return (
    <Card className="rounded-2xl border-[var(--gk-line)] p-3 sm:p-5">
      <h2 className="text-base font-semibold text-ink-900 sm:text-lg">{title}</h2>
      {intro ? <p className="mt-0.5 text-sm text-ink-500">{intro}</p> : null}
      <div className="mt-3 space-y-3">{children}</div>
    </Card>
  );
}

function TileSteps({ step, state, onOpen, lang }: { step: Step; state: WizardState | null; onOpen: (s: Step) => void; lang: Lang }) {
  const v2 = Boolean(state?.v2);
  const v3 = state?.v2?.order === "v3";
  const tiles: readonly { n: number; label: { en: string; hi: string; mr: string }; icon: string }[] = v3 ? V3_TILES : v2 ? V2_TILES : TILES;
  const at = v3 ? v3TileOf(step) : v2 ? v2TileOf(step) : tileOf(step);
  const shown = Math.min(at, tiles.length);
  return (
    <div className="space-y-1.5">
      {at <= tiles.length ? (
        <p className="text-sm text-ink-600" data-testid="registration-progress">
          <strong className="text-ink-900">
            {tr({ en: "Step", hi: "चरण", mr: "टप्पा" }, lang)} {shown} {lang === "en" ? "of" : "/"} {tiles.length}
          </strong>
        </p>
      ) : null}
      <ol className={`grid ${v2 ? "grid-cols-3 sm:grid-cols-6" : "grid-cols-5"} gap-1 sm:gap-2`} aria-label="Registration steps" data-testid="registration-tiles">
        {tiles.map((t) => {
          const done = t.n < at;
          const current = t.n === at;
          const target = state ? (v2 ? (state.status === "OPEN" && t.n === (v3 ? 3 : 2) && state.v2?.identity.done && (!v3 || state.v2?.early?.accepted) ? "IDENTITY" : null) : stepForTile(t.n, state)) : null;
          const tone = current
            ? "border-kesari-600 bg-kesari-600 text-white shadow-sm"
            : done
              ? "border-leaf-500 bg-leaf-50 text-leaf-700"
              : "border-[var(--gk-line)] bg-white text-ink-700";
          const body = (
            <>
              <span className="text-base leading-none sm:text-lg" aria-hidden>
                {done ? "✓" : t.icon}
              </span>
              <span className="mt-0.5 block text-xs font-semibold leading-tight">
                {t.n}. {tr(t.label, lang)}
              </span>
            </>
          );
          return (
            <li key={t.n} aria-current={current ? "step" : undefined}>
              {target && !current ? (
                <button type="button" onClick={() => onOpen(target)} className={`flex min-h-12 w-full flex-col items-center justify-center rounded-xl border px-1 py-1 text-center ${tone}`}>
                  {body}
                </button>
              ) : (
                <div className={`flex min-h-12 flex-col items-center justify-center rounded-xl border px-1 py-1 text-center ${tone}`}>{body}</div>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

export function OnboardingWizard({
  initial,
  initialCategories,
  dealerProgramme,
  initialReferralCode = null,
  referralRequired = false,
  lang = "en",
  staffDraft = null,
  referralByPin = false,
  scanFirst = false,
}: {
  initial: WizardState | null;
  initialCategories?: PickerCategory[];
  dealerProgramme: boolean;
  /** A distributor's or dealer's link (?ref= / ?code=) fills in the referral code. */
  initialReferralCode?: string | null;
  /** Before the draft exists: the admin's setting referral_required_shop. */
  referralRequired?: boolean;
  lang?: Lang;
  /** Owner, 25-Nov-2026: staff continuing this owner's registration (the draft's id); null on the owner's own page. */
  staffDraft?: string | null;
  /** Onboarding WP6: flag onboarding_referral_by_pin_enabled — "No code? Find one near you". */
  referralByPin?: boolean;
  /** Onboarding WP10: flag onboarding_scan_first_enabled — the photo scan opens first on phones. */
  scanFirst?: boolean;
}) {
  const [state, setState] = useState<WizardState | null>(initial);
  // The owner may look back at a finished step; null = the step the server says is next.
  const [viewing, setViewing] = useState<Step | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  // A check that let the owner go on but is not VERIFIED (the GSTIN's own PAN): its message stays on the next step.
  const [notice, setNotice] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});

  const step: Step = viewing ?? state?.nextStep ?? "REFERRAL";
  // The payment opens by itself only right after "Create my shop and pay", never on a return or retry.
  const [openPayment, setOpenPayment] = useState(false);

  async function send(path: string, body?: unknown, method: "POST" | "PUT" | "PATCH" = "POST"): Promise<boolean> {
    if (busyRef.current) return false;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    setFields({});
    const result = await post(path, body, method);
    busyRef.current = false;
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      setFields(result.fields ?? {});
      return false;
    }
    setState(result.data);
    setViewing(null);
    setNotice(noticeFor(path, result.data));
    if ((path.endsWith("/submit") || path.endsWith("/documents-step")) && result.data.nextStep === "PAYMENT") setOpenPayment(true);
    // Flow 2: once live (or with the team), an owner who came from another flow (?return=) goes back there.
    const returnTo = result.data.v2?.returnTo;
    if (path.endsWith("/v2/agreement") && returnTo && !staffDraftOnPage() && ["LIVE", "DONE", "LOCATION", "WAITING", "V3_LICENCES"].includes(result.data.nextStep)) {
      window.location.assign(returnTo);
      return true;
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
    return true;
  }

  /** Reads the wizard again without moving the page (an upload on the documents screen, DF-08). */
  async function reloadState() {
    const response = await wizardFetch("/api/shops/registration-draft").catch(() => null);
    const next = response?.ok ? ((await response.json().catch(() => null)) as WizardState | null) : null;
    if (next) setState(next);
  }

  /** Reads the wizard again after a change made outside its own routes (the starter shelf). */
  async function refresh() {
    const response = await wizardFetch("/api/shops/registration-draft").catch(() => null);
    const next = response?.ok ? ((await response.json().catch(() => null)) as WizardState | null) : null;
    if (next) {
      setState(next);
      setViewing(null);
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }

  // Back keeps everything verified and typed: it only shows an earlier step again.
  const back = (to: Step) => (
    <Button type="button" variant="ghost" onClick={() => setViewing(to)} disabled={busy}>
      Back
    </Button>
  );

  return (
    <div className="space-y-3" data-registration-board>
      <TileSteps step={step} state={state} onOpen={setViewing} lang={lang} />
      {viewing && state && viewing !== state.nextStep ? (
        <div className="flex justify-end">
          <button type="button" className="min-h-11 text-sm font-semibold text-kesari-700 underline" onClick={() => setViewing(null)} data-testid="resume-where-left">
            {tr({ en: "Go to where I left off →", hi: "जहाँ छोड़ा था वहाँ जाएँ →", mr: "जिथे थांबलो तिथे जा →" }, lang)}
          </button>
        </div>
      ) : null}
      {error ? <Alert tone="danger">{error}</Alert> : null}
      {notice && !error && step !== "IDENTITY" ? <Alert tone="warning">{notice}</Alert> : null}

      {/* docs/onboarding-v2-2026-11 (Flow 2): the v2 screens. */}
      {step === "V2_IDENTITY" && state?.v2 ? <V2IdentityStep v2={state.v2} busy={busy} fields={fields} send={send} /> : null}
      {step === "FEE" && state?.v2 && !staffDraft ? (
        <FeeStep
          v2={state.v2}
          ownerName={state.ownerName}
          onError={(message, f) => {
            setError(message);
            setFields(f ?? {});
          }}
        />
      ) : null}
      {step === "FEE" && state?.v2 && staffDraft ? (
        <StepCard title="Registration fee">
          <p className="text-sm text-ink-700">The owner pays the registration fee from their own account (Register your shop → Pay). Send them the link to continue.</p>
        </StepCard>
      ) : null}
      {step === "V2_LICENCES" && state?.v2 ? (
        <V2LicencesStep
          v2={state.v2}
          onState={(next) => {
            setState(next as WizardState);
            setViewing(null);
          }}
          back={state.v2.fee.legacyWholesale ? null : back("TYPE")}
        />
      ) : null}
      {step === "V3_AGREEMENT" && state?.v2 && !staffDraft ? (
        <V3AgreementStep v2={state.v2} busy={busy} fields={fields} send={send} ownerName={state.account?.name ?? state.ownerName} />
      ) : null}
      {step === "V3_AGREEMENT" && state?.v2 && staffDraft ? (
        <StepCard title="Seller agreement">
          <p className="text-sm text-ink-700">The owner accepts the seller agreement from their own account (Register your shop). Send them the link to continue.</p>
        </StepCard>
      ) : null}
      {step === "V3_LICENCES" && state?.v2 && state.shop && !staffDraft ? <V3LicencesStep state={state} busy={busy} send={send} /> : null}
      {step === "SLA" && state?.v2 ? (
        <SlaStep
          state={state}
          busy={busy}
          send={send}
          reload={() => void refresh()}
        />
      ) : null}
      {step === "REFERRAL" ? (
        <VerifyStep
          mode="referral"
          state={state}
          initialReferralCode={initialReferralCode}
          referralRequired={state?.referral.required ?? referralRequired}
          dealerProgramme={dealerProgramme}
          busy={busy}
          fields={fields}
          send={send}
          next={() => setViewing(state?.v2?.order === "v3" || state?.canContinue ? null : "IDENTITY")}
          lang={lang}
          staff={Boolean(staffDraft)}
          referralByPin={referralByPin}
        />
      ) : null}
      {step === "IDENTITY" ? (
        <VerifyStep
          state={state}
          initialReferralCode={initialReferralCode}
          referralRequired={state?.referral.required ?? referralRequired}
          dealerProgramme={dealerProgramme}
          busy={busy}
          fields={fields}
          send={send}
          next={() => setViewing(null)}
          lang={lang}
          staff={Boolean(staffDraft)}
          scanFirst={scanFirst}
        />
      ) : null}
      {step === "EMAIL" && state ? <EmailStep state={state} busy={busy} fields={fields} send={send} back={back(state.status === "OPEN" && state.details ? "SHOP" : "IDENTITY")} /> : null}
      {step === "OWNER" && state ? <OwnerStep state={state} busy={busy} fields={fields} send={send} back={back("IDENTITY")} /> : null}
      {step === "TYPE" && state ? <TypeStep state={state} busy={busy} fields={fields} send={send} back={back(state.prefill.ownerName ? "IDENTITY" : "OWNER")} lang={lang} /> : null}
      {step === "LICENCES" && state ? <LicencesStep state={state} busy={busy} fields={fields} send={send} back={back("TYPE")} staff={Boolean(staffDraft)} /> : null}
      {step === "ADDRESS" && state ? (
        <AddressStep state={state} busy={busy} fields={fields} send={send} back={back(state.v2?.order === "v3" ? "TYPE" : state.v2 ? "V2_LICENCES" : state.shopType ? "LICENCES" : state.prefill.ownerName ? "IDENTITY" : "OWNER")} />
      ) : null}
      {step === "PIN" && state ? <PinStep state={state} busy={busy} fields={fields} send={send} back={back("ADDRESS")} /> : null}
      {step === "SHOP" && state ? (
        <ShopStep state={state} busy={busy} fields={fields} send={send} changeEmail={() => setViewing("EMAIL")} back={back("PIN")} lang={lang} />
      ) : null}
      {step === "REVIEW" && state ? <ReviewStep state={state} busy={busy} send={send} goTo={setViewing} /> : null}
      {step === "DOCUMENTS" && state?.shop ? <DocumentsStep shopId={state.shop.id} step={state.documentsStep} busy={busy} send={send} refresh={reloadState} /> : null}
      {/* docs/seller-agreements-2026-11: review and OTP-sign the personalised agreements before paying (staff: send the owner a link). */}
      {step === "AGREEMENTS" && state?.shop ? (
        <StepCard title="Your agreements" intro="Read your shop's personalised agreements, tick each one and sign with the code sent to your mobile.">
          <AgreementsSigner apiBase={`/api/shops/${state.shop.id}/agreements`} onSigned={() => void refresh()} />
        </StepCard>
      ) : null}
      {staffDraft && state?.shop && step !== "DOCUMENTS" && step !== "AGREEMENTS" ? (
        <StepCard title="Shop created — the owner takes it from here">
          <p className="text-sm text-ink-700" data-testid="staff-after-submit">
            <strong>{state.shop.name}</strong>
            {state.shop.registrationNumber ? <> · Shop ID {state.shop.registrationNumber}</> : null}
            {state.shop.feeDuePaise > 0
              ? " is waiting for its registration fee. The owner pays it from their own account (Register your shop → Pay); send them the link to continue from the list of unfinished registrations."
              : " needs no more steps here. Use Admin → Shops for anything else."}
          </p>
        </StepCard>
      ) : null}
      {step === "PAYMENT" && state?.shop && !staffDraft ? (
        <StepCard title="Pay the registration fee" intro="Pay by UPI or card. Your shop goes live as soon as the payment is confirmed.">
          <p className="text-sm text-ink-700">
            <strong>{state.shop.name}</strong>
            {state.shop.registrationNumber ? <> · Shop ID {state.shop.registrationNumber}</> : null}
          </p>
          {state.shop.lastPaymentFailed ? (
            <div data-testid="fee-payment-failed">
              <Alert tone="danger" title="Your last payment did not go through">
                No money was taken for it. You can try again below.
              </Alert>
            </div>
          ) : null}
          <RegistrationFeePayButton shopId={state.shop.id} amountPaise={state.shop.feeDuePaise} autoStart={openPayment} />
          <Alert tone="warning" title="Pending until the fee is paid">
            Your shop is not live and receives no orders until the payment clears. You can still shop on GoKesari as a customer. A failed payment can be
            tried again — you are charged once.
          </Alert>
          <Link href="/" className="text-sm font-medium text-kesari-700 underline">
            Browse GoKesari as a customer
          </Link>
        </StepCard>
      ) : null}
      {step === "WAITING" && state?.shop && state.v2 && !staffDraft ? <V2WaitingStep state={state} /> : null}
      {step === "WAITING" && state?.shop && !state.v2 && !staffDraft ? (
        <StepCard title="Payment received — pending admin approval">
          <Alert tone="warning">
            {state.documents.missing.length > 0
              ? `${state.shop.name} is pending admin approval: ${state.documents.missing
                  .map((t) => SELLER_DOC_LABELS[t as SellerDocType] ?? t)
                  .join(", ")} is not verified yet. We'll email you as soon as your shop is live.`
              : `${state.shop.name} is pending admin approval. We'll email you as soon as your shop is live.`}
          </Alert>
          <p className="text-sm text-ink-700">Until then your shop receives no orders; you can still shop on GoKesari as a customer.</p>
          <div className="flex flex-wrap gap-3 text-sm font-medium">
            <Link href="/shop/verification" className="text-kesari-700 underline">
              See your documents
            </Link>
            <Link href="/" className="text-kesari-700 underline">
              Browse as a customer
            </Link>
          </div>
        </StepCard>
      ) : null}
      {step === "LIVE" && state?.shop && !staffDraft ? (
        <LiveStep
          state={state}
          lang={lang}
          addProducts={() => setViewing(state.setup?.categories ? "PRODUCTS" : "CATEGORY")}
          skip={<SkipProductsButton busy={busy} lang={lang} onSkip={() => void send("/api/shops/registration-draft/skip-products")} />}
        />
      ) : null}
      {/* Flow 2: /shop/register?return=… — back to where the owner came from (the franchise flow). */}
      {(step === "LIVE" || step === "DONE") && state?.v2?.returnTo && !staffDraft ? <ReturnToLink returnTo={state.v2.returnTo} /> : null}
      {step === "LOCATION" && state?.shop && !staffDraft ? (
        <ShopLocationStep
          title="6. Your shop's address and map pin"
          initial={state.location}
          address={state.details}
          busy={busy}
          fields={fields}
          save={(latitude, longitude, address) =>
            void send(`/api/shops/${state.shop!.id}`, { ...address, latitude: String(latitude), longitude: String(longitude) }, "PATCH")
          }
        />
      ) : null}
      {step === "CATEGORY" && state?.shop && !staffDraft ? (
        <ShopCategoryStep
          shopId={state.shop.id}
          busy={busy}
          fields={fields}
          send={send}
          initialCategories={initialCategories}
          initial={state.details?.categoryIds ?? []}
          onSaved={() => setViewing("PRODUCTS")}
        />
      ) : null}
      {step === "PRODUCTS" && state?.shop && !staffDraft ? (
        <StepCard
          title="7. Add your products"
          intro="We've picked the products shops like yours sell most, priced at MRP. Check them and publish — customers can order as soon as they are listed."
        >
          {/* docs/puja-samagri-2026-11: a Puja Samagri shop takes the whole puja catalogue (stock 100, untick first). */}
          {state.details?.shopType === PUJA_SHOP_TYPE_KEY ? (
            <PujaCatalogueSetup shopId={state.shop.id} onDone={refresh} />
          ) : (
            <StarterShelf shopId={state.shop.id} onDone={refresh} lang={lang} />
          )}
          <div className="grid gap-2 sm:grid-cols-2">
            <Link href="/shop/product-import" className="inline-flex min-h-11 items-center justify-center rounded-lg bg-kesari-600 px-4 text-sm font-medium text-white">
              Upload product list
            </Link>
            <Link href="/shop/manage/products" className="inline-flex min-h-11 items-center justify-center rounded-lg border border-cream-200 px-4 text-sm font-medium text-ink-700">
              Add products one by one
            </Link>
          </div>
          <SkipProductsButton busy={busy} lang={lang} onSkip={() => void send("/api/shops/registration-draft/skip-products")} />
        </StepCard>
      ) : null}
      {step === "DONE" && state?.shop && !staffDraft ? (
        <StepCard title="Registration successful 🎉">
          {state.setup?.productsSkipped ? (
            <Alert tone="warning" title="Your shop is live — add products when you are ready">
              Customers can find your shop, but can order only once your products are listed. Add them any time from{" "}
              <Link href="/shop/manage/products" className="underline" data-testid="done-add-products-later">
                My shop → Products
              </Link>
              .
            </Alert>
          ) : (
            <p className="text-sm text-ink-700">Your shop is set up: location, categories and products are in place.</p>
          )}
          {/* Onboarding Phase 2 (WP3): the two set-up steps left after going live, each one tap away. */}
          <div className="grid gap-2 sm:grid-cols-2" data-testid="done-next-steps">
            <Link href="/shop/bank-account" className="flex min-h-14 items-center gap-3 rounded-xl border border-[var(--gk-line)] bg-white px-3 py-2 text-sm">
              <span aria-hidden className="text-xl">🏦</span>
              <span>
                <strong className="block text-ink-900">Get paid</strong>
                <span className="text-ink-600">Add your bank account — payouts need a verified account.</span>
              </span>
            </Link>
            <Link href="/shop/setup/delivery" className="flex min-h-14 items-center gap-3 rounded-xl border border-[var(--gk-line)] bg-white px-3 py-2 text-sm">
              <span aria-hidden className="text-xl">🛵</span>
              <span>
                <strong className="block text-ink-900">How you deliver</strong>
                <span className="text-ink-600">Own staff, GoKesari riders or pickup only.</span>
              </span>
            </Link>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <Link href="/shop" className="inline-flex min-h-11 items-center justify-center rounded-lg bg-kesari-600 px-4 text-sm font-medium text-white">
              Go to my shop
            </Link>
            <a href="/shop/register?new=1" className="inline-flex min-h-11 items-center justify-center rounded-lg border border-cream-200 px-4 text-sm font-medium text-ink-700">
              Register another shop
            </a>
          </div>
        </StepCard>
      ) : null}
    </div>
  );
}

type Send = (path: string, body?: unknown, method?: "POST" | "PUT" | "PATCH") => Promise<boolean>;

/** The GSTIN's own PAN, checked in the background: when it is not verified, the owner is told on the next step. */
function noticeFor(path: string, next: WizardState): string | null {
  if (!path.endsWith("/gstin") || next.gstin?.status !== "VERIFIED") return null;
  const pan = next.pan;
  if (!pan || pan.status === "VERIFIED" || !pan.message) return null;
  return pan.message;
}

/* ------------------------------------------------ 1. Verify your business */

/**
 * Owner brief 08-Nov-2026: the first screen after sign-in. The referral code (owner, 08-Nov: "on
 * the first screen with PAN / GST number"), then "Do you have a GST number?" — Yes: the GSTIN,
 * whose PAN is taken from it; No: the PAN and the "not GST-registered" declaration. The owner
 * goes on only once the number is verified; a failure says why and the owner tries again.
 */
/**
 * Step 2, the first screen after sign-in: only the referral code and the GST number (or PAN).
 * A code from a referral link is checked by itself and shown as applied; a bad one is typed here.
 */
function VerifyStep({
  state,
  initialReferralCode,
  referralRequired,
  dealerProgramme,
  busy,
  fields,
  send,
  next,
  lang,
  staff = false,
  mode = "identity",
  referralByPin = false,
  scanFirst = false,
}: {
  state: WizardState | null;
  initialReferralCode: string | null;
  referralRequired: boolean;
  dealerProgramme: boolean;
  busy: boolean;
  fields: Record<string, string>;
  send: Send;
  /** Leaves the screen for the step the server says is next (when the owner came back to look). */
  next: () => void;
  lang: Lang;
  /** Staff continuing the owner's registration: the consent is the owner's, given on the call. */
  staff?: boolean;
  /** Owner, 25-Nov-2026: the referral code is its own screen ("referral"), before GST / PAN ("identity"). */
  mode?: "referral" | "identity";
  referralByPin?: boolean;
  scanFirst?: boolean;
}) {
  const [code, setCode] = useState(state?.referral.code ?? initialReferralCode ?? "");
  const [employeeId, setEmployeeId] = useState(state?.referral.employeeId ?? "");
  const [requesting, setRequesting] = useState(false);
  const [hasGst, setHasGst] = useState(state?.route !== "PAN_ONLY");
  const [number, setNumber] = useState("");
  const [declaration, setDeclaration] = useState(state?.noGstDeclared ?? false);
  const [consent, setConsent] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  // Owner, 25-Nov-2026: a verified number is shown with "Change GST / PAN"; the form opens only on that tap.
  const [changing, setChanging] = useState(false);
  const triedLink = useRef(false);

  // Onboarding WP10 (flag onboarding_scan_first_enabled): on a phone the photo scan opens first and the
  // reading model loads in the background. Decided after mount (the server cannot know the screen).
  useEffect(() => {
    if (!scanFirst || state?.canContinue) return;
    if (typeof window === "undefined" || !window.matchMedia?.("(max-width: 767px), (pointer: coarse)").matches) return;
    void import("@/lib/kyc/browser-ocr")
      .then((m) => m.preloadBrowserOcr())
      .catch(() => undefined)
      .finally(() => setScanning(true));
    // Once, on arrival.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (triedLink.current || !initialReferralCode || state?.referral.answered) return;
    triedLink.current = true;
    void send("/api/shops/registration-draft/referral", { referralCode: initialReferralCode });
    // Once, on arrival from the link.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const check = !hasGst ? (state?.route === "PAN_ONLY" ? state.pan : null) : state?.route === "GSTIN" ? state.gstin : null;
  const verified = Boolean(state?.canContinue && state.referral.answered);
  const typed = number.trim().toUpperCase().replace(/\s+/g, "");
  const derivedPan = hasGst && GSTIN_PATTERN.test(typed) ? typed.slice(2, 12) : null;
  const applied = Boolean(state?.referral.answered && state.referral.code && state.referral.code === code.trim());
  const business = state?.prefill.legalName ?? state?.prefill.tradeName ?? null;
  const showForm = mode === "referral" || !verified || changing;
  const doneSoFar = Boolean(state?.ownerName || state?.address || state?.details || state?.location);

  function switchRoute(gst: boolean) {
    setHasGst(gst);
    setNumber("");
    setProblem(null);
  }

  async function verify(event: FormEvent) {
    event.preventDefault();
    if (mode === "referral") {
      // A required or unknown code is refused here, before any paid check.
      const codeNow = code.trim() || null;
      const employeeNow = employeeId.trim() || null;
      if (state?.referral.answered && (state.referral.code ?? null) === codeNow && (state.referral.employeeId ?? null) === employeeNow) next();
      else await send("/api/shops/registration-draft/referral", { referralCode: codeNow, employeeId: employeeNow });
      return;
    }
    const pattern = hasGst ? GSTIN_PATTERN : PAN_PATTERN;
    if (!pattern.test(typed)) {
      setProblem(hasGst ? "Enter the 15-character GSTIN as on your GST certificate, for example 27ABCDE1234F1Z5." : "Enter the 10-character PAN, for example ABCDE1234F.");
      return;
    }
    setProblem(null);
    if (hasGst) await send("/api/shops/registration-draft/gstin", { gstin: typed, consent });
    else await send("/api/shops/registration-draft/pan", { pan: typed, declaration, consent });
  }

  return (
    <StepCard
      title={
        mode === "referral"
          ? tr({ en: "Your referral code", hi: "आपका रेफ़रल कोड", mr: "तुमचा रेफरल कोड" }, lang)
          : tr({ en: "Verify your business", hi: "अपने व्यवसाय का सत्यापन करें", mr: "तुमच्या व्यवसायाची पडताळणी करा" }, lang)
      }
    >
      {requesting ? <ReferralRequestDialog prefill={{}} onClose={() => setRequesting(false)} lang={lang} /> : null}
      {mode === "identity" && !showForm && state ? (
        <div className="space-y-2 rounded-xl border border-leaf-500 bg-leaf-50 p-3" data-testid="identity-verified">
          <p className="text-sm text-ink-800">
            {state.route === "PAN_ONLY" ? "PAN" : "GSTIN"} <span className="font-mono">{check?.numberMasked}</span> is verified
            {business ? <> for <strong>{business}</strong></> : null}.
          </p>
          <button type="button" className="min-h-11 text-sm font-semibold text-kesari-700 underline" onClick={() => setChanging(true)} data-testid="change-identity">
            {tr({ en: "Change GST / PAN", hi: "GST / PAN बदलें", mr: "GST / PAN बदला" }, lang)}
          </button>
        </div>
      ) : null}
      {changing && doneSoFar ? (
        <Alert tone="warning">
          {tr(
            {
              en: "A different GST or PAN number is a different business: the owner name, address, shop details and map pin are filled in again from the new record.",
              hi: "अलग GST या PAN नंबर अलग व्यवसाय है: मालिक का नाम, पता, दुकान का विवरण और नक्शे का पिन नए रिकॉर्ड से फिर भरे जाएँगे।",
              mr: "वेगळा GST किंवा PAN क्रमांक म्हणजे वेगळा व्यवसाय: मालकाचे नाव, पत्ता, दुकानाचे तपशील आणि नकाशावरील पिन नव्या नोंदीवरून पुन्हा भरले जातील.",
            },
            lang,
          )}
        </Alert>
      ) : null}
      {showForm ? (
      <form onSubmit={verify} className="space-y-3">
        {mode === "referral" ? (
        <>
        <Field
          label={referralRequired ? tr({ en: "Referral code", hi: "रेफ़रल कोड", mr: "रेफरल कोड" }, lang) : tr({ en: "Referral code (optional)", hi: "रेफ़रल कोड (वैकल्पिक)", mr: "रेफरल कोड (पर्यायी)" }, lang)}
          error={fields.referralCode}
          hint={
            applied
              ? `✓ ${tr({ en: "Applied", hi: "लागू हुआ", mr: "लागू झाला" }, lang)}${state?.referral.locked ? `. ${tr({ en: "Only one code can be used, so it cannot be changed.", hi: "केवल एक कोड इस्तेमाल हो सकता है, इसलिए इसे बदला नहीं जा सकता।", mr: "फक्त एकच कोड वापरता येतो, त्यामुळे तो बदलता येणार नाही." }, lang)}` : ""}`
              : undefined
          }
        >
          <input
            className={`${inputClass} font-mono uppercase tracking-widest`}
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            readOnly={Boolean(state?.referral.locked)}
            autoCapitalize="characters"
            autoComplete="off"
            placeholder="AB12CD34"
            maxLength={32}
            required={referralRequired}
            data-testid="wizard-referral-code"
          />
        </Field>
        {!code.trim() || fields.referralCode ? (
          <p className="flex flex-wrap items-center gap-x-2 text-sm text-ink-700" data-testid="no-referral-code">
            {tr({ en: "Don't have a referral code?", hi: "रेफ़रल कोड नहीं है?", mr: "रेफरल कोड नाही?" }, lang)}
            <button type="button" className="min-h-11 font-semibold text-kesari-700 underline" onClick={() => setRequesting(true)} data-testid="request-referral-code">
              {tr({ en: "Request a referral code", hi: "रेफ़रल कोड का अनुरोध करें", mr: "रेफरल कोडची विनंती करा" }, lang)}
            </button>
          </p>
        ) : null}
        {referralByPin && !state?.referral.locked && !applied ? (
          <ReferralByPin initialPin={state?.prefill.pincode ?? null} onUse={(found) => setCode(found)} lang={lang} />
        ) : null}
        {dealerProgramme ? (
          <details className="text-sm text-ink-700" open={Boolean(employeeId)}>
            <summary className="cursor-pointer">{tr({ en: "Employee ID or name (optional)", hi: "कर्मचारी आईडी या नाम (वैकल्पिक)", mr: "कर्मचारी आयडी किंवा नाव (पर्यायी)" }, lang)}</summary>
            <input className={`${inputClass} mt-2`} value={employeeId} onChange={(e) => setEmployeeId(e.target.value)} maxLength={120} aria-label="Employee ID or name" data-testid="wizard-employee-id" />
          </details>
        ) : null}
        <Button type="submit" size="lg" className="w-full" disabled={busy || (referralRequired && code.trim().length < 3)} data-testid="referral-continue">
          {busy ? tr({ en: "Checking…", hi: "जाँच हो रही है…", mr: "तपासत आहे…" }, lang) : tr({ en: "Continue", hi: "आगे बढ़ें", mr: "पुढे जा" }, lang)}
        </Button>
        </>
        ) : (
        <>
        <Field
          label={hasGst ? tr({ en: "GST number (15 characters)", hi: "GST नंबर (15 अक्षर)", mr: "GST क्रमांक (15 अक्षरे)" }, lang) : tr({ en: "PAN (10 characters)", hi: "PAN (10 अक्षर)", mr: "PAN (10 अक्षरे)" }, lang)}
          error={problem ?? (hasGst ? fields.gstin : fields.pan)}
        >
          <input
            className={`${inputClass} font-mono uppercase`}
            value={number}
            onChange={(e) => setNumber(e.target.value.toUpperCase())}
            autoCapitalize="characters"
            autoComplete="off"
            placeholder={check?.numberMasked && check.status === "VERIFIED" ? `${check.numberMasked} — verified` : hasGst ? "27ABCDE1234F1Z5" : "ABCDE1234F"}
            maxLength={hasGst ? 15 : 10}
            data-testid={hasGst ? "gstin-input" : "pan-input"}
          />
        </Field>
        {derivedPan ? (
          <Field label={tr({ en: "PAN (taken from your GST number)", hi: "PAN (आपके GST नंबर से)", mr: "PAN (तुमच्या GST क्रमांकावरून)" }, lang)}>
            <input className={`${inputClass} bg-slate-50 font-mono`} value={derivedPan} readOnly aria-readonly data-testid="derived-pan" />
          </Field>
        ) : null}
        <button type="button" className="min-h-11 text-sm font-medium text-kesari-700 underline" onClick={() => switchRoute(!hasGst)} data-testid={hasGst ? "use-pan" : "use-gst"}>
          {hasGst ? tr({ en: "I don't have GST, use PAN", hi: "मेरे पास GST नहीं है, PAN का उपयोग करें", mr: "माझ्याकडे GST नाही, PAN वापरा" }, lang) : tr({ en: "I have a GST number", hi: "मेरे पास GST नंबर है", mr: "माझ्याकडे GST क्रमांक आहे" }, lang)}
        </button>
        {!hasGst ? <Consent checked={declaration} onChange={setDeclaration} text={GST_DECLARATION_TEXT} short="My shop is not registered under GST." /> : null}
        <Consent
          checked={consent}
          onChange={setConsent}
          short={
            staff
              ? "The owner agreed (on the call) that GoKesari checks this number with the government record."
              : "I agree that GoKesari checks this number with the government record."
          }
        />
        <Button type="submit" size="lg" className="w-full" disabled={busy || !consent || !typed || (!hasGst && !declaration)} data-testid="verify-identity">
          {busy ? tr({ en: "Verifying…", hi: "जाँच हो रही है…", mr: "तपासत आहे…" }, lang) : hasGst ? "Verify GSTIN" : "Verify PAN"}
        </Button>
        <details open={scanning} onToggle={(e) => setScanning((e.target as HTMLDetailsElement).open)} className="text-sm text-ink-700">
          <summary className="cursor-pointer">📷 Read it from a photo or PDF of your {hasGst ? "GST certificate" : "PAN card"}</summary>
          {scanning ? (
            <div className="mt-2">
              <DocumentScan
                lang={lang}
                busy={busy}
                onConfirm={(found) => {
                  const hit = found.find((f) => f.docType === (hasGst ? "GSTIN" : "PAN"));
                  if (hit) setNumber(hit.number.toUpperCase());
                  setScanning(false);
                }}
              />
            </div>
          ) : null}
        </details>
        {changing ? (
          <button type="button" className="min-h-11 text-sm text-ink-700 underline" onClick={() => setChanging(false)} data-testid="keep-identity">
            {tr({ en: "Keep the verified number", hi: "सत्यापित नंबर रखें", mr: "पडताळलेला क्रमांक ठेवा" }, lang)}
          </button>
        ) : null}
        </>
        )}
      </form>
      ) : null}

      {mode === "identity" && showForm ? <StatusLine check={check} /> : null}
      {mode === "identity" && hasGst ? <VerifiedBusiness state={state} /> : null}
      {mode === "identity" && verified && !changing ? (
        <div className="flex justify-end">
          <Button type="button" size="lg" onClick={next} disabled={busy}>
            {tr({ en: "Continue", hi: "आगे बढ़ें", mr: "पुढे जा" }, lang)}
          </Button>
        </div>
      ) : null}
    </StepCard>
  );
}

/* ------------------------------------------------------ 1c. shop type (25-Nov) */

/** Owner, 25-Nov-2026: the shop type right after GST / PAN — it decides which licences are asked next. */
function TypeStep({ state, busy, fields, send, back, lang }: { state: WizardState; busy: boolean; fields: Record<string, string>; send: Send; back: ReactNode; lang: Lang }) {
  const shopTypes = useShopTypes();
  const [shopType, setShopType] = useState(state.shopType ?? state.details?.shopType ?? "");
  const licence = shopType ? mandatoryLicenceFor(shopType) : null;
  const notices = shopType ? (state.documentNotices?.[shopType] ?? []) : [];
  return (
    <StepCard title="Shop category" intro="What does your shop sell or do? It decides which licences we ask for next. You can add more categories later.">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void send("/api/shops/registration-draft/type", { shopType });
        }}
        className="space-y-3"
      >
        <Field label="Shop category" error={fields.shopType}>
          <select className={inputClass} value={shopType} onChange={(e) => setShopType(e.target.value)} required data-testid="type-step-shop-type">
            <option value="">Choose…</option>
            {shopTypes.map((t) => (
              <option key={t.key} value={t.key}>
                {t.label}
              </option>
            ))}
          </select>
        </Field>
        {notices.length > 0 ? (
          <div className="space-y-2" data-testid="type-licence-notice">
            {notices.map((n) => (
              <Alert key={n.label} tone="info">
                {tr(documentNoticeMessage(licence && n.label === licence.label.en ? tr(licence.label, lang) : n.label, n.level, state.licenceGraceDays), lang)}
              </Alert>
            ))}
          </div>
        ) : null}
        <div className="flex items-center justify-between gap-2">
          {back}
          <Button type="submit" size="lg" disabled={busy || !shopType} data-testid="type-continue">
            {busy ? "Saving…" : "Continue"}
          </Button>
        </div>
      </form>
    </StepCard>
  );
}

/* ------------------------------------------------------ 1d. licences (25-Nov) */

/** One licence checked by number: typed, or read from a photo of it, then checked with the government source. */
function LicenceCheck({ licence, busy, send, staff }: { licence: Licence; busy: boolean; send: Send; staff: boolean }) {
  const [number, setNumber] = useState("");
  const [consent, setConsent] = useState(false);
  const [scanning, setScanning] = useState(false);
  const scannable = licence.key === "FSSAI" || licence.key === "UDYAM";
  return (
    <div className="space-y-2 rounded-xl border border-[var(--gk-line)] p-3" data-testid={`licence-${licence.key}`}>
      <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-ink-900">
        {licence.label}
        <Badge tone={licence.level === "MUST_HAVE" ? "danger" : "warning"}>{licence.level === "MUST_HAVE" ? "Required" : "Required within the promised days"}</Badge>
      </p>
      {licence.check ? <StatusLine check={licence.check} /> : null}
      {!licence.done ? (
        <>
          <input
            className={`${inputClass} font-mono uppercase`}
            value={number}
            onChange={(e) => setNumber(e.target.value.toUpperCase())}
            placeholder={`${licence.label} number`}
            aria-label={`${licence.label} number`}
            maxLength={60}
            data-testid={`licence-${licence.key}-number`}
          />
          {scannable ? (
            <details open={scanning} onToggle={(e) => setScanning((e.target as HTMLDetailsElement).open)} className="text-sm text-ink-700">
              <summary className="cursor-pointer">📷 Read it from a photo or scan of the licence</summary>
              {scanning ? (
                <div className="mt-2">
                  <DocumentScan
                    busy={busy}
                    onConfirm={(found) => {
                      const hit = found.find((f) => f.docType === licence.key);
                      if (hit) setNumber(hit.number.toUpperCase());
                      setScanning(false);
                    }}
                  />
                </div>
              ) : null}
            </details>
          ) : null}
          <Consent
            checked={consent}
            onChange={setConsent}
            short={staff ? "The owner agreed (on the call) that GoKesari checks this number with the government record." : "I agree that GoKesari checks this number with the government record."}
          />
          <Button
            type="button"
            size="sm"
            disabled={busy || !consent || number.trim().length < 4}
            onClick={() => void send("/api/shops/registration-draft/documents", { docType: licence.key, number: number.trim(), consent: true })}
            data-testid={`licence-${licence.key}-verify`}
          >
            {busy ? "Checking…" : "Check this number"}
          </Button>
        </>
      ) : null}
    </div>
  );
}

/**
 * Owner, 25-Nov-2026: the licences the shop type needs (Admin → Shop document rules). Checked here by
 * number or read from a photo; a licence that needs its file is uploaded before payment. Without one,
 * the owner promises to upload it — the shop can be suspended if it is not. A must-have cannot wait.
 */
function LicencesStep({ state, busy, fields, send, back, staff }: { state: WizardState; busy: boolean; fields: Record<string, string>; send: Send; back: ReactNode; staff: boolean }) {
  const licences = state.licences ?? [];
  const [promise, setPromise] = useState(state.documentsPromised ?? false);
  const blocked = licences.filter((l) => l.level === "MUST_HAVE" && l.checkable && !l.done);
  const open = licences.filter((l) => l.level === "PROMISE" && !l.done);
  const fileLater = licences.filter((l) => !l.checkable);
  return (
    <StepCard title="Licences for your shop" intro={licences.length === 0 ? "Your shop type needs no extra licence." : "Check the number, or read it from a photo of the licence."}>
      {licences.filter((l) => l.checkable).map((l) => (
        <LicenceCheck key={l.key} licence={l} busy={busy} send={send} staff={staff} />
      ))}
      {fileLater.length > 0 ? (
        <Alert tone="info" title="Upload these before payment">
          {fileLater.map((l) => `${l.label}${l.level === "MUST_HAVE" ? " (required)" : ""}`).join(", ")}: you upload a photo or scan of each on the documents screen, just before
          payment. GoKesari reads it and sends it for verification.
        </Alert>
      ) : null}
      {blocked.length > 0 ? <Alert tone="warning">{blocked.map((l) => l.label).join(", ")} is required for this shop type: check it to go on.</Alert> : null}
      {open.length > 0 ? (
        <label className="flex items-start gap-3 text-sm text-ink-800" data-testid="licences-promise">
          <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0" checked={promise} onChange={(e) => setPromise(e.target.checked)} />
          <span>
            I don&apos;t have {open.map((l) => l.label).join(", ")} now. I will upload {open.length === 1 ? "it" : "them"} within the days GoKesari gives me,
            and I understand GoKesari can suspend my shop if I don&apos;t.
          </span>
        </label>
      ) : null}
      {fields.promise ? <p className="text-sm text-red-700">{fields.promise}</p> : null}
      <div className="flex items-center justify-between gap-2">
        {back}
        <Button
          type="button"
          size="lg"
          disabled={busy || blocked.length > 0 || (open.length > 0 && !promise)}
          onClick={() => void send("/api/shops/registration-draft/licences", { promise: open.length > 0 && promise })}
          data-testid="licences-continue"
        >
          {busy ? "Saving…" : "Continue"}
        </Button>
      </div>
    </StepCard>
  );
}

/* --------------------------------------------------------- 1b. owner name */

/** Owner brief 08-Nov-2026: the GST (or PAN) record named no owner — only that one field is asked. */
function OwnerStep({ state, busy, fields, send, back }: { state: WizardState; busy: boolean; fields: Record<string, string>; send: Send; back: ReactNode }) {
  // Owner, 25-Nov-2026: pre-filled from the account (sign-in, Google or the profile form); the owner may change it.
  const [ownerName, setOwnerName] = useState(state.ownerName ?? state.account?.name ?? "");
  const business = state.prefill.legalName ?? state.prefill.tradeName;
  return (
    <StepCard
      title="Owner name"
      intro={
        business
          ? `Your ${state.route === "PAN_ONLY" ? "PAN" : "GST"} record is for ${business}${state.prefill.constitution ? ` (${state.prefill.constitution})` : ""} and names no owner. Who owns or runs the shop?`
          : "Your record names no owner. Who owns or runs the shop?"
      }
    >
      <div className="mb-3">
        <VerifiedBusiness state={state} />
      </div>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          void send("/api/shops/registration-draft/owner", { ownerName });
        }}
      >
        <Field label="Owner name" error={fields.ownerName}>
          <input className={inputClass} value={ownerName} onChange={(e) => setOwnerName(e.target.value)} required minLength={2} maxLength={120} autoComplete="name" data-testid="owner-name" />
        </Field>
        <div className="flex items-center justify-between gap-2">
          {back}
          <Button type="submit" size="lg" disabled={busy || ownerName.trim().length < 2}>
            {busy ? "Saving…" : "Continue"}
          </Button>
        </div>
      </form>
    </StepCard>
  );
}

/* ----------------------------------------------------------- 2. address */

/** Owner brief 08-Nov-2026: the address from the GST (or PAN) record, confirmed or corrected — the shop may be elsewhere. */
function AddressStep({ state, busy, fields, send, back }: { state: WizardState; busy: boolean; fields: Record<string, string>; send: Send; back: ReactNode }) {
  const a = state.address;
  const fromRecord = Boolean(state.prefill.address) && !state.details;
  const [form, setForm] = useState({
    addressLine1: a?.addressLine1 ?? "",
    addressLine2: a?.addressLine2 ?? "",
    area: a?.area ?? "",
    city: a?.city ?? "",
    state: a?.state ?? "",
    pincode: a?.pincode ?? "",
    landmark: a?.landmark ?? "",
  });
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value });
  const blank = (v: string) => (v.trim() ? v.trim() : null);
  return (
    <StepCard
      title="Confirm your shop address"
      intro={
        state.prefill.address
          ? "This is the address on your record. If your shop is somewhere else, change it to the shop's address."
          : "Your record gave no address — enter your shop's address."
      }
    >
      <div className="mb-3">
        <VerifiedBusiness state={state} />
      </div>
      {state.ownerName ? (
        <p className="text-sm text-ink-700" data-testid="owner-line">
          Owner: <strong>{state.ownerName}</strong>
          {state.prefill.ownerName === state.ownerName ? <VerifiedFrom state={state} /> : null}
        </p>
      ) : null}
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          void send("/api/shops/registration-draft/address", {
            addressLine1: form.addressLine1,
            addressLine2: blank(form.addressLine2),
            area: blank(form.area),
            city: form.city,
            state: blank(form.state),
            pincode: form.pincode.trim(),
            landmark: blank(form.landmark),
          });
        }}
      >
        <Field
          label={
            <>
              Address{fromRecord && form.addressLine1 === state.prefill.address ? <VerifiedFrom state={state} /> : null}
            </>
          }
          error={fields.addressLine1}
        >
          <input className={inputClass} value={form.addressLine1} onChange={set("addressLine1")} required minLength={3} maxLength={200} autoComplete="address-line1" data-testid="address-line1" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="City" error={fields.city}>
            <input className={inputClass} value={form.city} onChange={set("city")} required maxLength={120} autoComplete="address-level2" data-testid="address-city" />
          </Field>
          <Field label="PIN code" error={fields.pincode}>
            <input className={inputClass} value={form.pincode} onChange={set("pincode")} required inputMode="numeric" maxLength={6} pattern="[1-9][0-9]{5}" autoComplete="postal-code" data-testid="address-pincode" />
          </Field>
        </div>
        <Field label="State" error={fields.state}>
          <input className={inputClass} value={form.state} onChange={set("state")} maxLength={60} autoComplete="address-level1" />
        </Field>
        <details className="text-sm text-ink-700">
          <summary className="cursor-pointer font-medium">More (address line 2, area, landmark)</summary>
          <div className="mt-2 grid gap-3 sm:grid-cols-3">
            <Field label="Address line 2 (optional)">
              <input className={inputClass} value={form.addressLine2} onChange={set("addressLine2")} maxLength={200} autoComplete="address-line2" />
            </Field>
            <Field label="Area (optional)">
              <input className={inputClass} value={form.area} onChange={set("area")} maxLength={120} />
            </Field>
            <Field label="Landmark (optional)">
              <input className={inputClass} value={form.landmark} onChange={set("landmark")} maxLength={200} />
            </Field>
          </div>
        </details>
        <div className="flex items-center justify-between gap-2">
          {back}
          <Button type="submit" size="lg" disabled={busy} data-testid="address-continue">
            {busy ? "Saving…" : "Confirm address"}
          </Button>
        </div>
      </form>
    </StepCard>
  );
}

/* ----------------------------------------------------------- 3. map pin */

/** Owner brief 08-Nov-2026: the shop on the map before payment — current location or a dropped pin. */
function PinStep({ state, busy, fields, send, back }: { state: WizardState; busy: boolean; fields: Record<string, string>; send: Send; back: ReactNode }) {
  const [manual, setManual] = useState({ latitude: "", longitude: "" });
  const [problem, setProblem] = useState<string | null>(null);
  const start = state.location ? { latitude: Number(state.location.latitude), longitude: Number(state.location.longitude) } : null;
  const a = state.address;
  const [areaId, setAreaId] = useState<string | null>(null);

  async function save(latitude: number, longitude: number, address: string | null) {
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
      setProblem("Please enter the latitude and longitude as numbers, for example 18.5204 and 73.8567.");
      return;
    }
    setProblem(null);
    // Franchise brief 21-Nov-2026 §5.1: the confirmed area is saved first (it never blocks the location step).
    if (areaId) await wizardFetch("/api/shops/registration-draft/area", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ areaId }) }).catch(() => null);
    void send("/api/shops/registration-draft/location", { latitude, longitude, address });
  }

  return (
    <StepCard title="Mark your shop location on the map" intro="Search, use your current location, or drag the pin onto your shop's entrance, then confirm. Customers and riders use it to find you.">
      {a ? (
        <p className="text-sm text-ink-700" data-testid="pin-address">
          {a.addressLine1}, {a.city} {a.pincode}
        </p>
      ) : null}
      {problem || fields.location ? <Alert tone="danger">{problem ?? fields.location}</Alert> : null}
      <AreaPicker pincode={a?.pincode ?? null} latitude={start?.latitude ?? null} longitude={start?.longitude ?? null} value={areaId} onChange={setAreaId} />
      <MapPicker initialCoordinates={start} purpose="shop_registration" onConfirm={(result: MapPickerResult) => void save(result.latitude, result.longitude, result.formattedAddress || null)} />
      <details className="text-sm text-ink-700">
        <summary className="cursor-pointer">Map not loading? Enter the coordinates</summary>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save(Number(manual.latitude), Number(manual.longitude), null);
          }}
          className="mt-3 grid gap-3 sm:grid-cols-3"
        >
          <input className={inputClass} value={manual.latitude} onChange={(e) => setManual({ ...manual, latitude: e.target.value })} placeholder="Latitude" inputMode="decimal" required data-testid="pin-latitude" />
          <input className={inputClass} value={manual.longitude} onChange={(e) => setManual({ ...manual, longitude: e.target.value })} placeholder="Longitude" inputMode="decimal" required data-testid="pin-longitude" />
          <Button type="submit" disabled={busy} data-testid="pin-save">
            Save location
          </Button>
        </form>
      </details>
      <div className="flex items-center justify-between gap-2">{back}</div>
    </StepCard>
  );
}

/* ---------------------------------------------------------- 4. shop name */

/** Owner brief 08-Nov-2026: the shop name, pre-filled from the GST trade or legal name; type, phone and turnover (the fee). */
function ShopStep({
  state,
  busy,
  fields,
  send,
  changeEmail,
  back,
  lang,
}: {
  state: WizardState;
  busy: boolean;
  fields: Record<string, string>;
  send: Send;
  /** Opens the email screen to use another address (confirmed with an emailed code). */
  changeEmail: () => void;
  back: ReactNode;
  lang: Lang;
}) {
  const shopTypes = useShopTypes();
  const d = state.details;
  const p = state.prefill;
  const rule = state.feeRule;
  const [form, setForm] = useState({
    name: d?.name ?? p.shopName ?? "",
    phone: d?.phone ?? state.account?.mobile ?? "",
    shopType: d?.shopType ?? state.shopType ?? "",
    couponCode: d?.couponCode ?? "",
  });
  // The slab the owner picks; its turnover is sent as the slab's own limit (the last slab: just above the one before).
  const [slab, setSlab] = useState<number | null>(d?.annualTurnoverRupees != null && rule.enabled ? turnoverSlab(d.annualTurnoverRupees, rule) : null);
  // Owner, 25-Nov-2026: the mobile given at sign-in is shown, not asked again; "Change" opens the field.
  const signInMobile = state.account?.mobile ?? null;
  const [editPhone, setEditPhone] = useState(!signInMobile || (d?.phone != null && d.phone !== signInMobile));
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value });
  const turnoverFor = (n: number) => rule.slabs[n - 1]?.upToRupees ?? (n > 1 ? (rule.slabs[n - 2]?.upToRupees ?? 0) + 1 : 0);
  const blank = (v: string) => (v.trim() ? v.trim() : null);

  const licence = form.shopType ? mandatoryLicenceFor(form.shopType) : null;
  // DF-09: what the admin's rules ask of this shop type (the fixed licence list when the server sends none).
  const notices = form.shopType ? (state.documentNotices?.[form.shopType] ?? []) : [];

  function submit(event: FormEvent) {
    event.preventDefault();
    void send("/api/shops/registration-draft/details", {
      name: form.name,
      // The owner name and address come from their own steps; the email and referral code too.
      ownerName: null,
      phone: form.phone.trim(),
      email: null,
      shopType: form.shopType,
      categoryIds: d?.categoryIds ?? [],
      annualTurnoverRupees: rule.enabled && slab ? turnoverFor(slab) : null,
      couponCode: blank(form.couponCode),
      referralCode: null,
      employeeId: null,
    });
  }

  return (
    <StepCard title="Contact and shop details" intro={p.shopName ? "Your shop name is taken from your GST record — you can change it." : "The name customers will see, and how we reach you."}>
      <form onSubmit={submit} className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={<>Shop name{p.shopName && form.name === p.shopName ? <VerifiedFrom state={state} /> : null}</>} error={fields.name}>
            <input className={inputClass} value={form.name} onChange={set("name")} required minLength={2} maxLength={120} data-testid="shop-name" />
          </Field>
          {editPhone ? (
            <Field
              label="10-digit contact number"
              error={fields.phone}
              hint={signInMobile && form.phone !== signInMobile ? `Used as the shop's contact number only. You still sign in with +91 ${signInMobile}.` : undefined}
            >
              <input className={inputClass} value={form.phone} onChange={set("phone")} required inputMode="numeric" autoComplete="tel-national" maxLength={10} pattern="[6-9][0-9]{9}" data-testid="shop-phone" />
            </Field>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2 self-end rounded-lg border border-[var(--gk-line)] bg-white px-3 py-2 text-sm" data-testid="shop-phone-line">
              <span className="text-ink-700">
                Contact number: <strong className="text-ink-900">+91 {form.phone}</strong>
                <span className="block text-xs text-ink-500">The mobile you signed in with</span>
              </span>
              <button type="button" className="min-h-11 font-semibold text-kesari-700 underline" onClick={() => setEditPhone(true)} data-testid="change-shop-phone">
                Change
              </button>
            </div>
          )}
          <Field label="Shop category" error={fields.shopType}>
            <select className={inputClass} value={form.shopType} onChange={set("shopType")} required data-testid="shop-type">
              <option value="">Choose…</option>
              {shopTypes.map((t) => (
                <option key={t.key} value={t.key}>
                  {t.label}
                </option>
              ))}
            </select>
          </Field>
        </div>
        {notices.length > 0 ? (
          <div className="space-y-2" data-testid="licence-grace-notice">
            {notices.map((n) => (
              <Alert key={n.label} tone="warning">
                {tr(documentNoticeMessage(licence && n.label === licence.label.en ? tr(licence.label, lang) : n.label, n.level, state.licenceGraceDays), lang)}
              </Alert>
            ))}
          </div>
        ) : licence && !state.documentNotices ? (
          <div data-testid="licence-grace-notice">
            <Alert tone="warning">{tr(licenceNoticeMessage(licence, tr(licence.label, lang), state.licenceGraceDays), lang)}</Alert>
          </div>
        ) : null}
        {state.email.shop ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--gk-line)] bg-white px-3 py-1.5 text-sm" data-testid="shop-email-line">
            <p className="min-w-0 text-ink-600">
              Shop email: <strong className="break-all text-ink-900">{state.email.shop}</strong>
            </p>
            <button type="button" className="min-h-11 text-sm font-medium text-kesari-700 underline" onClick={changeEmail}>
              Change
            </button>
          </div>
        ) : null}
        {rule.enabled ? (
          <fieldset>
            <legend className="mb-1 text-sm font-medium text-ink-700">Annual turnover — sets your yearly registration fee</legend>
            {fields.annualTurnover ? <p className="mb-1 text-sm text-red-700">{fields.annualTurnover}</p> : null}
            <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" data-testid="turnover-slabs">
              {rule.slabs.map((s, i) => {
                const n = i + 1;
                return (
                  <button
                    key={n}
                    type="button"
                    role="radio"
                    aria-checked={slab === n}
                    onClick={() => setSlab(n)}
                    className={`rounded-xl border px-3 py-1.5 text-left ${slab === n ? "border-kesari-600 bg-kesari-50" : "border-[var(--gk-line)] bg-white"}`}
                  >
                    <span className="block text-sm font-semibold text-ink-900">{turnoverSlabLabel(n, rule)}</span>
                    <span className="block text-xs text-ink-700">Fee {formatRupeesIndian(Math.round(s.feePaise / 100))} + GST</span>
                  </button>
                );
              })}
            </div>
          </fieldset>
        ) : null}
        <details className="text-sm text-ink-700">
          <summary className="cursor-pointer font-medium">Coupon code (optional)</summary>
          <div className="mt-2 grid gap-3 sm:grid-cols-2">
            <Field label="Coupon code (optional)" error={fields.couponCode}>
              <input className={`${inputClass} uppercase`} value={form.couponCode} onChange={set("couponCode")} maxLength={40} />
            </Field>
          </div>
        </details>
        <div className="flex items-center justify-between gap-2">
          {back}
          <Button type="submit" size="lg" disabled={busy || (rule.enabled && slab === null)} data-testid="shop-continue">
            {busy ? "Saving…" : "Continue to payment"}
          </Button>
        </div>
      </form>
    </StepCard>
  );
}

/* ---------------------------------------------------------- 6. live */

/** Owner brief 08-Nov-2026: the words after a successful payment, and Add Products right below them. */
/** A file download, so a plain link. */
const PRODUCT_TEMPLATE_URL = "/api/v1/product-imports/template";

/** Owner, 02-Dec-2026: skip the product upload for now and finish — the shop is already live. */
function SkipProductsButton({ busy, lang, onSkip }: { busy: boolean; lang: Lang; onSkip: () => void }) {
  return (
    <div className="space-y-1 border-t border-[var(--gk-line)] pt-3" data-testid="skip-products">
      <Button type="button" variant="ghost" size="lg" className="w-full" disabled={busy} onClick={onSkip} data-testid="skip-products-go-live">
        {tr({ en: "Skip product upload for now — keep my shop live", hi: "अभी उत्पाद अपलोड छोड़ें — दुकान लाइव रखें", mr: "उत्पादने आत्ता अपलोड करणे वगळा — दुकान लाइव्ह ठेवा" }, lang)}
      </Button>
      <p className="text-center text-xs text-ink-600">
        {tr({ en: "You can add products later from My shop → Products. Customers can order once products are listed.", hi: "आप बाद में मेरी दुकान → उत्पाद से उत्पाद जोड़ सकते हैं। उत्पाद सूचीबद्ध होने पर ग्राहक ऑर्डर कर सकते हैं।", mr: "तुम्ही नंतर माझे दुकान → उत्पादने मधून उत्पादने जोडू शकता. उत्पादने सूचीबद्ध झाल्यावर ग्राहक ऑर्डर देऊ शकतात." }, lang)}
      </p>
    </div>
  );
}

function LiveStep({ state, addProducts, lang, skip }: { state: WizardState; addProducts: () => void; lang: Lang; skip?: ReactNode }) {
  const [template, setTemplate] = useState(false);
  const choice = "inline-flex min-h-11 items-center justify-center rounded-lg px-4 text-sm font-medium";
  return (
    <StepCard title={`🎉 ${state.shop!.name} is live`}>
      <Alert tone="success">
        <strong data-testid="onboarding-complete">{tr({ en: "Your onboarding is complete and your shop is live for accepting orders.", hi: "आपकी ऑनबोर्डिंग पूरी हो गई है और आपकी दुकान ऑर्डर लेने के लिए लाइव है।", mr: "तुमचे ऑनबोर्डिंग पूर्ण झाले आहे आणि तुमचे दुकान ऑर्डर घेण्यासाठी लाइव्ह आहे." }, lang)}</strong>
        {state.shop?.registrationNumber ? <span className="block text-sm">Shop ID {state.shop.registrationNumber} — we&apos;ve emailed you the same.</span> : null}
      </Alert>
      <p className="text-sm text-ink-900" data-testid="add-products-prompt">
        {tr({ en: "Add your products so customers can select them and place orders with you. How would you like to add them?", hi: "अपने उत्पाद जोड़ें ताकि ग्राहक उन्हें चुनकर आपको ऑर्डर दे सकें। आप उन्हें कैसे जोड़ना चाहेंगे?", mr: "तुमची उत्पादने जोडा, म्हणजे ग्राहक ती निवडून तुमच्याकडे ऑर्डर देऊ शकतील. ती कशी जोडायची आहेत?" }, lang)}
      </p>
      <div className="grid gap-2 sm:grid-cols-2">
        <Button type="button" size="lg" onClick={addProducts} data-testid="add-products">
          {tr({ en: "Add products manually", hi: "उत्पाद स्वयं जोड़ें", mr: "उत्पादने स्वतः जोडा" }, lang)}
        </Button>
        <Button type="button" size="lg" variant="secondary" aria-expanded={template} onClick={() => setTemplate(true)} data-testid="add-products-template">
          {tr({ en: "Upload using template", hi: "टेम्पलेट से अपलोड करें", mr: "टेम्पलेट वापरून अपलोड करा" }, lang)}
        </Button>
      </div>
      {template ? (
        <div className="space-y-2 rounded-xl border border-[var(--gk-line)] p-3" data-testid="template-choice">
          <p className="text-sm text-ink-700">{tr({ en: "Download the template, fill in your products, then upload the file.", hi: "टेम्पलेट डाउनलोड करें, अपने उत्पाद भरें, फिर फ़ाइल अपलोड करें।", mr: "टेम्पलेट डाउनलोड करा, तुमची उत्पादने भरा, मग फाइल अपलोड करा." }, lang)}</p>
          <div className="grid gap-2 sm:grid-cols-2">
            <a href={PRODUCT_TEMPLATE_URL} className={`${choice} bg-kesari-600 text-white`} data-testid="download-product-template">
              {tr({ en: "Download product template", hi: "उत्पाद टेम्पलेट डाउनलोड करें", mr: "उत्पादन टेम्पलेट डाउनलोड करा" }, lang)}
            </a>
            <Link href="/shop/product-import" className={`${choice} border border-cream-200 text-ink-700`} data-testid="upload-product-file">
              {tr({ en: "Upload filled file", hi: "भरी हुई फ़ाइल अपलोड करें", mr: "भरलेली फाइल अपलोड करा" }, lang)}
            </Link>
          </div>
        </div>
      ) : null}
      {skip}
      <p className="text-xs text-ink-600">
        Upload the Shop Act and other licences on{" "}
        <Link href="/shop/documents" className="underline">
          Documents
        </Link>{" "}
        whenever you are ready.
      </p>
    </StepCard>
  );
}

/* ------------------------------------------------- after approval: map pin */

/** The shop's address as saved on the shop (PATCH /api/shops/{id}), corrected on the location step. */
interface ShopAddress {
  addressLine1: string;
  addressLine2: string | null;
  area: string | null;
  landmark: string | null;
  city: string;
  pincode: string;
}

/**
 * Step 8, after payment (owner brief 30 Oct 2026): the shop's address — filled in from step 5, to
 * check or correct — and its map pin, saved on the shop together.
 */
function ShopLocationStep({
  title,
  initial,
  address,
  busy,
  fields,
  save,
}: {
  title: string;
  initial: { latitude: string; longitude: string } | null;
  address: Details | null;
  busy: boolean;
  fields: Record<string, string>;
  save: (latitude: number, longitude: number, address: ShopAddress) => void;
}) {
  const [manual, setManual] = useState({ latitude: "", longitude: "" });
  const [form, setForm] = useState({
    addressLine1: address?.addressLine1 ?? "",
    addressLine2: address?.addressLine2 ?? "",
    area: address?.area ?? "",
    landmark: address?.landmark ?? "",
    city: address?.city ?? "",
    pincode: address?.pincode ?? "",
  });
  const [problem, setProblem] = useState<string | null>(null);
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value });
  const start = initial ? { latitude: Number(initial.latitude), longitude: Number(initial.longitude) } : null;

  function saveWith(latitude: number, longitude: number) {
    if (form.addressLine1.trim().length < 3 || form.city.trim().length < 2 || !/^[1-9]\d{5}$/.test(form.pincode.trim())) {
      setProblem("Please fill in the address, city and a 6-digit PIN code first.");
      return;
    }
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
      setProblem("Please enter the latitude and longitude as numbers, for example 18.5204 and 73.8567.");
      return;
    }
    setProblem(null);
    const blank = (v: string) => (v.trim() ? v.trim() : null);
    save(latitude, longitude, {
      addressLine1: form.addressLine1.trim(),
      addressLine2: blank(form.addressLine2),
      area: blank(form.area),
      landmark: blank(form.landmark),
      city: form.city.trim(),
      pincode: form.pincode.trim(),
    });
  }

  return (
    <StepCard title={title} intro="Check your shop's address, then search or drag the pin onto your shop's entrance and confirm. Customers and riders use them to find you.">
      <div className="grid gap-3 sm:grid-cols-2" data-testid="location-address">
        <Field label="Shop address" error={fields.addressLine1}>
          <input className={inputClass} value={form.addressLine1} onChange={set("addressLine1")} required maxLength={200} autoComplete="address-line1" />
        </Field>
        <Field label="Address line 2 (optional)" error={fields.addressLine2}>
          <input className={inputClass} value={form.addressLine2} onChange={set("addressLine2")} maxLength={200} autoComplete="address-line2" />
        </Field>
        <Field label="Area (optional)" error={fields.area}>
          <input className={inputClass} value={form.area} onChange={set("area")} maxLength={120} />
        </Field>
        <Field label="Landmark (optional)" error={fields.landmark}>
          <input className={inputClass} value={form.landmark} onChange={set("landmark")} maxLength={200} />
        </Field>
        <Field label="City" error={fields.city}>
          <input className={inputClass} value={form.city} onChange={set("city")} required maxLength={120} autoComplete="address-level2" />
        </Field>
        <Field label="PIN code" error={fields.pincode}>
          <input className={inputClass} value={form.pincode} onChange={set("pincode")} required inputMode="numeric" maxLength={6} pattern="[1-9][0-9]{5}" autoComplete="postal-code" />
        </Field>
      </div>
      {problem ? <Alert tone="danger">{problem}</Alert> : null}
      <MapPicker initialCoordinates={start} purpose="shop_registration" onConfirm={(result: MapPickerResult) => saveWith(result.latitude, result.longitude)} />
      <details className="text-sm text-ink-700">
        <summary className="cursor-pointer">Map not loading? Enter the coordinates</summary>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            saveWith(Number(manual.latitude), Number(manual.longitude));
          }}
          className="mt-3 grid gap-3 sm:grid-cols-3"
        >
          <input className={inputClass} value={manual.latitude} onChange={(e) => setManual({ ...manual, latitude: e.target.value })} placeholder="Latitude" inputMode="decimal" required />
          <input className={inputClass} value={manual.longitude} onChange={(e) => setManual({ ...manual, longitude: e.target.value })} placeholder="Longitude" inputMode="decimal" required />
          <Button type="submit" disabled={busy}>
            Save address and location
          </Button>
        </form>
      </details>
    </StepCard>
  );
}

/* ----------------------------------------------- after approval: categories */

function ShopCategoryStep({
  shopId,
  busy,
  fields,
  send,
  initialCategories,
  initial,
  onSaved,
}: {
  shopId: string;
  busy: boolean;
  fields: Record<string, string>;
  send: Send;
  initialCategories?: PickerCategory[];
  initial: string[];
  /** On to the products once the categories are saved. */
  onSaved: () => void;
}) {
  const [categoryIds, setCategoryIds] = useState<string[]>(initial);
  return (
    <StepCard title="7. What does your shop sell?" intro="Pick your shop's categories — customers find you under them. Then add your products.">
      <ShopCategoryPicker value={categoryIds} onChange={setCategoryIds} error={fields.categoryIds ?? null} initialCategories={initialCategories} />
      <Button
        type="button"
        size="lg"
        className="w-full"
        disabled={busy || categoryIds.length === 0}
        onClick={async () => {
          if (await send(`/api/shops/${shopId}/categories`, { categoryIds }, "PUT")) onSaved();
        }}
      >
        {busy ? "Saving…" : "Save and add products"}
      </Button>
    </StepCard>
  );
}

/* ------------------------------------------------------------- Review/pay */

function ReviewStep({ state, busy, send, goTo }: { state: WizardState; busy: boolean; send: Send; goTo: (s: Step) => void }) {
  const d = state.details!;
  const docs = state.documents;
  const rule = state.feeRule;
  const names = (list: string[]) => list.map((t) => SELLER_DOC_LABELS[t as SellerDocType] ?? t).join(", ");
  const slab = rule.enabled && d.annualTurnoverRupees != null ? turnoverSlab(d.annualTurnoverRupees, rule) : null;
  // step null: the row cannot be changed here (owner, 26-Nov-2026: an entered referral code is fixed).
  const row = (label: string, value: ReactNode, step: Step | null, action = "Change") => (
    <div className="flex items-start justify-between gap-3 border-b border-cream-100 py-1 last:border-0">
      <div className="min-w-0">
        <p className="text-xs text-ink-500">{label}</p>
        <div className="text-sm text-ink-900">{value}</div>
      </div>
      {step ? (
        <button type="button" className="min-h-11 text-sm text-kesari-700 underline" onClick={() => goTo(step)}>
          {action}
        </button>
      ) : null}
    </div>
  );
  const identity = state.route === "PAN_ONLY" ? state.pan : state.gstin;
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [acceptUndertaking, setAcceptUndertaking] = useState(false);
  return (
    <StepCard title="Payment" intro="Check your details, then continue to pay the registration fee by UPI or card.">
      <div>
        {row(state.route === "PAN_ONLY" ? "PAN (no GST)" : "GSTIN", identity ? <StatusLine check={{ ...identity, message: null }} /> : "—", "IDENTITY")}
        {state.referral.code
          ? row(
              "Referral code",
              <span data-testid="review-referral-locked">
                {state.referral.code} <span className="text-xs text-ink-500">· fixed; only GoKesari admin can change it</span>
              </span>,
              null,
            )
          : row("Referral code", "None", "REFERRAL", "Add")}
        {row("Owner", d.ownerName, state.prefill.ownerName ? "IDENTITY" : "OWNER")}
        {row("Shop address", `${d.addressLine1}, ${d.city} ${d.pincode}`, "ADDRESS")}
        {row("Map pin", state.location ? "Placed" : "—", "PIN")}
        {row("Shop", `${d.name} · ${state.email.shop ?? ""}`, "SHOP")}
        {slab ? row("Turnover", `${turnoverSlabLabel(slab, rule)} — fee ${formatRupeesIndian(Math.round(rule.slabs[slab - 1].feePaise / 100))} + GST`, "SHOP") : null}
      </div>
      {!docs.canSubmit ? (
        <Alert tone="warning" title="Your GST or PAN is not verified">
          Go back to the GST / PAN step and verify your {state.route === "PAN_ONLY" ? "PAN" : "GSTIN"} again.
        </Alert>
      ) : docs.needsTeamApproval ? (
        <Alert tone="info">{`After payment your shop waits for admin approval: ${names(docs.missing)} is not verified yet.`}</Alert>
      ) : (
        <Alert tone="success">Your {state.route === "PAN_ONLY" ? "PAN" : "GSTIN"} is verified: your shop goes live as soon as the payment is confirmed.</Alert>
      )}
      <WhatYouPay state={state} slab={slab} />
      {/* docs/seller-undertaking-2026-11: both unticked; the server refuses the submit unless both are true. */}
      <div className="space-y-2 text-sm text-ink-700">
        {state.agreementsEnabled ? (
          <p className="text-xs text-ink-600" data-testid="terms-in-agreements">
            You will read and sign the Seller agreements (with the Seller Terms, Terms &amp; Conditions and Privacy Policy) with an OTP in the next steps, before paying.
          </p>
        ) : (
        <label className="flex items-start gap-3">
          <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0" checked={acceptTerms} onChange={(e) => setAcceptTerms(e.target.checked)} data-testid="accept-seller-terms" />
          <span>
            {SELLER_TERMS_ACCEPT_TEXT}:{" "}
            <a href="/legal/seller-terms" target="_blank" rel="noopener" className="underline">Seller Terms</a>,{" "}
            <a href="/legal/terms" target="_blank" rel="noopener" className="underline">Terms &amp; Conditions</a>,{" "}
            <a href="/legal/privacy-policy" target="_blank" rel="noopener" className="underline">Privacy Policy</a>.
          </span>
        </label>
        )}
        <label className="flex items-start gap-3">
          <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0" checked={acceptUndertaking} onChange={(e) => setAcceptUndertaking(e.target.checked)} data-testid="accept-seller-undertaking" />
          <span>{SELLER_UNDERTAKING_PROMISE}</span>
        </label>
        <details className="ml-8 text-xs text-ink-600">
          <summary className="cursor-pointer underline">{SELLER_UNDERTAKING_TITLE} (version {SELLER_UNDERTAKING_VERSION}) — read in full</summary>
          <SellerUndertakingClauses className="mt-1 list-decimal space-y-1 pl-5" />
        </details>
      </div>
      <Button
        type="button"
        size="lg"
        className="w-full"
        disabled={busy || !docs.canSubmit || (!acceptTerms && !state.agreementsEnabled) || !acceptUndertaking}
        onClick={() => void send("/api/shops/registration-draft/submit", { acceptSellerTerms: acceptTerms, acceptUndertaking })}
        data-testid="create-and-pay"
      >
        {busy ? "Creating your shop…" : "Create my shop and pay"}
      </Button>
    </StepCard>
  );
}

/* --------------------------------------------------- 2. shop email (0120) */

function EmailStep({ state, busy, fields, send, back }: { state: WizardState; busy: boolean; fields: Record<string, string>; send: Send; back: ReactNode }) {
  const account = state.email.account;
  const [choice, setChoice] = useState<"account" | "other" | null>(state.email.shop && state.email.shop !== account ? "other" : account ? null : "other");
  const [email, setEmail] = useState(state.email.shop && state.email.shop !== account ? state.email.shop : "");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function sendCode() {
    setSending(true);
    setError(null);
    const response = await wizardFetch("/api/shops/registration-draft/email", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email }),
    }).catch(() => null);
    const payload = await response?.json().catch(() => null);
    setSending(false);
    if (!response?.ok) {
      setError(payload?.error?.message ?? "Could not send the code. Please try again.");
      return;
    }
    setSentTo(payload?.codeSent?.maskedEmail ?? email);
  }

  return (
    <StepCard title="2. Email for your shop" intro="Orders, payouts and GoKesari notices for your shop go to this email.">
      {account ? (
        <div className="grid gap-2" role="radiogroup" aria-label="Email for your shop">
          <button
            type="button"
            role="radio"
            aria-checked={choice === "account"}
            onClick={() => setChoice("account")}
            className={`rounded-xl border p-3 text-left ${choice === "account" ? "border-kesari-600 bg-kesari-50" : "border-[var(--gk-line)] bg-white"}`}
          >
            <span className="block text-sm font-semibold text-ink-900">Use {account}</span>
            <span className="block text-xs text-ink-600">The email you signed in with — nothing more to confirm.</span>
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={choice === "other"}
            onClick={() => setChoice("other")}
            className={`rounded-xl border p-3 text-left ${choice === "other" ? "border-kesari-600 bg-kesari-50" : "border-[var(--gk-line)] bg-white"}`}
          >
            <span className="block text-sm font-semibold text-ink-900">Use a different email for the shop</span>
            <span className="block text-xs text-ink-600">We&apos;ll email a code to confirm it.</span>
          </button>
        </div>
      ) : null}
      {choice === "account" ? (
        <Button type="button" size="lg" className="w-full" disabled={busy} onClick={() => void send("/api/shops/registration-draft/email", { useAccount: true })}>
          {busy ? "Saving…" : "Continue with this email"}
        </Button>
      ) : null}
      {choice === "other" ? (
        <div className="space-y-3">
          {error ? <Alert tone="danger">{error}</Alert> : null}
          <Field label="Shop email" error={fields.email}>
            <input
              className={inputClass}
              type="email"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                setSentTo(null);
              }}
              autoComplete="email"
              placeholder="shop@example.com"
              data-testid="wizard-shop-email"
            />
          </Field>
          {sentTo ? (
            <form
              className="space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                void send("/api/shops/registration-draft/email", { email, code });
              }}
            >
              <p className="text-sm text-ink-700">
                We emailed a code to <strong>{sentTo}</strong>.
              </p>
              <Field label="Code from the email" error={fields.code}>
                <input
                  className={`${inputClass} font-mono text-lg tracking-[0.4em]`}
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={8}
                  data-testid="wizard-shop-email-code"
                />
              </Field>
              <Button type="submit" size="lg" className="w-full" disabled={busy || code.length < 4}>
                {busy ? "Checking…" : "Confirm email and continue"}
              </Button>
              <button type="button" className="text-sm text-kesari-700 underline" disabled={sending} onClick={() => void sendCode()}>
                Send the code again
              </button>
            </form>
          ) : (
            <Button type="button" size="lg" className="w-full" disabled={sending || !email.includes("@")} onClick={() => void sendCode()}>
              {sending ? "Sending…" : "Email me a code"}
            </Button>
          )}
        </div>
      ) : null}
      <div className="flex items-center justify-between gap-2">{back}</div>
    </StepCard>
  );
}

/**
 * "What you pay" before payment (onboarding Phase B, G11; owner 05-Nov-2026: the fee is yearly):
 * the fee and GST, that it renews, and what happens to payouts — no surprise after paying.
 */
function WhatYouPay({ state, slab }: { state: WizardState; slab: number | null }) {
  const rule = state.feeRule;
  const feePaise = slab ? rule.slabs[slab - 1]?.feePaise : null;
  return (
    <div className="rounded-xl border border-kesari-100 bg-kesari-50 p-3 text-sm text-ink-700" data-testid="what-you-pay">
      <p className="font-semibold text-ink-900">What you pay</p>
      <ul className="mt-1 list-disc space-y-0.5 pl-5">
        <li>
          Registration fee{feePaise != null ? <> {formatRupeesIndian(Math.round(feePaise / 100))} + GST</> : null} — covers {state.membershipMonths} months, then
          renews every year. You see the exact total, with any coupon, on the payment page.
        </li>
        <li>Commission on orders as in the Seller Terms — nothing is charged until you get orders.</li>
        <li>Payouts go to your bank account once it is added and verified (you add it after your shop is live).</li>
      </ul>
      <Link href="/legal/seller-terms" className="mt-1 inline-block font-medium text-kesari-800 underline">
        Seller Terms
      </Link>
    </div>
  );
}
