/** docs/food-pack-sizes-2026-12: pack sizes on food listings — parsing, defaults and the guest cart. */
import { describe, expect, it } from "vitest";

import { addGuestCartLine, emptyGuestCart, parseGuestCart, setGuestCartLine } from "@/lib/guest-cart";
import {
  cartLineKey,
  nameWithPack,
  normalisePacks,
  packSummary,
  parsePackList,
  parsePackWeight,
  resolvePack,
} from "@/lib/pack-options";
import { rowErrors } from "@/server/product-import/preview-checks";

const ID = "11111111-1111-4111-8111-111111111111";

describe("parsePackWeight / parsePackList", () => {
  it("reads the ways shops write weights", () => {
    expect(parsePackWeight("250 g")).toBe(250);
    expect(parsePackWeight("250gm")).toBe(250);
    expect(parsePackWeight("250 grm")).toBe(250);
    expect(parsePackWeight("1 KG")).toBe(1000);
    expect(parsePackWeight("0.5 kg")).toBe(500);
    expect(parsePackWeight("1 pack")).toBeNull();
    expect(parsePackWeight("500 ml")).toBeNull();
  });

  it("turns a list of two or more weights into packs, lightest first", () => {
    expect(parsePackList("1 kg, 250 g, 500 g")).toEqual([
      { key: "250g", label: "250 g", grams: 250 },
      { key: "500g", label: "500 g", grams: 500 },
      { key: "1kg", label: "1 kg", grams: 1000 },
    ]);
    expect(parsePackList("250g / 500g / 1kg")?.map((p) => p.key)).toEqual(["250g", "500g", "1kg"]);
  });

  it("leaves an ordinary pack size alone", () => {
    expect(parsePackList("500 g")).toBeNull();
    expect(parsePackList("500 ml, 1 l")).toBeNull();
    expect(parsePackList("")).toBeNull();
    expect(parsePackList(undefined)).toBeNull();
  });
});

describe("packs on a listing", () => {
  const packs = normalisePacks([
    { key: "1kg", grams: 1000, pricePaise: 80000, inStock: true },
    { key: "250g", grams: 250, pricePaise: null, inStock: true },
    { key: "500g", grams: 500, pricePaise: 42000, inStock: false },
  ])!;

  it("are stored lightest first with labels", () => {
    expect(packs.map((p) => p.label)).toEqual(["250 g", "500 g", "1 kg"]);
  });

  it("default to the first pack that can be bought", () => {
    expect(resolvePack(packs, "")?.key).toBe("1kg");
    expect(resolvePack(packs, "500g")?.key).toBe("500g");
    expect(resolvePack(packs, "2kg")).toBeNull();
  });

  it("summarise to the lowest price, on sale while one is priced, available while one is in stock", () => {
    expect(packSummary(packs)).toEqual({ pricePaise: 42000, saleEnabled: true, isAvailable: true });
    const unpriced = normalisePacks([{ grams: 250, pricePaise: null, inStock: true }])!;
    expect(packSummary(unpriced)).toEqual({ pricePaise: null, saleEnabled: false, isAvailable: true });
  });

  it("name the pack on orders and key cart lines by it", () => {
    expect(nameWithPack("Besan Ladoo", packs[1])).toBe("Besan Ladoo (500 g)");
    expect(nameWithPack("Milk", null)).toBe("Milk");
    expect(cartLineKey(ID, "500g")).toBe(`${ID}|500g`);
    expect(cartLineKey(ID, "")).toBe(ID);
  });

  it("drop malformed entries", () => {
    expect(normalisePacks(null)).toBeNull();
    expect(normalisePacks([])).toBeNull();
    expect(normalisePacks([{ grams: -1 }, { grams: 250, pricePaise: 0 }])).toEqual([
      { key: "250g", label: "250 g", grams: 250, pricePaise: null, inStock: true },
    ]);
  });
});

describe("guest cart with packs", () => {
  it("keeps one line per pack of the same product", () => {
    let cart = emptyGuestCart(1);
    let change = addGuestCartLine(cart, ID, 1, 2, "250g");
    expect(change.ok).toBe(true);
    cart = change.ok ? change.cart : cart;
    change = addGuestCartLine(cart, ID, 2, 3, "1kg");
    cart = change.ok ? change.cart : cart;
    change = addGuestCartLine(cart, ID, 1, 4, "250g");
    cart = change.ok ? change.cart : cart;
    expect(cart.lines).toEqual([
      { shopProductId: ID, quantity: 2, packKey: "250g" },
      { shopProductId: ID, quantity: 2, packKey: "1kg" },
    ]);
    cart = setGuestCartLine(cart, ID, 0, 5, "250g");
    expect(cart.lines).toEqual([{ shopProductId: ID, quantity: 2, packKey: "1kg" }]);
    const reread = parseGuestCart(JSON.stringify(cart), 6);
    expect(reread.lines).toEqual(cart.lines);
  });
});

describe("bulk upload rows with pack sizes", () => {
  it("need no MRP or Stock Qty", () => {
    expect(rowErrors({ name: "Besan Ladoo", category: "Sweets", packSize: "250 g, 500 g, 1 kg" } as never)).toEqual([]);
    expect(rowErrors({ name: "Besan Ladoo", category: "Sweets", packSize: "500 g" } as never)).toEqual([
      "MRP missing",
      "Stock Qty missing",
    ]);
  });
});
