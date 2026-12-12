/**
 * GoKesari → Petpooja (docs/petpooja-2026-12). emitEvent() calls queuePetpoojaForEvent inside the transaction
 * that changed the order; it writes petpooja_outbox rows (one per dedupe key) and nothing leaves the server
 * there. dispatchPetpoojaOutbox sends them a moment after commit, or from the every-minute cron at the latest,
 * with backoff on failures.
 *
 *   order.placed      → Save Order (the order appears on the restaurant's Petpooja screen, pending)
 *   order.cancelled   → Update Order Status -1 (unless Petpooja itself cancelled it)
 *   order.assigned    → Rider status rider-assigned   (GoKesari rider only)
 *   order.picked_up   → Rider status pickedup
 *   order.delivered   → Rider status delivered
 */
import { and, desc, eq, inArray, ne, sql } from "drizzle-orm";

import { db, isRetryableTransactionError, type DbClient } from "@/server/db";
import {
  deliveryOrders,
  deliveryPartners,
  orders,
  petpoojaOrderRelays,
  petpoojaOutbox,
  type PetpoojaOutboxKind,
  type PetpoojaOutboxRow,
} from "@/server/db/schema";
import { petpoojaKeys, petpoojaPost, petpoojaUrl, withoutKeys } from "@/server/integrations/adapters/petpooja";
import { decryptCredentials } from "@/server/integrations/credentials";
import { asIntegrationError, IntegrationError } from "@/server/integrations/errors";
import { logSync } from "@/server/integrations/jobs";
import { petpoojaConnectionForShop, relaysOrders, type PetpoojaConnection } from "./connection";
import { buildSaveOrder } from "./save-order";

export const MAX_ATTEMPTS = 8;

interface Plan {
  kind: PetpoojaOutboxKind;
  detail: Record<string, unknown>;
  dedupe: string;
}

/** What, if anything, an order event sends to Petpooja. */
export function petpoojaPlanFor(type: string, payload: Record<string, unknown>, orderId: string, eventId: string): Plan | null {
  switch (type) {
    case "order.placed":
      return { kind: "SAVE_ORDER", detail: {}, dedupe: `pp:save:${orderId}` };
    case "order.cancelled": {
      const reason = typeof payload.reason === "string" && payload.reason.trim() ? payload.reason.trim() : "Cancelled on GoKesari";
      return { kind: "CANCEL_ORDER", detail: { reason: reason.slice(0, 250) }, dedupe: `pp:cancel:${orderId}` };
    }
    case "order.assigned":
      return { kind: "RIDER_STATUS", detail: { status: "rider-assigned" }, dedupe: `pp:rider:${orderId}:assigned:${eventId}` };
    case "order.picked_up":
      return { kind: "RIDER_STATUS", detail: { status: "pickedup" }, dedupe: `pp:rider:${orderId}:pickedup` };
    case "order.delivered":
      return { kind: "RIDER_STATUS", detail: { status: "delivered" }, dedupe: `pp:rider:${orderId}:delivered` };
    default:
      return null;
  }
}

/**
 * Queues the event's Petpooja call in the caller's transaction. Never throws (except a serialization failure /
 * deadlock, which the caller's transaction re-runs): a Petpooja problem must never undo an order.
 */
