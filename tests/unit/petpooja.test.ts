/**
 * Petpooja POS connector (docs/petpooja-2026-12): the menu in Petpooja's v2.1.0 shape → GoKesari items,
 * the GST split of a Save Order line, how a Petpooja status moves a GoKesari order, the outbox plan per
 * order event, and the reply / error mapping. No Petpooja call is made.
 */
import { describe, expect, it } from "vitest";

import {
  indexMenu,
  menuRestaurantIds,
  menuToCanonicalItems,
  petpoojaPost,
  petpoojaUrl,
  PETPOOJA_SANDBOX_URLS,
  priceInclGstPaise,
  withoutKeys,
} from "@/server/integrations/adapters/petpooja";
import { IntegrationError } from "@/server/integrations/errors";
import { ADAPTERS } from "@/server/integrations/registry";
import { backoffMinutes, petpoojaPlanFor } from "@/server/petpooja/outbox";
import { istParts, splitLineTax } from "@/server/petpooja/save-order";
import { parseIstTime, pathTo, stepForPosStatus, tokenMatches } from "@/server/petpooja/webhooks";
import { SAMPLE_MENU } from "../fixtures/petpooja-menu";

describe("Petpooja menu → GoKesari items", () => {
  it("is registered as an API adapter that takes orders, not invoices", () => {
    expect(ADAPTERS.PETPOOJA.transport).toBe("API");
    expect(ADAPTERS.PETPOOJA.pushSupported).toBe(false);
  });

  it("indexes items and each variation under Save Order's item id", () => {
    const menu = indexMenu(SAMPLE_MENU);
    expect([...menu.keys()].sort()).toEqual(["118807411", "118829149", "7765097", "7765862", "9000001", "9000002"]);
    const v = menu.get("7765862")!;
    expect(v).toMatchObject({ itemId: "7765809", name: "Garlic Bread (3Pieces)", variationId: "89058", variationName: "3Pieces", price: 140, available: true });
    expect(v.taxes.map((t) => t.id)).toEqual(["11213", "20375"]);
    expect(menu.get("7765097")!.available).toBe(false); // variation inactive
    expect(menu.get("9000002")!.available).toBe(false); // item inactive
  });

  it("prices include GST; markup above the price becomes the MRP; dine-in-only lines are left out", () => {
    const items = menuToCanonicalItems(SAMPLE_MENU);
    const by = new Map(items.map((i) => [i.externalId, i]));
    expect(by.has("9000001")).toBe(false);
    // 100 + 5% (tax exclusive)
    expect(by.get("118829149")).toMatchObject({ name: "Veg Loaded Pizza", pricePaise: 10500, mrpPaise: null, gstRateBp: 500, stock: null });
    // 160 + 5%, markup 200 + 5%
    expect(by.get("7765097")).toMatchObject({ pricePaise: 16800, mrpPaise: 21000 });
    // tax inclusive: the price as it is; 18% on delivery (tax_ordertype 1)
    expect(by.get("118807411")).toMatchObject({ pricePaise: 31500, mrpPaise: 35000, gstRateBp: 1800 });
    expect(priceInclGstPaise(indexMenu(SAMPLE_MENU).get("7765862")!)).toBe(14700);
  });

  it("finds the restaurant ids a pushed menu names", () => {
    expect(menuRestaurantIds(SAMPLE_MENU)).toEqual(["xxxxx", "ps82kz7f"]);
  });
});

describe("Save Order lines", () => {
  const entry = indexMenu(SAMPLE_MENU).get("118829149")!;

  it("splits the GST included in a line over the item's Petpooja taxes", () => {
    // ₹210 incl. 5%: tax = 10.00
    const taxes = splitLineTax(21000, 500, null, entry);
    expect(taxes).toEqual([
      { id: "11213", name: "CGST", percent: 2.5, amountPaise: 500 },
      { id: "20375", name: "SGST", percent: 2.5, amountPaise: 500 },
    ]);
  });

  it("uses the checkout's own tax snapshot, and CGST / SGST halves when the menu rate differs", () => {
    expect(splitLineTax(11800, 1800, 1800, entry)).toEqual([
      { id: "", name: "CGST", percent: 9, amountPaise: 900 },
      { id: "", name: "SGST", percent: 9, amountPaise: 900 },
    ]);
    expect(splitLineTax(10000, 0, 0, null)).toEqual([]);
  });

  it("writes dates in IST", () => {
    expect(istParts(new Date("2026-12-10T18:45:07Z"))).toEqual({ date: "2026-12-11", time: "00:15:07" });
    expect(parseIstTime("2026-12-11 00:15")?.toISOString()).toBe("2026-12-10T18:45:00.000Z");
    expect(parseIstTime("soon")).toBeNull();
  });
});

