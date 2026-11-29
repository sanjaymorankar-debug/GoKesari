import { describe, expect, it } from "vitest";

import { iconPx } from "@/components/board/icons";

describe("icon size scale (docs/ux-audit-2026-11 Part D)", () => {
  it("snaps every size to the allowed set", () => {
    expect([14, 16, 18, 20, 22, 24, 28, 30, 36].map(iconPx)).toEqual([16, 16, 20, 20, 24, 24, 32, 32, 32]);
  });
  it("reads the tokens", () => {
    expect(["xs", "sm", "md", "lg"].map((t) => iconPx(t as "xs"))).toEqual([16, 20, 24, 32]);
    expect(iconPx(undefined)).toBe(20);
  });
});
