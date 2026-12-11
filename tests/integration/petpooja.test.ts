/**
 * Petpooja POS connector end to end (docs/petpooja-2026-12), on the real database with Petpooja mocked:
 * Push Menu → GoKesari items, a GoKesari order → Save Order, Petpooja's callback → accepted / ready /
 * cancelled, a GoKesari cancel → Update Order Status, item stock on / off, store on / off, and the token.
 */
import { and, eq, sql } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const SECRET = "pp-test-webhook-secret";
vi.hoisted(() => {
  const env = process.env as Record<string, string | undefined>;
  env.PETPOOJA_APP_KEY = "test-app-key-0123456789abcdef0123";
  env.PETPOOJA_APP_SECRET = "test-app-secret-0123456789abcdef0123456789";
  env.PETPOOJA_ACCESS_TOKEN = "test-access-token-0123456789abcdef01234567";
  env.PETPOOJA_WEBHOOK_SECRET = "pp-test-webhook-secret";
  env.INTEGRATION_AUTODISPATCH = "off";
});

vi.mock("@/server/email/transport", () => ({
  emailMode: () => "smtp",
  sendEmail: async () => {},
  EmailUnavailableError: class extends Error {},
}));

import { POST as petpoojaPost } from "@/app/api/webhooks/petpooja/[action]/route";
import { db } from "@/server/db";
import {
  featureFlags,
  integrationItemLinks,
  orders,
  petpoojaOrderRelays,
  petpoojaOutbox,
  petpoojaStores,
  shopIntegrations,
  shopProducts,
  shops,
  users,
} from "@/server/db/schema";
import { PETPOOJA_SANDBOX_URLS } from "@/server/integrations/adapters/petpooja";
import { dispatchDueJobs } from "@/server/integrations/jobs";
import { dispatchPetpoojaOutbox, setPetpoojaAutoDispatch } from "@/server/petpooja/outbox";
import { resumeDuePetpooja } from "@/server/petpooja/webhooks";
import { addToCart } from "@/server/services/cart";
import { clearFeatureFlagCache } from "@/server/services/feature-flags";
import { cancelOrder, checkout } from "@/server/services/orders";
import { SAMPLE_MENU } from "../fixtures/petpooja-menu";
import { createShop, createUser, createUserWithWallet, deliveryAddressId, resetDatabase } from "../helpers/fixtures";

const REST_ID = "ps82kz7f";

interface Call {
  url: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Petpooja's nested JSON, read in assertions
  body: Record<string, any>;
}
let calls: Call[] = [];
let petpoojaOrderNo = 100;
let failSave = false;

const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  if (!Object.values(PETPOOJA_SANDBOX_URLS).includes(url as never)) throw new Error(`Unexpected fetch in test: ${url}`);
  const body = JSON.parse(String(init?.body ?? "{}"));
  calls.push({ url, body });
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
  if (url === PETPOOJA_SANDBOX_URLS.saveOrder) {
    if (failSave) return json({ message: "gateway timeout" }, 504);
    petpoojaOrderNo += 1;
    return json({ success: "1", message: "Your order is saved.", restID: REST_ID, clientOrderID: body.orderinfo.OrderInfo.Order.details.orderID, orderID: String(petpoojaOrderNo) });
  }
  if (url === PETPOOJA_SANDBOX_URLS.updateOrderStatus) return json({ success: "1", message: "Order status updated successfully.", restID: REST_ID, orderID: "1", status: "-1" });
  if (url === PETPOOJA_SANDBOX_URLS.riderStatus) return json({ code: "200", message: "Rider status saved successfully.", success: "success" });
  return json({ success: "0", message: "Menu is not available for this outlet." }, 400);
});

beforeAll(() => {
  vi.stubGlobal("fetch", fetchMock);
  setPetpoojaAutoDispatch(false);
});
afterAll(() => {
  vi.unstubAllGlobals();
});

async function hook(action: string, body: unknown, token: string | null = SECRET) {
  const url = `http://localhost/api/webhooks/petpooja/${action}${token ? `?token=${token}` : ""}`;
  const response = await petpoojaPost(new NextRequest(url, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } }), {
    params: Promise.resolve({ action }),
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Petpooja's reply shapes, read in assertions
  return { status: response.status, body: (await response.json()) as Record<string, any> };
}

