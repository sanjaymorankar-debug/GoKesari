/**
 * docs/ux-audit-2026-11: the admin "Fix data" queue.
 *
 * `scanForFixes` proposes corrections; nothing changes until an operator / admin applies one.
 * Every proposal keeps the value it replaces (the backup), so `revertFix` puts it back. A
 * rejected proposal is not proposed again with the same value.
 *
 * Shop fixes need SHOP_UPDATE_ANY; product master and brand fixes need PRODUCT_APPROVE.
 */
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";

import { conflict, forbidden, notFound, validationFailed } from "@/lib/errors";
import { SHOP_TYPES } from "@/lib/shop-types";
import { can, PERMISSIONS } from "@/server/authz/permissions";
import { db } from "@/server/db";
import { brands, dataFixProposals, products, shopProducts, shops, type DataFixKind, type DataFixProposal, type UserRole } from "@/server/db/schema";
import { AUDIT_ACTIONS, recordAudit } from "@/server/services/audit";
import { areaForPincode } from "@/server/services/geo-areas";
import { ensureShopTypeCategory } from "@/server/services/shop-categories";
import { brandCase, cityFromDistrict, fixSpelling, impossiblePack, isPlaceholderName, shopTypeFromName, stripAddressFromName, titleCaseName } from "./data-fix-rules";

export interface FixActor {
  id: string;
  role: UserRole;
}

interface Proposal {
  kind: DataFixKind;
  entityType: "shop" | "product" | "brand";
  entityId: string;
  field: string;
  oldValue: unknown;
  newValue: unknown;
  reason: string;
  detail?: Record<string, unknown> | null;
}

/* ------------------------------------------------------------------ scan */

async function shopProposals(): Promise<Proposal[]> {
  const rows = await db
    .select({ id: shops.id, name: shops.name, city: shops.city, pincode: shops.pincode, shopType: shops.shopType })
    .from(shops)
    .where(isNull(shops.deletedAt))
    .limit(5000);
  const out: Proposal[] = [];
  const districts = new Map<string, string | null>();
  for (const s of rows) {
    // One proposal per field: the corrections are chained so the operator sees the final name.
    let name = s.name;
    const reasons: string[] = [];
    let kind: DataFixKind | null = null;
    const noAddress = stripAddressFromName(name);
    if (noAddress) {
      name = noAddress;
      reasons.push("the address is part of the name (it is shown separately)");
      kind = "SHOP_NAME_ADDRESS";
    }
    const spelt = fixSpelling(name);
    if (spelt) {
      name = spelt;
      reasons.push("spelling");
      kind ??= "SHOP_NAME_SPELLING";
    }
    const cased = titleCaseName(name);
    if (cased) {
      name = cased;
      reasons.push("capital letters");
      kind ??= "SHOP_NAME_CASE";
    }
    if (kind && name !== s.name) out.push({ kind, entityType: "shop", entityId: s.id, field: "name", oldValue: s.name, newValue: name, reason: `Shop name: ${reasons.join(", ")}.` });

    if (s.pincode) {
      if (!districts.has(s.pincode)) districts.set(s.pincode, (await areaForPincode(s.pincode).catch(() => null))?.district?.name ?? null);
      const city = cityFromDistrict(s.city ?? "", districts.get(s.pincode) ?? null) ?? fixSpelling(s.city ?? "");
      if (city && city !== s.city) out.push({ kind: "SHOP_CITY", entityType: "shop", entityId: s.id, field: "city", oldValue: s.city, newValue: city, reason: `City from PIN code ${s.pincode}: "${s.city}" → "${city}" (a wrong city drops the shop out of city results).` });
    }

    const type = shopTypeFromName(s.name, s.shopType);
    if (type) out.push({ kind: "SHOP_TYPE", entityType: "shop", entityId: s.id, field: "shopType", oldValue: s.shopType, newValue: type, reason: `The name "${s.name}" does not fit the shop type ${s.shopType}. Check the licences before applying.` });
  }
  return out;
}

