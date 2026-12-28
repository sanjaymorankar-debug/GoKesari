/**
 * The one entry point the onboarding flows use:
 *
 *   verifyDocument(docType, number, extraFields)
 *     -> { status, matchedName, rawRef, validUntil, providerId, record, errorCode }
 *
 * It picks the configured adapter (KYC_PROVIDER), enforces the
 * sandbox/production pairing (kycConfigProblem in lib/env.ts), and turns the
 * vendor's answer — or its failure — into a SellerVerificationStatus. It
 * never throws for a vendor problem: a down or misconfigured vendor yields
 * PENDING with an errorCode, so a seller is never failed for our outage.
 *
 * Status here reflects the document alone. Name matching and cross-document
 * checks (Part 3) may move a VERIFIED result to MANUAL_REVIEW.
 */
import type { SellerDocType, SellerVerificationStatus } from "@/lib/kyc/doc-formats";
import { getEnv, isProductionSite, kycConfigProblem } from "@/lib/env";

import { cashfreeVerificationConfig } from "@/server/payments/cashfree-verification";
import { getRule } from "@/server/services/settings";

import { createCashfreeAdapter } from "./adapters/cashfree";
import { createGridlinesAdapter, GRIDLINES_BASE_URL } from "./adapters/gridlines";
import { createMockAdapter } from "./adapters/mock";
import { createSandboxCoAdapter, SANDBOX_CO_BASE_URLS } from "./adapters/sandbox-co";
import type { KycHttpOptions } from "./http";
import {
  KycConfigError,
  KycUnavailableError,
  type DigilockerAdapter,
  type KycAdapter,
  type KycProviderId,
  type ProviderOutcome,
  type SourceRecord,
  type VerifyExtraFields,
} from "./types";

export * from "./types";

export interface VerifyDocumentResult {
  status: SellerVerificationStatus;
  /** Name on the government record, if one was returned. */
  matchedName: string | null;
  /** Vendor's request/reference id — for support tickets and audit, never the raw response. */
  rawRef: string | null;
  /** YYYY-MM-DD, for documents that expire (FSSAI, some Shop Act certificates). */
  validUntil: string | null;
  providerId: KycProviderId;
  /** Normalised fields for the flows and the reviewer; null when nothing was found. */
  record: SourceRecord | null;
  /** Why the result is PENDING / MANUAL_REVIEW / FAILED, as a short code. */
  errorCode: string | null;
}

let adapterOverride: KycAdapter | null = null;

/** Tests only: route verification through a given adapter. Pass null to restore. */
export function setKycAdapterForTests(adapter: KycAdapter | null): void {
  adapterOverride = adapter;
}

function httpOptions(): KycHttpOptions {
  return { timeoutMs: getEnv().KYC_TIMEOUT_MS, retries: 2, backoffMs: 500 };
}

export function getKycAdapter(): KycAdapter {
  if (adapterOverride) return adapterOverride;
  const env = getEnv();
  const problem = kycConfigProblem(env);
  if (problem) throw new KycConfigError("environment_mismatch", problem);

  switch (env.KYC_PROVIDER) {
    case "mock":
      return createMockAdapter();
    case "gridlines":
      return createGridlinesAdapter(env.GRIDLINES_API_KEY!, httpOptions(), env.GRIDLINES_BASE_URL ?? GRIDLINES_BASE_URL);
    case "sandboxco":
      return createSandboxCoAdapter(
        {
          apiKey: env.SANDBOX_CO_API_KEY!,
          apiSecret: env.SANDBOX_CO_API_SECRET!,
          baseUrl: env.SANDBOX_CO_BASE_URL ?? SANDBOX_CO_BASE_URLS[env.KYC_ENV],
        },
        httpOptions(),
      );
    case "idfy":
      throw new KycConfigError("not_configured", "The IDfy adapter has not been built yet; use KYC_PROVIDER=sandboxco, gridlines or mock.");
  }
}

/**
 * Which vendor checks a document. FSSAI goes to Cashfree (rule sellerVerification.fssaiProvider) because
 * Sandbox.co.in has no FSSAI lookup; PAN, GSTIN and Udyam go to Cashfree when listed in
 * sellerVerification.cashfreeDocTypes (owner, 12-Dec-2026). Not with the mock (local work and tests keep its
 * scenarios), and only once the Cashfree Verification keys are set: until then the document stays with
 * KYC_PROVIDER's vendor (for FSSAI that means manual review, as before).
 */
