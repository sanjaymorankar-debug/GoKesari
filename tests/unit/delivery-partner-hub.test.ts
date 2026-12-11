/**
 * Delivery partner hub (docs/delivery-partner-hub-2026-11): the universal connector (templates, reply
 * reading, the Shiprocket setup against recorded replies), webhook checks, coverage and the "Best" policy.
 * Pure / fetch-mocked: no database, no network.
 */
import { createHmac } from "node:crypto";

import { beforeEach, describe, expect, it } from "vitest";

import { coverageRejection, PARTNER_FIRST_MAX_TRIES, partnerFirstStep, partnerRetryDue } from "@/server/delivery/allocation";
import { parseConnectorConfig, type ConnectorConfig } from "@/server/delivery/connector/config";
import {
  buildContext,
  buildRequest,
  connectorAdapter,
  connectorParseWebhook,
  connectorVerifyWebhook,
  resetConnectorCaches,
} from "@/server/delivery/connector/engine";
import { CONNECTOR_PRESETS, presetByKey } from "@/server/delivery/connector/presets";
import { RULES } from "@/server/config/rules";
import { etaToMinutes, feeToPaise, getPath, mapStatus, parseTime, render } from "@/server/delivery/connector/template";
import { rankOptions } from "@/server/delivery/options";
import { PARCEL_CATEGORIES, parcelCategoryForShopType } from "@/server/delivery/parcel-category";
import { defaultEnvironmentForPreset, newWebhookSlug } from "@/server/delivery/partner-setup";
import type { BookRequest, ProviderContext } from "@/server/delivery/providers/types";
import type { DeliveryOptionLine } from "@/server/db/hdms-schema";

describe("templates", () => {
  const ctx = { order: { number: "GK-1", weightKg: 0.5, cod: 1 }, drop: { email: "", pincode: "411038" }, const: { fallback: "x@y.z" }, items: [{ name: "Rice", units: 2 }, { name: "Dal", units: 1 }] };
  it("keeps the value's type for a single placeholder and joins text otherwise", () => {
    expect(render("{{order.weightKg}}", ctx)).toBe(0.5);
    expect(render("id-{{order.number}}", ctx)).toBe("id-GK-1");
    expect(render(["{{order.cod}}"], ctx)).toEqual([1]);
  });
  it("falls back with ?? to a path or quoted text", () => {
    expect(render("{{drop.email ?? const.fallback}}", ctx)).toBe("x@y.z");
    expect(render("{{missing ?? 'none'}}", ctx)).toBe("none");
  });
  it("repeats $each items", () => {
    expect(render({ $each: "items", $item: { n: "{{item.name}}", q: "{{item.units}}" } }, ctx)).toEqual([
      { n: "Rice", q: 2 },
      { n: "Dal", q: 1 },
    ]);
  });
  it("reads reply paths with dots and indexes", () => {
    const reply = { data: { list: [{ rate: "55.5" }, { rate: 40 }] }, a: [[1, 2]] };
    expect(getPath(reply, "data.list[1].rate")).toBe(40);
    expect(getPath(reply, "data.list.0.rate")).toBe("55.5");
    expect(getPath(reply, "a[0][1]")).toBe(2);
    expect(getPath(reply, "data.nothing.x")).toBeUndefined();
  });
  it("converts fees, ETAs and partner times", () => {
    expect(feeToPaise("1,234.5", "RUPEES")).toBe(123450);
    expect(feeToPaise(990, "PAISE")).toBe(990);
    expect(feeToPaise("abc", "RUPEES")).toBeNull();
    expect(etaToMinutes("3", "DAYS")).toBe(4320);
    expect(etaToMinutes(2, "HOURS")).toBe(120);
    // Shiprocket's webhook time is IST "DD MM YYYY HH:mm:ss".
    expect(parseTime("23 05 2023 11:43:52", "DD MM YYYY HH:mm:ss")?.toISOString()).toBe("2023-05-23T06:13:52.000Z");
    expect(parseTime("2023-05-19 11:59:16", "ISO")?.toISOString()).toBe("2023-05-19T06:29:16.000Z");
    expect(parseTime(1700000000, "EPOCH_S")?.getTime()).toBe(1700000000000);
  });
  it("maps statuses case- and space-insensitively, unknown = null", () => {
    const table = [{ value: "PICKED UP", status: "PICKED_UP" as const }];
    expect(mapStatus("picked_up", table)).toBe("PICKED_UP");
    expect(mapStatus("Picked  Up", table)).toBe("PICKED_UP");
    expect(mapStatus("LOST IN SPACE", table)).toBeNull();
  });
});

