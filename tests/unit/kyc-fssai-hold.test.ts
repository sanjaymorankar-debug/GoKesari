/**
 * Owner, 23-Dec-2026: FSSAI online checks on hold and delivery partners' Aadhaar verification disabled, each an
 * admin setting ("off"). FSSAI on hold never calls a vendor and goes to an admin's review.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

const rules = vi.hoisted(() => ({ fssaiProvider: "off" as "off" | "cashfree" | "gridlines" | "kyc_provider" }));

vi.mock("@/server/services/settings", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/services/settings")>();
  const { RULES } = await import("@/server/config/rules");
  return {
    ...actual,
    getRule: async (key: string) =>
      key === "sellerVerification"
        ? { ...RULES.sellerVerification.defaults, fssaiProvider: rules.fssaiProvider }
        : (RULES as Record<string, { defaults: unknown }>)[key].defaults,
  };
});

import { RULES } from "@/server/config/rules";
import { getEnv } from "@/lib/env";
import { adapterFor, fssaiCheckOnHold, fssaiVendors, verifyDocument } from "@/server/kyc";
import { reasonText } from "@/lib/kyc/labels";

afterEach(() => {
  rules.fssaiProvider = "off";
});

describe("FSSAI on hold", () => {
  it("goes to an admin's review without asking any vendor", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const result = await verifyDocument("FSSAI", "10121002000677", {}, "k-hold");
    expect(result).toMatchObject({ status: "MANUAL_REVIEW", errorCode: "fssai_check_on_hold", record: null });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(reasonText("fssai_check_on_hold")).toMatch(/by hand/);
    fetchSpy.mockRestore();
  });

  it("only FSSAI is held; switching to cashfree starts it", async () => {
    expect(await fssaiCheckOnHold()).toBe(true);
    rules.fssaiProvider = "cashfree";
    expect(await fssaiCheckOnHold()).toBe(false);
    const pan = await verifyDocument("PAN", "ABCPV1234D", {}, "k-pan");
    expect(pan.errorCode).not.toBe("fssai_check_on_hold");
  });
});

describe("choosing another FSSAI vendor", () => {
  const saved = { ...getEnv() };
  afterEach(() => {
    Object.assign(getEnv(), saved);
  });

  it("uses Gridlines for FSSAI only, and only with its key", async () => {
    Object.assign(getEnv(), { KYC_PROVIDER: "sandboxco", GRIDLINES_API_KEY: undefined });
    rules.fssaiProvider = "gridlines";
    expect(fssaiVendors().find((v) => v.id === "gridlines")?.ready).toBe(false);
    await expect(adapterFor("FSSAI")).rejects.toMatchObject({ code: "not_configured" });

    Object.assign(getEnv(), { GRIDLINES_API_KEY: "test-key" });
    expect(fssaiVendors().find((v) => v.id === "gridlines")?.ready).toBe(true);
    expect((await adapterFor("FSSAI")).id).toBe("gridlines");
    // PAN stays with its own vendor (Cashfree here, whose keys the tests don't set).
    await expect(adapterFor("PAN")).rejects.toMatchObject({ code: "not_configured", message: expect.stringContaining("CASHFREE") });
  });
});

describe("the two switches in the rules", () => {
  it("accept off, and the code defaults keep the checks on", () => {
    const sv = RULES.sellerVerification;
    const rv = RULES.riderVerification;
    expect(sv.schema.safeParse({ ...sv.defaults, fssaiProvider: "off" }).success).toBe(true);
    expect(rv.schema.safeParse({ ...rv.defaults, aadhaarMethod: "off" }).success).toBe(true);
    expect(sv.defaults.fssaiProvider).toBe("cashfree");
    expect(rv.defaults.aadhaarMethod).toBe("digilocker");
  });
});
