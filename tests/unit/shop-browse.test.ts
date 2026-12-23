import { describe, expect, it } from "vitest";

import { browseProducts, browseQueryString, nameTokens, parseBrowseFilters, parsePriceRange, type BrowseIndexRow } from "@/lib/shop-browse";

const row = (name: string, rupees: number | null = 50, more: Partial<BrowseIndexRow> = {}): BrowseIndexRow => ({
  shopProductId: name,
  name,
  categoryName: "General",
  pricePaise: rupees == null ? null : rupees * 100,
  percentOff: 0,
  buyable: true,
  ...more,
});
const none = parseBrowseFilters({});

/** The shop of the owner's video (16-Dec-2026): everything in one category, so only the names tell products apart. */
const agarbatti = [
  row("Sarvottam 2 in 1 Agarbatti 100g", 65),
  row("Sarvottam 2 in 1 Agarbatti 33g", 25),
  row("Sarvottam Chandan Agarbatti 100g", 65),
  row("Sarvottam Chandan Agarbatti 33g", 25),
  row("Sarvottam Chandan Dhoop Stick 50 g", 50),
  row("Sarvottam Fantasy Dhoop Stick 50g", 50),
  row("Sarvottam Deep Batti (Cotton) Pack", 60),
  row("Sarvottam Ful Batti (Cotton) Pack", 60),
];

describe("shop browse address", () => {
  it("reads and writes the same filters, and ignores what it does not know", () => {
    const f = parseBrowseFilters({ q: " dhoop ", cat: "General", type: "stick", size: "50g", price: "50-100", stock: "1", sort: "price_asc", page: "3" });
    expect(parseBrowseFilters(Object.fromEntries(new URLSearchParams(browseQueryString(f))))).toEqual(f);
    expect(browseQueryString(none)).toBe("");
    expect(parseBrowseFilters({ sort: "evil", price: "9-1", q: ["a", "b"] })).toMatchObject({ sort: "shop", price: null, q: "a" });
  });
  it("price ranges", () => {
    expect(parsePriceRange("500-")).toEqual({ min: 500, max: null });
    expect(parsePriceRange("50-50")).toBeNull();
    expect(parsePriceRange("x")).toBeNull();
  });
});

describe("filters read from product names", () => {
  it("splits words and pack sizes", () => {
    const t = nameTokens("Chandan Dhoop Stick 50 GM (1.5 kg) Pack");
    expect([...t.sizes]).toEqual([["50g", "50 g"], ["1.5kg", "1.5 kg"]]);
    expect([...t.words.keys()]).toEqual(["chandan", "dhoop", "stick"]);
    expect([...nameTokens("5 in 1 Gold").sizes]).toEqual([]);
    expect([...nameTokens("शुद्ध तूप 500 g").words.keys()]).toEqual(["शुद्ध", "तूप"]);
  });
  it("offers the kinds of product, not the maker's name on every one", () => {
    const { facets } = browseProducts(agarbatti, none);
    const labels = facets.types.map((f) => `${f.label} ${f.count}`);
    expect(labels).toContain("Agarbatti 4");
    expect(labels).toContain("Dhoop 2");
    expect(labels.join()).not.toContain("Sarvottam");
    // "Dhoop Stick" always go together: one choice.
    expect(labels.join()).not.toContain("Stick");
    expect(facets.sizes.map((f) => `${f.label} ${f.count}`)).toEqual(["33 g 2", "50 g 2", "100 g 2"]);
  });
  it("a filter's own choices stay open while the others narrow", () => {
    const { ids, facets } = browseProducts(agarbatti, { ...none, type: "agarbatti", size: "33g" });
    expect(ids).toEqual(["Sarvottam 2 in 1 Agarbatti 33g", "Sarvottam Chandan Agarbatti 33g"]);
    expect(facets.sizes.map((f) => f.label)).toEqual(["33 g", "100 g"]);
    expect(facets.types.find((f) => f.value === "agarbatti")?.count).toBe(2);
  });
});

describe("size filter on products sold in packs", () => {
  it("finds a product by any of its pack sizes, beside single-size products", () => {
    const rows = [row("Sugar Madhur", 75, { packLabels: ["1 kg", "5 kg"] }), row("Atta 5 KG"), row("Poha 500 g")];
    expect(browseProducts(rows, { ...none, size: "5kg" }).ids).toEqual(["Sugar Madhur", "Atta 5 KG"]);
    expect(browseProducts(rows, none).facets.sizes.map((f) => `${f.label} ${f.count}`)).toEqual(["500 g 1", "1 kg 1", "5 kg 2"]);
  });
});

