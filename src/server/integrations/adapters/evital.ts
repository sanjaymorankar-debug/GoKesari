/**
 * eVitalRx adapter (shop software import, 30-Nov-2026; docs/shop-software-integration-2026-11/EVITAL.md).
 *
 * eVitalRx is a cloud pharmacy billing app (Equality Healthcare Pvt Ltd). The pharmacy buys eVitalRx's API
 * subscription and requests an API key from its eVitalRx profile; the owner pastes it on GoKesari's connect
 * screen. Item sync only (PULL): eVitalRx has no API for taking another seller's invoices, so GoKesari
 * orders stay in GoKesari and the shop bills them in eVitalRx as usual (the next pull brings the lower stock).
 *
 * Calls (docs.evitalrx.in; every call is POST with `apikey` in the body; reply envelope
 * { status_code: "1" | "0", status_message, data }):
 *   doctor/medicines/get_inventory_items   every item in the pharmacy's inventory: medicine_id, medicine_name,
 *                                          manufacturer_name, packing_size, mrp, quantity
 *   doctor/medicines/view (medicine_ids)   the pharmacy's selling price (`price`, after its discount)
 *   master/reports/stock_summary           optional, with the separate reports key: per batch PTR, landing
 *                                          price, GST %, HSN and batch stock — the purchase cost (private)
 * eVitalRx gives no barcode/GTIN in these replies, so items match by name (the owner confirms once).
 * Bodies are sent as form fields (the docs pass arrays as "stringified arrays", a form convention); to be
 * confirmed with a real key on eVitalRx's test system.
 */
import { z } from "zod";

import type { CanonicalItem } from "../canonical";
import { IntegrationError } from "../errors";
import type { AdapterContext, ApiAdapter } from "../types";

export const EVITAL_HOSTS = {
  production: "https://api.evitalrx.in/v1/",
  staging: "https://ews-staging-api-product.portal-evital.com/v1/",
} as const;

export const evitalConfigSchema = z.object({
  /** eVitalRx's own test system (their staging keys) or the real one. */
  environment: z.enum(["production", "staging"]).default("production"),
});
export const evitalCredentialsSchema = z.object({
  apiKey: z.string().trim().min(8).max(500),
  /** Optional "Master portal" reports key: brings the purchase cost (PTR / landing price), HSN and GST. */
  reportsApiKey: z.string().trim().min(8).max(500).optional(),
});

const DETAILS_CHUNK = 50;

interface Envelope<T> {
  status_code?: string | number;
  status_message?: string;
  data?: T;
}

/** One eVitalRx call. Errors are mapped to the integration catalogue. */
export async function evitalCall<T>(
  ctx: AdapterContext,
  path: string,
  fields: Record<string, string>,
  key: "apiKey" | "reportsApiKey" = "apiKey",
): Promise<T> {
  const { environment } = evitalConfigSchema.parse(ctx.config);
  const credentials = evitalCredentialsSchema.parse(ctx.credentials);
  const apikey = credentials[key];
  if (!apikey) throw new IntegrationError("NOT_CONFIGURED", `eVitalRx ${key} is missing.`);
  const url = `${EVITAL_HOSTS[environment]}${path}`;
  let response: Response;
  try {
    response = await ctx.fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json", "User-Agent": "GoKesari-Integration/1" },
      body: new URLSearchParams({ ...fields, apikey }).toString(),
      signal: AbortSignal.timeout(60_000),
      redirect: "error",
    });
  } catch (error) {
    throw new IntegrationError("UNREACHABLE", `${path}: ${String(error)}`);
  }
  const text = await response.text();
  if (response.status === 401 || response.status === 403) throw new IntegrationError("AUTH_FAILED", `${path}: HTTP ${response.status}`);
  if (response.status === 429) throw new IntegrationError("RATE_LIMITED", path);
  if (response.status >= 500) throw new IntegrationError("UNREACHABLE", `${path}: HTTP ${response.status} ${text.slice(0, 200)}`);
  let body: Envelope<T>;
  try {
    body = JSON.parse(text) as Envelope<T>;
  } catch {
    throw new IntegrationError("REJECTED", `${path}: not a JSON reply (HTTP ${response.status}): ${text.slice(0, 200)}`);
  }
  if (String(body.status_code) !== "1") {
    const message = body.status_message ?? `HTTP ${response.status}`;
    if (/api ?key|unauthori[sz]ed|invalid key|subscription|expired/i.test(message)) throw new IntegrationError("AUTH_FAILED", `${path}: ${message}`);
    throw new IntegrationError("REJECTED", `${path}: ${message}`);
  }
  return body.data as T;
}

