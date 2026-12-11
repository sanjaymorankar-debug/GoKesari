/**
 * Petpooja → GoKesari (docs/petpooja-2026-12; Petpooja Online Ordering v2.1.0 §01, §04, §07–§10).
 *
 *   POST /api/webhooks/petpooja/pushmenu             the whole menu after every change → item sync
 *   POST /api/webhooks/petpooja/callback             order status: -1 cancelled, 1/2/3 accepted, 5 food ready,
 *                                                    4 dispatched, 10 delivered (+ rider for self-delivery)
 *   POST /api/webhooks/petpooja/item_stock           items / add-ons in or out of stock (both ways, one URL)
 *   POST /api/webhooks/petpooja/get_store_status     is the store taking GoKesari orders
 *   POST /api/webhooks/petpooja/update_store_status  store on / off (off: until turn_on_time)
 *
 * Petpooja signs nothing: every URL carries ?token=<PETPOOJA_WEBHOOK_SECRET>, checked first, and the restID must
 * be a connected restaurant. Every call is recorded in petpooja_webhook_events.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import { and, eq, inArray, lte, or, sql } from "drizzle-orm";

import { getEnv } from "@/lib/env";
import { canTransition } from "@/lib/state-machines";
import { db } from "@/server/db";
import {
  integrationItemLinks,
  orders,
  petpoojaOrderRelays,
  petpoojaStores,
  petpoojaWebhookEvents,
  shopProducts,
  shops,
  type OrderStatus,
  type PetpoojaOrderRelay,
} from "@/server/db/schema";
import { indexMenu, menuRestaurantIds, saveMenu } from "@/server/integrations/adapters/petpooja";
import { integrationSyncEnabled } from "@/server/integrations/inventory-sync-flag";
import { enqueueJob, logSync } from "@/server/integrations/jobs";
import { petpoojaConnectionForRestId, type PetpoojaConnection } from "./connection";

export interface WebhookResult {
  status: number;
  body: Record<string, unknown>;
}

export const PETPOOJA_ACTIONS = ["pushmenu", "callback", "item_stock", "item_stock_off", "get_store_status", "update_store_status"] as const;
export type PetpoojaAction = (typeof PETPOOJA_ACTIONS)[number];

const sha = (s: string) => createHash("sha256").update(s).digest();

export function tokenMatches(given: string | null | undefined, expected: string | null | undefined): boolean {
  if (!given || !expected) return false;
  return timingSafeEqual(sha(given), sha(expected));
}

const asStr = (v: unknown): string => (v === null || v === undefined ? "" : String(v).trim());

async function record(action: string, body: Record<string, unknown> | null, result: WebhookResult, extra: { restId?: string; shopId?: string | null; orderId?: string | null; outcome?: string }) {
  try {
    await db.insert(petpoojaWebhookEvents).values({
      action,
      restId: extra.restId || null,
      shopId: extra.shopId ?? null,
      orderId: extra.orderId ?? null,
      body,
      httpStatus: result.status,
      outcome: extra.outcome ?? asStr(result.body.message).slice(0, 500),
    });
  } catch (error) {
    console.error("[petpooja] could not record webhook", action, error);
  }
}

/** The entry point for all Petpooja calls. */
export async function handlePetpoojaWebhook(action: string, rawBody: string, token: string | null): Promise<WebhookResult> {
  if (!(PETPOOJA_ACTIONS as readonly string[]).includes(action)) return { status: 404, body: { success: "0", message: "Unknown endpoint." } };
  const secret = getEnv().PETPOOJA_WEBHOOK_SECRET;
  if (!secret) return { status: 503, body: { success: "0", message: "Petpooja is not set up on GoKesari yet." } };
  if (!tokenMatches(token, secret)) return { status: 401, body: { success: "0", message: "Not authorised." } };
  if (!(await integrationSyncEnabled("PETPOOJA"))) return { status: 503, body: { success: "0", message: "Petpooja is switched off on GoKesari." } };
  let body: Record<string, unknown>;
  try {
    const parsed = JSON.parse(rawBody) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not an object");
    body = parsed as Record<string, unknown>;
  } catch {
    const result = { status: 400, body: { success: "0", message: "The body is not JSON." } };
    await record(action, null, result, {});
    return result;
  }
  switch (action as PetpoojaAction) {
    case "pushmenu":
      return pushMenu(body);
    case "callback":
      return orderCallback(body);
    case "item_stock":
    case "item_stock_off":
      return itemStock(body);
    case "get_store_status":
      return getStoreStatus(body);
    case "update_store_status":
      return updateStoreStatus(body);
  }
  return { status: 404, body: { success: "0", message: "Unknown endpoint." } };
}

