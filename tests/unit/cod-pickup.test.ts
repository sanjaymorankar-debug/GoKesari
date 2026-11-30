/**
 * Cash for pickup orders (owner 27-Nov-2026): a pickup-only shop that accepts cash can take it at its counter.
 * Cash *delivery* is still refused when the shop does not deliver, and a shop that does not accept cash is
 * refused either way.
 */
import { describe, expect, it } from "vitest";

import { assertCodAllowedForOrder } from "@/server/services/cod";

const MAX = 200_000;

describe("assertCodAllowedForOrder — pickup at the shop", () => {
  it("allows cash when a pickup-only shop accepts cash and the customer picks up", () => {
    const shop = { name: "Sarvottam agarbatti", codEnabled: true, deliveryAvailable: false };
    expect(() => assertCodAllowedForOrder(shop, 5_000, MAX, true)).not.toThrow();
  });

  it("still refuses cash delivery from a shop that does not deliver", () => {
    const shop = { name: "Sarvottam agarbatti", codEnabled: true, deliveryAvailable: false };
    expect(() => assertCodAllowedForOrder(shop, 5_000, MAX)).toThrow(/does not deliver/);
  });

  it("refuses cash when the shop does not accept cash, even for pickup", () => {
    const shop = { name: "Sarvottam agarbatti", codEnabled: false, deliveryAvailable: false };
    expect(() => assertCodAllowedForOrder(shop, 5_000, MAX, true)).toThrow(/does not accept cash on delivery/);
  });

  it("keeps the per-order cash limit for pickup", () => {
    const shop = { name: "Sarvottam agarbatti", codEnabled: true, deliveryAvailable: false };
    expect(() => assertCodAllowedForOrder(shop, MAX + 1, MAX, true)).toThrow(/available up to/);
  });
});
