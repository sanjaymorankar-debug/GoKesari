/**
 * GST on the customer's delivery fee, passed on to the shop (owner 17-Dec-2026; docs/delivery-groups-2026-12,
 * "GST on delivery"). This file only says which rate applies BEFORE delivery (the cart's price for a small order, the
 * amounts the shop sees while choosing). What is booked at delivery is the amount tax/money-flow.ts recorded.
 *
 * null (nothing is passed on) unless the setting deliveryFees.recoverDeliveryGst, billing v2 and delivery_9_5 are on
 * for the shop and the dated rate GST_S95_LOCAL_DELIVERY is enabled — the same conditions under which GoKesari owes it.
 */
import { eq } from "drizzle-orm";

import { db, type DbClient } from "@/server/db";
import { shops } from "@/server/db/schema";
import { isFeatureEnabledForShop } from "@/server/services/feature-flags";
import { getRule } from "@/server/services/settings";
import { istDay, statutoryResolver } from "@/server/statutory/rates";

export async function recoveredDeliveryGstRateBp(shopId: string, client: DbClient = db, at: Date = new Date()): Promise<number | null> {
  if (!(await getRule("deliveryFees")).recoverDeliveryGst) return null;
  const [shop] = await client.select({ pincode: shops.pincode }).from(shops).where(eq(shops.id, shopId));
  if (!shop || !(await isFeatureEnabledForShop("billing_v2", shop)) || !(await isFeatureEnabledForShop("delivery_9_5", shop))) return null;
  const rate = await statutoryResolver(client)("GST_S95_LOCAL_DELIVERY", istDay(at));
  return rate?.enabled && rate.rateBp != null && rate.rateBp > 0 ? rate.rateBp : null;
}
