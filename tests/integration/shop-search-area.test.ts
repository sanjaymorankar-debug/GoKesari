/** docs/shop-search-area-2026-12 — which shops are inside the search page's area filter. */
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-forwarded-for": "203.0.113.9" }), cookies: async () => ({ get: () => undefined }) }));

import { db } from "@/server/db";
import { shops } from "@/server/db/schema";
import { clearPlaceCache } from "@/server/services/place-lookup";
import { areaCentre, shopsInArea } from "@/server/services/shop-search-area";
import { createShop, createUser, resetDatabase } from "../helpers/fixtures";

const KHARADI = { latitude: 18.55, longitude: 73.94 };
const centre = { point: KHARADI, pincode: "411014" };

beforeEach(async () => {
  await resetDatabase();
  clearPlaceCache();
});

/** 0.01 degrees of latitude is about 1.11 km. */
async function shopAt(ownerId: string, name: string, set: Partial<typeof shops.$inferInsert>) {
  const shop = await createShop(ownerId, { name });
  await db.update(shops).set({ pincode: "400001", latitude: null, longitude: null, ...set }).where(eq(shops.id, shop.id));
  return shop.id;
}
const north = (deg: number) => ({ latitude: String(KHARADI.latitude + deg), longitude: String(KHARADI.longitude) });

describe("shops in the search area", () => {
  it("keeps shops within the distance, those at the PIN code without a map point, and no others", async () => {
    const owner = await createUser({ role: "SHOP_OWNER" });
    const near = await shopAt(owner.id, "Near", north(0.03)); // 3.3 km
    const mid = await shopAt(owner.id, "Mid", north(0.08)); // 8.9 km
    const far = await shopAt(owner.id, "Far", north(0.2)); // 22 km
    const pinOnly = await shopAt(owner.id, "PIN only", { pincode: "411014" });
    const nowhere = await shopAt(owner.id, "Nowhere", { latitude: "1.2.3", longitude: "x" });
    const pending = await shopAt(owner.id, "Pending", { ...north(0.01), status: "PENDING_APPROVAL" });

    expect(new Set((await shopsInArea(centre, 5)).keys())).toEqual(new Set([near, pinOnly]));
    const ten = await shopsInArea(centre, 10);
    expect(new Set(ten.keys())).toEqual(new Set([near, mid, pinOnly]));
    expect(ten.get(near)).toBeCloseTo(3.3, 1);
    expect(ten.get(pinOnly)).toBeNull();
    expect((await shopsInArea(centre, 25)).has(far)).toBe(true);
    const any = await shopsInArea(centre, null);
    expect(new Set(any.keys())).toEqual(new Set([near, mid, far, pinOnly, nowhere]));
    expect(any.has(pending)).toBe(false);
  });

  it("a typed PIN code beats the customer's location; with neither there is no area", async () => {
    const owner = await createUser({ role: "SHOP_OWNER" });
    const pune = await shopAt(owner.id, "Pune", { ...north(0), pincode: "411014" });
    const mumbai = await shopAt(owner.id, "Mumbai", { latitude: "19.07", longitude: "72.87", pincode: "400051" });
    const here = { label: "Kharadi", ...KHARADI, pincode: null, source: "DEVICE" as const, addressId: null, societyId: null };

    const own = await areaCentre({ pin: null }, here);
    expect([...(await shopsInArea(own!, 10)).keys()]).toEqual([pune]);
    const typed = await areaCentre({ pin: "400051" }, here);
    expect(typed?.point?.latitude).toBeCloseTo(19.07, 3);
    expect([...(await shopsInArea(typed!, 10)).keys()]).toEqual([mumbai]);
    expect(await areaCentre({ pin: null }, null)).toBeNull();
  });
});
