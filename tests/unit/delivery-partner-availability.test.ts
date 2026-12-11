/**
 * Checkout counts enabled delivery partners when no GoKesari rider is free (11-Dec-2026,
 * DB-20261211-P1YBO2: the order became SCHEDULED and Shiprocket Quick was never asked).
 * Pure: no database.
 */
import { describe, expect, it } from "vitest";

import { usableHyperlocalPartners } from "@/server/delivery/partner-availability";

const openZone = { status: "ACTIVE" as const, suspendedUntil: null };
const srQuick = {
  code: "SHIPROCKET_QUICK" as const,
  kind: "HYPERLOCAL" as const,
  enabled: true,
  environment: "PRODUCTION" as const,
  capabilities: { integrated: true },
};

describe("usableHyperlocalPartners", () => {
  it("offers an enabled live hyperlocal partner on the live site", () => {
    expect(usableHyperlocalPartners([srQuick], openZone, "production")).toHaveLength(1);
  });

  it("needs an open delivery zone around the shop", () => {
    expect(usableHyperlocalPartners([srQuick], null, "production")).toHaveLength(0);
    const suspended = { status: "SUSPENDED" as const, suspendedUntil: new Date(Date.now() + 3_600_000) };
    expect(usableHyperlocalPartners([srQuick], suspended as never, "production")).toHaveLength(0);
  });

  it("ignores couriers, disabled and unfinished partners", () => {
    const courier = { ...srQuick, code: "SHIPROCKET" as never, kind: "COURIER" as const };
    const off = { ...srQuick, enabled: false };
    const unfinished = { ...srQuick, capabilities: { integrated: false } };
    expect(usableHyperlocalPartners([courier, off, unfinished] as never, openZone, "production")).toHaveLength(0);
  });

  it("keeps sandbox partners off the live site and live partners off test sites", () => {
    const sandbox = { ...srQuick, environment: "SANDBOX" as const };
    expect(usableHyperlocalPartners([sandbox], openZone, "production")).toHaveLength(0);
    expect(usableHyperlocalPartners([sandbox], openZone, "test")).toHaveLength(1);
    expect(usableHyperlocalPartners([srQuick], openZone, "test")).toHaveLength(0);
  });
});
