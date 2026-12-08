/**
 * Owner 08-Dec-2026: a shop can be open 24 hours but deliver only at set times
 * (e.g. 9 AM–9 PM). Delivery hours have the same shape as opening hours; none
 * set means the shop delivers whenever it is open.
 */
import { describe, expect, it } from "vitest";

import {
  deliveryHoursLabel,
  deliveryHoursSummary,
  isDeliveryOpenNow,
  isShopOpenNow,
  nextDeliveryAt,
} from "@/lib/shop-hours";

/** A Date at the given IST wall-clock time. 2026-12-08 is a Tuesday (day 2). */
const ist = (isoLocal: string) => new Date(new Date(`${isoLocal}Z`).getTime() - 330 * 60_000);
const days = (open: string, close: string) => [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, open, close }));

const shop = { openingHours: days("00:00", "23:59"), deliveryHours: days("09:00", "21:00") };

describe("delivery hours", () => {
  it("no delivery hours: delivers whenever open, no label", () => {
    const plain = { openingHours: days("00:00", "23:59"), deliveryHours: [] };
    expect(isDeliveryOpenNow(plain, ist("2026-12-08T03:00:00"))).toBe(true);
    expect(nextDeliveryAt(plain, ist("2026-12-08T03:00:00"))).toBeNull();
    expect(deliveryHoursSummary(plain)).toBeNull();
    expect(deliveryHoursLabel(plain)).toBeNull();
    expect(isDeliveryOpenNow({}, ist("2026-12-08T03:00:00"))).toBe(true);
  });

  it("open 24 hours, delivery 9 AM–9 PM", () => {
    expect(isShopOpenNow(shop, ist("2026-12-08T03:00:00"))).toBe(true);
    expect(isDeliveryOpenNow(shop, ist("2026-12-08T08:59:00"))).toBe(false);
    expect(isDeliveryOpenNow(shop, ist("2026-12-08T09:00:00"))).toBe(true);
    expect(isDeliveryOpenNow(shop, ist("2026-12-08T21:00:00"))).toBe(true);
    expect(isDeliveryOpenNow(shop, ist("2026-12-08T21:01:00"))).toBe(false);
    expect(deliveryHoursSummary(shop)).toBe("9 AM–9 PM");
    expect(deliveryHoursLabel(shop, ist("2026-12-08T10:00:00"))).toBe("Delivery till 9 PM");
  });

  it("outside delivery hours points to the next start", () => {
    expect(nextDeliveryAt(shop, ist("2026-12-08T03:00:00"))?.toISOString()).toBe(ist("2026-12-08T09:00:00").toISOString());
    expect(nextDeliveryAt(shop, ist("2026-12-08T22:00:00"))?.toISOString()).toBe(ist("2026-12-09T09:00:00").toISOString());
    expect(nextDeliveryAt(shop, ist("2026-12-08T10:00:00"))).toBeNull();
    expect(deliveryHoursLabel(shop, ist("2026-12-08T22:00:00"))).toBe("Pickup only now · delivery from Wed 9:00 AM");
  });

  it("different times per day summarise today's", () => {
    const mixed = { deliveryHours: [...days("09:00", "21:00").slice(0, 6), { day: 6, open: "10:00", close: "14:00" }] };
    expect(deliveryHoursSummary(mixed, ist("2026-12-12T10:00:00"))).toBe("Today 10 AM–2 PM");
    const sundayOff = { deliveryHours: [...days("09:00", "21:00").slice(1), { day: 0, open: "09:00", close: "21:00", closed: true }] };
    expect(deliveryHoursSummary(sundayOff, ist("2026-12-13T10:00:00"))).toBe("No delivery today");
    expect(isDeliveryOpenNow(sundayOff, ist("2026-12-13T10:00:00"))).toBe(false);
  });
});
