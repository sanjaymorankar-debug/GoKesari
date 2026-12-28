/**
 * Delivery groups (docs/delivery-groups-2026-12): three admin-configurable groups, each with its delivery fee by
 * order value (actual cost for small orders, then a flat fee, then free for the customer). A shop's group = the admin override for that shop, else its shop type's group, else the first
 * group (DAILY_NEEDS) — and such a shop is listed under "Unmapped shops".
 */
import { and, asc, eq, gt, inArray, sql } from "drizzle-orm";

import { customerDeliveryFee, platformFeeFor, shopCapPaise, withDeliveryGst, type FeeRates, type FeeSlab } from "@/lib/delivery-fee-calc";
import { notFound, validationFailed } from "@/lib/errors";
import { db, type DbClient } from "@/server/db";
import { cartFeeQuotes, deliveryGroupShopOverrides, deliveryGroupShopTypes, deliveryGroups, orderDeliveryFees, shops, type DeliveryGroup, type UserRole } from "@/server/db/schema";
import { AUDIT_ACTIONS, recordAudit } from "@/server/services/audit";
import { dropKey, estimateDeliveryCost, type DropPoint } from "@/server/services/delivery-cost-estimate";
import { recoveredDeliveryGstRateBp } from "@/server/services/delivery-fee-gst";
import { getRule } from "@/server/services/settings";

export const FALLBACK_GROUP_ID = "DAILY_NEEDS";

export interface AdminActor {
  id: string;
  role?: UserRole | null;
}

export interface DeliveryFeeConfig {
  enabled: boolean;
  platformFeePaise: number;
  /** The platform fee is the higher of platformFeePaise and this share of the items (200 = 2%). */
  platformFeeBp: number;
  quoteLockMinutes: number;
}

export async function getDeliveryFeeConfig(): Promise<DeliveryFeeConfig> {
  const r = await getRule("deliveryFees");
  return { enabled: r.enabled, platformFeePaise: r.platformFeePaise, platformFeeBp: r.platformFeeBp, quoteLockMinutes: r.quoteLockMinutes };
}

export async function listGroups(client: DbClient = db): Promise<DeliveryGroup[]> {
  return client.select().from(deliveryGroups).orderBy(asc(deliveryGroups.createdAt), asc(deliveryGroups.id));
}

export interface ResolvedGroup {
  group: DeliveryGroup;
  /** OVERRIDE (admin chose it for this shop), SHOP_TYPE (default) or FALLBACK (unmapped). */
  source: "OVERRIDE" | "SHOP_TYPE" | "FALLBACK";
}

/** The group for each shop id (one query per source, not per shop). */
export async function resolveGroupsForShops(shopIds: string[], client: DbClient = db): Promise<Map<string, ResolvedGroup>> {
  const out = new Map<string, ResolvedGroup>();
  if (shopIds.length === 0) return out;
  const [groups, shopRows, overrides, typeMap] = await Promise.all([
    listGroups(client),
    client.select({ id: shops.id, shopType: shops.shopType }).from(shops).where(inArray(shops.id, shopIds)),
    client.select().from(deliveryGroupShopOverrides).where(inArray(deliveryGroupShopOverrides.shopId, shopIds)),
    client.select().from(deliveryGroupShopTypes),
  ]);
  const byId = new Map(groups.map((g) => [g.id, g]));
  const fallback = byId.get(FALLBACK_GROUP_ID) ?? groups[0];
  if (!fallback) throw notFound("Delivery group");
  const overrideBy = new Map(overrides.map((o) => [o.shopId, o.groupId]));
  const typeBy = new Map(typeMap.map((t) => [t.shopType, t.groupId]));
  for (const s of shopRows) {
    const oid = overrideBy.get(s.id);
    const tid = typeBy.get(s.shopType);
    const og = oid ? byId.get(oid) : undefined;
    const tg = tid ? byId.get(tid) : undefined;
    out.set(s.id, og ? { group: og, source: "OVERRIDE" } : tg ? { group: tg, source: "SHOP_TYPE" } : { group: fallback, source: "FALLBACK" });
  }
  return out;
}

export async function resolveGroupForShop(shopId: string, client: DbClient = db): Promise<ResolvedGroup> {
  const r = (await resolveGroupsForShops([shopId], client)).get(shopId);
  if (!r) throw notFound("Shop");
  return r;
}

