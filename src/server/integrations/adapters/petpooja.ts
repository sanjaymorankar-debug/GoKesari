/**
 * Petpooja POS adapter (10-Dec-2026; docs/petpooja-2026-12/README.md, from Petpooja's
 * "Online Ordering APIs v2.1.0"). GoKesari is the online-ordering aggregator; the restaurant runs Petpooja.
 *
 * Menu (this adapter, through the ordinary item sync):
 *   Fetch Menu  POST <fetch url>, headers app-key / app-secret / access-token, body { restID }
 *   Push Menu   Petpooja POSTs the whole menu to /api/webhooks/petpooja/pushmenu after every change
 *               (stored in petpooja_stores, then an item sync runs on it).
 *   Every item becomes a GoKesari item; an item with variations becomes one item per variation
 *   ("Garlic Bread (3Pieces)", the variation's own item id), which is what Save Order expects back.
 *   Add-ons are not offered on GoKesari yet. Prices: Petpooja's price, plus its taxes when the item is
 *   not tax-inclusive (GoKesari prices always include GST); markup_price, when higher, is the MRP.
 *
 * Orders, status, stock and store on/off are in src/server/petpooja/.
 */
import { and, eq } from "drizzle-orm";
import { z } from "zod";

import { getEnv } from "@/lib/env";
import { db } from "@/server/db";
import { integrationItemLinks, petpoojaStores, shopProducts, type ShopIntegration } from "@/server/db/schema";
import type { CanonicalItem } from "../canonical";
import { IntegrationError } from "../errors";
import type { AdapterContext, ApiAdapter } from "../types";

/** DEV addresses from Petpooja's document; production addresses come with the live keys (env). */
export const PETPOOJA_SANDBOX_URLS = {
  fetchMenu: "https://qle1yy2ydc.execute-api.ap-southeast-1.amazonaws.com/V1/mapped_restaurant_menus",
  saveOrder: "https://47pfzh5sf2.execute-api.ap-southeast-1.amazonaws.com/V1/save_order",
  updateOrderStatus: "https://qle1yy2ydc.execute-api.ap-southeast-1.amazonaws.com/V1/update_order_status",
  riderStatus: "https://qle1yy2ydc.execute-api.ap-southeast-1.amazonaws.com/V1/rider_status_update",
} as const;
export type PetpoojaCall = keyof typeof PETPOOJA_SANDBOX_URLS;

export const petpoojaConfigSchema = z.object({
  /** Petpooja's restaurant mapping id (restID), given by Petpooja when the outlet is mapped to GoKesari. */
  restId: z.string().trim().min(1).max(60),
  /** Petpooja's test system (DEV addresses) or the live one. */
  environment: z.enum(["production", "sandbox"]).default("production"),
  /** Who delivers: a GoKesari rider (Petpooja enable_delivery 0) or the restaurant's own (1). */
  delivery: z.enum(["GOKESARI", "RESTAURANT"]).default("GOKESARI"),
  /** Menu sync only: GoKesari orders are not sent to Petpooja (the shop takes them on GoKesari). */
  menuOnly: z.boolean().default(false),
});
export type PetpoojaConfig = z.infer<typeof petpoojaConfigSchema>;

/** Optional per restaurant: GoKesari's aggregator keys (env) are used when these are empty. */
export const petpoojaCredentialsSchema = z.object({
  appKey: z.string().trim().min(8).max(200).optional(),
  appSecret: z.string().trim().min(8).max(200).optional(),
  accessToken: z.string().trim().min(8).max(200).optional(),
});

export interface PetpoojaKeys {
  appKey: string;
  appSecret: string;
  accessToken: string;
}

export function petpoojaKeys(credentials: Record<string, unknown>): PetpoojaKeys {
  const c = petpoojaCredentialsSchema.safeParse(credentials);
  const own = c.success ? c.data : {};
  const env = getEnv();
  const keys = {
    appKey: own.appKey ?? env.PETPOOJA_APP_KEY ?? "",
    appSecret: own.appSecret ?? env.PETPOOJA_APP_SECRET ?? "",
    accessToken: own.accessToken ?? env.PETPOOJA_ACCESS_TOKEN ?? "",
  };
  if (!keys.appKey || !keys.appSecret || !keys.accessToken) {
    throw new IntegrationError("NOT_CONFIGURED", "Petpooja keys (app key, app secret, access token) are not set up yet.", { retryable: false });
  }
  return keys;
}

