/**
 * Areas with a page of their own (docs/seo-2026-12), e.g. /shops-in/kharadi-pune.
 *
 * Add one only where GoKesari really has shops: search engines treat a set of
 * near-empty pages that differ only in the place name as spam.
 */
import type { Text } from "@/lib/board/i18n";
import { haversineDistanceKm, parseCoordinates } from "@/lib/geo/haversine";

export interface Place {
  slug: string;
  name: Text;
  city: Text;
  pincode: string;
  latitude: number;
  longitude: number;
  /** Shops this close to the centre are in the area itself. */
  coreKm: number;
  /** Shops up to here are listed as nearby (the same 10 km as "All shops"). */
  nearKm: number;
}

export const PLACES: readonly Place[] = [
  {
    slug: "kharadi-pune",
    name: { en: "Kharadi", hi: "खराडी", mr: "खराडी" },
    city: { en: "Pune", hi: "पुणे", mr: "पुणे" },
    pincode: "411014",
    latitude: 18.5575,
    longitude: 73.947,
    coreKm: 2.2,
    nearKm: 10,
  },
];

export const placePath = (place: Place) => `/shops-in/${place.slug}`;
export const findPlace = (slug: string) => PLACES.find((p) => p.slug === slug);

/** Kilometres from the area's centre, or null for a shop without a map location. */
export function distanceFromPlace(place: Place, shop: { latitude: string | null; longitude: string | null }): number | null {
  const at = parseCoordinates(shop.latitude, shop.longitude);
  return at ? Math.round(haversineDistanceKm(place, at) * 10) / 10 : null;
}

/** The area page a shop is listed on, for the link from the shop's own page. */
export function placeForShop(shop: { latitude: string | null; longitude: string | null }): Place | null {
  return PLACES.find((p) => (distanceFromPlace(p, shop) ?? Infinity) <= p.nearKm) ?? null;
}
