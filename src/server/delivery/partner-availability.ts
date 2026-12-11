/**
 * Can an outside delivery partner carry a "deliver now" order from this shop?
 *
 * Checkout used to count only GoKesari's own riders when deciding whether a
 * 30/60-minute delivery is possible. With no rider online it quietly saved the
 * order as SCHEDULED, and scheduled orders never go to partners, so Shiprocket
 * Quick (which uses its own riders) was never asked (DB-20261211-P1YBO2,
 * 11-Dec-2026). This answers the same question allocation asks before it
 * requests partner quotes: an enabled, integrated hyperlocal partner for this
 * site, and an open delivery zone around the shop.
 */
import { eq } from "drizzle-orm";

import { deployedSiteKind } from "@/lib/env";
import { db } from "@/server/db";
import { deliveryProviders, type DeliveryProvider, type DeliveryZone } from "@/server/db/hdms-schema";
import { isFeatureEnabled } from "@/server/services/feature-flags";

import type { GeoPoint } from "./providers/types";
import { zoneForPoint, zoneIsOpen } from "./zones";

/** Minutes assumed for a partner rider to reach the shop and deliver, on top of the shop's preparation time. */
export const PARTNER_ASSUMED_TRAVEL_MINUTES = 30;

type ProviderLike = Pick<DeliveryProvider, "code" | "kind" | "enabled" | "environment" | "capabilities">;

/** Pure: the hyperlocal partners that could be asked for an order from a shop in `zone`. */
export function usableHyperlocalPartners(
  providers: ProviderLike[],
  zone: Pick<DeliveryZone, "status" | "suspendedUntil"> | null,
  siteKind: "production" | "test" | "local",
  now = new Date(),
): ProviderLike[] {
  if (!zone || !zoneIsOpen(zone, now)) return [];
  const isProduction = siteKind === "production";
  return providers.filter(
    (p) =>
      p.enabled &&
      p.kind !== "COURIER" &&
      p.capabilities?.integrated !== false &&
      !(isProduction && (p.capabilities?.sandboxOnly || p.environment === "SANDBOX")) &&
      !(!isProduction && p.environment === "PRODUCTION"),
  );
}

/** True when at least one enabled hyperlocal partner serves the shop's open delivery zone. Never throws. */
export async function hyperlocalPartnerServesShop(shopPoint: GeoPoint): Promise<boolean> {
  try {
    // Allocation books partners only with delivery management on; promise nothing otherwise.
    if (!(await isFeatureEnabled("hdms_enabled", { districtCode: null }))) return false;
    const [zone, providers] = await Promise.all([
      zoneForPoint(shopPoint),
      db.select().from(deliveryProviders).where(eq(deliveryProviders.enabled, true)),
    ]);
    return usableHyperlocalPartners(providers, zone, deployedSiteKind()).length > 0;
  } catch (error) {
    console.error("[delivery] partner availability check failed", error);
    return false;
  }
}