/** Shops that fall back to group 1 because neither the shop nor its shop type is mapped. */
export async function listUnmappedShops(client: DbClient = db) {
  return client
    .select({ id: shops.id, name: shops.name, shopType: shops.shopType, status: shops.status })
    .from(shops)
    .leftJoin(deliveryGroupShopTypes, eq(deliveryGroupShopTypes.shopType, shops.shopType))
    .leftJoin(deliveryGroupShopOverrides, eq(deliveryGroupShopOverrides.shopId, shops.id))
    .where(sql`${deliveryGroupShopTypes.shopType} IS NULL AND ${deliveryGroupShopOverrides.shopId} IS NULL`)
    .orderBy(asc(shops.name));
}

export async function listShopTypeMappings(client: DbClient = db) {
  return client.select().from(deliveryGroupShopTypes).orderBy(asc(deliveryGroupShopTypes.shopType));
}

export async function listOverrides(client: DbClient = db) {
  return client
    .select({ shopId: deliveryGroupShopOverrides.shopId, shopName: shops.name, groupId: deliveryGroupShopOverrides.groupId, updatedAt: deliveryGroupShopOverrides.updatedAt })
    .from(deliveryGroupShopOverrides)
    .innerJoin(shops, eq(shops.id, deliveryGroupShopOverrides.shopId))
    .orderBy(asc(shops.name));
}

/* ------------------------------------------------------------ admin changes (all audited) */

export interface GroupPatch {
  /** null switches the shop's share off (the flat fee / free steps apply again). */
  shopCapBp?: number | null;
  name?: string;
  description?: string;
  customerFlatFeePaise?: number;
  /** null switches the slab off. */
  smallOrderMaxPaise?: number | null;
  freeAbovePaise?: number | null;
  isActive?: boolean;
}

export async function updateGroup(id: string, patch: GroupPatch, actor: AdminActor): Promise<DeliveryGroup> {
  if (patch.name != null && patch.name.trim().length < 2) throw validationFailed("Give the group a name.", { fields: { name: "Too short." } });
  if (patch.customerFlatFeePaise != null && (!Number.isInteger(patch.customerFlatFeePaise) || patch.customerFlatFeePaise < 0 || patch.customerFlatFeePaise > 100_000)) {
    throw validationFailed("The fee must be between ₹0 and ₹1,000.", { fields: { customerFlatFeePaise: "Between 0 and 100000 paise." } });
  }
  for (const [key, label] of [["smallOrderMaxPaise", "actual-cost limit"], ["freeAbovePaise", "free-delivery limit"]] as const) {
    const v = patch[key];
    if (v != null && (!Number.isInteger(v) || v < 0 || v > 10_000_000)) throw validationFailed(`The ${label} must be between ₹0 and ₹1,00,000.`, { fields: { [key]: "Between 0 and 10000000 paise." } });
  }
  if (patch.shopCapBp != null && (!Number.isInteger(patch.shopCapBp) || patch.shopCapBp < 0 || patch.shopCapBp > 10_000)) {
    throw validationFailed("The shop's share must be between 0% and 100%.", { fields: { shopCapBp: "Between 0 and 10000 basis points." } });
  }
  return db.transaction(async (tx) => {
    const [before] = await tx.select().from(deliveryGroups).where(eq(deliveryGroups.id, id)).for("update");
    if (!before) throw notFound("Delivery group");
    // The fallback group must stay active: unmapped shops depend on it.
    if (patch.isActive === false && id === FALLBACK_GROUP_ID) throw validationFailed("This group is the fallback for unmapped shops and cannot be switched off.");
    const small = patch.smallOrderMaxPaise === undefined ? before.smallOrderMaxPaise : patch.smallOrderMaxPaise;
    const free = patch.freeAbovePaise === undefined ? before.freeAbovePaise : patch.freeAbovePaise;
    if (small != null && free != null && free <= small) throw validationFailed("Free delivery must start above the actual-cost limit.", { fields: { freeAbovePaise: "Must be more than the actual-cost limit." } });
    const [after] = await tx
      .update(deliveryGroups)
      .set({
        ...(patch.name != null ? { name: patch.name.trim() } : {}),
        ...(patch.description != null ? { description: patch.description.trim() } : {}),
        ...(patch.customerFlatFeePaise != null ? { customerFlatFeePaise: patch.customerFlatFeePaise } : {}),
        ...(patch.smallOrderMaxPaise !== undefined ? { smallOrderMaxPaise: patch.smallOrderMaxPaise } : {}),
        ...(patch.freeAbovePaise !== undefined ? { freeAbovePaise: patch.freeAbovePaise } : {}),
        ...(patch.shopCapBp !== undefined ? { shopCapBp: patch.shopCapBp } : {}),
        ...(patch.isActive != null ? { isActive: patch.isActive } : {}),
        updatedBy: actor.id,
        updatedAt: new Date(),
      })
      .where(eq(deliveryGroups.id, id))
      .returning();
    await recordAudit(
      { actorId: actor.id, actorRole: actor.role ?? null, action: AUDIT_ACTIONS.DELIVERY_GROUP_UPDATED, entityType: "delivery_group", entityId: id, previousValue: pick(before), newValue: pick(after) },
      tx,
    );
    return after;
  });
}

