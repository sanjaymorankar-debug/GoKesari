/** docs/seo-2026-12: titles, descriptions and canonical addresses. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const site = vi.hoisted(() => ({ production: false, AUTH_URL: "https://test.gokesari.com" as string | undefined }));
vi.mock("@/lib/env", () => ({
  isProductionSite: () => site.production,
  getEnv: () => ({ KYC_PRODUCTION_HOST: "gokesari.com", AUTH_URL: site.AUTH_URL }),
}));

import { categoryMeta, clip, pageMeta, placeName, productMeta, shopMeta, siteOrigin } from "@/lib/seo";

const ID = "08ddefd2-f514-4315-bece-35fe56084dd6";
const offer = { productName: "Duracell Big", categoryName: "Household", unit: "piece", shopId: "a", shopName: "Shop A", onlinePricePaise: 5700, onlineSaleEnabled: true, packOptions: null };

beforeEach(() => Object.assign(site, { production: false, AUTH_URL: "https://test.gokesari.com" }));

describe("siteOrigin", () => {
  it("is gokesari.com without www in production, and the site's own address elsewhere", () => {
    expect(siteOrigin()).toBe("https://test.gokesari.com");
    Object.assign(site, { production: true, AUTH_URL: "https://www.gokesari.com" });
    expect(siteOrigin()).toBe("https://gokesari.com");
    Object.assign(site, { production: false, AUTH_URL: undefined });
    expect(siteOrigin()).toBe("https://gokesari.com");
  });
});

describe("pageMeta", () => {
  it("gives an indexed page a canonical address, and a hidden one noindex instead", () => {
    const page = { path: "/shops", title: "Shops", description: "All shops" };
    expect(pageMeta(page)).toMatchObject({ title: "Shops", description: "All shops", alternates: { canonical: "/shops" } });
    expect(pageMeta(page).robots).toBeUndefined();
    expect(pageMeta({ ...page, index: false }).robots).toEqual({ index: false, follow: true });
    expect(pageMeta({ ...page, index: false }).alternates).toBeUndefined();
  });

  it("shares the page's own photo, else the GoKesari picture", () => {
    const page = { path: "/shops/a", title: "Shop A", description: "A shop" };
    expect(pageMeta(page)).toMatchObject({ openGraph: { title: "Shop A", url: "/shops/a", siteName: "GoKesari", images: [{ url: "/brand/share.png" }] }, twitter: { card: "summary_large_image" } });
    const photo = "/api/images/05e82f9b-23bb-4e8b-8d1e-7c65e2e96004";
    expect(pageMeta({ ...page, image: photo })).toMatchObject({ openGraph: { images: [{ url: `${photo}?size=large` }] }, twitter: { card: "summary" } });
    expect(pageMeta({ ...page, image: "data:image/png;base64,x" })).toMatchObject({ openGraph: { images: [{ url: "/brand/share.png" }] } });
  });

  it("ends a long description on a whole word", () => {
    const text = clip("Groceries and daily needs ".repeat(12));
    expect(text.length).toBeLessThanOrEqual(160);
    expect(text).toMatch(/(Groceries|and|daily|needs)…$/);
  });
});

describe("productMeta", () => {
  it("names the product and the price every shop asks, at one address", () => {
    const meta = productMeta(ID.toUpperCase(), [offer, { ...offer, shopId: "b", shopName: "Shop B" }], "(बॅटरी सेल)");
    expect(meta.title).toBe("Duracell Big – ₹57");
    expect(meta.description).toBe("Duracell Big (बॅटरी सेल), ₹57, from 2 local shops on GoKesari. Order online for delivery or pickup. Household.");
    expect(meta.alternates).toEqual({ canonical: `/products/${ID}` });
  });

  it("leaves the price out when shops differ, sell in packs or sell only at the shop", () => {
    for (const other of [{ onlinePricePaise: 5000 }, { packOptions: [{}] }, { onlineSaleEnabled: false }]) {
      expect(productMeta(ID, [offer, { ...offer, shopId: "b", ...other }], null).title).toBe("Duracell Big");
    }
    expect(productMeta(ID, [{ ...offer, onlineSaleEnabled: false }], null).description).toContain("Available at the shop.");
  });

  it("writes a loose item's price per kg", () => {
    expect(productMeta(ID, [{ ...offer, productName: "Cow Ghee", unit: "kg", onlinePricePaise: 70000 }], null).title).toBe("Cow Ghee – ₹700/kg");
  });
});

describe("shops and categories", () => {
  it("names a shop with its type and place, without repeating the city", () => {
    expect(placeName({ area: "Kharadi", city: "Pune" })).toBe("Kharadi, Pune");
    expect(placeName({ area: "pune", city: "Pune" })).toBe("Pune");
    expect(placeName({ area: "Kharadi, Pune", city: "Pune" })).toBe("Kharadi, Pune");
    expect(placeName({ area: null, city: "Pune" })).toBe("Pune");
    const meta = shopMeta({ slug: "ekta", name: "Ekta Foods", area: "Kharadi", city: "Pune", deliveryAvailable: true }, "Sweet Shop", { index: true });
    expect(meta.title).toBe("Ekta Foods – Sweet Shop, Kharadi, Pune");
    expect(meta.alternates).toEqual({ canonical: "/shops/ekta" });
  });

  it("keeps an empty category out of search", () => {
    const type = { key: "ARCHITECT", label: "Architect", standardGoods: ["House plans"] };
    expect(categoryMeta(type, { index: false }).robots).toEqual({ index: false, follow: true });
    expect(categoryMeta(type, { index: true }).robots).toBeUndefined();
  });
});