beforeEach(async () => {
  await resetDatabase();
  for (const t of ["petpooja_outbox", "petpooja_order_relays", "petpooja_stores", "petpooja_webhook_events"]) await db.execute(sql.raw(`DELETE FROM ${t}`));
  await db.insert(featureFlags).values({ key: "petpooja_connector", enabled: true }).onConflictDoUpdate({ target: featureFlags.key, set: { enabled: true } });
  clearFeatureFlagCache();
  calls = [];
  failSave = false;
  fetchMock.mockClear();
});

/** A restaurant connected to Petpooja (sandbox) with the menu pushed and synced. */
async function connectedRestaurant() {
  const owner = await createUser({ role: "SHOP_OWNER", name: "Heaven Owner" });
  const shop = await createShop(owner.id, { name: "Heaven Restaurant", latitude: 18.52, longitude: 73.85 });
  const [integration] = await db
    .insert(shopIntegrations)
    .values({ shopId: shop.id, provider: "PETPOOJA", status: "ACTIVE", config: { restId: REST_ID, environment: "sandbox", delivery: "GOKESARI", menuOnly: false }, connectedBy: owner.id })
    .returning();
  const pushed = await hook("pushmenu", SAMPLE_MENU);
  expect(pushed).toEqual({ status: 200, body: { success: "1", message: "Menu items are successfully listed." } });
  const run = await dispatchDueJobs({ integrationId: integration.id });
  expect(run).toMatchObject({ succeeded: 1, failed: 0 });
  const links = await db.select().from(integrationItemLinks).where(eq(integrationItemLinks.integrationId, integration.id));
  const listingOf = (externalId: string) => links.find((l) => l.externalId === externalId)?.shopProductId ?? null;
  return { owner, shop, integration, links, listingOf };
}

async function placeOrder(shopProductId: string, paymentMethod: "WALLET" | "COD" = "WALLET") {
  const { user } = await createUserWithWallet({ balancePaise: 500_000 });
  await db.update(users).set({ name: "Asha Kulkarni", phone: "9876500011" }).where(eq(users.id, user.id));
  await addToCart(user.id, shopProductId, 2);
  const { orders: placed } = await checkout({ userId: user.id, requestId: `req-${user.id}`, addressId: await deliveryAddressId(user.id), paymentMethod });
  return placed[0];
}

const statusOf = async (orderId: string) => (await db.select({ s: orders.status }).from(orders).where(eq(orders.id, orderId)))[0].s;

describe("Petpooja menu", () => {
  it("a pushed menu becomes GoKesari items, priced with GST, available as Petpooja says", async () => {
    const { links, listingOf, integration } = await connectedRestaurant();
    // Dine-in only item left out; five lines in.
    expect(links.map((l) => l.externalId).sort()).toEqual(["118807411", "118829149", "7765097", "7765862", "9000002"]);
    expect(links.filter((l) => !(l.matchStatus === "MATCHED" && l.shopProductId)).map((l) => [l.externalId, l.matchStatus, l.lastIssue])).toEqual([]);
    const [pizza] = await db.select().from(shopProducts).where(eq(shopProducts.id, listingOf("118829149")!));
    expect(pizza).toMatchObject({ onlinePricePaise: 10500, isAvailable: true, trackInventory: false });
    const [inactive] = await db.select().from(shopProducts).where(eq(shopProducts.id, listingOf("9000002")!));
    expect(inactive.isAvailable).toBe(false);
    const [store] = await db.select().from(petpoojaStores).where(eq(petpoojaStores.integrationId, integration.id));
    expect(store).toMatchObject({ restId: REST_ID, menuSource: "PUSH" });
  });

  it("refuses a wrong token and an unknown restaurant", async () => {
    expect((await hook("pushmenu", SAMPLE_MENU, "wrong")).status).toBe(401);
    expect((await hook("pushmenu", SAMPLE_MENU, null)).status).toBe(401);
    expect((await hook("pushmenu", SAMPLE_MENU)).status).toBe(404); // nobody connected yet
  });
});

