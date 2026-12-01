/**
 * Return pickups by a courier partner (docs/shadowfax-2026-12). An approved return whose goods must be
 * collected can be booked with a delivery partner that has a return-pickup setup (Shadowfax reverse
 * logistics) instead of a GoKesari rider: the partner collects from the customer and delivers to the shop.
 *
 *   book      → pickup ACCEPTED (no rider is offered it), return PICKUP_ASSIGNED
 *   ofp       → pickup EN_ROUTE, return RIDER_EN_ROUTE
 *   picked    → pickup PICKED_UP, return PICKUP_COMPLETED (customer and shop told)
 *   in transit / delivered to the shop → courier status only; on delivery the shop is asked to receive and inspect
 *   cancelled / failed before pickup → pickup FAILED, return back to APPROVED (shop can book again or use a rider)
 *   lost / QC failed after pickup → courier status FAILED, shop told (operations follow up)
 *
 * Partner calls run outside database transactions (CLAUDE.md); a booking whose database write fails is
 * cancelled at the partner again. Callbacks and the tracking sweep both go through applyReturnCourierUpdate,
 * which only ever moves forward.
 */
import { and, eq, inArray, isNotNull, notInArray, sql } from "drizzle-orm";

import { deployedSiteKind } from "@/lib/env";
import { conflict, notFound, validationFailed } from "@/lib/errors";
import { RETURN_TRANSITIONS, type ReturnStatus } from "@/lib/return-states";
import { db } from "@/server/db";
import type { BookingStatus, DeliveryProvider } from "@/server/db/hdms-schema";
import { orderItems, returnItems, returnPickups, returnRequests, shops, users, type ReturnPickup, type ReturnRequest, type UserRole } from "@/server/db/schema";
import { AUDIT_ACTIONS, recordAudit } from "@/server/services/audit";
import { NOTIFICATION_TYPES, notify } from "@/server/services/notifications";
import { transitionReturn } from "@/server/services/return-transition";

import { coverageRejection } from "./allocation";
import { adapterForProvider, callProvider, getProvider, listProviders } from "./providers/registry";
import { ProviderError, type BookRequest, type DeliveryParty, type QuoteRequest } from "./providers/types";

interface Actor {
  id: string;
  role: UserRole;
}
const SYSTEM = { id: null, role: null };
const STAFF: readonly UserRole[] = ["OPERATOR", "ADMIN"];

const RANK: Partial<Record<BookingStatus, number>> = { CREATED: 0, SEARCHING: 0, ASSIGNED: 1, AT_PICKUP: 2, PICKED_UP: 3, IN_TRANSIT: 4, DELIVERED: 5 };
const ENDED: readonly string[] = ["DELIVERED", "CANCELLED", "FAILED", "RETURNED"];
/** Assumed parcel weight per returned line when products carry no weight (Shadowfax charges by slab). */
const GRAMS_PER_LINE = 500;

export interface ReturnCourierOption {
  providerCode: string;
  name: string;
  serviceable: boolean;
  feePaise: number | null;
  reason: string | null;
}

async function loadReturn(returnId: string, actor: Actor | null) {
  const [row] = await db
    .select({ ret: returnRequests, shop: shops })
    .from(returnRequests)
    .innerJoin(shops, eq(returnRequests.shopId, shops.id))
    .where(eq(returnRequests.id, returnId));
  if (!row) throw notFound("Return");
  if (actor && !STAFF.includes(actor.role) && row.shop.ownerId !== actor.id) throw notFound("Return");
  return row;
}

/** Partners on this site that can do return pickups. */
export async function returnCourierProviders(): Promise<DeliveryProvider[]> {
  const production = deployedSiteKind() === "production";
  return (await listProviders()).filter(
    (p) =>
      p.enabled &&
      Boolean(adapterForProvider(p)?.reverse) &&
      !(production && (p.capabilities?.sandboxOnly || p.environment === "SANDBOX")) &&
      !(!production && p.environment === "PRODUCTION"),
  );
}