/* ------------------------------------------------------------------ menu */

async function pushMenu(menu: Record<string, unknown>): Promise<WebhookResult> {
  const ids = menuRestaurantIds(menu);
  const fail = (status: number, message: string): WebhookResult => ({ status, body: { success: "0", message } });
  if (!Array.isArray(menu.items)) {
    const result = fail(400, "Menu sync failed: no items.");
    await record("pushmenu", { restaurants: menu.restaurants ?? null }, result, { restId: ids[0] });
    return result;
  }
  let connection: PetpoojaConnection | null = null;
  let restId = "";
  for (const id of ids) {
    connection = await petpoojaConnectionForRestId(id);
    if (connection) {
      restId = connection.config.restId;
      break;
    }
  }
  if (!connection) {
    const result = fail(404, "Menu sync failed: this restaurant is not connected to GoKesari.");
    await record("pushmenu", { restaurants: menu.restaurants ?? null }, result, { restId: ids[0] });
    return result;
  }
  await saveMenu(connection.integration, restId, menu, "PUSH");
  // The item sync runs on the menu just stored (readMenu prefers a fresh pushed menu).
  await enqueueJob({ integration: connection.integration, kind: "PULL_ITEMS", idempotencyKey: `pull:${connection.integration.id}:pushmenu:${Date.now()}` });
  await logSync(connection.integration, { level: "INFO", event: "petpooja.menu_pushed", message: `Petpooja sent the menu (${indexMenu(menu).size} item(s)). Updating your GoKesari items.` });
  const result = { status: 200, body: { success: "1", message: "Menu items are successfully listed." } };
  // The menu itself is kept in petpooja_stores; the event keeps only who sent it.
  await record("pushmenu", { restaurants: menu.restaurants ?? null, items: (menu.items as unknown[]).length }, result, { restId, shopId: connection.integration.shopId });
  return result;
}

/* ---------------------------------------------------------------- orders */

/** GoKesari's forward path; a Petpooja status moves the order along it, one legal step at a time. */
const FORWARD: OrderStatus[] = ["CONFIRMED", "ACCEPTED", "PREPARING", "READY", "OUT_FOR_DELIVERY", "DELIVERED"];

export type CallbackStep = { kind: "advance"; target: OrderStatus } | { kind: "cancel" } | { kind: "none"; why: string };

/** What a Petpooja status means for the GoKesari order. */
export function stepForPosStatus(status: string, relay: Pick<PetpoojaOrderRelay, "selfDelivery" | "orderType">): CallbackStep {
  switch (status) {
    case "-1":
      return { kind: "cancel" };
    case "1":
    case "2":
    case "3":
      return { kind: "advance", target: "ACCEPTED" };
    case "5":
      return { kind: "advance", target: "READY" };
    case "4":
      // The restaurant's own delivery boy left with it; with a GoKesari rider the rider flow moves it on.
      return relay.selfDelivery ? { kind: "advance", target: "OUT_FOR_DELIVERY" } : { kind: "advance", target: "READY" };
    case "10":
      return relay.selfDelivery || relay.orderType === "P"
        ? { kind: "advance", target: "DELIVERED" }
        : { kind: "none", why: "Delivered is confirmed by the GoKesari rider's delivery code." };
    default:
      return { kind: "none", why: `Status ${status} is not one GoKesari acts on.` };
  }
}

/** The statuses to pass through from `from` to `target` (empty when the order is already there or past it). */
export function pathTo(from: OrderStatus, target: OrderStatus): OrderStatus[] {
  const i = FORWARD.indexOf(from);
  const j = FORWARD.indexOf(target);
  if (i < 0 || j < 0 || j <= i) return [];
  const path: OrderStatus[] = [];
  let current = from;
  for (const next of FORWARD.slice(i + 1, j + 1)) {
    if (!canTransition(current, next)) break;
    path.push(next);
    current = next;
  }
  return path;
}

