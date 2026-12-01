/**
 * Courier return pickups (docs/shadowfax-2026-12) on the real database: an approved return is booked with
 * Shadowfax's return pickup, then Shadowfax callbacks on the real webhook route (secret in the URL) move it
 * out for pickup → collected → back at the shop. Also: cancel by the shop, a pickup Shadowfax cancels, a
 * cancelled return cancels the courier, and who may book. Shadowfax's API is replaced by its recorded replies.
 */
import { eq, sql } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { POST as webhookRoute } from "@/app/api/webhooks/delivery/[provider]/route";
import { db } from "@/server/db";
import { deliveryProviders, featureFlags, orderItems, orders, returnPickups, returnRequests } from "@/server/db/schema";
import { updateProvider } from "@/server/delivery/admin";
import { resetConnectorCaches, setConnectorTestHooks } from "@/server/delivery/connector/engine";
import { addPartner, approveConnector } from "@/server/delivery/partner-setup";
import { bookReturnCourier, cancelReturnCourier, pollReturnCouriers, returnCourierOptions } from "@/server/delivery/return-courier";
import { encryptCredentials } from "@/server/integrations/credentials";
import { addToCart } from "@/server/services/cart";
import { clearFeatureFlagCache } from "@/server/services/feature-flags";
import { checkout } from "@/server/services/orders";
import { approveReturn, cancelReturn, getReturnDetail, requestReturn } from "@/server/services/returns";
import { clearRuleCache } from "@/server/services/settings";
import { createCategory, createProduct, createShop, createShopProduct, createUser, createUserWithWallet, deliveryAddressId, resetDatabase } from "../helpers/fixtures";

const SECRET = "sfx-return-hook-secret";
const AWB = "R10757424713";

function fakeShadowfax(opts: { refuseCancel?: boolean; trackStatus?: string } = {}) {
  const calls: { path: string; body: Record<string, unknown> | null }[] = [];
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    calls.push({ path: url.pathname, body });
    const json = (j: unknown, status = 200) => new Response(JSON.stringify(j), { status, headers: { "Content-Type": "application/json" } });
    if (url.pathname === "/api/v1/clients/rate_calculator/") return json({ message: "Success", zone: "CD", shipping_rate: "79.00", gst: "14.22" });
    if (url.pathname === "/api/v1/clients/pickup/orders/") return json({ message: "Success", data: { client_order_id: body?.order_details?.client_order_id, awb_number: AWB, status: "new" }, errors: null });
    if (url.pathname === `/api/v4/clients/requests/${AWB}`) return json({ client_request_id: AWB, status: opts.trackStatus ?? "New" });
    if (url.pathname === "/api/v2/clients/requests/mark_cancel")
      return opts.refuseCancel
        ? json({ responseMsg: "Order is being processed. Please try cancelling after sometime", responseCode: 400 }, 400)
        : json({ responseMsg: "Request has been marked as cancelled", responseCode: 200 });
    return json({ responseMsg: "Invalid AWB Number", responseCode: 400 }, 400);
  }) as typeof fetch;
  setConnectorTestHooks({ fetchFn, checkUrl: async () => undefined });
  return calls;
}

async function seedPartner() {
  await db.execute(sql`DELETE FROM delivery_providers`);
  await db.insert(featureFlags).values({ key: "hdms_enabled", enabled: true }).onConflictDoUpdate({ target: featureFlags.key, set: { enabled: true } });
  clearFeatureFlagCache();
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
  return { partner: row, admin: a2 };
}

/** A delivered order with one line, returned and approved for a pickup. */
async function approvedReturn() {
  const { user: customer } = await createUserWithWallet({ balancePaise: 500_000 });
  const owner = await createUser({ role: "SHOP_OWNER" });
  const category = await createCategory({ department: "DAIRY", name: "Milk" });
  const product = await createProduct(category.id, { name: "Cow Milk", unit: "L" });
  const shop = await createShop(owner.id, { latitude: 18.559, longitude: 73.786 });
  const sp = await createShopProduct(shop.id, product.id, { onlinePricePaise: 7000, onlineStock: 50 });
  await addToCart(customer.id, sp.id, 1);
  const { orders: created } = await checkout({ userId: customer.id, requestId: `req-${customer.id}`, addressId: await deliveryAddressId(customer.id) });
  const order = created[0];
  await db
    .update(orders)
    .set({ status: "DELIVERED", deliveryAddressSnapshot: { line1: "Flat 9, Baner Road", city: "Pune", pincode: "411045", latitude: "18.56", longitude: "73.79" } })
    .where(eq(orders.id, order.id));
  const [line] = await db.select().from(orderItems).where(eq(orderItems.orderId, order.id));
  const ret = await requestReturn({ orderId: order.id, reason: "MISSING_ITEM", items: [{ orderItemId: line.id, quantityMilli: 1000, condition: "UNOPENED" }] }, { id: customer.id, role: "CUSTOMER" });
  await approveReturn(ret.id, { id: owner.id, role: "SHOP_OWNER" });
  return { customer, owner, shop, ret };
}

