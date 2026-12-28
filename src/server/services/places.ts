/** The shops of an area page (docs/seo-2026-12): the ones customers can find in "All shops", nearest first. */
import { and, eq, isNotNull, isNull } from "drizzle-orm";

import { distanceFromPlace, type Place } from "@/lib/places";
import { db } from "@/server/db";
import { shops } from "@/server/db/schema";
import { searchShops, type PublicShop } from "@/server/services/shops";

export type PlaceShop = PublicShop & { distanceKm: number };

export async function listPlaceShops(place: Place): Promise<{ core: PlaceShop[]; near: PlaceShop[] }> {
  const located = await db
    .select({ id: shops.id, latitude: shops.latitude, longitude: shops.longitude })
    .from(shops)
    .where(and(eq(shops.status, "APPROVED"), isNull(shops.deletedAt), isNotNull(shops.latitude), isNotNull(shops.longitude)));
  const distances = new Map(
    located
      .map((s) => [s.id, distanceFromPlace(place, s)] as const)
      .filter((d): d is readonly [string, number] => d[1] !== null && d[1] <= place.nearKm)
      .sort((a, b) => a[1] - b[1])
      .slice(0, 100),
  );
  // searchShops leaves out what customers may not see: expired registrations, shops with nothing to buy yet.
  const found = (await searchShops({ ids: [...distances.keys()], limit: 100 }))
    .map((s) => ({ ...s, distanceKm: distances.get(s.id)! }))
    .sort((a, b) => a.distanceKm - b.distanceKm || a.name.localeCompare(b.name));
  return { core: found.filter((s) => s.distanceKm <= place.coreKm), near: found.filter((s) => s.distanceKm > place.coreKm) };
}