/** The customer → shop request a partner sees (pickup = customer, drop = shop). */
async function buildRequest(ret: ReturnRequest, shop: typeof shops.$inferSelect): Promise<BookRequest> {
  const [customer] = await db.select({ name: users.name, phone: users.phone, email: users.email }).from(users).where(eq(users.id, ret.userId));
  const a = (ret.pickupAddress ?? {}) as Record<string, unknown>;
  const s = (k: string) => (typeof a[k] === "string" && a[k] ? (a[k] as string) : null);
  const n = (k: string) => (a[k] != null && a[k] !== "" && Number.isFinite(Number(a[k])) ? Number(a[k]) : null);
  const lines = await db
    .select({ name: orderItems.productNameSnapshot, productId: orderItems.shopProductId, hsn: orderItems.hsnCode, qty: returnItems.quantityMilli, refund: returnItems.refundPaise })
    .from(returnItems)
    .innerJoin(orderItems, eq(returnItems.orderItemId, orderItems.id))
    .where(eq(returnItems.returnId, ret.id));
  const customerParty: DeliveryParty = {
    name: s("recipientName") ?? customer?.name ?? "Customer",
    phone: s("recipientPhone") ?? customer?.phone ?? "",
    address: [s("line1"), s("line2"), s("area"), s("landmark"), s("city")].filter(Boolean).join(", "),
    pincode: s("pincode"),
    point: { lat: n("latitude") ?? 0, lng: n("longitude") ?? 0 },
    city: s("city"),
    state: s("state"),
    email: customer?.email ?? null,
  };
  const shopParty: DeliveryParty = {
    name: shop.name,
    phone: shop.phone,
    address: [shop.addressLine1, shop.addressLine2, shop.city].filter(Boolean).join(", "),
    pincode: shop.pincode,
    point: { lat: Number(shop.latitude ?? 0), lng: Number(shop.longitude ?? 0) },
    city: shop.city,
    state: shop.state ?? null,
    email: shop.email ?? null,
  };
  const valuePaise = lines.reduce((t, l) => t + Number(l.refund), 0) || Number(ret.refundAmountPaise);
  return {
    pickup: customerParty,
    drop: shopParty,
    distanceM: 0,
    shipment: {
      orderNumber: ret.returnNumber,
      orderValuePaise: valuePaise,
      weightGrams: Math.max(1, lines.length) * GRAMS_PER_LINE,
      codPaise: 0,
      requiresRefrigeration: false,
      fragile: false,
      itemCount: lines.length,
      items: lines.map((l) => {
        const units = Math.max(1, Math.round(l.qty / 1000));
        return { name: l.name, sku: l.productId ? l.productId.slice(0, 8) : null, units, pricePaise: Math.round(Number(l.refund) / units), hsn: l.hsn ?? null, reason: ret.reason };
      }),
    },
    idempotencyKey: `gk:return:${ret.id}`,
    attempt: 1,
    shopId: shop.id,
  };
}

async function waitingPickup(ret: ReturnRequest): Promise<ReturnPickup | null> {
  const [live] = await db
    .select()
    .from(returnPickups)
    .where(and(eq(returnPickups.returnId, ret.id), inArray(returnPickups.status, ["PENDING", "OFFERED", "ACCEPTED", "EN_ROUTE"])));
  return live ?? null;
}

function assertBookable(ret: ReturnRequest, live: ReturnPickup | null) {
  if (ret.status !== "APPROVED" || !ret.pickupRequired) throw conflict("This return is not waiting for a pickup.");
  if (live?.courierRef) throw conflict("A courier pickup is already booked for this return.");
  if (live && (live.status === "ACCEPTED" || live.status === "EN_ROUTE")) throw conflict("A rider has already accepted this pickup.");
}