export async function queuePetpoojaForEvent(type: string, payload: Record<string, unknown>, eventId: string, client: DbClient): Promise<boolean> {
  const orderId = typeof payload.orderId === "string" ? payload.orderId : null;
  if (!orderId) return false;
  const plan = petpoojaPlanFor(type, payload, orderId, eventId);
  if (!plan) return false;
  try {
    const [order] = await client.select({ shopId: orders.shopId, orderNumber: orders.orderNumber }).from(orders).where(eq(orders.id, orderId));
    if (!order) return false;
    if (plan.kind === "SAVE_ORDER") {
      const connection = await petpoojaConnectionForShop(order.shopId, client);
      if (!(await relaysOrders(connection))) return false;
      await client
        .insert(petpoojaOrderRelays)
        .values({ orderId, shopId: order.shopId, integrationId: connection!.integration.id, restId: connection!.config.restId, clientOrderId: order.orderNumber })
        .onConflictDoNothing();
    } else {
      const [relay] = await client.select().from(petpoojaOrderRelays).where(eq(petpoojaOrderRelays.orderId, orderId));
      if (!relay || relay.state === "FAILED" || relay.state === "CANCELLED") return false;
      // Petpooja cancelled it itself: nothing to tell it.
      if (plan.kind === "CANCEL_ORDER" && relay.posStatus === "-1") return false;
      // The restaurant's own delivery boy: Petpooja already knows where its rider is.
      if (plan.kind === "RIDER_STATUS" && relay.selfDelivery) return false;
    }
    const rows = await client
      .insert(petpoojaOutbox)
      .values({ orderId, shopId: order.shopId, kind: plan.kind, detail: plan.detail, dedupeKey: plan.dedupe })
      .onConflictDoNothing()
      .returning({ id: petpoojaOutbox.id });
    if (rows.length > 0) schedulePetpoojaDispatch(client !== db);
    return rows.length > 0;
  } catch (error) {
    if (client !== db && isRetryableTransactionError(error)) throw error;
    console.error("[petpooja] could not queue", type, orderId, error);
    return false;
  }
}

/* ------------------------------------------------------------ dispatching */

let autoDispatch = process.env.INTEGRATION_AUTODISPATCH !== "off";

/** Tests run the dispatcher themselves. */
export function setPetpoojaAutoDispatch(on: boolean): void {
  autoDispatch = on;
}

export function schedulePetpoojaDispatch(insideTransaction = true): void {
  if (!autoDispatch) return;
  const run = () =>
    void dispatchPetpoojaOutbox().catch((error) => console.error("[petpooja] dispatch failed", error));
  for (const delay of insideTransaction ? [1_000, 5_000] : [0]) setTimeout(run, delay).unref?.();
}

/** Minutes before attempt n+1: 1, 2, 4, 8, 15, 30, 60. */
export const backoffMinutes = (attempts: number) => Math.min(60, [1, 2, 4, 8, 15, 30, 60][Math.max(0, attempts - 1)] ?? 60);

async function claim(limit: number): Promise<PetpoojaOutboxRow[]> {
  const rows = await db.execute(sql`
    UPDATE petpooja_outbox SET status = 'SENDING', lease_until = now() + interval '2 minutes', attempts = attempts + 1
    WHERE id IN (
      SELECT id FROM petpooja_outbox
      WHERE next_attempt_at <= now()
        AND (status IN ('PENDING', 'FAILED') OR (status = 'SENDING' AND lease_until < now()))
      ORDER BY created_at
      LIMIT ${limit}
      FOR UPDATE SKIP LOCKED
    )
    RETURNING id
  `);
  const ids = (Array.isArray(rows) ? rows : ((rows as { rows?: unknown[] }).rows ?? [])).map((r) => (r as { id: string }).id);
  if (ids.length === 0) return [];
  return db.select().from(petpoojaOutbox).where(inArray(petpoojaOutbox.id, ids)).orderBy(petpoojaOutbox.createdAt);
}

export interface PetpoojaDispatchSummary {
  ran: number;
  sent: number;
  skipped: number;
  failed: number;
  dead: number;
}

/** Sends due outbox rows. Safe to run concurrently (SKIP LOCKED). */
export async function dispatchPetpoojaOutbox(options: { limit?: number; fetch?: typeof fetch } = {}): Promise<PetpoojaDispatchSummary> {
  const summary: PetpoojaDispatchSummary = { ran: 0, sent: 0, skipped: 0, failed: 0, dead: 0 };
  for (const row of await claim(options.limit ?? 20)) {
    summary.ran += 1;
    summary[await sendOne(row, options.fetch ?? fetch)] += 1;
  }
  return summary;
}

type Outcome = "sent" | "skipped" | "failed" | "dead";

async function finish(row: PetpoojaOutboxRow, status: "SENT" | "SKIPPED", request: Record<string, unknown> | null, response: Record<string, unknown> | null, note?: string) {
  await db
    .update(petpoojaOutbox)
    .set({ status, request, response, leaseUntil: null, sentAt: status === "SENT" ? new Date() : null, lastError: note ?? null })
    .where(eq(petpoojaOutbox.id, row.id));
}

