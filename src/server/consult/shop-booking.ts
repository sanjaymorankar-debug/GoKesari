/**
 * docs/service-booking-2026-12 (flag service_booking_enabled): appointment booking for service and consultant
 * shops, on top of the consultant booking engine (docs/consult-booking-2026-11, rule consultBooking).
 *
 * Read-only helpers for the shop page and Seller Central. They never throw for a missing profile: a shop that has
 * not set up appointments simply reads as NONE.
 */
import { and, asc, eq } from "drizzle-orm";

import { categoryGroupOf } from "@/lib/shop-types";
import { consultEnabled } from "@/server/consult/access";
import { db } from "@/server/db";
import { consultProfiles, consultServices, type ConsultService } from "@/server/db/schema";
import { isFeatureEnabled } from "@/server/services/feature-flags";

/** Shop types that take appointments rather than cart orders: services and consultancy. */
export function isBookingShopType(shopType: string): boolean {
  return categoryGroupOf(shopType) !== "SHOPPING";
}

/** True when the flag and the booking rule are both on and the shop type takes appointments. */
export async function serviceBookingOn(shopType: string): Promise<boolean> {
  if (!isBookingShopType(shopType)) return false;
  const [flag, rule] = await Promise.all([
    isFeatureEnabled("service_booking_enabled").catch(() => false),
    consultEnabled().catch(() => false),
  ]);
  return flag && rule;
}

export type ShopBookingServiceView = Pick<
  ConsultService,
  "id" | "name" | "description" | "durationMinutes" | "feeType" | "feePaise" | "depositPaise" | "modes"
>;

export interface ShopBookingSummary {
  /** LIVE: customers can book now. DRAFT: set up started, not published yet. NONE: never set up. */
  state: "LIVE" | "DRAFT" | "NONE";
  services: ShopBookingServiceView[];
}

/**
 * The shop's booking page and its active services. `shopApproved` is the shop's own status check (the consult
 * engine also needs the shop APPROVED before a booking page is bookable).
 */
export async function shopBookingSummary(shopId: string, shopApproved: boolean): Promise<ShopBookingSummary> {
  const [profile] = await db
    .select({ id: consultProfiles.id, status: consultProfiles.status, verification: consultProfiles.verification })
    .from(consultProfiles)
    .where(eq(consultProfiles.shopId, shopId));
  if (!profile) return { state: "NONE", services: [] };
  const live = profile.status === "LIVE" && profile.verification !== "REJECTED" && shopApproved;
  if (!live) return { state: "DRAFT", services: [] };
  const services = await db
    .select({
      id: consultServices.id,
      name: consultServices.name,
      description: consultServices.description,
      durationMinutes: consultServices.durationMinutes,
      feeType: consultServices.feeType,
      feePaise: consultServices.feePaise,
      depositPaise: consultServices.depositPaise,
      modes: consultServices.modes,
    })
    .from(consultServices)
    .where(and(eq(consultServices.profileId, profile.id), eq(consultServices.status, "ACTIVE")))
    .orderBy(asc(consultServices.sortOrder), asc(consultServices.createdAt));
  return { state: services.length > 0 ? "LIVE" : "DRAFT", services };
}
