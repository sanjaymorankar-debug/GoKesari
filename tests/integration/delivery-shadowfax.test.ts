/**
 * Shadowfax (docs/shadowfax-2026-12) on the real database: added from the ready-made setup in Admin, approved
 * by a second admin, booked for a ready order, then moved by Shadowfax callbacks on the real webhook route —
 * the secret in the URL (?token=…) — through pickup, hubs and out for delivery to delivered. Shadowfax's API
 * is replaced by its recorded staging replies.
 */
import { eq, sql } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { POST as webhookRoute } from "@/app/api/webhooks/delivery/[provider]/route";
import { db } from "@/server/db";
import { deliveryBookings, deliveryPricingRules, deliveryProviders, deliveryZones, deliveryWebhookLogs, featureFlags, orders, platformSettings } from "@/server/db/schema";
import { updateProvider } from "@/server/delivery/admin";
import { allocateOrder } from "@/server/delivery/allocation";
import { resetConnectorCaches, setConnectorTestHooks } from "@/server/delivery/connector/engine";
import { addPartner, approveConnector } from "@/server/delivery/partner-setup";
import { resetMock } from "@/server/delivery/providers/mock";
import { encryptCredentials } from "@/server/integrations/credentials";
import { clearFeatureFlagCache } from "@/server/services/feature-flags";
import { clearRuleCache } from "@/server/services/settings";
import { createOrder, createShop, createUser, resetDatabase } from "../helpers/fixtures";

const BANER = { lat: 18.559, lng: 73.7868 };
const SECRET = "sfx-hook-secret-1";
const AWB = "SF19000592134";

function fakeShadowfax(opts: { refuse?: string } = {}) {
  const calls: { path: string; body: Record<string, unknown> | null; auth: string | undefined }[] = [];
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    calls.push({ path: url.pathname, body, auth: (init?.headers as Record<string, string> | undefined)?.Authorization });
    const json = (j: unknown, status = 200) => new Response(JSON.stringify(j), { status, headers: { "Content-Type": "application/json" } });
    if (url.pathname === "/api/v1/clients/rate_calculator/") return json({ message: "Success", zone: "CD", shipping_rate: "59.00", gst: "10.62" });
    if (url.pathname === "/api/v3/clients/orders/")
      return opts.refuse ? json({ message: "Failure", errors: opts.refuse }) : json({ message: "Success", errors: null, data: { awb_number: AWB, status: "new" } });
    if (url.pathname === "/api/client/generate_label/") return json({ message: "Success", data: { label_url: `https://storage.googleapis.com/sfx-ecom-staging/${AWB}.pdf` } });
    if (url.pathname === `/api/v4/clients/orders/${AWB}/track/`) return json({ message: "Success", order_details: { awb_number: AWB, status: "new" } });
    if (url.pathname === "/api/v3/clients/orders/cancel/") return json({ responseMsg: "Pickup request is cancelled successfully", responseCode: 200 });
    return json({ message: "Invalid AWB Number" }, 400);
  }) as typeof fetch;
  setConnectorTestHooks({ fetchFn, checkUrl: async () => undefined });
  return calls;
}

async function seed() {
  await db.execute(sql`DELETE FROM delivery_providers`);
  await db.execute(sql`DELETE FROM delivery_zones`);
  await db.insert(deliveryZones).values({ code: "PUN-BANER", name: "Baner", city: "Pune", centerLat: String(BANER.lat), centerLng: String(BANER.lng), radiusM: 3000 });
  await db.insert(deliveryPricingRules).values({ name: "Pune default", priority: 1000, commercialModel: "SHARED", shopSharePercent: 50, peakWindows: [] });
  await db.insert(featureFlags).values({ key: "hdms_enabled", enabled: true }).onConflictDoUpdate({ target: featureFlags.key, set: { enabled: true } });
  clearFeatureFlagCache();
  const value = { channelOrder: ["SHOP_RIDER", "GOKESARI_RIDER", "EXTERNAL"], externalAfterRiderAttempts: 1, circuitFailureThreshold: 3, quoteTimeoutMs: 2000 };
  await db.insert(platformSettings).values({ key: "deliveryAllocation", value }).onConflictDoUpdate({ target: platformSettings.key, set: { value } });
  clearRuleCache();
  resetMock();

  const a1 = await createUser({ role: "ADMIN" });
  const a2 = await createUser({ role: "ADMIN" });
  await addPartner({ code: "SHADOWFAX_TEST", name: "Shadowfax", kind: "COURIER", presetKey: "shadowfax-staging" }, a1.id);
  await approveConnector("SHADOWFAX_TEST", a2.id);
  await db
    .update(deliveryProviders)
    .set({ credentialsEncrypted: encryptCredentials({ apiToken: "sfx-test-token" }), webhookSecretEncrypted: encryptCredentials({ secret: SECRET }), environment: "SANDBOX" })
    .where(eq(deliveryProviders.code, "SHADOWFAX_TEST"));
  await updateProvider("SHADOWFAX_TEST", { enabled: true }, a2.id);
  const [row] = await db.select().from(deliveryProviders).where(eq(deliveryProviders.code, "SHADOWFAX_TEST"));
  return row;
}

