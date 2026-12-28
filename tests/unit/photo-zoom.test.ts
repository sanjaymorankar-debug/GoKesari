import { describe, expect, it } from "vitest";

import { clampPan, MAX_ZOOM, zoomAt } from "@/lib/photo-zoom";

const box = { width: 400, height: 800 };
const start = { scale: 1, x: 0, y: 0 };

describe("photo zoom", () => {
  it("keeps the point under the finger in place", () => {
    const v = zoomAt(start, 2, 100, -50, box);
    // The photo point that was at (100, -50) is drawn at x + p·scale.
    expect([v.x + 100 * 2, v.y - 50 * 2]).toEqual([100, -50]);
  });
  it("stays between the whole photo and the largest zoom, and centres again at 1", () => {
    expect(zoomAt(start, 99, 0, 0, box).scale).toBe(MAX_ZOOM);
    expect(zoomAt({ scale: 3, x: 200, y: 90 }, 0.4, 10, 10, box)).toEqual(start);
  });
  it("cannot be dragged off the screen", () => {
    expect(clampPan({ scale: 2, x: 9999, y: -9999 }, box)).toEqual({ scale: 2, x: 200, y: -400 });
  });
});
