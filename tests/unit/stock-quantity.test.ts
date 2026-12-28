/** D-95: the stock and cart quantity rules shared by the forms, the product card and the server. */
import { describe, expect, it } from "vitest";

import {
  cartQuantityProblem,
  cartQuantityStep,
  formatStock,
  milliToStockUnits,
  quantityToMilli,
  roundStock,
  stockQuantityProblem,
  defaultLooseQuantity,
  looseChoices,
  looseLabel,
  stepCartQuantity,
} from "@/lib/stock-quantity";

const looseKg = { kind: "LOOSE" as const, unit: "kg", unitSizeMilli: 1000 };
const packaged = { kind: "PACKAGED" as const, unit: "pack", unitSizeMilli: 1000 };

describe("stock figures", () => {
  it("a loose good keeps up to three decimals; a packaged one is whole", () => {
    expect(stockQuantityProblem(2.5, "LOOSE")).toBeNull();
    expect(stockQuantityProblem(0.125, "LOOSE")).toBeNull();
    expect(stockQuantityProblem(2.0005, "LOOSE")).toMatch(/at most 3 decimals/);
    expect(stockQuantityProblem(2.5, "PACKAGED")).toMatch(/whole number for a packaged product/);
    expect(stockQuantityProblem(37, "PACKAGED")).toBeNull();
    expect(stockQuantityProblem(-1, "LOOSE")).toMatch(/from 0 to/);
    expect(stockQuantityProblem(1_000_001, "PACKAGED")).toMatch(/from 0 to/);
  });

  it("rounds and prints as the database keeps them", () => {
    expect(roundStock(0.1 + 0.2)).toBe(0.3);
    expect(formatStock(2.5)).toBe("2.5");
    expect(formatStock(100)).toBe("100");
  });
});

describe("cart quantities", () => {
  it("a loose 1 kg listing sells 250 g as 0.25; a packaged one only whole units from 1 to 99", () => {
    expect(cartQuantityProblem(0.25, looseKg)).toBeNull();
    expect(cartQuantityProblem(1.5, looseKg)).toBeNull();
    expect(cartQuantityProblem(0, looseKg)).not.toBeNull();
    expect(cartQuantityProblem(0.0001, looseKg)).not.toBeNull();
    expect(cartQuantityProblem(99.5, looseKg)).not.toBeNull();
    expect(cartQuantityProblem(0.25, packaged)).toBe("Quantity must be a whole number from 1 to 99.");
    expect(cartQuantityProblem(0, packaged, { allowZero: true })).toBeNull();
    expect(cartQuantityProblem(3, packaged)).toBeNull();
  });

  it("refuses a part of a unit that is not a whole milli of the product's unit", () => {
    // 0.001 of a 250 g step is 0.25 g in milli-g = 250 — fine; 0.001 of 0.5 milli is not.
    expect(cartQuantityProblem(0.001, { kind: "LOOSE", unitSizeMilli: 250 })).not.toBeNull();
    expect(cartQuantityProblem(0.004, { kind: "LOOSE", unitSizeMilli: 250 })).toBeNull();
  });

  it("steps 250 g / 250 ml where the listing's unit allows, else one unit", () => {
    expect(cartQuantityStep(looseKg)).toBe(0.25);
    expect(cartQuantityStep({ kind: "LOOSE", unit: "kg", unitSizeMilli: 500 })).toBe(0.5);
    expect(cartQuantityStep({ kind: "LOOSE", unit: "kg", unitSizeMilli: 250 })).toBe(1);
    expect(cartQuantityStep({ kind: "LOOSE", unit: "L", unitSizeMilli: 2000 })).toBe(0.125);
    expect(cartQuantityStep({ kind: "LOOSE", unit: "g", unitSizeMilli: 500_000 })).toBe(0.5);
    expect(cartQuantityStep({ kind: "LOOSE", unit: "piece", unitSizeMilli: 1000 })).toBe(1);
    expect(cartQuantityStep(packaged)).toBe(1);
  });

  it("converts between a cart quantity, an order line's milli and stock units", () => {
    expect(quantityToMilli(0.25, 1000)).toBe(250);
    expect(quantityToMilli(3, 500)).toBe(1500);
    expect(milliToStockUnits(250, 1000, "LOOSE")).toBe(0.25);
    expect(milliToStockUnits(1500, 1000, "PACKAGED")).toBe(2); // rounds, as cancellations always did
    expect(milliToStockUnits(1500, 1000, "PACKAGED", "floor")).toBe(1);
    expect(milliToStockUnits(500, 1000, "PACKAGED", "ceil")).toBe(1);
    expect(milliToStockUnits(500, 1000, "LOOSE", "ceil")).toBe(0.5);
  });
});

