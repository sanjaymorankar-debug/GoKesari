/**
 * docs/shop-staff-duty-2026-11 (rule shopStaffDuty, migration 0237): a shop's own delivery person's
 * On duty switch — the duty API as the HTTP layer runs it, the stale-location sweep, allocation and
 * the delivery options list counting only fresh staff, and the shop owner's limits. Real PostgreSQL.
 */
import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { UserRole } from "@/server/db/schema";

vi.setConfig({ testTimeout: 90_000, hookTimeout: 90_000 });

const state = vi.hoisted(() => ({
  session: null as null | { user: { id: string; email: string; name: string | null; image: string | null; role: UserRole; status: "ACTIVE" } },
}));
vi.mock("@/server/auth", () => ({ auth: async () => state.session, handlers: {}, signIn: async () => {}, signOut: async () => {} }));

import { GET as dutyGet, PATCH as dutyPatch } from "@/app/api/delivery-staff/duty/route";
import { db } from "@/server/db";
import { deliveryProviders, deliveryZones } from "@/server/db/hdms-schema";
import { featureFlags, orders, platformSettings, shopDeliveryStaff, shops, users } from "@/server/db/schema";
import { updateShopRiderProfile } from "@/server/delivery/admin";
import { allocateOrder } from "@/server/delivery/allocation";
import { resetMock } from "@/server/delivery/providers/mock";
import { runStaffDutySweep } from "@/server/delivery/staff-duty";
import { timeoutSweep } from "@/server/cron/schedule";
import { clearFeatureFlagCache } from "@/server/services/feature-flags";
import { listDeliveryStaff } from "@/server/services/fulfilment-options";
import { clearRuleCache } from "@/server/services/settings";
import { call } from "../helpers/http";
import { createOrder, createShop, createUser, resetDatabase } from "../helpers/fixtures";

const BANER = { lat: 18.559, lng: 73.7868 };

async function setRule(key: string, value: Record<string, unknown>) {
  await db.insert(platformSettings).values({ key, value }).onConflictDoUpdate({ target: platformSettings.key, set: { value } });
  clearRuleCache();
}
const dutyOn = () => setRule("shopStaffDuty", { enabled: true, maxLocationAgeMinutes: 15 });

function signIn(user: { id: string; email: string; role: UserRole }) {
  state.session = { user: { id: user.id, email: user.email, name: null, image: null, role: user.role, status: "ACTIVE" } };
}

/** A shop delivering with its own staff, one READY order near it, and a staff member whose mobile has a verified account. */
async function setup() {
  await db.execute(sql`DELETE FROM delivery_providers`);
  await db.execute(sql`DELETE FROM delivery_zones`);
  await db.insert(deliveryProviders).values([{ code: "MOCK", name: "Sandbox simulator", enabled: true, timeoutMs: 800, capabilities: { integrated: true, sandboxOnly: true } }]);
  await db.insert(deliveryZones).values({ code: "PUN-BANER", name: "Baner", city: "Pune", centerLat: String(BANER.lat), centerLng: String(BANER.lng), radiusM: 3000 });
  await db.insert(featureFlags).values({ key: "hdms_enabled", enabled: true }).onConflictDoUpdate({ target: featureFlags.key, set: { enabled: true } });
  clearFeatureFlagCache();
  resetMock();

  const owner = await createUser({ role: "SHOP_OWNER" });
  const shop = await createShop(owner.id, { latitude: BANER.lat, longitude: BANER.lng });
  await db.update(shops).set({ deliveryChoice: "OWN_STAFF" }).where(eq(shops.id, shop.id));
  const customer = await createUser();
  const order = await createOrder(customer.id, shop.id, { status: "READY", subtotalPaise: 30000 });
  await db
    .update(orders)
    .set({ deliveryWindow: "STANDARD_60", deliveryAddressSnapshot: { line1: "5 Test Lane", city: "Pune", pincode: "411045", latitude: "18.566", longitude: "73.792" } })
    .where(eq(orders.id, order.id));

  const staffUser = await createUser();
  await db.update(users).set({ phoneVerifiedAt: new Date() }).where(eq(users.id, staffUser.id));
  const [staff] = await db
    .insert(shopDeliveryStaff)
    .values({ shopId: shop.id, name: "Ravi", phoneE164: staffUser.phoneE164!, isAvailable: false })
    .returning();
  return { owner, shop, order, staffUser, staff };
}