export async function adapterFor(docType: SellerDocType): Promise<KycAdapter> {
  if (!adapterOverride && getEnv().KYC_PROVIDER !== "mock") {
    const rule = await getRule("sellerVerification");
    if (docType === "FSSAI" && rule.fssaiProvider === "gridlines") {
      const env = getEnv();
      const problem = gridlinesProblem();
      if (problem) throw new KycConfigError(env.GRIDLINES_API_KEY ? "environment_mismatch" : "not_configured", problem);
      return createGridlinesAdapter(env.GRIDLINES_API_KEY!, httpOptions(), env.GRIDLINES_BASE_URL ?? GRIDLINES_BASE_URL);
    }
    const wantsCashfree =
      docType === "FSSAI"
        ? rule.fssaiProvider === "cashfree"
        : (rule.cashfreeDocTypes as readonly string[]).includes(docType);
    if (wantsCashfree) {
      // Owner 23-Dec-2026: all checks through Cashfree. No keys → the document waits for an admin, never another vendor.
      const config = cashfreeVerificationConfig();
      if (!config) throw new KycConfigError("not_configured", "CASHFREE_VERIFICATION_CLIENT_ID / _CLIENT_SECRET are not set on this site.");
      return createCashfreeAdapter(config, httpOptions());
    }
  }
  return getKycAdapter();
}

/** Why Gridlines can't be used on this site, or null: the same key and site pairing as KYC_PROVIDER=gridlines. */
function gridlinesProblem(): string | null {
  return kycConfigProblem({ ...getEnv(), KYC_PROVIDER: "gridlines" });
}

export type FssaiVendorId = "cashfree" | "gridlines";

/** The vendors an admin may choose for the online FSSAI check, and whether this site is set up for each. */
export function fssaiVendors(): { id: FssaiVendorId; label: string; ready: boolean }[] {
  return [
    { id: "cashfree", label: "Cashfree", ready: cashfreeVerificationConfig() !== null },
    { id: "gridlines", label: "Gridlines", ready: gridlinesProblem() === null },
  ];
}

/** FSSAI checks on hold: rule sellerVerification.fssaiProvider "off" (tests' adapter override still checks). */
export async function fssaiCheckOnHold(): Promise<boolean> {
  if (adapterOverride) return false;
  return (await getRule("sellerVerification")).fssaiProvider === "off";
}

/** The Cashfree adapter with this site's Verification keys; not_configured when they are not set. */
function cashfreeAdapterOrThrow(): KycAdapter {
  const config = cashfreeVerificationConfig();
  if (!config) throw new KycConfigError("not_configured", "CASHFREE_VERIFICATION_CLIENT_ID / _CLIENT_SECRET are not set on this site.");
  return createCashfreeAdapter(config, httpOptions());
}

let digilockerOverride: DigilockerAdapter | null = null;

/** Tests only: route DigiLocker through a given adapter. Pass null to restore. */
export function setDigilockerAdapterForTests(adapter: DigilockerAdapter | null): void {
  digilockerOverride = adapter;
}

/**
 * The DigiLocker half for the rider Aadhaar check. `source` is rule
 * riderVerification.digilockerProvider: "cashfree" (default since 23-Dec-2026)
 * uses Cashfree's DigiLocker API with the Verification Suite keys (keys not set
 * → null, the check waits for an admin); "kyc_provider" uses KYC_PROVIDER's
 * adapter (Sandbox.co.in has DigiLocker; Gridlines has none → null); "mock"
 * uses the local fake consent page — refused on gokesari.com, so a test
 * setting can't leak into production.
 */