async function orderCallback(body: Record<string, unknown>): Promise<WebhookResult> {
  const restId = asStr(body.restID);
  const clientOrderId = asStr(body.orderID);
  const status = asStr(body.status);
  const ok = (message: string): WebhookResult => ({ status: 200, body: { success: "1", message } });
  if (!clientOrderId || !status) {
    const result = { status: 400, body: { success: "0", message: "orderID and status are required." } };
    await record("callback", body, result, { restId });
    return result;
  }
  const [relay] = await db
    .select()
    .from(petpoojaOrderRelays)
    .where(restId ? and(eq(petpoojaOrderRelays.restId, restId), eq(petpoojaOrderRelays.clientOrderId, clientOrderId)) : eq(petpoojaOrderRelays.clientOrderId, clientOrderId))
    .limit(1);
  if (!relay) {
    const result = { status: 404, body: { success: "0", message: "Order not found on GoKesari." } };
    await record("callback", body, result, { restId });
    return result;
  }
  const prep = Number(body.minimum_prep_time);
  const riderName = asStr(body.rider_name);
  const riderPhone = asStr(body.rider_phone_number).replace(/\D/g, "").slice(-10);
  const modified = /^(yes|true|1)$/i.test(asStr(body.is_modified));
  // Recorded first (and committed), so the cancel this may cause is not sent back to Petpooja.
  await db
    .update(petpoojaOrderRelays)
    .set({
      posStatus: status,
      posStatusAt: new Date(),
      ...(status === "-1" ? { cancelReason: asStr(body.cancel_reason).slice(0, 500) || null } : {}),
      ...(Number.isFinite(prep) && prep > 0 ? { minPrepMinutes: Math.round(prep) } : {}),
      ...(riderName ? { riderName: riderName.slice(0, 120) } : {}),
      ...(riderPhone ? { riderPhone } : {}),
      ...(modified ? { isModified: true } : {}),
      updatedAt: new Date(),
    })
    .where(eq(petpoojaOrderRelays.orderId, relay.orderId));

  const outcome = await applyCallback(relay, status, asStr(body.cancel_reason), modified);
  const result = ok("Status received.");
  await record("callback", body, result, { restId: relay.restId, shopId: relay.shopId, orderId: relay.orderId, outcome });
  return result;
}

async function applyCallback(relay: PetpoojaOrderRelay, status: string, cancelReason: string, modified: boolean): Promise<string> {
  const [row] = await db
    .select({ status: orders.status, shopId: orders.shopId, ownerId: shops.ownerId })
    .from(orders)
    .innerJoin(shops, eq(shops.id, orders.shopId))
    .where(eq(orders.id, relay.orderId));
  if (!row) return "order missing";
  const integration = { id: relay.integrationId, shopId: relay.shopId };
  // The restaurant acts through Petpooja: the change is recorded as the shop owner's, with the source in the note.
  const actor = { id: row.ownerId, role: "SHOP_OWNER" as const };
  const step = stepForPosStatus(status, relay);
  const { cancelOrder, updateOrderStatus } = await import("@/server/services/orders");
  try {
    if (modified) {
      await logSync(integration, {
        level: "WARN",
        event: "petpooja.order_modified",
        message: `Order ${relay.clientOrderId} was changed on Petpooja. GoKesari keeps the order as the customer placed it — call the customer if items changed.`,
      });
    }
    if (step.kind === "none") return step.why;
    if (step.kind === "cancel") {
      if (!canTransition(row.status, "CANCELLED")) return `not cancelled: the order is ${row.status}`;
      const reason = `Cancelled by the restaurant on Petpooja${cancelReason ? `: ${cancelReason}` : ""}`.slice(0, 300);
      await cancelOrder(relay.orderId, actor, reason);
      await db.update(petpoojaOrderRelays).set({ state: "CANCELLED", updatedAt: new Date() }).where(eq(petpoojaOrderRelays.orderId, relay.orderId));
      await logSync(integration, { level: "INFO", event: "petpooja.cancelled", message: `Order ${relay.clientOrderId} cancelled on Petpooja; the customer is refunded as usual.` });
      return "cancelled";
    }
    const path = pathTo(row.status, step.target);
    if (path.length === 0) return `no change: the order is ${row.status}`;
    for (const next of path) {
      await updateOrderStatus(relay.orderId, next, actor, `Petpooja (status ${status})`);
    }
    return `moved to ${path[path.length - 1]}`;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await logSync(integration, {
      level: "ERROR",
      event: "petpooja.status_failed",
      message: `Order ${relay.clientOrderId}: Petpooja said status ${status}, but GoKesari could not apply it: ${message}`,
    });
    return `failed: ${message}`.slice(0, 500);
  }
}

/* ----------------------------------------------------------------- stock */

