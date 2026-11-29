/**
 * Excel goods/price upload (requirements §2.3, §6, §8, §9, §21, §24).
 *
 * The flow is deliberately two-phase:
 *
 *   validateUpload()  parse → validate every row → persist the verdict. Writes
 *                     NOTHING to shop_products. Returns a preview.
 *   applyUpload()     turn the VALID rows into price changes, routed through
 *                     the normal approval workflow.
 *
 * That split is what satisfies §21's "never partially corrupt live data": a
 * malformed sheet fails at phase one, where the only thing written is a record
 * of why it failed.
 *
 * Prices in the sheet are RUPEES (that is what a shopkeeper types); everything
 * past the parser is integer paise.
 */
import ExcelJS from "exceljs";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";

import { conflict, notFound, validationFailed } from "@/lib/errors";
import { MAX_PRICE_PAISE, MIN_PRICE_PAISE } from "@/lib/price-rules";
import { roundStock, stockQuantityProblem, type ProductKind } from "@/lib/stock-quantity";
import { db, type DbClient } from "@/server/db";
import {
  brands,
  shopListingDetails,
  excelUploadItems,
  excelUploads,
  productCategories,
  products,
  shopProducts,
  shops,
  type ExcelRowStatus,
  type ExcelUpload,
  type UserRole,
} from "@/server/db/schema";
import { AUDIT_ACTIONS, recordAudit } from "./audit";
import { appliesImmediately, submitPriceRequests } from "./price-requests";
import {
  createShopProduct,
  createProductForShop,
  findSimilarProducts,
  normaliseProductName,
  updateShopProduct,
} from "./catalogue";
import { ensureGeneralCategory, shopCarriesProductCategory } from "./product-categories";
import { getRule } from "./settings";
import { uxAuditFlags } from "@/server/ux-audit/flags";

interface Actor {
  id: string;
  role: UserRole;
}

/** §21 — bound the upload well below anything that could exhaust memory. */
/** Code defaults; the live limits are rule `uploads` (spreadsheetMaxBytes, spreadsheetMaxRows). */
export const MAX_UPLOAD_BYTES = 2 * 1024 * 1024; // 2 MB
export const MAX_ROWS = 5_000;

/** Live spreadsheet limits (rule `uploads`). */
export async function getSpreadsheetLimits(): Promise<{ maxBytes: number; maxRows: number }> {
  const rule = await getRule("uploads");
  return { maxBytes: rule.spreadsheetMaxBytes, maxRows: rule.spreadsheetMaxRows };
}

const ACCEPTED_EXTENSIONS = [".xlsx", ".xlsm"];

/** Columns the parser understands. Matching is case- and space-insensitive. */
const COLUMN_ALIASES: Record<string, string> = {
  "product id": "productCode",
  "product code": "productCode",
  code: "productCode",
  sku: "productCode",
  "product name": "productName",
  product: "productName",
  name: "productName",
  unit: "unit",
  price: "price",
  "online price": "onlinePrice",
  "offline price": "offlinePrice",
  // docs/ux-audit-2026-11: the one 12-column sheet's own headers.
  "gokesari product id": "productCode",
  "in-shop price": "offlinePrice",
  "in shop price": "offlinePrice",
  "in stock": "inStock",
  "in stock (y/n)": "inStock",
  instock: "inStock",
  category: "category",
  "sub category": "subCategory",
  subcategory: "subCategory",
  "sub-category": "subCategory",
  description: "description",
  specifications: "specifications",
  specification: "specifications",
  stock: "stock",
  quantity: "stock",
  qty: "stock",
  "stock quantity": "stock",
  "online stock": "stock",
  active: "active",
};

export const TEMPLATE_COLUMNS = [
  "Product ID",
  "Product Name",
  "Category",
  "Unit",
  "Price",
  "Online Price",
  "Offline Price",
  "Quantity",
] as const;

/** GOODS uploads additionally accept these — a new product needs a category. */
export const GOODS_TEMPLATE_COLUMNS = [
  "Product ID",
  "Product Name",
  "Description",
  "Specifications",
  "Category",
  "Sub Category",
  "Unit",
  "Price",
  "Online Price",
  "Offline Price",
  "Quantity",
] as const;

function normaliseHeader(raw: string): string | null {
  const key = raw.trim().toLowerCase().replace(/\s+/g, " ");
  return COLUMN_ALIASES[key] ?? null;
}

/**
 * §21 — neutralise spreadsheet formula injection.
 *
 * A cell beginning =, +, - or @ is executable when the sheet is reopened in
 * Excel. We never evaluate formulas, but these values can be echoed back into a
 * generated sheet, so they are defanged at the boundary.
 */
export function sanitiseCell(value: unknown): string {
  if (value == null) return "";
  const text = String(
    typeof value === "object" && "text" in (value as Record<string, unknown>)
      ? (value as { text: unknown }).text
      : value,
  ).trim();
  return /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
}