describe("setup checks", () => {
  it("every ready-made setup is valid", () => {
    for (const p of CONNECTOR_PRESETS) {
      const r = parseConnectorConfig(p.config);
      expect(r.ok, `${p.key}: ${r.ok ? "" : r.errors.join("; ")}`).toBe(true);
    }
  });
  it("refuses http, missing credential fields and broken shapes", () => {
    const base = parseConnectorConfig(presetByKey("hyperlocal-template")!.config);
    if (!base.ok) throw new Error("template invalid");
    expect(parseConnectorConfig({ ...base.config, baseUrl: "http://api.example.com" }).ok).toBe(false);
    expect(parseConnectorConfig({ ...base.config, credentialFields: [] }).ok).toBe(false);
    expect(parseConnectorConfig({ ...base.config, statusMap: [] }).ok).toBe(false);
    const bad = parseConnectorConfig({ ...base.config, operations: { ...base.config.operations, book: { steps: [] } } });
    expect(bad.ok).toBe(false);
  });
  it("a call can only go to the partner's own address", () => {
    const cfg = parseConnectorConfig(presetByKey("hyperlocal-template")!.config);
    if (!cfg.ok) throw new Error("template invalid");
    expect(() => buildRequest(cfg.config, { method: "GET", path: "https://evil.example/steal", bodyType: "JSON", extract: {} }, {})).toThrow(/base URL/);
  });
  it("webhook slugs never contain sr / kr (Shiprocket refuses them)", () => {
    for (let i = 0; i < 200; i++) expect(newWebhookSlug()).not.toMatch(/sr|kr/);
  });
});

/* ------------------------------------------------------- Shiprocket, mocked */

const shiprocket = (() => {
  const r = parseConnectorConfig(presetByKey("shiprocket")!.config);
  if (!r.ok) throw new Error(r.errors.join("; "));
  return r.config;
})();

interface Seen {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: unknown;
}