/* ------------------------------------------------------------- parsing */

export interface EvitalInventoryItem {
  medicine_id: string | number;
  medicine_name?: string;
  manufacturer_name?: string;
  packing_size?: string;
  size?: string | number;
  mrp?: string | number;
  quantity?: string | number;
}
export interface EvitalDetail {
  medicine_id?: string | number;
  price?: string | number;
  mrp?: string | number;
}
export interface EvitalStockRow {
  medicine_id?: string | number;
  batch_stock?: string | number;
  price_to_retailer?: string | number;
  landing_price?: string | number;
  gst_percentage?: string | number;
  hsn_code?: string | number;
}
export interface EvitalStockInfo {
  costPaise: number | null;
  gstRateBp: number | null;
  hsn: string | null;
}

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : Number(String(v).replace(/[₹,\s]/g, ""));
  return Number.isFinite(n) ? n : null;
};
const toPaise = (v: unknown): number | null => {
  const n = num(v);
  return n != null && n > 0 ? Math.round(n * 100) : null;
};

/** eVitalRx replies carry the list directly or under results / result. */
export function asList<T>(data: unknown): T[] {
  if (Array.isArray(data)) return data as T[];
  if (data && typeof data === "object") {
    for (const k of ["results", "result", "items", "data"]) {
      const v = (data as Record<string, unknown>)[k];
      if (Array.isArray(v)) return v as T[];
    }
  }
  return [];
}

/** Per medicine: the stock-weighted purchase cost (landing price, else PTR), GST and HSN from the stock summary. */
export function summariseStock(rows: EvitalStockRow[]): Map<string, EvitalStockInfo> {
  const acc = new Map<string, { qty: number; value: number; fallback: number | null; gst: number | null; hsn: string | null }>();
  for (const r of rows) {
    if (r.medicine_id == null) continue;
    const id = String(r.medicine_id);
    const unitCost = toPaise(r.landing_price) ?? toPaise(r.price_to_retailer);
    const qty = Math.max(0, num(r.batch_stock) ?? 0);
    const a = acc.get(id) ?? { qty: 0, value: 0, fallback: null, gst: null, hsn: null };
    if (unitCost != null) {
      a.fallback ??= unitCost;
      if (qty > 0) {
        a.qty += qty;
        a.value += qty * unitCost;
      }
    }
    const gst = num(r.gst_percentage);
    if (gst != null && gst >= 0 && gst <= 100) a.gst ??= Math.round(gst * 100);
    const hsn = r.hsn_code != null ? String(r.hsn_code).replace(/\D/g, "").slice(0, 8) : "";
    if (hsn) a.hsn ??= hsn;
    acc.set(id, a);
  }
  return new Map([...acc].map(([id, a]) => [id, { costPaise: a.qty > 0 ? Math.round(a.value / a.qty) : a.fallback, gstRateBp: a.gst, hsn: a.hsn }]));
}