describe("Petpooja status → GoKesari order", () => {
  const gk = { selfDelivery: false, orderType: "H" };
  const own = { selfDelivery: true, orderType: "H" };

  it("maps every callback status", () => {
    expect(stepForPosStatus("1", gk)).toEqual({ kind: "advance", target: "ACCEPTED" });
    expect(stepForPosStatus("3", gk)).toEqual({ kind: "advance", target: "ACCEPTED" });
    expect(stepForPosStatus("5", gk)).toEqual({ kind: "advance", target: "READY" });
    expect(stepForPosStatus("4", gk)).toEqual({ kind: "advance", target: "READY" });
    expect(stepForPosStatus("4", own)).toEqual({ kind: "advance", target: "OUT_FOR_DELIVERY" });
    expect(stepForPosStatus("10", gk).kind).toBe("none");
    expect(stepForPosStatus("10", own)).toEqual({ kind: "advance", target: "DELIVERED" });
    expect(stepForPosStatus("-1", gk)).toEqual({ kind: "cancel" });
    expect(stepForPosStatus("7", gk).kind).toBe("none");
  });

  it("walks the legal steps only, never backwards", () => {
    expect(pathTo("CONFIRMED", "READY")).toEqual(["ACCEPTED", "PREPARING", "READY"]);
    expect(pathTo("ACCEPTED", "ACCEPTED")).toEqual([]);
    expect(pathTo("READY", "ACCEPTED")).toEqual([]);
    expect(pathTo("ASSIGNED", "READY")).toEqual([]); // a rider holds it: the rider flow moves it
  });
});

describe("GoKesari events → Petpooja calls", () => {
  it("plans one call per event with a stable dedupe key", () => {
    expect(petpoojaPlanFor("order.placed", {}, "o1", "e1")).toEqual({ kind: "SAVE_ORDER", detail: {}, dedupe: "pp:save:o1" });
    expect(petpoojaPlanFor("order.cancelled", { reason: "Customer changed mind" }, "o1", "e2")).toEqual({
      kind: "CANCEL_ORDER",
      detail: { reason: "Customer changed mind" },
      dedupe: "pp:cancel:o1",
    });
    expect(petpoojaPlanFor("order.picked_up", {}, "o1", "e3")?.detail).toEqual({ status: "pickedup" });
    expect(petpoojaPlanFor("order.ready", {}, "o1", "e4")).toBeNull();
  });

  it("backs off 1, 2, 4 … 60 minutes", () => {
    expect([1, 2, 3, 7, 12].map(backoffMinutes)).toEqual([1, 2, 4, 60, 60]);
  });
});

describe("Petpooja replies", () => {
  const reply = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

  it("accepts success 1 and rider code 200", async () => {
    await expect(petpoojaPost(reply(200, { success: "1", orderID: "26" }), "https://x", {})).resolves.toMatchObject({ orderID: "26" });
    await expect(petpoojaPost(reply(200, { code: "200", success: "success" }), "https://x", {})).resolves.toBeTruthy();
  });

  it("maps refusals and outages", async () => {
    const refused = petpoojaPost(reply(400, { success: "0", message: "There were some error in order details.", errorCode: "SO_105", validation_errors: { orderID: ["Please provide order id."] } }), "https://x", {});
    await expect(refused).rejects.toMatchObject({ code: "REJECTED", retryable: false });
    await expect(petpoojaPost(reply(503, {}), "https://x", {})).rejects.toMatchObject({ code: "UNREACHABLE", retryable: true });
    await expect(petpoojaPost(reply(200, { success: "0", message: "Invalid access token" }), "https://x", {})).rejects.toBeInstanceOf(IntegrationError);
  });

  it("uses the DEV addresses for sandbox and never logs keys", () => {
    expect(petpoojaUrl("saveOrder", "sandbox")).toBe(PETPOOJA_SANDBOX_URLS.saveOrder);
    expect(withoutKeys({ app_key: "a", app_secret: "b", access_token: "c", restID: "r" })).toEqual({ restID: "r" });
  });

  it("checks the webhook token in constant time", () => {
    expect(tokenMatches("s3cret", "s3cret")).toBe(true);
    expect(tokenMatches("s3cret", "other")).toBe(false);
    expect(tokenMatches(null, "s3cret")).toBe(false);
  });
});