function fakeShiprocket(overrides: Partial<Record<string, (seen: Seen) => { status: number; json: unknown }>> = {}) {
  const seen: Seen[] = [];
  const replies: Record<string, (s: Seen) => { status: number; json: unknown }> = {
    "/v1/external/auth/login": () => ({ status: 200, json: { token: "tok-1" } }),
    "/v1/external/courier/serviceability/": () => ({
      status: 200,
      json: {
        data: {
          available_courier_companies: [
            { courier_company_id: 10, courier_name: "Delhivery Surface", rate: 62.5, estimated_delivery_days: "3" },
            { courier_company_id: 1, courier_name: "Blue Dart", rate: "95", estimated_delivery_days: "2" },
          ],
        },
      },
    }),
    "/v1/external/settings/company/addpickup": () => ({ status: 422, json: { message: "Address nick name already exists" } }),
    "/v1/external/orders/create/adhoc": () => ({ status: 200, json: { order_id: 777, shipment_id: 888, status: "NEW" } }),
    "/v1/external/courier/assign/awb": () => ({ status: 200, json: { response: { data: { awb_code: "AWB123", courier_name: "Delhivery Surface" } } } }),
    "/v1/external/courier/generate/pickup": () => ({ status: 200, json: { response: { pickup_scheduled_date: "2026-11-30" } } }),
    "/v1/external/courier/generate/label": () => ({ status: 200, json: { label_url: "https://cdn.example/label.pdf" } }),
    "/v1/external/courier/track/awb/AWB123": () => ({ status: 200, json: { tracking_data: { shipment_track: [{ current_status: "In Transit" }], etd: "2026-12-02 18:00:00" } } }),
    "/v1/external/orders/cancel/shipment/awbs": () => ({ status: 200, json: { message: "Cancelled" } }),
    ...overrides,
  };
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const s: Seen = { method: init?.method ?? "GET", url: url.toString(), headers: (init?.headers ?? {}) as Record<string, string>, body: init?.body ? JSON.parse(String(init.body)) : null };
    seen.push(s);
    const handler = replies[url.pathname];
    const r = handler ? handler(s) : { status: 404, json: { message: "no route" } };
    return new Response(JSON.stringify(r.json), { status: r.status, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  return { seen, fetchFn };
}

const ctx: ProviderContext = { code: "SHIPROCKET", environment: "PRODUCTION", baseUrl: null, credentials: { email: "api@shop.in", password: "pw" }, timeoutMs: 5000 };

const req: BookRequest = {
  pickup: { name: "Kesari Store", phone: "+91 98220 12345", address: "12 MG Road, Pune", pincode: "411001", point: { lat: 18.52, lng: 73.85 }, city: "Pune", state: "Maharashtra", email: null },
  drop: { name: "Asha", phone: "9822054321", address: "5 FC Road, Pune", pincode: "411004", point: { lat: 18.53, lng: 73.84 }, city: "Pune", state: "Maharashtra", email: null },
  distanceM: 3200,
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
  idempotencyKey: "gk:o:SHIPROCKET:1",
  serviceId: "10",
  serviceName: "Delhivery Surface",
  attempt: 2,
  shopId: "s1",
  shopCode: "AB12CD34",
};

describe("Shiprocket through the universal connector", () => {
  beforeEach(() => resetConnectorCaches());
  const adapterWith = (fetchFn: typeof fetch) => connectorAdapter("SHIPROCKET", 1, shiprocket, { fetchFn, checkUrl: async () => undefined });

  it("signs in once and lists each courier as its own priced service", async () => {
    const { seen, fetchFn } = fakeShiprocket();
    const a = adapterWith(fetchFn);
    const q = await a.quote(ctx, req);
    expect(q.serviceable).toBe(true);
    expect(q.feePaise).toBe(6250);
    expect(q.services).toEqual([
      { serviceId: "10", serviceName: "Delhivery Surface", feePaise: 6250, etaMinutes: 4320 },
      { serviceId: "1", serviceName: "Blue Dart", feePaise: 9500, etaMinutes: 2880 },
    ]);
    const login = seen.find((s) => s.url.endsWith("/auth/login"))!;
    expect(login.body).toEqual({ email: "api@shop.in", password: "pw" });
    const quote = new URL(seen.find((s) => s.url.includes("serviceability"))!.url);
    expect(Object.fromEntries(quote.searchParams)).toEqual({ pickup_postcode: "411001", delivery_postcode: "411004", cod: "1", weight: "1.2", declared_value: "540" });
    expect(seen.find((s) => s.url.includes("serviceability"))!.headers.Authorization).toBe("Bearer tok-1");
    await a.quote(ctx, req);
    expect(seen.filter((s) => s.url.endsWith("/auth/login"))).toHaveLength(1);
  });

  it("books in four steps and keeps the partner's ids", async () => {
    const { seen, fetchFn } = fakeShiprocket();
    const a = adapterWith(fetchFn);
    expect(a.bookRetrySafe).toBe(false);
    const pickup = await a.registerPickup!(ctx, req);
    expect(pickup.externalName).toBe("GK-AB12CD34");
    const b = await a.book(ctx, { ...req, pickupLocationName: pickup.externalName });
    expect(b.externalRef).toBe("AWB123");
    expect(b.labelUrl).toBe("https://cdn.example/label.pdf");
    expect(b.trackingUrl).toBe("https://shiprocket.co/tracking/AWB123");
    expect(b.externalData).toMatchObject({ shipmentId: 888, partnerOrderId: 777, awb: "AWB123" });
    const create = seen.find((s) => s.url.endsWith("/orders/create/adhoc"))!.body as Record<string, unknown>;
    expect(create.order_id).toBe("GK-1001-2");
    expect(create.pickup_location).toBe("GK-AB12CD34");
    expect(create.billing_phone).toBe("9822054321");
    expect(create.billing_email).toBe("orders@gokesari.com");
    expect(create.payment_method).toBe("COD");
    expect(create.sub_total).toBe(540);
    expect(create.order_items).toEqual([
      { name: "Basmati 1kg", sku: "SKU1", units: 1, selling_price: 340, hsn: "1006" },
      { name: "Toor dal", sku: "SKU2", units: 1, selling_price: 200, hsn: "" },
    ]);
    expect(seen.find((s) => s.url.endsWith("/courier/assign/awb"))!.body).toEqual({ shipment_id: 888, courier_id: "10" });
    expect(seen.find((s) => s.url.endsWith("/generate/pickup"))!.body).toEqual({ shipment_id: [888] });
  });

  it("a later step failing is never repeated and names what exists", async () => {
    const { fetchFn } = fakeShiprocket({ "/v1/external/courier/assign/awb": () => ({ status: 500, json: { message: "courier down" } }) });
    const a = adapterWith(fetchFn);
    await expect(a.book(ctx, req)).rejects.toMatchObject({ retryable: false, message: expect.stringContaining("shipmentId=888") });
  });

  it("tracks with the status table and cancels by AWB", async () => {
    const { seen, fetchFn } = fakeShiprocket();
    const a = adapterWith(fetchFn);
    const t = await a.track(ctx, "AWB123", { shipmentId: 888 });
    expect(t.status).toBe("IN_TRANSIT");
    const c = await a.cancel(ctx, "AWB123", "Shop cancelled", null);
    expect(c.cancelled).toBe(true);
    expect(seen.find((s) => s.url.endsWith("/cancel/shipment/awbs"))!.body).toEqual({ awbs: ["AWB123"] });
  });

  it("an unknown status is reported, not guessed", async () => {
    const { fetchFn } = fakeShiprocket({ "/v1/external/courier/track/awb/AWB123": () => ({ status: 200, json: { tracking_data: { shipment_track: [{ current_status: "TELEPORTED" }] } } }) });
    await expect(adapterWith(fetchFn).track(ctx, "AWB123")).rejects.toThrow(/not in the status table/);
  });

  it("a 401 signs in again once", async () => {
    let calls = 0;
    const { seen, fetchFn } = fakeShiprocket({
      "/v1/external/courier/serviceability/": () => (++calls === 1 ? { status: 401, json: { message: "expired" } } : { status: 200, json: { data: { available_courier_companies: [{ courier_company_id: 3, courier_name: "X", rate: 50 }] } } }),
    });
    const q = await adapterWith(fetchFn).quote(ctx, req);
    expect(q.feePaise).toBe(5000);
    expect(seen.filter((s) => s.url.endsWith("/auth/login"))).toHaveLength(2);
  });

  it("verifies the x-api-key token and reads the webhook sample", () => {
    const raw = JSON.stringify({ awb: "19041424751540", current_status: "IN TRANSIT", current_timestamp: "23 05 2023 11:43:52", etd: "2023-05-23 15:40:19" });
    expect(connectorVerifyWebhook(shiprocket, raw, new Headers({ "x-api-key": "s3cret" }), "s3cret")).toBe(true);
    expect(connectorVerifyWebhook(shiprocket, raw, new Headers({ "x-api-key": "nope" }), "s3cret")).toBe(false);
    expect(connectorVerifyWebhook(shiprocket, raw, new Headers(), "s3cret")).toBe(false);
    const { events, unknownStatuses } = connectorParseWebhook(shiprocket, raw);
    expect(unknownStatuses).toEqual([]);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ externalRef: "19041424751540", status: "IN_TRANSIT" });
    expect(events[0].occurredAt.toISOString()).toBe("2023-05-23T06:13:52.000Z");
    // Same event again → same id (applied once).
    expect(connectorParseWebhook(shiprocket, raw).events[0].eventId).toBe(events[0].eventId);
  });
});