async function readyOrder() {
  const owner = await createUser({ role: "SHOP_OWNER" });
  const shop = await createShop(owner.id, { latitude: BANER.lat, longitude: BANER.lng });
  const customer = await createUser();
  const order = await createOrder(customer.id, shop.id, { status: "READY", subtotalPaise: 30000 });
  await db
    .update(orders)
    .set({ deliveryWindow: "STANDARD_60", deliveryAddressSnapshot: { line1: "5 Test Lane", city: "Pune", pincode: "411045", latitude: "18.566", longitude: "73.792" } })
    .where(eq(orders.id, order.id));
  return order;
}

function callback(slug: string, statusId: string, token: string | null = SECRET, extra: Record<string, unknown> = {}) {
  const url = `https://test.gokesari.com/api/webhooks/delivery/${slug}${token === null ? "" : `?token=${encodeURIComponent(token)}`}`;
  const body = JSON.stringify({ awb_number: AWB, client_order_id: "x", status: statusId, status_id: statusId, remarks: `${statusId} at hub`, current_location: "PNQ_GokhaleNagar", ...extra });
  return webhookRoute(new NextRequest(url, { method: "POST", body, headers: { "Content-Type": "application/json" } }), { params: Promise.resolve({ provider: slug }) });
}

beforeEach(async () => {
  await resetDatabase();
  resetConnectorCaches();
});
afterEach(() => setConnectorTestHooks(null));

describe("Shadowfax on GoKesari", () => {
  it("books a ready order and follows it to delivered through URL-token callbacks", async () => {
    const calls = fakeShadowfax();
    const partner = await seed();
    const order = await readyOrder();

    const r = await allocateOrder(order.id, "MANUAL_ADMIN", { externalOnly: true });
    expect(r.outcome).toBe("BOOKED");
    expect(r.providerCode).toBe("SHADOWFAX_TEST");
    const [b] = await db.select().from(deliveryBookings).where(eq(deliveryBookings.orderId, order.id));
    expect(b.externalRef).toBe(AWB);
    expect(b.labelUrl).toContain(AWB);
    const create = calls.find((c) => c.path === "/api/v3/clients/orders/")!;
    expect(create.auth).toBe("Token sfx-test-token");
    expect(create.body).toMatchObject({ order_type: "marketplace", order_details: { client_order_id: order.orderNumber }, customer_details: { pincode: "411045" } });

    // Wrong or missing token: refused, booking unchanged.
    expect((await callback(partner.webhookSlug!, "picked", "wrong")).status).toBe(401);
    expect((await callback(partner.webhookSlug!, "picked", null)).status).toBe(401);

    const journey: [string, string, string][] = [
      ["assigned_for_seller_pickup", "ASSIGNED", "ASSIGNED"],
      ["ofp", "AT_PICKUP", "ASSIGNED"],
      ["picked", "PICKED_UP", "PICKED_UP"],
      ["recd_at_fwd_hub", "IN_TRANSIT", "OUT_FOR_DELIVERY"],
      ["ofd", "IN_TRANSIT", "OUT_FOR_DELIVERY"],
      ["delivered", "DELIVERED", "DELIVERED"],
    ];
    for (const [statusId, bookingStatus, orderStatus] of journey) {
      const res = await callback(partner.webhookSlug!, statusId, SECRET, { rider_name: "Ravi", rider_contact: "98XXXXXX10" });
      expect(res.status).toBe(200);
      const [nb] = await db.select().from(deliveryBookings).where(eq(deliveryBookings.id, b.id));
      const [no] = await db.select().from(orders).where(eq(orders.id, order.id));
      expect([statusId, nb.status, no.status]).toEqual([statusId, bookingStatus, orderStatus]);
    }
    // A repeated callback is applied once.
    const again = await callback(partner.webhookSlug!, "delivered");
    expect(JSON.stringify(await again.json())).toContain("DUPLICATE");
    const logs = await db.select().from(deliveryWebhookLogs).where(eq(deliveryWebhookLogs.providerCode, "SHADOWFAX_TEST"));
    expect(logs.filter((l) => !l.signatureValid)).toHaveLength(2);
    expect(JSON.stringify(logs.map((l) => l.payload))).not.toContain("98XXXXXX10"); // rider phone redacted in the log
  });

  it("an unserved PIN code is refused and the order is not left with a Shadowfax booking", async () => {
    fakeShadowfax({ refuse: "Invalid Pickup Pincode. Pickup pincode 411045 is not serviceable" });
    await seed();
    const order = await readyOrder();
    const r = await allocateOrder(order.id, "MANUAL_ADMIN", { externalOnly: true });
    expect(r.outcome).not.toBe("BOOKED");
    const live = await db.select().from(deliveryBookings).where(eq(deliveryBookings.orderId, order.id));
    expect(live.filter((x) => !["FAILED", "CANCELLED"].includes(x.status))).toHaveLength(0);
  });

  it("a return to seller ends as RETURNED", async () => {
    fakeShadowfax();
    const partner = await seed();
    const order = await readyOrder();
    await allocateOrder(order.id, "MANUAL_ADMIN", { externalOnly: true });
    for (const s of ["picked", "recd_at_fwd_hub", "nc", "rts", "rts_d"]) expect((await callback(partner.webhookSlug!, s)).status).toBe(200);
    const [b] = await db.select().from(deliveryBookings).where(eq(deliveryBookings.orderId, order.id));
    expect(b.status).toBe("RETURNED");
  });
});