export function getDigilockerAdapter(source: "cashfree" | "kyc_provider" | "mock"): { providerId: KycProviderId; adapter: DigilockerAdapter | null } {
  if (digilockerOverride) return { providerId: source === "cashfree" ? "cashfree" : getEnv().KYC_PROVIDER, adapter: digilockerOverride };
  if (source === "cashfree") {
    const config = cashfreeVerificationConfig();
    return { providerId: "cashfree", adapter: config ? createCashfreeAdapter(config, httpOptions()).digilocker ?? null : null };
  }
  if (source === "mock") {
    if (isProductionSite()) {
      throw new KycConfigError("environment_mismatch", "The DigiLocker mock is not allowed on the production site.");
    }
    return { providerId: "mock", adapter: createMockAdapter().digilocker ?? null };
  }
  const adapter = getKycAdapter();
  return { providerId: adapter.id, adapter: adapter.digilocker ?? null };
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

/** Maps a vendor answer onto a document status, before any name matching. */
export function statusFromOutcome(outcome: ProviderOutcome, onDate = today()): {
  status: SellerVerificationStatus;
  errorCode: string | null;
} {
  if (outcome.kind === "not_found") return { status: "FAILED", errorCode: "not_found_at_source" };
  if (outcome.kind === "unsupported") return { status: "MANUAL_REVIEW", errorCode: "vendor_unsupported" };

  const { docStatus, validUntil } = outcome.record;
  if (docStatus === "expired" || (validUntil && validUntil < onDate)) {
    return { status: "EXPIRED", errorCode: "document_expired" };
  }
  // The source gave no inactive reason but flags the licence as not in force.
  if (outcome.record.activeConfirmed === false && docStatus === "unknown") return { status: "FAILED", errorCode: "document_inactive" };
  if (docStatus === "active") return { status: "VERIFIED", errorCode: null };
  if (docStatus === "unknown") return { status: "MANUAL_REVIEW", errorCode: "source_status_unknown" };
  return { status: "FAILED", errorCode: `document_${docStatus}` };
}

export async function verifyDocument(
  docType: SellerDocType,
  number: string,
  extra: VerifyExtraFields,
  idempotencyKey: string,
  /**
   * docs/identity-verification-2026-11: "mock" checks with the in-process mock whatever KYC_PROVIDER says
   * (the identity check off production never calls a real vendor). Tests' setKycAdapterForTests still wins.
   */
  options: { source?: "cashfree" | "kyc_provider" | "mock" } = {},
): Promise<VerifyDocumentResult> {
  let providerId: KycProviderId = options.source === "mock" ? "mock" : options.source === "cashfree" ? "cashfree" : getEnv().KYC_PROVIDER;
  if (docType === "FSSAI" && (await fssaiCheckOnHold())) {
    // Owner, 23-Dec-2026: FSSAI on hold (rule sellerVerification.fssaiProvider "off"). No vendor call; an admin decides.
    return { status: "MANUAL_REVIEW", matchedName: null, rawRef: null, validUntil: null, providerId, record: null, errorCode: "fssai_check_on_hold" };
  }
  try {
    const adapter =
      adapterOverride
        ? await adapterFor(docType)
        : options.source === "mock"
          ? createMockAdapter()
          : options.source === "cashfree"
            ? cashfreeAdapterOrThrow()
            : await adapterFor(docType);
    providerId = adapter.id;
    const outcome = await adapter.verify({ docType, number, extra, idempotencyKey });
    const { status, errorCode } = statusFromOutcome(outcome);
    const record = outcome.kind === "found" ? outcome.record : null;
    return {
      status,
      matchedName: record?.name ?? null,
      rawRef: outcome.kind === "unsupported" ? null : outcome.providerRef,
      validUntil: record?.validUntil ?? null,
      providerId,
      record,
      errorCode,
    };
  } catch (error) {
    const base = { matchedName: null, rawRef: null, validUntil: null, providerId, record: null };
    if (error instanceof KycUnavailableError) {
      return { ...base, status: "PENDING", errorCode: `vendor_${error.code}` };
    }
    if (error instanceof KycConfigError) {
      // A response we can't read needs a person; a bad key or wrong
      // environment needs an admin to fix settings, then a re-check.
      const status = error.code === "unexpected_response" ? "MANUAL_REVIEW" : "PENDING";
      console.error(`[kyc] ${providerId} ${docType}: ${error.code} — ${error.message}`);
      return { ...base, status, errorCode: `config_${error.code}${error.vendorCode ? `:${error.vendorCode}` : ""}` };
    }
    throw error;
  }
}
