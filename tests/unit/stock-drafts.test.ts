import { describe, expect, it } from "vitest";

import { rebaseDrafts, type StockDraft } from "@/lib/stock-drafts";

const one = (price: string, stock = "5", mrp = "") => new Map<string, StockDraft>([["a", { price, stock, mrp }]]);

describe("rebaseDrafts (My products after a refresh)", () => {
  it("an untouched box takes the server's new figure, so it is not an unsaved change", () => {
    expect(rebaseDrafts(one("400", "0"), one("400", "0"), one("120", "10"))).toEqual(one("120", "10"));
  });

  it("keeps a typed value and updates the other boxes", () => {
    expect(rebaseDrafts(one("450", "0"), one("400", "0"), one("400", "10"))).toEqual(one("450", "10"));
  });

  it("a saved value equals the server's afterwards", () => {
    expect(rebaseDrafts(one("450"), one("400"), one("450"))).toEqual(one("450"));
  });

  it("a listing sold in packs always follows the server, even with a typed price", () => {
    expect(rebaseDrafts(one("450"), one("400"), one("120"), new Set(["a"]))).toEqual(one("120"));
  });

  it("adds new listings and drops removed ones", () => {
    const after = new Map<string, StockDraft>([["b", { price: "10", stock: "1", mrp: "12" }]]);
    expect(rebaseDrafts(one("400"), one("400"), after)).toEqual(after);
  });
});
