/**
 * Delivery partner webhooks (docs/hdms-2026-11): POST /api/webhooks/delivery/[provider].
 * The signature is checked over the exact raw body first (401 if wrong, logged). Each event id is applied
 * once: delivery_webhook_logs has a unique (provider, event id), so a redelivery answers 200 and changes
 * nothing. An unknown booking reference is logged and acknowledged (the partner must not retry forever).
 */
import { and, eq } from "drizzle-orm";

import { db } from "@/server/db";
import { deliveryBookings, deliveryWebhookLogs } from "@/server/db/hdms-schema";

import { applyBookingUpdate } from "./bookings";
import { adapterForProvider, getProvider, getProviderByWebhookSlug, webhookSecretFor } from "./providers/registry";

// "contact" / "signature": Shadowfax sends rider_contact, recipient_info.contact and a signature image.
const SENSITIVE = /phone|mobile|contact|otp|email|address|name|signature/i;

/** Drops personal fields before a payload is stored in the log. */
export function redactPayload(value: unknown, depth = 0): unknown {
  if (depth > 5 || value == null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => redactPayload(v, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = SENSITIVE.test(k) ? "[redacted]" : redactPayload(v, depth + 1);
  }
  return out;
}

export interface WebhookResponse {
  status: number;
  body: Record<string, unknown>;
}

export async function handleDeliveryWebhook(providerCode: string, rawBody: string, headers: Headers): Promise<WebhookResponse> {
  // docs/delivery-partner-hub-2026-11: partners added in Admin are reached by their webhook slug (a partner such
  // as Shiprocket refuses URLs containing its own name); built-in partners keep /api/webhooks/delivery/<code>.
  const provider = (await getProviderByWebhookSlug(providerCode)) ?? (await getProvider(providerCode.toUpperCase()));
  const adapter = provider ? adapterForProvider(provider) : null;
  if (!adapter || !provider) return { status: 404, body: { error: "Unknown delivery partner." } };
  const code = provider.code;

  const valid = adapter.integrated && adapter.verifyWebhook(rawBody, headers, webhookSecretFor(provider));
  let parsedForLog: unknown = null;
  try {
    parsedForLog = redactPayload(JSON.parse(rawBody));
  } catch {
    parsedForLog = { unparsable: true, length: rawBody.length };
  }
  if (!valid) {
    await db
      .insert(deliveryWebhookLogs)
      .values({ providerCode: code, eventId: `invalid:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`, signatureValid: false, result: "REJECTED_SIGNATURE", payload: parsedForLog })
      .catch(() => undefined);
    return { status: 401, body: { error: "Invalid signature." } };
  }

  const results: { eventId: string; result: string }[] = [];
  // docs/shadowfax-2026-12: a partner with return pickups posts their callbacks to the same URL. Events whose
  // reference is a courier return pickup are read with the reverse status table and applied to the return.
  const returnRefs = new Set<string>();
  if (adapter.reverse) {
    const { applyReturnCourierUpdate, courierPickupByRef } = await import("./return-courier");
    for (const ev of adapter.reverse.parseWebhook(rawBody)) {
      const pickup = await courierPickupByRef(code, ev.externalRef);
      if (!pickup) continue;
      returnRefs.add(ev.externalRef);
      const eventId = `r:${ev.eventId}`.slice(0, 120);
      const [claimed] = await db
        .insert(deliveryWebhookLogs)
        .values({ providerCode: code, eventId, signatureValid: true, result: "RECEIVED", payload: parsedForLog })
        .onConflictDoNothing()
        .returning({ id: deliveryWebhookLogs.id });
      if (!claimed) {
        results.push({ eventId, result: "DUPLICATE" });
        continue;
      }
      try {
        const r = await applyReturnCourierUpdate(pickup.id, { status: ev.status, reason: ev.reason, riderName: ev.riderName, source: "WEBHOOK" });
        const result = `RETURN_${r.changed ? "APPLIED" : "IGNORED"}:${ev.status}`;
        await db.update(deliveryWebhookLogs).set({ result }).where(eq(deliveryWebhookLogs.id, claimed.id));
        results.push({ eventId, result });
      } catch (error) {
        await db.delete(deliveryWebhookLogs).where(eq(deliveryWebhookLogs.id, claimed.id));
        throw error;
      }
    }
  }

  const events = adapter.parseWebhook(rawBody).filter((ev) => !returnRefs.has(ev.externalRef));
  const { reallocateAfterBookingEnded } = await import("./allocation");
  for (const ev of events) {
    const [claimed] = await db
      .insert(deliveryWebhookLogs)
      .values({ providerCode: code, eventId: ev.eventId, signatureValid: true, result: "RECEIVED", payload: parsedForLog })
      .onConflictDoNothing()
      .returning({ id: deliveryWebhookLogs.id });
    if (!claimed) {
      results.push({ eventId: ev.eventId, result: "DUPLICATE" });
      continue;
    }
    const [booking] = await db
      .select()
      .from(deliveryBookings)
      .where(and(eq(deliveryBookings.providerCode, provider.code), eq(deliveryBookings.externalRef, ev.externalRef)));
    if (!booking) {
      await db.update(deliveryWebhookLogs).set({ result: "UNKNOWN_BOOKING" }).where(eq(deliveryWebhookLogs.id, claimed.id));
      results.push({ eventId: ev.eventId, result: "UNKNOWN_BOOKING" });
      continue;
    }
    try {
      const applied = await applyBookingUpdate(booking.id, {
        status: ev.status,
        source: "WEBHOOK",
        note: ev.reason ?? null,
        occurredAt: ev.occurredAt,
        riderName: ev.riderName,
        riderPhone: ev.riderPhone,
        riderLocation: ev.riderLocation,
        etaMinutes: ev.etaMinutes,
        failureReason: ev.status === "FAILED" ? (ev.reason ?? "Delivery failed") : null,
        finalFeePaise: ev.finalFeePaise,
        cancelledBy: ev.status === "CANCELLED" ? "PROVIDER" : undefined,
      });
      const result = applied.changed ? `APPLIED:${ev.status}` : `IGNORED:${ev.status}`;
      await db.update(deliveryWebhookLogs).set({ result, bookingId: booking.id }).where(eq(deliveryWebhookLogs.id, claimed.id));
      results.push({ eventId: ev.eventId, result });
      if (applied.needsReallocation) await reallocateAfterBookingEnded(applied.booking);
    } catch (error) {
      // Let the partner retry: free the event id so the retry is processed.
      await db.delete(deliveryWebhookLogs).where(eq(deliveryWebhookLogs.id, claimed.id));
      throw error;
    }
  }
  return { status: 200, body: { ok: true, results } };
}