const pick = (g: DeliveryGroup) => ({ name: g.name, description: g.description, customerFlatFeePaise: g.customerFlatFeePaise, smallOrderMaxPaise: g.smallOrderMaxPaise, freeAbovePaise: g.freeAbovePaise, shopCapBp: g.shopCapBp, isActive: g.isActive });

async function assertGroup(tx: DbClient, groupId: string) {
  const [g] = await tx.select({ id: deliveryGroups.id, isActive: deliveryGroups.isActive }).from(deliveryGroups).where(eq(deliveryGroups.id, groupId));
  if (!g) throw notFound("Delivery group");
  if (!g.isActive) throw validationFailed("That group is switched off.");
}

export async function mapShopType(shopType: string, groupId: string, actor: AdminActor): Promise<void> {
  await db.transaction(async (tx) => {
    await assertGroup(tx, groupId);
    const [before] = await tx.select().from(deliveryGroupShopTypes).where(eq(deliveryGroupShopTypes.shopType, shopType));
    await tx
      .insert(deliveryGroupShopTypes)
      .values({ shopType, groupId, updatedBy: actor.id })
      .onConflictDoUpdate({ target: deliveryGroupShopTypes.shopType, set: { groupId, updatedBy: actor.id, updatedAt: new Date() } });
    await recordAudit(
      { actorId: actor.id, actorRole: actor.role ?? null, action: AUDIT_ACTIONS.DELIVERY_GROUP_SHOP_TYPE_MAPPED, entityType: "delivery_group_shop_type", entityId: shopType, previousValue: { groupId: before?.groupId ?? null }, newValue: { groupId } },
      tx,
    );
  });
}

/** groupId null removes the override (the shop goes back to its shop type's group). */
export async function setShopOverride(shopId: string, groupId: string | null, actor: AdminActor): Promise<void> {
  await db.transaction(async (tx) => {
    const [shop] = await tx.select({ id: shops.id }).from(shops).where(eq(shops.id, shopId));
    if (!shop) throw notFound("Shop");
    const [before] = await tx.select().from(deliveryGroupShopOverrides).where(eq(deliveryGroupShopOverrides.shopId, shopId));
    if (groupId == null) {
      await tx.delete(deliveryGroupShopOverrides).where(eq(deliveryGroupShopOverrides.shopId, shopId));
    } else {
      await assertGroup(tx, groupId);
      await tx
        .insert(deliveryGroupShopOverrides)
        .values({ shopId, groupId, updatedBy: actor.id })
        .onConflictDoUpdate({ target: deliveryGroupShopOverrides.shopId, set: { groupId, updatedBy: actor.id, updatedAt: new Date() } });
    }
    await recordAudit(
      { actorId: actor.id, actorRole: actor.role ?? null, action: AUDIT_ACTIONS.DELIVERY_GROUP_SHOP_OVERRIDDEN, entityType: "shop", entityId: shopId, previousValue: { groupId: before?.groupId ?? null }, newValue: { groupId } },
      tx,
    );
  });
}

/* ------------------------------------------------------------ fees for a cart / an order */

export interface FeeContext extends DeliveryFeeConfig {
  groups: Map<string, ResolvedGroup>;
}

/** One load for the cart or checkout: the rule and each shop's group. With the rule off the groups are not read. */
export async function loadFeeContext(shopIds: string[], client: DbClient = db): Promise<FeeContext> {
  const config = await getDeliveryFeeConfig();
  if (!config.enabled) return { ...config, groups: new Map() };
  return { ...config, groups: await resolveGroupsForShops([...new Set(shopIds)], client) };
}