describe("loose goods by weight (owner, 23-Dec-2026)", () => {
  const kg = { kind: "LOOSE" as const, unit: "kg", unitSizeMilli: 1000 };
  const half = { kind: "LOOSE" as const, unit: "kg", unitSizeMilli: 500 };
  const litre = { kind: "LOOSE" as const, unit: "L", unitSizeMilli: 1000 };
  const pack = { kind: "PACKAGED" as const, unit: "pcs", unitSizeMilli: 1000 };

  it("offers kilos of staples, small weights of spices, and nothing for packaged goods or pieces", () => {
    expect(looseChoices(kg, 5_600)).toEqual([0.25, 0.5, 1, 2, 5]);
    expect(looseChoices(kg, 38_000)).toEqual([0.1, 0.25, 0.5, 1]);
    expect(looseChoices(kg, 390_000)).toEqual([0.05, 0.1, 0.25, 0.5]);
    expect(looseChoices(half, 5_600)).toEqual([0.5, 1, 2, 4, 10]);
    expect(looseChoices(pack, 5_600)).toEqual([]);
    expect(looseChoices({ ...kg, unit: "piece" }, 5_600)).toEqual([]);
  });

  it("opens on 1 kg for staples, 250 g for dearer goods, 100 g for costly spices", () => {
    expect(defaultLooseQuantity(kg, 5_600)).toBe(1);
    expect(defaultLooseQuantity(kg, 20_000)).toBe(1);
    expect(defaultLooseQuantity(kg, 38_000)).toBe(0.25);
    expect(defaultLooseQuantity(kg, 390_000)).toBe(0.1);
    // The price is per kg whatever the listing's unit size: 1 kg of a 500 g listing is 2 units.
    expect(defaultLooseQuantity(half, 5_600)).toBe(2);
    expect(defaultLooseQuantity(pack, 5_600)).toBe(1);
  });

  it("steps by 50 g under 250 g and by 250 g from there, and back the same way to 0", () => {
    const up = [0.05];
    while (up.at(-1)! < 1) up.push(stepCartQuantity(up.at(-1)!, 1, kg));
    expect(up).toEqual([0.05, 0.1, 0.15, 0.2, 0.25, 0.5, 0.75, 1]);
    const down = [1];
    while (down.at(-1)! > 0) down.push(stepCartQuantity(down.at(-1)!, -1, kg));
    expect(down).toEqual([...up].reverse().concat(0));
    expect(stepCartQuantity(0.33, 1, kg)).toBe(0.5);
    expect(stepCartQuantity(0.33, -1, kg)).toBe(0.25);
    expect(stepCartQuantity(2, 1, pack)).toBe(3);
    expect(stepCartQuantity(1, -1, pack)).toBe(0);
  });

  it("every step and choice is a quantity the cart accepts", () => {
    for (const p of [kg, half, litre, { ...kg, unitSizeMilli: 250 }]) {
      for (const price of [5_600, 38_000, 390_000]) for (const q of looseChoices(p, price)) expect(cartQuantityProblem(q, p)).toBeNull();
      for (let q = 0, i = 0; i < 40; i++) expect(cartQuantityProblem((q = stepCartQuantity(q, 1, p)), p)).toBeNull();
    }
  });

  it("reads as grams under a kilo", () => {
    expect(looseLabel(0.25, kg)).toBe("250 g");
    expect(looseLabel(1.5, kg)).toBe("1.5 kg");
    expect(looseLabel(0.5, litre)).toBe("500 ml");
    expect(looseLabel(2, pack)).toBeNull();
  });
});