/* --------------------------------------------- Shiprocket Quick (hyperlocal), mocked */

const shiprocketQuick = (() => {
  const r = parseConnectorConfig(presetByKey("shiprocket-quick")!.config);
  if (!r.ok) throw new Error(r.errors.join("; "));
  return r.config;
})();

function fakeQuick(overrides: Partial<Record<string, (seen: Seen) => { status: number; json: unknown }>> = {}) {
  return fakeShiprocket({
    "/v1/external/courier/serviceability": () => ({ status: 200, json: { status: true, data: [{ courier_name: "Shiprocket Quick", rates: 45.3, distance: 3.5 }] } }),
    "/v1/external/settings/company/addpickup": () => ({ status: 200, json: { success: true, pickup_id: 1856901 } }),
    "/v1/external/orders/create/adhoc": () => ({ status: 200, json: { order_id: 16161616, shipment_id: 15151515, status: "NEW", status_code: 1 } }),
    "/v1/external/courier/assign/awb": () => ({ status: 200, json: { success: true, message: "We are processing your request" } }),
    "/v1/external/courier/track/shipment/15151515": () => ({ status: 200, json: { tracking_data: { shipment_track: [{ current_status: "RIDER ASSIGNED" }] } } }),
    "/v1/external/orders/cancel": () => ({ status: 200, json: { status_code: 200, message: "Order cancelled successfully." } }),
    ...overrides,
  });
}

