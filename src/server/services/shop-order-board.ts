/**
 * Shop order board (docs/shop-order-board-2026-12, flag shop_order_board_enabled): the extra read-only
 * facts each order card shows. The customer is shown as on the packing slip (first name and area only —
 * never the phone or full address); a courier's rider only as the partner reports them (masked phone).
 */
import { inArray } from "drizzle-orm";

import { db } from "@/server/db";
import { users } from "@/server/db/schema";
import { partnerTrackingFor, type PartnerTrackingView } from "@/server/delivery/tracking";

/** userId → the customer's first name ("Customer" when none is on file). */
export async function customerFirstNames(userIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const ids = [...new Set(userIds)];
  if (ids.length === 0) return out;
  const rows = await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, ids));
  for (const r of rows) out.set(r.id, (r.name ?? "").trim().split(/\s+/)[0] || "Customer");
  return out;
}

/** The customer's area for the card: area and city from the order's address snapshot. */
export function customerAreaOf(snapshot: { area?: string | null; city?: string | null } | null | undefined): string | null {
  const parts = [snapshot?.area, snapshot?.city].map((p) => (p ?? "").trim()).filter(Boolean);
  return parts.length > 0 ? parts.join(", ") : null;
}

/** orderId → the latest delivery-partner (courier) booking as the customer's tracking shows it. */
export async function courierViewsForOrders(orderIds: string[]): Promise<Map<string, PartnerTrackingView>> {
  const out = new Map<string, PartnerTrackingView>();
  const views = await Promise.all(orderIds.map(async (id) => [id, await partnerTrackingFor(id)] as const));
  for (const [id, view] of views) if (view) out.set(id, view);
  return out;
}