/** Prices from every partner that can collect this return (shop owner or staff). */
export async function returnCourierOptions(returnId: string, actor: Actor): Promise<ReturnCourierOption[]> {
  const { ret, shop } = await loadReturn(returnId, actor);
  const providers = await returnCourierProviders();
  if (providers.length === 0) return [];
  const req = await buildRequest(ret, shop);
  const quoteReq: QuoteRequest = { pickup: req.pickup, drop: req.drop, shipment: req.shipment, distanceM: 0 };
  return Promise.all(
    providers.map(async (p): Promise<ReturnCourierOption> => {
      const covered = coverageRejection(p.coverage, { dropPincode: req.pickup.pincode, cod: false, orderValuePaise: req.shipment.orderValuePaise, at: new Date() });
      if (covered) return { providerCode: p.code, name: p.name, serviceable: false, feePaise: null, reason: covered };
      try {
        const q = await callProvider(p, { operation: "quote", retries: 0 }, (a, ctx) => a.reverse!.quote(ctx, quoteReq));
        return { providerCode: p.code, name: p.name, serviceable: q.serviceable, feePaise: q.feePaise ?? null, reason: q.serviceable ? null : (q.reason ?? "Not served.") };
      } catch (error) {
        return { providerCode: p.code, name: p.name, serviceable: false, feePaise: null, reason: error instanceof Error ? error.message.slice(0, 200) : "Price check failed." };
      }
    }),
  );
}

/** Books the partner's return pickup for an approved return (shop owner or staff). */
export async function bookReturnCourier(returnId: string, providerCode: string, actor: Actor): Promise<ReturnPickup> {
  const { ret, shop } = await loadReturn(returnId, actor);
  const provider = (await returnCourierProviders()).find((p) => p.code === providerCode.toUpperCase());
  if (!provider) throw validationFailed("That delivery partner does not do return pickups on this site.");
  assertBookable(ret, await waitingPickup(ret));
  const req = await buildRequest(ret, shop);
  if (!req.pickup.pincode) throw validationFailed("The customer's pickup address has no PIN code.");
  const covered = coverageRejection(provider.coverage, { dropPincode: req.pickup.pincode, cod: false, orderValuePaise: req.shipment.orderValuePaise, at: new Date() });
  if (covered) throw validationFailed(`${provider.name}: ${covered}`);

  let booked;
  try {
    booked = await callProvider(provider, { operation: "book", retries: 1 }, (a, ctx) => a.reverse!.book(ctx, req));
  } catch (error) {
    throw validationFailed(`${provider.name} did not accept the return pickup: ${error instanceof ProviderError ? error.message : "booking failed"}`);
  }

  try {
    const pickup = await db.transaction(async (tx) => {
      const [locked] = await tx.select().from(returnRequests).where(eq(returnRequests.id, ret.id)).for("update");
      const [live] = await tx
        .select()
        .from(returnPickups)
        .where(and(eq(returnPickups.returnId, ret.id), inArray(returnPickups.status, ["PENDING", "OFFERED", "ACCEPTED", "EN_ROUTE"])))
        .for("update");
      assertBookable(locked, live ?? null);
      const courier = {
        status: "ACCEPTED" as const,
        deliveryPartnerId: null,
        offeredAt: null,
        acceptedAt: new Date(),
        courierProviderCode: provider.code,
        courierRef: booked.externalRef,
        courierStatus: booked.status,
        courierFeePaise: booked.feePaise ?? null,
        courierLabelUrl: booked.labelUrl ?? null,
        courierTrackingUrl: booked.trackingUrl ?? null,
        courierData: booked.externalData ?? null,
        courierNote: null,
        courierUpdatedAt: new Date(),
        updatedAt: new Date(),
      };
      const [row] = live
        ? await tx.update(returnPickups).set(courier).where(eq(returnPickups.id, live.id)).returning()
        : await tx
            .insert(returnPickups)
            .values({ returnId: ret.id, handoverCode: String(Math.floor(Math.random() * 10_000)).padStart(4, "0"), ...courier })
            .returning();
      await transitionReturn(tx, locked, "PICKUP_ASSIGNED", actor, `${provider.name} return pickup booked (AWB ${booked.externalRef})`);
      await recordAudit(
        {
          actorId: actor.id,
          actorRole: actor.role,
          action: AUDIT_ACTIONS.RETURN_PICKUP_UPDATED,
          entityType: "return_pickup",
          entityId: row.id,
          newValue: { courier: provider.code, awb: booked.externalRef, status: "ACCEPTED" },
        },
        tx,
      );
      return row;
    });
    await tell(ret, NOTIFICATION_TYPES.RETURN_PICKUP_ASSIGNED, "Pickup arranged", (n) =>
      `${provider.name} will collect the goods for return ${n} (AWB ${booked.externalRef}). Keep the items packed and ready.`,
    );
    return pickup;
  } catch (error) {
    // The partner has a booking GoKesari could not record: cancel it there so no rider comes for nothing.
    await callProvider(provider, { operation: "cancel" }, (a, ctx) => a.reverse!.cancel(ctx, booked.externalRef, "Booking could not be recorded", booked.externalData)).catch((e) =>
      console.error("[returns] courier cancel after failed save", booked.externalRef, e instanceof Error ? e.message : e),
    );
    throw error;
  }
}

