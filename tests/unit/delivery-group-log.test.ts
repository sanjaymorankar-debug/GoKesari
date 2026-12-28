import { describe, expect, it } from "vitest";

import { describeGroupChange } from "@/lib/delivery-group-log";

const groups = new Map([["DAILY_NEEDS", "Daily Needs"], ["FOOD_CLOUD", "Food & Cloud Kitchens"]]);

describe("delivery group change log", () => {
  it("shows only the changed fee, in rupees", () => {
    const g = { name: "Food", description: "x", customerFlatFeePaise: 2500, isActive: true };
    expect(describeGroupChange(g, { ...g, customerFlatFeePaise: 2750 }, groups)).toBe("customer fee ₹25 → ₹27.5");
  });
  it("names the groups of a mapping and of a removed override", () => {
    expect(describeGroupChange({ groupId: null }, { groupId: "FOOD_CLOUD" }, groups)).toBe("group none → Food & Cloud Kitchens");
    expect(describeGroupChange({ groupId: "DAILY_NEEDS" }, { groupId: null }, groups)).toBe("group Daily Needs → none");
  });
  it("says so when nothing changed", () => {
    expect(describeGroupChange({ groupId: "DAILY_NEEDS" }, { groupId: "DAILY_NEEDS" }, groups)).toBe("saved without a change");
  });
});
