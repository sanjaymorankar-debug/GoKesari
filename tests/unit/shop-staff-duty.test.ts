/** docs/shop-staff-duty-2026-11: freshness and duty state of a shop's own delivery person. */
import { describe, expect, it } from "vitest";

import { isLocationFresh, staffDutyState } from "@/server/delivery/staff-duty";

const NOW = new Date("2026-11-29T10:00:00Z");
const ago = (min: number) => new Date(NOW.getTime() - min * 60_000);
const rule = { enabled: true, maxLocationAgeMinutes: 15 };

describe("isLocationFresh", () => {
  it("is fresh up to the rule's age and stale after it", () => {
    expect(isLocationFresh(ago(0), rule, NOW)).toBe(true);
    expect(isLocationFresh(ago(15), rule, NOW)).toBe(true);
    expect(isLocationFresh(ago(15.1), rule, NOW)).toBe(false);
  });
  it("is never fresh without a location, or far in the future (bad clock)", () => {
    expect(isLocationFresh(null, rule, NOW)).toBe(false);
    expect(isLocationFresh(ago(-5), rule, NOW)).toBe(false);
  });
});

describe("staffDutyState", () => {
  const row = (isAvailable: boolean, at: Date | null, isActive = true) => ({ isActive, isAvailable, lastLocationAt: at });
  it("on duty with a fresh location", () => {
    expect(staffDutyState(row(true, ago(2)), rule, NOW)).toBe("ON_DUTY");
  });
  it("stale when on duty but the location is old or missing", () => {
    expect(staffDutyState(row(true, ago(30)), rule, NOW)).toBe("STALE");
    expect(staffDutyState(row(true, null), rule, NOW)).toBe("STALE");
  });
  it("off duty when not available or deactivated", () => {
    expect(staffDutyState(row(false, ago(1)), rule, NOW)).toBe("OFF_DUTY");
    expect(staffDutyState(row(true, ago(1), false), rule, NOW)).toBe("OFF_DUTY");
  });
  it("rule off: the owner's flag alone decides", () => {
    expect(staffDutyState(row(true, null), { ...rule, enabled: false }, NOW)).toBe("ON_DUTY");
  });
});