export function petpoojaUrl(call: PetpoojaCall, environment: PetpoojaConfig["environment"]): string {
  if (environment === "sandbox") return PETPOOJA_SANDBOX_URLS[call];
  const env = getEnv();
  const url = {
    fetchMenu: env.PETPOOJA_FETCH_MENU_URL,
    saveOrder: env.PETPOOJA_SAVE_ORDER_URL,
    updateOrderStatus: env.PETPOOJA_UPDATE_ORDER_STATUS_URL,
    riderStatus: env.PETPOOJA_RIDER_STATUS_URL,
  }[call];
  if (!url) throw new IntegrationError("NOT_CONFIGURED", `Petpooja's live address for ${call} is not set up yet (PETPOOJA_* on the server).`, { retryable: false });
  return url;
}

/** Keys never leave in logs. */
export function withoutKeys(body: Record<string, unknown>): Record<string, unknown> {
  const rest = { ...body };
  delete rest.app_key;
  delete rest.app_secret;
  delete rest.access_token;
  return rest;
}

/** One POST to Petpooja. Petpooja answers { success: "1" | "0", message, … } (rider status: code "200"). */
export async function petpoojaPost(
  fetchFn: typeof fetch,
  url: string,
  body: Record<string, unknown>,
  headers: Record<string, string> = {},
): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await fetchFn(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json", "User-Agent": "GoKesari-Integration/1", ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
      redirect: "error",
    });
  } catch (error) {
    throw new IntegrationError("UNREACHABLE", `Petpooja: ${String(error)}`);
  }
  const text = await response.text();
  if (response.status === 401 || response.status === 403) throw new IntegrationError("AUTH_FAILED", `Petpooja: HTTP ${response.status} ${text.slice(0, 200)}`);
  if (response.status === 429) throw new IntegrationError("RATE_LIMITED", "Petpooja");
  if (response.status >= 500) throw new IntegrationError("UNREACHABLE", `Petpooja: HTTP ${response.status} ${text.slice(0, 200)}`);
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new IntegrationError("REJECTED", `Petpooja: not a JSON reply (HTTP ${response.status}): ${text.slice(0, 200)}`);
  }
  const ok = String(parsed.success ?? "") === "1" || String(parsed.success ?? "") === "success" || String(parsed.code ?? "") === "200";
  if (!ok) {
    const message = String(parsed.message ?? `HTTP ${response.status}`);
    const detail = parsed.validation_errors ? ` ${JSON.stringify(parsed.validation_errors).slice(0, 300)}` : "";
    const code = parsed.errorCode ? ` [${String(parsed.errorCode)}]` : "";
    if (/token|app.?key|app.?secret|unauthori[sz]ed|invalid (key|credential)/i.test(message)) throw new IntegrationError("AUTH_FAILED", `Petpooja: ${message}`);
    throw new IntegrationError("REJECTED", `Petpooja: ${message}${code}${detail}`, { retryable: false });
  }
  return parsed;
}

/* ------------------------------------------------------------- the menu */

interface PpTax {
  taxid?: string;
  taxname?: string;
  tax?: string | number;
  taxtype?: string | number;
  tax_ordertype?: string;
  active?: string | number;
}
interface PpVariation {
  id?: string;
  variationid?: string;
  name?: string;
  groupname?: string;
  price?: string | number;
  markup_price?: string | number;
  active?: string | number;
}
interface PpItem {
  itemid?: string;
  itemname?: string;
  itemallowvariation?: string | number;
  item_categoryid?: string;
  item_ordertype?: string;
  in_stock?: string | number;
  price?: string | number;
  markup_price?: string | number;
  active?: string | number;
  item_tax?: string;
  tax_inclusive?: boolean | string;
  ignore_taxes?: string | number;
  item_attributeid?: string;
  variation?: PpVariation[];
}

/** One sellable line of the menu: an item, or one variation of an item. */
export interface MenuEntry {
  /** Save Order's OrderItem.id: the item id, or the variation's item id. */
  externalId: string;
  itemId: string;
  name: string;
  variationId: string | null;
  variationName: string | null;
  /** Petpooja's price, as Petpooja keeps it (rupees). */
  price: number;
  markupPrice: number | null;
  taxInclusive: boolean;
  /** Active percentage taxes on this item for delivery orders: [{ id, name, percent }]. */
  taxes: { id: string; name: string; percent: number }[];
  available: boolean;
  /** Petpooja serves it for delivery / parcel (item_ordertype has 1 or 2). */
  onlineOrderType: boolean;
}

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : Number(String(v).replace(/[₹,\s]/g, ""));
  return Number.isFinite(n) ? n : null;
};
const on = (v: unknown) => String(v ?? "1") === "1" || v === true;