async function productProposals(): Promise<Proposal[]> {
  const rows = await db
    .select({
      id: products.id,
      name: products.name,
      brandId: products.brandId,
      kind: products.kind,
      netQuantity: products.netQuantity,
      netQuantityUnit: products.netQuantityUnit,
      unit: products.unit,
      unitSizeMilli: products.unitSizeMilli,
      createdAt: products.createdAt,
    })
    .from(products)
    .where(eq(products.isActive, true))
    .orderBy(products.createdAt)
    .limit(50000);
  const out: Proposal[] = [];
  const firstOf = new Map<string, (typeof rows)[number]>();
  for (const p of rows) {
    if (isPlaceholderName(p.name)) {
      out.push({ kind: "PRODUCT_PLACEHOLDER", entityType: "product", entityId: p.id, field: "isActive", oldValue: true, newValue: false, reason: `"${p.name}" is a category, not a product. Take it off the master list (shops keep it until then).` });
      continue;
    }
    const bad = impossiblePack(p);
    if (bad) out.push({ kind: "PRODUCT_PACK_SIZE", entityType: "product", entityId: p.id, field: "netQuantity", oldValue: { netQuantity: p.netQuantity, netQuantityUnit: p.netQuantityUnit }, newValue: null, reason: `"${p.name}" is listed as a ${bad}. Enter the real pack size.` });
    const key = [p.name.trim().toLowerCase().replace(/\s+/g, " "), p.brandId ?? "-", p.netQuantity ?? "-", (p.netQuantityUnit ?? p.unit).toLowerCase(), p.unitSizeMilli].join("|");
    const first = firstOf.get(key);
    if (!first) firstOf.set(key, p);
    else out.push({ kind: "PRODUCT_DUPLICATE", entityType: "product", entityId: p.id, field: "mergeInto", oldValue: null, newValue: first.id, reason: `"${p.name}" is listed twice with the same brand and pack. Merge it into the older entry: its shops move there.` });
  }
  return out;
}

async function brandProposals(): Promise<Proposal[]> {
  const rows = await db.select({ id: brands.id, name: brands.name }).from(brands).where(eq(brands.isActive, true)).limit(10000);
  return rows.flatMap((b) => {
    const fixed = brandCase(b.name);
    return fixed && fixed !== b.name ? [{ kind: "BRAND_CASE" as const, entityType: "brand" as const, entityId: b.id, field: "name", oldValue: b.name, newValue: fixed, reason: `Brand name casing: "${b.name}" → "${fixed}".` }] : [];
  });
}

/** Proposes every correction not already open, applied or rejected with the same value. */
export async function scanForFixes(): Promise<{ proposed: number }> {
  const all = [...(await shopProposals()), ...(await productProposals()), ...(await brandProposals())];
  if (all.length === 0) return { proposed: 0 };
  const seen = await db
    .select({ kind: dataFixProposals.kind, entityId: dataFixProposals.entityId, field: dataFixProposals.field, newValue: dataFixProposals.newValue, status: dataFixProposals.status })
    .from(dataFixProposals)
    .where(inArray(dataFixProposals.status, ["OPEN", "REJECTED", "APPLIED"]));
  const known = new Set(seen.map((s) => `${s.kind}|${s.entityId}|${s.field}|${JSON.stringify(s.newValue)}`));
  const fresh = all.filter((p) => !known.has(`${p.kind}|${p.entityId}|${p.field}|${JSON.stringify(p.newValue)}`));
  let proposed = 0;
  for (let i = 0; i < fresh.length; i += 200) {
    const rows = await db.insert(dataFixProposals).values(fresh.slice(i, i + 200)).onConflictDoNothing().returning({ id: dataFixProposals.id });
    proposed += rows.length;
  }
  return { proposed };
}

/* ------------------------------------------------------------- decisions */

function assertMay(actor: FixActor, p: Pick<DataFixProposal, "entityType">) {
  const need = p.entityType === "shop" ? PERMISSIONS.SHOP_UPDATE_ANY : PERMISSIONS.PRODUCT_APPROVE;
  if (!can(actor.role, need)) throw forbidden("Only operations can apply data fixes.");
}

async function load(id: string): Promise<DataFixProposal> {
  const [p] = await db.select().from(dataFixProposals).where(eq(dataFixProposals.id, id));
  if (!p) throw notFound("Fix");
  return p;
}

export async function listFixes(status: DataFixProposal["status"] = "OPEN", limit = 300) {
  const rows = await db.select().from(dataFixProposals).where(eq(dataFixProposals.status, status)).orderBy(desc(dataFixProposals.createdAt)).limit(limit);
  const shopIds = rows.filter((r) => r.entityType === "shop").map((r) => r.entityId);
  const productIds = rows.filter((r) => r.entityType === "product").map((r) => r.entityId);
  const brandIds = rows.filter((r) => r.entityType === "brand").map((r) => r.entityId);
  const names = new Map<string, string>();
  if (shopIds.length) for (const s of await db.select({ id: shops.id, name: shops.name }).from(shops).where(inArray(shops.id, shopIds))) names.set(s.id, s.name);
  if (productIds.length) for (const s of await db.select({ id: products.id, name: products.name }).from(products).where(inArray(products.id, productIds))) names.set(s.id, s.name);
  if (brandIds.length) for (const s of await db.select({ id: brands.id, name: brands.name }).from(brands).where(inArray(brands.id, brandIds))) names.set(s.id, s.name);
  return rows.map((r) => ({ ...r, entityName: names.get(r.entityId) ?? "—" }));
}

