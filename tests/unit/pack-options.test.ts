/** docs/food-pack-sizes-2026-12: pack sizes on food listings — parsing, defaults and the guest cart. */
import { describe, expect, it } from "vitest";

import { addGuestCartLine, emptyGuestCart, parseGuestCart, setGuestCartLine } from "@/lib/guest-cart";
import {
  cartLineKey,
  nameWithPack,
  normalisePacks,
  packSizeText,
  packSummary,
  parsePackList,
  parsePackSize,
  resolvePack,
} from "@/lib/pack-options";
import { rowErrors } from "@/server/product-import/preview-checks";

const size = (text: string) => parsePackSize(text)?.grams ?? null;
const ID = "11111111-1111-4111-8111-111111111111";

describe("parsePackSize / parsePackList", () => {
  it("reads the ways shops write weights", () => {
    expect(size("250 g")).toBe(250);
    expect(size("250gm")).toBe(250);
    expect(size("250 grm")).toBe(250);
    expect(size("1 KG")).toBe(1000);
    expect(size("0.5 kg")).toBe(500);
    expect(parsePackSize("1 pack")).toBeNull();
    expect(size("500 ml")).toBe(500);
    expect(size("0.29 kg")).toBe(290);
    expect(parsePackSize("1.5 Ltr")).toEqual({ key: "1500ml", label: "1.5 L", grams: 1500, unit: "ml" });
    expect(parsePackSize("100 pcs")).toEqual({ key: "100pcs", label: "100 pcs", grams: 100, unit: "pcs" });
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
    expect(parsePackList("500 ml, 1 kg")).toBeNull();
    expect(parsePackList("")).toBeNull();
    expect(parsePackList(undefined)).toBeNull();
  });
});

describe("packs with prices, volumes and MRP (all products, 23-Dec-2026)", () => {
  it("reads volumes, and each pack's price and MRP", () => {
    expect(parsePackList("1 L, 200 ml")?.map((p) => p.key)).toEqual(["200ml", "1l"]);
    expect(parsePackList("5 kg @ 375 MRP 445, 1 kg @ 75.50 MRP 90, 500 g")).toEqual([
      { key: "500g", label: "500 g", grams: 500 },
      { key: "1kg", label: "1 kg", grams: 1000, pricePaise: 7550, mrpPaise: 9000 },
      { key: "5kg", label: "5 kg", grams: 5000, pricePaise: 37500, mrpPaise: 44500 },
    ]);
    expect(parsePackList("1 kg @ 0, 5 kg @ 375")).toBeNull();
    expect(parsePackList("1 kg @ abc, 5 kg @ 375")).toBeNull();
  });
  it("leaves the prices out of what the shared catalogue keeps", () => {
    expect(packSizeText("5 kg @ 375 MRP 445, 1 kg @ 75")).toBe("1 kg, 5 kg");
    expect(packSizeText("500 g")).toBe("500 g");
    expect(packSizeText(undefined)).toBeUndefined();
  });
  it("keeps unit and MRP when read back", () => {
    const stored = [{ key: "1l", label: "1 L", grams: 1000, unit: "ml", pricePaise: 100, mrpPaise: 200, inStock: true }];
    expect(normalisePacks(stored)).toEqual(stored);
  });
  it("rejects an upload row whose pack price is above its MRP", () => {
    expect(rowErrors({ name: "Sugar", category: "Sugar", packSize: "1 kg @ 95 MRP 90, 5 kg @ 375" } as never)).toEqual(["1 kg pack: price ₹95.00 > MRP ₹90.00"]);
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

describe("named options (fragrances, owner 24-Dec-2026)", () => {
  it("reads an Options cell in its own order, with prices and MRPs", async () => {
    const { parseOptionList, rowPackList } = await import("@/lib/pack-options");
    expect(parseOptionList("Gulab @ 150 MRP 150, Fruti Garden @ 150, Fantsia")).toEqual([
      { key: "opt-gulab", label: "Gulab", grams: 1, unit: "opt", pricePaise: 15000, mrpPaise: 15000 },
      { key: "opt-fruti-garden", label: "Fruti Garden", grams: 2, unit: "opt", pricePaise: 15000 },
      { key: "opt-fantsia", label: "Fantsia", grams: 3, unit: "opt" },
    ]);
    expect(parseOptionList("Gulab")).toBeNull();
    expect(parseOptionList("Gulab @ 0, Rose @ 10")).toBeNull();
    // A Pack Size list wins; Options is read when there is none.
    expect(rowPackList("100 g, 500 g", "Gulab, Rose")?.map((p) => p.key)).toEqual(["100g", "500g"]);
    expect(rowPackList("500 g", "Gulab, Rose")?.map((p) => p.key)).toEqual(["opt-gulab", "opt-rose"]);
  });

  it("keeps stored options only with their name", async () => {
    const { normalisePacks } = await import("@/lib/pack-options");
    expect(
      normalisePacks([
        { key: "opt-rose", label: "Rose", grams: 2, unit: "opt", pricePaise: 15000, inStock: true },
        { key: "opt-gulab", label: "Gulab", grams: 1, unit: "opt", pricePaise: 15000, inStock: false },
        { grams: 3, unit: "opt", pricePaise: 15000, inStock: true },
      ])?.map((p) => [p.key, p.label, p.inStock]),
    ).toEqual([
      ["opt-gulab", "Gulab", false],
      ["opt-rose", "Rose", true],
    ]);
  });
});

describe("a photo for each pack (owner 24-Dec-2026)", () => {
  it("reads a pack's photo number from a bulk-upload cell and keeps it when stored", async () => {
    const { normalisePacks, parseOptionList, parsePackList, rowPackList } = await import("@/lib/pack-options");
    expect(parsePackList("100 g @ 50 MRP 50 photo 1, 500 g @ 1300 MRP 1300 Photo 2")).toEqual([
      { key: "100g", label: "100 g", grams: 100, pricePaise: 5000, mrpPaise: 5000, photo: 1 },
      { key: "500g", label: "500 g", grams: 500, pricePaise: 130000, mrpPaise: 130000, photo: 2 },
    ]);
    expect(parseOptionList("Gulab @ 150 photo 3, Rose @ 150")?.map((p) => [p.label, p.photo ?? null])).toEqual([
      ["Gulab", 3],
      ["Rose", null],
    ]);
    // Out of range: not a photo, and not a pack either.
    expect(rowPackList("100 g photo 11, 500 g", null)).toBeNull();
    expect(normalisePacks([{ key: "100g", label: "100 g", grams: 100, pricePaise: 5000, inStock: true, photo: 2, imageUrl: "x" }])).toEqual([
      { key: "100g", label: "100 g", grams: 100, pricePaise: 5000, inStock: true, photo: 2 },
    ]);
    expect(normalisePacks([{ grams: 100, pricePaise: 5000, inStock: true, photo: 0 }])?.[0].photo).toBeUndefined();
  });
});
