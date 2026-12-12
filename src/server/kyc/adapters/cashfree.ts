/**
 * Cashfree Verification Suite (Secure ID) adapter.
 *   FSSAI licences since 21-Nov-2026 (rule sellerVerification.fssaiProvider = "cashfree"): Sandbox.co.in has no
 *   FSSAI lookup. PAN, GSTIN and Udyam since 12-Dec-2026 (owner: "move KYC and FSSAI to Cashfree"), each one only
 *   when listed in rule sellerVerification.cashfreeDocTypes; Shop Act is "unsupported" here.
 * Paths (Cashfree OpenAPI vrsv2.yaml, version 2023-12-18):
 *   POST /verification/pan    { pan, name? }                     → valid, registered_name, type, name_match_score
 *   POST /verification/gstin  { GSTIN, business_name? }          → valid, legal_name_of_business, gst_in_status …
 *   POST /verification/udyam  { verification_id, udyam }        → status SUCCESS | UDYAM_NOT_FOUND | UDYAM_IS_CANCELLED
 *
 *   POST {https://api.cashfree.com | https://sandbox.cashfree.com}/verification/fssai
 *   headers  x-client-id, x-client-secret, x-cf-signature (when CASHFREE_VERIFICATION_PUBLIC_KEY is set)
 *   body     { verification_id, fssai_number }
 *   200      status "VALID" (+ business_name, license_type, license_active_flag,
 *            address, state, pincode …) or "INVALID" (no such licence)
 *
 * Cashfree returns no expiry date: an active licence comes back with
 * activeConfirmed instead of validUntil, and verified licences are re-checked
 * every sellerVerification.fssaiRecheckDays (seller-verification-jobs.ts).
 *
 * Keys and two-factor authentication: payments/cashfree-verification.ts.
 * Sandbox test numbers (docs.cashfree.com, "Data to test integration"):
 * 10121002000677 valid licence, 20121002000678 valid registration,
 * 99121002000679 invalid.
 *
 * Neither the keys nor the licence number are ever logged.
 */
import { createHash } from "node:crypto";

import { cashfreeEnvProblem } from "@/lib/env";
import {
  cashfreeSignature,
  cashfreeVerificationApiBase,
  type CashfreeVerificationConfig,
} from "@/server/payments/cashfree-verification";

