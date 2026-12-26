/** docs/shop-search-area-2026-12 — the area filter's URL parameters. */
import { describe, expect, it } from "vitest";

import { parseSearchArea, searchAreaQuery, widerSearchRadius } from "@/lib/search-area";

describe("search area", () => {
  it("opens on 10 km, also for a distance that is not offered", () => {
    expect(parseSearchArea({})).toEqual({ radiusKm: 10, pin: null, pinInvalid: false });
    expect(parseSearchArea({ km: "7" }).radiusKm).toBe(10);
    expect(parseSearchArea({ km: "-5" }).radiusKm).toBe(10);
    expect(parseSearchArea({ km: "25" }).radiusKm).toBe(25);
    expect(parseSearchArea({ km: "any" }).radiusKm).toBeNull();
  });
  it("takes a PIN code with a space, refuses anything else", () => {
    expect(parseSearchArea({ pin: "411 014" })).toMatchObject({ pin: "411014", pinInvalid: false });
    expect(parseSearchArea({ pin: "011014" })).toMatchObject({ pin: null, pinInvalid: true });
    expect(parseSearchArea({ pin: "Kharadi" })).toMatchObject({ pin: null, pinInvalid: true });
    expect(parseSearchArea({ pin: "" }).pinInvalid).toBe(false);
  });
  it("round-trips through the URL", () => {
    for (const area of [{ radiusKm: 10, pin: null }, { radiusKm: 5, pin: "411014" }, { radiusKm: null, pin: "411014" }]) {
      const p = new URLSearchParams(searchAreaQuery(area));
      expect(parseSearchArea({ km: p.get("km") ?? undefined, pin: p.get("pin") ?? undefined })).toMatchObject(area);
    }
  });
  it("widens step by step, then to any distance", () => {
    expect([5, 10, 25, 50].map(widerSearchRadius)).toEqual([10, 25, 50, null]);
  });
});