/** Shop owner or staff cancels a courier pickup that has not been collected yet; the return waits for a new pickup. */
export async function cancelReturnCourier(returnId: string, actor: Actor, reason: string): Promise<ReturnPickup> {
  const { ret } = await loadReturn(returnId, actor);
  const live = await waitingPickup(ret);
  if (!live?.courierRef || !live.courierProviderCode) throw conflict("This return has no courier pickup to cancel.");
  const provider = await getProvider(live.courierProviderCode);
  if (!provider) throw conflict("The courier partner no longer exists; cancel the pickup in the partner's panel.");
  const r = await callProvider(provider, { operation: "cancel" }, (a, ctx) => a.reverse!.cancel(ctx, live.courierRef!, reason.trim() || "Cancelled by the shop", live.courierData)).catch(
    (error: unknown) => {
      throw conflict(`${provider.name} could not cancel the pickup: ${error instanceof Error ? error.message : "error"}`);
    },
  );
  if (!r.cancelled) throw conflict(`${provider.name} refused the cancellation (the rider may be on the way or the order is still being processed). Try again in a few minutes.`);
  await applyReturnCourierUpdate(live.id, { status: "CANCELLED", reason: reason.trim() || "Cancelled by the shop", source: "MANUAL" }, actor);
  const [after] = await db.select().from(returnPickups).where(eq(returnPickups.id, live.id));
  return after;
}

/** After a return is cancelled: cancel its courier pickup at the partner too (best effort, outside the transaction). */
export async function cancelCourierForCancelledReturn(returnId: string): Promise<void> {
  const [p] = await db
    .select()
    .from(returnPickups)
    .where(and(eq(returnPickups.returnId, returnId), isNotNull(returnPickups.courierRef), notInArray(sql`coalesce(${returnPickups.courierStatus}, '')`, [...ENDED])))
    .orderBy(sql`${returnPickups.createdAt} desc`)
    .limit(1);
  if (!p || p.pickedUpAt) return;
  const provider = await getProvider(p.courierProviderCode!);
  if (!provider) return;
  try {
    const r = await callProvider(provider, { operation: "cancel" }, (a, ctx) => a.reverse!.cancel(ctx, p.courierRef!, "Return cancelled", p.courierData));
    await db
      .update(returnPickups)
      .set({ courierStatus: r.cancelled ? "CANCELLED" : p.courierStatus, courierNote: r.cancelled ? "Return cancelled" : "Cancel refused by the partner; cancel in its panel", courierUpdatedAt: new Date() })
      .where(eq(returnPickups.id, p.id));
  } catch (error) {
    await db.update(returnPickups).set({ courierNote: "Cancel at the partner failed; cancel in its panel", courierUpdatedAt: new Date() }).where(eq(returnPickups.id, p.id));
    console.error("[returns] courier cancel failed", p.courierRef, error instanceof Error ? error.message : error);
  }
}

