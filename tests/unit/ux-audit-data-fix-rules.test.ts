import { describe, expect, it } from "vitest";

import { brandCase, cityFromDistrict, fixSpelling, impossiblePack, isPlaceholderName, shopTypeFromName, stripAddressFromName, titleCaseName } from "@/server/ux-audit/data-fix-rules";

describe("Fix data rules (docs/ux-audit-2026-11)", () => {
  it("title-cases shouted or lower-case shop names only", () => {
    expect(titleCaseName("SHREE GANESH KIRANA")).toBe("Shree Ganesh Kirana");
    expect(titleCaseName("sarvottam agarbatti and dhoop")).toBe("Sarvottam Agarbatti and Dhoop");
    expect(titleCaseName("Asmy Test2")).toBeNull();
    expect(titleCaseName("गणेश किराणा")).toBeNull();
  });
  it("fixes the misspellings seen in the audit", () => {
    expect(fixSpelling("Shree Neurotherphy Centre")).toBe("Shree Neurotherapy Centre");
    expect(fixSpelling("ABC Distrirbuter")).toBe("ABC Distributor");
    expect(fixSpelling("Good name")).toBeNull();
  });
  it("takes the address out of a shop name", () => {
    expect(stripAddressFromName("Smile Dental Clinic, Shop 4, FC Road, Pune 411004")).toBe("Smile Dental Clinic");
    expect(stripAddressFromName("Patil & Sons - Kothrud Pune")).toBe("Patil & Sons");
    expect(stripAddressFromName("Fresh, Tasty Sweets")).toBeNull();
  });
  it("checks the shop type against the name", () => {
    expect(shopTypeFromName("Smile Dental Clinic", "PHARMACY")).toBe("DOCTOR_CLINIC");
    expect(shopTypeFromName("Annapurna Caterers", "BOOKSTORE")).toBe("RESTAURANT");
    expect(shopTypeFromName("City Medicals", "PHARMACY")).toBeNull();
  });
  it("takes the city from the PIN code's district", () => {
    expect(cityFromDistrict("Pube 412207", "Pune")).toBe("Pune");
    expect(cityFromDistrict("Pube", "Pune")).toBe("Pune");
    expect(cityFromDistrict("Pune", "Pune")).toBeNull();
    expect(cityFromDistrict("Lonavala", "Pune")).toBeNull();
  });
  it("finds placeholders, brand casing and impossible packs", () => {
    expect(isPlaceholderName("bakery items")).toBe(true);
    expect(isPlaceholderName("Brown Bread")).toBe(false);
    expect(brandCase("parle")).toBe("Parle");
    expect(brandCase("BRITANNIA")).toBe("Britannia");
    expect(brandCase("ITC")).toBeNull();
    expect(brandCase("McVitie's")).toBeNull();
    expect(impossiblePack({ kind: "PACKAGED", netQuantity: 1, netQuantityUnit: "g", unit: "pack", unitSizeMilli: 1000 })).toBe("1 g pack");
    expect(impossiblePack({ kind: "PACKAGED", netQuantity: 200, netQuantityUnit: "g", unit: "pack", unitSizeMilli: 1000 })).toBeNull();
    expect(impossiblePack({ kind: "LOOSE", netQuantity: 1, netQuantityUnit: "g", unit: "kg", unitSizeMilli: 1000 })).toBeNull();
  });
});
