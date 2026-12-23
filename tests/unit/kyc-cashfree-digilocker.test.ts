/**
 * Delivery partners' Aadhaar through Cashfree's DigiLocker API (owner, 23-Dec-2026): the readers for Cashfree's
 * documented answers (API reference "DigiLocker", vrs v2), the requests the adapter sends, how Cashfree's
 * refusals are told apart, the shared session resolver and the provider routing.
 */
import { afterEach, describe, expect, it } from "vitest";

import { RULES } from "@/server/config/rules";
import {
  cashfreeDigilockerId,
  CASHFREE_DIGILOCKER_URL_MS,
  createCashfreeAdapter,
  createCashfreeDigilocker,
  parseCashfreeDigilockerAadhaar,
  parseCashfreeDigilockerCreate,
  parseCashfreeDigilockerStatus,
} from "@/server/kyc/adapters/cashfree";
import { digilockerSourceFor, resolveDigilockerSession } from "@/server/kyc/digilocker-session";
import { setDigilockerAdapterForTests } from "@/server/kyc";
import type { KycHttpOptions } from "@/server/kyc/http";
import { KycConfigError, KycUnavailableError } from "@/server/kyc/types";

const config = { clientId: "id", clientSecret: "secret", publicKey: null, env: "sandbox" as const, foundAs: { clientId: "a", clientSecret: "b" } };
const respond = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function digilockerWith(fetchImpl: typeof fetch) {
  const http: KycHttpOptions = { timeoutMs: 50, retries: 0, backoffMs: 1, sleep: async () => {}, fetchImpl };
  return createCashfreeDigilocker(config, http);
}

const CREATED = {
  verification_id: "gk-dl-abc",
  reference_id: 12345,
  url: "https://verification.cashfree.com/dgl?shortCode=abc",
  status: "PENDING",
  document_requested: ["AADHAAR"],
  redirect_url: "https://gokesari.com/mobile-auth/digilocker-return?k=x",
  user_flow: "signup",
};

const AUTHENTICATED = {
  user_details: { name: "Ravi Kumar", dob: "15-08-1990", gender: "M", eaadhaar: "Y", mobile: "98XXXXXX10" },
  status: "AUTHENTICATED",
  document_requested: ["AADHAAR"],
  document_consent: ["AADHAAR"],
  document_consent_validity: "2026-12-24T10:00:00+05:30",
  verification_id: "gk-dl-abc",
  reference_id: 12345,
};

const AADHAAR = {
  reference_id: 12345,
  verification_id: "gk-dl-abc",
  status: "SUCCESS",
  uid: "xxxxxxxx5647",
  care_of: "S/O Mohan Kumar",
  dob: "15-08-1990",
  gender: "M",
  name: "Ravi Kumar",
  photo_link: "/9j/4AAQSkZJRgABAQ",
  split_address: { country: "India", dist: "Pune", pincode: "411014", state: "Maharashtra" },
  year_of_birth: 1990,
  xml_file: "https://example.test/x.zip",
  message: "Aadhaar Card Exists",
};

afterEach(() => setDigilockerAdapterForTests(null));