/** eVitalRx replies → GoKesari's item format. The selling price is used only when it is at or below MRP. */
export function toCanonicalItems(
  inventory: EvitalInventoryItem[],
  details: Map<string, EvitalDetail>,
  stock: Map<string, EvitalStockInfo>,
): CanonicalItem[] {
  const out: CanonicalItem[] = [];
  for (const it of inventory) {
    const name = it.medicine_name?.trim();
    if (it.medicine_id == null || !name) continue;
    const id = String(it.medicine_id);
    const d = details.get(id);
    const s = stock.get(id);
    const mrp = toPaise(it.mrp) ?? toPaise(d?.mrp);
    const price = toPaise(d?.price);
    const pack = String(it.packing_size ?? "").trim();
    out.push({
      externalId: id,
      name: (pack && !name.toLowerCase().includes(pack.toLowerCase()) ? `${name} ${pack}` : name).slice(0, 300),
      sku: null,
      barcode: null,
      unit: null,
      stock: Math.max(0, num(it.quantity) ?? 0),
      mrpPaise: mrp,
      pricePaise: price != null && (mrp == null || price <= mrp) ? price : null,
      costPaise: s?.costPaise ?? null,
      hsn: s?.hsn ?? null,
      gstRateBp: s?.gstRateBp ?? null,
    });
  }
  return out;
}

/* --------------------------------------------------------------- calls */

async function readItems(ctx: AdapterContext): Promise<CanonicalItem[]> {
  const inventory = asList<EvitalInventoryItem>(await evitalCall<unknown>(ctx, "doctor/medicines/get_inventory_items", {}));
  const ids = [...new Set(inventory.map((i) => (i.medicine_id == null ? "" : String(i.medicine_id))).filter(Boolean))];
  const details = new Map<string, EvitalDetail>();
  for (let i = 0; i < ids.length; i += DETAILS_CHUNK) {
    const chunk = ids.slice(i, i + DETAILS_CHUNK);
    const fields: Record<string, string> = chunk.length > 1 ? { medicine_ids: JSON.stringify(chunk) } : { medicine_id: chunk[0] };
    try {
      for (const d of asList<EvitalDetail>(await evitalCall<unknown>(ctx, "doctor/medicines/view", fields))) {
        if (d.medicine_id != null) details.set(String(d.medicine_id), d);
      }
    } catch (error) {
      // The selling price is extra: without it the owner is asked to set prices (GoKesari never makes one up).
      if (error instanceof IntegrationError && error.code === "AUTH_FAILED") throw error;
    }
  }
  let stock = new Map<string, EvitalStockInfo>();
  if (evitalCredentialsSchema.parse(ctx.credentials).reportsApiKey) {
    const rows = asList<EvitalStockRow>(
      await evitalCall<unknown>(ctx, "master/reports/stock_summary", { compress_repsonse: "no", item_type: "all" }, "reportsApiKey"),
    );
    stock = summariseStock(rows);
  }
  return toCanonicalItems(inventory, details, stock);
}

const notSupported = async (): Promise<never> => {
  throw new IntegrationError("REJECTED", "eVitalRx takes no invoices from another seller; bill GoKesari orders in eVitalRx as usual.", { retryable: false });
};

export const evitalAdapter: ApiAdapter = {
  provider: "EVITAL",
  transport: "API",
  label: "eVitalRx",
  description:
    "Pharmacy software. Needs eVitalRx's API subscription: request your API key in eVitalRx → Profile and paste it here. Stock, MRP and your selling price update every 30 minutes; add the reports key too for your purchase cost, GST and HSN.",
  configSchema: evitalConfigSchema,
  credentialsSchema: evitalCredentialsSchema,
  pushSupported: false,
  pollMinutes: 30,
  async testConnection(ctx) {
    const items = asList<EvitalInventoryItem>(await evitalCall<unknown>(ctx, "doctor/medicines/get_inventory_items", {}));
    return `Connected to eVitalRx: ${items.length} item(s) in your inventory.`;
  },
  pullItems: readItems,
  pushInvoice: notSupported,
  pushCreditNote: notSupported,
};
