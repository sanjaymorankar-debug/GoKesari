/** Testers' list 24-Dec-2026: grocery / daily-need products get a one-tap "Add to monthly wishlist". */
import { describe, expect, it } from "vitest";

import { DAILY_NEED_SHOP_TYPE_KEYS, isDailyNeedDepartment, SHOP_TYPES } from "@/lib/shop-types";

describe("isDailyNeedDepartment", () => {
  it("is true for grocery and daily-need departments", () => {
    for (const key of ["GROCERY_KIRANA", "SUPERMARKET", "FRUIT_VEGETABLE", "DAIRY", "BAKERY"]) {
      expect(isDailyNeedDepartment(key), key).toBe(true);
    }
  });

  it("is false for other departments, unknown text and a missing department", () => {
    for (const key of ["PHARMACY", "CLOTHING_STORE", "RESTAURANT", "CONSULTANT", "NOT_A_TYPE", "", null, undefined]) {
      expect(isDailyNeedDepartment(key), String(key)).toBe(false);
    }
  });

  it("lists only real shop types", () => {
    const keys = new Set<string>(SHOP_TYPES.map((t) => t.key));
    for (const key of DAILY_NEED_SHOP_TYPE_KEYS) expect(keys.has(key), key).toBe(true);
  });
});
