/**
 * Borzo (WeFast India) Business API 1.8 through the universal connector (docs/borzo-2026-12/README.md).
 * Requests and replies follow Borzo's API 1.8 documentation (phones "91…", money and coordinates as strings).
 */
import { createHmac } from "node:crypto";

import { beforeEach, describe, expect, it } from "vitest";

import { parseConnectorConfig } from "@/server/delivery/connector/config";
import { connectorAdapter, connectorParseWebhook, connectorVerifyWebhook, resetConnectorCaches } from "@/server/delivery/connector/engine";
import { presetByKey } from "@/server/delivery/connector/presets";
import type { BookRequest, ProviderContext } from "@/server/delivery/providers/types";

function load(key: string) {
  const preset = presetByKey(key)!;
  const parsed = parseConnectorConfig(preset.config);
  if (!parsed.ok) throw new Error(parsed.errors.join("; "));
  return { preset, config: parsed.config };
}
const live = load("borzo");
const test = load("borzo-test");
const borzo = live.config;

interface Seen {
  method: string;
  url: URL;
  headers: Record<string, string>;
  body: Record<string, unknown> | null;
}
type Reply = { status: number; json: unknown };
const API = "/api/business/1.8";

function fakeBorzo(overrides: Partial<Record<string, (s: Seen) => Reply>> = {}) {
  const seen: Seen[] = [];
  const replies: Record<string, (s: Seen) => Reply> = {
    [`${API}/calculate-order`]: () => ({ status: 200, json: { is_successful: true, order: { payment_amount: "64.00", delivery_fee_amount: "64.00" }, warnings: [] } }),
    [`${API}/create-order`]: () => ({
      status: 200,
      json: {
        is_successful: true,
        order: {
          order_id: 7777001,
          status: "new",
          payment_amount: "64.00",
          points: [{ point_id: 1, tracking_url: null }, { point_id: 2, tracking_url: "https://borzodelivery.com/in/track/abc" }],
        },
      },
    }),
    [`${API}/orders`]: () => ({
      status: 200,
      json: { is_successful: true, orders: [{ order_id: 7777001, status: "active", courier: { name: "Ravi", phone: "919000000001", latitude: "18.561", longitude: "73.781" } }] },
    }),
    [`${API}/cancel-order`]: () => ({ status: 200, json: { is_successful: true, order: { order_id: 7777001, status: "canceled" } } }),
    ...overrides,
  };
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const s: Seen = { method: init?.method ?? "GET", url, headers: (init?.headers ?? {}) as Record<string, string>, body: init?.body ? JSON.parse(String(init.body)) : null };
    seen.push(s);
    const handler = replies[url.pathname];
    const r = handler ? handler(s) : { status: 404, json: { is_successful: false, errors: ["not_found"] } };
    return new Response(JSON.stringify(r.json), { status: r.status, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  return { seen, fetchFn, calls: (p: string) => seen.filter((s) => s.url.pathname === `${API}${p}`) };
}

const ctx: ProviderContext = { code: "BORZO_API", environment: "PRODUCTION", baseUrl: null, credentials: { apiToken: "bz-token-1" }, timeoutMs: 5000 };

const req: BookRequest = {
  pickup: { name: "Kesari Store", phone: "+91 98220 12345", address: "12 Kharadi Road, Pune", pincode: "411014", point: { lat: 18.553, lng: 73.942 }, city: "Pune", state: "Maharashtra", email: null },
  drop: { name: "Asha", phone: "9822054321", address: "5 EON Road, Kharadi, Pune", pincode: "411014", point: { lat: 18.55, lng: 73.957 }, city: "", state: "", email: null },
  distanceM: 2500,
  shipment: {
    parcelCategory: "Groceries",
    orderNumber: "GK-3001",
    orderValuePaise: 27000,
    weightGrams: 500,
    codPaise: 0,
    requiresRefrigeration: false,
    fragile: false,
    itemCount: 1,
    items: [{ name: "Milk 1L", sku: "SKU1", units: 1, pricePaise: 27000, hsn: null }],
  },
  idempotencyKey: "gk:o:BORZO_API:1",
  serviceId: "",
  serviceName: "Borzo",
  attempt: 1,
  shopId: "s1",
  shopCode: "AB12CD34",
};

describe("Borzo setup", () => {
  it("live and test setups: hyperlocal, Borzo's robot API hosts, one API token", () => {
    expect(live.preset.kind).toBe("HYPERLOCAL");
    expect(live.preset.code).toBe("BORZO_API");
    expect(test.preset.code).toBe("BORZO_TEST");
    expect(borzo.baseUrl).toBe("https://robot-in.borzodelivery.com/api/business/1.8");
    expect(test.config.baseUrl).toBe("https://robotapitest-in.borzodelivery.com/api/business/1.8");
    expect(borzo.credentialFields.map((f) => f.key)).toEqual(["apiToken"]);
    expect(borzo.auth).toMatchObject({ type: "API_KEY", header: "X-DV-Auth-Token", credential: "apiToken" });
  });
});

describe("Borzo through the universal connector", () => {
  beforeEach(() => resetConnectorCaches());
  const adapterWith = (fetchFn: typeof fetch) => connectorAdapter("BORZO_API", 1, borzo, { fetchFn, checkUrl: async () => undefined });

  it("prices with calculate-order (shop then customer, 2-wheeler) and the token header", async () => {
    const { seen, fetchFn } = fakeBorzo();
    const q = await adapterWith(fetchFn).quote(ctx, req);
    expect(q).toMatchObject({ serviceable: true, feePaise: 6400 });
    const s = seen[0];
    expect(s.method).toBe("POST");
    expect(s.url.pathname).toBe(`${API}/calculate-order`);
    expect(s.headers["X-DV-Auth-Token"]).toBe("bz-token-1");
    expect(s.body).toMatchObject({
      matter: "Groceries",
      vehicle_type_id: 8,
      total_weight_kg: 1,
      points: [
        { address: "12 Kharadi Road, Pune", latitude: "18.553", longitude: "73.942", contact_person: { phone: "919822012345" } },
        { address: "5 EON Road, Kharadi, Pune", latitude: "18.55", longitude: "73.957", contact_person: { phone: "919822054321" }, taking_amount: "0.00" },
      ],
    });
  });

  it("is_successful false is 'not serviceable'", async () => {
    const { fetchFn } = fakeBorzo({ [`${API}/calculate-order`]: () => ({ status: 200, json: { is_successful: false, errors: ["invalid_parameters"] } }) });
    expect(await adapterWith(fetchFn).quote(ctx, req)).toMatchObject({ serviceable: false });
  });

  it("books with create-order: our order number on the drop point, Borzo's order id kept, tracking link", async () => {
    const { calls, fetchFn } = fakeBorzo();
    const adapter = adapterWith(fetchFn);
    const b = await adapter.book(ctx, req);
    expect(b).toMatchObject({ externalRef: "7777001", status: "SEARCHING", trackingUrl: "https://borzodelivery.com/in/track/abc" });
    const body = calls("/create-order")[0].body!;
    expect(body).toMatchObject({ vehicle_type_id: 8, is_client_notification_enabled: false });
    const points = body.points as Record<string, unknown>[];
    expect(points[0]).toMatchObject({ contact_person: { name: "Kesari Store", phone: "919822012345" }, note: "GoKesari order GK-3001" });
    expect(points[1]).toMatchObject({ contact_person: { name: "Asha", phone: "919822054321" }, client_order_id: "GK-3001", taking_amount: "0.00" });
    expect(adapter.bookRetrySafe).toBe(false);
  });

  it("cash on delivery is collected at the customer's point", async () => {
    const { calls, fetchFn } = fakeBorzo();
    await adapterWith(fetchFn).book(ctx, { ...req, shipment: { ...req.shipment, codPaise: 27000 } });
    expect((calls("/create-order")[0].body!.points as Record<string, unknown>[])[1]).toMatchObject({ taking_amount: "270.00" });
  });

  it("a refused order (is_successful false, e.g. low balance) is not a booking", async () => {
    const { fetchFn } = fakeBorzo({ [`${API}/create-order`]: () => ({ status: 200, json: { is_successful: false, errors: ["insufficient_balance"] } }) });
    await expect(adapterWith(fetchFn).book(ctx, req)).rejects.toThrow();
  });

  it("tracks by Borzo order id with the rider and position", async () => {
    const { calls, fetchFn } = fakeBorzo();
    expect(await adapterWith(fetchFn).track(ctx, "7777001", {})).toMatchObject({ status: "ASSIGNED", riderName: "Ravi", riderPhone: "919000000001" });
    expect(calls("/orders")[0].url.searchParams.get("order_id")).toBe("7777001");
  });

  it("cancels by Borzo order id", async () => {
    const { calls, fetchFn } = fakeBorzo();
    expect(await adapterWith(fetchFn).cancel(ctx, "7777001", "Shop cancelled", {})).toEqual({ cancelled: true });
    expect(calls("/cancel-order")[0].body).toEqual({ order_id: 7777001 });
  });
});

describe("Borzo callbacks", () => {
  const secret = "bz-callback-key";
  const sign = (raw: string) => createHmac("sha256", secret).update(raw).digest("hex");
  const orderEvent = (status: string) =>
    JSON.stringify({
      event_datetime: "2026-12-14T11:05:00+05:30",
      event_type: "order_changed",
      order: { order_id: 7777001, status, courier: { name: "Ravi", phone: "919000000001", latitude: "18.561", longitude: "73.781" } },
    });
  const deliveryEvent = (status: string) =>
    JSON.stringify({ event_datetime: "2026-12-14T11:20:00+05:30", event_type: "delivery_changed", delivery: { delivery_id: 55, order_id: 7777001, status } });

  it("accept only a correct X-DV-Signature", () => {
    const raw = orderEvent("active");
    expect(connectorVerifyWebhook(borzo, raw, new Headers({ "X-DV-Signature": sign(raw) }), secret)).toBe(true);
    expect(connectorVerifyWebhook(borzo, raw, new Headers({ "X-DV-Signature": sign(raw + " ") }), secret)).toBe(false);
    expect(connectorVerifyWebhook(borzo, raw, new Headers(), secret)).toBe(false);
  });

  it("map order and delivery statuses", () => {
    const table: [string, (s: string) => string, string][] = [
      ["new", orderEvent, "SEARCHING"],
      ["available", orderEvent, "SEARCHING"],
      ["active", orderEvent, "ASSIGNED"],
      ["completed", orderEvent, "DELIVERED"],
      ["canceled", orderEvent, "CANCELLED"],
      ["reactivated", orderEvent, "SEARCHING"],
      ["planned", deliveryEvent, "SEARCHING"],
      ["courier_assigned", deliveryEvent, "ASSIGNED"],
      ["courier_departed", deliveryEvent, "ASSIGNED"],
      ["courier_at_pickup", deliveryEvent, "AT_PICKUP"],
      ["parcel_picked_up", deliveryEvent, "PICKED_UP"],
      ["courier_arrived", deliveryEvent, "IN_TRANSIT"],
      ["finished", deliveryEvent, "DELIVERED"],
      ["return_planned", deliveryEvent, "RETURNING"],
      ["return_courier_picked_up", deliveryEvent, "RETURNING"],
      ["return_finished", deliveryEvent, "RETURNED"],
    ];
    for (const [s, make, want] of table) {
      const { events, unknownStatuses } = connectorParseWebhook(borzo, make(s));
      expect(unknownStatuses).toEqual([]);
      expect(events[0]).toMatchObject({ externalRef: "7777001", status: want });
    }
  });

  it("keep the rider, position and event time", () => {
    const e = connectorParseWebhook(borzo, orderEvent("active")).events[0];
    expect(e).toMatchObject({ riderName: "Ravi", riderPhone: "919000000001" });
    expect(e.occurredAt.toISOString()).toBe("2026-12-14T05:35:00.000Z");
  });

  it("report 'delayed' instead of guessing", () => {
    expect(connectorParseWebhook(borzo, orderEvent("delayed")).unknownStatuses).toEqual(["delayed"]);
  });
});