export interface OrderFees {
  deliveryFeePaise: number;
  platformFeePaise: number;
  groupId: string;
  /** Which slab set the fee; null when there is no delivery (pickup) or nothing to price. */
  slab: FeeSlab | null;
  /** A small order whose trip has no price yet: the fee shows as 0 and the order cannot be placed until it is asked. */
  pending: boolean;
  /** The trip price behind the fee, when one was asked. */
  actualCostPaise: number | null;
  rates: FeeRates;
  /** Slab SHARED: the most the shop pays towards the trip. */
  shopCapPaise: number | null;
}

const ratesOf = (g: DeliveryGroup, platformFeeBp = 0): FeeRates => ({
  flatFeePaise: g.customerFlatFeePaise,
  smallOrderMaxPaise: g.smallOrderMaxPaise,
  freeAbovePaise: g.freeAbovePaise,
  shopCapBp: g.shopCapBp,
  platformFeeBp,
});

function priceFees(base: { groupId: string; platformFeePaise: number; rates: FeeRates }, delivers: boolean, subtotalPaise: number, actualCostPaise: number | null): OrderFees {
  const common = { groupId: base.groupId, rates: base.rates, actualCostPaise };
  if (subtotalPaise <= 0) return { ...common, deliveryFeePaise: 0, platformFeePaise: 0, slab: null, pending: false, shopCapPaise: null };
  // Every order, pickup too: the higher of the minimum and the % of the items (owner 23-Dec-2026: ₹5 or 2%).
  const platformFeePaise = platformFeeFor(subtotalPaise, base.platformFeePaise, base.rates.platformFeeBp ?? 0);
  if (!delivers) return { ...common, deliveryFeePaise: 0, platformFeePaise, slab: null, pending: false, shopCapPaise: null };
  const { slab, feePaise } = customerDeliveryFee(subtotalPaise, base.rates, actualCostPaise);
  const cap = slab === "SHARED" ? shopCapPaise(subtotalPaise, base.rates.shopCapBp!) : null;
  return { ...common, deliveryFeePaise: feePaise ?? 0, platformFeePaise, slab, pending: feePaise == null, shopCapPaise: cap };
}

/**
 * The customer's delivery and platform fee for one shop's order under the rules, or null when the rule is off
 * (the caller then keeps the old per-shop fee). Server-side only; never from client values.
 * `delivers` false (a shop with no delivery) → no delivery fee, the platform fee still applies.
 */
export function feesForOrder(ctx: FeeContext, shopId: string, delivers: boolean, subtotalPaise: number): OrderFees | null {
  const resolved = ctx.enabled ? ctx.groups.get(shopId) : undefined;
  if (!resolved) return null;
  return priceFees({ groupId: resolved.group.id, platformFeePaise: ctx.platformFeePaise, rates: ratesOf(resolved.group, ctx.platformFeeBp) }, delivers, subtotalPaise, null);
}

/** The same quote for another cart value (checkout re-reads the cart under its lock). Pure. */
export function repriceFees<T extends OrderFees>(quote: T, delivers: boolean, subtotalPaise: number, platformFeePaise: number): T {
  return { ...quote, ...priceFees({ groupId: quote.groupId, platformFeePaise, rates: quote.rates }, delivers, subtotalPaise, quote.actualCostPaise) };
}

/** The slabs a shop's customers get, for its public page; null while the rule is off. */
export async function shopFeeRates(shopId: string): Promise<FeeRates | null> {
  const ctx = await loadFeeContext([shopId]);
  const g = ctx.groups.get(shopId)?.group;
  return g ? ratesOf(g, ctx.platformFeeBp) : null;
}

/* ------------------------------------------------------------ the 15-minute locked quote */

export type QuotedFees = OrderFees & { quotePlatformFeePaise: number; quoteLockedAt: Date; quoteExpiresAt: Date };

/**
 * The fees this customer pays at this shop. A live quote wins: its slabs, platform fee and trip price stay for
 * quoteLockMinutes whatever the admin changes, and the fee follows the cart's value by them. Without one the rules in
 * force are used, and — when `lock` — locked now. Returns null when the rule is off.
 *
 * `drop` (the delivery place) lets the trip be priced (small orders pay it, SHARED orders pay it less the shop's part): the price is asked once per place and kept in the
 * quote. That calls delivery partners, so pass it only outside a transaction. No price possible → the flat fee.
 */
