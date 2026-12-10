/**
 * Delivery partner hub (docs/delivery-partner-hub-2026-11), real PostgreSQL:
 *  - a partner added in Admin from a ready-made setup, approved by a second admin, switched on, booked by the
 *    allocation engine through the universal connector (network replaced), tracked by its slug webhook;
 *  - the shop's options list (own rider, GoKesari rider, partners) with Best, the hold on automatic rider
 *    offers, the shop's choice with fallback, and the automatic pick;
 *  - a courier partner is offered to a shop outside every delivery zone.
 */
import { createHmac } from "node:crypto";

import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 120_000, hookTimeout: 90_000 });

import { db } from "@/server/db";
import {
  deliveryBookings,
  deliveryOptionSets,
  deliveryPartnerPickups,
  deliveryPricingRules,
  deliveryProviders,
  deliveryZones,
} from "@/server/db/hdms-schema";
import {
  deliveryOfferBroadcasts,
  deliveryOrders,
  featureFlags,
  orders,
  platformSettings,
  riderSearches,
  shopDeliveryStaff,
  shops,
  type FeatureFlagKey,
} from "@/server/db/schema";
import { updateProvider } from "@/server/delivery/admin";
import { allocateOrder } from "@/server/delivery/allocation";
import { resetConnectorCaches, setConnectorTestHooks } from "@/server/delivery/connector/engine";
import { autoPickDueOptions, chooseDeliveryOption, getDeliveryOptions } from "@/server/delivery/options";
import { addPartner, approveConnector, saveConnector, testPartner } from "@/server/delivery/partner-setup";
import { encryptCredentials } from "@/server/integrations/credentials";
import { handleDeliveryWebhook } from "@/server/delivery/webhooks";
import { resetMock } from "@/server/delivery/providers/mock";
import { dispatchReadyOrder } from "@/server/services/delivery-assignment";
import { clearFeatureFlagCache } from "@/server/services/feature-flags";
import { clearRuleCache } from "@/server/services/settings";
import { createDeliveryPartner, createOrder, createShop, createUser, openRiderAvailabilityGate, resetDatabase, turnRiderZoningOff } from "../helpers/fixtures";

const BANER = { lat: 18.559, lng: 73.7868 };
const NEAR_BANER = { lat: 18.566, lng: 73.792 };
const HOOK_SECRET = "partner-hook-secret";

async function setRule(key: string, value: Record<string, unknown>) {
  await db.insert(platformSettings).values({ key, value }).onConflictDoUpdate({ target: platformSettings.key, set: { value } });
  clearRuleCache();
}

async function flag(key: FeatureFlagKey, enabled: boolean) {
  await db.insert(featureFlags).values({ key, enabled }).onConflictDoUpdate({ target: featureFlags.key, set: { enabled } });
  clearFeatureFlagCache();
}

async function seedMasters() {
  await db.execute(sql`DELETE FROM delivery_providers`);
  await db.execute(sql`DELETE FROM delivery_zones`);
  await db.insert(deliveryZones).values({ code: "PUN-BANER", name: "Baner", city: "Pune", centerLat: String(BANER.lat), centerLng: String(BANER.lng), radiusM: 3000 });
  await db.insert(deliveryPricingRules).values({ name: "Pune default", priority: 1000, commercialModel: "SHARED", shopSharePercent: 50, peakWindows: [] });
  await flag("hdms_enabled", true);
  await setRule("deliveryAllocation", { channelOrder: ["SHOP_RIDER", "GOKESARI_RIDER", "EXTERNAL"], externalAfterRiderAttempts: 1, circuitFailureThreshold: 3, quoteTimeoutMs: 2000 });
  resetMock();
}