describe("readers", () => {
  it("reads the created link, valid for 10 minutes", () => {
    const s = parseCashfreeDigilockerCreate(CREATED, "fallback", 1_000);
    expect(s).toEqual({ sessionId: "gk-dl-abc", authorizationUrl: CREATED.url, providerRef: "12345", expiresAtMs: 1_000 + CASHFREE_DIGILOCKER_URL_MS });
    expect(() => parseCashfreeDigilockerCreate({ ...CREATED, url: "http://x" }, "f")).toThrow(KycConfigError);
  });

  it("maps every status and lower-cases the consented documents", () => {
    expect(parseCashfreeDigilockerStatus(AUTHENTICATED)).toEqual({ status: "succeeded", documentsConsented: ["aadhaar"], providerRef: "12345" });
    expect(parseCashfreeDigilockerStatus({ status: "PENDING", document_consent: null }).status).toBe("created");
    expect(parseCashfreeDigilockerStatus({ status: "EXPIRED" }).status).toBe("expired");
    expect(parseCashfreeDigilockerStatus({ status: "CONSENT_DENIED", document_consent: ["AADHAAR"] })).toMatchObject({ status: "failed", documentsConsented: [] });
    expect(() => parseCashfreeDigilockerStatus({ status: "WHATEVER" })).toThrow(KycConfigError);
  });

  it("keeps only the name, the last four digits and a holder key from the Aadhaar", () => {
    const out = parseCashfreeDigilockerAadhaar(AADHAAR);
    expect(out).toEqual({ kind: "found", name: "Ravi Kumar", last4: "5647", holderId: "cashfree:ravikumar:15081990:5647", providerRef: "12345" });
    expect(JSON.stringify(out)).not.toMatch(/Mohan|411014|9j/);
  });

  it("reads the other masked form, and no holder key without a date of birth", () => {
    const out = parseCashfreeDigilockerAadhaar({ ...AADHAAR, uid: "XXXX-XXXX-1234", dob: null });
    expect(out).toMatchObject({ kind: "found", last4: "1234", holderId: null });
    expect(parseCashfreeDigilockerAadhaar({ ...AADHAAR, uid: "123456785647" })).toMatchObject({ last4: null, holderId: null });
  });

  it("AADHAAR_NOT_LINKED is not shared; an unknown status is refused", () => {
    expect(parseCashfreeDigilockerAadhaar({ status: "AADHAAR_NOT_LINKED", reference_id: 9 })).toEqual({ kind: "not_shared", reason: "not_in_digilocker", providerRef: "9" });
    expect(() => parseCashfreeDigilockerAadhaar({ status: "PENDING" })).toThrow(KycConfigError);
  });

  it("a stable verification id within Cashfree's rules", () => {
    const id = cashfreeDigilockerId("rider-digilocker:p1:u1");
    expect(id).toMatch(/^[A-Za-z0-9._-]{1,50}$/);
    expect(cashfreeDigilockerId("rider-digilocker:p1:u1")).toBe(id);
  });
});

describe("Cashfree DigiLocker calls", () => {
  it("asks for the Aadhaar only, with our return link", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const dl = digilockerWith((async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return respond(200, CREATED);
    }) as unknown as typeof fetch);
    const s = await dl.startSession({ redirectUrl: CREATED.redirect_url, consentExpiryMs: Date.now() + 7_200_000 }, "k1");
    expect(s.authorizationUrl).toBe(CREATED.url);
    expect(calls[0].url).toBe("https://sandbox.cashfree.com/verification/digilocker");
    const body = JSON.parse(String(calls[0].init.body));
    expect(body).toMatchObject({ verification_id: cashfreeDigilockerId("k1"), document_requested: ["AADHAAR"], redirect_url: CREATED.redirect_url, user_flow: "signup" });
    expect(body.purpose).toMatch(/^[A-Za-z0-9 _]{1,50}$/);
    expect((calls[0].init.headers as Record<string, string>)["x-client-id"]).toBe("id");
  });

  it("a 404 on create means DigiLocker is not activated; 422 is the balance", async () => {
    await expect(digilockerWith((async () => respond(404, { code: "not_found" })) as unknown as typeof fetch).startSession({ redirectUrl: "https://x", consentExpiryMs: 0 }, "k")).rejects.toMatchObject({ code: "not_configured" });
    await expect(digilockerWith((async () => respond(422, { code: "insufficient_balance" })) as unknown as typeof fetch).startSession({ redirectUrl: "https://x", consentExpiryMs: 0 }, "k")).rejects.toMatchObject({ code: "not_configured", vendorCode: "insufficient_balance" });
  });

  it("reads the status by verification id; 404 is no such session", async () => {
    let seen = "";
    const dl = digilockerWith((async (url: string) => {
      seen = url;
      return url.includes("missing") ? respond(404, { code: "verification_id_value_invalid" }) : respond(200, AUTHENTICATED);
    }) as unknown as typeof fetch);
    expect(await dl.sessionStatus("gk-dl-abc")).toMatchObject({ status: "succeeded" });
    expect(seen).toBe("https://sandbox.cashfree.com/verification/digilocker?verification_id=gk-dl-abc");
    expect(await dl.sessionStatus("missing")).toBeNull();
  });

  it("fetches the Aadhaar; 202 is retried later, an expired session is unusable", async () => {
    const answer = { status: 200, body: AADHAAR as unknown };
    let seen = "";
    const dl = digilockerWith((async (url: string) => {
      seen = url;
      return respond(answer.status, answer.body);
    }) as unknown as typeof fetch);
    expect(await dl.fetchAadhaar("gk-dl-abc")).toMatchObject({ kind: "found", last4: "5647" });
    expect(seen).toBe("https://sandbox.cashfree.com/verification/digilocker/document/AADHAAR?verification_id=gk-dl-abc");
    Object.assign(answer, { status: 202, body: { code: "validation_pending" } });
    await expect(dl.fetchAadhaar("gk-dl-abc")).rejects.toBeInstanceOf(KycUnavailableError);
    Object.assign(answer, { status: 400, body: { type: "validation_error", code: "session_expired" } });
    expect(await dl.fetchAadhaar("gk-dl-abc")).toEqual({ kind: "session_unusable", providerRef: null });
    Object.assign(answer, { status: 400, body: { type: "validation_error", code: "user_detail_mismatch" } });
    await expect(dl.fetchAadhaar("gk-dl-abc")).rejects.toMatchObject({ code: "bad_request" });
  });

  it("the Cashfree adapter carries the DigiLocker half", () => {
    const http: KycHttpOptions = { timeoutMs: 50, retries: 0, backoffMs: 1, sleep: async () => {} };
    expect(createCashfreeAdapter(config, http).digilocker).toBeDefined();
  });
});

