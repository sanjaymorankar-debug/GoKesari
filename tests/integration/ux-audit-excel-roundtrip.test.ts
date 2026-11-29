/**
 * docs/ux-audit-2026-11 (must-pass): Excel round trip on the one 12-column sheet — download, change online
 * price, in-shop price and stock on 3 rows, upload, the preview shows only those 3 rows with old → new, apply.
 * Also In Stock (Y/N) and "add to stock".
 */
import ExcelJS from "exceljs";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/server/auth", () => ({ auth: async () => null, handlers: {}, signIn: async () => {}, signOut: async () => {} }));

import { RULES } from "@/server/config/rules";
import { db } from "@/server/db";
import { platformSettings, shopProducts } from "@/server/db/schema";
import { applyUpload, buildTemplate, validateUpload } from "@/server/services/excel";
import { clearRuleCache } from "@/server/services/settings";
import { createCategory, createProduct, createShop, createShopProduct, createUser, linkShopCategory, resetDatabase } from "../helpers/fixtures";

async function setup(n: number) {
  await db
    .insert(platformSettings)
    .values({ key: "uxAudit2026", value: { ...RULES.uxAudit2026.defaults, oneProductsScreen: true } })
    .onConflictDoUpdate({ target: platformSettings.key, set: { value: { ...RULES.uxAudit2026.defaults, oneProductsScreen: true } } });
  clearRuleCache();
  const owner = await createUser({ role: "SHOP_OWNER" });
  const shop = await createShop(owner.id, { name: "Excel Shop", shopType: "DAIRY" });
  const category = await createCategory({ department: "DAIRY", name: "Milk XL" });
  await linkShopCategory(shop.id, category.id);
  const listings = [];
  for (let i = 0; i < n; i += 1) {
    const p = await createProduct(category.id, { name: `XL item ${i}` });
    listings.push(await createShopProduct(shop.id, p.id, { onlinePricePaise: 5000, offlinePricePaise: 5000, onlineStock: 10 }));
  }
  return { owner, shop, listings };
}

async function edit(buffer: ArrayBuffer, change: (sheet: ExcelJS.Worksheet, col: (h: string) => number) => void): Promise<ArrayBuffer> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  const sheet = wb.worksheets[0];
  const headers = (sheet.getRow(1).values as unknown[]).map((v) => String(v ?? ""));
  change(sheet, (h) => headers.indexOf(h));
  return wb.xlsx.writeBuffer() as Promise<ArrayBuffer>;
}

describe("Excel round trip (12 columns)", () => {
  beforeEach(async () => {
    await resetDatabase();
    clearRuleCache();
  });

  it("downloads 12 columns and shows only the 3 changed rows, each column old → new", async () => {
    const { owner, shop, listings } = await setup(5);
    const template = await buildTemplate(shop.id);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(template);
    expect((wb.worksheets[0].getRow(1).values as unknown[]).filter(Boolean)).toEqual([
      "GoKesari Product ID", "Your SKU", "Product Name", "Brand", "Pack Size", "Unit", "Category", "MRP", "Online Price", "In-shop Price", "In Stock (Y/N)", "Quantity",
    ]);
    const changed = await edit(template, (sheet, col) => {
      sheet.getRow(2).getCell(col("Online Price")).value = 55;
      sheet.getRow(3).getCell(col("In-shop Price")).value = 48;
      sheet.getRow(4).getCell(col("Quantity")).value = 25;
    });
    const preview = await validateUpload({ shopId: shop.id, fileName: "mine.xlsx", buffer: changed, uploadType: "PRICES" }, { id: owner.id, role: "SHOP_OWNER" });
    const updates = preview.rows.filter((r) => r.status === "VALID");
    expect(updates).toHaveLength(3);
    expect(preview.rows.filter((r) => r.status === "NO_CHANGE")).toHaveLength(2);
    expect(updates.map((u) => [u.differencePaise, u.offlineDifferencePaise, u.quantityDifference])).toEqual([
      // Pre-filled cells that were not touched are "no change" (difference 0).
      [500, 0, 0],
      [0, -200, 0],
      [0, 0, 15],
    ]);
    await applyUpload(preview.uploadId, { id: owner.id, role: "SHOP_OWNER" });
    const rows = await Promise.all(listings.slice(0, 3).map(async (l) => (await db.select().from(shopProducts).where(eq(shopProducts.id, l.id)))[0]));
    expect(rows.map((r) => [r.onlinePricePaise, r.offlinePricePaise, Number(r.onlineStock)])).toEqual([
      [5500, 5000, 10],
      [5000, 4800, 10],
      [5000, 5000, 25],
    ]);
  });

  it("In Stock N / Y and add-to-stock", async () => {
    const { owner, shop, listings } = await setup(3);
    const template = await buildTemplate(shop.id);
    const changed = await edit(template, (sheet, col) => {
      sheet.getRow(2).getCell(col("In Stock (Y/N)")).value = "N";
      sheet.getRow(3).getCell(col("Quantity")).value = 5;
    });
    const preview = await validateUpload({ shopId: shop.id, fileName: "mine.xlsx", buffer: changed, uploadType: "PRICES" }, { id: owner.id, role: "SHOP_OWNER" });
    expect(preview.rows.filter((r) => r.status === "VALID")).toHaveLength(2);
    await applyUpload(preview.uploadId, { id: owner.id, role: "SHOP_OWNER" }, { stockMode: "ADD" });
    const [a] = await db.select().from(shopProducts).where(eq(shopProducts.id, listings[0].id));
    const [b] = await db.select().from(shopProducts).where(eq(shopProducts.id, listings[1].id));
    expect([a.isAvailable, Number(a.onlineStock)]).toEqual([false, 0]);
    expect(Number(b.onlineStock)).toBe(15);

    const back = await edit(await buildTemplate(shop.id), (sheet, col) => {
      sheet.getRow(2).getCell(col("In Stock (Y/N)")).value = "Y";
      sheet.getRow(2).getCell(col("Quantity")).value = null;
    });
    const p2 = await validateUpload({ shopId: shop.id, fileName: "mine2.xlsx", buffer: back, uploadType: "PRICES" }, { id: owner.id, role: "SHOP_OWNER" });
    await applyUpload(p2.uploadId, { id: owner.id, role: "SHOP_OWNER" });
    const [a2] = await db.select().from(shopProducts).where(eq(shopProducts.id, listings[0].id));
    expect([a2.isAvailable, a2.trackInventory]).toEqual([true, false]);
  });
});