/** The menu's lines, keyed by Save Order item id. Inactive items stay in, marked unavailable. */
export function indexMenu(menu: Record<string, unknown>): Map<string, MenuEntry> {
  const taxes = new Map<string, PpTax>();
  for (const t of (Array.isArray(menu.taxes) ? menu.taxes : []) as PpTax[]) if (t.taxid) taxes.set(String(t.taxid), t);
  const out = new Map<string, MenuEntry>();
  for (const it of (Array.isArray(menu.items) ? menu.items : []) as PpItem[]) {
    const itemId = it.itemid ? String(it.itemid) : "";
    const name = (it.itemname ?? "").trim();
    if (!itemId || !name) continue;
    const ignoreTaxes = String(it.ignore_taxes ?? "0") === "1";
    const itemTaxes = ignoreTaxes
      ? []
      : String(it.item_tax ?? "")
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
          .map((id) => taxes.get(id))
          .filter((t): t is PpTax => Boolean(t) && on(t!.active) && String(t!.taxtype ?? "1") === "1")
          .filter((t) => !t.tax_ordertype || t.tax_ordertype.split(",").map((s) => s.trim()).includes("1"))
          .map((t) => ({ id: String(t.taxid), name: String(t.taxname ?? "Tax"), percent: num(t.tax) ?? 0 }));
    const taxInclusive = it.tax_inclusive === true || String(it.tax_inclusive) === "true" || String(it.tax_inclusive) === "1";
    const itemOn = on(it.active) && String(it.in_stock ?? "2") !== "0" && String(it.in_stock ?? "2") !== "1";
    const types = String(it.item_ordertype ?? "1,2,3").split(",").map((s) => s.trim());
    const onlineOrderType = types.includes("1") || types.includes("2");
    const variations = String(it.itemallowvariation ?? "0") === "1" && Array.isArray(it.variation) ? it.variation : [];
    if (variations.length === 0) {
      const price = num(it.price);
      if (price == null) continue;
      out.set(itemId, {
        externalId: itemId,
        itemId,
        name,
        variationId: null,
        variationName: null,
        price,
        markupPrice: num(it.markup_price),
        taxInclusive,
        taxes: itemTaxes,
        available: itemOn,
        onlineOrderType,
      });
      continue;
    }
    for (const v of variations) {
      const vid = v.id ? String(v.id) : "";
      const price = num(v.price);
      if (!vid || price == null) continue;
      const vname = (v.name ?? "").trim();
      out.set(vid, {
        externalId: vid,
        itemId,
        name: vname ? `${name} (${vname})` : name,
        variationId: v.variationid ? String(v.variationid) : null,
        variationName: vname || null,
        price,
        markupPrice: num(v.markup_price),
        taxInclusive,
        taxes: itemTaxes,
        available: itemOn && on(v.active),
        onlineOrderType,
      });
    }
  }
  return out;
}

const totalPercent = (e: MenuEntry) => e.taxes.reduce((s, t) => s + t.percent, 0);

/** GoKesari's price for a line: always including GST. */
export function priceInclGstPaise(e: MenuEntry): number {
  const base = Math.round(e.price * 100);
  return e.taxInclusive ? base : Math.round(base * (1 + totalPercent(e) / 100));
}

/** The menu → GoKesari's item format. Lines Petpooja does not sell for delivery / parcel are left out. */
export function menuToCanonicalItems(menu: Record<string, unknown>): CanonicalItem[] {
  const items: CanonicalItem[] = [];
  for (const e of indexMenu(menu).values()) {
    if (!e.onlineOrderType) continue;
    const price = priceInclGstPaise(e);
    if (price <= 0) continue;
    const markup = e.markupPrice != null ? Math.round((e.taxInclusive ? e.markupPrice : e.markupPrice * (1 + totalPercent(e) / 100)) * 100) : null;
    const rate = Math.round(totalPercent(e) * 100);
    items.push({
      externalId: e.externalId,
      name: e.name.slice(0, 300),
      sku: null,
      barcode: null,
      unit: null,
      // A kitchen does not count plates: no stock number (the listing is "in stock, no count");
      // availability follows Petpooja's active / in_stock / Item Off (applyPetpoojaAvailability).
      stock: null,
      pricePaise: price,
      mrpPaise: markup != null && markup > price ? markup : null,
      costPaise: null,
      hsn: null,
      gstRateBp: rate > 0 && rate <= 10_000 ? rate : null,
    });
  }
  return items;
}

/** The restaurant in a menu: its restaurantid and menusharingcode (either may be the restID). */
export function menuRestaurantIds(menu: Record<string, unknown>): string[] {
  const ids: string[] = [];
  for (const r of (Array.isArray(menu.restaurants) ? menu.restaurants : []) as { restaurantid?: unknown; details?: { menusharingcode?: unknown } }[]) {
    if (r.restaurantid) ids.push(String(r.restaurantid));
    if (r.details?.menusharingcode) ids.push(String(r.details.menusharingcode));
  }
  return ids;
}

/* --------------------------------------------------------------- calls */

/** A pushed menu this recent is used as it is (the item sync it started runs on it). */
const PUSHED_MENU_FRESH_MS = 15 * 60_000;

