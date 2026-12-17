/**
 * What delivering to this point would cost, asked BEFORE the order exists (docs/delivery-groups-2026-12,
 * "Order-value slabs"): small orders pay it in full, so the customer must see it in the cart.
 *
 * Same source as the booking: in partner-first mode the live quote of the partner that would be booked (lowest
 * priority number, then cheapest); otherwise — or when no partner answers — GoKesari's rider pay for the distance.
 * null when the trip cannot be priced (no map point). Calls partners over the network: never inside a transaction.
 * The partner gets the two places only, not the customer's name or number.
 */
import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";

import { db } from "@/server/db";
import { shops, type orders } from "@/server/db/schema";

export interface DropPoint {
  latitude: number | null;
  longitude: number | null;
  pincode: string | null;
  city?: string | null;
}

/** Same place = same key (about 10 m), so one quote serves every look at the cart. */
export function dropKey(drop: DropPoint): string {
  return drop.latitude != null && drop.longitude != null ? `${drop.latitude.toFixed(4)},${drop.longitude.toFixed(4)}` : `pin:${drop.pincode ?? ""}`;
}

/** The weight told to the partner: the basket is small (it is under the small-order limit). */
const SMALL_ORDER_WEIGHT_GRAMS = 1000;

export async function estimateDeliveryCost(shopId: string, drop: DropPoint, subtotalPaise: number): Promise<number | null> {
  const { haversineMeters, parsePoint, ROAD_FACTOR } = await import("@/server/delivery/geo");
  const [shop] = await db.select().from(shops).where(eq(shops.id, shopId));
  const from = shop ? parsePoint(shop.latitude, shop.longitude) : null;
  const to = parsePoint(drop.latitude?.toString() ?? null, drop.longitude?.toString() ?? null);
  if (!shop || !from || !to) return null;
  const distanceM = Math.round(haversineMeters(from, to) * ROAD_FACTOR);

  const { gatherPartnerQuotes, partnerFirstMode, priorityKey } = await import("@/server/delivery/allocation");
  if (await partnerFirstMode()) {
    const { zoneForPoint } = await import("@/server/delivery/zones");
    // Not an order yet: only what a quote needs. The random ids match no customer and no items.
    const draft = {
      id: randomUUID(),
      userId: randomUUID(),
      addressId: null,
      orderNumber: "QUOTE",
      totalPaise: subtotalPaise,
      paymentMethod: "ONLINE",
      deliveryAddressSnapshot: { label: "Quote", line1: "", line2: null, area: null, landmark: null, city: drop.city ?? shop.city, pincode: drop.pincode ?? "", latitude: String(to.lat), longitude: String(to.lng) },
    } as unknown as typeof orders.$inferSelect;
    const req = { weightGrams: SMALL_ORDER_WEIGHT_GRAMS, refrigeration: false, fragile: false, perishable: false, maxDeliveryMinutes: null, itemCount: 1 };
    const quotes = await gatherPartnerQuotes(draft, shop, from, to, distanceM, req, await zoneForPoint(from)).catch((error: unknown) => {
      console.warn("[delivery-fees] partner quote failed:", error instanceof Error ? error.message : error);
      return null;
    });
    const best = (quotes?.candidates ?? [])
      .filter((c) => c.serviceable && c.feePaise != null && c.feePaise > 0)
      .sort((a, b) => priorityKey(a.priority) - priorityKey(b.priority) || a.feePaise! - b.feePaise!)[0];
    if (best) return Math.round(best.feePaise!);
  }
  const { ownRiderCostPaise } = await import("@/server/delivery/options");
  const own = await ownRiderCostPaise(shop, Math.round(distanceM / 100) / 10, subtotalPaise, null).catch(() => null);
  return own != null && own > 0 ? Math.round(own) : null;
}
