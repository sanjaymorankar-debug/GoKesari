/**
 * Shadowfax Hyperlocal (marketplace) through the universal connector (docs/shadowfax-2026-12/HYPERLOCAL.md).
 * Replies below follow the examples in Shadowfax's Hyperlocal Marketplace docs (read 02-Dec-2026); no staging
 * credentials yet, so they are the documented shapes, not captured traffic.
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
const hl = config("shadowfax-hyperlocal-staging");

interface Seen {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown> | null;
}
type Reply = { status: number; json: unknown };

const placed = {
  message: "Order created successfully",
  data: {
    client_code: "GKMERCH01",
    status: "ACCEPTED",
    sfx_order_id: 98765432,
    track_url: "https://track.shadowfax.in/98765432",
    delivery_cost: 48.5,
    rider_details: { rider_name: null, rider_phone: null, rider_location: null },
  },
};

function fakeShadowfax(overrides: Partial<Record<string, (s: Seen) => Reply>> = {}) {
  const seen: Seen[] = [];
  const replies: Record<string, (s: Seen) => Reply> = {
    "/api/v1/order-serviceability/": () => ({
      status: 200,
      json: { serviceable: true, pickup_eta: 10, drop_eta: 35, delivery_cost: 42, pickup_rain_mode_flag: false, drop_rain_mode_flag: false, rain_surge_amount: 0 },
    }),
    "/api/v2/orders/": () => ({ status: 201, json: placed }),
    "/api/v2/orders/98765432/status/": () => ({
      status: 200,
      json: { message: "ok", data: { ...placed.data, status: "ALLOTTED", rider_details: { rider_name: "Ravi", rider_phone: "9800000010", rider_location: null } } },
    }),
    "/api/v2/orders/98765432/cancel/": () => ({ status: 200, json: { message: "Order cancelled", data: { ...placed.data, status: "CANCELLED" } } }),
    ...overrides,
  };
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const s: Seen = { method: init?.method ?? "GET", url: url.toString(), headers: (init?.headers ?? {}) as Record<string, string>, body: init?.body ? JSON.parse(String(init.body)) : null };
    seen.push(s);
    const handler = replies[url.pathname];
    const r = handler ? handler(s) : { status: 400, json: { message: "Invalid request" } };
    return new Response(JSON.stringify(r.json), { status: r.status, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  return { seen, fetchFn };
}

const ctx: ProviderContext = {
  code: "SHADOWFAX_HL_TEST",
  environment: "SANDBOX",
  baseUrl: null,
  credentials: { apiToken: "hl-test-token", clientCode: "GKMERCH01" },
  timeoutMs: 5000,
};

const req: BookRequest = {
  pickup: { name: "Kesari Store", phone: "+91 98220 12345", address: "12 Baner Road, Pune", pincode: "411045", point: { lat: 18.56, lng: 73.78 }, city: "Pune", state: "Maharashtra", email: null },
  drop: { name: "Asha", phone: "9822054321", address: "5 Aundh Road, Pune", pincode: "411007", point: { lat: 18.558, lng: 73.807 }, city: "", state: "Maharashtra", email: null },
  distanceM: 4300,
  shipment: {
    orderNumber: "GK-2001",
    orderValuePaise: 54000,
    weightGrams: 1200,
    codPaise: 54000,
    requiresRefrigeration: false,
    fragile: false,
    itemCount: 2,
    items: [
      { name: "Basmati 1kg", sku: "SKU1", units: 1, pricePaise: 34000, hsn: "1006" },
      { name: "Toor dal", sku: "SKU2", units: 2, pricePaise: 20000, hsn: null },
    ],
  },
  idempotencyKey: "gk:o:SHADOWFAX_HL_TEST:1",
  serviceId: "0",
  serviceName: "Standard",
  attempt: 1,
  shopId: "s1",
  shopCode: "AB12CD34",
};

describe("Shadowfax Hyperlocal setups", () => {
  it("both ready-made setups pass the setup checks, on Shadowfax's Hyperlocal hosts", () => {
    expect(config("shadowfax-hyperlocal").baseUrl).toBe("https://api.shadowfax.in");
    expect(hl.baseUrl).toBe("https://hlbackend.staging.shadowfax.in");
    expect(presetByKey("shadowfax-hyperlocal")!.kind).toBe("HYPERLOCAL");
    expect(presetByKey("shadowfax-hyperlocal")!.code).toBe("SHADOWFAX_HL");
    expect(presetByKey("shadowfax-hyperlocal-staging")!.code).toBe("SHADOWFAX_HL_TEST");
    expect(hl.credentialFields.map((f) => f.key)).toEqual(["apiToken", "clientCode"]);
  });
});

describe("Shadowfax Hyperlocal through the universal connector", () => {
  beforeEach(() => resetConnectorCaches());
  const adapterWith = (fetchFn: typeof fetch) => connectorAdapter("SHADOWFAX_HL_TEST", 1, hl, { fetchFn, checkUrl: async () => undefined });

  it("asks serviceability by map points and reads cost (incl. GST) and drop ETA", async () => {
    const { seen, fetchFn } = fakeShadowfax();
    const q = await adapterWith(fetchFn).quote(ctx, req);
    expect(q).toMatchObject({ serviceable: true, feePaise: 4200, etaMinutes: 35 });
    expect(seen[0].method).toBe("PUT");
    expect(seen[0].url).toBe("https://hlbackend.staging.shadowfax.in/api/v1/order-serviceability/");
    expect(seen[0].headers.Authorization).toBe("Token hl-test-token");
    expect(seen[0].body).toEqual({
      pickup_latitude: 18.56,
      pickup_longitude: 73.78,
      drop_latitude: 18.558,
      drop_longitude: 73.807,
      paid: "false",
      order_value: 540,
      COID: "GK-2001",
      stage_of_check: "pre_order",
    });
  });

  it("prepaid orders send paid \"true\"", async () => {
    const { seen, fetchFn } = fakeShadowfax();
    await adapterWith(fetchFn).quote(ctx, { ...req, shipment: { ...req.shipment, codPaise: 0 } });
    expect(seen[0].body).toMatchObject({ paid: "true" });
  });

  it("no free rider (serviceable false) is 'not serviceable', not an outage", async () => {
    const { fetchFn } = fakeShadowfax({
      "/api/v1/order-serviceability/": () => ({
        status: 200,
        json: { reason: "NO_FREE_RIDER_AVAILABLE_PLEASE_TRY_AGAIN_IN_SOME_TIME.", serviceability: false, delivery_cost: 78.0, serviceable: false },
      }),
    });
    expect(await adapterWith(fetchFn).quote(ctx, req)).toMatchObject({ serviceable: false });
  });

  it("a non-serviceable area (HTTP 400) is 'not serviceable' too", async () => {
    const { fetchFn } = fakeShadowfax({ "/api/v1/order-serviceability/": () => ({ status: 400, json: { message: "Order in non-serviceable area" } }) });
    expect(await adapterWith(fetchFn).quote(ctx, req)).toMatchObject({ serviceable: false });
  });

  it("places a COD order shop → customer by map points and keeps sfx_order_id, tracking link and cost", async () => {
    const { seen, fetchFn } = fakeShadowfax();
    const adapter = adapterWith(fetchFn);
    const b = await adapter.book(ctx, req);
    expect(b).toMatchObject({ externalRef: "98765432", trackingUrl: "https://track.shadowfax.in/98765432", status: "SEARCHING" });
    expect(seen).toHaveLength(1);
    expect(seen[0].url).toBe("https://hlbackend.staging.shadowfax.in/api/v2/orders/");
    expect(seen[0].body).toEqual({
      client_code: "GKMERCH01",
      order_details: { client_order_id: "GK-2001", order_value: 540, paid: "false", lm_distance: 4.3, allow_undelivered: true, rts_required: true },
      pickup_details: { name: "Kesari Store", contact_number: "9822012345", address: "12 Baner Road, Pune", city: "Pune", latitude: 18.56, longitude: 73.78 },
      // The customer's address had no city: the shop's city is used (Shadowfax requires one).
      drop_details: { name: "Asha", contact_number: "9822054321", address: "5 Aundh Road, Pune", city: "Pune", latitude: 18.558, longitude: 73.807 },
      order_items: [
        { id: "SKU1", name: "Basmati 1kg", price: 340, quantity: 1 },
        { id: "SKU2", name: "Toor dal", price: 200, quantity: 2 },
      ],
    });
    // No documented duplicate-order protection: a booking is never blindly repeated.
    expect(adapter.bookRetrySafe).toBe(false);
  });

  it("cuts addresses to Shadowfax's 255-character limit", async () => {
    const { seen, fetchFn } = fakeShadowfax();
    const long = "Flat 4, ".repeat(40); // 320 characters
    await adapterWith(fetchFn).book(ctx, { ...req, drop: { ...req.drop, address: long } });
    const drop = seen[0].body!.drop_details as Record<string, unknown>;
    expect(drop.address).toBe(long.slice(0, 255));
    expect((seen[0].body!.pickup_details as Record<string, unknown>).address).toBe("12 Baner Road, Pune");
  });

  it("a refused order (HTTP 400) is a refusal, so the next option is tried", async () => {
    const { fetchFn } = fakeShadowfax({ "/api/v2/orders/": () => ({ status: 400, json: { message: "Order in non-serviceable area" } }) });
    await expect(adapterWith(fetchFn).book(ctx, req)).rejects.toMatchObject({ code: "REJECTED" });
  });

  it("tracks by sfx_order_id and reads the rider", async () => {
    const { fetchFn } = fakeShadowfax();
    expect(await adapterWith(fetchFn).track(ctx, "98765432")).toMatchObject({ status: "ASSIGNED", riderName: "Ravi", riderPhone: "9800000010" });
  });

  it("cancels as the seller with the reason", async () => {
    const { seen, fetchFn } = fakeShadowfax();
    expect(await adapterWith(fetchFn).cancel(ctx, "98765432", "Shop cancelled")).toEqual({ cancelled: true });
    expect(seen[0].method).toBe("PUT");
    expect(seen[0].url).toBe("https://hlbackend.staging.shadowfax.in/api/v2/orders/98765432/cancel/");
    expect(seen[0].body).toEqual({ reason: "Shop cancelled", user: "Seller" });
  });
});

describe("Shadowfax Hyperlocal callbacks", () => {
  const secret = "whsec-hl-1";
  const body = (order_status: string, extra: Record<string, unknown> = {}) =>
    JSON.stringify({
      pick_to_drop_distance: 4.3,
      order_status,
      sfx_order_id: 98765432,
      rider_name: "Ravi",
      rider_contact: "9800000010",
      rider_id: 555,
      rider_latitude: 18.559,
      rider_longitude: 73.79,
      pickup_eta: 7,
      drop_eta: 20,
      client_order_id: "GK-2001",
      track_url: "https://track.shadowfax.in/98765432",
      ...extra,
    });

  it("accept only the secret token (URL ?token= or header x-gk-webhook-token)", () => {
    const raw = body("ALLOTTED");
    expect(connectorVerifyWebhook(hl, raw, new Headers({ "x-gk-webhook-token": secret }), secret)).toBe(true);
    expect(connectorVerifyWebhook(hl, raw, new Headers({ "x-gk-webhook-token": "wrong" }), secret)).toBe(false);
    expect(connectorVerifyWebhook(hl, raw, new Headers(), secret)).toBe(false);
  });

  it("map the whole journey: accepted → rider → at shop → picked → at door → delivered", () => {
    const journey: [string, string][] = [
      ["ACCEPTED", "SEARCHING"],
      ["ALLOTTED", "ASSIGNED"],
      ["ARRIVED", "AT_PICKUP"],
      ["DISPATCHED", "PICKED_UP"],
      ["ARRIVED_CUSTOMER_DOORSTEP", "IN_TRANSIT"],
      ["DELIVERED", "DELIVERED"],
    ];
    for (const [s, want] of journey) {
      const { events, unknownStatuses } = connectorParseWebhook(hl, body(s));
      expect(unknownStatuses).toEqual([]);
      // sfx_order_id is a number in callbacks; the booking keeps it as text.
      expect(events[0]).toMatchObject({ externalRef: "98765432", status: want });
    }
  });

  it("map cancel, refusal at the door and return to the shop", () => {
    const cases: [string, string][] = [
      ["CANCELLED", "CANCELLED"],
      ["CANCELLED_BY_CUSTOMER", "RETURNING"],
      ["RETURNED_TO_SELLER", "RETURNED"],
    ];
    for (const [s, want] of cases) expect(connectorParseWebhook(hl, body(s)).events[0].status).toBe(want);
  });

  it("keep the rider, live location, drop ETA and the cancel reason", () => {
    const e = connectorParseWebhook(hl, body("CANCELLED", { cancel_reason: 1, cancel_reason_text: "Rider Not Available or is Late" })).events[0];
    expect(e).toMatchObject({
      riderName: "Ravi",
      riderPhone: "9800000010",
      riderLocation: { lat: 18.559, lng: 73.79 },
      etaMinutes: 20,
      reason: "Rider Not Available or is Late",
    });
  });

  it("keep the reason of a refusal at the door (sent as reason_text, not cancel_reason_text)", () => {
    const e = connectorParseWebhook(hl, body("CANCELLED_BY_CUSTOMER", { reason: 5, reason_text: "Damaged products" })).events[0];
    expect(e).toMatchObject({ status: "RETURNING", reason: "Damaged products" });
  });

  it("a repeated callback (same order, same status) has the same event id, so it is applied once", () => {
    const a = connectorParseWebhook(hl, body("ALLOTTED")).events[0];
    const b = connectorParseWebhook(hl, body("ALLOTTED", { pickup_eta: 5 })).events[0];
    expect(a.eventId).toBe(b.eventId);
  });

  it("report an unknown status instead of guessing", () => {
    const r = connectorParseWebhook(hl, body("TELEPORTED"));
    expect(r.events).toEqual([]);
    expect(r.unknownStatuses).toEqual(["TELEPORTED"]);
  });
});

describe("Shadowfax Hyperlocal with OAuth sign-in (client credentials → 24-hour Bearer token)", () => {
  beforeEach(() => resetConnectorCaches());
  const oauthCfg = config("shadowfax-hyperlocal-oauth-staging");
  const oauthCtx: ProviderContext = { ...ctx, credentials: { clientId: "gk-client", clientSecret: "gk-secret", clientCode: "GKMERCH01" } };

  it("both OAuth setups pass the setup checks and ask for client ID, secret and client code", () => {
    expect(config("shadowfax-hyperlocal-oauth").baseUrl).toBe("https://api.shadowfax.in");
    expect(oauthCfg.baseUrl).toBe("https://hlbackend.staging.shadowfax.in");
    expect(oauthCfg.credentialFields.map((f) => f.key)).toEqual(["clientId", "clientSecret", "clientCode"]);
    expect(presetByKey("shadowfax-hyperlocal-oauth-staging")!.code).toBe("SHADOWFAX_HL_TEST");
    // Same calls as the token setup; only the sign-in differs.
    expect(oauthCfg.operations).toEqual(hl.operations);
  });

  it("signs in once (form-encoded) and sends the Bearer token on every call", async () => {
    let signIns = 0;
    const { seen, fetchFn } = fakeShadowfax();
    // The fake parses JSON bodies; the token call is a form, so read it raw.
    const raw: string[] = [];
    const spy = (async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).endsWith("/oauth/token/")) {
        raw.push(String(init?.body ?? ""));
        expect((init?.headers as Record<string, string>)["Content-Type"]).toBe("application/x-www-form-urlencoded");
        signIns++;
        return new Response(JSON.stringify({ access_token: `tok-${signIns}`, expires_in: 86400, token_type: "Bearer" }), { status: 200 });
      }
      return fetchFn(input, init);
    }) as typeof fetch;
    const adapter = connectorAdapter("SHADOWFAX_HL_TEST", 1, oauthCfg, { fetchFn: spy, checkUrl: async () => undefined });
    await adapter.quote(oauthCtx, req);
    await adapter.book(oauthCtx, req);
    expect(signIns).toBe(1);
    expect(new URLSearchParams(raw[0]).get("grant_type")).toBe("client_credentials");
    expect(new URLSearchParams(raw[0]).get("client_id")).toBe("gk-client");
    expect(new URLSearchParams(raw[0]).get("client_secret")).toBe("gk-secret");
    expect(seen.map((s) => s.headers.Authorization)).toEqual(["Bearer tok-1", "Bearer tok-1"]);
  });

  it("a wrong client ID or secret is a setup problem, not an outage", async () => {
    const { seen, fetchFn } = fakeShadowfax();
    const spy = (async (input: string | URL | Request, init?: RequestInit) =>
      String(input).endsWith("/oauth/token/") ? new Response(JSON.stringify({ error: "invalid_client" }), { status: 401 }) : fetchFn(input, init)) as typeof fetch;
    const adapter = connectorAdapter("SHADOWFAX_HL_TEST", 1, oauthCfg, { fetchFn: spy, checkUrl: async () => undefined });
    const err = await adapter.book(oauthCtx, req).then(
      () => null,
      (e: unknown) => e as { code?: string; message?: string },
    );
    expect(err).not.toBeNull();
    // No order is sent without a token.
    expect(seen).toHaveLength(0);
  });
});