export async function fixCounts(): Promise<Record<string, number>> {
  const rows = await db.select({ kind: dataFixProposals.kind, n: sql<number>`count(*)::int` }).from(dataFixProposals).where(eq(dataFixProposals.status, "OPEN")).groupBy(dataFixProposals.kind);
  return Object.fromEntries(rows.map((r) => [r.kind, Number(r.n)]));
}

/** Applies one proposal. `value` is the operator's own value where the proposal has none (pack size) or they changed it. */
export async function applyFix(id: string, actor: FixActor, value?: unknown): Promise<DataFixProposal> {
  const p = await load(id);
  assertMay(actor, p);
  if (p.status !== "OPEN") throw conflict("This fix has already been decided.");
  const newValue = value === undefined ? p.newValue : value;
  if (newValue == null) throw validationFailed("Enter the corrected value first.");
  return db.transaction(async (tx) => {
    let detail: Record<string, unknown> | null = null;
    let oldValue = p.oldValue;
    if (p.entityType === "shop") {
      const [shop] = await tx.select({ name: shops.name, city: shops.city, shopType: shops.shopType }).from(shops).where(eq(shops.id, p.entityId));
      if (!shop) throw notFound("Shop");
      const text = String(newValue).trim();
      if (!text) throw validationFailed("The value cannot be empty.");
      if (p.field === "name") { oldValue = shop.name; await tx.update(shops).set({ name: text, updatedAt: new Date() }).where(eq(shops.id, p.entityId)); }
      else if (p.field === "city") { oldValue = shop.city; await tx.update(shops).set({ city: text, updatedAt: new Date() }).where(eq(shops.id, p.entityId)); }
      else if (p.field === "shopType") {
        if (!SHOP_TYPES.some((t) => t.key === text)) throw validationFailed("Choose a known shop type.");
        oldValue = shop.shopType;
        await tx.update(shops).set({ shopType: text as never, updatedAt: new Date() }).where(eq(shops.id, p.entityId));
        // 0256: the type is shown as a category — swap the old type's category for the new one's.
        if (text !== shop.shopType) await ensureShopTypeCategory(tx, p.entityId, text, shop.shopType);
      } else throw validationFailed("Unknown field.");
      await recordAudit({ actorId: actor.id, actorRole: actor.role, action: AUDIT_ACTIONS.SHOP_UPDATED, entityType: "shop", entityId: p.entityId, previousValue: { [p.field]: oldValue }, newValue: { [p.field]: text, source: "fix_data", fixId: p.id } }, tx);
    } else if (p.entityType === "brand") {
      const [brand] = await tx.select({ name: brands.name }).from(brands).where(eq(brands.id, p.entityId));
      if (!brand) throw notFound("Brand");
      oldValue = brand.name;
      await tx.update(brands).set({ name: String(newValue).trim() }).where(eq(brands.id, p.entityId));
      await recordAudit({ actorId: actor.id, actorRole: actor.role, action: AUDIT_ACTIONS.BRAND_UPDATED, entityType: "brand", entityId: p.entityId, previousValue: { name: oldValue }, newValue: { name: newValue, source: "fix_data", fixId: p.id } }, tx);
    } else {
      const [product] = await tx.select().from(products).where(eq(products.id, p.entityId));
      if (!product) throw notFound("Product");
      if (p.kind === "PRODUCT_PLACEHOLDER") {
        oldValue = product.isActive;
        await tx.update(products).set({ isActive: false }).where(eq(products.id, p.entityId));
      } else if (p.kind === "PRODUCT_PACK_SIZE") {
        const v = newValue as { netQuantity?: unknown; netQuantityUnit?: unknown };
        const qty = Number(v?.netQuantity);
        const unit = String(v?.netQuantityUnit ?? "").trim().toLowerCase();
        if (!Number.isInteger(qty) || qty <= 1) throw validationFailed("Pack size must be a whole number above 1.");
        if (!["g", "kg", "ml", "l", "pcs", "piece", "pack"].includes(unit)) throw validationFailed("Unit: g, kg, ml, l, pcs, piece or pack.");
        oldValue = { netQuantity: product.netQuantity, netQuantityUnit: product.netQuantityUnit };
        await tx.update(products).set({ netQuantity: qty, netQuantityUnit: unit }).where(eq(products.id, p.entityId));
      } else if (p.kind === "PRODUCT_DUPLICATE") {
        const keepId = String(newValue);
        const keeperListings = await tx.select({ shopId: shopProducts.shopId }).from(shopProducts).where(eq(shopProducts.productId, keepId));
        const carried = new Set(keeperListings.map((l) => l.shopId));
        const dupListings = await tx.select({ id: shopProducts.id, shopId: shopProducts.shopId }).from(shopProducts).where(eq(shopProducts.productId, p.entityId));
        const movable = dupListings.filter((l) => !carried.has(l.shopId)).map((l) => l.id);
        if (movable.length) await tx.update(shopProducts).set({ productId: keepId, updatedAt: new Date() }).where(inArray(shopProducts.id, movable));
        await tx.update(products).set({ isActive: false }).where(eq(products.id, p.entityId));
        oldValue = { isActive: product.isActive };
        detail = { movedListings: movable, keptAtDuplicate: dupListings.length - movable.length };
      } else throw validationFailed("Unknown fix.");
      await recordAudit({ actorId: actor.id, actorRole: actor.role, action: AUDIT_ACTIONS.MASTER_PRODUCT_UPDATED, entityType: "product", entityId: p.entityId, previousValue: oldValue, newValue: { value: newValue, kind: p.kind, source: "fix_data", fixId: p.id, ...(detail ?? {}) } }, tx);
    }
    const [done] = await tx
      .update(dataFixProposals)
      .set({ status: "APPLIED", oldValue: oldValue as never, newValue: newValue as never, detail, decidedBy: actor.id, decidedAt: new Date() })
      .where(and(eq(dataFixProposals.id, p.id), eq(dataFixProposals.status, "OPEN")))
      .returning();
    if (!done) throw conflict("This fix was decided by someone else just now.");
    return done;
  });
}