describe("Shiprocket Quick (hyperlocal) as in Shiprocket's API document", () => {
  beforeEach(() => resetConnectorCaches());
  const adapterWith = (fetchFn: typeof fetch) => connectorAdapter("SHIPROCKET_QUICK", 1, shiprocketQuick, { fetchFn, checkUrl: async () => undefined });
  const quickReq: BookRequest = { ...req, serviceId: "0", serviceName: "Shiprocket Quick", attempt: 1, shipment: { ...req.shipment, parcelCategory: "Groceries" } };

  it("is a hyperlocal setup with a ₹2,000 cash-on-delivery limit", () => {
    const preset = presetByKey("shiprocket-quick")!;
    expect(preset.kind).toBe("HYPERLOCAL");
    expect(preset.coverage).toEqual({ codAllowed: true, maxCodValuePaise: 200_000 });
  });

  it("checks serviceability with both map points and is_new_hyperlocal=1", async () => {
    const { seen, fetchFn } = fakeQuick();
    const q = await adapterWith(fetchFn).quote(ctx, quickReq);
    expect(q).toMatchObject({ serviceable: true, feePaise: 4530 });
    const url = new URL(seen.find((s) => s.url.includes("serviceability"))!.url);
    expect(url.pathname).toBe("/v1/external/courier/serviceability");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      pickup_postcode: "411001",
      delivery_postcode: "411004",
      is_new_hyperlocal: "1",
      lat_from: "18.52",
      long_from: "73.85",
      lat_to: "18.53",
      long_to: "73.84",
    });
  });

  it("an empty courier list is not serviceable", async () => {
    const { fetchFn } = fakeQuick({ "/v1/external/courier/serviceability": () => ({ status: 200, json: { status: false, data: [] } }) });
    expect((await adapterWith(fetchFn).quote(ctx, quickReq)).serviceable).toBe(false);
  });

  it("adds the pickup point with its map point, creates an HL order and assigns without a courier id", async () => {
    const { seen, fetchFn } = fakeQuick();
    const a = adapterWith(fetchFn);
    const pickup = await a.registerPickup!(ctx, quickReq);
    expect(pickup).toEqual({ externalName: "GK-AB12CD34", externalId: "1856901" });
    expect(seen.find((s) => s.url.endsWith("/addpickup"))!.body).toMatchObject({ pickup_location: "GK-AB12CD34", lat: 18.52, long: 73.85, is_hyperlocal: 1, phone: "9822012345" });
    const b = await a.book(ctx, { ...quickReq, pickupLocationName: pickup.externalName });
    expect(b).toMatchObject({ externalRef: "15151515", status: "SEARCHING", trackingUrl: null });
    expect(b.externalData).toMatchObject({ shipmentId: 15151515, partnerOrderId: 16161616 });
    const create = seen.find((s) => s.url.endsWith("/orders/create/adhoc"))!.body as Record<string, unknown>;
    expect(create).toMatchObject({ order_id: "GK-1001", shipping_method: "HL", latitude: 18.53, longitude: 73.84, payment_method: "COD", sub_total: 540, pickup_location: "GK-AB12CD34" });
    expect(create.order_items).toEqual([
      { name: "Basmati 1kg", category_name: "Groceries", sku: "SKU1", units: 1, selling_price: 340, hsn: "1006" },
      { name: "Toor dal", category_name: "Groceries", sku: "SKU2", units: 1, selling_price: 200, hsn: "" },
    ]);
    expect(seen.find((s) => s.url.endsWith("/courier/assign/awb"))!.body).toEqual({ shipment_id: 15151515 });
  });

  it("an item category is never empty (Others when the shop type is not listed)", async () => {
    const { seen, fetchFn } = fakeQuick();
    await adapterWith(fetchFn).book(ctx, { ...quickReq, shipment: { ...req.shipment, parcelCategory: null } });
    const items = (seen.find((s) => s.url.endsWith("/orders/create/adhoc"))!.body as { order_items: { category_name: string }[] }).order_items;
    expect(items.every((i) => i.category_name === "Others")).toBe(true);
  });

  it("a refused assignment (e.g. low wallet) fails the booking and names the order Shiprocket already has", async () => {
    const { fetchFn } = fakeQuick({ "/v1/external/courier/assign/awb": () => ({ status: 200, json: { status_code: 350, message: "Please recharge your ShipRocket wallet.", awb_assign_status: 0 } }) });
    await expect(adapterWith(fetchFn).book(ctx, quickReq)).rejects.toMatchObject({ retryable: false, message: expect.stringContaining("shipmentId=15151515") });
  });

  it("cancels by Shiprocket's order id and tracks by shipment id", async () => {
    const { seen, fetchFn } = fakeQuick();
    const a = adapterWith(fetchFn);
    expect((await a.track(ctx, "15151515", { shipmentId: 15151515, partnerOrderId: 16161616 })).status).toBe("ASSIGNED");
    expect((await a.cancel(ctx, "15151515", "Shop cancelled", { shipmentId: 15151515, partnerOrderId: 16161616 })).cancelled).toBe(true);
    expect(seen.find((s) => s.url.endsWith("/orders/cancel"))!.body).toEqual({ ids: [16161616], reason: "Shop cancelled" });
  });

  it("reads the document's webhook sample: rider, location and status, keyed by shipment id", () => {
    const raw = JSON.stringify({
      awb: "1724150150",
      courier_name: "Borzo",
      current_status: "RIDER ASSIGNED",
      current_status_id: 91,
      shipment_status: "RIDER ASSIGNED",
      shipment_status_id: 79,
      shipment_id: 15151515,
      current_timestamp: "20 08 2024 16:06:45",
      order_id: "GK-1001",
      sr_order_id: 16161616,
      etd: "2024-08-20 17:06:39",
      scans: [],
      rider_data: { rider_name: "Ram", rider_contact: "913421682437", rider_lat: 28.509223937988, rider_long: 77.067848205566, vehicle_number: "" },
      tracking_url: "https://shiprocket.co/tracking/",
      pickup_otp: "1234",
      drop_otp: "4321",
    });
    expect(connectorVerifyWebhook(shiprocketQuick, raw, new Headers({ "x-api-key": "s3cret" }), "s3cret")).toBe(true);
    const { events, unknownStatuses } = connectorParseWebhook(shiprocketQuick, raw);
    expect(unknownStatuses).toEqual([]);
    expect(events[0]).toMatchObject({ externalRef: "15151515", status: "ASSIGNED", riderName: "Ram", riderPhone: "913421682437" });
    expect(events[0].occurredAt.toISOString()).toBe("2024-08-20T10:36:45.000Z");
  });

  it("knows every status in the document's webhook table", () => {
    const statuses = ["NEW", "SEARCHING FOR RIDER", "RIDER ASSIGNED", "OUT FOR PICKUP", "RIDER REACHED PICKUP", "RIDER REACHED AT PICKUP", "PICKED UP", "OUT FOR DELIVERY", "RIDER REACHED DROP", "DELIVERED", "RTO OFD", "RTO IN TRANSIT", "RTO DELIVERED", "CANCELED", "CANCELLED"];
    for (const st of statuses) expect(mapStatus(st, shiprocketQuick.statusMap), st).not.toBeNull();
    expect(mapStatus("PICKED UP", shiprocketQuick.statusMap)).toBe("PICKED_UP");
    expect(mapStatus("RTO DELIVERED", shiprocketQuick.statusMap)).toBe("RETURNED");
  });
});

