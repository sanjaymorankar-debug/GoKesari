/**
 * Shadowfax forward logistics through the universal connector (docs/shadowfax-2026-12). The partner replies
 * below are the replies Shadowfax's staging server (dale.staging.shadowfax.in) gave on 01-Dec-2026, trimmed.
 */
import { beforeEach, describe, expect, it } from "vitest";

import { parseConnectorConfig } from "@/server/delivery/connector/config";
import { connectorAdapter, connectorParseWebhook, connectorVerifyWebhook, resetConnectorCaches } from "@/server/delivery/connector/engine";
import { presetByKey } from "@/server/delivery/connector/presets";
import type { BookRequest, ProviderContext } from "@/server/delivery/providers/types";

const config = (key: string) => {
  const r = parseConnectorConfig(presetByKey(key)!.config);
  if (!r.ok) throw new Error(r.errors.join("; "));
  return r.config;
};
const sfx = config("shadowfax-staging");

interface Seen {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown> | null;
}
type Reply = { status: number; json: unknown };

const created = {
  message: "Success",
  errors: null,
  data: { id: 4715962, client_order_id: "GK-1001", awb_number: "SF19000592134", status: "new", status_display: "New", destination_hub: "PNQ_GokhaleNagar" },
};

function fakeShadowfax(overrides: Partial<Record<string, (s: Seen) => Reply>> = {}) {
  const seen: Seen[] = [];
  const replies: Record<string, (s: Seen) => Reply> = {
    "/api/v1/clients/rate_calculator/": () => ({ status: 200, json: { message: "Success", zone: "CD", shipping_rate: "59.00", gst: "10.62" } }),
    "/api/v3/clients/orders/": () => ({ status: 200, json: created }),
    "/api/client/generate_label/": () => ({
      status: 200,
      json: { message: "Success", data: { label_url: "https://storage.googleapis.com/sfx-ecom-staging/clients/labels/gokesari.com/SF19000592134_labels.pdf" } },
    }),
    "/api/v4/clients/orders/SF19000592134/track/": () => ({
      status: 200,
      json: { message: "Success", order_details: { awb_number: "SF19000592134", status: "new", status_display: "New", rider_name: null, rider_contact: null }, tracking_details: [] },
    }),
    "/api/v3/clients/orders/cancel/": () => ({ status: 200, json: { responseMsg: "Pickup request is cancelled successfully", responseCode: 200 } }),
    ...overrides,
  };
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const s: Seen = { method: init?.method ?? "GET", url: url.toString(), headers: (init?.headers ?? {}) as Record<string, string>, body: init?.body ? JSON.parse(String(init.body)) : null };
    seen.push(s);
    const handler = replies[url.pathname];
    const r = handler ? handler(s) : { status: 400, json: { message: "Invalid AWB Number" } };
    return new Response(JSON.stringify(r.json), { status: r.status, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  return { seen, fetchFn };
}

const ctx: ProviderContext = { code: "SHADOWFAX_TEST", environment: "SANDBOX", baseUrl: null, credentials: { apiToken: "test-token-123" }, timeoutMs: 5000 };

const req: BookRequest = {
  pickup: { name: "Kesari Store", phone: "+91 98220 12345", address: "12 Baner Road, Pune", pincode: "411045", point: { lat: 18.56, lng: 73.78 }, city: "Pune", state: "Maharashtra", email: null },
  drop: { name: "Asha", phone: "9822054321", address: "5 Baner Road, Pune", pincode: "411045", point: { lat: 18.56, lng: 73.79 }, city: "Pune", state: "Maharashtra", email: null },
  distanceM: 2100,
  shipment: {
    orderNumber: "GK-1001",
    orderValuePaise: 54000,
    weightGrams: 1200,
    codPaise: 54000,
    requiresRefrigeration: false,
    fragile: false,
    itemCount: 2,
    items: [
      { name: "Basmati 1kg", sku: "SKU1", units: 1, pricePaise: 34000, hsn: "1006" },
      { name: "Toor dal", sku: "SKU2", units: 1, pricePaise: 20000, hsn: null },
    ],
  },
  idempotencyKey: "gk:o:SHADOWFAX_TEST:1",
  serviceId: "0",
  serviceName: "Standard",
  attempt: 1,
  shopId: "s1",
  shopCode: "AB12CD34",
};

describe("Shadowfax setups", () => {
  it("both ready-made setups pass the setup checks", () => {
    expect(config("shadowfax").baseUrl).toBe("https://dale.shadowfax.in/api");
    expect(sfx.baseUrl).toBe("https://dale.staging.shadowfax.in/api");
    expect(presetByKey("shadowfax")!.code).not.toBe("SHADOWFAX"); // the built-in placeholder keeps its code
  });
});

describe("Shadowfax through the universal connector", () => {
  beforeEach(() => resetConnectorCaches());
  const adapterWith = (fetchFn: typeof fetch) => connectorAdapter("SHADOWFAX_TEST", 1, sfx, { fetchFn, checkUrl: async () => undefined });

  it("quotes shipping rate + GST with the static token", async () => {
    const { seen, fetchFn } = fakeShadowfax();
    const q = await adapterWith(fetchFn).quote(ctx, req);
    expect(q).toMatchObject({ serviceable: true, feePaise: 6962 });
    expect(seen[0].headers.Authorization).toBe("Token test-token-123");
    expect(seen[0].body).toMatchObject({ origin_pincode: "411045", destination_pincode: "411045", service: "forward", weight: 1.2 });
  });

  it("a rate Shadowfax does not have is 'not serviceable', not an outage", async () => {
    const { fetchFn } = fakeShadowfax({
      "/api/v1/clients/rate_calculator/": () => ({ status: 200, json: { message: "Rate not available for this origin and destination", zone: null, shipping_rate: null, gst: null } }),
    });
    expect(await adapterWith(fetchFn).quote(ctx, req)).toMatchObject({ serviceable: false });
  });

  it("books a COD marketplace order, then fetches the label", async () => {
    const { seen, fetchFn } = fakeShadowfax();
    const b = await adapterWith(fetchFn).book(ctx, req);
    expect(b.externalRef).toBe("SF19000592134");
    expect(b.status).toBe("ASSIGNED");
    expect(b.labelUrl).toMatch(/^https:\/\/storage\.googleapis\.com\//);
    const order = seen[0].body!;
    expect(seen[0].url).toBe("https://dale.staging.shadowfax.in/api/v3/clients/orders/");
    expect(order).toMatchObject({
      order_type: "marketplace",
      customer_details: { name: "Asha", contact: "9822054321", pincode: "411045", city: "Pune" },
      order_details: { client_order_id: "GK-1001", product_value: 540, payment_mode: "cod", cod_amount: 540, order_service: "Regular", actual_weight: 1.2 },
      pickup_details: { pickup_type: "seller", name: "Kesari Store", contact: "9822012345", pincode: "411045" },
      return_details: { return_type: "seller", name: "Kesari Store", contact: "9822012345", pincode: "411045" },
    });
    expect(order.product_details).toEqual([
      { sku_name: "Basmati 1kg", sku_id: "SKU1", price: 340, hsn_code: "1006" },
      { sku_name: "Toor dal", sku_id: "SKU2", price: 200, hsn_code: "" },
    ]);
    expect(seen[1].body).toEqual({ awb_number: "SF19000592134", file_type: "pdf" });
    expect(adapterWith(fetchFn).bookRetrySafe).toBe(true);
  });

  it("prepaid orders send payment_mode prepaid and cod_amount 0", async () => {
    const { seen, fetchFn } = fakeShadowfax();
    await adapterWith(fetchFn).book(ctx, { ...req, shipment: { ...req.shipment, codPaise: 0 } });
    expect(seen[0].body).toMatchObject({ order_details: { payment_mode: "prepaid", cod_amount: 0 } });
  });

  it("a repeated booking (same order id) takes the AWB Shadowfax already gave", async () => {
    const { fetchFn } = fakeShadowfax({
      "/api/v3/clients/orders/": () => ({
        status: 200,
        json: { message: "Failure", errors: "Order for COID : GK-1001 is already created with AWB : SF19000592134", COID: "GK-1001", AWB: "SF19000592134" },
      }),
    });
    const b = await adapterWith(fetchFn).book(ctx, req);
    expect(b.externalRef).toBe("SF19000592134");
  });

  it("an unserved PIN code (HTTP 200 'Failure') is a refusal, so the next option is tried", async () => {
    const { seen, fetchFn } = fakeShadowfax({
      "/api/v3/clients/orders/": () => ({ status: 200, json: { message: "Failure", errors: "Invalid Pickup Pincode. Pickup pincode 411001 is not serviceable" } }),
    });
    await expect(adapterWith(fetchFn).book(ctx, req)).rejects.toMatchObject({ code: "REJECTED", message: expect.stringContaining("Pickup pincode 411001 is not serviceable") });
    expect(seen).toHaveLength(1); // no label call
  });

  it("tracks by AWB and maps Shadowfax status ids", async () => {
    const { fetchFn } = fakeShadowfax();
    expect((await adapterWith(fetchFn).track(ctx, "SF19000592134")).status).toBe("ASSIGNED");
    const ofd = fakeShadowfax({
      "/api/v4/clients/orders/SF19000592134/track/": () => ({
        status: 200,
        json: { message: "Success", order_details: { status: "ofd", rider_name: "Ravi", rider_contact: "98XXXXXX10" } },
      }),
    });
    expect(await adapterWith(ofd.fetchFn).track(ctx, "SF19000592134")).toMatchObject({ status: "IN_TRANSIT", riderName: "Ravi" });
  });

  it("cancels by AWB; an already-cancelled order is still cancelled", async () => {
    const { seen, fetchFn } = fakeShadowfax();
    expect(await adapterWith(fetchFn).cancel(ctx, "SF19000592134", "Shop cancelled")).toEqual({ cancelled: true });
    expect(seen[0].body).toEqual({ request_id: "SF19000592134", cancel_remarks: "Shop cancelled" });
    const again = fakeShadowfax({ "/api/v3/clients/orders/cancel/": () => ({ status: 200, json: { responseMsg: "Pickup request is already cancelled", responseCode: 200 } }) });
    expect(await adapterWith(again.fetchFn).cancel(ctx, "SF19000592134", "again")).toEqual({ cancelled: true });
  });
});

describe("Shadowfax callbacks", () => {
  const secret = "whsec-test-1";
  const body = (status_id: string, extra: Record<string, unknown> = {}) =>
    JSON.stringify({ awb_number: "SF19000592134", client_order_id: "GK-1001", status: "x", status_id, remarks: "r", current_location: "PNQ_GokhaleNagar", ...extra });

  it("accept only the secret token (sent in the URL, carried as x-gk-webhook-token)", () => {
    const raw = body("picked");
    expect(connectorVerifyWebhook(sfx, raw, new Headers({ "x-gk-webhook-token": secret }), secret)).toBe(true);
    expect(connectorVerifyWebhook(sfx, raw, new Headers({ "x-gk-webhook-token": "wrong" }), secret)).toBe(false);
    expect(connectorVerifyWebhook(sfx, raw, new Headers(), secret)).toBe(false);
    expect(connectorVerifyWebhook(sfx, raw, new Headers({ "x-gk-webhook-token": secret }), null)).toBe(false);
  });

  it("map the whole journey: pickup → hubs → out for delivery → delivered", () => {
    const journey: [string, string][] = [
      ["new", "ASSIGNED"],
      ["assigned_for_seller_pickup", "ASSIGNED"],
      ["ofp", "AT_PICKUP"],
      ["picked", "PICKED_UP"],
      ["recd_at_rev_hub", "IN_TRANSIT"],
      ["recd_at_fwd_hub", "IN_TRANSIT"],
      ["assigned_for_delivery", "IN_TRANSIT"],
      ["ofd", "IN_TRANSIT"],
      ["delivered", "DELIVERED"],
    ];
    for (const [sid, want] of journey) {
      const { events, unknownStatuses } = connectorParseWebhook(sfx, body(sid));
      expect(unknownStatuses).toEqual([]);
      expect(events[0]).toMatchObject({ externalRef: "SF19000592134", status: want });
    }
  });

  it("map failed attempts, returns, cancel and loss", () => {
    const cases: [string, string][] = [
      ["nc", "IN_TRANSIT"],
      ["cid", "IN_TRANSIT"],
      ["reopen_ndr", "IN_TRANSIT"],
      ["rts", "RETURNING"],
      ["rts_d", "RETURNED"],
      ["cancelled", "CANCELLED"],
      ["cancelled_by_seller", "CANCELLED"],
      ["qc_failed", "FAILED"],
      ["lost", "FAILED"],
    ];
    for (const [sid, want] of cases) expect(connectorParseWebhook(sfx, body(sid)).events[0].status).toBe(want);
  });

  it("report an unknown status instead of guessing", () => {
    const r = connectorParseWebhook(sfx, body("teleported"));
    expect(r.events).toEqual([]);
    expect(r.unknownStatuses).toEqual(["teleported"]);
  });

  it("keep the rider and the reason", () => {
    const e = connectorParseWebhook(sfx, body("ofd", { rider_name: "Ravi", rider_contact: "98XXXXXX10", remarks: "Out for delivery" })).events[0];
    expect(e).toMatchObject({ riderName: "Ravi", riderPhone: "98XXXXXX10", reason: "Out for delivery" });
  });
});

/* ------------------------------------------------- return pickups (reverse) */

describe("Shadowfax return pickups through the universal connector", () => {
  beforeEach(() => resetConnectorCaches());
  const rev = (overrides: Partial<Record<string, (s: Seen) => Reply>> = {}) =>
    fakeShadowfax({
      "/api/v1/clients/pickup/orders/": () => ({
        status: 200,
        json: { message: "Success", data: { client_order_id: "RT-ABC123", awb_number: "R10757424713", status: "new", pickup_type: "regular" }, errors: null },
      }),
      "/api/v4/clients/requests/R10757424713": () => ({ status: 200, json: { client_request_id: "R10757424713", status: "Out For Pickup", pickup_request_state_histories: [] } }),
      "/api/v2/clients/requests/mark_cancel": () => ({ status: 200, json: { responseMsg: "Request has been marked as cancelled", responseCode: 200 } }),
      ...overrides,
    });
  const adapterWith = (fetchFn: typeof fetch) => connectorAdapter("SHADOWFAX_TEST", 1, sfx, { fetchFn, checkUrl: async () => undefined });
  // pickup = the customer, drop = the shop; reference = the return number.
  const ret: BookRequest = {
    ...req,
    pickup: req.drop,
    drop: req.pickup,
    shipment: { ...req.shipment, orderNumber: "RT-ABC123", codPaise: 0, items: req.shipment.items!.map((i) => ({ ...i, reason: "DAMAGED" })) },
  };

  it("has a reverse section", () => {
    expect(adapterWith(rev().fetchFn).reverse).toBeTruthy();
  });

  it("quotes the return rate (service reverse) with GST", async () => {
    const { seen, fetchFn } = rev({
      "/api/v1/clients/rate_calculator/": () => ({ status: 200, json: { message: "Success", zone: "CD", shipping_rate: "79.00", gst: "14.22" } }),
    });
    expect(await adapterWith(fetchFn).reverse!.quote(ctx, ret)).toMatchObject({ serviceable: true, feePaise: 9322 });
    expect(seen[0].body).toMatchObject({ service: "reverse", origin_pincode: "411045", destination_pincode: "411045" });
  });

  it("places a return-to-seller pickup without door QC", async () => {
    const { seen, fetchFn } = rev();
    const b = await adapterWith(fetchFn).reverse!.book(ctx, ret);
    expect(b.externalRef).toBe("R10757424713");
    expect(seen[0].url).toBe("https://dale.staging.shadowfax.in/api/v1/clients/pickup/orders/");
    expect(seen[0].body).toMatchObject({
      customer_details: { name: "Asha", contact: "9822054321", address: "5 Baner Road, Pune", pincode: "411045", city: "Pune" },
      return_details: { return_type: "seller", name: "Kesari Store", contact: "9822012345", address: "12 Baner Road, Pune", pincode: "411045" },
      order_details: { client_order_id: "RT-ABC123", price: 540, total_amount: 540, actual_weight: 1.2 },
    });
    expect((seen[0].body!.sku_details as unknown[])[0]).toEqual({ sku_name: "Basmati 1kg", sku_id: "SKU1", price: 340, hsn_code: "1006", return_reason: "DAMAGED", qc_required: false });
    expect(seen).toHaveLength(1);
  });

  it("tracks by display name and cancels by AWB", async () => {
    const { seen, fetchFn } = rev();
    const a = adapterWith(fetchFn);
    expect((await a.reverse!.track(ctx, "R10757424713")).status).toBe("AT_PICKUP");
    expect(await a.reverse!.cancel(ctx, "R10757424713", "Shop cancelled")).toEqual({ cancelled: true });
    expect(seen[1]).toMatchObject({ url: "https://dale.staging.shadowfax.in/api/v2/clients/requests/mark_cancel", body: { request_id: "R10757424713", cancel_remarks: "Shop cancelled" } });
  });

  it("a cancel Shadowfax refuses (400 'being processed') is not cancelled", async () => {
    const { fetchFn } = rev({
      "/api/v2/clients/requests/mark_cancel": () => ({ status: 400, json: { responseMsg: "Order is being processed. Please try cancelling after sometime", responseCode: 400 } }),
    });
    expect(await adapterWith(fetchFn).reverse!.cancel(ctx, "R10757424713", "x")).toEqual({ cancelled: false });
  });

  it("reads return callbacks with the reverse table: delivered to the shop is DELIVERED, not RETURNED", () => {
    const a = adapterWith(rev().fetchFn);
    const ev = (status_id: string) => a.reverse!.parseWebhook(JSON.stringify({ awb_number: "R10757424713", status_id, remarks: "r" }))[0]?.status;
    expect([ev("new"), ev("ofp"), ev("picked"), ev("recd_at_rev_hub"), ev("rts_in_process"), ev("rts_d")]).toEqual(["ASSIGNED", "AT_PICKUP", "PICKED_UP", "IN_TRANSIT", "IN_TRANSIT", "DELIVERED"]);
    expect([ev("nc"), ev("cancelled_by_customer"), ev("qc_failed"), ev("lost")]).toEqual(["ASSIGNED", "CANCELLED", "FAILED", "FAILED"]);
    // The forward table still reads rts_d as a returned delivery.
    expect(a.parseWebhook(JSON.stringify({ awb_number: "SF1", status_id: "rts_d" }))[0].status).toBe("RETURNED");
  });
});