/** Rupee string/number → integer paise. Returns null when unparseable. */
export function parseRupeesToPaise(raw: unknown): number | null {
  if (raw == null || raw === "") return null;

  const text = String(raw)
    .replace(/[₹,\s]/g, "")
    .replace(/^'/, "");
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;

  const paise = Math.round(Number(text) * 100);
  if (!Number.isFinite(paise) || paise < 0) return null;
  return paise;
}

/**
 * Why a row's price cannot be used, or null when it can. A 0 is refused like
 * every other price in the catalogue (TC-CAT-004): it would put the product on
 * sale for nothing. Blank is "no price given" (TC-CAT-033).
 */
function priceProblem(row: { pricePaise: number | null; priceBlank: boolean }): string | null {
  if (row.priceBlank) return "Price is missing.";
  if (row.pricePaise == null) return "Price is not a valid amount.";
  if (row.pricePaise < MIN_PRICE_PAISE) {
    return "Price must be more than ₹0. Leave the cell empty to keep the product unpriced.";
  }
  if (row.pricePaise > MAX_PRICE_PAISE) return "Price can be at most ₹10,00,000.";
  return null;
}

/** One of the shop's own listings, as validateUpload loads them. */
interface Listing {
  /** docs/ux-audit-2026-11: for the In Stock (Y/N) column. */
  trackInventory?: boolean;
  isAvailable?: boolean;
  shopProductId: string;
  productId: string;
  code: string;
  name: string;
  unit: string;
  kind: ProductKind;
  onlinePricePaise: number | null;
  offlinePricePaise: number | null;
  onlineStock: number;
}

/**
 * The verdict for a row that matched one of the shop's listings. Each of
 * online price, offline price and quantity is compared on its own: a blank
 * cell or an equal value is "no change", and the row is an Update only when
 * at least one of them differs (29-Nov-2026: unchanged rows are skipped and
 * every change shows its difference).
 */
function listingVerdict(
  row: ParsedRow,
  listing: Listing,
): Pick<
  PreviewRow,
  | "status"
  | "errorMessage"
  | "matchedShopProductId"
  | "previousPricePaise"
  | "differencePaise"
  | "previousOfflinePricePaise"
  | "offlineDifferencePaise"
  | "previousQuantity"
  | "quantityDifference"
> {
  const base = {
    matchedShopProductId: listing.shopProductId,
    previousPricePaise: listing.onlinePricePaise,
    previousOfflinePricePaise: listing.offlinePricePaise,
    previousQuantity: listing.onlineStock,
    differencePaise: null as number | null,
    offlineDifferencePaise: null as number | null,
    quantityDifference: null as number | null,
  };

  const problems: string[] = [];
  if (!row.onlineBlank) {
    const p = priceProblem({ pricePaise: row.onlinePricePaise, priceBlank: false });
    if (p) problems.push(`Online price: ${p}`);
  }
  if (!row.offlineBlank) {
    const p = priceProblem({ pricePaise: row.offlinePricePaise, priceBlank: false });
    if (p) problems.push(`Offline price: ${p}`);
  }
  if (!row.quantityBlank) {
    const p =
      row.quantity == null || Number.isNaN(row.quantity)
        ? "Quantity is not a number."
        : stockQuantityProblem(row.quantity, listing.kind, "Quantity");
    if (p) problems.push(p);
  }
  if (problems.length > 0) {
    return { ...base, status: "INVALID_PRICE", errorMessage: problems.join(" ") };
  }

  const onlineNew = row.onlineBlank ? null : row.onlinePricePaise;
  const offlineNew = row.offlineBlank ? null : row.offlinePricePaise;
  const quantityNew = row.quantityBlank || row.quantity == null ? null : roundStock(row.quantity);

  const diff = (next: number | null, previous: number | null) =>
    next == null || previous == null ? null : next - previous;
  const verdict = {
    ...base,
    differencePaise: diff(onlineNew, listing.onlinePricePaise),
    offlineDifferencePaise: diff(offlineNew, listing.offlinePricePaise),
    quantityDifference: quantityNew == null ? null : roundStock(quantityNew - listing.onlineStock),
  };
  // docs/ux-audit-2026-11: "In Stock (Y/N)" differs from what customers see now.
  const inStockNow = (listing.isAvailable ?? true) && (!(listing.trackInventory ?? true) || listing.onlineStock > 0);
  const changed =
    (row.inStock != null && row.inStock !== inStockNow && (quantityNew == null || quantityNew === listing.onlineStock)) ||
    (onlineNew != null && onlineNew !== listing.onlinePricePaise) ||
    (offlineNew != null && offlineNew !== listing.offlinePricePaise) ||
    (quantityNew != null && quantityNew !== listing.onlineStock);
  return { ...verdict, status: changed ? "VALID" : "NO_CHANGE", errorMessage: null };
}

/** Per-channel values kept with an upload row (in raw_data, under this key) for apply. */
const PARSED_KEY = "__parsed";
interface StoredParsed {
  onlinePricePaise: number | null;
  offlinePricePaise: number | null;
  quantity: number | null;
  previousOfflinePricePaise: number | null;
  previousQuantity: number | null;
  note: string | null;
  /** docs/ux-audit-2026-11: the In Stock (Y/N) cell; null = blank. */
  inStock?: boolean | null;
}

export interface ParsedRow {
  rowNumber: number;
  productCode: string;
  productName: string;
  unit: string;
  pricePaise: number | null;
  /** The price cell is empty: "no change" for a product the shop lists (TC-CAT-033). */
  priceBlank: boolean;
  /**
   * Per-channel values for a product the shop already lists (29-Nov-2026):
   * "Online Price" (or, without it, "Price") sets the online price, "Offline
   * Price" the in-shop price and "Quantity" the online stock. A blank cell
   * leaves that value as it is.
   */
  onlinePricePaise: number | null;
  onlineBlank: boolean;
  offlinePricePaise: number | null;
  offlineBlank: boolean;
  /** Units; NaN when the cell holds something that is not a number. */
  quantity: number | null;
  quantityBlank: boolean;
  /** docs/ux-audit-2026-11: "In Stock (Y/N)" — Y, N or blank (null). */
  inStock?: boolean | null;
  /** GOODS uploads only. */
  category: string;
  subCategory: string;
  description: string;
  specifications: string;
  raw: Record<string, unknown>;
}

export interface PreviewRow extends ParsedRow {
  status: ExcelRowStatus;
  errorMessage: string | null;
  matchedShopProductId: string | null;
  /** GOODS uploads only: matched a central-catalogue product this shop lacks. */
  matchedProductId: string | null;
  /** GOODS uploads only: name looks similar to an existing product (§ "flag for review"). */
  possibleDuplicateProductId: string | null;
  possibleDuplicateName: string | null;
  previousPricePaise: number | null;
  differencePaise: number | null;
  previousOfflinePricePaise: number | null;
  offlineDifferencePaise: number | null;
  previousQuantity: number | null;
  quantityDifference: number | null;
  /** Neutral information shown under the row, e.g. "matched by name". */
  note: string | null;
}

export interface UploadPreview {
  uploadId: string;
  shopId: string;
  fileName: string;
  rows: PreviewRow[];
  counts: {
    total: number;
    valid: number;
    unchanged: number;
    invalid: number;
    duplicate: number;
    notFound: number;
    newProducts: number;
  };
}

/**
 * Parses the workbook into rows. Throws only for a file that cannot be read at
 * all — per-row problems are verdicts, not exceptions, because §8 requires the
 * operator to *see* the bad rows rather than just be told the file failed.
 */
async function parseWorkbook(
  buffer: ArrayBuffer,
  fileName: string,
): Promise<ParsedRow[]> {
  if (!ACCEPTED_EXTENSIONS.some((ext) => fileName.toLowerCase().endsWith(ext))) {
    throw validationFailed("Upload an .xlsx file exported from Excel or Sheets.");
  }
  const limits = await getSpreadsheetLimits();
  if (buffer.byteLength > limits.maxBytes) {
    throw validationFailed(
      `File is too large. The limit is ${limits.maxBytes / 1024 / 1024} MB.`,
    );
  }

  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer);
  } catch {
    throw validationFailed("That file could not be read as a spreadsheet.");
  }

  const sheet = workbook.worksheets[0];
  if (!sheet) throw validationFailed("The workbook has no sheets.");

  // Header row maps column index → field name.
  const headerRow = sheet.getRow(1);
  const columns = new Map<number, string>();
  headerRow.eachCell((cell, colNumber) => {
    const field = normaliseHeader(String(cell.value ?? ""));
    if (field) columns.set(colNumber, field);
  });

  if (!Array.from(columns.values()).includes("productCode")) {
    throw validationFailed(
      'The sheet needs a "Product ID" column. Download the template for the expected format.',
    );
  }
  if (
    !Array.from(columns.values()).some((f) =>
      ["price", "onlinePrice", "offlinePrice"].includes(f),
    )
  ) {
    throw validationFailed('The sheet needs a "Price" column.');
  }

  const rows: ParsedRow[] = [];

  sheet.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return; // header
    if (rows.length >= limits.maxRows) return;

    const raw: Record<string, unknown> = {};
    for (const [colNumber, field] of columns) {
      raw[field] = sanitiseCell(row.getCell(colNumber).value);
    }

    // Skip entirely blank rows rather than reporting them as errors — trailing
    // blank rows are an artefact of how spreadsheets are saved, not a mistake.
    const hasContent = Object.values(raw).some((v) => String(v ?? "") !== "");
    if (!hasContent) return;

    // The first price column with something in it; a blank cell reads as "" (not
    // null) after sanitiseCell, so `??` alone never reached Online / Offline Price.
    const filled = (v: unknown) => v != null && String(v) !== "";
    const priceCell = [raw.onlinePrice, raw.price, raw.offlinePrice].find(filled);
    const onlineCell = filled(raw.onlinePrice) ? raw.onlinePrice : filled(raw.price) ? raw.price : undefined;
    const offlineCell = filled(raw.offlinePrice) ? raw.offlinePrice : undefined;
    const quantityCell = filled(raw.stock) ? String(raw.stock).replace(/[,\s]/g, "") : undefined;
    const inStockText = filled(raw.inStock) ? String(raw.inStock).trim().toLowerCase() : "";
    rows.push({
      inStock: ["y", "yes", "1", "true", "हाँ", "हो"].includes(inStockText) ? true : ["n", "no", "0", "false", "नहीं", "नाही"].includes(inStockText) ? false : null,
      onlinePricePaise: parseRupeesToPaise(onlineCell),
      onlineBlank: onlineCell === undefined,
      offlinePricePaise: parseRupeesToPaise(offlineCell),
      offlineBlank: offlineCell === undefined,
      quantity:
        quantityCell === undefined
          ? null
          : /^\d+(\.\d+)?$/.test(quantityCell)
            ? Number(quantityCell)
            : Number.NaN,
      quantityBlank: quantityCell === undefined,
      rowNumber,
      productCode: String(raw.productCode ?? "").trim(),
      productName: String(raw.productName ?? "").trim(),
      unit: String(raw.unit ?? "").trim(),
      category: String(raw.category ?? "").trim(),
      subCategory: String(raw.subCategory ?? "").trim(),
      description: String(raw.description ?? "").trim(),
      specifications: String(raw.specifications ?? "").trim(),
      pricePaise: parseRupeesToPaise(priceCell),
      priceBlank: priceCell === undefined,
      raw,
    });
  });

  if (rows.length === 0) {
    throw validationFailed("The sheet has no data rows.");
  }
  return rows;
}

