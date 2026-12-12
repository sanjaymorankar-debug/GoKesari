/**
 * 12-Dec-2026: a partner call keeps a redacted copy of what was sent and answered, so support can show a
 * partner the exact reply. Nothing sensitive may be stored.
 */
import { describe, expect, it } from "vitest";

import { MAX_BODY, makeTraceEntry, redactBody, redactCall } from "@/server/delivery/providers/trace";

describe("redactBody", () => {
  it("keeps the fields a partner needs and hides secrets and personal details at any depth", () => {
    const out = JSON.parse(
      redactBody(
        JSON.stringify({
          serviceable: true,
          price: 97,
          eta: null,
          token: "abc123",
          pickup: { pincode: "411014", phone: "9876543210", address: "Flat 4, Kharadi" },
          drop: [{ name: "Asha", lat: 18.55, lng: 73.94 }],
        }),
      )!,
    );
    expect(out.serviceable).toBe(true);
    expect(out.price).toBe(97);
    expect(out.eta).toBeNull();
    expect(out.token).toBe("[REDACTED]");
    expect(out.pickup).toEqual({ pincode: "411014", phone: "[REDACTED]", address: "[REDACTED]" });
    expect(out.drop[0]).toEqual({ name: "[REDACTED]", lat: 18.55, lng: 73.94 });
  });

  it("masks mobile numbers and bearer tokens inside free text", () => {
    const out = redactBody("call 9876543210 now, Authorization: Bearer abc.def-123")!;
    expect(out).toContain("[PHONE]");
    expect(out).not.toContain("9876543210");
    expect(out).not.toContain("abc.def-123");
  });

  it("cuts long bodies and says so", () => {
    const out = redactBody(JSON.stringify({ rows: "x".repeat(MAX_BODY * 2) }))!;
    expect(out.length).toBeLessThan(MAX_BODY + 60);
    expect(out).toContain("[cut at");
  });

  it("returns null for an empty body", () => {
    expect(redactBody("")).toBeNull();
    expect(redactBody(undefined)).toBeNull();
  });
});

describe("redactCall", () => {
  it("keeps the path and the query key names, never the values", () => {
    expect(redactCall("GET", "https://api.example.com/v1/quote?pincode=411014&key=SECRET")).toBe("GET /v1/quote?pincode=…&key=…");
  });
});

describe("makeTraceEntry", () => {
  it("records a reply with no delivery time as it came", () => {
    const e = makeTraceEntry({ method: "POST", url: "https://x.test/q", status: 200, ms: 90, requestBody: "{}", responseBody: '{"serviceable":true,"price":97}' });
    expect(e).toMatchObject({ call: "POST /q", status: 200, ms: 90, response: '{"serviceable":true,"price":97}' });
  });

  it("records a network failure without a response", () => {
    const e = makeTraceEntry({ method: "GET", url: "https://x.test/t", status: null, ms: 5000, error: "timeout" });
    expect(e.status).toBeNull();
    expect(e.response).toBeNull();
    expect(e.error).toBe("timeout");
  });
});
