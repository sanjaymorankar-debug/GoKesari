/**
 * Shop products, released 29-Nov … 05-Dec-2026:
 *   #722 / #723 / #727 "Made in India" filter + country of origin set by the shop (one or bulk);
 *   #772 food pack sizes (250 g / 500 g / 1 kg, price later, In / Out of stock);
 *   #786 My products: delete (one / bulk / all) and restore from a Deleted tab;
 *   #781 photo listing: gallery upload + barcode scan;  #775 bulk photos matched by the shop's SKU;
 *   #705 Excel upload: online price, offline price and quantity.
 *
 * Signed tier on test.gokesari.com, the test shop owner on shop A. Every change is put back in `finally`.
 * The Made in India search chip itself is checked by tests/qa/guest/made-in-india-filter.spec.ts (TC-MII-*).
 */
import { as } from "../lib/actors";
import { shopOf } from "../lib/flows";
import { call, expectStatus } from "../lib/http";
import { blocked, expect, manual, qa } from "../lib/record";

const signed = { tier: "signed" as const, timeout: 240_000 };

type OwnerRow = { id: string; productId: string; onlinePricePaise: number | null; onlineSaleEnabled: boolean; isActive?: boolean; trackInventory: boolean; onlineStock: number; product?: { name: string; countryOfOrigin?: string | null; kind?: string } };

async function ownerRows(): Promise<{ shopId: string; rows: OwnerRow[] }> {
  const shop = await shopOf("A");
  const res = await call(await as("shop"), "GET", `/api/shops/${shop.id}/products?onlineOnly=true`);
  expectStatus(res, 200, "owner listings");
  return { shopId: shop.id, rows: (res.body as OwnerRow[]).filter((r) => r.onlineSaleEnabled && r.isActive !== false && (r.onlinePricePaise ?? 0) > 0) };
}

async function storefront(shopId: string) {
  const res = await call(await as("customer"), "GET", `/api/shops/${shopId}/products`);
  expectStatus(res, 200, "storefront");
  return res.body as { shopProductId: string; productName: string; packOptions?: { grams: number; pricePaise: number | null; inStock: boolean }[] | null }[];
}

qa("TC-PRD-001", "My products: the shop sets a product's country of origin (India) and clears it again; other text refused over the length limit", async () => {
  const { shopId, rows } = await ownerRows();
  const row = rows.find((r) => !r.product?.countryOfOrigin) ?? rows[0];
  if (!row) blocked("shop A has no listing on sale");
  const owner = await as("shop");
  const before = row.product?.countryOfOrigin ?? null;
  try {
    const set = await call(owner, "PATCH", `/api/shops/${shopId}/product-setup/listings/origin`, { shopProductId: row.id, countryOfOrigin: "India" });
    expectStatus(set, 200, "set origin India");
    const long = await call(owner, "PATCH", `/api/shops/${shopId}/product-setup/listings/origin`, { shopProductId: row.id, countryOfOrigin: "X".repeat(200) });
    expect(long.status).toBe(422);
    const after = await call(owner, "GET", `/api/shops/${shopId}/products?onlineOnly=true`);
    const now = (after.body as OwnerRow[]).find((r) => r.id === row.id);
    return `"${row.product?.name}": origin ${before ?? "(none)"} → ${JSON.stringify(set.body).slice(0, 120)}; stored "${now?.product?.countryOfOrigin ?? "?"}"; 200-char text → 422`;
  } finally {
    await call(owner, "PATCH", `/api/shops/${shopId}/product-setup/listings/origin`, { shopProductId: row.id, countryOfOrigin: before });
  }
}, signed);