/**
 * Phase one: validate a sheet against a shop's catalogue and persist the
 * verdict. Nothing about the shop's live prices changes here.
 */
export async function validateUpload(
  input: {
    shopId: string;
    fileName: string;
    buffer: ArrayBuffer;
    uploadType?: "GOODS" | "PRICES";
  },
  actor: Actor,
): Promise<UploadPreview> {
  const parsed = await parseWorkbook(input.buffer, input.fileName);

  const [shop] = await db
    .select({ id: shops.id })
    .from(shops)
    .where(and(eq(shops.id, input.shopId), isNull(shops.deletedAt)))
    .limit(1);
  if (!shop) throw notFound("Shop");

  // THIS shop's own listings, loaded once — a code that belongs to another shop
  // must read as NOT_FOUND, which is also what stops a sheet reaching across
  // shops. Matched by Product ID first, then (29-Nov-2026) by exact product
  // name: a sheet whose IDs were typed by hand still updates the shop's own
  // listing instead of trying to add the same product a second time.
  const catalogue = await db
    .select({
      shopProductId: shopProducts.id,
      productId: products.id,
      code: products.code,
      name: products.name,
      unit: products.unit,
      kind: products.kind,
      onlinePricePaise: shopProducts.onlinePricePaise,
      offlinePricePaise: shopProducts.offlinePricePaise,
      onlineStock: shopProducts.onlineStock,
      trackInventory: shopProducts.trackInventory,
      isAvailable: shopProducts.isAvailable,
    })
    .from(shopProducts)
    .innerJoin(products, eq(products.id, shopProducts.productId))
    .where(and(eq(shopProducts.shopId, input.shopId), isNull(shopProducts.deletedAt)));

  const byCode = new Map(catalogue.map((c) => [c.code, c]));
  const byProductId = new Map(catalogue.map((c) => [c.productId, c]));
  const byName = new Map<string, Listing | null>();
  for (const c of catalogue) {
    const key = normaliseProductName(c.name);
    // Two listings with the same name are ambiguous: neither is matched by name.
    byName.set(key, byName.has(key) ? null : c);
  }
  const isGoods = input.uploadType === "GOODS";

  const seenCodes = new Set<string>();

  const rows: PreviewRow[] = await Promise.all(
    parsed.map(async (row): Promise<PreviewRow> => {
      const base = {
        ...row,
        matchedShopProductId: null as string | null,
        matchedProductId: null as string | null,
        possibleDuplicateProductId: null as string | null,
        possibleDuplicateName: null as string | null,
        previousPricePaise: null as number | null,
        differencePaise: null as number | null,
        previousOfflinePricePaise: null as number | null,
        offlineDifferencePaise: null as number | null,
        previousQuantity: null as number | null,
        quantityDifference: null as number | null,
        note: null as string | null,
      };

      // A GOODS row for a brand-new product legitimately has no code yet —
      // only PRICES mode (updating something that must already exist) requires
      // one. Everything below this still applies to both modes identically.
      if (!row.productCode && !(isGoods && row.productName)) {
        return {
          ...base,
          status: "MISSING_FIELD",
          errorMessage: isGoods
            ? "Both Product ID and Product Name are blank."
            : "Product ID is blank.",
        };
      }

      if (row.productCode) {
        if (seenCodes.has(row.productCode)) {
          return {
            ...base,
            status: "DUPLICATE",
            errorMessage: `Product ID ${row.productCode} appears more than once.`,
          };
        }
        seenCodes.add(row.productCode);
      }

      const codeMatch = row.productCode ? byCode.get(row.productCode) : undefined;
      const nameMatch =
        !codeMatch && row.productName ? byName.get(normaliseProductName(row.productName)) ?? undefined : undefined;
      const match = codeMatch ?? nameMatch;

      // Found in THIS shop's own catalogue — an update of its online price,
      // offline price and quantity. Identical for both modes.
      if (match) {
        return {
          ...base,
          ...listingVerdict(row, match),
          note:
            nameMatch && row.productCode
              ? `Product ID ${row.productCode} is not in this shop; matched by name to ${match.code}.`
              : nameMatch
                ? `Matched by name to ${match.code}.`
                : null,
        };
      }

      // PRICES mode stops here — updating a price for a product this shop
      // doesn't carry is not something a price sheet may do (§21 "unknown
      // products" stays blocked).
      if (!isGoods) {
        return {
          ...base,
          status: "NOT_FOUND",
          errorMessage: `${row.productCode} is not in this shop's catalogue.`,
        };
      }

      // GOODS mode: not in this shop yet. Try the CENTRAL catalogue by code —
      // another shop may already sell this exact product.
      if (row.productCode) {
        const [central] = await db
          .select({
            id: products.id,
            name: products.name,
            categoryName: productCategories.name,
            carried: sql<boolean>`${shopCarriesProductCategory(input.shopId, products.categoryId)}`,
          })
          .from(products)
          .innerJoin(productCategories, eq(productCategories.id, products.categoryId))
          .where(
            and(
              eq(products.code, row.productCode),
              eq(products.approvalStatus, "APPROVED"),
              isNull(products.deletedAt),
            ),
          )
          .limit(1);
        if (central) {
          if (!central.carried) {
            return {
              ...base,
              matchedProductId: central.id,
              status: "NOT_FOUND",
              errorMessage: `${row.productCode} is in the "${central.categoryName}" category, which this shop does not carry. Add the category to the shop first.`,
            };
          }
          const problem = priceProblem(row);
          if (problem) {
            return {
              ...base,
              matchedProductId: central.id,
              status: "INVALID_PRICE",
              errorMessage: problem,
            };
          }
          return {
            ...base,
            matchedProductId: central.id,
            status: "VALID",
            differencePaise: null,
            errorMessage: null,
          };
        }
      }

      // Nothing matched by code — this is a genuinely new product. It needs a
      // name; a blank category means General.
      if (!row.productName) {
        return {
          ...base,
          status: "MISSING_FIELD",
          errorMessage: `${row.productCode || "(blank Product ID)"} was not found, and Product Name is blank so a new product cannot be created.`,
        };
      }

      const [category] = row.category
        ? await db
            .select({ id: productCategories.id })
            .from(productCategories)
            .where(
              and(
                sql`lower(${productCategories.name}) = ${row.category.toLowerCase()}`,
                eq(productCategories.isActive, true),
                isNull(productCategories.deletedAt),
              ),
            )
            .limit(1)
        : [await ensureGeneralCategory()];
      if (!category) {
        return {
          ...base,
          status: "NOT_FOUND",
          errorMessage: `Unknown category "${row.category}" — ask an admin to create it first.`,
        };
      }

      const problem = priceProblem(row);
      if (problem) {
        return {
          ...base,
          status: "INVALID_PRICE",
          errorMessage: problem,
        };
      }

      const { exact, similar } = await findSimilarProducts(row.productName, category.id);
      const carried = exact ? byProductId.get(exact.id) : undefined;
      if (carried) {
        // Already one of this shop's listings: update it, never attach it twice.
        return { ...base, ...listingVerdict(row, carried), note: `Matched by name to ${carried.code}.` };
      }
      if (exact) {
        return {
          ...base,
          matchedProductId: exact.id,
          status: "VALID",
          errorMessage: null,
        };
      }

      return {
        ...base,
        status: "NEW_PRODUCT",
        possibleDuplicateProductId: similar[0]?.id ?? null,
        possibleDuplicateName: similar[0]?.name ?? null,
        errorMessage:
          similar.length > 0
            ? `This looks similar to an existing product: ${similar.map((p) => p.name).join(", ")}. It will still be created as new unless you fix the sheet.`
            : null,
      };
    }),
  );

  // Two NEW_PRODUCT rows for the same name would create it twice — caught here
  // as a synchronous pass over the resolved array rather than a Set mutated
  // inside the async map above: every row's callback runs concurrently, so a
  // shared Set written after an `await` races (two rows can both pass the
  // "have I seen this name" check before either records it).
  const seenNewProductNames = new Set<string>();
  for (const row of rows) {
    if (row.status !== "NEW_PRODUCT") continue;
    const nameKey = row.productName.trim().toLowerCase();
    if (seenNewProductNames.has(nameKey)) {
      row.status = "DUPLICATE";
      row.errorMessage = `"${row.productName}" appears more than once.`;
    } else {
      seenNewProductNames.add(nameKey);
    }
  }

  const counts = {
    total: rows.length,
    // NEW_PRODUCT rows are folded into "valid" for the stored summary — like
    // VALID they will be acted on when applied — but stay distinct on the row
    // itself so the preview UI can label them "New" rather than "Update".
    valid: rows.filter((r) => r.status === "VALID" || r.status === "NEW_PRODUCT")
      .length,
    unchanged: rows.filter((r) => r.status === "NO_CHANGE").length,
    invalid: rows.filter((r) =>
      ["INVALID_PRICE", "MISSING_FIELD"].includes(r.status),
    ).length,
    duplicate: rows.filter((r) => r.status === "DUPLICATE").length,
    notFound: rows.filter((r) => r.status === "NOT_FOUND").length,
    newProducts: rows.filter((r) => r.status === "NEW_PRODUCT").length,
  };

  return db.transaction(async (tx) => {
    const [upload] = await tx
      .insert(excelUploads)
      .values({
        shopId: input.shopId,
        uploadedBy: actor.id,
        uploadType: input.uploadType ?? "PRICES",
        status: "VALIDATED",
        fileName: input.fileName,
        fileSizeBytes: input.buffer.byteLength,
        totalRows: counts.total,
        validRows: counts.valid,
        invalidRows: counts.invalid,
        unchangedRows: counts.unchanged,
        duplicateRows: counts.duplicate,
        notFoundRows: counts.notFound,
        summary: counts,
      })
      .returning();

    if (rows.length > 0) {
      await tx.insert(excelUploadItems).values(
        rows.map((r) => ({
          uploadId: upload.id,
          rowNumber: r.rowNumber,
          rawData: {
            ...r.raw,
            [PARSED_KEY]: {
              onlinePricePaise: r.onlineBlank ? null : r.onlinePricePaise,
              offlinePricePaise: r.offlineBlank ? null : r.offlinePricePaise,
              quantity: r.quantityBlank || r.quantity == null || Number.isNaN(r.quantity) ? null : roundStock(r.quantity),
              previousOfflinePricePaise: r.previousOfflinePricePaise,
              previousQuantity: r.previousQuantity,
              note: r.note,
              inStock: r.inStock ?? null,
            } satisfies StoredParsed,
          },
          productCode: r.productCode || null,
          productName: r.productName || null,
          unit: r.unit || null,
          // A listing update stores the online price it sets (null = left as it
          // is); a new or attached product keeps the sheet's one price.
          parsedPricePaise: r.matchedShopProductId
            ? r.onlineBlank
              ? null
              : r.onlinePricePaise
            : r.pricePaise,
          previousPricePaise: r.previousPricePaise,
          matchedShopProductId: r.matchedShopProductId,
          matchedProductId: r.matchedProductId,
          possibleDuplicateProductId: r.possibleDuplicateProductId,
          status: r.status,
          errorMessage: r.errorMessage,
        })),
      );
    }

    await recordAudit(
      {
        actorId: actor.id,
        actorRole: actor.role,
        action: AUDIT_ACTIONS.EXCEL_UPLOADED,
        entityType: "excel_upload",
        entityId: upload.id,
        newValue: { shopId: input.shopId, fileName: input.fileName, ...counts },
      },
      tx,
    );

    return {
      uploadId: upload.id,
      shopId: input.shopId,
      fileName: input.fileName,
      rows,
      counts,
    };
  });
}

