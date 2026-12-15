/**
 * Shiprocket Quick (Hyperlocal) through the universal connector (docs/shiprocket-hyperlocal-2026-12/README.md).
 * Replies follow the examples in Shiprocket's "Hyperlocal External API Technical Document" (read 09-Dec-2026).
 * Shiprocket has no sandbox, so these are the documented shapes, not captured traffic.
 */
import { beforeEach, describe, expect, it } from "vitest";

import { parseConnectorConfig } from "@/server/delivery/connector/config";
import { connectorAdapter, connectorParseWebhook, connectorVerifyWebhook, resetConnectorCaches } from "@/server/delivery/connector/engine";
import { presetByKey } from "@/server/delivery/connector/presets";
import { coverageRejection } from "@/server/delivery/allocation";
import type { BookRequest, ProviderContext } from "@/server/delivery/providers/types";

const preset = presetByKey("shiprocket-quick")!;
const parsed = parseConnectorConfig(preset.config);
if (!parsed.ok) throw new Error(parsed.errors.join("; "));
const quick = parsed.config;

interface Seen {
  method: string;
  url: URL;
  headers: Record<string, string>;
  body: Record<string, unknown> | null;
}
type Reply = { status: number; json: unknown };

function fakeShiprocket(overrides: Partial<Record<string, (s: Seen) => Reply>> = {}) {
  const seen: Seen[] = [];
  const replies: Record<string, (s: Seen) => Reply> = {
    "/v1/external/auth/login": () => ({ status: 200, json: { company_id: 25149, email: "api@gokesari.com", id: 1, token: "sr-token-1" } }),
    "/v1/external/courier/serviceability": () => ({ status: 200, json: { status: true, data: [{ courier_name: "Shiprocket Quick", rates: 45.3, distance: 3.5 }] } }),
    "/v1/external/settings/company/addpickup": () => ({ status: 200, json: { success: true, pickup_id: 1856901, address: { pickup_code: "GK-AB12CD34" } } }),
    "/v1/external/orders/create/adhoc": () => ({ status: 200, json: { order_id: 16161616, shipment_id: 15151515, status: "NEW", status_code: 1 } }),
    "/v1/external/courier/assign/awb": () => ({ status: 200, json: { success: true, message: "We are processing your request" } }),
    "/v1/external/courier/track/shipment/15151515": () => ({
      status: 200,
      json: { tracking_data: { track_status: 1, shipment_track: [{ current_status: "RIDER ASSIGNED" }], track_url: "https://shiprocket.co/tracking/1724150150", etd: "" } },
    }),
    "/v1/external/orders/cancel": () => ({ status: 200, json: { status_code: 200, message: "Order cancelled successfully." } }),
    ...overrides,
  };
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const s: Seen = { method: init?.method ?? "GET", url, headers: (init?.headers ?? {}) as Record<string, string>, body: init?.body ? JSON.parse(String(init.body)) : null };
    seen.push(s);
    const handler = replies[url.pathname];
    const r = handler ? handler(s) : { status: 404, json: { message: "Not found" } };
    return new Response(JSON.stringify(r.json), { status: r.status, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  return { seen, fetchFn, calls: (path: string) => seen.filter((s) => s.url.pathname === path) };
}

const ctx: ProviderContext = { code: "SHIPROCKET_QUICK", environment: "PRODUCTION", baseUrl: null, credentials: { email: "api@gokesari.com", password: "pw" }, timeoutMs: 5000 };

const req: BookRequest = {
  pickup: { name: "Kesari Store", phone: "+91 98220 12345", address: "12 Baner Road, Pune", pincode: "411045", point: { lat: 18.56, lng: 73.78 }, city: "Pune", state: "Maharashtra", email: null },
  drop: { name: "Asha", phone: "9822054321", address: "5 Aundh Road, Pune", pincode: "411007", point: { lat: 18.558, lng: 73.807 }, city: "", state: "", email: null },
  distanceM: 4300,
  shipment: {
    parcelCategory: "Groceries",
    orderNumber: "GK-2001",
    orderValuePaise: 54000,
    weightGrams: 1200,
    codPaise: 0,
    requiresRefrigeration: false,
    fragile: false,
    itemCount: 2,
    items: [
      { name: "Basmati 1kg", sku: "SKU1", units: 1, pricePaise: 34000, hsn: "1006" },
      { name: "Toor dal", sku: "SKU2", units: 2, pricePaise: 20000, hsn: null },
    ],
  },
  idempotencyKey: "gk:o:SHIPROCKET_QUICK:1",
  serviceId: "0",
  serviceName: "Shiprocket Quick",
  attempt: 1,
  shopId: "s1",
  shopCode: "AB12CD34",
};

describe("Shiprocket Quick setup", () => {
  it("passes the setup checks: hyperlocal, Shiprocket's API host, API-user login", () => {
    expect(preset.kind).toBe("HYPERLOCAL");
    expect(preset.code).toBe("SHIPROCKET_QUICK");
    expect(quick.baseUrl).toBe("https://apiv2.shiprocket.in");
    expect(quick.credentialFields.map((f) => f.key)).toEqual(["email", "password"]);
    expect(quick.auth.type).toBe("LOGIN");
  });

  it("cash on delivery only up to ₹2,000; prepaid of any value", () => {
    const at = new Date("2026-12-09T06:00:00Z");
    const c = preset.coverage;
    expect(coverageRejection(c, { dropPincode: "411007", cod: true, orderValuePaise: 200_000, at })).toBeNull();
    expect(coverageRejection(c, { dropPincode: "411007", cod: true, orderValuePaise: 200_100, at })).toMatch(/Cash on delivery above/);
    expect(coverageRejection(c, { dropPincode: "411007", cod: false, orderValuePaise: 900_000, at })).toBeNull();
  });
});

describe("Shiprocket Quick through the universal connector", () => {
  beforeEach(() => resetConnectorCaches());
  const adapterWith = (fetchFn: typeof fetch) => connectorAdapter("SHIPROCKET_QUICK", 1, quick, { fetchFn, checkUrl: async () => undefined });

  it("signs in with the API user and asks hyperlocal serviceability by PIN codes and map points", async () => {
    const { seen, fetchFn } = fakeShiprocket();
    const q = await adapterWith(fetchFn).quote(ctx, req);
    expect(q).toMatchObject({ serviceable: true, feePaise: 4530 });
    expect(seen[0].url.pathname).toBe("/v1/external/auth/login");
    expect(seen[0].body).toEqual({ email: "api@gokesari.com", password: "pw" });
    const s = seen[1];
    expect(s.method).toBe("GET");
    expect(s.headers.Authorization).toBe("Bearer sr-token-1");
    expect(Object.fromEntries(s.url.searchParams)).toEqual({
      pickup_postcode: "411045",
      delivery_postcode: "411007",
      is_new_hyperlocal: "1",
      lat_from: "18.56",
      long_from: "73.78",
      lat_to: "18.558",
      long_to: "73.807",
    });
  });

  it("an empty list or a 4xx is 'not serviceable', not an outage", async () => {
    const empty = fakeShiprocket({ "/v1/external/courier/serviceability": () => ({ status: 200, json: { status: false, data: [] } }) });
    expect(await adapterWith(empty.fetchFn).quote(ctx, req)).toMatchObject({ serviceable: false });
    resetConnectorCaches();
    const refused = fakeShiprocket({ "/v1/external/courier/serviceability": () => ({ status: 422, json: { message: "Delivery postcode not serviceable" } }) });
    expect(await adapterWith(refused.fetchFn).quote(ctx, req)).toMatchObject({ serviceable: false });
  });

  it("registers the shop as a hyperlocal pickup point with its map point (GK- name)", async () => {
    const { calls, fetchFn } = fakeShiprocket();
    const r = await adapterWith(fetchFn).registerPickup!(ctx, req);
    expect(r).toEqual({ externalName: "GK-AB12CD34", externalId: "1856901" });
    expect(calls("/v1/external/settings/company/addpickup")[0].body).toEqual({
      pickup_location: "GK-AB12CD34",
      name: "Kesari Store",
      email: "orders@gokesari.com",
      phone: "9822012345",
      address: "12 Baner Road, Pune",
      city: "Pune",
      state: "Maharashtra",
      country: "India",
      pin_code: "411045",
      lat: 18.56,
      long: 73.78,
      is_hyperlocal: 1,
    });
  });

  it("an already registered pickup point is fine", async () => {
    const { fetchFn } = fakeShiprocket({ "/v1/external/settings/company/addpickup": () => ({ status: 422, json: { message: "Address nick name already exists" } }) });
    expect(await adapterWith(fetchFn).registerPickup!(ctx, req)).toMatchObject({ externalName: "GK-AB12CD34" });
  });

  it("creates an HL order with the drop map point and item categories, then asks for a rider (no courier id)", async () => {
    const { calls, fetchFn } = fakeShiprocket();
    const adapter = adapterWith(fetchFn);
    const b = await adapter.book(ctx, { ...req, pickupLocationName: "GK-AB12CD34" });
    expect(b).toMatchObject({ externalRef: "15151515", status: "SEARCHING" });
    expect(b.externalData).toMatchObject({ shipmentId: 15151515, partnerOrderId: 16161616 });
    const order = calls("/v1/external/orders/create/adhoc")[0].body!;
    expect(order).toMatchObject({
      order_id: "GK-2001",
      pickup_location: "GK-AB12CD34",
      billing_customer_name: "Asha",
      billing_address: "5 Aundh Road, Pune",
      // The customer's address had no city/state: the shop's are used (Shiprocket requires a city).
      billing_city: "Pune",
      billing_state: "Maharashtra",
      billing_pincode: "411007",
      billing_phone: "9822054321",
      billing_email: "orders@gokesari.com",
      shipping_is_billing: true,
      payment_method: "Prepaid",
      sub_total: 540,
      weight: 1.2,
      shipping_method: "HL",
      latitude: 18.558,
      longitude: 73.807,
    });
    expect(order.order_items).toEqual([
      { name: "Basmati 1kg", category_name: "Groceries", sku: "SKU1", units: 1, selling_price: 340, hsn: "1006" },
      { name: "Toor dal", category_name: "Groceries", sku: "SKU2", units: 2, selling_price: 200, hsn: "" },
    ]);
    expect(calls("/v1/external/courier/assign/awb")[0].body).toEqual({ shipment_id: 15151515 });
    expect(adapter.bookRetrySafe).toBe(false);
  });

  it("a cash-on-delivery order is sent as COD", async () => {
    const { calls, fetchFn } = fakeShiprocket();
    await adapterWith(fetchFn).book(ctx, { ...req, shipment: { ...req.shipment, codPaise: 54000 } });
    expect(calls("/v1/external/orders/create/adhoc")[0].body).toMatchObject({ payment_method: "COD" });
  });

  it("a low wallet (status_code 350, no success flag) is a refusal, not a booking", async () => {
    const { fetchFn } = fakeShiprocket({
      "/v1/external/courier/assign/awb": () => ({
        status: 200,
        json: { status_code: 350, message: "Please recharge your ShipRocket wallet.", awb_assign_status: 0 },
      }),
    });
    await expect(adapterWith(fetchFn).book(ctx, req)).rejects.toThrow();
  });

  it("'No Couriers Serviceable Right Now' (HTTP 400) is a refusal, so the next option is tried", async () => {
    const { fetchFn } = fakeShiprocket({ "/v1/external/courier/assign/awb": () => ({ status: 400, json: { status_code: 400, message: "No Couriers Serviceable Right Now" } }) });
    await expect(adapterWith(fetchFn).book(ctx, req)).rejects.toThrow();
  });

  it("cancels the order it just created when no rider can be assigned (12-Dec-2026)", async () => {
    const { calls, fetchFn } = fakeShiprocket({
      "/v1/external/courier/assign/awb": () => ({ status: 400, json: { status_code: 400, message: "No Couriers Serviceable right now." } }),
    });
    await expect(adapterWith(fetchFn).book(ctx, req)).rejects.toThrow(/partner order cancelled/);
    expect(calls("/v1/external/orders/cancel")).toHaveLength(1);
    expect(calls("/v1/external/orders/cancel")[0].body).toMatchObject({ ids: [16161616] });
  });

  it("still reports the booking failure when the cancel itself fails", async () => {
    const { fetchFn } = fakeShiprocket({
      "/v1/external/courier/assign/awb": () => ({ status: 400, json: { status_code: 400, message: "No Couriers Serviceable right now." } }),
      "/v1/external/orders/cancel": () => ({ status: 500, json: { message: "Server error" } }),
    });
    await expect(adapterWith(fetchFn).book(ctx, req)).rejects.toThrow(/No Couriers Serviceable.*cancel it in the partner's panel/);
  });

  it("does not cancel when the first step (creating the order) fails", async () => {
    const { calls, fetchFn } = fakeShiprocket({
      "/v1/external/orders/create/adhoc": () => ({ status: 422, json: { message: "Invalid pincode" } }),
    });
    await expect(adapterWith(fetchFn).book(ctx, req)).rejects.toThrow();
    expect(calls("/v1/external/orders/cancel")).toHaveLength(0);
  });

  it("tracks by shipment id", async () => {
    const { fetchFn } = fakeShiprocket();
    expect(await adapterWith(fetchFn).track(ctx, "15151515", { shipmentId: 15151515, partnerOrderId: 16161616 })).toMatchObject({
      status: "ASSIGNED",
    });
  });

  // Shape of the reply on the first live delivery (15-Dec-2026), with made-up rider details.
  const liveTrack = (current_status: string, agent: Record<string, unknown> | null) => ({
    "/v1/external/courier/track/shipment/15151515": () => ({
      status: 200,
      json: { tracking_data: { track_status: 1, shipment_status: 79, shipment_track: [{ current_status, courier_agent_details: agent }], etd: "0001-01-01 01:00:00" } },
    }),
  });

  it("tracking reads the rider's name, phone and live position; an empty date is no arrival time", async () => {
    const { fetchFn } = fakeShiprocket(liveTrack("Rider Assigned", { rider_name: "Ram", rider_contact: "9134216824", rider_lat: 18.559, rider_long: 73.79 }));
    expect(await adapterWith(fetchFn).track(ctx, "15151515", {})).toMatchObject({
      status: "ASSIGNED",
      riderName: "Ram",
      riderPhone: "9134216824",
      riderLocation: { lat: 18.559, lng: 73.79 },
      etaMinutes: null,
    });
  });

  it("tracking works with no rider yet, and with the blank position sent after delivery", async () => {
    const before = fakeShiprocket(liveTrack("Searching for rider", null));
    expect(await adapterWith(before.fetchFn).track(ctx, "15151515", {})).toMatchObject({ status: "SEARCHING", riderName: null, riderPhone: null, riderLocation: null });
    resetConnectorCaches();
    const after = fakeShiprocket(liveTrack("Delivered", { rider_name: "Ram", rider_contact: "9134216824", rider_lat: "", rider_long: "" }));
    expect(await adapterWith(after.fetchFn).track(ctx, "15151515", {})).toMatchObject({ status: "DELIVERED", riderName: "Ram", riderLocation: null });
  });

  it("cancels by the Shiprocket order id with the reason", async () => {
    const { calls, fetchFn } = fakeShiprocket();
    expect(await adapterWith(fetchFn).cancel(ctx, "15151515", "Shop cancelled", { shipmentId: 15151515, partnerOrderId: 16161616 })).toEqual({ cancelled: true });
    expect(calls("/v1/external/orders/cancel")[0].body).toEqual({ ids: [16161616], reason: "Shop cancelled" });
  });
});

describe("Shiprocket Quick webhooks", () => {
  const secret = "whsec-srq-1";
  const body = (current_status: string, extra: Record<string, unknown> = {}) =>
    JSON.stringify({
      awb: "1724150150",
      courier_name: "Borzo",
      current_status,
      current_status_id: 91,
      shipment_status: current_status,
      shipment_id: 15151515,
      current_timestamp: "20 08 2024 16:06:45",
      order_id: "GK-2001",
      sr_order_id: 16161616,
      etd: "2024-08-20 17:06:39",
      is_return: 0,
      rider_data: { rider_name: "Ram", rider_contact: "9134216824", rider_lat: 18.559, rider_long: 73.79, vehicle_number: "" },
      tracking_url: "https://shiprocket.co/tracking/",
      ...extra,
    });

  it("accept only the security token sent as x-api-key", () => {
    const raw = body("RIDER ASSIGNED");
    expect(connectorVerifyWebhook(quick, raw, new Headers({ "x-api-key": secret }), secret)).toBe(true);
    expect(connectorVerifyWebhook(quick, raw, new Headers({ "x-api-key": "wrong" }), secret)).toBe(false);
    expect(connectorVerifyWebhook(quick, raw, new Headers(), secret)).toBe(false);
  });

  it("map every status in Shiprocket's table", () => {
    const table: [string, string][] = [
      ["NEW", "SEARCHING"],
      ["SEARCHING FOR RIDER", "SEARCHING"],
      ["RIDER ASSIGNED", "ASSIGNED"],
      ["OUT FOR PICKUP", "ASSIGNED"],
      ["RIDER REACHED PICKUP", "AT_PICKUP"],
      ["RIDER REACHED AT PICKUP", "AT_PICKUP"],
      ["PICKED UP", "PICKED_UP"],
      ["OUT FOR DELIVERY", "IN_TRANSIT"],
      ["RIDER REACHED DROP", "IN_TRANSIT"],
      ["RIDER REACHED AT DROP", "IN_TRANSIT"],
      ["DELIVERED", "DELIVERED"],
      ["RTO OFD", "RETURNING"],
      ["RTO IN TRANSIT", "RETURNING"],
      ["RTO DELIVERED", "RETURNED"],
      ["CANCELED", "CANCELLED"],
      ["CANCELLED", "CANCELLED"],
    ];
    for (const [s, want] of table) {
      const { events, unknownStatuses } = connectorParseWebhook(quick, body(s));
      expect(unknownStatuses).toEqual([]);
      // shipment_id is a number in webhooks; the booking keeps it as text.
      expect(events[0]).toMatchObject({ externalRef: "15151515", status: want });
    }
  });

  it("keep the rider, live location and the event time (IST)", () => {
    const e = connectorParseWebhook(quick, body("RIDER ASSIGNED")).events[0];
    expect(e).toMatchObject({ riderName: "Ram", riderPhone: "9134216824", riderLocation: { lat: 18.559, lng: 73.79 } });
    expect(e.occurredAt.toISOString()).toBe("2024-08-20T10:36:45.000Z");
  });

  it("report an unknown status instead of guessing", () => {
    const r = connectorParseWebhook(quick, body("TELEPORTED"));
    expect(r.events).toEqual([]);
    expect(r.unknownStatuses).toEqual(["TELEPORTED"]);
  });
});

describe("Shiprocket Quick call trace (12-Dec-2026)", () => {
  beforeEach(() => resetConnectorCaches());

  it("keeps the redacted quote reply (even without a delivery time) and never the login token", async () => {
    const { fetchFn } = fakeShiprocket();
    const trace: import("@/server/delivery/providers/trace").TraceEntry[] = [];
    const adapter = connectorAdapter("SHIPROCKET_QUICK", 1, quick, { fetchFn, checkUrl: async () => undefined });
    await adapter.quote({ ...ctx, trace: (e) => trace.push(e) }, req);
    const quote = trace.find((t) => t.call.includes("serviceability"));
    expect(quote).toBeDefined();
    expect(quote!.status).toBe(200);
    expect(quote!.response).toContain("Shiprocket Quick");
    expect(quote!.response).toContain("rates");
    const everything = JSON.stringify(trace);
    expect(everything).not.toContain("sr-token-1");
    expect(everything).not.toContain("api@gokesari.com");
    expect(everything).not.toContain("pw");
  });
});