async function staffRow(id: string) {
  const [row] = await db.select().from(shopDeliveryStaff).where(eq(shopDeliveryStaff.id, id));
  return row;
}

beforeEach(async () => {
  await resetDatabase();
  state.session = null;
});

describe("shop staff duty switch (rule shopStaffDuty)", () => {
  it("is off by default: the API refuses and the owner's buttons work as before", async () => {
    const { shop, staff, staffUser } = await setup();
    signIn(staffUser);
    expect((await call(dutyGet, "/api/delivery-staff/duty")).body.enabled).toBe(false);
    const r = await call(dutyPatch, "/api/delivery-staff/duty", { method: "PATCH", body: { action: "on", latitude: BANER.lat, longitude: BANER.lng } });
    expect(r.status).toBe(403);
    const row = await updateShopRiderProfile(shop.id, staff.id, { isAvailable: true });
    expect(row.isAvailable).toBe(true);
    expect(row.dutyChangedBy).toBe("OWNER");
    // The sweep does nothing while the rule is off.
    expect(await runStaffDutySweep()).toEqual({ enabled: false, offDuty: 0 });
    expect((await staffRow(staff.id)).isAvailable).toBe(true);
  });

  it("needs sign-in, a verified mobile and a shop that saved it", async () => {
    await dutyOn();
    const { staffUser } = await setup();
    expect((await call(dutyGet, "/api/delivery-staff/duty")).status).toBe(401);

    const stranger = await createUser();
    await db.update(users).set({ phoneVerifiedAt: new Date() }).where(eq(users.id, stranger.id));
    signIn(stranger);
    const view = (await call(dutyGet, "/api/delivery-staff/duty")).body;
    expect(view).toMatchObject({ enabled: true, linked: false, needsMobile: false });
    expect((await call(dutyPatch, "/api/delivery-staff/duty", { method: "PATCH", body: { action: "off" } })).status).toBe(404);

    await db.update(users).set({ phoneVerifiedAt: null }).where(eq(users.id, staffUser.id));
    signIn(staffUser);
    expect((await call(dutyGet, "/api/delivery-staff/duty")).body.needsMobile).toBe(true);
    expect((await call(dutyPatch, "/api/delivery-staff/duty", { method: "PATCH", body: { action: "off" } })).status).toBe(403);
  });

  it("goes on duty with a location, keeps the start time on heartbeats, and goes off duty", async () => {
    await dutyOn();
    const { staff, staffUser } = await setup();
    signIn(staffUser);

    expect((await call(dutyPatch, "/api/delivery-staff/duty", { method: "PATCH", body: { action: "on" } })).status).toBe(422);

    const on = await call(dutyPatch, "/api/delivery-staff/duty", { method: "PATCH", body: { action: "on", latitude: BANER.lat, longitude: BANER.lng } });
    expect(on.status).toBe(200);
    expect(on.body).toMatchObject({ onDuty: true, linked: true });
    expect(on.body.shops).toHaveLength(1);
    let row = await staffRow(staff.id);
    expect(row).toMatchObject({ isAvailable: true, dutyChangedBy: "STAFF", linkedUserId: staffUser.id, lastLatitude: BANER.lat });
    const since = row.onDutySince!.getTime();

    // Going "on" again or sending a heartbeat keeps when the duty started.
    await db.update(shopDeliveryStaff).set({ lastLocationAt: new Date(Date.now() - 5 * 60_000) }).where(eq(shopDeliveryStaff.id, staff.id));
    const beat = await call(dutyPatch, "/api/delivery-staff/duty", { method: "PATCH", body: { action: "location", latitude: 18.56, longitude: 73.79 } });
    expect(beat.status).toBe(200);
    await call(dutyPatch, "/api/delivery-staff/duty", { method: "PATCH", body: { action: "on", latitude: BANER.lat, longitude: BANER.lng } });
    row = await staffRow(staff.id);
    expect(row.onDutySince!.getTime()).toBe(since);
    expect(Date.now() - row.lastLocationAt!.getTime()).toBeLessThan(60_000);

    const off = await call(dutyPatch, "/api/delivery-staff/duty", { method: "PATCH", body: { action: "off" } });
    expect(off.body.onDuty).toBe(false);
    row = await staffRow(staff.id);
    expect(row).toMatchObject({ isAvailable: false, onDutySince: null, dutyChangedBy: "STAFF" });

    // A heartbeat while off duty changes nothing.
    const before = row.lastLocationAt!.getTime();
    await call(dutyPatch, "/api/delivery-staff/duty", { method: "PATCH", body: { action: "location", latitude: 18.6, longitude: 73.8 } });
    expect((await staffRow(staff.id)).lastLocationAt!.getTime()).toBe(before);
  });

  it("takes stale staff off duty from the every-minute sweep, and allocation counts only fresh staff", async () => {
    await dutyOn();
    const { shop, order, staff, staffUser } = await setup();
    signIn(staffUser);
    await call(dutyPatch, "/api/delivery-staff/duty", { method: "PATCH", body: { action: "on", latitude: BANER.lat, longitude: BANER.lng } });

    const fresh = await allocateOrder(order.id, "MANUAL_ADMIN");
    expect(fresh.channel).toBe("SHOP_RIDER");

    // Location went quiet 20 minutes ago: not counted any more, even before the sweep runs.
    await db.update(shopDeliveryStaff).set({ lastLocationAt: new Date(Date.now() - 20 * 60_000) }).where(eq(shopDeliveryStaff.id, staff.id));
    const stale = await allocateOrder(order.id, "MANUAL_ADMIN");
    expect(stale.candidates.find((c) => c.channel === "SHOP_RIDER")?.serviceable).toBe(false);

    // An owner-marked staff member with no location at all (marked before the rule was on) goes too.
    const [legacy] = await db.insert(shopDeliveryStaff).values({ shopId: shop.id, name: "Old", phoneE164: "+919811100001", isAvailable: true }).returning();

    const result = await timeoutSweep();
    expect(result.shopStaffDuty).toEqual({ enabled: true, offDuty: 2 });
    expect(await staffRow(staff.id)).toMatchObject({ isAvailable: false, dutyChangedBy: "AUTO", onDutySince: null });
    expect((await staffRow(legacy.id)).isAvailable).toBe(false);
    expect((await call(dutyGet, "/api/delivery-staff/duty")).body.autoOff).toBe(true);

    // Idempotent.
    expect(await runStaffDutySweep()).toEqual({ enabled: true, offDuty: 0 });
  });

  it("the owner sees duty status and can take someone off duty, but not put them on", async () => {
    await dutyOn();
    const { shop, staff, staffUser } = await setup();
    await expect(updateShopRiderProfile(shop.id, staff.id, { isAvailable: true })).rejects.toThrow(/own phone/i);

    signIn(staffUser);
    await call(dutyPatch, "/api/delivery-staff/duty", { method: "PATCH", body: { action: "on", latitude: BANER.lat, longitude: BANER.lng } });
    const [view] = await listDeliveryStaff(shop.id);
    expect(view.isAvailable).toBe(true);
    expect(view.onDutySince).not.toBeNull();
    expect(view.lastLocationAt).not.toBeNull();
    expect(view.dutyChangedBy).toBe("STAFF");

    const row = await updateShopRiderProfile(shop.id, staff.id, { isAvailable: false });
    expect(row).toMatchObject({ isAvailable: false, onDutySince: null, dutyChangedBy: "OWNER" });
  });

  it("does not follow a mobile the shop has moved to another person", async () => {
    await dutyOn();
    const { staff, staffUser } = await setup();
    signIn(staffUser);
    await call(dutyPatch, "/api/delivery-staff/duty", { method: "PATCH", body: { action: "on", latitude: BANER.lat, longitude: BANER.lng } });
    // The row is linked to someone else (e.g. the number was re-used by the shop for a new account).
    const other = await createUser();
    await db.update(shopDeliveryStaff).set({ linkedUserId: other.id }).where(eq(shopDeliveryStaff.id, staff.id));
    expect((await call(dutyGet, "/api/delivery-staff/duty")).body.linked).toBe(false);
  });
});