describe("filtering and sorting", () => {
  const rows = [
    row("Out", 10, { buyable: false, categoryName: "A" }),
    row("Cheap", 20, { categoryName: "A" }),
    row("Dear", 200, { categoryName: "B", percentOff: 10 }),
    row("No price", null, { categoryName: "B", buyable: false }),
    row("Middle", 100, { categoryName: "B", percentOff: 30 }),
  ];
  const ids = (f: Partial<typeof none>) => browseProducts(rows, { ...none, ...f }).ids;
  it("the shop's order keeps each category together, buyable first", () => {
    expect(ids({})).toEqual(["Cheap", "Out", "Dear", "Middle", "No price"]);
  });
  it("sorts by price, discount and name with what cannot be bought last", () => {
    expect(ids({ sort: "price_asc" })).toEqual(["Cheap", "Middle", "Dear", "Out", "No price"]);
    expect(ids({ sort: "price_desc" })).toEqual(["Dear", "Middle", "Cheap", "Out", "No price"]);
    expect(ids({ sort: "discount" }).slice(0, 2)).toEqual(["Middle", "Dear"]);
    expect(ids({ sort: "name" }).slice(0, 3)).toEqual(["Cheap", "Dear", "Middle"]);
  });
  it("filters by price, stock, offer and category", () => {
    expect(ids({ price: "100-200" })).toEqual(["Middle"]);
    expect(ids({ inStock: true })).not.toContain("Out");
    expect(ids({ offer: true })).toEqual(["Dear", "Middle"]);
    expect(ids({ cat: "A" })).toEqual(["Cheap", "Out"]);
  });
  it("offers no price filter when all prices are in one band", () => {
    expect(browseProducts([row("a", 10), row("b", 20)], none).facets.prices).toEqual([]);
  });
});

describe("searching a shop (owner, 24 Dec 2026: \"sugar\" showed salt first)", () => {
  const sweet = { categoryName: "Sugar, Salt & Sweeteners" };
  const rows = [
    row("JAGGERY POWDER", 60, sweet),
    row("SALT TATA", 33, sweet),
    row("SUGAR", 56, sweet),
    row("SUGAR PITHI - Powdered Sugar (Loose)", 60, sweet),
    row("RED LABEL", 90, { categoryName: "Tea & Coffee" }),
    row("NESCAFE COFFEE", 90, { categoryName: "Tea & Coffee" }),
    row("DIGESTIVE SUGAR FREE", 40, { categoryName: "Biscuits" }),
    row("TOOR DAL", 150, { categoryName: "Pulses", searchText: "toor dal | अरहर दाल | तूर डाळ" }),
  ];
  const find = (q: string, listed = rows) => browseProducts(listed, { ...none, q }).ids;
  it("shows what is named for the search first and leaves out the category's other goods", () => {
    const listed = rows.filter((r) => /sugar/i.test(`${r.name} ${r.categoryName}`));
    expect(find("sugar", listed)).toEqual(["SUGAR", "SUGAR PITHI - Powdered Sugar (Loose)", "JAGGERY POWDER", "DIGESTIVE SUGAR FREE"]);
  });
  it("puts names that begin with the search before names that only mention it", () => {
    const listed = [
      row("KELLOGGS MUSALI NO ADDED SUGAR", 385, { categoryName: "Breakfast" }),
      row("PATANJALI KHAND", 138, { categoryName: "Health", searchText: "patanjali khand | खांड | sugar" }),
      row("SUGAR", 56, sweet),
    ];
    expect(find("sugar", listed)).toEqual(["PATANJALI KHAND", "SUGAR", "KELLOGGS MUSALI NO ADDED SUGAR"]);
  });
  it("keeps a product whose name does not say what it is", () => {
    expect(find("tea", rows.filter((r) => r.categoryName.startsWith("Tea")))).toEqual(["RED LABEL"]);
  });
  it("matches Hindi and Marathi names", () => {
    expect(find("तूर", rows.slice(-1))).toEqual(["TOOR DAL"]);
  });
  it("leaves the order alone without a search", () => {
    expect(browseProducts(rows.slice(0, 3), none).ids).toEqual(["JAGGERY POWDER", "SALT TATA", "SUGAR"]);
  });
});

describe("festival and loose / packed (/puja)", () => {
  const rows = [
    row("Diwali Kit", 200, { festivals: ["diwali"], loose: false }),
    row("Marigold", null, { festivals: ["diwali", "dasara"], loose: true, buyable: false }),
    row("Kapur", 50, { festivals: [], loose: false }),
  ];
  it("narrows by each, and counts the other choices", () => {
    const f = parseBrowseFilters({ festival: "diwali", kind: "loose" });
    const r = browseProducts(rows, f);
    expect(r.ids).toEqual(["Marigold"]);
    expect(r.facets.kinds).toEqual([
      { value: "packed", label: "packed", count: 1 },
      { value: "loose", label: "loose", count: 1 },
    ]);
    expect(browseQueryString(f)).toBe("festival=diwali&kind=loose");
  });
  it("leaves a shop's own list alone", () => {
    const r = browseProducts(agarbatti, parseBrowseFilters({ festival: "diwali", kind: "loose" }));
    expect(r.ids).toHaveLength(agarbatti.length);
    expect([r.facets.festivals, r.facets.kinds]).toEqual([[], []]);
  });
});