/** Waits for the order's Save Order (a cancel or rider status before it was saved), without using up attempts. */
async function later(row: PetpoojaOutboxRow, minutes = 1): Promise<Outcome> {
  await db
    .update(petpoojaOutbox)
    .set({ status: "PENDING", attempts: Math.max(0, row.attempts - 1), leaseUntil: null, nextAttemptAt: new Date(Date.now() + minutes * 60_000) })
    .where(eq(petpoojaOutbox.id, row.id));
  return "skipped";
}

async function sendOne(row: PetpoojaOutboxRow, fetchFn: typeof fetch): Promise<Outcome> {
  const [relay] = await db.select().from(petpoojaOrderRelays).where(eq(petpoojaOrderRelays.orderId, row.orderId));
  const connection = await petpoojaConnectionForShop(row.shopId);
  if (!relay || !connection || connection.integration.id !== relay.integrationId) {
    await finish(row, "SKIPPED", null, null, "The shop's Petpooja connection is gone.");
    return "skipped";
  }
  let request: Record<string, unknown> = {};
  try {
    const keys = petpoojaKeys(decryptCredentials(connection.integration.credentialsEncrypted));
    const auth = { app_key: keys.appKey, app_secret: keys.appSecret, access_token: keys.accessToken };
    const env = connection.config.environment;
    if (row.kind === "SAVE_ORDER") {
      if (relay.state === "CANCELLED") {
        await finish(row, "SKIPPED", null, null, "Cancelled before it was sent.");
        return "skipped";
      }
      // Cancelled on GoKesari while this waited (a retry): it never reaches Petpooja.
      const [order] = await db.select({ status: orders.status }).from(orders).where(eq(orders.id, row.orderId));
      if (!order || ["CANCELLED", "REFUND_PENDING", "REFUNDED", "PAYMENT_FAILED"].includes(order.status)) {
        await db.update(petpoojaOrderRelays).set({ state: "CANCELLED", updatedAt: new Date() }).where(eq(petpoojaOrderRelays.orderId, row.orderId));
        await finish(row, "SKIPPED", null, null, "Cancelled before it was sent.");
        return "skipped";
      }
      const built = await buildSaveOrder(row.orderId, connection);
      request = built.body;
      await db
        .update(petpoojaOrderRelays)
        .set({ orderType: built.shape.orderType, selfDelivery: built.shape.selfDelivery, updatedAt: new Date() })
        .where(eq(petpoojaOrderRelays.orderId, row.orderId));
      const reply = await petpoojaPost(fetchFn, petpoojaUrl("saveOrder", env), { ...auth, ...request });
      await db
        .update(petpoojaOrderRelays)
        .set({ state: "SAVED", petpoojaOrderId: reply.orderID != null ? String(reply.orderID) : null, lastError: null, updatedAt: new Date() })
        .where(eq(petpoojaOrderRelays.orderId, row.orderId));
      await finish(row, "SENT", request, reply);
      await logSync(connection.integration, { level: "INFO", event: "petpooja.order_sent", message: `Order ${relay.clientOrderId} sent to Petpooja.` });
      return "sent";
    }
    if (relay.state === "QUEUED") {
      // Not saved yet. A cancel before the save: the save is dropped and nothing is sent.
      if (row.kind === "CANCEL_ORDER") {
        const [save] = await db
          .select({ id: petpoojaOutbox.id, status: petpoojaOutbox.status })
          .from(petpoojaOutbox)
          .where(and(eq(petpoojaOutbox.orderId, row.orderId), eq(petpoojaOutbox.kind, "SAVE_ORDER")));
        if (save && save.status !== "SENDING") {
          await db.update(petpoojaOutbox).set({ status: "SKIPPED", lastError: "Cancelled before it was sent." }).where(and(eq(petpoojaOutbox.id, save.id), ne(petpoojaOutbox.status, "SENT")));
          await db.update(petpoojaOrderRelays).set({ state: "CANCELLED", updatedAt: new Date() }).where(eq(petpoojaOrderRelays.orderId, row.orderId));
          await finish(row, "SKIPPED", null, null, "Cancelled before the order reached Petpooja.");
          return "skipped";
        }
      }
      return later(row);
    }
    if (relay.state !== "SAVED") {
      await finish(row, "SKIPPED", null, null, `The order is ${relay.state.toLowerCase()} on Petpooja's side.`);
      return "skipped";
    }
    if (row.kind === "CANCEL_ORDER") {
      if (relay.posStatus === "-1") {
        await finish(row, "SKIPPED", null, null, "Petpooja cancelled it itself.");
        return "skipped";
      }
      request = { restID: relay.restId, orderID: "", clientorderID: relay.clientOrderId, cancelReason: String(row.detail.reason ?? "Cancelled on GoKesari"), status: "-1" };
      const reply = await petpoojaPost(fetchFn, petpoojaUrl("updateOrderStatus", env), { ...auth, ...request });
      await db.update(petpoojaOrderRelays).set({ state: "CANCELLED", updatedAt: new Date() }).where(eq(petpoojaOrderRelays.orderId, row.orderId));
      await finish(row, "SENT", request, reply);
      await logSync(connection.integration, { level: "INFO", event: "petpooja.order_cancelled", message: `Order ${relay.clientOrderId}: cancellation sent to Petpooja.` });
      return "sent";
    }
    // RIDER_STATUS
    const [rider] = await db
      .select({ name: deliveryPartners.fullName, phone: deliveryPartners.mobile })
      .from(deliveryOrders)
      .innerJoin(deliveryPartners, eq(deliveryPartners.id, deliveryOrders.deliveryPartnerId))
      .where(and(eq(deliveryOrders.orderId, row.orderId), ne(deliveryOrders.status, "CANCELLED"), ne(deliveryOrders.status, "REJECTED")))
      .orderBy(desc(deliveryOrders.offeredAt))
      .limit(1);
    request = {
      order_id: relay.clientOrderId,
      outlet_id: relay.restId,
      status: String(row.detail.status),
      rider_data: { rider_name: rider?.name ?? "GoKesari rider", rider_phone_number: (rider?.phone ?? "").replace(/\D/g, "").slice(-10) },
      external_order_id: "",
    };
    const reply = await petpoojaPost(fetchFn, petpoojaUrl("riderStatus", env), { ...auth, ...request });
    await finish(row, "SENT", request, reply);
    return "sent";
  } catch (error) {
    return fail(row, connection, relay.clientOrderId, request, asIntegrationError(error));
  }
}