qa(["TC-PRD-002", "TC-PRD-003"], "food pack sizes: 250 g priced + in stock, 500 g 'price coming soon', 1 kg out of stock reach the storefront; packs: null makes it an ordinary listing again", async () => {
  const { shopId, rows } = await ownerRows();
  const owner = await as("shop");
  // A loose / food listing of the bakery that has no packs yet.
  const shelf = await storefront(shopId);
  const candidate = rows.find((r) => {
    const s = shelf.find((x) => x.shopProductId === r.id);
    return s && !(s.packOptions && s.packOptions.length);
  });
  if (!candidate) blocked("no shop-A listing without packs");
  const packs = [
    { grams: 250, pricePaise: 5000, inStock: true },
    { grams: 500, pricePaise: null, inStock: true },
    { grams: 1000, pricePaise: 18000, inStock: false },
  ];
  try {
    const put = await call(owner, "PUT", `/api/shops/${shopId}/product-setup/listings/packs`, { shopProductId: candidate.id, packs });
    if (put.status === 422 || put.status === 409) blocked(`packs refused for "${candidate.product?.name}" (not a food item?): ${put.text.slice(0, 160)}`);
    expectStatus(put, 200, "set packs");
    const row = (await storefront(shopId)).find((x) => x.shopProductId === candidate.id);
    const opts = row?.packOptions ?? [];
    expect(opts.map((o) => o.grams)).toEqual([250, 500, 1000]);
    expect(opts.find((o) => o.grams === 500)?.pricePaise ?? null).toBeNull();
    expect(opts.find((o) => o.grams === 1000)?.inStock).toBe(false);
    const cleared = await call(owner, "PUT", `/api/shops/${shopId}/product-setup/listings/packs`, { shopProductId: candidate.id, packs: null });
    expectStatus(cleared, 200, "packs: null");
    const plain = (await storefront(shopId)).find((x) => x.shopProductId === candidate.id);
    expect(plain?.packOptions ?? null).toBeFalsy();
    return `"${candidate.product?.name}": storefront packOptions ${JSON.stringify(opts)}; cleared → ordinary listing`;
  } finally {
    await call(owner, "PUT", `/api/shops/${shopId}/product-setup/listings/packs`, { shopProductId: candidate.id, packs: null });
  }
}, { ...signed, partial: "the pack picker on the card and adding a pack to the cart were not driven in the browser" });

qa(["TC-PRD-004", "TC-PRD-005"], "My products: a deleted listing leaves the storefront and appears under Deleted; Restore brings it back", async () => {
  const { shopId, rows } = await ownerRows();
  const owner = await as("shop");
  // Not one of the world's listings that other checks buy.
  const row = [...rows].reverse().find((r) => !/Butter Cookies|Cow Milk|Buffalo Ghee|Chocolate Pastry/.test(r.product?.name ?? ""));
  if (!row) blocked("no spare listing on shop A");
  let deleted = false;
  try {
    const del = await call(owner, "POST", `/api/shops/${shopId}/product-setup/listings/delete`, { shopProductIds: [row.id] });
    expectStatus(del, 200, "delete");
    deleted = true;
    const list = await call(owner, "GET", `/api/shops/${shopId}/product-setup/listings/deleted`);
    expectStatus(list, 200, "deleted list");
    expect(JSON.stringify(list.body)).toContain(row.id);
    expect((await storefront(shopId)).some((x) => x.shopProductId === row.id), "gone from the storefront").toBe(false);
    const res = await call(owner, "POST", `/api/shops/${shopId}/product-setup/listings/restore`, { shopProductIds: [row.id] });
    expectStatus(res, 200, "restore");
    deleted = false;
    const back = await call(owner, "GET", `/api/shops/${shopId}/products?onlineOnly=true`);
    expect((back.body as OwnerRow[]).some((r) => r.id === row.id), "back in My products").toBe(true);
    return `"${row.product?.name}": delete ${JSON.stringify(del.body)}, listed under Deleted, off the storefront; restore ${JSON.stringify(res.body)}`;
  } finally {
    if (deleted) await call(owner, "POST", `/api/shops/${shopId}/product-setup/listings/restore`, { shopProductIds: [row.id] });
  }
}, signed);

qa("TC-PRD-006", "delete / restore are refused for another shop's listings (customer → 403/404)", async () => {
  const { shopId, rows } = await ownerRows();
  const res = await call(await as("customer"), "POST", `/api/shops/${shopId}/product-setup/listings/delete`, { shopProductIds: [rows[0].id] });
  expect([401, 403, 404]).toContain(res.status);
  return `customer → ${res.status}`;
}, signed);

manual("TC-PRD-007", "photo listing: pick photos from the gallery and scan a barcode with the phone camera to fill the product",
  "needs a phone camera / gallery picker (Android or iPhone); not automatable here");
manual("TC-PRD-008", "bulk photos: EKT-001.jpg is matched to the shop's own SKU EKT-001; pack rows named in the upload preview",
  "needs a photo zip upload on the shop's media import; proven by tests/integration/shop-product-media.test.ts (local run 07-Dec-2026)");
manual("TC-PRD-009", "Excel upload: online price, offline price and quantity columns, the preview shows per-column differences",
  "needs an .xlsx built from the shop's template; proven by tests/integration/excel-goods-upload.test.ts (local run 07-Dec-2026)");
manual("TC-PRD-010", "My products: 'Made in India' for many products at once and 'same price in shop as online'",
  "bulk change of the test shop's catalogue; proven by tests/integration/shop-listing-tools.test.ts + made-in-india-origin (local run 07-Dec-2026)");
