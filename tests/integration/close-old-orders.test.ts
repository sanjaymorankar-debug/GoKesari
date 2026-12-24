/**
 * docs/close-old-orders-2026-12 (flag close_old_orders_enabled): the customer or the shop closes an order over a
 * day old — COMPLETE with no money step, REJECT through the normal cancel (a paid order is refunded).
 */
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { UserRole } from "@/server/db/schema";

const state = vi.hoisted(() => ({
  session: null as null | { user: { id: string; email: string; name: string | null; image: null; role: UserRole; status: "ACTIVE" } },
}));
vi.mock("@/server/auth", () => ({ auth: async () => state.session, handlers: {}, signIn: async () => {}, signOut: async () => {} }));

import { POST as closeRoute } from "@/app/api/orders/[id]/close-old/route";
import { db } from "@/server/db";
import { featureFlags, orderFinancials, orders } from "@/server/db/schema";
import { clearFeatureFlagCache } from "@/server/services/feature-flags";
import { isClosableOldOrder } from "@/server/services/old-orders";
import { call } from "../helpers/http";
import { createUser, resetDatabase } from "../helpers/fixtures";
import { DELIVERY_FEE, GOODS, START, balanceOf, clearBatchCRules, paidOrderAt } from "../helpers/batch-c";

const PAID = GOODS + DELIVERY_FEE;
const signInAs = (u: { id: string; email: string; name: string | null; role: UserRole }) => {
  state.session = { user: { id: u.id, email: u.email, name: u.name, image: null, role: u.role, status: "ACTIVE" } };
};
const TWO_DAYS_AGO = () => new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);

async function setFlag(enabled: boolean) {
  await db
    .insert(featureFlags)
    .values({ key: "close_old_orders_enabled", enabled })
    .onConflictDoUpdate({ target: featureFlags.key, set: { enabled } });
  clearFeatureFlagCache();
}

async function oldPaidOrder(status: Parameters<typeof paidOrderAt>[0] = "READY") {
  const s = await paidOrderAt(status);
  await db.update(orders).set({ createdAt: TWO_DAYS_AGO() }).where(eq(orders.id, s.order.id));
  return s;
}

const close = (orderId: string, body: unknown) => call(closeRoute, `/api/orders/${orderId}/close-old`, { method: "POST", body, params: { id: orderId } });

beforeEach(async () => {
  state.session = null;
  await resetDatabase();
  await clearBatchCRules();
  await setFlag(true);
});
afterEach(async () => {
  await setFlag(false);
});

describe("close old orders", () => {
  it("TC-OLD-001 pure check: open and over a day old only", () => {
    const old = TWO_DAYS_AGO();
    expect(isClosableOldOrder({ status: "READY", createdAt: old })).toBe(true);
    expect(isClosableOldOrder({ status: "READY", createdAt: new Date() })).toBe(false);
    expect(isClosableOldOrder({ status: "DELIVERED", createdAt: old })).toBe(false);
    expect(isClosableOldOrder({ status: "CANCELLED", createdAt: old })).toBe(false);
  });

  it("TC-OLD-002 flag off: refused", async () => {
    const s = await oldPaidOrder();
    await setFlag(false);
    signInAs(s.customer);
    const res = await close(s.order.id, { outcome: "COMPLETE" });
    expect(res.status).toBe(403);
  });

  it("TC-OLD-003 an order under a day old cannot be closed", async () => {
    const s = await paidOrderAt("READY");
    signInAs(s.customer);
    const res = await close(s.order.id, { outcome: "COMPLETE" });
    expect(res.status).toBe(422);
    expect((await db.query.orders.findFirst({ where: eq(orders.id, s.order.id) }))!.status).toBe("READY");
  });

  it("TC-OLD-004 customer marks completed: delivered, no money step at all", async () => {
    const s = await oldPaidOrder();
    signInAs(s.customer);
    const res = await close(s.order.id, { outcome: "COMPLETE" });
    expect(res.status).toBe(200);
    const row = (await db.query.orders.findFirst({ where: eq(orders.id, s.order.id) }))!;
    expect(row.status).toBe("DELIVERED");
    expect(row.closedAsOldOutcome).toBe("COMPLETE");
    expect(row.closedAsOldBy).toBe(s.customer.id);
    // No finance snapshot (so no shop payout / commission) and no refund.
    expect(await db.select().from(orderFinancials).where(eq(orderFinancials.orderId, s.order.id))).toHaveLength(0);
    expect(await balanceOf(s.customer.id)).toBe(START - PAID);
  });

  it("TC-OLD-005 shop rejects a paid order: cancelled and refunded in full", async () => {
    const s = await oldPaidOrder("PREPARING");
    signInAs(s.owner);
    const res = await close(s.order.id, { outcome: "REJECT", reason: "Item never came in" });
    expect(res.status).toBe(200);
    const row = (await db.query.orders.findFirst({ where: eq(orders.id, s.order.id) }))!;
    expect(row.status === "CANCELLED" || row.status === "REFUNDED").toBe(true);
    expect(row.closedAsOldOutcome).toBe("REJECT");
    expect(await balanceOf(s.customer.id)).toBe(START);
  });

  it("TC-OLD-006 first one is final: after the customer completes it, the shop cannot reject", async () => {
    const s = await oldPaidOrder();
    signInAs(s.customer);
    expect((await close(s.order.id, { outcome: "COMPLETE" })).status).toBe(200);
    signInAs(s.owner);
    const res = await close(s.order.id, { outcome: "REJECT" });
    expect(res.status).toBe(409);
    expect((await db.query.orders.findFirst({ where: eq(orders.id, s.order.id) }))!.status).toBe("DELIVERED");
  });

  it("TC-OLD-007 someone else's order is refused", async () => {
    const s = await oldPaidOrder();
    const stranger = await createUser({ role: "CUSTOMER" });
    signInAs({ id: stranger.id, email: stranger.email, name: stranger.name, role: "CUSTOMER" });
    const res = await close(s.order.id, { outcome: "REJECT" });
    expect(res.status).toBe(403);
    expect((await db.query.orders.findFirst({ where: eq(orders.id, s.order.id) }))!.status).toBe("READY");
  });
});