describe("parcel category", () => {
  it("maps shop types to Shiprocket Quick's list, anything else is Others", () => {
    expect(parcelCategoryForShopType("GROCERY_KIRANA")).toBe("Groceries");
    expect(parcelCategoryForShopType("PHARMACY")).toBe("Medicines");
    expect(parcelCategoryForShopType("RESTAURANT")).toBe("Food");
    expect(parcelCategoryForShopType("ELECTRONICS_STORE")).toBe("Electronics");
    expect(parcelCategoryForShopType("CLOTHING_STORE")).toBe("Clothes");
    expect(parcelCategoryForShopType("FLOWER_SHOP")).toBe("Others");
    expect(parcelCategoryForShopType(null)).toBe("Others");
    expect(PARCEL_CATEGORIES).toContain(parcelCategoryForShopType("PRINTING_PHOTOCOPY"));
  });
});

describe("HMAC webhooks", () => {
  const tpl = parseConnectorConfig(presetByKey("hyperlocal-template")!.config);
  if (!tpl.ok) throw new Error("template invalid");
  const cfg: ConnectorConfig = tpl.config;
  it("checks HMAC-SHA256 of the raw body", () => {
    const raw = JSON.stringify({ order_id: "T1", status: "assigned", event_id: "e1" });
    const sig = createHmac("sha256", "k").update(raw).digest("hex");
    expect(connectorVerifyWebhook(cfg, raw, new Headers({ "x-signature": sig }), "k")).toBe(true);
    expect(connectorVerifyWebhook(cfg, `${raw} `, new Headers({ "x-signature": sig }), "k")).toBe(false);
    expect(connectorParseWebhook(cfg, raw).events[0]).toMatchObject({ eventId: "e1", externalRef: "T1", status: "ASSIGNED" });
  });
  it("builds the context the templates read", () => {
    const c = buildContext(cfg, { apiKey: "k" }, req) as Record<string, Record<string, unknown>>;
    expect(c.order.reference).toBe("GK-1001-2");
    expect(c.pickup.phone10).toBe("9822012345");
    expect(c.order.paymentMethod).toBe("COD");
  });
});