export interface CourierUpdate {
  status: BookingStatus;
  reason?: string | null;
  riderName?: string | null;
  source: "WEBHOOK" | "POLL" | "MANUAL";
}

/** Moves a courier return pickup forward from a partner status. Returns whether anything changed. */
export async function applyReturnCourierUpdate(pickupId: string, u: CourierUpdate, actor: Actor | typeof SYSTEM = SYSTEM): Promise<{ changed: boolean }> {
  const after: (() => Promise<void>)[] = [];
  const changed = await db.transaction(async (tx) => {
    const [p] = await tx.select().from(returnPickups).where(eq(returnPickups.id, pickupId)).for("update");
    if (!p?.courierRef) return false;
    const current = (p.courierStatus ?? "ASSIGNED") as BookingStatus;
    if (ENDED.includes(current)) return false;
    const [ret] = await tx.select().from(returnRequests).where(eq(returnRequests.id, p.returnId)).for("update");
    const note = u.reason?.trim().slice(0, 300) || null;
    const base = { courierStatus: u.status, courierNote: note, courierUpdatedAt: new Date(), updatedAt: new Date() };
    const move = async (r: ReturnRequest, to: ReturnStatus, why: string) =>
      RETURN_TRANSITIONS[r.status as ReturnStatus].includes(to) ? transitionReturn(tx, r, to, actor, why) : r;

    if (u.status === "CANCELLED" || u.status === "FAILED") {
      const collected = p.status === "PICKED_UP";
      if (!collected) {
        await tx
          .update(returnPickups)
          .set({ ...base, status: "FAILED", failedAt: new Date(), failureReason: note ?? (u.status === "CANCELLED" ? "Courier pickup cancelled" : "Courier could not collect") })
          .where(eq(returnPickups.id, p.id));
        await move(ret, "APPROVED", `Courier pickup ${u.status === "CANCELLED" ? "cancelled" : "failed"}${note ? `: ${note}` : ""}`);
        after.push(() =>
          tell(ret, NOTIFICATION_TYPES.RETURN_PICKUP_FAILED, "Pickup could not be completed", (n) =>
            `The courier pickup for return ${n} was ${u.status === "CANCELLED" ? "cancelled" : "not completed"}${note ? ` (${note})` : ""}. The shop can arrange another pickup.`,
          ),
        );
      } else {
        await tx.update(returnPickups).set(base).where(eq(returnPickups.id, p.id));
        if (u.status === "FAILED") {
          after.push(() =>
            tell(ret, NOTIFICATION_TYPES.RETURN_PICKUP_FAILED, "Returned goods not delivered", (n) => `The courier reports a problem with the goods of return ${n}${note ? ` (${note})` : ""}. GoKesari support will follow up.`, true, false),
          );
        }
      }
      return true;
    }

    const rankNew = RANK[u.status] ?? -1;
    if (rankNew <= (RANK[current] ?? 0)) return false;
    const set: Partial<typeof returnPickups.$inferInsert> = { ...base };
    let r = ret;
    if (rankNew >= RANK.AT_PICKUP! && p.status === "ACCEPTED") {
      set.status = "EN_ROUTE";
      set.enRouteAt = new Date();
      r = await move(r, "RIDER_EN_ROUTE", "Courier rider is on the way");
    }
    if (rankNew >= RANK.PICKED_UP! && p.status !== "PICKED_UP") {
      set.status = "PICKED_UP";
      set.pickedUpAt = new Date();
      await move(r, "PICKUP_COMPLETED", "Collected by the courier");
      after.push(() => tell(ret, NOTIFICATION_TYPES.RETURN_PICKED_UP, "Goods collected", (n) => `The goods for return ${n} have been collected and are heading back to the shop.`));
    }
    if (u.status === "DELIVERED") {
      set.courierDeliveredAt = new Date();
      after.push(() =>
        tell(ret, NOTIFICATION_TYPES.RETURN_PICKED_UP, "Returned goods delivered to your shop", (n) => `The courier has delivered the goods of return ${n} to your shop. Mark them received and inspect them.`, true, false),
      );
    }
    await tx.update(returnPickups).set(set).where(eq(returnPickups.id, p.id));
    await recordAudit(
      { actorId: actor.id, actorRole: actor.role, action: AUDIT_ACTIONS.RETURN_PICKUP_UPDATED, entityType: "return_pickup", entityId: p.id, newValue: { courierStatus: u.status, source: u.source } },
      tx,
    );
    return true;
  });
  for (const f of after) await f().catch((e) => console.error("[returns] courier notification failed", e));
  return { changed };
}

