/**
 * Rule testSiteAuthRelax (owner, 06-Dec-2026; docs/test-site-auth-relax-2026-12): honoured on the test site only.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  production: false,
  rule: { enabled: false } as { enabled: boolean } | Error,
  accounts: 0,
  skipped: false,
}));

vi.mock("@/lib/env", () => ({ isProductionSite: () => mocks.production }));
vi.mock("@/server/services/settings", () => ({
  getRule: vi.fn(async () => {
    if (mocks.rule instanceof Error) throw mocks.rule;
    return mocks.rule;
  }),
}));
vi.mock("@/server/db", () => ({
  db: {
    select: (cols: Record<string, unknown>) => ({
      from: () => ({
        where: () => {
          const rows = "n" in cols ? [{ n: mocks.accounts }] : mocks.skipped ? [{ id: "a1" }] : [];
          return Object.assign(Promise.resolve(rows), { limit: async () => rows });
        },
      }),
    }),
  },
}));
vi.mock("@/server/services/audit", () => ({ AUDIT_ACTIONS: { MOBILE_SKIPPED: "auth.mobile_skipped" } }));

import { RULES } from "@/server/config/rules";
import { SHARED_MOBILE_SIGN_IN, assertMobileNotShared, mobileSkipped, testAuthRelaxed } from "@/server/otp/test-auth-relax";

beforeEach(() => {
  mocks.production = false;
  mocks.rule = { enabled: false };
  mocks.accounts = 0;
  mocks.skipped = false;
});

describe("testSiteAuthRelax", () => {
  it("is off by default", () => {
    expect(RULES.testSiteAuthRelax.defaults.enabled).toBe(false);
  });

  it("is honoured on the test site when switched on", async () => {
    expect(await testAuthRelaxed()).toBe(false);
    mocks.rule = { enabled: true };
    expect(await testAuthRelaxed()).toBe(true);
  });

  it("is never honoured on gokesari.com, whatever the rule says", async () => {
    mocks.production = true;
    mocks.rule = { enabled: true };
    expect(await testAuthRelaxed()).toBe(false);
  });

  it("a settings read error keeps it off", async () => {
    mocks.rule = new Error("db down");
    expect(await testAuthRelaxed()).toBe(false);
  });

  it("refuses a mobile sign-in when the number is shared (test site, rule on)", async () => {
    mocks.rule = { enabled: true };
    mocks.accounts = 2;
    await expect(assertMobileNotShared("+919876543210")).rejects.toThrow(SHARED_MOBILE_SIGN_IN);
    mocks.accounts = 1;
    await expect(assertMobileNotShared("+919876543210")).resolves.toBeUndefined();
  });

  it("does nothing while the rule is off", async () => {
    mocks.accounts = 5;
    await expect(assertMobileNotShared("+919876543210")).resolves.toBeUndefined();
  });

  it("remembers a Skip on the optional mobile field", async () => {
    expect(await mobileSkipped("u1")).toBe(false);
    mocks.skipped = true;
    expect(await mobileSkipped("u1")).toBe(true);
  });
});