export async function saveMenu(integration: ShopIntegration, restId: string, menu: Record<string, unknown>, source: "PUSH" | "FETCH"): Promise<void> {
  const now = new Date();
  await db
    .insert(petpoojaStores)
    .values({ integrationId: integration.id, shopId: integration.shopId, restId, menu, menuReceivedAt: now, menuSource: source, updatedAt: now })
    .onConflictDoUpdate({ target: petpoojaStores.integrationId, set: { restId, menu, menuReceivedAt: now, menuSource: source, updatedAt: now } });
}

export async function fetchMenu(ctx: AdapterContext): Promise<Record<string, unknown>> {
  const config = petpoojaConfigSchema.parse(ctx.config);
  const keys = petpoojaKeys(ctx.credentials);
  const menu = await petpoojaPost(
    ctx.fetch,
    petpoojaUrl("fetchMenu", config.environment),
    { restID: config.restId },
    { "app-key": keys.appKey, "app-secret": keys.appSecret, "access-token": keys.accessToken },
  );
  if (!Array.isArray(menu.items)) throw new IntegrationError("REJECTED", "Petpooja sent no menu items.", { retryable: false });
  return menu;
}

async function readMenu(ctx: AdapterContext): Promise<Record<string, unknown>> {
  const config = petpoojaConfigSchema.parse(ctx.config);
  const [store] = await db.select().from(petpoojaStores).where(eq(petpoojaStores.integrationId, ctx.integration.id));
  const pushed = store?.menu && store.menuSource === "PUSH" && store.menuReceivedAt && Date.now() - store.menuReceivedAt.getTime() < PUSHED_MENU_FRESH_MS;
  if (pushed) return store!.menu!;
  try {
    const menu = await fetchMenu(ctx);
    await saveMenu(ctx.integration, config.restId, menu, "FETCH");
    return menu;
  } catch (error) {
    // No live Fetch Menu address (Petpooja may push only): the last pushed menu still serves.
    if (store?.menu && error instanceof IntegrationError && error.code === "NOT_CONFIGURED") return store.menu;
    throw error;
  }
}

/**
 * After an item sync: each linked listing follows Petpooja's availability (active, in_stock, Item Off) and
 * counts no stock — a kitchen sells until it switches the item off.
 */
export async function applyPetpoojaAvailability(integration: ShopIntegration): Promise<number> {
  const [store] = await db.select().from(petpoojaStores).where(eq(petpoojaStores.integrationId, integration.id));
  if (!store?.menu) return 0;
  const menu = indexMenu(store.menu);
  const off = new Set(store.offItemIds);
  const links = await db
    .select({ externalId: integrationItemLinks.externalId, shopProductId: integrationItemLinks.shopProductId })
    .from(integrationItemLinks)
    .where(and(eq(integrationItemLinks.integrationId, integration.id), eq(integrationItemLinks.matchStatus, "MATCHED")));
  let changed = 0;
  for (const link of links) {
    if (!link.shopProductId) continue;
    const entry = menu.get(link.externalId);
    if (!entry) continue;
    const available = entry.available && !off.has(entry.externalId) && !off.has(entry.itemId);
    const rows = await db
      .update(shopProducts)
      .set({ isAvailable: available, trackInventory: false, stockPending: false, updatedAt: new Date() })
      .where(eq(shopProducts.id, link.shopProductId))
      .returning({ id: shopProducts.id });
    changed += rows.length;
  }
  return changed;
}

const notSupported = async (): Promise<never> => {
  throw new IntegrationError("REJECTED", "Petpooja takes GoKesari's orders, not invoices: the restaurant bills each order in Petpooja.", { retryable: false });
};

export const petpoojaAdapter: ApiAdapter = {
  provider: "PETPOOJA",
  transport: "API",
  label: "Petpooja (restaurant POS)",
  description:
    "Restaurants on Petpooja. Enter your Petpooja restaurant ID (ask Petpooja to map your outlet to GoKesari). Your menu comes in from Petpooja, every GoKesari order appears on your Petpooja screen to accept, and accept / food ready / cancel, items out of stock and store on / off come back to GoKesari by themselves.",
  configSchema: petpoojaConfigSchema,
  credentialsSchema: petpoojaCredentialsSchema,
  pushSupported: false,
  // Petpooja pushes the menu after every change; this is the safety net.
  pollMinutes: 360,
  oneProductPerItem: true,
  async testConnection(ctx) {
    const menu = await fetchMenu(ctx);
    await saveMenu(ctx.integration, petpoojaConfigSchema.parse(ctx.config).restId, menu, "FETCH");
    return `Connected to Petpooja: ${indexMenu(menu).size} item(s) on the menu.`;
  },
  async pullItems(ctx) {
    return menuToCanonicalItems(await readMenu(ctx));
  },
  afterPull: applyPetpoojaAvailability,
  pushInvoice: notSupported,
  pushCreditNote: notSupported,
};
