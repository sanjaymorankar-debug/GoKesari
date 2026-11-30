/**
 * eVitalRx adapter (docs/shop-software-integration-2026-11/EVITAL.md): the replies documented on
 * docs.evitalrx.in → GoKesari items, the private purchase cost from the stock summary, and errors.
 * The network is a fake fetch: no eVitalRx call is made.
 */
import { describe, expect, it } from "vitest";

import { evitalAdapter, summariseStock, toCanonicalItems } from "@/server/integrations/adapters/evital";
import { IntegrationError } from "@/server/integrations/errors";
import { ADAPTERS } from "@/server/integrations/registry";
import type { AdapterContext } from "@/server/integrations/types";

type Reply = { status?: number; body: unknown };

function ctx(replies: Record<string, Reply>, credentials: Record<string, unknown> = { apiKey: "test-key-123456" }) {
  const calls: { url: string; body: URLSearchParams }[] = [];
  const fetchFn = (async (url: string, init: RequestInit) => {
    const body = new URLSearchParams(String(init.body));
    calls.push({ url, body });
    const path = Object.keys(replies).find((p) => url.endsWith(p));
    const reply = path ? replies[path] : { status: 404, body: "not found" };
    return new Response(typeof reply.body === "string" ? reply.body : JSON.stringify(reply.body), { status: reply.status ?? 200 });
  }) as unknown as typeof fetch;
  const c = {
    integration: {} as AdapterContext["integration"],
    config: { environment: "staging" },
    credentials,
    saveCredentials: async () => {},
    fetch: fetchFn,
    state: {},
    checkpoint: async () => {},
  } satisfies AdapterContext;
  return { c, calls };
}

const ok = (data: unknown): Reply => ({ body: { status_code: "1", status_message: "Success", data } });

const inventory = [
  { medicine_id: "101", medicine_name: "Dolo 650 Tablet", packing_size: "15 Tablets", mrp: "33.60", quantity: "40" },
  { medicine_id: 102, medicine_name: "Crocin Advance", packing_size: "", mrp: 30, quantity: 0 },
  { medicine_id: "103", medicine_name: "Volini Gel 30g", mrp: "150", quantity: "5" },
];

describe("eVitalRx replies → GoKesari items", () => {
  it("takes stock, MRP and the selling price at or below MRP; a price above MRP is dropped", () => {
    const items = toCanonicalItems(
      inventory,
      new Map([
        ["101", { medicine_id: "101", price: "30.24" }],
        ["103", { medicine_id: "103", price: "160" }],
      ]),
      new Map(),
    );
    expect(items[0]).toMatchObject({ externalId: "101", name: "Dolo 650 Tablet 15 Tablets", stock: 40, mrpPaise: 3_360, pricePaise: 3_024, costPaise: null });
    expect(items[1]).toMatchObject({ externalId: "102", name: "Crocin Advance", stock: 0, mrpPaise: 3_000, pricePaise: null });
    expect(items[2].pricePaise).toBeNull();
  });

  it("purchase cost = stock-weighted landing price (else PTR), with GST and HSN, from the stock summary", () => {
    const s = summariseStock([
      { medicine_id: "101", batch_stock: "10", landing_price: "20", price_to_retailer: "22", gst_percentage: "12", hsn_code: "3004" },
      { medicine_id: "101", batch_stock: "30", landing_price: "24", price_to_retailer: "25", gst_percentage: "12", hsn_code: "3004" },
      { medicine_id: "103", batch_stock: "0", price_to_retailer: "110.50", gst_percentage: "18", hsn_code: "30049099" },
    ]);
    expect(s.get("101")).toEqual({ costPaise: 2_300, gstRateBp: 1_200, hsn: "3004" });
    expect(s.get("103")).toEqual({ costPaise: 11_050, gstRateBp: 1_800, hsn: "30049099" });
  });
});

describe("eVitalRx calls", () => {
  it("pulls inventory, selling prices (in chunks) and, with the reports key, the cost", async () => {
    const { c, calls } = ctx(
      {
        "doctor/medicines/get_inventory_items": ok(inventory),
        "doctor/medicines/view": ok([{ medicine_id: "101", price: "31" }]),
        "master/reports/stock_summary": ok({ results: [{ medicine_id: "101", batch_stock: "40", price_to_retailer: "21", gst_percentage: "12", hsn_code: "3004" }] }),
      },
      { apiKey: "test-key-123456", reportsApiKey: "reports-key-123456" },
    );
    const items = await evitalAdapter.pullItems(c);
    expect(items).toHaveLength(3);
    expect(items[0]).toMatchObject({ pricePaise: 3_100, costPaise: 2_100, gstRateBp: 1_200, hsn: "3004" });
    expect(calls[0].url).toBe("https://ews-staging-api-product.portal-evital.com/v1/doctor/medicines/get_inventory_items");
    expect(calls[0].body.get("apikey")).toBe("test-key-123456");
    expect(JSON.parse(calls[1].body.get("medicine_ids")!)).toEqual(["101", "102", "103"]);
    expect(calls[2].body.get("apikey")).toBe("reports-key-123456");
  });

  it("without the reports key no cost is read (and no reports call is made)", async () => {
    const { c, calls } = ctx({ "doctor/medicines/get_inventory_items": ok(inventory), "doctor/medicines/view": ok([]) });
    const items = await evitalAdapter.pullItems(c);
    expect(items.every((i) => i.costPaise == null)).toBe(true);
    expect(calls.some((x) => x.url.includes("stock_summary"))).toBe(false);
  });

  it("a refused key is AUTH_FAILED; a status_code 0 is REJECTED", async () => {
    const bad = ctx({ "doctor/medicines/get_inventory_items": { body: { status_code: "0", status_message: "Invalid apikey" } } });
    await expect(evitalAdapter.testConnection(bad.c)).rejects.toMatchObject({ code: "AUTH_FAILED" });
    const odd = ctx({ "doctor/medicines/get_inventory_items": { body: { status_code: "0", status_message: "Something else" } } });
    await expect(evitalAdapter.testConnection(odd.c)).rejects.toBeInstanceOf(IntegrationError);
    await expect(evitalAdapter.testConnection(odd.c)).rejects.toMatchObject({ code: "REJECTED" });
  });

  it("is item sync only, polled every 30 minutes", () => {
    expect(ADAPTERS.EVITAL).toBe(evitalAdapter);
    expect(evitalAdapter.pushSupported).toBe(false);
    expect(evitalAdapter.pollMinutes).toBe(30);
  });
});