const shopActor = (owner: { id: string }) => ({ id: owner.id, role: "SHOP_OWNER" as const });
const statusOf = async (returnId: string) => (await db.select().from(returnRequests).where(eq(returnRequests.id, returnId)))[0].status;
const pickupOf = async (returnId: string) => (await db.select().from(returnPickups).where(eq(returnPickups.returnId, returnId)).orderBy(sql`${returnPickups.createdAt} desc`))[0];

function callback(slug: string, statusId: string, token: string | null = SECRET) {
  const url = `https://test.gokesari.com/api/webhooks/delivery/${slug}${token === null ? "" : `?token=${encodeURIComponent(token)}`}`;
  const body = JSON.stringify({ awb_number: AWB, client_order_id: "x", status_id: statusId, remarks: `${statusId}`, rider_name: "Ravi", rider_contact: "98XXXXXX10" });
  return webhookRoute(new NextRequest(url, { method: "POST", body, headers: { "Content-Type": "application/json" } }), { params: Promise.resolve({ provider: slug }) });
}

beforeEach(async () => {
  await resetDatabase();
  clearRuleCache();
  resetConnectorCaches();
});
afterEach(() => setConnectorTestHooks(null));

describe("courier return pickups", () => {
  it("shop books Shadowfax; callbacks take the return from pickup to back at the shop", async () => {
    const calls = fakeShadowfax();
    const { partner } = await seedPartner();
    const { customer, owner, ret } = await approvedReturn();

    const options = await returnCourierOptions(ret.id, shopActor(owner));
    expect(options).toEqual([expect.objectContaining({ providerCode: "SHADOWFAX_TEST", serviceable: true, feePaise: 9322 })]);
    // The customer cannot see or book couriers.
    await expect(returnCourierOptions(ret.id, { id: customer.id, role: "CUSTOMER" })).rejects.toThrow();
    await expect(bookReturnCourier(ret.id, "SHADOWFAX_TEST", { id: customer.id, role: "CUSTOMER" })).rejects.toThrow();

    const p = await bookReturnCourier(ret.id, "SHADOWFAX_TEST", shopActor(owner));
    expect(p).toMatchObject({ status: "ACCEPTED", courierProviderCode: "SHADOWFAX_TEST", courierRef: AWB, deliveryPartnerId: null });
    expect(await statusOf(ret.id)).toBe("PICKUP_ASSIGNED");
    const placed = calls.find((c) => c.path === "/api/v1/clients/pickup/orders/")!;
    expect(placed.body).toMatchObject({ customer_details: { pincode: "411045", address: expect.stringContaining("Flat 9") }, return_details: { return_type: "seller" }, order_details: { client_order_id: ret.returnNumber } });
    // A second booking is refused.
    await expect(bookReturnCourier(ret.id, "SHADOWFAX_TEST", shopActor(owner))).rejects.toThrow(/not waiting|already/);

    // What the customer sees: courier and AWB, no handover code, no fee or label, no time picker.
    const seen = await getReturnDetail(ret.id, { id: customer.id, role: "CUSTOMER" });
    expect(seen.pickup?.handoverCode).toBeUndefined();
    expect(seen.pickup?.courier).toMatchObject({ awb: AWB });
    expect(seen.pickup?.courier).not.toHaveProperty("feePaise");
    expect(seen.actions).not.toContain("schedule");
    expect((await getReturnDetail(ret.id, shopActor(owner))).actions).toContain("cancel_courier");

    expect((await callback(partner.webhookSlug!, "ofp", "wrong")).status).toBe(401);
    const steps: [string, string, string][] = [
      ["assigned_for_pickup", "PICKUP_ASSIGNED", "ACCEPTED"],
      ["ofp", "RIDER_EN_ROUTE", "EN_ROUTE"],
      ["picked", "PICKUP_COMPLETED", "PICKED_UP"],
      ["recd_at_rev_hub", "PICKUP_COMPLETED", "PICKED_UP"],
      ["rts_d", "PICKUP_COMPLETED", "PICKED_UP"],
    ];
    for (const [sid, retStatus, pickupStatus] of steps) {
      expect((await callback(partner.webhookSlug!, sid)).status).toBe(200);
      const pk = await pickupOf(ret.id);
      expect([sid, await statusOf(ret.id), pk.status]).toEqual([sid, retStatus, pickupStatus]);
    }
    const done = await pickupOf(ret.id);
    expect(done.courierStatus).toBe("DELIVERED");
    expect(done.courierDeliveredAt).not.toBeNull();
    // The shop now receives and inspects as usual.
    expect((await getReturnDetail(ret.id, shopActor(owner))).actions).toEqual(expect.arrayContaining(["receive", "inspect"]));
    // A late or repeated callback changes nothing.
    const again = await callback(partner.webhookSlug!, "rts_d");
    expect(JSON.stringify(await again.json())).toContain("DUPLICATE");
  });

  it("the shop cancels before collection; a refused cancel leaves the pickup booked", async () => {
    fakeShadowfax({ refuseCancel: true });
    await seedPartner();
    const { owner, ret } = await approvedReturn();
    await bookReturnCourier(ret.id, "SHADOWFAX_TEST", shopActor(owner));
    await expect(cancelReturnCourier(ret.id, shopActor(owner), "Customer will drop it off")).rejects.toThrow(/refused|Try again/);
    expect(await statusOf(ret.id)).toBe("PICKUP_ASSIGNED");

    fakeShadowfax();
    const p = await cancelReturnCourier(ret.id, shopActor(owner), "Customer will drop it off");
    expect(p).toMatchObject({ status: "FAILED", courierStatus: "CANCELLED" });
    expect(await statusOf(ret.id)).toBe("APPROVED");
    // The return can be booked again.
    expect((await getReturnDetail(ret.id, shopActor(owner))).actions).toContain("book_courier");
  });

  it("a pickup Shadowfax cancels or fails before collection sends the return back to 'approved'", async () => {
    fakeShadowfax();
    const { partner } = await seedPartner();
    const { owner, ret } = await approvedReturn();
    await bookReturnCourier(ret.id, "SHADOWFAX_TEST", shopActor(owner));
    await callback(partner.webhookSlug!, "ofp");
    await callback(partner.webhookSlug!, "cancelled_by_customer");
    expect(await statusOf(ret.id)).toBe("APPROVED");
    expect(await pickupOf(ret.id)).toMatchObject({ status: "FAILED", courierStatus: "CANCELLED" });
  });

  it("cancelling the return cancels the courier pickup at Shadowfax", async () => {
    const calls = fakeShadowfax();
    await seedPartner();
    const { customer, owner, ret } = await approvedReturn();
    await bookReturnCourier(ret.id, "SHADOWFAX_TEST", shopActor(owner));
    await cancelReturn(ret.id, { id: customer.id, role: "CUSTOMER" }, "Changed my mind");
    expect(await statusOf(ret.id)).toBe("RETURN_CANCELLED");
    expect(calls.some((c) => c.path === "/api/v2/clients/requests/mark_cancel" && c.body?.request_id === AWB)).toBe(true);
    expect((await pickupOf(ret.id)).courierStatus).toBe("CANCELLED");
  });

  it("tracking catches up when callbacks are missed", async () => {
    fakeShadowfax({ trackStatus: "Picked" });
    await seedPartner();
    const { owner, ret } = await approvedReturn();
    await bookReturnCourier(ret.id, "SHADOWFAX_TEST", shopActor(owner));
    await db.update(returnPickups).set({ courierUpdatedAt: new Date(Date.now() - 10 * 60_000) }).where(eq(returnPickups.returnId, ret.id));
    const r = await pollReturnCouriers();
    expect(r).toMatchObject({ polled: 1, changed: 1, errors: 0 });
    expect(await statusOf(ret.id)).toBe("PICKUP_COMPLETED");
  });
});
