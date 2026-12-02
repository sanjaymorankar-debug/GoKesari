/**
 * Shop order board (docs/shop-order-board-2026-12, flag shop_order_board_enabled): the extra read-only
 * facts each order card shows. The customer is shown as on the packing slip (first name and area, never the
 * full address); the customer's phone only for an open order, so the shop can call them (owner, 02-Dec-2026).
 * A courier's rider only as the partner reports them (masked phone).
 */
import { inArray } from "drizzle-orm";

import { db } from "@/server/db";
import { users } from "@/server/db/schema";
import { dialableIndianPhone } from "@/lib/board/order-board";
import { partnerTrackingFor, type PartnerTrackingView } from "@/server/delivery/tracking";

export interface CustomerContact {
  /** First name ("Customer" when none is on file). */
  firstName: string;
  /** +91… for a tel: link, or null when the account has no phone. */
  phone: string | null;
}

/** userId → the customer's first name and phone. */
export async function customerContacts(userIds: string[]): Promise<Map<string, CustomerContact>> {
  const out = new Map<string, CustomerContact>();
  const ids = [...new Set(userIds)];
  if (ids.length === 0) return out;
  const rows = await db
    .select({ id: users.id, name: users.name, phoneE164: users.phoneE164, phone: users.phone })
    .from(users)
    .where(inArray(users.id, ids));
  for (const r of rows) {
    out.set(r.id, {
      firstName: (r.name ?? "").trim().split(/\s+/)[0] || "Customer",
      phone: dialableIndianPhone(r.phoneE164) ?? dialableIndianPhone(r.phone),
    });
  }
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