describe("session resolver with Cashfree answers", () => {
  it("shares the name, last four and holder key once AUTHENTICATED", async () => {
    setDigilockerAdapterForTests(digilockerWith((async (url: string) => respond(200, url.includes("/document/") ? AADHAAR : AUTHENTICATED)) as unknown as typeof fetch));
    const out = await resolveDigilockerSession("cashfree", "gk-dl-abc", new Date(Date.now() + 60_000));
    expect(out).toEqual({ kind: "shared", name: "Ravi Kumar", last4: "5647", holderId: "cashfree:ravikumar:15081990:5647", providerRef: "12345" });
  });

  it("consent given for another document only: no Aadhaar", async () => {
    setDigilockerAdapterForTests(digilockerWith((async () => respond(200, { ...AUTHENTICATED, document_consent: ["PAN"] })) as unknown as typeof fetch));
    expect(await resolveDigilockerSession("cashfree", "gk-dl-abc", null)).toMatchObject({ kind: "failed", errorCode: "digilocker_no_aadhaar" });
  });

  it("denied and expired", async () => {
    setDigilockerAdapterForTests(digilockerWith((async () => respond(200, { status: "CONSENT_DENIED" })) as unknown as typeof fetch));
    expect(await resolveDigilockerSession("cashfree", "s", null)).toMatchObject({ kind: "failed", errorCode: "digilocker_denied" });
    setDigilockerAdapterForTests(digilockerWith((async () => respond(200, { status: "EXPIRED" })) as unknown as typeof fetch));
    expect(await resolveDigilockerSession("cashfree", "s", null)).toMatchObject({ kind: "failed", errorCode: "digilocker_expired" });
  });
});

describe("routing", () => {
  it("a check settles with the provider it was started with", () => {
    expect(digilockerSourceFor("cashfree")).toBe("cashfree");
    expect(digilockerSourceFor("mock")).toBe("mock");
    expect(digilockerSourceFor("sandboxco")).toBe("kyc_provider");
    expect(digilockerSourceFor(null)).toBe("kyc_provider");
  });

  it("Cashfree is the default DigiLocker provider for delivery partners", async () => {
    expect(RULES.riderVerification.defaults.digilockerProvider).toBe("cashfree");
    expect(RULES.riderVerification.schema.safeParse({ ...RULES.riderVerification.defaults, digilockerProvider: "kyc_provider" }).success).toBe(true);
  });
});