export async function rejectFix(id: string, actor: FixActor): Promise<void> {
  const p = await load(id);
  assertMay(actor, p);
  const [done] = await db.update(dataFixProposals).set({ status: "REJECTED", decidedBy: actor.id, decidedAt: new Date() }).where(and(eq(dataFixProposals.id, id), eq(dataFixProposals.status, "OPEN"))).returning({ id: dataFixProposals.id });
  if (!done) throw conflict("This fix has already been decided.");
}

/** Puts back what an applied fix changed. */
export async function revertFix(id: string, actor: FixActor): Promise<void> {
  const p = await load(id);
  assertMay(actor, p);
  if (p.status !== "APPLIED") throw conflict("Only an applied fix can be undone.");
  await db.transaction(async (tx) => {
    if (p.entityType === "shop") {
      const set = p.field === "name" ? { name: String(p.oldValue) } : p.field === "city" ? { city: String(p.oldValue ?? "") } : { shopType: String(p.oldValue) as never };
      await tx.update(shops).set({ ...set, updatedAt: new Date() }).where(eq(shops.id, p.entityId));
    } else if (p.entityType === "brand") {
      await tx.update(brands).set({ name: String(p.oldValue) }).where(eq(brands.id, p.entityId));
    } else if (p.kind === "PRODUCT_PLACEHOLDER") {
      await tx.update(products).set({ isActive: true }).where(eq(products.id, p.entityId));
    } else if (p.kind === "PRODUCT_PACK_SIZE") {
      const v = p.oldValue as { netQuantity: number | null; netQuantityUnit: string | null };
      await tx.update(products).set({ netQuantity: v.netQuantity, netQuantityUnit: v.netQuantityUnit }).where(eq(products.id, p.entityId));
    } else if (p.kind === "PRODUCT_DUPLICATE") {
      const moved = ((p.detail?.movedListings as string[] | undefined) ?? []);
      if (moved.length) await tx.update(shopProducts).set({ productId: p.entityId, updatedAt: new Date() }).where(inArray(shopProducts.id, moved));
      await tx.update(products).set({ isActive: true }).where(eq(products.id, p.entityId));
    }
    await tx.update(dataFixProposals).set({ status: "REVERTED", revertedAt: new Date() }).where(eq(dataFixProposals.id, p.id));
    await recordAudit({ actorId: actor.id, actorRole: actor.role, action: AUDIT_ACTIONS.MASTER_PRODUCT_UPDATED, entityType: p.entityType, entityId: p.entityId, previousValue: p.newValue, newValue: { value: p.oldValue, source: "fix_data_undo", fixId: p.id } }, tx);
  });
}