/** Item ids Petpooja names → the GoKesari listings (an item id also covers all its variations). */
async function listingsFor(connection: PetpoojaConnection, ids: string[], menu: Record<string, unknown> | null): Promise<{ shopProductId: string; externalId: string }[]> {
  const external = new Set(ids);
  if (menu) for (const e of indexMenu(menu).values()) if (ids.includes(e.itemId)) external.add(e.externalId);
  if (external.size === 0) return [];
  const rows = await db
    .select({ shopProductId: integrationItemLinks.shopProductId, externalId: integrationItemLinks.externalId })
    .from(integrationItemLinks)
    .where(
      and(
        eq(integrationItemLinks.integrationId, connection.integration.id),
        eq(integrationItemLinks.matchStatus, "MATCHED"),
        inArray(integrationItemLinks.externalId, [...external]),
      ),
    );
  return rows.filter((r): r is { shopProductId: string; externalId: string } => Boolean(r.shopProductId));
}

/** Petpooja's "YYYY-MM-DD HH:mm[:ss]" in the restaurant's local time (IST). */
export function parseIstTime(value: unknown): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(asStr(value));
  if (!m) return null;
  const d = new Date(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6] ?? "00"}+05:30`);
  return Number.isNaN(d.getTime()) ? null : d;
}

async function ensureStore(connection: PetpoojaConnection) {
  await db
    .insert(petpoojaStores)
    .values({ integrationId: connection.integration.id, shopId: connection.integration.shopId, restId: connection.config.restId })
    .onConflictDoNothing();
  const [store] = await db.select().from(petpoojaStores).where(eq(petpoojaStores.integrationId, connection.integration.id));
  return store!;
}

/** Switches listings on / off. Exported for the every-minute "back on" job. */
export async function setItemsInStock(connection: PetpoojaConnection, ids: string[], inStock: boolean, resumeAt: Date | null): Promise<number> {
  const store = await ensureStore(connection);
  const off = new Set(store.offItemIds);
  const resume = { ...store.itemResumeAt };
  for (const id of ids) {
    if (inStock) {
      off.delete(id);
      delete resume[id];
    } else {
      off.add(id);
      if (resumeAt) resume[id] = resumeAt.toISOString();
      else delete resume[id];
    }
  }
  await db
    .update(petpoojaStores)
    .set({ offItemIds: [...off], itemResumeAt: resume, updatedAt: new Date() })
    .where(eq(petpoojaStores.integrationId, connection.integration.id));
  const listings = await listingsFor(connection, ids, store.menu);
  if (listings.length === 0) return 0;
  const updated = await db
    .update(shopProducts)
    .set({ isAvailable: inStock, updatedAt: new Date() })
    .where(inArray(shopProducts.id, listings.map((l) => l.shopProductId)))
    .returning({ id: shopProducts.id });
  return updated.length;
}

async function itemStock(body: Record<string, unknown>): Promise<WebhookResult> {
  const restId = asStr(body.restID);
  const type = asStr(body.type).toLowerCase() || "item";
  const inStock = body.inStock === true || asStr(body.inStock).toLowerCase() === "true";
  const ids = (Array.isArray(body.itemID) ? body.itemID : body.itemID && typeof body.itemID === "object" ? Object.values(body.itemID) : [body.itemID])
    .map(asStr)
    .filter(Boolean)
    .slice(0, 2000);
  const bad = (status: number, message: string): WebhookResult => ({ status, body: { code: status, status: "failed", message } });
  const connection = restId ? await petpoojaConnectionForRestId(restId) : null;
  let result: WebhookResult;
  let outcome = "";
  if (!connection) result = bad(404, "Restaurant not connected to GoKesari.");
  else if (ids.length === 0) result = bad(400, "No item ids.");
  else if (type === "addon") {
    // GoKesari has no add-ons yet: remembered, so a later menu keeps them off.
    const store = await ensureStore(connection);
    const off = new Set(store.offAddonIds);
    for (const id of ids) {
      if (inStock) off.delete(id);
      else off.add(id);
    }
    await db.update(petpoojaStores).set({ offAddonIds: [...off], updatedAt: new Date() }).where(eq(petpoojaStores.integrationId, connection.integration.id));
    result = { status: 200, body: { code: 200, status: "success", message: "Stock status updated successfully" } };
    outcome = `addons ${inStock ? "on" : "off"}: ${ids.length}`;
  } else {
    const resumeAt = !inStock && asStr(body.autoTurnOnTime).toLowerCase() === "custom" ? parseIstTime(body.customTurnOnTime) : null;
    const n = await setItemsInStock(connection, ids, inStock, resumeAt);
    await logSync(connection.integration, {
      level: "INFO",
      event: inStock ? "petpooja.items_on" : "petpooja.items_off",
      message: `Petpooja switched ${ids.length} item(s) ${inStock ? "back on" : "off"}${resumeAt ? ` until ${resumeAt.toISOString()}` : ""}; ${n} GoKesari listing(s) updated.`,
    });
    result = { status: 200, body: { code: 200, status: "success", message: "Stock status updated successfully" } };
    outcome = `items ${inStock ? "on" : "off"}: ${ids.length}, listings ${n}`;
  }
  await record("item_stock", body, result, { restId, shopId: connection?.integration.shopId, outcome });
  return result;
}

/* ----------------------------------------------------------------- store */

async function getStoreStatus(body: Record<string, unknown>): Promise<WebhookResult> {
  const restId = asStr(body.restID);
  const connection = restId ? await petpoojaConnectionForRestId(restId) : null;
  let result: WebhookResult;
  if (!connection) {
    result = { status: 404, body: { http_code: 404, status: "failed", store_status: "0", message: "Restaurant not connected to GoKesari." } };
  } else {
    const [shop] = await db.select({ status: shops.status, paused: shops.ordersPaused }).from(shops).where(eq(shops.id, connection.integration.shopId));
    const open = Boolean(shop) && !shop!.paused && shop!.status === "APPROVED";
    result = { status: 200, body: { http_code: 200, status: "success", store_status: open ? "1" : "0", message: "Store Delivery Status fetched successfully" } };
  }
  await record("get_store_status", body, result, { restId, shopId: connection?.integration.shopId });
  return result;
}

/** Store on / off. Exported for the every-minute "back on" job. */
export async function setStoreOpen(connection: PetpoojaConnection, open: boolean, resumeAt: Date | null, reason: string | null): Promise<void> {
  await ensureStore(connection);
  await db.update(shops).set({ ordersPaused: !open, updatedAt: new Date() }).where(eq(shops.id, connection.integration.shopId));
  await db
    .update(petpoojaStores)
    .set({ pausedByPetpooja: !open, resumeAt: open ? null : resumeAt, offReason: open ? null : reason, updatedAt: new Date() })
    .where(eq(petpoojaStores.integrationId, connection.integration.id));
}

async function updateStoreStatus(body: Record<string, unknown>): Promise<WebhookResult> {
  const restId = asStr(body.restID);
  const connection = restId ? await petpoojaConnectionForRestId(restId) : null;
  const value = asStr(body.store_status);
  let result: WebhookResult;
  if (!connection) {
    result = { status: 404, body: { http_code: 404, status: "failed", message: "Restaurant not connected to GoKesari." } };
  } else if (value !== "0" && value !== "1") {
    result = { status: 400, body: { http_code: 400, status: "failed", message: "store_status must be 0 or 1." } };
  } else {
    const open = value === "1";
    const resumeAt = open ? null : parseIstTime(body.turn_on_time);
    const reason = asStr(body.reason).slice(0, 300) || null;
    await setStoreOpen(connection, open, resumeAt, reason);
    await logSync(connection.integration, {
      level: "INFO",
      event: open ? "petpooja.store_on" : "petpooja.store_off",
      message: open
        ? "Petpooja turned the store on: GoKesari orders are open."
        : `Petpooja turned the store off${reason ? ` (${reason})` : ""}${resumeAt ? ` until ${resumeAt.toISOString()}` : ""}: no new GoKesari orders.`,
    });
    result = { status: 200, body: { http_code: 200, status: "success", message: `Store Status updated successfully for store ${restId}` } };
  }
  await record("update_store_status", body, result, { restId, shopId: connection?.integration.shopId });
  return result;
}

/* ------------------------------------------------------------- the clock */

/** Every minute: stores and items Petpooja switched off until a time come back on. */
export async function resumeDuePetpooja(now = new Date()): Promise<{ stores: number; items: number }> {
  const due = await db
    .select()
    .from(petpoojaStores)
    .where(
      or(
        and(eq(petpoojaStores.pausedByPetpooja, true), lte(petpoojaStores.resumeAt, now)),
        sql`${petpoojaStores.itemResumeAt} <> '{}'::jsonb`,
      ),
    );
  let stores = 0;
  let items = 0;
  for (const store of due) {
    const connection = await petpoojaConnectionForRestId(store.restId);
    if (!connection || connection.integration.id !== store.integrationId) continue;
    if (store.pausedByPetpooja && store.resumeAt && store.resumeAt <= now) {
      await setStoreOpen(connection, true, null, null);
      await logSync(connection.integration, { level: "INFO", event: "petpooja.store_on", message: "The store is back on (Petpooja's turn-on time)." });
      stores += 1;
    }
    const ids = Object.entries(store.itemResumeAt)
      .filter(([, at]) => new Date(at) <= now)
      .map(([id]) => id);
    if (ids.length > 0) items += await setItemsInStock(connection, ids, true, null);
  }
  return { stores, items };
}