import { kycRequestJson, type KycHttpOptions } from "../http";
import {
  KycConfigError,
  KycUnavailableError,
  type KycAdapter,
  type ProviderOutcome,
  type SourceRecord,
  type VerifyRequest,
} from "../types";

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function str(value: unknown): string | null {
  if (typeof value === "number") return String(value);
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/** Any word with a digit in it becomes "[number]", so a Cashfree message can be logged. */
function maskNumbers(text: string): string {
  return text.replace(/[A-Za-z0-9-]*\d[A-Za-z0-9-]*/g, "[number]").slice(0, 160);
}

/** Cashfree's error `code` and `message` (numbers masked), for the log and the admin. */
function describeError(httpStatus: number, body: unknown): string {
  const code = isObject(body) ? str(body.code) : null;
  const message = isObject(body) ? str(body.message) : null;
  return [`HTTP ${httpStatus}`, code ? `code ${maskNumbers(code)}` : null, message ? `"${maskNumbers(message)}"` : null]
    .filter(Boolean)
    .join(", ");
}

/**
 * Cashfree's verification_id: at most 50 characters of letters, digits, ".",
 * "-" and "_", unique per call. Derived from our idempotency key (one per
 * check attempt), so the same attempt always sends the same id.
 */
export function cashfreeVerificationId(idempotencyKey: string, kind: "fssai" | "udyam" = "fssai"): string {
  return `gk-${kind}-${createHash("sha256").update(idempotencyKey).digest("hex").slice(0, 32)}`;
}

/** The documents this adapter can check. */
export const CASHFREE_DOC_TYPES = ["PAN", "GSTIN", "UDYAM", "FSSAI"] as const;

/** Cashfree refuses names with other characters (422 INVALID_NAME); such a name is simply not sent. */
function nameForCashfree(name: string | undefined): string | null {
  const n = name?.trim().replace(/\s+/g, " ") ?? "";
  return n && n.length <= 200 && /^[A-Za-z0-9 .\-/&]+$/.test(n) ? n : null;
}

/** /verification/pan. `valid` false = no such PAN. */
export function parseCashfreePan(body: unknown): ProviderOutcome {
  if (!isObject(body)) throw new KycConfigError("unexpected_response", "Cashfree PAN answered without a JSON object.");
  const providerRef = str(body.reference_id);
  if (body.valid === false) return { kind: "not_found", providerRef };
  if (body.valid !== true) throw new KycConfigError("unexpected_response", "Cashfree PAN answer had no valid flag.");
  const score = typeof body.name_match_score === "number" ? body.name_match_score : Number(str(body.name_match_score) ?? NaN);
  const record: SourceRecord = {
    docStatus: "active",
    name: str(body.registered_name) ?? str(body.name_pan_card),
    entityType: str(body.type),
    vendorNameMatchScore: Number.isFinite(score) ? Math.max(0, Math.min(100, Math.round(score))) : null,
  };
  return { kind: "found", record, providerRef };
}

function gstStatus(raw: string | null): SourceRecord["docStatus"] {
  const s = (raw ?? "").toLowerCase();
  if (s === "active") return "active";
  if (s.includes("cancel")) return "cancelled";
  if (s.includes("suspend")) return "suspended";
  if (s.includes("inactive")) return "inactive";
  return "unknown";
}

/** An address that is a string, or an object of parts (Cashfree's split addresses). */
function addressOf(value: unknown): { text: string | null; state: string | null; pincode: string | null } {
  if (typeof value === "string") {
    const pin = value.match(/\b(\d{6})\b/)?.[1] ?? null;
    return { text: value.trim() || null, state: null, pincode: pin };
  }
  if (!isObject(value)) return { text: null, state: null, pincode: null };
  const parts = Object.entries(value)
    .filter(([k]) => k !== "mobile" && k !== "email")
    .map(([, v]) => (Array.isArray(v) ? v.map(str).filter(Boolean).join(" ") : str(v)))
    .filter((v): v is string => Boolean(v));
  const pin = str(value.pincode)?.replace(/\D/g, "") ?? null;
  return { text: parts.join(", ") || null, state: str(value.state), pincode: pin && /^\d{6}$/.test(pin) ? pin : null };
}

/** /verification/gstin. `valid` false = no such GSTIN. */
export function parseCashfreeGstin(body: unknown): ProviderOutcome {
  if (!isObject(body)) throw new KycConfigError("unexpected_response", "Cashfree GSTIN answered without a JSON object.");
  const providerRef = str(body.reference_id);
  if (body.valid === false) return { kind: "not_found", providerRef };
  if (body.valid !== true) throw new KycConfigError("unexpected_response", "Cashfree GSTIN answer had no valid flag.");
  const split = addressOf(body.principal_place_split_address);
  const whole = addressOf(body.principal_place_address);
  const record: SourceRecord = {
    docStatus: gstStatus(str(body.gst_in_status)),
    name: str(body.legal_name_of_business),
    tradeName: str(body.trade_name_of_business),
    entityType: str(body.constitution_of_business) ?? str(body.taxpayer_type),
    // A state name ("Maharashtra"); the checks turn it into a code.
    stateCode: split.state ?? whole.state,
    pincode: split.pincode ?? whole.pincode,
    address: whole.text ?? split.text,
  };
  if (!record.name && !record.tradeName && record.docStatus === "unknown") {
    throw new KycConfigError("unexpected_response", "Cashfree GSTIN record had neither a name nor a status.");
  }
  return { kind: "found", record, providerRef };
}

/** /verification/udyam: `status` SUCCESS, UDYAM_NOT_FOUND or UDYAM_IS_CANCELLED (all HTTP 200). */
export function parseCashfreeUdyam(body: unknown): ProviderOutcome {
  if (!isObject(body)) throw new KycConfigError("unexpected_response", "Cashfree Udyam answered without a JSON object.");
  const providerRef = str(body.reference_id);
  const status = str(body.status)?.toUpperCase() ?? null;
  if (status === "UDYAM_NOT_FOUND") return { kind: "not_found", providerRef };
  if (status !== "SUCCESS" && status !== "UDYAM_IS_CANCELLED") {
    throw new KycConfigError("unexpected_response", `Cashfree Udyam status "${maskNumbers(status ?? "(none)")}" is not one this code knows.`);
  }
  const addr = addressOf(body.split_address);
  const record: SourceRecord = {
    docStatus: status === "SUCCESS" ? "active" : "cancelled",
    name: str(body.enterprise_name),
    entityType: str(body.organization_type),
    category: str(body.enterprise_type)?.toUpperCase() ?? null,
    stateCode: addr.state,
    pincode: addr.pincode,
    address: addr.text,
  };
  return { kind: "found", record, providerRef };
}

/** Registration / State License / Central License → BASIC / STATE / CENTRAL (SourceRecord.category). */
function licenceCategory(raw: string | null): string | null {
  if (!raw) return null;
  const s = raw.toLowerCase();
  if (s.includes("central")) return "CENTRAL";
  if (s.includes("state")) return "STATE";
  if (s.includes("registration") || s.includes("basic")) return "BASIC";
  return raw.toUpperCase();
}

/** Reads Cashfree's 200 answer. A shape it does not recognise is never treated as verified. */
export function parseCashfreeFssai(body: unknown): ProviderOutcome {
  if (!isObject(body)) throw new KycConfigError("unexpected_response", "Cashfree FSSAI answered without a JSON object.");
  const providerRef = str(body.reference_id);
  const status = str(body.status)?.toUpperCase() ?? null;
  if (status === "INVALID") return { kind: "not_found", providerRef };
  if (status !== "VALID") {
    throw new KycConfigError("unexpected_response", `Cashfree FSSAI status "${maskNumbers(status ?? "(none)")}" is not VALID or INVALID.`);
  }

  const flag = body.license_active_flag;
  const activeConfirmed = flag === true ? true : flag === false ? false : null;
  const pincode = str(body.pincode)?.replace(/\D/g, "") ?? null;
  const record: SourceRecord = {
    // A licence the source holds but says is not in force (lapsed, cancelled) is not active;
    // no flag at all leaves the decision to a person.
    docStatus: activeConfirmed === true ? "active" : activeConfirmed === false ? "inactive" : "unknown",
    name: str(body.business_name),
    stateCode: str(body.state),
    pincode: pincode && /^\d{6}$/.test(pincode) ? pincode : null,
    address: [str(body.address), str(body.village), str(body.taluk), str(body.district), str(body.state), pincode]
      .filter(Boolean)
      .join(", ") || null,
    category: licenceCategory(str(body.license_type)),
    validUntil: null,
    activeConfirmed,
  };
  return { kind: "found", record, providerRef };
}

export function createCashfreeAdapter(config: CashfreeVerificationConfig, http: KycHttpOptions): KycAdapter {
  return {
    id: "cashfree",
    async verify(req: VerifyRequest): Promise<ProviderOutcome> {
      if (!(CASHFREE_DOC_TYPES as readonly string[]).includes(req.docType)) {
        return { kind: "unsupported", reason: "Cashfree has no check for this document." };
      }

      // A sandbox answer must never verify a real document on gokesari.com, nor the test site call production.
      const envProblem = cashfreeEnvProblem("verification");
      if (envProblem) throw new KycConfigError("environment_mismatch", envProblem);

      const headers: Record<string, string> = { "x-client-id": config.clientId, "x-client-secret": config.clientSecret };
      if (config.publicKey) {
        try {
          headers["x-cf-signature"] = cashfreeSignature(config.clientId, config.publicKey);
        } catch (error) {
          throw new KycConfigError(
            "not_configured",
            `CASHFREE_VERIFICATION_PUBLIC_KEY could not be used (${error instanceof Error ? error.name : "error"}).`,
          );
        }
      }

      const name = nameForCashfree(req.extra.nameToMatch);
      const call =
        req.docType === "PAN"
          ? { path: "/pan", body: { pan: req.number, ...(name ? { name } : {}) }, parse: parseCashfreePan }
          : req.docType === "GSTIN"
            ? { path: "/gstin", body: { GSTIN: req.number }, parse: parseCashfreeGstin }
            : req.docType === "UDYAM"
              ? { path: "/udyam", body: { verification_id: cashfreeVerificationId(req.idempotencyKey, "udyam"), udyam: req.number }, parse: parseCashfreeUdyam }
              : { path: "/fssai", body: { verification_id: cashfreeVerificationId(req.idempotencyKey), fssai_number: req.number }, parse: parseCashfreeFssai };
      const label = `Cashfree ${req.docType}`;

      let response;
      try {
        response = await kycRequestJson(
          "POST",
          `${cashfreeVerificationApiBase(config.env)}${call.path}`,
          headers,
          call.body,
          req.idempotencyKey,
          http,
          // Answers to read rather than generic failures: Cashfree explains these in its body.
          [400, 409, 422],
        );
      } catch (error) {
        if (error instanceof KycConfigError && error.code === "auth_failed") {
          const hint =
            error.vendorCode === "ip_validation_failed"
              ? "Whitelist this server's IP in Cashfree Secure ID → Developers → Two-Factor Authentication."
              : "Check CASHFREE_VERIFICATION_CLIENT_ID / _CLIENT_SECRET (Secure ID keys, production), that this check is activated on the Cashfree Secure ID account, and the IP whitelist.";
          throw new KycConfigError("auth_failed", `${error.message} ${hint}`, error.vendorCode);
        }
        throw error;
      }

      if (response.status === 409) {
        // The same verification id reached Cashfree on an earlier attempt that we never heard back from.
        // The next re-try is a new attempt with a new id.
        throw new KycUnavailableError("vendor_error", `Cashfree already has this check (${describeError(response.status, response.body)}).`);
      }
      if (response.status === 422) {
        throw new KycConfigError(
          "not_configured",
          `Cashfree refused the check (${describeError(response.status, response.body)}); top up the Secure ID balance in the Cashfree dashboard.`,
          vendorCodeOf(response.body),
        );
      }
      if (response.status === 400) {
        throw new KycConfigError("bad_request", `Cashfree refused the request (${describeError(response.status, response.body)}).`, vendorCodeOf(response.body));
      }
      if (response.status < 200 || response.status >= 300) {
        throw new KycConfigError("unexpected_response", `${label} answered ${describeError(response.status, response.body)}.`);
      }
      return call.parse(response.body);
    },
  };
}

/** Cashfree's error `code`, when it looks like one (see KycConfigError.vendorCode). */
function vendorCodeOf(body: unknown): string | null {
  const code = isObject(body) ? str(body.code) : null;
  return code && /^[A-Za-z][A-Za-z0-9_]{0,59}$/.test(code) ? code.toLowerCase() : null;
}
