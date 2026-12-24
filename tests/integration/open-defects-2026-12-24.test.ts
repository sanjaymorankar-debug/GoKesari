/**
 * Open QA defects fixed on 24-Dec-2026 (one release), against real PostgreSQL:
 *   D-183  write routes refuse a caller without access (403) before reading the body (was 422)
 *   D-161  catalogue pages (voice price, photo listing) work on the shop chosen in Seller Central
 *   D-141  Admin → Orders lists a page at a time
 *   D-185  a rider offer is never made for an order cancelled meanwhile
 */
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { UserRole } from "@/server/db/schema";

const state = vi.hoisted(() => ({
  session: null as null | {
    user: { id: string; email: string; name: string | null; image: null; role: UserRole; status: "ACTIVE" };
  },
}));

vi.mock("@/server/auth", () => ({
  auth: async () => state.session,
  handlers: {},
  signIn: async () => {},
  signOut: async () => {},
}));

import { PUT as regionalAdminsRoute } from "@/app/api/admin/dealers/regional-admins/route";
import { POST as deleteListingsRoute } from "@/app/api/shops/[id]/product-setup/listings/delete/route";
import { PATCH as originRoute } from "@/app/api/shops/[id]/product-setup/listings/origin/route";
import { POST as restoreListingsRoute } from "@/app/api/shops/[id]/product-setup/listings/restore/route";
import { resetRateLimits } from "@/server/api/rate-limit";
import { db } from "@/server/db";
import { orders, shops } from "@/server/db/schema";
import { assignNearestPartner } from "@/server/services/delivery-assignment";
import { listOrdersForMonitoring } from "@/server/services/orders";
import { resolveCatalogueShop } from "@/server/services/shop-staff";
import { call } from "../helpers/http";
import { createOrder, createShop, createUser, resetDatabase } from "../helpers/fixtures";

function signInAs(user: { id: string; email: string; name: string | null; role: UserRole }) {
  state.session = { user: { id: user.id, email: user.email, name: user.name, image: null, role: user.role, status: "ACTIVE" } };
}

beforeEach(async () => {
  await resetDatabase();
  resetRateLimits();
  state.session = null;
});

describe("QA D-183: the access check comes before the body", () => {
  it("another shop's owner gets 403 (not 422) from delete / restore / origin, even with an empty body", async () => {
    const owner = await createUser({ role: "SHOP_OWNER" });
    const shop = await createShop(owner.id, { status: "APPROVED" });
    const other = await createUser({ role: "SHOP_OWNER" });
    await createShop(other.id, { name: "Other Dairy", status: "APPROVED" });
    signInAs(other);
    const params = { id: shop.id };
    expect((await call(deleteListingsRoute, `/api/shops/${shop.id}/product-setup/listings/delete`, { method: "POST", body: {}, params })).status).toBe(403);
    expect((await call(restoreListingsRoute, `/api/shops/${shop.id}/product-setup/listings/restore`, { method: "POST", body: {}, params })).status).toBe(403);
    expect((await call(originRoute, `/api/shops/${shop.id}/product-setup/listings/origin`, { method: "PATCH", body: {}, params })).status).toBe(403);
    // The owner himself still gets the validation answer for a bad body.
    signInAs(owner);
    expect((await call(deleteListingsRoute, `/api/shops/${shop.id}/product-setup/listings/delete`, { method: "POST", body: {}, params })).status).toBe(422);
  });

  it("a customer or shop owner gets 403 (not 422) from PUT regional-admins; an admin reaches the validation", async () => {
    for (const role of ["CUSTOMER", "SHOP_OWNER", "OPERATOR"] as const) {
      signInAs(await createUser({ role }));
      expect((await call(regionalAdminsRoute, "/api/admin/dealers/regional-admins", { method: "PUT", body: {} })).status).toBe(403);
    }
    signInAs(await createUser({ role: "ADMIN" }));
    expect((await call(regionalAdminsRoute, "/api/admin/dealers/regional-admins", { method: "PUT", body: {} })).status).toBe(422);
  });
});

describe("QA D-161: the catalogue pages follow the shop chosen in Seller Central", () => {
  it("the remembered shop (gk_shop) wins over the newest; a shop of someone else is ignored", async () => {
    const owner = await createUser({ role: "SHOP_OWNER" });
    const older = await createShop(owner.id, { name: "E2E Four Features Bakery", status: "APPROVED" });
    const newer = await createShop(owner.id, { name: "QA Welcome pune", status: "APPROVED" });
    await db.update(shops).set({ createdAt: new Date(Date.now() - 86_400_000) }).where(eq(shops.id, older.id));
    const actor = { id: owner.id, role: "SHOP_OWNER" as const };
    expect(await resolveCatalogueShop(actor, null, null)).toMatchObject({ shopId: newer.id });
    expect(await resolveCatalogueShop(actor, null, older.id)).toMatchObject({ shopId: older.id, shopName: "E2E Four Features Bakery", via: "OWNER" });
    // The link's ?shopId still comes first.
    expect(await resolveCatalogueShop(actor, newer.id, older.id)).toMatchObject({ shopId: newer.id });
    const stranger = await createUser({ role: "SHOP_OWNER" });
    const foreign = await createShop(stranger.id, { name: "Not yours", status: "APPROVED" });
    expect(await resolveCatalogueShop(actor, null, foreign.id)).toMatchObject({ shopId: newer.id });
  });
});

describe("QA D-141: Admin → Orders a page at a time", () => {
  it("offset and limit page through the newest first, without overlap", async () => {
    const owner = await createUser({ role: "SHOP_OWNER" });
    const shop = await createShop(owner.id, { status: "APPROVED" });
    const buyer = await createUser();
    const ids: string[] = [];
    for (let i = 0; i < 7; i++) {
      const o = await createOrder(buyer.id, shop.id, { status: "CONFIRMED" });
      await db.update(orders).set({ createdAt: new Date(Date.now() - i * 60_000) }).where(eq(orders.id, o.id));
      ids.push(o.id);
    }
    const first = await listOrdersForMonitoring({ limit: 3 });
    const second = await listOrdersForMonitoring({ offset: 3, limit: 3 });
    const third = await listOrdersForMonitoring({ offset: 6, limit: 3 });
    expect(first.map((o) => o.id)).toEqual(ids.slice(0, 3));
    expect(second.map((o) => o.id)).toEqual(ids.slice(3, 6));
    expect(third.map((o) => o.id)).toEqual(ids.slice(6));
    expect((await listOrdersForMonitoring({})).length).toBe(7);
  });
});

describe("QA D-185: no rider offer for a cancelled order", () => {
  it("assignNearestPartner refuses an order that is no longer READY", async () => {
    const owner = await createUser({ role: "SHOP_OWNER" });
    const shop = await createShop(owner.id, { status: "APPROVED", latitude: 18.52, longitude: 73.85 });
    const buyer = await createUser();
    const order = await createOrder(buyer.id, shop.id, { status: "CANCELLED" });
    await expect(assignNearestPartner(order.id, { id: owner.id, role: "SHOP_OWNER" } as never)).rejects.toThrow(/Only an order marked READY/);
  });
});
