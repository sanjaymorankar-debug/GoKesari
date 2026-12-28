/**
 * docs/shop-search-area-2026-12 — the shops inside the search page's area
 * filter. Unlike listNearbyShops this does not ask whether a shop delivers to
 * the customer: it is distance only. It returns ids and distances; searchShops
 * and listStorefrontProducts still decide what may be shown.
 */
import { and, eq, isNull, sql } from "drizzle-orm";
import { headers } from "next/headers";

import { haversineDistanceKm, parseCoordinates } from "@/lib/geo/haversine";
import type { CustomerLocation } from "@/lib/location";
import type { SearchArea } from "@/lib/search-area";
import { clientKey, enforceRateLimit } from "@/server/api/rate-limit";
import { db } from "@/server/db";
import { shops } from "@/server/db/schema";
import { findPlace } from "@/server/services/place-lookup";

export interface AreaCentre {
  /** Null when the PIN code could not be placed on the map. */
  point: { latitude: number; longitude: number } | null;
  pincode: string | null;
}

/** The point the distances are measured from: the typed PIN code, else the customer's location; null with neither. */
export async function areaCentre(area: Pick<SearchArea, "pin">, location: CustomerLocation | null): Promise<AreaCentre | null> {
  if (!area.pin && location?.latitude != null && location.longitude != null) {
    return { point: { latitude: location.latitude, longitude: location.longitude }, pincode: location.pincode };
  }
  const pincode = area.pin ?? location?.pincode ?? null;
  if (!pincode) return null;
  return { point: await pincodePoint(pincode), pincode };
}

/** A PIN GoKesari does not know yet may cost a map lookup, so one visitor gets a limited number; over it, exact PIN matches only. */
async function pincodePoint(pincode: string): Promise<AreaCentre["point"]> {
  try {
    enforceRateLimit(clientKey(new Request("http://localhost", { headers: new Headers(await headers()) }), "search-pin"), { limit: 30, windowMs: 60_000 });
    const found = await findPlace(pincode);
    return found ? { latitude: found.latitude, longitude: found.longitude } : null;
  } catch {
    return null;
  }
}

/**
 * Approved shops within `radiusKm` of the centre (null = any distance), with
 * their distance to one decimal. A shop at the centre's own PIN code is
 * included when either side has no point on the map.
 */
export async function shopsInArea(centre: AreaCentre, radiusKm: number | null): Promise<Map<string, number | null>> {
  const rows = await db
    .select({ id: shops.id, latitude: shops.latitude, longitude: shops.longitude, pincode: shops.pincode })
    .from(shops)
    .where(and(eq(shops.status, "APPROVED"), isNull(shops.deletedAt), radiusKm === null ? undefined : inBox(centre, radiusKm)));
  const found = new Map<string, number | null>();
  for (const row of rows) {
    const at = parseCoordinates(row.latitude, row.longitude);
    const km = at && centre.point ? haversineDistanceKm(centre.point, at) : null;
    const inside = radiusKm === null || (km != null ? km <= radiusKm : centre.pincode != null && row.pincode === centre.pincode);
    if (inside) found.set(row.id, km == null ? null : Math.round(km * 10) / 10);
  }
  return found;
}

/** A cheap pre-filter (box around the centre, or the PIN code); the exact distance is checked above. */
function inBox(centre: AreaCentre, radiusKm: number) {
  const samePin = centre.pincode ? sql`${shops.pincode} = ${centre.pincode}` : sql`false`;
  if (!centre.point) return samePin;
  const { latitude, longitude } = centre.point;
  const dLat = radiusKm / 110;
  const dLng = radiusKm / (110 * Math.max(Math.cos((latitude * Math.PI) / 180), 0.01));
  // CASE, not AND: Postgres may evaluate an AND in any order, and text that is not a number must never be cast.
  return sql`(${samePin} or case when ${shops.latitude} ~ '^-?[0-9]+(\\.[0-9]+)?$' and ${shops.longitude} ~ '^-?[0-9]+(\\.[0-9]+)?$'
    then ${shops.latitude}::double precision between ${latitude - dLat} and ${latitude + dLat}
     and ${shops.longitude}::double precision between ${longitude - dLng} and ${longitude + dLng}
    else false end)`;
}