/** A fake partner API (the hyperlocal template's paths). */
function fakePartner(opts: { price?: number; refuseBook?: boolean } = {}) {
  const calls: { path: string; body: unknown }[] = [];
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    calls.push({ path: url.pathname, body });
    const json = (status: number, j: unknown) => new Response(JSON.stringify(j), { status, headers: { "Content-Type": "application/json" } });
    if (url.pathname === "/v1/quote") return json(200, { data: { price: opts.price ?? 45, eta_minutes: 28 } });
    if (url.pathname === "/v1/orders" && init?.method === "POST") return opts.refuseBook ? json(400, { message: "no riders" }) : json(200, { data: { id: "TASK-1", tracking_url: "https://partner.example/t/TASK-1" } });
    if (url.pathname === "/v1/orders/TASK-1") return json(200, { data: { status: "picked_up", rider: { name: "Ravi", phone: "+919811111111", lat: 18.56, lng: 73.79 }, eta_minutes: 12 } });
    return json(404, { message: "unknown" });
  }) as typeof fetch;
  setConnectorTestHooks({ fetchFn, checkUrl: async () => undefined });
  return calls;
}

async function addApprovedPartner(code = "PARTNER_X", opts: { environment?: "SANDBOX" | "PRODUCTION" } = {}) {
  const a1 = await createUser({ role: "ADMIN" });
  const a2 = await createUser({ role: "ADMIN" });
  const added = await addPartner({ code, name: "Partner X", kind: "HYPERLOCAL", presetKey: "hyperlocal-template" }, a1.id);
  expect(added.pendingConnector).toBeTruthy();
  // The admin who saved the setup cannot approve it.
  await expect(approveConnector(code, a1.id)).rejects.toThrow(/second admin/i);
  const live = await approveConnector(code, a2.id);
  expect(live.connectorVersion).toBe(1);
  await db
    .update(deliveryProviders)
    .set({ credentialsEncrypted: encryptCredentials({ apiKey: "k-1" }), webhookSecretEncrypted: encryptCredentials({ secret: HOOK_SECRET }), environment: opts.environment ?? "SANDBOX" })
    .where(eq(deliveryProviders.code, code));
  await updateProvider(code, { enabled: true }, a2.id);
  const [row] = await db.select().from(deliveryProviders).where(eq(deliveryProviders.code, code));
  return { a1, a2, row };
}

async function readyOrder(opts: { drop?: { lat: number; lng: number }; shopAt?: { lat: number; lng: number }; choice?: "OWN_STAFF" | "GOKESARI_PARTNER" } = {}) {
  const owner = await createUser({ role: "SHOP_OWNER" });
  const at = opts.shopAt ?? BANER;
  const shop = await createShop(owner.id, { latitude: at.lat, longitude: at.lng });
  if (opts.choice) await db.update(shops).set({ deliveryChoice: opts.choice }).where(eq(shops.id, shop.id));
  const customer = await createUser();
  const order = await createOrder(customer.id, shop.id, { status: "READY", subtotalPaise: 30000 });
  const drop = opts.drop ?? NEAR_BANER;
  await db
    .update(orders)
    .set({ deliveryWindow: "STANDARD_60", deliveryAddressSnapshot: { line1: "5 Test Lane", city: "Pune", pincode: "411045", latitude: String(drop.lat), longitude: String(drop.lng) } })
    .where(eq(orders.id, order.id));
  return { owner, shop, customer, order };
}

beforeEach(async () => {
  await resetDatabase();
  resetConnectorCaches();
});
afterEach(() => setConnectorTestHooks(null));