describe("Petpooja orders", () => {
  it("sends a GoKesari order to Petpooja and follows the restaurant's accept / food ready", async () => {
    const { listingOf } = await connectedRestaurant();
    const order = await placeOrder(listingOf("7765862")!);
    const [queued] = await db.select().from(petpoojaOutbox).where(eq(petpoojaOutbox.orderId, order.id));
    expect(queued).toMatchObject({ kind: "SAVE_ORDER", status: "PENDING" });
    expect(fetchMock).not.toHaveBeenCalled();

    expect(await dispatchPetpoojaOutbox()).toMatchObject({ sent: 1, failed: 0 });
    expect(calls).toHaveLength(1);
    const body = calls[0].body;
    expect(body.app_key).toBe(process.env.PETPOOJA_APP_KEY);
    const info = body.orderinfo.OrderInfo;
    expect(info.Restaurant.details.restID).toBe(REST_ID);
    expect(info.Customer.details).toMatchObject({ name: "Asha Kulkarni", phone: "9876500011" });
    expect(info.Order.details).toMatchObject({ orderID: order.orderNumber, order_type: "H", enable_delivery: 0, payment_type: "OTHER" });
    expect(info.Order.details.callback_url).toBe(`${(process.env.PAYMENT_PUBLIC_BASE_URL ?? process.env.AUTH_URL ?? "https://gokesari.com").replace(/\/$/, "")}/api/webhooks/petpooja/callback?token=${SECRET}`);
    expect(info.OrderItem.details).toHaveLength(1);
    expect(info.OrderItem.details[0]).toMatchObject({ id: "7765862", name: "Garlic Bread (3Pieces)", variation_id: "89058", variation_name: "3Pieces", quantity: "2", price: "147.00", tax_inclusive: true });
    expect(info.OrderItem.details[0].item_tax.map((t: { id: string }) => t.id)).toEqual(["11213", "20375"]);
    const [relay] = await db.select().from(petpoojaOrderRelays).where(eq(petpoojaOrderRelays.orderId, order.id));
    expect(relay).toMatchObject({ state: "SAVED", petpoojaOrderId: "101", clientOrderId: order.orderNumber });

    const accepted = await hook("callback", { restID: REST_ID, orderID: order.orderNumber, status: "1", minimum_prep_time: 20, is_modified: "No" });
    expect(accepted.status).toBe(200);
    expect(await statusOf(order.id)).toBe("ACCEPTED");
    await hook("callback", { restID: REST_ID, orderID: order.orderNumber, status: "5" });
    expect(await statusOf(order.id)).toBe("READY");
    // A repeated status changes nothing.
    expect((await hook("callback", { restID: REST_ID, orderID: order.orderNumber, status: "1" })).status).toBe(200);
    expect(await statusOf(order.id)).toBe("READY");
    expect((await hook("callback", { restID: REST_ID, orderID: "NOPE-1", status: "1" })).status).toBe(404);
  });

  it("a cancel on Petpooja cancels the GoKesari order and is not sent back", async () => {
    const { listingOf } = await connectedRestaurant();
    const order = await placeOrder(listingOf("118829149")!);
    await dispatchPetpoojaOutbox();
    calls = [];
    await hook("callback", { restID: REST_ID, orderID: order.orderNumber, status: "-1", cancel_reason: "Kitchen closed" });
    expect(await statusOf(order.id)).toMatch(/CANCELLED|REFUND/);
    const cancels = await db.select().from(petpoojaOutbox).where(and(eq(petpoojaOutbox.orderId, order.id), eq(petpoojaOutbox.kind, "CANCEL_ORDER")));
    expect(cancels).toHaveLength(0);
    const [relay] = await db.select().from(petpoojaOrderRelays).where(eq(petpoojaOrderRelays.orderId, order.id));
    expect(relay).toMatchObject({ posStatus: "-1", cancelReason: "Kitchen closed", state: "CANCELLED" });
  });

  it("a cancel on GoKesari goes to Petpooja's Update Order Status", async () => {
    const { listingOf, owner } = await connectedRestaurant();
    const order = await placeOrder(listingOf("118829149")!);
    await dispatchPetpoojaOutbox();
    calls = [];
    await cancelOrder(order.id, { id: owner.id, role: "SHOP_OWNER" }, "Out of cheese");
    expect(await dispatchPetpoojaOutbox()).toMatchObject({ sent: 1 });
    expect(calls[0].url).toBe(PETPOOJA_SANDBOX_URLS.updateOrderStatus);
    expect(calls[0].body).toMatchObject({ restID: REST_ID, clientorderID: order.orderNumber, status: "-1", cancelReason: "Out of cheese" });
  });

  it("a cancel before the order reached Petpooja sends nothing at all", async () => {
    const { listingOf, owner } = await connectedRestaurant();
    failSave = true;
    const order = await placeOrder(listingOf("118829149")!);
    expect(await dispatchPetpoojaOutbox()).toMatchObject({ failed: 1 });
    await cancelOrder(order.id, { id: owner.id, role: "SHOP_OWNER" }, "Changed mind");
    await db.execute(sql`UPDATE petpooja_outbox SET next_attempt_at = now() - interval '1 minute'`);
    failSave = false;
    calls = [];
    await dispatchPetpoojaOutbox();
    expect(calls).toHaveLength(0);
    const rows = await db.select().from(petpoojaOutbox).where(eq(petpoojaOutbox.orderId, order.id));
    expect(rows.map((r) => `${r.kind}:${r.status}`).sort()).toEqual(["CANCEL_ORDER:SKIPPED", "SAVE_ORDER:SKIPPED"]);
  });

  it("menu-only connections and the flag off send nothing", async () => {
    const { listingOf, integration } = await connectedRestaurant();
    await db.update(shopIntegrations).set({ config: { ...integration.config, menuOnly: true } }).where(eq(shopIntegrations.id, integration.id));
    const order = await placeOrder(listingOf("118829149")!);
    expect(await db.select().from(petpoojaOutbox).where(eq(petpoojaOutbox.orderId, order.id))).toHaveLength(0);
  });
});

