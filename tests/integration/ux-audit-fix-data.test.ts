/** docs/ux-audit-2026-11: Admin → Fix data — proposals, apply, reject, undo, permissions. */
import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/server/auth", () => ({ auth: async () => null, handlers: {}, signIn: async () => {}, signOut: async () => {} }));

import { db } from "@/server/db";
import { dataFixProposals, products, shopProducts, shops } from "@/server/db/schema";
import { applyFix, listFixes, rejectFix, revertFix, scanForFixes } from "@/server/ux-audit/data-fix";
import { createCategory, createProduct, createShop, createShopProduct, createUser, resetDatabase } from "../helpers/fixtures";

describe("Fix data queue", () => {
  beforeEach(resetDatabase);

  it("proposes shop fixes, applies one with the old value kept, and undoes it", async () => {
    const owner = await createUser({ role: "SHOP_OWNER" });
    const shop = await createShop(owner.id, { name: "SMILE DENTAL CLINIC, FC Road, Pune 411004", shopType: "PHARMACY" });
    const admin = await createUser({ role: "ADMIN" });
    expect((await scanForFixes()).proposed).toBeGreaterThanOrEqual(2);
    const open = await listFixes();
    const name = open.find((f) => f.entityId === shop.id && f.field === "name")!;
    expect(name.newValue).toBe("Smile Dental Clinic");
    expect(open.find((f) => f.entityId === shop.id && f.field === "shopType")?.newValue).toBe("DOCTOR_CLINIC");
    // Nothing changed yet.
    expect((await db.select().from(shops).where(eq(shops.id, shop.id)))[0].name).toBe("SMILE DENTAL CLINIC, FC Road, Pune 411004");
    await applyFix(name.id, admin);
    expect((await db.select().from(shops).where(eq(shops.id, shop.id)))[0].name).toBe("Smile Dental Clinic");
    await revertFix(name.id, admin);
    expect((await db.select().from(shops).where(eq(shops.id, shop.id)))[0].name).toBe("SMILE DENTAL CLINIC, FC Road, Pune 411004");
    // A second scan does not re-propose what was applied before, nor a rejected value.
    const type = open.find((f) => f.field === "shopType")!;
    await rejectFix(type.id, admin);
    await scanForFixes();
    expect((await listFixes()).some((f) => f.field === "shopType")).toBe(false);
    // A shop owner may not apply fixes.
    const again = (await listFixes())[0];
    if (again) await expect(applyFix(again.id, { id: owner.id, role: "SHOP_OWNER" })).rejects.toThrow();
  });

  it("merges a duplicate product (moving its shops) and undoes the merge", async () => {
    const admin = await createUser({ role: "ADMIN" });
    const category = await createCategory({ name: "Bread" });
    const keep = await createProduct(category.id, { name: "Brown Bread", unit: "piece" });
    const dup = await createProduct(category.id, { name: "Brown Bread", unit: "piece" });
    const owner = await createUser({ role: "SHOP_OWNER" });
    const shop = await createShop(owner.id, { name: "Bakery One", shopType: "BAKERY" });
    const listing = await createShopProduct(shop.id, dup.id);
    await scanForFixes();
    const merge = (await listFixes()).find((f) => f.kind === "PRODUCT_DUPLICATE")!;
    expect(merge.entityId).toBe(dup.id);
    expect(merge.newValue).toBe(keep.id);
    await applyFix(merge.id, admin);
    expect((await db.select().from(shopProducts).where(eq(shopProducts.id, listing.id)))[0].productId).toBe(keep.id);
    expect((await db.select().from(products).where(eq(products.id, dup.id)))[0].isActive).toBe(false);
    await revertFix(merge.id, admin);
    expect((await db.select().from(shopProducts).where(eq(shopProducts.id, listing.id)))[0].productId).toBe(dup.id);
    expect((await db.select().from(products).where(eq(products.id, dup.id)))[0].isActive).toBe(true);
  });

  it("takes placeholders off the master list and asks for a real pack size", async () => {
    const admin = await createUser({ role: "ADMIN" });
    const category = await createCategory({ name: "Bakery" });
    const placeholder = await createProduct(category.id, { name: "bakery items" });
    const cookies = await createProduct(category.id, { name: "Khari" });
    await db.update(products).set({ netQuantity: 1, netQuantityUnit: "g" }).where(eq(products.id, cookies.id));
    await scanForFixes();
    const fixes = await listFixes();
    const ph = fixes.find((f) => f.kind === "PRODUCT_PLACEHOLDER" && f.entityId === placeholder.id)!;
    await applyFix(ph.id, admin);
    expect((await db.select().from(products).where(eq(products.id, placeholder.id)))[0].isActive).toBe(false);
    const pack = fixes.find((f) => f.kind === "PRODUCT_PACK_SIZE" && f.entityId === cookies.id)!;
    await expect(applyFix(pack.id, admin)).rejects.toThrow(/value/);
    await applyFix(pack.id, admin, { netQuantity: 200, netQuantityUnit: "g" });
    const [row] = await db.select().from(products).where(eq(products.id, cookies.id));
    expect([row.netQuantity, row.netQuantityUnit]).toEqual([200, "g"]);
    const [stored] = await db.select().from(dataFixProposals).where(and(eq(dataFixProposals.id, pack.id)));
    expect(stored.oldValue).toEqual({ netQuantity: 1, netQuantityUnit: "g" });
  });
});