describe("a partner added in Admin, run by the universal connector", () => {
  it("is approved by a second admin, books, tracks and takes its slug webhook", async () => {
    await seedMasters();
    const calls = fakePartner();
    const { row } = await addApprovedPartner();
    const { order } = await readyOrder();

    const r = await allocateOrder(order.id, "MANUAL_ADMIN", { externalOnly: true });
    expect(r.outcome).toBe("BOOKED");
    expect(r.providerCode).toBe("PARTNER_X");
    const [b] = await db.select().from(deliveryBookings).where(eq(deliveryBookings.orderId, order.id));
    expect(b.externalRef).toBe("TASK-1");
    expect(b.trackingUrl).toBe("https://partner.example/t/TASK-1");
    expect(b.externalData).toMatchObject({ taskId: "TASK-1" });
    expect(calls.find((c) => c.path === "/v1/orders")?.body).toMatchObject({ client_order_id: order.orderNumber });

    // The partner's webhook, on its slug URL, signed with the webhook secret.
    const raw = JSON.stringify({ event_id: "ev-1", order_id: "TASK-1", status: "picked_up", timestamp: new Date().toISOString(), rider: { name: "Ravi", phone: "+919811111111", lat: 18.56, lng: 73.79 } });
    const sig = createHmac("sha256", HOOK_SECRET).update(raw).digest("hex");
    const bad = await handleDeliveryWebhook(row.webhookSlug!, raw, new Headers({ "x-signature": "0".repeat(64) }));
    expect(bad.status).toBe(401);
    const good = await handleDeliveryWebhook(row.webhookSlug!, raw, new Headers({ "x-signature": sig }));
    expect(good.status).toBe(200);
    const [after] = await db.select().from(deliveryBookings).where(eq(deliveryBookings.id, b.id));
    expect(after.status).toBe("PICKED_UP");
    expect(after.riderName).toBe("Ravi");
    // Same event again: applied once.
    const again = await handleDeliveryWebhook(row.webhookSlug!, raw, new Headers({ "x-signature": sig }));
    expect(JSON.stringify(again.body)).toContain("DUPLICATE");
  });

  it("a changed setup is used only after approval; the test console never sends a booking", async () => {
    await seedMasters();
    const calls = fakePartner({ price: 45 });
    const { a1, a2 } = await addApprovedPartner();
    const preview = await testPartner("PARTNER_X", "book_preview", { pickupPincode: "411001", dropPincode: "411045", weightKg: 1, cod: false, valueRupees: 300 });
    expect(preview.ok).toBe(true);
    expect(calls.some((c) => c.path === "/v1/orders")).toBe(false);
    expect(JSON.stringify(preview.request)).not.toContain("k-1");
    const quote = await testPartner("PARTNER_X", "quote", { pickupPincode: "411001", dropPincode: "411045", weightKg: 1, cod: false, valueRupees: 300 });
    expect(quote.ok).toBe(true);

    const [p] = await db.select().from(deliveryProviders).where(eq(deliveryProviders.code, "PARTNER_X"));
    const changed = structuredClone(p.connector!) as unknown as { operations: { quote: { path: string } } };
    changed.operations.quote.path = "/v2/quote";
    await saveConnector("PARTNER_X", changed, a1.id);
    const [stillLive] = await db.select().from(deliveryProviders).where(eq(deliveryProviders.code, "PARTNER_X"));
    expect(stillLive.connector?.operations.quote.path).toBe("/v1/quote");
    await approveConnector("PARTNER_X", a2.id);
    const [now] = await db.select().from(deliveryProviders).where(eq(deliveryProviders.code, "PARTNER_X"));
    expect(now.connector?.operations.quote.path).toBe("/v2/quote");
    expect(now.connectorVersion).toBe(2);
  });

  it("a courier partner serves a shop outside every delivery zone; hyperlocal ones do not", async () => {
    await seedMasters();
    fakePartner();
    await addApprovedPartner("PARTNER_X");
    await db.update(deliveryProviders).set({ kind: "COURIER" }).where(eq(deliveryProviders.code, "PARTNER_X"));
    const far = { lat: 19.07, lng: 72.87 }; // Mumbai: no zone
    const { order } = await readyOrder({ shopAt: far, drop: { lat: 19.08, lng: 72.88 } });
    const r = await allocateOrder(order.id, "MANUAL_ADMIN", { externalOnly: true });
    expect(r.outcome).toBe("BOOKED");
    await db.update(deliveryProviders).set({ kind: "HYPERLOCAL" }).where(eq(deliveryProviders.code, "PARTNER_X"));
    const other = await readyOrder({ shopAt: far, drop: { lat: 19.08, lng: 72.88 } });
    const r2 = await allocateOrder(other.order.id, "MANUAL_ADMIN", { externalOnly: true });
    expect(r2.outcome).toBe("NO_CANDIDATE");
    expect(r2.detail).toMatch(/zone/);
  });

  it("coverage keeps a partner off orders it does not serve", async () => {
    await seedMasters();
    fakePartner();
    await addApprovedPartner();
    await db.update(deliveryProviders).set({ coverage: { pincodePrefixes: ["400"] } }).where(eq(deliveryProviders.code, "PARTNER_X"));
    const { order } = await readyOrder();
    const r = await allocateOrder(order.id, "MANUAL_ADMIN", { externalOnly: true });
    expect(r.outcome).toBe("NO_CANDIDATE");
    expect(r.candidates.find((c) => c.providerCode === "PARTNER_X")?.reason).toMatch(/PIN/);
  });
});