/** The pickup a partner's reference belongs to, if it is a courier return pickup. */
export async function courierPickupByRef(providerCode: string, ref: string): Promise<ReturnPickup | null> {
  const [p] = await db.select().from(returnPickups).where(and(eq(returnPickups.courierProviderCode, providerCode), eq(returnPickups.courierRef, ref)));
  return p ?? null;
}

/** Tracking sweep: asks the partner about courier return pickups not updated for 5 minutes. */
export async function pollReturnCouriers(limit = 30): Promise<{ polled: number; changed: number; errors: number }> {
  const rows = await db
    .select()
    .from(returnPickups)
    .where(
      and(
        isNotNull(returnPickups.courierRef),
        notInArray(sql`coalesce(${returnPickups.courierStatus}, '')`, [...ENDED]),
        sql`(${returnPickups.courierPolledAt} IS NULL OR ${returnPickups.courierPolledAt} < now() - interval '5 minutes')`,
        sql`(${returnPickups.courierUpdatedAt} IS NULL OR ${returnPickups.courierUpdatedAt} < now() - interval '5 minutes')`,
      ),
    )
    .orderBy(returnPickups.courierPolledAt)
    .limit(limit);
  let changed = 0;
  let errors = 0;
  for (const p of rows) {
    await db.update(returnPickups).set({ courierPolledAt: new Date() }).where(eq(returnPickups.id, p.id));
    try {
      const provider = await getProvider(p.courierProviderCode!);
      if (!provider || !adapterForProvider(provider)?.reverse) continue;
      const t = await callProvider(provider, { operation: "track", retries: 0 }, (a, ctx) => a.reverse!.track(ctx, p.courierRef!, p.courierData));
      const r = await applyReturnCourierUpdate(p.id, { status: t.status, reason: t.failureReason, riderName: t.riderName, source: "POLL" });
      if (r.changed) changed++;
    } catch (error) {
      errors++;
      console.error("[returns] courier poll failed", p.id, error instanceof Error ? error.message : error);
    }
  }
  return { polled: rows.length, changed, errors };
}

async function tell(
  ret: ReturnRequest,
  type: (typeof NOTIFICATION_TYPES)[keyof typeof NOTIFICATION_TYPES],
  title: string,
  body: (returnNumber: string) => string,
  toShop = true,
  toCustomer = true,
): Promise<void> {
  if (toCustomer) await notify({ userId: ret.userId, type, title, body: body(ret.returnNumber), actionUrl: `/returns/${ret.id}` });
  if (!toShop) return;
  const [shop] = await db.select({ ownerId: shops.ownerId }).from(shops).where(eq(shops.id, ret.shopId));
  if (shop) await notify({ userId: shop.ownerId, type, title, body: body(ret.returnNumber), actionUrl: "/shop/returns" });
}
