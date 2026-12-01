/**
 * File adapters (Module 2): software without a confirmed public API —
 * myBillBook, Vyapar, Busy, Marg, Shoper 9 — and a generic one for any other software. The shop
 * uploads its item export (Excel or CSV); a column-mapping screen ties its
 * columns to GoKesari's fields (presets below are only first guesses); and the
 * shop downloads its GoKesari sales, credit notes and stock-out as files.
 *
 * The presets are NOT confirmed against real exports from myBillBook or
 * Vyapar yet (pending action P1, MODULE2 doc) — the mapping screen always
 * shows the guess for the shop to correct, and the shop's last mapping is
 * remembered. When either software publishes an API, its adapter becomes an
 * ApiAdapter with the same provider key; nothing else changes.
 */
import { z } from "zod";

import type { FileAdapter, FileItemField } from "../types";

const COMMON: Partial<Record<FileItemField, string[]>> = {
  name: ["item name", "product name", "name", "item", "product", "description"],
  sku: ["item code", "sku", "product code", "code"],
  barcode: ["barcode", "bar code", "ean", "gtin", "upc"],
  unit: ["unit", "uom", "primary unit", "base unit"],
  stock: ["stock", "current stock", "stock quantity", "quantity", "qty", "closing stock", "stock qty", "opening stock"],
  price: ["sale price", "selling price", "sales price", "price", "rate"],
  mrp: ["mrp", "m.r.p", "m.r.p.", "max retail price", "maximum retail price"],
  cost: ["purchase price", "purchase rate", "pur. price", "pur price", "pur. rate", "pur rate", "cost price", "cost", "wholesale price", "wholesale rate", "landing cost", "landing price", "buying price", "standard cost", "p.rate", "prate"],
  hsn: ["hsn", "hsn code", "hsn/sac", "hsn / sac", "hsn_code"],
  gstRate: ["gst", "gst %", "gst rate", "gst rate (%)", "tax rate", "tax %", "tax"],
};

const empty = z.object({}) as unknown as z.ZodType<Record<string, unknown>>;

export const genericFileAdapter: FileAdapter = {
  provider: "GENERIC_FILE",
  transport: "FILE",
  label: "Other software (Excel / CSV)",
  description: "Any software that can export items to Excel or CSV. You match its columns once; GoKesari remembers.",
  configSchema: empty,
  credentialsSchema: empty,
  itemColumns: COMMON,
  presetConfirmed: false,
};

export const myBillBookAdapter: FileAdapter = {
  ...genericFileAdapter,
  provider: "MYBILLBOOK",
  label: "myBillBook",
  description: "Export your items from myBillBook to Excel and upload them here; download your GoKesari sales to import into myBillBook.",
  itemColumns: { ...COMMON, sku: ["item code", ...(COMMON.sku ?? [])], price: ["sales price", ...(COMMON.price ?? [])] },
};

export const vyaparAdapter: FileAdapter = {
  ...genericFileAdapter,
  provider: "VYAPAR",
  label: "Vyapar",
  description: "Export your items from Vyapar to Excel and upload them here; download your GoKesari sales to import into Vyapar.",
  itemColumns: { ...COMMON, sku: ["item code", ...(COMMON.sku ?? [])], price: ["sale price", ...(COMMON.price ?? [])] },
};

/**
 * Busy and Marg ERP (30-Nov-2026): no public API for shops, so they sync by their Excel item export.
 * Headings from their item masters as in billing v2's import layouts (src/server/sync/formats.ts).
 */
export const busyAdapter: FileAdapter = {
  ...genericFileAdapter,
  provider: "BUSY",
  label: "Busy",
  description: "Export your Item Master from Busy to Excel and upload it here; download your GoKesari sales to import into Busy.",
  itemColumns: {
    ...COMMON,
    sku: ["alias", ...(COMMON.sku ?? [])],
    unit: ["main unit", ...(COMMON.unit ?? [])],
    stock: ["op. stock (qty)", "cl. stock", "closing stock (qty)", ...(COMMON.stock ?? [])],
    price: ["sale price", ...(COMMON.price ?? [])],
    hsn: ["hsn code", ...(COMMON.hsn ?? [])],
    gstRate: ["tax rate (%)", ...(COMMON.gstRate ?? [])],
  },
};

export const margAdapter: FileAdapter = {
  ...genericFileAdapter,
  provider: "MARG",
  label: "Marg ERP",
  description: "Export your product list (with stock) from Marg to Excel and upload it here; download your GoKesari sales to import into Marg.",
  itemColumns: {
    ...COMMON,
    name: ["product name", ...(COMMON.name ?? [])],
    sku: ["code", ...(COMMON.sku ?? [])],
    stock: ["opening stock", "current stock", "stock", ...(COMMON.stock ?? [])],
    price: ["rate", "sale rate", ...(COMMON.price ?? [])],
    hsn: ["hsn", ...(COMMON.hsn ?? [])],
    gstRate: ["gst %", ...(COMMON.gstRate ?? [])],
  },
};

/**
 * Tally Shoper 9 (retail POS, owner 01-Dec-2026): no public API and its SQL Server database layout
 * is not published, so it syncs by its item / stock export (Excel, CSV or its "|" / tab text files).
 * Shoper calls the item code "Stock No" and keeps size / colour as separate columns; the headings
 * below are first guesses until a real export is seen (presetConfirmed stays false: the shop
 * confirms the columns on the mapping screen, and GoKesari remembers its choice).
 */
export const shoperAdapter: FileAdapter = {
  ...genericFileAdapter,
  provider: "SHOPER",
  label: "Shoper 9 (Tally retail POS)",
  description: "Export your item list with stock from Shoper 9 (Excel, CSV or text) and upload it here; download your GoKesari sales to enter in Shoper.",
  itemColumns: {
    ...COMMON,
    name: ["item description", "item desc", "stock description", "product description", ...(COMMON.name ?? [])],
    sku: ["stock no", "stock no.", "stock number", "stockno", "item code", ...(COMMON.sku ?? [])],
    stock: ["closing qty", "closing quantity", "bal qty", "balance qty", "balance quantity", "qty on hand", "stock in hand", ...(COMMON.stock ?? [])],
    price: ["selling price", "rsp", "retail selling price", "sale price", ...(COMMON.price ?? [])],
    cost: ["cost price", "landed cost", "purchase cost", ...(COMMON.cost ?? [])],
    hsn: ["hsn code", "hsn", ...(COMMON.hsn ?? [])],
    gstRate: ["tax %", "tax rate", "gst %", ...(COMMON.gstRate ?? [])],
  },
};