export async function quotedFees(
  userId: string,
  shopId: string,
  delivers: boolean,
  subtotalPaise: number,
  opts: { lock: boolean; now?: Date; ctx?: FeeContext; drop?: DropPoint | null },
  client: DbClient = db,
): Promise<QuotedFees | null> {
  const now = opts.now ?? new Date();
  const ctx = opts.ctx ?? (await loadFeeContext([shopId], client));
  const fresh = feesForOrder(ctx, shopId, delivers, subtotalPaise);
  if (!fresh) return null;
  if (subtotalPaise <= 0) return { ...fresh, quotePlatformFeePaise: ctx.platformFeePaise, quoteLockedAt: now, quoteExpiresAt: now };
  const [row] = await client
    .select()
    .from(cartFeeQuotes)
    .where(and(eq(cartFeeQuotes.userId, userId), eq(cartFeeQuotes.shopId, shopId), gt(cartFeeQuotes.expiresAt, now)));
  const live = row?.rates ? row : null; // one without slabs was locked before 0255
  const base = live ? { groupId: live.groupId, platformFeePaise: live.platformFeePaise, rates: live.rates! } : { groupId: fresh.groupId, platformFeePaise: ctx.platformFeePaise, rates: fresh.rates };
  const lockedAt = live?.lockedAt ?? now;
  const expiresAt = live?.expiresAt ?? new Date(now.getTime() + ctx.quoteLockMinutes * 60_000);

  const key = opts.drop ? dropKey(opts.drop) : null;
  // Another place: the old trip price does not apply there.
  let actual = live && (key == null || key === live.dropKey) ? live.actualCostPaise : null;
  let quotedKey = actual != null ? (live?.dropKey ?? null) : null;
  let fees = priceFees(base, delivers, subtotalPaise, actual);
  // Owner, 23-Dec-2026: the trip is priced from the map point only. A delivery address without one stays pending
  // (no flat-fee guess); checkout then asks for the location (orders.ts). Pickup needs no point at all.
  const hasPoint = opts.drop != null && opts.drop.latitude != null && opts.drop.longitude != null;
  if (fees.pending && opts.drop && key && hasPoint) {
    const cost = await estimateDeliveryCost(shopId, opts.drop, subtotalPaise);
    // The customer pays the trip and, when it is recovered, its GST. The flat fee already includes GST.
    actual = cost != null ? withDeliveryGst(cost, await recoveredDeliveryGstRateBp(shopId, client, now)) : base.rates.flatFeePaise;
    quotedKey = key;
    fees = priceFees(base, delivers, subtotalPaise, actual);
  }

  if (opts.lock && (!live || (actual != null && (actual !== live.actualCostPaise || quotedKey !== live.dropKey)))) {
    const set = { groupId: base.groupId, deliveryFeePaise: fees.deliveryFeePaise, platformFeePaise: base.platformFeePaise, rates: base.rates, actualCostPaise: actual, dropKey: quotedKey, lockedAt, expiresAt };
    await client.insert(cartFeeQuotes).values({ userId, shopId, ...set }).onConflictDoUpdate({ target: [cartFeeQuotes.userId, cartFeeQuotes.shopId], set });
  }
  return { ...fees, quotePlatformFeePaise: base.platformFeePaise, quoteLockedAt: lockedAt, quoteExpiresAt: expiresAt };
}

/** Writes the order's fee row (checkout, inside its transaction). */
export async function recordOrderFees(
  tx: DbClient,
  input: { orderId: string; shopId: string; itemValuePaise: number; fees: OrderFees & { quoteLockedAt: Date; quoteExpiresAt: Date } },
): Promise<void> {
  await tx.insert(orderDeliveryFees).values({
    orderId: input.orderId,
    shopId: input.shopId,
    groupId: input.fees.groupId,
    itemValuePaise: input.itemValuePaise,
    customerDeliveryFeePaise: input.fees.deliveryFeePaise,
    platformFeePaise: input.fees.platformFeePaise,
    feeSlab: input.fees.slab,
    quotedCostPaise: input.fees.slab === "ACTUAL" || input.fees.slab === "SHARED" ? input.fees.actualCostPaise : null,
    shopCapPaise: input.fees.shopCapPaise,
    quoteLockedAt: input.fees.quoteLockedAt,
    quoteExpiresAt: input.fees.quoteExpiresAt,
  });
}

/** The platform fee an order carried (0 for orders placed before the rule). */
export async function getOrderPlatformFee(orderId: string, client: DbClient = db): Promise<number> {
  const [row] = await client.select({ fee: orderDeliveryFees.platformFeePaise }).from(orderDeliveryFees).where(eq(orderDeliveryFees.orderId, orderId));
  return row?.fee ?? 0;
}
