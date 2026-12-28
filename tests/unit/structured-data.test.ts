/** docs/seo-2026-12: structured data says what the page shows, and nothing it does not. */
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/env", () => ({ isProductionSite: () => true, getEnv: () => ({ KYC_PRODUCTION_HOST: "gokesari.com" }) }));

import { breadcrumbLd, jsonLdText, organizationLd, productLd, shopLd } from "@/lib/structured-data";

const ID = "08ddefd2-f514-4315-bece-35fe56084dd6";
const IMG = "/api/images/05e82f9b-23bb-4e8b-8d1e-7c65e2e96004";
const offer = { shopName: "Shop A", shopSlug: "shop-a", onlinePricePaise: 5700, onlineSaleEnabled: true, isAvailable: true, trackInventory: false, onlineStock: 0, packOptions: null };
const product = { id: ID, name: "Duracell Big", categoryName: "Household", images: [IMG, IMG, null, "data:image/png;base64,x"], offers: [offer] };
const shop = {
  slug: "ekta", name: "Ekta Foods", shopType: "SWEET_SHOP", addressLine1: "Shop 4", addressLine2: null, area: "Kharadi", city: "Pune", state: "Maharashtra", pincode: "411014",
  latitude: "18.55", longitude: "73.94", logoUrl: null, ratingAvgX100: 0, ratingCount: 0,
  openingHours: [{ day: 0, open: "00:00", close: "00:00", closed: true }, { day: 1, open: "17:30", close: "02:00" }],
};
const offersOf = (o: object) => productLd({ ...product, offers: [{ ...offer, ...o }] })?.offers as Record<string, unknown>[] | undefined;

describe("productLd", () => {
  it("gives each shop's own price in rupees, with full photo addresses", () => {
    const ld = productLd({ ...product, offers: [offer, { ...offer, shopName: "Shop B", shopSlug: "shop-b", onlinePricePaise: 5550 }] })!;
    expect(ld.image).toEqual([`https://gokesari.com${IMG}?size=large`]);
    expect((ld.offers as Record<string, unknown>[]).map((o) => [o.price, o.priceCurrency, o.availability, o.url])).toEqual([
      ["57.00", "INR", "https://schema.org/InStock", `https://gokesari.com/products/${ID}?shop=shop-a`],
      ["55.50", "INR", "https://schema.org/InStock", `https://gokesari.com/products/${ID}?shop=shop-b`],
    ]);
    expect(JSON.stringify(ld)).not.toMatch(/lowPrice|AggregateOffer/);
  });

  it("says when an item is out of stock or sold only at the shop", () => {
    expect(offersOf({ trackInventory: true })![0].availability).toBe("https://schema.org/OutOfStock");
    expect(offersOf({ isAvailable: false })![0].availability).toBe("https://schema.org/OutOfStock");
    expect(offersOf({ onlineSaleEnabled: false })![0].availability).toBe("https://schema.org/InStoreOnly");
  });

  it("lists each priced pack, and leaves the product out when no price is shown", () => {
    const pack = (key: string, grams: number, pricePaise: number | null, inStock = true) => ({ key, label: `${grams} g`, grams, pricePaise, inStock });
    const packs = offersOf({ onlinePricePaise: null, packOptions: [pack("250g", 250, 10000), pack("500g", 500, 19000, false), pack("1kg", 1000, null)] })!;
    expect(packs.map((o) => [o.name, o.price, o.availability])).toEqual([
      ["250 g", "100.00", "https://schema.org/InStock"],
      ["500 g", "190.00", "https://schema.org/OutOfStock"],
    ]);
    expect(productLd({ ...product, offers: [{ ...offer, onlinePricePaise: null }] })).toBeNull();
  });

  it("names a GTIN only when it has a GTIN's length", () => {
    expect(productLd({ ...product, gtin: "8901030865278" })!.gtin).toBe("8901030865278");
    expect(productLd({ ...product, gtin: "12345" })).not.toHaveProperty("gtin");
  });
});

describe("shopLd", () => {
  it("describes the shop with its address and open days, and no rating before the first one", () => {
    const ld = shopLd(shop, { phone: null, photos: [] });
    expect(ld).toMatchObject({ "@type": "Store", url: "https://gokesari.com/shops/ekta", address: { streetAddress: "Shop 4, Kharadi", addressLocality: "Pune", postalCode: "411014", addressCountry: "IN" }, geo: { latitude: 18.55, longitude: 73.94 } });
    expect(ld.openingHoursSpecification).toEqual([{ "@type": "OpeningHoursSpecification", dayOfWeek: "Monday", opens: "17:30", closes: "02:00" }]);
    for (const absent of ["aggregateRating", "telephone", "image", "description"]) expect(ld).not.toHaveProperty(absent);
  });

  it("uses the closest kind of shop, and the rating the page shows", () => {
    const kind = (shopType: string) => shopLd({ ...shop, shopType }, { phone: null, photos: [] })["@type"];
    expect([kind("GROCERY_KIRANA"), kind("RESTAURANT"), kind("CONSULTANT")]).toEqual(["GroceryStore", "Restaurant", "LocalBusiness"]);
    expect(shopLd({ ...shop, ratingAvgX100: 433, ratingCount: 12 }, { phone: "9999999999", photos: [IMG] })).toMatchObject({ telephone: "9999999999", aggregateRating: { ratingValue: "4.3", ratingCount: 12 } });
  });
});

it("numbers the breadcrumb from Home", () => {
  expect((breadcrumbLd([{ name: "Shops", path: "/shops" }]).itemListElement as Record<string, unknown>[]).map((s) => [s.position, s.name, s.item])).toEqual([
    [1, "Home", "https://gokesari.com/"],
    [2, "Shops", "https://gokesari.com/shops"],
  ]);
});

it("cannot be broken out of by a name", () => {
  const text = jsonLdText([organizationLd(), { "@type": "Product", name: "</script><script>alert(1)" }]);
  expect(text).not.toContain("<");
  expect(JSON.parse(text)["@graph"][1].name).toBe("</script><script>alert(1)");
});