/**
 * Phase two: apply the VALID rows of a previously validated upload.
 *
 * Routed through the same authority as a manual edit: an owner's upload goes
 * live, an operator's becomes a pending batch for the owner to approve (§6).
 * Invalid rows are simply never included — §8's "do not apply invalid records".
 */
export async function applyUpload(
  uploadId: string,
  actor: Actor,
  /** docs/ux-audit-2026-11: "SET" (default) makes Quantity the stock; "ADD" adds it to the stock. */
  options: { stockMode?: "SET" | "ADD" } = {},
): Promise<{
  applied: number;
  pending: number;
  created: number;
  wentLive: boolean;
  /** Rows the catalogue refused at apply time; every other row was saved. */
  skipped: { rowNumber: number; reason: string }[];
  /** Operator uploads: rows whose quantity was left for the owner to update. */
  quantityNotApplied: number;
}> {
  return db.transaction(async (tx) => {
    const [upload] = await tx
      .select()
      .from(excelUploads)
      .where(eq(excelUploads.id, uploadId))
      .for("update")
      .limit(1);
    if (!upload) throw notFound("Upload");
    if (upload.status !== "VALIDATED") {
      throw conflict(`This upload has already been ${upload.status.toLowerCase()}.`);
    }

    const [shop] = await tx
      .select({ id: shops.id, ownerId: shops.ownerId })
      .from(shops)
      .where(eq(shops.id, upload.shopId))
      .limit(1);
    if (!shop) throw notFound("Shop");

    const items = await tx
      .select()
      .from(excelUploadItems)
      .where(
        and(
          eq(excelUploadItems.uploadId, uploadId),
          inArray(excelUploadItems.status, ["VALID", "NEW_PRODUCT"]),
        ),
      );

    const priceUpdateItems = items.filter((i) => i.matchedShopProductId);
    // GOODS mode only: matched the central catalogue but this shop doesn't
    // carry it yet, or matched nothing and needs to be created outright.
    const attachItems = items.filter(
      (i) => !i.matchedShopProductId && i.matchedProductId,
    );
    const newProductItems = items.filter(
      (i) => !i.matchedShopProductId && !i.matchedProductId,
    );

    let applied = 0;
    let pending = 0;
    let created = 0;
    const wentLive = appliesImmediately(actor, shop.ownerId);
    const actorForWrites = {
      id: actor.id,
      role: actor.role as "SHOP_OWNER" | "OPERATOR" | "ADMIN",
    };

    // 1. Updates on products the shop already carries: online price, offline
    //    price and quantity, each only when it differs. Same function and same
    //    approval rule as a manual edit. Each row runs in its own savepoint, so
    //    one row the catalogue refuses (e.g. a price above the MRP) is reported
    //    and skipped instead of undoing every other row.
    const skipped: { rowNumber: number; reason: string }[] = [];
    const priceChanges: {
      shopProductId: string;
      priceType: "ONLINE" | "OFFLINE";
      proposedPricePaise: number;
    }[] = [];
    let quantityNotApplied = 0;
    const currentRows = priceUpdateItems.length
      ? await tx
          .select({
            id: shopProducts.id,
            onlinePricePaise: shopProducts.onlinePricePaise,
            offlinePricePaise: shopProducts.offlinePricePaise,
            onlineStock: shopProducts.onlineStock,
            trackInventory: shopProducts.trackInventory,
            isAvailable: shopProducts.isAvailable,
          })
          .from(shopProducts)
          .where(inArray(shopProducts.id, priceUpdateItems.map((i) => i.matchedShopProductId as string)))
      : [];
    const currentById = new Map(currentRows.map((c) => [c.id, c]));
    for (const item of priceUpdateItems) {
      const shopProductId = item.matchedShopProductId as string;
      const current = currentById.get(shopProductId);
      if (!current) {
        skipped.push({ rowNumber: item.rowNumber, reason: "The product is no longer in this shop." });
        continue;
      }
      const stored = storedParsed(item);
      const online = item.parsedPricePaise;
      const offline = stored.offlinePricePaise;
      // "Add to stock": the Quantity cell is what arrived. A cell still showing today's stock (the download
      // pre-fills it) is no change, so an untouched row is never counted twice.
      const quantity =
        stored.quantity != null && options.stockMode === "ADD"
          ? stored.quantity === current.onlineStock
            ? null
            : roundStock(current.onlineStock + stored.quantity)
          : stored.quantity;
      const patch: { onlinePricePaise?: number; offlinePricePaise?: number; onlineStock?: number } = {};
      if (online != null && online !== current.onlinePricePaise) patch.onlinePricePaise = online;
      if (offline != null && offline !== current.offlinePricePaise) patch.offlinePricePaise = offline;
      if (quantity != null && quantity !== current.onlineStock) patch.onlineStock = quantity;
      // docs/ux-audit-2026-11: In Stock (Y/N) without a quantity — Y: in stock with the quantity not tracked; N: out of stock.
      const inStockNow = current.isAvailable && (!current.trackInventory || current.onlineStock > 0);
      const stockSwitch =
        stored.inStock != null && patch.onlineStock === undefined && stored.inStock !== inStockNow
          ? stored.inStock
            ? { trackInventory: false, isAvailable: true, stockPending: false }
            : { trackInventory: true, onlineStock: 0, isAvailable: false, stockPending: false }
          : null;
      if (Object.keys(patch).length === 0 && !stockSwitch) continue;

      if (wentLive) {
        try {
          await tx.transaction(async (sp) => {
            if (Object.keys(patch).length > 0) await updateShopProduct(shopProductId, patch, actorForWrites, sp);
            if (stockSwitch) await sp.update(shopProducts).set({ ...stockSwitch, updatedAt: new Date() }).where(eq(shopProducts.id, shopProductId));
            if (patch.onlineStock !== undefined) {
              await sp
                .update(shopProducts)
                .set({ stockPending: false })
                .where(eq(shopProducts.id, shopProductId));
            }
          });
          applied += 1;
        } catch (caught) {
          skipped.push({
            rowNumber: item.rowNumber,
            reason: caught instanceof Error ? caught.message : "Could not be saved.",
          });
        }
      } else {
        // An operator proposes prices for the owner to approve; stock is not a
        // price request, so a quantity in an operator's sheet is not applied.
        if (patch.onlinePricePaise !== undefined) {
          priceChanges.push({ shopProductId, priceType: "ONLINE", proposedPricePaise: patch.onlinePricePaise });
        }
        if (patch.offlinePricePaise !== undefined) {
          priceChanges.push({ shopProductId, priceType: "OFFLINE", proposedPricePaise: patch.offlinePricePaise });
        }
        if (patch.onlineStock !== undefined) quantityNotApplied += 1;
      }
    }
    if (priceChanges.length > 0) {
      const { requests } = await submitPriceRequests(
        {
          shopId: upload.shopId,
          changes: priceChanges,
          note: `Excel upload: ${upload.fileName}`,
          excelUploadId: upload.id,
        },
        actor,
        tx,
      );
      pending += requests.length;
    }

    // 2. Attach a product that exists centrally but not yet in this shop.
    const attachRequests: { shopProductId: string; priceType: "ONLINE"; proposedPricePaise: number }[] = [];
    for (const item of attachItems) {
      const shopProduct = await createShopProduct(
        {
          shopId: upload.shopId,
          productId: item.matchedProductId as string,
          onlinePricePaise: wentLive ? item.parsedPricePaise : null,
          onlineSaleEnabled: wentLive && item.parsedPricePaise != null,
          offlineSaleEnabled: false,
        },
        actorForWrites,
        tx,
      );
      created += 1;
      if (!wentLive && item.parsedPricePaise != null) {
        attachRequests.push({
          shopProductId: shopProduct.id,
          priceType: "ONLINE",
          proposedPricePaise: item.parsedPricePaise,
        });
      }
    }

    // 3. Genuinely new products (§6 "create a new product and associate it
    //    with the selected shop").
    for (const item of newProductItems) {
      const raw = (item.rawData ?? {}) as Record<string, unknown>;
      const categoryName = String(raw.category ?? "").trim();

      // Category is re-resolved here (by name, case-insensitive) rather than
      // carried from validateUpload, so a category renamed between preview and
      // confirm is caught rather than silently misfiled.
      const resolvedCategory = categoryName
        ? await tx.query.productCategories.findFirst({
            where: and(
              sql`lower(${productCategories.name}) = ${categoryName.toLowerCase()}`,
              eq(productCategories.isActive, true),
              isNull(productCategories.deletedAt),
            ),
          })
        : await ensureGeneralCategory(tx);
      if (!resolvedCategory) {
        throw conflict(
          `Category "${categoryName}" for row ${item.rowNumber} is no longer available. Re-upload the sheet.`,
        );
      }

      const result = await createProductForShop(
        {
          shopId: upload.shopId,
          categoryId: resolvedCategory.id,
          name: item.productName ?? "",
          description: String(raw.description ?? "").trim() || null,
          specifications: String(raw.specifications ?? "").trim() || null,
          subCategory: String(raw.subCategory ?? "").trim() || null,
          unit: item.unit ?? "unit",
          onlinePricePaise: item.parsedPricePaise,
          onlineSaleEnabled: item.parsedPricePaise != null,
          offlineSaleEnabled: false,
          confirmDuplicate: true, // already surfaced and accepted at preview time
        },
        actor,
        wentLive,
        tx,
      );
      created += 1;
      if (!wentLive && item.parsedPricePaise != null) {
        attachRequests.push({
          shopProductId: result.shopProduct.id,
          priceType: "ONLINE",
          proposedPricePaise: item.parsedPricePaise,
        });
      }
    }

    if (attachRequests.length > 0) {
      const { requests } = await submitPriceRequests(
        {
          shopId: upload.shopId,
          changes: attachRequests,
          note: `Excel upload (new products): ${upload.fileName}`,
          excelUploadId: upload.id,
        },
        actor,
        tx,
      );
      pending += requests.length;
    }

    await tx
      .update(excelUploads)
      .set({ status: "APPLIED", appliedAt: new Date() })
      .where(eq(excelUploads.id, uploadId));

    await recordAudit(
      {
        actorId: actor.id,
        actorRole: actor.role,
        action: AUDIT_ACTIONS.EXCEL_APPLIED,
        entityType: "excel_upload",
        entityId: uploadId,
        newValue: { applied, pending, created, wentLive, skipped, quantityNotApplied },
      },
      tx,
    );

    return { applied, pending, created, wentLive, skipped, quantityNotApplied };
  });
}

