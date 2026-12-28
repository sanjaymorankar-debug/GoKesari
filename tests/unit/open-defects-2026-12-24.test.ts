/**
 * Open QA defects fixed on 24-Dec-2026 — the pure parts:
 *   D-130  one rule for role-gated Seller Central pages (switch offered, never a silent bounce)
 *   D-158  a failed / expired territory-fee attempt gets a new payment key
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("@/server/services/roles", () => ({ listUserRoles: async () => [] }));

import { PERMISSIONS } from "@/server/authz/permissions";
import { sellerGateDecision, switchRoleHref } from "@/server/authz/seller-page";
import { territoryFeeIntentKey } from "@/server/dealers/territory";

describe("QA D-130: seller page gate", () => {
  it("allows the active role that holds the permission", () => {
    expect(sellerGateDecision("SHOP_OWNER", ["SHOP_OWNER", "CUSTOMER"], PERMISSIONS.SETTLEMENT_VIEW_OWN)).toEqual({ kind: "allow" });
  });

  it("an owner acting as a customer is offered the shop role, not bounced", () => {
    expect(sellerGateDecision("CUSTOMER", ["CUSTOMER", "SHOP_OWNER"], PERMISSIONS.SETTLEMENT_VIEW_OWN)).toEqual({ kind: "switch", role: "SHOP_OWNER" });
    expect(sellerGateDecision("CUSTOMER", ["CUSTOMER", "SHOP_OWNER"], PERMISSIONS.MARKETING_MANAGE_OWN)).toEqual({ kind: "switch", role: "SHOP_OWNER" });
  });

  it("someone holding no role with the permission is refused", () => {
    expect(sellerGateDecision("CUSTOMER", ["CUSTOMER"], PERMISSIONS.SETTLEMENT_VIEW_OWN)).toEqual({ kind: "deny" });
  });

  it("the switch link goes back only to a Seller Central page", () => {
    expect(switchRoleHref("SHOP_OWNER", "/shop/finance")).toBe("/shop/switch-role?role=SHOP_OWNER&next=%2Fshop%2Ffinance");
    expect(switchRoleHref("SHOP_OWNER", "https://evil.example")).toBe("/shop/switch-role?role=SHOP_OWNER&next=%2Fshop");
    expect(switchRoleHref("SHOP_OWNER", "//evil.example/shop")).toBe("/shop/switch-role?role=SHOP_OWNER&next=%2Fshop");
  });
});

describe("QA D-158: territory fee payment key", () => {
  it("keeps the old key for the first attempt and moves on after each ended attempt", () => {
    expect(territoryFeeIntentKey("f1", 0)).toBe("territory-fee:f1");
    expect(territoryFeeIntentKey("f1", 1)).toBe("territory-fee:f1:2");
    expect(territoryFeeIntentKey("f1", 2)).toBe("territory-fee:f1:3");
  });
});
