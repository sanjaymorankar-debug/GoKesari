import { describe, expect, it } from "vitest";

import { expandQuery, shopTypesForQuery } from "@/server/ux-audit/search-terms";

describe("ux-audit search terms (A5)", () => {
  it("maps Marathi / Hindi words and spellings to the catalogue word", () => {
    expect(expandQuery("तूर डाळ")).toEqual(["तूर डाळ", "toor dal"]);
    expect(expandQuery("arhar dal")).toEqual(["arhar dal", "toor dal"]);
    expect(expandQuery("doodh")).toEqual(["doodh", "milk"]);
  });
  it("keeps a query that is already in catalogue words as one read", () => {
    expect(expandQuery("toor dal")).toEqual(["toor dal"]);
    expect(expandQuery("  ")).toEqual([]);
  });
  it("points everyday words at the kind of shop that sells them", () => {
    expect(shopTypesForQuery("milk")).toEqual(["DAIRY"]);
    expect(shopTypesForQuery("sweets")).toEqual(["SWEET_SHOP"]);
    expect(shopTypesForQuery("paracetamol")).toEqual(["PHARMACY"]);
    expect(shopTypesForQuery("तूर डाळ")).toContain("GROCERY_KIRANA");
    expect(shopTypesForQuery("book")).toEqual(["BOOKSTORE", "STATIONERY_STORE"]);
  });
  it("matches a shop type's label", () => {
    expect(shopTypesForQuery("supermarket", [{ key: "SUPERMARKET", label: "Supermarket" }])).toContain("SUPERMARKET");
  });
});