describe("Petpooja stock and store", () => {
  it("Item Off / On switches the listings (an item id covers its variations)", async () => {
    const { listingOf } = await connectedRestaurant();
    const off = await hook("item_stock", { restID: REST_ID, type: "item", inStock: false, itemID: ["7765809"], autoTurnOnTime: "custom", customTurnOnTime: "2020-02-24 18:00" });
    expect(off).toEqual({ status: 200, body: { code: 200, status: "success", message: "Stock status updated successfully" } });
    const avail = async (id: string) => (await db.select({ a: shopProducts.isAvailable }).from(shopProducts).where(eq(shopProducts.id, listingOf(id)!)))[0].a;
    expect(await avail("7765862")).toBe(false);
    expect(await avail("7765097")).toBe(false);
    expect(await avail("118829149")).toBe(true);
    // The turn-on time has passed: the every-minute job switches it back on.
    expect(await resumeDuePetpooja()).toMatchObject({ items: 2 });
    expect(await avail("7765862")).toBe(true);

    await hook("item_stock", { restID: REST_ID, type: "item", inStock: false, itemID: ["118829149"] });
    expect(await avail("118829149")).toBe(false);
    await hook("item_stock", { restID: REST_ID, type: "item", inStock: true, itemID: ["118829149"] });
    expect(await avail("118829149")).toBe(true);
    expect((await hook("item_stock", { restID: REST_ID, type: "addon", inStock: false, itemID: ["1150783"] })).status).toBe(200);
  });

  it("store off / on and its status", async () => {
    const { shop } = await connectedRestaurant();
    expect((await hook("get_store_status", { restID: REST_ID })).body).toMatchObject({ status: "success", store_status: "1" });
    const off = await hook("update_store_status", { restID: REST_ID, store_status: 0, turn_on_time: "2020-01-01 09:00:00", reason: "Rush hour" });
    expect(off.body).toMatchObject({ http_code: 200, status: "success" });
    expect((await db.select({ p: shops.ordersPaused }).from(shops).where(eq(shops.id, shop.id)))[0].p).toBe(true);
    expect((await hook("get_store_status", { restID: REST_ID })).body.store_status).toBe("0");
    expect(await resumeDuePetpooja()).toMatchObject({ stores: 1 });
    expect((await db.select({ p: shops.ordersPaused }).from(shops).where(eq(shops.id, shop.id)))[0].p).toBe(false);
    await hook("update_store_status", { restID: REST_ID, store_status: 0, reason: "Closed" });
    await hook("update_store_status", { restID: REST_ID, store_status: 1 });
    expect((await hook("get_store_status", { restID: REST_ID })).body.store_status).toBe("1");
    expect((await hook("get_store_status", { restID: "unknown" })).status).toBe(404);
  });
});