describe("coverage", () => {
  const at = new Date("2026-11-29T06:30:00Z"); // Sunday 12:00 IST
  it("PIN prefixes, exclusions, COD, value, hours and days", () => {
    const base = { dropPincode: "411004", cod: false, orderValuePaise: 50000, at };
    expect(coverageRejection({}, base)).toBeNull();
    expect(coverageRejection({ pincodePrefixes: ["400"] }, base)).toMatch(/PIN/);
    expect(coverageRejection({ pincodePrefixes: ["411"], excludedPincodePrefixes: ["411004"] }, base)).toMatch(/PIN/);
    expect(coverageRejection({ codAllowed: false }, { ...base, cod: true })).toMatch(/cash/);
    expect(coverageRejection({ maxOrderValuePaise: 40000 }, base)).toMatch(/value/);
    // Shiprocket Quick: cash on delivery only up to ₹2,000; prepaid orders are not limited.
    expect(coverageRejection({ maxCodValuePaise: 200_000 }, { ...base, cod: true, orderValuePaise: 250_000 })).toMatch(/Cash on delivery above/);
    expect(coverageRejection({ maxCodValuePaise: 200_000 }, { ...base, cod: true, orderValuePaise: 200_000 })).toBeNull();
    expect(coverageRejection({ maxCodValuePaise: 200_000 }, { ...base, orderValuePaise: 250_000 })).toBeNull();
    expect(coverageRejection({ openFrom: "13:00", openTo: "22:00" }, base)).toMatch(/13:00/);
    expect(coverageRejection({ openFrom: "22:00", openTo: "13:00" }, base)).toBeNull();
    expect(coverageRejection({ days: [1, 2, 3, 4, 5, 6] }, base)).toMatch(/today/);
  });
});

/* ------------------------------------------------------------ Best policy */

const opt = (o: Partial<DeliveryOptionLine> & Pick<DeliveryOptionLine, "key" | "kind">): DeliveryOptionLine => ({
  label: o.key,
  providerCode: null,
  providerKind: null,
  serviceId: null,
  serviceName: null,
  available: true,
  reason: null,
  costPaise: null,
  etaMinutes: null,
  reliabilityPercent: null,
  score: null,
  best: false,
  liveMap: true,
  ...o,
});

describe("Best option policy", () => {
  const policy: { mode: "BALANCED" | "CHEAPEST" | "FASTEST"; preferOwnRiders: boolean; ownRiderMarginPaise: number; ownRiderMarginPercent: number; preferShopRiders: boolean } = { mode: "BALANCED", preferOwnRiders: true, ownRiderMarginPaise: 1000, ownRiderMarginPercent: 20, preferShopRiders: true };
  const w = { fee: 40, eta: 40, reliability: 20 };
  const own = opt({ key: "GOKESARI_RIDER", kind: "GOKESARI_RIDER", costPaise: 3800, etaMinutes: 25, reliabilityPercent: 95 });
  const shop = opt({ key: "SHOP_RIDER", kind: "SHOP_RIDER", etaMinutes: 30 });
  const px = opt({ key: "PARTNER:X", kind: "PARTNER", costPaise: 4700, etaMinutes: 35, reliabilityPercent: 88 });
  const best = (lines: DeliveryOptionLine[], p = policy, prefersStaff = false) => rankOptions(lines, p, w, prefersStaff).find((l) => l.best)?.key;

  it("own rider wins unless a partner is cheaper by more than both margins", () => {
    expect(best([own, px, shop])).toBe("GOKESARI_RIDER");
    const cheap = opt({ ...px, key: "PARTNER:C", costPaise: 2500 }); // ₹13 and 34 % cheaper
    expect(best([own, cheap])).toBe("PARTNER:C");
    const slightly = opt({ ...px, key: "PARTNER:S", costPaise: 3300 }); // ₹5 cheaper: not enough
    expect(best([own, slightly])).toBe("GOKESARI_RIDER");
  });
  it("the shop's own rider is Best when the shop delivers with its staff", () => {
    expect(best([own, px, shop], policy, true)).toBe("SHOP_RIDER");
    expect(best([own, px, { ...shop, available: false }], policy, true)).toBe("GOKESARI_RIDER");
  });
  it("CHEAPEST and FASTEST without the own-rider preference", () => {
    const fast = opt({ key: "PARTNER:F", kind: "PARTNER", costPaise: 9000, etaMinutes: 12, reliabilityPercent: 90 });
    const p2 = { ...policy, preferOwnRiders: false };
    expect(best([own, px, fast], { ...p2, mode: "CHEAPEST" })).toBe("GOKESARI_RIDER");
    expect(best([own, px, fast], { ...p2, mode: "FASTEST" })).toBe("PARTNER:F");
  });
  it("the top-priority partner is Best even when another partner scores higher (owner 11-Dec-2026)", () => {
    const quick = opt({ key: "PARTNER:SHIPROCKET_QUICK", kind: "PARTNER", costPaise: 9000, etaMinutes: 40, reliabilityPercent: 80, partnerPriority: 10 });
    const courier = opt({ key: "PARTNER:SHIPROCKET:DELHIVERY", kind: "PARTNER", costPaise: 4000, etaMinutes: 20, reliabilityPercent: 95, partnerPriority: 40 });
    const p2 = { ...policy, preferOwnRiders: false };
    const ranked = rankOptions([courier, quick], p2, w, false);
    expect(ranked.map((l) => l.key)).toEqual(["PARTNER:SHIPROCKET_QUICK", "PARTNER:SHIPROCKET:DELHIVERY"]);
    expect(ranked[0].best).toBe(true);
    // A partner that cannot take the order is skipped: the fallback becomes Best.
    expect(best([courier, { ...quick, available: false }], p2)).toBe("PARTNER:SHIPROCKET:DELHIVERY");
  });
  it("unavailable lines are never Best and sort last", () => {
    const ranked = rankOptions([{ ...own, available: false }, px], policy, w, false);
    expect(ranked[0].key).toBe("PARTNER:X");
    expect(ranked[1].available).toBe(false);
  });
  it("courier ETA in days still ranks", () => {
    const courier = opt({ key: "PARTNER:SR#10", kind: "PARTNER", providerKind: "COURIER", costPaise: 6250, etaMinutes: etaToMinutes("3", "DAYS"), reliabilityPercent: 90, liveMap: false });
    expect(best([courier])).toBe("PARTNER:SR#10");
  });
});

