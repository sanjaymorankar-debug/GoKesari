/**
 * Shadowfax live check (docs/shadowfax-2026-12): runs GoKesari's ready-made Shadowfax setup through the real
 * connector against Shadowfax's servers — price, booking (prepaid and COD), label, repeat booking, unserved
 * PIN code, tracking, cancel.
 *
 *   SHADOWFAX_API_TOKEN=… npx tsx scripts/delivery/shadowfax-live-check.ts            # staging server
 *   SHADOWFAX_API_TOKEN=… npx tsx scripts/delivery/shadowfax-live-check.ts --prod --quote-only
 *
 * On production only --quote-only is allowed (a booking there sends a real rider). Prints one JSON line per
 * step; the token is never printed.
 */
import { parseConnectorConfig } from "@/server/delivery/connector/config";
import { connectorAdapter } from "@/server/delivery/connector/engine";
import { presetByKey } from "@/server/delivery/connector/presets";
import type { BookRequest, ProviderContext } from "@/server/delivery/providers/types";

const prod = process.argv.includes("--prod");
const quoteOnly = process.argv.includes("--quote-only");
if (prod && !quoteOnly) throw new Error("On production only --quote-only is allowed.");
const token = process.env.SHADOWFAX_API_TOKEN;
if (!token) throw new Error("Set SHADOWFAX_API_TOKEN.");

const parsed = parseConnectorConfig(presetByKey(prod ? "shadowfax" : "shadowfax-staging")!.config);
if (!parsed.ok) throw new Error(parsed.errors.join("; "));
const code = prod ? "SHADOWFAX_FWD" : "SHADOWFAX_TEST";
const adapter = connectorAdapter(code, 1, parsed.config);
const ctx: ProviderContext = { code, environment: prod ? "PRODUCTION" : "SANDBOX", baseUrl: null, credentials: { apiToken: token }, timeoutMs: 20_000 };

const run = `${Date.now().toString(36).toUpperCase()}`;
const pickupPin = process.env.SFX_PICKUP_PIN ?? "411045";
const dropPin = process.env.SFX_DROP_PIN ?? "411045";
const request = (n: string, codPaise: number, pin = pickupPin): BookRequest => ({
  pickup: { name: "GK Test Shop", phone: "+919999900002", address: "Test Shop 2, Baner Road", pincode: pin, point: { lat: 18.559, lng: 73.786 }, city: "Pune", state: "Maharashtra", email: null },
  drop: { name: "GK Test Customer", phone: "9999900001", address: "Test Flat 1, Baner Road", pincode: dropPin, point: { lat: 18.562, lng: 73.789 }, city: "Pune", state: "Maharashtra", email: null },
  distanceM: 1800,
  shipment: {
    orderNumber: `test_GK-${run}-${n}`,
    orderValuePaise: 49900,
    weightGrams: 800,
    codPaise,
    requiresRefrigeration: false,
    fragile: false,
    itemCount: 1,
    items: [{ name: "Test item", sku: "GK-TEST-1", units: 1, pricePaise: 49900, hsn: null }],
  },
  idempotencyKey: `gk:test:${run}:${n}`,
  attempt: 1,
  shopId: "test",
  shopCode: "TEST",
});

async function step(name: string, fn: () => Promise<unknown>): Promise<unknown> {
  const t = Date.now();
  try {
    const result = await fn();
    console.log(JSON.stringify({ step: name, ok: true, ms: Date.now() - t, result }));
    return result;
  } catch (error) {
    const e = error as { message?: string; code?: string };
    console.log(JSON.stringify({ step: name, ok: false, ms: Date.now() - t, code: e.code, error: e.message }));
    return null;
  }
}

async function main() {
  console.log(JSON.stringify({ server: parsed.ok ? parsed.config.baseUrl : "", run, pickupPin, dropPin }));
  await step("quote", () => adapter.quote(ctx, request("Q", 0)));
  if (quoteOnly) return;
  const prepaid = (await step("book prepaid", () => adapter.book(ctx, request("P", 0)))) as { externalRef: string } | null;
  await step("book prepaid again (same order id)", () => adapter.book(ctx, request("P", 0)));
  const cod = (await step("book COD", () => adapter.book(ctx, request("C", 49900)))) as { externalRef: string } | null;
  await step("book with unserved pickup PIN 411001", () => adapter.book(ctx, request("X", 0, "411001")));
  if (prepaid) await step("track prepaid", () => adapter.track(ctx, prepaid.externalRef, null));
  if (cod) {
    await step("cancel COD", () => adapter.cancel(ctx, cod.externalRef, "GoKesari connector test", null));
    await step("cancel COD again", () => adapter.cancel(ctx, cod.externalRef, "again", null));
  }
  await step("track unknown AWB", () => adapter.track(ctx, "SF00000000000", null));

  // Return pickups (reverse): customer → shop. The request is the forward one with pickup and drop swapped.
  const rev = adapter.reverse!;
  const ret = (n: string): BookRequest => {
    const r = request(n, 0);
    return { ...r, pickup: r.drop, drop: r.pickup, shipment: { ...r.shipment, orderNumber: `test_RT-${run}-${n}`, items: r.shipment.items!.map((i) => ({ ...i, reason: "MISSING_ITEM" })) } };
  };
  await step("return: quote", () => rev.quote(ctx, ret("Q")));
  const r1 = (await step("return: book pickup", () => rev.book(ctx, ret("R")))) as { externalRef: string } | null;
  await step("return: book again (same return number)", () => rev.book(ctx, ret("R")));
  if (r1) {
    await step("return: track", () => rev.track(ctx, r1.externalRef, null));
    await step("return: cancel", () => rev.cancel(ctx, r1.externalRef, "GoKesari connector test", null));
  }
}

void main();