function storedParsed(item: { rawData: unknown }): StoredParsed {
  const raw = (item.rawData ?? {}) as Record<string, unknown>;
  const stored = (raw[PARSED_KEY] ?? {}) as Partial<StoredParsed>;
  return {
    onlinePricePaise: stored.onlinePricePaise ?? null,
    offlinePricePaise: stored.offlinePricePaise ?? null,
    quantity: stored.quantity ?? null,
    previousOfflinePricePaise: stored.previousOfflinePricePaise ?? null,
    previousQuantity: stored.previousQuantity ?? null,
    note: stored.note ?? null,
    inStock: stored.inStock ?? null,
  };
}

export async function cancelUpload(
  uploadId: string,
  actor: Actor,
): Promise<void> {
  const [upload] = await db
    .select({ status: excelUploads.status })
    .from(excelUploads)
    .where(eq(excelUploads.id, uploadId))
    .limit(1);
  if (!upload) throw notFound("Upload");
  if (upload.status !== "VALIDATED") {
    throw conflict("Only a validated upload awaiting confirmation can be cancelled.");
  }

  await db
    .update(excelUploads)
    .set({ status: "CANCELLED" })
    .where(eq(excelUploads.id, uploadId));

  await recordAudit({
    actorId: actor.id,
    actorRole: actor.role,
    action: AUDIT_ACTIONS.EXCEL_CANCELLED,
    entityType: "excel_upload",
    entityId: uploadId,
  });
}

