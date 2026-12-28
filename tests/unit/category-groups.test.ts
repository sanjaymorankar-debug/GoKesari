/** Testers' list 24-Dec-2026 (#7): the Categories page groups shop types into Shopping, Services and Consultancy. */
import { describe, expect, it } from "vitest";

import { CATEGORY_GROUPS, categoryGroupOf, SERVICE_SHOP_TYPE_KEYS, SHOP_TYPES } from "@/lib/shop-types";

describe("categoryGroupOf", () => {
  it("puts doctors, clinics, consultants and professional offices under Consultancy", () => {
    for (const key of ["CONSULTANT", "CONSULTANT_FIRM", "PROFESSIONAL_OFFICE", "DOCTOR_CLINIC", "SUPER_SPECIALITY_CLINIC"]) {
      expect(categoryGroupOf(key), key).toBe("CONSULTANCY");
    }
  });

  it("puts repairs, printing, tents and events under Services", () => {
    for (const key of ["MOBILE_ELECTRONICS_REPAIR", "PRINTING_PHOTOCOPY", "TENT_HOUSE", "EVENT_MANAGEMENT"]) {
      expect(categoryGroupOf(key), key).toBe("SERVICES");
    }
  });

  it("puts shops and staff-added types under Shopping", () => {
    for (const key of ["GROCERY_KIRANA", "PHARMACY", "RESTAURANT", "CLOTHING_STORE", "SOME_NEW_TYPE"]) {
      expect(categoryGroupOf(key), key).toBe("SHOPPING");
    }
  });

  it("gives every built-in type one of the three groups, and each group has types", () => {
    const keys = new Set<string>(SHOP_TYPES.map((t) => t.key));
    for (const key of SERVICE_SHOP_TYPE_KEYS) expect(keys.has(key), key).toBe(true);
    const used = new Set(SHOP_TYPES.map((t) => categoryGroupOf(t.key)));
    expect([...used].sort()).toEqual(CATEGORY_GROUPS.map((g) => g.key).sort());
  });
});