void ({} as ProviderContext);

describe("New partner setup: starting environment", () => {
  it("starts Shiprocket courier and Shiprocket Quick in PRODUCTION (no sandbox exists)", () => {
    expect(defaultEnvironmentForPreset("shiprocket")).toBe("PRODUCTION");
    expect(defaultEnvironmentForPreset("shiprocket-quick")).toBe("PRODUCTION");
  });
  it("starts every other setup in SANDBOX", () => {
    expect(defaultEnvironmentForPreset(null)).toBe("SANDBOX");
    expect(defaultEnvironmentForPreset(undefined)).toBe("SANDBOX");
    for (const p of CONNECTOR_PRESETS.filter((x) => !x.key.startsWith("shiprocket"))) {
      expect(defaultEnvironmentForPreset(p.key)).toBe("SANDBOX");
    }
  });
});

describe("Partner-first delivery (owner, 11-Dec-2026)", () => {
  it("is the rule's default: shop's own delivery, then partners, no GoKesari riders", () => {
    expect(RULES.deliveryAllocation.defaults.channelOrder).toEqual(["SHOP_RIDER", "EXTERNAL"]);
  });
  it("leaves own-delivery, pickup-only and slot orders to the shop; everything else goes to a partner", () => {
    expect(partnerFirstStep("OWN_STAFF", false)).toBe("SHOP_DELIVERS");
    expect(partnerFirstStep("PICKUP_ONLY", false)).toBe("SHOP_DELIVERS");
    expect(partnerFirstStep("GOKESARI_PARTNER", true)).toBe("SHOP_DELIVERS");
    expect(partnerFirstStep("GOKESARI_PARTNER", false)).toBe("BOOK_PARTNER");
    expect(partnerFirstStep(null, false)).toBe("BOOK_PARTNER");
  });
  it("retries from the sweep every 5 minutes, at most 3 tries; ready and manual presses always try", () => {
    const now = new Date("2026-12-11T10:00:00Z");
    const ago = (m: number) => new Date(now.getTime() - m * 60_000);
    expect(partnerRetryDue("AUTO_READY", 9, ago(0), now)).toBe(true);
    expect(partnerRetryDue("MANUAL_SHOP", 9, ago(0), now)).toBe(true);
    expect(partnerRetryDue("SWEEP", 0, null, now)).toBe(true);
    expect(partnerRetryDue("SWEEP", 1, ago(4), now)).toBe(false);
    expect(partnerRetryDue("SWEEP", 1, ago(5), now)).toBe(true);
    expect(partnerRetryDue("SWEEP", PARTNER_FIRST_MAX_TRIES, ago(60), now)).toBe(false);
  });
});