export async function getUploadPreview(uploadId: string): Promise<UploadPreview> {
  const [upload] = await db
    .select()
    .from(excelUploads)
    .where(eq(excelUploads.id, uploadId))
    .limit(1);
  if (!upload) throw notFound("Upload");

  const items = await db
    .select()
    .from(excelUploadItems)
    .where(eq(excelUploadItems.uploadId, uploadId))
    .orderBy(excelUploadItems.rowNumber);

  return {
    uploadId: upload.id,
    shopId: upload.shopId,
    fileName: upload.fileName,
    rows: items.map((i) => {
      const raw = (i.rawData ?? {}) as Record<string, unknown>;
      const stored = storedParsed(i);
      return {
        rowNumber: i.rowNumber,
        productCode: i.productCode ?? "",
        productName: i.productName ?? "",
        unit: i.unit ?? "",
        category: String(raw.category ?? ""),
        subCategory: String(raw.subCategory ?? ""),
        description: String(raw.description ?? ""),
        specifications: String(raw.specifications ?? ""),
        pricePaise: i.parsedPricePaise,
        priceBlank: [raw.price, raw.onlinePrice, raw.offlinePrice].every((v) => v == null || String(v) === ""),
        onlinePricePaise: stored.onlinePricePaise,
        onlineBlank: stored.onlinePricePaise == null,
        offlinePricePaise: stored.offlinePricePaise,
        offlineBlank: stored.offlinePricePaise == null,
        quantity: stored.quantity,
        quantityBlank: stored.quantity == null,
        previousOfflinePricePaise: stored.previousOfflinePricePaise,
        offlineDifferencePaise:
          stored.offlinePricePaise != null && stored.previousOfflinePricePaise != null
            ? stored.offlinePricePaise - stored.previousOfflinePricePaise
            : null,
        previousQuantity: stored.previousQuantity,
        quantityDifference:
          stored.quantity != null && stored.previousQuantity != null
            ? roundStock(stored.quantity - stored.previousQuantity)
            : null,
        note: stored.note,
        raw,
        status: i.status,
        errorMessage: i.errorMessage,
        matchedShopProductId: i.matchedShopProductId,
        matchedProductId: i.matchedProductId,
        possibleDuplicateProductId: i.possibleDuplicateProductId,
        possibleDuplicateName: null,
        previousPricePaise: i.previousPricePaise,
        differencePaise:
          i.parsedPricePaise != null && i.previousPricePaise != null
            ? i.parsedPricePaise - i.previousPricePaise
            : null,
      };
    }),
    counts: {
      total: upload.totalRows,
      valid: upload.validRows,
      unchanged: upload.unchangedRows,
      invalid: upload.invalidRows,
      duplicate: upload.duplicateRows,
      notFound: upload.notFoundRows,
      newProducts: items.filter((i) => i.status === "NEW_PRODUCT").length,
    },
  };
}