describe("the shop's delivery options", () => {
  async function compareOn() {
    await flag("delivery_options_compare_enabled", true);
    await setRule("deliveryChoice", { autoPickMinutes: 3, preferOwnRiders: true, ownRiderMarginPaise: 1000, ownRiderMarginPercent: 20 });
  }

  it("lists own rider, GoKesari rider and partners; holds the automatic offer; books the shop's choice", async () => {
    await seedMasters();
    await compareOn();
    fakePartner({ price: 45 });
    await addApprovedPartner();
    await openRiderAvailabilityGate();
    await turnRiderZoningOff();
    const { shop, order } = await readyOrder();
    await db.insert(shopDeliveryStaff).values({ shopId: shop.id, name: "Asha", phoneE164: "+919800000002", isAvailable: true });
    const riderUser = await createUser({ role: "DELIVERY_PARTNER" });
    await createDeliveryPartner(riderUser.id, { isOnline: true, latitude: BANER.lat + 0.001, longitude: BANER.lng });

    // Marking ready does not offer the order to a rider while the shop compares.
    expect(await dispatchReadyOrder(order.id, { id: null, role: null }, "AUTO_READY")).toBeNull();
    const view = await getDeliveryOptions(order.id);
    expect(view.enabled).toBe(true);
    expect(view.reason).toBeNull();
    const kinds = view.options.map((o) => o.key);
    expect(kinds).toEqual(expect.arrayContaining(["SHOP_RIDER", "GOKESARI_RIDER", "PARTNER:PARTNER_X"]));
    const partner = view.options.find((o) => o.key === "PARTNER:PARTNER_X")!;
    expect(partner.costPaise).toBe(4500);
    expect(partner.available).toBe(true);
    expect(view.options.filter((o) => o.best)).toHaveLength(1);
    expect(view.autoPickAt).not.toBeNull();

    const chosen = await chooseDeliveryOption(order.id, "PARTNER:PARTNER_X", { id: shop.ownerId, role: "SHOP_OWNER" });
    expect(chosen.outcome).toBe("PARTNER");
    expect(chosen.booking?.providerName).toBe("Partner X");
    // A second tap answers with the first choice.
    const twice = await chooseDeliveryOption(order.id, "GOKESARI_RIDER", { id: shop.ownerId, role: "SHOP_OWNER" });
    expect(twice.chosenKey).toBe("PARTNER:PARTNER_X");
    expect(await db.select().from(deliveryBookings).where(eq(deliveryBookings.orderId, order.id))).toHaveLength(1);
  });

  it("a refused partner booking frees the list again", async () => {
    await seedMasters();
    await compareOn();
    fakePartner({ refuseBook: true });
    await addApprovedPartner();
    const { shop, order } = await readyOrder();
    await getDeliveryOptions(order.id);
    const r = await chooseDeliveryOption(order.id, "PARTNER:PARTNER_X", { id: shop.ownerId, role: "SHOP_OWNER" });
    expect(r.chosenAt).toBeNull();
    expect(r.outcome).not.toBe("PARTNER");
  });

  it("books Best automatically after the wait", async () => {
    await seedMasters();
    await compareOn();
    fakePartner({ price: 45 });
    await addApprovedPartner();
    const { order } = await readyOrder();
    const view = await getDeliveryOptions(order.id);
    expect(view.bestKey).toBe("PARTNER:PARTNER_X");
    expect(await autoPickDueOptions()).toEqual({ picked: 0, skipped: 0 });
    await db.update(deliveryOptionSets).set({ autoPickAt: new Date(Date.now() - 1000) }).where(eq(deliveryOptionSets.orderId, order.id));
    const r = await autoPickDueOptions();
    expect(r.picked).toBe(1);
    const [set] = await db.select().from(deliveryOptionSets).where(eq(deliveryOptionSets.orderId, order.id));
    expect(set.autoPicked).toBe(true);
    expect(set.outcome).toBe("PARTNER");
  });

  it("stays closed while a rider search already runs (broadcast offer or retries), so two riders are never sent", async () => {
    await seedMasters();
    await compareOn();
    fakePartner({ price: 45 });
    await addApprovedPartner();
    const { shop, order } = await readyOrder();
    // An order made ready before the list was on: the first rider let the offer lapse, now it is broadcast.
    const riderUser = await createUser({ role: "DELIVERY_PARTNER" });
    const rider = await createDeliveryPartner(riderUser.id, { isOnline: true, latitude: BANER.lat, longitude: BANER.lng });
    const [job] = await db.insert(deliveryOrders).values({ orderId: order.id, deliveryPartnerId: rider.id, status: "REJECTED" }).returning();
    const [cast] = await db
      .insert(deliveryOfferBroadcasts)
      .values({ orderId: order.id, deliveryOrderId: job.id, radiusM: 2000, nextStepAt: new Date(Date.now() + 60_000) })
      .returning();
    const view = await getDeliveryOptions(order.id);
    expect(view.options).toHaveLength(0);
    expect(view.reason).toBe("A GoKesari rider is being asked.");
    await expect(chooseDeliveryOption(order.id, "PARTNER:PARTNER_X", { id: shop.ownerId, role: "SHOP_OWNER" })).rejects.toThrow();
    expect(await db.select().from(deliveryBookings).where(eq(deliveryBookings.orderId, order.id))).toHaveLength(0);

    // Automatic retries running: still closed. Once the search stops, the shop may choose another way.
    await db.update(deliveryOfferBroadcasts).set({ status: "EXPIRED", closedAt: new Date() }).where(eq(deliveryOfferBroadcasts.id, cast.id));
    await db.insert(riderSearches).values({ orderId: order.id, status: "SEARCHING", attempts: 2, maxAttempts: 5 });
    expect((await getDeliveryOptions(order.id)).reason).toBe("A GoKesari rider search is running for this order.");
    await db.update(riderSearches).set({ status: "STOPPED", stopReason: "RETRY_LIMIT" }).where(eq(riderSearches.orderId, order.id));
    const open = await getDeliveryOptions(order.id, { refresh: true });
    expect(open.reason).toBeNull();
    expect(open.options.map((o) => o.key)).toContain("PARTNER:PARTNER_X");
  });

  it("is off (and dispatch unchanged) while the flag is off", async () => {
    await seedMasters();
    await flag("delivery_options_compare_enabled", false);
    const { order } = await readyOrder();
    const view = await getDeliveryOptions(order.id);
    expect(view.enabled).toBe(false);
    expect(await db.select().from(deliveryOptionSets)).toHaveLength(0);
    expect(await db.select().from(deliveryPartnerPickups)).toHaveLength(0);
  });
});
