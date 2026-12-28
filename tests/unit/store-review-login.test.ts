/**
 * Rule storeReviewLogin (docs/play-store-2026-12): one fixed sign-in code for the app store reviewer.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  rule: { enabled: false, email: "playreview@gokesari.com", code: "", until: "" } as
    | { enabled: boolean; email: string; code: string; until: string }
    | Error,
}));

vi.mock("@/server/services/settings", () => ({
  getRule: vi.fn(async () => {
    if (mocks.rule instanceof Error) throw mocks.rule;
    return mocks.rule;
  }),
}));

import { RULES } from "@/server/config/rules";
import { isStoreReviewAccount, storeReviewCodeFor, storeReviewEndsAt } from "@/server/otp/store-review";

const on = (extra: Partial<{ email: string; code: string; until: string }> = {}) => {
  mocks.rule = { enabled: true, email: "playreview@gokesari.com", code: "246810", until: "", ...extra };
};

beforeEach(() => {
  mocks.rule = { enabled: false, email: "playreview@gokesari.com", code: "", until: "" };
});

describe("rule storeReviewLogin", () => {
  it("is off by default, with no code", () => {
    expect(RULES.storeReviewLogin.defaults).toMatchObject({ enabled: false, code: "" });
    expect(RULES.storeReviewLogin.schema.safeParse(RULES.storeReviewLogin.defaults).success).toBe(true);
  });

  it("cannot be switched on without a code", () => {
    const r = RULES.storeReviewLogin.schema.safeParse({ ...RULES.storeReviewLogin.defaults, enabled: true });
    expect(r.success).toBe(false);
  });

  it("accepts only digits for the code and a YYYY-MM-DD date", () => {
    const base = { ...RULES.storeReviewLogin.defaults, enabled: true, code: "123456" };
    expect(RULES.storeReviewLogin.schema.safeParse(base).success).toBe(true);
    expect(RULES.storeReviewLogin.schema.safeParse({ ...base, code: "12ab56" }).success).toBe(false);
    expect(RULES.storeReviewLogin.schema.safeParse({ ...base, code: "123" }).success).toBe(false);
    expect(RULES.storeReviewLogin.schema.safeParse({ ...base, until: "2027-01-31" }).success).toBe(true);
    expect(RULES.storeReviewLogin.schema.safeParse({ ...base, until: "31-01-2027" }).success).toBe(false);
  });
});

describe("storeReviewCodeFor", () => {
  it("gives nothing while the rule is off", async () => {
    expect(await storeReviewCodeFor("playreview@gokesari.com")).toBeNull();
  });

  it("gives the fixed code for the reviewer address only, in any letter case", async () => {
    on();
    expect(await storeReviewCodeFor("playreview@gokesari.com")).toBe("246810");
    expect(await storeReviewCodeFor(" PlayReview@GoKesari.com ")).toBe("246810");
    expect(await storeReviewCodeFor("someone@gokesari.com")).toBeNull();
    expect(await storeReviewCodeFor("playreview@gokesari.com.evil.in")).toBeNull();
  });

  it("stops after the end of the `until` day in India", async () => {
    on({ until: "2027-01-31" });
    expect(await storeReviewCodeFor("playreview@gokesari.com", new Date("2027-01-31T18:00:00Z"))).toBe("246810"); // 23.30 IST
    expect(await storeReviewCodeFor("playreview@gokesari.com", new Date("2027-01-31T18:31:00Z"))).toBeNull(); // 00.01 IST 1 Feb
  });

  it("gives nothing when the rule cannot be read", async () => {
    mocks.rule = new Error("db down");
    expect(await storeReviewCodeFor("playreview@gokesari.com")).toBeNull();
  });

  it("isStoreReviewAccount follows the same check", async () => {
    expect(await isStoreReviewAccount({ email: "playreview@gokesari.com" })).toBe(false);
    on();
    expect(await isStoreReviewAccount({ email: "playreview@gokesari.com" })).toBe(true);
    expect(await isStoreReviewAccount({ email: "customer@example.com" })).toBe(false);
  });
});

describe("storeReviewEndsAt", () => {
  it("is null for no date and the end of the day IST otherwise", () => {
    expect(storeReviewEndsAt("")).toBeNull();
    expect(storeReviewEndsAt("2027-01-31")?.toISOString()).toBe("2027-01-31T18:29:59.999Z");
  });
});