export async function listUploadsForShop(
  shopId: string,
  limit = 50,
): Promise<ExcelUpload[]> {
  return db
    .select()
    .from(excelUploads)
    .where(eq(excelUploads.shopId, shopId))
    .orderBy(excelUploads.createdAt)
    .limit(limit);
}

const CHANNEL_COLUMNS = [
  { header: "Online Price", key: "onlinePrice", width: 13 },
  { header: "Offline Price", key: "offlinePrice", width: 13 },
  { header: "Quantity", key: "quantity", width: 10 },
];

function channelValues(row: {
  onlinePricePaise: number | null;
  offlinePricePaise: number | null;
  onlineStock: number;
}): { onlinePrice: number | string; offlinePrice: number | string; quantity: number } {
  return {
    onlinePrice: row.onlinePricePaise != null ? row.onlinePricePaise / 100 : "",
    offlinePrice: row.offlinePricePaise != null ? row.offlinePricePaise / 100 : "",
    quantity: row.onlineStock,
  };
}

/**
 * Builds the downloadable template (§9), pre-filled with the shop's current
 * catalogue so the operator edits real prices instead of typing product ids.
 */
export async function buildTemplate(
  shopId: string,
  client: DbClient = db,
  uploadType: "PRICES" | "GOODS" = "PRICES",
): Promise<ArrayBuffer> {
  const rows = await client
    .select({
      code: products.code,
      name: products.name,
      unit: products.unit,
      category: productCategories.name,
      onlinePricePaise: shopProducts.onlinePricePaise,
      offlinePricePaise: shopProducts.offlinePricePaise,
      onlineStock: shopProducts.onlineStock,
    })
    .from(shopProducts)
    .innerJoin(products, eq(products.id, shopProducts.productId))
    .innerJoin(productCategories, eq(productCategories.id, products.categoryId))
    .where(and(eq(shopProducts.shopId, shopId), isNull(shopProducts.deletedAt)))
    // docs/ux-audit-2026-11: one stable order (by name), so the sheet reads like My products.
    .orderBy(products.name, shopProducts.id);

  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(uploadType === "GOODS" ? "Goods" : "Prices");

  if (uploadType === "GOODS") {
    sheet.columns = [
      { header: "Product ID", key: "code", width: 14 },
      { header: "Product Name", key: "name", width: 28 },
      { header: "Description", key: "description", width: 30 },
      { header: "Specifications", key: "specifications", width: 30 },
      { header: "Category", key: "category", width: 18 },
      { header: "Sub Category", key: "subCategory", width: 16 },
      { header: "Unit", key: "unit", width: 10 },
      ...CHANNEL_COLUMNS,
    ];
    sheet.getRow(1).font = { bold: true };
    for (const row of rows) {
      sheet.addRow({
        code: row.code,
        name: row.name,
        category: row.category,
        unit: row.unit,
        ...channelValues(row),
      });
    }
    // One blank starter row for a genuinely new product — Product ID stays
    // empty; the sheet is matched by name + category instead.
    sheet.addRow({ code: "", name: "", category: "", unit: "" });
  } else if ((await uxAuditFlags()).oneProductsScreen) {
    // docs/ux-audit-2026-11: the one sheet for prices and stock — 12 columns, every row pre-filled.
    const extra = rows.length
      ? await client
          .select({
            code: products.code,
            brand: brands.name,
            netQuantity: products.netQuantity,
            netQuantityUnit: products.netQuantityUnit,
            unitSizeMilli: products.unitSizeMilli,
            masterMrpPaise: products.mrpPaise,
            shopMrpPaise: shopListingDetails.mrpPaise,
            trackInventory: shopProducts.trackInventory,
            isAvailable: shopProducts.isAvailable,
          })
          .from(shopProducts)
          .innerJoin(products, eq(products.id, shopProducts.productId))
          .leftJoin(brands, eq(brands.id, products.brandId))
          .leftJoin(shopListingDetails, eq(shopListingDetails.shopProductId, shopProducts.id))
          .where(and(eq(shopProducts.shopId, shopId), isNull(shopProducts.deletedAt)))
      : [];
    const more = new Map(extra.map((e) => [e.code, e]));
    sheet.columns = [
      { header: "GoKesari Product ID", key: "code", width: 18 },
      { header: "Your SKU", key: "sku", width: 12 },
      { header: "Product Name", key: "name", width: 32 },
      { header: "Brand", key: "brand", width: 14 },
      { header: "Pack Size", key: "pack", width: 10 },
      { header: "Unit", key: "unit", width: 8 },
      { header: "Category", key: "category", width: 18 },
      { header: "MRP", key: "mrp", width: 10 },
      { header: "Online Price", key: "onlinePrice", width: 13 },
      { header: "In-shop Price", key: "offlinePrice", width: 13 },
      { header: "In Stock (Y/N)", key: "inStock", width: 13 },
      { header: "Quantity", key: "quantity", width: 10 },
    ];
    sheet.getRow(1).font = { bold: true };
    sheet.views = [{ state: "frozen", xSplit: 3, ySplit: 1 }];
    for (const row of rows) {
      const m = more.get(row.code);
      const mrp = m?.shopMrpPaise ?? m?.masterMrpPaise ?? null;
      const tracked = m?.trackInventory ?? true;
      sheet.addRow({
        code: row.code,
        sku: "",
        name: row.name,
        brand: m?.brand ?? "",
        pack: m?.netQuantity ?? (m ? m.unitSizeMilli / 1000 : ""),
        unit: m?.netQuantityUnit ?? row.unit,
        category: row.category,
        mrp: mrp != null ? mrp / 100 : "",
        onlinePrice: row.onlinePricePaise != null ? row.onlinePricePaise / 100 : "",
        offlinePrice: row.offlinePricePaise != null ? row.offlinePricePaise / 100 : "",
        inStock: (m?.isAvailable ?? true) && (!tracked || row.onlineStock > 0) ? "Y" : "N",
        quantity: tracked ? row.onlineStock : "",
      });
    }
  } else {
    sheet.columns = [
      { header: "Product ID", key: "code", width: 14 },
      { header: "Product Name", key: "name", width: 32 },
      { header: "Unit", key: "unit", width: 10 },
      ...CHANNEL_COLUMNS,
    ];
    sheet.getRow(1).font = { bold: true };
    for (const row of rows) {
      sheet.addRow({
        code: row.code,
        name: row.name,
        unit: row.unit,
        ...channelValues(row),
      });
    }
  }

  const notes = workbook.addWorksheet("How to use");
  if (uploadType === "GOODS") {
    notes.addRows([
      ["Required columns", "Product Name, Unit, Online Price (Category defaults to General)"],
      ["Product ID", "Leave blank for a new product — it will be assigned automatically"],
      ["Optional columns", "Description, Specifications, Sub Category, Offline Price, Quantity"],
      ["Online Price / Offline Price / Quantity", "For a product the shop already has, each one is updated only when it differs; an empty cell leaves it as it is. Rows with no change are skipped"],
      ["Category", "Must match an existing category name exactly (case-insensitive). Leave blank for General"],
      ["Price format", "Rupees, e.g. 72 or 72.50 — do not include the ₹ sign"],
      ["Note", "A Product ID (or exact product name) that already exists in the shop updates that product instead of creating a new one"],
    ]);
  } else if ((await uxAuditFlags()).oneProductsScreen) {
    notes.addRows([
      ["Change", "Online Price, In-shop Price, In Stock (Y/N) and Quantity. Leave a cell as it is to keep that value"],
      ["Do not", "change the GoKesari Product ID column (it finds the product)"],
      ["In Stock", "Y = customers can order it (no quantity needed), N = out of stock. A changed Quantity wins"],
      ["Add to stock", "When you choose \"Add to stock\" at upload, Quantity is what arrived; a cell still showing today's stock adds nothing"],
      ["Read only", "Your SKU, Product Name, Brand, Pack Size, Unit, Category and MRP are for reference here; MRP is set on My products"],
      ["Price format", "Rupees, e.g. 72 or 72.50 — no ₹ sign. Online Price may not be above the MRP"],
      ["After upload", "Only the rows you changed are shown, each column old → new; rows with an error say why and can be downloaded"],
    ]);
  } else {
    notes.addRows([
      ["Required columns", "Product ID, and at least one of Online Price, Offline Price (or Price)"],
      ["Optional columns", "Product Name, Unit, Category, Quantity"],
      ["Online Price / Offline Price / Quantity", "Each one is updated only when it differs; rows with no change are skipped. \"Price\" is read as the online price when there is no Online Price column"],
      ["Price format", "Rupees, e.g. 72 or 72.50 — do not include the ₹ sign"],
      ["Do not", "change or delete the Product ID column"],
      ["Empty price", "Leaves that product's price as it is — a loose product stays unpriced. 0 is not accepted as a price"],
      ["Note", "Rows with an unknown Product ID or an invalid price are reported and skipped"],
    ]);
  }

  return workbook.xlsx.writeBuffer() as Promise<ArrayBuffer>;
}