async function fail(row: PetpoojaOutboxRow, connection: PetpoojaConnection, clientOrderId: string, request: Record<string, unknown>, error: IntegrationError): Promise<Outcome> {
  const dead = !error.retryable || row.attempts >= MAX_ATTEMPTS;
  const text = `${error.message}${error.detail ? ` — ${error.detail}` : ""}`.slice(0, 1000);
  await db
    .update(petpoojaOutbox)
    .set({
      status: dead ? "DEAD" : "FAILED",
      request: Object.keys(request).length ? withoutKeys(request) : null,
      leaseUntil: null,
      lastError: text,
      nextAttemptAt: new Date(Date.now() + backoffMinutes(row.attempts) * 60_000),
    })
    .where(eq(petpoojaOutbox.id, row.id));
  if (row.kind === "SAVE_ORDER") {
    await db
      .update(petpoojaOrderRelays)
      .set({ lastError: text, ...(dead ? { state: "FAILED" as const } : {}), updatedAt: new Date() })
      .where(eq(petpoojaOrderRelays.orderId, row.orderId));
  }
  if (dead) {
    const what = row.kind === "SAVE_ORDER" ? "could not be sent to Petpooja — accept it on GoKesari" : row.kind === "CANCEL_ORDER" ? "cancellation could not be sent to Petpooja — cancel it on Petpooja too" : "rider update could not be sent to Petpooja";
    await logSync(connection.integration, { level: "ERROR", event: "petpooja.failed", message: `Order ${clientOrderId}: ${what}. ${error.message}`, detail: { detail: error.detail, kind: row.kind } });
  }
  return dead ? "dead" : "failed";
}
